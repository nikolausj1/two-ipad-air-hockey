// Headless test for the bowling sim: geometry, determinism, stability, pin action, hook.
// Run: node tools/recroom-bowling-test.mjs            (all checks, exit 1 on a failure)
//      node tools/recroom-bowling-test.mjs --sweep    (also print the pinfall tables)
import { readFileSync } from 'node:fs';
import { TUNING, sanitizeTuning, bowlingGeometry, BALLS, ballSpec } from '../public/recroom/games/bowling/tuning.js';
import { createSim, DT, DROP_S, SETTLE_MAX_S, PIN, BALL } from '../public/recroom/games/bowling/sim.js';

// ---- the tuned defaults under test ------------------------------------------
// Merged over TUNING through sanitizeTuning. When the lead copies these into
// tuning.js this object can be emptied and every check must still pass.
const TUNED = { pinSlide: 500, downSlide: 450, ballMass: 6.5, pinRest: 0.92, pinPinRest: 0.92 };

const SWEEP = process.argv.includes('--sweep');
const tune = sanitizeTuning({ ...TUNING, ...TUNED });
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
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

// A small deterministic generator for the sweeps (no Math.random anywhere).
function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Roll one ball. The shot is described by where its line crosses the head pin's y (`aimX`), its
 * speed and its angle (sideways speed over forward speed), all at reference scale: `s` scales them.
 * Returns what happened, with the sim.
 */
function roll(cfg, t, { aim, v, ang = 0, spin = 0, ball, ids = null, maxS = 20, watch = false }) {
  const sim = createSim(cfg, t);
  if (ids) sim.rack(ids);
  const geo = sim.geo;
  const vy = -v * geo.s;
  const vx = -vy * ang;
  const x0 = aim - ang * (geo.foulY - geo.headY);
  sim.shoot({ x: x0, y: geo.foulY, vx, vy, spin, ball });
  const before = sim.standing();
  const out = { sim, geo, before, steps: 0, restAt: -1, bad: null, wallOut: false, lean: new Array(11).fill(0), leanMax: new Array(11).fill(0), ev: {}, gutterSide: 0 };
  const lim = Math.round(maxS / DT);
  while (sim.moving && out.steps < lim) {
    const evs = sim.step();
    out.steps++;
    for (let i = 0; i < evs.length; i++) {
      const e = evs[i];
      out.ev[e.type] = (out.ev[e.type] || 0) + 1;
      if (e.type === 'rest') out.restAt = out.steps * DT;
      if (e.type === 'gutter') out.gutterSide = e.side;
    }
    if (watch || out.steps % 4 === 0) {
      for (let i = 0; i < sim.pins.length; i++) {
        const p = sim.pins[i];
        if (!Number.isFinite(p.x + p.y + p.lx + p.ly + p.vx + p.vy + p.w)) out.bad = 'pin ' + p.id + ' not finite';
        if (p.st !== PIN.GONE && p.off === 0 && (p.x < geo.gx0 - 1e-6 || p.x > geo.gx1 + 1e-6)) out.wallOut = true;
        if (p.st === PIN.UP) {
          const l = Math.sqrt(p.lx * p.lx + p.ly * p.ly);
          if (l > 0.02) out.lean[p.id] += DT * 4;
          if (l > out.leanMax[p.id]) out.leanMax[p.id] = l;
        }
      }
      const b = sim.ball;
      if (b && !Number.isFinite(b.x + b.y + b.vx + b.vy)) out.bad = 'ball not finite';
    }
  }
  out.after = sim.standing();
  out.fell = out.before.length - out.after.length;
  return out;
}

const ROWS = [[1], [2, 3], [4, 5, 6], [7, 8, 9, 10]];
/** Is what is left a split: the head pin down and the standing pins not all neighbours of one another? */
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
      const d = Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
      if (d < geo.sp * 1.05) {
        seen.add(id);
        queue.push(id);
      }
    }
  }
  return seen.size < left.length;
}

// ---- sweeps -----------------------------------------------------------------
// Reference-scale windows. R is what the ball line must be within of a pin's centre to touch it.
function windows(geo) {
  const R = geo.r + geo.pr;
  // Thin: down the edge of the lane, from the flank of pin 6 / 4 out to the corner pin (10 / 7).
  return { R, pocket: [0.25 * R, 0.65 * R], nose: 0.1 * R, edge: [geo.sp + 0.8 * R, geo.lw / 2 - 0.3 * geo.r - 6 * geo.s] };
}

