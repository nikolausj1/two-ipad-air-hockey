// Shuffleboard's Cosmic scene, painted on a 2D canvas: what view.js draws in place of the Walnut Bar's
// table, pucks and marks. Loaded only when the scene is Cosmic. A sheet of smoked glass over deep space
// (cosmic-sky.js), black gloss rails with a neon tube let into them, dark gutters with a faint grid, the
// scoring lines and numerals as neon. The first-person view uses the same paint (paintNeon) on its glass.
//
// Painted once and kept: the table (its glass see-through), the pucks, the lights. A frame draws the sky on
// a small WebGL canvas, lays it under the table and puts the pucks on top.

import { createKit } from '../../gl/kit.js';
import { createLane } from '../../lane.js';
import { eachStar, STAR_RGB } from '../airhockey/scenes/cosmic-sky.js';
import { COSMIC, COSMIC_PUCK } from './theme.js';
import { createSky, skyMap } from './cosmic-sky.js';
import { createFx } from './cosmic-fx.js';
import { ST } from './sim.js';

const TAU = Math.PI * 2;
const SKY_PX = 1.25; // the sky's px a CSS px: soft clouds and small stars, stretched to the screen
const IDLE_MS = 30; // nothing on the table moves: the sky alone, about 30 times a second
const MAX_PIXELS = 6e6;
const { cyan, mag, vio, lime, amber, white } = COSMIC;
/** Neon colours by the number fx and the sprites use: seat 0, seat 1, a knock, the 3. */
export const FX_RGB = [cyan, mag, white, lime];
export const COSMIC_FONT = 'ui-rounded, "SF Pro Rounded", "Avenir Next", "Helvetica Neue", sans-serif';

const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const mix = (a, b, t) => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t));
const hex = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };

function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

