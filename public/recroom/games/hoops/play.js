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
// "A machine" is one object (`createMachine`): its sim, its match and round, its stage and its
// inputs. The runner owns a list of one and one view. Milestone 2 will own two machines.

import { TUNING, TUNING_META, sanitizeTuning, floorZ } from './tuning.js';
import { makeCamera, soloWorld, project } from './camera.js';
import { createSim, DT, ST } from './sim.js';
import { createMatch } from './rules.js';
import { createThrow, perfectSpeed } from './throw.js';
import { createView } from './view.js';
import { createHoopsSounds } from './sounds.js';
import { createHoopsHud } from './hud.js';
import { FRONT, frontPose, glideCamera, slotPoint, buttonFace, displayText, ease } from './front.js';
import { createFrontResult } from './result.js';
import { TEAMS } from './theme.js';
import { NAME, TICKET_TITLE } from './name.js';
import { createLane } from '../../lane.js';
import { payout } from '../../tickets/payout.js';

const TUNING_KEY = 'recRoom.hoops.tuning.v1';
const BEST_KEY = 'recRoom.hoops.best.v1';
const LOOK_KEY = 'recRoom.hoops.look.v1';
const TPS = 120; // ticks a second (sim.js DT)
const GATE_TICKS = 42; // the coin drops through the mech, then the gate drops (0.35 s)
const ROLL_TICKS = 132; // the balls roll down before the countdown starts (1.1 s)
const MAX_CATCHUP_S = 3; // the most sim time made up in one frame (a tab that was hidden)
const OVER_CARD_MS = 900; // the beat between the final score and the result
const GLIDE_MS = 1400; // the camera's glide down to the machine's front, and back up (38.3)
const ATTRACT_FRAME_MS = 40; // the idle attract screen draws at most 25 times a second
const LOG_MAX = 4000;
const CAMERA_KEYS = ['soloPitchDeg', 'soloDist', 'soloRailFrac', 'soloTopFrac', 'soloTallPitchDeg', 'soloTallDist', 'soloTallRailFrac', 'soloTallTopFrac', 'soloTallFlick'];
const LOOKS = TEAMS.map((t) => t.name[0].toUpperCase() + t.name.slice(1)); // 'Red', 'Blue'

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
// One machine: the sim, the round, the stage, the inputs. No DOM.

/**
 * @param {{ side: number, tuning: object, on: (type: string, data?: object) => void }} o
 *   `tuning` is a live object (the runner mutates it in place) so the rules see changes.
 *   `on` hears what happened: 'coin', 'gate', 'count' {n}, 'start', 'second' {n}, 'hot', 'end',
 *   'over' {stats}, and every sim event the machine passes on (rim, board, bounce, net, score,
 *   miss, lost, back, tray) with the round's verdict on score ({ res }) and miss ({ wasLit }).
 */
