// Headless test for bowling scoring (rules.js) and the throw input (throw.js).
// Run: node tools/recroom-bowling-rules-test.mjs   (exit 1 on a failure)
import { TUNING, sanitizeTuning, bowlingGeometry } from '../public/recroom/games/bowling/tuning.js';
import { createMatch, FRAME_CHOICES, DEFAULT_FRAMES } from '../public/recroom/games/bowling/rules.js';
import { createThrow } from '../public/recroom/games/bowling/throw.js';
import { createFlick } from '../public/recroom/flick.js';

let failures = 0;
let checks = 0;
function check(cond, msg) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a, b, e = 1e-9) => Math.abs(a - b) <= e;

// ---- scoring -----------------------------------------------------------------

/** Roll a list of pin counts for the seat on turn, returning the results. */
function play(m, list) {
  return list.map((p) => m.roll(p));
}
const solo = (frames = 10) => createMatch({ players: 1, frames });

check(eq(FRAME_CHOICES, [5, 10]) && DEFAULT_FRAMES === 10, 'frame choices are 5 and 10, default 10');

{
  const m = solo(10);
  check(m.max === 300 && m.frame === 1 && m.ball === 1 && m.fresh && !m.over && m.turn === 0, 'a new match: frame 1 ball 1, fresh rack, max 300');
  play(m, Array(12).fill(10));
  check(m.over && m.scores[0] === 300, 'perfect game is 300');
  check(m.sheet(0).every((c, i) => c.cum === (i + 1) * 30), 'perfect game: cum is 30, 60 ... 300');
  const last = m.sheet(0)[9];
  check(eq(last.marks, ['X', 'X', 'X']) && eq(m.sheet(0)[0].marks, ['X']), 'perfect game marks: X per frame, XXX in the tenth');
}
{
  const m = solo(5);
  check(m.max === 150, 'five frames: max 150');
  play(m, Array(7).fill(10));
  check(m.over && m.scores[0] === 150, 'perfect five-frame game is 150');
}
{
  const m = solo(10);
  play(m, Array(10).fill([5, 5]).flat().concat([5]));
  check(m.over && m.scores[0] === 150, 'all spares with a 5 first is 150');
  const s = m.sheet(0);
  check(eq(s[0].marks, ['5', '/']) && eq(s[9].marks, ['5', '/', '5']) && s[9].cum === 150 && s[0].cum === 15, 'all spares: marks 5 / and the fill ball');
}
{
  const m = solo(10);
  play(m, Array(20).fill(0));
  check(m.over && m.scores[0] === 0 && m.sheet(0).every((c) => c.cum === 0 && c.marks.every((k) => k === '-')), 'all gutters is 0, marks are dashes');
}