function roundRect(c, x, y, w, h, r) {
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

// ------------------------------------------------------------------ neon

/**
 * A neon tube along `path(c)`: light falling off round it, coloured glass, a white-hot core. `w` is the tube's
 * width; `col(a)` a stroke style for that much of the colour; `glow` how strong the spill is.
 */
function neon(c, path, w, col, glow = 1, hot = 0.92) {
  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  for (const [k, a] of SPILL) {
    c.strokeStyle = col(a * glow);
    c.lineWidth = w * k;
    c.beginPath();
    path(c);
    c.stroke();
  }
  c.strokeStyle = col(1);
  c.lineWidth = w;
  c.beginPath();
  path(c);
  c.stroke();
  c.strokeStyle = `rgba(255,255,255,${hot})`;
  c.lineWidth = w * 0.42;
  c.beginPath();
  path(c);
  c.stroke();
  c.restore();
}

// The spill: many wide faint strokes, so no edge of any one shows.
const SPILL = Array.from({ length: 14 }, (_, i) => { const k = 13 - i * 0.85; return [k, 0.012 + 0.2 / (k * k)]; });

/** The numerals as bent tubes, one unit tall, centred. */
const DIGIT = {
  1: (c, x, y, s) => { c.moveTo(x - 0.17 * s, y - 0.3 * s); c.lineTo(x + 0.05 * s, y - 0.5 * s); c.lineTo(x + 0.05 * s, y + 0.5 * s); },
  2: (c, x, y, s) => {
    c.arc(x, y - 0.21 * s, 0.29 * s, Math.PI * 1.02, TAU + 0.55);
    c.quadraticCurveTo(x + 0.13 * s, y + 0.14 * s, x - 0.29 * s, y + 0.5 * s);
    c.lineTo(x + 0.31 * s, y + 0.5 * s);
  },
  3: (c, x, y, s) => {
    c.arc(x - 0.02 * s, y - 0.255 * s, 0.245 * s, -Math.PI * 0.88, Math.PI * 0.5);
    c.arc(x - 0.02 * s, y + 0.235 * s, 0.265 * s, -Math.PI * 0.5, Math.PI * 0.88);
  },
};

/**
 * The scoring lines, foul lines and numerals on the glass, in lane coordinates. Pink for the 3, violet
 * for the 2, cyan for the 1 and the far foul line (a double tube), amber for the shooter's own line.
 */
export function paintNeon(c, g) {
  const bw = g.x1 - g.x0;
  const mx = (g.x0 + g.x1) / 2;
  const in0 = g.x0 + 3;
  const in1 = g.x1 - 3;
  const line = (y, w, rgb, glow) => neon(c, (k) => { k.moveTo(in0, y); k.lineTo(in1, y); }, w, (a) => rgba(rgb, a), glow);
  const vi = mix(vio, white, 0.12);
  line(g.zone3Y, 4, mag, 0.85);
  line(g.zone2Y, 4, vi, 0.95);
  line(g.farFoulY - 4.5, 2.6, cyan, 0.9);
  line(g.farFoulY + 4.5, 2.6, cyan, 0.9);
  line(g.nearFoulY, 5, amber, 0.9);
  const num = (n, ya, yb, rgb) => {
    const s = Math.min((yb - ya) * 0.66, bw * 0.34);
    neon(c, (k) => DIGIT[n](k, mx, (ya + yb) / 2, s), s * 0.062, (a) => rgba(rgb, a), 0.85, 0.88);
  };
  num(3, g.y0, g.zone3Y, mag);
  num(2, g.zone3Y, g.zone2Y, vi);
  num(1, g.zone2Y, g.farFoulY, cyan);
}

/** How dark the smoked glass is at lane y: clearer over the runway, darker where pucks are read and counted. */
export const GLASS = { run: 0.22, score: 0.58 };

/** The whole still table on a clear canvas. Returns { canvas, margin, scale }, as view.js's own bake does. */
export function bakeTable(g, want) {
  const rw = g.W * 0.045;
  const margin = rw * 2.6;
  const wl = g.W + margin * 2;
  const hl = g.L + margin * 2;
  const s = Math.min(want, Math.sqrt(MAX_PIXELS / (wl * hl)));
  const canvas = canvasOf(wl * s, hl * s);
  const c = canvas.getContext('2d');
  c.scale(canvas.width / wl, canvas.height / hl);
  c.translate(margin, margin);
  const { W, L, x0, x1, y0, y1 } = g;
  const outer = (k) => roundRect(k, -rw, -rw, W + rw * 2, L + rw * 2, rw * 0.95);
  const board = (k) => k.rect(x0, y0, x1 - x0, y1 - y0);
  // magenta on one side, cyan on the other, changing over along the two ends
  const round = (a) => {
    const gr = c.createLinearGradient(-rw, 0, W + rw, 0);
    gr.addColorStop(0.2, rgba(mag, a));
    gr.addColorStop(0.5, rgba(vio, a));
    gr.addColorStop(0.8, rgba(cyan, a));
    return gr;
  };

  // ---- the shade the table throws on the sky behind it, so its edge stands clear
  c.save();
  c.shadowColor = 'rgba(2,1,8,0.95)';
  c.shadowBlur = rw * 1.5 * s;
  c.fillStyle = '#04020c';
  c.beginPath(); outer(c); c.fill();
  c.restore();
  // ---- the glass lets the sky through: clear what was filled under the board
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.beginPath(); board(c); c.fill();
  c.restore();

  // ---- the rails: black gloss, a sheen along the top
  c.save();
  c.beginPath(); outer(c); c.rect(0, 0, W, L); c.clip('evenodd');
  c.fillStyle = '#0a0818';
  c.fillRect(-rw, -rw, W + rw * 2, L + rw * 2);
  for (const [xa, ya, xb, yb] of [[-rw, 0, 0, 0], [W + rw, 0, W, 0]]) {
    const gr = c.createLinearGradient(xa, ya, xb, yb);
    gr.addColorStop(0, 'rgba(150,140,220,0.34)');
    gr.addColorStop(0.16, 'rgba(60,52,110,0.3)');
    gr.addColorStop(0.5, 'rgba(10,8,24,0)');
    gr.addColorStop(0.9, 'rgba(70,60,130,0.22)');
    gr.addColorStop(1, 'rgba(0,0,0,0.6)');
    c.fillStyle = gr;
    c.fillRect(Math.min(xa, xb), 0, rw, L);
  }
  c.restore();

  // ---- the gutters: nearly black, a faint grid, light from the tube falling in from the rail
  c.save();
  c.beginPath(); c.rect(0, 0, W, L); board(c); c.clip('evenodd');
  c.fillStyle = '#07051a';
  c.fillRect(0, 0, W, L);
  const st = Math.max(10, x0 / 4);
  c.lineWidth = 1.1;
  c.strokeStyle = 'rgba(118,104,255,0.3)';
  c.beginPath();
  for (let x = st / 2; x < W; x += st) if (x < x0 || x > x1) { c.moveTo(x, 0); c.lineTo(x, L); }
  for (let y = ((L / 2) % st) - st; y < L; y += st) { c.moveTo(0, y); c.lineTo(W, y); }
  c.stroke();
  const spill = x0 * 0.85;
  for (const [xa, xb, rgb] of [[0, spill, mag], [W, W - spill, cyan]]) {
    const gr = c.createLinearGradient(xa, 0, xb, 0);
    gr.addColorStop(0, rgba(rgb, 0.34));
    gr.addColorStop(0.35, rgba(rgb, 0.13));
    gr.addColorStop(1, rgba(rgb, 0));
    c.fillStyle = gr;
    c.fillRect(Math.min(xa, xb), 0, spill, L);
  }
  // the board stands above it: a dark edge round its foot
  c.shadowColor = 'rgba(0,0,0,0.95)';
  c.shadowBlur = 16 * s;
  c.fillStyle = '#000';
  c.beginPath(); board(c); c.fill();
  c.restore();

  // ---- the glass
  c.save();
  c.beginPath(); board(c); c.clip();
  const gl = c.createLinearGradient(0, y0, 0, y1);
  const at = (y) => Math.min(1, Math.max(0, (y - y0) / (y1 - y0)));
  gl.addColorStop(0, rgba(COSMIC.glass, GLASS.score));
  gl.addColorStop(at(g.zone2Y), rgba(COSMIC.glass, GLASS.score));
  gl.addColorStop(at(g.farFoulY), rgba(COSMIC.glass, (GLASS.score + GLASS.run) / 2));
  gl.addColorStop(at(g.nearFoulY), rgba(COSMIC.glass, GLASS.run));
  gl.addColorStop(1, rgba(COSMIC.glass, GLASS.run + 0.1));
  c.fillStyle = gl;
  c.fillRect(x0, y0, x1 - x0, y1 - y0);
  // each zone's own faint tint
  for (const [ya, yb, rgb] of [[y0, g.zone3Y, mag], [g.zone3Y, g.zone2Y, vio], [g.zone2Y, g.farFoulY, cyan]]) {
    c.fillStyle = rgba(rgb, 0.05);
    c.fillRect(x0, ya, x1 - x0, yb - ya);
  }
  // the rails' tubes, mirrored soft in the glass along each side
  const soft = (x1 - x0) * 0.13;
  for (const [xa, xb, rgb] of [[x0, x0 + soft, mag], [x1, x1 - soft, cyan]]) {
    const gr = c.createLinearGradient(xa, 0, xb, 0);
    gr.addColorStop(0, rgba(rgb, 0.24));
    gr.addColorStop(0.4, rgba(rgb, 0.07));
    gr.addColorStop(1, rgba(rgb, 0));
    c.fillStyle = gr;
    c.fillRect(Math.min(xa, xb), y0, soft, y1 - y0);
  }
  c.restore();
  paintNeon(c, g);

  // ---- the board's edge: a bright line where the glass is cut
  c.lineWidth = 2;
  c.strokeStyle = round(0.85);
  c.strokeRect(x0 + 1, y0 + 1, x1 - x0 - 2, y1 - y0 - 2);
  c.lineWidth = 0.8;
  c.strokeStyle = 'rgba(255,255,255,0.55)';
  c.strokeRect(x0 + 1, y0 + 1, x1 - x0 - 2, y1 - y0 - 2);

  // ---- the tube in the rail
  neon(c, (k) => roundRect(k, -rw * 0.5, -rw * 0.5, W + rw, L + rw, rw * 0.55), rw * 0.15, round, 1.15);
  c.strokeStyle = 'rgba(190,180,255,0.35)';
  c.lineWidth = 1.2;
  c.beginPath(); outer(c); c.stroke();
  return { canvas, margin, scale: canvas.width / wl };
}

// ------------------------------------------------------------------ pucks and lights

/** The top of a puck: its cap and its rings, radius `r`, centred. Also the first-person puck's cap texture. */
export function paintCap(c, r, seat) {
  const k = COSMIC_PUCK[seat];
  const f = hex(k.fill);
  const disc = (q) => { c.beginPath(); c.arc(0, 0, q, 0, TAU); };
  const gr = c.createRadialGradient(-r * 0.3, -r * 0.36, r * 0.05, 0, 0, r);
  gr.addColorStop(0, seat === 0 ? '#ffffff' : '#46206f');
  gr.addColorStop(0.5, rgba(f, 1));
  gr.addColorStop(1, k.edge);
  c.fillStyle = gr;
  disc(r); c.fill();
  // one thin ring let into the top, lit
  c.strokeStyle = rgba(k.glow, seat === 0 ? 0.35 : 0.3);
  c.lineWidth = r * 0.15;
  disc(r * 0.6); c.stroke();
  c.strokeStyle = seat === 0 ? '#26b9dc' : rgba(mix(mag, white, 0.25), 1);
  c.lineWidth = r * 0.055;
  disc(r * 0.6); c.stroke();
}

export function bakePuck(owner, r, lifted) {
  const seat = owner === 0 ? 0 : 1;
  const k = COSMIC_PUCK[seat];
  const R = r * (lifted ? 1.1 : 1);
  const S = Math.ceil(R * 3.9);
  const canvas = canvasOf(S, S);
  const c = canvas.getContext('2d');
  c.translate(S / 2, S / 2);
  const disc = (q) => { c.beginPath(); c.arc(0, 0, q, 0, TAU); };
  // the dark it stands in, then its own light round it
  const dark = c.createRadialGradient(0, 0, R * 0.8, 0, 0, R * 1.5);
  dark.addColorStop(0, 'rgba(2,1,10,0.85)');
  dark.addColorStop(1, 'rgba(2,1,10,0)');
  c.fillStyle = dark;
  disc(R * 1.5); c.fill();
  const g = c.createRadialGradient(0, 0, R * 0.92, 0, 0, R * 1.9);
  const a = (seat === 0 ? 0.62 : 0.72) * (lifted ? 1.25 : 1);
  g.addColorStop(0, rgba(k.glow, Math.min(1, a)));
  g.addColorStop(0.22, rgba(k.glow, a * 0.42));
  g.addColorStop(0.55, rgba(k.glow, a * 0.12));
  g.addColorStop(1, rgba(k.glow, 0));
  c.fillStyle = g;
  disc(R * 1.9); c.fill();
  // the body
  const b = c.createLinearGradient(-R * 0.7, -R * 0.7, R * 0.7, R * 0.7);
  if (seat === 0) {
    b.addColorStop(0, '#ffffff'); b.addColorStop(0.5, '#b8e6f5'); b.addColorStop(1, '#5fa9c6');
  } else {
    b.addColorStop(0, '#3b2060'); b.addColorStop(0.5, '#160826'); b.addColorStop(1, '#07020f');
  }
  c.fillStyle = b;
  disc(R); c.fill();
  // the glowing rim: thin on the pale puck, the brightest thing on the dark one
  if (seat === 0) {
    c.strokeStyle = 'rgba(16,96,130,0.75)';
    c.lineWidth = R * 0.03;
    disc(R * 0.84); c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.95)';
    c.lineWidth = R * 0.05;
    disc(R * 0.965); c.stroke();
  } else {
    c.strokeStyle = rgba(mag, 0.5);
    c.lineWidth = R * 0.17;
    disc(R * 0.905); c.stroke();
    c.strokeStyle = rgba(mix(mag, white, 0.2), 1);
    c.lineWidth = R * 0.085;
    disc(R * 0.925); c.stroke();
    c.strokeStyle = 'rgba(255,226,248,0.95)';
    c.lineWidth = R * 0.03;
    disc(R * 0.925); c.stroke();
  }
  paintCap(c, R * 0.78, seat);
  // a soft window of light, upper left
  c.save();
  disc(R * 0.78); c.clip();
  c.translate(-R * 0.3, -R * 0.36);
  c.rotate(-Math.PI / 4);
  c.scale(1, 0.4);
  const sh = c.createRadialGradient(0, 0, 0, 0, 0, R * 0.46);
  sh.addColorStop(0, `rgba(255,255,255,${seat === 0 ? 0.9 : 0.34})`);
  sh.addColorStop(0.6, `rgba(255,255,255,${seat === 0 ? 0.5 : 0.18})`);
  sh.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = sh;
  c.beginPath(); c.arc(0, 0, R * 0.46, 0, TAU); c.fill();
  c.restore();
  return { canvas, size: S };
}

