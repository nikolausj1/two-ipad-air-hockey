// Arcade scene, the table itself: its geometry, its lamps, the flat maps the bake lights, the carpet
// round it, and the plain 2D stand-in that is shown until the bake is done (or for good, where there
// is no WebGL2).
//
// "Table space" is used throughout: CSS px, origin at the middle of the whole table (on two iPads the
// middle of the gap between them), +y toward the host's goal. A screen shows it turned by g.s (-1 on
// the guest's), so both iPads paint two halves of one table under one set of lamps.

import { bakeLit } from './bake.js';
import { rng, fbmCanvas, scratches, roundRect, blurCanvas } from './paint.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const grey = (v) => { const q = Math.round(clamp(v, 0, 1) * 255); return `rgb(${q},${q},${q})`; };
export const mat = (r, m = 0, e = 0) => `rgb(${Math.round(r * 255)},${Math.round(m * 255)},${Math.round(e * 255)})`;

export const LED = {
  host: { core: '#ff9c44', mid: '#ff7a1c', deep: '#f04a08', lin: [1, 0.27, 0.03], rgb: '255,128,44' },
  guest: { core: '#5cbcff', mid: '#1f8fff', deep: '#0a5cf0', lin: [0.03, 0.27, 1], rgb: '56,156,255' },
};
const COBALT = '#1b45b0';
const RED = '#cf1f2b';
const BED = 0.16;
const FONT = '"Avenir Next", Avenir, Futura, "Helvetica Neue", Arial, sans-serif';

export function mk(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}
export const free = (c) => { if (c && c.width) { c.width = 0; c.height = 0; } };

// ---------------------------------------------------------------------------------------------
// Geometry

export function geom(api) {
  const { dpr, screenW: SW, screenH: SH, rx, ry, rw: w, rh, fw, ri, scale, solo, role, u } = api;
  const gap = api.G * scale;
  const half = api.H * scale;
  const battle = api.mode === 'battle';
  // The scores sit clear of Battle's corner buttons, as in the view (layoutButtons, drawHud).
  const lift = battle ? Math.max(0, 2 * Math.max(30, 36 * u) - 33 * u) : 0;
  const spots = solo
    ? [{ x: rx + 66 * u, y: ry + rh - 104 * u - lift, rot: false }, { x: rx + w - 66 * u, y: ry + 104 * u + (api.players === 'pass' ? lift : 0), rot: true }]
    : [{ x: rx + 66 * u, y: ry + rh - 104 * u - lift, rot: false }, { x: rx + w - 66 * u, y: ry + 86 * u, rot: false }];
  // Battle lays the opponent's item pill (view.js drawPill) by the middle of their score: that window is
  // smaller and nearer the rail, so the pill stands clear of it.
  const pill = battle && !(solo && api.players === 'pass');
  spots[0].k = 1;
  spots[1].k = pill ? 0.74 : 1;
  if (pill) spots[1].x += 16.5 * u;
  const g = {
    dpr, SW, SH, w, hw: w / 2, hl: half + gap / 2, gap, half, fw, ri, u, solo, role, spots, rx, ry, rh,
    s: role === 'guest' ? -1 : 1,
    cx: rx + w / 2,
    cy: solo ? ry + rh / 2 : ry - gap / 2,
    M: solo ? 0 : 64,             // painted and lit past the seam edge, then cropped: rail shadows meet there
    k: w / 773,                   // print sizes: 1 on an iPad
    ap: Math.max(6, fw * 0.95),   // the cabinet's apron outside the frame
    hpx: fw * 1.2,                // height of the rails over the lowest point, CSS px
    goalR: api.goalW0 * scale * 0.78,
    goalW: api.goalW0 * scale,
    puckR: api.puckR * scale,
    malletR: api.malletR * scale,
  };
  const f = (v) => v.toFixed(2);
  g.shape = [role, SW, SH, dpr, f(w), f(half), f(fw), battle ? 'b' : '', api.players === 'pass' ? 'p' : ''].join('|');
  g.key = g.shape + '|' + f(gap);
  return g;
}

export const toTable = (g, c) => c.setTransform(g.dpr * g.s, 0, 0, g.dpr * g.s, g.dpr * g.cx, g.dpr * (g.cy + g.M));
export const toScreen = (g, c) => c.setTransform(g.dpr, 0, 0, g.dpr, 0, g.dpr * g.M);
/** The rink's outline grown by d (table space). */
export function outline(c, g, d) {
  roundRect(c, -g.hw - d, -g.hl - d, 2 * (g.hw + d), 2 * (g.hl + d), Math.max(0, g.ri + d));
}
function ring(c, g, d0, d1) {
  c.beginPath();
  outline(c, g, d1);
  outline(c, g, d0);
  c.fill('evenodd');
}
function halfRect(c, g, side) {
  const far = g.hl + g.fw * 4;
  c.beginPath();
  c.rect(-g.w, side === 'host' ? 0 : -far, 2 * g.w, far);
}

// ---------------------------------------------------------------------------------------------
// Lamps, in table space (CSS px). Everything that is lit or casts a shadow reads these.

export function lamps(g) {
  const w = g.w;
  const list = {
    // Cold ceiling lights beyond the corner on each player's left hand: what throws the rail shadows.
    keys: [{ x: -1.15 * w, y: (g.solo ? -0.55 : -0.8) * w, z: 1.02 * w, power: 1.5 }],
    // The table's own light bar, hanging over it a little off the middle line.
    bar: { x: 0.44 * w, y: 0, z: 1.3 * w, hw: 0.03 * w, hh: g.hl * 0.62, power: 0.72 },
    eye: { x: 0, y: 0, z: 1.6 * w },
  };
  if (!g.solo) list.keys.push({ x: 1.15 * w, y: 0.8 * w, z: 1.02 * w, power: 1.25 });
  return list;
}

