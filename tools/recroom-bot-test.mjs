// Headless test for the Rec Room shuffleboard bot (games/shuffleboard/bot.js).
// Run: node tools/recroom-bot-test.mjs
import { chooseShot, LEVELS } from '../public/recroom/games/shuffleboard/bot.js';
import { createSim, ST } from '../public/recroom/games/shuffleboard/sim.js';
import { createMatch, scoreRound, puckValue, PUCKS_EACH, RULES } from '../public/recroom/games/shuffleboard/rules.js';
import { TUNING, sanitizeTuning, laneGeometry, playTuning } from '../public/recroom/tuning.js';

let failures = 0;
let checks = 0;
function check(name, cond, detail) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && detail !== undefined ? '  -> ' + detail : ''));
  if (!cond) failures++;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CFG = { W: 820, H: 1180, G: 83 };
const BASE = sanitizeTuning(null);
const TUNINGS = {
  default: BASE,
  'high friction': sanitizeTuning({ ...TUNING, friction: 1600 }),
  'low friction, more drag': sanitizeTuning({ ...TUNING, friction: 450, drag: 3.2 }),
  'big pucks, deep zones': sanitizeTuning({ ...TUNING, puckRFrac: 0.09, zone3Frac: 0.26, zone2Frac: 0.26 }),
  'long table': sanitizeTuning({ ...TUNING, view3d: 2 }),
};
const LONG_T = TUNINGS['long table'];

// ---------------------------------------------------------------------------
// Helpers

/** Random resting pucks, legally placed: past the far foul line, on the board, not overlapping. */
function randomPucks(geo, rnd, n) {
  const pucks = [];
  let id = 1;
  let tries = 0;
  while (pucks.length < n && tries++ < 400) {
    const x = geo.x0 + geo.r + rnd() * (geo.x1 - geo.x0 - 2 * geo.r);
    const y = geo.y0 + rnd() * (geo.farFoulY - geo.r - geo.y0);
    if (pucks.some((p) => (p[2] - x) ** 2 + (p[3] - y) ** 2 < 4.2 * geo.r * geo.r)) continue;
    pucks.push([id++, rnd() < 0.5 ? 0 : 1, x, y, 0, 0, ST.REST, 0]);
  }
  return pucks;
}

/** A match state with k shots already taken, random scores. Returns { ms, seat }. */
function randomMatch(rnd, target = 15) {
  const m = createMatch({ target, firstSeat: rnd() < 0.5 ? 0 : 1, rule: rnd() < 0.5 ? 'difference' : 'table' });
  m.scores = [Math.floor(rnd() * target), Math.floor(rnd() * target)];
  const k = Math.floor(rnd() * 8);
  for (let i = 0; i < k; i++) m.onShot(m.nextSeat());
  return { ms: m.getState(), seat: m.nextSeat() };
}

function legal(shot, geo, raw) {
  const tun = playTuning(raw); // the limits the flick and the sim play with (the long table's are larger)
  const sp = Math.sqrt(shot.vx * shot.vx + shot.vy * shot.vy);
  return (
    [shot.x, shot.y, shot.vx, shot.vy].every(Number.isFinite) &&
    shot.x >= geo.holdMinX &&
    shot.x <= geo.holdMaxX &&
    shot.y === geo.homeY &&
    shot.vy < 0 &&
    -shot.vy > tun.minShotSpeed * 1.02 &&
    sp <= tun.maxSpeed &&
    typeof shot.plan === 'string' &&
    shot.plan.length > 0
  );
}

/** Fire a shot on a fresh sim holding `rows`; return the settled sim. */
function fire(tun, rows, shot, owner) {
  const sim = createSim(CFG, tun);
  sim.setState({ tick: 0, nextId: 500, pucks: rows.map((r) => r.slice()) });
  sim.shoot({ owner, x: shot.x, y: shot.y, vx: shot.vx, vy: shot.vy });
  let n = 0;
  while (sim.moving && n++ < 5000) sim.step();
  sim.settle();
  return sim;
}

const timing = { easy: [], medium: [], hard: [] };
function timed(level, fn) {
  const t0 = performance.now();
  const r = fn();
  timing[level].push(performance.now() - t0);
  return r;
}

// ---------------------------------------------------------------------------
// Legality

