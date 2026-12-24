// Air Hockey scene "Retro": the things that move (puck, mallets, the goal slot with its lamp), and
// their shadows. The sprites are lit by the same lamps as the table (bake.js) at a few spots, and a
// piece is drawn as the blend of the spots around it, so its shading turns as it moves. A mallet
// is a stack: felt, base, stem and knob, each pushed away from the viewer by its own height.
// All positions here are CSS px in the paint frame (see retro-table.js).

import { bakeLit } from './bake.js';
import { rng, scratches, softDisc, fbmCanvas } from './paint.js';
import { mk, drop, grey, mat, lampsOf, lampAt, roomOf, H_BED } from './retro-table.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sm = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const round = (t) => Math.sqrt(Math.max(0, 1 - t * t));

const PLASTIC = { host: ['#c04a12', '#e07a3c'], guest: ['#15708f', '#4fa3bb'] };
const STEM = { host: ['#6e260a', '#b04a1c'], guest: ['#0a3a4b', '#1a6d88'] };
const mix = (a, b, t) => { const p = (h, i) => parseInt(h.slice(1 + 2 * i, 3 + 2 * i), 16); return `rgb(${[0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * t)).join()})`; };
const neck = (side) => Array.from({ length: 9 }, (_, i) => mix(STEM[side][0], PLASTIC[side][0], Math.min(1, i / 8) * 0.85));
const NECK = { host: neck('host'), guest: neck('guest') };
export const BASE_Z = 0.3, KNOB_Z = 1.05; // heights, in mallet radii
const KNOB_R = 0.47;

// A round piece's maps, painted at twice the size. prof(t) is the height 0..1 at t of the radius.
function roundMaps(R, prof, color, rough, extra) {
  const r2 = R * 2, D = 4 * Math.ceil(R) + 8, k = D / 2;
  const make = (f) => { const cv = mk(D, D), c = cv.getContext('2d'); if (f) { c.fillStyle = f; c.fillRect(0, 0, D, D); } return c; };
  const a = make(null), h = make('#000'), m = make(mat(rough)), b = make(grey(0.5));
  a.fillStyle = color; a.beginPath(); a.arc(k, k, r2, 0, TAU); a.fill();
  const n = Math.ceil(r2 * 2);
  for (let i = 0; i < n; i++) {
    const q = r2 + 0.6 - (r2 * i) / n;
    h.fillStyle = grey(prof(Math.min(1, q / r2))); h.beginPath(); h.arc(k, k, q, 0, TAU); h.fill();
  }
  if (extra) { a.save(); a.globalCompositeOperation = 'source-atop'; extra(a, m, b, k, r2); a.restore(); }
  return { albedo: a.canvas, heightMap: h.canvas, material: m.canvas, bump: b.canvas, size: D / 2 };
}
const freeMaps = (o) => { drop(o.albedo); drop(o.heightMap); drop(o.material); drop(o.bump); };

function scuffs(a, m, b, k, r2, d, seed, pale, n) {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const th = r() * TAU, q = r2 * Math.sqrt(r()), x = k + Math.cos(th) * q, y = k + Math.sin(th) * q, l = (1 + r() * r() * 16) * d, an = r() * 3.2;
    a.strokeStyle = pale; a.globalAlpha = 0.08 + r() * r() * 0.45; a.lineWidth = (0.35 + r() * 0.9) * d;
    a.beginPath(); a.moveTo(x, y); a.lineTo(x + Math.cos(an) * l, y + Math.sin(an) * l); a.stroke();
  }
  a.globalAlpha = 1;
  m.save(); m.globalCompositeOperation = 'lighter';
  scratches(m, [0, 0, 2 * k, 2 * k], { seed: seed + 1, count: 130, length: r2 * 0.7, width: 1.1 * d, color: '#f00', alpha: 0.4 });
  m.restore();
}

