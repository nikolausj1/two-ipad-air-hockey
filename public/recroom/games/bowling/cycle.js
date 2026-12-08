// Bowling: the pinsetter's cycle and the ball's trip home, as timing plans. Pure, with no clock
// of its own: the table reads them to know when to change the pins, the view to draw the
// machine, the sounds to be heard when things are seen. See CONTRACT-bowling.md section 4.
//
//   const plan = cyclePlan('spare');   // or 'rack'
//   plan.total                         // ms until the deck is ready for the next ball
//   const back = returnPlan();
//   back.total                         // ms from the ball reaching the pit to its rest on the rack

/**
 * The pinsetter, in ms from the moment the pins are counted.
 *
 * 'spare': pins are still standing and the bowler has another ball at them. The sweep bar drops
 *   in front of the deck, the table comes down and lifts the standing pins, the sweep runs back
 *   and clears the fallen ones into the pit, comes forward again, the table sets the standing
 *   pins down where they stood, the sweep lifts.
 * 'rack': the frame is done (or every pin fell). The same, except the table lifts nothing and
 *   then sets ten new pins on their spots.
 *
 * Every time is a start; each part ends where the next begins.
 *   guardAt   the sweep bar starts down in front of the deck
 *   liftAt    the table starts down to the standing pins ('rack': it stays up)
 *   liftedAt  the standing pins are off the deck
 *   backAt    the sweep starts back toward the pit
 *   clearAt   the sweep is at the pit: the fallen pins are gone (the table removes them here)
 *   fwdAt     the sweep starts forward again
 *   setAt     the table starts down with the pins
 *   downAt    the pins are on the deck (the table puts a new rack in the sim here)
 *   upAt      the table is up again and the sweep starts to lift
 *   total     the deck is ready
 */
export function cyclePlan(kind) {
  const rack = kind === 'rack';
  const guardAt = 250;
  const liftAt = 550;
  const liftedAt = rack ? liftAt : 1150;
  const backAt = liftedAt + (rack ? 0 : 100);
  const clearAt = backAt + 650;
  const fwdAt = clearAt + 120;
  const setAt = fwdAt + 480;
  const downAt = setAt + 520;
  const upAt = downAt + 330;
  const total = upAt + 300;
  return { kind: rack ? 'rack' : 'spare', guardAt, liftAt, liftedAt, backAt, clearAt, fwdAt, setAt, downAt, upAt, total };
}

/**
 * The ball coming home, in ms from the moment it reaches the pit.
 *   liftAt    it has dropped out of sight; the lift carries it up to the track
 *   underAt   it starts down the track under the lane (heard, not seen)
 *   showAt    it comes out of the hood at the far end of the rack
 *   total     it knocks against the balls on the rack and is still
 */
export function returnPlan() {
  const liftAt = 350;
  const underAt = 900;
  const showAt = 2300;
  const total = 2900;
  return { liftAt, underAt, showAt, total };
}

/** How long a strike, spare or other call is on the scorer, ms. */
export const CALL_MS = 2200;
/** The table's turn between bowlers, ms (as in the other games). */
export const SPIN_MS = 1000;