for (const [name, tun] of Object.entries(TUNINGS)) {
  const geo = laneGeometry(CFG, tun);
  for (const level of LEVELS) {
    const rnd = mulberry32(7 + level.length);
    let bad = 0;
    let first = null;
    const calls = 300;
    for (let i = 0; i < calls; i++) {
      const pucks = randomPucks(geo, rnd, Math.floor(rnd() * 8));
      const { ms, seat } = randomMatch(rnd, [11, 15, 21][i % 3]);
      let shot;
      try {
        shot = chooseShot({ cfg: CFG, tuning: tun, pucks, seat, match: ms, level, random: rnd });
      } catch (e) {
        shot = { error: e.message };
      }
      if (shot.error || !legal(shot, geo, tun)) {
        bad++;
        if (!first) first = JSON.stringify(shot);
      }
    }
    check(`legal shots: ${level}, ${name} (${calls} calls)`, bad === 0, `${bad} bad, first ${first}`);
  }
}

// ---------------------------------------------------------------------------
// Determinism

{
  const geo = laneGeometry(CFG, BASE);
  for (const level of LEVELS) {
    const rnd = mulberry32(5);
    const pucks = randomPucks(geo, rnd, 5);
    const { ms, seat } = randomMatch(rnd);
    const a = chooseShot({ cfg: CFG, tuning: BASE, pucks, seat, match: ms, level, random: mulberry32(42) });
    const b = chooseShot({ cfg: CFG, tuning: BASE, pucks, seat, match: ms, level, random: mulberry32(42) });
    const c = chooseShot({ cfg: CFG, tuning: BASE, pucks, seat, match: ms, level, random: mulberry32(43) });
    check(`deterministic: ${level}`, JSON.stringify(a) === JSON.stringify(b));
    check(`seed matters: ${level}`, JSON.stringify(a) !== JSON.stringify(c));
  }
}

// ---------------------------------------------------------------------------
// Behaviour, under each scoring rule

for (const rule of RULES) {
  const tag = ` (${rule})`;
  const geo = laneGeometry(CFG, BASE);
  // Easy never knocks, over many tables, including one with an opposing puck in the 3 zone.
  const rnd = mulberry32(11);
  let knocks = 0;
  for (let i = 0; i < 200; i++) {
    const pucks = randomPucks(geo, rnd, Math.floor(rnd() * 8));
    if (i % 4 === 0) pucks.push([99, 1, geo.homeX, geo.zone3Y - geo.r - 5, 0, 0, ST.REST, 0]);
    const { ms, seat } = randomMatch(rnd);
    const s = chooseShot({ cfg: CFG, tuning: BASE, pucks, seat, match: ms, level: 'easy', random: rnd });
    if (s.plan === 'knock') knocks++;
  }
  check('easy never knocks' + tag, knocks === 0, knocks);

  // Hard with the hammer and one opposing puck alone in the 3 zone: knock it off.
  const m = createMatch({ target: 15, firstSeat: 1, rule }); // seat 0 has the hammer
  for (let i = 0; i < 7; i++) m.onShot(m.nextSeat());
  const lone = [[1, 1, geo.homeX + 40, geo.y0 + 0.4 * geo.r, 0, 0, ST.REST, 0]]; // at the very end of the table, hanging over the edge
  const ms = m.getState();
  const s1 = chooseShot({ cfg: CFG, tuning: BASE, pucks: lone, seat: 0, match: ms, level: 'hard', random: mulberry32(1), noError: true });
  check('hard with the hammer knocks a lone puck at the far end' + tag, s1.plan === 'knock', s1.plan);
  const sim1 = fire(BASE, lone, s1, 0);
  check('...and the errorless shot removes that puck' + tag, !sim1.pucks.some((p) => p.id === 1), JSON.stringify(sim1.pucks.map((p) => [p.id, Math.round(p.y)])));

  // A lone puck in the 3 zone proper: hard may knock it or draw past it, but either way the
  // errorless shot must leave the round to hard. It plans for its own release error, so it
  // may take the safer knock that leaves its puck in the 2 zone rather than chase the 3.
  const lone3 = [[1, 1, geo.homeX + 40, geo.zone3Y - geo.r - 6, 0, 0, ST.REST, 0]];
  const s1b = chooseShot({ cfg: CFG, tuning: BASE, pucks: lone3, seat: 0, match: ms, level: 'hard', random: mulberry32(1), noError: true });
  const r1b = scoreRound(BASE && laneGeometry(CFG, BASE), fire(BASE, lone3, s1b, 0).pucks, rule);
  check('hard with the hammer beats a lone 3-zone puck for 2 or more' + tag, r1b.winner === 0 && r1b.points >= 2, `${s1b.plan} ${JSON.stringify(r1b)}`);

  // Empty table: hard's errorless draw stops in the 3 zone (or hangs over the edge).
  const m2 = createMatch({ target: 15, firstSeat: 0, rule });
  const s2 = chooseShot({ cfg: CFG, tuning: BASE, pucks: [], seat: 0, match: m2.getState(), level: 'hard', random: mulberry32(1), noError: true });
  const sim2 = fire(BASE, [], s2, 0);
  const v2 = sim2.pucks.length ? puckValue(sim2.geo, sim2.pucks[0]) : 0;
  check('hard on an empty table draws' + tag, s2.plan === 'draw', s2.plan);
  check('...and its errorless draw stops in the 3 zone or deeper' + tag, v2 >= 3, `value ${v2}`);

  // Match point by a safe draw: 14 of 15, an opposing puck sits in the 1 zone, hard has the last shot.
  const m3 = createMatch({ target: 15, firstSeat: 1, rule });
  for (let i = 0; i < 7; i++) m3.onShot(m3.nextSeat());
  m3.scores = [14, 6];
  const opp1 = [[1, 1, geo.homeX - 120, (geo.zone2Y + geo.farFoulY) / 2, 0, 0, ST.REST, 0]];
  const s3 = chooseShot({ cfg: CFG, tuning: BASE, pucks: opp1, seat: 0, match: m3.getState(), level: 'hard', random: mulberry32(1), noError: true });
  check('hard draws when a safe draw wins the match' + tag, s3.plan === 'draw', s3.plan);
  const sim3 = fire(BASE, opp1, s3, 0);
  const r3 = scoreRound(sim3.geo, sim3.pucks, rule);
  check('...and the draw does score' + tag, r3.winner === 0 && r3.points >= 1, JSON.stringify(r3));
}

