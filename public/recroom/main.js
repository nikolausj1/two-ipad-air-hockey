// Rec Room, M1 prototype: flick a puck across two iPads, watch the table spin.
//
// This file is the wiring. The parts live elsewhere (see docs/rec-room/CONTRACT.md):
//   lobby.js   pairing, and the transport it hands over
//   lane.js    lane <-> room <-> screen mapping and the table spin
//   turns.js   whose turn, which phase
//   flick.js   finger -> shot
//   games/shuffleboard/sim.js, view.js   physics and drawing, in lane coordinates
//
// Authority: the host iPad (or the only iPad) owns the turn state and the
// settled puck positions. A shot starts at once on the shooter's own device;
// the other device starts it when the `shot` message arrives. Both run the same
// fixed-step sim, and the host's `settled` state is adopted by the guest once
// its own copy has stopped, so in normal play nothing visibly snaps.

import { createLobby } from './lobby.js';
import { createLane } from './lane.js';
import { createTurns, PHASE } from './turns.js';
import { createFlick, bindFlickPointer } from './flick.js';
import { TUNING, TUNING_META, sanitizeTuning } from './tuning.js';
import { createSim, DT } from './games/shuffleboard/sim.js';
import { createView } from './games/shuffleboard/view.js';

const APP_ID = 'rec-room';
const SETTINGS_KEY = 'recRoom.settings.v1';
const TUNING_KEY = 'recRoom.tuning.v1';
const PX_PER_MM = 132 / 25.4; // iPad CSS pixels per millimetre
const GAP_MIN = 0;
const GAP_MAX = 60;

const HOLD_SEND_MS = 33; // at most 30 hold messages a second
const PAUSE_MS = 1500; // round over: how long the full table is shown before it clears
const SETTLE_WAIT_MS = 600; // guest: longest wait for its own sim before taking the host's result
const RESYNC_MS = 3000; // guest: no `settled` this long after its sim stopped -> ask for the state
const MAX_CATCHUP_S = 3; // longest stretch of sim time made up in one tick (tab was hidden)
const SPIN_DELAY_MAX_MS = 150;

