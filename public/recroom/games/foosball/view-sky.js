// Foosball, the view: Cosmic's moving sky. (Ping Pong's, games/tabletennis/view-sky.js, for this table.)
//
// The room is ray traced once and kept (view-trace.js), so what moves cannot be in it. In Cosmic the kept picture
// leaves the sky out wherever the eye sees it straight, or through the deck's, the playfield's and the handle board's glass, and holds in
// its alpha how much of it shows there. This puts the kept picture down with the sky worked out behind it: the
// clouds, the galaxy and the stars, from the shared clock. What the sky does in mirrors (the shine on the glass,
// faint) is still the one that was traced: it stands still. The clouds are soft, so they are worked out at half
// the canvas's size first; the stars and the galaxy are drawn sharp. The whole is made about 30 times a second, 20 while
// the game moves, and kept in between: a rally's other frames only put it down again.
//
// The clock is Date.now(), so two devices side by side show one sky. Everything in it comes round to where it
// began every two hours, so the numbers stay small and nothing jumps.

import { OX } from './view-layout.js';
import { NOISE, TONE } from './view-trace.js';
import { toPx } from './view-layout.js';

const ROUND = 7200; // s, the sky's whole round
const SLOT = 6; // s: one everyday shooting star in each, at a time of its own
const BIG = 5; // and every fifth is a big slow one
const TAU = Math.PI * 2;

