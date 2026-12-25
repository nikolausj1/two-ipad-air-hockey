// Air Hockey in Rec Room: the runner. It is the game runtime of the standalone Air Hockey
// (public/main.js) moved into Rec Room's runner shape, so the game plays exactly as it does there:
// the same sim, bot, view and effects (byte-for-byte copies in ./core/), the same frame loop,
// the same message protocol and send rules, the same guest prediction and mallet mirroring, the same
// instant replay, the same pointer handling and seam calibration. Only the wrapper is Rec Room's: its
// menus, pairing, pause menu, and a result card with tickets (./result.js) in place of the standalone's
// game-over sheet. See docs/rec-room/CONTRACT-airhockey.md, which lists every ported block.
//
// Sound: recorded where the owner picked a recording on 2026-12-24 (sounds/SOURCES.md, table RECORDED
// below), through the shell's output; computed by core/audio.js elsewhere (Cosmic's mallet hit too)
// and while a recording is still loading.
//
// Three ways to play, one game loop (as in public/main.js):
//   duo   two iPads (`o.mode` 'host' | 'guest'). The host runs the sim and streams snapshots, the
//         guest sends its mallet position and renders the host's snapshots.
//   bot   one device (`o.mode` 'solo', `o.pass` false), local sim, the sim drives the guest mallet.
//   pass  one device (`o.mode` 'solo', `o.pass` true), local sim, two people each drag their own half.
// 'solo' is the view role used for bot and pass (whole rink on one screen).
//
// Messages (the standalone's names, renamed where Rec Room's shell owns the name):
//   s          host -> guest  the snapshot (fast lane in transport.js: newest replaces one waiting)
//   input      guest -> host  the guest's mallet (fast lane)
//   cfg        host -> guest  the world (the standalone's `config`); main.js builds the guest from the first
//   ahready    guest -> host  the guest pressed down on its half (`ready`)
//   ahcalib    host -> guest  draw / stop drawing the calibration ring (`calib`)
//   ahrestart  guest -> host  a new match, please (`restart`)
//   ahuse      guest -> host  the guest tapped its item button in Battle mode (`use`)
//   ahskip     either way     skip the instant replay (`rpskip`)
//   sync       guest -> host  (Rec Room's own; main.js forwards it) the host answers with `cfg`
//   look       guest -> host  (Rec Room's own) the guest asks for a scene; the host's next `cfg` carries it
//
// Scenes (CONTRACT-airhockey.md section 14): the scene is only the view's skin. It travels beside the
// world in the `cfg` message and is never part of the `cfg` object the sim and the view are given.

import { createSim, predictMalletHit, advancePuck, physOf } from './core/sim.js';
import { createView } from './core/view.js';
import { createAudio } from './core/audio.js';
import { createResult } from './result.js';
import { createRecordings } from '../../recordings.js';
import { LOOKS, DEFAULT_LOOK, lookIndex, skinFor, warmScenes, releaseScenes, lookIsLight } from './scenes/index.js';

// Rough CSS px per millimetre on an iPad (about 132 CSS px per inch). Rec Room's main.js uses the same.
const PX_PER_MM = 132 / 25.4;

// The modes Rec Room offers (the owner's pick of the standalone's sixteen; main.js's AH_MODES is
// the same list). Hot Potato, Mines, Ice, Gravity Well and Wind stay in the standalone only.
const MODES = ['classic', 'bumpers', 'bombs', 'glitch', 'battle', 'twinpuck', 'movinggoals', 'blackout', 'shrinking', 'turbo', 'random'];
// The twists Random rotates through here: the allowed ones among the sim's eight (sim.js TWISTS).
const RANDOM_POOL = ['twinpuck', 'movinggoals', 'blackout', 'shrinking', 'turbo'];
const BOT_LEVELS = ['easy', 'medium', 'hard', 'impossible'];
const TARGETS = [5, 7, 11];

const MSG = { cfg: 'cfg', ready: 'ahready', calib: 'ahcalib', restart: 'ahrestart', use: 'ahuse', skip: 'ahskip' };

// The shell fetches this module when Air Hockey is picked on the set-up screen: the scenes' lighting
// bake compiles its shaders now, in the background, so the first match does not wait for them.
warmScenes();

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// The picked recordings; `gain` is the loudness each was heard and chosen at.
const RECORDED = {
  hitArcade: { src: 'hockey/hit-arcade', takes: 5, gain: 0.611 },
  hitRetro: { src: 'hockey/hit-retro', takes: 4, gain: 0.251 },
  wall: { src: 'hockey/wall', takes: 4, gain: 0.189 },
  goalie: { src: 'hockey/goalie', gain: 0.16 },
  clack: { src: 'hockey/clack', gain: 0.332 },
  serve: { src: 'hockey/serve', gain: 0.0455 },
};
// Event kind -> what plays for it: the recording (null: none, the core's), its share of the picked
// loudness at strength s (1 = the strength it was heard at), and the core's spacing in seconds.
const RECORDED_EV = new Map(Object.entries({
  // by scene: Arcade, Retro, Cosmic (which keeps the computed hit)
  hit: { name: (look) => ['hitArcade', 'hitRetro', null][look], share: (s) => (0.22 + 0.6 * s) / 0.64, gap: 0.03 },
  wall: { name: () => 'wall', share: (s) => (0.1 + 0.18 * s) / 0.208, gap: 0.04 },
  goaliehit: { name: () => 'goalie', share: (s) => (0.18 + 0.4 * s) / 0.46, gap: 0.05 },
  clack: { name: () => 'clack', share: (s) => (0.16 + 0.5 * s) / 0.51, gap: 0.05 },
  serve: { name: () => 'serve', share: () => 1, gap: 0.3 },
}));

// --- audio: one instance for the page, reused by every match ------------------------------------
// core/audio.js makes its own AudioContext on the first unlock(); a page may only hold a few, so one
// is kept for the life of the page, as the standalone keeps its one.
const silent = { unlock() {}, onEvents() {}, setMuted() {}, setPerspective() {}, muted: false };
let sharedAudio = null;
function getAudio() {
  if (!sharedAudio) {
    try {
      sharedAudio = createAudio();
    } catch {
      sharedAudio = silent; // play silently
    }
  }
  return sharedAudio;
}

// --- the menu button: where the standalone keeps its own ------------------------------------------
// Rec Room's Menu button sits top right. On two iPads the top edge is the seam, and the view draws the
// other player's score in the top right corner of each screen (view.js drawHud), so an opaque button
// there would sit on the score and on live play where the standalone has nothing. While a match runs the
// button takes the standalone's place and look (public/style.css .menu-btn: top left, faint, dimming
// after 3 s, awake on any touch). Scoped by a body class this runner sets and clears.
const CSS_ID = 'rr-ah-styles';
const CSS = `
body.rr-ah #btn-menu {
  left: calc(var(--safe-l, 0px) + 8px);
  right: auto;
  width: 44px;
  height: 44px;
  color: #fff;
  background: rgba(255, 255, 255, 0.07);
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: none;
  opacity: 1;
  transition: opacity 0.6s ease;
}
body.rr-ah.rr-ah-dim #btn-menu { opacity: 0.35; }
body.rr-ah #btn-menu:active { opacity: 1; background: rgba(255, 255, 255, 0.07); }
/* A light table (Arcade, Retro): the faint white button would vanish, so it gets a dark chip. The
   chip also shows in Blackout, where the same table goes dark. */
body.rr-ah.rr-ah-light #btn-menu { background: rgba(14, 18, 28, 0.58); border-color: rgba(255, 255, 255, 0.22); }
body.rr-ah.rr-ah-light.rr-ah-dim #btn-menu { opacity: 0.62; }
body.rr-ah.rr-ah-light #btn-menu:active { opacity: 1; background: rgba(14, 18, 28, 0.74); }
`;
function addStyles() {
  if (typeof document === 'undefined' || document.getElementById(CSS_ID)) return;
  const st = document.createElement('style');
  st.id = CSS_ID;
  st.textContent = CSS;
  document.head.append(st);
}

/** The match options from the shell (or the host's `cfg` message), checked. */
function cleanAh(a) {
  const ah = a && typeof a === 'object' ? a : {};
  const target = Number(ah.target);
  const out = {
    target: TARGETS.includes(target) ? target : 7,
    comeback: ah.comeback !== false,
    mode: MODES.includes(ah.mode) ? ah.mode : 'classic',
  };
  // Dev aid (the standalone's ?twist=<id>): one twist forced in Random.
  if (out.mode === 'random' && RANDOM_POOL.includes(ah.twist)) out.twist = ah.twist;
  return out;
}

