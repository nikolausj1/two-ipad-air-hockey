// Skee Ball's Cosmic machine (Overhead view): the same machine as view.js paints, every edge and ring where Classic
// has it, in smoked black glass and neon. Loaded only when the scene is Cosmic. Baked into the same bands and the
// same sprites as Classic's, so view.js draws it with the same calls.
//
// Two rules hold it together. The runway, the board and the back panel are glass: their pixels are part clear, and the
// moving sky shows through. The rings' walls are solid: view.js paints the baked picture back over a ball that has
// gone behind a wall, and a clear wall would leave the ball showing.
//
//   bakeCosmicMachine(g, want) -> { tiles, scale, layout, sprites, slot, hand, bg }

import {
  layoutOf, roundRectPath, lin, glow, planTiles, makeCanvas, boardScreenY, toBoardPlane, wallRise, wallWidth, holeShift,
  railMetrics, railPartsOf, segmentPolys, DIGIT_MASK, SLANT, lampSpecs, spacedWidth, spaced, WALL_LABELS, TILT,
} from './view.js';
import { COSMIC, FONT } from './theme.js';
import { NAME } from './name.js';
import { SUN_TIMES } from './rules.js';

const TAU = Math.PI * 2;
const { cyan, mag, vio, lime, amber, white } = COSMIC;
const HOT = [255, 170, 235];
/** Upright lettering for the plates and the lamps. */
export const PLAIN = '"Avenir Next", "Futura", "Helvetica Neue", sans-serif';
/** The neon script of the name. */
const SCRIPT = '"Snell Roundhand", "Savoye LET", "Bradley Hand", cursive';

export const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
export const mixc = (a, b, t) => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t);

/** A ring's neon by what it pays. */
export function valueRgb(value) {
  if (value >= 50) return mag;
  if (value >= 40) return amber;
  if (value >= 30) return lime;
  if (value >= 20) return cyan;
  return vio;
}

// The light a tube spills on the glass round it, [times the tube's width, how strong]: many thin steps, so no edge
// shows in it.
const SPILL = [];
for (let i = 0; i < 16; i++) SPILL.push([1.3 + 13.7 * Math.pow(1 - i / 16, 1.7), 0.008 + 0.075 * Math.pow(i / 15, 2.6)]);

/**
 * A neon tube along the path `trace` lays down: spill, the tube, its white-hot core. `w` is the tube's width,
 * `k` how bright. `hot` (0..1): how white the tube itself is. `cap`: 'butt' where the tube runs on past the end.
 */
export function neon(c, trace, rgb, w, k = 1, hot = 0.22, cap = 'round') {
  c.save();
  c.lineCap = cap;
  c.lineJoin = 'round';
  c.globalCompositeOperation = 'lighter';
  for (const [m, a] of SPILL) {
    c.lineWidth = w * m;
    c.strokeStyle = rgba(rgb, a * k);
    trace(c, true);
    c.stroke();
  }
  c.globalCompositeOperation = 'source-over';
  c.lineWidth = w;
  c.strokeStyle = rgba(mixc(rgb, white, hot), Math.min(1, k));
  trace(c);
  c.stroke();
  c.lineWidth = w * 0.42;
  c.strokeStyle = rgba(mixc(rgb, [255, 255, 255], 0.86), 0.95 * Math.min(1, k));
  trace(c);
  c.stroke();
  c.restore();
}

const seg = (x0, y0, x1, y1) => (c) => {
  c.beginPath();
  c.moveTo(x0, y0);
  c.lineTo(x1, y1);
};
const box = (x, y, w, h, r) => (c) => roundRectPath(c, x, y, w, h, r);

/** Neon lettering: `mode` 'line' bends the tube round the letters' outline, 'solid' lights the letters themselves. */
export function neonText(c, text, x, y, size, rgb, o = {}) {
  const font = o.font || `800 ${size}px ${FONT.numeral}`;
  c.save();
  c.font = font;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  if (o.maxW > 0) {
    const tw = c.measureText(text).width;
    if (tw > o.maxW) {
      size *= o.maxW / tw;
      c.font = font.replace(/[\d.]+px/, `${size}px`);
    }
  }
  const k = o.k === undefined ? 1 : o.k;
  c.lineJoin = 'round';
  c.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 10; i++) {
    const a = (0.02 + 0.13 * Math.pow(i / 9, 2.4)) * (o.solid ? 0.42 : 1); // close letters must not run together
    c.lineWidth = size * (0.1 + 0.5 * Math.pow(1 - i / 10, 1.5));
    c.strokeStyle = rgba(rgb, a * k);
    c.strokeText(text, x, y);
  }
  c.globalCompositeOperation = 'source-over';
  if (o.edge) {
    // Burning letters: a dark edge, so they read on any wall, and gold that is white-hot at the top.
    c.lineWidth = size * 0.2;
    c.strokeStyle = 'rgba(34,10,0,0.92)';
    c.strokeText(text, x, y);
    c.fillStyle = lin(c, 0, y - size * 0.36, 0, y + size * 0.36, [[0, '#fffbe0'], [0.4, '#ffe27a'], [1, '#ff9a1c']]);
    c.fillText(text, x, y);
  } else if (o.solid) {
    c.fillStyle = rgba(mixc(rgb, white, 0.35), Math.min(1, k));
    c.fillText(text, x, y);
  } else {
    c.fillStyle = rgba(mixc(rgb, [6, 4, 20], 0.86), 0.92);
    c.fillText(text, x, y);
    c.lineWidth = size * 0.085;
    c.strokeStyle = rgba(mixc(rgb, white, 0.25), Math.min(1, k));
    c.strokeText(text, x, y);
    c.lineWidth = size * 0.03;
    c.strokeStyle = rgba(mixc(rgb, [255, 255, 255], 0.85), 0.95 * Math.min(1, k));
    c.strokeText(text, x, y);
  }
  c.restore();
}

// ---------------------------------------------------------------- the glass

/** A see-through pane: smoked glass over the sky, a slow change of tone down it. */
function pane(c, x, y, w, h, top, bottom) {
  c.fillStyle = lin(c, 0, y, 0, y + h, [[0, rgba(COSMIC.glass, top)], [1, rgba(COSMIC.glass, bottom)]]);
  c.fillRect(x, y, w, h);
}

function paintRunway(c, g) {
  const { x0, x1, r } = g;
  const w = x1 - x0;
  const ya = g.lipY;
  const h = g.y1 - ya;
  pane(c, x0, ya, w, h, 0.7, 0.62);
  c.save();
  c.beginPath();
  c.rect(x0, ya, w, h);
  c.clip();
  // The glass's own sheen: two long soft streaks, a hair off straight, as a lamp far overhead lies in it.
  c.globalCompositeOperation = 'lighter';
  for (const [at, wd, a] of [[0.27, 0.09, 0.05], [0.34, 0.022, 0.06], [0.74, 0.13, 0.03]]) {
    const x = x0 + w * at;
    c.fillStyle = lin(c, x - w * wd, 0, x + w * wd, 0, [[0, 'rgba(170,190,255,0)'], [0.5, `rgba(170,190,255,${a})`], [1, 'rgba(170,190,255,0)']]);
    c.beginPath();
    c.moveTo(x - w * wd, g.y1);
    c.lineTo(x + w * wd, g.y1);
    c.lineTo(x + w * wd + 0.02 * w, ya);
    c.lineTo(x - w * wd + 0.02 * w, ya);
    c.fill();
  }
  // The tubes on the rails lie in the glass as well, magenta along the left and cyan along the right.
  c.fillStyle = lin(c, x0, 0, x0 + 2.6 * r, 0, [[0, rgba(mag, 0.3)], [0.3, rgba(mag, 0.1)], [1, rgba(mag, 0)]]);
  c.fillRect(x0, ya, 2.6 * r, h);
  c.fillStyle = lin(c, x1 - 2.6 * r, 0, x1, 0, [[0, rgba(cyan, 0)], [0.7, rgba(cyan, 0.09)], [1, rgba(cyan, 0.27)]]);
  c.fillRect(x1 - 2.6 * r, ya, 2.6 * r, h);
  c.restore();
}

