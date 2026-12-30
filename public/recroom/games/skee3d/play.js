// Skee Ball in 3D: the runner. One device, one player, nine balls, on the machine built in tuning.js,
// sim.js, rules.js, throw.js and view.js. Run from main.js (`RUNNERS`, behind the "Machine: Classic | 3D"
// switch) or dev/skee3d.html. The same `o` and the same returned object as games/hoops/play.js, so
// main.js treats it alike. See docs/rec-room/CONTRACT-skee3d.md sections 0, 7 and 8.
//
// The flow. The game starts ready: a ball in the hand. A flick (throw.js) rolls it (sim.js); it rolls,
// hops, lands and either drops in a ring (rules.onDrop: the ring's trim lights, the score counts up on
// the hood and on the HUD, a sound) or comes back (rules.onBack: the same ball returns to the hand with
// a short line). The next ball comes to the hand from the rack and can be picked up at once. The last
// ball is played with the room dimmed. A 100 gets a light show, a bigger bell and a slow-motion replay
// from a cinematic camera (replay.js). After the ninth ball has dropped the camera glides to the
// machine's front (as games/hoops/play.js), the result is on the front's display, the tickets print from
// its dispenser, and invisible real buttons lie over the 3D PLAY AGAIN and LEAVE.
//
// Views: 'stand' (the default), 'top', 'ball' (the throw is made from the stand camera, then the camera
// rides behind the ball and eases back when it has dropped). The view is saved in `recRoom.skee3d.view`.
// The sim runs in whole 1/240 s steps counted from the wall clock; the camera, the glide and the calls
// run in wall time. A menu that is open pauses all of it.

import { TUNING_META, sanitizeTuning, geometry } from './tuning.js';
import { VIEWS, soloWorld, viewCamera, ballCamera, blendCamera, project } from './camera.js';
import { createSim, DT } from './sim.js';
import { pocketValue } from '../alley/rules.js';
import { createGame, readBest, saveBest, forgetMemBest, BEST_KEY } from './rules.js';
import { createThrow } from './throw.js';
import { createView, lookCamera } from './view.js';
import { createLights } from './lights.js';
import { frontPose, glideCamera, slotPoint, buttonFace, faceRect, displayText, ease, FRONT, PAPER_SCALE } from './front.js';
import { createRecorder, planReplay, replayShot, exitShot, REPLAY } from './replay.js';
import { createSkeeHud } from './hud.js';
import { createAlleySounds } from '../alley/sounds.js';
import { NAME, TICKET_TITLE } from '../alley/name.js';
import { createFrontResult } from '../hoops/result.js';
import { createDuoPlay } from './playduo.js';
import { LOOKS, cleanLook } from './theme.js';

export const VIEW_KEY = 'recRoom.skee3d.view';
export const TUNING_KEY = 'recRoom.skee3d.tuning';
const GLIDE_MS = 1400; // the camera's glide down to the machine's front, and back
const VIEW_BLEND_S = 0.5; // a change of view
const NEXT_S = 0.45; // after a ball has dropped or come back: the next one comes to the hand
const HAND_S = 0.3; // a ball's way from the rack to the hand
const REPLAY_DELAY_S = 0.7; // a 100's lights get this long before the replay cuts in
const OVER_BEAT_S = 1.1; // after the ninth drop: a beat, then the glide
const COUNT_STEP_S = 0.05; // the hood's score counts up ten points every 50 ms
const MAX_FRAME_S = 0.25; // the most sim time made up in one frame
const MAX_BG_S = 3; // and by the background tick (a hidden tab still plays its ball out)
const DEG = Math.PI / 180;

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

/** The view saved on this device ('stand' when none, and never 'ball' with reduced motion). */
export function loadView(reduced = false) {
  const v = loadJson(VIEW_KEY);
  return VIEWS.includes(v) && !(reduced && v === 'ball') ? v : 'stand';
}

/** A camera copy (the camera.js way: a blend at t = 0). */
const copyCam = (a, out) => blendCamera(a, a, 0, out || {});

/**
 * @param {object} o the options main.js's startRunner builds (only the one-iPad ones are used)
 * @param {HTMLCanvasElement} o.canvas the shell's 2D canvas (cleared and left alone)
 * @param {CanvasRenderingContext2D} o.ctx
 * @param {number} o.cw @param {number} o.ch @param {number} o.dpr
 * @param {() => void} o.onLeave
 * @param {object} [o.audio] the shell's audio (this game plays into `audio.output`)
 * @param {object} [o.tickets] the ticket booth (tickets/booth.js)
 * @param {(text: string) => void} [o.onNotice]
 * @param {number} [o.look] the scene to start in (theme.js LOOKS; anything but 0 or 1: Classic)
 * @param {object} [o.tuningOverrides] dev only: values laid over the saved tuning, not saved
 * @param {number} [o.seed] dev only: the sim's seed
 */
