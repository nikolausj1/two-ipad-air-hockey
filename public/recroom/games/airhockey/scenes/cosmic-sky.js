// The deep space under Air Hockey's Cosmic table: the nebula, the spiral galaxy and the stars.
//
// Everything is a function of table coordinates measured from the middle of the seam, in table
// widths: p = (wx - W/2) / W, q = (wy - (H + G/2)) / W. Both iPads therefore look at the same sky,
// and none of it depends on the seam gap (the gap only moves the window that looks at it).
// All of it is seeded: no Math.random here.

const TAU = Math.PI * 2;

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

function ridge(x, y, oct) {
  let a = 0.5;
  let v = 0;
  let w = 1;
  for (let i = 0; i < oct; i++) {
    let n = 1 - Math.abs(gn(x, y)) * 1.9;
    if (n < 0) n = 0;
    n *= n * w;
    v += a * n;
    w = n * 1.6 > 1 ? 1 : n * 1.6;
    const nx = x * 1.58 - y * 1.24 + 5.7;
    y = x * 1.24 + y * 1.58 + 23.9;
    x = nx;
    a *= 0.52;
  }
  return v;
}

const sst = (a, b, v) => {
  const t = v <= a ? 0 : v >= b ? 1 : (v - a) / (b - a);
  return t * t * (3 - 2 * t);
};

// --- nebula -----------------------------------------------------------------------
/**
 * Paints the nebula for the window p0..p1, q0..q1 into a canvas of w x h pixels (p0 > p1 or
 * q0 > q1 turns it, as on the guest's screen). `spot` is |q| of the serve spots, kept calm.
 * Returns { cv, dim }: dim is a w x h map (0..255) of how much of the starlight gets through.
 */
export function paintNebula(w, h, p0, p1, q0, q1, spot) {
  const N = w * h;
  const den = new Float32Array(N); // cloud density
  const hue = new Float32Array(N);
  const dst = new Float32Array(N); // dust
  const dp = (p1 - p0) / w;
  const dq = (q1 - q0) / h;
  for (let j = 0, k = 0; j < h; j++) {
    const q = q0 + (j + 0.5) * dq;
    for (let i = 0; i < w; i++, k++) {
      const p = p0 + (i + 0.5) * dp;
      const w1 = fbm(p * 1.7 + 3.1, q * 1.7 - 1.7, 3);
      const w2 = fbm(p * 1.7 - 8.3, q * 1.7 + 4.4, 3);
      const x = p + w1 * 0.62;
      const y = q + w2 * 0.62;
      // A river of cloud from the top left to the bottom right, bending round the middle.
      const d = p * 0.86 - q * 0.42 + 0.13 * Math.sin(q * 3.4) + w1 * 0.25;
      let env = 0.2 + 0.95 * Math.exp(-(d * d) / 0.075);
      const sq = Math.abs(q) - spot;
      env *= 1 - 0.5 * Math.exp(-(p * p + sq * sq) / 0.045);
      const soft = 0.5 + fbm(x * 2.1 + 11.2, y * 2.1 + 2.9, 5) * 1.5;
      const fil = ridge(x * 1.9 + 31.7, y * 1.9 - 12.4, 4);
      const c = soft * 0.62 + fil * 0.62 - 0.3;
      den[k] = c > 0 ? c * env * 1.5 : 0;
      hue[k] = w2 * 1.5 + fbm(p * 1.1 + 40.2, q * 1.1 + 7.7, 2) * 1.3 + q * 0.42 - 0.1;
      dst[k] = sst(0.56, 0.98, ridge(x * 1.45 - 4.4, y * 1.45 + 19.9, 4) + 0.18 * soft) * sst(0.1, 0.65, env);
    }
  }
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const c = cv.getContext('2d');
  const id = c.createImageData(w, h);
  const o = id.data;
  const dim = new Uint8Array(N);
  let s = 90210;
  // The clouds are lit from the galaxy in the middle: a face turned to it is brighter.
  const L = Math.max(1, Math.round(0.011 / Math.abs(dp)));
  for (let j = 0, k = 0; j < h; j++) {
    const q = q0 + (j + 0.5) * dq;
    for (let i = 0; i < w; i++, k++) {
      const p = p0 + (i + 0.5) * dp;
      const r = Math.sqrt(p * p + q * q) + 0.05;
      const lx = Math.round((-p / r) * L * Math.sign(dp));
      const ly = Math.round((-q / r) * L * Math.sign(dq));
      const ii = i + lx < 0 ? 0 : i + lx >= w ? w - 1 : i + lx;
      const jj = j + ly < 0 ? 0 : j + ly >= h ? h - 1 : j + ly;
      const m = jj * w + ii;
      const D = den[k];
      let lit = 1 + (D - den[m]) * 5.2 + (dst[m] - dst[k]) * 0.5;
      lit = lit < 0.35 ? 0.35 : lit > 2.4 ? 2.4 : lit;
      const e = D * D * 1.15 * lit;
      const hz = D * 0.16 + 0.035; // thin violet haze that is everywhere
      const t = sst(-0.42, 0.42, hue[k]); // 0 teal, 1 magenta
      const v = 1 - Math.abs(t - 0.5) * 1.5; // violet between the two
      const vv = v > 0 ? v : 0;
      let R = hz * 0.42 + e * (0.02 + t * 1.02 + vv * 0.2);
      let G = hz * 0.16 + e * ((1 - t) * 0.72 + 0.05);
      let B = hz * 1.05 + e * ((1 - t) * 0.84 + t * 0.66 + vv * 0.62);
      const hot = e > 0.62 ? (e - 0.62) * 0.55 : 0;
      R += hot;
      G += hot * 0.72;
      B += hot * 0.9;
      const tr = 1 - dst[k] * 0.86;
      R = R * tr + dst[k] * 0.012;
      G *= tr;
      B = B * tr + dst[k] * 0.02;
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      const n = (s >>> 24) / 255 - 0.5;
      const z = k * 4;
      o[z] = 255 * (1 - Math.exp(-R * 1.12)) + 3 + n;
      o[z + 1] = 255 * (1 - Math.exp(-G * 1.12)) + 2 + n;
      o[z + 2] = 255 * (1 - Math.exp(-B * 1.12)) + 9 + n;
      o[z + 3] = 255;
      dim[k] = 255 * tr;
    }
  }
  c.putImageData(id, 0, 0);
  return { cv, dim };
}