function pieceMaps(kind, side, P) {
  const d = P.d;
  if (kind === 'puck') {
    return { ...roundMaps(P.puckR, (t) => {
      if (t > 0.9) return 0.55 + 0.45 * round((t - 0.9) / 0.1);
      if (t > 0.63 && t < 0.69) return 0.86;
      if (t > 0.27 && t < 0.31) return 0.9;
      return 1;
    }, '#191817', 0.4, (a, m, b, k, r2) => {
      // fine turning marks from the lathe
      for (let q = r2 * 0.08; q < r2 * 0.9; q += 1.6 * d) { b.strokeStyle = (Math.round(q / (1.6 * d)) & 1) ? grey(0.56) : grey(0.44); b.lineWidth = 1.1 * d; b.beginPath(); b.arc(k, k, q, 0, TAU); b.stroke(); }
      // the edge, knocked grey against fifty years of rails
      const r = rng(9);
      a.strokeStyle = 'rgba(120,113,103,0.5)'; a.lineWidth = r2 * 0.075; a.beginPath(); a.arc(k, k, r2 * 0.965, 0, TAU); a.stroke();
      for (let i = 0; i < 90; i++) {
        const t0 = r() * TAU; a.strokeStyle = r() < 0.6 ? `rgba(168,159,145,${0.08 + r() * 0.3})` : `rgba(20,17,15,${0.2 + r() * 0.3})`; a.lineWidth = r2 * (0.015 + r() * 0.045);
        a.beginPath(); a.arc(k, k, r2 * (0.93 + r() * 0.06), t0, t0 + 0.03 + r() * 0.2); a.stroke();
      }
      scuffs(a, m, b, k, r2, d, 12, '#b9ad9b', 60);
    }), hpx: P.puckR * 0.3, z: 0, bumpPx: 0.35 * d };
  }
  const R = P.malletR;
  if (kind === 'base') {
    return { ...roundMaps(R, (t) => {
      if (t > 0.955) return 0.24 + 0.06 * round((t - 0.955) / 0.045);     // the felt, showing round the foot
      if (t > 0.8) return 0.42 + 0.58 * round((t - 0.86) / 0.095 * (t > 0.86 ? 1 : 0)); // the bumper's rounded rim
      if (t > 0.5) return 1 - 0.42 * sm(0.8, 0.62, t);                       // the dish for the fingers
      return 0.58 + 0.2 * sm(0.42, 0.3, t);
    }, PLASTIC[side][0], 0.3, (a, m, b, k, r2) => {
      const r = rng(side === 'host' ? 21 : 22);
      scuffs(a, m, b, k, r2, d, side === 'host' ? 31 : 32, PLASTIC[side][1], 90);
      a.strokeStyle = PLASTIC[side][1]; a.globalAlpha = 0.35; a.lineWidth = r2 * 0.03; a.beginPath(); a.arc(k, k, r2 * 0.88, 0, TAU); a.stroke(); a.globalAlpha = 1;
      // grime where the dish meets the wall
      a.strokeStyle = 'rgba(30,12,4,0.3)'; a.lineWidth = r2 * 0.05; a.beginPath(); a.arc(k, k, r2 * 0.6, 0, TAU); a.stroke();
      // felt
      a.strokeStyle = '#d9d0ba'; a.lineWidth = r2 * 0.06; a.beginPath(); a.arc(k, k, r2 * 0.985, 0, TAU); a.stroke();
      m.strokeStyle = mat(0.95); m.lineWidth = r2 * 0.06; m.beginPath(); m.arc(k, k, r2 * 0.985, 0, TAU); m.stroke();
      for (let i = 0; i < 260; i++) {
        const t0 = r() * TAU, q = r2 * (0.957 + r() * 0.045);
        a.strokeStyle = r() < 0.5 ? 'rgba(255,250,235,0.6)' : 'rgba(110,90,66,0.45)'; a.lineWidth = 0.7 * d;
        a.beginPath(); a.moveTo(k + Math.cos(t0) * q, k + Math.sin(t0) * q); a.lineTo(k + Math.cos(t0 + 0.02) * (q + (r() - 0.5) * 3 * d), k + Math.sin(t0 + 0.02) * (q + (r() - 0.5) * 3 * d)); a.stroke();
      }
    }), hpx: R * BASE_Z, z: 0, bumpPx: 0.3 * d };
  }
  // the knob: a turned grip, nearly flat on top, round at the shoulder
  return { ...roundMaps(R * KNOB_R, (t) => round(Math.pow(t, 1.5)), PLASTIC[side][0], 0.27, (a, m, b, k, r2) => {
    scuffs(a, m, b, k, r2, d, side === 'host' ? 41 : 42, PLASTIC[side][1], 46);
    const g = a.createRadialGradient(k, k, 0, k, k, r2 * 0.8); // hands have polished it paler
    g.addColorStop(0, 'rgba(255,214,170,0.13)'); g.addColorStop(1, 'rgba(255,214,170,0)');
    a.fillStyle = g; a.fillRect(0, 0, 2 * k, 2 * k);
  }), hpx: R * 0.4, z: R * (KNOB_Z - 0.4), bumpPx: 0.3 * d };
}

