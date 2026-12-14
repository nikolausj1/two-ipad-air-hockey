// Headless test for the darts rules (rules.js, the four games) and the finish hints (checkout.js).
// Run: node tools/recroom-darts-rules-test.mjs   (exit 1 on a failure)
import { GAMES, DARTS_PER_VISIT, sanitizeOpts, createMatch } from '../public/recroom/games/darts/rules.js';
import { checkout } from '../public/recroom/games/darts/checkout.js';
import { missHit, bounceHit, parseTarget } from '../public/recroom/games/darts/board.js';

let failures = 0;
let checks = 0;
function check(cond, msg) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** A hit from a label: 'T20', 'D8', '5', '25', 'BULL', 'MISS', 'OUT'. */
function H(label) {
  if (label === 'MISS') return missHit();
  if (label === 'OUT') return bounceHit();
  if (label === 'BULL') return { ring: 'bull', n: 25, mult: 2, score: 50, label };
  if (label === '25') return { ring: 'outer', n: 25, mult: 1, score: 25, label };
  const p = parseTarget(label);
  const mult = p.ring === 'treble' ? 3 : p.ring === 'double' ? 2 : 1;
  return { ring: p.ring, n: p.n, mult, score: mult * p.n, label: String(label).toUpperCase() };
}
/** Throw a list of labels, returning the results. */
const play = (m, labels) => labels.map((l) => m.throwDart(H(l)));
const last = (a) => a[a.length - 1];
// The x01 checks below were written for double out, the old default: a test that names no finish
// gets double out. The default itself (straight out) is checked under "options".
const mk = (game, opts, players = 2, firstSeat = 0) => {
  const o = game === 'x01' && !(opts && 'out' in opts) ? { ...(opts || {}), out: 'double' } : opts;
  return createMatch({ game, opts: o, players, firstSeat });
};

// ---- options -------------------------------------------------------------------

check(eq(GAMES, ['x01', 'cricket', 'clock', 'countup']) && DARTS_PER_VISIT === 3, 'games and darts per visit');
check(eq(sanitizeOpts('x01'), { start: 501, out: 'straight', legs: 1 }), 'x01 defaults: 501, straight out, one leg');
check(eq(sanitizeOpts('x01', { start: 301, out: 'straight', legs: 3, junk: 1 }), { start: 301, out: 'straight', legs: 3 }), 'x01 opts kept, extras dropped');
check(eq(sanitizeOpts('x01', { start: 401, out: 'x', legs: 2 }), { start: 501, out: 'straight', legs: 1 }), 'x01 nonsense gets defaults');
check(eq(sanitizeOpts('cricket'), { points: true }) && eq(sanitizeOpts('cricket', { points: false }), { points: false }), 'cricket opts');
check(eq(sanitizeOpts('clock', { a: 1 }), {}), 'clock has no opts');
check(eq(sanitizeOpts('countup'), { rounds: 8 }) && eq(sanitizeOpts('countup', { rounds: 'x' }), { rounds: 8 }), 'count-up rounds 8');
check(eq(sanitizeOpts('nonsense', { start: 301 }), { start: 301, out: 'straight', legs: 1 }), 'an unknown game is x01');
{
  let threw = false;
  try {
    for (const g of [undefined, null, 5, 'x01', 'cricket', 'clock', 'countup', 'zzz']) {
      for (const o of [undefined, null, 5, 'x', [], { start: {}, points: 'q', rounds: NaN }]) {
        sanitizeOpts(g, o);
        createMatch({ game: g, opts: o, players: o, firstSeat: o });
      }
    }
    createMatch();
    createMatch(null);
  } catch (e) {
    threw = true;
  }
  check(!threw, 'sanitizeOpts and createMatch never throw on nonsense');
  check(createMatch({ game: 'bogus' }).game === 'x01' && createMatch({ players: 7 }).players === 2 && createMatch({ players: 1 }).players === 1, 'match: unknown game x01, players 1 or 2');
}

// ---- a new match ---------------------------------------------------------------

{
  const m = mk('x01', {}, 2, 1);
  check(m.game === 'x01' && m.players === 2 && m.turn === 1 && m.first === 1 && m.starter === 1 && m.dart === 1 && m.dartsLeft === 3, 'new match: firstSeat 1 begins');
  check(m.count === 0 && !m.over && m.winner === null && !m.tie && eq(m.legs, [0, 0]) && m.leg === 1 && eq(m.thrown, [0, 0]) && eq(m.scores, [501, 501]), 'new match: counts at zero, 501 each');
  check(eq(m.visit, []) && m.lastVisit === null, 'new match: no visit yet');
  const s = m.summary(0);
  check(s.game === 'x01' && s.seat === 0 && s.score === 501 && s.left === 501 && s.start === 501 && s.avg === 0 && s.hint === '' && eq(s.rows, []), 'x01 summary at the start');
  const one = mk('x01', {}, 1, 1);
  check(one.turn === 0 && one.first === 0, 'one player: turn is always 0');
}

// ---- x01 -----------------------------------------------------------------------

