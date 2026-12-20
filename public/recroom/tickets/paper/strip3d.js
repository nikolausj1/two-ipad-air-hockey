// The ticket strip in real paper: the same API as tickets/strip.js (CONTRACT 32.4, 35.3), drawn by the
// paper simulation (sim.js) and renderer (render.js) on a transparent WebGL canvas laid over the scene.
//
//   const strip = createPaperStrip({ title: 'REC ROOM', paper: 'buff', seed: 1 });
//   scene.append(strip.el);                       // a full-size layer: position absolute, inset 0, pointer-events none
//   card.append(strip.label, strip.receipt);      // the same DOM as strip.js's
//   strip.layout({ vw, vh, dpr, slot: { x, y, w }, floorPx, floor: 'carpet' | 'edge' });   // screen CSS px; again on resize
//   strip.print(7, { lines, onTicket, onTear, onFold, onFolded: ({ count }) => {}, onPrinted });
//   strip.collect();  strip.clear();  strip.dispose();
//   strip.count  strip.torn  strip.printed  strip.folded   // folded: the paper has landed
//
// After the rip (or a tear, the computer's tear, collect(), reduced motion) the torn paper falls and lies
// where it lands, in front of the machine or the card, until clear() or dispose() takes it away (CONTRACT
// 39.2): no fold into a block, no flight. `onFold` then `onFolded({ count })` come once, when it has landed
// (asleep, or at most SETTLE_MAX_S / SETTLE_HELD_S after the let-go); `folded` is true from then. Lying
// there the sim is dormant, nothing is drawn, and the canvas (full screen during a hold) goes back to a box
// that holds all the fallen paper.
//
// Picked up again (CONTRACT 42): from the moment torn paper leaves the hand (falling or landed) until clear()
// or dispose(), a finger on it takes it again, as often as the player likes. A finger on an end of a run
// (the end ticket, or anywhere on a run of one or two tickets), or on paper still in the air, lifts it as the
// hold after the rip does. A finger anywhere else on paper lying on the floor pushes it: the paper under the
// fingertip slides over the floor with the finger and drags and shoves the rest, and stays where it is left.
// A touch that starts on a control (a button, a link, anything with a role a player presses), or inside the
// shell's menu and dialogs, is never taken, even with paper lying over it. None of the callbacks fire again;
// the stub left in the slot is not taken; reduced motion and no WebGL: no pick-up.
//
// Headless: with no document or no WebGL it still runs the sim and calls every callback;
// `_tick(seconds)` advances it by hand for tests, and `opts.renderer` / `opts.reducedMotion` replace the
// renderer and the media query.
//
// Touches `document` only inside functions.

import { createPaperSim, TICKET_W } from './sim.js';
import * as renderModule from './render.js';
import { printPlan, countWording, tornWording, HOUSE_TITLE } from '../strip.js';

const FOV = 30;
const SETTLE_MAX_S = 3; // after the tear, the paper is given this long (sim time) to land before it counts as landed
const MAX_PAPER = 100; // tickets the sim holds; more are counted and heard, not drawn
const TAP_MS = 300;
const TAP_PX = 8;
// A rip: pull the held paper this far (screen CSS px) from where the finger went down and it tears at
// the slot, as on the old strip (TEAR_PX 36 there). The finger keeps the torn run: swing it, let go,
// it drops onto the pile. (The sim's own tug is measured in m/s of the finger in the world, which at
// the scene's scale asked for thousands of px a second: no real hand ripped it.)
const RIP_PX = 40;
const EXTRA_GAP_MS = 45;
const DEG = Math.PI / 180;
const EDGE_LIFT = 0.1;
const EDGE_DEPTH = 0.066; // m from the face to the glass on an 'edge' floor: a little more than a ticket's length, so the folds can lie down
// The hold (CONTRACT 38.5): after the rip the finger keeps the paper and carries it anywhere on the screen.
const SETTLE_HELD_S = 3.5; // after a let-go from the hand the paper falls further: this long to land
const HOLD_FLOOR = 0.006; // m: the finger cannot push the paper it holds lower than this above the floor
const HOLD_WALL = 0.004; // m: nor nearer than this to the cabinet face or the glass
const WIDE_PX = 4.5e6; // device px: a canvas widened to the whole screen for a hold is kept under this
const FREEZE_S = 1.5; // landed and still creeping this long after: put it to sleep (a settled strip creeps ~1 mm/s)
const FREEZE_SPEED = 0.06; // m/s: ... if nothing moves faster than this
const FREEZE_MAX_S = 6; // ... and whatever it is doing after this
const REST_MARGIN = 16; // px around the fallen paper kept in the canvas (its shadow and a ticket's thickness)
const RUSTLE_MS = 110; // at most one rustle call this often
// Picking the torn paper up again (CONTRACT 42)
const END_TICKETS = 1; // a finger this many tickets or less from a free end of a run lifts it
const SHORT_RUN = 2; // a run of this many tickets or fewer is all end
const AIR_SPEED = 0.2; // m/s: paper under the finger moving faster than this is still falling, and any touch catches it
const PUSH_REACH = 0.25; // m: a push target is never farther than this from where the finger went down (a ray near the horizon)
// What a player presses: a touch that starts on one of these is never taken by the paper. The shell's menu
// and dialogs sit above everything, so a touch anywhere in them is theirs too.
const CONTROL = 'button, a[href], input, select, textarea, summary, label, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="checkbox"], [role="radio"], [role="switch"], [role="slider"], [contenteditable="true"], [tabindex]:not([tabindex="-1"]), #menu, #confirm, #options';

