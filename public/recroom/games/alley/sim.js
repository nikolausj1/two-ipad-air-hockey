// Alley roller sim: pure, deterministic, lane frame. Knows nothing about the seam.
// Only + - * / and Math.sqrt/ceil, in a fixed order, balls in array order, so two iPads stay identical.
// See docs/rec-room/CONTRACT-alley.md section 3.
import { alleyGeometry, boardZ, laneZ, sanitizeTuning, insideRing } from './tuning.js';

export const DT = 1 / 120; // fixed step, seconds
export const DROP_S = 0.35; // how long a ball is shown falling through a hole
export const SAFETY_S = 10; // a ball still alive this long after leaving the ramp is awarded the ring it is in
export const ST = { LANE: 1, AIR: 2, BOARD: 3, DROP: 4 };

const REMOVED = 0; // internal: marked for removal at the end of a sub-step
const MAX_SUB = 48; // most sub-steps one step may be cut into

// Speed thresholds, in reference px/s (scaled by geo.s where used).
const EV_RAIL = 20; // below this a rail hit makes no event
const EV_LAND = 60; // landing / lip / ring wall events
const EV_NET = 40;
const EV_HIT = 20;
const BOUNCE_STOP = 90; // normal speed after a bounce below which the ball rolls on the board
const WALL_STICK = 25; // normal speed into a ring wall below which there is no bounce at all
const SLOW_SPEED = 40; // a ball on the board slower than this for SLOW_S is wedged
const SLOW_S = 0.2;
const RAMP_STALL_S = 0.5; // a ball stopped on the ramp this long is stuck there and goes back
const NUDGE = 160; // sideways kick given to a wedged ball
const HOP_KICK = 240; // its sideways creep, px/s
const PINCH = 2; // wall overlap left after resolving that means a ball is wedged, px
const HOP = 50; // little hop of a ball that came down where no ball can sit, below EV_LAND

/**
 * @param {{W:number,H:number,G:number}} cfg
 * @param {object} tuning
 */