{
  // A nine-dart 501: T20 x6, then T20 T19 D12.
  const m = mk('x01', {}, 2);
  const rs = play(m, ['T20', 'T20', 'T20']);
  check(rs[2].visitEnd && rs[2].visitTotal === 180 && rs[2].call.kind === '180' && rs[2].call.text === '180' && rs[2].turn === 1, 'x01: 180 is called on the third dart and the turn passes');
  check(rs[0].call === null && rs[1].call === null && !rs[0].visitEnd, 'x01: no call on the first two 20s');
  check(eq(m.lastVisit.hits.map((h) => h.label), ['T20', 'T20', 'T20']) && m.lastVisit.total === 180 && m.lastVisit.seat === 0 && !m.lastVisit.bust && eq(m.visit, []), 'x01: lastVisit holds the visit, visit emptied');
  play(m, ['1', '1', '1']);
  play(m, ['T20', 'T20', 'T20']);
  play(m, ['1', '1', '1']);
  const r = play(m, ['T20', 'T19', 'D12']);
  const win = last(r);
  check(win.matchEnd && win.legEnd && win.legWinner === 0 && win.call.kind === 'win' && win.call.text === 'GAME SHOT', 'x01: nine-dart finish wins with GAME SHOT');
  check(m.over && m.winner === 0 && !m.tie && eq(m.legs, [1, 0]) && m.scores[0] === 0, 'x01: nine-dart state: over, seat 0 wins');
  check(m.thrown[0] === 9 && m.thrown[1] === 6 && m.count === 15, 'x01: thrown and count');
  check(m.summary(0).avg === 167, 'x01: nine darts for 501 is a three-dart average of 167');
  check(m.throwDart(H('T20')) === null, 'x01: throwDart is null when over');
  check(m.lastVisit.total === 141 && m.lastVisit.hits.length === 3, 'x01: the winning visit is lastVisit');
}
{
  // Busts, each kind. 301 double out, one player so the turn stays put.
  const m = mk('x01', { start: 301, out: 'double' }, 1);
  play(m, ['T20', 'T20', 'T20']); // 121
  check(m.summary(0).left === 121, 'x01: 301 less a 180 is 121');
  const one = play(m, ['T20', 'T20']); // 61, 1 left... 121 - 60 - 60 = 1
  check(m.summary(0).left === 121 && m.dart === 1, 'x01: leaving 1 on double out is a bust: back to 121, visit over');
  check(last(one).why === 'one', 'x01: leaving 1 says why: one');
  check(eq(m.summary(0).rows[1], { scored: 0, left: 121, bust: true }) && m.lastVisit.bust && m.lastVisit.total === 0 && m.lastVisit.hits.length === 2, 'x01: a bust row is struck: scored 0, left unchanged');
  let r = play(m, ['T20', 'T19', 'T20']); // 121 -> 61 -> 4 -> -56: below zero
  check(r[2].bust && r[2].counted === 0 && r[2].visitEnd && r[2].visitTotal === 0 && r[2].call.kind === 'bust' && r[2].call.text === 'BUST' && m.summary(0).left === 121, 'x01: below zero is a bust and the score goes back');
  check(r[2].why === 'over', 'x01: below zero says why: over');
  r = play(m, ['T20', 'T19', '4']); // 121 -> 61 -> 4 -> 0 on a single
  check(last(r).bust && !last(r).matchEnd && m.summary(0).left === 121 && !m.over, 'x01: 0 without a double is a bust');
  check(last(r).why === 'double', 'x01: 0 without a double says why: double');
  r = play(m, ['T20', 'T19', 'D2']);
  check(last(r).matchEnd && last(r).call.text === 'GAME SHOT' && m.over, 'x01: 0 on a double wins');
}
{
  // The bust uses up the rest of the visit: the next dart is the other seat's.
  const m = mk('x01', { start: 301 }, 2);
  play(m, ['T20', 'T20', 'T20', '1', '1', '1']); // seat 0 on 121
  const r = play(m, ['T20', 'T20']);
  check(r[1].bust && r[1].visitEnd && r[1].turn === 1 && m.turn === 1 && m.summary(0).left === 121 && m.thrown[0] === 5, 'x01: a bust on the second dart ends the visit and passes the turn');
  check(m.summary(0).avg === Math.round((3 * 180 / 5) * 10) / 10, 'x01: the earlier darts of a bust visit stop scoring but still count as darts');
}
{
  // Inner bull is a double; the 25 ring is not.
  const to50 = () => {
    const m = mk('x01', { start: 301 }, 1);
    play(m, ['T20', 'T20', 'T20']); // 121
    play(m, ['T19', '14', 'MISS']); // 121 -> 64 -> 50
    return m;
  };
  const a = to50();
  check(a.summary(0).left === 50 && a.summary(0).hint === 'BULL', 'x01: on 50, the hint is BULL');
  const r = a.throwDart(H('BULL'));
  check(r.matchEnd && r.call.kind === 'win', 'x01: the inner bull is a double: it finishes double out');
  const b = to50();
  b.throwDart(H('25'));
  check(b.summary(0).left === 25, 'x01: the 25 ring takes 25 off');
  const c = to50();
  c.throwDart(H('D20'));
  check(c.summary(0).left === 10, 'x01: a double takes off twice the number');
  c.throwDart(H('D5'));
  check(c.over && c.winner === 0, 'x01: D5 finishes 10');
}
{
  // Straight out: a single finishes; below zero busts; leaving 1 is fine.
  const m = mk('x01', { start: 301, out: 'straight' }, 1);
  play(m, ['T20', 'T20', 'T20']); // 121
  play(m, ['T20', 'T20', 'MISS']); // 121 -> 61 -> 1
  check(m.summary(0).left === 1 && m.summary(0).rows[1].bust === false, 'straight out: leaving 1 is not a bust');
  const r = m.throwDart(H('2'));
  check(r.bust && m.summary(0).left === 1, 'straight out: below zero is a bust');
  play(m, ['MISS', 'MISS']);
  const w = m.throwDart(H('1'));
  check(w.matchEnd && w.legEnd && m.over && m.winner === 0 && w.call.kind === 'win' && w.call.text === 'GAME SHOT', 'straight out: a single wins');
  check(m.summary(0).hint === '', 'x01: no hint once over');
}
{
  // Misses and bounces.
  const m = mk('x01', { start: 301 }, 2);
  const a = m.throwDart(H('MISS'));
  const b = m.throwDart(H('OUT'));
  check(a.counted === 0 && !a.bust && a.call === null && a.dart === 1, 'x01: a miss counts for nothing');
  check(b.counted === 0 && !b.bust && b.call.kind === 'bounce' && b.call.text === 'BOUNCE OUT' && b.dart === 2, 'x01: a bounce-out counts for nothing and is called');
  check(m.summary(0).left === 301 && m.thrown[0] === 2 && m.count === 2 && m.dart === 3 && m.dartsLeft === 1, 'x01: darts used up, score unchanged');
  m.throwDart(H('MISS'));
  check(m.turn === 1 && m.lastVisit.total === 0 && !m.lastVisit.bust && eq(m.summary(0).rows, [{ scored: 0, left: 301, bust: false }]), 'x01: three misses is a visit of 0');
  // a miss on a finish is not a bust
  const x = mk('x01', { start: 301 }, 1);
  play(x, ['T20', 'T20', 'T20', 'T19', '14', 'MISS']); // 121 -> 50
  const r = play(x, ['MISS', 'OUT', 'MISS']);
  check(x.summary(0).left === 50 && r.every((y) => !y.bust), 'x01: a miss or a bounce on a finish is not a bust');
}
{
  // Calls in x01: ton, bull, bounce.
  const m = mk('x01', { start: 701 }, 2);
  const r = play(m, ['T20', 'T20', '20']);
  check(last(r).call.kind === 'ton' && last(r).call.text === '140' && r[0].call === null && r[1].call === null, 'x01: a visit of 100 to 179 is called on its last dart');
  const q = play(m, ['BULL']);
  check(q[0].call.kind === 'bull' && q[0].call.text === 'BULLSEYE', 'x01: an inner bull that counted is BULLSEYE');
  play(m, ['MISS', 'MISS']);
  const u = play(m, ['T20', '1', '1']);
  check(last(u).call === null, 'x01: a visit under 100 has no call');
  const v = play(m, ['T20', 'T20', 'T19']);
  check(last(v).call.kind === 'ton' && last(v).call.text === '177', 'x01: 177 is a ton call, not 180');
  check(createMatch({ game: 'x01' }).throwDart(H('OUT')).call.kind === 'bounce', 'x01: bounce call');
  // a ton visit that ends on a bounce is still called as the ton
  const n = mk('x01', { start: 701 }, 1);
  play(n, ['T20', 'T20']);
  check(n.throwDart(H('OUT')).call.kind === 'ton', 'priority: ton beats bounce on the last dart');
}
{
  // Averages.
  const m = mk('x01', { start: 301 }, 1);
  check(m.summary(0).avg === 0, 'x01 avg: 0 before any dart');
  play(m, ['T20', '20']);
  check(m.summary(0).avg === 120, 'x01 avg: 80 in two darts is 120');
  play(m, ['1']);
  check(m.summary(0).avg === 81, 'x01 avg: 81 in three darts is 81');
  play(m, ['T20', 'T20', 'T20']); // 301 - 81 - 180 = 40
  check(m.summary(0).left === 40, 'x01 avg: setup');
  play(m, ['T20']); // bust: 60 is more than 40
  check(m.summary(0).left === 40 && m.summary(0).avg === Math.round((3 * 261 / 7) * 10) / 10, 'x01 avg: a bust visit scores 0 but its darts count');
  const odd = mk('x01', { start: 301 }, 1);
  play(odd, ['T20', '1', 'MISS', '7']);
  check(odd.summary(0).avg === Math.round((3 * 68 / 4) * 10) / 10 && odd.summary(0).avg === 51, 'x01 avg: one decimal');
}
{
  // Hints follow the darts in hand.
  const m = mk('x01', { start: 301 }, 2);
  play(m, ['T20', 'T20', 'T20', '1', '1', '1']); // seat 0 on 121, seat 1 on 298
  check(m.summary(0).hint === checkout(121, 3, 'double').join(' ') && m.summary(0).hint !== '', 'x01 hint: 121 with three darts');
  check(m.summary(1).hint === '', 'x01 hint: none for 298');
  play(m, ['T20']); // 61, two darts left
  check(m.summary(0).left === 61 && m.dartsLeft === 2 && m.summary(0).hint === checkout(61, 2, 'double').join(' ') && m.summary(0).hint !== '', 'x01 hint: two darts in hand on turn');
  check(m.summary(1).hint === '', 'x01 hint: the other seat has 298: none');
  play(m, ['1']); // 60, one dart left
  check(m.summary(0).left === 60 && m.summary(0).hint === '', 'x01 hint: 60 with one dart in hand: none');
  const n = mk('x01', { start: 301 }, 2);
  play(n, ['T20', 'T20', 'T20', 'T20', 'T20', 'T20']); // 301 -> 121 | 301 -> 121
  check(n.summary(1).hint === checkout(121, 3, 'double').join(' ') && n.turn === 0, 'x01 hint: three darts for the seat not on turn');
  play(n, ['T20']);
  check(n.summary(1).hint === checkout(121, 3, 'double').join(' ') && n.summary(0).hint === checkout(61, 2, 'double').join(' '), 'x01 hint: each seat by its own darts in hand');
}
{
  // Best of three: the starter changes. 301 straight out; the helper plays seat `who` to a finish.
  const finish = (m, who) => {
    for (let i = 0; i < 400 && !m.over; i++) {
      if (m.turn === who) {
        const c = checkout(m.summary(who).left, m.dartsLeft, m.opts.out) || ['T20'];
        const r = m.throwDart(H(c[0]));
        if (r.legEnd) return r;
      } else {
        m.throwDart(H('MISS'));
      }
    }
    return null;
  };
  const m = mk('x01', { start: 301, out: 'straight', legs: 3 }, 2, 0);
  const r1 = finish(m, 0);
  check(r1 && r1.legEnd && !r1.matchEnd && r1.legWinner === 0 && r1.call.kind === 'leg' && r1.call.text === 'LEG', 'bo3: first leg: LEG call, match goes on');
  check(!m.over && eq(m.legs, [1, 0]) && m.leg === 2 && m.starter === 1 && m.turn === 1 && r1.turn === 1 && m.first === 0, 'bo3: the other seat begins leg 2');
  check(eq(m.scores, [301, 301]) && m.dart === 1 && eq(m.visit, []), 'bo3: both back on 301, a fresh visit');
  check(m.lastVisit.seat === 0 && m.lastVisit.hits.length >= 1, 'bo3: lastVisit is the leg-winning visit');
  check(m.thrown[0] > 0 && m.count === m.thrown[0] + m.thrown[1] && m.count > 3, 'bo3: count and thrown are not reset by a new leg');
  const countThen = m.count;
  const r2 = finish(m, 0);
  check(r2 && r2.legEnd && r2.matchEnd && r2.call.kind === 'win' && m.over && m.winner === 0 && eq(m.legs, [2, 0]) && m.count > countThen, 'bo3: two legs win the match, count kept going');
  const n = mk('x01', { start: 301, out: 'straight', legs: 3 }, 2, 0);
  finish(n, 0); // seat 0 takes leg 1; seat 1 begins leg 2
  const a = finish(n, 1);
  check(a && a.legWinner === 1 && !n.over && eq(n.legs, [1, 1]) && n.starter === 0 && n.turn === 0 && n.leg === 3, 'bo3: 1-1, and the starter flips back');
  const b = finish(n, 1);
  check(b && b.matchEnd && n.over && n.winner === 1 && eq(n.legs, [1, 2]), 'bo3: the other seat can win the decider');
  const s = mk('x01', { start: 301, out: 'straight', legs: 3 }, 1);
  finish(s, 0);
  check(s.over && s.winner === 0 && eq(s.legs, [1, 0]), 'bo3 alone: over when the leg is');
  s.reset();
  check(!s.over && s.count === 0 && eq(s.thrown, [0, 0]) && eq(s.legs, [0, 0]) && s.leg === 1 && s.winner === null && s.lastVisit === null && eq(s.opts, { start: 301, out: 'straight', legs: 3 }), 'reset: counts zero, same game and opts');
}