// A flat drawing of the same piece, for the stand-in and for a device without WebGL2.
function flatPiece(kind, side, P) {
  const R = kind === 'puck' ? P.puckR : kind === 'base' ? P.malletR : P.malletR * KNOB_R;
  const cv = mk(2 * R + 4, 2 * R + 4), c = cv.getContext('2d'), k = cv.width / 2;
  const disc = (r, f) => { c.fillStyle = f; c.beginPath(); c.arc(k, k, r, 0, TAU); c.fill(); };
  const line = (r, w, f) => { c.strokeStyle = f; c.lineWidth = w; c.beginPath(); c.arc(k, k, r, 0, TAU); c.stroke(); };
  if (kind === 'puck') {
    disc(R, '#6e665b'); disc(R * 0.92, '#24211f');
    line(R * 0.66, R * 0.05, '#100e0d'); line(R * 0.69, R * 0.025, '#4a443d'); line(R * 0.29, R * 0.03, '#141210');
  } else {
    const [mid, hi] = PLASTIC[side], lo = STEM[side][1];
    if (kind === 'base') {
      disc(R, '#cfc3a8'); disc(R * 0.95, lo); line(R * 0.88, R * 0.1, mid); line(R * 0.89, R * 0.03, hi);
      const g = c.createRadialGradient(k, k, R * 0.3, k, k, R * 0.8); g.addColorStop(0, STEM[side][0]); g.addColorStop(0.5, lo); g.addColorStop(1, mid);
      disc(R * 0.8, g);
    } else {
      const g = c.createRadialGradient(k - R * 0.2, k - R * 0.25, R * 0.1, k, k, R); g.addColorStop(0, hi); g.addColorStop(0.45, mid); g.addColorStop(1, STEM[side][0]);
      disc(R, g);
    }
  }
  c.globalCompositeOperation = 'source-atop'; c.fillStyle = 'rgba(44,26,8,0.2)'; c.fillRect(0, 0, cv.width, cv.height); // lamplight
  cv.cs = cv.width / P.d;
  return cv;
}

const one = (cv) => ({ nx: 1, ny: 1, img: [cv], cs: cv.cs });

/** The plain pieces, at once. */
export function flatPieces(P) {
  return {
    lit: false,
    puck: one(flatPiece('puck', '', P)),
    host: { base: one(flatPiece('base', 'host', P)), knob: one(flatPiece('knob', 'host', P)) },
    guest: { base: one(flatPiece('base', 'guest', P)), knob: one(flatPiece('knob', 'guest', P)) },
    slot: { host: flatSlot(P, false), guest: flatSlot(P, true) },
    ...soft(P),
  };
}

// Shadows, highlights and lamp light: small soft pictures used at any size.
let softSet = null;
function soft() {
  if (softSet) return softSet;
  const D = [30, 14, 5];
  const wide = softDisc(40, 26, D), mid = softDisc(48, 13, D), tight = softDisc(56, 6, D);
  const shine = mk(64, 64); {
    const c = shine.getContext('2d');
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,240,212,1)'); g.addColorStop(0.3, 'rgba(255,232,196,0.75)'); g.addColorStop(0.62, 'rgba(255,214,164,0.2)'); g.addColorStop(1, 'rgba(255,205,150,0)');
    c.fillStyle = g; c.fillRect(0, 0, 64, 64);
  }
  // a crescent on the +x side of a circle of radius 100, for a rounded rim's highlight
  const arc = mk(256, 256); {
    const c = arc.getContext('2d');
    c.translate(128, 128); c.lineCap = 'round';
    for (let i = 0; i < 22; i++) {
      const t = i / 21;
      c.strokeStyle = 'rgba(255,236,204,0.07)'; c.lineWidth = 11 * (1 - t * 0.8); c.beginPath(); c.arc(0, 0, 100, -0.95 * (1 - t * 0.85), 0.95 * (1 - t * 0.85)); c.stroke();
    }
  }
  const red = mk(128, 128); {
    const c = red.getContext('2d');
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,120,60,0.9)'); g.addColorStop(0.2, 'rgba(255,60,24,0.5)'); g.addColorStop(0.55, 'rgba(230,34,12,0.15)'); g.addColorStop(1, 'rgba(200,20,6,0)');
    c.fillStyle = g; c.fillRect(0, 0, 128, 128);
  }
  softSet = { wide: { cv: wide, r: 40, half: wide.width / 2 }, mid: { cv: mid, r: 48, half: mid.width / 2 }, tight: { cv: tight, r: 56, half: tight.width / 2 }, shine, arc, red };
  return softSet;
}