export function createSim(cfg, tuning) {
  let tune = sanitizeTuning(tuning);
  const events = [];
  const px = []; // positions at the start of the sub-step, per ball index
  const py = [];

  const sim = {
    geo: alleyGeometry(cfg, tune),
    balls: [],
    nextId: 1,
    tick: 0,

    /** True while any ball exists. */
    get moving() {
      return sim.balls.length > 0;
    },

    /** Add a rolling ball on the lane. Speed is capped at maxSpeed. */
    shoot({ x, y, vx, vy }) {
      const geo = sim.geo;
      const cap = tune.maxSpeed * geo.s;
      const sp = Math.sqrt(vx * vx + vy * vy);
      if (sp > cap) {
        const k = cap / sp;
        vx *= k;
        vy *= k;
      }
      const b = { id: sim.nextId++, x, y, z: laneZ(geo, y), vx, vy, vz: 0, st: ST.LANE, t: 0, air: 0, hole: null, slow: 0 };
      sim.balls.push(b);
      return b;
    },

    /** Advance by DT. The returned array is reused by the next call. */
    step() {
      events.length = 0;
      sim.tick += 1;
      const balls = sim.balls;
      const r = sim.geo.r;
      let m = 0;
      for (let i = 0; i < balls.length; i++) {
        const b = balls[i];
        if (b.st === ST.DROP) continue;
        const s2 = b.vx * b.vx + b.vy * b.vy + b.vz * b.vz;
        if (s2 > m) m = s2;
      }
      let n = Math.ceil((Math.sqrt(m) * DT) / (0.5 * r));
      if (n < 1) n = 1;
      if (n > MAX_SUB) n = MAX_SUB;
      const h = DT / n;
      for (let k = 0; k < n; k++) substep(h);
      return events;
    },

    clear() {
      sim.balls.length = 0;
    },

    getState() {
      return {
        tick: sim.tick,
        nextId: sim.nextId,
        balls: sim.balls.map((b) => [b.id, b.x, b.y, b.z, b.vx, b.vy, b.vz, b.st, b.t, b.air, b.hole, b.slow]),
      };
    },

    setState(s) {
      sim.tick = s.tick;
      sim.nextId = s.nextId;
      sim.balls.length = 0;
      for (const a of s.balls) {
        sim.balls.push({ id: a[0], x: a[1], y: a[2], z: a[3], vx: a[4], vy: a[5], vz: a[6], st: a[7], t: a[8], air: a[9], hole: a[10], slow: a[11] });
      }
    },

    setConfig(cfg2, tuning2) {
      tune = sanitizeTuning(tuning2);
      sim.geo = alleyGeometry(cfg2, tune);
    },
  };

  // ---- helpers ------------------------------------------------------------

  function ringById(id) {
    const rings = sim.geo.rings;
    for (let i = 0; i < rings.length; i++) if (rings[i].id === id) return rings[i];
    return null;
  }

  // Put a ball into DROP: it scores now and is shown sinking for DROP_S.
  function drop(b, holeId, value, safety) {
    b.st = ST.DROP;
    b.t = 0;
    b.hole = holeId;
    b.slow = 0;
    if (holeId === 'trough') {
      b.vx *= 0.5;
      b.vy *= 0.5;
    } else {
      b.vx = 0;
      b.vy = 0;
    }
    b.vz = 0;
    events.push({ type: 'score', id: b.id, value, hole: holeId, safety });
  }

  // The ring a ball is awarded when the safety net fires: innermost ring holding its centre, the horseshoe
  // included; a ball outside the horseshoe gets nothing.
  function safetyAward(b) {
    const rings = sim.geo.rings;
    // Cups and small rings first (indices 2..6), then r20, then r10.
    const order = [2, 3, 4, 5, 6, 1, 0];
    for (let k = 0; k < order.length; k++) {
      const g = rings[order[k]];
      if (insideRing(g, b.x, b.y)) {
        drop(b, g.id, g.value, true);
        return;
      }
    }
    drop(b, 'trough', 0, true);
  }

  // Which way a wedged ball leaves: toward the middle when it is by a board side, otherwise away from the
  // axis of the wall nearest to it; id parity when exactly on the middle axis.
  function awaySign(b) {
    const geo = sim.geo;
    const mid = (geo.bx0 + geo.bx1) / 2;
    const edge = 2.5 * geo.r;
    if (b.x < geo.bx0 + edge) return 1;
    if (b.x > geo.bx1 - edge) return -1;
    const rings = geo.rings;
    let best = 1e18;
    let sg = 0;
    for (let k = 0; k < rings.length; k++) {
      const g = rings[k];
      const dx = b.x - g.cx;
      const dy = b.y - g.cy;
      if (g.shoe && dy < 0) continue; // above its arc the horseshoe is the board's sides, handled above
      let e = Math.sqrt(dx * dx + dy * dy) - g.R;
      if (e < 0) e = -e;
      if (e < best) {
        best = e;
        sg = dx > 1e-9 ? 1 : dx < -1e-9 ? -1 : 0;
      }
    }
    if (sg === 0) sg = b.x < mid ? 1 : b.x > mid ? -1 : b.id % 2 === 1 ? 1 : -1;
    return sg;
  }

  // A ball that would rest is kicked sideways, away from the wall pinching it.
  function nudge(b, kick) {
    const k = kick * sim.geo.s;
    const sg = awaySign(b);
    if (sg > 0 ? b.vx < k : b.vx > -k) b.vx = sg * k;
    b.slow = 0;
  }

  // True when a ball could sit at its position without breaking a ring wall or a board side.
  function feasible(b) {
    const geo = sim.geo;
    const r = geo.r;
    const tol = 0.3 * r;
    if (b.x < geo.bx0 + r - tol || b.x > geo.bx1 - r + tol || b.y < geo.boardY0 + r - tol) return false;
    const rings = geo.rings;
    const half = geo.lipT / 2;
    for (let k = 0; k < rings.length; k++) {
      const g = rings[k];
      const dx = b.x - g.cx;
      const dy = b.y - g.cy;
      if (g.shoe && dy < 0) continue;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < g.R) {
        if (d > g.R - r - half + tol) return false;
      } else if (d < g.R + r + half - tol) return false;
    }
    return true;
  }

  // ---- one sub-step -------------------------------------------------------

  function substep(h) {
    const geo = sim.geo;
    const balls = sim.balls;
    const S = geo.s;
    const slope = geo.rampSlope;
    const gRamp = (tune.gravity * S * slope) / (1 + slope * slope);
    const gB = (tune.gravity * S * geo.boardSlope) / (1 + geo.boardSlope * geo.boardSlope);
    const gAir = tune.gravity * S;

    // 1. Integrate.
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      px[i] = b.x;
      py[i] = b.y;
      b.t += h;
      if (b.st === ST.LANE) {
        const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
        if (sp > 0) {
          let s2 = sp - (tune.rollFriction * S + tune.rollDrag * sp) * h;
          if (s2 < 0) s2 = 0;
          const k = s2 / sp;
          b.vx *= k;
          b.vy *= k;
        }
        if (b.y > geo.lipY && b.y < geo.rampBaseY) b.vy += gRamp * h;
        b.x += b.vx * h;
        b.y += b.vy * h;
      } else if (b.st === ST.AIR) {
        b.vz -= gAir * h;
        b.x += b.vx * h;
        b.y += b.vy * h;
        b.z += b.vz * h;
        b.air += h;
      } else if (b.st === ST.BOARD) {
        b.vy += gB * h;
        const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
        if (sp > 0) {
          let s2 = sp - (tune.boardFriction * S + tune.boardDrag * sp) * h;
          if (s2 < 0) s2 = 0;
          const k = s2 / sp;
          b.vx *= k;
          b.vy *= k;
        }
        b.x += b.vx * h;
        b.y += b.vy * h;
        b.air += h;
      } else if (b.st === ST.DROP) {
        if (b.hole === 'trough') {
          const f = 1 - 6 * h;
          b.vx *= f;
          b.vy *= f;
          b.x += b.vx * h;
          b.y += b.vy * h;
        } else {
          const g = ringById(b.hole);
          let k = 10 * h;
          if (k > 1) k = 1;
          b.x += (g.hole.x - b.x) * k;
          b.y += (g.hole.y - b.y) * k;
        }
        b.z -= ((4 * geo.r) / DROP_S) * (b.t / DROP_S) * h;
      }
    }

    // 2. Ball to ball.
    collide();

    // 3. Surfaces, walls, state changes.
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      if (b.st === ST.LANE) laneConstrain(b, h);
      else if (b.st === ST.AIR) airConstrain(b, h);
      else if (b.st === ST.BOARD) boardConstrain(b, i, h);
      else if (b.st === ST.DROP && b.t >= DROP_S) {
        events.push({ type: 'gone', id: b.id });
        b.st = REMOVED;
      }
      if ((b.st === ST.AIR || b.st === ST.BOARD) && b.air >= SAFETY_S) safetyAward(b);
    }

    // 4. Compact.
    let w = 0;
    for (let i = 0; i < balls.length; i++) {
      if (balls[i].st === REMOVED) continue;
      balls[w++] = balls[i];
    }
    balls.length = w;
  }

  // ---- ball to ball -------------------------------------------------------

  function collide() {
    const balls = sim.balls;
    const geo = sim.geo;
    const r = geo.r;
    const S = geo.s;
    const dd = 2 * r;
    for (let i = 0; i < balls.length; i++) {
      const a = balls[i];
      if (a.st === ST.DROP || a.st === REMOVED) continue;
      for (let j = i + 1; j < balls.length; j++) {
        const b = balls[j];
        if (b.st === ST.DROP || b.st === REMOVED) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= dd * dd) continue;
        let d = Math.sqrt(d2);
        let nx;
        let ny;
        let nz;
        if (d < 1e-9) {
          nx = 1;
          ny = 0;
          nz = 0;
          d = 0;
        } else {
          nx = dx / d;
          ny = dy / d;
          nz = dz / d;
        }
        const sa = a.st === ST.LANE || a.st === ST.BOARD;
        const sb = b.st === ST.LANE || b.st === ST.BOARD;
        const half = (dd - d) / 2;
        a.x -= nx * half;
        a.y -= ny * half;
        b.x += nx * half;
        b.y += ny * half;
        if (!sa) a.z -= nz * half;
        if (!sb) b.z += nz * half;
        // Closing speed along the normal (a toward b is positive).
        const vrel = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny + (a.vz - b.vz) * nz;
        if (vrel > 0) {
          const jj = ((1 + tune.ballRest) * vrel) / 2;
          a.vx -= jj * nx;
          a.vy -= jj * ny;
          a.vz -= jj * nz;
          b.vx += jj * nx;
          b.vy += jj * ny;
          b.vz += jj * nz;
          if (vrel > EV_HIT * S) events.push({ type: 'hit', a: a.id, b: b.id, speed: vrel });
        }
        // Only the part along its surface is kept for a ball that rolls on one.
        if (sa) a.vz = 0;
        if (sb) b.vz = 0;
      }
    }
  }

  // ---- LANE ---------------------------------------------------------------

  function laneConstrain(b, h) {
    const geo = sim.geo;
    const S = geo.s;
    const lo = geo.x0 + geo.r;
    const hi = geo.x1 - geo.r;
    if (b.x < lo) {
      b.x = lo;
      if (b.vx < 0) {
        if (-b.vx > EV_RAIL * S) events.push({ type: 'rail', id: b.id, speed: -b.vx });
        b.vx = -b.vx * tune.railRest;
      }
    } else if (b.x > hi) {
      b.x = hi;
      if (b.vx > 0) {
        if (b.vx > EV_RAIL * S) events.push({ type: 'rail', id: b.id, speed: b.vx });
        b.vx = -b.vx * tune.railRest;
      }
    }
    if (b.y <= geo.lipY && b.vy < 0) {
      // Off the ramp.
      const f = -b.vy;
      const n = Math.sqrt(1 + geo.rampSlope * geo.rampSlope);
      b.vy = -f / n;
      b.vz = (f * geo.rampSlope) / n;
      b.z = geo.rampH;
      b.st = ST.AIR;
      b.t = 0;
      b.air = 0;
      events.push({ type: 'launch', id: b.id, speed: Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz) });
      return;
    }
    b.z = laneZ(geo, b.y);
    if (b.y >= geo.rampBaseY) {
      const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      if (sp <= tune.stopSpeed * S) {
        events.push({ type: 'back', id: b.id });
        b.st = REMOVED;
        return;
      }
      b.slow = 0;
    } else {
      // On the ramp a ball passes through zero speed as it turns round, so only one that
      // stays stopped is stuck there (friction holding it against the slope) and goes back.
      const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      if (sp <= tune.stopSpeed * S) {
        b.slow += h;
        if (b.slow > RAMP_STALL_S) {
          events.push({ type: 'back', id: b.id });
          b.st = REMOVED;
          return;
        }
      } else b.slow = 0;
    }
    if (b.y > geo.nearFoulY && b.vy > 0) {
      events.push({ type: 'back', id: b.id });
      b.st = REMOVED;
    }
  }

  // ---- AIR ----------------------------------------------------------------

  function toBoard(b) {
    b.st = ST.BOARD;
    b.t = 0;
    b.vz = 0;
    b.z = boardZ(sim.geo, b.y);
  }

  function airConstrain(b, h) {
    const geo = sim.geo;
    const S = geo.s;
    const r = geo.r;

    // Nets.
    if (b.y < geo.lipY) {
      const lo = geo.bx0 + r;
      const hi = geo.bx1 - r;
      if (b.x < lo) {
        b.x = lo;
        if (b.vx < 0) {
          if (-b.vx > EV_NET * S) events.push({ type: 'net', id: b.id, speed: -b.vx });
          b.vx = -b.vx * tune.netRest;
        }
      } else if (b.x > hi) {
        b.x = hi;
        if (b.vx > 0) {
          if (b.vx > EV_NET * S) events.push({ type: 'net', id: b.id, speed: b.vx });
          b.vx = -b.vx * tune.netRest;
        }
      }
    } else {
      const lo = geo.x0 + r;
      const hi = geo.x1 - r;
      if (b.x < lo) {
        b.x = lo;
        if (b.vx < 0) b.vx = -b.vx * tune.railRest;
      } else if (b.x > hi) {
        b.x = hi;
        if (b.vx > 0) b.vx = -b.vx * tune.railRest;
      }
    }
    if (b.y < geo.boardY0 + r) {
      b.y = geo.boardY0 + r;
      if (b.vy < 0) {
        if (-b.vy > EV_NET * S) events.push({ type: 'net', id: b.id, speed: -b.vy });
        b.vy = -b.vy * tune.netRest;
      }
    }

    // Ring lips.
    if (b.y >= geo.boardY0 && b.y <= geo.boardY1) {
      const bz = boardZ(geo, b.y);
      if (b.z - bz < geo.lipH + 3 * r) lips(b);
    }

    // Surfaces.
    if (b.y >= geo.boardY0 && b.y <= geo.boardY1) {
      const bz = boardZ(geo, b.y);
      if (b.z <= bz) {
        // Over a hole, or in the trough strip: it goes in.
        if (b.y >= geo.troughY) {
          drop(b, 'trough', 0, false);
          return;
        }
        const rings = geo.rings;
        for (let k = 0; k < rings.length; k++) {
          const g = rings[k];
          const dx = b.x - g.hole.x;
          const dy = b.y - g.hole.y;
          if (dx * dx + dy * dy <= g.hole.R * g.hole.R) {
            drop(b, g.id, g.value, false);
            return;
          }
        }
        // Bounce off the tilted board.
        const q = Math.sqrt(1 + geo.boardSlope * geo.boardSlope);
        const ny = geo.boardSlope / q;
        const nz = 1 / q;
        const vn = b.vy * ny + b.vz * nz;
        if (vn < 0) {
          const tx = b.vx;
          const ty = b.vy - vn * ny;
          const tz = b.vz - vn * nz;
          const vn2 = -vn * tune.boardRest;
          b.vx = tx * tune.boardGrip;
          b.vy = ty * tune.boardGrip + vn2 * ny;
          b.vz = tz * tune.boardGrip + vn2 * nz;
          if (-vn > EV_LAND * S) events.push({ type: 'land', id: b.id, speed: -vn, x: b.x, y: b.y });
          b.z = bz;
          if (vn2 < BOUNCE_STOP * S) {
            if (feasible(b)) {
              toBoard(b);
              return;
            }
            // Wedged between two walls too close for a ball: hop and creep away along the lips.
            b.vz = HOP * S;
            nudge(b, HOP_KICK);
          }
        } else {
          b.z = bz;
        }
      }
    } else if (b.y > geo.boardY1 && b.y < geo.lipY) {
      if (b.z <= geo.boardZ0) {
        drop(b, 'trough', 0, false);
        return;
      }
    } else if (b.y > geo.lipY) {
      if (b.z <= laneZ(geo, b.y)) {
        b.st = ST.LANE;
        b.t = 0;
        b.vz = 0;
        b.z = laneZ(geo, b.y);
        return;
      }
    }

    // A ball balanced on lips never rests: kick it off.
    if (b.y >= geo.boardY0 && b.y <= geo.boardY1 && b.z - boardZ(geo, b.y) < geo.lipH + 2 * r) {
      const sp2 = b.vx * b.vx + b.vy * b.vy;
      const lim = SLOW_SPEED * S;
      if (sp2 < lim * lim) {
        b.slow += h;
        if (b.slow > SLOW_S) nudge(b, NUDGE);
      } else b.slow = 0;
    } else b.slow = 0;
  }

  // Ring walls met in the air, in array order: top edge and face.
  function lips(b) {
    const geo = sim.geo;
    const r = geo.r;
    const S = geo.s;
    const rings = geo.rings;
    const lim = r + geo.lipT / 2;
    for (let k = 0; k < rings.length; k++) {
      const g = rings[k];
      const dx = b.x - g.cx;
      const dy = b.y - g.cy;
      if (g.shoe && dy < 0) continue; // the horseshoe's lip is its arc only
      const d = Math.sqrt(dx * dx + dy * dy);
      let ux = 0;
      let uy = 1;
      if (d > 1e-9) {
        ux = dx / d;
        uy = dy / d;
      }
      const lx = g.cx + ux * g.R;
      const ly = g.cy + uy * g.R;
      // The wall stands from the board up to its top edge: the ball meets whichever point of it is nearest
      // to its centre, the top edge from above or the face from the side.
      const wz0 = boardZ(geo, ly);
      const cz = b.z + r;
      const lz = cz > wz0 + geo.lipH ? wz0 + geo.lipH : cz < wz0 ? wz0 : cz;
      const ex = b.x - lx;
      const ey = b.y - ly;
      const ez = cz - lz;
      const e2 = ex * ex + ey * ey + ez * ez;
      if (e2 >= lim * lim) continue;
      const e = Math.sqrt(e2);
      let nx = 0;
      let ny = 0;
      let nz = 1;
      if (e > 1e-9) {
        nx = ex / e;
        ny = ey / e;
        nz = ez / e;
      }
      b.x = lx + nx * lim;
      b.y = ly + ny * lim;
      b.z = lz + nz * lim - r;
      const vn = b.vx * nx + b.vy * ny + b.vz * nz;
      if (vn < 0) {
        // Square on the face it comes off as a rolling ball does off a wall; on the top edge it is deadened.
        const f = (1 + (ez === 0 ? tune.wallRest : tune.lipRest)) * vn;
        b.vx -= f * nx;
        b.vy -= f * ny;
        b.vz -= f * nz;
        if (-vn > EV_LAND * S) events.push({ type: 'lip', id: b.id, ring: g.id, speed: -vn });
      }
    }
  }

  // ---- BOARD --------------------------------------------------------------

  function boardConstrain(b, i, h) {
    const geo = sim.geo;
    const S = geo.s;
    const r = geo.r;
    const rings = geo.rings;
    const half = geo.lipT / 2;
    const lo = geo.bx0 + r;
    const hi = geo.bx1 - r;
    const top = geo.boardY0 + r;
    const ppx = px[i];
    const ppy = py[i];

    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      // Board sides and back.
      if (b.x < lo) {
        b.x = lo;
        if (b.vx < 0) {
          if (-b.vx > EV_NET * S) events.push({ type: 'net', id: b.id, speed: -b.vx });
          b.vx = -b.vx * tune.wallRest;
        }
        moved = true;
      } else if (b.x > hi) {
        b.x = hi;
        if (b.vx > 0) {
          if (b.vx > EV_NET * S) events.push({ type: 'net', id: b.id, speed: b.vx });
          b.vx = -b.vx * tune.wallRest;
        }
        moved = true;
      }
      if (b.y < top) {
        b.y = top;
        if (b.vy < 0) {
          if (-b.vy > EV_NET * S) events.push({ type: 'net', id: b.id, speed: -b.vy });
          b.vy = -b.vy * tune.wallRest;
        }
        moved = true;
      }
      // Ring walls: inside stays inside, outside stays outside.
      for (let k = 0; k < rings.length; k++) {
        const g = rings[k];
        const inside = insideRing(g, ppx, ppy);
        const dx = b.x - g.cx;
        const dy = b.y - g.cy;
        if (g.shoe && dy < 0) continue; // above its arc the board's sides hold the ball
        const d2 = dx * dx + dy * dy;
        const lim = inside ? g.R - r - half : g.R + r + half;
        if (inside ? d2 <= lim * lim : d2 >= lim * lim) continue;
        let d = Math.sqrt(d2);
        let nx = 0;
        let ny = 1;
        if (d > 1e-9) {
          nx = dx / d;
          ny = dy / d;
        }
        b.x = g.cx + nx * lim;
        b.y = g.cy + ny * lim;
        const vn = b.vx * nx + b.vy * ny;
        if (inside ? vn > 0 : vn < 0) {
          const av = vn < 0 ? -vn : vn;
          const rest = av < WALL_STICK * S ? 0 : tune.wallRest;
          const f = (1 + rest) * vn;
          b.vx -= f * nx;
          b.vy -= f * ny;
          if (av > EV_LAND * S) events.push({ type: 'lip', id: b.id, ring: g.id, speed: av });
        }
        moved = true;
      }
      if (!moved) break;
    }

    // The board's own edges win over the rings: a ball is never pushed out of the board.
    if (b.x < lo) b.x = lo;
    else if (b.x > hi) b.x = hi;
    if (b.y < top) b.y = top;

    // Pinched between two walls closer than a ball: creep sideways out of the wedge.
    let pinch = 0;
    for (let k = 0; k < rings.length; k++) {
      const g = rings[k];
      const dx = b.x - g.cx;
      const dy = b.y - g.cy;
      if (g.shoe && dy < 0) continue;
      const d = Math.sqrt(dx * dx + dy * dy);
      const v = d < g.R ? d - (g.R - r - half) : g.R + r + half - d;
      if (v > pinch) pinch = v;
    }
    if (pinch > PINCH * S) nudge(b, HOP_KICK);

    // Into a hole, or into the trough.
    for (let k = 0; k < rings.length; k++) {
      const g = rings[k];
      const dx = b.x - g.hole.x;
      const dy = b.y - g.hole.y;
      const rr = 0.8 * g.hole.R;
      if (dx * dx + dy * dy <= rr * rr) {
        drop(b, g.id, g.value, false);
        return;
      }
    }
    if (b.y >= geo.troughY) {
      drop(b, 'trough', 0, false);
      return;
    }
    b.z = boardZ(geo, b.y);

    // No ball rests on the board: kick one that is wedged.
    const sp2 = b.vx * b.vx + b.vy * b.vy;
    const lim = SLOW_SPEED * S;
    if (sp2 < lim * lim) {
      b.slow += h;
      if (b.slow > SLOW_S) {
        // Held up half over a hole (by another ball, say): it falls in. Otherwise it is kicked sideways.
        for (let k = 0; k < rings.length; k++) {
          const g = rings[k];
          const dx = b.x - g.hole.x;
          const dy = b.y - g.hole.y;
          if (dx * dx + dy * dy <= g.hole.R * g.hole.R) {
            drop(b, g.id, g.value, false);
            return;
          }
        }
        nudge(b, NUDGE);
      }
    } else b.slow = 0;
  }

  return sim;
}
