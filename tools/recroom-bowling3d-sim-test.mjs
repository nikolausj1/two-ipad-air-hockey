// Headless test for the 3D bowling sim (sim3d.js): rest, determinism, the ball's path against the
// classic sim's, pin action that scores like bowling, energy, no passing through, settling, timing.
// Run: node tools/recroom-bowling3d-sim-test.mjs          (all checks, exit 1 on a failure)
//      node tools/recroom-bowling3d-sim-test.mjs --quick  (smaller sweeps)
import { readFileSync } from 'node:fs';
import { TUNING, sanitizeTuning, bowlingGeometry, bowlingGeometry3d, LANE3D, BALLS } from '../public/recroom/games/bowling/tuning.js';
import * as S3 from '../public/recroom/games/bowling/sim3d.js';
import * as S2 from '../public/recroom/games/bowling/sim.js';
import { PIN_PROFILE, PIN_HEIGHT_PER_LANE_W, pinMassProps } from '../public/recroom/games/bowling/pinshape.js';
import { chooseShot, LEVELS } from '../public/recroom/games/bowling/bot.js';
import { createThrow } from '../public/recroom/games/bowling/throw.js';

const { createSim, DT, DROP_S, SETTLE_MAX_S, PIN, BALL } = S3;
const QUICK = process.argv.includes('--quick');
const tune = sanitizeTuning(TUNING);
const CFGS = [
  { W: 820, H: 1180, G: 0 },
  { W: 820, H: 1180, G: 83 },
];

let failures = 0;
let checks = 0;
function check(cond, msg) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}

function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Run a sim until it rests (or maxS). Optional per-step `watch(sim)`. */
function run(sim, maxS = 20, watch = null) {
  const out = { steps: 0, restAt: -1, ev: {}, order: [] };
  const lim = Math.round(maxS / DT);
  while (sim.moving && out.steps < lim) {
    const evs = sim.step();
    out.steps++;
    for (const e of evs) {
      out.ev[e.type] = (out.ev[e.type] || 0) + 1;
      out.order.push(e.type);
      if (e.type === 'rest') out.restAt = out.steps * DT;
    }
    if (watch) watch(sim, out);
  }
  return out;
}

/** One ball: `aim` is where its line crosses the head pin's row. Returns what fell. */
function roll(cfg, { aim, v, ang = 0, spin = 0, ball = 2, ids = null }, watch = null) {
  const sim = createSim(cfg, tune);
  if (ids) sim.rack(ids);
  const geo = sim.geo;
  const vy = -v * geo.s;
  // `ang` is the angle on the classic lane; the same flick on the long lane has 1/k of the sideways
  // speed and so crosses the head pin's row at the same place.
  const a3 = ang / geo.k;
  const vx = -vy * a3;
  const x0 = aim - a3 * (geo.foulY - geo.headY);
  sim.shoot({ x: x0, y: geo.foulY, vx, vy, spin, ball });
  const before = sim.standing();
  const r = run(sim, 20, watch);
  r.sim = sim;
  r.geo = geo;
  r.after = sim.standing();
  r.fell = before.length - r.after.length;
  r.forced = sim.since >= SETTLE_MAX_S - 1e-9;
  return r;
}

/** Is what is left a split: the head pin down and the standing pins not all neighbours? */
function isSplit(left, geo) {
  if (left.length < 2 || left.indexOf(1) >= 0) return false;
  const spot = (id) => geo.pins[id - 1];
  const seen = new Set([left[0]]);
  const queue = [left[0]];
  while (queue.length) {
    const a = spot(queue.pop());
    for (const id of left) {
      if (seen.has(id)) continue;
      const b = spot(id);
      if (Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2) < geo.sp * 1.05) {
        seen.add(id);
        queue.push(id);
      }
    }
  }
  return seen.size < left.length;
}

// ---- the source ---------------------------------------------------------------
{
  const src = readFileSync(new URL('../public/recroom/games/bowling/sim3d.js', import.meta.url), 'utf8');
  // The step's code: everything after the set-up functions (setSizes may use the profile's tables).
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const banned = code.match(/Math\.(sin|cos|tan|atan2?|asin|acos|pow|exp|log|random|hypot|cbrt|sign|round|floor)\b|Date\b|performance\b|\*\*/g);
  check(!banned, `sim3d.js uses only + - * / and sqrt/ceil/abs/min/max${banned ? ' (found ' + banned.join(', ') + ')' : ''}`);
  check(DT === S2.DT && DROP_S === S2.DROP_S && SETTLE_MAX_S === S2.SETTLE_MAX_S, 'DT, DROP_S, SETTLE_MAX_S are the classic sim\'s');
  check(JSON.stringify(PIN) === JSON.stringify(S2.PIN) && JSON.stringify(BALL) === JSON.stringify(S2.BALL), 'PIN and BALL are the classic sim\'s');
  const mp = pinMassProps();
  check(PIN_PROFILE.length > 10 && PIN_PROFILE[0][0] === 0 && PIN_PROFILE[PIN_PROFILE.length - 1][0] === 1 && Math.abs(PIN_HEIGHT_PER_LANE_W - 15 / 41.5) < 1e-12,
    `pinshape: a profile of ${PIN_PROFILE.length} points from base to top; centre of mass ${(mp.zc * 15).toFixed(2)} in up (a real pin about 5.8)`);
}

