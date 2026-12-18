// Bowling view. Draws in lane coordinates; the caller has already applied the lane transform.
// See docs/rec-room/CONTRACT-bowling.md section 9.
//
// What is cached and what is live:
//  - The lane (boards, gutters, pit, kickbacks, arrows, approach, ball return, side strips) is painted
//    once per geometry, look and pixel scale into horizontal bands, only the bands in view, and
//    blitted with one drawImage each per frame. The masking unit's frame is a second small bitmap.
//  - A pin is baked once as a shaded, striped body of revolution standing upright (every pixel lit from
//    its surface normal) plus a lit sphere for the head. Each pin is then drawn along its own axis as
//    thin slices of that bitmap, so a standing pin, a wobbling one and a fallen one are the same
//    drawing, foreshortened as the axis says.
//  - A ball is a lit sphere. Its surface (swirl, finger holes) is a texture baked once per colour; the
//    ball in play is rasterised each frame with a 3x3 turn, a lookup per pixel. Resting balls are baked.
//  - Shadows are one soft blob sprite, stretched.
//  - Perspective (tuning.perspTaper under 1; the owner's choice of 2026-12-08): the far screen is drawn as a
//    lane running away into the second iPad. The flat floor is still baked flat, once, and then warped row by
//    row into one more layer (with the far wall and its masking units); pins come from pin3d, the ball, sweep
//    bar and table are projected. The bowler's screen and the physics stay flat and top-down.

import { LOOK, BALLS } from './theme.js';
import { createScorer as createRealScorer } from './scorer.js';
import { createPin3d, pinView } from './pin3d.js';
import { nearScale } from './tuning.js';
import * as TUN from './tuning.js';

/** The house balls' weights by ball index, the same as tuning.js `BALLS` (read from there when it exports it). */
const LB_FALLBACK = [8, 8, 12, 12, 16, 16];
function weightOf(i) {
  const b = TUN.BALLS && TUN.BALLS[i];
  return b && Number.isFinite(b.lb) ? b.lb : LB_FALLBACK[i] || 12;
}

/** The sim's states, duplicated so the view never imports the sim. */
const PIN = { GONE: 0, UP: 1, DOWN: 2 };
const BALL = { LANE: 1, GUTTER: 2, PIT: 3 };
const DROP_S = 0.3;
// the table's cross bars: pin ids 2-3, 4-6, 7-10 (indices), and a spine from the head pin to the back middle
const ROW_BARS = [[1, 2], [3, 5], [6, 9]];

const TAU = Math.PI * 2;
const SEAM_INK = '#1a0f08'; // the shuffleboard's ink, so every game's seam target matches
const MAX_BAND_PX = 3400; // tallest band canvas, device px (iPad Safari: no side over 4096)
const BAND_OVERLAP = 2; // world px shared by neighbouring bands, so no join shows at any rotation
const SCALES = [0.5, 0.75, 1, 1.5, 2, 3];
const N_BOARDS = 39;
const CALL_ASPECT = 0.5; // a call panel is 400 wide by 200 high in the scorer's own units

// ---------------------------------------------------------------- helpers

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
const ease = (t) => {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
};

