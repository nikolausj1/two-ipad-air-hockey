// Rec Room turn state machine. Pure; the host runs it and the guest mirrors it.
// It does not count shots or rounds: the match (rules.js) decides when a round ends.

export const PHASE = { AIM: 'aim', MOVING: 'moving', PAUSE: 'pause', SPIN: 'spin', OVER: 'over' };

/**
 * @param {{firstSeat?: number}} [opts]
 */
export function createTurns({ firstSeat = 0 } = {}) {
  const turns = {
    phase: PHASE.AIM,
    /** The seat the table faces. */
    turn: firstSeat,
    /** The seat the table will face after the current spin. */
    next: firstSeat,
    /** True when `seat` may shoot right now. */
    canShoot(seat) {
      return turns.phase === PHASE.AIM && seat === turns.turn;
    },
    /** AIM -> MOVING. Returns false and does nothing in any other phase. */
    onShot() {
      if (turns.phase !== PHASE.AIM) return false;
      turns.phase = PHASE.MOVING;
      return true;
    },
    /** MOVING -> PAUSE when the round is over, else MOVING -> SPIN to the other seat. */
    onSettled({ roundOver = false } = {}) {
      if (turns.phase !== PHASE.MOVING) return false;
      if (roundOver) {
        turns.phase = PHASE.PAUSE;
      } else {
        turns.phase = PHASE.SPIN;
        turns.next = 1 - turns.turn;
      }
      return true;
    },
    /** PAUSE -> OVER, or SPIN toward `nextSeat`, or straight to AIM when it already faces that seat. */
    onPauseDone({ nextSeat = turns.turn, over = false } = {}) {
      if (turns.phase !== PHASE.PAUSE) return false;
      if (over) turns.phase = PHASE.OVER;
      else enter(nextSeat);
      return true;
    },
    /** SPIN -> AIM, the table now faces `next`. */
    onSpinDone() {
      if (turns.phase !== PHASE.SPIN) return false;
      turns.phase = PHASE.AIM;
      turns.turn = turns.next;
      return true;
    },
    /** From any phase: spin to `nextSeat`, or AIM at once when the table already faces it. */
    restart({ nextSeat = turns.turn } = {}) {
      enter(nextSeat);
    },
    /** Table angle when `seat` shoots. */
    angleFor(seat) {
      return seat === 0 ? 0 : Math.PI;
    },
    getState() {
      return { phase: turns.phase, turn: turns.turn, next: turns.next };
    },
    setState(s) {
      turns.phase = s.phase;
      turns.turn = s.turn;
      turns.next = s.next;
    },
  };
  function enter(nextSeat) {
    turns.next = nextSeat;
    turns.phase = nextSeat !== turns.turn ? PHASE.SPIN : PHASE.AIM;
  }
  return turns;
}