// ---- interface ------------------------------------------------------------------
{
  const sim = createSim(CFGS[0], tune);
  const keys = ['geo', 'tick', 'ball', 'pins', 'moving', 'shoot', 'step', 'rack', 'sweep', 'standing', 'clear', 'setConfig', 'getState', 'setState'];
  check(keys.every((k) => k in sim), 'createSim offers the classic interface');
  const p = sim.pins[0];
  check(sim.pins.length === 10 && ['id', 'st', 'x', 'y', 'z', 'qw', 'qx', 'qy', 'qz'].every((k) => typeof p[k] === 'number') && p.z === 0 && p.qw === 1,
    'pins carry { id, st, x, y, z, qw, qx, qy, qz }; a racked pin stands at z 0, unturned');
  const b = sim.shoot({ x: sim.geo.cx, y: sim.geo.foulY, vx: 0, vy: -1500, spin: 0, ball: 4 });
  check(b && ['st', 'x', 'y', 'z', 'r', 'qw', 'qx', 'qy', 'qz', 'vx', 'vy', 'spin'].every((k) => typeof b[k] === 'number') && b.z === b.r && b.st === BALL.LANE,
    'the ball carries { st, x, y, z, r, qw, qx, qy, qz } and sits on the deck');
  check(sim.shoot({ x: 1, y: 1, vx: 0, vy: -1000, spin: 0 }) === null, 'shoot is ignored while a ball exists');
  const geo = bowlingGeometry3d(CFGS[0], tune);
  let okSpots = true;
  for (let i = 0; i < 10; i++) if (sim.pins[i].x !== geo.pins[i].x || sim.pins[i].y !== geo.pins[i].y) okSpots = false;
  check(okSpots, 'pins stand on the classic spots');
}

// ---- a rack left alone ----------------------------------------------------------------
for (const cfg of CFGS) {
  const sim = createSim(cfg, tune);
  const before = JSON.stringify(sim.pins);
  for (let i = 0; i < 10 / DT; i++) sim.step();
  check(JSON.stringify(sim.pins) === before && !sim.moving, `G=${cfg.G}: a rack left alone for 10 s does not move`);
  // The same rack woken up (every pin awake, gravity on, contacts working) must not creep either.
  sim.active = true;
  for (const p of sim.pins) p.zz = 0;
  let worst = 0;
  let tilt = 0;
  const x0 = sim.pins.map((p) => [p.x, p.y]);
  let n = 0;
  while (sim.moving && n < 10 / DT) {
    sim.ball = null;
    sim.step();
    n++;
    for (let i = 0; i < 10; i++) {
      const p = sim.pins[i];
      const d = Math.sqrt((p.x - x0[i][0]) ** 2 + (p.y - x0[i][1]) ** 2 + p.z * p.z);
      if (d > worst) worst = d;
      if (1 - p.qw > tilt) tilt = 1 - p.qw;
    }
  }
  check(worst < 0.15 && tilt < 1e-5 && sim.standing().length === 10, `G=${cfg.G}: the rack woken up stands still: moved at most ${worst.toFixed(4)} px, turned ${tilt.toExponential(1)}, rested after ${(n * DT).toFixed(2)} s`);
}

