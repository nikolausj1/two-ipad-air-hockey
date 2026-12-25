// Shuffleboard view, "Walnut Bar". Draws in lane coordinates; the caller has
// already applied lane.applyLaneTransform. See CONTRACT 7, 14, 19 and 20.
//
// The table (rail, felt, butcher-block walnut, lacquer, paint) is painted once
// into an offscreen canvas and blitted with one drawImage per frame. Pucks are
// pre-rendered sprites. Every random choice comes from a seeded generator, so
// both iPads show the same grain and a rebuild never changes the wood.
//
// The Cosmic scene (the tuning's `scene` 1) has its own table, pucks, marks and moving sky in cosmic-table.js,
// loaded the first time it is drawn; until it arrives a plain dark table shows. Classic never asks for it.

import { ST, FALL_S } from './sim.js';
import { PALETTE, PUCK, INK, FONT } from './theme.js';

export const GHOST_MS = 500;

let cosmicMod = null; // cosmic-table.js, once loaded
let cosmicLoad = null; // its fetch
let cosmicBroken = false; // it would not load here: Classic
function loadCosmic() {
  if (!cosmicLoad) {
    cosmicLoad = import('./cosmic-table.js').then(
      (m) => { cosmicMod = m; },
      (err) => { console.error(err); cosmicBroken = true; },
    );
  }
}

const TAU = Math.PI * 2;
const MAX_PIXELS = 6e6; // cap for the offscreen table
export const RAIL_FRAC = 0.045; // rail width / W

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

/** Mix colour `a` (hex or [r,g,b]) toward `b` by t; returns [r,g,b]. */
function mixRgb(a, b, t) {
  const A = typeof a === 'string' ? hex(a) : a;
  const B = typeof b === 'string' ? hex(b) : b;
  return [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t];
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
  c.beginPath();
  c.moveTo(x + r, y);
  c.lineTo(x + w - r, y);
  c.arcTo(x + w, y, x + w, y + r, r);
  c.lineTo(x + w, y + h - r);
  c.arcTo(x + w, y + h, x + w - r, y + h, r);
  c.lineTo(x + r, y + h);
  c.arcTo(x, y + h, x, y + h - r, r);
  c.lineTo(x, y + r);
  c.arcTo(x, y, x + r, y, r);
  c.closePath();
}

/** A soft elliptical glow: radial gradient squashed by (sx, sy). */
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

// ---------------------------------------------------------------- the table

const STRIP_TONES = ['#6b3f24', '#74452a', '#5f3822', '#7b4b2d', '#68402a', '#6f4126', '#5a3520', '#80512f', '#66391f'];

/** One strip of the butcher block, in lane coordinates, strokes in lane units. */
function paintStrip(c, rng, xa, xb, ya, yb, base, px) {
  const w = xb - xa;
  const h = yb - ya;
  const baseRgb = hex(base);
  c.save();
  c.beginPath();
  c.rect(xa, ya, w, h);
  c.clip();
  c.fillStyle = base;
  c.fillRect(xa, ya, w, h);

  // Slow tone change along the strip.
  const tone = c.createLinearGradient(0, ya, 0, yb);
  const stops = 9;
  for (let i = 0; i <= stops; i++) {
    const d = rng() < 0.5;
    tone.addColorStop(i / stops, d ? `rgba(20,8,2,${0.08 + rng() * 0.22})` : `rgba(215,150,95,${0.04 + rng() * 0.13})`);
  }
  c.fillStyle = tone;
  c.fillRect(xa, ya, w, h);

  // Blotches: soft, stretched along the grain.
  const nBlot = Math.round(h / 90);
  for (let i = 0; i < nBlot; i++) {
    const cx = xa + rng() * w;
    const cy = ya + rng() * h;
    const dark = rng() < 0.55;
    glow(c, cx, cy, w * (0.35 + rng() * 0.5), 30 + rng() * 120, dark ? [22, 8, 2] : [200, 140, 90], dark ? 0.09 + rng() * 0.16 : 0.05 + rng() * 0.1);
  }

  // Long grain strokes. Neighbours share a phase that moves with x, so the lines flow together.
  const flowP = rng() * TAU;
  const flowA = 2 + rng() * 3.2;
  const flowF = 0.004 + rng() * 0.006;
  const grain = (count, lwMin, lwMax, darkA, lightA, lenMin, lenMax) => {
    for (let i = 0; i < count; i++) {
      const x = xa + rng() * w;
      const len = lenMin + rng() * (lenMax - lenMin);
      const y1 = ya - 30 + rng() * (h + 60 - len * 0.4);
      const dark = rng() < 0.68;
      const a = dark ? darkA[0] + rng() * (darkA[1] - darkA[0]) : lightA[0] + rng() * (lightA[1] - lightA[0]);
      c.strokeStyle = dark ? `rgba(24,9,3,${a})` : `rgba(205,148,96,${a})`;
      c.lineWidth = (lwMin + rng() * (lwMax - lwMin)) / px;
      const p2 = rng() * TAU;
      const f2 = 0.012 + rng() * 0.02;
      const a2 = 0.5 + rng() * 1.6;
      c.beginPath();
      const step = 22;
      for (let y = y1; y <= y1 + len; y += step) {
        const xx = x + flowA * Math.sin(y * flowF + flowP + x * 0.02) + a2 * Math.sin(y * f2 + p2);
        if (y === y1) c.moveTo(xx, y);
        else c.lineTo(xx, y);
      }
      c.stroke();
    }
  };
  grain(Math.round(w * 0.3), 1.8, 3.6, [0.05, 0.14], [0.03, 0.08], 400, 1800);
  grain(Math.round(w * 2.4), 0.6, 1.8, [0.1, 0.34], [0.05, 0.15], 260, 1500);
  grain(Math.round(w * 3.6), 0.4, 0.9, [0.06, 0.18], [0.03, 0.09], 120, 700);

  // Cathedral grain: nested pointed arches, as in a plain-sawn board.
  const nArch = rng() < 0.92 ? 1 + Math.floor(rng() * 2) : 0;
  for (let a = 0; a < nArch; a++) {
    const cx = xa + w * (0.25 + rng() * 0.5);
    const apex = ya + 150 + rng() * (h - 450);
    const rungs = 6 + Math.floor(rng() * 5);
    const gap = 4.2 + rng() * 3.2;
    const tall = 160 + rng() * 140;
    for (let i = 1; i <= rungs; i++) {
      const rx = i * gap;
      const ry = tall + i * gap * 5;
      const mirrorUp = a % 2 === 1; // some point the other way
      c.strokeStyle = i % 3 === 0 ? 'rgba(210,150,98,0.13)' : `rgba(22,8,2,${0.14 + rng() * 0.16})`;
      c.lineWidth = (0.9 + rng() * 1.1) / px;
      c.beginPath();
      for (let k = 0; k <= 40; k++) {
        const t = k / 40;
        const wd = rx * Math.pow(t, 0.55);
        const yy = mirrorUp ? apex - t * ry : apex + t * ry;
        if (k === 0) c.moveTo(cx - wd, yy);
        else c.lineTo(cx - wd, yy);
      }
      for (let k = 0; k <= 40; k++) {
        const t = k / 40;
        const wd = rx * Math.pow(t, 0.55);
        const yy = mirrorUp ? apex - t * ry : apex + t * ry;
        if (k === 0) c.moveTo(cx + wd, yy);
        else c.lineTo(cx + wd, yy);
      }
      c.stroke();
    }
  }

  // Pores: tiny dark dashes along the grain.
  c.fillStyle = 'rgba(14,5,1,0.26)';
  c.beginPath();
  const nPore = Math.round(w * h * 0.0065);
  for (let i = 0; i < nPore; i++) {
    c.rect(xa + rng() * w, ya + rng() * h, 0.9 / px, (2 + rng() * 7));
  }
  c.fill();
  c.fillStyle = 'rgba(200,140,90,0.09)';
  c.beginPath();
  for (let i = 0; i < nPore * 0.5; i++) {
    c.rect(xa + rng() * w, ya + rng() * h, 0.6 / px, (2 + rng() * 5));
  }
  c.fill();
  c.restore();
  return baseRgb;
}

