// Alley roller rules: nine balls, a running total. Pure.
// See docs/rec-room/CONTRACT-alley.md section 4.

export const BALLS = 9;

/** Tickets a score earns: one for every `ticketPoints` points, none for a score below zero. */
export function ticketsFor(score, tuning) {
  const per = tuning && tuning.ticketPoints > 0 ? tuning.ticketPoints : 30;
  return Math.floor(Math.max(0, score) / per);
}

/**
 * Cosmic (CONTRACT-scenes section 9.6): the last ball of a nine-ball game is the sun, and a pocket is worth
 * this many times its number to it. Classic, the other eight balls and a tie-break ball: once.
 */
export const SUN_TIMES = 2;
/** What pocket `value` pays for the ball that is number `nth` (1 to `balls`) of a game of `balls`, in scene `look`. */
export function pocketValue(value, nth, balls, look) {
  return look === 1 && balls === BALLS && nth === BALLS ? value * SUN_TIMES : value;
}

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
  // How far the roller has got with the coin and the lever for this innings. The match keeps it so
  // a reload or a rejoin does not lose it and both iPads can agree on it (CONTRACT section 18).
  // A tie-break ball needs neither, so it starts complete.
  const freshPrep = (stage, balls) => (stage === 'tie' ? { coin: true, racked: balls } : { coin: false, racked: 0 });
  const ready = () => match.prep.coin && match.prep.racked >= match.game.balls;

  const match = {
    players: count,
    first: firstSeat === 1 ? 1 : 0,
    turn: firstSeat === 1 ? 1 : 0,
    stage: 'main',
    scores: [0, 0],
    winner: null,
    game: createGame({ balls: BALLS }),
    prep: { coin: false, racked: 0 },
    inning: 0,

    /** The coin is in and the lever has let every ball of this innings into the chute. */
    get ready() {
      return ready();
    },

    get canRoll() {
      return match.stage !== 'over' && ready() && match.game.canRoll;
    },

    /** The coin goes in. True when that changed something. */
    dropCoin() {
      if (match.stage === 'over' || match.prep.coin) return false;
      match.prep.coin = true;
      return true;
    },

    /** The lever has let ball `n` into the chute (and so every ball before it). True when that changed something. */
    rack(n) {
      if (match.stage === 'over' || !match.prep.coin || !Number.isFinite(n)) return false;
      const to = Math.max(match.prep.racked, Math.min(Math.floor(n), match.game.balls));
      if (to === match.prep.racked) return false;
      match.prep.racked = to;
      return true;
    },

    /** Take in what the other device knows of this innings, never going backwards. True when anything changed. */
    mergePrep(p) {
      if (!p) return false;
      let changed = false;
      if (p.coin && match.dropCoin()) changed = true;
      if (match.rack(p.racked)) changed = true;
      return changed;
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
        match.prep = freshPrep(match.stage, match.game.balls);
        match.inning += 1;
        return { next: other, over: false, tie: false };
      }
      // Both have rolled this round.
      if (match.scores[0] === match.scores[1]) {
        done = [false, false];
        match.stage = 'tie';
        match.turn = match.first;
        match.game = createGame({ balls: 1 });
        match.prep = freshPrep('tie', 1);
        match.inning += 1;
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
      match.prep = freshPrep('main', BALLS);
      match.inning = 0;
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
        prep: { coin: match.prep.coin, racked: match.prep.racked },
        inning: match.inning,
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
      // A state without `prep` (an older sender) counts as complete: nobody is held up by it.
      const p = s.prep || { coin: true, racked: match.game.balls };
      match.prep = { coin: !!p.coin, racked: Math.max(0, Math.min(Math.floor(p.racked) || 0, match.game.balls)) };
      match.inning = Number.isFinite(s.inning) ? s.inning : 0;
    },
  };

  function finish(winner) {
    match.stage = 'over';
    match.winner = winner;
    return { next: null, over: true, tie: false };
  }

  return match;
}