// ---- the long lane: same place across the lane and the same speed at the pins as the classic lane ----
const FLICKS = [
  ['slow straight', 1000, 0, 0],
  ['medium straight', 1750, 0, 0],
  ['fast straight', 2500, 0, 0],
  ['medium hook left', 1750, 0, -0.6],
  ['medium hook right', 1750, 0, 0.6],
  ['medium angled', 1750, 0.03, 0],
];
/** A ball down a lane with no pins: the time from the foul line to the head pin's row, where it is there across, and its speed. */
function pathAt(mod, cfg, { x = null, v, ang = 0, spin = 0, ball = 2 }) {
  const sim = mod.createSim(cfg, tune);
  sim.rack([]);
  const g = sim.geo;
  const k = g.k || 1;
  const x0 = x === null ? g.cx : x;
  sim.shoot({ x: x0, y: g.foulY, vx: (v * ang) / k, vy: -v * g.s, spin, ball });
  let n = 0;
  while (sim.ball && sim.ball.y > g.headY && n < 40000) {
    sim.step();
    n++;
  }
  const b = sim.ball;
  return b ? { t: n * DT, x: b.x, v: Math.sqrt(b.vx * b.vx + b.vy * b.vy), vy: -b.vy } : null;
}
{
  const rnd = lcg(42);
  const cfg = CFGS[0];
  const g3 = bowlingGeometry3d(cfg, tune);
  const g2 = bowlingGeometry(cfg, tune);
  check(g3.k >= 2.5 && g3.k <= 3.5 && g3.k === LANE3D.k, `the long lane is ${g3.k} times the classic run from the foul line to the head pin (2.5 to 3.5)`);
  let worstX = 0;
  let worstV = 0;
  let n = 0;
  let tMin = Infinity;
  let tMax = 0;
  const rows = [];
  for (const [name, v, ang, spin] of FLICKS) {
    const a = pathAt(S2, cfg, { v, ang, spin });
    const b = pathAt(S3, cfg, { v, ang, spin });
    rows.push([name, a, b]);
  }
  for (let i = 0; i < 60; i++) {
    const g = i % 2 ? g2 : g3;
    const x = g.holdMinX + rnd() * (g.holdMaxX - g.holdMinX);
    const v = 900 + rnd() * 1800;
    const ang = (rnd() * 2 - 1) * 0.05;
    const spin = rnd() < 0.3 ? 0 : (rnd() * 2 - 1) * 0.8;
    const ball = Math.floor(rnd() * 6);
    const a = pathAt(S2, cfg, { x, v, ang, spin, ball });
    const b = pathAt(S3, cfg, { x, v, ang, spin, ball });
    if (!a || !b) continue;
    n++;
    worstX = Math.max(worstX, Math.abs(a.x - b.x));
    worstV = Math.max(worstV, Math.abs(a.vy - b.vy) / a.vy);
  }
  check(n > 50 && worstX < 4 && worstV < 0.01,
    `the same throw crosses the head pin's row at the same place and speed on both lanes in ${n} throws (worst: ${worstX.toFixed(2)} px across, ${(100 * worstV).toFixed(2)}% in forward speed)`);
  console.log('\nFlick                 classic: s    across    px/s    3D lane: s   across    px/s');
  for (const [name, a, b] of rows) {
    console.log(`${name.padEnd(20)} ${a.t.toFixed(2).padStart(9)} ${(a.x - g2.cx).toFixed(1).padStart(9)} ${a.v.toFixed(0).padStart(7)} ${b.t.toFixed(2).padStart(12)} ${(b.x - g3.cx).toFixed(1).padStart(9)} ${b.v.toFixed(0).padStart(7)}`);
    tMin = Math.min(tMin, b.t);
    tMax = Math.max(tMax, b.t);
  }
  console.log('');
  const med = rows[1][2];
  check(med.t >= 2.0 && med.t <= 2.8, `a medium flick takes ${med.t.toFixed(2)} s from the foul line to the head pin (2.0 to 2.8; a real ball about 2.3)`);
  const hk = rows[3][2];
  check(Math.abs(hk.x - g3.cx) > 20 * g3.s, `a hooked ball still hooks on the long lane (${(hk.x - g3.cx).toFixed(1)} px across)`);
}

// ---- the finger on the long lane: same hook, same place across the lane --------------------------
{
  // The same swipe on the glass, once on the classic lane and once as the 3D camera sees it (the
  // lane px across are `jx` per glass px and along `jy`), with play.js's factors: flickSide
  // (jy / jx) / k and spinSide jy / jx. The hook must be the same and the sideways speed 1/k.
  const g3 = bowlingGeometry3d(CFGS[0], tune);
  const g2 = bowlingGeometry(CFGS[0], tune);
  const jx = 0.9;
  const jy = 2.1;
  /** A swipe from the back of the approach to the foul line, `stepY` lane px a frame, the last five frames curling `curl` lane px a frame sideways. */
  const swipe = (geo, tu, stepY, curl) => {
    let shot = null;
    const th = createThrow({ geo, tuning: tu, onShot: (sh) => { shot = sh; } });
    let x = geo.cx;
    let y = geo.holdMaxY;
    th.down(x, y, 0);
    const need = Math.ceil((y - geo.foulY) / stepY);
    for (let i = 1; i <= need + 2 && !shot; i++) {
      y -= stepY;
      x += i > need - 5 ? curl : 0;
      th.move(x, y, i * 16);
    }
    return shot;
  };
  const spins = [];
  let worstSpin = 0;
  let ratio = 0;
  let n = 0;
  for (const curl of [-14, -6, 0, 6, 14]) {
    const tu2 = { ...tune, flickGain: 1, maxSpeed: 1e9, minShotSpeed: 10 };
    const a = swipe(g2, tu2, 20, curl);
    // 3D: the glass px are mapped to lane px (across jx, along jy) and the factors applied
    const tu3 = { ...tune, flickGain: 1 / jy, flickSide: (jy / jx) / g3.k, spinSide: jy / jx, maxSpeed: 1e9, minShotSpeed: 10 };
    const b = swipe(g3, tu3, 20 * jy, curl * jx);
    if (!a || !b) continue;
    n++;
    spins.push(a.spin.toFixed(2));
    worstSpin = Math.max(worstSpin, Math.abs(a.spin - b.spin));
    if (Math.abs(a.vx) > 5) ratio = Math.max(ratio, Math.abs(b.vx / a.vx - 1 / g3.k));
  }
  check(n === 5 && worstSpin < 1e-6 && ratio < 1e-6 && Math.abs(Number(spins[0])) > 0.3 && Math.abs(Number(spins[4])) > 0.3, `(spins ${spins.join(' ')}) the same swipe on the glass curls the ball the same on both lanes (spin differs ${worstSpin.toExponential(1)}) and sends it 1/k as fast sideways (error ${ratio.toExponential(1)})`);
}