function paintKnot(c, rng, cx, cy, r, px) {
  // Grain bends around it: a few stretched rings, then a dark eye.
  for (let i = 5; i >= 1; i--) {
    c.strokeStyle = `rgba(20,7,2,${0.08 + (6 - i) * 0.04})`;
    c.lineWidth = 1 / px;
    c.beginPath();
    c.ellipse(cx, cy, r * (0.9 + i * 0.55), r * (1.8 + i * 1.9), 0, 0, TAU);
    c.stroke();
  }
  glow(c, cx, cy, r * 1.6, r * 2.6, [24, 8, 2], 0.5);
  c.fillStyle = 'rgba(16,5,1,0.78)';
  c.beginPath();
  c.ellipse(cx, cy, r * 0.62, r * 1.05, 0, 0, TAU);
  c.fill();
  c.strokeStyle = 'rgba(190,130,80,0.25)';
  c.lineWidth = 0.8 / px;
  c.beginPath();
  c.ellipse(cx + 0.2, cy + 0.3, r * 0.62, r * 1.05, 0, 0.2, 1.6);
  c.stroke();
}

/** Felt: per-pixel fibre noise into the given rectangle (lane units). */
function paintFelt(c, rng, x, y, w, h, px) {
  const iw = Math.max(1, Math.ceil(w * px));
  const ih = Math.max(1, Math.ceil(h * px));
  const t = makeCanvas(iw, ih);
  const tc = t.getContext('2d');
  const img = tc.createImageData(iw, ih);
  const d = img.data;
  const base = hex(PALETTE.felt);
  const col = new Float32Array(iw);
  for (let i = 0; i < iw; i++) col[i] = (rng() - 0.5) * 0.12;
  const bw = 3;
  const bh = 4;
  const bnw = Math.ceil(iw / bw) + 1;
  const blocks = new Float32Array(bnw * (Math.ceil(ih / bh) + 1));
  for (let i = 0; i < blocks.length; i++) blocks[i] = (rng() - 0.5) * 0.16;
  let p = 0;
  for (let j = 0; j < ih; j++) {
    const brow = Math.floor(j / bh) * bnw;
    for (let i = 0; i < iw; i++) {
      let v = 1 + (rng() - 0.5) * 0.2 + col[i] + blocks[brow + Math.floor(i / bw)];
      let lift = 0;
      if (rng() < 0.012) lift = 26;
      d[p] = base[0] * v + lift * 0.8;
      d[p + 1] = base[1] * v + lift;
      d[p + 2] = base[2] * v + lift * 0.5;
      d[p + 3] = 255;
      p += 4;
    }
  }
  tc.putImageData(img, 0, 0);
  c.drawImage(t, x, y, iw / px, ih / px);
  // Loose fibres.
  const n = Math.round(w * h * 0.012);
  c.lineWidth = 0.6 / px;
  for (let i = 0; i < n; i++) {
    const fx = x + rng() * w;
    const fy = y + rng() * h;
    const ang = rng() * TAU;
    const ln = 2 + rng() * 5;
    c.strokeStyle = rng() < 0.5 ? 'rgba(120,190,140,0.07)' : 'rgba(5,25,14,0.12)';
    c.beginPath();
    c.moveTo(fx, fy);
    c.lineTo(fx + Math.cos(ang) * ln, fy + Math.sin(ang) * ln);
    c.stroke();
  }
}

/** Paint on the wood: drawn on a scratch layer, worn with destination-out, then laid down. */
function paintLayer(c, rng, x, y, w, h, px, draw, wearPerArea) {
  const iw = Math.ceil(w * px);
  const ih = Math.ceil(h * px);
  const t = makeCanvas(iw, ih);
  const tc = t.getContext('2d');
  tc.scale(iw / w, ih / h);
  draw(tc, w, h);
  tc.globalCompositeOperation = 'destination-out';
  const nSpeck = Math.round(w * h * wearPerArea);
  for (let i = 0; i < nSpeck; i++) {
    const big = rng() < 0.08;
    tc.fillStyle = `rgba(0,0,0,${0.25 + rng() * 0.6})`;
    const sw = (big ? 1.5 + rng() * 3 : 0.4 + rng() * 1.1);
    tc.fillRect(rng() * w, rng() * h, sw, sw * (0.6 + rng() * 1.2));
  }
  // The grain shows through as fine lengthwise scratches (lane y is the grain direction).
  const nGr = Math.round(w * 0.9);
  tc.lineWidth = 0.5;
  for (let i = 0; i < nGr; i++) {
    tc.strokeStyle = `rgba(0,0,0,${0.12 + rng() * 0.3})`;
    const gx = rng() * w;
    const gy = rng() * h * 0.5;
    tc.beginPath();
    tc.moveTo(gx, gy);
    tc.lineTo(gx + (rng() - 0.5) * 0.8, gy + h * (0.3 + rng() * 0.7));
    tc.stroke();
  }
  c.drawImage(t, x, y, w, h);
}

const CREAM_RGB = hex('#f3e6c8');
// Hoefler Text draws a 1 that looks like a capital I; the numerals need a plain lining 1.
const NUMERAL_FONT = `Baskerville, "Baskerville Old Face", Georgia, ${FONT.serif}`;

function paintCreamLine(c, rng, x0, x1, yc, thick, px) {
  const pad = 1.5;
  paintLayer(
    c, rng, x0, yc - thick / 2 - pad, x1 - x0, thick + pad * 2, px,
    (tc, w) => {
      // Slightly uneven edge and opacity: a stencil laid with a roller.
      for (let x = 0; x < w; x += 5) {
        const j = (rng() - 0.5) * 0.35;
        tc.fillStyle = rgba(CREAM_RGB, 0.8 + rng() * 0.14);
        tc.fillRect(x, pad + j, 5.4, thick + (rng() - 0.5) * 0.3);
      }
    },
    0.05,
  );
}

function paintNumeral(c, rng, text, cx, cy, size, px) {
  const bw = size * (text.length * 0.62 + 0.4);
  const bh = size * 1.25;
  paintLayer(
    c, rng, cx - bw / 2, cy - bh / 2, bw, bh, px,
    (tc, w, h) => {
      tc.font = `bold ${size}px ${NUMERAL_FONT}`;
      tc.textAlign = 'center';
      tc.textBaseline = 'middle';
      tc.fillStyle = rgba(CREAM_RGB, 0.86);
      tc.fillText(text, w / 2, h / 2 + size * 0.04);
    },
    0.012,
  );
}

