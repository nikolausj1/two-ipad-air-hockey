// Foosball: the view. Hand-written WebGL2 on gl/kit.js. See docs/rec-room/CONTRACT-foosball.md section 5.
//
//   const view = createView(stage, { role, pov, view, look, gapPx, gap, pads, words });
//   view.draw(state, now)      every frame, also in a menu or a pause: the picture is made a little at a time in here
//   view.resize([w, h]);  view.event(ev, now);  view.setView(i);  view.setLook(i);  view.setGap(gapPx, gap);  view.destroy();
//   view.handleAt(px, py) -> { side, handle }     which handle a touch there takes hold of
//   view.setHeld(side, handle, on);  view.rodScale(side, i) -> px a metre;  view.padReach(side) -> px
//   view.toWorld(px, py) -> { x, y } | null;  view.toScreen(x, y, z) -> { x, y }
//   view.scoreRects(), view.padRects()            where the numbers and the pads are, CSS px, to keep clear of
//   view.ready      there is a picture on screen: false before the first one and while the GL context is lost, true
//                   through a resize and a change of scene or view (the old picture stays until the new one is
//                   good enough; toWorld, toScreen, handleAt and the rest change over with it)
//   view.failed     null, or a short string once the renderer cannot run here. draw() then does nothing
//   view.settled    true once the kept picture is finished (it goes on getting finer for a few seconds)
//
// How a frame is made. The room, the cabinet and the playfield never move and neither does the camera, so they are
// ray traced once (view-trace.js) and kept; a frame puts that picture down, darkens it where the moving things
// keep the lamps off it, and draws them over it under the same lamps (view-live.js). In Behind the two handle pads
// are a second kept picture, a strip laid over the bottom of the first. A frame in which nothing changed draws
// nothing at all, except that Cosmic's sky (view-sky.js) goes on moving, at about 30 frames a second when it is
// alone, and not at all while the page is hidden or less motion is asked for.

import { TABLE, RODS, HANDLES, SIDES, endOf, other, rodY } from './table.js';
import { createKit, boxGeometry, tubeGeometry, transformGeometry, mergeGeometry, canvas2d } from '../../gl/kit.js';
import { makeCosmicTextures } from '../hoops/cosmic.js';
import { layoutOf, duoScale, toPlane, toPx, padXY, handleOf, OX, EYE } from './view-layout.js';
import { createTracer } from './view-trace.js';
import { createPrograms, createShadows, noiseTable, MAX_BEAD, MEN } from './view-live.js';
import { buildMan, buildManShadow, buildRod, buildRodShadow, buildPadHandle, buildBead, HANDLE_L, HANDLE_R } from './view-mesh.js';
import { createFx, createFxGL } from './view-fx.js';
import { createSky } from './view-sky.js';
import { paintNumbers, paintGoal, paintBeadNumbers } from './view-score.js';
import { arcade } from './scene-arcade.js';
import { retro, WIRE } from './scene-retro.js';
import { cosmic, COSMIC_MOTION } from './scene-cosmic.js';

export { duoScale };

