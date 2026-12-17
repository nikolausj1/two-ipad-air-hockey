// Arcade basketball runner ("hoops"), milestone 1: one machine on one iPad, a solo high-score
// game. Attract with a coin, the gate drops, 3-2-1 and the buzzer, 40 seconds of shooting (the
// last ten hot), the horn, a late ball dropping, the result with tickets, the best score saved on
// this iPad, the Tuning panel. Run from main.js (`RUNNERS`) or dev/hoops.html.
// See docs/rec-room/CONTRACT-hoops.md section 9 and the PRD's sections 4.3 and 5.
//
// The clock is counted in sim ticks (DT = 1/120 s), never wall time. `frame(now)` steps the sim by
// whole ticks to catch up with real time. Every input to the sim (the coin, the gate, a grab, a
// set-down, a shot, a reset) is applied between two ticks and logged with the tick it took effect
// after: `play.inputs` is `[{ tick, kind, ... }]`. Replaying those into a fresh machine from the
// same tick gives the same game bit for bit (milestone 2 sends exactly these over the link).
//
// "A machine" is one object (`createMachine`, games/hoops/cab.js): its sim, its match and round, its
// stage and its inputs. On one iPad the runner owns one and one view. On two iPads (`o.mode` 'host'
// or 'guest', CONTRACT-hoops.md section 20) the table (games/hoops/table.js) owns two: mine, live,
// and the other player's, replayed from the link; the view draws both side by side from two cameras,
// and the result is the ordinary one-iPad front of my own machine after a dip to black.

import { TUNING, TUNING_META, sanitizeTuning, floorZ, LOOKS, STYLES, STYLE_LABEL, STYLE_DEFAULT, styleLine } from './tuning.js';
import { soloCamera, project, duoCameras, oneCamera } from './camera.js';
import { DT, ST } from './sim.js';
import { createMachine } from './cab.js';
import { createHoopsTable } from './table.js';
import { warpY } from './bridge.js';
import { createThrow, perfectSpeed } from './throw.js';
import { createView } from './view.js';
import { createHoopsSounds } from './sounds.js';
import { pickLook } from './theme.js';
import { createHoopsHud } from './hud.js';
import { FRONT, frontPose, glideCamera, slotPoint, buttonFace, displayText, ease, PAPER_SCALE } from './front.js';
import { createFrontResult } from './result.js';
import { NAME, TICKET_TITLE } from './name.js';
import { createLane } from '../../lane.js';
import { payout } from '../../tickets/payout.js';
import { waitForTickets } from '../../ticketlock.js';

const TUNING_KEY = 'recRoom.hoops.tuning.v1';
const BEST_KEY = 'recRoom.hoops.best.v1';
const SIDE_KEY = 'recRoom.hoops.look.v1'; // the cabinet's colour on one iPad, red (0) or blue (1): no menu row any more, but a saved one still counts
const SCENE_KEY = 'recRoom.hoops.scene.v1'; // the scene (tuning.js LOOKS)
const STYLE_KEY = 'recRoom.hoops.style.v1'; // the style on two iPads (tuning.js STYLES), the host's
const MAX_CATCHUP_S = 3; // the most sim time made up in one frame (a tab that was hidden)
const OVER_CARD_MS = 900; // the beat between the final score and the result
const GLIDE_MS = 1400; // the camera's glide down to the machine's front, and back up (38.3)
const ATTRACT_FRAME_MS = 40; // the idle attract screen draws at most 25 times a second
const DIP_MS = 220; // two iPads: the picture dips to black and comes back as the one-iPad front (20.6)
const CAMERA_KEYS = ['soloPitchDeg', 'soloDist', 'soloRailFrac', 'soloTopFrac', 'soloTallPitchDeg', 'soloTallDist', 'soloTallRailFrac', 'soloTallTopFrac', 'soloTallFlick'];

function loadJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}
function saveJson(key, v) {
  try {
    if (v == null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* private mode: it lasts for this page view */
  }
}

/** The tuning saved on this device. */
export function loadHoopsTuning() {
  return sanitizeTuning(loadJson(TUNING_KEY));
}

function loadBest() {
  const v = Number(loadJson(BEST_KEY));
  return Number.isFinite(v) && v > 0 ? Math.min(999, Math.floor(v)) : 0;
}

// ---------------------------------------------------------------------------------------------
// The runner

/**
 * @param {object} o the options main.js's startRunner builds (only the one-iPad ones are used)
 * @param {HTMLCanvasElement} o.canvas the shell's 2D canvas (cleared and left alone)
 * @param {CanvasRenderingContext2D} o.ctx
 * @param {number} o.cw @param {number} o.ch @param {number} o.dpr
 * @param {() => void} o.onLeave
 * @param {object} [o.audio] the shell's audio (this game plays into `audio.output`)
 * @param {object} [o.tickets] the ticket booth (tickets/booth.js)
 * @param {(text: string) => void} [o.onNotice]
 * @param {object} [o.tuningOverrides] dev only: values laid over the saved tuning, not saved
 */
export function createPlay(o) {
  const { canvas, ctx, onLeave } = o;
  const mode = o.mode === 'host' || o.mode === 'guest' ? o.mode : 'solo'; // 'solo': the one-iPad game
  const duo = mode !== 'solo'; // two iPads (CONTRACT-hoops.md section 20)
  let viewW = o.cw;
  let viewH = o.ch;
  let pixelRatio = o.dpr;
  let disposed = false;
  let saved = loadHoopsTuning(); // what the sliders show and store
  const overrides = o.tuningOverrides && typeof o.tuningOverrides === 'object' ? o.tuningOverrides : null;
  // The live object every part reads. A guest plays on the host's tuning (from its `cfg` message).
  const tune = mode === 'guest' ? sanitizeTuning(o.tuning) : sanitizeTuning({ ...saved, ...overrides });
  let best = loadBest();
  let newBest = false;
  let side = Number(loadJson(SIDE_KEY)) === 1 ? 1 : 0; // one iPad: the cabinet's colour
  // The scene: one for both iPads (the host's). `o.look`, when it is a scene, wins over the saved one.
  const isScene = (v) => Number.isInteger(v) && v >= 0 && v < LOOKS.length;
  let scene = pickLook(o.look, loadJson(SCENE_KEY));
  // The style (CONTRACT-scenes.md section 7), two iPads only. 0 Own hoop: each iPad shows its own whole machine, the
  // one-iPad picture. 1 Flat: today's two cameras cut at the seam. 2 One view: one camera for the whole strip.
  // `styleNow` is the one drawn; a change made during a game waits for the next (syncStyle).
  const isStyle = (v) => Number.isInteger(v) && v >= 0 && v < STYLES.length;
  const savedStyle = loadJson(STYLE_KEY);
  let styleNow = isStyle(o.style) ? o.style : isStyle(savedStyle) ? savedStyle : STYLE_DEFAULT;
  let ownHoop = duo && styleNow === 0;
  let oneView = duo && styleNow === 2;
  const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const sfx = createHoopsSounds(o.audio || { output: null });

  // The shell's canvas is cleared and left alone; the machine draws on its own WebGL canvas,
  // above the shell's and under the HUD, menus, toasts, the tickets booth and the paper.
  try {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  } catch {
    /* no 2D context: nothing to clear */
  }
  const glCanvas = document.createElement('canvas');
  glCanvas.className = 'hoops-gl';
  glCanvas.setAttribute('aria-label', 'The basketball machine');
  glCanvas.style.cssText = 'position:fixed;left:0;top:0;z-index:0;display:block;touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;';
  if (canvas && canvas.parentNode) canvas.after(glCanvas);
  else document.body.prepend(glCanvas);

  let lane = null;
  let cam = null;
  let view;
  try {
    view = createView({ canvas: glCanvas, tuning: tune, side, look: scene });
  } catch (err) {
    glCanvas.remove(); // no WebGL2: do not leave a canvas over the lobby
    throw err;
  }

  const machines = [];
  // Two iPads: the table owns my machine (`table.own`) and the other player's (a replica, and the
  // ghost the far half draws). Seat 0 is the host (red), seat 1 the guest (blue).
  const table = duo
    ? createHoopsTable({ mode, cfg: o.cfg, tuning: tune, look: scene, style: styleNow, send: o.send, rtt: o.rtt, peerPresent: o.peerPresent, on: (type, data) => onTable(type, data) })
    : null;
  const me = table ? table.seat : 0;
  const mach = table ? table.own : createMachine({ side, tuning: tune, on: (type, data) => onMachine(mach, type, data) });
  if (!table) machines.push(mach);
  const geo = mach.geo;
  // what drives my machine from the finger: the table on two iPads, the machine itself on one
  const ctl = table || mach;

  // Two iPads: the strip frame (section 13). `lane` is my strip (laneNear, the right half of the
  // screen) and `cam` its near camera while the two machines show; for the result they are the
  // one-iPad ones (`soloShown`).
  let soloShown = !duo; // the one-iPad scene is on (always on one iPad; on two only for the result)
  let lx0 = 0; // the screen x of the strip's left edge (my half)
  let laneFar = null;
  let farCam = null;
  let duoLen = 0;
  let roomLane = null; // the room's lane, for the seam target only
  const rectNear = { x: 0, y: 0, w: 0, h: 0 };
  const rectFar = { x: 0, y: 0, w: 0, h: 0 };

  function layoutScene() {
    if (duo && !soloShown && !ownHoop) layoutDuo();
    else layoutSolo();
  }

  function layoutSolo() {
    const sc = soloCamera(viewW, viewH, tune); // a tall screen: the picture is the screen (38.2)
    const cfg = sc.cfg;
    lane = createLane(cfg);
    lane.setView('solo', viewW, viewH);
    cam = sc.cam;
    lx0 = 0;
    if (duo) {
      hud.setArea(null);
      view.setSolo();
      view.setOtherUnit(ownHoop); // Own hoop: a third score unit shows the other player's points
      roomLane = createLane(table.cfg); // (the seam target in Own hoop)
      roomLane.setView(mode, viewW, viewH);
    }
    view.resize(viewW, viewH, pixelRatio);
    poseFront();
    for (const p of pointers.values()) p.thrower.setCamera(cam, geo, tune);
    placeHud();
    placeFront();
    if (duo) placeSeam();
  }

  function layoutDuo() {
    const c = table.cfg;
    const S = { W: c.W / 2, H: c.H, G: c.G };
    // Flat: two cameras cut at the seam. One view: one camera, which both parts use.
    const cams = oneView ? (() => { const o1 = oneCamera(S, tune); return { near: o1.cam, far: o1.cam, len: o1.len }; })() : duoCameras(S, tune);
    laneNear = createLane(S);
    laneNear.setView('host', viewW / 2, viewH); // my strip: I am at its near end
    laneFar = createLane(S);
    laneFar.setView('guest', viewW / 2, viewH); // the other strip: I am at its far end
    lane = laneNear;
    cam = cams.near;
    farCam = cams.far;
    duoLen = cams.len;
    lx0 = viewW / 2;
    rectNear.x = viewW / 2;
    rectNear.y = 0;
    rectNear.w = viewW / 2;
    rectNear.h = viewH;
    rectFar.x = 0;
    rectFar.y = 0;
    rectFar.w = viewW / 2;
    rectFar.h = viewH;
    roomLane = createLane(c);
    roomLane.setView(mode, viewW, viewH);
    view.resize(viewW, viewH, pixelRatio);
    view.setOtherUnit(false);
    view.setDuo({ geo, len: duoLen, near: cam, far: farCam, H: S.H, G: S.G });
    for (const p of pointers.values()) p.thrower.setCamera(cam, geo, tune);
    hud.setArea({ x: viewW / 2, w: viewW / 2 });
    placeHud();
    placeSeam();
  }
  let laneNear = null;

  // --- the glide to the machine's front (38.3) ------------------------------------------------
  // `glide` 0 is the shooter's camera, 1 the front's; it moves toward `glideTo` in wall time (a
  // cut with reduced motion). The sim never sees it: it only moves the view's camera.
  let glide = 0;
  let glideTo = 0;
  let frontAt = null; // the front's pose for this screen
  let viewCam = null; // the camera the view draws with now
  const glideCam = {};
  let printDue = null; // the tickets, printed once the camera has arrived

  function poseFront() {
    if (!cam || !lane) return;
    const o = lane.laneToScreen(0, 0, { x: 0, y: 0 });
    frontAt = frontPose(cam, { k: lane.scale, ox: o.x, oy: o.y }, viewW, viewH);
    viewCam = glide > 0 ? glideCamera(cam, frontAt, glide, glideCam) : cam;
    view.setScene(geo, viewCam);
  }

  /** A machine point to screen CSS px through a given camera. */
  function toScreenWith(c, x, y, z, out = { x: 0, y: 0 }) {
    project(c, x, y, z, tmpP);
    lane.laneToScreen(tmpP.u, tmpP.v, tmpS);
    out.x = tmpS.x;
    out.y = tmpS.y;
    return out;
  }

  function rectOf(c, f) {
    const a = toScreenWith(c, f.x0, f.y, f.z1);
    const b = toScreenWith(c, f.x1, f.y, f.z0);
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
  }

  /** The buttons over the caps, and the paper at the slot (where the camera is going: it prints on arrival). */
  function placeFront() {
    if (!overShown || !frontAt || !cam) return;
    const c = viewCam || cam;
    const rects = { play: rectOf(c, buttonFace('play')), change: rectOf(c, buttonFace('change')) };
    if (duo) {
      // the ticket lock's line sits just above the display
      const d = FRONT.display;
      const dr = rectOf(c, { x0: d.x0, x1: d.x1, y: FRONT.y, z0: d.z0, z1: d.z1 });
      rects.line = { x: dr.x + dr.w / 2, y: Math.max(22, dr.y - 26) };
    }
    result.place(rects);
    if (strip && typeof strip.layout === 'function') {
      const fc = glideCamera(cam, frontAt, 1, {});
      const sp = slotPoint();
      const mid = toScreenWith(fc, 0, sp.y, sp.z);
      const l = toScreenWith(fc, -sp.w / 2, sp.y, sp.z);
      const r = toScreenWith(fc, sp.w / 2, sp.y, sp.z);
      const floor = toScreenWith(fc, 0, FRONT.y, FRONT.z0);
      const half = Math.min(viewW / 2, Math.max(150, (r.x - l.x) * 4.5));
      const x0 = Math.max(0, mid.x - half);
      const y0 = Math.max(0, mid.y - 12);
      strip.layout({
        vw: viewW, vh: viewH, dpr: pixelRatio,
        slot: { x: mid.x, y: mid.y, w: (r.x - l.x) * PAPER_SCALE },
        floorPx: floor.y, floor: 'carpet',
        box: { x: x0, y: y0, w: Math.min(viewW - x0, 2 * half), h: viewH - y0 },
      });
    }
  }

  function setGlide(t) {
    glide = Math.max(0, Math.min(1, t));
    viewCam = glide > 0 && frontAt ? glideCamera(cam, frontAt, glide, glideCam) : cam;
    view.setScene(geo, viewCam);
  }

  /** Moves the glide on by `dtMs`; arrival does what waits for it. */
  function stepGlide(dtMs) {
    if (glide === glideTo) return;
    const step = reducedMotion ? 1 : dtMs / GLIDE_MS;
    setGlide(glideTo > glide ? Math.min(glideTo, glide + step) : Math.max(glideTo, glide - step));
    if (overShown) placeFront();
    if (glide === 1 && glideTo === 1) arrived();
    if (glide === 0 && glideTo === 0) {
      if (ownHoop) soloShown = false; // Own hoop: the result's camera is back at the shooter's view, which is the game's own
      placeHud(); // the coin, back over the tray
      syncHelp(true);
    }
  }

  function arrived() {
    if (!overShown) return;
    result.arm(true, false);
    if (strip && printDue) {
      const due = printDue;
      printDue = null;
      strip.print(due.total, { lines: due.lines });
    }
  }

  // --- screen places ------------------------------------------------------------------------
  const tmpP = { u: 0, v: 0, d: 0 };
  const tmpS = { x: 0, y: 0 };
  /** A point of the machine to screen CSS px. */
  function toScreen(x, y, z, out = { x: 0, y: 0 }) {
    project(cam, x, y, z, tmpP);
    lane.laneToScreen(tmpP.u, tmpP.v, tmpS);
    out.x = tmpS.x + lx0;
    out.y = tmpS.y;
    return out;
  }

  const ray = { x: 0, z: 0 };
  /** The point at depth y on the sight line through picture point (u, v), or null. */
  function onRay(u, v, y) {
    if (!cam) return null;
    const rx = (u - cam.cx) / cam.F;
    const ru = (cam.cy - v) / cam.F;
    const dy = cam.f[1] + ru * cam.u[1];
    if (!(dy > 1e-6)) return null;
    const k = (y - cam.ey) / dy;
    if (!(k > 0)) return null;
    ray.x = Math.max(-(geo.halfW - geo.ballR), Math.min(geo.halfW - geo.ballR, cam.ex + rx * k));
    ray.z = Math.max(geo.ballR, Math.min(geo.handZ + 0.25, cam.ez + (cam.f[2] + ru * cam.u[2]) * k));
    return ray;
  }

  // --- the HUD --------------------------------------------------------------------------------
  const hud = createHoopsHud({ onCoin: () => dropCoin(), reducedMotion });
  hud.setLook(scene);
  const strip = o.tickets ? o.tickets.strip(o.tickets.whoOf(me, me) || 'me', { title: TICKET_TITLE, paper: 'yellow', kind: 'paper' }) : null;
  // The result is the machine's own front (38.3): the DOM only lays real buttons over its caps.
  let press = 0; // a cap's flash when pressed, 0..1
  let pressWhich = '';
  const result = createFrontResult({
    strip,
    onAgain: () => restart(),
    onLeave: () => onLeave && onLeave(),
    onPress: (which) => {
      press = 1;
      pressWhich = which;
    },
  });
  // Two iPads: no new game until the other player has their tickets (CONTRACT.md 39.3). The lock
  // dims the lit caps (`result.locked`) and the booth's line says why.
  const tixWait = duo ? waitForTickets(o.tickets, [result.againBtn, result.leaveBtn], { before: result.againBtn }) : null;
  const offLock = duo && o.tickets && typeof o.tickets.onLock === 'function' ? o.tickets.onLock((locked) => result.setLocked(locked)) : null;
  if (duo && o.tickets && o.tickets.locked) result.setLocked(true);
  let resultInfo = null; // what the display says, less the ticket count
  let ticketWordNow = '';
  let overAt = 0; // when the result card is due, or 0
  let overShown = false;
  let shotsTaken = 0; // shots this page view (the help line goes once the first is away)

  function placeHud() {
    if (!cam) return;
    const c = toScreen(0, geo.trayLen * 0.45, 0.02);
    if (duo) {
      coinWas = coinWanted();
      hud.showCoin(coinWas, c.x, Math.min(viewH - 120, c.y - 20));
      syncWait();
    } else {
      hud.showCoin(mach.stage === 'attract' && !overShown && !blockedNow && glide === 0, c.x, Math.min(viewH - 120, c.y - 20));
    }
    syncHelp(true);
  }

  // Two iPads: the coin button shows when the table lets me coin in; a quiet line says what is awaited.
  let coinWas = false;
  const coinWanted = () => table.canCoin && !blockedNow && !overShown && !dip && !table.calibOn;
  let starting = false; // a guest asked for a new game and waits for the host's word
  function waitDue() {
    if (!duo || overShown || soloShown || dip) return '';
    if (starting) return 'Starting a new game';
    if (table.phase === 'idle') return 'The other player is finishing up';
    if (table.phase === 'attract') {
      const peer = typeof o.peerPresent !== 'function' || !!o.peerPresent();
      if (!peer || !table.linked) return 'Waiting for the other iPad';
      const other = table.rep.stage !== 'attract';
      if (mach.stage !== 'attract') return other ? '' : 'Waiting for the other player';
      if (other) return 'The other player is ready';
    }
    return '';
  }
  function syncWait() {
    hud.wait(waitDue(), viewH * 0.4); // over the empty ramp: the tray is where the balls are
  }
  /** The host's seam target (calibration) on both screens, from the room's lane (as cornhole's). */
  const spot = { x: 0, y: 0 };
  function placeSeam() {
    if (!duo || !roomLane || soloShown) return hud.seamTarget(null);
    if (table.calibOn) {
      const c = table.cfg;
      roomLane.roomToScreen(c.W / 2, roomLane.L / 2, spot);
      hud.seamTarget(spot.x, spot.y, c.W * 0.32 * roomLane.scale);
    } else {
      hud.seamTarget(null);
    }
  }

  /** Which line of help is due. */
  function helpDue() {
    const st = mach.stage;
    if (overShown || st === 'attract' || st === 'over' || st === 'done') return '';
    if (st === 'coin' || st === 'countdown') return pointers.size ? 'Hold it. Shoot on the buzzer.' : 'Pick up a ball. Shoot on the buzzer.';
    if (st === 'play' && shotsTaken === 0) return 'Flick a ball up at the hoop.';
    return '';
  }
  let helpKey = null;
  function syncHelp(force) {
    const due = helpDue();
    if (due === helpKey && !force) return;
    helpKey = due;
    const y = cam ? (duo && !ownHoop ? toScreen(0, geo.trayLen + 0.12, 0.3).y : toScreen(0, geo.rampEndY * 0.62, 0.3).y) : viewH * 0.55;
    hud.help(due, y);
  }

  function showBest() {
    hud.best(!duo && best > 0 ? best : null); // the best score belongs to a game played alone
  }
  showBest();

  /** A call beside the hoop; several in a row stack up the board. */
  let callN = 0;
  let callAt = 0;
  function call(text, kind, nowMs) {
    if (!cam) return;
    const t = nowMs || performance.now();
    callN = t - callAt < 500 ? callN + 1 : 0;
    callAt = t;
    const p = toScreen(geo.rimR + 0.1, geo.rimY + 0.06, geo.rimZ + 0.06 + callN * 0.07);
    hud.call(text, p.x, p.y, kind);
  }

  /**
   * Two iPads: a call at the other player's hoop, which is on my screen's left half, half a turn
   * round so that player reads it from their side. `farCallN` stacks the calls of one basket.
   */
  const pF = { u: 0, v: 0, d: 0 };
  const sF = { x: 0, y: 0 };
  let farCallN = 0;
  let farCallAt = 0;
  function farCall(text, kind) {
    if (!farCam || !laneFar) return;
    const t = clockMs;
    farCallN = t - farCallAt < 500 ? farCallN + 1 : 0;
    farCallAt = t;
    const z = geo.rimZ + 0.06 + farCallN * 0.07;
    const x = geo.rimR + 0.1;
    project(farCam, x, warpY(geo, duoLen, geo.rimY + 0.06, z), z, pF);
    laneFar.laneToScreen(pF.u, pF.v, sF);
    hud.call(text, sF.x + rectFar.x, sF.y, kind, true);
  }
  /** Two iPads: a call in the middle of my half. */
  function halfCall(text, kind, yFrac = 0.4) {
    hud.call(text, ownHoop ? viewW * 0.5 : viewW * 0.75, viewH * yFrac, kind);
  }

  // --- input: a thrower per finger, so two hands hold two balls --------------------------------
  const pointers = new Map(); // pointerId -> { id, thrower }
  const pt = { x: 0, y: 0 };
  const modelForPick = { lane: null, balls: null, grabbable: [] };

  function toLane(e) {
    const r = glCanvas.getBoundingClientRect();
    lane.screenToLane(e.clientX - r.left - lx0, e.clientY - r.top, pt);
    return pt;
  }

  const pickPart = { model: modelForPick, cam: null, rect: rectNear, zone: 'near' };

  function startHold(e) {
    if (!mach.canGrab || blockedNow || overShown || glide > 0 || !lane) return false;
    if (duo && (soloShown || dip || table.calibOn)) return false;
    const r = glCanvas.getBoundingClientRect();
    const sx = e.clientX - r.left;
    const sy = e.clientY - r.top;
    // Two iPads: only my half takes touches; the other player's hoop is not a button (20.3).
    if (duo && !ownHoop && sx < viewW / 2) return false;
    modelForPick.lane = lane;
    modelForPick.balls = mach.sim.balls;
    mach.sim.grabbable(modelForPick.grabbable);
    for (const p of pointers.values()) {
      const k = modelForPick.grabbable.indexOf(p.id);
      if (k >= 0) modelForPick.grabbable.splice(k, 1);
    }
    let id;
    if (duo && !ownHoop) {
      pickPart.cam = cam;
      id = view.pickDuo(pickPart, sx, sy);
    } else {
      id = view.pick(modelForPick, sx, sy);
    }
    if (id < 0) return false;
    if (!ctl.grab(id)) return false;
    const rec = { id, thrower: null, u: 0, v: 0 };
    rec.thrower = createThrow({
      cam,
      geo,
      tuning: tune,
      onHold: (x, y, z) => {
        // The shot leaves from (x, y, handZ), clamped to the hold area. The ball is drawn on the
        // finger's own sight line at that depth, so it stays under the finger near the rail too.
        const q = onRay(rec.u, rec.v, y);
        if (q) ctl.hold(id, q.x, y, q.z);
        else ctl.hold(id, x, y, z);
      },
      onShot: (shot) => {
        const res = ctl.shoot(id, shot);
        if (res === 'shot') {
          shotsTaken += 1;
          const sp = Math.hypot(shot.vx, shot.vy, shot.vz);
          sfx.shot(Math.min(1, sp / (perfectSpeed(geo, tune, shot.x, shot.y) * 1.6)));
        }
      },
      onLift: (x, y) => ctl.drop(id, x, y),
      onCancel: () => {
        const h = mach.held.get(id);
        if (h) ctl.drop(id, h.x, h.y);
      },
    });
    const p = toLane(e);
    rec.u = p.x;
    rec.v = p.y;
    if (!rec.thrower.down(p.x, p.y, e.timeStamp)) {
      const b = mach.sim.balls.find((q) => q.id === id);
      ctl.drop(id, b ? b.x : 0, b ? b.y : geo.ballR);
      return false;
    }
    pointers.set(e.pointerId, rec);
    sfx.grab();
    syncHelp();
    return true;
  }

  const onDown = (e) => {
    e.preventDefault();
    if (pointers.has(e.pointerId)) return;
    if (!startHold(e)) return;
    try {
      glCanvas.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic */
    }
  };
  const onMove = (e) => {
    const rec = pointers.get(e.pointerId);
    if (!rec) return;
    e.preventDefault();
    const co = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
    const list = co && co.length ? co : [e];
    for (const c of list) {
      const p = toLane(c);
      rec.u = p.x;
      rec.v = p.y;
      rec.thrower.move(p.x, p.y, c.timeStamp || e.timeStamp);
    }
  };
  const onUp = (e) => {
    const rec = pointers.get(e.pointerId);
    if (!rec) return;
    e.preventDefault();
    pointers.delete(e.pointerId);
    const p = toLane(e);
    rec.u = p.x;
    rec.v = p.y;
    rec.thrower.move(p.x, p.y, e.timeStamp);
    rec.thrower.up(e.timeStamp);
    syncHelp();
    try {
      glCanvas.releasePointerCapture(e.pointerId);
    } catch {
      /* released */
    }
  };
  const onCancel = (e) => {
    const rec = pointers.get(e.pointerId);
    if (!rec) return;
    pointers.delete(e.pointerId);
    rec.thrower.cancel();
  };
  glCanvas.addEventListener('pointerdown', onDown);
  glCanvas.addEventListener('pointermove', onMove);
  glCanvas.addEventListener('pointerup', onUp);
  glCanvas.addEventListener('pointercancel', onCancel);
  glCanvas.addEventListener('lostpointercapture', onCancel);
  const noMenu = (e) => e.preventDefault();
  glCanvas.addEventListener('contextmenu', noMenu);

  function cancelHolds() {
    for (const [pid, rec] of pointers) {
      pointers.delete(pid);
      rec.thrower.cancel();
    }
  }

  // --- what the machine says: sounds, calls, flashes ---------------------------------------------
  let flash = 0; // the score flash, 0..1, in wall time
  let clockMs = 0;
  const loud = (v, full) => Math.max(0.05, Math.min(1, v / full));

  function onMachine(m, type, e) {
    switch (type) {
      case 'coin':
        sfx.coin();
        hud.showCoin(false);
        break;
      case 'gate':
        sfx.gate();
        break;
      case 'count':
        sfx.countdown(e.n);
        hud.countdown(e.n);
        break;
      case 'start':
        sfx.buzzer();
        hud.countdown('GO');
        syncHelp();
        break;
      case 'second':
        sfx.tick();
        break;
      case 'hot':
        sfx.hot();
        if (duo && !ownHoop) halfCall('Hot shots: 3 points', 'big', 0.36);
        else if (cam) {
          const p = toScreen(0, geo.rampEndY * 0.55, geo.boardZ0);
          hud.call('Hot shots: 3 points', p.x, p.y, 'big');
        }
        break;
      case 'end':
        cancelHolds(); // a ball in the hand at the horn is too late: it is set down
        sfx.horn();
        break;
      case 'over':
        if (!duo) overAt = clockMs + OVER_CARD_MS; // two iPads: the table's verdict starts the result (onTable)
        break;
      case 'rim':
        sfx.rim(loud(e.speed, 3.5));
        break;
      case 'board':
        sfx.board(loud(e.speed, 4.5));
        break;
      case 'bounce':
        sfx.bounce(loud(e.speed, 3), e.on);
        break;
      case 'net': {
        const b = m.sim.balls.find((q) => q.id === e.id);
        if (b && b.rimHits === 0 && b.boardHits === 0) sfx.swish();
        else sfx.net(loud(e.speed, 3));
        break;
      }
      case 'score': {
        const res = e.res;
        if (!res) break; // shot before the buzzer or after the horn: no points
        sfx.score(res.points, res.lit);
        flash = 1;
        if (duo && !ownHoop) {
          // my baskets are called out at my hoop, which is on the other iPad (onRep); nothing here
          if (res.streak === Math.max(1, Math.round(tune.streakAt))) sfx.streak(true);
          break;
        }
        call(`+${res.points}`, 'pts', clockMs);
        if (e.swish) call('Swish!', '', clockMs);
        else if (e.bank) call('Bank!', '', clockMs);
        if (res.streak === Math.max(1, Math.round(tune.streakAt))) {
          sfx.streak(true);
          call('Rim lit!', 'lit', clockMs);
        }
        break;
      }
      case 'miss':
        if (e.out) sfx.streak(false);
        break;
      default:
      // lost, back, tray: seen, not heard
    }
  }

  // --- the other machine and the link (two iPads) -----------------------------------------------
  let farFlash = 0; // the far LED's score flash, from the replica's baskets
  let duoRes = null; // the table's result: { sc, w, ot }

  /** The replica's events: no sound (the other iPad plays its own machine), but its baskets are called at its hoop. */
  function onRep(type, e) {
    if (type !== 'score' || !e.res || ownHoop) return; // (Own hoop: the other player's hoop is not on this screen)
    farFlash = 1;
    farCall(`+${e.res.points}`, 'pts');
    if (e.swish) farCall('Swish!', '');
    else if (e.bank) farCall('Bank!', '');
    if (e.res.streak === Math.max(1, Math.round(tune.streakAt))) farCall('Rim lit!', 'lit');
  }

  /** Swap the scene in place: the shaders, palettes and prints, the HUD's colours. No game state is touched. */
  function applyScene(v, save) {
    if (!isScene(v)) return;
    scene = v;
    view.setLook(v);
    hud.setLook(v);
    if (save) saveJson(SCENE_KEY, v);
  }

  /** Show a style now: the layout, the touch map and the score unit all follow it. No game state is touched. */
  function applyStyle(v) {
    if (v === styleNow) return;
    cancelHolds();
    styleNow = v;
    ownHoop = duo && v === 0;
    oneView = duo && v === 2;
    layoutScene();
    view.resetMotion();
    view.invalidate();
    syncStyleHud();
  }
  function syncStyleHud() {
    placeHud();
    syncHelp(true);
    placeSeam();
  }
  /**
   * The table's style (the host's choice) is shown when no game is under way: before the coin and on the result at
   * once, during a game from the next one. Called every frame and when the table says the style changed.
   */
  function syncStyle() {
    if (!duo || disposed || table.style === styleNow || dip || table.underWay) return;
    applyStyle(table.style);
  }

  function onTable(type, d) {
    if (disposed) return;
    switch (type) {
      case 'm':
        if (d.copy === 'own') onMachine(mach, d.type, d.data);
        else onRep(d.type, d.data);
        break;
      case 'go':
        starting = false;
        if (d.r >= 1 && !soloShown) halfCall('OVERTIME', 'big', 0.3);
        syncWait();
        break;
      case 'over':
        duoRes = d;
        overAt = clockMs + OVER_CARD_MS;
        halfCall(d.w === null ? 'A DRAW' : d.w === me ? 'YOU WIN' : 'YOU LOSE', 'big', 0.34);
        break;
      case 'phase':
        if (d.phase === 'attract' || d.phase === 'idle') toAttract();
        if (d.phase === 'attract') starting = false;
        syncWait();
        break;
      case 'void':
        if (d.why === 'again' && o.onNotice) o.onNotice('New game');
        break;
      case 'notice':
        if (o.onNotice) o.onNotice(d.text);
        break;
      case 'cfg':
        layoutScene();
        view.invalidate();
        break;
      case 'look':
        // the host's scene (its own choice, or a guest's it took): swapped in place, the round goes on
        applyScene(d.look, mode === 'host');
        break;
      case 'style':
        if (mode === 'host') saveJson(STYLE_KEY, d.style); // (the host's choice, or a guest's it took)
        syncStyle(); // a change between games shows at once, one during a game from the next
        break;
      case 'calib':
        placeSeam();
        break;
      default:
      // 'link', 'desync': the table already acts on them
    }
  }

  /** A new game is wanted (a rematch, a void, a reload of the other iPad): the machines show again, the result goes. */
  function toAttract() {
    if (dip && dip.then === cutToFront) {
      dip = null; // the result never showed: a rematch came first
      glCanvas.style.opacity = '';
    }
    cancelHolds();
    overAt = 0;
    duoRes = null;
    hud.countdown('');
    flash = 0;
    farFlash = 0;
    view.resetMotion();
    if (ownHoop && (overShown || soloShown)) {
      // Own hoop: the result closes as on one iPad: the camera glides back up to the shooter's view
      hideOver();
      glideTo = 0;
      view.resetMotion();
      if (reducedMotion) stepGlide(GLIDE_MS);
      else if (glide === 0) soloShown = false;
      placeHud();
      return;
    }
    if (overShown || soloShown) {
      // the result closes: dip, and come back as the two machines
      if (reducedMotion) {
        endResult();
        return;
      }
      if (dip && dip.then === endResult) return;
      dip = { t: dip && dip.stage === 'out' ? dip.t : 0, stage: 'out', then: endResult };
    } else {
      placeHud();
    }
  }
  function endResult() {
    hideOver();
    glide = 0;
    glideTo = 0;
    soloShown = false;
    layoutScene();
    view.resetMotion();
    placeHud();
  }

  // --- the dip to black (20.6): out, swap the scene while black, back ----------------------------
  let dip = null; // { t, stage: 'out' | 'in', then }
  function stepDip(dtMs) {
    if (!dip) return;
    dip.t += dtMs;
    if (dip.stage === 'out') {
      glCanvas.style.opacity = String(Math.max(0, 1 - dip.t / DIP_MS));
      if (dip.t >= DIP_MS) {
        glCanvas.style.opacity = '0';
        const f = dip.then;
        dip = { t: 0, stage: 'in', then: null };
        f();
      }
    } else {
      glCanvas.style.opacity = String(Math.min(1, dip.t / DIP_MS));
      if (dip.t >= DIP_MS) {
        glCanvas.style.opacity = '';
        dip = null;
        placeHud();
      }
    }
  }
  /** The result's turn (the table said over, the card has been held): dip, then the one-iPad front. */
  function beginResult(cut) {
    overAt = 0;
    if (ownHoop || reducedMotion || cut) { // Own hoop is already the one-iPad scene: no dip, the camera glides at once
      cutToFront();
      return;
    }
    dip = { t: 0, stage: 'out', then: cutToFront };
  }
  function cutToFront() {
    soloShown = true;
    glide = 0;
    glideTo = 0;
    if (!ownHoop) layoutScene(); // (Own hoop is on that scene already)
    showOver();
  }

  // --- the result -------------------------------------------------------------------------------
  function verdict(s) {
    if (s >= 70) return 'That is an arcade record kind of game.';
    if (s >= 50) return 'A very good game.';
    if (s >= 30) return 'A solid game.';
    return 'Forty seconds, four balls.';
  }

  function showOver() {
    overShown = true;
    overAt = 0;
    cancelHolds();
    const st = mach.round.stats();
    // Two iPads: no best score; the payout knows who won, and the display carries both scores.
    const dr = duo ? duoRes || { sc: [st.score, 0], w: null, ot: 0 } : null;
    newBest = duo ? false : st.score > best;
    if (newBest) {
      best = st.score;
      saveJson(BEST_KEY, best);
      showBest();
      sfx.win();
    }
    if (duo && dr.w === me) sfx.win();
    const parts = [`${st.baskets} of ${st.shots} ${st.shots === 1 ? 'shot' : 'shots'}`, `best streak ${st.bestStreak}`];
    if (st.swishes) parts.push(`${st.swishes} ${st.swishes === 1 ? 'swish' : 'swishes'}`);
    if (st.banks) parts.push(`${st.banks} ${st.banks === 1 ? 'bank' : 'banks'}`);
    const pay = payout('hoops', { score: st.score, baskets: st.baskets, bestStreak: st.bestStreak, won: duo ? (dr.w === null ? null : dr.w === me) : null });
    resultInfo = { ...st, newBest, best, ticketLines: pay.lines.map((l) => l.text), total: pay.total };
    let note;
    if (duo) {
      const mine = dr.sc[me];
      const theirs = dr.sc[1 - me];
      const word = dr.w === null ? 'DRAW' : dr.w === me ? 'WIN' : 'LOSE';
      resultInfo.score = mine;
      resultInfo.duo = { me: mine, other: theirs, verdict: word, ot: dr.ot };
      note = dr.w === null ? `A draw, ${mine} all${dr.ot > 0 ? ' after overtime' : ''}.` : `${dr.w === me ? 'You won' : 'You lost'}, ${mine} to ${theirs}${dr.ot > 0 ? ' after overtime' : ''}.`;
    } else {
      note = newBest ? 'A new high score on this device.' : `${verdict(st.score)} Best on this device: ${best}.`;
    }
    ticketWordNow = '';
    view.setDisplay(displayText({ ...resultInfo, ticketWord: ticketWord(0, false) }));
    result.show(`${NAME}: ${resultInfo.score} points${newBest ? ', a new best' : ''}. ${parts.join(', ')}. ${note}`);
    result.arm(false);
    hud.help('');
    helpKey = '';
    printDue = strip ? { total: pay.total, lines: pay.lines } : null;
    // the camera glides down to the machine's front; the tickets print when it gets there
    glideTo = 1;
    placeFront();
    if (reducedMotion) stepGlide(GLIDE_MS);
  }

  /** The display's ticket line: the count as it prints, then torn off. */
  function ticketWord(n, torn) {
    if (!resultInfo) return '';
    if (resultInfo.total === 0) return 'NO TICKETS';
    return `${n} ${n === 1 ? 'TICKET' : 'TICKETS'}${torn ? ' - TORN' : ''}`;
  }

  /** Follow the strip's own count line (the booth updates it as tickets print and tear) on the display. */
  function syncDisplay() {
    if (!overShown || !resultInfo || !strip || !strip.label) return;
    const t = strip.label.textContent || '';
    if (t === ticketWordNow) return;
    ticketWordNow = t;
    const m = /(\d+)/.exec(t);
    const n = m ? Number(m[1]) : 0;
    view.setDisplay(displayText({ ...resultInfo, ticketWord: ticketWord(n, /torn/i.test(t)) }));
  }

  function hideOver() {
    overAt = 0;
    overShown = false;
    newBest = false;
    printDue = null;
    resultInfo = null;
    if (strip) strip.clear();
    result.hide();
    view.setDisplay(null);
  }

  /** A new game on this machine: back to the coin, as Skee Ball does. The camera glides back up. */
  function restart() {
    if (duo) {
      // Either player's Play again, or the menu's New game: the table starts the game on both iPads and
      // `onTable('phase')` puts the machines back. A guest asks and waits a few ms for the host's word.
      cancelHolds();
      table.again();
      if (mode === 'guest' && table.phase !== 'attract') {
        starting = true;
        if (o.onNotice && (overShown || soloShown)) o.onNotice('Starting a new game');
        syncWait();
      }
      return;
    }
    cancelHolds();
    hideOver();
    mach.reset();
    view.resetMotion();
    hud.countdown('');
    flash = 0;
    glideTo = 0;
    if (reducedMotion || glide === 0) stepGlide(GLIDE_MS);
    placeHud();
  }

  // --- the coin ---------------------------------------------------------------------------------
  function dropCoin() {
    if (disposed || blockedNow || glide > 0) return false;
    if (duo) return !dip && !soloShown && table.coin();
    return mach.coin();
  }

  // --- stepping ---------------------------------------------------------------------------------
  let acc = 0;
  let lastNow = 0;
  let lastTick = performance.now();
  let blockedNow = false;

  /**
   * Steps the machine up to `now`. A frame makes up at most a quarter of a second (a tab that
   * wakes must not play seconds of the round, or the whole countdown, with nobody there); the
   * background tick makes up `MAX_CATCHUP_S`, so a hidden game still gets decided.
   */
  function advance(now, capS = MAX_CATCHUP_S) {
    const dt = lastNow ? Math.max(0, (now - lastNow) / 1000) : 0;
    lastNow = now;
    acc += Math.min(dt, capS);
    while (acc >= DT) {
      for (const m of machines) m.step();
      acc -= DT;
    }
  }

  /** How fast the fastest ball rolling on the ramp goes, 0..1: the rolling voice. */
  function rollLevel() {
    let top = 0;
    for (const b of mach.sim.balls) {
      if (b.st !== ST.FREE || b.y < geo.trayLen - 0.02) continue;
      if (b.z - floorZ(geo, b.y) > geo.ballR / geo.rampNz + 0.015) continue; // in the air
      const v = Math.hypot(b.vx, b.vy, b.vz);
      if (v > top) top = v;
    }
    return top < 0.05 ? 0 : Math.min(1, top / 1.6);
  }

  // --- drawing ----------------------------------------------------------------------------------
  const proxies = []; // what the view draws: the sim's balls, with held ones at the hand
  const proxiesFar = []; // two iPads: the same for the other player's machine
  for (let i = 0; i < mach.sim.balls.length; i++) {
    proxies.push({ id: 0, st: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, shot: 0 });
    proxiesFar.push({ id: 0, st: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, shot: 0 });
  }
  const model = {
    lane: null, balls: proxies, spinAngles: null, held: null, side, score: 0, timeLeftS: 0, hot: false, lit: false,
    phase: 'attract', countdown: 0, gate01: 0, gate: null, netKick: [], flashScore01: 0, otherScore: null,
    timeS: 0, reducedMotion, grabbable: [], front01: 0, dispK: 0.5, btnGlow: 0.3, btnPress: 0,
  };
  // Two iPads: the other player's machine as a model of its own (the far half of my screen).
  const farModel = {
    lane: null, balls: proxiesFar, spinAngles: null, held: null, side: 0, score: 0, timeLeftS: 0, hot: false, lit: false,
    phase: 'attract', countdown: 0, gate01: 0, gate: null, netKick: [], flashScore01: 0, otherScore: null,
    timeS: 0, reducedMotion, grabbable: [], front01: 0, dispK: 0.5, btnGlow: 0, btnPress: 0,
  };
  const nearPart = { model, cam: null, rect: rectNear, zone: 'near' };
  const farPart = { model: farModel, cam: null, rect: rectFar, zone: 'far' };
  let lastDrawMs = 0;
  let frameNow = 0;

  /** One machine as the view's model. `far`: the other player's (two iPads): no holds, nothing to grab. */
  function buildModel(now, m = mach, md = model, prox = proxies, far = false) {
    const r = m.round;
    const tick = m.tick;
    const balls = m.sim.balls;
    // The view draws one held ball (model.held); two hands hold two. So every ball goes in as a
    // free ball at its place, a held one at the hand and still (no spin while held).
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      const p = prox[i];
      p.id = b.id;
      const h = far ? null : m.held.get(b.id);
      if (h) {
        p.st = ST.FREE;
        p.x = h.x;
        p.y = h.y;
        p.z = h.z;
        p.vx = p.vy = p.vz = p.wx = p.wy = p.wz = 0;
        p.shot = 0;
      } else {
        p.st = b.st === ST.HELD ? ST.FREE : b.st;
        p.x = b.x;
        p.y = b.y;
        p.z = b.z;
        p.vx = b.vx;
        p.vy = b.vy;
        p.vz = b.vz;
        p.wx = b.wx;
        p.wy = b.wy;
        p.wz = b.wz;
        p.shot = b.shot;
      }
    }
    const st = m.stage;
    const quiet = overShown || st === 'over';
    md.lane = far ? laneFar : lane;
    md.side = duo ? (far ? 1 - me : me) : side;
    md.score = r.score;
    md.timeLeftS = r.timeLeftS(tick);
    md.hot = !quiet && r.hot(tick);
    md.lit = !quiet && r.lit && (st === 'play' || st === 'done' || st === 'wait');
    md.phase = st === 'over' || st === 'wait' ? 'done' : st;
    md.countdown = m.countdownNow();
    md.gate01 = m.gate01();
    md.gate = m.sim.gate;
    md.flashScore01 = quiet ? 0 : far ? farFlash : flash;
    if (duo && !soloShown) {
      // the front is only seen through the one-iPad scene (the result); each machine shows the other's score on its LED
      md.front01 = 0;
      md.dispK = 0.55;
      md.btnGlow = 0;
      md.btnPress = 0;
      md.otherScore = far ? mach.round.score : (ownHoop ? table.rep : table.far).round.score;
    } else {
      md.front01 = ease(glide);
      md.dispK = overShown ? 2.4 : 0.55;
      md.btnGlow = (overShown ? (result.locked ? 0.12 : 1.1) : 0.25) + (pressWhich === 'play' ? press * 1.5 : 0);
      md.btnPress = pressWhich === 'change' ? press * 2 : 0;
    }
    md.timeS = now / 1000;
    if (far) md.grabbable.length = 0;
    else m.sim.grabbable(md.grabbable);
    return md;
  }

  function drawDuo(now) {
    buildModel(now, mach, model, proxies, false);
    buildModel(now, table.far, farModel, proxiesFar, true);
    nearPart.cam = cam;
    farPart.cam = farCam;
    lastDrawMs = now;
    view.drawDuo([nearPart, farPart], now);
  }

  function draw(now) {
    if (!lane) return;
    if (duo && !soloShown && !ownHoop) return drawDuo(now);
    const md = buildModel(now);
    // The idle attract screen needs only the slow chase of the bulbs.
    if (md.phase === 'attract' && glide === glideTo && now - lastDrawMs < ATTRACT_FRAME_MS) return;
    lastDrawMs = now;
    view.draw(md, now);
  }

  /** One animation frame on two iPads: the table ticks always (the clock never pauses), then the picture. */
  function frameDuo(now, blocked) {
    if (blocked !== blockedNow) {
      blockedNow = !!blocked;
      if (blockedNow) cancelHolds(); // a menu cancels a hold and hides the coin; the clock runs on
      placeHud();
    }
    const wallDt = frameNow ? Math.min(100, now - frameNow) : 0;
    frameNow = now;
    table.tick(now);
    stepGlide(wallDt);
    stepDip(wallDt);
    if (press > 0) press = Math.max(0, press - wallDt / 260);
    flash = Math.max(0, flash - (wallDt / 1000) * 2.2);
    farFlash = Math.max(0, farFlash - (wallDt / 1000) * 2.2);
    sfx.roll(soloShown ? 0 : rollLevel());
    if (overAt && now >= overAt && !overShown && !dip) beginResult(false);
    if (duo && mode === 'host') sendTuning(now);
    syncStyle();
    if (coinWanted() !== coinWas) placeHud();
    syncWait();
    syncDisplay();
    syncHelp();
    draw(now);
  }

  layoutScene();

  // --- tuning -----------------------------------------------------------------------------------
  // Two iPads, the host: a slider's value is saved at once and sent when it has rested and the table is
  // between games (never with a ball in play, never while the result shows, which a new tuning would wipe).
  let tuneAt = 0; // when a tuning is due to go out, or 0
  function sendTuning(now) {
    if (!tuneAt || now < tuneAt) return;
    if (table.phase !== 'attract' || mach.stage !== 'attract' || table.calibOn) return; // held until the next attract
    tuneAt = 0;
    table.requestCfg(null, sanitizeTuning({ ...saved, ...overrides }));
  }

  function applyTuning() {
    const before = CAMERA_KEYS.map((k) => tune[k]).join();
    Object.assign(tune, sanitizeTuning({ ...saved, ...overrides }));
    for (const m of machines) m.setTuning(tune);
    for (const p of pointers.values()) p.thrower.setCamera(cam, geo, tune);
    if (CAMERA_KEYS.map((k) => tune[k]).join() !== before) layoutScene();
    view.invalidate();
  }

  sfx.arcade(true);
  placeHud();

  const play = {
    mode,
    machines,
    get sim() {
      return mach.sim;
    },
    get match() {
      return mach.match;
    },
    get lane() {
      return lane;
    },
    get cam() {
      return cam;
    },
    view,
    hud,
    sfx,
    canvasGL: glCanvas,
    /** The inputs to the machine, each stamped with the tick it took effect after. */
    get inputs() {
      return mach.inputs;
    },
    get stage() {
      return mach.stage;
    },
    get overShown() {
      return overShown;
    },
    get game() {
      return mach.round.stats();
    },
    get tuning() {
      return saved;
    },
    tuningMeta: TUNING_META,
    get calibOn() {
      return duo ? table.calibOn : false;
    },
    get lastTick() {
      return duo ? table.lastTick : lastTick;
    },
    table,
    get soloShown() {
      return soloShown;
    },
    get locked() {
      return result.locked;
    },
    /** The ticket strip of this player (dev page and tests: tear it with strip.collect()). */
    strip,
    get dipping() {
      return !!dip;
    },
    // the styles (CONTRACT-scenes.md section 7): two iPads only; one iPad has one way of playing and no row
    get styles() {
      return duo ? STYLES : undefined;
    },
    get styleLabel() {
      return duo ? STYLE_LABEL : undefined;
    },
    /** The style chosen (the host's). */
    get style() {
      return duo ? table.style : undefined;
    },
    /** The style on the screen now: the chosen one, or the one before it while a game is under way. */
    get styleShown() {
      return duo ? styleNow : undefined;
    },
    /**
     * Choose a style. Two iPads: the host decides and a guest asks the host, which tells both tables. Between games
     * (before the coin, on the result) it shows at once; during a game from the next one, and the line says so.
     * Returns a line for a toast, or '' when `i` is no style (or on one iPad).
     */
    setStyle(i) {
      const v = Number(i);
      if (!duo || !isStyle(v)) return '';
      const later = table.underWay;
      if (mode === 'host') {
        table.setStyle(v);
        saveJson(STYLE_KEY, v);
      } else if (!table.askStyle(v)) return '';
      return styleLine(v, later);
    },
    looks: LOOKS,
    lookLabel: 'Scene',
    get look() {
      return scene;
    },
    /**
     * Choose a scene (CONTRACT-scenes.md): 0 Classic, 1 Retro, 2 Cosmic. One iPad: applied at once and
     * saved. Two iPads: the host decides, and a guest asks the host, which tells both tables. Never
     * restarts the round. Returns the scene's name, or '' when `i` is no scene.
     */
    setLook(i) {
      const v = Number(i);
      if (!isScene(v)) return '';
      if (!duo) applyScene(v, true);
      else if (mode === 'host') table.setLook(v); // applies here through the table's 'look'
      else if (!table.askLook(v)) return '';
      return LOOKS[v];
    },
    /** One iPad: the cabinet's colour, red (0) or blue (1) (kept from before the scenes: no menu row). */
    get side() {
      return side;
    },
    setSide(i) {
      const v = Number(i) === 1 ? 1 : 0;
      if (duo) return side;
      side = v;
      saveJson(SIDE_KEY, v);
      for (const m of machines) m.side = v;
      view.setSide(v);
      return side;
    },

    /** One animation frame. `blocked`: a menu or sheet is open; the clock waits (one iPad). */
    frame(now, blocked) {
      if (disposed) return;
      clockMs = now;
      if (duo) return frameDuo(now, blocked);
      lastTick = now;
      if (blocked !== blockedNow) {
        blockedNow = !!blocked;
        if (blockedNow) cancelHolds();
        placeHud();
      }
      const wallDt = frameNow ? Math.min(100, now - frameNow) : 0;
      frameNow = now;
      stepGlide(wallDt);
      if (press > 0) press = Math.max(0, press - wallDt / 260);
      if (blockedNow) {
        lastNow = now; // the clock waits while the menu is open
        sfx.roll(0);
      } else {
        const dtS = lastNow ? Math.min(0.1, (now - lastNow) / 1000) : 0;
        advance(now, 0.25);
        flash = Math.max(0, flash - dtS * 2.2);
        sfx.roll(rollLevel());
      }
      if (overAt && now >= overAt && !overShown) showOver();
      syncDisplay();
      syncHelp();
      draw(now);
    },

    /** Keeps the game deciding while the tab is hidden and frames have stopped. */
    backgroundTick(now) {
      if (disposed) return;
      sfx.roll(0);
      if (duo) {
        // The clock never pauses on two iPads; a hidden tab catches its ticks up here (and in its next frame).
        clockMs = now;
        table.tick(now);
        if (overAt && now >= overAt && !overShown && !dip) beginResult(true);
        return;
      }
      // The menu or the Tuning panel was open when the tab was hidden: the clock stays paused.
      if (blockedNow) {
        lastNow = now;
        return;
      }
      clockMs = now;
      lastTick = now;
      advance(now);
      if (overAt && now >= overAt && !overShown) showOver();
    },

    resize(w, h, ratio, cfg) {
      viewW = w;
      viewH = h;
      pixelRatio = ratio;
      cancelHolds();
      // the host's screen is the room's world: a new size is a new `cfg` for the guest too
      if (duo && mode === 'host' && cfg) table.requestCfg(cfg, null);
      layoutScene();
    },

    restart,

    /** A slider moved: saved and applied at once (one iPad, so mid-round is fine). */
    setTuning(next) {
      if (mode === 'guest') return; // a guest plays on the host's tuning
      saved = sanitizeTuning(next);
      saveJson(TUNING_KEY, saved);
      if (duo) {
        tuneAt = clockMs + 400; // the slider rests, then it goes to both iPads between games
        return;
      }
      applyTuning();
    },
    resetTuning() {
      play.setTuning({ ...TUNING });
    },
    /** Two iPads only: the host's world (the gap slider). Nothing to do on one. */
    requestCfg(cfg) {
      if (duo && mode === 'host') table.requestCfg(cfg, null);
    },
    setCalib(on) {
      if (duo) table.setCalib(on);
    },

    get underWay() {
      if (duo) return table.phase === 'round';
      const st = mach.stage;
      // The beat between the last ball settling and the card counts too: the best score and the
      // tickets are written when the card shows, so leaving then must ask first.
      return st === 'coin' || st === 'countdown' || st === 'play' || st === 'done' || (st === 'over' && !overShown);
    },

    onMessage: (msg) => (duo ? table.onMessage(msg) : undefined),
    onPeer: (ev) => (duo ? table.onPeer(ev) : undefined),
    sync: () => (duo ? table.sync() : undefined),
    resync: () => (duo ? table.resync() : undefined),
    applyState: (msg) => (duo ? table.applyState(msg) : undefined),

    clearBest() {
      best = 0;
      newBest = false;
      saveJson(BEST_KEY, null);
      showBest();
    },
    get best() {
      return best;
    },

    /** For the console and tests: drop the coin without a finger. */
    coin: () => dropCoin(),
    /** For the console and tests: a machine point on screen (CSS px). */
    toScreen: (x, y, z) => toScreen(x, y, z),
    /** The result at the machine's front: 0 the shooter's view .. 1 at the front (38.3). */
    get glide() {
      return glide;
    },
    result,

    dispose() {
      if (disposed) return;
      disposed = true;
      cancelHolds();
      if (table) table.dispose();
      if (offLock) offLock();
      if (tixWait) tixWait.dispose();
      glCanvas.removeEventListener('pointerdown', onDown);
      glCanvas.removeEventListener('pointermove', onMove);
      glCanvas.removeEventListener('pointerup', onUp);
      glCanvas.removeEventListener('pointercancel', onCancel);
      glCanvas.removeEventListener('lostpointercapture', onCancel);
      glCanvas.removeEventListener('contextmenu', noMenu);
      sfx.roll(0);
      sfx.arcade(false);
      sfx.dispose();
      if (strip) strip.dispose();
      result.dispose();
      hud.dispose();
      view.dispose();
      // The kit frees what it made but keeps the context; let it go now (a page may only hold a
      // few WebGL contexts, and a game is started many times).
      try {
        const gl = glCanvas.getContext('webgl2');
        const lose = gl && gl.getExtension('WEBGL_lose_context');
        if (lose) lose.loseContext();
      } catch {
        /* already gone */
      }
      glCanvas.width = 1;
      glCanvas.height = 1;
      glCanvas.remove();
    },
  };
  return play;
}
