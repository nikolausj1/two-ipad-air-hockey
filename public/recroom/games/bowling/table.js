// Bowling table: one device's copy of the game. Turn flow, the host / guest messages, the
// pinsetter's timing and the spin, with no DOM, so tools/recroom-bowling-duo-test.mjs can run two
// of them against each other under plain node.
//
// There is one ball at a time, so nothing is stamped or queued: each device runs its own copy of
// a roll from the same pins (the ball goes across the link in a `roll` message) and the host's
// count is final. The host (or the only iPad) turns the result into the match, starts the
// pinsetter and says so in a `state`; a guest adopts that whole. Both devices make the pinsetter's
// `sweep` / `rack` calls from the same plan on their own clocks, so a picture never waits on the
// link. See docs/rec-room/CONTRACT-bowling.md section 7.
//
//   const table = createBowlingTable({ mode, cfg, tuning, view, players, frames, turns, send, ... });
//   table.tick(now)            every frame (and from a timer while hidden)
//   table.roll(shot, seat)     a flick from this device
//   table.onMessage(msg)       a game message from the other device

import { createLane } from '../../lane.js';
import { createSim, DT } from './sim.js';
import { createSim as createSim3d } from './sim3d.js';
import { createMatch, DEFAULT_FRAMES } from './rules.js';
import { sanitizeTuning, BALL_COLORS, LOOKS } from './tuning.js';
import { cyclePlan, SPIN_MS } from './cycle.js';

const MAX_CATCHUP_S = 3; // longest stretch of sim time made up in one tick (the tab was hidden)
const STATE_HOLD_MS = 1500; // guest: longest a `state` waits for its own pins to rest
const SYNC_AFTER_MS = 1500; // guest: no `state` this long after its sim rested: ask
const SYNC_EVERY_MS = 1000; // ...and again this often
const SPIN_DELAY_MAX_MS = 150;
/**
 * When a counted ball ends the bowler's frame, the table starts to turn this long after the count
 * (plus the host's half round trip on two iPads) while the pinsetter is still working.
 * CONTRACT-bowling section 17.4.
 */
export const TURN_LEAD_MS = 900;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const defaultNow = () => performance.now();
const finite = (...ns) => ns.every((n) => typeof n === 'number' && Number.isFinite(n));

/**
 * @param {object} o
 * @param {'solo'|'host'|'guest'} o.mode
 * @param {{W:number,H:number,G:number}} o.cfg the world (a guest passes the host's)
 * @param {object} [o.tuning]
 * @param {{w:number,h:number}} [o.view] this screen, CSS px
 * @param {number} [o.players] 1 or 2 (two iPads: always 2)
 * @param {number} [o.frames] 5 or 10
 * @param {number|null} [o.botSeat] the computer's seat (kept; the runner plays it)
 * @param {boolean} [o.turns] the table turns to face each bowler (two iPads, pass and play)
 * @param {(msg: object) => boolean} [o.send] to the other device
 * @param {() => number|null} [o.rtt] round trip to the other device, ms
 * @param {() => boolean} [o.peerPresent]
 * @param {() => number} [o.random]
 * @param {() => number} [o.now] the clock `tick` is driven by
 * @param {(type: string, data?: object) => void} [o.on] events, see CONTRACT-bowling section 7
 */
