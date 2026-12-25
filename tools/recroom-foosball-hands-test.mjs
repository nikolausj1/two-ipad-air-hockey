// Headless test for Foosball's hands (games/foosball/hands.js): scripted fingers, sampled as a screen samples
// them, go through the hands into the real sim, and the ball's speed is measured.
// Run: node tools/recroom-foosball-hands-test.mjs        (-v prints every shot)
// See docs/rec-room/CONTRACT-foosball.md sections 6 and 12.
import { HANDS, behindOf, cleanHands, createHands, longestOf } from '../public/recroom/games/foosball/hands.js';
import { createMatch, frontOf, step } from '../public/recroom/games/foosball/sim.js';
import { MAN, RODS, endOf, rodY } from '../public/recroom/games/foosball/table.js';

const LOUD = process.argv.includes('-v');
let failures = 0;
let checks = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) failures++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (detail !== undefined ? `  (${detail})` : ''));
}
const BEAT = 1000 / 240;
const mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
const say = (l) => `${Math.min(...l).toFixed(2)} to ${Math.max(...l).toFixed(2)} m/s, ${mean(l).toFixed(2)} on average`;

/** A finger's way: legs of [px to the right, px away from the player, ms], each eased (`bell`) or even. */
function path(legs, { x = 100, y = 900, up = -1, bell = false } = {}) {
  const ends = [];
  let t = 0;
  let px = x;
  let py = y;
  for (const [dx, dy, ms] of legs) {
    ends.push({ t0: t, t1: t + ms, x0: px, y0: py, dx, dy: dy * up });
    t += ms;
    px += dx;
    py += dy * up;
  }
  return {
    ms: t,
    at(q) {
      const l = ends.find((e) => q < e.t1) || ends[ends.length - 1];
      const u = Math.min(1, Math.max(0, (q - l.t0) / Math.max(1e-6, l.t1 - l.t0)));
      const k = bell ? u * u * (3 - 2 * u) : u;
      return [l.x0 + l.dx * k, l.y0 + l.dy * k];
    },
  };
}

/**
 * One hand at a table: a ball lies `ahead` metres off a hanging man of `rod`, every other man of the table is
 * lifted, and a finger goes its way. `hz`: how often the glass is read; `off`: where in that the way begins.
 */
function play({ side = 'host', rod = 3, handles = 2, legs, ahead = 0.004, across = 0, hz = 120, off = 0, bell = false, lift = false, wait = 60, tail = 400, map = {}, small = 1, tuning, ball = true, moving = null, start = null }) {
  const s = createMatch({});
  s.phase = 'play';
  s.server = side;
  const fwd = -endOf(side);
  for (const sd of ['host', 'guest']) for (let i = 0; i < 4; i++) if (sd !== side) s.rods[sd][i].a = s.want[sd][i].a = 1.3;
  Object.assign(s.ball, { x: RODS[rod].men[rod === 0 ? 0 : 1] + across, y: rodY(side, rod) + fwd * (ahead < 0 ? ahead : frontOf(0) + 0.0003 + ahead), live: ball });
  if (moving) Object.assign(s.ball, moving);
  if (start) start(s);
  const hands = createHands({ sides: [side], handles, tuning, small: () => small });
  const name = rod < 2 ? 'def' : 'off';
  const m = { full: 90, fx: side === 'host' ? -1 : 1, up: -1, gain: true, ...map };
  const way = path(legs, { up: m.up, bell });
  const t0 = 1000;
  hands.down(1, side, name, t0, ...way.at(0), m);
  const out = { s, hands, best: 0, at: 0, evs: [], minA: 9, maxA: -9, gone: null };
  let read = t0 + wait + off;
  const last = t0 + wait + way.ms;
  let lifted = false;
  for (let t = t0; t < last + tail; t += BEAT) {
    while (read <= t && read < last + 1000 / hz) {
      hands.move(1, read, ...way.at(read - t0 - wait));
      read += 1000 / hz;
    }
    if (lift && !lifted && t >= last) {
      hands.up(1);
      lifted = true;
    }
    hands.advance(t, { [side]: { rods: s.rods[side], behind: behindOf(s, side) } });
    const w = hands.want(side);
    for (let i = 0; i < 4; i++) if ((handles === 2 || !ball) && ball && i !== rod) w[i].a = 1.3; // the others out of the way
    out.evs.push(...step(s, BEAT / 1000, { [side]: w }));
    const a = s.rods[side][rod].a;
    out.minA = Math.min(out.minA, a);
    out.maxA = Math.max(out.maxA, a);
    const v = s.ball.vy * fwd;
    if (v > out.best + 0.01) Object.assign(out, { best: v, at: t - t0 - wait });
    if (out.gone === null && v > 0.3) out.gone = t - t0 - wait;
    if (out.each) out.each(t);
  }
  return out;
}

