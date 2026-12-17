// Shuffleboard sim: pure, deterministic, lane frame. Knows nothing about the seam.
// Only + - * / and Math.sqrt/ceil, in a fixed order, so two iPads stay identical.
//
// Each puck also turns: `a` is its angle (radians, positive turns +x toward +y) and `w` its spin
// (rad/s). A flick with a sideways share sets it turning, and two pucks that meet off centre rub
// spin into each other. The spin is a passenger: it never changes where a puck goes, so the game,
// the computer player and every old test play exactly as before. It is there to be looked at.
import { laneGeometry, sanitizeTuning, playTuning } from '../../tuning.js';

export const DT = 1 / 120; // fixed step, seconds
export const FALL_S = 1.2; // how long a fallen puck stays in the gutter before it is taken away
export const ST = { REST: 0, MOVING: 1, FALLING: 2 };

const FALL_DECEL = 7; // 1/s, extra linear drag while falling
const SPIN_FLICK = 0.5; // share of a flick's sideways speed (as rim speed) that becomes spin
const SPIN_GRIP = 0.12; // puck to puck friction: the share of a hit's impulse that can turn into spin
const SPIN_MAX = 16; // rad/s, cap

/** The angle a puck starts at, by id, so no two lie alike. The shooter's waiting puck is drawn at it too. */
export function spawnAngle(id) {
  return id * 2.399963;
}

function capSpin(w) {
  return w > SPIN_MAX ? SPIN_MAX : w < -SPIN_MAX ? -SPIN_MAX : w;
}

/**
 * @param {{W:number,H:number,G:number}} cfg
 * @param {object} tuning
 */