// --- the goal slot ------------------------------------------------------------------
// Baked at the goal's ordinary width in one piece: a left end, a middle that can stretch, and a
// right end that carries the jewel lamp. top = the guest's goal, at the top of the paint frame.
const slotGeo = (P) => {
  const fw = P.fw, trim = fw * 0.2, L = Math.ceil(fw * 0.42), Rr = Math.ceil(fw * 1.12), hgt = Math.ceil(fw * 0.98), over = Math.ceil(2 * P.d);
  return { trim, L, Rr, hgt, over, w: Math.ceil(P.goalW) + L + Rr, h: hgt + over, cut: Math.ceil(fw * 0.5) };
};
function slotShape(P, top) {
  // local frame: x from the sprite's left, v from the bed's edge out into the rail
  const g = slotGeo(P), y = (v) => (top ? g.h - g.over - v : g.over + v);
  const rect = (c, x, v0, v1, w, r) => {
    const a = Math.min(y(v0), y(v1)), h = Math.abs(y(v1) - y(v0));
    c.beginPath(); c.moveTo(x + r, a); c.arcTo(x + w, a, x + w, a + h, r); c.arcTo(x + w, a + h, x, a + h, r); c.arcTo(x, a + h, x, a, r); c.arcTo(x, a, x + w, a, r); c.closePath(); c.fill();
  };
  return { g, y, rect, jx: g.L + P.goalW + g.trim + P.fw * 0.42, jv: P.fw * 0.5 };
}
function flatSlot(P, top) {
  const { g, y, rect, jx, jv } = slotShape(P, top), fw = P.fw, cv = mk(g.w, g.h), c = cv.getContext('2d');
  c.fillStyle = '#574733'; rect(c, 1, 0, g.hgt, g.w - 2, fw * 0.1);
  c.fillStyle = '#23100c'; rect(c, g.L, -g.over, g.hgt - g.trim, P.goalW, 0);
  c.fillStyle = 'rgba(94,26,20,0.6)'; rect(c, g.L, g.hgt * 0.5, g.hgt - g.trim, P.goalW, 0);
  c.fillStyle = '#4b0f0b'; c.beginPath(); c.arc(jx, y(jv), fw * 0.21, 0, TAU); c.fill();
  return Object.assign(cv, { geo: g, jx, jy: y(jv) });
}
function litSlot(P, top, room) {
  const { g, y, rect, jx, jv } = slotShape(P, top), fw = P.fw, d = P.d;
  const S = 2, make = (f) => { const cv = mk(g.w * S, g.h * S), c = cv.getContext('2d'); if (f) { c.fillStyle = f; c.fillRect(0, 0, cv.width, cv.height); } c.scale(S, S); return c; };
  const a = make(null), h = make(grey(H_BED)), m = make(mat(0.4)), b = make(grey(0.5)), n = make('#000');
  const all = (ca, ch, cm, fn) => { for (const [c, f] of [[a, ca], [h, ch], [m, cm]]) { if (f == null) continue; c.fillStyle = f; fn(c); } };
  // the trim plate, with a rounded edge
  for (let i = 0; i < 4; i++) all(i ? null : '#cdc7ba', grey(0.86 + i * 0.045), i ? null : mat(0.36, 1), (c) => rect(c, 1 + i * 0.4 * d, i * 0.4 * d, g.hgt - i * 0.4 * d, g.w - 2 - i * 0.8 * d, fw * 0.1));
  // brushing along it
  const r = rng(top ? 6 : 7);
  a.save(); a.globalCompositeOperation = 'source-atop';
  for (let i = 0; i < g.h * 3; i++) { const yy = r() * g.h; const v = r(); a.strokeStyle = v < 0.5 ? `rgba(70,60,48,${0.05 + r() * 0.12})` : `rgba(255,252,244,${0.05 + r() * 0.12})`; a.lineWidth = 0.5; a.beginPath(); const x = r() * g.w; a.moveTo(x, yy); a.lineTo(x + g.w * (0.1 + r() * 0.5), yy); a.stroke(); b.strokeStyle = v < 0.5 ? grey(0.35) : grey(0.65); b.lineWidth = 0.5; b.beginPath(); b.moveTo(x, yy); b.lineTo(x + g.w * 0.3, yy); b.stroke(); }
  a.restore();
  n.fillStyle = 'rgb(170,0,0)'; n.fillRect(0, 0, g.w, g.h);
  // the slot: rounded lip, then down to the felt
  const wv = g.hgt - g.trim;
  for (let i = 0; i < 4; i++) { h.fillStyle = grey([0.93, 0.84, 0.7, 0.02][i]); rect(h, g.L - (3 - i) * 0.35 * d, -g.over, wv + (3 - i) * 0.35 * d, P.goalW + (3 - i) * 0.7 * d, fw * 0.06); }
  a.fillStyle = '#34110d'; rect(a, g.L, -g.over, wv, P.goalW, fw * 0.05);
  m.fillStyle = mat(0.98); rect(m, g.L, -g.over, wv, P.goalW, fw * 0.05);
  n.fillStyle = '#000'; rect(n, g.L, -g.over, wv, P.goalW, 0);
  const felt = fbmCanvas(Math.ceil(P.goalW / 2), Math.ceil(wv / 2) + 2, { seed: 3, scale: 3, octaves: 3 });
  b.drawImage(felt, g.L, Math.min(y(0), y(wv)), P.goalW, wv); drop(felt);
  // ramp down from the bed: worn metal lip where the puck drops
  a.fillStyle = '#b9b2a2'; rect(a, g.L, -g.over, d * 1.2, P.goalW, 0); m.fillStyle = mat(0.35, 1); rect(m, g.L, -g.over, d * 1.2, P.goalW, 0); h.fillStyle = grey(H_BED); rect(h, g.L, -g.over, d * 1.2, P.goalW, 0);
  // screws in both ends, the jewel's bezel and the jewel
  const dot = (x, v, q, ca, hh, cm) => all(ca, hh, cm, (c) => { c.beginPath(); c.arc(x, y(v), q, 0, TAU); c.fill(); });
  for (const [x, v] of [[g.L * 0.5, fw * 0.24], [g.L * 0.5, fw * 0.74], [g.w - fw * 0.13, fw * 0.16], [g.w - fw * 0.13, fw * 0.82]]) {
    dot(x, v, fw * 0.095, '#2a2019', grey(0.92), mat(0.7)); dot(x, v, fw * 0.075, '#d8d2c4', grey(1), mat(0.28, 1));
    n.fillStyle = '#000'; n.beginPath(); n.arc(x, y(v), fw * 0.1, 0, TAU); n.fill();
    for (const [c, f] of [[a, '#1d1510'], [h, grey(0.86)]]) { c.save(); c.translate(x, y(v)); c.rotate(r() * 3); c.fillStyle = f; c.fillRect(-fw * 0.07, -fw * 0.016, fw * 0.14, fw * 0.032); c.restore(); }
  }
  n.fillStyle = '#000'; n.beginPath(); n.arc(jx, y(jv), fw * 0.33, 0, TAU); n.fill();
  b.fillStyle = grey(0.5); b.beginPath(); b.arc(jx, y(jv), fw * 0.33, 0, TAU); b.fill();
  dot(jx, jv, fw * 0.31, '#d9d3c6', grey(0.93), mat(0.14, 1)); dot(jx, jv, fw * 0.27, '#d9d3c6', grey(1), mat(0.14, 1)); dot(jx, jv, fw * 0.225, '#241009', grey(0.8), mat(0.5));
  a.fillStyle = '#6d0d08'; a.beginPath(); a.arc(jx, y(jv), fw * 0.205, 0, TAU); a.fill(); m.fillStyle = mat(0.1); m.beginPath(); m.arc(jx, y(jv), fw * 0.205, 0, TAU); m.fill();
  for (let i = 0; i <= 10; i++) { const t = 1 - i / 10; h.fillStyle = grey(0.82 + 0.18 * round(t)); h.beginPath(); h.arc(jx, y(jv), fw * 0.205 * Math.max(0.04, t), 0, TAU); h.fill(); }
  const ox = P.cx - P.goalW / 2 - g.L, oy = top ? P.y0 - g.hgt : P.y0 + P.T - g.over;
  const maps = { albedo: a.canvas, heightMap: h.canvas, material: m.canvas, bump: b.canvas, aniso: n.canvas };
  const cv = bakeLit({ ...room, ...maps, bumpPx: 0.5 * d, heightPx: P.hpx, alpha: true, supersample: 2, origin: [ox, oy, 0], ao: { radius: fw, strength: 1.3 } });
  for (const k in maps) drop(maps[k]);
  return cv && Object.assign(cv, { geo: g, jx, jy: y(jv) });
}

