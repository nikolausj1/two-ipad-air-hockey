// Headless test for Foosball's physics: the roll, the walls, blocks, kicks, heels, lifted men, passes
// along a rod, squeezes, the seam's crown, the ramps, no tunnelling, determinism, speed and size.
// Run: node tools/recroom-foosball-sim-test.mjs   (exit 1 on a failure)
import { TABLE, MAN, RODS, SIDES, endOf, rodY, goalY } from '../public/recroom/games/foosball/table.js';
import { TUNING as T } from '../public/recroom/games/foosball/tuning.js';
import { DT, REACH, createMatch, step, sin, cos, frontOf, canReach } from '../public/recroom/games/foosball/sim.js';
import { createBot } from '../public/recroom/games/foosball/bot.js';

let checks = 0;
let failed = 0;
function check(ok, msg) {
  checks++;
  if (!ok) failed++;
  console.log((ok ? 'ok   ' : 'FAIL ') + msg);
}

const F = 1 / 60;
const R = TABLE.BALL_R;
const WALL_X = TABLE.W / 2 - R;
const Q = [0, 1, 2, 3];
const UP = 1.2;
const up = () => Q.map(() => ({ s: 0, a: UP }));
const only = (i, s, a) => Q.map((k) => (k === i ? { s, a } : { s: 0, a: UP }));
const speedOf = (b) => Math.hypot(b.vx, b.vy);
const r = (v, d = 2) => v.toFixed(d);

/** A ball in play on a table whose men are all lifted, but for those named in `down`: { host: [i, s, a] }. */
function table(ball, down = {}, gap = 0) {
  const s = createMatch({ gap });
  s.phase = 'play';
  Object.assign(s.ball, { x: 0, y: 0, vx: 0, vy: 0, live: true }, ball);
  for (const side of SIDES) {
    const d = down[side];
    for (const i of Q) {
      const at = d && d[0] === i ? { s: d[1], a: d[2] } : { s: 0, a: UP };
      Object.assign(s.rods[side][i], at);
      Object.assign(s.want[side][i], at);
    }
  }
  return s;
}

/** How deep the ball is inside any man, worked out here from the bar's shape by brute force (metres). */
function inside(s) {
  let deep = 0;
  for (const side of SIDES) {
    for (const i of Q) {
      const rod = s.rods[side][i];
      const f = (s.ball.y - rodY(side, i, s.gap)) * -endOf(side);
      if (Math.abs(f) > 0.08 || Math.abs(rod.a) >= 0.6) continue; // past 0.6 the toe is cut away (see sim.js)
      for (const m of RODS[i].men) {
        const dx = Math.max(0, Math.abs(s.ball.x - m - rod.s) - MAN.W / 2);
        if (dx >= R) continue;
        let d = 1;
        for (let k = 0; k <= 60; k++) {
          const u = ((MAN.LEG - MAN.T / 2) * k) / 60;
          d = Math.min(d, Math.hypot(f - u * Math.sin(rod.a), R - (TABLE.ROD_Z - u * Math.cos(rod.a))));
        }
        deep = Math.max(deep, R - Math.hypot(dx, Math.max(0, d - MAN.T / 2)));
      }
    }
  }
  return deep;
}

// ---- small sums --------------------------------------------------------------------
{
  let worst = 0;
  for (let a = -1.4; a <= 1.4; a += 0.001) worst = Math.max(worst, Math.abs(sin(a) - Math.sin(a)), Math.abs(cos(a) - Math.cos(a)));
  check(worst < 1e-9, `the sim's own sine and cosine are right (off by ${worst.toExponential(1)})`);
  check(Math.abs(frontOf(0) - (R + MAN.T / 2)) < 0.0003, `a hanging man meets the ball ${r(frontOf(0) * 1000, 1)} mm in front of his rod`);
  check(frontOf(MAN.A_CLEAR) === null && frontOf(MAN.A_CLEAR - 0.01) !== null, 'he is clear of it exactly from A_CLEAR on');
}

