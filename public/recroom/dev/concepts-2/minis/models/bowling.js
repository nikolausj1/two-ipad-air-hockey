// A miniature of the bowling game for the "choose a game" page: the last stretch of a Fifties lane
// (maple boards under lacquer, both gutters, cream kickbacks with the turquoise stripe, the pit and a
// slice of the masking unit), ten glossy pins and a marbled ball. See docs/rec-room/CONTRACT-minis.md.
//
// The loop is a canned strike that is really simulated: once, in build(), ten pins and a ball are
// run as small rigid bodies (gravity, floor, gutters, kickbacks, the pit cushion, pin on pin) and the
// result is kept as a table of keyframes. pose() only reads that table. Played in slow motion.
//
// Model space: Y up, metres, +Z toward the bowler. Lane surface at y = DECK.

import {
  latheGeometry, boxGeometry, planeGeometry, transformGeometry, mergeGeometry, mat4,
  canvas2d, rng, noise2, fbm2,
} from '../../../../gl/kit.js';
import { LOOK, BALLS } from '../../../../games/bowling/theme.js';
import { PIN_PROFILE } from '../../../../games/bowling/pin3d.js';

const TAU = Math.PI * 2;
const IN = 0.0254;
const LOOK0 = LOOK[0];

// ------------------------------------------------------------------ the lane's dimensions (m)
const LW = 1.05; // lane width (39 boards)
const GW = 0.235; // gutter width
const XG = LW / 2 + GW; // outer edge of the gutters: the kickbacks' inner face
const XO = XG + 0.12; // outer edge of the capping
const DECK = 0.14; // lane surface height (the slab under it)
const GUT_D = 0.045; // gutter depth
const PIT_D = 0.10; // pit floor below the deck
const SP = 0.305; // pin spacing
const ROW = SP * 0.8660254;
const Z_HEAD = -0.40; // head pin
const Z_EDGE = Z_HEAD - 3 * ROW - 0.08; // back edge of the deck
const Z_CUSH = -1.52; // front face of the pit cushion
const Z_NEAR = 0.72; // the lane is cut here
const Z_KICK = 0.30; // kickbacks start
const KICK_H = 0.30;
const Z_MASK = -1.70; // the masking unit's face
const MASK_Y0 = DECK + 0.62;
const MASK_H = 0.60;
const MASK_W = 1.92;
const PS = 1.4; // pins drawn this much larger than real (the game does the same, 1.1)
const BALL_R = 0.108 * 1.25;
const BALL_M = 6.8;

// ------------------------------------------------------------------ small geometry helpers
const hasDoc = typeof document !== 'undefined';

function shift(g, x, y, z) { return transformGeometry(g, mat4.translate(x, y, z)); }
function box(sx, sy, sz, cx, cy, cz) { return shift(boxGeometry(sx, sy, sz), cx, cy, cz); }

function remapUV(g, fn) {
  const n = g.position.length / 3;
  for (let i = 0; i < n; i++) {
    const uv = fn(g.position[i * 3], g.position[i * 3 + 1], g.position[i * 3 + 2], g.normal[i * 3], g.normal[i * 3 + 1], g.normal[i * 3 + 2]);
    g.uv[i * 2] = uv[0];
    g.uv[i * 2 + 1] = uv[1];
  }
  return g;
}

/**
 * A profile [[x, y], ...] (x rising) swept along z from zA (far) to zB (near, zB > zA). The surface
 * faces up. `uvf(x, y, z)` gives the uv.
 */
function sweep(prof, zA, zB, uvf) {
  const n = prof.length;
  const pos = new Float32Array(n * 2 * 3), nor = new Float32Array(n * 2 * 3), uv = new Float32Array(n * 2 * 2);
  const idx = new Uint32Array((n - 1) * 6);
  for (let k = 0; k < n; k++) {
    const a = prof[Math.max(0, k - 1)], b = prof[Math.min(n - 1, k + 1)];
    let nx = -(b[1] - a[1]), ny = b[0] - a[0];
    const l = hyp(nx, ny) || 1;
    nx /= l; ny /= l;
    for (let s = 0; s < 2; s++) {
      const z = s ? zB : zA;
      const v = k * 2 + s;
      pos[v * 3] = prof[k][0]; pos[v * 3 + 1] = prof[k][1]; pos[v * 3 + 2] = z;
      nor[v * 3] = nx; nor[v * 3 + 1] = ny;
      const t = uvf(prof[k][0], prof[k][1], z);
      uv[v * 2] = t[0]; uv[v * 2 + 1] = t[1];
    }
  }
  let i = 0;
  for (let k = 0; k < n - 1; k++) {
    const a0 = k * 2, a1 = k * 2 + 1, b0 = (k + 1) * 2, b1 = (k + 1) * 2 + 1; // 0 = far, 1 = near
    idx[i++] = a1; idx[i++] = b1; idx[i++] = a0;
    idx[i++] = b1; idx[i++] = b0; idx[i++] = a0;
  }
  return { position: pos, normal: nor, uv, index: idx };
}

function boundsOf(geoms, b) {
  for (const g of geoms) {
    const p = g.position;
    for (let i = 0; i < p.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        if (p[i + k] < b.min[k]) b.min[k] = p[i + k];
        if (p[i + k] > b.max[k]) b.max[k] = p[i + k];
      }
    }
  }
  return b;
}

// ------------------------------------------------------------------ painting
function paint(w, h, fn) {
  const c = canvas2d(w, h);
  fn(c.getContext('2d'), w, h);
  return c;
}
function hyp() { let s = 0; for (let i = 0; i < arguments.length; i++) s += arguments[i] * arguments[i]; return Math.sqrt(s); }
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function hexRgb(h) {
  const s = h.replace('#', '');
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}
function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

