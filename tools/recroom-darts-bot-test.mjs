// Headless test for the darts bot: levels, rules of thumb, limits and scale.
// Run: node tools/recroom-darts-bot-test.mjs
import { sanitizeTuning, dartsGeometry } from '../public/recroom/games/darts/tuning.js';
import { resolveLanding, parseTarget } from '../public/recroom/games/darts/board.js';
import { createMatch } from '../public/recroom/games/darts/rules.js';
import { checkout } from '../public/recroom/games/darts/checkout.js';
import { chooseThrow } from '../public/recroom/games/darts/bot.js';

const tuning = sanitizeTuning({});
const geo = dartsGeometry({ W: 820, H: 1180, G: 0 }, tuning);
const small = dartsGeometry({ W: 410, H: 590, G: 0 }, tuning);

let failures = 0;
let checks = 0;
function check(cond, msg) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}

function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Play a match to the end; levels[seat] is each seat's level. Returns { match, darts, ok }. */
function play(g, spec, levels, random, cap = 3000, watch) {
  const match = createMatch(spec);
  let n = 0;
  while (!match.over && n < cap) {
    const seat = match.turn;
    const th = chooseThrow({ geo: g, tuning, match, seat, level: levels[seat], random });
    if (watch) watch(th, match, seat);
    const land = resolveLanding(g, tuning, th.x, th.y, th.seed);
    match.throwDart(land.hit);
    n++;
  }
  return { match, darts: n, ok: match.over };
}

const leg501 = { game: 'x01', opts: { start: 501, out: 'double', legs: 1 }, players: 1 };

function average(g, level, legs, seed) {
  const random = mulberry32(seed);
  let total = 0;
  let stalled = 0;
  for (let i = 0; i < legs; i++) {
    const r = play(g, leg501, [level], random);
    if (!r.ok) stalled++;
    total += r.match.thrown[0];
  }
  return { avg: total / legs, stalled };
}

// ---- the three averages --------------------------------------------------------------------
const BANDS = { easy: [50, 72], medium: [28, 39], hard: [17, 25] };
const avgs = {};
for (const level of ['easy', 'medium', 'hard']) {
  const { avg, stalled } = average(geo, level, 600, 1234);
  avgs[level] = avg;
  check(stalled === 0, `${level}: no 501 leg stalls`);
  check(avg >= BANDS[level][0] && avg <= BANDS[level][1], `${level}: 501 double out takes ${avg.toFixed(1)} darts (band ${BANDS[level].join('-')})`);
}
check(avgs.hard < avgs.medium && avgs.medium < avgs.easy, 'one-player averages order hard < medium < easy');

// ---- same averages on a half-size world -------------------------------------------------------
for (const level of ['easy', 'medium', 'hard']) {
  const { avg } = average(small, level, 400, 99);
  check(Math.abs(avg - avgs[level]) / avgs[level] < 0.15, `${level}: half-size world averages ${avg.toFixed(1)} (full ${avgs[level].toFixed(1)})`);
}

// ---- two players: the better level wins ----------------------------------------------------------
function wins(a, b, legs, seed) {
  const random = mulberry32(seed);
  let wa = 0;
  for (let i = 0; i < legs; i++) {
    const first = i % 2;
    const r = play(geo, { game: 'x01', opts: { start: 501, out: 'double', legs: 1 }, players: 2, firstSeat: first }, [a, b], random);
    if (r.match.winner === 0) wa++;
  }
  return wa / legs;
}
check(wins('hard', 'medium', 300, 7) > 0.6, 'hard beats medium over 300 two-player legs');
check(wins('medium', 'easy', 300, 8) > 0.6, 'medium beats easy over 300 two-player legs');
check(wins('hard', 'easy', 100, 9) > 0.9, 'hard beats easy almost always');

// cricket with points, hard against easy (data point)
{
  const random = mulberry32(11);
  let hardWins = 0;
  const N = 200;
  for (let i = 0; i < N; i++) {
    const hardSeat = i % 2;
    const lv = hardSeat === 0 ? ['hard', 'easy'] : ['easy', 'hard'];
    const r = play(geo, { game: 'cricket', opts: { points: true }, players: 2, firstSeat: i % 2 }, lv, random);
    if (r.match.winner === hardSeat) hardWins++;
  }
  console.log(`info cricket with points, hard vs easy: hard won ${hardWins} of ${N}`);
  check(hardWins > N * 0.7, 'cricket: hard beats easy most of the time');
}

