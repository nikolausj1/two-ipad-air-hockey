// Headless test for ticket payouts and the wallet.
// Run: node tools/recroom-tickets-test.mjs   (exit 1 on a failure)
import { RATES, MIN_TICKETS, payout, bowlingStats } from '../public/recroom/tickets/payout.js';
import { PAPERS, PAPER_OF, paperOf } from '../public/recroom/tickets/fanfold.js';
import { createWallet, LIFETIME_KEY, SESSION_KEY } from '../public/recroom/tickets/wallet.js';
import { createMatch } from '../public/recroom/games/bowling/rules.js';
import { createBooth, LOCK_HOLD_MS } from '../public/recroom/tickets/booth.js';

let failures = 0;
let checks = 0;
function check(cond, msg) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const texts = (r) => r.lines.map((l) => l.text);
const sums = (r) => r.lines.reduce((s, l) => s + l.n, 0) === r.total;
const short = (r) => r.lines.every((l) => l.text.length < 32 && /^\d+ for /.test(l.text) && l.n > 0);

// ---- alley -------------------------------------------------------------------
{
  const r = payout('alley', { score: 187, hundreds: 1, lastBall: 0, won: true });
  check(eq(texts(r), ['6 for 187 points', '2 for a 100', '3 for the win']) && r.total === 11, 'alley 187 + one 100 + win: 6, 2, 3 = 11');
  check(sums(r) && short(r), 'alley lines sum to total and are short');
}
{
  const r = payout('alley', { score: 300, hundreds: 2, lastBall: 100, won: null });
  check(eq(texts(r), ['10 for 300 points', '4 for two 100s', '10 for a 100 on the last ball']) && r.total === 24, 'alley: two 100s, a last-ball 100, no win line when won is null');
}
check(payout('alley', { score: 90, ticketPoints: 10 }).lines[0].text === '9 for 90 points', 'alley honours ticketPoints');
check(payout('alley', { score: 90, ticketPoints: 0 }).lines[0].text === '3 for 90 points', 'alley ticketPoints 0 falls back to 30');
check(payout('alley', { hundreds: 12 }).lines[0].text === '24 for 12 100s', 'alley counts above nine in digits');
check(eq(texts(payout('alley', { score: 40, won: false })), ['1 for 40 points', '1 for playing']), 'alley: 40 points tops up to the minimum, lost');
check(RATES.alley.ticketPoints === 30 && RATES.alley.perHundred === 2 && RATES.alley.lastBallHundred === 10 && RATES.alley.win === 3, 'alley rates');

// ---- shuffleboard ------------------------------------------------------------
{
  const r = payout('shuffleboard', { points: 15, hangers: 1, won: true, shutout: false });
  check(eq(texts(r), ['15 for 15 points', '2 for a hanger', '3 for the win']) && r.total === 20, 'shuffleboard 15-6 win with a hanger = 20');
  check(sums(r) && short(r), 'shuffleboard lines sum and are short');
}
{
  const r = payout('shuffleboard', { points: 15, hangers: 3, won: true, shutout: true });
  check(eq(texts(r), ['15 for 15 points', '6 for three hangers', '10 for a shutout', '3 for the win']) && r.total === 34, 'shuffleboard shutout');
}
check(!texts(payout('shuffleboard', { points: 5, won: false, shutout: true })).some((t) => /shutout/.test(t)), 'no shutout bonus unless you won');
check(eq(texts(payout('shuffleboard', { points: 1 })), ['1 for 1 point', '1 for playing']), 'shuffleboard: one point is singular, topped up');
check(RATES.shuffleboard.perPoint === 1 && RATES.shuffleboard.perHanger === 2 && RATES.shuffleboard.shutout === 10 && RATES.shuffleboard.win === 3, 'shuffleboard rates');

// ---- bowling marks -----------------------------------------------------------
/** A sheet's marks from a list of pin counts, via the real rules. */
function marksOf(list, frames = 10, fouls = []) {
  const m = createMatch({ players: 1, frames });
  list.forEach((p, i) => m.roll(p, fouls[i] ? { foul: true } : undefined));
  return m.sheet(0).map((f) => f.marks);
}
const X = ['X'];
const st = (marks) => bowlingStats(marks);