// --- galaxy -----------------------------------------------------------------------
/** A face-on two-armed spiral on transparent black, px x px, to be drawn additively. */
export function paintGalaxy(px) {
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

// --- stars ------------------------------------------------------------------------
export const STAR_RGB = ['200,218,255', '255,255,255', '255,226,190', '176,206,255', '255,196,226'];
const CELL = 0.1;

/**
 * Calls put(p, q, mag, tint, seed) for every star in the window. mag is 0..1 with many faint and
 * few bright (a power law). The field is made cell by cell, so any window sees the same stars.
 */
export function eachStar(p0, p1, q0, q1, perCell, put) {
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

// --- the living nebula --------------------------------------------------------------
// The same clouds, moving. The noise is worked out once, on the GPU, into one tile that repeats
// every 8 units; a frame only reads that tile eight times a pixel, at places that slide past each
// other: a slow warp, the soft clouds, the bright filaments and the dust each go their own way, so
// the clouds roll and change shape instead of sliding like a picture. The picture is a function of
// (p, q, time) and nothing else, so two screens with the same clock meet at the seam.
const TILE = 8;
const VERT = `#version 300 es
in vec2 a; out vec2 v;
void main() { v = a * 0.5 + 0.5; gl_Position = vec4(a, 0.0, 1.0); }`;

// Whole-number hashing, so every GPU makes the same tile.
const TILE_FRAG = `#version 300 es
precision highp float; precision highp int;
in vec2 v; out vec4 o;
vec2 grad(ivec2 c, int per, uint sd) {
  uvec2 u = uvec2(((c % per) + per) % per);
  uint h = u.x * 73856093u ^ u.y * 19349663u ^ sd * 83492791u;
  h ^= h >> 13; h *= 1540483477u; h ^= h >> 15; h *= 2246822519u; h ^= h >> 13;
  float a = float(h & 1023u) * 0.00613592315;
  return vec2(cos(a), sin(a));
}
float gn(vec2 p, int per, uint sd) {
  vec2 f0 = floor(p); ivec2 i = ivec2(f0); vec2 f = p - f0;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(grad(i, per, sd), f);
  float b = dot(grad(i + ivec2(1, 0), per, sd), f - vec2(1, 0));
  float c = dot(grad(i + ivec2(0, 1), per, sd), f - vec2(0, 1));
  float d = dot(grad(i + ivec2(1, 1), per, sd), f - vec2(1, 1));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p, int oct, uint sd) {
  float a = 0.5, s = 0.0; int per = ${TILE};
  for (int i = 0; i < oct; i++) { s += a * gn(p, per, sd + uint(i)); p = p * 2.0 + 0.37; per *= 2; a *= 0.5; }
  return s;
}
float ridge(vec2 p, int oct, uint sd) {
  float a = 0.5, s = 0.0, w = 1.0; int per = ${TILE};
  for (int i = 0; i < oct; i++) {
    float n = max(0.0, 1.0 - abs(gn(p, per, sd + uint(i))) * 1.9);
    n *= n * w; s += a * n; w = min(1.0, n * 1.6);
    p = p * 2.0 + 0.61; per *= 2; a *= 0.52;
  }
  return s;
}
void main() {
  vec2 p = v * ${TILE}.0;
  o = vec4(fbm(p, 5, 11u) * 0.5 + 0.5, ridge(p, 4, 31u), fbm(p, 3, 51u) * 0.5 + 0.5, fbm(p, 3, 71u) * 0.5 + 0.5);
}`;

const NEB_FRAG = `#version 300 es
precision highp float;
in vec2 v; out vec4 o;
uniform sampler2D tile, mask;
uniform vec4 win;                  // p0, q0 (top left of the screen), p1, q1
uniform vec2 oWarp, oSoft, oFil, oDust, oHue;
uniform float spot, gain, churn;
const float T = 1.0 / ${TILE}.0;
const mat2 R1 = mat2(0.819, 0.574, -0.574, 0.819);
const mat2 R2 = mat2(0.454, -0.891, 0.891, 0.454);
float cloud(vec2 x, out float soft) {
  soft = 0.5 + (texture(tile, (R1 * x * 2.1 + oSoft) * T).r * 2.0 - 1.0) * 1.5;
  float fil = texture(tile, (R2 * x * 1.9 + oFil) * T).g;
  return max(0.0, soft * 0.62 + fil * 0.62 - 0.3);
}
float dust(vec2 x, float soft, float env) {
  return smoothstep(0.56, 0.98, texture(tile, (R1 * x * 1.45 + oDust) * T).g + 0.18 * soft) * smoothstep(0.1, 0.65, env);
}
void main() {
  vec4 m = texture(mask, v);
  if (m.r < 0.004) { o = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec2 z = mix(win.xy, win.zw, vec2(v.x, 1.0 - v.y));
  vec2 w = texture(tile, (z * 1.7 + oWarp) * T).ba * 2.0 - 1.0;
  vec2 x = z + w * churn;
  float d = z.x * 0.86 - z.y * 0.42 + 0.13 * sin(z.y * 3.4) + w.x * 0.25;
  float env = 0.2 + 0.95 * exp(-(d * d) / 0.075);
  float sq = abs(z.y) - spot;
  env *= 1.0 - 0.5 * exp(-(z.x * z.x + sq * sq) / 0.045);
  env *= 1.0 - 0.72 * exp(-dot(z, z) / 0.026);   // the galaxy needs dark behind it, and so does the puck
  float s1, s2;
  float D = cloud(x, s1) * env * 1.5;
  float ds = dust(x, s1, env);
  vec2 y = x - z / (length(z) + 0.05) * 0.011;   // a step toward the galaxy, which lights the clouds
  float D2 = cloud(y, s2) * env * 1.5;
  float ds2 = dust(y, s2, env);
  float lit = clamp(1.0 + (D - D2) * 5.2 + (ds2 - ds) * 0.5, 0.35, 2.4);
  float e = D * D * 1.15 * lit;
  float hz = D * 0.16 + 0.035;
  float hue = w.y * 1.5 + (texture(tile, (z * 1.1 + oHue) * T).b * 2.0 - 1.0) * 1.3 + z.y * 0.42 - 0.1;
  float t = smoothstep(-0.42, 0.42, hue);
  float vv = max(0.0, 1.0 - abs(t - 0.5) * 1.5);
  vec3 c = vec3(hz * 0.42 + e * (0.02 + t * 1.02 + vv * 0.2),
                hz * 0.16 + e * ((1.0 - t) * 0.72 + 0.05),
                hz * 1.05 + e * ((1.0 - t) * 0.84 + t * 0.66 + vv * 0.62));
  c += max(0.0, e - 0.62) * 0.3 * vec3(1.0, 0.6, 0.95);
  c = c * (1.0 - ds * 0.86) * gain;
  c = 1.0 - exp(-c * 1.12);
  float top = max(c.r, max(c.g, c.b));
  c *= 1.0 - 0.55 * max(0.0, top - 0.45) / max(top, 0.01);   // a soft ceiling: never as bright as the puck
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  o = vec4(c * m.r + n / 255.0, 1.0);
}`;

/**
 * The moving nebula, on a small WebGL canvas (`cv`) to be drawn over a black sky with 'lighter'.
 * Null where WebGL2 is missing or refuses.
 *   ready()  false while the browser is still compiling (ask again next frame); the rest wait for it
 *   layout(w, h, mask)  the canvas size, and a canvas (white: the sky shows, black: it does not)
 *   draw(win, spot, tm, breath)  win = [p0, q0, p1, q1] of the screen's corners, tm in seconds
 *   lost                true once the context is gone: go back to the still sky
 */
export function createNebula() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 4;
  const gl = cv.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false });
  if (!gl) return null;
  const prog = (fs) => {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      gl.attachShader(p, s);
    }
    gl.bindAttribLocation(p, 0, 'a');
    gl.linkProgram(p);
    return p;
  };
  const tex = (unit, wrap) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    return t;
  };
  const self = { cv, lost: false };
  cv.addEventListener('webglcontextlost', () => (self.lost = true));
  const loc = {};
  const mk = prog(TILE_FRAG);
  const main = prog(NEB_FRAG);
  const par = gl.getExtension('KHR_parallel_shader_compile');
  let made = false;
  function make() {
    for (const p of [mk, main]) {
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('cosmic-sky: ' + (gl.getProgramInfoLog(p) || 'shader refused'));
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const n = 1024;
    const t = tex(0, gl.REPEAT);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    const half = gl.getExtension('EXT_color_buffer_half_float') || gl.getExtension('EXT_color_buffer_float');
    if (half) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, n, n, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    if (!half || gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    gl.viewport(0, 0, n, n);
    gl.useProgram(mk);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb);
    gl.deleteProgram(mk);
    tex(1, gl.CLAMP_TO_EDGE);
    gl.useProgram(main);
    for (const k of ['tile', 'mask', 'win', 'oWarp', 'oSoft', 'oFil', 'oDust', 'oHue', 'spot', 'gain', 'churn']) loc[k] = gl.getUniformLocation(main, k);
    gl.uniform1i(loc.tile, 0);
    gl.uniform1i(loc.mask, 1);
  }
  self.ready = () => {
    if (made) return true;
    if (self.lost || (par && !(gl.getProgramParameter(mk, par.COMPLETION_STATUS_KHR) && gl.getProgramParameter(main, par.COMPLETION_STATUS_KHR)))) return false;
    try {
      make();
      made = true;
    } catch (e) {
      console.warn(String(e && e.message));
      self.lost = true;
    }
    return made;
  };
  self.layout = (w, h, mask) => {
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, mask);
  };
  // Offsets are wrapped to the tile here, in doubles: a clock in seconds is too long for a float.
  const off = (name, x, y, vx, vy, tm) => gl.uniform2f(loc[name], (x + ((vx * tm) % TILE) + TILE) % TILE, (y + ((vy * tm) % TILE) + TILE) % TILE);
  self.draw = (win, spot, tm, breath) => {
    gl.viewport(0, 0, cv.width, cv.height);
    gl.uniform4f(loc.win, win[0], win[1], win[2], win[3]);
    // Tile units a second (about half as many table widths).
    off('oWarp', 3.1, 6.3, 0.058, -0.036, tm);
    off('oSoft', 3.2, 2.9, 0.02, -0.088, tm);
    off('oFil', 7.7, 3.6, 0.056, -0.02, tm);
    off('oDust', 3.6, 3.9, -0.02, -0.04, tm);
    off('oHue', 0.2, 7.7, -0.018, 0.028, tm);
    gl.uniform1f(loc.spot, spot);
    gl.uniform1f(loc.churn, 0.62);
    gl.uniform1f(loc.gain, breath);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  self.destroy = () => {
    self.lost = true;
    const x = gl.getExtension('WEBGL_lose_context');
    if (x) x.loseContext();
    cv.width = cv.height = 1;
  };
  return self;
}

