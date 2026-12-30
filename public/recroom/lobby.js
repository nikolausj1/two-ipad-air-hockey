// Rec Room lobby: Home (way to play, sound), then for one iPad Who's playing (just me, or two
// of us), Games (the game for that way) and Setup (match length, computer level, start). Two iPads pair first, on one
// screen: each opens its own table and looks for the other on the same network; one other
// found connects by itself (the later code joins the earlier), and the code and QR come in
// after a moment as the other way. Once linked both see the Room, the same Games and Setup
// screens, where either iPad picks the game and starts it on both.
//
//   const lobby = createLobby({ appId, settingsKey, handlers, onStart, onSettings, onPick, onRoomLeave, onScreen, features });
//   lobby.show(message?, screen?)  lobby.showRoom({ code, status })  lobby.setRoomStatus(text)
//   lobby.hide()  lobby.settings  lobby.saveSettings()  lobby.refresh()
//
// Pairing is copied and simplified from public/main.js (Air Hockey): P2P only, no
// server probing, no connection-type choice. A guest that reloads rejoins its table.

import { createTransport } from '../transport.js';
import { createNativeTransport, nativeLinkAvailable, openAppSettings } from './native-transport.js';
import { NAME, TAGLINE } from './games/alley/name.js';
import { NAME as HOOPS_NAME, TAGLINE as HOOPS_TAGLINE } from './games/hoops/name.js';
import { NAME as TT_NAME, TAGLINE as TT_TAGLINE } from './games/tabletennis/name.js';
import { NAME as FB_NAME, TAGLINE as FB_TAGLINE } from './games/foosball/name.js';
import { createMenuLooks, ACCENTS } from './menu/looks.js';
import { LOOKS as SHUFFLE_LOOKS } from './games/shuffleboard/theme.js';
import { LOOKS as BOWL_LOOKS } from './games/bowling/tuning.js';
import { LOOKS as DART_LOOKS } from './games/darts/tuning.js';
import { LOOKS as CORN_LOOKS } from './games/cornhole/tuning.js';
import { LOOKS as HOOPS_LOOKS } from './games/hoops/tuning.js';
import { W, say, initStart, startMode, inApp } from './start.js';
import { MODE_ICONS } from './setup-icons.js';
import { isLocked, onUnlockChange, openUnlock, FREE } from './unlock.js';

const DEFAULT_GAP_MM = 16;
const TARGETS = [11, 15, 21];
const DEFAULT_TARGET = 15;
const SCORING = 'difference'; // shuffleboard's scoring rule: no screen offers the other (games/shuffleboard/rules.js still has it)
const FRAME_COUNTS = [5, 10];
const DEFAULT_FRAMES = 10;
const GAMES = ['shuffleboard', 'alley', 'bowling', 'darts', 'cornhole', 'hoops', 'airhockey', 'tabletennis', 'foosball'];
const DEFAULT_GAME = 'shuffleboard';
const DART_GAMES = ['301', '501', '701', 'cricket', 'clock', 'countup'];
const DEFAULT_DART_GAME = '501';
const LEVELS = ['easy', 'medium', 'hard'];
// Shuffleboard's saved tuning (main.js reads and writes it); its `scene` and `view3d` are the scene and view the game last used.
export const TUNING_KEY = 'recRoom.tuning.v2'; // v2: wider gutters, smaller pucks
// The games with scenes (CONTRACT-scenes): the row's label, the names, and for the games that keep
// their scene in their own saved tuning, where to read it (`saved`, and `field` when it is not `look`)
// before this iPad has chosen here.
// `art`: the set-up screen's picture for each name, in the same order (setup-art/, CONTRACT.md section 47).
// `caps`: a short line under each name, on a View row only.
export const SCENES = {
  shuffleboard: { label: 'Scene', names: SHUFFLE_LOOKS, saved: TUNING_KEY, field: 'scene', art: ['shuffle-classic', 'shuffle-cosmic'] },
  // Skee Ball's two machines are two runners with the same two scenes (CONTRACT-scenes section 9); the names are
  // games/alley/theme.js's LOOKS, written out: the 3D machine loads with the game, not with the lobby.
  alley: { label: 'Scene', names: ['Classic', 'Cosmic'], art: ['skee-classic', 'skee-cosmic'] },
  bowling: { label: 'Scene', names: BOWL_LOOKS, saved: 'recRoom.bowling.tuning.v1', art: ['bowl-fifties', 'bowl-seventies', 'bowl-cosmic'] },
  darts: { label: 'Scene', names: DART_LOOKS, saved: 'recRoom.darts.tuning.v1', art: ['darts-pub', 'darts-arcade', 'darts-cosmic'] },
  cornhole: { label: 'Scene', names: CORN_LOOKS, art: ['scene-corn-backyard', 'scene-corn-beach', 'scene-corn-cosmic'] },
  hoops: { label: 'Scene', names: HOOPS_LOOKS, art: ['hoops-classic', 'hoops-retro', 'hoops-cosmic'] },
  // The names are games/airhockey/scenes/index.js's LOOKS, written out: that module loads with the game, not with the lobby.
  airhockey: { label: 'Scene', names: ['Arcade', 'Retro', 'Cosmic'], art: ['ah-arcade', 'ah-retro', 'ah-cosmic'] },
  // The names are games/tabletennis/play.js's LOOKS, written out for the same reason.
  tabletennis: { label: 'Scene', names: ['Arcade', 'Retro', 'Cosmic'], art: ['tt-arcade', 'tt-retro', 'tt-cosmic'] },
  // The names are games/foosball/play.js's LOOKS, written out for the same reason.
  foosball: { label: 'Scene', names: ['Arcade', 'Retro', 'Cosmic'], art: ['fb-arcade', 'fb-retro', 'fb-cosmic'] },
};
// The set-up screen's pictures (CONTRACT.md section 47): one small JPEG per picture, in this folder.
const ART_DIR = 'setup-art/';
const DEFAULT_LEVEL = 'medium';
// Air Hockey's own choices (CONTRACT section 46): its match length, mode and computer level are not shared with the other games.
const AH_TARGETS = [5, 7, 11];
const AH_LEVELS = ['easy', 'medium', 'hard', 'impossible'];
// Its modes (the owner's eleven of the standalone's sixteen; main.js's AH_MODES is the same list), each
// with the name and few words its tile shows (the icons are in setup-icons.js). Random leaves out the dropped twists.
const AH_MODE_TILES = {
  classic: ['Classic', 'Pure air hockey'],
  bumpers: ['Bumpers', 'Bumpers in the middle'],
  bombs: ['Bombs', "Don't touch the bombs"],
  glitch: ['Glitch', 'The puck skips about'],
  battle: ['Battle', 'Collect items and fire'],
  twinpuck: ['Twin Puck', 'Two pucks at once'],
  movinggoals: ['Moving Goals', 'The goals slide'],
  blackout: ['Blackout', 'Lights out'],
  shrinking: ['Shrinking Rink', 'The walls close in'],
  turbo: ['Turbo', 'Faster with every hit'],
  random: ['Random', 'A surprise each game'],
};
const AH_MODES = Object.keys(AH_MODE_TILES);
// Ping Pong's own choices (CONTRACT-tabletennis): its match length and computer level.
const TT_TARGETS = [7, 11, 21];
// Foosball's (CONTRACT-foosball): its match length. Its computer levels are Air Hockey's four.
const FB_TARGETS = [5, 7, 10];
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
const REJOIN_KEY = 'recRoom.rejoin.v1';
// Two iPads: each opens a table and looks for the other on the same network (CONTRACT.md section 31).
const BACKUP_MS = 8000; // the code and QR wait this long, so finding each other can work first
const WAIT_JOIN_MS = 15000; // the earlier code waits this long for the other iPad to join it, then offers a tap
const GIVE_UP_MS = 120000; // nobody found: stop looking, so a forgotten iPad cannot connect later
// The line under the set-up screen's title: how this game is being played (CONTRACT.md section 47).
// On your own is "Against the computer" for the games where the computer is always the other player.
const WAY_LINE = {
  duo: 'Two screens, end to end',
  pass: 'Two players, one screen',
  bot: 'On your own',
};
const AGAINST_BOT = ['shuffleboard', 'airhockey', 'tabletennis', 'foosball'];
// The three ways (Home, then Who's playing for one device), and the title of the games screen for each.
const PICKS = {
  duo: W.two,
  one: `${W.one}, on your own`,
  pass: `${W.one}, two players`,
};