// ---- the camera ---------------------------------------------------------------------------
// W5's fitCamera when render.js has it; otherwise this one, which does the same (35.2): the slot
// centre lands on (slot.x, slot.y), a ticket's width at the slot is 0.9 * slot.w px, and the line
// where the cabinet face meets the floor lands on screen y = floorPx.

function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function norm(a) { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }

// A projector for a camera { eye, target, fov, up? } onto a vw x vh screen: p -> [px, py, depth].
export function projector(cam, vw, vh) {
  const f = norm(sub(cam.target, cam.eye));
  const s = norm(cross(f, cam.up || [0, 1, 0]));
  const u = cross(s, f);
  const focal = vh / 2 / Math.tan(((cam.fov || FOV) * DEG) / 2);
  return (p) => {
    const r = sub(p, cam.eye);
    const z = dot(r, f) || 1e-9;
    // cam.shift is the renderer's lens shift in NDC (W5's fitCamera): the slot sits off-centre without tilting
    const sx = cam.shift ? cam.shift[0] : 0;
    const sy = cam.shift ? cam.shift[1] : 0;
    return [vw / 2 + (dot(r, s) / z) * focal + sx * (vw / 2), vh / 2 - (dot(r, u) / z) * focal - sy * (vh / 2), z];
  };
}

function fitCameraLocal({ vw, vh, slot, floorPx, elevationDeg = 20 }) {
  const focal = vh / 2 / Math.tan((FOV * DEG) / 2);
  const d0 = (focal * TICKET_W) / (0.9 * Math.max(1, slot.w));
  const e = elevationDeg * DEG;
  const F = [0, -Math.sin(e), -Math.cos(e)];
  const U = [0, Math.cos(e), -Math.sin(e)];
  const cx = ((slot.x - vw / 2) / focal) * d0;
  const cy = (-(slot.y - vh / 2) / focal) * d0;
  // the slot is the sim's origin: eye = -(right * cx + up * cy + forward * d0), right = +x
  const eye = [-cx, -(U[1] * cy + F[1] * d0), -(U[2] * cy + F[2] * d0)];
  const target = [eye[0] + F[0], eye[1] + F[1], eye[2] + F[2]];
  return { eye, target, fov: FOV, up: [0, 1, 0] };
}

// The camera and the sim's floor height for a placement.
export function fitPlacement(o) {
  let cam = null;
  const fit = renderModule.fitCamera;
  if (typeof fit === 'function') {
    try {
      cam = fit({ vw: o.vw, vh: o.vh, slot: o.slot, floorPx: o.floorPx, elevationDeg: o.elevationDeg });
    } catch {
      cam = null;
    }
  }
  if (!cam || !cam.eye || !cam.target) cam = fitCameraLocal(o);
  let floorY = cam.floorY;
  if (!Number.isFinite(floorY)) {
    // the face/floor line is (0, y, 0) in the sim: its screen y is linear in y
    const pr = projector(cam, o.vw, o.vh);
    const a = pr([0, 0, 0])[1];
    const b = pr([0, -0.1, 0])[1];
    floorY = Math.abs(b - a) < 1e-6 ? -0.16 : (-0.1 * (o.floorPx - a)) / (b - a);
  }
  floorY = Math.max(-1.2, Math.min(-0.05, floorY));
  return { cam, floorY };
}

// The same camera for a larger canvas: a placement fitted to `box` (w x h at box.x, box.y on a W x H screen),
// re-aimed so that every point lands on the same screen px when the canvas covers the whole screen.
export function widenCamera(cam, box, W, H) {
  const w = box.w, h = box.h;
  const fov = cam.fov || FOV;
  const focal = h / 2 / Math.tan((fov * DEG) / 2);
  const sx = cam.shift ? cam.shift[0] : 0;
  const sy = cam.shift ? cam.shift[1] : 0;
  return Object.assign({}, cam, {
    fov: (2 * Math.atan(H / 2 / focal)) / DEG,
    shift: [(w / 2 + (sx * w) / 2 + box.x - W / 2) / (W / 2), (H / 2 - h / 2 + (sy * h) / 2 - box.y) / (H / 2)],
  });
}

// ---- small DOM helpers (work without a document: a stub that swallows everything) ---------------

function stubNode() {
  const n = {
    style: {},
    children: [],
    classList: { add() {}, remove() {}, toggle() {} },
    textContent: '',
    append(...k) { n.children.push(...k); },
    appendChild(k) { n.children.push(k); return k; },
    setAttribute() {},
    removeAttribute() {},
    addEventListener() {},
    removeEventListener() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }),
    getContext: () => null,
    focus() {},
    parentNode: null,
  };
  return n;
}

function mk(tag, cls) {
  let n;
  try {
    n = typeof document !== 'undefined' && document.createElement ? document.createElement(tag) : stubNode();
  } catch {
    n = stubNode();
  }
  if (cls) n.className = cls;
  return n;
}

let cssDone = false;
function addStylesOnce() {
  try {
    if (cssDone || typeof document === 'undefined' || !document.head) return;
    cssDone = true;
    const st = document.createElement('style');
    st.id = 'rr-paper-strip-css';
    st.textContent = `
.rr-paper-strip { position: absolute; inset: 0; pointer-events: none; }
.rr-paper-strip canvas { position: absolute; left: 0; top: 0; display: block; pointer-events: none; }
.rr-paper-proxy { position: absolute; width: 44px; height: 44px; margin: 0; padding: 0; border: 0; background: none; opacity: 0; pointer-events: none; }
.rr-paper-proxy:focus-visible { opacity: 1; outline: 3px solid #ffd54a; border-radius: 8px; }
.rr-ticket-count { margin: 0; min-height: 1.1em; text-align: center; font: 700 19px/1.1 var(--serif, Georgia, serif); color: var(--chalk, #f1efe6); }
.rr-ticket-receipt { margin: 0; min-height: 1.2em; text-align: center; font: 15px/1.25 var(--serif, Georgia, serif); color: var(--cream, #f3e6c8); }
.rr-ticket-receipt:empty { display: none; }
`;
    document.head.append(st);
  } catch {
    /* no styles: the labels are plain text */
  }
}