check(st([X, X, X]).turkeys === 1, 'three strikes in a row is one turkey');
check(st([X, X, X, X, X, X]).turkeys === 2, 'six in a row is two turkeys');
check(st([X, X, X, X, X]).turkeys === 1, 'five in a row is one turkey');
check(st([X, X, ['7', '/'], X, X]).turkeys === 0, 'a spare breaks the run');
check(st([X, X, X, ['-', '3'], X, X, X]).turkeys === 2, 'two separate runs of three');
check(st([X, X, X, X, X, X, X, X, X, ['X', 'X', 'X']]).turkeys === 4 && st([X, X, X, X, X, X, X, X, X, ['X', 'X', 'X']]).strikes === 12, 'a perfect game: 12 strikes, 4 turkeys');
{
  const perfect = marksOf(Array(12).fill(10));
  check(st(perfect).strikes === 12 && st(perfect).turkeys === 4 && st(perfect).clean, 'perfect game from the real rules: 12, 4, clean');
  const r = payout('bowling', { score: 300, marks: perfect, won: true });
  check(eq(texts(r), ['30 for 300 pins', '12 for 12 strikes', '20 for four turkeys', '5 for a clean game', '3 for the win']) && r.total === 70, 'perfect game pays 70');
  check(sums(r) && short(r), 'bowling lines sum and are short');
}
{
  // strikes in frames 1-4 and 10th (X, 7, /)? Build a 142-ish game: frames 1-3 strikes (turkey), frame 4 a strike, rest open.
  const list = [10, 10, 10, 10, 3, 4, 3, 4, 3, 4, 3, 4, 3, 4, 3, 4, 3, 4];
  const marks = marksOf(list);
  const s = st(marks);
  check(s.strikes === 4 && s.turkeys === 1 && !s.clean, 'four strikes with a turkey, open frames: not clean');
  const r = payout('bowling', { score: 142, marks, won: true });
  check(eq(texts(r), ['14 for 142 pins', '4 for four strikes', '5 for a turkey', '3 for the win']) && r.total === 26, 'sample: 142 with four strikes incl. a turkey, win = 26');
}
{
  const r = payout('bowling', { score: 100, marks: [X, X, X, X, X, X], won: null });
  check(texts(r).includes('10 for two turkeys') && texts(r).includes('6 for six strikes'), 'two turkeys word as "two turkeys"');
  check(texts(payout('bowling', { score: 0, marks: [X] })).includes('1 for a strike'), 'one strike word as "a strike"');
}
// clean game
{
  const allSpares = marksOf(Array(21).fill(5));
  check(st(allSpares).clean && st(allSpares).strikes === 0, 'all spares is a clean game');
  const open = marksOf([9, 0, ...Array(18).fill(10)].slice(0, 20));
  check(!st(open).clean, 'one open frame is not clean');
  check(!st([X, X, ['3', '4']]).clean, 'an open frame breaks clean');
  check(!st([X, []]).clean, 'an unplayed frame is not clean');
}
// tenth frame
check(st([X, X, X, X, X, X, X, X, X, ['9', '/', '4']]).clean, 'tenth: a spare then a bonus ball counts as closed');
check(st([X, X, X, X, X, X, X, X, X, ['X', '5', '/']]).clean, 'tenth: strike then a spare on the extras counts as closed');
check(!st([X, X, X, X, X, X, X, X, X, ['9', '-']]).clean, 'tenth: an open two balls is not closed');
check(!st([X, X, X, X, X, X, X, X, X, ['8', '1']]).clean, 'tenth: 8 then 1 is open');
check(st([X, X, X, X, X, X, X, X, X, ['9', '/', 'X']]).strikes === 9 + 1, 'tenth: a strike on the bonus ball after a spare counts');
{
  // frames 1-8 strikes (8), frame 9 spare, tenth X X 4: runs 8 -> 2 turkeys, then X X -> 0
  const s = st([X, X, X, X, X, X, X, X, ['7', '/'], ['X', 'X', '4']]);
  check(s.turkeys === 2 && s.strikes === 10, 'tenth-frame strikes after a spare start a new run (8 -> 2, then 2 -> 0)');
}
{
  const s = st([['-', '5'], X, X, X, X, X, X, X, X, ['X', 'X', '4']]);
  check(s.strikes === 10 && s.turkeys === 3 && !s.clean, 'a run of 10 strikes = 3 turkeys, foul or gutter frame first is open');
}
check(!st([['F', '/'].slice(0, 1)]).clean, 'a lone foul frame is not clean');
{
  const marks = marksOf([10, 10, 10, 0, 10, 10, 10], 5, [0, 0, 0, 1, 0, 0, 0]);
  check(st(marks).turkeys >= 1, 'a foul ball is not a strike (breaks the run)');
}

