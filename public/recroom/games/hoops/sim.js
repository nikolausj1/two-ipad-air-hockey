// Arcade basketball ("hoops") sim: rigid balls with spin in one machine's cage. Pure: no DOM,
// runs under plain node. Deterministic: only + - * / and Math.sqrt (and Math.abs/min/max/ceil)
// in the step, balls in array order, colliders in a fixed order, so two copies fed the same
// grabs, drops and shots at the same ticks stay identical to the last bit.
// See docs/rec-room/CONTRACT-hoops.md section 4.
//
// Model. Each ball is a hollow rigid sphere (inertia 2/3 m r^2) with velocity and spin. A step
// is cut into substeps short enough that no ball moves more than MAX_MOVE (6 mm) in one, so the
// rim's thin tube is never tunnelled. Each substep: gravity, the ramp's extra pull, rolling drag
// and the net's drag; move; then two passes of contacts. A contact is pushed straight out of the
// surface, then takes an impulse at the contact point: a normal one with restitution (none below
// REST_V, so balls lie still) and a Coulomb-limited tangential one that trades slide for spin.
//
// Colliders, in order: tray floor (z = 0), ramp plane, front rail (a box with a round top),
// side walls, roof, back wall (the backboard where it is printed), the rim (a ring: the nearest
// point of the tube's centre circle), the rim's bracket (a short box from the ring to the board),
// the gate bar while closed; then every pair of balls.
//
// The net is not a collider: below the rim plane, above the net's bottom and inside the ring's
// plan circle a ball's sideways speed is damped hard, it is drawn gently to the middle and its
// fall slowed, so a basket drops nearly straight out of the bottom.
//
// Robustness: a ball that is slow and not on the floor or ramp for STUCK_S (balanced on the rim,
// the bracket, the rail or another ball) gets a deterministic nudge; one that keeps needing them,
// or is off the floor for ages, is taken out and put back at the top of the ramp. A ball whose
// centre leaves the cage is LOST and comes back at the top of the ramp after `lostBallS`.

import { machineGeometry, floorZ, sanitizeTuning } from './tuning.js';

export const DT = 1 / 120;
export const ST = { GATE: 0, FREE: 1, HELD: 2, LOST: 3 };

const K = 2 / 3; // hollow ball: I = K m r^2
const TAN_MASS = 1 + 1 / K; // a tangential impulse J changes the contact point's slip by J * this
const MAX_MOVE = 0.006; // m: most a ball moves in one substep
const SUB_MIN = 4; // fewest substeps per step (stable resting contacts)
const SUB_MAX = 48;
const ITERS = 2; // contact passes per substep
const REST_V = 0.12; // m/s: approach slower than this does not bounce
const EV_V = 0.3; // m/s: contact events only above this approach speed
const EV_GAP = 6; // ticks (50 ms) between two events of one kind from one ball
const TOUCH_GAP = 6; // ticks: a rim or board touch after this long without one counts as a new hit
const ROLL_RES = 0.12; // m/s^2: rolling resistance on the floor and ramp (so a ball really stops)
const SLEEP_V = 0.02; // m/s: a ball on the tray floor slower than this (and spin) is stopped
const REST_TRAY_V = 0.15; // m/s: slower than this in the tray is "at rest" (the tray event)
const GRAB_V = 0.8; // m/s: faster than this a ball in the tray cannot be grabbed
const STUCK_V = 0.15; // m/s: slower than this off the floor ...
const STUCK_TICKS = 42; // ... for this long (0.35 s): nudge
const AIR_TICKS = 480; // off the floor this long (4 s) whatever its speed: nudge
const NUDGE_MAX = 6; // this many nudges without reaching the floor: put it back at the ramp's top
const LIVE_TICKS = 12 * 120; // a shot not decided after 12 s is a miss (never seen: safety)
const MAX_SPEED = 12; // m/s: a shot is capped here
const NET_H = 4; // the net's sideways damping, times netDrag, 1/s
const NET_PULL = 20; // the net's pull to the middle, times netDrag, 1/s^2
const NET_SPIN = 2; // the net's spin damping, times netDrag, 1/s
const ROOF_KEEP = 0.2; // share of its sideways speed and spin a ball keeps when it hits the roof's net
const ROOF_KICK = 0.25; // times the speed it hit the roof at: the sagging net sends it toward the front
const RAIL_R = 0.02; // the front rail's rounded top
const GATE_H = 0.035; // the gate bar's axis this far above the ramp (along its normal)
const GATE_R = 0.012; // the gate bar's radius
const BRACKET_HW = 0.03; // the rim bracket's half width
const BRACKET_D = 0.03; // ...and its depth below the rim's top
const LOST_Y = -0.15; // a centre in front of this is out of the machine
const SETTLE_STEPS = 480; // a reset settles the balls against the gate this many silent steps
const RETURN_XS = [0, -0.15, 0.15, -0.25, 0.25, -0.07, 0.07];