/** The ramp: the glass turns up toward the light, three chevrons, and the lip, a line of light. */
function paintRamp(c, g) {
  const { x0, x1, r } = g;
  const w = x1 - x0;
  const ya = g.lipY;
  const yb = g.rampBaseY;
  const len = yb - ya;
  const cx = (x0 + x1) / 2;
  c.save();
  c.beginPath();
  c.rect(x0, ya, w, len);
  c.clip();
  c.globalCompositeOperation = 'lighter';
  c.fillStyle = lin(c, 0, yb, 0, ya, [[0, 'rgba(90,80,220,0.03)'], [0.4, 'rgba(110,100,240,0.09)'], [1, 'rgba(150,170,255,0.3)']]);
  c.fillRect(x0, ya, w, len);
  c.restore();
  // The fold where the ramp leaves the flat.
  c.fillStyle = 'rgba(0,0,0,0.6)';
  c.fillRect(x0, yb, w, 0.1 * r);
  c.fillStyle = rgba(vio, 0.7);
  c.fillRect(x0, yb - 0.05 * r, w, 0.05 * r);
  const hw = w * 0.2;
  const d = Math.min(len * 0.1, 0.8 * r);
  for (let i = 0; i < 3; i++) {
    const y = ya + len * (0.28 + 0.24 * i) + 0.12 * r;
    neon(c, (k) => {
      k.beginPath();
      k.moveTo(cx - hw, y + d);
      k.lineTo(cx, y - d);
      k.lineTo(cx + hw, y + d);
    }, vio, 0.1 * r, 0.95 - 0.2 * i);
  }
  // The rails' inner faces rise with the ramp: a dark wedge either side.
  for (const [x, s] of [[x0, 1], [x1, -1]]) {
    c.fillStyle = lin(c, x, 0, x + s * r, 0, [[0, 'rgba(0,0,6,0.8)'], [1, 'rgba(0,0,6,0)']]);
    c.beginPath();
    c.moveTo(x, yb);
    c.lineTo(x, ya);
    c.lineTo(x + s * r, ya);
    c.closePath();
    c.fill();
  }
  // Beyond the lip it is a drop.
  const dl = g.lipY - g.boardY1;
  c.fillStyle = lin(c, 0, ya, 0, ya - dl, [[0, 'rgba(1,0,6,1)'], [0.7, 'rgba(3,2,14,1)'], [1, 'rgba(8,5,28,1)']]);
  c.fillRect(g.bx0, ya - dl, g.bx1 - g.bx0, dl + 0.5);
  // The lip, in a black glass edge.
  const t = 0.5 * r;
  c.fillStyle = lin(c, 0, ya, 0, ya + t, [[0, '#1a1740'], [0.3, '#0a0820'], [1, '#04030e']]);
  c.fillRect(x0, ya, w, t);
  c.save();
  c.beginPath();
  c.rect(x0, ya - dl, w, dl + len);
  c.clip();
  neon(c, seg(x0 - r, ya + t * 0.42, x1 + r, ya + t * 0.42), [150, 190, 255], 0.17 * r, 1.05, 0.7);
  c.restore();
}

function paintFoulLine(c, g) {
  c.save();
  c.beginPath();
  c.rect(g.x0, g.nearFoulY - 3 * g.r, g.x1 - g.x0, 6 * g.r);
  c.clip();
  neon(c, seg(g.x0 - g.r, g.nearFoulY, g.x1 + g.r, g.nearFoulY), amber, 0.1 * g.r, 0.85);
  c.restore();
}

function paintNearEnd(c, g) {
  const ya = g.y1;
  if (g.L - ya <= 1) return;
  c.fillStyle = lin(c, 0, ya, 0, g.L, [[0, '#0d0b26'], [0.3, '#06051a'], [1, '#02020a']]);
  c.fillRect(g.x0, ya, g.x1 - g.x0, g.L - ya);
  c.fillStyle = rgba(vio, 0.6);
  c.fillRect(g.x0, ya, g.x1 - g.x0, 0.045 * g.r);
}

/** One rail: black gloss with a tube where Classic has its aluminium strip. */
function paintRail(c, g, s) {
  const r = g.r;
  const w = s.xb - s.xa;
  const h = s.yb - s.ya;
  const { fw, sw, en } = railMetrics(r, w);
  c.save();
  c.beginPath();
  c.rect(s.xa, s.ya, w, h);
  c.clip();
  c.translate(s.dir > 0 ? s.xa : s.xb, 0);
  c.scale(s.dir, 1);
  const top = w - fw;
  c.fillStyle = lin(c, 0, 0, top, 0, [[0, '#2a2a4a'], [0.03, '#5a5c8a'], [0.07, '#14132c'], [0.3, '#0b0a1c'], [0.42, '#1b1a36'], [0.5, '#0c0b1e'], [0.86, '#070613'], [1, '#0d0c22']]);
  c.fillRect(0, s.ya, top, h);
  // The inner face, dropping to the glass, lit by its tube.
  c.fillStyle = lin(c, top, 0, w, 0, [[0, rgba(mixc(s.rgb, [8, 6, 24], 0.45), 1)], [0.35, rgba(mixc(s.rgb, [6, 5, 20], 0.72), 1)], [1, rgba(mixc(s.rgb, [3, 2, 12], 0.93), 1)]]);
  c.fillRect(top, s.ya, fw, h);
  c.fillStyle = 'rgba(255,255,255,0.28)';
  c.fillRect(top, s.ya, 0.03 * r, h);
  // The tube.
  const x = en + sw / 2;
  const y1 = Math.min(s.yb, s.stripEnd === undefined ? s.yb + r : s.stripEnd);
  c.fillStyle = '#020108';
  roundRectPath(c, x - sw * 0.42, s.ya - r, sw * 0.84, y1 - s.ya + r, sw * 0.42);
  c.fill();
  neon(c, seg(x, s.ya - r, x, y1 - (s.stripEnd === undefined ? 0 : sw * 0.6)), s.rgb, Math.max(1.6, Math.min(0.17 * r, sw * 0.4)), 1.1);
  // The gloss: a hard thin highlight down the rolled outer edge.
  c.fillStyle = 'rgba(220,226,255,0.5)';
  c.fillRect(0.035 * top, s.ya, Math.max(0.6, 0.022 * r), h);
  c.fillStyle = lin(c, 0, s.yb - 0.5 * r, 0, s.yb, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.6)']]);
  c.fillRect(0, s.yb - 0.5 * r, w, 0.5 * r);
  c.restore();
}

function railSegments(g, Lo) {
  const top = g.glassY - Lo.nbB;
  const W = g.W;
  const out = [];
  if (Lo.sideW > 2) {
    out.push({ xa: 0, xb: Lo.sideW, ya: top, yb: g.lipY, dir: 1, rgb: mag });
    out.push({ xa: W - Lo.sideW, xb: W, ya: top, yb: g.lipY, dir: -1, rgb: cyan });
  }
  out.push({ xa: 0, xb: g.x0, ya: g.lipY, yb: g.L, dir: 1, rgb: mag });
  out.push({ xa: g.x1, xb: W, ya: g.lipY, yb: g.L, dir: -1, rgb: cyan, stripEnd: g.chute.y0 - 0.9 * g.r });
  return out;
}