const SCENES = [arcade, retro, cosmic];
const SPP = 40; // rays a pixel in the finished picture
const BUDGET = 6; // ms of GPU time a frame it may take while the game goes on over it
const BUDGET_BLANK = 14; // and while there is nothing to show
const SHOW_AT = 10; // rays a pixel in the first one shown
const MAX_PX = 3.0e6; // device pixels at most
const LEAN_PX = 1.7e6; // and on a device that was seen not to keep up with that
const SHADOW = 768; // the first lamp's shadow map
const PERSIST = 0.019; // s: how long the eye holds on to the ball's markings
const SKY_MS = 30; // Cosmic with nothing but its sky moving: a frame no sooner than this after the last
const GOAL_MS = 1900; // the word that comes up at a goal
const LOST_FOR = 8000; // ms of frames without a GL context before it counts as gone for good
const HELD_S = 0.09; // s: a held handle's light comes and goes in about this
let lean = false; // seen on this device since the page was loaded
const NOBODY = { s: 0, a: 0 };
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function createView(stage, o = {}) {
  const role = o.role || 'solo', pov = role === 'solo' ? o.pov || 'host' : role, far = other(pov);
  const sgn = pov === 'guest' ? 1 : -1; // world to view frame, in x and y (view-layout.js)
  let viewI = o.view ? 1 : 0, look = clamp(o.look | 0, 0, 2), gapPx = o.gapPx || 0, gap = o.gap;

  const canvas = document.createElement('canvas');
  canvas.className = 'foosball-gl';
  canvas.setAttribute('aria-label', 'The table');
  canvas.style.cssText = 'position:absolute;left:0;top:0;z-index:0;display:block;pointer-events:none;-webkit-user-select:none;user-select:none;';
  const onCanvas = stage && stage.tagName === 'CANVAS'; // the shell's own canvas: stand right over it
  if (onCanvas) { canvas.style.position = 'fixed'; stage.after(canvas); } else (stage || document.body).appendChild(canvas);

  let kit, gl, res = null, cur = null, next = null, lay = null;
  let W = 0, H = 0, dpr = 1, dead = false, failed = null, lostMs = 0;
  const fit = { k: 1, x: 0, y: 0 }; // how the picture on show sits in the stage: all of it, or fitted into the middle while it is from another size
  const costs = {}; // by scene and view: ms a unit of work took for each pixel
  let owed = 0, ease = 1, slow = 16, lastDraw = 0, lastT = 0, started = 0, frameNo = 0;
  let dirty = true, shown = false, shownN = 0, sig = '';
  let lastSize = [], late = 0, lateN = 0; // see pace()
  const stats = { frames: 0, skipped: 0, bakeMs: 0 };

  // what the frame needs of the state, in the view frame
  let patchAll = true, ballSh = null; // the shadows: all to be made again; where the ball's lies
  const rodS = new Float32Array(32), rodKS = new Float32Array(32), manS = new Float32Array(MEN * 2), order = []; // the same, sorted along the table, for the shadows
  const rodV = new Float32Array(32), rodK = new Float32Array(32), manV = new Float32Array(MEN * 2);
  const held = {}; for (const s of SIDES) for (const h of ['def', 'off']) held[s + h] = { on: false, k: 0 };
  const spin = new Float32Array([1, 0, 0, 0, 0.8, 0.6, 0, -0.6, 0.8]), axis = new Float32Array([1, 0, 0, 0]);
  let ballWas = null, fxWas = false, skyAt = -1e9, show = null;
  const fx = createFx({ sgn });
  const skyBy = { motion: COSMIC_MOTION, at: null }; // at: seconds, its clock held there (dev page)
  const score = { a: -1, b: -1, target: 0, beads: null, t: 0 };

  guard(() => {
    kit = createKit(canvas, { antialias: true, onLost() { res = null; cur = next = null; shown = false; lostMs = 0; }, onRestored() { if (!dead) guard(() => { init(); rebuild(); }); } });
    gl = kit.gl;
    init();
    size();
  });

  /** Run it; what it throws is the end of this renderer, unless the context went away under it. */
  function guard(f) {
    if (failed) return undefined;
    try { return f(); } catch (e) {
      if (!kit || !kit.lost) { failed = String((e && e.message) || e).replace(/\s+/g, ' ').trim().slice(0, 160) || 'error'; console.error('Foosball view:', e); }
      return undefined;
    }
  }

  function init() {
    gl.getExtension('EXT_texture_filter_anisotropic'); // a restored context has to be asked again
    res = { tracer: createTracer(kit), live: {}, man: kit.mesh(buildMan()), manMid: kit.mesh(buildMan(1)), manLow: kit.mesh(buildManShadow()), rodLow: kit.mesh(buildRodShadow()), vao: gl.createVertexArray(), map: kit.shadowTarget(SHADOW), noise: noiseTable(kit), sky: null };
    score.a = -1;
  }
  /** What one scene draws with: programs and shapes, made the first time it shows. */
  function liveOf(i) {
    if (!res.live[i]) {
      const p = createPrograms(kit, i);
      p.rodMesh = kit.mesh(buildRod(i)); p.padMesh = kit.mesh(buildPadHandle(i));
      if (i === 1) { p.beadMesh = kit.mesh(buildBead()); const c = canvas2d(640, 64); paintBeadNumbers(c.getContext('2d'), 640, 64); p.beadTex = kit.texture(c, { mipmap: true }); c.width = 0; }
      else { p.sc = canvas2d(...(i ? [768, 162] : [648, 132])); p.scTex = blankTex(p.sc.width, p.sc.height); }
      res.live[i] = p;
    }
    return res.live[i];
  }
  function blankTex(w, h) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(w, h))) + 1, gl.SRGB8_ALPHA8, w, h);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  }
  function upload(t, c) { gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D); }

  function size(w, h) {
    lastSize = [w, h];
    const r = !w && stage && !onCanvas ? { width: stage.clientWidth, height: stage.clientHeight } : { width: w || window.innerWidth, height: h || window.innerHeight };
    const nw = Math.max(1, Math.round(r.width || window.innerWidth)), nh = Math.max(1, Math.round(r.height || window.innerHeight));
    const d = Math.min(window.devicePixelRatio || 1, 3, Math.sqrt((lean ? LEAN_PX : MAX_PX) / (nw * nh)));
    if (nw === W && nh === H && d === dpr && (cur || next)) return;
    W = nw; H = nh; dpr = d;
    place();
    rebuild();
  }
  function place() {
    const w = lay && cur ? lay.w : W, h = lay && cur ? lay.h : H;
    fit.k = Math.min(W / w, H / h); fit.x = (W - w * fit.k) / 2; fit.y = (H - h * fit.k) / 2;
    canvas.style.left = fit.x + 'px'; canvas.style.top = fit.y + 'px';
    canvas.style.width = w * fit.k + 'px'; canvas.style.height = h * fit.k + 'px';
  }

  /**
   * Everything that hangs on the layout, the view or the scene: made as `next`, and taken as `cur` once its
   * picture is good enough to show. Until then the old one goes on being drawn, so a change of scene or view
   * never freezes the ball or shows a blank.
   */
  function rebuild() {
    dirty = true;
    if (!res || kit.lost) return;
    const S = SCENES[look], L = layoutOf({ w: W, h: H, role, view: viewI, gapPx, gap, sgn, pads: o.pads });
    const w = Math.round(W * dpr), h = Math.round(H * dpr), key = [look, viewI, W, H, w, h, L.gap].join();
    // free first, then make: only the old picture's 8 bits stay, to stand in for the new one
    if (next) next = scrap(next);
    if (cur && cur.key === key && !cur.pic.busy) { rest(); return; } // back to what is on show
    if (cur && !shown) cur = scrap(cur);
    if (cur) cur.pic.freeze();
    res.tracer.rest();
    if (!S.sky) { if (!(cur && cur.S.sky)) dropSky(); /* else Cosmic is still on show, its sky moving: rest() lets it go */ } else if (!res.sky) res.sky = makeCosmicTextures(kit);
    const lamps = S.lamps(L), built = S.build(L), strip = L.padLay && L.padLay.strip ? L.padLay : null;
    next = { key, look, view: viewI, S, lay: L, lamps, built, w, h, field: kit.mesh(solid(built.prims.all.slice(0, 1))), depth: kit.mesh(solid(built.prims.all.slice(1))), pic: null, strip };
    const main = res.tracer.start(S, L, built.prims, lamps, w, h, SPP);
    let pads = null;
    if (strip) { next.padLamps = S.lamps(strip); next.stripPx = { y: 0, h: Math.round(strip.h * dpr) }; pads = res.tracer.start(S, strip, S.build(strip).prims, next.padLamps, w, next.stripPx.h, SPP); }
    next.pic = both(main, pads);
    started = performance.now();
    owed = 0;
    if (!cur) take();
  }
  /** The room's picture and the pads' as one piece of work. */
  function both(main, pads) {
    return {
      main, pads,
      get busy() { return main.busy || !!(pads && pads.busy); },
      get n() { return pads ? Math.min(main.n, pads.n) : main.n; },
      able: () => main.able(), queued: () => main.queued(), measure: (sky) => main.measure(sky),
      work(units, sky) { let did = main.busy && main.work(units, sky); if (pads && pads.busy && (pads.n <= main.n || !main.busy)) did = pads.work(main.busy ? 6 : units * 3, sky) || did; return did; },
      freeze() { main.freeze(); if (pads) pads.freeze(); }, dispose() { main.dispose(); if (pads) pads.dispose(); },
    };
  }
  /** `next` becomes what is drawn. Without an old picture it does so at once, and draw() waits for it. */
  function take() {
    if (cur) scrap(cur);
    cur = next; next = null; lay = cur.lay;
    if (canvas.width !== cur.w || canvas.height !== cur.h) { canvas.width = cur.w; canvas.height = cur.h; } // empties it: draw() fills it in the same go
    place(); liveOf(cur.look);
    cur.shadows = createShadows(kit, lay, cur.lamps);
    statics();
    score.a = -1; shownN = 0; dirty = true;
  }
  function scrap(q) { if (q.pic) q.pic.dispose(); q.depth.dispose(); q.field.dispose(); if (q.shadows) q.shadows.dispose(); return null; }
  function dropSky() { if (res.sky) { res.sky.nebTex.dispose(); res.sky.galTex.dispose(); res.sky = null; } }
  /** The picture is finished: what only its making needed goes. (Cosmic keeps its sky: making that again would hold up a match.) */
  function rest() { res.tracer.rest(); if (!cur.S.sky && !(next && next.S.sky)) dropSky(); }

  function solid(all) {
    const g = [];
    for (const p of all) {
      if (p.c[2]) { g.push(tubeGeometry([p.a.slice(0, 3), p.b.slice(0, 3)], p.b[3], 10)); continue; }
      const c = p.c[0], s = p.c[1];
      g.push(transformGeometry(boxGeometry(p.b[0] * 2, p.b[1] * 2, p.b[2] * 2), new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, p.a[0], p.a[1], p.a[2], 1])));
    }
    const m = mergeGeometry(g);
    return { position: m.position, index: m.index };
  }

  // -------------------------------------------------------------------------------------------
  // The state, in the view frame

  /** What of the rods never changes on this table: their places, their ends, where each man stands. */
  function statics() {
    let r = 0, m = 0;
    for (const side of SIDES) for (let i = 0; i < 4; i++, r++) {
      const R = RODS[i];
      rodV[r * 4] = rodY(side, i, lay.gap) * sgn; rodV[r * 4 + 3] = -endOf(side) * sgn;
      rodK.set([OX + R.travel + 0.022, OX + R.travel + 0.016, TABLE.W / 2 - R.travel, side === 'host' ? 0 : 1], r * 4);
      for (const x of R.men) { manV[m * 2] = x * sgn; manV[m * 2 + 1] = r; m++; }
    }
    order.length = 0; for (let i = 0; i < 8; i++) order.push({ r: i, y: rodV[i * 4], m0: 0, m1: 0, is: null, was: null, s: NaN, a: NaN });
    order.sort((a, b) => a.y - b.y); m = 0;
    order.forEach((q, i) => { rodKS.set(rodK.subarray(q.r * 4, q.r * 4 + 4), i * 4); q.m0 = m; for (let k = 0; k < MEN; k++) if (manV[k * 2 + 1] === q.r) { manS[m * 2] = manV[k * 2]; manS[m * 2 + 1] = i; m++; } q.m1 = m; });
    ballSh = null; patchAll = true;
  }
  function takeRods(state) {
    let r = 0, s = '';
    for (const side of SIDES) for (let i = 0; i < 4; i++, r++) {
      const q = (state.rods && state.rods[side] && state.rods[side][i]) || NOBODY;
      rodV[r * 4 + 1] = q.s * sgn; rodV[r * 4 + 2] = q.a; s += `${q.s.toFixed(5)},${q.a.toFixed(4)};`;
    }
    return s;
  }
  /** Roll the ball by the way it has really gone since the last frame, so that one which stands still does too. */
  function rollBall(b) {
    axis[3] = 0;
    if (!b || !b.live) { ballWas = null; return; }
    const x = b.x * sgn, y = b.y * sgn, dx = ballWas ? x - ballWas[0] : 0, dy = ballWas ? y - ballWas[1] : 0, d = Math.hypot(dx, dy), v = Math.hypot(b.vx || 0, b.vy || 0);
    ballWas = [x, y];
    if (d > 1e-6 && d < 0.35) rotate(-dy / d, dx / d, 0, d / TABLE.BALL_R);
    if (v > 0.02) { axis[0] = (-b.vy * sgn) / v; axis[1] = (b.vx * sgn) / v; axis[2] = 0; axis[3] = Math.min((v / TABLE.BALL_R) * PERSIST, 4); }
  }
  function rotate(x, y, z, a) {
    const c = Math.cos(a), s = Math.sin(a), t = 1 - c;
    for (let i = 0; i < 9; i += 3) {
      const p = spin[i], q = spin[i + 1], r = spin[i + 2], d = (x * p + y * q + z * r) * t;
      spin[i] = p * c + (y * r - z * q) * s + x * d; spin[i + 1] = q * c + (z * p - x * r) * s + y * d; spin[i + 2] = r * c + (x * q - y * p) * s + z * d;
    }
  }

  // -------------------------------------------------------------------------------------------
  // The frame

  function draw(state, now = performance.now()) {
    if (dead || failed) return false;
    return guard(() => step(state, now)) || false;
  }
  function step(state, now) {
    const dtMs = now - lastDraw; lastDraw = now;
    if (kit.lost) {
      // counted in frames, not by the clock: a page in the background gets its context back when it returns
      lostMs += clamp(dtMs, 0, 100);
      if (lostMs > LOST_FOR) failed = 'the GL context was lost and not given back';
      return false;
    }
    if (!res || !cur) return false;
    const dt = clamp((now - lastT) / 1000, 0, 1); lastT = now;
    const pic = (next || cur).pic;
    if (pic.busy) {
      // The kept picture gets a set share of each frame's GPU time, from what a strip of it was measured to
      // cost, and less if frames come late all the same.
      let worked = false;
      const of = next || cur, ck = of.look * 2 + of.view, px = of.w * of.h;
      if (!pic.cost && costs[ck]) pic.cost = costs[ck] * px;
      if (!pic.cost) { pic.cost = pic.measure(res.sky); worked = pic.cost > 0; if (worked) costs[ck] = pic.cost / px; }
      else if (pic.able()) {
        if (dtMs < 400) slow += (dtMs - slow) * 0.15;
        ease = clamp(ease * (slow > 21 ? 0.9 : 1.02), 0.2, 1.6);
        owed = Math.min(owed + ((shown ? BUDGET * ease : BUDGET_BLANK) / pic.cost), 48);
        // a browser tells of a finished piece some frames late, so a few may be out at once
        if (owed >= 1 && pic.queued() < 6) { worked = pic.work(Math.floor(owed), res.sky); owed -= Math.floor(owed); }
      }
      stats.unitMs = pic.cost; stats.samples = pic.n; stats.ease = ease;
      if (!pic.busy) { stats.bakeMs = performance.now() - started; dirty = true; rest(); }
      if (next && pic.n >= SHOW_AT) take();
      if (!next && worked && pic.n !== shownN && pic.n >= SHOW_AT) { shownN = pic.n; dirty = true; }
      if (cur.pic.n < SHOW_AT) return false; // nothing to show yet: keep what is on the glass
    }
    const b = state.ball;
    rollBall(b);
    let s = takeRods(state);
    if (b) s += `${b.x.toFixed(5)},${b.y.toFixed(5)},${b.live},${axis[3].toFixed(3)}`;
    s += keepScore(state, dt);
    for (const k in held) { const q = held[k], to = q.on ? 1 : 0; if (q.k !== to) { q.k = Math.abs(to - q.k) < 0.02 ? to : q.k + (to - q.k) * (1 - Math.exp(-dt / HELD_S)); dirty = true; } }
    if (show) { if (now - show.t > GOAL_MS) { gl.deleteTexture(show.tex); show = null; } dirty = true; }
    if (cur.look === 2) {
      fx.step(state, dt, now);
      if (fx.busy() || fxWas) dirty = true; fxWas = fx.busy();
      if (fx.trailing) s += '|' + now;
      if (now - skyAt >= SKY_MS && skyBy.at == null && skyBy.motion > 0 && !document.hidden && !fx.calm()) dirty = true; // the sky alone: about 30 frames a second
    }
    if (!dirty && s === sig) { stats.skipped++; return false; } // nothing changed: leave the last picture where it is
    pace(dtMs);
    sig = s; dirty = false; stats.frames++; frameNo++;
    frame(state, now);
    shown = true;
    return true;
  }

  /**
   * Whether play keeps up. Three seconds of frames that come late make the picture smaller, once. Not at the even
   * 33 ms of a device that saves its battery: fewer pixels would not bring more frames there.
   */
  function pace(ms) {
    if (lean || o.adapt === false || next || cur.pic.busy || ms > 150 || document.hidden) { late = lateN = 0; return; }
    late += ms; if (++lateN < 150) return;
    const mean = late / lateN; late = lateN = 0; stats.pace = mean;
    if ((mean > 19.5 && mean < 31) || mean > 36) { lean = true; size(lastSize[0], lastSize[1]); }
  }

  /** The numbers, painted when they change; Retro's beads on their way along the wire. Returns what of it still moves. */
  function keepScore(state, dt) {
    const L = res.live[cur.look], own = pov === 'host' ? 0 : 1, sc = state.score || [0, 0], a = sc[own], b = sc[1 - own], target = clamp(state.target || 5, 1, 10);
    if (cur.look === 1) {
      const fresh = score.a < 0 || score.target !== target || !score.beads; score.target = target;
      if (fresh) score.beads = [a, b].map((v) => Array.from({ length: target }, (_, i) => (i < v ? 1 : 0)));
      score.a = a; score.b = b; let go = '';
      [a, b].forEach((v, k) => score.beads[k].forEach((q, i, l) => { const to = i < v ? 1 : 0; if (q !== to) { l[i] = Math.abs(to - q) < 0.004 ? to : q + clamp((to - q) * (1 - Math.exp(-dt * 7)), -dt * 5, dt * 5); go += l[i].toFixed(3); } }));
      return go + a + b;
    }
    if (score.a !== a || score.b !== b) { score.a = a; score.b = b; score.beads = null; paintNumbers(cur.look, L.sc.getContext('2d'), L.sc.width, L.sc.height, { a, b, aRed: own === 0 }); upload(L.scTex, L.sc); dirty = true; }
    return '';
  }

  /**
   * A program with everything on it that is the same for the whole frame. q: the camera (the pads have their own).
   * What only the scene, the size and the camera decide is sent once and stays; the rods' places go every frame.
   */
  function head(p, q = lay, lamps = cur.lamps) {
    const S = cur.S, u = p.u;
    p.use();
    if (p.set !== frameNo) { p.set = frameNo; if (u.uRod) gl.uniform4fv(u.uRod, rodV); }
    if (p.cam === q && p.lamps === lamps) return u;
    p.cam = q; p.lamps = lamps;
    const pad = q !== lay || p.pad ? 1 : 0;
    if (u.uVP) gl.uniformMatrix4fv(u.uVP, false, q.vp);
    if (u.uEye) gl.uniform3fv(u.uEye, q.eye);
    if (u.uExposure) gl.uniform1f(u.uExposure, S.exposure);
    if (u.uSgn) gl.uniform1f(u.uSgn, sgn);
    if (u.uFL) gl.uniform1f(u.uFL, lay.FL);
    if (u.uPad) gl.uniform1f(u.uPad, pad);
    for (const [n, k] of [['uLP', 'p'], ['uLN', 'n'], ['uLI', 'i'], ['uLU', 'u'], ['uLV', 'v'], ['uLe', 'le']]) if (u[n]) gl.uniform3fv(u[n], lamps.flat(k));
    if (u.uLR) gl.uniform1fv(u.uLR, lamps.flat('r'));
    if (u.uAmbUp) gl.uniform3fv(u.uAmbUp, S.ambUp);
    if (u.uAmbDn) gl.uniform3fv(u.uAmbDn, S.ambDn);
    if (u.uEnvHi) { gl.uniform3fv(u.uEnvHi, S.envHi); gl.uniform3fv(u.uEnvLo, S.envLo); gl.uniform3fv(u.uTubes, S.tubes); }
    if (u.uFieldL) { gl.uniform3fv(u.uFieldL, S.field.map((v, i) => v * total(i))); gl.uniform3fv(u.uWallL, S.wall.map((v, i) => v * total(i) * 0.7)); }
    if (u.uTeam) gl.uniform3fv(u.uTeam, [...S.men.host, ...S.men.guest]);
    if (u.uRodK) gl.uniform4fv(u.uRodK, rodK);
    if (u.uMan) gl.uniform2fv(u.uMan, manV);
    if (u.uSM) gl.uniformMatrix4fv(u.uSM, false, cur.shadows.matrix);
    if (u.uSh) gl.uniform1i(u.uSh, 7);
    if (u.uNoi) gl.uniform1i(u.uNoi, 6);
    return u;
  }
  /** The light on a white card in the middle of the playfield. */
  function total(i) {
    const l = cur.lamps;
    if (!l.sum) l.sum = [0, 1, 2].map((k) => l.reduce((q, { p, n, i: I }) => { const d = Math.hypot(...p), at = -(n[0] * p[0] + n[1] * p[1] + n[2] * p[2]) / d; return q + (I[k] * Math.max(at, 0) * p[2]) / d / (d * d); }, cur.S.ambUp[k]));
    return l.sum[i];
  }
  const strip = () => { gl.bindVertexArray(res.vao); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };
  const many = (mesh, n) => { gl.bindVertexArray(mesh.vao); gl.drawElementsInstanced(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0, n); };

  /** Where the ball is drawn, or null while there is none on the table. */
  function ballAt(state) {
    const b = state.ball; if (!b || !(b.live || state.phase === 'goal')) return null;
    const x = b.x * sgn, y = b.y * sgn, deep = Math.abs(y) - lay.FL;
    return [x, y, TABLE.BALL_R - (deep > 0 ? Math.min(0.025, deep * 0.6) : 0)]; // in a goal it has dropped a step
  }

  // The outline of a man and his rod, end on: y and z from the axis. The last two pairs: the handle, whichever way it is turned.
  const EDGE = [[-0.0084, -0.0702], [0.0084, -0.0702], [-0.0084, -0.06], [0.0084, -0.06], [-0.0128, 0.0], [0.0128, 0.0], [-0.0124, 0.02], [0.0124, 0.02], [-0.0105, 0.038], [0.0105, 0.038], [-0.004, 0.048], [0.004, 0.048]];
  /**
   * The parts of the playfield where a shadow has changed since the last frame, each with the rods that throw into
   * it. In a match two to four rods of the eight move at a time; the rest of the shadows stay as they are.
   */
  function patches(ball) {
    const sh = cur.shadows, list = [], X = OX + 0.03;
    order.forEach((q, i) => {
      rodS.set(rodV.subarray(q.r * 4, q.r * 4 + 4), i * 4);
      const s = rodV[q.r * 4 + 1], a = rodV[q.r * 4 + 2], d = rodV[q.r * 4 + 3];
      if (q.s === s && q.a === a) return;
      const c = Math.cos(a), n = Math.sin(a), was = q.is, is = [9, -9];
      for (const [y, z] of EDGE) sh.reach(is, q.y + (y * c - z * n) * d, TABLE.ROD_Z + z * c + y * n);
      sh.reach(is, q.y - 0.018, TABLE.ROD_Z + 0.018); sh.reach(is, q.y + 0.018, TABLE.ROD_Z + 0.018);
      q.s = s; q.a = a; q.is = is; if (was) list.push([Math.min(is[0], was[0]), Math.max(is[1], was[1])]); else list.push(is);
    });
    let b = null;
    if (ball && ball[2] > 0) { const R = TABLE.BALL_R, z = ball[2] + R; b = [[9, -9], [9, -9]]; for (const k of [0, 1]) for (const e of [-R, R]) { sh.reach(b[k], ball[k] + e, z, k); sh.reach(b[k], ball[k] + e, 0, k); } b.at = ball.join(); }
    const moved = (b && b.at) !== (ballSh && ballSh.at), out = [];
    if (patchAll) { out.push([-X, sh.y0, X, sh.y1]); patchAll = false; }
    else {
      list.sort((p, q) => p[0] - q[0]);
      for (const [u, v] of list) { const l = out[out.length - 1]; if (l && u < l[3] + 0.02) l[3] = Math.max(l[3], v); else out.push([-X, u, X, v]); }
      if (moved) for (const p of [ballSh, b]) if (p) { // its own small patch, unless a rod's takes it in
        const l = out.find((q) => p[1][0] >= q[1] - 0.02 && p[1][1] <= q[3] + 0.02);
        if (l) { l[1] = Math.min(l[1], p[1][0]); l[3] = Math.max(l[3], p[1][1]); l[0] = Math.min(l[0], p[0][0]); l[2] = Math.max(l[2], p[0][1]); } else out.push([p[0][0], p[1][0], p[0][1], p[1][1]]);
      }
    }
    ballSh = b;
    if (out.reduce((n, p) => n + ((p[3] - p[1]) * (p[2] - p[0])) / (2 * X), 0) > (sh.y1 - sh.y0) * 0.8) out.splice(0, out.length, [-X, sh.y0, X, sh.y1]); // nearly all of it: then all of it, in one go
    return out.filter((p) => p[1] < sh.y1 && p[3] > sh.y0).map((at) => {
      let r0 = 8, r1 = 0; order.forEach((q, i) => { if (q.is[1] > at[1] - 0.01 && q.is[0] < at[3] + 0.01) { r0 = Math.min(r0, i); r1 = i + 1; } });
      return { at, all: at[1] === sh.y0 && at[3] === sh.y1 && at[0] === -X, r0, r1, m0: r0 < r1 ? order[r0].m0 : 0, m1: r0 < r1 ? order[r1 - 1].m1 : 0 };
    });
  }

  function frame(state, now) {
    const S = cur.S, L = res.live[cur.look], ball = ballAt(state), b = state.ball, R = TABLE.BALL_R, sh = cur.shadows;
    gl.disable(gl.CULL_FACE); gl.depthRange(0, 1); gl.clearDepth(1); gl.depthMask(true);

    // 1. the shadows, thrown flat from points on the lamps; the first lamp's depth; and the playfield's darkening.
    // Only where something moved.
    const parts = patches(ball), floor = [[-TABLE.W / 2, -lay.FL, 0], [TABLE.W, 0, 0], [0, lay.FL + (lay.duo && cur.view === 0 ? 0.01 : lay.FL), 0], [0, 0, 1]];
    const lay4 = (u, [O, A, B, N]) => { gl.uniform3fv(u.uO, O); gl.uniform3fv(u.uA, A); gl.uniform3fv(u.uB, B); if (u.uNf) gl.uniform3fv(u.uNf, N); strip(); };
    const shading = (P) => { const u = head(P); gl.uniform4fv(u.uBox, sh.box); gl.uniform2f(u.uTexel, 1 / sh.w, 1 / sh.h); gl.uniform3fv(u.uShAmb, S.ambUp); gl.uniform1f(u.uDeep, cur.look === 2 ? 0.6 : 0.97); kit.bindTexture(u.uT, 0, sh.tex); return u; };
    if (parts.length) {
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null);
      for (const p of [L.throwMan, L.throwRod, L.throwBall]) { p.use(); const u = p.u; gl.uniform4fv(u.uBox, sh.box); if (u.uRod) sorted(u); if (u.uBall && ball) gl.uniform4f(u.uBall, ball[0], ball[1], ball[2], R); }
      sh.fill(parts, (pt, p) => {
        if (p.r1 > p.r0) {
          let u = L.throwMan.u; L.throwMan.use(); gl.uniform3fv(u.uS, pt); gl.uniform1i(u.uFirst, p.m0); many(res.manLow, (p.m1 - p.m0) * 4);
          u = L.throwRod.u; L.throwRod.use(); gl.uniform3fv(u.uS, pt); gl.uniform1i(u.uFirst, p.r0); many(res.rodLow, (p.r1 - p.r0) * 4);
        }
        if (ball && ball[2] > 0) { L.throwBall.use(); gl.uniform3fv(L.throwBall.u.uS, pt); gl.bindVertexArray(res.vao); gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 18, 4); }
      });
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.enable(gl.SCISSOR_TEST);
      gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, null);
      gl.colorMask(false, false, false, false);
      for (const p of [L.mapMan, L.mapRod]) { p.use(); sorted(p.u); }
      if (parts[0].all) { gl.bindFramebuffer(gl.FRAMEBUFFER, res.map.fbo); gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]); }
      for (const p of parts) {
        sh.lampCut(p, SHADOW); res.map.begin();
        if (p.r1 > p.r0) { L.mapMan.use(); gl.uniform1i(L.mapMan.u.uFirst, p.m0); many(res.manLow, p.m1 - p.m0); L.mapRod.use(); gl.uniform1i(L.mapRod.u.uFirst, p.r0); many(res.rodLow, p.r1 - p.r0); }
        L.depth.use(); L.depth.cam = null; gl.uniformMatrix4fv(L.depth.u.uVP, false, sh.matrix); cur.depth.draw();
      }
      gl.colorMask(true, true, true, true); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.DEPTH_TEST);
      const u = shading(L.keep); gl.uniformMatrix4fv(u.uVP, false, sh.flat);
      sh.keep(parts, () => lay4(u, floor));
    }
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.activeTexture(gl.TEXTURE7);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindTexture(gl.TEXTURE_2D, res.map.tex);
    gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, res.noise.tex || res.noise);

    const fxg = cur.look === 2 ? res.fx || (res.fx = createFxGL(kit)) : null, sky = fxg ? res.skyLive || (res.skyLive = createSky(kit, S)) : null;
    if (sky) {
      skyAt = now;
      cur.pic.main.blit((t, lin) => sky.ready(t, lin, lay, res.sky, { now, busy: parts.length > 0, pin: skyBy.at, at: skyBy.at == null ? Date.now() / 1000 : skyBy.at, K: fx.calm() ? 0 : skyBy.motion, lift: fx.lift(now) * 0.75, rects: [] }));
      gl.enable(gl.DEPTH_TEST);
    }

    // 2. the kept picture. The clear first, though it covers all: it tells the GPU not to fetch the last frame's
    // samples, four for each pixel, back out of memory (a millisecond of a frame on an M1 Pro)
    gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (fxg) {
      cur.pic.main.blit(() => sky.put());
      fxg.fill(fx, lay, now, R);
    } else cur.pic.main.blit();
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    // its solids, as depth only: the playfield last, so that what it mirrors can be drawn under it first
    const depth = (m) => { gl.colorMask(false, false, false, false); head(L.depth); m.draw(); gl.colorMask(true, true, true, true); };
    depth(cur.depth);
    if (cur.view === 1 && S.gloss > 0.5) { // only Cosmic's glass gives them back well enough to see
      gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); rods(L, 1); gl.cullFace(gl.FRONT); men(L, 1); gl.disable(gl.CULL_FACE); // (a mirror turns the shapes inside out)
      if (ball && ball[2] > 0) drawBall(L.ball, state, ball, b, R, true);
    }
    depth(cur.field);

    // 3. on the playfield: shadows, the dark under each foot, light
    gl.depthMask(false); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-2, -4);
    gl.blendFunc(gl.ZERO, gl.SRC_COLOR);
    let u = head(L.laid); kit.bindTexture(u.uT, 0, sh.kept); gl.uniform4fv(u.uKept, sh.span); lay4(u, floor);
    u = shading(L.shade);
    const X = TABLE.W / 2, Y = lay.FL, Z = TABLE.WALL_H, y1 = lay.duo && cur.view === 0 ? 0.01 : Y;
    for (const q of [[[-X, -Y, 0], [0, Y + y1, 0], [0, 0, Z], [1, 0, 0]], [[X, -Y, 0], [0, Y + y1, 0], [0, 0, Z], [-1, 0, 0]], [[-X, -Y, 0], [2 * X, 0, 0], [0, 0, Z], [0, 1, 0]], [[-X, Y, 0], [2 * X, 0, 0], [0, 0, Z], [0, -1, 0]]]) lay4(u, q);
    const feet = (grow) => {
      const v = head(L.foot); gl.uniform1f(v.uGrow, grow); gl.bindVertexArray(res.vao);
      gl.uniform4f(v.uBall, 0, 0, 0, 0); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, MEN);
      if (ball && ball[2] > 0) { gl.uniform4f(v.uBall, ball[0], ball[1], ball[2], R); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1); }
    };
    feet(1);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (fxg) { feet(2.6); fxg.over(lay.vp, fx, now, lay); }
    if (L.board) cur.built.boards.forEach((q) => {
      u = head(L.board); gl.uniform3fv(u.uC, q.c); gl.uniform3fv(u.uRt, q.r); gl.uniform3fv(u.uUp, q.u); gl.uniform2f(u.uUV, q.near === q.own ? 0 : 0.5, 0.5);
      gl.uniform1f(u.uBoost, show && Math.floor((now - show.t) / 160) % 2 && show.to === (q.near === q.own ? pov : far) ? 0.25 : 1); // the scorer's own number blinks
      kit.bindTexture(u.uTex, 0, L.scTex); strip();
    });
    gl.disable(gl.POLYGON_OFFSET_FILL); gl.depthMask(true);

    // 4. the real things
    gl.disable(gl.BLEND); gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT); rods(L, 0); gl.cullFace(gl.BACK); men(L, 0); gl.disable(gl.CULL_FACE); gl.enable(gl.BLEND); // solid: with blending off a phone's GPU shades only what ends up in front
    if (L.bead) beads(L);
    if (ball) drawBall(L.ball, state, ball, b, R, false);
    if (fxg) { gl.depthMask(false); fxg.draw(lay.vp); gl.depthMask(true); }

    // 5. the pads
    if (lay.pads.length) pads(state, L);

    // 6. the word at a goal
    if (show) words(L, now);
    gl.disable(gl.BLEND); gl.viewport(0, 0, canvas.width, canvas.height);
    gl.bindVertexArray(null);
    gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH]); // nor keep the depth
  }
