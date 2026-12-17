// Darts table: one device's copy of the game. Turn flow, the host / guest messages, the pull of the
// darts and the spin, with no DOM, so tools/recroom-darts-duo-test.mjs can run two of them against
// each other under plain node. It keeps the shape of games/bowling/table.js.
//
// There is one dart in the air at a time. Each device flies its own copy of a throw (the dart goes
// across the link in a `throw` message) and lands it with `resolveLanding`, which gives the same
// answer on both. The host (or the only iPad) gives the landed bed to the match, raises the result
// and says so in a `state`; a guest shows its own landed dart and then adopts that whole. Both
// devices run the pull and the spin from the same plan on their own clocks, so a picture never
// waits on the link. See docs/rec-room/CONTRACT-darts.md section 5.
//
//   const table = createDartsTable({ mode, cfg, tuning, view, players, game, opts, turns, send, ... });
//   table.tick(now)            every frame (and from a timer while hidden)
//   table.throwDart(th, seat)  a flick from this device
//   table.onMessage(msg)       a game message from the other device

import { createLane } from '../../lane.js';
import { createMatch, GAMES } from './rules.js';
import { sanitizeTuning, dartsGeometry, LOOKS, STYLES } from './tuning.js';
import { resolveLanding, missHit } from './board.js';
import { SPIN_MS, PULL_LEAD_MS, PULL_MS, TURN_LEAD_MS } from './cycle.js';

const STATE_HOLD_MS = 1500; // guest: longest a `state` waits for its own dart to land
const SYNC_AFTER_MS = 1500; // guest: no `state` this long after it landed a dart or ended a pull: ask
const SYNC_EVERY_MS = 1000; // ...and again this often
const IDLE_SYNC_MS = 5000; // guest: nothing heard from the host this long while it waits to throw: ask
const SPIN_DELAY_MAX_MS = 150;
const AIM_EVERY_MS = 40; // at most one aim message this often
const AIM_STALE_MS = 400; // the other device's ring goes when it has been quiet this long
const SETS = 3; // the house darts: 0 light, 1 medium, 2 heavy

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const finite = (...ns) => ns.every((n) => typeof n === 'number' && Number.isFinite(n));
const isSeat = (s) => s === 0 || s === 1;
const validSet = (s) => Number.isInteger(s) && s >= 0 && s < SETS;
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const PHASES = ['throw', 'fly', 'pull', 'spin', 'over'];
/** Is this the shape of a host `state`? (Its numbers are checked as they are used.) */
const okState = (m) =>
  plain(m) && plain(m.match) && typeof m.match.game === 'string' && Array.isArray(m.darts) && finite(m.epoch) && PHASES.includes(m.phase);

/**
 * @param {object} o
 * @param {'solo'|'host'|'guest'} o.mode
 * @param {{W:number,H:number,G:number}} o.cfg the world (a guest passes the host's)
 * @param {object} [o.tuning]
 * @param {number} [o.style] the view in use (an index into STYLES); a guest takes the host's from its `cfg`
 * @param {{w:number,h:number}} [o.view] this screen, CSS px
 * @param {number} [o.players] 1 or 2 (two iPads: always 2)
 * @param {string} [o.game] 'x01' | 'cricket' | 'clock' | 'countup'
 * @param {object} [o.opts] the game's options (rules.js sanitises them)
 * @param {number|null} [o.botSeat] the computer's seat (kept; the runner plays it)
 * @param {boolean} [o.turns] the table turns to face each thrower (two iPads, pass and play)
 * @param {(msg: object) => boolean} [o.send] to the other device
 * @param {() => number|null} [o.rtt] round trip to the other device, ms
 * @param {() => boolean} [o.peerPresent]
 * @param {() => number} [o.random]
 * @param {() => number} [o.now] the clock `tick` is driven by (default: the last tick's)
 * @param {(type: string, data?: object) => void} [o.on] events, see CONTRACT-darts section 5
 */