// ---- darts -------------------------------------------------------------------
{
  const r = payout('darts', { visits: 21, bulls: 0, doubleBulls: 0, tons: 1, maxes: 0, checkout: 64, won: true });
  check(eq(texts(r), ['21 for 21 visits', '3 for a ton', '5 for a 64 checkout', '3 for the win']) && r.total === 32, 'sample: 501 in 21 visits, a ton, a 64 checkout, win = 32');
  check(sums(r) && short(r), 'darts lines sum and are short');
}
{
  const r = payout('darts', { visits: 15, bulls: 2, doubleBulls: 3, tons: 4, maxes: 1, checkout: 120, won: true });
  check(eq(texts(r), ['15 for 15 visits', '2 for two outer bulls', '6 for three bulls', '12 for four tons', '20 for a 180', '5 for a 120 checkout', '10 for a big checkout', '3 for the win']) && r.total === 73, 'darts: every line');
  check(sums(r) && short(r), 'darts big lines sum and are short');
}
check(eq(payout('darts', { checkout: 100, won: true }).lines.map((l) => l.n), [5, 10, 3]) && payout('darts', { checkout: 99 }).lines.length <= 2, 'checkout of 100 gets the +10, 99 does not');
check(!texts(payout('darts', { visits: 5, checkout: 99 })).some((t) => /big/.test(t)), 'no big checkout under 100');
check(texts(payout('darts', { maxes: 2, visits: 3 })).includes('40 for 180s'.replace('180s', 'two 180s')), 'two 180s');
check(texts(payout('darts', { visits: 1, doubleBulls: 1 })).join('|') === '1 for 1 visit|2 for a bull', 'singular visit and a bull');
check(RATES.darts.perVisit === 1 && RATES.darts.perOuterBull === 1 && RATES.darts.perBull === 2 && RATES.darts.perTon === 3 && RATES.darts.perMax === 20 && RATES.darts.checkout === 5 && RATES.darts.bigCheckout === 10 && RATES.darts.win === 3, 'darts rates');
check(RATES.bowling.pinsPer === 10 && RATES.bowling.perStrike === 1 && RATES.bowling.perTurkey === 5 && RATES.bowling.cleanGame === 5 && RATES.bowling.win === 3, 'bowling rates');