export function createPlay(o) {
  // Two iPads: one machine across both screens (playduo.js, CONTRACT-skee3d.md section 10). One iPad is below, unchanged.
  if (o && (o.mode === 'host' || o.mode === 'guest')) return createDuoPlay(o);
  const { canvas, ctx, onLeave } = o;
  const mode = 'solo';
  let viewW = o.cw;
  let viewH = o.ch;
  let pixelRatio = o.dpr;
  let disposed = false;
  let saved = sanitizeTuning(loadJson(TUNING_KEY));
  const overrides = o.tuningOverrides && typeof o.tuningOverrides === 'object' ? o.tuningOverrides : null;
  // The cabinet is as tall as the front's drawing (front.js FRONT.z0), whatever the tuning says: the paper needs the face to hang down.
  const tune = { ...sanitizeTuning({ ...saved, ...overrides }), floorDrop: -FRONT.z0 };
  const geo = geometry(tune);
  const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const sfx = createAlleySounds(o.audio || { output: null });

  // The shell's canvas is cleared and left alone; the machine draws on its own WebGL canvas, above the
  // shell's and under the HUD, menus, toasts, the tickets booth and the paper.
  try {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  } catch {
    /* no 2D context: nothing to clear */
  }
  const glCanvas = document.createElement('canvas');
  glCanvas.className = 'skee3d-gl';
  glCanvas.setAttribute('aria-label', 'The Skee Ball machine');
  glCanvas.style.cssText = 'position:fixed;left:0;top:0;z-index:0;display:block;touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;';
  if (canvas && canvas.parentNode) canvas.after(glCanvas);
  else document.body.prepend(glCanvas);

  let look = cleanLook(o.look); // the scene (theme.js LOOKS)
  let view;
  try {
    view = createView({ canvas: glCanvas, geo, tuning: tune, scene: look, onSceneFail });
  } catch (err) {
    glCanvas.remove(); // no WebGL2: do not leave a canvas over the lobby
    throw err;
  }
  const lights = createLights({ geo });
  view.setLights(lights);
  /** Cosmic could not be loaded or built: the machine stays Classic. */
  function onSceneFail() {
    if (disposed) return;
    look = 0;
    hud.setLook(0);
    if (o.onNotice) o.onNotice('Cosmic did not load. The scene stays Classic.');
  }
  const sim = createSim({ geo, tuning: tune, seed: o.seed != null ? o.seed : (Date.now() ^ 0x5bd1e995) >>> 0 });
  let rules = createGame();
  const rec = createRecorder(12);
  let best = readBest();
  let newBest = false;
  const r = geo.ballR;

  // --- cameras ---------------------------------------------------------------------------------
  let world = null;
  let standCam = null;
  let topCam = null;
  let frontAt = null;
  let viewKind = loadView(reducedMotion);
  const drawn = copyCam(viewCamera('stand', soloWorld(viewH, viewW), geo)); // what the view draws this frame
  const chaseCam = {};
  let chaseOn = false;
  let chaseFresh = false;
  let chaseIdle = 0;
  const replayCam = lookCamera([0, 0, 1], [0, 1, 0], viewW, viewH, 60);
  const liveBall = { p: null, v: null, live: false };
  let blend = null; // { from, t, dur }: a change of camera, blended
  const blendOut = {};

  const holdCam = () => (viewKind === 'top' ? topCam : standCam); // the camera the finger throws in
  const th = createThrow({ world: soloWorld(viewH, viewW), geo, tuning: tune });

  function offsets(out) {
    const k = viewH / world.L;
    out.k = k;
    out.x = (viewW - world.W * k) / 2;
    out.y = (viewH - world.L * k) / 2;
    return out;
  }
  const off = { k: 1, x: 0, y: 0 };
  const sp = { u: 0, v: 0, d: 0 };
  /** A machine point to screen CSS px through a camera. */
  function toScreenWith(c, x, y, z, out = { x: 0, y: 0 }) {
    project(c, x, y, z, sp);
    out.x = off.x + off.k * sp.u;
    out.y = off.y + off.k * sp.v;
    return out;
  }
  const toScreen = (x, y, z, out) => toScreenWith(drawn, x, y, z, out);
  let warmed = false;

  function layout() {
    world = soloWorld(viewH, viewW);
    offsets(off);
    standCam = viewCamera('stand', world, geo);
    topCam = viewCamera('top', world, geo);
    frontAt = frontPose(world, geo);
    view.resize(viewW, viewH, pixelRatio);
    th.setView(viewKind === 'top' ? 'top' : viewKind, holdCam(), world);
    if (!chaseOn && !replayRun && glide === 0) copyCam(holdCam(), drawn);
    blend = null;
    placeFront();
  }

  // --- the glide to the machine's front (as games/hoops/play.js) ---------------------------------
  let glide = 0; // 0 the player's camera, 1 the machine's front
  let glideTo = 0;
  const glideFrom = {};
  let printDue = null;
  let overShown = false;
  const strip = o.tickets ? o.tickets.strip(o.tickets.whoOf(0, 0) || 'me', { title: TICKET_TITLE, paper: 'buff', kind: 'paper' }) : null;
  const result = createFrontResult({
    strip,
    onAgain: () => restart(),
    onLeave: () => onLeave && onLeave(),
    onPress: (which) => {
      press = 1;
      pressWhich = which;
    },
  });
  result.leaveBtn.textContent = 'Leave';
  result.leaveBtn.setAttribute('aria-label', 'Leave');
  let press = 0;
  let pressWhich = '';
  let locked = false;
  let offLock = null;
  if (o.tickets && typeof o.tickets.onLock === 'function') {
    locked = !!o.tickets.locked;
    offLock = o.tickets.onLock((l) => {
      locked = !!l;
      applyLock();
    });
  }
  function applyLock() {
    result.againBtn.disabled = locked;
    result.leaveBtn.disabled = locked;
  }
  applyLock();

  function placeFront() {
    if (!overShown || !frontAt || !world) return;
    result.place({ play: faceRect(drawn, buttonFace('play'), viewW, viewH), change: faceRect(drawn, buttonFace('leave'), viewW, viewH) });
    layoutStrip();
  }

  /** Where the paper leaves the dispenser, for the booth (its first layout is costly: also done early, in `warm`). */
  function layoutStrip() {
    if (strip && typeof strip.layout === 'function' && frontAt) {
      const sl = slotPoint();
      const mid = toScreenWith(frontAt, 0, sl.y, sl.z);
      const l = toScreenWith(frontAt, -sl.w / 2, sl.y, sl.z);
      const rr = toScreenWith(frontAt, sl.w / 2, sl.y, sl.z);
      const floor = toScreenWith(frontAt, 0, FRONT.y, FRONT.z0);
      const half = Math.min(viewW / 2, Math.max(150, (rr.x - l.x) * 4.5));
      const x0 = Math.max(0, mid.x - half);
      const y0 = Math.max(0, mid.y - 12);
      strip.layout({
        vw: viewW,
        vh: viewH,
        dpr: pixelRatio,
        slot: { x: mid.x, y: mid.y, w: (rr.x - l.x) * PAPER_SCALE },
        floorPx: floor.y,
        floor: 'carpet',
        box: { x: x0, y: y0, w: Math.min(viewW - x0, 2 * half), h: viewH - y0 },
      });
    }
  }

  function stepGlide(dt) {
    if (glide === glideTo) return;
    const step = reducedMotion ? 1 : (dt * 1000) / GLIDE_MS;
    glide = glideTo > glide ? Math.min(glideTo, glide + step) : Math.max(glideTo, glide - step);
    if (glide === 1 && glideTo === 1) {
      glideCamera(glideFrom, frontAt, 1, drawn);
      placeFront();
      arrived();
    } else if (glide === 0) {
      copyCam(holdCam(), drawn);
      hud.showPlate(true);
      hud.showView(true);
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

  // --- the HUD -----------------------------------------------------------------------------------
  const VIEW_LIST = reducedMotion ? VIEWS.filter((v) => v !== 'ball') : VIEWS;
  const hud = createSkeeHud({ onView: () => cycleView(), reducedMotion });
  hud.setLook(look);
  hud.showPlate(true);
  hud.showView(true);
  hud.setView(viewKind);
  hud.layer.querySelector('.sk-view-tag').classList.remove('on');

  const tmpA = { x: 0, y: 0 };
  /** Screen y of a point on the lane (a notice sits there, between the hand and the board). */
  const laneY = (y) => toScreenWith(holdCam(), 0, y, 0, tmpA).y;
  function say(text, warn = false) {
    hud.notice(text, Math.min(viewH - 110, laneY(1.15)), warn);
  }
  function ringScreen(id, out) {
    const rg = geo.rings.find((q) => q.id === id) || geo.rings[0];
    const w = geo.fromBoard(rg.c[0], rg.c[1], 0.03, [0, 0, 0]);
    return toScreenWith(viewKind === 'top' ? topCam : standCam, w[0], w[1], w[2], out);
  }

  // --- delayed things, in wall time (a menu pauses them; a restart drops them) ---------------------
  let queue = [];
  const later = (sec, fn) => queue.push({ t: sec, fn });
  function runQueue(dt) {
    if (!queue.length) return;
    const due = [];
    for (const q of queue) q.t -= dt;
    queue = queue.filter((q) => {
      if (q.t > 0) return true;
      due.push(q);
      return false;
    });
    for (const q of due) if (!disposed) q.fn();
  }

  // --- the game ------------------------------------------------------------------------------------
  let handReady = true; // a ball is in the hand and may be picked up
  let handAnim = 1; // 0..1: the ball's way from the rack to the hand
  let ballNo = 0; // the wood of the ball in play
  let hideSim = false; // the sim's ball is not drawn (a replay shows it)
  let rollIsGutter = false;
  let shownScore = 0;
  let countAcc = 0;
  let epoch = 0;
  let hotCalled = false;
  let acc = 0; // wall time not yet turned into sim steps
  let simBusy = false; // a ball is in play (rolling, or sinking into its hole)
  const handQ = [0.13, 0.52, -0.2, 0.82];
  const poolP = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const poolQ = [[0, 0, 0, 1], [0, 0, 0, 1], [0, 0, 0, 1]];
  const sceneBalls = [];
  const scene = { balls: sceneBalls, waiting: 8, score: 0, ballsLeft: 9, time: 0, front: 0, locked: false, dispK: 0.55, btnGlow: 0.3 };
  const ball3 = [{ p: poolP[0], q: poolQ[0], wood: 0 }, { p: poolP[1], q: poolQ[1], wood: 0 }];

  const lv = (v, full) => Math.max(0.05, Math.min(1, v / full));

  /** A launch (from the flick or a test) becomes a ball in play. */
  function release(launch) {
    if (!handReady || sim.live || !launch) return false;
    if (!rules.onRoll()) return false;
    rec.reset();
    if (!sim.roll(launch)) {
      rules.onBack();
      return false;
    }
    ballNo = rules.played - 1;
    handReady = false;
    hideSim = false;
    simBusy = true;
    rollIsGutter = false;
    acc = 0;
    rec.push(sim.ball.p, sim.ball.q);
    if (viewKind === 'ball' && !reducedMotion) {
      chaseOn = true;
      chaseFresh = true;
      chaseIdle = 0;
    }
    sfx.set(lv(Math.hypot(launch.vel[0], launch.vel[1]), 6));
    hud.setBalls(rules.left);
    return true;
  }

  function nextBall() {
    if (rules.over || disposed) return;
    sim.clearBall();
    simBusy = false;
    hideSim = false;
    handReady = true;
    handAnim = reducedMotion ? 1 : 0;
    ballNo = rules.played;
    lights.dimRoom(rules.left === 1);
    if (!reducedMotion) sfx.ballDown();
    hud.setBalls(rules.left);
  }

  const results = []; // how each ball ended: { t: 'drop' | 'back', ring, value, speed } (for tests and the console)

  function onDrop(e) {
    const pays = pocketValue(e.value, ballNo + 1, rules.balls, look); // the sun's pockets pay double
    results.push({ t: 'drop', ring: e.ring, value: e.value, pays });
    const res = rules.onDrop(e.value, pays);
    rec.markNow();
    lights.ring(e.ring);
    view.drop(e.ring, e.value, ballNo);
    sfx.drop(e.value);
    hud.setBalls(rules.left);
    hud.setRun(res.run);
    const delayPop = viewKind === 'ball' ? 0.55 : 0;
    const ep = epoch;
    later(delayPop, () => {
      if (ep !== epoch) return;
      const p = ringScreen(e.ring, { x: 0, y: 0 });
      hud.pop(`+${pays}`, p.x, p.y - 8, pays >= 100 ? 'big' : '');
    });
    if (res.bonus > 0) {
      const first = res.bonus === 3;
      later(delayPop + 0.2, () => {
        if (ep !== epoch) return;
        if (first) {
          // on the lane between the hand and the board: not over the rings
          const p = toScreenWith(holdCam(), 0, 1.45, 0);
          hud.hot('HOT HAND', `+${res.bonus} tickets`, p.x, p.y);
          lights.marquee('race', 2.2);
          sfx.bell('fifty');
          hotCalled = true;
        } else {
          const p = toScreenWith(holdCam(), 0, 1.25, 0);
          hud.pop(`+${res.bonus} tickets`, p.x, p.y, 'small');
          sfx.ratchet();
        }
      });
    }
    if (e.value >= 100) {
      if (!reducedMotion) lights.show100();
      else lights.ring('c100l');
      sfx.bell('hundred');
    } else if (e.value >= 50) sfx.bell('fifty');
    hud.announce(`${pays} points. Score ${rules.score}.${res.bonus ? ` ${res.bonus} bonus tickets.` : ''}`);
    // what comes next
    if (rules.over) lights.dimRoom(false);
    if (e.value >= 100 && !reducedMotion && rec.count >= 12) {
      later(REPLAY_DELAY_S, () => {
        if (ep !== epoch) return;
        const plan = planReplay(rec, geo); // the ball has had time to sink: the replay runs on past the drop
        if (plan) startReplay(plan);
        else flow(0.3);
      });
    } else flow(rules.over ? OVER_BEAT_S : NEXT_S);
  }

  /** After a ball: the next one to the hand, or (the ninth) the glide to the front. */
  function flow(sec) {
    const ep = epoch;
    if (rules.over) later(sec, () => ep === epoch && beginOver());
    else later(sec, () => ep === epoch && nextBall());
  }

  function onBack() {
    results.push({ t: 'back', ring: null, value: null });
    rules.onBack();
    hud.setBalls(rules.left);
    const ep = epoch;
    say(rollIsGutter ? 'Into the gutter. Roll it again.' : 'Short. Roll it again.');
    later(NEXT_S + 0.15, () => ep === epoch && nextBall());
  }

  function handle(e) {
    switch (e.t) {
      case 'rail':
        sfx.rail(lv(e.speed, 3));
        break;
      case 'hop':
        sfx.thump(lv(e.speed, 5));
        break;
      case 'land':
        sfx.land(lv(e.speed, 4));
        break;
      case 'rim':
        sfx.clack(lv(e.speed, 3), 0.5);
        break;
      case 'wall':
        sfx.knock(lv(e.speed, 3));
        break;
      case 'net':
        sfx.net(lv(e.speed, 4));
        break;
      case 'drop':
        onDrop(e);
        break;
      case 'back':
        if (e.p && e.p[1] > geo.hop.y1 - 0.02) {
          rollIsGutter = true;
          sfx.gutter();
        } else sfx.back();
        onBack();
        break;
      default:
    }
  }

  /** One fixed sim step, recorded. */
  function tick() {
    const evs = sim.step(DT);
    const b = sim.ball;
    if (b && !sim.settled) rec.push(b.p, b.q);
    for (let i = 0; i < evs.length; i++) handle(evs[i]);
    if (!sim.ball || sim.settled) simBusy = false;
  }

  function simulate(dt, cap) {
    if (!simBusy || !sim.ball) return;
    acc += Math.min(dt, cap);
    let n = 0;
    while (acc >= DT && n++ < 7200) {
      acc -= DT;
      tick();
      if (!simBusy) {
        acc = 0;
        break;
      }
    }
  }

  // --- the replay of a 100 -----------------------------------------------------------------------
  let replayRun = null; // { plan, t }
  let exitRun = null; // { t }: the camera's way back from the replay
  const exitFrom = { eye: [0, 0, 0], target: [0, 0, 0], fov: 60 };
  const exitCamShot = { eye: [0, 0, 0], target: [0, 0, 0], fov: 60 };
  const exitCam = lookCamera([0, 0, 1], [0, 1, 0], 100, 100, 60);
  let replayQ = [0, 0, 0, 1];
  const replayP = [0, 0, 0];
  const shot = { eye: [0, 0, 0], target: [0, 0, 0], fov: 60 };

  function startReplay(plan) {
    replayRun = { plan, t: 0 };
    exitRun = null;
    hideSim = true;
    startBlend(REPLAY.blendIn);
    hud.replay(true);
    hud.showPlate(false);
    hud.showView(false);
    cancelHold();
  }

  function endReplay() {
    if (!replayRun) return;
    // the way out starts from the replay's last shot
    exitFrom.eye = shot.eye.slice();
    exitFrom.target = shot.target.slice();
    exitFrom.fov = shot.fov;
    replayRun = null;
    hud.replay(false);
    hud.showPlate(true);
    hud.showView(true);
    exitRun = reducedMotion ? null : { t: 0 };
    flow(rules.over ? REPLAY.blendOut + 0.1 : 0.15);
  }

  // --- views -------------------------------------------------------------------------------------
  function startBlend(dur, fromCam) {
    if (reducedMotion) {
      blend = null;
      return;
    }
    blend = { from: copyCam(fromCam || drawn, {}), t: 0, dur };
  }

  function setViewKind(next, save = true) {
    if (!VIEW_LIST.includes(next) || next === viewKind) return;
    if (!replayRun) startBlend(VIEW_BLEND_S);
    viewKind = next;
    if (next !== 'ball') chaseOn = false;
    th.setView(viewKind, holdCam(), world);
    hud.setView(viewKind);
    if (save) saveJson(VIEW_KEY, viewKind);
  }

  function cycleView() {
    if (disposed || overShown || replayRun || exitRun || glide > 0) return;
    const i = VIEW_LIST.indexOf(viewKind);
    sfx.button();
    setViewKind(VIEW_LIST[(i + 1) % VIEW_LIST.length]);
  }

  function updateCamera(dt) {
    let tgt;
    if (replayRun) {
      const s = Math.min(1, replayRun.t / replayRun.plan.dur);
      replayShot(rec, replayRun.plan, geo, s, shot);
      lookCamera(shot.eye, shot.target, world.W, world.L, shot.fov, replayCam);
      tgt = replayCam;
    } else if (exitRun) {
      exitRun.t += dt / REPLAY.blendOut;
      const t = Math.min(1, exitRun.t);
      exitShot(exitFrom, holdCam(), t, exitCamShot);
      lookCamera(exitCamShot.eye, exitCamShot.target, world.W, world.L, exitCamShot.fov, exitCam);
      // the last of it blends into the real camera (a look-at has no lens shift)
      blendCamera(exitCam, holdCam(), ease(Math.max(0, (t - 0.55) / 0.45)), exitCam);
      if (exitRun.t >= 1) exitRun = null;
      tgt = exitCam;
    } else if (chaseOn) {
      const b = sim.ball;
      liveBall.p = b ? b.p : null;
      liveBall.v = b ? b.v : null;
      liveBall.live = !!b && sim.live;
      ballCamera(world, geo, liveBall.live ? liveBall : null, chaseFresh ? standCam : chaseCam, dt, chaseCam);
      chaseFresh = false;
      chaseIdle = liveBall.live ? 0 : chaseIdle + dt;
      tgt = chaseCam;
      // The ball has dropped: the camera eases back, and after half a second the stand view takes
      // over with a short blend, so the next ball is not kept waiting for a critically damped tail.
      if (!liveBall.live && (chaseCam.settled || chaseIdle > 0.5)) {
        startBlend(0.3, chaseCam);
        chaseOn = false;
        tgt = holdCam();
      }
    } else tgt = holdCam();
    if (blend) {
      blend.t += dt / blend.dur;
      if (blend.t >= 1) {
        blend = null;
        copyCam(tgt, drawn);
      } else blendCamera(blend.from, tgt, ease(blend.t), drawn);
    } else copyCam(tgt, drawn);
    if (glide > 0) glideCamera(glideFrom, frontAt, glide, drawn);
  }

  // --- the result --------------------------------------------------------------------------------
  function verdict(s) {
    if (s >= 300) return 'A record kind of game.';
    if (s >= 200) return 'A very good game.';
    if (s >= 120) return 'A solid game.';
    return 'Nine balls, nine rolls.';
  }

  function beginOver() {
    if (overShown || disposed) return;
    overShown = true;
    cancelHold();
    chaseOn = false;
    blend = null;
    hud.clear();
    hud.showPlate(false);
    hud.showView(false);
    lights.dimRoom(false);
    const score = rules.score;
    newBest = saveBest(score);
    best = readBest();
    if (newBest) sfx.bell('best');
    const pay = rules.payout();
    const sub = newBest ? 'A new high score on this iPad.' : `${verdict(score)} Best on this iPad: ${best}.`;
    const lines = [`${pay.total} ${pay.total === 1 ? 'ticket' : 'tickets'}`, pay.lines.map((l) => l.text).join(' + ')];
    view.setDisplay(displayText({ headline: `${NAME} ${score}`, sub, lines }));
    result.show(`${NAME}: ${score} points${newBest ? ', a new best' : ''}. ${sub} ${pay.total} tickets: ${pay.lines.map((l) => l.text).join(', ')}.`);
    result.arm(false);
    printDue = strip ? { total: pay.total, lines: pay.lines } : null;
    copyCam(holdCam(), glideFrom);
    glideTo = 1;
    placeFront();
    if (reducedMotion) stepGlide(GLIDE_MS / 1000);
  }

  function hideOver() {
    overShown = false;
    newBest = false;
    printDue = null;
    if (strip) strip.clear();
    result.hide();
    view.setDisplay(null);
  }

  /** A new game: the ball back in the hand, the camera glides back to the player's. */
  function restart() {
    if (disposed) return;
    epoch++;
    queue = [];
    cancelHold();
    hideOver();
    replayRun = null;
    exitRun = null;
    chaseOn = false;
    blend = null;
    sim.clearBall();
    simBusy = false;
    acc = 0;
    rules = createGame();
    rec.reset();
    view.clearFx();
    lights.reset();
    lights.dimRoom(false);
    shownScore = 0;
    countAcc = 0;
    hotCalled = false;
    handReady = true;
    handAnim = 1;
    ballNo = 0;
    hideSim = false;
    hud.clear();
    hud.setScore(0);
    hud.setBalls(rules.left);
    hud.enableView(true);
    hud.announce('New game. Nine balls.');
    glideTo = 0;
    if (reducedMotion || glide === 0) {
      glide = 0;
      copyCam(holdCam(), drawn);
      hud.showPlate(true);
      hud.showView(true);
    }
  }

  // --- input -------------------------------------------------------------------------------------
  let pointerId = null;
  let blockedNow = false;
  const pic = { x: 0, y: 0 };

  function toPicture(e, out) {
    const rc = glCanvas.getBoundingClientRect();
    out.x = (e.clientX - rc.left - off.x) / off.k;
    out.y = (e.clientY - rc.top - off.y) / off.k;
    return out;
  }

  const canPick = () => handReady && !blockedNow && !overShown && !replayRun && !exitRun && glide === 0 && (!blend || blend.t >= 0.8) && !chaseOn && !disposed;

  function cancelHold() {
    if (pointerId != null) {
      pointerId = null;
    }
    th.cancel();
    hud.foul(false);
  }

  const onDown = (e) => {
    e.preventDefault();
    if (replayRun) {
      endReplay();
      return;
    }
    if (pointerId != null || !canPick()) return;
    toPicture(e, pic);
    if (!th.down(pic.x, pic.y, e.timeStamp)) return;
    pointerId = e.pointerId;
    try {
      glCanvas.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic */
    }
  };
  const onMove = (e) => {
    if (e.pointerId !== pointerId) return;
    e.preventDefault();
    const co = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
    const list = co && co.length ? co : [e];
    for (const c of list) {
      toPicture(c, pic);
      th.move(pic.x, pic.y, c.timeStamp || e.timeStamp);
    }
  };
  const onUp = (e) => {
    if (e.pointerId !== pointerId) return;
    e.preventDefault();
    pointerId = null;
    toPicture(e, pic);
    const launch = th.up(pic.x, pic.y, e.timeStamp);
    hud.foul(false);
    try {
      glCanvas.releasePointerCapture(e.pointerId);
    } catch {
      /* released */
    }
    if (launch) {
      if (!release(launch)) say('Roll it again.');
      return;
    }
    const why = th.reason;
    if (why === 'foul') {
      sfx.knock(0.4);
      say('Foul. Let go before the line.', true);
    } else if (why === 'direction') say('Roll it up the lane.');
    else if (why === 'slow') say('Flick it up the lane.');
  };
  const onCancel = (e) => {
    if (e.pointerId !== pointerId) return;
    cancelHold();
  };
  glCanvas.addEventListener('pointerdown', onDown);
  glCanvas.addEventListener('pointermove', onMove);
  glCanvas.addEventListener('pointerup', onUp);
  glCanvas.addEventListener('pointercancel', onCancel);
  glCanvas.addEventListener('lostpointercapture', onCancel);
  const noMenu = (e) => e.preventDefault();
  glCanvas.addEventListener('contextmenu', noMenu);

  // --- drawing -----------------------------------------------------------------------------------
  const pose = { p: [0, 0, 0], q: [0, 0, 0, 1] };
  const hop = [0, 0, 0];

  /** The sim's ball between its last two steps. */
  function simPose(out) {
    const b = sim.ball;
    const a = Math.max(0, Math.min(1, acc / DT));
    const pp = sim.prevP;
    const pq = sim.prevQ;
    for (let i = 0; i < 3; i++) out.p[i] = pp[i] + (b.p[i] - pp[i]) * a;
    const sg = pq[0] * b.q[0] + pq[1] * b.q[1] + pq[2] * b.q[2] + pq[3] * b.q[3] < 0 ? -1 : 1;
    let n = 0;
    for (let i = 0; i < 4; i++) {
      out.q[i] = pq[i] + (sg * b.q[i] - pq[i]) * a;
      n += out.q[i] * out.q[i];
    }
    n = 1 / Math.sqrt(n || 1);
    for (let i = 0; i < 4; i++) out.q[i] *= n;
    return out;
  }

  function buildScene(now) {
    sceneBalls.length = 0;
    let k = 0;
    if (replayRun) {
      const idx = replayRun.plan.i0 + (replayRun.plan.i1 - replayRun.plan.i0) * Math.min(1, replayRun.t / replayRun.plan.dur);
      const bp = ball3[k];
      rec.pAt(idx, bp.p);
      rec.qAt(idx, bp.q);
      bp.wood = ballNo;
      sceneBalls.push(bp);
      k++;
    } else if (sim.ball && !hideSim) {
      const bp = ball3[k];
      simPose(pose);
      bp.p[0] = pose.p[0];
      bp.p[1] = pose.p[1];
      bp.p[2] = pose.p[2];
      for (let i = 0; i < 4; i++) bp.q[i] = pose.q[i];
      bp.wood = ballNo;
      sceneBalls.push(bp);
      k++;
    }
    if (handReady) {
      const bp = ball3[Math.min(k, ball3.length - 1)];
      if (th.held) {
        bp.p[0] = th.held[0];
        bp.p[1] = th.held[1];
        bp.p[2] = th.held[2];
      } else if (handAnim < 1) {
        const e = ease(handAnim);
        const rk = geo.rack[0];
        bp.p[0] = rk[0] + (geo.hand[0] - rk[0]) * e;
        bp.p[1] = rk[1] + (geo.hand[1] - rk[1]) * e;
        bp.p[2] = rk[2] + (geo.hand[2] - rk[2]) * e + 0.16 * Math.sin(Math.PI * e);
      } else {
        bp.p[0] = geo.hand[0];
        bp.p[1] = geo.hand[1];
        bp.p[2] = geo.hand[2];
      }
      for (let i = 0; i < 4; i++) bp.q[i] = handQ[i];
      bp.wood = ballNo;
      sceneBalls.push(bp);
    }
    scene.waiting = Math.max(0, Math.min(geo.rack.length, rules.left - (handReady ? 1 : 0)));
    // the sun is the ball in hand, or on its way: the numbers are what they pay it
    scene.sunHand = !rules.over && pocketValue(1, ballNo + 1, rules.balls, look) > 1;
    scene.score = shownScore;
    scene.ballsLeft = rules.left;
    scene.time = now / 1000;
    scene.front = ease(glide);
    scene.locked = locked && overShown;
    scene.dispK = overShown ? 2.4 : 0.55;
    scene.btnGlow = (overShown ? 1.1 : 0.25) + (pressWhich === 'play' ? press * 1.5 : 0);
    return scene;
  }

  function foulLine() {
    const c = holdCam();
    const a = toScreenWith(c, -geo.lane.halfW, geo.foulY, 0, { x: 0, y: 0 });
    const b = toScreenWith(c, geo.lane.halfW, geo.foulY, 0, { x: 0, y: 0 });
    hud.foul(true, a.x, a.y, b.x, b.y);
  }

  // --- stepping ----------------------------------------------------------------------------------
  let frameNow = 0;
  let lastTick = performance.now();
  let rollLevel = 0;
  let rollFar = 0; // 0 where the ball is let go (the foul line) to 1 at the ramp's foot
  let overSince = 0;

  function countUp(dt) {
    if (shownScore >= rules.score) return;
    countAcc += dt;
    while (countAcc >= COUNT_STEP_S && shownScore < rules.score) {
      countAcc -= COUNT_STEP_S;
      shownScore = Math.min(rules.score, shownScore + 10);
      sfx.tick();
    }
    hud.setScore(shownScore);
  }

  /** The game's own clock in wall time: the sim, the calls, the hand, the replay. */
  function advance(dt, cap) {
    simulate(dt, cap);
    runQueue(dt);
    if (handAnim < 1) handAnim = Math.min(1, handAnim + dt / HAND_S);
    if (replayRun) {
      replayRun.t += dt;
      if (replayRun.t >= replayRun.plan.dur) endReplay();
    }
    countUp(dt);
    const b = sim.ball;
    rollLevel = b && sim.live && b.state === 'lane' ? Math.min(1, Math.hypot(b.v[0], b.v[1]) / 4.5) : 0;
    rollFar = b ? (b.p[1] - geo.foulY) / (geo.lane.y1 - geo.foulY) : 0;
  }

  const play = {
    mode,
    get sim() {
      return sim;
    },
    get rules() {
      return rules;
    },
    get match() {
      return rules;
    },
    get lane() {
      return null;
    },
    get cam() {
      return drawn;
    },
    get world() {
      return world;
    },
    geo,
    view,
    hud,
    lights,
    sfx,
    throw: th,
    rec,
    result,
    canvasGL: glCanvas,
    get stage() {
      if (overShown) return glide >= 1 ? 'result' : 'over';
      if (replayRun) return 'replay';
      if (sim.live) return 'rolling';
      if (simBusy) return 'settling';
      return handReady ? 'ready' : 'waiting';
    },
    get overShown() {
      return overShown;
    },
    get handReady() {
      return handReady;
    },
    /** A touch on the hand ball would pick it up now. */
    get canPick() {
      return canPick();
    },
    get replaying() {
      return !!replayRun;
    },
    get chasing() {
      return chaseOn;
    },
    get viewKind() {
      return viewKind;
    },
    get glide() {
      return glide;
    },
    get game() {
      return { score: rules.score, left: rules.left, run: rules.run, over: rules.over, played: rules.played };
    },
    get tuning() {
      return saved;
    },
    tuningMeta: TUNING_META,
    get calibOn() {
      return false;
    },
    get lastTick() {
      return lastTick;
    },

    /** The scenes (CONTRACT-scenes section 9): the shell shows `lookLabel` and `looks`, and keeps the choice. */
    looks: LOOKS,
    lookLabel: 'Scene',
    get look() {
      return look;
    },
    /** Another scene, at any time: the game and the balls go on. Returns its name, '' for no such scene. */
    setLook(i) {
      if (disposed || !LOOKS[i]) return '';
      look = cleanLook(i);
      hud.setLook(look);
      view.setScene(look);
      return LOOKS[look];
    },

    /** One animation frame. `blocked`: a menu or sheet is open; everything waits (one iPad). */
    frame(now, blocked) {
      if (disposed) return;
      lastTick = now;
      if (!!blocked !== blockedNow) {
        blockedNow = !!blocked;
        if (blockedNow) cancelHold();
      }
      const dt = frameNow ? Math.min(0.1, Math.max(0, (now - frameNow) / 1000)) : 0;
      frameNow = now;
      if (blockedNow) {
        sfx.rolling(0);
      } else {
        advance(dt, MAX_FRAME_S);
        stepGlide(dt);
        lights.step(dt);
        if (press > 0) press = Math.max(0, press - dt / 0.26);
        sfx.rolling(rollLevel, rollFar);
        updateCamera(dt);
        if (overShown) placeFront();
      }
      // The finger crosses the line in every flick; only one that stays over it (a carry) is warned.
      if (th.holding && th.overLine) {
        if (!overSince) overSince = now;
        if (now - overSince > 180) foulLine();
      } else {
        overSince = 0;
        hud.foul(false);
      }
      view.draw(drawn, buildScene(now));
    },

    /** Keeps the ball in play deciding while the tab is hidden and frames have stopped. */
    backgroundTick(now) {
      if (disposed) return;
      sfx.rolling(0);
      if (blockedNow) {
        frameNow = now;
        return;
      }
      const dt = frameNow ? Math.max(0, Math.min(MAX_BG_S, (now - frameNow) / 1000)) : 0;
      frameNow = now;
      lastTick = now;
      advance(dt, MAX_BG_S); // a replay runs on in wall time too: a long stall does not replay what was missed
    },

    resize(w, h, ratio) {
      viewW = w;
      viewH = h;
      pixelRatio = ratio;
      cancelHold();
      layout();
    },

    restart,

    /** The shell's tuning panel: saved at once, applied from the next start (the machine is built once). */
    setTuning(next) {
      saved = sanitizeTuning(next);
      saveJson(TUNING_KEY, saved);
    },
    resetTuning() {
      saveJson(TUNING_KEY, null);
      saved = sanitizeTuning(null);
    },
    requestCfg() {},
    setCalib() {},
    prime() {},

    get underWay() {
      return !overShown && (rules.left < rules.balls || sim.live);
    },

    onMessage() {},
    onPeer() {},
    sync() {},
    resync() {},
    applyState() {},

    clearBest() {
      best = 0;
      newBest = false;
      forgetMemBest();
      try {
        localStorage.removeItem(BEST_KEY);
      } catch {
        /* private mode */
      }
    },
    get best() {
      return best;
    },

    /** Steps the view button does: 'stand' -> 'top' -> 'ball' -> 'stand'. */
    cycleView,
    setViewKind: (v) => setViewKind(v),
    /** For the console and tests: a machine point on screen (CSS px). */
    toScreen: (x, y, z) => toScreen(x, y, z),
    /** For tests: roll a ball without a finger. `x` is the start across the lane, `y` where it leaves the hand. */
    testRoll({ speed = 3.3, aimDeg = 0, spin = 0, x = 0, y = 0.45 } = {}) {
      const a = aimDeg * DEG;
      return release({ pos: [x, y, r], vel: [Math.sin(a) * speed, Math.cos(a) * speed, 0], spin: [0, 0, spin] });
    },
    skipReplay: () => endReplay(),
    results,
    get hotCalled() {
      return hotCalled;
    },
    /** Where the hand ball is on screen (CSS px), for scripted flicks. */
    handScreen: () => toScreenWith(holdCam(), geo.hand[0], geo.hand[1], geo.hand[2], { x: 0, y: 0 }),
    /** The comfortable flick of this screen, px a second. */
    get comfy() {
      return th.comfy;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      queue = [];
      cancelHold();
      glCanvas.removeEventListener('pointerdown', onDown);
      glCanvas.removeEventListener('pointermove', onMove);
      glCanvas.removeEventListener('pointerup', onUp);
      glCanvas.removeEventListener('pointercancel', onCancel);
      glCanvas.removeEventListener('lostpointercapture', onCancel);
      glCanvas.removeEventListener('contextmenu', noMenu);
      if (offLock) offLock();
      sfx.rolling(0);
      sfx.quiet();
      if (strip) strip.dispose();
      result.dispose();
      hud.dispose();
      view.dispose();
      // The kit frees what it made but keeps the context; let it go now (a page may only hold a few
      // WebGL contexts, and a game is started many times).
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

  layout();
  // The booth's first paper layout takes about 90 ms: do it while the player is still taking the first
  // ball, not at the glide (the strip shows nothing until it prints).
  later(0.6, () => {
    if (!warmed && !overShown) {
      warmed = true;
      layoutStrip();
    }
  });
  copyCam(holdCam(), drawn);
  hud.setBalls(rules.left);
  hud.setScore(0);
  return play;
}