const $ = (id) => document.getElementById(id);
const canvas = $('lane');
const ctx = canvas.getContext('2d');
const el = {
  banner: $('banner'),
  btnMenu: $('btn-menu'),
  menu: $('menu'),
  mResume: $('m-resume'),
  mClear: $('m-clear'),
  mTune: $('m-tune'),
  mGap: $('m-gap'),
  mLeave: $('m-leave'),
  mCode: $('m-code'),
  tune: $('tune'),
  calib: $('calib'),
  calibMinus: $('calib-minus'),
  calibValue: $('calib-value'),
  calibPlus: $('calib-plus'),
  calibDone: $('calib-done'),
  toast: $('toast'),
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const show = (node, on) => node && node.classList.toggle('hidden', !on);

// ---------------------------------------------------------------------------
// State

let session = null; // { mode, transport, code, gapMm } from the lobby
let running = false;
let cfg = null; // { W, H, G }
let tuning = loadTuning();
let lane = null;
let sim = null;
let turns = null;
let view = null;
let flick = null;
let unbindPointer = null;

let cw = 0; // canvas size, CSS px
let ch = 0;
let dpr = 1;

let hand = null; // the shooter's puck before release: { owner, x, y, held }
let spin = null; // { from, to, startMs, durMs } while the table is turning
let pauseUntil = 0; // host: when the round-over pause ends
let pending = null; // guest: { msg, at } a `settled` waiting for the local sim to stop
let early = null; // a remote shot that arrived while this table was still turning
let cfgDirty = false; // host and solo: gap, size or tuning changed; applied when nothing is moving
let cfgHeld = null; // guest: a `cfg` that arrived while its pucks were still moving
let idleSince = 0; // guest: when its sim stopped while still in MOVING
let acc = 0; // sim time owed, seconds
let lastTick = 0;
let lastHoldSent = 0;
let calibOn = false;
let menuOpen = false;
let raf = 0;
let timer = 0;

// A guest can receive these before the lobby says "start".
let lastCfgMsg = null;
let lastStateMsg = null;

const isAuthority = () => session && session.mode !== 'guest';
const isSolo = () => session && session.mode === 'solo';
/** The seat this device may shoot for right now. */
const localSeat = () => (isSolo() ? turns.turn : session.mode === 'host' ? 0 : 1);

// ---------------------------------------------------------------------------
// Tuning storage

function loadTuning() {
  try {
    return sanitizeTuning(JSON.parse(localStorage.getItem(TUNING_KEY)));
  } catch {
    return sanitizeTuning(null);
  }
}

function saveTuning() {
  try {
    localStorage.setItem(TUNING_KEY, JSON.stringify(tuning));
  } catch {
    /* private mode: tuning lasts for this page view */
  }
}

// ---------------------------------------------------------------------------
// Lobby and transport

const lobby = createLobby({
  appId: APP_ID,
  settingsKey: SETTINGS_KEY,
  handlers: { onMessage, onPeer, onState },
  onStart: start,
});

function send(msg) {
  return !!(session && session.transport && session.transport.send(msg));
}

function measure() {
  cw = Math.max(1, Math.round(window.innerWidth));
  ch = Math.max(1, Math.round(window.innerHeight));
  dpr = Math.min(3, window.devicePixelRatio || 1);
  canvas.width = Math.round(cw * dpr);
  canvas.height = Math.round(ch * dpr);
  // Pin the CSS size to the numbers the lane maths uses, whatever the layout viewport says.
  canvas.style.width = `${cw}px`;
  canvas.style.height = `${ch}px`;
}

/** The world as this device defines it (host and solo only). */
function ownCfg() {
  const G = isSolo() ? 0 : Math.round(clamp(session.gapMm, GAP_MIN, GAP_MAX) * PX_PER_MM);
  return { W: cw, H: ch, G };
}

function start(s) {
  session = s;
  measure();
  if (s.mode === 'guest') {
    // The host answers `sync` with cfg and state. It may also have sent them
    // already, before the lobby finished. (Not named `hello`: the transport
    // keeps `hello`, `welcome` and `full` for its own handshake.)
    send({ t: 'sync' });
    if (lastCfgMsg) {
      build({ W: lastCfgMsg.W, H: lastCfgMsg.H, G: lastCfgMsg.G }, sanitizeTuning(lastCfgMsg.tuning));
      if (lastStateMsg) applyState(lastStateMsg);
    } else {
      toast('Waiting for the host iPad…', 0);
      show(el.btnMenu, true); // so there is a way out if the host never answers
      show(el.mClear, false);
      show(el.mTune, false);
      show(el.mGap, false);
      if (el.mCode) el.mCode.textContent = s.code ? `Table ${s.code}` : '';
    }
    return;
  }
  build(ownCfg(), tuning);
  if (s.mode === 'host') sync();
}

function build(newCfg, newTuning) {
  cfg = newCfg;
  tuning = newTuning;
  lane = createLane(cfg);
  lane.setView(session.mode, cw, ch);
  sim = createSim(cfg, tuning);
  turns = createTurns({ shotsPerRound: tuning.shotsPerRound, firstSeat: 0 });
  view = createView({ geo: sim.geo, tuning });
  flick = createFlick({ geo: sim.geo, tuning, onHold, onShot, onCancel });
  unbindPointer = bindFlickPointer(canvas, lane, flick);
  lane.setAngle(turns.angleFor(turns.turn));
  spin = null;
  pending = null;
  early = null;
  cfgDirty = false;
  cfgHeld = null;
  pauseUntil = 0;
  idleSince = 0;
  acc = 0;
  calibOn = false;
  homeHand();

  running = true;
  toast('');
  show(el.btnMenu, true);
  show(el.banner, true);
  show(el.mClear, true);
  show(el.mTune, isAuthority());
  show(el.mGap, session.mode === 'host');
  if (el.mCode) el.mCode.textContent = session.code ? `Table ${session.code}` : 'One iPad';
  lastTick = performance.now();
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(frame);
  clearInterval(timer);
  timer = setInterval(backgroundTick, 250);
  requestWakeLock();
  window.__rr = { sim, turns, lane, flick, session, get tuning() { return tuning; }, get cfg() { return cfg; }, fire };
}

function stop(message) {
  running = false;
  cancelAnimationFrame(raf);
  clearInterval(timer);
  if (unbindPointer) unbindPointer();
  unbindPointer = null;
  if (session && session.transport) {
    try {
      session.transport.leave();
    } catch {
      /* already gone */
    }
  }
  session = null;
  lastCfgMsg = null;
  lastStateMsg = null;
  closeMenu();
  show(el.tune, false);
  show(el.calib, false);
  show(el.btnMenu, false);
  show(el.banner, false);
  toast('');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  releaseWakeLock();
  lobby.show(message || '');
}

/** New geometry or tuning on a running game. Pucks keep their lane positions. */
function applyCfg(newCfg, newTuning) {
  cfg = newCfg;
  tuning = newTuning;
  lane.setConfig(cfg);
  lane.setView(session.mode, cw, ch);
  sim.setConfig(cfg, tuning);
  flick.setGeo(sim.geo, tuning);
  view.setGeo(sim.geo, tuning);
  turns.setShotsPerRound(tuning.shotsPerRound);
  if (hand && !hand.held) homeHand();
}

// ---------------------------------------------------------------------------
// Messages

const cfgMsg = () => ({ t: 'cfg', W: cfg.W, H: cfg.H, G: cfg.G, tuning });

function stateMsg() {
  const now = performance.now();
  return {
    t: 'state',
    turns: turns.getState(),
    sim: sim.getState(),
    spin: spin ? { from: spin.from, to: spin.to, elapsed: now - spin.startMs, dur: spin.durMs } : null,
    calib: calibOn ? 1 : 0,
  };
}

/** Host: bring the guest fully up to date. */
function sync() {
  if (!running || session.mode !== 'host') return;
  send(cfgMsg());
  send(stateMsg());
}

function onPeer(ev) {
  if (!running) return;
  if (ev === 'left') {
    toast('The other iPad dropped off. Waiting for it to come back…', 0);
    return;
  }
  toast(ev === 'rejoined' ? 'The other iPad is back.' : '');
  if (session.mode === 'host') sync();
  else send({ t: 'sync' });
}

function onState(st) {
  if (!running || isSolo()) return;
  if (st === 'reconnecting') toast('Reconnecting…', 0);
  else if (st === 'open') toast('');
  else if (st === 'closed') stop('The table was closed.');
}

function onMessage(msg) {
  if (!msg || typeof msg.t !== 'string') return;
  // Before the lobby hands over, only remember what a guest will need.
  if (!running) {
    if (msg.t === 'bye' && session && session.mode === 'guest') return stop('The host closed the table.');
    if (msg.t === 'cfg') lastCfgMsg = msg;
    else if (msg.t === 'state') lastStateMsg = msg;
    if (session && session.mode === 'guest' && msg.t === 'cfg') {
      build({ W: msg.W, H: msg.H, G: msg.G }, sanitizeTuning(msg.tuning));
      if (lastStateMsg) applyState(lastStateMsg);
    }
    return;
  }
  if (session.mode === 'host') hostMessage(msg);
  else if (session.mode === 'guest') guestMessage(msg);
}

function hostMessage(msg) {
  switch (msg.t) {
    case 'sync':
      sync();
      break;
    case 'bye':
      toast(`The other iPad left. Table ${session.code} is still open.`, 0);
      break;
    case 'hold':
      remoteHold(msg, 1);
      break;
    case 'shot':
      if (!validShot(msg)) break;
      if (remoteShot(msg, 1)) break;
      send(stateMsg()); // not the guest's turn: it rolls back to what is true
      break;
    case 'clear':
      clearTable();
      break;
    default:
  }
}

function guestMessage(msg) {
  switch (msg.t) {
    case 'cfg':
      lastCfgMsg = msg;
      // Changing friction under a moving puck would pull the two sims apart.
      if (sim.moving) cfgHeld = msg;
      else applyCfg({ W: msg.W, H: msg.H, G: msg.G }, sanitizeTuning(msg.tuning));
      break;
    case 'state':
      applyState(msg);
      break;
    case 'hold':
      remoteHold(msg, 0);
      break;
    case 'shot':
      if (validShot(msg)) remoteShot(msg, 0);
      break;
    case 'settled':
      pending = { msg, at: performance.now() };
      break;
    case 'calib':
      calibOn = !!msg.on;
      break;
    case 'bye':
      stop('The host closed the table.');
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
  if (turns.canShoot(seat)) {
    turns.onShot();
    sim.shoot({ owner: seat, x: msg.x, y: msg.y, vx: msg.vx, vy: msg.vy });
    hand = null;
    acc = 0;
    idleSince = 0;
    return true;
  }
  if (turns.phase === PHASE.SPIN && turns.turn === 1 - seat) {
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

/** Guest: take the host's full state (join, rejoin, rejected shot, clear). */
function applyState(msg) {
  if (!running) {
    lastStateMsg = msg;
    return;
  }
  const now = performance.now();
  pending = null;
  early = null;
  idleSince = 0;
  acc = 0;
  if (cfgHeld) {
    const m = cfgHeld;
    cfgHeld = null;
    applyCfg({ W: m.W, H: m.H, G: m.G }, sanitizeTuning(m.tuning));
  }
  sim.setState(msg.sim);
  turns.setState(msg.turns);
  calibOn = !!msg.calib;
  if (flick.held) flick.cancel();
  if (turns.phase === PHASE.SPIN) {
    const s = msg.spin;
    const from = s ? s.from : turns.angleFor(turns.turn);
    spin = { from, to: s ? s.to : from + Math.PI, startMs: now - (s ? s.elapsed : 0), durMs: s ? s.dur : tuning.spinMs };
    lane.startSpin(spin.from, spin.to, spin.startMs, spin.durMs);
  } else {
    spin = null;
    lane.setAngle(turns.angleFor(turns.turn));
  }
  homeHand();
}

/** Guest: the host's rest positions after a shot, then the spin. */
function applySettled(msg) {
  pending = null;
  early = null;
  idleSince = 0;
  acc = 0;
  sim.setState(msg.sim);
  turns.setState(msg.turns);
  hand = null;
  if (turns.phase === PHASE.SPIN) beginSpin(performance.now());
}

// ---------------------------------------------------------------------------
// Turn flow

function homeHand() {
  if (!turns || turns.phase !== PHASE.AIM) {
    hand = null;
    return;
  }
  hand = { owner: turns.turn, x: sim.geo.homeX, y: sim.geo.homeY, held: false };
}

function onHold(x, y) {
  if (!hand) homeHand();
  if (!hand) return;
  hand.x = x;
  hand.y = y;
  hand.held = true;
  const now = performance.now();
  if (!isSolo() && now - lastHoldSent >= HOLD_SEND_MS) {
    lastHoldSent = now;
    send({ t: 'hold', x, y });
  }
}

function onCancel() {
  homeHand();
  if (!isSolo()) send({ t: 'hold', off: 1 });
}

function onShot(shot) {
  fire(shot);
}

/** A shot from this device. It starts here at once; the other device is told. */
function fire(shot) {
  const seat = localSeat();
  if (!turns.canShoot(seat)) return false;
  if (session.mode === 'guest' && !session.transport.peerPresent) {
    // The host would never hear of it. Keep the puck in hand.
    homeHand();
    toast('Not connected to the other iPad yet.');
    return false;
  }
  turns.onShot();
  sim.shoot({ owner: seat, x: shot.x, y: shot.y, vx: shot.vx, vy: shot.vy });
  hand = null;
  acc = 0;
  idleSince = 0;
  if (!isSolo()) send({ t: 'shot', n: turns.shot, x: shot.x, y: shot.y, vx: shot.vx, vy: shot.vy });
  return true;
}

function beginSpin(startMs) {
  const from = turns.angleFor(turns.turn);
  spin = { from, to: from + Math.PI, startMs, durMs: tuning.spinMs };
  lane.startSpin(spin.from, spin.to, spin.startMs, spin.durMs);
}

/** Host and solo: the half round trip, so both tables start turning together. */
function spinDelay() {
  if (session.mode !== 'host') return 0;
  const rtt = session.transport.rtt;
  return rtt == null ? 0 : clamp(rtt / 2, 0, SPIN_DELAY_MAX_MS);
}

function authorityTick(now) {
  if (cfgDirty && turns.phase !== PHASE.MOVING) {
    cfgDirty = false;
    applyCfg(ownCfg(), tuning);
    send(cfgMsg());
  }
  if (turns.phase === PHASE.MOVING && !sim.moving) {
    sim.settle();
    const { roundOver } = turns.onSettled();
    if (roundOver) {
      pauseUntil = now + PAUSE_MS;
      send({ t: 'settled', turns: turns.getState(), sim: sim.getState(), delay: 0 });
    } else {
      const delay = spinDelay();
      send({ t: 'settled', turns: turns.getState(), sim: sim.getState(), delay });
      beginSpin(now + delay);
    }
  } else if (turns.phase === PHASE.PAUSE && now >= pauseUntil) {
    sim.clear();
    turns.onPauseDone();
    const delay = spinDelay();
    send({ t: 'settled', turns: turns.getState(), sim: sim.getState(), delay });
    beginSpin(now + delay);
  }
}

function guestTick(now) {
  if (cfgHeld && !sim.moving) {
    const m = cfgHeld;
    cfgHeld = null;
    applyCfg({ W: m.W, H: m.H, G: m.G }, sanitizeTuning(m.tuning));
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

function clearTable() {
  if (!isAuthority()) {
    send({ t: 'clear' });
    return;
  }
  if (turns.phase !== PHASE.AIM) {
    toast('Wait for the pucks to stop.');
    return;
  }
  sim.clear();
  turns.setState({ ...turns.getState(), shot: 0 });
  if (flick.held) flick.cancel();
  homeHand();
  send(stateMsg());
}

// ---------------------------------------------------------------------------
// Loop

function tick(now) {
  let dt = (now - lastTick) / 1000;
  lastTick = now;
  if (!(dt > 0)) dt = 0;
  if (dt > MAX_CATCHUP_S) dt = MAX_CATCHUP_S;

  if (sim.moving) {
    acc += dt;
    while (acc >= DT) {
      sim.step();
      acc -= DT;
      if (!sim.moving) {
        acc = 0;
        break;
      }
    }
  } else {
    acc = 0;
  }

  if (isAuthority()) authorityTick(now);
  else guestTick(now);

  if (spin) {
    const going = lane.tickSpin(now);
    if (!going && now >= spin.startMs + spin.durMs) {
      spin = null;
      turns.onSpinDone();
      lane.setAngle(turns.angleFor(turns.turn));
      homeHand();
      if (early) {
        const e = early;
        early = null;
        if (!remoteShot(e.msg, e.seat) && session.mode === 'host') send(stateMsg());
      }
    }
  }

  flick.enabled = !menuOpen && !calibOn && turns.canShoot(localSeat());
}

function frame(now) {
  if (!running) return;
  raf = requestAnimationFrame(frame);
  tick(now);
  draw(now);
  updateBanner();
}

/** Keeps the host deciding when its tab is hidden and frames have stopped. */
function backgroundTick() {
  if (!running) return;
  const now = performance.now();
  if (now - lastTick > 200) tick(now);
}

function draw(now) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#16130f';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  lane.applyLaneTransform(ctx, dpr);
  view.draw(ctx, {
    pucks: sim.pucks,
    hand: turns.phase === PHASE.AIM ? hand : null,
    turn: turns.turn,
    phase: turns.phase,
    nowMs: now,
  });

  if (calibOn) drawCalib();
}

/** A ring and a cross centred on the seam. They line up when the gap is right. */
function drawCalib() {
  lane.applyRoomTransform(ctx, dpr);
  const cx = cfg.W / 2;
  const cy = (2 * cfg.H + cfg.G) / 2;
  const r = cfg.W * 0.32;
  ctx.lineWidth = Math.max(3, cfg.W * 0.008);
  ctx.strokeStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.moveTo(cx - r * 1.3, cy - r * 1.3);
  ctx.lineTo(cx + r * 1.3, cy + r * 1.3);
  ctx.moveTo(cx + r * 1.3, cy - r * 1.3);
  ctx.lineTo(cx - r * 1.3, cy + r * 1.3);
  ctx.stroke();
}

let bannerText = '';
let bannerFlip = false;
function updateBanner() {
  let text;
  const seat = turns.turn;
  if (calibOn) text = session.mode === 'host' ? 'Line up the ring across both iPads' : 'The host is lining up the seam';
  else if (turns.phase === PHASE.SPIN) text = 'Table turning';
  else if (turns.phase === PHASE.PAUSE) text = 'Round over. Clearing the table';
  else if (isSolo()) text = `Player ${seat + 1}${turns.phase === PHASE.AIM ? ': flick a puck' : ''}`;
  else if (seat === localSeat()) text = turns.phase === PHASE.AIM ? 'Your turn: flick a puck' : 'Your shot';
  else text = 'Other player’s turn';
  // On one iPad the second player sits at the top edge, so turn the text to them.
  const flip = isSolo() && seat === 1 && turns.phase !== PHASE.SPIN;
  if (text !== bannerText) {
    bannerText = text;
    el.banner.textContent = text;
  }
  if (flip !== bannerFlip) {
    bannerFlip = flip;
    el.banner.classList.toggle('flip', flip);
  }
}

// ---------------------------------------------------------------------------
// Menu, tuning panel, seam calibration

function openMenu() {
  menuOpen = true;
  if (flick && flick.held) flick.cancel();
  show(el.menu, true);
}

function closeMenu() {
  menuOpen = false;
  show(el.menu, false);
}

el.btnMenu.addEventListener('click', openMenu);
el.mResume.addEventListener('click', closeMenu);
el.mClear.addEventListener('click', () => {
  closeMenu();
  if (running) clearTable();
});
el.mLeave.addEventListener('click', () => {
  send({ t: 'bye' });
  stop('');
});
el.mTune.addEventListener('click', () => {
  closeMenu();
  buildTunePanel();
  show(el.tune, true);
});
el.mGap.addEventListener('click', () => {
  closeMenu();
  setCalib(true);
});

function setCalib(on) {
  if (!running || session.mode !== 'host') return;
  calibOn = on;
  if (on && flick.held) flick.cancel();
  show(el.calib, on);
  el.calibValue.textContent = `${session.gapMm} mm`;
  send({ t: 'calib', on: on ? 1 : 0 });
}

function adjustGap(delta) {
  if (!running || session.mode !== 'host') return;
  session.gapMm = clamp(Math.round(session.gapMm + delta), GAP_MIN, GAP_MAX);
  el.calibValue.textContent = `${session.gapMm} mm`;
  if (lobby.settings) {
    lobby.settings.gap = session.gapMm;
    lobby.saveSettings();
  }
  cfgDirty = true;
}

el.calibMinus.addEventListener('click', () => adjustGap(-1));
el.calibPlus.addEventListener('click', () => adjustGap(1));
el.calibDone.addEventListener('click', () => setCalib(false));

function pushTuning() {
  saveTuning();
  if (running) cfgDirty = true;
}

function buildTunePanel() {
  const box = el.tune;
  box.textContent = '';
  const head = document.createElement('div');
  head.className = 'tune-head';
  const title = document.createElement('h2');
  title.textContent = 'Tuning';
  const close = document.createElement('button');
  close.type = 'button';
  close.id = 'tune-close';
  close.className = 'btn';
  close.textContent = 'Close';
  close.addEventListener('click', () => show(box, false));
  head.append(title);
  box.append(head);

  for (const m of TUNING_META) {
    const row = document.createElement('div');
    row.className = 'tune-row';
    const name = document.createElement('label');
    name.textContent = m.label || m.key;
    const input = document.createElement('input');
    input.type = 'range';
    input.min = m.min;
    input.max = m.max;
    input.step = m.step;
    input.value = tuning[m.key];
    const out = document.createElement('span');
    out.className = 'value';
    out.textContent = String(tuning[m.key]);
    input.addEventListener('input', () => {
      tuning = sanitizeTuning({ ...tuning, [m.key]: Number(input.value) });
      out.textContent = String(tuning[m.key]);
      pushTuning();
    });
    row.append(name, input, out);
    box.append(row);
  }

  const foot = document.createElement('div');
  foot.className = 'tune-foot';
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'btn';
  reset.textContent = 'Reset to defaults';
  reset.addEventListener('click', () => {
    tuning = sanitizeTuning({ ...TUNING });
    pushTuning();
    buildTunePanel();
  });
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'btn';
  copy.textContent = 'Copy values';
  copy.addEventListener('click', async () => {
    const text = JSON.stringify(tuning);
    try {
      await navigator.clipboard.writeText(text);
      toast('Tuning copied. Paste it into the chat.');
    } catch {
      window.prompt('Copy these tuning values', text);
    }
  });
  foot.append(reset, copy);
  box.append(foot, close);
}

// ---------------------------------------------------------------------------
// Toast, resize, wake lock

let toastTimer = 0;
/** One line at the bottom. `ms` 0 keeps it until the next call; '' hides it. */
function toast(text, ms = 2600) {
  clearTimeout(toastTimer);
  if (!el.toast) return;
  el.toast.textContent = text || ''; // the stylesheet hides it while empty
  if (text && ms > 0) toastTimer = setTimeout(() => toast(''), ms);
}

let resizeTimer = 0;
function onResize() {
  // Rotation reports the new size late, and Safari fires several of these in a row.
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const w0 = cw;
    const h0 = ch;
    measure();
    if (!running || (cw === w0 && ch === h0)) return;
    lane.setView(session.mode, cw, ch);
    if (session.mode !== 'guest') cfgDirty = true; // the world is the host's screen
  }, 150);
}
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', onResize);

// iPad Safari: no pinch zoom, no double-tap zoom, no long-press menu.
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());
document.addEventListener('contextmenu', (e) => e.preventDefault());

let wakeLock = null;
async function requestWakeLock() {
  try {
    if (!wakeLock && navigator.wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => {
        wakeLock = null;
      });
    }
  } catch {
    /* not allowed right now; tried again when the page is shown */
  }
}
function releaseWakeLock() {
  try {
    if (wakeLock) wakeLock.release();
  } catch {
    /* ignore */
  }
  wakeLock = null;
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && running) {
    requestWakeLock();
    if (session.mode === 'guest') send({ t: 'sync' });
  }
});

measure();