// ---- the roll and the walls ----------------------------------------------------------
{
  const s = table({ x: 0.3, y: 0, vx: -1 });
  step(s, 0.3, {});
  // dv/dt = -(roll + drag v): exact answer for the speed after 0.3 s
  const want = (1 + T.roll / T.drag) * Math.exp(-T.drag * 0.3) - T.roll / T.drag;
  check(Math.abs(-s.ball.vx - want) < 0.002, `the ball slows as it should (${r(-s.ball.vx, 3)} m/s after 0.3 s, sum says ${r(want, 3)})`);
  let t = 0;
  const q = table({ x: 0, y: 0, vx: 0.8 });
  while (speedOf(q.ball) > 0 && t < 30) (step(q, F, {}), (t += F));
  check(t > 3 && t < 12 && speedOf(q.ball) === 0, `a ball at walking pace rolls to a full stop (${r(t, 1)} s)`);

  const w = table({ x: 0.2, y: 0, vx: 3, vy: 1 });
  const ev = step(w, 0.08, {});
  check(ev.length === 1 && ev[0].k === 'wall' && !ev[0].end && ev[0].speed > 2.8, 'a side wall answers once, with its event');
  check(Math.abs(-w.ball.vx / 3 - T.wall) < 0.05 && w.ball.vy > 0.9, `and gives back ${r(-w.ball.vx / 3)} of the speed`);
  const e = table({ x: 0.2, y: 0.5, vy: 3 });
  const ee = step(e, 0.05, {});
  check(ee.length === 1 && ee[0].end && e.ball.vy < 0 && Math.abs(-e.ball.vy / 3 - T.endWall) < 0.06, 'so does an end wall');
  const p = table({ x: TABLE.GOAL_W / 2 - 0.004, y: 0.45, vy: 4 });
  const pe = step(p, 0.05, {});
  check(pe[0]?.k === 'post' && p.score[1] === 0 && p.ball.vy < 0, 'a post throws the ball back');
}

// ---- blocks --------------------------------------------------------------------------
{
  let through = 0;
  let most = 0;
  let quiet = 0;
  let n = 0;
  for (const v of [0.3, 1, 2, 4, 6, 8, 10, 12]) {
    for (let x = -0.026; x <= 0.0261; x += 0.002) {
      for (const slope of [-0.6, -0.2, 0, 0.2, 0.6]) {
        const s = table({ x: x - slope * 0.06, y: rodY('guest', 1) + 0.06, vx: v * slope, vy: -v }, { guest: [1, 0.12, 0] });
        const v0 = speedOf(s.ball);
        const ev = [];
        let hit = null;
        for (let k = 0; k < 480 * (0.09 / v) && !hit; k++) {
          ev.push(...step(s, DT, {}));
          if (s.last) hit = true;
        }
        step(s, 3 * DT, {});
        n++;
        if (Math.abs(x) < 0.012 && Math.abs(slope) < 0.3) {
          if (!hit || s.ball.vy < 0) through++;
          most = Math.max(most, speedOf(s.ball) / v0);
        }
        if (speedOf(s.ball) > v0 * 1.001) quiet++;
      }
    }
  }
  check(through === 0, `a hanging man stops every ball that meets his face (${n} tried, 0.3 to 12 m/s)`);
  check(most < 0.45, `and takes most of its pace (at most ${r(most)} of it comes back)`);
  check(quiet === 0, 'a still man never adds speed, however it strikes him');
  const s = table({ x: 0, y: rodY('guest', 0) + 0.2, vy: -5 }, { guest: [0, 0, 0] });
  const ev = step(s, 0.5, {}).filter((e) => e.k === 'man');
  check(ev.length === 1 && !ev[0].kick && ev[0].side === 'guest' && ev[0].rod === 0 && ev[0].man === 0, 'a block is one event, and not a kick');
}