/** Boards of maple: n boards across [x, x+w) from y0 to y1. */
function boards(c, x, w, n, y0, y1, pal, seed, tintAmp, joints) {
  const r = rng(seed);
  const bw = w / n;
  const cb = hexRgb(pal.base), cd = hexRgb(pal.dark), cl = hexRgb(pal.light);
  for (let i = 0; i < n; i++) {
    const bx = x + i * bw;
    const tint = r() - 0.5;
    const g = c.createLinearGradient(bx, 0, bx + bw, 0);
    const base = mix(cb, tint > 0 ? cl : cd, Math.abs(tint) * tintAmp);
    g.addColorStop(0, css(mix(base, cd, 0.18)));
    g.addColorStop(0.5, css(base));
    g.addColorStop(1, css(mix(base, cd, 0.12)));
    c.fillStyle = g;
    c.fillRect(bx, y0, bw + 0.6, y1 - y0);
    // grain: long thin streaks, a few darker, a few lighter, wandering a little
    const nl = 16;
    for (let k = 0; k < nl; k++) {
      const gx = bx + 1 + r() * (bw - 2);
      const dark = r() > 0.45;
      c.strokeStyle = dark ? css(cd, 0.10 + r() * 0.18) : css(cl, 0.10 + r() * 0.14);
      c.lineWidth = 0.5 + r() * 0.9;
      c.beginPath();
      let yy = y0 + r() * 40;
      let xx = gx;
      c.moveTo(xx, yy);
      while (yy < y1) {
        const len = 40 + r() * 140;
        yy += len;
        xx = clamp(xx + (r() - 0.5) * 1.6, bx + 0.5, bx + bw - 0.5);
        c.lineTo(xx, Math.min(yy, y1));
      }
      c.stroke();
    }
    // cathedral figure: a few long ovals of a different tone
    for (let k = 0; k < 3; k++) {
      const gy = y0 + r() * (y1 - y0);
      c.fillStyle = css(r() > 0.5 ? cd : cl, 0.05 + r() * 0.05);
      c.beginPath();
      c.ellipse(bx + bw * (0.25 + r() * 0.5), gy, bw * (0.12 + r() * 0.2), 30 + r() * 80, 0, 0, TAU);
      c.fill();
    }
    // seam
    c.fillStyle = 'rgba(74,40,10,0.34)';
    c.fillRect(bx, y0, Math.max(0.8, bw * 0.09), y1 - y0);
    c.fillStyle = 'rgba(255,244,220,0.12)';
    c.fillRect(bx + bw * 0.09, y0, Math.max(0.6, bw * 0.07), y1 - y0);
    // butt joints
    if (joints) {
      let jy = y0 + r() * 200;
      while (jy < y1) {
        c.fillStyle = 'rgba(74,40,10,0.34)';
        c.fillRect(bx, jy, bw, 1);
        jy += 260 + r() * 360;
      }
    }
  }
}

function paintLane(w, h) {
  const th = LOOK0;
  return paint(w, h, (c) => {
    const L = Z_NEAR - Z_EDGE;
    const zy = (z) => ((Z_NEAR - z) / L) * h;
    const mx = (x) => ((x + LW / 2) / LW) * w;
    const deckY = zy(Z_HEAD + 0.70);
    boards(c, 0, w, 39, 0, deckY + 4, th.lane, 11, 0.9, true);
    boards(c, 0, w, 39, deckY, h, th.deck, 23, 0.9, true);
    // the oil: a sheen that fades toward the back (the pins end is dry)
    const og = c.createLinearGradient(0, 0, 0, deckY);
    og.addColorStop(0, 'rgba(255,240,200,0.0)');
    og.addColorStop(0.7, 'rgba(255,240,200,0.07)');
    og.addColorStop(1, 'rgba(255,240,200,0.0)');
    c.fillStyle = og;
    c.fillRect(0, 0, w, deckY);
    // a seam where the pin deck starts
    c.fillStyle = 'rgba(60,30,8,0.5)';
    c.fillRect(0, deckY, w, 1.5);
    // arrows: a V pointing at the pins, the middle one furthest
    const bw = w / 39;
    const az = Z_HEAD + 1.15;
    for (const idx of [5, 10, 15, 20, 25, 30, 35]) {
      const ay = zy(az + 0.18 * (1 - Math.abs(idx - 20) / 15));
      const ax = (idx - 0.5) * bw;
      const alen = bw * 5.2, aw = bw * 2.2;
      c.fillStyle = th.inlay;
      c.globalAlpha = 0.9;
      c.beginPath();
      c.moveTo(ax, ay - alen / 2);
      c.lineTo(ax + aw / 2, ay + alen / 2);
      c.lineTo(ax, ay + alen * 0.22);
      c.lineTo(ax - aw / 2, ay + alen / 2);
      c.closePath();
      c.fill();
      c.globalAlpha = 1;
    }
    // the ten spots
    for (let row = 0; row < 4; row++) {
      for (let k = 0; k <= row; k++) {
        const x = (k - row / 2) * SP, z = Z_HEAD - row * ROW;
        c.fillStyle = 'rgba(40,20,8,0.75)';
        c.beginPath();
        c.arc(mx(x), zy(z), 0.017 * (w / LW), 0, TAU);
        c.fill();
        c.strokeStyle = 'rgba(40,20,8,0.35)';
        c.lineWidth = 1;
        c.beginPath();
        c.arc(mx(x), zy(z), 0.03 * (w / LW), 0, TAU);
        c.stroke();
      }
    }
  });
}

function paintKick(w, h) {
  const k = LOOK0.kick;
  return paint(w, h, (c) => {
    // the top (0..12%), then the face: cream, a turquoise stripe, a darker foot
    c.fillStyle = k.top;
    c.fillRect(0, 0, w, h * 0.12);
    const fg = c.createLinearGradient(0, h * 0.12, 0, h);
    fg.addColorStop(0, '#d9d0b6');
    fg.addColorStop(1, k.face);
    c.fillStyle = fg;
    c.fillRect(0, h * 0.12, w, h * 0.88);
    c.fillStyle = k.stripe;
    c.fillRect(0, h * 0.34, w, h * 0.17);
    c.fillStyle = '#13706f';
    c.fillRect(0, h * 0.34, w, h * 0.012);
    c.fillRect(0, h * 0.51 - h * 0.012, w, h * 0.012);
    c.fillStyle = 'rgba(255,255,255,0.25)';
    c.fillRect(0, h * 0.12, w, h * 0.012);
    c.fillStyle = k.edge;
    c.fillRect(0, h * 0.94, w, h * 0.06);
  });
}

function star(c, x, y, r, col, dot) {
  c.save();
  c.strokeStyle = col; c.fillStyle = col;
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
  c.beginPath(); c.arc(x, y, r * 0.15, 0, TAU); c.fill();
  c.fillStyle = dot;
  c.beginPath(); c.arc(x, y, r * 0.07, 0, TAU); c.fill();
  c.restore();
}

function paintMask(w, h) {
  const m = LOOK0.mask, wl = LOOK0.wall;
  return paint(w, h, (c) => {
    const bh = h;
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, m.body);
    g.addColorStop(1, '#d6cdb2');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    c.fillStyle = m.accent; c.fillRect(0, bh * 0.12, w, bh * 0.07);
    c.fillStyle = m.accentDark; c.fillRect(0, bh * 0.2, w, bh * 0.015);
    c.fillStyle = m.accent; c.fillRect(0, bh * 0.80, w, bh * 0.08);
    c.fillStyle = m.accentDark; c.fillRect(0, bh * 0.80, w, bh * 0.012);
    const sr = Math.min(w * 0.09, bh * 0.22);
    star(c, w * 0.2, bh * 0.5, sr * 0.9, wl.starTeal, wl.starDot);
    star(c, w * 0.5, bh * 0.5, sr * 1.25, wl.starRed, wl.starDot);
    star(c, w * 0.8, bh * 0.5, sr * 0.9, wl.starTeal, wl.starDot);
    // chrome border
    const lw = Math.max(2, h * 0.018);
    c.strokeStyle = m.trim; c.lineWidth = lw * 2;
    c.strokeRect(lw, lw, w - 2 * lw, h - 2 * lw);
    c.strokeStyle = m.trimDark; c.lineWidth = lw * 0.6;
    c.strokeRect(lw * 2.4, lw * 2.4, w - 4.8 * lw, h - 4.8 * lw);
  });
}

