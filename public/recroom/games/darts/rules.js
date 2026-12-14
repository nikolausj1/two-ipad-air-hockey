// Darts rules: the match. Seats, the visit of three darts, legs, and the state that two iPads
// share. Pure: no DOM, no clock, no randomness. See docs/rec-room/CONTRACT-darts.md section 3.
//
// Each game is one small module with the same shape, so a fifth game is one more file:
//   sanitize(opts) -> full opts                 init(opts, players) -> g (plain JSON, the game's own state)
//   dart(g, c, hit) -> { counted, bust, why?, visitTotal, visitEnd, legEnd, legWinner, matchEnd,
//                        winner, tie, calls: [{ kind, text }] }   (mutates g)
//   scores(g) -> [a, b]                         summary(g, c, seat) -> the game's extra summary fields
//   newLeg(g, opts)                             (optional: only x01 has legs)
// `c` is the match's view for the call: { opts, players, seat, dart, thrown, legs } for `dart`,
// { opts, players, turn, over, dartsLeft, thrown, legs } for `summary`. A module never touches
// the turn, the dart count, `thrown` or the legs tally: this file does, and picks the call.
import { missHit, bounceHit } from './board.js';
import * as x01 from './rules-x01.js';
import * as cricket from './rules-cricket.js';
import * as clock from './rules-clock.js';
import * as countup from './rules-countup.js';

export const GAMES = ['x01', 'cricket', 'clock', 'countup'];
export const DARTS_PER_VISIT = 3;

const MODULES = { x01, cricket, clock, countup };

/** Calls, highest priority first (the contract's table order). */
const PRIORITY = ['win', 'tie', 'leg', 'bust', '180', 'ton', 'closed', 'bull', 'bounce'];

/**
 * Full options for a game: anything unknown is dropped, anything missing gets its default. An
 * unknown game is 'x01'. Never throws.
 * @param {string} game
 * @param {object} [opts]
 */
export function sanitizeOpts(game, opts) {
  return moduleOf(game).sanitize(opts);
}

function moduleOf(game) {
  return MODULES[GAMES.includes(game) ? game : 'x01'];
}
const gameName = (game) => (GAMES.includes(game) ? game : 'x01');

/** A hit as the rules read it: always a well-formed bed; anything else is a miss. */
function cleanHit(h) {
  const ring = h && typeof h === 'object' ? h.ring : null;
  const n = Math.floor(Number(h && h.n));
  const numbered = n >= 1 && n <= 20;
  if (ring === 'bounce') return bounceHit();
  if (ring === 'bull') return { ring, n: 25, mult: 2, score: 50, label: 'BULL' };
  if (ring === 'outer') return { ring, n: 25, mult: 1, score: 25, label: '25' };
  if (numbered && ring === 'single') return { ring, n, mult: 1, score: n, label: String(n) };
  if (numbered && ring === 'double') return { ring, n, mult: 2, score: 2 * n, label: `D${n}` };
  if (numbered && ring === 'treble') return { ring, n, mult: 3, score: 3 * n, label: `T${n}` };
  return missHit();
}

const copy = (v) => JSON.parse(JSON.stringify(v));

/**
 * A new match.
 * @param {{game?:string, opts?:object, players?:number, firstSeat?:number}} [o]
 */
