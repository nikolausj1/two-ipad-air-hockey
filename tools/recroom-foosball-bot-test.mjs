// Headless test for Foosball's computer: each level against the next, a simple scripted player against
// easy, medium and hard, how many goals are own goals, and that it plays with a person's hands.
// Run: node tools/recroom-foosball-bot-test.mjs [matches]   (exit 1 on a failure; two to three minutes)
import { MAN, RODS, endOf, rodY } from '../public/recroom/games/foosball/table.js';
import { TUNING as T } from '../public/recroom/games/foosball/tuning.js';
import { createMatch, step, clamp } from '../public/recroom/games/foosball/sim.js';
import { createBot } from '../public/recroom/games/foosball/bot.js';

let checks = 0;
let failed = 0;
function check(ok, msg) {
  checks++;
  if (!ok) failed++;
  console.log((ok ? 'ok   ' : 'FAIL ') + msg);
}

const F = 1 / 60;
const LEVELS = ['easy', 'medium', 'hard', 'impossible'];
const N = Math.max(4, Number(process.argv[2]) || 40);

/**
 * The simplest player there is: every rod's nearest man follows the ball at 0.8 m/s, and kicks when it
 * is in front of him. A ball stuck behind his men he lifts over and strikes at after a while. No aim, no plan.
 */
function follower(side) {
  const fwd = -endOf(side);
  const hands = RODS.map(() => ({ s: 0, a: 0, kick: 0, back: 0, behind: 0 }));
  return {
    update(st, dt) {
      const b = st.ball;
      return hands.map((h, i) => {
        const { men, travel } = RODS[i];
        let best = 9;
        let to = 0;
        for (const m of men) {
          const s = clamp(b.x - m, -travel, travel);
          const cost = Math.abs(b.x - m - s) * 20 + Math.abs(s - h.s);
          if (cost < best) (best = cost), (to = s);
        }
        h.s += clamp(to - h.s, -0.8 * dt, 0.8 * dt);
        const f = (b.y - rodY(side, i, st.gap)) * fwd;
        h.behind = f > -0.058 && f < 0.01 ? h.behind + dt : 0;
        if (h.behind > 1.2) (h.behind = -0.3), (h.back = 0.35);
        let a = 0;
        if (h.back > 0) {
          h.back -= dt;
          a = -1;
          if (h.back <= 0) h.kick = 0.25;
        } else if (h.kick > 0) {
          h.kick -= dt;
          a = h.kick > 0.1 ? 1 : 0;
        } else if (f > 0 && f < 0.058 && men.some((m) => Math.abs(b.x - m - h.s) < 0.02)) h.kick = 0.25;
        h.a += clamp(a - h.a, -20 * dt, 20 * dt);
        return { s: h.s, a: h.a };
      });
    },
  };
}
const player = (who, side, seed) => (who === 'script' ? follower(side) : createBot({ side, level: who, seed }));

function match(host, guest, seed, gap) {
  const h = player(host, 'host', seed);
  const g = player(guest, 'guest', seed + 999);
  const s = createMatch({ seed, gap, first: seed % 4 < 2 ? 'host' : 'guest' });
  const n = { own: { host: 0, guest: 0 }, dead: 0, kick: 0 }; // own: goals each side's men put into their own goal
  while (s.phase !== 'over' && s.t < 1500) {
    for (const e of step(s, F, { host: h.update(s, F), guest: g.update(s, F) })) {
      if (e.k === 'goal' && e.own) n.own[e.by]++;
      if (e.k === 'dead') n.dead++;
      if (e.k === 'man' && e.kick) n.kick++;
    }
  }
  return { s, n };
}

/** `a` against `b` over N matches, changing ends. */
function series(a, b, count = N) {
  const r = { won: 0, lost: 0, open: 0, goals: [0, 0], t: 0, own: [0, 0], dead: 0, kick: 0 };
  for (let k = 0; k < count; k++) {
    const swap = k % 2 === 1;
    const { s, n } = swap ? match(b, a, k * 31 + 7, k % 3 ? 0 : 0.08) : match(a, b, k * 31 + 7, k % 3 ? 0 : 0.08);
    const me = swap ? 1 : 0;
    r.goals[0] += s.score[me];
    r.goals[1] += s.score[1 - me];
    r.t += s.t;
    if (!s.winner) r.open++;
    else if (s.winner === (swap ? 'guest' : 'host')) r.won++;
    else r.lost++;
    for (const key of ['dead', 'kick']) r[key] += n[key];
    r.own[0] += n.own[swap ? 'guest' : 'host'];
    r.own[1] += n.own[swap ? 'host' : 'guest'];
  }
  r.share = r.won / count;
  const goals = r.goals[0] + r.goals[1];
  const pc = (v) => ((100 * v) / goals).toFixed(1);
  console.log(`info ${a} v ${b}: won ${r.won}, lost ${r.lost}, unfinished ${r.open} of ${count}; goals ${r.goals.join(' to ')}; ${(r.t / goals).toFixed(0)} s a goal, ${((60 * r.dead) / r.t).toFixed(1)} dead balls a minute, own goals ${pc(r.own[0] + r.own[1])}% (${a} ${pc(r.own[0])}%, ${b} ${pc(r.own[1])}%)`);
  // The script knows no better, so only the computer's own goals are held against it.
  const its = r.own[1] + (a === 'script' ? 0 : r.own[0]);
  check(its / goals < 0.08, `${a} v ${b}: few of the goals are the computer's own goals (${pc(its)}%)`);
  check(r.open <= count * 0.05, `${a} v ${b}: the matches come to an end`);
  return r;
}