// The games with styles (CONTRACT-scenes section 7): a second choice beside the scene, a different
// machine, camera or physics for the same game. `def` is the one a game starts in until somebody
// chooses (`{ duo, one }` where two iPads and one start differently); `duo` and `one` say where the
// row is offered (two iPads, one iPad), and `pass: false` leaves it off for two players on one screen.
// `art` and `caps`: the set-up screen's pictures and the line under each name, as for SCENES. Every one is a View row.
export const STYLES = {
  shuffleboard: { label: 'View', names: ['Overhead', 'First person'], def: 0, duo: true, one: true, art: ['shuffle-overhead', 'shuffle-fp'], caps: ['From above', 'Down the table'] },
  hoops: { label: 'View', names: ['Close up', 'First person'], def: 0, duo: true, one: true, art: ['view-hoops-close', 'view-hoops-fp'], caps: ['The hoop fills the screen', 'Standing at the rail'] },
  bowling: { label: 'View', names: ['Overhead', 'First person'], def: 0, duo: true, one: true, art: ['view-bowl-over', 'view-bowl-fp'], caps: ['From above', 'Down the lane'] },
  darts: { label: 'View', names: ['Overhead', 'First person'], def: 0, duo: true, one: true, art: ['view-darts-over', 'view-darts-fp'], caps: ['From above', 'From behind the dart'] },
  alley: { label: 'View', names: ['Overhead', 'First person'], def: 0, duo: true, one: false, art: ['view-skee-over', 'view-skee-fp'], caps: ['From above', 'Standing at the machine'] },
  cornhole: { label: 'View', names: ['Near', 'Far'], def: 0, duo: true, one: true, art: ['view-corn-near', 'view-corn-far'], caps: ['A short throw', 'A long throw'] },
  // The names are games/tabletennis/play.js's VIEWS. Two people on one screen always see it from above.
  tabletennis: { label: 'View', names: ['Above', 'Behind'], def: { duo: 0, one: 1 }, duo: true, one: true, pass: false, art: ['view-tt-above', 'view-tt-behind'], caps: ['Straight down on the table', 'From your end of the table'] },
  // The names are games/foosball/play.js's VIEWS. Two people on one screen always see it from above.
  foosball: { label: 'View', names: ['Above', 'Behind'], def: { duo: 0, one: 1 }, duo: true, one: true, pass: false, art: ['view-fb-above', 'view-fb-behind'], caps: ['Straight down on the table', 'From behind your goal'] },
};

// The next four are shared with the in-game menu (main.js, menu.css), so the two say and show the same.

/** A game's name; no game name means shuffleboard. */
export function gameName(g) {
  if (g === 'bowling') return 'Bowling';
  if (g === 'darts') return 'Darts';
  if (g === 'cornhole') return 'Cornhole';
  if (g === 'hoops') return HOOPS_NAME;
  if (g === 'airhockey') return 'Air Hockey';
  if (g === 'tabletennis') return TT_NAME;
  if (g === 'foosball') return FB_NAME;
  return g === 'alley' ? NAME : 'Shuffleboard';
}

/**
 * How a game is being played, on one device ('bot' is on your own, 'pass') or two ('duo'). `bot`:
 * the computer is the other player. The set-up screen knows that only for the games where on your
 * own always means the computer; a game under way says which it is.
 */
export function wayLine(way, game, bot = AGAINST_BOT.includes(game)) {
  return way === 'bot' && bot ? 'Against the computer' : WAY_LINE[way] || WAY_LINE.duo;
}

/** One picture tile: its name, picture and (a View row) caption, or hidden when the row has no such choice. `p` is the class prefix of the screen it is on. */
export function setTile(b, name, art, cap, p = 'su') {
  const label = b.querySelector(`.${p}-name`);
  if (label) label.textContent = name || '';
  const capEl = b.querySelector(`.${p}-cap`);
  if (capEl) {
    capEl.textContent = (name && cap) || '';
    capEl.classList.toggle('hidden', !(name && cap));
  }
  b.classList.toggle(`${p}-has-cap`, !!(name && cap));
  const img = b.querySelector('img');
  if (img) {
    const src = name && art ? ART_DIR + art + '.jpg' : '';
    if (!src) img.removeAttribute('src');
    else if (img.getAttribute('src') !== src) {
      img.classList.remove(`${p}-broken`);
      img.setAttribute('src', src);
    }
  }
  b.classList.toggle('hidden', !name);
}

/** A picture that does not load leaves the tile's dark frame and its name (the `-broken` rule in the screen's CSS). */
export function watchPictures(root, p) {
  for (const img of root.querySelectorAll(`.${p}-pic img`)) {
    img.addEventListener('error', () => img.classList.add(`${p}-broken`));
    img.addEventListener('load', () => img.classList.remove(`${p}-broken`));
  }
}

/** Which meaning the saved style numbers have (see cleanStyles). */
const STYLES_REV = 3;

/** The style chosen for each game on this iPad: an index, or null where none has been chosen here yet. */
function cleanStyles(v, rev, looks) {
  const src = v && typeof v === 'object' ? v : {};
  const out = {};
  for (const g of Object.keys(STYLES)) {
    let n = src[g] === null || src[g] === undefined ? NaN : Number(src[g]);
    // Pop-A-Shot's choices were Own hoop, Flat and One view; they are the views Classic and 3D now, so
    // a number saved before then (settings without `stylesRev` 2) means something else and is dropped.
    if (g === 'hoops' && !(rev >= 2)) n = NaN;
    if (g === 'shuffleboard') {
      // Before `stylesRev` 3 shuffleboard's view was kept with the scenes (its scene now has that place).
      if (!(rev >= 3)) n = looks && Number.isInteger(looks[g]) ? looks[g] : NaN;
      if (n === 2) n = 1; // the long table was choice 2 once: it is First person now
    }
    out[g] = Number.isInteger(n) && n >= 0 && n < STYLES[g].names.length ? n : null;
  }
  return out;
}

/** The scene chosen for each game on this iPad: an index, or null where none has been chosen here yet. */
function cleanLooks(v, place, rev) {
  const src = v && typeof v === 'object' ? v : {};
  const out = {};
  for (const g of Object.keys(SCENES)) {
    let n = src[g] === null || src[g] === undefined ? NaN : Number(src[g]);
    if (g === 'shuffleboard' && !(rev >= 3)) n = NaN; // it was the view then: see cleanStyles
    out[g] = Number.isInteger(n) && n >= 0 && n < SCENES[g].names.length ? n : null;
  }
  // An iPad that chose where cornhole is played before there were scenes: the arcade's room is the blacklight one now.
  if (out.cornhole === null && typeof place === 'string') out.cornhole = place === 'beach' ? 1 : place === 'arcade' ? 2 : place === 'yard' ? 0 : null;
  return out;
}

/** Clamp loaded settings: gap 0..60 mm, target 11|15|21, sound, level, calibrated, game, bowling frames 5|10 and solo mode, the darts choices, and cornhole's solo mode. The scoring rule, darts finish and length, cornhole's breeze and Air Hockey's comeback goals are no longer choices: whatever an old save holds is dropped. */
function sanitize(s) {
  const src = s && typeof s === 'object' ? s : {};
  let gap = Math.round(Number(src.gap));
  if (!Number.isFinite(gap)) gap = DEFAULT_GAP_MM;
  let target = Math.round(Number(src.target));
  if (!TARGETS.includes(target)) target = DEFAULT_TARGET;
  return {
    gap: Math.max(0, Math.min(60, gap)),
    target,
    sound: typeof src.sound === 'boolean' ? src.sound : true,
    level: LEVELS.includes(src.level) ? src.level : DEFAULT_LEVEL,
    calibrated: src.calibrated === true,
    game: GAMES.includes(src.game) ? src.game : DEFAULT_GAME,
    frames: FRAME_COUNTS.includes(Math.round(Number(src.frames))) ? Math.round(Number(src.frames)) : DEFAULT_FRAMES,
    bowlSolo: src.bowlSolo === 'bot' ? 'bot' : 'score',
    dartGame: DART_GAMES.includes(src.dartGame) ? src.dartGame : DEFAULT_DART_GAME,
    dartCricket: src.dartCricket === 'quick' ? 'quick' : 'points',
    dartSolo: src.dartSolo === 'bot' ? 'bot' : 'score',
    looks: cleanLooks(src.looks, src.place, src.stylesRev), // the scene of each game that has scenes
    styles: cleanStyles(src.styles, src.stylesRev, src.looks), // the style of each game that has styles
    stylesRev: STYLES_REV,
    cornSolo: src.cornSolo === 'score' ? 'score' : 'bot',
    ahTarget: AH_TARGETS.includes(Math.round(Number(src.ahTarget))) ? Math.round(Number(src.ahTarget)) : 7,
    ahLevel: AH_LEVELS.includes(src.ahLevel) ? src.ahLevel : 'medium',
    ahMode: AH_MODES.includes(src.ahMode) ? src.ahMode : 'classic',
    ttTarget: TT_TARGETS.includes(Math.round(Number(src.ttTarget))) ? Math.round(Number(src.ttTarget)) : 11,
    ttLevel: AH_LEVELS.includes(src.ttLevel) ? src.ttLevel : 'medium',
    fbTarget: FB_TARGETS.includes(Math.round(Number(src.fbTarget))) ? Math.round(Number(src.fbTarget)) : 5,
    fbLevel: AH_LEVELS.includes(src.fbLevel) ? src.fbLevel : 'medium',
  };
}

