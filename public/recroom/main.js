// Rec Room: table games across two iPads (or one). This file starts the game
// the lobby names in `session.game`.
//
// Shuffleboard is wired here directly. The parts live elsewhere (see docs/rec-room/CONTRACT.md):
//   lobby.js   pairing, and the transport it hands over
//   table.js   this device's copy of the game: turn flow, host/guest messages, spin
//   lane.js    lane <-> room <-> screen mapping and the table spin
//   turns.js   whose turn, which phase
//   flick.js   finger -> shot
//   hud.js     scoreboard, round summary, match-over card
//   audio.js   synthesised sound
//   games/shuffleboard/sim.js, view.js   physics and drawing, in lane coordinates
//   games/shuffleboard/rules.js          scoring, hammer, match
//   games/shuffleboard/bot.js            the computer's shots (one iPad)
//
// Everything that needs the screen is here; everything that decides the game is
// in table.js, which has no DOM and is tested headless.
//
// The alley roller brings its own runner, games/alley/play.js (its table,
// flick, view and HUD), on one iPad or two. This file gives it the canvas, the
// frame loop, the link to the other iPad, the menu, the tuning panel, the seam
// target and the way back to the lobby. A guest learns which game it has
// joined from the host's `cfg` message. See docs/rec-room/CONTRACT-alley.md
// sections 8 and 15.
//
// Bowling has a runner of the same shape, games/bowling/play.js, started the
// same way (docs/rec-room/CONTRACT-bowling.md section 14), and so has darts,
// games/darts/play.js (docs/rec-room/CONTRACT-darts.md section 12). Cornhole
// (games/cornhole/play.js, CONTRACT-cornhole.md section 13) and the basketball
// machine (games/hoops/play.js, CONTRACT-hoops.md sections 9 and 20; on two
// iPads both players shoot at once) are runners too, each drawing on its own WebGL canvas over this one.
//
// Two iPads link once and keep the link between games (CONTRACT.md section 30):
// the lobby's room lets either iPad pick the next game, `game` starts it on both,
// `room` takes both back to the picker, and every message a game sends carries
// its number (`gm`) so one from the game before is dropped on arrival.
//
// Tickets (CONTRACT.md section 32): one booth per page (tickets/booth.js) keeps the
// stacks in the corner and tonight's and the lifetime tally. Every game's result card
// prints from it; shuffleboard's card is the HUD's, so its strips are hung here.
// Two iPads tell each other their own tally with the link message `tix`.

import { createLobby, TUNING_KEY, SCENES, STYLES, setTile, watchPictures, gameName, wayLine } from './lobby.js';
import { createTable } from './table.js';
import { PHASE } from './turns.js';
import { createFlick, bindFlickPointer } from './flick.js';
import { createWake } from './wake.js';
import { TUNING, TUNING_META, sanitizeTuning, migrateTuning, VIEWS, viewOfChoice, choiceOfView } from './tuning.js';
import { createView, GHOST_MS } from './games/shuffleboard/view.js';
import { ST, spawnAngle } from './games/shuffleboard/sim.js';
import { PUCKS_EACH, DEFAULT_TARGET, DEFAULT_RULE, RULE_NAMES, cleanRule } from './games/shuffleboard/rules.js';
import { createHud } from './hud.js';
import { createAudio } from './audio.js';
import { chooseShot } from './games/shuffleboard/bot.js';
import { createPlay as createAlleyPlay } from './games/alley/play.js';
import { createPlay as createBowlingPlay } from './games/bowling/play.js';
import { createPlay as createDartsPlay } from './games/darts/play.js';
import { createPlay as createCornholePlay } from './games/cornhole/play.js';
import { createPlay as createHoopsPlay } from './games/hoops/play.js';
import { NAME as HOOPS_NAME } from './games/hoops/name.js';
import { NAME as ALLEY_NAME } from './games/alley/name.js';
import { NAME as TT_NAME } from './games/tabletennis/name.js';
import { NAME as FB_NAME } from './games/foosball/name.js';
import { createBooth } from './tickets/booth.js';
import { payout } from './tickets/payout.js';
import { waitForTickets } from './ticketlock.js';
import { isLocked, owned as unlockOwned, setPeerOwned, onUnlockChange } from './unlock.js';

const APP_ID = 'rec-room';
const SETTINGS_KEY = 'recRoom.settings.v1';
const PX_PER_MM = 132 / 25.4; // iPad CSS pixels per millimetre
const GAP_MIN = 0;
const GAP_MAX = 60;
const BYE_FLUSH_MS = 150; // how long `bye` gets to leave before the link is dropped
const TUNE_PUSH_MS = 250; // a tuning slider must rest this long before the table is rebuilt
const KNOCK_FULL = 2500; // closing speed, px/s, of the loudest puck-to-puck knock
const BOT_SEAT = 1; // the computer shoots from the player's end: the table does not turn for it
const BOT_THINK_MIN_MS = 700; // it waits a moment before it moves, like a person
const BOT_THINK_MAX_MS = 1500;
const BOT_WIND_MS = 750; // carrying the puck across, drawing back and pushing through

