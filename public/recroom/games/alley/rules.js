// Alley roller rules: nine balls, a running total. Pure.
// See docs/rec-room/CONTRACT-alley.md section 4.

export const BALLS = 9;

/**
 * @param {{balls?:number}} [opts]
 */
export function createGame({ balls = BALLS } = {}) {
  const game = {
    balls,
    score: 0,
    played: 0,
    dropped: 0,
    last: 0,

    /** Balls still in the chute or hand. */
    get left() {
      return game.balls - game.played;
    },

    get canRoll() {
      return game.played < game.balls;
    },

    /** Every ball has dropped. */
    get over() {
      return game.dropped >= game.balls;
    },

    /** A ball was released past the foul line. False, and no change, when none is left. */
    onRoll() {
      if (!game.canRoll) return false;
      game.played += 1;
      return true;
    },

    /** A ball did not clear the ramp and came back: it is not played. */
    onBack() {
      if (game.played > 0) game.played -= 1;
    },

    onScore(value) {
      game.score += value;
      game.dropped += 1;
      game.last = value;
    },

    reset() {
      game.score = 0;
      game.played = 0;
      game.dropped = 0;
      game.last = 0;
    },

    getState() {
      return { balls: game.balls, score: game.score, played: game.played, dropped: game.dropped, last: game.last };
    },

    setState(s) {
      game.balls = s.balls;
      game.score = s.score;
      game.played = s.played;
      game.dropped = s.dropped;
      game.last = s.last;
    },
  };
  return game;
}
