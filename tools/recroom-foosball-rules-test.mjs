// Headless test for Foosball's rules: serves, goals, own goals, dead balls, the match's end.
// Run: node tools/recroom-foosball-rules-test.mjs   (exit 1 on a failure)
import { TABLE, RODS, SIDES, endOf, other, rodY, goalY } from '../public/recroom/games/foosball/table.js';
import { TUNING as T } from '../public/recroom/games/foosball/tuning.js';
import { DT, REACH, createMatch, step, canReach } from '../public/recroom/games/foosball/sim.js';

let checks = 0;
let failed = 0;
function check(ok, msg) {
  checks++;
  if (!ok) failed++;
  console.log((ok ? 'ok   ' : 'FAIL ') + msg);
}

const F = 1 / 60;
const R = TABLE.BALL_R;
const Q = [0, 1, 2, 3];
const UP = 1.2;
const LIFT = { host: Q.map(() => ({ s: 0, a: UP })), guest: Q.map(() => ({ s: 0, a: UP })) };

/** Put the ball in play, every man lifted unless the state's own rods are to stay. */
function put(s, ball, last = null) {
  s.phase = 'play';
  s.still = s.lain = 0;
  s.last = last;
  s.kick = s.hit = null;
  Object.assign(s.ball, { x: 0, y: 0, vx: 0, vy: 0, live: true }, ball);
  for (const side of SIDES) for (const r of s.rods[side]) Object.assign(r, { s: 0, a: UP, vs: 0, va: 0 });
  return s;
}
function until(s, k, input = LIFT, most = 20) {
  const all = [];
  for (let t = 0; t < most; t += F) {
    const ev = step(s, F, input);
    all.push(...ev);
    if (ev.some((e) => e.k === k)) break;
  }
  return { all, e: all.find((e) => e.k === k) };
}

// ---- a new match ------------------------------------------------------------------------
{
  const s = createMatch();
  check(s.phase === 'serve' && s.server === 'host' && s.target === 5 && s.score.join() === '0,0' && !s.ball.live && s.gap === 0, 'a match begins with a serve to the host, first to 5');
  const g = createMatch({ first: 'guest', target: 7, gap: 0.08, seed: 3 });
  check(g.server === 'guest' && g.target === 7 && g.gap === 0.08, 'or as it is told');
  for (const k of ['t', 'gap', 'phase', 'score', 'target', 'server', 'ball', 'rods', 'want', 'last', 'goal', 'winner', 'n']) if (!(k in s)) check(false, `the state has ${k}`);
  check(SIDES.every((side) => s.rods[side].length === 4 && s.want[side].length === 4 && 'vs' in s.rods[side][0] && 'va' in s.rods[side][0]), 'the state has every field of the contract');
}

// ---- the serve -----------------------------------------------------------------------------
for (const gap of [0, 0.08]) {
  for (const first of SIDES) {
    const s = createMatch({ first, gap });
    const { all, e } = until(s, 'serve');
    check(all.length === 1 && e.to === first && Math.abs(s.t - T.servePause) < 0.03 && s.phase === 'play' && s.ball.live, `gap ${gap}: the ball rolls in to the ${first} after the pause`);
    const side = endOf(first);
    check(Math.abs(e.x) === TABLE.W / 2 - R && e.y * side > gap / 2 && e.y * side < gap / 2 + 0.03, 'from a side wall, just on the server\'s side of the halfway strip');
    const line = rodY(first, 2, gap);
    let over = false;
    for (let t = 0; t < 3 && !over; t += F) {
      step(s, F, LIFT);
      over = Math.abs(s.ball.y - line) < REACH - 0.01;
    }
    check(over && Math.hypot(s.ball.vx, s.ball.vy) < 0.8, 'and rolls slowly to the server\'s midfield rod');
  }
}
{
  // Whatever the wall and the luck of the roll, the server's men can always get to it, and the others cannot.
  let lost = 0;
  let theirs = 0;
  const walls = [];
  for (let seed = 1; seed < 40; seed++) {
    const s = createMatch({ seed, first: seed % 2 ? 'host' : 'guest', gap: seed % 3 ? 0 : 0.08 });
    const { e } = until(s, 'serve');
    if (seed === 1) walls.push(e.x);
    let got = false;
    for (let t = 0; t < 4 && !got; t += F) {
      step(s, F, LIFT);
      const f = (who) => Math.abs(s.ball.y - rodY(who, 2, s.gap));
      if (f(other(e.to)) < REACH && f(e.to) > REACH) theirs++;
      got = f(e.to) < REACH - 0.02;
    }
    if (!got) lost++;
  }
  check(lost === 0 && theirs === 0, 'every serve comes to the server\'s men first');
}

