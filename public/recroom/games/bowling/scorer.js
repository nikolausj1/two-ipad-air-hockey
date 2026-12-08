// Bowling scorer: the scoresheet in three looks and the big strike / spare / turkey calls.
// Draws only with canvas 2D; no DOM at import time (offscreen canvases are made lazily,
// and only when `document` exists). See docs/rec-room/CONTRACT-bowling.md section 10.
//
// Look 0: a paper scoresheet in grease pencil under a lamp.
// Look 1: an early colour screen scorer (black glass, our own 5x7 pixel type, scanlines).
// Look 2: neon tubes and LED dots on black.

import { CALL_MS } from './cycle.js';
import { LOOKS } from './tuning.js';

/** The kinds of call `drawCall` knows. */
export const CALL_KINDS = ['strike', 'double', 'turkey', 'spare', 'gutter', 'foul', 'split'];

const TAU = Math.PI * 2;
const LOOK_N = LOOKS.length;
const WORD = { strike: 'STRIKE', double: 'DOUBLE', turkey: 'TURKEY', spare: 'SPARE', gutter: 'GUTTER', foul: 'FOUL', split: 'SPLIT' };

const F_HAND = '"Bradley Hand", "Noteworthy", "Marker Felt", "Chalkboard SE", "Segoe Print", cursive';
const F_TYPE = '"American Typewriter", "Courier New", Courier, monospace';
const F_STAMP = '"Futura", "Avenir Next Condensed", "Arial Black", Impact, "Helvetica Neue", sans-serif';
const F_TUBE = '"Arial Rounded MT Bold", "Avenir Next Condensed", "Futura", "Helvetica Neue", Arial, sans-serif';

// ---------------------------------------------------------------- small helpers

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const ease = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const easeOut = (x) => { const q = 1 - clamp(x, 0, 1); return 1 - q * q * q; };
const easeBack = (x) => { const q = clamp(x, 0, 1) - 1; return 1 + 2.9 * q * q * q + 1.9 * q * q; };
/** Share of the way from a to b that t has gone, 0..1. */
const seg = (t, a, b) => clamp((t - a) / (b - a), 0, 1);

/** Deterministic hash of an integer to 0..1 (so marks do not shimmer from frame to frame). */
function hash(n) {
  n = Math.imul(n | 0, 0x2c1b3c6d) ^ 0x5bd1e995;
  n = Math.imul(n ^ (n >>> 15), 0x297a2d39);
  n = Math.imul(n ^ (n >>> 13), 0x1b873593);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
const jit = (n) => hash(n) * 2 - 1;

function rrect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** A canvas to cache into, or null when there is no DOM (node). */
function makeCanvas(w, h) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

/** How many device pixels one unit of the context's coordinates covers (for caches). */
function ctxScale(ctx) {
  if (!ctx.getTransform) return 1;
  const m = ctx.getTransform();
  if (!m || !(m.a === m.a) || !(m.b === m.b)) return 1;
  return clamp(Math.round(Math.hypot(m.a, m.b) * 2) / 2, 1, 3);
}

// ---------------------------------------------------------------- hand strokes
// Strokes for the marks, as flat x,y runs in a unit box (y down). Used for the
// grease pencil (wobbled) and the neon tubes (clean).

const GL = {
  '0': [[0.5, 0, 0.15, 0.12, 0.04, 0.5, 0.15, 0.88, 0.5, 1, 0.85, 0.88, 0.96, 0.5, 0.85, 0.12, 0.5, 0, 0.3, 0.04]],
  '1': [[0.2, 0.28, 0.55, 0, 0.55, 1]],
  '2': [[0.1, 0.2, 0.3, 0.02, 0.7, 0.02, 0.9, 0.25, 0.7, 0.55, 0.1, 1, 0.95, 1]],
  '3': [[0.1, 0.1, 0.5, 0, 0.85, 0.2, 0.5, 0.48, 0.88, 0.7, 0.65, 1, 0.1, 0.9]],
  '4': [[0.65, 0, 0.05, 0.7, 0.95, 0.7], [0.65, 0.1, 0.65, 1]],
  '5': [[0.85, 0.02, 0.2, 0.02, 0.15, 0.45, 0.6, 0.38, 0.9, 0.65, 0.7, 0.98, 0.1, 0.9]],
  '6': [[0.8, 0.05, 0.4, 0.1, 0.1, 0.5, 0.15, 0.9, 0.5, 1, 0.85, 0.8, 0.7, 0.5, 0.35, 0.5, 0.12, 0.7]],
  '7': [[0.05, 0.05, 0.95, 0.05, 0.4, 1]],
  '8': [[0.5, 0.5, 0.15, 0.3, 0.4, 0, 0.75, 0.12, 0.8, 0.35, 0.5, 0.5, 0.15, 0.75, 0.3, 1, 0.7, 1, 0.88, 0.75, 0.5, 0.5]],
  '9': [[0.88, 0.3, 0.6, 0, 0.2, 0.1, 0.15, 0.4, 0.5, 0.55, 0.88, 0.3, 0.8, 0.8, 0.5, 1, 0.2, 0.95]],
  F: [[0.85, 0.02, 0.2, 0.02, 0.2, 1], [0.2, 0.48, 0.7, 0.48]],
  X: [[0.08, 0.05, 0.92, 0.95], [0.92, 0.05, 0.08, 0.95]],
  '/': [[0.92, -0.04, 0.08, 1.04]],
  '-': [[0.12, 0.55, 0.88, 0.5]],
};

const SHARP = '147FX/-';
let _gx = 0;
let _gy = 0;
// Wobbled, rotated point i of stroke st inside the box; result in _gx, _gy.
function gpt(st, i, x, y, w, h, seed, wob, cr, sr) {
  let px = st[2 * i] * w + jit(seed + i * 2) * wob;
  let py = st[2 * i + 1] * h + jit(seed + i * 2 + 1) * wob;
  px -= w / 2;
  py -= h / 2;
  _gx = x + w / 2 + px * cr - py * sr;
  _gy = y + h / 2 + px * sr + py * cr;
}

/** Add glyph `ch` to the current path, wobbled by `wob` px, tilted by `rot` rad. */
function glyphPath(ctx, ch, x, y, w, h, seed, wob, rot) {
  const g = GL[ch];
  if (!g) return;
  const cr = Math.cos(rot);
  const sr = Math.sin(rot);
  for (let s = 0; s < g.length; s++) {
    const st = g[s];
    const n = st.length >> 1;
    const sd = seed * 977 + s * 61;
    gpt(st, 0, x, y, w, h, sd, wob, cr, sr);
    ctx.moveTo(_gx, _gy);
    if (SHARP.indexOf(ch) >= 0) {
      // corners stay corners: 1 4 7 F X / -
      for (let i = 1; i < n; i++) {
        gpt(st, i, x, y, w, h, sd, wob, cr, sr);
        ctx.lineTo(_gx, _gy);
      }
      continue;
    }
    for (let i = 1; i < n - 1; i++) {
      gpt(st, i, x, y, w, h, sd, wob, cr, sr);
      const cx = _gx;
      const cy = _gy;
      gpt(st, i + 1, x, y, w, h, sd, wob, cr, sr);
      if (i === n - 2) ctx.quadraticCurveTo(cx, cy, _gx, _gy);
      else ctx.quadraticCurveTo(cx, cy, (cx + _gx) / 2, (cy + _gy) / 2);
    }
    if (n === 2) {
      gpt(st, 1, x, y, w, h, sd, wob, cr, sr);
      ctx.lineTo(_gx, _gy);
    }
  }
}

// ---------------------------------------------------------------- pixel type
// A 5x7 bitmap font of our own. '#' is a lit pixel.

const PIX_SRC = {
  '0': '.###.|#...#|#..##|#.#.#|##..#|#...#|.###.',
  '1': '..#..|.##..|..#..|..#..|..#..|..#..|.###.',
  '2': '.###.|#...#|....#|...#.|..#..|.#...|#####',
  '3': '.###.|#...#|....#|..##.|....#|#...#|.###.',
  '4': '...#.|..##.|.#.#.|#..#.|#####|...#.|...#.',
  '5': '#####|#....|####.|....#|....#|#...#|.###.',
  '6': '..##.|.#...|#....|####.|#...#|#...#|.###.',
  '7': '#####|....#|...#.|..#..|.#...|.#...|.#...',
  '8': '.###.|#...#|#...#|.###.|#...#|#...#|.###.',
  '9': '.###.|#...#|#...#|.####|....#|...#.|.##..',
  A: '.###.|#...#|#...#|#####|#...#|#...#|#...#',
  B: '####.|#...#|#...#|####.|#...#|#...#|####.',
  C: '.###.|#...#|#....|#....|#....|#...#|.###.',
  D: '####.|#...#|#...#|#...#|#...#|#...#|####.',
  E: '#####|#....|#....|####.|#....|#....|#####',
  F: '#####|#....|#....|####.|#....|#....|#....',
  G: '.###.|#...#|#....|#.###|#...#|#...#|.####',
  H: '#...#|#...#|#...#|#####|#...#|#...#|#...#',
  I: '.###.|..#..|..#..|..#..|..#..|..#..|.###.',
  J: '..###|...#.|...#.|...#.|...#.|#..#.|.##..',
  K: '#...#|#..#.|#.#..|##...|#.#..|#..#.|#...#',
  L: '#....|#....|#....|#....|#....|#....|#####',
  M: '#...#|##.##|#.#.#|#.#.#|#...#|#...#|#...#',
  N: '#...#|##..#|#.#.#|#..##|#...#|#...#|#...#',
  O: '.###.|#...#|#...#|#...#|#...#|#...#|.###.',
  P: '####.|#...#|#...#|####.|#....|#....|#....',
  Q: '.###.|#...#|#...#|#...#|#.#.#|#..#.|.##.#',
  R: '####.|#...#|#...#|####.|#.#..|#..#.|#...#',
  S: '.####|#....|#....|.###.|....#|....#|####.',
  T: '#####|..#..|..#..|..#..|..#..|..#..|..#..',
  U: '#...#|#...#|#...#|#...#|#...#|#...#|.###.',
  V: '#...#|#...#|#...#|#...#|#...#|.#.#.|..#..',
  W: '#...#|#...#|#...#|#.#.#|#.#.#|##.##|#...#',
  X: '#...#|#...#|.#.#.|..#..|.#.#.|#...#|#...#',
  Y: '#...#|#...#|.#.#.|..#..|..#..|..#..|..#..',
  Z: '#####|....#|...#.|..#..|.#...|#....|#####',
  '-': '.....|.....|.....|#####|.....|.....|.....',
  '/': '....#|....#|...#.|..#..|.#...|#....|#....',
  '!': '..#..|..#..|..#..|..#..|..#..|.....|..#..',
  '.': '.....|.....|.....|.....|.....|.....|..#..',
  ':': '.....|..#..|.....|.....|..#..|.....|.....',
  '?': '.###.|#...#|....#|...#.|..#..|.....|..#..',
  ' ': '.....|.....|.....|.....|.....|.....|.....',
};
const PIX = {};
for (const k of Object.keys(PIX_SRC)) {
  const rows = PIX_SRC[k].split('|');
  const a = new Uint8Array(35);
  for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) a[r * 5 + c] = rows[r].charAt(c) === '#' ? 1 : 0;
  PIX[k] = a;
  if (k >= 'A' && k <= 'Z') PIX[k.toLowerCase()] = a;
}

/** Add one glyph's pixels (size s) to the current path. */
function pxGlyph(ctx, ch, x, y, s) {
  const g = PIX[ch] || PIX['?'];
  for (let i = 0; i < 35; i++) if (g[i]) ctx.rect(x + (i % 5) * s, y + ((i / 5) | 0) * s, s, s);
}

/** Add a string to the current path. align 0 left, 1 centre, 2 right. Returns its width. */
function pxPath(ctx, str, x, y, s, align) {
  const n = str.length;
  const w = n > 0 ? n * 6 * s - s : 0;
  if (align === 1) x -= w / 2;
  else if (align === 2) x -= w;
  for (let i = 0; i < n; i++) pxGlyph(ctx, str.charAt(i), x + i * 6 * s, y, s);
  return w;
}

/** Pixel size that makes 7 rows about `hpx` tall, in half-pixel steps, at least 1. */
const pxSize = (hpx) => Math.max(1, Math.floor((hpx / 7) * 2) / 2);

// ---------------------------------------------------------------- layout
// One layout object, rebuilt only when its inputs change.