// ---- cricket -------------------------------------------------------------------

{
  const m = mk('cricket', {}, 2);
  check(m.game === 'cricket' && eq(m.scores, [0, 0]) && eq(m.opts, { points: true }), 'cricket: new match');
  let r = m.throwDart(H('T20'));
  check(r.counted.marks === 3 && r.counted.points === 0 && r.visitTotal === 3 && r.call.kind === 'closed' && r.call.text === '20 CLOSED', 'cricket: a treble closes the number, called');
  r = m.throwDart(H('20'));
  check(r.counted.marks === 0 && r.counted.points === 20 && m.scores[0] === 20 && r.visitTotal === 3, 'cricket: more on a closed number scores while the other has it open');
  r = m.throwDart(H('D19'));
  check(r.counted.marks === 2 && r.counted.points === 0 && r.visitTotal === 5 && r.visitEnd && r.turn === 1, 'cricket: a double is two marks, visit total counts marks');
  check(m.summary(0).marks[19] === 2 && m.summary(0).marks[20] === 3 && m.summary(0).closed === 1 && m.summary(0).points === 20 && m.summary(0).score === 20, 'cricket: summary marks, closed, points');
  r = m.throwDart(H('T19'));
  check(r.counted.marks === 3 && m.summary(1).marks[19] === 3, 'cricket: seat 1 closes 19 with a treble');
  r = m.throwDart(H('19'));
  check(r.counted.points === 19 && m.scores[1] === 19, 'cricket: seat 1 has 19 closed and seat 0 not: seat 1 scores on it');
  // seat 0 closes 19 (now seat 1 has closed 19, so no points)
  m.throwDart(H('MISS'));
  play(m, ['19']);
  check(m.summary(0).marks[19] === 3, 'cricket: seat 0 closes 19');
  play(m, ['D19']);
  check(m.scores[0] === 20, 'cricket: no points on a number both have closed');
  check(m.summary(0).marks[25] === 0, 'cricket: bull starts at 0');
  m.reset();
  r = m.throwDart(H('25'));
  check(r.counted.marks === 1 && m.summary(0).marks[25] === 1 && r.call === null, 'cricket: the 25 ring is one mark on the bull');
  r = m.throwDart(H('BULL'));
  check(r.counted.marks === 2 && m.summary(0).marks[25] === 3 && r.call.kind === 'closed' && r.call.text === 'BULL CLOSED', 'cricket: the inner bull is two marks, closes the bull, BULL CLOSED beats BULLSEYE');
  r = m.throwDart(H('BULL'));
  check(r.counted.marks === 0 && r.counted.points === 50 && m.scores[0] === 50 && r.call.kind === 'bull' && r.call.text === 'BULLSEYE', 'cricket: bull points are 25 a mark, BULLSEYE when it counted');
  m.reset();
  check(m.throwDart(H('BULL')).call.kind === 'bull', 'cricket: an inner bull that marks calls BULLSEYE');
  // numbers outside play
  m.reset();
  const o = play(m, ['T14', 'MISS', 'OUT']);
  check(o.every((x) => x.counted.marks === 0 && x.counted.points === 0) && o[2].call.kind === 'bounce' && m.scores[0] === 0, 'cricket: 14, a miss and a bounce count for nothing');
}
{
  // The win needs the points.
  const m = mk('cricket', {}, 2);
  const open = ['T20', 'T19', 'T18', 'T17', 'T16', 'T15', 'BULL'];
  // Seat 1 first gets ahead on points.
  m.throwDart(H('T20')); m.throwDart(H('MISS')); m.throwDart(H('MISS')); // seat 0 closes 20
  play(m, ['T20', '20', '20']); // seat 1 closes 20 (no points: seat 0 closed it)... both closed
  check(m.scores[0] === 0 && m.scores[1] === 0, 'cricket: both closed: no points');
  play(m, ['T19', 'T18', 'T17']); // seat 0
  play(m, ['T19', 'T19', 'T19']); // seat 1: closes 19, then 6 more marks on 19... scoring? seat 0 closed 19: no
  play(m, ['T16', 'T15', 'BULL']); // seat 0 now has 20 19 18 17 16 15 and bull 2 marks
  check(m.summary(0).closed === 6 && m.summary(0).marks[25] === 2 && !m.over, 'cricket: six closed and bull on two');
  // seat 1 scores points on 18 (seat 0 closed it? yes). Use number seat 0 has not closed: bull.
  play(m, ['T17', 'MISS', 'MISS']); // seat 1: 17 closed by seat 0, seat 1 has 3 marks: no points
  const r = m.throwDart(H('25')); // seat 0 closes the bull but points 0 vs 0: wins (>=)
  check(r.matchEnd && m.over && m.winner === 0 && r.call.kind === 'win' && r.call.text === 'WINNER', 'cricket: closing all seven with equal points wins');
  void open;
}
{
  // Behind on points: closing everything does not win until the points catch up.
  const m = mk('cricket', {}, 2);
  // Seat 0 scores points on 20: T20 then 20, 20 (60)
  play(m, ['T20', '20', '20']); // seat 0: 20 closed + 40 points
  check(m.scores[0] === 40, 'cricket: two extra 20s are 40');
  // seat 1 closes everything but 20 is closed by seat 0, so seat 1 must close it too.
  const seq = ['T20', 'T19', 'T18', 'T17', 'T16', 'T15', 'BULL'];
  // seat 1: one visit of three darts, so spread across visits with seat 0 missing in between.
  const feed = (labels) => {
    const out = [];
    for (const l of labels) {
      out.push(m.throwDart(H(l)));
      if (m.turn === 0 && !m.over) {
        // seat 0 passes with misses until seat 1 is on turn again
        for (let i = 0; i < 3 && m.turn === 0 && !m.over; i++) m.throwDart(H('MISS'));
      }
    }
    return out;
  };
  // seat 1 plays 3 darts first (it is on turn now)
  const rs = [];
  for (const l of seq) {
    while (m.turn !== 1 && !m.over) m.throwDart(H('MISS'));
    rs.push(m.throwDart(H(l)));
    if (m.over) break;
  }
  void feed;
  // The bull is a 2-mark dart, so seat 1 needs a second bull to close it.
  check(m.summary(1).closed === 6 && !m.over, 'cricket: seat 1 has six closed and 40 behind');
  while (m.turn !== 1) m.throwDart(H('MISS'));
  const r = m.throwDart(H('25'));
  check(m.summary(1).closed === 7 && !r.matchEnd && !m.over && m.scores[1] < m.scores[0], 'cricket: all seven closed but behind on points: no win yet');
  // seat 1 catches up by scoring on the bull? bull is closed for seat 1, open for seat 0
  let guard = 0;
  while (!m.over && guard++ < 20) {
    if (m.turn === 1) m.throwDart(H('BULL'));
    else m.throwDart(H('MISS'));
  }
  check(m.over && m.winner === 1 && m.scores[1] >= m.scores[0], 'cricket: the win comes once the points are level or better');
}
{
  // Quick (no points).
  const m = mk('cricket', { points: false }, 2);
  play(m, ['T20', '20', '20']);
  check(m.scores[0] === 0 && m.summary(0).points === 0, 'cricket quick: no points');
  let r;
  for (const l of ['T19', 'T18', 'T17', 'T16', 'T15', 'BULL', '25']) {
    while (m.turn !== 0) m.throwDart(H('MISS'));
    r = m.throwDart(H(l));
  }
  check(r.matchEnd && m.winner === 0 && r.call.kind === 'win', 'cricket quick: closing all seven wins at once');
}
{
  // One player: no points, over when all closed; result is thrown[0].
  const m = mk('cricket', {}, 1);
  let r = play(m, ['T20', '20', 'T19', 'T18', 'T17', 'T16', 'T15', 'BULL']);
  check(m.scores[0] === 0 && !m.over && m.turn === 0, 'cricket alone: no points, turn is 0');
  r = m.throwDart(H('25'));
  check(r.matchEnd && m.over && m.winner === 0 && m.thrown[0] === 9 && m.turn === 0, 'cricket alone: over when all seven are closed; thrown is the result');
}