// ---- kicks ---------------------------------------------------------------------------
/** Kick a ball `f` in front of the host's attack rod, turning from `from` to `to` at `rate` rad/s. */
function kick({ f = 0.028, x = 0, from = 0, to = 1.2, rate = 1e9, slide = 0, side = 'host', rod = 3, gap = 0 } = {}) {
  const fwd = -endOf(side);
  const s = table({ x, y: rodY(side, rod, gap) + fwd * f }, { [side]: [rod, -slide * 0.03, from] }, gap);
  let a = from;
  let at = -slide * 0.03;
  let best = { v: 0, vx: 0, vf: 0 };
  const ev = [];
  for (let k = 0; k < 30; k++) {
    a = to > a ? Math.min(to, a + rate * F) : Math.max(to, a - rate * F);
    at += slide * F;
    ev.push(...step(s, F, { [side]: only(rod, at, a) }));
    const v = speedOf(s.ball);
    if (v > best.v) best = { v, vx: s.ball.vx, vf: s.ball.vy * fwd };
    if (ev.some((e) => e.k === 'wall' || e.k === 'goal')) break;
  }
  return { ...best, ev, s };
}
{
  const full = kick({ from: -1 });
  const flick = kick({ from: -0.6, rate: 35 });
  const push = kick({ rate: 5, to: 0.8 });
  console.log(`info a soft push ${r(push.v)} m/s, a normal flick ${r(flick.v)} m/s, a full flick ${r(full.v)} m/s`);
  check(full.v >= 7 && full.v <= 9, `a full flick sends the ball at 7 to 9 m/s (${r(full.v)})`);
  check(flick.v > 2.5 && flick.v < 5.5, `a normal flick at 2.5 to 5.5 (${r(flick.v)})`);
  check(push.v > 0.2 && push.v < 0.8, `a slow push is a soft pass (${r(push.v)})`);
  const before = push.s.ball.y;
  step(push.s, 2, {});
  check(before - push.s.ball.y > 0.1 || push.s.ball.y < rodY('host', 3) - TABLE.ROD_GAP, 'which reaches the next rod');
  let last = 0;
  let rising = true;
  for (const rate of [3, 6, 12, 20, 30, 45, 70]) {
    const v = kick({ from: -0.8, rate }).v;
    if (v <= last) rising = false;
    last = v;
  }
  check(rising, 'the faster the foot, the faster the ball');
  const k = full.ev.filter((e) => e.k === 'man');
  check(k.length === 1 && k[0].kick && Math.abs(k[0].speed - full.v) < 0.2, 'a kick is one event with the speed the ball left at');
  check(['guest', 'host'].every((side) => Q.every((rod) => kick({ side, rod, from: -1, x: RODS[rod].men[0] }).vf > 6)), 'every rod of both sides kicks its own way');

  const right = kick({ from: -0.8, rate: 45, slide: 2 });
  const left = kick({ from: -0.8, rate: 45, slide: -2 });
  check(right.vx > 0.8 && left.vx < -0.8 && right.vf > 2, `a sliding rod angles the shot (${r(right.vx)} across, ${r(right.vf)} forward at 2 m/s of slide)`);
  check(Math.abs(kick({ from: -1 }).vx) < 1e-6, 'a straight kick goes straight');
  const edge = kick({ from: -1, x: 0.012 });
  check(edge.vx > 0.3 && edge.vf > 5, `a ball met off the foot's middle goes off to that side (${r(edge.vx / edge.vf)} across for 1 forward)`);

  const heel = kick({ f: -0.028, from: 1, to: -1.2 });
  check(heel.vf < -5, `a foot swung back heels the ball the other way (${r(heel.vf)} m/s)`);
  const wound = kick({ f: -0.02, from: -1, to: 1.2, rate: 60 });
  check(wound.vf > 1, `a ball under the rod is struck forward by a foot that comes down behind it (${r(wound.vf)} m/s)`);

  // The hand's jitter: the same push, its inputs late, doubled up and uneven, stays a push.
  let worst = 0;
  for (let seed = 1; seed < 40; seed++) {
    const s = table({ y: rodY('host', 3) - 0.028 }, { host: [3, 0, 0] });
    for (let j = 1; j < 14; j++) {
      const seen = (seed * j) % 3 === 0 ? j - 1 : j; // every now and then the last input again
      step(s, F, { host: only(3, 0, Math.min(0.8, seen * 5 * F)) });
      worst = Math.max(worst, speedOf(s.ball));
    }
  }
  check(worst < 1, `a jittery slow push is still a soft pass (at most ${r(worst)} m/s)`);
}