/** The same stroke many ways: how the glass is read, where the ball lies, which rod. */
function many(legs, o = {}) {
  const list = [];
  let slowest = 0;
  for (const rod of o.rods || [1, 2, 3]) {
    for (const hz of [60, 120]) {
      for (const off of [0, 3, 6]) {
        for (const ahead of o.ahead || [0, 0.004, 0.01, 0.016]) {
          const r = play({ legs, hz, off, ahead, rod, ...o.play });
          list.push(r.best);
          slowest = Math.max(slowest, r.gone ?? 999);
          if (LOUD) console.log(`     rod ${rod} ${hz} Hz +${off} ms, ball ${ahead * 1000} mm off: ${r.best.toFixed(2)} m/s, away after ${r.gone && r.gone.toFixed(0)} ms`);
        }
      }
    }
  }
  return { list, slowest };
}
const within = (l, lo, hi) => l.filter((v) => v >= lo && v <= hi).length / l.length;

console.log('\nThe kick: the ball’s speed off a hanging man, the finger’s speed over the glass');
for (const v of [150, 200, 300, 400]) {
  const { list } = many([[0, 40, (40 / v) * 1000]]);
  check(`a slow push at ${v} px/s is a soft pass, about 0.5 to 1.5 m/s`, mean(list) >= 0.45 && mean(list) <= 1.5 && within(list, 0.3, 1.8) === 1, say(list));
}
const means = [];
for (const [v, px] of [[800, 40], [800, 80], [1000, 60], [1200, 60], [1500, 40], [1500, 80]]) {
  const { list, slowest } = many([[0, px, (px / v) * 1000]]);
  means.push(mean(list));
  check(`a flick at ${v} px/s over ${px} px is a solid shot, 4 to 6 m/s`, mean(list) >= 4 && mean(list) <= 6 && within(list, 3.5, 7) === 1, `${say(list)}; the ball is off after ${slowest.toFixed(0)} ms at most`);
  check('   and it is off within 70 ms of the finger setting out', slowest <= 70, `${slowest.toFixed(0)} ms`);
}
for (const [v, px] of [[2000, 60], [2500, 80], [3500, 100]]) {
  const { list, slowest } = many([[0, px, (px / v) * 1000]]);
  check(`a hard flick at ${v} px/s is a full shot, about 7 m/s`, mean(list) >= 6.4 && Math.min(...list) >= 5.4, `${say(list)}; off after ${slowest.toFixed(0)} ms at most`);
}
{
  const speeds = [100, 200, 400, 600, 800, 1000, 1500, 2000, 2500].map((v) => mean(many([[0, 60, (60 / v) * 1000]]).list));
  check('a faster finger never makes a slower ball', speeds.every((v, i) => !i || v >= speeds[i - 1] - 0.1), speeds.map((v) => v.toFixed(1)).join(', '));
}
console.log('\nA finger that speeds up and slows down, as real ones do (the peak is 1.5 times the average)');
for (const [avg, lo, hi] of [[600, 3, 6], [900, 4, 6.6], [1400, 5, 7.6]]) {
  const { list } = many([[0, 60, (60 / avg) * 1000]], { play: { bell: true } });
  check(`60 px at ${avg} px/s on average`, mean(list) >= lo && mean(list) <= hi, say(list));
}

