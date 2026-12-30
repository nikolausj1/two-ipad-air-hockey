// Ping Pong: the view. Hand-written WebGL2 on gl/kit.js. See docs/rec-room/CONTRACT-tabletennis.md section 5.
//
//   const view = createView(stage, { role, pov, view, look, gapPx, floor });
//   floor           'both' (the default) or 'near': Above on one device against the computer, the table slides up
//                   so that the floor is behind the near end line, and one board there has both scores
//   view.resize([w, h]);  view.draw(state, now);  view.toWorld(px, py) -> { x, y } | null;
//   view.event(ev);  view.setView(i);  view.setLook(i);  view.setGap(px);  view.destroy();
//   view.ready      there is a picture on screen: false before the first one and while the GL context is lost, true
//                   through a resize, a rotation and a change of scene or view (the old picture stays up, fitted
//                   into the new size, until the new one is good enough; toWorld, toScreen, boardRects and layout
//                   change over with it)
//   view.failed     null, or a short string once the renderer cannot run here. draw() then does nothing
//   view.settled    true once the kept picture is finished (it goes on getting finer for a few seconds)
//   view.stats      { frames, skipped, bakeMs }
//   view.toScreen(x, y, z) -> { x, y }     CSS px of a world point, for text set over the picture
//   view.boardRects() -> [{ x, y, w, h, near }]   where the score boards are, CSS px, to keep clear of
//
// How a frame is made. The room and the table never move and neither does the camera, so they are ray traced
// once (view-trace.js) and kept; a frame puts that picture down and draws the moving things over it, lit by
// the same lamps (view-live.js). The kept picture is worked out a little at a time inside draw(), so a rally
// can go on over it; until it is good enough to show the canvas keeps what it had. A frame in which nothing
// changed draws nothing at all, except that Cosmic's sky (view-sky.js) goes on moving, at about 30 frames a second
// when it is alone, and not at all while the page is hidden or less motion is asked for. The three scenes are scene-*.js, the cameras view-layout.js.

import { COURT } from './court.js';
import { createKit, boxGeometry, tubeGeometry, transformGeometry, mergeGeometry, canvas2d } from '../../gl/kit.js';
import { makeCosmicTextures } from '../hoops/cosmic.js';
import { layoutOf, toPlane, toPx } from './view-layout.js';
import { createTracer } from './view-trace.js';
import { createPrograms, buildPaddle, buildNet, paintPrint } from './view-live.js';
import { createFx, createFxGL } from './view-fx.js';
import { createSky } from './view-sky.js';
import { paintScore } from './view-score.js';
import { arcade } from './scene-arcade.js';
import { retro } from './scene-retro.js';
import { cosmic, COSMIC_MOTION } from './scene-cosmic.js';

const SCENES = [arcade, retro, cosmic];
const SPP = 40; // rays a pixel in the finished picture
const BUDGET = 6; // ms of GPU time a frame it may take while the game goes on over it
const BUDGET_BLANK = 14; // and while there is nothing to show
const SHOW_AT = 10; // and in the first one shown
const MAX_PX = 3.2e6; // device pixels at most
const TEAM = [
  { host: [0.56, 0.014, 0.012], guest: [0.010, 0.085, 0.50] },
  { host: [0.42, 0.035, 0.018], guest: [0.022, 0.085, 0.24] },
  { host: [0.75, 0.018, 0.075], guest: [0.012, 0.16, 0.85] },
];
// How long the eye holds on to the ball's markings, seconds: the spread of a bell curve about 5 frames long in
// all. From some 18 turns a second it reaches right round the ball, and the band stands still.
const PERSIST = 0.021;
const LOST_FOR = 8000; // ms of frames without a GL context before it counts as gone for good
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const SIDES = ['host', 'guest'];

