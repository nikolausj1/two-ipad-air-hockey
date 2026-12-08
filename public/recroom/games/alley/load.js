// Alley roller: the nine balls coming down when the lever is pulled. One timing plan, pure and
// with no clock of its own, that the sound and the picture both read, so the knocks are heard
// when they are seen. The pace is a real machine's (section 32.1): a rattle of under a second.
// See docs/rec-room/CONTRACT-alley.md sections 31 and 32.
//
//   const plan = loadPlan(9);
//   plan.roll    // ms a ball is seen rolling down the chute before it knocks
//   plan.arrive  // [ms] when ball k (0 is the first, at the stop) knocks home
//   plan.total   // ms until everything is still

export const LOAD_FIRST_MS = 520; // the first ball reaches the stop this long after the lever goes
export const LOAD_ROLL_MS = 380; // of that, the part spent in sight, rolling down the chute
const GAP_FIRST_MS = 95; // the second ball knocks this long after the first...
const GAP_LAST_MS = 50; // ...and the last pair are this close: the queue closes up
const SETTLE_MS = 160; // the last knock rings out

export function loadPlan(count) {
  const x = Math.floor(Number(count));
  const n = Number.isFinite(x) && x > 0 ? Math.min(x, 12) : 0;
  const arrive = [];
  let t = LOAD_FIRST_MS;
  for (let k = 0; k < n; k++) {
    arrive.push(Math.round(t));
    const u = n > 2 ? k / (n - 2) : 0;
    t += GAP_FIRST_MS + (GAP_LAST_MS - GAP_FIRST_MS) * u;
  }
  return { roll: LOAD_ROLL_MS, arrive, total: n ? arrive[n - 1] + SETTLE_MS : 0 };
}
