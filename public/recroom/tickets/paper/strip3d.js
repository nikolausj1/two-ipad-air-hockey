// The ticket strip in real paper: the same API as tickets/strip.js (CONTRACT 32.4, 35.3), drawn by the
// paper simulation (sim.js) and renderer (render.js) on a transparent WebGL canvas laid over the scene.
//
//   const strip = createPaperStrip({ title: 'REC ROOM', paper: 'buff', seed: 1 });
//   scene.append(strip.el);                       // a full-size layer: position absolute, inset 0, pointer-events none
//   card.append(strip.label, strip.receipt);      // the same DOM as strip.js's
//   strip.layout({ vw, vh, dpr, slot: { x, y, w }, floorPx, floor: 'carpet' | 'edge' });   // screen CSS px; again on resize
//   strip.print(7, { lines, onTicket, onTear, onFold, onFolded: ({ rect, count, clone }) => {}, onPrinted });
//   strip.collect();  strip.clear();  strip.dispose();
//   strip.count  strip.torn  strip.printed  strip.folded
//
// Headless: with no document or no WebGL it still runs the sim and calls every callback (the
// hand-off then carries rect null, which the corner stack handles); `_tick(seconds)` advances it by
// hand for tests, and `opts.renderer` / `opts.reducedMotion` replace the renderer and the media query.
//
// Touches `document` only inside functions.

import { createPaperSim, TICKET_W } from './sim.js';
import * as renderModule from './render.js';
import { printPlan, countWording, tornWording, HOUSE_TITLE } from '../strip.js';