function newLayout() {
  return {
    w: 0, h: 0, frames: 0, players: 0, turn: -1, look: -1,
    pad: 0, x0: 0, x1: 0, y0: 0, y1: 0, nameW: 0, totW: 0, cx0: 0, cx1: 0, unit: 0,
    hh: 0, hy: 0, cellX: new Float64Array(12), rowY: [0, 0], rowH: [0, 0],
  };
}

function buildLayout(G, w, h, frames, players, turn, look) {
  G.w = w; G.h = h; G.frames = frames; G.players = players; G.turn = turn; G.look = look;
  const pad = Math.min(w, h) * (look === 1 ? 0.07 : look === 2 ? 0.045 : 0.035);
  G.pad = pad;
  G.x0 = pad; G.x1 = w - pad; G.y0 = pad; G.y1 = h - pad;
  const iw = G.x1 - G.x0;
  const ih = G.y1 - G.y0;
  G.nameW = iw * 0.15;
  G.totW = iw * 0.105;
  G.cx0 = G.x0 + G.nameW;
  G.cx1 = G.x1 - G.totW;
  G.unit = (G.cx1 - G.cx0) / (frames - 1 + 1.45);
  if (G.cellX.length < frames + 1) G.cellX = new Float64Array(frames + 1);
  let x = G.cx0;
  for (let f = 0; f <= frames; f++) {
    G.cellX[f] = x;
    x += f === frames - 1 ? G.unit * 1.45 : G.unit;
  }
  G.cellX[frames] = G.cx1;
  G.hh = ih * 0.15;
  G.hy = G.y0;
  const body = ih - G.hh;
  if (players >= 2) {
    const on = body * 0.58;
    const off = body - on;
    const t = turn === 1 ? 1 : 0;
    G.rowH[t] = on;
    G.rowH[1 - t] = off;
    G.rowY[0] = G.y0 + G.hh;
    G.rowY[1] = G.rowY[0] + G.rowH[0];
  } else {
    G.rowH[0] = body;
    G.rowH[1] = 0;
    G.rowY[0] = G.y0 + G.hh;
    G.rowY[1] = G.y1;
  }
}

// A mark box inside frame f's cell, n boxes in the frame; result in _bx, _by, _bw, _bh.
let _bx = 0;
let _by = 0;
let _bw = 0;
let _bh = 0;
function markBox(G, f, i, n, rowY, rowH) {
  const cx = G.cellX[f];
  const cw = G.cellX[f + 1] - cx;
  _bh = rowH * 0.46;
  _bw = Math.min(G.unit * 0.38, _bh * 1.15);
  _bx = cx + cw - (n - i) * _bw - Math.max(1, G.unit * 0.03);
  _by = rowY + Math.max(1, rowH * 0.03);
  _bh -= Math.max(1, rowH * 0.03);
}

// Digits of a non-negative integer, most significant first, into a reused array.
const _dig = [0, 0, 0, 0, 0];
let _digN = 0;
function digits(v) {
  v = Math.max(0, Math.floor(v));
  if (v === 0) { _dig[0] = 0; _digN = 1; return; }
  let n = 0;
  let t = v;
  while (t > 0 && n < 5) { n++; t = Math.floor(t / 10); }
  _digN = n;
  for (let i = n - 1; i >= 0; i--) { _dig[i] = v % 10; v = Math.floor(v / 10); }
}

/** The mark characters of frame f for boxes: index of the box -> char code or ''. */
function markAt(sheet, f, i, frames) {
  const fr = sheet && sheet[f];
  if (!fr || !fr.marks) return '';
  const m = fr.marks;
  if (f < frames - 1 && m.length === 1 && m[0] === 'X') return i === 1 ? 'X' : '';
  return m[i] === undefined ? '' : m[i];
}

// ================================================================ look 0: paper and grease pencil

const INK0 = '#3b5558';
const GR1 = 'rgba(44,40,36,0.5)';
const GR2 = 'rgba(30,27,24,0.92)';
const RD1 = 'rgba(186,44,34,0.5)';
const RD2 = 'rgba(166,30,24,0.92)';
const PAPER = '#ece1c5';

function base0(ctx, G) {
  const w = G.w;
  const h = G.h;
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, w, h);
  // paper grain: fibres, dark and light, the same every time
  const n = Math.min(1100, Math.floor((w * h) / 80));
  ctx.lineWidth = 0.6;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const x = hash(i * 3 + 1) * w;
    const y = hash(i * 3 + 2) * h;
    ctx.moveTo(x, y);
    ctx.lineTo(x + 1 + hash(i * 3 + 3) * 3, y + jit(i * 7) * 1.2);
  }
  ctx.strokeStyle = 'rgba(120,95,50,0.12)';
  ctx.stroke();
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const x = hash(i * 5 + 11) * w;
    const y = hash(i * 5 + 12) * h;
    ctx.moveTo(x, y);
    ctx.lineTo(x + 1 + hash(i * 5 + 13) * 2, y + jit(i * 9) * 1);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.3)';
  ctx.stroke();
  // printed grid
  const lw = Math.max(0.8, h / 150);
  ctx.strokeStyle = INK0;
  ctx.fillStyle = INK0;
  ctx.lineWidth = lw;
  const iw = G.x1 - G.x0;
  ctx.strokeRect(G.x0, G.y0, iw, G.y1 - G.y0);
  ctx.beginPath();
  ctx.moveTo(G.x0, G.y0 + G.hh);
  ctx.lineTo(G.x1, G.y0 + G.hh);
  ctx.moveTo(G.cx0, G.y0);
  ctx.lineTo(G.cx0, G.y1);
  ctx.moveTo(G.cx1, G.y0);
  ctx.lineTo(G.cx1, G.y1);
  for (let f = 1; f < G.frames; f++) {
    ctx.moveTo(G.cellX[f], G.y0);
    ctx.lineTo(G.cellX[f], G.y1);
  }
  if (G.players >= 2) {
    ctx.moveTo(G.x0, G.rowY[1]);
    ctx.lineTo(G.x1, G.rowY[1]);
  }
  ctx.stroke();
  // header labels, in typewriter caps
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  let fs = Math.max(6, G.hh * 0.66);
  ctx.font = `bold ${fs}px ${F_TYPE}`;
  for (let f = 0; f < G.frames; f++) {
    ctx.fillText(String(f + 1), (G.cellX[f] + G.cellX[f + 1]) / 2, G.y0 + G.hh * 0.54);
  }
  fs = Math.max(5, G.hh * 0.5);
  ctx.font = `${fs}px ${F_TYPE}`;
  ctx.fillText('BOWLER', (G.x0 + G.cx0) / 2, G.y0 + G.hh * 0.54);
  ctx.fillText('TOTAL', (G.cx1 + G.x1) / 2, G.y0 + G.hh * 0.54);
  // mark boxes
  ctx.lineWidth = Math.max(0.6, lw * 0.8);
  ctx.beginPath();
  for (let s = 0; s < G.players; s++) {
    for (let f = 0; f < G.frames; f++) {
      const nb = f === G.frames - 1 ? 3 : 2;
      for (let i = 0; i < nb; i++) {
        markBox(G, f, i, nb, G.rowY[s], G.rowH[s]);
        ctx.rect(_bx, _by, _bw, _bh);
      }
    }
  }
  ctx.stroke();
}