// ---- lifted men ------------------------------------------------------------------------
{
  let touched = 0;
  for (const a of [-1.35, -1, -MAN.A_CLEAR, MAN.A_CLEAR, 1, 1.35]) {
    for (const v of [0.4, 2, 12]) {
      for (const x of [-0.03, 0, 0.02]) {
        const s = table({ x, y: rodY('guest', 0) + 0.06, vy: -v }, { guest: [0, 0, a] });
        const ev = step(s, 0.12 / v, {});
        if (s.last || ev.some((e) => e.k === 'man')) touched++;
      }
    }
  }
  check(touched === 0, 'men lifted to A_CLEAR or past it let every ball under');
  const s = table({ y: rodY('guest', 1) + 0.06, x: 0.12, vy: -2 }, { guest: [1, 0, 0.7] });
  step(s, 0.06, {});
  check(!!s.last, 'men lifted only part of the way do not');
}

// ---- along a rod -------------------------------------------------------------------------
{
  const s = table({ x: 0.03, y: rodY('host', 3) }, { host: [3, -0.03, 0] });
  let most = 0;
  for (let k = 1; k < 8; k++) {
    step(s, F, { host: only(3, Math.min(0.1, -0.03 + k * 0.02), 0) });
    most = Math.max(most, s.ball.vx);
  }
  check(most > 0.8 && most < 3 && Math.abs(s.ball.vy) < 0.1, `a man sliding into the ball passes it along his rod (${r(most)} m/s for a 1.2 m/s slide)`);
}

// ---- end stops ---------------------------------------------------------------------------
{
  const s = table({ x: 0.3, y: 0 });
  const ev = [];
  for (let k = 0; k < 60; k++) ev.push(...step(s, F, { host: only(1, 1, UP) }));
  const stops = ev.filter((e) => e.k === 'stop');
  check(stops.length === 1 && stops[0].side === 'host' && stops[0].rod === 1 && stops[0].speed > 1, `a rod thrown at its stop knocks once (${r(stops[0]?.speed || 0)} m/s)`);
  check(s.rods.host[1].s === RODS[1].travel, 'and stays at its travel');
  const m = [];
  for (let k = 0; k < 60; k++) m.push(...step(s, F, { host: only(1, 0.05, UP) }));
  check(m.every((e) => e.k !== 'stop') && Math.abs(s.rods.host[1].s - 0.05) < 1e-6, 'a rod stops where the hand stops, without a knock');
  let vs = 0;
  let va = 0;
  const q = table({ x: 0.3, y: 0 });
  for (let k = 0; k < 400; k++) {
    step(q, DT, { host: up().map((_, i) => ({ s: k % 100 < 50 ? 1 : -1, a: k % 100 < 50 ? 2 : -2 })) });
    for (const o of q.rods.host) (vs = Math.max(vs, Math.abs(o.vs))), (va = Math.max(va, Math.abs(o.va)));
  }
  check(vs <= T.maxSlide + 1e-6 && va <= T.maxTurn + 1e-6, `no hand moves a rod faster than its limits (${r(vs)} m/s, ${r(va, 0)} rad/s)`);
}

