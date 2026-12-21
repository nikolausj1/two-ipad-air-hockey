// Cornhole table: one device's copy of the game. Turn flow, the host / guest messages, the round's
// count and the spin, with no DOM, so tools/recroom-cornhole-duo-test.mjs can run two of them
// against each other under plain node.
//
// Like bowling, there is one bag in the air at a time, so nothing is stamped or queued: each device
// runs its own copy of a throw from the same resting bags (the shot goes across the link in a
// `throw` message) and the host's count is final. The host (or the only iPad) waits for the sim's
// `rest`, then `restMs`, scores, and says so in a `state`; a guest adopts that whole. Both devices
// start and end the table's turn and the round's count from their own clocks, so a picture never
// waits on the link. See docs/rec-room/CONTRACT-cornhole.md section 8 and
// docs/rec-room/CONTRACT-bowling.md section 7 (which this follows).
//
//   const table = createCornholeTable({ mode, cfg, tuning, view, players, botSeat, turns, wind, send, ... });
//   table.tick(now)               every frame (and from a timer while hidden)
//   table.throwBag(shot, seat)    a shot from `launch()` made on this device
//   table.foul(seat)              a bag carried over the foul line
//   table.onMessage(msg)          a game message from the other device
//
// What this file adds to the contract (the runner codes against it):
//   * the `state` message carries `simTick` and `simN` always, and `sim` only when the sim can have
//     changed since the last `state` that carried it (a lean state leaves the guest's own sim);
//     `table.stateMsg()` itself is always whole;
//   * `table.cam` and `table.zone` are getters (a cfg change rebuilds them);
//   * a table that does not turn (`still`) keeps a 400 ms beat in phase 'spin' when the bag passes
//     to the other seat, with no `spin` event and no angle change (CONTRACT.md section 29).

import { createLane } from '../../lane.js';
import { createSim, DT } from './sim.js';
import { keepOutFor } from './keepout.js';
import { createMatch } from './rules.js';
import { sanitizeTuning, BAG_STYLES, LOOKS, LOOK_PLACE, COSMIC_LOOK, startLook } from './tuning.js';
import { makeCamera, handZone } from './camera.js';

const MAX_CATCHUP_S = 3; // longest stretch of sim time made up in one tick (the tab was hidden)
const STATE_HOLD_MS = 1500; // guest: longest a `state` waits for its own bags to rest
const SYNC_AFTER_MS = 1500; // guest: no `state` this long after it is due: ask
const SYNC_EVERY_MS = 1000; // ...and again this often
const SPIN_DELAY_MAX_MS = 150;
const STILL_BEAT_MS = 400; // a table that does not turn: the pause between one thrower and the next
const MIN_WIND = 0.3; // a breeze is never weaker than this share of the strongest

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const defaultNow = () => performance.now();
const finite = (...ns) => ns.every((n) => typeof n === 'number' && Number.isFinite(n));

const SHOT_KEYS = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'wx', 'wy', 'wz', 'c', 's', 'spin'];

/** A shot a message or the runner may hand us: finite where it must be, and not absurd. */
function validShot(s) {
  if (!s || typeof s !== 'object' || !finite(s.x, s.y, s.vx, s.vy, s.vz)) return false;
  for (const k of SHOT_KEYS) if (s[k] !== undefined && !finite(s[k])) return false;
  if (Math.abs(s.x) > 5 || s.y < -5 || s.y > 5) return false;
  if (s.z !== undefined && (s.z < 0 || s.z > 3)) return false;
  return s.vx * s.vx + s.vy * s.vy + s.vz * s.vz <= 40 * 40;
}

/** The shot as it goes across the link: the known numbers only (the owner is the seat). */
function cleanShot(s) {
  const o = {};
  for (const k of SHOT_KEYS) if (finite(s[k])) o[k] = s[k];
  return o;
}

/**
 * @param {object} o
 * @param {'solo'|'host'|'guest'} o.mode
 * @param {{W:number,H:number,G:number}} o.cfg the picture (a guest passes the host's)
 * @param {object} [o.tuning]
 * @param {{w:number,h:number}} [o.view] this screen, CSS px
 * @param {number} [o.players] 1 or 2 (two iPads: always 2)
 * @param {number|null} [o.botSeat] the computer's seat (the runner plays it; the table picks its bags)
 * @param {boolean} [o.turns] the table turns to face each thrower (two iPads, pass and play)
 * @param {boolean} [o.wind] the breeze option
 * @param {number} [o.look] the scene (tuning.js LOOKS): one for both iPads, the host's choice; carried in `cfg` and in a `look` message
 * @param {string} [o.place] the old way to say it (yard 0, beach 1, arcade 2), used when `look` is missing
 * @param {(msg: object) => boolean} [o.send] to the other device
 * @param {() => number|null} [o.rtt] round trip to the other device, ms
 * @param {() => boolean} [o.peerPresent]
 * @param {() => number} [o.random]
 * @param {() => number} [o.now] the clock `tick` is driven by
 * @param {(type: string, data?: object) => void} [o.on] events, see CONTRACT-cornhole section 8
 */