// ---- Around the Clock ----------------------------------------------------------

{
  const m = mk('clock', {}, 2);
  check(m.game === 'clock' && eq(m.scores, [0, 0]) && eq(m.opts, {}), 'clock: new match');
  let s = m.summary(0);
  check(s.next === 1 && s.done === 0 && s.score === 0, 'clock summary at the start');
  let r = m.throwDart(H('5'));
  check(r.counted === 0 && r.visitTotal === 0 && s.next === 1, 'clock: the wrong number counts 0');
  r = m.throwDart(H('D1'));
  check(r.counted === 1 && r.visitTotal === 1 && m.summary(0).next === 2 && m.summary(0).done === 1, 'clock: any ring of the next number is one step');
  r = m.throwDart(H('T2'));
  check(r.counted === 1 && r.visitTotal === 2 && m.summary(0).next === 3 && r.visitEnd && r.turn === 1 && m.scores[0] === 2, 'clock: a treble is one step; visit total counts targets');
  r = m.throwDart(H('OUT'));
  check(r.counted === 0 && r.call.kind === 'bounce' && m.summary(1).next === 1, 'clock: a bounce counts for nothing');
  m.throwDart(H('MISS'));
  r = m.throwDart(H('1'));
  check(m.summary(1).next === 2 && r.counted === 1, 'clock: seats progress separately');
  m.reset();
  // walk seat 0 through to 20, others miss
  const order = [];
  for (let n = 1; n <= 20; n++) order.push(String(n));
  for (const l of order) {
    while (m.turn !== 0) m.throwDart(H('MISS'));
    m.throwDart(H(l));
  }
  check(m.summary(0).next === 25 && m.summary(0).done === 20 && m.scores[0] === 20, 'clock: after 20 the bull is next');
  while (m.turn !== 0) m.throwDart(H('MISS'));
  r = m.throwDart(H('BULL'));
  check(r.matchEnd && m.over && m.winner === 0 && r.call.kind === 'win' && r.call.text === 'WINNER' && m.summary(0).done === 21 && m.summary(0).next === 0 && m.scores[0] === 21, 'clock: the inner bull wins at once');
  const o = mk('clock', {}, 2);
  for (const l of order) {
    while (o.turn !== 1) o.throwDart(H('MISS'));
    o.throwDart(H(l));
  }
  while (o.turn !== 1) o.throwDart(H('MISS'));
  r = o.throwDart(H('25'));
  check(r.matchEnd && o.winner === 1, 'clock: the 25 ring is the bull too');
  // the bull is not a number
  const p = mk('clock', {}, 1);
  r = p.throwDart(H('BULL'));
  check(r.counted === 0 && p.summary(0).next === 1 && r.call === null, 'clock: the bull early counts for nothing, no BULLSEYE');
  // alone
  for (const l of order) p.throwDart(H(l));
  check(p.summary(0).next === 25 && p.turn === 0, 'clock alone: turn stays 0');
  r = p.throwDart(H('BULL'));
  check(r.matchEnd && p.over && p.winner === 0 && p.thrown[0] === 22, 'clock alone: over on the bull, thrown is the result');
  // bull call on the winning dart is 'win', not 'bull'
}