// ---------------------------------------------------------------- the board

function paintBoardGlass(c, g, Lo) {
  const { r, bx0: x0, bx1: x1 } = g;
  const w = x1 - x0;
  const top = g.glassY - Lo.nbB;
  const edge = boardScreenY(g, g.boardY0);
  // The standing panel behind: the clearest glass of all, the sky's window.
  pane(c, x0, top, w, edge - top + 2, 0.34, 0.5);
  c.save();
  c.beginPath();
  c.rect(x0, top, w, edge - top);
  c.clip();
  c.globalCompositeOperation = 'lighter';
  for (const [at, wd, a] of [[0.2, 0.1, 0.07], [0.33, 0.025, 0.08], [0.8, 0.06, 0.04]]) {
    const x = x0 + w * at;
    const sl = 0.34 * (edge - top);
    c.fillStyle = `rgba(180,200,255,${a})`;
    c.beginPath();
    c.moveTo(x - w * wd - sl, edge);
    c.lineTo(x + w * wd - sl, edge);
    c.lineTo(x + w * wd + sl, top);
    c.lineTo(x - w * wd + sl, top);
    c.fill();
  }
  c.restore();
  // The board: darker, so the rings stand on something. A fine grid lies in it, squashed as the board is.
  const ys = boardScreenY(g, g.troughY);
  c.fillStyle = lin(c, 0, edge, 0, ys, [[0, 'rgba(12,9,38,0.86)'], [0.35, 'rgba(7,5,26,0.8)'], [1, 'rgba(5,4,20,0.74)']]);
  c.fillRect(x0, edge, w, ys - edge);
  c.save();
  toBoardPlane(c, g);
  c.beginPath();
  c.rect(x0, g.boardY0, w, g.troughY - g.boardY0);
  c.clip();
  c.globalCompositeOperation = 'lighter';
  c.lineWidth = 0.022 * r;
  c.strokeStyle = 'rgba(120,110,255,0.14)';
  c.beginPath();
  const cx = (x0 + x1) / 2;
  for (let x = 0; x < w / 2; x += 1.15 * r) for (const s of [-1, 1]) {
    c.moveTo(cx + s * x, g.boardY0);
    c.lineTo(cx + s * x, g.troughY);
  }
  for (let y = g.troughY; y > g.boardY0; y -= 1.15 * r) {
    c.moveTo(x0, y);
    c.lineTo(x1, y);
  }
  c.stroke();
  c.restore();
  // The crease where the board meets the panel: a thin bright edge, so the two planes part.
  c.save();
  c.beginPath();
  c.rect(x0, top, w, g.boardY1 - top);
  c.clip();
  neon(c, seg(x0 - r, edge, x1 + r, edge), vio, 0.055 * r, 0.7);
  // The board's near edge, and the trough beyond it.
  c.fillStyle = lin(c, 0, g.troughY, 0, g.boardY1, [[0, '#02010a'], [0.6, '#05041a'], [1, '#02010a']]);
  c.fillRect(x0, g.troughY, w, g.boardY1 - g.troughY);
  neon(c, seg(x0 - r, g.troughY, x1 + r, g.troughY), vio, 0.07 * r, 0.75);
  c.restore();
  c.fillStyle = lin(c, 0, g.boardY1 - 0.1 * r, 0, g.boardY1 + 0.26 * r, [[0, '#4a4880'], [0.25, '#1b193c'], [1, '#07061a']]);
  c.fillRect(x0, g.boardY1 - 0.1 * r, w, 0.36 * r);
}

/** The light a ring's tube lays on the board at its foot. */
function paintPool(c, g, ring) {
  const rgb = valueRgb(ring.value);
  const tw = wallWidth(g);
  c.save();
  c.beginPath();
  c.rect(g.bx0, boardScreenY(g, g.boardY0) - g.r, g.bx1 - g.bx0, g.boardY1);
  c.clip();
  toBoardPlane(c, g);
  c.globalCompositeOperation = 'lighter';
  c.lineCap = 'butt';
  for (const [m, a] of [[10, 0.012], [8.4, 0.014], [7, 0.016], [5.8, 0.02], [4.7, 0.026], [3.7, 0.034], [2.8, 0.045], [2, 0.06]]) {
    c.lineWidth = tw * m;
    c.strokeStyle = rgba(rgb, a);
    c.beginPath();
    c.arc(ring.cx, ring.cy, ring.R, 0, ring.shoe ? Math.PI : TAU);
    c.stroke();
  }
  c.restore();
}

/** A pocket: a black well, its far wall lit in the ring's colour near the top, a thin tube round its mouth. */
function paintHole(c, g, ring) {
  const hole = ring.hole;
  const { x, R } = hole;
  const y = boardScreenY(g, hole.y);
  const ry = TILT * R;
  const ed = holeShift(g, hole);
  const rgb = ring.value >= 100 ? HOT : valueRgb(ring.value);
  c.save();
  c.save();
  c.beginPath();
  c.ellipse(x, y, R, ry, 0, 0, TAU);
  c.clip();
  const n = Math.max(10, Math.min(44, Math.ceil(ed)));
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    const f = Math.pow(1 - t, 2.4);
    c.fillStyle = rgba(mixc([1, 0, 5], rgb, f * 0.62), 1);
    c.beginPath();
    c.ellipse(x, y + ed * t, R, ry, 0, 0, TAU);
    c.fill();
  }
  c.restore();
  neon(c, (k) => {
    k.beginPath();
    k.ellipse(x, y, R, ry, 0, 0, TAU);
  }, rgb, 0.05 * g.r, 0.75);
  c.restore();
}

/** What a ring's wall looks like at height t (0 foot to 1 rim) facing `lit` (0..1): black glass filled with its tube's light. */
function wallStop(rgb, t, lit) {
  const k = 0.05 + 0.13 * t + 0.5 * Math.pow(t, 3.4) + lit * (0.16 + 0.2 * t);
  return rgba(mixc([9, 7, 28], rgb, Math.min(0.85, k)), 1);
}