// ---- squeezes ------------------------------------------------------------------------------
{
  let most = 0;
  let stuck = 0;
  let n = 0;
  let deep = 0;
  // Between a sliding man and the side wall.
  for (const f of [-0.024, -0.012, -0.004, 0, 0.004, 0.012, 0.024]) {
    for (const v of [0.2, 1, 3, 100]) {
      const y0 = rodY('host', 2) - f;
      const s = table({ x: WALL_X, y: y0 }, { host: [2, 0.02, 0] });
      let at = 0.02;
      let out = null;
      for (let k = 0; k < 240; k++) {
        at = Math.min(0.069, at + v * F);
        step(s, F, { host: only(2, at, 0) });
        most = Math.max(most, speedOf(s.ball));
        deep = Math.max(deep, inside(s));
        if (out === null && Math.abs(s.ball.y - y0) > 0.03) out = k * F;
      }
      n++;
      if (out === null) stuck++;
    }
  }
  check(most < 2.5, `a ball squeezed between a man and the wall comes out calmly (at most ${r(most)} m/s)`);
  check(stuck === 0, `and always comes out, though the hand keeps pushing (${n} squeezes)`);
  check(deep < 1e-4, `and is never pressed into the man (${(deep * 1000).toFixed(3)} mm)`);
}
{
  // Under a foot coming down on it, in the open and at the wall; the hand then goes on pressing.
  let most = 0;
  let stuck = 0;
  let n = 0;
  for (const from of [-1.1, 1.1]) {
    for (let f = -0.058; f <= 0.0581; f += 0.0029) {
      for (const x of [0, 0.02, 0.026]) {
        for (const wall of [false, true]) {
          const s0 = wall ? WALL_X - 0.24 - x : 0;
          if (s0 > RODS[2].travel) continue;
          const bx = wall ? WALL_X : x;
          const s = table({ x: bx, y: rodY('host', 2) - f }, { host: [2, s0, from] });
          let a = from;
          for (let k = 0; k < 90; k++) {
            a = a > 0 ? Math.max(0, a - 6 * F) : Math.min(0, a + 6 * F);
            step(s, F, { host: only(2, s0, a) });
            most = Math.max(most, speedOf(s.ball));
          }
          n++;
          if (Math.abs(s.rods.host[2].a) > 0.001) stuck++;
        }
      }
    }
  }
  check(most < 2, `a foot let down on the ball slips it out calmly (${n} tried, at most ${r(most)} m/s)`);
  check(stuck === 0, 'and always gets down in the end');
}
{
  // Between the feet of two facing rods, both kicking at it over and over.
  let most = 0;
  for (let k = 0; k < 12; k++) {
    const s = table({ x: 0, y: -0.02 + k * 0.0035 });
    for (let j = 0; j < 240; j++) {
      const a = j % 20 < 10 ? 1 : -0.5;
      step(s, F, { host: only(2, 0, a), guest: only(2, 0, a) });
      most = Math.max(most, speedOf(s.ball));
    }
  }
  check(most <= T.maxBall + 1e-6, `two men hacking at the same ball never blow it up (at most ${r(most)} m/s)`);
}

// ---- the crown and the ramps ----------------------------------------------------------------
{
  let rests = 0;
  let n = 0;
  const gap = 0.08;
  for (let y = -0.04; y <= 0.0401; y += 0.005) {
    for (const vy of [-0.3, -0.1, -0.03, 0, 0.03, 0.1, 0.3]) {
      for (const vx of [0, 0.2]) {
        const s = table({ x: 0.1, y, vx, vy }, {}, gap);
        for (let k = 0; k < 600; k++) step(s, F, {});
        n++;
        if (s.phase !== 'play' || Math.abs(s.ball.y) >= gap / 2) continue;
        rests++;
      }
    }
  }
  check(rests === 0, `no slow ball rests under the seam (${n} tried)`);
  const f = table({ y: 0.1, vy: -1 }, {}, gap);
  step(f, 0.3, {});
  check(f.ball.y < -0.1 && f.ball.vy < -0.8, 'a ball with some pace crosses it and hardly slows');
  for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const s = table({ x: sx * WALL_X, y: sy * (goalY('host') - R) });
    let out = false;
    for (let k = 0; k < 400 && !out; k++) {
      step(s, F, {});
      out = canReach(s.ball.x, s.ball.y);
    }
    check(out, `the ramp in corner ${sx > 0 ? '+' : '-'}x ${sy > 0 ? '+' : '-'}y rolls a still ball to where a man can reach it`);
  }
  const fast = table({ x: 0.2, y: 0.4, vx: 3, vy: 3 });
  step(fast, 0.1, {});
  check(speedOf(fast.ball) > 2, 'and does not hold a fast one');
}
{
  // Away from the strip a table with a gap is the same table, moved out by half of it.
  let off = 0;
  for (const gap of [0.05, 0.08, 0.13]) {
    for (const side of SIDES) {
      const go = (g) => {
        const at = endOf(side) * (g / 2);
        const s = table({ x: 0.04, y: rodY(side, 1, g) + endOf(side) * -0.028, vx: 0.1 }, { [side]: [1, -0.08, -0.6] }, g);
        const path = [];
        for (let k = 0; k < 14; k++) (step(s, F, { [side]: only(1, -0.08, k < 4 ? -0.6 : 0.6) }), path.push([s.ball.x, s.ball.y - at]));
        return path;
      };
      const a = go(0);
      const b = go(gap);
      for (let k = 0; k < a.length; k++) if (Math.abs(a[k][1]) > 0.02) off = Math.max(off, Math.hypot(a[k][0] - b[k][0], a[k][1] - b[k][1]));
    }
  }
  check(off < 1e-3, `with a gap or without, the same kick rolls the same way (${(off * 1000).toFixed(3)} mm apart)`);
}