// ---- Count-Up ------------------------------------------------------------------

{
  const m = mk('countup', {}, 2);
  check(m.game === 'countup' && eq(m.opts, { rounds: 8 }), 'countup: new match');
  let s = m.summary(0);
  check(s.total === 0 && eq(s.rounds, []) && s.round === 1 && s.roundsMax === 8, 'countup summary at the start');
  let r = play(m, ['T20', 'T20', 'T20']);
  check(r[0].counted === 60 && r[2].visitTotal === 180 && r[2].call.kind === '180' && r[2].turn === 1, 'countup: darts add their score, 180 called');
  r = play(m, ['T20', 'T20', '20']);
  check(last(r).call.kind === 'ton' && last(r).call.text === '140', 'countup: a ton visit is called');
  r = play(m, ['BULL', 'MISS', 'OUT']);
  check(r[0].call.kind === 'bull' && r[2].call.kind === 'bounce' && r[1].counted === 0 && r[2].counted === 0 && m.scores[0] === 230, 'countup: bull, miss, bounce');
  s = m.summary(1);
  check(s.total === 140 && eq(s.rounds, [140]) && s.round === 2, 'countup: finished rounds and the round number');
  check(m.summary(0).round === 2 && eq(m.summary(0).rounds, [180, 50]) || m.summary(0).round === 3, 'countup: round number for seat 0');
  // play out eight rounds each: seat 0 throws 20s (60 per visit), seat 1 too -> tie
  const t = mk('countup', {}, 2);
  let rr;
  for (let i = 0; i < 48; i++) rr = t.throwDart(H('20'));
  check(t.over && t.tie && t.winner === null && rr.matchEnd && rr.call.kind === 'tie' && rr.call.text === 'A TIE' && eq(t.scores, [480, 480]) && t.count === 48, 'countup: eight rounds each and level totals is a tie');
  check(t.summary(0).round === 8 && t.summary(0).rounds.length === 8, 'countup: round capped at roundsMax when done');
  const u = mk('countup', {}, 2);
  for (let i = 0; i < 47; i++) u.throwDart(H(i < 24 ? 'T20' : '20'));
  check(!u.over && u.count === 47, 'countup: not over before the last dart');
  rr = u.throwDart(H('1'));
  check(u.over && !u.tie && u.winner === 0 && rr.call.kind === 'win' && rr.call.text === 'WINNER', 'countup: the higher total wins');
  const v = mk('countup', {}, 2, 1);
  for (let i = 0; i < 48; i++) rr = v.throwDart(H(v.turn === 1 ? 'MISS' : '5'));
  check(v.first === 1 && rr.seat === 0 && v.over && v.winner === 0 && eq(v.scores, [120, 0]), 'countup: seat 1 began, seat 0 threw last and won');
  // alone
  const a = mk('countup', {}, 1);
  for (let i = 0; i < 23; i++) a.throwDart(H('T20'));
  check(!a.over && a.turn === 0, 'countup alone: not over before eight rounds');
  rr = a.throwDart(H('T20'));
  check(rr.matchEnd && a.over && a.scores[0] === 24 * 60 && a.winner === 0 && !a.tie, 'countup alone: over after eight rounds, the total is the result');
  const f = mk('countup', { rounds: 2 }, 1);
  for (let i = 0; i < 6; i++) f.throwDart(H('1'));
  check(f.over && f.summary(0).roundsMax === 2, 'countup: rounds option');
}

