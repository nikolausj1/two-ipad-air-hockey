// Alley roller table: one device's copy of the game. Turn flow, the host/guest
// messages and the spin, with no DOM, so tools/recroom-alley-duo-test.mjs can
// run two of them against each other under plain node.
//
// The balls are not sent. In each run one device is the DRIVER (the roller's:
// it steps its sim in real time and stamps every ball with the sim tick it
// entered at) and the other the FOLLOWER (it adds each ball at the same tick
// and steps only as far as the driver has promised nothing more will enter).
// Both sims then see the same balls at the same ticks and end bit-identical.
// The host is also the authority: turn, run changes and the final word on
// scores are its. See docs/rec-room/CONTRACT-alley.md sections 11 and 12.
//
//   const table = createAlleyTable({ mode, cfg, tuning, view, send, ... });
//   table.tick(now)            every frame (and from a timer while hidden)
//   table.roll(shot)           a flick from this device
//   table.onMessage(msg)       a game message from the other device

import { createLane } from '../../lane.js';
import { createSim, DT } from './sim.js';
import { BALLS, createMatch, pocketValue } from './rules.js';
import { sanitizeTuning } from './tuning.js';

export const HOLD_MS = 1400; // the score holds after a run's last ball
export const SPIN_MS = 1000;

const BEAT_TICKS = 6; // the driver speaks at least this often (in ticks) while a ball moves
const BUFFER_TICKS = 10; // the follower starts a run this far behind what it has been promised...
const BUFFER_MS = 200; // ...or after this long, whichever comes first
const FAR_BEHIND = 30; // more than this many ticks behind what it knows: the follower speeds up
const CATCH_UP = 1.25;
const MAX_CATCHUP_S = 3; // longest stretch of sim time made up in one tick (tab was hidden)
const SPIN_DELAY_MAX_MS = 150;
const STATE_WAIT_MS = 600; // guest: longest wait for its own balls before taking the host's state
const HOST_QUIET_MS = 1000; // host following a guest that goes quiet: take over after this
const GUEST_QUIET_MS = 1500; // guest following a host that goes quiet: ask for the state after this
const SYNC_GAP_MS = 500; // a guest never asks for a state more often than this
const GAP_RESET_MS = 400; // a gap between ticks longer than this is a pause, not silence from the driver

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const defaultNow = () => performance.now();
const finite = (...ns) => ns.every((n) => typeof n === 'number' && Number.isFinite(n));

/**
 * @param {object} o
 * @param {'solo'|'host'|'guest'} o.mode
 * @param {{W:number,H:number,G:number}} o.cfg the world (a guest passes the host's)
 * @param {object} o.tuning
 * @param {{w:number,h:number}} [o.view] this screen, CSS px
 * @param {(msg: object) => boolean} [o.send] to the other device
 * @param {() => number|null} [o.rtt] round trip to the other device, ms
 * @param {() => boolean} [o.peerPresent]
 * @param {() => number} [o.random]
 * @param {() => number} [o.now] the clock `tick` is driven by
 * @param {number} [o.look] the scene: 1 Cosmic, anything else Classic (a guest passes the host's)
 * @param {(type: string, data?: object) => void} [o.on] events, see CONTRACT-alley section 11
 */