function sample(kind, cfg, t, rnd) {
  const geo = bowlingGeometry(cfg, t);
  const w = windows(geo);
  const side = rnd() < 0.5 ? -1 : 1;
  const v = 1000 + rnd() * 1400; // reference px/s, 1000..2400
  const ang = (rnd() * 2 - 1) * 0.04;
  let aim;
  if (kind === 'pocket') aim = geo.cx + side * (w.pocket[0] + rnd() * (w.pocket[1] - w.pocket[0]));
  else if (kind === 'nose') aim = geo.cx + (rnd() * 2 - 1) * w.nose;
  else aim = geo.cx + side * (w.edge[0] + rnd() * (w.edge[1] - w.edge[0]));
  // A thin hit starts well in and drifts out only a little (the line must not leave the lane).
  return { aim, v, ang: kind === 'thin' ? side * Math.abs(ang) * 0.4 : ang };
}

const ALL_COUNTS = new Set();
const sweepResults = {};
function runSweep(kind, cfg, t, n, seed) {
  const rnd = lcg(seed);
  const hist = new Array(11).fill(0);
  let strikes = 0;
  let splits = 0;
  let sum = 0;
  let worstRest = 0;
  let bad = null;
  let wallOut = false;
  let forced = 0;
  let maxFlight = 0;
  for (let i = 0; i < n; i++) {
    const shot = sample(kind, cfg, t, rnd);
    const r = roll(cfg, t, shot);
    hist[r.fell]++;
    sum += r.fell;
    ALL_COUNTS.add(r.fell);
    if (r.fell === 10) strikes++;
    if (isSplit(r.after, r.geo)) splits++;
    if (r.restAt < 0) worstRest = Infinity;
    else if (r.restAt > worstRest) worstRest = r.restAt;
    if (r.bad) bad = r.bad;
    if (r.wallOut) wallOut = true;
    if (r.sim.since >= SETTLE_MAX_S) forced++;
  }
  return { hist, strikes, splits, mean: sum / n, n, worstRest, bad, wallOut, forced, maxFlight };
}

function tableRow(label, r) {
  const h = r.hist.map((c) => String(c).padStart(4)).join('');
  return `${label.padEnd(8)} mean ${r.mean.toFixed(2)}  strikes ${(100 * r.strikes / r.n).toFixed(0)}%  splits ${r.splits}  worst rest ${r.worstRest.toFixed(1)} s${h ? '\n         pins:  ' + [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((k) => String(k).padStart(4)).join('') + '\n         count: ' + h : ''}`;
}

// ---- 1. geometry --------------------------------------------------------------
for (const cfg of CFGS) {
  const g = bowlingGeometry(cfg, tune);
  const tag = `G=${cfg.G}`;
  let inside = true;
  for (const p of g.pins) if (p.x - g.pr < g.x0 || p.x + g.pr > g.x1) inside = false;
  check(inside, `${tag}: all ten pins inside the lane`);
  let front = true;
  for (const p of g.pins) if (p.y - g.pr <= g.deckY0 || p.y > g.headY + 1e-9) front = false;
  check(front && g.pins.length === 10 && g.headY > g.deckY0, `${tag}: the triangle is in front of the back edge of the deck`);
  check(g.gw >= 2 * g.r, `${tag}: the ball fits the gutter (${g.gw.toFixed(1)} >= ${(2 * g.r).toFixed(1)})`);
  let slots = g.rackSlots.length === 6;
  for (const s of g.rackSlots) if (s.x < 0 || s.x > g.W || s.y < g.H + g.G || s.y > g.L) slots = false;
  check(slots, `${tag}: six rack slots inside the bowler's screen`);
}

// ---- 2. determinism ---------------------------------------------------------
{
  const shot = { aim: 410 + 30, v: 1800, ang: 0.01, spin: 0.4 };
  for (const cfg of CFGS) {
    const a = roll(cfg, tune, shot);
    const b = roll(cfg, tune, shot);
    check(JSON.stringify(a.sim.getState()) === JSON.stringify(b.sim.getState()), `G=${cfg.G}: the same shot twice ends with equal state`);
    // A round trip in the middle of the roll continues identically.
    const s1 = createSim(cfg, tune);
    const geo = s1.geo;
    s1.shoot({ x: shot.aim - shot.ang * (geo.foulY - geo.headY), y: geo.foulY, vx: -(-shot.v) * shot.ang, vy: -shot.v, spin: shot.spin });
    // Run until the ball is in among the pins.
    let n = 0;
    while (n < 3000 && !(s1.ball && s1.ball.y < geo.headY + 20)) {
      s1.step();
      n++;
    }
    for (let i = 0; i < 15; i++) s1.step();
    const mid = JSON.parse(JSON.stringify(s1.getState()));
    const s2 = createSim(cfg, tune);
    s2.setState(mid);
    let same = JSON.stringify(s2.getState()) === JSON.stringify(s1.getState());
    let k = 0;
    while ((s1.moving || s2.moving) && k < 3000) {
      const e1 = JSON.stringify(s1.step());
      const e2 = JSON.stringify(s2.step());
      if (e1 !== e2) same = false;
      k++;
    }
    same = same && JSON.stringify(s1.getState()) === JSON.stringify(s2.getState());
    check(same && !s1.moving && k > 20, `G=${cfg.G}: getState / setState in mid-roll continues bit-identically (${k} more steps)`);
  }
}