// ---- misses, bounces, and a dart nobody can read, in every game ---------------------

for (const game of GAMES) {
  for (const players of [1, 2]) {
    const m = mk(game, {}, players);
    const before = JSON.stringify(m.scores);
    const a = m.throwDart(missHit());
    const b = m.throwDart(bounceHit());
    const c = m.throwDart(null);
    check(JSON.stringify(m.scores) === before && m.thrown[0] === 3 && m.count === 3, `${game} (${players}p): a miss, a bounce and garbage use darts and score nothing`);
    check(a.hit.ring === 'miss' && b.hit.ring === 'bounce' && c.hit.ring === 'miss', `${game} (${players}p): hits normalised`);
    const zero = (x) => (typeof x.counted === 'object' ? x.counted.marks === 0 && x.counted.points === 0 : x.counted === 0);
    check(zero(a) && zero(b) && zero(c) && !a.bust && b.call && b.call.kind === 'bounce', `${game} (${players}p): counted nothing, bounce is called`);
    check(c.visitEnd && c.turn === (players === 2 ? 1 : 0) && m.dart === 1, `${game} (${players}p): the third dart ends the visit`);
  }
}

// ---- the visit, results, one player ------------------------------------------------

{
  const m = mk('x01', {}, 2);
  const r = m.throwDart(H('T20'));
  check(eq(Object.keys(r).sort(), ['bust', 'call', 'counted', 'dart', 'hit', 'legEnd', 'legWinner', 'matchEnd', 'seat', 'turn', 'visitEnd', 'visitTotal', 'why'].sort()), 'result has the contract keys');
  check(r.why === null, 'a dart that does not bust has no why');
  check(eq(m.visit.map((h) => h.label), ['T20']) && m.dart === 2 && m.dartsLeft === 2 && r.dart === 1 && r.seat === 0 && r.turn === 0 && !r.visitEnd && r.visitTotal === 60 && r.counted === 60 && !r.legEnd && r.legWinner === null && !r.matchEnd, 'result and visit mid-visit');
  const solo = mk('x01', {}, 1);
  play(solo, ['1', '1', '1', '1']);
  check(solo.turn === 0 && solo.thrown[1] === 0 && solo.summary(0).rows.length === 1, 'one player: turn stays 0 across visits');
}

// ---- getState / setState: identical play from any moment --------------------------

/** A small deterministic generator. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const RINGS = ['single', 'double', 'treble'];
/** A dart for the seat on turn: steered toward progress so every game ends, noisy enough to bust and miss. */
function pick(m, rnd) {
  const x = rnd();
  if (x < 0.08) return H('MISS');
  if (x < 0.12) return H('OUT');
  const s = m.summary(m.turn);
  if (m.game === 'x01' && rnd() < 0.3) {
    const c = checkout(s.left, m.dartsLeft, m.opts.out) || checkout(s.left, 3, m.opts.out);
    if (c) return H(rnd() < 0.7 ? c[0] : 'T19');
    if (s.left > 60) return H(rnd() < 0.5 ? 'T20' : 'T19');
  }
  if (m.game === 'clock' && rnd() < 0.3) return H(s.next === 25 ? 'BULL' : String(s.next));
  if (m.game === 'cricket' && rnd() < 0.4) {
    const open = [20, 19, 18, 17, 16, 15, 25].filter((n) => s.marks[n] < 3);
    if (open.length) {
      const n = open[Math.floor(rnd() * open.length)];
      if (n === 25) return H(rnd() < 0.5 ? 'BULL' : '25');
      return H(`${RINGS[Math.floor(rnd() * 3)][0].toUpperCase()}${n}`.replace('S', ''));
    }
  }
  const n = 1 + Math.floor(rnd() * 20);
  const k = Math.floor(rnd() * 5);
  if (k === 3) return H('25');
  if (k === 4 && rnd() < 0.3) return H('BULL');
  return H(`${['', 'D', 'T'][Math.floor(rnd() * 3)]}${n}`);
}

