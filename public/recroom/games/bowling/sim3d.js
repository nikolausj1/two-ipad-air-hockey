// Bowling sim in true 3D: ten pins and the ball as rigid bodies. Pure and deterministic like
// sim.js: in step() only + - * / and Math.sqrt/ceil/abs/min/max, in a fixed order, pins in id
// order, no trig, no random, no clock, so two iPads stay bit-identical.
// See docs/rec-room/CONTRACT-bowling3d.md sections 0 to 2.
//
// The lane frame of bowlingGeometry (x across, y from the pins toward the bowler) plus z up, in
// the same px; the deck is z = 0. The ball on the lane is the classic sim's ball (the same
// equations, so throw.js, the arrows and the computer's aim mean what they mean); the pins are
// bodies of revolution with a chain of spheres along the axis and a ring of points round the
// base, solved with sequential impulses (restitution, Coulomb friction) and a separate
// pseudo-velocity pass for overlap, so the overlap fix never adds energy.
import { bowlingGeometry3d, laneTuning3d, sanitizeTuning, ballSpec, BALLS } from './tuning.js';
import { pinRadiusAt, pinHeightPx, pinMassProps, PIN_PROFILE, PIN_MASS_KG } from './pinshape.js';

export const DT = 1 / 120; // fixed step, seconds
export const DROP_S = 0.3; // how long a pin or ball is in play falling into the pit before it is gone
export const SETTLE_MAX_S = 6; // after the ball has gone, the longest the pins may take to rest
export const PIN = { GONE: 0, UP: 1, DOWN: 2 };
export const BALL = { LANE: 1, GUTTER: 2, PIT: 3 };

// ---- the classic ball (kept equal to sim.js so the path to the pins is the same) -----------
const MAX_SUB = 24;
const CAP_K = 0.85;
const GUTTER_EASE = 14;
const PIT_DRAG = 7;
const REST_HOLD_S = 0.25;
const TAU = 1e-9;
const EV_HIT = 60;
const EV_CLACK = 45;
const EV_WALL = 45;

// ---- the 3D world, in inches (one inch is geo.lw / 41.5 px) --------------------------------
const LANE_IN = 41.5;
const GRAV_IN = 386.09; // in/s^2
const GUTTER_DEPTH_IN = 1.875;
const PIT_DEPTH_IN = 10;
const LB_KG = 0.45359237;
const COS_UP = 0.7071067811865476; // a pin within 45 degrees of upright stands

// Tuned by tools/recroom-bowling3d-sim-test.mjs (the pinfall sweep).
const P = {
  ballMassK: 2.8, // the ball's mass over its real mass: the lane is shorter and the throws slower than real, so the ball carries like a real one only made heavier (the classic sim does the same)
  gravK: 1, // gravity over the real thing
  eBallPin: 0.7, // restitution, ball against pin
  ePinPin: 0.7, // pin against pin
  ePinDeck: 0.25, // pin against the deck, gutter and pit floor
  eWall: 0.45, // pin against a kickback or the pit cushion
  muBallPin: 0.12,
  muPinPin: 0.18,
  muPinDeck: 0.28,
  muWall: 0.2,
  rollDamp: 8, // 1/s: a pin touching the floor loses its turning (rolling resistance)
  floorDamp: 3, // 1/s: and its speed along the floor
  restV: 8, // in/s: slower impacts do not bounce
  wakeV: 0.3, // in/s: a body slower than this does not wake a sleeping one, and may itself sleep
  sleepS: 0.4, // seconds still before a pin sleeps
  iters: 10, // velocity iterations
  pIters: 4, // overlap iterations
  beta: 0.5, // share of the overlap taken out per sub-step
  slopIn: 0.01, // overlap left alone, in
  marginIn: 0.05, // contacts are made this close before touching, in
};

// The collider's spheres along the pin's axis: heights in inches, radius from the profile (and
// never below the base, so a standing pin stands on its base ring).
const SPHERE_H_IN = [1.85, 3.25, 4.6, 5.95, 7.3, 8.55, 9.75, 10.85, 12.0, 13.6];
const RING_N = 8;
const RING_C = [1, Math.SQRT1_2, 0, -Math.SQRT1_2, -1, -Math.SQRT1_2, 0, Math.SQRT1_2];
const RING_S = [0, Math.SQRT1_2, 1, Math.SQRT1_2, 0, -Math.SQRT1_2, -1, -Math.SQRT1_2];
const NS = SPHERE_H_IN.length;
const MASS = pinMassProps();

// Contacts: preallocated, struct of arrays.
const MAXC = 1536;
const BALL_ID = 10;

/** Tuning knobs of the 3D physics, for the test's sweeps (not saved, not sent). */
export const PHYS3D = P;

function makePin(id, x, y) {
  return {
    id, st: PIN.UP, off: 0,
    x, y, z: 0, qw: 1, qx: 0, qy: 0, qz: 0,
    cx: x, cy: y, cz: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0,
    sl: 0, zz: 1, fl: 0,
    // classic-view compatibility (CONTRACT-bowling3d.md 2.1)
    lx: 0, ly: 0, lvx: 0, lvy: 0, w: 0,
    // per sub-step scratch: the axis, and whether it touched the floor
    ax: 0, ay: 0, az: 1, gnd: 0,
  };
}

/**
 * @param {{W:number,H:number,G:number}} cfg
 * @param {object} tuning
 */
