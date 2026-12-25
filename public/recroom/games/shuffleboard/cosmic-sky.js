// The deep space under Shuffleboard's Cosmic table, for both views: Air Hockey's stars and galaxy and
// Pop-A-Shot's painted nebula (the same universe), moving. Loaded only when the scene is Cosmic.
//
// Everything is a function of the room and of the clock on the wall. The room's coordinates are table
// widths from the middle of the seam: p = (x - W/2) / W, q = (y - (H + G/2)) / W. Two devices therefore
// look at one sky; it does not turn when the table does.
//
//   const sky = createSky(kit);         // kit: gl/kit.js, on the canvas the sky is drawn in
//   sky.draw(map, view, still);         // covers the viewport; leaves depth test and blending off
//
// Cost: the nebula is painted once (hoops/cosmic.js). A frame reads it four times a pixel, at places that slide
// apart and fade into each other, reads each galaxy once where it is, and draws the stars as points.
// COSMIC_MOTION (theme.js) scales all of the motion.

import { eachStar, STAR_RGB } from '../airhockey/scenes/cosmic-sky.js';
import { makeCosmicTextures } from '../hoops/cosmic.js';
import { COSMIC_MOTION } from './theme.js';

const TAU = Math.PI * 2;
const SPAN = 4.8; // the painted nebula covers this many table widths
const CARRY_S = 9; // s a piece of cloud is carried before it has faded into the next reading
const BREATH_S = 10; // s, one breath of the clouds
const SHOOT_FOR = 0.95; // s a shooting star takes, its tail's fading included
const BIG_EVERY = 30; // s between the big slow ones
const BIG_FOR = 2.4;

// The galaxies: middle (p, q), radius, how much it is tipped, its roll, s a turn, brightness.
// One on each side of the seam, so neither is cut by the gap; both clear of the board's far zones.
const GALAXIES = [
  { p: 0.1, q: 0.36, r: 0.33, squash: 0.74, roll: -0.5, turn: 50, k: 1.15 },
  { p: -0.13, q: -0.4, r: 0.22, squash: 0.6, roll: 0.7, turn: 58, k: 0.8 },
];

const VS_SKY = `#version 300 es
uniform vec4 uAx;  // p and q for one step of clip x, then of clip y
uniform vec2 uOrg; // p, q at the middle of the screen
out vec2 vP;
void main() {
  vec2 c = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
  vP = uOrg + uAx.xy * c.x + uAx.zw * c.y;
  gl_Position = vec4(c, 0.0, 1.0);
}`;

const FS_SKY = `#version 300 es
precision highp float;
in vec2 vP;
out vec4 o;
uniform sampler2D uNeb;  // square roots of light; alpha: how much starlight gets through
uniform sampler2D uGal;
uniform vec4 uWave;      // the three swirls' phases, and the breath's
uniform vec3 uFlow;      // where in the carry 0..1, how far, the breath's depth
uniform vec2 uDrift;
uniform vec4 uG[4];      // for each galaxy: p, q, 1/radius, 1/squash; cos and sin of the roll, brightness, the core's glow
uniform vec4 uTurn;      // cos, sin of each galaxy's turn
const float SPAN = ${SPAN.toFixed(2)};
// The painted clouds are one river across a square. Turned to run down the table, and laid over itself a
// second time the other way round, they fill a sky three times as long as it is wide.
const mat2 R1 = mat2(0.891, 0.454, -0.454, 0.891), R2 = mat2(-0.97, 0.24, 0.24, 0.97);
vec3 paint(vec2 p) {
  vec3 a = texture(uNeb, 0.5 + (R1 * p + vec2(0.02, 0.1)) / SPAN).rgb, b = texture(uNeb, 0.5 + (R2 * p * 1.2 + vec2(0.35, -0.55)) / SPAN).rgb;
  return a + b * (1.0 - 0.5 * a) * 0.85;
}
vec3 nebula(vec2 p) {
  p += uDrift;
  vec4 w = cos(vec4(dot(p, vec2(5.2, 2.6)), dot(p, vec2(-2.9, 6.1)), dot(p, vec2(8.3, -9.4)), dot(p, vec2(2.1, 1.4))) + uWave);
  vec2 v = vec2(-0.45, 0.89) * w.x + vec2(-0.9, -0.43) * w.y + vec2(0.75, 0.66) * w.z * 0.42;
  float a = fract(uFlow.x + dot(p, vec2(0.62, 0.47))), b = fract(a + 0.5);
  vec3 t = mix(paint(p - v * uFlow.y * (b - 0.5)), paint(p - v * uFlow.y * (a - 0.5)), 1.0 - abs(2.0 * a - 1.0));
  return t * (0.78 + 0.42 * t) * (1.0 + uFlow.z * w.w);
}
vec3 galaxy(int i) {
  vec4 a = uG[i * 2], b = uG[i * 2 + 1];
  vec2 d = vP - a.xy, q = vec2(b.x * d.x + b.y * d.y, (b.x * d.y - b.y * d.x) * a.w) * a.z;
  float r2 = dot(q, q);
  if (r2 > 1.0) return vec3(0.0);
  vec2 t = i == 0 ? uTurn.xy : uTurn.zw;
  vec3 c = textureLod(uGal, 0.5 + 0.5 * vec2(t.x * q.x - t.y * q.y, t.y * q.x + t.x * q.y), i == 0 ? 0.0 : 0.6).rgb;
  c = sqrt(c); // the picture is stored as light
  return c * b.z * (1.0 - smoothstep(0.7, 1.0, r2)) * (1.0 + b.w * exp(-r2 * 16.0)) + vec3(1.0, 0.76, 0.58) * b.z * (0.4 + 0.4 * b.w) * exp(-r2 * 30.0);
}
void main() {
  vec2 d0 = vP - uG[0].xy, d1 = vP - uG[2].xy;
  // a galaxy needs dark behind it
  float room = (1.0 - 0.62 * exp(-dot(d0, d0) * uG[0].z * uG[0].z * 1.6)) * (1.0 - 0.6 * exp(-dot(d1, d1) * uG[2].z * uG[2].z * 1.6));
  vec3 c = nebula(vP) * room;
  c = max(mix(vec3(dot(c, vec3(0.3, 0.5, 0.2))), c, 1.35), 0.0) + galaxy(0) + galaxy(1);
  c = c / (1.0 + 0.22 * dot(c, vec3(0.34)));
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  o = vec4(max(c, 0.0) + vec3(0.008, 0.006, 0.03) + n / 255.0, 1.0);
}`;

