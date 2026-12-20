// Rec Room table: one device's copy of the game. Turn flow, the host/guest
// messages and the spin, with no DOM, so tools/recroom-table-test.mjs can run
// two of them against each other under plain node.
//
// Authority: the host iPad (or the only iPad) owns the turn state and the
// settled puck positions. A shot starts at once on the shooter's own device;
// the other device starts it when the `shot` message arrives. Both run the same
// fixed-step sim, and the host's `settled` state is adopted by the guest once
// its own copy has stopped, so in normal play nothing visibly snaps.
//
//   const table = createTable({ mode, cfg, tuning, target, view, send, ... });
//   table.tick(now)            every frame (and from a timer while hidden)
//   table.fire(shot)           a flick from this device
//   table.onMessage(msg)       a game message from the other device
//
// See docs/rec-room/CONTRACT.md section 18.

import { createLane } from './lane.js';
import { createTurns, PHASE } from './turns.js';
import { sanitizeTuning, playTuning } from './tuning.js';
import { createSim, DT } from './games/shuffleboard/sim.js';
import { createMatch, scoreRound, cleanRule, DEFAULT_TARGET } from './games/shuffleboard/rules.js';

const HOLD_SEND_MS = 33; // at most 30 hold messages a second
const SETTLE_WAIT_MS = 600; // guest: longest wait for its own sim before taking the host's result
const RESYNC_MS = 3000; // guest: no `settled` this long after its sim stopped -> ask for the state
const MAX_CATCHUP_S = 3; // longest stretch of sim time made up in one tick (tab was hidden)
const SPIN_DELAY_MAX_MS = 150;
const STILL_BEAT_MS = 400; // a table that does not turn: the pause between one turn and the next
const LENGTH_NOTE = 'The table changed length, so this round starts again.';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
/** A view number (tuning `view3d`) from anything: 0 or 2 (the old short first-person table, 1, is the long table now). */
const viewOf = (v) => (v ? 2 : 0);
const defaultNow = () => performance.now();

/**
 * @param {object} o
 * @param {'host'|'guest'|'solo'} o.mode
 * @param {{W:number,H:number,G:number}} o.cfg the world (a guest passes the host's)
 * @param {object} o.tuning
 * @param {number} [o.target] match length
 * @param {'difference'|'table'} [o.rule] the scoring rule (a guest's is replaced by the host's state)
 * @param {{w:number,h:number}} o.view this screen, CSS px
 * @param {(msg: object) => boolean} [o.send] to the other device
 * @param {() => number|null} [o.rtt] round trip to the other device, ms
 * @param {() => boolean} [o.peerPresent]
 * @param {() => number} [o.random]
 * @param {() => number} [o.now] the clock `tick` is driven by
 * @param {number|null} [o.botSeat] solo only: the seat the finger may not shoot for
 * @param {number} [o.ghostMs] how long a removed puck fades
 * @param {(type: string, data?: object) => void} [o.on] events, see CONTRACT 18
 */
