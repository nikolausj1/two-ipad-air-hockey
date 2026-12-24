// Hoops rules: one player's round on one machine, counted in sim ticks, and a match of one or
// two rounds. Pure: no DOM, no clock, runs under plain node.
// See docs/rec-room/CONTRACT-hoops.md section 5.
//
// The clock is a tick count (120 a second), never wall time, so two iPads agree on which shot
// beat the horn. A shot belongs to the round it was made in (`shotTick` in [startTick, endTick));
// it counts when it drops even if that is after the horn.

const TPS = 120; // ticks per second (sim.js DT = 1 / TPS)
const SETTLE_TICKS = 4 * TPS; // a round is final this long after the horn, live shots or not

const FIELDS = ['phase', 'startTick', 'endTick', 'score', 'baskets', 'shots', 'streak', 'bestStreak', 'swishes', 'banks', 'lastPoints', 'bonuses'];

const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const int = (v, d) => Math.round(num(v, d));

/**
 * @param {{ tuning?: object, overtime?: boolean }} [o]
 */
export function createRound({ tuning, overtime = false } = {}) {
  const tu = tuning || {};
  const roundTicks = () => Math.round(num(tu.roundS, 40) * TPS);
  const overtimeTicks = () => Math.round(num(tu.overtimeS, 10) * TPS);
  const hotTicks = () => Math.round(num(tu.hotS, 10) * TPS);
  const streakAt = () => Math.max(1, int(tu.streakAt, 3));

  let isOvertime = !!overtime;
  const r = {
    phase: 'idle',
    startTick: 0,
    endTick: 0,
    score: 0,
    baskets: 0,
    shots: 0,
    streak: 0,
    bestStreak: 0,
    swishes: 0,
    banks: 0,
    lastPoints: 0,
    bonuses: 0,
  };

  const duration = () => (isOvertime ? overtimeTicks() : roundTicks());
  const inRound = (t) => r.phase !== 'idle' && t >= r.startTick && t < r.endTick;

  const api = {
    get overtime() {
      return isOvertime;
    },
    /** The rim is lit: this many baskets in a row. */
    get lit() {
      return r.streak >= streakAt();
    },

    /** The clock will start at `startTick` (the caller adds the countdown). */
    arm(startTick) {
      r.phase = 'countdown';
      r.startTick = Math.round(startTick);
      r.endTick = r.startTick + duration();
    },

    /** Play on from a tie: the score and the counts stay, the clock runs `overtimeS` more. */
    armOvertime(startTick) {
      isOvertime = true;
      r.streak = 0;
      r.lastPoints = 0;
      r.arm(startTick);
    },

    /** 'start', 'end' or null on the tick the phase changes. */
    onTick(tick) {
      let out = null;
      if (r.phase === 'countdown' && tick >= r.startTick) {
        r.phase = 'play';
        out = 'start';
      }
      if (r.phase === 'play' && tick >= r.endTick) {
        r.phase = 'done';
        out = 'end';
      }
      return out;
    },

    /** Seconds left: the whole round before the start, 0 after the end. */
    timeLeftS(tick) {
      if (r.phase === 'idle' || tick < r.startTick) return duration() / TPS;
      if (tick >= r.endTick) return 0;
      return (r.endTick - tick) / TPS;
    },

    /** Inside the last `hotS` seconds. An overtime round has no hot window (it is all hot). */
    hot(tick) {
      if (isOvertime || r.phase === 'idle') return false;
      return tick >= r.startTick && tick < r.endTick && tick >= r.endTick - hotTicks();
    },

    canShoot(tick) {
      return r.phase === 'play' && tick >= r.startTick && tick < r.endTick;
    },

    /** Count a shot. False (and nothing counted) when the clock is not running. */
    onShot(tick) {
      if (!r.canShoot(tick)) return false;
      r.shots++;
      return true;
    },

    /**
     * A made basket. `{ points, hot, lit, streak, bonus }`, or null when it does not count. `bonus` in: the
     * basket was made with the bonus ball. `bonus` out: it scored extra for that (never when `bonusBall` is 0).
     */
    onScore({ shotTick, swish, bank, bonus } = {}) {
      if (!inRound(num(shotTick, -1))) return null;
      const hot = !isOvertime && shotTick >= r.endTick - hotTicks();
      const lit = r.lit;
      const extra = bonus ? Math.max(0, int(tu.bonusBall, 1)) : 0;
      const points = (hot ? int(tu.hotBasket, 3) : int(tu.basket, 2)) + (lit ? int(tu.streakBonus, 1) : 0) + extra;
      r.score += points;
      r.baskets++;
      r.streak++;
      if (r.streak > r.bestStreak) r.bestStreak = r.streak;
      if (swish) r.swishes++;
      if (bank) r.banks++;
      if (extra > 0) r.bonuses++;
      r.lastPoints = points;
      return { points, hot, lit, streak: r.streak, bonus: extra > 0 };
    },

    /** A shot decided as a miss: the run ends (and the rim goes out) if it was this round's shot. */
    onMiss({ shotTick } = {}) {
      if (!inRound(num(shotTick, -1))) return;
      r.streak = 0;
    },

    /** The score is final: the round is done and no shot is live, or 4 s have passed. */
    settled(tick, liveShots = 0) {
      if (r.phase !== 'done') return false;
      return liveShots <= 0 || tick - r.endTick >= SETTLE_TICKS;
    },

    stats() {
      return { score: r.score, baskets: r.baskets, shots: r.shots, bestStreak: r.bestStreak, swishes: r.swishes, banks: r.banks, bonuses: r.bonuses };
    },

    getState() {
      const out = { overtime: isOvertime };
      for (const k of FIELDS) out[k] = r[k];
      return out;
    },
    setState(s) {
      if (!s || typeof s !== 'object') return;
      for (const k of FIELDS) {
        if (k === 'phase') r.phase = typeof s.phase === 'string' ? s.phase : 'idle';
        else r[k] = int(s[k], 0);
      }
      isOvertime = !!s.overtime;
    },
  };
  // Not Object.assign: it would run the getters and keep their values.
  return Object.defineProperties(r, Object.getOwnPropertyDescriptors(api));
}

