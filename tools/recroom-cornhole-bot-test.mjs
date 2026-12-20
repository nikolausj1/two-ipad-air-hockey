// Headless test for the Cornhole computer player: determinism, limits, speed, the cache, and the
// rates per level through the real sim (an empty board, full rounds, and a breeze).
// Run: node tools/recroom-cornhole-bot-test.mjs [--n N] [--far]   (N throws per level, default 400;
// --far runs it all in the Far view, where the same bands must hold)
import { TUNING, sanitizeTuning } from '../public/recroom/games/cornhole/tuning.js';
import { createSim } from '../public/recroom/games/cornhole/sim.js';
import { launch } from '../public/recroom/games/cornhole/throw.js';
import { makeCamera, handZone } from '../public/recroom/games/cornhole/camera.js';
import { chooseThrow, warm, cacheStats, clearCache, LEVELS, LEVEL_SPEC } from '../public/recroom/games/cornhole/bot.js';

const ni = process.argv.indexOf('--n');
const N = ni > 0 ? Number(process.argv[ni + 1]) : 400;
const FARV = process.argv.includes('--far') ? 1 : 0;
const tune = sanitizeTuning({ ...TUNING, view: FARV });
if (FARV) console.log('info the Far view');
const CFG = { W: 820, H: 1180, G: 0 };
const BANDS = { easy: [8, 15], medium: [22, 32], hard: [45, 55] };

let failures = 0;
function check(cond, msg) {
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}
const pct = (n, d) => (100 * n) / d;
const f1 = (v) => v.toFixed(1);

function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** One bag thrown into the sim and run to rest; returns its owner's result. */
function throwAndRest(sim, tuning, t, owner = 0) {
  sim.throwBag({ ...launch(t, sim.geo, tuning), owner });
  let n = 0;
  while (sim.moving && n++ < 4000) sim.step();
}

const cam = makeCamera(CFG, tune, 'duo');
const zone = handZone(cam);
const sim = createSim(tune);
const geo = sim.geo;

// ---- shape, limits, determinism -------------------------------------------
{
  let bad = 0;
  let foul = 0;
  let nan = 0;
  let spinBad = 0;
  const rnd = lcg(7);
  for (const level of LEVELS) {
    for (let i = 0; i < 300; i++) {
      const t = chooseThrow({ geo, tuning: tune, zone, level, random: rnd });
      if (!(t.y <= -0.04)) foul++;
      if (t.y < zone.holdMinY || Math.abs(t.x) > geo.holdMaxX) bad++;
      if (![t.x, t.y, t.range, t.aim, t.spin, t.roll].every(Number.isFinite)) nan++;
      if (Math.abs(t.spin) > 1 || t.roll < 0 || t.roll > 1) spinBad++;
    }
  }
  check(foul === 0, 'no throw is released past the foul line (900 throws)');
  check(bad === 0, 'every release spot is inside the hand zone');
  check(nan === 0 && spinBad === 0, 'every number is finite, spin within -1..1 and roll within 0..1');

  const a = lcg(99);
  const b = lcg(99);
  let same = true;
  for (let i = 0; i < 60; i++) {
    const level = LEVELS[i % 3];
    const ta = chooseThrow({ geo, tuning: tune, zone, level, random: a, wind: 0.3 });
    const tb = chooseThrow({ geo, tuning: tune, zone, level, random: b, wind: 0.3 });
    if (JSON.stringify(ta) !== JSON.stringify(tb)) same = false;
  }
  check(same, 'the same seed gives the same throws');
  const c = lcg(100);
  const t1 = chooseThrow({ geo, tuning: tune, zone, level: 'hard', random: lcg(1) });
  const t2 = chooseThrow({ geo, tuning: tune, zone, level: 'hard', random: c });
  check(JSON.stringify(t1) !== JSON.stringify(t2), 'a different seed gives a different throw');
  let used = 0;
  const counting = () => (used++, 0.5);
  chooseThrow({ geo, tuning: tune, zone, level: 'easy', random: counting });
  const first = used;
  chooseThrow({ geo, tuning: tune, zone, level: 'hard', random: counting, wind: 0.5 });
  check(used === 2 * first, `it draws the same number of randoms every time (${first})`);
}