const X = (g, x) => g.dpr * (g.cx + g.s * x);
const Y = (g, y) => g.dpr * (g.cy + g.M + g.s * y);

function bakeLamps(g, o = {}) {
  const L = lamps(g), d = g.dpr, out = [];
  const S = !!o.sprite;   // a piece shows the light bar in its bevels and dome; the bed shows only the soft ceiling
  for (const k of L.keys) {
    out.push({ type: 'point', pos: [X(g, k.x), Y(g, k.y), k.z * d], radius: (S ? 0.17 : 0.1) * g.w * d, color: [0.95, 0.98, 1], intensity: k.power, specular: S ? 0.22 : 0.12 });
  }
  const b = L.bar;
  out.push({ type: 'rect', pos: [X(g, b.x), Y(g, b.y), b.z * d], halfW: (S ? 0.17 * g.w : b.hw) * d, halfH: (S ? 0.9 : 1) * b.hh * d, rot: 0, color: [0.96, 0.985, 1], intensity: b.power, shadow: false, specular: S ? 9 : 0 });
  for (const t of tubes(g)) out.push(tubeLamp(g, t, LED[t.side].lin, S ? 0.6 : 0.6));
  return out;
}

// The LED strips behind the milky inner wall: two along each half, one across each end on screen.
function tubes(g) {
  const x = g.hw - 3, y = g.hl - 3, m = g.fw * 1.4, in0 = g.solo ? g.fw * 0.5 : 0, own = g.role === 'guest' ? 'guest' : 'host';
  const list = [];
  for (const side of ['host', 'guest']) {
    const q = side === 'host' ? 1 : -1;
    for (const e of [-1, 1]) list.push({ side, a: [e * x, q * in0], b: [e * x, q * (y - m)] });
    if (g.solo || side === own) list.push({ side, a: [-x + m, q * y], b: [x - m, q * y] });
  }
  return list;
}
function tubeLamp(g, t, color, power) {
  const d = g.dpr, z = g.hpx * 0.62 * d;
  return {
    type: 'tube', a: [X(g, t.a[0]), Y(g, t.a[1]), z], b: [X(g, t.b[0]), Y(g, t.b[1]), z], radius: 2.4 * d,
    refDist: 58 * g.k * d, range: 0.19 * g.w * d, color, intensity: power, shadow: false, specular: 0.25,
  };
}

// What the gloss mirrors: a dark ceiling with light panels and neon.
let ceil = null;
export function ceiling() {
  if (ceil) return ceil;
  const c = mk(512, 768), k = c.getContext('2d');
  k.fillStyle = '#0a0d16';
  k.fillRect(0, 0, 512, 768);
  // Diffused ceiling lights far above: broad and unequal, with no edge to be seen in the laminate.
  const glow = (x, y, rx, ry, rot, col, a) => {
    k.save();
    k.translate(x, y); k.rotate(rot); k.scale(rx, ry);
    const q = k.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (let i = 0; i <= 12; i++) { const t = i / 12, v = Math.cos((t * Math.PI) / 2); q.addColorStop(t, `rgba(${col},${(a * v * v).toFixed(4)})`); }
    k.fillStyle = q; k.fillRect(-1, -1, 2, 2);
    k.restore();
  };
  glow(362, 262, 150, 210, 0.18, '222,236,255', 0.6);
  glow(150, 470, 130, 175, -0.25, '222,236,255', 0.55);
  glow(352, 610, 105, 130, 0.4, '222,236,255', 0.55);
  glow(120, 170, 100, 120, 0, '222,236,255', 0.4);
  ceil = c;
  return ceil;
}

/** How far the pictured ceiling reaches from the middle of the table, and how high it hangs. */
export const sky = (g) => ({ ex: 1.35 * g.w, ey: Math.max(1.35 * g.w, 2.4 * g.hl), z: 1.7 * g.w });

/** Everything bakeLit needs besides the maps, in the frame of the full bake canvas. */
export function room(g, o = {}) {
  const w = g.w, d = g.dpr, { ex, ey } = sky(g);
  return {
    eye: [X(g, 0), Y(g, 0), 1.6 * w * d],
    env: { canvas: ceiling(), rect: [X(g, -ex), Y(g, -ey), X(g, ex), Y(g, ey)], z: 1.7 * w * d, gain: o.gain || 6 },
    ambient: { color: [0.78, 0.88, 1], intensity: 0.2 },
    ao: { radius: g.hpx * 1.5 * d, strength: 1.25, bounce: 0.5 },
    lights: bakeLamps(g, o),
    exposure: 0.92,
  };
}

// ---------------------------------------------------------------------------------------------
// Print

function spaced(c, str, x, y, size, track) {
  // letterSpacing is missing on older Safari: set the letters one by one, centred on x
  c.textAlign = 'left';
  let w = -track * size;
  for (const ch of str) w += c.measureText(ch).width + track * size;
  let p = x - w / 2;
  for (const ch of str) { c.fillText(ch, p, y); p += c.measureText(ch).width + track * size; }
  return w;
}

const PRINT = ['KEEP PUCK ON TABLE   ·   DO NOT SIT ON PLAYFIELD', 'KEEP PUCK ON TABLE'];   // the longest that fits
/** How far from the middle of the table the score windows on the players' left rails begin. */
function scoreEdge(g) {
  const [a, b] = g.spots, own = a.y - 62 * g.u - g.cy;
  return g.solo ? Math.min(own, g.cy - b.y - 62 * g.u * b.k) : own;
}