const VS = `#version 300 es
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

// The clouds alone, small: square roots, so that the dark keeps its steps. Alpha: the starlight let through.
const fsClouds = (scene) => `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uNeb;
uniform vec2 uRes;
uniform vec3 uEye, uC0, uCx, uCy;
uniform float uSgn, uAbove;
out vec4 o;
${scene.skyLive.clouds}
void main() {
  vec3 d = normalize(uC0 + (gl_FragCoord.x / uRes.x * 2.0 - 1.0) * uCx + (gl_FragCoord.y / uRes.y * 2.0 - 1.0) * uCy);
  vec4 t = onTable(uEye, d) ? clouds(skyP(glassRay(d)), 2.0) : clouds(skyP(d), 0.0);
  o = vec4(sqrt(t.rgb) + (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0, t.a);
}`;

const fsSky = (scene) => `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uT, uClouds, uGal;
uniform vec2 uRes;
uniform vec3 uEye, uC0, uCx, uCy;
uniform float uLin, uLift, uExposure, uSgn, uAbove;
uniform vec4 uTurn;     // the galaxy: cos and sin of its arms' turn, and of its core's
out vec4 o;
${TONE}
vec3 untone(vec3 y) { y = min(y, 0.985); vec3 a = 2.43 * y - 2.51, b = 0.59 * y - 0.03; return (-b - sqrt(max(b * b - 0.56 * a * y, 0.0))) / (2.0 * a); }
${scene.skyLive.rest}
void main() {
  vec4 t = texelFetch(uT, ivec2(gl_FragCoord.xy), 0);
  vec3 c = t.rgb;
  if (t.a > 0.004) {
    vec3 l = uLin > 0.5 ? c : c * (c * (c * 0.305306 + 0.682171) + 0.012523);
    vec3 d = normalize(uC0 + (gl_FragCoord.xy / uRes * 2.0 - 1.0) * mat2x3(uCx, uCy).x);
    c = enc(tone(untone(l) + skySeen(uEye, d, texture(uClouds, gl_FragCoord.xy / uRes)) * t.a));
    c += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
  } else if (uLin > 0.5) c = enc(c);
  if (uLift > 0.0) c *= 1.0 + uLift * smoothstep(0.42, 0.65, max(c.r, max(c.g, c.b))) * (1.3 - c); // its bright clouds and stars a little brighter, for a moment
  o = vec4(c, 1.0);
}`.replace('uC0 + (gl_FragCoord.xy / uRes * 2.0 - 1.0) * mat2x3(uCx, uCy).x', 'uC0 + (gl_FragCoord.x / uRes.x * 2.0 - 1.0) * uCx + (gl_FragCoord.y / uRes.y * 2.0 - 1.0) * uCy');

// The stars: a small square each, worked out where the grid has one. uGrid: the first cell, how many across; uL: cells a
// unit, how many have a star, how bright, how wide; uGo: how far the layer has drifted, and where it began.
const vsStars = (scene) => `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uClouds;
uniform mat4 uVP; uniform vec3 uEye; uniform vec2 uRes;
uniform float uSgn, uAbove, uPx;
uniform ivec3 uGrid; uniform vec4 uL; uniform vec3 uGo;
out vec2 vD; flat out vec3 vC; flat out float vM;
${NOISE}
${scene.skyLive.stars}
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vD = vec2(0.0); vC = vec3(0.0); vM = 0.0;
  vec2 i = vec2(uGrid.xy + ivec2(gl_InstanceID % uGrid.z, gl_InstanceID / uGrid.z));
  float h = hash12(i + uL.x); if (h > uL.y) return;
  vec2 r = hash22(i + 11.7), p = (i + 0.25 + 0.5 * r) / uL.x - uGo.xy - uGo.z;
  float mm = h / uL.y, mag = uL.z * (0.10 + pow(mm, 7.0)), q = fract(h * 91.7);
  if (q < 0.2) mag = max(mag + (mag * 0.8 + uL.z * 0.10) * sin(uT0 * (1.6 + 14.0 * q) + r.y * 40.0) * uK, 0.0); // one in five twinkles
  vec3 d = skyDir(p); vec4 c = uVP * vec4(uEye + d * 8.0, 1.0);
  if (c.w <= 0.0 || onTable(uEye, d) || mag < 0.03) return;
  mag *= textureLod(uClouds, c.xy / c.w * 0.5 + 0.5, 0.0).a;
  vD = (vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0) * (mm > 0.93 ? 12.0 : 2.3 + 1.3 * mm); vM = mm;
  vC = mag * (r.x < 0.4 ? vec3(0.62, 0.76, 1.0) : r.x < 0.65 ? vec3(1.0) : r.x < 0.82 ? vec3(1.0, 0.82, 0.6) : vec3(1.0, 0.66, 0.88));
  gl_Position = vec4(c.xy + vD * uL.w * uPx / uRes * 2.0 * c.w, 0.0, c.w);
}`;
const FS_STARS = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D uT; uniform float uExposure; in vec2 vD; flat in vec3 vC; flat in float vM; out vec4 o;
${TONE}
void main() {
  float w = texelFetch(uT, ivec2(gl_FragCoord.xy), 0).a; if (w < 0.25) discard; // the table hides them
  float s = exp(-dot(vD, vD) / (0.8 + 2.0 * vM * vM));
  if (vM > 0.93) s += 0.35 * exp(-abs(vD.x) * 0.28 - vD.y * vD.y * 1.4) + 0.35 * exp(-abs(vD.y) * 0.28 - vD.x * vD.x * 1.4);
  o = vec4(max(enc(tone(vC * s * w)) - 0.01, 0.0), 0.0);
}`;