export function createMatch(o) {
  const { game, opts, players, firstSeat } = o && typeof o === 'object' ? o : {};
  const nPlayers = Number(players) === 1 ? 1 : 2;
  let s;

  function begin(g, o, first) {
    const name = gameName(g);
    const clean = moduleOf(name).sanitize(o);
    const f = nPlayers === 2 && Number(first) === 1 ? 1 : 0;
    s = {
      game: name,
      opts: clean,
      players: nPlayers,
      first: f,
      starter: f,
      turn: f,
      dart: 1,
      visit: [],
      lastVisit: null,
      count: 0,
      over: false,
      winner: null,
      tie: false,
      legs: [0, 0],
      leg: 1,
      thrown: [0, 0],
      g: moduleOf(name).init(clean, nPlayers),
    };
  }
  begin(game, opts, firstSeat);

  const mod = () => MODULES[s.game];
  const ctx = (extra) => ({ opts: s.opts, players: s.players, legs: s.legs.slice(), thrown: s.thrown.slice(), ...extra });

  const match = {
    get game() { return s.game; },
    get opts() { return { ...s.opts }; },
    get players() { return s.players; },
    get turn() { return s.turn; },
    get first() { return s.first; },
    get starter() { return s.starter; },
    get dart() { return s.dart; },
    get dartsLeft() { return DARTS_PER_VISIT + 1 - s.dart; },
    get visit() { return s.visit; },
    get lastVisit() { return s.lastVisit; },
    get count() { return s.count; },
    get over() { return s.over; },
    get winner() { return s.winner; },
    get tie() { return s.tie; },
    get legs() { return s.legs.slice(); },
    get leg() { return s.leg; },
    get scores() { return mod().scores(s.g); },
    get thrown() { return s.thrown.slice(); },

    /**
     * Score one dart for the seat on turn. A miss or a bounce-out uses up the dart and counts
     * for nothing. Null when the match is over.
     * @param {object} hit a hit object from board.js
     */
    throwDart(hit) {
      if (s.over) return null;
      const h = cleanHit(hit);
      const seat = s.turn;
      const dartNo = s.dart;
      s.count++;
      s.thrown[seat]++;
      s.visit.push(h);
      const r = mod().dart(s.g, ctx({ seat, dart: dartNo }), h);

      const legEnd = r.legEnd;
      if (legEnd && r.legWinner !== null) s.legs[r.legWinner]++;
      const matchEnd = r.matchEnd;
      const visitEnd = r.visitEnd || legEnd || matchEnd;
      if (matchEnd) {
        s.over = true;
        s.winner = r.winner;
        s.tie = r.tie;
      }
      if (visitEnd) {
        s.lastVisit = { seat, hits: s.visit, total: r.visitTotal, bust: r.bust };
        s.visit = [];
        s.dart = 1;
      } else {
        s.dart++;
      }
      if (!matchEnd) {
        if (legEnd) {
          s.leg++;
          s.starter = s.players === 2 ? 1 - s.starter : 0;
          s.turn = s.starter;
          if (mod().newLeg) mod().newLeg(s.g, s.opts);
        } else if (visitEnd) {
          s.turn = s.players === 2 ? 1 - seat : 0;
        }
      }

      const cands = r.calls.slice();
      if (matchEnd) {
        if (r.tie) cands.push({ kind: 'tie', text: 'A TIE' });
        else cands.push({ kind: 'win', text: s.game === 'x01' ? 'GAME SHOT' : 'WINNER' });
      } else if (legEnd) {
        cands.push({ kind: 'leg', text: 'LEG' });
      }
      if (h.ring === 'bounce') cands.push({ kind: 'bounce', text: 'BOUNCE OUT' });
      let call = null;
      for (const c of cands) {
        if (!call || PRIORITY.indexOf(c.kind) < PRIORITY.indexOf(call.kind)) call = c;
      }

      return {
        seat,
        dart: dartNo,
        hit: h,
        counted: r.counted,
        bust: r.bust,
        why: r.bust ? r.why || null : null,
        visitEnd,
        visitTotal: r.visitTotal,
        legEnd,
        legWinner: legEnd ? r.legWinner : null,
        matchEnd,
        turn: s.turn,
        call: call ? { kind: call.kind, text: call.text } : null,
      };
    },

    /**
     * What the scorer shows for one seat: { game, seat, score, legs, thrown } plus the game's own
     * fields (section 3 of the contract).
     * @param {number} seat 0 or 1
     */
    summary(seat) {
      const sd = Number(seat) === 1 ? 1 : 0;
      const extra = mod().summary(
        s.g,
        ctx({ turn: s.turn, over: s.over, dartsLeft: match.dartsLeft }),
        sd,
      );
      return { game: s.game, seat: sd, score: mod().scores(s.g)[sd], legs: s.legs[sd], thrown: s.thrown[sd], ...extra };
    },

    /** Everything, as plain JSON: a second match given this plays on identically. */
    getState() {
      return copy(s);
    },

    /** Take a state from getState(). Quietly keeps the current match when given nonsense. */
    setState(state) {
      if (!state || typeof state !== 'object' || !MODULES[state.game] || !state.g) return;
      const name = state.game;
      const next = copy(state);
      next.opts = MODULES[name].sanitize(next.opts);
      next.players = nPlayers;
      s = next;
    },

    /**
     * A new match on the same object: counts back to zero. `game` and `opts` change the game;
     * left out they stay.
     * @param {{firstSeat?:number, game?:string, opts?:object}} [o]
     */
    reset(a) {
      const { firstSeat, game: g, opts: o } = a && typeof a === 'object' ? a : {};
      const changed = g !== undefined && gameName(g) !== s.game;
      const name = g === undefined ? s.game : g;
      begin(name, o !== undefined ? o : changed ? {} : s.opts, firstSeat || 0);
    },
  };
  return match;
}
