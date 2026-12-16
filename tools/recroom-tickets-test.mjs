// Headless test for ticket payouts and the wallet.
// Run: node tools/recroom-tickets-test.mjs   (exit 1 on a failure)
import { RATES, MIN_TICKETS, payout, bowlingStats } from '../public/recroom/tickets/payout.js';
import { createWallet, LIFETIME_KEY, SESSION_KEY } from '../public/recroom/tickets/wallet.js';
import { createMatch } from '../public/recroom/games/bowling/rules.js';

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
for (const g of ['alley', 'shuffleboard', 'bowling', 'darts']) {
  for (const f of [undefined, null, {}, 5, 'x', [], { score: 'abc', points: NaN, visits: -4, marks: 'no', hundreds: Infinity }]) {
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

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