/** One ring's wall, near half or far half, with the rim as a neon tube. The same outline as Classic's paintWall. */
function paintWall(c, g, ring, part) {
  const { cx, R } = ring;
  const rgb = valueRgb(ring.value);
  const cy = boardScreenY(g, ring.cy);
  const tw = wallWidth(g);
  const e = wallRise(g);
  const N = Math.max(120, Math.ceil((TAU * R) / 1.1));
  c.save();
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * TAU;
    const a1 = ((i + 1) / N) * TAU + 0.6 / R;
    const am = (a0 + a1) / 2;
    const near = Math.sin(am) > 0;
    if ((part === 'near') !== near) continue;
    const rad = near ? R + tw / 2 : R - tw / 2;
    const bx0 = cx + rad * Math.cos(a0);
    const by0 = cy + TILT * rad * Math.sin(a0);
    const bx1 = cx + rad * Math.cos(a1);
    const by1 = cy + TILT * rad * Math.sin(a1);
    // Two soft upright glints run round the glass, one on the lamp side, one opposite.
    const u = near ? am : TAU - am;
    const lit = Math.exp(-Math.pow((u - 2.35) * 3.4, 2)) + 0.45 * Math.exp(-Math.pow((u - 0.62) * 5.5, 2));
    const gr = c.createLinearGradient(0, (by0 + by1) / 2, 0, (by0 + by1) / 2 - e);
    for (const t of [0, 0.35, 0.65, 0.85, 1]) gr.addColorStop(t, wallStop(rgb, t, lit));
    c.fillStyle = gr;
    c.beginPath();
    c.moveTo(bx0, by0 + 0.4);
    c.lineTo(bx1, by1 + 0.4);
    c.lineTo(bx1, by1 - e);
    c.lineTo(bx0, by0 - e);
    c.closePath();
    c.fill();
  }
  const a0 = part === 'near' ? -0.02 : Math.PI - 0.02;
  const a1 = part === 'near' ? Math.PI + 0.02 : TAU + 0.02;
  // The foot: a thin line of its light where the glass stands on the board.
  c.lineCap = 'butt';
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.translate(cx, cy);
  c.scale(1, TILT);
  c.lineWidth = tw * 0.32;
  c.strokeStyle = rgba(rgb, 0.55);
  c.beginPath();
  c.arc(0, 0, part === 'near' ? R + tw * 0.4 : R - tw * 0.4, a0 + 0.2, a1 - 0.2);
  c.stroke();
  c.restore();
  // The rim: a solid dark bed as wide as Classic's top, then the tube in it.
  c.translate(cx, cy - e);
  c.scale(1, TILT);
  // The two halves' light must meet and not overlap; the tube itself overlaps by a hair.
  const rim = (k, spill) => {
    k.beginPath();
    if (spill) k.arc(0, 0, R, part === 'near' ? 0 : Math.PI, part === 'near' ? Math.PI : TAU);
    else k.arc(0, 0, R, a0, a1);
  };
  c.lineWidth = tw;
  c.strokeStyle = rgba(mixc([10, 8, 30], rgb, 0.5), 1);
  rim(c);
  c.stroke();
  const hot = ring.value >= 100;
  neon(c, rim, rgb, tw * (hot ? 0.95 : 0.8), hot ? 1.25 : 1, hot ? 0.75 : 0.18, 'butt');
  c.restore();
}

/** Where a ring's number stands on its wall: middle and size, in lane coordinates. */
export function labelSpot(g, L) {
  const ring = g.rings.find((k) => k.id === L.id);
  const tw = wallWidth(g);
  const e = wallRise(g);
  const cy = boardScreenY(g, ring.cy);
  const foot = L.part === 'far' ? cy - TILT * (ring.R - tw / 2) : cy + TILT * (ring.R + tw / 2);
  return { ring, x: ring.cx, y: foot - e * 0.5, size: e * 0.76, maxW: 1.4 * (ring.R - tw / 2) };
}

const GOLD = [255, 178, 44];

/** `sun`: the numbers the sun is paid, in its gold. */
function paintWallLabels(c, g, ring, part, sun) {
  for (const L of WALL_LABELS) {
    if (L.id !== ring.id || L.part !== part) continue;
    const at = labelSpot(g, L);
    const v = Number(L.text);
    if (sun) neonText(c, String(v * SUN_TIMES), at.x, at.y, at.size * 1.08, GOLD, { maxW: at.maxW, edge: true, k: 1.6 });
    else neonText(c, L.text, at.x, at.y, at.size, v >= 100 ? HOT : valueRgb(v), { maxW: at.maxW });
  }
}

function paintRings(c, g, sun) {
  for (const ring of g.rings) paintPool(c, g, ring);
  for (const ring of g.rings) paintHole(c, g, ring);
  const halves = [];
  for (const ring of g.rings) {
    if (ring.shoe) continue;
    halves.push({ ring, part: 'far', key: ring.cy - ring.R });
    halves.push({ ring, part: 'near', key: ring.cy + ring.R });
  }
  halves.sort((a, b) => a.key - b.key || b.ring.R - a.ring.R);
  for (const hf of halves) {
    paintWall(c, g, hf.ring, hf.part);
    paintWallLabels(c, g, hf.ring, hf.part, sun);
  }
}

/** The horseshoe: two arms leaning out over the nets, then its arc. The arms' outline is Classic's paintShoeArm. */
function paintShoe(c, g) {
  const ring = g.rings.find((k) => k.shoe);
  if (!ring) return;
  const rgb = valueRgb(ring.value);
  const tw = wallWidth(g);
  const e = wallRise(g);
  const yS = boardScreenY(g, ring.cy);
  const yE = boardScreenY(g, g.boardY0);
  if (yS > yE) {
    const W = Math.max(0, Math.min(0.45 * g.r, g.bx0 * 0.8));
    const L = Math.min(4 * g.r, yS - yE);
    const grow = (y) => {
      const t = Math.min(1, Math.max(0, (yS - y) / L));
      return W * t * t * (3 - 2 * t);
    };
    for (const side of [-1, 1]) {
      const xf = side < 0 ? g.bx0 : g.bx1;
      for (let ya = yE; ya < yS; ya += 1) {
        const yb = Math.min(yS, ya + 1);
        const wa = grow(ya);
        const wb = grow(yb);
        const gr = c.createLinearGradient(xf, yb, xf + side * wb, yb - e);
        for (const t of [0, 0.35, 0.65, 0.85, 1]) gr.addColorStop(t, wallStop(rgb, t, 0.1));
        c.fillStyle = gr;
        c.beginPath();
        c.moveTo(xf, ya);
        c.lineTo(xf, yb + 0.6);
        c.lineTo(xf + side * wb, yb + 0.6 - e);
        c.lineTo(xf + side * wa, ya - e);
        c.closePath();
        c.fill();
      }
      neon(c, (k) => {
        k.beginPath();
        for (let y = yE; y <= yS + 1; y += 2) {
          const yy = Math.min(yS, y);
          if (y === yE) k.moveTo(xf + side * grow(yy), yy - e);
          else k.lineTo(xf + side * grow(yy), yy - e);
        }
      }, rgb, tw * 0.8, 1, 0.18, 'butt');
    }
  }
  paintWall(c, g, ring, 'near');
}

/** The nets: a fine mesh of light on the dark, with a brighter cord along the board. */
function paintNet(c, g, xa, ya, xb, yb, cord, rgb) {
  const w = xb - xa;
  const h = yb - ya;
  if (w <= 0 || h <= 0) return;
  const r = g.r;
  c.save();
  c.beginPath();
  c.rect(xa, ya, w, h);
  c.clip();
  c.fillStyle = 'rgba(4,3,16,0.72)';
  c.fillRect(xa, ya, w, h);
  const sp = 0.4 * r;
  c.globalCompositeOperation = 'lighter';
  for (const [lw, a] of [[0.16, 0.12], [0.055, 0.62]]) {
    c.lineWidth = lw * r;
    c.strokeStyle = rgba(rgb, a);
    c.beginPath();
    for (let k = -h; k < w + h; k += sp) {
      c.moveTo(xa + k, ya);
      c.lineTo(xa + k + h, yb);
      c.moveTo(xa + k + h, ya);
      c.lineTo(xa + k, yb);
    }
    c.stroke();
  }
  c.restore();
  const t = 0.07 * r;
  if (cord === 'right') neon(c, seg(xb - t, ya, xb - t, yb), rgb, t, 0.7);
  else if (cord === 'left') neon(c, seg(xa + t, ya, xa + t, yb), rgb, t, 0.7);
  else neon(c, seg(xa, yb - t, xb, yb - t), rgb, t, 0.7);
}

// ---------------------------------------------------------------- the plates on the rails

