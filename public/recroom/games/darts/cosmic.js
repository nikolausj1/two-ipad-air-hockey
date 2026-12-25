// Darts, the Cosmic scene's deep space: the moving sky behind the board and beside the table, the glass
// floor of First person, and what a landing dart sets off. Loaded on demand by view.js the first time the
// scene is Cosmic (until it is here, or where there is no WebGL2, the wall is the plain black one).
// The same universe as the other games: Pop-A-Shot's painted nebula (hoops/cosmic.js) and Air Hockey's
// galaxy and stars (airhockey/scenes/cosmic-sky.js). See docs/rec-room/CONTRACT-darts.md.
//
// The room's coordinates are table widths from the middle of the seam: p = (x - W/2) / W,
// q = (y - (H + G/2)) / W. The sky stays with the room while the table (and the board) turns, so two
// devices look at one sky. It is a function of the clock on the wall and of nothing else.
//
// Cost: the nebula is painted once. A frame reads it four times a pixel at places that slide apart and
// fade into each other. The sky is drawn into its own WebGL canvas, at most about 30 times a second, and
// copied under the table every frame; the shooting stars and the bursts are a few strokes on top of that.

import { createKit } from '../../gl/kit.js';
import { makeCosmicTextures } from '../hoops/cosmic.js';
import { eachStar, STAR_RGB } from '../airhockey/scenes/cosmic-sky.js';

/** How much the sky moves: 1 as shipped, 0 still, 2 double. */
export const COSMIC_MOTION = 1;

const TAU = Math.PI * 2;
const SKY_MS = 30; // a new sky no sooner than this after the last (every second frame of a 60 Hz screen)
const MAX_PX = 2.4e6; // the sky's own canvas: soft clouds and points of light do not need every device pixel
const CARRY_S = 8.5; // s a piece of cloud is carried before it has faded into the next reading
const BREATH_S = 10;
const SHOOT_EVERY = 6; // s between shooting stars, on average
const SHOOT_FOR = 0.95;
const BIG_EVERY = 30; // the big slow ones
const BIG_FOR = 2.3;
/** How long a burst lasts, ms: an ordinary dart, a treble 20 or a bull; and the shower for a 180. */
export const HIT_MS = 480;
export const BIG_HIT_MS = 900;
export const SHOWER_MS = 2000;

// Two galaxies, one for each half of the room, each the other turned half round: whoever the board hangs for sees
// one at its upper left. On two devices only the wall's corners show, so it hangs closer in.
// p, q, radius, squash, roll, s a turn, brightness.
const GALAXIES = {
  solo: [[-0.67, -0.9, 0.36, 0.72, -0.5, 50, 1.15], [0.72, 0.8, 0.3, 0.6, 0.7, 58, 0.95]],
  duo: [[-0.41, -0.97, 0.27, 0.78, -0.5, 50, 1.15], [0.41, 0.97, 0.27, 0.78, -0.5, 50, 1.15]],
};

const VS_SKY = `#version 300 es
uniform vec3 uMap; // p, q at the middle of the screen; which way the room faces
uniform vec2 uHalf; // half the screen, table widths
out vec2 vP;
void main() {
  vec2 c = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
  vP = uMap.xy + vec2(c.x, -c.y) * uHalf * uMap.z;
  gl_Position = vec4(c, 0.0, 1.0);
}`;

// How much of the sky is left at a place: calm and dim round the board, full a hand's width away.
const NEAR_BOARD = `
uniform vec3 uBoard; // p, q, radius
float calm(vec2 p) { return mix(0.3, 1.0, smoothstep(1.0, 1.42, length(p - uBoard.xy) / uBoard.z)); }`;