function createMachine({ side, tuning, on }) {
  const sim = createSim(tuning);
  const geo = sim.geo;
  let match = createMatch({ players: 1, tuning });
  const inputs = [];
  const held = new Map(); // ball id -> { x, y, z } while in a hand
  let stage = 'attract'; // 'attract' | 'coin' | 'countdown' | 'play' | 'done' | 'over'
  let coinTick = -1;
  let gateTick = -1;
  let countTick = -1; // the countdown starts
  let lastCount = 0;
  let lastSecond = 0;
  let wasHot = false;

  const round = () => match.rounds[0];
  const log = (kind, data) => {
    inputs.push({ tick: sim.tick, kind, ...data });
    if (inputs.length > LOG_MAX) inputs.splice(0, inputs.length - LOG_MAX);
  };
  const ballOf = (id) => {
    for (const b of sim.balls) if (b.id === id) return b;
    return null;
  };
  const liveShots = () => {
    let n = 0;
    for (const b of sim.balls) if (b.live === true || b.shot > 0) n++;
    return n;
  };

  function setStage(s) {
    stage = s;
  }

  /** One sim tick, with the scheduled inputs (the gate) first. */
  function step() {
    if (stage === 'coin' && !sim.gateOpen && sim.tick >= gateTick) {
      sim.openGate();
      log('gate');
      on('gate');
    }
    const evs = sim.step();
    const tick = sim.tick;
    const r = round();
    for (let i = 0; i < evs.length; i++) {
      const e = evs[i];
      if (e.type === 'score') {
        const res = r.onScore(e, tick);
        on('score', { ...e, res });
      } else if (e.type === 'miss') {
        const wasLit = r.lit;
        r.onMiss(e);
        on('miss', { ...e, wasLit, out: wasLit && !r.lit });
      } else {
        on(e.type, e);
      }
    }
    const ph = r.onTick(tick);
    if (stage === 'coin' && tick >= countTick) setStage('countdown');
    if (stage === 'countdown') {
      const n = Math.max(1, Math.min(3, Math.ceil((r.startTick - tick) / TPS)));
      if (n !== lastCount) {
        lastCount = n;
        on('count', { n });
      }
    }
    if (ph === 'start') {
      setStage('play');
      lastSecond = 0;
      on('start');
    }
    if (stage === 'play') {
      const left = r.timeLeftS(tick);
      const s = Math.ceil(left - 1e-9);
      if (s !== lastSecond) {
        lastSecond = s;
        if (s >= 1 && s <= 5) on('second', { n: s });
      }
      const hot = r.hot(tick);
      if (hot && !wasHot) on('hot');
      wasHot = hot;
    }
    if (ph === 'end') {
      setStage('done');
      on('end');
    }
    if (stage === 'done') {
      const d = match.decide(tick, [liveShots()]);
      if (d && d.over) {
        setStage('over');
        on('over', { stats: r.stats() });
      }
    }
  }

  const m = {
    side,
    sim,
    geo,
    inputs,
    held,
    get match() {
      return match;
    },
    get round() {
      return round();
    },
    get stage() {
      return stage;
    },
    get tick() {
      return sim.tick;
    },
    get startTick() {
      return round().startTick;
    },
    liveShots,
    step,
    /** The countdown's number now (3, 2, 1), or 0. */
    countdownNow() {
      if (stage !== 'countdown') return 0;
      return Math.max(1, Math.min(3, Math.ceil((round().startTick - sim.tick) / TPS)));
    },
    /** 0 closed .. 1 dropped: the gate bar's slide, in ticks. */
    gate01() {
      if (!sim.gateOpen) return 0;
      return gateTick < 0 ? 1 : Math.max(0, Math.min(1, (sim.tick - gateTick) / 24));
    },
    get canGrab() {
      return sim.gateOpen && (stage === 'coin' || stage === 'countdown' || stage === 'play');
    },
    canShoot() {
      return round().canShoot(sim.tick);
    },
    /** The coin is in: the gate drops a moment later, then the countdown, then the clock. */
    coin() {
      if (stage !== 'attract') return false;
      coinTick = sim.tick;
      gateTick = coinTick + GATE_TICKS;
      countTick = gateTick + ROLL_TICKS;
      const startTick = countTick + Math.round((tuning.countdownS || 3) * TPS);
      round().arm(startTick);
      lastCount = 0;
      wasHot = false;
      log('coin', { gateTick, startTick });
      setStage('coin');
      on('coin');
      return true;
    },
    grab(id) {
      if (!m.canGrab || held.has(id)) return false;
      const b = ballOf(id);
      if (!b || !sim.grab(id)) return false;
      held.set(id, { x: b.x, y: b.y, z: b.z });
      log('grab', { id });
      return true;
    },
    /** The ball under the finger (drawing only: the sim does not see a held ball move). */
    hold(id, x, y, z) {
      const h = held.get(id);
      if (!h) return;
      h.x = x;
      h.y = y;
      h.z = z;
    },
    drop(id, x, y) {
      if (!held.has(id)) return false;
      held.delete(id);
      const ok = sim.drop(id, x, y);
      if (ok) log('drop', { id, x, y });
      return ok;
    },
    /** A flick. Before the buzzer or after the horn the ball is only set down. */
    shoot(id, shot) {
      if (!held.has(id)) return 'none';
      const h = held.get(id);
      if (!round().canShoot(sim.tick)) {
        m.drop(id, h.x, h.y);
        return 'dropped';
      }
      held.delete(id);
      if (!sim.shoot(id, shot)) {
        sim.drop(id, h.x, h.y);
        log('drop', { id, x: h.x, y: h.y });
        return 'dropped';
      }
      round().onShot(sim.tick);
      log('shoot', { id, shot: { ...shot } });
      return 'shot';
    },
    /** A new game: every ball back behind a closed gate, a fresh match, the coin wanted. */
    reset() {
      held.clear();
      sim.reset();
      match = createMatch({ players: 1, tuning });
      coinTick = gateTick = countTick = -1;
      lastCount = lastSecond = 0;
      wasHot = false;
      inputs.length = 0;
      log('reset');
      setStage('attract');
    },
    setTuning(t) {
      sim.setTuning(t);
    },
  };
  log('reset');
  return m;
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
  const mode = 'solo'; // milestone 1: one machine, one iPad
  let viewW = o.cw;
  let viewH = o.ch;
  let pixelRatio = o.dpr;
  let disposed = false;
  let saved = loadHoopsTuning(); // what the sliders show and store
  const overrides = o.tuningOverrides && typeof o.tuningOverrides === 'object' ? o.tuningOverrides : null;
  const tune = sanitizeTuning({ ...saved, ...overrides }); // the live object every part reads
  let best = loadBest();
  let newBest = false;
  let look = Number(loadJson(LOOK_KEY)) === 1 ? 1 : 0;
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
    view = createView({ canvas: glCanvas, tuning: tune, side: look });
  } catch (err) {
    glCanvas.remove(); // no WebGL2: do not leave a canvas over the lobby
    throw err;
  }

  const machines = [];
  const mach = createMachine({ side: look, tuning: tune, on: (type, data) => onMachine(mach, type, data) });
  machines.push(mach);
  const geo = mach.geo;

  function layoutScene() {
    const cfg = soloWorld(viewH, viewW); // a tall screen: the picture is the screen (38.2)
    lane = createLane(cfg);
    lane.setView('solo', viewW, viewH);
    cam = makeCamera(cfg, tune, 'solo');
    view.resize(viewW, viewH, pixelRatio);
    poseFront();
    for (const p of pointers.values()) p.thrower.setCamera(cam, geo, tune);
    placeHud();
    placeFront();
  }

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
    result.place({ play: rectOf(c, buttonFace('play')), change: rectOf(c, buttonFace('change')) });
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
        slot: { x: mid.x, y: mid.y, w: r.x - l.x },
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
    out.x = tmpS.x;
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
  const strip = o.tickets ? o.tickets.strip(o.tickets.whoOf(0, 0) || 'me', { title: TICKET_TITLE, paper: 'yellow', kind: 'paper' }) : null;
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
  let resultInfo = null; // what the display says, less the ticket count
  let ticketWordNow = '';
  let overAt = 0; // when the result card is due, or 0
  let overShown = false;
  let shotsTaken = 0; // shots this page view (the help line goes once the first is away)

  function placeHud() {
    if (!cam) return;
    const c = toScreen(0, geo.trayLen * 0.45, 0.02);
    hud.showCoin(mach.stage === 'attract' && !overShown && !blockedNow && glide === 0, c.x, Math.min(viewH - 120, c.y - 20));
    syncHelp(true);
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
    const y = cam ? toScreen(0, geo.rampEndY * 0.62, 0.3).y : viewH * 0.55;
    hud.help(due, y);
  }

  function showBest() {
    hud.best(best > 0 ? best : null);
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

  // --- input: a thrower per finger, so two hands hold two balls --------------------------------
  const pointers = new Map(); // pointerId -> { id, thrower }
  const pt = { x: 0, y: 0 };
  const modelForPick = { lane: null, balls: null, grabbable: [] };

  function toLane(e) {
    const r = glCanvas.getBoundingClientRect();
    lane.screenToLane(e.clientX - r.left, e.clientY - r.top, pt);
    return pt;
  }

  function startHold(e) {
    if (!mach.canGrab || blockedNow || overShown || glide > 0 || !lane) return false;
    const r = glCanvas.getBoundingClientRect();
    modelForPick.lane = lane;
    modelForPick.balls = mach.sim.balls;
    mach.sim.grabbable(modelForPick.grabbable);
    for (const p of pointers.values()) {
      const k = modelForPick.grabbable.indexOf(p.id);
      if (k >= 0) modelForPick.grabbable.splice(k, 1);
    }
    const id = view.pick(modelForPick, e.clientX - r.left, e.clientY - r.top);
    if (id < 0) return false;
    if (!mach.grab(id)) return false;
    const rec = { id, thrower: null, u: 0, v: 0 };
    rec.thrower = createThrow({
      cam,
      geo,
      tuning: tune,
      onHold: (x, y, z) => {
        // The shot leaves from (x, y, handZ), clamped to the hold area. The ball is drawn on the
        // finger's own sight line at that depth, so it stays under the finger near the rail too.
        const q = onRay(rec.u, rec.v, y);
        if (q) mach.hold(id, q.x, y, q.z);
        else mach.hold(id, x, y, z);
      },
      onShot: (shot) => {
        const res = mach.shoot(id, shot);
        if (res === 'shot') {
          shotsTaken += 1;
          const sp = Math.hypot(shot.vx, shot.vy, shot.vz);
          sfx.shot(Math.min(1, sp / (perfectSpeed(geo, tune, shot.x, shot.y) * 1.6)));
        }
      },
      onLift: (x, y) => mach.drop(id, x, y),
      onCancel: () => {
        const h = mach.held.get(id);
        if (h) mach.drop(id, h.x, h.y);
      },
    });
    const p = toLane(e);
    rec.u = p.x;
    rec.v = p.y;
    if (!rec.thrower.down(p.x, p.y, e.timeStamp)) {
      const b = mach.sim.balls.find((q) => q.id === id);
      mach.drop(id, b ? b.x : 0, b ? b.y : geo.ballR);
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
        if (cam) {
          const p = toScreen(0, geo.rampEndY * 0.55, geo.boardZ0);
          hud.call('Hot shots: 3 points', p.x, p.y, 'big');
        }
        break;
      case 'end':
        cancelHolds(); // a ball in the hand at the horn is too late: it is set down
        sfx.horn();
        break;
      case 'over':
        overAt = clockMs + OVER_CARD_MS;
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
    newBest = st.score > best;
    if (newBest) {
      best = st.score;
      saveJson(BEST_KEY, best);
      showBest();
      sfx.win();
    }
    const parts = [`${st.baskets} of ${st.shots} ${st.shots === 1 ? 'shot' : 'shots'}`, `best streak ${st.bestStreak}`];
    if (st.swishes) parts.push(`${st.swishes} ${st.swishes === 1 ? 'swish' : 'swishes'}`);
    if (st.banks) parts.push(`${st.banks} ${st.banks === 1 ? 'bank' : 'banks'}`);
    const pay = payout('hoops', { score: st.score, baskets: st.baskets, bestStreak: st.bestStreak, won: null });
    resultInfo = { ...st, newBest, best, ticketLines: pay.lines.map((l) => l.text), total: pay.total };
    ticketWordNow = '';
    view.setDisplay(displayText({ ...resultInfo, ticketWord: ticketWord(0, false) }));
    const note = newBest ? 'A new high score on this device.' : `${verdict(st.score)} Best on this device: ${best}.`;
    result.show(`${NAME}: ${st.score} points${newBest ? ', a new best' : ''}. ${parts.join(', ')}. ${note}`);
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
  for (let i = 0; i < mach.sim.balls.length; i++) proxies.push({ id: 0, st: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, shot: 0 });
  const model = {
    lane: null, balls: proxies, spinAngles: null, held: null, side: look, score: 0, timeLeftS: 0, hot: false, lit: false,
    phase: 'attract', countdown: 0, gate01: 0, gate: null, netKick: [], flashScore01: 0, otherScore: null,
    timeS: 0, reducedMotion, grabbable: [], front01: 0, dispK: 0.5, btnGlow: 0.3, btnPress: 0,
  };
  let lastDrawMs = 0;
  let frameNow = 0;

  function buildModel(now) {
    const m = mach;
    const r = m.round;
    const tick = m.tick;
    const balls = m.sim.balls;
    // The view draws one held ball (model.held); two hands hold two. So every ball goes in as a
    // free ball at its place, a held one at the hand and still (no spin while held).
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      const p = proxies[i];
      p.id = b.id;
      const h = m.held.get(b.id);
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
    model.lane = lane;
    model.side = look;
    model.score = r.score;
    model.timeLeftS = r.timeLeftS(tick);
    model.hot = !quiet && r.hot(tick);
    model.lit = !quiet && r.lit && (st === 'play' || st === 'done');
    model.phase = st === 'over' ? 'done' : st;
    model.countdown = m.countdownNow();
    model.gate01 = m.gate01();
    model.gate = m.sim.gate;
    model.flashScore01 = quiet ? 0 : flash;
    model.front01 = ease(glide);
    model.dispK = overShown ? 2.4 : 0.55;
    model.btnGlow = (overShown ? 1.1 : 0.25) + (pressWhich === 'play' ? press * 1.5 : 0);
    model.btnPress = pressWhich === 'change' ? press * 2 : 0;
    model.timeS = now / 1000;
    m.sim.grabbable(model.grabbable);
    return model;
  }

  function draw(now) {
    if (!lane) return;
    const md = buildModel(now);
    // The idle attract screen needs only the slow chase of the bulbs.
    if (md.phase === 'attract' && glide === glideTo && now - lastDrawMs < ATTRACT_FRAME_MS) return;
    lastDrawMs = now;
    view.draw(md, now);
  }

  layoutScene();

  // --- tuning -----------------------------------------------------------------------------------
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
      return false;
    },
    get lastTick() {
      return lastTick;
    },
    looks: LOOKS,
    lookLabel: 'Machine',
    get look() {
      return look;
    },
    /** Red (0) or blue (1) cabinet. Returns its name, or '' when there is no such look. */
    setLook(i) {
      const v = Number(i);
      if (!Number.isInteger(v) || v < 0 || v >= LOOKS.length) return '';
      look = v;
      saveJson(LOOK_KEY, v);
      for (const m of machines) m.side = v;
      view.setSide(v);
      return LOOKS[v];
    },

    /** One animation frame. `blocked`: a menu or sheet is open; the clock waits (one iPad). */
    frame(now, blocked) {
      if (disposed) return;
      clockMs = now;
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

    resize(w, h, ratio) {
      viewW = w;
      viewH = h;
      pixelRatio = ratio;
      cancelHolds();
      layoutScene();
    },

    restart,

    /** A slider moved: saved and applied at once (one iPad, so mid-round is fine). */
    setTuning(next) {
      saved = sanitizeTuning(next);
      saveJson(TUNING_KEY, saved);
      applyTuning();
    },
    resetTuning() {
      play.setTuning({ ...TUNING });
    },
    /** Two iPads only (milestone 2): nothing to do on one. */
    requestCfg() {},
    setCalib() {},

    get underWay() {
      const st = mach.stage;
      // The beat between the last ball settling and the card counts too: the best score and the
      // tickets are written when the card shows, so leaving then must ask first.
      return st === 'coin' || st === 'countdown' || st === 'play' || st === 'done' || (st === 'over' && !overShown);
    },

    onMessage() {},
    onPeer() {},
    sync() {},
    resync() {},
    applyState() {},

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