// ---- the cache and the speed -----------------------------------------------
{
  clearCache();
  const runs0 = cacheStats().runs;
  const t0 = performance.now();
  const e = warm({ geo, tuning: tune, zone, wind: 0 });
  const warmMs = performance.now() - t0;
  const st = cacheStats();
  console.log(
    `info warm (no breeze): ${warmMs.toFixed(0)} ms, ${st.runs - runs0} sim runs; band of landings ${f1(e.width * 100)} cm wide, middle ${e.mid.toFixed(2)} m from the hand`
  );
  check(st.runs - runs0 <= 40, `a cache entry costs a few dozen sim runs (${st.runs - runs0})`);
  const rnd = lcg(3);
  let worst = 0;
  for (let i = 0; i < 60; i++) {
    const s = performance.now();
    chooseThrow({ geo, tuning: tune, zone, level: LEVELS[i % 3], random: rnd });
    worst = Math.max(worst, performance.now() - s);
  }
  check(worst < 2, `chooseThrow after warm takes under 2 ms (worst ${worst.toFixed(3)} ms)`);
  const before = cacheStats();
  warm({ geo, tuning: tune, zone, wind: 0 });
  for (let i = 0; i < 20; i++) chooseThrow({ geo, tuning: tune, zone, level: 'hard', random: rnd });
  const after = cacheStats();
  check(after.builds === before.builds && after.runs === before.runs, 'the cache is not rebuilt for the same tuning');
  const w = 0.6 * tune.windMax;
  const t1 = performance.now();
  const ew = warm({ geo, tuning: tune, zone, wind: w });
  console.log(`info warm (breeze ${w.toFixed(2)}): ${(performance.now() - t1).toFixed(0)} ms, lean ${ew.lean.toFixed(3)}`);
  const s2 = performance.now();
  chooseThrow({ geo, tuning: tune, zone, level: 'hard', random: rnd, wind: w });
  check(performance.now() - s2 < 2, 'chooseThrow with a warm breeze takes under 2 ms');
  const ewn = warm({ geo, tuning: tune, zone, wind: -w });
  check(ew.lean * ewn.lean < 0 && Math.abs(ew.lean) > 0.01, `it leans into the breeze: against + gives ${ew.lean.toFixed(3)}, - gives ${ewn.lean.toFixed(3)}`);
}

// ---- empty board rates ------------------------------------------------------
function emptyRates(tuning, level, n, seed, wind = 0) {
  const s = createSim(tuning);
  const rnd = lcg(seed);
  const c = { hole: 0, board: 0, ground: 0 };
  const cm = makeCamera(CFG, tuning, 'duo');
  const z = handZone(cm);
  for (let i = 0; i < n; i++) {
    s.clear();
    s.setWind(wind);
    const t = chooseThrow({ geo: s.geo, tuning, zone: z, level, random: rnd, wind });
    throwAndRest(s, tuning, t);
    c[s.results()[0].result]++;
  }
  return c;
}

const base = {};
for (const level of LEVELS) {
  const c = emptyRates(tune, level, N, 1000 + LEVELS.indexOf(level));
  base[level] = c;
  const h = pct(c.hole, N);
  const hb = pct(c.hole + c.board, N);
  console.log(`info ${level}: hole ${f1(h)}%  board ${f1(pct(c.board, N))}%  ground ${f1(pct(c.ground, N))}%`);
  const [lo, hi] = BANDS[level];
  check(h >= lo && h <= hi, `${level} in the hole ${f1(h)}% (${lo} to ${hi})`);
  if (level === 'hard') check(hb >= 95, `hard hole or board ${f1(hb)}% (at least 95)`);
  if (level === 'easy') check(pct(c.ground, N) >= 5 && pct(c.ground, N) <= 25, `easy misses the board ${f1(pct(c.ground, N))}% (5 to 25)`);
}
check(
  base.easy.hole < base.medium.hole && base.medium.hole < base.hard.hole,
  'the levels order: easy < medium < hard in the hole'
);

