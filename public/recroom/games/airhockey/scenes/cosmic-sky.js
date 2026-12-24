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