// A known mixed game, worked by hand (see the numbers below).
//   F1 X   F2 7 /   F3 9 -   F4 X   F5 X   F6 8 1   F7 - /   F8 6 3   F9 X   F10 X 7 3
//   F1 = 10+7+3 = 20          cum  20
//   F2 = 10+9   = 19          cum  39
//   F3 = 9                    cum  48
//   F4 = 10+10+8 = 28         cum  76
//   F5 = 10+8+1  = 19         cum  95
//   F6 = 9                    cum 104
//   F7 = 10+6    = 16         cum 120
//   F8 = 9                    cum 129
//   F9 = 10+10+7 = 27         cum 156
//   F10 = 10+7+3 = 20         cum 176
// Running total after each delivery: pins so far plus the bonuses already earned.
{
  const rolls = [10, 7, 3, 9, 0, 10, 10, 8, 1, 0, 10, 6, 3, 10, 10, 7, 3];
  const running = [10, 24, 30, 48, 48, 58, 78, 102, 104, 104, 114, 126, 129, 139, 159, 173, 176];
  const cums = [20, 39, 48, 76, 95, 104, 120, 129, 156, 176];
  const m = solo(10);
  let ok = true;
  for (let i = 0; i < rolls.length; i++) {
    m.roll(rolls[i]);
    if (m.scores[0] !== running[i]) {
      ok = false;
      console.log(`     after roll ${i + 1}: ${m.scores[0]}, expected ${running[i]}`);
    }
  }
  check(ok, 'mixed game: running total right after every delivery');
  check(m.over && eq(m.sheet(0).map((c) => c.cum), cums), 'mixed game: cumulative total frame by frame');
  check(eq(m.sheet(0).map((c) => c.marks.join('')), ['X', '7/', '9-', 'X', 'X', '81', '-/', '63', 'X', 'X7/']), 'mixed game: marks');

  // cum stays null until the bonus is known.
  const q = solo(10);
  q.roll(10);
  check(q.sheet(0)[0].cum === null && q.scores[0] === 10, 'a strike alone: cum null, running total 10');
  q.roll(7);
  check(q.sheet(0)[0].cum === null && q.scores[0] === 24, 'strike then 7: still pending, running 24');
  q.roll(3);
  let sh = q.sheet(0);
  check(sh[0].cum === 20 && sh[1].cum === null && q.scores[0] === 30, 'strike, 7 /: frame 1 settled at 20, the spare is pending');
  q.roll(9);
  sh = q.sheet(0);
  check(sh[1].cum === 39 && sh[2].cum === null, 'the spare settles at 39 with the next ball; frame 3 is not done');
  q.roll(0);
  check(q.sheet(0)[2].cum === 48, 'open frame settles at once');
  check(q.sheet(0).slice(3).every((c) => c.cum === null && c.marks.length === 0), 'frames not reached have no marks and cum null');
  q.roll(10);
  q.roll(10);
  sh = q.sheet(0);
  check(sh[3].cum === null && sh[4].cum === null && q.scores[0] === 78, 'two strikes in a row: both pending, running 78');
  q.roll(8);
  check(q.sheet(0)[3].cum === 76 && q.sheet(0)[4].cum === null, 'F4 settles at 76 once two more balls are down');
}

// Turn order and the second seat.
{
  const m = createMatch({ players: 2, frames: 5, firstSeat: 1 });
  check(m.turn === 1 && m.first === 1 && m.frame === 1, 'firstSeat 1 bowls first');
  const order = [];
  let r;
  for (let f = 0; f < 10; f++) {
    for (let k = 0; k < 2; k++) {
      // each seat bowls 4, 4 in each frame (five frames each, ten in all)
      const seat = m.turn;
      r = m.roll(4);
      order.push(seat + ':' + r.frame + '.' + r.ball);
    }
  }
  check(
    eq(order, [
      '1:1.1', '1:1.2', '0:1.1', '0:1.2', '1:2.1', '1:2.2', '0:2.1', '0:2.2', '1:3.1', '1:3.2',
      '0:3.1', '0:3.2', '1:4.1', '1:4.2', '0:4.1', '0:4.2', '1:5.1', '1:5.2', '0:5.1', '0:5.2',
    ]),
    'two players alternate every frame; the second seat finishes the last frame'
  );
  check(m.over && r.over && r.next === null && m.scores[0] === 40 && m.scores[1] === 40 && m.tie && m.winner === null, 'equal totals are a tie');
  check(m.roll(5) === null, 'no delivery after the match is over');
}
{
  const m = createMatch({ players: 2, frames: 5 });
  let r = m.roll(10);
  check(r.frameDone && r.next === 1 && m.turn === 1, 'a strike ends the frame and the table turns');
  r = m.roll(3);
  check(!r.frameDone && r.next === 1 && m.ball === 2, 'mid-frame the same seat stays');
  play(m, [4]);
  check(m.turn === 0 && m.frame === 2, 'seat 0 is in frame 2 after seat 1 finished frame 1');
  // Seat 0 strikes every frame, seat 1 bowls open frames: seat 0 wins.
  const g = createMatch({ players: 2, frames: 5 });
  while (!g.over) g.roll(g.turn === 0 ? 10 : 2);
  check(g.over && g.winner === 0 && !g.tie && g.scores[0] === 150 && g.scores[1] === 20, 'higher total wins: 150 against 20');
  const h = createMatch({ players: 2, frames: 5 });
  while (!h.over) h.roll(h.turn === 0 ? 0 : 4);
  check(h.winner === 1 && h.scores[0] === 0 && h.scores[1] === 40, 'seat 1 can win');
  check(createMatch({ players: 1, frames: 5 }).tie === false, 'one player never ties');
}