export function createCornholeTable(o) {
  const mode = o.mode === 'host' || o.mode === 'guest' ? o.mode : 'solo';
  const solo = mode === 'solo';
  const authority = mode !== 'guest';
  const ownSeat = mode === 'guest' ? 1 : 0;
  const players = solo && o.players !== 2 ? 1 : 2;
  const botSeat = solo && players === 2 && o.botSeat === 1 ? 1 : null;
  const turns = players === 2 && botSeat === null && (o.turns === undefined ? !solo : !!o.turns);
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

  let cfg = { W: o.cfg.W, H: o.cfg.H, G: o.cfg.G };
  let tuning = sanitizeTuning(o.tuning);
  let vw = o.view ? o.view.w : cfg.W;
  let vh = o.view ? o.view.h : cfg.H;

  const lane = createLane(cfg);
  lane.setView(mode, vw, vh);
  const camKind = () => (solo ? 'solo' : 'duo');
  let cam = makeCamera(cfg, tuning, camKind());
  let zone = handZone(cam);
  const sim = createSim(tuning);
  const match = createMatch({ players, firstSeat: 0, wind: !!o.wind });
  /** The table angle when `seat` throws: seat 1 faces from the other end. Never turns without `turns`. */
  const angleFor = (seat) => (turns && seat === 1 ? Math.PI : 0);

  let phase = 'choose'; // 'choose' | 'throw' | 'fly' | 'spin' | 'count' | 'over'
  let facing = turns ? match.turn : 0; // the seat the table faces
  lane.setAngle(angleFor(facing));
  let epoch = 0; // counts matches on this table
  let matchFirst = 0; // authority: the seat that threw first in this match (a rematch swaps it)
  let ready = [false, players === 1 || botSeat === 1]; // who has said ready (a seat nobody plays, or the computer, is ready)
  let last = null; // the last round's summary
  let lastRound = 0; // the round `round` has been raised for on this device
  let clearedTo = 1; // the round the bags have been cleared for (a clear raises `cleared` once)
  let spin = null; // { from, to, startMs, durMs, delay, still } while the table is turning (or the still beat)
  let countStart = 0; // when the round's count began (this device's clock)
  let restAt = null; // authority: when the bags having come to rest is acted on
  let throwSeat = 0; // the seat whose bag is (or was last) in the air
  let calibOn = false;
  let wantCfg = null; // authority: { cfg, tuning } asked for; applied when idle
  let cfgHeld = []; // guest: `cfg` messages waiting for an idle table
  let pendingState = null; // guest: { msg, at, rx } a `state` waiting for the local bags to rest
  let queuedThrow = null; // a `throw` that came while the table was still turning: run at its end
  let peerAway = false;
  let runN = -1; // match.thrown after the throw in flight on this device
  let acc = 0; // sim time owed, seconds
  let waitFrom = 0; // guest: since when it has been waiting for a `state`
  let lastSyncAt = -1e9;
  let ownStyle = null; // guest: the style its player chose, kept until the host has it
  let ownReady = false; // guest: it said ready and the host may not know yet
  let simGen = 0; // bumped whenever the sim changes other than by stepping (clear, new tuning)
  let sentKey = null; // authority: the sim's key as of the last `state` that carried it
  let lastTick = clock();

  const localSeat = () => ownSeat;
  const defaultSeat = () => (solo ? match.turn : ownSeat);
  const simKey = () => `${sim.tick}:${simGen}:${sim.bags.length}`;

  /** The breeze for a round: 0 when off, else a random push of 30 to 100 percent of the strongest. */
  function rollWind() {
    let w = 0;
    if (match.windOn) {
      const mag = (tuning.windMax || 0) * (MIN_WIND + (1 - MIN_WIND) * random());
      w = random() < 0.5 ? -mag : mag;
    }
    match.wind = w;
    sim.setWind(w);
  }
  rollWind();

  // -------------------------------------------------------------------------
  // Geometry and tuning

  const sameCfg = (c, t) =>
    c.W === cfg.W && c.H === cfg.H && c.G === cfg.G && JSON.stringify(sanitizeTuning(t)) === JSON.stringify(tuning);

  /** Take a new picture and tuning. The sim must have nothing moving. */
  function applyCfg(newCfg, newTuning) {
    cfg = { W: newCfg.W, H: newCfg.H, G: newCfg.G };
    tuning = sanitizeTuning(newTuning);
    lane.setConfig(cfg);
    lane.setView(mode, vw, vh);
    cam = makeCamera(cfg, tuning, camKind());
    zone = handZone(cam);
    sim.setTuning(tuning);
    simGen++;
    emit('cfg');
  }

  // The scene (LOOKS): one for both iPads. The host decides; a guest asks with a `look` message, the
  // host applies it and sends `look` back (and every `cfg` carries it, for a guest that joins late).
  // It is not part of the game's state: nothing restarts or moves when it changes.
  let look = startLook(o, null);
  const validLook = (v) => Number.isInteger(v) && v >= 0 && v < LOOKS.length;
  // The breeze follows the scene (on outdoors, off in Cosmic). The authority's word: a guest reads it from the state.
  // A round in play keeps its wind; the next round rolls by the new setting.
  function windFollowsLook() {
    if (authority) match.windOn = look !== COSMIC_LOOK;
  }
  function adoptLook(v) {
    if (!validLook(v) || v === look) return false;
    look = v;
    windFollowsLook();
    emit('look', { look });
    return true;
  }
  // `place` stays in the message for an older peer that reads it
  // `style` is the view (CONTRACT-scenes 7.1: the shell builds a guest's runner from it); the tuning carries it too.
  const cfgMsg = () => ({ t: 'cfg', game: 'cornhole', W: cfg.W, H: cfg.H, G: cfg.G, tuning, wind: !!match.windOn, look, place: LOOK_PLACE[look], style: tuning.view });

  /**
   * The table as the host sees it now. `full` carries the sim; otherwise it does only when the sim
   * can have changed since a state that carried it (a guest compares `simTick` and `simN` and asks
   * when its own sim is not the one the host means).
   */
  function buildState(full) {
    const now = clock();
    const msg = {
      t: 'state',
      epoch,
      phase,
      facing,
      match: match.getState(),
      simTick: sim.tick,
      simN: sim.bags.length,
      last: last ? { ...last } : null,
      count: phase === 'count' ? { elapsed: now - countStart } : null,
      // `elapsed` is measured from the host's planned start without its half-round-trip delay, so a
      // guest that sets it off at `rx - elapsed` starts when the host does (negative: not yet).
      spin: spin
        ? { from: spin.from, to: spin.to, elapsed: now - spin.startMs + spin.delay, dur: spin.durMs, still: spin.still ? 1 : 0 }
        : null,
      calib: calibOn ? 1 : 0,
      ready: [ready[0], ready[1]],
    };
    if (full || sentKey !== simKey()) msg.sim = sim.getState();
    return msg;
  }

  /** Authority: tell the guest what changed. */
  function sendState() {
    if (solo) return;
    const msg = buildState(false);
    if (send(msg) && msg.sim) sentKey = simKey();
  }

  /** The whole state, with the sim (for a guest that has just come, or asked). */
  const stateMsg = () => buildState(true);

  /** Host: bring the guest fully up to date. */
  function sync() {
    if (mode !== 'host') return;
    send(cfgMsg());
    const msg = buildState(true);
    if (send(msg)) sentKey = simKey();
  }

  // -------------------------------------------------------------------------
  // Choosing bags

  const firstFree = (avoid) => {
    for (let i = 0; i < BAG_STYLES.length; i++) if (i !== avoid) return i;
    return 0;
  };

  /** The computer's seat takes the first style the person has not got, and is ready. */
  function botPick() {
    if (botSeat === null) return;
    const j = firstFree(match.styles[0]);
    if (match.styles[1] !== j) {
      match.styles[1] = j;
      emit('style', { seat: 1, i: j });
    }
    if (!ready[1]) {
      ready[1] = true;
      emit('ready', { seat: 1 });
    }
  }

  /** Authority: everyone is ready: the match begins. */
  function checkChoose() {
    if (phase !== 'choose' || !ready[0] || !ready[1]) return;
    phase = 'throw';
    sendState();
    emit('turn', { seat: match.turn });
  }

  /**
   * Choose a bag style (an index into BAG_STYLES) for `seat`, in 'choose', before it is ready. The
   * other seat's style is refused. Solo: either seat (the computer's follows); two iPads: this
   * device's own seat.
   */
  function setStyle(i, seat = chooseSeat()) {
    if (phase !== 'choose' || !Number.isInteger(i) || (seat !== 0 && seat !== 1)) return false;
    if (!solo && seat !== ownSeat) return false;
    if (seat === 1 && players === 1) return false;
    if (seat === botSeat || ready[seat]) return false;
    if (i < 0 || i >= BAG_STYLES.length) return false;
    // The computer has no wishes: it steps aside for a style the person wants.
    if (botSeat !== null && match.styles[1] === i) match.styles[1] = firstFree(i);
    const before = match.styles[seat];
    if (!match.setStyle(seat, i)) return false;
    if (match.styles[seat] !== before) emit('style', { seat, i });
    botPick();
    if (authority) sendState();
    else {
      ownStyle = i;
      send({ t: 'style', e: epoch, seat, i });
    }
    return true;
  }

  /** The seat a call without one means: solo, the first seat still choosing; two iPads, this one. */
  function chooseSeat() {
    if (!solo) return ownSeat;
    return !ready[0] ? 0 : !ready[1] ? 1 : match.turn;
  }

  /** `seat` is happy with its bags. When every seat is, the match begins. */
  function setReady(seat = chooseSeat()) {
    if (phase !== 'choose' || (seat !== 0 && seat !== 1)) return false;
    if (!solo && seat !== ownSeat) return false;
    if (seat === 1 && players === 1) return false;
    if (ready[seat]) return true;
    ready[seat] = true;
    emit('ready', { seat });
    botPick();
    if (authority) {
      sendState();
      checkChoose();
    } else {
      ownReady = true;
      send({ t: 'ready', e: epoch, seat });
    }
    return true;
  }

  // -------------------------------------------------------------------------
  // A throw

  /** May this device throw (or foul) for `seat` now? */
  function canThrow(seat = defaultSeat()) {
    if (phase !== 'throw' || calibOn || match.over) return false;
    if (seat !== 0 && seat !== 1) return false;
    if (!match.canThrow(seat)) return false;
    if (solo) return true; // the runner keeps a finger off the computer's turn
    if (seat !== ownSeat || pendingState) return false;
    if (mode === 'guest' && !peerHere()) return false;
    return true;
  }

  /** The bag goes into this device's sim and the count moves on. Null when the sim will not take it. */
  function startThrow(shot, seat, local, koLook = look) {
    if (!validShot(shot) || !match.onThrow(seat)) return null;
    // Far: the scene's things the bag stops against (keepout.js), from the thrower's scene so both
    // iPads use the same boxes even if the scene changes while the message is on its way.
    sim.setKeepOut(keepOutFor(validLook(koLook) ? koLook : look, sim.geo));
    const bag = sim.throwBag({ ...cleanShot(shot), owner: seat });
    throwSeat = seat;
    runN = match.thrown;
    restAt = null;
    phase = 'fly';
    acc = 0;
    waitFrom = 0;
    emit('throw', { seat, local, shot: cleanShot(shot) });
    return bag;
  }

  /**
   * A shot from this device (made by `launch()`). The bag is in this device's sim before this
   * returns; the other device is told, and the host's count is final.
   */
  function throwBag(shot, seat = defaultSeat()) {
    if (!validShot(shot)) return null;
    if (!canThrow(seat)) {
      // Only the missing host is worth a word: the rest is the player's own business.
      if (mode === 'guest' && !peerHere() && phase === 'throw' && match.turn === ownSeat && seat === ownSeat) {
        emit('notice', { text: 'Not connected to the other iPad yet.' });
      }
      return null;
    }
    const n = match.thrown;
    const bag = startThrow(shot, seat, true);
    if (!bag) return null;
    send({ t: 'throw', e: epoch, n, shot: cleanShot(shot), look });
    return bag;
  }

  /** A foul uses the seat's turn: no bag enters the sim. */
  function runFoul(seat, local) {
    if (!match.onThrow(seat, { foul: true })) return false;
    throwSeat = seat;
    runN = match.thrown;
    restAt = null;
    phase = 'fly';
    acc = 0;
    waitFrom = 0;
    emit('foul', { seat, local });
    return true;
  }

  /** A bag carried over the foul line: no bag flies, the turn is used, the flow goes on as after a rest. */
  function foul(seat = defaultSeat()) {
    if (!canThrow(seat)) return false;
    const n = match.thrown;
    if (!runFoul(seat, true)) return false;
    if (authority) restAt = clock() + tuning.restMs;
    send({ t: 'foul', e: epoch, n });
    return true;
  }

  /** Step the sim in real time while a bag moves, and pass its events on. */
  function flyTick(now, dt) {
    if (sim.moving) {
      acc += dt;
      while (acc >= DT && sim.moving) {
        acc -= DT;
        const evs = sim.step();
        for (let i = 0; i < evs.length; i++) emit(evs[i].type, { ...evs[i], seat: throwSeat });
      }
    }
    if (!sim.moving) {
      acc = 0;
      if (authority) {
        if (restAt === null) restAt = now + tuning.restMs;
      } else if (!waitFrom) {
        waitFrom = now;
      }
    }
  }

  /** Authority: the bag has been at rest for `restMs` (or the foul's beat is over). Score or go on. */
  function afterRest(now) {
    restAt = null;
    const seat = throwSeat;
    const { roundDone } = match.onRest();
    if (roundDone) {
      const summary = match.endRound(sim.results());
      last = { ...summary };
      lastRound = summary.round;
      phase = 'count';
      countStart = now;
      sendState();
      emit('round', { summary });
      return;
    }
    advanceToThrow(now, seat);
  }

  /**
   * Authority: from a settled table to the next throw: the table turns first if it must face
   * another seat; a table that does not turn keeps a short beat when the bag passes to the other
   * seat.
   */
  function advanceToThrow(now, prevSeat) {
    if (turns && facing !== match.turn) {
      phase = 'spin';
      const d = spinDelay();
      beginSpin(now + d, d);
    } else if (!turns && players === 2 && match.turn !== prevSeat) {
      phase = 'spin';
      beginBeat(now);
    } else {
      phase = 'throw';
    }
    sendState();
    if (phase === 'throw') emit('turn', { seat: match.turn });
  }

  /** The count is over: the match ends, or the bags are cleared and the next round begins. */
  function endCount(now) {
    if (match.over) {
      phase = 'over';
      sendState();
      emit('over', { winner: match.winner, scores: [match.scores[0], match.scores[1]] });
      return;
    }
    const seat = throwSeat;
    sim.clear();
    simGen++;
    match.nextRound();
    rollWind();
    clearedTo = match.round;
    emit('cleared');
    advanceToThrow(now, seat);
  }

  // -------------------------------------------------------------------------
  // The spin

  /** Host: the half round trip, so both tables start turning together. */
  function spinDelay() {
    if (mode !== 'host' || typeof o.rtt !== 'function') return 0;
    const rtt = o.rtt();
    return rtt == null ? 0 : clamp(rtt / 2, 0, SPIN_DELAY_MAX_MS);
  }

  function beginSpin(startMs, delay = 0) {
    const from = angleFor(facing);
    spin = { from, to: from + Math.PI, startMs, durMs: tuning.spinMs, delay, still: false };
    lane.startSpin(from, spin.to, startMs, spin.durMs);
    emit('spin', { durMs: spin.durMs, delayMs: Math.max(0, startMs - clock()) });
  }

  /** A table that does not turn waits this long between throwers, with no event. */
  function beginBeat(startMs) {
    spin = { from: 0, to: 0, startMs, durMs: STILL_BEAT_MS, delay: 0, still: true };
    lane.startSpin(0, 0, startMs, STILL_BEAT_MS);
  }

  function spinTick(now) {
    if (!spin) return;
    const going = lane.tickSpin(now);
    if (!going && now >= spin.startMs + spin.durMs) {
      spin = null;
      facing = turns ? match.turn : 0;
      lane.setAngle(angleFor(facing));
      if (phase === 'spin') {
        phase = 'throw';
        emit('turn', { seat: match.turn });
      }
    }
  }

  // -------------------------------------------------------------------------
  // A new match

  /** Either device may ask; the authority does it. The seat that threw second goes first. Styles and readiness stay. */
  function again() {
    if (!authority) {
      send({ t: 'again', e: epoch });
      return;
    }
    if (phase === 'choose') return;
    const now = clock();
    epoch += 1;
    sim.clear();
    simGen++;
    acc = 0;
    spin = null;
    restAt = null;
    queuedThrow = null;
    last = null;
    lastRound = 0;
    clearedTo = 1;
    countStart = 0;
    emit('cancelInput');
    matchFirst = players === 2 ? 1 - matchFirst : 0;
    match.reset({ firstSeat: matchFirst });
    rollWind();
    emit('restart');
    // A restart can land in the middle of a table turn: the picture must not stay where the
    // cancelled turn left it when the new first thrower is the seat already faced.
    if (!turns || facing === match.turn) lane.setAngle(angleFor(facing));
    advanceToThrow(now, match.turn); // a new match needs no beat
  }

  // -------------------------------------------------------------------------
  // Messages

  function onMessage(msg) {
    if (!msg || typeof msg.t !== 'string') return;
    if (mode === 'host') hostMessage(msg);
    else if (mode === 'guest') guestMessage(msg);
  }

  /** Host: a guest's bag (or foul), taken only in its own turn, in this match, at this count. */
  function hostThrow(msg, isFoul) {
    const right =
      msg.e === epoch && msg.n === match.thrown && match.turn === 1 && !match.over && !calibOn &&
      (isFoul || validShot(msg.shot));
    if (right && phase === 'spin') {
      // The guest's table finished turning a moment before the host's: wait for it.
      queuedThrow = { msg, foul: isFoul };
      return;
    }
    if (!right || phase !== 'throw' || !match.canThrow(1)) {
      sendState();
      return;
    }
    if (isFoul) {
      runFoul(1, false);
      restAt = clock() + tuning.restMs;
    } else {
      startThrow(msg.shot, 1, false, msg.look);
    }
  }

  function hostMessage(msg) {
    switch (msg.t) {
      case 'sync':
        sync();
        break;
      case 'throw':
        hostThrow(msg, false);
        break;
      case 'foul':
        hostThrow(msg, true);
        break;
      case 'style':
        // The guest asks for a view (CONTRACT-scenes 7.1: `{ t: 'style', style }`, no seat): the
        // runner applies it as the host's own choice, which tells both tables.
        if (msg.seat === undefined && msg.style !== undefined) {
          if (msg.style === 0 || msg.style === 1) emit('view', { view: msg.style, asked: true });
          break;
        }
        if (msg.e === epoch && phase === 'choose' && msg.seat === 1 && players === 2 && !ready[1] && Number.isInteger(msg.i)) {
          const before = match.styles[1];
          if (match.setStyle(1, msg.i) && match.styles[1] !== before) emit('style', { seat: 1, i: match.styles[1] });
        }
        sendState(); // the answer puts the guest right when it was refused
        break;
      case 'ready':
        if (msg.e === epoch && phase === 'choose' && msg.seat === 1 && players === 2 && !ready[1]) {
          ready[1] = true;
          emit('ready', { seat: 1 });
          sendState();
          checkChoose();
        } else {
          sendState();
        }
        break;
      case 'again':
        // A second press, or one that crossed the host's own restart, is stale.
        if (msg.e === epoch) again();
        break;
      case 'look':
        // A guest's choice of scene: taken (if it is one) as the host's own, and told to both tables.
        if (validLook(msg.look)) {
          adoptLook(msg.look);
          send({ t: 'look', look }); // also when it was so already: it puts the asking guest right
        }
        break;
      default:
    }
  }

  function guestMessage(msg) {
    switch (msg.t) {
      case 'cfg':
        if (!sameCfg(msg, msg.tuning)) {
          cfgHeld.push(msg);
          applyHeldCfg(false);
        }
        adoptLook(msg.look); // not held with the picture: a scene change moves nothing
        break;
      case 'look':
        adoptLook(msg.look);
        break;
      case 'state':
        receiveState(msg);
        break;
      case 'throw':
        guestThrow(msg, false);
        break;
      case 'foul':
        guestThrow(msg, true);
        break;
      case 'calib':
        calibOn = !!msg.on;
        emit('calib', { on: calibOn });
        break;
      default:
    }
  }

  /** Guest: the host's bag (or foul). Run the same one, if this copy stands where the host's did. */
  function guestThrow(msg, isFoul) {
    if (msg.e !== epoch || (!isFoul && !validShot(msg.shot))) {
      if (msg.e > epoch) askForSync(clock());
      return;
    }
    if (phase === 'spin' || pendingState || sim.moving) {
      // The host moved on a hair before this table did: run it as soon as this table is ready.
      if (msg.n >= match.thrown) queuedThrow = { msg, foul: isFoul };
      return;
    }
    runRemote(msg, isFoul, clock());
  }

  function runRemote(msg, isFoul, now) {
    if (msg.e === epoch && msg.n === match.thrown && phase === 'throw' && match.turn === 0 && !calibOn && match.canThrow(0)) {
      if (isFoul) runFoul(0, false);
      else startThrow(msg.shot, 0, false, msg.look);
    } else if (msg.n > match.thrown) {
      askForSync(now);
    }
  }

  function askForSync(now) {
    if (now - lastSyncAt < SYNC_EVERY_MS / 2) return;
    lastSyncAt = now;
    send({ t: 'sync' });
  }

  /** Guest: take the host's new geometry or tuning when the table is idle (or at once, before a state). */
  function applyHeldCfg(all) {
    while (cfgHeld.length) {
      if (!all && (sim.moving || (phase !== 'choose' && phase !== 'throw' && phase !== 'over'))) return;
      const m = cfgHeld.shift();
      if (all && cfgHeld.length) continue; // only the newest matters once the state replaces everything
      if (!sameCfg(m, m.tuning)) applyCfg({ W: m.W, H: m.H, G: m.G }, m.tuning);
    }
  }

  /**
   * Guest: a `state` from the host. It is taken at once, except while this device's own sim still
   * moves in this match: that waits for the bags to rest, at most STATE_HOLD_MS, so nothing
   * visibly snaps. The newest held state wins.
   */
  function receiveState(msg) {
    if (!msg || !msg.match) return;
    if (typeof msg.epoch === 'number' && msg.epoch < epoch) return;
    const rx = clock();
    if (sim.moving && msg.epoch === epoch) {
      let m = msg;
      // A lean state means "the sim you were last sent": keep that one if it is what we hold.
      if (!m.sim && pendingState && pendingState.msg.sim) m = { ...msg, sim: pendingState.msg.sim };
      pendingState = { msg: m, at: pendingState ? pendingState.at : rx, rx };
      return;
    }
    adopt(msg, rx);
  }

  /** Guest: take the host's full state (a result, a new match, a join, a refusal). `rx` is when it arrived. */
  function adopt(msg, rx = clock()) {
    const now = clock();
    if (!msg.sim && !(sim.tick === msg.simTick && sim.bags.length === msg.simN)) {
      // A lean state, and this device's sim is not the one it means (a state was lost): ask for it all.
      pendingState = null;
      waitFrom = 0;
      askForSync(now);
      return;
    }
    const was = {
      phase, epoch, turn: match.turn, round: match.round, spin: spin !== null,
      styles: [match.styles[0], match.styles[1]], ready: [ready[0], ready[1]], thrown: match.thrown,
    };
    pendingState = null;
    waitFrom = 0;
    if (sim.moving) sim.clear(); // the hold ran out: the host's state replaces what is still moving
    applyHeldCfg(true);
    if (msg.sim) sim.setState(msg.sim);
    match.setState(msg.match);
    sim.setWind(match.wind);
    if (Array.isArray(msg.ready)) ready = [!!msg.ready[0], players === 1 ? true : !!msg.ready[1]];
    if (msg.epoch !== epoch) {
      lastRound = 0;
      clearedTo = 1;
      queuedThrow = null;
    }
    epoch = msg.epoch;
    phase = msg.phase;
    facing = turns && finite(msg.facing) ? msg.facing : 0;
    last = msg.last ? { ...msg.last } : null;
    runN = match.thrown;
    acc = 0;
    restAt = null;
    throwSeat = sim.bags.length ? sim.bags[sim.bags.length - 1].owner : match.turn;
    const calibWas = calibOn;
    calibOn = !!msg.calib;
    if (calibOn !== calibWas) emit('calib', { on: calibOn });

    // What this player chose here and the host may not have yet is kept (and sent again).
    if (ownStyle !== null) {
      if (phase !== 'choose' || match.styles[ownSeat] === ownStyle) ownStyle = null;
      else if (match.setStyle(ownSeat, ownStyle)) send({ t: 'style', e: epoch, seat: ownSeat, i: ownStyle });
      else ownStyle = null; // the host's seat got there first
    }
    if (ownReady) {
      if (phase !== 'choose' || ready[ownSeat]) ownReady = false;
      else {
        ready[ownSeat] = true;
        send({ t: 'ready', e: epoch, seat: ownSeat });
      }
    }

    if (msg.count && phase === 'count') countStart = rx - Math.max(0, msg.count.elapsed);
    const s = msg.spin;
    if (s && finite(s.from, s.to, s.dur, s.elapsed) && (phase === 'spin' || phase === 'fly' || phase === 'throw')) {
      // `elapsed` already leaves out the host's half-round-trip delay, so the guest starts when
      // the host does. Negative: the table has not started to turn yet.
      spin = { from: s.from, to: s.to, startMs: rx - s.elapsed, durMs: s.dur, delay: 0, still: !!s.still };
      lane.startSpin(spin.from, spin.to, spin.startMs, spin.durMs);
    } else {
      spin = null;
      lane.setAngle(angleFor(facing));
    }
    if (phase === 'spin' && !spin) {
      // A turn the state forgot (it is over on the host): the table just faces the thrower.
      phase = 'throw';
      facing = turns ? match.turn : 0;
      lane.setAngle(angleFor(facing));
    }

    // The events the host raised, from what the state says changed.
    if (epoch !== was.epoch) emit('restart');
    for (let k = 0; k < 2; k++) {
      if (match.styles[k] !== was.styles[k]) emit('style', { seat: k, i: match.styles[k] });
      if (ready[k] && !was.ready[k]) emit('ready', { seat: k });
    }
    if (last && last.round !== lastRound) {
      lastRound = last.round;
      if (phase === 'count' || (phase === 'over' && was.phase !== 'over' && was.phase !== 'choose')) emit('round', { summary: last });
    }
    if (match.round > was.round && clearedTo < match.round) {
      clearedTo = match.round;
      emit('cleared');
    }
    if (spin && !spin.still && !was.spin) emit('spin', { durMs: spin.durMs, delayMs: Math.max(0, spin.startMs - now) });
    if (phase === 'over' && was.phase !== 'over') {
      emit('over', { winner: match.winner, scores: [match.scores[0], match.scores[1]] });
    } else if (phase === 'throw' && (was.phase !== 'throw' || epoch !== was.epoch || match.turn !== was.turn)) {
      emit('turn', { seat: match.turn });
    }
    if (epoch !== was.epoch || (phase === 'choose' && was.phase !== 'choose')) emit('cancelInput');
    else if (was.phase === 'fly' || was.thrown !== match.thrown || match.turn !== was.turn || phase === 'over' || (calibOn && !calibWas)) emit('cancelInput');
    emit('adopt');
  }

  function guestTick(now) {
    if (cfgHeld.length) applyHeldCfg(false);
    if (pendingState && (!sim.moving || now - pendingState.at >= STATE_HOLD_MS)) adopt(pendingState.msg, pendingState.rx);
    // The round's count is over: clear the bags at once, the new round's state follows.
    if (phase === 'count' && !match.over && clearedTo <= match.round && now - countStart >= tuning.countMs && !pendingState) {
      sim.clear();
      clearedTo = match.round + 1;
      emit('cleared');
    }
    // A throw that came while the table was turning, run now.
    if (queuedThrow && phase === 'throw' && !sim.moving && !pendingState) {
      const q = queuedThrow;
      queuedThrow = null;
      runRemote(q.msg, q.foul, now);
    } else if (queuedThrow && queuedThrow.msg.n < match.thrown) {
      queuedThrow = null;
    }
    // At rest (or after a foul), or the count over, with no word from the host: it may have been lost.
    const waiting = !pendingState && ((phase === 'fly' && !sim.moving) || (phase === 'count' && now - countStart >= tuning.countMs));
    if (!waiting) {
      waitFrom = 0;
    } else if (!waitFrom) {
      waitFrom = now;
    } else if (now - waitFrom >= SYNC_AFTER_MS && now - lastSyncAt >= SYNC_EVERY_MS) {
      lastSyncAt = now;
      send({ t: 'sync' });
    }
  }

  // -------------------------------------------------------------------------
  // Loop

  function tick(now) {
    let dt = (now - lastTick) / 1000;
    lastTick = now;
    if (!(dt > 0)) dt = 0;
    if (dt > MAX_CATCHUP_S) dt = MAX_CATCHUP_S;

    if (phase === 'fly') flyTick(now, dt);
    if (authority) {
      if (phase === 'fly' && restAt !== null && now >= restAt) afterRest(now);
      if (phase === 'count' && now - countStart >= tuning.countMs) endCount(now);
      // Only an idle table takes a new geometry or tuning (a bag in the air is never rebuilt under).
      if (wantCfg && (phase === 'choose' || phase === 'throw' || phase === 'over') && !sim.moving) {
        const w = wantCfg;
        wantCfg = null;
        if (!sameCfg(w.cfg, w.tuning)) applyRequestedCfg(w, now);
      }
    } else {
      guestTick(now);
    }
    // The table first: when both end in one tick the throw phase starts from the table's end.
    spinTick(now);
    if (authority && queuedThrow && phase === 'throw') {
      const q = queuedThrow;
      queuedThrow = null;
      hostThrow(q.msg, q.foul);
    }
  }

  /**
   * Authority: apply (and send) a new picture or tuning. A different hole size changes what the
   * bags on the board mean, so the round's bags are cleared and the round starts again with the
   * same thrower; any other change leaves them where they lie.
   */
  function applyRequestedCfg(w, now) {
    const holeChanged = sanitizeTuning(w.tuning).holeR !== tuning.holeR;
    applyCfg(w.cfg, w.tuning);
    send(cfgMsg());
    if (holeChanged && phase === 'throw' && (sim.bags.length > 0 || match.left[0] + match.left[1] < 4 * players)) {
      const prev = throwSeat;
      sim.clear();
      simGen++;
      const st = match.getState();
      match.setState({ ...st, left: players === 1 ? [4, 0] : [4, 4], fouls: [], turn: st.first });
      clearedTo = match.round;
      emit('cancelInput');
      emit('cleared');
      advanceToThrow(now, prev);
    } else {
      sendState();
    }
  }

  return {
    mode,
    sim,
    match,
    lane,
    players,
    turns,
    botSeat,
    get cam() {
      return cam;
    },
    get zone() {
      return zone;
    },
    get cfg() {
      return cfg;
    },
    get tuning() {
      return tuning;
    },
    get epoch() {
      return epoch;
    },
    get phase() {
      return phase;
    },
    get facing() {
      return facing;
    },
    /** The table is turning right now (the still beat is not a turn). */
    get spinning() {
      return spin !== null && !spin.still && lastTick >= spin.startMs;
    },
    /** A turn is planned (it may not have started: the guest's waits for its start) or under way. */
    get turnPending() {
      return spin !== null && !spin.still;
    },
    get calibOn() {
      return calibOn;
    },
    get lastTick() {
      return lastTick;
    },
    /** The table does not turn (against the computer, or alone). */
    get still() {
      return !turns;
    },
    /** Who has said ready (the computer, and a seat nobody plays, are ready from the start). */
    get ready() {
      return ready;
    },
    /** The last round's summary (see `match.endRound`), or null. */
    get last() {
      return last;
    },
    /** `{ t0, elapsed, ms }` while the round's count shows, else null. */
    get count() {
      return phase === 'count' ? { t0: countStart, elapsed: lastTick - countStart, ms: tuning.countMs } : null;
    },
    /** Whether the other iPad has been seen to leave (host). */
    get peerAway() {
      return peerAway;
    },
    localSeat,
    canThrow,
    throwBag,
    foul,
    setStyle,
    setReady,
    again,
    tick,
    onMessage,
    sync,
    stateMsg,

    /** Guest: take a `state` message kept from before the table existed. */
    applyState(msg) {
      if (msg && msg.match) adopt(msg, clock());
    },

    /** The scene in use (an index of LOOKS). */
    get look() {
      return look;
    },
    /**
     * The host (or the only iPad) chooses the scene: applied at once, at any time, and sent to the
     * guest. Returns false when `v` is no scene or this is a guest.
     */
    setLook(v) {
      if (!authority || !validLook(v)) return false;
      if (v !== look) {
        look = v;
        windFollowsLook();
        emit('look', { look });
        send({ t: 'look', look });
      }
      return true;
    },
    /** The view in use (tuning.js VIEWS): 0 Classic, 1 Far. */
    get yardView() {
      return tuning.view === 1 ? 1 : 0;
    },
    /**
     * The view (0 Classic, 1 Far). The authority changes it at once and tells the guest; the board
     * moves, so a game under way starts again (not while the bags are being picked). A guest asks
     * the host. True when it was done or asked.
     */
    setYardView(v) {
      const s = v === 1 ? 1 : 0;
      if (!authority) return send({ t: 'style', style: s });
      if (s === (tuning.view === 1 ? 1 : 0)) return true;
      if (wantCfg) wantCfg = { cfg: wantCfg.cfg, tuning: { ...sanitizeTuning(wantCfg.tuning), view: s } }; // a waiting change keeps the new view
      applyCfg(cfg, { ...tuning, view: s });
      send(cfgMsg());
      if (phase !== 'choose') again();
      else sendState();
      return true;
    },
    /** Guest: ask the host for a scene. True when the asking was sent. The scene changes here when the host answers. */
    askLook(v) {
      if (mode !== 'guest' || !validLook(v)) return false;
      return send({ t: 'look', look: v });
    },

    /** Guest: ask the host for everything (after a reconnect or coming back to the tab). */
    resync() {
      // Not under this device's own live bag: its result is on its way, and asking would only
      // bring back an older picture.
      if (mode === 'guest' && !(phase === 'fly' && sim.moving && !pendingState)) send({ t: 'sync' });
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

    /**
     * Authority: new picture or tuning, applied (and sent) once the table is idle (in 'choose',
     * 'throw' or 'over'). A null picture keeps the one last asked for (a tuning change must not
     * undo a waiting resize).
     */
    requestCfg(newCfg, newTuning) {
      if (authority) wantCfg = { cfg: newCfg || (wantCfg ? wantCfg.cfg : cfg), tuning: newTuning };
    },

    /** This screen changed size. */
    setView(w, h) {
      vw = w;
      vh = h;
      lane.setView(mode, vw, vh);
    },

    /** Host: show or hide the seam target on both screens. While it shows nobody can throw. */
    setCalib(on) {
      if (mode !== 'host') return;
      calibOn = !!on;
      if (calibOn) emit('cancelInput');
      send({ t: 'calib', on: calibOn ? 1 : 0 });
    },
  };
}