// ---- full rounds (its own earlier bags lie on the board), printed ------------
function roundRates(tuning, level, rounds, seed, wind = 0) {
  const s = createSim(tuning);
  const rnd = lcg(seed);
  const cm = makeCamera(CFG, tuning, 'duo');
  const z = handZone(cm);
  const c = { hole: 0, board: 0, ground: 0 };
  let four = 0;
  for (let r = 0; r < rounds; r++) {
    s.clear();
    s.setWind(wind);
    for (let b = 0; b < 4; b++) {
      const t = chooseThrow({ geo: s.geo, tuning, zone: z, level, random: rnd, wind });
      throwAndRest(s, tuning, t);
    }
    const res = s.results();
    let h = 0;
    for (const x of res) {
      c[x.result]++;
      if (x.result === 'hole') h++;
    }
    if (h === 4) four++;
  }
  return { c, four, n: rounds * 4 };
}
const ROUNDS = Math.max(20, Math.round(N / 4));
for (const level of LEVELS) {
  const { c, four, n } = roundRates(tune, level, ROUNDS, 2000 + LEVELS.indexOf(level));
  console.log(
    `info ${level} full rounds of 4 (${ROUNDS} rounds): hole ${f1(pct(c.hole, n))}%  board ${f1(pct(c.board, n))}%  ground ${f1(pct(c.ground, n))}%  four-baggers ${four}`
  );
}

// ---- a breeze both ways, printed (and a loose floor for hard) -----------------
const W = 0.6 * tune.windMax;
for (const wind of [W, -W]) {
  warm({ geo, tuning: tune, zone, wind });
  const n = Math.max(100, Math.round(N / 2));
  for (const level of LEVELS) {
    const c = emptyRates(tune, level, n, 3000 + LEVELS.indexOf(level), wind);
    console.log(
      `info ${level} breeze ${wind > 0 ? '+' : '-'}${W.toFixed(2)} m/s2 (${n} throws): hole ${f1(pct(c.hole, n))}%  board ${f1(pct(c.board, n))}%  ground ${f1(pct(c.ground, n))}%`
    );
    if (level === 'hard') check(pct(c.hole, n) >= 35 && pct(c.hole, n) <= 65, `hard in a breeze of ${wind.toFixed(2)} still holes ${f1(pct(c.hole, n))}% (35 to 65)`);
  }
}

// ---- a changed tuning rebuilds the cache and the rates roughly hold ------------
{
  const t2 = sanitizeTuning({ ...TUNING, gravity: 7.8, view: FARV });
  const before = cacheStats();
  const s = performance.now();
  warm({ geo: yardOf(t2), tuning: t2, zone, wind: 0 });
  const ms = performance.now() - s;
  const after = cacheStats();
  check(after.builds > before.builds, `a changed gravity rebuilds the cache (${ms.toFixed(0)} ms)`);
  const n = Math.max(150, Math.round(N / 2));
  const c = emptyRates(t2, 'hard', n, 4000);
  const h = pct(c.hole, n);
  console.log(`info hard at gravity 7.8: hole ${f1(h)}%  ground ${f1(pct(c.ground, n))}%`);
  check(h >= 35 && h <= 65, `hard at another gravity still holes about half (${f1(h)}%, 35 to 65)`);
  const again = cacheStats();
  warm({ geo: yardOf(t2), tuning: t2, zone, wind: 0 });
  check(cacheStats().builds === again.builds, 'and that cache is kept too');
}

function yardOf(t) {
  return createSim(t).geo;
}

void LEVEL_SPEC;
console.log(failures ? `\n${failures} failed` : '\nall ok');
process.exit(failures ? 1 : 0);
