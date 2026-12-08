// Headless test for the bowling bot: limits, determinism, scale, and average scores per level
// played through the real sim and rules.
// Run: node tools/recroom-bowling-bot-test.mjs [--games N]
import { TUNING, sanitizeTuning, bowlingGeometry } from '../public/recroom/games/bowling/tuning.js';
import { createSim, DT } from '../public/recroom/games/bowling/sim.js';
import { createMatch } from '../public/recroom/games/bowling/rules.js';
import { chooseShot, LEVELS } from '../public/recroom/games/bowling/bot.js';

const gi = process.argv.indexOf('--games');
const GAMES = gi > 0 ? Number(process.argv[gi + 1]) : 200;
const tune = sanitizeTuning(TUNING);
const CFG = { W: 820, H: 1180, G: 0 };
const BANDS = { easy: [85, 115], medium: [135, 165], hard: [185, 215] };

let failures = 0;
function check(cond, msg) {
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

// ---- games through the real sim and rules -----------------------------------
function playGame(sim, level, random, stats) {
  const match = createMatch({ players: 1, frames: 10 });
  sim.rack();
  let guard = 0;
  while (!match.over && guard++ < 100) {
    const standing = sim.pins.filter((p) => p.st === 1).map((p) => ({ id: p.id, x: p.x, y: p.y }));
    const before = standing.length;
    const shot = chooseShot({ geo: sim.geo, tuning: tune, standing, level, random });
    sim.shoot(shot);
    let gutter = false;
    let steps = 0;
    while (sim.moving && steps++ < 20 / DT) {
      const evs = sim.step();
      for (let i = 0; i < evs.length; i++) if (evs[i].type === 'gutter') gutter = true;
    }
    const fell = before - sim.standing().length;
    const res = match.roll(fell);
    stats.balls++;
    if (gutter) stats.gutters++;
    if (res.ball === 1) {
      stats.firsts++;
      if (res.mark === 'strike') stats.strikes++;
    } else if (res.ball >= 2 && before < 10) {
      stats.seconds++;
      if (res.mark === 'spare') stats.spares++;
    }
    if (res.rerack) sim.rack();
    else sim.sweep();
  }
  return match.scores[0];
}

const means = {};
for (const level of LEVELS) {
  const sim = createSim(CFG, tune);
  const random = lcg(1234 + level.length * 7919);
  const stats = { balls: 0, gutters: 0, firsts: 0, strikes: 0, seconds: 0, spares: 0 };
  let sum = 0;
  let max = 0;
  const t0 = Date.now();
  for (let g = 0; g < GAMES; g++) {
    const sc = playGame(sim, level, random, stats);
    sum += sc;
    if (sc > max) max = sc;
  }
  const mean = sum / GAMES;
  means[level] = mean;
  console.log(
    `${level.padEnd(6)} mean ${mean.toFixed(1)}  best ${max}  strikes ${(100 * stats.strikes / stats.firsts).toFixed(1)}% of first balls` +
      `  spares ${(100 * stats.spares / Math.max(1, stats.seconds)).toFixed(1)}% of second balls  gutters ${(100 * stats.gutters / stats.balls).toFixed(1)}% of balls` +
      `  (${((Date.now() - t0) / 1000).toFixed(0)} s)`,
  );
  const [lo, hi] = BANDS[level];
  check(mean >= lo && mean <= hi, `${level} mean ${mean.toFixed(1)} within ${lo} to ${hi}`);
  if (level === 'hard') check(mean < 230, 'hard mean under 230');
}
check(means.easy < means.medium && means.medium < means.hard, 'levels are ordered');

// ---- limits over odd racks ---------------------------------------------------
{
  const geo = bowlingGeometry(CFG, tune);
  const random = lcg(99);
  const vMin = tune.minShotSpeed * geo.s;
  const vMax = tune.maxSpeed * geo.s;
  let bad = null;
  const kinds = ['full', 'empty', 'corner', 'slid', 'one', 'few'];
  for (const level of LEVELS) {
    for (let i = 0; i < 10000 && !bad; i++) {
      const kind = kinds[i % kinds.length];
      let standing;
      if (kind === 'full') standing = geo.pins.map((p) => ({ ...p }));
      else if (kind === 'empty') standing = [];
      else if (kind === 'corner') {
        const c = random() < 0.5 ? geo.pins[6] : geo.pins[9];
        standing = [{ id: c.id, x: random() < 0.5 ? geo.gx0 : geo.gx1, y: geo.deckY0 + 1 }];
      } else if (kind === 'slid') {
        standing = geo.pins.filter(() => random() < 0.5).map((p) => ({ id: p.id, x: p.x + (random() - 0.5) * 3 * geo.sp, y: p.y + (random() - 0.5) * 3 * geo.sp }));
      } else if (kind === 'one') {
        const p = geo.pins[Math.floor(random() * 10)];
        standing = [{ id: p.id, x: p.x, y: p.y }];
      } else standing = geo.pins.filter(() => random() < 0.25).map((p) => ({ id: p.id, x: p.x, y: p.y }));
      const s = chooseShot({ geo, tuning: tune, standing, level, random });
      const sp = Math.sqrt(s.vx * s.vx + s.vy * s.vy);
      const ok = [s.x, s.y, s.vx, s.vy, s.spin].every(Number.isFinite) &&
        s.x >= geo.holdMinX && s.x <= geo.holdMaxX && Math.abs(s.y - (geo.foulY + 0.5 * geo.r)) < 1e-9 &&
        s.vy < 0 && -s.vy >= vMin - 1e-9 && sp <= vMax + 1e-9 && Math.abs(s.spin) <= 1;
      if (!ok) bad = `${level} ${kind} ${JSON.stringify(s)}`;
    }
  }
  check(!bad, 'every shot finite and inside the limits (10,000 calls per level, odd racks)' + (bad ? ': ' + bad : ''));
}

// ---- determinism and scale -----------------------------------------------------
{
  const geo = bowlingGeometry(CFG, tune);
  const standing = [geo.pins[0], geo.pins[2], geo.pins[5]].map((p) => ({ id: p.id, x: p.x, y: p.y }));
  let same = true;
  for (const level of LEVELS) {
    const a = chooseShot({ geo, tuning: tune, standing, level, random: lcg(5) });
    const b = chooseShot({ geo, tuning: tune, standing, level, random: lcg(5) });
    if (JSON.stringify(a) !== JSON.stringify(b)) same = false;
  }
  check(same, 'the same random sequence gives the same shot');

  const half = bowlingGeometry({ W: 410, H: 590, G: 0 }, tune);
  let scaled = true;
  for (const level of LEVELS) {
    for (const full of [true, false]) {
      const st = (g) => (full ? g.pins : [g.pins[3], g.pins[7]]).map((p) => ({ id: p.id, x: p.x, y: p.y }));
      const a = chooseShot({ geo, tuning: tune, standing: st(geo), level, random: lcg(77) });
      const b = chooseShot({ geo: half, tuning: tune, standing: st(half), level, random: lcg(77) });
      for (const k of ['x', 'y', 'vx', 'vy']) if (Math.abs(b[k] - a[k] / 2) > 1e-6 * Math.max(1, Math.abs(a[k]))) scaled = false;
      if (Math.abs(a.spin - b.spin) > 1e-9) scaled = false;
    }
  }
  check(scaled, 'a half-size world gives shots scaled by one half');
}

console.log(failures ? `${failures} FAILED` : 'all ok');
process.exit(failures ? 1 : 0);