export function createSim(cfg, tuning) {
  let tune = sanitizeTuning(tuning);
  let lt = tune; // the ball's friction, hook and gutter drag for this lane's length (setSizes)
  const events = [];

  // Sizes in px, set by setSizes().
  let IN = 1;
  let grav = 0;
  let ph = 0; // pin height
  let zc = 0; // centre of mass above the base
  let rb = 0; // base radius
  let reach = 0; // bounding radius about the pin's middle
  let midZ = 0; // the middle above the centre of mass
  let invMp = 0;
  let invIa = 0;
  let invIt = 0;
  let Ia = 0;
  let It = 0;
  let gutR = 0; // gutter arc radius
  let gutZ = 0; // its axis above the deck
  let pitZ = 0; // pit floor
  let minRho = 0;
  let margin = 0;
  let mg = 0; // margin of the body being tested: the fixed one plus how far it may go in this sub-step
  let subH = DT;
  const sphZ = new Float64Array(NS); // sphere centre along the axis, from the centre of mass
  const sphR = new Float64Array(NS);

  // Contacts.
  const cA = new Int32Array(MAXC);
  const cB = new Int32Array(MAXC); // -1: the world
  const cK = new Int32Array(MAXC); // kind: 0 floor, 1 wall, 2 pin-pin, 3 ball-pin
  const cO = new Int32Array(MAXC); // pin-pin: the other pin's index (B, or the sleeping pin B stands for)
  const cF = new Float64Array(MAXC * 24);
  let nC = 0;
  // Offsets into cF.
  const NX = 0, NY = 1, NZ = 2, RAX = 3, RAY = 4, RAZ = 5, RBX = 6, RBY = 7, RBZ = 8;
  const PEN = 9, MN = 10, T1X = 11, T1Y = 12, T1Z = 13, T2X = 14, T2Y = 15, T2Z = 16;
  const MT1 = 17, MT2 = 18, MU = 19, BIAS = 20, JN = 21, JT1 = 22, JT2 = 23;
  // Pseudo velocities.
  const pv = new Float64Array(11 * 6);
  const jp = new Float64Array(MAXC);
  // Event dedupe for one sub-step: the fastest closing per pair.
  const evHit = new Float64Array(10);
  const evClack = new Float64Array(100);
  const evWall = new Float64Array(10);
  let mBall = 1;
  let ballInv = 1;

  const sim = {
    geo: null,
    tick: 0,
    ball: null,
    pins: [],
    since: 0,
    still: 0,
    active: false,

    get moving() {
      return sim.ball !== null || sim.active;
    },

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
      sim.ball = makeBall(bi, x, y, vx, vy, sn);
      sim.since = 0;
      sim.still = 0;
      sim.active = true;
      return sim.ball;
    },

    step() {
      events.length = 0;
      if (!sim.ball && !sim.active) return events;
      sim.tick += 1;
      const geo = sim.geo;
      let m = 0;
      const b = sim.ball;
      if (b) m = b.vx * b.vx + b.vy * b.vy;
      // The classic cut for the ball (so its path is the classic one), and a finer one for pins
      // that move: nothing goes further than half its smallest sphere in one sub-step.
      let n = Math.ceil((Math.sqrt(m) * DT) / (0.5 * CAP_K * geo.pr));
      const pins = sim.pins;
      let pm = 0;
      for (let i = 0; i < pins.length; i++) {
        const p = pins[i];
        if (p.st === PIN.GONE || p.zz) continue;
        const s = Math.sqrt(p.vx * p.vx + p.vy * p.vy + p.vz * p.vz) + Math.sqrt(p.wx * p.wx + p.wy * p.wy + p.wz * p.wz) * reach;
        if (s > pm) pm = s;
      }
      const np = Math.ceil((pm * DT) / (0.5 * minRho));
      if (np > n) n = np;
      if (n < 1) n = 1;
      if (n > MAX_SUB) n = MAX_SUB;
      const h = DT / n;
      for (let k = 0; k < n; k++) substep(h);
      for (let i = 0; i < pins.length; i++) syncView(pins[i]);
      if (sim.ball === null) checkRest();
      return events;
    },

    rack(ids) {
      const spots = sim.geo.pins;
      sim.pins.length = 0;
      for (let i = 0; i < spots.length; i++) {
        const p = makePin(spots[i].id, spots[i].x, spots[i].y);
        standAt(p, spots[i].x, spots[i].y);
        if (ids && ids.indexOf(p.id) < 0) p.st = PIN.GONE;
        sim.pins.push(p);
      }
      sim.since = 0;
      sim.still = 0;
      sim.active = false;
    },

    sweep() {
      const pins = sim.pins;
      for (let i = 0; i < pins.length; i++) {
        const p = pins[i];
        if (p.st !== PIN.UP) {
          p.st = PIN.GONE;
          p.off = 0;
          stillPin(p);
        } else {
          standAt(p, p.x, p.y);
        }
      }
      sim.since = 0;
      sim.still = 0;
      if (sim.ball === null) sim.active = false;
    },

    standing() {
      const out = [];
      for (let i = 0; i < sim.pins.length; i++) if (sim.pins[i].st === PIN.UP) out.push(sim.pins[i].id);
      return out;
    },

    clear() {
      if (sim.ball) {
        sim.ball = null;
        sim.since = 0;
        sim.still = 0;
      }
    },

    setConfig(cfg2, tuning2) {
      tune = sanitizeTuning(tuning2);
      sim.geo = bowlingGeometry3d(cfg2, tune);
      setSizes();
      const spots = sim.geo.pins;
      for (let i = 0; i < sim.pins.length; i++) {
        const keep = sim.pins[i].st === PIN.UP;
        const q = makePin(spots[i].id, spots[i].x, spots[i].y);
        standAt(q, spots[i].x, spots[i].y);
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
        d3: 1,
        tick: sim.tick,
        since: sim.since,
        still: sim.still,
        active: sim.active,
        ball: b
          ? {
            x: b.x, y: b.y, z: b.z, vx: b.vx, vy: b.vy, vz: b.vz, spin: b.spin, st: b.st, t: b.t, side: b.side, ball: b.ball,
            qw: b.qw, qx: b.qx, qy: b.qy, qz: b.qz,
          }
          : null,
        pins: sim.pins.map((p) => ({
          id: p.id, st: p.st, off: p.off, cx: p.cx, cy: p.cy, cz: p.cz, qw: p.qw, qx: p.qx, qy: p.qy, qz: p.qz,
          vx: p.vx, vy: p.vy, vz: p.vz, wx: p.wx, wy: p.wy, wz: p.wz, sl: p.sl, zz: p.zz, fl: p.fl,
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
        const nb = makeBall(bi, b.x, b.y, b.vx, b.vy, b.spin);
        nb.st = b.st;
        nb.t = b.t;
        nb.side = b.side;
        if (Number.isFinite(b.z)) nb.z = b.z;
        if (Number.isFinite(b.vz)) nb.vz = b.vz;
        if (Number.isFinite(b.qw)) {
          nb.qw = b.qw;
          nb.qx = b.qx;
          nb.qy = b.qy;
          nb.qz = b.qz;
        }
        sim.ball = nb;
      }
      sim.pins.length = 0;
      for (const p of s.pins) {
        const q = makePin(p.id, 0, 0);
        q.st = p.st;
        q.off = p.off;
        q.cx = p.cx;
        q.cy = p.cy;
        q.cz = p.cz;
        q.qw = p.qw;
        q.qx = p.qx;
        q.qy = p.qy;
        q.qz = p.qz;
        q.vx = p.vx;
        q.vy = p.vy;
        q.vz = p.vz;
        q.wx = p.wx;
        q.wy = p.wy;
        q.wz = p.wz;
        q.sl = p.sl;
        q.zz = p.zz;
        q.fl = p.fl;
        syncView(q);
        sim.pins.push(q);
      }
    },
  };

  /** For tests and the dev page: the contacts of the last sub-step (a new array; slow). */
  sim.contacts = () => {
    const out = [];
    for (let c = 0; c < nC; c++) {
      const o = c * 24;
      out.push({ a: cA[c], b: cB[c], kind: cK[c], n: [cF[o + NX], cF[o + NY], cF[o + NZ]], pen: cF[o + PEN], jn: cF[o + JN], p: [sim.pins[cA[c]].cx + cF[o + RAX], sim.pins[cA[c]].cy + cF[o + RAY], sim.pins[cA[c]].cz + cF[o + RAZ]] });
    }
    return out;
  };

  // ---- set-up (outside step: anything goes here) -------------------------------------------

  function setSizes() {
    const geo = sim.geo;
    IN = geo.lw / LANE_IN;
    grav = GRAV_IN * IN * P.gravK;
    ph = pinHeightPx(geo);
    geo.ph3 = ph;
    zc = MASS.zc * ph;
    rb = PIN_PROFILE[0][1] * ph;
    midZ = (0.5 - MASS.zc) * ph;
    reach = 0.5 * ph + 0.1 * IN;
    const mp = PIN_MASS_KG;
    invMp = 1 / mp;
    Ia = MASS.ia * mp * ph * ph;
    It = MASS.it * mp * ph * ph;
    invIa = 1 / Ia;
    invIt = 1 / It;
    minRho = 1e9;
    for (let k = 0; k < NS; k++) {
      const hIn = SPHERE_H_IN[k];
      let rIn = pinRadiusAt(hIn / 15) * 15 * 0.98;
      if (rIn > hIn - 0.15) rIn = hIn - 0.15;
      sphZ[k] = (hIn / 15) * ph - zc;
      sphR[k] = (rIn / 15) * ph;
      if (sphR[k] < minRho) minRho = sphR[k];
    }
    // A circular gutter 1.875 in deep across its width.
    const w = geo.gw;
    const d = GUTTER_DEPTH_IN * IN;
    gutR = (w * w * 0.25 + d * d) / (2 * d);
    gutZ = gutR - d;
    pitZ = -PIT_DEPTH_IN * IN;
    margin = P.marginIn * IN;
    lt = laneTuning3d(tune, sim.geo.k);
  }

  function makeBall(bi, x, y, vx, vy, spin) {
    const spec = ballSpec(bi, tune);
    const lb = bi < BALLS.length ? BALLS[bi].lb : 12;
    mBall = lb * LB_KG * P.ballMassK;
    ballInv = 1 / mBall;
    const r = sim.geo.r;
    return {
      x, y, z: r, vx, vy, vz: 0, spin, st: BALL.LANE, t: 0, side: 0, ball: bi, mk: spec.mass, hk: spec.hook, r,
      qw: 1, qx: 0, qy: 0, qz: 0,
    };
  }

  function stillPin(p) {
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;
    p.wx = 0;
    p.wy = 0;
    p.wz = 0;
    p.sl = 0;
    p.zz = 1;
  }

  /** Stand a pin upright and still with its base centre at (x, y). */
  function standAt(p, x, y) {
    p.qw = 1;
    p.qx = 0;
    p.qy = 0;
    p.qz = 0;
    p.cx = x;
    p.cy = y;
    p.cz = zc;
    stillPin(p);
    syncView(p);
  }

  /** The axis, the base centre and the classic lean from the body's state. */
  function syncView(p) {
    const qw = p.qw, qx = p.qx, qy = p.qy, qz = p.qz;
    const ax = 2 * (qx * qz + qw * qy);
    const ay = 2 * (qy * qz - qw * qx);
    const az = 1 - 2 * (qx * qx + qy * qy);
    p.ax = ax;
    p.ay = ay;
    p.az = az;
    p.x = p.cx - ax * zc;
    p.y = p.cy - ay * zc;
    p.z = p.cz - az * zc;
    p.lx = ax;
    p.ly = ay;
  }

  sim.geo = bowlingGeometry3d(cfg, tune);
  setSizes();
  sim.rack();

  // ---- the settle clock --------------------------------------------------------------------

  function onDeck(p) {
    const geo = sim.geo;
    return p.x >= geo.x0 && p.x <= geo.x1 && p.y >= geo.deckY0 && p.z > -0.5 * IN;
  }

  function checkRest() {
    sim.since += DT;
    const geo = sim.geo;
    const thr = tune.stopSpeed * geo.s;
    const thr2 = thr * thr;
    let calm = true;
    const pins = sim.pins;
    for (let i = 0; i < pins.length; i++) {
      const p = pins[i];
      if (p.st === PIN.GONE || p.zz) continue;
      if (p.off > 0) {
        calm = false;
        continue;
      }
      // A fallen pin rocking in a gutter is out of play: the count need not wait for it.
      if (p.st === PIN.DOWN && (p.cx < geo.x0 || p.cx > geo.x1) && p.cz < 1.5 * IN) continue;
      if (p.vx * p.vx + p.vy * p.vy + p.vz * p.vz > thr2) calm = false;
      const tip2 = (p.wx * p.wx + p.wy * p.wy + p.wz * p.wz) * reach * reach;
      if (tip2 > thr2) calm = false;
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
          stillPin(p);
          continue;
        }
        stillPin(p);
        syncView(p);
        const up = p.az >= COS_UP && onDeck(p);
        if (p.st === PIN.UP && !up) {
          p.st = PIN.DOWN;
          events.push({ type: 'fall', pin: p.id });
        } else if (p.st === PIN.DOWN && up) {
          p.st = PIN.UP;
        }
      }
      sim.active = false;
      sim.still = 0;
      events.push({ type: 'rest' });
    }
  }

  // ---- one sub-step ------------------------------------------------------------------------

  function substep(h) {
    subH = h;
    const pins = sim.pins;
    const ball = sim.ball;
    if (ball) integrateBall(ball, h);
    for (let i = 0; i < pins.length; i++) {
      const p = pins[i];
      if (p.st === PIN.GONE || p.zz) continue;
      p.vz -= grav * h;
      p.gnd = 0;
    }
    for (let i = 0; i < pins.length; i++) syncView(pins[i]);
    wake();
    nC = 0;
    evHit.fill(0);
    evClack.fill(0);
    evWall.fill(0);
    for (let i = 0; i < pins.length; i++) {
      const p = pins[i];
      if (p.st === PIN.GONE || p.zz) continue;
      pinWorld(i, p);
    }
    pinPins();
    if (ball && ball.st === BALL.LANE) ballPins(ball);
    prepare(h);
    solve();
    solvePseudo(h);
    integratePins(h);
    if (ball) {
      ball.x += pv[BALL_ID * 6] * h;
      ball.y += pv[BALL_ID * 6 + 1] * h;
      ballBounds(ball);
      spinBall(ball, h);
    }
    afterPins(h);
    raiseEvents();
  }

  // ---- the ball (the classic equations) ----------------------------------------------------

  function integrateBall(b, h) {
    const geo = sim.geo;
    const S = geo.s;
    b.t += h;
    if (b.st === BALL.LANE) {
      const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      if (sp > 0) {
        let s2 = sp - lt.laneFriction * S * h;
        if (s2 < 0) s2 = 0;
        const k = s2 / sp;
        b.vx *= k;
        b.vy *= k;
      }
      let u = (geo.foulY - b.y) / (geo.foulY - geo.headY);
      if (u < 0) u = 0;
      else if (u > 1) u = 1;
      const grip = tune.hookEarly + (1 - tune.hookEarly) * u * u;
      b.vx += lt.hookAccel * b.hk * S * b.spin * grip * h;
      let f = 1 - lt.hookDecay * grip * h;
      if (f < 0) f = 0;
      b.spin *= f;
      b.x += b.vx * h;
      b.y += b.vy * h;
    } else if (b.st === BALL.GUTTER) {
      let f = 1 - lt.gutterDrag * h;
      if (f < 0) f = 0;
      b.vy *= f;
      const gc = b.side < 0 ? (geo.gx0 + geo.x0) / 2 : (geo.x1 + geo.gx1) / 2;
      let k = GUTTER_EASE * h;
      if (k > 1) k = 1;
      b.x += (gc - b.x) * k;
      // It drops into the channel: its centre settles where a sphere of its size rests in the arc.
      const zt = gutZ - (gutR - b.r);
      b.z += (zt - b.z) * k;
      b.vx = 0;
      b.y += b.vy * h;
    } else {
      let f = 1 - PIT_DRAG * h;
      if (f < 0) f = 0;
      b.vx *= f;
      b.vy *= f;
      b.x += b.vx * h;
      b.y += b.vy * h;
      b.vz -= grav * h;
      b.z += b.vz * h;
      if (b.z < pitZ + b.r) {
        b.z = pitZ + b.r;
        if (b.vz < 0) b.vz = -b.vz * 0.3;
      }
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

  /** The ball's turn for the view: rolling with its way along the deck, and the hook's side spin. */
  function spinBall(b, h) {
    if (sim.ball !== b) return;
    const r = b.r;
    let wx = -b.vy / r;
    let wy = b.vx / r;
    let wz = 0;
    // The spin that makes the hook turns it about its way of travel.
    const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
    if (sp > TAU) {
      const k = b.spin * 6;
      wx += (b.vx / sp) * k;
      wy += (b.vy / sp) * k;
    }
    if (b.st === BALL.PIT) {
      wx *= 0.3;
      wy *= 0.3;
    }
    const hw = 0.5 * h;
    const qw = b.qw, qx = b.qx, qy = b.qy, qz = b.qz;
    const nw = qw + hw * (-wx * qx - wy * qy - wz * qz);
    const nx = qx + hw * (wx * qw + wy * qz - wz * qy);
    const ny = qy + hw * (wy * qw + wz * qx - wx * qz);
    const nz = qz + hw * (wz * qw + wx * qy - wy * qx);
    const inv = 1 / Math.sqrt(nw * nw + nx * nx + ny * ny + nz * nz);
    b.qw = nw * inv;
    b.qx = nx * inv;
    b.qy = ny * inv;
    b.qz = nz * inv;
  }

  // ---- waking ------------------------------------------------------------------------------

  function speedOf(p) {
    return Math.sqrt(p.vx * p.vx + p.vy * p.vy + p.vz * p.vz) + Math.sqrt(p.wx * p.wx + p.wy * p.wy + p.wz * p.wz) * reach;
  }

  /** A sleeping pin wakes when a moving body comes within reach of it. */
  function wake() {
    const pins = sim.pins;
    const b = sim.ball;
    const wv = P.wakeV * IN;
    const margin = 0.5 * IN;
    for (let i = 0; i < pins.length; i++) {
      const p = pins[i];
      if (p.st === PIN.GONE || !p.zz) continue;
      const mx = p.cx + p.ax * midZ;
      const my = p.cy + p.ay * midZ;
      const mz = p.cz + p.az * midZ;
      let up = false;
      if (b && b.st === BALL.LANE) {
        const dx = b.x - mx;
        const dy = b.y - my;
        const dz = b.z - mz;
        const R = reach + b.r + margin;
        if (dx * dx + dy * dy + dz * dz < R * R) up = true;
      }
      for (let j = 0; j < pins.length && !up; j++) {
        if (j === i) continue;
        const q = pins[j];
        if (q.st === PIN.GONE || q.zz) continue;
        if (speedOf(q) <= wv) continue;
        const dx = q.cx + q.ax * midZ - mx;
        const dy = q.cy + q.ay * midZ - my;
        const dz = q.cz + q.az * midZ - mz;
        const R = 2 * reach + margin;
        if (dx * dx + dy * dy + dz * dz < R * R) up = true;
      }
      if (up) {
        p.zz = 0;
        p.sl = 0;
      }
    }
  }

  // ---- contacts ----------------------------------------------------------------------------

  /** Add a contact; returns its index into cF / 24, or -1 when full. */
  function addContact(a, bIdx, kind, nx, ny, nz, px, py, pz, pen, ax, ay, az, bx, by, bz) {
    if (nC >= MAXC) return -1;
    const c = nC++;
    cA[c] = a;
    cB[c] = bIdx;
    cK[c] = kind;
    const o = c * 24;
    cF[o + NX] = nx;
    cF[o + NY] = ny;
    cF[o + NZ] = nz;
    cF[o + RAX] = px - ax;
    cF[o + RAY] = py - ay;
    cF[o + RAZ] = pz - az;
    cF[o + RBX] = px - bx;
    cF[o + RBY] = py - by;
    cF[o + RBZ] = pz - bz;
    cF[o + PEN] = pen;
    return c;
  }

  /** One point of pin i (sphere centre sx, sy, sz with radius rho) against the world. */
  function pointWorld(i, p, sx, sy, sz, rho) {
    const geo = sim.geo;
    const rm = rho + mg; // contacts are made before touching: resting ones never flicker, fast ones never sink in
    // The floor: deck, its back edge, the gutters' arcs and their lips, the pit floor.
    if (sy >= geo.deckY0) {
      // Near the back edge, below the deck's level, the way out is back through the deck's face.
      const face = sy - geo.deckY0 + rho;
      if (sx >= geo.x0 && sx <= geo.x1) {
        if (sz < 0 && face < rho - sz) floorC(i, p, 0, -1, 0, sx, geo.deckY0, sz, face);
        else if (sz < rm) floorC(i, p, 0, 0, 1, sx, sy, sz - rho, rho - sz);
      } else {
        // The gutter's arc (the lip where it meets the deck is in pinEdges).
        const left = sx < geo.x0;
        const gx = left ? (geo.gx0 + geo.x0) * 0.5 : (geo.x1 + geo.gx1) * 0.5;
        const dx = sx - gx;
        const dz = sz - gutZ;
        const d = Math.sqrt(dx * dx + dz * dz);
        if (d > TAU && d + rm > gutR) {
          // The surface point under it must be on the arc, below the deck.
          const qz = gutZ + (dz / d) * gutR;
          if (qz <= 0 && dz < 0) floorC(i, p, -dx / d, 0, -dz / d, gx + (dx / d) * gutR, sy, qz, d + rho - gutR);
        }
      }
    } else {
      // Past the deck's back edge: the deck's face (the edge itself is in pinEdges), the pit floor.
      // (Beside the deck, the gutters' ends only below their bottom: a pin in a gutter slides off the end.)
      const inDeck = sx >= geo.x0 && sx <= geo.x1;
      const inGut = !inDeck && sx >= geo.gx0 && sx <= geo.gx1;
      if ((inDeck || (inGut && sz < -GUTTER_DEPTH_IN * IN)) && sz < 0 && sy + rm > geo.deckY0) {
        floorC(i, p, 0, -1, 0, sx, geo.deckY0, sz, sy + rho - geo.deckY0);
      }
      if (sz - rm < pitZ) floorC(i, p, 0, 0, 1, sx, sy, pitZ, pitZ + rho - sz);
      if (sy - rm < geo.maskY) wallC(i, p, 0, 1, 0, sx, geo.maskY, sz, geo.maskY + rho - sy);
    }
    // The kickbacks.
    if (sx - rm < geo.gx0) wallC(i, p, 1, 0, 0, geo.gx0, sy, sz, geo.gx0 + rho - sx);
    else if (sx + rm > geo.gx1) wallC(i, p, -1, 0, 0, geo.gx1, sy, sz, sx + rho - geo.gx1);
  }

  function floorC(i, p, nx, ny, nz, px, py, pz, pen) {
    const c = addContact(i, -1, 0, nx, ny, nz, px, py, pz, pen, p.cx, p.cy, p.cz, 0, 0, 0);
    if (c >= 0) p.gnd = 1;
  }

  function wallC(i, p, nx, ny, nz, px, py, pz, pen) {
    addContact(i, -1, 1, nx, ny, nz, px, py, pz, pen, p.cx, p.cy, p.cz, 0, 0, 0);
  }

  function pinWorld(i, p) {
    mg = margin + speedOf(p) * subH;
    const ax = p.ax, ay = p.ay, az = p.az;
    for (let k = 0; k < NS; k++) {
      const s = sphZ[k];
      pointWorld(i, p, p.cx + ax * s, p.cy + ay * s, p.cz + az * s, sphR[k]);
    }
    // The base ring: two axes across the pin from its quaternion.
    const qw = p.qw, qx = p.qx, qy = p.qy, qz = p.qz;
    const e1x = 1 - 2 * (qy * qy + qz * qz);
    const e1y = 2 * (qx * qy + qw * qz);
    const e1z = 2 * (qx * qz - qw * qy);
    const e2x = 2 * (qx * qy - qw * qz);
    const e2y = 1 - 2 * (qx * qx + qz * qz);
    const e2z = 2 * (qy * qz + qw * qx);
    const bx = p.cx - ax * zc;
    const by = p.cy - ay * zc;
    const bz = p.cz - az * zc;
    for (let k = 0; k < RING_N; k++) {
      const c = RING_C[k] * rb;
      const s = RING_S[k] * rb;
      pointWorld(i, p, bx + c * e1x + s * e2x, by + c * e1y + s * e2y, bz + c * e1z + s * e2z, 0);
    }
    pinEdges(i, p);
  }

  /**
   * The pin against the deck's three edges (the two lips over the gutters and the back edge over
   * the pit). Against an edge the pin is the smooth hull of its spheres, not the bumpy chain, so a
   * pin lying across an edge slides off it smoothly. One contact per edge, the deepest.
   */
  function pinEdges(i, p) {
    const geo = sim.geo;
    for (let e = 0; e < 3; e++) {
      // e 0: left lip (x = x0); 1: right lip (x = x1); 2: back edge (y = deckY0).
      const E = e === 0 ? geo.x0 : e === 1 ? geo.x1 : geo.deckY0;
      let best = 1e30;
      let bu = 0;
      let bz = 0;
      let bd = 0;
      let bt = 0;
      let bk = -1;
      let prevU = 0;
      let prevZ = 0;
      for (let k = 0; k < NS; k++) {
        const s = sphZ[k];
        const u = e === 2 ? p.cy + p.ay * s : p.cx + p.ax * s;
        const z = p.cz + p.az * s;
        if (k > 0) {
          // The segment from sphere k - 1 to sphere k, in the plane across the edge.
          const du = u - prevU;
          const dz = z - prevZ;
          const l2 = du * du + dz * dz;
          let t = l2 > TAU ? ((E - prevU) * du - prevZ * dz) / l2 : 0;
          if (t < 0) t = 0;
          else if (t > 1) t = 1;
          const qu = prevU + du * t - E;
          const qz = prevZ + dz * t;
          // Either side of the edge: a hull resting across it touches the edge itself.
          if (qz > 0) {
            const d = Math.sqrt(qu * qu + qz * qz);
            const rad = sphR[k - 1] + (sphR[k] - sphR[k - 1]) * t;
            const gap = d - rad;
            if (gap < mg && gap < best) {
              best = gap;
              bu = qu;
              bz = qz;
              bd = d;
              bt = t;
              bk = k;
            }
          }
        }
        prevU = u;
        prevZ = z;
      }
      if (bk < 0 || bd <= TAU) continue;
      // Where along the edge: the segment point's position along it.
      const s = sphZ[bk - 1] + (sphZ[bk] - sphZ[bk - 1]) * bt;
      if (e === 2) {
        const x = p.cx + p.ax * s;
        if (x < geo.x0 || x > geo.x1) continue;
        floorC(i, p, 0, bu / bd, bz / bd, x, E, 0, -best);
      } else {
        const y = p.cy + p.ay * s;
        if (y < geo.deckY0) continue;
        floorC(i, p, bu / bd, 0, bz / bd, E, y, 0, -best);
      }
    }
  }

  function pinPins() {
    const pins = sim.pins;
    for (let i = 0; i < pins.length; i++) {
      const a = pins[i];
      if (a.st === PIN.GONE) continue;
      const amx = a.cx + a.ax * midZ;
      const amy = a.cy + a.ay * midZ;
      const amz = a.cz + a.az * midZ;
      for (let j = i + 1; j < pins.length; j++) {
        const c = pins[j];
        if (c.st === PIN.GONE) continue;
        if (a.zz && c.zz) continue;
        const dx = c.cx + c.ax * midZ - amx;
        const dy = c.cy + c.ay * midZ - amy;
        const dz = c.cz + c.az * midZ - amz;
        const R = 2 * reach + (speedOf(a) + speedOf(c)) * subH + margin;
        if (dx * dx + dy * dy + dz * dz >= R * R) continue;
        // The awake one is body A; a sleeping one is the world.
        let A = i;
        let B = j;
        let pa = a;
        let pb = c;
        if (a.zz) {
          A = j;
          B = i;
          pa = c;
          pb = a;
        }
        const bIdx = pb.zz ? -1 : B;
        const mgp = margin + (speedOf(pa) + (pb.zz ? 0 : speedOf(pb))) * subH;
        for (let k = 0; k < NS; k++) {
          const sa = sphZ[k];
          const ra = sphR[k];
          const s1x = pa.cx + pa.ax * sa;
          const s1y = pa.cy + pa.ay * sa;
          const s1z = pa.cz + pa.az * sa;
          for (let l = 0; l < NS; l++) {
            const sb = sphZ[l];
            const R2 = ra + sphR[l];
            const Rm = R2 + mgp;
            const ex = s1x - (pb.cx + pb.ax * sb);
            const ey = s1y - (pb.cy + pb.ay * sb);
            const ez = s1z - (pb.cz + pb.az * sb);
            const d2 = ex * ex + ey * ey + ez * ez;
            if (d2 >= Rm * Rm) continue;
            const d = Math.sqrt(d2);
            if (d <= TAU) continue;
            const nx = ex / d;
            const ny = ey / d;
            const nz = ez / d;
            // The contact point: on B's sphere surface, plus half the overlap.
            const off = sphR[l] - 0.5 * (R2 - d);
            const px = s1x - ex + nx * off;
            const py = s1y - ey + ny * off;
            const pz = s1z - ez + nz * off;
            const ci = addContact(A, bIdx, 2, nx, ny, nz, px, py, pz, R2 - d, pa.cx, pa.cy, pa.cz, pb.cx, pb.cy, pb.cz);
            if (ci >= 0) cO[ci] = B;
          }
        }
      }
    }
  }

  function ballPins(b) {
    const pins = sim.pins;
    const br = b.r;
    for (let i = 0; i < pins.length; i++) {
      const p = pins[i];
      if (p.st === PIN.GONE || p.zz) continue;
      const mx = p.cx + p.ax * midZ - b.x;
      const my = p.cy + p.ay * midZ - b.y;
      const mz = p.cz + p.az * midZ - b.z;
      const mgb = margin + (speedOf(p) + Math.sqrt(b.vx * b.vx + b.vy * b.vy)) * subH;
      const R = reach + br + mgb;
      if (mx * mx + my * my + mz * mz >= R * R) continue;
      for (let k = 0; k < NS; k++) {
        const s = sphZ[k];
        const R2 = sphR[k] + br;
        const Rm = R2 + mgb;
        const ex = p.cx + p.ax * s - b.x;
        const ey = p.cy + p.ay * s - b.y;
        const ez = p.cz + p.az * s - b.z;
        const d2 = ex * ex + ey * ey + ez * ez;
        if (d2 >= Rm * Rm) continue;
        const d = Math.sqrt(d2);
        if (d <= TAU) continue;
        const nx = ex / d;
        const ny = ey / d;
        const nz = ez / d;
        const off = br - 0.5 * (R2 - d);
        addContact(i, BALL_ID, 3, nx, ny, nz, b.x + nx * off, b.y + ny * off, b.z + nz * off, R2 - d, p.cx, p.cy, p.cz, b.x, b.y, b.z);
      }
    }
  }

  // ---- the solver --------------------------------------------------------------------------

  // Scratch for one body's response.
  let rvx = 0, rvy = 0, rvz = 0;

  /** Inverse inertia of pin p applied to (x, y, z), into rvx, rvy, rvz. */
  function invI(p, x, y, z) {
    const d = (p.ax * x + p.ay * y + p.az * z) * (invIa - invIt);
    rvx = x * invIt + d * p.ax;
    rvy = y * invIt + d * p.ay;
    rvz = z * invIt + d * p.az;
  }

  /** 1 / effective mass of a contact along (dx, dy, dz). */
  function kAlong(c, dx, dy, dz) {
    const o = c * 24;
    const a = cA[c];
    const b = cB[c];
    const pins = sim.pins;
    let k = 0;
    {
      const p = pins[a];
      const rx = cF[o + RAX], ry = cF[o + RAY], rz = cF[o + RAZ];
      const cx = ry * dz - rz * dy;
      const cy = rz * dx - rx * dz;
      const cz = rx * dy - ry * dx;
      invI(p, cx, cy, cz);
      k += invMp + cx * rvx + cy * rvy + cz * rvz;
    }
    if (b === BALL_ID) k += (dx * dx + dy * dy) * ballInv;
    else if (b >= 0) {
      const p = pins[b];
      const rx = cF[o + RBX], ry = cF[o + RBY], rz = cF[o + RBZ];
      const cx = ry * dz - rz * dy;
      const cy = rz * dx - rx * dz;
      const cz = rx * dy - ry * dx;
      invI(p, cx, cy, cz);
      k += invMp + cx * rvx + cy * rvy + cz * rvz;
    }
    return k;
  }

  // The relative velocity at contact c (A's minus B's), into rvx, rvy, rvz.
  function relVel(c) {
    const o = c * 24;
    const pins = sim.pins;
    const a = pins[cA[c]];
    const rx = cF[o + RAX], ry = cF[o + RAY], rz = cF[o + RAZ];
    let vx = a.vx + a.wy * rz - a.wz * ry;
    let vy = a.vy + a.wz * rx - a.wx * rz;
    let vz = a.vz + a.wx * ry - a.wy * rx;
    const b = cB[c];
    if (b === BALL_ID) {
      const ball = sim.ball;
      vx -= ball.vx;
      vy -= ball.vy;
    } else if (b >= 0) {
      const q = pins[b];
      const sx = cF[o + RBX], sy = cF[o + RBY], sz = cF[o + RBZ];
      vx -= q.vx + q.wy * sz - q.wz * sy;
      vy -= q.vy + q.wz * sx - q.wx * sz;
      vz -= q.vz + q.wx * sy - q.wy * sx;
    }
    rvx = vx;
    rvy = vy;
    rvz = vz;
  }

  /** Apply impulse (jx, jy, jz) to A and its opposite to B at contact c. */
  function applyImp(c, jx, jy, jz) {
    const o = c * 24;
    const pins = sim.pins;
    const a = pins[cA[c]];
    a.vx += jx * invMp;
    a.vy += jy * invMp;
    a.vz += jz * invMp;
    {
      const rx = cF[o + RAX], ry = cF[o + RAY], rz = cF[o + RAZ];
      invI(a, ry * jz - rz * jy, rz * jx - rx * jz, rx * jy - ry * jx);
      a.wx += rvx;
      a.wy += rvy;
      a.wz += rvz;
    }
    const b = cB[c];
    if (b === BALL_ID) {
      const ball = sim.ball;
      ball.vx -= jx * ballInv;
      ball.vy -= jy * ballInv;
    } else if (b >= 0) {
      const q = pins[b];
      q.vx -= jx * invMp;
      q.vy -= jy * invMp;
      q.vz -= jz * invMp;
      const rx = cF[o + RBX], ry = cF[o + RBY], rz = cF[o + RBZ];
      invI(q, -(ry * jz - rz * jy), -(rz * jx - rx * jz), -(rx * jy - ry * jx));
      q.wx += rvx;
      q.wy += rvy;
      q.wz += rvz;
    }
  }

  function prepare(h) {
    const restV = P.restV * IN;
    for (let c = 0; c < nC; c++) {
      const o = c * 24;
      const nx = cF[o + NX], ny = cF[o + NY], nz = cF[o + NZ];
      // Two directions across the normal.
      let t1x, t1y, t1z;
      if (nz < 0.9 && nz > -0.9) {
        const l = Math.sqrt(nx * nx + ny * ny);
        t1x = ny / l;
        t1y = -nx / l;
        t1z = 0;
      } else {
        const l = Math.sqrt(ny * ny + nz * nz);
        t1x = 0;
        t1y = nz / l;
        t1z = -ny / l;
      }
      cF[o + T1X] = t1x;
      cF[o + T1Y] = t1y;
      cF[o + T1Z] = t1z;
      cF[o + T2X] = ny * t1z - nz * t1y;
      cF[o + T2Y] = nz * t1x - nx * t1z;
      cF[o + T2Z] = nx * t1y - ny * t1x;
      cF[o + MN] = 1 / kAlong(c, nx, ny, nz);
      cF[o + MT1] = 1 / kAlong(c, t1x, t1y, t1z);
      cF[o + MT2] = 1 / kAlong(c, cF[o + T2X], cF[o + T2Y], cF[o + T2Z]);
      const kind = cK[c];
      let e;
      let mu;
      if (kind === 0) {
        e = P.ePinDeck;
        mu = P.muPinDeck;
      } else if (kind === 1) {
        e = P.eWall;
        mu = P.muWall;
      } else if (kind === 2) {
        e = P.ePinPin;
        mu = P.muPinPin;
      } else {
        e = P.eBallPin;
        mu = P.muBallPin;
      }
      cF[o + MU] = mu;
      relVel(c);
      const vn = rvx * nx + rvy * ny + rvz * nz;
      // Touching: bounce if fast. A gap: it may close this far in the sub-step, unless it closes
      // inside the sub-step fast enough to bounce.
      const pen = cF[o + PEN];
      let bias = vn < -restV ? -e * vn : 0;
      if (pen < 0 && !(bias > 0 && -vn * h >= -pen)) bias = pen / h;
      cF[o + BIAS] = bias;
      cF[o + JN] = 0;
      cF[o + JT1] = 0;
      cF[o + JT2] = 0;
      jp[c] = 0;
      // Events: the fastest closing of each pair in this sub-step.
      const cl = -vn;
      const a = cA[c];
      if (kind === 3) {
        if (cl > evHit[a]) evHit[a] = cl;
      } else if (kind === 2) {
        let i = a;
        let j = cO[c];
        if (i > j) {
          const t = i;
          i = j;
          j = t;
        }
        if (cl > evClack[i * 10 + j]) evClack[i * 10 + j] = cl;
      } else if (kind === 1) {
        if (cl > evWall[a]) evWall[a] = cl;
      }
    }
  }

  function solve() {
    const iters = P.iters;
    for (let it = 0; it < iters; it++) {
      for (let c = 0; c < nC; c++) {
        const o = c * 24;
        // Friction first, bounded by the normal impulse so far.
        relVel(c);
        const vx = rvx, vy = rvy, vz = rvz;
        const t1x = cF[o + T1X], t1y = cF[o + T1Y], t1z = cF[o + T1Z];
        const t2x = cF[o + T2X], t2y = cF[o + T2Y], t2z = cF[o + T2Z];
        const lim = cF[o + MU] * cF[o + JN];
        let j1 = cF[o + JT1] - (vx * t1x + vy * t1y + vz * t1z) * cF[o + MT1];
        let j2 = cF[o + JT2] - (vx * t2x + vy * t2y + vz * t2z) * cF[o + MT2];
        const jl2 = j1 * j1 + j2 * j2;
        if (jl2 > lim * lim) {
          const k = lim > 0 ? lim / Math.sqrt(jl2) : 0;
          j1 *= k;
          j2 *= k;
        }
        const d1 = j1 - cF[o + JT1];
        const d2 = j2 - cF[o + JT2];
        cF[o + JT1] = j1;
        cF[o + JT2] = j2;
        if (d1 !== 0 || d2 !== 0) applyImp(c, d1 * t1x + d2 * t2x, d1 * t1y + d2 * t2y, d1 * t1z + d2 * t2z);
        // The normal.
        relVel(c);
        const nx = cF[o + NX], ny = cF[o + NY], nz = cF[o + NZ];
        const vn = rvx * nx + rvy * ny + rvz * nz;
        let jn = cF[o + JN] + (cF[o + BIAS] - vn) * cF[o + MN];
        if (jn < 0) jn = 0;
        const dj = jn - cF[o + JN];
        cF[o + JN] = jn;
        if (dj !== 0) applyImp(c, dj * nx, dj * ny, dj * nz);
      }
    }
  }

  /** Overlap: pseudo velocities that move bodies apart and are then thrown away. */
  function solvePseudo(h) {
    pv.fill(0);
    const slop = P.slopIn * IN;
    const k = P.beta / h;
    const pins = sim.pins;
    for (let it = 0; it < P.pIters; it++) {
      for (let c = 0; c < nC; c++) {
        const o = c * 24;
        const pen = cF[o + PEN] - slop;
        if (pen <= 0) continue;
        const a = cA[c];
        const b = cB[c];
        const nx = cF[o + NX], ny = cF[o + NY], nz = cF[o + NZ];
        const ia = a * 6;
        const rax = cF[o + RAX], ray = cF[o + RAY], raz = cF[o + RAZ];
        let vx = pv[ia] + pv[ia + 4] * raz - pv[ia + 5] * ray;
        let vy = pv[ia + 1] + pv[ia + 5] * rax - pv[ia + 3] * raz;
        let vz = pv[ia + 2] + pv[ia + 3] * ray - pv[ia + 4] * rax;
        if (b === BALL_ID) {
          vx -= pv[BALL_ID * 6];
          vy -= pv[BALL_ID * 6 + 1];
        } else if (b >= 0) {
          const ib = b * 6;
          const rbx = cF[o + RBX], rby = cF[o + RBY], rbz = cF[o + RBZ];
          vx -= pv[ib] + pv[ib + 4] * rbz - pv[ib + 5] * rby;
          vy -= pv[ib + 1] + pv[ib + 5] * rbx - pv[ib + 3] * rbz;
          vz -= pv[ib + 2] + pv[ib + 3] * rby - pv[ib + 4] * rbx;
        }
        const vn = vx * nx + vy * ny + vz * nz;
        let j = jp[c] + (k * pen - vn) * cF[o + MN];
        if (j < 0) j = 0;
        const dj = j - jp[c];
        jp[c] = j;
        if (dj === 0) continue;
        const jx = dj * nx, jy = dj * ny, jz = dj * nz;
        const pa = pins[a];
        pv[ia] += jx * invMp;
        pv[ia + 1] += jy * invMp;
        pv[ia + 2] += jz * invMp;
        invI(pa, ray * jz - raz * jy, raz * jx - rax * jz, rax * jy - ray * jx);
        pv[ia + 3] += rvx;
        pv[ia + 4] += rvy;
        pv[ia + 5] += rvz;
        if (b === BALL_ID) {
          pv[BALL_ID * 6] -= jx * ballInv;
          pv[BALL_ID * 6 + 1] -= jy * ballInv;
        } else if (b >= 0) {
          const ib = b * 6;
          const pb = pins[b];
          const rbx = cF[o + RBX], rby = cF[o + RBY], rbz = cF[o + RBZ];
          pv[ib] -= jx * invMp;
          pv[ib + 1] -= jy * invMp;
          pv[ib + 2] -= jz * invMp;
          invI(pb, -(rby * jz - rbz * jy), -(rbz * jx - rbx * jz), -(rbx * jy - rby * jx));
          pv[ib + 3] += rvx;
          pv[ib + 4] += rvy;
          pv[ib + 5] += rvz;
        }
      }
    }
  }

  function integratePins(h) {
    const pins = sim.pins;
    for (let i = 0; i < pins.length; i++) {
      const p = pins[i];
      if (p.st === PIN.GONE || p.zz) continue;
      const o = i * 6;
      if (p.gnd) {
        let f = 1 - P.rollDamp * h;
        if (f < 0) f = 0;
        p.wx *= f;
        p.wy *= f;
        p.wz *= f;
        let g = 1 - P.floorDamp * h;
        if (g < 0) g = 0;
        p.vx *= g;
        p.vy *= g;
      }
      p.cx += (p.vx + pv[o]) * h;
      p.cy += (p.vy + pv[o + 1]) * h;
      p.cz += (p.vz + pv[o + 2]) * h;
      const wx = p.wx + pv[o + 3];
      const wy = p.wy + pv[o + 4];
      const wz = p.wz + pv[o + 5];
      // Angular momentum before the turn, about the old axis.
      const a0x = p.ax, a0y = p.ay, a0z = p.az;
      const d0 = (a0x * p.wx + a0y * p.wy + a0z * p.wz) * (Ia - It);
      const Lx = It * p.wx + d0 * a0x;
      const Ly = It * p.wy + d0 * a0y;
      const Lz = It * p.wz + d0 * a0z;
      const hw = 0.5 * h;
      const qw = p.qw, qx = p.qx, qy = p.qy, qz = p.qz;
      const nw = qw + hw * (-wx * qx - wy * qy - wz * qz);
      const nx = qx + hw * (wx * qw + wy * qz - wz * qy);
      const ny = qy + hw * (wy * qw + wz * qx - wx * qz);
      const nz = qz + hw * (wz * qw + wx * qy - wy * qx);
      const inv = 1 / Math.sqrt(nw * nw + nx * nx + ny * ny + nz * nz);
      p.qw = nw * inv;
      p.qx = nx * inv;
      p.qy = ny * inv;
      p.qz = nz * inv;
      syncView(p);
      // The same angular momentum about the new axis: free tumbling keeps it, not the turn rate.
      invI(p, Lx, Ly, Lz);
      p.wx = rvx;
      p.wy = rvy;
      p.wz = rvz;
    }
  }

  /** States, the pit, sleeping, after the pins have moved. */
  function afterPins(h) {
    const geo = sim.geo;
    const pins = sim.pins;
    const sv = P.wakeV * IN;
    for (let i = 0; i < pins.length; i++) {
      const p = pins[i];
      if (p.st === PIN.GONE || p.zz) continue;
      if (p.off > 0) {
        p.off += h;
        if (p.off >= DROP_S) {
          p.st = PIN.GONE;
          p.off = 0;
          stillPin(p);
        }
        continue;
      }
      if (p.cy < geo.deckY0 || p.cy > geo.L) {
        if (p.st === PIN.UP) {
          p.st = PIN.DOWN;
          p.fl = 1;
          events.push({ type: 'fall', pin: p.id });
        }
        p.off = h;
        events.push({ type: 'off', pin: p.id });
        continue;
      }
      if (p.st === PIN.UP && (p.az < COS_UP || !onDeck(p))) {
        p.st = PIN.DOWN;
        if (!p.fl) {
          p.fl = 1;
          events.push({ type: 'fall', pin: p.id });
        }
      }
      if (speedOf(p) < sv) {
        p.sl += h;
        if (p.sl >= P.sleepS) {
          p.vx = 0;
          p.vy = 0;
          p.vz = 0;
          p.wx = 0;
          p.wy = 0;
          p.wz = 0;
          p.zz = 1;
        }
      } else p.sl = 0;
    }
  }

  function raiseEvents() {
    const S = sim.geo.s;
    const pins = sim.pins;
    for (let i = 0; i < 10; i++) {
      if (evHit[i] > EV_HIT * S) events.push({ type: 'hit', pin: pins[i].id, speed: evHit[i] });
    }
    for (let i = 0; i < 10; i++) {
      for (let j = i + 1; j < 10; j++) {
        const v = evClack[i * 10 + j];
        if (v > EV_CLACK * S) events.push({ type: 'clack', a: pins[i].id, b: pins[j].id, speed: v });
      }
    }
    for (let i = 0; i < 10; i++) {
      if (evWall[i] > EV_WALL * S) events.push({ type: 'wall', who: 'pin', id: pins[i].id, speed: evWall[i] });
    }
  }

  return sim;
}