function paintBrassBar(c, rng, x0, x1, yc, thick) {
  const y = yc - thick / 2;
  // Groove it sits in.
  c.fillStyle = 'rgba(12,4,1,0.75)';
  c.fillRect(x0, y - 1.4, x1 - x0, thick + 2.8);
  const gr = c.createLinearGradient(0, y, 0, y + thick);
  gr.addColorStop(0, PALETTE.brassDark);
  gr.addColorStop(0.2, PALETTE.brassLight);
  gr.addColorStop(0.55, PALETTE.brass);
  gr.addColorStop(1, PALETTE.brassDark);
  c.fillStyle = gr;
  c.fillRect(x0, y, x1 - x0, thick);
  // Brushed scratches.
  c.lineWidth = 0.4;
  for (let i = 0; i < (x1 - x0) * 0.25; i++) {
    c.strokeStyle = rng() < 0.5 ? 'rgba(255,240,190,0.25)' : 'rgba(80,50,10,0.3)';
    const sx = x0 + rng() * (x1 - x0);
    const sy = y + rng() * thick;
    c.beginPath();
    c.moveTo(sx, sy);
    c.lineTo(sx + 2 + rng() * 10, sy);
    c.stroke();
  }
}

function brassLine(c, x0, y0, x1, y1, w, vertical) {
  const gr = vertical ? c.createLinearGradient(x0 - w / 2, 0, x0 + w / 2, 0) : c.createLinearGradient(0, y0 - w / 2, 0, y0 + w / 2);
  gr.addColorStop(0, PALETTE.brassDark);
  gr.addColorStop(0.5, PALETTE.brassLight);
  gr.addColorStop(1, PALETTE.brassDark);
  c.strokeStyle = gr;
  c.lineWidth = w;
  c.beginPath();
  c.moveTo(x0, y0);
  c.lineTo(x1, y1);
  c.stroke();
}

function paintRail(c, rng, g, rw, px) {
  const W = g.W;
  const L = g.L;
  const rr = rw * 0.95;
  const ox = -rw;
  const oy = -rw;
  const ow = W + rw * 2;
  const oh = L + rw * 2;

  // Cabinet shadow on the room floor.
  c.save();
  c.shadowColor = 'rgba(0,0,0,0.75)';
  c.shadowBlur = rw * 0.55 * px;
  c.shadowOffsetX = 0;
  c.shadowOffsetY = 0;
  c.fillStyle = '#000';
  roundRectPath(c, ox, oy, ow, oh, rr);
  c.fill();
  c.restore();

  const pieces = [
    { poly: [[ox, oy], [ox + ow, oy], [W, 0], [0, 0]], horiz: true, edge: 'top' },
    { poly: [[ox, oy + oh], [ox + ow, oy + oh], [W, L], [0, L]], horiz: true, edge: 'bottom' },
    { poly: [[ox, oy], [0, 0], [0, L], [ox, oy + oh]], horiz: false, edge: 'left' },
    { poly: [[ox + ow, oy], [W, 0], [W, L], [ox + ow, oy + oh]], horiz: false, edge: 'right' },
  ];
  for (const pc of pieces) {
    c.save();
    roundRectPath(c, ox, oy, ow, oh, rr);
    c.clip();
    c.beginPath();
    c.moveTo(pc.poly[0][0], pc.poly[0][1]);
    for (let i = 1; i < pc.poly.length; i++) c.lineTo(pc.poly[i][0], pc.poly[i][1]);
    c.closePath();
    c.clip();
    // Profile across the rail: rounded over at the outside, shadowed against the lane.
    let gr;
    if (pc.edge === 'top') gr = c.createLinearGradient(0, oy, 0, 0);
    else if (pc.edge === 'bottom') gr = c.createLinearGradient(0, oy + oh, 0, L);
    else if (pc.edge === 'left') gr = c.createLinearGradient(ox, 0, 0, 0);
    else gr = c.createLinearGradient(ox + ow, 0, W, 0);
    gr.addColorStop(0, '#2a160d');
    gr.addColorStop(0.18, '#4b2a18');
    gr.addColorStop(0.5, '#3d2213');
    gr.addColorStop(0.88, '#2c180e');
    gr.addColorStop(1, '#190c06');
    c.fillStyle = gr;
    c.fillRect(ox - 2, oy - 2, ow + 4, oh + 4);
    // Grain along the rail.
    const n = Math.round(rw * 7);
    for (let i = 0; i < n; i++) {
      const t = rng();
      const dark = rng() < 0.7;
      c.strokeStyle = dark ? `rgba(12,4,1,${0.1 + rng() * 0.22})` : `rgba(190,130,85,${0.04 + rng() * 0.07})`;
      c.lineWidth = (0.5 + rng() * 1.1) / px;
      c.beginPath();
      const wob = rng() * TAU;
      if (pc.horiz) {
        const yy = pc.edge === 'top' ? oy + t * rw : L + t * rw;
        for (let x = ox; x <= ox + ow; x += 30) {
          const yv = yy + Math.sin(x * 0.01 + wob) * 0.8;
          if (x === ox) c.moveTo(x, yv);
          else c.lineTo(x, yv);
        }
      } else {
        const xx = pc.edge === 'left' ? ox + t * rw : W + t * rw;
        for (let y = oy; y <= oy + oh; y += 30) {
          const xv = xx + Math.sin(y * 0.01 + wob) * 0.8;
          if (y === oy) c.moveTo(xv, y);
          else c.lineTo(xv, y);
        }
      }
      c.stroke();
    }
    c.restore();
  }
  // Mitre joints.
  c.strokeStyle = 'rgba(8,3,1,0.7)';
  c.lineWidth = 1.2 / px;
  c.beginPath();
  c.moveTo(ox + rr * 0.3, oy + rr * 0.3);
  c.lineTo(0, 0);
  c.moveTo(ox + ow - rr * 0.3, oy + rr * 0.3);
  c.lineTo(W, 0);
  c.moveTo(ox + rr * 0.3, oy + oh - rr * 0.3);
  c.lineTo(0, L);
  c.moveTo(ox + ow - rr * 0.3, oy + oh - rr * 0.3);
  c.lineTo(W, L);
  c.stroke();

  // Brass inlay line, a little in from the outer edge.
  const ins = rw * 0.38;
  c.save();
  c.strokeStyle = 'rgba(8,3,1,0.7)';
  c.lineWidth = rw * 0.1;
  roundRectPath(c, ox + ins, oy + ins, ow - ins * 2, oh - ins * 2, rr * 0.55);
  c.stroke();
  c.strokeStyle = PALETTE.brass;
  c.lineWidth = Math.max(1.6 / px, rw * 0.045);
  roundRectPath(c, ox + ins, oy + ins, ow - ins * 2, oh - ins * 2, rr * 0.55);
  c.stroke();
  c.strokeStyle = 'rgba(255,236,170,0.35)';
  c.lineWidth = Math.max(0.7 / px, rw * 0.016);
  roundRectPath(c, ox + ins - rw * 0.01, oy + ins - rw * 0.01, ow - ins * 2, oh - ins * 2, rr * 0.55);
  c.stroke();
  c.restore();

  // Soft edge highlight on the rounded-over outside.
  c.strokeStyle = 'rgba(255,205,150,0.2)';
  c.lineWidth = 1.5 / px;
  roundRectPath(c, ox + 0.8 / px, oy + 0.8 / px, ow - 1.6 / px, oh - 1.6 / px, rr);
  c.stroke();
  c.strokeStyle = 'rgba(0,0,0,0.6)';
  c.lineWidth = 1.2 / px;
  roundRectPath(c, ox, oy, ow, oh, rr);
  c.stroke();
}

/**
 * Bake the whole static table into a canvas. Returns { canvas, margin, scale }.
 * @param {object} g geometry
 * @param {number} want pixels per lane unit asked for
 */