const FS_KEPT = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D uT; out vec4 o; void main() { o = vec4(texelFetch(uT, ivec2(gl_FragCoord.xy), 0).rgb, 1.0); }`;

// A shooting star: a strip from its head back along its tail, only where the sky shows.
const VS_STAR = `#version 300 es
uniform vec4 uS; uniform vec2 uCss; uniform float uWide; out vec2 vP;
void main() {
  vec2 q = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1) * 2.0 - 1.0), a = uS.zw; float l = length(a); vec2 u = a / l, n = vec2(-u.y, u.x);
  vP = vec2(mix(-uWide * 5.0, l, q.x), q.y * uWide * 5.0);
  vec2 p = (uS.xy + u * vP.x + n * vP.y) / uCss * 2.0 - 1.0; gl_Position = vec4(p.x, -p.y, 0.0, 1.0);
}`;
const FS_STAR = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D uT; uniform vec4 uS; uniform float uWide, uBri; in vec2 vP; out vec4 o;
void main() {
  float w = smoothstep(0.30, 0.50, texelFetch(uT, ivec2(gl_FragCoord.xy), 0).a);
  float k = clamp(vP.x / length(uS.zw), 0.0, 1.0), f = (1.0 - k) * (1.0 - k), y = vP.y / (uWide * (1.0 - 0.7 * k));
  vec3 c = mix(vec3(0.95, 0.98, 1.0), vec3(0.35, 0.55, 1.0), min(k * 1.6, 1.0)) * exp(-y * y) * f * smoothstep(-uWide, 0.0, vP.x);
  float r2 = dot(vP, vP) / (uWide * uWide);
  c += vec3(1.0) * exp(-r2 * 0.45) + vec3(0.45, 0.65, 1.0) * 0.35 * exp(-r2 * 0.12);
  o = vec4(c * w * uBri, 0.0);
}`;

const h1 = (n, s) => { let v = Math.imul((n | 0) ^ (s * 0x9e3779b1), 0x85ebca6b); v ^= v >>> 13; v = Math.imul(v, 0xc2b2ae35); v ^= v >>> 16; return (v >>> 0) / 4294967296; };

