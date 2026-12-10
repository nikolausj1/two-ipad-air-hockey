// Darts rules: Count-Up. One of the per-game modules; its shape is described at the top of
// rules.js. Pure. See docs/rec-room/CONTRACT-darts.md section 3.

/** @returns {{rounds:number}} */
export function sanitize(o) {
  const src = o && typeof o === 'object' ? o : {};
  const r = Math.floor(Number(src.rounds));
  return { rounds: r >= 1 && r <= 20 ? r : 8 };
}

/** `total` per seat, the finished visits per seat, and the visit in progress. */
export function init() {
  return { total: [0, 0], rounds: [[], []], vt: 0 };
}

export const scores = (g) => g.total.slice();

export function dart(g, c, hit) {
  const seat = c.seat;
  if (c.dart === 1) g.vt = 0;
  g.vt += hit.score;
  g.total[seat] += hit.score;
  const visitEnd = c.dart === 3;
  let matchEnd = false;
  let winner = null;
  let tie = false;
  if (visitEnd) {
    g.rounds[seat].push(g.vt);
    const seats = c.players === 2 ? [0, 1] : [0];
    matchEnd = seats.every((s) => g.rounds[s].length >= c.opts.rounds);
    if (matchEnd) {
      if (c.players === 1) winner = 0;
      else if (g.total[0] === g.total[1]) tie = true;
      else winner = g.total[0] > g.total[1] ? 0 : 1;
    }
  }
  const calls = [];
  if (visitEnd && g.vt === 180) calls.push({ kind: '180', text: '180' });
  else if (visitEnd && g.vt >= 100 && g.vt < 180) calls.push({ kind: 'ton', text: String(g.vt) });
  if (hit.ring === 'bull') calls.push({ kind: 'bull', text: 'BULLSEYE' });
  return { counted: hit.score, bust: false, visitTotal: g.vt, visitEnd, legEnd: false, legWinner: null, matchEnd, winner, tie, calls };
}

export function summary(g, c, seat) {
  const done = g.rounds[seat].length;
  return {
    total: g.total[seat],
    rounds: g.rounds[seat].slice(),
    round: Math.min(done + 1, c.opts.rounds),
    roundsMax: c.opts.rounds,
  };
}