function over0(ctx, G) {
  const w = G.w;
  const h = G.h;
  // the lamp: a warm pool above the sheet and a dim edge
  const g = ctx.createRadialGradient(w * 0.45, h * 0.35, 0, w * 0.5, h * 0.5, Math.max(w, h * 3) * 0.55);
  g.addColorStop(0, 'rgba(255,248,214,0.34)');
  g.addColorStop(0.5, 'rgba(255,232,170,0.03)');
  g.addColorStop(1, 'rgba(30,14,0,0.6)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // the edge of the sheet catches a little light along the top
  const e = ctx.createLinearGradient(0, 0, 0, h);
  e.addColorStop(0, 'rgba(255,255,255,0.18)');
  e.addColorStop(0.08, 'rgba(255,255,255,0)');
  e.addColorStop(0.92, 'rgba(0,0,0,0)');
  e.addColorStop(1, 'rgba(0,0,0,0.2)');
  ctx.fillStyle = e;
  ctx.fillRect(0, 0, w, h);
}

/** One grease-pencil glyph, drawn twice so it looks waxy. */
function pencilGlyph(ctx, ch, x, y, w, h, seed, lw, red) {
  const rot = jit(seed * 5 + 9) * 0.12;
  for (let pass = 0; pass < 2; pass++) {
    ctx.beginPath();
    glyphPath(ctx, ch, x, y, w, h, seed + pass * 313, lw * 0.6, rot);
    ctx.lineWidth = pass ? lw * 0.5 : lw;
    ctx.strokeStyle = pass ? (red ? RD2 : GR2) : (red ? RD1 : GR1);
    ctx.stroke();
  }
}

/** Scribble a box full, back and forth. */
function pencilFill(ctx, x, y, w, h, seed, lw) {
  const rows = Math.max(3, Math.ceil(h / (lw * 1.15)));
  for (let pass = 0; pass < 2; pass++) {
    ctx.beginPath();
    for (let i = 0; i <= rows; i++) {
      const yy = y + (h * i) / rows + jit(seed + pass * 91 + i) * lw * 0.3;
      const xx = i % 2 ? x + w : x;
      const ov = jit(seed + pass * 53 + i * 3) * lw * 0.5;
      if (i === 0) ctx.moveTo(xx + ov, yy);
      else ctx.lineTo(xx + ov, yy);
    }
    ctx.lineWidth = pass ? lw * 0.7 : lw * 1.25;
    ctx.strokeStyle = pass ? RD2 : RD1;
    ctx.stroke();
  }
}

/** A wobbly pencil rectangle that overshoots its corners a little. */
function pencilRect(ctx, x, y, w, h, seed, lw, c1, c2) {
  for (let pass = 0; pass < 2; pass++) {
    const sd = seed + pass * 71;
    const o = lw * 0.9;
    ctx.beginPath();
    ctx.moveTo(x - o + jit(sd) * o, y + jit(sd + 1) * o);
    ctx.lineTo(x + w + o * 0.8 + jit(sd + 2) * o, y + jit(sd + 3) * o);
    ctx.lineTo(x + w + jit(sd + 4) * o, y + h + o * 0.8 + jit(sd + 5) * o);
    ctx.lineTo(x - o * 0.6 + jit(sd + 6) * o, y + h + jit(sd + 7) * o);
    ctx.lineTo(x + jit(sd + 8) * o, y - o * 0.7 + jit(sd + 9) * o);
    ctx.lineWidth = pass ? lw * 0.55 : lw;
    ctx.strokeStyle = pass ? c2 : c1;
    ctx.stroke();
  }
}

function pencilMark(ctx, ch, x, y, w, h, seed, lw) {
  if (ch === 'X') {
    pencilFill(ctx, x + w * 0.06, y + h * 0.06, w * 0.88, h * 0.88, seed, lw);
    // the X is rubbed out of the scribble, in paper colour
    ctx.lineCap = 'round';
    ctx.beginPath();
    glyphPath(ctx, 'X', x + w * 0.2, y + h * 0.2, w * 0.6, h * 0.6, seed + 5, lw * 0.3, jit(seed) * 0.1);
    ctx.lineWidth = Math.max(1.2, lw * 1.4);
    ctx.strokeStyle = PAPER;
    ctx.stroke();
  } else if (ch === '/') {
    pencilGlyph(ctx, '/', x + w * 0.12, y + h * 0.04, w * 0.76, h * 0.92, seed, lw * 1.15, true);
  } else if (ch === 'F') {
    pencilGlyph(ctx, 'F', x + w * 0.25, y + h * 0.17, w * 0.5, h * 0.66, seed, lw, true);
  } else if (ch === '-') {
    pencilGlyph(ctx, '-', x + w * 0.2, y + h * 0.2, w * 0.6, h * 0.6, seed, lw, false);
  } else {
    pencilGlyph(ctx, ch, x + w * 0.25, y + h * 0.17, w * 0.5, h * 0.66, seed, lw, false);
  }
}

function pencilNumber(ctx, v, cx, cy, gh, maxW, seed, lw, red) {
  digits(v);
  const dw = Math.min(gh * 0.56, maxW / _digN / 1.2);
  const step = dw * 1.22;
  const x0 = cx - (_digN * step - (step - dw)) / 2;
  for (let i = 0; i < _digN; i++) {
    pencilGlyph(ctx, String.fromCharCode(48 + _dig[i]), x0 + i * step, cy - gh / 2, dw, gh, seed * 13 + i, lw, red);
  }
}

function dyn0(ctx, G, m) {
  const frames = G.frames;
  const cur = clamp((m.frame | 0) - 1, 0, frames - 1);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let s = 0; s < G.players; s++) {
    const ry = G.rowY[s];
    const rh = G.rowH[s];
    const on = s === m.turn && G.players > 1;
    const sheet = m.sheets && m.sheets[s];
    const lw = clamp(rh * 0.046, 0.9, 2.8);
    // the name
    const fs = clamp(rh * (G.players > 1 && !on ? 0.4 : 0.34), 7, 24);
    ctx.save();
    ctx.translate(G.x0 + 4, ry + rh * 0.5);
    ctx.rotate(-0.02 + s * 0.03);
    ctx.font = `bold ${fs}px ${F_HAND}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = GR2;
    const name = (m.names && m.names[s]) || (s ? 'Two' : 'One');
    ctx.fillText(name, 0, 0, G.nameW - 8);
    ctx.restore();
    if (on) {
      ctx.beginPath();
      const uy = ry + rh * 0.5 + fs * 0.62;
      ctx.moveTo(G.x0 + 3, uy);
      ctx.quadraticCurveTo(G.x0 + G.nameW * 0.5, uy + 2, G.cx0 - 5, uy - 1);
      ctx.moveTo(G.x0 + 6, uy + lw * 1.6);
      ctx.quadraticCurveTo(G.x0 + G.nameW * 0.5, uy + lw * 1.6 + 1.5, G.cx0 - 9, uy + lw * 1.6 - 1);
      ctx.lineWidth = lw * 0.9;
      ctx.strokeStyle = RD2;
      ctx.stroke();
    }
    // the frames
    for (let f = 0; f < frames; f++) {
      const nb = f === frames - 1 ? 3 : 2;
      for (let i = 0; i < nb; i++) {
        const ch = markAt(sheet, f, i, frames);
        if (!ch) continue;
        markBox(G, f, i, nb, ry, rh);
        pencilMark(ctx, ch, _bx, _by, _bw, _bh, s * 400 + f * 12 + i + 1, lw);
      }
      const fr = sheet && sheet[f];
      if (fr && fr.cum !== null && fr.cum !== undefined) {
        const cx = (G.cellX[f] + G.cellX[f + 1]) / 2;
        const top = ry + rh * 0.46;
        const ah = ry + rh - top;
        pencilNumber(ctx, fr.cum, cx - G.unit * 0.04, top + ah * 0.52, ah * 0.64, G.cellX[f + 1] - G.cellX[f] - 6, s * 400 + f * 12 + 7, lw, false);
      }
    }
    // the total
    const score = m.scores ? m.scores[s] : 0;
    const tcx = (G.cx1 + G.x1) / 2;
    pencilNumber(ctx, score || 0, tcx, ry + rh * 0.5, Math.min(rh * 0.52, G.totW * 0.9), G.totW - 6, 900 + s, lw * 1.25, false);
    ctx.beginPath();
    const ty = ry + rh * 0.5 + Math.min(rh * 0.52, G.totW * 0.9) * 0.62;
    ctx.moveTo(tcx - G.totW * 0.34, ty);
    ctx.lineTo(tcx + G.totW * 0.34, ty + jit(s + 3) * 1.5);
    ctx.lineWidth = lw * 0.7;
    ctx.strokeStyle = GR1;
    ctx.stroke();
    // a pencil box round the frame being bowled
    if (on) {
      const x = G.cellX[cur];
      pencilRect(ctx, x + 1.5, ry + 1.5, G.cellX[cur + 1] - x - 3, rh - 3, 77 + cur, lw * 0.9, RD1, RD2);
    }
  }
}

function small0(ctx, G, word, tm, now) {
  const a = ease(tm / 150) * (1 - ease((tm - (CALL_MS - 400)) / 400));
  if (a <= 0) return;
  const fs = Math.max(8, G.hh * 1.05);
  const cx = (G.cx0 + G.cx1) / 2;
  const cy = G.y0 + G.hh * 0.5;
  ctx.save();
  ctx.globalAlpha = a;
  ctx.translate(cx, cy);
  ctx.rotate(-0.035);
  const sc = 1 + 0.25 * Math.max(0, 1 - tm / 220);
  ctx.scale(sc, sc);
  ctx.font = `800 ${fs}px ${F_STAMP}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const tw = ctx.measureText(word).width + fs * 0.9;
  ctx.fillStyle = 'rgba(240,228,196,0.9)';
  ctx.fillRect(-tw / 2, -fs * 0.62, tw, fs * 1.24);
  ctx.strokeStyle = RD2;
  ctx.lineWidth = Math.max(1, fs * 0.09);
  ctx.strokeRect(-tw / 2, -fs * 0.62, tw, fs * 1.24);
  ctx.fillStyle = RD2;
  ctx.fillText(word, 0, fs * 0.04);
  ctx.restore();
}

// ================================================================ look 1: early colour screen scorer

const C1 = {
  bezel: '#2e2923', hi: '#6a5f50', lo: '#120f0c', glass: '#02060a', grid: '#16607a', rowOn: '#0a2230',
  head: '#44d0e8', name: '#5dff7a', mark: '#ffe45e', strike: '#ff3da8', cum: '#ffffff', total: '#ff9a2e', red: '#ff4a3a',
};

/** Fill the pixels already in the path with a soft blocky glow under them. */
function pxFill(ctx, color, s, glowA) {
  if (glowA > 0) {
    ctx.globalAlpha = glowA;
    ctx.strokeStyle = color;
    ctx.lineWidth = s * 1.7;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = color;
  ctx.fill();
}

function base1(ctx, G) {
  const w = G.w;
  const h = G.h;
  ctx.fillStyle = C1.bezel;
  ctx.fillRect(0, 0, w, h);
  // the plastic bezel: lit at the top and left, dark at the bottom and right
  ctx.lineWidth = 1;
  ctx.strokeStyle = C1.hi;
  ctx.beginPath();
  ctx.moveTo(0.5, h - 0.5);
  ctx.lineTo(0.5, 0.5);
  ctx.lineTo(w - 0.5, 0.5);
  ctx.stroke();
  ctx.strokeStyle = C1.lo;
  ctx.beginPath();
  ctx.moveTo(w - 0.5, 0.5);
  ctx.lineTo(w - 0.5, h - 0.5);
  ctx.lineTo(0.5, h - 0.5);
  ctx.stroke();
  const r = G.pad * 0.9;
  const iw = G.x1 - G.x0;
  const ih = G.y1 - G.y0;
  ctx.fillStyle = C1.glass;
  ctx.beginPath();
  rrect(ctx, G.x0, G.y0, iw, ih, r);
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  rrect(ctx, G.x0, G.y0, iw, ih, r);
  ctx.clip();
  // the row of the bowler on turn is lit from behind
  if (G.players > 1 && G.turn >= 0) {
    ctx.fillStyle = C1.rowOn;
    ctx.fillRect(G.x0, G.rowY[G.turn], iw, G.rowH[G.turn]);
  }
  const lw = Math.max(1, Math.floor(h / 55));
  ctx.strokeStyle = C1.grid;
  ctx.lineWidth = lw;
  ctx.beginPath();
  ctx.moveTo(G.x0, G.y0 + G.hh);
  ctx.lineTo(G.x1, G.y0 + G.hh);
  ctx.moveTo(G.cx0, G.y0);
  ctx.lineTo(G.cx0, G.y1);
  ctx.moveTo(G.cx1, G.y0);
  ctx.lineTo(G.cx1, G.y1);
  for (let f = 1; f < G.frames; f++) {
    ctx.moveTo(G.cellX[f], G.y0);
    ctx.lineTo(G.cellX[f], G.y1);
  }
  if (G.players > 1) {
    ctx.moveTo(G.x0, G.rowY[1]);
    ctx.lineTo(G.x1, G.rowY[1]);
  }
  ctx.stroke();
  // mark boxes as a dimmer line
  ctx.lineWidth = Math.max(1, lw * 0.5);
  ctx.globalAlpha = 0.75;
  ctx.beginPath();
  for (let s = 0; s < G.players; s++) {
    for (let f = 0; f < G.frames; f++) {
      const nb = f === G.frames - 1 ? 3 : 2;
      markBox(G, f, 0, nb, G.rowY[s], G.rowH[s]);
      const x0 = _bx;
      const y0 = _by;
      const hh = _bh;
      const bw = _bw;
      ctx.moveTo(x0, y0 + hh);
      ctx.lineTo(x0 + bw * nb, y0 + hh);
      for (let i = 0; i < nb; i++) {
        ctx.moveTo(x0 + bw * i, y0);
        ctx.lineTo(x0 + bw * i, y0 + hh);
      }
      ctx.moveTo(x0 + bw * nb, y0);
      ctx.lineTo(x0 + bw * nb, y0 + hh);
    }
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
  // header type
  const s = pxSize(G.hh * 0.64);
  const ty = G.y0 + (G.hh - 7 * s) / 2;
  ctx.beginPath();
  for (let f = 0; f < G.frames; f++) {
    pxPath(ctx, String(f + 1), (G.cellX[f] + G.cellX[f + 1]) / 2, ty, s, 1);
  }
  ctx.fillStyle = C1.head;
  ctx.fill();
  ctx.beginPath();
  pxPath(ctx, 'NAME', (G.x0 + G.cx0) / 2, ty, s, 1);
  pxPath(ctx, 'TOT', (G.cx1 + G.x1) / 2, ty, s, 1);
  ctx.fill();
  ctx.restore();
}

function over1(ctx, G) {
  const w = G.w;
  const h = G.h;
  const r = G.pad * 0.9;
  const iw = G.x1 - G.x0;
  const ih = G.y1 - G.y0;
  ctx.save();
  ctx.beginPath();
  rrect(ctx, G.x0, G.y0, iw, ih, r);
  ctx.clip();
  // scanlines
  const step = Math.max(2, Math.round(h / 36));
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  for (let y = G.y0 + step / 2; y < G.y1; y += step) ctx.rect(G.x0, y, iw, step / 2);
  ctx.fill();
  // a faint shadow-mask stripe
  ctx.fillStyle = 'rgba(255,0,60,0.025)';
  ctx.beginPath();
  for (let x = G.x0; x < G.x1; x += 3) ctx.rect(x, G.y0, 1, ih);
  ctx.fill();
  // round glass: dark corners
  const v = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h * 4) * 0.2, w / 2, h / 2, Math.max(w, h * 3) * 0.62);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, 'rgba(0,0,0,0.6)');
  ctx.fillStyle = v;
  ctx.fillRect(G.x0, G.y0, iw, ih);
  // the reflection of a window
  const g = ctx.createLinearGradient(G.x0, G.y0, G.x0 + iw * 0.4, G.y1);
  g.addColorStop(0, 'rgba(190,230,255,0.10)');
  g.addColorStop(0.5, 'rgba(190,230,255,0.02)');
  g.addColorStop(1, 'rgba(190,230,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(G.x0, G.y0);
  ctx.lineTo(G.x0 + iw * 0.5, G.y0);
  ctx.lineTo(G.x0 + iw * 0.3, G.y1);
  ctx.lineTo(G.x0, G.y1);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function dyn1(ctx, G, m, now) {
  const frames = G.frames;
  const cur = clamp((m.frame | 0) - 1, 0, frames - 1);
  const glow = 0.2 + 0.1 * Math.sin(now / 1400);
  const blink = ((now / 450) | 0) % 2 === 0;
  for (let s = 0; s < G.players; s++) {
    const ry = G.rowY[s];
    const rh = G.rowH[s];
    const on = s === m.turn && G.players > 1;
    const sheet = m.sheets && m.sheets[s];
    // name
    const raw = (m.names && m.names[s]) || (s ? 'TWO' : 'ONE');
    const ns = Math.max(1, Math.min(pxSize(rh * (on ? 0.32 : 0.4)), Math.floor(((G.nameW - 8) / (Math.max(raw.length, 4) * 6)) * 2) / 2));
    const maxCh = Math.max(1, Math.floor((G.nameW - 6) / (6 * ns)));
    const name = raw.length > maxCh ? raw.slice(0, maxCh) : raw;
    const ny = ry + (rh - 7 * ns) / 2;
    if (on) {
      ctx.fillStyle = blink ? C1.name : '#1d6a2a';
      ctx.fillRect(G.x0 + 2, ny - ns, name.length * 6 * ns + ns * 2, 9 * ns);
    }
    ctx.beginPath();
    pxPath(ctx, name, G.x0 + 3 + ns, ny, ns, 0);
    pxFill(ctx, on && blink ? '#031' : C1.name, ns, on && blink ? 0 : glow);
    // marks
    const ms = Math.max(1, Math.min(pxSize(rh * 0.46 * 0.74), Math.floor(((Math.min(G.unit * 0.38, rh * 0.46 * 1.15) * 0.8) / 5) * 2) / 2));
    for (let f = 0; f < frames; f++) {
      const nb = f === frames - 1 ? 3 : 2;
      for (let i = 0; i < nb; i++) {
        const ch = markAt(sheet, f, i, frames);
        if (!ch) continue;
        markBox(G, f, i, nb, ry, rh);
        const gx = _bx + (_bw - 5 * ms) / 2;
        const gy = _by + (_bh - 7 * ms) / 2;
        if (ch === 'X') {
          ctx.fillStyle = C1.strike;
          ctx.fillRect(_bx + 1, _by + 1, _bw - 1, _bh - 1);
          ctx.beginPath();
          pxGlyph(ctx, 'X', gx, gy, ms);
          ctx.fillStyle = '#16000c';
          ctx.fill();
        } else {
          ctx.beginPath();
          pxGlyph(ctx, ch, gx, gy, ms);
          pxFill(ctx, ch === 'F' ? C1.red : ch === '-' ? '#8a9aa6' : C1.mark, ms, glow);
        }
      }
      const fr = sheet && sheet[f];
      if (fr && fr.cum !== null && fr.cum !== undefined) {
        const top = ry + rh * 0.46;
        const ah = ry + rh - top;
        digits(fr.cum);
        const cw = G.cellX[f + 1] - G.cellX[f];
        const cs = Math.max(1, Math.min(pxSize(ah * 0.62), Math.floor(((cw * 0.72) / (_digN * 6 - 1)) * 2) / 2));
        ctx.beginPath();
        pxPath(ctx, String(fr.cum), (G.cellX[f] + G.cellX[f + 1]) / 2, top + (ah - 7 * cs) / 2, cs, 1);
        pxFill(ctx, C1.cum, cs, glow);
      }
    }
    // the total
    const sc = (m.scores && m.scores[s]) || 0;
    digits(sc);
    const ts = Math.max(1, Math.min(pxSize(rh * 0.6), Math.floor((((G.totW - 4) * 0.9) / (Math.max(_digN, 3) * 6 - 1)) * 2) / 2));
    ctx.beginPath();
    pxPath(ctx, String(sc), (G.cx1 + G.x1) / 2, ry + (rh - 7 * ts) / 2, ts, 1);
    pxFill(ctx, C1.total, ts, glow * 1.4);
    // the frame being bowled
    if (on && blink) {
      const x = G.cellX[cur];
      ctx.strokeStyle = C1.mark;
      ctx.lineWidth = Math.max(1, Math.floor(G.h / 70));
      ctx.strokeRect(x + 1.5, ry + 1.5, G.cellX[cur + 1] - x - 3, rh - 3);
    }
  }
  // a slow band of refresh rolls down the glass
  const ph = ((now / 5200) % 1.4) - 0.2;
  const by = G.y0 + ph * (G.y1 - G.y0);
  ctx.fillStyle = 'rgba(140,230,255,0.045)';
  const bh = (G.y1 - G.y0) * 0.14;
  const y0 = Math.max(G.y0, by);
  const y1 = Math.min(G.y1, by + bh);
  if (y1 > y0) ctx.fillRect(G.x0, y0, G.x1 - G.x0, y1 - y0);
}

function small1(ctx, G, word, tm, now) {
  const a = 1 - ease((tm - (CALL_MS - 300)) / 300);
  if (a <= 0) return;
  const s = pxSize(G.hh * 0.95);
  const w = word.length * 6 * s + s * 4;
  const cx = Math.round((G.cx0 + G.cx1) / 2);
  const y = G.y0 + (G.hh - 7 * s) / 2;
  ctx.save();
  ctx.globalAlpha = a;
  const flash = ((tm / 110) | 0) % 2 === 0;
  ctx.fillStyle = flash ? '#ff3da8' : '#ffe45e';
  ctx.fillRect(cx - w / 2, y - s * 1.5, w, s * 10);
  ctx.beginPath();
  pxPath(ctx, word, cx, y, s, 1);
  ctx.fillStyle = '#10000a';
  ctx.fill();
  ctx.restore();
}

// ================================================================ look 2: neon tubes and LED dots

const N2 = {
  bg: '#05030b', cyan: '#27eaff', cyanCore: '#dffcff', pink: '#ff2fd0', pinkCore: '#ffe0f8', lime: '#8cff3a', limeCore: '#f2ffe0',
  amber: '#ffb02e', amberCore: '#fff0c8', red: '#ff4040', redCore: '#ffe0e0', blue: '#5b7bff', blueCore: '#e6ecff', dim: '#1a5f86',
};

/** Stroke the path with a tube's glow: halo, body, hot core. */
function neonStroke(ctx, color, core, lw, a) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.1 * a;
  ctx.lineWidth = lw * 4.8;
  ctx.stroke();
  ctx.globalAlpha = 0.22 * a;
  ctx.lineWidth = lw * 2.5;
  ctx.stroke();
  ctx.globalAlpha = a;
  ctx.lineWidth = lw;
  ctx.stroke();
  ctx.globalAlpha = 0.85 * a;
  ctx.strokeStyle = core;
  ctx.lineWidth = lw * 0.36;
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/** Dots of a number, lit ones with a halo, in an optional dim grid. */
function ledNum(ctx, v, cx, cy, d, color, halo, unlit) {
  digits(v);
  const total = _digN * 6 * d - d;
  const x0 = cx - total / 2 + d / 2;
  const y0 = cy - 3 * d;
  const r = d * 0.4;
  if (unlit) {
    ctx.beginPath();
    for (let k = 0; k < _digN; k++) {
      for (let i = 0; i < 35; i++) {
        const px = x0 + k * 6 * d + (i % 5) * d;
        const py = y0 + ((i / 5) | 0) * d;
        ctx.rect(px - r * 0.5, py - r * 0.5, r, r);
      }
    }
    ctx.fillStyle = unlit;
    ctx.fill();
  }
  for (let pass = 0; pass < 2; pass++) {
    ctx.beginPath();
    const rr = pass ? r : r * 1.9;
    for (let k = 0; k < _digN; k++) {
      const g = PIX[String.fromCharCode(48 + _dig[k])];
      for (let i = 0; i < 35; i++) {
        if (!g[i]) continue;
        const px = x0 + k * 6 * d + (i % 5) * d;
        const py = y0 + ((i / 5) | 0) * d;
        ctx.moveTo(px + rr, py);
        ctx.arc(px, py, rr, 0, TAU);
      }
    }
    ctx.globalAlpha = pass ? 1 : 0.2;
    ctx.fillStyle = pass ? color : halo;
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function base2(ctx, G) {
  const w = G.w;
  const h = G.h;
  ctx.fillStyle = N2.bg;
  ctx.fillRect(0, 0, w, h);
  // the sign's outer tube
  const lw = Math.max(1, h / 85);
  ctx.beginPath();
  rrect(ctx, G.pad * 0.45, G.pad * 0.45, w - G.pad * 0.9, h - G.pad * 0.9, G.pad * 0.9);
  neonStroke(ctx, N2.pink, N2.pinkCore, lw * 0.9, 0.8);
  // rows and frames, in dim cyan
  const iw = G.x1 - G.x0;
  ctx.beginPath();
  for (let s = 0; s < G.players; s++) {
    rrect(ctx, G.x0, G.rowY[s], iw, G.rowH[s], 3);
    ctx.moveTo(G.cx0, G.rowY[s]);
    ctx.lineTo(G.cx0, G.rowY[s] + G.rowH[s]);
    ctx.moveTo(G.cx1, G.rowY[s]);
    ctx.lineTo(G.cx1, G.rowY[s] + G.rowH[s]);
    for (let f = 1; f < G.frames; f++) {
      ctx.moveTo(G.cellX[f], G.rowY[s]);
      ctx.lineTo(G.cellX[f], G.rowY[s] + G.rowH[s]);
    }
  }
  neonStroke(ctx, N2.dim, '#7fc8ff', lw * 0.6, 0.85);
  // mark boxes
  ctx.beginPath();
  for (let s = 0; s < G.players; s++) {
    for (let f = 0; f < G.frames; f++) {
      const nb = f === G.frames - 1 ? 3 : 2;
      for (let i = 0; i < nb; i++) {
        markBox(G, f, i, nb, G.rowY[s], G.rowH[s]);
        rrect(ctx, _bx, _by, _bw, _bh, 2);
      }
    }
  }
  neonStroke(ctx, N2.dim, '#6fb0e8', lw * 0.4, 0.7);
  // header numbers as little tubes
  const gh = G.hh * 0.62;
  ctx.beginPath();
  for (let f = 0; f < G.frames; f++) {
    digits(f + 1);
    const dw = gh * 0.56;
    const cx = (G.cellX[f] + G.cellX[f + 1]) / 2;
    const x0 = cx - (_digN * dw * 1.3 - dw * 0.3) / 2;
    for (let k = 0; k < _digN; k++) glyphPath(ctx, String.fromCharCode(48 + _dig[k]), x0 + k * dw * 1.3, G.y0 + G.hh * 0.5 - gh / 2 + 1, dw, gh, 1, 0, 0);
  }
  neonStroke(ctx, N2.cyan, N2.cyanCore, Math.max(0.9, lw * 0.5), 0.85);
}

function over2(ctx, G) {
  const g = ctx.createRadialGradient(G.w / 2, G.h / 2, 0, G.w / 2, G.h / 2, Math.max(G.w, G.h * 3) * 0.6);
  g.addColorStop(0, 'rgba(90,0,110,0.10)');
  g.addColorStop(1, 'rgba(0,0,0,0.35)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, G.w, G.h);
}

/** Text as a tube: halo strokes, then a bright fill. Font and baseline already set. */
function neonText(ctx, str, x, y, fs, color, core, a, maxW) {
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.14 * a;
  ctx.lineWidth = fs * 0.34;
  ctx.strokeText(str, x, y, maxW);
  ctx.globalAlpha = 0.3 * a;
  ctx.lineWidth = fs * 0.16;
  ctx.strokeText(str, x, y, maxW);
  ctx.globalAlpha = a;
  ctx.fillStyle = color;
  ctx.fillText(str, x, y, maxW);
  ctx.globalAlpha = 0.5 * a;
  ctx.fillStyle = core;
  ctx.fillText(str, x, y, maxW);
  ctx.globalAlpha = 1;
}

function dyn2(ctx, G, m, now) {
  const frames = G.frames;
  const cur = clamp((m.frame | 0) - 1, 0, frames - 1);
  for (let s = 0; s < G.players; s++) {
    const ry = G.rowY[s];
    const rh = G.rowH[s];
    const on = s === m.turn && G.players > 1;
    const sheet = m.sheets && m.sheets[s];
    const dim = G.players > 1 && !on ? 0.62 : 1;
    const lw = clamp(rh * 0.05, 0.9, 2.6);
    // name
    const fs = clamp(rh * (on ? 0.34 : 0.42), 7, 24);
    ctx.font = `bold ${fs}px ${F_TUBE}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const flick = on ? 0.8 + 0.2 * hash(((now / 90) | 0) * 7 + s) : 1;
    neonText(ctx, (m.names && m.names[s]) || (s ? 'TWO' : 'ONE'), G.x0 + 5, ry + rh * 0.52, fs, N2.pink, N2.pinkCore, dim * flick, G.nameW - 8);
    // marks
    for (let f = 0; f < frames; f++) {
      const nb = f === frames - 1 ? 3 : 2;
      for (let i = 0; i < nb; i++) {
        const ch = markAt(sheet, f, i, frames);
        if (!ch) continue;
        markBox(G, f, i, nb, ry, rh);
        let col = N2.cyan;
        let core = N2.cyanCore;
        if (ch === 'X') { col = N2.pink; core = N2.pinkCore; } else if (ch === '/') { col = N2.lime; core = N2.limeCore; } else if (ch === 'F') { col = N2.red; core = N2.redCore; } else if (ch === '-') { col = N2.blue; core = N2.blueCore; }
        if (ch === 'X') {
          ctx.fillStyle = 'rgba(255,47,208,0.22)';
          ctx.fillRect(_bx + 1, _by + 1, _bw - 2, _bh - 2);
        }
        ctx.beginPath();
        const gw = ch === '/' ? _bw * 0.6 : ch === 'X' ? _bw * 0.5 : _bw * 0.44;
        glyphPath(ctx, ch, _bx + (_bw - gw) / 2, _by + _bh * 0.17, gw, _bh * 0.66, 1, 0, 0);
        neonStroke(ctx, col, core, lw * 0.9, dim);
      }
      const fr = sheet && sheet[f];
      if (fr && fr.cum !== null && fr.cum !== undefined) {
        const top = ry + rh * 0.46;
        const ah = ry + rh - top;
        digits(fr.cum);
        const cw = G.cellX[f + 1] - G.cellX[f];
        const d = Math.min((ah * 0.66) / 7, (cw * 0.86) / (_digN * 6 - 1));
        ctx.globalAlpha = dim;
        ledNum(ctx, fr.cum, (G.cellX[f] + G.cellX[f + 1]) / 2, top + ah * 0.52, d, N2.lime, N2.lime, null);
        ctx.globalAlpha = 1;
      }
    }
    // the total, on a dot display
    const sc = (m.scores && m.scores[s]) || 0;
    digits(Math.max(sc, 0));
    const nd = Math.max(_digN, 3);
    const d = Math.min((rh * 0.62) / 7, ((G.totW - 4) / (nd * 6 - 1)));
    ctx.globalAlpha = dim;
    ledNum(ctx, sc, (G.cx1 + G.x1) / 2, ry + rh * 0.5, d, N2.amber, N2.amber, '#2c1c06');
    ctx.globalAlpha = 1;
    if (on) {
      const x = G.cellX[cur];
      const a = 0.7 + 0.3 * hash(((now / 70) | 0) + 31);
      ctx.beginPath();
      rrect(ctx, x + 1.5, ry + 1.5, G.cellX[cur + 1] - x - 3, rh - 3, 3);
      neonStroke(ctx, N2.pink, N2.pinkCore, lw, a);
    }
  }
}

function small2(ctx, G, word, tm, now) {
  const a = (1 - ease((tm - (CALL_MS - 300)) / 300)) * (tm < 250 ? hash(((tm / 40) | 0) + 3) > 0.35 ? 1 : 0.2 : 1);
  if (a <= 0) return;
  const fs = Math.max(8, G.hh * 1.15);
  ctx.save();
  ctx.font = `bold ${fs}px ${F_TUBE}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const cx = (G.cx0 + G.cx1) / 2;
  const cy = G.y0 + G.hh * 0.5;
  const tw = ctx.measureText(word).width + fs * 0.8;
  ctx.fillStyle = 'rgba(5,3,11,0.88)';
  ctx.fillRect(cx - tw / 2, cy - fs * 0.62, tw, fs * 1.24);
  ctx.beginPath();
  rrect(ctx, cx - tw / 2, cy - fs * 0.62, tw, fs * 1.24, fs * 0.3);
  neonStroke(ctx, N2.cyan, N2.cyanCore, Math.max(1, fs * 0.08), a);
  neonText(ctx, word, cx, cy + fs * 0.04, fs, N2.pink, N2.pinkCore, a, tw);
  ctx.restore();
}

// ================================================================ the calls, look 0: paper slip and rubber stamp
// All the calls are drawn in a local box 400 x 200 centred on (0, 0), scaled by the caller.

const STAMP_RED = '#b5251d';

/** A grease-pencil polyline, drawn up to the share p of its length. pts is flat x,y. */
function pencilPoly(ctx, pts, p, seed, lw, c1, c2) {
  if (p <= 0) return;
  const n = pts.length >> 1;
  const last = Math.min(1, p) * (n - 1);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let pass = 0; pass < 2; pass++) {
    ctx.beginPath();
    let px = 0;
    let py = 0;
    for (let i = 0; i < n; i++) {
      if (i - 1 > last) break;
      let x = pts[2 * i] + jit(seed * 31 + i * 2 + pass * 500) * lw * 0.55;
      let y = pts[2 * i + 1] + jit(seed * 31 + i * 2 + 1 + pass * 500) * lw * 0.55;
      if (i > last) {
        const f = last - (i - 1);
        x = px + (x - px) * f;
        y = py + (y - py) * f;
      }
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      px = x;
      py = y;
    }
    ctx.lineWidth = pass ? lw * 0.5 : lw;
    ctx.strokeStyle = pass ? c2 : c1;
    ctx.stroke();
  }
}

const _two = [0, 0, 0, 0];
function pLine(ctx, x1, y1, x2, y2, p, seed, lw, c1, c2) {
  _two[0] = x1; _two[1] = y1; _two[2] = x2; _two[3] = y2;
  pencilPoly(ctx, _two, p, seed, lw, c1, c2);
}

const PIN_PTS = [-9, 36, -13, 18, -9, 0, -5, -10, -8, -20, -4, -32, 4, -32, 8, -20, 5, -10, 9, 0, 13, 18, 9, 36, -9, 36];

/** A pencil circle (a ball) with its three holes, turned by `turn` rad. */
function pencilBall(ctx, cx, cy, r, turn, p, seed, lw) {
  const pts = [];
  for (let i = 0; i <= 14; i++) pts.push(cx + Math.cos(i * TAU / 14 + 0.6) * r, cy + Math.sin(i * TAU / 14 + 0.6) * r * 0.98);
  pencilPoly(ctx, pts, p, seed, lw, GR1, GR2);
  if (p >= 1) {
    ctx.fillStyle = GR2;
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = turn + i * 0.55 + 0.4;
      const hx = cx + Math.cos(a) * r * 0.42;
      const hy = cy + Math.sin(a) * r * 0.42;
      ctx.moveTo(hx + lw, hy);
      ctx.arc(hx, hy, lw * 0.9, 0, TAU);
    }
    ctx.fill();
  }
}

const stamps = {};
/** The stamp's picture, with its worn patches knocked out. Null without a DOM. */
function stampImage(word, color, R) {
  const key = `${word}|${R}`;
  if (stamps[key]) return stamps[key];
  const cv = makeCanvas(240 * R, 86 * R);
  if (!cv) return null;
  const c = cv.getContext('2d');
  c.scale(R, R);
  c.strokeStyle = color;
  c.fillStyle = color;
  c.lineWidth = 4;
  c.beginPath();
  rrect(c, 3, 3, 234, 80, 9);
  c.stroke();
  c.lineWidth = 1.6;
  c.beginPath();
  rrect(c, 9, 9, 222, 68, 5);
  c.stroke();
  c.font = `800 58px ${F_STAMP}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(word, 120, 45, 204);
  // worn patches
  c.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 150; i++) {
    c.globalAlpha = 0.45 + hash(i * 5 + 4) * 0.5;
    const r = 0.5 + hash(i * 5 + 3) * 1.8;
    c.fillRect(hash(i * 5 + 1) * 240, hash(i * 5 + 2) * 86, r * (1 + hash(i) * 2), r);
  }
  c.globalAlpha = 0.5;
  c.fillRect(0, 30 + hash(word.length) * 20, 240, 1.2);
  c.globalAlpha = 1;
  stamps[key] = cv;
  return cv;
}

function drawStamp(ctx, S, word, color, x, y, rot, t0, t, R) {
  const u = t - t0;
  if (u < 0) return;
  const land = 110;
  const sc = 1 + 1.2 * (1 - ease(u / land)) + 0.05 * Math.max(0, 1 - (u - land) / 140);
  const a = ease(u / 60);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.globalAlpha *= a;
  ctx.scale(sc, sc);
  const img = stampImage(word, color, R);
  if (img) ctx.drawImage(img, -120, -43, 240, 86);
  else {
    ctx.fillStyle = color;
    ctx.font = `800 58px ${F_STAMP}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(word, 0, 2, 204);
  }
  ctx.restore();
  // impact: ink flecks flung out where it lands
  if (u > land - 30 && u < land + 420) {
    const q = (u - (land - 30)) / 450;
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha *= (1 - q) * 0.8;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < 14; i++) {
      const a2 = i * 0.9 + 0.3;
      const rx = 128 + q * 26 + (i % 3) * 5;
      const ry = 50 + q * 20 + (i % 3) * 4;
      const l = 7 + hash(i + 9) * 8;
      ctx.moveTo(Math.cos(a2) * rx, Math.sin(a2) * ry);
      ctx.lineTo(Math.cos(a2) * (rx + l), Math.sin(a2) * (ry + l * 0.7));
    }
    ctx.stroke();
    ctx.restore();
  }
}

function pencilX(ctx, cx, cy, s, t, ta, seed, lw) {
  pLine(ctx, cx - s, cy - s, cx + s, cy + s, seg(t, ta, ta + 200), seed, lw, RD1, RD2);
  pLine(ctx, cx + s, cy - s, cx - s, cy + s, seg(t, ta + 190, ta + 380), seed + 4, lw, RD1, RD2);
}

function pencilBurst(ctx, cx, cy, r0, t, ta, seed, lw) {
  const q = seg(t, ta, ta + 420);
  if (q <= 0 || q >= 1) return;
  ctx.save();
  ctx.globalAlpha *= 1 - q;
  ctx.beginPath();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU + jit(seed + i) * 0.1;
    const r1 = r0 + q * 14;
    const r2 = r1 + 8 + hash(seed + i) * 8;
    ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
  }
  ctx.lineCap = 'round';
  ctx.lineWidth = lw;
  ctx.strokeStyle = RD2;
  ctx.stroke();
  ctx.restore();
}

function turkeyDoodle(ctx, ox, oy, p, lw) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(ox - 70, oy - 70, 140 * p, 140);
  ctx.clip();
  const pts = [];
  // the fan: five feathers
  for (let k = 0; k < 5; k++) {
    const a = (-170 + k * 32) * Math.PI / 180;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const cx = ox - 8 + dx * 36;
    const cy = oy + 8 + dy * 36;
    pts.length = 0;
    pts.push(ox - 8, oy + 8);
    for (let i = 0; i <= 10; i++) {
      const b = Math.PI + (i / 10) * TAU;
      const ex = Math.cos(b) * 10;
      const ey = Math.sin(b) * 5;
      pts.push(cx + dx * ex - dy * ey, cy + dy * ex + dx * ey);
    }
    pencilPoly(ctx, pts, 1, 70 + k, lw, k % 2 ? RD1 : GR1, k % 2 ? RD2 : GR2);
  }
  // body, head, beak, legs
  pts.length = 0;
  for (let i = 0; i <= 12; i++) pts.push(ox + Math.cos(i * TAU / 12 + 0.5) * 21, oy + 16 + Math.sin(i * TAU / 12 + 0.5) * 15);
  pencilPoly(ctx, pts, 1, 90, lw, GR1, GR2);
  pts.length = 0;
  for (let i = 0; i <= 9; i++) pts.push(ox + 24 + Math.cos(i * TAU / 9) * 7, oy - 4 + Math.sin(i * TAU / 9) * 7);
  pencilPoly(ctx, pts, 1, 91, lw, GR1, GR2);
  pencilPoly(ctx, [ox + 31, oy - 6, ox + 40, oy - 3, ox + 31, oy - 1], 1, 92, lw, RD1, RD2);
  pencilPoly(ctx, [ox + 28, oy + 1, ox + 29, oy + 9], 1, 93, lw, RD1, RD2);
  pLine(ctx, ox - 4, oy + 30, ox - 6, oy + 44, 1, 94, lw, GR1, GR2);
  pLine(ctx, ox + 8, oy + 30, ox + 10, oy + 44, 1, 95, lw, GR1, GR2);
  pencilPoly(ctx, [ox - 12, oy + 45, ox - 6, oy + 44, ox, oy + 46], 1, 96, lw, GR1, GR2);
  pencilPoly(ctx, [ox + 4, oy + 45, ox + 10, oy + 44, ox + 16, oy + 46], 1, 97, lw, GR1, GR2);
  ctx.fillStyle = GR2;
  ctx.beginPath();
  ctx.arc(ox + 26, oy - 6, 1.4, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function call0(ctx, kind, t, R) {
  const a = ease(t / 160) * (1 - ease((t - (CALL_MS - 380)) / 380));
  if (a <= 0) return;
  const tilt = kind === 'gutter' ? 0.045 : kind === 'foul' ? 0.03 : -0.03;
  const drop = easeBack(t / 380);
  ctx.save();
  ctx.globalAlpha = a;
  ctx.translate(0, (1 - drop) * -260);
  ctx.rotate(tilt + (1 - drop) * 0.12);
  // the slip: a torn-off scoring slip
  ctx.fillStyle = 'rgba(0,0,0,0.32)';
  ctx.fillRect(-175, -66, 360, 150);
  const pg = ctx.createLinearGradient(-180, -75, 180, 75);
  pg.addColorStop(0, '#f7efd8');
  pg.addColorStop(1, '#e9dcb8');
  ctx.fillStyle = pg;
  ctx.beginPath();
  ctx.moveTo(-180, -75);
  for (let i = 0; i <= 36; i++) ctx.lineTo(-180 + i * 10, -75 + (i % 2 ? 4 : 0) + jit(i + 400) * 1.2);
  ctx.lineTo(180, 75);
  ctx.lineTo(-180, 75);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(70,110,140,0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let y = -50; y < 75; y += 18) { ctx.moveTo(-180, y); ctx.lineTo(180, y); }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(190,60,50,0.45)';
  ctx.beginPath();
  ctx.moveTo(-52, -75);
  ctx.lineTo(-52, 75);
  ctx.stroke();
  // a strip of tape
  ctx.save();
  ctx.translate(-120, -76);
  ctx.rotate(-0.08);
  ctx.fillStyle = 'rgba(225,205,140,0.7)';
  ctx.fillRect(-26, -7, 52, 15);
  ctx.restore();

  const lw = 3.2;
  let ts = 900;
  let word = WORD[kind];
  let color = STAMP_RED;
  let sx = 66;
  let sy = 4;
  let rot = -0.06;
  if (kind === 'strike') {
    pencilX(ctx, -112, 0, 38, t, 330, 3, lw);
    pencilBurst(ctx, -112, 0, 54, t, 700, 5, 2);
  } else if (kind === 'double') {
    ts = 1150;
    pencilX(ctx, -142, -6, 24, t, 300, 6, lw);
    pencilX(ctx, -86, 8, 24, t, 640, 8, lw);
    pencilBurst(ctx, -142, -6, 38, t, 580, 5, 2);
    pencilBurst(ctx, -86, 8, 38, t, 920, 9, 2);
  } else if (kind === 'turkey') {
    ts = 1300;
    turkeyDoodle(ctx, -118, -6, easeOut(seg(t, 300, 1150)), 2.6);
    pencilX(ctx, 8, -42, 15, t, 400, 11, 2.6);
    pencilX(ctx, 66, -42, 15, t, 750, 13, 2.6);
    pencilX(ctx, 124, -42, 15, t, 1100, 15, 2.6);
    sy = 20;
  } else if (kind === 'spare') {
    color = '#1f4a96';
    // two score boxes: the first ball, then the slash
    ctx.lineWidth = 2;
    ctx.strokeStyle = GR2;
    ctx.strokeRect(-172, -28, 54, 56);
    ctx.strokeRect(-114, -28, 54, 56);
    pencilGlyph(ctx, '7', -157, -14, 24, 30, 21, 3, false);
    pLine(ctx, -70, -24, -104, 24, seg(t, 380, 640), 22, lw + 0.8, RD1, RD2);
    ts = 800;
  } else if (kind === 'gutter') {
    color = '#3a3a44';
    ts = 1250;
    const p = seg(t, 350, 1350);
    // the lane, the gutter beside it
    pLine(ctx, -172, -50, -62, -50, seg(t, 250, 450), 31, 2.4, GR1, GR2);
    pLine(ctx, -172, -6, -62, -6, seg(t, 300, 500), 32, 2.4, GR1, GR2);
    pLine(ctx, -172, 22, -62, 22, seg(t, 350, 550), 33, 2.4, GR1, GR2);
    const bx = -158 + p * 80;
    const dp = seg(p, 0.4, 0.75);
    const by = -28 + 34 * dp * dp;
    pencilBall(ctx, bx, by, 15, p * 9, seg(t, 300, 500), 34, 2.4);
    sy = 6;
    rot = 0.07;
  } else if (kind === 'foul') {
    ts = 950;
    pLine(ctx, -172, 20, -62, 20, seg(t, 250, 520), 41, 4.5, RD1, RD2);
    // a shoe steps over the line
    const sp = easeOut(seg(t, 450, 800));
    ctx.save();
    ctx.translate(-126 - (1 - sp) * 40, 4);
    pencilPoly(ctx, SHOE, 1, 42, 2.6, GR1, GR2);
    ctx.restore();
    // a circled F
    const cp = seg(t, 800, 1050);
    const cp2 = [];
    for (let i = 0; i <= 14; i++) cp2.push(-146 + Math.cos(i * TAU / 14 - 1.2) * 20, -34 + Math.sin(i * TAU / 14 - 1.2) * 20);
    pencilPoly(ctx, cp2, cp, 43, 2.6, RD1, RD2);
    if (cp > 0.4) pencilGlyph(ctx, 'F', -153, -44, 14, 20, 44, 2.6, true);
    rot = 0.04;
  } else if (kind === 'split') {
    ts = 1000;
    const p1 = seg(t, 300, 650);
    const p2 = seg(t, 550, 900);
    ctx.save();
    ctx.translate(-150, 6);
    pencilPoly(ctx, PIN_PTS, p1, 51, 2.6, GR1, GR2);
    ctx.restore();
    ctx.save();
    ctx.translate(-76, 6);
    pencilPoly(ctx, PIN_PTS, p2, 52, 2.6, GR1, GR2);
    ctx.restore();
    pencilPoly(ctx, [-132, -4, -118, -4, -124, -9, -118, -4, -124, 1], seg(t, 800, 1000), 53, 2.2, RD1, RD2);
    pencilPoly(ctx, [-94, -4, -108, -4, -102, -9, -108, -4, -102, 1], seg(t, 800, 1000), 54, 2.2, RD1, RD2);
    color = '#5a2a7a';
  }
  drawStamp(ctx, 1, word, color, sx, sy, rot, ts, t, R);
  if (kind === 'split' && t > ts + 380) {
    // a crack runs through the stamp
    pencilPoly(ctx, [sx - 6, sy - 46, sx + 6, sy - 24, sx - 8, sy - 6, sx + 7, sy + 14, sx - 3, sy + 44], seg(t, ts + 380, ts + 650), 55, 3, GR1, GR2);
  }
  ctx.restore();
}

function easeIn3(x) { x = clamp(x, 0, 1); return x * x; }

// the outline of a sole, to be set at an offset
const SHOE_BASE = [-6, -30, 8, -30, 14, -10, 12, 12, 10, 34, -6, 36, -12, 14, -10, -8, -6, -30];
const SHOE = SHOE_BASE;

// ================================================================ the calls, look 1: blocky pixel animations
// A screen of 80 x 40 chunky pixels, each 5 units of the local box.

const P1 = 5;
const PAL1 = {
  W: '#f4f4ee', R: '#e83a3a', G: '#8a8f98', B: '#2a3cff', H: '#9aa8ff', K: '#0a0a14', Y: '#ffe45e', O: '#ff9a2e',
  P: '#ff3da8', C: '#27eaff', L: '#5cff6c', N: '#9a6228', D: '#5a3818', T: '#e8b86a', S: '#3a3f4c', M: '#7a4a1c',
};
const CYC = ['#ffe45e', '#ff3da8', '#27eaff', '#f4f4ee'];

const PIN5 = [
  '.WWW.',
  '.WWW.',
  '..W..',
  '.RRR.',
  '.WWW.',
  'WWWWG',
  'WWWWG',
  '.WWG.',
  '.GGG.',
];
const BALL7A = [
  '..BBB..',
  '.BHHBB.',
  'BHHBBBB',
  'BBBBKBB',
  'BBBKKBB',
  '.BBBBB.',
  '..BBB..',
];
const BALL7B = [
  '..BBB..',
  '.BBBBB.',
  'BBBKBBB',
  'BBKKBBB',
  'BBBBBHB',
  '.BBBHH.',
  '..BBB..',
];

function gRect(ctx, gx, gy, w, h, color) {
  ctx.fillStyle = color;
  ctx.fillRect(-200 + gx * P1, -100 + gy * P1, w * P1 + 0.4, h * P1 + 0.4);
}

function gSprite(ctx, rows, gx, gy, flipX, flipY) {
  const h = rows.length;
  gx = Math.round(gx);
  gy = Math.round(gy);
  for (let r = 0; r < h; r++) {
    const row = rows[flipY ? h - 1 - r : r];
    const w = row.length;
    for (let c = 0; c < w; c++) {
      const ch = row.charAt(flipX ? w - 1 - c : c);
      if (ch === '.') continue;
      ctx.fillStyle = PAL1[ch];
      ctx.fillRect(-200 + (gx + c) * P1, -100 + (gy + r) * P1, P1 + 0.4, P1 + 0.4);
    }
  }
}

function gText(ctx, str, gx, gy, sc, color, shadow) {
  const x = -200 + Math.round(gx) * P1;
  const y = -100 + Math.round(gy) * P1;
  const s = sc * P1;
  if (shadow) {
    ctx.beginPath();
    pxPath(ctx, str, x + P1, y + P1, s, 0);
    ctx.fillStyle = shadow;
    ctx.fill();
  }
  ctx.beginPath();
  pxPath(ctx, str, x, y, s, 0);
  ctx.fillStyle = color;
  ctx.fill();
}

/** A word whose letters drop in one after another and flash through the colours. */
function gWord(ctx, str, gx, gy, sc, t, t0, per, pal) {
  const adv = 6 * sc;
  for (let i = 0; i < str.length; i++) {
    const u = t - t0 - i * per;
    if (u < 0) continue;
    const off = (1 - easeBack(u / 200)) * -9;
    const col = pal ? pal[(((t / 110) | 0) + i) % pal.length] : CYC[(((t / 110) | 0) + i) % 4];
    gText(ctx, str.charAt(i), gx + i * adv, gy + off, sc, col, '#1a0a24');
  }
}

/** Little stars flying out from a point, from time t0. */
function gStars(ctx, cx, cy, t, t0, n, speed) {
  const u = (t - t0) / 1000;
  if (u < 0 || u > 0.95) return;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + hash(i + 3) * 0.4;
    const sp = speed * (0.45 + hash(i + 11) * 0.75);
    const x = cx + Math.cos(a) * sp * u;
    const y = cy + Math.sin(a) * sp * u * 0.8 + 30 * u * u;
    if (((i + ((u * 14) | 0)) & 1) === 0 && u > 0.5) continue;
    gRect(ctx, x, y, 2, 2, CYC[(i + ((u * 10) | 0)) & 3]);
    if (i % 3 === 0) gRect(ctx, x - 1, y + 0.5, 4, 1, '#ffffff');
  }
}

function gBall(ctx, gx, gy, t) {
  gSprite(ctx, ((t / 90) | 0) % 2 ? BALL7A : BALL7B, gx, gy, false, false);
}

/** Pin i of a rack falling away from the rack's centre once u (seconds) has passed. */
function gFlyingPin(ctx, i, px, py, cx, cy, u, gravity) {
  let dx = px + 2.5 - cx;
  let dy = py + 4 - cy;
  const l = Math.sqrt(dx * dx + dy * dy);
  if (l < 1) { dx = hash(i + 3) - 0.5; dy = -1; } else { dx /= l; dy /= l; }
  const vx = dx * (26 + 22 * hash(i + 17)) + (hash(i + 4) - 0.5) * 14;
  const vy = dy * (20 + 14 * hash(i + 5)) - 16;
  const x = px + vx * u;
  const y = py + vy * u + 0.5 * gravity * u * u;
  if (y > 50 || x < -10 || x > 90) return;
  const f = ((u * 11 + i) | 0) % 4;
  gSprite(ctx, PIN5, x, y, f === 1 || f === 2, f >= 2);
}

function rack(ctx, rows, cx, y0, t, tb, ids) {
  // rows: number of rows (back row has `rows` pins); returns nothing
  const u = (t - tb) / 1000;
  let k = 0;
  for (let r = 0; r < rows; r++) {
    const n = rows - r;
    for (let i = 0; i < n; i++, k++) {
      const px = cx - 4 * n + 1.5 + 8 * i;
      const py = y0 + r * 9;
      if (u < 0) gSprite(ctx, PIN5, px, py, false, false);
      else gFlyingPin(ctx, k + ids, px, py, cx, y0 + rows * 4.5, u, 80);
    }
  }
}

function turkey(ctx, gx, gy, t) {
  const fr = ((t / 120) | 0) % 2;
  const bob = fr ? -1 : 0;
  gy += bob;
  const turn = (t / 200) | 0;
  // the fan: bands of colour round the back, in stripes
  for (let y = 0; y < 13; y++) {
    for (let x = 0; x < 17; x++) {
      const dx = x - 8;
      const dy = y - 12;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > 12.4 || d < 4.6 || dy > -0.5) continue;
      const band = Math.floor((d - 4.6) / 2.7);
      const stripe = (Math.floor((Math.atan2(dy, dx) + 3.15) * 4.3) + (band === 2 ? turn : 0)) % 2 === 0;
      gRect(ctx, gx + x, gy + y, 1, 1, band === 0 ? (stripe ? '#c0521c' : '#a03c14') : band === 1 ? (stripe ? '#ff9a2e' : '#ffc23a') : stripe ? '#e83a3a' : '#ffe45e');
    }
  }
  // body
  for (let y = 0; y < 9; y++) {
    for (let x = 0; x < 13; x++) {
      const ex = (x - 6) / 6.2;
      const ey = (y - 4) / 4.4;
      if (ex * ex + ey * ey <= 1) gRect(ctx, gx + 3 + x, gy + 9 + y, 1, 1, ey > 0.25 ? '#5a3818' : ey < -0.5 ? '#b87832' : '#9a6228');
    }
  }
  // neck, head, beak, wattle
  gRect(ctx, gx + 13, gy + 6, 2, 5, '#9a6228');
  gRect(ctx, gx + 13, gy + 3, 4, 4, '#b87832');
  gRect(ctx, gx + 15, gy + 4, 1, 1, '#0a0a14');
  gRect(ctx, gx + 17, gy + 5, 2, 1, '#ff9a2e');
  gRect(ctx, gx + 16, gy + 7, 1, 2, '#e83a3a');
  gRect(ctx, gx + 14, gy + 2, 2, 1, '#e83a3a');
  // legs, alternating
  const l1 = fr ? 7 : 9;
  const l2 = fr ? 11 : 9.5;
  gRect(ctx, Math.round(gx + l1), gy + 18 - bob, 1, 2, '#e8b86a');
  gRect(ctx, Math.round(gx + l1) - 1, gy + 19 - bob + 1, 3, 1, '#e8b86a');
  gRect(ctx, Math.round(gx + l2), gy + 18 - bob, 1, 2, '#e8b86a');
  gRect(ctx, Math.round(gx + l2), gy + 19 - bob + 1, 3, 1, '#e8b86a');
}