// ---- 2b. house balls (contract 17.1) -----------------------------------------
{
  const cfg = CFGS[0];
  // BALLS and ballSpec.
  check(BALLS.length === 6 && BALLS.map((b) => b.lb).join() === '8,8,12,12,16,16', 'BALLS: two 8 lb, two 12 lb, two 16 lb');
  const s12 = ballSpec(2, tune);
  check(s12.lb === 12 && s12.mass === 1 && s12.speed === 1 && s12.hook === 1, 'ballSpec: the 12 lb ball is exactly 1, 1, 1');
  check([undefined, -1, 6, 99, 1.5, NaN, null].every((i) => JSON.stringify(ballSpec(i, tune)) === JSON.stringify(s12)), 'ballSpec: a missing or out-of-range index is the 12 lb ball');
  check(ballSpec(0, tune).lb === 8 && ballSpec(1, tune).lb === 8 && ballSpec(4, tune).lb === 16 && ballSpec(5, tune).lb === 16 && ballSpec(3, tune).lb === 12, 'ballSpec: the weight by index');
  const l = ballSpec(0, tune);
  const hv = ballSpec(5, tune);
  check(l.mass < 1 && l.speed > 1 && l.hook > 1 && hv.mass > 1 && hv.speed < 1 && hv.hook < 1, 'ballSpec: light is thrown faster and hooks more but weighs less, heavy the other way');

  // A 12 lb ball is the old ball: no `ball`, ball 2 and ball 3 end in the same state (bar the index kept on the ball).
  const shots = [
    { aim: 410 + 30, v: 1800, ang: 0.01, spin: 0.4 },
    { aim: 410 - 20, v: 1500, ang: 0, spin: 0 },
    { aim: 410 + 160, v: 2200, ang: -0.02, spin: -0.3 },
  ];
  const finish = (shot, ball) => {
    const sim = createSim(cfg, tune);
    const geo = sim.geo;
    const o = { x: shot.aim - shot.ang * (geo.foulY - geo.headY), y: geo.foulY, vx: shot.v * shot.ang * geo.s, vy: -shot.v * geo.s, spin: shot.spin };
    if (ball !== undefined) o.ball = ball;
    sim.shoot(o);
    const trail = [];
    let n = 0;
    while (sim.moving && n++ < 20 / DT) {
      sim.step();
      if (n % 50 === 0) trail.push(sim.ball ? [sim.ball.x, sim.ball.y] : 0);
    }
    return JSON.stringify({ pins: sim.getState().pins, trail, tick: sim.getState().tick });
  };
  let same = true;
  for (const sh of shots) if (finish(sh) !== finish(sh, 2) || finish(sh) !== finish(sh, 3)) same = false;
  check(same, 'a 12 lb ball (or none) plays identically: pins, path and ticks');
  const kept = createSim(cfg, tune);
  kept.shoot({ x: 410, y: kept.geo.foulY, vx: 0, vy: -1500, spin: 0, ball: 4 });
  check(kept.ball.ball === 4 && JSON.parse(JSON.stringify(kept.getState())).ball.ball === 4, 'the ball keeps its index on the ball object and in getState');

  // Determinism per ball, and a state round trip with the ball in the pins.
  let det = true;
  for (let b = 0; b < 6; b++) {
    const a = finish(shots[0], b);
    if (a !== finish(shots[0], b)) det = false;
    const s1 = createSim(cfg, tune);
    const geo = s1.geo;
    s1.shoot({ x: 410 - 30, y: geo.foulY, vx: 0, vy: -1600 * geo.s * ballSpec(b, tune).speed, spin: 0.3, ball: b });
    let n = 0;
    while (n++ < 3000 && !(s1.ball && s1.ball.y < geo.headY + 20)) s1.step();
    const s2 = createSim(cfg, tune);
    s2.setState(JSON.parse(JSON.stringify(s1.getState())));
    let k = 0;
    while ((s1.moving || s2.moving) && k++ < 3000) {
      if (JSON.stringify(s1.step()) !== JSON.stringify(s2.step())) det = false;
    }
    if (JSON.stringify(s1.getState()) !== JSON.stringify(s2.getState())) det = false;
  }
  check(det, 'every ball: the same shot twice, and a mid-roll state round trip, end bit-identically');

  // Hook: the same release, no pins. The light ball bends more and, thrown at its own faster speed, arrives sooner.
  const free = (ball, speedK) => {
    const sim = createSim(cfg, tune);
    sim.rack([]);
    const geo = sim.geo;
    sim.shoot({ x: geo.cx, y: geo.foulY, vx: 0, vy: -1700 * speedK * geo.s, spin: 0.35, ball });
    let n = 0;
    while (sim.ball && sim.ball.y > geo.headY && n++ < 20 / DT) sim.step();
    return { dx: sim.ball ? sim.ball.x - geo.cx : NaN, t: n * DT };
  };
  const h8 = free(0, 1);
  const h12 = free(2, 1);
  const h16 = free(4, 1);
  check(h8.dx > h12.dx && h12.dx > h16.dx && h16.dx > 0, `hook at the same flick: 8 lb ${h8.dx.toFixed(0)} > 12 lb ${h12.dx.toFixed(0)} > 16 lb ${h16.dx.toFixed(0)} px`);
  const f8 = free(0, ballSpec(0, tune).speed);
  const f16 = free(4, ballSpec(4, tune).speed);
  check(f8.t < h12.t && f16.t > h12.t, `at each ball's own speed the light ball arrives sooner (${f8.t.toFixed(2)} s) and the heavy later (${f16.t.toFixed(2)} s) than the 12 lb (${h12.t.toFixed(2)} s)`);
}

