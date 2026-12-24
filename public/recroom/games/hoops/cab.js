// Hoops machine: one cabinet's sim, round, stage and input log. No DOM, no clock, no Math.random.
// Moved out of play.js word for word (CONTRACT-hoops.md section 18); the duel options and members
// two iPads need are added on top, and with them left out it behaves exactly as it did there.

import { createSim } from './sim.js';
import { createMatch } from './rules.js';
import { BONUS_BALL } from './tuning.js';

export const TPS = 120; // ticks a second (sim.js DT)
export const GATE_TICKS = 42; // the coin drops through the mech, then the gate drops (0.35 s)
export const ROLL_TICKS = 132; // the balls roll down before the countdown starts (1.1 s)
export const LOG_MAX = 4000;

// ---------------------------------------------------------------------------------------------
// One machine: the sim, the round, the stage, the inputs. No DOM.
/**
 * @param {{ side: number, tuning: object, on: (type: string, data?: object) => void }} o
 *   `tuning` is a live object (the runner mutates it in place) so the rules see changes.
 *   `on` hears what happened: 'coin', 'gate', 'count' {n}, 'start', 'second' {n}, 'hot', 'end',
 *   'over' {stats}, and every sim event the machine passes on (rim, board, bounce, net, score,
 *   miss, lost, back, tray) with the round's verdict on score ({ res }) and miss ({ wasLit }).
 *   Two iPads (CONTRACT-hoops.md section 18): `duel` makes the machine wait for the table's
 *   verdict instead of deciding it is over, and `onInput(entry)` hears every logged input. Both
 *   left out, it is the one-iPad machine exactly. A duel adds 'armed' {r, at, startTick} and
 *   'settled' {r, score, tick} to the events.
 */