/**
 * @param {{ players?: number, tuning?: object }} [o]
 */
export function createMatch({ players = 1, tuning } = {}) {
  const n = players === 2 ? 2 : 1;
  const rounds = [];
  for (let i = 0; i < n; i++) rounds.push(createRound({ tuning }));
  const m = {
    players: n,
    rounds,
    overtimes: 0,
    over: false,
    winner: null,
  };
  return Object.assign(m, {
    scores() {
      return rounds.map((r) => r.score);
    },
    arm(startTick) {
      for (const r of rounds) r.arm(startTick);
    },
    /** Returns the round events: one of 'start', 'end' or null per seat. */
    onTick(tick) {
      return rounds.map((r) => r.onTick(tick));
    },
    /**
     * `null` while any round is not settled; else `{ over: true, winner }` (winner a seat, or
     * null alone) or `{ overtime: true }` (a tie of two: call `nextOvertime`).
     */
    decide(tick, liveShots = []) {
      for (let i = 0; i < rounds.length; i++) {
        if (!rounds[i].settled(tick, num(liveShots[i], 0))) return null;
      }
      if (n === 1) {
        m.over = true;
        m.winner = null;
        return { over: true, winner: null };
      }
      const a = rounds[0].score;
      const b = rounds[1].score;
      if (a === b) return { overtime: true };
      m.over = true;
      m.winner = a > b ? 0 : 1;
      return { over: true, winner: m.winner };
    },
    /** Arm every round for another `overtimeS`, scores kept. */
    nextOvertime(startTick) {
      m.overtimes++;
      m.over = false;
      m.winner = null;
      for (const r of rounds) r.armOvertime(startTick);
    },
    getState() {
      return { players: n, overtimes: m.overtimes, over: m.over, winner: m.winner, rounds: rounds.map((r) => r.getState()) };
    },
    setState(s) {
      if (!s || typeof s !== 'object') return;
      m.overtimes = int(s.overtimes, 0);
      m.over = !!s.over;
      m.winner = s.winner === 0 || s.winner === 1 ? s.winner : null;
      if (Array.isArray(s.rounds)) for (let i = 0; i < rounds.length; i++) rounds[i].setState(s.rounds[i]);
    },
  });
}