/** A black glass plate with a neon border. */
function plate(c, g, P, rgb, k = 0.85) {
  const r = g.r;
  c.fillStyle = 'rgba(0,0,4,0.65)';
  roundRectPath(c, P.x + 0.08 * r, P.y + 0.1 * r, P.w, P.h, 0.26 * r);
  c.fill();
  c.fillStyle = lin(c, P.x, P.y, P.x + P.w, P.y + P.h, [[0, '#1d1b3c'], [0.32, '#0b0a20'], [0.7, '#070616'], [1, '#121030']]);
  roundRectPath(c, P.x, P.y, P.w, P.h, 0.26 * r);
  c.fill();
  c.save();
  roundRectPath(c, P.x, P.y, P.w, P.h, 0.26 * r);
  c.clip();
  c.fillStyle = 'rgba(190,200,255,0.055)';
  c.beginPath();
  c.moveTo(P.x, P.y + P.h * 0.5);
  c.lineTo(P.x + P.w * 0.75, P.y);
  c.lineTo(P.x, P.y);
  c.fill();
  neon(c, box(P.x + 0.12 * r, P.y + 0.12 * r, P.w - 0.24 * r, P.h - 0.24 * r, 0.18 * r), rgb, 0.055 * r, k);
  c.restore();
}

function word(c, text, x, y, size, rgb, maxW, k = 0.9) {
  neonText(c, text, x, y, size, rgb, { font: `700 ${size}px ${PLAIN}`, solid: true, maxW, k });
}

function paintCoinPlate(c, g) {
  const r = g.r;
  const s = g.slot;
  const co = g.coin;
  const P = railPartsOf(g).coin;
  plate(c, g, P, cyan);
  word(c, '10¢', s.x, P.y + 0.8 * r, 0.6 * r, amber, 1.8 * r, 1);
  const ew = s.w + 0.4 * r;
  const eh = s.h + 0.4 * r;
  c.fillStyle = '#02010a';
  roundRectPath(c, s.x - ew / 2, s.y - eh / 2, ew, eh, ew / 2);
  c.fill();
  neon(c, box(s.x - ew / 2, s.y - eh / 2, ew, eh, ew / 2), amber, 0.075 * r, 1);
  c.fillStyle = '#000';
  roundRectPath(c, s.x - s.w / 2, s.y - s.h / 2, s.w, s.h, s.w / 2);
  c.fill();
  const dishTop = co.y - P.dishR;
  word(c, 'COIN', s.x, (s.y + eh / 2 + dishTop) / 2, 0.27 * r, cyan, 1.6 * r);
  const R = P.dishR;
  const dg = c.createRadialGradient(co.x, co.y + 0.3 * R, 0, co.x, co.y, R);
  dg.addColorStop(0, '#171539');
  dg.addColorStop(1, '#03020c');
  c.fillStyle = dg;
  c.beginPath();
  c.arc(co.x, co.y, R, 0, TAU);
  c.fill();
  neon(c, (k) => {
    k.beginPath();
    k.arc(co.x, co.y, R, 0, TAU);
  }, cyan, 0.075 * r, 0.95);
}

function paintLeverPlate(c, g) {
  const r = g.r;
  const lv = g.lever;
  const P = railPartsOf(g).lever;
  plate(c, g, P, mag);
  const tw = 0.42 * r;
  const ty0 = lv.y0 - 0.3 * r;
  const ty1 = lv.y1 + 0.6 * r;
  c.fillStyle = '#000';
  roundRectPath(c, lv.x - tw / 2, ty0, tw, ty1 - ty0, tw / 2);
  c.fill();
  neon(c, box(lv.x - tw / 2, ty0, tw, ty1 - ty0, tw / 2), mag, 0.06 * r, 0.9);
  for (let i = 0; i < 4; i++) {
    const yy = lv.y0 + (i / 3) * (lv.y1 - lv.y0);
    for (const sd of [-1, 1]) neon(c, seg(lv.x + sd * 0.83 * r, yy, lv.x + sd * 0.98 * r, yy), mag, 0.04 * r, 0.7);
  }
  const wy = lv.y1 + lv.r + 0.6 * r;
  word(c, 'PULL FOR', lv.x, wy, 0.27 * r, HOT, 1.6 * r);
  word(c, 'NINE BALLS', lv.x, wy + 0.38 * r, 0.27 * r, HOT, 1.6 * r);
}

/** The arched plate on the left rail, with the words Classic has. */
function paintArch(c, g) {
  const { en } = railMetrics(g.r, g.x0);
  const pw = Math.min(0.8 * en, 100);
  const ph = pw * 1.32;
  const cx = en / 2;
  const cy = g.rampBaseY + 0.42 * (g.nearFoulY - g.rampBaseY);
  const x = cx - pw / 2;
  const y = cy - ph / 2;
  const path = (i) => (k) => {
    k.beginPath();
    k.moveTo(x + i, y + ph - i);
    k.lineTo(x + i, y + pw / 2);
    k.arc(cx, y + pw / 2, pw / 2 - i, Math.PI, 0);
    k.lineTo(x + pw - i, y + ph - i);
    k.closePath();
  };
  c.fillStyle = lin(c, x, y, x + pw, y + ph, [[0, '#1b1838'], [1, '#070616']]);
  path(0)(c);
  c.fill();
  neon(c, path(pw * 0.05), mag, pw * 0.026, 0.9);
  const lines = ['NINE', 'BALLS', 'ROLL TO', 'THE HIGH', 'RINGS'];
  const sizes = [0.19, 0.24, 0.13, 0.13, 0.18];
  let yy = y + pw * 0.32;
  for (let i = 0; i < lines.length; i++) {
    const fs = pw * sizes[i];
    word(c, lines[i], cx, yy, fs, i < 2 ? cyan : HOT, pw * 0.8, 0.8);
    if (i + 1 < lines.length) yy += ((fs + pw * sizes[i + 1]) / 2) * 1.24;
  }
}

