// Headless test for the bowling bot: limits, determinism, scale, and average scores per level
// played through the real sim and rules.
// Run: node tools/recroom-bowling-bot-test.mjs [--games N]
import { TUNING, sanitizeTuning, bowlingGeometry, BALLS, ballSpec } from '../public/recroom/games/bowling/tuning.js';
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

// ---- the ball it chooses ------------------------------------------------------
{
  const geo = bowlingGeometry(CFG, tune);
  const full = geo.pins.map((p) => ({ id: p.id, x: p.x, y: p.y }));
  const few = [geo.pins[6], geo.pins[9]].map((p) => ({ id: p.id, x: p.x, y: p.y }));
  const many = geo.pins.slice(0, 6).map((p) => ({ id: p.id, x: p.x, y: p.y }));
  const lbOf = (b) => BALLS[b].lb;
  const tally = (level, standing, balls, n = 600) => {
    const random = lcg(4242 + n);
    const seen = {};
    let bad = false;
    for (let i = 0; i < n; i++) {
      const s = chooseShot({ geo, tuning: tune, standing, level, random, balls });
      if (!Number.isInteger(s.ball) || s.ball < 0 || s.ball > 5) bad = true;
      seen[s.ball] = (seen[s.ball] || 0) + 1;
    }
    return { seen, bad };
  };
  const lbs = (t) => new Set(Object.keys(t.seen).map((k) => lbOf(Number(k))));
  const tEasy = tally('easy', full);
  check(!tEasy.bad && Object.keys(tEasy.seen).length === 6, 'easy takes any of the six balls');
  const tMed = tally('medium', full);
  check(!tMed.bad && [...lbs(tMed)].sort().join() === '12,16', 'medium takes a 12 or a 16 lb ball and nothing else');
  const tHard1 = tally('hard', full);
  check(!tHard1.bad && [...lbs(tHard1)].join() === '16', 'hard takes a 16 lb ball for a first ball');
  const tMany = tally('hard', many);
  check([...lbs(tMany)].join() === '16', 'hard takes a 16 lb ball for a spare of four pins or more');
  const tFew = tally('hard', few);
  check([...lbs(tFew)].join() === '12', 'hard takes a 12 lb ball for a spare of fewer pins');
  // The rack: only what is on it.
  const only = (level, standing, balls) => {
    const t = tally(level, standing, balls, 300);
    return Object.keys(t.seen).map(Number).sort().join();
  };
  check(only('easy', full, [1, 3]) === '1,3', 'easy chooses only from the balls on the rack');
  check(only('medium', full, [0, 1, 3, 5]) === '3,5', 'medium chooses only a 12 or 16 lb ball from the balls on the rack');
  check(only('hard', full, [0, 2, 3]) === '2,3', 'hard falls back to the 12 lb ball when no 16 lb ball is on the rack');
  check(only('hard', full, [4]) === '4' && only('hard', few, [4]) === '4', 'a single ball on the rack is the one taken');
  check(only('medium', full, [0, 1]) === '0,1', 'medium with only 8 lb balls left takes one of them');
  check(only('hard', full, []) !== '' && only('easy', full, undefined).split(',').length === 6, 'an empty list is treated as no list; undefined is the whole rack');
  check(only('hard', full, [-3, 9, 'x', 4.5, 5]) === '5', 'junk in the list is ignored');

  // Randoms consumed: nine per throw, whatever the rack, level or list.
  let consumed = true;
  for (const level of LEVELS) {
    for (const standing of [full, few, many, []]) {
      let n = 0;
      const rnd = () => (n++, 0.37);
      chooseShot({ geo, tuning: tune, standing, level, random: rnd, balls: [1, 4] });
      if (n !== 9) consumed = false;
    }
  }
  check(consumed, 'the bot consumes exactly nine randoms (eight before the ball choice, the ninth drawn last) per throw');

  // Release speed scales with the ball's speed multiplier, and the shot's ball is returned.
  const same = (level, ball) => {
    const random = () => 0.5; // gauss(0.5, 0.5) is not zero, but identical across balls
    return chooseShot({ geo, tuning: tune, standing: full, level, random, balls: [ball] });
  };
  const a = same('hard', 0);
  const b = same('hard', 2);
  const c = same('hard', 4);
  const sp = (s) => Math.sqrt(s.vx * s.vx + s.vy * s.vy);
  check(a.ball === 0 && b.ball === 2 && c.ball === 4, 'the shot carries the ball chosen');
  const k8 = ballSpec(0, tune).speed;
  const k16 = ballSpec(4, tune).speed;
  check(Math.abs(sp(a) / sp(b) - k8) < 0.01 && Math.abs(sp(c) / sp(b) - k16) < 0.01, `release speed follows the ball (8 lb ${(sp(a) / sp(b)).toFixed(3)}, 16 lb ${(sp(c) / sp(b)).toFixed(3)} of the 12 lb)`);

  // Aimed for its own hook: a full-rack throw of each ball, left to the sim, should be at the pocket.
  const sim = createSim(CFG, tune);
  let off = true;
  for (const ball of [0, 2, 4]) {
    const random = lcg(31);
    let sum = 0;
    let n = 0;
    for (let i = 0; i < 40; i++) {
      sim.rack();
      const s = chooseShot({ geo: sim.geo, tuning: tune, standing: full, level: 'hard', random, balls: [ball] });
      sim.shoot(s);
      let steps = 0;
      let xHead = null;
      while (sim.moving && steps++ < 20 / DT) {
        sim.step();
        if (xHead === null && sim.ball && sim.ball.y <= sim.geo.headY + sim.geo.r) xHead = sim.ball.x;
      }
      if (xHead !== null) {
        sum += Math.abs(xHead - sim.geo.cx);
        n++;
      }
    }
    if (n < 30 || sum / n > 0.9 * (geo.r + geo.pr)) off = false;
  }
  check(off, 'hard: each ball, hook allowed for, reaches the head pin at the pocket (mean within 0.9 R of the middle)');
}

console.log(failures ? `${failures} FAILED` : 'all ok');
process.exit(failures ? 1 : 0);