// Contact kinds (index into the event names).
const C_TRAY = 0;
const C_RAMP = 1;
const C_WALL = 2;
const C_RAIL = 3;
const C_ROOF = 4;
const C_BOARD = 5;
const C_RIM = 6;
const C_GATE = 7;
const BOUNCE_ON = ['ramp', 'ramp', 'wall', 'rail', 'roof', null, null, 'rail'];

// Support bits (what held a ball up during the last substep).
const S_TRAY = 1;
const S_RAMP = 2;
const S_OTHER = 4;

const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

// Every field a ball carries, in the order getState writes them. The first block is the
// contract's; the rest is internal and needed to carry on bit for bit.
const FIELDS = [
  'id', 'st', 'x', 'y', 'z', 'vx', 'vy', 'vz', 'wx', 'wy', 'wz', 'shot', 'rimHits', 'boardHits', 'scored', 'lostS',
  'live', 'shotT', 'above', 'inHoop', 'up', 'sup', 'airT', 'slowT', 'nudges', 'inTray',
  'evRim', 'evBoard', 'evBounce', 'tRim', 'tBoard',
];

function makeBall(id) {
  return {
    id,
    st: ST.GATE,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    wx: 0,
    wy: 0,
    wz: 0,
    shot: 0,
    rimHits: 0,
    boardHits: 0,
    scored: false,
    lostS: 0,
    // internal
    live: false, // the shot is not decided yet
    shotT: 0, // the tick it was shot at
    above: false, // has been above the rim plane since the shot
    inHoop: false, // went down through the ring; waiting for it to leave the net
    up: false, // came up through the ring from below: this shot cannot score
    sup: 0, // support bits from the last substep
    airT: 0, // ticks since it last touched the floor or ramp
    slowT: 0, // ticks slow and unsupported
    nudges: 0,
    inTray: false, // the tray event has been sent for this stay in the tray
    evRim: -1000,
    evBoard: -1000,
    evBounce: -1000,
    tRim: -1000,
    tBoard: -1000,
  };
}

/**
 * @param {object} tuning
 */