const FS_SKY = `#version 300 es
precision highp float;
in vec2 vP;
out vec4 o;
uniform sampler2D uNeb;  // square roots of light
uniform sampler2D uGal;
uniform vec4 uWave;      // the three swirls' phases, and the breath's
uniform vec4 uFlow;      // where in the carry 0..1, how far, the breath's depth, the gain
uniform vec3 uDrift;     // the slow drift; 1 / table widths the painting covers
uniform vec4 uG[4];      // each galaxy: p, q, 1/radius, 1/squash; cos and sin of the roll, brightness, the core's glow
uniform vec4 uTurn;
${NEAR_BOARD}
const mat2 R1 = mat2(0.891, 0.454, -0.454, 0.891), R2 = mat2(-0.97, 0.24, 0.24, 0.97);
vec2 fold(vec2 u) { return 1.0 - abs(1.0 - mod(u, 2.0)); } // past its edge the painting is mirrored
vec3 paint(vec2 p) {
  vec3 a = texture(uNeb, fold(0.5 + (R1 * p + vec2(0.02, 0.1)) * uDrift.z)).rgb, b = texture(uNeb, fold(0.5 + (R2 * p * 1.2 + vec2(0.35, -0.55)) * uDrift.z)).rgb;
  return a + b * (1.0 - 0.5 * a) * 0.85;
}
vec3 nebula(vec2 p) {
  p += uDrift.xy;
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
  vec3 c = sqrt(textureLod(uGal, 0.5 + 0.5 * vec2(t.x * q.x - t.y * q.y, t.y * q.x + t.x * q.y), 0.0).rgb);
  return c * b.z * (1.0 - smoothstep(0.7, 1.0, r2)) * (1.0 + b.w * exp(-r2 * 16.0)) + vec3(1.0, 0.76, 0.58) * b.z * (0.4 + 0.4 * b.w) * exp(-r2 * 30.0);
}
void main() {
  if (length(vP - uBoard.xy) < uBoard.z * 0.9) { o = vec4(0.004, 0.004, 0.012, 1.0); return; } // behind the board
  vec2 d0 = vP - uG[0].xy, d1 = vP - uG[2].xy;
  float room = (1.0 - 0.62 * exp(-dot(d0, d0) * uG[0].z * uG[0].z * 1.6)) * (1.0 - 0.6 * exp(-dot(d1, d1) * uG[2].z * uG[2].z * 1.6));
  vec3 c = nebula(vP) * room;
  c = max(mix(vec3(dot(c, vec3(0.3, 0.5, 0.2))), c, 1.35), 0.0) + galaxy(0) + galaxy(1);
  c *= calm(vP) * uFlow.w;
  c = c / (1.0 + 0.22 * dot(c, vec3(0.34)));
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  o = vec4(max(c, 0.0) + vec3(0.008, 0.006, 0.03) + n / 255.0, 1.0);
}`;