/** The wordmark and its circle leave a clear band for the plate the view lays by the centre (drawModeLabel). */
function mark(g) {
  const u = g.solo ? g.u : Math.max(g.u, g.k), fs = 0.042 * g.w;
  const top = (g.solo ? 28 * u : g.gap / 2 + 34 * u) + Math.max(12, 15 * u) * 0.95 + 5 * g.k;
  const wy = Math.max(0.1 * g.w, top + fs * 0.72);
  return { fs, wy, cr: Math.max(0.19 * g.w, Math.hypot(0.112 * g.w, wy + fs * 0.7) + 16 * g.k) };
}

/** Where there is ink: it sits a hair proud of the laminate and shines a little less. */
export function paintInk(bump, mtl, g) {
  const m = mk(bump.canvas.width, bump.canvas.height), c = m.getContext('2d');
  paintArt(c, g, true);
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalCompositeOperation = 'source-in';
  c.fillStyle = '#fff'; c.fillRect(0, 0, m.width, m.height);
  bump.fillStyle = '#000'; bump.fillRect(0, 0, m.width, m.height);
  bump.drawImage(m, 0, 0);
  c.fillStyle = '#f00'; c.fillRect(0, 0, m.width, m.height);
  mtl.save();
  mtl.setTransform(1, 0, 0, 1, 0, 0);
  mtl.globalCompositeOperation = 'lighter'; mtl.globalAlpha = 0.07;
  mtl.drawImage(m, 0, 0);
  mtl.restore();
  free(m);
}

/** The playfield: colour only, no light. In table space, clipped to the rink. */
export function paintArt(c, g, inkOnly) {
  const { k, w, hw, hl } = g;
  c.save();
  toTable(g, c);
  c.beginPath();
  outline(c, g, 0.6);
  c.clip();
  if (!inkOnly) { c.fillStyle = '#d3d6d8'; c.fillRect(-hw - 2, -hl - 2, w + 4, 2 * hl + 4); }
  const line = (lw, col) => { c.lineWidth = lw * k; c.strokeStyle = col; };
  for (const q of [1, -1]) {
    const host = q === 1;
    c.save();
    c.scale(q, q);   // the guest's half is the host's turned round, print and all
    // speed stripes that sweep in from both sides toward the goal
    const y0 = g.gap / 2 + g.half * 0.5;
    c.save();
    for (const e of [-1, 1]) {
      const cols = host ? ['#e8431f', '#f58a2a', '#ffb62e'] : ['#1b45b0', '#2f7fe0', '#6cc0f5'];
      for (let i = 0; i < 3; i++) {
        const r0 = g.goalR + (62 + i * 15) * k;
        c.beginPath();
        c.lineWidth = 9 * k;
        c.strokeStyle = cols[i];
        c.arc(0, hl, r0, e > 0 ? -0.62 : Math.PI + 0.62, e > 0 ? 0.2 : Math.PI - 0.2, e < 0);
        c.stroke();
      }
    }
    c.restore();
    // goal crease
    c.beginPath();
    c.arc(0, hl, g.goalR, Math.PI, TAU);
    c.fillStyle = host ? '#ffc692' : '#a9ccfb';
    c.fill();
    line(7, RED);
    c.stroke();
    c.beginPath();
    c.arc(0, hl, g.goalR - 9 * k, Math.PI, TAU);
    line(1.6, RED);
    c.stroke();
    // face-off spots
    for (const e of [-1, 1]) {
      const x = e * 0.3 * w, R = 38 * k;
      c.beginPath(); c.arc(x, y0, R, 0, TAU); line(4.5, COBALT); c.stroke();
      c.beginPath(); c.arc(x, y0, 9 * k, 0, TAU); c.fillStyle = RED; c.fill();
      c.beginPath();
      for (const a of [-1, 1]) for (const b of [-1, 1]) {
        c.moveTo(x + a * 6 * k, y0 + b * (R + 3 * k)); c.lineTo(x + a * 6 * k, y0 + b * (R + 14 * k));
        c.moveTo(x + a * 15 * k, y0 + b * 7 * k); c.lineTo(x + a * 26 * k, y0 + b * 7 * k);
      }
      line(2.6, COBALT); c.stroke();
    }
    c.beginPath(); c.arc(0, y0, 7 * k, 0, TAU); c.fillStyle = COBALT; c.fill();
    c.beginPath(); c.arc(0, y0, 14 * k, 0, TAU); line(1.8, COBALT); c.stroke();
    // the blue line across
    const yb = g.gap / 2 + g.half * (g.solo ? 0.285 : 0.25);
    c.fillStyle = COBALT;
    c.fillRect(-hw - 2, yb - 4 * k, w + 4, 8 * k);
    c.fillRect(-hw - 2, yb + 7 * k, w + 4, 1.6 * k);
    c.fillRect(-hw - 2, yb - 8.6 * k, w + 4, 1.6 * k);
    // wordmark and its three stripes, inside this half of the centre circle
    const { wy, fs } = mark(g);
    c.textBaseline = 'alphabetic';
    c.font = `900 ${fs}px ${FONT}`;
    c.fillStyle = COBALT;
    const ww = spaced(c, 'REC ROOM', 0, wy + fs * 0.02, fs, 0.05);
    ['#e0472d', '#f58a2a', '#ffb62e'].forEach((col, i) => {
      c.fillStyle = col;
      const cut = i * 0.012 * w;
      c.fillRect(-ww / 2 + cut, wy + fs * 0.22 + i * fs * 0.17, ww - 2 * cut, fs * 0.115);
    });
    // small print up the left rail
    c.font = `600 ${Math.max(4.4, 6.6 * k)}px ${FONT}`;
    const from = yb + 18 * k, room = scoreEdge(g) - 12 * k - from;   // between the blue line and the score window
    const line2 = PRINT.find((t) => c.measureText(t).width + t.length * 0.09 * 6.6 * k <= room);
    if (line2) {
      c.save();
      c.translate(-hw + 25.5 * k, from + room / 2);
      c.rotate(-Math.PI / 2);
      c.fillStyle = 'rgba(24,40,92,0.8)';
      spaced(c, line2, 0, 0, 6.6 * k, 0.09);
      c.restore();
    }
    c.restore();
  }
  // centre line and circle
  const cr = mark(g).cr;
  c.save();
  c.beginPath(); c.rect(-hw - 2, -hl, w + 4, 2 * hl);
  c.arc(0, 0, cr, 0, TAU);
  c.clip('evenodd');
  c.fillStyle = RED;
  c.fillRect(-hw - 2, -4.5 * k, w + 4, 9 * k);
  c.fillStyle = COBALT;
  c.fillRect(-hw - 2, -10 * k, w + 4, 2 * k);
  c.fillRect(-hw - 2, 8 * k, w + 4, 2 * k);
  c.restore();
  c.beginPath(); c.arc(0, 0, cr, 0, TAU); line(8, COBALT); c.stroke();
  c.beginPath(); c.arc(0, 0, cr - 9 * k, 0, TAU); line(1.8, COBALT); c.stroke();
  c.fillStyle = RED;
  for (const e of [-1, 1]) c.fillRect(e > 0 ? cr * 0.62 : -cr * 0.95, -1.4 * k, cr * 0.33, 2.8 * k);
  c.beginPath(); c.arc(0, 0, 8 * k, 0, TAU); c.fill();
  // keyline just inside the rails
  c.beginPath();
  roundRect(c, -hw + 8 * k, -hl + 8 * k, w - 16 * k, 2 * hl - 16 * k, 10 * k);
  line(1.8, COBALT);
  c.stroke();
  c.restore();
  if (!inkOnly) windows(c, g);
}

