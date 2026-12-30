// Alley roller view. Draws in lane coordinates; the caller has already applied
// the lane transform. See docs/rec-room/CONTRACT-alley.md section 6.
//
// The machine (cabinet, rails, cork, board, rings, nets, score glass) is painted
// once into an offscreen canvas and blitted with one drawImage per frame. The
// glowing digits and the lamps are small pre-baked sprites. The balls are real
// spheres: each wood is baked once into a cube-map texture, each ball keeps a
// 3D orientation that turns with its travel, and each changed ball is
// rasterised into a small ImageData (a table lookup per pixel, no trig) and
// shaded. Resting balls are not rasterised again.

import { boardZ, laneZ, insideRing } from './tuning.js';
import { NAME } from './name.js';
import { loadPlan } from './load.js';
import { PALETTE, FONT, WOODS } from './theme.js';

/** The ball states of sim.js, duplicated so the view never imports the sim. */
const ST = { LANE: 1, AIR: 2, BOARD: 3, DROP: 4 };
const DROP_S = 0.35;
const ARRIVE_MS = 260; // a new ball rolls down the chute to its place in this long, the last fifth of it a knock
const KNOCK_MS = 70; // a ball let down by the lever gives this long a nudge back as it knocks home
const ARRIVE_GAP_MS = 500; // a frame this long after the last is not a ball coming, whatever the count

const TAU = Math.PI * 2;
const SEAM_INK = '#1a0f08'; // the shuffleboard's INK, so both games' seam targets match
// Offscreen limits (iPad Safari): no canvas over 4096 px on a side or 16 million px in area. The machine is
// baked as horizontal bands, each well inside both, with a little overlap so no join shows at any rotation.
const MAX_SIDE = 4096;
const MAX_TILE_PIXELS = 10e6; // area of one band
const MAX_TOTAL_PIXELS = 24e6; // all bands together; the pixel scale drops before this is passed
const TILE_PAD = 2; // rows shared by neighbouring bands
const LEAN = 0.8; // how far up the screen a height rises: 0.8 px per px of height (the board is seen at a slant)
const HOLE_DEPTH = 1.5; // a hole's depth, in ball radii
const TILT = 0.62; // the board is foreshortened up the screen: a lane distance above the trough is drawn this fraction as long
const AIR_LIFT = LEAN; // a ball in the air is drawn up the screen by its height exactly as a wall's top is: what clears a wall in the sim clears it on screen

/** How far up the screen the top of a ring wall is drawn from its foot. */
function wallRise(g) {
  return LEAN * g.lipH;
}

/** Where a lane y on the board plane is drawn. Nothing at or below the trough moves. */
function boardScreenY(g, y) {
  return y >= g.troughY ? y : g.troughY - TILT * (g.troughY - y);
}

/** Make a context draw lane coordinates of the board plane (above the trough) where boardScreenY puts them. */
function toBoardPlane(c, g) {
  c.translate(0, g.troughY * (1 - TILT));
  c.scale(1, TILT);
}
const TEX = 80; // cube face size of a wood texture
const MAX_BALL_PX = 44; // largest ball radius we rasterise, device px
const LE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
const RS = LE ? 0 : 24;
const GS = LE ? 8 : 16;
const BS = LE ? 16 : 8;
const AS = LE ? 24 : 0;

// ---------------------------------------------------------------- helpers

