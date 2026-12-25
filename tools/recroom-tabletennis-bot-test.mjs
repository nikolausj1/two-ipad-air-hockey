// Headless test for Ping Pong's computer player: a person's hand, and each level against the next.
// Run: node tools/recroom-tabletennis-bot-test.mjs   (exit 1 on a failure)
import { COURT } from '../public/recroom/games/tabletennis/court.js';
import { TUNING as T } from '../public/recroom/games/tabletennis/tuning.js';
import { createMatch, step } from '../public/recroom/games/tabletennis/sim.js';
import { createBot } from '../public/recroom/games/tabletennis/bot.js';

let checks = 0;
let failed = 0;
function check(ok, msg) {
  checks++;
  if (ok) return;
  failed++;
  console.log("FAIL " + msg);
}

const F = 1 / 60;
const LEVELS = ['easy', 'medium', 'hard', 'impossible'];

/** A plain human stand-in: keeps level with the ball at a walking pace and pushes it back up the middle. */
function returner() {
  let x = 0;
  return {
    update(s, dt) {
      if (s.phase === 'serve' && s.server === 'host') return { x: 0, y: 1.6, vx: 0, vy: s.since > 0.6 ? -1.5 : 0 };
      const want = s.need === 'host' ? s.ball.x : 0;
      x += Math.max(-2.5 * dt, Math.min(2.5 * dt, want - x));
      return { x, y: 1.65, vx: -0.5 * x, vy: -1.5 };
    },
  };
}
function play(host, guest, points, seed) {
  const h = host === 'returner' ? returner() : createBot({ side: 'host', level: host, seed });
  const g = createBot({ side: 'guest', level: guest, seed: seed + 1000 });
  const s = createMatch({ target: 1e6 });
  const r = { won: [0, 0], strikes: 0, points: 0, why: {} };
  while (r.points < points && s.t < 9000) {
    for (const e of step(s, F, { host: h.update(s, F), guest: g.update(s, F) })) {
      if (e.k !== 'point') continue;
      r.won[e.to === 'host' ? 0 : 1]++;
      r.points++;
      r.strikes += s.rally;
      r.why[e.why] = (r.why[e.why] || 0) + 1;
    }
  }
  r.share = r.won[0] / r.points;
  r.rally = r.strikes / r.points;
  return r;
}

// ---- each level against the one below --------------------------------------------
for (let i = 1; i < 4; i++) {
  const all = [1, 2, 3].map((k) => play(LEVELS[i], LEVELS[i - 1], 200, k * 17));
  const share = all.reduce((a, r) => a + r.share, 0) / all.length;
  const rally = all.reduce((a, r) => a + r.rally, 0) / all.length;
  console.log(`info ${LEVELS[i]} beats ${LEVELS[i - 1]} in ${(share * 100).toFixed(0)}% of points, ${rally.toFixed(1)} strokes a rally ${JSON.stringify(all[0].why)}`);
  check(all.every((r) => r.points === 200 && r.share > 0.6), `${LEVELS[i]} clearly beats ${LEVELS[i - 1]} for every seed (${all.map((r) => r.share.toFixed(2))})`);
  check(rally > 4 && rally < 45, `and the rallies are rallies (${rally.toFixed(1)})`);
}

// ---- easy is easy -------------------------------------------------------------------
for (const l of LEVELS.slice(0, 3)) {
  const r = play('returner', l, 100, 5);
  console.log(`info a steady returner takes ${(r.share * 100).toFixed(0)}% of points from ${l}, ${r.rally.toFixed(1)} strokes a rally`);
  check(r.points === 100 && r.share > 0.6, `a steady player can beat ${l}`);
}

// ---- a person's hand -------------------------------------------------------------------
for (const l of LEVELS) {
  const L = T.bot[l];
  const s = createMatch();
  const h = createBot({ side: 'host', level: l, seed: 3 });
  const g = createBot({ side: 'guest', level: l, seed: 4 });
  let a = null;
  let vmax = 0;
  let amax = 0;
  let jump = 0;
  let out = 0;
  let early = 0;
  let still = null;
  for (let i = 0; i < 60 * 60; i++) {
    const p = g.update(s, F);
    if (a) {
      vmax = Math.max(vmax, Math.hypot(p.vx, p.vy));
      amax = Math.max(amax, Math.hypot(p.vx - a.vx, p.vy - a.vy) / F);
      jump = Math.max(jump, Math.hypot(p.x - a.x - p.vx * F, p.y - a.y - p.vy * F));
    }
    if (Math.abs(p.x) > COURT.REACH_X || p.y > -COURT.REACH_NEAR || p.y < -COURT.REACH_FAR) out++;
    a = p;
    for (const e of step(s, F, { host: h.update(s, F), guest: p })) if (e.k === 'hit' && e.side === 'host') still = { t: s.t, x: e.ball.x };
    if (still && s.t - still.t < L.react - 2 * F && s.need !== 'guest' && s.phase === 'rally' && s.last === 'guest') early++;
  }
  check(vmax <= 6 + 1e-6, `${l}: a limited speed (${vmax.toFixed(1)} m/s)`);
  check(amax < L.accel * T.botFlick * 1.5 + 1, `${l}: a limited push (${amax.toFixed(0)} m/s^2)`);
  check(jump < 1e-6, `${l}: the paddle never jumps`);
  check(out === 0, `${l}: it stays in its reach`);
  check(early === 0, `${l}: it never strikes before it could have read the ball`);
}
{
  const run = (seed) => {
    const s = createMatch();
    const h = createBot({ side: 'host', level: 'medium', seed });
    const g = createBot({ side: 'guest', level: 'easy', seed: seed + 1 });
    for (let i = 0; i < 1800; i++) step(s, F, { host: h.update(s, F), guest: g.update(s, F) });
    return JSON.stringify(s);
  };
  check(run(7) === run(7) && run(7) !== run(8), 'the same seed plays the same match, another seed another');
}

console.log(`${checks - failed} of ${checks} checks passed`);
if (failed) process.exit(1);