// Clamping, colours, streaks.
{
  const m = solo(10);
  let r = m.roll(15);
  check(r.pins === 10 && r.mark === 'strike', 'pins are clamped to ten');
  r = m.roll(-3);
  check(r.pins === 0 && r.mark === 'miss' && r.ball === 1, 'negative is a miss (and the new frame has its first ball)');
  r = m.roll(6);
  check(r.pins === 6 && r.mark === 'open' && r.ball === 2 && r.frameDone, 'six after a miss is open');
  m.roll(6);
  r = m.roll(9);
  check(r.pins === 4 && r.mark === 'spare', 'the second ball is clamped to what stood');
  const s = solo(10);
  const streaks = [10, 10, 10, 5, 5, 10].map((p) => s.roll(p).streak);
  check(eq(streaks, [1, 2, 3, 0, 0, 1]), 'streak counts strikes in a row, is 0 on other balls and restarts at 1');
  const t = solo(10);
  play(t, [10, 10]);
  check(t.roll(0).streak === 0, 'a non-strike has streak 0');
  const c = createMatch({ players: 2 });
  check(eq(c.colors, [0, 1]), 'default ball colours are 0 and 1');
  c.setColor(0, 4);
  c.setColor(1, 9);
  check(eq(c.colors, [4, 5]), 'setColor clamps to 0..5');
  const streakLast = solo(10);
  play(streakLast, Array(9).fill(10));
  const l = [streakLast.roll(10).streak, streakLast.roll(10).streak, streakLast.roll(10).streak];
  check(eq(l, [10, 11, 12]), 'the last frame extra strikes keep counting the streak');
}

// Last frame: the seven shapes. Each ball: [pins, rerack, fresh, frameDone, sheet marks]. The
// frame is the fifth of a five-frame match with the first four gutter balls.
{
  const shapes = [
    { name: 'X X X', rolls: [10, 10, 10], steps: [[true, true, false], [true, true, false], [true, true, true]], marks: ['X', 'X', 'X'], total: 30 },
    { name: 'X X 9', rolls: [10, 10, 9], steps: [[true, true, false], [true, true, false], [true, true, true]], marks: ['X', 'X', '9'], total: 29 },
    { name: 'X 9 /', rolls: [10, 9, 1], steps: [[true, true, false], [false, false, false], [true, true, true]], marks: ['X', '9', '/'], total: 20 },
    { name: 'X 7 2', rolls: [10, 7, 2], steps: [[true, true, false], [false, false, false], [true, true, true]], marks: ['X', '7', '2'], total: 19 },
    { name: '9 / X', rolls: [9, 1, 10], steps: [[false, false, false], [true, true, false], [true, true, true]], marks: ['9', '/', 'X'], total: 20 },
    { name: '9 / 5', rolls: [9, 1, 5], steps: [[false, false, false], [true, true, false], [true, true, true]], marks: ['9', '/', '5'], total: 15 },
    { name: '7 2', rolls: [7, 2], steps: [[false, false, false], [true, true, true]], marks: ['7', '2'], total: 9 },
    { name: 'X 5 5 spare in the fill', rolls: [10, 5, 5], steps: [[true, true, false], [false, false, false], [true, true, true]], marks: ['X', '5', '/'], total: 20 },
    { name: 'X X 0 (miss on the last)', rolls: [10, 10, 0], steps: [[true, true, false], [true, true, false], [true, true, true]], marks: ['X', 'X', '-'], total: 20 },
    { name: '0 0 open', rolls: [0, 0], steps: [[false, true, false], [true, true, true]], marks: ['-', '-'], total: 0 },
  ];
  for (const sh of shapes) {
    const m = solo(5);
    play(m, Array(8).fill(0));
    let ok = true;
    const bad = [];
    sh.rolls.forEach((p, i) => {
      const before = { frame: m.frame, ball: m.ball };
      const r = m.roll(p);
      const [rerack, fresh, done] = sh.steps[i];
      if (r.frame !== 5 || r.ball !== i + 1 || before.frame !== 5 || before.ball !== i + 1) bad.push(`ball ${i + 1} position ${before.frame}.${before.ball} -> ${r.frame}.${r.ball}`);
      if (r.rerack !== rerack) bad.push(`ball ${i + 1} rerack ${r.rerack}`);
      if (r.frameDone !== done) bad.push(`ball ${i + 1} frameDone ${r.frameDone}`);
      if (!done && m.fresh !== fresh) bad.push(`ball ${i + 1} fresh ${m.fresh}`);
      if (!done && m.over) bad.push('over too soon');
    });
    ok = bad.length === 0;
    if (!ok) console.log('     ' + bad.join('; '));
    check(ok && m.over && eq(m.sheet(0)[4].marks, sh.marks) && m.scores[0] === sh.total, `last frame ${sh.name}: rerack, fresh, done, marks ${sh.marks.join('')}, total ${sh.total}`);
  }
  // After a first-ball strike a second ball that is not a strike leaves its pins for the third.
  const m = solo(5);
  play(m, Array(8).fill(0));
  m.roll(10);
  m.roll(4);
  const r = m.roll(9);
  check(r.pins === 6 && r.mark === 'spare' && r.frameDone, 'X 4 then a ball at the six left: clamped to 6, a spare');
  // No third ball after an open last frame, and none after a first-ball foul and an open second.
  const n = solo(5);
  play(n, Array(8).fill(0));
  n.roll(3);
  const r2 = n.roll(4);
  check(r2.frameDone && n.over, 'an open last frame is two balls');
}

