// The deep space round Skee Ball's Cosmic machine: the stars, the spiral galaxies and the painted nebula of the
// collection's other Cosmic scenes (Air Hockey, Pop-A-Shot, Shuffleboard), copied here so the folder stands alone.
// Loaded only when the scene is Cosmic.
//
// Everything is a function of a place in the sky (p, q) and of the clock on the wall. One machine's width on the
// screen is about one unit. Where a screen looks:
//   one iPad    a dome: (p, q) is the stereographic place of the ray's direction, so the sky stays where it is
//               when the camera moves, and slides past as it should
//   two iPads   the room's plane: p = (x - W/2) / W, q = (y - (H + G/2)) / W of the whole picture, so both
//               screens show one sky, and it does not turn when the table does
//
//   const sky = createSky(kit);
//   sky.draw(at);     covers the viewport; leaves depth test and blending off. `at` from skyDome() or skyPlane()
//
// Cost: the nebula is painted once. A frame reads it four times a pixel, reads each galaxy once where it is, and
// draws the stars as points. COSMIC_MOTION (theme.js) scales all of the motion.

import { canvas2d } from '../../gl/kit.js';
import { COSMIC_MOTION } from './theme.js';

const TAU = Math.PI * 2;
const NEB = 1536; // the nebula's texture, px square
const GAL = 512; // the galaxy's
const CARRY_S = 9; // s a piece of cloud is carried before it has faded into the next reading
const BREATH_S = 10; // s, one breath of the clouds
const SHOOT_FOR = 0.95; // s a falling star takes, its tail's fading included
const BIG_EVERY = 30; // s between the big slow ones
const BIG_FOR = 2.4;
const DOME = 2.12; // the dome's scale: a screen of the standing view is about one unit wide
const DOME_PITCH = (50 * Math.PI) / 180; // the dome's middle: ahead of the player and this far down
const SPAN = { plane: 4.8, dome: 6.6 }; // the painted nebula covers this much sky

// The galaxies: middle (p, q), radius, how much it is tipped, its roll, s a turn, brightness.
const GALAXIES = {
  // two iPads: one on each side of the seam, so neither is cut by the gap
  plane: [
    { p: 0.1, q: 0.4, r: 0.36, squash: 0.74, roll: -0.5, turn: 50, k: 1.2 },
    { p: -0.12, q: -0.5, r: 0.3, squash: 0.62, roll: 0.7, turn: 58, k: 1.0 },
    { p: 9, q: 9, r: 0.1, squash: 1, roll: 0, turn: 60, k: 0 },
  ],
  // one iPad: beside the marquee, under the runway's glass, and one for the view from above
  dome: [
    { p: 0.4, q: -1.66, r: 0.27, squash: 0.62, roll: -0.5, turn: 50, k: 1.15 },
    { p: -0.03, q: -0.83, r: 0.34, squash: 0.72, roll: 0.5, turn: 58, k: 1.0 },
    { p: -0.32, q: 1.35, r: 0.3, squash: 0.8, roll: 0.2, turn: 54, k: 1.1 },
  ],
};

// --- noise ----------------------------------------------------------------------
const PERM = new Uint8Array(512);
const GX = new Float32Array(256);
const GY = new Float32Array(256);
{
  let s = 777013;
  const r = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 256; i++) {
    PERM[i] = i;
    const a = r() * TAU;
    GX[i] = Math.cos(a);
    GY[i] = Math.sin(a);
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    const t = PERM[i];
    PERM[i] = PERM[j];
    PERM[j] = t;
  }
  for (let i = 0; i < 256; i++) PERM[256 + i] = PERM[i];
}

// Gradient noise, about -0.7..0.7.
function gn(x, y) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const ix = x0 & 255;
  const iy = y0 & 255;
  const a = PERM[ix] + iy;
  const b = PERM[ix + 1] + iy;
  const g00 = PERM[a & 511];
  const g10 = PERM[b & 511];
  const g01 = PERM[(a + 1) & 511];
  const g11 = PERM[(b + 1) & 511];
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const n00 = GX[g00] * fx + GY[g00] * fy;
  const n10 = GX[g10] * (fx - 1) + GY[g10] * fy;
  const n01 = GX[g01] * fx + GY[g01] * (fy - 1);
  const n11 = GX[g11] * (fx - 1) + GY[g11] * (fy - 1);
  const t = n00 + (n10 - n00) * ux;
  return t + (n01 + (n11 - n01) * ux - t) * uy;
}