// ------------------------------------------------------------------ the pin
const PIN_H = PIN_PROFILE.height; // 15 in

/** Heights (in inches) to sample the pin profile at, denser on the crown. */
function pinHeights() {
  const hs = [];
  for (let h = 0.0; h < 13.5; h += 0.25) hs.push(h);
  for (let j = 0; j <= 12; j++) hs.push(13.5 + (PIN_H - 13.5) * Math.sin((j / 12) * Math.PI / 2));
  return hs;
}

function buildPinGeometry() {
  const hs = pinHeights();
  const prof = [[0, 0]];
  const ring = PIN_PROFILE.radiusAt(0) * IN * PS;
  prof.push([ring * 0.96, 0], [ring, 0.0007 * PS]);
  const heights = [0, 0, 0.0007 / IN / PS * PS];
  for (let i = 1; i < hs.length; i++) {
    const h = hs[i];
    prof.push([PIN_PROFILE.radiusAt(h) * IN * PS, h * IN * PS]);
    heights.push(h);
  }
  // the lathe walks z; the last point is the tip (r = 0)
  prof[prof.length - 1][0] = 0;
  const g = latheGeometry(prof, 30);
  // normalise v by the profile's arc length; keep the arc table for the painting
  const arc = [0];
  for (let k = 1; k < prof.length; k++) arc.push(arc[k - 1] + hyp(prof[k][0] - prof[k - 1][0], prof[k][1] - prof[k - 1][1]));
  const total = arc[arc.length - 1];
  for (let i = 0; i < g.uv.length; i += 2) g.uv[i + 1] /= total;
  // lathe axis is +z; stand it up on y
  const up = transformGeometry(g, mat4.rotateX(-Math.PI / 2));
  return { geometry: up, arc, total, heights };
}

function paintPin(info) {
  const th = LOOK0.pin;
  return paint(32, 1024, (c, w, h) => {
    const { arc, total, heights } = info;
    let k = 0;
    for (let y = 0; y < h; y++) {
      const s = ((y + 0.5) / h) * total;
      while (k < arc.length - 2 && arc[k + 1] < s) k++;
      const t = (s - arc[k]) / Math.max(1e-9, arc[k + 1] - arc[k]);
      const hin = heights[k] + (heights[k + 1] - heights[k]) * t;
      let col = th.body;
      if (hin < 0.28) col = '#b9b2a2';
      else if (hin < 0.75) col = '#ddd6c4';
      else if ((hin > 10.15 && hin < 10.65) || (hin > 11.05 && hin < 11.55)) col = th.stripe;
      c.fillStyle = col;
      c.fillRect(0, y, w, 1.5);
    }
    // a little age: a few faint scuffs round the belly
    const r = rng(5);
    c.fillStyle = 'rgba(60,40,20,0.05)';
    for (let i = 0; i < 40; i++) c.fillRect(r() * w, h * (0.78 - r() * 0.2), 2 + r() * 6, 1 + r() * 3);
  });
}

// ------------------------------------------------------------------ the ball
function paintBall(w, h) {
  const base = hexRgb('#6c0f21'), dark = hexRgb('#1d0207'), swirl = hexRgb('#a52039'), light = hexRgb('#cc5566');
  return paint(w, h, (c) => {
    const img = c.createImageData(w, h);
    const d = img.data;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const u = x / w, v = y / h;
        const nx = u * 8, ny = v * 4;
        const warp = fbm2(nx * 0.5, ny * 0.5, 31, 3, 4);
        const m = fbm2(nx + warp * 5, ny + warp * 5, 7, 3, 8);
        const band = 0.5 + 0.5 * Math.sin(m * 11 + v * 6);
        let col = mix(base, swirl, smooth(0.35, 0.8, band) * 0.9);
        col = mix(col, dark, smooth(0.5, 0.85, fbm2(nx * 0.8 + 20, ny * 0.8, 3, 2, 6)) * 0.55);
        col = mix(col, light, smooth(0.9, 1, band) * 0.18);
        if (noise2(x * 0.7, y * 0.7, 9) > 0.93) col = mix(col, light, 0.15);
        const o = (y * w + x) * 4;
        d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = 255;
      }
    }
    c.putImageData(img, 0, 0);
    // three finger holes, placed on the equator side so the map does not pinch them
    const holes = [[0.27, 0.15, 0.1], [0.27, -0.15, 0.1], [-0.55, 0.0, 0.125]]; // lat, lon, angular radius
    for (const [lat, lon, ar] of holes) {
      const cx = (0.5 + lon / TAU) * w, cy = (0.5 - lat / Math.PI) * h;
      const ry = (ar / Math.PI) * h, rx = (ar / TAU) * w / Math.max(0.3, Math.cos(lat));
      const g = c.createRadialGradient(cx, cy, 0, cx, cy, Math.max(rx, ry));
      g.addColorStop(0, '#030203'); g.addColorStop(0.8, '#0a0506'); g.addColorStop(1, 'rgba(10,5,6,0)');
      c.save();
      c.translate(cx, cy); c.scale(rx / Math.max(rx, ry), ry / Math.max(rx, ry)); c.translate(-cx, -cy);
      c.fillStyle = g;
      c.beginPath(); c.arc(cx, cy, Math.max(rx, ry), 0, TAU); c.fill();
      c.restore();
    }
  });
}

function buildBallGeometry() {
  const prof = [];
  const n = 24;
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * Math.PI;
    prof.push([BALL_R * Math.sin(t), -BALL_R * Math.cos(t)]);
  }
  prof[0][0] = 0; prof[n][0] = 0;
  const g = latheGeometry(prof, 48);
  for (let i = 0; i < g.uv.length; i += 2) g.uv[i + 1] /= Math.PI * BALL_R;
  return g;
}

// ------------------------------------------------------------------ the strike (run once, in build)
const V3 = {
  cross(a, b, o) { o[0] = a[1] * b[2] - a[2] * b[1]; o[1] = a[2] * b[0] - a[0] * b[2]; o[2] = a[0] * b[1] - a[1] * b[0]; return o; },
  dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; },
};

const SIM = {
  dt: 1 / 360,
  keyEvery: 3, // a keyframe every 3 steps: 120 Hz of simulated time
  dur: 2.7, // seconds of simulated time kept
  slow: 0.4, // played at this fraction of real speed
  speed: 4.0, // ball speed, m/s
  x0: 0.27, // lateral position where the ball starts
  x1: 0.09, // and where it meets the head pin line
  z0: 0.58, // ball centre at the start
  zHand: Z_HEAD + 0.42, // where the physics takes over from the path
  m0: -0.08, // dx/dz at the start
  m1: 0.10, // dx/dz at the hand-over (positive: heading left)
  hop: 1.0, // a struck pin's upward kick, per m/s of its sideways speed
  tumble: 2.2, // and its end-over-end turn, rad/s per m/s
  yaw: 5, // spin about its own axis, rad/s
  spread: 1.6, // extra push of a pin away from the ball, m/s
  drive: 0.8, // and toward the back of the deck
  seed: 4,
};