export function createSky(kit, scene) {
  const gl = kit.gl, pc = kit.program(VS, fsClouds(scene)), p = kit.program(VS, fsSky(scene)), ps = kit.program(VS_STAR, FS_STAR), pt = kit.program(vsStars(scene), FS_STARS), vao = gl.createVertexArray();
  const pk = kit.program(VS, FS_KEPT);
  let small = null, full = null; // the clouds alone, and the whole behind the moving things
  let madeAt = 0, madeLift = 0, madeOf = '', madeTex = null, cloudsAt = 0, cloudsOf = '';
  function sized(old, w, h) {
    if (old && old.w === w && old.h === h) return old;
    if (old) { gl.deleteFramebuffer(old.fbo); gl.deleteTexture(old.tex); }
    const tex = gl.createTexture(), fbo = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { w, h, tex, fbo };
  }
  function camera(u, w, h, lay, T, K) {
    gl.uniform2f(u.uRes, w, h); gl.uniform3fv(u.uEye, lay.eye); gl.uniform3fv(u.uC0, lay.c0); gl.uniform3fv(u.uCx, lay.cx); gl.uniform3fv(u.uCy, lay.cy);
    if (u.uFL) gl.uniform1f(u.uFL, lay.FL); gl.uniform1f(u.uSgn, lay.sgn); gl.uniform1f(u.uAbove, lay.view === 0 ? (lay.duo ? 2 : 1) : 0); gl.uniform1f(u.uT0, T); gl.uniform1f(u.uK, K);
  }
  /** The sky plane's box that the screen sees: from its edges. */
  let seen = null;
  function box(lay) {
    if (seen && seen.lay === lay) return seen;
    const b = [1e9, 1e9, -1e9, -1e9];
    for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) {
      const x = i / 4 - 1, y = j / 4 - 1, d = [0, 1, 2].map((k) => lay.c0[k] + x * lay.cx[k] + y * lay.cy[k]), l = Math.hypot(...d), [X, Y, Z] = d.map((v) => v / l);
      const q = scene.skyPlace(X, Y, Z, lay);
      b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]);
    }
    // canvas pixels to a unit of the sky plane, in its middle
    const above = lay.view === 0;
    seen = { lay, b, unit: above ? (lay.w / 2 / lay.cx[0]) * lay.eye[2] * (2 / 2.7) : (lay.w / 2 / lay.cx[0]) * 2 };
    return seen;
  }
  function stars(t, lay, T, K) {
    const { b, unit } = box(lay), above = lay.view === 0, A = (T / ROUND) * TAU, v = pt.u;
    pt.use(); kit.bindTexture(v.uT, 0, t.tex); kit.bindTexture(v.uClouds, 1, small.tex);
    camera(v, t.w, t.h, lay, T, K);
    gl.uniformMatrix4fv(v.uVP, false, lay.vp); gl.uniform1f(v.uExposure, scene.exposure);
    gl.uniform1f(v.uPx, (above ? 0.0008 : 0.00052) * unit * (t.w / lay.w));
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE_MINUS_DST_COLOR, gl.ONE);
    for (const q of scene.skyLive.layers) {
      const R = ((q.go * (above ? 1 : 0.5) * K) / TAU) * ROUND, gx = Math.sin(A) * R, gy = (1 - Math.cos(A)) * R;
      const at = (n, g, k) => Math.floor((n + g + q.off) * q.den) + k, x0 = at(b[0], gx, -1), y0 = at(b[1], gy, -1), nx = at(b[2], gx, 2) - x0, ny = at(b[3], gy, 2) - y0;
      gl.uniform3i(v.uGrid, x0, y0, nx); gl.uniform4f(v.uL, q.den, q.share, q.amp, q.w); gl.uniform3f(v.uGo, gx, gy, q.off);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, nx * ny);
    }
    gl.disable(gl.BLEND);
  }
  let was = null; // the shooting star of this slot, planned once
  /**
   * Where shooting star `n` flies, CSS px, or null: from Above beside the table, from Behind in the sky over its
   * far end. Never over the table or the score. On two devices each star belongs to one of them, and stays there.
   */
  function plan(n, lay, rects) {
    if (lay.duo && h1(n, 1) < 0.5 !== lay.sgn < 0) return null;
    const big = n % BIG === 0, above = lay.view === 0, { w, h } = lay, unit = Math.min(w, h);
    const l = toPx(lay, -OX, 0, 0.105)[0], r = toPx(lay, OX, 0, 0.105)[0], top = above ? h : toPx(lay, 0, lay.OY, 0.25)[1];
    if (above && l < unit * 0.08) return null; // the table takes the whole width: nowhere to fall
    if (!above && top < h * 0.06) return null;
    for (let k = 0; k < 30; k++) {
      const q = (s) => h1(n * 31 + k, s), len = unit * (big ? 0.46 : 0.26) * (0.8 + 0.4 * q(2));
      let x, y, a;
      if (above) {
        const left = q(3) < 0.5, room = (left ? l : w - r) - 12, slant = Math.min(0.9, (room * 0.8) / len) * (q(4) * 2 - 1);
        a = (q(5) < 0.5 ? 1 : -1) * (Math.PI / 2 - Math.asin(slant)); // along the table, a little across
        x = (left ? 0 : r + 12) + room * (0.15 + 0.7 * q(6)); y = h * (0.04 + 0.92 * q(7));
      } else { a = (q(5) < 0.5 ? 0 : Math.PI) + (q(4) * 2 - 1) * 0.6; x = w * (0.05 + 0.9 * q(6)); y = top * (0.05 + 0.9 * q(7)); }
      const dx = Math.cos(a) * len, dy = Math.sin(a) * len; let ok = true;
      for (let i = -4; i <= 10 && ok; i++) { // from its tail's end to where it goes out
        const X = x + (dx * i) / 10, Y = y + (dy * i) / 10;
        if (i >= 0 && (X < 4 || X > w - 4 || Y < 4 || Y > h - 4)) ok = false; // all of it on the screen
        if (above ? X > l - 6 && X < r + 6 : Y > top) ok = false;
        if (lay.duo && above && Y < 24) ok = false; // the seam
        for (const b of rects) if (X > b.x - 14 && X < b.x + b.w + 14 && Y > b.y - 14 && Y < b.y + b.h + 14) ok = false;
      }
      if (ok) return { x, y, dx, dy, big, len };
    }
    return null;
  }
  return {
    /**
     * The kept picture with the sky in it, on the canvas. `at` is the clock in seconds, `K` the strength (0: as it
     * was traced once, nothing moves). `rects` are the score's places on this layout, CSS px.
     */
    /** Work the sky out over the kept picture, if its time has come: in its own picture, so before the canvas is begun. */
    ready(t, lin, lay, sky, o) {
      const of = [lay.w, lay.h, lay.view, lay.netY, o.K, o.pin].join();
      gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.disable(gl.BLEND);
      if (!full || o.force || madeTex !== t.tex || madeOf !== of || (Math.abs(o.now - madeAt) >= (o.busy ? 45 : 30) && (o.K > 0 || lin || o.lift > 0 || madeLift > 0))) { make(t, lin, lay, sky, of, o); madeAt = o.now; madeOf = of; madeTex = t.tex; madeLift = o.lift; }
      gl.depthMask(true); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    },
    /** Put it on the canvas. */
    put() {
      gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.disable(gl.BLEND);
      gl.bindVertexArray(vao); pk.use(); kit.bindTexture(pk.u.uT, 0, full.tex); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.depthMask(true);
    },
    plan, // for checks
    dispose() { for (const q of [small, full]) if (q) { gl.deleteFramebuffer(q.fbo); gl.deleteTexture(q.tex); } small = full = madeTex = null; },
  };
  function make(t, lin, lay, sky, of, { now = 0, at, K, lift, rects }) {
    const T = at % ROUND, u = p.u;
    gl.bindVertexArray(vao);
    const old = small; small = sized(small, t.w >> 1, t.h >> 1); full = sized(full, t.w, t.h);
    // the clouds drift a few px a second: ten new pictures of them a second look the same as thirty
    if (small !== old || cloudsOf !== of || !(Math.abs(now - cloudsAt) < 95)) {
    cloudsOf = of; cloudsAt = now;
    gl.bindFramebuffer(gl.FRAMEBUFFER, small.fbo); gl.viewport(0, 0, small.w, small.h);
    gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]);
    pc.use(); kit.bindTexture(pc.u.uNeb, 1, sky.nebTex); camera(pc.u, small.w, small.h, lay, T, K);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, full.fbo); gl.viewport(0, 0, t.w, t.h);
    gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]);
    p.use();
    kit.bindTexture(u.uT, 0, t.tex); kit.bindTexture(u.uClouds, 1, small.tex); kit.bindTexture(u.uGal, 2, sky.galTex);
    camera(u, t.w, t.h, lay, T, K);
    gl.uniform1f(u.uLin, lin ? 1 : 0); gl.uniform1f(u.uLift, lift); gl.uniform1f(u.uExposure, scene.exposure);
    const a = (K * TAU * T) / 50, b = (K * TAU * T) / 36; // s a turn, the arms and the core
    gl.uniform4f(u.uTurn, Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    stars(t, lay, T, K);
    if (K > 0) {
      const slot = SLOT / Math.max(K, 0.5), n = Math.floor(at / slot), big = n % BIG === 0, dur = big ? 2.3 : 0.95, e = (at - n * slot - h1(n, 9) * Math.max(0, slot - 2.5)) / dur;
      if (e > 0 && e < 1) {
        const key = [n, lay.w, lay.h, lay.view].join();
        if (!was || was.key !== key || was.lay !== lay) was = { key, lay, s: plan(n, lay, rects) };
        const s = was.s;
        if (s) {
          const go = e * (1.35 - 0.35 * e), tail = s.len * 0.55 * Math.min(1, e * 4), v = ps.u;
          ps.use(); kit.bindTexture(v.uT, 0, t.tex);
          gl.uniform4f(v.uS, s.x + s.dx * go, s.y + s.dy * go, (-s.dx / s.len) * tail, (-s.dy / s.len) * tail);
          gl.uniform2f(v.uCss, lay.w, lay.h); gl.uniform1f(v.uWide, s.big ? 3.0 : 2.0);
          gl.uniform1f(v.uBri, Math.min(1, K) * Math.min(1, e * 6) * Math.min(1, (1 - e) * 2.2) * (s.big ? 1 : 0.85));
          gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.disable(gl.BLEND);
        }
      }
    }
  }
}