console.log('\nA finger that lifts, a small screen, a slanted flick');
{
  const legs = [[0, 40, 40]];
  const held = many(legs).list;
  const lifted = many(legs, { play: { lift: true } }).list;
  check('a flick that leaves the glass kicks as hard as one that stays', Math.abs(mean(held) - mean(lifted)) < 0.3, `${mean(held).toFixed(2)} and ${mean(lifted).toFixed(2)}`);
  const phone = many(legs, { play: { small: 0.88 } }).list;
  check('the same flick on a phone is about as hard, a little harder', mean(phone) >= mean(held) - 0.05 && mean(phone) < mean(held) + 1, `${mean(phone).toFixed(2)} against ${mean(held).toFixed(2)}`);
  const slant = many([[25, 50, 50]]).list;
  check('a flick 25 degrees off straight is a kick too', mean(slant) > 3.5, say(slant));
  const far = many(legs, { play: { map: { up: 1, fx: -1 }, side: 'guest' } }).list;
  check('the far player of two kicks down the screen, just as hard', Math.abs(mean(far) - mean(held)) < 0.3, mean(far).toFixed(2));
}

console.log('\nA wall, a lift, a wind-up');
{
  const calm = play({ legs: [[0, 0, 600]], ball: false });
  check('a still thumb: the men hang straight down', Math.abs(calm.s.rods.host[3].a) < 0.01 && calm.minA > -0.01 && calm.maxA < 0.01);
  const shake = play({ legs: Array.from({ length: 20 }, (_, i) => [i % 2 ? 1 : -1, i % 3 ? 1 : -1.5, 30]), ball: false, tail: 100 });
  check('a trembling thumb hardly moves them', Math.max(-shake.minA, shake.maxA) < 0.3, `${shake.minA.toFixed(2)} to ${shake.maxA.toFixed(2)} rad`);
  const wall = play({ legs: [[0, 0, 400]], ahead: 0.05, moving: { vy: 6 }, wait: 0 });
  check('and stop a ball at 6 m/s', wall.s.ball.y < rodY('host', 3) - 0.02 && Math.hypot(wall.s.ball.vx, wall.s.ball.vy) < 1.6, `${Math.hypot(wall.s.ball.vx, wall.s.ball.vy).toFixed(2)} m/s after`);
  const slide = play({ legs: [[80, 12, 160]], ball: false, tail: 0 });
  check('a slide with a thumb’s arc in it does not tilt them', slide.maxA < 0.1, `${slide.maxA.toFixed(2)} rad`);
  const arc = play({ legs: [[120, 50, 70]], ball: false });
  check('nor is a fast one a kick', arc.maxA < MAN.A_CLEAR, `${arc.maxA.toFixed(2)} rad`);
  const lift = play({ legs: [[0, -35, 120], [0, 0, 1500]], ball: false, tail: 0 });
  check('35 px back lifts the men clear, and they stay up while the thumb stays', lift.s.rods.host[3].a < -MAN.A_CLEAR, `${lift.s.rods.host[3].a.toFixed(2)} rad`);
  const under = play({ legs: [[0, -35, 120], [0, 0, 600]], ahead: 0.6, tail: 0, start: (s) => Object.assign(s.ball, { x: 0, y: rodY('host', 3) + 0.24, vy: -0.8 }) });
  check('a ball from behind rolls under them', under.s.ball.y < rodY('host', 3) - 0.05, `it is ${((rodY('host', 3) - under.s.ball.y) * 100).toFixed(0)} cm past the rod`);
  const quick = [];
  for (const rod of [1, 2, 3]) for (const off of [0, 3, 6]) quick.push(play({ rod, off, legs: [[0, -35, 100], [0, 0, 80], [0, 60, 60]] }).best);
  check('back, and then a 1000 px/s flick: a hard shot', mean(quick) > 4, say(quick));
  const full = [];
  for (const rod of [1, 2, 3]) for (const off of [0, 3, 6]) full.push(play({ rod, off, legs: [[0, -35, 100], [0, 0, 80], [0, 80, 40]] }).best);
  check('and a 2000 px/s one a full shot', mean(full) > 6.4, say(full));
  const go = play({ legs: [[0, -35, 100], [0, 0, 200]], ball: false, lift: true, tail: 500 });
  check('letting go: the men hang again, the slide stays', Math.abs(go.s.rods.host[3].a) < 0.01);
  const twice = play({ legs: [[0, 60, 50], [0, 0, 500]], ball: false, tail: 0 });
  check('after a kick they come down by themselves, the thumb still on', twice.maxA > 1.3 && Math.abs(twice.s.rods.host[3].a) < 0.05, `${twice.s.rods.host[3].a.toFixed(3)} rad`);
  let kicks = 0;
  let was = false;
  const h = createHands({ sides: ['host'] });
  const way = path([[0, 50, 50], [0, -40, 90], [0, 50, 50], [0, -40, 90], [0, 50, 50], [0, 0, 200]]);
  h.down(1, 'host', 'off', 0, ...way.at(0), { full: 90, fx: -1, up: -1 });
  for (let t = 0; t < way.ms; t += BEAT) {
    if (Math.floor(t / 8) !== Math.floor((t - BEAT) / 8)) h.move(1, t, ...way.at(t));
    h.advance(t);
    if (h.kicking('host', 'off') && !was) kicks++;
    was = h.kicking('host', 'off');
  }
  check('three flicks one after the other are three kicks', kicks === 3, kicks);
}