function hex(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgba(c, a) {
  return `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;
}
function mixc(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}
function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}
function rng(seed) {
  let t = (seed >>> 0) + 0x6d2b79f5;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
function lin(c, x0, y0, x1, y1, stops) {
  const gr = c.createLinearGradient(x0, y0, x1, y1);
  for (const [t, col] of stops) gr.addColorStop(t, col);
  return gr;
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

// ---------------------------------------------------------------- noise

function hash3(ix, iy, iz) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(iz, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function noise3(x, y, z) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  let fx = x - ix;
  let fy = y - iy;
  let fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  fz = fz * fz * (3 - 2 * fz);
  const a = lerp(lerp(hash3(ix, iy, iz), hash3(ix + 1, iy, iz), fx), lerp(hash3(ix, iy + 1, iz), hash3(ix + 1, iy + 1, iz), fx), fy);
  const b = lerp(lerp(hash3(ix, iy, iz + 1), hash3(ix + 1, iy, iz + 1), fx), lerp(hash3(ix, iy + 1, iz + 1), hash3(ix + 1, iy + 1, iz + 1), fx), fy);
  return lerp(a, b, fz);
}
function fbm3(x, y, z, oct) {
  let s = 0;
  let a = 0.5;
  let f = 1;
  let n = 0;
  for (let i = 0; i < oct; i++) {
    s += a * noise3(x * f, y * f, z * f);
    n += a;
    a *= 0.5;
    f *= 2.03;
  }
  return s / n;
}

// ---------------------------------------------------------------- wood

const WOOD_W = 64; // texels across: 32 world px at two texels per px
const WOOD_H = 512; // texels along the grain: 256 world px, periodic

/**
 * A tile of wood grain, grain running down the canvas. Periodic along y (the noise is sampled on a
 * circle), so any vertical offset tiles. Two texels to a world pixel.
 */
function bakeWood(pal, opt, seed) {
  const cv = makeCanvas(WOOD_W, WOOD_H);
  const cx = cv.getContext('2d');
  const img = cx.createImageData(WOOD_W, WOOD_H);
  const d = img.data;
  const cb = hex(pal.base);
  const cd = hex(pal.dark);
  const cl = hex(pal.light);
  const R = 0.5;
  for (let y = 0; y < WOOD_H; y++) {
    const ang = (y / WOOD_H) * TAU;
    const sy = Math.cos(ang) * R;
    const sz = Math.sin(ang) * R;
    for (let x = 0; x < WOOD_W; x++) {
      const u = x / 2;
      const warp = fbm3(u * 0.09 + seed, sy, sz, 3);
      const ring = 0.5 + 0.5 * Math.sin(u * 1.9 + warp * 7.5);
      const fibre = fbm3(u * 0.95 + 5, sy * 3.6, sz * 3.6, 2);
      const pore = noise3(u * 2.3 + 9, sy * 11, sz * 11);
      let s = 0.5 + (ring - 0.5) * opt.ring * 0.75 + (fibre - 0.5) * opt.fibre * 1.1;
      if (opt.knot > 0) {
        const kx = u - 14;
        const ky = (y / 2 - 90) * 0.4;
        const kd = Math.sqrt(kx * kx + ky * ky);
        if (kd < 6.5) s -= opt.knot * (0.5 + 0.5 * Math.sin(kd * 2.6)) * (1 - kd / 6.5) * 1.3;
      }
      s = clamp(s, 0, 1);
      let col = s < 0.5 ? mixc(cd, cb, s * 2) : mixc(cb, cl, (s - 0.5) * 2);
      if (pore > 0.82) col = [col[0] * 0.86, col[1] * 0.86, col[2] * 0.86];
      const o = (y * WOOD_W + x) * 4;
      d[o] = col[0];
      d[o + 1] = col[1];
      d[o + 2] = col[2];
      d[o + 3] = 255;
    }
  }
  cx.putImageData(img, 0, 0);
  return cv;
}

/**
 * Fill boards [x, x + w) split into n, from y0 to y1, from a grain tile. Every board takes its own
 * part of the tile; the same seed gives the same boards in every band.
 */
function paintBoards(c, tex, x, w, n, ya, yb, yStart, yEnd, seed, th, tintAmp, ySeed) {
  const bw = w / n;
  const rs = rng(seed);
  const pat = c.createPattern(tex, 'repeat');
  for (let i = 0; i < n; i++) {
    const bx = x + i * bw;
    const ox = rs() * Math.max(1, 32 - bw - 1);
    const oy = rs() * 256;
    const tint = rs() - 0.5;
    const y0 = Math.max(ya, yStart);
    const y1 = Math.min(yb, yEnd);
    // butt joints: where this board's planks end, whether or not this band sees them
    const joints = [];
    let jy = (ySeed === undefined ? yStart : ySeed) + rs() * 320;
    while (jy < yEnd) {
      joints.push(jy);
      jy += 380 + rs() * 560;
    }
    if (y1 <= y0) continue;
    c.save();
    c.translate(bx - ox, -oy);
    c.scale(0.5, 0.5);
    c.fillStyle = pat;
    c.fillRect((ox) * 2, (y0 + oy) * 2, bw * 2 + 0.5, (y1 - y0) * 2);
    c.restore();
    if (tintAmp > 0) {
      c.fillStyle = tint > 0 ? `rgba(255,236,200,${tint * tintAmp})` : `rgba(20,8,0,${-tint * tintAmp * 1.4})`;
      c.fillRect(bx, y0, bw + 0.4, y1 - y0);
    }
    // the seam between boards: a dark line with a light bevel beside it
    c.fillStyle = th.seam;
    c.fillRect(bx, y0, Math.max(0.6, bw * 0.09), y1 - y0);
    if (!th.dark) {
      c.fillStyle = 'rgba(255,244,220,0.10)';
      c.fillRect(bx + bw * 0.09, y0, Math.max(0.5, bw * 0.07), y1 - y0);
    }
    for (const jj of joints) {
      if (jj < y0 || jj > y1) continue;
      c.fillStyle = th.seam;
      c.fillRect(bx, jj, bw, 0.8);
      if (!th.dark) {
        c.fillStyle = 'rgba(255,244,220,0.12)';
        c.fillRect(bx, jj + 0.8, bw, 0.6);
      }
    }
  }
}

// ---------------------------------------------------------------- the pin

/** Pin profile: [height as a share of the pin, radius as a share of the belly radius]. */
const PROF_PTS = [
  [0, 0.47], [0.025, 0.5], [0.07, 0.7], [0.14, 0.9], [0.22, 0.985], [0.3, 1.0], [0.38, 0.95], [0.46, 0.8],
  [0.54, 0.6], [0.6, 0.46], [0.66, 0.385], [0.72, 0.385], [0.78, 0.42], [0.84, 0.48], [0.89, 0.51], [0.917, 0.52],
];
const HEAD_U = 0.917; // the head is a sphere centred here
const HEAD_R = 0.52; // its radius, as a share of the belly radius
const STRIPES = [[0.575, 0.612], [0.652, 0.69]]; // the two neck stripes, as shares of the pin's height

/** Hermite-smooth profile radius at u. */
function profR(u) {
  const p = PROF_PTS;
  if (u <= 0) return p[0][1];
  for (let i = 0; i < p.length - 1; i++) {
    if (u <= p[i + 1][0]) {
      const u0 = p[i][0];
      const u1 = p[i + 1][0];
      const h = u1 - u0;
      const t = (u - u0) / h;
      const m0 = i === 0 ? (p[1][1] - p[0][1]) / h : (p[i + 1][1] - p[i - 1][1]) / (u1 - p[i - 1][0]);
      const m1 = i + 2 >= p.length ? (p[i + 1][1] - p[i][1]) / h : (p[i + 2][1] - p[i][1]) / (p[i + 2][0] - u0);
      const t2 = t * t;
      const t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * m0 + (-2 * t3 + 3 * t2) * p[i + 1][1] + (t3 - t2) * h * m1;
    }
  }
  return p[p.length - 1][1];
}

/** Screen direction toward the light (upper left), for choosing which side of a slanted pin faces it. */
const LSX = -0.778;
const LSY = -0.628;

/** The lit side of the unit lighting: x left, y down, z toward the viewer. */
const L3 = (() => {
  const v = [-0.62, -0.42, 0.66];
  const n = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / n, v[1] / n, v[2] / n];
})();
const H3 = (() => {
  const v = [L3[0], L3[1], L3[2] + 1];
  const n = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / n, v[1] / n, v[2] / n];
})();

/** Shade one point of a pin or head: normal (nx, ny, nz), albedo, writes into out. */
function shadePin(out, nx, ny, nz, alb, pal, stripe, edge) {
  const diff = Math.max(0, nx * L3[0] + ny * L3[1] + nz * L3[2]);
  const lit = clamp(0.36 + 0.82 * diff, 0, 1.1);
  const shade = pal.shadeRGB;
  const deep = pal.shadeDarkRGB;
  let r;
  let gg;
  let b;
  // dark side to lit side: deep shade, shade, albedo
  if (lit < 0.5) {
    const t = lit * 2;
    r = lerp(deep[0], shade[0], t);
    gg = lerp(deep[1], shade[1], t);
    b = lerp(deep[2], shade[2], t);
  } else {
    const t = Math.min(1, (lit - 0.5) * 2);
    r = lerp(shade[0], alb[0], t);
    gg = lerp(shade[1], alb[1], t);
    b = lerp(shade[2], alb[2], t);
  }
  // a warm bounce from the lane on the dark side
  const back = Math.max(0, -(nx * L3[0] + nz * 0.2)) * (1 - nz) * 0.5;
  r += pal.warmRGB[0] * back * 0.35;
  gg += pal.warmRGB[1] * back * 0.35;
  b += pal.warmRGB[2] * back * 0.35;
  // gloss: a tight highlight and a broad one
  const nh = Math.max(0, nx * H3[0] + ny * H3[1] + nz * H3[2]);
  const sp = Math.pow(nh, 46) * 0.85 + Math.pow(nh, 7) * 0.12;
  r += 255 * sp;
  gg += 255 * sp;
  b += 255 * sp;
  if (stripe && pal.glowOn) {
    // black-light paint glows on its own
    r = Math.max(r, alb[0] * 0.85);
    gg = Math.max(gg, alb[1] * 0.85);
    b = Math.max(b, alb[2] * 0.85);
  }
  if (pal.glowOn) {
    const rim = Math.pow(1 - nz, 2.2) * 0.55;
    r += 120 * rim;
    gg += 80 * rim;
    b += 255 * rim;
  }
  // a thin dark line round the edge pulls the pin off the lane
  const e = edge * edge * edge * edge;
  const ol = pal.outlineRGB;
  const oa = pal.outlineA * e;
  out[0] = lerp(r, ol[0], oa);
  out[1] = lerp(gg, ol[1], oa);
  out[2] = lerp(b, ol[2], oa);
}

/**
 * The upright pin, baked per pixel: a body of revolution from its base to the centre of the head,
 * normals from the profile, two stripes, ambient dark at the foot.
 * @returns {{cv:HTMLCanvasElement,w:number,h:number,ppu:number}}
 */
function bakePinSprite(g, pinPal, ppu) {
  const prp = g.pr * ppu;
  const hpx = Math.ceil(HEAD_U * g.ph * ppu);
  const wpx = Math.ceil(2 * prp + 4);
  const cv = makeCanvas(wpx, hpx);
  const cx = cv.getContext('2d');
  const img = cx.createImageData(wpx, hpx);
  const d = img.data;
  const body = pinPal.bodyRGB;
  const stripeC = pinPal.stripeRGB;
  const stripeDark = pinPal.stripeDarkRGB;
  const out = [0, 0, 0];
  const hpxF = HEAD_U * g.ph * ppu;
  const du = 0.004;
  for (let y = 0; y < hpx; y++) {
    const u = HEAD_U * (1 - (y + 0.5) / hpx);
    const rb = u < 0.022 ? 0.8 + 0.2 * Math.sqrt(Math.max(0, 1 - Math.pow((0.022 - u) / 0.022, 2))) : 1;
    const r = profR(u) * prp * rb;
    const slope = ((profR(u + du) - profR(u - du)) * prp) / (2 * du * hpxF / HEAD_U);
    let stripeAmt = 0;
    for (const s of STRIPES) stripeAmt = Math.max(stripeAmt, smooth(s[0] - 0.006, s[0] + 0.004, u) * (1 - smooth(s[1] - 0.004, s[1] + 0.006, u)));
    const ao = 0.74 + 0.26 * smooth(0, 0.12, u);
    for (let x = 0; x < wpx; x++) {
      const t = (x + 0.5 - wpx / 2) / r;
      const at = Math.abs(t);
      if (at > 1 + 1.2 / r) continue;
      const tc = clamp(t, -0.999, 0.999);
      const nz0 = Math.sqrt(1 - tc * tc);
      let nx = tc;
      let ny = slope * nz0 * 0.9;
      let nz = nz0;
      const nl = Math.hypot(nx, ny, nz);
      nx /= nl;
      ny /= nl;
      nz /= nl;
      const alb = stripeAmt > 0.01 ? mixc(body, stripeDark, 0) : body;
      let col;
      if (stripeAmt > 0.01) {
        const sc = mixc(body, stripeC, stripeAmt);
        shadePin(out, nx, ny, nz, sc, pinPal, stripeAmt > 0.5, at);
      } else {
        shadePin(out, nx, ny, nz, alb, pinPal, false, at);
      }
      col = out;
      const o = (y * wpx + x) * 4;
      d[o] = clamp(col[0] * ao, 0, 255);
      d[o + 1] = clamp(col[1] * ao, 0, 255);
      d[o + 2] = clamp(col[2] * ao, 0, 255);
      d[o + 3] = clamp((1 - at) * r + 0.5, 0, 1) * 255;
    }
  }
  cx.putImageData(img, 0, 0);
  return { cv, w: wpx, h: hpx, ppu };
}

/** The pin's head: a lit sphere. */
function bakeHeadSprite(g, pinPal, ppu) {
  const hr = HEAD_R * g.pr * ppu;
  const s = Math.ceil(2 * hr + 4);
  const cv = makeCanvas(s, s);
  const cx = cv.getContext('2d');
  const img = cx.createImageData(s, s);
  const d = img.data;
  const out = [0, 0, 0];
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const px = (x + 0.5 - s / 2) / hr;
      const py = (y + 0.5 - s / 2) / hr;
      const dd = Math.sqrt(px * px + py * py);
      if (dd > 1 + 1.2 / hr) continue;
      const nz = Math.sqrt(Math.max(0, 1 - dd * dd));
      const nl = Math.hypot(px, py, nz) || 1;
      shadePin(out, px / nl, py / nl, nz / nl, pinPal.bodyRGB, pinPal, false, Math.min(1, dd));
      const o = (y * s + x) * 4;
      d[o] = clamp(out[0], 0, 255);
      d[o + 1] = clamp(out[1], 0, 255);
      d[o + 2] = clamp(out[2], 0, 255);
      d[o + 3] = clamp((1 - dd) * hr + 0.5, 0, 1) * 255;
    }
  }
  cx.putImageData(img, 0, 0);
  return { cv, w: s, h: s, ppu };
}

// ---------------------------------------------------------------- the ball

export const TEX_W = 320;
export const TEX_H = 160;
// Three holes in the ball's own frame (x right, y down, z toward the viewer when it is unturned).
const HOLES = [
  { d: [-0.13, -0.4, 0.91], r: 0.118 },
  { d: [0.13, -0.4, 0.91], r: 0.118 },
  { d: [0, 0.37, 0.93], r: 0.14 },
].map((h) => {
  const n = Math.hypot(h.d[0], h.d[1], h.d[2]);
  return { d: [h.d[0] / n, h.d[1] / n, h.d[2] / n], cos: Math.cos(h.r), r: h.r };
});

/**
 * A ball's surface as a lat/long colour map: the swirl and three finger holes. Sampled from 3D noise so
 * nothing pinches at the poles or shows a seam.
 */
export function bakeBallTex(look, pal) {
  const data = new Uint8ClampedArray(TEX_W * TEX_H * 3);
  const base = hex(pal.base);
  const dark = hex(pal.dark);
  const light = hex(pal.light);
  const swirl = hex(pal.swirl);
  const holeCol = hex(LOOK[look].ball.holeDark);
  const lonS = new Float32Array(TEX_W);
  const lonC = new Float32Array(TEX_W);
  for (let u = 0; u < TEX_W; u++) {
    const lon = ((u + 0.5) / TEX_W - 0.5) * TAU;
    lonS[u] = Math.sin(lon);
    lonC[u] = Math.cos(lon);
  }
  const seed = 3 + look * 11;
  for (let v = 0; v < TEX_H; v++) {
    const lat = ((v + 0.5) / TEX_H - 0.5) * Math.PI;
    const ls = Math.sin(lat);
    const lc = Math.cos(lat);
    for (let u = 0; u < TEX_W; u++) {
      const dx = lc * lonS[u];
      const dy = ls;
      const dz = lc * lonC[u];
      let col;
      if (look === 1) {
        // marbled: the swirl colour runs in long warped bands through the base, with soft dark clouds
        const px = dx * 1.5 + seed;
        const py = dy * 1.5;
        const pz = dz * 1.5;
        const qx = px + 1.5 * noise3(px * 0.7 + 3, py * 0.7, pz * 0.7);
        const qy = py + 1.5 * noise3(px * 0.7, py * 0.7 + 7, pz * 0.7);
        const qz = pz + 1.5 * noise3(px * 0.7, py * 0.7, pz * 0.7 + 11);
        const m = fbm3(qx * 0.9, qy * 0.9, qz * 0.9, 3);
        const band = 0.5 + 0.5 * Math.sin(m * 9.5 + py * 1.2);
        const cloud = smooth(0.45, 0.8, fbm3(px * 0.6 + 20, py * 0.6, pz * 0.6, 2));
        col = mixc(base, swirl, smooth(0.3, 0.75, band) * 0.9);
        col = mixc(col, dark, cloud * 0.35);
        col = mixc(col, light, smooth(0.85, 1, band) * 0.15);
      } else if (look === 2) {
        // neon: dark body, thin glowing lines of the second colour
        const px = dx * 1.9 + seed;
        const py = dy * 1.9;
        const pz = dz * 1.9;
        const qx = px + 1.4 * noise3(px, py + 5, pz);
        const qy = py + 1.4 * noise3(px + 9, py, pz);
        const qz = pz + 1.4 * noise3(px, py, pz + 13);
        const m = fbm3(qx * 1.2, qy * 1.2, qz * 1.2, 4);
        const line = Math.pow(1 - Math.abs(Math.sin(m * 9.5 + py * 1.4)), 5);
        const wash = smooth(0.4, 0.75, fbm3(px * 0.7 + 30, py * 0.7, pz * 0.7, 3));
        col = mixc(mixc(dark, base, 0.55 + 0.4 * wash), swirl, clamp(line * 1.15, 0, 1));
      } else {
        // solid, with a faint swirl and a trace of flecks, like a plain urethane ball
        const px = dx * 2 + seed;
        const py = dy * 2;
        const pz = dz * 2;
        const w = fbm3(px, py, pz, 3);
        col = mixc(base, swirl, smooth(0.45, 0.8, w) * 0.5);
        const fl = noise3(dx * 38, dy * 38, dz * 38);
        if (fl > 0.9) col = mixc(col, light, 0.16);
      }
      // the finger holes: dark, with a lighter lip
      for (const h of HOLES) {
        const cs = dx * h.d[0] + dy * h.d[1] + dz * h.d[2];
        if (cs > h.cos) {
          const a = Math.acos(Math.min(1, cs));
          const k = a / h.r;
          const inner = mixc(holeCol, mixc(dark, holeCol, 0.5), smooth(0.2, 1, k));
          col = mixc(inner, col, smooth(0.9, 1.0, k));
          if (k > 0.78) col = mixc(col, light, (k - 0.78) * 0.9 * (1 - smooth(0.96, 1, k)));
        } else if (cs > h.cos - 0.012) {
          col = mixc(col, light, 0.22);
        }
      }
      const o = (v * TEX_W + u) * 3;
      data[o] = col[0];
      data[o + 1] = col[1];
      data[o + 2] = col[2];
    }
  }
  return { data, rim: light, dark };
}

/**
 * The lighting of a ball of radius rpx, which does not change as it turns: view-space normals, light,
 * highlights, a reflection of the ceiling lamps, a bounce from the lane.
 */
function buildBallGfx(rpx, lp, laneRGB) {
  const S = 2 * rpx + 4;
  const n = S * S;
  const gfx = {
    rpx,
    S,
    nx: new Float32Array(n),
    ny: new Float32Array(n),
    nz: new Float32Array(n),
    lit: new Float32Array(n),
    addW: new Float32Array(n),
    bounce: new Float32Array(n),
    fr: new Float32Array(n),
    cov: new Uint8Array(n),
  };
  const L = [-0.46, -0.58, 0.67];
  const ln = Math.hypot(L[0], L[1], L[2]);
  for (let i = 0; i < 3; i++) L[i] /= ln;
  const Hh = [L[0], L[1], L[2] + 1];
  const hn = Math.hypot(Hh[0], Hh[1], Hh[2]);
  for (let i = 0; i < 3; i++) Hh[i] /= hn;
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const px = (i + 0.5 - S / 2) / rpx;
      const py = (j + 0.5 - S / 2) / rpx;
      const d = Math.sqrt(px * px + py * py);
      if (d > 1 + 1 / rpx) continue;
      const p = j * S + i;
      const nz0 = Math.sqrt(Math.max(0, 1 - d * d));
      const nl = Math.hypot(px, py, nz0) || 1;
      const nx = px / nl;
      const ny = py / nl;
      const nz = nz0 / nl;
      gfx.nx[p] = nx;
      gfx.ny[p] = ny;
      gfx.nz[p] = nz;
      gfx.cov[p] = clamp((1 - d) * rpx + 0.5, 0, 1) * 255;
      const diff = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
      gfx.lit[p] = lp.amb + lp.kd * diff + lp.emissive;
      const nh = Math.max(0, nx * Hh[0] + ny * Hh[1] + nz * Hh[2]);
      let add = Math.pow(nh, lp.gloss) * lp.spec;
      // the ceiling's lamp bar, mirrored in the ball
      const rx = 2 * nz * nx;
      const ry = 2 * nz * ny;
      const band = smooth(-0.9, -0.8, ry) * (1 - smooth(-0.66, -0.56, ry)) * (1 - smooth(0.45, 0.72, Math.abs(rx)));
      add += band * lp.env;
      gfx.addW[p] = add;
      gfx.bounce[p] = smooth(0.25, 0.9, ry) * 0.3 * (1 - smooth(0.7, 1, Math.abs(rx)));
      gfx.fr[p] = Math.pow(1 - nz, 2.4);
    }
  }
  gfx.laneRGB = laneRGB;
  gfx.lp = lp;
  return gfx;
}

/** Sample the texture of a ball through the turn R (object to view, row major) into img. */
function rasterBall(gfx, tex, R, img) {
  const { nx, ny, nz, lit, addW, bounce, fr, cov } = gfx;
  const out = img.data;
  const td = tex.data;
  const lp = gfx.lp;
  const lane = gfx.laneRGB;
  const rim = tex.rim;
  const rimK = lp.rim;
  const edgeDark = lp.rim > 0 ? 0.0 : 0.34;
  const n = gfx.S * gfx.S;
  const r00 = R[0], r01 = R[1], r02 = R[2], r10 = R[3], r11 = R[4], r12 = R[5], r20 = R[6], r21 = R[7], r22 = R[8];
  for (let p = 0; p < n; p++) {
    const o = p * 4;
    const cv = cov[p];
    if (cv === 0) {
      out[o + 3] = 0;
      continue;
    }
    const vx = nx[p];
    const vy = ny[p];
    const vz = nz[p];
    // object direction = R^T * view normal
    const dx = r00 * vx + r10 * vy + r20 * vz;
    const dy = r01 * vx + r11 * vy + r21 * vz;
    const dz = r02 * vx + r12 * vy + r22 * vz;
    let fu = (Math.atan2(dx, dz) / TAU + 0.5) * TEX_W - 0.5;
    let fv = (Math.asin(clamp(dy, -1, 1)) / Math.PI + 0.5) * TEX_H - 0.5;
    if (fv < 0) fv = 0;
    else if (fv > TEX_H - 1.001) fv = TEX_H - 1.001;
    let u0 = Math.floor(fu);
    const au = fu - u0;
    const v0 = Math.floor(fv);
    const av = fv - v0;
    if (u0 < 0) u0 += TEX_W;
    const u1 = u0 + 1 >= TEX_W ? 0 : u0 + 1;
    const i00 = (v0 * TEX_W + u0) * 3;
    const i10 = (v0 * TEX_W + u1) * 3;
    const i01 = i00 + TEX_W * 3;
    const i11 = i10 + TEX_W * 3;
    const w00 = (1 - au) * (1 - av);
    const w10 = au * (1 - av);
    const w01 = (1 - au) * av;
    const w11 = au * av;
    const ar = td[i00] * w00 + td[i10] * w10 + td[i01] * w01 + td[i11] * w11;
    const ag = td[i00 + 1] * w00 + td[i10 + 1] * w10 + td[i01 + 1] * w01 + td[i11 + 1] * w11;
    const ab = td[i00 + 2] * w00 + td[i10 + 2] * w10 + td[i01 + 2] * w01 + td[i11 + 2] * w11;
    const f = fr[p];
    const l = lit[p] * (1 - edgeDark * f);
    const aw = addW[p] * 255;
    const bo = bounce[p];
    const rm = f * rimK;
    out[o] = ar * l + aw + lane[0] * bo * 0.5 + rim[0] * rm;
    out[o + 1] = ag * l + aw + lane[1] * bo * 0.5 + rim[1] * rm;
    out[o + 2] = ab * l + aw + lane[2] * bo * 0.5 + rim[2] * rm;
    out[o + 3] = cv;
  }
}

/** A rotation of angle th about the in-plane axis (ax, ay, 0), composed on the left of R. */
function turnBall(R, ax, ay, th) {
  const c = Math.cos(th);
  const s = Math.sin(th);
  const t = 1 - c;
  const m0 = t * ax * ax + c;
  const m1 = t * ax * ay;
  const m2 = ay * s;
  const m3 = t * ax * ay;
  const m4 = t * ay * ay + c;
  const m5 = -ax * s;
  const m6 = -ay * s;
  const m7 = ax * s;
  const m8 = c;
  const a = R[0], b = R[1], cc = R[2], d = R[3], e = R[4], f = R[5], gg = R[6], h = R[7], i = R[8];
  R[0] = m0 * a + m1 * d + m2 * gg;
  R[1] = m0 * b + m1 * e + m2 * h;
  R[2] = m0 * cc + m1 * f + m2 * i;
  R[3] = m3 * a + m4 * d + m5 * gg;
  R[4] = m3 * b + m4 * e + m5 * h;
  R[5] = m3 * cc + m4 * f + m5 * i;
  R[6] = m6 * a + m7 * d + m8 * gg;
  R[7] = m6 * b + m7 * e + m8 * h;
  R[8] = m6 * cc + m7 * f + m8 * i;
  // keep it a rotation: orthonormalise the rows
  for (let r = 0; r < 3; r++) {
    for (let q = 0; q < r; q++) {
      const dt = R[r * 3] * R[q * 3] + R[r * 3 + 1] * R[q * 3 + 1] + R[r * 3 + 2] * R[q * 3 + 2];
      R[r * 3] -= dt * R[q * 3];
      R[r * 3 + 1] -= dt * R[q * 3 + 1];
      R[r * 3 + 2] -= dt * R[q * 3 + 2];
    }
    const nn = Math.hypot(R[r * 3], R[r * 3 + 1], R[r * 3 + 2]) || 1;
    R[r * 3] /= nn;
    R[r * 3 + 1] /= nn;
    R[r * 3 + 2] /= nn;
  }
}

function rotX(R, a) {
  R.set([1, 0, 0, 0, Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a)]);
}
function rotMul(R, ax, ay, az, a) {
  // R = Rot(axis, a) * R for any unit axis
  const c = Math.cos(a);
  const s = Math.sin(a);
  const t = 1 - c;
  const m = [
    t * ax * ax + c, t * ax * ay - az * s, t * ax * az + ay * s,
    t * ax * ay + az * s, t * ay * ay + c, t * ay * az - ax * s,
    t * ax * az - ay * s, t * ay * az + ax * s, t * az * az + c,
  ];
  const o = Array.from(R);
  for (let r = 0; r < 3; r++) {
    for (let q = 0; q < 3; q++) R[r * 3 + q] = m[r * 3] * o[q] + m[r * 3 + 1] * o[3 + q] + m[r * 3 + 2] * o[6 + q];
  }
}


// ---------------------------------------------------------------- the far wall (perspective only)

function shadeCss(h, k) {
  const c = hex(h);
  return rgba([clamp(c[0] * k, 0, 255), clamp(c[1] * k, 0, 255), clamp(c[2] * k, 0, 255)], 1);
}

/** A neon line: the same path stroked wide and faint, then thin and bright, added to what is under it. */
function neonStroke(c, trace, color, lw, a) {
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.lineJoin = 'round';
  c.lineCap = 'round';
  for (const [k, al] of [[6, 0.07], [3.4, 0.14], [1.8, 0.3], [1, 0.95]]) {
    c.strokeStyle = rgba(hex(color), al * (a === undefined ? 1 : a));
    c.lineWidth = lw * k;
    trace();
    c.stroke();
  }
  c.restore();
}

/** A bowling pin's outline (the pin's own profile), base centre (xc, yb), height hp, belly radius rp. */
function tracePinOutline(c, xc, yb, hp, rp) {
  c.beginPath();
  const n = 26;
  for (let i = 0; i <= n; i++) {
    const u = (HEAD_U * i) / n;
    c.lineTo(xc - profR(u) * rp, yb - u * hp);
  }
  c.arc(xc, yb - HEAD_U * hp, HEAD_R * rp, Math.PI, 0);
  for (let i = n; i >= 0; i--) {
    const u = (HEAD_U * i) / n;
    c.lineTo(xc + profR(u) * rp, yb - u * hp);
  }
  c.closePath();
}

/** An atomic-age starburst: eight spokes, long and short, with a bead on each. */
function wallStar(c, x, y, r, col, dot) {
  c.save();
  c.strokeStyle = col;
  c.fillStyle = col;
  c.lineWidth = Math.max(1, r * 0.09);
  c.lineCap = 'round';
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * TAU;
    const long = k % 2 === 0;
    const r1 = r * (long ? 1 : 0.62);
    c.beginPath();
    c.moveTo(x + Math.cos(a) * r * 0.18, y + Math.sin(a) * r * 0.18);
    c.lineTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1);
    c.stroke();
    c.beginPath();
    c.arc(x + Math.cos(a) * r1, y + Math.sin(a) * r1, r * (long ? 0.1 : 0.07), 0, TAU);
    c.fill();
  }
  c.beginPath();
  c.arc(x, y, r * 0.15, 0, TAU);
  c.fill();
  if (dot) {
    c.fillStyle = dot;
    c.beginPath();
    c.arc(x, y, r * 0.07, 0, TAU);
    c.fill();
  }
  c.restore();
}

/**
 * One masking unit of the far wall, in the look's style, over x0..x1, y0..y1: a panel with the look's motif
 * and, under it, the dark opening of the pit (the bottom part). `seed` varies the wood grain between units.
 */
export function wallUnit(c, look, th, x0, y0, x1, y1, seed) {
  const m = th.mask;
  const wl = th.wall;
  const w = x1 - x0;
  const h = y1 - y0;
  const open = clamp(h * 0.3, 6, 90);
  const py1 = y1 - open;
  const bh = py1 - y0;
  const lw = Math.max(1, Math.min(w, h) * 0.018);
  const cr = Math.min(w, h) * (look === 0 ? 0.04 : 0.03);
  c.save();
  if (look === 0) {
    // cream enamel, chrome edge, teal stripes, three starbursts
    c.fillStyle = lin(c, 0, y0, 0, py1, [[0, m.body], [1, shadeCss(m.body, 0.84)]]);
    roundRectPath(c, x0, y0, w, bh + 2, cr);
    c.fill();
    c.fillStyle = m.accent;
    c.fillRect(x0, y0 + bh * 0.12, w, bh * 0.07);
    c.fillStyle = m.accentDark;
    c.fillRect(x0, y0 + bh * 0.2, w, bh * 0.015);
    c.fillStyle = m.accent;
    c.fillRect(x0, y0 + bh * 0.82, w, bh * 0.06);
    const sr = Math.min(w * 0.09, bh * 0.22);
    wallStar(c, x0 + w * 0.2, y0 + bh * 0.5, sr * 0.9, wl.starTeal, wl.starDot);
    wallStar(c, x0 + w * 0.5, y0 + bh * 0.5, sr * 1.25, wl.starRed, wl.starDot);
    wallStar(c, x0 + w * 0.8, y0 + bh * 0.5, sr * 0.9, wl.starTeal, wl.starDot);
    c.strokeStyle = m.trim;
    c.lineWidth = lw * 2;
    roundRectPath(c, x0 + lw, y0 + lw, w - 2 * lw, bh - lw, cr);
    c.stroke();
    c.strokeStyle = m.trimDark;
    c.lineWidth = lw * 0.6;
    roundRectPath(c, x0 + lw * 2.2, y0 + lw * 2.2, w - 4.4 * lw, bh - 3 * lw, cr * 0.75);
    c.stroke();
  } else if (look === 1) {
    // wood panel with a rising sun: sunburst rays, then concentric arches in brown, orange, gold and avocado
    c.fillStyle = lin(c, 0, y0, 0, py1, [[0, shadeCss(m.body, 1.25)], [1, shadeCss(m.body, 0.85)]]);
    roundRectPath(c, x0, y0, w, bh + 2, cr);
    c.fill();
    c.save();
    roundRectPath(c, x0, y0, w, bh + 2, cr);
    c.clip();
    const rnd = rng(seed * 77 + 5);
    for (let i = 0; i < 60; i++) {
      const y = y0 + rnd() * bh;
      const len = w * (0.25 + rnd() * 0.7);
      const x = x0 + rnd() * (w - len * 0.4);
      c.strokeStyle = rnd() > 0.5 ? rgba(hex(wl.grainDark), 0.3) : rgba(hex(wl.grainLight), 0.14);
      c.lineWidth = Math.max(0.6, bh * 0.006 * (0.5 + rnd()));
      c.beginPath();
      c.moveTo(x, y);
      c.bezierCurveTo(x + len * 0.3, y + (rnd() - 0.5) * bh * 0.03, x + len * 0.6, y + (rnd() - 0.5) * bh * 0.03, x + len, y);
      c.stroke();
    }
    const xc = x0 + w / 2;
    const yb = py1 + bh * 0.02;
    // rays
    c.fillStyle = rgba(hex(wl.gold), 0.4);
    const nr = 19;
    for (let i = 0; i < nr; i++) {
      const a0 = Math.PI + ((i + 0.18) / nr) * Math.PI;
      const a1 = Math.PI + ((i + 0.62) / nr) * Math.PI;
      c.beginPath();
      c.moveTo(xc, yb);
      c.lineTo(xc + Math.cos(a0) * w, yb + Math.sin(a0) * w);
      c.lineTo(xc + Math.cos(a1) * w, yb + Math.sin(a1) * w);
      c.closePath();
      c.fill();
    }
    // arches
    const cols = [wl.brown, wl.orange, wl.gold, wl.avocado, wl.cream, wl.orange];
    for (let k = 0; k < cols.length; k++) {
      const f = 0.94 - k * 0.15;
      c.fillStyle = cols[k];
      c.beginPath();
      c.ellipse(xc, yb, w * 0.5 * f, bh * f * 1.0, 0, Math.PI, TAU);
      c.closePath();
      c.fill();
      c.strokeStyle = 'rgba(30,12,0,0.35)';
      c.lineWidth = Math.max(0.8, lw * 0.6);
      c.stroke();
    }
    c.restore();
    c.strokeStyle = m.bezel;
    c.lineWidth = lw * 2.2;
    roundRectPath(c, x0 + lw, y0 + lw, w - 2 * lw, bh - lw, cr);
    c.stroke();
    c.strokeStyle = wl.gold;
    c.lineWidth = lw * 0.7;
    roundRectPath(c, x0 + lw * 2.6, y0 + lw * 2.6, w - 5.2 * lw, bh - 4 * lw, cr * 0.7);
    c.stroke();
  } else {
    // black light: a near-black panel, two neon borders, a neon pin outline and chevrons either side
    c.fillStyle = m.body;
    roundRectPath(c, x0, y0, w, bh + 2, cr);
    c.fill();
    c.fillStyle = lin(c, 0, y0, 0, py1, [[0, 'rgba(60,20,120,0.0)'], [1, 'rgba(90,30,170,0.28)']]);
    c.fill();
    const rnd = rng(seed * 31 + 9);
    c.fillStyle = rgba(hex(wl.star), 0.5);
    for (let i = 0; i < 26; i++) c.fillRect(x0 + lw * 4 + rnd() * (w - lw * 8), y0 + lw * 4 + rnd() * (bh - lw * 8), lw * 0.8, lw * 0.8);
    neonStroke(c, () => roundRectPath(c, x0 + lw * 2.5, y0 + lw * 2.5, w - lw * 5, bh - lw * 4, cr), wl.pink, lw * 1.3);
    neonStroke(c, () => roundRectPath(c, x0 + lw * 7, y0 + lw * 7, w - lw * 14, bh - lw * 12, cr * 0.7), wl.cyan, lw * 1.0);
    // the pin, centred, under a faint ring
    const hp = bh * 0.62;
    const rp = (hp * 0.057) / 0.361;
    const xc = x0 + w / 2;
    const yb = y0 + bh * 0.82;
    neonStroke(c, () => { c.beginPath(); c.arc(xc, y0 + bh * 0.5, bh * 0.4, 0, TAU); }, wl.violet, lw * 0.9, 0.7);
    neonStroke(c, () => tracePinOutline(c, xc, yb, hp, rp * 1.7), wl.cyan, lw * 1.3);
    // chevrons, three each side, pointing up
    for (const [cxm, col] of [[x0 + w * 0.18, wl.lime], [x0 + w * 0.82, wl.lime]]) {
      for (let i = 0; i < 3; i++) {
        const cy = y0 + bh * (0.36 + i * 0.16);
        neonStroke(c, () => {
          c.beginPath();
          c.moveTo(cxm - w * 0.06, cy + bh * 0.06);
          c.lineTo(cxm, cy - bh * 0.02);
          c.lineTo(cxm + w * 0.06, cy + bh * 0.06);
        }, col, lw * 1.0);
      }
    }
  }
  // the pit opening: a dark hole under the panel with a cushion lip at its foot
  const pit = th.pit;
  c.fillStyle = lin(c, 0, py1, 0, y1, [[0, pit.deep], [0.7, pit.floor], [1, pit.cushion]]);
  c.fillRect(x0 + w * 0.03, py1, w * 0.94, open);
  c.fillStyle = 'rgba(0,0,0,0.5)';
  c.fillRect(x0 + w * 0.03, py1, w * 0.94, Math.max(2, open * 0.18));
  c.restore();
}

// ---------------------------------------------------------------- the view

/**
 * @param {{geo: object, tuning: object, scorer?: object}} opts `scorer` is for dev pages and tests: when
 *   given it is used instead of the real one (and is not disposed by the view).
 */
export function createView(opts) {
  let g = opts.geo;
  let tn = opts.tuning || {};
  const givenScorer = opts.scorer || null;
  const scorer = givenScorer || (createRealScorer ? createRealScorer() : null);
  let look = clamp(Math.round(tn.look || 0), 0, 2);
  let th = null;
  let tilt = 0.55;
  let nearTilt = 0.55; // how high a ball is drawn off the ground on the bowler's screen (kept as it always was)
  let dd = 0.62; // the pin deck's depth as drawn / as played
  let sig = '';
  // The far end's lane-to-drawn map (see buildMap): vy(y) and its slope vk(y).
  const vm = { id: true, yB: 0, yA: 0, yS: 0, vA: 0, d: 1, a: 0, b: 0 };
  // The far screen in perspective (tuning.perspTaper under 1): see buildProj and project.
  const pj = { on: false, sB: 1, k0: 1.3, D: 1, Yh: 0, dH: 1, cx: 0, hero: 1.1, scoreFrac: 0.17, scoreH: 0, sTop: 1, yTop: 0, pitch: 0, nl: false, lean: 0 };
  const pt = { X: 0, Y: 0, s: 1, dk: 1 }; // scratch results of project()
  const pt2 = { X: 0, Y: 0, s: 1, dk: 1 };
  let persp = null; // the baked far screen: { cv, scale }
  let pin3 = null; // the pin renderer (perspective only)
  let pinBudget = 2; // new sprites of resting pins built per frame (0: all at once, for a still picture)
  let near = null; // the baked bowler's screen when it leans: { cv, scale }

  // caches (dropped by setGeo, dispose)
  let woods = null; // grain tiles
  let bs = 0; // bake scale, device px per world px
  let bands = []; // baked bands of the lane
  let maskFrame = null;
  let pinSpr = null;
  let headSpr = null;
  let blob = null;
  let balls = null; // { rpx, gfx, tex[], rack[], scratch, img }
  let backdrop = null;
  const glows = new Map();
  let builds = 0;
  let lastBuildMs = 0;

  // live state
  let ballSt = null; // orientation of the ball in play
  let retSt = null; // and of the one coming home
  const cs = { on: false, rack: false, t: 0, p: null, barVis: false, barY: 0, barH: 0, z: 1, hold: false, tableA: 0 };
  const ents = [];
  let entN = 0;
  const held = []; // spots of the pins the table is holding this frame

  function palettes() {
    th = LOOK[look];
    const p = th.pin;
    th.pinPal = {
      bodyRGB: hex(p.body),
      shadeRGB: hex(p.shade),
      shadeDarkRGB: hex(p.shadeDark),
      warmRGB: hex(p.warm),
      stripeRGB: hex(p.stripe),
      stripeDarkRGB: hex(p.stripeDark),
      outlineRGB: [20, 14, 10],
      outlineA: look === 2 ? 0.0 : 0.5,
      glowOn: look === 2,
    };
  }

  function setup(geo, tuning) {
    g = geo;
    tn = tuning || tn;
    look = clamp(Math.round(tn.look || 0), 0, 2);
    tilt = typeof tn.viewTilt === 'number' ? tn.viewTilt : 0.55;
    nearTilt = Math.min(tilt, 0.55);
    buildProj();
    // (in perspective the camera is the projection: the deck squeeze and the flat pin height are not used on the far
    // screen, but the bowler's screen is still baked with them so that it stays what flat mode draws)
    dd = clamp(typeof tn.deckDepth === 'number' && isFinite(tn.deckDepth) ? tn.deckDepth : 0.62, 0.3, 1);
    if (pj.on) tilt = nearTilt;
    buildMap();
    palettes();
  }

  /**
   * One map for everything drawn at a lane position on the far screen. The pin deck is drawn dd times as
   * deep as it is played (the rows close up, as seen from the foul line); the lane in front of it is stretched
   * to give the room back, so that vy(H) = H with slope 1 and the seam between the two iPads does not move.
   *   y <= deckY0            pit and mask: as is
   *   deckY0 .. sweepY + r   the deck: slope dd
   *   .. H                   a cubic Hermite, slope dd to 1, value H at the seam
   *   y >= H                 the gap and the bowler's screen: as is
   */
  function buildMap() {
    vm.d = dd;
    vm.yB = g.deckY0;
    vm.yA = Math.min(g.sweepY + g.r, g.H - 4);
    vm.yS = g.H;
    vm.id = dd >= 0.999 || vm.yA <= vm.yB;
    vm.vA = vm.yB + (vm.yA - vm.yB) * dd;
    // Hermite on [yA, yS]: p(t) = vA + h*(m0 t + c2 t^2 + c3 t^3), t in 0..1, slopes m0 = dd at t=0, 1 at t=1
    const h = vm.yS - vm.yA;
    const sec = (vm.yS - vm.vA) / h; // the secant, > 1, so the slope never turns back
    vm.a = 3 * sec - 2 * dd - 1; // t^2 coefficient (as a slope-per-unit multiple)
    vm.b = dd + 1 - 2 * sec; // t^3 coefficient
  }
  /** Lane y to drawn y. */
  function vy(y) {
    if (vm.id || y <= vm.yB || y >= vm.yS) return y;
    if (y <= vm.yA) return vm.yB + (y - vm.yB) * vm.d;
    const h = vm.yS - vm.yA;
    const t = (y - vm.yA) / h;
    return vm.vA + h * t * (vm.d + t * (vm.a + t * vm.b));
  }
  /** d(drawn y) / d(lane y). */
  function vk(y) {
    if (vm.id || y <= vm.yB || y >= vm.yS) return 1;
    if (y <= vm.yA) return vm.d;
    const t = (y - vm.yA) / (vm.yS - vm.yA);
    return vm.d + t * (2 * vm.a + t * 3 * vm.b);
  }
  /** How high a ball is drawn off the ground at lane y: as it always was near the bowler, rising to the pins' view. */
  function ballTilt(y) {
    if (y >= g.H || tilt <= nearTilt) return nearTilt;
    const t = clamp((g.H - y) / Math.max(1, g.H - vm.yA), 0, 1);
    return nearTilt + (tilt - nearTilt) * t;
  }
  /**
   * The far screen's perspective (tuning.perspTaper under 0.995; at 1 the view draws the flat lane as before).
   * For lane y in [0, H] with t = H - y: s(t) = 1 / (1 + t / D), the row Y = Yh + (H - Yh) s, the column
   * X = cx + (x - cx) s. D comes from the taper (the lane's width at the back row of pins over its width
   * at the seam), the horizon Yh from the stretch k0, so that Y(0) = H and s(0) = 1: the lane meets the
   * bowler's screen exactly. Ground depth is scaled by k0 s^2 (a width scale s, a depth-over-width k0 s).
   */
  function buildProj() {
    const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
    pj.sB = clamp(num(tn.perspTaper, 1), 0.4, 1);
    pj.on = pj.sB < 0.995;
    // the bowler's screen leans toward the bowler (tuning.js, nearScale: the one rule drawing and touch share)
    pj.lean = pj.on ? nearScale(g, tn, g.foulY) - 1 : 0;
    pj.nl = pj.lean > 0.0005;
    pj.k0 = clamp(num(tn.perspStretch, 1.3), 1, 1.6);
    pj.hero = clamp(num(tn.pinHero, 1.1), 1, 1.4);
    pj.scoreFrac = clamp(num(tn.scoreFrac, 0.17), 0.12, 0.3);
    if (!pj.on) return;
    const tB = g.H - g.backY;
    pj.D = (tB * pj.sB) / (1 - pj.sB);
    pj.Yh = g.H - pj.k0 * pj.D;
    pj.dH = g.H - pj.Yh;
    pj.cx = g.W / 2;
    pj.scoreH = pj.scoreFrac * g.H;
    pj.sTop = 1 / (1 + (g.H - g.maskY) / pj.D); // at the far end of the pit, where the masking unit stands
    pj.yTop = pj.Yh + pj.dH * pj.sTop; // the floor's far edge
    const u = g.W / 820;
    pj.pitch = g.ret.trackX - (g.gx0 - 14 * u); // lanes come in mirrored pairs: this far apart
  }
  /**
   * A lane point to the screen: out.X, out.Y, out.s (width scale), out.dk (ground depth scale over s: the
   * height of a ground circle over its width). Flat: the old deck map (X = x, s = 1). Perspective: below the
   * far screen (y >= H) the identity.
   */
  function project(x, y, out) {
    if (!pj.on) {
      out.X = x;
      out.Y = vy(y);
      out.s = 1;
      out.dk = vk(y);
      return out;
    }
    if (y >= g.H) {
      if (pj.nl) {
        // the bowler's screen leans: wider by nearScale about the middle, rows where they were. A ground circle
        // stays round (its depth ratio eases from the far screen's at the seam to 1 a few ball radii on).
        const sn = nearScale(g, tn, y);
        out.X = g.cx + (x - g.cx) * sn;
        out.Y = y;
        out.s = sn;
        out.dk = 1 + (pj.k0 - 1) * (1 - smooth(g.H, g.H + 4 * g.r, y));
        return out;
      }
      out.X = x;
      out.Y = y;
      out.s = 1;
      out.dk = 1;
      return out;
    }
    const s = 1 / (1 + (g.H - y) / pj.D);
    out.X = pj.cx + (x - pj.cx) * s;
    out.Y = pj.Yh + pj.dH * s;
    out.s = s;
    out.dk = pj.k0 * s;
    return out;
  }
  /** The bowler's screen's scale at lane y (1 unless it leans). */
  function nsc(y) {
    return pj.nl ? nearScale(g, tn, y) : 1;
  }
  /**
   * Inside a save(): make what is drawn in lane coordinates around (x, y) come out as the leaning screen shows it
   * (uniformly scaled about its centre, which sits where the lean puts it; rows stay). Returns the scale.
   */
  function nearXf(c, x, y) {
    const sn = nsc(y);
    if (sn !== 1) {
      c.translate(g.cx + (x - g.cx) * sn, y);
      c.scale(sn, sn);
      c.translate(-x, -y);
    }
    return sn;
  }
  /** The row a screen row stands for: the distance beyond the seam. */
  function tAtRow(Y) {
    const sc = (Y - pj.Yh) / pj.dH;
    return pj.D * (1 / sc - 1);
  }
  /** How high a ball is drawn off the floor as it goes: as near the bowler at the seam, the pitched view toward the pins. */
  function ballHeightK(y) {
    return nearTilt + (1 - nearTilt) * clamp((g.H - y) / (g.H * 0.45), 0, 1);
  }
  setup(g, tn);

  function dropCanvas(cv) {
    if (cv) {
      cv.width = 1;
      cv.height = 1;
    }
  }
  function dropStatics() {
    for (const b of bands) if (b) dropCanvas(b.cv);
    bands = [];
    if (maskFrame) dropCanvas(maskFrame.cv);
    maskFrame = null;
    if (persp) dropCanvas(persp.cv);
    persp = null;
    if (near) dropCanvas(near.cv);
    near = null;
    bs = 0;
  }
  function dropSprites() {
    if (pinSpr) dropCanvas(pinSpr.cv);
    if (headSpr) dropCanvas(headSpr.cv);
    pinSpr = null;
    headSpr = null;
    if (pin3) pin3.clear();
    pin3 = null;
    if (blob) dropCanvas(blob);
    blob = null;
    if (balls) {
      for (const s of balls.rack) if (s) dropCanvas(s);
      dropCanvas(balls.scratch);
    }
    balls = null;
    for (const c of glows.values()) dropCanvas(c);
    glows.clear();
  }

  function signature() {
    return [g.W, g.H, g.G, g.lw, g.gw, g.pr, g.ph, g.r, g.maskY, g.deckY0, g.foulY, g.ret.y0, look, tilt, dd, pj.sB, pj.k0, pj.scoreFrac, pj.hero, pj.lean].map((v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)).join(',');
  }

  // ------------------------------------------------------------ scale and bands

  function ctmScale(ctx) {
    try {
      const m = ctx.getTransform && ctx.getTransform();
      if (m) return Math.hypot(m.a, m.b) || 1;
    } catch (e) {
      /* a context without getTransform: assume 1 */
    }
    return 1;
  }
  function bucketScale(sc) {
    for (const b of SCALES) if (b >= sc * 0.97) return b;
    return SCALES[SCALES.length - 1];
  }
  function bandHeight() {
    return Math.floor(MAX_BAND_PX / bs);
  }
  function bandVisible(ctx, y0, y1) {
    let m = null;
    try {
      m = ctx.getTransform && ctx.getTransform();
    } catch (e) {
      m = null;
    }
    const cw = ctx.canvas && ctx.canvas.width;
    const ch = ctx.canvas && ctx.canvas.height;
    if (!m || !cw || !ch) return true;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [x, y] of [[0, y0], [g.W, y0], [0, y1], [g.W, y1]]) {
      const dx = m.a * x + m.c * y + m.e;
      const dy = m.b * x + m.d * y + m.f;
      if (dx < minX) minX = dx;
      if (dx > maxX) maxX = dx;
      if (dy < minY) minY = dy;
      if (dy > maxY) maxY = dy;
    }
    return maxX > -16 && minX < cw + 16 && maxY > -16 && minY < ch + 16;
  }

  function ensureWoods() {
    if (woods) return;
    const o = th.wood;
    woods = {
      lane: bakeWood(th.lane, o, 1.3),
      approach: bakeWood(th.approach, { ...o, knot: o.knot }, 4.7),
      deck: bakeWood(th.deck, o, 8.1),
      neighbour: bakeWood(th.neighbour, o, 2.9),
      capping: bakeWood(th.capping, { ...o, ring: o.ring * 0.7, knot: 0 }, 6.2),
    };
  }

  function ensureScale(ctx) {
    const want = bucketScale(ctmScale(ctx));
    if (bs !== want) {
      dropStatics();
      bs = want;
    }
  }

  function bakeBand(i) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    ensureWoods();
    const bh = bandHeight();
    const y0 = i * bh;
    const y1 = Math.min(g.L, y0 + bh);
    const cv = makeCanvas(g.W * bs, (y1 - y0 + BAND_OVERLAP) * bs);
    const c = cv.getContext('2d');
    c.setTransform(bs, 0, 0, bs, 0, -y0 * bs);
    paintStatic(c, y0, y1 + BAND_OVERLAP);
    builds++;
    lastBuildMs = (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
    return { cv, y0, y1 };
  }

  function drawStatic(ctx) {
    const bh = bandHeight();
    const n = Math.ceil(g.L / bh);
    // in perspective the far screen is the baked perspective layer: the flat bands only serve the bowler's screen
    const yMin = pj.on ? g.H + g.G : 0;
    for (let i = 0; i < n; i++) {
      const y0 = i * bh;
      const y1 = Math.min(g.L, y0 + bh);
      if (pj.on && y1 + BAND_OVERLAP <= yMin) continue;
      if (pj.nl) break; // (a leaning bowler's screen is one baked layer, not flat bands)
      if (!bandVisible(ctx, Math.max(y0, yMin), y1 + BAND_OVERLAP)) continue;
      if (!bands[i]) bands[i] = bakeBand(i);
      const b = bands[i];
      ctx.drawImage(b.cv, 0, 0, b.cv.width, b.cv.height, 0, b.y0, g.W, b.y1 - b.y0 + BAND_OVERLAP);
    }
    if (pj.on && bandVisible(ctx, 0, g.H)) {
      if (!persp) persp = bakePersp();
      ctx.drawImage(persp.cv, 0, 0, persp.cv.width, persp.cv.height, 0, 0, g.W, persp.cv.height / persp.scale);
    }
    if (pj.nl && bandVisible(ctx, yMin, g.L)) {
      if (!near) near = bakeNear();
      ctx.drawImage(near.cv, 0, 0, near.cv.width, near.cv.height, 0, yMin, g.W, near.cv.height / near.scale);
    }
  }

  /**
   * The bowler's screen when it leans (nearScale): the flat floor painted as always from the far edge of the
   * bowler's screen down, then every row picked from it at the scale of the lane there, about the middle. The
   * picture only widens, so each row takes a window narrower than the floor and the sides are cut. The source
   * is baked a little larger than the layer (by the lean) so the widening does not blur.
   */
  function bakeNear() {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    ensureWoods();
    const W = g.W;
    const y0 = g.H + g.G;
    const hN = g.L - y0;
    const m = bs;
    const mw = Math.min(m * (1 + pj.lean), 3600 / W, 4000 / hN);
    const src = makeCanvas(W * mw, Math.ceil((hN + BAND_OVERLAP) * mw));
    {
      const c = src.getContext('2d');
      c.setTransform(mw, 0, 0, mw, 0, -y0 * mw);
      paintStatic(c, y0, g.L + BAND_OVERLAP);
    }
    const cv = makeCanvas(W * m, hN * m);
    const c = cv.getContext('2d');
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    const cw = cv.width;
    const ch = cv.height;
    const k = mw / m; // source rows per output row
    for (let r = 0; r < ch; r++) {
      const sn = nearScale(g, tn, y0 + (r + 0.5) / m);
      const half = g.cx / sn;
      const sx = (g.cx - half) * mw;
      const sy = Math.min(r * k, src.height - k);
      c.drawImage(src, Math.max(0, sx), sy, Math.min(src.width, 2 * half * mw), k, 0, r, cw, 1);
    }
    dropCanvas(src);
    builds++;
    lastBuildMs = (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
    return { cv, scale: m };
  }

  // ------------------------------------------------------------ the far screen in perspective (static)

  /**
   * The far screen's floor and wall, baked once per geometry and scale. The flat floor is painted as always
   * (the same painters, identity map), widened sideways with mirrored copies of the neighbouring lanes (the
   * wedges beside the narrowed floor show more of the hall), and then every row of the floor is picked from it
   * at the scale of the lane there. Above the floor: the hall's wall, its masking units (ours in the middle,
   * the neighbours' dimmer to each side), and under the scoreboard a shadow.
   */
  function bakePersp() {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    ensureWoods();
    const W = g.W;
    const H = g.H;
    const m = bs;
    const halfMax = pj.cx / pj.sTop + 4;
    // the widened source is kept under 3600 px across (iPad Safari allows 4096 a side)
    const mw = Math.min(m, 3600 / (2 * halfMax));
    const wx0 = g.cx - halfMax;
    const srcRows = Math.ceil((H + 2 - g.maskY) * mw);
    const far = makeCanvas(W * mw, srcRows);
    {
      const c = far.getContext('2d');
      c.setTransform(mw, 0, 0, mw, 0, -g.maskY * mw);
      const keepId = vm.id;
      vm.id = true; // the flat source is painted at true depth: the projection does the rest
      paintStatic(c, g.maskY, H + 2);
      vm.id = keepId;
    }
    const wideW = Math.ceil(2 * halfMax * mw);
    const wide = makeCanvas(wideW, srcRows);
    {
      const wc = wide.getContext('2d');
      const xmL = g.gx0 - 14 * (W / 820);
      const Lp = pj.pitch;
      const sx = Math.round(xmL * mw);
      const sw = Math.min(far.width - sx, Math.round(Lp * mw) + 1);
      for (let j = -8; j <= 8; j++) {
        const dx = Math.round((xmL + j * Lp - wx0) * mw);
        if (dx > wideW || dx + sw < 0) continue;
        wc.save();
        if (j & 1) {
          wc.translate(dx + Math.round(Lp * mw), 0);
          wc.scale(-1, 1);
          wc.drawImage(far, sx, 0, sw, srcRows, 0, 0, sw, srcRows);
        } else wc.drawImage(far, sx, 0, sw, srcRows, dx, 0, sw, srcRows);
        wc.restore();
      }
    }
    dropCanvas(far);
    const cv = makeCanvas(W * m, H * m);
    const c = cv.getContext('2d');
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    c.setTransform(m, 0, 0, m, 0, 0);
    paintWall(c);
    // the floor, row by row: the lane stands at scale s there, so a window W / s wide is taken from the source
    c.setTransform(1, 0, 0, 1, 0, 0);
    const cw = cv.width;
    const ch = cv.height;
    const rowTop = Math.max(0, Math.floor(pj.yTop * m));
    for (let r = rowTop; r < ch; r++) {
      const Ya = Math.max(r / m, pj.Yh + 1e-6);
      const Yb = Math.min((r + 1) / m, H);
      const ta = Math.max(0, tAtRow(Ya));
      const tb = Math.max(0, tAtRow(Math.max(Yb, Ya + 1e-6)));
      const s = 1 / (1 + (ta + tb) / 2 / pj.D);
      const ya = Math.max(g.maskY, H - ta); // source rows, in lane y
      const yb = H - tb;
      if (yb <= ya) continue;
      const half = pj.cx / s;
      const sx = (g.cx - half - wx0) * mw;
      const sw = 2 * half * mw;
      let sy = (ya - g.maskY) * mw;
      let sh = Math.max(1, (yb - ya) * mw);
      if (sy > srcRows - 1) sy = srcRows - 1;
      if (sy + sh > srcRows) sh = srcRows - sy;
      c.drawImage(wide, clamp(sx, 0, wideW - 2), sy, Math.min(sw, wideW - Math.max(0, sx)), sh, 0, r, cw, 1);
    }
    dropCanvas(wide);
    c.setTransform(m, 0, 0, m, 0, 0);
    // a dark lip where the pit meets the masking unit
    c.fillStyle = lin(c, 0, pj.yTop - 6, 0, pj.yTop + 14, [[0, 'rgba(0,0,0,0)'], [0.35, 'rgba(0,0,0,0.35)'], [1, 'rgba(0,0,0,0)']]);
    c.fillRect(0, pj.yTop - 6, W, 20);
    // the floor dims toward the back: the farther, the darker
    c.fillStyle = lin(c, 0, pj.yTop, 0, H, [[0, th.dark ? 'rgba(0,0,10,0.28)' : 'rgba(10,4,0,0.30)'], [0.55, 'rgba(0,0,0,0)']]);
    c.fillRect(0, pj.yTop, W, H - pj.yTop);
    builds++;
    lastBuildMs = (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
    return { cv, scale: m };
  }

  /** The hall's far wall and the masking units on it, above the floor's far edge. */
  function paintWall(c) {
    const W = g.W;
    const wl = th.wall;
    const yTop = pj.yTop;
    c.fillStyle = '#000';
    c.fillRect(0, 0, W, g.H);
    c.fillStyle = lin(c, 0, 0, 0, yTop, [[0, wl.top], [1, wl.bottom]]);
    c.fillRect(0, 0, W, yTop + 2);
    const unitW = (g.gx1 - g.gx0) * pj.sTop;
    const pitch = pj.pitch * pj.sTop;
    const uy0 = pj.scoreH + Math.min(8, Math.max(0, (yTop - pj.scoreH) * 0.1));
    const uy1 = yTop + 1;
    if (uy1 - uy0 < 24) return;
    for (let i = -4; i <= 4; i++) {
      const cx = g.cx + i * pitch;
      if (cx + unitW / 2 < 0 || cx - unitW / 2 > W) continue;
      wallUnit(c, look, th, cx - unitW / 2, uy0, cx + unitW / 2, uy1, i + 9);
      if (i !== 0) {
        c.fillStyle = `rgba(0,0,0,${Math.min(0.8, 0.38 + 0.12 * (Math.abs(i) - 1))})`;
        c.fillRect(cx - unitW / 2, uy0, unitW, uy1 - uy0);
      }
    }
  }

  // ------------------------------------------------------------ the static lane

  function glowLine(c, x0, y0, x1, y1, color, w, a) {
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.lineCap = 'round';
    for (const [k, al] of [[5, 0.07], [3, 0.13], [1.8, 0.24], [1, 0.9]]) {
      c.strokeStyle = rgba(hex(color), al * a);
      c.lineWidth = w * k;
      c.beginPath();
      c.moveTo(x0, y0);
      c.lineTo(x1, y1);
      c.stroke();
    }
    c.restore();
  }

  function glowDot(c, x, y, r, color, a) {
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.translate(x, y);
    c.scale(r, r);
    const gr = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    const col = hex(color);
    gr.addColorStop(0, rgba(col, a));
    gr.addColorStop(0.3, rgba(col, a * 0.5));
    gr.addColorStop(1, rgba(col, 0));
    c.fillStyle = gr;
    c.fillRect(-1, -1, 2, 2);
    c.restore();
  }

  function paintStatic(c, ya, yb) {
    c.save();
    c.beginPath();
    c.rect(0, ya, g.W, yb - ya);
    c.clip();
    c.fillStyle = th.capping.dark;
    c.fillRect(0, ya, g.W, yb - ya);
    paintMaskBack(c, ya, yb);
    paintApproach(c, ya, yb);
    paintStrips(c, ya, yb);
    paintPit(c, ya, yb);
    paintLane(c, ya, yb);
    paintGutters(c, ya, yb);
    paintKickbacks(c, ya, yb);
    paintMarks(c, ya, yb);
    paintGloss(c, ya, yb);
    paintReturn(c, ya, yb);
    c.restore();
  }

  function paintMaskBack(c, ya) {
    if (ya >= g.maskY) return;
    const m = th.mask;
    c.fillStyle = lin(c, 0, 0, 0, g.maskY, [[0, m.body], [1, rgbShade(m.body, 0.78)]]);
    c.fillRect(0, 0, g.W, g.maskY);
  }
  function rgbShade(h, k) {
    const c = hex(h);
    return rgba([c[0] * k, c[1] * k, c[2] * k], 1);
  }

  function paintApproach(c, ya, yb) {
    const y0 = Math.max(g.foulY, ya);
    const y1 = Math.min(g.L, yb);
    if (y1 <= y0) return;
    const bw = g.lw / N_BOARDS;
    const n = Math.round(g.W / bw);
    paintBoards(c, woods.approach, 0, g.W, n, y0, y1, g.foulY, g.L, 77, th.dark ? { ...th, seam: 'rgba(120,80,255,0.12)' } : th, 0.18);
    // wear: faint scuffs where the shoes slide
    const rs = rng(5);
    c.save();
    c.lineCap = 'round';
    for (let k = 0; k < 46; k++) {
      const x = g.x0 + g.lw * (0.12 + 0.76 * rs());
      const y = g.foulY + 14 + rs() * (g.L - g.foulY - 80);
      const len = 50 + rs() * 190;
      const w = 1.2 + rs() * 3;
      if (y + len < y0 || y > y1) continue;
      c.strokeStyle = th.dark ? 'rgba(120,90,255,0.05)' : `rgba(60,30,8,${0.03 + rs() * 0.04})`;
      c.lineWidth = w;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + (rs() - 0.5) * 10, y + len);
      c.stroke();
    }
    c.restore();
    // the shoes' shine: a broad soft sheen down the approach
    c.fillStyle = lin(c, g.x0 - g.gw, 0, g.x1 + g.gw, 0, [[0, `${th.sheen}0)`], [0.25, `${th.sheen}${th.dark ? 0.06 : 0.12})`], [0.5, `${th.sheen}0.02)`], [0.8, `${th.sheen}${th.dark ? 0.04 : 0.09})`], [1, `${th.sheen}0)`]]);
    c.fillRect(g.gx0, y0, g.gx1 - g.gx0, y1 - y0);
    // pools of light from the lamps overhead, and the approach's two rows of dots
    for (const k of [0.16, 0.5, 0.84]) {
      const yy = g.foulY + k * (g.L - g.foulY);
      if (yy < y0 - 60 || yy > y1 + 60) continue;
      c.save();
      c.translate(g.cx, yy);
      c.scale(g.lw * 0.9, 90);
      const gr = c.createRadialGradient(0, 0, 0, 0, 0, 1);
      gr.addColorStop(0, `${th.sheen}${th.dark ? 0.1 : 0.16})`);
      gr.addColorStop(1, `${th.sheen}0)`);
      c.fillStyle = gr;
      c.fillRect(-1, -1, 2, 2);
      c.restore();
    }
    for (const k of [0.27, 0.43]) {
      const yy = g.foulY + k * (g.L - g.foulY);
      if (yy < y0 - 10 || yy > y1 + 10) continue;
      for (let i = 0; i < 5; i++) {
        const xx = g.x0 + g.lw * (0.1 + 0.2 * i);
        if (th.dark) glowDot(c, xx, yy, 7, '#38f0ff', 0.6);
        else {
          c.fillStyle = th.inlay;
          c.globalAlpha = 0.85;
          c.beginPath();
          c.arc(xx, yy, 4.2, 0, TAU);
          c.fill();
          c.globalAlpha = 1;
        }
      }
    }
    // the foul line's lip: a step down from the lane to the approach, seen as a thin highlight
    if (!th.dark && y0 <= g.foulY + 10) {
      c.fillStyle = 'rgba(255,240,210,0.35)';
      c.fillRect(0, g.foulY + 2, g.W, 1.2);
    }
  }

  function strip(c, x, w, y0, y1, trim) {
    if (w <= 0 || y1 <= y0) return;
    paintBoards(c, woods.capping, x, w, Math.max(1, Math.round(w / 13)), y0, y1, g.maskY, g.foulY, 33 + Math.round(x), th, 0.2);
    c.fillStyle = lin(c, x, 0, x + w, 0, [[0, 'rgba(255,255,255,0.10)'], [0.2, 'rgba(255,255,255,0)'], [0.8, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.22)']]);
    c.fillRect(x, y0, w, y1 - y0);
    if (trim) {
      c.fillStyle = th.cappingTrim;
      const tw = Math.max(2, g.W * 0.0035);
      c.fillRect(trim === 'l' ? x : x + w - tw, y0, tw, y1 - y0);
      c.fillStyle = 'rgba(0,0,0,0.3)';
      c.fillRect(trim === 'l' ? x + tw : x + w - tw * 2, y0, tw * 0.6, y1 - y0);
      if (th.dark) glowLine(c, trim === 'l' ? x + tw / 2 : x + w - tw / 2, y0, trim === 'l' ? x + tw / 2 : x + w - tw / 2, y1, th.cappingTrim, tw * 0.5, 0.8);
    }
  }

  function paintStrips(c, ya, yb) {
    const y0 = Math.max(g.maskY, ya);
    const y1 = Math.min(g.foulY, yb);
    if (y1 <= y0) return;
    const u = g.W / 820;
    const capW = 28 * u;
    // left: capping against our gutter, then a neighbour's gutter and lane
    const nbR = g.gx0 - capW;
    const nbG = Math.min(g.gw, nbR);
    strip(c, nbR, capW, y0, y1, 'r');
    paintGutterShape(c, nbR - nbG, nbR, y0, y1, 1, true);
    if (nbR - nbG > 0) {
      paintBoards(c, woods.neighbour, 0, nbR - nbG, Math.max(1, Math.round((nbR - nbG) / (g.lw / N_BOARDS))), y0, y1, g.maskY, g.foulY, 91, th, 0.18);
      c.fillStyle = 'rgba(0,0,0,0.12)';
      c.fillRect(0, y0, nbR - nbG, y1 - y0);
    }
    // right: capping, the cover of the ball return's track, a neighbour's gutter
    const sw = g.W - g.gx1;
    const cw = sw * 0.27;
    const coverL = g.ret.trackX - cw;
    const coverR = g.ret.trackX + cw;
    strip(c, g.gx1, coverL - g.gx1, y0, y1, 'l');
    strip(c, coverR, Math.max(0, Math.min(g.W - coverR, 10 * u)), y0, y1, null);
    if (g.W - coverR - 10 * u > 0) paintGutterShape(c, coverR + 10 * u, g.W, y0, y1, -1, true);
    paintTrackCover(c, coverL, coverR, y0, y1);
    // shade the side walls of the pit, where the masking unit overhangs
    const ys = Math.max(y0, g.maskY);
    c.fillStyle = lin(c, 0, g.maskY, 0, g.deckY0 + 10, [[0, 'rgba(0,0,0,0.55)'], [1, 'rgba(0,0,0,0.0)']]);
    c.fillRect(0, ys, g.gx0, Math.min(y1, g.deckY0 + 10) - ys);
    c.fillRect(g.gx1, ys, g.W - g.gx1, Math.min(y1, g.deckY0 + 10) - ys);
  }

  function paintTrackCover(c, x0, x1, ya, yb) {
    const y0 = Math.max(ya, g.deckY0 + 4);
    const y1 = Math.min(yb, g.ret.y0 + 1);
    // the cover is painted all the way down to the hood, which is painted over its end
    if (y1 <= y0) return;
    const R = th.ret;
    c.fillStyle = lin(c, x0, 0, x1, 0, [[0, R.railDark], [0.08, R.rail], [0.22, mixHex(R.shell, R.shellLight, 0.5)], [0.5, mixHex(R.shell, R.shellDark, 0.35)], [1, R.shellDark]]);
    c.fillRect(x0, y0, x1 - x0, y1 - y0);
    // ribs across the cover
    c.fillStyle = 'rgba(0,0,0,0.20)';
    for (let y = Math.ceil(y0 / 14) * 14; y < y1; y += 14) c.fillRect(x0 + 3, y, x1 - x0 - 6, 1.6);
    c.fillStyle = 'rgba(255,255,255,0.14)';
    for (let y = Math.ceil(y0 / 14) * 14; y < y1; y += 14) c.fillRect(x0 + 3, y + 1.6, x1 - x0 - 6, 0.9);
    c.fillStyle = 'rgba(0,0,0,0.35)';
    c.fillRect(x1 - 1.5, y0, 1.5, y1 - y0);
    c.fillStyle = 'rgba(255,255,255,0.35)';
    c.fillRect(x0, y0, 1.4, y1 - y0);
    if (th.dark) {
      glowLine(c, x0 + 1, y0, x0 + 1, y1, R.rail, 1.2, 0.9);
      glowLine(c, x1 - 1, y0, x1 - 1, y1, '#ff3fd0', 1.2, 0.9);
    }
  }

  function paintPit(c, ya, yb) {
    const y0 = Math.max(g.maskY, ya);
    const y1 = Math.min(g.deckY0, yb);
    if (y1 <= y0) return;
    const P = th.pit;
    c.fillStyle = lin(c, 0, g.maskY, 0, g.deckY0, [[0, P.deep], [0.35, P.floor], [0.8, P.belt], [1, P.deep]]);
    c.fillRect(g.gx0, g.maskY, g.gx1 - g.gx0, g.deckY0 - g.maskY);
    // the belt that carries the pins away: faint ribs
    c.fillStyle = 'rgba(0,0,0,0.25)';
    for (let y = g.maskY + 14; y < g.deckY0; y += 6) c.fillRect(g.gx0, y, g.gx1 - g.gx0, 1.2);
    // the cushion at the back: padded rolls with stitching
    const ch = (g.deckY0 - g.maskY) * 0.42;
    const pw = (g.gx1 - g.gx0) / 12;
    for (let i = 0; i < 12; i++) {
      const px = g.gx0 + i * pw;
      c.fillStyle = lin(c, 0, g.maskY, 0, g.maskY + ch, [[0, rgbShade(P.cushion, 0.5)], [0.25, P.cushionHi], [0.6, P.cushion], [1, rgbShade(P.cushion, 0.45)]]);
      roundRectPath(c, px + 0.8, g.maskY, pw - 1.6, ch, 4);
      c.fill();
      c.strokeStyle = P.stitch;
      c.lineWidth = 0.9;
      c.setLineDash([3, 3]);
      c.beginPath();
      c.moveTo(px + pw * 0.5, g.maskY + 2);
      c.lineTo(px + pw * 0.5, g.maskY + ch - 2);
      c.stroke();
      c.setLineDash([]);
    }
    if (th.dark) glowLine(c, g.gx0, g.maskY + ch, g.gx1, g.maskY + ch, '#9a5cff', 1.2, 0.7);
    // the lip of the deck throws a shadow into the pit
    c.fillStyle = lin(c, 0, g.deckY0 - 24, 0, g.deckY0, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.7)']]);
    c.fillRect(g.gx0, g.deckY0 - 24, g.gx1 - g.gx0, 24);
    // and the masking unit's lip
    c.fillStyle = lin(c, 0, g.maskY, 0, g.maskY + 26, [[0, 'rgba(0,0,0,0.65)'], [1, 'rgba(0,0,0,0)']]);
    c.fillRect(g.gx0, g.maskY, g.gx1 - g.gx0, 26);
  }

  function paintLane(c, ya, yb) {
    const y0 = Math.max(g.deckY0, ya);
    const y1 = Math.min(g.foulY, yb);
    if (y1 <= y0) return;
    const deckEnd = vy(g.headY + g.sp * 0.75);
    // the pin deck, then the lane: the same boards, a shade apart, with a joint between
    paintBoards(c, woods.deck, g.x0, g.lw, N_BOARDS, y0, Math.min(y1, deckEnd), g.deckY0, deckEnd, 12, th, 0.16);
    // (the lane's butt joints are seeded from where the deck ends *as played*, so the bowler's screen is the same at any deck depth)
    if (y1 > deckEnd) paintBoards(c, woods.lane, g.x0, g.lw, N_BOARDS, Math.max(y0, deckEnd), y1, deckEnd, g.foulY, 12, th, 0.16, g.headY + g.sp * 0.75);
    if (deckEnd > y0 && deckEnd < y1) {
      c.fillStyle = th.dark ? 'rgba(120,80,255,0.25)' : 'rgba(70,36,8,0.16)';
      c.fillRect(g.x0, deckEnd, g.lw, 1.2);
    }
    // the edge of the deck over the pit: a rounded nose
    if (y0 <= g.deckY0 + 4) {
      c.fillStyle = lin(c, 0, g.deckY0, 0, g.deckY0 + 7, [[0, 'rgba(0,0,0,0.5)'], [0.3, 'rgba(255,240,210,0.0)'], [1, 'rgba(0,0,0,0)']]);
      c.fillRect(g.x0, g.deckY0, g.lw, 7);
    }
    // the far end of the lane is dry and a shade darker
    const dryEnd = vy(g.headY + g.sp);
    c.fillStyle = lin(c, 0, g.deckY0, 0, dryEnd, [[0, 'rgba(40,16,0,0.14)'], [1, 'rgba(40,16,0,0)']]);
    c.fillRect(g.x0, g.deckY0, g.lw, dryEnd - g.deckY0);
    // the lane's edges, a little darker where the board meets the gutter lip
    c.fillStyle = lin(c, g.x0, 0, g.x0 + g.lw * 0.05, 0, [[0, 'rgba(20,6,0,0.34)'], [1, 'rgba(20,6,0,0)']]);
    c.fillRect(g.x0, y0, g.lw * 0.05, y1 - y0);
    c.fillStyle = lin(c, g.x1 - g.lw * 0.05, 0, g.x1, 0, [[0, 'rgba(20,6,0,0)'], [1, 'rgba(20,6,0,0.34)']]);
    c.fillRect(g.x1 - g.lw * 0.05, y0, g.lw * 0.05, y1 - y0);
    if (th.dark) {
      c.fillStyle = lin(c, 0, y0, 0, y1, [[0, 'rgba(40,10,90,0.0)'], [1, 'rgba(10,0,40,0.0)']]);
      c.fillRect(g.x0, y0, g.lw, y1 - y0);
    }
  }

  /** One gutter between xa and xb (dir 1: lane to the right): a concave trough sunk below the lane. */
  function paintGutterShape(c, xa, xb, y0, y1, dir, neighbour) {
    if (xb <= xa || y1 <= y0) return;
    const w = xb - xa;
    const L = th;
    const laneSide = dir === 1 ? xb : xa;
    const outSide = dir === 1 ? xa : xb;
    const sgn = dir === 1 ? -1 : 1; // from the lane edge toward the outer wall
    // the floor: darker than the lane, nearly flat, a little lighter toward the outer wall
    const floor = mixHex(L.gutterFloor, L.gutterDeep, L.dark ? 0.25 : 0.18);
    const flo2 = mixHex(L.gutterFloor, '#ffffff', L.dark ? 0.04 : 0.1);
    c.fillStyle = lin(c, laneSide, 0, outSide, 0, [[0, floor], [0.5, floor], [1, flo2]]);
    c.fillRect(xa, y0, w, y1 - y0);
    // the lane's edge stands above it and shades the trough beside it: a hard contact line, then a soft fall-off
    const sh = Math.min(w * 0.55, 20);
    c.fillStyle = lin(c, laneSide, 0, laneSide + sgn * sh, 0, [[0, 'rgba(0,0,0,0.8)'], [0.25, 'rgba(0,0,0,0.45)'], [1, 'rgba(0,0,0,0)']]);
    c.fillRect(Math.min(laneSide, laneSide + sgn * sh), y0, sh, y1 - y0);
    // the outer wall rises to the capping: a shade just inside it, then a thin lit lip on the capping side
    const ow = Math.min(w * 0.18, 8);
    c.fillStyle = lin(c, outSide, 0, outSide - sgn * ow, 0, [[0, 'rgba(0,0,0,0.5)'], [1, 'rgba(0,0,0,0)']]);
    c.fillRect(Math.min(outSide, outSide - sgn * ow), y0, ow, y1 - y0);
    c.fillStyle = L.dark ? 'rgba(154,92,255,0.65)' : L.gutterLip;
    c.globalAlpha = L.dark ? 1 : 0.8;
    c.fillRect(dir === 1 ? xa : xb - 2.4, y0, 2.4, y1 - y0);
    c.globalAlpha = 1;
    // the lane's own lip: a faint highlight on the lane side of the contact line
    if (!L.dark) {
      c.fillStyle = 'rgba(255,240,210,0.22)';
      c.fillRect(dir === 1 ? xb : xa - 1.2, y0, 1.2, y1 - y0);
    }
    if (L.dark && !neighbour) {
      glowLine(c, dir === 1 ? xb + 0.8 : xa - 0.8, y0, dir === 1 ? xb + 0.8 : xa - 0.8, y1, dir === 1 ? '#38f0ff' : '#ff3fd0', 1.3, 0.95);
    }
  }

  function mixHex(a, b, t) {
    const m = mixc(hex(a), hex(b), t);
    return rgba(m, 1);
  }

  function paintGutters(c, ya, yb) {
    const y0 = Math.max(g.deckY0, ya);
    const y1 = Math.min(g.foulY, yb);
    if (y1 <= y0) return;
    paintGutterShape(c, g.gx0, g.x0, y0, y1, 1, false);
    paintGutterShape(c, g.x1, g.gx1, y0, y1, -1, false);
    // the gutters plunge into the pit at the far end, and begin at the foul line
    const dk = th.gutterDeep;
    c.fillStyle = lin(c, 0, g.deckY0, 0, g.deckY0 + 46, [[0, dk], [1, 'rgba(0,0,0,0)']]);
    c.globalAlpha = 0.85;
    c.fillRect(g.gx0, g.deckY0, g.gw, 46);
    c.fillRect(g.x1, g.deckY0, g.gw, 46);
    c.globalAlpha = 1;
    if (y1 >= g.foulY - 3) {
      c.fillStyle = lin(c, 0, g.foulY - 18, 0, g.foulY, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.5)']]);
      c.fillRect(g.gx0, g.foulY - 18, g.gw, 18);
      c.fillRect(g.x1, g.foulY - 18, g.gw, 18);
    }
    // running lights, dim; the bright chase is drawn live
    if (th.dark) {
      for (let y = g.foulY - 20; y > g.deckY0 + 10; y -= 40) {
        const yv = vy(y);
        if (yv < y0 - 6 || yv > y1 + 6) continue;
        glowDot(c, (g.gx0 + g.x0) / 2, yv, 5, '#38f0ff', 0.28);
        glowDot(c, (g.x1 + g.gx1) / 2, yv, 5, '#ff3fd0', 0.28);
      }
    }
  }

  function paintKickbacks(c, ya, yb) {
    const K = th.kick;
    const kw = 0.05 * g.W;
    const hk = 0.34 * g.ph;
    const rise = hk * tilt;
    const yFront = vy(g.sweepY + 0.5 * g.sp);
    const yTop0 = g.maskY - rise;
    if (yFront < ya - rise || yTop0 > yb) return;
    for (const dir of [-1, 1]) {
      const xa = dir === -1 ? g.gx0 - kw : g.gx1;
      // the inner side of the wall can't be seen from here, so cast its shadow on the gutter and deck instead
      const sx = dir === -1 ? g.gx0 : g.gx1 - 26;
      if (dir === -1) c.fillStyle = lin(c, g.gx0, 0, g.gx0 + 30, 0, [[0, 'rgba(0,0,0,0.5)'], [1, 'rgba(0,0,0,0)']]);
      else c.fillStyle = lin(c, g.gx1 - 12, 0, g.gx1, 0, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.35)']]);
      c.fillRect(dir === -1 ? g.gx0 : g.gx1 - 12, g.maskY, dir === -1 ? 30 : 12, yFront - g.maskY);
      void sx;
      // top face
      c.fillStyle = lin(c, xa, 0, xa + kw, 0, dir === -1 ? [[0, K.edge], [0.18, K.top], [0.8, K.top], [1, K.edge]] : [[0, K.edge], [0.2, K.top], [0.85, K.top], [1, K.edge]]);
      c.fillRect(xa, yTop0, kw, yFront - rise - yTop0);
      // a stripe down the middle of its top
      c.fillStyle = K.stripe;
      c.fillRect(xa + kw * 0.38, yTop0, kw * 0.24, yFront - rise - yTop0);
      if (th.dark) {
        glowLine(c, xa + kw * 0.5, yTop0, xa + kw * 0.5, yFront - rise, K.stripe, 1.2, 0.9);
        glowLine(c, dir === -1 ? g.gx0 - 0.8 : g.gx1 + 0.8, yTop0, dir === -1 ? g.gx0 - 0.8 : g.gx1 + 0.8, yFront - rise, '#9a5cff', 1.4, 0.9);
      }
      // the front face, toward the bowler
      c.fillStyle = lin(c, 0, yFront - rise, 0, yFront, [[0, K.face], [1, rgbShade(K.face, 0.6)]]);
      c.fillRect(xa, yFront - rise, kw, rise);
      c.fillStyle = 'rgba(255,255,255,0.35)';
      c.fillRect(xa, yFront - rise, kw, 1.2);
      c.fillStyle = 'rgba(0,0,0,0.4)';
      c.fillRect(xa, yFront - 1.2, kw, 1.2);
      // a shadow of the wall on the lane beyond its front
      c.fillStyle = lin(c, 0, yFront, 0, yFront + 18, [[0, 'rgba(0,0,0,0.38)'], [1, 'rgba(0,0,0,0)']]);
      c.fillRect(xa, yFront, kw, 18);
    }
  }

  function inlay(c, fn) {
    c.fillStyle = th.inlay;
    fn();
  }

  function paintMarks(c, ya, yb) {
    const bw = g.lw / N_BOARDS;
    const boardX = (i) => g.x0 + (i - 0.5) * bw;
    const dv = 0.075 * (g.foulY - g.headY);
    // arrows: a V pointing at the pins, the middle one furthest
    const alen = bw * 5.2;
    const aw = bw * 2.2;
    for (const idx of [5, 10, 15, 20, 25, 30, 35]) {
      const ay = g.arrowsY + dv * (Math.abs(idx - 20) / 15 - 0.5);
      if (ay + alen < ya || ay - alen > yb) continue;
      const ax = boardX(idx);
      c.save();
      c.beginPath();
      c.moveTo(ax, ay - alen / 2);
      c.lineTo(ax + aw / 2, ay + alen / 2);
      c.lineTo(ax, ay + alen * 0.22);
      c.lineTo(ax - aw / 2, ay + alen / 2);
      c.closePath();
      if (th.dark) {
        c.fillStyle = 'rgba(255,63,208,0.25)';
        c.fill();
        c.strokeStyle = '#ff3fd0';
        c.lineWidth = 1.6;
        c.lineJoin = 'round';
        c.globalCompositeOperation = 'lighter';
        c.stroke();
        c.lineWidth = 5;
        c.strokeStyle = 'rgba(255,63,208,0.18)';
        c.stroke();
      } else {
        c.fillStyle = th.inlay;
        c.globalAlpha = 0.9;
        c.fill();
        c.globalAlpha = 1;
        c.strokeStyle = 'rgba(255,240,210,0.25)';
        c.lineWidth = 0.8;
        c.stroke();
      }
      c.restore();
    }
    // dots, on the same boards, nearer the line
    for (const idx of [5, 10, 15, 20, 25, 30, 35]) {
      const dy = g.dotsY;
      if (dy + 12 < ya || dy - 12 > yb) continue;
      const dx = boardX(idx);
      if (th.dark) {
        glowDot(c, dx, dy, bw * 1.5, '#38f0ff', 0.55);
        c.fillStyle = '#c8fbff';
        c.beginPath();
        c.arc(dx, dy, bw * 0.45, 0, TAU);
        c.fill();
      } else {
        c.fillStyle = th.inlay;
        c.beginPath();
        c.arc(dx, dy, bw * 0.62, 0, TAU);
        c.fill();
        c.fillStyle = 'rgba(255,240,210,0.22)';
        c.beginPath();
        c.arc(dx - bw * 0.16, dy - bw * 0.2, bw * 0.2, 0, TAU);
        c.fill();
      }
    }
    // the pin spots
    for (const p of g.pins) {
      const py = vy(p.y);
      const pk = vk(p.y);
      if (py < ya - 20 || py > yb + 20) continue;
      c.strokeStyle = th.dark ? 'rgba(56,240,255,0.5)' : 'rgba(40,20,6,0.32)';
      c.lineWidth = 1.2;
      c.beginPath();
      c.ellipse(p.x, py, g.pbr * 1.15, g.pbr * 1.15 * pk, 0, 0, TAU);
      c.stroke();
      c.fillStyle = th.dark ? 'rgba(56,240,255,0.35)' : 'rgba(40,20,6,0.26)';
      c.beginPath();
      c.ellipse(p.x, py, g.pbr * 0.28, g.pbr * 0.28 * pk, 0, 0, TAU);
      c.fill();
    }
    // the foul line: across the lane and both gutters
    if (g.foulY > ya - 10 && g.foulY < yb + 10) {
      const fw = Math.max(5, g.W * 0.0075);
      if (th.dark) {
        glowLine(c, g.gx0, g.foulY, g.gx1, g.foulY, '#38f0ff', fw * 0.55, 1);
      } else {
        c.fillStyle = th.foul;
        c.fillRect(g.gx0, g.foulY - fw / 2, g.gx1 - g.gx0, fw);
        c.fillStyle = 'rgba(255,240,210,0.25)';
        c.fillRect(g.gx0, g.foulY + fw / 2, g.gx1 - g.gx0, 1);
      }
      // the little housings of the foul lamps, outside the gutters
      for (const lx of [g.gx0 - 24, g.gx1 + 24]) {
        const R = th.lamp;
        c.fillStyle = 'rgba(0,0,0,0.35)';
        c.beginPath();
        c.arc(lx + 1.5, g.foulY + 2.5, 11, 0, TAU);
        c.fill();
        c.fillStyle = lin(c, lx - 10, g.foulY - 10, lx + 10, g.foulY + 10, [[0, '#f2f4f5'], [0.5, R.rim], [1, '#4a4f52']]);
        c.beginPath();
        c.arc(lx, g.foulY, 10, 0, TAU);
        c.fill();
        c.fillStyle = R.off;
        c.beginPath();
        c.arc(lx, g.foulY, 7, 0, TAU);
        c.fill();
        c.fillStyle = 'rgba(255,255,255,0.35)';
        c.beginPath();
        c.arc(lx - 2.4, g.foulY - 2.6, 2.2, 0, TAU);
        c.fill();
      }
    }
  }

  function paintGloss(c, ya, yb) {
    const y0 = Math.max(g.deckY0, ya);
    const y1 = Math.min(g.foulY, yb);
    if (y1 <= y0) return;
    const s = th.sheen;
    const dk = th.dark ? 0.6 : 1;
    // the lacquer: the ceiling's lamps run down the lane as long soft reflections
    c.fillStyle = lin(c, g.x0, 0, g.x1, 0, [[0, `${s}0)`], [0.14, `${s}${0.1 * dk})`], [0.3, `${s}${0.22 * dk})`], [0.44, `${s}${0.04 * dk})`], [0.7, `${s}${0.03 * dk})`], [0.82, `${s}${0.12 * dk})`], [1, `${s}0)`]]);
    c.fillRect(g.x0, y0, g.lw, y1 - y0);
    // pools of light from the lamp rows overhead
    for (let y0l = g.foulY - 120; y0l > g.deckY0 - 40; y0l -= 280) {
      const yy = vy(y0l);
      if (yy < y0 - 60 || yy > y1 + 60) continue;
      c.save();
      c.translate(g.cx - g.lw * 0.1, yy);
      c.scale(g.lw * 0.62, 38 * vk(y0l));
      const gr = c.createRadialGradient(0, 0, 0, 0, 0, 1);
      gr.addColorStop(0, `${s}${0.3 * dk})`);
      gr.addColorStop(0.45, `${s}${0.11 * dk})`);
      gr.addColorStop(1, `${s}0)`);
      c.fillStyle = gr;
      c.fillRect(-1, -1, 2, 2);
      c.restore();
    }
    if (th.dark) {
      // black light: a violet wash in the lacquer, cyan and magenta at the edges
      c.fillStyle = lin(c, g.x0, 0, g.x1, 0, [[0, 'rgba(56,240,255,0.18)'], [0.06, 'rgba(56,240,255,0.0)'], [0.94, 'rgba(255,63,208,0.0)'], [1, 'rgba(255,63,208,0.2)']]);
      c.fillRect(g.x0, y0, g.lw, y1 - y0);
      glowLine(c, g.x0 + 0.5, y0, g.x0 + 0.5, y1, '#38f0ff', 1.5, 0.95);
      glowLine(c, g.x1 - 0.5, y0, g.x1 - 0.5, y1, '#ff3fd0', 1.5, 0.95);
    }
  }

  // ------------------------------------------------------------ the ball return (static part)

  function paintReturn(c, ya, yb) {
    const R = th.ret;
    const r = g.r;
    const y0 = g.ret.y0 - 2.2 * r;
    const y1 = g.rackSlots[0].y + 1.6 * r;
    if (y1 < ya || y0 > yb) return;
    const cx = g.rackSlots[0].x;
    const hw = 1.32 * r; // half width of the rack housing
    const tx = g.ret.trackX;
    const cw = (g.W - g.gx1) * 0.27;
    // the cowl: the track's cover widens into the hood over the rack
    const topY = g.ret.y0 - 2.1 * r;
    const botY = g.ret.y0 + 0.2 * r;
    c.save();
    // a shadow on the approach
    for (let k = 5; k >= 1; k--) {
      c.fillStyle = `rgba(0,0,0,${0.07})`;
      roundRectPath(c, cx - hw - 3 * k, botY - 4 + 1.5 * k, hw * 2 + 3 * k, y1 - botY + 4, 12);
      c.fill();
    }
    // the housing of the rack
    const hx0 = cx - hw;
    const hx1 = cx + hw;
    c.fillStyle = lin(c, hx0, 0, hx1, 0, [[0, R.shellDark], [0.06, R.shell], [0.2, R.shellLight], [0.5, R.shell], [1, R.shellDark]]);
    roundRectPath(c, hx0, botY - 4, hx1 - hx0, y1 - botY + 4, 9);
    c.fill();
    // the hood
    c.beginPath();
    c.moveTo(tx - cw, topY);
    c.lineTo(tx + cw, topY);
    c.bezierCurveTo(tx + cw, topY + 0.8 * r, hx1 + 0.1 * r, botY - 1.0 * r, hx1, botY);
    c.lineTo(hx0, botY);
    c.bezierCurveTo(hx0 - 0.1 * r, botY - 1.0 * r, tx - cw, topY + 0.8 * r, tx - cw, topY);
    c.closePath();
    c.fillStyle = lin(c, hx0 - 0.2 * r, 0, hx1 + 0.2 * r, 0, [[0, R.shellDark], [0.12, R.shell], [0.32, R.shellLight], [0.62, R.shell], [1, R.shellDark]]);
    c.fill();
    c.strokeStyle = 'rgba(0,0,0,0.4)';
    c.lineWidth = 1;
    c.stroke();
    // a highlight along the hood
    c.beginPath();
    c.moveTo(tx - cw * 0.5, topY + 3);
    c.bezierCurveTo(tx - cw * 0.5, topY + 0.9 * r, hx0 + 0.3 * r, botY - 1.0 * r, hx0 + 0.45 * r, botY - 4);
    c.strokeStyle = 'rgba(255,255,255,0.4)';
    c.lineWidth = 2.4;
    c.lineCap = 'round';
    c.stroke();
    // the mouth, where the ball comes out
    const mw = 1.12 * r;
    c.fillStyle = R.well;
    c.beginPath();
    c.moveTo(cx - mw, botY);
    c.bezierCurveTo(cx - mw, botY - 1.5 * r, cx + mw, botY - 1.5 * r, cx + mw, botY);
    c.closePath();
    c.fill();
    c.fillStyle = lin(c, 0, botY - 1.3 * r, 0, botY, [[0, 'rgba(0,0,0,0.0)'], [1, 'rgba(0,0,0,0.55)']]);
    c.fill();
    // chrome lip of the mouth
    c.strokeStyle = R.rail;
    c.lineWidth = 2.2;
    c.beginPath();
    c.moveTo(cx - mw, botY);
    c.bezierCurveTo(cx - mw, botY - 1.5 * r, cx + mw, botY - 1.5 * r, cx + mw, botY);
    c.stroke();
    // the rack: a trough with a cup for each ball
    const rx0 = cx - 1.14 * r;
    const rx1 = cx + 1.14 * r;
    c.fillStyle = lin(c, rx0, 0, rx1, 0, [[0, R.well], [0.12, mixHex(R.well, '#ffffff', 0.18)], [0.5, R.well], [1, mixHex(R.well, '#000000', 0.5)]]);
    roundRectPath(c, rx0, botY, rx1 - rx0, y1 - botY - 6, 7);
    c.fill();
    for (const slot of g.rackSlots) {
      c.fillStyle = lin(c, slot.x - r, slot.y - r, slot.x + r, slot.y + r, [[0, 'rgba(0,0,0,0.5)'], [0.55, 'rgba(0,0,0,0.12)'], [1, 'rgba(255,255,255,0.14)']]);
      c.beginPath();
      c.arc(slot.x, slot.y, r * 1.05, 0, TAU);
      c.fill();
    }
    // rails along both sides
    for (const [x, hi] of [[rx0 - 3.2, true], [rx1 + 0.2, false]]) {
      c.fillStyle = lin(c, x, 0, x + 3.2, 0, hi ? [[0, R.railDark], [0.4, '#ffffff'], [1, R.rail]] : [[0, R.rail], [0.6, R.railDark], [1, '#000000']]);
      c.fillRect(x, botY, 3.2, y1 - botY - 6);
    }
    // the stop at the bowler's end
    c.fillStyle = lin(c, 0, y1 - 14, 0, y1 - 2, [[0, R.rail], [1, R.railDark]]);
    roundRectPath(c, rx0 - 3, y1 - 14, rx1 - rx0 + 6, 9, 3);
    c.fill();
    if (th.dark) {
      glowLine(c, rx0 - 2, botY, rx0 - 2, y1 - 6, '#38f0ff', 1.3, 0.95);
      glowLine(c, rx1 + 1.6, botY, rx1 + 1.6, y1 - 6, '#ff3fd0', 1.3, 0.95);
      glowLine(c, cx - mw, botY, cx + mw, botY, '#38f0ff', 1.3, 0.8);
    }
    c.restore();
  }

  // ------------------------------------------------------------ the masking unit's frame

  function bakeMaskFrame(mh) {
    const pad = 44;
    const w = g.W;
    const h = mh + pad;
    const cv = makeCanvas(w * bs, h * bs);
    const c = cv.getContext('2d');
    c.setTransform(bs, 0, 0, bs, 0, 0);
    const M = th.mask;
    const u = g.W / 820;
    // a thin bezel round the opening, so none of the scorer's rect is covered; the fascia sits below it,
    // over the front of the pit
    const ix = 6 * u;
    const iy = 5 * u;
    const lip = 15 * u;
    const iw = w - 2 * ix;
    const ih = mh - iy - 5 * u;
    const rad = (look === 1 ? 16 : 8) * u;
    // the ring: everything but the opening
    c.beginPath();
    c.rect(0, 0, w, mh);
    roundRectPathOpen(c, ix, iy, iw, ih, rad);
    c.fillStyle = look === 0
      ? lin(c, 0, 0, 0, mh, [[0, '#f6eed6'], [0.7, '#e3d8ba'], [1, '#c9bd9b']])
      : look === 1
        ? lin(c, 0, 0, 0, mh, [[0, '#6b4224'], [0.5, '#4a2a14'], [1, '#2f1a0a']])
        : lin(c, 0, 0, 0, mh, [[0, '#0a0716'], [1, '#04020a']]);
    c.fill('evenodd');
    // grain on the wooden bezel
    if (look === 1) {
      c.save();
      c.beginPath();
      c.rect(0, 0, w, mh);
      roundRectPathOpen(c, ix, iy, iw, ih, rad);
      c.clip('evenodd');
      const pat = c.createPattern(woods.capping, 'repeat');
      c.globalAlpha = 0.5;
      c.scale(0.5, 0.5);
      c.fillStyle = pat;
      c.fillRect(0, 0, w * 2, mh * 2);
      c.restore();
    }
    // the lip under the opening
    const ly = mh;
    if (look === 0) {
      c.fillStyle = lin(c, 0, ly, 0, mh, [[0, M.accent], [0.5, M.accentDark], [1, '#0b4a49']]);
      c.fillRect(0, ly, w, lip);
      c.fillStyle = lin(c, 0, ly, 0, ly + 3 * u, [[0, '#ffffff'], [1, M.trimDark]]);
      c.fillRect(0, ly, w, 3 * u);
      c.fillStyle = M.trim;
      c.fillRect(0, mh + lip - 2.4 * u, w, 2.4 * u);
      // little lamps along the lip, as on a counter
      for (let i = 0; i < 9; i++) {
        const lx = (i + 0.5) * (w / 9);
        c.fillStyle = M.lamp;
        c.globalAlpha = 0.9;
        c.beginPath();
        c.arc(lx, ly + lip * 0.55, 2.4 * u, 0, TAU);
        c.fill();
        c.globalAlpha = 1;
      }
      // a four-pointed starburst at each end of the lip
      for (const sx of [ix * 0.5, w - ix * 0.5]) starburst(c, sx, ly + lip * 0.5, lip * 0.42, M.lamp);
    } else if (look === 1) {
      const sh = lip / 3;
      c.fillStyle = M.accent;
      c.fillRect(0, ly, w, sh);
      c.fillStyle = M.trim;
      c.fillRect(0, ly + sh, w, sh);
      c.fillStyle = '#5a2f12';
      c.fillRect(0, ly + 2 * sh, w, sh);
      c.fillStyle = 'rgba(255,255,255,0.28)';
      c.fillRect(0, ly, w, 1.2 * u);
      // screws
      for (const sx of [ix * 0.5, w - ix * 0.5]) {
        for (const sy of [iy * 0.55 + 2, ly + lip * 0.5]) {
          c.fillStyle = '#c9a24a';
          c.beginPath();
          c.arc(sx, sy, 2.6 * u, 0, TAU);
          c.fill();
          c.fillStyle = '#4a2c10';
          c.fillRect(sx - 2 * u, sy - 0.4 * u, 4 * u, 0.9 * u);
        }
      }
      // side stripes
      for (const [k, col] of [[0, M.accent], [1, M.trim], [2, '#5a2f12']]) {
        c.fillStyle = col;
        c.fillRect(ix * 0.25 + k * 2.6 * u, iy, 2.4 * u, ih);
        c.fillRect(w - ix * 0.25 - (k + 1) * 2.6 * u + 0.2, iy, 2.4 * u, ih);
      }
    } else {
      c.fillStyle = '#04020a';
      c.fillRect(0, ly, w, lip);
      for (let i = 0; i < 24; i++) glowDot(c, (i + 0.5) * (w / 24), ly + lip * 0.6, 3.4 * u, i % 2 ? '#38f0ff' : '#ff3fd0', 0.8);
    }
    // the bezel round the opening
    c.lineJoin = 'round';
    if (look === 2) {
      c.save();
      c.beginPath();
      roundRectPath(c, ix, iy, iw, ih, rad);
      c.clip();
      c.restore();
      neonRect(c, ix - 3 * u, iy - 3 * u, iw + 6 * u, ih + 6 * u, rad + 3 * u, '#ff3fd0', 2.2 * u);
      neonRect(c, ix + 2.5 * u, iy + 2.5 * u, iw - 5 * u, ih - 5 * u, Math.max(2, rad - 2.5 * u), '#38f0ff', 1.8 * u);
    } else {
      roundRectPath(c, ix, iy, iw, ih, rad);
      c.strokeStyle = M.bezel;
      c.lineWidth = 4.5 * u;
      c.stroke();
      c.strokeStyle = look === 0 ? M.trim : '#d9a521';
      c.lineWidth = 1.4 * u;
      roundRectPath(c, ix - 3.4 * u, iy - 3.4 * u, iw + 6.8 * u, ih + 6.8 * u, rad + 3.4 * u);
      c.stroke();
    }
    // light falling into the opening from the top edge (an inner shadow, clipped to the opening)
    c.save();
    roundRectPath(c, ix, iy, iw, ih, rad);
    c.clip();
    c.fillStyle = lin(c, 0, iy, 0, iy + 14 * u, [[0, look === 2 ? 'rgba(0,0,0,0.5)' : 'rgba(0,0,0,0.45)'], [1, 'rgba(0,0,0,0)']]);
    c.fillRect(ix, iy, iw, 14 * u);
    c.fillStyle = lin(c, ix, 0, ix + 10 * u, 0, [[0, 'rgba(0,0,0,0.3)'], [1, 'rgba(0,0,0,0)']]);
    c.fillRect(ix, iy, 10 * u, ih);
    c.restore();
    // the shadow of the whole unit on the pit
    // (it starts right at the lower edge so the unit reads as hanging over the pit, and it falls on
    // whatever stands there: pins, ball and sweep are painted before the frame)
    const sh = 34 * u;
    c.fillStyle = lin(c, 0, mh, 0, mh + sh, [[0, 'rgba(0,0,0,0.7)'], [0.35, 'rgba(0,0,0,0.38)'], [1, 'rgba(0,0,0,0)']]);
    c.fillRect(0, mh, w, sh);
    // the lower edge itself: a thin bright arris and a dark line under it
    c.fillStyle = look === 2 ? 'rgba(154,92,255,0.8)' : 'rgba(255,244,214,0.55)';
    c.fillRect(0, mh - 1.6 * u, w, 1.2 * u);
    c.fillStyle = 'rgba(0,0,0,0.6)';
    c.fillRect(0, mh, w, 1.5 * u);
    void lip;
    return { cv, scale: bs };
  }

  function roundRectPathOpen(c, x, y, w, h, r) {
    // a rounded rectangle added to the current path (no beginPath), wound the other way for evenodd
    const rr = Math.max(0, Math.min(r, w / 2, h / 2));
    c.moveTo(x + rr, y);
    c.arcTo(x + w, y, x + w, y + rr, rr);
    c.arcTo(x + w, y + h, x + w - rr, y + h, rr);
    c.arcTo(x, y + h, x, y + h - rr, rr);
    c.arcTo(x, y, x + rr, y, rr);
    c.closePath();
  }

  function neonRect(c, x, y, w, h, r, color, lw) {
    c.save();
    c.globalCompositeOperation = 'lighter';
    for (const [k, a] of [[6, 0.07], [3.4, 0.14], [1.8, 0.3], [1, 0.95]]) {
      c.strokeStyle = rgba(hex(color), a);
      c.lineWidth = lw * k;
      roundRectPath(c, x, y, w, h, r);
      c.stroke();
    }
    c.restore();
  }

  function starburst(c, x, y, r, color) {
    c.save();
    c.fillStyle = color;
    c.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      const rr = i % 2 === 0 ? r : r * 0.32;
      c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    c.closePath();
    c.fill();
    c.restore();
  }

  // ------------------------------------------------------------ sprites

  function ensureSprites(ctx) {
    const sc = bs || 1;
    const ppu = clamp(sc * 1.5, 1.5, 4);
    if (!pinSpr || pinSpr.ppu !== ppu) {
      if (pinSpr) dropCanvas(pinSpr.cv);
      if (headSpr) dropCanvas(headSpr.cv);
      pinSpr = bakePinSprite(g, th.pinPal, ppu);
      headSpr = bakeHeadSprite(g, th.pinPal, ppu);
    }
    if (!blob) blob = bakeBlob(th.shadow);
    const rpx = clamp(Math.round(g.r * sc), 12, 96);
    if (!balls || balls.rpx !== rpx) {
      if (balls) {
        for (const s of balls.rack) if (s) dropCanvas(s);
        dropCanvas(balls.scratch);
      }
      const lp = th.ball;
      const lane = hex(th.lane.base);
      const gfx = buildBallGfx(rpx, lp, lane);
      const scratch = makeCanvas(gfx.S, gfx.S);
      balls = {
        rpx,
        gfx,
        tex: new Array(6).fill(null),
        rack: new Array(6).fill(null),
        scratch,
        img: scratch.getContext('2d').createImageData(gfx.S, gfx.S),
        world: gfx.S * (g.r / rpx), // world size of a ball sprite
        R: new Float32Array(9),
      };
    }
    void ctx;
  }

  function ballTex(ci) {
    const i = clamp(Math.round(ci) || 0, 0, 5);
    if (!balls.tex[i]) balls.tex[i] = bakeBallTex(look, BALLS[look][i]);
    return balls.tex[i];
  }

  /**
   * The weight, printed on the upper part of a resting ball like a house ball's engraving. R is the ball's turn
   * (object to view); the number goes where the three holes leave the most room, high on the ball, and is
   * foreshortened with the sphere there. Baked with the sprite: no text layout per frame.
   */
  function printWeight(cx, ci, R, pal) {
    const S = balls.gfx.S;
    const rpx = balls.rpx;
    const txt = String(weightOf(ci));
    const fs = rpx * 0.6; // digits are about 0.72 em tall: a cap height of 0.43 of the radius
    const hw = 0.17 * txt.length + 0.02; // half extents of the print, in radii
    const hh = 0.23;
    // the holes as the view sees them
    const seen = [];
    for (const h of HOLES) {
      const vx = R[0] * h.d[0] + R[1] * h.d[1] + R[2] * h.d[2];
      const vy = R[3] * h.d[0] + R[4] * h.d[1] + R[5] * h.d[2];
      const vz = R[6] * h.d[0] + R[7] * h.d[1] + R[8] * h.d[2];
      if (vz > -0.25) seen.push([vx, vy, h.r * 1.15]);
    }
    let best = null;
    for (let gx = -0.5; gx <= 0.501; gx += 0.1) {
      for (let gy = -0.62; gy <= -0.2; gy += 0.06) {
        if (Math.hypot(Math.abs(gx) + hw, Math.abs(gy) + hh) > 0.97) continue;
        let clr = 9;
        for (const [hx, hy, hr] of seen) {
          const dx = Math.max(Math.abs(gx - hx) - hw, 0);
          const dy = Math.max(Math.abs(gy - hy) - hh, 0);
          clr = Math.min(clr, Math.hypot(dx, dy) - hr);
        }
        const score = Math.min(clr, 0.1) * 5 - Math.abs(gx) * 0.5 - (gy + 0.45) * (gy + 0.45) * 0.8;
        if (!best || score > best.score) best = { gx, gy, score };
      }
    }
    if (!best) best = { gx: 0, gy: -0.45, score: 0 };
    const b = hex(pal.base);
    const lum = (0.299 * b[0] + 0.587 * b[1] + 0.114 * b[2]) / 255;
    const ink = lum > 0.5 ? mixc(hex(pal.dark), [0, 0, 0], 0.5) : [255, 255, 255];
    const halo = lum > 0.5 ? [255, 255, 255] : mixc(hex(pal.dark), [0, 0, 0], 0.6);
    cx.save();
    cx.translate(S / 2 + best.gx * rpx, S / 2 + best.gy * rpx);
    cx.rotate(best.gx * 0.4);
    cx.scale(Math.sqrt(Math.max(0.2, 1 - best.gx * best.gx)), Math.sqrt(Math.max(0.2, 1 - best.gy * best.gy)));
    cx.font = `700 ${fs}px ${th.font}`;
    cx.textAlign = 'center';
    cx.textBaseline = 'middle';
    cx.lineJoin = 'round';
    cx.globalAlpha = 0.9;
    // a thin edge in the opposite tone so the print reads on a swirl, then the print
    cx.strokeStyle = rgba(halo, 0.45);
    cx.lineWidth = Math.max(1, rpx * 0.07);
    cx.strokeText(txt, 0, 0);
    cx.fillStyle = rgba(ink, 1);
    cx.fillText(txt, 0, 0);
    cx.restore();
  }

  /** A baked ball of colour ci at rest, in a pose that depends on `pose`, with its weight printed on it. */
  function restBall(ci, pose) {
    const i = clamp(Math.round(ci) || 0, 0, 5);
    const key = i * 4 + (pose & 3);
    balls.rack2 = balls.rack2 || {};
    if (!balls.rack2[key]) {
      const R = new Float32Array(9);
      rotX(R, 0);
      // tilt the holes toward the viewer a little, and turn each pose a different way
      rotMul(R, 0, 1, 0, (pose & 3) * 1.9 + 0.4);
      rotMul(R, 1, 0, 0, -0.5 + (pose & 1) * 0.25);
      const cv = makeCanvas(balls.gfx.S, balls.gfx.S);
      const cx = cv.getContext('2d');
      const img = cx.createImageData(balls.gfx.S, balls.gfx.S);
      rasterBall(balls.gfx, ballTex(i), R, img);
      cx.putImageData(img, 0, 0);
      printWeight(cx, i, R, BALLS[look][i]);
      balls.rack2[key] = cv;
    }
    return balls.rack2[key];
  }

  function bakeBlob(shadowPrefix) {
    const s = 64;
    const cv = makeCanvas(s, s);
    const c = cv.getContext('2d');
    const gr = c.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, `${shadowPrefix}1)`);
    gr.addColorStop(0.45, `${shadowPrefix}0.55)`);
    gr.addColorStop(0.8, `${shadowPrefix}0.12)`);
    gr.addColorStop(1, `${shadowPrefix}0)`);
    c.fillStyle = gr;
    c.fillRect(0, 0, s, s);
    return cv;
  }

  function glowSprite(color) {
    let cv = glows.get(color);
    if (!cv) {
      cv = makeCanvas(64, 64);
      const c = cv.getContext('2d');
      const col = hex(color);
      const gr = c.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, rgba(col, 1));
      gr.addColorStop(0.25, rgba(col, 0.55));
      gr.addColorStop(1, rgba(col, 0));
      c.fillStyle = gr;
      c.fillRect(0, 0, 64, 64);
      glows.set(color, cv);
    }
    return cv;
  }

  // ------------------------------------------------------------ drawing: shadows

  function shade(c, x, y, rx, ry, a) {
    if (a <= 0.003) return;
    c.globalAlpha = a;
    c.drawImage(blob, x - rx, y - ry, rx * 2, ry * 2);
    c.globalAlpha = 1;
  }

  /** The shadow a pin throws: a streak from its foot toward the far right, and a dark contact at the base. */
  function pinShadow(c, e) {
    const k = e.k;
    const ph = g.ph * k;
    const pr = g.pr * k;
    const len2 = e.lx * e.lx + e.ly * e.ly;
    const h = Math.sqrt(Math.max(0, 1 - len2));
    const lift = e.z * 1.1; // a pin held up: its shadow stays on the lane but loosens
    // light from the upper left: the shadow falls toward the lower right
    const sx = 0.34;
    const sy = 0.2;
    // seen low, the ground is foreshortened: every distance along the lane, and the blobs' depth, shrink by vk
    const dk = e.dk;
    const gy = e.dy; // the foot, as drawn
    const tipX = e.x + e.lx * g.ph + (h + lift) * ph * sx;
    const tipY = gy + dk * (e.ly * g.ph + (h + lift) * ph * sy);
    const fade = e.shadowA * (1 - 0.55 * e.z);
    const steps = 6;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = lerp(e.x, tipX, t);
      const y = lerp(gy, tipY, t);
      const r = pr * lerp(0.95, 0.6, t) * (1 + 0.5 * e.z);
      shade(c, x, y, r * 1.1, r * 0.95 * dk, 0.15 * fade);
    }
    const low = 1 - dd; // seen low, the contact patch is smaller and fainter (dd 1 draws the old blob)
    if (e.z < 0.8) shade(c, e.x, gy + dk, g.pbr * (1.6 - 0.5 * low) * k, g.pbr * (1.35 - 0.65 * low) * k * dk, (0.55 - 0.13 * low) * fade * (1 - e.z));
  }

  // ------------------------------------------------------------ drawing: a pin

  /**
   * One pin at its base (bx, by), leaning (lx, ly), scaled k about the base.
   * Slices of the upright sprite laid along the axis, then the head.
   */
  function drawPin(c, bx, by, lx, ly, k, dim, alpha, dk) {
    const ph = g.ph * k;
    const len2 = lx * lx + ly * ly;
    const h = Math.sqrt(Math.max(0, 1 - len2));
    const ax = lx * ph;
    const ay = ly * ph * dk - h * ph * tilt; // a lean along the lane is a ground distance: foreshortened with it
    drawPinAxis(c, bx, by, ax, ay, k, dim, alpha);
  }

  /**
   * A pin along a given axis: from its base (bx, by) to its top at (bx + ax, by + ay), both already scaled
   * by k (the pin's size about its base). drawPin works the axis out; the dev page's perspective mockups
   * work out their own.
   */
  function drawPinAxis(c, bx, by, ax, ay, k, dim, alpha) {
    let al = Math.hypot(ax, ay);
    if (al < 1e-3) {
      ax = 0;
      ay = -1e-3;
      al = 1e-3;
    }
    const theta = Math.atan2(ax / al, -ay / al);
    const mir = -Math.cos(theta) * LSX - Math.sin(theta) * LSY < 0 ? -1 : 1;
    const wd = (pinSpr.w / pinSpr.ppu) * k;
    const lenH = al * HEAD_U;
    const n = clamp(Math.ceil(lenH / 5), 5, 28);
    const ov = alpha > 0.99 ? 0.7 : 0;
    c.save();
    if (alpha < 1) c.globalAlpha = alpha;
    c.translate(bx, by);
    c.rotate(theta);
    c.scale(mir, 1);
    for (let j = 0; j < n; j++) {
      const s0 = j / n;
      const s1 = (j + 1) / n;
      const sy = pinSpr.h * (1 - s1);
      const sh = pinSpr.h * (s1 - s0);
      c.drawImage(pinSpr.cv, 0, sy, pinSpr.w, sh, -wd / 2, -(lenH * s1 + ov), wd, lenH * (s1 - s0) + ov);
    }
    c.restore();
    // the head is a sphere: a true circle whatever the slant
    const hx = bx + ax * HEAD_U;
    const hy = by + ay * HEAD_U;
    const hs = (headSpr.w / headSpr.ppu) * k;
    c.save();
    if (alpha < 1) c.globalAlpha = alpha;
    c.drawImage(headSpr.cv, hx - hs / 2, hy - hs / 2, hs, hs);
    c.restore();
    if (dim > 0.01) {
      // darkening: the same shape in the pit's shade
      const pr = g.pr * k;
      const nxv = -ay / al;
      const nyv = ax / al;
      c.save();
      c.globalAlpha = dim * alpha;
      c.fillStyle = '#05030a';
      c.beginPath();
      const steps = 10;
      for (let i = 0; i <= steps; i++) {
        const u = (i / steps) * HEAD_U;
        const r = profR(u) * pr;
        c.lineTo(bx + ax * u + nxv * r, by + ay * u + nyv * r);
      }
      for (let i = steps; i >= 0; i--) {
        const u = (i / steps) * HEAD_U;
        const r = profR(u) * pr;
        c.lineTo(bx + ax * u - nxv * r, by + ay * u - nyv * r);
      }
      c.closePath();
      c.fill();
      c.beginPath();
      c.arc(hx, hy, HEAD_R * pr, 0, TAU);
      c.fill();
      c.restore();
    }
    // black light: the paint glows past the pin's edge
    if (th.pinPal.glowOn && alpha > 0.2) {
      c.save();
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = 0.5 * alpha * (1 - dim);
      const gs = glowSprite('#7a4cff');
      const gr = g.pr * k * 1.9;
      c.drawImage(gs, hx - gr * 0.6, hy - gr * 0.6, gr * 1.2, gr * 1.2);
      c.drawImage(gs, bx + ax * 0.35 - gr * 0.8, by + ay * 0.35 - gr * 0.8, gr * 1.6, gr * 1.6);
      c.restore();
    }
  }

  // ------------------------------------------------------------ drawing: a ball

  function ballRaster(st, ci) {
    rasterBall(balls.gfx, ballTex(ci), st.R, balls.img);
    balls.scratch.getContext('2d').putImageData(balls.img, 0, 0);
    return balls.scratch;
  }

  function newOrient(x, y) {
    const R = new Float32Array(9);
    rotX(R, 0);
    rotMul(R, 0, 1, 0, 0.6);
    rotMul(R, 1, 0, 0, -0.6);
    return { x, y, R, init: true };
  }

  /** Keep an orientation in step with the distance a ball has moved. */
  function rollOrient(st, x, y, spin) {
    const dx = x - st.x;
    const dy = y - st.y;
    const d = Math.hypot(dx, dy);
    if (d > 1e-4) {
      if (d > 8 * g.r) {
        st.x = x;
        st.y = y;
        return;
      }
      // rolling: the axis is in the lane plane, square to the travel; a hooked ball also turns about its path
      const wx = -dy + 0.7 * spin * dx;
      const wy = dx + 0.7 * spin * dy;
      const wl = Math.hypot(wx, wy) || 1;
      turnBall(st.R, wx / wl, wy / wl, (d / g.r) * Math.hypot(wx, wy) / d);
    }
    st.x = x;
    st.y = y;
  }

  function drawBallSprite(c, cvs, cx, cy, scale) {
    const s = balls.world * scale;
    c.drawImage(cvs, cx - s / 2, cy - s / 2, s, s);
  }

  /** A ball's shadow on the ground at drawn (x, y); dk foreshortens it with the lane there. */
  function ballShadow(c, x, y, lift, alpha, dk) {
    const r = g.r;
    const spread = 1 + lift * 0.8;
    shade(c, x + r * (0.22 + 0.5 * lift), y + dk * r * (0.1 + 0.4 * lift), r * 1.05 * spread, r * 0.92 * spread * dk, 0.5 * alpha * (1 - 0.4 * lift));
    shade(c, x, y, r * 0.62, r * 0.5 * dk, 0.55 * alpha * (1 - lift));
  }

  // ------------------------------------------------------------ cycle: the sweep bar and the table

  function computeCycle(cyc) {
    if (!cyc || !cyc.plan) {
      cs.on = false;
      return;
    }
    const p = cyc.plan;
    const t = cyc.t;
    if (!(t >= 0) || t > p.total + 40) {
      cs.on = false;
      return;
    }
    cs.on = true;
    cs.t = t;
    cs.p = p;
    cs.rack = p.kind === 'rack';
    const endY = g.deckY0 - 0.3 * g.pr;
    let y = g.sweepY;
    let hgt = 0;
    let vis = true;
    if (t < p.guardAt) vis = false;
    else if (t < p.liftAt) hgt = 1 - ease((t - p.guardAt) / (p.liftAt - p.guardAt));
    else if (t < p.backAt) y = g.sweepY;
    else if (t < p.clearAt) y = lerp(g.sweepY, endY, ease((t - p.backAt) / (p.clearAt - p.backAt)));
    else if (t < p.fwdAt) y = endY;
    else if (t < p.setAt) y = lerp(endY, g.sweepY, ease((t - p.fwdAt) / (p.setAt - p.fwdAt)));
    else if (t < p.upAt) y = g.sweepY;
    else {
      hgt = ease((t - p.upAt) / (p.total - p.upAt));
      if (t >= p.total) vis = false;
    }
    cs.barVis = vis;
    cs.barY = y;
    cs.barH = hgt;
    let z = 1;
    let hold = false;
    if (!cs.rack) {
      const mid = (p.liftAt + p.liftedAt) / 2;
      if (t < p.liftAt) z = 1;
      else if (t < mid) z = 1 - ease((t - p.liftAt) / (mid - p.liftAt));
      else if (t < p.liftedAt) {
        z = ease((t - mid) / (p.liftedAt - mid));
        hold = true;
      } else if (t < p.setAt) {
        z = 1;
        hold = true;
      } else if (t < p.downAt) {
        z = 1 - ease((t - p.setAt) / (p.downAt - p.setAt));
        hold = true;
      } else if (t < p.upAt) z = ease((t - p.downAt) / (p.upAt - p.downAt));
      else z = 1;
    } else if (t < p.setAt) z = 1;
    else if (t < p.downAt) {
      z = 1 - ease((t - p.setAt) / (p.downAt - p.setAt));
      hold = true;
    } else if (t < p.upAt) z = ease((t - p.downAt) / (p.upAt - p.downAt));
    cs.z = z;
    cs.hold = hold;
    cs.tableA = hold ? 1 : 1 - smooth(0.6, 1, z);
  }

  function addEnt(kind, y) {
    let e = ents[entN];
    if (!e) {
      e = { kind: 0, key: 0, x: 0, y: 0, dy: 0, dk: 1, by: 0, lx: 0, ly: 0, k: 1, z: 0, dim: 0, alpha: 1, shadowA: 1, p: null, flat: false, px: 0, py: 0, ps: 1, ve: 1, vkz: 1, lift: 0 };
      ents[entN] = e;
    }
    entN++;
    e.kind = kind;
    e.key = y;
    e.dim = 0;
    e.alpha = 1;
    e.shadowA = 1;
    e.k = 1;
    e.z = 0;
    e.flat = false;
    return e;
  }

  /** Where a fallen or standing pin is drawn while the sweep pushes it ahead. */
  function pushed(e, p) {
    const barFar = cs.barY - 0.07 * g.ph;
    const fy = p.y + p.ly * g.ph;
    const yMax = Math.max(p.y, fy) + 0.9 * g.pr;
    const dy = Math.min(0, barFar - yMax);
    e.y = p.y + dy;
    return dy;
  }

  function collectPins(model) {
    const pins = model.pins || [];
    const t = cs.on ? cs.t : 0;
    const p = cs.on ? cs.p : null;
    const showVirtual = cs.on && cs.rack && t >= p.setAt && t < p.downAt + 60;
    held.length = 0;
    for (let i = 0; i < pins.length; i++) {
      const pin = pins[i];
      if (pin.st === PIN.GONE) continue;
      if (showVirtual) continue; // the new rack is drawn instead
      let x = pin.x;
      let y = pin.y;
      let k = 1;
      let dim = 0;
      let alpha = 1;
      let z = 0;
      let key = y;
      let shadowA = 1;
      const flat = pin.st === PIN.DOWN || pin.lx * pin.lx + pin.ly * pin.ly > 0.7;
      if (pin.off > 0) {
        const pr = clamp(pin.off / DROP_S, 0, 1);
        k = 1 - 0.4 * pr;
        dim = pr * 0.85;
        alpha = 1 - pr * pr;
        y -= pr * g.pr * 0.8;
        shadowA = 0;
      }
      if (cs.on) {
        if (cs.rack && t >= p.clearAt && t < p.downAt + 60) continue; // swept away
        if (cs.rack && t >= p.downAt + 60) {
          /* the new rack, as the sim has it */
        } else if (!cs.rack && flat && t >= p.clearAt) {
          continue;
        } else if (cs.barVis && t >= p.backAt && t < p.clearAt) {
          const fyy = pin.y + pin.ly * g.ph;
          const ymin = Math.min(pin.y, fyy);
          if (ymin > cs.barY + 0.07 * g.ph && flat) {
            // dead wood in front of the bar: the sim will clear it at the end; fade as the bar goes by
            alpha = 1 - ease((t - p.backAt) / (p.clearAt - p.backAt));
          } else if (ymin <= cs.barY + 0.5 * g.pr || cs.rack) {
            const e0 = { y: 0 };
            const dy = pushed(e0, pin);
            if (dy < 0) {
              y = e0.y;
              const yfar = Math.min(y, y + pin.ly * g.ph) - g.pr;
              const pr = clamp((g.deckY0 - yfar) / (g.ph * 0.7), 0, 1);
              k = 1 - 0.3 * pr;
              dim = pr * 0.8;
              alpha = 1 - pr * pr * 0.9;
              key = y;
            }
          }
        }
        if (!cs.rack && pin.st === PIN.UP && cs.hold) {
          z = cs.z;
          key = pin.y + 20000 * z;
          shadowA = 1;
          held.push(pin);
        }
      }
      const e = addEnt(0, flat ? key - 8000 : key + z * 20000);
      e.p = pin;
      e.x = x;
      e.y = y;
      e.lx = pin.lx;
      e.ly = pin.ly;
      e.k = k;
      e.z = z;
      e.dim = dim;
      e.alpha = alpha;
      e.shadowA = shadowA;
      e.flat = flat;
    }
    if (showVirtual) {
      // ten new pins come down from the table onto their spots
      const zz = t < p.downAt ? cs.z : 0;
      const a = ease((t - p.setAt) / 90);
      for (const sp of g.pins) {
        held.push(sp);
        const e = addEnt(0, sp.y + zz * 20000);
        e.p = null;
        e.x = sp.x;
        e.y = sp.y;
        e.lx = 0;
        e.ly = 0;
        e.z = zz;
        e.alpha = a;
        e.shadowA = a;
      }
    }
  }

  function liftedPose(e) {
    // a pin held up: scaled toward the camera, drawn up the screen
    if (e.z <= 0) return;
    e.k = e.k * (1 + 0.24 * e.z);
    e.by = e.dy - e.z * 1.1 * g.ph * tilt;
  }

  /** The masking unit, scorer and frame, over the pit's far end (pins that rise past maskY go behind it). */
  function drawMaskUnit(c, model) {
    if (pj.on) {
      drawScoreboard(c, model);
      return;
    }
    c.save();
    // an opaque back first, so nothing shows through when there is no scorer
    c.fillStyle = th.mask.body;
    c.fillRect(0, 0, g.W, g.maskY);
    if (scorer && model.scorer) {
      c.save();
      scorer.draw(c, g.scorer, model.scorer);
      c.restore();
    }
    if (maskFrame) c.drawImage(maskFrame.cv, 0, 0, maskFrame.cv.width, maskFrame.cv.height, 0, 0, g.W, maskFrame.cv.height / maskFrame.scale);
    c.restore();
  }

  function drawSweepBar(c, alphaScale) {
    const x0 = g.gx0 + 2;
    const x1 = g.gx1 - 2;
    const hB = 0.2 * g.ph; // height of the bar's body
    const dyB = 0.1 * g.ph * vk(cs.barY); // its depth along the lane, foreshortened with the deck
    const lift = cs.barH * 0.95 * g.ph * tilt + 0.1 * g.ph * tilt;
    const y = vy(cs.barY);
    const a = (1 - smooth(0.55, 1, cs.barH)) * alphaScale;
    if (a <= 0.01) return;
    const S = th.sweep;
    c.save();
    c.globalAlpha = a;
    // shadow on the deck
    c.fillStyle = 'rgba(0,0,0,0.28)';
    c.fillRect(x0, y - dyB / 2 + 3, x1 - x0, dyB + 3);
    c.fillStyle = 'rgba(0,0,0,0.18)';
    c.fillRect(x0, y - dyB / 2 + 6, x1 - x0, dyB + 8);
    const rise = hB * tilt;
    const topY = y - dyB / 2 - rise - lift;
    // top face
    c.fillStyle = lin(c, 0, topY, 0, topY + dyB, [[0, S.top], [1, S.mid]]);
    c.fillRect(x0, topY, x1 - x0, dyB);
    // front face, toward the bowler
    c.fillStyle = lin(c, 0, topY + dyB, 0, topY + dyB + rise, [[0, S.mid], [0.5, S.dark], [1, S.dark]]);
    c.fillRect(x0, topY + dyB, x1 - x0, rise);
    c.fillStyle = S.band;
    c.fillRect(x0, topY + dyB + rise * 0.3, x1 - x0, rise * 0.34);
    c.fillStyle = 'rgba(255,255,255,0.5)';
    c.fillRect(x0, topY, x1 - x0, 1.2);
    // end brackets
    for (const bx of [x0, x1 - 8]) {
      c.fillStyle = S.dark;
      c.fillRect(bx, topY - 2, 8, dyB + rise + 4);
      c.fillStyle = 'rgba(255,255,255,0.25)';
      c.fillRect(bx, topY - 2, 8, 1.2);
    }
    if (th.dark) {
      glowLine(c, x0, topY + dyB, x1, topY + dyB, '#ff3fd0', 1.4, 0.9);
    }
    c.restore();
  }

  // The pinsetter's table: a plate shaped like the pin triangle, mostly open, with ten round cells over the
  // pin spots. Its geometry at the current height (cs.z) is shared by the shadow and the body.
  const tcell = []; // ten cells: ring centre
  for (let i = 0; i < 10; i++) tcell.push({ x: 0, y: 0, bx: 0, by: 0, sc: 1, s: 1, e: 1, kz: 1, dk: 1 });
  const tcorner = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }];
  const tbase = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }];

  function tableLayout() {
    const z = cs.z;
    const kk = 1 + 0.24 * z;
    const lift = z * 1.1 * g.ph * tilt;
    const neckU = 0.667;
    for (let i = 0; i < 10; i++) {
      const p = g.pins[i];
      const t = tcell[i];
      const py = vy(p.y);
      t.x = p.x;
      t.y = py - neckU * g.ph * tilt * kk - lift;
      t.bx = p.x;
      t.by = py;
    }
    // the plate's three corners: out from the head pin, the 7 pin and the 10 pin
    const corner = (dst, ids, key, mArg) => {
      const cx0 = (tcell[0][key[0]] + tcell[6][key[0]] + tcell[9][key[0]]) / 3;
      const cy0 = (tcell[0][key[1]] + tcell[6][key[1]] + tcell[9][key[1]]) / 3;
      const v = tcell[ids];
      let dx = v[key[0]] - cx0;
      let dy = v[key[1]] - cy0;
      const d = Math.hypot(dx, dy) || 1;
      dx /= d;
      dy /= d;
      dst.x = v[key[0]] + dx * mArg;
      dst.y = v[key[1]] + dy * mArg;
    };
    const m = 1.25 * g.pr * kk;
    corner(tcorner[0], 0, ['x', 'y'], m);
    corner(tcorner[1], 6, ['x', 'y'], m);
    corner(tcorner[2], 9, ['x', 'y'], m);
    const mb = 1.45 * g.pr + z * 0.9 * g.pr;
    corner(tbase[0], 0, ['bx', 'by'], mb);
    corner(tbase[1], 6, ['bx', 'by'], mb);
    corner(tbase[2], 9, ['bx', 'by'], mb);
  }

  /** The table's shadow on the deck: soft, wide and faint while it is up, tight and dark as it comes down. */
  function drawTableShadow(c) {
    if (!cs.on || cs.tableA <= 0.01) return;
    if (pj.on) {
      drawTableShadowPersp(c);
      return;
    }
    tableLayout();
    const z = cs.z;
    const a = cs.tableA * (0.14 + 0.3 * (1 - z));
    const spread = 1 + z * 1.3;
    const w = 0.6 * g.pr;
    c.save();
    c.lineJoin = 'round';
    c.lineCap = 'round';
    for (const [k, al] of [[2.4, 0.35], [1.6, 0.55], [1, 1]]) {
      c.strokeStyle = `rgba(0,0,0,${(a * al * 0.7).toFixed(3)})`;
      c.lineWidth = w * k * spread;
      c.beginPath();
      c.moveTo(tbase[0].x, tbase[0].y);
      c.lineTo(tbase[1].x, tbase[1].y);
      c.lineTo(tbase[2].x, tbase[2].y);
      c.closePath();
      c.stroke();
    }
    // the cells' rings
    for (let i = 0; i < 10; i++) {
      const t = tcell[i];
      for (const [k, al] of [[1.5, 0.4], [1, 1]]) {
        c.strokeStyle = `rgba(0,0,0,${(a * al * 0.8).toFixed(3)})`;
        c.lineWidth = 0.34 * g.pr * k * spread;
        c.beginPath();
        c.ellipse(t.bx, t.by, 0.78 * g.pr * (1 + z * 0.25), 0.5 * g.pr * (1 + z * 0.25) * dd, 0, 0, TAU);
        c.stroke();
      }
    }
    c.restore();
  }

  function drawTable(c, model) {
    if (!cs.on || cs.tableA <= 0.01) return;
    if (pj.on) {
      drawTablePersp(c);
      return;
    }
    const T = th.table;
    const pr = g.pr;
    const dep = Math.max(2.5, pr * 0.2); // the plate's thickness, seen on its front edge
    const ek = 0.66 * (0.35 + 0.65 * dd); // the cells' roundness: flatter as the eye comes down
    tableLayout();
    const w = 0.38 * pr;
    c.save();
    c.globalAlpha = cs.tableA;
    c.lineJoin = 'round';
    c.lineCap = 'round';
    const outline = (dy) => {
      c.beginPath();
      c.moveTo(tcorner[0].x, tcorner[0].y + dy);
      c.lineTo(tcorner[1].x, tcorner[1].y + dy);
      c.lineTo(tcorner[2].x, tcorner[2].y + dy);
      c.closePath();
    };
    const bars = (dy) => {
      c.beginPath();
      for (const [a0, b0] of ROW_BARS) {
        c.moveTo(tcell[a0].x, tcell[a0].y + dy);
        c.lineTo(tcell[b0].x, tcell[b0].y + dy);
      }
    };
    // the front edge (thickness), then the top face, then a lit edge
    c.strokeStyle = T.lo;
    c.lineWidth = w;
    outline(dep);
    c.stroke();
    c.lineWidth = w * 0.55;
    bars(dep);
    c.stroke();
    c.strokeStyle = T.body;
    c.lineWidth = w;
    outline(0);
    c.stroke();
    c.lineWidth = w * 0.55;
    bars(0);
    c.stroke();
    c.strokeStyle = T.hi;
    c.globalAlpha = cs.tableA * 0.75;
    c.lineWidth = w * 0.22;
    outline(-w * 0.22);
    c.stroke();
    c.lineWidth = w * 0.14;
    bars(-w * 0.14);
    c.stroke();
    c.globalAlpha = cs.tableA;
    // the ten cells
    for (let i = 0; i < 10; i++) {
      const t = tcell[i];
      const R = 0.96 * pr;
      const ry = R * ek;
      const ir = 0.56 * pr;
      const iry = ir * ek;
      c.fillStyle = T.lo;
      c.beginPath();
      c.ellipse(t.x, t.y + dep, R, ry, 0, 0, TAU);
      c.fill();
      c.beginPath();
      c.ellipse(t.x, t.y, R, ry, 0, 0, TAU);
      c.ellipse(t.x, t.y, ir, iry, 0, 0, TAU);
      c.fillStyle = lin(c, 0, t.y - ry, 0, t.y + ry, [[0, T.hi], [0.35, T.body], [1, T.lo]]);
      c.fill('evenodd');
      c.strokeStyle = 'rgba(0,0,0,0.5)';
      c.lineWidth = 1;
      c.beginPath();
      c.ellipse(t.x, t.y, ir, iry, 0, 0, TAU);
      c.stroke();
    }
    // the grippers: a rubber collar closing on each standing pin's neck
    for (const p of held) {
      const i = p.id - 1;
      const t = i >= 0 && i < 10 ? tcell[i] : null;
      if (!t) continue;
      c.strokeStyle = T.grip;
      c.lineWidth = Math.max(2.4, 0.2 * pr);
      c.beginPath();
      c.ellipse(t.x, t.y, 0.5 * pr, 0.5 * pr * ek, 0, 0, TAU);
      c.stroke();
    }
    if (T.neon) {
      c.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 3; i++) {
        const a = tcorner[i];
        const b = tcorner[(i + 1) % 3];
        glowLine(c, a.x, a.y - w * 0.3, b.x, b.y - w * 0.3, T.neon, 1.1, 0.9 * cs.tableA);
      }
      for (let i = 0; i < 10; i++) {
        const t = tcell[i];
        c.strokeStyle = `rgba(56,240,255,${(0.7 * cs.tableA).toFixed(2)})`;
        c.lineWidth = 1.1;
        c.beginPath();
        c.ellipse(t.x, t.y, 0.96 * pr, 0.96 * pr * ek, 0, 0, TAU);
        c.stroke();
      }
    }
    c.restore();
    void model;
  }

  // ------------------------------------------------------------ rack, lamps, hint

  const rackY = []; // by colour: where its ball is drawn along the rack
  let rackNow = 0;
  let frameNo = 0;
  // The ball last drawn in a hand or set down: { ci, x, y, off (the sprite's height above the ground), k (size), frame }.
  // When it is on the rack again it eases home from there (HOME_MS).
  let handBall = null;
  const homing = []; // by colour: { x, y, off, k, t0 }
  const HOME_MS = 250;

  function outOf(rack) {
    if (rack && Array.isArray(rack.out)) return rack.out;
    return rack && rack.away >= 0 ? [rack.away] : [];
  }
  /** Is a ball of `model.ballColor` in a hand or set down on the approach (new model fields, or the old waiting ball)? */
  function heldNow(model) {
    if (model.ball) return false;
    if (model.hand || model.placed) return true;
    return model.placed === undefined && !!(model.canRoll || model.ballWaiting);
  }
  /** A resting ball's pose: the same as on the rack, so lifting one off or putting it back shows the same ball. */
  function poseOf(model, ci) {
    const colors = model.rack && model.rack.colors;
    const at = colors ? colors.indexOf(ci) : -1;
    return at >= 0 ? at : ci;
  }

  /** A closed path round the rack housing, in lane coordinates, as the screen shows it (leaning with the bowler's screen). */
  function traceRackOutline(c, pad) {
    const hw = 1.32 * g.r + pad;
    const cx = g.rackSlots[0].x;
    const ya = g.ret.y0 + 0.2 * g.r - 4 - pad;
    const yb = g.rackSlots[0].y + 1.6 * g.r + pad;
    const cr = 9 + pad;
    const pts = [];
    const side = (x0, y0, x1, y1) => {
      const n = 10;
      for (let i = 0; i < n; i++) pts.push([x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n]);
    };
    const corner = (ccx, ccy, a0) => {
      for (let i = 0; i <= 4; i++) {
        const a = a0 + (i / 4) * (Math.PI / 2);
        pts.push([ccx + Math.cos(a) * cr, ccy + Math.sin(a) * cr]);
      }
    };
    corner(cx - hw + cr, ya + cr, Math.PI);
    side(cx - hw + cr, ya, cx + hw - cr, ya);
    corner(cx + hw - cr, ya + cr, -Math.PI / 2);
    side(cx + hw, ya + cr, cx + hw, yb - cr);
    corner(cx + hw - cr, yb - cr, 0);
    side(cx + hw - cr, yb, cx - hw + cr, yb);
    corner(cx - hw + cr, yb - cr, Math.PI / 2);
    side(cx - hw, yb - cr, cx - hw, ya + cr);
    for (let i = 0; i < pts.length; i++) {
      project(pts[i][0], pts[i][1], pt);
      if (i === 0) c.moveTo(pt.X, pt.Y);
      else c.lineTo(pt.X, pt.Y);
    }
  }

  /**
   * "Take a ball": a soft pulsing glow round the rack housing and chevrons walking from the approach toward the
   * rack. Drawn on the leaned floor (through project()), under the balls.
   */
  function drawPickHint(c, now) {
    const r = g.r;
    const R = th.ret;
    const pulse = 0.5 + 0.5 * Math.sin(now / 330);
    const col = th.dark ? '#fff0b8' : look === 0 ? '#fff6d0' : '#ffe9a8'; // warm, so it stands out from the housing's own neon
    c.save();
    c.lineJoin = 'round';
    c.lineCap = 'round';
    // glow: wide faint strokes, then a bright thin one
    const outline = (pad) => {
      c.beginPath();
      traceRackOutline(c, pad);
      c.closePath();
    };
    if (th.dark) {
      c.globalCompositeOperation = 'lighter';
      for (const [pad, lw, al] of [[8, 16, 0.09], [5, 10, 0.16], [3, 5.5, 0.3], [1.5, 2.6, 0.7 + 0.3 * pulse]]) {
        outline(pad);
        c.strokeStyle = rgba(hex(col), al * (0.55 + 0.45 * pulse));
        c.lineWidth = lw;
        c.stroke();
      }
    } else {
      // on a light floor: a dark halo under a cream line reads on either
      outline(5);
      c.strokeStyle = 'rgba(30,14,4,0.22)';
      c.lineWidth = 9;
      c.stroke();
      outline(2.5);
      c.strokeStyle = rgba(hex(col), 0.55 + 0.4 * pulse);
      c.lineWidth = 4;
      c.stroke();
      outline(2.5);
      c.strokeStyle = 'rgba(30,14,4,0.35)';
      c.lineWidth = 1;
      c.stroke();
    }
    // chevrons from the approach toward the rack, three of them walking right; the rack sits right of the lane
    const cy = g.rackSlots[Math.min(1, g.rackSlots.length - 1)].y - r * nearTilt * 0.9;
    const xa = g.homeX + 1.2 * r;
    const xb = g.rackSlots[0].x - 1.32 * r - 0.5 * r;
    const span = Math.max(1, xb - xa);
    const ph0 = (now % 1200) / 1200;
    for (let i = 0; i < 3; i++) {
      const ph = (ph0 + i / 3) % 1;
      const x = xa + span * ph;
      const a = Math.sin(ph * Math.PI);
      project(x, cy, pt);
      const sc = pt.s;
      const hx = 0.34 * r * sc;
      const hy = 0.5 * r * sc;
      c.beginPath();
      c.moveTo(pt.X - hx, pt.Y - hy);
      c.lineTo(pt.X + hx, pt.Y);
      c.lineTo(pt.X - hx, pt.Y + hy);
      if (th.dark) {
        c.strokeStyle = rgba(hex(col), a * 0.85);
        c.lineWidth = Math.max(2, 0.2 * r * sc);
        c.stroke();
      } else {
        c.strokeStyle = `rgba(30,14,4,${0.3 * a})`;
        c.lineWidth = Math.max(2, 0.2 * r * sc) + 3;
        c.stroke();
        c.strokeStyle = rgba(hex(col), a * 0.95);
        c.lineWidth = Math.max(2, 0.2 * r * sc);
        c.stroke();
      }
    }
    c.restore();
  }

  function drawRack(c, model, now) {
    const rack = model.rack || { colors: [0, 1, 2, 3, 4, 5], out: [], pick: -1 };
    const colors = rack.colors || [0, 1, 2, 3, 4, 5];
    const outSet = outOf(rack);
    const r = g.r;
    // The rack is a queue: when the order changes each ball rolls along to its new place.
    const dt = rackNow ? Math.min(0.1, Math.max(0, (now - rackNow) / 1000)) : 0;
    rackNow = now;
    // a ball that was in a hand and is on the rack again goes home
    const held0 = heldNow(model);
    if (handBall && handBall.frame === frameNo - 1 && (!held0 || handBall.ci !== (model.ballColor | 0))) {
      if (!outSet.includes(handBall.ci) && !model.ball) homing[handBall.ci] = { x: handBall.x, y: handBall.y, off: handBall.off, k: handBall.k, t0: now };
      handBall = null;
    } else if (handBall && handBall.frame < frameNo - 1) handBall = null;
    for (const ci of outSet) homing[ci] = undefined;
    if (model.pickHint) drawPickHint(c, now);
    for (let i = 0; i < g.rackSlots.length; i++) {
      const slot = g.rackSlots[i];
      const ci = colors[i];
      const empty = outSet.includes(ci);
      let ry = rackY[ci];
      const gap = ry === undefined ? 0 : slot.y - ry;
      if (empty || ry === undefined || dt === 0 || Math.abs(gap) > 2.5 * g.ret.step) ry = slot.y;
      else ry += clamp(gap, -7 * r * dt, 7 * r * dt);
      rackY[ci] = ry;
      const s = { x: slot.x, y: ry };
      c.save();
      nearXf(c, s.x, s.y);
      if (ci === rack.pick && (model.pickHint || model.pickHint === undefined) && !empty) {
        const pulse = 0.65 + 0.35 * Math.sin(now / 260);
        c.save();
        c.strokeStyle = th.mask.accent;
        c.globalAlpha = 0.5 + 0.5 * pulse;
        c.lineWidth = 2.4;
        c.beginPath();
        c.arc(s.x, s.y - r * nearTilt * 0.9, r * 1.12, 0, TAU);
        c.stroke();
        if (model.pickHint === undefined) {
          c.fillStyle = th.mask.accent;
          c.beginPath();
          const mx = s.x - 1.5 * r;
          const my = s.y - r * nearTilt * 0.9;
          c.moveTo(mx - 7, my - 8);
          c.lineTo(mx + 3, my);
          c.lineTo(mx - 7, my + 8);
          c.closePath();
          c.fill();
        }
        c.restore();
      }
      const hm = homing[ci];
      if (!empty && hm) {
        // on its way home from where it was last drawn: out of the hand, onto the rack
        const p = (now - hm.t0) / HOME_MS;
        if (p >= 1 || p < 0) homing[ci] = undefined;
        else {
          const q = 1 - Math.pow(1 - p, 3);
          const gx = lerp(hm.x, s.x, q);
          const gy = lerp(hm.y, s.y, q);
          c.restore();
          c.save();
          nearXf(c, gx, gy);
          const off = lerp(hm.off, r * nearTilt * 0.9, q);
          shade(c, gx + r * 0.2, gy + r * 0.05, r * 1.05, r * 0.9, 0.45);
          drawBallSprite(c, restBall(ci, i), gx, gy - off, lerp(hm.k, 1, q));
          c.restore();
          continue;
        }
      }
      if (!empty) {
        // a ball resting in its cup
        shade(c, s.x + r * 0.2, s.y + r * 0.05, r * 1.05, r * 0.9, 0.45);
        drawBallSprite(c, restBall(ci, i), s.x, s.y - r * nearTilt * 0.9, 1);
      }
      c.restore();
    }
  }

  function drawReturning(c, model, now) {
    const ret = model.ret;
    if (!ret || !ret.plan) {
      retSt = null;
      return;
    }
    const pl = ret.plan;
    const r = g.r;
    const rack = model.rack || { colors: [0, 1, 2, 3, 4, 5] };
    const colors = rack.colors || [0, 1, 2, 3, 4, 5];
    // under the lane: a bump of light travels along the track's cover
    if (ret.t >= pl.underAt && ret.t < pl.showAt) {
      const p = (ret.t - pl.underAt) / (pl.showAt - pl.underAt);
      const yl = lerp(g.deckY0 + 10, g.ret.y0 - 1.6 * r, p);
      const y = vy(yl);
      const cw = (g.W - g.gx1) * 0.27;
      c.save();
      c.globalCompositeOperation = th.dark ? 'lighter' : 'source-over';
      c.globalAlpha = th.dark ? 0.7 : 0.4;
      const gs = glowSprite(th.dark ? '#38f0ff' : '#ffffff');
      if (pj.on && yl < g.H) {
        // along the track's cover on the far screen: as wide as the lane is there, its depth foreshortened
        project(g.ret.trackX, yl, pt);
        const hh = 26 * pt.dk * pt.s;
        c.drawImage(gs, pt.X - cw * pt.s, pt.Y - hh, cw * 2 * pt.s, hh * 2);
      } else if (pj.nl && yl > g.H) {
        // on the leaning bowler's screen: as much wider as the lane is there
        project(g.ret.trackX, yl, pt);
        c.drawImage(gs, pt.X - cw * pt.s, yl - 26, cw * 2 * pt.s, 52);
      } else c.drawImage(gs, g.ret.trackX - cw, y - 26, cw * 2, 52);
      c.restore();
    }
    if (ret.t < pl.showAt) {
      retSt = null;
      return;
    }
    let slot = g.rackSlots.length - 1;
    for (let i = 0; i < g.rackSlots.length; i++) if (colors[i] === ret.color) slot = i;
    const target = g.rackSlots[slot];
    const p = clamp((ret.t - pl.showAt) / (pl.total - pl.showAt), 0, 1);
    const q = 1 - Math.pow(1 - p, 2.2);
    const y = lerp(g.ret.y0 + 0.1 * r, target.y, q);
    const x = target.x;
    if (!retSt) retSt = newOrient(x, y);
    rollOrient(retSt, x, y, 0);
    // once it has stopped on the rack it is a resting ball again, with its weight on it
    const cvs = p >= 1 ? restBall(ret.color, slot) : ballRaster(retSt, ret.color);
    c.save();
    // the ball comes out of the hood: nothing above its mouth shows
    const sn = nsc(y);
    c.beginPath();
    c.rect(g.cx + (x - g.cx) * sn - 2 * r * sn, g.ret.y0 + 0.05 * r, 4 * r * sn, g.L - g.ret.y0);
    c.clip();
    nearXf(c, x, y);
    shade(c, x + r * 0.2, y + r * 0.05, r * 1.05, r * 0.9, 0.45);
    drawBallSprite(c, cvs, x, y - r * nearTilt * 0.9, 1);
    c.restore();
    void now;
  }

  function drawLamps(c, model, now) {
    const R = th.lamp;
    const t = model.foulT;
    const on = typeof t === 'number' && t >= 0 && t < 1200;
    if (!on) return;
    const flash = Math.floor(t / 110) % 2 === 0;
    const k = flash ? 1 : 0.35;
    const fade = 1 - smooth(900, 1200, t);
    const sl = nsc(g.foulY);
    for (const lx of [g.gx0 - 24, g.gx1 + 24]) {
      c.save();
      nearXf(c, lx, g.foulY);
      c.fillStyle = R.on;
      c.globalAlpha = k * fade;
      c.beginPath();
      c.arc(lx, g.foulY, 7, 0, TAU);
      c.fill();
      c.globalAlpha = 1;
      c.save();
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = k * fade * 0.9;
      const gs = glowSprite(look === 2 ? '#ff2a4a' : look === 1 ? '#ff7a1c' : '#ff3b2a');
      c.drawImage(gs, lx - 34, g.foulY - 34, 68, 68);
      c.restore();
      c.restore();
    }
    // the line itself flares
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.globalAlpha = k * fade * 0.85;
    c.strokeStyle = look === 2 ? '#ff2a4a' : '#ff4a30';
    c.lineWidth = Math.max(4, g.W * 0.006);
    c.beginPath();
    c.moveTo(g.cx + (g.gx0 - g.cx) * sl, g.foulY);
    c.lineTo(g.cx + (g.gx1 - g.cx) * sl, g.foulY);
    c.stroke();
    c.restore();
    void now;
  }

  function drawGutterLights(c, now) {
    if (look !== 2) return;
    c.save();
    c.globalCompositeOperation = 'lighter';
    const gl = glowSprite('#38f0ff');
    const gm = glowSprite('#ff3fd0');
    const xL = (g.gx0 + g.x0) / 2;
    const xR = (g.x1 + g.gx1) / 2;
    let k = 0;
    for (let y0l = g.foulY - 20; y0l > g.deckY0 + 10; y0l -= 40, k++) {
      const ph = (((k * 0.11 - now * 0.00075) % 1) + 1) % 1;
      const b = ph < 0.22 ? 1 - ph / 0.22 : 0;
      if (b < 0.03) continue;
      if (pj.on && y0l < g.H) {
        // on the far screen the lights stand along the gutters in perspective: a glow as wide as it is far
        c.globalAlpha = b;
        project(xL, y0l, pt);
        project(xR, y0l, pt2);
        const gw = 34 * pt.s;
        const gh = gw * pt.dk;
        c.drawImage(gl, pt.X - gw / 2, pt.Y - gh / 2, gw, gh);
        c.drawImage(gm, pt2.X - gw / 2, pt2.Y - gh / 2, gw, gh);
        continue;
      }
      if (pj.nl && y0l > g.H) {
        // on the leaning bowler's screen the lights stand along the gutters, as wide as the lane is there
        c.globalAlpha = b;
        project(xL, y0l, pt);
        project(xR, y0l, pt2);
        const gw = 34 * pt.s;
        c.drawImage(gl, pt.X - gw / 2, y0l - gw / 2, gw, gw);
        c.drawImage(gm, pt2.X - gw / 2, y0l - gw / 2, gw, gw);
        continue;
      }
      const y = vy(y0l);
      c.globalAlpha = b;
      c.drawImage(gl, xL - 17, y - 17, 34, 34);
      c.drawImage(gm, xR - 17, y - 17, 34, 34);
    }
    c.restore();
  }

  function drawHint(c, model, now) {
    if (!model.canRoll || model.ball || model.hand) return;
    // at the ball that was set down; the old callers have it waiting at the home spot
    if (model.placed === null) return;
    const x = model.placed ? model.placed.x : g.homeX;
    const y = model.placed ? model.placed.y : g.homeY;
    const r = g.r;
    const pulse = (now % 1500) / 1500;
    c.save();
    nearXf(c, x, y);
    c.strokeStyle = th.mask.accent;
    c.globalAlpha = (1 - pulse) * 0.7;
    c.lineWidth = 2.4;
    c.beginPath();
    c.arc(x, y - r * nearTilt, r * (1.1 + 0.55 * pulse), 0, TAU);
    c.stroke();
    // three chevrons, rising
    c.lineCap = 'round';
    c.lineJoin = 'round';
    for (let i = 0; i < 3; i++) {
      const ph = (pulse + i / 3) % 1;
      c.globalAlpha = Math.sin(ph * Math.PI) * 0.7;
      const cy = y - r * 1.9 - ph * r * 2.4;
      c.beginPath();
      c.moveTo(x - r * 0.5, cy + r * 0.28);
      c.lineTo(x, cy - r * 0.2);
      c.lineTo(x + r * 0.5, cy + r * 0.28);
      c.stroke();
    }
    c.restore();
  }

  // ------------------------------------------------------------ perspective: the live far screen

  const axisS = { ax: 0, ad: 0, az: 1 };
  const scoreRect = { x: 0, y: 0, w: 0, h: 0 };
  /** A pin is moving when it slides, rocks or turns faster than the sim's own rest speed. */
  function pinMoving(p) {
    if (!p) return false;
    return p.vx * p.vx + p.vy * p.vy > 36 || p.lvx * p.lvx + p.lvy * p.lvy > 0.0025 || Math.abs(p.w || 0) > 0.15;
  }
  function setAxis(e) {
    axisS.ax = e.lx;
    axisS.ad = -e.ly;
    axisS.az = Math.sqrt(Math.max(0, 1 - e.lx * e.lx - e.ly * e.ly));
    return axisS;
  }
  function ensurePin3() {
    if (!pin3) pin3 = createPin3d({ ph: g.ph, pr: g.pr, maxBuilds: pinBudget });
    return pin3;
  }

  function drawEntitiesPersp(c, model, now) {
    entN = 0;
    computeCycle(model.cycle);
    collectPins(model);
    ensurePin3();
    const ball = model.ball;
    if (ball) {
      const e = addEnt(1, ball.st === BALL.PIT ? ball.y - 30000 : ball.y);
      e.p = ball;
    } else ballSt = null;
    if (cs.on && cs.barVis) addEnt(2, cs.barY + 20000 * (cs.barH > 0.3 ? 1 : 0) + 4);
    for (let i = 0; i < entN; i++) {
      const e = ents[i];
      if (e.kind !== 0) continue;
      project(e.x, e.y, pt);
      const v = pinView('pitched', pj.k0, pt.s);
      e.px = pt.X;
      e.py = pt.Y;
      e.ps = pt.s * pj.hero * e.k;
      e.ve = v.e;
      e.vkz = v.kz;
      e.lift = e.z > 0 ? e.z * 1.1 * g.ph * v.kz * pt.s : 0;
      // depth: the lane y of the middle of the pin's body; a pin held in the table is above the rest
      e.key = e.y + 0.45 * g.ph * e.ly + e.z * 20000;
    }
    for (let i = 1; i < entN; i++) {
      const e = ents[i];
      let j = i - 1;
      while (j >= 0 && ents[j].key > e.key) {
        ents[j + 1] = ents[j];
        j--;
      }
      ents[j + 1] = e;
    }
    // shadows first, so no body is ever under another's shadow
    drawTableShadowPersp(c);
    for (let i = 0; i < entN; i++) {
      const e = ents[i];
      if (e.kind === 0 && e.alpha > 0.05 && e.shadowA > 0) ensurePin3().shadow(c, e.px, e.py, setAxis(e), e.ps, e.ve, e.vkz, e.shadowA * (1 - 0.55 * e.z), th.pin, pinMoving(e.p));
      else if (e.kind === 2) drawSweepPersp(c, false);
    }
    if (ball) {
      if (ball.y < g.H || pj.nl) shadowOfBallPersp(c, ball);
      else shadowOfBall(c, ball);
    }
    // bodies
    for (let i = 0; i < entN; i++) {
      const e = ents[i];
      if (e.kind === 0) {
        if (e.alpha <= 0.01) continue;
        const lifted = e.z > 0.02;
        if (lifted) {
          // a pin on its way up goes into the machine behind the masking unit
          c.save();
          c.beginPath();
          c.rect(0, pj.yTop + 4, g.W, g.L);
          c.clip();
        }
        ensurePin3().draw(c, e.px, e.py - e.lift, setAxis(e), e.ps, e.ve, e.vkz, th.pin, e.alpha, e.dim, pinMoving(e.p));
        if (lifted) c.restore();
      } else if (e.kind === 1) {
        if (e.p.y < g.H || pj.nl) drawPlayBallPersp(c, e.p);
        else drawPlayBall(c, e.p, now);
      } else drawSweepPersp(c, true);
    }
    // the hand and the ball waiting at home (the bowler's screen)
    drawHandBall(c, model, now);
  }

  function shadowOfBallPersp(c, b) {
    project(b.x, b.y, pt);
    const r = g.r * pt.s;
    const dk = pt.dk;
    const pr = clamp(b.t / DROP_S, 0, 1);
    const a = b.st === BALL.PIT ? (1 - pr) * 0.5 : b.st === BALL.GUTTER ? 0.8 : 1;
    shade(c, pt.X + r * 0.22, pt.Y + dk * r * 0.1, r * 1.05, r * 0.92 * dk, 0.5 * a);
    shade(c, pt.X, pt.Y, r * 0.62, r * 0.5 * dk, 0.55 * a);
  }

  function drawPlayBallPersp(c, b) {
    const r = g.r;
    if (!ballSt) ballSt = newOrient(b.x, b.y);
    rollOrient(ballSt, b.x, b.y, b.spin || 0);
    const cvs = ballRaster(ballSt, ballColorOf);
    project(b.x, b.y, pt);
    const sc = pt.s;
    const ht = ballHeightK(b.y);
    let cy = pt.Y - r * sc * ht;
    let k = sc;
    let dim = 0;
    let alpha = 1;
    if (b.st === BALL.GUTTER) {
      cy = pt.Y - r * sc * ht * 0.45;
      dim = 0.38;
      k *= 0.96;
    } else if (b.st === BALL.PIT) {
      const pr = clamp(b.t / DROP_S, 0, 1);
      cy = pt.Y - r * sc * ht * (0.5 - 0.4 * pr) + 0.35 * r * sc;
      k *= 0.86 - 0.3 * pr;
      dim = 0.5 + 0.45 * pr;
      alpha = 1 - pr * pr;
    }
    c.save();
    if (b.st === BALL.PIT) {
      // dropping in under the masking unit: what is above the floor's far edge is hidden by the wall
      c.beginPath();
      c.rect(0, pj.yTop + 2, g.W, g.L);
      c.clip();
    }
    if (alpha < 1) c.globalAlpha = alpha;
    drawBallSprite(c, cvs, pt.X, cy, k);
    if (dim > 0.01) {
      c.globalAlpha = dim * alpha;
      c.fillStyle = '#05030a';
      c.beginPath();
      c.arc(pt.X, cy, r * k * 0.99, 0, TAU);
      c.fill();
    }
    c.restore();
  }

  /** The sweep bar across the lane at lane y cs.barY: both ends projected, its shadow on the floor. */
  function drawSweepPersp(c, body) {
    const a = 1 - smooth(0.55, 1, cs.barH);
    if (a <= 0.01) return;
    const x0 = g.gx0 + 2;
    const x1 = g.gx1 - 2;
    project(x0, cs.barY, pt);
    project(x1, cs.barY, pt2);
    const s = pt.s;
    const X0 = pt.X;
    const X1 = pt2.X;
    const wd = X1 - X0;
    const dyB = 0.1 * g.ph * pt.dk * s; // its depth along the lane, foreshortened
    const y = pt.Y;
    c.save();
    c.globalAlpha = a;
    if (!body) {
      c.fillStyle = 'rgba(0,0,0,0.28)';
      c.fillRect(X0, y - dyB / 2 + 3 * s, wd, dyB + 3 * s);
      c.fillStyle = 'rgba(0,0,0,0.18)';
      c.fillRect(X0, y - dyB / 2 + 6 * s, wd, dyB + 8 * s);
      c.restore();
      return;
    }
    const kz = pinView('pitched', pj.k0, s).kz;
    const rise = 0.2 * g.ph * kz * s;
    const lift = (cs.barH * 0.95 + 0.1) * g.ph * kz * s;
    const S = th.sweep;
    c.beginPath();
    c.rect(0, pj.yTop + 2, g.W, g.L);
    c.clip();
    const topY = y - dyB / 2 - rise - lift;
    const hl = Math.max(1, 1.2 * s);
    c.fillStyle = lin(c, 0, topY, 0, topY + dyB, [[0, S.top], [1, S.mid]]);
    c.fillRect(X0, topY, wd, dyB);
    c.fillStyle = lin(c, 0, topY + dyB, 0, topY + dyB + rise, [[0, S.mid], [0.5, S.dark], [1, S.dark]]);
    c.fillRect(X0, topY + dyB, wd, rise);
    c.fillStyle = S.band;
    c.fillRect(X0, topY + dyB + rise * 0.3, wd, rise * 0.34);
    c.fillStyle = 'rgba(255,255,255,0.5)';
    c.fillRect(X0, topY, wd, hl);
    const bw = 8 * s;
    for (const bx of [X0, X1 - bw]) {
      c.fillStyle = S.dark;
      c.fillRect(bx, topY - 2 * s, bw, dyB + rise + 4 * s);
      c.fillStyle = 'rgba(255,255,255,0.25)';
      c.fillRect(bx, topY - 2 * s, bw, hl);
    }
    if (th.dark) glowLine(c, X0, topY + dyB, X1, topY + dyB, '#ff3fd0', 1.4 * s, 0.9);
    c.restore();
  }

  /** The table's cells over the projected pin spots, at the height of the pins' necks and lifted by the table's height. */
  const tgDir = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }];
  function tableLayoutPersp() {
    const z = cs.z;
    const neckU = 0.667;
    for (let i = 0; i < 10; i++) {
      const p = g.pins[i];
      const t = tcell[i];
      project(p.x, p.y, pt);
      const v = pinView('pitched', pj.k0, pt.s);
      t.bx = pt.X;
      t.by = pt.Y;
      t.s = pt.s;
      t.dk = pt.dk;
      t.sc = pt.s * pj.hero;
      t.e = v.e;
      t.kz = v.kz;
      t.x = pt.X;
      t.y = pt.Y - v.kz * t.sc * neckU * g.ph - z * 1.1 * g.ph * v.kz * pt.s;
    }
    // the plate's three corners: out from the head pin, the 7 pin and the 10 pin, on the ground and up at the plate
    const ids = [0, 6, 9];
    const cxl = (g.pins[0].x + g.pins[6].x + g.pins[9].x) / 3;
    const cyl = (g.pins[0].y + g.pins[6].y + g.pins[9].y) / 3;
    for (let k = 0; k < 3; k++) {
      const p = g.pins[ids[k]];
      let dx = p.x - cxl;
      let dy = p.y - cyl;
      const d = Math.hypot(dx, dy) || 1;
      dx /= d;
      dy /= d;
      const mp = 1.25 * g.pr * (1 + 0.24 * z);
      project(p.x + dx * mp, p.y + dy * mp, pt);
      const v = pinView('pitched', pj.k0, pt.s);
      tcorner[k].x = pt.X;
      tcorner[k].y = pt.Y - v.kz * pt.s * pj.hero * neckU * g.ph - z * 1.1 * g.ph * v.kz * pt.s;
      const mb = 1.45 * g.pr + z * 0.9 * g.pr;
      project(p.x + dx * mb, p.y + dy * mb, pt);
      tbase[k].x = pt.X;
      tbase[k].y = pt.Y;
      tgDir[k].x = pt.s;
    }
  }

  function drawTableShadowPersp(c) {
    if (!cs.on || cs.tableA <= 0.01) return;
    tableLayoutPersp();
    const z = cs.z;
    const a = cs.tableA * (0.14 + 0.3 * (1 - z));
    const spread = 1 + z * 1.3;
    const sAvg = (tgDir[0].x + tgDir[1].x + tgDir[2].x) / 3;
    const w = 0.6 * g.pr * sAvg;
    c.save();
    c.lineJoin = 'round';
    c.lineCap = 'round';
    for (const [k, al] of [[2.4, 0.35], [1.6, 0.55], [1, 1]]) {
      c.strokeStyle = `rgba(0,0,0,${(a * al * 0.7).toFixed(3)})`;
      c.lineWidth = w * k * spread;
      c.beginPath();
      c.moveTo(tbase[0].x, tbase[0].y);
      c.lineTo(tbase[1].x, tbase[1].y);
      c.lineTo(tbase[2].x, tbase[2].y);
      c.closePath();
      c.stroke();
    }
    // the cells' rings on the deck: circles of ground, so as wide as the lane there and as deep as its depth
    for (let i = 0; i < 10; i++) {
      const t = tcell[i];
      const rho = 0.66 * g.pr * (1 + z * 0.25);
      for (const [k, al] of [[1.5, 0.4], [1, 1]]) {
        c.strokeStyle = `rgba(0,0,0,${(a * al * 0.8).toFixed(3)})`;
        c.lineWidth = 0.34 * g.pr * k * spread * t.s;
        c.beginPath();
        c.ellipse(t.bx, t.by, rho * t.s, rho * t.s * t.dk, 0, 0, TAU);
        c.stroke();
      }
    }
    c.restore();
  }

  function drawTablePersp(c) {
    const T = th.table;
    tableLayoutPersp();
    const pr = g.pr;
    const sAvg = (tcell[0].sc + tcell[6].sc + tcell[9].sc) / 3;
    const dep = Math.max(1.5, pr * 0.2 * sAvg); // the plate's thickness, seen on its front edge
    const w = 0.38 * pr * sAvg;
    c.save();
    c.beginPath();
    c.rect(0, pj.yTop + 4, g.W, g.L);
    c.clip();
    c.globalAlpha = cs.tableA;
    c.lineJoin = 'round';
    c.lineCap = 'round';
    const outline = (dy) => {
      c.beginPath();
      c.moveTo(tcorner[0].x, tcorner[0].y + dy);
      c.lineTo(tcorner[1].x, tcorner[1].y + dy);
      c.lineTo(tcorner[2].x, tcorner[2].y + dy);
      c.closePath();
    };
    const bars = (dy) => {
      c.beginPath();
      for (const [a0, b0] of ROW_BARS) {
        c.moveTo(tcell[a0].x, tcell[a0].y + dy);
        c.lineTo(tcell[b0].x, tcell[b0].y + dy);
      }
    };
    c.strokeStyle = T.lo;
    c.lineWidth = w;
    outline(dep);
    c.stroke();
    c.lineWidth = w * 0.55;
    bars(dep);
    c.stroke();
    c.strokeStyle = T.body;
    c.lineWidth = w;
    outline(0);
    c.stroke();
    c.lineWidth = w * 0.55;
    bars(0);
    c.stroke();
    c.strokeStyle = T.hi;
    c.globalAlpha = cs.tableA * 0.75;
    c.lineWidth = w * 0.22;
    outline(-w * 0.22);
    c.stroke();
    c.lineWidth = w * 0.14;
    bars(-w * 0.14);
    c.stroke();
    c.globalAlpha = cs.tableA;
    // the ten cells: rings of the pin's neck, each an ellipse of the view's ratio, scaled by its distance
    for (let i = 0; i < 10; i++) {
      const t = tcell[i];
      const R = 0.96 * pr * t.sc;
      const ry = R * t.e;
      const ir = 0.56 * pr * t.sc;
      const iry = ir * t.e;
      c.fillStyle = T.lo;
      c.beginPath();
      c.ellipse(t.x, t.y + dep, R, ry, 0, 0, TAU);
      c.fill();
      c.beginPath();
      c.ellipse(t.x, t.y, R, ry, 0, 0, TAU);
      c.ellipse(t.x, t.y, ir, iry, 0, 0, TAU);
      c.fillStyle = lin(c, 0, t.y - ry, 0, t.y + ry, [[0, T.hi], [0.35, T.body], [1, T.lo]]);
      c.fill('evenodd');
      c.strokeStyle = 'rgba(0,0,0,0.5)';
      c.lineWidth = 1;
      c.beginPath();
      c.ellipse(t.x, t.y, ir, iry, 0, 0, TAU);
      c.stroke();
    }
    // the grippers: a rubber collar closing on each standing pin's neck
    for (const p of held) {
      const i = p.id - 1;
      const t = i >= 0 && i < 10 ? tcell[i] : null;
      if (!t) continue;
      c.strokeStyle = T.grip;
      c.lineWidth = Math.max(1.6, 0.2 * pr * t.sc);
      c.beginPath();
      c.ellipse(t.x, t.y, 0.5 * pr * t.sc, 0.5 * pr * t.sc * t.e, 0, 0, TAU);
      c.stroke();
    }
    if (T.neon) {
      c.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 3; i++) {
        const a = tcorner[i];
        const b = tcorner[(i + 1) % 3];
        glowLine(c, a.x, a.y - w * 0.3, b.x, b.y - w * 0.3, T.neon, 1.1, 0.9 * cs.tableA);
      }
      for (let i = 0; i < 10; i++) {
        const t = tcell[i];
        c.strokeStyle = `rgba(56,240,255,${(0.7 * cs.tableA).toFixed(2)})`;
        c.lineWidth = 1.1;
        c.beginPath();
        c.ellipse(t.x, t.y, 0.96 * pr * t.sc, 0.96 * pr * t.sc * t.e, 0, 0, TAU);
        c.stroke();
      }
    }
    c.restore();
  }

  /** The scoreboard across the top of the far screen: the real scorer, upright and not warped, in its frame. */
  function drawScoreboard(c, model) {
    c.save();
    c.fillStyle = th.mask.body;
    c.fillRect(0, 0, g.W, pj.scoreH);
    if (scorer && model.scorer) {
      scoreRect.w = g.W;
      scoreRect.h = pj.scoreH;
      c.save();
      scorer.draw(c, scoreRect, model.scorer);
      c.restore();
    }
    if (maskFrame) c.drawImage(maskFrame.cv, 0, 0, maskFrame.cv.width, maskFrame.cv.height, 0, 0, g.W, maskFrame.cv.height / maskFrame.scale);
    c.restore();
  }

  // ------------------------------------------------------------ the entities pass

  function drawEntities(c, model, now) {
    if (pj.on) {
      drawEntitiesPersp(c, model, now);
      return;
    }
    entN = 0;
    computeCycle(model.cycle);
    collectPins(model);
    const ball = model.ball;
    let ballKey = 0;
    if (ball) {
      // a ball in the pit has left the deck: it is behind everything standing or lying on it
      const e = addEnt(1, ball.st === BALL.PIT ? ball.y - 30000 : ball.y);
      ballKey = e.key;
      e.p = ball;
    } else ballSt = null;
    if (cs.on && cs.barVis) {
      const e = addEnt(2, cs.barY + 20000 * (cs.barH > 0.3 ? 1 : 0) + 4);
      void e;
    }
    // held pins: their pose before shadows
    for (let i = 0; i < entN; i++) {
      const e = ents[i];
      if (e.kind !== 0) continue;
      e.dy = vy(e.y);
      e.dk = vk(e.y);
      liftedPose(e);
    }
    // sort far to near (insertion: at most a dozen)
    for (let i = 1; i < entN; i++) {
      const e = ents[i];
      let j = i - 1;
      while (j >= 0 && ents[j].key > e.key) {
        ents[j + 1] = ents[j];
        j--;
      }
      ents[j + 1] = e;
    }
    // shadows first, so no body is ever under another's shadow
    drawTableShadow(c);
    for (let i = 0; i < entN; i++) {
      const e = ents[i];
      if (e.kind === 0 && e.alpha > 0.05 && e.shadowA > 0) pinShadow(c, e);
    }
    if (ball) shadowOfBall(c, ball);
    // bodies
    for (let i = 0; i < entN; i++) {
      const e = ents[i];
      if (e.kind === 0) {
        if (e.alpha <= 0.01) continue;
        const by = e.z > 0 ? e.by : e.dy;
        if (e.z > 0.02) {
          // a pin on its way up goes into the machine behind the masking unit
          c.save();
          c.beginPath();
          c.rect(0, g.maskY + 4, g.W, g.L);
          c.clip();
          drawPin(c, e.x, by, e.lx, e.ly, e.k, e.dim, e.alpha, e.dk);
          c.restore();
        } else drawPin(c, e.x, by, e.lx, e.ly, e.k, e.dim, e.alpha, e.dk);
      } else if (e.kind === 1) drawPlayBall(c, e.p, now);
      else if (e.kind === 2) drawSweepBar(c, 1);
    }
    void ballKey;
    // the hand and the ball waiting at home
    drawHandBall(c, model, now);
  }

  function shadowOfBall(c, b) {
    const r = g.r;
    if (b.st === BALL.PIT) {
      const pr = clamp(b.t / DROP_S, 0, 1);
      ballShadow(c, b.x, vy(b.y), 0, (1 - pr) * 0.5, vk(b.y));
      return;
    }
    ballShadow(c, b.x, vy(b.y), 0, b.st === BALL.GUTTER ? 0.8 : 1, vk(b.y));
    void r;
  }

  function drawPlayBall(c, b, now) {
    const r = g.r;
    const ci = ballColorOf;
    if (!ballSt) ballSt = newOrient(b.x, b.y);
    rollOrient(ballSt, b.x, b.y, b.spin || 0);
    const cvs = ballRaster(ballSt, ci);
    const gy = vy(b.y); // where it touches the ground, as drawn
    const bt = ballTilt(b.y);
    let cy = gy - r * bt;
    let k = 1;
    let dim = 0;
    let alpha = 1;
    if (b.st === BALL.GUTTER) {
      // the ball sits low in the trough, in its shade
      cy = gy - r * bt * 0.45;
      dim = 0.38;
      k = 0.96;
    } else if (b.st === BALL.PIT) {
      // fallen off the back of the deck into the pit: lower, smaller, darker, and going under
      const pr = clamp(b.t / DROP_S, 0, 1);
      cy = gy - r * bt * (0.5 - 0.4 * pr) + 0.35 * r;
      k = 0.86 - 0.3 * pr;
      dim = 0.5 + 0.45 * pr;
      alpha = 1 - pr * pr;
    }
    c.save();
    if (alpha < 1) c.globalAlpha = alpha;
    drawBallSprite(c, cvs, b.x, cy, k);
    if (dim > 0.01) {
      c.globalAlpha = dim * alpha;
      c.fillStyle = '#05030a';
      c.beginPath();
      c.arc(b.x, cy, r * k * 0.99, 0, TAU);
      c.fill();
    }
    c.restore();
    void now;
  }

  let ballColorOf = 0;

  function drawHandBall(c, model, now) {
    const r = g.r;
    if (model.ball) return;
    const ci = model.ballColor || 0;
    const pose = poseOf(model, ci);
    if (model.hand) {
      const hx = model.hand.x;
      const hy = model.hand.y;
      // lifted off the lane under the finger: a softer, larger shadow below
      c.save();
      nearXf(c, hx, hy);
      ballShadow(c, hx, hy, 0.5, 0.9, 1);
      const off = r * ballTilt(hy) + r * 0.38;
      drawBallSprite(c, restBall(ci, pose), hx, hy - off, 1.05);
      c.restore();
      handBall = { ci, x: hx, y: hy, off, k: 1.05, frame: frameNo };
    } else if (model.placed || (model.placed === undefined && (model.canRoll || model.ballWaiting))) {
      // set down on the approach (the old callers: waiting at the home spot)
      const px = model.placed ? model.placed.x : g.homeX;
      const py = model.placed ? model.placed.y : g.homeY;
      const bob = 0.5 + 0.5 * Math.sin(now / 520);
      c.save();
      nearXf(c, px, py);
      ballShadow(c, px, py, 0, 1, 1);
      const off = r * nearTilt + bob * 1.2;
      drawBallSprite(c, restBall(ci, pose), px, py - off, 1);
      c.restore();
      handBall = { ci, x: px, y: py, off, k: 1, frame: frameNo };
    }
  }

  // ------------------------------------------------------------ backdrop: the room

  function bakeBackdrop(w, h) {
    const cv = makeCanvas(w, h);
    const c = cv.getContext('2d');
    const R = th.room;
    const u = Math.max(w, 400) / 820;
    c.fillStyle = R.a;
    c.fillRect(0, 0, w, h);
    const rs = rng(123 + look);
    if (look === 0) {
      // teal carpet with cream atomic starbursts and the odd red dot
      const cell = 118 * u * 0.9;
      for (let row = -1; row * cell * 0.5 < h + cell; row++) {
        for (let col = -1; col * cell < w + cell; col++) {
          const x = col * cell + (row & 1 ? cell / 2 : 0);
          const y = row * cell * 0.5;
          c.strokeStyle = rgba(hex(R.c), 0.5);
          c.lineWidth = 2 * u;
          c.lineCap = 'round';
          const L = cell * 0.2;
          for (let k = 0; k < 4; k++) {
            const a = (k / 4) * Math.PI + (row & 1 ? 0.0 : Math.PI / 8);
            c.beginPath();
            c.moveTo(x - Math.cos(a) * L, y - Math.sin(a) * L);
            c.lineTo(x + Math.cos(a) * L, y + Math.sin(a) * L);
            c.stroke();
          }
          c.fillStyle = rgba(hex(R.c), 0.55);
          c.beginPath();
          c.arc(x, y, 3.4 * u, 0, TAU);
          c.fill();
          c.fillStyle = rgba(hex(row & 1 ? R.d : R.e), 0.6);
          for (let k = 0; k < 4; k++) {
            const a = (k / 4) * TAU + Math.PI / 4;
            c.beginPath();
            c.arc(x + Math.cos(a) * L * 1.35, y + Math.sin(a) * L * 1.35, 2.2 * u, 0, TAU);
            c.fill();
          }
        }
      }
    } else if (look === 1) {
      // shag in harvest colours: big rings and stripes
      const cell = 170 * u;
      for (let row = -1; row * cell < h + cell; row++) {
        for (let col = -1; col * cell < w + cell; col++) {
          const x = col * cell + (row & 1 ? cell / 2 : 0);
          const y = row * cell * 0.86;
          const cols = [R.c, R.d, R.e, R.b];
          for (let k = 0; k < 4; k++) {
            c.strokeStyle = rgba(hex(cols[k]), 0.55);
            c.lineWidth = 7 * u;
            c.beginPath();
            c.arc(x, y, (62 - k * 14) * u, 0, TAU);
            c.stroke();
          }
        }
      }
    } else {
      // black-light carpet: neon confetti
      const cols = [R.c, R.d, R.e, '#9a5cff', '#ff8a1c', '#ffe424'];
      for (let i = 0; i < 280 * u * u + 90; i++) {
        const x = rs() * w;
        const y = rs() * h;
        const col = hex(cols[Math.floor(rs() * cols.length)]);
        const s = (5 + rs() * 12) * u;
        c.fillStyle = rgba(col, 0.5);
        c.strokeStyle = rgba(col, 0.55);
        c.lineWidth = 2.2 * u;
        const kind = Math.floor(rs() * 4);
        c.beginPath();
        if (kind === 0) {
          c.moveTo(x, y - s);
          c.lineTo(x + s, y + s * 0.8);
          c.lineTo(x - s, y + s * 0.8);
          c.closePath();
          c.fill();
        } else if (kind === 1) {
          c.arc(x, y, s * 0.55, 0, TAU);
          c.stroke();
        } else if (kind === 2) {
          c.moveTo(x - s, y);
          c.quadraticCurveTo(x - s * 0.5, y - s, x, y);
          c.quadraticCurveTo(x + s * 0.5, y + s, x + s, y);
          c.stroke();
        } else {
          c.fillRect(x - s * 0.3, y - s * 0.3, s * 0.6, s * 0.6);
        }
      }
    }
    // wear and fibres
    for (let i = 0; i < 9000 * u; i++) {
      const x = rs() * w;
      const y = rs() * h;
      c.fillStyle = rs() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.12)';
      c.fillRect(x, y, 1.6 * u, 1.6 * u);
    }
    // the room is lit near the middle and dark at the edges
    const vg = c.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.hypot(w, h) * 0.62);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, look === 2 ? 'rgba(0,0,6,0.72)' : 'rgba(10,4,0,0.62)');
    c.fillStyle = vg;
    c.fillRect(0, 0, w, h);
    return cv;
  }

  // ------------------------------------------------------------ the view

  function prepare(ctx) {
    ensureScale(ctx);
    ensureSprites(ctx);
    ensureWoods();
    if (!maskFrame) maskFrame = bakeMaskFrame(pj.on ? pj.scoreH : g.maskY);
  }

  const view = {
    /**
     * New geometry or tuning (also when only `tuning.look` changed): drops what is cached when anything
     * that shapes it changed.
     * @param {object} geo
     * @param {object} tuning
     */
    setGeo(geo, tuning) {
      const oldLook = look;
      setup(geo, tuning);
      const s = signature();
      if (s === sig) return;
      sig = s;
      dropStatics();
      dropSprites();
      woods = null;
      ballSt = null;
      retSt = null;
      void oldLook;
    },

    /**
     * The lane, pins, ball and machinery. The lane transform is already applied.
     * @param {CanvasRenderingContext2D} ctx
     * @param {object} model see CONTRACT-bowling.md section 9
     */
    draw(ctx, model) {
      if (clamp(Math.round(tn.look || 0), 0, 2) !== look) view.setGeo(g, tn);
      if (!sig) sig = signature();
      prepare(ctx);
      const now = model.nowMs || 0;
      ballColorOf = model.ballColor || 0;
      frameNo++;
      if (pin3) pin3.beginFrame(); // (the pins' sprite budget is per frame)
      ctx.save();
      drawStatic(ctx);
      drawGutterLights(ctx, now);
      drawLamps(ctx, model, now);
      drawRack(ctx, model, now);
      drawReturning(ctx, model, now);
      drawEntities(ctx, model, now);
      drawTable(ctx, model);
      // the masking unit overhangs the pit: it is painted after everything that stands or rolls in it
      drawMaskUnit(ctx, model);
      drawHint(ctx, model, now);
      if (scorer && model.call && !model.callOverlay && typeof scorer.drawCall === 'function') {
        // (in perspective the lane's pins stand further down: the panel sits clear below them)
        const rect = { x: g.W * 0.05, y: g.H * (pj.on ? 0.72 : 0.68) - g.H * 0.15, w: g.W * 0.9, h: g.H * 0.3 };
        ctx.save();
        if (model.callFlip) {
          ctx.translate(rect.x + rect.w / 2, rect.y + rect.h / 2);
          ctx.rotate(Math.PI);
          ctx.translate(-(rect.x + rect.w / 2), -(rect.y + rect.h / 2));
        }
        scorer.drawCall(ctx, rect, { kind: model.call.kind, t: model.call.t, look, nowMs: now });
        ctx.restore();
      }
      ctx.restore();
    },

    /**
     * The strike / spare / gutter call for one reader, in screen space (contract 17.3). The caller has reset the
     * transform to canvas pixels (as for drawBackdrop). Same panel art and animation per look as the in-lane call.
     * @param {CanvasRenderingContext2D} ctx
     * @param {number} cx centre x, canvas px
     * @param {number} cy centre y, canvas px
     * @param {number} width the panel's width, canvas px (300 and up looks complete)
     * @param {boolean} turned true: rotated 180 degrees about its centre (for the reader across the table)
     * @param {{kind:string,t:number}} call t in ms since the call started
     * @returns {number} the panel's height, canvas px
     */
    drawCallAt(ctx, cx, cy, width, turned, call) {
      const w = Math.max(1, Number(width) || 0);
      const h = w * CALL_ASPECT;
      if (!scorer || !call || typeof scorer.drawCall !== 'function' || !(cx === cx) || !(cy === cy)) return h;
      if (clamp(Math.round(tn.look || 0), 0, 2) !== look) view.setGeo(g, tn);
      ctx.save();
      ctx.translate(cx, cy);
      if (turned) ctx.rotate(Math.PI);
      // the scorer centres a panel of 0.92 of the rect's width, or 1.9 times its height, whichever is less
      const rect = { x: -w / 1.84, y: -w / 3.8, w: w / 0.92, h: w / 1.9 };
      scorer.drawCall(ctx, rect, { kind: call.kind, t: call.t, look, nowMs: call.nowMs || call.t || 0 });
      ctx.restore();
      return h;
    },

    /**
     * The room around the lane. Identity transform, device pixels.
     * @param {CanvasRenderingContext2D} ctx
     * @param {number} wPx canvas width in device pixels
     * @param {number} hPx canvas height in device pixels
     */
    drawBackdrop(ctx, wPx, hPx) {
      const w = Math.max(1, Math.round(wPx));
      const h = Math.max(1, Math.round(hPx));
      const key = `${w}x${h}x${look}`;
      if (!backdrop || backdrop.key !== key) {
        if (backdrop) dropCanvas(backdrop.cv);
        backdrop = { key, cv: bakeBackdrop(w, h) };
      }
      ctx.drawImage(backdrop.cv, 0, 0, w, h);
    },

    /**
     * The seam target, in room coordinates (the caller has applied the room transform): a ring and a
     * cross on the seam. Same signature and geometry as the shuffleboard's and the alley's.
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
     * Bake what the next frames need at the pixel scale of `ctx` (its current transform), so the first
     * frame in play does not stutter. Optional.
     * @param {CanvasRenderingContext2D} ctx
     */
    warm(ctx) {
      prepare(ctx);
      for (let i = 0; i < 6; i++) ballTex(i);
      for (let i = 0; i < 6; i++) restBall(i, i);
      const n = Math.ceil(g.L / bandHeight());
      const yMin = pj.on ? g.H + g.G : 0;
      for (let i = 0; i < n && !pj.nl; i++) {
        if (pj.on && (i + 1) * bandHeight() + BAND_OVERLAP <= yMin) continue;
        if (!bands[i] && bandVisible(ctx, Math.max(i * bandHeight(), yMin), (i + 1) * bandHeight())) bands[i] = bakeBand(i);
      }
      if (pj.on && !persp && bandVisible(ctx, 0, g.H)) persp = bakePersp();
      if (pj.nl && !near && bandVisible(ctx, yMin, g.L)) near = bakeNear();
    },

    /** Free every cached bitmap. The view bakes again if it is drawn after this. */
    dispose() {
      dropStatics();
      dropSprites();
      woods = null;
      if (backdrop) dropCanvas(backdrop.cv);
      backdrop = null;
      ballSt = null;
      retSt = null;
      sig = '';
      if (!givenScorer && scorer && typeof scorer.dispose === 'function') scorer.dispose();
    },

    /** Numbers for the art page. */
    info() {
      return {
        builds,
        lastBuildMs,
        bakeScale: bs,
        bands: bands.map((b) => (b ? [b.cv.width, b.cv.height] : null)),
        persp: persp ? [persp.cv.width, persp.cv.height] : null,
        near: near ? [near.cv.width, near.cv.height] : null,
        scoreFramePx: maskFrame ? [maskFrame.cv.width, maskFrame.cv.height] : null,
        pinSpritePx: pinSpr ? [pinSpr.w, pinSpr.h] : null,
        ballRadiusPx: balls ? balls.rpx : null,
        look,
      };
    },
  };
  // Dev pages only (dev/bowling-perspective.js): the real pin and ball sprites at a position and scale
  // of the caller's choosing. The game does not use it.
  view.dev = {
    /**
     * New sprites of resting pins built per frame (default 2: a pin over budget is drawn as a moving one this
     * frame and has its turn on a later one). 0 builds them all at once, for a still picture.
     */
    budget(n) {
      pinBudget = Math.max(0, n | 0);
      if (pin3) pin3.setBudget(pinBudget);
    },
    /** How many pins the last frame drew cheaply for want of budget (0 when a picture is complete). */
    deferred() {
      return pin3 ? pin3.deferred() : 0;
    },
    /** Bake sprites at the scale of ctx's transform (call with the transform the drawing will use). */
    prepare,
    /** A pin along the axis (ax, ay) from its base, size k about the base, dim 0..1 toward the pit's dark. */
    drawPinAxis,
    /** A soft shadow blob (the view's own) centred at (x, y), radii rx, ry, alpha a. */
    shade,
    /** A fresh ball orientation, and the roll of it from one lane position to the next. */
    newOrient,
    rollOrient,
    /** The ball of colour ci in orientation st, centred at (cx, cy), size scale (1 = geo.r). */
    drawBall(c, st, ci, cx, cy, scale) {
      drawBallSprite(c, ballRaster(st, ci), cx, cy, scale);
    },
    /** A resting ball of colour ci (pose 0..3), same sizing. */
    drawRestBall(c, ci, pose, cx, cy, scale) {
      drawBallSprite(c, restBall(ci, pose), cx, cy, scale);
    },
  };
  return view;
}