function floorH(x, z) {
  if (z < Z_EDGE) return DECK - PIT_D;
  const ax = Math.abs(x);
  if (ax > XG) return DECK;
  if (ax > LW / 2) return DECK - GUT_D;
  return DECK;
}

function makeBody(isBall, x, y, z, hcm) {
  const b = {
    ball: isBall, p: [x, y, z], q: [0, 0, 0, 1], v: [0, 0, 0], w: [0, 0, 0],
    R: new Float64Array(9), awake: isBall, still: 0, spheres: [], points: [], im: 0, ia: 0, it: 0, rad: 0, hcm,
  };
  return b;
}

function quatToR(b) {
  const [x, y, z, w] = b.q;
  const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
  const R = b.R;
  R[0] = 1 - 2 * (yy + zz); R[1] = 2 * (xy - wz); R[2] = 2 * (xz + wy);
  R[3] = 2 * (xy + wz); R[4] = 1 - 2 * (xx + zz); R[5] = 2 * (yz - wx);
  R[6] = 2 * (xz - wy); R[7] = 2 * (yz + wx); R[8] = 1 - 2 * (xx + yy);
}

function simulate(opt) {
  const S = Object.assign({}, SIM, opt || {});
  const dt = S.dt;
  const rnd = rng(S.seed);
  // --- the pin: seven spheres along its axis (height, radius), from the game's own profile
  const sph = [[0.03, 0.03], [0.085, 0.05], [0.135, 0.059], [0.195, 0.047], [0.25, 0.03], [0.30, 0.024], [0.345, 0.032]];
  let sw = 0, sh = 0;
  for (const [h, r] of sph) { const w = r * r * r; sw += w; sh += w * h; }
  const hcm = sh / sw;
  const PM = 1.55;
  let Ia = 0, It = 0;
  for (const [h, r] of sph) {
    const m = (PM * r * r * r) / sw;
    Ia += m * 0.4 * r * r;
    It += m * (0.4 * r * r + (h - hcm) * (h - hcm));
  }
  Ia *= PS * PS; It *= PS * PS;

  const bodies = [];
  const pinPos = [];
  for (let row = 0; row < 4; row++) for (let k = 0; k <= row; k++) pinPos.push([(k - row / 2) * SP, Z_HEAD - row * ROW]);
  for (const [x, z] of pinPos) {
    const b = makeBody(false, x, DECK + hcm * PS, z, hcm * PS);
    b.im = 1 / PM; b.ia = 1 / Ia; b.it = 1 / It;
    for (const [h, r] of sph) b.spheres.push({ l: [0, (h - hcm) * PS, 0], r: r * PS });
    const rr = 0.0258 * PS;
    for (let a = 0; a < 8; a++) b.points.push({ l: [rr * Math.cos((a / 8) * TAU), -hcm * PS, rr * Math.sin((a / 8) * TAU)], r: 0 });
    b.rad = (PIN_H * IN - hcm) * PS + 0.01;
    quatToR(b);
    bodies.push(b);
  }
  const ball = makeBody(true, 0, DECK + BALL_R, 0, 0);
  ball.im = 1 / BALL_M;
  const Ib = 0.4 * BALL_M * BALL_R * BALL_R;
  ball.ia = ball.it = 1 / Ib;
  ball.spheres.push({ l: [0, 0, 0], r: BALL_R });
  ball.rad = BALL_R;
  bodies.push(ball);

  // --- the path of the ball before the hand-over: a Hermite curve in plan
  const dz = S.zHand - S.z0;
  const herm = (s) => {
    const h00 = 2 * s * s * s - 3 * s * s + 1, h10 = s * s * s - 2 * s * s + s, h01 = -2 * s * s * s + 3 * s * s, h11 = s * s * s - s * s;
    return h00 * S.x0 + h10 * S.m0 * dz + h01 * S.x1 + h11 * S.m1 * dz;
  };
  const dherm = (s) => (6 * s * s - 6 * s) * S.x0 + (3 * s * s - 4 * s + 1) * S.m0 * dz + (-6 * s * s + 6 * s) * S.x1 + (3 * s * s - 2 * s) * S.m1 * dz;
  let arcLen = 0;
  const arcAt = [0];
  { let px = herm(0), pz = S.z0; for (let i = 1; i <= 200; i++) { const s = i / 200; const x = herm(s), z = S.z0 + dz * s; arcLen += hyp(x - px, z - pz); arcAt.push(arcLen); px = x; pz = z; } }
  const tHand = arcLen / S.speed;
  const sAt = (d) => { // path parameter at arc length d
    if (d >= arcLen) return 1;
    let k = 0;
    while (k < 199 && arcAt[k + 1] < d) k++;
    return (k + (d - arcAt[k]) / Math.max(1e-9, arcAt[k + 1] - arcAt[k])) / 200;
  };

  const nSteps = Math.round(S.dur / dt);
  const nKeys = Math.floor(nSteps / S.keyEvery) + 1;
  const frames = new Float32Array(nKeys * 11 * 7);
  const g = 9.81;
  const tmp = [0, 0, 0], tmp2 = [0, 0, 0];

  const worldOf = (b, l, o) => {
    const R = b.R;
    o[0] = b.p[0] + R[0] * l[0] + R[1] * l[1] + R[2] * l[2];
    o[1] = b.p[1] + R[3] * l[0] + R[4] * l[1] + R[5] * l[2];
    o[2] = b.p[2] + R[6] * l[0] + R[7] * l[1] + R[8] * l[2];
    return o;
  };
  const invI = (b, x, o) => {
    const ax = b.R[1], ay = b.R[4], az = b.R[7];
    const k = (b.ia - b.it) * (ax * x[0] + ay * x[1] + az * x[2]);
    o[0] = b.it * x[0] + k * ax; o[1] = b.it * x[1] + k * ay; o[2] = b.it * x[2] + k * az;
    return o;
  };
  const kinv = (b, r, n) => { // n . ((Iinv (r x n)) x r)
    if (!b) return 0;
    const a = V3.cross(r, n, [0, 0, 0]);
    const ia = invI(b, a, [0, 0, 0]);
    const c = V3.cross(ia, r, [0, 0, 0]);
    return b.im + V3.dot(n, c);
  };
  const velAt = (b, r, o) => {
    if (!b) { o[0] = o[1] = o[2] = 0; return o; }
    o[0] = b.v[0] + b.w[1] * r[2] - b.w[2] * r[1];
    o[1] = b.v[1] + b.w[2] * r[0] - b.w[0] * r[2];
    o[2] = b.v[2] + b.w[0] * r[1] - b.w[1] * r[0];
    return o;
  };
  const impulse = (b, r, J, sign) => {
    if (!b) return;
    b.v[0] += J[0] * b.im * sign; b.v[1] += J[1] * b.im * sign; b.v[2] += J[2] * b.im * sign;
    const t = V3.cross(r, J, [0, 0, 0]);
    const a = invI(b, t, [0, 0, 0]);
    b.w[0] += a[0] * sign; b.w[1] += a[1] * sign; b.w[2] += a[2] * sign;
  };

  let contacts = [];
  const addContact = (bi, bj, pt, n, pen, e, mu) => {
    const ra = [pt[0] - bi.p[0], pt[1] - bi.p[1], pt[2] - bi.p[2]];
    const rb = bj ? [pt[0] - bj.p[0], pt[1] - bj.p[1], pt[2] - bj.p[2]] : null;
    const va = velAt(bi, ra, [0, 0, 0]);
    const vb = velAt(bj, rb, [0, 0, 0]);
    const vn0 = (va[0] - vb[0]) * n[0] + (va[1] - vb[1]) * n[1] + (va[2] - vb[2]) * n[2];
    const bias = Math.min(2.0, (0.2 * Math.max(0, pen - 0.001)) / dt);
    contacts.push({ bi, bj, ra, rb, n, mu, jn: 0, jt: [0, 0, 0], target: Math.max(vn0 < -0.4 ? -e * vn0 : 0, bias) });
  };

  const gather = () => {
    contacts = [];
    // body against the world
    for (const b of bodies) {
      if (!b.awake) continue;
      for (const list of [b.spheres, b.points]) {
        for (const s of list) {
          const c = worldOf(b, s.l, tmp);
          const rho = s.r;
          const fh = floorH(c[0], c[2]);
          let pen = fh + rho - c[1];
          if (pen > 0) b.onFloor = true;
          if (pen > 0) addContact(b, null, [c[0], c[1] - rho, c[2]], [0, 1, 0], pen, b.ball ? 0.25 : 0.35, b.ball ? 0.22 : 0.3);
          if (c[2] < Z_KICK) {
            pen = (-XG + rho) - c[0];
            if (pen > 0) addContact(b, null, [c[0] - rho, c[1], c[2]], [1, 0, 0], pen, 0.45, 0.3);
            pen = c[0] + rho - XG;
            if (pen > 0) addContact(b, null, [c[0] + rho, c[1], c[2]], [-1, 0, 0], pen, 0.45, 0.3);
          }
          pen = (Z_CUSH + rho) - c[2];
          if (pen > 0) addContact(b, null, [c[0], c[1], c[2] - rho], [0, 0, 1], pen, 0.4, 0.3);
        }
      }
    }
    // body against body
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i];
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j];
        if (!a.awake && !b.awake) continue;
        const dx = a.p[0] - b.p[0], dy = a.p[1] - b.p[1], dz2 = a.p[2] - b.p[2];
        const reach = a.rad + b.rad + 0.02;
        if (dx * dx + dy * dy + dz2 * dz2 > reach * reach) continue;
        for (const sa of a.spheres) {
          const ca = worldOf(a, sa.l, [0, 0, 0]);
          for (const sb of b.spheres) {
            const cb = worldOf(b, sb.l, tmp2);
            const d0 = ca[0] - cb[0], d1 = ca[1] - cb[1], d2 = ca[2] - cb[2];
            const rs = sa.r + sb.r;
            const dd = d0 * d0 + d1 * d1 + d2 * d2;
            if (dd >= rs * rs) continue;
            const dist = Math.sqrt(dd) || 1e-6;
            const n = [d0 / dist, d1 / dist, d2 / dist];
            const pt = [cb[0] + n[0] * sb.r, cb[1] + n[1] * sb.r, cb[2] + n[2] * sb.r];
            const ball = a.ball || b.ball;
            addContact(a, b, pt, n, rs - dist, ball ? 0.65 : 0.7, 0.2);
          }
        }
      }
    }
  };

  const solve = () => {
    for (let it = 0; it < 6; it++) {
      for (const c of contacts) {
        const { bi, bj, ra, rb, n } = c;
        let va = velAt(bi, ra, tmp), vb = velAt(bj, rb, tmp2);
        let vrel = [va[0] - vb[0], va[1] - vb[1], va[2] - vb[2]];
        const vn = V3.dot(vrel, n);
        const den = kinv(bi, ra, n) + (bj ? kinv(bj, rb, n) : 0);
        let dj = (c.target - vn) / den;
        const nj = Math.max(0, c.jn + dj);
        dj = nj - c.jn; c.jn = nj;
        const J = [n[0] * dj, n[1] * dj, n[2] * dj];
        impulse(bi, ra, J, 1); impulse(bj, rb, J, -1);
        // friction
        va = velAt(bi, ra, tmp); vb = velAt(bj, rb, tmp2);
        vrel = [va[0] - vb[0], va[1] - vb[1], va[2] - vb[2]];
        const vn2 = V3.dot(vrel, n);
        const vt = [vrel[0] - vn2 * n[0], vrel[1] - vn2 * n[1], vrel[2] - vn2 * n[2]];
        const tl = hyp(vt[0], vt[1], vt[2]);
        if (tl > 1e-6) {
          const t = [vt[0] / tl, vt[1] / tl, vt[2] / tl];
          const dt2 = kinv(bi, ra, t) + (bj ? kinv(bj, rb, t) : 0);
          const dl = -tl / dt2;
          const nx = c.jt[0] + t[0] * dl, ny = c.jt[1] + t[1] * dl, nz = c.jt[2] + t[2] * dl;
          const nl = hyp(nx, ny, nz), lim = c.mu * c.jn;
          const f = nl > lim ? lim / nl : 1;
          const jx = nx * f - c.jt[0], jy = ny * f - c.jt[1], jz = nz * f - c.jt[2];
          c.jt[0] = nx * f; c.jt[1] = ny * f; c.jt[2] = nz * f;
          const Jt = [jx, jy, jz];
          impulse(bi, ra, Jt, 1); impulse(bj, rb, Jt, -1);
        }
      }
    }
  };

  const store = (k) => {
    for (let i = 0; i < 11; i++) {
      const b = bodies[i];
      const o = (k * 11 + i) * 7;
      frames[o] = b.p[0]; frames[o + 1] = b.p[1]; frames[o + 2] = b.p[2];
      frames[o + 3] = b.q[0]; frames[o + 4] = b.q[1]; frames[o + 5] = b.q[2]; frames[o + 6] = b.q[3];
    }
  };

  let tHit = -1;
  let kk = 0;
  for (let step = 0; step <= nSteps; step++) {
    const t = step * dt;
    // the ball: a prescribed roll, then physics
    ball.kin = t < tHand;
    if (ball.kin) {
      const s0 = sAt(S.speed * t);
      ball.p[0] = herm(s0); ball.p[2] = S.z0 + dz * s0; ball.p[1] = DECK + BALL_R;
      const dxds = dherm(s0), l = hyp(dxds, dz) || 1;
      ball.v[0] = (S.speed * dxds) / l; ball.v[2] = (S.speed * dz) / l; ball.v[1] = 0;
      ball.w[0] = ball.v[2] / BALL_R; ball.w[1] = 0; ball.w[2] = -ball.v[0] / BALL_R;
      // the roll turns the ball
      const wl = hyp(ball.w[0], ball.w[2]);
      if (step > 0 && wl > 1e-6) {
        const ang = wl * dt, sn = Math.sin(ang / 2) / wl, cs = Math.cos(ang / 2);
        const dq = [ball.w[0] * sn, 0, ball.w[2] * sn, cs];
        const [x, y, z, w] = ball.q;
        ball.q = [dq[3] * x + dq[0] * w + dq[1] * z - dq[2] * y, dq[3] * y + dq[1] * w + dq[2] * x - dq[0] * z, dq[3] * z + dq[2] * w + dq[0] * y - dq[1] * x, dq[3] * w - dq[0] * x - dq[1] * y - dq[2] * z];
        quatToR(ball);
      }
    }
    if (step % S.keyEvery === 0 && kk < nKeys) store(kk++);
    gather();
    solve();
    for (const b of bodies) {
      if (b.ball && b.kin) continue;
      if (!b.awake) {
        if (!b.ball && (hyp(b.v[0], b.v[1], b.v[2]) > 0.03 || hyp(b.w[0], b.w[1], b.w[2]) > 0.1)) {
          b.awake = true;
          b.still = 0;
          if (tHit < 0) tHit = t;
          if (!b.kicked) {
            // a struck pin hops and turns over: the pin action the lane gives it
            b.kicked = true;
            // the pins push each other apart and back, away from where the ball is
            const ox = b.p[0] - ball.p[0], oz = b.p[2] - ball.p[2], ol = hyp(ox, oz) || 1;
            b.v[0] += (S.spread * ox) / ol; b.v[2] += (S.spread * oz) / ol - S.drive;
            const hv = hyp(b.v[0], b.v[2]);
            if (hv > 0.15) {
              b.v[1] += Math.min(S.hop * (0.5 * hv + 0.5 * rnd()), 3);
              const k = S.tumble * (0.7 + 0.6 * rnd());
              b.w[0] += k * b.v[2]; b.w[2] -= k * b.v[0];
              b.w[1] += (rnd() - 0.5) * 2 * S.yaw;
            }
          }
        } else { b.v[0] = b.v[1] = b.v[2] = 0; b.w[0] = b.w[1] = b.w[2] = 0; continue; }
      }
      if (!b.ball) {
        const sp = hyp(b.v[0], b.v[1], b.v[2]), wp = hyp(b.w[0], b.w[1], b.w[2]);
        if (b.onFloor && sp < 0.06 && wp < 0.5) b.still += dt; else b.still = 0;
        b.onFloor = false;
        if (b.still > 0.25) { b.awake = false; b.v[0] = b.v[1] = b.v[2] = 0; b.w[0] = b.w[1] = b.w[2] = 0; continue; }
      }
      b.v[1] -= g * dt;
      const ld = b.ball ? 0.02 : 0.25, ad = b.ball ? 0.02 : 0.5;
      const kl = 1 - ld * dt, ka = 1 - ad * dt;
      b.v[0] *= kl; b.v[1] *= kl; b.v[2] *= kl; b.w[0] *= ka; b.w[1] *= ka; b.w[2] *= ka;
      if (!b.ball && b.p[1] < DECK + 0.3) {
        const kd = 1 - 1.6 * dt;
        b.w[0] *= kd; b.w[1] *= kd; b.w[2] *= kd;
      }
      b.p[0] += b.v[0] * dt; b.p[1] += b.v[1] * dt; b.p[2] += b.v[2] * dt;
      const [qx, qy, qz, qw] = b.q;
      const wx = b.w[0], wy = b.w[1], wz = b.w[2];
      const h = 0.5 * dt;
      b.q[0] = qx + h * (wx * qw + wy * qz - wz * qy);
      b.q[1] = qy + h * (wy * qw + wz * qx - wx * qz);
      b.q[2] = qz + h * (wz * qw + wx * qy - wy * qx);
      b.q[3] = qw + h * (-wx * qx - wy * qy - wz * qz);
      const l = hyp(b.q[0], b.q[1], b.q[2], b.q[3]);
      b.q[0] /= l; b.q[1] /= l; b.q[2] /= l; b.q[3] /= l;
      quatToR(b);
    }
  }
  // how many pins went down
  let down = 0;
  for (let i = 0; i < 10; i++) {
    const b = bodies[i];
    const axisY = b.R[4];
    if (axisY < 0.5 || b.p[1] < DECK - 0.01) down++;
  }
  return { frames, nKeys, hz: 1 / (dt * S.keyEvery), tHit, tHand, down, S, hcm: hcm * PS, hcmRaw: hcm };
}