/**
 * Random's next twist, with the standalone's rhythm (sim.js pickTwist: uniform over the twists
 * other than the current one, a new pick each match) but only from RANDOM_POOL.
 */
function nextTwist(cur) {
  const pool = RANDOM_POOL.filter((t) => t !== cur);
  return pool[Math.floor(Math.random() * pool.length) % pool.length];
}

/**
 * The standalone's buildCfg (public/main.js), unchanged in its formulas. On two iPads W, H and G
 * come from Rec Room (`world`: the host's screen and seam gap, as the standalone takes them from the
 * window and its gap setting); on one device the window decides, as in the standalone.
 */
function buildCfg(play, ah, botLevel, world) {
  const iw = window.innerWidth;
  const ih = window.innerHeight;
  let W;
  let H;
  let G;
  let base;
  if (play === 'duo') {
    // Host screen defines the world; the gap stands in for the bezels.
    W = world.W;
    H = world.H;
    G = world.G;
    base = Math.min(W, H);
  } else {
    // One screen shows the whole rink (two halves, no seam gap).
    G = 0;
    H = Math.round((ih - G) / 2);
    W = Math.round(ih >= iw ? Math.min(iw, ih * 0.6) : ih * 0.62);
    base = W;
  }
  const cfgOut = {
    W,
    H,
    G,
    puckR: Math.round(base * 0.035),
    malletR: Math.round(base * 0.055),
    goalW: Math.round(W * 0.36),
    target: ah.target,
    mode: ah.mode,
    comeback: !!ah.comeback,
    players: play,
    botLevel,
  };
  if (cfgOut.mode === 'random' && ah.twist) cfgOut.twist = ah.twist;
  return cfgOut;
}

/** World px of a seam gap in mm, as the standalone and Rec Room's ownCfg() both compute it. */
export function gapPx(mm) {
  return Math.round(clamp(Number(mm) || 0, 0, 60) * PX_PER_MM);
}

const NO_EV = [];
const PRED_MS = 250; // a prediction lives at most this long without host confirmation
const MAX_MALLET_SPEED = 3200; // px/s, same cap as the sim

const FPS_CAP = 512;
const FT_N = 60;

const RB_CAP = 640;
const RB_KEEP_S = 3.6;
const RP_WAIT = 0.9;
const RP_PRE = 2.0;
const RP_POST = 0.2;
const RP_SPEED = 0.5;

const OVER_CARD_MS = 700; // the standalone's beat before its game-over sheet (syncOver)
const DIM_MS = 3000; // the menu button fades after this long without a touch (wakeMenuBtn)
const GAP_APPLY_MS = 90; // re-creating the view is not free: a new gap at most this often (adjustGap)

/**
 * @param {object} o the options main.js's startRunner builds (see CONTRACT-airhockey.md section 3)
 */