// ---- goals ------------------------------------------------------------------------------------
{
  for (const gap of [0, 0.08]) {
    const s = put(createMatch({ gap }), { x: 0.02, y: -0.4, vy: -4 }, { side: 'host', rod: 3, man: 1 });
    const n = s.n;
    let past = null;
    let ev = [];
    while (!ev.length) {
      past = s.ball.y;
      ev = step(s, DT, LIFT);
    }
    const e = ev[0];
    check(e.k === 'goal' && e.to === 'host' && e.by === 'host' && !e.own && e.rod === 3 && e.man === 1, `gap ${gap}: a ball in the guest's goal is the host's, and the man's who shot it`);
    check(-past < -goalY('guest', gap) + R && -s.ball.y >= -goalY('guest', gap) + R - 1e-6, 'it counts when the ball is a radius past the line');
    check(e.score.join() === '1,0' && s.score.join() === '1,0' && Math.abs(e.x - 0.02) < 0.01 && e.speed > 3.5 && s.n === n + 1, 'with the score, the place and the speed');
    check(s.phase === 'goal' && s.goal.to === 'host' && s.goal.rod === 3 && s.server === 'guest' && !s.ball.live, 'the state shows the goal');
    const wait = until(s, 'serve');
    check(wait.e.to === 'guest' && s.t > T.goalPause + T.servePause - 0.1 && wait.all.length === 1, 'after the pause the side that was scored on is served');
    check(s.goal === null && s.last === null, 'and the goal is cleared away');
  }
  const own = put(createMatch(), { y: 0.45, vy: 2 }, { side: 'host', rod: 1, man: 0 });
  const o = until(own, 'goal').e;
  check(o.to === 'guest' && o.by === 'host' && o.own && own.score.join() === '0,1', 'a ball a side puts in its own goal is an own goal for the other');
  const wide = put(createMatch(), { x: TABLE.GOAL_W / 2 + 0.01, y: 0.4, vy: 3 });
  check(!until(wide, 'goal', LIFT, 0.5).e, 'a ball beside the mouth is not a goal');
  const lone = put(createMatch(), { y: 0.45, vy: 2 });
  const l = until(lone, 'goal').e;
  check(l.to === 'guest' && l.by === 'guest' && !l.own && l.rod === null, 'a ball nobody touched is just a goal');
}
{
  // The guest shoots; the host's goalie gets the edge of his foot to it and it still goes in.
  let brushed = null;
  for (let x = 0.02; x < 0.034 && !brushed; x += 0.0005) {
    const s = put(createMatch(), { x, y: rodY('guest', 3) + 0.028 });
    Object.assign(s.rods.guest[3], { s: x, a: -1 });
    Object.assign(s.rods.host[0], { s: 0, a: 0 });
    const all = [];
    for (let k = 0; k < 40 && s.phase === 'play'; k++) {
      all.push(...step(s, F, { host: Q.map((i) => ({ s: 0, a: i ? UP : 0 })), guest: Q.map((i) => ({ s: i === 3 ? x : 0, a: i === 3 ? 1 : UP })) }));
    }
    const g = all.find((e) => e.k === 'goal');
    if (g && all.some((e) => e.k === 'man' && e.side === 'host')) brushed = g;
  }
  check(brushed && brushed.to === 'guest' && brushed.by === 'guest' && !brushed.own && brushed.rod === 3, 'a shot the goalie only got a touch to is still the shooter\'s goal');
}
{
  // The real thing: a man kicks it in.
  for (const side of SIDES) {
    const s = put(createMatch(), { x: 0, y: rodY(side, 3) - endOf(side) * 0.028 });
    Object.assign(s.rods[side][3], { s: 0, a: -1 });
    const { all, e } = until(s, 'goal', { [side]: Q.map((i) => ({ s: 0, a: i === 3 ? 1 : UP })), [other(side)]: LIFT.host }, 1);
    check(e && e.by === side && !e.own && all[0].k === 'man' && all[0].kick, `the ${side}'s attacker shoots and scores`);
  }
}

// ---- serves through a match ----------------------------------------------------------------------
{
  const s = createMatch({ first: 'guest', target: 4 });
  const walls = [];
  const to = [];
  const n = [];
  const scorers = ['host', 'host', 'guest', 'host', 'guest', 'host'];
  let end = null;
  for (const who of scorers) {
    const { e } = until(s, 'serve');
    walls.push(Math.sign(e.x));
    to.push(e.to);
    n.push(s.n);
    put(s, { y: endOf(who) * -0.45, vy: endOf(who) * -4 }, { side: who, rod: 3, man: 0 });
    end = until(s, 'goal');
  }
  check(to.join() === 'guest,guest,guest,host,guest,host', 'each serve goes to the side that was scored on');
  check(walls.every((w, i) => !i || w === -walls[i - 1]), 'from the two walls in turn');
  check(n.every((v, i) => v === 2 * i + 1), 'n counts the serves and the goals');
  const over = end.all.find((e) => e.k === 'over');
  check(over && over.winner === 'host' && over.score.join() === '4,2' && s.phase === 'over' && s.winner === 'host' && s.goal.to === 'host', 'the match ends at the target, the goal still shown');
  check(end.all.findIndex((e) => e.k === 'goal') < end.all.findIndex((e) => e.k === 'over'), 'the goal is told before the end');
  const after = [];
  for (let k = 0; k < 600; k++) after.push(...step(s, F, LIFT));
  check(after.length === 0 && s.phase === 'over' && s.score.join() === '4,2', 'and nothing happens after it');
  step(s, 0.5, { host: Q.map(() => ({ s: 0.05, a: 0 })) });
  check(Math.abs(s.rods.host[1].s - 0.05) < 1e-4, 'though the rods still answer the hands');
  const one = createMatch({ target: 5 });
  one.score = [4, 4];
  put(one, { y: 0.45, vy: 4 });
  check(until(one, 'over').e?.winner === 'guest', 'there is no win by two');
}

