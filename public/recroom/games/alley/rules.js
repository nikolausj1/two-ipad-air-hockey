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

/**
 * A match between one or two players: nine balls each, then a one-ball
 * tie-break, repeated, while the totals are level. Pure.
 * See docs/rec-room/CONTRACT-alley.md section 10.
 * @param {{players?:number, firstSeat?:number}} [opts]
 */
export function createMatch({ players = 2, firstSeat = 0 } = {}) {
  const count = players === 1 ? 1 : 2;
  // Which seats have finished their run in the current round (nine balls, or one tie ball).
  let done = [false, false];

  const match = {
    players: count,
    first: firstSeat === 1 ? 1 : 0,
    turn: firstSeat === 1 ? 1 : 0,
    stage: 'main',
    scores: [0, 0],
    winner: null,
    game: createGame({ balls: BALLS }),

    get canRoll() {
      return match.stage !== 'over' && match.game.canRoll;
    },

    /** Every ball of this run has dropped. */
    get inningDone() {
      return match.game.over;
    },

    /** The other seat's total once that seat has finished its run of this round, else null. */
    get toBeat() {
      if (match.players === 1 || match.stage === 'over') return null;
      const other = 1 - match.turn;
      return done[other] ? match.scores[other] : null;
    },

    onRoll() {
      return match.stage !== 'over' && match.game.onRoll();
    },

    onBack() {
      match.game.onBack();
    },

    onScore(value) {
      match.game.onScore(value);
      match.scores[match.turn] += value;
    },

    /**
     * The current run is over (`inningDone`): hand on to the other seat, or
     * decide the match, or start a tie-break round.
     * @returns {{next:(number|null), over:boolean, tie:boolean}}
     */
    endInning() {
      if (match.stage === 'over') return { next: null, over: true, tie: false };
      if (!match.inningDone) return { next: null, over: false, tie: false };
      done[match.turn] = true;
      if (match.players === 1) return finish(0);
      const other = 1 - match.turn;
      if (!done[other]) {
        match.turn = other;
        match.game = createGame({ balls: match.stage === 'tie' ? 1 : BALLS });
        return { next: other, over: false, tie: false };
      }
      // Both have rolled this round.
      if (match.scores[0] === match.scores[1]) {
        done = [false, false];
        match.stage = 'tie';
        match.turn = match.first;
        match.game = createGame({ balls: 1 });
        return { next: match.first, over: false, tie: true };
      }
      return finish(match.scores[0] > match.scores[1] ? 0 : 1);
    },

    reset({ firstSeat: seat = 0 } = {}) {
      match.first = seat === 1 ? 1 : 0;
      match.turn = match.first;
      match.stage = 'main';
      match.scores = [0, 0];
      match.winner = null;
      match.game = createGame({ balls: BALLS });
      done = [false, false];
    },

    getState() {
      return {
        players: match.players,
        first: match.first,
        turn: match.turn,
        stage: match.stage,
        scores: [match.scores[0], match.scores[1]],
        winner: match.winner,
        done: [done[0], done[1]],
        game: match.game.getState(),
      };
    },

    setState(s) {
      match.players = s.players;
      match.first = s.first;
      match.turn = s.turn;
      match.stage = s.stage;
      match.scores = [s.scores[0], s.scores[1]];
      match.winner = s.winner;
      done = [!!s.done[0], !!s.done[1]];
      match.game.setState(s.game);
    },
  };

  function finish(winner) {
    match.stage = 'over';
    match.winner = winner;
    return { next: null, over: true, tie: false };
  }

  return match;
}
