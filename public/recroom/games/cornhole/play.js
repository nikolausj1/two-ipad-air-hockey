// Cornhole runner: this device's table (sim, match, turn flow, the link to the other iPad), the
// throw, the WebGL view, the sound and a DOM HUD, run from main.js. One iPad or two.
// See docs/rec-room/CONTRACT-cornhole.md section 13 (and CONTRACT.md 29 and 32 to 36 for the still
// table against the computer and the tickets). It follows games/bowling/play.js.
//
// The shell hands us its 2D canvas; this game draws in 3D, so it clears that canvas, leaves it
// alone and lays its own WebGL canvas over it (under the HUD, the menu and the tickets).

import { waitForTickets } from '../../ticketlock.js';
import { bindFlickPointer } from '../../flick.js';
import { TUNING, TUNING_META, LOOKS, BAG_STYLES, COSMIC_LOOK, VIEWS, VIEW_LABEL, sanitizeTuning, startLook } from './tuning.js';
import { soloWorld, project, unproject } from './camera.js';
import { createCornholeTable } from './table.js';
import { createThrow, launch } from './throw.js';
import { createView } from './view.js';
import { createCornholeSounds } from './sounds.js';
import { chooseThrow, warm as warmBot } from './bot.js';
import { scoreRound, SOLO_ROUNDS } from './rules.js';
import { ST } from './sim.js';
import { createCornholeHud } from './hud.js';
import { payout } from '../../tickets/payout.js';

const TUNING_KEY = 'recRoom.cornhole.tuning.v1';
const BEST_KEY = 'recRoom.cornhole.best.v1'; // one iPad, one player: the best eight-round total on this device
const LOOK_KEY = 'recRoom.cornhole.look.v1'; // the scene last used on this device (the shell's choice wins; see startLook)
const VIEW_KEY = 'recRoom.cornhole.view.v1'; // the view (Classic, Far) last used on this device (the shell's `o.style` wins)
// The picture's backing store: the device pixel ratio, capped, times this. Lower it (0.75, 0.6) if an
// iPad cannot hold 60 fps; the view itself never goes past 2.
const MAX_DPR = 2;
const RENDER_SCALE = 1;
const OVER_CARD_MS = 600; // after the last count, before the result card
const TUNE_REST_MS = 250; // a slider must rest this long before the yard is rebuilt
const HINT_MS = 4200;
const FOUL_FLASH_MS = 1200;
const HOLE_GLOW_MS = 1100;
const DROP_MS = 900; // a fouled bag falls limp at the line and fades
const BANNER_MS = 1300;
const BOT_THINK_MIN_MS = 900; // the computer waits a human moment before it throws
const BOT_THINK_MAX_MS = 1600;
const BOT_LIFT_MS = 450; // its bag comes up off the rack to where it lets go...
const BOT_HOLD_MS = 280; // ...and is held there for a beat
const LAND_FULL = 4; // m/s: a landing this hard is a full-strength thud
const SCUFF_FULL = 2.5;
const THROW_FULL = 4.5; // m/s: the fastest throw (maxRange) leaves about this fast
const SLIDE_FULL = 1.4; // m/s: a bag sliding this fast is the loudest hiss
// The thrower's waiting bags lie in a row this far apart, the row shifted left so the other
// player's pile fits at the picture's right edge (the view puts it there). Where the picture is
// narrow at the rack (the thrower's iPad of two: about 0.69 m across) a row of four and the pile
// do not fit, so the four lie in two rows of two, left of the middle.
const RACK_DX = 0.165;
const RACK_X0 = -0.06;
const RACK_ROW_SPAN = 0.8; // metres of picture across the rack needed for a row of four and the pile
const RACK_JIT = [
  [0.006, -0.05],
  [-0.008, 0.04],
  [0.01, -0.02],
  [-0.004, 0.06],
];
const HELD_YAW = Math.PI / 2;

function loadJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

function saveJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode: it lasts for this page view */
  }
}