function sorted(u) { if (u.uSM) gl.uniformMatrix4fv(u.uSM, false, cur.shadows.matrix); gl.uniform4fv(u.uRod, rodS); gl.uniform4fv(u.uRodK, rodKS); if (u.uMan) gl.uniform2fv(u.uMan, manS); }

  function men(L, mir) { const S = cur.S, u = head(mir ? L.manMir : L.man); gl.uniform1f(u.uMir, mir); gl.uniform1f(u.uMirK, S.gloss); gl.uniform1f(u.uRough, S.men.rough); gl.uniform1f(u.uF0, S.men.f0); many(mir ? res.manMid : res.man, MEN); }
  function rods(L, mir) { L.rod.pad = false; const u = head(mir ? L.rodMir : L.rod); gl.uniform1f(u.uPad, 0); gl.uniform1f(u.uMir, mir); gl.uniform1f(u.uMirK, cur.S.gloss); gl.uniform1f(u.uHeld, 0); many(L.rodMesh, 8); }

  function beads(L) {
    const u = head(L.bead), n = score.target, pos = new Float32Array(MAX_BEAD * 4), k = new Float32Array(MAX_BEAD * 4);
    const w = Math.min(0.0215, ((WIRE.to - WIRE.from) * 0.60) / n); let i = 0;
    for (const e of lay.view === 0 && lay.duo ? [1] : [1, -1]) for (const c of [0, 1]) { // each end; the reader's own on the left
      const of = e > 0 ? c : 1 - c, list = score.beads[of], left = c === 0 ? -1 : 1, red = (of === 0) === (pov === 'host');
      for (let j = 0; j < n; j++, i++) {
        // unscored they are parked at the outer end; scored they come over to the middle, the first one in first
        const out = WIRE.to - (n - 1 - j + 0.5) * w, in_ = WIRE.from + (j + 0.5) * w, x = left * (out + (in_ - out) * list[j]);
        pos.set([x * e, -e * (lay.FL + WIRE.off), WIRE.z - 0.0008, e], i * 4); k.set([red ? 0 : 1, j, 0, Math.sin(j * 2.7 + c * 1.3) * 0.16 + (1 - list[j]) * 0.5], i * 4);
      }
    }
    gl.uniform4fv(u.uBead, pos); gl.uniform4fv(u.uBeadK, k); gl.uniform2f(u.uBeadR, w * 0.985, WIRE.r / 0.66); kit.bindTexture(u.uTex, 0, L.beadTex);
    gl.bindVertexArray(L.beadMesh.vao); gl.drawElementsInstanced(gl.TRIANGLES, L.beadMesh.count, gl.UNSIGNED_SHORT, 0, i);
  }

  const R3 = [1, 0, 0], U3 = [0, 1, 0], T3 = [0, 0, 1];
  function drawBall(P, state, C, b, R, mir) {
    const S = cur.S, u = head(P), c = mir ? [C[0], C[1], -C[2]] : C;
    for (let i = 0; i < 3; i++) T3[i] = lay.eye[i] - c[i];
    const l = Math.hypot(...T3); for (let i = 0; i < 3; i++) T3[i] /= l;
    const m = Math.hypot(T3[0], T3[1]);
    if (m > 1e-4) { R3[0] = -T3[1] / m; R3[1] = T3[0] / m; } else { R3[0] = 1; R3[1] = 0; }
    U3[0] = T3[1] * R3[2] - T3[2] * R3[1]; U3[1] = T3[2] * R3[0] - T3[0] * R3[2]; U3[2] = T3[0] * R3[1] - T3[1] * R3[0];
    const live = b.live ? sgn * (0.009 / R) : 0, vx = (b.vx || 0) * live, vy = (b.vy || 0) * live, mx = vx * R3[0] + vy * R3[1], my = vx * U3[0] + vy * U3[1], ml = Math.hypot(mx, my), mk = ml > 5 ? 5 / ml : 1;
    let near = 0; // how much the men and rods over it keep of the two weaker lamps
    for (let i = 0; i < 22; i++) { const r = manV[i * 2 + 1] * 4, dy = C[1] - rodV[r], dx = C[0] - manV[i * 2] - rodV[r + 1]; near = Math.max(near, Math.exp(-(dy * dy) / 9e-4) * (0.18 + 0.42 * Math.exp(-(dx * dx) / 5e-4))); }
    gl.uniform3fv(u.uC, c); gl.uniform3fv(u.uR3, R3); gl.uniform3fv(u.uU3, U3); gl.uniform3fv(u.uT3, T3);
    gl.uniform1f(u.uRad, R); gl.uniform2f(u.uMot, mx * mk, my * mk); gl.uniformMatrix3fv(u.uSpin, false, spin); gl.uniform4fv(u.uAx, axis); gl.uniform1f(u.uShade, 1 - near);
    gl.uniform3fv(u.uCol, S.ball.col); gl.uniform3fv(u.uInk, S.ball.ink); gl.uniform1f(u.uMir, mir ? 1 : 0); gl.uniform1f(u.uMirK, S.gloss);
    strip();
  }

  /** What a handle's rods are doing, as its player sees it: slide -1..1 to their right, and the angle. */
  function handleNow(state, side, handle) {
    let f = 0, a = 0; const l = HANDLES[handle], me = side === pov ? sgn : -sgn;
    for (const i of l) { const q = (state.rods && state.rods[side] && state.rods[side][i]) || NOBODY; f += (q.s * me) / RODS[i].travel; a += q.a; }
    return { f: clamp(f / l.length, -1, 1), a: a / l.length };
  }
  function pads(state, L) {
    const q = lay.padLay, S = cur.S, lamps = q.strip ? cur.padLamps : cur.lamps;
    L.rod.pad = true; L.rod.cam = null;
    if (q.strip) { gl.viewport(0, 0, cur.w, cur.stripPx.h); cur.pic.pads.blit(); gl.enable(gl.BLEND); }
    gl.clear(gl.DEPTH_BUFFER_BIT); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const p of q.pads) {
      const side = p.near ? pov : far, on = held[side + p.handle].k, { f, a } = handleNow(state, side, p.handle), d = p.dir, k = p.len / q.s / HANDLE_L;
      const run = 4 + p.stub + p.reach * (1 + f), base = padXY(q, d > 0 ? p.x + run : p.x + p.w - run, p.y + p.h / 2), z = -p.dep + HANDLE_R * k * 1.12;
      const wall = padXY(q, d > 0 ? p.x : p.x + p.w, p.y + p.h / 2), a0 = padXY(q, p.x, p.y + p.h), a1 = padXY(q, p.x + p.w, p.y), T = S.men[side];
      gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
      let u = head(L.well, q, lamps);
      gl.uniform4f(u.uRect, a0[0], a0[1], a1[0], a1[1]); gl.uniform1f(u.uZ, -p.dep); gl.uniform3f(u.uH0, wall[0], wall[1], z); gl.uniform3f(u.uH1, base[0], base[1], z); gl.uniform3f(u.uH2, base[0] + d * HANDLE_L * k * 0.93, base[1], z);
      gl.uniform2f(u.uHR, TABLE.ROD_R * k, HANDLE_R * k * 0.96); gl.uniform3fv(u.uGlow, T.map((v) => (v * 0.75 + 0.05) * on * (cur.look === 2 ? 0.42 : 0.30)));
      const px = cur.w / lay.w; // only inside the well: its floor lies deeper, so seen from here it reaches under the rim
      gl.enable(gl.SCISSOR_TEST); gl.scissor(Math.round(p.x * px), Math.round((lay.h - p.y - p.h) * px), Math.round(p.w * px), Math.round(p.h * px));
      strip(); gl.disable(gl.SCISSOR_TEST);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
      u = head(L.rod, q, lamps); gl.uniform1f(u.uMir, 0); gl.uniform1f(u.uHeld, on);
      gl.uniform4f(u.uHC, base[0], base[1], z, k); gl.uniform4f(u.uHK, a, d, Math.abs(base[0] - wall[0]) / k, side === 'host' ? 0 : 1);
      L.padMesh.draw();
    }
    L.rod.pad = false; L.rod.cam = null;
    gl.viewport(0, 0, canvas.width, canvas.height);
  }

  function announce(ev, now) {
    if (o.words === false || !cur || !cur.pic || kit.lost) return;
    const c = canvas2d(1024, 384); paintGoal(cur.look, c.getContext('2d'), 1024, 384, { red: ev.to === 'host', own: !!ev.own });
    if (show) gl.deleteTexture(show.tex);
    const tex = blankTex(1024, 384); upload(tex, c); c.width = 0; show = { t: now, tex, to: ev.to, look: cur.look };
  }
  function words(L, now) {
    const t = (now - show.t) / GOAL_MS, k = clamp(t / 0.07, 0, 1) * clamp((1 - t) / 0.16, 0, 1), grow = 1 + 0.16 * Math.exp(-t * 26) * Math.cos(t * 60);
    const u = head(L.show); gl.disable(gl.DEPTH_TEST); gl.uniform1f(u.uAdd, cur.look === 2 ? 1 : 0); gl.uniform1f(u.uK, k); kit.bindTexture(u.uTex, 0, show.tex);
    const across = cur.view === 0 ? 2 * OX * lay.s : Math.min(lay.w, lay.pxPerM * 0.8), w = Math.min(across * 0.72, 520) * grow, h = w * 0.375;
    const at = (y, dir) => { gl.uniform4f(u.uAt, 0, 1 - (2 * y) / lay.h, w / lay.w, h / lay.h); gl.uniform1f(u.uDir, dir); strip(); };
    if (cur.view === 1) at(toPx(lay, 0, 0.05, 0.1)[1], 1);
    else if (lay.padsMode === 'both') { at(lay.netY + (lay.FL / 2) * lay.s, 1); at(lay.netY - (lay.FL / 2) * lay.s, -1); } else at(lay.duo ? lay.netY + lay.FL * 0.5 * lay.s : lay.netY, 1);
    gl.enable(gl.DEPTH_TEST);
  }

  // -------------------------------------------------------------------------------------------

  const local = (px, py) => [(px - fit.x) / fit.k, (py - fit.y) / fit.k];
  const outer = (p) => ({ x: fit.x + p[0] * fit.k, y: fit.y + p[1] * fit.k });
  const api = {
    canvas,
    resize(w, h) { if (!dead) guard(() => size(w, h)); },
    draw,
    toWorld(px, py) { if (!lay || !Number.isFinite(px) || !Number.isFinite(py)) return null; const p = toPlane(lay, ...local(px, py)); return p && { x: p[0] * sgn, y: p[1] * sgn }; },
    toScreen(x, y, z = 0) { return lay ? outer(toPx(lay, x * sgn, y * sgn, z)) : { x: W / 2, y: H / 2 }; },
    handleAt(px, py) { if (!lay || !Number.isFinite(px) || !Number.isFinite(py)) return null; const q = handleOf(lay, ...local(px, py)); return { side: q.near ? pov : far, handle: q.handle }; },
    setHeld(side, handle, on) { const q = held[side + handle]; if (q && q.on !== !!on) { q.on = !!on; dirty = true; } },
    rodScale(side, i) { if (!lay) return 1; const y = rodY(side, i, lay.gap) * sgn, z = TABLE.ROD_Z; return lay.view === 0 ? (lay.s * EYE) / (EYE - z) * fit.k : ((toPx(lay, 0.1, y, z)[0] - toPx(lay, -0.1, y, z)[0]) / 0.2) * fit.k; },
    /** How far a pad's handle slides each way, CSS px: a finger that goes this far with the rods stays on it. */
    padReach(side = pov) { const p = lay && lay.pads.find((q) => q.near === (side === pov)); return p ? p.reach * fit.k : 0; },
    padRects() { return (lay ? lay.pads : []).map((p) => ({ side: p.near ? pov : far, handle: p.handle, ...outer([p.x, p.y]), w: p.w * fit.k, h: p.h * fit.k, plate: { ...outer([p.plate.x, p.plate.y]), w: p.plate.w * fit.k, h: p.plate.h * fit.k } })); },
    scoreRects() {
      if (!lay) return [];
      const list = cur.look === 1 ? (lay.view === 0 && lay.duo ? [1] : [1, -1]).map((e) => ({ near: e > 0, c: [0, -e * (lay.FL + WIRE.off), WIRE.z], r: [WIRE.to, 0, 0], u: [0, 0.016, 0] })) : cur.built.boards;
      return list.map((b) => { const q = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([i, j]) => outer(toPx(lay, ...[0, 1, 2].map((k) => b.c[k] + b.r[k] * i + b.u[k] * j)))), xs = q.map((p) => p.x), ys = q.map((p) => p.y), x = Math.min(...xs), y = Math.min(...ys); return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, near: b.near }; });
    },
    event(ev, now = performance.now()) {
      if (!ev || dead || failed) return;
      if (cur && cur.look === 2) fx.event(ev, now, lay.gap);
      if (ev.k === 'goal') guard(() => announce(ev, now));
      dirty = true;
    },
    setView(i) { i = i ? 1 : 0; if (i !== viewI) { viewI = i; guard(rebuild); } },
    setLook(i) { i = clamp(i | 0, 0, 2); if (i !== look) { look = i; guard(rebuild); } },
    setGap(px, m) { if (px !== gapPx || m !== gap) { gapPx = px || 0; gap = m; if (role !== 'solo') guard(rebuild); } },
    invalidate() { dirty = true; },
    /** Cosmic's sky, for the dev page: { motion, at } (at: its clock held at so many seconds, null: running). */
    setSky(q) { Object.assign(skyBy, q); dirty = true; },
    get ready() { return shown && !dead && !kit.lost; },
    get failed() { return failed; },
    get settled() { return !!(cur && !next && !cur.pic.busy && shown); },
    get layout() { return lay; }, // the layout on show
    stats,
    destroy() {
      if (dead) return;
      dead = true;
      if (!kit) { canvas.remove(); return; }
      if (res && !kit.lost) { if (next) scrap(next); if (cur) scrap(cur); res.tracer.dispose(); }
      kit.dispose();
      const x = gl.getExtension('WEBGL_lose_context'); // iPad Safari allows few contexts: give this one back now
      if (x && !gl.isContextLost()) x.loseContext();
      canvas.remove();
      res = null;
    },
  };
  return api;
}
