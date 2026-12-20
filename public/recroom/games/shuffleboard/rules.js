// Rec Room shuffleboard rules: puck values, round scoring and the match.
// Pure: no DOM, no randomness, safe to import under plain node.

import { ST } from './sim.js';

/** Pucks each player shoots per round. */
export const PUCKS_EACH = 4;
/** Match targets the lobby offers. */
export const TARGETS = [11, 15, 21];
/** Default match target. */
export const DEFAULT_TARGET = 15;

/** The scoring rules a match can be played under. */
export const RULES = ['difference', 'table'];
/** The default rule, for everyone. */
export const DEFAULT_RULE = 'difference';
/** What the player reads for each rule. */
export const RULE_NAMES = { difference: 'Difference', table: 'Table rules' };
/** `v` if it is a rule, else `fallback`. */
export const cleanRule = (v, fallback = DEFAULT_RULE) => (RULES.includes(v) ? v : fallback);

/** Pucks closer than this (px) are level: two deepest that level score nothing, and a puck level with the other player's best does not count. */
const LEVEL_PX = 0.5;

/**
 * Value of a resting puck. A puck counts for a zone only when it is fully past
 * that zone's line; touching a line scores the lower value.
 * @param {object} geo laneGeometry(...)
 * @param {{x:number,y:number,st?:number}} puck
 * @returns {0|1|2|3|4}
 */
export function puckValue(geo, puck) {
  if (puck.st === ST.FALLING) return 0;
  const { y } = puck;
  const r = geo.r;
  if (y + r > geo.farFoulY) return 0;
  if (y - r < geo.y0) return 4;
  if (y + r < geo.zone3Y) return 3;
  if (y + r < geo.zone2Y) return 2;
  return 1;
}

/**
 * Score a round under `rule`. Pucks worth 0 and falling pucks are ignored under both.
 *
 * 'table' (bar shuffleboard): only the player with the deepest puck scores, one value per puck of
 * theirs that lies deeper than the other player's deepest puck. `cutY` is that puck's depth.
 *
 * 'difference': every puck worth something counts for its owner. Each side adds its pucks up; the
 * side with more scores the difference, equal totals score nothing. No `cutY`.
 *
 * @param {object} geo laneGeometry(...)
 * @param {{id:number,owner:number,x:number,y:number,st?:number}[]} pucks
 * @param {'difference'|'table'} [rule]
 * @returns {{rule: string, winner: 0|1|null, points: number, counted: {id:number,value:number,owner:number}[], cutY: number|null, totals: [number, number]}}
 */
export function scoreRound(geo, pucks, rule = DEFAULT_RULE) {
  const live = [];
  for (const p of pucks) {
    const value = puckValue(geo, p);
    if (value > 0) live.push({ id: p.id, owner: p.owner, y: p.y, value });
  }
  if (rule === 'difference') return scoreDifference(live);
  return scoreTable(live);
}

function scoreDifference(live) {
  const totals = [0, 0];
  for (const p of live) totals[p.owner] += p.value;
  const counted = live.slice().sort((a, b) => a.y - b.y).map((p) => ({ id: p.id, value: p.value, owner: p.owner }));
  const winner = totals[0] === totals[1] ? null : totals[0] > totals[1] ? 0 : 1;
  const points = winner === null ? 0 : Math.abs(totals[0] - totals[1]);
  return { rule: 'difference', winner, points, counted, cutY: null, totals };
}

function scoreTable(live) {
  const totals = [0, 0];
  const none = { rule: 'table', winner: null, points: 0, counted: [], cutY: null, totals };
  if (!live.length) return none;
  const deepest = [Infinity, Infinity];
  for (const p of live) if (p.y < deepest[p.owner]) deepest[p.owner] = p.y;
  let winner;
  let cutY = null;
  if (deepest[0] === Infinity) winner = 1;
  else if (deepest[1] === Infinity) winner = 0;
  else {
    if (Math.abs(deepest[0] - deepest[1]) < LEVEL_PX) return none;
    winner = deepest[0] < deepest[1] ? 0 : 1;
    cutY = deepest[1 - winner];
  }
  // A puck level with the other player's best (within LEVEL_PX) is not deeper than it, the same
  // test that decides a level round above.
  const counted = live
    .filter((p) => p.owner === winner && (cutY === null || p.y < cutY - LEVEL_PX))
    .sort((a, b) => a.y - b.y)
    .map((p) => ({ id: p.id, value: p.value, owner: p.owner }));
  let points = 0;
  for (const c of counted) points += c.value;
  totals[winner] = points;
  return { rule: 'table', winner, points, counted, cutY, totals };
}