// ---- every game finishes, with no stall, no NaN, nothing off the board or off the mat --------------
{
  let throws = 0;
  let bad = 0;
  const watch = (th, match, seat) => {
    throws++;
    const w = geo.wall;
    const nums = [th.x0, th.y0, th.x, th.y, th.speed, th.dur, th.seed];
    if (nums.some((v) => !Number.isFinite(v))) bad++;
    else if (th.x < w.x0 || th.x > w.x1 || th.y < w.y0 || th.y > w.y1) bad++;
    else if (th.x0 < geo.holdMinX || th.x0 > geo.holdMaxX || th.y0 < geo.nearFoulY || th.y0 > geo.holdMaxY) bad++;
    else if (!Number.isInteger(th.seed) || th.seed < 0 || th.seed > 2147483647) bad++;
    else if (th.speed !== tuning.sweetSpeed * geo.s || th.dur !== tuning.flightMs) bad++;
    else if (!parseTarget(th.target)) bad++;
  };
  const specs = [
    ['501 double out', { game: 'x01', opts: { start: 501, out: 'double', legs: 1 } }],
    ['301 straight out', { game: 'x01', opts: { start: 301, out: 'straight', legs: 1 } }],
    ['701 best of three', { game: 'x01', opts: { start: 701, out: 'double', legs: 3 } }],
    ['cricket with points', { game: 'cricket', opts: { points: true } }],
    ['cricket quick', { game: 'cricket', opts: { points: false } }],
    ['clock', { game: 'clock', opts: {} }],
    ['count-up', { game: 'countup', opts: { rounds: 8 } }],
  ];
  const random = mulberry32(2024);
  for (const [name, spec] of specs) {
    for (const players of [1, 2]) {
      for (const level of ['easy', 'medium', 'hard']) {
        let allOver = true;
        for (let i = 0; i < 6; i++) {
          const r = play(geo, { ...spec, players }, [level, level], random, 4000, watch);
          if (!r.ok) allOver = false;
        }
        check(allOver, `${name}, ${players} player(s), ${level}: finishes`);
      }
    }
  }
  check(bad === 0, `${throws} throws: finite, inside the wall, release on the mat, seed whole, target parses (bad ${bad})`);
}

// ---- it aims at a finish when one is on ---------------------------------------------------------------
function matchWith(left, darts, out) {
  const match = createMatch({ game: 'x01', opts: { start: 501, out, legs: 1 }, players: 1 });
  // Drive real darts: aim by hand at beds until the score is `left`, then throw filler misses for darts in hand.
  const st = match.getState();
  const text = JSON.stringify(st);
  // Replace every occurrence of the starting 501 in the saved state (left and the visit-start copy).
  const patched = JSON.parse(text.replace(/\b501\b/g, String(left)));
  match.setState(patched);
  for (let i = 3; i > darts; i--) match.throwDart({ ring: 'miss', n: 0, mult: 0, score: 0, label: 'MISS' });
  return match;
}
function bedFor(left, darts, out, level = 'hard', g = geo) {
  const m = matchWith(left, darts, out);
  const ok = m.summary(0).left === left && m.dartsLeft === darts;
  return { ok, target: chooseThrow({ geo: g, tuning, match: m, seat: 0, level, random: mulberry32(3) }).target };
}
for (const [left, darts, want] of [[170, 3, 'T20'], [40, 3, 'D20'], [40, 1, 'D20'], [32, 3, 'D16'], [50, 1, 'BULL'], [100, 3, 'T20'], [36, 2, 'D18']]) {
  const r = bedFor(left, darts, 'double');
  const fin = checkout(left, darts, 'double');
  check(r.ok, `fixture: ${left} with ${darts} dart(s)`);
  check(r.target === want && fin[0] === want, `${left} with ${darts} dart(s) double out aims at ${want} (got ${r.target})`);
}
{
  let all = true;
  let n = 0;
  for (let left = 2; left <= 170; left++) {
    for (const darts of [1, 2, 3]) {
      for (const out of ['double', 'straight']) {
        const fin = checkout(left, darts, out);
        if (!fin) continue;
        n++;
        if (bedFor(left, darts, out).target !== fin[0]) all = false;
      }
    }
  }
  check(all, `aims at the first label of the checkout in all ${n} finishes on`);
}