/** The lights, 128 px square, in one colour: 'ring' | 'burst' | 'spark' | 'glow' | 'halo'. */
export function paintLight(kind, rgb) {
  const N = 128;
  const cv = canvasOf(N, N);
  const c = cv.getContext('2d');
  c.translate(N / 2, N / 2);
  const rad = (stops) => {
    const g = c.createRadialGradient(0, 0, 0, 0, 0, N / 2);
    for (const [o, a, w] of stops) g.addColorStop(o, rgba(w ? mix(rgb, white, w) : rgb, a));
    c.fillStyle = g;
    c.fillRect(-N / 2, -N / 2, N, N);
  };
  if (kind === 'ring') rad([[0, 0], [0.62, 0], [0.78, 0.22], [0.86, 0.95, 0.6], [0.9, 0.5], [1, 0]]);
  else if (kind === 'halo') rad([[0, 0], [0.4, 0], [0.47, 0.95, 0.4], [0.56, 0.42], [1, 0]]);
  else if (kind === 'glow') rad([[0, 0.9, 0.3], [0.3, 0.42], [1, 0]]);
  else if (kind === 'spark') rad([[0, 1, 1], [0.18, 0.9, 0.5], [0.45, 0.25], [1, 0]]);
  else {
    // a star burst: long and short rays
    for (let i = 0; i < 16; i++) {
      const len = (N / 2) * (i % 2 ? 0.62 : 0.98);
      c.save();
      c.rotate((i / 16) * TAU);
      const g = c.createLinearGradient(0, 0, len, 0);
      g.addColorStop(0.12, rgba(mix(rgb, white, 0.6), 0));
      g.addColorStop(0.36, rgba(mix(rgb, white, 0.5), 0.9));
      g.addColorStop(1, rgba(rgb, 0));
      c.fillStyle = g;
      c.beginPath(); c.moveTo(0, -3.4); c.lineTo(len, 0); c.lineTo(0, 3.4); c.fill();
      c.restore();
    }
  }
  return cv;
}

