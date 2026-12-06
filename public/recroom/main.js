// Rec Room: table shuffleboard across two iPads (or one, passed between two players).
//
// This file is the wiring. The parts live elsewhere (see docs/rec-room/CONTRACT.md):
//   lobby.js   pairing, and the transport it hands over
//   table.js   this device's copy of the game: turn flow, host/guest messages, spin
//   lane.js    lane <-> room <-> screen mapping and the table spin
//   turns.js   whose turn, which phase
//   flick.js   finger -> shot
//   hud.js     scoreboard, round summary, match-over card
//   games/shuffleboard/sim.js, view.js   physics and drawing, in lane coordinates
//   games/shuffleboard/rules.js          scoring, hammer, match
//
// Everything that needs the screen is here; everything that decides the game is
// in table.js, which has no DOM and is tested headless.

import { createLobby } from './lobby.js';
import { createTable } from './table.js';
import { PHASE } from './turns.js';
import { createFlick, bindFlickPointer } from './flick.js';
import { TUNING, TUNING_META, sanitizeTuning } from './tuning.js';
import { createView, GHOST_MS } from './games/shuffleboard/view.js';
import { PUCKS_EACH, DEFAULT_TARGET } from './games/shuffleboard/rules.js';
import { createHud } from './hud.js';

const APP_ID = 'rec-room';
const SETTINGS_KEY = 'recRoom.settings.v1';
const TUNING_KEY = 'recRoom.tuning.v1';
const PX_PER_MM = 132 / 25.4; // iPad CSS pixels per millimetre
const GAP_MIN = 0;
const GAP_MAX = 60;

const $ = (id) => document.getElementById(id);
const canvas = $('lane');
const ctx = canvas.getContext('2d');
const el = {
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

let session = null; // { mode, transport, code, gapMm, target } from the lobby
let running = false;
let tuning = loadTuning();
let table = null; // this device's copy of the game (table.js)
let view = null;
let flick = null;
let unbindPointer = null;

let cw = 0; // canvas size, CSS px
let ch = 0;
let dpr = 1;

let laneRect = { x: 0, y: 0, w: 1, h: 1 }; // where the lane is on this screen, CSS px
let menuOpen = false;
let raf = 0;
let timer = 0;

// A guest can receive these before the lobby says "start".
let lastCfgMsg = null;
let lastStateMsg = null;

const isAuthority = () => session && session.mode !== 'guest';
const isSolo = () => session && session.mode === 'solo';

const hud = createHud();
hud.onAgain = () => again();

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
      if (lastStateMsg) table.applyState(lastStateMsg);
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
  if (s.mode === 'host') table.sync();
}

function build(newCfg, newTuning) {
  tuning = newTuning;
  table = createTable({
    mode: session.mode,
    cfg: newCfg,
    tuning,
    target: session.target || DEFAULT_TARGET,
    view: { w: cw, h: ch },
    send,
    rtt: () => (session && session.transport ? session.transport.rtt : null),
    peerPresent: () => !!(session && session.transport && session.transport.peerPresent),
    ghostMs: GHOST_MS,
    on: onTableEvent,
  });
  view = createView({ geo: table.sim.geo, tuning: table.tuning });
  flick = createFlick({
    geo: table.sim.geo,
    tuning: table.tuning,
    onHold: (x, y) => table.hold(x, y),
    onShot: (shot) => table.fire(shot),
    onCancel: () => table.holdOff(),
  });
  unbindPointer = bindFlickPointer(canvas, table.lane, flick);
  measureLane();

  running = true;
  toast('');
  show(el.btnMenu, true);
  show(el.mClear, true);
  show(el.mTune, isAuthority());
  show(el.mGap, session.mode === 'host');
  if (el.mCode) el.mCode.textContent = session.code ? `Table ${session.code}` : 'One iPad';
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(frame);
  clearInterval(timer);
  timer = setInterval(backgroundTick, 250);
  requestWakeLock();
  window.__rr = {
    table,
    sim: table.sim,
    turns: table.turns,
    match: table.match,
    lane: table.lane,
    flick,
    session,
    fire: (shot, seat) => table.fire(shot, seat),
    again,
    get tuning() { return table.tuning; },
    get cfg() { return table.cfg; },
    get summary() { return table.summary; },
    get epoch() { return table.epoch; },
  };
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
  table = null;
  lastCfgMsg = null;
  lastStateMsg = null;
  closeMenu();
  show(el.tune, false);
  show(el.calib, false);
  show(el.btnMenu, false);
  hud.hide();
  toast('');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  releaseWakeLock();
  lobby.show(message || '');
}

/** What the table reports: see CONTRACT 18. */
function onTableEvent(type, data) {
  switch (type) {
    case 'cfg':
      // New geometry or tuning (the guest gets its tuning from the host).
      if (flick) flick.setGeo(table.sim.geo, table.tuning);
      if (view) view.setGeo(table.sim.geo, table.tuning);
      measureLane();
      break;
    case 'cancelInput':
      if (flick && flick.held) flick.cancel();
      break;
    case 'notice':
      toast(data.text);
      break;
    default:
  }
}

/** Where the lane sits on this screen, for the scoreboard's layout. */
function measureLane() {
  if (!table) return;
  if (isSolo()) {
    const c = table.cfg;
    const k = table.lane.scale;
    const w = c.W * k;
    const h = (2 * c.H + c.G) * k;
    laneRect = { x: (cw - w) / 2, y: (ch - h) / 2, w, h };
  } else {
    laneRect = { x: 0, y: 0, w: cw, h: ch };
  }
}

// ---------------------------------------------------------------------------
// Messages