/** The dark display windows under the laminate, with their unlit LEDs. Sizes match arcade-led.js. */
function windows(c, g) {
  c.save();
  toScreen(g, c);
  const u = g.u;
  for (const s of g.spots) {
    c.save();
    c.translate(s.x, s.y);
    if (s.rot) c.rotate(Math.PI);
    c.scale(s.k, s.k);
    c.beginPath(); roundRect(c, -55 * u, -62 * u, 110 * u, 119 * u, 9 * u);
    c.fillStyle = '#c3c8cc'; c.fill();
    c.beginPath(); roundRect(c, -53.6 * u, -60.6 * u, 107.2 * u, 116.2 * u, 7.8 * u);
    c.fillStyle = '#0d0f13'; c.fill();
    c.fillStyle = '#22262d';
    const p = 8.2 * u;
    c.beginPath();
    for (let y = 0; y < 7; y++) for (let x = 0; x < 11; x++) {
      const px = (x - 5) * p, py = (y - 3) * p - 1 * u;
      c.moveTo(px + 2.9 * u, py);
      c.arc(px, py, 2.9 * u, 0, TAU);
    }
    c.fill();
    c.restore();
  }
  c.restore();
}

/** Years of nightly play, in colour: puck scuffs before the goals and along the rails, dust. */
export function paintWear(c, g, noise) {
  const { k, w, hw, hl } = g;
  c.save();
  toTable(g, c);
  c.beginPath();
  outline(c, g, 0);
  c.clip();
  // the laminate is not one even white
  c.globalCompositeOperation = 'multiply';
  c.globalAlpha = 0.055;
  c.drawImage(noise, -hw, -hl, w, 2 * hl);
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  const r = rng(61);
  for (const q of [1, -1]) {
    c.save();
    c.scale(q, q);
    c.lineCap = 'round';
    // where mallets sweep in front of the goal: grey rub arcs, thick enough to read as grime
    for (let i = 0; i < 150; i++) {
      const R = g.goalR * (0.35 + r() * 1.25), a = -Math.PI / 2 + (r() - 0.5) * 2.2, da = 0.05 + r() * 0.3;
      c.strokeStyle = r() < 0.25 ? 'rgba(110,22,24,1)' : 'rgba(46,48,56,1)';
      c.globalAlpha = 0.03 + 0.1 * r() * r();
      c.lineWidth = (0.5 + 1.6 * r()) * k;
      c.beginPath();
      c.arc((r() - 0.5) * 60 * k, hl + (r() - 0.5) * 20 * k, R, a, a + da);
      c.stroke();
    }
    // red plastic left by pucks on the bank along the side rails
    for (let i = 0; i < 90; i++) {
      const e = r() < 0.5 ? -1 : 1, y = g.gap / 2 + r() * g.half, len = (6 + 30 * r() * r()) * k, x = hw - (2 + 26 * r() * r()) * k;
      c.strokeStyle = r() < 0.6 ? 'rgba(150,26,30,1)' : 'rgba(40,42,50,1)';
      c.globalAlpha = 0.05 + 0.16 * r() * r();
      c.lineWidth = (0.5 + 1.2 * r()) * k;
      c.beginPath();
      c.moveTo(e * x, y);
      c.lineTo(e * (x - len * (0.15 + 0.5 * r())), y + (r() < 0.5 ? -1 : 1) * len);
      c.stroke();
    }
    // dust and lint
    for (let i = 0; i < 260; i++) {
      const x = (r() - 0.5) * w, y = r() * hl;
      c.globalAlpha = 0.12 + 0.3 * r();
      c.fillStyle = r() < 0.6 ? '#5b5f68' : '#ffffff';
      const s = (0.35 + 0.5 * r());
      c.fillRect(x, y, s, s);
    }
    c.restore();
  }
  c.restore();
}

// ---------------------------------------------------------------------------------------------
// Rails

// Bands across the frame, as fractions of its width: lit wall, gap, aluminium, gap, gloss cap.
const T = { wall: 0.29, trim0: 0.32, trim1: 0.43, cap: 0.46 };
const CAP = '#0f1013';

