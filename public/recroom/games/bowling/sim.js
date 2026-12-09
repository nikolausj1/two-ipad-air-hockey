// Bowling sim: pure, deterministic, lane frame. One ball and ten pins, flat on the deck.
// Only + - * / and Math.sqrt/ceil/abs/min/max, in a fixed order, pins in id order, so two iPads
// stay bit-identical. See docs/rec-room/CONTRACT-bowling.md section 3.
//
// A pin is a base point that slides on the deck plus a lean vector for its top. Standing pins
// are circles at the base; leaning and fallen pins are capsules from the base to the head. A
// fallen pin is a rigid body in the plane (it slides and turns about its middle).
import { bowlingGeometry, sanitizeTuning, ballSpec } from './tuning.js';

export const DT = 1 / 120; // fixed step, seconds
export const DROP_S = 0.3; // how long a pin or ball is shown falling into the pit
export const SETTLE_MAX_S = 6; // after the ball has gone, the longest the pins may take to rest
export const PIN = { GONE: 0, UP: 1, DOWN: 2 };
export const BALL = { LANE: 1, GUTTER: 2, PIT: 3 };

const MAX_SUB = 24; // most sub-steps one step may be cut into
const REST_HOLD_S = 0.25; // every pin this long below stopSpeed means rest
const CAP_K = 0.85; // a lying or leaning pin's capsule radius, over the belly radius
const TWO_PI = 6.283185307179586;
const GUTTER_EASE = 14; // 1/s: a ball settles to the middle of its gutter
const PIT_DRAG = 7; // 1/s: the pit cushion soaks up a ball or pin
const YAW_FROM_FALL = 1; // share of the top's sideways speed that becomes a pin's turning when it lands
const TAU = 1e-9;

// Speed thresholds under which a contact makes no event, in reference px/s (scaled by geo.s).
const EV_HIT = 60;
const EV_CLACK = 45;
const EV_WALL = 45;

function makePin(id, x, y) {
  return { id, x, y, vx: 0, vy: 0, lx: 0, ly: 0, lvx: 0, lvy: 0, w: 0, st: PIN.UP, off: 0 };
}

// Closest points of two segments (Ericson). Results in these module variables.
let cpS = 0;
let cpT = 0;
function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
function segSeg(p1x, p1y, q1x, q1y, p2x, p2y, q2x, q2y) {
  const d1x = q1x - p1x;
  const d1y = q1y - p1y;
  const d2x = q2x - p2x;
  const d2y = q2y - p2y;
  const rx = p1x - p2x;
  const ry = p1y - p2y;
  const a = d1x * d1x + d1y * d1y;
  const e = d2x * d2x + d2y * d2y;
  const f = d2x * rx + d2y * ry;
  let s = 0;
  let t = 0;
  if (a <= 0 && e <= 0) {
    s = 0;
    t = 0;
  } else if (a <= 0) {
    s = 0;
    t = clamp01(f / e);
  } else {
    const c = d1x * rx + d1y * ry;
    if (e <= 0) {
      t = 0;
      s = clamp01(-c / a);
    } else {
      const b = d1x * d2x + d1y * d2y;
      const denom = a * e - b * b;
      s = denom > TAU * a * e ? clamp01((b * f - c * e) / denom) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp01(-c / a);
      } else if (t > 1) {
        t = 1;
        s = clamp01((b - c) / a);
      }
    }
  }
  cpS = s;
  cpT = t;
}

/**
 * @param {{W:number,H:number,G:number}} cfg
 * @param {object} tuning
 */