console.log('\nThe ball behind the man');
for (const [name, legs] of [['a flick', [[0, 60, 50]]], ['a pull back', [[0, -50, 60], [0, 0, 100]]]]) {
  let worst = 0;
  for (const rod of [0, 1, 2, 3]) for (const back of [0.026, 0.035, 0.05]) for (const off of [0, 3]) {
    const r = play({ rod, off, legs, ahead: -back, tail: 200 });
    worst = Math.max(worst, ...r.evs.filter((e) => e.k === 'man').map((e) => e.speed));
  }
  check(`${name} does not shoot it at one’s own goal`, worst < 1.2, `${worst.toFixed(2)} m/s at most`);
}

console.log('\nAcross');
{
  const near = play({ legs: [[45, 0, 150]], ball: false });
  check('half a pad’s reach is half the way, for both rods of the handle', [2, 3].every((i) => Math.abs(Math.abs(near.s.rods.host[i].s) - RODS[i].travel / 2) < 0.002), near.s.rods.host.map((r) => r.s.toFixed(3)).join(', '));
  check('the other handle’s rods stay', near.s.rods.host[0].s === 0 && near.s.rods.host[1].s === 0);
  check('right on the host’s screen is world -x', near.s.rods.host[3].s < 0);
  const g = play({ side: 'guest', legs: [[45, 0, 150]], ball: false });
  check('and on the guest’s world +x: right is right for both', g.s.rods.guest[3].s > 0);
  const top = play({ side: 'guest', legs: [[45, 0, 150]], map: { up: 1, fx: -1 }, ball: false });
  check('the far player of two: the men go the way the finger goes on the glass', top.s.rods.guest[3].s < 0);
  // The pad: what the view draws is reach * f; the finger is `x` px from where it began.
  let off = 0;
  const h = createHands({ sides: ['host'] });
  h.down(1, 'host', 'def', 0, 200, 900, { full: 90, fx: -1, up: -1, gain: true });
  for (let i = 1; i <= 90; i++) {
    h.move(1, i * 8, 200 - i, 900);
    h.advance(i * 8);
    off = Math.max(off, Math.abs((h.want('host')[1].s / RODS[1].travel) * 90 - i));
  }
  check('the drawn handle stays under the thumb all the way', off < 0.01, `${off.toFixed(3)} px off at most`);
  for (let i = 91; i <= 150; i++) h.move(1, i * 8, 200 - i, 900);
  h.move(1, 1300, 50 + 30, 900);
  h.advance(1300);
  const back = 1 - h.want('host')[1].s / RODS[1].travel;
  check('60 px past the stop, then 30 back: it comes back after 10', Math.abs(back - 20 / 90) < 0.01, `${(back * 90).toFixed(1)} px`);
  const stay = play({ legs: [[45, 0, 150]], ball: false, lift: true });
  check('letting go leaves the slide', Math.abs(Math.abs(stay.s.rods.host[3].s) - RODS[3].travel / 2) < 0.002);
  check('on the playfield the rod with the longer way follows the finger', longestOf('def') === 1 && longestOf('off') === 3 && longestOf('def', 1) === 1);
}