export function createBowlingTable(o) {
  const mode = o.mode === 'host' || o.mode === 'guest' ? o.mode : 'solo';
  const solo = mode === 'solo';
  const authority = mode !== 'guest';
  const ownSeat = mode === 'guest' ? 1 : 0;
  const players = solo && o.players !== 2 ? 1 : 2;
  const turns = players === 2 && (o.turns === undefined ? !solo : !!o.turns);
  const botSeat = solo && players === 2 && o.botSeat === 1 ? 1 : null;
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
  // The lane's style (CONTRACT-scenes section 7): 0 the classic sim, 1 the 3D one (sim3d.js, real
  // pins). The host's choice on two iPads; changing it starts a fresh game (setStyle).
  let style = o.style === 1 ? 1 : 0;
  const makeSim = () => (style === 1 ? createSim3d : createSim)(cfg, tuning);
  let sim = makeSim();
  // The host's first bowler is drawn at random; a guest's copy is replaced by the host's state.
  const match = createMatch({
    players,
    frames: o.frames === 5 ? 5 : DEFAULT_FRAMES,
    firstSeat: mode === 'host' && random() < 0.5 ? 1 : 0,
  });
  /** The table angle when `seat` bowls: seat 1 faces from the other end. Never turns without `turns`. */
  const angleFor = (seat) => (turns && seat === 1 ? Math.PI : 0);

  let phase = 'roll'; // 'roll' | 'run' | 'cycle' | 'spin' | 'over'
  let facing = turns ? match.turn : 0; // the seat the table faces
  lane.setAngle(angleFor(facing));
  let epoch = 0; // counts matches on this table
  let era = 0; // counts the lane / tuning changes, so a throw made on the old lane is refused
  let last = null; // the last result (plus `gutter` and `n`, the delivery's number)
  let lastN = 0; // the `n` of the last result this device has raised `result` for
  let cycle = null; // { kind, plan, t0 } while the pinsetter works
  let cyc = { cleared: false, set: false }; // the pinsetter's calls made so far this cycle
  let spin = null; // { from, to, startMs, durMs } while the table is turning
  let calibOn = false;
  let wantCfg = null; // authority: { cfg, tuning } asked for; applied when idle
  let cfgHeld = []; // guest: `cfg` messages waiting for an idle table
  let pendingState = null; // guest: { msg, at, rx } a `state` waiting for the local pins to rest
  let peerAway = false;
  let runInfo = null; // { seat, foul, gutter, before } for the ball in flight
  let runN = -1; // match.count when the ball in flight was thrown
  let acc = 0; // sim time owed, seconds
  let waitFrom = 0; // guest: since when it has been waiting for a `state`
  let lastSyncAt = -1e9;
  let ownColor = null; // guest: the colour its player chose, kept across adoptions
  let lastTick = clock();

  const localSeat = () => ownSeat;
  const defaultSeat = () => (solo ? match.turn : ownSeat);

  // -------------------------------------------------------------------------
  // Geometry and tuning

  /** A message's lane style: 1 for the 3D lane, anything else the classic one. */
  const styleOf = (m) => (m && m.style === 1 ? 1 : 0);

  const sameCfg = (c, t) =>
    c.W === cfg.W && c.H === cfg.H && c.G === cfg.G && JSON.stringify(sanitizeTuning(t)) === JSON.stringify(tuning);

  function applyCfg(newCfg, newTuning, newEra, newStyle) {
    cfg = { W: newCfg.W, H: newCfg.H, G: newCfg.G };
    tuning = sanitizeTuning(newTuning);
    lane.setConfig(cfg);
    lane.setView(mode, vw, vh);
    if (newStyle !== undefined && newStyle !== style) {
      // Other physics: a new sim (racked), on the new lane. The host's state follows at once.
      style = newStyle;
      sim = makeSim();
    } else {
      sim.setConfig(cfg, tuning);
    }
    era = finite(newEra) ? newEra : era + 1;
    emit('cfg');
  }

  const cfgMsg = () => ({ t: 'cfg', game: 'bowling', W: cfg.W, H: cfg.H, G: cfg.G, tuning, era, style });

  /**
   * The whole table as the host sees it now. `cycle` carries which of the pinsetter's two calls the
   * host has made already (the sim in `sim` has them).
   */
  function stateMsg() {
    const now = clock();
    return {
      t: 'state',
      epoch,
      era,
      style,
      phase,
      facing,
      match: match.getState(),
      sim: sim.getState(),
      last: last ? { ...last } : null,
      cycle: cycle
        ? { kind: cycle.kind, elapsed: now - cycle.t0, cleared: cyc.cleared, set: cyc.set }
        : null,
      // `elapsed` is measured from the host's planned start without its half-round-trip delay, so a
      // guest that sets it off at `rx - elapsed` starts when the host does (negative: not yet).
      spin: spin ? { from: spin.from, to: spin.to, elapsed: now - spin.startMs + spin.delay, dur: spin.durMs } : null,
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
  // A roll

  /** May this device throw for `seat` now? */
  function canRoll(seat = defaultSeat()) {
    if (phase !== 'roll' || calibOn || match.over) return false;
    if (seat !== 0 && seat !== 1) return false;
    if (match.turn !== seat) return false;
    if (solo) return true; // the runner keeps a finger off the computer's turn
    if (seat !== ownSeat || pendingState) return false;
    if (mode === 'guest' && !peerHere()) return false;
    return true;
  }

  /** A ball index a message may carry: an integer 0..5. Missing is fine (the seat's own ball). */
  const validBall = (b) => Number.isInteger(b) && b >= 0 && b < BALL_COLORS;
  const okBall = (b) => b === undefined || validBall(b);

  /** Put the ball in this device's sim and start running it. Null when the sim will not take it. */
  function startBall(s, seat, local) {
    // The seat's ball is `match.colors[seat]`. A roll that came over the link says which one (`b`):
    // it is set before the shot, so both sims roll the same ball.
    if (!local && validBall(s.b)) match.setColor(seat, s.b);
    const before = sim.standing();
    const ball = sim.shoot({ x: s.x, y: s.y, vx: s.vx, vy: s.vy, spin: finite(s.spin) ? s.spin : 0, ball: match.colors[seat] });
    if (!ball) return null;
    runInfo = { seat, foul: !!s.foul, gutter: false, before };
    runN = match.count;
    phase = 'run';
    acc = 0;
    waitFrom = 0;
    emit('roll', { seat, local });
    if (runInfo && runInfo.foul) emit('foul', { seat });
    return ball;
  }

  /**
   * A flick from this device. The ball is in this device's sim before this returns; the other
   * device is told, and the host's count is final.
   */
  function roll(shot, seat = defaultSeat()) {
    if (!shot || !finite(shot.x, shot.y, shot.vx, shot.vy)) return null;
    if (!canRoll(seat)) {
      // Only the missing host is worth a word: the rest is the player's own business.
      if (mode === 'guest' && !peerHere() && phase === 'roll' && match.turn === ownSeat && seat === ownSeat) {
        emit('notice', { text: 'Not connected to the other iPad yet.' });
      }
      return null;
    }
    const n = match.count;
    const ball = startBall(shot, seat, true);
    if (!ball) return null;
    send({
      t: 'roll', e: epoch, c: era, n,
      x: shot.x, y: shot.y, vx: shot.vx, vy: shot.vy, spin: finite(shot.spin) ? shot.spin : 0, foul: !!shot.foul,
      b: match.colors[seat],
    });
    return ball;
  }

  /** Step the sim in real time while it moves, and pass its events on. */
  function runSim(now) {
    while (acc >= DT && sim.moving) {
      acc -= DT;
      const evs = sim.step();
      const seat = runInfo ? runInfo.seat : match.turn;
      for (let i = 0; i < evs.length; i++) {
        const e = evs[i];
        if (e.type === 'gutter' && runInfo) runInfo.gutter = true;
        emit(e.type, { ...e, seat });
      }
    }
    if (!sim.moving) {
      acc = 0;
      if (authority) finishRoll(now);
      else if (!waitFrom) waitFrom = now;
    }
  }

  /** Authority: everything is still. Count the pins, score the ball, start the pinsetter. */
  function finishRoll(now) {
    const info = runInfo;
    runInfo = null;
    const up = sim.standing();
    let fell = 0;
    if (info) for (const id of info.before) if (up.indexOf(id) < 0) fell++;
    const res = match.roll(fell, info ? info.foul : false);
    if (!res) {
      phase = 'roll';
      return;
    }
    last = { ...res, gutter: !!(info && info.gutter), n: match.count };
    // A foul on a first ball is re-racked by the rules (`rerack`); a foul can end no other frame
    // with pins that fell still to be put back, so the sweep is all a spare cycle needs.
    const kind = res.rerack || up.length === 0 ? 'rack' : 'spare';
    emit('result', last);
    lastN = last.n;
    startCycle(kind, now);
    emit('cycle', { kind, plan: cycle.plan });
    // The frame is over and the other bowler is up: the table starts to turn while the pins are set.
    if (turns && !match.over && facing !== match.turn) {
      const d = spinDelay();
      beginSpin(now + TURN_LEAD_MS + d, d);
    }
    send(stateMsg());
  }

  // -------------------------------------------------------------------------
  // The pinsetter

  function startCycle(kind, now) {
    const plan = cyclePlan(kind);
    cycle = { kind: plan.kind, plan, t0: now };
    cyc = { cleared: false, set: false };
    phase = 'cycle';
  }

  /**
   * Make the pinsetter's calls that are due, in order: the sweep at `clearAt`, then the new pins at
   * `downAt` (a rack cycle only). A tab that comes back late makes both.
   */
  function cycleTick(now) {
    if (!cycle) return;
    const el = now - cycle.t0;
    const p = cycle.plan;
    if (!cyc.cleared && el >= p.clearAt) {
      sim.sweep();
      cyc.cleared = true;
      emit('cleared');
    }
    const sets = cycle.kind === 'rack';
    if (sets && cyc.cleared && !cyc.set && el >= p.downAt) {
      sim.rack();
      cyc.set = true;
      emit('set');
    }
    if (el >= p.total && (cyc.cleared || !sets || cyc.set)) endCycle(now);
  }

  function endCycle(now) {
    cycle = null;
    if (!authority) {
      waitFrom = now; // the host's `state` is due
      return;
    }
    if (match.over) {
      phase = 'over';
      send(stateMsg());
      emit('over', { winner: match.winner, tie: match.tie, scores: [match.scores[0], match.scores[1]] });
      return;
    }
    if (spin) {
      // The pinsetter is done before the table is (only a slow link or a very short plan).
      phase = 'spin';
      send(stateMsg());
    } else {
      phase = 'roll';
      send(stateMsg());
      emit('turn', { seat: match.turn });
    }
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
    emit('spin', { durMs: SPIN_MS, delayMs: Math.max(0, startMs - clock()) });
  }

  function spinTick(now) {
    if (!spin) return;
    const going = lane.tickSpin(now);
    if (!going && now >= spin.startMs + spin.durMs) {
      spin = null;
      facing = turns ? match.turn : 0;
      lane.setAngle(angleFor(facing));
      // While the pinsetter still works the table only faces the new bowler; the roll phase
      // starts when both are done.
      if (phase === 'spin') {
        phase = 'roll';
        emit('turn', { seat: match.turn });
      }
    }
  }

  // -------------------------------------------------------------------------
  // A new match

  /**
   * Either device may ask; the authority does it. The seat that bowled second goes first.
   * @param {{frames?: number}} [opts]
   */
  function again(opts) {
    const frames = opts && (opts.frames === 5 || opts.frames === 10) ? opts.frames : undefined;
    if (!authority) {
      send({ t: 'again', e: epoch, frames });
      return;
    }
    const now = clock();
    epoch += 1;
    sim.clear();
    sim.rack();
    acc = 0;
    spin = null;
    cycle = null;
    cyc = { cleared: false, set: false };
    last = null;
    lastN = 0;
    runInfo = null;
    runN = -1;
    emit('cancelInput');
    match.reset({ firstSeat: players === 2 ? 1 - match.first : 0, frames: frames !== undefined ? frames : match.frames });
    emit('restart');
    if (turns && facing !== match.turn) {
      phase = 'spin';
      const d = spinDelay();
      beginSpin(now + d, d);
    } else {
      phase = 'roll';
      lane.setAngle(angleFor(facing));
    }
    send(stateMsg());
    if (phase === 'roll') emit('turn', { seat: match.turn });
  }

  // -------------------------------------------------------------------------
  // Messages

  function onMessage(msg) {
    if (!msg || typeof msg.t !== 'string') return;
    if (mode === 'host') hostMessage(msg);
    else if (mode === 'guest') guestMessage(msg);
  }

  const validShot = (m) => finite(m.x, m.y, m.vx, m.vy);

  function hostMessage(msg) {
    switch (msg.t) {
      case 'sync':
        sync();
        break;
      case 'roll':
        // Only the guest's own turn, in this match, at this count, on this lane. Anything else is
        // put right with the whole state, and the guest's ball goes back to its hand.
        if (
          !validShot(msg) || !okBall(msg.b) || msg.e !== epoch || msg.n !== match.count || msg.c !== era ||
          phase !== 'roll' || match.turn !== 1 || match.over || calibOn
        ) {
          send(stateMsg());
          break;
        }
        startBall(msg, 1, false);
        break;
      case 'ball':
        if (msg.seat === 1 && finite(msg.c)) {
          const before = match.colors[1];
          match.setColor(1, msg.c);
          if (match.colors[1] !== before) emit('ball', { seat: 1, c: match.colors[1] });
        }
        break;
      case 'look':
        // A guest's choice of lane theme: validated here, applied by the runner as its own would be
        // (it owns the saved tuning), which then sends the new lane to both tables.
        if (Number.isInteger(msg.look) && msg.look >= 0 && msg.look < LOOKS.length) emit('look', { look: msg.look });
        break;
      case 'style':
        // A guest asks for the other lane (CONTRACT-scenes 7.1): the runner applies it as its own
        // choice, which starts a fresh game on both tables.
        if (msg.style === 0 || msg.style === 1) emit('style', { style: msg.style });
        break;
      case 'again':
        // A second press, or one that crossed the host's own restart, is stale.
        if (msg.e === epoch) again({ frames: msg.frames });
        break;
      default:
    }
  }

  function guestMessage(msg) {
    switch (msg.t) {
      case 'cfg':
        if (sameCfg(msg, msg.tuning) && styleOf(msg) === style) {
          if (finite(msg.era)) era = msg.era;
        } else {
          cfgHeld.push(msg);
          applyHeldCfg(false);
        }
        break;
      case 'state':
        receiveState(msg);
        break;
      case 'roll':
        // The host's ball: run the same one, if this copy stands where the host's did.
        if (
          validShot(msg) && okBall(msg.b) && msg.e === epoch && msg.n === match.count && msg.c === era &&
          phase === 'roll' && match.turn === 0 && !sim.moving && !pendingState
        ) {
          startBall(msg, 0, false);
        } else if (msg.e > epoch || msg.n > match.count) {
          askForSync(clock());
        }
        break;
      case 'ball':
        if (finite(msg.c) && (typeof msg.e !== 'number' || msg.e >= epoch) && msg.seat !== ownSeat && (msg.seat === 0 || msg.seat === 1)) {
          match.setColor(msg.seat, msg.c);
          emit('ball', { seat: msg.seat, c: match.colors[msg.seat] });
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

  /** Guest: take the host's new lane or tuning when the table is idle (or at once, before a state). */
  function applyHeldCfg(all) {
    while (cfgHeld.length) {
      if (!all && (sim.moving || (phase !== 'roll' && phase !== 'over'))) return;
      const m = cfgHeld.shift();
      if (all && cfgHeld.length) continue; // only the newest matters once the state replaces everything
      if (!sameCfg(m, m.tuning) || styleOf(m) !== style) applyCfg({ W: m.W, H: m.H, G: m.G }, m.tuning, m.era, styleOf(m));
      else if (finite(m.era)) era = m.era;
    }
  }

  /**
   * Guest: a `state` from the host. It is taken at once, except the state that scores a ball this
   * device is still running (its count is ahead of that ball's): that waits for the pins to rest,
   * at most STATE_HOLD_MS, so nothing visibly snaps.
   */
  function receiveState(msg) {
    if (!msg || !msg.sim || !msg.match) return;
    if (typeof msg.epoch === 'number' && msg.epoch < epoch) return;
    const rx = clock();
    if (
      sim.moving && msg.epoch === epoch && (msg.phase === 'cycle' || msg.phase === 'over') &&
      msg.match.count > runN
    ) {
      pendingState = { msg, at: pendingState ? pendingState.at : rx, rx };
      return;
    }
    adopt(msg, rx);
  }

  /** Guest: take the host's full state (a result, a new match, a join, a refusal). `rx` is when it arrived. */
  function adopt(msg, rx = clock()) {
    const now = clock();
    const was = { phase, epoch, turn: match.turn, spin: spin !== null };
    pendingState = null;
    waitFrom = 0;
    applyHeldCfg(true);
    // A state from the other lane (its `cfg` was lost): the host's style wins, so its state fits.
    if (msg.style !== undefined && styleOf(msg) !== style) applyCfg(cfg, tuning, msg.era, styleOf(msg));
    sim.setState(msg.sim);
    match.setState(msg.match);
    // A colour chosen here may still be on its way to the host.
    if (ownColor !== null && match.colors[ownSeat] !== ownColor) {
      match.setColor(ownSeat, ownColor);
      send({ t: 'ball', e: msg.epoch, seat: ownSeat, c: ownColor });
    }
    if (msg.epoch !== epoch) lastN = 0;
    epoch = msg.epoch;
    era = finite(msg.era) ? msg.era : era;
    phase = msg.phase;
    facing = turns && finite(msg.facing) ? msg.facing : 0;
    last = msg.last ? { ...msg.last } : null;
    runInfo = null;
    runN = match.count;
    acc = 0;
    const calibWas = calibOn;
    calibOn = !!msg.calib;
    if (calibOn !== calibWas) emit('calib', { on: calibOn });
    // A finger holding a ball is cancelled only when this state makes the hold wrong: a new match,
    // another bowler up, a ball just thrown, the table gone over, the calibration target. The
    // host's state at the end of the pinsetter's cycle leaves a bowler who already has a ball alone.
    if (msg.epoch !== was.epoch || match.turn !== was.turn || was.phase === 'run' || phase === 'over' || phase === 'run' || (calibOn && !calibWas)) {
      emit('cancelInput');
    }

    const c = msg.cycle;
    if (c && phase === 'cycle') {
      const plan = cyclePlan(c.kind);
      cycle = { kind: plan.kind, plan, t0: rx - Math.max(0, c.elapsed) };
      cyc = { cleared: !!c.cleared, set: !!c.set };
    } else {
      cycle = null;
      cyc = { cleared: false, set: false };
    }
    const s = msg.spin;
    if (turns && (phase === 'spin' || phase === 'cycle') && (phase === 'spin' || (s && finite(s.from, s.to, s.dur)))) {
      const from = s ? s.from : angleFor(facing);
      // `elapsed` already leaves out the host's half-round-trip delay (see stateMsg), so the guest
      // starts when the host does. Negative: the table has not started to turn yet (the early turn
      // waits TURN_LEAD_MS after the count).
      const elapsed = s && finite(s.elapsed) ? s.elapsed : 0;
      spin = { from, to: s ? s.to : from + Math.PI, startMs: rx - elapsed, durMs: s ? s.dur : SPIN_MS, delay: 0 };
      lane.startSpin(spin.from, spin.to, spin.startMs, spin.durMs);
    } else {
      spin = null;
      lane.setAngle(angleFor(facing));
    }

    // The events the host raised, from what the state says changed.
    if (epoch !== was.epoch) emit('restart');
    const fresh = !!last && last.n !== lastN;
    if (phase === 'cycle' && fresh) emit('result', last);
    if (last) lastN = last.n;
    if (cycle && (was.phase !== 'cycle' || fresh)) emit('cycle', { kind: cycle.kind, plan: cycle.plan });
    if (spin && !was.spin) emit('spin', { durMs: spin.durMs, delayMs: Math.max(0, spin.startMs - now) });
    cycleTick(now); // whatever the host had not yet done and is already due
    if (phase === 'over' && was.phase !== 'over') {
      emit('over', { winner: match.winner, tie: match.tie, scores: [match.scores[0], match.scores[1]] });
    } else if (phase === 'roll' && (was.phase !== 'roll' || epoch !== was.epoch)) {
      emit('turn', { seat: match.turn });
    }
    emit('adopt');
  }

  function guestTick(now) {
    if (cfgHeld.length) applyHeldCfg(false);
    if (pendingState && (!sim.moving || now - pendingState.at >= STATE_HOLD_MS)) adopt(pendingState.msg, pendingState.rx);
    // Resting with no word from the host: it may have been lost.
    const waiting = !pendingState && ((phase === 'run' && !sim.moving) || (phase === 'cycle' && !cycle));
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

    if (phase === 'run') {
      acc += dt;
      runSim(now);
    }
    if (authority) {
      // Only an idle table takes a new lane or tuning (a throw in flight is never rebuilt under).
      if (wantCfg && (phase === 'roll' || phase === 'over') && !sim.moving && !spin) {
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
    // The table first: when both end in one tick the roll phase starts from the pinsetter's end.
    spinTick(now);
    if (phase === 'cycle') cycleTick(now);
  }

  return {
    mode,
    /** The sim in use: sim.js, or sim3d.js on the 3D lane. A new object when the style changes. */
    get sim() {
      return sim;
    },
    /** The lane style in use: 0 classic, 1 3D. */
    get style() {
      return style;
    },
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
    get epoch() {
      return epoch;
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
    /** The table is turning right now (the early turn counts from its start, not from the count). */
    get spinning() {
      return spin !== null && lastTick >= spin.startMs;
    },
    /** A turn is planned (it may not have started: it waits TURN_LEAD_MS after the count) or under way. */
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
    /** `null`, or `{ kind, plan, t0 }` from the result until the plan's `total` has passed. */
    get cycle() {
      return cycle;
    },
    /** The last result (see `match.roll`, plus `gutter` and `n`), or null. */
    get last() {
      return last;
    },
    localSeat,
    canRoll,
    roll,
    tick,
    again,
    onMessage,
    sync,
    stateMsg,

    /**
     * Choose a ball colour (0..5) for `seat`, in any phase. The authority sets it and tells the
     * other device; a guest sets its own copy and tells the host. False when it is not this
     * device's seat to set.
     */
    setBall(colour, seat = defaultSeat()) {
      if (!finite(colour) || (seat !== 0 && seat !== 1)) return false;
      if (!solo && seat !== ownSeat) return false;
      if (seat === 1 && players === 1) return false;
      match.setColor(seat, colour);
      const c = match.colors[seat];
      if (!authority) ownColor = c;
      emit('ball', { seat, c });
      send({ t: 'ball', e: epoch, seat, c });
      return true;
    },

    /**
     * The lane style (0 classic, 1 3D). The authority changes it at once and starts a fresh game on
     * both tables; a guest asks the host. True when it was done or asked.
     */
    setStyle(v) {
      const s = v === 1 ? 1 : 0;
      if (!authority) return send({ t: 'style', style: s });
      if (s === style) return true;
      applyCfg(cfg, tuning, undefined, s);
      send(cfgMsg());
      again();
      return true;
    },

    /** Guest: ask the host for a lane theme (0..2). True when it was sent. */
    askLook(look) {
      if (mode !== 'guest' || !Number.isInteger(look) || look < 0 || look >= LOOKS.length) return false;
      return send({ t: 'look', look });
    },

    /** Guest: take a `state` message kept from before the table existed. */
    applyState(msg) {
      if (msg && msg.sim && msg.match) adopt(msg, clock());
    },

    /** Guest: ask the host for everything (after a reconnect or coming back to the tab). */
    resync() {
      // Not under this device's own live ball: its result is on its way, and asking would only
      // bring back an older picture.
      if (mode === 'guest' && !(phase === 'run' && sim.moving && !pendingState)) send({ t: 'sync' });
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
     * Authority: new world or tuning, applied (and sent) once the table is idle (in 'roll' or 'over').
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

    /** Host: show or hide the seam target on both screens. While it shows nobody can roll. */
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