/** Small seeded generator (mulberry32). */
export function makeRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hex(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgba(c, a) {
  return `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

export function roundRectPath(c, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  c.beginPath();
  c.moveTo(x + rr, y);
  c.lineTo(x + w - rr, y);
  c.arcTo(x + w, y, x + w, y + rr, rr);
  c.lineTo(x + w, y + h - rr);
  c.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  c.lineTo(x + rr, y + h);
  c.arcTo(x, y + h, x, y + h - rr, rr);
  c.lineTo(x, y + rr);
  c.arcTo(x, y, x + rr, y, rr);
  c.closePath();
}

/** A soft elliptical glow: radial gradient squashed by (rx, ry). */
export function glow(c, cx, cy, rx, ry, color, alpha) {
  c.save();
  c.translate(cx, cy);
  c.scale(rx, ry);
  const gr = c.createRadialGradient(0, 0, 0, 0, 0, 1);
  gr.addColorStop(0, rgba(color, alpha));
  gr.addColorStop(0.5, rgba(color, alpha * 0.4));
  gr.addColorStop(1, rgba(color, 0));
  c.fillStyle = gr;
  c.fillRect(-1, -1, 2, 2);
  c.restore();
}

export function lin(c, x0, y0, x1, y1, stops) {
  const gr = c.createLinearGradient(x0, y0, x1, y1);
  for (const [t, col] of stops) gr.addColorStop(t, col);
  return gr;
}

function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------- noise and wood

function hash3(ix, iy, iz, seed) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(iz, 1274126177) ^ Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** 3D value noise in 0..1. */
function vn(x, y, z, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  let fx = x - ix;
  let fy = y - iy;
  let fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  fz = fz * fz * (3 - 2 * fz);
  const a = hash3(ix, iy, iz, seed);
  const b = hash3(ix + 1, iy, iz, seed);
  const c = hash3(ix, iy + 1, iz, seed);
  const d = hash3(ix + 1, iy + 1, iz, seed);
  const e = hash3(ix, iy, iz + 1, seed);
  const f = hash3(ix + 1, iy, iz + 1, seed);
  const g = hash3(ix, iy + 1, iz + 1, seed);
  const h = hash3(ix + 1, iy + 1, iz + 1, seed);
  const x1 = a + (b - a) * fx;
  const x2 = c + (d - c) * fx;
  const x3 = e + (f - e) * fx;
  const x4 = g + (h - g) * fx;
  const y1 = x1 + (x2 - x1) * fy;
  const y2 = x3 + (x4 - x3) * fy;
  return y1 + (y2 - y1) * fz;
}

function norm3(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** Prepare the per-wood constants the texel function reads. */
function prepWood(w) {
  const rng = makeRng(w.seed * 31 + 7);
  const axis = norm3(w.axis);
  // Two vectors across the axis.
  const t = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = norm3([axis[1] * t[2] - axis[2] * t[1], axis[2] * t[0] - axis[0] * t[2], axis[0] * t[1] - axis[1] * t[0]]);
  const v = [axis[1] * u[2] - axis[2] * u[1], axis[2] * u[0] - axis[0] * u[2], axis[0] * u[1] - axis[1] * u[0]];
  const eyes = [];
  for (let i = 0; i < w.eyes; i++) {
    const e = norm3([rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1]);
    eyes.push({ x: e[0] * 1.35, y: e[1] * 1.35, z: e[2] * 1.35, s: 0.22 + rng() * 0.22, a: 1.4 + rng() * 2.2 });
  }
  return {
    w,
    axis,
    u,
    v,
    eyes,
    base: hex(w.base),
    dark: hex(w.dark),
    light: hex(w.light),
    wf: 0.9 + 0.5 * rng(),
    seed: w.seed,
  };
}

/** Colour [r,g,b] of the wood at direction (x, y, z) (unit). */
function woodTexel(p, x, y, z, out) {
  const w = p.w;
  const s = p.seed;
  const k = 1.35;
  let px = x * k;
  let py = y * k;
  let pz = z * k;
  // Slow bending of the whole block.
  const wf = p.wf;
  const wa = w.warp * 1.6;
  const qx = px + wa * (vn(px * wf + 3.1, py * wf, pz * wf, s + 1) - 0.5);
  const qy = py + wa * (vn(px * wf, py * wf + 7.7, pz * wf, s + 2) - 0.5);
  const qz = pz + wa * (vn(px * wf, py * wf, pz * wf + 5.3, s + 3) - 0.5);
  // Position in the log: along the axis and across it.
  const vx = qx - w.off[0];
  const vy = qy - w.off[1];
  const vz = qz - w.off[2];
  const ax = p.axis;
  const along = vx * ax[0] + vy * ax[1] + vz * ax[2];
  const sx = vx - along * ax[0];
  const sy = vy - along * ax[1];
  const sz = vz - along * ax[2];
  const d = Math.sqrt(sx * sx + sy * sy + sz * sz);
  // Rings bent by the burl, plus the eyes.
  let rr = d * w.rings;
  if (w.burl > 0) {
    rr += w.burl * (vn(px * 1.6, py * 1.6, pz * 1.6, s + 5) + 0.5 * vn(px * 3.7 + 9, py * 3.7, pz * 3.7, s + 6) - 0.75);
  }
  for (let i = 0; i < p.eyes.length; i++) {
    const e = p.eyes[i];
    const dx = px - e.x;
    const dy = py - e.y;
    const dz = pz - e.z;
    const q = 1 - (dx * dx + dy * dy + dz * dz) / (e.s * e.s);
    if (q > 0) rr += e.a * q * q * 6;
  }
  const f = rr - Math.floor(rr);
  // The dark late wood is the narrower part of each ring and never quite reaches the darkest
  // colour, so the ball reads as figured wood and not as painted stripes.
  const late = 0.84 * smooth(0.46, 0.93, f) * (1 - smooth(0.975, 1, f));
  // Fibres: fine lines along the grain.
  const pu = qx * p.u[0] + qy * p.u[1] + qz * p.u[2];
  const pv = qx * p.v[0] + qy * p.v[1] + qz * p.v[2];
  const fib = vn(pu * 16, pv * 16, along * 1.4, s + 11);
  const tone = vn(px * 0.9 + 20, py * 0.9, pz * 0.9, s + 12);
  const pore = vn(pu * 40, pv * 40, along * 3, s + 13);
  let t = late * 1.0;
  // Mineral streaks.
  if (w.streak > 0) t += w.streak * smooth(0.55, 0.75, vn(pu * 3.4, pv * 3.4, along * 0.6, s + 14)) * 0.9;
  if (t > 1) t = 1;
  const B = p.base;
  const D = p.dark;
  const Li = p.light;
  const lb = (1 - t) * 0.6 * (0.5 + 0.5 * fib);
  let r = B[0] + (Li[0] - B[0]) * lb + (D[0] - B[0]) * t;
  let g = B[1] + (Li[1] - B[1]) * lb + (D[1] - B[1]) * t;
  let b = B[2] + (Li[2] - B[2]) * lb + (D[2] - B[2]) * t;
  // Light fibres in the early wood, dark ones everywhere.
  const fl = Math.max(0, fib - 0.52) * w.fibre * 1.5 * (1 - t);
  r += (Li[0] - r) * fl;
  g += (Li[1] - g) * fl;
  b += (Li[2] - b) * fl;
  const fd = Math.max(0, 0.46 - fib) * w.fibre * 1.1;
  r += (D[0] - r) * fd;
  g += (D[1] - g) * fd;
  b += (D[2] - b) * fd;
  // Broad tone drift, then pores.
  const tm = 0.8 + tone * 0.5;
  let pm = 1;
  if (pore > 0.74) pm = 1 - (pore - 0.74) * 2.2;
  const m = tm * pm;
  out[0] = Math.max(0, Math.min(255, r * m));
  out[1] = Math.max(0, Math.min(255, g * m));
  out[2] = Math.max(0, Math.min(255, b * m));
}

/** Bake a wood into a cube map: Uint32Array of 6 faces, TEX x TEX, packed 0xBBGGRR. */
function bakeWood(wood) {
  const p = prepWood(wood);
  const tex = new Uint32Array(6 * TEX * TEX);
  const col = [0, 0, 0];
  for (let f = 0; f < 6; f++) {
    for (let v = 0; v < TEX; v++) {
      const t = ((v + 0.5) / TEX) * 2 - 1;
      for (let u = 0; u < TEX; u++) {
        const s = ((u + 0.5) / TEX) * 2 - 1;
        let x;
        let y;
        let z;
        if (f === 0) { x = 1; y = s; z = t; }
        else if (f === 1) { x = -1; y = s; z = t; }
        else if (f === 2) { x = s; y = 1; z = t; }
        else if (f === 3) { x = s; y = -1; z = t; }
        else if (f === 4) { x = s; y = t; z = 1; }
        else { x = s; y = t; z = -1; }
        const inv = 1 / Math.sqrt(x * x + y * y + z * z);
        woodTexel(p, x * inv, y * inv, z * inv, col);
        tex[(f * TEX + v) * TEX + u] = (Math.round(col[2]) << 16) | (Math.round(col[1]) << 8) | Math.round(col[0]);
      }
    }
  }
  return tex;
}

// ---------------------------------------------------------------- ball sphere tables and sprites

// The lamp is up and to the left of the roller's seat. Right-handed frame for the
// ball maths: x right, y up the screen, z toward the viewer.
const LAMP = norm3([-0.36, 0.5, 0.8]);
const BOUNCE = norm3([0.5, -0.6, 0.3]);

/** Per-pixel sphere tables for a ball of radius `rpx` device px. */
function bakeSphere(rpx) {
  const D = 2 * rpx + 4;
  const n = D * D;
  const NX = new Float32Array(n);
  const NY = new Float32Array(n);
  const NZ = new Float32Array(n);
  const SH = new Uint16Array(n);
  const AL = new Uint8Array(n);
  const list = [];
  const half = D / 2;
  for (let j = 0; j < D; j++) {
    for (let i = 0; i < D; i++) {
      const px = (i + 0.5 - half) / rpx;
      const py = (j + 0.5 - half) / rpx;
      const d = Math.sqrt(px * px + py * py);
      const cover = Math.min(1, Math.max(0, (1 + 0.5 / rpx - d) * rpx));
      if (cover <= 0) continue;
      let nx = px;
      let ny = -py; // screen y is down, the frame is y up
      if (d > 1) { nx = px / d; ny = -py / d; }
      const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
      const idx = j * D + i;
      NX[idx] = nx;
      NY[idx] = ny;
      NZ[idx] = nz;
      const lam = Math.max(0, nx * LAMP[0] + ny * LAMP[1] + nz * LAMP[2]);
      const bnc = Math.max(0, nx * BOUNCE[0] + ny * BOUNCE[1] + nz * BOUNCE[2]);
      // Soft diffuse, a little warm bounce from the cork, and a darker underside.
      const sh = 0.3 + 0.82 * lam + 0.1 * bnc * (1 - nz * 0.5);
      SH[idx] = Math.round(Math.min(1.5, sh) * 256);
      AL[idx] = Math.round(cover * 255);
      list.push(idx);
    }
  }
  return { rpx, D, NX, NY, NZ, SH, AL, idx: Int32Array.from(list), cnt: list.length };
}

/** Specular, limb darkening and bounce light over a rasterised ball, as one canvas. */
function bakeBallOverlay(rpx, D) {
  const cv = makeCanvas(D, D);
  const c = cv.getContext('2d');
  const R = rpx;
  const cx = D / 2;
  const cy = D / 2;
  c.save();
  c.beginPath();
  c.arc(cx, cy, R, 0, TAU);
  c.clip();
  // Limb darkening and the underside.
  let g = c.createRadialGradient(cx - R * 0.2, cy - R * 0.25, R * 0.45, cx, cy, R * 1.02);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(0.72, 'rgba(8,3,0,0.12)');
  g.addColorStop(1, 'rgba(6,2,0,0.62)');
  c.fillStyle = g;
  c.fillRect(0, 0, D, D);
  // Warm bounce off the red cork on the lower right rim.
  g = c.createRadialGradient(cx + R * 0.55, cy + R * 0.62, 0, cx + R * 0.55, cy + R * 0.62, R * 0.62);
  g.addColorStop(0, 'rgba(210,80,45,0.30)');
  g.addColorStop(1, 'rgba(210,80,45,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, D, D);
  // Broad soft lamp sheen on the varnish.
  g = c.createRadialGradient(cx - R * 0.34, cy - R * 0.4, 0, cx - R * 0.34, cy - R * 0.4, R * 0.62);
  g.addColorStop(0, 'rgba(255,238,205,0.42)');
  g.addColorStop(0.45, 'rgba(255,225,185,0.16)');
  g.addColorStop(1, 'rgba(255,220,180,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, D, D);
  // The lamp itself, a small hard glint, and the window light on the far side.
  c.save();
  c.translate(cx - R * 0.37, cy - R * 0.45);
  c.rotate(-0.72);
  c.scale(1.5, 1);
  g = c.createRadialGradient(0, 0, 0, 0, 0, R * 0.17);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.5, 'rgba(255,250,235,0.45)');
  g.addColorStop(1, 'rgba(255,250,235,0)');
  c.fillStyle = g;
  c.fillRect(-R * 0.2, -R * 0.2, R * 0.4, R * 0.4);
  c.restore();
  c.save();
  c.translate(cx + R * 0.38, cy + R * 0.34);
  c.rotate(-0.72);
  c.scale(2.4, 1);
  g = c.createRadialGradient(0, 0, 0, 0, 0, R * 0.1);
  g.addColorStop(0, 'rgba(255,235,210,0.22)');
  g.addColorStop(1, 'rgba(255,235,210,0)');
  c.fillStyle = g;
  c.fillRect(-R * 0.12, -R * 0.12, R * 0.24, R * 0.24);
  c.restore();
  c.restore();
  return cv;
}

/** A soft round shadow: canvas is 2*rr square; `k` 0 (crisp) to 1 (very soft). */
function bakeShadow(rr, k) {
  const cv = makeCanvas(2 * rr, 2 * rr);
  const c = cv.getContext('2d');
  const g = c.createRadialGradient(rr, rr, 0, rr, rr, rr);
  const core = 0.8 - 0.55 * k;
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(core, 'rgba(0,0,0,0.92)');
  g.addColorStop(core + (1 - core) * 0.5, 'rgba(0,0,0,0.4)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, 2 * rr, 2 * rr);
  return cv;
}

/** Rasterise one ball: orientation matrix `m` (row-major, object to world) through the cube map. */
function rasterBall(sph, tex, m, out) {
  const NX = sph.NX;
  const NY = sph.NY;
  const NZ = sph.NZ;
  const SH = sph.SH;
  const AL = sph.AL;
  const idx = sph.idx;
  const cnt = sph.cnt;
  const m0 = m[0];
  const m1 = m[1];
  const m2 = m[2];
  const m3 = m[3];
  const m4 = m[4];
  const m5 = m[5];
  const m6 = m[6];
  const m7 = m[7];
  const m8 = m[8];
  const S = TEX;
  const SS = TEX * TEX;
  for (let k = 0; k < cnt; k++) {
    const i = idx[k];
    const nx = NX[i];
    const ny = NY[i];
    const nz = NZ[i];
    const px = m0 * nx + m3 * ny + m6 * nz;
    const py = m1 * nx + m4 * ny + m7 * nz;
    const pz = m2 * nx + m5 * ny + m8 * nz;
    const ax = px < 0 ? -px : px;
    const ay = py < 0 ? -py : py;
    const az = pz < 0 ? -pz : pz;
    let face;
    let s;
    let t;
    if (ax >= ay && ax >= az) {
      const inv = 1 / ax;
      face = px > 0 ? 0 : 1;
      s = py * inv;
      t = pz * inv;
    } else if (ay >= az) {
      const inv = 1 / ay;
      face = py > 0 ? 2 : 3;
      s = px * inv;
      t = pz * inv;
    } else {
      const inv = 1 / az;
      face = pz > 0 ? 4 : 5;
      s = px * inv;
      t = py * inv;
    }
    let u = ((s * 0.5 + 0.5) * S) | 0;
    let v = ((t * 0.5 + 0.5) * S) | 0;
    if (u >= S) u = S - 1;
    if (v >= S) v = S - 1;
    if (u < 0) u = 0;
    if (v < 0) v = 0;
    const c = tex[face * SS + v * S + u];
    const sh = SH[i];
    let r = ((c & 255) * sh) >> 8;
    let g = (((c >> 8) & 255) * sh) >> 8;
    let b = (((c >> 16) & 255) * sh) >> 8;
    if (r > 255) r = 255;
    if (g > 255) g = 255;
    if (b > 255) b = 255;
    out[i] = (AL[i] << AS) | (b << BS) | (g << GS) | (r << RS);
  }
}

// ---------------------------------------------------------------- the machine: layout

export function layoutOf(g) {
  const r = g.r;
  const W = g.W;
  const nbS = Math.max(0, Math.min(0.55 * r, g.bx0 * 0.8)); // side net depth
  const nbB = 0.55 * r; // back net depth
  const sideW = Math.max(0, g.bx0 - nbS);
  const glassH = Math.max(60, g.glassY - nbB);
  const bz = 0.3 * r;
  const ix0 = bz;
  const ix1 = W - bz;
  const iy1 = glassH - bz;
  const iw = ix1 - ix0;
  // A screen much taller than it is wide (a phone's world on two devices) has a taller glass than any iPad's.
  // There the fittings start a little lower, clear of the home indicator at that edge of the watcher's screen,
  // and the bottom row (BALLS PLAYED, TO BEAT) is sized by the width, so its words never run off the sides.
  const tall = glassH - 2 * bz > 0.235 * W;
  const iy0 = bz + (tall ? 0.076 * W : 0);
  const ih = iy1 - iy0;
  const rowH = tall ? Math.min(ih, 0.216 * W) : ih; // the bottom row's measure
  const cx = W / 2;
  const lampY = iy0 + 0.16 * ih;
  const lampR = 0.118 * ih;
  const scoreCy = iy0 + 0.505 * ih;
  const winH = 0.45 * ih;
  const dh = 0.74 * winH;
  const dw = 0.5 * dh;
  const pitch = dw * 1.3;
  const winW = 2 * pitch + dw + dh * 0.5;
  const digits = [];
  for (let i = 0; i < 3; i++) digits.push({ x: cx + (i - 1) * pitch - dw / 2, y: scoreCy - dh / 2 });
  const pCy = iy0 + 0.865 * ih;
  const pWinH = 0.17 * rowH;
  const pdh = 0.74 * pWinH;
  const pdw = 0.5 * pdh;
  const pWinW = pdw + pdh * 0.7;
  return {
    nbS, nbB, sideW, glassH, bz, ix0, ix1, iy0, iy1, iw, ih, rowH, cx,
    lampY, lampR,
    loz: { cx, cy: lampY, rx: 0.135 * W, ry: 0.082 * ih },
    left: { cx: ix0 + 0.115 * W, cy: lampY, rx: lampR, ry: lampR },
    right: { cx: ix1 - 0.115 * W, cy: lampY, rx: lampR, ry: lampR },
    score: { cx, cy: scoreCy, w: winW, h: winH, dh, dw, pitch, digits },
    played: { cx, cy: pCy, w: pWinW, h: pWinH, dh: pdh, dw: pdw, x: cx - pdw / 2, y: pCy - pdh / 2 },
  };
}

// ---------------------------------------------------------------- the machine: pieces

/** Cabinet base and everything in shadow. */
function paintCabinet(c, g, Lo) {
  c.fillStyle = '#0a0908';
  c.fillRect(0, 0, g.W, g.L);
  // Floor of the drop between the ramp and the board.
  const y0 = g.boardY1;
  const y1 = g.lipY;
  c.fillStyle = lin(c, 0, y0, 0, y1, [[0, '#0d1413'], [0.5, '#060908'], [1, '#020303']]);
  c.fillRect(g.bx0, y0, g.bx1 - g.bx0, y1 - y0 + 1);
}

function paintCork(c, g, rng, sc) {
  const x0 = g.x0;
  const x1 = g.x1;
  const ya = g.lipY;
  const yb = g.y1;
  const w = x1 - x0;
  const h = yb - ya;
  c.save();
  c.beginPath();
  c.rect(x0, ya, w, h);
  c.clip();
  c.fillStyle = PALETTE.cork;
  c.fillRect(x0, ya, w, h);
  // Broad tone: lighter toward the lamp side, a little darker toward the player.
  c.fillStyle = lin(c, x0, 0, x1, 0, [[0, 'rgba(255,170,110,0.10)'], [0.5, 'rgba(0,0,0,0)'], [1, 'rgba(20,0,0,0.20)']]);
  c.fillRect(x0, ya, w, h);
  c.fillStyle = lin(c, 0, ya, 0, yb, [[0, 'rgba(0,0,0,0.10)'], [0.5, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.22)']]);
  c.fillRect(x0, ya, w, h);

  // Cork granules in several tones, drawn in batches by colour.
  const tones = [
    ['#4d0f0a', 0.2, 0.9], ['#6e1812', 0.3, 1.0], ['#8a2218', 0.3, 0.8], ['#b13a27', 0.34, 1.0],
    ['#c9553a', 0.22, 0.8], ['#d98f68', 0.07, 0.55],
  ];
  const area = w * h;
  const n = Math.round(area * 0.075);
  for (const [col, share, alpha] of tones) {
    c.fillStyle = col;
    c.globalAlpha = alpha;
    c.beginPath();
    const cnt = Math.round(n * share);
    for (let i = 0; i < cnt; i++) {
      const gw = 0.8 + rng() * 2.6;
      const gh = 0.7 + rng() * 2.0;
      c.rect(x0 + rng() * w, ya + rng() * h, gw, gh);
    }
    c.fill();
  }
  c.globalAlpha = 1;
  // Big dark pits.
  c.fillStyle = 'rgba(25,4,2,0.55)';
  c.beginPath();
  for (let i = 0; i < area * 0.0009; i++) {
    const rx = 0.7 + rng() * 1.5;
    c.rect(x0 + rng() * w, ya + rng() * h, rx * 1.5, rx);
  }
  c.fill();

  // Wear down the middle: dark, blotchy, strongest where the balls are released and run.
  const cx = (x0 + x1) / 2;
  const reach = w * 0.2;
  for (let i = 0; i < 150; i++) {
    const t = rng();
    const y = ya + h * (0.18 + 0.8 * t);
    const x = cx + (rng() + rng() + rng() - 1.5) * reach * 1.3;
    const strong = 0.55 + 0.45 * Math.sin(Math.min(1, t * 1.05) * Math.PI * 0.9);
    glow(c, x, y, 18 + rng() * 55, 26 + rng() * 120, [34, 8, 5], (0.08 + rng() * 0.16) * strong);
  }
  for (let i = 0; i < 40; i++) {
    const x = cx + (rng() - 0.5) * reach * 2.4;
    const y = ya + h * (0.1 + 0.85 * rng());
    glow(c, x, y, 12 + rng() * 26, 20 + rng() * 60, [214, 120, 84], 0.04 + rng() * 0.06);
  }
  // Ball tracks: long faint scuffs.
  for (let i = 0; i < 46; i++) {
    const x = cx + (rng() + rng() - 1) * reach * 1.1;
    const y1 = ya + h * (0.2 + 0.7 * rng());
    const len = 140 + rng() * 520;
    c.strokeStyle = `rgba(30,6,3,${0.05 + rng() * 0.1})`;
    c.lineWidth = 1 + rng() * 4.5;
    c.beginPath();
    c.moveTo(x, y1);
    c.lineTo(x + (rng() - 0.5) * 9, y1 - len);
    c.stroke();
  }
  // Fine dark flecks, thicker in the middle.
  c.fillStyle = 'rgba(18,3,2,0.5)';
  c.beginPath();
  for (let i = 0; i < 9000; i++) {
    const x = cx + (rng() + rng() + rng() - 1.5) * reach * 1.6;
    const y = ya + h * (0.1 + 0.88 * rng());
    c.rect(x, y, 0.9 + rng() * 1.6, 0.8 + rng() * 1.2);
  }
  c.fill();
  c.restore();
}

/** The ramp: a lit rising face, chevrons, side wedges, a hard aluminium lip and the drop beyond it. */
function paintRamp(c, g, rng, sc) {
  const x0 = g.x0;
  const x1 = g.x1;
  const w = x1 - x0;
  const r = g.r;
  const ya = g.lipY;
  const yb = g.rampBaseY;
  const len = yb - ya;
  // Light to dark along the face: dark at the foot, warm and bright where it catches the lamp near the lip.
  c.fillStyle = lin(c, 0, yb, 0, ya, [[0, 'rgba(0,0,0,0.42)'], [0.12, 'rgba(0,0,0,0.12)'], [0.5, 'rgba(255,170,110,0.10)'], [1, 'rgba(255,205,150,0.36)']]);
  c.fillRect(x0, ya, w, len);
  // Painted chevrons pointing up the ramp, worn.
  c.save();
  c.beginPath();
  c.rect(x0, ya, w, len);
  c.clip();
  const n = 3;
  const cx = (x0 + x1) / 2;
  for (let i = 0; i < n; i++) {
    const y = ya + len * (0.28 + 0.24 * i);
    const hw = w * 0.2;
    const d = Math.min(len * 0.1, 0.8 * r);
    c.strokeStyle = 'rgba(239,226,190,0.5)';
    c.lineWidth = Math.max(3, 0.26 * r);
    c.lineJoin = 'miter';
    c.beginPath();
    c.moveTo(cx - hw, y + d);
    c.lineTo(cx, y - d);
    c.lineTo(cx + hw, y + d);
    c.stroke();
  }
  c.fillStyle = 'rgba(120,32,22,0.5)';
  c.beginPath();
  for (let i = 0; i < 500; i++) c.rect(x0 + rng() * w, ya + rng() * len, 1 + rng() * 3, 1 + rng() * 2);
  c.fill();
  c.restore();
  // Where the ramp meets the flat: a dark seam, light below it.
  c.fillStyle = 'rgba(10,1,0,0.6)';
  c.fillRect(x0, yb - 1.5, w, 2.2);
  c.fillStyle = 'rgba(255,170,130,0.14)';
  c.fillRect(x0, yb + 0.6, w, 1.8);
  // The rails' inner faces rise with the ramp: a dark wedge on the left, a lit tapering one on the right.
  const wd = 1.0 * r;
  c.fillStyle = lin(c, x0, 0, x0 + wd, 0, [[0, 'rgba(0,0,0,0.75)'], [1, 'rgba(0,0,0,0)']]);
  c.beginPath();
  c.moveTo(x0, yb);
  c.lineTo(x0, ya);
  c.lineTo(x0 + wd, ya);
  c.closePath();
  c.fill();
  c.fillStyle = lin(c, x1 - wd, 0, x1, 0, [[0, 'rgba(255,225,130,0)'], [1, 'rgba(255,225,130,0.55)']]);
  c.beginPath();
  c.moveTo(x1, yb);
  c.lineTo(x1, ya);
  c.lineTo(x1 - wd, ya);
  c.closePath();
  c.fill();
  // The lip: a hard, bright aluminium edge with a white line on top.
  const t = 0.5 * r;
  c.fillStyle = lin(c, 0, ya, 0, ya + t, [[0, '#5d6165'], [0.2, '#ffffff'], [0.45, '#d2d6d9'], [1, '#7a7f83']]);
  c.fillRect(x0, ya, w, t);
  c.fillStyle = 'rgba(0,0,0,0.6)';
  c.fillRect(x0, ya + t, w, 1.6);
  c.lineWidth = 0.5;
  for (let i = 0; i < 30; i++) {
    c.strokeStyle = `rgba(${rng() < 0.5 ? '0,0,0' : '255,255,255'},${0.06 + rng() * 0.1})`;
    const y = ya + t * (0.1 + 0.8 * rng());
    const xa = x0 + rng() * w * 0.7;
    c.beginPath();
    c.moveTo(xa, y);
    c.lineTo(xa + 30 + rng() * w * 0.4, y);
    c.stroke();
  }
  // Beyond the lip it is a drop: a dark cast shadow.
  const dl = 2.4 * r;
  c.fillStyle = lin(c, 0, ya, 0, ya - dl, [[0, 'rgba(0,0,0,1)'], [0.45, 'rgba(0,0,0,0.75)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(g.bx0, ya - dl, g.bx1 - g.bx0, dl); // the whole width of the drop, so the board's near edge shades evenly
}

function paintFoulLine(c, g, rng) {
  const y = g.nearFoulY;
  const th = Math.max(4, 0.2 * g.r);
  c.save();
  c.fillStyle = 'rgba(0,0,0,0.30)';
  c.fillRect(g.x0, y - th / 2 + 1, g.x1 - g.x0, th);
  c.fillStyle = 'rgba(239,230,207,0.92)';
  c.fillRect(g.x0, y - th / 2, g.x1 - g.x0, th);
  // Wear: nibble it with cork-coloured specks, hardest in the middle.
  const cx = (g.x0 + g.x1) / 2;
  c.fillStyle = 'rgba(122,32,22,0.8)';
  c.beginPath();
  for (let i = 0; i < 700; i++) {
    const x = cx + (rng() + rng() + rng() - 1.5) * (g.x1 - g.x0) * 0.4;
    c.rect(x, y - th / 2 + rng() * th, 0.8 + rng() * 3.2, 0.7 + rng() * 1.6);
  }
  c.fill();
  c.fillStyle = 'rgba(80,60,40,0.18)';
  c.fillRect(g.x0, y - th / 2, g.x1 - g.x0, th * 0.25);
  c.restore();
}

/** The near end plate of the lane. */
function paintNearEnd(c, g) {
  const ya = g.y1;
  const h = g.L - ya;
  if (h <= 1) return;
  c.fillStyle = lin(c, 0, ya, 0, g.L, [[0, '#2b1a12'], [0.5, '#1b0f0a'], [1, '#0d0705']]);
  c.fillRect(g.x0, ya, g.x1 - g.x0, h);
  c.fillStyle = 'rgba(0,0,0,0.5)';
  c.fillRect(g.x0, ya, g.x1 - g.x0, 1.4);
}

/**
 * How a rail of width `w` is cut, from its outer edge in: enamel top, an aluminium strip, and the inner
 * face that drops to the cork (seen from the middle of the lane, so a little of it shows; its foot is
 * where the collider stands, the rail's top edge is that much further out).
 */
function railMetrics(r, w) {
  const fw = Math.min(0.4 * r, 0.24 * w);
  const sw = Math.min(0.46 * r, 0.34 * w);
  return { fw, sw, en: Math.max(1, w - fw - sw) };
}

/** A chip knocked out of the enamel: bare wood (or dark primer) with a dark outline and a bright enamel rim. */
export function paintChip(c, ex, ey, sz, inX, rng, wood) {
  const n = 7 + ((rng() * 3) | 0);
  const ht = sz * (0.9 + rng() * 1.2);
  const pts = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    const bulge = Math.sin(t * Math.PI) * sz * (k === 0 || k === n ? 0 : 0.45 + rng() * 0.6);
    pts.push([ex + inX * bulge, ey - ht / 2 + t * ht + (k === 0 || k === n ? 0 : (rng() - 0.5) * sz * 0.3)]);
  }
  const trace = () => {
    c.beginPath();
    c.moveTo(pts[0][0], pts[0][1]);
    for (let k = 1; k < pts.length - 1; k++) {
      const mx = (pts[k][0] + pts[k + 1][0]) / 2;
      const my = (pts[k][1] + pts[k + 1][1]) / 2;
      c.quadraticCurveTo(pts[k][0], pts[k][1], mx, my);
    }
    c.lineTo(pts[n][0], pts[n][1]);
    c.closePath();
  };
  // A halo of dulled enamel around the chip.
  glow(c, ex + inX * sz * 0.3, ey, sz * 1.9, ht * 0.95, [150, 104, 20], 0.38);
  trace();
  if (wood) {
    c.fillStyle = lin(c, ex, ey - ht / 2, ex, ey + ht / 2, [[0, '#d6a96d'], [0.5, '#b58246'], [1, '#8a5a2c']]);
  } else {
    c.fillStyle = '#31281d';
  }
  c.fill();
  c.save();
  c.clip();
  if (wood) {
    c.strokeStyle = 'rgba(70,38,14,0.5)';
    c.lineWidth = 0.5;
    c.beginPath();
    for (let k = 0; k < 4; k++) {
      const gy = ey - ht * 0.4 + k * ht * 0.26;
      c.moveTo(ex, gy);
      c.lineTo(ex + inX * sz * 1.6, gy + (rng() - 0.5) * 1.4);
    }
    c.stroke();
  }
  // The chip is a little below the surface: its far edge is in shadow.
  c.strokeStyle = 'rgba(30,14,2,0.55)';
  c.lineWidth = 2;
  trace();
  c.stroke();
  c.restore();
  c.strokeStyle = 'rgba(38,20,6,0.7)';
  c.lineWidth = 0.6;
  trace();
  c.stroke();
  // The enamel's pale cut edge on the side the lamp reaches.
  c.strokeStyle = 'rgba(255,240,170,0.45)';
  c.lineWidth = 0.8;
  c.beginPath();
  for (let k = 1; k < Math.ceil(pts.length / 2); k++) c.lineTo(pts[k][0], pts[k][1] - 0.7);
  c.stroke();
  // A hairline crack running off it.
  if (rng() < 0.45) {
    c.strokeStyle = 'rgba(60,36,6,0.4)';
    c.lineWidth = 0.5;
    c.beginPath();
    c.moveTo(ex + inX * sz * 0.7, ey + (rng() - 0.5) * ht);
    c.lineTo(ex + inX * sz * (1.4 + rng() * 2.2), ey + (rng() - 0.5) * ht * 2 + 6 * (rng() - 0.5));
    c.stroke();
  }
}

/** One rail: enamel top, aluminium strip with rivets, the inner face, wear and grime. */
export function paintRail(c, g, s, rng, sc) {
  const r = g.r;
  const w = s.xb - s.xa;
  const h = s.yb - s.ya;
  const dir = s.dir;
  const { fw, sw, en } = railMetrics(r, w);
  const px = 1 / sc;
  c.save();
  c.beginPath();
  c.rect(s.xa, s.ya, w, h);
  c.clip();
  // Local frame: x is the distance in from the rail's outer edge, so both rails are painted the same way.
  c.translate(dir > 0 ? s.xa : s.xb, 0);
  c.scale(dir, 1);
  const top = w - fw; // where the top ends and the face begins
  const lampOuter = dir > 0; // the left rail's outer edge faces the lamp
  const stripEnd = s.stripEnd === undefined ? s.yb : s.stripEnd;

  // Enamel top, with the outer edge rolled over: bright on the lamp side, dark away from it.
  const bw = Math.min(0.14 * r, 0.3 * en) / top;
  const body = lampOuter
    ? [[0, '#b58b14'], [bw * 0.25, '#fff2a0'], [bw, '#f6d23c'], [0.4, '#e9ba25'], [0.85, '#dcac1b'], [1, '#c99d17']]
    : [[0, '#6e4f05'], [bw * 0.3, '#a67c0c'], [bw, '#d4a418'], [0.4, '#dfb120'], [0.85, '#eac22c'], [1, '#f0cc38']];
  c.fillStyle = lin(c, 0, 0, top, 0, body);
  c.fillRect(0, s.ya, top, h);
  // A long soft sheen and the enamel's uneven tone.
  const sh = lampOuter ? en * 0.34 : en * 0.62;
  c.fillStyle = lin(c, sh - en * 0.12, 0, sh + en * 0.12, 0, [[0, 'rgba(255,255,230,0)'], [0.5, 'rgba(255,255,235,0.22)'], [1, 'rgba(255,255,230,0)']]);
  c.fillRect(sh - en * 0.12, s.ya, en * 0.24, h);
  for (let i = 0; i < h / 110; i++) {
    glow(c, rng() * top, s.ya + rng() * h, en * 0.5, 40 + rng() * 90, rng() < 0.55 ? [130, 88, 0] : [255, 235, 140], 0.05 + rng() * 0.07);
  }
  // Wear: the paint thins and goes dull along the outer edge, where hands and shoulders rub, and
  // here and there goes through to the wood in a long scuff.
  for (let i = 0; i < h / 60; i++) {
    glow(c, rng() * bw * top * 1.4, s.ya + rng() * h, 3 + rng() * 6, 20 + rng() * 60, [176, 126, 52], 0.12 + rng() * 0.16);
  }
  for (let i = 0; i < h / 170; i++) {
    const wy = s.ya + 10 + rng() * (h - 20);
    const wx = 0.5 + rng() * 3;
    const len = 14 + rng() * 40;
    const wd = 1.4 + rng() * 2.4;
    c.fillStyle = lin(c, wx, 0, wx + wd * 2, 0, [[0, 'rgba(176,128,70,0.85)'], [1, 'rgba(176,128,70,0)']]);
    c.beginPath();
    c.ellipse(wx + wd * 0.5, wy, wd * 1.6, len / 2, 0, 0, TAU);
    c.fill();
  }

  // The aluminium strip along the inner edge of the top, interrupted where a slot is cut through it.
  const sx = en;
  if (stripEnd - s.ya > 2) {
    const sy0 = s.ya;
    const sy1 = Math.min(s.yb, stripEnd);
    const sh0 = sy1 - sy0;
    c.fillStyle = 'rgba(40,26,0,0.5)';
    c.fillRect(sx - 1.8, sy0, 1.8, sh0);
    c.fillStyle = 'rgba(40,26,0,0.55)';
    c.fillRect(sx + sw, sy0, 1.4, sh0);
    const metal = lampOuter
      ? [[0, '#868a8e'], [0.12, '#eceef0'], [0.45, '#c5c9cc'], [0.85, '#a0a4a8'], [1, '#6c7074']]
      : [[0, '#6c7074'], [0.15, '#a0a4a8'], [0.55, '#c5c9cc'], [0.88, '#eceef0'], [1, '#868a8e']];
    c.fillStyle = lin(c, sx, 0, sx + sw, 0, metal);
    c.fillRect(sx, sy0, sw, sh0);
    c.lineWidth = 0.45;
    const nl = Math.max(4, Math.round(sw / 0.5));
    for (let i = 0; i < nl; i++) {
      const x = sx + (i + rng()) * (sw / nl);
      c.strokeStyle = `rgba(${rng() < 0.5 ? '0,0,0' : '255,255,255'},${0.05 + rng() * 0.13})`;
      c.beginPath();
      c.moveTo(x, sy0);
      c.lineTo(x, sy1);
      c.stroke();
    }
    // Rivets.
    const pitch = 2.6 * r;
    const rr = Math.min(0.15 * r, sw * 0.3);
    const rx = sx + sw / 2;
    for (let y = sy0 + pitch * 0.5; y < sy1 - rr * 2; y += pitch) {
      c.fillStyle = 'rgba(30,18,0,0.35)';
      c.beginPath();
      c.arc(rx, y, rr * 1.6, 0, TAU);
      c.fill();
      c.fillStyle = 'rgba(0,0,0,0.5)';
      c.beginPath();
      c.arc(rx + rr * 0.35 * dir, y + rr * 0.5, rr * 1.1, 0, TAU);
      c.fill();
      const rg = c.createRadialGradient(rx - rr * 0.35 * dir, y - rr * 0.35, 0, rx, y, rr * 1.05);
      rg.addColorStop(0, '#ffffff');
      rg.addColorStop(0.4, '#b9bdc1');
      rg.addColorStop(1, '#5a5e62');
      c.fillStyle = rg;
      c.beginPath();
      c.arc(rx, y, rr, 0, TAU);
      c.fill();
    }
    // The strip's cut end: a dark seam and a bevel.
    if (stripEnd < s.yb) {
      c.fillStyle = 'rgba(30,18,0,0.6)';
      c.fillRect(sx - 1.8, sy1 - 1.6, sw + 3.2, 1.8);
      c.fillStyle = 'rgba(255,255,255,0.4)';
      c.fillRect(sx, sy1 - 3.2, sw, 1.2);
    }
    // Scratches on the metal.
    for (let i = 0; i < sh0 / 40; i++) {
      c.strokeStyle = `rgba(${rng() < 0.6 ? '255,255,255' : '40,40,44'},${0.12 + rng() * 0.25})`;
      c.lineWidth = 0.5 + rng() * 0.6;
      const x = sx + rng() * sw;
      const y = sy0 + rng() * sh0;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + (rng() - 0.5) * 3, y + 4 + rng() * 40);
      c.stroke();
    }
  }
  // Where there is no strip the enamel runs on to the edge.
  if (stripEnd < s.yb) {
    c.fillStyle = lin(c, sx, 0, top, 0, [[0, '#e0b020'], [1, lampOuter ? '#c99d17' : '#f0cc38']]);
    c.fillRect(sx - 1.8, stripEnd, top - sx + 1.8, s.yb - stripEnd);
  }

  // The inner face: a wall dropping to the cork. In shade on the left rail, lit on the right.
  const face = lampOuter
    ? [[0, '#7e5d0b'], [0.35, '#5a4108'], [1, '#2a1b03']]
    : [[0, '#e6bd2c'], [0.5, '#c79d19'], [1, '#7e590a']];
  c.fillStyle = lin(c, top, 0, w, 0, face);
  c.fillRect(top, s.ya, fw, h);
  // The rolled top edge of the face and the dark crease where it meets the cork.
  c.fillStyle = lampOuter ? 'rgba(255,230,140,0.45)' : 'rgba(255,245,190,0.7)';
  c.fillRect(top, s.ya, 1.1, h);
  c.fillStyle = lin(c, w - fw * 0.5, 0, w, 0, [[0, 'rgba(10,4,0,0)'], [1, lampOuter ? 'rgba(10,4,0,0.6)' : 'rgba(10,4,0,0.4)']]);
  c.fillRect(w - fw * 0.5, s.ya, fw * 0.5, h);
  // Ball scuffs on the face: bare enamel gone to wood and pale streaks of rubbed paint.
  for (let i = 0; i < h / 45; i++) {
    const y = s.ya + rng() * h;
    const len = 8 + rng() * 40;
    if (rng() < 0.35) {
      glow(c, top + fw * (0.4 + 0.4 * rng()), y, fw * 0.35, len * 0.35, lampOuter ? [150, 104, 48] : [190, 140, 66], 0.5 + rng() * 0.3);
    } else {
      c.strokeStyle = `rgba(255,230,150,${0.14 + rng() * 0.2})`;
      c.lineWidth = 0.6;
      c.beginPath();
      c.moveTo(top + fw * rng(), y);
      c.lineTo(top + fw * rng(), y + len);
      c.stroke();
    }
  }

  // Grime: soot in the groove along the strip, in the crease, at the ends and in the corners.
  c.fillStyle = lin(c, sx - 5, 0, sx, 0, [[0, 'rgba(50,30,0,0)'], [1, 'rgba(50,30,0,0.32)']]);
  c.fillRect(sx - 5, s.ya, 5, h);
  c.fillStyle = lin(c, 0, s.ya, 0, s.ya + 0.55 * r, [[0, 'rgba(40,24,0,0.5)'], [1, 'rgba(40,24,0,0)']]);
  c.fillRect(0, s.ya, w, 0.55 * r);
  c.fillStyle = lin(c, 0, s.yb - 0.5 * r, 0, s.yb, [[0, 'rgba(40,24,0,0)'], [1, 'rgba(40,24,0,0.45)']]);
  c.fillRect(0, s.yb - 0.5 * r, w, 0.5 * r);
  for (let i = 0; i < h / 90; i++) {
    glow(c, top + fw * rng(), s.ya + rng() * h, fw * 1.2, 20 + rng() * 50, [30, 16, 0], 0.18 + rng() * 0.18);
  }
  c.fillStyle = 'rgba(44,28,4,0.4)';
  c.beginPath();
  for (let i = 0; i < h * 0.9; i++) {
    const near = rng() < 0.5;
    const x = near ? rng() * bw * top * 1.6 : sx - 6 + rng() * 6;
    c.rect(x, s.ya + rng() * h, 0.8 + rng() * 1.2, 0.8 + rng() * 1.2);
  }
  c.fill();
  // The outer edge's dark line, where the cabinet ends.
  c.fillStyle = 'rgba(30,18,0,0.55)';
  c.fillRect(0, s.ya, Math.max(1, px * 1.4), h);

  // Chips: along the outer edge mostly, the foot of the face, and the groove by the strip.
  const nChip = Math.round(h / 40);
  for (let i = 0; i < nChip; i++) {
    const k = rng();
    const sz = (0.06 + rng() * 0.17) * r;
    const ey = s.ya + 8 + rng() * (h - 16);
    const wood = rng() < 0.72;
    if (k < 0.7) paintChip(c, 0, ey, sz, 1, rng, wood);
    else if (k < 0.88) paintChip(c, w, ey, sz * 0.55, -1, rng, wood);
    else paintChip(c, sx - 1.6, ey, sz * 0.7, -1, rng, wood);
  }
  c.restore();
}

/** Yellow enamel rails with an aluminium strip, rivets, chips and scuffs, and their shadows on the cork. */
function paintRails(c, g, Lo, rng, sc) {
  const r = g.r;
  const W = g.W;
  const top = g.glassY - Lo.nbB;
  const segs = [];
  if (Lo.sideW > 2) {
    segs.push({ xa: 0, xb: Lo.sideW, ya: top, yb: g.lipY, dir: 1 });
    segs.push({ xa: W - Lo.sideW, xb: W, ya: top, yb: g.lipY, dir: -1 });
  }
  segs.push({ xa: 0, xb: g.x0, ya: g.lipY, yb: g.L, dir: 1 });
  // The ball return is cut through the right rail, so its strip stops short of the slot.
  segs.push({ xa: g.x1, xb: W, ya: g.lipY, yb: g.L, dir: -1, stripEnd: g.chute.y0 - 0.9 * r });
  for (const s of segs) paintRail(c, g, s, rng, sc);
  // The rails' ends where the wide rail stops short of the side panel.
  if (Lo.sideW > 2) {
    for (const s of [{ xa: Lo.sideW, xb: g.x0 }, { xa: g.x1, xb: W - Lo.sideW }]) {
      c.fillStyle = lin(c, 0, g.lipY, 0, g.lipY + 0.3 * r, [[0, 'rgba(0,0,0,0.65)'], [1, 'rgba(0,0,0,0)']]);
      c.fillRect(s.xa, g.lipY, s.xb - s.xa, 0.3 * r);
    }
  }
  // The rails stand above the cork and the lamp is on the left: the left rail throws a soft shadow across
  // the lane edge, the right one only darkens its foot. The near end of each rail is a dark edge.
  const sh = 0.95 * r;
  const ya = g.lipY;
  c.fillStyle = lin(c, g.x0, 0, g.x0 + sh, 0, [[0, 'rgba(0,0,0,0.5)'], [0.35, 'rgba(0,0,0,0.26)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(g.x0, ya, sh, g.L - ya);
  c.fillStyle = lin(c, g.x1 - 0.3 * r, 0, g.x1, 0, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.3)']]);
  c.fillRect(g.x1 - 0.3 * r, ya, 0.3 * r, g.L - ya);
  c.fillStyle = lin(c, 0, g.L - 0.35 * r, 0, g.L, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.6)']]);
  c.fillRect(0, g.L - 0.35 * r, g.x0, 0.35 * r);
  c.fillRect(g.x1, g.L - 0.35 * r, W - g.x1, 0.35 * r);
}

/** The small red arched plate on the left rail, set into the enamel, with our own wording. */
function paintPlate(c, g, rng) {
  const r = g.r;
  const { fw, sw, en } = railMetrics(r, g.x0);
  const pw = Math.min(0.8 * en, 100);
  const ph = pw * 1.32;
  const cx = en / 2;
  const cy = g.rampBaseY + 0.42 * (g.nearFoulY - g.rampBaseY);
  const x = cx - pw / 2;
  const y = cy - ph / 2;
  const arch = pw / 2;
  const path = (ins) => {
    c.beginPath();
    c.moveTo(x + ins, y + ph - ins);
    c.lineTo(x + ins, y + arch);
    c.arc(cx, y + arch, arch - ins, Math.PI, 0);
    c.lineTo(x + pw - ins, y + ph - ins);
    c.closePath();
  };
  c.save();
  // The recess: the enamel's cut edge catches the lamp along the bottom and right, and the opening is dark.
  c.strokeStyle = 'rgba(255,240,170,0.65)';
  c.lineWidth = 1.6;
  c.save();
  c.translate(0.9, 1.3);
  path(-2.2);
  c.stroke();
  c.restore();
  c.fillStyle = 'rgba(30,18,0,0.75)';
  path(-2.2);
  c.fill();
  // Plate: dark red enamel, pale stripe, paint wear.
  c.fillStyle = lin(c, x, y, x + pw, y + ph, [[0, '#a02d22'], [0.5, '#7a1b16'], [1, '#5d130f']]);
  path(0);
  c.fill();
  c.save();
  path(0);
  c.clip();
  for (let i = 0; i < 18; i++) glow(c, x + rng() * pw, y + rng() * ph, 8 + rng() * 18, 8 + rng() * 14, rng() < 0.5 ? [20, 4, 2] : [220, 120, 90], 0.12 + rng() * 0.1);
  // The wall of the recess shades the top and left edges of the plate.
  c.strokeStyle = 'rgba(0,0,0,0.5)';
  c.lineWidth = 3.4;
  c.save();
  c.translate(1.5, 2.1);
  path(0);
  c.stroke();
  c.restore();
  c.restore();
  c.strokeStyle = 'rgba(255,225,190,0.55)';
  c.lineWidth = 1.1;
  path(0.05 * pw);
  c.stroke();
  c.strokeStyle = 'rgba(0,0,0,0.55)';
  c.lineWidth = 1;
  path(0);
  c.stroke();
  // Wording.
  const lines = ['NINE', 'BALLS', 'ROLL TO', 'THE HIGH', 'RINGS'];
  const sizes = [0.2, 0.26, 0.135, 0.135, 0.19];
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  let yy = y + pw * 0.3;
  for (let i = 0; i < lines.length; i++) {
    const fs = pw * sizes[i];
    c.font = `bold ${fs}px ${FONT.plate}`;
    c.fillStyle = 'rgba(0,0,0,0.45)';
    c.fillText(lines[i], cx + 0.6, yy + 0.8);
    c.fillStyle = '#eadcc0';
    c.fillText(lines[i], cx, yy);
    if (i + 1 < lines.length) yy += ((fs + pw * sizes[i + 1]) / 2) * 1.24;
  }
  // Screws.
  for (const [sx, sy] of [[x + pw * 0.14, y + ph - pw * 0.1], [x + pw * 0.86, y + ph - pw * 0.1], [cx, y + pw * 0.1]]) {
    c.fillStyle = 'rgba(0,0,0,0.4)';
    c.beginPath();
    c.arc(sx + 0.8, sy + 1, pw * 0.045, 0, TAU);
    c.fill();
    const sg = c.createRadialGradient(sx - 0.8, sy - 0.8, 0, sx, sy, pw * 0.05);
    sg.addColorStop(0, '#f4f4f4');
    sg.addColorStop(1, '#6c7074');
    c.fillStyle = sg;
    c.beginPath();
    c.arc(sx, sy, pw * 0.045, 0, TAU);
    c.fill();
    c.strokeStyle = 'rgba(0,0,0,0.6)';
    c.lineWidth = 0.8;
    c.beginPath();
    c.moveTo(sx - pw * 0.03, sy + pw * 0.01);
    c.lineTo(sx + pw * 0.03, sy - pw * 0.01);
    c.stroke();
  }
  c.restore();
}

/** The ball return slot in the right rail with its steel cover and lever. */
function paintChute(c, g, rng) {
  const ch = g.chute;
  const r = g.r;
  const x = ch.x - ch.w / 2;
  const y = ch.y0;
  const w = ch.w;
  const h = ch.y1 - ch.y0;
  c.save();
  // The slot is cut down into the rail and lined with aluminium. The lining's top edge catches the lamp
  // on the right and along the bottom; on the left and along the top it is in its own shade.
  c.fillStyle = lin(c, x - 6, y - 6, x + w + 6, y + h + 6, [[0, 'rgba(30,18,0,0.7)'], [0.5, 'rgba(40,25,0,0.4)'], [1, 'rgba(255,240,170,0.6)']]);
  roundRectPath(c, x - 6, y - 6, w + 12, h + 12, 0.5 * r);
  c.fill();
  c.fillStyle = lin(c, x - 4.5, y, x + w + 4.5, y, [[0, '#6c7074'], [0.15, '#b9bdc1'], [0.8, '#e2e4e6'], [1, '#f4f5f6']]);
  roundRectPath(c, x - 4.5, y - 4.5, w + 9, h + 9, 0.45 * r);
  c.fill();
  // The lining dips: a thin dark line where it drops into the slot.
  c.strokeStyle = 'rgba(20,12,4,0.8)';
  c.lineWidth = 1.2;
  roundRectPath(c, x - 0.6, y - 0.6, w + 1.2, h + 1.2, 0.39 * r);
  c.stroke();
  // Inside: dark stained wood, a long way down.
  c.save();
  roundRectPath(c, x, y, w, h, 0.38 * r);
  c.clip();
  c.fillStyle = '#160a05';
  c.fillRect(x, y, w, h);
  c.fillStyle = lin(c, x, 0, x + w, 0, [[0, '#1d0f08'], [0.5, '#2a160b'], [1, '#331b0e']]);
  c.fillRect(x, y, w, h);
  for (let i = 0; i < 36; i++) {
    c.strokeStyle = `rgba(${rng() < 0.5 ? '90,50,26' : '4,1,0'},${0.15 + rng() * 0.3})`;
    c.lineWidth = 0.5 + rng() * 1.2;
    const gx = x + rng() * w;
    c.beginPath();
    c.moveTo(gx, y);
    c.lineTo(gx + (rng() - 0.5) * 4, y + h);
    c.stroke();
  }
  // The right wall, the one that faces the lamp and the player, shows its lit face; the slot's far end
  // drops away into shadow, and the lip on the left and top throws a shadow across the floor.
  c.fillStyle = lin(c, x + w - 0.42 * r, 0, x + w, 0, [[0, 'rgba(190,120,60,0)'], [0.6, 'rgba(190,120,60,0.30)'], [1, 'rgba(230,160,90,0.5)']]);
  c.fillRect(x + w - 0.42 * r, y, 0.42 * r, h);
  c.fillStyle = lin(c, x, 0, x + 0.45 * r, 0, [[0, 'rgba(0,0,0,0.65)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(x, y, 0.45 * r, h);
  c.fillStyle = lin(c, 0, y, 0, y + 1.1 * r, [[0, 'rgba(0,0,0,0.75)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(x, y, w, 1.1 * r);
  c.restore();
  // Screws in the lining at the far end.
  for (const sx of [x - 2.2, x + w + 2.2]) {
    const sy = y + 0.5 * r;
    c.fillStyle = 'rgba(0,0,0,0.4)';
    c.beginPath();
    c.arc(sx + 0.6, sy + 0.8, 0.07 * r, 0, TAU);
    c.fill();
    c.fillStyle = '#c4c7ca';
    c.beginPath();
    c.arc(sx, sy, 0.06 * r, 0, TAU);
    c.fill();
  }
  // The steel cover at the near end with a small lever.
  const cy0 = ch.y1 - 0.15 * r;
  const cy1 = g.L - 3;
  const cw = w + 0.9 * r;
  const cx0 = ch.x - cw / 2;
  if (cy1 - cy0 > 6) {
    c.fillStyle = 'rgba(0,0,0,0.55)';
    roundRectPath(c, cx0 + 1.5, cy0 + 2.2, cw, cy1 - cy0, 0.2 * r);
    c.fill();
    c.fillStyle = lin(c, cx0, cy0, cx0 + cw, cy1, [[0, '#d7dadc'], [0.35, '#a4a9ad'], [0.7, '#c7cbce'], [1, '#868b90']]);
    roundRectPath(c, cx0, cy0, cw, cy1 - cy0, 0.2 * r);
    c.fill();
    c.save();
    roundRectPath(c, cx0, cy0, cw, cy1 - cy0, 0.2 * r);
    c.clip();
    c.lineWidth = 0.5;
    for (let i = 0; i < 70; i++) {
      c.strokeStyle = `rgba(${rng() < 0.5 ? '0,0,0' : '255,255,255'},${0.05 + rng() * 0.12})`;
      const yy = cy0 + rng() * (cy1 - cy0);
      c.beginPath();
      c.moveTo(cx0, yy);
      c.lineTo(cx0 + cw, yy + (rng() - 0.5) * 1.5);
      c.stroke();
    }
    c.restore();
    c.strokeStyle = 'rgba(0,0,0,0.5)';
    c.lineWidth = 1;
    roundRectPath(c, cx0, cy0, cw, cy1 - cy0, 0.2 * r);
    c.stroke();
    // Lever: a short chrome arm on a pivot, with a dark knob.
    const px = ch.x - cw * 0.18;
    const py = (cy0 + cy1) / 2;
    c.fillStyle = 'rgba(0,0,0,0.45)';
    c.beginPath();
    c.arc(px + 1.5, py + 2, 0.17 * r, 0, TAU);
    c.fill();
    c.save();
    c.translate(px, py);
    c.rotate(-0.5);
    c.fillStyle = lin(c, 0, -0.06 * r, 0, 0.06 * r, [[0, '#f2f3f4'], [1, '#7a7e82']]);
    roundRectPath(c, -0.06 * r, -0.55 * r, 0.12 * r, 0.6 * r, 0.05 * r);
    c.fill();
    const kg = c.createRadialGradient(-0.05 * r, -0.62 * r, 0, 0, -0.58 * r, 0.14 * r);
    kg.addColorStop(0, '#6a6e72');
    kg.addColorStop(0.4, '#22201e');
    kg.addColorStop(1, '#0a0908');
    c.fillStyle = kg;
    c.beginPath();
    c.arc(0, -0.58 * r, 0.12 * r, 0, TAU);
    c.fill();
    c.restore();
    const pg = c.createRadialGradient(px - 1, py - 1, 0, px, py, 0.13 * r);
    pg.addColorStop(0, '#ffffff');
    pg.addColorStop(1, '#5a5e62');
    c.fillStyle = pg;
    c.beginPath();
    c.arc(px, py, 0.11 * r, 0, TAU);
    c.fill();
    // Two screws.
    for (const sx of [cx0 + cw * 0.14, cx0 + cw * 0.86]) {
      const sy = cy1 - 0.2 * r;
      c.fillStyle = '#6c7074';
      c.beginPath();
      c.arc(sx, sy, 0.07 * r, 0, TAU);
      c.fill();
    }
  }
  c.restore();
}

// ---------------------------------------------------------------- the coin plate, the lever, the dime

/** Lane-unit boxes of the two plates on the left rail. They sit over the strip, which runs on under them. */
function railPartsOf(g) {
  const r = g.r;
  const hw = 1.25 * r; // the enamel top is 2.93 r wide; this leaves a hair before the rolled edge of the face
  const dishR = g.coin.r * 1.14;
  const coin = { x: g.slot.x - hw, w: 2 * hw, y: g.slot.y - 2.0 * r, dishR };
  coin.h = g.coin.y + dishR + 0.2 * r - coin.y;
  const lever = { x: coin.x, w: coin.w, y: g.lever.y0 - g.lever.r - 0.2 * r };
  lever.h = Math.max(1, g.L - 0.2 * r - lever.y);
  return { coin, lever };
}

/** A slotted screw head: dark seat, domed head with a lit upper left, a slot at a chance angle, a little grime. */
export function paintScrew(c, x, y, rad, rng) {
  c.fillStyle = 'rgba(20,16,10,0.4)';
  c.beginPath();
  c.arc(x, y, rad * 1.45, 0, TAU);
  c.fill();
  c.fillStyle = 'rgba(0,0,0,0.5)';
  c.beginPath();
  c.arc(x + rad * 0.2, y + rad * 0.28, rad * 1.1, 0, TAU);
  c.fill();
  const sg = c.createRadialGradient(x - rad * 0.35, y - rad * 0.4, 0, x, y, rad * 1.05);
  sg.addColorStop(0, '#ffffff');
  sg.addColorStop(0.45, '#bcc0c4');
  sg.addColorStop(1, '#5a5e62');
  c.fillStyle = sg;
  c.beginPath();
  c.arc(x, y, rad, 0, TAU);
  c.fill();
  const a = rng() * Math.PI;
  const dx = Math.cos(a) * rad * 0.85;
  const dy = Math.sin(a) * rad * 0.85;
  c.strokeStyle = 'rgba(10,8,6,0.8)';
  c.lineWidth = Math.max(0.7, rad * 0.26);
  c.beginPath();
  c.moveTo(x - dx, y - dy);
  c.lineTo(x + dx, y + dy);
  c.stroke();
  c.strokeStyle = 'rgba(255,255,255,0.45)';
  c.lineWidth = Math.max(0.4, rad * 0.1);
  c.beginPath();
  c.moveTo(x - dx + 0.5, y - dy + 0.7);
  c.lineTo(x + dx + 0.5, y + dy + 0.7);
  c.stroke();
}

/** Stamped lettering: a dark ink with a pale lip along the bottom and right where the die pressed it in. */
function stampText(c, text, cx, cy, size, maxW, ink, track) {
  c.textAlign = 'left';
  c.textBaseline = 'middle';
  c.font = `bold ${size}px ${FONT.plate}`;
  let w = spacedWidth(c, text, size * track);
  if (w > maxW) {
    size *= maxW / w;
    c.font = `bold ${size}px ${FONT.plate}`;
    w = spacedWidth(c, text, size * track);
  }
  const x = cx - w / 2;
  c.fillStyle = 'rgba(255,255,255,0.8)';
  spaced(c, text, x + 0.7, cy + 0.9, size * track, false);
  c.fillStyle = ink;
  spaced(c, text, x, cy, size * track, false);
}

/** A stamped aluminium plate, bolted on: shadow on the enamel, bevelled edge, brushed face, scratches, grime. */
export function paintAlloyPlate(c, g, x, y, w, h, rng) {
  const r = g.r;
  const rad = 0.22 * r;
  // Dirt packed into the gap round the plate, then the shadow it throws down and to the right.
  for (let i = 0; i < 3; i++) {
    c.strokeStyle = 'rgba(40,24,0,0.17)';
    c.lineWidth = 1 + i * 1.6;
    roundRectPath(c, x - i * 0.8, y - i * 0.8, w + i * 1.6, h + i * 1.6, rad + i);
    c.stroke();
  }
  c.fillStyle = 'rgba(20,10,0,0.28)';
  roundRectPath(c, x + 3.4, y + 4.2, w, h, rad);
  c.fill();
  c.fillStyle = 'rgba(20,10,0,0.45)';
  roundRectPath(c, x + 1.8, y + 2.4, w, h, rad);
  c.fill();
  // The rolled border.
  c.fillStyle = lin(c, x, y, x + w, y + h, [[0, '#f4f5f6'], [0.3, '#cdd1d4'], [0.7, '#a1a6aa'], [1, '#6f7479']]);
  roundRectPath(c, x, y, w, h, rad);
  c.fill();
  c.strokeStyle = 'rgba(0,0,0,0.55)';
  c.lineWidth = 0.9;
  roundRectPath(c, x, y, w, h, rad);
  c.stroke();
  // The pressed-in field: a dark line on its top and left, a light one along its bottom and right.
  const b = 0.1 * r;
  c.fillStyle = lin(c, x, y, x + w * 0.8, y + h, [[0, '#bec3c7'], [0.5, '#d2d6d9'], [1, '#a6abaf']]);
  roundRectPath(c, x + b, y + b, w - 2 * b, h - 2 * b, rad * 0.6);
  c.fill();
  c.save();
  roundRectPath(c, x + b, y + b, w - 2 * b, h - 2 * b, rad * 0.6);
  c.clip();
  // Brushed grain and the long soft sheen of the lamp.
  c.lineWidth = 0.5;
  for (let i = 0; i < h / 1.6; i++) {
    c.strokeStyle = `rgba(${rng() < 0.5 ? '0,0,0' : '255,255,255'},${0.03 + rng() * 0.08})`;
    const yy = y + rng() * h;
    c.beginPath();
    c.moveTo(x + b, yy);
    c.lineTo(x + w - b, yy + (rng() - 0.5) * 1.2);
    c.stroke();
  }
  c.fillStyle = lin(c, x, y, x + w * 0.9, y + h * 0.5, [[0, 'rgba(255,255,255,0.0)'], [0.25, 'rgba(255,255,255,0.3)'], [0.5, 'rgba(255,255,255,0)']]);
  c.fillRect(x, y, w, h);
  // Wear: dull patches, the odd bright scratch and dark pit, soot gathered in the corners.
  for (let i = 0; i < 9; i++) glow(c, x + rng() * w, y + rng() * h, 6 + rng() * 14, 5 + rng() * 12, rng() < 0.6 ? [70, 66, 58] : [255, 255, 250], 0.1 + rng() * 0.1);
  for (let i = 0; i < h / 7; i++) {
    c.strokeStyle = `rgba(${rng() < 0.55 ? '255,255,255' : '40,40,44'},${0.2 + rng() * 0.35})`;
    c.lineWidth = 0.4 + rng() * 0.5;
    const sx = x + rng() * w;
    const sy = y + rng() * h;
    c.beginPath();
    c.moveTo(sx, sy);
    c.lineTo(sx + (rng() - 0.5) * 16, sy + (rng() - 0.5) * 6);
    c.stroke();
  }
  c.fillStyle = 'rgba(30,26,22,0.35)';
  c.beginPath();
  for (let i = 0; i < w * h / 90; i++) c.rect(x + rng() * w, y + rng() * h, 0.5 + rng() * 0.8, 0.5 + rng() * 0.8);
  c.fill();
  for (const [gx, gy] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) glow(c, gx, gy, 0.7 * r, 0.7 * r, [30, 22, 10], 0.32);
  c.restore();
  c.save();
  c.strokeStyle = 'rgba(255,255,255,0.7)';
  c.lineWidth = 1.2;
  c.translate(0.9, 1.1);
  roundRectPath(c, x + b, y + b, w - 2 * b, h - 2 * b, rad * 0.6);
  c.stroke();
  c.restore();
  c.strokeStyle = 'rgba(0,0,0,0.5)';
  c.lineWidth = 1.2;
  roundRectPath(c, x + b, y + b, w - 2 * b, h - 2 * b, rad * 0.6);
  c.stroke();
  // Four screws, slots at any angle.
  const inset = 0.32 * r;
  for (const [sx, sy] of [[x + inset, y + inset], [x + w - inset, y + inset], [x + inset, y + h - inset], [x + w - inset, y + h - inset]]) {
    paintScrew(c, sx, sy, 0.1 * r, rng);
  }
}

/** The coin plate: lettering, a slit in a lipped surround, grime round it, and a dish where the dime waits. */
function paintCoinPlate(c, g, rng) {
  const r = g.r;
  const s = g.slot;
  const co = g.coin;
  const P = railPartsOf(g).coin;
  paintAlloyPlate(c, g, P.x, P.y, P.w, P.h, rng);
  c.save();
  roundRectPath(c, P.x, P.y, P.w, P.h, 0.22 * r);
  c.clip();
  stampText(c, '10¢', s.x, P.y + 0.8 * r, 0.64 * r, 1.9 * r, 'rgba(34,26,18,0.92)', 0.04);
  // Soot and thumb grease round the slit, and a brown stain run down from it.
  glow(c, s.x, s.y, 0.95 * r, 1.45 * r, [34, 24, 14], 0.42);
  glow(c, s.x + 0.1 * r, s.y + 1.4 * r, 0.3 * r, 0.9 * r, [120, 70, 30], 0.16);
  c.restore();
  // The surround: a raised lip, lit on its upper left, with the slit cut through its middle.
  const ew = s.w + 0.56 * r;
  const eh = s.h + 0.56 * r;
  const ex = s.x - ew / 2;
  const ey = s.y - eh / 2;
  c.fillStyle = 'rgba(10,8,4,0.5)';
  roundRectPath(c, ex + 1.6, ey + 2.2, ew, eh, ew * 0.5);
  c.fill();
  c.fillStyle = lin(c, ex, ey, ex + ew, ey + eh, [[0, '#f6f7f8'], [0.4, '#b4b9bd'], [1, '#5f6469']]);
  roundRectPath(c, ex, ey, ew, eh, ew * 0.5);
  c.fill();
  c.strokeStyle = 'rgba(0,0,0,0.55)';
  c.lineWidth = 0.9;
  roundRectPath(c, ex, ey, ew, eh, ew * 0.5);
  c.stroke();
  // The throat, sloping into the dark: its lower right wall faces the lamp and shows a thin lit edge.
  const tw = s.w + 0.28 * r;
  const th = s.h + 0.28 * r;
  c.fillStyle = lin(c, s.x - tw / 2, 0, s.x + tw / 2, 0, [[0, '#2a2c2f'], [0.5, '#6e7378'], [1, '#aeb3b7']]);
  roundRectPath(c, s.x - tw / 2, s.y - th / 2, tw, th, tw / 2);
  c.fill();
  c.fillStyle = '#020202';
  roundRectPath(c, s.x - s.w / 2, s.y - s.h / 2, s.w, s.h, s.w / 2);
  c.fill();
  c.save();
  roundRectPath(c, s.x - s.w / 2, s.y - s.h / 2, s.w, s.h, s.w / 2);
  c.clip();
  c.fillStyle = lin(c, s.x - s.w / 2, 0, s.x + s.w / 2, 0, [[0, 'rgba(0,0,0,0)'], [0.75, 'rgba(0,0,0,0)'], [1, 'rgba(150,120,90,0.55)']]);
  c.fillRect(s.x - s.w / 2, s.y - s.h / 2, s.w, s.h);
  c.fillStyle = lin(c, 0, s.y - s.h / 2, 0, s.y - s.h / 2 + 0.5 * r, [[0, 'rgba(0,0,0,0.9)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(s.x - s.w / 2, s.y - s.h / 2, s.w, 0.5 * r);
  c.restore();
  // Nicks in the lip where a thousand dimes missed.
  c.strokeStyle = 'rgba(255,255,255,0.7)';
  c.lineWidth = 0.5;
  for (let i = 0; i < 6; i++) {
    const a = rng() * TAU;
    const px = s.x + Math.cos(a) * ew * 0.4;
    const py = s.y + Math.sin(a) * eh * 0.42;
    c.beginPath();
    c.moveTo(px, py);
    c.lineTo(px + (rng() - 0.5) * 3, py + (rng() - 0.5) * 3);
    c.stroke();
  }
  // The word under the slit.
  const dishTop = co.y - P.dishR;
  stampText(c, 'COIN', s.x, (s.y + eh / 2 + dishTop - 0.12 * r) / 2, 0.26 * r, 1.6 * r, 'rgba(34,26,18,0.9)', 0.18);
  // The dish: a rim standing up, a floor that curves down, shaded on its upper left wall and lit on the lower right.
  const R = P.dishR;
  c.fillStyle = 'rgba(10,8,4,0.45)';
  c.beginPath();
  c.arc(co.x + 1.7, co.y + 2.3, R + 0.13 * r, 0, TAU);
  c.fill();
  c.fillStyle = lin(c, co.x - R, co.y - R, co.x + R, co.y + R, [[0, '#f6f7f8'], [0.45, '#b9bec2'], [1, '#6b7075']]);
  c.beginPath();
  c.arc(co.x, co.y, R + 0.12 * r, 0, TAU);
  c.fill();
  c.strokeStyle = 'rgba(0,0,0,0.5)';
  c.lineWidth = 0.8;
  c.stroke();
  c.fillStyle = lin(c, co.x - R, co.y - R, co.x + R, co.y + R, [[0, '#3e4246'], [0.5, '#80858a'], [1, '#d0d4d7']]);
  c.beginPath();
  c.arc(co.x, co.y, R, 0, TAU);
  c.fill();
  c.save();
  c.beginPath();
  c.arc(co.x, co.y, R, 0, TAU);
  c.clip();
  glow(c, co.x - 0.3 * R, co.y - 0.35 * R, R, R, [0, 0, 0], 0.4);
  // A ring where the dime has polished the floor, and its scratches.
  c.strokeStyle = 'rgba(255,255,255,0.3)';
  c.lineWidth = 1.2;
  c.beginPath();
  c.arc(co.x, co.y, co.r * 1.04, 0, TAU);
  c.stroke();
  for (let i = 0; i < 16; i++) {
    c.strokeStyle = `rgba(${rng() < 0.6 ? '255,255,255' : '20,20,24'},${0.15 + rng() * 0.3})`;
    c.lineWidth = 0.4 + rng() * 0.4;
    const a = rng() * TAU;
    const d = rng() * R * 0.9;
    const px = co.x + Math.cos(a) * d;
    const py = co.y + Math.sin(a) * d;
    c.beginPath();
    c.moveTo(px, py);
    c.lineTo(px + (rng() - 0.5) * 12, py + (rng() - 0.5) * 12);
    c.stroke();
  }
  glow(c, co.x - 0.6 * R, co.y + 0.5 * R, 0.5 * R, 0.4 * R, [20, 14, 8], 0.4);
  c.restore();
  c.strokeStyle = 'rgba(0,0,0,0.6)';
  c.lineWidth = 1.1;
  c.beginPath();
  c.arc(co.x, co.y, R, Math.PI * 0.75, Math.PI * 1.75);
  c.stroke();
  c.strokeStyle = 'rgba(255,255,255,0.65)';
  c.beginPath();
  c.arc(co.x, co.y, R, -Math.PI * 0.25, Math.PI * 0.75);
  c.stroke();
}

/** The lever's plate: a slotted track from rest to the pulled end, tick marks and our own few words. */
function paintLeverPlate(c, g, rng) {
  const r = g.r;
  const lv = g.lever;
  const P = railPartsOf(g).lever;
  paintAlloyPlate(c, g, P.x, P.y, P.w, P.h, rng);
  // The track: a long slot with a lipped edge. The carriage runs in it, 0.5 r below the knob.
  const tw = 0.42 * r;
  const ty0 = lv.y0 - 0.3 * r;
  const ty1 = lv.y1 + 0.6 * r;
  const tx = lv.x - tw / 2;
  c.fillStyle = 'rgba(10,8,4,0.4)';
  roundRectPath(c, tx - 0.1 * r + 1.4, ty0 - 0.1 * r + 1.8, tw + 0.2 * r, ty1 - ty0 + 0.2 * r, tw * 0.7);
  c.fill();
  c.fillStyle = lin(c, tx - 0.1 * r, ty0, tx + tw + 0.1 * r, ty1, [[0, '#f6f7f8'], [0.4, '#b4b9bd'], [1, '#5f6469']]);
  roundRectPath(c, tx - 0.1 * r, ty0 - 0.1 * r, tw + 0.2 * r, ty1 - ty0 + 0.2 * r, tw * 0.7);
  c.fill();
  c.strokeStyle = 'rgba(0,0,0,0.55)';
  c.lineWidth = 0.8;
  c.stroke();
  c.fillStyle = '#030303';
  roundRectPath(c, tx, ty0, tw, ty1 - ty0, tw * 0.5);
  c.fill();
  c.save();
  roundRectPath(c, tx, ty0, tw, ty1 - ty0, tw * 0.5);
  c.clip();
  c.fillStyle = lin(c, tx, 0, tx + tw, 0, [[0, 'rgba(0,0,0,0)'], [0.7, 'rgba(0,0,0,0)'], [1, 'rgba(160,130,100,0.5)']]);
  c.fillRect(tx, ty0, tw, ty1 - ty0);
  // Old grease, a dull streak down the floor of the slot.
  c.fillStyle = 'rgba(90,60,25,0.25)';
  c.fillRect(tx + tw * 0.3, ty0, tw * 0.25, ty1 - ty0);
  c.restore();
  // Tick marks either side, beyond the knob's reach, and a grease stain where a hand rests.
  c.lineWidth = 1;
  for (let i = 0; i < 4; i++) {
    const yy = lv.y0 + (i / 3) * (lv.y1 - lv.y0);
    for (const sd of [-1, 1]) {
      c.strokeStyle = 'rgba(255,255,255,0.75)';
      c.beginPath();
      c.moveTo(lv.x + sd * 0.83 * r + 0.5, yy + 0.9);
      c.lineTo(lv.x + sd * 1.02 * r + 0.5, yy + 0.9);
      c.stroke();
      c.strokeStyle = 'rgba(34,26,18,0.9)';
      c.beginPath();
      c.moveTo(lv.x + sd * 0.83 * r, yy);
      c.lineTo(lv.x + sd * 1.02 * r, yy);
      c.stroke();
    }
  }
  glow(c, lv.x - 0.3 * r, lv.y0 + 0.4 * (lv.y1 - lv.y0), 0.8 * r, 1.4 * r, [60, 40, 16], 0.14);
  // The words, under the pulled end of the track, where the knob never covers them.
  const wy = lv.y1 + lv.r + 0.6 * r;
  stampText(c, 'PULL FOR', lv.x, wy, 0.27 * r, 1.55 * r, 'rgba(120,28,20,0.95)', 0.1);
  stampText(c, 'NINE BALLS', lv.x, wy + 0.36 * r, 0.27 * r, 1.55 * r, 'rgba(120,28,20,0.95)', 0.1);
}

/** Chips in the enamel along the rail's outer edge by the two plates (the plates cover only the middle). */
function paintPlateChips(c, g, rng) {
  const P = railPartsOf(g);
  const r = g.r;
  const ya = P.coin.y - 0.4 * r;
  const yb = g.L - 0.3 * r;
  for (let i = 0; i < 5; i++) {
    const ey = ya + rng() * (yb - ya);
    paintChip(c, 0, ey, (0.07 + rng() * 0.13) * r, 1, rng, rng() < 0.7);
  }
}

// The dime and the knob are sprites, baked with the machine and drawn each frame.

/** Our own dime, centred on the origin: radius R, milled rim, a ring of nine domes round a raised 10. */
function paintDime(c, R, rng) {
  const lit = -0.75 * Math.PI; // the lamp is up and to the left
  c.fillStyle = lin(c, -R, -R, R, R, [[0, '#ffffff'], [0.35, '#dfe2e5'], [0.75, '#a9aeb3'], [1, '#6e7378']]);
  c.beginPath();
  c.arc(0, 0, R, 0, TAU);
  c.fill();
  // Milled rim: short ticks, bright on the lamp side and dark away from it.
  const N = Math.max(40, Math.round(R * 3));
  c.lineWidth = Math.max(0.5, (TAU * R * 0.95) / N * 0.45);
  for (let i = 0; i < N; i++) {
    const a = (i / N) * TAU;
    const k = Math.cos(a - lit);
    c.strokeStyle = k > 0 ? `rgba(255,255,255,${0.1 + 0.55 * k})` : `rgba(18,20,24,${0.1 + 0.5 * -k})`;
    c.beginPath();
    c.moveTo(Math.cos(a) * R * 0.9, Math.sin(a) * R * 0.9);
    c.lineTo(Math.cos(a) * R * 0.99, Math.sin(a) * R * 0.99);
    c.stroke();
  }
  // The raised lip inside the milling.
  c.lineWidth = Math.max(0.6, R * 0.05);
  c.strokeStyle = 'rgba(255,255,255,0.85)';
  c.beginPath();
  c.arc(0, 0, R * 0.87, 0.75 * Math.PI, 1.75 * Math.PI);
  c.stroke();
  c.strokeStyle = 'rgba(30,32,36,0.65)';
  c.beginPath();
  c.arc(0, 0, R * 0.87, -0.25 * Math.PI, 0.75 * Math.PI);
  c.stroke();
  // The field, brushed, a shade darker than the lip.
  c.save();
  c.beginPath();
  c.arc(0, 0, R * 0.85, 0, TAU);
  c.clip();
  c.fillStyle = lin(c, -R, -R, R, R, [[0, 'rgba(255,255,255,0.12)'], [1, 'rgba(40,44,50,0.3)']]);
  c.fillRect(-R, -R, 2 * R, 2 * R);
  c.lineWidth = 0.4;
  for (let i = 0; i < 26; i++) {
    c.strokeStyle = `rgba(${rng() < 0.5 ? '0,0,0' : '255,255,255'},${0.04 + rng() * 0.1})`;
    const a = rng() * TAU;
    c.beginPath();
    c.moveTo(Math.cos(a) * R * 0.2, Math.sin(a) * R * 0.2);
    c.lineTo(Math.cos(a) * R * 0.85, Math.sin(a) * R * 0.85);
    c.stroke();
  }
  // Nine domes, one for each ball.
  const dr = R * 0.085;
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU - Math.PI / 2;
    const px = Math.cos(a) * R * 0.67;
    const py = Math.sin(a) * R * 0.67;
    c.fillStyle = 'rgba(20,22,26,0.45)';
    c.beginPath();
    c.arc(px + dr * 0.3, py + dr * 0.4, dr * 1.1, 0, TAU);
    c.fill();
    const dg = c.createRadialGradient(px - dr * 0.4, py - dr * 0.4, 0, px, py, dr * 1.1);
    dg.addColorStop(0, '#ffffff');
    dg.addColorStop(0.5, '#c9cdd1');
    dg.addColorStop(1, '#80858a');
    c.fillStyle = dg;
    c.beginPath();
    c.arc(px, py, dr, 0, TAU);
    c.fill();
  }
  // A raised 10: a light edge up and left, a dark one down and right.
  c.font = `900 ${R * 0.62}px ${FONT.numeral}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = 'rgba(30,32,38,0.6)';
  c.fillText('10', R * 0.035, R * 0.045);
  c.fillStyle = 'rgba(255,255,255,0.95)';
  c.fillText('10', -R * 0.03, -R * 0.03);
  c.fillStyle = '#c4c8cc';
  c.fillText('10', 0, 0);
  // Wear: a dull patch low on the right, a few nicks.
  glow(c, R * 0.45, R * 0.5, R * 0.5, R * 0.45, [70, 74, 80], 0.3);
  for (let i = 0; i < 5; i++) {
    const a = rng() * TAU;
    const d = R * (0.2 + 0.6 * rng());
    c.strokeStyle = `rgba(${rng() < 0.5 ? '255,255,255' : '40,42,48'},0.5)`;
    c.lineWidth = 0.4;
    c.beginPath();
    c.moveTo(Math.cos(a) * d, Math.sin(a) * d);
    c.lineTo(Math.cos(a) * d + (rng() - 0.5) * R * 0.3, Math.sin(a) * d + (rng() - 0.5) * R * 0.3);
    c.stroke();
  }
  c.restore();
  c.strokeStyle = 'rgba(24,26,30,0.85)';
  c.lineWidth = 0.6;
  c.beginPath();
  c.arc(0, 0, R, 0, TAU);
  c.stroke();
}

/** The lever's knob and arm, centred on the knob's centre: a raised steel arm with thickness, a red bakelite knob over it. */
function paintKnob(c, R, rng) {
  // Shadows first: the lamp is up and to the left, so everything falls down and to the right.
  glow(c, 0.34 * R, 0.62 * R, 1.25 * R, 1.25 * R, [0, 0, 0], 0.55);
  c.fillStyle = 'rgba(0,0,0,0.3)';
  roundRectPath(c, -0.25 * R + 0.34 * R, -0.2 * R + 0.55 * R, 0.5 * R, 1.32 * R, 0.25 * R);
  c.fill();
  // The arm: a flat bar of steel from the carriage in the track up under the knob. Its edge shows its thickness.
  const aw = 0.5 * R;
  const ay0 = -0.25 * R;
  const ay1 = 1.05 * R;
  c.fillStyle = lin(c, -aw / 2, 0, aw / 2 + 0.12 * R, 0, [[0, '#505458'], [1, '#2e3134']]);
  roundRectPath(c, -aw / 2 + 0.05 * R, ay0 + 0.12 * R, aw, ay1 - ay0, aw / 2);
  c.fill();
  c.fillStyle = lin(c, -aw / 2, 0, aw / 2, 0, [[0, '#f4f5f6'], [0.3, '#cfd3d6'], [0.75, '#9a9fa4'], [1, '#6f7479']]);
  roundRectPath(c, -aw / 2, ay0, aw, ay1 - ay0, aw / 2);
  c.fill();
  c.strokeStyle = 'rgba(0,0,0,0.55)';
  c.lineWidth = 0.7;
  c.stroke();
  c.strokeStyle = 'rgba(255,255,255,0.8)';
  c.lineWidth = 0.8;
  c.beginPath();
  c.moveTo(-aw * 0.32, 0.4 * R);
  c.lineTo(-aw * 0.32, ay1 - aw * 0.4);
  c.stroke();
  c.lineWidth = 0.4;
  for (let i = 0; i < 22; i++) {
    c.strokeStyle = `rgba(${rng() < 0.5 ? '0,0,0' : '255,255,255'},${0.05 + rng() * 0.12})`;
    const yy = ay0 + rng() * (ay1 - ay0);
    c.beginPath();
    c.moveTo(-aw / 2 + 1, yy);
    c.lineTo(aw / 2 - 1, yy);
    c.stroke();
  }
  // The pivot screw at the arm's tail.
  paintScrew(c, 0, ay1 - aw * 0.5, aw * 0.22, rng);
  // The knob: a turned bakelite ball. Its wall shows below the top, then the dome, a groove round it, and the lamp's highlight.
  c.fillStyle = '#3a0a06';
  c.beginPath();
  c.arc(0.06 * R, 0.14 * R, R, 0, TAU);
  c.fill();
  const kg = c.createRadialGradient(-0.4 * R, -0.45 * R, 0.05 * R, 0, 0, 1.05 * R);
  kg.addColorStop(0, '#ffb09e');
  kg.addColorStop(0.18, '#e0503a');
  kg.addColorStop(0.55, '#a8281c');
  kg.addColorStop(0.9, '#5c0f09');
  kg.addColorStop(1, '#2e0603');
  c.fillStyle = kg;
  c.beginPath();
  c.arc(0, 0, R, 0, TAU);
  c.fill();
  c.strokeStyle = 'rgba(20,4,2,0.9)';
  c.lineWidth = 0.8;
  c.stroke();
  // The turned groove, a little off centre as a dome looks from the side.
  c.lineWidth = 0.9;
  c.strokeStyle = 'rgba(30,4,2,0.55)';
  c.beginPath();
  c.arc(0.03 * R, 0.04 * R, 0.66 * R, 0, TAU);
  c.stroke();
  c.strokeStyle = 'rgba(255,170,150,0.3)';
  c.beginPath();
  c.arc(0.03 * R, 0.04 * R, 0.69 * R, 0.1 * Math.PI, 0.9 * Math.PI);
  c.stroke();
  // Light bounced up from the plate along the lower right, then the lamp itself.
  glow(c, 0.45 * R, 0.55 * R, 0.5 * R, 0.4 * R, [255, 120, 90], 0.22);
  glow(c, -0.38 * R, -0.42 * R, 0.4 * R, 0.3 * R, [255, 235, 225], 0.55);
  c.fillStyle = 'rgba(255,255,255,0.9)';
  c.beginPath();
  c.ellipse(-0.4 * R, -0.45 * R, 0.17 * R, 0.1 * R, -0.7, 0, TAU);
  c.fill();
  // Hands have worn a dull patch and put a scratch or two across it.
  glow(c, 0.1 * R, 0.1 * R, 0.5 * R, 0.4 * R, [90, 20, 12], 0.18);
  c.lineWidth = 0.4;
  for (let i = 0; i < 4; i++) {
    c.strokeStyle = `rgba(255,${180 + ((rng() * 60) | 0)},170,0.3)`;
    const a = rng() * TAU;
    const d = R * 0.5 * rng();
    c.beginPath();
    c.moveTo(Math.cos(a) * d, Math.sin(a) * d);
    c.lineTo(Math.cos(a) * d + (rng() - 0.5) * R * 0.5, Math.sin(a) * d + (rng() - 0.5) * R * 0.3);
    c.stroke();
  }
}

/** The dime's face, its edge, its soft shadow and the lever's knob, each one small canvas. */
function bakeHandParts(g, sc) {
  const rng = makeRng(9013);
  const R = g.coin.r;
  const pad = 2;
  const face = makeCanvas((2 * R + 2 * pad) * sc, (2 * R + 2 * pad) * sc);
  let c = face.getContext('2d');
  c.scale(sc, sc);
  c.translate(R + pad, R + pad);
  paintDime(c, R, rng);
  // The edge, seen end on: a thin milled band, light on the lamp side.
  const th = 0.19 * R;
  const edge = makeCanvas(th * sc, 2 * R * sc);
  c = edge.getContext('2d');
  c.scale(sc, sc);
  roundRectPath(c, 0, 0, th, 2 * R, th / 2);
  c.clip();
  c.fillStyle = lin(c, 0, 0, th, 0, [[0, '#f0f2f3'], [0.4, '#b3b8bc'], [1, '#585d62']]);
  c.fillRect(0, 0, th, 2 * R);
  c.lineWidth = 0.4;
  for (let y = 0.5; y < 2 * R; y += 1.1) {
    c.strokeStyle = (y * 0.909) % 2 < 1 ? 'rgba(255,255,255,0.4)' : 'rgba(10,12,16,0.35)';
    c.beginPath();
    c.moveTo(0, y);
    c.lineTo(th, y);
    c.stroke();
  }
  // A soft round shadow, drawn scaled and offset by how far the dime is lifted.
  const sr = 1.5 * R;
  const shadow = makeCanvas(2 * sr * sc, 2 * sr * sc);
  c = shadow.getContext('2d');
  c.scale(sc, sc);
  const sg = c.createRadialGradient(sr, sr, 0, sr, sr, sr);
  sg.addColorStop(0, 'rgba(0,0,0,0.95)');
  sg.addColorStop(0.55, 'rgba(0,0,0,0.8)');
  sg.addColorStop(0.8, 'rgba(0,0,0,0.25)');
  sg.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = sg;
  c.fillRect(0, 0, 2 * sr, 2 * sr);
  // The knob and arm.
  const K = g.lever.r;
  const kx = -1.6 * K;
  const ky = -1.4 * K;
  const kw = 3.2 * K;
  const kh = 3.4 * K;
  const kn = makeCanvas(kw * sc, kh * sc);
  c = kn.getContext('2d');
  c.scale(sc, sc);
  c.translate(-kx, -ky);
  paintKnob(c, K, rng);
  return {
    coin: { face: { canvas: face, off: R + pad, size: 2 * R + 2 * pad }, edge: { canvas: edge, w: th }, shadow: { canvas: shadow, r: sr }, R },
    knob: { canvas: kn, x: kx, y: ky, w: kw, h: kh },
  };
}

/** Just the slot's inner shadow, drawn over the waiting balls each frame. */
function bakeSlotOverlay(g, sc) {
  const ch = g.chute;
  const r = g.r;
  const x = ch.x - ch.w / 2;
  const y = ch.y0;
  const w = ch.w;
  const h = ch.y1 - ch.y0;
  const cv = makeCanvas(w * sc, h * sc);
  const c = cv.getContext('2d');
  c.scale(sc, sc);
  c.translate(-x, -y);
  c.save();
  roundRectPath(c, x, y, w, h, 0.38 * r);
  c.clip();
  // The left wall is lit from the lamp and shades the ball; the near and far ends are shadowed.
  c.fillStyle = lin(c, x, 0, x + 0.4 * r, 0, [[0, 'rgba(0,0,0,0.6)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(x, y, 0.4 * r, h);
  c.fillStyle = lin(c, 0, y, 0, y + 0.8 * r, [[0, 'rgba(0,0,0,0.55)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(x, y, w, 0.8 * r);
  c.fillStyle = lin(c, 0, y + h - 0.5 * r, 0, y + h, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.55)']]);
  c.fillRect(x, y + h - 0.5 * r, w, 0.5 * r);
  c.restore();
  return { canvas: cv, x, y, w, h };
}

/** Rope netting in a rectangle, with a rope on the board side and its shadow. */
function paintNet(c, g, rng, xa, ya, xb, yb, ropeSide, sc) {
  const r = g.r;
  const w = xb - xa;
  const h = yb - ya;
  if (w <= 0 || h <= 0) return;
  const sp = 0.4 * r;
  const rope = hex(PALETTE.rope);
  c.save();
  c.beginPath();
  c.rect(xa, ya, w, h);
  c.clip();
  c.fillStyle = 'rgba(6,5,4,0.78)';
  c.fillRect(xa, ya, w, h);
  // Two sets of diagonals: a shadow line, then the rope.
  const run = (style, lw, offX, offY) => {
    c.strokeStyle = style;
    c.lineWidth = lw;
    c.beginPath();
    const span = w + h;
    for (let k = -h; k < span; k += sp) {
      c.moveTo(xa + k + offX, ya + offY);
      c.lineTo(xa + k + h + offX, yb + offY);
      c.moveTo(xa + k + h + offX, ya + offY);
      c.lineTo(xa + k + offX, yb + offY);
    }
    c.stroke();
  };
  run('rgba(0,0,0,0.65)', 0.2 * r * 0.7, 0.9, 1.3);
  run(rgba(rope, 0.95), 0.2 * r * 0.55, 0, 0);
  run('rgba(255,236,190,0.35)', 0.2 * r * 0.18, -0.5, -0.6);
  // Knots at the crossings.
  c.fillStyle = rgba(rope, 1);
  c.beginPath();
  for (let k = -h; k < w + h; k += sp * 2) {
    for (let j = 0; j <= h + sp; j += sp) {
      const x = xa + k + j;
      const y = ya + j;
      if (x < xa - 2 || x > xb + 2) continue;
      c.moveTo(x + 0.12 * r, y);
      c.arc(x, y, 0.12 * r, 0, TAU);
    }
  }
  c.fill();
  c.restore();
  // The rope along the board side: a tube with a lit top and a shadow below.
  const tw = 0.2 * r;
  const rx = ropeSide === 'right' ? xb - tw / 2 : ropeSide === 'left' ? xa + tw / 2 : null;
  const ry = ropeSide === 'bottom' ? yb - tw / 2 : null;
  c.save();
  c.lineCap = 'butt';
  const tube = (x0, y0, x1, y1) => {
    c.strokeStyle = 'rgba(0,0,0,0.55)';
    c.lineWidth = tw * 1.15;
    c.beginPath();
    c.moveTo(x0 + 1, y0 + 1.4);
    c.lineTo(x1 + 1, y1 + 1.4);
    c.stroke();
    c.strokeStyle = rgba(rope, 1);
    c.lineWidth = tw;
    c.beginPath();
    c.moveTo(x0, y0);
    c.lineTo(x1, y1);
    c.stroke();
    c.strokeStyle = 'rgba(255,238,190,0.55)';
    c.lineWidth = tw * 0.28;
    c.beginPath();
    c.moveTo(x0 - tw * 0.18, y0 - tw * 0.18);
    c.lineTo(x1 - tw * 0.18, y1 - tw * 0.18);
    c.stroke();
    // Twist marks.
    c.strokeStyle = 'rgba(70,45,15,0.5)';
    c.lineWidth = 0.7;
    c.beginPath();
    const n = Math.hypot(x1 - x0, y1 - y0);
    const dx = (x1 - x0) / n;
    const dy = (y1 - y0) / n;
    for (let t = 0; t < n; t += tw * 0.9) {
      const mx = x0 + dx * t;
      const my = y0 + dy * t;
      c.moveTo(mx - dy * tw * 0.4 - dx * 0.5, my + dx * tw * 0.4 - dy * 0.5);
      c.lineTo(mx + dy * tw * 0.4 + dx * 0.5, my - dx * tw * 0.4 + dy * 0.5);
    }
    c.stroke();
  };
  if (rx !== null) tube(rx, ya, rx, yb);
  if (ry !== null) tube(xa, ry, xb, ry);
  c.restore();
}

/**
 * The standing back panel between the rail under the glass and the board's far edge: the board's own cloth
 * a shade darker, with a soft crease where the board meets it.
 */
function paintBackPanel(c, g, Lo) {
  const r = g.r;
  const x0 = g.bx0;
  const x1 = g.bx1;
  const top = g.glassY - Lo.nbB;
  const edge = boardScreenY(g, g.boardY0);
  const yb = edge + 2;
  const w = x1 - x0;
  const h = yb - top;
  if (h <= 2) return;
  const rng = makeRng(31337);
  c.save();
  c.beginPath();
  c.rect(x0, top, w, h);
  c.clip();
  c.fillStyle = lin(c, 0, top, 0, edge, [[0, '#59665a'], [0.5, '#76836f'], [1, '#8d9a89']]);
  c.fillRect(x0, top, w, h);
  c.fillStyle = lin(c, x0, 0, x1, 0, [[0, 'rgba(255,255,230,0.05)'], [0.5, 'rgba(0,0,0,0)'], [1, 'rgba(0,20,10,0.10)']]);
  c.fillRect(x0, top, w, h);
  // The same painted cloth, speckled and rubbed.
  const area = w * h;
  c.fillStyle = 'rgba(40,56,42,0.22)';
  c.beginPath();
  for (let i = 0; i < area * 0.016; i++) c.rect(x0 + rng() * w, top + rng() * h, 0.7 + rng() * 1.1, 0.7 + rng());
  c.fill();
  c.fillStyle = 'rgba(240,244,226,0.14)';
  c.beginPath();
  for (let i = 0; i < area * 0.008; i++) c.rect(x0 + rng() * w, top + rng() * h, 0.7 + rng() * 1.1, 0.7 + rng());
  c.fill();
  for (let i = 0; i < 30; i++) {
    glow(c, x0 + rng() * w, top + rng() * h, 14 + rng() * 60, 10 + rng() * 40, rng() < 0.6 ? [50, 64, 52] : [220, 228, 206], 0.05 + rng() * 0.08);
  }
  // The corners where the panel meets the sides, and the crease along the board.
  c.fillStyle = lin(c, x0, 0, x0 + 1.1 * r, 0, [[0, 'rgba(0,0,0,0.4)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(x0, top, 1.1 * r, h);
  c.fillStyle = lin(c, x1 - 1.1 * r, 0, x1, 0, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.34)']]);
  c.fillRect(x1 - 1.1 * r, top, 1.1 * r, h);
  c.fillStyle = lin(c, 0, edge - 1.3 * r, 0, edge, [[0, 'rgba(10,20,14,0)'], [0.7, 'rgba(10,20,14,0.22)'], [1, 'rgba(10,20,14,0.5)']]);
  c.fillRect(x0, edge - 1.3 * r, w, 1.3 * r + 2);
  c.restore();
}

/** The rail along the top of the back panel, under the glass; the back net hangs from it. */
function paintBackRail(c, g, Lo) {
  const r = g.r;
  const x0 = g.bx0 - Lo.nbS;
  const x1 = g.bx1 + Lo.nbS;
  const y = g.glassY - Lo.nbB;
  const h = 0.36 * r;
  c.fillStyle = lin(c, 0, y + h, 0, y + h + 0.9 * r, [[0, 'rgba(0,0,0,0.45)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(x0, y + h, x1 - x0, 0.9 * r);
  c.fillStyle = lin(c, 0, y, 0, y + h, [[0, '#eef0f1'], [0.3, PALETTE.aluminium], [1, '#6c7176']]);
  c.fillRect(x0, y, x1 - x0, h);
  c.fillStyle = 'rgba(0,0,0,0.45)';
  c.fillRect(x0, y + h - 1, x1 - x0, 1);
}

export function paintBoard(c, g, Lo, rng, sc) {
  const r = g.r;
  const x0 = g.bx0;
  const x1 = g.bx1;
  const ya = g.boardY0;
  const yb = g.troughY;
  const w = x1 - x0;
  const h = yb - ya;
  paintBackPanel(c, g, Lo);
  // The board's surface is drawn in the plane's own lane units, foreshortened up the screen.
  c.save();
  toBoardPlane(c, g);
  c.beginPath();
  c.rect(x0, ya, w, h + 1.5 / TILT);
  c.clip();
  // Pale grey green, lighter at the far end, a little darker near the player.
  c.fillStyle = lin(c, 0, ya, 0, yb, [[0, '#d3dbc8'], [0.45, PALETTE.board], [1, '#93a08f']]);
  c.fillRect(x0, ya, w, h + 2);
  c.fillStyle = lin(c, x0, 0, x1, 0, [[0, 'rgba(255,255,230,0.07)'], [0.5, 'rgba(0,0,0,0)'], [1, 'rgba(0,20,10,0.10)']]);
  c.fillRect(x0, ya, w, h);
  // Painted-hardboard speckle.
  const area = w * h;
  c.fillStyle = 'rgba(60,76,60,0.22)';
  c.beginPath();
  for (let i = 0; i < area * 0.02; i++) c.rect(x0 + rng() * w, ya + rng() * h, 0.7 + rng() * 1.1, 0.7 + rng());
  c.fill();
  c.fillStyle = 'rgba(255,255,240,0.2)';
  c.beginPath();
  for (let i = 0; i < area * 0.012; i++) c.rect(x0 + rng() * w, ya + rng() * h, 0.7 + rng() * 1.1, 0.7 + rng());
  c.fill();
  // Wear: the paint is rubbed where balls roll.
  for (let i = 0; i < 90; i++) {
    glow(c, x0 + rng() * w, ya + rng() * h, 14 + rng() * 60, 14 + rng() * 60, rng() < 0.6 ? [80, 96, 82] : [240, 244, 226], 0.05 + rng() * 0.09);
  }
  for (let i = 0; i < 60; i++) {
    const x = x0 + rng() * w;
    const y = ya + rng() * h;
    const len = 10 + rng() * 60;
    const a = rng() * TAU;
    c.strokeStyle = rng() < 0.6 ? `rgba(70,84,70,${0.1 + rng() * 0.18})` : `rgba(255,255,244,${0.12 + rng() * 0.2})`;
    c.lineWidth = 0.5 + rng() * 0.9;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
    c.stroke();
  }
  // The back panel throws a soft shadow along the far end. A softer shadow down each side.
  c.fillStyle = lin(c, 0, ya, 0, ya + 1.8 * r, [[0, 'rgba(0,0,0,0.26)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(x0, ya, w, 1.8 * r);
  c.fillStyle = lin(c, x0, 0, x0 + 0.9 * r, 0, [[0, 'rgba(0,0,0,0.38)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(x0, ya, 0.9 * r, h);
  c.fillStyle = lin(c, x1 - 0.9 * r, 0, x1, 0, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.30)']]);
  c.fillRect(x1 - 0.9 * r, ya, 0.9 * r, h);
  c.restore();

  // The trough along the near edge: an open slot. Nothing from here down is foreshortened.
  c.save();
  c.beginPath();
  c.rect(x0, yb, w, g.boardY1 - yb);
  c.clip();
  const ty = g.troughY;
  c.fillStyle = lin(c, 0, ty, 0, g.boardY1, [[0, '#050a09'], [0.5, '#0a1413'], [1, '#04100f']]);
  c.fillRect(x0, ty, w, g.boardY1 - ty);
  // The trough's far wall is shadowed.
  c.fillStyle = lin(c, 0, ty, 0, ty + 0.35 * r, [[0, 'rgba(0,0,0,0.55)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(x0, ty, w, 0.35 * r);
  c.fillStyle = lin(c, 0, g.boardY1 - 0.7 * r, 0, g.boardY1, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.6)']]);
  c.fillRect(x0, g.boardY1 - 0.7 * r, w, 0.7 * r);
  // Faint rub marks in the trough.
  for (let i = 0; i < 14; i++) {
    glow(c, x0 + rng() * w, ty + rng() * (g.boardY1 - ty), 40 + rng() * 80, 4, [60, 90, 84], 0.06);
  }
  c.restore();
  // The board's near edge catches the light, drawn over the join so no seam shows.
  c.save();
  c.beginPath();
  c.rect(x0, ty - 0.12 * r, w, 0.5 * r);
  c.clip();
  c.fillStyle = lin(c, 0, ty - 0.12 * r, 0, ty + 0.38 * r, [[0, 'rgba(210,220,200,0)'], [0.2, 'rgba(210,220,200,0.85)'], [0.28, 'rgba(120,134,120,0.9)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(x0, ty - 0.12 * r, w, 0.5 * r);
  c.restore();

  // A metal angle along the board's near edge.
  c.fillStyle = lin(c, 0, g.boardY1 - 0.1 * r, 0, g.boardY1 + 0.26 * r, [[0, '#d8dbdd'], [0.4, '#9ea3a7'], [1, '#52565a']]);
  c.fillRect(x0, g.boardY1 - 0.1 * r, w, 0.36 * r);
}

// ---- rings, cups and holes: raised walls and deep cups seen at a slant.
// The board rises away from the roller, so the roller looks at it from low and near. A point at height z
// is drawn LEAN * z px up the screen (toward smaller y) from where it stands; a point at depth d below
// the board is drawn LEAN * d px down the screen. Every ring, cup and hole uses these two rules, and the
// base circle of a wall and the rim of a hole stay exactly on geo.rings[i] (the balls are placed there).
// The lamp is up and to the left: tops of walls catch it, the faces you see (they look toward the
// roller) are in shade, and shadows fall down and to the right.

/** Drawn thickness of a wall's top: a little thicker than the physical lipT, as a rounded rim looks. */
function wallWidth(g) {
  return Math.max(1.5 * g.lipT, 0.17 * g.r);
}

function colorAt(stops, t) {
  if (t <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const a = stops[i - 1];
      const b = stops[i];
      const k = (t - a[0]) / (b[0] - a[0] || 1);
      return [a[1][0] + (b[1][0] - a[1][0]) * k, a[1][1] + (b[1][1] - a[1][1]) * k, a[1][2] + (b[1][2] - a[1][2]) * k];
    }
  }
  return stops[stops.length - 1][1];
}

// The inside of a cup, from the rim down: a little light near the top, then black.
const HOLE_STOPS = [[0, [172, 178, 152]], [0.1, [138, 148, 126]], [0.3, [84, 98, 84]], [0.58, [30, 42, 37]], [0.85, [6, 10, 9]], [1, [0, 0, 0]]];

/** How far down the screen the bottom of a hole is drawn. */
function holeShift(g, hole) {
  return Math.min(LEAN * HOLE_DEPTH * g.r, 0.9 * hole.R);
}

/** The soft shadow a wall casts on the board, and the dark crease at its foot. Drawn on the board plane. */
function paintWallShadow(c, g, ring) {
  const { cx, cy, R } = ring;
  const tw = wallWidth(g);
  // The lamp's rule: a shadow falls 0.35 x height down and to the right.
  const sx = 0.55 * 0.35 * g.lipH;
  const sy = 0.83 * 0.35 * g.lipH;
  // The horseshoe is only its lower half; its shadow stays between the board's sides.
  const a1 = ring.shoe ? Math.PI : TAU;
  c.save();
  toBoardPlane(c, g);
  if (ring.shoe) {
    c.beginPath();
    c.rect(g.bx0, g.boardY0, g.bx1 - g.bx0, g.boardY1 - g.boardY0);
    c.clip();
  }
  c.lineCap = 'butt';
  const steps = 10;
  for (let k = 0; k <= steps; k++) {
    const t = k / steps;
    c.strokeStyle = `rgba(14,28,22,${(0.075 * (1 - 0.65 * t)).toFixed(4)})`;
    c.lineWidth = tw * (1.1 + 1.0 * t);
    c.beginPath();
    c.arc(cx + sx * t, cy + sy * t, R, 0, a1);
    c.stroke();
  }
  c.strokeStyle = 'rgba(10,22,16,0.14)';
  c.lineWidth = tw + 3;
  c.beginPath();
  c.arc(cx, cy, R, 0, a1);
  c.stroke();
  c.strokeStyle = 'rgba(10,22,16,0.07)';
  c.lineWidth = tw + 9;
  c.beginPath();
  c.arc(cx, cy, R, 0, a1);
  c.stroke();
  c.restore();
}

/** A hole in the board: an elliptical rim at board level and a cup going down, its far wall lit a little at the top. */
function paintHole(c, g, hole) {
  const { x, R } = hole;
  const y = boardScreenY(g, hole.y);
  const ry = TILT * R;
  const ed = holeShift(g, hole);
  c.save();
  // The dark halo a hole puts on the paint around it.
  c.save();
  c.translate(x, y);
  c.scale(1, TILT);
  const halo = c.createRadialGradient(0, 0, R * 0.96, 0, 0, R * 1.3);
  halo.addColorStop(0, 'rgba(22,36,28,0.42)');
  halo.addColorStop(1, 'rgba(22,36,28,0)');
  c.fillStyle = halo;
  c.beginPath();
  c.arc(0, 0, R * 1.3, 0, TAU);
  c.fill();
  c.restore();
  // The inside: a stack of ellipses walking down the screen, each a shade darker. What shows is the
  // far wall, a crescent under the far edge of the rim; the floor never does.
  c.save();
  c.beginPath();
  c.ellipse(x, y, R, ry, 0, 0, TAU);
  c.clip();
  const n = Math.max(8, Math.min(40, Math.ceil(ed / 1.1)));
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    const col = colorAt(HOLE_STOPS, Math.pow(t, 0.8));
    c.fillStyle = `rgb(${col[0] | 0},${col[1] | 0},${col[2] | 0})`;
    c.beginPath();
    c.ellipse(x, y + ed * t, R, ry, 0, 0, TAU);
    c.fill();
  }
  c.restore();
  // The rim: the board's edge catches the lamp on the lower right.
  c.lineCap = 'round';
  c.strokeStyle = 'rgba(255,255,244,0.42)';
  c.lineWidth = Math.max(1.2, R * 0.045);
  c.beginPath();
  c.ellipse(x, y, R + c.lineWidth * 0.3, ry + c.lineWidth * 0.3, 0, Math.PI * 0.06, Math.PI * 0.5);
  c.stroke();
  c.restore();
}

/**
 * A wall as a raised cream band: the faces you can see (the outside of the near half, the inside of the far half)
 * as strips from the foot ellipse up to the rim, which sits wallRise(g) up the screen, then the foreshortened top.
 * part 'near' paints the near half only, 'far' the far half only.
 */
function paintWall(c, g, ring, part) {
  const { cx, R } = ring;
  const cy = boardScreenY(g, ring.cy);
  const tw = wallWidth(g);
  const e = wallRise(g);
  const Ri = R - tw / 2;
  const Ro = R + tw / 2;
  const cream = hex(PALETTE.cream);
  // Strips about a pixel wide: each has its own vertical gradient, and wider ones would show a step at every join.
  const N = Math.max(96, Math.ceil((TAU * R) / 0.9));
  c.save();
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * TAU;
    const a1 = ((i + 1) / N) * TAU + 0.5 / R;
    const am = (a0 + a1) / 2;
    const s = Math.sin(am);
    const co = Math.cos(am);
    const near = s > 0;
    if (part === 'near' && !near) continue;
    if (part === 'far' && near) continue;
    const rad = near ? Ro : Ri;
    const nx = near ? co : -co;
    const ny = near ? s : -s;
    const lam = Math.max(0, -0.36 * nx - 0.5 * ny);
    const amb = 0.64 + 0.8 * lam;
    const bx0 = cx + rad * Math.cos(a0);
    const by0 = cy + TILT * rad * Math.sin(a0);
    const bx1 = cx + rad * Math.cos(a1);
    const by1 = cy + TILT * rad * Math.sin(a1);
    const bxm = (bx0 + bx1) / 2;
    const bym = (by0 + by1) / 2;
    const gr = c.createLinearGradient(bxm, bym, bxm, bym - e);
    // Clearly darker than the top, or the face and the top read as one thick line.
    const lo = amb * 0.42;
    const hi = amb * 0.8;
    gr.addColorStop(0, `rgb(${(cream[0] * lo) | 0},${(cream[1] * lo * 0.96) | 0},${(cream[2] * lo * 0.88) | 0})`);
    gr.addColorStop(0.85, `rgb(${Math.min(255, cream[0] * hi) | 0},${Math.min(255, cream[1] * hi * 0.98) | 0},${Math.min(255, cream[2] * hi * 0.92) | 0})`);
    gr.addColorStop(1, `rgb(${Math.min(255, cream[0] * hi * 0.9) | 0},${Math.min(255, cream[1] * hi * 0.88) | 0},${Math.min(255, cream[2] * hi * 0.8) | 0})`);
    c.fillStyle = gr;
    c.beginPath();
    c.moveTo(bx0, by0);
    c.lineTo(bx1, by1);
    c.lineTo(bx1, by1 - e);
    c.lineTo(bx0, by0 - e);
    c.closePath();
    c.fill();
  }
  // The top, a rounded rim that catches the lamp on its upper left edge. Drawn squashed by TILT, so its
  // thickness is tw at the sides and TILT * tw at the near and far points.
  const a0 = part === 'near' ? -0.02 : part === 'far' ? Math.PI - 0.02 : 0;
  const a1 = part === 'near' ? Math.PI + 0.02 : part === 'far' ? TAU + 0.02 : TAU;
  c.save();
  c.translate(cx, cy - e);
  c.scale(1, TILT);
  c.lineCap = 'butt';
  c.strokeStyle = PALETTE.cream;
  c.lineWidth = tw;
  c.beginPath();
  c.arc(0, 0, R, a0, a1);
  c.stroke();
  c.strokeStyle = 'rgba(150,132,92,0.5)';
  c.lineWidth = tw * 0.3;
  c.beginPath();
  if (part === 'far') c.arc(0, 0, R + tw * 0.34, Math.PI * 1.7, TAU);
  else if (part === 'near') c.arc(0, 0, R + tw * 0.34, 0, Math.PI * 0.75);
  else c.arc(0, 0, R + tw * 0.34, Math.PI * 1.7, Math.PI * 2.75);
  c.stroke();
  if (part !== 'near') {
    c.strokeStyle = 'rgba(255,255,250,0.95)';
    c.lineWidth = tw * 0.3;
    c.beginPath();
    c.arc(-tw * 0.02, -tw * 0.02, R - tw * 0.32, Math.PI * (part === 'far' ? 1 : 0.78), Math.PI * 1.72);
    c.stroke();
  } else {
    c.strokeStyle = 'rgba(255,255,250,0.55)';
    c.lineWidth = tw * 0.26;
    c.beginPath();
    c.arc(0, 0, R - tw * 0.33, Math.PI * 0.78, Math.PI);
    c.stroke();
  }
  c.restore();
  // Grime and wear on the top: a few dark specks and a rubbed patch or two.
  if (part !== 'near') {
    const rng = makeRng(Math.round(cx * 7 + ring.cy * 13 + R * 3));
    c.fillStyle = 'rgba(96,78,44,0.4)';
    c.beginPath();
    const cnt = Math.round(R * 0.35);
    for (let i = 0; i < cnt; i++) {
      const a = rng() * TAU;
      const rr = R + (rng() - 0.5) * tw * 0.8;
      c.rect(cx + Math.cos(a) * rr, cy - e + TILT * Math.sin(a) * rr, 0.8 + rng() * 1.1, 0.8 + rng() * 0.9);
    }
    c.fill();
  }
  c.restore();
}

/** A number lettered on a wall: upright, dark ink on the cream with a faint light edge below. Fitted to `maxW`. */
export function paintNumeral(c, g, text, x, y, size, maxW) {
  c.save();
  c.font = `bold ${size}px ${FONT.numeral}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  if (maxW > 0 && typeof c.measureText === 'function') {
    const tw = c.measureText(text).width;
    if (tw > maxW) c.font = `bold ${(size * maxW) / tw}px ${FONT.numeral}`;
  }
  c.fillStyle = 'rgba(255,255,244,0.45)';
  c.fillText(text, x + 0.5, y + 0.8);
  c.fillStyle = PALETTE.ink;
  c.fillText(text, x, y);
  c.restore();
}

// Where the labels go. `far`: lettered on the inside of the ring's far wall; `near`: on the outside of its near wall.
const WALL_LABELS = [
  { id: 'c100l', part: 'far', text: '100' },
  { id: 'c100r', part: 'far', text: '100' },
  { id: 'c50', part: 'far', text: '50' },
  { id: 'c40', part: 'far', text: '40' },
  { id: 'c30', part: 'far', text: '30' },
  { id: 'c30', part: 'near', text: '20' },
  { id: 'r20', part: 'near', text: '10' },
];

/** Letter the labels that belong to one half of one ring, centred on the visible face of its wall. */
function paintWallLabels(c, g, ring, part) {
  const tw = wallWidth(g);
  const e = wallRise(g);
  const cy = boardScreenY(g, ring.cy);
  for (const L of WALL_LABELS) {
    if (L.id !== ring.id || L.part !== part) continue;
    // The face runs from its foot on the ellipse up e px; its middle is where the letters sit.
    const foot = part === 'far' ? cy - TILT * (ring.R - tw / 2) : cy + TILT * (ring.R + tw / 2);
    paintNumeral(c, g, L.text, ring.cx, foot - e * 0.5, e * 0.69, 1.35 * (ring.R - tw / 2));
  }
}

function paintRingsAndNumerals(c, g) {
  // Shadows on the board, then the holes, then the walls from the outside in.
  for (const ring of g.rings) paintWallShadow(c, g, ring);
  for (const ring of g.rings) paintHole(c, g, ring.hole);
  // Walls from the far end to the near one, each ring as two halves, so a wall that stands nearer the
  // roller always goes over one that stands farther (the big ring's far side over the 40 cup's foot).
  // Each half's labels go on straight after it, so only a nearer wall can cover them.
  // The horseshoe is painted later (paintShoeBand), after the nets it stands in front of; it is the nearest wall anyway.
  const halves = [];
  for (const ring of g.rings) {
    if (ring.shoe) continue;
    halves.push({ ring, part: 'far', key: ring.cy - ring.R });
    halves.push({ ring, part: 'near', key: ring.cy + ring.R });
  }
  halves.sort((a, b) => a.key - b.key || b.ring.R - a.ring.R);
  for (const hf of halves) {
    paintWall(c, g, hf.ring, hf.part);
    paintWallLabels(c, g, hf.ring, hf.part);
  }
}

/**
 * One arm of the horseshoe. A wall running straight up the screen would be seen edge on, so, as the photo's
 * perspective does, its inner face is shown as a narrow strip leaning outward over the side net: each foot point
 * (on the board's side) is joined to a rim point wallRise up the screen and `w` out. `w` grows from nothing at
 * the arc's end (so the band is one piece with the arc) to its full width, and the arm stops at the board's far edge.
 * side -1 is the left arm, 1 the right.
 */
function paintShoeArm(c, g, ring, side) {
  const tw = wallWidth(g);
  const e = wallRise(g);
  const xf = side < 0 ? g.bx0 : g.bx1;
  const yS = boardScreenY(g, ring.cy);
  const yE = boardScreenY(g, g.boardY0);
  if (!(yS > yE)) return;
  const W = Math.max(0, Math.min(0.45 * g.r, g.bx0 * 0.8));
  const L = Math.min(4 * g.r, yS - yE);
  const grow = (y) => {
    const t = Math.min(1, Math.max(0, (yS - y) / L));
    return W * t * t * (3 - 2 * t);
  };
  const cream = hex(PALETTE.cream);
  // The face looks toward the board's middle: the right arm's face toward the lamp is lit, the left one is not.
  const lam = Math.max(0, -0.36 * -side);
  const amb = 0.64 + 0.8 * lam;
  const lo = amb * 0.42;
  const hi = amb * 0.8;
  const cLo = `rgb(${(cream[0] * lo) | 0},${(cream[1] * lo * 0.96) | 0},${(cream[2] * lo * 0.88) | 0})`;
  const cMid = `rgb(${Math.min(255, cream[0] * hi) | 0},${Math.min(255, cream[1] * hi * 0.98) | 0},${Math.min(255, cream[2] * hi * 0.92) | 0})`;
  const cHi = `rgb(${Math.min(255, cream[0] * hi * 0.9) | 0},${Math.min(255, cream[1] * hi * 0.88) | 0},${Math.min(255, cream[2] * hi * 0.8) | 0})`;
  c.save();
  // From the far end toward the near one, in slices about a pixel tall.
  const step = 1;
  for (let ya = yE; ya < yS; ya += step) {
    const yb = Math.min(yS, ya + step);
    const wa = grow(ya);
    const wb = grow(yb);
    const gr = c.createLinearGradient(xf, yb, xf + side * wb, yb - e);
    gr.addColorStop(0, cLo);
    gr.addColorStop(0.85, cMid);
    gr.addColorStop(1, cHi);
    c.fillStyle = gr;
    c.beginPath();
    c.moveTo(xf, ya);
    c.lineTo(xf, yb + 0.6);
    c.lineTo(xf + side * wb, yb + 0.6 - e);
    c.lineTo(xf + side * wa, ya - e);
    c.closePath();
    c.fill();
  }
  // The rim along the top: cream, a soft dark line on the board side, a bright line on the outer edge.
  const line = (dx, lw, style) => {
    c.strokeStyle = style;
    c.lineWidth = lw;
    c.beginPath();
    for (let y = yE; y <= yS + step; y += 2) {
      const yy = Math.min(yS, y);
      const x = xf + side * grow(yy) + dx;
      if (y === yE) c.moveTo(x, yy - e);
      else c.lineTo(x, yy - e);
    }
    c.stroke();
  };
  c.lineCap = 'butt';
  c.lineJoin = 'round';
  line(0, tw, PALETTE.cream);
  line(-side * tw * 0.34, tw * 0.3, 'rgba(150,132,92,0.5)');
  line(side * tw * 0.3, tw * 0.3, 'rgba(255,255,250,0.9)');
  c.restore();
}

/**
 * The horseshoe as one band: its two arms, then its arc (the nearest wall on the board). Painted after the
 * side nets, which the arms stand in front of.
 */
function paintShoeBand(c, g) {
  const ring = g.rings.find((r) => r.shoe);
  if (!ring) return;
  paintShoeArm(c, g, ring, -1);
  paintShoeArm(c, g, ring, 1);
  paintWall(c, g, ring, 'near');
}

/**
 * The outline of what one half of a wall covers on the screen: its top and the face that looks at the roller.
 * The near half hides the foot of a ball inside the ring; the far half, the foot of a ball beyond the ring.
 */
function wallPath(c, g, ring, near) {
  const tw = wallWidth(g);
  const e = wallRise(g);
  const cy = boardScreenY(g, ring.cy);
  const Ri = ring.R - tw / 2;
  const Ro = ring.R + tw / 2;
  c.beginPath();
  if (near) {
    c.ellipse(ring.cx, cy, Ro, TILT * Ro, 0, 0, Math.PI, false);
    c.ellipse(ring.cx, cy - e, Ri, TILT * Ri, 0, Math.PI, 0, true);
  } else {
    c.ellipse(ring.cx, cy - e, Ro, TILT * Ro, 0, Math.PI, TAU, false);
    c.ellipse(ring.cx, cy, Ri, TILT * Ri, 0, 0, Math.PI, true);
  }
  c.closePath();
}

/** The screen box a half wall can cover: [x0, y0, x1, y1]. */
function wallBox(g, ring, near) {
  const tw = wallWidth(g);
  const e = wallRise(g);
  const cy = boardScreenY(g, ring.cy);
  const Ro = ring.R + tw / 2;
  return near
    ? [ring.cx - Ro, cy - e, ring.cx + Ro, cy + TILT * Ro + 1]
    : [ring.cx - Ro, cy - e - TILT * Ro - 1, ring.cx + Ro, cy + 1];
}

// ---------------------------------------------------------------- the machine: score glass

function seg(c, pts) {
  c.beginPath();
  c.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]);
  c.closePath();
}

/** The seven polygons of a digit cell w x h, top left at (0, 0). Order: A B C D E F G. */
function segmentPolys(w, h) {
  const t = 0.17 * w;
  const gp = t * 0.2;
  const ht = (x0, x1, cy) => [x0, cy, x0 + t / 2, cy - t / 2, x1 - t / 2, cy - t / 2, x1, cy, x1 - t / 2, cy + t / 2, x0 + t / 2, cy + t / 2];
  const vt = (cx, y0, y1) => [cx, y0, cx + t / 2, y0 + t / 2, cx + t / 2, y1 - t / 2, cx, y1, cx - t / 2, y1 - t / 2, cx - t / 2, y0 + t / 2];
  const a = t / 2 + gp;
  const b = w - t / 2 - gp;
  return [
    { p: ht(a, b, t / 2), h: true },
    { p: vt(w - t / 2, t / 2 + gp, h / 2 - gp), h: false },
    { p: vt(w - t / 2, h / 2 + gp, h - t / 2 - gp), h: false },
    { p: ht(a, b, h - t / 2), h: true },
    { p: vt(t / 2, h / 2 + gp, h - t / 2 - gp), h: false },
    { p: vt(t / 2, t / 2 + gp, h / 2 - gp), h: false },
    { p: ht(a, b, h / 2), h: true },
  ];
}

const DIGIT_MASK = [
  [1, 1, 1, 1, 1, 1, 0], // 0
  [0, 1, 1, 0, 0, 0, 0], // 1
  [1, 1, 0, 1, 1, 0, 1], // 2
  [1, 1, 1, 1, 0, 0, 1], // 3
  [0, 1, 1, 0, 0, 1, 1], // 4
  [1, 0, 1, 1, 0, 1, 1], // 5
  [1, 0, 1, 1, 1, 1, 1], // 6
  [1, 1, 1, 0, 0, 0, 0], // 7
  [1, 1, 1, 1, 1, 1, 1], // 8
  [1, 1, 1, 1, 0, 1, 1], // 9
];
const SLANT = -0.13;

/** Draw a digit's segments with its top left at (x, y). `mask` is an array of 7 flags or null for all unlit. */
function paintSegments(c, x, y, w, h, mask, lit, dim) {
  const polys = segmentPolys(w, h);
  c.save();
  c.translate(x, y);
  c.transform(1, 0, SLANT, 1, -SLANT * (h / 2), 0);
  if (lit) {
    // Bloom first, then the crisp tube, then the hot core. `dim` (0..1) is a tube that is on but turned down.
    const k = dim === undefined ? 1 : dim;
    c.globalAlpha = k;
    c.shadowColor = `rgba(255,40,160,${0.95 * k})`;
    c.shadowBlur = w * 0.55 * k;
    c.fillStyle = PALETTE.segment;
    for (let i = 0; i < 7; i++) {
      if (!mask[i]) continue;
      seg(c, polys[i].p);
      c.fill();
    }
    c.shadowBlur = w * 0.2 * k;
    for (let i = 0; i < 7; i++) {
      if (!mask[i]) continue;
      seg(c, polys[i].p);
      c.fill();
    }
    c.shadowColor = 'rgba(0,0,0,0)';
    c.shadowBlur = 0;
    for (let i = 0; i < 7; i++) {
      if (!mask[i]) continue;
      const p = polys[i].p;
      seg(c, p);
      c.fillStyle = '#ff3fa6';
      c.fill();
      c.strokeStyle = 'rgba(255,170,215,0.85)';
      c.lineWidth = w * 0.03;
      c.stroke();
      // Core.
      let cx = 0;
      let cy = 0;
      for (let k = 0; k < p.length; k += 2) { cx += p[k]; cy += p[k + 1]; }
      cx /= p.length / 2;
      cy /= p.length / 2;
      c.save();
      c.translate(cx, cy);
      c.scale(polys[i].h ? 0.86 : 0.4, polys[i].h ? 0.4 : 0.86);
      c.translate(-cx, -cy);
      seg(c, p);
      c.fillStyle = 'rgba(255,225,240,0.8)';
      c.fill();
      c.restore();
    }
  } else {
    c.fillStyle = 'rgba(80,22,60,0.5)';
    for (let i = 0; i < 7; i++) {
      seg(c, polys[i].p);
      c.fill();
    }
  }
  c.restore();
}

/** Letters one at a time with extra spacing. Returns the total width. */
function spacedWidth(c, text, track) {
  let w = 0;
  for (const ch of text) w += c.measureText(ch).width + track;
  return w - track;
}
function spaced(c, text, x, y, track, stroke) {
  let xx = x;
  for (const ch of text) {
    if (stroke) c.strokeText(ch, xx, y);
    else c.fillText(ch, xx, y);
    xx += c.measureText(ch).width + track;
  }
}

/** The game's name, in our own deco lettering: slanted slab, red extrusion, a red pinstripe through cream. */
function decoWord(c, text, cx, cy, fs, maxW) {
  c.save();
  c.font = `italic 900 ${fs}px ${FONT.marquee}`;
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  let track = fs * 0.05;
  let tw = spacedWidth(c, text, track);
  if (tw > maxW) {
    const k = maxW / tw;
    fs *= k;
    c.font = `italic 900 ${fs}px ${FONT.marquee}`;
    track = fs * 0.05;
    tw = spacedWidth(c, text, track);
  }
  const base = cy + fs * 0.34;
  const x0 = cx - tw / 2;
  c.transform(1, 0, SLANT * 0.9, 1, -SLANT * 0.9 * base, 0);
  // Extrusion down and to the right.
  const step = fs * 0.014;
  for (let k = 8; k >= 1; k--) {
    c.fillStyle = k > 5 ? '#3d0907' : k > 2 ? '#6b120d' : '#8f1c14';
    spaced(c, text, x0 + k * step * 0.8, base + k * step * 1.05, track, false);
  }
  // Black keyline.
  c.lineJoin = 'round';
  c.strokeStyle = '#110605';
  c.lineWidth = fs * 0.085;
  spaced(c, text, x0, base, track, true);
  // Cream face with a red pinstripe.
  c.fillStyle = lin(c, 0, base - fs * 0.72, 0, base, [
    [0, '#fffaf0'], [0.46, '#f4e2b4'], [0.47, '#c4251a'], [0.6, '#c4251a'], [0.61, '#f1dca6'], [1, '#d4aa5c'],
  ]);
  spaced(c, text, x0, base, track, false);
  c.strokeStyle = 'rgba(255,255,255,0.55)';
  c.lineWidth = fs * 0.014;
  spaced(c, text, x0 - fs * 0.01, base - fs * 0.012, track, true);
  // A swash underneath: cream over red, tapering at the ends.
  const sy = base + fs * 0.2;
  c.lineCap = 'round';
  for (const [col, off, lw] of [['#7a140d', 0.035, 0.05], ['#f1dca6', 0, 0.03]]) {
    c.strokeStyle = col;
    c.lineWidth = fs * lw;
    c.beginPath();
    c.moveTo(x0 - fs * 0.1, sy + fs * off);
    c.quadraticCurveTo(x0 + tw / 2, sy + fs * (0.06 + off), x0 + tw + fs * 0.1, sy + fs * off - fs * 0.04);
    c.stroke();
  }
  c.restore();
  return fs;
}

function paintLamp(c, spec, lit) {
  const { shape, cx, cy, rx, ry, lines } = spec;
  c.save();
  if (shape === 'round') {
    if (lit) {
      glow(c, cx, cy, rx * 2.3, ry * 2.3, [255, 200, 110], 0.55);
      glow(c, cx, cy, rx * 1.4, ry * 1.4, [255, 236, 170], 0.5);
    }
    // Gold bezel.
    c.fillStyle = lin(c, cx - rx, cy - ry, cx + rx, cy + ry, [[0, '#f0d98a'], [0.5, PALETTE.lampGold], [1, '#6e5418']]);
    c.beginPath();
    c.arc(cx, cy, rx * 1.1, 0, TAU);
    c.fill();
    c.strokeStyle = 'rgba(0,0,0,0.6)';
    c.lineWidth = 1;
    c.stroke();
    // Lens.
    const lr = rx * 0.9;
    const lg = c.createRadialGradient(cx - lr * 0.2, cy - lr * 0.25, lr * 0.05, cx, cy, lr);
    if (lit) {
      lg.addColorStop(0, '#fffdf0');
      lg.addColorStop(0.6, PALETTE.lampCream);
      lg.addColorStop(1, '#ffd77a');
    } else {
      lg.addColorStop(0, '#8d8468');
      lg.addColorStop(0.7, '#5b5440');
      lg.addColorStop(1, '#2f2a1f');
    }
    c.fillStyle = lg;
    c.beginPath();
    c.arc(cx, cy, lr, 0, TAU);
    c.fill();
    // Text.
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const fs = rx * 0.4;
    c.font = `bold ${fs}px ${FONT.plate}`;
    c.fillStyle = lit ? '#c4121a' : '#4a1712';
    const n = lines.length;
    for (let i = 0; i < n; i++) c.fillText(lines[i], cx, cy + (i - (n - 1) / 2) * fs * 1.12);
    // Glass glint.
    c.fillStyle = lit ? 'rgba(255,255,255,0.5)' : 'rgba(255,255,255,0.14)';
    c.beginPath();
    c.ellipse(cx - lr * 0.38, cy - lr * 0.5, lr * 0.3, lr * 0.14, -0.7, 0, TAU);
    c.fill();
  } else {
    if (lit) {
      glow(c, cx, cy, rx * 1.35, ry * 3.4, [255, 210, 80], 0.5);
    }
    c.fillStyle = lin(c, cx, cy - ry, cx, cy + ry, [[0, '#f0d98a'], [0.5, PALETTE.lampGold], [1, '#6e5418']]);
    roundRectPath(c, cx - rx - 3, cy - ry - 3, 2 * rx + 6, 2 * ry + 6, ry + 3);
    c.fill();
    c.strokeStyle = 'rgba(0,0,0,0.6)';
    c.lineWidth = 1;
    c.stroke();
    const lg = c.createLinearGradient(cx, cy - ry, cx, cy + ry);
    if (lit) {
      lg.addColorStop(0, '#fff3a8');
      lg.addColorStop(0.5, '#ffd62e');
      lg.addColorStop(1, '#f0a812');
    } else {
      lg.addColorStop(0, '#7a6215');
      lg.addColorStop(1, '#46370a');
    }
    c.fillStyle = lg;
    roundRectPath(c, cx - rx, cy - ry, 2 * rx, 2 * ry, ry);
    c.fill();
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const fs = ry * 1.12;
    c.font = `bold ${fs}px ${FONT.plate}`;
    c.fillStyle = lit ? '#7c0e0e' : '#2c2208';
    const track = fs * 0.14;
    c.textAlign = 'left';
    const tw = spacedWidth(c, lines[0], track);
    spaced(c, lines[0], cx - tw / 2, cy + fs * 0.04, track, false);
    c.fillStyle = lit ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.1)';
    roundRectPath(c, cx - rx * 0.9, cy - ry * 0.85, rx * 1.8, ry * 0.5, ry * 0.25);
    c.fill();
  }
  c.restore();
}

function lampSpecs(Lo) {
  return {
    open: { shape: 'round', lines: ['ALLEY', 'OPEN'], ...Lo.left },
    ready: { shape: 'round', lines: ['ROLL', 'NOW'], ...Lo.right },
    winner: { shape: 'lozenge', lines: ['WINNER'], ...Lo.loz },
  };
}

/** A recessed black window with a cream bezel, for the digits. */
function paintWindow(c, r, x, y, w, h) {
  c.fillStyle = 'rgba(239,230,207,0.9)';
  roundRectPath(c, x - 3.4, y - 3.4, w + 6.8, h + 6.8, 0.2 * r);
  c.fill();
  c.fillStyle = '#4a3c1c';
  roundRectPath(c, x - 1.4, y - 1.4, w + 2.8, h + 2.8, 0.17 * r);
  c.fill();
  c.fillStyle = lin(c, 0, y, 0, y + h, [[0, '#020102'], [0.6, '#0b0408'], [1, '#14060d']]);
  roundRectPath(c, x, y, w, h, 0.15 * r);
  c.fill();
  c.save();
  roundRectPath(c, x, y, w, h, 0.15 * r);
  c.clip();
  c.fillStyle = lin(c, 0, y, 0, y + h * 0.3, [[0, 'rgba(0,0,0,0.7)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(x, y, w, h * 0.3);
  c.fillStyle = lin(c, x, y, x + w * 0.5, y + h, [[0, 'rgba(255,255,255,0.0)'], [0.2, 'rgba(255,250,240,0.07)'], [0.4, 'rgba(255,255,255,0)']]);
  c.fillRect(x, y, w, h);
  c.restore();
}

function paintGlass(c, g, Lo, rng) {
  const W = g.W;
  const r = g.r;
  const { glassH, bz, ix0, ix1, iy1, iw, ih, rowH, cx } = Lo;
  const paneH = iy1 - bz; // the black glass itself fills the bezel; on a tall screen the fittings start lower
  // Enamel bezel.
  c.fillStyle = lin(c, 0, 0, W, 0, [[0, '#d9a91a'], [0.1, '#f6d44e'], [0.5, '#e2b21f'], [0.9, '#d0a017'], [1, '#8a6208']]);
  c.fillRect(0, 0, W, glassH);
  c.fillStyle = 'rgba(0,0,0,0.5)';
  c.fillRect(0, glassH - 2, W, 2);
  // Black glass.
  c.save();
  roundRectPath(c, ix0, bz, iw, paneH, 0.3 * r);
  c.clip();
  c.fillStyle = lin(c, 0, bz, 0, iy1, [[0, '#08070a'], [0.55, '#0e0c10'], [1, '#08070a']]);
  c.fillRect(ix0, bz, iw, paneH);
  // Warm light from behind the lettering.
  glow(c, cx, bz + paneH * 0.52, iw * 0.46, paneH * 0.56, [90, 30, 40], 0.18);
  // Diagonal reflection across the glass.
  const rg = c.createLinearGradient(ix0, bz, ix0 + iw * 0.5, bz + paneH * 1.6);
  rg.addColorStop(0, 'rgba(255,255,255,0.0)');
  rg.addColorStop(0.18, 'rgba(255,250,240,0.075)');
  rg.addColorStop(0.3, 'rgba(255,250,240,0.0)');
  c.fillStyle = rg;
  c.fillRect(ix0, bz, iw, paneH);
  c.restore();
  c.strokeStyle = 'rgba(0,0,0,0.8)';
  c.lineWidth = 1.5;
  roundRectPath(c, ix0, bz, iw, paneH, 0.3 * r);
  c.stroke();
  // Double pinstripe, cream and gold, with little corner quarter circles.
  const pin = 0.12 * r;
  c.lineWidth = 1.6;
  c.strokeStyle = 'rgba(239,230,207,0.85)';
  roundRectPath(c, ix0 + pin, bz + pin, iw - 2 * pin, paneH - 2 * pin, 0.2 * r);
  c.stroke();
  c.lineWidth = 0.8;
  c.strokeStyle = 'rgba(201,162,74,0.9)';
  roundRectPath(c, ix0 + pin * 1.7, bz + pin * 1.7, iw - 3.4 * pin, paneH - 3.4 * pin, 0.14 * r);
  c.stroke();

  // Lamps (unlit state).
  const specs = lampSpecs(Lo);
  paintLamp(c, specs.open, false);
  paintLamp(c, specs.ready, false);
  paintLamp(c, specs.winner, false);

  // The score window.
  const S = Lo.score;
  const wx = S.cx - S.w / 2;
  const wy = S.cy - S.h / 2;
  paintWindow(c, r, wx, wy, S.w, S.h);
  for (const d of S.digits) paintSegments(c, d.x, d.y, S.dw, S.dh, null, false);
  // BALLS PLAYED.
  const P = Lo.played;
  paintWindow(c, r, P.cx - P.w / 2, P.cy - P.h / 2, P.w, P.h);
  paintSegments(c, P.x, P.y, P.dw, P.dh, null, false);
  c.font = `bold ${0.12 * rowH}px ${FONT.plate}`;
  c.textBaseline = 'middle';
  c.textAlign = 'left';
  const track = 0.12 * rowH * 0.18;
  const ty = P.cy + 0.004 * rowH;
  const bw = spacedWidth(c, 'BALLS', track);
  const gap = 0.045 * W;
  for (const [txt, x] of [['BALLS', P.cx - P.w / 2 - gap - bw], ['PLAYED', P.cx + P.w / 2 + gap]]) {
    c.fillStyle = 'rgba(0,0,0,0.8)';
    spaced(c, txt, x + 1, ty + 1.2, track, false);
    c.fillStyle = '#f0c030';
    spaced(c, txt, x, ty, track, false);
  }
  // The name, split either side of the score window.
  const words = NAME.trim().split(/\s+/);
  let a;
  let b;
  if (words.length > 1) {
    const half = Math.ceil(words.length / 2);
    a = words.slice(0, half).join(' ');
    b = words.slice(half).join(' ');
  } else {
    const half = Math.ceil(NAME.length / 2);
    a = NAME.slice(0, half);
    b = NAME.slice(half);
  }
  const spanL = wx - 0.02 * W - (ix0 + 0.05 * W);
  const spanR = ix1 - 0.05 * W - (wx + S.w + 0.02 * W);
  const fs0 = 0.34 * ih;
  // Same size on both sides: the smaller fit.
  const probe = (t, span) => {
    c.save();
    c.font = `italic 900 ${fs0}px ${FONT.marquee}`;
    const tw = spacedWidth(c, t.toUpperCase(), fs0 * 0.05);
    c.restore();
    return tw > span ? (fs0 * span) / tw : fs0;
  };
  const fs = Math.min(probe(a, spanL), probe(b, spanR));
  decoWord(c, a.toUpperCase(), (ix0 + 0.05 * W + (wx - 0.02 * W)) / 2, S.cy - 0.02 * ih, fs, spanL);
  decoWord(c, b.toUpperCase(), (wx + S.w + 0.02 * W + (ix1 - 0.05 * W)) / 2, S.cy - 0.02 * ih, fs, spanR);
  // Small diamonds on the pinstripe.
  c.fillStyle = 'rgba(201,162,74,0.9)';
  for (const dx of [-1, 1]) {
    c.save();
    c.translate(cx + dx * 0.22 * W, iy1 - pin * 1.7 - 0.4);
    c.rotate(Math.PI / 4);
    c.fillRect(-2.2, -2.2, 4.4, 4.4);
    c.restore();
  }
}

/** Lit lamp and digit sprites for the dynamic glass. */
function bakeGlassSprites(g, Lo, sc) {
  const specs = lampSpecs(Lo);
  const mk = (spec, pad) => {
    const x = spec.cx - spec.rx - pad;
    const y = spec.cy - spec.ry - pad;
    const w = 2 * spec.rx + 2 * pad;
    const h = 2 * spec.ry + 2 * pad;
    const cv = makeCanvas(w * sc, h * sc);
    const c = cv.getContext('2d');
    c.scale(sc, sc);
    c.translate(-x, -y);
    paintLamp(c, spec, true);
    return { canvas: cv, x, y, w, h };
  };
  const lamps = {
    open: mk(specs.open, specs.open.rx * 1.4),
    ready: mk(specs.ready, specs.ready.rx * 1.4),
    winner: mk(specs.winner, specs.winner.ry * 3),
  };
  const bakeDigits = (dw, dh, dim) => {
    const pad = dw * 0.6;
    const w = dw + 2 * pad + dh * 0.15;
    const h = dh + 2 * pad;
    const out = [];
    for (let d = 0; d < 10; d++) {
      const cv = makeCanvas(w * sc, h * sc);
      const c = cv.getContext('2d');
      c.scale(sc, sc);
      paintSegments(c, pad, pad, dw, dh, DIGIT_MASK[d], true, dim);
      out.push(cv);
    }
    return { cans: out, pad, w, h };
  };
  const big = bakeDigits(Lo.score.dw, Lo.score.dh);
  const small = bakeDigits(Lo.played.dw, Lo.played.dh);
  // The small window over the played count: label, bezel and unlit tubes as one sprite, and a dimmer set of
  // digits. "TO BEAT" and "HIGH SCORE" share the place and the digits; only one is drawn, and only when there
  // is a score to show, so a game with neither has no empty box.
  const P = Lo.played;
  const probe = makeCanvas(4, 4).getContext('2d');
  const fs0 = 0.12 * Lo.rowH;
  probe.font = `bold ${fs0}px ${FONT.plate}`;
  const ballsLeft = P.cx - P.w / 2 - 0.045 * g.W - spacedWidth(probe, 'BALLS', fs0 * 0.18);
  const pitch = P.dw * 1.3;
  const winW = 2 * pitch + P.dw + P.dh * 0.5;
  const winH = P.h;
  const right = ballsLeft - 0.045 * g.W;
  const gap = 0.03 * g.W;
  const bakeWindow = (label, floor) => {
    let fs = fs0;
    probe.font = `bold ${fs}px ${FONT.plate}`;
    let lw = spacedWidth(probe, label, fs * 0.18);
    const avail = right - (Lo.ix0 + 0.06 * g.W) - winW - gap;
    if (lw > avail) {
      fs = fs0 * Math.max(floor, avail / lw);
      probe.font = `bold ${fs}px ${FONT.plate}`;
      lw = spacedWidth(probe, label, fs * 0.18);
    }
    const winX = right - winW;
    const labelX = winX - gap - lw;
    const pad = 8;
    const fx = labelX - pad;
    const fy = P.cy - winH / 2 - pad;
    const fw = right - labelX + 2 * pad;
    const fh = winH + 2 * pad;
    const fcv = makeCanvas(fw * sc, fh * sc);
    const fc = fcv.getContext('2d');
    fc.scale(sc, sc);
    fc.translate(-fx, -fy);
    paintWindow(fc, g.r, winX, P.cy - winH / 2, winW, winH);
    const slots = [];
    for (let i = 0; i < 3; i++) {
      const sx = winX + winW / 2 + (i - 1) * pitch - P.dw / 2;
      slots.push({ x: sx, y: P.cy - P.dh / 2 });
      paintSegments(fc, sx, P.cy - P.dh / 2, P.dw, P.dh, null, false);
    }
    fc.font = `bold ${fs}px ${FONT.plate}`;
    fc.textBaseline = 'middle';
    fc.textAlign = 'left';
    fc.fillStyle = 'rgba(0,0,0,0.8)';
    spaced(fc, label, labelX + 1, P.cy + 0.004 * Lo.rowH + 1.2, fs * 0.18, false);
    fc.fillStyle = '#f0c030';
    spaced(fc, label, labelX, P.cy + 0.004 * Lo.rowH, fs * 0.18, false);
    return { frame: { canvas: fcv, x: fx, y: fy, w: fw, h: fh }, slots };
  };
  const digits = bakeDigits(P.dw, P.dh, 0.62);
  const toBeat = { ...bakeWindow('TO BEAT', 0.6), digits };
  const best = { ...bakeWindow('HIGH SCORE', 0.4), digits };
  return { lamps, big, small, toBeat, best };
}

// ---------------------------------------------------------------- the machine: all of it

/** Paint the whole machine onto a context whose transform maps lane units to its pixels. */
export function paintMachine(c, g, Lo, sc) {
  const rng = makeRng(2468);
  paintCabinet(c, g, Lo);
  paintBoard(c, g, Lo, rng, sc);
  paintCork(c, g, rng, sc);
  paintRamp(c, g, rng, sc);
  paintFoulLine(c, g, rng);
  paintNearEnd(c, g);
  paintRingsAndNumerals(c, g);
  paintRails(c, g, Lo, rng, sc);
  paintPlate(c, g, rng);
  paintChute(c, g, rng);
  // The coin plate and the lever, on their own random stream so the weathering above is the same as ever.
  const prng = makeRng(9011);
  paintPlateChips(c, g, prng);
  paintCoinPlate(c, g, prng);
  paintLeverPlate(c, g, prng);
  // Nets stand over the board's sides and back: the sides run up to the rail under the glass, the back hangs from it
  // in front of the back panel.
  const railY = g.glassY - Lo.nbB;
  if (Lo.nbS > 1) {
    paintNet(c, g, rng, g.bx0 - Lo.nbS, railY, g.bx0, g.lipY, 'right', sc);
    paintNet(c, g, rng, g.bx1, railY, g.bx1 + Lo.nbS, g.lipY, 'left', sc);
  }
  paintNet(c, g, rng, g.bx0 - Lo.nbS, railY, g.bx1 + Lo.nbS, g.boardY0, 'bottom', sc);
  paintShoeBand(c, g);
  paintBackRail(c, g, Lo);
  paintGlass(c, g, Lo, rng);

  // Light falloff: the lane darkens toward the near end and the corners.
  const vg = c.createRadialGradient(g.W * 0.42, g.L * 0.38, g.W * 0.4, g.W * 0.5, g.L * 0.5, g.L * 0.7);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.30)');
  c.fillStyle = vg;
  c.fillRect(0, g.glassY, g.W, g.L - g.glassY);
}

/**
 * Where the machine's pixels go: one pixel scale (at most `want`), cut into horizontal bands that stay
 * under the canvas limits. Neighbouring bands share TILE_PAD rows so no seam can show.
 */
function planTiles(wLane, hLane, want) {
  let sc = Math.max(0.05, want);
  sc = Math.min(sc, (MAX_SIDE - 2 * TILE_PAD - 8) / wLane);
  sc = Math.min(sc, Math.sqrt(MAX_TOTAL_PIXELS / (wLane * hLane)));
  const wPx = Math.max(1, Math.ceil(wLane * sc));
  sc = wPx / wLane;
  const hPx = Math.max(1, Math.ceil(hLane * sc));
  const maxRows = Math.max(64, Math.floor(Math.min(MAX_SIDE, MAX_TILE_PIXELS / wPx)) - 2 * TILE_PAD - 8);
  const n = Math.max(1, Math.ceil(hPx / maxRows));
  const tiles = [];
  for (let k = 0; k < n; k++) {
    const r0 = Math.round((k * hPx) / n);
    const r1 = Math.round(((k + 1) * hPx) / n);
    const a = k > 0 ? r0 - TILE_PAD : 0;
    const b = k < n - 1 ? r1 + TILE_PAD : hPx;
    tiles.push({ row0: a, rows: b - a });
  }
  return { sc, wPx, hPx, tiles };
}

function bakeMachine(g, want) {
  const plan = planTiles(g.W, g.L, want);
  const sc = plan.sc;
  const Lo = layoutOf(g);
  const tiles = [];
  for (const t of plan.tiles) {
    const cv = makeCanvas(plan.wPx, t.rows);
    const c = cv.getContext('2d');
    c.translate(0, -t.row0);
    c.scale(sc, sc);
    paintMachine(c, g, Lo, sc);
    tiles.push({ canvas: cv, y0: t.row0 / sc, h: t.rows / sc });
  }
  const sprites = bakeGlassSprites(g, Lo, sc);
  const slot = bakeSlotOverlay(g, sc);
  const hand = bakeHandParts(g, sc);
  return { tiles, scale: sc, layout: Lo, sprites, slot, hand };
}

// ---------------------------------------------------------------- the room behind the machine

/** The arcade carpet. `opt.tile`: no light pool and no dark corners, and shapes wrap round the edges, so it repeats without a seam. */
export function bakeBackdrop(w, h, opt = {}) {
  const cv = makeCanvas(w, h);
  const c = cv.getContext('2d');
  const rng = makeRng(77);
  c.fillStyle = '#100c18';
  c.fillRect(0, 0, w, h);
  // Arcade carpet: dark ground, scattered confetti shapes in teal, magenta and amber.
  const unit = Math.max(8, Math.min(w, h) / 38);
  const cols = ['#18b3b0', '#e0359a', '#e8a826', '#5b57d6'];
  const n = Math.round((w * h) / (unit * unit * 6));
  for (let i = 0; i < n; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const col = cols[Math.floor(rng() * cols.length)];
    const k = rng();
    c.globalAlpha = 0.16 + rng() * 0.2;
    c.strokeStyle = col;
    c.fillStyle = col;
    c.lineWidth = unit * 0.14;
    const rot = rng() * TAU;
    const offs = opt.tile ? [-1, 0, 1] : [0];
    for (const ox of offs) for (const oy of offs) {
    if (opt.tile && ((ox < 0 && x > unit) || (ox > 0 && x < w - unit) || (oy < 0 && y > unit) || (oy > 0 && y < h - unit))) continue;
    c.save();
    c.translate(x + ox * w, y + oy * h);
    c.rotate(rot);
    if (k < 0.3) {
      c.beginPath();
      c.moveTo(-unit * 0.5, 0);
      c.lineTo(-unit * 0.25, -unit * 0.25);
      c.lineTo(0, 0);
      c.lineTo(unit * 0.25, -unit * 0.25);
      c.lineTo(unit * 0.5, 0);
      c.stroke();
    } else if (k < 0.55) {
      c.beginPath();
      c.moveTo(0, -unit * 0.3);
      c.lineTo(unit * 0.3, unit * 0.25);
      c.lineTo(-unit * 0.3, unit * 0.25);
      c.closePath();
      c.stroke();
    } else if (k < 0.8) {
      c.beginPath();
      c.arc(0, 0, unit * 0.18, 0, TAU);
      c.fill();
    } else {
      c.fillRect(-unit * 0.2, -unit * 0.07, unit * 0.4, unit * 0.14);
    }
    c.restore();
    }
  }
  c.globalAlpha = 1;
  // Weave: fine dark crosshatch.
  c.fillStyle = 'rgba(0,0,0,0.16)';
  for (let y = 0; y < h; y += 3) c.fillRect(0, y, w, 1);
  if (opt.tile) return cv;
  // The machine's own light spills on the floor; the corners fall away.
  const rg = c.createRadialGradient(w / 2, h * 0.45, 0, w / 2, h * 0.45, Math.max(w, h) * 0.75);
  rg.addColorStop(0, 'rgba(255,170,90,0.16)');
  rg.addColorStop(0.45, 'rgba(60,20,40,0.05)');
  rg.addColorStop(1, 'rgba(0,0,0,0.8)');
  c.fillStyle = rg;
  c.fillRect(0, 0, w, h);
  return cv;
}

// ---------------------------------------------------------------- the view

/**
 * @param {{ geo: object, tuning: object }} opts
 */
export function createView({ geo, tuning }) {
  let g = geo;
  let cosmic = null; // the Cosmic scene's pieces (cosmic.js), or null: everything below is Classic
  let tu = tuning;

  let machine = null; // { tiles, scale, layout, sprites, slot, key, want }
  let backdrop = null;
  let woodTex = null; // [Uint32Array x 9]
  let ballGfx = null; // { key, rpx, sph, overlay, shadowSoft, shadowTight }
  const balls = new Map(); // id -> state
  let frameNo = 0;
  let builds = 0;
  let lastBuildMs = 0;
  let lastRasters = 0;
  let lastWait = null; // the chute's count and clock at the last draw, and the ball now rolling in (or null)
  let lastWaitMs = 0;
  let arrival = null; // { i, n, t0 }
  let load = null; // the lever's balls coming down together: { from, n, t0, plan } (load.js)

  function geoKey() {
    const parts = [g.W, g.H, g.G, g.L, g.r, g.x0, g.x1, g.y1, g.lipY, g.rampBaseY, g.rampH, g.nearFoulY, g.bx0, g.bx1, g.boardY0, g.boardY1,
      g.troughY, g.glassY, g.lipH, g.lipT, g.chute.x, g.chute.y0, g.chute.y1, g.chute.w, g.chute.step,
      g.slot.x, g.slot.y, g.slot.w, g.slot.h, g.coin.x, g.coin.y, g.coin.r, g.lever.x, g.lever.y0, g.lever.y1, g.lever.r];
    for (const ring of g.rings) parts.push(ring.cx, ring.cy, ring.R, ring.hole.x, ring.hole.y, ring.hole.R, ring.shoe ? 1 : 0);
    return parts.map((v) => Math.round(v * 100)).join(',');
  }

  function pixelScale(ctx) {
    let s = 1;
    if (typeof ctx.getTransform === 'function') {
      const m = ctx.getTransform();
      s = Math.hypot(m.a, m.b);
    }
    if (!(s > 0) || !Number.isFinite(s)) s = 1;
    return Math.round(s * 100) / 100;
  }

  const drop = (cnv) => {
    if (cnv && typeof cnv.width === 'number') cnv.width = cnv.height = 0;
  };

  function releaseMachine() {
    if (machine) {
      for (const t of machine.tiles) {
        drop(t.canvas);
        if (t.sun) drop(t.canvas === t.sun ? t.plain : t.sun);
      }
      drop(machine.slot.canvas);
      if (machine.sprites.toBeat) {
        drop(machine.sprites.toBeat.frame.canvas);
        drop(machine.sprites.best.frame.canvas);
        for (const cn of machine.sprites.toBeat.digits.cans) drop(cn);
      }
      if (machine.hand) {
        drop(machine.hand.coin.face.canvas);
        drop(machine.hand.coin.edge.canvas);
        drop(machine.hand.coin.shadow.canvas);
        drop(machine.hand.knob.canvas);
      }
      for (const k of Object.keys(machine.sprites.lamps)) drop(machine.sprites.lamps[k].canvas);
      for (const set of [machine.sprites.big, machine.sprites.small]) for (const cn of set.cans) drop(cn);
    }
    machine = null;
  }

  function releaseBalls() {
    for (const st of balls.values()) drop(st.canvas);
    balls.clear();
    if (ballGfx) {
      drop(ballGfx.overlay);
      for (const sh of ballGfx.shadows) drop(sh);
    }
    ballGfx = null;
  }

  function ensure(ctx) {
    const want = pixelScale(ctx);
    const key = cosmic ? `c${geoKey()}` : geoKey();
    if (!machine || machine.key !== key || machine.want !== want) {
      const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
      releaseMachine();
      machine = cosmic ? cosmic.bake(g, want) : bakeMachine(g, want);
      machine.key = key;
      machine.want = want;
      builds += 1;
      lastBuildMs = (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
    }
    if (cosmic) {
      const rpx = Math.max(10, Math.min(cosmic.MAX_BALL_PX, Math.round(g.r * machine.scale)));
      if (!ballGfx || ballGfx.rpx !== rpx) {
        releaseBalls();
        ballGfx = { rpx, sph: { D: 0 }, overlay: null, shadows: [], k: g.r / rpx };
      }
      return;
    }
    if (!woodTex) woodTex = WOODS.map(bakeWood);
    // Ball raster size: the ball's radius in device pixels, capped.
    const rpx = Math.max(10, Math.min(MAX_BALL_PX, Math.round(g.r * machine.scale)));
    if (!ballGfx || ballGfx.rpx !== rpx) {
      releaseBalls();
      const sph = bakeSphere(rpx);
      ballGfx = {
        rpx,
        sph,
        overlay: bakeBallOverlay(rpx, sph.D),
        shadows: [0, 0.3, 0.6, 1].map((k) => bakeShadow(Math.round(rpx * 1.5), k)),
        k: g.r / rpx, // lane units per ball-raster pixel
      };
    }
  }

  // ---- ball orientation

  function initMatrix(m, id) {
    const rng = makeRng(id * 7919 + 13);
    let x;
    let y;
    let z;
    let l;
    do {
      x = rng() * 2 - 1;
      y = rng() * 2 - 1;
      z = rng() * 2 - 1;
      l = x * x + y * y + z * z;
    } while (l > 1 || l < 0.01);
    l = Math.sqrt(l);
    // Start from the identity: turning an all-zero matrix leaves it zero, and every pixel
    // of the ball then reads the same texel (a plain painted ball with no grain).
    m.fill(0);
    m[0] = 1;
    m[4] = 1;
    m[8] = 1;
    turn(m, x / l, y / l, z / l, rng() * TAU);
  }

  /** m = R(axis, a) * m  (R is the rotation about a unit axis by `a`; m maps object to world). */
  function turn(m, ax, ay, az, a) {
    const c = Math.cos(a);
    const s = Math.sin(a);
    const t = 1 - c;
    const r0 = t * ax * ax + c;
    const r1 = t * ax * ay - s * az;
    const r2 = t * ax * az + s * ay;
    const r3 = t * ax * ay + s * az;
    const r4 = t * ay * ay + c;
    const r5 = t * ay * az - s * ax;
    const r6 = t * ax * az - s * ay;
    const r7 = t * ay * az + s * ax;
    const r8 = t * az * az + c;
    const a0 = m[0], a1 = m[1], a2 = m[2], a3 = m[3], a4 = m[4], a5 = m[5], a6 = m[6], a7 = m[7], a8 = m[8];
    m[0] = r0 * a0 + r1 * a3 + r2 * a6;
    m[1] = r0 * a1 + r1 * a4 + r2 * a7;
    m[2] = r0 * a2 + r1 * a5 + r2 * a8;
    m[3] = r3 * a0 + r4 * a3 + r5 * a6;
    m[4] = r3 * a1 + r4 * a4 + r5 * a7;
    m[5] = r3 * a2 + r4 * a5 + r5 * a8;
    m[6] = r6 * a0 + r7 * a3 + r8 * a6;
    m[7] = r6 * a1 + r7 * a4 + r8 * a7;
    m[8] = r6 * a2 + r7 * a5 + r8 * a8;
  }

  function reorth(m) {
    let l = Math.hypot(m[0], m[1], m[2]) || 1;
    m[0] /= l; m[1] /= l; m[2] /= l;
    const d = m[0] * m[3] + m[1] * m[4] + m[2] * m[5];
    m[3] -= d * m[0]; m[4] -= d * m[1]; m[5] -= d * m[2];
    l = Math.hypot(m[3], m[4], m[5]) || 1;
    m[3] /= l; m[4] /= l; m[5] /= l;
    m[6] = m[1] * m[5] - m[2] * m[4];
    m[7] = m[2] * m[3] - m[0] * m[5];
    m[8] = m[0] * m[4] - m[1] * m[3];
  }

  function stateOf(id) {
    let st = balls.get(id);
    if (!st) {
      st = { id, m: new Float64Array(9), px: NaN, py: NaN, ms: NaN, wx: 0, wy: 0, wz: 0, dirty: true, canvas: null, cctx: null, img: null, u32: null, D: 0, seen: 0, nUpd: 0 };
      initMatrix(st.m, id);
      balls.set(id, st);
      if (balls.size > 40) {
        let oldest = null;
        for (const o of balls.values()) if (o !== st && (!oldest || o.seen < oldest.seen)) oldest = o;
        if (oldest) { drop(oldest.canvas); balls.delete(oldest.id); }
      }
    }
    st.seen = frameNo;
    if (st.D !== ballGfx.sph.D && !cosmic) {
      st.D = ballGfx.sph.D;
      st.canvas = makeCanvas(st.D, st.D);
      st.cctx = st.canvas.getContext('2d');
      st.img = st.cctx.createImageData(st.D, st.D);
      st.u32 = new Uint32Array(st.img.data.buffer);
      st.dirty = true;
    }
    return st;
  }

  /**
   * Turn a ball by what it did since the last draw. Rolling: by distance / r about the axis across
   * the direction of travel. In the air: by its last spin rate.
   */
  function spin(st, x, y, mode, nowMs) {
    let dt = nowMs - st.ms;
    if (!(dt > 0)) dt = 0;
    if (dt > 80) dt = 80;
    const r = g.r;
    if (mode === 'roll') {
      if (st.px === st.px) {
        const dx = x - st.px;
        const dy = y - st.py;
        const dist = Math.hypot(dx, dy);
        if (dist > 1e-4 && dist < 8 * r) {
          const a = dist / r;
          // Frame: x right, y up. Travel (dx, -dy); the axis is z cross travel = (dy, dx, 0).
          turn(st.m, dy / dist, dx / dist, 0, a);
          st.dirty = true;
          st.nUpd++;
          if (dt > 0) {
            const k = a / dt;
            st.wx = st.wx * 0.4 + (dy / dist) * k * 0.6;
            st.wy = st.wy * 0.4 + (dx / dist) * k * 0.6;
          }
        } else if (dist <= 1e-4 && dt > 0) {
          st.wx *= 0.6;
          st.wy *= 0.6;
        }
      }
    } else if (dt > 0) {
      const w = Math.hypot(st.wx, st.wy, st.wz);
      if (w > 1e-9) {
        turn(st.m, st.wx / w, st.wy / w, st.wz / w, w * dt);
        st.dirty = true;
        st.nUpd++;
      }
    }
    if (st.nUpd >= 24) {
      reorth(st.m);
      st.nUpd = 0;
    }
    st.px = x;
    st.py = y;
    st.ms = nowMs;
  }

  function raster(st) {
    if (!st.dirty || cosmic) return;
    rasterBall(ballGfx.sph, woodTex[(((st.id - 1) % 9) + 9) % 9], st.m, st.u32);
    st.cctx.putImageData(st.img, 0, 0);
    st.dirty = false;
    lastRasters++;
  }

  // ---- drawing balls

  function groundZ(y) {
    if (y >= g.lipY) return laneZ(g, y);
    if (y <= g.boardY1) return boardZ(g, Math.max(y, g.boardY0));
    const t = (y - g.boardY1) / (g.lipY - g.boardY1);
    return g.boardZ0 * (1 - t) + g.rampH * t;
  }

  /**
   * How far over the board a ball is: 0 on the lane and the ramp, 1 over the board, in between over the gap.
   * The lane is seen from above and the board at a slant, so a ball's look changes as it flies across.
   */
  function overBoard(y) {
    if (y <= g.boardY1) return 1;
    if (y >= g.lipY) return 0;
    return (g.lipY - y) / (g.lipY - g.boardY1);
  }

  /**
   * How far up the screen from its ground point a ball's centre is drawn. Over the board the ball is a sphere
   * standing ON the slanted board, its centre one radius above the surface, plus its height in the air; both
   * rise by LEAN exactly as a wall's top does, so ball and wall agree about who is above whom.
   */
  function ballLift(y, h) {
    return LEAN * (g.r * overBoard(y) + Math.max(0, h));
  }

  // The lamp is up and to the left, so every shadow falls down and to the right, by 0.35 x height.
  // (x, y) is the ground point as drawn; the box it covers is returned. `flat` squashes it onto the slanted board.
  function drawShadow(ctx, x, y, h, fade, flat, st) {
    if (cosmic) return cosmic.shadow(ctx, st, x, y, h, fade, flat, g.r);
    const r = g.r;
    const ky = flat === undefined ? 1 : flat;
    const up = Math.max(0, h);
    const hr = up / r; // height in ball radii
    const sx = x + 0.1 * r + up * 0.35 * 0.55;
    const sy = y + (0.14 * r + up * 0.35 * 0.83) * ky;
    const lvl = Math.min(3, Math.round(hr / 1.6));
    const rad = r * (1.2 + 0.1 * hr);
    const a = Math.max(0.34, 0.78 - 0.09 * hr) * fade;
    ctx.globalAlpha = a;
    ctx.drawImage(ballGfx.shadows[lvl], sx - rad, sy - rad * ky, 2 * rad, 2 * rad * ky);
    const box = [sx - rad, sy - rad * ky, sx + rad, sy + rad * ky];
    // A tight dark contact patch under a ball that is on the surface.
    const ta = Math.max(0, 1 - hr / 1.2) * fade;
    if (ta > 0.02) {
      const tr = r * 1.08;
      ctx.globalAlpha = 0.85 * ta;
      ctx.drawImage(ballGfx.shadows[0], x + 0.06 * r - tr, y + (0.1 * r - tr) * ky, 2 * tr, 2 * tr * ky);
    }
    ctx.globalAlpha = 1;
    return box;
  }

  function drawBallBody(ctx, st, x, y, f, dark, rolling) {
    if (cosmic) {
      cosmic.body(ctx, st, x, y, f, dark, g.r, rolling);
      return;
    }
    const side = st.D * ballGfx.k * f;
    ctx.drawImage(st.canvas, x - side / 2, y - side / 2, side, side);
    ctx.drawImage(ballGfx.overlay, x - side / 2, y - side / 2, side, side);
    if (dark > 0) {
      ctx.fillStyle = `rgba(4,6,6,${dark})`;
      ctx.beginPath();
      ctx.arc(x, y, g.r * f, 0, TAU);
      ctx.fill();
    }
  }

  // A ball in the air is drawn a little larger, as it is nearer the eye; only a little, so it stays the same
  // solid thing next to the walls.
  function sizeFactor(h) {
    return 1 + Math.min(0.25, 0.04 * Math.max(0, h) / g.r);
  }

  /**
   * One more ball in the chute than a moment ago starts it rolling in from the far end. Any other change
   * is drawn at once.
   */
  function trackWaiting(fr) {
    const n = Math.max(0, Math.min(12, Math.floor(fr.waiting || 0)));
    const now = Number.isFinite(fr.nowMs) ? fr.nowMs : (typeof performance !== 'undefined' ? performance.now() : 0);
    const gap = now - lastWaitMs;
    const fresh = lastWait !== null && gap >= 0 && gap < ARRIVE_GAP_MS;
    if (fresh && n === lastWait + 1) {
      arrival = { i: n - 1, n, t0: now };
      load = null;
    } else if (fresh && n > lastWait + 1) {
      // The lever: all the new balls roll down together and knock home one after another.
      load = { from: lastWait, n, t0: now, plan: loadPlan(n - lastWait) };
      arrival = null;
    } else if (fresh && load && n === lastWait - 1) {
      // The first ball was picked up while the others are still coming: they keep coming, one place down.
      load.from -= 1;
      load.n = n;
      arrival = null;
    } else if (n !== lastWait) {
      arrival = null;
      load = null;
    }
    if (arrival && (now < arrival.t0 || now - arrival.t0 >= ARRIVE_MS)) arrival = null;
    if (load && (now < load.t0 || now - load.t0 >= load.plan.total)) load = null;
    lastWait = n;
    lastWaitMs = now;
    return now;
  }

  /** Where the arriving ball is: eased in down the chute, then a small knock back against the ball ahead of it. */
  function arrivalY(a, now, yEnd) {
    const ch = g.chute;
    const yStart = Math.min(yEnd, ch.y0 + g.r);
    const u = Math.max(0, Math.min(1, (now - a.t0) / ARRIVE_MS));
    if (u < 0.8) {
      const k = u / 0.8;
      return yStart + (yEnd - yStart) * k * k;
    }
    return yEnd - 0.12 * g.r * Math.sin(((u - 0.8) / 0.2) * Math.PI);
  }

  function drawWaiting(ctx, fr, now) {
    const ch = g.chute;
    const n = Math.max(0, Math.min(12, Math.floor(fr.waiting || 0)));
    for (let i = 0; i < n; i++) {
      const id = (fr.firstId | 0 || 1) + i;
      const st = stateOf(id);
      let y = ch.y1 - g.r - i * ch.step;
      if (arrival && arrival.i === i && arrival.n === n) {
        // It turns as it comes: the grain follows its travel down the chute.
        y = arrivalY(arrival, now, y);
        spin(st, ch.x, y, 'roll', fr.nowMs || 0);
      } else if (load && i >= load.from && i < load.n) {
        // One of the lever's balls: it comes down the chute at a steady roll and stops dead on the ball
        // ahead (or the stop) at its time in the plan, with a small nudge back.
        const dt = now - load.t0 - load.plan.arrive[i - load.from];
        if (dt < 0) {
          const yy = y + (dt * (ch.y1 - ch.y0)) / load.plan.roll;
          if (yy < Math.min(y, ch.y0 + g.r)) continue; // not in sight yet
          y = yy;
          spin(st, ch.x, y, 'roll', fr.nowMs || 0);
        } else {
          if (dt < KNOCK_MS) y -= 0.14 * g.r * Math.sin((dt / KNOCK_MS) * Math.PI);
          st.px = NaN;
        }
      } else {
        st.px = NaN;
      }
      raster(st);
      drawBallBody(ctx, st, ch.x, y, 0.97, 0.16);
    }
    if (n > 0 && machine.slot) {
      const s = machine.slot;
      ctx.drawImage(s.canvas, s.x, s.y, s.w, s.h);
    }
  }

  function ringOf(b) {
    if (b.hole === 'trough') return null;
    for (const ring of g.rings) if (ring.id === b.hole) return ring;
    return null;
  }

  /** Paint the baked machine again inside one box of the lane (the current clip still applies). */
  function redrawMachine(ctx, x0, y0, x1, y1) {
    const sc = machine.scale;
    for (let i = machine.tiles.length - 1; i >= 0; i--) {
      const t = machine.tiles[i]; // the same order as drawMachine, so shared rows end up the same
      const cv = t.canvas;
      const sx = Math.max(0, Math.floor(x0 * sc));
      const sy = Math.max(0, Math.floor((y0 - t.y0) * sc));
      const sw = Math.min(cv.width, Math.ceil(x1 * sc)) - sx;
      const sh = Math.min(cv.height, Math.ceil((y1 - t.y0) * sc)) - sy;
      if (sw <= 0 || sh <= 0) continue;
      ctx.drawImage(cv, sx, sy, sw, sh, sx / sc, t.y0 + sy / sc, sw / sc, sh / sc);
    }
  }

  /** One half of a ring's wall, painted back over whatever was drawn inside the box [x0, y0, x1, y1]. */
  function wallOver(ctx, ring, near, box) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
    ctx.clip();
    wallPath(ctx, g, ring, near);
    ctx.clip();
    redrawMachine(ctx, box[0], box[1], box[2], box[3]);
    ctx.restore();
  }

  /**
   * The walls that stand between the roller and a ball's GROUND position go back over what was drawn in `box`
   * (the ball's drawn disc, and its shadow): the near half of every ring the ground point is inside, and the far
   * half of every ring it is beyond. A ball high in the air is drawn higher up the screen, never over a wall.
   */
  function wallsOver(ctx, gx, gy, box) {
    for (const ring of g.rings) {
      const dx = gx - ring.cx;
      const dy = gy - ring.cy;
      // The horseshoe has only a near wall (its arc), and the arms cover nothing: a ball in its lower corners is in front of it.
      if (ring.shoe) {
        if (dy < 0 || !insideRing(ring, gx, gy)) continue;
        const wb = wallBox(g, ring, true);
        if (wb[0] > box[2] || wb[2] < box[0] || wb[1] > box[3] || wb[3] < box[1]) continue;
        wallOver(ctx, ring, true, [Math.max(box[0], wb[0]), Math.max(box[1], wb[1]), Math.min(box[2], wb[2]), Math.min(box[3], wb[3])]);
        continue;
      }
      const inside = dx * dx + dy * dy < ring.R * ring.R;
      if (!inside && dy >= 0) continue;
      // Inside a ring only its near half is in front; beyond a ring both halves are (far first, as they were painted).
      for (const near of inside ? [true] : [false, true]) {
        const wb = wallBox(g, ring, near);
        if (wb[0] > box[2] || wb[2] < box[0] || wb[1] > box[3] || wb[3] < box[1]) continue;
        wallOver(ctx, ring, near, [Math.max(box[0], wb[0]), Math.max(box[1], wb[1]), Math.min(box[2], wb[2]), Math.min(box[3], wb[3])]);
      }
    }
  }

  function unionBox(a, b) {
    return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
  }

  /**
   * One ball: its shadow on the ground, then the ball (lifted up the screen by ballLift), then,
   * over the board, the walls in front of its ground position. A dropping ball sinks into its hole.
   */
  function drawOneBall(ctx, b, st) {
    const gy = boardScreenY(g, b.y);
    if (b.st === ST.DROP) {
      // It falls: down a hole is down the screen (LEAN px per px of depth), so the hole's near edge, and the
      // wall in front of it, come up over the ball until it is gone. It does not shrink or fade away.
      const u = Math.min(1, Math.max(0, b.t / DROP_S));
      const ring = ringOf(b);
      const hole = ring && ring.hole;
      const depth = 4 * g.r * u * u;
      const cyd = gy - ballLift(b.y, 0) + LEAN * depth;
      const f = 1 - 0.1 * u;
      let rr = g.r * f + 1;
      if (cosmic) {
        cosmic.sink(ctx, st, b, ring, g, b.x, cyd, f, u);
        rr = cosmic.reach(st, rr);
      }
      ctx.save();
      ctx.beginPath();
      if (hole) {
        // What shows: the part of the ball still above the board (above the hole's middle line), and the part
        // seen down through the hole's opening.
        const hy = boardScreenY(g, hole.y);
        ctx.ellipse(hole.x, hy, hole.R, TILT * hole.R, 0, 0, TAU);
        ctx.rect(b.x - 2 * g.r, hy - 6 * g.r, 4 * g.r, 6 * g.r);
      } else {
        // Into the trough, or the gap before the board: it goes down behind the near edge.
        const edge = b.y <= g.boardY1 ? g.boardY1 : g.lipY;
        ctx.rect(g.bx0, edge - 6 * g.r, g.bx1 - g.bx0, 6 * g.r);
      }
      ctx.clip();
      drawBallBody(ctx, st, b.x, cyd, f, 0.1 + 0.7 * u);
      ctx.restore();
      if (ring) wallsOver(ctx, hole.x, hole.y, [b.x - rr, cyd - rr, b.x + rr, cyd + rr]);
      return;
    }
    const h = b.z - groundZ(b.y);
    const ob = overBoard(b.y);
    const inGap = b.y > g.boardY1 && b.y < g.lipY;
    const sb = drawShadow(ctx, b.x, gy, h, inGap && b.st === ST.AIR ? 0.7 : 1, 1 - ob * (1 - TILT), st);
    const f = sizeFactor(h);
    const dy = gy - ballLift(b.y, h);
    drawBallBody(ctx, st, b.x, dy, f, 0, true);
    if (b.y < g.boardY1) {
      const rr = cosmic ? cosmic.reach(st, g.r * f + 1) : g.r * f + 1;
      wallsOver(ctx, b.x, b.y, unionBox(sb, [b.x - rr, dy - rr, b.x + rr, dy + rr]));
    }
  }

  function drawBalls(ctx, fr) {
    const list = fr.balls || [];
    const nowMs = fr.nowMs || 0;
    // Update every ball's orientation first, so the passes below are pure drawing.
    const states = new Array(list.length);
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      const st = stateOf(b.id);
      spin(st, b.x, b.y, b.st === ST.AIR ? 'air' : 'roll', nowMs);
      raster(st);
      states[i] = st;
    }
    // Far to near by ground position. First what rolls or rests off the board; then every ball over the board,
    // rolling, flying or dropping, in one pass so a wall covers any ball behind it; then balls in flight
    // over the lane (nothing stands in front of those).
    const order = [];
    for (let i = 0; i < list.length; i++) order.push(i);
    order.sort((a, b) => list[a].y - list[b].y || a - b);
    for (const pass of [0, 1, 2]) {
      for (const i of order) {
        const b = list[i];
        const over = b.y < g.boardY1;
        if (pass === 0 && (over || b.st === ST.AIR || b.st === ST.DROP)) continue;
        if (pass === 1 && !over) continue;
        if (pass === 2 && (over || (b.st !== ST.AIR && b.st !== ST.DROP))) continue;
        drawOneBall(ctx, b, states[i]);
      }
    }
  }

  // ---- ring hits (CONTRACT-alley 26): drawn live from the hit's numbers and age, nothing cached
  const HIT_LIFE = 700;
  const HIT_MIN_POWER = 0.12;
  const HIT_MAX = 8;
  const HIT_INK = { glow: '#fff6dc', arc: '#ffd88a', core: '#ffffff', ghost: '#efe6cf', shock: '#fff1cc' };

  function drawHits(ctx, fr) {
    const list = fr.hits;
    if (!list || !list.length || !Number.isFinite(fr.nowMs)) return;
    const rings = g.rings;
    const rise = wallRise(g);
    const s = g.r / 39;
    const rimW = wallWidth(g);
    let clipped = false;
    let n = 0;
    for (let i = 0; i < list.length && n < HIT_MAX; i++) {
      const h = list[i];
      if (!h || !(h.power >= HIT_MIN_POWER) || !Number.isFinite(h.x) || !Number.isFinite(h.y) || !Number.isFinite(h.t0)) continue;
      const age = fr.nowMs - h.t0;
      if (!(age >= 0 && age <= HIT_LIFE)) continue;
      let ring = null;
      for (let k = 0; k < rings.length; k++) if (rings[k].id === h.ring) { ring = rings[k]; break; }
      if (!ring) continue;
      n++;
      if (!clipped) {
        clipped = true;
        ctx.save();
        ctx.beginPath();
        ctx.rect(g.bx0, g.glassY, g.bx1 - g.bx0, g.boardY1 - g.glassY);
        ctx.clip();
        ctx.lineCap = 'round';
      }
      const p = h.power > 1 ? 1 : h.power;
      const ink = cosmic ? cosmic.hitInk(ring) : HIT_INK;
      const R = ring.R;
      const cx = ring.cx;
      const cy = boardScreenY(g, ring.cy) - rise; // the rim's centre on the screen
      const a = Math.atan2(h.y - ring.cy, h.x - ring.cx);
      const px = cx + R * Math.cos(a);
      const py = cy + TILT * R * Math.sin(a);
      // The rim is a circle on the board plane, drawn squashed by TILT: strokes are thinner up and down.
      // The horseshoe is only its lower half: its rim strokes are cut to the arc (angles 0 to PI).
      const shoe = !!ring.shoe;
      const rim = (x, y, rad, a0, a1, lw, free) => {
        if (shoe && !free) {
          a0 = Math.max(0, a0);
          a1 = Math.min(Math.PI, a1);
          if (!(a1 > a0)) return;
        }
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(1, TILT);
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.arc(0, 0, rad, a0, a1);
        ctx.stroke();
        ctx.restore();
      };

      // Rim flash: a bright arc around the contact angle, fading over 260 ms, with a short whole-rim glow behind it.
      if (age < 260) {
        const k = 1 - age / 260;
        const k2 = k * k;
        if (p > 0.5 && age < 140) {
          ctx.globalAlpha = 0.3 * p * (1 - age / 140);
          ctx.strokeStyle = ink.glow;
          rim(cx, cy, R, 0, TAU, rimW * 1.1);
        }
        const half = (0.3 + 0.55 * p) * (1 + 0.5 * (1 - k));
        ctx.strokeStyle = ink.arc;
        ctx.globalAlpha = 0.62 * k * (0.45 + 0.55 * p);
        rim(cx, cy, R, a - half, a + half, rimW * (2.2 + 2.4 * p));
        ctx.strokeStyle = ink.core;
        ctx.globalAlpha = Math.min(1, 1.2 * k2) * (0.5 + 0.5 * p);
        rim(cx, cy, R, a - half * 0.7, a + half * 0.7, rimW * 1.15);
      }

      // Rim shiver: two ghost outlines swinging either side of the rim.
      if (p > 0.35 && age < 300) {
        const u = age / 300;
        const dx = (2.5 + 4.5 * p) * s * (1 - u) * (1 - u) * Math.sin(age * 0.07);
        ctx.strokeStyle = ink.ghost;
        ctx.globalAlpha = 0.5 * (1 - u);
        rim(cx + dx, cy, R, 0, TAU, Math.max(1, 1.6 * s));
        rim(cx - dx, cy, R, 0, TAU, Math.max(1, 1.6 * s));
      }

      // Shock circle: a soft ring opening at the contact point, flat on the board's plane.
      if (p > 0.6 && age < 340) {
        const u = age / 340;
        const e = 1 - (1 - u) * (1 - u);
        ctx.strokeStyle = ink.shock;
        ctx.globalAlpha = 0.7 * (1 - u) * (1 - u) * ((p - 0.4) / 0.6);
        // On the horseshoe it opens as a half circle facing the board's middle, never a whole ellipse.
        rim(px, py, (8 + 95 * e * (0.6 + 0.4 * p)) * s, shoe ? a + Math.PI / 2 : 0, shoe ? a + 1.5 * Math.PI : TAU, (1.2 + 4.5 * (1 - u)) * s, true);
      }
    }
    if (clipped) {
      ctx.restore();
      ctx.globalAlpha = 1;
    }
  }

  function drawHand(ctx, fr) {
    const h = fr.hand;
    if (!h) return;
    const st = stateOf(h.id);
    spin(st, h.x, h.y, 'roll', fr.nowMs || 0);
    raster(st);
    const lift = 0.8 * g.r;
    drawShadow(ctx, h.x, h.y, lift, 1, 1, st);
    drawBallBody(ctx, st, h.x, h.y, sizeFactor(lift) * 1.07, 0);
  }

  /** The lane-space rows the canvas can show under the current transform (any rotation), or null if unknown. */
  function visibleRows(ctx) {
    const cvn = ctx.canvas;
    if (!cvn || typeof ctx.getTransform !== 'function') return null;
    const m = ctx.getTransform();
    const det = m.a * m.d - m.b * m.c;
    const w = cvn.width;
    const h = cvn.height;
    if (!(Math.abs(det) > 1e-12) || !(w > 0) || !(h > 0)) return null;
    let lo = Infinity;
    let hi = -Infinity;
    for (const [X, Y] of [[0, 0], [w, 0], [0, h], [w, h]]) {
      const y = (-m.b * (X - m.e) + m.a * (Y - m.f)) / det;
      if (y < lo) lo = y;
      if (y > hi) hi = y;
    }
    if (!(lo <= hi)) return null;
    return [lo, hi];
  }

  /** The baked bands, lowest first so each upper band's soft edge lies over the next one's matching rows. */
  function drawMachine(ctx) {
    const rows = visibleRows(ctx);
    const tiles = machine.tiles;
    for (let k = tiles.length - 1; k >= 0; k--) {
      const t = tiles[k];
      if (rows && (t.y0 + t.h < rows[0] - 1 || t.y0 > rows[1] + 1)) continue;
      ctx.drawImage(t.canvas, 0, t.y0, g.W, t.h);
    }
  }

  function drawGlass(ctx, fr) {
    const sp = machine.sprites;
    const Lo = machine.layout;
    const lamps = fr.lamps || {};
    const nowMs = fr.nowMs || 0;
    const put = (L) => ctx.drawImage(L.canvas, L.x, L.y, L.w, L.h);
    // ALLEY OPEN and ROLL NOW are separate lamps. A frame with no `ready` still lights both with `open`.
    if (lamps.open) put(sp.lamps.open);
    if (lamps.ready === undefined ? lamps.open : lamps.ready) put(sp.lamps.ready);
    // The winner lamp flashes when it is on.
    if (lamps.winner && ((nowMs / 170) | 0) % 4 !== 3) put(sp.lamps.winner);
    let score = Math.floor(fr.score || 0);
    if (score < 0) score = 0;
    if (score > 999) score = 999;
    const dg = [Math.floor(score / 100) % 10, Math.floor(score / 10) % 10, score % 10];
    const lit = [score >= 100, score >= 10, true];
    const big = sp.big;
    for (let i = 0; i < 3; i++) {
      if (!lit[i]) continue;
      const d = Lo.score.digits[i];
      ctx.drawImage(big.cans[dg[i]], d.x - big.pad, d.y - big.pad, big.w, big.h);
    }
    let played = Math.floor(fr.played || 0);
    if (played < 0) played = 0;
    if (played > 9) played = 9;
    const sm = sp.small;
    ctx.drawImage(sm.cans[played], Lo.played.x - sm.pad, Lo.played.y - sm.pad, sm.w, sm.h);
    // The score to beat, in dimmer digits, in its own small window. No score, no window.
    // A saved high score (one iPad) takes the place of the score to beat (two iPads).
    const hasBest = typeof fr.best === 'number' && Number.isFinite(fr.best);
    if (hasBest || (typeof fr.toBeat === 'number' && Number.isFinite(fr.toBeat))) {
      const tb = hasBest ? sp.best : sp.toBeat;
      const f = tb.frame;
      ctx.drawImage(f.canvas, f.x, f.y, f.w, f.h);
      let v = Math.floor(hasBest ? fr.best : fr.toBeat);
      if (v < 0) v = 0;
      if (v > 999) v = 999;
      const td = [Math.floor(v / 100) % 10, Math.floor(v / 10) % 10, v % 10];
      const tl = [v >= 100, v >= 10, true];
      for (let i = 0; i < 3; i++) {
        if (!tl[i]) continue;
        const sl = tb.slots[i];
        ctx.drawImage(tb.digits.cans[td[i]], sl.x - tb.digits.pad, sl.y - tb.digits.pad, tb.digits.w, tb.digits.h);
      }
    }
  }

  /** The lever's knob and arm, on the left rail: `fr.lever` 0 at rest to 1 pulled all the way. */
  function drawLever(ctx, fr) {
    const K = machine.hand.knob;
    const lv = g.lever;
    const v = Number.isFinite(fr.lever) ? Math.max(0, Math.min(1, fr.lever)) : 0;
    ctx.drawImage(K.canvas, lv.x + K.x, lv.y0 + v * (lv.y1 - lv.y0) + K.y, K.w, K.h);
  }

  /**
   * The dime, over everything: `fr.coin` is null or { x, y, drop }. Off its rest it is lifted a little (larger,
   * a longer softer shadow). From drop 0 to 0.5 it moves to the slit and turns edge on; from 0.5 to 1 it
   * slides down the slit into the dark, until nothing shows.
   */
  function drawCoin(ctx, fr) {
    const cn = fr.coin;
    if (!cn || !Number.isFinite(cn.x) || !Number.isFinite(cn.y)) return;
    const C = machine.hand.coin;
    const R = C.R;
    const sl = g.slot;
    const p = Math.max(0, Math.min(1, Number.isFinite(cn.drop) ? cn.drop : 0));
    const away = Math.min(1, Math.hypot(cn.x - g.coin.x, cn.y - g.coin.y) / (2.2 * R));
    const lift = away * away * (3 - 2 * away);
    let x = cn.x;
    let y = cn.y;
    let turn = 0;
    let u = 0;
    if (p > 0) {
      const a = Math.min(1, p / 0.5);
      turn = a * a * (3 - 2 * a);
      x += (sl.x - x) * turn;
      y += (sl.y - y) * turn;
      u = Math.max(0, (p - 0.5) / 0.5);
    }
    const s = 1 + 0.08 * lift * (1 - turn);
    const sx = Math.max(0.02, Math.cos(turn * Math.PI / 2));
    const ew = C.edge.w * Math.sin(turn * Math.PI / 2) * s;
    const fw = 2 * R * s * sx;
    const left = x - (fw + ew) / 2;
    if (u > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(sl.x - sl.w / 2 - 1, sl.y - sl.h / 2, sl.w + 2, sl.h);
      ctx.clip();
      y += u * u * (sl.h / 2 + R + 2);
    }
    // Shadow: down and to the right, longer and softer the higher it is, gone as it goes into the slit.
    const sa = (0.55 - 0.2 * lift) * Math.max(0, 1 - 2.5 * u);
    if (sa > 0.01) {
      const sr = C.shadow.r * (0.72 + 0.28 * lift) * s;
      ctx.globalAlpha = sa;
      ctx.drawImage(C.shadow.canvas, x + (0.12 + 0.4 * lift) * R - sr * Math.max(0.3, sx), y + (0.2 + 0.6 * lift) * R - sr, 2 * sr * Math.max(0.3, sx), 2 * sr);
      ctx.globalAlpha = 1;
    }
    if (ew > 0.05) ctx.drawImage(C.edge.canvas, left + fw, y - R * s, ew, 2 * R * s);
    const F = C.face;
    ctx.drawImage(F.canvas, left - (F.off - R) * s * sx, y - F.off * s, F.size * s * sx, F.size * s);
    if (u > 0) {
      ctx.fillStyle = `rgba(0,0,0,${0.7 * u})`;
      ctx.fillRect(sl.x - sl.w / 2 - 1, sl.y - sl.h / 2, sl.w + 2, sl.h);
      ctx.restore();
    }
  }

  return {
    /**
     * The scene: what cosmic.js makes, or null for Classic. The machine is baked again at the next draw; the balls
     * stay where they are. The caller owns the scene and disposes of it.
     */
    setScene(next) {
      const c = next || null;
      if (c === cosmic) return;
      releaseMachine();
      releaseBalls();
      if (backdrop) drop(backdrop.canvas);
      backdrop = null;
      woodTex = null;
      cosmic = c;
    },

    /** New geometry: the machine is baked again at the next draw if anything changed. */
    setGeo(geo2, tuning2) {
      g = geo2;
      tu = tuning2;
    },

    /**
     * @param {CanvasRenderingContext2D} ctx lane transform already applied
     * @param {object} fr the frame of CONTRACT-alley 6
     */
    draw(ctx, fr) {
      ensure(ctx);
      frameNo++;
      lastRasters = 0;
      if (cosmic) cosmic.begin(fr, g, ballGfx.rpx, stateOf);
      drawMachine(ctx);
      drawGlass(ctx, fr);
      drawLever(ctx, fr);
      if (cosmic) cosmic.under(ctx, g);
      drawWaiting(ctx, fr, trackWaiting(fr));
      drawBalls(ctx, fr);
      drawHits(ctx, fr);
      if (cosmic) cosmic.over(ctx, g);
      drawHand(ctx, fr);
      drawCoin(ctx, fr);
      ctx.globalAlpha = 1;
    },

    /** Free the cached bitmaps. The view bakes them again if it is drawn after this. */
    dispose() {
      lastWait = null;
      arrival = null;
      load = null;
      releaseMachine();
      releaseBalls();
      woodTex = null;
      if (backdrop) drop(backdrop.canvas);
      backdrop = null;
    },

    /**
     * The dark room behind the machine. Identity transform, device pixels.
     * @param {CanvasRenderingContext2D} ctx
     * @param {number} wPx canvas width in device pixels
     * @param {number} hPx canvas height in device pixels
     * @param {{lane:object,cfg:object,w:number,h:number,solo:boolean}} [room] Cosmic only: where this screen looks in the room
     */
    drawBackdrop(ctx, wPx, hPx, room) {
      if (cosmic) {
        cosmic.backdrop(ctx, wPx, hPx, room);
        return;
      }
      const w = Math.max(1, Math.round(wPx));
      const h = Math.max(1, Math.round(hPx));
      const key = `${w}x${h}`;
      if (!backdrop || backdrop.key !== key) {
        if (backdrop) drop(backdrop.canvas);
        backdrop = { key, canvas: bakeBackdrop(w, h) };
      }
      ctx.drawImage(backdrop.canvas, 0, 0, w, h);
    },

    /**
     * The seam target, in room coordinates (the caller has applied the room transform): a ring and a cross
     * centred on the seam. The same signature and geometry as the shuffleboard's, so a gap that lines
     * one up lines the other up.
     * @param {CanvasRenderingContext2D} ctx
     * @param {{W:number,H:number,G:number}} cfg
     */
    drawSeamTarget(ctx, cfg) {
      const cx = cfg.W / 2;
      const cy = (2 * cfg.H + cfg.G) / 2;
      const r = cfg.W * 0.32;
      const d = r * 1.3;
      const lw = Math.max(3, cfg.W * 0.008);
      const trace = () => {
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, TAU);
        ctx.moveTo(cx - d, cy - d);
        ctx.lineTo(cx + d, cy + d);
        ctx.moveTo(cx + d, cy - d);
        ctx.lineTo(cx - d, cy + d);
      };
      ctx.save();
      ctx.lineCap = 'butt';
      ctx.strokeStyle = SEAM_INK;
      ctx.lineWidth = lw + 5;
      trace();
      ctx.stroke();
      ctx.strokeStyle = '#fff6dc';
      ctx.lineWidth = lw;
      trace();
      ctx.stroke();
      ctx.restore();
    },

    /**
     * The machine's baked picture, as the bands it is kept in: `{ tiles: [{ canvas, y0, h }], scale }`
     * (lane units: a tile covers lane rows y0 .. y0 + h, `scale` px per lane unit), or null before the first
     * draw. The 3D glide (glide.js) fills the part of the machine this screen did not show from it. Read only.
     */
    machineBake() {
      return machine ? { tiles: machine.tiles, scale: machine.scale, bg: machine.bg } : null;
    },

    /** Numbers for the art page. */
    info() {
      return {
        builds,
        lastBuildMs,
        lastRasters,
        balls: balls.size,
        machinePx: machine ? [machine.tiles[0].canvas.width, Math.round(g.L * machine.scale)] : null,
        tilesPx: machine ? machine.tiles.map((t) => [t.canvas.width, t.canvas.height]) : null,
        ballRadiusPx: ballGfx ? ballGfx.rpx : null,
      };
    },
  };
}

/** Internals the node checks and the art page use; not part of the contract. */
export const __test = { bakeWood, bakeSphere, rasterBall, bakeBallOverlay, TEX, DIGIT_MASK, boardScreenY, TILT, AIR_LIFT, LEAN, wallRise };

/** What the Cosmic scene's machine shares with this one (cosmic-machine.js, cosmic-fx.js): measures and outlines, no paint. */
export {
  planTiles, makeCanvas, boardScreenY, toBoardPlane, wallRise, wallWidth, holeShift, railMetrics, railPartsOf, segmentPolys,
  DIGIT_MASK, SLANT, lampSpecs, spacedWidth, spaced, WALL_LABELS, TILT,
};