/** Steps that bake every piece into `out`. Any that fails leaves the flat one in place. */
export function pieceSteps(P, out) {
  const room = roomOf(P), steps = [];
  const y0 = P.y0, y1 = P.y0 + P.T, seamT = P.cy - P.G / 2, seamB = P.cy + P.G / 2;
  const span = { host: [seamB, y1], guest: [y0, seamT], all: P.solo ? [y0, y1] : P.role === 'host' ? [seamB, y1] : [y0, seamT] };
  const set = (kind, side, where, ny, put) => {
    const g = { nx: 2, ny, x0: P.x0 + P.U * 0.14, x1: P.x0 + P.U * 0.86, y0: 0, y1: 0, img: [], cs: 0 };
    const [a, b] = span[where], q = P.malletR * 1.2;
    g.y0 = a + q; g.y1 = b - q;
    let maps = null;
    steps.push(() => { maps = pieceMaps(kind, side, P); });
    for (let j = 0; j < ny; j++) for (let i = 0; i < 2; i++) steps.push(() => {
      if (!maps) return;
      const x = i ? g.x1 : g.x0, y = g.y0 + ((g.y1 - g.y0) * j) / (ny - 1), k = maps.size / 2;
      const cv = bakeLit({
        ...room, albedo: maps.albedo, heightMap: maps.heightMap, material: maps.material, bump: maps.bump, bumpPx: maps.bumpPx, heightPx: maps.hpx,
        alpha: true, supersample: 2, origin: [x - k, y - k, H_BED * P.hpx + maps.z], ao: { radius: maps.hpx * 1.2, strength: 1 },
      });
      if (!cv) { freeMaps(maps); maps = null; return; }
      g.img.push(cv); g.cs = cv.width / P.d;
      if (g.img.length === 2 * ny) { put(g); freeMaps(maps); maps = null; }
    });
  };
  set('puck', '', 'all', P.solo ? 3 : 2, (g) => { out.puck = g; });
  for (const side of ['host', 'guest']) {
    if (!P.solo && side !== P.role) { continue; }
    set('base', side, side, 2, (g) => { out[side] = { ...out[side], base: g }; });
    set('knob', side, side, 2, (g) => { out[side] = { ...out[side], knob: g }; });
  }
  for (const side of ['host', 'guest']) if (P.solo || side === P.role) steps.push(() => { out.slot[side] = litSlot(P, side === 'guest', room) || out.slot[side]; });
  return steps;
}