const VS_STAR = `#version 300 es
layout(location=0) in vec3 aPos;   // p, q, magnitude
layout(location=1) in vec3 aTint;
layout(location=3) in vec2 aTw;    // turns in ten minutes (0: steady), phase
uniform vec3 uMap;
uniform vec2 uHalf;
uniform vec3 uK;                   // px a CSS px, the clock (in turns of ten minutes), the twinkle's depth
${NEAR_BOARD}
out vec3 vC;
out float vM;
void main() {
  vec2 d = (aPos.xy - uMap.xy) * uMap.z / uHalf;
  float m = aPos.z;
  float s = sin((fract(aTw.x * uK.y) + aTw.y) * 6.2831853) * 0.5 + 0.5;
  float tw = aTw.x > 0.0 ? mix(1.0, 0.1 + 1.8 * s * s, uK.z) : 1.0;
  vM = m;
  vC = aTint * tw * (0.3 + 0.95 * m) * calm(aPos.xy);
  gl_PointSize = max(2.0, uK.x * (m > 0.62 ? 7.0 + 15.0 * (m - 0.6) * (0.75 + 0.35 * tw) : 2.6 + 2.4 * m));
  gl_Position = vec4(d.x, -d.y, 0.0, 1.0);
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

const frac = (v) => v - Math.floor(v);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
/** A seeded 0..1 from two whole numbers. */
function rnd(n, k) {
  let h = Math.imul((n | 0) ^ Math.imul(k + 7, 1013904223), 2654435761) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

let mq = null;
/** Whether the person asked for less motion. */
function reduced() {
  if (!mq && typeof matchMedia === 'function') mq = matchMedia('(prefers-reduced-motion: reduce)');
  return !!(mq && mq.matches);
}
/** The sky's clock, s: the wall's, so two devices agree. `window.__skyT` pins it for pictures. */
const skyClock = () => (typeof window !== 'undefined' && typeof window.__skyT === 'number' ? window.__skyT : Date.now() / 1000);

// ------------------------------------------------------------------ the sky, in WebGL

function createSky() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 2;
  const st = { canvas, lost: false };
  let r = null; // what lives on the GPU
  let last = -1e9;
  let key = '';
  const gs = new Float32Array(16);
  const kit = createKit(canvas, {
    antialias: false,
    preserve: true, // a sky drawn in one frame is copied again in the next
    onLost: () => { st.lost = true; r = null; },
    onRestored: () => { st.lost = false; build(); },
  });
  const { gl } = kit;

  function build() {
    r = { tex: makeCosmicTextures(kit), sky: kit.program(VS_SKY, FS_SKY), star: kit.program(VS_STAR, FS_STAR), vao: gl.createVertexArray(), stars: null, starsFor: '' };
    key = '';
  }
  build();

  function ensureStars(v) {
    // in steps, so a resize or a turn does not make them again
    const hx = Math.ceil((Math.abs(v.p) + v.hx) * 2) / 2;
    const hy = Math.ceil((Math.abs(v.q) + v.hy) * 2) / 2;
    const k = `${hx},${hy},${v.solo}`;
    if (r.starsFor === k) return;
    if (r.stars) r.stars.dispose();
    const pos = [];
    const tint = [];
    const tw = [];
    eachStar(-hx, hx, -hy, hy, v.solo ? 6 : 13, (p, q, m, t, sd) => {
      pos.push(p, q, m > 0.34 ? 0.62 + 0.38 * m : m * 1.6);
      const c = STAR_RGB[t].split(',');
      tint.push(c[0] / 255, c[1] / 255, c[2] / 255);
      const f = frac(sd * 7.31);
      tw.push(f < 0.2 ? Math.round(150 + 420 * frac(sd * 31.7)) : 0, sd);
    });
    r.stars = kit.mesh({ position: new Float32Array(pos), normal: new Float32Array(tint), extra: new Float32Array(tw), extraSize: 2 });
    r.starsFor = k;
  }

  /** Draw the sky for the view `v` (see place()) unless the one there will do. `flare` 0..1: the 180's. */
  st.update = (v, now, flare) => {
    if (st.lost || !r) return;
    const still = reduced() || COSMIC_MOTION <= 0;
    const k = `${v.cw},${v.ch},${v.p.toFixed(4)},${v.q.toFixed(4)},${v.hx.toFixed(4)},${v.sgn},${v.bp.toFixed(4)},${v.bq.toFixed(4)},${still}`;
    if (k === key && (still || now - last < SKY_MS)) return;
    key = k;
    last = now;
    const s = Math.min(1, Math.sqrt(MAX_PX / (v.cw * v.ch)));
    const w = Math.max(2, Math.round(v.cw * s));
    const h = Math.max(2, Math.round(v.ch * s));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const m = still ? 0 : COSMIC_MOTION;
    const t = still ? 40 : skyClock();
    const tm = still ? 40 : t * m;
    gl.viewport(0, 0, w, h);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(r.vao);
    r.sky.use();
    let u = r.sky.u;
    const view = () => {
      gl.uniform3f(u.uMap, v.p, v.q, v.sgn);
      gl.uniform2f(u.uHalf, v.hx, v.hy);
      gl.uniform3f(u.uBoard, v.bp, v.bq, v.br);
    };
    view();
    kit.bindTexture(u.uNeb, 0, r.tex.nebTex);
    kit.bindTexture(u.uGal, 1, r.tex.galTex);
    gl.uniform4f(u.uWave, (tm * 0.17) % TAU, (tm * -0.13) % TAU, (tm * 0.21) % TAU, ((t * TAU) / BREATH_S) % TAU);
    gl.uniform4f(u.uFlow, frac(tm / CARRY_S), still ? 0 : v.solo ? 0.24 : 0.15, Math.min(0.5, 0.15 * m), 0.92 + 0.8 * flare);
    gl.uniform3f(u.uDrift, 0.12 * Math.sin((tm * 0.031) % TAU), 0.09 * Math.sin((tm * 0.023 + 1) % TAU), 1 / (v.solo ? 4.4 : 3.2));
    const G = v.solo ? GALAXIES.solo : GALAXIES.duo;
    const a = [0, 0];
    G.forEach((g, i) => {
      gs.set([g[0], g[1], 1 / g[2], 1 / g[3], Math.cos(g[4]), Math.sin(g[4]), g[6], Math.min(1.2, m) * 0.5 * Math.sin(((t * TAU) / (6.5 + (v.solo ? i * 1.7 : 0))) % TAU)], i * 8);
      a[i] = ((-tm * TAU) / g[5]) % TAU;
    });
    gl.uniform4fv(u.uG, gs);
    gl.uniform4f(u.uTurn, Math.cos(a[0]), Math.sin(a[0]), Math.cos(a[1]), Math.sin(a[1]));
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    ensureStars(v);
    r.star.use();
    u = r.star.u;
    view();
    gl.uniform3f(u.uK, (v.dpr || 2) * s, frac(tm / 600), Math.min(1, m));
    r.stars.draw(gl.POINTS);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  };
  st.dispose = () => {
    r = null;
    st.lost = true;
    kit.dispose();
    const x = gl.getExtension('WEBGL_lose_context');
    if (x) x.loseContext();
    canvas.width = canvas.height = 1;
  };
  return st;
}

// ------------------------------------------------------------------ strokes of light, on the 2D canvas

const sprites = {};
/** A small four-rayed star of light in `rgb`, S x S px. */
const SPR = 64;
function starSprite(rgb) {
  if (sprites[rgb]) return sprites[rgb];
  const cv = document.createElement('canvas');
  cv.width = cv.height = SPR;
  const c = cv.getContext('2d');
  if (!c) return null;
  const m = SPR / 2;
  const glow = (r, a, col) => {
    const g = c.createRadialGradient(m, m, 0, m, m, r);
    g.addColorStop(0, `rgba(${col},${a})`);
    g.addColorStop(0.35, `rgba(${col},${a * 0.32})`);
    g.addColorStop(1, `rgba(${col},0)`);
    c.fillStyle = g;
    c.fillRect(0, 0, SPR, SPR);
  };
  c.globalCompositeOperation = 'lighter';
  glow(m * 0.8, 0.55, rgb);
  for (const [sx, sy] of [[1, 0.09], [0.09, 1]]) {
    c.save();
    c.translate(m, m);
    c.scale(sx, sy);
    c.translate(-m, -m);
    glow(m, 0.95, rgb);
    c.restore();
  }
  glow(m * 0.24, 1, '255,255,255');
  sprites[rgb] = cv;
  return cv;
}

/** A streak from its head (x, y) back along (tx, ty), `w` wide at the head: a tail that thins and dims. */
function streak(c, x, y, tx, ty, w, rgb, tail, head) {
  const len = Math.hypot(tx, ty);
  if (len > 1 && tail > 0.01) {
    const nx = -ty / len;
    const ny = tx / len;
    for (const [k, a] of [[3.4, 0.16], [1, 0.95]]) {
      const g = c.createLinearGradient(x, y, x + tx, y + ty);
      g.addColorStop(0, `rgba(${k > 1 ? rgb : '235,250,255'},${a * tail})`);
      g.addColorStop(0.4, `rgba(${rgb},${a * tail * 0.42})`);
      g.addColorStop(1, `rgba(${rgb},0)`);
      c.fillStyle = g;
      c.beginPath();
      c.moveTo(x + nx * w * k, y + ny * w * k);
      c.lineTo(x + tx, y + ty);
      c.lineTo(x - nx * w * k, y - ny * w * k);
      c.closePath();
      c.fill();
    }
  }
  const s = head > 0.01 ? starSprite(rgb) : null;
  if (s) {
    const d = w * 15;
    c.globalAlpha = Math.min(1, head);
    c.drawImage(s, x - d / 2, y - d / 2, d, d);
    c.globalAlpha = 1;
  }
}

const COOL = '120,190,255';
const seg = { p: 0, q: 0, dp: 0, dq: 0, tail: 0, head: 0, w: 0 };

/**
 * The shooting star at time `t` (s) in this view, or null. It belongs to the room: on two devices each half has
 * its own. Of a few seeded paths it takes the first that is mostly in the open, not behind the board.
 */
function shootingStar(t, v) {
  const lane = v.solo || v.q < 0 ? 0 : 1;
  let big = true;
  let k = Math.floor(t / BIG_EVERY);
  let e = (t - (k + 0.1 + 0.7 * rnd(k, 90 + lane)) * BIG_EVERY) / BIG_FOR;
  if (!(e >= 0 && e < 1)) {
    big = false;
    k = Math.floor(t / SHOOT_EVERY);
    e = (t - (k + rnd(k * 2 + lane, 1) * (1 - SHOOT_FOR / SHOOT_EVERY)) * SHOOT_EVERY) / SHOOT_FOR;
    if (e < 0 || e >= 1) return null;
  }
  const id = k * 2 + lane;
  let an = 0;
  let cp = 0;
  let cq = 0;
  const len = (big ? 0.85 : 0.55) * (0.8 + 0.4 * rnd(id, 2));
  for (let i = 0; i < 7; i++) {
    const r = (j) => rnd(id, j + i * 5 + (big ? 60 : 10));
    an = r(1) * TAU;
    cp = v.p + (r(2) * 2 - 1) * v.hx * 0.92;
    cq = v.q + (r(3) * 2 - 1) * v.hy * 0.92;
    // the middle and the last part of its way are what is seen best
    const open = (s) => Math.hypot(cp + Math.cos(an) * len * s - v.bp, cq + Math.sin(an) * len * s - v.bq) > v.br * 1.12 && !v.hidden(cp + Math.cos(an) * len * s, cq + Math.sin(an) * len * s);
    if (open(-0.2) && open(0) && open(0.25)) break;
  }
  const go = Math.min(1, e / 0.68);
  const s = (go * (2 - go) - 0.5) * len;
  const tl = len * 0.62 * Math.min(1, go * 2.2) * (1 - 0.6 * smooth(0.66, 1, e));
  seg.p = cp + Math.cos(an) * s;
  seg.q = cq + Math.sin(an) * s;
  seg.dp = -Math.cos(an) * tl;
  seg.dq = -Math.sin(an) * tl;
  seg.tail = smooth(0, 0.12, e) * (1 - smooth(0.62, 1, e));
  seg.head = smooth(0, 0.1, e) * (1 - smooth(0.6, 0.76, e));
  seg.w = big ? 3 : 2;
  return seg;
}

/**
 * The 180: shooting stars fly out from behind the board in every direction, the corners of the wall first, over
 * two seconds. They are drawn under the table, so none crosses the board.
 */
const SHOWER = 34;
const SHOWER_RGB = ['120,190,255', '255,120,230', '255,214,130', '150,255,220', '190,150,255'];
function drawShower(c, v, t) {
  for (let i = 0; i < SHOWER; i++) {
    const r = (j) => rnd(i + 311, j);
    const t0 = i < 8 ? r(1) * 0.12 : 0.1 + (i / SHOWER) * 1.0 + r(1) * 0.12;
    const e = (t - t0) / (0.7 + 0.25 * r(2));
    if (e <= 0 || e >= 1) continue;
    // four of five go by way of a corner, where the wall is open
    const an = i % 5 === 4 ? r(3) * TAU : Math.PI / 4 + ((i % 4) * Math.PI) / 2 + (r(3) - 0.5) * 0.75;
    const go = 1 - (1 - e) * (1 - e);
    const from = v.br * 0.92;
    const far = v.br * (1.7 + 1.5 * r(4));
    const d = from + go * far;
    const tl = Math.min(go * far, far * 0.5) * (1 - 0.7 * smooth(0.6, 1, e));
    const f = 1 - smooth(0.55, 1, e);
    const x = v.X(v.bp + Math.cos(an) * d);
    const y = v.Y(v.bq + Math.sin(an) * d);
    const k = -tl * v.k * v.sgn;
    streak(c, x, y, Math.cos(an) * k, Math.sin(an) * k, (2.2 + 1.8 * r(5)) * v.dpr, SHOWER_RGB[i % SHOWER_RGB.length], f, f);
  }
}

/** Colours of a burst, by what was hit. */
const BURST = {
  single: ['56,240,255', '200,235,255'],
  treble: ['255,90,240', '255,200,250'],
  double: ['255,90,240', '255,200,250'],
  outer: ['120,255,150', '220,255,225'],
  bull: ['255,70,150', '255,214,130'],
  max: ['255,214,120', '255,110,240'],
};

/**
 * A dart has landed: sparks and small stars fly out from it, in lane px. Drawn under the darts. The middle stays
 * clear, so the point in its bed is there to read from the first frame.
 * fx = { x, y, ring, big, t, seed }.
 */
function drawBurst(c, g, fx) {
  const big = !!fx.big;
  const dur = big ? BIG_HIT_MS : HIT_MS;
  const e = fx.t / dur;
  if (!(e >= 0 && e < 1)) return;
  const [rgb, rgb2] = BURST[big && fx.ring === 'treble' ? 'max' : fx.ring] || BURST.single;
  const reach = (big ? 0.62 : 0.23) * g.Rd;
  const { x, y } = fx;
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.lineCap = 'round';
  // a glow round the point, gone in the first part
  const flash = 1 - smooth(0, reduced() ? 1 : 0.5, e);
  if (flash > 0) {
    const R = reach * (big ? 0.6 : 0.75);
    const gr = c.createRadialGradient(x, y, 0, x, y, R);
    gr.addColorStop(0, `rgba(${rgb},${0.08 * flash})`);
    gr.addColorStop(0.25, `rgba(${rgb},${0.32 * flash})`);
    gr.addColorStop(1, `rgba(${rgb},0)`);
    c.fillStyle = gr;
    c.fillRect(x - R, y - R, 2 * R, 2 * R);
  }
  if (!reduced()) {
    const out = 1 - Math.pow(1 - e, 3);
    const fade = smooth(0, 0.14, e) * (1 - smooth(0.5, 1, e)); // they light up once they are clear of the point
    // rings running out
    for (let i = 0; i < (big ? 2 : 1); i++) {
      const er = clamp01(e * 1.25 - i * 0.16);
      if (er <= 0 || er >= 1) continue;
      c.strokeStyle = `rgba(${i ? rgb2 : rgb},${0.75 * (1 - er) * (1 - er)})`;
      c.lineWidth = (big ? 7 : 4) * (1 - er) + 1;
      c.beginPath();
      c.arc(x, y, reach * (0.14 + 0.9 * (1 - Math.pow(1 - er, 2.4))), 0, TAU);
      c.stroke();
    }
    const n = big ? 26 : 11;
    const a0 = rnd(fx.seed | 0, 3) * TAU;
    for (let i = 0; i < n; i++) {
      const r = (j) => rnd((fx.seed | 0) * 31 + i, j);
      const an = a0 + ((i + 0.7 * (r(1) - 0.5)) * TAU) / n;
      const far = reach * (0.5 + 0.6 * r(2));
      const d = far * (0.3 + 0.7 * out);
      const cs = Math.cos(an);
      const sn = Math.sin(an);
      const px = x + cs * d;
      const py = y + sn * d + (big ? 30 : 8) * e * e;
      const col = i % 2 ? rgb2 : rgb;
      const tl = far * 0.36 * (1 - e) * (1 - e);
      c.strokeStyle = `rgba(${col},${0.7 * fade})`;
      c.lineWidth = big ? 3.6 : 2.8;
      c.beginPath();
      c.moveTo(px, py);
      c.lineTo(px - cs * tl, py - sn * tl);
      c.stroke();
      const s = starSprite(col);
      if (s) {
        const z = (big ? 66 : 42) * (0.6 + 0.7 * r(4)) * (1 - 0.55 * e);
        c.globalAlpha = fade * (0.7 + 0.3 * Math.sin(e * 26 + i * 2.1));
        c.drawImage(s, px - z / 2, py - z / 2, z, z);
        c.globalAlpha = 1;
      }
    }
  }
  c.restore();
}

// ------------------------------------------------------------------ First person: the glass floor

/**
 * The thrower's screen in First person over the sky: the foot of the wall, open but for its tubes, and a floor of
 * dark glass with the stars under it. `L` is view-fp.js's layout; the floor's lines run to its vanishing point.
 */
export function paintGlassFloor(c, env, L) {
  const g = env.g();
  const N = env.th().neon;
  const { W } = g;
  const hw = L.ys - L.y0;
  const { lin, hexa } = env;
  // the wall: a shade under the ledge, clear above the floor
  c.fillStyle = lin(c, 0, L.y0, 0, L.ys, [[0, 'rgba(2,1,8,0.75)'], [0.4, 'rgba(2,1,8,0.25)'], [1, 'rgba(10,5,28,0.35)']]);
  c.fillRect(0, L.y0 - 1, W, hw + 1);
  // the glass: it darkens the stars under it, less where it is seen at a flat angle far away
  c.fillStyle = lin(c, 0, L.ys, 0, L.yb, [[0, 'rgba(8,5,24,0.42)'], [0.35, 'rgba(4,3,14,0.42)'], [1, 'rgba(3,2,10,0.55)']]);
  c.fillRect(0, L.ys, W, L.yb - L.ys + 1);
  c.save();
  c.beginPath();
  c.rect(0, L.ys, W, L.yb - L.ys);
  c.clip();
  // x at the bottom edge -> x at row y; and the row of a depth (world px from the bottom edge)
  const at = (x, y) => L.vx + ((x - L.vx) * (y - L.vy)) / (L.yb - L.vy);
  const row = (v) => L.vy + (L.yb - L.vy) / (v / L.zb + 1);
  const far = (L.ys - L.vy) / (L.yb - L.vy);
  // a strip of floor `w` wide at the bottom edge, running to the wall
  const run = (x, w, fill) => {
    c.fillStyle = fill;
    c.beginPath();
    c.moveTo(x - w / 2, L.yb);
    c.lineTo(x + w / 2, L.yb);
    c.lineTo(at(x, L.ys) + (w * far) / 2, L.ys);
    c.lineTo(at(x, L.ys) - (w * far) / 2, L.ys);
    c.closePath();
    c.fill();
  };
  // panes: every other one a little lighter, thin bright joints
  const pane = W * 0.2;
  const deep = pane * 1.15;
  const n = Math.ceil(W / far / 2 / pane) + 1;
  c.globalCompositeOperation = 'lighter';
  for (let j = 0; j * deep < L.depth + deep; j++) {
    const ya = row(j * deep);
    const yb = Math.max(L.ys, row((j + 1) * deep));
    if (ya <= L.ys) break;
    for (let i = -n; i < n; i++) {
      if ((i + j) & 1) continue;
      const x0 = L.vx + i * pane;
      c.fillStyle = 'rgba(120,110,255,0.045)';
      c.beginPath();
      c.moveTo(at(x0, ya), ya);
      c.lineTo(at(x0 + pane, ya), ya);
      c.lineTo(at(x0 + pane, yb), yb);
      c.lineTo(at(x0, yb), yb);
      c.closePath();
      c.fill();
    }
    c.fillStyle = `rgba(150,160,255,${0.2 * ((ya - L.vy) / (L.yb - L.vy))})`;
    c.fillRect(0, ya - 0.7, W, 1.4);
  }
  for (let i = -n; i <= n; i++) run(L.vx + i * pane, 1.8, 'rgba(150,160,255,0.17)');
  // the tapes of light toward the wall, as before
  for (const [dx, col, w] of [[-0.47, N.lime, 1.6], [0.47, N.lime, 1.6], [-0.27, N.magenta, 1.2], [0.27, N.magenta, 1.2]]) {
    const x = L.vx + dx * W;
    run(x, w * 11, hexa(col, 0.07));
    run(x, w * 5, hexa(col, 0.2));
    run(x, w * 2, hexa(col, 0.95));
    run(x, w * 0.8, 'rgba(255,255,255,0.8)');
  }
  // the foot tube's light lying in the glass
  c.fillStyle = lin(c, 0, L.ys, 0, L.ys + 170, [[0, 'rgba(154,92,255,0.34)'], [0.3, 'rgba(154,92,255,0.12)'], [1, 'rgba(154,92,255,0)']]);
  c.fillRect(0, L.ys, W, 170);
  c.restore();

  // the wall's tubes
  for (const x of [3, W - 3]) {
    env.neonLine(c, () => {
      c.beginPath();
      c.moveTo(x, L.y0);
      c.lineTo(x, L.ys);
    }, x < W / 2 ? N.cyan : N.lime, 1);
  }
  env.neonLine(c, () => {
    c.beginPath();
    c.moveTo(0, L.ys - 6);
    c.lineTo(W, L.ys - 6);
  }, N.violet, 2.4);
  throwBar(c, env, L, at);
}

/** The throw line: a bar of neon standing on the glass, its light round it and its likeness under it. */
function throwBar(c, env, L, at) {
  const g = env.g();
  const col = env.th().neon.cyan;
  const y = L.oy - 5;
  const x0 = at(L.vx - 0.47 * g.W, y);
  const x1 = at(L.vx + 0.47 * g.W, y);
  const bar = (yy, h, fill) => {
    c.fillStyle = fill;
    env.roundRectPath(c, x0 - (h - 7) / 2, yy - h / 2, x1 - x0 + h - 7, h, h / 2);
    c.fill();
  };
  c.save();
  // its shadow side, so it stands on the glass and is not painted on it
  bar(y + 7, 9, 'rgba(0,0,0,0.45)');
  c.globalCompositeOperation = 'lighter';
  // light on the glass, before and behind
  c.save();
  c.translate((x0 + x1) / 2, y + 4);
  c.scale(1, 0.13);
  const R = (x1 - x0) * 0.62;
  c.fillStyle = env.rad(c, 0, 0, 0, 0, 0, R, [[0, env.hexa(col, 0.34)], [0.55, env.hexa(col, 0.15)], [1, env.hexa(col, 0)]]);
  c.fillRect(-R, -R, 2 * R, 2 * R);
  c.restore();
  // the likeness in the glass
  c.fillStyle = env.lin(c, 0, y + 10, 0, y + 40, [[0, env.hexa(col, 0.4)], [0.3, env.hexa(col, 0.16)], [1, env.hexa(col, 0)]]);
  c.fillRect(x0 + 2, y + 10, x1 - x0 - 4, 30);
  bar(y, 30, env.hexa(col, 0.07));
  bar(y, 19, env.hexa(col, 0.14));
  bar(y, 12, env.hexa(col, 0.3));
  c.globalCompositeOperation = 'source-over';
  bar(y, 7.5, col);
  bar(y - 0.5, 3.4, '#f4ffff');
  // the caps it is held by
  for (const x of [x0 - 3, x1 - 7]) {
    c.fillStyle = '#0a0c18';
    env.roundRectPath(c, x, y - 7, 10, 14, 3);
    c.fill();
    c.strokeStyle = env.hexa(col, 0.7);
    c.lineWidth = 1;
    c.stroke();
  }
  c.restore();
}

// ------------------------------------------------------------------ what view.js holds

/** One view's sky and effects. */
export function createCosmic() {
  let sky = null;
  let failed = false;
  const v = { cw: 0, ch: 0, p: 0, q: 0, hx: 1, hy: 1, sgn: 1, k: 1, bp: 0, bq: 0, br: 1, solo: true, dpr: 2, X: null, Y: null, hidden: null };
  let ox = 0;
  let oy = 0;
  let mid = 0;
  let floorHidden = false;
  let half = 1.5;
  let side = 1;
  v.X = (p) => ox + v.sgn * v.k * (p + 0.5);
  v.Y = (q) => oy + v.sgn * v.k * (q + mid);
  // the Overhead floor and the scoreboard hide what is behind them
  v.hidden = (p, q) => Math.abs(p) < 0.5 && ((floorHidden && q * side > 0) || Math.abs(q) > half * 0.74);

  return {
    /** Is there a sky to draw? (Makes it the first time.) False without WebGL2 and while the context is lost. */
    ready() {
      if (!sky && !failed) {
        try {
          sky = createSky();
        } catch (e) {
          failed = true;
        }
      }
      return !!sky && !sky.lost;
    },

    /**
     * The sky over the whole canvas, under everything. `t` is the lane transform (device px), `room` the room's
     * (`{ x, y, k }`: where its origin is and its scale, minus on the guest) or null: the room is the lane.
     */
    drawSky(ctx, t, room, g, fpOn, now, shower) {
      const cw = ctx.canvas.width;
      const ch = ctx.canvas.height;
      const kk = room ? room.k : Math.hypot(t.a, t.b);
      v.cw = cw;
      v.ch = ch;
      v.solo = !(g.G > 0) && ch / Math.abs(kk) > 1.5 * g.H;
      v.sgn = kk < 0 ? -1 : 1;
      v.k = Math.abs(kk) * g.W;
      v.dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
      ox = room ? room.x : t.e;
      oy = room ? room.y : t.f;
      mid = g.L / 2 / g.W;
      half = mid;
      const P = (x) => ((x - ox) * v.sgn) / v.k - 0.5;
      const Q = (y) => ((y - oy) * v.sgn) / v.k - mid;
      v.p = P(cw / 2);
      v.q = Q(ch / 2);
      v.hx = cw / 2 / v.k;
      v.hy = ch / 2 / v.k;
      v.bp = P(t.a * g.bx + t.c * g.by + t.e);
      v.bq = Q(t.b * g.bx + t.d * g.by + t.f);
      v.br = (g.R + 8) / g.W;
      side = v.bq < 0 ? 1 : -1;
      floorHidden = !fpOn;
      const st = shower && !reduced() ? shower.t / SHOWER_MS : 1;
      sky.update(v, now, st < 1 ? smooth(0, 0.08, st) * (1 - smooth(0.2, 1, st)) : 0);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(sky.canvas, 0, 0, cw, ch);
      if (!reduced()) {
        ctx.globalCompositeOperation = 'lighter';
        const s = COSMIC_MOTION > 0 ? shootingStar(skyClock() * COSMIC_MOTION, v) : null;
        if (s) streak(ctx, v.X(s.p), v.Y(s.q), s.dp * v.k * v.sgn, s.dq * v.k * v.sgn, s.w * v.dpr, COOL, s.tail, s.head);
        if (st < 1) drawShower(ctx, v, shower.t / 1000);
      }
      ctx.restore();
    },

    drawBurst,
    paintGlassFloor,

    dispose() {
      if (sky) sky.dispose();
      sky = null;
      failed = true;
    },
  };
}