// Fouls.
{
  // First ball: counts 0, respots ten, the frame goes on at a full rack.
  const m = solo(10);
  let r = m.roll(7, true);
  check(r.foul && r.pins === 0 && r.mark === 'foul' && !r.frameDone && r.rerack && m.fresh && m.ball === 2 && m.frame === 1, 'foul on a first ball: 0 pins, frame goes on, rerack, fresh, ball 2');
  r = m.roll(10);
  check(r.mark === 'spare' && r.frameDone && r.pins === 10 && r.streak === 0, 'ten on the second ball after a foul is a spare, not a strike');
  check(eq(m.sheet(0)[0].marks, ['F', '/']) && m.sheet(0)[0].cum === null, 'sheet: F / with the bonus pending');
  m.roll(4);
  check(m.sheet(0)[0].cum === 14, 'the spare after a foul pays one ball of bonus: 14');
  // Second ball foul: the frame is over with what the first ball knocked.
  const n = solo(10);
  n.roll(6);
  r = n.roll(2, true);
  check(r.foul && r.pins === 0 && r.frameDone && r.rerack && eq(n.sheet(0)[0].marks, ['6', 'F']) && n.sheet(0)[0].cum === 6 && n.frame === 2 && n.ball === 1, 'foul on the second ball: frame over at 6');
  // Foul then a normal second ball.
  const o = solo(10);
  o.roll(0, true);
  r = o.roll(4);
  check(r.pins === 4 && r.mark === 'open' && r.frameDone && eq(o.sheet(0)[0].marks, ['F', '4']) && o.scores[0] === 4, 'foul then 4 is an open frame of 4');
  // Two fouls: nothing.
  const p = solo(10);
  p.roll(0, true);
  r = p.roll(0, true);
  check(r.frameDone && p.frame === 2 && p.scores[0] === 0, 'two fouls end the frame with nothing');
  // A foul before a strike's bonus: the bonus counts 0.
  const q = solo(10);
  q.roll(10);
  q.roll(5, true);
  q.roll(5);
  check(q.sheet(0)[0].cum === 15 && q.sheet(0)[1].cum === 20, 'a foul ball in the bonus counts 0: the strike is worth 15, the next frame 5');
  // Last frame: foul on the first ball, then ten is a spare and earns a third ball.
  const l = solo(5);
  play(l, Array(8).fill(0));
  let s = l.roll(0, true);
  check(s.rerack && l.fresh && !s.frameDone && l.ball === 2, 'last frame: foul on ball 1 respots ten');
  s = l.roll(10);
  check(s.mark === 'spare' && !s.frameDone && s.rerack && l.fresh && l.ball === 3, 'last frame: foul then ten is a spare with a ball still to come, new rack');
  s = l.roll(10);
  check(s.mark === 'strike' && s.frameDone && l.over && eq(l.sheet(0)[4].marks, ['F', '/', 'X']) && l.scores[0] === 20, 'last frame: F / X scores 20');
  // Last frame: strike then a foul: the rack is respotted, the third ball is a first ball.
  const t = solo(5);
  play(t, Array(8).fill(0));
  t.roll(10);
  s = t.roll(3, true);
  check(s.foul && !s.frameDone && s.rerack && t.fresh && t.ball === 3, 'last frame: X then a foul leaves a ball at ten');
  s = t.roll(10);
  check(s.mark === 'strike' && s.frameDone && eq(t.sheet(0)[4].marks, ['X', 'F', 'X']) && t.scores[0] === 20, 'last frame: X F X scores 20');
  // Last frame: foul on the extra ball after an open second does not apply; foul on ball 3 after X 5.
  const u = solo(5);
  play(u, Array(8).fill(0));
  u.roll(10);
  u.roll(5);
  s = u.roll(5, true);
  check(s.foul && s.frameDone && u.over && eq(u.sheet(0)[4].marks, ['X', '5', 'F']) && u.scores[0] === 15, 'last frame: X 5 F ends at 15');
  // Last frame: two fouls open the frame.
  const v = solo(5);
  play(v, Array(8).fill(0));
  v.roll(0, true);
  s = v.roll(0, true);
  check(s.frameDone && v.over && v.scores[0] === 0, 'last frame: two fouls end it');
}

