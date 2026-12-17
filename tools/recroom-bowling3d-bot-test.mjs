// Headless test for the computer player on the 3D lane (sim3d.js): average scores per level,
// played through the 3D sim and the real rules, against the same bands as the classic lane's.
// Run: node tools/recroom-bowling3d-bot-test.mjs [--games N]
import { TUNING, sanitizeTuning } from '../public/recroom/games/bowling/tuning.js';
import { createSim, DT, PIN } from '../public/recroom/games/bowling/sim3d.js';
import { createMatch } from '../public/recroom/games/bowling/rules.js';
import { chooseShot, LEVELS } from '../public/recroom/games/bowling/bot.js';

const gi = process.argv.indexOf('--games');
const GAMES = gi > 0 ? Number(process.argv[gi + 1]) : 40;
const tune = sanitizeTuning(TUNING);
const CFG = { W: 820, H: 1180, G: 0 };
// The classic lane's bands (recroom-bowling-bot-test.mjs), a little wider: fewer games here, and real pins.
const BANDS = { easy: [80, 120], medium: [130, 170], hard: [180, 220] };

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

function playGame(sim, level, random, stats) {
  const match = createMatch({ players: 1, frames: 10 });
  sim.rack();
  let guard = 0;
  while (!match.over && guard++ < 100) {
    const standing = sim.pins.filter((p) => p.st === PIN.UP).map((p) => ({ id: p.id, x: p.x, y: p.y }));
    const before = standing.length;
    const shot = chooseShot({ geo: sim.geo, tuning: tune, standing, level, random, lane: '3d' });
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
      `  (${GAMES} games, ${((Date.now() - t0) / 1000).toFixed(0)} s)`,
  );
  const [lo, hi] = BANDS[level];
  check(mean >= lo && mean <= hi, `3D lane: ${level} mean ${mean.toFixed(1)} within ${lo} to ${hi}`);
}
check(means.easy < means.medium && means.medium < means.hard, '3D lane: the levels are ordered');

console.log(`\n${failures ? failures + ' FAILED' : 'all bowling 3D bot checks passed'}`);
process.exit(failures ? 1 : 0);
