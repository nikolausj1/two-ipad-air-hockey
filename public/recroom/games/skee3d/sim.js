// Skee Ball in 3D: the ball's physics. Pure: no DOM, no clock, no Math.random; runs under plain node.
// Deterministic: a fixed step, a seeded generator, balls and colliders in a fixed order. Written by
// package A. See docs/rec-room/CONTRACT-skee3d.md sections 4 and 8.
//
// Model. One ball in play at a time: a solid sphere (inertia K m r^2) with linear and angular
// velocity in the machine's frame (x right, y up the lane, z up). A fixed step of 1/240 s is cut into
// substeps short enough that the ball never moves more than MAX_MOVE (7 mm) in one, so the rings'
// thin walls are never tunnelled. Each substep: gravity and air drag, move, then two passes of
// contacts. A contact pushes the ball straight out of the surface, then takes an impulse at the
// contact point: a normal one with restitution (none below REST_V, so a ball lies still) and a
// tangential one limited by Coulomb friction that trades sliding for spin, so a ball skids until it
// rolls true. On the lane, the hop and the board a ball that rolls also loses a little speed to rolling
// resistance, and side spin (about the surface's normal) turns its heading and is used up.
//
// Colliders: the lane (a plane), the hop (a circular arc, tangent to the lane) and its lip (an edge),
// the rails (planes, as tall as the hop needs), the gutter (a pit with a floor), the board (a tilted
// plane) and its near edge, the board's side and top walls and the net cage (planes: below the wall
// tops they are walls, above them a soft net), and every ring's wall (a vertical capsule swept round
// the ring: its top is round, so a ball can sit on a rim, rattle and fall either way).
//
// How a ball ends, within 12 s: 'drop' (it is inside a hole's radius less dropMargin, low, and slow
// enough to fall in) or 'back' (it did not clear the hop and rolled back, or fell in the gutter, or
// came to rest on the lane). A ball at rest on the board is nudged down-slope; one not decided after
// 10 s drops in the hole of the smallest ring it is in, else the 10. `stats` counts these.

import { TUNING, sanitizeTuning, geometry } from './tuning.js';

export const DT = 1 / 240; // the fixed step, seconds
export const LIVE_S = 12; // no ball lives longer than this
export const FORCE_S = 10; // a ball not decided by now is dropped in a hole

const MAX_MOVE = 0.007; // m: the most a ball moves in one substep
const SUB_MIN = 2;
const SUB_MAX = 14;
const ITERS = 2; // contact passes per substep
const REST_V = 0.15; // m/s: approach slower than this does not bounce
const EV_V = 0.35; // m/s: contact events only above this approach speed
const EV_GAP = 0.06; // s between two events of one kind
const ROLL_SLIP = 0.05; // m/s: slower contact slip than this counts as rolling
const REST_SPEED = 0.04; // m/s: slower than this on a surface is at rest
const BOARD_REST_S = 0.3; // s at rest on the board before the nudge
const LANE_REST_S = 0.35; // s at rest on the lane before the ball counts as come back
const NUDGE_V = 0.3; // m/s: the nudge down the slope
const BACK_Y = 0.03; // a ball rolling back is 'back' when it is this far down the lane from the hop's foot
const SINK_DEPTH = 0.13; // m: how far a dropped ball falls below the board before it rests
const SETTLE_S = 3; // a ball that has come back is stopped after this long
const MAX_SPIN = 250; // rad/s: safety cap on any spin

