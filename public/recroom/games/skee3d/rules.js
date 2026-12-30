// Skee Ball in 3D: the game's rules. Pure: no DOM; storage only inside functions and guarded.
// Written by package A. See docs/rec-room/CONTRACT-skee3d.md sections 0 and 5.
//
// Nine balls over `../alley/rules.js`'s `createGame` (it already counts balls rolled, balls dropped
// and the score, and gives one back when it comes down the lane unplayed: it fits as it is). On top:
// runs of 40 or better ("hot hand"), the ticket payout and the saved best.

import { createGame as createBaseGame, BALLS, ticketsFor } from '../alley/rules.js';

export { BALLS };
export const BEST_KEY = 'recRoom.skee3d.best';
export const RUN_FROM = 40; // a ball of this or better is part of a run
export const HOT_AT = 3; // the third ball of a run is a hot hand
export const HOT_BONUS = 3; // tickets for reaching three
export const HOT_MORE = 2; // tickets for each further ball of the run
export const TICKET_POINTS = 30;
export const TOP_SCORE = 1000; // nine 100s, the last one the sun's (Classic: 900)
export const MIN_TICKETS = 2; // as tickets/payout.js: nobody walks away with nothing

/** @param {{balls?: number}} [opts] */
export function createGame({ balls = BALLS } = {}) {
  const base = createBaseGame({ balls });
  const st = { run: 0, bestRun: 0, hotRuns: 0, hotTickets: 0, bonus: 0 };

  const game = {
    get balls() {
      return base.balls;
    },
    get score() {
      return base.score;
    },
    /** Balls rolled (a ball that came back is given back). */
    get played() {
      return base.played;
    },
    /** Balls still in the hand or the return. */
    get left() {
      return base.left;
    },
    get canRoll() {
      return base.canRoll;
    },
    /** Every ball has dropped. */
    get over() {
      return base.over;
    },
    /** Value of the last ball that dropped. */
    get last() {
      return base.last;
    },
    /** Balls in a row of 40 or better, right now. */
    get run() {
      return st.run;
    },
    get bestRun() {
      return st.bestRun;
    },
    /** On a hot hand: the run is three or more. */
    get hot() {
      return st.run >= HOT_AT;
    },
    /** Runs that reached three. */
    get hotRuns() {
      return st.hotRuns;
    },
    /** Tickets earned by hot hands so far. */
    get hotTickets() {
      return st.hotTickets;
    },

    /** A ball left the hand past the foul line. False, and no change, when none is left. */
    onRoll() {
      return base.onRoll();
    },

    /** The ball came back down the lane or fell in the gutter: it is not played. */
    onBack() {
      base.onBack();
    },

    /**
     * A ball dropped in a ring worth `value`. `pays`: what it adds to the score, when that is not the same (Cosmic's
     * sun, ../alley/rules.js pocketValue); the run goes by the ring.
     * @returns {{ value: number, score: number, run: number, hot: boolean, bonus: number }}
     *   `bonus`: the streak tickets this ball earned (3 on the third of a run, 2 on each after).
     */
    onDrop(value, pays = value) {
      const v = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
      const p = Number.isFinite(pays) && pays > 0 ? Math.floor(pays) : 0;
      base.onScore(p);
      let bonus = 0;
      if (v >= RUN_FROM) {
        st.run += 1;
        if (st.run === HOT_AT) {
          bonus = HOT_BONUS;
          st.hotRuns += 1;
        } else if (st.run > HOT_AT) bonus = HOT_MORE;
        if (st.run > st.bestRun) st.bestRun = st.run;
      } else {
        st.run = 0;
      }
      st.bonus = bonus;
      st.hotTickets += bonus;
      return { value: v, score: base.score, run: st.run, hot: st.run >= HOT_AT, bonus };
    },

    /**
     * The tickets for the game as it stands (call it when it is over).
     * `lines` are `{ text, n }` as tickets/payout.js gives them: "13 for 400 points", "5 for a hot hand".
     * @returns {{ total: number, lines: {text: string, n: number}[], points: number, hot: number }}
     */
    payout() {
      const lines = [];
      const points = base.score;
      const byPoints = ticketsFor(points, { ticketPoints: TICKET_POINTS });
      if (byPoints > 0) lines.push({ text: `${byPoints} for ${points} points`, n: byPoints });
      if (st.hotTickets > 0) lines.push({ text: `${st.hotTickets} for ${st.hotRuns > 1 ? 'hot hands' : 'a hot hand'}`, n: st.hotTickets });
      let total = byPoints + st.hotTickets;
      if (total < MIN_TICKETS) {
        const top = MIN_TICKETS - total;
        lines.push({ text: `${top} for playing`, n: top });
        total = MIN_TICKETS;
      }
      return { total, lines, points, hot: st.hotTickets };
    },

    reset() {
      base.reset();
      st.run = st.bestRun = st.hotRuns = st.hotTickets = st.bonus = 0;
    },

    getState() {
      return { ...base.getState(), run: st.run, bestRun: st.bestRun, hotRuns: st.hotRuns, hotTickets: st.hotTickets };
    },

    setState(s) {
      base.setState(s);
      st.run = s.run | 0;
      st.bestRun = s.bestRun | 0;
      st.hotRuns = s.hotRuns | 0;
      st.hotTickets = s.hotTickets | 0;
    },
  };
  return game;
}

// ---- the best score ------------------------------------------------------------------------------

let memBest = 0; // when storage is missing or refuses, the best lasts for this page view

function store() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** The best score on this machine (0 when there is none). `storage` is for tests. */
export function readBest(storage) {
  const s = storage === undefined ? store() : storage;
  let v = 0;
  try {
    v = s ? Number(s.getItem(BEST_KEY)) : 0;
  } catch {
    v = 0;
  }
  if (!Number.isFinite(v) || v < 0) v = 0;
  return Math.max(Math.min(TOP_SCORE, Math.floor(v)), memBest);
}

/** Keep `score` if it beats the best. True when it did (a new best). */
export function saveBest(score, storage) {
  const sc = Number.isFinite(score) ? Math.min(TOP_SCORE, Math.floor(score)) : 0;
  const was = readBest(storage);
  if (sc <= 0 || sc <= was) return false;
  memBest = sc;
  const s = storage === undefined ? store() : storage;
  try {
    if (s) s.setItem(BEST_KEY, String(sc));
  } catch {
    /* private mode: it lasts for this page view */
  }
  return true;
}

/** Forget the in-page best (tests). */
export function forgetMemBest() {
  memBest = 0;
}
