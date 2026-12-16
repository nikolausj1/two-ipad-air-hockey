// Cornhole rules: rounds of four bags each, cancel scoring, who throws first, the match to 21
// and the one-player eight-round total. Pure: no DOM, runs under plain node.
// See docs/rec-room/CONTRACT-cornhole.md section 5.
//
// The match holds only plain numbers and arrays, so `getState` is a straight copy and two
// iPads that were fed the same throws hold the same match. The table (not this file) rolls the
// breeze and sets `wind`; this file only keeps what it was told.

import { WORLD, BAG_STYLES, DEFAULT_STYLES } from './tuning.js';

/** A score of this or more at the end of a round wins a two-player match. */
export const TARGET = 21;
/** One player: a game is this many rounds. */
export const SOLO_ROUNDS = 8;

const HOLE_POINTS = 3;
const BOARD_POINTS = 1;

/** A whole number >= 0; anything else is 0. */
const whole = (v) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/**
 * Score one round by cancel scoring.
 * @param {{owner:number, result:string, airmail?:boolean}[]} results `sim.results()` plus the
 *   round's fouls (`result: 'foul'`). Only `'hole'` (3) and `'board'` (1) count.
 * @param {number} players 1 or 2
 * @returns {{holes:number[], boards:number[], airmails:number[], raw:number[], net:number,
 *   scorer:(number|null), wash:boolean, fourBagger:boolean[]}}
 *   Two players: the seat with more raw points scores the difference (`scorer` null and `wash`
 *   true when level). One player: `scorer` is 0 and `net` is the whole raw score.
 */
export function scoreRound(results, players) {
  const holes = [0, 0];
  const boards = [0, 0];
  const airmails = [0, 0];
  for (const r of Array.isArray(results) ? results : []) {
    if (!r) continue;
    const o = r.owner === 1 ? 1 : 0;
    if (r.result === 'hole') {
      holes[o]++;
      if (r.airmail === true) airmails[o]++;
    } else if (r.result === 'board') {
      boards[o]++;
    }
  }
  const raw = [holes[0] * HOLE_POINTS + boards[0] * BOARD_POINTS, holes[1] * HOLE_POINTS + boards[1] * BOARD_POINTS];
  const fourBagger = [holes[0] >= WORLD.bagsEach, holes[1] >= WORLD.bagsEach];
  if (players === 1) {
    return { holes, boards, airmails, raw, net: raw[0], scorer: 0, wash: false, fourBagger };
  }
  const net = Math.abs(raw[0] - raw[1]);
  const scorer = raw[0] === raw[1] ? null : raw[0] > raw[1] ? 0 : 1;
  return { holes, boards, airmails, raw, net, scorer, wash: scorer === null, fourBagger };
}

const clone = (o) => JSON.parse(JSON.stringify(o));

/**
 * @param {{players?:number, firstSeat?:number, wind?:boolean}} [opts]
 * @returns {object} match (see the contract, section 5)
 */