export function createAlleyTable(o) {
  const mode = o.mode;
  const solo = mode === 'solo';
  const authority = mode !== 'guest';
  const ownSeat = mode === 'guest' ? 1 : 0;
  const random = typeof o.random === 'function' ? o.random : Math.random;
  const clock = typeof o.now === 'function' ? o.now : defaultNow;

  function send(msg) {
    if (solo || typeof o.send !== 'function') return false;
    try {
      return !!o.send(msg);
    } catch {
      return false;
    }
  }
  function emit(type, data) {
    if (typeof o.on !== 'function') return;
    try {
      o.on(type, data);
    } catch (err) {
      if (typeof console !== 'undefined') console.error(err);
    }
  }
  const peerHere = () => typeof o.peerPresent !== 'function' || !!o.peerPresent();

  let cfg = o.cfg;
  let tuning = sanitizeTuning(o.tuning);
  let vw = o.view ? o.view.w : cfg.W;
  let vh = o.view ? o.view.h : cfg.H;

  const lane = createLane(cfg);
  lane.setView(mode, vw, vh);
  const sim = createSim(cfg, tuning);
  // The first roller is random; a guest's copy is replaced by the host's state.
  const match = createMatch({ players: solo ? 1 : 2, firstSeat: authority && !solo ? (random() < 0.5 ? 0 : 1) : 0 });
  /** The table angle when `seat` rolls (solo never turns). */
  const angleFor = (seat) => (solo || seat === 0 ? 0 : Math.PI);

  let phase = 'roll'; // 'roll' | 'hold' | 'spin' | 'over'
  let facing = match.turn; // the seat the table faces
  lane.setAngle(angleFor(facing));
  let epoch = 0; // counts matches on this table
  let gen = 0; // counts the times the host has taken over a run, per match
  let spin = null; // { from, to, startMs, durMs } while the table is turning
  let holdUntil = 0; // authority: when the score stops holding
  let calibOn = false;
  let wantCfg = null; // authority: { cfg, tuning } asked for; applied when nothing is moving
  let cfgHeld = []; // guest: `cfg` messages waiting for the tick the host changed at (or for an empty table)
  let hostRun = false; // host: it is free-running the sim of a run the guest was rolling
  let waiting = false; // guest: the host is still resolving moving balls
  let peerAway = false; // host: the guest has left
  let pendingState = null; // guest: { msg, at, cut } a `state` waiting for the local balls to finish
  // Follower bookkeeping.
  let queue = []; // rolls received for ticks not reached yet: { k, x, y, vx, vy, n }
  let rollSeq = 0; // numbers the rolls in arrival order
  let safe = sim.tick; // the follower may step while sim.tick < safe
  let primed = false; // the start-of-run buffer has been waited for
  let primedSince = 0;
  let stallSince = 0; // when the follower caught up with `safe` with balls still moving
  let lastSyncAt = -1e9;
  // Driver bookkeeping.
  let lastBeat = sim.tick; // the tick of the last message that carried one
  let acc = 0; // sim time owed, seconds
  // The scene (CONTRACT-scenes 9.2). It is the table's because in Cosmic the ninth ball, the sun, pays double (9.6).
  let look = o.look === 1 ? 1 : 0;
  // Which ball of the run each one in the sim is, 1 to 9: a ball that came back keeps its number, so there is one sun.
  const nth = new Map(); // ball id -> its number
  let freed = []; // numbers of balls that came back and are to be rolled again, low to high
  let sunHeld = null; // { e, i } the match and run in which the roller has the sun in hand
  let lastTick = clock();

  const localSeat = () => ownSeat;
  /** This device steps the run and says what enters it. */
  const isDriver = () => solo || hostRun || (!waiting && match.turn === ownSeat);

  // -------------------------------------------------------------------------
  // Geometry and tuning

  function applyCfg(newCfg, newTuning) {
    cfg = newCfg;
    tuning = sanitizeTuning(newTuning);
    lane.setConfig(cfg);
    lane.setView(mode, vw, vh);
    sim.setConfig(cfg, tuning);
    emit('cfg');
  }

  // `k` is the tick the host changed at: its table was empty then, and so is the guest's at that tick.
  const cfgMsg = () => ({ t: 'cfg', game: 'alley', W: cfg.W, H: cfg.H, G: cfg.G, tuning, look, k: sim.tick });

  function stateMsg() {
    const now = clock();
    return {
      t: 'state',
      epoch,
      gen,
      phase,
      facing,
      match: match.getState(),
      sim: sim.getState(),
      nth: [...nth],
      freed: [...freed],
      look,
      spin: spin ? { from: spin.from, to: spin.to, elapsed: now - spin.startMs, dur: spin.durMs } : null,
      calib: calibOn ? 1 : 0,
      wait: hostRun,
    };
  }

  /** Host: bring the guest fully up to date. */
  function sync() {
    if (mode !== 'host') return;
    send(cfgMsg());
    send(stateMsg());
  }

  // -------------------------------------------------------------------------
  // The run: balls entering, steps, rules

  /** The number in this run of the next ball to be rolled, 1 to 9 (past the last: none is left). */
  const nextNth = () => (freed.length ? freed[0] : match.game.played + 1);

  function forgetNumbers() {
    nth.clear();
    freed = [];
    sunHeld = null;
  }

  /** The sun is in play: held, next up with nothing else moving, or rolling. Its pockets pay double. */
  function sunUp() {
    if (look !== 1 || match.game.balls !== BALLS || match.stage === 'over') return false;
    for (let i = 0; i < sim.balls.length; i++) if (nth.get(sim.balls[i].id) === BALLS) return true;
    if (phase !== 'roll' || !match.ready || nextNth() !== BALLS) return false;
    return !sim.moving || (!!sunHeld && sunHeld.e === epoch && sunHeld.i === match.inning);
  }

  /** This device's roller has picked the sun up, or put it back: both screens show its numbers. */
  function holdSun(on) {
    if (on === !!sunHeld) return;
    sunHeld = on ? { e: epoch, i: match.inning } : null;
    send({ t: 'sun', e: epoch, i: match.inning, on: on ? 1 : 0 });
  }

  // -------------------------------------------------------------------------
  // The scene: one for both devices, and the host decides

  function takeLook(v) {
    const next = v === 1 ? 1 : 0;
    if (next === look) return;
    look = next;
    emit('look', { look });
  }

  /** Authority: change it at once and tell the other device. Guest: ask. Nothing on the table moves. */
  function setLook(v) {
    const next = v === 1 ? 1 : 0;
    if (!authority) {
      send({ t: 'look', look: next });
      return;
    }
    takeLook(next);
    send({ t: 'look', look });
  }

  /** One step of the sim, with the rules and the events applied on this device. */
  function stepOnce() {
    const evs = sim.step();
    const seat = match.turn;
    for (let i = 0; i < evs.length; i++) {
      const e = evs[i];
      if (e.type === 'score') {
        const pays = pocketValue(e.value, nth.get(e.id) || 0, match.game.balls, look);
        match.onScore(pays);
        emit(e.type, { ...e, seat, pays });
        continue;
      }
      if (e.type === 'back') {
        match.onBack();
        if (nth.has(e.id)) freed = [...freed, nth.get(e.id)].sort((a, b) => a - b);
        nth.delete(e.id);
      }
      emit(e.type, { ...e, seat });
    }
  }

  /** Put a ball in the sim. Used by the roller and by the follower alike. */
  function addBall(s, local) {
    const n = nextNth();
    match.onRoll();
    const b = sim.shoot({ x: s.x, y: s.y, vx: s.vx, vy: s.vy });
    if (freed.length) freed = freed.slice(1);
    nth.set(b.id, n);
    if (nth.size > 24) for (const id of nth.keys()) if (id < b.id - 12) nth.delete(id);
    emit('roll', { seat: match.turn, local, id: b.id });
    return b;
  }

  function sendBeat() {
    lastBeat = sim.tick;
    send({ t: 'beat', e: epoch, g: gen, k: sim.tick });
  }

  function canRoll(seat = localSeat()) {
    if (phase !== 'roll' || seat !== localSeat() || match.turn !== seat) return false;
    if (!match.canRoll || calibOn || waiting || pendingState) return false;
    if (mode === 'guest' && !peerHere()) return false;
    return true;
  }

  /**
   * This device's roller may still be working the coin or the lever (CONTRACT section 19). The
   * coin and the lever are not about balls in the sim, so none of the run bookkeeping applies.
   */
  function canPrep(seat = localSeat()) {
    if (phase !== 'roll' || seat !== localSeat() || match.turn !== seat) return false;
    if (match.stage === 'over' || match.ready) return false;
    if (calibOn || waiting || pendingState) return false;
    if (mode === 'guest' && !peerHere()) return false;
    return true;
  }

  /** Tell the other device how far this roller has got. Not tied to a generation. */
  function sendPrep() {
    send({ t: 'prep', e: epoch, i: match.inning, c: match.prep.coin ? 1 : 0, n: match.prep.racked });
  }

  /** The dime goes in. True when it did. */
  function coin() {
    if (!canPrep() || !match.dropCoin()) return false;
    emit('coin', { seat: match.turn, local: true });
    sendPrep();
    return true;
  }

  /** The lever lets ball `n` (and every one before it) into the chute. True when that moved anything. */
  function rack(n) {
    if (!canPrep() || !match.rack(n)) return false;
    emit('rack', { seat: match.turn, n: match.prep.racked, local: true });
    sendPrep();
    if (match.ready) emit('ready', { seat: match.turn });
    return true;
  }

  /** The other device's roller has done more with the coin or the lever. */
  function receivePrep(msg) {
    if (solo || msg.e !== epoch || msg.i !== match.inning || match.turn === ownSeat) return;
    if (match.stage === 'over' || !finite(msg.n)) return;
    const was = { coin: match.prep.coin, racked: match.prep.racked, ready: match.ready };
    match.mergePrep({ coin: !!msg.c, racked: msg.n });
    const seat = match.turn;
    if (match.prep.coin && !was.coin) emit('coin', { seat, local: false });
    if (match.prep.racked !== was.racked) emit('rack', { seat, n: match.prep.racked, local: false });
    if (match.ready && !was.ready) emit('ready', { seat });
  }

  /**
   * A flick from this device. The ball is in this device's sim before this
   * returns; the other device is told the tick it entered at.
   */
  function roll(shot) {
    if (!shot || !finite(shot.x, shot.y, shot.vx, shot.vy)) return null;
    if (!canRoll()) {
      // Only the missing host is worth a word: the rest is the roller's own business.
      if (mode === 'guest' && !peerHere() && phase === 'roll' && match.turn === ownSeat && match.canRoll) {
        emit('notice', { text: 'Not connected to the other iPad yet.' });
      }
      return null;
    }
    const wasEmpty = !sim.moving;
    const k = sim.tick;
    const ball = addBall(shot, true);
    if (wasEmpty) acc = 0; // an empty table owes no time
    lastBeat = k;
    send({ t: 'roll', e: epoch, g: gen, k, x: shot.x, y: shot.y, vx: shot.vx, vy: shot.vy });
    return ball;
  }

  /** Driver: step in real time while a ball exists, speaking at least every BEAT_TICKS. */
  function driverRun(dt) {
    if (!sim.moving) {
      acc = 0;
      return;
    }
    acc += dt;
    while (acc >= DT && sim.moving) {
      stepOnce();
      acc -= DT;
      if (!sim.moving) {
        acc = 0;
        sendBeat(); // the follower may now run to the tick the table emptied at
        if (hostRun) endHostRun();
      } else if (sim.tick - lastBeat >= BEAT_TICKS) {
        sendBeat();
      }
    }
  }

  /** The follower adds every ball stamped for the tick it stands on, before stepping from it. */
  /**
   * Guest: take the host's new lane or tuning. Never under moving balls, and never before a queued
   * roll the host made on the old lane: either would pull the two sims apart.
   */
  function applyHeldCfg(all) {
    while (cfgHeld.length) {
      const m = cfgHeld[0];
      if (!all) {
        if (sim.moving) return;
        if (queue.length && finite(m.k) && queue[0].k < m.k) return;
      }
      cfgHeld.shift();
      if (all && cfgHeld.length) continue; // only the newest matters once the state replaces everything
      applyCfg({ W: m.W, H: m.H, G: m.G }, m.tuning);
    }
  }

  function admit() {
    if (pendingState) return; // the state about to be adopted is older than these rolls
    if (cfgHeld.length) applyHeldCfg(false);
    while (queue.length && queue[0].k === sim.tick) addBall(queue.shift(), false);
  }

  /**
   * A roll from the driver. False when it cannot be the driver's tick: the
   * follower has passed it, or its table is empty at some other tick. Then the
   * two have lost step.
   */
  function receiveRoll(msg) {
    if (!pendingState) {
      const empty = !sim.moving && queue.length === 0;
      if (msg.k < sim.tick || (empty && msg.k !== sim.tick)) return false;
    }
    queue.push({ k: msg.k, x: msg.x, y: msg.y, vx: msg.vx, vy: msg.vy, n: ++rollSeq });
    if (msg.k > safe) safe = msg.k;
    admit();
    return true;
  }

  /** Follower: step toward `safe` at real time, with a small buffer at the start of a run. */
  function followerRun(dt, now) {
    admit();
    if (!sim.moving) {
      acc = 0;
      primed = false;
      primedSince = 0;
      stallSince = 0;
      if (queue.length && !pendingState) lostStep(now);
      return;
    }
    if (queue.length && queue[0].k < sim.tick && !pendingState) {
      lostStep(now);
      return;
    }
    if (!primed) {
      if (!primedSince) primedSince = now;
      if (safe - sim.tick >= BUFFER_TICKS || now - primedSince >= BUFFER_MS) primed = true;
      else return;
    }
    if (sim.tick >= safe) {
      acc = 0; // never a debt of time while waiting
      if (!stallSince) stallSince = now;
      quietFor(now - stallSince, now);
      return;
    }
    acc += dt * (safe - sim.tick > FAR_BEHIND ? CATCH_UP : 1);
    let stepped = false;
    while (acc >= DT) {
      admit();
      if (!sim.moving || sim.tick >= safe) break;
      stepOnce();
      stepped = true;
      acc -= DT;
    }
    admit();
    if (!sim.moving || sim.tick >= safe) acc = 0;
    if (stepped) stallSince = 0;
  }

  /** The driver has said nothing for `ms` while the follower has balls to move. */
  function quietFor(ms, now) {
    if (mode === 'host') {
      if (ms >= HOST_QUIET_MS || peerAway) takeOver();
    } else if (ms >= GUEST_QUIET_MS && now - lastSyncAt >= GUEST_QUIET_MS) {
      askForSync(now);
    }
  }

  function askForSync(now) {
    if (now - lastSyncAt < SYNC_GAP_MS) return;
    lastSyncAt = now;
    send({ t: 'sync' });
  }

  /** The follower holds a roll it cannot place. */
  function lostStep(now) {
    queue.length = 0;
    if (mode === 'host') resolveGuestRun();
    else askForSync(now);
  }

  // -------------------------------------------------------------------------
  // Host taking over a run the guest was rolling

  /**
   * A guest's run on this host goes wrong: start a new generation (so rolls
   * still in the link are refused), free-run the balls that are moving, and say so.
   */
  function resolveGuestRun() {
    gen += 1;
    queue.length = 0;
    if (sim.moving) {
      hostRun = true;
      acc = 0;
      lastBeat = sim.tick;
    }
    send(stateMsg());
  }

  function takeOver() {
    if (hostRun || !sim.moving) return;
    resolveGuestRun();
  }

  /** The table the host was free-running is empty: the guest may roll on. */
  function endHostRun() {
    hostRun = false;
    stallSince = 0;
    send(stateMsg());
  }

  // -------------------------------------------------------------------------
  // Messages

  function onMessage(msg) {
    if (!msg || typeof msg.t !== 'string') return;
    if (mode === 'host') hostMessage(msg);
    else if (mode === 'guest') guestMessage(msg);
  }

  const validRoll = (m) => finite(m.k, m.x, m.y, m.vx, m.vy) && m.k >= 0;
  const current = (m) => m.e === epoch && m.g === gen;

  function hostMessage(msg) {
    switch (msg.t) {
      case 'sync':
        // A guest that asks while it is the roller has lost track of its own run.
        if (match.turn === 1 && phase === 'roll' && !hostRun) resolveGuestRun();
        sync();
        break;
      case 'roll':
        // An old match or an old generation: refuse, and put the guest right.
        if (!current(msg) || !validRoll(msg)) {
          send(stateMsg());
          break;
        }
        if (match.turn !== 1 || (phase !== 'roll' && phase !== 'spin') || hostRun || match.stage === 'over') {
          send(stateMsg());
          break;
        }
        // (The host's `played` may be ahead of the guest's while it replays a ball that came back,
        // so the number of balls is not checked here: the roller's own device counts them.)
        if (!receiveRoll(msg)) resolveGuestRun();
        break;
      case 'beat':
        if (current(msg) && finite(msg.k) && !isDriver() && msg.k > safe) safe = msg.k;
        break;
      case 'prep':
        receivePrep(msg);
        break;
      case 'sun':
        if (match.turn !== ownSeat) sunHeld = msg.on ? { e: msg.e, i: msg.i } : null;
        break;
      case 'look':
        setLook(msg.look); // always answered, so a guest that asked for what already is hears so
        break;
      case 'again':
        // A second press, or one that crossed the host's own restart, is stale.
        if (msg.e === epoch) again();
        break;
      default:
    }
  }

  function guestMessage(msg) {
    switch (msg.t) {
      case 'look':
        takeLook(msg.look);
        break;
      case 'cfg':
        if (msg.look !== undefined) takeLook(msg.look); // the scene need not wait for an empty table
        cfgHeld.push(msg);
        applyHeldCfg(false);
        break;
      case 'state':
        receiveState(msg);
        break;
      case 'roll':
      case 'beat':
        if (!current(msg)) {
          if (msg.e > epoch || msg.g > gen) askForSync(clock()); // we missed a state
          break;
        }
        if (!finite(msg.k) || (!pendingState && isDriver())) break;
        if (msg.t === 'beat') {
          if (msg.k > safe) safe = msg.k;
        } else if (!validRoll(msg) || !receiveRoll(msg)) {
          askForSync(clock());
        }
        break;
      case 'prep':
        receivePrep(msg);
        break;
      case 'sun':
        if (match.turn !== ownSeat) sunHeld = msg.on ? { e: msg.e, i: msg.i } : null;
        break;
      case 'calib':
        calibOn = !!msg.on;
        emit('calib', { on: calibOn });
        break;
      default:
    }
  }

  /**
   * Guest: a `state` from the host. It is taken at once, unless this device's
   * own balls are still moving and the state's table is empty: then it waits
   * for them to stop (at most STATE_WAIT_MS), so nothing visibly snaps.
   */
  function receiveState(msg) {
    if (typeof msg.epoch === 'number' && msg.epoch < epoch) return;
    if (sim.moving && !(msg.sim && msg.sim.balls && msg.sim.balls.length)) {
      pendingState = { msg, at: pendingState ? pendingState.at : clock(), cut: rollSeq };
      return;
    }
    adopt(msg, rollSeq);
  }

  /** Guest: take the host's full state (join, rejoin, a run changed, a new match). */
  function adopt(msg, cut) {
    const now = clock();
    const was = { phase, epoch };
    pendingState = null;
    applyHeldCfg(true);
    // This device's own roller knows best how far it has got with the coin and the lever.
    const mine = { epoch, inning: match.inning, prep: { coin: match.prep.coin, racked: match.prep.racked } };
    sim.setState(msg.sim);
    match.setState(msg.match);
    if (msg.look !== undefined) takeLook(msg.look);
    nth.clear();
    for (const [id, n] of msg.nth || []) nth.set(id, n);
    freed = Array.isArray(msg.freed) ? [...msg.freed] : [];
    if (msg.epoch === mine.epoch && match.inning === mine.inning && match.turn === ownSeat && match.mergePrep(mine.prep)) sendPrep();
    epoch = msg.epoch;
    gen = typeof msg.gen === 'number' ? msg.gen : 0;
    phase = msg.phase;
    facing = msg.facing;
    waiting = !!msg.wait;
    // Rolls that were already here when the state was sent are in it; later ones are not.
    queue = queue.filter((q) => q.n > cut && q.k >= sim.tick);
    safe = queue.reduce((s, q) => Math.max(s, q.k), sim.tick);
    acc = 0;
    primed = false;
    primedSince = 0;
    stallSince = 0;
    lastBeat = sim.tick;
    const calibWas = calibOn;
    calibOn = !!msg.calib;
    if (calibOn !== calibWas) emit('calib', { on: calibOn });
    emit('cancelInput');
    if (phase === 'spin') {
      const s = msg.spin;
      const from = s ? s.from : angleFor(facing);
      // A host that sets its spin off after a delay sends a negative `elapsed`; the message has
      // taken about that long to arrive, so the guest starts now, as the host starts.
      const elapsed = s ? Math.max(0, s.elapsed) : 0;
      spin = { from, to: s ? s.to : from + Math.PI, startMs: now - elapsed, durMs: s ? s.dur : SPIN_MS };
      lane.startSpin(spin.from, spin.to, spin.startMs, spin.durMs);
    } else {
      spin = null;
      lane.setAngle(angleFor(facing));
    }
    admit();
    announce(was, now);
  }

  /** Guest: the events the host raised itself, from what the state says changed. */
  function announce(was, now) {
    if (epoch !== was.epoch) emit('restart');
    if (phase === 'hold' && was.phase !== 'hold') {
      emit('inning', { seat: match.turn, score: match.game.score, total: match.scores[match.turn] });
    } else if (phase === 'over' && was.phase !== 'over') {
      emit('over', { winner: match.winner, scores: [match.scores[0], match.scores[1]] });
    } else if (phase === 'spin' && was.phase !== 'spin') {
      if (match.stage === 'tie' && match.turn === match.first && match.game.played === 0) emit('tie');
      emit('spin', { durMs: spin.durMs, delayMs: Math.max(0, spin.startMs - now) });
    } else if (phase === 'roll' && (was.phase !== 'roll' || epoch !== was.epoch)) {
      emit('turn', { seat: match.turn });
    }
  }

  function guestTick(now) {
    if (cfgHeld.length) applyHeldCfg(false);
    if (pendingState && (!sim.moving || now - pendingState.at >= STATE_WAIT_MS)) {
      adopt(pendingState.msg, pendingState.cut);
    }
  }

  // -------------------------------------------------------------------------
  // Turn flow (authority)

  /** Host: the half round trip, so both tables start turning together. */
  function spinDelay() {
    if (mode !== 'host' || typeof o.rtt !== 'function') return 0;
    const rtt = o.rtt();
    return rtt == null ? 0 : clamp(rtt / 2, 0, SPIN_DELAY_MAX_MS);
  }

  function beginSpin(startMs) {
    const from = angleFor(facing);
    spin = { from, to: from + Math.PI, startMs, durMs: SPIN_MS };
    lane.startSpin(from, spin.to, startMs, SPIN_MS);
    emit('spin', { durMs: SPIN_MS, delayMs: Math.max(0, startMs - clock()) });
  }

  /** The run's last ball has gone: hold the score for a beat. */
  function startHold(now) {
    phase = 'hold';
    holdUntil = now + HOLD_MS;
    emit('inning', { seat: match.turn, score: match.game.score, total: match.scores[match.turn] });
    send(stateMsg());
  }

  /** The hold is over: the other seat's run, a tie-break, or the end. */
  function endHold(now) {
    const r = match.endInning();
    forgetNumbers();
    if (r.over) {
      phase = 'over';
      send(stateMsg());
      emit('over', { winner: match.winner, scores: [match.scores[0], match.scores[1]] });
      return;
    }
    if (r.tie) emit('tie');
    if (facing === r.next) {
      phase = 'roll';
      send(stateMsg());
      emit('turn', { seat: r.next });
    } else {
      phase = 'spin';
      beginSpin(now + spinDelay());
      send(stateMsg());
    }
  }

  function authorityTick(now) {
    // Not under moving balls, and not while the table turns.
    if (wantCfg && !sim.moving && !spin && !hostRun && !queue.length) {
      const w = wantCfg;
      wantCfg = null;
      // While the guest is the roller one of its rolls may be in the link, made on the old lane. A new
      // generation refuses it, and the state that follows hands that ball back.
      const guestRolling = mode === 'host' && match.turn === 1 && phase === 'roll' && !match.inningDone;
      if (guestRolling) gen += 1;
      applyCfg(w.cfg, w.tuning);
      send(cfgMsg());
      if (guestRolling) send(stateMsg());
    }
    if (phase === 'roll' && match.inningDone && !sim.moving && !queue.length && !hostRun) startHold(now);
    else if (phase === 'hold' && now >= holdUntil) endHold(now);
  }

  /**
   * A new match on the same table. Either device may ask; the authority does it.
   * The seat that rolled second goes first.
   */
  function again() {
    if (!authority) {
      send({ t: 'again', e: epoch });
      return;
    }
    const now = clock();
    epoch += 1;
    gen = 0;
    hostRun = false;
    queue = [];
    sim.clear();
    acc = 0;
    spin = null;
    holdUntil = 0;
    emit('cancelInput');
    forgetNumbers();
    match.reset({ firstSeat: solo ? 0 : 1 - match.first });
    if (facing !== match.turn) {
      phase = 'spin';
      beginSpin(now + spinDelay());
    } else {
      phase = 'roll';
      lane.setAngle(angleFor(facing));
    }
    safe = sim.tick;
    lastBeat = sim.tick;
    send(stateMsg());
    emit('restart');
    if (phase === 'roll') emit('turn', { seat: match.turn });
  }

  // -------------------------------------------------------------------------
  // Loop

  function tick(now) {
    // After a long gap (a suspended tab) the driver's news is still waiting to be read: the quiet
    // timers start again rather than count the gap as silence.
    if (now - lastTick > GAP_RESET_MS) {
      stallSince = 0;
      primedSince = 0;
    }
    let dt = (now - lastTick) / 1000;
    lastTick = now;
    if (!(dt > 0)) dt = 0;
    if (dt > MAX_CATCHUP_S) dt = MAX_CATCHUP_S;

    if (isDriver()) driverRun(dt);
    else followerRun(dt, now);

    if (authority) authorityTick(now);
    else guestTick(now);

    if (spin) {
      const going = lane.tickSpin(now);
      if (!going && now >= spin.startMs + spin.durMs) {
        spin = null;
        facing = match.turn;
        phase = 'roll';
        lane.setAngle(angleFor(facing));
        emit('turn', { seat: match.turn });
      }
    }
  }

  return {
    mode,
    sim,
    match,
    lane,
    get cfg() {
      return cfg;
    },
    get tuning() {
      return tuning;
    },
    get epoch() {
      return epoch;
    },
    get gen() {
      return gen;
    },
    get phase() {
      return phase;
    },
    get facing() {
      return facing;
    },
    get spinning() {
      return spin !== null;
    },
    get calibOn() {
      return calibOn;
    },
    get lastTick() {
      return lastTick;
    },
    get waiting() {
      return waiting;
    },
    /** The scene: 0 Classic, 1 Cosmic. */
    get look() {
      return look;
    },
    setLook,
    get sunUp() {
      return sunUp();
    },
    holdSun,
    get nextNth() {
      return nextNth();
    },
    /** The number of a ball in the sim, 1 to 9 (0: not known). */
    nthOf: (id) => nth.get(id) || 0,
    /** The numbers of the balls still to be rolled, in order. */
    order() {
      const out = [...freed];
      for (let n = match.game.played + freed.length + 1; n <= match.game.balls; n++) out.push(n);
      return out;
    },
    /** True while this device is the one stepping the run (the roller's, or the host after a takeover). */
    get driving() {
      return isDriver();
    },
    /** The tick the follower may step up to. */
    get safe() {
      return safe;
    },
    localSeat,
    canRoll,
    canPrep,
    coin,
    rack,
    roll,
    tick,
    again,
    onMessage,
    sync,
    stateMsg,
    /** Guest: take a `state` message kept from before the table existed. */
    applyState(msg) {
      adopt(msg, rollSeq);
    },
    /** Guest: ask the host for everything (after a reconnect or coming back to the tab). */
    resync() {
      // Not in the middle of this device's own live run: the host is following it, and asking would
      // make the host take the run over and rewind it.
      if (mode === 'guest' && !(isDriver() && sim.moving && !pendingState)) send({ t: 'sync' });
    },
    /** The other device joined or came back (`ev` 'left' when it went). */
    onPeer(ev) {
      if (ev === 'left') {
        peerAway = true;
        return;
      }
      peerAway = false;
      if (mode === 'host') sync();
      else if (mode === 'guest') send({ t: 'sync' });
    },
    /** Authority: new world or tuning, applied (and sent) once nothing is moving. */
    requestCfg(newCfg, newTuning) {
      if (authority) wantCfg = { cfg: newCfg, tuning: newTuning };
    },
    /** This screen changed size. */
    setView(w, h) {
      vw = w;
      vh = h;
      lane.setView(mode, vw, vh);
    },
    /** Host: show or hide the seam target on both screens. While it shows nobody can roll. */
    setCalib(on) {
      if (mode !== 'host') return;
      calibOn = !!on;
      if (calibOn) emit('cancelInput');
      send({ t: 'calib', on: calibOn ? 1 : 0 });
    },
  };
}