export function createDartsTable(o) {
  const mode = o.mode === 'host' || o.mode === 'guest' ? o.mode : 'solo';
  const solo = mode === 'solo';
  const authority = mode !== 'guest';
  const ownSeat = mode === 'guest' ? 1 : 0;
  const players = solo && o.players !== 2 ? 1 : 2;
  const turns = players === 2 && (o.turns === undefined ? !solo : !!o.turns);
  const botSeat = solo && players === 2 && o.botSeat === 1 ? 1 : null;
  const random = typeof o.random === 'function' ? o.random : Math.random;
  let lastTick = 0;
  const clock = typeof o.now === 'function' ? o.now : () => lastTick;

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
  let geo = dartsGeometry(cfg, tuning);
  let vw = o.view ? o.view.w : cfg.W;
  let vh = o.view ? o.view.h : cfg.H;
  lastTick = clock();

  const lane = createLane(cfg);
  lane.setView(mode, vw, vh);
  // The host's first thrower is drawn at random; a guest's copy is replaced by the host's state.
  const match = createMatch({
    game: o.game,
    opts: o.opts,
    players,
    firstSeat: mode === 'host' && random() < 0.5 ? 1 : 0,
  });
  /** The table angle when `seat` throws: seat 1 faces from the other end. Never turns without `turns`. */
  const angleFor = (seat) => (turns && seat === 1 ? Math.PI : 0);

  let phase = 'throw'; // 'throw' | 'fly' | 'pull' | 'spin' | 'over'
  let facing = turns ? match.turn : 0; // the seat the table faces
  lane.setAngle(angleFor(facing));
  let epoch = 0; // counts matches on this table
  const validStyle = (v) => Number.isInteger(v) && v >= 0 && v < STYLES.length;
  let style = validStyle(o.style) ? o.style : 0; // the view: only the picture differs, so it never waits for an idle table
  let era = 0; // counts the board / tuning changes, so a throw made on the old board is refused
  let darts = []; // this visit's darts in the board
  let flight = null; // the dart in the air: { x0, y0, x, y, t0, dur, seat, set, seed, n }
  let pull = null; // { t0, dur } while the darts are read and pulled
  let last = null; // the last result (the rules' plus `n`, the dart's number in the match)
  let lastN = 0; // the `n` of the last result this device has raised `result` for
  let spin = null; // { from, to, startMs, durMs, delay } while the table is turning
  const done = { pull: '', pulled: '', spin: '' }; // the visit each event was last raised for
  let sets = [1, 1];
  let ownSet = null; // guest: the set its player chose, kept across adoptions
  let calibOn = false;
  let wantCfg = null; // authority: { cfg, tuning } asked for; applied when idle
  let cfgHeld = []; // guest: `cfg` messages waiting for an idle table
  let pendingState = null; // guest: { msg, at, rx } a `state` waiting for the local dart to land
  let peerAway = false;
  let remoteAim = null; // { x, y } the other device's ring
  let remoteAimAt = 0;
  let lastAimSent = -1e9;
  let heard = false; // guest: has adopted a state
  let waitFrom = 0; // guest: since when it has been waiting for a `state`
  let lastSyncAt = -1e9;
  let heardAt = 0; // guest: when the host last said anything

  const localSeat = () => ownSeat;
  const defaultSeat = () => (solo ? match.turn : ownSeat);
  /** Names a visit for the events that happen once per visit (or per new match). */
  const visitKey = () => `${epoch}:${last ? last.n : 0}`;

  // -------------------------------------------------------------------------
  // Geometry and tuning

  const sameCfg = (c, t) =>
    c.W === cfg.W && c.H === cfg.H && c.G === cfg.G && JSON.stringify(sanitizeTuning(t)) === JSON.stringify(tuning);

  function applyCfg(newCfg, newTuning, newEra) {
    const old = geo;
    cfg = { W: newCfg.W, H: newCfg.H, G: newCfg.G };
    tuning = sanitizeTuning(newTuning);
    geo = dartsGeometry(cfg, tuning);
    lane.setConfig(cfg);
    lane.setView(mode, vw, vh);
    // Darts still in the board keep their place on it, whatever its new size and position.
    const k = old.Rd > 0 ? geo.Rd / old.Rd : 1;
    for (const d of darts) {
      d.x = geo.bx + (d.x - old.bx) * k;
      d.y = geo.by + (d.y - old.by) * k;
    }
    era = finite(newEra) ? newEra : era + 1;
    emit('cfg');
  }

  const cfgMsg = () => ({ t: 'cfg', game: 'darts', W: cfg.W, H: cfg.H, G: cfg.G, tuning, era, style });

  /**
   * The whole table as the host sees it now. `pull.elapsed` and `flight.elapsed` are ms since they
   * began on the host (negative: not yet).
   */
  function stateMsg() {
    const now = clock();
    return {
      t: 'state',
      epoch,
      era,
      phase,
      facing,
      match: match.getState(),
      darts: darts.map((d) => ({ ...d, hit: { ...d.hit } })),
      last: last ? { ...last } : null,
      sets: sets.slice(),
      pull: pull ? { elapsed: now - pull.t0, dur: pull.dur } : null,
      // `elapsed` is measured from the host's planned start without its half-round-trip delay, so a
      // guest that sets it off at `rx - elapsed` starts when the host does (negative: not yet).
      spin: spin ? { from: spin.from, to: spin.to, elapsed: now - spin.startMs + spin.delay, dur: spin.durMs } : null,
      flight: flight
        ? {
            x0: flight.x0, y0: flight.y0, x: flight.x, y: flight.y, dur: flight.dur,
            seat: flight.seat, set: flight.set, seed: flight.seed, n: flight.n, elapsed: now - flight.t0,
          }
        : null,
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
  // A throw

  /** May this device throw for `seat` now? */
  function canThrow(seat = defaultSeat()) {
    if (phase !== 'throw' || flight || spin || calibOn || match.over) return false;
    if (!isSeat(seat) || seat >= players) return false;
    if (match.turn !== seat) return false;
    if (solo) return true; // the runner keeps a finger off the computer's turn
    if (seat !== ownSeat || pendingState) return false;
    if (mode === 'guest' && !peerHere()) return false;
    return true;
  }

  /**
   * A throw as numbers we will fly: every one finite (else null), the landing point inside the
   * wall, the flight within half to twice a sweet throw's, the set and seed whole.
   */
  function cleanThrow(t) {
    if (!t || typeof t !== 'object') return null;
    if (!finite(t.x0, t.y0, t.x, t.y, t.dur, t.seed, t.set)) return null;
    const w = geo.wall;
    return {
      x0: clamp(t.x0, 0, geo.W),
      y0: clamp(t.y0, 0, geo.L),
      x: clamp(t.x, w.x0, w.x1),
      y: clamp(t.y, w.y0, w.y1),
      dur: clamp(t.dur, 0.5 * tuning.flightMs, 2 * tuning.flightMs),
      seed: Math.max(0, Math.floor(t.seed)),
      set: clamp(Math.round(t.set), 0, SETS - 1),
    };
  }

  /** Put the dart in the air on this device. */
  function startFlight(t, seat, n, local) {
    flight = { ...t, t0: clock(), seat, n };
    phase = 'fly';
    remoteAim = null;
    emit('throw', { seat, local, flight });
  }

  /**
   * A flick from this device. The dart is in the air here before this returns; the other device is
   * told, and the host's count is final. False when it was refused.
   */
  function throwDart(th, seat = defaultSeat()) {
    const t = cleanThrow(th);
    if (!t) return false;
    if (!canThrow(seat)) {
      // Only the missing host is worth a word: the rest is the player's own business.
      if (mode === 'guest' && !peerHere() && phase === 'throw' && match.turn === ownSeat && seat === ownSeat) {
        emit('notice', { text: 'Not connected to the other iPad yet.' });
      }
      return false;
    }
    const n = match.count;
    startFlight(t, seat, n, true);
    send({ t: 'throw', e: epoch, c: era, n, x0: t.x0, y0: t.y0, x: t.x, y: t.y, dur: t.dur, seed: t.seed, set: t.set });
    return true;
  }

  /** The dart reaches the board (or the wall) on this device. */
  function landFlight(now) {
    const f = flight;
    flight = null;
    const r = resolveLanding(geo, tuning, f.x, f.y, f.seed);
    const dart = {
      x: r.x, y: r.y, seat: f.seat, set: f.set, seed: f.seed,
      bounce: r.bounce, off: r.off, hit: r.hit, i: Math.min(darts.length, 2),
    };
    darts.push(dart);
    emit('land', { seat: f.seat, dart });
    if (authority) scoreDart(dart, now);
    else waitFrom = now; // the host's `state` for it is due
  }

  /** Authority: the dart is in. Score it, say so, and start the pull when the visit is over. */
  function scoreDart(dart, now) {
    const res = match.throwDart(dart.hit);
    if (!res) {
      phase = match.over ? 'over' : 'throw';
      send(stateMsg());
      return;
    }
    last = { ...res, n: match.count };
    emit('result', last);
    lastN = last.n;
    if (match.over) {
      phase = 'over';
      send(stateMsg());
      emit('over', { winner: match.winner, tie: match.tie, scores: [match.scores[0], match.scores[1]] });
      return;
    }
    if (!res.visitEnd) {
      phase = 'throw';
      send(stateMsg());
      return;
    }
    startPull(now);
    // The visit is over and the other thrower is up: the table starts to turn while the darts come out.
    if (turns && facing !== match.turn) {
      const d = spinDelay();
      beginSpin(now + TURN_LEAD_MS + d, d);
    }
    send(stateMsg());
  }

  // -------------------------------------------------------------------------
  // The pull

  function startPull(now) {
    phase = 'pull';
    pull = { t0: now + PULL_LEAD_MS, dur: PULL_MS };
    done.pull = visitKey();
    emit('pull', { durMs: PULL_MS, delayMs: PULL_LEAD_MS });
  }

  /** The darts are out: the board is empty. */
  function endPull(now) {
    pull = null;
    darts = [];
    if (done.pulled !== visitKey()) {
      done.pulled = visitKey();
      emit('pulled');
    }
    if (!authority) {
      waitFrom = now; // the host's `state` is due
      return;
    }
    if (spin) {
      // The pull is done before the table is turned.
      phase = 'spin';
      send(stateMsg());
    } else {
      phase = 'throw';
      send(stateMsg());
      emit('turn', { seat: match.turn });
    }
  }

  function pullTick(now) {
    if (pull && now >= pull.t0 + pull.dur) endPull(now);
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
    spin = { from, to: from + Math.PI, startMs, durMs: SPIN_MS, delay };
    lane.startSpin(from, spin.to, startMs, SPIN_MS);
    done.spin = visitKey();
    emit('spin', { durMs: SPIN_MS, delayMs: Math.max(0, startMs - clock()) });
  }

  function spinTick(now) {
    if (!spin) return;
    const going = lane.tickSpin(now);
    if (!going && now >= spin.startMs + spin.durMs) {
      spin = null;
      facing = turns ? match.turn : 0;
      lane.setAngle(angleFor(facing));
      // While the darts are still coming out the table only faces the new thrower; the throw
      // phase starts when both are done.
      if (phase === 'spin') {
        phase = 'throw';
        emit('turn', { seat: match.turn });
      }
    }
  }

  // -------------------------------------------------------------------------
  // A new match

  /**
   * Either device may ask; the authority does it. The seat that threw second goes first.
   * @param {{game?: string, opts?: object}} [opts] the next match's game and options
   */
  function again(opts) {
    const game = opts && GAMES.includes(opts.game) ? opts.game : undefined;
    const gameOpts = opts && plain(opts.opts) ? opts.opts : undefined;
    if (!authority) {
      send({ t: 'again', e: epoch, game, opts: gameOpts });
      return;
    }
    const now = clock();
    epoch += 1;
    flight = null;
    pull = null;
    darts = [];
    spin = null;
    last = null;
    lastN = 0;
    emit('cancelInput');
    match.reset({ firstSeat: players === 2 ? 1 - match.first : 0, game, opts: gameOpts });
    emit('restart');
    if (turns && facing !== match.turn) {
      phase = 'spin';
      const d = spinDelay();
      beginSpin(now + d, d);
    } else {
      phase = 'throw';
      lane.setAngle(angleFor(facing));
    }
    send(stateMsg());
    if (phase === 'throw') emit('turn', { seat: match.turn });
  }

  // -------------------------------------------------------------------------
  // Messages

  function onMessage(msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;
    if (!authority) heardAt = clock();
    try {
      if (msg.t === 'aim') receiveAim(msg);
      else if (mode === 'host') hostMessage(msg);
      else if (mode === 'guest') guestMessage(msg);
    } catch (err) {
      if (typeof console !== 'undefined') console.error(err);
    }
  }

  function receiveAim(msg) {
    if (solo) return;
    if (msg.x === null || msg.y === null) {
      remoteAim = null;
    } else if (finite(msg.x, msg.y)) {
      remoteAim = { x: msg.x, y: msg.y };
      remoteAimAt = clock();
    }
  }

  function hostMessage(msg) {
    switch (msg.t) {
      case 'sync':
        sync();
        break;
      case 'throw': {
        // Only the guest's own turn, in this match, at this count, on this board. Anything else is
        // put right with the whole state, and the guest's dart goes back to its hand.
        const t = cleanThrow(msg);
        if (
          !t || msg.e !== epoch || msg.n !== match.count || msg.c !== era ||
          phase !== 'throw' || flight || spin || match.turn !== 1 || match.over || calibOn || players !== 2
        ) {
          // `refused` tells the guest this state is the answer to its throw, not an older one that
          // crossed it on the way.
          send({ ...stateMsg(), refused: 1 });
          break;
        }
        startFlight(t, 1, msg.n, false);
        break;
      }
      case 'set':
        if (msg.seat === 1 && validSet(msg.set) && players === 2 && sets[1] !== msg.set) {
          sets[1] = msg.set;
          emit('set', { seat: 1, set: msg.set });
        }
        break;
      case 'look':
        // A guest's choice of room theme: validated here, applied by the runner as its own would be
        // (it owns the saved tuning), which then sends the new board to both tables.
        if (Number.isInteger(msg.look) && msg.look >= 0 && msg.look < LOOKS.length) emit('look', { look: msg.look });
        break;
      case 'bounce':
        // A guest's choice of bounce-outs: applied by the runner as a tuning change, like the room theme.
        if (msg.on === 0 || msg.on === 1) emit('bounceOuts', { on: msg.on === 1 });
        break;
      case 'style':
        // A guest's choice of view: validated here, applied by the runner as its own would be.
        if (validStyle(msg.style)) emit('style', { style: msg.style });
        break;
      case 'again':
        // A second press, or one that crossed the host's own restart, is stale: the guest is on an
        // old match, so it is shown the present one.
        if (msg.e === epoch) again({ game: msg.game, opts: msg.opts });
        else send(stateMsg());
        break;
      default:
    }
  }

  function guestMessage(msg) {
    switch (msg.t) {
      case 'cfg':
        if (!finite(msg.W, msg.H, msg.G)) break;
        // The view is only a picture: taken at once, not held for an idle table.
        if (validStyle(msg.style) && msg.style !== style) {
          style = msg.style;
          emit('style', { style });
        }
        if (sameCfg(msg, msg.tuning)) {
          if (finite(msg.era)) era = msg.era;
        } else {
          cfgHeld.push(msg);
          applyHeldCfg(false);
        }
        break;
      case 'state':
        receiveState(msg);
        break;
      case 'throw': {
        // The host's dart: fly the same one, if this copy stands where the host's did.
        const t = cleanThrow(msg);
        if (
          t && msg.e === epoch && msg.n === match.count && msg.c === era &&
          phase === 'throw' && match.turn === 0 && !flight && !pendingState && !spin
        ) {
          startFlight(t, 0, msg.n, false);
        } else if (msg.e > epoch || msg.n > match.count) {
          askForSync(clock());
        }
        break;
      }
      case 'set':
        if (validSet(msg.set) && (typeof msg.e !== 'number' || msg.e >= epoch) && msg.seat === 0 && sets[0] !== msg.set) {
          sets[0] = msg.set;
          emit('set', { seat: 0, set: msg.set });
        }
        break;
      case 'calib':
        calibOn = !!msg.on;
        emit('calib', { on: calibOn });
        break;
      default:
    }
  }

  function askForSync(now) {
    if (now - lastSyncAt < SYNC_EVERY_MS / 2) return;
    lastSyncAt = now;
    send({ t: 'sync' });
  }

  /** Guest: take the host's new board or tuning when the table is idle (or at once, before a state). */
  function applyHeldCfg(all) {
    while (cfgHeld.length) {
      if (!all && (flight || (phase !== 'throw' && phase !== 'over'))) return;
      const m = cfgHeld.shift();
      if (all && cfgHeld.length) continue; // only the newest matters once the state replaces everything
      if (!sameCfg(m, m.tuning)) applyCfg({ W: m.W, H: m.H, G: m.G }, m.tuning, m.era);
      else if (finite(m.era)) era = m.era;
    }
  }

  /** A dart entry from a `state`, or null if it is not one. */
  function cleanDart(d, i) {
    if (!d || typeof d !== 'object' || !finite(d.x, d.y, d.seed) || !isSeat(d.seat) || !validSet(d.set)) return null;
    const h = d.hit;
    const ok = plain(h) && typeof h.ring === 'string' && typeof h.label === 'string' && finite(h.n, h.mult, h.score);
    return {
      x: d.x, y: d.y, seat: d.seat, set: d.set, seed: d.seed, bounce: !!d.bounce, off: !!d.off,
      hit: ok ? { ring: h.ring, n: h.n, mult: h.mult, score: h.score, label: h.label } : missHit(), i,
    };
  }

  /**
   * Guest: a `state` from the host. It is taken at once, with two exceptions while a dart is in the
   * air here. The state that scores that dart (its count is ahead of the dart's) waits for it to
   * land, at most STATE_HOLD_MS, so nothing visibly snaps. And a state the host sent before it heard
   * of this device's own dart (its answer to a `sync`, say: same match, same count, no refusal) is
   * dropped: taking it would pull the dart out of the air and let a second one be thrown. The host's
   * answer to the throw itself follows, a result or a state marked `refused`.
   */
  function receiveState(msg) {
    if (!okState(msg) || msg.epoch < epoch) return;
    const rx = clock();
    if (flight && msg.epoch === epoch && !msg.refused && finite(msg.match.count)) {
      if (msg.match.count > flight.n) {
        pendingState = { msg, at: pendingState ? pendingState.at : rx, rx };
        return;
      }
      if (flight.seat === ownSeat && msg.match.count === flight.n) return;
    }
    adopt(msg, rx);
  }

  /** Guest: take the host's full state (a result, a new match, a join, a refusal). `rx` is when it arrived. */
  function adopt(msg, rx = clock()) {
    const now = clock();
    const was = {
      phase, epoch, turn: match.turn, spin: spin !== null, pull: pull !== null, flight: flight ? flight.n : -1, heard,
    };
    pendingState = null;
    waitFrom = 0;
    applyHeldCfg(true);
    match.setState(msg.match);
    // A set chosen here may still be on its way to the host.
    if (Array.isArray(msg.sets) && validSet(msg.sets[0]) && validSet(msg.sets[1])) {
      const before = sets;
      sets = [msg.sets[0], msg.sets[1]];
      if (ownSet !== null && sets[ownSeat] !== ownSet) {
        sets[ownSeat] = ownSet;
        send({ t: 'set', e: msg.epoch, seat: ownSeat, set: ownSet });
      }
      for (const s of [0, 1]) if (sets[s] !== before[s]) emit('set', { seat: s, set: sets[s] });
    }
    if (msg.epoch !== epoch) lastN = 0;
    epoch = msg.epoch;
    era = finite(msg.era) ? msg.era : era;
    phase = msg.phase;
    facing = turns && finite(msg.facing) ? msg.facing : 0;
    last = plain(msg.last) && finite(msg.last.n) ? { ...msg.last } : null;
    darts = [];
    for (const d of msg.darts.slice(0, 3)) {
      const c = cleanDart(d, darts.length);
      if (c) darts.push(c);
    }
    remoteAim = null;
    const calibWas = calibOn;
    calibOn = !!msg.calib;
    if (calibOn !== calibWas) emit('calib', { on: calibOn });

    // The host's dart in the air (a join, or a refusal while it flies), or none.
    flight = null;
    const f = msg.flight;
    if (phase === 'fly' && plain(f) && finite(f.x0, f.y0, f.x, f.y, f.dur, f.seed, f.set, f.elapsed, f.n) && isSeat(f.seat)) {
      flight = {
        x0: f.x0, y0: f.y0, x: f.x, y: f.y, dur: clamp(f.dur, 1, 5000), seat: f.seat,
        set: clamp(Math.round(f.set), 0, SETS - 1), seed: f.seed, n: f.n, t0: rx - f.elapsed,
      };
    }
    // A finger holding a dart is cancelled only when this state makes the hold wrong: a new match,
    // another thrower up, a dart just thrown, the board gone over, the seam target.
    if (msg.epoch !== was.epoch || match.turn !== was.turn || was.phase === 'fly' || phase === 'over' || phase === 'fly' || (calibOn && !calibWas)) {
      emit('cancelInput');
    }

    const p = msg.pull;
    if (phase === 'pull' && plain(p) && finite(p.elapsed, p.dur) && p.dur > 0 && p.dur <= 10000) {
      pull = { t0: rx - p.elapsed, dur: p.dur };
    } else {
      pull = null;
    }
    const s = msg.spin;
    if (turns && (phase === 'spin' || (phase === 'pull' && plain(s) && finite(s.from, s.to, s.dur, s.elapsed)))) {
      const from = plain(s) && finite(s.from) ? s.from : angleFor(facing);
      // `elapsed` already leaves out the host's half-round-trip delay (see stateMsg), so the guest
      // starts when the host does. Negative: the table has not started to turn yet.
      const elapsed = plain(s) && finite(s.elapsed) ? s.elapsed : 0;
      spin = {
        from, to: plain(s) && finite(s.to) ? s.to : from + Math.PI, startMs: rx - elapsed,
        durMs: plain(s) && finite(s.dur) && s.dur > 0 ? s.dur : SPIN_MS, delay: 0,
      };
      lane.startSpin(spin.from, spin.to, spin.startMs, spin.durMs);
    } else {
      spin = null;
      lane.setAngle(angleFor(facing));
    }

    // The events the host raised, from what the state says changed.
    const key = visitKey();
    if (epoch !== was.epoch) emit('restart');
    const fresh = !!last && last.n > lastN;
    if (fresh && (was.heard || phase === 'pull' || phase === 'spin' || phase === 'over')) emit('result', last);
    if (last) lastN = Math.max(lastN, last.n);
    if (was.pull && !pull && done.pulled !== key) {
      done.pulled = key;
      emit('pulled');
    }
    if (pull && done.pull !== key) {
      done.pull = key;
      emit('pull', { durMs: pull.dur, delayMs: Math.max(0, pull.t0 - now) });
    }
    if (spin && done.spin !== key) {
      done.spin = key;
      emit('spin', { durMs: spin.durMs, delayMs: Math.max(0, spin.startMs - now) });
    }
    if (flight && was.flight !== flight.n) emit('throw', { seat: flight.seat, local: false, flight });
    heard = true;
    pullTick(now); // whatever the host had finished already
    if (phase === 'over' && was.phase !== 'over') {
      emit('over', { winner: match.winner, tie: match.tie, scores: [match.scores[0], match.scores[1]] });
    } else if (phase === 'throw' && (was.phase === 'pull' || was.phase === 'spin' || epoch !== was.epoch || (was.heard && match.turn !== was.turn))) {
      emit('turn', { seat: match.turn });
    }
    emit('adopt');
  }

  function guestTick(now) {
    if (cfgHeld.length) applyHeldCfg(false);
    if (pendingState && (!flight || now - pendingState.at >= STATE_HOLD_MS)) {
      if (flight) landFlight(now); // the dart lands (and is heard) before the state replaces the board
      const p = pendingState;
      adopt(p.msg, p.rx);
    }
    // Landed or pulled with no word from the host: it may have been lost.
    const waiting = !pendingState && ((phase === 'fly' && !flight) || (phase === 'pull' && !pull));
    if (!waiting) {
      waitFrom = 0;
    } else if (!waitFrom) {
      waitFrom = now;
    } else if (now - waitFrom >= SYNC_AFTER_MS && now - lastSyncAt >= SYNC_EVERY_MS) {
      lastSyncAt = now;
      send({ t: 'sync' });
    }
    // A throw and its state may both have been lost: the guest would wait for a turn that is not
    // coming. So may a rematch or a new board while it sits on a finished match. A long silence is
    // worth one question, whatever the table is doing.
    if (peerHere() && now - Math.max(heardAt, lastSyncAt) >= IDLE_SYNC_MS) {
      lastSyncAt = now;
      send({ t: 'sync' });
    }
  }

  // -------------------------------------------------------------------------
  // Loop

  function tick(now) {
    if (!finite(now)) return;
    lastTick = now;
    if (flight && now >= flight.t0 + flight.dur) landFlight(now);
    if (remoteAim && now - remoteAimAt >= AIM_STALE_MS) remoteAim = null;
    if (authority) {
      // Only an idle table takes a new board or tuning (a dart in the air is never rebuilt under).
      if (wantCfg && (phase === 'throw' || phase === 'over') && !flight && !spin) {
        const w = wantCfg;
        wantCfg = null;
        if (!sameCfg(w.cfg, w.tuning)) {
          applyCfg(w.cfg, w.tuning);
          send(cfgMsg());
        }
      }
    } else {
      guestTick(now);
    }
    // The table first: when both end in one tick the throw phase starts from the pull's end.
    spinTick(now);
    pullTick(now);
  }

  return {
    mode,
    match,
    lane,
    players,
    turns,
    botSeat,
    get cfg() {
      return cfg;
    },
    get tuning() {
      return tuning;
    },
    get geo() {
      return geo;
    },
    get epoch() {
      return epoch;
    },
    /** The view in use: 0 Classic, 1 First person (an index into STYLES). */
    get style() {
      return style;
    },
    get era() {
      return era;
    },
    get phase() {
      return phase;
    },
    get facing() {
      return facing;
    },
    /** The table is turning right now (the early turn counts from its start, not from the result). */
    get spinning() {
      return spin !== null && lastTick >= spin.startMs;
    },
    /** A turn is planned (it may not have started: it waits TURN_LEAD_MS after the result) or under way. */
    get turnPending() {
      return spin !== null;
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
    /** This visit's darts in the board, oldest first (see CONTRACT-darts section 5). */
    get darts() {
      return darts;
    },
    /** The dart in the air, or null. */
    get flight() {
      return flight;
    },
    /** `{ t0, dur }` from the result of a visit's last dart until the darts are out, or null. */
    get pull() {
      return pull;
    },
    /** Each seat's house darts, 0..2. */
    get sets() {
      return sets;
    },
    /** The other device's aim ring, `{ x, y }`, or null. */
    get remoteAim() {
      return remoteAim;
    },
    /** The last result (the rules', plus `n`), or null. */
    get last() {
      return last;
    },
    localSeat,
    canThrow,
    throwDart,
    tick,
    again,
    onMessage,
    sync,
    stateMsg,

    /**
     * This device's aim ring, in lane px, for the other iPad: at most one message every 40 ms, and
     * always the end of the hold (`x` null). Never sent on one iPad.
     */
    aim(x, y) {
      if (solo) return;
      if (x === null || x === undefined || !finite(x, y)) {
        lastAimSent = -1e9;
        send({ t: 'aim', x: null, y: null });
        return;
      }
      const now = clock();
      if (now - lastAimSent < AIM_EVERY_MS) return;
      lastAimSent = now;
      send({ t: 'aim', x, y });
    },

    /**
     * Choose the house darts (0..2) for `seat`, in any phase. The authority sets it and tells the
     * other device; a guest sets its own copy and tells the host. False when it is not taken.
     */
    setDarts(set, seat = defaultSeat()) {
      if (!validSet(set) || !isSeat(seat) || seat >= players) return false;
      if (!solo && seat !== ownSeat) return false;
      sets[seat] = set;
      if (!authority) ownSet = set;
      emit('set', { seat, set });
      send({ t: 'set', e: epoch, seat, set });
      return true;
    },

    /** Guest: ask the host for a room theme (0..2). True when it was sent. */
    askLook(look) {
      if (mode !== 'guest' || !Number.isInteger(look) || look < 0 || look >= LOOKS.length) return false;
      return send({ t: 'look', look });
    },

    /** Guest: ask the host to turn bounce-outs on or off. True when it was sent. */
    askBounceOuts(on) {
      if (mode !== 'guest') return false;
      return send({ t: 'bounce', on: on ? 1 : 0 });
    },

    /** Guest: ask the host for a view (an index into STYLES). True when it was sent. */
    askStyle(i) {
      if (mode !== 'guest' || !validStyle(i)) return false;
      return send({ t: 'style', style: i });
    },

    /** Authority: use this view now and tell the other iPad (a `cfg` with the same world and tuning). */
    setStyle(i) {
      if (!authority || !validStyle(i)) return false;
      if (i === style) return true;
      style = i;
      if (mode === 'host') send(cfgMsg());
      return true;
    },

    /** Guest: take a `state` message kept from before the table existed. */
    applyState(msg) {
      if (mode === 'guest' && okState(msg)) adopt(msg, clock());
    },

    /** Guest: ask the host for everything (after a reconnect or coming back to the tab). */
    resync() {
      // Not under this device's own live dart: its result is on its way, and asking would only
      // bring back an older picture.
      if (mode === 'guest' && !(phase === 'fly' && flight && !pendingState)) send({ t: 'sync' });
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
     * Authority: new world or tuning, applied (and sent) once the table is idle (in 'throw' or 'over').
     * A null world keeps the one last asked for (a tuning change must not undo a waiting resize).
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

    /** Whether the other iPad has been seen to leave (host). */
    get peerAway() {
      return peerAway;
    },
  };
}