function whole(n) {
  const x = Math.floor(Number(n));
  return Number.isFinite(x) && x > 0 ? x : 0;
}

function reducedMotionNow() {
  try {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

// ---- the strip ------------------------------------------------------------------------------

export function createPaperStrip({ title = HOUSE_TITLE, paper = 'buff', seed = 1, renderer = null, reducedMotion = null, raf = null } = {}) {
  addStylesOnce();
  const el = mk('div', 'rr-paper-strip');
  const canvas = mk('canvas');
  const proxy = mk('button', 'rr-paper-proxy');
  proxy.type = 'button';
  proxy.tabIndex = -1;
  el.append(canvas, proxy);
  const label = mk('p', 'rr-ticket-count');
  const receipt = mk('p', 'rr-ticket-receipt');

  const sim = createPaperSim({ seed, maxTickets: MAX_PAPER, floorY: -0.16 });
  let rend = null;
  let rendTried = false;
  let place = null; // { vw, vh, dpr, slot, floorPx, floor, cam, floorY }
  let view = null; // what the canvas covers now: { x, y, vw, vh, dpr, cam, wide } (the box, or the whole screen during a hold)
  let gone = false;

  // ---- state of the current print
  let total = 0; // the count asked for
  let fedN = 0; // tickets in the sim (at most MAX_PAPER)
  let fired = 0; // tickets announced (onTicket)
  let phase = 'idle'; // idle | printing | hanging | torn
  let isPrinted = false;
  let isTorn = false;
  let isFolded = false;
  let handing = false;
  let lastOpts = null;
  let settleFrom = 0;
  let landedAt = 0; // sim time of the landing
  let timers = [];
  let prints = 0;
  let calm = false;
  let collecting = false; // collect() was called before the last ticket was out
  let lastCam = null;

  // ---- the loop
  let rafId = 0;
  let lastT = 0;
  const schedule = raf || (typeof requestAnimationFrame === 'function' ? (fn) => requestAnimationFrame(fn) : null);
  const cancel = typeof cancelAnimationFrame === 'function' ? (id) => cancelAnimationFrame(id) : () => {};

  function after(ms, fn) {
    const id = setTimeout(() => {
      timers = timers.filter((t) => t !== id);
      if (!gone) fn();
    }, ms);
    timers.push(id);
  }
  function stopTimers() {
    for (const t of timers) clearTimeout(t);
    timers = [];
  }
  function call(fn, ...a) {
    try {
      if (typeof fn === 'function') fn(...a);
    } catch {
      /* a callback's trouble must not stop the paper */
    }
  }

  function ensureRenderer() {
    if (rend || rendTried) return rend;
    rendTried = true;
    try {
      if (renderer) rend = renderer(canvas, sim, { paper, seed, title, transparent: true, faceShadow: place ? place.faceShadow : 1 });
      else if (typeof document !== 'undefined' && canvas.getContext) rend = renderModule.createPaperRenderer(canvas, sim, { paper, seed, title, transparent: true, faceShadow: place ? place.faceShadow : 1 });
    } catch {
      rend = null; // no WebGL2: the sim still runs and the callbacks still come
    }
    return rend;
  }

  function currentCam() {
    if (!place || !view) return null;
    return Object.assign({}, view.cam, { floor: place.floor });
  }

  // Where fallen paper lies on the screen, with a margin, as a rect (screen CSS px) united with the box; the
  // box itself when there is none or all of it lies inside. Measured with the whole-screen camera, so it does
  // not depend on the canvas that is up now.
  function restRect() {
    const b = place.box;
    if (!isFolded || sim.particles === 0) return b;
    const W = place.screenW, H = place.screenH;
    const pr = projector(widenCamera(place.cam, b, W, H), W, H);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const x = sim.x;
    for (let i = 0; i < sim.particles; i++) {
      if (sim.kin[i]) continue;
      const wz = x[i * 3 + 2];
      if (wz < -0.001) continue;
      const q = pr([x[i * 3], x[i * 3 + 1], wz]);
      if (q[0] < x0) x0 = q[0];
      if (q[0] > x1) x1 = q[0];
      if (q[1] < y0) y0 = q[1];
      if (q[1] > y1) y1 = q[1];
    }
    if (!(x0 <= x1)) return b;
    x0 = Math.max(0, Math.floor(Math.min(x0 - REST_MARGIN, b.x)));
    y0 = Math.max(0, Math.floor(Math.min(y0 - REST_MARGIN, b.y)));
    x1 = Math.min(W, Math.ceil(Math.max(x1 + REST_MARGIN, b.x + b.w)));
    y1 = Math.min(H, Math.ceil(Math.max(y1 + REST_MARGIN, b.y + b.h)));
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  // The canvas over the box (normal), over the whole screen (while the paper is in the hand, so it can be
  // carried anywhere without being cut off at the box's edges), or, once the paper lies on the floor, over
  // the box united with the paper. Same camera, same screen px in every case: nothing moves when it changes.
  function setView(wide) {
    if (!place) return;
    const b = place.box;
    const full = b.x === 0 && b.y === 0 && b.w === place.screenW && b.h === place.screenH;
    if (wide && full) wide = false;
    const r = wide ? { x: 0, y: 0, w: place.screenW, h: place.screenH } : restRect();
    if (view && view.place === place && view.wide === wide && view.x === r.x && view.y === r.y && view.vw === r.w && view.vh === r.h) return;
    const isBox = r.x === b.x && r.y === b.y && r.w === b.w && r.h === b.h;
    const dpr = isBox ? place.dpr : Math.max(1, Math.min(place.dpr, Math.sqrt(WIDE_PX / (r.w * r.h))));
    const cam = isBox ? place.cam : widenCamera(place.cam, { x: b.x - r.x, y: b.y - r.y, w: b.w, h: b.h }, r.w, r.h);
    view = { place, wide, x: r.x, y: r.y, vw: r.w, vh: r.h, dpr, cam };
    canvas.style.left = view.x + 'px';
    canvas.style.top = view.y + 'px';
    if (rend) rend.resize(view.vw, view.vh, view.dpr);
    else {
      canvas.style.width = view.vw + 'px';
      canvas.style.height = view.vh + 'px';
    }
    draw(); // a resized canvas is blank until drawn: draw in the same task
  }

  function draw(opts) {
    if (!rend || !place || !view) return;
    lastCam = currentCam();
    try {
      rend.render(lastCam, opts);
    } catch {
      /* a lost context: skip the frame */
    }
  }

  // Something to draw: paper moving, the finger moving it, or torn paper still to hand off. A hand holding
  // the paper still lets it settle and sleep: nothing runs until the finger moves again.
  function active() {
    if (gone) return false;
    if (sim.feeding || sim.awakeCount() > 0) return true;
    if (sim.grabbing) return !sim.dormant;
    return torn() && !handing && !isFolded;
  }
  const torn = () => isTorn;

  function start() {
    if (rafId || gone || !schedule || !place) return;
    lastT = 0;
    rafId = schedule(frame);
  }
  function frame(now) {
    rafId = 0;
    if (gone) return;
    const dt = lastT ? Math.min(0.05, Math.max(0, (now - lastT) / 1000)) : 1 / 60;
    lastT = now;
    advance(dt);
    draw();
    if (active()) rafId = schedule(frame);
    else if (view && !drag && ((view.wide && !isTorn) || (isFolded && sim.awakeCount() === 0))) setView(false); // let go before the rip and settled, or landed and asleep: back to a box
  }

  // The hand waving the paper: `onRustle(strength 0..1)` for a sound, if the caller gives one (print opts).
  let rustleAt = 0;
  let rustleT = 0;
  let lastHold = null;
  function rustle(dt) {
    const hp = sim.holding ? sim.holdPoint : null;
    if (!hp) { lastHold = null; return; }
    if (lastHold && dt > 0) {
      const sp = Math.hypot(hp[0] - lastHold[0], hp[1] - lastHold[1], hp[2] - lastHold[2]) / dt;
      rustleT += dt * 1000;
      const k = Math.min(1, Math.max(0, (sp - 0.05) / 0.6)); // m/s of the hand: a slow carry is a whisper, a wave a rustle
      if (k > 0.05 && rustleT - rustleAt >= RUSTLE_MS) {
        rustleAt = rustleT;
        call(lastOpts && lastOpts.onRustle, k);
      }
    }
    lastHold = hp;
  }

  // one frame of the paper's life (also what tests call)
  function advance(dt) {
    if (gone || phase === 'idle') return;
    sim.step(dt);
    afterStep();
    rustle(dt);
  }

  function afterStep() {
    if (!isTorn && sim.tears > 0) onTorn(); // a hard tug tore it inside the sim
    while (fired < fedN && fired < sim.ticketsOut) fireTicket();
    if (phase === 'printing' && !sim.feeding && fired >= fedN) finishPrinting();
    if (isFolded && handing && !sim.grabbing && !sim.dormant) {
      const since = sim.time - landedAt;
      if ((since >= FREEZE_S && sim.stats.maxSpeed < FREEZE_SPEED) || since >= FREEZE_MAX_S) sim.sleepAll();
    }
    if (isTorn && !handing) {
      if (sim.grabbing) settleFrom = sim.time;
      else if (sim.awakeCount() === 0 || sim.time - settleFrom >= (wasHeld ? SETTLE_HELD_S : SETTLE_MAX_S)) handOff();
    }
  }

  function fireTicket() {
    fired++;
    label.textContent = countWording(fired);
    call(lastOpts && lastOpts.onTicket);
  }

  function finishPrinting() {
    if (isPrinted) return;
    phase = 'hanging';
    isPrinted = true;
    sim.params.autoTear = true;
    proxy.tabIndex = 0;
    proxy.setAttribute('aria-label', countWording(total) + ': tear off');
    // tickets beyond what the sim holds are counted and heard, not drawn
    for (let k = fedN; k < total; k++) {
      after((k - fedN + 1) * EXTRA_GAP_MS, () => {
        fired++;
        label.textContent = countWording(fired);
        call(lastOpts && lastOpts.onTicket);
      });
    }
    call(lastOpts && lastOpts.onPrinted);
    if (ripPending) {
      ripPending = false;
      if (!isTorn) tearNow(); // the finger may still hold it: it keeps the torn run
    }
    if (collecting) {
      endHold();
      tearNow();
    }
  }

  function onTorn() {
    if (isTorn) return;
    isTorn = true;
    phase = 'torn';
    sim.params.autoTear = false;
    settleFrom = sim.time;
    proxy.tabIndex = -1;
    label.textContent = tornWording(total);
    el.setAttribute('aria-label', tornWording(total));
    // the finger that ripped it keeps it: from here on it carries the torn run
    if (drag && sim.grabbing && sim.hold() >= 0) wasHeld = true;
    call(lastOpts && lastOpts.onTear, total);
  }

  // Cut loose at the slot (a tap, the keyboard, collect). Needs the last ticket out.
  function tearNow() {
    if (isTorn || !isPrinted) return false;
    const ok = sim.tearAtSlot();
    if (!ok && sim.tears === 0) return false;
    onTorn();
    return true;
  }

  // ---- landed: the paper lies on the floor where it fell, asleep; the booth is told once
  function handOff() {
    if (handing || isFolded) return;
    handing = true;
    const opts = lastOpts;
    const count = total;
    drag = null;
    isFolded = true;
    landedAt = sim.time;
    phase = 'landed';
    proxy.tabIndex = -1;
    call(opts && opts.onFold);
    call(opts && opts.onFolded, { count });
    if (calm) sim.sleepAll(); // reduced motion: no wobble to watch, it lies still at once
    // asleep already: the canvas goes back to a box that holds the paper (the frame loop does it once it sleeps)
    if (sim.awakeCount() === 0) setView(false);
  }

  // Take all paper out of the sim and show an empty frame.
  function wipe() {
    drag = null;
    if (sim.grabbing) sim.release();
    sim.reset();
    sim.params.autoTear = false;
    proxy.tabIndex = -1;
    if (view && place && (view.wide || view.vw !== place.box.w || view.vh !== place.box.h)) setView(false);
    else if (rend && place) draw();
  }

  // ---- headless stepping (reduced motion, collect before the last ticket is out)
  function fastForward(seconds, untilAsleep) {
    const n = Math.round(seconds * 120);
    for (let i = 0; i < n; i++) {
      sim.step(1 / 120);
      if (untilAsleep && !sim.feeding && sim.awakeCount() === 0) break;
    }
  }

  // ---- the API
  function print(count, opts) {
    if (gone) return;
    clear();
    ripPending = false;
    const n = whole(count);
    total = n;
    lastOpts = opts || null;
    calm = reducedMotion === null ? reducedMotionNow() : !!reducedMotion;
    const lines = opts && Array.isArray(opts.lines) ? opts.lines.map((l) => (l && typeof l === 'object' ? l.text : l)).filter((l) => typeof l === 'string' && l) : [];
    receipt.textContent = lines.join(' · ');
    el.setAttribute('aria-label', countWording(n));
    if (n === 0) {
      label.textContent = countWording(0);
      return;
    }
    ensureRenderer();
    fedN = Math.min(n, MAX_PAPER);
    sim.params.seed = ((seed >>> 0) + ++prints * 7919) >>> 0 || 1;
    sim.reset();
    sim.params.autoTear = false;
    const plan = printPlan(n);
    // every ticket out within the existing print budget
    const last = plan.times[plan.times.length - 1] || 0;
    const rate = n > 1 ? Math.max(2, Math.min(34, ((fedN - 1) / Math.max(0.2, last / 1000)))) : 10;
    sim.params.feedRate = rate;
    phase = 'printing';
    sim.feed(fedN);
    label.textContent = countWording(0);
    if (calm) {
      // no animation: the whole run printed and settled off-screen; the sounds still come on the plan
      sim.params.feedRate = 300;
      for (let i = 0; i < 4000 && sim.feeding; i++) sim.step(1 / 120);
      fastForward(4, true);
      fired = fedN; // (afterStep must not announce them again)
      plan.times.forEach((ms, i) => after(ms, () => { label.textContent = countWording(i + 1); call(lastOpts && lastOpts.onTicket); }));
      finishPrintingCalm();
      draw();
      return;
    }
    start();
    draw();
  }

  function finishPrintingCalm() {
    phase = 'hanging';
    isPrinted = true;
    sim.params.autoTear = true;
    proxy.tabIndex = 0;
    label.textContent = countWording(total);
    call(lastOpts && lastOpts.onPrinted);
  }

  function collect() {
    if (gone || handing || isFolded || total === 0 || phase === 'idle') return false;
    if (!isPrinted) {
      // the rest comes out fast (the sim flings the pile about at much more than 34 tickets/s) and is torn
      // the moment the last ticket is out; with reduced motion all of that happens off-screen now
      sim.params.feedRate = Math.max(sim.params.feedRate, 34);
      collecting = true;
      endHold();
      if (!calm) {
        start();
        return true;
      }
      stopTimers();
      for (let i = 0; i < 4000 && sim.feeding; i++) sim.step(1 / 120);
      fired = fedN;
      label.textContent = countWording(total);
      isPrinted = true;
      phase = 'hanging';
      sim.params.autoTear = true;
    }
    stopTimers();
    endHold();
    if (!isTorn && !tearNow()) {
      // nothing could be torn (no free perforation): hand off what is there
      isTorn = true;
      phase = 'torn';
    }
    if (calm) {
      fastForward(SETTLE_MAX_S, true);
      handOff();
      start();
    } else {
      settleFrom = sim.time;
      start();
    }
    return true;
  }

  function clear() {
    stopTimers();
    if (rafId) cancel(rafId);
    rafId = 0;
    isFolded = false; // (before the wipe: the canvas goes back to the box, not to where the paper lay)
    if (total || sim.particles) wipe();
    total = 0;
    fedN = 0;
    fired = 0;
    phase = 'idle';
    isPrinted = false;
    isTorn = false;
    isFolded = false;
    handing = false;
    collecting = false;
    wasHeld = false;
    lastOpts = null;
    drag = null;
    label.textContent = '';
    receipt.textContent = '';
    el.removeAttribute('aria-label');
  }

  function layout(o) {
    if (gone || !o) return;
    // the same placement again (a ResizeObserver's echo): nothing changes, a hold goes on
    const key = JSON.stringify([o.vw, o.vh, o.dpr, o.slot, o.floorPx, o.floor, o.box, !!o.flipped, o.faceShadow]);
    if (place && key === layoutKey) return;
    layoutKey = key;
    endHold(); // a resize or a table turn: the hand lets go
    const vw = Math.max(1, Number(o.vw) || 1);
    const vh = Math.max(1, Number(o.vh) || 1);
    const dpr = Math.max(1, Math.min(3, Number(o.dpr) || 1));
    const slot = { x: Number(o.slot && o.slot.x) || vw / 2, y: Number(o.slot && o.slot.y) || vh * 0.2, w: Number(o.slot && o.slot.w) || vw * 0.2 };
    const floor = o.floor === 'edge' ? 'edge' : 'carpet';
    const flipped = !!o.flipped;
    const floorIn = Number.isFinite(Number(o.floorPx)) ? Number(o.floorPx) : floor === 'edge' ? (flipped ? 0 : vh) : vh * 0.7;
    // the canvas covers `box` only (screen CSS px); everything below is worked out relative to it
    let box = { x: 0, y: 0, w: vw, h: vh };
    if (o.box && Number(o.box.w) > 1 && Number(o.box.h) > 1) {
      const bx = Math.max(0, Math.min(vw - 2, Number(o.box.x) || 0));
      const by = Math.max(0, Math.min(vh - 2, Number(o.box.y) || 0));
      box = { x: bx, y: by, w: Math.min(vw - bx, Number(o.box.w)), h: Math.min(vh - by, Number(o.box.h)) };
    }
    let sx = slot.x - box.x;
    let sy = slot.y - box.y;
    let fp = floorIn - box.y;
    // a card turned 180: fit the mirrored scene, then roll the camera half way round (up = -y, lens shift negated)
    if (flipped) {
      sx = box.w - sx;
      sy = box.h - sy;
      fp = box.h - fp;
    }
    // 'edge': the heap lies toward the viewer and would fall off the bottom of the screen with the face/floor line
    // exactly there; the line sits EDGE_LIFT of the screen height above it, so the paper's back half stays in view
    if (floor === 'edge') fp -= vh * EDGE_LIFT;
    const fitAt = (f) => fitPlacement({ vw: box.w, vh: box.h, slot: { x: sx, y: sy, w: slot.w }, floorPx: f, elevationDeg: floor === 'edge' ? 4 : 20 });
    let fit = fitAt(fp);
    if (floor === 'edge') {
      // The heap reaches out to the glass (EDGE_DEPTH), and the nearer it is the lower it shows: lift the
      // face/floor line until the foot of the glass is on screen, a little above the edge.
      const want = fp + vh * EDGE_LIFT - vh * 0.025;
      const front = (fx) => projector(fx.cam, box.w, box.h)([0, fx.floorY, EDGE_DEPTH])[1];
      if (front(fit) > want) {
        let lo = sy + 0.02 * vh;
        let hi = fp;
        for (let k = 0; k < 14; k++) {
          const mid = (lo + hi) / 2;
          if (front(fitAt(mid)) > want) hi = mid;
          else lo = mid;
        }
        fp = lo;
        fit = fitAt(fp);
      }
    }
    const cam = fit.cam;
    if (flipped) {
      cam.up = [0, -1, 0];
      if (cam.shift) cam.shift = [-cam.shift[0], -cam.shift[1]];
    }
    cam.faceShadow = o.faceShadow === undefined ? 1 : Math.max(0, Math.min(1, Number(o.faceShadow) || 0));
    place = { vw: box.w, vh: box.h, screenW: vw, screenH: vh, box, dpr, slot, floorPx: floorIn, floor, flipped, cam, floorY: fit.floorY, faceShadow: cam.faceShadow };
    // 'edge': the screen's glass is a wall in front of the face, so the heap bunches up behind it instead of
    // spilling toward the viewer and off the bottom of the screen (CONTRACT 36.4)
    sim.params.frontZ = floor === 'edge' ? sim.params.faceZ + EDGE_DEPTH : Infinity;
    if (Math.abs(sim.params.floorY - fit.floorY) > 1e-6) sim.setFloor(fit.floorY);
    ensureRenderer();
    if (rend && typeof rend.setFaceShadow === 'function') rend.setFaceShadow(cam.faceShadow);
    view = null;
    setView(false);
    // the proxy button sits where the strip leaves the slot
    proxy.style.left = slot.x - 22 + 'px';
    proxy.style.top = (flipped ? slot.y - 50 : slot.y + 6) + 'px';
    if (active()) start();
  }

  function setFloor() {
    /* the paper's floor comes from layout() (35.3): this keeps the strip.js shape and does nothing */
  }

  // ---- touch: grab, swing, tug to tear, tap to tear
  let drag = null; // { id, t, x0, y0, t0, moved, n, d }: the finger, and the plane (n . p = d) it moves the paper in
  let ripPending = false; // pulled hard while still printing: rip as the last ticket comes out
  let wasHeld = false; // the torn paper was carried by the hand: it falls further when let go
  let layoutKey = '';

  // Where the finger is in the world: on the upright plane through the grabbed point that faces the camera, kept
  // above the floor, in front of the cabinet face, behind the glass, and in front of the camera.
  function fingerAt(e) {
    const ray = rayAt(e);
    if (!ray) return null;
    const P = sim.params;
    const den = ray.d[0] * drag.n[0] + ray.d[1] * drag.n[1] + ray.d[2] * drag.n[2];
    let t = drag.t;
    if (den > 1e-4) {
      const tt = (drag.d - (ray.o[0] * drag.n[0] + ray.o[1] * drag.n[1] + ray.o[2] * drag.n[2])) / den;
      if (tt > 0.05 && tt < drag.t * 4) t = tt;
    }
    let p = [ray.o[0] + ray.d[0] * t, ray.o[1] + ray.d[1] * t, ray.o[2] + ray.d[2] * t];
    const low = P.floorY + HOLD_FLOOR;
    if (p[1] < low && ray.d[1] < -1e-3) {
      // below the floor in that plane: the finger has come nearer than the paper. It carries it along just above
      // the floor to under the finger, and the upright plane moves with it (lifted again, it rises from there)
      const t2 = (low - ray.o[1]) / ray.d[1];
      if (t2 > 0.05) {
        p = [ray.o[0] + ray.d[0] * t2, low, ray.o[2] + ray.d[2] * t2];
        p[2] = Math.max(P.faceZ + HOLD_WALL, p[2]);
        if (Number.isFinite(P.frontZ)) p[2] = Math.min(P.frontZ - HOLD_WALL, p[2]);
        drag.d = p[0] * drag.n[0] + p[1] * drag.n[1] + p[2] * drag.n[2];
        drag.t = t2;
      }
    }
    p[1] = Math.max(low, p[1]);
    p[2] = Math.max(P.faceZ + HOLD_WALL, p[2]);
    if (Number.isFinite(P.frontZ)) p[2] = Math.min(P.frontZ - HOLD_WALL, p[2]);
    return p;
  }

  // The hand lets go (a lifted finger, a cancelled touch, the page hidden, a resize): the paper drops from
  // where it is, lands, folds and goes to the pile as after any tear.
  function endHold() {
    if (!drag) return;
    drag = null;
    if (sim.grabbing) sim.release();
    if (isTorn && !handing) settleFrom = sim.time;
    if (isFolded) landedAt = sim.time; // picked up again after the landing: it is given its time to settle afresh
    start();
  }

  // Where a pushing finger is: on the level of the paper it pushes (the horizontal plane through the point it
  // went down on), between the cabinet face and the glass. Its height is the paper's own (the sim ignores it).
  function pushAt(e) {
    const ray = rayAt(e);
    if (!ray) return null;
    const P = sim.params;
    const py = drag.p0[1];
    let p = null;
    if (ray.d[1] < -1e-3) {
      const t = (py - ray.o[1]) / ray.d[1];
      if (t > 0.05) p = [ray.o[0] + ray.d[0] * t, py, ray.o[2] + ray.d[2] * t];
    }
    if (!p) return drag.last || null; // the ray runs above the paper's level: stay where it was
    const ox = p[0] - drag.p0[0], oz = p[2] - drag.p0[2];
    const r = Math.hypot(ox, oz);
    if (r > PUSH_REACH) { p[0] = drag.p0[0] + (ox * PUSH_REACH) / r; p[2] = drag.p0[2] + (oz * PUSH_REACH) / r; }
    p[2] = Math.max(P.faceZ + HOLD_WALL, p[2]);
    if (Number.isFinite(P.frontZ)) p[2] = Math.min(P.frontZ - HOLD_WALL, p[2]);
    drag.last = p;
    return p;
  }

  // Does this touch start on something a player presses (or in the shell's menu)? Then it is never the paper's.
  function onControl(e) {
    let t = e && e.target;
    if (t && t.nodeType === 3) t = t.parentElement; // a text node
    try {
      return !!(t && typeof t.closest === 'function' && t.closest(CONTROL));
    } catch {
      return false;
    }
  }

  // The torn paper, falling or lying on the floor, under a new finger: the end of a run lifts it, anywhere else
  // on the floor pushes it (CONTRACT 42). Returns true if the touch was taken.
  function retouch(e) {
    if (calm || !rend || !place || !isTorn || sim.particles === 0) return false;
    if (onControl(e)) return false;
    const ray = rayAt(e);
    if (!ray) return false;
    const o = [ray.o[0], ray.o[1], ray.o[2]];
    const pk = sim.pick(o, ray.d);
    if (!pk) return false;
    const piece = sim.piece;
    const pc = piece[pk.particle];
    if (pc === sim.attachedPiece) return false; // the stub still in the slot stays there
    // the run's ends: its first and last rows (a run is one piece: it was cut loose by a tear at each end)
    let rMin = Infinity, rMax = -Infinity;
    const row = sim.row, kin = sim.kin;
    for (let i = 0; i < sim.particles; i++) {
      if (piece[i] !== pc || kin[i]) continue;
      if (row[i] < rMin) rMin = row[i];
      if (row[i] > rMax) rMax = row[i];
    }
    const R = sim.dims.R;
    const hit = sim.grab(o, ray.d);
    if (!hit) return false;
    if (piece[hit.particle] !== pc) { sim.release(); return false; }
    const r = row[hit.particle];
    const atEnd = rMax - rMin <= SHORT_RUN * R || r - rMin <= END_TICKETS * R || rMax - r <= END_TICKETS * R;
    const vv = sim.v, h3 = hit.particle * 3;
    const inAir = Math.hypot(vv[h3], vv[h3 + 1], vv[h3 + 2]) > AIR_SPEED;
    const lift = atEnd || inAir;
    if (sim.hold({ push: !lift }) < 0) {
      sim.release();
      return false;
    }
    e.preventDefault();
    e.stopImmediatePropagation(); // one strip takes the touch: another strip's listener on `document` must not also get it
    const cam = view.cam;
    const f3 = sub(cam.target, cam.eye);
    const fwd = norm([f3[0], 0, f3[2]]);
    const hp = hit.point;
    drag = { id: e.pointerId, t: hit.t, x0: e.clientX, y0: e.clientY, t0: performance.now(), moved: 0, n: fwd, d: dot(fwd, hp), mode: lift ? 'lift' : 'push', p0: hp.slice(), last: null, again: true };
    if (lift) wasHeld = true; // let go before it has landed, it falls further: it is given longer to land
    setView(true); // carried or pushed, the paper may go anywhere on the screen
    start();
    return true;
  }

  function rayAt(e) {
    if (!rend) return null;
    try {
      return rend.pickRay(e.clientX, e.clientY);
    } catch {
      return null;
    }
  }

  function onDown(e) {
    if (drag && e.pointerId !== drag.id && !gone && rend) {
      // a second finger on this paper: the hand lets go (a second touch elsewhere is someone else's, and a touch
      // on a button is the button's even with the carried paper over it: CONTRACT 42)
      if (onControl(e)) return;
      const r2 = rayAt(e);
      if (r2 && paperUnder(r2)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        endHold();
      }
      return;
    }
    if (gone || drag || !rend || !place || phase === 'idle') return;
    if (e.button !== undefined && e.button > 0) return;
    if (isTorn) { retouch(e); return; } // torn off: falling or lying on the floor (CONTRACT 42)
    if (isFolded || handing) return;
    const ray = rayAt(e);
    if (!ray) return;
    const hit = sim.grab([ray.o[0], ray.o[1], ray.o[2]], ray.d);
    if (!hit) return;
    e.preventDefault();
    e.stopImmediatePropagation(); // one strip takes the touch: another strip's listener on `document` must not also get it
    // the finger moves the paper in the upright plane through the grabbed point that faces the camera (parallel
    // to the cabinet face): up the screen is up in the room, and the paper never runs into the machine
    const cam = view.cam;
    const f3 = sub(cam.target, cam.eye);
    const fwd = norm([f3[0], 0, f3[2]]);
    const hp = hit.point || [ray.o[0] + ray.d[0] * hit.t, ray.o[1] + ray.d[1] * hit.t, ray.o[2] + ray.d[2] * hit.t];
    drag = { id: e.pointerId, t: hit.t, x0: e.clientX, y0: e.clientY, t0: performance.now(), moved: 0, n: fwd, d: dot(fwd, hp) };
    setView(true); // the paper may now go anywhere on the screen
    start();
  }
  function onMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    e.preventDefault();
    e.stopImmediatePropagation(); // one strip takes the touch: another strip's listener on `document` must not also get it
    if (e.pointerType === 'mouse' && e.buttons === 0) {
      // the button came up outside the window: no pointerup was seen
      endHold();
      return;
    }
    drag.moved = Math.max(drag.moved, Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0));
    const at = drag.mode === 'push' ? pushAt(e) : fingerAt(e);
    if (at) sim.drag(at);
    // Pulled far enough: rip it off at the slot, and keep hold of the torn run.
    if (!isTorn && drag.moved >= RIP_PX) {
      if (isPrinted) drag.ripped = tearNow();
      else if (!ripPending) {
        // still printing: the rest comes out fast and rips off the moment the last ticket is out
        ripPending = true;
        sim.params.feedRate = Math.max(sim.params.feedRate, 34);
      }
    }
    start();
  }
  function onUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    e.preventDefault();
    e.stopImmediatePropagation(); // one strip takes the touch: another strip's listener on `document` must not also get it
    const d = drag;
    const cancelled = e.type === 'pointercancel';
    endHold();
    if (!cancelled && !isTorn && isPrinted && d.moved < TAP_PX && performance.now() - d.t0 <= TAP_MS) {
      if (tearNow() && calm) {
        fastForward(SETTLE_MAX_S, true);
        handOff();
        start();
      }
    }
    if (isTorn && !handing) settleFrom = sim.time;
    start();
  }
  // is there paper under this ray (without grabbing it)?
  function paperUnder(ray) {
    return !!sim.pick([ray.o[0], ray.o[1], ray.o[2]], ray.d);
  }
  function onHide() {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') endHold();
  }
  function onBlur() {
    endHold();
  }
  function onKey(e) {
    if (e.target !== proxy) return;
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault();
      if (tearNow()) {
        if (calm) {
          fastForward(SETTLE_MAX_S, true);
          handOff();
          start();
        } else start();
      }
    }
  }

  const hasDoc = typeof document !== 'undefined' && !!document.addEventListener;
  if (hasDoc) {
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('pointermove', onMove, true);
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('pointercancel', onUp, true);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('visibilitychange', onHide);
    if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('blur', onBlur);
  }

  function dispose() {
    if (gone) return;
    clear();
    gone = true;
    if (hasDoc) {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('pointermove', onMove, true);
      document.removeEventListener('pointerup', onUp, true);
      document.removeEventListener('pointercancel', onUp, true);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('visibilitychange', onHide);
      if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('blur', onBlur);
    }
    try {
      if (rend && rend.dispose) rend.dispose();
    } catch {
      /* ignore */
    }
    rend = null;
    if (el.parentNode) el.parentNode.removeChild(el);
    if (live) live.delete(api);
  }

  const api = {
    el,
    label,
    receipt,
    layout,
    print,
    collect,
    clear,
    dispose,
    setFloor,
    get count() { return total; },
    get torn() { return isTorn; },
    get printed() { return isPrinted; },
    get folded() { return isFolded; },
    get holding() { return !!drag && sim.holding; }, // the torn paper is in the player's hand (38.5)
    // for tests and the dev page
    sim,
    _tick: (dt) => { advance(dt); },
    _pointer: { down: onDown, move: onMove, up: onUp, hide: endHold },
    get _renderer() { return rend; },
    get _placement() { return place; },
  };
  // for checks in the browser, like window.__rr: the strips alive on the page
  const live = typeof window !== 'undefined' ? (window.__paperStrips = window.__paperStrips || new Set()) : null;
  if (live) live.add(api);
  return api;
}