const FUZZ = [
  ['x01', { start: 301, out: 'double', legs: 1 }, 2],
  ['x01', { start: 301, out: 'double', legs: 3 }, 2],
  ['x01', { start: 301, out: 'straight', legs: 3 }, 2],
  ['x01', { start: 501, out: 'double', legs: 1 }, 1],
  ['x01', { start: 301, out: 'straight', legs: 3 }, 1],
  ['cricket', { points: true }, 2],
  ['cricket', { points: false }, 2],
  ['cricket', { points: true }, 1],
  ['clock', {}, 2],
  ['clock', {}, 1],
  ['countup', { rounds: 8 }, 2],
  ['countup', { rounds: 8 }, 1],
];
for (const [game, opts, players] of FUZZ) {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const rnd = rng(seed * 7919 + players);
    const m = mk(game, opts, players, seed % 2);
    let ok = true;
    let darts = 0;
    let legs = 0;
    let busts = 0;
    let why = '';
    while (!m.over && darts < 4000) {
      // A twin from the state at this very moment (mid-visit included), made through JSON like a message.
      const twin = createMatch({ game: 'cricket', players });
      twin.setState(JSON.parse(JSON.stringify(m.getState())));
      if (JSON.stringify(twin.getState()) !== JSON.stringify(m.getState())) { ok = false; why = 'state differs after setState'; break; }
      if (twin.turn !== m.turn || twin.dart !== m.dart || twin.count !== m.count || JSON.stringify(twin.summary(0)) !== JSON.stringify(m.summary(0)) || JSON.stringify(twin.summary(1)) !== JSON.stringify(m.summary(1))) { ok = false; why = 'getters or summary differ'; break; }
      const hit = pick(m, rnd);
      const ra = m.throwDart(hit);
      const rb = twin.throwDart(hit);
      if (JSON.stringify(ra) !== JSON.stringify(rb) || JSON.stringify(m.getState()) !== JSON.stringify(twin.getState())) { ok = false; why = `diverged at dart ${darts}`; break; }
      if (ra.legEnd) legs++;
      if (ra.bust) busts++;
      darts++;
    }
    check(ok && m.over, `${game} ${JSON.stringify(opts)} ${players}p seed ${seed}: twin from getState at every dart plays on identically (${darts} darts${legs ? `, ${legs} legs` : ''}${busts ? `, ${busts} busts` : ''})${why ? ' ' + why : ''}`);
    check(m.count === darts && m.thrown[0] + m.thrown[1] === darts, `${game} ${players}p seed ${seed}: count equals darts thrown`);
  }
}
{
  // setState does not alias, and survives garbage.
  const m = mk('x01', { start: 301 }, 2);
  play(m, ['T20', '1']);
  const st = m.getState();
  const n = mk('x01', { start: 301 }, 2);
  n.setState(st);
  n.throwDart(H('T20'));
  check(JSON.stringify(st) === JSON.stringify(m.getState()), 'setState does not alias the state it was given');
  const before = JSON.stringify(n.getState());
  n.setState(null); n.setState({}); n.setState({ game: 'nope' }); n.setState(5);
  check(JSON.stringify(n.getState()) === before, 'setState ignores nonsense');
  check(Array.isArray(JSON.parse(JSON.stringify(m.getState())).visit), 'getState is plain JSON');
}

// ---- reset ---------------------------------------------------------------------

{
  const m = mk('x01', { start: 301 }, 2, 0);
  play(m, ['T20', 'T20', 'T20', '5']);
  m.reset({ firstSeat: 1 });
  check(m.turn === 1 && m.first === 1 && m.starter === 1 && m.count === 0 && eq(m.thrown, [0, 0]) && eq(m.scores, [301, 301]) && m.lastVisit === null && eq(m.visit, []) && m.dart === 1, 'reset: new match, firstSeat honoured, opts kept');
  m.reset({ game: 'cricket' });
  check(m.game === 'cricket' && eq(m.opts, { points: true }) && m.turn === 0 && eq(m.scores, [0, 0]), 'reset: another game takes its default opts');
  m.reset({ game: 'countup', opts: { rounds: 3 } });
  check(m.game === 'countup' && eq(m.opts, { rounds: 3 }) && m.summary(0).roundsMax === 3, 'reset: game and opts');
  m.reset({ game: 'clock' });
  m.reset({});
  check(m.game === 'clock', 'reset: nothing changed keeps the game');
  const s = mk('x01', {}, 1);
  s.reset({ firstSeat: 1 });
  check(s.turn === 0, 'reset: one player stays on seat 0');
}

// ---- summaries -----------------------------------------------------------------

{
  for (const g of GAMES) {
    const m = mk(g, {}, 2);
    const s = m.summary(1);
    check(s.game === g && s.seat === 1 && typeof s.score === 'number' && s.legs === 0 && s.thrown === 0, `${g}: summary base fields`);
  }
  const c = mk('cricket', {}, 2).summary(0);
  check(eq(Object.keys(c.marks).sort(), ['15', '16', '17', '18', '19', '20', '25']) && c.closed === 0 && c.points === 0, 'cricket summary fields');
  const k = mk('clock', {}, 2).summary(0);
  check(k.next === 1 && k.done === 0, 'clock summary fields');
  const u = mk('countup', {}, 2).summary(0);
  check(eq(Object.keys(u).sort(), ['game', 'legs', 'round', 'roundsMax', 'rounds', 'score', 'seat', 'thrown', 'total'].sort()), 'countup summary fields');
  const x = mk('x01', {}, 2).summary(0);
  check(eq(Object.keys(x).sort(), ['avg', 'game', 'hint', 'left', 'legs', 'rows', 'score', 'seat', 'start', 'thrown'].sort()), 'x01 summary fields');
  const m = mk('x01', { start: 301, legs: 3, out: 'straight' }, 2);
  const w = (n) => { for (let i = 0; i < n; i++) m.throwDart(H('MISS')); };
  w(3);
  play(m, ['T20', 'T20', 'T20']);
  check(eq(m.summary(1).rows, [{ scored: 180, left: 121, bust: false }]) && m.summary(1).score === 121, 'x01 summary rows: scored, left');
  const solo = mk('cricket', {}, 1);
  check(solo.summary(0).points === 0, 'cricket alone summary');
}

// ---- calls: priority -----------------------------------------------------------

{
  // win > leg > bust > 180 > ton > closed > bull > bounce, with real darts.
  const m = mk('x01', { start: 301, out: 'straight', legs: 3 }, 2);
  // seat 0 finish while a ton visit: 301: T20 T20 T20 (121) | seat 1 misses | 121: T20 T20 1 = bust? 121-60-60 = 1, then '1' -> 0 straight = leg win with 121 visit
  play(m, ['T20', 'T20', 'T20']);
  play(m, ['MISS', 'MISS', 'MISS']);
  const r = play(m, ['T20', 'T20', '1']);
  check(last(r).call.kind === 'leg' && last(r).visitTotal === 121, 'priority: a leg beats a ton');
  const b = mk('countup', {}, 2);
  const x = play(b, ['T20', 'T20', 'BULL']);
  check(last(x).call.kind === 'ton' && x[2].visitTotal === 170, 'priority: ton beats bull on the last dart');
  const one = mk('x01', { start: 301 }, 1);
  play(one, ['T20', 'T20', 'T20', 'T20', 'T20']); // 121 -> 61 -> 1 is a bust on the second
  const e = play(one, ['T19', 'T19', 'BULL']); // 121 -> 64 -> 7 -> bust
  check(e[2].bust && e[2].call.kind === 'bust', 'priority: bust beats bull');
  const mid = mk('x01').throwDart(H('OUT'));
  check(mid.call.kind === 'bounce', 'bounce called when nothing else applies');
}

// ---- checkout ------------------------------------------------------------------

