// Rec Room turn state machine. Pure; the host runs it and the guest mirrors it.

export const PHASE = { AIM: 'aim', MOVING: 'moving', PAUSE: 'pause', SPIN: 'spin' };

/**
 * @param {{shotsPerRound?: number, firstSeat?: number}} [opts]
 */
export function createTurns({ shotsPerRound = 8, firstSeat = 0 } = {}) {
  const turns = {
    phase: PHASE.AIM,
    turn: firstSeat,
    shot: 0,
    round: 1,
    shotsPerRound,
    /** True when `seat` may shoot right now. */
    canShoot(seat) {
      return turns.phase === PHASE.AIM && seat === turns.turn;
    },
    /** AIM -> MOVING. Returns false and does nothing in any other phase. */
    onShot() {
      if (turns.phase !== PHASE.AIM) return false;
      turns.phase = PHASE.MOVING;
      turns.shot += 1;
      return true;
    },
    /** MOVING -> SPIN, or PAUSE after the last shot of a round. */
    onSettled() {
      if (turns.phase !== PHASE.MOVING) return { roundOver: false };
      // >= so lowering the count mid-round still ends the round.
      const roundOver = turns.shotsPerRound !== 0 && turns.shot >= turns.shotsPerRound;
      turns.phase = roundOver ? PHASE.PAUSE : PHASE.SPIN;
      return { roundOver };
    },
    /** PAUSE -> SPIN, new round. The caller clears the table. */
    onPauseDone() {
      if (turns.phase !== PHASE.PAUSE) return false;
      turns.phase = PHASE.SPIN;
      turns.shot = 0;
      turns.round += 1;
      return true;
    },
    /** SPIN -> AIM, the other seat shoots. */
    onSpinDone() {
      if (turns.phase !== PHASE.SPIN) return false;
      turns.phase = PHASE.AIM;
      turns.turn = 1 - turns.turn;
      return true;
    },
    /** Table angle when `seat` shoots. */
    angleFor(seat) {
      return seat === 0 ? 0 : Math.PI;
    },
    getState() {
      return {
        phase: turns.phase,
        turn: turns.turn,
        shot: turns.shot,
        round: turns.round,
        shotsPerRound: turns.shotsPerRound,
      };
    },
    setState(s) {
      turns.phase = s.phase;
      turns.turn = s.turn;
      turns.shot = s.shot;
      turns.round = s.round;
      turns.shotsPerRound = s.shotsPerRound;
    },
    setShotsPerRound(n) {
      turns.shotsPerRound = n;
    },
  };
  return turns;
}