// State round trip in mid-game.
{
  const seq = [10, 7, 3, 9, 0, 10, 10, 8, 1, 0, 10, 6, 3, 10, 10, 7, 3];
  const a = createMatch({ players: 2, frames: 5, firstSeat: 1 });
  const b = createMatch({ players: 1, frames: 10 });
  for (let i = 0; i < 9; i++) a.roll(seq[i], i === 4);
  a.setColor(0, 3);
  const st = JSON.parse(JSON.stringify(a.getState()));
  b.setState(st);
  check(eq(b.getState(), a.getState()), 'getState / setState round trip is exact');
  check(b.players === 2 && b.frames === 5 && b.turn === a.turn && b.frame === a.frame && b.ball === a.ball && b.fresh === a.fresh && b.count === a.count && eq(b.scores, a.scores) && eq(b.colors, a.colors) && eq(b.sheet(0), a.sheet(0)) && eq(b.sheet(1), a.sheet(1)), 'the copy has the same turn, frame, ball, scores, colours and sheets');
  let same = true;
  for (let i = 9; i < 17 && !a.over; i++) {
    const ra = a.roll(seq[i]);
    const rb = b.roll(seq[i]);
    if (!eq(ra, rb) || !eq(a.getState(), b.getState())) same = false;
  }
  check(same, 'both continue identically after the round trip');
  // reset
  a.reset({ firstSeat: 0, frames: 10 });
  check(a.frames === 10 && a.max === 300 && a.count === 0 && a.turn === 0 && !a.over && eq(a.scores, [0, 0]) && a.sheet(0).length === 10 && eq(a.colors, [3, 1]), 'reset: new match, frames changed, colours kept');
  const st2 = a.getState();
  check(eq(st2.p, [[], []]), 'reset empties the lists');
}

// ---- throw -------------------------------------------------------------------

const TU = sanitizeTuning({ ...TUNING });
const geo = bowlingGeometry({ W: 820, H: 1180, G: 0 }, TU);

/**
 * A stroke from (x0, y0) forward `len` px in `ms`, a sample every `dt` ms starting at t0.
 * The finger bends sideways by `curl` px over the stroke, as the cube of the progress, so it
 * turns most at the end. `bend` is a sharp sideways flick of that many px in the last fifth.
 */