export function createTable(o) {
  const mode = o.mode;
  const solo = mode === 'solo';
  const authority = mode !== 'guest';
  const ownSeat = mode === 'guest' ? 1 : 0;
  const botSeat = solo && (o.botSeat === 0 || o.botSeat === 1) ? o.botSeat : null;
  // Against the computer nobody sits at the far end, so the table never turns:
  // both seats shoot from this end and SPIN is only a short beat between turns.
  const still = botSeat !== null;
  const random = typeof o.random === 'function' ? o.random : Math.random;
  const clock = typeof o.now === 'function' ? o.now : defaultNow;
  const ghostMs = typeof o.ghostMs === 'number' ? o.ghostMs : 500;
  const randomSeat = () => (random() < 0.5 ? 0 : 1);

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

  let cfg = o.cfg;
  let tuning = sanitizeTuning(o.tuning && o.tuning.view3d === 1 ? { ...o.tuning, view3d: 2 } : o.tuning); // a 1 (the old short first-person table) is the long table now
  let vw = o.view ? o.view.w : cfg.W;
  let vh = o.view ? o.view.h : cfg.H;

  const lane = createLane(cfg);
  lane.setView(mode, vw, vh);
  const sim = createSim(cfg, tuning);
  // G8: the first round's order is random. A guest's copy is replaced by the host's state.
  const firstSeat = authority ? randomSeat() : 0;
  const match = createMatch({ target: o.target || DEFAULT_TARGET, firstSeat, rule: o.rule });
  const turns = createTurns({ firstSeat });
  /** The table angle when `seat` shoots. */
  const faceAngle = (seat) => (still ? 0 : turns.angleFor(seat));
  lane.setAngle(faceAngle(turns.turn));

  let hand = null; // the shooter's puck before release: { owner, x, y, held }
  let spin = null; // { from, to, startMs, durMs } while the table is turning
  let pauseUntil = 0; // authority: when the round summary ends
  let summary = null; // the scoreRound result while the round summary shows
  let ghosts = []; // pucks taken off at settle (short of the foul line): { owner, x, y, t0 }
  let pending = null; // guest: { msg, at } a `settled` waiting for the local sim to stop
  let early = null; // a remote shot that arrived while this table was still turning
  let epoch = 0; // counts matches on this table; a shot or `again` from an older match is ignored
  let wantCfg = null; // authority: { cfg, tuning } asked for; applied when nothing is moving
  let cfgHeld = null; // guest: a `cfg` that arrived while its pucks were still moving
  let idleSince = 0; // guest: when its sim stopped while still in MOVING
  let acc = 0; // sim time owed, seconds
  let lastTick = clock();
  let lastHoldSent = 0;
  let calibOn = false;
  homeHand(); // the first puck waits at home from the start

  /** The seat this device's finger may shoot for right now, or -1. */
  function localSeat() {
    if (!solo) return ownSeat;
    return turns.turn === botSeat ? -1 : turns.turn;
  }
  /** Both the table (turns) and the rules (match) must agree that `seat` is up. */
  const canShoot = (seat) => (seat === 0 || seat === 1) && turns.canShoot(seat) && match.canShoot(seat);

  // -------------------------------------------------------------------------
  // Geometry and tuning

  /**
   * New geometry or tuning on a running game. Pucks keep their lane positions, unless the table changed
   * length (the long table, view3d 2, against either other view): then the pucks lie on a table that is
   * not there, so they are taken off here and the host starts the round again (replayRound). Returns
   * true when the length changed.
   */
  function applyCfg(newCfg, newTuning) {
    const wasLong = tuning.view3d === 2;
    cfg = newCfg;
    tuning = sanitizeTuning(newTuning && newTuning.view3d === 1 ? { ...newTuning, view3d: 2 } : newTuning); // a 1 is the long table now
    const lengthChanged = wasLong !== (tuning.view3d === 2);
    lane.setConfig(cfg);
    lane.setView(mode, vw, vh);
    sim.setConfig(cfg, tuning);
    if (lengthChanged) {
      sim.clear();
      ghosts = [];
      emit('cancelInput');
    }
    if (hand && !hand.held) homeHand();
    emit('cfg');
    if (lengthChanged) emit('notice', { text: LENGTH_NOTE, length: true });
    return lengthChanged;
  }

  /**
   * Authority: the table changed length, so the round starts again on the new one: no pucks on it, every
   * puck back in hand, scores, the round and who shoots first kept. The table turns to that player if it
   * does not face them already. At match over only the pucks go.
   */
  function replayRound(now) {
    summary = null;
    early = null;
    acc = 0;
    if (turns.phase === PHASE.OVER) return;
    spin = null;
    lane.setAngle(faceAngle(turns.turn));
    match.replayRound();
    turns.restart({ nextSeat: match.first });
    if (turns.phase === PHASE.SPIN) beginSpin(now + spinDelay());
    homeHand();
  }

  const cfgMsg = () => ({ t: 'cfg', W: cfg.W, H: cfg.H, G: cfg.G, tuning });

  function stateMsg() {
    const now = clock();
    return {
      t: 'state',
      epoch,
      turns: turns.getState(),
      sim: sim.getState(),
      match: match.getState(),
      summary,
      spin: spin ? { from: spin.from, to: spin.to, elapsed: now - spin.startMs, dur: spin.durMs } : null,
      calib: calibOn ? 1 : 0,
    };
  }

  /** Host: bring the guest fully up to date. */
  function sync() {
    if (mode !== 'host') return;
    send(cfgMsg());
    send(stateMsg());
  }

  // -------------------------------------------------------------------------
  // Messages

  function onMessage(msg) {
    if (!msg || typeof msg.t !== 'string') return;
    if (mode === 'host') hostMessage(msg);
    else if (mode === 'guest') guestMessage(msg);
  }

  function hostMessage(msg) {
    switch (msg.t) {
      case 'sync':
        sync();
        break;
      case 'hold':
        remoteHold(msg, 1);
        break;
      case 'shot':
        if (!validShot(msg)) break;
        // Flicked before a restart reached the guest: it belongs to the old match.
        // The guest already has, or is about to get, the new match's state.
        if (msg.e !== epoch) break;
        if (remoteShot(msg, 1)) break;
        send(stateMsg()); // not the guest's turn: it rolls back to what is true
        break;
      case 'again':
        // A second press, or one that crossed the host's own restart, is stale.
        if (msg.e === epoch) again();
        break;
      case 'rule':
        // The guest asks for the other scoring rule: the host applies it and tells both iPads.
        setRule(msg.v, false);
        break;
      case 'view':
        // The guest asks for the other view (tuning `view3d`): the shell decides and sends a `cfg`.
        emit('viewAsk', { v: viewOf(msg.v) });
        break;
      default:
    }
  }

  function guestMessage(msg) {
    switch (msg.t) {
      case 'cfg':
        // Changing friction under a moving puck would pull the two sims apart.
        if (sim.moving) cfgHeld = msg;
        else applyCfg({ W: msg.W, H: msg.H, G: msg.G }, msg.tuning);
        break;
      case 'state':
        applyState(msg);
        break;
      case 'hold':
        remoteHold(msg, 0);
        break;
      case 'shot':
        if (!validShot(msg)) break;
        if (remoteShot(msg, 0)) break;
        // The host has moved on (a short spin) while this table was still
        // waiting to adopt its last `settled`: adopt it now, then take the shot.
        if (pending) {
          applySettled(pending.msg);
          if (remoteShot(msg, 0)) break;
        }
        // A host shot this table cannot place: it has lost step. Ask for everything.
        send({ t: 'sync' });
        break;
      case 'settled':
        pending = { msg, at: clock() };
        break;
      case 'rule': {
        // The host changed the scoring. A `settled` still waiting for this table's sim was written
        // under the old rule: it must not put the old rule back.
        const r = cleanRule(msg.v, match.rule);
        if (pending && pending.msg.match) pending.msg.match = { ...pending.msg.match, rule: r };
        if (r !== match.rule) {
          match.rule = r;
          emit('rule', { rule: r, local: false });
        }
        break;
      }
      case 'calib':
        calibOn = !!msg.on;
        emit('calib', { on: calibOn });
        break;
      default:
    }
  }

  /**
   * A shot from the other device. The two tables finish turning a few
   * milliseconds apart, so a quick shot can arrive while this one is still in
   * its spin: it is kept and played the moment the spin ends.
   */
  function remoteShot(msg, seat) {
    if (canShoot(seat)) {
      turns.onShot();
      match.onShot(seat);
      const p = sim.shoot({ owner: seat, x: msg.x, y: msg.y, vx: msg.vx, vy: msg.vy });
      hand = null;
      acc = 0;
      idleSince = 0;
      emit('shot', { seat, local: false, speed: Math.sqrt(p.vx * p.vx + p.vy * p.vy) });
      return true;
    }
    if (turns.phase === PHASE.SPIN && turns.next === seat) {
      early = { msg, seat };
      return true;
    }
    return false;
  }

  function validShot(m) {
    return [m.x, m.y, m.vx, m.vy].every((n) => typeof n === 'number' && Number.isFinite(n));
  }

  function remoteHold(msg, seat) {
    if (turns.phase !== PHASE.AIM || turns.turn !== seat) return;
    if (msg.off) return homeHand();
    if (typeof msg.x !== 'number' || typeof msg.y !== 'number') return;
    hand = { owner: seat, x: msg.x, y: msg.y, held: true };
  }

  /** Guest: take the host's full state (join, rejoin, rejected shot, new match). */
  function applyState(msg) {
    const now = clock();
    const wasEpoch = epoch;
    pending = null;
    early = null;
    idleSince = 0;
    acc = 0;
    if (cfgHeld) {
      const m = cfgHeld;
      cfgHeld = null;
      applyCfg({ W: m.W, H: m.H, G: m.G }, m.tuning);
    }
    sim.setState(msg.sim);
    turns.setState(msg.turns);
    if (msg.match) match.setState(msg.match);
    if (typeof msg.epoch === 'number') epoch = msg.epoch;
    summary = msg.summary || null;
    ghosts = [];
    const calibWas = calibOn;
    calibOn = !!msg.calib;
    if (calibOn !== calibWas) emit('calib', { on: calibOn });
    emit('cancelInput');
    if (turns.phase === PHASE.SPIN) {
      const s = msg.spin;
      const from = s ? s.from : faceAngle(turns.turn);
      spin = { from, to: s ? s.to : from + Math.PI, startMs: now - (s ? s.elapsed : 0), durMs: s ? s.dur : tuning.spinMs };
      lane.startSpin(spin.from, spin.to, spin.startMs, spin.durMs);
    } else {
      spin = null;
      lane.setAngle(faceAngle(turns.turn));
    }
    homeHand();
    if (epoch !== wasEpoch) emit('restart');
  }

  /** Guest: the host's rest positions after a shot, then the spin. */
  function applySettled(msg) {
    const now = clock();
    pending = null;
    early = null;
    idleSince = 0;
    acc = 0;
    // Pucks the host's settle took off (short of the foul line) fade out here too.
    const wasPhase = turns.phase;
    const before = wasPhase === PHASE.MOVING ? sim.pucks.map((p) => ({ id: p.id, owner: p.owner, x: p.x, y: p.y })) : null;
    sim.setState(msg.sim);
    turns.setState(msg.turns);
    if (msg.match) match.setState(msg.match);
    if (typeof msg.epoch === 'number') epoch = msg.epoch;
    summary = msg.summary || null;
    if (before) ghostMissing(before, now);
    if (turns.phase === PHASE.SPIN) beginSpin(now);
    homeHand();
    if (turns.phase === PHASE.PAUSE && wasPhase !== PHASE.PAUSE && summary) emit('round', { summary });
    if (turns.phase === PHASE.OVER && wasPhase !== PHASE.OVER) emit('over', { winner: match.winner });
  }

  /** Start a fade for every puck in `before` that is no longer on the table. */
  function ghostMissing(before, now) {
    let n = 0;
    for (const b of before) {
      if (!sim.pucks.some((p) => p.id === b.id)) {
        ghosts.push({ owner: b.owner, x: b.x, y: b.y, t0: now });
        n += 1;
      }
    }
    if (n) emit('short', { count: n });
  }

  // -------------------------------------------------------------------------
  // Turn flow

  function homeHand() {
    if (turns.phase !== PHASE.AIM) {
      hand = null;
      return;
    }
    hand = { owner: turns.turn, x: sim.geo.homeX, y: sim.geo.homeY, held: false };
  }

  /** The finger (or the bot) is carrying the puck at lane (x, y). */
  function hold(x, y) {
    if (!hand) homeHand();
    if (!hand) return;
    hand.x = x;
    hand.y = y;
    hand.held = true;
    const now = clock();
    if (!solo && now - lastHoldSent >= HOLD_SEND_MS) {
      lastHoldSent = now;
      send({ t: 'hold', x, y });
    }
  }

  /** The puck was put down without a shot. */
  function holdOff() {
    homeHand();
    send({ t: 'hold', off: 1 });
  }

  /**
   * A shot from this device. It starts here at once; the other device is told.
   * `seat` is only passed for the bot (solo).
   */
  function fire(shot, seat = localSeat()) {
    if (!canShoot(seat)) return false;
    if (!solo && seat !== ownSeat) return false;
    if (mode === 'guest' && typeof o.peerPresent === 'function' && !o.peerPresent()) {
      // The host would never hear of it. Keep the puck in hand.
      homeHand();
      emit('notice', { text: 'Not connected to the other iPad yet.' });
      return false;
    }
    turns.onShot();
    match.onShot(seat);
    const p = sim.shoot({ owner: seat, x: shot.x, y: shot.y, vx: shot.vx, vy: shot.vy });
    hand = null;
    acc = 0;
    idleSince = 0;
    send({ t: 'shot', e: epoch, x: shot.x, y: shot.y, vx: shot.vx, vy: shot.vy });
    emit('shot', { seat, local: true, speed: Math.sqrt(p.vx * p.vx + p.vy * p.vy) });
    return true;
  }

  function beginSpin(startMs) {
    const from = faceAngle(turns.turn);
    spin = still
      ? { from, to: from, startMs, durMs: STILL_BEAT_MS }
      : { from, to: from + Math.PI, startMs, durMs: tuning.spinMs };
    lane.startSpin(spin.from, spin.to, spin.startMs, spin.durMs);
    if (!still) emit('spin', { durMs: spin.durMs, delayMs: Math.max(0, startMs - clock()) });
  }

  /** Host: the half round trip, so both tables start turning together. */
  function spinDelay() {
    if (mode !== 'host' || typeof o.rtt !== 'function') return 0;
    const rtt = o.rtt();
    return rtt == null ? 0 : clamp(rtt / 2, 0, SPIN_DELAY_MAX_MS);
  }

  function authorityTick(now) {
    // Not under moving pucks, and not under a round summary scored on the old lines.
    if (wantCfg && turns.phase !== PHASE.MOVING && turns.phase !== PHASE.PAUSE) {
      const w = wantCfg;
      wantCfg = null;
      const relaid = applyCfg(w.cfg, w.tuning);
      send(cfgMsg());
      if (relaid) {
        replayRound(now);
        send(stateMsg()); // the guest takes the restarted round from here
      }
    }
    if (turns.phase === PHASE.MOVING && !sim.moving) {
      const before = sim.pucks.map((p) => ({ id: p.id, owner: p.owner, x: p.x, y: p.y }));
      sim.settle(); // G5: short pucks come off
      ghostMissing(before, now);
      const roundOver = match.roundDone;
      turns.onSettled({ roundOver });
      if (roundOver) {
        // G6, G7: score the table as it lies and show why for a few seconds.
        summary = scoreRound(sim.geo, sim.pucks, match.rule);
        match.endRound(summary);
        pauseUntil = now + tuning.summaryMs;
        sendSettled(0);
        emit('round', { summary });
      } else {
        const delay = spinDelay();
        sendSettled(delay);
        beginSpin(now + delay);
      }
    } else if (turns.phase === PHASE.PAUSE && now >= pauseUntil) {
      // G8: the round's winner shoots first in the next; nobody scored keeps the order.
      const last = match.last;
      const nextFirst = last && last.winner != null ? last.winner : match.first;
      summary = null;
      // At match over the last table stays in view behind the result card.
      if (!match.over) {
        sim.clear();
        match.nextRound(nextFirst);
      }
      turns.onPauseDone({ nextSeat: nextFirst, over: match.over });
      const delay = spinDelay();
      sendSettled(delay);
      if (turns.phase === PHASE.SPIN) beginSpin(now + delay);
      else homeHand();
      if (turns.phase === PHASE.OVER) emit('over', { winner: match.winner });
    }
  }

  function sendSettled(delay) {
    send({ t: 'settled', epoch, turns: turns.getState(), sim: sim.getState(), match: match.getState(), summary, delay });
  }

  function guestTick(now) {
    if (cfgHeld && !sim.moving) {
      const m = cfgHeld;
      cfgHeld = null;
      applyCfg({ W: m.W, H: m.H, G: m.G }, m.tuning);
    }
    if (pending && (!sim.moving || now - pending.at > SETTLE_WAIT_MS)) {
      applySettled(pending.msg);
      return;
    }
    // The local copy stopped and the host has said nothing: ask.
    if (turns.phase === PHASE.MOVING && !sim.moving && !pending) {
      if (!idleSince) idleSince = now;
      else if (now - idleSince > RESYNC_MS) {
        idleSince = now;
        send({ t: 'sync' });
      }
    } else {
      idleSince = 0;
    }
  }

  /**
   * A new match on the same table. Either device may ask; the host does it.
   * `target` (authority only) changes the match length.
   */
  function again({ target } = {}) {
    if (!authority) {
      send({ t: 'again', e: epoch });
      return;
    }
    const now = clock();
    epoch += 1;
    sim.clear();
    summary = null;
    ghosts = [];
    pauseUntil = 0;
    early = null;
    acc = 0;
    spin = null;
    emit('cancelInput');
    lane.setAngle(faceAngle(turns.turn));
    match.reset({ firstSeat: randomSeat(), target });
    turns.restart({ nextSeat: match.first });
    if (turns.phase === PHASE.SPIN) beginSpin(now + spinDelay());
    homeHand();
    send(stateMsg());
    emit('restart');
  }

  /**
   * Change the scoring rule. The host (or the only iPad) changes it at once, from the next count on:
   * points already given, the pucks and whose turn it is stay as they are, and a round summary
   * already on screen keeps the rule it was scored under. Both iPads are told and both say so
   * (event `rule`). A guest only asks; the answer comes back as the host's `rule`. Returns true
   * when this device changed it or sent the ask.
   */
  function setRule(v, local = true) {
    if (!authority) {
      if (!local) return false;
      if (v !== 'difference' && v !== 'table') return false;
      if (typeof o.peerPresent === 'function' && !o.peerPresent()) {
        emit('notice', { text: 'Not connected to the other iPad yet.' });
        return false;
      }
      return send({ t: 'rule', v });
    }
    const r = cleanRule(v, match.rule);
    if (r === match.rule) return false;
    match.rule = r;
    send({ t: 'rule', v: r });
    emit('rule', { rule: r, local });
    return true;
  }

  // -------------------------------------------------------------------------
  // Loop

  function tick(now) {
    let dt = (now - lastTick) / 1000;
    lastTick = now;
    if (!(dt > 0)) dt = 0;
    if (dt > MAX_CATCHUP_S) dt = MAX_CATCHUP_S;

    if (sim.moving) {
      acc += dt;
      while (acc >= DT) {
        const evs = sim.step();
        for (let i = 0; i < evs.length; i++) {
          const e = evs[i];
          if (e.type === 'hit') emit('hit', e);
          else if (e.type === 'off') emit('off', e);
        }
        acc -= DT;
        if (!sim.moving) {
          acc = 0;
          break;
        }
      }
    } else {
      acc = 0;
    }

    if (authority) authorityTick(now);
    else guestTick(now);

    if (spin) {
      const going = lane.tickSpin(now);
      if (!going && now >= spin.startMs + spin.durMs) {
        spin = null;
        turns.onSpinDone();
        lane.setAngle(faceAngle(turns.turn));
        homeHand();
        emit('turn', { seat: turns.turn });
        if (early) {
          const e = early;
          early = null;
          if (!remoteShot(e.msg, e.seat) && mode === 'host') send(stateMsg());
        }
      }
    }

    if (ghosts.length && now - ghosts[0].t0 > ghostMs) ghosts = ghosts.filter((g) => now - g.t0 <= ghostMs);
  }

  return {
    mode,
    sim,
    turns,
    match,
    lane,
    get cfg() {
      return cfg;
    },
    get tuning() {
      return tuning;
    },
    /** The tuning the physics plays with (tuning.js playTuning: the long table's speeds). */
    get playTuning() {
      return playTuning(tuning);
    },
    get epoch() {
      return epoch;
    },
    /** The scoring rule in force. */
    get rule() {
      return match.rule;
    },
    setRule,
    get summary() {
      return summary;
    },
    get ghosts() {
      return ghosts;
    },
    get hand() {
      return hand;
    },
    /** True when this table never turns (a game against the computer). */
    get still() {
      return still;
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
    botSeat,
    localSeat,
    canShoot,
    tick,
    fire,
    hold,
    holdOff,
    again,
    onMessage,
    sync,
    stateMsg,
    /** Guest: take a `state` message kept from before the table existed. */
    applyState,
    /** Guest: ask the host for everything (after a reconnect or coming back to the tab). */
    resync() {
      if (mode === 'guest') send({ t: 'sync' });
    },
    /** The other device joined or came back. */
    onPeer(ev) {
      if (ev === 'left') return;
      if (mode === 'host') sync();
      else if (mode === 'guest') send({ t: 'sync' });
    },
    /** Authority: new world or tuning, applied (and sent) once nothing is moving. */
    requestCfg(newCfg, newTuning) {
      if (authority) wantCfg = { cfg: newCfg, tuning: newTuning };
    },
    /** Guest: ask the host for a view (tuning `view3d`: 0 Overhead, 1 First person, 2 Long table); the answer is a `cfg`. */
    askView(v) {
      if (mode === 'guest') send({ t: 'view', v: viewOf(v) });
    },
    /** This screen changed size. */
    setView(w, h) {
      vw = w;
      vh = h;
      lane.setView(mode, vw, vh);
    },
    /** Host: show or hide the seam target on both screens. */
    setCalib(on) {
      if (mode !== 'host') return;
      calibOn = !!on;
      if (calibOn) emit('cancelInput');
      send({ t: 'calib', on: calibOn ? 1 : 0 });
    },
  };
}