function blocks(g) {
  const { hw, hl, fw } = g, a = fw * 1.55, list = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) {
    list.push([x > 0 ? hw - a : -hw - fw - 2, y > 0 ? hl - a : -hl - fw - 2, a + fw + 2, a + fw + 2]);
  }
  if (g.solo) for (const x of [-1, 1]) list.push([x > 0 ? hw : -hw - fw, -fw * 0.55, fw, fw * 1.1]);
  return list;
}
function bolts(g) {
  const { hw, hl, fw } = g, list = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) {
    list.push([x * (hw + 0.17 * fw), y * (hl + 0.17 * fw), fw * 0.29, 0.3 + x + y * 0.4]);
    list.push([x * (hw + 0.5 * fw), y * (hl - 1.02 * fw), fw * 0.17, 0.8 * y + x]);
    list.push([x * (hw - 1.02 * fw), y * (hl + 0.5 * fw), fw * 0.17, 0.2 * y - x]);
  }
  if (g.solo) for (const x of [-1, 1]) list.push([x * (hw + 0.52 * fw), 0, fw * 0.2, x * 0.7]);
  // cap screws, evenly along the sides
  const n = Math.max(2, Math.round(g.half / (g.w * 0.3)));
  for (const x of [-1, 1]) for (const q of [-1, 1]) for (let i = 1; i <= n; i++) {
    const y = g.gap / 2 + (g.half * i) / (n + 1) + (g.solo ? 0 : 0);
    list.push([x * (hw + 0.72 * fw), q * y, fw * 0.105, i + x, true]);
  }
  return list;
}