// ------------------------------------------------------------------ the model
export function build(opts = {}) {
  const textures = hasDoc && !opts.noTextures;

  // ---- the strike
  const sim = simulate();

  // ---- static geometry
  const zFar = Z_CUSH - 0.02;
  const L = Z_NEAR - Z_EDGE;
  const laneUV = (x, y, z) => [(x + LW / 2) / LW, (Z_NEAR - z) / L];
  const laneTop = sweep([[-LW / 2, DECK], [LW / 2, DECK]], Z_EDGE, Z_NEAR, laneUV);

  const gutProf = (x0) => {
    const pts = [];
    for (let i = 0; i <= 12; i++) {
      const f = i / 12;
      pts.push([x0 + f * GW, DECK - GUT_D * 0.5 * (1 - Math.cos(f * TAU))]);
    }
    return pts;
  };
  const gutterL = sweep(gutProf(-XG), Z_EDGE, Z_NEAR, () => [0, 0]);
  const gutterR = sweep(gutProf(LW / 2), Z_EDGE, Z_NEAR, () => [0, 0]);
  const gutters = mergeGeometry([gutterL, gutterR]);

  // slab: cores under the lane and gutters, the capping strips beside the kickbacks
  const slab = mergeGeometry([
    box(LW, DECK - 0.0015, Z_NEAR - Z_EDGE, 0, (DECK - 0.0015) / 2, (Z_NEAR + Z_EDGE) / 2),
    box(2 * XG, DECK - GUT_D - 0.003, Z_NEAR - Z_EDGE, 0, (DECK - GUT_D - 0.003) / 2, (Z_NEAR + Z_EDGE) / 2),
    box(2 * XO, DECK - PIT_D - 0.002, Z_NEAR - zFar, 0, (DECK - PIT_D - 0.002) / 2, (Z_NEAR + zFar) / 2),
  ]);
  const capping = mergeGeometry([
    box(XO - XG, DECK, Z_NEAR - zFar, -(XO + XG) / 2, DECK / 2, (Z_NEAR + zFar) / 2),
    box(XO - XG, DECK, Z_NEAR - zFar, (XO + XG) / 2, DECK / 2, (Z_NEAR + zFar) / 2),
  ]);
  const trim = mergeGeometry([
    box(0.012, 0.004, Z_NEAR - zFar, -(XG + 0.014), DECK + 0.002, (Z_NEAR + zFar) / 2),
    box(0.012, 0.004, Z_NEAR - zFar, XG + 0.014, DECK + 0.002, (Z_NEAR + zFar) / 2),
    box(2 * XO, 0.012, 0.012, 0, DECK - 0.03, Z_NEAR + 0.004),
  ]);

  // kickbacks (a cream wall with the turquoise stripe), uv over the whole box: v 0 at the top
  const kickLen = Z_KICK - Z_CUSH;
  const kickT = 0.05;
  const mkKick = (cx) => remapUV(box(kickT, KICK_H, kickLen, cx, DECK + KICK_H / 2, (Z_KICK + Z_CUSH) / 2), (x, y, z, nx, ny) => {
    const u = (Z_KICK - z) / kickLen;
    if (ny > 0.5) return [u, 0.06];
    return [u, 0.12 + 0.88 * (1 - (y - DECK) / KICK_H)];
  });
  const kicks = mergeGeometry([mkKick(-(XG + kickT / 2)), mkKick(XG + kickT / 2)]);

  // the pit
  const pitFloor = shift(transformGeometry(planeGeometry(2 * XG, Z_EDGE - Z_CUSH, 1, 1), mat4.rotateX(-Math.PI / 2)), 0, DECK - PIT_D, (Z_EDGE + Z_CUSH) / 2);
  const cushion = box(2 * XG, DECK - (DECK - PIT_D) + 0.30, 0.07, 0, (DECK - PIT_D) + (PIT_D + 0.30) / 2, Z_CUSH - 0.035);

  // the masking unit
  const maskCy = MASK_Y0 + MASK_H / 2;
  const maskFront = shift(planeGeometry(MASK_W, MASK_H, 1, 1), 0, maskCy, Z_MASK + 0.001);
  const maskBody = mergeGeometry([
    box(MASK_W, MASK_H, 0.16, 0, maskCy, Z_MASK - 0.08),
    box(MASK_W - 0.1, 0.12, 0.12, 0, MASK_Y0 + MASK_H + 0.06, Z_MASK - 0.1),
  ]);
  const maskTrim = mergeGeometry([
    box(MASK_W + 0.03, 0.02, 0.05, 0, MASK_Y0 - 0.005, Z_MASK + 0.0),
    box(MASK_W + 0.03, 0.02, 0.05, 0, MASK_Y0 + MASK_H + 0.005, Z_MASK + 0.0),
  ]);
  // the dark of the pit under the unit
  const maskDark = box(MASK_W, MASK_Y0 - (DECK - PIT_D), 0.02, 0, (MASK_Y0 + DECK - PIT_D) / 2, Z_MASK + 0.05);

  const pinInfo = buildPinGeometry();
  const ballGeo = buildBallGeometry();

  // ---- textures
  const tex = textures ? {
    lane: paintLane(512, 1024),
    kick: paintKick(512, 64),
    mask: paintMask(1024, 320),
    pin: paintPin(pinInfo),
    ball: paintBall(512, 256),
  } : {};

  const th = LOOK0;
  const materials = {
    lane: { color: [1, 1, 1], map: tex.lane || null, rough: 0.55, coat: 1 },
    gutter: { color: [0.42, 0.34, 0.30], rough: 0.4, coat: 0.5 },
    slab: { color: [0.62, 0.40, 0.18], rough: 0.7 },
    capping: { color: [0.40, 0.17, 0.09], rough: 0.5, coat: 0.7 },
    trim: { color: [0.86, 0.88, 0.89], metal: 1, rough: 0.25 },
    kick: { color: [1, 1, 1], map: tex.kick || null, rough: 0.45, coat: 0.7 },
    pitFloor: { color: [0.13, 0.09, 0.07], rough: 0.85 },
    cushion: { color: [0.43, 0.10, 0.07], rough: 0.5, coat: 0.3 },
    mask: { color: [1, 1, 1], map: tex.mask || null, rough: 0.4, coat: 0.8 },
    maskBody: { color: [0.80, 0.76, 0.65], rough: 0.5, coat: 0.4 },
    maskTrim: { color: [0.86, 0.88, 0.89], metal: 1, rough: 0.28 },
    maskDark: { color: [0.05, 0.04, 0.035], rough: 1 },
    pin: { color: [1, 1, 1], map: tex.pin || null, rough: 0.2, coat: 1 },
    ball: { color: tex.ball ? [1, 1, 1] : [0.42, 0.06, 0.13], map: tex.ball || null, rough: 0.22, coat: 1 },
  };
  if (!textures) {
    materials.lane.color = [0.86, 0.62, 0.30];
    materials.kick.color = [0.9, 0.87, 0.77];
    materials.mask.color = [0.9, 0.86, 0.74];
    materials.pin.color = [0.96, 0.94, 0.88];
  }

  const parts = [
    { geometry: laneTop, material: 'lane' },
    { geometry: gutters, material: 'gutter' },
    { geometry: slab, material: 'slab' },
    { geometry: capping, material: 'capping' },
    { geometry: trim, material: 'trim' },
    { geometry: kicks, material: 'kick' },
    { geometry: pitFloor, material: 'pitFloor' },
    { geometry: cushion, material: 'cushion' },
    { geometry: maskFront, material: 'mask' },
    { geometry: maskBody, material: 'maskBody' },
    { geometry: maskTrim, material: 'maskTrim' },
    { geometry: maskDark, material: 'maskDark' },
  ];
  for (let i = 0; i < 10; i++) parts.push({ geometry: pinInfo.geometry, material: 'pin', node: 'pin' + i });
  parts.push({ geometry: ballGeo, material: 'ball', node: 'ball' });

  // ---- bounds: everything static, plus the pins and the ball at every keyframe
  const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  boundsOf([laneTop, gutters, slab, capping, trim, kicks, pitFloor, cushion, maskFront, maskBody, maskTrim, maskDark], bounds);
  {
    const pb = boundsOf([pinInfo.geometry], { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
    const f = sim.frames, hc = sim.hcm;
    const m = new Float32Array(16);
    for (let k = 0; k < sim.nKeys; k++) {
      for (let i = 0; i < 11; i++) {
        const o = (k * 11 + i) * 7;
        if (i === 10) {
          for (let a = 0; a < 3; a++) {
            bounds.min[a] = Math.min(bounds.min[a], f[o + a] - BALL_R);
            bounds.max[a] = Math.max(bounds.max[a], f[o + a] + BALL_R);
          }
          continue;
        }
        poseMatrix(m, f[o], f[o + 1], f[o + 2], f[o + 3], f[o + 4], f[o + 5], f[o + 6], 1, hc);
        for (let c = 0; c < 8; c++) {
          const x = c & 1 ? pb.max[0] : pb.min[0], y = c & 2 ? pb.max[1] : pb.min[1], z = c & 4 ? pb.max[2] : pb.min[2];
          const wx = m[0] * x + m[4] * y + m[8] * z + m[12], wy = m[1] * x + m[5] * y + m[9] * z + m[13], wz = m[2] * x + m[6] * y + m[10] * z + m[14];
          bounds.min[0] = Math.min(bounds.min[0], wx); bounds.max[0] = Math.max(bounds.max[0], wx);
          bounds.min[1] = Math.min(bounds.min[1], wy); bounds.max[1] = Math.max(bounds.max[1], wy);
          bounds.min[2] = Math.min(bounds.min[2], wz); bounds.max[2] = Math.max(bounds.max[2], wz);
        }
      }
    }
    for (let a = 0; a < 3; a++) { bounds.min[a] -= 0.005; bounds.max[a] += 0.005; }
    bounds.min[1] = Math.min(bounds.min[1], 0);
  }

  // ---- the loop
  const SLOW = sim.S.slow;
  const T_POP = 0.25; // the ball pops in
  const T0 = T_POP; // simulated time 0 plays from here
  const T_PLAY = sim.S.dur / SLOW; // the length of the slow-motion run
  const T_SHRINK = Math.min(T0 + T_PLAY, 5.9);
  const T_PINS = T_SHRINK + 0.5; // the pins pop back
  const loop = T_PINS + 0.25 + 0.55;
  const rest = T0 + (sim.tHit + 0.30) / SLOW;
  const hcm = sim.hcm;
  const F = sim.frames;
  const nK = sim.nKeys;
  const hz = sim.hz;

  const qa = [0, 0, 0, 0];
  const PIN_NAMES = [];
  for (let i = 0; i < 10; i++) PIN_NAMES.push('pin' + i);
  const easeOutBack = (t) => { const c1 = 1.9, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
  const easeIn = (t) => t * t;

  function setBody(m, i, k0, a, s) {
    const o0 = (k0 * 11 + i) * 7, o1 = o0 + 77;
    const px = F[o0] + (F[o1] - F[o0]) * a, py = F[o0 + 1] + (F[o1 + 1] - F[o0 + 1]) * a, pz = F[o0 + 2] + (F[o1 + 2] - F[o0 + 2]) * a;
    let x1 = F[o1 + 3], y1 = F[o1 + 4], z1 = F[o1 + 5], w1 = F[o1 + 6];
    const dot = F[o0 + 3] * x1 + F[o0 + 4] * y1 + F[o0 + 5] * z1 + F[o0 + 6] * w1;
    if (dot < 0) { x1 = -x1; y1 = -y1; z1 = -z1; w1 = -w1; }
    qa[0] = F[o0 + 3] + (x1 - F[o0 + 3]) * a; qa[1] = F[o0 + 4] + (y1 - F[o0 + 4]) * a;
    qa[2] = F[o0 + 5] + (z1 - F[o0 + 5]) * a; qa[3] = F[o0 + 6] + (w1 - F[o0 + 6]) * a;
    const l = 1 / Math.sqrt(qa[0] * qa[0] + qa[1] * qa[1] + qa[2] * qa[2] + qa[3] * qa[3]);
    poseMatrix(m, px, py, pz, qa[0] * l, qa[1] * l, qa[2] * l, qa[3] * l, s, i === 10 ? 0 : hcm);
  }

  function pose(t, out) {
    let tt = t % loop;
    if (tt < 0) tt += loop;
    // simulated time
    let ts = (tt - T0) * SLOW;
    if (ts < 0) ts = 0;
    let f = ts * hz;
    const maxF = nK - 1;
    if (f > maxF - 1e-6) f = maxF - 1e-6;
    const k0 = Math.floor(f), a = f - k0;
    // the ball: pops in, plays, shrinks away with the pins
    let sb = 1;
    if (tt < T_POP) sb = easeOutBack(tt / T_POP);
    else if (tt >= T_SHRINK && tt < T_SHRINK + 0.25) sb = 1 - easeIn((tt - T_SHRINK) / 0.25);
    else if (tt >= T_SHRINK + 0.25) sb = 0;
    setBody(out.node('ball'), 10, k0, a, sb);
    let sp = 1;
    if (tt >= T_SHRINK && tt < T_SHRINK + 0.25) sp = 1 - easeIn((tt - T_SHRINK) / 0.25);
    else if (tt >= T_SHRINK + 0.25 && tt < T_PINS) sp = 0;
    else if (tt >= T_PINS && tt < T_PINS + 0.25) sp = easeOutBack((tt - T_PINS) / 0.25);
    for (let i = 0; i < 10; i++) {
      // the pins stand again at the start of the table
      const m = out.node(PIN_NAMES[i]);
      if (tt >= T_PINS - 1e-9 || tt < T0) setBody(m, i, 0, 0, sp);
      else setBody(m, i, k0, a, sp);
    }
  }

  return {
    id: 'bowling',
    bounds,
    frames: {
      whole: { target: [0, 0.5, -0.5], radius: 1.5, yaw: 0.62, pitch: 0.5 },
      play: { target: [0.03, 0.34, -0.55], radius: 1.08, yaw: 0.28, pitch: 0.2 },
    },
    materials,
    parts,
    loop,
    rest,
    pose,
    // for the checks in Node and for the curious
    sim: { down: sim.down, tHit: sim.tHit, tHand: sim.tHand },
  };
}

/** Column-major matrix for a body with its centre at p, orientation q, scale s about the centre. */
function poseMatrix(m, px, py, pz, qx, qy, qz, qw, s, hcm) {
  const xx = qx * qx, yy = qy * qy, zz = qz * qz, xy = qx * qy, xz = qx * qz, yz = qy * qz, wx = qw * qx, wy = qw * qy, wz = qw * qz;
  const r00 = 1 - 2 * (yy + zz), r01 = 2 * (xy - wz), r02 = 2 * (xz + wy);
  const r10 = 2 * (xy + wz), r11 = 1 - 2 * (xx + zz), r12 = 2 * (yz - wx);
  const r20 = 2 * (xz - wy), r21 = 2 * (yz + wx), r22 = 1 - 2 * (xx + yy);
  m[0] = r00 * s; m[1] = r10 * s; m[2] = r20 * s; m[3] = 0;
  m[4] = r01 * s; m[5] = r11 * s; m[6] = r21 * s; m[7] = 0;
  m[8] = r02 * s; m[9] = r12 * s; m[10] = r22 * s; m[11] = 0;
  m[12] = px - s * hcm * r01; m[13] = py - s * hcm * r11; m[14] = pz - s * hcm * r21; m[15] = 1;
}

/** For checks in Node: the strike alone, with optional overrides of SIM. */
export function simulateStrike(opt) { return simulate(opt); }