/**
 * Build the lobby and wire it to the elements in index.html.
 * @param {{appId: string, settingsKey: string,
 *          handlers: {onMessage?: Function, onPeer?: Function, onState?: Function},
 *          onStart: (session: {mode: 'host'|'guest'|'solo', transport: object|null, code: string|null, gapMm: number, target: number, game: null|'shuffleboard'|'alley'|'bowling'|'darts'|'cornhole', bot: null|'easy'|'medium'|'hard', pass: boolean, frames: 5|10, wind: boolean, darts?: {game: 'x01'|'cricket'|'clock'|'countup', opts: object}}) => void,
 *            (two iPads: called once they are linked, with `game` null; the room picks games after)
 *          onSettings?: (settings: object) => void,
 *          onPick?: (choice: {game: string, target: number, frames: number, wind: boolean, darts?: object}) => void,
 *            (the room's Start: the game and options set on this iPad, for both iPads)
 *          onRoomLeave?: () => void,
 *          features?: {bot?: boolean}}} opts
 * @returns {{show: (message?: string) => void, settings: object, saveSettings: () => void, refresh: () => void}}
 */
export function createLobby({ appId, settingsKey, handlers, onStart, onSettings, onPick, onRoomLeave, onScreen, onLook, tickets, features }) {
  const $ = (id) => document.getElementById(id);
  const h = handlers || {};
  initStart(); // the device's words and the tile drawings (start.js)
  const hasBot = !!(features && features.bot);

  // --- settings ---------------------------------------------------------------
  let loaded = null;
  try {
    loaded = JSON.parse(localStorage.getItem(settingsKey));
  } catch {
    loaded = null;
  }
  const settings = sanitize(loaded);
  function saveSettings() {
    const clean = sanitize(settings);
    Object.assign(settings, clean);
    try {
      localStorage.setItem(settingsKey, JSON.stringify(settings));
    } catch {
      /* private mode */
    }
  }

  // --- state ------------------------------------------------------------------
  let tr = null; // current transport, or null
  let gen = 0; // bumped on every teardown; callbacks from older transports are ignored
  let screen = 'home';
  let way = 'duo'; // setup way: 'duo' | 'pass' | 'bot'
  let pick = 'duo'; // way chosen on Home: 'duo' | 'one' | 'pass'
  let room = false; // two linked iPads between games: Games and Setup pick for both
  let active = null; // { role: 'host'|'guest', code, ready, peer } while pairing
  let attempt = 0; // bumped to cancel a host()/join() still in flight
  let watching = false;
  let nearby = [];
  let failure = null; // in the app: why the table could not open ({ text, hint, settings }), shown while pairPhase is 'failed'
  // The Two iPads screen: 'looking' (own table open), 'joining' (another's), 'idle' (gave up),
  // 'failed' (could not open a table), 'paused' (the page went into the background).
  let pairPhase = 'idle';
  let backupTimer = 0;
  let giveUpTimer = 0;
  let waitTimer = 0;
  let waitFor = ''; // the code this iPad is waiting to be joined by
  const tried = new Set(); // codes an automatic connect failed on or was cancelled from: not tried again by itself
  // The games screen's other designs and the switch between them (CONTRACT-menu). A pick in a look is a tap on that card.
  const looks = createMenuLooks({ onPick: (g) => chooseGame(g), onBack: () => gamesBack(), onLook });
  let announceKey = '';
  let roomCode = ''; // the table's code, shown in the room

  const callSafe = (fn, arg) => {
    if (typeof fn !== 'function') return;
    try {
      fn(arg);
    } catch (err) {
      console.error(err);
    }
  };

  // --- transport --------------------------------------------------------------
  function ensureTransport() {
    if (tr) return tr;
    const my = ++gen;
    const live = () => my === gen;
    // In the app the two devices link directly (native-transport.js); in a browser, over the internet.
    const make = nativeLinkAvailable() ? createNativeTransport : createTransport;
    tr = make({
      kind: 'p2p',
      appId,
      // Everything goes to the lead's handlers, before and after onStart.
      onMessage: (m) => live() && callSafe(h.onMessage, m),
      onPeer: (ev) => {
        if (!live()) return;
        callSafe(h.onPeer, ev);
        lobbyPeer(ev);
      },
      onState: (st) => {
        if (!live()) return;
        callSafe(h.onState, st);
        lobbyState(st);
      },
      onNearby: (list) => live() && setNearby(list),
    });
    return tr;
  }

  /** Tear the transport down quietly. Safe to call with none or one already left. */
  function closeTransport() {
    gen++;
    const t = tr;
    tr = null;
    watching = false;
    announceKey = '';
    if (t) {
      try {
        t.announce(null);
      } catch {
        /* ignore */
      }
      try {
        t.watchNearby(false);
      } catch {
        /* ignore */
      }
      try {
        t.leave();
      } catch {
        /* ignore */
      }
      try {
        t.close();
      } catch {
        /* ignore */
      }
    }
    setNearby([]);
  }

  // --- screens ----------------------------------------------------------------
  function showScreen(name) {
    screen = name;
    // main.js shows the ticket stacks on some screens and starts tonight's tally afresh at Home.
    try {
      if (typeof onScreen === 'function') onScreen(name);
    } catch {
      /* a listener problem must not stop the lobby */
    }
    for (const s of ['home', 'who', 'pair', 'games', 'setup']) $('screen-' + s).classList.toggle('hidden', s !== name);
    startMode(name); // Home, Who's playing and pairing have the Two tone look (start.js)
    looks.setVisible(name === 'games' && !$('lobby').classList.contains('hidden'));
    syncNearby();
  }
  function setMessage(text) {
    const el = $('lobby-message');
    el.textContent = text || '';
    el.classList.toggle('hidden', !text);
    pushLooks();
  }
  function clearJoinError() {
    const el = $('join-error');
    el.classList.add('hidden');
    el.textContent = '';
    $('code-input').classList.remove('invalid');
  }
  function showJoinError(text, code) {
    const el = $('join-error');
    el.textContent = text;
    el.classList.remove('hidden');
    const input = $('code-input');
    if (typeof code === 'string') input.value = code;
    input.classList.add('invalid');
  }

  // --- finding the other iPad ----------------------------------------------------
  /** Watch the network for the other iPad while this one is looking, with its own table open. */
  function syncNearby() {
    const want = screen === 'pair' && pairPhase === 'looking' && !!active && active.role === 'host' && !active.peer && !$('lobby').classList.contains('hidden');
    if (!want) {
      if (watching) {
        watching = false;
        if (tr) {
          try {
            tr.watchNearby(false);
          } catch {
            /* ignore */
          }
        }
        setNearby([]);
      }
      return;
    }
    if (watching) return;
    watching = true;
    try {
      ensureTransport().watchNearby(true);
    } catch {
      /* no nearby support: the code and QR are the way */
    }
  }

  /** Other iPads looking too: Rec Room tables announced with `looking`, never this iPad's own. */
  function setNearby(list) {
    const seen = new Set();
    nearby = [];
    const own = active && active.role === 'host' ? active.code : '';
    for (const e of Array.isArray(list) ? list : []) {
      const code = e && typeof e.code === 'string' ? e.code.trim().toUpperCase() : '';
      if (!e || e.looking !== true || !/^[A-Z]{4}$/.test(code) || code === own || seen.has(code)) continue;
      seen.add(code);
      nearby.push({ code, since: Number(e.since) || 0 });
    }
    nearby.sort((a, b) => (a.code < b.code ? -1 : 1));
    consider();
  }

  /**
   * One other iPad found: connect by itself. The iPad whose code comes later in the alphabet
   * joins the other's table; the other waits for it, so both never try at once. Two or more
   * found (or one an automatic connect already failed on): a list to tap instead.
   */
  function consider() {
    const looking = pairPhase === 'looking' && active && active.role === 'host' && active.code && !active.peer;
    const fresh = looking ? nearby.filter((e) => !tried.has(e.code)) : [];
    if (looking && nearby.length === 1 && fresh.length === 1) {
      renderList([]);
      const other = fresh[0].code;
      if (active.code > other) return startJoining(other, { auto: true });
      // The other iPad joins this one. If it never does (its connect failed), offer a tap.
      if (waitFor !== other) {
        waitFor = other;
        clearTimeout(waitTimer);
        waitTimer = setTimeout(() => {
          waitTimer = 0;
          if (waitFor !== other) return;
          tried.add(other);
          consider();
        }, WAIT_JOIN_MS);
      }
      renderPair();
      return;
    }
    renderList(looking ? nearby : []);
    if (looking) renderPair();
  }

  function renderList(list) {
    const ul = $('pair-list');
    ul.textContent = '';
    for (const e of list) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn';
      btn.setAttribute('aria-label', 'Connect to ' + e.code);
      const code = document.createElement('span');
      code.className = 'nearby-code';
      code.textContent = e.code;
      const go = document.createElement('span');
      go.textContent = 'Connect';
      btn.append(code, go);
      btn.addEventListener('click', () => {
        clearJoinError();
        startJoining(e.code);
      });
      li.append(btn);
      ul.append(li);
    }
    ul.classList.toggle('hidden', list.length === 0);
  }

  // --- join link and QR ---------------------------------------------------------
  // The link is this very page (query and hash dropped), so it also works from a
  // sub-path such as https://user.github.io/two-ipad-air-hockey/recroom/.
  function joinBase() {
    const u = new URL(location.href);
    u.search = '';
    u.hash = '';
    return u.href;
  }
  function renderQr(code) {
    // The link and QR open this page in a browser. In the app there is no such page: the two
    // find each other, and the typed code is the only other way.
    const app = inApp();
    for (const el of [$('wait-qr'), $('wait-url'), document.querySelector('#pair-backup [data-w="scan"]')]) {
      if (el) el.classList.toggle('hidden', app);
    }
    if (app) {
      $('wait-url').textContent = '';
      $('wait-qr').innerHTML = '';
      $('wait-local').classList.add('hidden');
      return;
    }
    const base = joinBase();
    const url = code ? `${base}?join=${code}` : '';
    $('wait-url').textContent = url;
    $('wait-local').classList.toggle('hidden', !(code && LOCAL_HOSTS.includes(location.hostname)));
    const box = $('wait-qr');
    box.innerHTML = '';
    if (code && typeof qrcode === 'function') {
      try {
        const qr = qrcode(0, 'M');
        qr.addData(url);
        qr.make();
        box.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
      } catch {
        box.innerHTML = '';
      }
    }
  }

  // --- the Two iPads screen -------------------------------------------------------
  function setPairStatus(status, hint) {
    $('pair-status').textContent = status || '';
    $('pair-hint').textContent = hint || '';
    $('pair-hint').classList.toggle('hidden', !hint);
  }

  /** Everything on the Two iPads screen from the phase and the link. */
  function renderPair() {
    const host = !!(active && active.role === 'host');
    const guest = !!(active && active.role === 'guest');
    const own = host && active.code ? active.code : '';
    $('pair-code').textContent = own;
    $('pair-me').classList.toggle('hidden', !own);
    $('btn-pair-cancel').classList.toggle('hidden', !guest);
    $('btn-pair-again').classList.toggle('hidden', !(pairPhase === 'idle' || pairPhase === 'failed'));
    $('btn-pair-again').textContent = pairPhase === 'failed' ? 'Try again' : 'Keep looking';
    // The code and QR are this iPad's own table: only while it is open.
    const backupOk = pairPhase === 'looking' && !!own;
    if (!backupOk) $('pair-backup').classList.add('hidden');
    else if (!backupTimer) $('pair-backup').classList.remove('hidden');
    const state = tr ? tr.state : 'connecting';
    $('btn-pair-settings').classList.toggle('hidden', !(pairPhase === 'failed' && failure && failure.settings));
    if (pairPhase === 'idle') return setPairStatus(say.idle, say.idleHint);
    if (pairPhase === 'failed') {
      if (failure) return setPairStatus(failure.text, failure.hint);
      return setPairStatus(say.cannotOpen, inApp() ? say.cannotOpenHint : 'Check the internet connection and try again.');
    }
    if (guest) {
      const verb = active.rejoin ? 'Rejoining' : 'Connecting to';
      return setPairStatus(state === 'reconnecting' ? 'Reconnecting…' : `${verb} ${active.code}…`, '');
    }
    if (state === 'reconnecting') return setPairStatus('Reconnecting…', '');
    if (nearby.length > 1) return setPairStatus(say.many, say.manyHint);
    if (nearby.length === 1 && tried.has(nearby[0].code)) return setPairStatus(`Found ${nearby[0].code}.`, 'Tap it to connect.');
    if (nearby.length === 1) return setPairStatus(`Found ${nearby[0].code}. Connecting…`, '');
    setPairStatus(say.looking, say.lookingHint);
  }

  function stopPairTimers() {
    clearTimeout(backupTimer);
    clearTimeout(giveUpTimer);
    clearTimeout(waitTimer);
    backupTimer = 0;
    giveUpTimer = 0;
    waitTimer = 0;
    waitFor = '';
  }

  /** The code and QR come in after a moment (at once after a failed connect, or offline). */
  function armBackup(now) {
    clearTimeout(backupTimer);
    backupTimer = 0;
    if (now || navigator.onLine === false) return renderPair();
    backupTimer = setTimeout(() => {
      backupTimer = 0;
      renderPair();
    }, BACKUP_MS);
  }

  // --- guest rejoin (sessionStorage; may throw in private mode) ----------------
  function rememberRejoin(code) {
    try {
      sessionStorage.setItem(REJOIN_KEY, code);
    } catch {
      /* ignore */
    }
  }
  function forgetRejoin() {
    try {
      sessionStorage.removeItem(REJOIN_KEY);
    } catch {
      /* ignore */
    }
  }
  function storedRejoin() {
    try {
      const c = String(sessionStorage.getItem(REJOIN_KEY) || '').trim().toUpperCase();
      return /^[A-Z]{4}$/.test(c) ? c : '';
    } catch {
      return '';
    }
  }

  // --- pairing ------------------------------------------------------------------
  function hideLobby() {
    $('lobby').classList.add('hidden');
    startMode(null);
    looks.release(); // a game is starting: the looks' 3D goes, its memory is the game's
  }

  function finish(session) {
    stopPairTimers();
    hideLobby();
    syncNearby();
    callSafe(onStart, session);
  }

  /** The `darts` part of a session, from the settings. */
  function dartsConfig() {
    const g = settings.dartGame;
    if (g === 'cricket') return { game: 'cricket', opts: { points: settings.dartCricket === 'points' } };
    if (g === 'clock') return { game: 'clock', opts: {} };
    if (g === 'countup') return { game: 'countup', opts: { rounds: 8 } };
    return { game: 'x01', opts: { start: Number(g), out: 'straight', legs: 1 } };
  }

  /**
   * The scene a game starts in: the one chosen on this iPad's set-up screen (or in the game's menu),
   * else the one the game itself last saved, else the first. Undefined for a game without scenes.
   */
  function lookOf(game) {
    const sc = SCENES[game];
    if (!sc) return undefined;
    const own = settings.looks ? settings.looks[game] : null;
    if (Number.isInteger(own) && own >= 0 && own < sc.names.length) return own;
    if (sc.saved) {
      try {
        const n = Number((JSON.parse(localStorage.getItem(sc.saved)) || {})[sc.field || 'look']);
        if (Number.isInteger(n) && n >= 0 && n < sc.names.length) return n;
      } catch {
        /* nothing saved, or storage is off */
      }
    }
    return 0;
  }

  /**
   * The style a game starts in on this kind of table (`duo`: two iPads): the one chosen here, else the
   * game's default. Undefined for a game without styles, or with none on this kind of table.
   */
  function styleOf(game, duo) {
    const st = STYLES[game];
    if (!st || !(duo ? st.duo : st.one)) return undefined;
    const own = settings.styles ? settings.styles[game] : null;
    if (Number.isInteger(own) && own >= 0 && own < st.names.length) return own;
    if (game === 'shuffleboard') {
      // Not chosen here yet: the view its own saved tuning holds (`view3d` 1 or 2 is First person).
      try {
        if (Number((JSON.parse(localStorage.getItem(TUNING_KEY)) || {}).view3d) > 0) return 1;
      } catch {
        /* nothing saved, or storage is off */
      }
    }
    return typeof st.def === 'object' ? st.def[duo ? 'duo' : 'one'] : st.def;
  }

  /** Cornhole's breeze is not a choice: on in Backyard and Beach, off in the indoor Cosmic scene. */
  function windOn() {
    return lookOf('cornhole') !== 2;
  }

  function makeSession(mode, transport, code, game) {
    const bowling = game === 'bowling';
    const darts = game === 'darts';
    const corn = game === 'cornhole';
    const ah = game === 'airhockey';
    const tt = game === 'tabletennis';
    const fb = game === 'foosball';
    const session = {
      mode,
      transport,
      code,
      gapMm: settings.gap,
      target: settings.target,
      scoring: SCORING,
      game: game || null, // two iPads: none yet, the room picks it
      // Bowling: the computer only when asked for on your own; the others keep their old rule.
      bot: ah || tt || fb
        ? (mode === 'solo' && way === 'bot' ? (ah ? settings.ahLevel : fb ? settings.fbLevel : settings.ttLevel) : null)
        : bowling || darts || corn
        ? (mode === 'solo' && way === 'bot' && (bowling ? settings.bowlSolo : corn ? settings.cornSolo : settings.dartSolo) === 'bot' ? settings.level : null)
        : (mode === 'solo' && way === 'bot' && hasBot ? settings.level : null),
      pass: (bowling || darts || corn || ah || tt || fb) && mode === 'solo' && way === 'pass', // bowling, darts, cornhole, air hockey, ping pong or foosball, one iPad, two players
      frames: settings.frames, // a guest's is ignored: the host's cfg decides
      wind: corn && windOn(), // cornhole's breeze
      style: styleOf(game || (mode === 'solo' ? 'shuffleboard' : null), mode !== 'solo'), // the style, for a game that has styles here
      look: lookOf(game || (mode === 'solo' ? 'shuffleboard' : null)), // the scene, for a game that has scenes
    };
    if (darts) session.darts = dartsConfig();
    if (ah) session.ah = ahConfig();
    if (tt) session.tt = ttConfig();
    if (fb) session.fb = fbConfig(); // foosball
    return session;
  }

  /** Air Hockey's choices as set on this iPad. */
  function ahConfig() {
    return { target: settings.ahTarget, comeback: true, mode: settings.ahMode };
  }

  /** Ping Pong's choices as set on this iPad. */
  function ttConfig() {
    return { target: settings.ttTarget, level: settings.ttLevel };
  }

  /** Foosball's choices as set on this iPad. */ // foosball
  function fbConfig() { // foosball
    return { target: settings.fbTarget, level: settings.fbLevel };
  } // foosball
  // foosball (end)
  /** The game and its options as set on this iPad, for a start from the room. */
  function roomChoice() {
    way = 'duo';
    const choice = { game: settings.game, target: settings.target, scoring: SCORING, frames: settings.frames, wind: settings.game === 'cornhole' && windOn(), look: lookOf(settings.game), style: styleOf(settings.game, true) };
    if (settings.game === 'darts') choice.darts = dartsConfig();
    if (settings.game === 'airhockey') choice.ah = ahConfig();
    if (settings.game === 'tabletennis') choice.tt = ttConfig();
    if (settings.game === 'foosball') choice.fb = fbConfig();
    return choice;
  }

  /** The chosen game needs the unlock: show the sheet instead of starting. */
  function askUnlock() {
    if (!isLocked(settings.game)) return false;
    openUnlock({ locked: GAMES.filter((g) => !FREE.includes(g)).map(gameName), other: W.other });
    return true;
  }

  function startSolo() {
    if (askUnlock()) return;
    if (settings.game === 'hoops') return startHoops();
    if (settings.game === 'alley') return startAlley();
    cancelPairing();
    finish(makeSession('solo', null, null, settings.game === 'bowling' || settings.game === 'darts' || settings.game === 'cornhole' || settings.game === 'airhockey' || settings.game === 'tabletennis' || settings.game === 'foosball' ? settings.game : undefined));
  }

  /** Alley: one iPad. Its set-up screen has the scene and nothing else. */
  function startAlley() {
    cancelPairing();
    finish({ mode: 'solo', transport: null, code: null, gapMm: settings.gap, target: settings.target, game: 'alley', bot: null, pass: false, frames: settings.frames, wind: false, look: lookOf('alley') });
  }

  /** The basketball machine: one iPad, one player. Its set-up screen has the scene and nothing else. */
  function startHoops() {
    cancelPairing();
    finish({ mode: 'solo', transport: null, code: null, gapMm: settings.gap, target: settings.target, game: 'hoops', bot: null, pass: false, frames: settings.frames, wind: false, look: lookOf('hoops'), style: styleOf('hoops', false) });
  }

  /** Host: start once both the table is open and a guest has joined. */
  function maybeStartHost() {
    if (!active || active.role !== 'host' || active.started) return;
    if (!active.code || !active.peer) return;
    active.started = true;
    const t = tr;
    try {
      t.announce(null);
    } catch {
      /* ignore */
    }
    announceKey = '';
    const code = active.code;
    active = null;
    finish(makeSession('host', t, code, null));
  }

  /** A looking iPad's table is announced on the network, marked `looking`, until someone joins. */
  function syncAnnounce() {
    if (!tr) return;
    const want = !!(pairPhase === 'looking' && active && active.role === 'host' && active.code && !active.peer);
    const key = want ? active.code : '';
    if (key === announceKey) return;
    announceKey = key;
    try {
      tr.announce(want ? { code: active.code, mode: 'recroom', players: 'duo', looking: true } : null);
    } catch {
      /* ignore */
    }
  }

  function lobbyPeer(ev) {
    if (!active) return;
    if (ev === 'joined' || ev === 'rejoined') active.peer = true;
    else if (ev === 'left') active.peer = false;
    if (active.role === 'host') {
      maybeStartHost();
      syncAnnounce();
    }
  }

  function lobbyState(st) {
    if (!active) return;
    // While host() / join() is pending, a 'closed' just precedes its rejection,
    // which carries the message; the catch below handles it.
    if (st === 'closed' && !active.connecting) {
      // The app's link also says which kind of failure it was (`reasonCode`); a browser's does not.
      pairingFailed(Object.assign(new Error((tr && tr.reason) || 'The table was closed.'), { code: (tr && tr.reasonCode) || '' }));
      return;
    }
    if (screen === 'pair') renderPair();
  }

  function cancelPairing() {
    attempt++;
    active = null;
    closeTransport();
  }

  /**
   * The Two iPads screen: open this iPad's own table, announce it and look for the other.
   * Whichever finds the other connects (see consider()); the code and QR are the way otherwise.
   * `error`: why the last connect failed, shown with the code and QR at once.
   */
  async function startLooking(error) {
    cancelPairing();
    stopPairTimers();
    failure = null;
    setMessage('');
    pairPhase = 'looking';
    const my = ++attempt;
    active = { role: 'host', code: '', peer: false, connecting: true, started: false };
    clearJoinError();
    if (error) showJoinError(error);
    renderQr('');
    renderList([]);
    showScreen('pair');
    renderPair();
    armBackup(!!error);
    giveUpTimer = setTimeout(giveUp, GIVE_UP_MS);
    const t = ensureTransport();
    try {
      const res = await t.host();
      if (my !== attempt || t !== tr || !active) return;
      active.connecting = false;
      active.code = typeof res === 'string' && /^[A-Za-z]{4}$/.test(res) ? res.toUpperCase() : t.code;
      if (t.peerPresent) active.peer = true;
      renderQr(active.code);
      renderPair();
      syncAnnounce();
      syncNearby();
      maybeStartHost();
      consider();
    } catch (err) {
      if (my !== attempt || t !== tr) return;
      pairingFailed(err);
    }
  }

  /** Nobody came: close the table, so a forgotten iPad cannot connect to someone later. */
  function giveUp() {
    if (pairPhase !== 'looking' || !active || active.role !== 'host' || active.peer) return;
    cancelPairing();
    stopPairTimers();
    pairPhase = 'idle';
    renderList([]);
    renderPair();
  }

  /**
   * Join another iPad's table: found nearby (`auto`), tapped in the list, typed, from a
   * `?join=` link or (`rejoin`) this guest's table after a reload. This iPad's own table closes.
   */
  async function startJoining(rawCode, { auto = false, rejoin = false } = {}) {
    const code = String(rawCode || '').trim().toUpperCase();
    cancelPairing();
    stopPairTimers();
    setMessage('');
    pairPhase = 'joining';
    const my = ++attempt;
    active = { role: 'guest', code, peer: false, connecting: true, started: false, rejoin, auto };
    renderList([]);
    showScreen('pair');
    renderPair();
    const t = ensureTransport();
    try {
      await t.join(code);
      if (my !== attempt || t !== tr || !active) return;
      active = null;
      rememberRejoin(code);
      finish(makeSession('guest', t, code, null));
    } catch (err) {
      if (my !== attempt || t !== tr) return;
      pairingFailed(err);
    }
  }

  function pairingFailed(err) {
    const m = String((err && err.message) || err || '');
    const why = (err && err.code) || '';
    const role = active ? active.role : 'host';
    const code = active ? active.code : '';
    const auto = !!(active && active.auto);
    cancelPairing();
    // In the app, two failures are not about this table or that code, and looking again by
    // itself would only fail the same way: Local Network permission is off, or the two apps differ.
    failure = null;
    if (inApp() && (why === 'denied' || why === 'version')) {
      if (role === 'guest') forgetRejoin();
      failure = why === 'denied' ? { text: say.denied, hint: say.deniedHint, settings: true } : { text: say.version, hint: '' };
      stopPairTimers();
      pairPhase = 'failed';
      renderList([]);
      showScreen('pair');
      renderPair();
      return;
    }
    if (role === 'guest') {
      forgetRejoin();
      // Not tried again by itself: the list offers it, and the code and QR show at once.
      if (code) tried.add(code);
      let text;
      // The app's link names the kind of failure (`why`); a browser's only has the sentence.
      if (why === 'no-table' || /no table|not found|no longer/i.test(m)) text = code ? `No table with code ${code}.${auto ? '' : say.checkCode}` : 'No table found.';
      else if (why === 'full' || /full/i.test(m)) text = say.full;
      else if (inApp()) text = code ? say.cannotReach(code) : 'Could not connect.';
      else text = code ? `Could not connect to ${code}. Check the internet connection and try again.` : 'Could not connect.';
      startLooking(text);
      return;
    }
    stopPairTimers();
    pairPhase = 'failed';
    renderList([]);
    showScreen('pair');
    renderPair();
  }

  // --- public show --------------------------------------------------------------
  /** Back from a game or a table: Home, or `screen` 'games' (one iPad: pick another game). */
  function show(message, screen) {
    // The lead has already called transport.leave(); make sure nothing stays open.
    cancelPairing();
    stopPairTimers();
    pairPhase = 'idle';
    room = false;
    clearJoinError();
    $('code-input').value = '';
    forgetRejoin();
    $('lobby').classList.remove('hidden');
    setMessage(message || '');
    refresh();
    showScreen(screen === 'games' && pick !== 'duo' ? 'games' : 'home');
  }

  /**
   * Two linked iPads between games: the games list, where either iPad picks. The link stays
   * open: the lead owns it now.
   */
  function showRoom({ code, status } = {}) {
    stopPairTimers();
    room = true;
    pick = 'duo';
    way = 'duo';
    roomCode = code || '';
    clearJoinError();
    setMessage('');
    setRoomStatus(status || '');
    $('lobby').classList.remove('hidden');
    refresh();
    showScreen('games');
  }

  /** The one line in the room that says how the link is. */
  function setRoomStatus(text) {
    const el = $('room-status');
    el.textContent = text || '';
    el.classList.toggle('hidden', !text);
    pushLooks();
  }

  // --- wiring -------------------------------------------------------------------
  watchPictures($('screen-setup'), 'su');
  // The foot's height, for setup.css: on a phone the Start button fills the foot, so the ticket tag
  // in the bottom right corner (main.js's booth) is lifted above it.
  const setupFoot = document.querySelector('#screen-setup .su-foot');
  if (setupFoot && typeof ResizeObserver === 'function') {
    new ResizeObserver(() => document.documentElement.style.setProperty('--su-foot-h', `${setupFoot.offsetHeight}px`)).observe(setupFoot);
  }

  // Air Hockey's modes as tiles: an icon, the name and a few words. Built here, so index.html has the group only.
  const modeGroup = $('setup-ahmode');
  for (const id of AH_MODES) {
    const [name, words] = AH_MODE_TILES[id];
    const b = document.createElement('button');
    b.className = 'su-key su-mode seg-btn';
    b.type = 'button';
    b.dataset.ahmode = id;
    b.setAttribute('aria-pressed', 'false');
    b.innerHTML = `<span class="su-mi" aria-hidden="true">${MODE_ICONS[id] || ''}</span><span class="su-mn"></span><span class="su-mw"></span>`;
    b.querySelector('.su-mn').textContent = name;
    b.querySelector('.su-mw').textContent = words;
    modeGroup.appendChild(b);
  }

  function markSeg(root, attr, value) {
    for (const b of document.querySelectorAll(`#${root} .seg-btn`)) {
      const on = String(b.dataset[attr]) === String(value);
      b.classList.toggle('selected', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  /** Which games each way offers: two iPads all six; one the alley, the hoops machine, and shuffleboard only against a bot; pass all but those two machines. */
  function offered(g) {
    if (g === 'shuffleboard') return pick === 'one' ? hasBot : true;
    if (g === 'alley') return pick !== 'pass';
    if (g === 'hoops') return pick !== 'pass'; // two iPads (both at once) or one; not pass and play
    if (g === 'bowling' || g === 'darts' || g === 'cornhole' || g === 'airhockey' || g === 'tabletennis' || g === 'foosball') return true;
    return false;
  }
  /** What the games screen says, for its other designs (CONTRACT-menu 2.1): read from the cards so the words stay in one place. */
  function pushLooks() {
    const games = [];
    for (const c of document.querySelectorAll('#game-picker .game-card')) {
      const g = c.dataset.game;
      if (!GAMES.includes(g)) continue;
      const ok = offered(g);
      const text = (sel) => ((c.querySelector(sel) || {}).textContent || '').trim();
      games.push({ id: g, name: text('.game-name') || gameName(g), line: text('.game-sub'), accent: ACCENTS[g] || '#e6c877', ok, locked: isLocked(g), stamp: ok ? '' : g === 'alley' || g === 'hoops' ? 'Not pass and play' : 'Coming soon' });
    }
    let count = null;
    try {
      count = typeof tickets === 'function' ? tickets() : null;
    } catch {
      count = null;
    }
    looks.update({
      title: room ? (roomCode ? `Table ${roomCode} · pick a game` : 'Pick a game') : PICKS[pick] || PICKS.duo,
      way: room ? 'duo' : pick,
      room,
      status: room ? ($('room-status').textContent || '').trim() : '',
      message: ($('lobby-message').textContent || '').trim(),
      backLabel: room ? 'Leave table' : 'Back',
      tickets: Number.isFinite(count) ? count : null,
      selected: settings.game,
      games,
    });
  }

  /** Re-draw every control from `settings` (the lead changes it from the pause menu). */
  function refresh() {
    const clean = sanitize(settings);
    Object.assign(settings, clean);
    markSeg('setup-target', 'target', settings.target);
    markSeg('setup-level', 'level', settings.level);
    markSeg('setup-frames', 'frames', settings.frames);
    markSeg('setup-dgame', 'dgame', settings.dartGame);
    markSeg('setup-dcricket', 'dcricket', settings.dartCricket);
    markSeg('setup-solo', 'solo', settings.game === 'darts' ? settings.dartSolo : settings.game === 'cornhole' ? settings.cornSolo : settings.bowlSolo);
    markSeg('opt-target', 'target', settings.target);
    markSeg('opt-level', 'level', settings.level);
    const snd = $('btn-sound');
    snd.textContent = settings.sound ? 'Sound: on' : 'Sound: off';
    snd.setAttribute('aria-pressed', settings.sound ? 'true' : 'false');
    const alley = settings.game === 'alley';
    // Games screen: the title, which games this way offers, and Join a table.
    $('games-title').textContent = room ? (roomCode ? `Table ${roomCode} · pick a game` : 'Pick a game') : PICKS[pick] || PICKS.duo;
    $('room-status').classList.toggle('hidden', !room || !$('room-status').textContent);
    $('btn-games-back').textContent = room ? 'Leave table' : 'Back';
    for (const c of document.querySelectorAll('#game-picker .game-card')) {
      const g = c.dataset.game;
      if (!GAMES.includes(g)) continue;
      const ok = offered(g);
      c.disabled = !ok;
      if (ok) c.removeAttribute('aria-disabled');
      else c.setAttribute('aria-disabled', 'true');
      c.classList.toggle('locked', isLocked(g));
      const on = ok && g === settings.game;
      c.classList.toggle('selected', on);
      c.setAttribute('aria-pressed', on ? 'true' : 'false');
      const stamp = c.querySelector('.stamp');
      if (stamp) {
        stamp.textContent = g === 'alley' || g === 'hoops' ? 'Not pass and play' : 'Coming soon';
        stamp.classList.toggle('hidden', ok);
      }
    }
    pushLooks();
    const bowl = settings.game === 'bowling';
    const dart = settings.game === 'darts';
    const corn = settings.game === 'cornhole';
    const hoops = settings.game === 'hoops';
    const ah = settings.game === 'airhockey';
    const tt = settings.game === 'tabletennis';
    const fb = settings.game === 'foosball';
    // The scene row, in the game's own words (CONTRACT-scenes section 3).
    const scene = SCENES[settings.game] || null;
    $('setup-look-row').classList.toggle('hidden', !scene);
    if (scene) {
      $('setup-look-label').textContent = scene.label;
      for (const b of document.querySelectorAll('#setup-look .seg-btn')) {
        const i = Number(b.dataset.look);
        setTile(b, scene.names[i], scene.art && scene.art[i], scene.caps && scene.caps[i]);
      }
      markSeg('setup-look', 'look', lookOf(settings.game));
    }
    // Cornhole's breeze, said under its Scene row (it follows the scene; nobody can switch it).
    $('setup-look-note').classList.toggle('hidden', !corn);
    $('setup-look-note').textContent = windOn() ? 'A breeze drifts the bags.' : 'Indoors: no breeze.';
    // The style row (CONTRACT-scenes section 7), where this game has styles on this kind of table.
    const st = STYLES[settings.game];
    const style = st && (room ? st.duo : st.one && !(way === 'pass' && st.pass === false)) ? st : null;
    $('setup-style-row').classList.toggle('hidden', !style);
    if (style) {
      $('setup-style-label').textContent = style.label;
      for (const b of document.querySelectorAll('#setup-style .seg-btn')) {
        const i = Number(b.dataset.style);
        setTile(b, style.names[i], style.art && style.art[i], style.caps && style.caps[i]);
      }
      markSeg('setup-style', 'style', styleOf(settings.game, !!room));
    }
    // The alley has no match length and no computer: its setup is just Host / Join.
    // Bowling counts frames instead of points, and on your own asks who to play.
    // Darts has its own rows instead: game, then scoring (cricket).
    $('setup-target-row').classList.toggle('hidden', alley || bowl || dart || corn || hoops || ah || tt || fb);
    $('setup-frames-row').classList.toggle('hidden', !bowl);
    $('setup-ahmode-row').classList.toggle('hidden', !ah);
    markSeg('setup-ahmode', 'ahmode', settings.ahMode);
    $('setup-ahtarget-row').classList.toggle('hidden', !ah);
    $('setup-ahlevel-row').classList.toggle('hidden', !(ah && way === 'bot'));
    markSeg('setup-ahtarget', 'ahtarget', settings.ahTarget);
    markSeg('setup-ahlevel', 'ahlevel', settings.ahLevel);
    $('setup-tttarget-row').classList.toggle('hidden', !tt);
    $('setup-ttlevel-row').classList.toggle('hidden', !(tt && way === 'bot'));
    markSeg('setup-tttarget', 'tttarget', settings.ttTarget);
    markSeg('setup-ttlevel', 'ttlevel', settings.ttLevel);
    $('setup-fbtarget-row').classList.toggle('hidden', !fb); // foosball
    $('setup-fblevel-row').classList.toggle('hidden', !(fb && way === 'bot')); // foosball
    markSeg('setup-fbtarget', 'fbtarget', settings.fbTarget);
    markSeg('setup-fblevel', 'fblevel', settings.fbLevel);
    $('setup-dgame-row').classList.toggle('hidden', !dart);
    $('setup-dcricket-row').classList.toggle('hidden', !(dart && settings.dartGame === 'cricket'));
    $('setup-solo-row').classList.toggle('hidden', !((bowl || dart || corn) && way === 'bot'));
    $('setup-solo').querySelector('[data-solo="score"]').textContent = dart ? 'On my own' : 'For a high score';
    const lockedNow = isLocked(settings.game);
    $('btn-start').textContent = lockedNow ? 'Unlock to play' : bowl ? 'Start bowling' : 'Start';
    // The room's Start keeps its own words (start.js writes them per device); they are put back when the lock goes.
    const rs = $('btn-room-start');
    if (lockedNow && rs.dataset.words == null) {
      rs.dataset.words = rs.textContent;
      rs.textContent = 'Unlock to play';
    } else if (!lockedNow && rs.dataset.words != null) {
      rs.textContent = rs.dataset.words;
      delete rs.dataset.words;
    }
    // The band: the game's name, and under it the way it is being played.
    $('setup-title').textContent = gameName(settings.game);
    $('setup-way').textContent = wayLine(room ? 'duo' : way, settings.game);
    $('setup-level-row').classList.toggle(
      'hidden',
      ah || tt || fb ? true : bowl || dart || corn ? !(way === 'bot' && (bowl ? settings.bowlSolo : corn ? settings.cornSolo : settings.dartSolo) === 'bot') : way !== 'bot' || alley || hoops,
    );
    $('setup-duo').classList.toggle('hidden', !room);
    $('setup-one').classList.toggle('hidden', room);
    // Pictures in one column, plain rows in the other (side by side on a wide screen); a column with
    // nothing in it goes, and the page is one centred column.
    const pics = !!document.querySelector('#setup-pics > .su-row:not(.hidden)');
    const plain = !!document.querySelector('#setup-plain > .su-row:not(.hidden)');
    $('setup-pics').classList.toggle('hidden', !pics);
    $('setup-plain').classList.toggle('hidden', !plain);
    $('setup-page').classList.toggle('su-one', !(pics && plain));
  }

  function changed() {
    saveSettings();
    refresh();
    callSafe(onSettings, settings);
  }

  for (const b of document.querySelectorAll('#setup-target .seg-btn')) {
    b.addEventListener('click', () => {
      settings.target = Number(b.dataset.target);
      changed();
    });
  }
  for (const b of document.querySelectorAll('#setup-level .seg-btn')) {
    b.addEventListener('click', () => {
      settings.level = b.dataset.level;
      changed();
    });
  }
  for (const [id, attr, key] of [
    ['setup-ahmode', 'ahmode', 'ahMode'],
    ['setup-ahtarget', 'ahtarget', 'ahTarget'],
    ['setup-ahlevel', 'ahlevel', 'ahLevel'],
    ['setup-tttarget', 'tttarget', 'ttTarget'],
    ['setup-ttlevel', 'ttlevel', 'ttLevel'],
    ['setup-fbtarget', 'fbtarget', 'fbTarget'],
    ['setup-fblevel', 'fblevel', 'fbLevel'],
  ]) {
    for (const b of document.querySelectorAll(`#${id} .seg-btn`)) {
      b.addEventListener('click', () => {
        const v = b.dataset[attr];
        settings[key] = key === 'ahTarget' || key === 'ttTarget' || key === 'fbTarget' ? Number(v) : v;
        changed();
      });
    }
  }
  for (const b of document.querySelectorAll('#setup-frames .seg-btn')) {
    b.addEventListener('click', () => {
      settings.frames = Number(b.dataset.frames);
      changed();
    });
  }
  for (const b of document.querySelectorAll('#setup-solo .seg-btn')) {
    b.addEventListener('click', () => {
      // The two games share these buttons but each keeps its own setting.
      const v = b.dataset.solo === 'bot' ? 'bot' : 'score';
      if (settings.game === 'darts') settings.dartSolo = v;
      else if (settings.game === 'cornhole') settings.cornSolo = v;
      else settings.bowlSolo = v;
      changed();
    });
  }
  for (const b of document.querySelectorAll('#setup-look .seg-btn')) {
    b.addEventListener('click', () => {
      const sc = SCENES[settings.game];
      const i = Number(b.dataset.look);
      if (!sc || !sc.names[i]) return;
      settings.looks = { ...settings.looks, [settings.game]: i };
      changed();
    });
  }
  for (const b of document.querySelectorAll('#setup-style .seg-btn')) {
    b.addEventListener('click', () => {
      const st = STYLES[settings.game];
      const i = Number(b.dataset.style);
      if (!st || !st.names[i]) return;
      settings.styles = { ...settings.styles, [settings.game]: i };
      changed();
    });
  }
  for (const [id, attr, key] of [
    ['setup-dgame', 'dgame', 'dartGame'],
    ['setup-dcricket', 'dcricket', 'dartCricket'],
  ]) {
    for (const b of document.querySelectorAll(`#${id} .seg-btn`)) {
      b.addEventListener('click', () => {
        settings[key] = b.dataset[attr];
        changed();
      });
    }
  }
  $('btn-sound').addEventListener('click', () => {
    settings.sound = !settings.sound;
    changed();
  });

  // Shuffleboard, the alley game, bowling, darts and cornhole can be chosen; the other cards are disabled in the markup.
  const alleyCard = document.querySelector('#game-picker .game-card[data-game="alley"]');
  if (alleyCard) {
    alleyCard.querySelector('.game-name').textContent = NAME;
    alleyCard.querySelector('.game-sub').textContent = TAGLINE;
  }
  const hoopsCard = document.querySelector('#game-picker .game-card[data-game="hoops"]');
  if (hoopsCard) {
    hoopsCard.querySelector('.game-name').textContent = HOOPS_NAME;
    hoopsCard.querySelector('.game-sub').textContent = HOOPS_TAGLINE;
  }
  const ttCard = document.querySelector('#game-picker .game-card[data-game="tabletennis"]');
  if (ttCard) {
    ttCard.querySelector('.game-name').textContent = TT_NAME;
    ttCard.querySelector('.game-sub').textContent = TT_TAGLINE;
  }
  const fbCard = document.querySelector('#game-picker .game-card[data-game="foosball"]');
  if (fbCard) { // foosball
    fbCard.querySelector('.game-name').textContent = FB_NAME;
    fbCard.querySelector('.game-sub').textContent = FB_TAGLINE;
  } // foosball
  for (const c of document.querySelectorAll('#game-picker .game-card')) {
    if (!GAMES.includes(c.dataset.game)) continue;
    c.addEventListener('click', () => chooseGame(c.dataset.game));
  }

  /** A game was picked on the games screen: by its card, or in one of the other designs. */
  function chooseGame(g) {
    if (screen !== 'games' || !GAMES.includes(g) || !offered(g)) return;
    settings.game = g;
    way = pick === 'one' ? 'bot' : pick; // 'one' at shuffleboard is the computer
    changed();
    // The alley has its scene to choose (and in the room its view too), so it gets the set-up screen like the rest.
    showScreen('setup');
  }

  /** The games screen's Back (or Leave table). One device goes back to Who's playing. */
  function gamesBack() {
    if (screen !== 'games') return;
    if (room) callSafe(onRoomLeave);
    else showScreen(pick === 'one' || pick === 'pass' ? 'who' : 'home');
  }

  function choosePick(p) {
    pick = p;
    setMessage('');
    refresh();
    showScreen('games');
  }
  $('way-duo').addEventListener('click', () => {
    pick = 'duo';
    tried.clear();
    $('code-input').value = '';
    startLooking('');
  });
  $('way-single').addEventListener('click', () => {
    setMessage('');
    showScreen('who');
  });
  $('btn-who-back').addEventListener('click', () => showScreen('home'));
  $('way-one').addEventListener('click', () => choosePick('one'));
  $('way-pass').addEventListener('click', () => choosePick('pass'));
  $('btn-games-back').addEventListener('click', gamesBack);
  $('btn-pair-back').addEventListener('click', () => {
    cancelPairing();
    stopPairTimers();
    pairPhase = 'idle';
    clearJoinError();
    setMessage('');
    showScreen('home');
  });
  $('btn-pair-cancel').addEventListener('click', () => {
    // Stop joining; this iPad goes back to looking, and does not join that table again by itself.
    if (active && active.role === 'guest' && active.code) tried.add(active.code);
    startLooking('');
  });
  // Shown when Local Network permission is off (the app only): Settings is where it is turned on.
  $('btn-pair-settings').addEventListener('click', () => openAppSettings());
  $('btn-pair-again').addEventListener('click', () => {
    tried.clear();
    startLooking('');
  });
  // The page in the background (the iPad locked, another app): stop looking, start again on return.
  document.addEventListener('visibilitychange', () => {
    if (screen !== 'pair' || $('lobby').classList.contains('hidden')) return;
    if (document.visibilityState === 'hidden') {
      if (pairPhase !== 'looking') return;
      cancelPairing();
      stopPairTimers();
      pairPhase = 'paused';
    } else if (pairPhase === 'paused' || (pairPhase === 'failed' && failure && failure.settings)) {
      // Also back from Settings, where the player may just have turned Local Network on.
      startLooking('');
    }
  });
  // The app comes back to the front (from Settings, or the Local Network question has closed).
  // Only the app sends this.
  window.addEventListener('recroomactive', () => {
    if (screen !== 'pair' || $('lobby').classList.contains('hidden')) return;
    if (pairPhase === 'failed' && failure && failure.settings) startLooking('');
  });
  $('btn-room-start').addEventListener('click', () => {
    if (!askUnlock()) callSafe(onPick, roomChoice());
  });
  // Bought, restored, or the paired device owns it: the locks come off wherever they show.
  onUnlockChange(() => refresh());
  $('btn-setup-back').addEventListener('click', () => {
    refresh();
    showScreen('games');
  });

  $('btn-start').addEventListener('click', startSolo);

  function submitCode() {
    const code = $('code-input').value.trim().toUpperCase();
    clearJoinError();
    if (!/^[A-Z]{4}$/.test(code)) return showJoinError(say.typeCode);
    $('code-input').blur();
    startJoining(code);
  }
  $('btn-join-code').addEventListener('click', submitCode);
  $('code-input').addEventListener('input', (e) => {
    e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    clearJoinError();
    if (e.target.value.length === 4) submitCode();
  });
  $('code-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitCode();
  });

  // ?join=CODE in the URL: join straight away, and drop it so a reload does not repeat it.
  let urlCode = '';
  try {
    urlCode = (new URLSearchParams(location.search).get('join') || '').trim().toUpperCase();
  } catch {
    urlCode = '';
  }
  if (/^[A-Z]{4}$/.test(urlCode)) {
    refresh();
    try {
      const u = new URL(location.href);
      u.searchParams.delete('join');
      history.replaceState(null, '', u.pathname + u.search + u.hash);
    } catch {
      /* ignore */
    }
    startJoining(urlCode);
  } else {
    const stored = storedRejoin();
    refresh();
    if (stored) startJoining(stored, { rejoin: true });
    else showScreen('home');
  }

  return { show, showRoom, setRoomStatus, hide: hideLobby, settings, saveSettings, refresh, looks, styleOf };
}