// Stars: one point each. A fifth of them twinkle, each at its own pace; the brightest have four rays.
const VS_STAR = `#version 300 es
layout(location=0) in vec3 aPos;   // p, q, magnitude
layout(location=1) in vec3 aTint;
layout(location=3) in vec2 aTw;    // turns in ten minutes (0: steady), phase
uniform vec4 uInv;                 // room to clip: the 2x2 part
uniform vec2 uOrg;
uniform vec3 uK;                   // px a CSS px, the clock (in turns of ten minutes), the twinkle's depth
out vec3 vC;
out float vM;
void main() {
  vec2 d = aPos.xy - uOrg;
  float m = aPos.z;
  float s = sin((fract(aTw.x * uK.y) + aTw.y) * 6.2831853) * 0.5 + 0.5;
  float tw = aTw.x > 0.0 ? mix(1.0, 0.12 + 1.75 * s * s, uK.z) : 1.0;
  vM = m;
  vC = aTint * tw * (0.3 + 0.95 * m);
  gl_PointSize = max(2.0, uK.x * (m > 0.62 ? 7.0 + 15.0 * (m - 0.6) * (0.75 + 0.35 * tw) : 2.6 + 2.4 * m));
  gl_Position = vec4(uInv.x * d.x + uInv.z * d.y, uInv.y * d.x + uInv.w * d.y, 0.0, 1.0);
}`;
const FS_STAR = `#version 300 es
precision mediump float;
in vec3 vC;
in float vM;
out vec4 o;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(q, q);
  float a = vM > 0.62
    ? exp(-r2 * 26.0) + 0.55 * (exp(-abs(q.x) * 3.6 - q.y * q.y * 420.0) + exp(-abs(q.y) * 3.6 - q.x * q.x * 420.0)) + 0.1 * exp(-r2 * 5.0)
    : exp(-r2 * 3.4);
  o = vec4(vC * a * smoothstep(1.0, 0.7, r2), 0.0);
}`;

// A shooting star: a hot head, a tail that thins and dims to nothing.
const FS_SHOOT = `#version 300 es
precision highp float;
in vec2 vP;
out vec4 o;
uniform vec4 uSeg;  // the head, the tail's vector
uniform vec4 uS;    // the tail's light, the head's, half width (table widths), unused
void main() {
  vec2 a = vP - uSeg.xy;
  float l = clamp(dot(a, uSeg.zw) / max(dot(uSeg.zw, uSeg.zw), 1e-8), 0.0, 1.0), k = 1.0 - l;
  float d = length(a - uSeg.zw * l) / (uS.z * (0.3 + 0.7 * k));
  float h = dot(a, a) / (uS.z * uS.z);
  vec3 c = mix(vec3(0.3, 0.55, 1.0), vec3(0.85, 0.97, 1.0), k) * (exp(-d * d) + 0.2 * exp(-d * 0.7)) * k * k * uS.x;
  c += vec3(1.0, 0.97, 0.92) * (exp(-h / 3.0) + 0.35 * exp(-h / 30.0)) * uS.y;
  o = vec4(c, 0.0);
}`;