export function createMatch({ players = 2, firstSeat = 0, wind = false } = {}) {
  const P = players === 1 ? 1 : 2;
  const fresh = () => (P === 1 ? [WORLD.bagsEach, 0] : [WORLD.bagsEach, WORLD.bagsEach]);
  const seatOf = (s) => (s === 1 && P === 2 ? 1 : 0);

  const match = {
    players: P,
    round: 1,
    turn: seatOf(firstSeat),
    first: seatOf(firstSeat),
    left: fresh(),
    thrown: 0,
    scores: [0, 0],
    over: false,
    winner: null,
    windOn: !!wind,
    wind: 0,
    styles: [DEFAULT_STYLES[0], DEFAULT_STYLES[1]],
    history: [],
    fouls: [],
    nextFirst: seatOf(firstSeat), // who throws first next round (set when a round is scored)

    /** True when `seat` may throw now: not over, its turn, a bag left. */
    canThrow(seat) {
      return !match.over && (seat === 0 || seat === 1) && seat === match.turn && match.left[seat] > 0;
    },

    /**
     * Uses one of the seat's bags. A foul is remembered for the round's count (it scores 0).
     * Does not change `turn`: that happens in `onRest`.
     * @returns {boolean} false when the seat had no bag left
     */
    onThrow(seat, { foul } = {}) {
      if ((seat !== 0 && seat !== 1) || match.over || match.left[seat] <= 0) return false;
      match.left[seat]--;
      match.thrown++;
      if (foul) match.fouls.push({ owner: seat, result: 'foul', airmail: false });
      return true;
    },

    /**
     * The bag has come to rest (or was fouled). Passes the turn to the other seat if it has
     * bags left (two players), else it stays.
     * @returns {{roundDone:boolean}}
     */
    onRest() {
      const roundDone = match.left[0] + match.left[1] === 0;
      if (!roundDone && P === 2) {
        const other = 1 - match.turn;
        if (match.left[other] > 0) match.turn = other;
      }
      return { roundDone };
    },

    /**
     * Score the round: `results` is `sim.results()`; this adds the remembered fouls. Safe to
     * call twice for one round (the second call returns the same answer, scoring nothing more).
     * @returns {object} the summary plus `round`, `scores`, `over`, `winner`, `nextFirst`
     */
    endRound(results) {
      const done = match.history[match.history.length - 1];
      if (done && done.round === match.round) return reply(done);
      const all = (Array.isArray(results) ? results : []).concat(match.fouls);
      const sum = scoreRound(all, P);
      if (P === 1) {
        match.scores[0] += sum.net;
      } else if (sum.scorer !== null) {
        match.scores[sum.scorer] += sum.net;
      }
      // Whoever scored throws first next round; after a wash, the same seat as this round.
      match.nextFirst = P === 1 ? 0 : sum.scorer !== null ? sum.scorer : match.first;
      if (P === 1) {
        match.over = match.round >= SOLO_ROUNDS;
        match.winner = null;
      } else if (match.scores[0] >= TARGET || match.scores[1] >= TARGET) {
        match.over = true;
        const [a, b] = match.scores;
        match.winner = a === b ? null : a > b ? 0 : 1;
      }
      const entry = { ...sum, round: match.round, scores: [match.scores[0], match.scores[1]] };
      match.history.push(entry);
      return reply(entry);
    },

    /** Next round: bags refilled, the right seat first. Does nothing once the match is over. */
    nextRound() {
      if (match.over) return;
      match.round++;
      match.left = fresh();
      match.first = match.nextFirst;
      match.turn = match.nextFirst;
      match.fouls = [];
    },

    /** Pick a bag style for a seat. False (nothing changed) when the other seat already has it. */
    setStyle(seat, i) {
      const k = Math.floor(Number(i));
      if ((seat !== 0 && seat !== 1) || !Number.isFinite(k) || k < 0 || k >= BAG_STYLES.length) return false;
      if (P === 2 && match.styles[1 - seat] === k) return false;
      match.styles[seat] = k;
      return true;
    },

    /** Match-long totals for a seat, for the tickets. Counts only rounds that were scored. */
    stats(seat) {
      const s = seat === 1 ? 1 : 0;
      let holes = 0;
      let airmails = 0;
      let fourBaggers = 0;
      for (const h of match.history) {
        holes += h.holes[s];
        airmails += h.airmails[s];
        if (h.fourBagger[s]) fourBaggers++;
      }
      return { points: match.scores[s], holes, airmails, fourBaggers, rounds: match.history.length };
    },

    /** A new match. Keeps the players, the styles and the breeze option. */
    reset({ firstSeat: seat = 0 } = {}) {
      match.round = 1;
      match.turn = seatOf(seat);
      match.first = seatOf(seat);
      match.nextFirst = seatOf(seat);
      match.left = fresh();
      match.thrown = 0;
      match.scores = [0, 0];
      match.over = false;
      match.winner = null;
      match.wind = 0;
      match.history = [];
      match.fouls = [];
    },

    getState() {
      return clone({
        players: match.players,
        round: match.round,
        turn: match.turn,
        first: match.first,
        left: match.left,
        thrown: match.thrown,
        scores: match.scores,
        over: match.over,
        winner: match.winner,
        windOn: match.windOn,
        wind: match.wind,
        styles: match.styles,
        history: match.history,
        fouls: match.fouls,
        nextFirst: match.nextFirst,
      });
    },

    setState(s) {
      if (!s || typeof s !== 'object') return;
      const st = clone(s);
      match.players = st.players === 1 ? 1 : 2;
      const two = match.players === 2;
      const seat = (v) => (v === 1 && two ? 1 : 0);
      const pair = (a, f) => [f(Array.isArray(a) ? a[0] : 0), f(Array.isArray(a) ? a[1] : 0)];
      match.round = Math.max(1, whole(st.round));
      match.turn = seat(st.turn);
      match.first = seat(st.first);
      match.left = pair(st.left, whole);
      match.thrown = whole(st.thrown);
      match.scores = pair(st.scores, whole);
      match.over = st.over === true;
      match.winner = st.winner === 0 || (st.winner === 1 && two) ? st.winner : null;
      match.windOn = st.windOn === true;
      match.wind = Number.isFinite(st.wind) ? st.wind : 0;
      match.styles = [DEFAULT_STYLES[0], DEFAULT_STYLES[1]];
      if (Array.isArray(st.styles)) {
        for (let k = 0; k < 2; k++) {
          const v = Math.floor(Number(st.styles[k]));
          if (Number.isFinite(v) && v >= 0 && v < BAG_STYLES.length) match.styles[k] = v;
        }
      }
      match.history = Array.isArray(st.history) ? st.history : [];
      match.fouls = Array.isArray(st.fouls) ? st.fouls : [];
      match.nextFirst = seat(st.nextFirst);
    },
  };

  /** A history entry as `endRound` answers: with where the match stands now. */
  function reply(entry) {
    return { ...clone(entry), over: match.over, winner: match.winner, nextFirst: match.nextFirst };
  }

  return match;
}