/**
 * Match state: score, round, who shoots, pucks left.
 * @param {{target?: number, firstSeat?: number, rule?: 'difference'|'table'}} [opts]
 */
export function createMatch({ target = DEFAULT_TARGET, firstSeat = 0, rule = DEFAULT_RULE } = {}) {
  const match = {
    target,
    /** The scoring rule the match is played under; it may change between counts and is kept by reset. */
    rule: cleanRule(rule),
    scores: [0, 0],
    round: 1,
    first: firstSeat,
    left: [PUCKS_EACH, PUCKS_EACH],
    over: false,
    winner: null,
    last: null,
    /** The seat with the last shot of this round. */
    get hammer() {
      return 1 - match.first;
    },
    /** The seat due to shoot: `first` after an even number of shots, else the other. */
    nextSeat() {
      const taken = 2 * PUCKS_EACH - match.left[0] - match.left[1];
      return taken % 2 === 0 ? match.first : 1 - match.first;
    },
    /** True when `seat` may take a puck now. */
    canShoot(seat) {
      return !match.over && match.left[seat] > 0 && seat === match.nextSeat();
    },
    /** Takes one puck from `seat`. False and no change when it may not shoot. */
    onShot(seat) {
      if (!match.canShoot(seat)) return false;
      match.left[seat] -= 1;
      return true;
    },
    /** True when both players are out of pucks. */
    get roundDone() {
      return match.left[0] === 0 && match.left[1] === 0;
    },
    /**
     * Adds the round's points, stores it, and ends the match at the target.
     * Does not start the next round.
     * @param {{winner: 0|1|null, points: number}} result from scoreRound
     * @returns {{over: boolean, nextFirst: number}}
     */
    endRound(result) {
      if (result.winner !== null) match.scores[result.winner] += result.points;
      match.last = result;
      if (!match.over) {
        const [a, b] = match.scores;
        if (a >= match.target || b >= match.target) {
          match.over = true;
          match.winner = a > b ? 0 : b > a ? 1 : null;
        }
      }
      const nextFirst = result.winner !== null ? result.winner : match.first;
      return { over: match.over, nextFirst };
    },
    /** Starts the next round with `nextFirst` shooting first. No effect when over. */
    nextRound(nextFirst) {
      if (match.over) return;
      match.round += 1;
      match.first = nextFirst;
      match.left = [PUCKS_EACH, PUCKS_EACH];
    },
    /** The round starts again: every puck back in hand; scores, round and who shoots first are kept. No effect when over. */
    replayRound() {
      if (match.over) return;
      match.left = [PUCKS_EACH, PUCKS_EACH];
    },
    /** A new match; omitted fields keep their current values. */
    reset({ firstSeat: seat, target: t, rule: r } = {}) {
      if (seat !== undefined) match.first = seat;
      if (t !== undefined) match.target = t;
      if (r !== undefined) match.rule = cleanRule(r, match.rule);
      match.scores = [0, 0];
      match.round = 1;
      match.left = [PUCKS_EACH, PUCKS_EACH];
      match.over = false;
      match.winner = null;
      match.last = null;
    },
    getState() {
      return {
        target: match.target,
        rule: match.rule,
        scores: [match.scores[0], match.scores[1]],
        round: match.round,
        first: match.first,
        left: [match.left[0], match.left[1]],
        over: match.over,
        winner: match.winner,
        last: match.last ? JSON.parse(JSON.stringify(match.last)) : null,
      };
    },
    setState(s) {
      match.target = s.target;
      match.rule = cleanRule(s.rule, 'table'); // a state with no rule comes from a game that scored by the table
      match.scores = [s.scores[0], s.scores[1]];
      match.round = s.round;
      match.first = s.first;
      match.left = [s.left[0], s.left[1]];
      match.over = s.over;
      match.winner = s.winner;
      match.last = s.last ? JSON.parse(JSON.stringify(s.last)) : null;
    },
  };
  match.target = target;
  return match;
}