const $ = (id) => document.getElementById(id);
const canvas = $('lane');
const ctx = canvas.getContext('2d');
const el = {
  btnMenu: $('btn-menu'),
  menu: $('menu'),
  mResume: $('m-resume'),
  mClear: $('m-clear'),
  mSound: $('m-sound'),
  mTune: $('m-tune'),
  mLook: $('m-look'),
  mThrow: $('m-throw'),
  mHandles: $('m-handles'),
  mMachine: $('m-machine'),
  mGap: $('m-gap'),
  mWake: $('m-wake'),
  mView: $('m-view'),
  mBounce: $('m-bounce'),
  mBest: $('m-best'),
  mChange: $('m-change'),
  mLeave: $('m-leave'),
  mCode: $('m-code'),
  mTitle: $('m-title'),
  mBody: $('m-body'),
  mMore: $('m-more'),
  mMoreGroup: $('m-more-group'),
  tune: $('tune'),
  calib: $('calib'),
  calibText: $('calib-text'),
  calibMinus: $('calib-minus'),
  calibValue: $('calib-value'),
  calibPlus: $('calib-plus'),
  calibDone: $('calib-done'),
  toast: $('toast'),
  confirm: $('confirm'),
  confirmText: $('confirm-text'),
  confirmYes: $('confirm-yes'),
  confirmNo: $('confirm-no'),
  options: $('options'),
  optTarget: $('opt-target'),
  optLevelRow: $('opt-level-row'),
  optLevel: $('opt-level'),
  optStart: $('opt-start'),
  optCancel: $('opt-cancel'),
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const show = (node, on) => node && node.classList.toggle('hidden', !on);

// ---------------------------------------------------------------------------
// State

let session = null; // { mode, transport, code, gapMm, target, game, bot } from the lobby
let running = false;
let tuning = loadTuning();
let table = null; // this device's copy of the game (table.js)
let play = null; // the runner of a game that brings its own (games/alley/play.js, games/bowling/play.js)
let view = null;
let flick = null;
let unbindPointer = null;

let cw = 0; // canvas size, CSS px
let ch = 0;
let dpr = 1;

let laneRect = { x: 0, y: 0, w: 1, h: 1 }; // where the lane is on this screen, CSS px
let menuOpen = false;
let optionsOpen = false;
let confirmYes = null; // what the open confirm sheet does on "yes", or null when it is closed
let peerSaidBye = false; // the other iPad left on purpose; its drop is not news
let leaving = false; // `bye` is on its way out; stop() follows
let leaveTimer = 0;
let tuneTimer = 0;
let view3d = null; // shuffleboard's first-person view while it is on (see "The menu's View row")
let view3dCanvas = null; // its WebGL canvas, above the shell's
let view3dMod = null; // the module, loaded the first time it is asked for
let view3dLoading = false;
let view3dBroken = false; // no WebGL2 here, or it would not build: the overhead view stays
let overModel = null; // the match-over card's texts, built once per finished match
let botPlan = null; // the computer's turn in progress: { thinkUntil, shot, t0 }
let raf = 0;
let timer = 0;

// A guest's game: the host's `state` can come before its `cfg` has been built.
let lastStateMsg = null;

// The link between two iPads, which outlives each game on it.
let gameSeq = 0; // the number of this device's game: the host counts them, a guest takes the host's
let gameLive = false; // a game is on here (a guest's: or waiting for the host's `cfg`)
let inRoom = false; // linked, between games: the lobby's room shows the games
let pendingNote = ''; // a guest's "the other iPad picked ...", shown once its game is built
/** Messages about the link itself; every other message belongs to a game. */
const LINK_MSGS = new Set(['bye', 'sync', 'room', 'pick', 'game', 'tix']);
const PICK_WAIT_MS = 4000; // a guest's "Starting…" gives up after this if the host never answers
let pickTimer = 0;

const isAuthority = () => session && session.mode !== 'guest';
const isSolo = () => session && session.mode === 'solo';
/** One iPad, one person: the other seat is the computer. */
const hasBot = () => !!(session && session.mode === 'solo' && session.bot);
/** The seat of the person at this device (pass and play: seat 0, the bottom edge). */
const mySeat = () => (session && session.mode === 'guest' ? 1 : 0);

/** The games that bring their own runner, and how each is made. */
const RUNNERS = {
  alley: createAlleyPlay,
  bowling: createBowlingPlay,
  darts: createDartsPlay,
  cornhole: createCornholePlay,
  hoops: createHoopsPlay,
  // Air Hockey's code is loaded when it is wanted (below): it counts as a runner before then, and
  // startRunner fetches it first, so this is only called once `airhockey` is set.
  airhockey: (o) => airhockey.createPlay(o),
  tabletennis: (o) => tabletennis.createPlay(o), // loaded on demand the same way
  foosball: (o) => foosball.createPlay(o), // and this one
};

// Air Hockey (CONTRACT section 46), Ping Pong (CONTRACT-tabletennis) and Foosball (CONTRACT-foosball) are
// brought in on demand, as the 3D Skee Ball machine is: the fetch starts when it is the game being set up or chosen for the table,
// and startRunner waits for it.
let airhockey = null; // games/airhockey/play.js, once loaded
let tabletennis = null; // games/tabletennis/play.js, once loaded
let foosball = null; // games/foosball/play.js, once loaded
const LAZY = {
  airhockey: { name: 'Air Hockey', fetch: () => import('./games/airhockey/play.js'), got: (m) => (airhockey = m), ready: () => !!airhockey },
  tabletennis: { name: TT_NAME, fetch: () => import('./games/tabletennis/play.js'), got: (m) => (tabletennis = m), ready: () => !!tabletennis },
  foosball: { name: FB_NAME, fetch: () => import('./games/foosball/play.js'), got: (m) => (foosball = m), ready: () => !!foosball },
};
/** Fetch an on-demand game's runner, once; a failed fetch may be tried again. */
function loadGame(game) {
  const g = LAZY[game];
  if (!g.load) {
    g.load = g.fetch().then(g.got, (err) => {
      g.load = null; // a later try may work
      throw err;
    });
  }
  return g.load;
}
/** Start the fetch without waiting on it (a failure shows when the game is started). */
function prefetchGame(game) {
  if (LAZY[game]) loadGame(game).catch(() => {});
}
/** The modes of Air Hockey a choice may name (the owner's eleven; lobby.js and the runner list the same). */
const AH_MODES = ['classic', 'bumpers', 'bombs', 'glitch', 'battle', 'twinpuck', 'movinggoals', 'blackout', 'shrinking', 'turbo', 'random'];
/** Their names, as the standalone's MODE_NAMES gives them (public/main.js). */
const AH_MODE_NAMES = { classic: 'Classic', bumpers: 'Bumpers', bombs: 'Bombs', glitch: 'Glitch', battle: 'Battle', twinpuck: 'Twin Puck', movinggoals: 'Moving Goals', blackout: 'Blackout', shrinking: 'Shrinking Rink', turbo: 'Turbo', random: 'Random' };

// Skee Ball has two machines (CONTRACT-skee3d 0): the classic one, and one in real 3D. On one device a
// person tries it from the game's menu (kept on this device). On two iPads it is the game's style
// (CONTRACT-scenes section 7): chosen on the set-up screen or in the menu, one machine for both, the
// host's choice (`session.style` 1), which the guest learns from the host's `cfg` (`style: 1`).
// Its code is loaded the first time it is asked for, so nobody else pays for it.
const MACHINE_KEY = 'recRoom.alley.machine';
let skee3d = null; // games/skee3d/play.js, once loaded
let skee3dBroken = false; // it would not load or start on this device: the classic one from now on
let playIs3d = false; // the runner on screen is the 3D machine
function machineWanted() {
  try {
    return localStorage.getItem(MACHINE_KEY) === '3d' ? '3d' : 'classic';
  } catch {
    return 'classic';
  }
}
function machineChoice(s) {
  return !!s && s.game === 'alley' && s.mode === 'solo' && !s.bot && !s.pass;
}
function wants3d(s, cfgMsg) {
  if (!s || s.game !== 'alley' || skee3dBroken) return false;
  if (s.mode === 'guest') return !!cfgMsg && cfgMsg.style === 1;
  if (s.mode === 'host') return s.style === 1;
  return machineChoice(s) && machineWanted() === '3d';
}
function loadSkee3d() {
  return import('./games/skee3d/play.js').then((m) => {
    skee3d = m;
    return m;
  });
}
// Games that are one iPad only for now: a room of two iPads never starts them.
const ONE_IPAD_ONLY = {}; // none now: the hoops machine plays on two iPads too (CONTRACT-hoops.md section 21)
/** A scene's index as it arrives over the link or from the lobby (CONTRACT-scenes): 0..2, else undefined. */
const cleanLook = (v) => (Number.isInteger(v) && v >= 0 && v <= 2 ? v : undefined);
/** A style's index the same way (CONTRACT-scenes section 7). */
const cleanStyle = cleanLook;

const audio = createAudio();
const hud = createHud();
const booth = createBooth({ audio });
// This iPad's tally goes to the other one whenever it changes (shown there as "Them").
booth.onMine(() => sendTix());
// Shuffleboard's match-over card: no new game while another player's tickets are still on a strip (CONTRACT 39.3).
waitForTickets(booth, ['hud-again', 'hud-options', 'hud-leave'].map((id) => document.getElementById(id)), {
  before: document.getElementById('hud-again'),
  pass: () => playersKind() === 'pass',
});
let shuffleTixRO = null; // watches the card's size for the paper strips
let shuffleTix = null; // shuffleboard's match-over strips: [{ seat, strip }], or null
const shuffleFacts = { hangers: [0, 0] }; // what a shuffleboard match paid for, counted as it is played
let seenOtherScreen = false; // the lobby has shown something other than Home in this page load
let lobbyAt = 'home'; // the lobby screen that is up
let lookUp = false; // a full-screen design of the games screen is up
hud.onAgain = () => again();
hud.onOptions = () => openOptions();
hud.onLeave = () => changeGame();

// ---------------------------------------------------------------------------
// Tuning storage

function loadTuning() {
  try {
    // A tuning still on the old defaults for friction and drag takes the new ones (tuning.js migrateTuning).
    return sanitizeTuning(migrateTuning(JSON.parse(localStorage.getItem(TUNING_KEY))));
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

// For testing the app's pairing in two browser tabs: `?link=fake` installs a stand-in for the
// app's native link (dev/native-link-fake.js; the app itself carries no dev/ folder). It is in
// place long before the first tap, which is when the lobby first asks for a link.
if (new URLSearchParams(location.search).get('link') === 'fake') {
  Promise.all([import('./dev/native-link-fake.js'), import('./start.js')])
    .then(([fake, start]) => {
      fake.installFakeNativeLink();
      start.initStart(); // the app's wording
    })
    .catch(() => {
      /* no stand-in here: play as a browser */
    });
}

const lobby = createLobby({
  appId: APP_ID,
  settingsKey: SETTINGS_KEY,
  handlers: { onMessage, onPeer, onState },
  onStart: start,
  onSettings: applySettings,
  onPick: pickGame,
  onRoomLeave: () => leave(),
  onScreen: lobbyScreen,
  // The games screen's other designs (CONTRACT-menu): they show tonight's count themselves, so the corner stacks go under them.
  onLook: menuLook,
  tickets: () => booth.wallet.session('me'),
  features: { bot: true },
});
applySettings();
window.__menu = lobby.looks; // for checks, like __rr

/** Sound on or off, from the lobby or the pause menu. */
function applySettings() {
  prefetchGame(lobby.settings.game);
  const on = lobby.settings.sound !== false;
  audio.setEnabled(on);
  if (el.mSound) el.mSound.textContent = on ? 'Sound: on' : 'Sound: off';
}

function setSound(on) {
  lobby.settings.sound = !!on;
  lobby.saveSettings();
  lobby.refresh();
  applySettings();
}

// iOS only starts audio inside a touch, and it counts pointerup / touchend /
// click, not pointerdown. Listen for all of them: unlock() is cheap to repeat.
for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
  document.addEventListener(
    type,
    () => {
      audio.unlock();
      // A game may have work of its own once sound is unlocked (darts bakes its sounds), so it is told too.
      if (type !== 'pointerdown' && play && play.prime) play.prime();
    },
    { capture: true, passive: true },
  );
}
document.addEventListener(
  'click',
  (e) => {
    const t = e.target;
    if (t && t.closest && t.closest('button')) audio.tap();
  },
  true,
);

function send(msg) {
  if (!session || !session.transport) return false;
  // A game's message carries the game's number, so the other iPad can drop one from the game before.
  return !!session.transport.send(gameLive ? { ...msg, gm: gameSeq } : msg);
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
  if (s.mode === 'solo') return launchGame();
  // Two iPads: linked, no game yet. Either iPad picks one in the room.
  gameSeq = 0;
  gameLive = false;
  peerSaidBye = false;
  requestWakeLock();
  enterRoom('');
  // The host says where it is: the room (as here), or its game when a guest rejoins.
  if (s.mode === 'host') send({ t: 'room', n: gameSeq });
  else send({ t: 'sync' });
  sendTix();
}

/** This device's game from `session` (the only iPad's, or the host's): built and, for the host, sent. */
function launchGame() {
  if (RUNNERS[session.game]) return startRunner(session);
  measure();
  // The scene and view chosen on the set-up screen (CONTRACT-scenes section 6): in the tuning before the table and the first `cfg`.
  const pick = cleanStyle(session.style);
  const pickView = pick === undefined ? tuning.view3d : viewOfChoice(pick); // the row's choice 0 or 1 is view3d 0 or 2
  const pickScene = cleanLook(session.look) === undefined ? tuning.scene : session.look;
  if (pickView !== tuning.view3d || pickScene !== tuning.scene) {
    tuning = sanitizeTuning({ ...tuning, view3d: pickView, scene: pickScene });
    saveTuning();
  }
  build(ownCfg(), tuning);
  if (session.mode === 'host') {
    table.sync();
    // S4: the first table on this iPad starts with the seam lined up.
    if (!lobby.settings.calibrated) setCalib(true);
  }
}

// ---------------------------------------------------------------------------
// Two iPads: the room between games

/** The game and its options from a room's Start, checked (a guest's arrive over the link). */
function cleanChoice(c) {
  if (!c || typeof c !== 'object') return null;
  const game = c.game === 'shuffleboard' || (RUNNERS[c.game] && !ONE_IPAD_ONLY[c.game]) ? c.game : null;
  if (!game) return null;
  const target = [11, 15, 21].includes(Number(c.target)) ? Number(c.target) : DEFAULT_TARGET;
  const frames = Number(c.frames) === 5 ? 5 : 10;
  let darts;
  if (game === 'darts') {
    // The darts rules check the options themselves (createMatch sanitizes them).
    const d = c.darts && typeof c.darts === 'object' ? c.darts : {};
    const kind = ['x01', 'cricket', 'clock', 'countup'].includes(d.game) ? d.game : 'x01';
    darts = { game: kind, opts: d.opts && typeof d.opts === 'object' ? { ...d.opts } : {} };
  }
  let ah;
  if (game === 'airhockey') {
    const a = c.ah && typeof c.ah === 'object' ? c.ah : {};
    ah = { target: [5, 7, 11].includes(Number(a.target)) ? Number(a.target) : 7, comeback: a.comeback !== false, mode: AH_MODES.includes(a.mode) ? a.mode : AH_MODES[0] };
  }
  let tt;
  if (game === 'tabletennis') {
    const p = c.tt && typeof c.tt === 'object' ? c.tt : {};
    tt = { target: [7, 11, 21].includes(Number(p.target)) ? Number(p.target) : 11, level: ['easy', 'medium', 'hard', 'impossible'].includes(p.level) ? p.level : 'medium' };
  }
  let fb; // foosball
  if (game === 'foosball') {
    const p = c.fb && typeof c.fb === 'object' ? c.fb : {}; // foosball
    fb = { target: [5, 7, 10].includes(Number(p.target)) ? Number(p.target) : 5, level: ['easy', 'medium', 'hard', 'impossible'].includes(p.level) ? p.level : 'medium' }; // foosball
  } // foosball
  return { game, target, scoring: DEFAULT_RULE, frames, darts, ah, tt, fb, wind: c.wind === true, look: cleanLook(c.look), style: cleanStyle(c.style) };
}

/** A game and its options in a few words, for the other iPad's notice. */
function describeChoice(c) {
  if (c.game === 'shuffleboard') return `Shuffleboard, first to ${c.target}`;
  if (c.game === 'bowling') return `Bowling${c.style === 1 ? ', first person' : ''}, ${c.frames} frames`;
  if (c.game === 'alley') return c.style === 1 ? `${ALLEY_NAME}, first person` : ALLEY_NAME;
  if (c.game === 'cornhole') return 'Cornhole';
  if (c.game === 'hoops') return HOOPS_NAME;
  if (c.game === 'airhockey') {
    const m = c.ah.mode !== 'classic' && AH_MODE_NAMES[c.ah.mode];
    return `Air Hockey, ${m ? `${m}, ` : ''}first to ${c.ah.target}`;
  }
  if (c.game === 'tabletennis') return `${TT_NAME}, first to ${c.tt.target}`;
  if (c.game === 'foosball') return `${FB_NAME}, first to ${c.fb.target}`;
  const d = c.darts || {};
  const o = d.opts || {};
  if (d.game === 'cricket') return o.points === false ? 'Darts: Cricket, no points' : 'Darts: Cricket';
  if (d.game === 'clock') return 'Darts: Round the Clock';
  if (d.game === 'countup') return 'Darts: Count-Up';
  return `Darts: ${Number(o.start) || 501}`;
}

/** The room's line about the link. */
function linkText() {
  if (!session || !session.transport) return '';
  if (session.transport.state === 'reconnecting') return 'Reconnecting…';
  if (!session.transport.peerPresent) return `Table ${session.code}: waiting for the other iPad…`;
  return 'Both iPads are connected. Either of you can pick the game.';
}

/** Two iPads: back to the picker, the link kept. `note` says why, else the link's state. */
function enterRoom(note) {
  endGame();
  inRoom = true;
  lobby.showRoom({ code: session.code, status: note || linkText() });
  sendTix();
}

/** The room's Start on this iPad. The host starts the game; a guest asks the host to. */
function pickGame(choice) {
  if (!session || isSolo() || !inRoom) return;
  if (session.mode === 'host') return hostStartGame(choice, 'host');
  if (!send({ t: 'pick', base: gameSeq, choice })) return lobby.setRoomStatus('The other iPad is not connected yet.');
  lobby.setRoomStatus('Starting…');
  // A pick lost on the way (the link dropping) must not leave "Starting…" up for good.
  clearTimeout(pickTimer);
  pickTimer = setTimeout(() => {
    if (inRoom && session) lobby.setRoomStatus(linkText());
  }, PICK_WAIT_MS);
}

/** The host: a new game on both iPads, picked here or on the guest (`by`). */
function hostStartGame(choice, by) {
  const c = cleanChoice(choice);
  if (!c) return;
  // Neither device owns the unlock (the lobby asks before it gets here; this is the host's own check).
  if (isLocked(c.game)) return void (inRoom && lobby.setRoomStatus('That game is locked.'));
  endGame();
  inRoom = false;
  lobby.hide();
  Object.assign(session, { game: c.game, target: c.target, scoring: c.scoring, frames: c.frames, darts: c.darts, ah: c.ah, tt: c.tt, fb: c.fb, wind: c.wind, look: c.look, style: c.style, bot: null, pass: false });
  prefetchGame(c.game);
  session.what = describeChoice(c);
  gameSeq += 1;
  // Ahead of the game's own `cfg` and `state`, which carry its number.
  send({ t: 'game', n: gameSeq, game: c.game, what: session.what, by });
  gameLive = true;
  launchGame();
  if (by === 'guest') toast(`The other iPad picked ${session.what}.`, 4000);
}

/** A guest: the host has started a game (or says which one it is in). Its `cfg` follows. */
function guestGame(msg) {
  const n = Number(msg.n);
  if (!Number.isFinite(n)) return;
  if (gameLive && n === gameSeq) return; // the one already on here: an answer to a resync
  endGame();
  inRoom = false;
  lobby.hide();
  gameSeq = n;
  gameLive = true;
  session.game = typeof msg.game === 'string' ? msg.game : 'shuffleboard';
  prefetchGame(session.game);
  pendingNote = msg.by === 'host' && typeof msg.what === 'string' ? `The other iPad picked ${msg.what}.` : '';
  toast('Starting…', 0);
  // A way out if the host never sends the game.
  show(el.btnMenu, true);
  for (const b of [el.mClear, el.mTune, el.mGap]) show(b, false);
  markMenu();
}

/** Menu and match-over card: pick another game. Two iPads go back to the room together. */
function changeGame() {
  if (!session) return;
  if (isSolo()) return stop('', 'games');
  send({ t: 'room', n: gameSeq });
  enterRoom('');
}

/** A game under way is worth one more tap before it is thrown away. */
function underWay() {
  if (play) return !!play.underWay;
  const m = table && table.match;
  return !!(m && !m.over && (m.round > 1 || m.left[0] + m.left[1] < 2 * PUCKS_EACH));
}

/** The menu's band and way-out rows for this session. */
function markMenu() {
  show(el.mChange, !!session);
  // One iPad: Change game is the way out (Back on the games list goes Home).
  show(el.mLeave, !!session && !isSolo());
  if (!session) return;
  const game = session.game || 'shuffleboard'; // one device's shuffleboard carries no game name
  el.mTitle.textContent = gameName(game);
  // Shuffleboard's two players on one device carry no `pass`: no computer means two of them.
  const way = session.pass || (game === 'shuffleboard' && !session.bot) ? 'pass' : 'bot';
  el.mCode.textContent = session.code ? `Table ${session.code}` : wayLine(way, game, !!session.bot);
}

/** A guest has the host's `cfg`: build the game it names (shuffleboard when it names none). */
function buildGuest(msg) {
  if (RUNNERS[msg.game]) {
    session.game = msg.game;
    startRunner(session, msg);
    if (play && lastStateMsg) play.applyState(lastStateMsg);
  } else {
    build({ W: msg.W, H: msg.H, G: msg.G }, sanitizeTuning(msg.tuning));
    if (lastStateMsg) table.applyState(lastStateMsg);
  }
  lastStateMsg = null;
  if (pendingNote && running) toast(pendingNote, 4000);
  pendingNote = '';
}

/**
 * The alley roller or bowling, through that game's play.js. One iPad, or two: the
 * host builds the world from its own screen, a guest from the host's `cfg` message.
 */
function startRunner(s, cfgMsg) {
  // An on-demand game's code is fetched first, if it has not come yet.
  if (LAZY[s.game] && !LAZY[s.game].ready()) {
    const note = pendingNote; // buildGuest clears it before the fetch is over
    loadGame(s.game)
      .then(
        () => true,
        (err) => {
          console.error(err);
          return false;
        },
      )
      .then((ok) => {
        if (session !== s || running) return;
        if (!ok) {
          // The way out of a game: one iPad goes to the games screen, two iPads back to the room.
          changeGame();
          return toast(`${LAZY[s.game].name} could not load. Check the connection and try again.`, 4000);
        }
        startRunner(s, cfgMsg);
        // A guest: the host's state that came while the game was loading.
        if (play && lastStateMsg) {
          play.applyState(lastStateMsg);
          lastStateMsg = null;
        }
        if (note && running) toast(note, 4000);
      });
    return;
  }
  // The 3D Skee Ball machine is fetched first; if it cannot be had, the classic one plays.
  if (wants3d(s, cfgMsg) && !skee3d) {
    loadSkee3d()
      .catch((err) => {
        console.error(err);
        skee3dBroken = true;
      })
      .then(() => {
        if (session !== s || running) return;
        startRunner(s, cfgMsg);
        // A guest: the host's state that came while the machine was loading.
        if (play && lastStateMsg) {
          play.applyState(lastStateMsg);
          lastStateMsg = null;
        }
      });
    return;
  }
  if (s.mode === 'guest' && s.game === 'alley' && cfgMsg && cfgMsg.style === 1 && skee3dBroken) {
    // The host's 3D machine cannot run on this iPad: ask for the classic one, which starts afresh on both.
    send({ t: 'style', style: 0 });
    toast('First person cannot run on this iPad. Asking for the overhead view.', 0);
    return;
  }
  // The host's machine is the lobby's choice, unless it cannot run here.
  if (s.mode === 'host' && s.game === 'alley' && s.style === 1 && skee3dBroken) s.style = 0;
  const in3d = wants3d(s, cfgMsg);
  // Never two runners on one canvas: a start that crosses a rejoin replaces the old one.
  if (play) play.dispose();
  play = null;
  session = s;
  measure();
  hud.hide();
  const guest = s.mode === 'guest';
  try {
    booth.setPlayers(playersKind());
    booth.setPlaying(true);
    booth.show(true);
    play = (in3d ? skee3d.createPlay : RUNNERS[s.game])({
      tickets: booth,
      canvas,
      ctx,
      cw,
      ch,
      dpr,
      onLeave: changeGame,
      mode: s.mode,
      cfg: guest ? { W: cfgMsg.W, H: cfgMsg.H, G: cfgMsg.G } : s.mode === 'host' ? ownCfg() : undefined,
      tuning: guest ? cfgMsg.tuning : undefined,
      send,
      rtt: () => (session && session.transport ? session.transport.rtt : null),
      peerPresent: () => !!(session && session.transport && session.transport.peerPresent),
      onNotice: (text) => toast(text),
      audio,
      // Bowling: the length of the game, and who the second player is on one iPad.
      frames: s.frames,
      bot: s.mode === 'solo' ? s.bot : null,
      pass: s.mode === 'solo' && !!s.pass,
      // Darts: which game and its options (the host's or the only iPad's; a guest takes the host's).
      darts: s.darts,
      // Air Hockey: the match length, comeback goals and mode (the host's or the only iPad's; a guest takes the host's from its `cfg`).
      ah: guest ? cfgMsg.ah : s.ah,
      // Ping Pong: the match length and level, the same way. Its view is this device's own choice, never the host's.
      tt: guest ? cfgMsg.tt : s.tt,
      // foosball: the same two, and this device's own view.
      fb: guest ? cfgMsg.fb : s.fb, // foosball
      view: s.game === 'tabletennis' || s.game === 'foosball' ? lobby.styleOf(s.game, s.mode !== 'solo') : undefined,
      // Cornhole: the breeze follows the scene (on in Backyard and Beach, off in Cosmic): the host's or the only iPad's game works it
      // out from its scene (left out here); a guest takes the host's from its `cfg`.
      wind: guest ? !!cfgMsg.wind : undefined,
      // The scene (CONTRACT-scenes): the lobby's choice here, the host's on a guest.
      look: cleanLook(guest ? cfgMsg.look : s.look),
      // The style (CONTRACT-scenes section 7), for a game that has styles: the same way.
      style: cleanStyle(guest ? cfgMsg.style : s.style),
    });
    // Bowling and darts keep their scene in their own tuning: the lobby's choice is set once they are
    // built (on a host this is before its first `cfg`, which carries the tuning, so the guest starts in it too).
    if (!guest && play.setLook && cleanLook(s.look) !== undefined && play.look !== s.look) play.setLook(s.look);
  } catch (err) {
    console.error(err);
    play = null;
    if (in3d) {
      // No WebGL2, or the machine would not build: the classic one, and the row says so.
      skee3dBroken = true;
      startRunner(s, cfgMsg);
      toast('First person cannot run here. This is the overhead view.');
      return;
    }
    stop('Could not start the game.');
    return;
  }
  running = true;
  toast('');
  show(el.btnMenu, true);
  show(el.mClear, true);
  // The 3D machine is built once from its numbers: its tuning is the dev page's business.
  // A game with nothing to tune (Air Hockey: its numbers are the standalone game's) shows no Tuning row.
  show(el.mTune, (isAuthority() || s.game === 'foosball') && !in3d && Array.isArray(play.tuningMeta) && play.tuningMeta.length > 0); // foosball: its sliders are this device's own finger feel
  playIs3d = in3d;
  // Skee Ball's machine: alone it is this device's own choice; on two iPads either may choose (a guest asks the host).
  show(el.mMachine, s.game === 'alley' && !s.bot && !s.pass && !skee3dBroken);
  markMachine(in3d);
  show(el.mGap, s.mode === 'host');
  // The saved best belongs to a game played alone on one iPad.
  show(el.mBest, isSolo() && !s.bot && !s.pass);
  // The theme (bowling's lane, the darts room): either iPad may choose (a guest asks the host).
  show(el.mLook, !!play.setLook);
  wordLook();
  markLook();
  // Darts: this iPad's own way of throwing.
  show(el.mThrow, !!play.setThrowMode);
  markThrow();
  markHandles(); // Foosball
  markView();
  markBounce();
  if (el.mClear) el.mClear.textContent = 'New game';
  markMenu();
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(frameRunner);
  clearInterval(timer);
  timer = setInterval(backgroundTick, 250);
  requestWakeLock();
  window.__rr = { play, table: play.table, get sim() { return play && play.sim; }, match: play.match, lane: play.lane, flick: play.flick, session, link, get game() { return play && play.game; } };
  if (s.mode === 'host') {
    play.sync();
    // The first table on this iPad starts with the seam lined up.
    if (!lobby.settings.calibrated) setCalib(true);
  }
}

function frameRunner(now) {
  if (!running || !play) return;
  raf = requestAnimationFrame(frameRunner);
  const tuneOpen = !el.tune.classList.contains('hidden');
  play.frame(now, menuOpen || tuneOpen || confirmYes !== null);
}

function build(newCfg, newTuning) {
  tuning = newTuning;
  table = createTable({
    mode: session.mode,
    cfg: newCfg,
    tuning,
    target: session.target || DEFAULT_TARGET,
    rule: session.mode === 'guest' ? cleanRule(session.scoring) : DEFAULT_RULE, // Difference is the only rule offered; a guest follows its host's
    botSeat: hasBot() ? 1 : null,
    view: { w: cw, h: ch },
    send,
    rtt: () => (session && session.transport ? session.transport.rtt : null),
    peerPresent: () => !!(session && session.transport && session.transport.peerPresent),
    ghostMs: GHOST_MS,
    on: onTableEvent,
  });
  if (view) view.dispose();
  view = createView({ geo: table.sim.geo, tuning: table.tuning });
  flick = createFlick({
    geo: table.sim.geo,
    tuning: table.tuning,
    onHold: (x, y) => table.hold(x, y),
    onShot: (shot) => table.fire(shot),
    onCancel: () => table.holdOff(),
  });
  syncView3d(); // binds the pointer to the view in use (overhead, or first person when the tuning says so)
  measureLane();
  overModel = null;
  botPlan = null;
  dropShuffleTickets();
  shuffleFacts.hangers = [0, 0];
  booth.setPlayers(playersKind());
  booth.setPlaying(true);
  booth.show(true);

  running = true;
  toast('');
  show(el.btnMenu, true);
  show(el.mClear, true);
  show(el.mTune, isAuthority());
  show(el.mGap, session.mode === 'host');
  show(el.mLook, true);
  wordLook();
  markLook();
  dressHud();
  markView();
  if (el.mClear) el.mClear.textContent = 'Restart match';
  markMenu();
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
    link,
    fire: (shot, seat) => table.fire(shot, seat),
    again,
    get tuning() { return table.tuning; },
    get cfg() { return table.cfg; },
    get summary() { return table.summary; },
    get epoch() { return table.epoch; },
  };
}

/** The game on this device ends; the link to the other iPad (if any) stays. */
function endGame() {
  clearTimeout(pickTimer);
  running = false;
  gameLive = false;
  cancelAnimationFrame(raf);
  clearInterval(timer);
  if (unbindPointer) unbindPointer();
  unbindPointer = null;
  clearTimeout(tuneTimer);
  if (view) view.dispose();
  view = null;
  dropView3d();
  rememberLook();
  rememberStyle();
  if (play) play.dispose();
  play = null;
  table = null;
  dressHud();
  flick = null;
  lastStateMsg = null;
  botPlan = null;
  overModel = null;
  dropShuffleTickets();
  pendingNote = '';
  show(el.mBest, false);
  show(el.mLook, false);
  show(el.mThrow, false);
  show(el.mMachine, false);
  show(el.mView, false);
  show(el.mBounce, false);
  show(el.mHandles, false);
  closeMenu();
  closeOptions();
  closeConfirm();
  show(el.tune, false);
  show(el.calib, false);
  show(el.btnMenu, false);
  audio.slide(0);
  hud.hide();
  toast('');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

/** The game and the link both end: back to the lobby (Home, or `screen` 'games' on one iPad). */
function stop(message, screen) {
  endGame();
  setPeerOwned(false); // the pairing is over, and its shared unlock with it
  inRoom = false;
  clearTimeout(leaveTimer);
  leaving = false;
  peerSaidBye = false;
  const gone = session && session.transport;
  session = null; // first, so a 'closed' from leave() finds nothing to stop
  if (gone) {
    try {
      gone.leave();
    } catch {
      /* already gone */
    }
  }
  releaseWakeLock();
  lobby.show(message || '', screen);
}

/** What the table reports: see CONTRACT 18. */
function onTableEvent(type, data) {
  switch (type) {
    case 'cfg':
      botPlan = null; // planned for the old table
      // New geometry or tuning (the guest gets its tuning from the host).
      if (flick) flick.setGeo(table.sim.geo, table.tuning);
      if (view) view.setGeo(table.sim.geo, table.tuning);
      if (view3d) view3d.setGeo(table.sim.geo, table.tuning);
      syncView3d(); // the view is part of the tuning (`view3d`): a guest gets it from the host here
      rememberLook(); // so is the scene
      rememberStyle();
      dressHud();
      measureLane();
      break;
    case 'rule': {
      // The scoring changed (here, or the other iPad's say, or the host answering a guest's ask).
      const changed = session.scoring !== data.rule; // only an older build on the other iPad can change it now
      session.scoring = data.rule;
      if (lobby.settings.scoring !== data.rule) {
        lobby.settings.scoring = data.rule;
        lobby.saveSettings();
        lobby.refresh();
      }
      if (changed) toast(`Scoring: ${RULE_NAMES[data.rule]}`, 2500);
      break;
    }
    case 'viewAsk':
      // The guest asked for the other view: the host's tuning changes and goes to both.
      setShuffleView(data.v);
      break;
    case 'cancelInput':
      if (flick && flick.held) flick.cancel();
      break;
    case 'notice':
      toast(data.text);
      break;
    case 'shot':
      audio.shot(clamp(data.speed / table.playTuning.maxSpeed, 0, 1));
      break;
    case 'hit':
      audio.knock(clamp(data.speed / KNOCK_FULL, 0, 1));
      break;
    case 'off':
      audio.fall();
      break;
    case 'short':
      audio.short();
      break;
    case 'spin':
      audio.spin(data.durMs, data.delayMs);
      break;
    case 'round': {
      const sum = data.summary;
      audio.score(sum && sum.winner != null ? sum.points : 0);
      // A hanger (a counted 4) pays tickets at the end of the match: under Table rules the winner's,
      // under Difference each side's own (every counting puck carries its owner).
      if (sum && Array.isArray(sum.counted)) {
        if (sum.rule === 'difference') {
          for (const c of sum.counted) if (c && c.value === 4 && (c.owner === 0 || c.owner === 1)) shuffleFacts.hangers[c.owner] += 1;
        } else if (sum.winner === 0 || sum.winner === 1) {
          for (const c of sum.counted) if (c && c.value === 4) shuffleFacts.hangers[sum.winner] += 1;
        }
      }
      break;
    }
    case 'over':
      // Pass and play has a winner at the table either way.
      if (isSolo() && !hasBot()) audio.win();
      else if (data.winner === mySeat()) audio.win();
      else audio.lose();
      break;
    case 'restart':
      overModel = null;
      botPlan = null;
      dropShuffleTickets();
      shuffleFacts.hangers = [0, 0];
      closeOptions();
      closeConfirm();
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

/** What the other iPad says of its tickets: still on the strip (true), torn or none (false), or it is gone (null). */
function themOut(on) {
  if (typeof booth.setThemOut === 'function') booth.setThemOut(on);
}

function onPeer(ev) {
  if (!session || isSolo()) return;
  if (ev === 'left') themOut(null); // nobody there to wait for
  if (!running) {
    // In the room, or a guest waiting for its game's `cfg`.
    if (ev === 'left') {
      if (!peerSaidBye) {
        if (inRoom) lobby.setRoomStatus('The other iPad dropped off. Waiting for it to come back…');
        else toast('The other iPad dropped off. Waiting for it to come back…', 0);
      }
      return;
    }
    peerSaidBye = false;
    sendTix();
    // Whatever was missed while apart: the host says where it is, a guest asks.
    if (session.mode === 'host') {
      if (inRoom) send({ t: 'room', n: gameSeq });
    } else {
      send({ t: 'sync' });
    }
    if (inRoom) lobby.setRoomStatus(linkText());
    return;
  }
  if (ev === 'left') {
    // After a `bye` the drop is expected: keep the "left" notice on screen.
    if (!peerSaidBye) toast('The other iPad dropped off. Waiting for it to come back…', 0);
    // The alley's host finishes a run the guest left in the air without waiting out the quiet timer.
    if (play) play.onPeer(ev);
    return;
  }
  peerSaidBye = false;
  sendTix();
  toast(ev === 'rejoined' ? 'The other iPad is back.' : '');
  if (play) play.onPeer(ev);
  else table.onPeer(ev);
}

function onState(st) {
  if (!session || isSolo()) return;
  if (st === 'closed') return stop('The table was closed.');
  if (!running) {
    if (inRoom) lobby.setRoomStatus(linkText());
    return;
  }
  if (st === 'reconnecting') toast('Reconnecting…', 0);
  else if (st === 'open') toast('');
}

function onMessage(msg) {
  if (!msg || typeof msg.t !== 'string' || !session || isSolo()) return;
  if (LINK_MSGS.has(msg.t)) return linkMessage(msg);
  // A game's own message: only for the game it was sent in.
  if (!gameLive || msg.gm !== gameSeq) return;
  if (!running) {
    // A guest waiting for its game: the host's `cfg` builds it.
    if (session.mode !== 'guest') return;
    if (msg.t === 'cfg') buildGuest(msg);
    else if (msg.t === 'state') lastStateMsg = msg;
    return;
  }
  // Skee Ball's two machines are two runners, so the shell changes them: a guest's ask reaches the host here.
  if (msg.t === 'style' && session.game === 'alley') {
    if (session.mode === 'host') duoMachine(msg.style === 1 ? 1 : 0, 'guest');
    return;
  }
  // Shuffleboard's scene is in the host's tuning: a guest's ask is answered by the `cfg` that follows.
  if (msg.t === 'look' && !play) {
    if (session.mode === 'host') setShuffleScene(msg.look);
    return;
  }
  if (play) play.onMessage(msg);
  else table.onMessage(msg);
}

/** `bye`, `sync`, `room`, `pick` and `game`: see CONTRACT.md section 30. */
function linkMessage(msg) {
  const host = session.mode === 'host';
  switch (msg.t) {
    case 'bye':
      if (!host) return stop('The other iPad closed the table.');
      peerSaidBye = true;
      themOut(null);
      if (inRoom) lobby.setRoomStatus(`The other iPad left. Table ${session.code} is still open.`);
      else toast(`The other iPad left. Table ${session.code} is still open.`, 0);
      return;
    case 'sync':
      // A guest asks where the host is: its game (and that game's own answer), or the room.
      if (!host) return;
      if (!gameLive) return void send({ t: 'room', n: gameSeq });
      send({ t: 'game', n: gameSeq, game: session.game, what: session.what || '' });
      if (running) {
        if (play) play.onMessage(msg);
        else table.onMessage(msg);
      }
      return;
    case 'room':
      if (host) {
        // The guest went back to the room from this game (not from one before it).
        if (gameLive && msg.n === gameSeq) enterRoom('The other iPad went back to pick another game.');
        else if (inRoom) lobby.setRoomStatus(linkText());
        return;
      }
      // The host only says `room` from the room, so a guest always follows it.
      if (Number.isFinite(msg.n)) gameSeq = msg.n;
      if (gameLive || !inRoom) enterRoom('The other iPad went back to pick another game.');
      else lobby.setRoomStatus(linkText());
      return;
    case 'pick':
      // Only from the room: a pick that crosses the host's own start finds it in a game and is
      // dropped (the guest follows the host's `game`). The channel is ordered, so the room here is
      // the one the guest picked in, even if the guest's count is behind (just after a reload).
      if (host && inRoom && !gameLive) hostStartGame(msg.choice, 'guest');
      return;
    case 'game':
      if (!host) guestGame(msg);
      return;
    case 'tix':
      // The other iPad's own tally tonight.
      if (Number.isFinite(Number(msg.n))) booth.setThem(Math.max(0, Math.floor(Number(msg.n))));
      themOut(msg.out === true);
      setPeerOwned(msg.own === true);
      return;
    default:
  }
}

/** For tests and the console: where the link is. */
const link = {
  get seq() { return gameSeq; },
  get live() { return gameLive; },
  get inRoom() { return inRoom; },
  pick: (choice) => pickGame(choice),
  change: () => changeGame(),
};
window.__link = link;

/** A new match on the same table. Either device may ask; the host does it. */
function again(opts) {
  if (running) table.again(opts);
}

// ---------------------------------------------------------------------------
// Loop

function tick(now) {
  table.tick(now);
  const tuneOpen = !el.tune.classList.contains('hidden');
  const blocked = menuOpen || optionsOpen || tuneOpen || confirmYes !== null || table.calibOn;
  if (blocked && flick.held) flick.cancel();
  flick.enabled = !blocked && table.canShoot(table.localSeat());
  // The computer waits while a sheet is open or nobody is looking.
  if (hasBot()) botTick(now, blocked || document.hidden);
}

/** The computer's shot, or a plain push up the middle if the planner ever fails. */
function planBotShot() {
  try {
    const s = chooseShot({
      cfg: table.cfg,
      tuning: table.tuning,
      pucks: table.sim.getState().pucks,
      seat: BOT_SEAT,
      match: table.match.getState(),
      level: session.bot,
      random: Math.random,
    });
    if (s && [s.x, s.y, s.vx, s.vy].every((n) => Number.isFinite(n)) && s.vy < 0) return s;
  } catch (err) {
    console.error(err);
  }
  const geo = table.sim.geo;
  return { x: geo.homeX, y: geo.homeY, vx: 0, vy: -0.75 * table.playTuning.maxSpeed };
}

/**
 * G10: the computer takes its turn like a second player would. It waits a
 * moment, picks the puck up, carries it across, draws back and lets go.
 */
function botTick(now, blocked) {
  if (!table.canShoot(BOT_SEAT)) {
    botPlan = null;
    return;
  }
  if (blocked) {
    // A menu is open: put the puck down and start the turn again afterwards.
    if (botPlan && botPlan.shot) table.holdOff();
    botPlan = null;
    return;
  }
  if (!botPlan) {
    botPlan = { thinkUntil: now + BOT_THINK_MIN_MS + Math.random() * (BOT_THINK_MAX_MS - BOT_THINK_MIN_MS), shot: null, t0: 0 };
    return;
  }
  if (!botPlan.shot) {
    if (now < botPlan.thinkUntil) return;
    botPlan.shot = planBotShot();
    botPlan.t0 = now;
    return;
  }
  const geo = table.sim.geo;
  const shot = botPlan.shot;
  const u = (now - botPlan.t0) / BOT_WIND_MS;
  if (u >= 1) {
    botPlan = null;
    table.fire(shot, BOT_SEAT);
    return;
  }
  const a = Math.min(1, u / 0.45);
  const across = a * a * (3 - 2 * a);
  const back = u > 0.45 ? Math.sin(((u - 0.45) / 0.55) * Math.PI) * geo.r * 0.9 : 0;
  table.hold(geo.homeX + (shot.x - geo.homeX) * across, Math.min(geo.holdMaxY, geo.homeY + back));
}

/** The sliding hiss follows the fastest puck still on the board. */
function slideLevel() {
  let top = 0;
  const pucks = table.sim.pucks;
  for (let i = 0; i < pucks.length; i++) {
    const p = pucks[i];
    if (p.st !== ST.MOVING) continue;
    const s = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
    if (s > top) top = s;
  }
  return clamp(top / (table.playTuning.maxSpeed * 0.8), 0, 1);
}

function frame(now) {
  if (!running) return;
  raf = requestAnimationFrame(frame);
  tick(now);
  audio.slide(slideLevel());
  draw(now);
  updateHud();
}

/** Keeps the host deciding when its tab is hidden and frames have stopped. */
function backgroundTick() {
  if (!running) return;
  const now = performance.now();
  if (play) {
    if (now - play.lastTick > 200) play.backgroundTick(now);
    return;
  }
  if (now - table.lastTick > 200) tick(now);
}

function draw(now) {
  const { lane, sim, turns } = table;
  const ghosts = table.ghosts;
  for (const g of ghosts) g.ageMs = now - g.t0;
  // Undo the table's turn (and the guest's flipped view) so labels read upright here.
  const upright = -(lane.angle + (session.mode === 'guest' ? Math.PI : 0));
  const model = {
    pucks: sim.pucks,
    hand: turns.phase === PHASE.AIM ? table.hand : null,
    turn: turns.turn,
    phase: turns.phase,
    nowMs: now,
    upright,
    // Pass and play: each counted puck gets a second label, for the player at the top edge.
    upright2: isSolo() && !hasBot() ? upright + Math.PI : undefined,
    summary: turns.phase === PHASE.PAUSE ? table.summary : null,
    ghosts,
    mode: session.mode, // Cosmic: which end of the one sky this screen shows
  };
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (view3d) {
    // First person: the table is drawn on its own WebGL canvas above this one, which stays clear.
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    model.angle = lane.angle;
    model.mode = session.mode;
    model.cfg = table.cfg;
    model.view = { w: cw, h: ch };
    model.calibOn = table.calibOn;
    // The waiting puck lies at the angle it will have once it is shot, so it does not jump on release.
    model.handSpin = spawnAngle(sim.nextId);
    // The round and the shots taken in it: the view keeps fallen pucks in the gutter until these start over.
    const m = table.match;
    model.round = m.round;
    model.shots = 2 * PUCKS_EACH - m.left[0] - m.left[1];
    model.tick = sim.tick; // which of two falling pucks fell first, the same on both iPads
    view3d.draw(model);
    return;
  }
  view.drawBackdrop(ctx, canvas.width, canvas.height);

  lane.applyLaneTransform(ctx, dpr);
  view.draw(ctx, model);

  if (table.calibOn) {
    // A ring and a cross centred on the seam. They line up when the gap is right.
    lane.applyRoomTransform(ctx, dpr);
    view.drawSeamTarget(ctx, table.cfg);
  }
}

/** The name of each seat as this screen words it. */
function seatLabels() {
  if (!isSolo()) return session.mode === 'guest' ? LABELS_GUEST : LABELS_HOST;
  return hasBot() ? LABELS_BOT : LABELS_PASS;
}
const LABELS_HOST = ['You', 'Them'];
const LABELS_GUEST = ['Them', 'You'];
const LABELS_PASS = ['Player 1', 'Player 2'];
const LABELS_BOT = ['You', 'Computer'];

/** The one line of text that says what is happening. */
function messageText() {
  const { turns, match } = table;
  const ph = turns.phase;
  if (table.calibOn) return session.mode === 'host' ? 'Line up the ring across both iPads' : 'The other iPad is lining up the seam';
  if (ph === PHASE.OVER) return '';
  if (ph === PHASE.PAUSE) return `Round ${match.round} scored`;
  // Against the computer the table stays put, so the beat between turns reads as the next turn.
  if (ph === PHASE.SPIN && !table.still) return 'Table turning';
  const seat = ph === PHASE.SPIN ? turns.next : turns.turn;
  const aiming = ph === PHASE.AIM || ph === PHASE.SPIN;
  const fresh = aiming && match.left[0] === PUCKS_EACH && match.left[1] === PUCKS_EACH;
  if (isSolo() && !hasBot()) {
    if (fresh) return `Round ${match.round} · Player ${seat + 1} shoots first`;
    return ph === PHASE.AIM ? `Player ${seat + 1}: flick a puck` : `Player ${seat + 1}`;
  }
  const mine = seat === mySeat();
  const them = hasBot() ? 'the computer shoots' : 'they shoot';
  if (fresh) return `Round ${match.round} · ${mine ? 'you shoot' : them} first`;
  if (mine) return aiming ? 'Your turn: flick a puck' : 'Your shot';
  return hasBot() ? 'The computer’s turn' : 'Other player’s turn';
}

function summaryText() {
  const s = table.summary;
  if (s && s.rule === 'difference' && Array.isArray(s.totals) && (s.totals[0] || s.totals[1])) {
    // Difference: both sides' totals, then what the bigger one scores ("You 3, Them 2: +1 You").
    const labels = seatLabels();
    const side = (seat) => (/\d$/.test(labels[seat]) ? `${labels[seat]} has ${s.totals[seat]}` : `${labels[seat]} ${s.totals[seat]}`);
    if (s.winner == null) return `${s.totals[0]} each: no score`;
    // The reader's own side first; pass and play reads in seat order.
    const first = isSolo() && !hasBot() ? 0 : mySeat();
    return `${side(first)}, ${side(1 - first)}: +${s.points} ${labels[s.winner]}`;
  }
  if (!s || s.winner == null || !s.points) return 'No score';
  return `+${s.points} ${seatLabels()[s.winner]}`;
}

/** Texts of the match-over card. Built once per finished match: the HUD compares by value. */
function buildOver() {
  const { match } = table;
  const w = match.winner;
  const me = mySeat();
  let title;
  let score;
  if (isSolo() && !hasBot()) {
    title = `Player ${w + 1} wins`;
    score = `${match.scores[0]} – ${match.scores[1]}`;
  } else {
    title = w === me ? 'You win' : hasBot() ? 'The computer wins' : 'You lose';
    score = `${match.scores[me]} – ${match.scores[1 - me]}`;
  }
  return { title, score, canOptions: isAuthority(), note: isAuthority() ? '' : 'The match options are on the other iPad.' };
}

const hudModel = { scores: [0, 0], left: [0, 0] };
function updateHud() {
  const { turns, match } = table;
  const ph = turns.phase;
  const m = hudModel;
  const twoSided = isSolo() && !hasBot();
  m.mode = isSolo() ? 'solo' : 'duo';
  m.twoSided = twoSided;
  m.seat = mySeat();
  m.labels = seatLabels();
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
  // Pass and play: the second player sits at the top edge, so turn the text to them.
  m.flip = twoSided && turns.turn === 1 && ph !== PHASE.SPIN;
  m.summaryText = ph === PHASE.PAUSE && table.summary ? summaryText() : '';
  if (ph === PHASE.OVER) {
    if (!overModel) overModel = buildOver();
  } else {
    overModel = null;
  }
  m.over = overModel;
  m.laneRect = laneRect;
  hud.update(m);
  if (overModel && !shuffleTix) printShuffleTickets();
  else if (!overModel && shuffleTix) dropShuffleTickets();
}

// ---------------------------------------------------------------------------
// Tickets (CONTRACT.md section 32)

/** Who plays on this iPad, for the booth's stacks. */
function playersKind() {
  if (!session) return 'off';
  if (!isSolo()) return 'duo';
  if (hasBot()) return 'bot';
  // Shuffleboard on one iPad without the computer is always pass and play.
  if (session.pass || !RUNNERS[session.game]) return 'pass';
  return 'one';
}

/** This iPad's own tally, to the other iPad. A link message: no game number. */
// This device's unlock changed (bought or restored): the paired device hears at once.
onUnlockChange((what) => {
  if (what.owned) sendTix();
});

function sendTix() {
  if (!session || isSolo() || !session.transport) return;
  try {
    // `out`: this iPad's tickets are still on their strip, so the other iPad's Play again and Leave wait (CONTRACT 39.3)
    // `own`: this device owns the unlock, which then covers the other one too while they are paired (unlock.js)
    session.transport.send({ t: 'tix', n: booth.wallet.session('me'), out: !!booth.out, own: unlockOwned() });
  } catch {
    /* the link is down: it is sent again when the other iPad comes back */
  }
}

/** The lobby changed screens: the stacks show in the games lists, and Home starts tonight afresh. */
/** A full-screen design of the games screen came up or went away. */
function menuLook(on) {
  lookUp = !!on;
  if (lobbyAt === 'games') booth.show(!lookUp);
}

function lobbyScreen(name) {
  lobbyAt = name;
  booth.setPlaying(false);
  if (name === 'home' || name === 'who') {
    // The first Home of a page load is not a going-home (a reload keeps tonight's tally).
    // Who's playing is a step on from Home, so it never starts tonight afresh itself.
    if (name === 'home' && seenOtherScreen) booth.resetSession();
    booth.setThem(null);
    themOut(null);
    booth.show(false);
    return;
  }
  seenOtherScreen = true;
  if (name === 'games' || name === 'setup') {
    booth.setPlayers(inRoom ? 'duo' : 'off');
    booth.show(true);
  } else {
    booth.show(false);
  }
}

/** The seats whose tickets print on this iPad: both on one iPad, only this player's on two. */
function ticketSeats() {
  return isSolo() ? [0, 1] : [mySeat()];
}

/** Shuffleboard's match is over: hang a strip per seat on this iPad from the HUD's card and print. */
function printShuffleTickets() {
  if (!table) return;
  const { match } = table;
  const seats = ticketSeats();
  const two = seats.length > 1;
  const names = seatLabels();
  shuffleTix = [];
  hud.overTix.textContent = '';
  // The card is not turned for the far player today (one card, two columns), so the strips are never `flipped`.
  seats.forEach((seat, i) => {
    const who = booth.whoOf(seat, mySeat());
    if (!who) return;
    // shuffleboard's ticket stock (CONTRACT 33.5a), real 3D paper (36.3)
    const strip = booth.strip(who, { paper: 'green', kind: 'paper' });
    const paper = typeof strip.layout === 'function';
    const slot = document.createElement('div');
    slot.className = 'hud-tix-slot';
    slot.style.left = two ? (i === 0 ? '30%' : '70%') : '50%';
    hud.overCard.append(slot);
    (paper && hud.overFront ? hud.overFront : hud.overCard).append(strip.el);
    if (!paper && two) strip.el.style.left = i === 0 ? '30%' : '70%';
    const col = document.createElement('div');
    col.className = 'hud-tix-col';
    if (two) {
      const h = document.createElement('div');
      h.className = 'hud-tix-who';
      h.textContent = names[seat];
      col.append(h);
    }
    col.append(strip.label, strip.receipt);
    hud.overTix.append(col);
    const won = match.winner == null ? null : match.winner === seat;
    const other = match.scores[1 - seat];
    const result = payout('shuffleboard', {
      points: match.scores[seat],
      hangers: shuffleFacts.hangers[seat],
      won,
      shutout: won === true && other === 0,
    });
    shuffleTix.push({ seat, strip, slot, paper });
    layoutShuffleTickets();
    strip.print(result.total, { lines: result.lines });
  });
  if (typeof ResizeObserver === 'function' && hud.overCard) {
    shuffleTixRO = new ResizeObserver(layoutShuffleTickets);
    shuffleTixRO.observe(hud.overCard);
  }
  window.addEventListener('resize', layoutShuffleTickets);
  window.addEventListener('orientationchange', layoutShuffleTickets);
}

/** Put each paper strip at its slot: the paper falls from the card's lower edge to the screen's bottom edge. */
function layoutShuffleTickets() {
  if (!shuffleTix) return;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const dpr = window.devicePixelRatio || 1;
  for (const t of shuffleTix) {
    if (!t.paper) continue;
    const r = t.slot.getBoundingClientRect();
    if (!r.width) continue;
    const sx = r.left + r.width / 2;
    const sy = r.top + r.height / 2;
    const half = Math.min(220, Math.max(sx, vw - sx));
    const x = Math.max(0, sx - half);
    const w = Math.min(vw, sx + half) - x;
    try {
      t.strip.layout({
        vw,
        vh,
        dpr,
        slot: { x: sx, y: sy, w: r.width - 10 },
        floorPx: vh,
        floor: 'edge',
        box: { x, y: Math.max(0, sy - 6), w, h: vh - Math.max(0, sy - 6) },
        faceShadow: 0.5,
      });
    } catch {
      /* the strip is gone */
    }
  }
}

/** The match-over card went away: settle what was not torn off and take the strips down. */
function dropShuffleTickets() {
  if (!shuffleTix) return;
  window.removeEventListener('resize', layoutShuffleTickets);
  window.removeEventListener('orientationchange', layoutShuffleTickets);
  if (shuffleTixRO) shuffleTixRO.disconnect();
  shuffleTixRO = null;
  for (const t of shuffleTix) {
    try {
      t.strip.dispose();
    } catch {
      /* already gone */
    }
    if (t.slot) t.slot.remove();
  }
  shuffleTix = null;
  if (hud.overTix) hud.overTix.textContent = '';
}

// ---------------------------------------------------------------------------
// Menu, tuning panel, seam calibration

function openMenu() {
  menuOpen = true;
  markLook();
  markThrow();
  markView();
  markBounce();
  markHandles();
  if (flick && flick.held) flick.cancel();
  openMore(false);
  // Side by side on a screen held sideways, when the game has picture rows to put on the left (menu.css).
  el.menu.classList.toggle('mn-two', !!el.menu.querySelector('.mn-pics > .mn-row:not(.hidden)'));
  show(el.menu, true);
  el.mBody.scrollTop = 0; // once shown: a hidden box cannot be scrolled
}

/** The rarely used controls, closed each time the menu opens (menu.css hides the row when it has none). */
function openMore(on) {
  el.mMore.setAttribute('aria-expanded', on ? 'true' : 'false');
  show(el.mMoreGroup, on);
  if (on) el.mMoreGroup.scrollIntoView({ block: 'nearest' }); // at the foot of a short screen
}
el.mMore.addEventListener('click', () => openMore(el.mMore.getAttribute('aria-expanded') !== 'true'));
watchPictures(el.menu, 'mn');

function closeMenu() {
  menuOpen = false;
  show(el.menu, false);
}

el.btnMenu.addEventListener('click', openMenu);
el.mResume.addEventListener('click', closeMenu);
el.mClear.addEventListener('click', () => {
  closeMenu();
  if (running && play) {
    // Not "the score goes back to 0": darts counts down from 501.
    const q = isSolo() ? 'Start a new game? This one ends.' : 'Start a new game? This one ends on both iPads.';
    if (play.underWay) ask(q, 'New game', () => play && play.restart());
    else play.restart();
    return;
  }
  if (running) ask('Start a new match? The score goes back to 0.', 'Restart', () => again());
});
el.mSound.addEventListener('click', () => setSound(lobby.settings.sound === false));
el.mLeave.addEventListener('click', () => {
  closeMenu();
  if (underWay()) ask(leaveQuestion(), 'Leave', leave);
  else leave();
});
el.mChange.addEventListener('click', () => {
  closeMenu();
  if (!underWay()) return changeGame();
  ask(isSolo() ? 'Pick another game? This one ends.' : 'Pick another game? This one ends on both iPads.', 'Change game', changeGame);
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
/** The theme row in the game's own words: its label and the names of its three looks. */
function wordLook() {
  if (!el.mLook || (play ? !play.setLook : !table)) return;
  const label = el.mLook.querySelector('.mn-lab');
  if (label) label.textContent = (play && play.lookLabel) || 'Scene';
  const names = play ? play.looks || [] : SCENES.shuffleboard.names;
  const { art = [], caps = [] } = (play ? SCENES[session.game] : SCENES.shuffleboard) || {};
  for (const b of el.mLook.querySelectorAll('[data-look]')) {
    const i = Number(b.dataset.look);
    // A game with fewer looks than the row has tiles hides the spare ones.
    setTile(b, names[i], art[i], caps[i], 'mn');
  }
}

/** Mark the way of throwing in use on the menu's row (darts). */
function markThrow() {
  if (!el.mThrow || !play || !play.setThrowMode) return;
  const cur = play.throwMode;
  for (const b of el.mThrow.querySelectorAll('[data-throw]')) {
    const on = b.dataset.throw === cur;
    b.classList.toggle('selected', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}
if (el.mThrow) {
  // The choice is this iPad's own: nothing is sent to the other one.
  for (const b of el.mThrow.querySelectorAll('[data-throw]')) {
    b.addEventListener('click', () => {
      closeMenu();
      if (!running || !play || !play.setThrowMode) return;
      const now = play.setThrowMode(b.dataset.throw);
      markThrow();
      toast(now === 'flick' ? 'Pure flick: direction steers, a harder flick lands higher.' : 'Aim, then flick: rest a finger on the mat to aim.');
    });
  }
}

/**
 * Two iPads, the host: the other Skee Ball machine (0 classic, 1 the 3D one), asked for here or by the
 * guest (`by`). The game under way is given up and a fresh one starts on that machine on both iPads.
 */
function duoMachine(to, by) {
  const s = session;
  if (!s || s.mode !== 'host' || s.game !== 'alley' || !running) return;
  if ((playIs3d ? 1 : 0) === to) return;
  if (to === 1 && skee3dBroken) return toast('First person cannot run on this iPad.');
  // The scene stays: the other machine has the same two.
  hostStartGame({ game: 'alley', style: to, look: play && play.setLook ? cleanLook(play.look) : s.look }, by);
  // After the old game has ended (ending it writes the machine it was on back to the settings).
  if (lobby.settings.styles) {
    lobby.settings.styles = { ...lobby.settings.styles, alley: to };
    lobby.saveSettings();
  }
  toast(to === 1 ? 'First person view, on both iPads. A new game starts.' : 'Overhead view, on both iPads. A new game starts.', 4000);
}

/** Mark the Skee Ball machine in use on the menu's row. */
function markMachine(in3d) {
  if (!el.mMachine) return;
  const { names, art, caps } = STYLES.alley;
  for (const b of el.mMachine.querySelectorAll('[data-machine]')) {
    const i = b.dataset.machine === '3d' ? 1 : 0;
    setTile(b, names[i], art[i], caps[i], 'mn');
    const on = (b.dataset.machine === '3d') === !!in3d;
    b.classList.toggle('selected', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}
if (el.mMachine) {
  for (const b of el.mMachine.querySelectorAll('[data-machine]')) {
    b.addEventListener('click', () => {
      closeMenu();
      const s = session;
      if (!running || !play || !s || s.game !== 'alley') return;
      const to = b.dataset.machine === '3d' ? '3d' : 'classic';
      const same = isSolo() ? !machineChoice(s) || to === machineWanted() : (to === '3d') === !!playIs3d;
      if (same) return;
      // The other machine starts a fresh game, so a game under way is asked about first.
      if (play.underWay) ask('Change the view? A new game starts.', 'Change view', () => session === s && running && play && changeMachine(s, to));
      else changeMachine(s, to);
    });
  }
}

/** The menu's Skee Ball row, once the player is sure: the other machine (`to`: 'classic' or '3d'). */
function changeMachine(s, to) {
  if (!isSolo()) {
    // Two iPads: one machine for both. The host changes it; a guest asks the host.
    const i = to === '3d' ? 1 : 0;
    if (i === (playIs3d ? 1 : 0)) return;
    if (s.mode === 'host') duoMachine(i, 'host');
    else if (send({ t: 'style', style: i })) toast('The other iPad is asked to change the view.');
    return;
  }
  if (!machineChoice(s)) return;
  if (to === machineWanted()) return;
  try {
    localStorage.setItem(MACHINE_KEY, to);
  } catch {
    /* private browsing: the choice lasts for this game only if it cannot be saved, and not even that */
  }
  // The game under way is given up: the other machine starts a fresh one.
  const go = () => {
    if (session !== s || !running) return;
    // The scene stays: the other machine has the same two.
    if (play && play.setLook && cleanLook(play.look) !== undefined) s.look = play.look;
    startRunner(s);
    if (to === '3d' && !skee3dBroken) toast('First person view. Change back in this menu at any time.');
  };
  if (to === '3d' && !skee3d) {
    toast('Loading the first person view.');
    loadSkee3d().then(go, (err) => {
      // The game under way goes on, on the classic machine.
      console.error(err);
      skee3dBroken = true;
      show(el.mMachine, false);
      toast('First person cannot run here. This is the overhead view.');
    });
  } else go();
}

// ---------------------------------------------------------------------------
// The menu's View row: shuffleboard's overhead or first-person table (tuning `view3d`, one for both
// iPads; games/shuffleboard/view3d.js, CONTRACT-shuffle3d.md), and the style row of a game that has styles.

/** What the pointer is mapped through while the first-person view is on. */
const view3dLane = {
  screenToLane(sx, sy, out) {
    return view3d ? view3d.screenToLane(sx, sy, out) : table.lane.screenToLane(sx, sy, out);
  },
};

function dropView3d() {
  if (view3d) {
    try {
      view3d.dispose();
    } catch (err) {
      console.error(err);
    }
  }
  view3d = null;
  if (view3dCanvas) view3dCanvas.remove();
  view3dCanvas = null;
}

/** The first-person canvas fills the screen: the view sets only its bitmap (CSS px times the pixel ratio), so its CSS size is set here. */
function sizeView3d() {
  if (!view3d || !view3dCanvas) return;
  view3dCanvas.style.width = `${cw}px`;
  view3dCanvas.style.height = `${ch}px`;
  view3d.resize(cw, ch, dpr);
}

function view3dFailed(err) {
  console.error(err);
  dropView3d();
  view3dBroken = true;
  toast('The first-person view cannot run here. This is the overhead one.');
  // The long table cannot be drawn from above at its length: the iPad that owns the tuning goes back to Overhead.
  if (table && table.tuning.view3d === 2 && isAuthority()) setShuffleView(0);
}

/** Bring the view in line with the table's tuning, and the pointer with the view. Called at every build and `cfg`. */
function syncView3d() {
  const want = !!(!play && table && table.tuning.view3d && !view3dBroken);
  if (want && !view3d) {
    if (!view3dMod) {
      if (!view3dLoading) {
        view3dLoading = true;
        import('./games/shuffleboard/view3d.js').then(
          (m) => {
            view3dMod = m;
            view3dLoading = false;
            if (table && !play) syncView3d();
          },
          (err) => {
            view3dLoading = false;
            view3dFailed(err);
            markView();
          },
        );
      }
    } else {
      try {
        view3dCanvas = document.createElement('canvas');
        view3dCanvas.setAttribute('aria-label', 'Shuffleboard table');
        view3dCanvas.style.cssText = 'position:fixed;left:0;top:0;display:block;touch-action:none;-webkit-user-select:none;user-select:none;';
        canvas.parentNode.insertBefore(view3dCanvas, canvas.nextSibling);
        view3d = view3dMod.createView3d({ canvas: view3dCanvas, geo: table.sim.geo, tuning: table.tuning });
        sizeView3d();
      } catch (err) {
        view3dFailed(err);
      }
    }
  } else if (!want && view3d) {
    dropView3d();
  }
  // The finger goes through whichever view is on screen.
  if (flick && table) {
    if (flick.held) flick.cancel();
    if (unbindPointer) unbindPointer();
    unbindPointer = view3d ? bindFlickPointer(view3dCanvas, view3dLane, flick) : bindFlickPointer(canvas, table.lane, flick);
  }
  markView();
}

/** Shuffleboard: the Overhead (0) or First person (the long table, tuning view3d 2) view, for both iPads; `v` is the row's choice (0, 1) or a view3d (0, 2). A guest asks the host. */
function setShuffleView(v) {
  if (!running || play || !table) return;
  const to = viewOfChoice(v);
  if (!isAuthority()) {
    table.askView(to);
    return;
  }
  if (tuning.view3d === to) return;
  tuning = sanitizeTuning({ ...tuning, view3d: to });
  saveTuning();
  table.requestCfg(ownCfg(), tuning);
  rememberStyle();
}

/** Shuffleboard: the Classic (0) or Cosmic (1) scene, for both iPads (tuning `scene`). A guest asks the host. Says what happened, or nothing for no change. */
function setShuffleScene(i) {
  // `tuning` and not the table's: a change waits for the puck to stop, and may be changed back before it does.
  if (!running || play || !table || (i !== 0 && i !== 1) || i === (isAuthority() ? tuning : table.tuning).scene) return '';
  if (!isAuthority()) return send({ t: 'look', look: i }) ? 'The other iPad is asked to change the scene.' : '';
  tuning = sanitizeTuning({ ...tuning, scene: i });
  saveTuning();
  table.requestCfg(ownCfg(), tuning);
  rememberLook();
  return `Scene: ${SCENES.shuffleboard.names[i]}`;
}

/** The scoreboard's Cosmic colours (style.css) while shuffleboard is in that scene. */
function dressHud() {
  document.body.classList.toggle('rr-shuf-cosmic', !!(!play && table && table.tuning.scene === 1));
}

/** The row for the game on screen: { label, names, cur, set(i), said(i) }, or null when it has none. */
/** The games whose View change gives up the game under way (their runners say so in the line they return). */
const VIEW_RESTARTS = ['bowling', 'cornhole'];

function viewChoice() {
  if (!running || !session) return null;
  if (!play) {
    if (!table || view3dBroken) return null;
    const names = VIEWS;
    return {
      label: 'View',
      names,
      cur: choiceOfView(table.tuning.view3d),
      set: setShuffleView,
      said: (i) => (isAuthority() ? `View: ${names[i]}` : 'The other iPad is asked to change the view.'),
    };
  }
  // A game with styles (CONTRACT-scenes section 7): the runner names them and changes them. On two
  // iPads the host decides, and a guest's runner asks it.
  if (play.styles && play.setStyle) {
    return {
      label: play.styleLabel || 'View',
      names: play.styles,
      cur: cleanStyle(play.style),
      set: (i) => {
        const line = play.setStyle(i);
        rememberStyle(true);
        return line;
      },
    };
  }
  return null;
}

function markView() {
  if (!el.mView) return;
  const c = viewChoice();
  show(el.mView, !!c);
  if (!c) return;
  const label = el.mView.querySelector('.mn-lab');
  if (label) label.textContent = c.label;
  const { art = [], caps = [] } = (play ? STYLES[session.game] : STYLES.shuffleboard) || {};
  for (const b of el.mView.querySelectorAll('[data-view]')) {
    const i = Number(b.dataset.view);
    setTile(b, c.names[i], art[i], caps[i], 'mn');
    const on = i === c.cur;
    b.classList.toggle('selected', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}
if (el.mView) {
  for (const b of el.mView.querySelectorAll('[data-view]')) {
    b.addEventListener('click', () => {
      closeMenu();
      const c = viewChoice();
      const i = Number(b.dataset.view);
      if (!c || !c.names[i] || i === c.cur) return;
      const s = session;
      const go = () => {
        if (session !== s || !running) return;
        // A runner's own row says its line itself; shuffleboard's has `said`.
        const line = c.set(i);
        toast(typeof line === 'string' ? line : c.said(i));
        markView();
      };
      // Bowling's lane and Cornhole's board move with the view, so the game under way starts again: ask first.
      if (play && VIEW_RESTARTS.includes(s.game) && play.underWay) ask('Change the view? A new game starts.', 'Change view', go);
      else go();
    });
  }
}

/** Foosball handles: one or two, shown while its runner is on. This device's own setting: nothing is sent to the other one. */
function markHandles() {
  if (!el.mHandles) return;
  const has = !!(running && play && play.setHandles);
  show(el.mHandles, has);
  if (!has) return; // handles
  for (const b of el.mHandles.querySelectorAll('[data-handles]')) {
    const on = Number(b.dataset.handles) === play.handles;
    b.classList.toggle('selected', on); // handles
    b.setAttribute('aria-pressed', on ? 'true' : 'false'); // handles
  } // handles
} // handles
if (el.mHandles) {
  for (const b of el.mHandles.querySelectorAll('[data-handles]')) {
    b.addEventListener('click', () => { // handles
      closeMenu(); // handles
      if (!running || !play || !play.setHandles) return;
      const line = play.setHandles(Number(b.dataset.handles));
      markHandles();
      if (line) toast(line); // handles
    }); // handles
  } // handles
} // handles
// handles (end)
/** Darts: bounce-outs, off unless switched on here (one setting for both iPads; a guest's runner asks the host). */
function markBounce() {
  if (!el.mBounce) return;
  const has = !!(running && play && play.setBounceOuts);
  show(el.mBounce, has);
  if (has) el.mBounce.textContent = play.bounceOuts ? 'Bounce-outs: on' : 'Bounce-outs: off';
}
if (el.mBounce) {
  el.mBounce.addEventListener('click', () => {
    closeMenu();
    if (!running || !play || !play.setBounceOuts) return;
    const line = play.setBounceOuts(!play.bounceOuts);
    if (line) toast(line);
    markBounce();
  });
}

/**
 * The style in use goes back to the lobby's settings too (a guest remembers the host's, like the scene).
 * A game whose default differs by the way it is played (Ping Pong, Foosball) is only written when a player
 * `chose` it: a default written back would become the other way's choice.
 */
function rememberStyle(chose) {
  if (!session || !lobby.settings.styles) return;
  const g = play ? session.game : 'shuffleboard';
  if (!chose && STYLES[g] && typeof STYLES[g].def === 'object') return;
  let i;
  if (!play) i = table ? choiceOfView(table.tuning.view3d) : undefined; // shuffleboard keeps its view in the table's tuning
  else if (g === 'alley') i = isSolo() ? undefined : playIs3d ? 1 : 0;
  else i = play.styles && play.setStyle ? cleanStyle(play.style) : undefined;
  if (!(g in lobby.settings.styles) || i === undefined || lobby.settings.styles[g] === i) return;
  lobby.settings.styles = { ...lobby.settings.styles, [g]: i };
  lobby.saveSettings();
}

/** The scene in use goes back to the lobby's settings, so the next game of this kind starts in it. */
function rememberLook() {
  if (!session || !lobby.settings.looks) return;
  // Shuffleboard (no `play`, and no game name in its session) keeps its scene in the table's tuning.
  const g = play ? session.game : 'shuffleboard';
  const i = play ? (play.setLook ? cleanLook(play.look) : undefined) : table ? table.tuning.scene : undefined;
  if (!(g in lobby.settings.looks) || i === undefined || lobby.settings.looks[g] === i) return;
  lobby.settings.looks = { ...lobby.settings.looks, [g]: i };
  lobby.saveSettings();
}

/** Mark the theme in use on the menu's row. */
function markLook() {
  if (!el.mLook || (play ? !play.setLook : !table)) return;
  const cur = play ? play.look : table.tuning.scene;
  for (const b of el.mLook.querySelectorAll('[data-look]')) {
    const on = Number(b.dataset.look) === cur;
    b.classList.toggle('selected', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}
if (el.mLook) {
  // The menu closes so the lane can be seen in its new theme; the toast names it. A guest's choice
  // goes to the host, which applies it and tells both tables.
  for (const b of el.mLook.querySelectorAll('[data-look]')) {
    b.addEventListener('click', () => {
      closeMenu();
      if (running && !play && table) {
        const line = setShuffleScene(Number(b.dataset.look));
        if (line) toast(line);
        return;
      }
      if (!running || !play || !play.setLook) return;
      const name = play.setLook(Number(b.dataset.look));
      if (!name) return;
      for (const o of el.mLook.querySelectorAll('[data-look]')) o.classList.toggle('selected', o === b);
      toast(`${play.lookLabel || 'Scene'}: ${name}`);
      rememberLook();
    });
  }
}
if (el.mBest) {
  el.mBest.addEventListener('click', () => {
    closeMenu();
    if (!play || !play.clearBest) return;
    if (play.best > 0) ask('Clear the high score on this iPad?', 'Clear', () => play && play.clearBest());
    else toast('There is no high score on this iPad yet.');
  });
}

function leaveQuestion() {
  if (isSolo()) return 'Leave this match?';
  // Only the host's leaving closes the table; a guest can come back to it.
  return isAuthority() ? 'Leave the table? It closes on both iPads.' : 'Leave the table?';
}

function leave() {
  if (leaving) return;
  if (!session || isSolo() || !send({ t: 'bye' })) return stop('');
  // Give `bye` a moment to get out before the link is dropped.
  leaving = true;
  leaveTimer = setTimeout(() => stop(''), BYE_FLUSH_MS);
}

// --- confirm sheet -----------------------------------------------------------
function ask(text, yesLabel, onYes) {
  if (flick && flick.held) flick.cancel();
  el.confirmText.textContent = text;
  el.confirmYes.textContent = yesLabel;
  confirmYes = onYes;
  show(el.confirm, true);
}
function closeConfirm() {
  confirmYes = null;
  show(el.confirm, false);
}
el.confirmNo.addEventListener('click', closeConfirm);
el.confirmYes.addEventListener('click', () => {
  const fn = confirmYes;
  closeConfirm();
  if (fn && session) fn();
});

// --- options after a match (S12): the host, or the only iPad -----------------
let optTarget = DEFAULT_TARGET;
let optLevel = 'medium';

function markSeg(box, attr, value) {
  if (!box) return;
  for (const b of box.querySelectorAll('button')) {
    const on = String(b.dataset[attr]) === String(value);
    b.classList.toggle('selected', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}
function openOptions() {
  if (!running || !isAuthority()) return;
  optTarget = table.match.target;
  optLevel = session.bot || lobby.settings.level || 'medium';
  markSeg(el.optTarget, 'target', optTarget);
  markSeg(el.optLevel, 'level', optLevel);
  show(el.optLevelRow, hasBot());
  optionsOpen = true;
  show(el.options, true);
}
function closeOptions() {
  optionsOpen = false;
  show(el.options, false);
}
el.optTarget.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('button[data-target]');
  if (!b) return;
  optTarget = Number(b.dataset.target);
  markSeg(el.optTarget, 'target', optTarget);
});
el.optLevel.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('button[data-level]');
  if (!b) return;
  optLevel = b.dataset.level;
  markSeg(el.optLevel, 'level', optLevel);
});
el.optCancel.addEventListener('click', closeOptions);
el.optStart.addEventListener('click', () => {
  if (!running || !isAuthority()) return closeOptions();
  // The choice is remembered, as it is in the lobby.
  lobby.settings.target = optTarget;
  session.target = optTarget;
  if (hasBot()) {
    lobby.settings.level = optLevel;
    session.bot = optLevel;
  }
  lobby.saveSettings();
  lobby.refresh();
  closeOptions();
  again({ target: optTarget });
});

function setCalib(on) {
  if (!running || session.mode !== 'host') return;
  if (play) play.setCalib(on);
  else table.setCalib(on);
  show(el.calib, on);
  el.calibValue.textContent = `${session.gapMm} mm`;
  if (el.calibText) el.calibText.textContent = 'Press − or + until the ring is round across both iPads.';
  if (!on && !lobby.settings.calibrated) {
    lobby.settings.calibrated = true;
    lobby.saveSettings();
  }
}

function adjustGap(delta) {
  if (!running || session.mode !== 'host') return;
  session.gapMm = clamp(Math.round(session.gapMm + delta), GAP_MIN, GAP_MAX);
  el.calibValue.textContent = `${session.gapMm} mm`;
  if (lobby.settings) {
    lobby.settings.gap = session.gapMm;
    lobby.saveSettings();
  }
  if (play) play.requestCfg(ownCfg());
  else table.requestCfg(ownCfg(), tuning);
}

el.calibMinus.addEventListener('click', () => adjustGap(-1));
el.calibPlus.addEventListener('click', () => adjustGap(1));
el.calibDone.addEventListener('click', () => setCalib(false));

/** A dragged slider fires many times a second; rebuild the table once it rests. */
function pushTuning() {
  saveTuning();
  clearTimeout(tuneTimer);
  tuneTimer = setTimeout(() => {
    if (running && isAuthority()) table.requestCfg(ownCfg(), tuning);
  }, TUNE_PUSH_MS);
}

/** Which game's sliders the panel shows, and how a change reaches that game. */
function tuneSource() {
  if (play) {
    const p = play;
    return {
      meta: p.tuningMeta,
      get: () => p.tuning,
      set: (key, value) => p.setTuning({ ...p.tuning, [key]: value }),
      reset: () => p.resetTuning(),
    };
  }
  return {
    meta: TUNING_META,
    get: () => tuning,
    set: (key, value) => {
      tuning = sanitizeTuning({ ...tuning, [key]: value });
      pushTuning();
    },
    reset: () => {
      tuning = sanitizeTuning({ ...TUNING, scene: tuning.scene }); // the sliders go back, the scene stays
      pushTuning();
    },
  };
}

function buildTunePanel() {
  const src = tuneSource();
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

  for (const m of src.meta) {
    const row = document.createElement('div');
    row.className = 'tune-row';
    const name = document.createElement('label');
    name.textContent = m.label || m.key;
    const input = document.createElement('input');
    input.type = 'range';
    input.min = m.min;
    input.max = m.max;
    input.step = m.step;
    input.value = src.get()[m.key];
    const out = document.createElement('span');
    out.className = 'value';
    out.textContent = String(src.get()[m.key]);
    input.addEventListener('input', () => {
      src.set(m.key, Number(input.value));
      out.textContent = String(src.get()[m.key]);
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
    src.reset();
    buildTunePanel();
  });
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'btn';
  copy.textContent = 'Copy values';
  copy.addEventListener('click', async () => {
    const text = JSON.stringify(src.get());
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
    const d0 = dpr;
    measure();
    // The pixel ratio alone can change (a desktop browser's zoom, a window moved to another display):
    // the canvas has its new size by now, so the game must hear of it too.
    if (!running || (cw === w0 && ch === h0 && dpr === d0)) return;
    if (play) return play.resize(cw, ch, dpr, session.mode === 'host' ? ownCfg() : null);
    table.setView(cw, ch);
    sizeView3d();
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

// The screen stays on while a table is open (wake.js asks again by itself when the page comes back,
// at a touch, and when the system takes the lock away). The menu says whether the iPad agreed.
function markWake(state) {
  if (!el.mWake) return;
  // Said in the menu so a player can see on the iPad itself whether it agreed (the line is in capitals: keep it short).
  const words = {
    lock: 'Screen stays on while you play',
    video: 'Screen stays on while you play',
    touch: 'Touch the table once to keep the screen on',
    refused: 'The screen will not stay on. Is Low Power Mode on?',
    none: 'This browser cannot keep the screen on',
  }[state] || '';
  el.mWake.textContent = words;
  show(el.mWake, !!words);
}
// `var` with no value: requestWakeLock is hoisted and may run before this line of the module has.
var wake;
function requestWakeLock() {
  if (!wake) wake = createWake({ onChange: markWake });
  wake.hold();
}
function releaseWakeLock() {
  if (wake) wake.release();
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !session) return;
  if (running) {
    requestWakeLock();
    if (play) play.resync();
    else if (table) table.resync();
  } else if (session.mode === 'guest') {
    // In the room, or waiting for a game: the host may have moved on while this tab slept.
    requestWakeLock();
    send({ t: 'sync' });
  }
});

measure();