export function bakeTable(g, want, opts) {
  const rw = g.W * RAIL_FRAC;
  const margin = rw * 1.6;
  const wl = g.W + margin * 2;
  const hl = g.L + margin * 2;
  let s = Math.min(want, Math.sqrt(MAX_PIXELS / (wl * hl)));
  // opts.wantY (the 3D long table): a different scale along the table, so a long table keeps its width's detail
  let sy = s;
  if (opts && typeof opts.wantY === 'number') {
    sy = opts.wantY;
    const over = Math.sqrt((wl * want * hl * sy) / MAX_PIXELS);
    s = over > 1 ? want / over : want;
    if (over > 1) sy /= over;
  }
  const canvas = makeCanvas(wl * s, hl * sy);
  const c = canvas.getContext('2d');
  c.scale(canvas.width / wl, canvas.height / hl);
  c.translate(margin, margin);
  const px = Math.min(s, sy);

  // ---- rail
  paintRail(c, makeRng(101), g, rw, px);

  // ---- felt: whole lane, noise only where the board will not cover it
  c.fillStyle = PALETTE.felt;
  c.fillRect(0, 0, g.W, g.L);
  const fr = makeRng(202);
  paintFelt(c, fr, 0, 0, g.x0 + 2, g.L, px);
  paintFelt(c, fr, g.x1 - 2, 0, g.W - g.x1 + 2, g.L, px);
  paintFelt(c, fr, g.x0, 0, g.x1 - g.x0, g.y0 + 2, px);
  paintFelt(c, fr, g.x0, g.y1 - 2, g.x1 - g.x0, g.L - g.y1 + 2, px);

  // Darker toward the rail.
  const lip = Math.max(14, rw * 0.9);
  const edges = [
    [0, 0, lip, g.L, 0, 0, lip, 0],
    [g.W - lip, 0, lip, g.L, g.W, 0, g.W - lip, 0],
    [0, 0, g.W, lip, 0, 0, 0, lip],
    [0, g.L - lip, g.W, lip, 0, g.L, 0, g.L - lip],
  ];
  for (const e of edges) {
    const gr = c.createLinearGradient(e[4], e[5], e[6], e[7]);
    gr.addColorStop(0, 'rgba(4,20,12,0.7)');
    gr.addColorStop(1, 'rgba(4,20,12,0)');
    c.fillStyle = gr;
    c.fillRect(e[0], e[1], e[2], e[3]);
  }

  // The board's shadow onto the felt.
  const bx = g.x0;
  const by = g.y0;
  const bw = g.x1 - g.x0;
  const bh = g.y1 - g.y0;
  c.save();
  c.beginPath();
  c.rect(0, 0, g.W, g.L);
  c.clip();
  c.shadowColor = 'rgba(0,10,5,0.85)';
  c.shadowBlur = Math.max(10, g.W * 0.018) * px;
  c.fillStyle = '#000';
  c.fillRect(bx, by, bw, bh);
  c.restore();
  // Dark felt right under the board edge.
  c.fillStyle = 'rgba(2,12,7,0.5)';
  c.fillRect(bx - 3, by - 3, bw + 6, bh + 6);

  // ---- the board: eight glued strips
  const wr = makeRng(303);
  const nStrips = 8;
  const widths = [];
  let tot = 0;
  for (let i = 0; i < nStrips; i++) {
    const wv = 0.86 + wr() * 0.28;
    widths.push(wv);
    tot += wv;
  }
  const tones = STRIP_TONES.slice();
  for (let i = tones.length - 1; i > 0; i--) {
    const j = Math.floor(wr() * (i + 1));
    [tones[i], tones[j]] = [tones[j], tones[i]];
  }
  c.fillStyle = PALETTE.walnut;
  c.fillRect(bx, by, bw, bh);
  let xa = bx;
  const seams = [];
  for (let i = 0; i < nStrips; i++) {
    const xb = i === nStrips - 1 ? bx + bw : xa + (bw * widths[i]) / tot;
    // A touch of per-strip tint so the strips read as different boards.
    const tint = mixRgb(tones[i % tones.length], wr() < 0.5 ? '#2e1218' : '#8a6030', wr() * 0.3);
    const hexTint = `#${tint.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
    paintStrip(c, makeRng(400 + i * 17), xa, xb, by, by + bh, hexTint, px);
    if (i > 0) seams.push(xa);
    xa = xb;
  }
  // Knots.
  const kr = makeRng(505);
  c.save();
  c.beginPath();
  c.rect(bx, by, bw, bh);
  c.clip();
  for (let i = 0; i < 4; i++) {
    paintKnot(c, kr, bx + bw * (0.1 + kr() * 0.8), by + bh * (0.08 + kr() * 0.84), 3.6 + kr() * 3.6, px);
  }
  // Glue seams: a dark hairline with a lighter edge beside it.
  for (const sx of seams) {
    c.fillStyle = 'rgba(10,3,0,0.8)';
    c.fillRect(sx - 0.6 / px, by, 1.5 / px, bh);
    c.fillStyle = 'rgba(220,160,105,0.1)';
    c.fillRect(sx + 0.7 / px, by, 0.9 / px, bh);
  }
  c.restore();

  // ---- paint on the wood (under the lacquer)
  const pr = makeRng(606);
  paintCreamLine(c, pr, bx, bx + bw, g.zone3Y, 4.5, px);
  paintCreamLine(c, pr, bx, bx + bw, g.zone2Y, 4.5, px);
  // Far foul line: a double rule.
  paintCreamLine(c, pr, bx, bx + bw, g.farFoulY - 4, 2.6, px);
  paintCreamLine(c, pr, bx, bx + bw, g.farFoulY + 4, 2.6, px);
  // Near foul line: a brass bar inlaid in the wood, nothing like the painted ones.
  paintBrassBar(c, pr, bx, bx + bw, g.nearFoulY, 6);
  const nsize = Math.min(((g.zone3Y - g.y0) * 0.8), bw * 0.4);
  const nsize2 = Math.min((g.zone2Y - g.zone3Y) * 0.8, bw * 0.4);
  const nsize1 = Math.min((g.farFoulY - g.zone2Y) * 0.8, bw * 0.4);
  const mx = (bx + bx + bw) / 2;
  paintNumeral(c, pr, '3', mx, (g.y0 + g.zone3Y) / 2, nsize, px);
  paintNumeral(c, pr, '2', mx, (g.zone3Y + g.zone2Y) / 2, nsize2, px);
  paintNumeral(c, pr, '1', mx, (g.zone2Y + g.farFoulY) / 2, nsize1, px);

  // ---- lacquer: everything below is symmetric under a half turn
  c.save();
  c.beginPath();
  c.rect(bx, by, bw, bh);
  c.clip();
  // Darker toward both ends and both sides.
  const ends = c.createLinearGradient(0, by, 0, by + bh);
  ends.addColorStop(0, 'rgba(10,3,0,0.34)');
  ends.addColorStop(0.07, 'rgba(10,3,0,0)');
  ends.addColorStop(0.93, 'rgba(10,3,0,0)');
  ends.addColorStop(1, 'rgba(10,3,0,0.34)');
  c.fillStyle = ends;
  c.fillRect(bx, by, bw, bh);
  const sides = c.createLinearGradient(bx, 0, bx + bw, 0);
  sides.addColorStop(0, 'rgba(10,3,0,0.26)');
  sides.addColorStop(0.1, 'rgba(10,3,0,0)');
  sides.addColorStop(0.9, 'rgba(10,3,0,0)');
  sides.addColorStop(1, 'rgba(10,3,0,0.26)');
  c.fillStyle = sides;
  c.fillRect(bx, by, bw, bh);
  // The 3D view asks for a flat bake (opts.flat): its lamps are real light, so the painted ones stay out.
  if (!(opts && opts.flat)) {
    // Warm lamp pools, one over each half.
    const warm = [255, 205, 140];
    glow(c, g.W / 2, g.L * 0.24, bw * 0.62, g.L * 0.2, warm, 0.2);
    glow(c, g.W / 2, g.L * 0.76, bw * 0.62, g.L * 0.2, warm, 0.2);
    // Broad sheen and the faint reflection of the lamp: mirrored through the centre.
    const pale = [255, 236, 205];
    glow(c, bx + bw * 0.3, g.L * 0.3, bw * 0.16, g.L * 0.2, pale, 0.12);
    glow(c, bx + bw * 0.7, g.L * 0.7, bw * 0.16, g.L * 0.2, pale, 0.12);
    glow(c, bx + bw * 0.3, g.L * 0.3, bw * 0.045, g.L * 0.13, pale, 0.14);
    glow(c, bx + bw * 0.7, g.L * 0.7, bw * 0.045, g.L * 0.13, pale, 0.14);
  }
  c.restore();

  // Bevel and edge line.
  c.strokeStyle = 'rgba(0,0,0,0.85)';
  c.lineWidth = 2;
  c.strokeRect(bx - 0.5, by - 0.5, bw + 1, bh + 1);
  c.strokeStyle = 'rgba(255,214,160,0.3)';
  c.lineWidth = 1.4;
  c.strokeRect(bx + 1.1, by + 1.1, bw - 2.2, bh - 2.2);
  c.strokeStyle = 'rgba(0,0,0,0.25)';
  c.lineWidth = 1;
  c.strokeRect(bx + 2.4, by + 2.4, bw - 4.8, bh - 4.8);

  // Inner lip of the rail against the felt.
  c.strokeStyle = 'rgba(0,0,0,0.75)';
  c.lineWidth = 2.5;
  c.strokeRect(-0.5, -0.5, g.W + 1, g.L + 1);

  return { canvas, margin, scale: canvas.width / wl };
}

// ---------------------------------------------------------------- pucks

/**
 * One puck sprite, centred in a square canvas, lit from the upper left of the
 * sprite (the view turns it by `upright` so the light stays upper left on screen).
 */
// The pucks are set E of docs/ideas/rec-room-pucks.html: polished resin (ivory
// for seat 0, black obsidian for seat 1) in a brass body, with a thin brass
// ring let into the top. No printed marks: the resin tells the players apart.

// Eight stops round the circle. The lamp is at the upper left, so stop 5
// (225 degrees) is the brightest and stop 1, opposite it, the second lobe.
const BRASS = ['#a07f30', '#f1d98e', '#8d6c25', '#4a360e', '#a07f30', '#fff3c0', '#cfab57', '#5a4212'];
const PK_WHITE = [255, 255, 255];
const PK_BLACK = [0, 0, 0];

function pkDisc(c, r) {
  c.beginPath();
  c.arc(0, 0, r, 0, TAU);
}

function pkBrass(c, R) {
  if (typeof c.createConicGradient !== 'function') {
    const g = c.createLinearGradient(-R * 0.71, -R * 0.71, R * 0.71, R * 0.71);
    g.addColorStop(0, BRASS[5]);
    g.addColorStop(0.5, BRASS[6]);
    g.addColorStop(1, BRASS[3]);
    return g;
  }
  const g = c.createConicGradient(0, 0, 0);
  for (let i = 0; i < 8; i++) g.addColorStop(i / 8, BRASS[i]);
  g.addColorStop(1, BRASS[0]);
  return g;
}

/** A gradient along the light: `hi` at the upper left, `lo` at the lower right. */
function pkAlong(c, r, hi, lo) {
  const g = c.createLinearGradient(-r * 0.71, -r * 0.71, r * 0.71, r * 0.71);
  g.addColorStop(0, hi);
  g.addColorStop(1, lo);
  return g;
}

/** Soft and wide, then a tight contact edge. Further away when lifted. */
function pkShadow(c, R, lifted) {
  c.save();
  c.fillStyle = '#000';
  const pass = (alpha, blur, ox, oy, rr) => {
    c.shadowColor = `rgba(0,0,0,${alpha})`;
    c.shadowBlur = blur * R;
    c.shadowOffsetX = ox * R;
    c.shadowOffsetY = oy * R;
    pkDisc(c, R * rr);
    c.fill();
  };
  if (lifted) {
    pass(0.42, 0.75, 0.28, 0.42, 0.93);
  } else {
    pass(0.5, 0.42, 0.09, 0.14, 0.96);
    pass(0.85, 0.07, 0.025, 0.04, 0.985);
  }
  c.restore();
}

/** The brass body: turned metal with a chamfered outer edge. */
function pkBody(c, R, capR, seed) {
  c.fillStyle = pkBrass(c, R);
  pkDisc(c, R);
  c.fill();
  const rnd = makeRng(seed);
  for (let i = 0; i < 12; i++) {
    const rad = capR + (R * 0.93 - capR) * rnd();
    c.strokeStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.12)';
    c.lineWidth = Math.max(0.35, R * 0.007);
    pkDisc(c, rad);
    c.stroke();
  }
  // Chamfer: catches the lamp at the upper left, falls dark at the lower right.
  c.lineWidth = R * 0.07;
  c.strokeStyle = pkAlong(c, R, rgba(mixRgb(BRASS[5], PK_WHITE, 0.35), 0.9), 'rgba(0,0,0,0.62)');
  pkDisc(c, R * 0.962);
  c.stroke();
  // Warm light off the wood, fading in toward the low edge.
  c.lineWidth = R * 0.035;
  c.strokeStyle = pkAlong(c, R, 'rgba(255,190,120,0)', 'rgba(255,190,120,0.3)');
  pkDisc(c, R * 0.95);
  c.stroke();
  c.lineWidth = R * 0.022;
  c.strokeStyle = 'rgba(8,8,10,0.8)';
  pkDisc(c, R * 0.992);
  c.stroke();
}

/** The cap stands a little proud of the body and shades the rim below it. */
function pkSeat(c, r, R) {
  c.save();
  c.shadowColor = 'rgba(0,0,0,0.6)';
  c.shadowBlur = R * 0.07;
  c.shadowOffsetX = R * 0.025;
  c.shadowOffsetY = R * 0.04;
  c.fillStyle = '#060608';
  pkDisc(c, r + R * 0.012);
  c.fill();
  c.restore();
  c.lineWidth = R * 0.014;
  c.strokeStyle = pkAlong(c, r, 'rgba(255,255,255,0.45)', 'rgba(255,255,255,0)');
  pkDisc(c, r + R * 0.03);
  c.stroke();
}

/** A domed, polished resin cap. */
export function pkCap(c, r, base) {
  const g = c.createRadialGradient(-r * 0.34, -r * 0.4, r * 0.04, 0, 0, r * 1.03);
  g.addColorStop(0, rgba(mixRgb(base, PK_WHITE, 0.36), 1));
  g.addColorStop(0.45, rgba(base, 1));
  g.addColorStop(0.86, rgba(mixRgb(base, PK_BLACK, 0.3), 1));
  g.addColorStop(1, rgba(mixRgb(base, PK_BLACK, 0.54), 1));
  c.fillStyle = g;
  pkDisc(c, r);
  c.fill();
  // The cap's own edge turns away from the light.
  c.lineWidth = r * 0.035;
  c.strokeStyle = pkAlong(c, r, 'rgba(255,255,255,0.22)', 'rgba(0,0,0,0.45)');
  pkDisc(c, r * 0.982);
  c.stroke();
}

/** Veins in the resin: each drawn several times, wide and faint to narrow. */
export function pkVeins(c, r, look) {
  c.save();
  pkDisc(c, r * 0.97);
  c.clip();
  c.lineCap = 'round';
  const rnd = makeRng(look.seed);
  const passes = [[7, 0.03], [4.5, 0.04], [2.6, 0.05], [1.3, 0.05]];
  for (let i = 0; i < 7; i++) {
    const a0 = rnd() * TAU;
    const a1 = a0 + (0.8 + rnd() * 1.6) * (rnd() < 0.5 ? -1 : 1);
    const r0 = r * (0.2 + rnd() * 0.8);
    const r1 = r * (0.2 + rnd() * 0.8);
    const col = rnd() < 0.6 ? look.vein : look.pale;
    const w = r * (0.02 + rnd() * 0.035);
    c.beginPath();
    c.moveTo(Math.cos(a0) * r0, Math.sin(a0) * r0);
    c.bezierCurveTo(
      Math.cos(a0 + 0.5) * r * rnd(), Math.sin(a0 + 0.5) * r * rnd(),
      Math.cos(a1 - 0.5) * r * rnd(), Math.sin(a1 - 0.5) * r * rnd(),
      Math.cos(a1) * r1, Math.sin(a1) * r1,
    );
    for (const [m, alpha] of passes) {
      c.lineWidth = w * m;
      c.strokeStyle = rgba(col, alpha);
      c.stroke();
    }
  }
  c.restore();
}

/** The thin brass ring let into the top. */
export function pkInlay(c, ro, ri) {
  c.fillStyle = pkBrass(c, ro);
  c.beginPath();
  c.arc(0, 0, ro, 0, TAU);
  c.arc(0, 0, ri, 0, TAU, true);
  c.fill();
  c.lineWidth = Math.max(0.4, (ro - ri) * 0.16);
  c.strokeStyle = 'rgba(0,0,0,0.5)';
  pkDisc(c, ro);
  c.stroke();
  pkDisc(c, ri);
  c.stroke();
}

/** The lamp in the resin: a hard window shape, a hot spot, and a bounce off the wood. */
function pkShine(c, r, strength, bounce) {
  c.save();
  pkDisc(c, r * 0.985);
  c.clip();
  c.save();
  c.translate(-r * 0.34, -r * 0.4);
  c.rotate(-Math.PI / 4);
  c.scale(1, 0.42);
  const g = c.createRadialGradient(0, 0, 0, 0, 0, r * 0.66);
  g.addColorStop(0, `rgba(255,255,255,${strength})`);
  g.addColorStop(0.62, `rgba(255,255,255,${strength * 0.7})`);
  g.addColorStop(0.72, `rgba(255,255,255,${strength * 0.08})`);
  g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g;
  pkDisc(c, r * 0.66);
  c.fill();
  c.restore();
  const h = c.createRadialGradient(-r * 0.4, -r * 0.47, 0, -r * 0.4, -r * 0.47, r * 0.16);
  h.addColorStop(0, `rgba(255,255,255,${Math.min(1, strength * 1.5)})`);
  h.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = h;
  c.fillRect(-r, -r, r * 2, r * 2);
  // Warm light off the wood: only on the low edge, fading in from nothing.
  const bg = c.createLinearGradient(-r * 0.71, -r * 0.71, r * 0.71, r * 0.71);
  bg.addColorStop(0, 'rgba(255,205,150,0)');
  bg.addColorStop(0.6, 'rgba(255,205,150,0)');
  bg.addColorStop(1, `rgba(255,205,150,${(0.1 + strength * 0.16) * bounce})`);
  c.lineWidth = r * 0.12;
  c.strokeStyle = bg;
  pkDisc(c, r * 0.92);
  c.stroke();
  c.restore();
}

function bakePuck(owner, r, lifted) {
  const seat = owner === 0 ? 0 : 1;
  const look = PUCK[seat];
  const R = r * (lifted ? 1.1 : 1);
  const pad = R * (lifted ? 1.25 : 0.85);
  const S = Math.ceil((R + pad) * 2);
  const canvas = makeCanvas(S, S);
  const c = canvas.getContext('2d');
  c.translate(S / 2, S / 2);

  const capR = R * 0.82;
  pkShadow(c, R, lifted);
  pkBody(c, R, capR, 41 + seat);
  pkSeat(c, capR, R);
  pkCap(c, capR, hex(look.fill));
  pkVeins(c, capR, look);
  pkInlay(c, capR * 0.74, capR * 0.69);
  pkShine(c, capR, look.shine, look.bounce);

  return { canvas, size: S };
}

// ---------------------------------------------------------------- backdrop

function bakeBackdrop(w, h) {
  const canvas = makeCanvas(w, h);
  const c = canvas.getContext('2d');
  c.fillStyle = '#0d0806';
  c.fillRect(0, 0, w, h);
  // Floor boards, barely visible.
  const rng = makeRng(77);
  const bwid = Math.max(40, Math.round(w / 9));
  for (let x = 0, i = 0; x < w; x += bwid, i++) {
    c.fillStyle = `rgba(${40 + Math.round(rng() * 20)},${22 + Math.round(rng() * 10)},12,${0.35 + rng() * 0.2})`;
    c.fillRect(x, 0, bwid - 2, h);
    c.fillStyle = 'rgba(0,0,0,0.6)';
    c.fillRect(x + bwid - 2, 0, 2, h);
    for (let k = 0; k < 14; k++) {
      c.strokeStyle = `rgba(0,0,0,${0.08 + rng() * 0.12})`;
      c.lineWidth = 1;
      const gx = x + rng() * bwid;
      c.beginPath();
      c.moveTo(gx, 0);
      c.lineTo(gx + (rng() - 0.5) * 6, h);
      c.stroke();
    }
  }
  // Warm light thrown by the lamps, then the room falls away to black.
  const cx = w / 2;
  const cy = h / 2;
  const rad = Math.hypot(w, h) * 0.55;
  const warm = c.createRadialGradient(cx, cy, 0, cx, cy, rad);
  warm.addColorStop(0, 'rgba(120,68,30,0.32)');
  warm.addColorStop(0.5, 'rgba(70,38,16,0.14)');
  warm.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = warm;
  c.fillRect(0, 0, w, h);
  const vig = c.createRadialGradient(cx, cy, rad * 0.3, cx, cy, rad * 1.15);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.78)');
  c.fillStyle = vig;
  c.fillRect(0, 0, w, h);
  return canvas;
}

// ---------------------------------------------------------------- the view

/**
 * @param {{ geo: object, tuning: object }} opts
 */
export function createView({ geo, tuning }) {
  let g = geo;
  let tu = tuning;

  let table = null; // { canvas, margin, scale, key }
  let sprites = null; // { key, scale, items: { [owner]: { norm, lift } } }
  let backdrop = null; // { key, canvas }
  let builds = 0;
  let lastBuildMs = 0;
  let cosmic = null; // the Cosmic scene's painter while it is on

  /** What is to be drawn: null for Classic, the Cosmic painter, or 'wait' while its code is on the way. */
  function scene() {
    if (!tu || tu.scene !== 1 || cosmicBroken) {
      if (cosmic) dropCosmic();
      return null;
    }
    if (!cosmicMod) {
      loadCosmic();
      return 'wait';
    }
    if (!cosmic) {
      release();
      cosmic = cosmicMod.createCosmic();
    }
    return cosmic;
  }

  function dropCosmic() {
    release();
    cosmic.dispose();
    cosmic = null;
  }

  /** The dark table shown for the moment the Cosmic code takes to come. */
  function plainTable(ctx) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#04020c';
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.restore();
    ctx.fillStyle = '#0b0920';
    ctx.fillRect(g.x0, g.y0, g.x1 - g.x0, g.y1 - g.y0);
  }

  function geoKey() {
    return [g.W, g.H, g.G, g.L, g.r, g.x0, g.x1, g.y0, g.y1, g.zone3Y, g.zone2Y, g.farFoulY, g.nearFoulY].map((v) => Math.round(v * 100)).join(',');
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

  /** Shrink the cached canvases to nothing so their memory is freed at once. */
  function release() {
    const drop = (c) => {
      if (c && typeof c.width === 'number') c.width = c.height = 0;
    };
    if (table) drop(table.canvas);
    if (sprites) for (const it of sprites.items) { drop(it.norm.canvas); drop(it.lift.canvas); }
    table = null;
    sprites = null;
  }

  function ensure(ctx) {
    const want = pixelScale(ctx);
    const key = geoKey();
    if (!table || table.key !== key || table.want !== want) {
      const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
      release(); // hand the old bitmaps back now; Safari is slow to collect canvases
      table = cosmic ? cosmic.bakeTable(g, want) : bakeTable(g, want);
      table.key = key;
      table.want = want;
      sprites = null;
      builds += 1;
      lastBuildMs = (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
    }
    if (!sprites) {
      const sc = table.scale;
      const bake = cosmic ? cosmic.bakePuck : bakePuck;
      sprites = {
        scale: sc,
        items: [0, 1].map((o) => ({ norm: bake(o, g.r * sc, false), lift: bake(o, g.r * sc, true) })),
      };
    }
  }

  /** Draw a puck sprite centred on (x, y), turned by `rot`, scaled by `sc`. */
  function blit(ctx, spr, x, y, sc, alpha, rot) {
    const side = (spr.size / sprites.scale) * sc;
    ctx.save();
    if (alpha < 1) ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    if (rot) ctx.rotate(rot);
    ctx.drawImage(spr.canvas, -side / 2, -side / 2, side, side);
    ctx.restore();
  }

  function puck(ctx, owner, x, y, scale, alpha, rot, lifted) {
    if (scale <= 0 || alpha <= 0) return;
    const it = sprites.items[owner === 0 ? 0 : 1];
    blit(ctx, lifted ? it.lift : it.norm, x, y, scale, alpha, rot);
  }

  // A puck that has left the board: it tips over the edge, drops onto the
  // felt, rocks once, lies there, and is taken away at the end of FALL_S.
  const TIP_S = 0.26; // from the edge to flat on the felt
  const ROCK_S = 0.2; // one small rock after it lands
  const FADE_S = 0.22; // the fade at the very end
  const GUTTER_SCALE = 0.93; // the felt is lower than the board, so the puck looks a touch smaller

  function fallen(ctx, p, upright) {
    const t = Math.max(0, p.fallS);
    // Which edge it went over, from where the sim has it now.
    let ax = 0; // unit vector pointing off the board
    let ay = 0;
    let edge; // the board edge it crossed
    let rest; // the middle of that gutter
    if (p.x < g.x0) { ax = -1; edge = g.x0; rest = g.x0 / 2; }
    else if (p.x > g.x1) { ax = 1; edge = g.x1; rest = (g.x1 + g.W) / 2; }
    else if (p.y < g.y0) { ay = -1; edge = g.y0; rest = g.y0 / 2; }
    else { ay = 1; edge = g.y1; rest = (g.y1 + g.L) / 2; }
    const u = Math.min(1, t / TIP_S);
    const drop = 1 - (1 - u) * (1 - u); // quick off the edge, easing as it lands
    // Across the edge it goes to the middle of the gutter; along it, it keeps
    // sliding the way the sim has it, but stays on the table.
    const across = edge + (rest - edge) * drop;
    const x = ax ? across : Math.min(g.W - g.r, Math.max(g.r, p.x));
    const y = ay ? across : Math.min(g.L - g.r, Math.max(g.r, p.y));
    // Tilt: seen from above, a tipping puck is squashed along the way it falls.
    let squash = 1 - 0.3 * Math.sin(Math.PI * u);
    if (u >= 1 && t < TIP_S + ROCK_S) {
      const v = (t - TIP_S) / ROCK_S;
      squash = 1 - 0.07 * Math.sin(Math.PI * v) * (1 - v);
    }
    const sc = 1 + (GUTTER_SCALE - 1) * drop;
    const left = FALL_S - t;
    const alpha = left >= FADE_S ? 1 : Math.max(0, left / FADE_S);
    if (alpha <= 0) return;
    const it = sprites.items[p.owner === 0 ? 0 : 1];
    const spr = it.norm;
    const side = (spr.size / sprites.scale) * sc;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    if (ax) ctx.scale(squash, 1);
    else ctx.scale(1, squash);
    ctx.save();
    if (upright) ctx.rotate(upright);
    ctx.drawImage(spr.canvas, -side / 2, -side / 2, side, side);
    ctx.restore();
    // Down in the gutter it sits in the shade of the board and the rail.
    ctx.fillStyle = cosmic ? `rgba(4,2,16,${0.16 * drop})` : `rgba(8,5,3,${0.26 * drop})`;
    ctx.beginPath();
    ctx.arc(0, 0, g.r * sc, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function isCounted(counted, id) {
    for (let i = 0; i < counted.length; i++) if (counted[i].id === id) return counted[i];
    return null;
  }

  function dimOverlay(ctx, p) {
    if (cosmic) return cosmic.dim(ctx, g, p);
    ctx.fillStyle = 'rgba(10,6,3,0.55)';
    ctx.beginPath();
    ctx.arc(p.x, p.y, g.r * 1.0, 0, TAU);
    ctx.fill();
  }

  // Warm brass ring around a counted puck, breathing gently.
  function highlight(ctx, p, nowMs) {
    if (cosmic) return cosmic.highlight(ctx, g, p, nowMs);
    const pulse = 0.5 + 0.5 * Math.sin(nowMs / 320);
    const r = g.r * (1.2 + 0.03 * pulse);
    ctx.save();
    ctx.globalAlpha = 0.8 + 0.2 * pulse;
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = g.r * 0.2;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = PALETTE.brass;
    ctx.lineWidth = g.r * 0.14;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = PALETTE.brassLight;
    ctx.lineWidth = g.r * 0.04;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r + g.r * 0.03, Math.PI * 1.05, Math.PI * 1.65);
    ctx.stroke();
    ctx.restore();
  }

  // Where a value label goes. Each reader has a preferred side (above the puck,
  // or to the reader's right when there is a label for each end), but a spot
  // that would cover another puck, another label or the table's edge is passed
  // over for the next one round the puck.
  const placed = []; // label centres already taken this frame: x, y pairs
  function placeLabel(p, upright, side, pucks) {
    const r = g.r;
    const ux = Math.sin(upright); // the reader's "up", in lane coordinates
    const uy = -Math.cos(upright);
    const vx = Math.cos(upright); // the reader's "right"
    const vy = Math.sin(upright);
    const d = 0.7071;
    // [up, right] parts of each candidate direction, best first.
    const order = side
      ? [0, 1, -d, d, d, d, -1, 0, 1, 0, 0, -1, -d, -d, d, -d]
      : [1, 0, d, d, d, -d, 0, 1, 0, -1, -1, 0, -d, d, -d, -d];
    let bestX = p.x;
    let bestY = p.y;
    let bestBad = Infinity;
    for (let i = 0; i < order.length; i += 2) {
      const lx = p.x + (ux * order[i] + vx * order[i + 1]) * r * 2;
      const ly = p.y + (uy * order[i] + vy * order[i + 1]) * r * 2;
      let bad = 0;
      if (lx < r * 0.9 || lx > g.W - r * 0.9 || ly < g.y0 + r * 0.6 || ly > g.y1 - r * 0.6) bad += 4;
      for (let k = 0; k < pucks.length; k++) {
        const q = pucks[k];
        if (q === p || q.st === ST.FALLING) continue;
        const ex = q.x - lx;
        const ey = q.y - ly;
        if (ex * ex + ey * ey < r * r * 3.2) bad += 1; // closer than about 1.8 r
      }
      for (let k = 0; k < placed.length; k += 2) {
        const ex = placed[k] - lx;
        const ey = placed[k + 1] - ly;
        if (ex * ex + ey * ey < r * r * 3.2) bad += 2;
      }
      if (bad < bestBad) {
        bestBad = bad;
        bestX = lx;
        bestY = ly;
        if (bad === 0) break;
      }
    }
    placed.push(bestX, bestY);
    return { x: bestX, y: bestY };
  }

  // Value on a slate tag, turned by `upright` so it reads the right way up.
  function label(ctx, p, value, upright, side, pucks) {
    const r = g.r;
    const at = placeLabel(p, upright, side, pucks);
    const lx = at.x;
    const ly = at.y;
    if (cosmic) return cosmic.label(ctx, g, value, lx, ly, upright);
    const w = r * 1.8;
    const h = r * 1.6;
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(upright);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    roundRectPath(ctx, -w / 2 + r * 0.06, -h / 2 + r * 0.1, w, h, r * 0.18);
    ctx.fill();
    ctx.fillStyle = PALETTE.slate;
    roundRectPath(ctx, -w / 2, -h / 2, w, h, r * 0.18);
    ctx.fill();
    ctx.strokeStyle = PALETTE.brassDark;
    ctx.lineWidth = Math.max(1.5, r * 0.06);
    ctx.stroke();
    ctx.strokeStyle = PALETTE.slateLight;
    ctx.lineWidth = Math.max(1, r * 0.04);
    ctx.beginPath();
    ctx.moveTo(-w / 2 + r * 0.2, -h / 2 + r * 0.1);
    ctx.lineTo(w / 2 - r * 0.2, -h / 2 + r * 0.1);
    ctx.stroke();
    ctx.fillStyle = PALETTE.chalk;
    ctx.font = `${r * 1.15}px ${FONT.chalk}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(value), 0, r * 0.04);
    ctx.restore();
  }

  function cutLine(ctx, y) {
    if (cosmic) return cosmic.cutLine(ctx, g, y);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(241,239,230,0.16)';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(g.x0, y);
    ctx.lineTo(g.x1, y);
    ctx.stroke();
    ctx.setLineDash([20, 13]);
    ctx.strokeStyle = 'rgba(241,239,230,0.88)';
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.moveTo(g.x0, y);
    ctx.lineTo(g.x1, y);
    ctx.stroke();
    ctx.setLineDash([7, 26]);
    ctx.lineDashOffset = -9;
    ctx.strokeStyle = 'rgba(241,239,230,0.5)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(g.x0, y + 2.4);
    ctx.lineTo(g.x1, y + 2.4);
    ctx.stroke();
    ctx.restore();
  }

  return {
    /** Replace geometry and tuning. */
    setGeo(geo2, tuning2) {
      g = geo2;
      tu = tuning2;
    },

    /** Debug numbers for the dev page. */
    info() {
      return { builds, lastBuildMs, scale: table ? table.scale : 0, w: table ? table.canvas.width : 0, h: table ? table.canvas.height : 0 };
    },

    /**
     * @param {CanvasRenderingContext2D} ctx lane transform already applied
     * @param {{ pucks: object[], hand: null|{owner:number,x:number,y:number,held:boolean}, turn: number, phase: string, nowMs: number }} frame
     */
    draw(ctx, frame) {
      const sc = scene();
      if (sc === 'wait') return plainTable(ctx);
      if (sc) {
        if (!sc.due(ctx, g, frame)) return; // the canvas still holds the last frame
        sc.sky(ctx, g, frame);
      }
      ensure(ctx);
      const tm = table;
      ctx.drawImage(tm.canvas, -tm.margin, -tm.margin, tm.canvas.width / tm.scale, tm.canvas.height / tm.scale);
      if (sc) sc.lights(ctx, g, frame);

      const sum = frame.summary || null;
      const counted = sum && sum.counted ? sum.counted : [];
      const nowMs = frame.nowMs || 0;
      const upright = frame.upright || 0;
      // One iPad: a second label per puck, turned to the player at the other end.
      const both = typeof frame.upright2 === 'number';

      if (sum && typeof sum.cutY === 'number') cutLine(ctx, sum.cutY);

      const ghosts = frame.ghosts;
      if (ghosts) {
        for (const gh of ghosts) {
          const f = Math.min(1, Math.max(0, gh.ageMs / GHOST_MS));
          puck(ctx, gh.owner, gh.x, gh.y, 1 - f, 1 - f, upright, false);
        }
      }

      const pucks = frame.pucks || [];
      const summaryOn = counted.length > 0;
      for (const p of pucks) {
        if (p.st === ST.FALLING) {
          fallen(ctx, p, upright);
        } else {
          puck(ctx, p.owner, p.x, p.y, 1, 1, upright, false);
          if (summaryOn && !isCounted(counted, p.id)) dimOverlay(ctx, p);
        }
      }
      if (summaryOn) {
        placed.length = 0;
        for (const p of pucks) {
          if (p.st === ST.FALLING) continue;
          if (isCounted(counted, p.id)) highlight(ctx, p, nowMs);
        }
        for (const p of pucks) {
          if (p.st === ST.FALLING) continue;
          const c = isCounted(counted, p.id);
          if (!c) continue;
          label(ctx, p, c.value, upright, both, pucks);
          if (both) label(ctx, p, c.value, frame.upright2, true, pucks);
        }
      }

      const h = frame.hand;
      if (h) {
        if (h.held) {
          puck(ctx, h.owner, h.x, h.y, 1, 1, upright, true);
        } else {
          const pulse = Math.sin(nowMs / 260);
          puck(ctx, h.owner, h.x, h.y, 1 + 0.045 * pulse, sc ? 1 : 0.88 + 0.12 * pulse, upright, false);
        }
      }
    },

    /** Free the cached bitmaps. The view bakes them again if it is drawn after this. */
    dispose() {
      if (cosmic) dropCosmic();
      release();
      if (backdrop) backdrop.canvas.width = backdrop.canvas.height = 0;
      backdrop = null;
    },

    /**
     * The dark room behind the table. Identity transform, device pixels.
     * @param {CanvasRenderingContext2D} ctx
     * @param {number} wPx canvas width in device pixels
     * @param {number} hPx canvas height in device pixels
     */
    drawBackdrop(ctx, wPx, hPx) {
      if (scene()) return; // Cosmic: draw() paints the sky over the whole canvas, when there is something new
      const w = Math.max(1, Math.round(wPx));
      const h = Math.max(1, Math.round(hPx));
      const key = `${w}x${h}`;
      if (!backdrop || backdrop.key !== key) {
        if (backdrop) backdrop.canvas.width = backdrop.canvas.height = 0;
        backdrop = { key, canvas: bakeBackdrop(w, h) };
      }
      ctx.drawImage(backdrop.canvas, 0, 0, w, h);
    },

    /**
     * Ring and cross centred on the seam, light with a dark edge. Room transform already applied.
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
      ctx.strokeStyle = INK;
      ctx.lineWidth = lw + 5;
      trace();
      ctx.stroke();
      ctx.strokeStyle = '#fff6dc';
      ctx.lineWidth = lw;
      trace();
      ctx.stroke();
      ctx.restore();
    },
  };
}