/** A small seeded generator (mulberry32). */
function rngNext(S) {
  S.rng = (S.rng + 0x6d2b79f5) | 0;
  let t = S.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/**
 * @param {{ geo?: object, tuning?: object, seed?: number }} [o]
 */
export function createSim({ geo, tuning, seed } = {}) {
  const T = sanitizeTuning(tuning || (geo && geo.tuning) || TUNING);
  const G = geo || geometry(T);
  const r = G.ballR;
  const K = T.ballInertiaK;
  const TAN = 1 + 1 / K;
  const Kr = K * r;
  const g = T.gravity;

  const hop = G.hop;
  const hy0 = hop.y0;
  const hy1 = hop.y1;
  const hopR = hop.R;
  const sinEx = Math.sin(hop.exit);
  const lipZ = hop.lip[1];
  const rails = G.rails;
  const bd = G.board;
  const bOY = bd.origin[1];
  const bOZ = bd.origin[2];
  const ct = Math.cos(bd.tilt);
  const st = Math.sin(bd.tilt);
  const bLen = bd.length;
  const wl = G.walls;
  const uMax = wl.uMax;
  const zFloorPit = G.gutter.zFloor;
  const bnY = G.gutter.y1; // the board's near edge, y
  const bnZ = bOZ;
  const cageH = G.cage.h;
  const sideX = uMax - r;
  const railX = rails.innerX - r;

  // Each ring stands a hair off true (up to 0.6 mm, fixed): a ball cannot balance on the top of a round
  // wall in a perfectly symmetric world, it rolls off one side or the other, as on a real board.
  const rings = G.rings.map((q, i) => ({
    id: q.id,
    value: q.value,
    shoe: !!q.shoe,
    cu: q.c[0] + (((i * 5) % 7) - 3) * 0.0005,
    cv: q.c[1],
    R: q.R,
    rc: q.R - q.wallT / 2, // the wall's centre line
    cap: q.wallT / 2, // its round top's radius
    wallH: q.wallH,
    hTop: q.wallH - q.wallT / 2,
    hu: q.hole.c[0],
    hv: q.hole.c[1],
    dropR: q.hole.R - T.dropMargin * r,
  }));
  const shoeIdx = rings.findIndex((q) => q.shoe);

  // ---- the state -----------------------------------------------------------------------------
  const ball = { p: [0, 0, 0], v: [0, 0, 0], w: [0, 0, 0], q: [0, 0, 0, 1], state: 'lane', ring: null };
  const p = ball.p;
  const v = ball.v;
  const w = ball.w;
  const q = ball.q;
  const prevP = [0, 0, 0];
  const prevQ = [0, 0, 0, 1];
  const events = [];
  const tmpB = [0, 0, 0];

  const KINDS = ['rail', 'hop', 'land', 'rim', 'wall', 'net'];
  const S = {
    has: false,
    ended: null, // null | 'drop' | 'back'
    frozen: false,
    rng: (seed | 0) ^ 0x9e3779b9,
    acc: 0,
    t: 0, // simulated seconds since the ball was rolled
    endT: 0, // seconds since it ended
    restT: 0,
    nudges: 0,
    hopped: false,
    sup: 0, // the substep's support: 0 none, 1 lane, 2 hop, 3 board
    snx: 0,
    sny: 0,
    snz: 1,
    result: null, // { t, ring, value } of the ball that ended
    // the dropped ball's fall, in board coordinates
    su: 0,
    sv: 0,
    sh: 0,
    svh: 0,
    hu: 0,
    hv: 0,
    last: [0, 0, 0, 0, 0, 0], // the event clock per kind
  };
  const stats = { balls: 0, nudges: 0, forced: 0, lost: 0 };

  // ---- events ---------------------------------------------------------------------------------
  function emit(kind, speed, ringIdx) {
    const ki = KINDS.indexOf(kind);
    if (speed < EV_V) return;
    if (ki >= 0) {
      if (S.t - S.last[ki] < EV_GAP && S.last[ki] > 0) return;
      S.last[ki] = S.t > 0 ? S.t : 1e-9;
    }
    const e = { t: kind, speed, p: [p[0], p[1], p[2]] };
    if (ringIdx != null && ringIdx >= 0) {
      e.ring = rings[ringIdx].id;
      e.value = rings[ringIdx].value;
    }
    events.push(e);
  }

  // ---- one contact ----------------------------------------------------------------------------
  // Push the ball out along the unit normal n (pointing from the surface to the ball) by `pen`, then
  // an impulse: normal with restitution `e`, tangential limited by mu times the normal impulse.
  // Returns the approach speed (0 when the ball was already leaving).
  function contact(nx, ny, nz, pen, e, mu) {
    p[0] += nx * pen;
    p[1] += ny * pen;
    p[2] += nz * pen;
    const vn = v[0] * nx + v[1] * ny + v[2] * nz;
    if (vn >= 0) return 0;
    const appr = -vn;
    const re = appr > REST_V ? e : 0;
    const jn = appr * (1 + re);
    v[0] += nx * jn;
    v[1] += ny * jn;
    v[2] += nz * jn;
    // contact point velocity: v - r (w x n), tangential part
    const wxn0 = w[1] * nz - w[2] * ny;
    const wxn1 = w[2] * nx - w[0] * nz;
    const wxn2 = w[0] * ny - w[1] * nx;
    let c0 = v[0] - r * wxn0;
    let c1 = v[1] - r * wxn1;
    let c2 = v[2] - r * wxn2;
    const cn = c0 * nx + c1 * ny + c2 * nz;
    c0 -= cn * nx;
    c1 -= cn * ny;
    c2 -= cn * nz;
    const cs = Math.sqrt(c0 * c0 + c1 * c1 + c2 * c2);
    if (cs > 1e-9) {
      let jt = cs / TAN;
      const lim = mu * jn;
      if (jt > lim) jt = lim;
      const jx = (-c0 / cs) * jt;
      const jy = (-c1 / cs) * jt;
      const jz = (-c2 / cs) * jt;
      v[0] += jx;
      v[1] += jy;
      v[2] += jz;
      w[0] -= (ny * jz - nz * jy) / Kr;
      w[1] -= (nz * jx - nx * jz) / Kr;
      w[2] -= (nx * jy - ny * jx) / Kr;
    }
    return appr;
  }

  function support(kind, nx, ny, nz) {
    S.sup = kind;
    S.snx = nx;
    S.sny = ny;
    S.snz = nz;
  }

  // ---- the colliders ---------------------------------------------------------------------------
  function collide() {
    // ---- the lane, the hop and its lip ----
    let py = p[1];
    if (py <= hy0) {
      if (p[2] < r) {
        contact(0, 0, 1, r - p[2], T.hopRest, T.laneSlideMu);
        support(1, 0, 0, 1);
      }
    } else if (py < hy1 + r) {
      const s = py - hy0;
      const zc = p[2] - hopR;
      const d = Math.sqrt(s * s + zc * zc);
      if (d > hopR - r && s <= sinEx * d) {
        contact(0, -s / d, -zc / d, d - (hopR - r), T.hopRest, T.laneSlideMu);
        support(2, 0, -s / d, -zc / d);
      }
    }
    {
      const dy = p[1] - hy1;
      const dz = p[2] - lipZ;
      const d2 = dy * dy + dz * dz;
      if (d2 < r * r && d2 > 1e-12) {
        const d = Math.sqrt(d2);
        const ny = dy / d;
        const nz = dz / d;
        contact(0, ny, nz, r - d, T.hopRest, T.laneSlideMu);
        if (nz > 0.3) support(2, 0, ny, nz);
      }
    }

    // ---- the rails, the near end, the board's side walls ----
    py = p[1];
    if (py < hy1) {
      const lim = railX;
      if (p[0] > lim) {
        const top = rails.top + (py > hy0 ? G.hopZ(py).z : 0);
        if (p[2] < top + r) {
          const ap = contact(-1, 0, 0, p[0] - lim, T.railRest, T.railMu);
          emit('rail', ap, -1);
        }
      } else if (p[0] < -lim) {
        const top = rails.top + (py > hy0 ? G.hopZ(py).z : 0);
        if (p[2] < top + r) {
          const ap = contact(1, 0, 0, -lim - p[0], T.railRest, T.railMu);
          emit('rail', ap, -1);
        }
      }
      if (p[1] < r) {
        const ap = contact(0, 1, 0, r - p[1], T.railRest, T.railMu);
        emit('rail', ap, -1);
      }
    } else {
      // beyond the lip the board's side walls stand (in the gutter too)
      toBoard(tmpB);
      const hb = tmpB[2];
      const net = hb > wl.h + r * 0.5;
      if (p[0] > sideX) {
        const ap = contact(-1, 0, 0, p[0] - sideX, net ? T.netRest : T.wallRest, T.railMu);
        if (net) netHit(ap);
        else emit('wall', ap, -1);
      } else if (p[0] < -sideX) {
        const ap = contact(1, 0, 0, -sideX - p[0], net ? T.netRest : T.wallRest, T.railMu);
        if (net) netHit(ap);
        else emit('wall', ap, -1);
      }
    }

    // ---- the gutter ----
    py = p[1];
    if (py > hy1 && py < bnY) {
      if (p[2] < zFloorPit + r) {
        contact(0, 0, 1, zFloorPit + r - p[2], 0.1, 0.4);
        support(1, 0, 0, 1);
        if (!S.ended) end('back', null);
      }
      if (py < hy1 + r && p[2] < lipZ) contact(0, 1, 0, hy1 + r - py, 0.3, 0.3);
      if (py > bnY - r && p[2] < bnZ) contact(0, -1, 0, py - (bnY - r), 0.3, 0.3);
      if (p[2] < -0.012 && !S.ended) end('back', null);
    }

    // ---- the board ----
    toBoard(tmpB);
    const bu = tmpB[0];
    const bv = tmpB[1];
    let bh = tmpB[2];
    if (bv >= 0) {
      if (bh < r && bh > -r) {
        let e = T.boardRest;
        if (T.bounceJitter > 0 && -(v[2] * ct - v[1] * st) > REST_V) e *= 1 + T.bounceJitter * (2 * rngNext(S) - 1);
        const ap = contact(0, -st, ct, r - bh, e, T.boardMu);
        support(3, 0, -st, ct);
        emit('land', ap, -1);
        bh = r;
      }
    } else if (py > bnY - r) {
      const dy = p[1] - bnY;
      const dz = p[2] - bnZ;
      const d2 = dy * dy + dz * dz;
      if (d2 < r * r && d2 > 1e-12) {
        const d = Math.sqrt(d2);
        contact(0, dy / d, dz / d, r - d, T.boardRest, T.boardMu);
      }
    }
    if (bv > bLen - r && bv < bLen + 2 * r) {
      // the top wall: the board's up-slope direction is (0, ct, st)
      const net = bh > wl.h + r * 0.5;
      const ap = contact(0, -ct, -st, bv - (bLen - r), net ? T.netRest : T.wallRest, T.railMu);
      if (net) netHit(ap);
      else emit('wall', ap, -1);
    }
    toBoard(tmpB);
    bh = tmpB[2];
    if (bh > cageH - r && bv > -r && bv < bLen + r) {
      const ap = contact(0, st, -ct, bh - (cageH - r), T.netRest, T.railMu);
      netHit(ap);
    }

    // ---- the rings' walls ----
    if (bv >= -r && bv <= bLen + r && bh < rings[0].wallH + 2 * r) {
      toBoard(tmpB);
      const cu = tmpB[0];
      const cv = tmpB[1];
      const ch = tmpB[2];
      for (let i = 0; i < rings.length; i++) {
        const q2 = rings[i];
        const du = cu - q2.cu;
        const dv = cv - q2.cv;
        if (q2.shoe && dv > 0) continue;
        const rho2 = du * du + dv * dv;
        const lo = q2.rc - r - q2.cap;
        const hi = q2.rc + r + q2.cap;
        if (rho2 > hi * hi || rho2 < lo * lo) continue;
        const rho = Math.sqrt(rho2);
        if (rho < 1e-9) continue;
        const dRad = rho - q2.rc;
        const hc = ch < 0 ? 0 : ch > q2.hTop ? q2.hTop : ch;
        const dh = ch - hc;
        const d2 = dRad * dRad + dh * dh;
        const reach = r + q2.cap;
        if (d2 >= reach * reach || d2 < 1e-14) continue;
        const d = Math.sqrt(d2);
        const nrad = dRad / d;
        const nu = (nrad * du) / rho;
        const nv = (nrad * dv) / rho;
        const nh = dh / d;
        const rim = hc >= q2.hTop - 1e-9 && ch > hc;
        const ap = contact(nu, nv * ct - nh * st, nv * st + nh * ct, reach - d, rim ? T.rimRest : T.ringWallRest, T.boardMu);
        emit(rim ? 'rim' : 'wall', ap, i);
      }
    }
  }

  function toBoard(out) {
    const dy = p[1] - bOY;
    const dz = p[2] - bOZ;
    out[0] = p[0];
    out[1] = dy * ct + dz * st;
    out[2] = -dy * st + dz * ct;
  }

  function netHit(ap) {
    if (ap <= 0) return;
    const k = Math.exp(-T.netDrag * 0.1);
    v[0] *= k;
    v[1] *= k;
    v[2] *= k;
    w[0] *= k;
    w[1] *= k;
    w[2] *= k;
    emit('net', ap, -1);
  }

  // ---- a ball's life ---------------------------------------------------------------------------
  function end(kind, ringIdx) {
    S.ended = kind;
    S.endT = 0;
    S.restT = 0;
    ball.state = kind;
    ball.ring = ringIdx != null && ringIdx >= 0 ? rings[ringIdx].id : null;
    const e = { t: kind, speed: Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]), p: [p[0], p[1], p[2]] };
    S.result = { t: kind, ring: ball.ring, value: null };
    if (ringIdx != null && ringIdx >= 0) {
      e.ring = rings[ringIdx].id;
      e.value = rings[ringIdx].value;
      S.result.value = rings[ringIdx].value;
    }
    events.push(e);
    if (kind === 'drop') {
      const ri = rings[ringIdx];
      toBoard(tmpB);
      S.su = tmpB[0];
      S.sv = tmpB[1];
      S.sh = tmpB[2];
      S.svh = v[2] * ct - v[1] * st;
      if (S.svh > 0) S.svh = 0;
      S.hu = ri.hu;
      S.hv = ri.hv;
    }
  }

  /** Is the ball in a hole, low and slow enough to fall in? Returns the ring's index or -1. */
  function holeUnder() {
    toBoard(tmpB);
    const bu = tmpB[0];
    const bv = tmpB[1];
    const bh = tmpB[2];
    if (bv < 0 || bv > bLen || bh > 1.7 * r) return -1;
    const vu = v[0];
    const vv = v[1] * ct + v[2] * st;
    if (Math.sqrt(vu * vu + vv * vv) > T.dropSpeed) return -1;
    for (let i = 0; i < rings.length; i++) {
      const q2 = rings[i];
      const du = bu - q2.hu;
      const dv = bv - q2.hv;
      if (du * du + dv * dv < q2.dropR * q2.dropR) return i;
    }
    return -1;
  }

  /** The smallest ring the ball is inside, else the horseshoe: for the fail-safe. */
  function nearestHole() {
    toBoard(tmpB);
    let best = shoeIdx;
    let bestR = Infinity;
    for (let i = 0; i < rings.length; i++) {
      const q2 = rings[i];
      if (q2.shoe) continue;
      const du = tmpB[0] - q2.cu;
      const dv = tmpB[1] - q2.cv;
      if (du * du + dv * dv < q2.R * q2.R && q2.R < bestR) {
        bestR = q2.R;
        best = i;
      }
    }
    return best;
  }

  function substep(h) {
    v[2] -= g * h;
    const dk = 1 - T.airDrag * h;
    v[0] *= dk;
    v[1] *= dk;
    v[2] *= dk;
    p[0] += v[0] * h;
    p[1] += v[1] * h;
    p[2] += v[2] * h;
    const hh = 0.5 * h;
    const qx = q[0];
    const qy = q[1];
    const qz = q[2];
    const qw = q[3];
    q[0] = qx + hh * (w[0] * qw + w[1] * qz - w[2] * qy);
    q[1] = qy + hh * (w[1] * qw + w[2] * qx - w[0] * qz);
    q[2] = qz + hh * (w[2] * qw + w[0] * qy - w[1] * qx);
    q[3] = qw + hh * (-w[0] * qx - w[1] * qy - w[2] * qz);

    S.sup = 0;
    for (let it = 0; it < ITERS; it++) collide();

    if (S.sup) surfaceEffects(h);
  }

  // rolling resistance, the turn of side spin and its decay, on the surface that held the ball
  function surfaceEffects(h) {
    const nx = S.snx;
    const ny = S.sny;
    const nz = S.snz;
    const kind = S.sup;
    // tangential velocity
    const vn = v[0] * nx + v[1] * ny + v[2] * nz;
    let t0 = v[0] - vn * nx;
    let t1 = v[1] - vn * ny;
    let t2 = v[2] - vn * nz;
    const sp = Math.sqrt(t0 * t0 + t1 * t1 + t2 * t2);
    const wn = w[0] * nx + w[1] * ny + w[2] * nz;
    let wt0 = w[0] - wn * nx;
    let wt1 = w[1] - wn * ny;
    let wt2 = w[2] - wn * nz;
    // slip of the contact point
    const wxn0 = w[1] * nz - w[2] * ny;
    const wxn1 = w[2] * nx - w[0] * nz;
    const wxn2 = w[0] * ny - w[1] * nx;
    let c0 = v[0] - r * wxn0;
    let c1 = v[1] - r * wxn1;
    let c2 = v[2] - r * wxn2;
    const cn = c0 * nx + c1 * ny + c2 * nz;
    c0 -= cn * nx;
    c1 -= cn * ny;
    c2 -= cn * nz;
    const slip = Math.sqrt(c0 * c0 + c1 * c1 + c2 * c2);
    const rolling = slip < ROLL_SLIP;

    // rolling resistance
    if (sp > 1e-9) {
      const dec = (kind === 3 ? T.boardRollRes : T.laneRollRes) * g * h;
      const f = sp > dec ? (sp - dec) / sp : 0;
      if (f < 1) {
        t0 *= f;
        t1 *= f;
        t2 *= f;
        if (rolling) {
          wt0 *= f;
          wt1 *= f;
          wt2 *= f;
        }
      }
    }
    // side spin turns the heading
    const k = T.spinCurve * (kind === 3 ? T.boardCurve : 1);
    if (k > 0 && (wn > 1e-3 || wn < -1e-3) && sp > 0.02) {
      const ang = k * wn * h;
      const cs = Math.cos(ang);
      const sn = Math.sin(ang);
      let a0 = t0;
      let a1 = t1;
      let a2 = t2;
      t0 = a0 * cs + (ny * a2 - nz * a1) * sn;
      t1 = a1 * cs + (nz * a0 - nx * a2) * sn;
      t2 = a2 * cs + (nx * a1 - ny * a0) * sn;
      a0 = wt0;
      a1 = wt1;
      a2 = wt2;
      wt0 = a0 * cs + (ny * a2 - nz * a1) * sn;
      wt1 = a1 * cs + (nz * a0 - nx * a2) * sn;
      wt2 = a2 * cs + (nx * a1 - ny * a0) * sn;
    }
    // the spin about the normal is used up
    const wn2 = wn * Math.exp(-T.spinDecay * h);
    v[0] = t0 + vn * nx;
    v[1] = t1 + vn * ny;
    v[2] = t2 + vn * nz;
    w[0] = wt0 + wn2 * nx;
    w[1] = wt1 + wn2 * ny;
    w[2] = wt2 + wn2 * nz;
  }

  function tick() {
    if (S.ended === 'drop') {
      sinkTick();
      return;
    }
    if (S.frozen) return;
    S.t += DT;
    if (S.ended) S.endT += DT;
    prevP[0] = p[0];
    prevP[1] = p[1];
    prevP[2] = p[2];
    prevQ[0] = q[0];
    prevQ[1] = q[1];
    prevQ[2] = q[2];
    prevQ[3] = q[3];

    const speed = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
    let n = Math.ceil((speed * DT) / MAX_MOVE);
    if (n < SUB_MIN) n = SUB_MIN;
    else if (n > SUB_MAX) n = SUB_MAX;
    const h = DT / n;
    let mask = 0;
    let sup3 = false;
    const wasState = ball.state;
    for (let i = 0; i < n; i++) {
      substep(h);
      if (S.sup) mask |= S.sup;
      if (S.sup === 3) sup3 = true;
      if (!S.ended) {
        const hi = holeUnder();
        if (hi >= 0) {
          end('drop', hi);
          return;
        }
      }
    }
    // keep the spin and orientation sane
    const qn = 1 / Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
    q[0] *= qn;
    q[1] *= qn;
    q[2] *= qn;
    q[3] *= qn;
    for (let i = 0; i < 3; i++) {
      if (w[i] > MAX_SPIN) w[i] = MAX_SPIN;
      else if (w[i] < -MAX_SPIN) w[i] = -MAX_SPIN;
    }

    if (!Number.isFinite(p[0] + p[1] + p[2] + v[0] + v[1] + v[2]) || p[2] < G.floorZ || p[1] < -1 || p[1] > 6 || Math.abs(p[0]) > 2) {
      lost();
      return;
    }

    if (S.ended) {
      // a ball that has come back runs on until it rests
      const sp2 = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
      if (sp2 < 0.03) S.restT += DT;
      else S.restT = 0;
      if (S.restT > 0.3 || S.endT > SETTLE_S) {
        v[0] = v[1] = v[2] = 0;
        w[0] = w[1] = w[2] = 0;
        S.frozen = true;
      }
      return;
    }

    ball.state = sup3 ? 'board' : mask ? 'lane' : 'air';
    const sp2 = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);

    // left the hop's lip
    if (!S.hopped && mask === 0 && wasState === 'lane' && p[1] > hy1 - 0.06) {
      S.hopped = true;
      emit('hop', sp2, -1);
    }

    // rolled back off the hop, or come to rest on the lane: the ball is not played
    if (mask && !sup3 && p[1] < hy1 + 0.05) {
      if (v[1] < -0.05 && (mask & 2 || p[1] < hy0 - BACK_Y)) {
        end('back', null);
        return;
      }
      if (sp2 < REST_SPEED) S.restT += DT;
      else S.restT = 0;
      if (S.restT > LANE_REST_S) {
        end('back', null);
        return;
      }
    } else if (sup3) {
      // at rest on the board: a gentle nudge down the slope
      toBoard(tmpB);
      const vu = v[0];
      const vv = v[1] * ct + v[2] * st;
      if (Math.sqrt(vu * vu + vv * vv) < REST_SPEED) S.restT += DT;
      else S.restT = 0;
      if (S.restT > BOARD_REST_S) {
        S.restT = 0;
        S.nudges++;
        stats.nudges++;
        v[1] -= NUDGE_V * ct;
        v[2] -= NUDGE_V * st;
        v[0] += (rngNext(S) - 0.5) * 1.2;
      }
    } else {
      S.restT = 0;
    }

    if (S.t > FORCE_S && !S.ended) {
      // not decided in 10 s: it drops in the hole of the smallest ring it is in, else the 10
      const hi = nearestHole();
      stats.forced++;
      toBoard(tmpB);
      end('drop', hi);
      return;
    }
    if (S.t > LIVE_S && !S.ended) {
      stats.lost++;
      end('back', null);
    }
  }

  function lost() {
    stats.lost++;
    if (!Number.isFinite(p[0] + p[1] + p[2] + v[0] + v[1] + v[2])) {
      p[0] = 0;
      p[1] = G.hand[1];
      p[2] = r;
    }
    v[0] = v[1] = v[2] = 0;
    w[0] = w[1] = w[2] = 0;
    S.frozen = true;
    if (!S.ended) end('back', null);
  }

  // the dropped ball falls into its hole and rests at the bottom
  function sinkTick() {
    if (S.frozen) return;
    S.t += DT;
    S.endT += DT;
    prevP[0] = p[0];
    prevP[1] = p[1];
    prevP[2] = p[2];
    prevQ[0] = q[0];
    prevQ[1] = q[1];
    prevQ[2] = q[2];
    prevQ[3] = q[3];
    const k = Math.min(1, 14 * DT);
    S.su += (S.hu - S.su) * k;
    S.sv += (S.hv - S.sv) * k;
    S.svh -= g * ct * DT;
    S.sh += S.svh * DT;
    if (S.sh < -SINK_DEPTH) {
      S.sh = -SINK_DEPTH;
      S.svh = 0;
      S.frozen = true;
    }
    p[0] = S.su;
    p[1] = bOY + S.sv * ct - S.sh * st;
    p[2] = bOZ + S.sv * st + S.sh * ct;
    v[0] = (S.hu - S.su) * 14;
    v[1] = S.svh * -st;
    v[2] = S.svh * ct;
    if (S.frozen) v[0] = v[1] = v[2] = 0;
    const dk = Math.exp(-3 * DT);
    w[0] *= dk;
    w[1] *= dk;
    w[2] *= dk;
    const hh = 0.5 * DT;
    const qx = q[0];
    const qy = q[1];
    const qz = q[2];
    const qw = q[3];
    q[0] = qx + hh * (w[0] * qw + w[1] * qz - w[2] * qy);
    q[1] = qy + hh * (w[1] * qw + w[2] * qx - w[0] * qz);
    q[2] = qz + hh * (w[2] * qw + w[0] * qy - w[1] * qx);
    q[3] = qw + hh * (-w[0] * qx - w[1] * qy - w[2] * qz);
    const qn = 1 / Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
    q[0] *= qn;
    q[1] *= qn;
    q[2] *= qn;
    q[3] *= qn;
  }

  // ---- the public object -----------------------------------------------------------------------
  const sim = {
    geo: G,
    tuning: T,
    stats,
    events,

    /** `null` when no ball is out; else `{ p, v, w, q, state, ring }` (live: the arrays change as it steps). */
    get ball() {
      return S.has ? ball : null;
    },
    /** A ball is in play and not yet decided. */
    get live() {
      return S.has && !S.ended;
    },
    /** How the last ball ended: `{ t: 'drop' | 'back', ring, value }`, or null while it is live. */
    get result() {
      return S.ended ? S.result : null;
    },
    /** Seconds since the ball was rolled. */
    get time() {
      return S.t;
    },
    /** The fraction of a step left over, for drawing between steps. */
    get alpha() {
      return S.acc / DT;
    },
    get prevP() {
      return prevP;
    },
    get prevQ() {
      return prevQ;
    },
    /** Nudges given to the ball in play (the fail-safe). */
    get nudges() {
      return S.nudges;
    },
    /** The ball has stopped for good (a dropped ball at the bottom of its hole, a returned ball at rest). */
    get settled() {
      return S.has && S.frozen;
    },

    /**
     * Roll a ball. `pos` [x, y, z] (z defaults to the ball resting on the lane), `vel` [x, y, z],
     * `spin` [x, y, z] extra to the roll (side spin is about z). False when a ball is still in play or
     * the numbers are not finite.
     */
    roll(launch) {
      if (S.has && !S.ended) return false;
      const L = launch || {};
      const pos = L.pos || G.hand;
      const vel = L.vel || [0, 0, 0];
      const spin = L.spin || [0, 0, 0];
      const px = pos[0];
      const py = pos[1];
      const pz = pos.length > 2 && Number.isFinite(pos[2]) ? pos[2] : r;
      const vx = vel[0];
      const vy = vel[1];
      const vz = vel.length > 2 ? vel[2] : 0;
      const sx = spin[0] || 0;
      const sy = spin[1] || 0;
      const sz = spin[2] || 0;
      if (![px, py, pz, vx, vy, vz, sx, sy, sz].every(Number.isFinite)) return false;
      let sc = 1;
      const sp = Math.sqrt(vx * vx + vy * vy + vz * vz);
      if (sp > T.maxSpeed) sc = T.maxSpeed / sp;
      p[0] = Math.max(-railX, Math.min(railX, px));
      p[1] = Math.max(r, py);
      p[2] = Math.max(r, pz);
      v[0] = vx * sc;
      v[1] = vy * sc;
      v[2] = vz * sc;
      // released rolling true on the lane, plus whatever spin the hand put on
      w[0] = -v[1] / r + sx;
      w[1] = v[0] / r + sy;
      w[2] = sz;
      for (let i = 0; i < 3; i++) w[i] = Math.max(-MAX_SPIN, Math.min(MAX_SPIN, w[i]));
      // a seeded orientation: no two balls show the same face
      const a = rngNext(S) * 2 - 1;
      const b2 = rngNext(S) * 6.283185307179586;
      const c2 = rngNext(S) * 6.283185307179586;
      const sa = Math.sqrt(1 - a * a);
      q[0] = sa * Math.cos(b2);
      q[1] = sa * Math.sin(b2);
      q[2] = a * Math.cos(c2 * 0.5);
      q[3] = Math.sqrt(Math.max(0, 1 - q[0] * q[0] - q[1] * q[1] - q[2] * q[2]));
      const qn = 1 / Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
      q[0] *= qn;
      q[1] *= qn;
      q[2] *= qn;
      q[3] *= qn;
      prevP[0] = p[0];
      prevP[1] = p[1];
      prevP[2] = p[2];
      prevQ[0] = q[0];
      prevQ[1] = q[1];
      prevQ[2] = q[2];
      prevQ[3] = q[3];
      ball.state = p[2] > r + 1e-3 ? 'air' : 'lane';
      ball.ring = null;
      S.has = true;
      S.ended = null;
      S.frozen = false;
      S.t = 0;
      S.endT = 0;
      S.restT = 0;
      S.nudges = 0;
      S.hopped = false;
      S.result = null;
      for (let i = 0; i < S.last.length; i++) S.last[i] = 0;
      stats.balls++;
      return true;
    },

    /** Advance by `dt` seconds: the whole fixed steps that fit (the rest kept). Returns the events (a reused array). */
    step(dt) {
      events.length = 0;
      if (!(dt > 0)) return events;
      S.acc += dt > 0.5 ? 0.5 : dt;
      while (S.acc >= DT) {
        S.acc -= DT;
        if (S.has) tick();
      }
      return events;
    },

    /** Put the ball at its place between the last two steps: `out.p`, `out.q`. */
    drawPose(out) {
      const o = out || { p: [0, 0, 0], q: [0, 0, 0, 1] };
      const a = S.acc / DT;
      for (let i = 0; i < 3; i++) o.p[i] = prevP[i] + (p[i] - prevP[i]) * a;
      let d = prevQ[0] * q[0] + prevQ[1] * q[1] + prevQ[2] * q[2] + prevQ[3] * q[3];
      const sgn = d < 0 ? -1 : 1;
      let n = 0;
      for (let i = 0; i < 4; i++) {
        o.q[i] = prevQ[i] + (sgn * q[i] - prevQ[i]) * a;
        n += o.q[i] * o.q[i];
      }
      n = 1 / Math.sqrt(n || 1);
      for (let i = 0; i < 4; i++) o.q[i] *= n;
      return o;
    },

    /** Take the ball away (the runner calls this once it has shown the result). */
    clearBall() {
      S.has = false;
      S.ended = null;
      S.frozen = false;
    },

    /** Everything, as plain data. */
    snapshot() {
      return {
        S: { ...S, last: S.last.slice(), result: S.result ? { ...S.result } : null },
        ball: { p: p.slice(), v: v.slice(), w: w.slice(), q: q.slice(), state: ball.state, ring: ball.ring },
        prevP: prevP.slice(),
        prevQ: prevQ.slice(),
        stats: { ...stats },
      };
    },

    restore(s) {
      Object.assign(S, s.S);
      S.last = s.S.last.slice();
      S.result = s.S.result ? { ...s.S.result } : null;
      for (let i = 0; i < 3; i++) {
        p[i] = s.ball.p[i];
        v[i] = s.ball.v[i];
        w[i] = s.ball.w[i];
        prevP[i] = s.prevP[i];
      }
      for (let i = 0; i < 4; i++) {
        q[i] = s.ball.q[i];
        prevQ[i] = s.prevQ[i];
      }
      ball.state = s.ball.state;
      ball.ring = s.ball.ring;
      Object.assign(stats, s.stats);
      events.length = 0;
    },

    reset() {
      S.has = false;
      S.ended = null;
      S.frozen = false;
      S.acc = 0;
      S.t = 0;
      S.endT = 0;
      S.restT = 0;
      S.nudges = 0;
      S.hopped = false;
      S.result = null;
      S.rng = (seed | 0) ^ 0x9e3779b9;
      for (let i = 0; i < S.last.length; i++) S.last[i] = 0;
      stats.balls = stats.nudges = stats.forced = stats.lost = 0;
      events.length = 0;
    },
  };
  return sim;
}