// ---- minimum, junk, unknown ---------------------------------------------------
check(MIN_TICKETS === 2, 'minimum is 2');
// ---- cornhole ----------------------------------------------------------------
{
  const r = payout('cornhole', { points: 21, holes: 3, airmails: 1, fourBaggers: 0, won: true });
  check(eq(texts(r), ['21 for 21 points', '6 for three cornholes', '3 for an airmail', '3 for the win']) && r.total === 33, 'cornhole 21 points, three holes, an airmail, win = 33');
  check(sums(r) && short(r), 'cornhole lines sum and are short');
}
{
  const r = payout('cornhole', { points: 12, holes: 4, airmails: 2, fourBaggers: 1, won: false });
  check(eq(texts(r), ['12 for 12 points', '8 for four cornholes', '6 for two airmails', '10 for a four-bagger']) && r.total === 36, 'cornhole: every line, a loss has no win line');
  check(sums(r) && short(r), 'cornhole big lines sum and are short');
}
check(eq(texts(payout('cornhole', { points: 1, holes: 1 })), ['1 for 1 point', '2 for a cornhole']), 'cornhole: singular point and a cornhole');
check(eq(texts(payout('cornhole', { points: 40, holes: 12, airmails: 10, fourBaggers: 2 })), ['40 for 40 points', '24 for 12 cornholes', '30 for 10 airmails', '20 for two four-baggers']), 'cornhole: counts above nine in digits, plural four-baggers');
check(RATES.cornhole.perPoint === 1 && RATES.cornhole.perHole === 2 && RATES.cornhole.perAirmail === 3 && RATES.cornhole.perFourBagger === 10 && RATES.cornhole.win === 3, 'cornhole rates');
check(PAPER_OF.cornhole === 'blue' && PAPERS.blue && paperOf('blue') === PAPERS.blue, 'cornhole prints on blue paper');
{
  const keys = ['face', 'faceDark', 'edge', 'ink', 'accent', 'band'];
  const same = keys.every((k) => typeof PAPERS.blue[k] === 'string' && /^#[0-9a-f]{6}$/i.test(PAPERS.blue[k])) && eq(Object.keys(PAPERS.blue).sort(), Object.keys(PAPERS.buff).sort());
  check(same, 'blue paper has the same fields as the others, all #rrggbb');
  check(Object.keys(PAPER_OF).every((g) => PAPERS[PAPER_OF[g]]), 'every game has a paper that exists');
}

// ---- hoops -------------------------------------------------------------------
{
  const r = payout('hoops', { score: 42, baskets: 15, bestStreak: 5, won: true });
  check(eq(texts(r), ['7 for 42 points', '3 for 15 baskets', '3 for a hot streak', '3 for the win']) && r.total === 16, 'hoops 42 points, 15 baskets, streak 5, win = 16');
  check(sums(r) && short(r), 'hoops lines sum and are short');
}
check(eq(texts(payout('hoops', { score: 60, baskets: 20, bestStreak: 10, won: false })), ['10 for 60 points', '4 for 20 baskets', '6 for a hot streak']), 'hoops: streak of 10 pays 6, a loss has no win line');
check(eq(texts(payout('hoops', { score: 12, baskets: 6, bestStreak: 4 })), ['2 for 12 points', '1 for 6 baskets']), 'hoops: streak of 4 pays nothing');
check(eq(texts(payout('hoops', { score: 6, baskets: 1, bestStreak: 1 })), ['1 for 6 points', '1 for playing']), 'hoops: one basket tops up to the minimum');
check(RATES.hoops.pointsPer === 6 && RATES.hoops.basketsPer === 5 && RATES.hoops.hotStreak === 3 && RATES.hoops.bigStreak === 6 && RATES.hoops.win === 3, 'hoops rates');
check(PAPER_OF.hoops === 'yellow' && PAPERS.yellow && paperOf('yellow') === PAPERS.yellow, 'hoops prints on yellow paper');
check(['face', 'faceDark', 'edge', 'ink', 'accent', 'band'].every((k) => /^#[0-9a-f]{6}$/i.test(PAPERS.yellow[k])) && eq(Object.keys(PAPERS.yellow).sort(), Object.keys(PAPERS.buff).sort()), 'yellow paper has the same fields as the others, all #rrggbb');

// ---- air hockey --------------------------------------------------------------
{
  const r = payout('airhockey', { goals: 7, against: 3, won: true });
  check(eq(texts(r), ['14 for seven goals', '3 for the win']) && r.total === 17, 'air hockey 7 to 3 win = 17');
  check(sums(r) && short(r), 'air hockey lines sum and are short');
}
{
  const r = payout('airhockey', { goals: 7, against: 0, won: true });
  check(eq(texts(r), ['14 for seven goals', '5 for a shutout', '3 for the win']) && r.total === 22, 'air hockey 7 to 0 shutout = 22');
  check(sums(r) && short(r), 'air hockey shutout lines sum and are short');
}
check(eq(texts(payout('airhockey', { goals: 4, against: 7, won: false })), ['8 for four goals']), 'air hockey: a loss pays the goals only');
check(eq(texts(payout('airhockey', { goals: 0, against: 0, won: false })), ['2 for playing']), 'air hockey: a draw-like 0 to 0 without a win is no shutout');
check(eq(texts(payout('airhockey', { goals: 5, against: 0 })), ['10 for five goals']), 'air hockey: no shutout line unless won is true');
check(eq(texts(payout('airhockey', { goals: 1, against: 5, won: false })), ['2 for a goal']), 'air hockey: one goal, singular');
check(eq(texts(payout('airhockey', { goals: 12, against: 11, won: true })), ['24 for 12 goals', '3 for the win']), 'air hockey: counts above nine in digits');
check(RATES.airhockey.perGoal === 2 && RATES.airhockey.shutout === 5 && RATES.airhockey.win === 3, 'air hockey rates');
check(PAPER_OF.airhockey === 'lilac' && PAPERS.lilac && paperOf('lilac') === PAPERS.lilac, 'air hockey prints on lilac paper');
check(['face', 'faceDark', 'edge', 'ink', 'accent', 'band'].every((k) => /^#[0-9a-f]{6}$/i.test(PAPERS.lilac[k])) && eq(Object.keys(PAPERS.lilac).sort(), Object.keys(PAPERS.buff).sort()), 'lilac paper has the same fields as the others, all #rrggbb');

// ---- foosball: 1 a goal, 3 the win, 5 a shutout
{
  const r = payout('foosball', { goals: 5, against: 2, won: true });
  check(eq(texts(r), ['5 for five goals', '3 for the win']) && r.total === 8 && sums(r) && short(r), 'foosball 5 to 2 win = 8');
}
check(eq(texts(payout('foosball', { goals: 5, against: 0, won: true })), ['5 for five goals', '5 for a shutout', '3 for the win']), 'foosball 5 to 0 shutout = 13');
check(eq(texts(payout('foosball', { goals: 3, against: 5, won: false })), ['3 for three goals']), 'foosball: a loss pays the goals only');
check(RATES.foosball.perGoal === 1 && RATES.foosball.shutout === 5 && RATES.foosball.win === 3, 'foosball rates');
check(PAPER_OF.foosball === 'red' && paperOf('red') === PAPERS.red && new Set(Object.values(PAPER_OF)).size === Object.keys(PAPER_OF).length, 'foosball prints on red paper, and no two games share a paper');
check(['face', 'faceDark', 'edge', 'ink', 'accent', 'band'].every((k) => /^#[0-9a-f]{6}$/i.test(PAPERS.red[k])) && eq(Object.keys(PAPERS.red).sort(), Object.keys(PAPERS.buff).sort()), 'red paper has the same fields as the others');

for (const g of ['alley', 'shuffleboard', 'bowling', 'darts', 'cornhole', 'hoops', 'airhockey', 'tabletennis', 'foosball']) {
  for (const f of [undefined, null, {}, 5, 'x', [], { score: 'abc', points: NaN, visits: -4, marks: 'no', hundreds: Infinity, holes: -2, airmails: 'x' }]) {
    const r = payout(g, f);
    check(r.total === 2 && eq(texts(r), ['2 for playing']) && sums(r), `${g} with ${JSON.stringify(f)} pays the minimum, 2 for playing`);
  }
}
check(eq(payout('alley', { score: 30 }).lines.map((l) => l.text), ['1 for 30 points', '1 for playing']), 'a top-up of one is "1 for playing"');
check(eq(payout('curling', { score: 99 }), { total: 2, lines: [{ text: '2 for playing', n: 2 }] }), 'an unknown game pays the minimum');
check(eq(payout(undefined, null), { total: 2, lines: [{ text: '2 for playing', n: 2 }] }), 'no game, no facts pays the minimum');
check(eq(payout('toString', {}).lines, [{ text: '2 for playing', n: 2 }]), 'prototype names are not games');
{
  const r = payout('alley', { score: 61.9, hundreds: 1.9 });
  check(Number.isInteger(r.total) && sums(r), 'fractions floor to whole tickets');
}

// ---- wallet ------------------------------------------------------------------
function fakeStore(init = {}) {
  const data = { ...init };
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, removeItem: (k) => { delete data[k]; } };
}
{
  const w = createWallet({ local: fakeStore(), session: fakeStore() });
  check(w.lifetime === 0 && w.session('me') === 0 && w.session('p2') === 0 && w.session('bot') === 0, 'a new wallet is empty');
  w.add('me', 5);
  w.add('p2', 3);
  w.add('bot', 7);
  check(w.session('me') === 5 && w.session('p2') === 3 && w.session('bot') === 7, 'session counts per who');
  check(w.lifetime === 8, 'lifetime counts me and p2 but not the bot');
  w.add('me', 0);
  w.add('me', -3);
  w.add('me', 1.5);
  w.add('me', NaN);
  w.add('nobody', 4);
  w.add(undefined, 4);
  check(w.session('me') === 5 && w.lifetime === 8, 'bad adds are ignored');
  check(w.session('nobody') === 0, 'an unknown who reads 0');
  w.resetSession();
  check(w.session('me') === 0 && w.session('p2') === 0 && w.session('bot') === 0 && w.lifetime === 8, 'resetSession zeroes the session, keeps lifetime');
}
{
  const w = createWallet({ local: fakeStore(), session: fakeStore() });
  const seen = [];
  const off = w.onChange((e) => seen.push(e));
  w.add('me', 4);
  w.add('bot', 2);
  w.resetSession();
  check(eq(seen, [{ who: 'me', session: 4, lifetime: 4 }, { who: 'bot', session: 2, lifetime: 4 }, { who: null, session: 0, lifetime: 4 }]), 'onChange fires after every add and the reset');
  off();
  w.add('me', 1);
  check(seen.length === 3, 'unsubscribe stops the callbacks');
  w.onChange(() => { throw new Error('boom'); });
  let threw = false;
  try { w.add('me', 1); } catch { threw = true; }
  check(!threw && w.session('me') === 2, 'a throwing listener does not break add');
  check(typeof w.onChange(null) === 'function', 'onChange with a non-function returns a no-op unsubscribe');
}
{
  const local = fakeStore();
  const session = fakeStore();
  const a = createWallet({ local, session });
  a.add('me', 6);
  a.add('bot', 2);
  check(eq(JSON.parse(local.data[LIFETIME_KEY]), { lifetime: 6 }) && eq(JSON.parse(session.data[SESSION_KEY]), { me: 6, p2: 0, bot: 2 }), 'counts are saved under their keys');
  const b = createWallet({ local, session });
  check(b.lifetime === 6 && b.session('me') === 6 && b.session('bot') === 2, 'a new wallet reads them back');
  const c = createWallet({ local, session: fakeStore() });
  check(c.lifetime === 6 && c.session('me') === 0, 'a closed tab keeps lifetime and loses the session');
  b.resetSession();
  check(createWallet({ local, session }).session('me') === 0, 'a reset is saved');
}
{
  const bad = fakeStore({ [LIFETIME_KEY]: '{not json', [SESSION_KEY]: '{"me":"lots","p2":-4,"bot":2.7}' });
  const w = createWallet({ local: bad, session: bad });
  check(w.lifetime === 0 && w.session('me') === 0 && w.session('p2') === 0 && w.session('bot') === 2, 'corrupt values read as 0');
  const odd = fakeStore({ [LIFETIME_KEY]: '42', [SESSION_KEY]: 'null' });
  const w2 = createWallet({ local: odd, session: odd });
  check(w2.lifetime === 0 && w2.session('me') === 0, 'non-object JSON reads as 0');
  w.add('me', 2);
  check(w.lifetime === 2, 'a wallet with corrupt storage still counts');
}
{
  const boom = () => { throw new Error('denied'); };
  const thrower = { getItem: boom, setItem: boom, removeItem: boom };
  let w;
  let ok = true;
  try {
    w = createWallet({ local: thrower, session: thrower });
    w.add('me', 3);
    w.add('p2', 1);
    w.resetSession();
    w.add('me', 2);
  } catch { ok = false; }
  check(ok && w.lifetime === 6 && w.session('me') === 2, 'throwing storage is ignored; counts live in memory');
}
{
  let w;
  let ok = true;
  try {
    w = createWallet({ local: null, session: null });
    w.add('me', 3);
  } catch { ok = false; }
  check(ok && w.lifetime === 3 && w.session('me') === 3, 'null storage works in memory');
}
{
  // Defaults: node has no localStorage/sessionStorage, or a throwing getter.
  let ok = true;
  let w;
  try { w = createWallet(); w.add('me', 2); } catch { ok = false; }
  check(ok && w.session('me') === 2, 'no argument at all: memory only');
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('SecurityError'); } });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get() { throw new Error('SecurityError'); } });
  try { w = createWallet(); w.add('me', 2); } catch { ok = false; }
  check(ok && w.lifetime === 2, 'a throwing globalThis.localStorage getter is survived');
  const fl = fakeStore();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: fl });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: fakeStore() });
  w = createWallet();
  w.add('p2', 5);
  check(JSON.parse(fl.data[LIFETIME_KEY]).lifetime === 5, 'defaults to globalThis.localStorage when present');
  if (saved) Object.defineProperty(globalThis, 'localStorage', saved);
  else delete globalThis.localStorage;
  delete globalThis.sessionStorage;
}