const val = (l) => {
  if (l === 'BULL') return 50;
  if (l === '25') return 25;
  const p = parseTarget(l);
  return p.n * (p.ring === 'treble' ? 3 : p.ring === 'double' ? 2 : 1);
};
const isDouble = (l) => l === 'BULL' || /^D\d+$/.test(l);
check(eq(checkout(170, 3, 'double'), ['T20', 'T20', 'BULL']), 'checkout 170 is T20 T20 BULL');
check(eq(checkout(167, 3, 'double'), ['T20', 'T19', 'BULL']), 'checkout 167 is T20 T19 BULL');
check(eq(checkout(164, 3, 'double'), ['T20', 'T18', 'BULL']), 'checkout 164 is T20 T18 BULL');
check(eq(checkout(161, 3, 'double'), ['T20', 'T17', 'BULL']), 'checkout 161 is T20 T17 BULL');
check(eq(checkout(160, 3, 'double'), ['T20', 'T20', 'D20']), 'checkout 160 is T20 T20 D20');
check(eq(checkout(100, 3, 'double'), ['T20', 'D20']), 'checkout 100 is T20 D20');
check(eq(checkout(50, 3, 'double'), ['BULL']), 'checkout 50 is BULL');
check(eq(checkout(40, 3, 'double'), ['D20']) && eq(checkout(32, 3, 'double'), ['D16']), 'checkout 40 and 32 are D20 and D16');
check(eq(checkout(3, 3, 'double'), ['1', 'D1']) && eq(checkout(2, 3, 'double'), ['D1']), 'checkout 3 and 2');
check(eq(checkout(141, 3, 'double'), ['T20', 'T19', 'D12']), 'checkout 141 is T20 T19 D12');
for (const n of [169, 168, 166, 165, 163, 162, 159]) check(checkout(n, 3, 'double') === null, `checkout ${n} has none`);
check(checkout(1, 3, 'double') === null && checkout(0, 3, 'double') === null && checkout(-5, 3, 'double') === null && checkout(171, 3, 'double') === null && checkout(500, 3, 'double') === null && checkout(NaN, 3, 'double') === null, 'checkout: nothing for 1, 0, negatives, above 170, NaN');
check(checkout(100, 1, 'double') === null && eq(checkout(100, 2, 'double'), ['T20', 'D20']), 'checkout: 100 needs two darts');
check(eq(checkout(40, 1, 'double'), ['D20']) && checkout(41, 1, 'double') === null, 'checkout: one dart in hand');
check(checkout(110, 2, 'double') !== null && checkout(121, 2, 'double') === null && checkout(121, 3, 'double') !== null, 'checkout: two darts in hand (110 yes, 121 no)');
check(eq(checkout(121, 3, 'double')[0], 'T20'), 'checkout: starts on T20 where it can');
check(eq(checkout(170, 3, 'straight'), ['T20', 'T20', 'BULL']) && eq(checkout(180, 3, 'straight'), ['T20', 'T20', 'T20']), 'checkout straight: 170 and 180');
check(checkout(181, 3, 'straight') === null && checkout(0, 3, 'straight') === null, 'checkout straight: nothing above 180');
check(eq(checkout(1, 3, 'straight'), ['1']) && eq(checkout(60, 3, 'straight'), ['T20']) && eq(checkout(25, 1, 'straight'), ['25']), 'checkout straight: one dart where one will do');
check(eq(checkout(100, 3, 'straight'), ['T20', 'D20']) || checkout(100, 3, 'straight').length === 2, 'checkout straight: 100 in two');
{
  // Every answer sums to `left`, ends as `out` requires, and is the shortest there is.
  let bad = '';
  let nulls = [];
  let unshort = '';
  const reachable = (left, d, out) => {
    // brute force over real darts
    const all = [];
    for (let n = 1; n <= 20; n++) all.push({ v: n, d: false }, { v: 2 * n, d: true }, { v: 3 * n, d: false });
    all.push({ v: 25, d: false }, { v: 50, d: true });
    const go = (rem, k) => {
      if (k === 1) return all.some((x) => x.v === rem && (out === 'straight' || x.d));
      return all.some((x) => x.v < rem && go(rem - x.v, k - 1));
    };
    for (let k = 1; k <= d; k++) if (go(left, k)) return k;
    return 0;
  };
  for (const out of ['double', 'straight']) {
    const max = out === 'double' ? 170 : 180;
    for (let left = 2; left <= max; left++) {
      for (let d = 1; d <= 3; d++) {
        const c = checkout(left, d, out);
        const want = reachable(left, d, out);
        if (!c) {
          if (want) bad += ` ${out} ${left}/${d} none but possible;`;
          if (d === 3 && out === 'double') nulls.push(left);
          continue;
        }
        if (!want) { bad += ` ${out} ${left}/${d} answered but impossible;`; continue; }
        const sum = c.reduce((a, l) => a + val(l), 0);
        if (sum !== left) bad += ` ${out} ${left}/${d} sums to ${sum};`;
        if (c.length > d) bad += ` ${out} ${left}/${d} too long;`;
        if (c.length !== want) unshort += ` ${out} ${left}/${d} length ${c.length} not ${want};`;
        if (out === 'double' && !isDouble(last(c))) bad += ` ${out} ${left}/${d} ends on ${last(c)};`;
        if (c.some((l) => !parseTarget(l))) bad += ` ${out} ${left}/${d} bad label;`;
      }
    }
  }
  check(bad === '', `checkout: every answer for 2..170 (double) and 2..180 (straight), 1 to 3 darts, sums and ends right${bad}`);
  check(unshort === '', `checkout: every answer is the shortest there is${unshort}`);
  check(eq(nulls, [159, 162, 163, 165, 166, 168, 169]), `checkout: with three darts the double-out finishless are exactly the seven (${nulls})`);
  const first = {};
  for (let l = 61; l <= 170; l++) {
    const c = checkout(l, 3, 'double');
    if (c && c.length > 1) first[c[0]] = (first[c[0]] || 0) + 1;
  }
  check((first.T20 || 0) > 40, 'checkout: most finishes start on T20');
  const ends = {};
  for (let l = 2; l <= 40; l++) {
    const c = checkout(l, 3, 'double');
    if (c.length === 1) ends[l] = c[0];
  }
  check(ends[40] === 'D20' && ends[36] === 'D18' && ends[24] === 'D12' && ends[16] === 'D8' && ends[20] === 'D10', 'checkout: the usual doubles for the one-dart finishes');
  const a = checkout(100, 2, 'double');
  a.push('X');
  check(eq(checkout(100, 2, 'double'), ['T20', 'D20']), 'checkout: the caller cannot change the cached answer');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log('all ok');