/** A counted puck's worth on a dark glass tag with a lime edge, w x h px, centred on (0, 0). */
export function paintTag(c, text, w, h) {
  c.beginPath();
  roundRect(c, -w / 2, -h / 2, w, h, h * 0.24);
  c.fillStyle = 'rgba(6,4,22,0.94)';
  c.fill();
  c.strokeStyle = rgba(lime, 0.28);
  c.lineWidth = h * 0.12;
  c.stroke();
  c.strokeStyle = rgba(lime, 1);
  c.lineWidth = h * 0.045;
  c.stroke();
  c.fillStyle = '#ffffff';
  c.font = `700 ${h * 0.74}px ${COSMIC_FONT}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(String(text), 0, h * 0.04);
}

// ------------------------------------------------------------------ one view's moving part

/** What view.js calls while the scene is Cosmic: one for each view. */
export function createCosmic() {
  let kit = null;
  let sky = null;
  let skyCv = null;
  let broken = false; // no WebGL2 here: a still sky
  let still = null; // { key, canvas }
  let sm = null;
  let lane = null;
  const fx = createFx();
  const lights = new Map();
  let lastKey = 0;
  let lastAt = -1e9;

  const light = (kind, i) => {
    const k = `${kind}${i}`;
    let v = lights.get(k);
    if (!v) { v = paintLight(kind, FX_RGB[i]); lights.set(k, v); }
    return v;
  };

  function put(ctx, kind, x, y, size, turn, alpha, i) {
    if (alpha <= 0.004) return;
    ctx.save();
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.translate(x, y);
    if (turn) ctx.rotate(turn);
    ctx.drawImage(light(kind, i), -size / 2, -size / 2, size, size);
    ctx.restore();
  }

  function startSky() {
    try {
      skyCv = document.createElement('canvas');
      kit = createKit(skyCv, { antialias: false, onLost() { sky = null; }, onRestored() { sky = createSky(kit); } });
      sky = createSky(kit);
    } catch (err) {
      console.warn('Cosmic: the sky stands still here.', err && err.message);
      if (kit) kit.dispose();
      kit = null;
      sky = null;
      broken = true;
    }
  }

  /** Without WebGL2: dark space and its stars, painted once. */
  function stillSky(w, h, px) {
    const key = `${w}x${h},${sm.map.oy}`;
    if (!still || still.key !== key) {
      const cv = canvasOf(w, h);
      const c = cv.getContext('2d');
      const g = c.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#0b0626'); g.addColorStop(0.5, '#1c0a3c'); g.addColorStop(1, '#06061c');
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
      const m = sm.map;
      const P = Math.abs(m.xx);
      const Q = Math.abs(m.yy);
      eachStar(m.ox - P, m.ox + P, m.oy - Q, m.oy + Q, 9, (p, q, mg, t) => {
        c.fillStyle = `rgba(${STAR_RGB[t]},${0.3 + 0.7 * mg})`;
        c.beginPath();
        c.arc(((p - m.ox) / m.xx + 1) * w / 2, (1 - (q - m.oy) / m.yy) * h / 2, px * (0.6 + 1.2 * mg), 0, TAU);
        c.fill();
      });
      still = { key, canvas: cv };
    }
    return still.canvas;
  }

  function keyOf(ctx, f) {
    let s = 2166136261;
    const add = (v) => { s = Math.imul(s ^ Math.round(v * 16), 16777619) >>> 0; };
    add(ctx.canvas.width); add(ctx.canvas.height); add((f.upright || 0) * 100);
    for (const p of f.pucks || []) { add(p.id); add(p.x); add(p.y); add(p.st); add(p.fallS || 0); }
    const h = f.hand;
    if (h) { add(h.x); add(h.y); add(h.held ? 1 : 0); add(h.owner); } else add(-1);
    add(f.summary && f.summary.counted ? f.summary.counted.length + 1 : 0);
    add(f.ghosts ? f.ghosts.length : 0);
    return s;
  }

  return {
    bakeTable,
    bakePuck,

    /** Whether this frame has anything new. An idle table is drawn about 30 times a second, for its sky. */
    due(ctx, g, frame) {
      const now = frame.nowMs || 0;
      fx.watch(g, frame);
      const key = keyOf(ctx, frame);
      const busy = key !== lastKey || (frame.ghosts && frame.ghosts.length) || fx.live(now);
      if (!busy && now >= lastAt && now - lastAt < IDLE_MS) return false;
      lastKey = key;
      lastAt = now;
      return true;
    },

    /** The sky, over the whole canvas. `ctx` comes with the lane's transform and leaves with it. */
    sky(ctx, g, frame) {
      const w = ctx.canvas.width;
      const h = ctx.canvas.height;
      const cfg = { W: g.W, H: g.H, G: g.G };
      const mode = frame.mode || 'solo';
      const m = ctx.getTransform();
      const k = Math.hypot(m.a, m.b) || 1; // device px a lane px
      // The screen in CSS px, for a lane of our own: only the proportions matter to it.
      if (!lane) lane = createLane(cfg);
      lane.setConfig(cfg);
      const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
      const cssW = w / Math.min(3, dpr);
      const cssH = h / Math.min(3, dpr);
      lane.setView(mode, cssW, cssH);
      const q = Math.min(SKY_PX * cssW, w) / w; // the sky's px a device px
      sm = skyMap(lane, cfg, cssW, cssH, (q * w) / cssW, mode === 'solo', sm);
      if (!kit && !broken) startSky();
      let img;
      if (sky && !kit.lost) {
        const sw = Math.max(1, Math.round(w * q));
        const shh = Math.max(1, Math.round(h * q));
        if (skyCv.width !== sw || skyCv.height !== shh) { skyCv.width = sw; skyCv.height = shh; }
        kit.gl.viewport(0, 0, sw, shh);
        sky.draw(sm.map, sm.view);
        img = skyCv;
      } else img = stillSky(w, h, k);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(img, 0, 0, w, h);
      ctx.restore();
    },

    /** The light on the glass, under the pucks: trails, rings, bursts, the waiting puck's halo. */
    lights(ctx, g, frame) {
      const now = frame.nowMs || 0;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'butt';
      fx.trails(now, (pts, n, seat) => {
        const rgb = FX_RGB[seat];
        for (let i = 0; i + 1 < n; i++) {
          const a = i * 3;
          const age = pts[a + 2];
          const f = (1 - age) * (1 - age);
          if (f < 0.01) break;
          for (const [w, al] of [[1.7, 0.16], [0.8, 0.3]]) {
            ctx.strokeStyle = rgba(rgb, al * f);
            ctx.lineWidth = g.r * w * (0.25 + 0.75 * f);
            ctx.beginPath();
            ctx.moveTo(pts[a], pts[a + 1]);
            ctx.lineTo(pts[a + 3], pts[a + 4]);
            ctx.stroke();
          }
        }
      });
      fx.each(now, (kind, x, y, size, turn, alpha, i) => put(ctx, kind, x, y, size, turn, alpha, i));
      const h = frame.hand;
      if (h && !h.held) {
        const b = 0.5 + 0.5 * Math.sin(now / 300);
        put(ctx, 'halo', h.x, h.y, g.r * (4.7 + 0.5 * b), 0, 0.4 + 0.5 * b, h.owner === 0 ? 0 : 1);
      }
      ctx.restore();
    },

    /** The ring round a counted puck. */
    highlight(ctx, g, p, nowMs) {
      const b = 0.5 + 0.5 * Math.sin(nowMs / 320);
      const r = g.r * (1.24 + 0.03 * b);
      for (const [w, st] of [[0.34, rgba(lime, 0.2 + 0.1 * b)], [0.12, rgba(lime, 1)], [0.04, 'rgba(255,255,255,0.95)']]) {
        ctx.strokeStyle = st;
        ctx.lineWidth = g.r * w;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, TAU);
        ctx.stroke();
      }
    },

    dim(ctx, g, p) {
      ctx.fillStyle = 'rgba(3,2,14,0.6)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, g.r * 1.02, 0, TAU);
      ctx.fill();
    },

    /** A tag at (x, y), turned by `turn` to its reader. */
    label(ctx, g, value, x, y, turn) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(turn);
      paintTag(ctx, value, g.r * 1.8, g.r * 1.6);
      ctx.restore();
    },

    cutLine(ctx, g, y) {
      ctx.save();
      ctx.lineCap = 'round';
      for (const [w, st, dash] of [[11, 'rgba(255,255,255,0.12)', []], [3.6, 'rgba(255,255,255,0.95)', [20, 13]]]) {
        ctx.setLineDash(dash);
        ctx.strokeStyle = st;
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(g.x0, y);
        ctx.lineTo(g.x1, y);
        ctx.stroke();
      }
      ctx.restore();
    },

    dispose() {
      if (sky) sky.dispose();
      if (kit) {
        const x = kit.gl.getExtension('WEBGL_lose_context');
        kit.dispose();
        if (x) x.loseContext(); // hand the memory back now
      }
      kit = null;
      sky = null;
      if (skyCv) skyCv.width = skyCv.height = 1;
      skyCv = null;
      still = null;
      lights.clear();
      fx.clear();
    },
  };
}