const frac = (v) => v - Math.floor(v);
const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
/** A seeded 0..1 from two whole numbers. */
function rnd(n, k) {
  let h = Math.imul(n ^ Math.imul(k + 7, 1013904223), 2654435761) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/**
 * The shooting star of one half of the sky at time `t` (s), or null. `side` is -1 for the far screen's
 * half and 1 for the near one's; its whole path stays in that half, `lo` to `hi` from the seam (table
 * widths) and within `wide` of the middle, so none ever crosses the seam. `every`: s between them.
 */
export function shootingStar(t, side, every, lo, hi, wide, out) {
  const lane = side < 0 ? 0 : 1;
  let big = true;
  let k = Math.floor(t / BIG_EVERY);
  let e = -1;
  // the big one comes to one half, then the other
  if ((((k % 2) + 2) % 2) === lane) e = (t - (k + 0.1 + 0.7 * rnd(k, 90)) * BIG_EVERY) / BIG_FOR;
  if (!(e >= 0 && e < 1)) {
    big = false;
    k = Math.floor(t / every);
    e = (t - (k + rnd(k * 2 + lane, 1) * (1 - SHOOT_FOR / every)) * every) / SHOOT_FOR;
    if (e < 0 || e >= 1) return null;
  }
  const r = (j) => rnd(k * 2 + lane, j + (big ? 40 : 10));
  const an = r(1) * TAU;
  const room = Math.max(0.05, (hi - lo) / 2);
  const len = Math.min((big ? 0.8 : 0.5) * (0.8 + 0.4 * r(2)), 1.9 * Math.min(wide, room));
  const dx = Math.cos(an);
  const dy = Math.sin(an);
  // the middle of its path: anywhere that keeps both ends inside
  const px = Math.max(0, wide - (Math.abs(dx) * len) / 2);
  const py = Math.max(0, room - (Math.abs(dy) * len) / 2);
  const cx = (r(3) * 2 - 1) * px;
  const cy = side * (lo + room) + (r(4) * 2 - 1) * py;
  const go = Math.min(1, e / 0.68);
  const s = (go * (2 - go) - 0.5) * len;
  const tail = len * 0.62 * Math.min(1, go * 2.2) * (1 - 0.6 * smooth(0.66, 1, e));
  out.p = cx + dx * s;
  out.q = cy + dy * s;
  out.tp = -dx * tail;
  out.tq = -dy * tail;
  out.tail = smooth(0, 0.12, e) * (1 - smooth(0.62, 1, e)) * (big ? 1.25 : 1);
  out.head = smooth(0, 0.1, e) * (1 - smooth(0.6, 0.76, e)) * (big ? 1.35 : 1);
  out.w = big ? 0.0062 : 0.004;
  return out;
}

/** The clock the sky runs on: the wall's, so two devices agree. `window.__skyT` (s) pins it for pictures. */
export function skyClock() {
  return typeof window !== 'undefined' && typeof window.__skyT === 'number' ? window.__skyT : Date.now() / 1000;
}

let reduced = null;
/** Whether the person asked for less motion: the sky then stands still. */
export function stillSky() {
  if (!reduced && typeof matchMedia === 'function') reduced = matchMedia('(prefers-reduced-motion: reduce)');
  return COSMIC_MOTION <= 0 || !!(reduced && reduced.matches);
}

export function createSky(kit) {
  const gl = kit.gl;
  const tex = makeCosmicTextures(kit);
  const pSky = kit.program(VS_SKY, FS_SKY);
  const pStar = kit.program(VS_STAR, FS_STAR);
  const pShoot = kit.program(VS_SKY, FS_SHOOT);
  const vao = gl.createVertexArray();
  const gs = new Float32Array(16);
  const seg = { p: 0, q: 0, tp: 0, tq: 0, tail: 0, head: 0, w: 0 };
  let stars = null; // the points, for the part of the sky a screen can see
  let starsFor = 0;

  function ensureStars(reach) {
    const want = Math.ceil(reach * 2) / 2;
    if (stars && starsFor >= want) return;
    if (stars) stars.dispose();
    const pos = [];
    const tint = [];
    const tw = [];
    eachStar(-Math.min(want, 1.6), Math.min(want, 1.6), -want, want, 9, (p, q, m, t, sd) => {
      pos.push(p, q, m > 0.34 ? 0.62 + 0.38 * m : m * 1.6);
      const c = STAR_RGB[t].split(',');
      tint.push(c[0] / 255, c[1] / 255, c[2] / 255);
      const f = frac(sd * 7.31);
      tw.push(f < 0.2 ? Math.round(150 + 420 * frac(sd * 31.7)) : 0, sd);
    });
    stars = kit.mesh({ position: new Float32Array(pos), normal: new Float32Array(tint), extra: new Float32Array(tw), extraSize: 2 });
    starsFor = want;
  }

  return {
    /**
     * map: { ox, oy, xx, xy, yx, yy } the room place (p, q) at the middle of the screen and for one step of
     * clip x and of clip y. view: { px, half, gap, solo }: device px a CSS px, half the table's length and half the gap (widths).
     */
    draw(map, view) {
      const still = stillSky();
      const m = still ? 0 : COSMIC_MOTION;
      const t = still ? 40 : skyClock();
      const tm = still ? 40 : t * m;
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(vao);

      pSky.use();
      let u = pSky.u;
      gl.uniform4f(u.uAx, map.xx, map.xy, map.yx, map.yy);
      gl.uniform2f(u.uOrg, map.ox, map.oy);
      kit.bindTexture(u.uNeb, 0, tex.nebTex);
      kit.bindTexture(u.uGal, 1, tex.galTex);
      gl.uniform4f(u.uWave, (tm * 0.17) % TAU, (tm * -0.13) % TAU, (tm * 0.21) % TAU, ((t * TAU) / BREATH_S) % TAU);
      gl.uniform3f(u.uFlow, frac(tm / CARRY_S), still ? 0 : 0.19, Math.min(0.5, 0.15 * m));
      gl.uniform2f(u.uDrift, 0.12 * Math.sin((tm * 0.031) % TAU), 0.09 * Math.sin((tm * 0.023 + 1) % TAU));
      GALAXIES.forEach((g, i) => {
        gs.set([g.p, g.q, 1 / g.r, 1 / g.squash, Math.cos(g.roll), Math.sin(g.roll), g.k, Math.min(1.2, m) * 0.5 * Math.sin(((t * TAU) / (6.5 + i * 1.7)) % TAU)], i * 8);
      });
      gl.uniform4fv(u.uG, gs);
      const a0 = ((-tm * TAU) / GALAXIES[0].turn) % TAU;
      const a1 = ((tm * TAU) / GALAXIES[1].turn) % TAU;
      gl.uniform4f(u.uTurn, Math.cos(a0), Math.sin(a0), Math.cos(a1), Math.sin(a1));
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      const reach = Math.abs(map.oy) + Math.abs(map.xy) + Math.abs(map.yy);
      ensureStars(reach);
      pStar.use();
      u = pStar.u;
      const det = map.xx * map.yy - map.xy * map.yx || 1e-9;
      gl.uniform4f(u.uInv, map.yy / det, -map.xy / det, -map.yx / det, map.xx / det);
      gl.uniform2f(u.uOrg, map.ox, map.oy);
      gl.uniform3f(u.uK, view.px, frac(tm / 600), Math.min(1, m));
      stars.draw(gl.POINTS);

      if (!still) {
        gl.bindVertexArray(vao);
        for (const side of [-1, 1]) {
          // one iPad shows both halves: each gets half as many, so there is one about every six seconds
          const s = shootingStar(tm, side, view.solo ? 12 : 6, view.gap + 0.02, view.half, view.solo ? 0.8 : 0.48, seg);
          if (!s) continue;
          pShoot.use();
          u = pShoot.u;
          gl.uniform4f(u.uAx, map.xx, map.xy, map.yx, map.yy);
          gl.uniform2f(u.uOrg, map.ox, map.oy);
          gl.uniform4f(u.uSeg, s.p, s.q, s.tp, s.tq);
          gl.uniform4f(u.uS, s.tail, s.head, s.w, 0);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
      }
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
    },
    dispose() {
      if (stars) stars.dispose();
      for (const o of [tex.nebTex, tex.galTex, pSky, pStar, pShoot]) o.dispose();
      gl.deleteVertexArray(vao);
    },
  };
}

/** The `map` and `view` createSky's draw wants, from a lane (lane.js) with its view set, for a w x h CSS px screen. The table's angle does not matter. */
export function skyMap(lane, cfg, w, h, px, solo, out) {
  const o = out || { a: { x: 0, y: 0 }, b: { x: 0, y: 0 }, map: {}, view: {} };
  const { W, H, G } = cfg;
  // room to screen is a scale (minus one on the guest, who sees the room turned) and a shift
  lane.roomToScreen(0, 0, o.a);
  lane.roomToScreen(1, 1, o.b);
  const sx = o.b.x - o.a.x;
  const sy = o.b.y - o.a.y;
  const m = o.map;
  m.ox = ((w / 2 - o.a.x) / sx - W / 2) / W;
  m.oy = ((h / 2 - o.a.y) / sy - (H + G / 2)) / W;
  m.xx = w / 2 / sx / W;
  m.xy = 0;
  m.yx = 0;
  m.yy = -h / 2 / sy / W; // clip y goes up
  o.view.px = px;
  o.view.half = (H + G / 2) / W;
  o.view.gap = G / 2 / W;
  o.view.solo = solo;
  return o;
}
