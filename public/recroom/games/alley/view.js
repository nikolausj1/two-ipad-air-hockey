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

import { boardZ, laneZ } from './tuning.js';
import { NAME } from './name.js';
import { PALETTE, FONT, WOODS } from './theme.js';

/** The ball states of sim.js, duplicated so the view never imports the sim. */
const ST = { LANE: 1, AIR: 2, BOARD: 3, DROP: 4 };
const DROP_S = 0.35;

const TAU = Math.PI * 2;
const MAX_PIXELS = 6e6; // cap for the offscreen machine
const TEX = 80; // cube face size of a wood texture
const MAX_BALL_PX = 44; // largest ball radius we rasterise, device px
const LE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
const RS = LE ? 0 : 24;
const GS = LE ? 8 : 16;
const BS = LE ? 16 : 8;
const AS = LE ? 24 : 0;

// ---------------------------------------------------------------- helpers

/** Small seeded generator (mulberry32). */
function makeRng(seed) {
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

function roundRectPath(c, x, y, w, h, r) {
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
function glow(c, cx, cy, rx, ry, color, alpha) {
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

function lin(c, x0, y0, x1, y1, stops) {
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

function layoutOf(g) {
  const r = g.r;
  const W = g.W;
  const nbS = Math.max(0, Math.min(0.55 * r, g.bx0 * 0.8)); // side net depth
  const nbB = 0.55 * r; // back net depth
  const sideW = Math.max(0, g.bx0 - nbS);
  const glassH = Math.max(60, g.glassY - nbB);
  const bz = 0.3 * r;
  const ix0 = bz;
  const ix1 = W - bz;
  const iy0 = bz;
  const iy1 = glassH - bz;
  const iw = ix1 - ix0;
  const ih = iy1 - iy0;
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
  const pWinH = 0.17 * ih;
  const pdh = 0.74 * pWinH;
  const pdw = 0.5 * pdh;
  const pWinW = pdw + pdh * 0.7;
  return {
    nbS, nbB, sideW, glassH, bz, ix0, ix1, iy0, iy1, iw, ih, cx,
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
  // Shadow of the rails on the flat lane.
  const sh = 0.55 * r;
  c.fillStyle = lin(c, x0, 0, x0 + sh, 0, [[0, 'rgba(0,0,0,0.45)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(x0, yb, sh, g.y1 - yb);
  c.fillStyle = lin(c, x1 - sh, 0, x1, 0, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.30)']]);
  c.fillRect(x1 - sh, yb, sh, g.y1 - yb);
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
  c.fillRect(x0 - 0.5 * r, ya - dl, w + r, dl);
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

/** Yellow enamel rails with an aluminium strip, rivets, chips and scuffs. */
function paintRails(c, g, Lo, rng, sc) {
  const r = g.r;
  const W = g.W;
  const px = 1 / sc;
  const top = g.glassY - Lo.nbB;
  const segs = [];
  if (Lo.sideW > 2) {
    segs.push({ xa: 0, xb: Lo.sideW, ya: top, yb: g.lipY, dir: 1 });
    segs.push({ xa: W - Lo.sideW, xb: W, ya: top, yb: g.lipY, dir: -1 });
  }
  segs.push({ xa: 0, xb: g.x0, ya: g.lipY, yb: g.L, dir: 1 });
  segs.push({ xa: g.x1, xb: W, ya: g.lipY, yb: g.L, dir: -1 });
  for (const s of segs) {
    const w = s.xb - s.xa;
    const h = s.yb - s.ya;
    const sw = Math.min(0.55 * r, 0.38 * w);
    c.save();
    c.beginPath();
    c.rect(s.xa, s.ya, w, h);
    c.clip();
    // Enamel body, lit from the left.
    c.fillStyle = lin(c, s.xa, 0, s.xb, 0, [
      [0, '#b88a12'], [0.05, '#f6d44e'], [0.32, '#e6b722'], [0.7, '#d9a91a'], [1, '#8a6208'],
    ]);
    c.fillRect(s.xa, s.ya, w, h);
    // A long soft sheen.
    const shx = s.xa + w * 0.3;
    c.fillStyle = lin(c, shx - w * 0.09, 0, shx + w * 0.09, 0, [[0, 'rgba(255,255,230,0)'], [0.5, 'rgba(255,255,235,0.30)'], [1, 'rgba(255,255,230,0)']]);
    c.fillRect(shx - w * 0.09, s.ya, w * 0.18, h);
    // Slow tone drift along the rail: enamel is never even.
    for (let i = 0; i < h / 130; i++) {
      glow(c, s.xa + rng() * w, s.ya + rng() * h, w * 0.5, 40 + rng() * 90, rng() < 0.5 ? [120, 80, 0] : [255, 235, 140], 0.06 + rng() * 0.08);
    }
    // Grime in the corner where the strip meets the enamel and along the outer edge.
    const inner = s.dir > 0 ? s.xb : s.xa;
    const outer = s.dir > 0 ? s.xa : s.xb;
    // Aluminium strip along the inner edge.
    const sx = s.dir > 0 ? inner - sw : inner;
    c.fillStyle = 'rgba(40,25,0,0.45)';
    c.fillRect(s.dir > 0 ? sx - 1.6 : sx + sw, s.ya, 1.6, h);
    c.fillStyle = lin(c, sx, 0, sx + sw, 0, [[0, '#868a8e'], [0.12, '#e9ebed'], [0.45, '#c3c7ca'], [0.85, '#9ea2a6'], [1, '#6c7074']]);
    c.fillRect(sx, s.ya, sw, h);
    // Brushed lines.
    c.lineWidth = 0.45;
    const nl = Math.round(sw / 0.5);
    for (let i = 0; i < nl; i++) {
      const x = sx + (i + rng()) * (sw / nl);
      c.strokeStyle = `rgba(${rng() < 0.5 ? '0,0,0' : '255,255,255'},${0.05 + rng() * 0.13})`;
      c.beginPath();
      c.moveTo(x, s.ya);
      c.lineTo(x, s.yb);
      c.stroke();
    }
    // Rivets.
    const pitch = 2.6 * r;
    const rr = Math.min(0.15 * r, sw * 0.3);
    const rx = sx + sw / 2;
    for (let y = s.ya + pitch * 0.5; y < s.yb - rr; y += pitch) {
      c.fillStyle = 'rgba(0,0,0,0.5)';
      c.beginPath();
      c.ellipse(rx + rr * 0.35, y + rr * 0.45, rr * 1.1, rr * 1.1, 0, 0, TAU);
      c.fill();
      const rg = c.createRadialGradient(rx - rr * 0.35, y - rr * 0.35, 0, rx, y, rr * 1.05);
      rg.addColorStop(0, '#ffffff');
      rg.addColorStop(0.4, '#b9bdc1');
      rg.addColorStop(1, '#5a5e62');
      c.fillStyle = rg;
      c.beginPath();
      c.arc(rx, y, rr, 0, TAU);
      c.fill();
    }
    // Scuffs on the strip and enamel: light scratches and dark grime streaks.
    for (let i = 0; i < h / 28; i++) {
      const onStrip = rng() < 0.4;
      const x = onStrip ? sx + rng() * sw : s.xa + rng() * (w - sw);
      const y = s.ya + rng() * h;
      const len = 6 + rng() * 60;
      c.strokeStyle = rng() < 0.55 ? `rgba(255,248,215,${0.12 + rng() * 0.25})` : `rgba(55,35,0,${0.1 + rng() * 0.22})`;
      c.lineWidth = 0.5 + rng() * 1.1;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + (rng() - 0.5) * 3, y + len);
      c.stroke();
    }
    // Chips along the outer edge and the strip's edge: dark metal showing, a pale rim.
    const nChip = Math.round(h / 55);
    for (let i = 0; i < nChip; i++) {
      const onOuter = rng() < 0.7;
      const ex = onOuter ? outer : s.dir > 0 ? sx - 0.5 : sx + sw + 0.5;
      const ey = s.ya + rng() * h;
      const sz = (0.07 + rng() * 0.2) * r;
      const dir = onOuter ? s.dir : -s.dir;
      c.fillStyle = '#2a2114';
      c.beginPath();
      c.moveTo(ex, ey);
      for (let k = 1; k <= 4; k++) {
        c.lineTo(ex + dir * sz * (0.3 + rng() * 0.9) * (k % 2 ? 1 : 0.5), ey + (k - 2.2) * sz * (0.5 + rng() * 0.6));
      }
      c.closePath();
      c.fill();
      c.strokeStyle = 'rgba(255,235,170,0.35)';
      c.lineWidth = px * 1.2;
      c.stroke();
    }
    // Rail edge shadow where it meets the lane.
    c.restore();
  }
  // The rails' ends where the wide rail stops short of the side panel.
  if (Lo.sideW > 2) {
    for (const s of [{ xa: Lo.sideW, xb: g.x0 }, { xa: g.x1, xb: W - Lo.sideW }]) {
      c.fillStyle = lin(c, 0, g.lipY, 0, g.lipY + 0.3 * r, [[0, 'rgba(0,0,0,0.65)'], [1, 'rgba(0,0,0,0)']]);
      c.fillRect(s.xa, g.lipY, s.xb - s.xa, 0.3 * r);
    }
  }
  // Rails cast a shadow onto the lane edge: done in the lane. Inner rail shadows on the board are in the nets.
}

/** The small red arched plate on the left rail, with our own wording. */
function paintPlate(c, g, rng) {
  const r = g.r;
  const rw = g.x0;
  const pw = Math.min(0.74 * rw, 100);
  const ph = pw * 1.32;
  const cx = (rw - Math.min(0.55 * r, 0.38 * rw)) / 2;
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
  // Shadow on the enamel.
  c.fillStyle = 'rgba(40,25,0,0.45)';
  c.translate(1.6, 2.2);
  path(0);
  c.fill();
  c.translate(-1.6, -2.2);
  // Plate: dark red enamel, pale stripe, paint wear.
  c.fillStyle = lin(c, x, y, x + pw, y + ph, [[0, '#9b2a20'], [0.5, '#7a1b16'], [1, '#5d130f']]);
  path(0);
  c.fill();
  c.strokeStyle = 'rgba(255,225,190,0.55)';
  c.lineWidth = 1.1;
  path(0.05 * pw);
  c.stroke();
  c.strokeStyle = 'rgba(0,0,0,0.5)';
  c.lineWidth = 1;
  path(0);
  c.stroke();
  c.save();
  path(0);
  c.clip();
  for (let i = 0; i < 18; i++) glow(c, x + rng() * pw, y + rng() * ph, 8 + rng() * 18, 8 + rng() * 14, rng() < 0.5 ? [20, 4, 2] : [220, 120, 90], 0.12 + rng() * 0.1);
  c.restore();
  // Wording.
  const lines = ['NINE', 'BALLS', 'ROLL TO', 'THE HIGH', 'RINGS'];
  const sizes = [0.2, 0.26, 0.135, 0.135, 0.19];
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  let yy = y + ph * 0.25;
  for (let i = 0; i < lines.length; i++) {
    const fs = pw * sizes[i];
    c.font = `bold ${fs}px ${FONT.plate}`;
    c.fillStyle = 'rgba(0,0,0,0.45)';
    c.fillText(lines[i], cx + 0.6, yy + 0.8);
    c.fillStyle = '#eadcc0';
    c.fillText(lines[i], cx, yy);
    yy += fs * 1.28 + (i === 1 ? pw * 0.03 : 0);
  }
  // Screws.
  for (const [sx, sy] of [[x + pw * 0.14, y + ph - pw * 0.1], [x + pw * 0.86, y + ph - pw * 0.1], [cx, y + pw * 0.1]]) {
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
  // Bevel: the slot is cut into the enamel, aluminium lined.
  c.fillStyle = 'rgba(40,25,0,0.5)';
  roundRectPath(c, x - 5.5, y - 5.5, w + 11, h + 11, 0.5 * r);
  c.fill();
  c.fillStyle = lin(c, x - 4.5, 0, x + w + 4.5, 0, [[0, '#7c8084'], [0.2, '#dfe1e3'], [0.8, '#aeb2b6'], [1, '#6a6e72']]);
  roundRectPath(c, x - 4.5, y - 4.5, w + 9, h + 9, 0.45 * r);
  c.fill();
  // Inside: dark stained wood channel.
  c.save();
  roundRectPath(c, x, y, w, h, 0.38 * r);
  c.clip();
  c.fillStyle = '#160a05';
  c.fillRect(x, y, w, h);
  c.fillStyle = lin(c, x, 0, x + w, 0, [[0, '#26130a'], [0.5, '#120804'], [1, '#1c0e07']]);
  c.fillRect(x, y, w, h);
  for (let i = 0; i < 36; i++) {
    c.strokeStyle = `rgba(${rng() < 0.5 ? '70,38,20' : '4,1,0'},${0.15 + rng() * 0.3})`;
    c.lineWidth = 0.5 + rng() * 1.2;
    const gx = x + rng() * w;
    c.beginPath();
    c.moveTo(gx, y);
    c.lineTo(gx + (rng() - 0.5) * 4, y + h);
    c.stroke();
  }
  c.restore();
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
  c.fillStyle = lin(c, x + w - 0.3 * r, 0, x + w, 0, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.45)']]);
  c.fillRect(x + w - 0.3 * r, y, 0.3 * r, h);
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

function paintBoard(c, g, Lo, rng, sc) {
  const r = g.r;
  const x0 = g.bx0;
  const x1 = g.bx1;
  const ya = g.boardY0;
  const yb = g.troughY;
  const w = x1 - x0;
  const h = yb - ya;
  c.save();
  c.beginPath();
  c.rect(x0, ya, w, g.boardY1 - ya);
  c.clip();
  // Pale grey green, lighter at the far end, a little darker near the player.
  c.fillStyle = lin(c, 0, ya, 0, yb, [[0, '#c7d0bd'], [0.5, PALETTE.board], [1, '#a9b4a3']]);
  c.fillRect(x0, ya, w, h);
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
  // The glass overhangs the far end: shadow there. A softer shadow down each side.
  c.fillStyle = lin(c, 0, ya, 0, ya + 1.8 * r, [[0, 'rgba(0,0,0,0.5)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(x0, ya, w, 1.8 * r);
  c.fillStyle = lin(c, x0, 0, x0 + 0.9 * r, 0, [[0, 'rgba(0,0,0,0.38)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(x0, ya, 0.9 * r, h);
  c.fillStyle = lin(c, x1 - 0.9 * r, 0, x1, 0, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.30)']]);
  c.fillRect(x1 - 0.9 * r, ya, 0.9 * r, h);

  // The trough along the near edge: an open slot.
  const ty = g.troughY;
  c.fillStyle = lin(c, 0, ty, 0, g.boardY1, [[0, '#050a09'], [0.5, '#0a1413'], [1, '#04100f']]);
  c.fillRect(x0, ty, w, g.boardY1 - ty);
  // The board's near edge catches light; the trough's far wall is shadowed.
  c.fillStyle = lin(c, 0, ty - 0.1 * r, 0, ty + 0.35 * r, [[0, 'rgba(210,220,200,0.9)'], [0.3, 'rgba(120,134,120,0.9)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(x0, ty - 0.1 * r, w, 0.45 * r);
  c.fillStyle = lin(c, 0, g.boardY1 - 0.7 * r, 0, g.boardY1, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.6)']]);
  c.fillRect(x0, g.boardY1 - 0.7 * r, w, 0.7 * r);
  // Faint rub marks in the trough.
  for (let i = 0; i < 14; i++) {
    glow(c, x0 + rng() * w, ty + rng() * (g.boardY1 - ty), 40 + rng() * 80, 4, [60, 90, 84], 0.06);
  }
  c.restore();

  // A metal angle along the board's near edge.
  c.fillStyle = lin(c, 0, g.boardY1 - 0.1 * r, 0, g.boardY1 + 0.26 * r, [[0, '#d8dbdd'], [0.4, '#9ea3a7'], [1, '#52565a']]);
  c.fillRect(x0, g.boardY1 - 0.1 * r, w, 0.36 * r);
}

function paintHole(c, hole) {
  const { x, y, R } = hole;
  c.save();
  // Rim: a darker ring on the board and a light edge on the lower right where the lamp catches it.
  c.fillStyle = 'rgba(30,44,36,0.45)';
  c.beginPath();
  c.arc(x, y, R * 1.12, 0, TAU);
  c.fill();
  c.strokeStyle = 'rgba(255,255,240,0.35)';
  c.lineWidth = R * 0.07;
  c.beginPath();
  c.arc(x, y, R * 1.06, 0.1, Math.PI * 0.62);
  c.stroke();
  c.beginPath();
  c.arc(x, y, R, 0, TAU);
  c.clip();
  c.fillStyle = '#031010';
  c.fillRect(x - R, y - R, 2 * R, 2 * R);
  const g1 = c.createRadialGradient(x - R * 0.2, y - R * 0.3, R * 0.05, x - R * 0.05, y - R * 0.1, R * 1.15);
  g1.addColorStop(0, '#000000');
  g1.addColorStop(0.5, '#020b0b');
  g1.addColorStop(0.82, '#0d2b2a');
  g1.addColorStop(1, '#2a5a56');
  c.fillStyle = g1;
  c.fillRect(x - R, y - R, 2 * R, 2 * R);
  // The wall nearest the lamp is in shadow.
  c.strokeStyle = 'rgba(0,0,0,0.85)';
  c.lineWidth = R * 0.34;
  c.beginPath();
  c.arc(x, y, R * 1.0, Math.PI * 0.95, Math.PI * 1.7);
  c.stroke();
  c.restore();
}

/** A raised cream lip, drawn as a swept circle so the near wall and the far inside wall show. */
function paintLip(c, g, ring) {
  const { cx, cy, R } = ring;
  const r = g.r;
  const lw = 0.24 * r;
  const e = 0.34 * g.lipH; // how far the top sits from the base on screen
  const cream = hex(PALETTE.cream);
  const dark = hex(PALETTE.creamDark);
  c.save();
  // Shadow cast down and to the right.
  c.strokeStyle = 'rgba(15,30,22,0.22)';
  c.lineWidth = lw * 2.4;
  c.beginPath();
  c.arc(cx + 0.55 * g.lipH, cy + 0.7 * g.lipH, R, 0, TAU);
  c.stroke();
  c.strokeStyle = 'rgba(10,22,16,0.42)';
  c.lineWidth = lw * 1.3;
  c.beginPath();
  c.arc(cx + 0.28 * g.lipH, cy + 0.36 * g.lipH, R, 0, TAU);
  c.stroke();
  // The wall, swept from base to top.
  const n = 7;
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    const m = 0.25 + 0.5 * t;
    c.strokeStyle = rgba([dark[0] + (cream[0] - dark[0]) * m, dark[1] + (cream[1] - dark[1]) * m, dark[2] + (cream[2] - dark[2]) * m], 1);
    c.lineWidth = lw;
    c.beginPath();
    c.arc(cx, cy - e * t, R, 0, TAU);
    c.stroke();
  }
  // The top face: bright, with a lit upper left and a shaded lower right.
  c.strokeStyle = PALETTE.cream;
  c.lineWidth = lw * 0.82;
  c.beginPath();
  c.arc(cx, cy - e, R, 0, TAU);
  c.stroke();
  c.strokeStyle = 'rgba(255,255,248,0.85)';
  c.lineWidth = lw * 0.36;
  c.beginPath();
  c.arc(cx - lw * 0.1, cy - e - lw * 0.1, R, Math.PI * 0.82, Math.PI * 1.62);
  c.stroke();
  c.strokeStyle = 'rgba(120,104,70,0.55)';
  c.lineWidth = lw * 0.34;
  c.beginPath();
  c.arc(cx + lw * 0.1, cy - e + lw * 0.1, R, Math.PI * 1.9, Math.PI * 2.5);
  c.stroke();
  c.restore();
}

function paintNumeral(c, g, text, x, y, size) {
  c.save();
  c.font = `bold ${size}px ${FONT.numeral}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = 'rgba(255,255,244,0.5)';
  c.fillText(text, x + 0.7, y + 0.9);
  c.fillStyle = PALETTE.ink;
  c.fillText(text, x, y);
  c.restore();
}

function paintRingsAndNumerals(c, g) {
  const r = g.r;
  const byId = {};
  for (const ring of g.rings) byId[ring.id] = ring;
  // Holes first, then lips from the outside in.
  for (const ring of g.rings) paintHole(c, ring.hole);
  const order = g.rings.slice().sort((a, b) => b.R - a.R);
  for (const ring of order) paintLip(c, g, ring);
  const size = 0.82 * r;
  const r10 = byId.r10;
  const r20 = byId.r20;
  const c30 = byId.c30;
  const c40 = byId.c40;
  const c50 = byId.c50;
  if (r10 && r20) paintNumeral(c, g, '10', r10.cx, ((r10.cy - r10.R) + (r20.cy - r20.R)) / 2 - 0.15 * g.lipH, size);
  if (r20 && c30) paintNumeral(c, g, '20', r20.cx, ((r20.cy - r20.R) + (c30.cy - c30.R)) / 2 - 0.1 * g.lipH, size);
  if (r20 && c30) paintNumeral(c, g, '30', c30.cx - (c30.R + r20.R) / 2 - 0.1 * r, c30.cy, size);
  if (c40) paintNumeral(c, g, '40', c40.cx - c40.R - 1.3 * r, c40.cy, size);
  if (c50) paintNumeral(c, g, '50', c50.cx - c50.R - 1.3 * r, c50.cy, size);
  for (const id of ['c100l', 'c100r']) {
    const ring = byId[id];
    if (ring) paintNumeral(c, g, '100', ring.cx, ring.cy + ring.R + 0.9 * r, size * 0.92);
  }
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
function paintSegments(c, x, y, w, h, mask, lit) {
  const polys = segmentPolys(w, h);
  c.save();
  c.translate(x, y);
  c.transform(1, 0, SLANT, 1, -SLANT * (h / 2), 0);
  if (lit) {
    // Bloom first, then the crisp tube, then the hot core.
    c.shadowColor = 'rgba(255,40,160,0.95)';
    c.shadowBlur = w * 0.55;
    c.fillStyle = PALETTE.segment;
    for (let i = 0; i < 7; i++) {
      if (!mask[i]) continue;
      seg(c, polys[i].p);
      c.fill();
    }
    c.shadowBlur = w * 0.2;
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

function paintGlass(c, g, Lo, rng) {
  const W = g.W;
  const r = g.r;
  const { glassH, bz, ix0, ix1, iy0, iy1, iw, ih, cx } = Lo;
  // Enamel bezel.
  c.fillStyle = lin(c, 0, 0, W, 0, [[0, '#d9a91a'], [0.1, '#f6d44e'], [0.5, '#e2b21f'], [0.9, '#d0a017'], [1, '#8a6208']]);
  c.fillRect(0, 0, W, glassH);
  c.fillStyle = 'rgba(0,0,0,0.5)';
  c.fillRect(0, glassH - 2, W, 2);
  // Black glass.
  c.save();
  roundRectPath(c, ix0, iy0, iw, ih, 0.3 * r);
  c.clip();
  c.fillStyle = lin(c, 0, iy0, 0, iy1, [[0, '#08070a'], [0.55, '#0e0c10'], [1, '#08070a']]);
  c.fillRect(ix0, iy0, iw, ih);
  // Warm light from behind the lettering.
  glow(c, cx, iy0 + ih * 0.52, iw * 0.46, ih * 0.56, [90, 30, 40], 0.18);
  // Diagonal reflection across the glass.
  const rg = c.createLinearGradient(ix0, iy0, ix0 + iw * 0.5, iy0 + ih * 1.6);
  rg.addColorStop(0, 'rgba(255,255,255,0.0)');
  rg.addColorStop(0.18, 'rgba(255,250,240,0.075)');
  rg.addColorStop(0.3, 'rgba(255,250,240,0.0)');
  c.fillStyle = rg;
  c.fillRect(ix0, iy0, iw, ih);
  c.restore();
  c.strokeStyle = 'rgba(0,0,0,0.8)';
  c.lineWidth = 1.5;
  roundRectPath(c, ix0, iy0, iw, ih, 0.3 * r);
  c.stroke();
  // Double pinstripe, cream and gold, with little corner quarter circles.
  const pin = 0.12 * r;
  c.lineWidth = 1.6;
  c.strokeStyle = 'rgba(239,230,207,0.85)';
  roundRectPath(c, ix0 + pin, iy0 + pin, iw - 2 * pin, ih - 2 * pin, 0.2 * r);
  c.stroke();
  c.lineWidth = 0.8;
  c.strokeStyle = 'rgba(201,162,74,0.9)';
  roundRectPath(c, ix0 + pin * 1.7, iy0 + pin * 1.7, iw - 3.4 * pin, ih - 3.4 * pin, 0.14 * r);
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
  const windowPaint = (x, y, w, h) => {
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
  };
  windowPaint(wx, wy, S.w, S.h);
  for (const d of S.digits) paintSegments(c, d.x, d.y, S.dw, S.dh, null, false);
  // BALLS PLAYED.
  const P = Lo.played;
  windowPaint(P.cx - P.w / 2, P.cy - P.h / 2, P.w, P.h);
  paintSegments(c, P.x, P.y, P.dw, P.dh, null, false);
  c.font = `bold ${0.12 * ih}px ${FONT.plate}`;
  c.textBaseline = 'middle';
  c.textAlign = 'left';
  const track = 0.12 * ih * 0.18;
  const ty = P.cy + 0.004 * ih;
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
  const bakeDigits = (dw, dh) => {
    const pad = dw * 0.6;
    const w = dw + 2 * pad + dh * 0.15;
    const h = dh + 2 * pad;
    const out = [];
    for (let d = 0; d < 10; d++) {
      const cv = makeCanvas(w * sc, h * sc);
      const c = cv.getContext('2d');
      c.scale(sc, sc);
      paintSegments(c, pad, pad, dw, dh, DIGIT_MASK[d], true);
      out.push(cv);
    }
    return { cans: out, pad, w, h };
  };
  const big = bakeDigits(Lo.score.dw, Lo.score.dh);
  const small = bakeDigits(Lo.played.dw, Lo.played.dh);
  return { lamps, big, small };
}

// ---------------------------------------------------------------- the machine: all of it

function bakeMachine(g, want) {
  const sc = Math.min(want, Math.sqrt(MAX_PIXELS / (g.W * g.L)));
  const cv = makeCanvas(g.W * sc, g.L * sc);
  const c = cv.getContext('2d');
  c.scale(cv.width / g.W, cv.height / g.L);
  const rng = makeRng(2468);
  const Lo = layoutOf(g);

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
  // Nets stand over the board's sides and back.
  if (Lo.nbS > 1) {
    paintNet(c, g, rng, g.bx0 - Lo.nbS, g.boardY0, g.bx0, g.lipY, 'right', sc);
    paintNet(c, g, rng, g.bx1, g.boardY0, g.bx1 + Lo.nbS, g.lipY, 'left', sc);
  }
  paintNet(c, g, rng, g.bx0 - Lo.nbS, g.boardY0 - Lo.nbB, g.bx1 + Lo.nbS, g.boardY0, 'bottom', sc);
  // Net shadow on the board and in the gap.
  paintGlass(c, g, Lo, rng);

  // Light falloff: the lane darkens toward the near end and the corners.
  const vg = c.createRadialGradient(g.W * 0.42, g.L * 0.38, g.W * 0.4, g.W * 0.5, g.L * 0.5, g.L * 0.7);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.30)');
  c.fillStyle = vg;
  c.fillRect(0, g.glassY, g.W, g.L - g.glassY);

  const sprites = bakeGlassSprites(g, Lo, cv.width / g.W);
  const slot = bakeSlotOverlay(g, cv.width / g.W);
  return { canvas: cv, scale: cv.width / g.W, layout: Lo, sprites, slot };
}

// ---------------------------------------------------------------- the room behind the machine

function bakeBackdrop(w, h) {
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
    c.save();
    c.translate(x, y);
    c.rotate(rng() * TAU);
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
  c.globalAlpha = 1;
  // Weave: fine dark crosshatch.
  c.fillStyle = 'rgba(0,0,0,0.16)';
  for (let y = 0; y < h; y += 3) c.fillRect(0, y, w, 1);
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
  let tu = tuning;

  let machine = null; // { canvas, scale, layout, sprites, slot, key, want }
  let backdrop = null;
  let woodTex = null; // [Uint32Array x 9]
  let ballGfx = null; // { key, rpx, sph, overlay, shadowSoft, shadowTight }
  const balls = new Map(); // id -> state
  let frameNo = 0;
  let builds = 0;
  let lastBuildMs = 0;
  let lastRasters = 0;

  function geoKey() {
    const parts = [g.W, g.H, g.G, g.L, g.r, g.x0, g.x1, g.y1, g.lipY, g.rampBaseY, g.rampH, g.nearFoulY, g.bx0, g.bx1, g.boardY0, g.boardY1,
      g.troughY, g.glassY, g.lipH, g.lipT, g.chute.x, g.chute.y0, g.chute.y1, g.chute.w, g.chute.step];
    for (const ring of g.rings) parts.push(ring.cx, ring.cy, ring.R, ring.hole.x, ring.hole.y, ring.hole.R);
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
      drop(machine.canvas);
      drop(machine.slot.canvas);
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
    const key = geoKey();
    if (!machine || machine.key !== key || machine.want !== want) {
      const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
      releaseMachine();
      machine = bakeMachine(g, want);
      machine.key = key;
      machine.want = want;
      builds += 1;
      lastBuildMs = (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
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
    if (st.D !== ballGfx.sph.D) {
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
    if (!st.dirty) return;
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

  // The lamp is up and to the left, so every shadow falls down and to the right, by 0.35 x height.
  function drawShadow(ctx, x, y, h, fade) {
    const r = g.r;
    const up = Math.max(0, h);
    const hr = up / r; // height in ball radii
    const sx = x + 0.1 * r + up * 0.35 * 0.55;
    const sy = y + 0.14 * r + up * 0.35 * 0.83;
    const lvl = Math.min(3, Math.round(hr / 1.6));
    const rad = r * (1.2 + 0.1 * hr);
    const a = Math.max(0.34, 0.78 - 0.09 * hr) * fade;
    ctx.globalAlpha = a;
    ctx.drawImage(ballGfx.shadows[lvl], sx - rad, sy - rad, 2 * rad, 2 * rad);
    // A tight dark contact patch under a ball that is on the surface.
    const ta = Math.max(0, 1 - hr / 1.2) * fade;
    if (ta > 0.02) {
      const tr = r * 1.08;
      ctx.globalAlpha = 0.85 * ta;
      ctx.drawImage(ballGfx.shadows[0], x + 0.06 * r - tr, y + 0.1 * r - tr, 2 * tr, 2 * tr);
    }
    ctx.globalAlpha = 1;
  }

  function drawBallBody(ctx, st, x, y, f, dark) {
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

  function sizeFactor(h) {
    return 1 + Math.min(0.6, 0.1 * Math.max(0, h) / g.r);
  }

  function drawWaiting(ctx, fr) {
    const ch = g.chute;
    const n = Math.max(0, Math.min(12, Math.floor(fr.waiting || 0)));
    for (let i = 0; i < n; i++) {
      const id = (fr.firstId | 0 || 1) + i;
      const st = stateOf(id);
      st.px = NaN;
      raster(st);
      const y = ch.y1 - g.r - i * ch.step;
      drawBallBody(ctx, st, ch.x, y, 0.97, 0.16);
    }
    if (n > 0 && machine.slot) {
      const s = machine.slot;
      ctx.drawImage(s.canvas, s.x, s.y, s.w, s.h);
    }
  }

  function holeOf(b) {
    if (b.hole === 'trough') return null;
    for (const ring of g.rings) if (ring.id === b.hole) return ring.hole;
    return null;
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
    // Shadows.
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (b.st === ST.DROP) continue;
      const gz = groundZ(b.y);
      const inGap = b.y > g.boardY1 && b.y < g.lipY;
      drawShadow(ctx, b.x, b.y, b.z - gz, inGap && b.st === ST.AIR ? 0.7 : 1);
    }
    // Rolling and resting balls, then the dropping ones, then those in flight.
    for (const pass of [0, 1, 2]) {
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        const isDrop = b.st === ST.DROP;
        const isAir = b.st === ST.AIR;
        if (pass === 0 && (isDrop || isAir)) continue;
        if (pass === 1 && !isDrop) continue;
        if (pass === 2 && !isAir) continue;
        const st = states[i];
        if (isDrop) {
          const u = Math.min(1, Math.max(0, b.t / DROP_S));
          const hole = holeOf(b);
          ctx.save();
          ctx.beginPath();
          if (hole) ctx.arc(hole.x, hole.y, hole.R, 0, TAU);
          else ctx.rect(g.bx0, g.troughY, g.bx1 - g.bx0, g.boardY1 - g.troughY);
          ctx.clip();
          drawBallBody(ctx, st, b.x, b.y, 1 - 0.5 * u, 0.2 + 0.7 * u);
          ctx.restore();
        } else {
          const h = b.z - groundZ(b.y);
          drawBallBody(ctx, st, b.x, b.y, sizeFactor(h), 0);
        }
      }
    }
  }

  function drawHand(ctx, fr) {
    const h = fr.hand;
    if (!h) return;
    const st = stateOf(h.id);
    spin(st, h.x, h.y, 'roll', fr.nowMs || 0);
    raster(st);
    const lift = 0.8 * g.r;
    drawShadow(ctx, h.x, h.y, lift, 1);
    drawBallBody(ctx, st, h.x, h.y, sizeFactor(lift) * 1.07, 0);
  }

  function drawGlass(ctx, fr) {
    const sp = machine.sprites;
    const Lo = machine.layout;
    const lamps = fr.lamps || {};
    const nowMs = fr.nowMs || 0;
    const put = (L) => ctx.drawImage(L.canvas, L.x, L.y, L.w, L.h);
    if (lamps.open) {
      put(sp.lamps.open);
      put(sp.lamps.ready);
    }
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
  }

  return {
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
      ctx.drawImage(machine.canvas, 0, 0, g.W, g.L);
      drawGlass(ctx, fr);
      drawWaiting(ctx, fr);
      drawBalls(ctx, fr);
      drawHand(ctx, fr);
      ctx.globalAlpha = 1;
    },

    /** Free the cached bitmaps. The view bakes them again if it is drawn after this. */
    dispose() {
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
     */
    drawBackdrop(ctx, wPx, hPx) {
      const w = Math.max(1, Math.round(wPx));
      const h = Math.max(1, Math.round(hPx));
      const key = `${w}x${h}`;
      if (!backdrop || backdrop.key !== key) {
        if (backdrop) drop(backdrop.canvas);
        backdrop = { key, canvas: bakeBackdrop(w, h) };
      }
      ctx.drawImage(backdrop.canvas, 0, 0, w, h);
    },

    /** Numbers for the art page. */
    info() {
      return {
        builds,
        lastBuildMs,
        lastRasters,
        balls: balls.size,
        machinePx: machine ? [machine.canvas.width, machine.canvas.height] : null,
        ballRadiusPx: ballGfx ? ballGfx.rpx : null,
      };
    },
  };
}

/** Internals the node checks and the art page use; not part of the contract. */
export const __test = { bakeWood, bakeSphere, rasterBall, bakeBallOverlay, TEX, DIGIT_MASK };