// ---- the booth's lock: no new game until the other player has their tickets (CONTRACT 39.3) --------
{
  const mem = () => { const m = {}; return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: (k) => { delete m[k]; } }; };
  // a fake clock for the 3 s hold
  const timers = new Map();
  let nextId = 1;
  const setTimer = (fn, ms) => { const id = nextId++; timers.set(id, { fn, ms }); return id; };
  const clearTimer = (id) => timers.delete(id);
  const fire = () => { for (const [id, t] of [...timers]) { timers.delete(id); t.fn(); } };
  const mk = (kind) => {
    const booth = createBooth({ wallet: createWallet({ local: mem(), session: mem() }), setTimer, clearTimer });
    booth.setPlayers(kind);
    const log = [];
    booth.onLock((l, why) => log.push(l + ':' + why));
    const mine = [];
    booth.onMine(() => mine.push(booth.out));
    return { booth, log, mine };
  };
  const tick = (s, sec) => { for (let i = 0; i < Math.round(sec * 60); i++) s.inner._tick(1 / 60); };
  const LAY = { vw: 768, vh: 1024, dpr: 1, slot: { x: 384, y: 205, w: 130 }, floorPx: 757, floor: 'carpet' };
  const strip = (booth, who) => { const s = booth.strip(who, { kind: 'paper' }); s.layout(LAY); return s; };
  const tearOff = (s) => { s.collect(); tick(s, 8); };

  check(LOCK_HOLD_MS === 3000, 'lock: the hold is 3 s');
  {
    const { booth, log, mine } = mk('one');
    const s = strip(booth, 'me');
    s.print(5, {});
    check(booth.out && !booth.locked && booth.lockWhy === null && log.length === 0, 'lock, one iPad: tickets out lock nothing (booth.out is true)');
    check(mine.includes(true), 'lock: onMine listeners are called when out changes');
    tearOff(s);
    check(!booth.out && !booth.locked, 'lock: torn off, out is false again');
    booth.dispose();
  }
  {
    const { booth, log } = mk('bot');
    const me = strip(booth, 'me');
    const bot = strip(booth, 'bot');
    me.print(5, {});
    check(!booth.locked, 'lock, computer: my own strip does not lock it');
    bot.print(0, {});
    check(!booth.locked, 'lock: a strip of 0 tickets locks nothing');
    bot.print(6, {});
    check(booth.locked && booth.lockWhy === 'strips' && log[log.length - 1] === 'true:strips', "lock, computer: the computer's untorn strip locks ('strips')");
    tick(bot, 8);
    check(booth.locked, 'lock: printed but not torn is still locked');
    tearOff(bot);
    check(!booth.locked && log[log.length - 1] === 'false:null', "lock: the computer's rip (not the landing) lets go");
    booth.dispose();
  }
  {
    const { booth } = mk('bot');
    const bot = strip(booth, 'bot');
    bot.print(4, {});
    check(booth.locked, 'lock, computer: locked while printing');
    bot.clear();
    check(!booth.locked, 'lock: clear() lets go');
    bot.print(4, {});
    bot.dispose();
    check(!booth.locked, 'lock: dispose() lets go');
    booth.dispose();
  }
  {
    const { booth, log } = mk('pass');
    const a = strip(booth, 'me');
    const b = strip(booth, 'p2');
    a.print(3, {});
    check(booth.locked && booth.lockWhy === 'strips', "lock, pass and play: one untorn strip locks ('strips')");
    b.print(8, {});
    tearOff(a);
    check(booth.locked, 'lock: still locked while the other strip is untorn');
    tearOff(b);
    check(!booth.locked && log.filter((x) => x === 'false:null').length === 1, 'lock: both torn, free, and said once');
    booth.dispose();
  }
  {
    const { booth } = mk('pass');
    const a = strip(booth, 'p2');
    a.print(3, {});
    booth.resetSession();
    check(!booth.locked && !booth.out, 'lock: resetSession lets go');
    a.print(3, {});
    booth.setPlayers('one');
    check(!booth.locked, 'lock: and one iPad never locks');
    booth.dispose();
  }
  {
    const { booth, log } = mk('duo');
    check(!booth.locked, 'lock, two iPads: nothing out, nothing said: free');
    booth.setThemOut(true);
    check(booth.locked && booth.lockWhy === 'them' && log[log.length - 1] === 'true:them', "lock: the other iPad's word locks ('them')");
    booth.setThemOut(false);
    check(!booth.locked && log[log.length - 1] === 'false:null', 'lock: its false lets go');
    booth.setThemOut(true);
    booth.setThemOut(null);
    check(!booth.locked, 'lock: null (it is gone) lets go');
    booth.setThemOut(true);
    booth.setPlayers('duo');
    check(!booth.locked, 'lock: setPlayers lets go of what the other iPad said');
    booth.dispose();
  }
  {
    const { booth, log } = mk('duo');
    const s = strip(booth, 'me');
    s.print(5, {});
    check(booth.locked && booth.lockWhy === 'them' && timers.size === 1, 'lock, two iPads: my own print holds the lock until the other iPad speaks');
    fire();
    check(!booth.locked && log[log.length - 1] === 'false:null', 'lock: after 3 s with no word the hold lets go');
    s.print(5, {});
    check(booth.locked, 'lock: a new print holds again');
    booth.setThemOut(false);
    check(!booth.locked && timers.size === 0, "lock: the other iPad's first word (false) lets the hold go at once");
    s.print(5, {});
    booth.setThemOut(true);
    check(booth.locked && timers.size === 0, 'lock: its word true keeps it locked, and the 3 s timer is not needed');
    booth.setThemOut(false);
    s.clear();
    check(!booth.locked && !booth.out, 'lock: clear() lets go');
    s.print(5, {});
    booth.resetSession();
    check(!booth.locked && timers.size === 0, 'lock: resetSession lets go of the hold');
    s.print(0, {});
    check(!booth.locked && timers.size === 0, 'lock: a strip of 0 tickets starts no hold');
    booth.dispose();
  }
  {
    const { booth } = mk('duo');
    const off = booth.onLock(() => {});
    check(typeof off === 'function', 'lock: onLock returns an unsubscribe function');
    off();
    booth.dispose();
  }
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