console.log('\nFingers');
{
  const h = createHands({ sides: ['host', 'guest'] });
  const m = { full: 100, fx: 1, up: -1 };
  h.down(1, 'host', 'def', 0, 100, 900, m);
  h.down(2, 'host', 'def', 10, 200, 900, m);
  h.move(2, 20, 300, 900);
  h.advance(30);
  check('a second finger on a handle does nothing', h.want('host')[1].s === 0);
  h.move(1, 40, 150, 900);
  h.advance(50);
  check('the first goes on', Math.abs(h.want('host')[1].s / RODS[1].travel - 0.5) < 1e-6);
  h.down(3, 'guest', 'off', 60, 100, 100, { ...m, up: 1 });
  h.down(4, 'host', 'off', 60, 500, 900, m);
  h.move(3, 70, 120, 100);
  h.move(4, 70, 460, 900);
  h.advance(80);
  check('four hands at once', Math.abs(h.want('guest')[3].s / RODS[3].travel - 0.2) < 1e-6 && Math.abs(h.want('host')[3].s / RODS[3].travel + 0.4) < 1e-6);
  h.move(2, 1000, 330, 900);
  h.move(2, 1010, 350, 900);
  h.advance(1020);
  check('a palm that has not moved for a while loses the handle to a finger that does', h.want('host')[1].s / RODS[1].travel > 0.6);
  h.clear();
  h.move(1, 1100, 0, 900);
  h.advance(1110);
  check('let go, nothing is held', !h.held('host', 'def') && !h.held('guest', 'off'));
}

console.log('\nA palm on the handle, a second touch');
for (const every of [16, 300]) for (const px of [1, 2.5]) {
  // The palm wobbles on and on; after a second a thumb lands on the same handle and slides to and fro.
  const h = createHands({ sides: ['host'] });
  const m = { full: 100, fx: 1, up: -1 };
  h.down(1, 'host', 'off', 0, 100, 900, m);
  let got = null;
  let kept = true;
  for (let t = 8; t < 4000; t += 8) {
    if (t % every < 8) h.move(1, t, 100 + (Math.floor(t / every) % 2 ? px : 0), 900);
    if (t === 1000) h.down(2, 'host', 'off', t, 300, 900, m);
    if (t > 1000) h.move(2, t, 300 + 60 * Math.sin((t - 1000) / 200), 900);
    h.advance(t);
    const s = Math.abs(h.want('host')[3].s / RODS[3].travel);
    if (got === null && s > 0.15) got = t - 1000;
    if (got !== null && t > 2000 && Math.abs(h.want('host')[3].s / RODS[3].travel - h.want('host')[2].s / RODS[2].travel) > 1e-6) kept = false;
  }
  const at = h.want('host')[3].s;
  h.move(2, 4010, 300 + 60 * Math.sin(15) + 20, 900);
  h.advance(4020);
  check(`a palm that wobbles by ${px} px every ${every} ms gives the handle to a thumb, for good`, got !== null && got <= 500 && kept && h.want('host')[3].s !== at, `after ${got} ms`);
}
for (const [how, way] of [['slowly', (t) => 80 - Math.abs(((t * 0.025) % 320) - 80)], ['to and fro', (t) => 80 * Math.sin(t / 900)], ['fast', (t) => 80 * Math.sin(t / 250)]]) {
  // Two fingers that both move: the rod goes with the first alone, whatever the second does.
  const h = createHands({ sides: ['host'] });
  const m = { full: 100, fx: 1, up: -1 };
  h.down(1, 'host', 'off', 0, 100, 900, m);
  h.down(2, 'host', 'off', 20, 300, 900, m);
  let off = 0;
  for (let t = 8; t < 5000; t += 8) {
    const x = way(t) - way(0);
    h.move(1, t, 100 + x, 900);
    h.move(2, t + 1, 300 - 70 * Math.sin(t / 150), 900);
    h.advance(t + 2);
    off = Math.max(off, Math.abs((h.want('host')[3].s / RODS[3].travel) * 100 - x));
  }
  check(`two moving fingers: the first, going ${how}, keeps the handle`, off < 0.01, `${off.toFixed(3)} px off its way at most`);
}
{
  /** Pulled up, let go, back on the glass after `gap` ms, and then whatever `rest` does; the angle `after` ms on. */
  const again = (gap, after, rest = () => [0, 0]) => {
    const h = createHands({ sides: ['host'] });
    const m = { full: 100, fx: 1, up: -1 };
    h.down(1, 'host', 'off', 0, 100, 800, m);
    const run = (from, to, at) => {
      for (let t = from; t < to; t += 4) {
        if (at && t % 8 === 0) h.move(at.id, t, ...at.xy(t - from));
        h.advance(t);
      }
    };
    run(4, 200, { id: 1, xy: (t) => [100, 800 + Math.min(40, t / 3)] });
    const top = h.want('host')[3].a;
    h.up(1);
    run(200, 200 + gap);
    h.down(2, 'host', 'off', 200 + gap, 150, 830, m);
    run(204 + gap, 200 + gap + after, { id: 2, xy: (t) => [150 + rest(t)[0], 830 + rest(t)[1]] });
    return [top, h.want('host')[3].a];
  };
  for (const gap of [8, 32, 64, 96]) {
    const [top, a] = again(gap, 700);
    check(`a lift, and a new touch after ${gap} ms that rests: the men hang again`, top < -1 && Math.abs(a) < 0.02, `${top.toFixed(2)}, then ${a.toFixed(3)} rad after 0.7 s`);
  }
  check('also when that touch trembles or slides', Math.abs(again(32, 700, (t) => [t / 20, Math.floor(t / 16) % 2])[1]) < 0.06, `${again(32, 700, (t) => [t / 20, Math.floor(t / 16) % 2])[1].toFixed(3)} rad`);
  const [, up] = again(32, 2000, (t) => [0, Math.min(40, t / 3)]);
  check('one that pulls back itself keeps them up', up < -MAN.A_CLEAR, `${up.toFixed(2)} rad`);
}