function stroke({ x0 = geo.cx, y0 = geo.L - 180, len = 500, ms = 300, curl = 0, bend = 0, dt = 8, t0 = 10000 }) {
  const pts = [];
  for (let t = 0; t <= ms; t += dt) {
    const s = t / ms;
    pts.push({ x: x0 + curl * s * s * s + bend * Math.max(0, s - 0.8) * 5, y: y0 - len * s, t: t0 + t });
  }
  return pts;
}

function rig(tuning = TU, g = geo) {
  const out = { shots: [], cancels: 0, holds: 0 };
  out.th = createThrow({
    geo: g,
    tuning,
    onHold: () => out.holds++,
    onShot: (s) => out.shots.push(s),
    onCancel: () => out.cancels++,
  });
  out.flickShots = [];
  out.fl = createFlick({ geo: g, tuning, onShot: (s) => out.flickShots.push(s), onCancel: () => {} });
  return out;
}

/** Feed a stroke to the thrower (and a plain flick beside it): down, moves, then a lift unless `noLift`. */
function drive(r, pts, { noLift = false } = {}) {
  const [p0, ...rest] = pts;
  const a = r.th.down(p0.x, p0.y, p0.t);
  r.fl.down(p0.x, p0.y, p0.t);
  for (const p of rest) {
    r.th.move(p.x, p.y, p.t);
    r.fl.move(p.x, p.y, p.t);
  }
  const last = pts[pts.length - 1];
  if (!noLift) {
    r.th.up(last.t);
    r.fl.up(last.t);
  }
  return a;
}