function bowlerStick(ctx, gx, gy, t, withBall) {
  const fr = ((t / 130) | 0) % 2;
  gRect(ctx, gx + 2, gy, 3, 3, '#f4f4ee');
  gRect(ctx, gx + 3, gy + 3, 1, 5, '#27eaff');
  gRect(ctx, gx + 2, gy + 3, 3, 1, '#27eaff');
  // swinging arm with the ball
  gRect(ctx, gx + (fr ? 0 : 1), gy + 4, 2, 1, '#27eaff');
  if (withBall) gRect(ctx, gx - 1 + (fr ? 0 : 1), gy + 5, 3, 3, '#2a3cff');
  gRect(ctx, gx + 4, gy + 4, 2, 1, '#27eaff');
  // legs
  gRect(ctx, gx + (fr ? 1 : 2), gy + 8, 1, 4, '#ffe45e');
  gRect(ctx, gx + (fr ? 5 : 4), gy + 8, 1, 4, '#ffe45e');
  gRect(ctx, gx + (fr ? 0 : 1), gy + 12, 2, 1, '#ff9a2e');
  gRect(ctx, gx + (fr ? 5 : 4), gy + 12, 2, 1, '#ff9a2e');
}

function call1(ctx, kind, t) {
  const inQ = easeOut(seg(t, 0, 240));
  const outQ = 1 - ease(seg(t, CALL_MS - 300, CALL_MS));
  const q = Math.floor(Math.min(inQ, outQ) * 10) / 10;
  if (q <= 0) return;
  ctx.save();
  ctx.beginPath();
  rrect(ctx, -200 * q, -100 * q, 400 * q, 200 * q, 12);
  ctx.clip();
  ctx.fillStyle = '#05060f';
  ctx.fillRect(-200, -100, 400, 200);
  // the room behind the picture: a dim grid like graph paper
  ctx.fillStyle = '#0b1230';
  for (let i = 0; i < 16; i++) ctx.fillRect(-200 + i * 25, -100, 1, 200);
  for (let j = 0; j < 8; j++) ctx.fillRect(-200, -100 + j * 25, 400, 1);

  if (kind === 'strike') {
    const bt = seg(t, 250, 700);
    if (t < 720) gBall(ctx, 37.5, 44 - 18 * bt * bt, t);
    rack(ctx, 4, 40, 2, t, 720, 0);
    gStars(ctx, 40, 24, t, 720, 18, 46);
    gWord(ctx, 'STRIKE', 5, 14, 2, t, 950, 70, null);
  } else if (kind === 'double') {
    const b1 = seg(t, 200, 600);
    const b2 = seg(t, 600, 1000);
    if (t < 620) gBall(ctx, 18.5, 44 - 22 * b1 * b1, t);
    if (t >= 600 && t < 1020) gBall(ctx, 54.5, 44 - 22 * b2 * b2, t);
    rack(ctx, 3, 22, 3, t, 620, 0);
    rack(ctx, 3, 58, 3, t, 1020, 20);
    gStars(ctx, 22, 15, t, 620, 12, 34);
    gStars(ctx, 58, 15, t, 1020, 12, 34);
    gWord(ctx, 'DOUBLE', 5, 22, 2, t, 1250, 70, null);
  } else if (kind === 'turkey') {
    gWord(ctx, 'TURKEY', 5, 1, 2, t, 300, 90, ['#ff9a2e', '#ffe45e', '#e83a3a', '#f4f4ee']);
    const x = -20 + 118 * (t / CALL_MS);
    turkey(ctx, x, 18, t);
    for (let i = 0; i < 3; i++) {
      const u = t - (650 + i * 420);
      if (u < 0) continue;
      const bx = 29 + i * 9;
      const by = 17 + (1 - easeBack(u / 220)) * -8;
      gRect(ctx, bx, by, 8, 9, ((t / 140) | 0) % 2 ? '#ff3da8' : '#ff7ac8');
      ctx.beginPath();
      pxGlyph(ctx, 'X', -200 + (bx + 1.5) * P1, -100 + (by + 1) * P1, P1);
      ctx.fillStyle = '#16000c';
      ctx.fill();
    }
  } else if (kind === 'spare') {
    const bt = seg(t, 250, 760);
    const hit = 760;
    if (t < hit) gBall(ctx, 6 + 52 * bt, 38 - 20 * bt, t);
    if (t < hit) gSprite(ctx, PIN5, 62, 8, false, false);
    else gFlyingPin(ctx, 3, 62, 8, 56, 26, (t - hit) / 1000, 70);
    gStars(ctx, 62, 12, t, hit, 12, 34);
    if (t > 900) {
      const on = ((t / 120) | 0) % 2 === 0;
      const u = easeBack(seg(t, 900, 1100));
      gText(ctx, '/', 2, 2 + (1 - u) * -10, 3, on ? '#ffe45e' : '#ff3da8', '#2a0a30');
      gWord(ctx, 'SPARE', 11, 25, 2, t, 1000, 80, ['#5cff6c', '#27eaff', '#ffe45e', '#f4f4ee']);
      if (t > 1100) gText(ctx, '/', 63, 2, 3, on ? '#ff3da8' : '#ffe45e', '#2a0a30');
    }
  } else if (kind === 'gutter') {
    // the lane (wood boards) and the gutter beside it
    for (let i = 0; i < 80; i++) gRect(ctx, i, 2, 1, 14, i % 5 === 0 ? '#c88a40' : '#e8b86a');
    gRect(ctx, 0, 16, 80, 1, '#5a3818');
    gRect(ctx, 0, 17, 80, 6, '#1a1c28');
    gRect(ctx, 0, 17, 80, 1, '#4a4f64');
    gRect(ctx, 0, 22, 80, 1, '#0a0b12');
    for (let i = 0; i < 3; i++) {
      const wob = t > 1500 && ((t / 100) | 0) % 2 === 0 ? 1 : 0;
      gSprite(ctx, PIN5, 62 + i * 6 + wob, 3 + (i === 1 ? 0 : 1), false, false);
    }
    const p = seg(t, 300, 1700);
    const bx = -7 + p * 90;
    const dp = seg(t, 800, 1100);
    const by = 5 + 12 * dp * dp + (dp >= 1 ? ((t / 100) | 0) % 2 * -1 : 0);
    gBall(ctx, bx, by, t);
    if (t > 1000) gWord(ctx, 'GUTTER', 5, 24, 2, t, 1000, 90, ['#9aa8ff', '#6a78e8', '#8a8f98', '#9aa8ff']);
  } else if (kind === 'foul') {
    const blink = ((t / 140) | 0) % 2 === 0;
    gWord(ctx, 'FOUL', 5, 2, 3, t, 250, 90, blink ? ['#ff3a3a', '#f4f4ee'] : ['#f4f4ee', '#ff3a3a']);
    // the foul line and its lamp
    gRect(ctx, 44, 27, 2, 12, '#e83a3a');
    gRect(ctx, 43, 24, 4, 3, blink ? '#ffe45e' : '#e83a3a');
    gRect(ctx, 0, 39, 80, 1, '#4a4f64');
    const x = -8 + 62 * easeOut(seg(t, 200, 1300));
    bowlerStick(ctx, x, 26, x > 38 ? t : t, x < 44);
  } else if (kind === 'split') {
    gSprite(ctx, PIN5, 4, 27, false, false);
    gSprite(ctx, PIN5, 71, 27, false, false);
    const bp = seg(t, 300, 1000);
    gBall(ctx, 36.5, 44 - 56 * bp, t);
    const g = easeOut(seg(t, 1350, 1750)) * 12;
    if (t > 1000) {
      const x0 = 11;
      for (let i = 0; i < 5; i++) {
        const u = t - 1000 - i * 80;
        if (u < 0) continue;
        const off = (1 - easeBack(u / 200)) * -9;
        const shift = i < 2 ? -g / 2 : g / 2;
        gText(ctx, 'SPLIT'.charAt(i), x0 + i * 12 + shift, 5 + off, 2, CYC[(((t / 110) | 0) + i) % 4], '#1a0a24');
      }
      if (g > 0.5) {
        for (let r = 0; r < 14; r++) {
          const zx = 11 + 24 - 1 + (r % 2 ? 1 : -1) * 1;
          gRect(ctx, zx, 4 + r, 2, 1, ((t / 90 + r) | 0) % 2 ? '#ffe45e' : '#ff3a3a');
        }
      }
    }
  }
  // scanlines
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  for (let y = -100; y < 100; y += P1) ctx.fillRect(-200, y + P1 * 0.62, 400, P1 * 0.38);
  // a glowing frame of chasing pixels
  const sirenRed = kind === 'foul';
  const ph = (t / 110) | 0;
  for (let i = 0; i < 80; i++) {
    const on = (i + ph) % 4 < 2;
    const col = sirenRed ? (on ? '#e83a3a' : '#f4f4ee') : on ? '#27eaff' : '#ff3da8';
    gRect(ctx, i, 0, 1, 1, col);
    gRect(ctx, 79 - i, 39, 1, 1, col);
  }
  for (let j = 1; j < 39; j++) {
    const on = (j + ph) % 4 < 2;
    const col = sirenRed ? (on ? '#f4f4ee' : '#e83a3a') : on ? '#ff3da8' : '#27eaff';
    gRect(ctx, 0, j, 1, 1, col);
    gRect(ctx, 79, 39 - j, 1, 1, col);
  }
  ctx.restore();
}