// ---- double out: never a bed that busts or leaves 1 when a safe one exists -----------------------------------
{
  const valueOf = (label) => {
    const p = parseTarget(label);
    return p.ring === 'treble' ? 3 * p.n : p.ring === 'double' ? 2 * p.n : p.ring === 'bull' ? 50 : p.n;
  };
  let bad = 0;
  let cases = 0;
  const examples = [];
  for (let left = 2; left <= 501; left++) {
    for (const darts of [1, 2, 3]) {
      if (checkout(left, darts, 'double')) continue;
      cases++;
      const { target } = bedFor(left, darts, 'double');
      const rest = left - valueOf(target);
      // A safe bed exists whenever some single leaves 2 or more (always true above 2).
      if (rest < 2) {
        bad++;
        if (examples.length < 5) examples.push(`${left}/${darts}->${target}`);
      }
    }
  }
  check(bad === 0, `double out: ${cases} no-finish spots never bust or leave 1 ${examples.join(' ')}`);
  // With no finish and a low number it sets up a good double.
  check(bedFor(57, 1, 'double').target === '17', '57 with one dart throws a 17 to leave 40');
  check(bedFor(39, 1, 'double').target === '7', '39 with one dart throws a 7 to leave 32');
  check(bedFor(61, 1, 'double').target !== 'T20', '61 with one dart does not throw the treble 20 (would leave 1)');
}
{
  // straight out: no bed that goes under 0
  const valueOf = (label) => {
    const p = parseTarget(label);
    return p.ring === 'treble' ? 3 * p.n : p.ring === 'double' ? 2 * p.n : p.ring === 'bull' ? 50 : p.n;
  };
  let bad = 0;
  for (let left = 1; left <= 301; left++) {
    for (const darts of [1, 2, 3]) {
      const { target } = bedFor(left, darts, 'straight');
      if (valueOf(target) > left) bad++;
    }
  }
  check(bad === 0, 'straight out: never a bed bigger than what is left');
}

// ---- cricket: never a number both seats have closed ------------------------------------------------------------------
{
  let bad = 0;
  let looks = 0;
  const random = mulberry32(55);
  const watch = (th, match, seat) => {
    looks++;
    const p = parseTarget(th.target);
    const mine = match.summary(seat);
    const theirs = match.summary(1 - seat);
    const k = p.n;
    if (mine.marks[k] >= 3 && theirs.marks[k] >= 3) bad++;
    if (!match.opts.points && mine.marks[k] >= 3) bad++;
  };
  for (let i = 0; i < 40; i++) {
    for (const pts of [true, false]) {
      play(geo, { game: 'cricket', opts: { points: pts }, players: 2 }, [i % 2 ? 'easy' : 'hard', 'medium'], random, 3000, watch);
    }
  }
  check(bad === 0, `cricket: ${looks} aims, never a number both have closed (and, in the quick game, never one it closed)`);
  // Behind on points it scores on a number only it has closed.
  const m = createMatch({ game: 'cricket', opts: { points: true }, players: 2 });
  const tr = (n) => ({ ring: 'treble', n, mult: 3, score: 3 * n, label: 'T' + n });
  m.throwDart(tr(20)); m.throwDart(tr(20)); m.throwDart(tr(20)); // seat 0 shuts 20 and scores 40
  m.throwDart(tr(19)); m.throwDart(tr(19)); m.throwDart(tr(19)); // seat 1 shuts 19
  m.throwDart(tr(20)); m.throwDart(tr(20)); m.throwDart(tr(20)); // seat 0 scores more on 20
  const t = chooseThrow({ geo, tuning, match: m, seat: 1, level: 'hard', random: mulberry32(1) }).target;
  check(m.summary(1).points < m.summary(0).points && m.summary(1).marks[19] >= 3 && m.summary(0).marks[19] < 3, 'cricket fixture: seat 1 behind with 19 shut and seat 0 not');
  check(t === 'T19', `cricket: behind on points, seat 1 scores on the 19 only it has shut (got ${t})`);
}

// ---- the clock and count-up --------------------------------------------------------------------------------------------------
{
  const m = createMatch({ game: 'clock', opts: {}, players: 1 });
  const th = chooseThrow({ geo, tuning, match: m, seat: 0, level: 'hard', random: mulberry32(1) });
  check(th.target === '1', 'clock: starts on 1');
  const c = createMatch({ game: 'countup', opts: { rounds: 8 }, players: 1 });
  check(chooseThrow({ geo, tuning, match: c, seat: 0, level: 'easy', random: mulberry32(1) }).target === 'T20', 'count-up: T20');
}

// ---- robustness ----------------------------------------------------------------------------------------------------------------------
{
  const m = createMatch(leg501);
  let ok = true;
  try {
    chooseThrow({ geo, tuning, match: m, seat: 0, level: 'genius', random: mulberry32(1) });
    chooseThrow({ geo, tuning, match: m, seat: 0, level: undefined });
    chooseThrow({ geo, tuning, match: m, seat: 0, level: 'easy', random: null });
    chooseThrow({ geo, tuning, match: null, seat: 0, level: 'easy' });
  } catch (e) {
    ok = false;
  }
  check(ok, 'an unknown level, a missing random and a missing match do not throw');
  const a = chooseThrow({ geo, tuning, match: m, seat: 0, level: 'hard', random: mulberry32(9) });
  const b = chooseThrow({ geo, tuning, match: m, seat: 0, level: 'hard', random: mulberry32(9) });
  check(JSON.stringify(a) === JSON.stringify(b), 'same random numbers, same throw');
}

console.log(failures ? `\n${failures} of ${checks} checks FAILED` : `\nall ${checks} checks passed`);
process.exit(failures ? 1 : 0);