/** The frame's colours. With `lit` the light is painted in too, for the stand-in. */
export function paintFrame(c, g, lit) {
  const { fw, hw, hl } = g;
  c.save();
  toTable(g, c);
  c.fillStyle = lit ? '#15171c' : '#1b1c21';
  ring(c, g, fw, fw + g.ap);
  c.fillStyle = lit ? '#1a1c21' : CAP;
  ring(c, g, 0, fw);
  for (const side of ['host', 'guest']) {
    const L = LED[side];
    c.save();
    halfRect(c, g, side);
    c.clip();
    const n = 10;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, hot = Math.exp(-Math.pow((t - 0.5) / 0.26, 2));
      c.fillStyle = mix(L.deep, mix(L.mid, L.core, clamp(hot * 1.35 - 0.35, 0, 1)), clamp(0.3 + hot, 0, 1));
      ring(c, g, (fw * T.wall * i) / n, (fw * T.wall * (i + 1)) / n + 0.3);
    }
    c.restore();
  }
  // the diodes, just told apart through the milky wall
  c.fillStyle = '#ffffff';
  const p = 0.0215 * g.w, m = fw * T.wall * 0.5;
  c.globalAlpha = 0.2;
  c.beginPath();
  const dot = (x, y, v) => { c.moveTo(x + (v ? m * 0.42 : p * 0.24), y); c.ellipse(x, y, v ? m * 0.42 : p * 0.24, v ? p * 0.24 : m * 0.42, 0, 0, TAU); };
  for (let y = p * 0.5 + g.gap / 2; y < hl - fw; y += p) for (const e of [-1, 1]) for (const q of [-1, 1]) dot(e * (hw + m), q * y, true);
  for (let x = p * 0.5; x < hw - fw; x += p) for (const e of [-1, 1]) for (const q of [-1, 1]) dot(e * x, q * (hl + m), false);
  c.fill();
  c.globalAlpha = 1;
  c.fillStyle = '#060607';
  ring(c, g, fw * T.wall, fw * T.cap);
  c.fillStyle = lit ? '#8d939c' : '#d4d6da';
  ring(c, g, fw * T.trim0, fw * T.trim1);
  if (lit) {
    c.lineWidth = Math.max(0.8, fw * 0.05);
    c.strokeStyle = 'rgba(210,226,255,0.35)';
    c.beginPath(); outline(c, g, fw * 0.6); c.stroke();
    c.strokeStyle = 'rgba(210,226,255,0.14)';
    c.beginPath(); outline(c, g, fw * 0.92); c.stroke();
  }
  c.save();
  c.beginPath(); outline(c, g, fw); outline(c, g, 0); c.clip('evenodd');
  c.fillStyle = lit ? '#24262b' : '#1d1e22';
  for (const b of blocks(g)) c.fillRect(...b);
  c.restore();
  for (const [x, y, r, a, small] of bolts(g)) {
    c.fillStyle = lit ? '#0a0a0c' : '#111114';
    c.beginPath(); c.arc(x, y, r * 1.16, 0, TAU); c.fill();
    c.fillStyle = lit ? '#7d828b' : '#c9ccd1';
    c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
    c.fillStyle = '#17181b';
    c.beginPath(); hex(c, x, y, r * (small ? 0.42 : 0.5), a); c.fill();
  }
  c.restore();
}
function hex(c, x, y, r, a) {
  for (let i = 0; i < 6; i++) c[i ? 'lineTo' : 'moveTo'](x + Math.cos(a + (i * TAU) / 6) * r, y + Math.sin(a + (i * TAU) / 6) * r);
  c.closePath();
}
function mix(a, b, t) {
  const A = rgbOf(a), B = rgbOf(b);
  return `rgb(${A.map((v, i) => Math.round(lerp(v, B[i], t))).join(',')})`;
}
function rgbOf(s) {
  if (s[0] !== '#') return s.match(/\d+/g).map(Number);
  const n = parseInt(s.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

/** Height across the frame, d px outside the rink. */
function railHeight(g, d) {
  const t = d / g.fw;
  if (d <= 0) return BED;
  if (t < T.wall) return BED + 0.6 * Math.pow(t / T.wall, 0.75);
  if (t < T.trim0) return 0.66;
  if (t < T.trim1) return 0.8 + 0.06 * Math.sin((Math.PI * (t - T.trim0)) / (T.trim1 - T.trim0));
  if (t < T.cap) return 0.68;
  if (t <= 1) {
    const x = Math.abs((2 * (t - T.cap)) / (1 - T.cap) - 1);
    return 0.72 + 0.28 * Math.sqrt(Math.max(0, 1 - Math.pow(x, 3)));
  }
  const x = (d - g.fw) / g.ap;
  return x < 0.82 ? 0.4 : x < 1 ? 0.4 * Math.sqrt(Math.max(0, 1 - ((x - 0.82) / 0.18) ** 2)) : 0;
}

export function paintHeight(c, g) {
  const { fw, dpr } = g;
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = '#000';
  c.fillRect(0, 0, c.canvas.width, c.canvas.height);
  toTable(g, c);
  c.fillStyle = grey(0.4);
  c.beginPath(); outline(c, g, fw + g.ap * 0.8); c.fill();
  c.fillStyle = grey(BED);
  c.beginPath(); outline(c, g, 0.5); c.fill();
  const st = 0.5 / dpr;
  c.lineWidth = st * 2.4;
  let last = '', open = false;
  for (let d = 0.2; d < fw + g.ap; d += st) {
    const v = grey(railHeight(g, d));
    if (v !== last) {
      if (open) c.stroke();
      c.strokeStyle = v; c.beginPath(); last = v; open = true;
    }
    outline(c, g, d);
  }
  c.stroke();
  // corner blocks and the joint where the two colours meet: a moulding over the rails
  for (let i = 0; i <= 7; i++) {
    const t = i / 7, e = t * 1.9;
    c.save();
    c.beginPath(); outline(c, g, fw - e); outline(c, g, e * 0.8); c.clip('evenodd');
    c.fillStyle = grey(0.66 + 0.18 * Math.sqrt(1 - (1 - t) * (1 - t)));
    for (const [x, y, w, h] of blocks(g)) c.fillRect(x + e, y + e, w - 2 * e, h - 2 * e);
    c.restore();
  }
  for (const [x, y, r, a, small] of bolts(g)) {
    c.fillStyle = grey(0.82);
    c.beginPath(); c.arc(x, y, r * 1.18, 0, TAU); c.fill();
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      c.fillStyle = grey(0.86 + 0.14 * Math.sqrt(1 - (1 - t) * (1 - t)));
      c.beginPath(); c.arc(x, y, r * (1 - 0.42 * t), 0, TAU); c.fill();
    }
    c.fillStyle = grey(0.62);
    c.beginPath(); hex(c, x, y, r * (small ? 0.42 : 0.5), a); c.fill();
  }
  c.restore();
}

export function paintMaterial(c, g, noise) {
  const { fw, hw, hl, w, k } = g;
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = mat(0.42);
  c.fillRect(0, 0, c.canvas.width, c.canvas.height);
  toTable(g, c);
  c.fillStyle = mat(0.19); ring(c, g, fw * T.cap, fw + 0.5);
  c.fillStyle = mat(0.6); ring(c, g, fw * T.wall, fw * T.cap);
  c.fillStyle = mat(0.32, 1); ring(c, g, fw * T.trim0, fw * T.trim1);
  c.fillStyle = mat(0.35, 0, 1); ring(c, g, 0, fw * T.wall);
  // gloss caps are wiped, too: hairlines along them
  c.save();
  c.beginPath(); outline(c, g, fw); outline(c, g, fw * T.cap); c.clip('evenodd');
  c.globalCompositeOperation = 'lighter';
  scratches(c, [-hw - fw, -hl - fw, w + 2 * fw, 2 * (hl + fw)], { seed: 71, count: 2600, length: 46 * k, width: 0.6, color: '#f00', alpha: 0.22, arcs: 0.4, angle: Math.PI / 2, spread: 0.5 });
  c.restore();
  c.save();
  c.beginPath(); outline(c, g, fw); outline(c, g, 0); c.clip('evenodd');
  c.fillStyle = mat(0.46);
  for (const b of blocks(g)) c.fillRect(...b);
  c.restore();
  for (const [x, y, r, a, small] of bolts(g)) {
    c.fillStyle = mat(0.6); c.beginPath(); c.arc(x, y, r * 1.16, 0, TAU); c.fill();
    c.fillStyle = mat(0.27, 1); c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
    c.fillStyle = mat(0.5); c.beginPath(); hex(c, x, y, r * (small ? 0.42 : 0.5), a); c.fill();
  }
  // the bed: gloss, clouded by the nightly wipe, swirled by the polisher, scratched by play
  c.beginPath(); outline(c, g, 0); c.clip();
  c.fillStyle = mat(0.1); c.fillRect(-hw, -hl, w, 2 * hl);
  c.globalCompositeOperation = 'lighter';
  c.globalAlpha = 0.12;
  const red = mk(noise.width, noise.height), rc = red.getContext('2d');
  rc.drawImage(noise, 0, 0); rc.globalCompositeOperation = 'multiply'; rc.fillStyle = '#f00'; rc.fillRect(0, 0, red.width, red.height);
  c.drawImage(red, -hw, -hl, w, 2 * hl);
  free(red);
  c.globalAlpha = 1;
  c.restore();
}
/** Fine hairline scratches all over the bed. */
export function paintHairlines(c, g) {
  const { hw, hl, w, k } = g, box = [-hw, -hl, w, 2 * hl], area = hl / w;
  c.save();
  toTable(g, c);
  c.beginPath(); outline(c, g, 0); c.clip();
  c.globalCompositeOperation = 'lighter';
  scratches(c, box, { seed: 12, count: Math.round(900 * area), length: 190 * k, width: 0.55, color: '#f00', alpha: 0.2, arcs: 0.8 });
  scratches(c, box, { seed: 13, count: Math.round(1500 * area), length: 60 * k, width: 0.4, color: '#f00', alpha: 0.16, arcs: 0.3 });
  c.restore();
}
/** The rest of the bed's gloss: polishing swirls, and the patch play has dulled before each goal. */
export function paintPlayWear(c, g) {
  const { hw, hl, w, k } = g, area = hl / w;
  c.save();
  toTable(g, c);
  c.beginPath(); outline(c, g, 0); c.clip();
  c.globalCompositeOperation = 'lighter';
  c.lineCap = 'round';
  const r = rng(29);
  c.strokeStyle = '#f00';
  for (let i = 0; i < 26 * area; i++) {   // polishing swirls: loose stacks of rings
    const x = (r() - 0.5) * w, y = (r() - 0.5) * 2 * hl, R = (40 + 50 * r()) * k;
    for (let j = 0; j < 16; j++) {
      c.globalAlpha = 0.02 + 0.055 * r();
      c.lineWidth = 0.4 + 0.7 * r();
      const a = r() * TAU;
      c.beginPath(); c.arc(x + (r() - 0.5) * 16 * k, y + (r() - 0.5) * 16 * k, R * (0.55 + 0.45 * r()), a, a + 1 + 3 * r()); c.stroke();
    }
  }
  for (const q of [1, -1]) for (let i = 0; i < 170; i++) {   // the dulled patch before each goal
    const R = g.goalR * (0.3 + r() * 1.2), a = q * (Math.PI / 2) + Math.PI + (r() - 0.5) * 2.4;
    c.globalAlpha = 0.03 + 0.09 * r();
    c.lineWidth = (0.5 + 2.4 * r()) * k;
    c.beginPath(); c.arc((r() - 0.5) * 80 * k, q * hl, R, a, a + 0.1 + 0.4 * r()); c.stroke();
  }
  for (let i = 0; i < 420 * area; i++) {   // banks: short scuffs that thin out away from the side rails
    const e = r() < 0.5 ? -1 : 1, x = e * (hw - (3 + 90 * r() * r()) * k), y = (r() - 0.5) * 2 * hl, l = (8 + 34 * r()) * k;
    c.globalAlpha = 0.05 + 0.16 * r() * r();
    c.lineWidth = (0.4 + 1.1 * r()) * k;
    c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x - e * l * 0.2, y + l * 0.5, x - e * l * 0.55, y + l * (r() < 0.5 ? 1 : 0.8)); c.stroke();
  }
  for (let i = 0; i < 9 * area; i++) {   // the cloth's last pass: wide faint sweeps, seen only in the shine
    const x = (r() - 0.5) * w * 0.8, y = (r() - 0.5) * 2 * hl, R = (150 + 160 * r()) * k, a = r() * TAU;
    for (let j = 0; j < 9; j++) {
      c.globalAlpha = 0.012 + 0.022 * r();
      c.lineWidth = (4 + 9 * r()) * k;
      c.beginPath(); c.arc(x, y, R + j * 7 * k, a, a + 0.7 + 0.5 * r()); c.stroke();
    }
  }
  c.restore();
}