// ---- 2c. what each weight does at the pins -----------------------------------
// A pocket hit from either side, straight and with a hook put on, at a finger's usual flick
// (1500 to 1900 reference px/s for the 12 lb ball, scaled by the ball's own speed). `ballTable`
// is the table printed by --sweep and checked below.
function ballTable(cfg, t, spin) {
  const rows = [];
  for (const [label, ball] of [['8 lb', 0], ['12 lb', 2], ['16 lb', 4]]) {
    let n = 0;
    let st = 0;
    let sum = 0;
    let weak = 0;
    const spec = ballSpec(ball, t);
    for (const side of [-1, 1]) {
      for (let a = 0.2; a <= 0.701; a += 0.025) {
        for (let v = 1500; v <= 1900; v += 50) {
          const probe = createSim(cfg, t);
          const geo = probe.geo;
          const target = geo.cx + side * a * (geo.r + geo.pr);
          let x0 = target;
          if (spin) {
            // Where must it let go to be at `target` as it reaches the head pin? (A few passes of the free ball.)
            for (let k = 0; k < 6; k++) {
              const f = createSim(cfg, t);
              f.rack([]);
              f.shoot({ x: x0, y: geo.foulY, vx: 0, vy: -v * spec.speed * geo.s, spin, ball });
              let m = 0;
              let xa = null;
              while (f.ball && m++ < 20 / DT) {
                f.step();
                if (f.ball && f.ball.y <= geo.headY) {
                  xa = f.ball.x;
                  break;
                }
              }
              if (xa === null) break;
              x0 += target - xa;
            }
          }
          const r = roll(cfg, t, { aim: x0, v: v * spec.speed, spin, ball });
          n++;
          sum += r.fell;
          if (r.fell === 10) st++;
          if (r.fell <= 7 || isSplit(r.after, r.geo)) weak++;
        }
      }
    }
    rows.push({ label, ball, n, strike: st / n, mean: sum / n, weak: weak / n, spec });
  }
  return rows;
}
{
  const cfg = CFGS[0];
  for (const spin of [0, 0.25]) {
    const rows = ballTable(cfg, tune, spin);
    const [r8, r12, r16] = rows;
    if (SWEEP) {
      console.log(`\nBalls: pocket hits, ${spin ? 'hook put on (spin 0.25)' : 'straight'}`);
      for (const r of rows) console.log(`${r.label.padEnd(6)} mass ${r.spec.mass} speed ${r.spec.speed} hook ${r.spec.hook}  n ${r.n}  strikes ${(100 * r.strike).toFixed(0)}%  first ball ${r.mean.toFixed(2)}  weak or split ${(100 * r.weak).toFixed(0)}%`);
    }
    const tag = spin ? 'with a hook' : 'straight';
    check(r16.strike > r12.strike + 0.03 && r12.strike > r8.strike + 0.08, `pocket hits ${tag}: 16 lb strikes clearly more than 12, 8 clearly less (${(100 * r16.strike).toFixed(0)}, ${(100 * r12.strike).toFixed(0)}, ${(100 * r8.strike).toFixed(0)}%)`);
    check(rows.every((r) => r.strike <= 0.55 && r.strike >= 0.15), `pocket hits ${tag}: no weight strikes over 55% or under 15% of the time`);
    check(r16.mean > r12.mean && r12.mean > r8.mean, `pocket hits ${tag}: the pins on a first ball rise with the weight (${r8.mean.toFixed(2)}, ${r12.mean.toFixed(2)}, ${r16.mean.toFixed(2)})`);
  }
}