// --- shooting stars -----------------------------------------------------------------
const frac = (n, k) => {
  let h = Math.imul(n ^ (k * 1013), 2654435761) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
};

/**
 * The shooting star of one lane at time `tm` (seconds, any clock both screens share), or null.
 * Each slot of `every` seconds holds one, at a random moment. `q` is the table's half length.
 * Fills and returns `out`: head p, q, direction dp, dq, len (table widths), a (0..1).
 */
export function shootingStar(tm, lane, every, life, run, q, out) {
  const n = Math.floor(tm / every);
  const id = (n % 1000003) * 4 + lane;
  const t = (tm - n * every - frac(id, 1) * (every - life)) / life;
  if (t < 0 || t >= 1) return null;
  const a = frac(id, 2) * TAU;
  let dx = Math.cos(a);
  let dy = Math.sin(a);
  const x = (frac(id, 3) - 0.5) * 0.8;
  const y = (frac(id, 4) - 0.5) * 1.7 * q;
  if (Math.abs(x + dx * run) > 0.5 && x * dx > 0) dx = -dx; // turn back into the table
  if (Math.abs(y + dy * run) > q && y * dy > 0) dy = -dy;
  const ease = (v) => 1 - (1 - v) * (1 - v);
  const head = ease(Math.min(1, t / 0.75)) * run;
  const tail = ease(Math.max(0, (t - 0.28) / 0.72)) * run;
  out.p = x + dx * head;
  out.q = y + dy * head;
  out.dp = dx;
  out.dq = dy;
  out.len = head - tail;
  out.a = Math.min(1, t / 0.12) * Math.min(1, (1 - t) / 0.45);
  return out;
}