// ---- nothing tunnels, nothing explodes ---------------------------------------------------------
{
  let seed = 7;
  const rand = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) / 16777216;
  let through = 0;
  let deep = 0;
  let out = 0;
  let fast = 0;
  let bad = 0;
  let steps = 0;
  let touches = 0;
  let odd = 0;
  const kinds = new Set(['man', 'wall', 'post', 'stop', 'serve', 'dead', 'goal', 'over']);
  for (let run = 0; run < 120; run++) {
    const gap = run % 3 === 0 ? 0.08 : 0;
    const s = createMatch({ gap, seed: run + 1, target: 1e6 });
    s.since = 100;
    let hands = null;
    const line = goalY('host', gap);
    for (let k = 0; k < 480 * 10; k++) {
      if (k % 8 === 0) {
        // Two mad players: every rod thrown about, often right at the ball.
        const wild = (side) => Q.map((i) => {
          const near = Math.abs(s.ball.y - rodY(side, i, gap)) < 0.1;
          const m = RODS[i].men[Math.floor(rand() * RODS[i].men.length)];
          return { s: near && rand() < 0.5 ? s.ball.x - m : (rand() * 2 - 1) * 0.2, a: (rand() * 2 - 1) * (rand() < 0.5 ? 1.4 : 0.6) };
        });
        if (!hands || rand() < 0.35) hands = { host: wild('host'), guest: wild('guest') };
        // And now and then the ball itself is sent off at the top speed, wherever it is.
        if (s.phase === 'play' && rand() < 0.03) {
          const w = rand() * 6.283;
          s.ball.vx = T.maxBall * Math.cos(w);
          s.ball.vy = T.maxBall * Math.sin(w);
        }
      }
      const was = JSON.parse(JSON.stringify({ b: s.ball, r: s.rods }));
      const ev = step(s, DT, hands);
      steps++;
      for (const e of ev) {
        if (!kinds.has(e.k)) odd++;
        if (e.k === 'man') touches++;
      }
      const b = s.ball;
      if (![b.x, b.y, b.vx, b.vy].every(Number.isFinite)) bad++;
      if (speedOf(b) > T.maxBall + 1e-3) fast++;
      if (s.phase !== 'play' || !was.b.live) continue;
      if (Math.abs(b.x) > WALL_X + 1e-6 || (Math.abs(b.x) > TABLE.GOAL_W / 2 && Math.abs(b.y) > line - R + 1e-6)) out++;
      deep = Math.max(deep, inside(s));
      // Through a man: from one side of his body to the other in one step, while level with him.
      for (const side of SIDES) {
        for (const i of Q) {
          const o = was.r[side][i];
          const p = s.rods[side][i];
          if (Math.abs(o.a) > 0.6 || Math.abs(p.a) > 0.6) continue;
          const y = rodY(side, i, gap);
          const mid = (a) => (MAN.LEG - MAN.T / 2) * Math.sin(a);
          const f0 = (was.b.y - y) * -endOf(side) - mid(o.a);
          const f1 = (b.y - y) * -endOf(side) - mid(p.a);
          for (const m of RODS[i].men) {
            const x0 = was.b.x - m - o.s;
            const x1 = b.x - m - p.s;
            if (f0 * f1 < 0 && Math.abs(x0) < MAN.W / 2 && Math.abs(x1) < MAN.W / 2) through++;
            if (x0 * x1 < 0 && Math.abs(f0) < MAN.T / 2 && Math.abs(f1) < MAN.T / 2) through++;
          }
        }
      }
    }
  }
  check(through === 0, `nothing tunnels: ${steps} steps of wild play at up to 12 m/s, ${touches} touches`);
  check(touches > 2000, 'and the ball was in the thick of it');
  check(out === 0, 'the ball never leaves the table but by a goal');
  check(deep < 5e-4, `the ball is never inside a man (${(deep * 1000).toFixed(3)} mm at worst)`);
  check(fast === 0 && bad === 0, 'it never goes faster than the cap, and every number stays a number');
  check(odd === 0, 'only the events of the contract are sent');
}
{
  // A still ball against a man, a wall and in a corner of the two sends no stream of events.
  const s = table({ x: 0, y: rodY('host', 1) - 0.12, vy: 0.8 }, { host: [1, 0.12, 0] });
  const ev = step(s, 6, {});
  check(ev.filter((e) => e.k === 'man').length <= 2, `a ball that comes to rest on a man is told at most twice (${ev.length})`);
}