/**
 * Air holes on one map. kind: 'alb', 'lip' and 'bore' (heights), 'mat'. Whole-pixel pitch and one tile for every hole, so they are all alike and line up on every map.
 */
export function holes(g, c, kind) {
  const d = g.dpr, inset = 0.046 * g.w, top = g.solo ? g.ry + inset : 0;
  const w = d * (g.w - 2 * inset), h = d * (g.ry + g.rh - inset - top);
  let p = Math.round(Math.max(16, 24 * g.k) * d);
  p += p & 1;
  const r = Math.max(0.75, 1.02 * g.k), [R, col] = kind === 'lip' ? [r + 0.6, '#212121'] : kind === 'bore' ? [r, '#000'] : kind === 'mat' ? [r + 0.3, '#f00'] : [r, '#1c1f24'];
  const nx = Math.floor(w / p), ny = Math.floor(h / p);
  const ox = Math.round(d * (g.rx + inset) + (w - nx * p) / 2), oy = Math.round(d * (top + g.M) + (h - ny * p) / 2);
  const tile = mk(p, p), t = tile.getContext('2d'), q = Math.floor(p / 4) + 0.5;
  t.fillStyle = col;
  for (const o of [q, q + p / 2]) { t.beginPath(); t.arc(o, o, R * d, 0, TAU); t.fill(); }
  c.save();
  c.setTransform(1, 0, 0, 1, ox, oy);
  c.fillStyle = c.createPattern(tile, 'repeat');
  c.fillRect(0, 0, nx * p, ny * p);
  free(tile);
  c.restore();
}

export const noiseFor = (g, seed, scale) => fbmCanvas(Math.min(170, g.w * 0.22), Math.min(170, g.w * 0.22) * ((2 * g.hl) / g.w), { seed, scale, contrast: 2 });

export function bakeTable(g, maps) {
  return bakeLit({ ...room(g), ...maps, heightPx: g.hpx * g.dpr, emissiveGain: 1.05, shadow: { steps: 28, softness: 1.7 }, bumpPx: 0.22 * g.dpr });
}

export function ringPath(c, g) {   // the lit wall alone, broken where the corner blocks cover it
  c.beginPath();
  c.rect(-g.w, -2 * g.hl, 2 * g.w, 4 * g.hl);
  for (const b of blocks(g)) c.rect(...b);
  c.clip('evenodd');
  c.beginPath();
  outline(c, g, g.fw * T.wall);
  outline(c, g, 0);
}

// ---------------------------------------------------------------------------------------------
// The room round the table