export function createSim(cfg, tuning) {
  let tune = sanitizeTuning(tuning);
  let springK = 0;
  let springC = 0;
  const events = [];
  // Capsule of every pin at the start of the collision phase (radius < 0: not in play).
  const capAx = [];
  const capAy = [];
  const capBx = [];
  const capBy = [];
  const capR = [];

  const sim = {
    geo: bowlingGeometry(cfg, tune),
    tick: 0,
    ball: null,
    pins: [],
    since: 0, // seconds since the ball went (the settle clock)
    still: 0, // seconds every pin has been calm
    active: false, // pins may still be moving

    /** True while a ball exists or any pin has not come to rest. */
    get moving() {
      return sim.ball !== null || sim.active;
    },

    /** Put the ball down. Speed is capped, spin clamped. Ignored while a ball exists. */
    shoot({ x, y, vx, vy, spin, ball }) {
      if (sim.ball) return null;
      const cap = tune.maxSpeed * sim.geo.s;
      const sp = Math.sqrt(vx * vx + vy * vy);
      if (sp > cap) {
        const k = cap / sp;
        vx *= k;
        vy *= k;
      }
      let sn = spin || 0;
      if (sn > 1) sn = 1;
      else if (sn < -1) sn = -1;
      const bi = Number.isInteger(ball) && ball >= 0 ? ball : 2;
      const spec = ballSpec(bi, tune);
      sim.ball = { x, y, vx, vy, spin: sn, st: BALL.LANE, t: 0, side: 0, ball: bi, mk: spec.mass, hk: spec.hook };
      sim.since = 0;
      sim.still = 0;
      sim.active = true;
      return sim.ball;
    },

    /** Advance by DT. The returned array is reused by the next call. */
    step() {
      events.length = 0;
      if (!sim.ball && !sim.active) return events;
      sim.tick += 1;
      const geo = sim.geo;
      // Cut the step so nothing moves more than half the smallest body's radius at a time.
      let m = 0;
      const b = sim.ball;
      if (b) m = b.vx * b.vx + b.vy * b.vy;
      const pins = sim.pins;
      const half = geo.ph * 0.5;
      for (let i = 0; i < pins.length; i++) {
        const p = pins[i];
        if (p.st === PIN.GONE) continue;
        let s2 = p.vx * p.vx + p.vy * p.vy;
        const hv = Math.sqrt(p.lvx * p.lvx + p.lvy * p.lvy) * geo.ph + Math.abs(p.w) * half;
        const sp = Math.sqrt(s2) + hv;
        s2 = sp * sp;
        if (s2 > m) m = s2;
      }
      let n = Math.ceil((Math.sqrt(m) * DT) / (0.5 * CAP_K * geo.pr));
      if (n < 1) n = 1;
      if (n > MAX_SUB) n = MAX_SUB;
      const h = DT / n;
      for (let k = 0; k < n; k++) substep(h);
      if (sim.ball === null) checkRest();
      return events;
    },

    /** Stand pins on their spots at rest: all ten, or only the listed ids (the rest GONE). */
    rack(ids) {
      const spots = sim.geo.pins;
      sim.pins.length = 0;
      for (let i = 0; i < spots.length; i++) {
        const p = makePin(spots[i].id, spots[i].x, spots[i].y);
        if (ids && ids.indexOf(p.id) < 0) p.st = PIN.GONE;
        sim.pins.push(p);
      }
      sim.since = 0;
      sim.still = 0;
      sim.active = false;
    },

    /** Every pin that is not standing becomes GONE; the standing ones are made upright and still. */
    sweep() {
      const pins = sim.pins;
      for (let i = 0; i < pins.length; i++) {
        const p = pins[i];
        if (p.st !== PIN.UP) {
          p.st = PIN.GONE;
          p.off = 0;
        }
        p.vx = 0;
        p.vy = 0;
        p.lx = 0;
        p.ly = 0;
        p.lvx = 0;
        p.lvy = 0;
        p.w = 0;
      }
      sim.since = 0;
      sim.still = 0;
      if (sim.ball === null) sim.active = false;
    },

    /** Ids of the pins that are UP (a new array). */
    standing() {
      const out = [];
      for (let i = 0; i < sim.pins.length; i++) if (sim.pins[i].st === PIN.UP) out.push(sim.pins[i].id);
      return out;
    },

    /** Remove the ball; the pins are not touched. */
    clear() {
      if (sim.ball) {
        sim.ball = null;
        sim.since = 0;
        sim.still = 0;
      }
    },

    /** New geometry and tuning, at rest. Standing pins go to their spots; the rest are gone. */
    setConfig(cfg2, tuning2) {
      tune = sanitizeTuning(tuning2);
      setCoefficients();
      sim.geo = bowlingGeometry(cfg2, tune);
      const spots = sim.geo.pins;
      for (let i = 0; i < sim.pins.length; i++) {
        const p = sim.pins[i];
        const keep = p.st === PIN.UP;
        const q = makePin(spots[i].id, spots[i].x, spots[i].y);
        if (!keep) q.st = PIN.GONE;
        sim.pins[i] = q;
      }
      sim.ball = null;
      sim.since = 0;
      sim.still = 0;
      sim.active = false;
    },

    getState() {
      const b = sim.ball;
      return {
        tick: sim.tick,
        since: sim.since,
        still: sim.still,
        active: sim.active,
        ball: b ? { x: b.x, y: b.y, vx: b.vx, vy: b.vy, spin: b.spin, st: b.st, t: b.t, side: b.side, ball: b.ball } : null,
        pins: sim.pins.map((p) => ({
          id: p.id, x: p.x, y: p.y, vx: p.vx, vy: p.vy, lx: p.lx, ly: p.ly, lvx: p.lvx, lvy: p.lvy, w: p.w, st: p.st, off: p.off,
        })),
      };
    },

    setState(s) {
      sim.tick = s.tick;
      sim.since = s.since;
      sim.still = s.still;
      sim.active = s.active;
      const b = s.ball;
      sim.ball = null;
      if (b) {
        const bi = Number.isInteger(b.ball) && b.ball >= 0 ? b.ball : 2;
        const spec = ballSpec(bi, tune);
        sim.ball = { x: b.x, y: b.y, vx: b.vx, vy: b.vy, spin: b.spin, st: b.st, t: b.t, side: b.side, ball: bi, mk: spec.mass, hk: spec.hook };
      }
      sim.pins.length = 0;
      for (const p of s.pins) {
        const q = makePin(p.id, p.x, p.y);
        q.vx = p.vx;
        q.vy = p.vy;
        q.lx = p.lx;
        q.ly = p.ly;
        q.lvx = p.lvx;
        q.lvy = p.lvy;
        q.w = p.w;
        q.st = p.st;
        q.off = p.off;
        sim.pins.push(q);
      }
    },
  };

  function setCoefficients() {
    const om = TWO_PI * tune.wobbleHz;
    springK = om * om;
    springC = 2 * tune.wobbleDamp;
  }
  setCoefficients();
  sim.rack();

  // ---- helpers ------------------------------------------------------------

  // The moment of inertia of a fallen pin about its middle, with its mass 1.
  function inertia() {
    const ph = sim.geo.ph;
    return (ph * ph) / 12;
  }

  // A pin whose lean is over the tipping point, or is down, is a capsule; a standing one a circle.
  function isLong(p) {
    if (p.st === PIN.DOWN) return true;
    return p.lx * p.lx + p.ly * p.ly >= tune.tipLean * tune.tipLean;
  }

  // Pin id p goes over for good: its lean becomes a unit vector, its sideways top speed some turning.
  function goDown(p) {
    const n2 = p.lx * p.lx + p.ly * p.ly;
    let len = Math.sqrt(n2);
    if (len < TAU) {
      p.lx = 0;
      p.ly = -1;
      len = 1;
    } else {
      p.lx /= len;
      p.ly /= len;
    }
    p.w = (-p.lvx * p.ly + p.lvy * p.lx) * YAW_FROM_FALL;
    p.lvx = 0;
    p.lvy = 0;
    p.st = PIN.DOWN;
    events.push({ type: 'fall', pin: p.id });
  }

  // The settle clock and the rest test, after a step with no ball.
  function checkRest() {
    sim.since += DT;
    const geo = sim.geo;
    const thr = tune.stopSpeed * geo.s;
    const thr2 = thr * thr;
    let calm = true;
    const pins = sim.pins;
    for (let i = 0; i < pins.length; i++) {
      const p = pins[i];
      if (p.st === PIN.GONE) continue;
      if (p.off > 0) {
        calm = false;
        continue;
      }
      if (p.vx * p.vx + p.vy * p.vy > thr2) calm = false;
      if (p.st === PIN.DOWN) {
        const sw = p.w * geo.ph * 0.5;
        if (sw * sw > thr2) calm = false;
      } else {
        const sl = geo.ph;
        if ((p.lvx * p.lvx + p.lvy * p.lvy) * sl * sl > thr2) calm = false;
      }
    }
    if (calm) sim.still += DT;
    else sim.still = 0;
    if (sim.still >= REST_HOLD_S || sim.since >= SETTLE_MAX_S) {
      for (let i = 0; i < pins.length; i++) {
        const p = pins[i];
        if (p.st === PIN.GONE) continue;
        if (p.off > 0) {
          p.st = PIN.GONE;
          p.off = 0;
          continue;
        }
        if (p.st === PIN.UP && p.lx * p.lx + p.ly * p.ly >= tune.tipLean * tune.tipLean) goDown(p);
        p.vx = 0;
        p.vy = 0;
        p.lvx = 0;
        p.lvy = 0;
        p.w = 0;
        if (p.st === PIN.UP) {
          p.lx = 0;
          p.ly = 0;
        }
      }
      sim.active = false;
      sim.still = 0;
      events.push({ type: 'rest' });
    }
  }

  // ---- one sub-step -------------------------------------------------------

  function substep(h) {
    const pins = sim.pins;
    const ball = sim.ball;
    if (ball) integrateBall(ball, h);
    for (let i = 0; i < pins.length; i++) integratePin(pins[i], h);
    buildCaps();
    if (ball && ball.st === BALL.LANE) ballPins(ball);
    pinPins();
    for (let i = 0; i < pins.length; i++) pinBounds(pins[i], h);
    if (ball) ballBounds(ball);
  }

  // ---- the ball -----------------------------------------------------------

  function integrateBall(b, h) {
    const geo = sim.geo;
    const S = geo.s;
    b.t += h;
    if (b.st === BALL.LANE) {
      const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      if (sp > 0) {
        let s2 = sp - tune.laneFriction * S * h;
        if (s2 < 0) s2 = 0;
        const k = s2 / sp;
        b.vx *= k;
        b.vy *= k;
      }
      // The hook: the lane is oiled in front and dry behind, so the bend comes late.
      let u = (geo.foulY - b.y) / (geo.foulY - geo.headY);
      if (u < 0) u = 0;
      else if (u > 1) u = 1;
      const grip = tune.hookEarly + (1 - tune.hookEarly) * u * u;
      b.vx += tune.hookAccel * b.hk * S * b.spin * grip * h;
      let f = 1 - tune.hookDecay * grip * h;
      if (f < 0) f = 0;
      b.spin *= f;
      b.x += b.vx * h;
      b.y += b.vy * h;
    } else if (b.st === BALL.GUTTER) {
      let f = 1 - tune.gutterDrag * h;
      if (f < 0) f = 0;
      b.vy *= f;
      const gc = b.side < 0 ? (geo.gx0 + geo.x0) / 2 : (geo.x1 + geo.gx1) / 2;
      let k = GUTTER_EASE * h;
      if (k > 1) k = 1;
      b.x += (gc - b.x) * k;
      b.vx = 0;
      b.y += b.vy * h;
    } else {
      let f = 1 - PIT_DRAG * h;
      if (f < 0) f = 0;
      b.vx *= f;
      b.vy *= f;
      b.x += b.vx * h;
      b.y += b.vy * h;
    }
  }

  function ballBounds(b) {
    const geo = sim.geo;
    const S = geo.s;
    if (b.st === BALL.LANE) {
      if (b.x < geo.x0 || b.x > geo.x1) {
        b.st = BALL.GUTTER;
        b.side = b.x < geo.x0 ? -1 : 1;
        b.t = 0;
        b.spin = 0;
        b.vx = 0;
        events.push({ type: 'gutter', side: b.side });
      }
    }
    if (b.st !== BALL.PIT && b.y <= geo.deckY0) {
      b.st = BALL.PIT;
      b.t = 0;
      events.push({ type: 'pit', speed: Math.sqrt(b.vx * b.vx + b.vy * b.vy) });
    }
    if (b.st === BALL.PIT) {
      const lim = geo.maskY + geo.r;
      if (b.y < lim) {
        b.y = lim;
        if (b.vy < 0) {
          const sp = -b.vy;
          b.vy = -b.vy * tune.wallRest;
          if (sp > EV_WALL * S) events.push({ type: 'wall', who: 'ball', id: 0, speed: sp });
        }
      }
      if (b.t >= DROP_S) removeBall();
      return;
    }
    // A ball that has stopped, or turned back past the foul line, is done.
    const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
    if (sp <= tune.stopSpeed * S || b.y > geo.L) removeBall();
  }

  function removeBall() {
    sim.ball = null;
    sim.since = 0;
    sim.still = 0;
    sim.active = true;
    events.push({ type: 'gone' });
  }

  // ---- the pins -----------------------------------------------------------

  function integratePin(p, h) {
    if (p.st === PIN.GONE) return;
    const geo = sim.geo;
    const S = geo.s;
    const ph = geo.ph;
    if (p.off > 0) {
      // Falling into the pit: it keeps its way, soaked up by the cushion, and is gone after DROP_S.
      p.off += h;
      if (p.off >= DROP_S) {
        p.st = PIN.GONE;
        p.off = 0;
        p.vx = 0;
        p.vy = 0;
        return;
      }
      let f = 1 - PIT_DRAG * h;
      if (f < 0) f = 0;
      p.vx *= f;
      p.vy *= f;
      p.x += p.vx * h;
      p.y += p.vy * h;
      // The kickbacks run on to the back of the pit: neither end of the pin goes through them.
      {
        const bx = p.x + p.lx * ph;
        const lo = (p.x < bx ? p.x : bx) - geo.pr;
        const hi = (p.x > bx ? p.x : bx) + geo.pr;
        if (lo < geo.gx0) {
          p.x += geo.gx0 - lo;
          if (p.vx < 0) p.vx = -p.vx * tune.wallRest;
        } else if (hi > geo.gx1) {
          p.x -= hi - geo.gx1;
          if (p.vx > 0) p.vx = -p.vx * tune.wallRest;
        }
      }
      const lim = geo.maskY + geo.pbr;
      if (p.y < lim) {
        p.y = lim;
        if (p.vy < 0) {
          const sp = -p.vy;
          p.vy = -p.vy * tune.wallRest;
          if (sp > EV_WALL * S) events.push({ type: 'wall', who: 'pin', id: p.id, speed: sp });
        }
      }
      return;
    }
    const down = p.st === PIN.DOWN;
    // Sliding friction slows the base and, by the same rule, throws the top forward.
    const s2 = p.vx * p.vx + p.vy * p.vy;
    if (s2 > 0) {
      const sp = Math.sqrt(s2);
      let ds = (down ? tune.downSlide : tune.pinSlide) * S * h;
      if (ds > sp) ds = sp;
      const k = ds / sp;
      if (!down) {
        p.lvx += (tune.topLag * p.vx * k) / ph;
        p.lvy += (tune.topLag * p.vy * k) / ph;
      }
      p.vx -= p.vx * k;
      p.vy -= p.vy * k;
    }
    if (!down) {
      const len2 = p.lx * p.lx + p.ly * p.ly;
      let ax;
      let ay;
      if (len2 >= tune.tipLean * tune.tipLean) {
        // Past the tipping point it goes on over.
        const len = Math.sqrt(len2);
        ax = (tune.fallRate * p.lx) / len;
        ay = (tune.fallRate * p.ly) / len;
      } else {
        // Rocking back upright as a damped spring: the wobble.
        ax = -springK * p.lx - springC * p.lvx;
        ay = -springK * p.ly - springC * p.lvy;
      }
      p.lvx += ax * h;
      p.lvy += ay * h;
      p.lx += p.lvx * h;
      p.ly += p.lvy * h;
      if (p.lx * p.lx + p.ly * p.ly >= 1) goDown(p);
    } else if (p.w !== 0) {
      let f = 1 - tune.yawDamp * h;
      if (f < 0) f = 0;
      p.w *= f;
      // Turn about the middle: first-order update of the axis, renormalised with sqrt.
      const cx = p.x + 0.5 * ph * p.lx;
      const cy = p.y + 0.5 * ph * p.ly;
      const nx = p.lx - p.w * h * p.ly;
      const ny = p.ly + p.w * h * p.lx;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny);
      p.lx = nx * inv;
      p.ly = ny * inv;
      p.x = cx - 0.5 * ph * p.lx;
      p.y = cy - 0.5 * ph * p.ly;
    }
    p.x += p.vx * h;
    p.y += p.vy * h;
  }

  function buildCaps() {
    const geo = sim.geo;
    const ph = geo.ph;
    const pins = sim.pins;
    for (let i = 0; i < pins.length; i++) {
      const p = pins[i];
      if (p.st === PIN.GONE || p.off > 0) {
        capR[i] = -1;
        continue;
      }
      capAx[i] = p.x;
      capAy[i] = p.y;
      if (isLong(p)) {
        capBx[i] = p.x + p.lx * ph;
        capBy[i] = p.y + p.ly * ph;
        capR[i] = CAP_K * geo.pr;
      } else {
        capBx[i] = p.x;
        capBy[i] = p.y;
        capR[i] = geo.pr;
      }
    }
  }

  function ballPins(b) {
    const geo = sim.geo;
    const S = geo.s;
    const ph = geo.ph;
    const r = geo.r;
    const mb = tune.ballMass * b.mk;
    const pins = sim.pins;
    const wb = 1 / (1 + mb); // share of an overlap the ball gives way by
    const inertiaP = inertia();
    for (let i = 0; i < pins.length; i++) {
      if (capR[i] < 0) continue;
      const ax = capAx[i];
      const ay = capAy[i];
      const ex = capBx[i] - ax;
      const ey = capBy[i] - ay;
      const e2 = ex * ex + ey * ey;
      let s = 0;
      if (e2 > 0) s = clamp01(((b.x - ax) * ex + (b.y - ay) * ey) / e2);
      const dx = b.x - (ax + ex * s);
      const dy = b.y - (ay + ey * s);
      const R = r + capR[i];
      const d2 = dx * dx + dy * dy;
      if (d2 >= R * R) continue;
      const d = Math.sqrt(d2);
      let nx;
      let ny;
      if (d > TAU) {
        nx = dx / d;
        ny = dy / d;
      } else {
        const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
        if (sp > TAU) {
          nx = -b.vx / sp;
          ny = -b.vy / sp;
        } else {
          nx = 0;
          ny = 1;
        }
      }
      const pen = R - d;
      const p = pins[i];
      b.x += nx * pen * wb;
      b.y += ny * pen * wb;
      p.x -= nx * pen * (1 - wb);
      p.y -= ny * pen * (1 - wb);
      const down = p.st === PIN.DOWN;
      let rx = 0;
      let ry = 0;
      let cr = 0;
      if (down) {
        rx = (s - 0.5) * ph * p.lx;
        ry = (s - 0.5) * ph * p.ly;
        cr = rx * ny - ry * nx;
      }
      const pvx = down ? p.vx - p.w * ry : p.vx;
      const pvy = down ? p.vy + p.w * rx : p.vy;
      const vrel = (b.vx - pvx) * nx + (b.vy - pvy) * ny;
      if (vrel >= 0) continue;
      const inv = 1 / mb + 1 + (down ? (cr * cr) / inertiaP : 0);
      const J = (-(1 + tune.pinRest) * vrel) / inv;
      b.vx += (J * nx) / mb;
      b.vy += (J * ny) / mb;
      p.vx -= J * nx;
      p.vy -= J * ny;
      if (down) p.w -= (J * cr) / inertiaP;
      else {
        // A blow to the base leaves the top behind.
        p.lvx += (tune.topLag * J * nx) / ph;
        p.lvy += (tune.topLag * J * ny) / ph;
      }
      if (-vrel > EV_HIT * S) events.push({ type: 'hit', pin: p.id, speed: -vrel });
    }
  }

  function pinPins() {
    const geo = sim.geo;
    const S = geo.s;
    const ph = geo.ph;
    const pins = sim.pins;
    const inertiaP = inertia();
    for (let i = 0; i < pins.length; i++) {
      if (capR[i] < 0) continue;
      for (let j = i + 1; j < pins.length; j++) {
        if (capR[j] < 0) continue;
        const R = capR[i] + capR[j];
        // Quick reject on the capsules' bounding circles.
        const li = capBx[i] - capAx[i];
        const lj = capBx[j] - capAx[j];
        const mi = capBy[i] - capAy[i];
        const mj = capBy[j] - capAy[j];
        const reach = R + Math.abs(li) + Math.abs(mi) + Math.abs(lj) + Math.abs(mj);
        const bx = capAx[j] - capAx[i];
        const by = capAy[j] - capAy[i];
        if (bx * bx + by * by > reach * reach) continue;
        segSeg(capAx[i], capAy[i], capBx[i], capBy[i], capAx[j], capAy[j], capBx[j], capBy[j]);
        const si = cpS;
        const sj = cpT;
        const c1x = capAx[i] + li * si;
        const c1y = capAy[i] + mi * si;
        const c2x = capAx[j] + lj * sj;
        const c2y = capAy[j] + mj * sj;
        let dx = c2x - c1x;
        let dy = c2y - c1y;
        const d2 = dx * dx + dy * dy;
        if (d2 >= R * R) continue;
        const d = Math.sqrt(d2);
        let nx;
        let ny;
        if (d > TAU) {
          nx = dx / d;
          ny = dy / d;
        } else {
          dx = bx;
          dy = by;
          const dd = Math.sqrt(dx * dx + dy * dy);
          if (dd > TAU) {
            nx = dx / dd;
            ny = dy / dd;
          } else {
            nx = 1;
            ny = 0;
          }
        }
        const pen = R - d;
        const a = pins[i];
        const c = pins[j];
        a.x -= nx * pen * 0.5;
        a.y -= ny * pen * 0.5;
        c.x += nx * pen * 0.5;
        c.y += ny * pen * 0.5;
        const downA = a.st === PIN.DOWN;
        const downC = c.st === PIN.DOWN;
        let rax = 0;
        let ray = 0;
        let crA = 0;
        let rcx = 0;
        let rcy = 0;
        let crC = 0;
        if (downA) {
          rax = (si - 0.5) * ph * a.lx;
          ray = (si - 0.5) * ph * a.ly;
          crA = rax * ny - ray * nx;
        }
        if (downC) {
          rcx = (sj - 0.5) * ph * c.lx;
          rcy = (sj - 0.5) * ph * c.ly;
          crC = rcx * ny - rcy * nx;
        }
        const avx = downA ? a.vx - a.w * ray : a.vx;
        const avy = downA ? a.vy + a.w * rax : a.vy;
        const cvx = downC ? c.vx - c.w * rcy : c.vx;
        const cvy = downC ? c.vy + c.w * rcx : c.vy;
        const closing = (avx - cvx) * nx + (avy - cvy) * ny;
        if (closing <= 0) continue;
        const inv = 2 + (downA ? (crA * crA) / inertiaP : 0) + (downC ? (crC * crC) / inertiaP : 0);
        const J = ((1 + tune.pinPinRest) * closing) / inv;
        a.vx -= J * nx;
        a.vy -= J * ny;
        c.vx += J * nx;
        c.vy += J * ny;
        if (downA) a.w -= (J * crA) / inertiaP;
        else {
          a.lvx += (tune.topLag * J * nx) / ph;
          a.lvy += (tune.topLag * J * ny) / ph;
        }
        if (downC) c.w += (J * crC) / inertiaP;
        else {
          c.lvx -= (tune.topLag * J * nx) / ph;
          c.lvy -= (tune.topLag * J * ny) / ph;
        }
        if (closing > EV_CLACK * S) events.push({ type: 'clack', a: a.id, b: c.id, speed: closing });
      }
    }
  }

  // Beside the deck the gutters are flat for pins: they slide across and bounce off the kickbacks.
  // A base that leaves the lane sends a standing pin over; a base past the back edge is in the pit.
  function pinBounds(p, h) {
    if (p.st === PIN.GONE || p.off > 0) return;
    const geo = sim.geo;
    const S = geo.s;
    const ph = geo.ph;
    if (p.st === PIN.UP && (p.x < geo.x0 || p.x > geo.x1) && p.lx * p.lx + p.ly * p.ly < tune.tipLean * tune.tipLean) {
      const sg = p.x < geo.x0 ? -1 : 1;
      p.lx = sg * (tune.tipLean + 0.01);
      p.ly = 0;
      p.lvx = sg * 2;
      p.lvy = 0;
    }
    const long = isLong(p);
    const rad = long ? CAP_K * geo.pr : geo.pr;
    const bx = long ? p.x + p.lx * ph : p.x;
    const lo = (p.x < bx ? p.x : bx) - rad;
    const hi = (p.x > bx ? p.x : bx) + rad;
    let dv = 0;
    if (lo < geo.gx0) {
      p.x += geo.gx0 - lo;
      if (p.vx < 0) {
        const sp = -p.vx;
        p.vx = -p.vx * tune.wallRest;
        dv = p.vx + sp;
        if (sp > EV_WALL * S) events.push({ type: 'wall', who: 'pin', id: p.id, speed: sp });
      }
    } else if (hi > geo.gx1) {
      p.x -= hi - geo.gx1;
      if (p.vx > 0) {
        const sp = p.vx;
        p.vx = -p.vx * tune.wallRest;
        dv = p.vx - sp;
        if (sp > EV_WALL * S) events.push({ type: 'wall', who: 'pin', id: p.id, speed: sp });
      }
    }
    if (dv !== 0 && p.st === PIN.UP) p.lvx -= (tune.topLag * dv) / ph;
    if (p.y < geo.deckY0) {
      // Over the back edge into the pit.
      if (p.st === PIN.UP) {
        const n2 = p.lx * p.lx + p.ly * p.ly;
        if (n2 < 1e-6) {
          p.lx = 0;
          p.ly = -1;
        }
        goDown(p);
      }
      p.off = h;
      events.push({ type: 'off', pin: p.id });
    }
  }

  return sim;
}