// ---------------------------------------------------------------------------
// Matches

/** Plays a full match to `target`; levels[seat] is each seat's bot. Returns the result. */
function playMatch(levels, seed, firstSeat, target = 15, tun = BASE, rule = 'difference') {
  const rnd = mulberry32(seed);
  const sim = createSim(CFG, tun);
  const match = createMatch({ target, firstSeat, rule });
  const stats = { rounds: 0, scoring: 0, points: [0, 0] };
  while (!match.over && stats.rounds < 60) {
    sim.clear();
    while (!match.roundDone) {
      const seat = match.nextSeat();
      const level = levels[seat];
      const shot = timed(level, () =>
        chooseShot({ cfg: CFG, tuning: tun, pucks: sim.getState().pucks, seat, match: match.getState(), level, random: rnd }),
      );
      match.onShot(seat);
      sim.shoot({ owner: seat, x: shot.x, y: shot.y, vx: shot.vx, vy: shot.vy });
      let n = 0;
      while (sim.moving && n++ < 5000) sim.step();
      sim.settle();
    }
    const res = scoreRound(sim.geo, sim.pucks, rule);
    stats.rounds++;
    if (res.points > 0) {
      stats.scoring++;
      stats.points[res.winner] += res.points;
    }
    const { nextFirst } = match.endRound(res);
    if (!match.over) match.nextRound(nextFirst);
  }
  return { winner: match.winner, over: match.over, ...stats };
}

/** n matches of a (seat 0 in even matches) against b, alternating who starts. Returns A's win rate. */
function versus(a, b, n, seed0, tun = BASE, rule = 'difference') {
  let aWins = 0;
  let decided = 0;
  for (let i = 0; i < n; i++) {
    const aSeat = i % 2; // a plays seat 0 in even matches, seat 1 in odd ones
    const levels = aSeat === 0 ? [a, b] : [b, a];
    const r = playMatch(levels, seed0 + i * 7919, (i >> 1) % 2 === 0 ? 0 : 1, 15, tun, rule);
    if (r.over && r.winner !== null) {
      decided++;
      if (r.winner === aSeat) aWins++;
    }
  }
  return { rate: aWins / n, aWins, decided, n };
}

const N = 40;
for (const rule of RULES) {
const tag = ` (${rule})`;
const hardEasy = versus('hard', 'easy', N, 1000, BASE, rule);
console.log(`${rule}: hard vs easy: ${hardEasy.aWins}/${N} (${(hardEasy.rate * 100).toFixed(0)}%)`);
check('hard beats easy in at least 85% of 40 matches' + tag, hardEasy.rate >= 0.85, hardEasy.rate);

const medEasy = versus('medium', 'easy', N, 2000, BASE, rule);
console.log(`${rule}: medium vs easy: ${medEasy.aWins}/${N} (${(medEasy.rate * 100).toFixed(0)}%)`);
check('medium beats easy in at least 70% of 40 matches' + tag, medEasy.rate >= 0.7, medEasy.rate);

const hardMed = versus('hard', 'medium', N, 3000, BASE, rule);
console.log(`${rule}: hard vs medium: ${hardMed.aWins}/${N} (${(hardMed.rate * 100).toFixed(0)}%)`);
check('hard beats medium in at least 60% of 40 matches' + tag, hardMed.rate >= 0.6, hardMed.rate);

{
  let rounds = 0;
  let scoring = 0;
  let pts = 0;
  const M = 20;
  for (let i = 0; i < M; i++) {
    const r = playMatch(['easy', 'easy'], 5000 + i * 31, i % 2, 15, BASE, rule);
    rounds += r.rounds;
    scoring += r.scoring;
    pts += r.points[0] + r.points[1];
  }
  const perRound = pts / rounds;
  const frac = scoring / rounds;
  console.log(`${rule}: easy vs easy over ${M} matches: ${perRound.toFixed(2)} points per round, ${(frac * 100).toFixed(0)}% of rounds score, ${(rounds / M).toFixed(1)} rounds per match`);
  check('easy against itself scores in most rounds' + tag, frac >= 0.6, frac);
  check('...but modestly (about 1 to 3.2 points a round)' + tag, perRound >= 1 && perRound <= 3.2, perRound);
}
}