let rug = null, rugKey = '';
function carpet(SW, SH) {
  const key = SW + 'x' + SH, f = 1 / 5;
  if (rugKey === key) return rug;
  free(rug);
  rugKey = key;
  const s = mk((SW + 80) * f, (SH + 80) * f), k = s.getContext('2d', { willReadFrequently: true });
  k.fillStyle = '#0b0a1c';
  k.fillRect(0, 0, s.width, s.height);
  k.scale(f, f);
  const r = rng(303), cols = ['#e23a9a', '#22b9d8', '#f0a12a', '#7a48e0', '#38c07a', '#e2502c'];
  const n = Math.round(((SW + 80) * (SH + 80)) / 2400);
  k.lineCap = 'round'; k.lineJoin = 'round';
  for (let i = 0; i < n; i++) {
    k.save();
    k.translate(r() * (SW + 80), r() * (SH + 80));
    k.rotate(r() * TAU);
    k.strokeStyle = k.fillStyle = cols[Math.floor(r() * cols.length)];
    k.globalAlpha = 0.3 + 0.4 * r();
    k.lineWidth = 3 + 3 * r();
    const t = r(), z = 12 + 16 * r();
    k.beginPath();
    if (t < 0.3) { k.moveTo(-z, 0); k.bezierCurveTo(-z * 0.4, -z, z * 0.3, z, z, -z * 0.2); k.stroke(); }
    else if (t < 0.5) { k.arc(0, 0, z * 0.45, 0, TAU); k.stroke(); }
    else if (t < 0.7) { k.moveTo(-z * 0.6, z * 0.4); k.lineTo(0, -z * 0.6); k.lineTo(z * 0.6, z * 0.4); k.closePath(); k.stroke(); }
    else if (t < 0.85) { k.moveTo(-z, 0); k.lineTo(-z * 0.4, -z * 0.5); k.lineTo(z * 0.1, z * 0.3); k.lineTo(z, -z * 0.3); k.stroke(); }
    else { k.arc(0, 0, 3 + 4 * r(), 0, TAU); k.fill(); }
    k.restore();
  }
  rug = blurCanvas(s, 2.6);
  free(s);
  return rug;
}

/** Arcade carpet, far below and out of focus, over everything outside the cabinet (screen space). */
export function paintCarpet(c, g) {
  const { SW, SH, fw } = g, soft = carpet(SW, SH);
  c.save();
  toScreen(g, c);
  c.beginPath();
  c.rect(-40, -g.M - 40, SW + 80, SH + g.M + 80);
  c.save(); toTable(g, c); outline(c, g, fw + g.ap - 0.5); c.restore();
  c.clip('evenodd');
  c.imageSmoothingQuality = 'high';
  c.drawImage(soft, -40, -40, SW + 80, SH + 80);
  // dim, with the strips' colours reaching the floor
  c.fillStyle = 'rgba(3,4,12,0.2)';
  c.fillRect(-40, -g.M - 40, SW + 80, SH + g.M + 80);
  toTable(g, c);
  c.lineJoin = 'round';
  for (let i = 0; i < 16; i++) {   // the cabinet's shade on the floor, soft and wide
    c.save();
    c.translate(5 * g.k * (i / 16), 9 * g.k * (i / 16));
    c.strokeStyle = 'rgba(0,0,4,0.13)';
    c.lineWidth = (4 + i * 6.5) * Math.max(0.5, g.k);
    c.beginPath(); outline(c, g, fw + g.ap); c.stroke();
    c.restore();
  }
  c.restore();
}

/** Film grain and a vignette over the finished picture: nothing in a photo is perfectly smooth. */
export function finish(c, g, api) {
  const n = api.noiseCanvas(192, 192, api.rng(5), 92, 164);
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalCompositeOperation = 'overlay';
  c.globalAlpha = 0.085;
  c.fillStyle = c.createPattern(n, 'repeat');
  c.fillRect(0, 0, c.canvas.width, c.canvas.height);
  c.restore();
  free(n);
}

/** The table at once and without the bake: the same print and layout, its light done with gradients. */
export function paintStandIn(g) {
  const cv = mk(g.SW * g.dpr, g.SH * g.dpr), c = cv.getContext('2d'), M = g.M;
  g = { ...g, M: 0 };
  paintArt(c, g);
  holes(g, c, 'alb');
  c.save();
  toTable(g, c);
  c.beginPath(); outline(c, g, 0); c.clip();
  const { hw, hl, w, fw } = g;
  c.globalCompositeOperation = 'multiply';
  let q = c.createRadialGradient(0, 0, 0, 0, 0, Math.hypot(hw, hl));
  q.addColorStop(0, '#f6f8fb'); q.addColorStop(0.6, '#e6eaf0'); q.addColorStop(1, '#ccd3de');
  c.fillStyle = q; c.fillRect(-hw, -hl, w, 2 * hl);
  c.globalCompositeOperation = 'source-over';
  for (const [x, y, dx, dy] of [[-hw, 0, 1, 0], [hw, 0, -1, 0], [0, hl, 0, -1], [0, -hl, 0, 1]]) {
    for (const side of dy ? [y > 0 ? 'host' : 'guest'] : ['host', 'guest']) {
      const D = 0.12 * w, L = c.createLinearGradient(x, y, x + dx * D, y + dy * D);
      for (let i = 0; i <= 8; i++) L.addColorStop(i / 8, `rgba(${LED[side].rgb},${(0.5 * Math.pow(1 - i / 8, 2.6)).toFixed(3)})`);
      c.save(); halfRect(c, g, side); c.clip();
      c.fillStyle = L; c.fillRect(-hw, -hl, w, 2 * hl);
      c.restore();
    }
  }
  c.restore();
  paintFrame(c, g, true);
  paintCarpet(c, g);
  g.M = M;
  return cv;
}