export function createSim(tuning) {
  let tune = sanitizeTuning(tuning);
  const geo = machineGeometry();
  const r = geo.ballR;
  const events = [];
  let silent = false; // while a reset settles the balls: no events

  // Fixed pieces worked out once.
  const rampNy = geo.rampNy;
  const rampNz = geo.rampNz;
  const gateFootZ = floorZ(geo, geo.gateY);
  const gateBarY = geo.gateY + rampNy * GATE_H;
  const gateBarZ = gateFootZ + rampNz * GATE_H;
  const railY = -RAIL_R;
  const railTopZ = geo.railZ - RAIL_R;
  const inR = geo.rimR - geo.rimTube; // the ring's inside, to the tube's inner edge

  const balls = [];
  for (let i = 0; i < geo.balls; i++) balls.push(makeBall(i));

  const sim = {
    geo,
    balls,
    tick: 0,
    gateOpen: false,
    /** The gate bar while closed (for drawing): its axis and radius. */
    gate: { y: gateBarY, z: gateBarZ, r: GATE_R },
    openGate,
    reset,
    grab,
    drop,
    shoot,
    grabbable,
    step,
    getState,
    setState,
    setTuning,
  };

  // ---- inputs -------------------------------------------------------------

  function openGate() {
    if (sim.gateOpen) return;
    sim.gateOpen = true;
    for (let i = 0; i < balls.length; i++) if (balls[i].st === ST.GATE) balls[i].st = ST.FREE;
  }

  /** All balls back behind a closed gate, settled; the tick is kept. */
  function reset() {
    sim.gateOpen = false;
    // Three against the bar, the fourth up the ramp behind them (it settles onto the pile).
    const tb = Math.sqrt((r + GATE_R) * (r + GATE_R) - (r - GATE_H) * (r - GATE_H)) + 0.002;
    const xs = [-0.2, 0, 0.2, -0.1];
    const ups = [tb, tb, tb, tb + 0.2];
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      const fresh = makeBall(b.id);
      for (const k of FIELDS) b[k] = fresh[k];
      const u = ups[i % 4] + 0.19 * ((i / 4) | 0);
      const half = geo.halfW - r - 0.001;
      b.x = Math.max(-half, Math.min(half, xs[i % 4]));
      // Base point on the ramp at gateY, plus r along the normal, plus u up the slope.
      b.y = geo.gateY + rampNy * r + rampNz * u;
      b.z = gateFootZ + rampNz * r - rampNy * u;
      if (b.y > geo.backY - r - 0.001) {
        // Too far up: lift it so it sits on the others instead.
        b.y = geo.backY - r - 0.001;
        b.z += 0.1;
      }
    }
    // Let them settle silently so a fresh machine is at rest.
    const t0 = sim.tick;
    silent = true;
    for (let n = 0; n < SETTLE_STEPS; n++) step();
    silent = false;
    events.length = 0;
    sim.tick = t0;
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      b.vx = 0;
      b.vy = 0;
      b.vz = 0;
      b.wx = 0;
      b.wy = 0;
      b.wz = 0;
      b.evRim = b.evBoard = b.evBounce = b.tRim = b.tBoard = -1000;
      b.airT = 0;
      b.slowT = 0;
      b.nudges = 0;
    }
  }

  function inTrayRegion(b) {
    return b.y < geo.trayLen + r && b.z < r + 0.06;
  }

  function canGrab(b) {
    if (b.st !== ST.FREE || b.live) return false;
    if (!inTrayRegion(b)) return false;
    return b.vx * b.vx + b.vy * b.vy + b.vz * b.vz < GRAB_V * GRAB_V;
  }

  function grab(id) {
    const b = byId(id);
    if (!b || !canGrab(b)) return false;
    b.st = ST.HELD;
    stopBall(b);
    b.inTray = false;
    b.slowT = 0;
    b.airT = 0;
    b.nudges = 0;
    return true;
  }

  /** Set a held ball down in the tray at rest, at the free spot nearest (x, y). */
  function drop(id, x, y) {
    const b = byId(id);
    if (!b || b.st !== ST.HELD) return false;
    const half = geo.halfW - r - 0.001;
    const x0 = Math.max(-half, Math.min(half, num(x, 0)));
    const y0 = Math.max(r + 0.001, Math.min(geo.trayLen, num(y, r)));
    let bx = x0;
    let by = y0;
    if (overlapsAny(b, x0, y0, restZ(y0))) {
      let best = -1;
      let bestD = 0;
      // A grid over the tray and the bottom of the ramp, scanned in a fixed order.
      for (let iy = 0; iy <= 20; iy++) {
        const cy = r + 0.001 + iy * 0.02;
        for (let ix = 0; ix <= 26; ix++) {
          const cx = -half + (2 * half * ix) / 26;
          if (overlapsAny(b, cx, cy, restZ(cy))) continue;
          const d = (cx - x0) * (cx - x0) + (cy - y0) * (cy - y0);
          if (best < 0 || d < bestD) {
            best = 1;
            bestD = d;
            bx = cx;
            by = cy;
          }
        }
      }
    }
    b.st = ST.FREE;
    b.x = bx;
    b.y = by;
    b.z = restZ(by);
    stopBall(b);
    b.sup = by <= geo.trayLen ? S_TRAY : S_RAMP;
    b.inTray = inTrayRegion(b);
    return true;
  }

  /** A held ball flies. */
  function shoot(id, shot) {
    const b = byId(id);
    if (!b || b.st !== ST.HELD || !shot) return false;
    const vals = [shot.x, shot.y, shot.z, shot.vx, shot.vy, shot.vz];
    for (let i = 0; i < vals.length; i++) if (typeof vals[i] !== 'number' || !Number.isFinite(vals[i])) return false;
    const half = geo.halfW - r - 0.001;
    b.x = Math.max(-half, Math.min(half, shot.x));
    b.y = Math.max(-0.05, Math.min(geo.backY - r - 0.001, shot.y));
    b.z = Math.max(restZ(Math.max(0, b.y)), Math.min(geo.wallZ - r - 0.001, shot.z));
    let vx = shot.vx;
    let vy = shot.vy;
    let vz = shot.vz;
    const sp = Math.sqrt(vx * vx + vy * vy + vz * vz);
    if (sp > MAX_SPEED) {
      const k = MAX_SPEED / sp;
      vx *= k;
      vy *= k;
      vz *= k;
    }
    b.vx = vx;
    b.vy = vy;
    b.vz = vz;
    b.wx = num(shot.wx, 0);
    b.wy = num(shot.wy, 0);
    b.wz = num(shot.wz, 0);
    b.st = ST.FREE;
    b.shot = sim.tick;
    b.shotT = sim.tick;
    b.live = true;
    b.rimHits = 0;
    b.boardHits = 0;
    b.scored = false;
    b.above = b.z > geo.rimZ;
    b.inHoop = false;
    b.up = false;
    b.sup = 0;
    b.airT = 0;
    b.slowT = 0;
    b.nudges = 0;
    b.inTray = false;
    b.tRim = -1000;
    b.tBoard = -1000;
    return true;
  }

  function grabbable(out) {
    const a = out || [];
    a.length = 0;
    for (let i = 0; i < balls.length; i++) if (canGrab(balls[i])) a.push(balls[i].id);
    return a;
  }

  function setTuning(t) {
    tune = sanitizeTuning(t);
  }

  // ---- helpers --------------------------------------------------------------

  function byId(id) {
    for (let i = 0; i < balls.length; i++) if (balls[i].id === id) return balls[i];
    return null;
  }

  function stopBall(b) {
    b.vx = 0;
    b.vy = 0;
    b.vz = 0;
    b.wx = 0;
    b.wy = 0;
    b.wz = 0;
  }

  /** The height of a resting ball's centre over ground point y (tray or ramp). */
  function restZ(y) {
    if (y <= geo.trayLen) return r;
    const zr = (r - rampNy * (y - geo.trayLen)) / rampNz;
    return zr > r ? zr : r;
  }

  function overlapsAny(self, x, y, z) {
    const min = 2 * r + 0.002;
    for (let i = 0; i < balls.length; i++) {
      const o = balls[i];
      if (o === self || o.st === ST.HELD || o.st === ST.LOST) continue;
      const dx = o.x - x;
      const dy = o.y - y;
      const dz = o.z - z;
      if (dx * dx + dy * dy + dz * dz < min * min) return true;
    }
    return false;
  }

  function emit(e) {
    if (!silent) events.push(e);
  }

  function decide(b, scored) {
    if (!b.live) return;
    b.live = false;
    const shotTick = b.shotT;
    b.shot = 0;
    b.inHoop = false;
    if (scored) {
      b.scored = true;
      emit({ type: 'score', id: b.id, shotTick, swish: b.rimHits === 0 && b.boardHits === 0, bank: b.boardHits > 0 });
    } else {
      emit({ type: 'miss', id: b.id, shotTick });
    }
  }

  // Balls at the closed gate are simulated only while a reset settles them; then they wait, still.
  function moving(b) {
    return b.st === ST.FREE || (b.st === ST.GATE && (silent || sim.gateOpen));
  }

  // ---- contacts ---------------------------------------------------------------

  /**
   * Resolve one contact of ball b with a fixed surface: n is the unit normal out of the
   * surface toward the ball's centre, depth the overlap.
   */
  function contact(b, nx, ny, nz, depth, e, kind) {
    b.x += nx * depth;
    b.y += ny * depth;
    b.z += nz * depth;
    if (nz > 0.3) {
      if (kind === C_TRAY) b.sup |= S_TRAY;
      else if (kind === C_RAMP) b.sup |= S_RAMP;
      else b.sup |= S_OTHER;
    }
    // Contact point offset from the centre: rc = -r n.
    const rcx = -r * nx;
    const rcy = -r * ny;
    const rcz = -r * nz;
    // Velocity of the ball's surface at the contact point.
    const cvx = b.vx + (b.wy * rcz - b.wz * rcy);
    const cvy = b.vy + (b.wz * rcx - b.wx * rcz);
    const cvz = b.vz + (b.wx * rcy - b.wy * rcx);
    const vn = cvx * nx + cvy * ny + cvz * nz;
    if (vn < 0) {
      const ee = vn < -REST_V ? e : 0;
      const jn = -(1 + ee) * vn;
      b.vx += jn * nx;
      b.vy += jn * ny;
      b.vz += jn * nz;
      // Friction: take out the slip, up to mu times the normal impulse.
      let jx = -(cvx - vn * nx) / TAN_MASS;
      let jy = -(cvy - vn * ny) / TAN_MASS;
      let jz = -(cvz - vn * nz) / TAN_MASS;
      const jt2 = jx * jx + jy * jy + jz * jz;
      const lim = tune.rollFriction * jn;
      if (jt2 > lim * lim) {
        const s = lim / Math.sqrt(jt2);
        jx *= s;
        jy *= s;
        jz *= s;
      }
      b.vx += jx;
      b.vy += jy;
      b.vz += jz;
      const ki = 1 / (K * r * r);
      b.wx += (rcy * jz - rcz * jy) * ki;
      b.wy += (rcz * jx - rcx * jz) * ki;
      b.wz += (rcx * jy - rcy * jx) * ki;
      touched(b, kind, -vn);
    } else if (kind === C_RIM || kind === C_BOARD) {
      touched(b, kind, 0);
    }
    if (b.live && (kind === C_TRAY || kind === C_RAMP)) decide(b, false);
  }

  function touched(b, kind, speed) {
    const t = sim.tick;
    if (kind === C_RIM) {
      if (b.live && t - b.tRim > TOUCH_GAP) b.rimHits += 1;
      b.tRim = t;
      if (speed > EV_V && t - b.evRim >= EV_GAP) {
        b.evRim = t;
        emit({ type: 'rim', id: b.id, speed });
      }
    } else if (kind === C_BOARD) {
      if (b.live && t - b.tBoard > TOUCH_GAP) b.boardHits += 1;
      b.tBoard = t;
      if (speed > EV_V && t - b.evBoard >= EV_GAP) {
        b.evBoard = t;
        emit({ type: 'board', id: b.id, speed });
      }
    } else if (speed > EV_V && t - b.evBounce >= EV_GAP) {
      b.evBounce = t;
      emit({ type: 'bounce', id: b.id, on: BOUNCE_ON[kind], speed });
    }
  }

  /** Closest point of an axis-aligned box; contact if the ball overlaps it. */
  function boxContact(b, x0, x1, y0, y1, z0, z1, e, kind) {
    const px = b.x < x0 ? x0 : b.x > x1 ? x1 : b.x;
    const py = b.y < y0 ? y0 : b.y > y1 ? y1 : b.y;
    const pz = b.z < z0 ? z0 : b.z > z1 ? z1 : b.z;
    const dx = b.x - px;
    const dy = b.y - py;
    const dz = b.z - pz;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= r * r) return;
    if (d2 > 1e-12) {
      const d = Math.sqrt(d2);
      contact(b, dx / d, dy / d, dz / d, r - d, e, kind);
      return;
    }
    // The centre is inside the box: out through the nearest face.
    let best = b.x - x0;
    let nx = -1;
    let ny = 0;
    let nz = 0;
    if (x1 - b.x < best) {
      best = x1 - b.x;
      nx = 1;
    }
    if (b.y - y0 < best) {
      best = b.y - y0;
      nx = 0;
      ny = -1;
    }
    if (y1 - b.y < best) {
      best = y1 - b.y;
      nx = 0;
      ny = 1;
    }
    if (b.z - z0 < best) {
      best = b.z - z0;
      nx = 0;
      ny = 0;
      nz = -1;
    }
    if (z1 - b.z < best) {
      best = z1 - b.z;
      nx = 0;
      ny = 0;
      nz = 1;
    }
    contact(b, nx, ny, nz, best + r, e, kind);
  }

  /** A bar along x at (y, z) of radius rad. */
  function barContact(b, y, z, rad, e, kind) {
    const dy = b.y - y;
    const dz = b.z - z;
    const lim = r + rad;
    const d2 = dy * dy + dz * dz;
    if (d2 >= lim * lim || d2 < 1e-12) return;
    const d = Math.sqrt(d2);
    contact(b, 0, dy / d, dz / d, lim - d, e, kind);
  }

  function rimContact(b) {
    const dx = b.x;
    const dy = b.y - geo.rimY;
    const dz = b.z - geo.rimZ;
    const lim = r + geo.rimTube;
    if (dz > lim || dz < -lim) return;
    const p2 = dx * dx + dy * dy;
    if (p2 < 1e-12) return; // on the axis: nowhere near the tube
    const p = Math.sqrt(p2);
    if (p - geo.rimR > lim || geo.rimR - p > lim) return;
    const k = geo.rimR / p;
    const ex = dx - dx * k;
    const ey = dy - dy * k;
    const d2 = ex * ex + ey * ey + dz * dz;
    if (d2 >= lim * lim || d2 < 1e-12) return;
    const d = Math.sqrt(d2);
    contact(b, ex / d, ey / d, dz / d, lim - d, tune.rimBounce, C_RIM);
  }

  function staticContacts(b) {
    const eWall = tune.rampBounce;
    const halfW = geo.halfW;
    // Tray floor (also under the ramp, where the ramp plane is always the higher one).
    if (b.y >= 0 && b.z < r) contact(b, 0, 0, 1, r - b.z, eWall, C_TRAY);
    // Ramp.
    if (b.y > 0) {
      const d = rampNy * (b.y - geo.trayLen) + rampNz * b.z;
      if (d < r) contact(b, 0, rampNy, rampNz, r - d, eWall, C_RAMP);
    }
    // Front rail: a box with a round top.
    if (b.y < r && b.y > -2 * RAIL_R - r && b.z < geo.railZ + r) {
      boxContact(b, -halfW, halfW, -2 * RAIL_R, 0, -1, railTopZ, eWall, C_RAIL);
      barContact(b, railY, railTopZ, RAIL_R, eWall, C_RAIL);
    }
    if (b.y >= -2 * RAIL_R) {
      // Side walls.
      if (b.x < -halfW + r) contact(b, 1, 0, 0, -halfW + r - b.x, eWall, C_WALL);
      else if (b.x > halfW - r) contact(b, -1, 0, 0, b.x - (halfW - r), eWall, C_WALL);
      // Roof.
      if (b.z > geo.wallZ - r) {
        const vz0 = b.vz;
        contact(b, 0, 0, -1, b.z - (geo.wallZ - r), eWall, C_ROOF);
        if (vz0 > 0) {
          // The roof is slack netting: it swallows most of the ball's way along it, so the ball
          // drops from about where it hit (a ball hammered at the roof seldom falls in).
          b.vx *= ROOF_KEEP;
          b.vy *= ROOF_KEEP;
          b.wx *= ROOF_KEEP;
          b.wy *= ROOF_KEEP;
          b.wz *= ROOF_KEEP;
          // ...and it sags toward the open front, so the ball comes off it falling forward.
          b.vy -= ROOF_KICK * vz0;
        }
      }
    }
    // Back wall and backboard.
    if (b.y > geo.backY - r) {
      const onBoard = b.x <= geo.boardHalfW && b.x >= -geo.boardHalfW && b.z >= geo.boardZ0 && b.z <= geo.boardZ1;
      contact(b, 0, -1, 0, b.y - (geo.backY - r), onBoard ? tune.boardBounce : eWall, onBoard ? C_BOARD : C_WALL);
    }
    // Rim and bracket.
    if (b.z > geo.rimZ - 0.2 && b.z < geo.rimZ + 0.2 && b.y > geo.rimY - 0.25) {
      rimContact(b);
      if (b.y > geo.rimY + geo.rimR - r && b.x < BRACKET_HW + r && b.x > -BRACKET_HW - r) {
        boxContact(b, -BRACKET_HW, BRACKET_HW, geo.rimY + geo.rimR, geo.backY, geo.rimZ - BRACKET_D, geo.rimZ + geo.rimTube, tune.rimBounce, C_RIM);
      }
    }
    // Gate bar.
    if (!sim.gateOpen) barContact(b, gateBarY, gateBarZ, GATE_R, eWall, C_GATE);
  }

  function pairContact(a, b) {
    let nx = a.x - b.x;
    let ny = a.y - b.y;
    let nz = a.z - b.z;
    const min = 2 * r;
    const d2 = nx * nx + ny * ny + nz * nz;
    if (d2 >= min * min) return;
    let d = Math.sqrt(d2);
    if (d < 1e-9) {
      // Exactly on top of each other (never in play): part them along y.
      nx = 0;
      ny = 1;
      nz = 0;
      d = 0;
    } else {
      nx /= d;
      ny /= d;
      nz /= d;
    }
    const half = (min - d) / 2;
    a.x += nx * half;
    a.y += ny * half;
    a.z += nz * half;
    b.x -= nx * half;
    b.y -= ny * half;
    b.z -= nz * half;
    if (nz > 0.3) a.sup |= S_OTHER;
    else if (nz < -0.3) b.sup |= S_OTHER;
    // a's contact point at -r n, b's at +r n.
    const rcx = -r * nx;
    const rcy = -r * ny;
    const rcz = -r * nz;
    const avx = a.vx + (a.wy * rcz - a.wz * rcy);
    const avy = a.vy + (a.wz * rcx - a.wx * rcz);
    const avz = a.vz + (a.wx * rcy - a.wy * rcx);
    const bvx = b.vx - (b.wy * rcz - b.wz * rcy);
    const bvy = b.vy - (b.wz * rcx - b.wx * rcz);
    const bvz = b.vz - (b.wx * rcy - b.wy * rcx);
    const cvx = avx - bvx;
    const cvy = avy - bvy;
    const cvz = avz - bvz;
    const vn = cvx * nx + cvy * ny + cvz * nz;
    if (vn >= 0) return;
    const ee = vn < -REST_V ? tune.ballBounce : 0;
    const jn = (-(1 + ee) * vn) / 2;
    a.vx += jn * nx;
    a.vy += jn * ny;
    a.vz += jn * nz;
    b.vx -= jn * nx;
    b.vy -= jn * ny;
    b.vz -= jn * nz;
    let jx = -(cvx - vn * nx) / (2 * TAN_MASS);
    let jy = -(cvy - vn * ny) / (2 * TAN_MASS);
    let jz = -(cvz - vn * nz) / (2 * TAN_MASS);
    const jt2 = jx * jx + jy * jy + jz * jz;
    const lim = tune.rollFriction * jn;
    if (jt2 > lim * lim) {
      const s = lim / Math.sqrt(jt2);
      jx *= s;
      jy *= s;
      jz *= s;
    }
    a.vx += jx;
    a.vy += jy;
    a.vz += jz;
    b.vx -= jx;
    b.vy -= jy;
    b.vz -= jz;
    const ki = 1 / (K * r * r);
    const dwx = (rcy * jz - rcz * jy) * ki;
    const dwy = (rcz * jx - rcx * jz) * ki;
    const dwz = (rcx * jy - rcy * jx) * ki;
    a.wx += dwx;
    a.wy += dwy;
    a.wz += dwz;
    b.wx += dwx;
    b.wy += dwy;
    b.wz += dwz;
    const t = sim.tick;
    if (-vn > EV_V && t - a.evBounce >= EV_GAP) {
      a.evBounce = t;
      emit({ type: 'bounce', id: a.id, on: 'ball', speed: -vn });
    }
  }

  // ---- the step ---------------------------------------------------------------

  function substep(h) {
    const g = tune.gravity;
    const rimZ = geo.rimZ;
    const netZ = geo.netZ;
    const rimR = geo.rimR;
    const nd = tune.netDrag;
    // Forces and moves.
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      if (!moving(b)) continue;
      b.vz -= g * h;
      if (b.sup & (S_TRAY | S_RAMP)) {
        if (b.sup & S_RAMP) {
          // The ramp's pull is gravity along the slope times returnSpeed: add the difference.
          // Downhill along the ramp: (0, -nz, ny); gravity's share along it is g * (-ny).
          const a = (tune.returnSpeed - 1) * g * -rampNy * h;
          b.vy += -rampNz * a;
          b.vz += rampNy * a;
        }
        const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
        let f = 1 - tune.rollDrag * h;
        if (sp > 1e-9) f -= (ROLL_RES * h) / sp;
        if (f < 0) f = 0;
        b.vx *= f;
        b.vy *= f;
        b.vz *= f;
        b.wx *= f;
        b.wy *= f;
        b.wz *= f;
      }
      // The net.
      if (nd > 0 && b.z < rimZ && b.z > netZ) {
        const dy = b.y - geo.rimY;
        if (b.x * b.x + dy * dy < rimR * rimR) {
          let kh = NET_H * nd * h;
          if (kh > 0.5) kh = 0.5;
          const kp = NET_PULL * nd * h;
          b.vx -= b.vx * kh + b.x * kp;
          b.vy -= b.vy * kh + dy * kp;
          if (b.vz < 0) {
            let kv = nd * h;
            if (kv > 0.5) kv = 0.5;
            b.vz -= b.vz * kv;
          }
          let ks = NET_SPIN * nd * h;
          if (ks > 0.5) ks = 0.5;
          b.wx -= b.wx * ks;
          b.wy -= b.wy * ks;
          b.wz -= b.wz * ks;
        }
      }
      pz[i] = b.z;
      b.x += b.vx * h;
      b.y += b.vy * h;
      b.z += b.vz * h;
    }
    // Contacts.
    for (let it = 0; it < ITERS; it++) {
      for (let i = 0; i < balls.length; i++) {
        const b = balls[i];
        if (!moving(b)) continue;
        if (it === 0) b.sup = 0;
        staticContacts(b);
      }
      for (let i = 0; i < balls.length; i++) {
        const a = balls[i];
        if (!moving(a)) continue;
        for (let j = i + 1; j < balls.length; j++) {
          const b = balls[j];
          if (!moving(b)) continue;
          pairContact(a, b);
        }
      }
    }
    // The hoop: crossings of the rim plane.
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      if (!moving(b)) continue;
      const dy = b.y - geo.rimY;
      const p2 = b.x * b.x + dy * dy;
      const z0 = pz[i];
      if (z0 >= rimZ && b.z < rimZ) {
        if (p2 < inR * inR) {
          emit({ type: 'net', id: b.id, speed: Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz) });
          if (b.live && b.above && !b.up) b.inHoop = true;
        }
      } else if (z0 < rimZ && b.z >= rimZ) {
        if (b.inHoop) b.inHoop = false; // popped back out
        else if (b.live && p2 < rimR * rimR) b.up = true; // up through the hoop from below
      }
      if (b.live) {
        if (b.z > rimZ) b.above = true;
        if (b.inHoop && b.z < netZ) {
          if (p2 < rimR * rimR) decide(b, true);
          else b.inHoop = false;
        }
      }
    }
  }

  const pz = new Array(balls.length).fill(0);

  function nudge(b) {
    b.nudges += 1;
    const sx = b.x > 0 ? 1 : b.x < 0 ? -1 : b.id % 2 ? 1 : -1;
    const m = 0.3 * (1 + 0.5 * b.nudges);
    b.vx += sx * m;
    b.vy += (b.y < 0.45 ? 0.5 : -0.5) * m;
    b.vz += 0.4 * m;
    b.slowT = 0;
  }

  /** Put a ball back at rest at the top of the ramp. False when there is no room yet. */
  function returnBall(b) {
    const y = geo.backY - r - 0.002;
    const z = restZ(y) + 0.001;
    for (let k = 0; k < RETURN_XS.length; k++) {
      const x = RETURN_XS[k];
      if (overlapsAny(b, x, y, z)) continue;
      b.x = x;
      b.y = y;
      b.z = z;
      stopBall(b);
      b.st = sim.gateOpen ? ST.FREE : ST.GATE;
      b.lostS = 0;
      b.sup = 0;
      b.airT = 0;
      b.slowT = 0;
      b.nudges = 0;
      b.inTray = false;
      return true;
    }
    return false;
  }

  function lose(b) {
    b.st = ST.LOST;
    b.lostS = 0;
    stopBall(b);
    b.inTray = false;
    emit({ type: 'lost', id: b.id });
    decide(b, false);
  }

  function step() {
    events.length = 0;
    sim.tick += 1;
    let m = 0;
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      if (!moving(b)) continue;
      const s2 = b.vx * b.vx + b.vy * b.vy + b.vz * b.vz;
      if (s2 > m) m = s2;
    }
    let n = Math.ceil((Math.sqrt(m) * DT) / MAX_MOVE);
    if (n < SUB_MIN) n = SUB_MIN;
    if (n > SUB_MAX) n = SUB_MAX;
    const h = DT / n;
    for (let k = 0; k < n; k++) substep(h);

    const halfW = geo.halfW;
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      if (b.st === ST.LOST) {
        b.lostS += DT;
        if (b.lostS >= tune.lostBallS && returnBall(b)) emit({ type: 'back', id: b.id });
        continue;
      }
      if (!moving(b)) continue;
      // Out of the cage?
      const outFront = b.y < -2 * RAIL_R && (b.z > geo.wallZ - r || b.x > halfW - r || b.x < -halfW + r);
      if (outFront || b.y < LOST_Y || b.z < -0.25 || b.x < -halfW - 0.02 || b.x > halfW + 0.02 || b.y > geo.backY + 0.02 || b.z > geo.wallZ + 0.02) {
        lose(b);
        continue;
      }
      const s2 = b.vx * b.vx + b.vy * b.vy + b.vz * b.vz;
      // Stop a ball lying still on the tray floor.
      if (b.sup & S_TRAY && b.y < geo.trayLen && s2 < SLEEP_V * SLEEP_V) {
        const w2 = (b.wx * b.wx + b.wy * b.wy + b.wz * b.wz) * r * r;
        if (w2 < SLEEP_V * SLEEP_V) stopBall(b);
      }
      // The tray: at rest and grabbable.
      if (inTrayRegion(b) && b.st === ST.FREE) {
        if (!b.inTray && !b.live && s2 < REST_TRAY_V * REST_TRAY_V) {
          b.inTray = true;
          emit({ type: 'tray', id: b.id });
        }
      } else if (b.y > geo.trayLen + r + 0.02 || b.z > r + 0.08) {
        b.inTray = false;
      }
      if (b.live && sim.tick - b.shotT > LIVE_TICKS) decide(b, false);
      // Stuck somewhere off the floor?
      if (b.st !== ST.FREE) continue;
      if (b.sup & (S_TRAY | S_RAMP)) {
        b.airT = 0;
        b.slowT = 0;
        b.nudges = 0;
        continue;
      }
      b.airT += 1;
      if (s2 < STUCK_V * STUCK_V) b.slowT += 1;
      else b.slowT = 0;
      if (b.slowT >= STUCK_TICKS || b.airT >= AIR_TICKS) {
        if (b.nudges >= NUDGE_MAX) {
          lose(b);
          b.lostS = tune.lostBallS; // back at the next step there is room
          continue;
        }
        if (b.airT >= AIR_TICKS) b.airT = AIR_TICKS / 2;
        nudge(b);
      }
    }
    return events;
  }

  // ---- state --------------------------------------------------------------------

  function getState() {
    return {
      tick: sim.tick,
      gateOpen: sim.gateOpen,
      balls: balls.map((b) => FIELDS.map((k) => b[k])),
    };
  }

  function setState(s) {
    if (!s || typeof s !== 'object') return;
    sim.tick = num(s.tick, 0) | 0;
    sim.gateOpen = s.gateOpen === true;
    const list = Array.isArray(s.balls) ? s.balls : [];
    for (let i = 0; i < balls.length && i < list.length; i++) {
      const a = list[i];
      if (!Array.isArray(a)) continue;
      const b = balls[i];
      const fresh = makeBall(b.id);
      for (let k = 0; k < FIELDS.length; k++) {
        const key = FIELDS[k];
        const v = a[k];
        const d = fresh[key];
        b[key] = typeof d === 'boolean' ? v === true : num(v, d);
      }
    }
  }

  reset();
  return sim;
}