// ================================================================ the calls, look 2: neon signs flickering on

const KIND2 = {
  strike: { word: N2.pink, wc: N2.pinkCore, a: N2.cyan, ac: N2.cyanCore },
  double: { word: N2.lime, wc: N2.limeCore, a: N2.pink, ac: N2.pinkCore },
  turkey: { word: N2.amber, wc: N2.amberCore, a: N2.pink, ac: N2.pinkCore },
  spare: { word: N2.cyan, wc: N2.cyanCore, a: N2.lime, ac: N2.limeCore },
  gutter: { word: N2.blue, wc: N2.blueCore, a: N2.cyan, ac: N2.cyanCore },
  foul: { word: N2.red, wc: N2.redCore, a: N2.amber, ac: N2.amberCore },
  split: { word: N2.pink, wc: N2.pinkCore, a: N2.cyan, ac: N2.cyanCore },
};

const tubeMetrics = {};
function metrics(ctx, kind) {
  let m = tubeMetrics[kind];
  if (m) return m;
  const word = WORD[kind];
  ctx.font = `bold 64px ${F_TUBE}`;
  const xs = [];
  for (let i = 0; i <= word.length; i++) xs.push(ctx.measureText(word.slice(0, i)).width);
  const total = xs[word.length];
  const fs = Math.min(66, (310 / total) * 64);
  const k = fs / 64;
  for (let i = 0; i <= word.length; i++) xs[i] *= k;
  m = { fs, xs, total: total * k };
  tubeMetrics[kind] = m;
  return m;
}