// ---------------------------------------------------------------------------
// The long table (view3d 2): the computer aims as well as on the short one

{
  // The same plan on both tables: medium's draws over an empty table, with its real release error.
  const zoneRate = (tun) => {
    const geo = laneGeometry(CFG, tun);
    const rnd = mulberry32(77);
    let good = 0;
    const n = 300;
    for (let i = 0; i < n; i++) {
      const s = chooseShot({ cfg: CFG, tuning: tun, pucks: [], seat: 0, match: createMatch().getState(), level: 'medium', random: rnd });
      const sim = fire(tun, [], s, 0);
      if (sim.pucks.length && puckValue(geo, sim.pucks[0]) >= 2) good++;
    }
    return good / n;
  };
  const short = zoneRate(BASE);
  const long = zoneRate(LONG_T);
  console.log(`medium's draws on an empty table that rest in the 2 zone or deeper: short ${(short * 100).toFixed(0)}%, long ${(long * 100).toFixed(0)}%`);
  check('long table: medium draws as well as on the short table (within 10 points)', Math.abs(long - short) <= 0.1, `${short} ${long}`);

  const geo = laneGeometry(CFG, LONG_T);
  const m = createMatch({ target: 15, firstSeat: 1 });
  for (let i = 0; i < 7; i++) m.onShot(m.nextSeat());
  const lone = [[1, 1, geo.homeX + 40, geo.y0 + 0.4 * geo.r, 0, 0, ST.REST, 0]];
  const s1 = chooseShot({ cfg: CFG, tuning: LONG_T, pucks: lone, seat: 0, match: m.getState(), level: 'hard', random: mulberry32(1), noError: true });
  const sim1 = fire(LONG_T, lone, s1, 0);
  check('long table: hard with the hammer knocks a lone puck off the far end', s1.plan === 'knock' && !sim1.pucks.some((p) => p.id === 1), s1.plan);
  const s2 = chooseShot({ cfg: CFG, tuning: LONG_T, pucks: [], seat: 0, match: createMatch().getState(), level: 'hard', random: mulberry32(1), noError: true });
  const sim2 = fire(LONG_T, [], s2, 0);
  const v2 = sim2.pucks.length ? puckValue(sim2.geo, sim2.pucks[0]) : 0;
  check('long table: hard\'s errorless draw on an empty table stops in the 3 zone or deeper', s2.plan === 'draw' && v2 >= 3, `${s2.plan} value ${v2}`);

  const NL = 20;
  const he = versus('hard', 'easy', NL, 6000, LONG_T);
  const me = versus('medium', 'easy', NL, 7000, LONG_T);
  console.log(`long table: hard vs easy ${he.aWins}/${NL}, medium vs easy ${me.aWins}/${NL}`);
  check('long table: hard beats easy in at least 85% of 20 matches', he.rate >= 0.85, he.rate);
  check('long table: medium beats easy in at least 65% of 20 matches', me.rate >= 0.65, me.rate);
}

// ---------------------------------------------------------------------------
// Timing

for (const level of LEVELS) {
  const t = timing[level];
  const avg = t.reduce((a, b) => a + b, 0) / Math.max(1, t.length);
  const worst = t.reduce((a, b) => Math.max(a, b), 0);
  console.log(`${level}: ${t.length} calls, average ${avg.toFixed(2)} ms, worst ${worst.toFixed(2)} ms`);
  if (level === 'hard') {
    check('hard averages under 25 ms', avg < 25, avg.toFixed(2));
    check('hard never exceeds 120 ms', worst < 120, worst.toFixed(2));
  }
}

console.log(failures ? `${failures} of ${checks} checks FAILED` : `All ${checks} checks passed`);
process.exit(failures ? 1 : 0);