export function freePieces(s) {
  if (!s) return;
  for (const g of [s.puck, s.host.base, s.host.knob, s.guest.base, s.guest.knob]) g.img.forEach(drop);
  drop(s.slot.host); drop(s.slot.guest);
}

// --- drawing ---------------------------------------------------------------------------
/** A piece at x, y (CSS px), shaded as the blend of the baked spots around it. */
export function blend(c, g, x, y, k, d, A, ox, oy) {
  const sz = g.cs * k, X = x + ox - sz / 2, Y = y + oy - sz / 2;
  if (g.nx === 1) { c.globalAlpha = A; c.drawImage(g.img[0], X, Y, sz, sz); return; }
  const fx = clamp((x * d - g.x0) / (g.x1 - g.x0), 0, 1), fy = clamp((y * d - g.y0) / (g.y1 - g.y0), 0, 1) * (g.ny - 1);
  const j = Math.min(g.ny - 2, Math.floor(fy)), ty = fy - j;
  let sum = 0;
  for (let q = 0; q < 4; q++) {
    const w = (q & 1 ? fx : 1 - fx) * (q & 2 ? ty : 1 - ty);
    if (w < 0.004) continue;
    sum += w;
    c.globalAlpha = A * (w / sum);
    c.drawImage(g.img[(j + (q >> 1)) * 2 + (q & 1)], X, Y, sz, sz);
  }
}
const stamp = (c, s, x, y, r, a) => { const h = (s.half * r) / s.r; c.globalAlpha = a; c.drawImage(s.cv, x - h, y - h, 2 * h, 2 * h); };