console.log('\nHandles: One');
{
  const r = play({ handles: 1, rod: 3, legs: [[45, 0, 150], [0, 0, 60], [0, 60, 50]], ball: false, tail: 20 });
  check('one finger slides and turns all four rods', r.s.rods.host.every((q, i) => Math.abs(Math.abs(q.s) - RODS[i].travel / 2) < 0.004 && q.a > 0.5), r.s.rods.host.map((q) => `${q.s.toFixed(3)} ${q.a.toFixed(2)}`).join(', '));
  const l = [];
  for (const rod of [1, 2, 3]) for (const off of [0, 3, 6]) l.push(play({ handles: 1, rod, off, legs: [[0, 60, 60]] }).best);
  check('and kicks as hard', mean(l) > 4 && mean(l) < 6.2, say(l));
  const h = createHands({ sides: ['host'] });
  h.down(1, 'host', 'def', 0, 0, 0, { full: 100, fx: 1, up: -1 });
  h.move(1, 5, 50, 0);
  h.advance(10);
  h.setHandles(1);
  h.advance(15);
  check('changing the setting lets go and moves both handles together', !h.held('host', 'def') && h.want('host')[3].s === RODS[3].travel / 2);
}

console.log('\nThe Tuning panel’s numbers');
{
  check('rubbish is put right', JSON.stringify(cleanHands({ pxPerRad: 'x', flickAt: 1e9, padGain: -3 })) === JSON.stringify({ ...HANDS, flickAt: 1200, padGain: 0.6 }));
  const soft = many([[0, 60, 50]], { play: { tuning: { flickPower: 0.6 } } }).list;
  const std = many([[0, 60, 50]]).list;
  check('Kick strength 0.6 kicks softer', mean(soft) < mean(std) - 0.5, `${mean(soft).toFixed(2)} against ${mean(std).toFixed(2)}`);
  const none = many([[0, 60, 50]], { play: { tuning: { backswing: 0 } } });
  check('without the backswing a shot is weaker, and sooner', mean(none.list) < mean(std) - 0.5, `${mean(none.list).toFixed(2)}, off after ${none.slowest.toFixed(0)} ms at most`);
}

console.log(`\n${checks - failures} of ${checks} checks passed.`);
process.exit(failures ? 1 : 0);