function fbm(x, y, oct) {
  let a = 0.5;
  let v = 0;
  for (let i = 0; i < oct; i++) {
    v += a * gn(x, y);
    const nx = x * 1.62 - y * 1.18 + 17.3;
    y = x * 1.18 + y * 1.62 + 9.1;
    x = nx;
    a *= 0.5;
  }
  return v;
}

const sst = (a, b, v) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** A face-on two-armed spiral on transparent black, px x px, to be drawn additively. */
function paintGalaxy(px) {
  const n = Math.min(300, px);
  const lo = document.createElement('canvas');
  lo.width = lo.height = n;
  const lc = lo.getContext('2d');
  const id = lc.createImageData(n, n);
  const o = id.data;
  for (let j = 0, k = 0; j < n; j++) {
    for (let i = 0; i < n; i++, k += 4) {
      const x = ((i + 0.5) / n) * 2 - 1;
      const y = ((j + 0.5) / n) * 2 - 1;
      const r = Math.sqrt(x * x + y * y);
      if (r >= 1) continue;
      const a = Math.atan2(y, x);
      const tw = Math.log(r + 0.03) * 3.0;
      const nz = fbm(x * 4 + 50, y * 4 + 50, 4);
      let arm = 0.5 + 0.5 * Math.cos(2 * (a - tw) + nz * 2.2);
      arm = Math.pow(arm, 2.4);
      const lane = 0.5 + 0.5 * Math.cos(2 * (a - tw) + 1.15 + nz * 2.6);
      const disk = 1.75 * Math.exp(-r * 2.3) * (1 - sst(0.55, 1, r));
      const core = Math.exp(-(r * r) / 0.006) * 1.6 + Math.exp(-r * 8) * 0.8;
      const knots = sst(0.05, 0.42, fbm(x * 11 + 9, y * 11 - 4, 3)) * arm;
      const d = disk * (0.16 + 1.75 * arm) * (1 - 0.65 * Math.pow(lane, 6)) * (0.8 + nz * 1.1);
      const e = d > 0 ? d : 0;
      const cool = sst(0.08, 0.6, r);
      const R = e * (1.0 - cool * 0.35) + core + knots * disk * 1.5;
      const G = e * (0.66 - cool * 0.06) + core * 0.84 + knots * disk * 0.35;
      const B = e * (0.95 + cool * 0.6) + core * 0.9 + knots * disk * 1.1;
      const m = 1 - Math.exp(-Math.max(R, G, B) * 1.35);
      const mx = Math.max(R, G, B, 1e-4);
      o[k] = (255 * R) / mx;
      o[k + 1] = (255 * G) / mx;
      o[k + 2] = (255 * B) / mx;
      o[k + 3] = 255 * m;
    }
  }
  lc.putImageData(id, 0, 0);
  const cv = document.createElement('canvas');
  cv.width = cv.height = px;
  const c = cv.getContext('2d');
  c.imageSmoothingQuality = 'high';
  c.drawImage(lo, 0, 0, px, px);
  lo.width = 0;
  // Star clusters along the arms.
  let s = 5150;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  c.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 520; i++) {
    const r = 0.1 + Math.pow(rnd(), 0.8) * 0.78;
    const a = Math.log(r + 0.03) * 3.0 + (rnd() < 0.5 ? Math.PI : 0) + (rnd() + rnd() - 1) * 0.75;
    const f = 1 - r;
    c.globalAlpha = (0.12 + 0.7 * rnd() * rnd()) * (0.35 + f);
    c.fillStyle = rnd() < 0.6 ? '#cfe4ff' : rnd() < 0.5 ? '#ffc6ee' : '#fff0d2';
    const z = (px / 640) * (0.7 + rnd() * 1.1);
    c.beginPath();
    c.arc(px / 2 + (Math.cos(a) * r * px) / 2, px / 2 + (Math.sin(a) * r * px) / 2, z, 0, TAU);
    c.fill();
  }
  return cv;
}

const STAR_RGB = ['200,218,255', '255,255,255', '255,226,190', '176,206,255', '255,196,226'];
const CELL = 0.1;