export function createPlay(o) {
  const mode = o.mode === 'host' || o.mode === 'guest' ? o.mode : 'solo';
  const duo = mode !== 'solo';
  const send = typeof o.send === 'function' ? o.send : () => false;
  const rttOf = () => {
    const v = typeof o.rtt === 'function' ? o.rtt() : null;
    return v != null && Number.isFinite(v) ? v : null;
  };
  const notice = (text) => {
    if (typeof o.onNotice === 'function') o.onNotice(text);
  };
  const ah = cleanAh(o.ah);
  // The scene: the set-up screen's choice, or on a guest the host's (main.js hands both over as `o.look`).
  let look = lookIndex(o.look) ?? DEFAULT_LOOK;
  warmScenes(); // again after a game was left (dispose() released it); nothing if it is warm
  // One device: the computer's level, or two people on this one screen.
  const gamePlay = duo ? 'duo' : o.pass ? 'pass' : 'bot';
  const botLevel = BOT_LEVELS.includes(o.bot) ? o.bot : 'medium';
  const audio = getAudio();
  let audioOn = !(o.audio && o.audio.enabled === false);
  audio.setMuted(!audioOn);
  const rec = createRecordings(o.audio, RECORDED); // one per match, ended with it (dispose)
  const recAt = {}; // event kind -> context time its recording last played

  /**
   * Every event's sound comes through here: its recording, or else the core's computed one, never
   * both. A recorded one that follows the last too closely is dropped, as the core drops it.
   */
  function sound(evs, snap) {
    const rest = [];
    const out = o.audio && o.audio.output;
    const n = Math.min(evs.length, 12); // the core's limit for one call
    for (let i = 0; i < n; i++) {
      const ev = evs[i];
      if (!ev) continue;
      const r = out && RECORDED_EV.get(ev.k);
      const name = r && r.name(look);
      if (name) {
        const t = out.ctx.currentTime;
        if (t - (recAt[ev.k] ?? -1) < r.gap) continue;
        const s = ev.s == null ? 0.6 : clamp(ev.s, 0, 1);
        if (rec.play(name, { share: r.share(s) })) {
          recAt[ev.k] = t;
          continue;
        }
      }
      rest.push(ev);
    }
    if (rest.length) audio.onEvents(rest, snap);
  }

  // The shell's canvas is cleared and left alone; the standalone's view draws on its own full-window
  // canvas (it sizes itself from the window and assumes one at 0, 0), above the shell's and under the
  // menu button, menus, toasts, the tickets booth and the result card.
  try {
    o.ctx.setTransform(1, 0, 0, 1, 0, 0);
    o.ctx.clearRect(0, 0, o.canvas.width, o.canvas.height);
  } catch {
    /* no 2D context: nothing to clear */
  }
  const canvas = document.createElement('canvas');
  canvas.className = 'ah-rink';
  canvas.setAttribute('aria-label', 'The air hockey table');
  canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:1;display:block;touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;';
  if (o.canvas && o.canvas.parentNode) o.canvas.after(canvas);
  else document.body.prepend(canvas);
  addStyles();
  document.body.classList.add('rr-ah');

  // --- app state (public/main.js "app state", the parts the game uses) -----------------------------
  let role = null; // view role: 'host' | 'guest' | 'solo'
  let cfg = null;
  let sim = null;
  let view = null;
  let viewKey = '';
  let running = false;
  let paused = false;
  let menuOpen = false; // a Rec Room menu or sheet is open (frame's `blocked`)
  let lastSnapshot = null;
  let lastRendered = null; // guest: the last snapshot object handed to view.render
  let lastSnapshotAt = 0;
  let pendingInput = null; // guest: latest mallet sample {x, y, ts, j} in world coords
  let guestTs = null; // host: ts of the previous guest input (guest clock)
  let guestNow = 0; // host: synthetic sim clock for the guest mallet
  let pendingEv = []; // host: events not yet delivered to the guest
  let overSince = 0;
  let prevPhase = null;
  let calibDone = true; // host: the seam ring is not wanted (the shell's setCalib(true) asks for it)
  let calibSent = false; // host: last calib state sent to the guest
  let calibRemote = false; // guest: the host asked us to draw the calibration ring
  let overShown = false;
  let peerPresent = duo && typeof o.peerPresent === 'function' ? !!o.peerPresent() : false;
  let disposed = false;
  let lastTick = 0;
  const ui = { held: false, calibrating: false }; // handed to view.render each frame
  const diagOn = o.diag === true; // dev pages only: the standalone's diagnostics panel

  function setLatency(ms) {
    if (view && typeof view.setLatency === 'function') view.setLatency(ms);
  }

  // Latency readout in the corner, from the transport's own ping/pong (the standalone's 1 s timer).
  const latencyTimer = setInterval(() => {
    if (!duo || !peerPresent) return setLatency(null);
    const r = rttOf();
    setLatency(r == null ? null : Math.round(r));
  }, 1000);

  // --- the result card (in place of the standalone's #over sheet) ---------------------------------
  const result = createResult({
    tickets: o.tickets || null,
    kind: gamePlay,
    onAgain: () => requestRestart(),
    onLeave: () => {
      if (typeof o.onLeave === 'function') o.onLeave();
    },
  });

  // --- game start ----------------------------------------------------------------------------------

  function sendCfg() {
    if (role !== 'host' || !cfg) return false;
    // `game` and W, H, G are what main.js's buildGuest reads; `ah` the match options a guest's runner
    // is built with (main.js hands it over as `o.ah`; buildCfg's formulas then give the host's cfg exactly).
    const a = { target: cfg.target, comeback: cfg.comeback, mode: cfg.mode };
    if (cfg.twist) a.twist = cfg.twist;
    return send({ t: MSG.cfg, game: 'airhockey', W: cfg.W, H: cfg.H, G: cfg.G, ah: a, look });
  }

  /** The guest's cfg from a `cfg` message (or the shell's arguments made from the first one). */
  function cfgFrom(world, a) {
    return buildCfg('duo', cleanAh(a), 'medium', { W: Number(world.W), H: Number(world.H), G: Number(world.G) || 0 });
  }

  function startAsHost(world) {
    cfg = buildCfg('duo', ah, 'medium', world);
    sim = newSim();
    role = 'host';
    lastSnapshot = null;
    guestTs = null;
    calibSent = false;
    beginPlay();
  }

  function startAsGuest(c, hostLook) {
    const next = lookIndex(hostLook) ?? look;
    if (running && role === 'guest' && cfg) {
      if (JSON.stringify(cfg) === JSON.stringify(c)) {
        seqPrev = skPrev = -1; // resumed: the gap while away is not packet loss
        // The host changed the scene: the view alone is swapped. `lastRendered` stays, so the
        // events of a snapshot already drawn are not fired a second time.
        if (next !== look) {
          look = next;
          rebuildView();
        }
        return;
      }
      // The host changed the seam gap or the mode: swap the geometry and view in
      // place. No pointer / phase reset, snapshots keep flowing.
      cfg = c;
      look = next;
      rebuildView();
      lastRendered = null;
      return;
    }
    cfg = c;
    look = next;
    sim = null;
    role = 'guest';
    lastSnapshot = null;
    lastRendered = null;
    calibRemote = false;
    beginPlay();
  }

  function startLocal() {
    cfg = buildCfg(gamePlay, ah, botLevel, null);
    sim = newSim();
    role = 'solo';
    lastSnapshot = null;
    beginPlay();
  }

  /**
   * The sim for `cfg`. In Random the sim is handed its twist the way the standalone's ?twist= forces
   * one (cfg.twist, which its pickTwist returns as is), picked here from RANDOM_POOL, so the sim's
   * own pool of eight is never drawn from and core/sim.js stays the standalone's file. The sim gets
   * its own copy of cfg so the view's cfg (and the guest's, built from the `cfg` message) carries no
   * twist: every screen learns the twist from the snapshots' `tw`, as in the standalone.
   */
  function newSim() {
    if (cfg.mode !== 'random' || cfg.twist) return createSim(cfg);
    return createSim({ ...cfg, twist: nextTwist(null) });
  }

  /** sim.restart(), with Random's next twist chosen first (newSim). */
  function restartSim() {
    if (sim.cfg !== cfg) sim.cfg.twist = nextTwist(sim.state.twist);
    sim.restart();
  }

  /** (Re)create the view when role, scene or cfg changed; cheap no-op otherwise. */
  function rebuildView() {
    const key = role + look + JSON.stringify(cfg);
    if (view && viewKey === key) return;
    if (view && view.destroy) view.destroy();
    const skin = skinFor(look);
    view = createView(canvas, role, cfg, skin);
    viewKey = key;
    document.body.classList.toggle('rr-ah-light', !!skin && lookIsLight(look)); // the Menu button's ground
    if (view.resize) view.resize();
    const r = rttOf();
    setLatency(gamePlay === 'duo' && peerPresent && r != null ? Math.round(r) : null);
  }

  /**
   * One device or the host: the scene, now. The view is swapped in place (the match, its phase, the
   * fingers on the glass and the score are not touched) and the guest is told.
   */
  function applyLook(i) {
    look = i;
    if (view) rebuildView();
    if (role === 'host') sendCfg();
  }

  function beginPlay() {
    rebuildView();
    if (audio.setPerspective) audio.setPerspective(role);
    if (view.resize) view.resize();
    result.hide();
    overShown = false;
    paused = menuOpen && gamePlay !== 'duo';
    pointers.clear();
    pendingInput = null;
    pendingEv = [];
    prevPhase = null;
    overSince = 0;
    replayReset();
    rbClear();
    resetDiag();
    resetGuestFeel();
    running = true;
    lastFrame = performance.now();
    wakeMenuBtn();
  }

  // --- seam gap calibration (two-iPad host, phase 'ready') ---------------------------------------

  let gapTimer = null;
  let gapWanted = null; // world px the shell asked for and not yet in force
  /** The shell's gap steps (main.js adjustGap -> requestCfg), applied at most every 90 ms. */
  function adjustGap(G) {
    gapWanted = G;
    if (gapTimer) return;
    applyGap();
    gapTimer = setTimeout(() => {
      gapTimer = null;
      if (gapWanted !== null) applyGap();
    }, GAP_APPLY_MS);
  }

  function applyGap() {
    if (!sim || role !== 'host' || gapWanted === null) return;
    const G = gapWanted;
    if (cfg.G === G) {
      gapWanted = null;
      return;
    }
    if (typeof sim.setGap !== 'function' || sim.setGap(G) === false) {
      // Too late (the countdown began). The standalone shows the gap in force again; the shell keeps
      // the number it shows, so the new gap waits for the next match's 'ready' (see frameBody()).
      return;
    }
    gapWanted = null;
    cfg.G = G; // the sim already did this in place; harmless if so
    rebuildView();
    if (peerPresent) sendCfg();
  }

  /** Show / hide the calibration ring and tell the guest to draw it. */
  function syncCalib(ph) {
    if (role === 'host' && ph && ph !== 'ready') calibDone = true; // the match started: gap accepted, do not nag on rematches
    const want = role === 'host' && gamePlay === 'duo' && ph === 'ready' && !calibDone && peerPresent;
    ui.calibrating = role === 'host' ? want : role === 'guest' ? calibRemote && ph === 'ready' : false;
    if (role === 'host' && peerPresent && calibSent !== want) {
      if (send({ t: MSG.calib, on: want ? 1 : 0 })) calibSent = want;
    }
  }

  // --- post-match card ---------------------------------------------------------------------------

  function syncOver(ph, now) {
    const want = running && ph === 'over' && now - overSince > OVER_CARD_MS;
    if (want === overShown) return;
    overShown = want;
    if (want) {
      const s = lastSnapshot;
      result.show({ sc: (s && s.sc) || [0, 0], winner: s ? s.wn : null, me: role === 'guest' ? 'guest' : 'host' });
    } else {
      result.hide();
    }
  }

  // --- input -------------------------------------------------------------------------------------

  /** pointerId -> {side:'host'|'guest', x, y} (world coordinates) */
  const pointers = new Map();

  function currentPhase() {
    if (sim) return sim.state.phase;
    return lastSnapshot ? lastSnapshot.ph : null;
  }

  function requestRestart() {
    if (sim) restartSim();
    else send({ t: MSG.restart });
    calibSent = false;
    // A guest's ask with the other iPad away waits for it (as cornhole's Play again says).
    if (role === 'guest' && !peerPresent) notice('Waiting for the other iPad…');
  }

  /** Does this device control `side`'s mallet (and item button)? */
  function ownsSide(side) {
    if (gamePlay === 'pass') return true;
    if (gamePlay === 'bot') return side === 'host';
    return side === role;
  }

  /** Battle mode: fire the item `side` holds (the sim decides if it can). */
  function useItem(side) {
    if (sim) {
      if (typeof sim.useItem === 'function') sim.useItem(side);
    } else if (side === 'guest') {
      send({ t: MSG.use });
    }
  }

  /** `jump` = first sample of a new touch: teleport the mallet, do not sweep. */
  function moveMallet(side, wx, wy, jump = false) {
    const now = performance.now();
    if (sim) sim.setMallet(side, wx, wy, now, jump);
    else pendingInput = { x: wx, y: wy, ts: now, j: jump || !!(pendingInput && pendingInput.j) };
  }

  function onDown(e) {
    // iOS counts pointerup as the gesture for audio; the shell's prime() covers that, this the rest.
    try {
      audio.unlock();
    } catch {
      /* try again on the next gesture */
    }
    if (!running || menuOpen || !view) return;
    e.preventDefault();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic or already-released pointer */
    }
    const [wx, wy] = view.screenToWorld(e.clientX, e.clientY);

    const ph = currentPhase();

    // A tap during the instant replay skips it (after a moment, so the last
    // frantic swipe at the puck does not cancel the replay by accident).
    if (rp.st === 2 && rp.el > 0.35) {
      skipReplay(true);
      return;
    }

    // After the final goal the result card takes over (Play again is on it): a touch on the rink does nothing.
    if (ph === 'over') return;

    // Battle mode: a touch that starts on a corner item button is a button
    // press, never a mallet (except in 'ready', where every touch is the ready
    // press). The sim decides whether anything happens.
    if (ph !== 'ready' && cfg && cfg.mode === 'battle' && typeof view.buttonAt === 'function') {
      const btn = view.buttonAt(e.clientX, e.clientY);
      if (btn && ownsSide(btn)) {
        ui.btnPress = { side: btn, t: performance.now() };
        useItem(btn);
        return;
      }
    }

    let side;
    if (gamePlay === 'pass') {
      side = wy > cfg.H + cfg.G / 2 ? 'host' : 'guest';
      for (const p of pointers.values()) if (p.side === side) return; // that half already has a finger
    } else {
      side = role === 'guest' ? 'guest' : 'host';
      pointers.clear(); // one finger at a time: the newest wins
    }
    pointers.set(e.pointerId, { side, x: wx, y: wy });
    if (role === 'guest') feedMal(wx, wy, evTime(e, performance.now()), true);
    moveMallet(side, wx, wy, true);

    // Pressing down on your own half is how you say "ready".
    if (ph === 'ready') {
      if (sim) {
        if (typeof sim.setReady === 'function') sim.setReady(side);
      } else {
        send({ t: MSG.ready });
      }
    }
  }

  function onMove(e) {
    if (!running || !view) return;
    const p = pointers.get(e.pointerId);
    if (!p) return;
    // Coalesced events carry every touch sample since the last event: the last one
    // is the freshest position, the last two give the mallet velocity.
    const co = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
    const n = co ? co.length : 0;
    const last = n ? co[n - 1] : e;
    const [wx, wy] = view.screenToWorld(last.clientX, last.clientY);
    p.x = wx;
    p.y = wy;
    if (role === 'guest') {
      const nowP = performance.now();
      if (n >= 2) {
        const [px, py] = view.screenToWorld(co[n - 2].clientX, co[n - 2].clientY);
        feedMal(px, py, evTime(co[n - 2], nowP), !mal.ok);
      }
      feedMal(wx, wy, evTime(last, nowP), false);
    }
    moveMallet(p.side, wx, wy);
  }

  function releasePointer(e) {
    pointers.delete(e.pointerId);
  }
  const noMenu = (e) => e.preventDefault();
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', releasePointer);
  canvas.addEventListener('pointercancel', releasePointer);
  canvas.addEventListener('lostpointercapture', releasePointer);
  canvas.addEventListener('contextmenu', noMenu);

  // --- feel: diagnostics, instant replay, guest hit prediction (public/main.js, verbatim) ----------
  //
  // Guest view of the puck, per frame:
  //   live        advancePuck(latest.p, age) with real friction and rail bounces,
  //               never more than 120 ms past the snapshot (no linear extrapolation)
  //   predicted   when the local mallet would touch the displayed puck within the
  //               next frame, show predictMalletHit's result at once and keep
  //               advancing it locally until the host catches up (see renderGuest)
  //   replay      after a goal, the last ~2 s of snapshots at half speed (tickReplay)
  // The view dedupes events by snapshot object and by shared p+m arrays, so a new
  // host snapshot is handed to render() as the original object exactly once (its
  // `ev` fires), and every later frame gets a shallow copy with a NEW `p` and
  // `ev: []`.

  // ---- diagnostics (ring buffers and scalars only: nothing allocates per frame) ----

  const diag = { fps: 0, frameMs: 0, rtt: null, jitter: 0, kind: 'local', seq: 0, drops: 0 };
  const fpsTs = new Float64Array(FPS_CAP);
  let fpsHead = 0;
  let fpsCount = 0;
  const frameDts = new Float32Array(FT_N);
  let ftIdx = 0;
  let ftCount = 0;
  const arrIv = new Float32Array(60); // guest: snapshot inter-arrival times (ms)
  let arrIdx = 0;
  let arrCount = 0;
  let lastArrival = 0;
  let diagAt = 0;
  let seqPrev = -1;
  let skPrev = -1;
  let rateSkips = 0; // host: frames not sent on purpose (rate limit)
  const hist = [null, null, null, null]; // guest: last 4 snapshots...
  const histAt = new Float64Array(4); // ...and when they arrived
  let histN = 0;

  function resetDiag() {
    fpsHead = fpsCount = ftIdx = ftCount = arrIdx = arrCount = 0;
    lastArrival = 0;
    diagAt = 0;
    seqPrev = skPrev = -1;
    rateSkips = 0;
    histN = 0;
    hist.fill(null);
    diag.drops = 0;
    diag.seq = 0;
  }

  function stdev(arr, n) {
    if (n < 2) return 0;
    let sum = 0;
    let sq = 0;
    for (let i = 0; i < n; i++) {
      sum += arr[i];
      sq += arr[i] * arr[i];
    }
    const mean = sum / n;
    return Math.sqrt(Math.max(0, sq / n - mean * mean));
  }

  function diagFrame(now, rawMs, seq) {
    fpsTs[fpsHead] = now;
    fpsHead = (fpsHead + 1) % FPS_CAP;
    if (fpsCount < FPS_CAP) fpsCount++;
    while (fpsCount > 1 && now - fpsTs[(fpsHead - fpsCount + FPS_CAP) % FPS_CAP] > 1000) fpsCount--;
    if (rawMs > 0) {
      frameDts[ftIdx] = Math.min(250, rawMs);
      ftIdx = (ftIdx + 1) % FT_N;
      if (ftCount < FT_N) ftCount++;
    }
    if (!diagOn) {
      ui.diag = null;
      return;
    }
    diag.seq = seq | 0;
    if (now - diagAt >= 250) {
      diagAt = now;
      diag.fps = fpsCount;
      let sum = 0;
      for (let i = 0; i < ftCount; i++) sum += frameDts[i];
      diag.frameMs = ftCount ? sum / ftCount : 0;
      diag.jitter = role === 'guest' ? stdev(arrIv, arrCount) : stdev(frameDts, ftCount);
      diag.rtt = peerPresent ? rttOf() : null;
      diag.kind = gamePlay === 'duo' ? 'p2p' : 'local';
    }
    ui.diag = diag;
  }

  /** Guest, per received snapshot: jitter, seq gaps, history, replay buffer, goals. */
  function noteArrival(msg, t) {
    if (lastArrival > 0) {
      const iv = t - lastArrival;
      if (iv < 2000) {
        arrIv[arrIdx] = iv;
        arrIdx = (arrIdx + 1) % arrIv.length;
        if (arrCount < arrIv.length) arrCount++;
      }
    }
    lastArrival = t;
    if (typeof msg.seq === 'number') {
      const sk = typeof msg.sk === 'number' ? msg.sk : 0;
      if (seqPrev >= 0 && msg.seq > seqPrev + 1) {
        const intended = skPrev >= 0 ? Math.max(0, sk - skPrev) : 0;
        diag.drops += Math.max(0, msg.seq - seqPrev - 1 - intended);
      }
      seqPrev = msg.seq;
      skPrev = sk;
    }
    hist[histN & 3] = msg;
    histAt[histN & 3] = t;
    histN++;
    rbPush(msg);
    noteGoal(msg);
  }

  // ---- instant replay ----------------------------------------------------------------------------
  //
  // A ring buffer keeps the last ~3.6 s of snapshots (host: its own sim.snapshot()
  // results; guest: the received ones), keyed by sim time `ts`, so the replay is
  // smooth whatever the network jitter. When a 'goal' event is seen and the match
  // is not over, wait RP_WAIT s (the goal flash), then play [goal - 2.0 s,
  // goal + 0.2 s] at half speed: 4.4 s of real time. The host / solo sim is frozen
  // while it plays (the 1.6 s goal pause + 1 s serve countdown resume afterwards),
  // which also stops snapshots from changing for the guest.

  const rbSnap = new Array(RB_CAP).fill(null);
  const rbTs = new Float64Array(RB_CAP);
  let rbHead = 0;
  let rbCount = 0;
  // st: 0 idle, 1 waiting for the goal flash, 2 playing
  const rp = { st: 0, wait: 0, goalTs: 0, clip: null, gi: 0, hold: null, sc: 0, k: 0, t0: 0, dur: 0, el: 0 };
  // rp.sc: which puck scored, 0 = p, 1 = p2 (Twin Puck). That one gets rp.hold.
  const replayUi = { t: 0, speed: RP_SPEED, el: 0 }; // el: seconds played (the view fades in 'tap to skip')

  function rbClear() {
    rbSnap.fill(null);
    rbHead = rbCount = 0;
  }
  const rbIdx = (i) => (rbHead - rbCount + i + RB_CAP) % RB_CAP;

  function rbPush(snap) {
    const ts = snap.ts;
    if (!Number.isFinite(ts)) return;
    if (rbCount) {
      const last = rbTs[(rbHead - 1 + RB_CAP) % RB_CAP];
      if (ts === last) return; // frozen host: the same moment again
      if (ts < last - 0.5) rbClear(); // a fresh sim restarted the clock
    }
    rbSnap[rbHead] = snap;
    rbTs[rbHead] = ts;
    rbHead = (rbHead + 1) % RB_CAP;
    if (rbCount < RB_CAP) rbCount++;
    while (rbCount > 1) {
      const ti = rbIdx(0);
      if (ts - rbTs[ti] <= RB_KEEP_S) break;
      rbSnap[ti] = null;
      rbCount--;
    }
  }

  function replayReset() {
    rp.st = 0;
    rp.clip = null;
    rp.hold = null;
    ui.replay = null;
  }

  /**
   * End the replay now on this iPad and, when `tell`, on the other one too, so the
   * serve resumes at the same moment on both. (The host sim is frozen while a
   * replay plays; the guest follows the host's snapshots once it stops.)
   */
  function skipReplay(tell) {
    if (rp.st === 0) return;
    replayReset();
    if (tell && duo && peerPresent) send({ t: MSG.skip });
  }

  /** Look at a freshly produced / received snapshot for a goal that deserves a replay. */
  function noteGoal(snap) {
    if (rp.st !== 0 || snap.ph === 'over') return;
    const ev = snap.ev;
    if (!ev || !ev.length) return;
    for (let i = 0; i < ev.length; i++) {
      if (ev[i] && ev[i].k === 'goal') {
        rp.st = 1;
        rp.wait = RP_WAIT;
        rp.goalTs = snap.ts;
        return;
      }
    }
  }

  /** Cut [goal - 2 s, goal + 0.2 s] out of the ring buffer (null when too little is there). */
  function buildClip(goalTs) {
    let gi = -1;
    for (let i = rbCount - 1; i >= 0; i--) {
      if (rbTs[rbIdx(i)] <= goalTs + 1e-6) {
        gi = i;
        break;
      }
    }
    if (gi < 1) return null;
    // Start at the oldest snapshot of the unbroken stretch of 'play' before the goal.
    let s = gi;
    while (s > 0 && rbTs[rbIdx(s - 1)] >= goalTs - RP_PRE && rbSnap[rbIdx(s - 1)].ph === 'play') s--;
    if (s >= gi) return null;
    let e = gi;
    while (e + 1 < rbCount && rbTs[rbIdx(e + 1)] <= goalTs + RP_POST) e++;
    const clip = [];
    for (let i = s; i <= e; i++) clip.push(rbSnap[rbIdx(i)]);
    if (clip.length < 3) return null;
    return { clip, gi: gi - s, sc: scoringPuck(rbSnap[rbIdx(gi)], rbSnap[rbIdx(gi - 1)]) };
  }

  /**
   * Which puck went in: 0 = p, 1 = p2 (Twin Puck). `gs` is the snapshot with the
   * goal event, `pre` the one before it. The puck closer to the event's x, y wins;
   * without an event position, the one nearer the scored-on goal line.
   */
  function scoringPuck(gs, pre) {
    const p = pre.p;
    const p2 = pre.p2;
    if (!p2 || !p) return 0;
    const ev = gs && gs.ev;
    let gx = NaN;
    let gy = NaN;
    let by = '';
    if (ev) {
      for (let i = 0; i < ev.length; i++) {
        if (ev[i] && ev[i].k === 'goal') {
          gx = ev[i].x;
          gy = ev[i].y;
          by = ev[i].by || '';
          break;
        }
      }
    }
    if (Number.isFinite(gx) && Number.isFinite(gy)) {
      return Math.hypot(p2[0] - gx, p2[1] - gy) < Math.hypot(p[0] - gx, p[1] - gy) ? 1 : 0;
    }
    const bottom = 2 * cfg.H + (cfg.G || 0);
    // The host scoring means the puck went into the guest goal (y = 0), and back.
    const lineDist = (q) => (by === 'host' ? q[1] : by === 'guest' ? bottom - q[1] : Math.min(q[1], bottom - q[1]));
    return lineDist(p2) < lineDist(p) ? 1 : 0;
  }

  /**
   * Advance the replay state machine by dt and return the snapshot copy to draw
   * while a replay is playing, else null. `livePhase` is the live phase: a
   * restart or rematch cancels the replay.
   */
  function tickReplay(dt, livePhase) {
    if (rp.st === 0) return null;
    if (livePhase !== 'goal' && livePhase !== 'play') {
      replayReset();
      return null;
    }
    if (rp.st === 1) {
      if (!paused) rp.wait -= dt;
      if (rp.wait > 0) return null;
      const c = buildClip(rp.goalTs);
      if (!c) {
        replayReset();
        return null;
      }
      rp.clip = c.clip;
      rp.gi = c.gi;
      rp.sc = c.sc;
      const pre = c.clip[Math.max(0, c.gi - 1)];
      const last = (c.sc === 1 && pre.p2) || pre.p;
      rp.hold = [last[0], last[1], 0, 0]; // the puck that scored stays in the net
      rp.t0 = c.clip[0].ts;
      rp.dur = c.clip[c.clip.length - 1].ts - rp.t0;
      rp.k = 0;
      rp.el = 0;
      if (!(rp.dur > 0.2)) {
        replayReset();
        return null;
      }
      rp.st = 2;
      pred.active = false;
    } else if (!paused) {
      rp.el += dt;
    }
    const media = rp.t0 + rp.el * RP_SPEED;
    if (media >= rp.t0 + rp.dur) {
      replayReset();
      return null;
    }
    replayUi.t = (rp.el * RP_SPEED) / rp.dur;
    replayUi.el = rp.el;
    return replayFrame(media);
  }

  /** A copy of the buffered snapshots around `media` with NEW p / m arrays and no events. */
  function replayFrame(media) {
    const clip = rp.clip;
    const n = clip.length;
    let k = rp.k;
    while (k < n - 2 && clip[k + 1].ts <= media) k++;
    rp.k = k;
    const a = clip[k];
    const b = clip[k + 1];
    const span = b.ts - a.ts;
    const f = span > 1e-6 ? clamp((media - a.ts) / span, 0, 1) : 0;
    const gi = rp.gi;
    // The puck that scored freezes in the net from the goal on; the other one
    // (Twin Puck) just follows the clip.
    const hp = rp.sc === 0;
    const pa = hp && k >= gi ? rp.hold : a.p;
    const pb = hp && k + 1 >= gi ? rp.hold : b.p;
    const p = lerpPuck(pa, pb, f);
    // p2 only when both ends of the pair have one (a scored p2 stays held in the
    // net even if the snapshots after the goal no longer carry it).
    const qa = !hp && k >= gi ? rp.hold : a.p2;
    const qb = !hp && k + 1 >= gi ? rp.hold : b.p2;
    const p2 = qa && qb ? lerpPuck(qa, qb, f) : null;
    const ma = a.m;
    const mb = b.m;
    const m = [ma[0], ma[1], ma[2], ma[3]];
    if (Math.hypot(mb[0] - ma[0], mb[1] - ma[1]) < cfg.W * 0.5 && Math.hypot(mb[2] - ma[2], mb[3] - ma[3]) < cfg.W * 0.5) {
      for (let i = 0; i < 4; i++) m[i] = ma[i] + (mb[i] - ma[i]) * f;
    }
    const out = { ...a, p, m, ev: NO_EV };
    if (p2) out.p2 = p2;
    else if (out.p2) delete out.p2; // only one side of the pair has it: drop it
    return out;
  }

  /** A NEW [x, y, vx, vy] between pa and pb at f (pa itself across a jump). */
  function lerpPuck(pa, pb, f) {
    const p = [pa[0], pa[1], pa[2], pa[3]];
    if (Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) < cfg.W * 0.5) {
      for (let i = 0; i < 4; i++) p[i] = pa[i] + (pb[i] - pa[i]) * f;
    }
    return p;
  }

  // ---- guest hit prediction ----------------------------------------------------------------------

  const pred = { active: false, p: null, t0: 0, seq0: 0, v0x: 0, v0y: 0, hitAt: -1e9 };
  const suppress = []; // predicted hits whose host copy has not arrived yet: {x, y, t}
  const mal = { x: 0, y: 0, vx: 0, vy: 0, t: 0, ok: false }; // guest finger as a mallet (world px, px/s)
  const predSnap = { p: null, g: 0, gw: null, pr: 0, gx: null, tx: null, tw: '' }; // scratch argument of predictMalletHit
  const predMallet = { x: 0, y: 0, vx: 0, vy: 0 };
  const predCfg = {}; // cfg with the guest's current mallet radius (Battle shrink)
  const localM = { x: 0, y: 0 };
  const predStats = { hits: 0, suppressed: 0, confirmed: 0, timeouts: 0 }; // for play.debug()

  function resetGuestFeel() {
    pred.active = false;
    pred.p = null;
    pred.hitAt = -1e9;
    suppress.length = 0;
    mal.ok = false;
    mal.vx = mal.vy = 0;
  }

  /** The guest mallet's current radius: smaller while a Battle shrink runs. */
  function guestMalletR() {
    const bt = lastSnapshot && lastSnapshot.bt;
    const mr = bt && bt.mr ? bt.mr[1] : 0;
    return mr > 0 ? mr : cfg.malletR;
  }

  /** Side rail inset of the latest snapshot (Shrinking Rink), else 0. */
  function guestInset() {
    const s = lastSnapshot;
    if (s && s.tw === 'shrinking' && s.tx && s.tx.in > 0) return s.tx.in;
    return 0;
  }

  /** Feed the local mallet model one finger sample (world coordinates), clamped like the sim. */
  function feedMal(wx, wy, t, jump) {
    const rr = guestMalletR();
    const inset = guestInset();
    const x = clamp(wx, inset + rr, cfg.W - inset - rr);
    const y = clamp(wy, rr, cfg.H - rr);
    if (!jump && mal.ok) {
      const dtS = clamp((t - mal.t) / 1000, 0.004, 0.05);
      let vx = (x - mal.x) / dtS;
      let vy = (y - mal.y) / dtS;
      const sp = Math.hypot(vx, vy);
      if (sp > MAX_MALLET_SPEED) {
        vx *= MAX_MALLET_SPEED / sp;
        vy *= MAX_MALLET_SPEED / sp;
      }
      mal.vx = mal.vx * 0.5 + vx * 0.5; // same smoothing as the sim's setMallet
      mal.vy = mal.vy * 0.5 + vy * 0.5;
    } else {
      mal.vx = mal.vy = 0;
    }
    mal.x = x;
    mal.y = y;
    mal.t = t;
    mal.ok = true;
  }

  /** Event timestamp on the performance.now() clock (falls back for odd values). */
  function evTime(e, nowPerf) {
    const t = e.timeStamp;
    return Number.isFinite(t) && Math.abs(t - nowPerf) < 5000 ? t : nowPerf;
  }

  /** Remove from an arriving snapshot the 'hit' event we already showed locally. */
  function dropPredictedHit(msg, t) {
    if (!suppress.length) return;
    for (let i = suppress.length - 1; i >= 0; i--) if (t - suppress[i].t > PRED_MS) suppress.splice(i, 1);
    const ev = msg.ev;
    if (!suppress.length || !ev || !ev.length || !cfg) return;
    const lim = 2 * cfg.puckR;
    let kept = null;
    for (let i = 0; i < ev.length; i++) {
      const e = ev[i];
      let dup = false;
      if (e && e.k === 'hit') {
        for (let j = 0; j < suppress.length; j++) {
          if (Math.hypot(e.x - suppress[j].x, e.y - suppress[j].y) <= lim) {
            suppress.splice(j, 1); // one host hit cancels one predicted hit
            predStats.suppressed++;
            dup = true;
            break;
          }
        }
      }
      if (dup && !kept) kept = ev.slice(0, i);
      else if (!dup && kept) kept.push(e);
    }
    if (kept) msg.ev = kept;
  }

  /** Is the host's puck close enough to ours (and past the hit) to hand control back? */
  function predConfirmed(auth) {
    const pp = pred.p;
    if (Math.hypot(auth[0] - pp[0], auth[1] - pp[1]) > 2 * cfg.puckR) return false;
    // A snapshot made before the host saw the hit still has the old velocity.
    const dvTot = Math.hypot(pp[2] - pred.v0x, pp[3] - pred.v0y);
    if (dvTot > 150 && Math.hypot(auth[2] - pred.v0x, auth[3] - pred.v0y) < 0.25 * dvTot) return false;
    return true;
  }

  function hasGlitch(ev) {
    if (!ev) return false;
    for (let i = 0; i < ev.length; i++) if (ev[i] && ev[i].k === 'glitch') return true;
    return false;
  }

  const gDk = []; // scratch: the guest's displayed decoys
  const gDkE = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ]; // scratch entries of gDk (the view draws at most 4)

  /**
   * Push the second puck (Twin Puck) and moving decoys (Battle) of the displayed
   * copy `disp` forward by ageS, like the main puck. Decoys with only x, y stay put.
   */
  function advanceExtras(disp, latest, ageS) {
    if (latest.p2) disp.p2 = advancePuck(latest.p2, cfg, ageS, latest);
    const dk = latest.dk;
    if (!dk || !dk.length) return;
    const n = Math.min(dk.length, gDkE.length);
    gDk.length = n;
    for (let i = 0; i < n; i++) {
      const d = dk[i];
      if (d && d.length >= 4) {
        const q = advancePuck(d, cfg, ageS, latest);
        const e = gDkE[i];
        e[0] = q[0];
        e[1] = q[1];
        e[2] = q[2];
        e[3] = q[3];
        gDk[i] = e;
      } else {
        gDk[i] = d;
      }
    }
    disp.dk = gDk;
  }

  function renderGuest(latest, now, dt) {
    const first = latest !== lastRendered; // a snapshot the view has not seen yet
    const playing = latest.ph === 'play';

    const rpSnap = tickReplay(dt, latest.ph);
    if (rpSnap) {
      ui.replay = replayUi;
      ui.predicted = false;
      view.render(rpSnap, 0, now, null, ui); // not lastRendered: events of live snapshots are carried over
      return;
    }
    ui.replay = null;

    // The local mallet: the clamped finger while one is down.
    let hasLocal = false;
    const rr = guestMalletR();
    const inset = guestInset();
    for (const p of pointers.values()) {
      localM.x = clamp(p.x, inset + rr, cfg.W - inset - rr);
      localM.y = clamp(p.y, rr, cfg.H - rr);
      hasLocal = true;
      break;
    }
    const k = Math.pow(0.001, dt); // finger velocity decays between samples, like in the sim
    mal.vx *= k;
    mal.vy *= k;

    if (!playing) {
      pred.active = false;
      ui.predicted = false;
      view.render(latest, 0, now, hasLocal ? localM : null, ui);
      lastRendered = latest;
      return;
    }

    const ageS = Math.min(0.12, (now - lastSnapshotAt) / 1000);

    // 1. Has the host caught up with a predicted hit? (A glitch jump reported in
    //    this snapshot makes any prediction moot: show the host's puck at once.)
    let auth = null;
    if (pred.active && first && hasGlitch(latest.ev)) pred.active = false;
    if (pred.active) {
      if (now - pred.t0 >= PRED_MS) {
        pred.active = false;
        predStats.timeouts++;
      } else if (first && latest.seq > pred.seq0) {
        auth = advancePuck(latest.p, cfg, ageS, latest);
        if (predConfirmed(auth)) {
          pred.active = false;
          predStats.confirmed++;
        }
      }
    }

    // 2. The puck as it is shown right now.
    let bp;
    if (pred.active) bp = pred.p = advancePuck(pred.p, cfg, dt, latest);
    else bp = auth || advancePuck(latest.p, cfg, ageS, latest);

    // 3. Would the local mallet hit it within the next frame? (Not a frozen puck:
    //    the host ignores mallets while a Battle freeze runs.)
    let hitEv = null;
    // No prediction for a frozen puck (the host ignores mallets) or an armed
    // rocket (the host's hit will be much faster than the prediction).
    const bt = latest.bt;
    const noPred = !!(
      bt &&
      (bt.fz > 0 ||
        (bt.rk && bt.rk[1]) ||
        (bt.ca && bt.ca[1]) ||
        (bt.ct && (bt.ct[0] > 0 || bt.ct[1] > 0)) ||
        (bt.qk && bt.qk[1] > 0))
    );
    // Quake shakes the guest mallet on the host; a catch hold parks the puck in
    // front of the host's copy of it. Either way the finger runs ahead of what
    // the host has, so draw the host's mallet instead of the local one.
    const quaking = !!(bt && ((bt.qk && bt.qk[1] > 0) || (bt.ct && bt.ct[1] > 0)));
    if (hasLocal && !noPred) {
      predMallet.x = localM.x;
      predMallet.y = localM.y;
      predMallet.vx = mal.vx;
      predMallet.vy = mal.vy;
      predSnap.p = bp;
      predSnap.g = latest.g;
      predSnap.gw = latest.gw;
      predSnap.pr = latest.pr;
      predSnap.gx = latest.gx;
      predSnap.tx = latest.tx;
      predSnap.tw = latest.tw;
      // A shrunk guest mallet (Battle) predicts with its current radius.
      let pc = cfg;
      const mr = latest.bt && latest.bt.mr ? latest.bt.mr[1] : 0;
      if (mr > 0 && Math.abs(mr - cfg.malletR) > 0.5) {
        Object.assign(predCfg, cfg);
        predCfg.malletR = mr;
        pc = predCfg;
      }
      const hit = predictMalletHit(predSnap, pc, 'guest', predMallet, clamp(dt, 0.008, 0.034));
      if (hit) {
        const dv = Math.hypot(hit[2] - bp[2], hit[3] - bp[3]);
        if (!pred.active) {
          pred.v0x = bp[2];
          pred.v0y = bp[3];
        }
        pred.active = true;
        pred.p = hit;
        pred.t0 = now;
        pred.seq0 = latest.seq;
        bp = hit;
        // Strength like the sim's: approach speed along the normal over 2000 px/s.
        const s = Math.min(1, dv / ((1 + physOf(cfg.mode).mallet) * 2000));
        if (s > 0.03 && now - pred.hitAt > 80) {
          let nx = hit[0] - predMallet.x;
          let ny = hit[1] - predMallet.y;
          const d = Math.hypot(nx, ny) || 1;
          nx /= d;
          ny /= d;
          const hx = Math.round((hit[0] - nx * cfg.puckR) * 10) / 10;
          const hy = Math.round((hit[1] - ny * cfg.puckR) * 10) / 10;
          hitEv = { k: 'hit', x: hx, y: hy, s: Math.round(s * 100) / 100 };
          pred.hitAt = now;
          predStats.hits++;
          suppress.push({ x: hx, y: hy, t: now });
          if (suppress.length > 4) suppress.shift();
          sound([hitEv], latest);
        }
      }
    }

    // 4. What to hand to the view.
    let disp;
    if (pred.active) {
      const ev0 = first && latest.ev ? latest.ev : NO_EV;
      disp = { ...latest, p: bp, ev: hitEv ? ev0.concat(hitEv) : ev0 };
      advanceExtras(disp, latest, ageS);
    } else if (first) {
      disp = latest; // the original object, once: its events fire exactly once (p2 / dk stay raw)
    } else {
      disp = { ...latest, p: bp, ev: NO_EV };
      advanceExtras(disp, latest, ageS);
    }
    ui.predicted = pred.active;
    view.render(disp, 0, now, hasLocal && !quaking ? localM : null, ui);
    lastRendered = latest;
  }

  // --- frame loop (public/main.js frame(), driven by the shell's frame instead of its own rAF) ----

  let lastFrame = 0;
  let lastSend = 0;
  let lastInputSend = 0;
  let loggedError = false;

  function frameBody() {
    // The standalone's frame reads performance.now() (not the rAF time): so does this one, so the
    // sim, the bot and the pointer samples all keep the standalone's one clock.
    const now = performance.now();
    const rawMs = now - lastFrame;
    const dt = Math.min(0.05, Math.max(0, rawMs / 1000));
    lastFrame = now;

    try {
      if (sim) {
        // Host (duo) or local sim (bot / pass).
        // Instant replay: while it plays the sim is frozen (so the serve waits for
        // the end of the replay) and only the replay is drawn.
        const rpSnap = tickReplay(dt, sim.state.phase);
        const frozen = paused || (role === 'host' && !peerPresent) || !!rpSnap;
        if (!frozen) sim.step(dt, now);
        const snap = sim.snapshot();
        lastSnapshot = snap;
        if (!rpSnap) sound(snap.ev || [], snap);
        trackPhase(snap.ph, now);
        if (!frozen) rbPush(snap);
        if (!rpSnap) noteGoal(snap);

        if (role === 'host') {
          // A gap the shell asked for during a match: in force once the next match is in 'ready'.
          if (gapWanted !== null && !gapTimer && snap.ph === 'ready') applyGap();
          if (snap.ev && snap.ev.length) {
            pendingEv.push(...snap.ev);
            if (pendingEv.length > 200) pendingEv.splice(0, pendingEv.length - 200);
          }
          if (!peerPresent) {
            pendingEv = [];
          } else if (now - lastSend < 15) {
            rateSkips++; // 120 Hz display: every other frame is skipped on purpose
          } else if (bufferedAmount() < 64 * 1024) {
            // Stream at ~60 Hz even on 120 Hz displays, without dropping events.
            // `sk` = frames skipped on purpose so far: the guest subtracts them
            // from the seq gaps it counts as drops.
            send({ ...snap, ev: pendingEv, sk: rateSkips });
            pendingEv = [];
            lastSend = now;
          }
        }
        ui.held = pointers.size > 0;
        ui.predicted = false;
        ui.replay = rpSnap ? replayUi : null;
        syncCalib(snap.ph);
        syncOver(snap.ph, now);
        diagFrame(now, rawMs, snap.seq);
        view.render(rpSnap || snap, 0, now, null, ui);
      } else {
        // Guest.
        if (pendingInput && now - lastInputSend >= 15) {
          const msg = { t: 'input', x: pendingInput.x, y: pendingInput.y, ts: pendingInput.ts };
          if (pendingInput.j) msg.j = 1;
          send(msg);
          pendingInput = null;
          lastInputSend = now;
        }
        if (lastSnapshot) {
          trackPhase(lastSnapshot.ph, now);
          ui.held = pointers.size > 0;
          syncCalib(lastSnapshot.ph);
          syncOver(lastSnapshot.ph, now);
          diagFrame(now, rawMs, lastSnapshot.seq);
          renderGuest(lastSnapshot, now, dt);
        }
      }
    } catch (err) {
      if (!loggedError) console.error(err);
      loggedError = true;
    }
  }

  /** The send buffer of the link, where the shell can say it (transport.js 'ws'); p2p reports none, as in the standalone. */
  function bufferedAmount() {
    try {
      return (typeof o.bufferedAmount === 'function' ? Number(o.bufferedAmount()) : 0) || 0;
    } catch {
      return 0;
    }
  }

  function trackPhase(ph, now) {
    if (ph !== prevPhase) {
      if (ph === 'over') overSince = now;
      if (ph !== 'ready') calibRemote = false;
      prevPhase = ph;
    }
  }

  // --- the menu button: fades while you play, wakes on any tap (public/main.js wakeMenuBtn) --------

  let dimTimer = null;
  function wakeMenuBtn() {
    document.body.classList.remove('rr-ah-dim');
    clearTimeout(dimTimer);
    dimTimer = setTimeout(() => {
      if (running && !menuOpen && !disposed) document.body.classList.add('rr-ah-dim');
    }, DIM_MS);
  }
  const onAnyDown = () => {
    if (running) wakeMenuBtn();
  };
  document.addEventListener('pointerdown', onAnyDown, true);

  // --- start ------------------------------------------------------------------------------------

  if (mode === 'host') {
    const w = o.cfg && typeof o.cfg === 'object' ? o.cfg : { W: window.innerWidth, H: window.innerHeight, G: 0 };
    startAsHost({ W: Number(w.W), H: Number(w.H), G: Number(w.G) || 0 });
  } else if (mode === 'guest') {
    startAsGuest(cfgFrom(o.cfg || { W: window.innerWidth, H: window.innerHeight, G: 0 }, o.ah), look);
  } else {
    startLocal();
  }

  function underWayNow() {
    const ph = currentPhase();
    if (ph === 'countdown' || ph === 'play' || ph === 'goal') return true;
    // The beat between the final goal and the card counts too: the tickets print when the card shows.
    return ph === 'over' && !overShown;
  }

  const play = {
    mode,
    get role() {
      return role;
    },
    get cfg() {
      return cfg;
    },
    get sim() {
      return sim;
    },
    get view() {
      return view;
    },
    canvasRink: canvas,
    result,
    get overShown() {
      return overShown;
    },
    get phase() {
      return currentPhase();
    },
    get snapshot() {
      return lastSnapshot;
    },
    get lastTick() {
      return lastTick;
    },
    // Nothing to tune: the game's numbers are the standalone's and stay so.
    tuningMeta: [],
    get tuning() {
      return {};
    },
    setTuning() {},
    resetTuning() {},

    // The scene row (CONTRACT-scenes section 2).
    looks: LOOKS,
    lookLabel: 'Scene',
    get look() {
      return look;
    },
    /**
     * Choose a scene at any time, mid-rally too. Two iPads: the host decides, and a guest asks it
     * (its own view changes when the host's `cfg` comes back). Returns the name, or '' when `i` is
     * no scene (or a guest's ask could not be sent).
     */
    setLook(i) {
      const v = lookIndex(i);
      if (v === undefined || disposed) return '';
      if (mode === 'guest') {
        if (!send({ t: 'look', look: v })) return '';
      } else applyLook(v);
      return LOOKS[v];
    },

    /** One animation frame. `blocked`: a menu or sheet is open (one device: the game pauses). */
    frame(now, blocked) {
      if (disposed) return;
      lastTick = performance.now();
      const b = !!blocked;
      if (b !== menuOpen) {
        // The standalone's openMenu / closeMenu: a two-iPad game cannot pause the other iPad.
        menuOpen = b;
        if (b) {
          paused = gamePlay !== 'duo';
          pointers.clear();
          document.body.classList.remove('rr-ah-dim');
        } else {
          paused = false;
          lastFrame = performance.now();
          wakeMenuBtn();
        }
      }
      const on = !(o.audio && o.audio.enabled === false);
      if (on !== audioOn) {
        audioOn = on;
        audio.setMuted(!on);
      }
      if (!running) return;
      frameBody();
    },

    /** A hidden tab: the standalone's frames stop with the page, and so does this (nothing to do). */
    backgroundTick() {},

    resize() {
      // The world stays the one the match began with (as in the standalone); the view re-fits the window.
      if (view && view.resize) view.resize();
    },

    /** Menu, New game: the standalone's Restart (the host restarts, a guest asks the host). */
    restart() {
      requestRestart();
    },

    get underWay() {
      return underWayNow();
    },

    /** Host: the shell's seam gap changed (its calibration bar). One device: nothing. */
    requestCfg(c) {
      if (role !== 'host' || !c) return;
      const G = Number(c.G);
      if (!Number.isFinite(G) || G < 0) return;
      adjustGap(Math.round(G));
    },

    /** Host: the shell's calibration bar opened (true) or was closed (false). */
    setCalib(on) {
      if (role !== 'host') return;
      calibDone = !on;
      if (!on) {
        clearTimeout(gapTimer);
        gapTimer = null;
        if (gapWanted !== null) applyGap();
      }
    },

    onMessage(msg) {
      if (disposed || !msg) return;
      switch (msg.t) {
        case MSG.cfg:
          if (role !== 'guest') break;
          if (!Number.isFinite(Number(msg.W)) || !Number.isFinite(Number(msg.H))) break;
          startAsGuest(cfgFrom(msg, msg.ah), msg.look);
          break;

        case 's': {
          if (role !== 'guest') break;
          const t = performance.now();
          noteArrival(msg, t); // jitter, seq gaps, history, replay buffer, goal detection
          dropPredictedHit(msg, t); // the host's copy of a hit we already showed
          if (rp.st !== 2) sound(msg.ev || [], msg); // silent during an instant replay
          // Two snapshots between frames: carry the unrendered one's events over so
          // the view (which consumes events per snapshot object) still sees them.
          if (lastSnapshot && lastSnapshot !== lastRendered && lastSnapshot.ev && lastSnapshot.ev.length) {
            msg.ev = lastSnapshot.ev.concat(msg.ev || []).slice(-64);
          }
          lastSnapshot = msg;
          lastSnapshotAt = t;
          break;
        }

        case 'input': {
          if (!sim || role !== 'host') break;
          if (!Number.isFinite(msg.x) || !Number.isFinite(msg.y)) break;
          const jump = msg.j === 1 || msg.j === true;
          let t = performance.now();
          // Derive the mallet dt from the guest's own timestamps, not arrival time.
          if (!jump && guestTs != null && Number.isFinite(msg.ts)) t = guestNow + clamp(msg.ts - guestTs, 4, 50);
          guestTs = Number.isFinite(msg.ts) ? msg.ts : null;
          guestNow = t;
          sim.setMallet('guest', msg.x, msg.y, t, jump);
          break;
        }

        case MSG.ready: // guest pressed down on its half
          if (sim && role === 'host' && typeof sim.setReady === 'function') sim.setReady('guest');
          break;

        case MSG.calib: // host: draw (or stop drawing) the seam-gap ring
          if (role === 'guest') calibRemote = msg.on === 1 || msg.on === true;
          break;

        case MSG.restart:
          if (sim && role === 'host') restartSim();
          break;

        case MSG.use: // guest tapped its item button (Battle mode)
          if (sim && role === 'host' && typeof sim.useItem === 'function') sim.useItem('guest');
          break;

        case MSG.skip: // the other player tapped to skip the instant replay
          skipReplay(false);
          break;

        case 'look': // a guest asks for a scene: as if this iPad's own menu had
          if (role === 'host' && lookIndex(msg.look) !== undefined) applyLook(msg.look);
          break;

        case 'sync': // a guest asks where the host is (main.js forwards it): the world again
          if (role === 'host') {
            sendCfg();
            calibSent = false; // re-announce the calibration ring if it is open
          }
          break;
        default:
      }
    },

    /** The other iPad left, joined or came back (the standalone's onPeer and pairUp). */
    onPeer(ev) {
      if (disposed || !duo) return;
      if (ev === 'left') {
        peerPresent = false;
        guestTs = null;
        setLatency(null);
        pointers.clear();
        return;
      }
      if (ev !== 'joined' && ev !== 'rejoined') return;
      peerPresent = true;
      guestTs = null;
      seqPrev = skPrev = -1; // a fresh connection: do not count the gap as drops
      if (role === 'host') {
        sendCfg(); // resume, score intact
        calibSent = false; // re-announce the calibration ring if it is open
      }
    },

    /** Host: the first `cfg`, which builds the guest's runner (main.js calls this once for a host). */
    sync() {
      if (role === 'host') sendCfg();
    },

    /** The page is visible again: a guest asks for the world (its answer resets the drop count). */
    resync() {
      if (role === 'guest') send({ t: 'sync' });
    },

    /** Rec Room's `state` message: Air Hockey sends none (the snapshots are its state). */
    applyState() {},

    prime() {
      try {
        audio.unlock();
      } catch {
        /* try again on the next gesture */
      }
    },

    /** For the console and the dev pages (the standalone's window.__dbg). */
    debug() {
      return {
        role,
        look,
        cfg,
        state: sim && sim.state,
        lastSnapshot,
        running,
        paused,
        ui: { ...ui, calibRemote, calibDone, overShown },
        feel: {
          replay: { st: rp.st, wait: rp.wait, el: rp.el, dur: rp.dur, clip: rp.clip ? rp.clip.length : 0, buffered: rbCount },
          pred: { active: pred.active, suppress: suppress.length, ...predStats },
          diag: { ...diag },
          hist: histN,
        },
        pointers: [...pointers].map(([id, p]) => ({ id, side: p.side, x: p.x, y: p.y })),
        peerPresent,
        arrivals: { count: arrCount, meanMs: arrCount ? Array.from(arrIv.subarray(0, arrCount)).reduce((a, b) => a + b, 0) / arrCount : 0 },
      };
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      running = false;
      rec.dispose();
      clearInterval(latencyTimer);
      clearTimeout(gapTimer);
      clearTimeout(dimTimer);
      document.removeEventListener('pointerdown', onAnyDown, true);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', releasePointer);
      canvas.removeEventListener('pointercancel', releasePointer);
      canvas.removeEventListener('lostpointercapture', releasePointer);
      canvas.removeEventListener('contextmenu', noMenu);
      pointers.clear();
      result.dispose();
      if (view && view.destroy) view.destroy();
      view = null;
      releaseScenes();
      sim = null;
      canvas.width = 1;
      canvas.height = 1;
      canvas.remove();
      document.body.classList.remove('rr-ah', 'rr-ah-dim', 'rr-ah-light');
    },
  };
  return play;
}