// ---- 3 to 7. the sweeps -----------------------------------------------------
const KINDS = ['pocket', 'nose', 'thin'];
const N = { pocket: 240, nose: 160, thin: 160 };
for (const cfg of CFGS) {
  for (const kind of KINDS) sweepResults[cfg.G + kind] = runSweep(kind, cfg, tune, N[kind], 1234 + cfg.G + kind.length);
}
{
  let worst = 0;
  let bad = null;
  let wallOut = false;
  let forced = 0;
  for (const k of Object.keys(sweepResults)) {
    const r = sweepResults[k];
    if (r.worstRest > worst) worst = r.worstRest;
    if (r.bad) bad = r.bad;
    if (r.wallOut) wallOut = true;
    forced += r.forced;
  }
  check(worst < 9, `every roll in the sweeps comes to rest within 9 s (worst ${worst.toFixed(2)} s, forced rests ${forced})`);
  check(!bad, `no NaN in any sweep roll${bad ? ' (' + bad + ')' : ''}`);
  check(!wallOut, 'no pin ever outside the kickbacks');
}
{
  // A hard 6 s roll: timing.
  const cfg = CFGS[0];
  let best = Infinity;
  for (let rep = 0; rep < 4; rep++) {
    const sim = createSim(cfg, tune);
    sim.shoot({ x: sim.geo.cx + 25, y: sim.geo.foulY, vx: 0, vy: -tune.maxSpeed, spin: 0 });
    const t0 = process.hrtime.bigint();
    for (let i = 0; i < 6 / DT; i++) sim.step();
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    if (ms < best) best = ms;
  }
  check(best < 50, `a 6-second top-speed roll steps in ${best.toFixed(1)} ms (< 50)`);
}
{
  // No tunnelling at top speed: a ball at maxSpeed straight at the head pin hits it.
  let hit = true;
  for (const dx of [-30, -10, 0, 10, 30]) {
    const r = roll(CFGS[0], tune, { aim: 410 + dx, v: tune.maxSpeed });
    if (!r.ev.hit || r.fell < 1) hit = false;
  }
  check(hit, 'a top-speed ball hits the head pin and never passes through');
}
{
  const pk = [0, 83].map((g) => sweepResults[g + 'pocket']);
  const ns = [0, 83].map((g) => sweepResults[g + 'nose']);
  const th = [0, 83].map((g) => sweepResults[g + 'thin']);
  const mean = (a) => a.reduce((s, r) => s + r.mean * r.n, 0) / a.reduce((s, r) => s + r.n, 0);
  const rate = (a) => a.reduce((s, r) => s + r.strikes, 0) / a.reduce((s, r) => s + r.n, 0);
  const pm = mean(pk);
  const pr = rate(pk);
  check(pm >= 8, `pocket hits: mean pinfall ${pm.toFixed(2)} >= 8`);
  check(pr >= 0.25 && pr <= 0.75, `pocket hits: strike rate ${(100 * pr).toFixed(0)}% within 25..75%`);
  const nm = mean(ns);
  const nr = rate(ns);
  check(nm >= 7, `nose hits: mean pinfall ${nm.toFixed(2)} >= 7`);
  check(nr < pr, `nose hits: strike rate ${(100 * nr).toFixed(0)}% below the pocket's ${(100 * pr).toFixed(0)}%`);
  const splits = ns.reduce((s, r) => s + r.splits, 0) + pk.reduce((s, r) => s + r.splits, 0) + th.reduce((s, r) => s + r.splits, 0);
  check(splits >= 1, `at least one split left somewhere in the sweeps (${splits})`);
  const tm = mean(th);
  let thMin = 99;
  let thMax = 0;
  for (const r of th) {
    for (let k = 0; k <= 10; k++) {
      if (r.hist[k]) {
        if (k < thMin) thMin = k;
        if (k > thMax) thMax = k;
      }
    }
  }
  check(tm >= 1 && tm <= 4, `thin hits: mean pinfall ${tm.toFixed(2)} within 1..4 (range ${thMin}..${thMax})`);
  const thN = th.reduce((s, r) => s + r.n, 0);
  let thIn = 0;
  for (const r of th) for (let k = 1; k <= 4; k++) thIn += r.hist[k];
  check(thIn / thN >= 0.8 && thMax <= 6, `thin hits: ${(100 * thIn / thN).toFixed(0)}% take 1..4 pins (>= 80%) and none more than 6 (max ${thMax})`);
  check(ALL_COUNTS.size >= 7, `at least seven different pin counts occur (${ALL_COUNTS.size}: ${[...ALL_COUNTS].sort((a, b) => a - b).join(' ')})`);
}