export function createView(stage, o = {}) {
  const role = o.role || 'solo';
  const pov = role === 'solo' ? o.pov || 'host' : role;
  const sgn = pov === 'guest' ? 1 : -1; // world to view frame, in x and y (view-layout.js)
  let viewI = o.view ? 1 : 0, look = clamp(o.look | 0, 0, 2), gapPx = o.gapPx || 0;

  const canvas = document.createElement('canvas');
  canvas.className = 'tabletennis-gl';
  canvas.setAttribute('aria-label', 'The table');
  canvas.style.cssText = 'position:absolute;left:0;top:0;z-index:0;display:block;pointer-events:none;-webkit-user-select:none;user-select:none;';
  const onCanvas = stage && stage.tagName === 'CANVAS'; // the shell's own canvas: stand right over it
  if (onCanvas) { canvas.style.position = 'fixed'; stage.after(canvas); } else (stage || document.body).appendChild(canvas);

  let kit, gl, res = null, cur = null, next = null, lay = null, built = null, lamps = null;
  let W = 0, H = 0, dpr = 1, dead = false, failed = null, lostMs = 0;
  const fit = { k: 1, x: 0, y: 0 }; // how the picture on show sits in the stage: all of it, or fitted into the middle while it is from another size
  const costs = {}; // by scene and view: ms a unit of work took for each pixel
  let owed = 0, ease = 1, slow = 16, lastDraw = 0, lastT = 0, started = 0, bakeMs = 0;
  let dirty = true, shown = false, shownN = 0, sig = '';
  const stats = { frames: 0, skipped: 0, bakeMs: 0 };

  // cosmetic state
  const pose = { host: { x: 0, f: 0, s: 0 }, guest: { x: 0, f: 0, s: 0 } };
  const spin = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const faceUp = () => { const a = (cur ? cur.view : viewI) ? 1.05 : 0.25, c = Math.cos(a), s = Math.sin(a); spin.set([1, 0, 0, 0, c, s, 0, -s, c]); };
  faceUp();
  const axis = new Float32Array([0, 0, 1, 0]); // the ball's spin: its axis in the view frame, and how wide its markings smear
  const NOSPIN = [0, 0, 0];
  let clock = NaN, wasLive = false; // the match's own clock when the ball was last turned
  const fx = createFx({ sgn }); // Cosmic only
  const marks = []; // { x, y, t, T, r, col }
  const shake = { t: -1e9, x: 0, a: 0 };
  let fxWas = false;
  const skyBy = { motion: COSMIC_MOTION, at: null }; // at: seconds, its clock held there (dev page)
  const score = { a: -1, b: -1, srv: '', ta: -1e9, tb: -1e9, moving: false };

  guard(() => {
    kit = createKit(canvas, { antialias: true, onLost() { res = null; cur = next = built = null; shown = false; lostMs = 0; }, onRestored() { if (!dead) guard(() => { init(); rebuild(); }); } });
    gl = kit.gl;
    init();
    size();
  });

  /** Run it; what it throws is the end of this renderer, unless the context went away under it. */
  function guard(f) {
    if (failed) return undefined;
    try { return f(); } catch (e) {
      if (!kit || !kit.lost) { failed = String((e && e.message) || e).replace(/\s+/g, ' ').trim().slice(0, 160) || 'error'; console.error('Ping Pong view:', e); }
      return undefined;
    }
  }

  function init() {
    gl.getExtension('EXT_texture_filter_anisotropic'); // a restored context has to be asked again
    res = { tracer: createTracer(kit), live: {}, pad: kit.mesh(buildPaddle()), net: kit.mesh(buildNet()), vao: gl.createVertexArray(), sky: null,
      print: kit.texture(paintPrint(), { mipmap: true }), boards: [] };
    const c = canvas2d(768, 384);
    res.sc = c; res.sctx = c.getContext('2d');
    res.scTex = [0, 1].map(() => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 9, gl.SRGB8_ALPHA8, 768, 384);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); return t; });
    score.a = -1;
  }

  function size(w, h) {
    const r = !w && stage && !onCanvas ? { width: stage.clientWidth, height: stage.clientHeight } : { width: w || window.innerWidth, height: h || window.innerHeight };
    const nw = Math.max(1, Math.round(r.width || window.innerWidth)), nh = Math.max(1, Math.round(r.height || window.innerHeight));
    const d = Math.min(window.devicePixelRatio || 1, 3, Math.sqrt(MAX_PX / (nw * nh)));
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
    const S = SCENES[look], sceneLay = layoutOf({ w: W, h: H, role, view: viewI, gapPx, sgn, floor: o.floor });
    const lamps = S.lamps(sceneLay), built = S.build(sceneLay);
    const w = Math.round(W * dpr), h = Math.round(H * dpr), key = [look, viewI, W, H, w, h, gapPx].join();
    // free first, then make: only the old picture's 8 bits stay, to stand in for the new one
    if (next) next = scrap(next);
    if (cur && cur.key === key && cur.pic.finished) { rest(); return; } // back to what is on show
    if (cur && !shown) cur = scrap(cur);
    if (cur) cur.pic.freeze();
    res.tracer.rest();
    if (!S.sky) { if (!(cur && cur.S.sky)) dropSky(); } else if (!res.sky) res.sky = makeCosmicTextures(kit);
    next = { key, look, view: viewI, S, lay: sceneLay, lamps, built, w, h, depth: kit.mesh(solid(built.prims.all)), pic: null };
    next.pic = res.tracer.start(S, sceneLay, built.prims, lamps, w, h, SPP);
    started = performance.now();
    owed = 0;
    if (!cur) take();
  }
  /** `next` becomes what is drawn. Without an old picture it does so at once, and draw() waits for it. */
  function take() {
    if (cur) scrap(cur);
    cur = next; next = null;
    lay = cur.lay; built = cur.built; lamps = cur.lamps;
    if (canvas.width !== cur.w || canvas.height !== cur.h) { canvas.width = cur.w; canvas.height = cur.h; } // empties it: draw() fills it in the same go
    place();
    if (!res.live[cur.look]) res.live[cur.look] = createPrograms(kit, cur.look, lamps.length);
    score.a = -1; shownN = 0; dirty = true;
  }
  function scrap(q) { if (q.pic) q.pic.dispose(); q.depth.dispose(); return null; }
  function dropSky() { if (res.sky) { res.sky.nebTex.dispose(); res.sky.galTex.dispose(); res.sky = null; if (res.skyLive) res.skyLive.dispose(); } }
  /** The picture is finished: what only its making needed goes. (Cosmic keeps its sky: making that again would hold up a rally.) */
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
  // Poses

  const ROT = { host: new Float32Array(9), guest: new Float32Array(9) };
  /** Ease a paddle towards how the stroke holds it. Returns true while it is still turning. */
  function posePaddle(side, p, dt) {
    const e = side === pov ? -1 : 1, q = pose[side];
    // in the player's own frame: right, forward
    const px = p.x * sgn * -e, vx = (p.vx || 0) * sgn * -e, vf = (p.vy || 0) * sgn * -e;
    const tx = clamp(px * 0.95 + 0.0, -1.0, 1.0) - 0.25, tf = clamp(vf * 0.10, -0.30, 0.42), ts = clamp(vx * 0.09, -0.4, 0.4);
    const k = dt > 0.5 ? 1 : 1 - Math.exp(-dt * 16);
    q.x += (tx - q.x) * k; q.f += (tf - q.f) * k; q.s += (ts - q.s) * k;
    const moving = Math.abs(tx - q.x) + Math.abs(tf - q.f) + Math.abs(ts - q.s) > 0.004;
    // lean: the tip forward from upright; roll: the tip to the right; turn: the face to the right
    const lean = (cur.view === 0 ? 1.02 : 0.30) + q.f * (cur.view === 0 ? 0.7 : 1.0), roll = q.x + q.s * 0.5, turn = q.s + px * -0.12;
    const cl = Math.cos(lean), sl = Math.sin(lean), cr = Math.cos(roll), sr = Math.sin(roll), ct = Math.cos(turn), st = Math.sin(turn);
    // face normal (the hitting side) and the blade's up, before the roll
    let n = [0, cl, -sl], v = [0, sl, cl], u = [1, 0, 0];
    const v2 = v.map((a, i) => a * cr + u[i] * sr), u2 = u.map((a, i) => a * cr - v[i] * sr);
    // x right, y tip, z = x cross y = the back; keep a right-handed frame
    const z = [-n[0], -n[1], -n[2]];
    const R = ROT[side];
    [u2, v2, z].forEach((a, i) => { const X = a[0] * ct + a[1] * st, Y = -a[0] * st + a[1] * ct; R[i * 3] = X * -e; R[i * 3 + 1] = Y * -e; R[i * 3 + 2] = a[2]; });
    return moving;
  }

  /**
   * Turn the ball by its spin, by the match's clock (state.t, and what of it has not been stepped yet), so that
   * a match that stands still has a ball that does too. The smear stays on: a photograph of a spinning ball.
   */
  function spinBall(state, wall) {
    const b = state.ball, t = Number.isFinite(state.t) ? state.t + (state.acc || 0) : NaN;
    const dt = Number.isFinite(t) ? t - clock : wall; clock = t;
    axis[3] = 0;
    if (!b || !b.live) { if (wasLive) faceUp(); wasLive = false; if (cur.look === 2) fx.step(state, NOSPIN, wall, lastT); return; } // held: crisp, the stamp towards the player
    wasLive = true;
    if (dt > 0 && dt < 0.2) turnBall(b, dt);
    const x = (b.wx || 0) * sgn, y = (b.wy || 0) * sgn, z = b.wz || 0, w = Math.hypot(x, y, z);
    if (w > 0.05) { axis[0] = x / w; axis[1] = y / w; axis[2] = z / w; axis[3] = Math.min(w * PERSIST, 4); }
    if (w > 15) square();
    if (cur.look === 2) fx.step(state, [x, y, z], Number.isFinite(dt) ? dt : 0, lastT);
  }
  /**
   * The prints lie round one great circle of the ball. A real ball meets each stroke with them any way up, and
   * most ways up they smear to nothing. This one comes off every contact (nothing else changes the axis) with
   * its circle square to its spin, so that the band is always there, holds still and always shows the axis.
   */
  function square() {
    let c = spin[0] * axis[0] + spin[1] * axis[1] + spin[2] * axis[2];
    const g = cur.look !== 2 && c < 0 ? -1 : 1; c = clamp(c * g, -1, 1); // in Cosmic always the same end: the cap's colour says which way round it turns
    const x = (spin[1] * axis[2] - spin[2] * axis[1]) * g, y = (spin[2] * axis[0] - spin[0] * axis[2]) * g, z = (spin[0] * axis[1] - spin[1] * axis[0]) * g, l = Math.hypot(x, y, z);
    if (l > 1e-5) rotate(x / l, y / l, z / l, Math.atan2(l, c));
    else if (c < 0) rotate(spin[3], spin[4], spin[5], Math.PI);
  }
  function turnBall(b, dt) {
    const wx = (b.wx || 0) * sgn, wy = (b.wy || 0) * sgn, wz = b.wz || 0, w = Math.hypot(wx, wy, wz);
    if (w < 0.05 || dt <= 0) return;
    rotate(wx / w, wy / w, wz / w, w * dt);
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

  function head(p) {
    const S = cur.S, u = p.u;
    p.use();
    if (p.set === frameNo) return u;
    p.set = frameNo;
    gl.uniformMatrix4fv(u.uVP, false, lay.vp);
    if (u.uEye) gl.uniform3fv(u.uEye, lay.eye);
    if (u.uWarp) gl.uniform2f(u.uWarp, 1 / (lay.ky || 1), lay.eyeY || 0);
    if (u.uExposure) gl.uniform1f(u.uExposure, S.exposure);
    if (u.uAbove) gl.uniform1f(u.uAbove, cur.view === 0 ? 1 : 0);
    if (u.uLP) { gl.uniform3fv(u.uLP, lamps.flat('p')); gl.uniform3fv(u.uLN, lamps.flat('n')); gl.uniform3fv(u.uLI, lamps.flat('i')); }
    if (u.uLR) gl.uniform1fv(u.uLR, lamps.flat('r'));
    if (u.uLU) { gl.uniform3fv(u.uLU, lamps.flat('u')); gl.uniform3fv(u.uLV, lamps.flat('v')); }
    if (u.uAmbUp) { gl.uniform3fv(u.uAmbUp, S.ambUp); gl.uniform3fv(u.uAmbDn, S.ambDn); gl.uniform3fv(u.uAmbFl, S.ambFloor); }
    if (u.uEnvHi) { gl.uniform3fv(u.uEnvHi, S.envHi); gl.uniform3fv(u.uEnvLo, S.envLo); }
    return u;
  }
  let frameNo = 0;
  const strip = () => { gl.bindVertexArray(res.vao); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };

  /** The ball is drawn a little larger where a true one would be a speck (Above, on a phone). */
  const ballR = () => (cur.view === 0 ? clamp(7.2 / lay.s, COURT.BALL_R, COURT.BALL_R * 1.5) : clamp(4.6 / lay.pxPerM, COURT.BALL_R, COURT.BALL_R * 1.3));

  function shadowOf(P, kind, C, R, rot, plane) {
    const S = cur.S, u = head(P), z = plane, r = kind ? 0.18 : R;
    if (C[2] < z + 0.004) return;
    gl.uniform1i(u.uKind, kind); gl.uniform3fv(u.uC, C); gl.uniform1f(u.uRad, R); gl.uniform1f(u.uZ, z);
    gl.uniform3fv(u.uAmb, S.ambUp);
    if (rot) gl.uniformMatrix3fv(u.uRot, false, rot);
    lamps.forEach((l, i) => {
      const dz = l.p[2] - C[2]; if (dz < 0.15) return;
      const k = (C[2] - z) / dz, x = C[0] + (C[0] - l.p[0]) * k, y = C[1] + (C[1] - l.p[1]) * k;
      if (z > -0.1 && (Math.abs(x) > 1.5 || Math.abs(y) > 2.2)) return;
      const pen = l.r * k * 1.3, tan = Math.hypot(C[0] - l.p[0], C[1] - l.p[1]) / dz, e = (r * (1 + k) + pen) * Math.sqrt(1 + tan * tan) + 0.01;
      gl.uniform4f(u.uRect, x - e, y - e, x + e, y + e); gl.uniform1i(u.uLamp, i);
      strip();
    });
    if (!kind && C[2] - z < 0.16) { const e = R * 6; gl.uniform4f(u.uRect, C[0] - e, C[1] - e, C[0] + e, C[1] + e); gl.uniform1i(u.uLamp, -1); strip(); }
  }

  function drawPaddle(P, side, C, mir) {
    const u = head(P);
    gl.uniform3fv(u.uC, C); gl.uniformMatrix3fv(u.uRot, false, ROT[side]); gl.uniform3fv(u.uTeam, TEAM[cur.look][side]);
    gl.uniform1f(u.uMir, mir ? 1 : 0); gl.uniform1f(u.uMirK, cur.S.tableGloss);
    res.pad.draw();
  }

  const R3 = [1, 0, 0], U3 = [0, 1, 0], T3 = [0, 0, 1];
  function drawBall(P, C, V, R, mir) {
    const S = cur.S, u = head(P), c = mir ? [C[0], C[1], -C[2]] : C;
    if (cur.view === 0) { R3[0] = 1; R3[1] = R3[2] = 0; U3[0] = U3[2] = 0; U3[1] = 1; T3[0] = T3[1] = 0; T3[2] = 1; }
    else {
      for (let i = 0; i < 3; i++) T3[i] = lay.eye[i] - c[i];
      const l = Math.hypot(...T3); for (let i = 0; i < 3; i++) T3[i] /= l;
      const m = Math.hypot(T3[0], T3[1]) || 1; R3[0] = -T3[1] / m; R3[1] = T3[0] / m; R3[2] = 0;
      U3[0] = T3[1] * R3[2] - T3[2] * R3[1]; U3[1] = T3[2] * R3[0] - T3[0] * R3[2]; U3[2] = T3[0] * R3[1] - T3[1] * R3[0];
    }
    const vz = mir ? -V[2] : V[2], sh = 0.011 / R;
    const mx = (V[0] * R3[0] + V[1] * R3[1] + vz * R3[2]) * sh, my = (V[0] * U3[0] + V[1] * U3[1] + vz * U3[2]) * sh, ml = Math.hypot(mx, my), mk = ml > 5 ? 5 / ml : 1;
    gl.uniform3fv(u.uC, c); gl.uniform3fv(u.uR3, R3); gl.uniform3fv(u.uU3, U3); gl.uniform3fv(u.uT3, T3);
    gl.uniform1f(u.uRad, R); gl.uniform2f(u.uMot, mx * mk, my * mk); gl.uniformMatrix3fv(u.uSpin, false, spin); gl.uniform4fv(u.uAx, axis);
    gl.uniform3fv(u.uCol, S.ball.col); gl.uniform3fv(u.uInk, S.ball.ink); gl.uniform3fv(u.uGlow, S.ball.glow);
    gl.uniform1f(u.uMir, mir ? 1 : 0); gl.uniform1f(u.uMirK, S.tableGloss);
    kit.bindTexture(u.uPrint, 0, res.print);
    strip();
  }

  function paintBoards(state, now) {
    const own = pov === 'host' ? 0 : 1, a = state.score[own], b = state.score[1 - own];
    if (score.a === a && score.b === b && score.srv === state.server && !score.moving) return;
    if (score.a >= 0) { if (a !== score.a) score.ta = now; if (b !== score.b) score.tb = now; }
    score.a = a; score.b = b; score.srv = state.server;
    const T = cur.look === 1 ? 260 : 0;
    const ka = T ? clamp((now - score.ta) / T, 0, 1) : 1, kb = T ? clamp((now - score.tb) / T, 0, 1) : 1;
    score.moving = ka < 1 || kb < 1;
    const c = res.sc;
    built.boards.forEach((bd, i) => {
      const near = bd.near, me = near ? own : 1 - own;
      paintScore(cur.look, res.sctx, c.width, c.height, { a: near ? a : b, b: near ? b : a, aRed: me === 0, serveA: state.server === SIDES[me], ka: near ? ka : kb, kb: near ? kb : ka });
      gl.bindTexture(gl.TEXTURE_2D, res.scTex[i]);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, c);
      gl.generateMipmap(gl.TEXTURE_2D);
    });
    dirty = true;
  }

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
    if (!res || !built) return false;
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
      if (!pic.busy) { bakeMs = performance.now() - started; stats.bakeMs = bakeMs; dirty = true; rest(); }
      if (next && pic.n >= SHOW_AT) take();
      if (!next && worked && pic.n !== shownN && pic.n >= SHOW_AT) { shownN = pic.n; dirty = true; }
      if (cur.pic.n < SHOW_AT) return false; // nothing to show yet: keep what is on the glass
    } else if (cur.look === 2 && res.skyLive && !document.hidden) { res.skyLive.pace(dtMs); stats.skyMs = res.skyLive.every; } // late frames make its sky rarer
    paintBoards(state, now);
    let moving = false;
    for (const s of SIDES) if (state.paddles && state.paddles[s]) moving = posePaddle(s, state.paddles[s], dt) || moving;
    const b = state.ball;
    spinBall(state, dt);
    while (marks.length && now - marks[0].t > marks[0].T) { marks.shift(); dirty = true; }
    const shaking = now - shake.t < 1100;
    // nothing changed: leave the last picture where it is
    let s = '';
    if (b) s += `${b.x.toFixed(4)},${b.y.toFixed(4)},${b.z.toFixed(4)},${axis.join()},${axis[3] ? clock : 0}`;
    for (const k of SIDES) { const p = state.paddles && state.paddles[k]; if (p) s += `|${p.x.toFixed(4)},${p.y.toFixed(4)},${(p.z || 0).toFixed(4)}`; }
    if (cur.look === 2) { if (fx.busy()) dirty = true; else if (fxWas) dirty = true; fxWas = fx.busy(); if (fx.trailing) { s += `|${b && b.live ? clock : now}`; } }
    if (cur.look === 2 && skyBy.at == null && skyBy.motion > 0 && !document.hidden && !fx.calm() && (!res.skyLive || res.skyLive.due(now, Date.now() / 1000, skyBy.motion))) dirty = true; // the sky alone: about 15 times a second, two frames each
    if (!dirty && !moving && !marks.length && !shaking && !stats.wasShaking && s === sig) { stats.skipped++; return false; }
    stats.wasShaking = shaking;
    sig = s; dirty = false; stats.frames++; frameNo++;
    frame(state, now, shaking);
    shown = true;
    return true;
  }

  /** The score's places on the picture itself, CSS px. */
  function skyRects() {
    if (built.rects) return built.rects;
    return (built.rects = built.boards.map((b) => {
      const q = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([i, j]) => toPx(lay, ...[0, 1, 2].map((k) => b.c[k] + b.r[k] * i + b.u[k] * j)));
      const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]), x = Math.min(...xs), y = Math.min(...ys);
      return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
    }));
  }

  function frame(state, now, shaking) {
    const S = cur.S, L = res.live[cur.look], b = state.ball, pads = state.paddles || {};
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.depthRange(0, 1); gl.clearDepth(1); gl.depthMask(true);
    const fxg = cur.look === 2 ? res.fx || (res.fx = createFxGL(kit)) : null;
    if (fxg) {
      const sky = res.skyLive || (res.skyLive = createSky(kit, S));
      cur.pic.blit((t, lin) => sky.blit(t, lin, lay, res.sky, { at: skyBy.at == null ? Date.now() / 1000 : skyBy.at, K: fx.calm() ? 0 : skyBy.motion, lift: fx.lift(now) * 0.75, rects: skyRects(), now, force: skyBy.at != null }));
    } else cur.pic.blit();
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const R = ballR();
    if (fxg) fxg.fill(fx, lay, now, R);
    const ball = b ? [b.x * sgn, b.y * sgn, Math.max(b.z, -COURT.H + R)] : null;
    if (ball && ball[2] > 0 && ball[2] < R && Math.abs(ball[0]) < COURT.W / 2 && Math.abs(ball[1]) < COURT.L / 2) ball[2] = R;
    const vel = b && b.live ? [b.vx * sgn, b.vy * sgn, b.vz] : [0, 0, 0];
    const P = {};
    for (const k of SIDES) if (pads[k]) P[k] = [pads[k].x * sgn, pads[k].y * sgn, pads[k].z == null ? 0.15 : pads[k].z];

    // reflections in the table's top, farther than everything so that nothing real is behind them
    if (cur.view === 1) {
      gl.depthRange(0.95, 1);
      for (const k of SIDES) if (P[k]) { gl.colorMask(false, false, false, false); drawPaddle(L.pad, k, P[k], true); gl.colorMask(true, true, true, true); drawPaddle(L.pad, k, P[k], true); } // depth first: it is see-through
      if (ball && ball[2] > 0) drawBall(L.ball, ball, vel, R, true);
      gl.depthRange(0, 0.95);
    } else gl.depthRange(0, 0.95);

    // the kept picture's solids, as depth only
    gl.colorMask(false, false, false, false);
    head(L.depth); cur.depth.draw();
    gl.colorMask(true, true, true, true);

    // shadows
    gl.depthMask(false);
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-2, -4);
    gl.blendFunc(gl.ZERO, gl.SRC_COLOR);
    for (const z of [-COURT.H, 0]) {
      for (const k of SIDES) if (P[k]) shadowOf(L.sh, 1, P[k], 0.08, ROT[k], z);
      if (ball) shadowOf(L.sh, 0, ball, R, null, z);
    }
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const m of marks) {
      const u = head(L.mark); gl.uniform4f(u.uM, m.x, m.y, m.r, clamp((now - m.t) / m.T, 0, 1)); gl.uniform3fv(u.uCol, m.col || S.mark); strip();
    }
    if (cur.look === 2 && ball && ball[2] > 0 && Math.abs(ball[0]) < COURT.W / 2 && Math.abs(ball[1]) < COURT.L / 2) {
      const u = head(L.mark), h = ball[2]; // a glowing ball lights the glass under it: tight and bright when low, wide and faint when high
      // from above its height shows nowhere else, so there the light is a ring as well: 3 cm round the ball's foot at the glass, 17 at 45 cm
      if (cur.view === 0) gl.uniform4f(u.uM, ball[0], ball[1], 2 * (0.030 + h * 0.31), -1 / (1 + (h / 0.16) ** 1.5));
      else gl.uniform4f(u.uM, ball[0], ball[1], 0.05 + h * 0.9, -0.62 / (1 + (h / 0.11) ** 1.6));
      gl.uniform3fv(u.uCol, [0.30, 0.55, 1.0]); strip();
    }
    if (fxg) { const r = fx.rim(now); if (r && r.k > 0.002) fxg.rim(lay.vp, r); }
    // the score
    built.boards.forEach((bd, i) => {
      const u = head(L.board);
      gl.uniform3fv(u.uC, bd.c); gl.uniform3fv(u.uRt, bd.r); gl.uniform3fv(u.uUp, bd.u);
      if (u.uNb) gl.uniform3fv(u.uNb, cur.view === 0 ? [0, 0, 1] : [0, -1, 0]);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, res.scTex[i]); gl.uniform1i(u.uTex, 0);
      strip();
    });
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.depthMask(true);

    const far = pov === 'host' ? 'guest' : 'host';
    const net = () => {
      const u = head(L.net), a = (now - shake.t) / 1000, k = shaking ? shake.a * Math.exp(-a * 5.5) : 0;
      gl.uniform4f(u.uShake, shake.x, k * Math.cos(a * 34), k * 0.35 * Math.sin(a * 41), 0);
      if (u.uShim) gl.uniform2f(u.uShim, shake.x, a >= 0 && a < 0.75 && !fx.calm() ? a : -1);
      gl.uniform3fv(u.uThread, S.net.thread); gl.uniform3fv(u.uTape, S.net.tape);
      res.net.draw();
    };
    const drawB = () => { gl.depthMask(false); drawBall(L.ball, ball, vel, R, false); gl.depthMask(true); };
    if (cur.view === 0) {
      if (fxg) { fxg.draw(lay.vp, false); fxg.draw(lay.vp, true); }
      net();
      const high = ball && ball[2] > 0.0;
      if (ball && !high) drawB();
      // the ball over a paddle or under it, by height
      const top = [];
      for (const k of SIDES) if (P[k]) top.push(k);
      gl.depthFunc(gl.LEQUAL);
      for (const k of top) drawPaddle(L.pad, k, P[k], false);
      if (high) { gl.disable(gl.DEPTH_TEST); drawB(); gl.enable(gl.DEPTH_TEST); }
    } else {
      const ballFar = ball && ball[1] > 0;
      if (fxg) fxg.draw(lay.vp, false);
      if (P[far]) drawPaddle(L.pad, far, P[far], false);
      if (ballFar) drawB();
      net();
      if (fxg) fxg.draw(lay.vp, true);
      if (P[pov]) drawPaddle(L.pad, pov, P[pov], false);
      if (ball && !ballFar) drawB();
    }
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  // -------------------------------------------------------------------------------------------

  const api = {
    canvas,
    resize(w, h) { if (!dead) guard(() => size(w, h)); },
    draw,
    toWorld(px, py) {
      if (!lay || !Number.isFinite(px) || !Number.isFinite(py)) return null;
      const p = toPlane(lay, (px - fit.x) / fit.k, (py - fit.y) / fit.k);
      return { x: p[0] * sgn, y: p[1] * sgn };
    },
    /** The middle of the seam between two devices, CSS px: off this screen by half the gap. (The net is drawn inside it.) */
    seam() { return { x: fit.x + (W / 2) * fit.k, y: fit.y - (gapPx / 2) * fit.k }; },
    toScreen(x, y, z = 0) { if (!lay) return { x: W / 2, y: H / 2 }; const p = toPx(lay, x * sgn, y * sgn, z); return { x: fit.x + p[0] * fit.k, y: fit.y + p[1] * fit.k }; },
    boardRects() {
      return (built ? built.boards : []).map((b) => {
        const q = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([i, j]) => [0, 1, 2].map((k) => b.c[k] + b.r[k] * i + b.u[k] * j)).map((p) => toPx(lay, p[0], p[1], p[2]));
        const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]), x = Math.min(...xs), y = Math.min(...ys);
        return { x: fit.x + x * fit.k, y: fit.y + y * fit.k, w: (Math.max(...xs) - x) * fit.k, h: (Math.max(...ys) - y) * fit.k, near: b.near };
      });
    },
    event(ev, now = performance.now()) {
      if (!ev || dead) return;
      if (cur && cur.look === 2) {
        const more = fx.event(ev, now);
        if (more && more.ring) marks.push({ ...more.ring, t: now });
      }
      if (ev.k === 'bounce') {
        marks.push({ x: ev.x * sgn, y: ev.y * sgn, t: now, T: cur && cur.look === 2 ? 520 : 380, r: cur && cur.look === 2 ? 0.12 : 0.055 });
        if (marks.length > 6) marks.shift();
      } else if (ev.k === 'net') { shake.t = now; shake.x = (ev.x || 0) * sgn; shake.a = clamp((ev.speed || 3) * 0.005, 0.006, 0.035); }
      dirty = true;
    },
    setView(i) { i = i ? 1 : 0; if (i !== viewI) { viewI = i; guard(rebuild); } },
    setLook(i) { i = clamp(i | 0, 0, 2); if (i !== look) { look = i; guard(rebuild); } },
    setGap(px) { if (px !== gapPx) { gapPx = px || 0; if (viewI === 0 && role !== 'solo') guard(rebuild); } },
    invalidate() { dirty = true; },
    /** Cosmic's sky, for the dev page: { motion, at } (at: its clock held at so many seconds, null: running). */
    setSky(q) { Object.assign(skyBy, q); dirty = true; },
    get ready() { return shown && !dead && !kit.lost; },
    get failed() { return failed; },
    get settled() { return !!(cur && !next && !cur.pic.busy); },
    get layout() { return lay; }, // the layout on show,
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