const FOV = 30;
const SETTLE_MAX_S = 1.5; // after the tear, the pile is given this long (sim time) to settle before the hand-off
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
    if (!place) return null;
    return Object.assign({}, place.cam, { floor: place.floor });
  }

  function draw(opts) {
    if (!rend || !place) return;
    lastCam = currentCam();
    try {
      rend.render(lastCam, opts);
    } catch {
      /* a lost context: skip the frame */
    }
  }

  function active() {
    return !gone && (sim.awakeCount() > 0 || sim.feeding || sim.grabbing || (torn() && !handing && !isFolded));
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
  }

  // one frame of the paper's life (also what tests call)
  function advance(dt) {
    if (gone || phase === 'idle') return;
    sim.step(dt);
    afterStep();
  }

  function afterStep() {
    if (!isTorn && sim.tears > 0) onTorn(); // a hard tug tore it inside the sim
    while (fired < fedN && fired < sim.ticketsOut) fireTicket();
    if (phase === 'printing' && !sim.feeding && fired >= fedN) finishPrinting();
    if (isTorn && !handing) {
      if (sim.grabbing) settleFrom = sim.time;
      else if (sim.awakeCount() === 0 || sim.time - settleFrom >= SETTLE_MAX_S) handOff();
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
      if (sim.grabbing) sim.release();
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

  // ---- the hand-off: snapshot the pile, take it out of the sim, tell the booth
  function paperBox() {
    // the screen bounding box of the paper that is out of the machine, CSS px
    if (!place) return null;
    const pr = projector(place.cam, place.vw, place.vh);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const x = sim.x;
    for (let i = 0; i < sim.particles; i++) {
      if (sim.kin[i]) continue;
      const wx = x[i * 3], wy = x[i * 3 + 1], wz = x[i * 3 + 2];
      if (wz < -0.001) continue;
      const q = pr([wx, wy, wz]);
      if (q[0] < x0) x0 = q[0];
      if (q[0] > x1) x1 = q[0];
      if (q[1] < y0) y0 = q[1];
      if (q[1] > y1) y1 = q[1];
    }
    if (!(x0 < x1)) return null;
    const m = 3;
    x0 = Math.max(0, Math.floor(x0 - m)); y0 = Math.max(0, Math.floor(y0 - m));
    x1 = Math.min(place.vw, Math.ceil(x1 + m)); y1 = Math.min(place.vh, Math.ceil(y1 + m));
    if (x1 - x0 < 2 || y1 - y0 < 2) return null;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  function snapshot() {
    if (!rend || !place) return { rect: null, clone: null };
    const box = paperBox();
    if (!box) return { rect: null, clone: null };
    try {
      // the paper alone if the renderer can (35.2), else the frame as it is; read in the same task as the draw
      draw({ paperOnly: true });
      const cv = mk('canvas');
      cv.width = Math.max(1, Math.round(box.w * place.dpr));
      cv.height = Math.max(1, Math.round(box.h * place.dpr));
      cv.style.width = box.w + 'px';
      cv.style.height = box.h + 'px';
      cv.className = 'rr-ticket-clone';
      const ctx = cv.getContext && cv.getContext('2d');
      if (!ctx) return { rect: null, clone: null };
      const k = place.dpr;
      ctx.drawImage(canvas, Math.round(box.x * k), Math.round(box.y * k), Math.round(box.w * k), Math.round(box.h * k), 0, 0, cv.width, cv.height);
      const r = canvas.getBoundingClientRect();
      const left = r.left + box.x;
      const top = r.top + box.y;
      return { rect: { left, top, width: box.w, height: box.h, right: left + box.w, bottom: top + box.h, x: left, y: top }, clone: cv };
    } catch {
      return { rect: null, clone: null };
    }
  }

  function handOff() {
    if (handing || isFolded) return;
    handing = true;
    const opts = lastOpts;
    const count = total;
    call(opts && opts.onFold);
    const { rect, clone } = snapshot();
    wipe();
    isFolded = true;
    phase = 'idle';
    call(opts && opts.onFolded, { rect, count, clone });
  }

  // Take all paper out of the sim and show an empty frame.
  function wipe() {
    if (sim.grabbing) sim.release();
    sim.reset();
    sim.params.autoTear = false;
    proxy.tabIndex = -1;
    if (rend && place) draw();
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
    if (sim.grabbing) sim.release();
    if (!isTorn && !tearNow()) {
      // nothing could be torn (no free perforation): hand off what is there
      isTorn = true;
      phase = 'torn';
    }
    if (calm) {
      fastForward(SETTLE_MAX_S, true);
      handOff();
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
    lastOpts = null;
    drag = null;
    label.textContent = '';
    receipt.textContent = '';
    el.removeAttribute('aria-label');
  }

  function layout(o) {
    if (gone || !o) return;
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
    canvas.style.left = box.x + 'px';
    canvas.style.top = box.y + 'px';
    if (rend) rend.resize(box.w, box.h, dpr);
    else {
      canvas.style.width = box.w + 'px';
      canvas.style.height = box.h + 'px';
    }
    if (rend && typeof rend.setFaceShadow === 'function') rend.setFaceShadow(cam.faceShadow);
    // the proxy button sits where the strip leaves the slot
    proxy.style.left = slot.x - 22 + 'px';
    proxy.style.top = (flipped ? slot.y - 50 : slot.y + 6) + 'px';
    draw();
    if (active()) start();
  }

  function setFloor() {
    /* the paper's floor comes from layout() (35.3): this keeps the strip.js shape and does nothing */
  }

  // ---- touch: grab, swing, tug to tear, tap to tear
  let drag = null; // { id, t, x0, y0, t0, moved }
  let ripPending = false; // pulled hard while still printing: rip as the last ticket comes out

  function rayAt(e) {
    if (!rend) return null;
    try {
      return rend.pickRay(e.clientX, e.clientY);
    } catch {
      return null;
    }
  }

  function onDown(e) {
    if (gone || drag || !rend || !place || phase === 'idle' || isFolded || handing) return;
    if (e.button !== undefined && e.button > 0) return;
    const ray = rayAt(e);
    if (!ray) return;
    const hit = sim.grab([ray.o[0], ray.o[1], ray.o[2]], ray.d);
    if (!hit) return;
    e.preventDefault();
    e.stopImmediatePropagation(); // one strip takes the touch: another strip's listener on `document` must not also get it
    drag = { id: e.pointerId, t: hit.t, x0: e.clientX, y0: e.clientY, t0: performance.now(), moved: 0 };
    start();
  }
  function onMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    e.preventDefault();
    e.stopImmediatePropagation(); // one strip takes the touch: another strip's listener on `document` must not also get it
    drag.moved = Math.max(drag.moved, Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0));
    const ray = rayAt(e);
    if (ray) sim.drag([ray.o[0] + ray.d[0] * drag.t, ray.o[1] + ray.d[1] * drag.t, ray.o[2] + ray.d[2] * drag.t]);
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
    drag = null;
    const cancelled = e.type === 'pointercancel';
    sim.release();
    if (!cancelled && !isTorn && isPrinted && d.moved < TAP_PX && performance.now() - d.t0 <= TAP_MS) {
      if (tearNow() && calm) {
        fastForward(SETTLE_MAX_S, true);
        handOff();
      }
    }
    if (isTorn && !handing) settleFrom = sim.time;
    start();
  }
  function onKey(e) {
    if (e.target !== proxy) return;
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault();
      if (tearNow()) {
        if (calm) {
          fastForward(SETTLE_MAX_S, true);
          handOff();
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
    }
    try {
      if (rend && rend.dispose) rend.dispose();
    } catch {
      /* ignore */
    }
    rend = null;
    if (el.parentNode) el.parentNode.removeChild(el);
  }

  return {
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
    // for tests and the dev page
    sim,
    _tick: (dt) => { advance(dt); },
    _pointer: { down: onDown, move: onMove, up: onUp },
    get _renderer() { return rend; },
    get _placement() { return place; },
  };
}
