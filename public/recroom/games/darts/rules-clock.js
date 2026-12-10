// Darts rules: Around the Clock. One of the per-game modules; its shape is described at the top
// of rules.js. Pure. See docs/rec-room/CONTRACT-darts.md section 3.

/** @returns {{}} */
export function sanitize() {
  return {};
}

/** `next` per seat: 1..20, then 25 for the bull, 0 when finished. `vh`: targets hit this visit. */
export function init() {
  return { next: [1, 1], vh: 0 };
}

const doneOf = (next) => (next === 0 ? 21 : next === 25 ? 20 : next - 1);

export const scores = (g) => g.next.map(doneOf);

export function dart(g, c, hit) {
  const seat = c.seat;
  if (c.dart === 1) g.vh = 0;
  const want = g.next[seat];
  const ringOfNumber = hit.ring === 'single' || hit.ring === 'double' || hit.ring === 'treble';
  const ok = want === 25 ? hit.ring === 'outer' || hit.ring === 'bull' : ringOfNumber && hit.n === want;
  if (ok) {
    g.next[seat] = want === 25 ? 0 : want === 20 ? 25 : want + 1;
    g.vh++;
  }
  const win = ok && want === 25;
  const calls = [];
  if (ok && hit.ring === 'bull') calls.push({ kind: 'bull', text: 'BULLSEYE' });
  return {
    counted: ok ? 1 : 0,
    bust: false,
    visitTotal: g.vh,
    visitEnd: win || c.dart === 3,
    legEnd: false,
    legWinner: null,
    matchEnd: win,
    winner: win ? seat : null,
    tie: false,
    calls,
  };
}

export function summary(g, c, seat) {
  return { next: g.next[seat], done: doneOf(g.next[seat]) };
}