{
  const r = rig();
  check(drive(r, stroke({})) === true, 'a stroke on the approach is grabbed');
  const s = r.shots[0];
  check(r.shots.length === 1 && r.cancels === 0 && r.holds > 0, 'a straight stroke makes one shot, no cancel, and reports holds');
  check(s && s.spin === 0 && s.foul === false && s.vy < -TU.minShotSpeed && near(s.vx, 0, 1e-6), 'straight stroke: spin 0, no foul, forward speed');
  const f = r.flickShots[0];
  check(f && near(f.x, s.x) && near(f.y, s.y) && near(f.vx, s.vx) && near(f.vy, s.vy), 'speed, position and release are exactly the flick\'s');
}
{
  // Curl right (+x) and left (-x), growing and capping.
  const right = [];
  const left = [];
  for (const curl of [0, 15, 40, 80, 150]) {
    const a = rig();
    drive(a, stroke({ curl }));
    right.push(a.shots[0].spin);
    const b = rig();
    drive(b, stroke({ curl: -curl }));
    left.push(b.shots[0].spin);
  }
  console.log('     spin right: ' + right.map((v) => v.toFixed(2)).join(' ') + '   left: ' + left.map((v) => v.toFixed(2)).join(' '));
  check(right[0] === 0 && right[1] >= 0 && right[2] > 0 && right.every((v, i) => i === 0 || v >= right[i - 1]) && right[2] < right[3] && right[3] < right[4] + 1e-9, 'curling toward +x gives positive spin that grows with the curl');
  check(left[0] === 0 && left[2] < 0 && left.every((v, i) => i === 0 || v <= left[i - 1]) && left[2] > left[3], 'curling toward -x gives negative spin that grows with the curl');
  const cr = rig();
  drive(cr, stroke({ bend: 300 }));
  const cl = rig();
  drive(cl, stroke({ bend: -300 }));
  check(cr.shots[0].spin === 1 && cl.shots[0].spin === -1, 'a sharp bend caps spin at +1 and -1');
  check(near(right[2], -left[2]) && near(right[3], -left[3]), 'left and right curls are mirror images');
  check(right[1] < 0.1, 'a slight wobble is inside the straight-ball zone or nearly');
}
{
  // Different sample rates give much the same spin.
  const a = rig();
  drive(a, stroke({ curl: 80, dt: 8 }));
  const b = rig();
  drive(b, stroke({ curl: 80, dt: 16 }));
  check(Math.abs(a.shots[0].spin - b.shots[0].spin) < 0.25 && b.shots[0].spin > 0.3, 'spin reads the same at 60 and 125 Hz');
}
{
  // A short stroke has no earlier stretch: a straight ball whatever the curl.
  const r = rig();
  drive(r, stroke({ len: 110, ms: 60, curl: 60 }));
  const s = r.shots[0];
  check(s && s.spin === 0 && s.vy < -TU.minShotSpeed, 'a short, quick stroke is a straight ball even with a curl');
}
{
  // Slow release: cancelled.
  const r = rig();
  drive(r, stroke({ len: 400, ms: 3000, dt: 16 }));
  check(r.shots.length === 0 && r.cancels === 1, 'a slow stroke is cancelled');
  // Still finger: cancelled.
  const q = rig();
  const pts = stroke({ len: 300, ms: 200 });
  drive(q, pts, { noLift: true });
  const last = pts[pts.length - 1];
  q.th.up(last.t + 200);
  check(q.shots.length === 0 && q.cancels === 1, 'a finger that stopped before lifting is cancelled');
}
{
  // Across the foul line with the finger down: a foul shot.
  const cross = stroke({ y0: geo.foulY + 560, len: 800, ms: 400, curl: 150 });
  const r = rig();
  drive(r, cross, { noLift: true });
  const s = r.shots[0];
  check(r.shots.length === 1 && s.foul === true && near(s.y, geo.foulY, 1e-6) && !r.th.held, 'running over the foul line fouls, released on the line');
  check(r.th.up(cross[cross.length - 1].t) === false && r.shots.length === 1, 'nothing more comes of the finger after the foul');
  check(s.spin > 0 && s.vy < -TU.minShotSpeed, 'the foul ball still has speed and spin');
  // Same with foulOn 0: a shot, no foul.
  const off = rig(sanitizeTuning({ ...TUNING, foulOn: 0 }));
  drive(off, cross, { noLift: true });
  check(off.shots.length === 1 && off.shots[0].foul === false, 'foulOn 0: the line only releases the ball');
  // A lift just before the line never fouls.
  const lift = stroke({ y0: geo.foulY + 300, len: 200, ms: 120 });
  const l = rig();
  drive(l, lift);
  check(l.shots.length === 1 && l.shots[0].foul === false && l.shots[0].y > geo.foulY, 'a lift before the line never fouls');
  // Lift with the final pointer move exactly across the line (as bindFlickPointer does) is a foul.
  const m = rig();
  const pts = stroke({ y0: geo.foulY + 150, len: 300, ms: 150 });
  drive(m, pts);
  check(m.shots.length === 1 && m.shots[0].foul === true, 'the last move crossing the line is a foul even if the finger lifts there');
}
{
  // Not grabbed outside the approach; cancel and enabled behave as the flick's.
  const r = rig();
  check(r.th.down(geo.cx, geo.foulY - 50, 1) === false && !r.th.held, 'a touch above the foul line is not grabbed');
  r.th.down(geo.cx, geo.L - 100, 10);
  check(r.th.held && r.th.y <= geo.holdMaxY, 'held after a touch on the approach');
  r.th.cancel();
  check(!r.th.held && r.cancels === 1, 'cancel drops the hold and calls onCancel');
  r.th.enabled = false;
  check(r.th.enabled === false && r.th.down(geo.cx, geo.L - 100, 20) === false, 'disabled: nothing is grabbed');
  r.th.enabled = true;
  // After a cancel the next stroke has no leftover samples: a straight one is straight.
  drive(r, stroke({ curl: 0, t0: 50000 }));
  check(r.shots.length === 1 && r.shots[0].spin === 0, 'a stroke after a cancel starts clean');
  // setGeo / tuning change: gain and spin gain take effect.
  const hi = sanitizeTuning({ ...TUNING, spinGain: 8 });
  r.th.setGeo(geo, hi);
  drive(r, stroke({ curl: 40, t0: 90000 }));
  const lo = rig();
  drive(lo, stroke({ curl: 40, t0: 90000 }));
  check(r.shots[1].spin > lo.shots[0].spin, 'setGeo passes a new tuning on (a larger spinGain gives more spin)');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
