// Darts: the timings the table, the view and the sounds share, in ms. Pure, with no clock of
// its own. See docs/rec-room/CONTRACT-darts.md sections 2 and 5.
//
// After the last dart of a visit lands (the result), with the match going on:
//
//   0 ............ the result: the dart is in, the scorer changes, the call (if any) starts
//   PULL_LEAD_MS . the darts start to come out (long enough to read where the last one landed)
//   TURN_LEAD_MS . the table starts to turn, when it turns at all, so it turns while they come out
//   + PULL_MS .... the board is empty
//   + SPIN_MS .... the table faces the next thrower: the throw phase begins when both are done

/** How long a call ("180", "BUST" ...) is up. */
export const CALL_MS = 2000;
/** The table's turn between throwers (as in the other games). */
export const SPIN_MS = 1000;
/** From the result of a visit's last dart to the darts starting out of the board. */
export const PULL_LEAD_MS = 750;
/** The darts coming out, one after another. */
export const PULL_MS = 900;
/** From the result of a visit's last dart to the table starting to turn. */
export const TURN_LEAD_MS = 750;
/** The start of a match: cabinet doors, a coin, the lights. Nobody throws until it is over. */
export const INTRO_MS = 2600;
/** How long a landed dart's score ("T20") floats beside it. */
export const LABEL_MS = 1100;