// ---- a gutter ball -------------------------------------------------------------------
for (const cfg of CFGS) {
  for (const [side, vyG] of [[-1, 1500], [1, 1500], [-1, 650], [1, 650]]) {
    const geo = bowlingGeometry3d(cfg, tune);
    const sim = createSim(cfg, tune);
    sim.shoot({ x: geo.cx + side * (geo.lw / 2 - geo.r), y: geo.foulY, vx: side * 90 / geo.k, vy: -vyG, spin: 0 });
    let inGutter = false;
    let lowZ = Infinity;
    const r = run(sim, 20, (s) => {
      if (s.ball && s.ball.st === BALL.GUTTER) {
        inGutter = true;
        lowZ = Math.min(lowZ, s.ball.z);
      }
    });
    const o = r.order;
    check(inGutter && lowZ < geo.r && sim.standing().length === 10 && o.indexOf('gutter') >= 0 && o.indexOf('pit') > o.indexOf('gutter') && o.indexOf('gone') > o.indexOf('pit') && o.indexOf('rest') > o.indexOf('gone'),
      `G=${cfg.G}: a ${side < 0 ? 'left' : 'right'} gutter ball at ${vyG} px/s runs the whole long channel into the pit, leaves ten standing, and raises gutter, pit, gone, rest`);
  }
}

// ---- determinism: twin sims, and setState mid-flight -------------------------------------
{
  const cfg = CFGS[1];
  const geo = bowlingGeometry3d(cfg, tune);
  const shots = [
    { x: geo.cx - 30, y: geo.foulY, vx: 20, vy: -1900, spin: 0.3, ball: 4 },
    { x: geo.cx + 5, y: geo.foulY, vx: 0, vy: -2400, spin: 0, ball: 0 },
    { x: geo.cx - 80, y: geo.foulY, vx: 30, vy: -1400, spin: 0.8, ball: 2 },
  ];
  let same = true;
  let resumed = true;
  let jsonSafe = true;
  let checked = 0;
  for (const shot of shots) {
    const a = createSim(cfg, tune);
    const b = createSim(cfg, tune);
    a.shoot(shot);
    b.shoot(shot);
    let c = null;
    let n = 0;
    while ((a.moving || b.moving) && n < 3000) {
      const ea = a.step().map((e) => JSON.stringify(e)).join();
      const eb = b.step().map((e) => JSON.stringify(e)).join();
      n++;
      const sa = JSON.stringify(a.getState());
      if (sa !== JSON.stringify(b.getState()) || ea !== eb) same = false;
      checked++;
      if (n === 330) {
        // Through the wire and back: a third sim takes the state mid-flight.
        c = createSim(cfg, tune);
        const st = JSON.parse(sa);
        c.setState(st);
        if (JSON.stringify(c.getState()) !== sa) jsonSafe = false;
      } else if (c) {
        c.step();
        if (JSON.stringify(c.getState()) !== sa) resumed = false;
      }
    }
  }
  check(same, `two sims given the same throws stay bit-identical in getState and events (${checked} steps compared)`);
  check(jsonSafe, 'getState survives JSON and setState gives the same state back');
  check(resumed, 'a sim given the state mid-flight goes on exactly as the original');
}