// ---- the same everywhere ------------------------------------------------------------------------
{
  const run = (copying, cut = 1) => {
    let s = createMatch({ seed: 5, gap: 0.08 });
    const h = createBot({ side: 'host', level: 'hard', seed: 1 });
    const g = createBot({ side: 'guest', level: 'medium', seed: 2 });
    const all = [];
    for (let k = 0; k < 60 * 90; k++) {
      const input = { host: h.update(s, F), guest: g.update(s, F) };
      if (copying) s = JSON.parse(JSON.stringify(s));
      for (let c = 0; c < cut; c++) all.push(...step(s, F / cut, input));
    }
    return JSON.stringify([s, all]);
  };
  const a = run(false);
  check(a === run(false), 'the same seed and hands give the same match to the last bit');
  check(a === run(true), 'a state sent through JSON before every step plays on exactly alike');
  check(a === run(false, 2), 'and so does one stepped in half frames');
  const s = createMatch();
  step(s, DT * 0.6, {});
  check(s.tick === 0 && s.acc > 0, 'time too short for a step waits in the state');
  step(s, DT * 0.6, {});
  check(s.tick === 1, 'and is used by the next');
  const w = createMatch();
  step(w, F, { host: only(1, 0.1, 0.2) });
  step(w, F, {});
  check(w.want.host[1].s === 0.1 && w.want.guest[1].s === 0, 'a side left out keeps what it last asked for');
  step(w, F, { host: [{ s: 9, a: 9 }, { s: NaN, a: undefined }, null, { s: -9, a: -9 }] });
  check(w.want.host[0].s === RODS[0].travel && w.want.host[3].a === -MAN.A_MAX && w.want.host[1].s === 0.1, 'wild or broken inputs are held to the travel, or left out');
}

// ---- cheap and small -----------------------------------------------------------------------------
{
  const s = createMatch({ seed: 9, target: 1e6 });
  const h = createBot({ side: 'host', level: 'hard', seed: 3 });
  const g = createBot({ side: 'guest', level: 'hard', seed: 4 });
  let spent = 0;
  let worst = 0;
  let size = 0;
  let sum = 0;
  const N = 60 * 120;
  for (let k = 0; k < N; k++) {
    const input = { host: h.update(s, F), guest: g.update(s, F) };
    const t0 = performance.now();
    step(s, F, input);
    const t = performance.now() - t0;
    if (k > 600) (spent += t), (worst = Math.max(worst, t));
    const n = JSON.stringify(s).length;
    size = Math.max(size, n);
    sum += n;
  }
  const ms = spent / (N - 601);
  console.log(`info a 1/60 s frame takes ${ms.toFixed(4)} ms (worst ${worst.toFixed(2)}); the state is ${Math.round(sum / N)} bytes of JSON (at most ${size})`);
  check(ms < 0.3, 'a frame is stepped in well under 0.3 ms');
  check(sum / N < 1400 && size < 1700, 'the state stays around a kilobyte');
}

console.log(`REACH ${r(REACH * 1000, 1)} mm`);
console.log(`${checks - failed} of ${checks} checks passed`);
if (failed) process.exit(1);