/** What lights a spot: called once a layout, then read without making anything new. */
export function lightRig(P) {
  const lamps = lampsOf(P).slice(0, 3);
  const amb = 0.24;
  return {
    P, lamps, n: lamps.length, dx: [0, 0, 0], dy: [0, 0, 0], k: [0, 0, 0],
    at(x, y) { // CSS px
      const X = x * P.d, Y = y * P.d;
      let sum = amb;
      for (let i = 0; i < this.n; i++) { const L = lamps[i]; const e = lampAt(L, X, Y); this.k[i] = e; sum += e; this.dx[i] = (X - L.pos[0]) / L.pos[2]; this.dy[i] = (Y - L.pos[1]) / L.pos[2]; }
      for (let i = 0; i < this.n; i++) this.k[i] /= sum;
    },
  };
}

export function drawPuckShadow(c, s, rig, x, y, r, A) {
  rig.at(x, y);
  for (let i = 0; i < rig.n; i++) {
    const h = r * 0.42, a = Math.min(0.85, rig.k[i] * 1.25);
    stamp(c, i === 0 ? s.wide : s.mid, x + clamp(rig.dx[i] * h, -r, r), y + clamp(rig.dy[i] * h, -r, r), r * (i === 0 ? 1.02 : 1), A * a);
  }
  stamp(c, s.tight, x, y, r * 1.03, A * 0.6);
}