// ---- pin action -------------------------------------------------------------------------
function windows(geo) {
  const R = geo.r + geo.pr;
  return { R, pocket: [0.25 * R, 0.65 * R], nose: 0.1 * R, edge: [geo.sp + 0.8 * R, geo.lw / 2 - 0.3 * geo.r - 6 * geo.s] };
}
function sample(kind, cfg, rnd) {
  const geo = bowlingGeometry3d(cfg, tune);
  const w = windows(geo);
  const side = rnd() < 0.5 ? -1 : 1;
  const v = 1000 + rnd() * 1400;
  const ang = (rnd() * 2 - 1) * 0.04;
  const ball = [0, 2, 4][Math.floor(rnd() * 3)];
  let aim;
  if (kind === 'pocket') aim = geo.cx + side * (w.pocket[0] + rnd() * (w.pocket[1] - w.pocket[0]));
  else if (kind === 'nose') aim = geo.cx + (rnd() * 2 - 1) * w.nose;
  else aim = geo.cx + side * (w.edge[0] + rnd() * (w.edge[1] - w.edge[0]));
  return { aim, v, ang: kind === 'thin' ? side * Math.abs(ang) * 0.4 : ang, ball };
}

/** Checks made on every step of a roll: nothing through the deck, a wall or another pin. */
function makeWatch(stats) {
  return (sim) => {
    const geo = sim.geo;
    const IN = geo.lw / 41.5;
    const ph = geo.ph3;
    for (const p of sim.pins) {
      if (p.st === PIN.GONE) continue;
      if (!Number.isFinite(p.x + p.y + p.z + p.qw + p.qx + p.qy + p.qz)) stats.bad = 'pin ' + p.id + ' not finite';
      // The base centre and the head, against the kickbacks and the floor.
      const hx = p.x + p.lx * ph;
      if (Math.min(p.x, hx) < geo.gx0 - 0.5 * IN || Math.max(p.x, hx) > geo.gx1 + 0.5 * IN) stats.wall++;
      const hz = p.z + (1 - 2 * (p.qx * p.qx + p.qy * p.qy)) * ph;
      const over = (x, y) => x > geo.x0 + IN && x < geo.x1 - IN && y > geo.deckY0 + IN;
      if ((over(p.x, p.y) && p.z < -0.3 * IN) || (over(hx, p.y + p.ly * ph) && hz < -0.3 * IN)) {
        stats.deck++;
        if (!stats.deckWhat) stats.deckWhat = `pin ${p.id} base (${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(2)}) head z ${hz.toFixed(2)} at step ${sim.tick}`;
      }
    }
    if (sim.tick % 3 === 0) stats.overlap = Math.max(stats.overlap, deepestPinOverlap(sim) / IN);
    const b = sim.ball;
    if (b && !Number.isFinite(b.x + b.y + b.z)) stats.bad = 'ball not finite';
  };
}
/** The deepest overlap of two pins' axes, measured as the closest approach of their axis segments less their belly radii. */
function deepestPinOverlap(sim) {
  const ph = sim.geo.ph3;
  const pins = sim.pins.filter((p) => p.st !== PIN.GONE);
  let worst = 0;
  // Sample each axis at 11 points and compare with the profile's radius at those heights: a coarse,
  // independent check (it does not use the sim's own collider).
  const prof = (u) => {
    for (let i = 1; i < PIN_PROFILE.length; i++) {
      if (u <= PIN_PROFILE[i][0]) {
        const a = PIN_PROFILE[i - 1];
        const c = PIN_PROFILE[i];
        return (a[1] + (c[1] - a[1]) * ((u - a[0]) / (c[0] - a[0]))) * ph;
      }
    }
    return 0;
  };
  for (let i = 0; i < pins.length; i++) {
    for (let j = i + 1; j < pins.length; j++) {
      const a = pins[i];
      const c = pins[j];
      if ((a.x - c.x) ** 2 + (a.y - c.y) ** 2 + (a.z - c.z) ** 2 > (1.2 * ph) ** 2) continue;
      for (let s = 1; s < 12; s++) {
        const ua = s / 12;
        const ax = a.x + a.lx * ph * ua;
        const ay = a.y + a.ly * ph * ua;
        const az = a.z + (1 - 2 * (a.qx * a.qx + a.qy * a.qy)) * ph * ua;
        for (let t = 1; t < 12; t++) {
          const uc = t / 12;
          const cx = c.x + c.lx * ph * uc;
          const cy = c.y + c.ly * ph * uc;
          const cz = c.z + (1 - 2 * (c.qx * c.qx + c.qy * c.qy)) * ph * uc;
          const d = Math.sqrt((ax - cx) ** 2 + (ay - cy) ** 2 + (az - cz) ** 2);
          const o = 0.8 * (prof(ua) + prof(uc)) - d; // 0.8: the sphere chain sits inside the outline
          if (o > worst) worst = o;
        }
      }
    }
  }
  return worst;
}