export function createSim(cfg, tuning) {
  // The physics plays with playTuning: on the long table the speeds, friction and drag are rescaled.
  let tune = playTuning(sanitizeTuning(tuning));
  let events = [];

  const sim = {
    geo: laneGeometry(cfg, tune),
    pucks: [],
    tick: 0,
    nextId: 1,

    /** True while any puck is moving or falling. */
    get moving() {
      for (let i = 0; i < sim.pucks.length; i++) {
        if (sim.pucks[i].st !== ST.REST) return true;
      }
      return false;
    },

    /** Add a moving puck. Speed is capped at maxSpeed. */
    shoot({ owner, x, y, vx, vy }) {
      let sp = Math.sqrt(vx * vx + vy * vy);
      if (sp > tune.maxSpeed) {
        const k = tune.maxSpeed / sp;
        vx *= k;
        vy *= k;
      }
      const id = sim.nextId++;
      // A push that drifts right turns the puck clockwise as the players see it (+x toward +y).
      const w = capSpin((SPIN_FLICK * vx) / sim.geo.r);
      const p = { id, owner, x, y, vx, vy, st: ST.MOVING, fallS: 0, a: spawnAngle(id), w };
      sim.pucks.push(p);
      return p;
    },

    /** Advance by DT. The returned array is reused by the next call. */
    step() {
      events = [];
      sim.tick += 1;
      const pucks = sim.pucks;
      const r = sim.geo.r;
      // Sub-step so that two pucks never close by more than r in one go.
      let m1 = 0;
      let m2 = 0;
      for (let i = 0; i < pucks.length; i++) {
        const p = pucks[i];
        if (p.st === ST.REST) continue;
        const s = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
        if (s > m1) {
          m2 = m1;
          m1 = s;
        } else if (s > m2) m2 = s;
      }
      let n = Math.ceil(((m1 + m2) * DT) / r);
      if (n < 1) n = 1;
      const h = DT / n;
      for (let k = 0; k < n; k++) substep(h);
      // Delete pucks that finished falling.
      let w = 0;
      for (let i = 0; i < pucks.length; i++) {
        const p = pucks[i];
        if (p.st === ST.FALLING && p.fallS >= FALL_S) continue;
        pucks[w++] = p;
      }
      pucks.length = w;
      return events;
    },

    /** Remove pucks not fully past the far foul line. */
    settle() {
      const { r, farFoulY } = sim.geo;
      const removed = [];
      const keep = [];
      for (let i = 0; i < sim.pucks.length; i++) {
        const p = sim.pucks[i];
        if (p.y + r <= farFoulY) keep.push(p);
        else removed.push(p.id);
      }
      sim.pucks.length = 0;
      for (let i = 0; i < keep.length; i++) sim.pucks.push(keep[i]);
      return { removed };
    },

    clear() {
      sim.pucks.length = 0;
    },

    getState() {
      return {
        tick: sim.tick,
        nextId: sim.nextId,
        pucks: sim.pucks.map((p) => [p.id, p.owner, p.x, p.y, p.vx, p.vy, p.st, p.fallS, p.a, p.w]),
      };
    },

    setState(s) {
      sim.tick = s.tick;
      sim.nextId = s.nextId;
      sim.pucks.length = 0;
      for (const a of s.pucks) {
        // Rows without an angle (eight long) lie at their spawn angle and do not turn.
        const ang = typeof a[8] === 'number' ? a[8] : spawnAngle(a[0]);
        sim.pucks.push({ id: a[0], owner: a[1], x: a[2], y: a[3], vx: a[4], vy: a[5], st: a[6], fallS: a[7], a: ang, w: a[9] || 0 });
      }
    },

    setConfig(cfg2, tuning2) {
      tune = playTuning(sanitizeTuning(tuning2));
      sim.geo = laneGeometry(cfg2, tune);
    },
  };

  function substep(h) {
    const pucks = sim.pucks;
    const geo = sim.geo;
    const r = geo.r;
    // Integrate.
    for (let i = 0; i < pucks.length; i++) {
      const p = pucks[i];
      if (p.st === ST.REST) continue;
      if (p.st === ST.FALLING) {
        const f = 1 - FALL_DECEL * h;
        const q = f > 0 ? f : 0;
        p.vx *= q;
        p.vy *= q;
        p.x += p.vx * h;
        p.y += p.vy * h;
        p.w *= q;
        p.a += p.w * h;
        p.fallS += h;
        continue;
      }
      const s = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
      const s2 = s - (tune.friction + tune.drag * s) * h;
      if (s2 <= tune.stopSpeed) {
        p.vx = 0;
        p.vy = 0;
        p.w = 0;
        p.st = ST.REST;
        events.push({ type: 'stop', id: p.id });
        continue;
      }
      const k = s2 / s;
      p.vx *= k;
      p.vy *= k;
      p.x += p.vx * h;
      p.y += p.vy * h;
      // A disc that slides and spins loses both together and stops both at once, so the spin
      // fades in step with the speed.
      p.w *= k;
      p.a += p.w * h;
    }
    // Collisions between non-falling pucks.
    const d2min = 4 * r * r;
    for (let i = 0; i < pucks.length; i++) {
      const a = pucks[i];
      if (a.st === ST.FALLING) continue;
      for (let j = i + 1; j < pucks.length; j++) {
        const b = pucks[j];
        if (b.st === ST.FALLING) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        if (d2 >= d2min) continue;
        let d = Math.sqrt(d2);
        let nx;
        let ny;
        if (d < 1e-9) {
          nx = 0;
          ny = 1;
          d = 0;
        } else {
          nx = dx / d;
          ny = dy / d;
        }
        const push = (2 * r - d) / 2;
        a.x -= nx * push;
        a.y -= ny * push;
        b.x += nx * push;
        b.y += ny * push;
        const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (vn >= 0) continue;
        const imp = (-(1 + tune.restitution) * vn) / 2;
        // The rims rub where they meet. u is how fast b's rim slides past a's along the tangent
        // (-ny, nx); friction, at most SPIN_GRIP of the hit, turns both pucks the same way until
        // the rims stop sliding (u / 4: each of the two rims gives way twice over, as spin only).
        const u = (b.vy - a.vy) * nx - (b.vx - a.vx) * ny - (a.w + b.w) * r;
        const grip = SPIN_GRIP * imp;
        let f = u / 4;
        if (f > grip) f = grip;
        else if (f < -grip) f = -grip;
        const dw = (2 * f) / r;
        a.w = capSpin(a.w + dw);
        b.w = capSpin(b.w + dw);
        a.vx -= imp * nx;
        a.vy -= imp * ny;
        b.vx += imp * nx;
        b.vy += imp * ny;
        wake(a);
        wake(b);
        events.push({ type: 'hit', a: a.id, b: b.id, speed: -vn, x: a.x + nx * r, y: a.y + ny * r });
      }
    }
    // Edges.
    for (let i = 0; i < pucks.length; i++) {
      const p = pucks[i];
      if (p.st === ST.FALLING) continue;
      let side = null;
      if (p.x < geo.x0) side = 'left';
      else if (p.x > geo.x1) side = 'right';
      else if (p.y < geo.y0) side = 'far';
      else if (p.y > geo.y1) side = 'near';
      if (side) {
        p.st = ST.FALLING;
        p.fallS = 0;
        events.push({ type: 'off', id: p.id, side });
      }
    }
  }

  function wake(p) {
    if (p.vx * p.vx + p.vy * p.vy >= tune.stopSpeed * tune.stopSpeed) {
      p.st = ST.MOVING;
    } else if (p.st === ST.REST) {
      // Too gentle a touch to move it: do not leave a stale velocity on a resting puck.
      p.vx = 0;
      p.vy = 0;
      p.w = 0;
    }
  }

  return sim;
}