/** The tuning saved on this device (the host's, or the only iPad's). */
export function loadCornholeTuning() {
  return sanitizeTuning(loadJson(TUNING_KEY));
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Where the result card sits: high on the screen (clear of the notch and the home bar), so the paper strip hangs a good way below it before it reaches the floor (CONTRACT 40). */
const CARD_TOP = 'calc(env(safe-area-inset-top, 0px) + 2.5vh)';
const CARD_BOTTOM = 'calc(env(safe-area-inset-bottom, 0px) + 2.5vh)';
const ease = (t) => t * t * (3 - 2 * t);

/**
 * @param {object} o the options main.js's startRunner builds (see games/bowling/play.js), plus
 * @param {boolean} [o.wind] the breeze option (the authority's choice; a guest takes the host's). Absent: on in Backyard and Beach, off in Cosmic
 * @param {number} [o.look] the scene (tuning.js LOOKS: Backyard, Beach, Cosmic), 0..2: the place, the board's
 *   paint, the light and the ambience together. When it is in range it wins over the one saved on this
 *   device; a guest takes the host's. One for both iPads: the host decides.
 * @param {string} [o.place] the old way to say it, used only when `look` is missing: 'yard' 0, 'beach' 1, 'arcade' 2
 * @param {number} [o.style] the view (CONTRACT-scenes 7.1; tuning.js VIEWS): 0 Classic, 1 Far. In range it wins over
 *   the one saved on this device. A guest takes the host's, from the tuning in the host's `cfg`.
 */
export function createPlay(o) {
  const { canvas, ctx, onLeave } = o;
  const mode = o.mode === 'host' || o.mode === 'guest' ? o.mode : 'solo';
  const solo = mode === 'solo';
  const authority = mode !== 'guest';
  const bot = solo && o.bot ? o.bot : null;
  const pass = solo && !bot && !!o.pass;
  const players = !solo || bot || pass ? 2 : 1;
  const alone = players === 1;
  const BOT_SEAT = 1;
  let viewW = o.cw;
  let viewH = o.ch;
  let pixelRatio = o.dpr || 1;
  let saved = authority ? loadCornholeTuning() : null; // what the sliders show and store
  if (saved) {
    // The view: the shell's choice, else the one last used here, else Classic. It rides in the tuning.
    const kept = loadJson(VIEW_KEY);
    saved.view = Number.isInteger(o.style) && o.style >= 0 && o.style < VIEWS.length ? o.style : kept === 1 ? 1 : 0;
  }
  let lookI = startLook(o, authority ? loadJson(LOOK_KEY) : null); // the scene; a guest's is the host's
  const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  let disposed = false;
  let started = false; // the table's own start-up is over and the rest exists
  let blockedNow = false;
  let overAt = 0;
  let overShown = false;
  let newBest = false;
  let tuneTimer = 0;
  let warmTimer = 0;
  let hintTimer = 0;
  let clockMs = 0;
  let firstPaint = false;
  let hudDirty = true;
  let tempHint = ''; // a line that wins over the standing help until it times out
  let helpKey = '';
  const thrownOnce = [false, false]; // by seat: has thrown a bag this match (the first-throw help)
  let foulAt = -1e9;
  let holeAt = -1e9;
  let dropAt = -1e9;
  let throwSeat = 0; // the seat whose bag is (or was last) in the air
  let pickSlot = -1; // the rack slot of the bag under this device's finger
  let botPlan = null; // { stage: 'think'|'lift'|'hold', at, t, shot, slot, from }
  let slideOn = false;
  let countKey = -1; // the round's count panel as last drawn
  let runKey = -1; // the running count as last worked out
  const runRaw = [0, 0];
  let best = alone ? Math.max(0, Math.floor(Number(loadJson(BEST_KEY)) || 0)) : 0;

  const sfx = createCornholeSounds(o.audio || { output: null });
  const hud = createCornholeHud();
  hud.setLook(lookI);
  const spot = { x: 0, y: 0 };
  const spot2 = { x: 0, y: 0 };
  const tmpP = { u: 0, v: 0, d: 0 };

  // The shell's 2D canvas stays where it is, cleared; the yard is drawn in WebGL on our own canvas.
  try {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  } catch {
    /* a lost 2D context: nothing to clear */
  }
  const glCanvas = document.createElement('canvas');
  glCanvas.setAttribute('aria-label', 'Cornhole yard');
  glCanvas.style.cssText = 'position:fixed;left:0;top:0;display:block;touch-action:none;-webkit-user-select:none;user-select:none;';
  if (canvas.parentNode) canvas.parentNode.insertBefore(glCanvas, canvas.nextSibling);
  else document.body.prepend(glCanvas);

  const table = createCornholeTable({
    mode,
    cfg: solo ? soloWorld(viewH, viewW) : o.cfg,
    tuning: authority ? saved : o.tuning,
    view: { w: viewW, h: viewH },
    players,
    botSeat: bot ? BOT_SEAT : null,
    turns: !solo || pass,
    // an absent o.wind means the breeze is on outdoors (Backyard, Beach) and off indoors (Cosmic); the shell always
    // passes a boolean, so this only matters for a harness. A guest takes the host's choice from the cfg.
    wind: typeof o.wind === 'boolean' ? o.wind : authority && lookI !== COSMIC_LOOK,
    look: lookI,
    send: o.send,
    rtt: o.rtt,
    peerPresent: o.peerPresent,
    on: onEvent,
  });
  const { sim, match, lane } = table;
  const me = table.localSeat();

  // The scene (CONTRACT-scenes.md): the place, the paint, the light and the ambience, the same on both iPads.
  const view = createView({ canvas: glCanvas, tuning: table.tuning, look: lookI });
  sfx.setPlace(view.place);
  view.resize(viewW, viewH, Math.min(MAX_DPR, pixelRatio) * RENDER_SCALE);
  view.setScene(sim.geo, table.cam, table.zone);

  /** The seat a finger on this device throws for right now. */
  const fingerSeat = () => (solo ? match.turn : me);
  const isBotTurn = () => !!bot && match.turn === BOT_SEAT;
  /** This screen shows the throwing end (two iPads: the table faces this player). */
  const showsThrower = () => solo || table.facing === me;
  /** A phone: the picture is the screen's own tall shape (camera.js `tall`), and the scores go to a side column. */
  const tallScreen = () => solo && table.cam.tall >= 0.5;

  /** Pass and play: the second player sits at the top edge, so what is for the thrower is turned to them. */
  const throwerTurned = () => pass && table.facing === 1;

  // --- where things are on this screen ---------------------------------------------------------
  /** The world point (x, y, z) on this screen, CSS px, into `out`. */
  function toScreen(x, y, z, out) {
    project(table.cam, x, y, z, tmpP);
    return lane.laneToScreen(tmpP.u, tmpP.v, out);
  }
  /** Is the world point (x, y, z) drawn on this screen? Each iPad plays what happens on its own screen. */
  function here(x, y, z = 0) {
    if (solo) return true;
    toScreen(x, y, z, spot2);
    return spot2.x >= -40 && spot2.x <= viewW + 40 && spot2.y >= -40 && spot2.y <= viewH + 40;
  }
  const boardHere = () => here(sim.geo.holeX, sim.geo.holeY, sim.geo.holeZ);
  const lineHere = () => here(0, 0, 0);

  // --- the rack: the thrower's waiting bags --------------------------------------------------------
  // Each seat's four slots; a bag thrown from a slot leaves it empty until the round is cleared, so
  // the others do not shuffle along.
  const gone = [
    [false, false, false, false],
    [false, false, false, false],
  ];
  const resetRack = () => {
    for (let s = 0; s < 2; s++) for (let i = 0; i < 4; i++) gone[s][i] = false;
  };
  /** Keep a seat's slots in step with its bags left (a guest that adopted, a remote throw). */
  function reconcile(seat, left) {
    const g = gone[seat];
    let n = 0;
    for (let i = 0; i < 4; i++) if (!g[i]) n++;
    for (let i = 3; i >= 0 && n > left; i--) {
      if (!g[i]) {
        g[i] = true;
        n--;
      }
    }
    for (let i = 0; i < 4 && n < left; i++) {
      if (g[i]) {
        g[i] = false;
        n++;
      }
    }
  }
  /** The slot of the waiting bag nearest world x, or -1. */
  function nearestSlot(seat, x) {
    let bestI = -1;
    let bd = Infinity;
    for (let i = 0; i < 4; i++) {
      if (gone[seat][i]) continue;
      const d = Math.abs(slotX(i) - x);
      if (d < bd) {
        bd = d;
        bestI = i;
      }
    }
    return bestI;
  }
  const slotXs = [0, 0, 0, 0];
  const slotYs = [0, 0, 0, 0];
  const slotX = (i) => slotXs[i];
  const slotY = (i) => slotYs[i];
  const pileSpot = { x: 0.3, y: -0.1 }; // a phone: the other player's pile, at the right end of the line, above the row
  /** Where the four slots lie for this picture (again after a cfg change or a resize). */
  function layoutRack() {
    const cam = table.cam;
    const rackY = table.zone.rackY;
    const half = sim.geo.bagSide / 2;
    const v = project(cam, 0, rackY, 0, tmpP).v;
    const left = unproject(cam, 0, v, 0);
    const right = unproject(cam, cam.W, v, 0);
    const span = left.ok && right.ok ? right.x - left.x : 1;
    if (cam.tall > 0.3) {
      pileSpot.x = right.ok ? right.x - half - 0.03 : 0.3;
      pileSpot.y = rackY + 0.17;
    }
    if (cam.tall > 0.3 && span > 4 * half + 0.1) {
      // A phone: one row of four across the bottom, edge to edge under the thumb, staggered a
      // little in depth when the screen is too narrow for them to sit side by side.
      const dx = clamp((span - 2 * half - 0.03) / 3, 0.1, RACK_DX);
      const tightRow = dx < 2 * half;
      for (let i = 0; i < 4; i++) {
        slotXs[i] = (i - 1.5) * dx + RACK_JIT[i][0];
        slotYs[i] = rackY + RACK_JIT[i][0] * 1.5 + (tightRow ? (i % 2 ? 0.04 : -0.04) : 0);
      }
      return;
    }
    if (span < RACK_ROW_SPAN) {
      // the thrower's iPad of two: two rows of two, left of the middle, clear of the pile
      // (a tall one-device picture, a phone: the cluster sits in the middle, under the thumb)
      const c0 = cam.tall > 0.3 ? -RACK_DX / 2 : Math.max(left.x + 0.11, -0.2);
      for (let i = 0; i < 4; i++) {
        slotXs[i] = c0 + (i % 2) * RACK_DX + RACK_JIT[i][0];
        slotYs[i] = rackY + (i >> 1) * RACK_DX + RACK_JIT[i][0] * 1.5;
      }
      return;
    }
    // One row, the whole width: the corner count is hidden in play, so nothing is in its way.
    const xl = left.x + half + 0.015;
    const xr = RACK_X0 + 1.5 * RACK_DX;
    const dx = Math.max(0.1, Math.min(RACK_DX, (xr - xl) / 3));
    const x3 = Math.min(RACK_X0 + 1.5 * RACK_DX, xl + 3 * dx);
    const tight = dx < RACK_DX - 0.005;
    for (let i = 0; i < 4; i++) {
      slotXs[i] = x3 - (3 - i) * dx + RACK_JIT[i][0];
      slotYs[i] = rackY + RACK_JIT[i][0] * 1.5 + (tight ? (i % 2 ? 0.035 : -0.035) : 0);
    }
  }
  /** The seat whose bags wait in the rack now. */
  function rackSeat() {
    if (table.phase === 'choose') return Math.max(0, chooserSeat());
    if (table.phase === 'fly') return throwSeat;
    return match.turn;
  }

  /**
   * May a bag be taken on this screen now? This thrower's turn, the table facing them and not
   * turning. Never on the computer's turn.
   */
  function takeContext() {
    if (disposed || overShown || match.over || table.calibOn || isBotTurn()) return false;
    if (table.phase !== 'throw') return false;
    if (!table.canThrow(fingerSeat())) return false;
    if (table.turns && (table.facing !== match.turn || table.turnPending)) return false;
    return true;
  }
  const canTake = () => !blockedNow && takeContext();

  layoutRack();

  // --- the throw -----------------------------------------------------------------------------------
  const thrower = createThrow({
    cam: table.cam,
    geo: sim.geo,
    zone: table.zone,
    tuning: table.tuning,
    solo,
    onShot: (shot) => {
      const seat = fingerSeat();
      const slot = pickSlot;
      pickSlot = -1;
      setTempHint('');
      if (!table.throwBag(shot, seat)) return; // refused: the bag goes back to its slot
      if (slot >= 0) gone[seat][slot] = true;
    },
    onFoul: (x, y) => {
      const seat = fingerSeat();
      const slot = pickSlot;
      pickSlot = -1;
      if (!table.foul(seat)) return;
      if (slot >= 0) gone[seat][slot] = true;
      dropped.owner = seat;
      dropped.x = x;
      dropped.y = Math.max(0.02, y);
      dropAt = clockMs;
    },
    onLift: () => {
      // Let go too slowly (or not toward the board): the bag goes back to the rack.
      pickSlot = -1;
      if (sfx.pickup && canTake()) sfx.scuff(0.15);
      setTempHint(passName('Flick it: a quick push up toward the board, and let go.'), 3000);
    },
    onCancel: () => {
      pickSlot = -1;
    },
  });

  /** Pass and play: the help says whose turn it is. */
  function passName(text) {
    return pass ? `Player ${match.turn + 1}: ${text.charAt(0).toLowerCase()}${text.slice(1)}` : text;
  }

  const pointer = {
    // One gesture: a finger anywhere behind the foul line takes the nearest waiting bag, the bag
    // follows the finger, and a flick throws it.
    down: (u, v, t) => {
      if (!canTake()) return false;
      const g = sim.geo;
      const p = unproject(table.cam, u, v, 0);
      if (!p.ok || p.y > 0.02) return false; // over the line: the yard, not the hand
      const seat = fingerSeat();
      const slot = nearestSlot(seat, p.x);
      if (slot < 0) return false;
      thrower.enabled = true; // the turn may have come during this frame, after the frame set it
      if (!thrower.down(u, v, t)) return false;
      pickSlot = slot;
      if (here(g.holeX, -0.3, 0)) sfx.pickup();
      return true;
    },
    move: (u, v, t) => thrower.move(u, v, t),
    up: (t) => thrower.up(t),
    cancel: () => thrower.cancel(),
    get held() {
      return thrower.held;
    },
  };
  const unbind = bindFlickPointer(glCanvas, lane, pointer);

  // --- names and words -----------------------------------------------------------------------------
  function names() {
    if (alone) return ['You'];
    if (bot) return ['You', 'Computer'];
    if (pass) return ['Player 1', 'Player 2'];
    return me === 0 ? ['You', 'Them'] : ['Them', 'You'];
  }
  const shortNames = () => (pass ? ['P1', 'P2'] : bot ? ['You', 'Comp.'] : names());
  /** "You score 3", "They score 3", "The computer scores 3", "Player 2 scores 3". */
  function scoresWord(seat, n) {
    const pts = `${n} ${n === 1 ? 'point' : 'points'}`;
    if (bot) return seat === 0 ? `You score ${pts}` : `The computer scores ${pts}`;
    if (pass) return `Player ${seat + 1} scores ${pts}`;
    return seat === me ? `You score ${pts}` : `They score ${pts}`;
  }
  function turnWord(seat) {
    if (alone) return '';
    if (bot) return seat === 0 ? 'Your throw' : 'The computer’s throw';
    if (pass) return `Player ${seat + 1}’s throw`;
    return seat === me ? 'Your throw' : 'Their throw';
  }

  // --- where the pop-ups go on this screen ------------------------------------------------------------
  const spotsA = [
    { x: 0, y: 0, turned: false },
    { x: 0, y: 0, turned: false },
  ];
  const spotsOne = [spotsA[0]];
  /**
   * One spot per reader: two iPads and one-reader games one, upright; pass and play two (the
   * thrower's end upright for seat 0, the far end turned). `kind`: 'call' | 'banner' | 'count'.
   */
  function spotsFor(kind) {
    const w = viewW;
    const h = viewH;
    const a = spotsA[0];
    const b = spotsA[1];
    a.x = w / 2;
    b.x = w / 2;
    a.turned = false;
    b.turned = true;
    if (!solo) {
      // Two iPads: the thrower's iPad has grass above the foul line; the far iPad has the board.
      const near = showsThrower();
      if (kind === 'count') a.y = h * (near ? 0.45 : 0.8);
      else if (kind === 'banner') a.y = h * (near ? 0.56 : 0.86);
      else a.y = h * (near ? 0.3 : 0.5);
      return spotsOne;
    }
    // One iPad: the board in the upper half (for whoever the table faces), the line low down.
    const top = (f) => (throwerTurned() ? h * (1 - f) : h * f);
    if (tallScreen()) {
      // A phone: the board fills the upper half of a tall picture and the grass in front of it
      // is the open ground, so the count sits there and the calls ride the board's front edge.
      // (Pass and play: the far reader's copy is the same spot turned round.)
      if (pass) {
        a.y = kind === 'count' ? h * 0.72 : kind === 'banner' ? h * 0.66 : h * 0.56;
        b.y = h - a.y;
        // the table turned for Player 2: the board is low, so Player 1's far-end count goes
        // behind it, clear of the hole
        if (throwerTurned() && kind === 'count') a.y = h * 0.84;
        return spotsA;
      }
      a.y = kind === 'count' ? h * 0.72 : kind === 'banner' ? h * 0.62 : h * 0.5;
      return spotsOne;
    }
    if (pass) {
      // seat 0 reads from the bottom edge, seat 1 from the top
      if (kind === 'count') {
        a.y = h * 0.66;
        b.y = h * 0.2;
      } else if (kind === 'banner') {
        a.y = h * 0.7;
        b.y = h * 0.3;
      } else {
        a.y = h * 0.58;
        b.y = h * 0.42;
      }
      // the far reader's copy sits over the far end, whichever way the table faces
      if (throwerTurned() && kind === 'count') {
        a.y = h * 0.8;
        b.y = h * 0.34;
      }
      return spotsA;
    }
    if (kind === 'count') a.y = top(0.64);
    else if (kind === 'banner') a.y = top(0.68);
    else a.y = top(0.34);
    return spotsOne;
  }

  // --- help ------------------------------------------------------------------------------------------
  const hintSpot = { x: 0, y: 0, turned: false };
  function placeHint() {
    if (!showsThrower()) return null;
    // on the grass just past the foul line, where nothing waits and the hand is not
    toScreen(0, tallScreen() ? 0.34 : 0.22, 0, hintSpot);
    hintSpot.turned = throwerTurned();
    if (!solo) hintSpot.y = clamp(hintSpot.y, 60, viewH - 60);
    return hintSpot;
  }
  function setTempHint(text, ms = HINT_MS) {
    clearTimeout(hintTimer);
    tempHint = text || '';
    if (tempHint) hintTimer = setTimeout(() => setTempHint(''), ms);
    helpKey = '#'; // shown on the next frame
  }
  /** Which standing line of help is due on this screen, or ''. */
  function helpDue() {
    if (overShown || table.phase === 'choose' || table.phase === 'over') return '';
    if (!showsThrower()) return '';
    if (isBotTurn()) return table.phase === 'throw' ? 'bot' : '';
    if (!takeContext() || thrower.held) return '';
    if (!thrownOnce[fingerSeat()]) return `first${fingerSeat()}`;
    return '';
  }
  function helpText(key) {
    if (key === 'bot') return 'The computer is throwing.';
    if (key.startsWith('first')) {
      return passName('Touch a bag, carry it up and flick it toward the board. Curl your finger as you let go to spin it flat.');
    }
    return '';
  }
  function updateHelp() {
    const due = tempHint ? `t:${tempHint}` : helpDue();
    if (due === helpKey) return;
    helpKey = due;
    const text = tempHint || helpText(due);
    hud.hint(text, text ? placeHint() : null);
  }

  // --- the scoreboard --------------------------------------------------------------------------------
  const boardA = { name: '', score: '', on: false, style: 0, pips: 4 };
  const boardB = { name: '', score: '', on: false, style: 1, pips: 4 };
  const windInfo = { dir: 1, word: '' };
  const boardData = { a: boardA, b: boardB, midTop: '', midVal: '', midSub: '', wind: null, width: 380, turned: false };

  /** Which way the breeze blows across this screen for the scoreboard's reader: -1 left, 1 right. */
  function windDir(w) {
    const L = lane.cfg;
    lane.laneToScreen(L.W / 2, lane.L / 2, spot);
    lane.laneToScreen(L.W / 2 + 10, lane.L / 2, spot2);
    let d = spot2.x - spot.x >= 0 ? 1 : -1;
    if (throwerTurned()) d = -d;
    return w >= 0 ? d : -d;
  }

  /** The running count of the round on the board now (what it would score). Only when nothing moves. */
  function runningCount() {
    if (sim.moving) return;
    const key = sim.tick + sim.bags.length * 1e7 + match.fouls.length * 1e8 + match.round * 1e9 + table.epoch * 1e11;
    if (key === runKey) return;
    runKey = key;
    const r = scoreRound(sim.results().concat(match.fouls), players).raw;
    runRaw[0] = r[0];
    runRaw[1] = r[1];
    hudDirty = true;
  }

  /**
   * How far to push the scoreboard in from its edge so it clears a ticket stack in a top corner (or
   * a bottom one, when it is turned): pass and play puts Player 2's stack top-left.
   */
  function boardInset(width, turned) {
    if (typeof document === 'undefined') return 0;
    const lo = (viewW - width) / 2;
    const hi = (viewW + width) / 2;
    let inset = 0;
    for (const hit of document.querySelectorAll('.rr-stack .rr-stack-tag')) {
      const r = hit.getBoundingClientRect();
      if (!r.width || r.right < lo || r.left > hi) continue;
      if (!turned && r.top < viewH / 2) inset = Math.max(inset, r.bottom - 4);
      if (turned && r.bottom > viewH / 2) inset = Math.max(inset, viewH - r.top - 4);
    }
    return Math.min(140, Math.round(inset));
  }

  /**
   * The scoreboard column at a side edge, pushed in from its end to clear a ticket tag in that corner
   * (as `boardInset`). `corner`: 'top' (the column hangs from the top), 'turned' (the far reader's: at
   * the right, at the bottom) or 'bottom' (two iPads: the bottom left, where this player sits).
   */
  function sideInset(corner) {
    if (typeof document === 'undefined') return 0;
    const right = corner === 'turned';
    const low = corner !== 'top';
    const lo = right ? viewW - 76 : 0;
    const hi = right ? viewW : 76;
    let inset = 0;
    for (const hit of document.querySelectorAll('.rr-stack .rr-stack-tag')) {
      const r = hit.getBoundingClientRect();
      if (!r.width || r.right < lo || r.left > hi) continue;
      if (!low && r.top < viewH / 2) inset = Math.max(inset, r.bottom - 4);
      if (low && r.bottom > viewH / 2) inset = Math.max(inset, viewH - r.top - 4);
    }
    return Math.min(260, Math.round(inset));
  }

  function updateBoard() {
    if (!hudDirty) return;
    hudDirty = false;
    if (table.phase === 'choose' && !overShown) {
      hud.setBoard(null);
    } else {
      const nm = shortNames();
      const live = table.phase === 'throw' || table.phase === 'fly' || table.phase === 'spin';
      const on = match.over ? -1 : live ? (table.phase === 'fly' ? throwSeat : match.turn) : -1;
      boardA.name = alone ? 'Score' : nm[0];
      boardA.score = String(match.scores[0]);
      boardA.on = on === 0;
      boardA.style = match.styles[0];
      boardA.pips = match.left[0];
      if (alone) {
        boardB.name = 'Best';
        boardB.score = best > 0 ? String(best) : '–';
        boardB.on = false;
        boardB.style = null;
        boardB.pips = null;
      } else {
        boardB.name = nm[1];
        boardB.score = String(match.scores[1]);
        boardB.on = on === 1;
        boardB.style = match.styles[1];
        boardB.pips = match.left[1];
      }
      boardData.midTop = alone ? `Round ${Math.min(match.round, SOLO_ROUNDS)} of ${SOLO_ROUNDS}` : `Round ${match.round}`;
      boardData.midTopSide = alone ? `Rd ${Math.min(match.round, SOLO_ROUNDS)} of ${SOLO_ROUNDS}` : `Round ${match.round}`;
      boardData.midVal = alone ? `+${runRaw[0]}` : `${runRaw[0]} – ${runRaw[1]}`;
      boardData.midSub = 'this round';
      if (match.windOn && match.wind) {
        const k = Math.abs(match.wind) / Math.max(0.01, table.tuning.windMax || 0.9);
        windInfo.dir = windDir(match.wind);
        windInfo.word = k < 0.55 ? 'light' : k < 0.8 ? 'steady' : 'strong';
        boardData.wind = windInfo;
      } else {
        boardData.wind = null;
      }
      boardData.width = clamp(viewW - 2 * 214, 260, 400);
      boardData.turned = throwerTurned();
      // Two iPads: the seam is at the top of both screens, so the scoreboard goes to the bottom
      // left, the player's own edge, as the slim column (it keeps the playing area clearest: the
      // rack and the carried bag are in the middle of the near iPad, the ticket count is at the
      // bottom right). One device: as it was.
      boardData.bottom = !solo;
      boardData.side = tallScreen() || !solo;
      boardData.inset = boardData.side ? sideInset(boardData.bottom ? 'bottom' : boardData.turned ? 'turned' : 'top') : boardInset(boardData.width, boardData.turned);
      hud.setBoard(boardData);
    }
    updateChooser();
    if (table.calibOn) {
      const L = lane.cfg;
      lane.roomToScreen(L.W / 2, lane.L / 2, spot);
      hud.seamTarget(spot.x, spot.y, L.W * 0.32 * lane.scale);
    } else {
      hud.seamTarget(null);
    }
  }

  // --- the bag chooser -------------------------------------------------------------------------------
  /** The seat choosing bags on this device now, or -1 (two iPads: this player, once ready, waits). */
  function chooserSeat() {
    if (!solo) return me;
    if (!table.ready[0]) return 0;
    if (!table.ready[1]) return 1;
    return -1;
  }
  const firstFree = (avoid, avoid2 = -1) => {
    for (let i = 0; i < BAG_STYLES.length; i++) if (i !== avoid && i !== avoid2) return i;
    return 0;
  };
  const chooserData = { title: '', note: '', sel: 0, taken: null, done: false, turned: false, onPick: null, onReady: null };
  function pickStyle(i) {
    const seat = chooserSeat();
    if (seat < 0 || table.phase !== 'choose') return;
    // Pass and play: the second player has not chosen yet, so their default steps aside.
    if (pass && seat === 0 && match.styles[1] === i) table.setStyle(firstFree(i, match.styles[0]), 1);
    if (table.setStyle(i, seat)) sfx.pickup();
    hudDirty = true;
  }
  function sayReady() {
    const seat = chooserSeat();
    if (seat < 0) return;
    table.setReady(seat);
    hudDirty = true;
  }
  chooserData.onPick = pickStyle;
  chooserData.onReady = sayReady;
  function updateChooser() {
    if (table.phase !== 'choose' || overShown) {
      hud.choose(null);
      return;
    }
    const seat = chooserSeat();
    if (seat < 0) {
      hud.choose(null);
      return;
    }
    const d = chooserData;
    d.sel = match.styles[seat];
    d.turned = pass && seat === 1;
    if (!solo) {
      d.title = 'Pick your bags';
      d.done = !!table.ready[me];
      d.taken = match.styles[1 - me];
      d.note = d.done ? 'Waiting for the other player…' : 'The two players’ bags cannot match.';
    } else if (bot) {
      d.title = 'Pick your bags';
      d.done = false;
      d.taken = null;
      d.note = 'The computer takes another set.';
    } else if (pass) {
      d.title = `Player ${seat + 1}, pick your bags`;
      d.done = false;
      d.taken = seat === 1 ? match.styles[0] : null;
      d.note = seat === 0 ? 'Then pass the iPad to Player 2.' : 'Not the same as Player 1’s.';
    } else {
      d.title = 'Pick your bags';
      d.done = false;
      d.taken = null;
      d.note = 'Eight rounds of four bags. Every point counts.';
    }
    hud.choose(d);
  }

  // --- the round's count --------------------------------------------------------------------------
  function updateCount() {
    const show = !!table.last && !overShown && (table.phase === 'count' || (table.phase === 'over' && match.over));
    const key = show ? table.last.round + table.epoch * 1000 + (throwerTurned() ? 0.5 : 0) + viewW * 1e7 + viewH * 1e11 : -1;
    if (key === countKey) return;
    countKey = key;
    if (!show) {
      hud.count(null);
      return;
    }
    const s = table.last;
    const nm = names();
    const rows = [];
    for (let seat = 0; seat < players; seat++) {
      const h = s.holes[seat];
      const b = s.boards[seat];
      rows.push({ name: nm[seat], style: match.styles[seat], sum: `${h} in, ${b} on`, raw: String(s.raw[seat]) });
    }
    let verdict;
    if (alone) verdict = `${s.net} ${s.net === 1 ? 'point' : 'points'}`;
    else if (s.wash) verdict = 'Wash: nobody scores';
    else verdict = scoresWord(s.scorer, s.net);
    const title = alone ? `Round ${s.round} of ${SOLO_ROUNDS}` : `Round ${s.round}`;
    hud.count({ title, rows, verdict }, spotsFor('count'));
  }

  // --- the result card ------------------------------------------------------------------------------
  const over = document.createElement('div');
  over.className = 'overlay hidden';
  over.setAttribute('role', 'dialog');
  over.setAttribute('aria-modal', 'true');
  over.setAttribute('aria-label', 'Game over');
  const card = document.createElement('div');
  card.className = 'card';
  const overTitle = document.createElement('h2');
  overTitle.className = 'card-title';
  const overScore = document.createElement('p');
  overScore.className = 'card-text';
  overScore.style.cssText = 'font-size:34px;font-variant-numeric:tabular-nums lining-nums;margin:0;';
  const overNote = document.createElement('p');
  overNote.className = 'note';
  const overStats = document.createElement('div');
  overStats.style.cssText = 'display:flex;flex-direction:column;gap:4px;width:100%;font-size:15px;line-height:1.3;color:#d9d2bf;';
  const btnAgain = document.createElement('button');
  btnAgain.type = 'button';
  btnAgain.className = 'btn primary';
  btnAgain.textContent = 'Play again';
  btnAgain.addEventListener('click', () => restart());
  const btnLeave = document.createElement('button');
  btnLeave.type = 'button';
  btnLeave.className = 'btn';
  btnLeave.textContent = 'Change game'; // main.js keeps the link to the other iPad and shows the games
  btnLeave.addEventListener('click', () => onLeave && onLeave());
  // The tickets, as bowling's card prints them (CONTRACT 32.8, 36.3): a strip per seat that prints
  // on this iPad, hanging from the card's bottom edge.
  const overTickets = document.createElement('div');
  overTickets.style.cssText = 'display:flex;gap:12px;width:100%;';
  const printing = []; // { seat, strip, hole, paper }
  const HOLE_W = (typeof window !== 'undefined' && window.innerWidth < 500) ? 54 : 68; // a phone's smaller paper hangs further before the floor (CONTRACT 40);
  const tixLayer = document.createElement('div');
  tixLayer.style.cssText = 'position:fixed;inset:0;z-index:22;pointer-events:none;';
  let cardTurned = false;
  let overWatch = null;
  if (o.tickets) {
    const seats = [];
    for (let seat = 0; seat < players; seat++) {
      const who = o.tickets.whoOf(seat, solo ? 0 : me);
      if (who) seats.push({ seat, who });
    }
    seats.forEach(({ seat, who }, i) => {
      const strip = o.tickets.strip(who, { paper: 'blue', kind: 'paper' }); // cornhole's ticket stock
      const entry = { seat, strip, hole: null, paper: typeof strip.layout === 'function' };
      printing.push(entry);
      const col = document.createElement('div');
      col.style.cssText = 'flex:1 1 0;min-width:0;text-align:center;';
      if (seats.length > 1) {
        const head = document.createElement('div');
        head.textContent = pass ? `Player ${seat + 1}` : who === 'bot' ? 'Computer' : 'You';
        head.style.cssText = 'font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:var(--dim);';
        col.append(head);
      }
      strip.label.style.cssText += ';margin:2px 0 0;';
      strip.receipt.style.cssText += ';margin:2px 0 0;font-size:12px;color:#cfc3a6;';
      col.append(strip.label, strip.receipt);
      overTickets.append(col);
      const hole = document.createElement('div');
      hole.style.cssText =
        `position:absolute;left:${seats.length === 1 ? 50 : i === 0 ? 30 : 70}%;bottom:-8px;width:${HOLE_W}px;height:14px;margin-left:${-HOLE_W / 2}px;` +
        'box-sizing:border-box;padding:3px;border-radius:5px;pointer-events:none;' +
        'background:linear-gradient(180deg,#e2dccb,#8f8873 48%,#4b4639);' +
        'box-shadow:0 2px 4px rgba(0,0,0,0.6),inset 0 1px 0 rgba(255,255,255,0.55),inset 0 -1px 0 rgba(0,0,0,0.5);';
      const dark = document.createElement('div');
      dark.style.cssText = 'width:100%;height:100%;border-radius:2px;background:#050403;box-shadow:inset 0 2px 3px #000;';
      hole.append(dark);
      entry.hole = hole;
      if (entry.paper) tixLayer.append(strip.el);
      else {
        const mount = document.createElement('div');
        mount.style.cssText = 'position:absolute;left:50%;top:50%;width:0;height:0;';
        mount.append(strip.el);
        hole.append(mount);
      }
      card.append(hole);
    });
  }
  card.append(overTitle, overScore, overNote, overStats, overTickets, btnAgain, btnLeave);
  // no new game while another player's tickets are still on a strip (CONTRACT 39.3)
  const tixWait = waitForTickets(o.tickets, [btnAgain, btnLeave], { before: btnAgain, pass });
  card.style.position = 'relative';
  card.style.overflow = 'visible';
  card.style.maxHeight = 'none';
  if (typeof window !== 'undefined' && window.innerWidth < 500) {
    // a phone: a snugger card, so its slot sits higher and the strip hangs further
    card.style.gap = '8px';
    card.style.padding = '16px 14px';
  }
  if (printing.length) {
    over.style.alignItems = 'flex-start';
    over.style.paddingTop = CARD_TOP;
  }
  over.append(card);
  document.body.append(over, tixLayer);

  /** Place each paper strip at its slot, from the slot's real position on screen (CONTRACT 36.3). */
  function layoutTickets() {
    if (!overShown) return;
    const vw = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1);
    const vh = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1);
    const dpr = window.devicePixelRatio || 1;
    for (const p of printing) {
      if (!p.paper || !p.hole) continue;
      const r = p.hole.getBoundingClientRect();
      if (!r.width) continue;
      const sx = r.left + r.width / 2;
      const sy = r.top + r.height / 2;
      const x0 = Math.max(0, sx - 190);
      const x1 = Math.min(vw, sx + 190);
      const box = cardTurned
        ? { x: x0, y: 0, w: x1 - x0, h: Math.min(vh, sy + 8) }
        : { x: x0, y: Math.max(0, sy - 8), w: x1 - x0, h: vh - Math.max(0, sy - 8) };
      p.strip.layout({ vw, vh, dpr, slot: { x: sx, y: sy, w: r.width - 6 }, floorPx: cardTurned ? 0 : vh, floor: 'edge', box, flipped: cardTurned, faceShadow: 0.5 });
    }
  }
  if (printing.some((p) => p.paper) && typeof ResizeObserver === 'function') {
    overWatch = new ResizeObserver(() => layoutTickets());
    overWatch.observe(over);
    overWatch.observe(card);
  }

  /** A seat's match as one line: "9 in the hole, 12 on the board, 1 airmail". */
  function statLine(seat) {
    const st = match.stats(seat);
    let boards = 0;
    for (const h of match.history) boards += h.boards[seat] || 0;
    const parts = [`${st.holes} in the hole`, `${boards} on the board`];
    if (st.airmails) parts.push(`${st.airmails} ${st.airmails === 1 ? 'airmail' : 'airmails'}`);
    if (st.fourBaggers) parts.push(`${st.fourBaggers} ${st.fourBaggers === 1 ? 'four-bagger' : 'four-baggers'}`);
    return parts.join(', ');
  }

  function verdictFor(total) {
    if (total >= 60) return 'A backyard legend.';
    if (total >= 40) return 'A very good game.';
    if (total >= 24) return 'A solid game.';
    return 'Every round thrown.';
  }

  function showOver() {
    overShown = true;
    hudDirty = true;
    hud.count(null);
    countKey = -1;
    hud.hint('', null);
    const turnedCard = throwerTurned();
    card.style.transform = turnedCard ? 'rotate(180deg)' : '';
    cardTurned = turnedCard;
    if (printing.length) {
      over.style.alignItems = turnedCard ? 'flex-end' : 'flex-start';
      over.style.paddingTop = turnedCard ? '' : CARD_TOP;
      over.style.paddingBottom = turnedCard ? CARD_BOTTOM : '';
    }
    const nm = names();
    const s = match.scores;
    if (alone) {
      newBest = s[0] > best;
      if (newBest) {
        best = s[0];
        saveJson(BEST_KEY, best);
      }
      overTitle.textContent = 'Game over';
      overScore.textContent = String(s[0]);
      overNote.textContent = newBest ? `A new high score on this iPad for ${SOLO_ROUNDS} rounds.` : `${verdictFor(s[0])} Best on this iPad: ${best}.`;
      sfx.call('win');
    } else {
      const w = match.winner;
      if (w == null) overTitle.textContent = 'Game over';
      else if (pass) overTitle.textContent = `Player ${w + 1} wins`;
      else if (bot) overTitle.textContent = w === 0 ? 'You win' : 'The computer wins';
      else overTitle.textContent = w === me ? 'You win' : 'You lose';
      const mine = solo ? 0 : me;
      overScore.textContent = `${s[mine]} – ${s[1 - mine]}`;
      overNote.textContent = `${match.history.length} ${match.history.length === 1 ? 'round' : 'rounds'}`;
      if (w == null || pass || w === mine) sfx.call('win');
      else sfx.call('lose');
    }
    overStats.textContent = '';
    for (let seat = 0; seat < players; seat++) {
      const line = document.createElement('div');
      line.textContent = alone ? statLine(seat) : `${nm[seat]}: ${statLine(seat)}`;
      overStats.append(line);
    }
    over.classList.remove('hidden');
    layoutTickets();
    for (const { seat, strip } of printing) {
      const st = match.stats(seat);
      const won = alone || match.winner == null ? null : match.winner === seat;
      const result = payout('cornhole', { points: st.points, holes: st.holes, airmails: st.airmails, fourBaggers: st.fourBaggers, won });
      strip.print(result.total, { lines: result.lines });
    }
  }

  function hideOver() {
    overAt = 0;
    overShown = false;
    newBest = false;
    for (const { strip } of printing) strip.clear();
    over.classList.add('hidden');
    hudDirty = true;
  }

  /** A new match on this table. On two iPads either player may ask; the host starts it. */
  function restart() {
    if (thrower.held) thrower.cancel();
    botPlan = null;
    if (o.mode === 'guest' && o.peerPresent && !o.peerPresent() && o.onNotice) o.onNotice('Waiting for the other iPad…');
    table.again();
  }

  // --- the view (Classic, Far: CONTRACT-scenes section 7) ---------------------------------------------
  let shownView = table.yardView;
  let askedView = -1; // a guest's ask, so the change it brings is not said as the other iPad's
  /** The line the player reads when the view changes. */
  function viewLine(v, choosing) {
    return `${VIEW_LABEL}: ${VIEWS[v]}.${choosing ? '' : ' A new game starts.'}`;
  }
  /**
   * The authority takes a view: the board moves, so a game under way starts again on both tables (as
   * Bowling's lane does); while the bags are being picked nothing has started, so it only changes.
   * Returns the line to show.
   */
  function changeView(v) {
    const choosing = table.phase === 'choose';
    if (v === table.yardView) return `${VIEW_LABEL}: ${VIEWS[v]}.`;
    if (thrower.held) thrower.cancel();
    botPlan = null;
    if (!table.setYardView(v)) return '';
    saveJson(VIEW_KEY, v);
    if (saved) saved = { ...saved, view: v };
    return viewLine(v, choosing);
  }

  // --- the computer -------------------------------------------------------------------------------
  /** Fill the computer's cache for this tuning and breeze. About a second the first time: never mid-throw. */
  function warmNow() {
    if (!bot || disposed) return;
    // The search takes the main thread for a moment: never while a bag is in the air.
    if (sim.moving) {
      scheduleWarm(300);
      return;
    }
    try {
      warmBot({ geo: sim.geo, tuning: table.tuning, zone: table.zone, wind: match.wind });
    } catch (err) {
      console.error(err);
    }
  }
  function scheduleWarm(ms) {
    if (!bot) return;
    clearTimeout(warmTimer);
    warmTimer = setTimeout(warmNow, ms);
  }

  function planBotThrow() {
    try {
      const t = chooseThrow({ geo: sim.geo, tuning: table.tuning, zone: table.zone, level: bot, random: Math.random, wind: match.wind });
      if (t && [t.x, t.y, t.range, t.aim].every((n) => Number.isFinite(n))) return t;
    } catch (err) {
      console.error(err);
    }
    return { x: 0, y: -0.2, range: 1.4, aim: 0, spin: 0.6, roll: 0.5 };
  }

  /** The computer's turn, like a person's: it waits, lifts a bag off the rack, holds it a beat, throws. */
  function botTick(now, blocked) {
    if (!bot) return;
    if (match.turn !== BOT_SEAT || !table.canThrow(BOT_SEAT) || blocked) {
      botPlan = null;
      return;
    }
    if (!botPlan) {
      // A new breeze may need its search: done now, while the computer "thinks", never mid-throw.
      warmNow();
      const t0 = performance.now();
      botPlan = { stage: 'think', at: t0 + BOT_THINK_MIN_MS + Math.random() * (BOT_THINK_MAX_MS - BOT_THINK_MIN_MS), t: null, slot: -1 };
      return;
    }
    if (botPlan.stage === 'think') {
      if (now < botPlan.at) return;
      botPlan.t = planBotThrow();
      botPlan.slot = nearestSlot(BOT_SEAT, botPlan.t.x);
      botPlan.stage = 'lift';
      botPlan.at = now;
      if (here(0, table.zone.rackY, 0)) sfx.pickup();
      return;
    }
    const el = now - botPlan.at;
    if (el < BOT_LIFT_MS + BOT_HOLD_MS) return; // the bag is drawn in the hand (draw())
    const t = botPlan.t;
    const slot = botPlan.slot;
    botPlan = null;
    const shot = launch(t, sim.geo, table.tuning);
    if (table.throwBag(shot, BOT_SEAT) && slot >= 0) gone[BOT_SEAT][slot] = true;
  }

  // --- what the table reports (CONTRACT-cornhole section 8) ---------------------------------------
  function onEvent(type, data) {
    if (type === 'look') {
      // The table took a scene (the host's choice, or the host's word to a guest): show it. Nothing
      // restarts or moves; the view swaps the place's scenery, light and paint.
      if (disposed || data.look === lookI) return;
      lookI = data.look;
      view.setLook(lookI);
      hud.setLook(lookI);
      sfx.setPlace(view.place);
      if (authority) saveJson(LOOK_KEY, lookI);
      hudDirty = true;
      return;
    }
    if (!started) return; // the table's own start-up, before the rest exists
    switch (type) {
      case 'view':
        // The guest asked for a view: applied as this host's own choice, and said here too.
        if (authority && data.view !== table.yardView) {
          const line = changeView(data.view);
          if (line && o.onNotice) o.onNotice(`The other iPad changed the view. ${line}`);
        } else if (authority) {
          table.sync(); // already so: the host's cfg puts the asking guest right
        }
        break;
      case 'cfg':
        if (table.yardView !== shownView) {
          // The view changed (here, or on the host): the board moved, and the game started again.
          shownView = table.yardView;
          if (saved) saved = { ...saved, view: shownView };
          if (!authority && o.onNotice) {
            const line = viewLine(shownView, table.phase === 'choose');
            o.onNotice(askedView === shownView ? line : `The other iPad changed the view. ${line}`);
          }
          askedView = -1;
        }
        view.setScene(sim.geo, table.cam, table.zone);
        thrower.setCamera(table.cam, sim.geo, table.zone, table.tuning);
        layoutRack();
        if (thrower.held) thrower.cancel();
        hudDirty = true;
        helpKey = '#';
        countKey = -1;
        if (bot) scheduleWarm(400);
        break;
      case 'cancelInput':
        if (thrower.held) thrower.cancel();
        botPlan = null;
        break;
      case 'notice':
        if (o.onNotice) o.onNotice(data.text);
        break;
      case 'calib':
      case 'style':
      case 'ready':
      case 'adopt':
        hudDirty = true;
        runKey = -1;
        break;
      case 'restart':
        hideOver();
        helpKey = '#';
        thrownOnce[0] = thrownOnce[1] = false;
        resetRack();
        botPlan = null;
        foulAt = holeAt = dropAt = -1e9;
        runKey = -1;
        countKey = -1;
        setTempHint('');
        break;
      case 'throw': {
        throwSeat = data.seat;
        thrownOnce[data.seat] = true;
        if (!data.local) reconcile(data.seat, match.left[data.seat]);
        const s = data.shot;
        const v = Math.sqrt(s.vx * s.vx + s.vy * s.vy + s.vz * s.vz);
        if (here(s.x, s.y, sim.geo.handZ)) sfx.whoosh(clamp(v / THROW_FULL, 0.1, 1));
        hudDirty = true;
        break;
      }
      case 'foul':
        throwSeat = data.seat;
        thrownOnce[data.seat] = true;
        foulAt = clockMs;
        if (!data.local) {
          reconcile(data.seat, match.left[data.seat]);
          dropped.owner = data.seat;
          dropped.x = 0;
          dropped.y = 0.03;
          dropAt = clockMs;
        }
        if (lineHere()) sfx.foul();
        hud.call('Foul!', spotsFor('call'), 'foul');
        if (showsThrower() && (data.local || pass || bot)) setTempHint(passName('Foul: let go before the line. That bag scores nothing.'), 3500);
        hudDirty = true;
        break;
      case 'land': {
        const k = clamp(data.speed / LAND_FULL, 0, 1);
        if (!here(data.x, data.y, data.z)) break;
        if (data.on === 'grass') sfx.grass(k);
        else if (data.on === 'bag') sfx.scuff(k);
        else sfx.thud(k);
        break;
      }
      case 'scuff':
        if (boardHere()) sfx.scuff(clamp(data.speed / SCUFF_FULL, 0, 1));
        break;
      case 'hole':
        holeAt = clockMs;
        if (boardHere()) {
          sfx.hole(!!data.airmail);
          sfx.call(data.airmail ? 'airmail' : 'cornhole');
        }
        hud.call(data.airmail ? 'Airmail!' : 'Cornhole!', spotsFor('call'));
        break;
      case 'rest':
        runKey = -1;
        break;
      case 'round': {
        const s = data.summary;
        // The host's iPad (or the only one) sounds the round's call, so two iPads are never a beat apart.
        const sting = authority;
        if (s.fourBagger && (s.fourBagger[0] || s.fourBagger[1])) {
          hud.call('Four-bagger!', spotsFor('call'));
          if (sting) sfx.call('fourbagger');
        } else if (s.wash && !alone) {
          hud.call('Wash', spotsFor('call'), 'wash');
          if (sting) sfx.call('wash');
        }
        hudDirty = true;
        countKey = -1;
        break;
      }
      case 'cleared':
        // The new round's breeze is known now: search for it while the yard is empty.
        if (bot) scheduleWarm(60);
        resetRack();
        runKey = -1;
        hudDirty = true;
        break;
      case 'turn':
        hudDirty = true;
        helpKey = '#';
        if (!overShown && !match.over) {
          const word = turnWord(data.seat);
          if (word) hud.banner(word, bannerSpots(), BANNER_MS);
          else if (alone && match.left[0] === 4) hud.banner(`Round ${match.round} of ${SOLO_ROUNDS}`, bannerSpots(), BANNER_MS);
        }
        break;
      case 'spin':
        if (o.audio && o.audio.spin) o.audio.spin(data.durMs, data.delayMs);
        if (thrower.held) thrower.cancel();
        hud.hint('', null);
        helpKey = '#';
        hudDirty = true;
        break;
      case 'over':
        hudDirty = true;
        break;
      default:
      // off: nothing to do here (the count says it)
    }
  }
  /** The turn banner faces the thrower (pass and play: whichever end that is). */
  function bannerSpots() {
    const sp = spotsFor('banner');
    if (pass) {
      // only the thrower's copy
      const s = throwerTurned() ? sp[1] : sp[0];
      spotsA[0].x = s.x;
      spotsA[0].y = s.y;
      spotsA[0].turned = s.turned;
      return spotsOne;
    }
    return sp;
  }

  // --- the picture's model (CONTRACT-cornhole 9.2), filled in place every frame --------------------
  const rackPool = [0, 1, 2, 3].map(() => ({ owner: 0, x: 0, y: 0, yaw: 0, lift: 0 }));
  const held = { owner: 0, x: 0, y: 0, z: 0, yaw: HELD_YAW, tilt: 0.1 };
  const dropped = { owner: 0, x: 0, y: 0, t01: 0 };
  const model = {
    lane,
    bags: sim.bags,
    styles: match.styles,
    rack: [],
    rackOther: 0,
    rackOtherOwner: null,
    pileAt: null, // a phone: where the other player's pile lies (the view's own place otherwise)
    held: null,
    dropped: null,
    wind: 0,
    foulFlash: 0,
    holeGlow: 0,
    timeS: 0,
    reducedMotion,
  };

  function fillModel(now) {
    const m = model;
    m.lane = lane;
    m.bags = sim.bags;
    m.styles = match.styles;
    m.wind = match.wind || 0;
    m.timeS = now / 1000;
    const ph = table.phase;
    const seat = rackSeat();
    const n = ph === 'choose' ? 4 : ph === 'count' || ph === 'over' ? 0 : match.left[seat];
    if (ph !== 'choose') reconcile(seat, n);
    m.rack.length = 0;
    m.held = null;
    const botHold = botPlan && botPlan.stage !== 'think' ? botPlan : null;
    const hideSlot = thrower.held ? pickSlot : botHold ? botHold.slot : -1;
    if (n > 0) {
      for (let i = 0; i < 4; i++) {
        if (ph !== 'choose' && gone[seat][i]) continue;
        if (i === hideSlot) continue;
        const r = rackPool[i];
        r.owner = seat;
        r.x = slotX(i);
        r.y = slotY(i);
        r.yaw = HELD_YAW + RACK_JIT[i][1];
        r.lift = 0;
        m.rack.push(r);
      }
    }
    // The other player's bags still to throw, in a pile by the rack.
    const other = 1 - seat;
    m.rackOther = players === 2 && ph !== 'count' && ph !== 'over' ? (ph === 'choose' ? 0 : match.left[other]) : 0;
    m.rackOtherOwner = other;
    m.pileAt = tallScreen() ? pileSpot : null;
    // The bag in a hand.
    const g = sim.geo;
    if (thrower.held) {
      held.owner = fingerSeat();
      held.x = thrower.x;
      held.y = thrower.y;
      held.z = g.handZ;
      held.yaw = HELD_YAW;
      held.tilt = 0.1;
      m.held = held;
    } else if (botHold && botHold.slot >= 0) {
      const a = clamp((now - botHold.at) / BOT_LIFT_MS, 0, 1);
      const e = ease(a);
      const sx = slotX(botHold.slot);
      const sy = slotY(botHold.slot);
      held.owner = BOT_SEAT;
      held.x = sx + (botHold.t.x - sx) * e;
      held.y = sy + (botHold.t.y - sy) * e;
      held.z = g.bagR + (g.handZ - g.bagR) * e;
      held.yaw = HELD_YAW + RACK_JIT[botHold.slot][1] * (1 - e);
      held.tilt = 0.1 * e;
      m.held = held;
    }
    const dt = now - dropAt;
    if (dt >= 0 && dt < DROP_MS) {
      dropped.t01 = dt / DROP_MS;
      m.dropped = dropped;
    } else {
      m.dropped = null;
    }
    const ft = now - foulAt;
    m.foulFlash = ft >= 0 && ft < FOUL_FLASH_MS ? 1 - ft / FOUL_FLASH_MS : 0;
    const ht = now - holeAt;
    m.holeGlow = ht >= 0 && ht < HOLE_GLOW_MS ? 1 - ht / HOLE_GLOW_MS : 0;
  }

  /** The slide's hiss: the fastest bag sliding on the deck, on the screen that shows the board. */
  function slideSound() {
    let lvl = 0;
    if (sim.moving && !blockedNow && boardHere()) {
      const bags = sim.bags;
      for (let i = 0; i < bags.length; i++) {
        const b = bags[i];
        if (b.st !== ST.LIVE || !b.touched || b.ground) continue;
        const q = b.q;
        let vx = 0;
        let vy = 0;
        let vz = 0;
        for (let k = 0; k < q.length; k += 3) {
          vx += q[k];
          vy += q[k + 1];
          vz += q[k + 2];
        }
        const c = 3 / q.length;
        const v = Math.sqrt(vx * vx + vy * vy + vz * vz) * c;
        if (v > lvl) lvl = v;
      }
    }
    const k = lvl > 0.05 ? clamp(lvl / SLIDE_FULL, 0, 1) : 0;
    if (k > 0 || slideOn) sfx.slide(k);
    slideOn = k > 0;
  }

  function step(now) {
    clockMs = now;
    table.tick(now);
    if (table.phase === 'over') {
      if (!overShown) {
        if (!overAt) overAt = now + OVER_CARD_MS;
        else if (now >= overAt && !sim.moving) showOver();
      }
    } else if (overShown || overAt) {
      hideOver(); // a new match started from the other iPad
    }
    runningCount();
    updateBoard();
    updateCount();
    updateHelp();
  }

  // --- start ------------------------------------------------------------------------------------------
  sfx.crickets(true);
  started = true;
  hudDirty = true;

  return {
    game: 'cornhole',
    table,
    sim,
    match,
    lane,
    flick: thrower,
    sfx,
    mode,
    /** What the tuning panel shows: this device's saved values (not on a guest). */
    get tuning() {
      return saved || table.tuning;
    },
    tuningMeta: TUNING_META,
    get calibOn() {
      return table.calibOn;
    },
    get lastTick() {
      return table.lastTick;
    },
    /** The scene in use, 0..2, its name, and the names of the three (the menu's row). */
    get look() {
      return lookI;
    },
    get lookName() {
      return LOOKS[lookI] || LOOKS[0];
    },
    looks: LOOKS,
    lookLabel: 'Scene',

    /** The views (CONTRACT-scenes section 7): the set-up screen's and the menu's View row. */
    styles: VIEWS,
    styleLabel: VIEW_LABEL,
    get style() {
      return table.yardView;
    },
    /**
     * Choose the view (0 Classic, 1 Far). One iPad or the host: at once, and a game under way starts
     * again on both tables. A guest asks the host. Returns the line to show, or '' when `i` is no view.
     */
    setStyle(i) {
      const v = Number(i);
      if (!Number.isInteger(v) || v < 0 || v >= VIEWS.length || disposed) return '';
      if (!authority) {
        if (v === table.yardView) return `${VIEW_LABEL}: ${VIEWS[v]}.`;
        if (!table.setYardView(v)) return '';
        askedView = v;
        return 'The other iPad is asked to change the view.';
      }
      return changeView(v);
    },

    /** One animation frame. `blocked`: a menu or sheet is open, so the finger does nothing. */
    frame(now, blocked) {
      if (disposed) return;
      blockedNow = !!blocked || overShown;
      clockMs = now;
      // A hold that is no longer allowed is dropped by `cancel` (the bag goes back), never by
      // switching the thrower off under the finger.
      const may = !blockedNow && takeContext();
      if (!may && thrower.held) thrower.cancel();
      thrower.enabled = may;
      botTick(now, blockedNow || document.hidden);
      step(now);
      slideSound();
      fillModel(now);
      view.draw(model, now);
      if (!firstPaint) {
        firstPaint = true;
        if (!thrower.held) layoutRack(); // the ticket stack is in place by now
        // The computer's search for the first breeze: after the first picture, while the bags are chosen.
        if (bot) scheduleWarm(250);
      }
    },

    /** Keeps the game deciding while the tab is hidden and frames have stopped. */
    backgroundTick(now) {
      if (disposed) return;
      if (slideOn) sfx.slide(0);
      slideOn = false;
      clockMs = now;
      table.tick(now);
    },

    /**
     * This screen changed size. `cfg`: the host's new world (its screen and the gap). One iPad
     * keeps its picture in the reference shape, as tall as the screen. A guest only changes its view.
     */
    resize(w, h, ratio, cfg) {
      viewW = w;
      viewH = h;
      pixelRatio = ratio || 1;
      if (thrower.held) thrower.cancel();
      table.setView(w, h);
      view.resize(w, h, Math.min(MAX_DPR, pixelRatio) * RENDER_SCALE);
      if (solo) table.requestCfg(soloWorld(h, w), saved);
      else if (authority && cfg) table.requestCfg(cfg, saved);
      hudDirty = true;
      helpKey = '#';
      countKey = -1;
      layoutTickets();
      if (!thrower.held && !table.turns) layoutRack();
    },

    restart,

    /** A slider moved. Saved at once; the yard is rebuilt once the slider rests (and the table is idle). */
    setTuning(next) {
      if (!authority) return;
      saved = sanitizeTuning({ ...next, view: table.yardView }); // the panel never changes the view
      saveJson(TUNING_KEY, saved);
      clearTimeout(tuneTimer);
      tuneTimer = setTimeout(() => {
        if (!disposed) table.requestCfg(null, saved);
      }, TUNE_REST_MS);
    },

    resetTuning() {
      this.setTuning({ ...TUNING });
    },

    /**
     * Choose the scene (0..2). One iPad or the host: applied at once, at any time, and kept on this
     * device. A guest asks the host, which tells both tables, so the scene changes on the guest when
     * the host's word comes back. Returns the name, or '' when `i` is no scene.
     */
    setLook(i) {
      const v = Number(i);
      if (!Number.isInteger(v) || v < 0 || v >= LOOKS.length) return '';
      if (authority) table.setLook(v);
      else if (!table.askLook(v)) return '';
      return LOOKS[v];
    },

    /** Host: a new world (the gap changed). */
    requestCfg(cfg) {
      if (authority) table.requestCfg(cfg, saved);
    },

    /** Host: show or hide the seam target on both screens. */
    setCalib(on) {
      table.setCalib(on);
      hudDirty = true;
    },

    /** A game worth a second tap before it is thrown away. */
    get underWay() {
      return !match.over && match.thrown > 0;
    },

    onMessage: (msg) => table.onMessage(msg),
    onPeer: (ev) => table.onPeer(ev),
    sync: () => table.sync(),
    resync: () => table.resync(),
    applyState: (msg) => table.applyState(msg),

    /** One iPad, one player: forget the saved best. */
    clearBest() {
      if (!alone) return;
      best = 0;
      newBest = false;
      saveJson(BEST_KEY, 0);
      hudDirty = true;
    },
    get best() {
      return best;
    },

    /**
     * For the console and for tests: throw a bag without a finger, for the seat this device throws
     * for now. `t` is the abstract throw of throw.js (`range`, `aim`, `spin`, `x`, `y`, `roll`).
     */
    testThrow(t = {}) {
      const seat = fingerSeat();
      if (!table.canThrow(seat)) return null;
      const shot = launch({ x: 0, y: -0.25, range: 1.45, aim: 0, spin: 0.8, roll: 0.5, ...t }, sim.geo, table.tuning);
      const slot = nearestSlot(seat, shot.x);
      const b = table.throwBag(shot, seat);
      if (b && slot >= 0) gone[seat][slot] = true;
      return b;
    },
    /** For tests: where things are on this screen (CSS px). */
    get debug() {
      const g = sim.geo;
      const rack = model.rack.map((r) => {
        const s = toScreen(r.x, r.y, g.bagR, { x: 0, y: 0 });
        return { x: s.x, y: s.y };
      });
      const foul = toScreen(0, 0, 0, { x: 0, y: 0 });
      const foulHand = toScreen(0, 0, g.handZ, { x: 0, y: 0 });
      const hole = toScreen(g.holeX, g.holeY, g.holeZ, { x: 0, y: 0 });
      return { rack, foul, foulHand, hole, phase: table.phase, turn: match.turn, facing: table.facing, canTake: canTake(), held: thrower.held };
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(tuneTimer);
      clearTimeout(warmTimer);
      clearTimeout(hintTimer);
      unbind();
      sfx.slide(0);
      sfx.crickets(false);
      sfx.dispose();
      if (overWatch) overWatch.disconnect();
      tixWait.dispose();
      for (const { strip } of printing) strip.dispose();
      tixLayer.remove();
      view.dispose();
      // The kit frees what it made but keeps the context; let it go now rather than at the next
      // collection (a page may only hold a few WebGL contexts, and a game is started many times).
      try {
        const gl = glCanvas.getContext('webgl2');
        const lose = gl && gl.getExtension('WEBGL_lose_context');
        if (lose) lose.loseContext();
      } catch {
        /* already gone */
      }
      glCanvas.remove();
      hud.dispose();
      over.remove();
    },
  };
}
