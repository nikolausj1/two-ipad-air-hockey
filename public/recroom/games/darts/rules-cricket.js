// Darts rules: Cricket. One of the per-game modules; its shape is described at the top of
// rules.js. Pure. See docs/rec-room/CONTRACT-darts.md section 3.

/** The numbers in play, highest first; 25 is the bull. */
export const CRICKET_NUMBERS = [20, 19, 18, 17, 16, 15, 25];

/** @returns {{points:boolean}} */
export function sanitize(o) {
  const src = o && typeof o === 'object' ? o : {};
  return { points: typeof src.points === 'boolean' ? src.points : true };
}

const blank = () => ({ 20: 0, 19: 0, 18: 0, 17: 0, 16: 0, 15: 0, 25: 0 });
const closedCount = (m) => CRICKET_NUMBERS.filter((n) => m[n] >= 3).length;

export function init() {
  return { marks: [blank(), blank()], points: [0, 0], vm: 0 };
}

export const scores = (g) => g.points.slice();

/** The number a hit lands on and how many marks it is worth: { n, mult } or null. */
function target(hit) {
  if (hit.ring === 'outer') return { n: 25, mult: 1 };
  if (hit.ring === 'bull') return { n: 25, mult: 2 };
  if ((hit.ring === 'single' || hit.ring === 'double' || hit.ring === 'treble') && hit.n >= 15 && hit.n <= 20) {
    return { n: hit.n, mult: hit.mult };
  }
  return null;
}

export function dart(g, c, hit) {
  const seat = c.seat;
  const other = 1 - seat;
  if (c.dart === 1) g.vm = 0;
  const t = target(hit);
  let marks = 0;
  let points = 0;
  let closed = null;
  if (t) {
    const had = g.marks[seat][t.n];
    const now = Math.min(3, had + t.mult);
    marks = now - had;
    g.marks[seat][t.n] = now;
    if (had < 3 && now >= 3) closed = t.n;
    const extra = t.mult - marks;
    // Marks beyond the third score the number's value while the other seat has it open.
    if (extra > 0 && c.opts.points && c.players === 2 && g.marks[other][t.n] < 3) {
      points = extra * t.n;
      g.points[seat] += points;
    }
  }
  g.vm += marks;
  const win = closedCount(g.marks[seat]) === 7
    && (c.players === 1 || !c.opts.points || g.points[seat] >= g.points[other]);
  const calls = [];
  if (closed !== null) calls.push({ kind: 'closed', text: closed === 25 ? 'BULL CLOSED' : `${closed} CLOSED` });
  if (hit.ring === 'bull' && (marks > 0 || points > 0)) calls.push({ kind: 'bull', text: 'BULLSEYE' });
  return {
    counted: { marks, points },
    bust: false,
    visitTotal: g.vm,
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
  const marks = {};
  for (const n of CRICKET_NUMBERS) marks[n] = g.marks[seat][n];
  return { points: g.points[seat], marks, closed: closedCount(g.marks[seat]) };
}