function pinPath(ctx, cx, cy, s) {
  for (let i = 0; i < PIN_PTS.length; i += 2) {
    const x = cx + PIN_PTS[i] * s;
    const y = cy + PIN_PTS[i + 1] * s;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
}

function burstPath(ctx, cx, cy, t, t0, r1, n) {
  const p = easeOut(seg(t, t0, t0 + 300));
  if (p <= 0) return;
  const pulse = 1 + 0.12 * Math.sin(t / 70);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + 0.2;
    const len = (i % 2 ? 0.62 : 1) * r1 * p * pulse;
    ctx.moveTo(cx + Math.cos(a) * r1 * 0.34, cy + Math.sin(a) * r1 * 0.34);
    ctx.lineTo(cx + Math.cos(a) * (r1 * 0.34 + len * 0.8), cy + Math.sin(a) * (r1 * 0.34 + len * 0.8));
  }
}

function ballPath(ctx, cx, cy, r, turn) {
  ctx.moveTo(cx + r, cy);
  ctx.arc(cx, cy, r, 0, TAU);
  for (let i = 0; i < 3; i++) {
    const a = turn + i * 0.6;
    const hx = cx + Math.cos(a) * r * 0.45;
    const hy = cy + Math.sin(a) * r * 0.45;
    ctx.moveTo(hx + 1.2, hy);
    ctx.arc(hx, hy, 1.2, 0, TAU);
  }
}