// ---- the pit and the source -------------------------------------------------
for (const cfg of CFGS) {
  // A ball straight through the back-row pin 8 drives it over the back edge.
  const geo = bowlingGeometry(cfg, tune);
  const sim = createSim(cfg, tune);
  sim.rack([8]);
  sim.shoot({ x: geo.pins[7].x, y: geo.foulY, vx: 0, vy: -1500 * geo.s, spin: 0 });
  let sawOff = false;
  let sawFalling = false;
  let n = 0;
  const order = [];
  while (sim.moving && n++ < 4000) {
    for (const e of sim.step()) order.push(e.type);
    const p = sim.pins[7];
    if (p.off > 0) {
      sawFalling = true;
      if (p.off > DROP_S + 1e-9) sawOff = true;
    }
  }
  const p8 = sim.pins[7];
  check(order.indexOf('off') >= 0 && sawFalling && !sawOff && p8.st === PIN.GONE && p8.off === 0 && sim.standing().length === 0, `G=${cfg.G}: a pin over the back edge falls for at most ${DROP_S} s, then is GONE`);
}
{
  const src = readFileSync(new URL('../public/recroom/games/bowling/sim.js', import.meta.url), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const banned = code.match(/Math\.(sin|cos|tan|atan2?|asin|acos|pow|exp|log|random|hypot|cbrt|sign)\b|Date\b|performance\b|\*\*/g);
  check(!banned, `sim.js uses only + - * / and sqrt/ceil/abs/min/max${banned ? ' (found ' + banned.join(', ') + ')' : ''}`);
  check(typeof SETTLE_MAX_S === 'number' && SETTLE_MAX_S === 6 && DT === 1 / 120, 'DT and SETTLE_MAX_S as in the contract');
}

// ---- 8. a gutter ball -------------------------------------------------------
for (const cfg of CFGS) {
  for (const side of [-1, 1]) {
    const geo = bowlingGeometry(cfg, tune);
    const sim = createSim(cfg, tune);
    sim.shoot({ x: geo.cx + side * (geo.lw / 2 - geo.r), y: geo.foulY, vx: side * 90, vy: -1500, spin: 0 });
    const order = [];
    let n = 0;
    let inGutter = false;
    let pitSpeed = 0;
    while (sim.moving && n < 3000) {
      for (const e of sim.step()) {
        order.push(e.type);
        if (e.type === 'pit') pitSpeed = e.speed;
      }
      n++;
      if (sim.ball && sim.ball.st === BALL.GUTTER) inGutter = true;
    }
    const gi = order.indexOf('gutter');
    const pi = order.indexOf('pit');
    check(gi >= 0 && pi > gi && inGutter && sim.standing().length === 10 && pitSpeed > 0, `G=${cfg.G}: a ball into the ${side < 0 ? 'left' : 'right'} gutter scores nothing and raises gutter then pit`);
    check(order.indexOf('gone') > pi && order.indexOf('rest') > order.indexOf('gone'), `G=${cfg.G}: ... then gone, then rest`);
  }
}

// ---- 9. hook ----------------------------------------------------------------
for (const cfg of CFGS) {
  const geo = bowlingGeometry(cfg, tune);
  const sp = tune.maxSpeed * 0.5 * geo.s;
  const trace = (spin) => {
    const sim = createSim(cfg, tune);
    sim.rack([]);
    sim.shoot({ x: geo.cx, y: geo.foulY, vx: 0, vy: -sp, spin });
    let half = null;
    let head = null;
    const halfY = geo.foulY - (geo.foulY - geo.headY) / 2;
    for (let i = 0; i < 4000 && sim.ball && !head; i++) {
      sim.step();
      const b = sim.ball;
      if (!b) break;
      if (!half && b.y <= halfY) half = b.x;
      if (b.y <= geo.headY) head = b.x;
    }
    return { half, head };
  };
  const a = trace(1);
  const b = trace(0);
  const total = Math.abs(a.head - b.head);
  const mid = Math.abs(a.half - b.half);
  check(total >= 0.25 * geo.lw && total <= 0.8 * geo.lw, `G=${cfg.G}: full spin at half speed ends ${(total / geo.lw).toFixed(2)} lane widths aside at the head pin (0.25..0.8)`);
  check(mid < 0.35 * total, `G=${cfg.G}: ... and only ${(100 * mid / total).toFixed(0)}% of that at half way (< 35%)`);
  const c = trace(-1);
  check(c.head < b.head && near(c.head - b.head, -(a.head - b.head), 1e-6 + 0.02 * total), `G=${cfg.G}: negative spin bends the other way, as far`);
}

// ---- 10. a second ball ------------------------------------------------------
for (const cfg of CFGS) {
  const geo = bowlingGeometry(cfg, tune);
  // The ball takes the head pin and some more; then the sweep leaves the rest standing where they stood.
  const r = roll(cfg, tune, { aim: geo.cx + 25, v: 1300 });
  const sim = r.sim;
  const left = sim.standing();
  const pos = sim.pins.filter((p) => p.st === PIN.UP).map((p) => [p.id, p.x, p.y]);
  sim.sweep();
  const same = JSON.stringify(sim.pins.filter((p) => p.st === PIN.UP).map((p) => [p.id, p.x, p.y])) === JSON.stringify(pos);
  const upright = sim.pins.every((p) => p.st !== PIN.UP || (p.lx === 0 && p.ly === 0 && p.vx === 0 && p.vy === 0));
  const goneOk = sim.pins.every((p) => p.st === PIN.UP || p.st === PIN.GONE);
  check(left.length > 0 && left.length < 10 && same && upright && goneOk && JSON.stringify(sim.standing()) === JSON.stringify(left), `G=${cfg.G}: sweep() keeps ${left.length} standing pins where they stood, upright, and clears the rest`);
  // Shoot again straight away: a lone pin.
  const hitLone = roll(cfg, tune, { aim: geo.pins[4].x, v: 1500, ids: [5] });
  check(hitLone.after.length === 0 && hitLone.before.length === 1, `G=${cfg.G}: one ball at a lone pin knocks it down`);
  const missLone = roll(cfg, tune, { aim: geo.pins[4].x + geo.r + geo.pr + 40, v: 1500, ids: [5] });
  check(missLone.after.length === 1 && missLone.after[0] === 5, `G=${cfg.G}: a ball that misses a lone pin leaves it`);
  // After rack(ids) and a ball, shoot is accepted once the first has gone.
  const sim2 = createSim(cfg, tune);
  const first = sim2.shoot({ x: geo.cx, y: geo.foulY, vx: 0, vy: -1500, spin: 0 });
  check(first && sim2.shoot({ x: geo.cx, y: geo.foulY, vx: 0, vy: -1500, spin: 0 }) === null, `G=${cfg.G}: shoot is ignored while a ball exists`);
  let nn = 0;
  while (sim2.moving && nn++ < 3000) sim2.step();
  sim2.sweep();
  check(sim2.shoot({ x: geo.cx, y: geo.foulY, vx: 0, vy: -1500, spin: 0 }) !== null, `G=${cfg.G}: ... and accepted again once it has gone`);
}

// ---- 11. the slowest throw reaches the deck ---------------------------------
for (const cfg of CFGS) {
  const geo = bowlingGeometry(cfg, tune);
  const sim = createSim(cfg, tune);
  sim.rack([]);
  sim.shoot({ x: geo.cx, y: geo.foulY, vx: 0, vy: -tune.minShotSpeed * geo.s, spin: 0 });
  let n = 0;
  let pit = false;
  let minY = Infinity;
  let speedAtHead = 0;
  while (sim.moving && n < 4000) {
    for (const e of sim.step()) if (e.type === 'pit') pit = true;
    n++;
    if (sim.ball) {
      if (sim.ball.y < minY) minY = sim.ball.y;
      if (!speedAtHead && sim.ball.y <= geo.headY) speedAtHead = Math.sqrt(sim.ball.vx ** 2 + sim.ball.vy ** 2);
    }
  }
  check(pit && minY < geo.headY, `G=${cfg.G}: the slowest allowed throw (${tune.minShotSpeed}) reaches the deck at ${(speedAtHead / geo.s).toFixed(0)} px/s and the pit`);
  // And with the full rack it still gets in among the pins.
  const sim2 = createSim(cfg, tune);
  sim2.shoot({ x: geo.cx + 20, y: geo.foulY, vx: 0, vy: -tune.minShotSpeed * geo.s, spin: 0 });
  let hits = 0;
  n = 0;
  while (sim2.moving && n < 6000) {
    for (const e of sim2.step()) if (e.type === 'hit') hits++;
    n++;
  }
  check(hits > 0 && sim2.standing().length < 10, `G=${cfg.G}: ... and with the full rack knocks some down (${10 - sim2.standing().length})`);
}

// ---- 12. half-size world ----------------------------------------------------
{
  const big = { W: 820, H: 1180, G: 0 };
  const small = { W: 410, H: 590, G: 0 };
  const rnd = lcg(99);
  let same = 0;
  let total = 0;
  let sumBig = 0;
  let sumSmall = 0;
  for (let i = 0; i < 60; i++) {
    const kind = KINDS[i % 3];
    const a = sample(kind, big, tune, rnd);
    const gB = bowlingGeometry(big, tune);
    const gS = bowlingGeometry(small, tune);
    const rb = roll(big, tune, a);
    const rs = roll(small, tune, { ...a, aim: gS.cx + (a.aim - gB.cx) * 0.5, v: a.v });
    total++;
    sumBig += rb.fell;
    sumSmall += rs.fell;
    if (rb.fell === rs.fell && JSON.stringify(rb.after) === JSON.stringify(rs.after)) same++;
  }
  check(same === total, `half size (H 590, speeds halved) leaves the same pins on all ${total} rolls (${same} same; mean ${(sumBig / total).toFixed(2)} vs ${(sumSmall / total).toFixed(2)})`);
}

// ---- 13. wobble -------------------------------------------------------------
{
  // A light graze on the outside pin: look for a pin that was rocked for a while and still stands.
  let found = null;
  const geo = bowlingGeometry(CFGS[0], tune);
  const R = geo.r + geo.pr;
  outer: for (let slow = 0; slow < 2; slow++) {
    for (let k = 0; k < 40; k++) {
      const off = R * (0.9 + 0.005 * k);
      for (const v of slow ? [500, 700, 900] : [1100, 1400, 1700, 2000]) {
        const r = roll(CFGS[0], tune, { aim: geo.cx + geo.sp / 2 + off, v, watch: true });
        for (let id = 1; id <= 10; id++) {
          if (r.lean[id] > 0.2 && r.after.indexOf(id) >= 0 && r.leanMax[id] > 0.02) {
            found = { id, secs: r.lean[id], max: r.leanMax[id], off: off / R, v };
            break outer;
          }
        }
      }
    }
  }
  check(!!found, found ? `a light graze rocks pin ${found.id} for ${found.secs.toFixed(2)} s (lean up to ${found.max.toFixed(2)}) and it ends standing` : 'a light graze rocks a pin that ends standing');
}

// ---- tables -----------------------------------------------------------------
if (SWEEP) {
  console.log('\nPinfall distributions (both geometries, G=0 then G=83), ' + JSON.stringify(TUNED));
  for (const cfg of CFGS) {
    console.log(`\nG=${cfg.G}`);
    for (const kind of KINDS) console.log(tableRow(kind, sweepResults[cfg.G + kind]));
  }
  const sumHist = (kind) => {
    const h = new Array(11).fill(0);
    let n = 0;
    let st = 0;
    let sp = 0;
    for (const g of [0, 83]) {
      const r = sweepResults[g + kind];
      for (let k = 0; k <= 10; k++) h[k] += r.hist[k];
      n += r.n;
      st += r.strikes;
      sp += r.splits;
    }
    return { h, n, st, sp };
  };
  console.log('\nBoth together');
  for (const kind of KINDS) {
    const s = sumHist(kind);
    let m = 0;
    for (let k = 0; k <= 10; k++) m += k * s.h[k];
    console.log(`${kind.padEnd(7)} n ${s.n}  mean ${(m / s.n).toFixed(2)}  strikes ${(100 * s.st / s.n).toFixed(1)}%  splits ${s.sp}`);
    console.log('        pins:  ' + [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((k) => String(k).padStart(4)).join(''));
    console.log('        count: ' + s.h.map((c) => String(c).padStart(4)).join(''));
  }
}

console.log(`\n${checks - failures} of ${checks} checks passed${failures ? `, ${failures} FAILED` : ''}`);
process.exit(failures ? 1 : 0);