// ---- dead balls ----------------------------------------------------------------------------------
{
  const mid = (rodY('host', 1) + rodY('guest', 3)) / 2;
  for (const y of [mid, -mid]) {
    const s = put(createMatch(), { x: 0.2, y });
    check(!canReach(0.2, y), 'halfway between two rods nobody can reach the ball');
    const { all, e } = until(s, 'dead');
    check(all.length === 1 && Math.abs(s.t - T.deadTime) < 0.05 && Math.abs(e.y - y) < 1e-6, 'lying there it is dead after a moment');
    check(s.phase === 'serve' && s.server === (y > 0 ? 'host' : 'guest') && s.score.join() === '0,0' && until(s, 'serve').e.to === s.server, 'and is served to the side whose half it lay in');
  }
  const near = put(createMatch(), { x: 0.12, y: rodY('guest', 1) });
  check(canReach(0.12, rodY('guest', 1)) && !until(near, 'dead', LIFT, T.stallTime - 0.1).e, 'a ball a man could reach is left to him for a good while');
  check(until(near, 'dead', LIFT, 0.2).e && near.phase === 'serve' && near.server === 'guest' && near.score.join() === '0,0', 'but not for ever: lying there it is dead too, and served to that side');
  {
    // Under a man who stands still: a hanging foot just behind the ball, and nobody moves.
    const HANG = { host: Q.map(() => ({ s: 0, a: 0 })), guest: Q.map(() => ({ s: 0, a: 0 })) };
    const at = { x: RODS[1].men[0], y: rodY('host', 1) + endOf('host') * -0.03 };
    const held = put(createMatch(), at);
    for (const side of SIDES) for (const r of held.rods[side]) r.a = 0;
    const e = until(held, 'dead', HANG).e;
    check(e && held.t >= T.stallTime - 0.02 && held.t < T.stallTime + 3 && held.server === 'host', `a ball at the feet of a man who never moves is served again (${held.t.toFixed(1)} s)`);
    // The same ball nudged now and then keeps its time from running out.
    const moved = put(createMatch(), { x: 0.12, y: rodY('guest', 1) });
    let died = false;
    for (let t = 0, k = 0; t < 3 * T.stallTime; t += F, k++) {
      if (k % 300 === 299) moved.ball.vx = k % 600 === 299 ? 0.08 : -0.08;
      if (step(moved, F, LIFT).some((v) => v.k === 'dead')) died = true;
    }
    check(!died && canReach(moved.ball.x, moved.ball.y), 'one that keeps moving is not');
    // The time lain is part of the state: a copy sent across half way goes on the same.
    const a = put(createMatch(), { x: 0.12, y: rodY('guest', 1) });
    until(a, 'dead', LIFT, 5);
    const b = JSON.parse(JSON.stringify(a));
    until(a, 'dead');
    until(b, 'dead');
    check(JSON.stringify(a) === JSON.stringify(b) && a.phase === 'serve', 'and a copy made while it lies there dies at the same moment');
  }
  const slow = put(createMatch(), { x: -0.3, y: mid, vx: 0.3 });
  const d = until(slow, 'dead');
  check(d.e && slow.t > T.deadTime + 0.5, 'a ball still rolling is not dead yet');
  const wing = put(createMatch(), { x: 0.25, y: 0.48 });
  let got = false;
  for (let t = 0; t < 6 && !got; t += F) {
    step(wing, F, LIFT);
    got = wing.phase === 'play' && canReach(wing.ball.x, wing.ball.y);
  }
  check(got, 'a ball beside the goalie, out of everybody\'s reach, rolls back to the defenders');
  // Nowhere on the table is a still ball left for good.
  let left = 0;
  let n = 0;
  for (const gap of [0, 0.08]) {
    for (let x = -0.32; x <= 0.32; x += 0.04) {
      for (let y = -0.58 - gap / 2; y <= 0.58 + gap / 2; y += 0.0233) {
        const s = put(createMatch({ gap }), { x, y });
        for (let t = 0; t < 14 && s.phase === 'play'; t += F) step(s, F, LIFT);
        n++;
        if (s.phase === 'play' && !canReach(s.ball.x, s.ball.y, gap)) left++;
      }
    }
  }
  check(left === 0, `from ${n} places a still ball ends up in some man's reach or is served again`);
}
{
  // The guest's device runs a received state forward: the copy must not touch the original.
  const s = createMatch();
  until(s, 'serve');
  const before = JSON.stringify(s);
  const copy = JSON.parse(before);
  step(copy, 0.05, LIFT);
  check(JSON.stringify(s) === before && copy.t > s.t, 'stepping a copy leaves the original alone');
}

console.log(`${checks - failed} of ${checks} checks passed`);
if (failed) process.exit(1);