/**
 * Calls put(p, q, mag, tint, seed) for every star in the window. mag is 0..1 with many faint and
 * few bright (a power law). The field is made cell by cell, so any window sees the same stars.
 */
function eachStar(p0, p1, q0, q1, perCell, put) {
  const a = Math.floor(Math.min(p0, p1) / CELL);
  const b = Math.floor(Math.max(p0, p1) / CELL);
  const c = Math.floor(Math.min(q0, q1) / CELL);
  const d = Math.floor(Math.max(q0, q1) / CELL);
  for (let j = c; j <= d; j++) {
    for (let i = a; i <= b; i++) {
      let s = (Math.imul(i + 512, 73856093) ^ Math.imul(j + 512, 19349663)) >>> 0;
      const r = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
      r();
      r();
      const clump = 0.45 + 1.1 * r();
      const n = Math.round(perCell * clump);
      for (let k = 0; k < n; k++) {
        const x = (i + r()) * CELL;
        const y = (j + r()) * CELL;
        const m = Math.pow(r(), 13);
        put(x, y, m, (r() * STAR_RGB.length) | 0, r());
      }
    }
  }
}

// The nebula. Air Hockey's: a river of cloud bent by two slow noises, soft cloud and thin filaments,
// teal through violet to magenta, dark dust in front, each cloud lit on the side that faces the
// galaxy. Stored as square roots (dark colours keep their steps); alpha: how much starlight gets through.
const FS_NEBULA = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUV;
out vec4 o;
vec2 gh(vec2 p) {
  uvec2 q = uvec2(ivec2(p) + 4096);
  uint h = q.x * 374761393u + q.y * 668265263u;
  h = (h ^ (h >> 13)) * 1274126177u;
  h ^= h >> 16;
  float a = float(h & 65535u) / 65536.0 * 6.2831853;
  return vec2(cos(a), sin(a));
}
float gn(vec2 p) {
  vec2 i = floor(p), f = p - i;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(gh(i), f), b = dot(gh(i + vec2(1, 0)), f - vec2(1, 0));
  float c = dot(gh(i + vec2(0, 1)), f - vec2(0, 1)), d = dot(gh(i + vec2(1, 1)), f - vec2(1, 1));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fb(vec2 p, int n) { float a = 0.5, v = 0.0; for (int i = 0; i < n; i++) { v += a * gn(p); p = mat2(1.62, 1.18, -1.18, 1.62) * p + vec2(17.3, 9.1); a *= 0.5; } return v; }
float ridge(vec2 p, int n) {
  float a = 0.5, v = 0.0, w = 1.0;
  for (int i = 0; i < n; i++) { float k = max(1.0 - abs(gn(p)) * 1.9, 0.0); k *= k * w; v += a * k; w = min(k * 1.6, 1.0); p = mat2(1.58, 1.24, -1.24, 1.58) * p + vec2(5.7, 23.9); a *= 0.52; }
  return v;
}
// density, hue, dust
vec3 cloud(vec2 p) {
  float w1 = fb(p * 1.7 + vec2(3.1, -1.7), 3), w2 = fb(p * 1.7 + vec2(-8.3, 4.4), 3);
  vec2 x = p + vec2(w1, w2) * 0.62;
  float d = p.x * 0.72 + p.y * 0.6 + 0.16 * sin(p.y * 3.0) + w1 * 0.3 - 0.05;
  float d2 = p.x * 0.5 - p.y * 0.8 + 0.62 + w2 * 0.4;
  float env = 0.24 + 0.95 * exp(-d * d / 0.085) + 0.5 * exp(-d2 * d2 / 0.06);
  float soft = 0.5 + fb(x * 2.1 + vec2(11.2, 2.9), 6) * 1.5;
  float fil = ridge(x * 1.9 + vec2(31.7, -12.4), 6);
  float fine = fb(p * 7.0 + vec2(w2, w1) * 1.6 + vec2(2.7, 51.3), 6); // the grain that holds up when the sky is looked at close
  float c = max(soft * 0.62 + fil * 0.55 - 0.27 + fine * 0.62, 0.0) * env * 1.45;
  float hue = w2 * 1.5 + fb(p * 1.1 + vec2(40.2, 7.7), 2) * 1.3 - p.x * 0.35 + 0.02;
  float dust = smoothstep(0.56, 0.98, ridge(x * 1.45 + vec2(-4.4, 19.9), 5) + 0.18 * soft) * smoothstep(0.1, 0.65, env);
  return vec3(c, hue, dust);
}
void main() {
  vec2 p = (vUV - 0.5) * 4.0;
  vec3 a = cloud(p);
  vec2 g = vec2(-0.35, 0.2) - p; // the light: the galaxy, up and to the left
  vec3 b = cloud(p + normalize(g + 1e-4) * 0.016);
  float D = a.x;
  float lit = clamp(1.0 + (D - b.x) * 5.2 + (b.z - a.z) * 0.5, 0.35, 2.4);
  float e = D * D * 1.15 * lit;
  float hz = D * 0.16 + 0.03;
  float t = smoothstep(-0.42, 0.42, a.y);
  float vv = max(1.0 - abs(t - 0.5) * 1.5, 0.0);
  vec3 c = hz * vec3(0.42, 0.16, 1.05) + e * vec3(0.02 + t * 1.02 + vv * 0.2, (1.0 - t) * 0.72 + 0.05, (1.0 - t) * 0.84 + t * 0.66 + vv * 0.62);
  c += max(e - 0.62, 0.0) * 0.55 * vec3(1.0, 0.72, 0.9);
  float tr = 1.0 - a.z * 0.86;
  c *= tr;
  c = 1.0 - exp(-c * 1.12);
  // that is the picture as the other game shows it (sRGB); keep it as the square root of the light
  c = pow(c, vec3(1.02));
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  o = vec4(c + n / 255.0, tr);
}`;

let galCanvas = null; // painted once for the page: a scene change does not paint it again

function makeTextures(kit) {
  if (!galCanvas) {
    const g = paintGalaxy(GAL);
    galCanvas = canvas2d(GAL, GAL);
    const c = galCanvas.getContext('2d');
    c.fillStyle = '#000';
    c.fillRect(0, 0, GAL, GAL);
    c.drawImage(g, 0, 0);
    g.width = 0;
  }
  return {
    nebTex: kit.bake(FS_NEBULA, NEB, NEB, { mipmap: true, aniso: 2 }),
    galTex: kit.texture(galCanvas, { mipmap: true, srgb: true, aniso: 4 }),
  };
}

// ---- the shaders ----

// Where in the sky a pixel looks: on the plane, or up the dome.
const PLACE = `
uniform float uDome; // 1 the dome, 0 the plane
vec2 place(vec3 v) {
  if (uDome < 0.5) return v.xy;
  vec3 d = normalize(v);
  const vec3 A = vec3(0.0, ${Math.cos(DOME_PITCH).toFixed(5)}, ${(-Math.sin(DOME_PITCH)).toFixed(5)}), D = vec3(0.0, ${(-Math.sin(DOME_PITCH)).toFixed(5)}, ${(-Math.cos(DOME_PITCH)).toFixed(5)});
  return vec2(d.x, dot(d, D)) * ${(2 * DOME).toFixed(4)} / (1.0 + max(dot(d, A), -0.93));
}`;

const VS_SKY = `#version 300 es
uniform vec3 uO; // the ray (dome) or the place (plane) at the middle of the screen
uniform vec3 uX; // and for one step of clip x, of clip y
uniform vec3 uY;
out vec3 vR;
void main() {
  vec2 c = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
  vR = uO + uX * c.x + uY * c.y;
  gl_Position = vec4(c, 0.0, 1.0);
}`;

const FS_SKY = `#version 300 es
precision highp float;
in vec3 vR;
out vec4 o;
uniform sampler2D uNeb;  // square roots of light; alpha: how much starlight gets through
uniform sampler2D uGal;
uniform vec4 uWave;      // the three swirls' phases, and the breath's
uniform vec3 uFlow;      // where in the carry 0..1, how far, the breath's depth
uniform vec2 uDrift;
uniform vec4 uG[6];      // for each galaxy: p, q, 1/radius, 1/squash; cos and sin of the roll, brightness, the core's glow
uniform vec2 uTurn[3];   // cos, sin of each galaxy's turn
uniform float uSpan;
uniform vec2 uDim;       // all of the sky, and the last ball's warmth on it (unused: 0)
${PLACE}
vec2 vP;
// The painted clouds are one river across a square. Turned to run down the table, and laid over itself a
// second time the other way round, they fill a sky three times as long as it is wide.
const mat2 R1 = mat2(0.891, 0.454, -0.454, 0.891), R2 = mat2(-0.97, 0.24, 0.24, 0.97);
vec3 paint(vec2 p) {
  vec3 a = texture(uNeb, 0.5 + (R1 * p + vec2(0.02, 0.1)) / uSpan).rgb, b = texture(uNeb, 0.5 + (R2 * p * 1.2 + vec2(0.35, -0.55)) / uSpan).rgb;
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
  vec2 t = uTurn[i];
  vec3 c = textureLod(uGal, 0.5 + 0.5 * vec2(t.x * q.x - t.y * q.y, t.y * q.x + t.x * q.y), i == 0 ? 0.0 : 0.6).rgb;
  c = sqrt(c); // the picture is stored as light
  return c * b.z * (1.0 - smoothstep(0.7, 1.0, r2)) * (1.0 + b.w * exp(-r2 * 16.0)) + vec3(1.0, 0.76, 0.58) * b.z * (0.4 + 0.4 * b.w) * exp(-r2 * 30.0);
}
void main() {
  vP = place(vR);
  vec2 d0 = vP - uG[0].xy, d1 = vP - uG[2].xy, d2 = vP - uG[4].xy;
  // a galaxy needs dark behind it
  float room = (1.0 - 0.62 * exp(-dot(d0, d0) * uG[0].z * uG[0].z * 1.6)) * (1.0 - 0.6 * exp(-dot(d1, d1) * uG[2].z * uG[2].z * 1.6)) * (1.0 - 0.6 * uG[5].z * exp(-dot(d2, d2) * uG[4].z * uG[4].z * 1.6));
  vec3 c = nebula(vP) * room;
  c = max(mix(vec3(dot(c, vec3(0.3, 0.5, 0.2))), c, 1.35), 0.0) + galaxy(0) + galaxy(1) + galaxy(2);
  c = c / (1.0 + 0.22 * dot(c, vec3(0.34)));
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  o = vec4((max(c, 0.0) + vec3(0.008, 0.006, 0.03)) * uDim.x + n / 255.0, 1.0);
}`;

// Stars: one point each. A fifth of them twinkle, each at its own pace; the brightest have four rays.
const VS_STAR = `#version 300 es
layout(location=0) in vec3 aPos;   // p, q, magnitude
layout(location=1) in vec3 aTint;
layout(location=3) in vec2 aTw;    // turns in ten minutes (0: steady), phase
uniform float uDome;
uniform mat4 uVP;                  // the dome: the camera's matrix with its eye at the origin
uniform vec4 uInv;                 // the plane: place to clip, the 2x2 part
uniform vec2 uOrg;
uniform vec4 uK;                   // px a CSS px, the clock (in turns of ten minutes), the twinkle's depth, all of it
out vec3 vC;
out float vM;
void main() {
  float m = aPos.z;
  float s = sin((fract(aTw.x * uK.y) + aTw.y) * 6.2831853) * 0.5 + 0.5;
  float tw = aTw.x > 0.0 ? mix(1.0, 0.12 + 1.75 * s * s, uK.z) : 1.0;
  vM = m;
  vC = aTint * tw * (0.3 + 0.95 * m) * uK.w;
  gl_PointSize = max(2.0, uK.x * (m > 0.62 ? 7.0 + 15.0 * (m - 0.6) * (0.75 + 0.35 * tw) : 2.6 + 2.4 * m));
  if (uDome > 0.5) {
    const vec3 A = vec3(0.0, ${Math.cos(DOME_PITCH).toFixed(5)}, ${(-Math.sin(DOME_PITCH)).toFixed(5)}), D = vec3(0.0, ${(-Math.sin(DOME_PITCH)).toFixed(5)}, ${(-Math.cos(DOME_PITCH)).toFixed(5)});
    vec2 q = aPos.xy / ${(2 * DOME).toFixed(4)};
    float r2 = dot(q, q);
    vec3 d = (A * (1.0 - r2) + vec3(1.0, 0.0, 0.0) * 2.0 * q.x + D * 2.0 * q.y) / (1.0 + r2);
    gl_Position = uVP * vec4(d * 20.0, 1.0);
  } else {
    vec2 d = aPos.xy - uOrg;
    gl_Position = vec4(uInv.x * d.x + uInv.z * d.y, uInv.y * d.x + uInv.w * d.y, 0.0, 1.0);
  }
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
in vec3 vR;
out vec4 o;
uniform vec4 uSeg;  // the head, the tail's vector
${PLACE}
uniform vec4 uS;    // the tail's light, the head's, half width (table widths), unused
void main() {
  vec2 a = place(vR) - uSeg.xy;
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
/** Whether the person asked for less motion: the sky then stands still, and so do the sun's boil and flares. */
export function stillSky() {
  if (!reduced && typeof matchMedia === 'function') reduced = matchMedia('(prefers-reduced-motion: reduce)');
  return COSMIC_MOTION <= 0 || !!(reduced && reduced.matches);
}

const blankAt = () => ({ dome: true, o: [0, 0, 0], x: [0, 0, 0], y: [0, 0, 0], vp: null, half: 1, gap: 0, px: 1, mid: 0, dim: 1 });

/** One iPad: the rays of `cam` (camera.js) on a screen cw x ch; `picM` its clip matrix (as the view uses it). */
export function skyDome(cam, cw, ch, picM, out) {
  const at = out || blankAt();
  const { f, u, r, F } = cam;
  const hx = cw / 2 / (ch / cam.L); // half the screen, in picture px
  const hy = cam.L / 2;
  const mx = cam.W / 2 - cam.cx;
  const my = cam.cy - cam.L / 2;
  at.dome = true;
  for (let i = 0; i < 3; i++) {
    at.o[i] = f[i] * F + r[i] * mx + u[i] * my;
    at.x[i] = r[i] * hx;
    at.y[i] = u[i] * hy;
  }
  at.vp = at.vp || new Float32Array(16);
  for (let i = 0; i < 12; i++) at.vp[i] = picM[i];
  // the eye at the origin: only the projection's own depth is left in the last column
  const e = [cam.ex, cam.ey, cam.ez];
  for (let k = 0; k < 4; k++) at.vp[12 + k] = picM[12 + k] + picM[k] * e[0] + picM[4 + k] * e[1] + picM[8 + k] * e[2];
  at.half = 0.72;
  at.gap = 0;
  at.mid = cam.kind === 'top' ? 1.15 : -1.35; // where falling stars fall: where this view looks
  return at;
}

/**
 * Two iPads: the part of the room's plane this screen shows. `room` = { W, H, G, guest }: the picture is W wide,
 * the host's screen starts at row H + G, the guest sees the room turned half round.
 */
export function skyPlane(room, cw, ch, out) {
  const at = out || blankAt();
  const { W, H, G } = room;
  const k = cw / W;
  const sg = room.guest ? -1 : 1;
  const L = 2 * H + G;
  let v = ch / 2 / k + H + G; // the room's row at the middle of the screen
  if (room.guest) v = L - v;
  at.dome = false;
  at.o[0] = 0; at.o[1] = (v - L / 2) / W; at.o[2] = 0;
  at.x[0] = 0.5 * sg; at.x[1] = 0; at.x[2] = 0;
  at.y[0] = 0; at.y[1] = (-ch / 2 / k / W) * sg; at.y[2] = 0; // clip y goes up
  at.half = (H + G / 2) / W;
  at.gap = G / 2 / W;
  at.mid = 0;
  return at;
}

export function createSky(kit) {
  const gl = kit.gl;
  const tex = makeTextures(kit);
  const pSky = kit.program(VS_SKY, FS_SKY);
  const pStar = kit.program(VS_STAR, FS_STAR);
  const pShoot = kit.program(VS_SKY, FS_SHOOT);
  const vao = gl.createVertexArray();
  const gs = new Float32Array(24);
  const turns = new Float32Array(6);
  const seg = { p: 0, q: 0, tp: 0, tq: 0, tail: 0, head: 0, w: 0 };
  let stars = null;
  let starsDome = null;

  function ensureStars(dome) {
    if (stars && starsDome === dome) return;
    if (stars) stars.dispose();
    starsDome = dome;
    const pos = [];
    const tint = [];
    const tw = [];
    const P = dome ? 1.7 : 0.7;
    eachStar(-P, P, dome ? -2.5 : -2, dome ? 2.3 : 2, 9, (p, q, m, t, sd) => {
      pos.push(p, q, m > 0.34 ? 0.62 + 0.38 * m : m * 1.6);
      const c = STAR_RGB[t].split(',');
      tint.push(c[0] / 255, c[1] / 255, c[2] / 255);
      const f = frac(sd * 7.31);
      tw.push(f < 0.2 ? Math.round(150 + 420 * frac(sd * 31.7)) : 0, sd);
    });
    stars = kit.mesh({ position: new Float32Array(pos), normal: new Float32Array(tint), extra: new Float32Array(tw), extraSize: 2 });
  }

  function rays(u, at) {
    gl.uniform3fv(u.uO, at.o);
    gl.uniform3fv(u.uX, at.x);
    gl.uniform3fv(u.uY, at.y);
    gl.uniform1f(u.uDome, at.dome ? 1 : 0);
  }

  return {
    draw(at) {
      const still = stillSky();
      const m = still ? 0 : COSMIC_MOTION;
      const t = still ? 40 : skyClock();
      const tm = still ? 40 : t * m;
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(vao);

      pSky.use();
      let u = pSky.u;
      rays(u, at);
      kit.bindTexture(u.uNeb, 0, tex.nebTex);
      kit.bindTexture(u.uGal, 1, tex.galTex);
      gl.uniform1f(u.uSpan, at.dome ? SPAN.dome : SPAN.plane);
      gl.uniform2f(u.uDim, at.dim, 0);
      gl.uniform4f(u.uWave, (tm * 0.17) % TAU, (tm * -0.13) % TAU, (tm * 0.21) % TAU, ((t * TAU) / BREATH_S) % TAU);
      gl.uniform3f(u.uFlow, frac(tm / CARRY_S), still ? 0 : 0.19, Math.min(0.5, 0.15 * m));
      gl.uniform2f(u.uDrift, 0.12 * Math.sin((tm * 0.031) % TAU), 0.09 * Math.sin((tm * 0.023 + 1) % TAU));
      const list = at.dome ? GALAXIES.dome : GALAXIES.plane;
      for (let i = 0; i < 3; i++) {
        const g = list[i];
        const o = i * 8;
        gs[o] = g.p; gs[o + 1] = g.q; gs[o + 2] = 1 / g.r; gs[o + 3] = 1 / g.squash;
        gs[o + 4] = Math.cos(g.roll); gs[o + 5] = Math.sin(g.roll); gs[o + 6] = g.k;
        gs[o + 7] = Math.min(1.2, m) * 0.5 * Math.sin(((t * TAU) / (6.5 + i * 1.7)) % TAU);
        const a = (((i % 2 ? 1 : -1) * tm * TAU) / g.turn) % TAU;
        turns[i * 2] = Math.cos(a);
        turns[i * 2 + 1] = Math.sin(a);
      }
      gl.uniform4fv(u.uG, gs);
      gl.uniform2fv(u.uTurn, turns);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      ensureStars(at.dome);
      pStar.use();
      u = pStar.u;
      gl.uniform1f(u.uDome, at.dome ? 1 : 0);
      if (at.dome) gl.uniformMatrix4fv(u.uVP, false, at.vp);
      else {
        gl.uniform4f(u.uInv, 1 / at.x[0], 0, 0, 1 / at.y[1]);
        gl.uniform2f(u.uOrg, at.o[0], at.o[1]);
      }
      gl.uniform4f(u.uK, at.px, frac(tm / 600), Math.min(1, m), at.dim);
      stars.draw(gl.POINTS);

      if (!still) {
        gl.bindVertexArray(vao);
        for (const side of [-1, 1]) {
          // one iPad shows both halves: each gets half as many, so there is one about every six seconds
          const s = shootingStar(tm, side, at.dome ? 12 : 6, at.gap + 0.02, at.half, at.dome ? 0.8 : 0.48, seg);
          if (!s) continue;
          pShoot.use();
          u = pShoot.u;
          rays(u, at);
          gl.uniform4f(u.uSeg, s.p, s.q + at.mid, s.tp, s.tq);
          gl.uniform4f(u.uS, s.tail * at.dim, s.head * at.dim, s.w, 0);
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