function paintChute(c, g) {
  const ch = g.chute;
  const r = g.r;
  const x = ch.x - ch.w / 2;
  const y = ch.y0;
  const w = ch.w;
  const h = ch.y1 - ch.y0;
  c.fillStyle = '#04030f';
  roundRectPath(c, x - 5, y - 5, w + 10, h + 10, 0.45 * r);
  c.fill();
  c.save();
  roundRectPath(c, x, y, w, h, 0.38 * r);
  c.clip();
  c.fillStyle = lin(c, x, 0, x + w, 0, [[0, '#02010a'], [0.35, '#0a0824'], [0.75, '#0c0b2a'], [1, '#101a3c']]);
  c.fillRect(x, y, w, h);
  c.fillStyle = lin(c, 0, y, 0, y + 1.6 * r, [[0, 'rgba(0,0,0,0.9)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(x, y, w, 1.6 * r);
  // A seat for each ball, a faint ring in the glass, so an empty return still says what it is.
  c.globalCompositeOperation = 'lighter';
  c.lineWidth = 0.035 * r;
  c.strokeStyle = rgba(cyan, 0.2);
  for (let i = 0; i < 9; i++) {
    const cy = ch.y1 - r - i * ch.step;
    if (cy < y + 0.6 * r) break;
    c.beginPath();
    c.arc(ch.x, cy, 0.5 * r, 0, TAU);
    c.stroke();
  }
  c.restore();
  neon(c, box(x - 2, y - 2, w + 4, h + 4, 0.42 * r), cyan, 0.085 * r, 1);
  // The cover at the near end.
  const cy0 = ch.y1 - 0.15 * r;
  const cy1 = g.L - 3;
  const cw = w + 0.9 * r;
  if (cy1 - cy0 > 6) {
    c.fillStyle = lin(c, 0, cy0, 0, cy1, [[0, '#2b2a55'], [0.12, '#100f2a'], [1, '#06051a']]);
    roundRectPath(c, ch.x - cw / 2, cy0, cw, cy1 - cy0, 0.2 * r);
    c.fill();
    neon(c, box(ch.x - cw / 2 + 0.07 * r, cy0 + 0.07 * r, cw - 0.14 * r, cy1 - cy0 - 0.14 * r, 0.15 * r), cyan, 0.045 * r, 0.7);
    const my = (cy0 + cy1) / 2;
    neon(c, (k) => {
      k.beginPath();
      k.moveTo(ch.x - 0.18 * r, my + 0.1 * r);
      k.lineTo(ch.x, my - 0.1 * r);
      k.lineTo(ch.x + 0.18 * r, my + 0.1 * r);
    }, cyan, 0.05 * r, 0.8);
  }
}

// ---------------------------------------------------------------- the marquee

/** A digit of seven neon tubes. `mask` null: all seven unlit. */
function tubes(c, x, y, w, h, mask, rgb, k = 1) {
  const polys = segmentPolys(w, h);
  c.save();
  c.translate(x, y);
  c.transform(1, 0, SLANT, 1, -SLANT * (h / 2), 0);
  const mid = (i) => {
    const p = polys[i].p;
    return polys[i].h ? [p[0] + w * 0.06, p[1], p[6] - w * 0.06, p[7]] : [p[0], p[1] + w * 0.06, p[6], p[7] - w * 0.06];
  };
  const t = 0.115 * w;
  if (!mask) {
    c.lineCap = 'round';
    c.lineWidth = t;
    c.strokeStyle = rgba(rgb, 0.1);
    for (let i = 0; i < 7; i++) {
      seg(...mid(i))(c);
      c.stroke();
    }
  } else {
    neon(c, (q) => {
      q.beginPath();
      for (let i = 0; i < 7; i++) {
        if (!mask[i]) continue;
        const m = mid(i);
        q.moveTo(m[0], m[1]);
        q.lineTo(m[2], m[3]);
      }
    }, rgb, t, k, 0.3);
  }
  c.restore();
}

function digitWindow(c, r, x, y, w, h, rgb) {
  c.fillStyle = '#010108';
  roundRectPath(c, x, y, w, h, 0.16 * r);
  c.fill();
  c.save();
  roundRectPath(c, x, y, w, h, 0.16 * r);
  c.clip();
  glow(c, x + w / 2, y + h / 2, w * 0.6, h * 0.75, rgb, 0.12);
  c.restore();
  neon(c, box(x, y, w, h, 0.16 * r), rgb, 0.045 * r, 0.75);
}

const LAMP_RGB = { open: lime, ready: cyan, winner: amber };

function paintLamp(c, spec, rgb, lit) {
  const { cx, cy, rx, ry, lines } = spec;
  const round = spec.shape === 'round';
  const outline = round
    ? (k) => {
        k.beginPath();
        k.arc(cx, cy, rx, 0, TAU);
      }
    : box(cx - rx, cy - ry, 2 * rx, 2 * ry, ry);
  c.save();
  if (lit) glow(c, cx, cy, rx * (round ? 2.2 : 1.4), ry * (round ? 2.2 : 3), rgb, 0.4);
  c.fillStyle = lit ? rgba(mixc(rgb, [10, 8, 30], 0.72), 1) : '#070616';
  outline(c);
  c.fill();
  if (lit) neon(c, outline, rgb, ry * 0.09, 1.1, 0.4);
  else {
    c.lineWidth = ry * 0.07;
    c.strokeStyle = rgba(rgb, 0.3);
    outline(c);
    c.stroke();
  }
  const fs = round ? rx * 0.42 : ry * 1.05;
  const n = lines.length;
  for (let i = 0; i < n; i++) {
    const y = cy + (i - (n - 1) / 2) * fs * 1.12 + fs * 0.05;
    if (lit) word(c, lines[i], cx, y, fs, mixc(rgb, white, 0.45), rx * (round ? 1.6 : 1.7), 1);
    else {
      c.font = `700 ${fs}px ${PLAIN}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = rgba(rgb, 0.38);
      c.fillText(lines[i], cx, y);
    }
  }
  c.restore();
}

/** The name in neon script: a tube bent into the letters, with a loose line under it. */
function scriptWord(c, text, cx, cy, fs, span, rgb, under) {
  c.save();
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  c.font = `bold ${fs}px ${SCRIPT}`;
  const tw = c.measureText(text).width;
  if (tw > span) {
    fs *= span / tw;
    c.font = `bold ${fs}px ${SCRIPT}`;
  }
  const w = Math.min(tw, span);
  const y = cy + fs * 0.27;
  c.translate(cx, y);
  c.rotate(-0.045);
  c.lineJoin = 'round';
  c.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 12; i++) {
    const a = 0.014 + 0.16 * Math.pow(i / 11, 2.4);
    c.lineWidth = fs * (0.07 + 0.62 * Math.pow(1 - i / 12, 1.6));
    c.strokeStyle = rgba(rgb, a);
    c.strokeText(text, 0, 0);
  }
  c.globalCompositeOperation = 'source-over';
  c.lineWidth = fs * 0.035;
  c.strokeStyle = rgba(mixc(rgb, white, 0.15), 1);
  c.strokeText(text, 0, 0);
  c.fillStyle = rgba(mixc(rgb, [255, 255, 255], 0.84), 1);
  c.fillText(text, 0, 0);
  neon(c, (k) => {
    k.beginPath();
    k.moveTo(-w * 0.46, fs * 0.25);
    k.quadraticCurveTo(0, fs * 0.16, w * 0.5, fs * 0.2);
  }, under, fs * 0.035, 0.9);
  c.restore();
  return fs;
}

function paintMarquee(c, g, Lo) {
  const { W, r } = g;
  const { glassH, bz, ix0, ix1, iy1, iw, ih, rowH } = Lo;
  const paneH = iy1 - bz;
  c.fillStyle = lin(c, 0, 0, 0, glassH, [[0, '#34335e'], [0.05, '#12112a'], [0.9, '#090819'], [1, '#1f1e42']]);
  c.fillRect(0, 0, W, glassH);
  c.fillStyle = lin(c, 0, bz, 0, iy1, [[0, '#070618'], [0.5, '#0c0a26'], [1, '#05040f']]);
  roundRectPath(c, ix0, bz, iw, paneH, 0.32 * r);
  c.fill();
  c.save();
  roundRectPath(c, ix0, bz, iw, paneH, 0.32 * r);
  c.clip();
  glow(c, Lo.cx, bz + paneH * 0.5, iw * 0.5, paneH * 0.7, vio, 0.16);
  c.fillStyle = 'rgba(200,210,255,0.045)';
  c.beginPath();
  c.moveTo(ix0 + iw * 0.02, iy1);
  c.lineTo(ix0 + iw * 0.2, bz);
  c.lineTo(ix0 + iw * 0.33, bz);
  c.lineTo(ix0 + iw * 0.15, iy1);
  c.fill();
  c.restore();
  // The trim: magenta from the left, cyan from the right, as the rails below.
  c.save();
  c.beginPath();
  c.rect(0, 0, W / 2, glassH);
  c.clip();
  const pin = 0.1 * r;
  const frame = box(ix0 + pin, bz + pin, iw - 2 * pin, paneH - 2 * pin, 0.26 * r);
  neon(c, frame, mag, 0.075 * r, 1);
  c.restore();
  c.save();
  c.beginPath();
  c.rect(W / 2, 0, W / 2, glassH);
  c.clip();
  neon(c, frame, cyan, 0.075 * r, 1);
  c.restore();

  const specs = lampSpecs(Lo);
  for (const key of ['open', 'ready', 'winner']) paintLamp(c, specs[key], LAMP_RGB[key], false);
  const S = Lo.score;
  const wx = S.cx - S.w / 2;
  digitWindow(c, r, wx, S.cy - S.h / 2, S.w, S.h, cyan);
  for (const d of S.digits) tubes(c, d.x, d.y, S.dw, S.dh, null, cyan);
  const P = Lo.played;
  digitWindow(c, r, P.cx - P.w / 2, P.cy - P.h / 2, P.w, P.h, mag);
  tubes(c, P.x, P.y, P.dw, P.dh, null, mag);
  const fs = 0.118 * rowH;
  c.font = `700 ${fs}px ${PLAIN}`;
  c.textBaseline = 'middle';
  c.textAlign = 'left';
  const track = fs * 0.2;
  const gap = 0.045 * W;
  const ty = P.cy + 0.004 * rowH;
  labelGlow(c, 'BALLS', P.cx - P.w / 2 - gap - spacedWidth(c, 'BALLS', track), ty, track, fs, HOT);
  labelGlow(c, 'PLAYED', P.cx + P.w / 2 + gap, ty, track, fs, HOT);
  // The name, either side of the score, as on Classic's glass.
  const words = NAME.trim().split(/\s+/);
  const half = Math.ceil(words.length / 2);
  const cut = Math.ceil(NAME.length / 2);
  const a = words.length > 1 ? words.slice(0, half).join(' ') : NAME.slice(0, cut);
  const b = words.length > 1 ? words.slice(half).join(' ') : NAME.slice(cut);
  const l0 = ix0 + 0.05 * W;
  const l1 = wx - 0.03 * W;
  const r0 = wx + S.w + 0.03 * W;
  const r1 = ix1 - 0.05 * W;
  const size = 0.45 * ih;
  scriptWord(c, a, (l0 + l1) / 2, S.cy + 0.035 * ih, size, (l1 - l0) * 0.92, mag, cyan);
  scriptWord(c, b, (r0 + r1) / 2, S.cy + 0.035 * ih, size, (r1 - r0) * 0.92, cyan, mag);
}

function labelGlow(c, text, x, y, track, fs, rgb) {
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.lineJoin = 'round';
  for (const [m, a] of [[0.45, 0.06], [0.22, 0.14]]) {
    c.lineWidth = fs * m;
    c.strokeStyle = rgba(rgb, a);
    spaced(c, text, x, y, track, true);
  }
  c.globalCompositeOperation = 'source-over';
  c.fillStyle = rgba(mixc(rgb, white, 0.35), 0.95);
  spaced(c, text, x, y, track, false);
  c.restore();
}

/** The lit lamps, the digits and the small second window, as the same sprites view.js draws for Classic. */
function bakeSprites(g, Lo, sc) {
  const specs = lampSpecs(Lo);
  const mk = (key, pad) => {
    const s = specs[key];
    const x = s.cx - s.rx - pad;
    const y = s.cy - s.ry - pad;
    const w = 2 * s.rx + 2 * pad;
    const h = 2 * s.ry + 2 * pad;
    const canvas = makeCanvas(w * sc, h * sc);
    const c = canvas.getContext('2d');
    c.scale(sc, sc);
    c.translate(-x, -y);
    paintLamp(c, s, LAMP_RGB[key], true);
    return { canvas, x, y, w, h };
  };
  const lamps = { open: mk('open', specs.open.rx * 1.3), ready: mk('ready', specs.ready.rx * 1.3), winner: mk('winner', specs.winner.ry * 2.6) };
  const digits = (dw, dh, rgb, k) => {
    const pad = dw * 0.7;
    const w = dw + 2 * pad + dh * 0.15;
    const h = dh + 2 * pad;
    const cans = DIGIT_MASK.map((mask) => {
      const cv = makeCanvas(w * sc, h * sc);
      const c = cv.getContext('2d');
      c.scale(sc, sc);
      tubes(c, pad, pad, dw, dh, mask, rgb, k);
      return cv;
    });
    return { cans, pad, w, h };
  };
  const P = Lo.played;
  const probe = makeCanvas(4, 4).getContext('2d');
  const fs0 = 0.118 * Lo.rowH;
  const at = (fs) => {
    probe.font = `700 ${fs}px ${PLAIN}`;
  };
  at(fs0);
  const right = P.cx - P.w / 2 - 0.09 * g.W - spacedWidth(probe, 'BALLS', fs0 * 0.2);
  const pitch = P.dw * 1.3;
  const winW = 2 * pitch + P.dw + P.dh * 0.5;
  const gap = 0.03 * g.W;
  const window_ = (label, floor) => {
    let fs = fs0;
    let lw = spacedWidth(probe, label, fs * 0.2);
    const avail = right - (Lo.ix0 + 0.06 * g.W) - winW - gap;
    if (lw > avail) {
      fs = fs0 * Math.max(floor, avail / lw);
      at(fs);
      lw = spacedWidth(probe, label, fs * 0.2);
      at(fs0);
    }
    const winX = right - winW;
    const labelX = winX - gap - lw;
    const pad = 12;
    const x = labelX - pad;
    const y = P.cy - P.h / 2 - pad;
    const w = right - labelX + 2 * pad;
    const h = P.h + 2 * pad;
    const canvas = makeCanvas(w * sc, h * sc);
    const c = canvas.getContext('2d');
    c.scale(sc, sc);
    c.translate(-x, -y);
    digitWindow(c, g.r, winX, P.cy - P.h / 2, winW, P.h, cyan);
    const slots = [];
    for (let i = 0; i < 3; i++) {
      const sx = winX + winW / 2 + (i - 1) * pitch - P.dw / 2;
      slots.push({ x: sx, y: P.cy - P.dh / 2 });
      tubes(c, sx, P.cy - P.dh / 2, P.dw, P.dh, null, cyan);
    }
    c.font = `700 ${fs}px ${PLAIN}`;
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    labelGlow(c, label, labelX, P.cy + 0.004 * Lo.rowH, fs * 0.2, fs, cyan);
    return { frame: { canvas, x, y, w, h }, slots };
  };
  const dim = digits(P.dw, P.dh, cyan, 0.72);
  return {
    lamps,
    big: digits(Lo.score.dw, Lo.score.dh, cyan, 1.1),
    small: digits(P.dw, P.dh, mag, 1),
    toBeat: { ...window_('TO BEAT', 0.6), digits: dim },
    best: { ...window_('HIGH SCORE', 0.4), digits: dim },
  };
}

// ---------------------------------------------------------------- the coin, the lever's knob, the slot's shade

function bakeHand(g, sc) {
  const R = g.coin.r;
  const pad = 2;
  const side = 2 * R + 2 * pad;
  const face = makeCanvas(side * sc, side * sc);
  let c = face.getContext('2d');
  c.scale(sc, sc);
  c.translate(R + pad, R + pad);
  // The dime, struck in dark glass and gold light: the same nine marks round the same ten.
  c.fillStyle = lin(c, -R, -R, R, R, [[0, '#fff2c8'], [0.35, '#ffc65a'], [0.75, '#b06a14'], [1, '#5a2e06']]);
  c.beginPath();
  c.arc(0, 0, R, 0, TAU);
  c.fill();
  c.fillStyle = '#170d1e';
  c.beginPath();
  c.arc(0, 0, R * 0.84, 0, TAU);
  c.fill();
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU - Math.PI / 2;
    c.fillStyle = i === 8 ? '#ffb040' : '#cfe2ff';
    c.beginPath();
    c.arc(Math.cos(a) * R * 0.66, Math.sin(a) * R * 0.66, R * (i === 8 ? 0.1 : 0.065), 0, TAU);
    c.fill();
  }
  neonText(c, '10', 0, R * 0.03, R * 0.66, amber, { solid: true, k: 1 });
  c.fillStyle = 'rgba(255,255,255,0.4)';
  c.beginPath();
  c.ellipse(-R * 0.4, -R * 0.5, R * 0.3, R * 0.12, -0.7, 0, TAU);
  c.fill();
  const th = 0.19 * R;
  const edge = makeCanvas(th * sc, 2 * R * sc);
  c = edge.getContext('2d');
  c.scale(sc, sc);
  c.fillStyle = lin(c, 0, 0, th, 0, [[0, '#ffe7a8'], [0.5, '#ffb348'], [1, '#7a430c']]);
  roundRectPath(c, 0, 0, th, 2 * R, th / 2);
  c.fill();
  const sr = 1.5 * R;
  const shadow = makeCanvas(2 * sr * sc, 2 * sr * sc);
  c = shadow.getContext('2d');
  c.scale(sc, sc);
  const sg = c.createRadialGradient(sr, sr, 0, sr, sr, sr);
  sg.addColorStop(0, 'rgba(0,0,0,0.95)');
  sg.addColorStop(0.55, 'rgba(0,0,0,0.8)');
  sg.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = sg;
  c.fillRect(0, 0, 2 * sr, 2 * sr);
  // The knob: a ball of magenta glass, lit from inside, on a black arm.
  const K = g.lever.r;
  const kn = { x: -1.8 * K, y: -1.8 * K, w: 3.6 * K, h: 3.8 * K };
  kn.canvas = makeCanvas(kn.w * sc, kn.h * sc);
  c = kn.canvas.getContext('2d');
  c.scale(sc, sc);
  c.translate(-kn.x, -kn.y);
  c.fillStyle = '#05040f';
  roundRectPath(c, -0.25 * K, -0.25 * K, 0.5 * K, 1.3 * K, 0.25 * K);
  c.fill();
  c.strokeStyle = rgba(mag, 0.8);
  c.lineWidth = 0.05 * K;
  c.stroke();
  glow(c, 0, 0, 1.75 * K, 1.75 * K, mag, 0.55);
  const kg = c.createRadialGradient(-0.25 * K, -0.3 * K, 0.05 * K, 0, 0, K);
  kg.addColorStop(0, '#ffe6fb');
  kg.addColorStop(0.3, '#ff7ade');
  kg.addColorStop(0.72, '#d01d9c');
  kg.addColorStop(1, '#5e0a52');
  c.fillStyle = kg;
  c.beginPath();
  c.arc(0, 0, K, 0, TAU);
  c.fill();
  c.lineWidth = 0.05 * K;
  c.strokeStyle = 'rgba(255,210,248,0.9)';
  c.stroke();
  c.fillStyle = 'rgba(255,255,255,0.85)';
  c.beginPath();
  c.ellipse(-0.4 * K, -0.46 * K, 0.2 * K, 0.1 * K, -0.7, 0, TAU);
  c.fill();
  return { coin: { face: { canvas: face, off: R + pad, size: side }, edge: { canvas: edge, w: th }, shadow: { canvas: shadow, r: sr }, R }, knob: kn };
}

/** The shade of the ball return's far end, laid over the waiting balls, and the glint of its glass. */
function bakeSlot(g, sc) {
  const ch = g.chute;
  const r = g.r;
  const x = ch.x - ch.w / 2;
  const y = ch.y0;
  const w = ch.w;
  const h = ch.y1 - ch.y0;
  const canvas = makeCanvas(w * sc, h * sc);
  const c = canvas.getContext('2d');
  c.scale(sc, sc);
  c.translate(-x, -y);
  roundRectPath(c, x, y, w, h, 0.38 * r);
  c.clip();
  c.fillStyle = lin(c, 0, y, 0, y + r, [[0, 'rgba(0,0,8,0.8)'], [1, 'rgba(0,0,8,0)']]);
  c.fillRect(x, y, w, r);
  c.fillStyle = 'rgba(210,225,255,0.1)';
  c.fillRect(x + 0.1 * r, y + 0.4 * r, 0.09 * r, h - 0.8 * r);
  return { canvas, x, y, w, h };
}

// ---------------------------------------------------------------- all of it

export function paintCosmicMachine(c, g, Lo, sun = false) {
  const r = g.r;
  c.fillStyle = '#05040f';
  c.fillRect(0, 0, g.W, Lo.glassH + r);
  paintBoardGlass(c, g, Lo);
  paintRunway(c, g);
  paintRamp(c, g);
  paintFoulLine(c, g);
  paintNearEnd(c, g);
  paintRings(c, g, sun);
  for (const s of railSegments(g, Lo)) paintRail(c, g, s);
  // The wide rails' ends, where the side panels begin.
  if (Lo.sideW > 2) {
    for (const [xa, xb, rgb] of [[Lo.sideW, g.x0, mag], [g.x1, g.W - Lo.sideW, cyan]]) {
      c.fillStyle = rgba(rgb, 0.55);
      c.fillRect(xa, g.lipY, xb - xa, 0.045 * r);
    }
  }
  paintArch(c, g);
  paintChute(c, g);
  paintCoinPlate(c, g);
  paintLeverPlate(c, g);
  const railY = g.glassY - Lo.nbB;
  if (Lo.nbS > 1) {
    paintNet(c, g, g.bx0 - Lo.nbS, railY, g.bx0, g.lipY, 'right', vio);
    paintNet(c, g, g.bx1, railY, g.bx1 + Lo.nbS, g.lipY, 'left', vio);
  }
  paintNet(c, g, g.bx0 - Lo.nbS, railY, g.bx1 + Lo.nbS, g.boardY0, 'bottom', vio);
  paintShoe(c, g);
  // The bar under the marquee.
  const x0 = g.bx0 - Lo.nbS;
  c.fillStyle = lin(c, 0, railY, 0, railY + 0.36 * r, [[0, '#3c3b6c'], [0.3, '#15142f'], [1, '#07061a']]);
  c.fillRect(x0, railY, g.bx1 + Lo.nbS - x0, 0.36 * r);
  paintMarquee(c, g, Lo);
}

export function bakeCosmicMachine(g, want) {
  const plan = planTiles(g.W, g.L, want);
  const sc = plan.sc;
  const Lo = layoutOf(g);
  const band = (t, sun) => {
    const canvas = makeCanvas(plan.wPx, t.rows);
    const c = canvas.getContext('2d');
    c.translate(0, -t.row0);
    c.scale(sc, sc);
    paintCosmicMachine(c, g, Lo, sun);
    return canvas;
  };
  // The bands with the pockets' numbers in them are painted twice: `plain`, and `sun` with the doubled ones.
  const spots = WALL_LABELS.map((L) => labelSpot(g, L));
  const y0 = Math.min(...spots.map((q) => q.y - q.size * 1.5));
  const y1 = Math.max(...spots.map((q) => q.y + q.size * 1.5));
  const tiles = plan.tiles.map((t) => {
    const canvas = band(t, false);
    const out = { canvas, plain: canvas, sun: null, y0: t.row0 / sc, h: t.rows / sc };
    if (out.y0 < y1 && out.y0 + out.h > y0) out.sun = band(t, true);
    return out;
  });
  return { tiles, scale: sc, layout: Lo, sprites: bakeSprites(g, Lo, sc), slot: bakeSlot(g, sc), hand: bakeHand(g, sc), bg: COSMIC.bg };
}