function call2(ctx, kind, t) {
  const pal = KIND2[kind];
  const fade = 1 - ease(seg(t, CALL_MS - 380, CALL_MS));
  const out = t > CALL_MS - 300 ? (hash(((t / 50) | 0) + 5) > 0.3 ? 1 : 0.3) : 1;
  const A = fade * out;
  if (A <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = A;
  // the sign's box
  ctx.fillStyle = 'rgba(5,3,11,0.93)';
  ctx.beginPath();
  rrect(ctx, -190, -92, 380, 184, 16);
  ctx.fill();
  const bo = t < 80 ? 0.15 : t < 360 ? (hash(((t / 45) | 0) + 2) > 0.4 ? 1 : 0.3) : 1;
  ctx.beginPath();
  rrect(ctx, -190, -92, 380, 184, 16);
  neonStroke(ctx, N2.pink, N2.pinkCore, 3, bo);
  // running LED dots round the inside
  const step = 12;
  const W = 352;
  const H = 160;
  const per = (W + H) * 2;
  const nd = Math.floor(per / step);
  const ph = (t / 75) | 0;
  for (let pass = 0; pass < 3; pass++) {
    // pass 0: the dead bulbs, 1: halos of the lit ones, 2: the lit ones
    ctx.beginPath();
    const rad = pass === 1 ? 4.8 : 2.3;
    for (let i = 0; i < nd; i++) {
      const lit = (((i - ph) % 4) + 4) % 4 < 2;
      if ((pass === 0) === lit) continue;
      let s = i * step;
      let x;
      let y;
      if (s < W) { x = -W / 2 + s; y = -H / 2; } else if ((s -= W) < H) { x = W / 2; y = -H / 2 + s; } else if ((s -= H) < W) { x = W / 2 - s; y = H / 2; } else { s -= W; x = -W / 2; y = H / 2 - s; }
      ctx.moveTo(x + rad, y);
      ctx.arc(x, y, rad, 0, TAU);
    }
    ctx.globalAlpha = pass === 1 ? A * 0.22 : A;
    ctx.fillStyle = pass === 0 ? '#2a2040' : pal.a;
    ctx.fill();
  }
  // the pictogram above the word
  ctx.globalAlpha = A;
  const pc = pal.a;
  const pcc = pal.ac;
  const lw = 2.6;
  ctx.beginPath();
  if (kind === 'strike') {
    burstPath(ctx, 0, -44, t, 850, 40, 14);
  } else if (kind === 'double') {
    burstPath(ctx, -62, -46, t, 850, 34, 12);
    burstPath(ctx, 62, -46, t, 1100, 34, 12);
  } else if (kind === 'turkey') {
    burstPath(ctx, -86, -46, t, 850, 30, 10);
    burstPath(ctx, 0, -46, t, 1100, 30, 10);
    burstPath(ctx, 86, -46, t, 1350, 30, 10);
  } else if (kind === 'spare') {
    const p = seg(t, 850, 1100);
    if (p > 0) {
      ctx.moveTo(-18, -20);
      ctx.lineTo(-18 + 36 * p, -20 - 58 * p);
      pinPath(ctx, -70, -48, 0.9 * easeOut(seg(t, 900, 1150)));
      if (t > 1000) ballPath(ctx, 70, -48, 17, t / 400);
    }
  } else if (kind === 'gutter') {
    const p = seg(t, 600, 1500);
    ctx.moveTo(-110, -50);
    ctx.lineTo(110, -50);
    ctx.moveTo(-110, -26);
    ctx.lineTo(110, -26);
    const dp = seg(p, 0.35, 0.65);
    const bx = -100 + p * 200;
    const by = -66 + 28 * dp * dp;
    if (t > 600) ballPath(ctx, bx, by, 11, p * 12);
  } else if (kind === 'foul') {
    if (((t / 170) | 0) % 2 === 0 || t < 800) {
      ctx.moveTo(0, -86);
      ctx.lineTo(40, -18);
      ctx.lineTo(-40, -18);
      ctx.closePath();
      ctx.moveTo(0, -68);
      ctx.lineTo(0, -44);
      ctx.moveTo(0, -35);
      ctx.lineTo(0, -34);
    }
  } else if (kind === 'split') {
    const p1 = easeOut(seg(t, 800, 1100));
    pinPath(ctx, -92 - 12 * (1 - p1), -44, 0.9);
    pinPath(ctx, 92 + 12 * (1 - p1), -44, 0.9);
    if (t > 1100) {
      ctx.moveTo(-6, -84);
      ctx.lineTo(12, -62);
      ctx.lineTo(-10, -54);
      ctx.lineTo(8, -20);
    }
  }
  neonStroke(ctx, pc, pcc, lw, 0.95);
  if (kind === 'strike' || kind === 'double' || kind === 'turkey') {
    // a ring round each burst, in the second colour
    ctx.beginPath();
    const rp = easeOut(seg(t, 850, 1150));
    if (rp > 0) {
      if (kind === 'strike') { ctx.moveTo(14, -46); ctx.arc(0, -46, 14, 0, TAU); }
      else if (kind === 'double') { ctx.moveTo(-50, -46); ctx.arc(-62, -46, 12, 0, TAU); ctx.moveTo(74, -46); ctx.arc(62, -46, 12, 0, TAU); }
      else { ctx.moveTo(-76, -46); ctx.arc(-86, -46, 10, 0, TAU); ctx.moveTo(10, -46); ctx.arc(0, -46, 10, 0, TAU); ctx.moveTo(96, -46); ctx.arc(86, -46, 10, 0, TAU); }
      neonStroke(ctx, pal.word, pal.wc, 2, 0.9);
    }
  }
  // the word, tube by tube
  const m = metrics(ctx, kind);
  const word = WORD[kind];
  ctx.font = `bold ${m.fs}px ${F_TUBE}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const x0 = -m.total / 2;
  const wy = 36;
  for (let i = 0; i < word.length; i++) {
    const u = t - (320 + i * 110);
    let a;
    if (u < 0) a = 0;
    else if (u < 300) a = hash(((u / 45) | 0) + i * 17) > 0.42 ? 1 : 0.12;
    else a = 0.93 + 0.07 * hash(((t / 90) | 0) + i * 3);
    const ch = word.charAt(i);
    const x = x0 + m.xs[i];
    // the dead tube, always faintly there
    ctx.globalAlpha = A * 0.28;
    ctx.strokeStyle = '#3a3050';
    ctx.lineWidth = 1.2;
    ctx.strokeText(ch, x, wy);
    if (a <= 0) continue;
    ctx.globalAlpha = A * a * 0.14;
    ctx.fillStyle = pal.word;
    ctx.fillText(ch, x, wy);
    ctx.strokeStyle = pal.word;
    ctx.globalAlpha = A * a * 0.1;
    ctx.lineWidth = m.fs * 0.34;
    ctx.strokeText(ch, x, wy);
    ctx.globalAlpha = A * a * 0.28;
    ctx.lineWidth = m.fs * 0.16;
    ctx.strokeText(ch, x, wy);
    ctx.globalAlpha = A * a;
    ctx.lineWidth = Math.max(2, m.fs * 0.055);
    ctx.strokeText(ch, x, wy);
    ctx.strokeStyle = pal.wc;
    ctx.globalAlpha = A * a * 0.85;
    ctx.lineWidth = Math.max(0.8, m.fs * 0.02);
    ctx.strokeText(ch, x, wy);
  }
  ctx.restore();
}

// ================================================================ the scorer

const BASE = [base0, base1, base2];
const OVER = [over0, over1, over2];

/**
 * The scorer: the scoresheet and the big calls, in three looks.
 * Nothing here touches the DOM until a draw call needs a cache canvas.
 * @returns {{ draw: Function, drawCall: Function, dispose: Function }}
 */
export function createScorer() {
  const G = newLayout();
  /** per look: the cached printed grid ("base") and the glass over it ("over") */
  const layers = [null, null, null];

  function sameLayout(w, h, frames, players, turn, look) {
    return G.w === w && G.h === h && G.frames === frames && G.players === players && G.turn === turn && G.look === look;
  }

  function layer(ctx, look, w, h, frames, players, turn) {
    const sc = ctxScale(ctx);
    let L = layers[look];
    if (L && L.w === w && L.h === h && L.frames === frames && L.players === players && L.turn === turn && L.sc === sc) return L;
    L = { w, h, frames, players, turn, sc, base: null, over: null };
    const b = makeCanvas(w * sc, h * sc);
    const o = makeCanvas(w * sc, h * sc);
    if (b && o) {
      const bc = b.getContext('2d');
      const oc = o.getContext('2d');
      if (bc && oc) {
        bc.scale(sc, sc);
        oc.scale(sc, sc);
        BASE[look](bc, G);
        OVER[look](oc, G);
        L.base = b;
        L.over = o;
      }
    }
    layers[look] = L;
    return L;
  }

  function draw(ctx, rect, model) {
    const look = clamp(model.look | 0, 0, LOOK_N - 1);
    const w = rect.w;
    const h = rect.h;
    if (!(w > 4 && h > 4)) return;
    const frames = model.frames === 5 ? 5 : clamp(model.frames | 0 || 10, 1, 10);
    const players = model.players >= 2 ? 2 : 1;
    const turn = players === 2 && model.turn === 1 ? 1 : 0;
    if (!sameLayout(w, h, frames, players, turn, look)) buildLayout(G, w, h, frames, players, turn, look);
    const L = layer(ctx, look, w, h, frames, players, turn);
    const now = model.nowMs || 0;
    ctx.save();
    ctx.translate(rect.x, rect.y);
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    if (L.base) ctx.drawImage(L.base, 0, 0, w, h);
    else BASE[look](ctx, G);
    if (look === 0) dyn0(ctx, G, model);
    else if (look === 1) dyn1(ctx, G, model, now);
    else dyn2(ctx, G, model, now);
    if (L.over) ctx.drawImage(L.over, 0, 0, w, h);
    else OVER[look](ctx, G);
    const c = model.call;
    if (c && c.t >= 0 && c.t < CALL_MS && WORD[c.kind]) {
      const word = c.kind === 'strike' || c.kind === 'double' || c.kind === 'turkey' ? `${WORD[c.kind]}!` : WORD[c.kind];
      if (look === 0) small0(ctx, G, word, c.t, now);
      else if (look === 1) small1(ctx, G, word, c.t, now);
      else small2(ctx, G, word, c.t, now);
    }
    ctx.restore();
  }

  function drawCall(ctx, rect, call) {
    if (!call || !WORD[call.kind]) return;
    const t = call.t;
    if (!(t >= 0 && t < CALL_MS)) return;
    const look = clamp(call.look | 0, 0, LOOK_N - 1);
    const wc = Math.min(rect.w * 0.92, rect.h * 1.9);
    const k = wc / 400;
    ctx.save();
    ctx.translate(rect.x + rect.w / 2, rect.y + rect.h / 2);
    ctx.scale(k, k);
    if (look === 0) call0(ctx, call.kind, t, Math.min(3, Math.max(1, Math.ceil(k * ctxScale(ctx)))));
    else if (look === 1) call1(ctx, call.kind, t);
    else call2(ctx, call.kind, t);
    ctx.restore();
  }

  function dispose() {
    layers[0] = layers[1] = layers[2] = null;
    G.w = 0;
  }

  return { draw, drawCall, dispose };
}