// ---- each level against the next ------------------------------------------------------------
for (let i = 1; i < LEVELS.length; i++) {
  const r = series(LEVELS[i], LEVELS[i - 1]);
  check(r.share >= 0.7 && r.share <= 0.95, `${LEVELS[i]} beats ${LEVELS[i - 1]} most of the time, not always (${(100 * r.share).toFixed(0)}%)`);
}

// ---- a simple player --------------------------------------------------------------------------
{
  const e = series('script', 'easy');
  check(e.share >= 0.75, `a player who only follows the ball and kicks beats easy (${(100 * e.share).toFixed(0)}%)`);
  check(e.goals[1] / N >= 1 && e.goals[1] / N <= 2.6 && e.lost > 0, `but easy scores (${(e.goals[1] / N).toFixed(1)} a match) and now and then wins (${e.lost} of ${N})`);
  const m = series('script', 'medium');
  check(m.share >= 0.35 && m.share <= 0.65, `is about even with medium (${(100 * m.share).toFixed(0)}%)`);
  const h = series('script', 'hard');
  check(h.lost / N >= 0.8, `and loses to hard (${((100 * h.lost) / N).toFixed(0)}%)`);
}

// ---- a person's hands ---------------------------------------------------------------------------
for (const level of LEVELS) {
  const L = T.bot[level];
  const s = createMatch({ seed: 12, target: 1e6 });
  const h = createBot({ side: 'host', level, seed: 3 });
  const g = createBot({ side: 'guest', level, seed: 4 });
  const other = JSON.stringify(s);
  h.update(s, F);
  check(JSON.stringify(s) === other, `${level}: it only looks at the state`);
  let old = null;
  let fast = 0;
  let turn = 0;
  let out = 0;
  let apart = 0;
  for (let k = 0; k < 60 * 120; k++) {
    const p = g.update(s, F);
    if (p.length !== 4 || !p.every((o) => Number.isFinite(o.s) && Number.isFinite(o.a))) out++;
    p.forEach((o, i) => {
      if (Math.abs(o.s) > RODS[i].travel + 1e-9 || Math.abs(o.a) > MAN.A_MAX) out++;
      if (old) (fast = Math.max(fast, Math.abs(o.s - old[i].s) / F)), (turn = Math.max(turn, Math.abs(o.a - old[i].a) / F));
    });
    if (new Set(p.map((o) => o.a.toFixed(2))).size > 1) apart++;
    old = p;
    step(s, F, { host: h.update(s, F), guest: p });
  }
  check(out === 0, `${level}: its hands stay within the rods' travel`);
  check(fast <= L.slide + 1e-6 && turn <= Math.max(L.turn, 22) + 1e-6, `${level}: and within its own speed (${fast.toFixed(1)} m/s, ${turn.toFixed(0)} rad/s)`);
  check(apart > 60, `${level}: it works its rods one by one`);
}
{
  // It cannot answer what it has not seen yet: two matches the same but for a shot; when do its hands first differ?
  const first = (level) => {
    const go = (shoot) => {
      const s = createMatch({ seed: 1 });
      const g = createBot({ side: 'guest', level, seed: 5 });
      const hands = [];
      s.phase = 'play';
      Object.assign(s.ball, { x: 0, y: 0.15, live: true });
      for (let k = 0; k < 150; k++) {
        if (k === 60 && shoot) Object.assign(s.ball, { vx: 0.9, vy: -1.2 });
        const p = g.update(s, F);
        hands.push(JSON.stringify(p));
        step(s, F, { guest: p });
      }
      return hands;
    };
    const a = go(false);
    const b = go(true);
    return (a.findIndex((p, k) => p !== b[k]) - 60) * F;
  };
  const late = LEVELS.map(first);
  check(LEVELS.every((l, i) => late[i] >= T.bot[l].react - F - 1e-9 && late[i] < T.bot[l].react + 2 * T.bot[l].look + 2 * F), `no level answers a shot before it can have seen it (${late.map((v) => v.toFixed(2)).join(', ')} s)`);
}
{
  const run = (seed) => JSON.stringify(match('hard', 'medium', seed, 0).s);
  check(run(7) === run(7) && run(7) !== run(8), 'the same seed plays the same match, another seed another');
}

console.log(`${checks - failed} of ${checks} checks passed`);
if (failed) process.exit(1);