export function createMachine({ side, tuning, on, duel = false, onInput = null }) {
  const sim = createSim(tuning);
  const geo = sim.geo;
  let match = createMatch({ players: 1, tuning });
  const inputs = [];
  const held = new Map(); // ball id -> { x, y, z } while in a hand
  let stage = 'attract'; // 'attract' | 'coin' | 'countdown' | 'play' | 'done' | 'over'
  let coinTick = -1;
  let gateTick = -1;
  let countTick = -1; // the countdown starts
  let lastCount = 0;
  let lastSecond = 0;
  let wasHot = false;
  let part = 0; // duel: 0 the round, 1.. the overtimes
  let booting = true; // the first 'reset' entry is the machine's own birth: nobody is told

  const round = () => match.rounds[0];
  const log = (kind, data) => {
    const entry = { tick: sim.tick, kind, ...data };
    inputs.push(entry);
    if (inputs.length > LOG_MAX) inputs.splice(0, inputs.length - LOG_MAX);
    if (onInput && !booting) onInput(entry);
  };
  const ballOf = (id) => {
    for (const b of sim.balls) if (b.id === id) return b;
    return null;
  };
  const liveShots = () => {
    let n = 0;
    for (const b of sim.balls) if (b.live === true || b.shot > 0) n++;
    return n;
  };

  function setStage(s) {
    stage = s;
  }

  /** One sim tick, with the scheduled inputs (the gate) first. */
  function step() {
    if (stage === 'coin' && !sim.gateOpen && sim.tick >= gateTick) {
      sim.openGate();
      log('gate');
      on('gate');
    }
    const evs = sim.step();
    const tick = sim.tick;
    const r = round();
    for (let i = 0; i < evs.length; i++) {
      const e = evs[i];
      if (e.type === 'score') {
        const res = r.onScore({ ...e, bonus: e.id === BONUS_BALL }, tick);
        on('score', { ...e, res });
      } else if (e.type === 'miss') {
        const wasLit = r.lit;
        r.onMiss(e);
        on('miss', { ...e, wasLit, out: wasLit && !r.lit });
      } else {
        on(e.type, e);
      }
    }
    const ph = r.onTick(tick);
    if (stage === 'coin' && countTick >= 0 && tick >= countTick) setStage('countdown');
    if (stage === 'countdown') {
      const n = Math.max(1, Math.min(3, Math.ceil((r.startTick - tick) / TPS)));
      if (n !== lastCount) {
        lastCount = n;
        on('count', { n });
      }
    }
    if (ph === 'start') {
      setStage('play');
      lastSecond = 0;
      on('start');
    }
    if (stage === 'play') {
      const left = r.timeLeftS(tick);
      const s = Math.ceil(left - 1e-9);
      if (s !== lastSecond) {
        lastSecond = s;
        if (s >= 1 && s <= 5) on('second', { n: s });
      }
      const hot = r.hot(tick);
      if (hot && !wasHot) on('hot');
      wasHot = hot;
    }
    if (ph === 'end') {
      setStage('done');
      on('end');
    }
    if (stage === 'done') {
      if (duel) {
        // Settled: the verdict (over, or overtime) is the table's, not the machine's.
        if (r.settled(tick, liveShots())) {
          setStage('wait');
          on('settled', { r: part, score: r.score, tick });
        }
      } else {
        const d = match.decide(tick, [liveShots()]);
        if (d && d.over) {
          setStage('over');
          on('over', { stats: r.stats() });
        }
      }
    }
  }

  const m = {
    side,
    sim,
    geo,
    inputs,
    held,
    duel,
    get part() {
      return part;
    },
    /** The balls have rolled down behind the dropped gate (the countdown may be armed). */
    get rolled() {
      return sim.gateOpen && sim.tick >= gateTick + ROLL_TICKS;
    },
    get countTick() {
      return countTick;
    },
    get match() {
      return match;
    },
    get round() {
      return round();
    },
    get stage() {
      return stage;
    },
    get tick() {
      return sim.tick;
    },
    get startTick() {
      return round().startTick;
    },
    liveShots,
    step,
    /** The countdown's number now (3, 2, 1), or 0. */
    countdownNow() {
      if (stage !== 'countdown') return 0;
      return Math.max(1, Math.min(3, Math.ceil((round().startTick - sim.tick) / TPS)));
    },
    /** 0 closed .. 1 dropped: the gate bar's slide, in ticks. */
    gate01() {
      if (!sim.gateOpen) return 0;
      return gateTick < 0 ? 1 : Math.max(0, Math.min(1, (sim.tick - gateTick) / 24));
    },
    get canGrab() {
      return sim.gateOpen && (stage === 'coin' || stage === 'countdown' || stage === 'play');
    },
    canShoot() {
      return round().canShoot(sim.tick);
    },
    /** The coin is in: the gate drops a moment later, then the countdown, then the clock. */
    coin() {
      if (stage !== 'attract') return false;
      coinTick = sim.tick;
      gateTick = coinTick + GATE_TICKS;
      if (duel) {
        // Two iPads: only the gate drops; the table arms the countdown with `count` (below).
        countTick = -1;
        lastCount = 0;
        wasHot = false;
        log('coin', { gateTick });
        setStage('coin');
        on('coin');
        return true;
      }
      countTick = gateTick + ROLL_TICKS;
      const startTick = countTick + Math.round((tuning.countdownS || 3) * TPS);
      round().arm(startTick);
      lastCount = 0;
      wasHot = false;
      log('coin', { gateTick, startTick });
      setStage('coin');
      on('coin');
      return true;
    },
    grab(id) {
      if (!m.canGrab || held.has(id)) return false;
      const b = ballOf(id);
      if (!b || !sim.grab(id)) return false;
      held.set(id, { x: b.x, y: b.y, z: b.z });
      log('grab', { id });
      return true;
    },
    /** The ball under the finger (drawing only: the sim does not see a held ball move). */
    hold(id, x, y, z) {
      const h = held.get(id);
      if (!h) return;
      h.x = x;
      h.y = y;
      h.z = z;
    },
    drop(id, x, y) {
      if (!held.has(id)) return false;
      held.delete(id);
      const ok = sim.drop(id, x, y);
      if (ok) log('drop', { id, x, y });
      return ok;
    },
    /** A flick. Before the buzzer or after the horn the ball is only set down. */
    shoot(id, shot) {
      if (!held.has(id)) return 'none';
      const h = held.get(id);
      if (!round().canShoot(sim.tick)) {
        m.drop(id, h.x, h.y);
        return 'dropped';
      }
      held.delete(id);
      if (!sim.shoot(id, shot)) {
        sim.drop(id, h.x, h.y);
        log('drop', { id, x: h.x, y: h.y });
        return 'dropped';
      }
      round().onShot(sim.tick);
      log('shoot', { id, shot: { ...shot } });
      return 'shot';
    },
    /** A new game: every ball back behind a closed gate, a fresh match, the coin wanted. */
    reset() {
      held.clear();
      sim.reset();
      match = createMatch({ players: 1, tuning });
      coinTick = gateTick = countTick = -1;
      part = 0;
      lastCount = lastSecond = 0;
      wasHot = false;
      inputs.length = 0;
      log('reset');
      setStage('attract');
    },
    setTuning(t) {
      sim.setTuning(t);
    },

    // ---- two iPads (CONTRACT-hoops.md section 18) ------------------------------------------

    /**
     * Duel only: arm the countdown for part `r` at tick `at` (the round, or an overtime), at a tick
     * every copy of this machine knows. True when it took.
     */
    count(at, r) {
      if (!duel) return false;
      const legal = (r === 0 && stage === 'coin' && countTick < 0) || (r === part + 1 && stage === 'wait');
      if (!legal || !(at > sim.tick)) return false;
      part = r;
      countTick = at;
      const startTick = at + Math.round((tuning.countdownS || 3) * TPS);
      if (r === 0) round().arm(startTick);
      else round().armOvertime(startTick);
      lastCount = 0;
      wasHot = false;
      setStage('coin');
      log('count', { at, r });
      on('armed', { r, at, startTick });
      return true;
    },
    /** Duel only: the table's verdict is in; this machine is done. Not logged. */
    finish() {
      if (!duel) return;
      setStage('over');
      on('over', { stats: round().stats() });
    },
    /**
     * A replica replays one logged entry. False when the machine refused it (the replica is out
     * of step). 'gate' is never sent: step() makes it.
     */
    apply(e) {
      if (!e || typeof e !== 'object') return false;
      switch (e.kind) {
        case 'reset':
          m.reset();
          return true;
        case 'coin':
          return m.coin();
        case 'count':
          return m.count(e.at, e.r);
        case 'grab':
          return m.grab(e.id);
        case 'drop':
          return m.drop(e.id, e.x, e.y);
        case 'shoot':
          return m.shoot(e.id, e.shot) === 'shot';
        default:
          return false;
      }
    },
    /** Everything but the tuning and the log: JSON-safe, and `setState` is its inverse. */
    getState() {
      const h = [];
      for (const [id, p] of held) h.push([id, p.x, p.y, p.z]);
      return {
        sim: sim.getState(),
        match: match.getState(),
        stage,
        part,
        coinTick,
        gateTick,
        countTick,
        lastCount,
        lastSecond,
        wasHot,
        held: h,
      };
    },
    /** No events. */
    setState(s) {
      if (!s || typeof s !== 'object') return;
      sim.setState(s.sim);
      match.setState(s.match);
      stage = typeof s.stage === 'string' ? s.stage : 'attract';
      part = Number.isFinite(s.part) ? s.part | 0 : 0;
      coinTick = Number.isFinite(s.coinTick) ? s.coinTick : -1;
      gateTick = Number.isFinite(s.gateTick) ? s.gateTick : -1;
      countTick = Number.isFinite(s.countTick) ? s.countTick : -1;
      lastCount = Number.isFinite(s.lastCount) ? s.lastCount : 0;
      lastSecond = Number.isFinite(s.lastSecond) ? s.lastSecond : 0;
      wasHot = s.wasHot === true;
      held.clear();
      if (Array.isArray(s.held)) for (const a of s.held) if (Array.isArray(a)) held.set(a[0], { x: a[1], y: a[2], z: a[3] });
    },
    /** Unsigned 32-bit FNV-1a over the sim and the round (not the stage, not the holds). */
    hash() {
      let h = 0x811c9dc5;
      const num = (v) => {
        if (v === true) return byte(1);
        if (v === false) return byte(0);
        if (v === null || v === undefined) return byte(-1);
        if (typeof v === 'string') {
          for (let i = 0; i < v.length; i++) h = Math.imul(h ^ (v.charCodeAt(i) & 255), 0x01000193) >>> 0;
          return;
        }
        DV.setFloat64(0, v + 0, true); // + 0 turns -0 into 0: JSON cannot tell them apart
        for (let i = 0; i < 8; i++) h = Math.imul(h ^ DV.getUint8(i), 0x01000193) >>> 0;
      };
      const byte = (b) => {
        h = Math.imul(h ^ (b & 255), 0x01000193) >>> 0;
      };
      const ss = sim.getState();
      num(ss.tick);
      num(ss.gateOpen);
      for (const b of ss.balls) for (let k = 0; k < b.length; k++) num(b[k]);
      const rs = round().getState();
      for (const k in rs) if (k !== 'overtime') num(rs[k]);
      return h >>> 0;
    },
  };
  log('reset');
  booting = false;
  return m;
}

const DV = new DataView(new ArrayBuffer(8)); // the hash's 8 bytes of a number, little-endian