function onPeer(ev) {
  if (!running) return;
  if (ev === 'left') {
    toast('The other iPad dropped off. Waiting for it to come back…', 0);
    return;
  }
  toast(ev === 'rejoined' ? 'The other iPad is back.' : '');
  table.onPeer(ev);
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
      if (lastStateMsg) table.applyState(lastStateMsg);
    }
    return;
  }
  if (msg.t === 'bye') {
    if (session.mode === 'guest') stop('The host closed the table.');
    else toast(`The other iPad left. Table ${session.code} is still open.`, 0);
    return;
  }
  table.onMessage(msg);
}

/** A new match on the same table. Either device may ask; the host does it. */
function again(opts) {
  if (running) table.again(opts);
}

// ---------------------------------------------------------------------------
// Loop

function tick(now) {
  table.tick(now);
  flick.enabled = !menuOpen && !table.calibOn && table.canShoot(table.localSeat());
}

function frame(now) {
  if (!running) return;
  raf = requestAnimationFrame(frame);
  tick(now);
  draw(now);
  updateHud();
}

/** Keeps the host deciding when its tab is hidden and frames have stopped. */
function backgroundTick() {
  if (!running) return;
  const now = performance.now();
  if (now - table.lastTick > 200) tick(now);
}

function draw(now) {
  const { lane, sim, turns } = table;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#16130f';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  lane.applyLaneTransform(ctx, dpr);
  const ghosts = table.ghosts;
  for (const g of ghosts) g.ageMs = now - g.t0;
  // Undo the table's turn (and the guest's flipped view) so labels read upright here.
  const upright = -(lane.angle + (session.mode === 'guest' ? Math.PI : 0));
  view.draw(ctx, {
    pucks: sim.pucks,
    hand: turns.phase === PHASE.AIM ? table.hand : null,
    turn: turns.turn,
    phase: turns.phase,
    nowMs: now,
    upright,
    // On one iPad each counted puck gets a second label, for the player at the top edge.
    upright2: isSolo() ? upright + Math.PI : undefined,
    summary: turns.phase === PHASE.PAUSE ? table.summary : null,
    ghosts,
  });

  if (table.calibOn) drawCalib();
}

/** A ring and a cross centred on the seam. They line up when the gap is right. */
function drawCalib() {
  const cfg = table.cfg;
  table.lane.applyRoomTransform(ctx, dpr);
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

/** The one line of text that says what is happening. */
function messageText() {
  const { turns, match } = table;
  const ph = turns.phase;
  if (table.calibOn) return session.mode === 'host' ? 'Line up the ring across both iPads' : 'The host is lining up the seam';
  if (ph === PHASE.OVER) return '';
  if (ph === PHASE.PAUSE) return `Round ${match.round} scored`;
  if (ph === PHASE.SPIN) return 'Table turning';
  const seat = turns.turn;
  const fresh = ph === PHASE.AIM && match.left[0] === PUCKS_EACH && match.left[1] === PUCKS_EACH;
  if (isSolo()) {
    if (fresh) return `Round ${match.round} · Player ${seat + 1} shoots first`;
    return ph === PHASE.AIM ? `Player ${seat + 1}: flick a puck` : `Player ${seat + 1}`;
  }
  const mine = seat === table.localSeat();
  if (fresh) return `Round ${match.round} · ${mine ? 'you shoot' : 'they shoot'} first`;
  if (mine) return ph === PHASE.AIM ? 'Your turn: flick a puck' : 'Your shot';
  return 'Other player’s turn';
}

const hudModel = { scores: [0, 0], left: [0, 0] };
function updateHud() {
  const { turns, match } = table;
  const ph = turns.phase;
  const m = hudModel;
  m.mode = isSolo() ? 'solo' : 'duo';
  m.seat = session.mode === 'guest' ? 1 : 0;
  m.scores[0] = match.scores[0];
  m.scores[1] = match.scores[1];
  m.left[0] = match.left[0];
  m.left[1] = match.left[1];
  m.pucksEach = PUCKS_EACH;
  m.round = match.round;
  m.target = match.target;
  m.turn = ph === PHASE.SPIN ? turns.next : turns.turn;
  m.hammer = match.hammer;
  m.message = messageText();
  // On one iPad the second player sits at the top edge, so turn the text to them.
  m.flip = isSolo() && turns.turn === 1 && ph !== PHASE.SPIN;
  m.summary = ph === PHASE.PAUSE && table.summary ? table.summary : null;
  m.over = ph === PHASE.OVER ? match : null;
  m.laneRect = laneRect;
  hud.update(m);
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
  if (running && window.confirm('Start a new match? The score goes back to 0.')) again();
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
  table.setCalib(on);
  show(el.calib, on);
  el.calibValue.textContent = `${session.gapMm} mm`;
}

function adjustGap(delta) {
  if (!running || session.mode !== 'host') return;
  session.gapMm = clamp(Math.round(session.gapMm + delta), GAP_MIN, GAP_MAX);
  el.calibValue.textContent = `${session.gapMm} mm`;
  if (lobby.settings) {
    lobby.settings.gap = session.gapMm;
    lobby.saveSettings();
  }
  table.requestCfg(ownCfg(), tuning);
}

el.calibMinus.addEventListener('click', () => adjustGap(-1));
el.calibPlus.addEventListener('click', () => adjustGap(1));
el.calibDone.addEventListener('click', () => setCalib(false));

function pushTuning() {
  saveTuning();
  if (running && isAuthority()) table.requestCfg(ownCfg(), tuning);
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
    table.setView(cw, ch);
    measureLane();
    if (isAuthority()) table.requestCfg(ownCfg(), tuning); // the world is the host's screen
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
    if (table) table.resync();
  }
});

measure();