const N = QUICK ? { pocket: 60, nose: 30, thin: 30 } : { pocket: 160, nose: 70, thin: 70 };
const sweep = {};
const allCounts = new Set();
const stats = { bad: null, wall: 0, deck: 0, overlap: 0 };
let watched = 0;
let forced = 0;
let rolls = 0;
let worstRest = 0;
let restSum = 0;
for (const cfg of CFGS) {
  for (const kind of ['pocket', 'nose', 'thin']) {
    const rnd = lcg(1234 + cfg.G + kind.length);
    const hist = new Array(11).fill(0);
    const leaves = {};
    let strikes = 0;
    let splits = 0;
    let sum = 0;
    for (let i = 0; i < N[kind]; i++) {
      const shot = sample(kind, cfg, rnd);
      // Every sixth roll is watched step by step (it is slow).
      const w = i % 6 === 0 ? makeWatch(stats) : null;
      if (w) watched++;
      const r = roll(cfg, shot, w);
      rolls++;
      if (r.forced) forced++;
      const rest = r.restAt - (r.ev.gone ? 0 : 0);
      if (rest > worstRest) worstRest = rest;
      restSum += rest;
      hist[r.fell]++;
      sum += r.fell;
      allCounts.add(r.fell);
      if (r.fell === 10) strikes++;
      if (isSplit(r.after, r.geo)) splits++;
      const key = r.after.join('-') || 'strike';
      leaves[key] = (leaves[key] || 0) + 1;
    }
    sweep[cfg.G + kind] = { hist, strikes, splits, mean: sum / N[kind], n: N[kind], leaves };
  }
}
console.log('\nPinfall (3D sim), both lane shapes together:');
for (const kind of ['pocket', 'nose', 'thin']) {
  const a = sweep[0 + kind];
  const b = sweep[83 + kind];
  const h = a.hist.map((c, k) => c + b.hist[k]);
  const n = a.n + b.n;
  const st = a.strikes + b.strikes;
  const sp = a.splits + b.splits;
  const mean = (a.mean * a.n + b.mean * b.n) / n;
  const leaves = {};
  for (const r of [a, b]) for (const [k, v] of Object.entries(r.leaves)) leaves[k] = (leaves[k] || 0) + v;
  console.log(`${kind.padEnd(7)} n ${n}  mean ${mean.toFixed(2)}  strikes ${(100 * st / n).toFixed(0)}%  splits ${sp}`);
  console.log('        pins:  ' + [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((k) => String(k).padStart(4)).join(''));
  console.log('        count: ' + h.map((c) => String(c).padStart(4)).join(''));
  console.log('        most left: ' + Object.entries(leaves).sort((x, y) => y[1] - x[1]).slice(0, 8).map(([k, v]) => `${k} ${v}`).join(', '));
}
console.log('');
{
  const both = (kind) => [sweep[0 + kind], sweep[83 + kind]];
  const mean = (a) => a.reduce((s, r) => s + r.mean * r.n, 0) / a.reduce((s, r) => s + r.n, 0);
  const rate = (a) => a.reduce((s, r) => s + r.strikes, 0) / a.reduce((s, r) => s + r.n, 0);
  const pk = both('pocket');
  const ns = both('nose');
  const th = both('thin');
  check(mean(pk) >= 8.3, `pocket hits: mean pinfall ${mean(pk).toFixed(2)} >= 8.3`);
  check(rate(pk) >= 0.25 && rate(pk) <= 0.66, `pocket hits: strikes ${(100 * rate(pk)).toFixed(0)}% within 25..66%`);
  check(rate(ns) < rate(pk) && ns.reduce((s, r) => s + r.splits, 0) >= 0.2 * ns.reduce((s, r) => s + r.n, 0),
    `dead-centre hits strike less (${(100 * rate(ns)).toFixed(0)}%) and leave splits often (${ns.reduce((s, r) => s + r.splits, 0)} of ${ns.reduce((s, r) => s + r.n, 0)})`);
  const corner = (r) => (r.leaves['10'] || 0) + (r.leaves['7'] || 0);
  check(pk.reduce((s, r) => s + corner(r), 0) >= 0.08 * pk.reduce((s, r) => s + r.n, 0), `pocket hits leave a lone corner pin (7 or 10) sometimes (${pk.reduce((s, r) => s + corner(r), 0)})`);
  check(mean(th) >= 1 && mean(th) <= 4, `thin hits: mean pinfall ${mean(th).toFixed(2)} within 1..4`);
  check(allCounts.size >= 7, `at least seven different pin counts occur (${[...allCounts].sort((a, b) => a - b).join(' ')})`);
  check(!stats.bad, `no NaN in any roll${stats.bad ? ' (' + stats.bad + ')' : ''}`);
  check(stats.wall === 0 && stats.deck === 0 && stats.overlap < 0.35,
    `in ${watched} rolls watched every step: no pin through a kickback (${stats.wall}) or the deck (${stats.deck}${stats.deckWhat ? ': ' + stats.deckWhat : ''}); deepest pin into pin ${stats.overlap.toFixed(2)} in (< 0.35)`);
  check(forced <= 0.04 * rolls && worstRest < SETTLE_MAX_S + 3 + 4, // the roll itself (up to 4 s for a slow ball) comes first; the limit counts from the ball's going
    `every roll rests: mean ${(restSum / rolls).toFixed(2)} s from the throw, worst ${worstRest.toFixed(2)} s, ${forced} of ${rolls} stopped by SETTLE_MAX_S (<= 4%)`);
}

// ---- the balls: heavier carries more --------------------------------------------------
{
  const cfg = CFGS[0];
  const geo = bowlingGeometry3d(cfg, tune);
  const w = windows(geo);
  const res = {};
  for (const lb of [8, 12, 16]) {
    const ball = BALLS.findIndex((b) => b.lb === lb);
    const rnd = lcg(777);
    let st = 0;
    let sum = 0;
    const n = QUICK ? 40 : 90;
    for (let i = 0; i < n; i++) {
      const side = rnd() < 0.5 ? -1 : 1;
      const aim = geo.cx + side * (w.pocket[0] + rnd() * (w.pocket[1] - w.pocket[0]));
      const r = roll(cfg, { aim, v: 1500 + rnd() * 700, ang: (rnd() * 2 - 1) * 0.03, ball });
      if (r.fell === 10) st++;
      sum += r.fell;
    }
    res[lb] = { st: st / n, mean: sum / n };
  }
  console.log(`Balls on pocket hits: 8 lb ${(100 * res[8].st).toFixed(0)}% strikes (${res[8].mean.toFixed(2)}), 12 lb ${(100 * res[12].st).toFixed(0)}% (${res[12].mean.toFixed(2)}), 16 lb ${(100 * res[16].st).toFixed(0)}% (${res[16].mean.toFixed(2)})`);
  check(res[16].mean >= res[12].mean && res[12].mean >= res[8].mean - 0.05 && res[16].st > res[8].st, 'a heavier ball carries more pins');
}

// ---- energy never grows on its own -------------------------------------------------------
{
  const cfg = CFGS[0];
  const geo = bowlingGeometry3d(cfg, tune);
  const IN = geo.lw / 41.5;
  const g = 386.09 * IN;
  const mp = pinMassProps();
  const ph = geo.lw * PIN_HEIGHT_PER_LANE_W;
  const Ia = mp.ia * 1.53 * ph * ph;
  const It = mp.it * 1.53 * ph * ph;
  const energy = (sim) => {
    let e = 0;
    for (const p of sim.pins) {
      if (p.st === PIN.GONE) continue;
      const v2 = p.vx * p.vx + p.vy * p.vy + p.vz * p.vz;
      const ax = 2 * (p.qx * p.qz + p.qw * p.qy);
      const ay = 2 * (p.qy * p.qz - p.qw * p.qx);
      const az = 1 - 2 * (p.qx * p.qx + p.qy * p.qy);
      const wa = p.wx * ax + p.wy * ay + p.wz * az;
      const w2 = p.wx * p.wx + p.wy * p.wy + p.wz * p.wz;
      e += 0.5 * 1.53 * v2 + 0.5 * (It * (w2 - wa * wa) + Ia * wa * wa) + 1.53 * g * p.cz;
    }
    return e;
  };
  // Energy in pin-inches: the work of lifting one pin one inch.
  const unit = 1.53 * g * IN;
  let worstStep = 0;
  let worstNet = 0;
  let kick = 0;
  const rnd = lcg(5);
  for (let k = 0; k < (QUICK ? 8 : 24); k++) {
    const sim = createSim(cfg, tune);
    sim.shoot({ x: geo.cx + (rnd() * 2 - 1) * 40, y: geo.foulY, vx: 0, vy: -(1400 + rnd() * 1000), spin: 0, ball: 2 });
    while (sim.ball) sim.step();
    const live = () => sim.pins.filter((p) => p.st !== PIN.GONE).map((p) => p.id).join();
    let prev = energy(sim);
    let gains = 0;
    let n = 0;
    while (sim.moving && n++ < 1000) {
      const set = live();
      sim.step();
      const e = energy(sim);
      // A pin gone this step leaves the sum: compare like with like.
      if (set === live() && e > prev) {
        worstStep = Math.max(worstStep, (e - prev) / unit);
        gains += (e - prev) / unit;
      }
      prev = e;
    }
    worstNet = Math.max(worstNet, gains);
    kick++;
  }
  check(worstStep < 0.25 && worstNet < 2,
    `with the ball gone, the pins' energy never rises much on its own: worst step +${worstStep.toFixed(3)} pin-inches, worst sum of rises in a settle ${worstNet.toFixed(2)} (a pin lifted one inch is 1; ${kick} rolls)`);
}

// ---- second balls: spares ----------------------------------------------------------------
for (const cfg of CFGS) {
  const geo = bowlingGeometry3d(cfg, tune);
  const leaves = [[7], [10], [2, 4, 5, 8], [4, 6, 7, 10], [3, 6, 9, 10], [1, 2, 4, 7]];
  const lines = [];
  let ok = true;
  let untouched = true;
  for (const ids of leaves) {
    const spots = ids.map((id) => geo.pins[id - 1]);
    const near = spots.reduce((a, b) => (b.y > a.y ? b : a));
    const r = roll(cfg, { aim: near.x, v: 1700, ids });
    if (r.after.some((id) => ids.indexOf(id) < 0)) ok = false;
    // A pin that nothing touched is where it was.
    for (const id of r.after) {
      const p = r.sim.pins[id - 1];
      if (Math.abs(p.x - geo.pins[id - 1].x) > 1e-9 && p.qw === 1 && p.zz) untouched = false;
    }
    if (r.forced) ok = false;
    lines.push(`${ids.join('-')}: ${r.fell} down`);
  }
  check(ok && untouched, `G=${cfg.G}: spares behave (${lines.join('; ')})`);
  // A ball over the back row drives a pin into the pit: off, then gone within DROP_S.
  const sim = createSim(cfg, tune);
  sim.rack([8]);
  sim.shoot({ x: geo.pins[7].x, y: geo.foulY, vx: 0, vy: -1500 * geo.s, spin: 0 });
  let longest = 0;
  const r = run(sim, 20, (s) => {
    longest = Math.max(longest, s.pins[7].off);
  });
  check(r.order.indexOf('off') >= 0 && longest <= DROP_S + 1e-9 && sim.pins[7].st === PIN.GONE && sim.standing().length === 0,
    `G=${cfg.G}: a pin knocked over the back edge falls into the pit and is GONE within ${DROP_S} s`);
  // sweep: down pins gone, standing ones upright on their bases.
  const s2 = createSim(cfg, tune);
  s2.shoot({ x: geo.cx + 70, y: geo.foulY, vx: 0, vy: -1600, spin: 0, ball: 2 });
  run(s2);
  const up = s2.standing();
  s2.sweep();
  check(s2.pins.every((p) => (up.indexOf(p.id) >= 0 ? p.st === PIN.UP && p.qw === 1 && p.z === 0 : p.st === PIN.GONE)) && !s2.moving,
    `G=${cfg.G}: sweep leaves the ${up.length} standing pins upright and still, the rest GONE`);
}

// ---- the computer's throws (realistic flicks): first balls per level --------------------
{
  const cfg = CFGS[0];
  for (const level of LEVELS) {
    const rnd = lcg(31 + level.length);
    let st = 0;
    let sum = 0;
    let g = 0;
    const n = QUICK ? 30 : 80;
    for (let i = 0; i < n; i++) {
      const sim = createSim(cfg, tune);
      const standing = sim.pins.map((p) => ({ id: p.id, x: p.x, y: p.y }));
      const s = chooseShot({ geo: sim.geo, tuning: tune, standing, level, random: rnd, lane: '3d' });
      sim.shoot(s);
      const r = run(sim);
      const fell = 10 - sim.standing().length;
      if (fell === 10) st++;
      if (r.ev.gutter) g++;
      sum += fell;
    }
    console.log(`Computer, ${level.padEnd(6)} first balls: mean ${(sum / n).toFixed(2)}, strikes ${(100 * st / n).toFixed(0)}%, gutters ${g}`);
  }
}

// ---- timing -------------------------------------------------------------------------------
{
  const cfg = CFGS[0];
  let best = Infinity;
  let bestSteps = 0;
  for (let rep = 0; rep < 4; rep++) {
    const sim = createSim(cfg, tune);
    const geo = sim.geo;
    sim.shoot({ x: geo.cx - 25, y: geo.foulY, vx: 0, vy: -2400, spin: 0, ball: 4 });
    // Run to the first contact untimed, then time the rack flying.
    while (sim.ball && sim.ball.y > geo.headY + geo.r + geo.pr + 10) sim.step();
    const t0 = process.hrtime.bigint();
    let n = 0;
    while (sim.moving && n < 3 / DT) {
      sim.step();
      n++;
    }
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    if (ms / n < best) {
      best = ms / n;
      bestSteps = n;
    }
  }
  check(best < 0.5, `a whole rack flying steps in ${best.toFixed(3)} ms a step on average over ${bestSteps} steps (< 0.5 ms here; an iPad runs 120 a second)`);
}

console.log(`\n${checks - failures} of ${checks} checks passed${failures ? `, ${failures} FAILED` : ''}`);
process.exit(failures ? 1 : 0);
