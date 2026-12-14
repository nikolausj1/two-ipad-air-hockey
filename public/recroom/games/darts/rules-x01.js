// Darts rules: 301 / 501 / 701. One of the per-game modules; its shape is described at the top of
// rules.js. Pure. See docs/rec-room/CONTRACT-darts.md section 3.
import { checkout } from './checkout.js';

const STARTS = [301, 501, 701];

/** @returns {{start:number,out:string,legs:number}} */
export function sanitize(o) {
  const src = o && typeof o === 'object' ? o : {};
  const start = Number(src.start);
  return {
    start: STARTS.includes(start) ? start : 501,
    out: src.out === 'double' ? 'double' : 'straight',
    legs: Number(src.legs) === 3 ? 3 : 1,
  };
}

/** Fresh game state: what each seat has left, this leg's visits, points scored over the match. */
export function init(opts) {
  return { left: [opts.start, opts.start], vs: opts.start, rows: [[], []], points: [0, 0] };
}

/** Both seats back on the start for the next leg (the match keeps legs won and the totals). */
export function newLeg(g, opts) {
  g.left = [opts.start, opts.start];
  g.vs = opts.start;
  g.rows = [[], []];
}

/** The headline of each seat: what is left. */
export const scores = (g) => g.left.slice();

/**
 * One dart. `c` is { opts, players, seat, dart (1..3), thrown (this seat, counting this dart),
 * legs }. Returns what the match needs; the match handles the turn, the legs tally and the call.
 */
export function dart(g, c, hit) {
  const seat = c.seat;
  if (c.dart === 1) g.vs = g.left[seat];
  const before = g.left[seat];
  const after = before - hit.score;
  const isDouble = hit.ring === 'double' || hit.ring === 'bull';
  // Why a dart busts, so the player can be told: 'over' scored more than was left, 'one' left 1
  // (no double finishes it), 'double' reached 0 on a dart that is not a double.
  let why = after < 0 ? 'over' : null;
  if (!why && c.opts.out === 'double') why = after === 1 ? 'one' : after === 0 && !isDouble ? 'double' : null;
  const bust = why !== null;
  let counted;
  let visitTotal;
  if (bust) {
    // The seat goes back to what it had when the visit began, and the visit's earlier darts
    // stop counting toward the average.
    g.points[seat] -= g.vs - before;
    g.left[seat] = g.vs;
    counted = 0;
    visitTotal = 0;
  } else {
    g.left[seat] = after;
    g.points[seat] += hit.score;
    counted = hit.score;
    visitTotal = g.vs - after;
  }
  const win = !bust && after === 0;
  const visitEnd = bust || win || c.dart === 3;
  if (visitEnd) g.rows[seat].push({ scored: visitTotal, left: g.left[seat], bust });
  const calls = [];
  if (bust) calls.push({ kind: 'bust', text: 'BUST' });
  else if (visitEnd && visitTotal === 180 && c.dart === 3) calls.push({ kind: '180', text: '180' });
  else if (visitEnd && visitTotal >= 100 && visitTotal < 180) calls.push({ kind: 'ton', text: String(visitTotal) });
  if (!bust && hit.ring === 'bull') calls.push({ kind: 'bull', text: 'BULLSEYE' });
  const out = { counted, bust, why, visitTotal, visitEnd, legEnd: false, legWinner: null, matchEnd: false, winner: null, tie: false, calls };
  if (win) {
    const need = Math.ceil(c.opts.legs / 2);
    out.legEnd = true;
    out.legWinner = seat;
    out.matchEnd = c.players === 1 || c.legs[seat] + 1 >= need;
    out.winner = out.matchEnd ? seat : null;
  }
  return out;
}

/** The scorer's extras for one seat. `c`: { opts, players, turn, over, dartsLeft, thrown, legs }. */
export function summary(g, c, seat) {
  const thrown = c.thrown[seat];
  const left = g.left[seat];
  const darts = seat === c.turn && !c.over ? c.dartsLeft : 3;
  const hint = c.over ? '' : (checkout(left, darts, c.opts.out) || []).join(' ');
  return {
    left,
    start: c.opts.start,
    rows: g.rows[seat].map((r) => ({ ...r })),
    avg: thrown > 0 ? Math.round((3 * g.points[seat] / thrown) * 10) / 10 : 0,
    hint,
  };
}