export function drawMallet(c, s, rig, side, x, y, R, k, A) {
  const P = rig.P, d = P.d, set = s[side];
  // the lean: every layer is pushed from the viewer's foot point by its height over the viewer's
  let px = (x - P.cx / d) / ((1.6 * P.U) / d), py = (y - P.cy / d) / ((1.6 * P.U) / d);
  const pl = Math.hypot(px, py), lim = 0.5;
  if (pl > lim) { px *= lim / pl; py *= lim / pl; }
  const bx = px * BASE_Z * R, by = py * BASE_Z * R, kx = px * KNOB_Z * R, ky = py * KNOB_Z * R;
  rig.at(x, y);
  // shadows on the bed: the base's, then the knob's further out, for each lamp
  for (let i = 0; i < rig.n; i++) {
    let lx = rig.dx[i], ly = rig.dy[i];
    const l = Math.hypot(lx, ly), m = l > 1.9 ? 1.9 / l : 1;
    lx *= m * R; ly *= m * R;
    const a = Math.min(0.8, rig.k[i] * 1.1);
    stamp(c, s.mid, x + lx * BASE_Z * 0.55, y + ly * BASE_Z * 0.55, R * 1.0, A * a * 0.62);
    stamp(c, s.mid, x + lx * BASE_Z, y + ly * BASE_Z, R * 0.98, A * a * 0.62);
    for (let q = 0; q < 3; q++) { const z = 0.52 + q * 0.24; stamp(c, s.wide, x + lx * z, y + ly * z, R * (q ? 0.5 : 0.4), A * a * 0.34); }
  }
  stamp(c, s.tight, x, y, R * 1.035, A * 0.62);
  // the skirt between foot and rim, seen on the side that faces the middle of the table
  c.globalAlpha = A; c.fillStyle = STEM[side][0];
  c.beginPath(); c.arc(x + bx * 0.4, y + by * 0.4, R * 0.95, 0, TAU); c.fill();
  blend(c, set.base, x, y, k, d, A, bx * 0.8, by * 0.8);
  // the knob's shadow in the dish
  for (let i = 0; i < 2; i++) {
    const l = Math.hypot(rig.dx[i], rig.dy[i]) || 1, m = Math.min(0.34, l * 0.4) / l;
    stamp(c, s.mid, x + bx + rig.dx[i] * m * R, y + by + rig.dy[i] * m * R, R * 0.4, A * Math.min(0.55, rig.k[i]));
  }
  // rim highlights, on the side of each lamp
  for (let i = 0; i < 2; i++) {
    const l = Math.hypot(rig.dx[i], rig.dy[i]);
    if (l < 0.05) continue;
    const w = R * 0.885 * 1.28;
    c.save(); c.translate(x + bx * 0.9, y + by * 0.9); c.rotate(Math.atan2(-rig.dy[i], -rig.dx[i]));
    c.globalAlpha = A * Math.min(0.75, rig.k[i] * 1.1) * Math.min(1, l * 2); c.drawImage(s.arc, -w, -w, 2 * w, 2 * w); c.restore();
  }
  // the stem, from the shade in the dish up into the light under the knob
  const st = NECK[side];
  c.globalAlpha = A;
  for (let i = 0; i < st.length; i++) {
    const q = i / (st.length - 1) * 0.86;
    c.fillStyle = st[i]; c.beginPath(); c.arc(x + bx + (kx - bx) * q, y + by + (ky - by) * q, R * (0.35 - 0.1 * q), 0, TAU); c.fill();
  }
  blend(c, set.knob, x, y, k, d, A, kx, ky);
  // the lamps in the knob's polish: they slide over the dome as the mallet moves
  const rk = R * KNOB_R;
  for (let i = 0; i < 2; i++) {
    let hx = -rig.dx[i], hy = -rig.dy[i];
    const l = Math.sqrt(hx * hx + hy * hy + 1);
    hx = (hx / l - px) * 0.62; hy = (hy / l - py) * 0.62;
    const hl = Math.hypot(hx, hy), m = hl > 0.72 ? 0.72 / hl : 1;
    const w = rk * (i ? 0.2 : 0.3), h = rk * (i ? 0.2 : 0.46);
    c.globalAlpha = A * (i ? 0.6 : 0.9) * Math.min(1, rig.k[i] * 2.4);
    c.drawImage(s.shine, x + kx + hx * m * rk - w, y + ky + hy * m * rk - h, 2 * w, 2 * h);
  }
  c.globalAlpha = 1;
}

/** The goal slot at world centre x (CSS px), w wide; glow 0..1 is the lamp's filament. */
export function drawSlot(c, sp, P, s, top, x, w, glow) {
  const g = sp.geo, d = P.d, L = g.L / d, Rr = g.Rr / d, cut = g.cut / d, h = g.h / d;
  const y = (top ? P.y0 - g.hgt : P.y0 + P.T - g.over) / d, x0 = x - w / 2 - L;
  const q = g.cut + g.L, full = L + w + Rr;
  c.globalAlpha = 1;
  if (Math.abs(w * d - P.goalW) < 0.75) c.drawImage(sp, x0, y, g.w / d, h);
  else {
    const e = L + cut, f = Rr + cut;
    c.drawImage(sp, 0, 0, q, g.h, x0, y, e, h);
    c.drawImage(sp, q, 0, g.w - q - g.Rr - g.cut, g.h, x0 + e - 0.3, y, full - e - f + 0.6, h);
    c.drawImage(sp, g.w - g.Rr - g.cut, 0, g.Rr + g.cut, g.h, x0 + full - f, y, f, h);
  }
  if (glow > 0.004) {
    const jx = x + w / 2 + (sp.jx - g.L - P.goalW) / d, jy = y + sp.jy / d, fw = P.fw / d;
    c.globalCompositeOperation = 'lighter';
    c.globalAlpha = Math.min(1, glow); let r = fw * 0.75; c.drawImage(s.red, jx - r, jy - r, 2 * r, 2 * r);
    c.globalAlpha = 0.75 * glow; r = fw * 3.6; c.drawImage(s.red, jx - r, jy - r, 2 * r, 2 * r);
    c.globalAlpha = 0.35 * glow; c.drawImage(s.red, jx - fw * 9, jy - fw * 1.8, fw * 18, fw * 3.6);
    c.globalAlpha = Math.min(1, glow * 1.2); r = fw * 0.2; c.drawImage(s.shine, jx - r, jy - r, 2 * r, 2 * r);
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = 1;
  }
}
