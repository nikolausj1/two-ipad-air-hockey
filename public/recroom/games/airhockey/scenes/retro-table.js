// Air Hockey scene "Retro": the table itself, painted as flat maps and lit once by bake.js.
//
// Everything is in the "paint frame": device pixels with the world's own directions (x right, y from
// the guest's goal to the host's), on every screen. The guest's picture is turned 180 degrees when it is
// shown, so the art, the lamps and the shadows are one table on two iPads.

import { rng, fbmCanvas, perforation, woodGrainMaps, brushedMetal, scratches } from './paint.js';
import { display, displayWidth, spaced, SANS } from './retro-type.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export const mk = (w, h) => {
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.ceil(w));
  cv.height = Math.max(1, Math.ceil(h));
  return cv;
};
export const drop = (cv) => { if (cv) { cv.width = 0; cv.height = 0; } };
export const grey = (v) => { const g = Math.round(clamp(v, 0, 1) * 255); return `rgb(${g},${g},${g})`; };
export const mat = (r, m = 0, e = 0) => `rgb(${Math.round(r * 255)},${Math.round(m * 255)},${Math.round(e * 255)})`;

// Heights, as parts of P.hpx: the bed, the aluminium strip, the walnut, the apron below it.
export const H_BED = 0.2, H_ALU = 0.8, H_APRON = 0.42;
const ALU = 0.31; // the strip's share of the frame's width

const INK_RED = '#a5321f', INK_NAVY = '#26304f';
const STRIPES = ['#c9601f', '#d6a02e', '#6a3a20']; // orange, mustard, brown

/** The paint frame for a view's layout. Lengths in device px unless they end in `c` (CSS px). */
export function frameOf(api) {
  const d = api.dpr, turned = api.kx < 0;
  const w = Math.round(api.screenW * d), h = Math.round(api.screenH * d);
  const bottom = 2 * api.H + api.G;
  const s = api.scale * d;
  const P = {
    d, turned, w, h, s, bottom,
    x0: (turned ? api.screenW - api.X0 : api.X0) * d,
    y0: (turned ? api.screenH - api.Y0 : api.Y0) * d,
    U: api.W * s, T: bottom * s, fw: api.fw * d, ri: api.ri * d,
    G: api.G * s, solo: api.solo, pass: api.players === 'pass', role: api.role, u: api.u * d,
    goalW: api.goalW0 * s, puckR: api.puckR * s,
  };
  P.cx = P.x0 + P.U / 2;
  P.cy = P.y0 + P.T / 2;
  P.hpx = P.fw * 1.45;
  P.room = api.hasLetterbox;
  // how far the walnut apron goes on beyond the frame
  P.ap = P.room ? Math.min(P.fw * 1.5, 40 * d) : 0;
  return P;
}
/** Everything the picture depends on. keyOf(P, true) leaves out the seam gap. */
export function keyOf(P, noGap) {
  return [P.w, P.h, P.d, P.role + (P.pass ? 'p' : ''), P.s.toFixed(4), P.fw.toFixed(2), P.U.toFixed(1), noGap ? '' : P.T.toFixed(1), noGap ? '' : P.y0.toFixed(1)].join('|');
}

/** The whole table's outline grown by d px, as a subpath. */
export function ring(c, P, d) {
  const x = P.x0 - d, y = P.y0 - d, w = P.U + 2 * d, h = P.T + 2 * d, r = Math.max(0, P.ri + d);
  c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
function box(c, x, y, w, h, r) {
  c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}

// --- the lamps ------------------------------------------------------------------
// A billiard lamp hangs over the middle of the table: the pool of light, and the warm rectangle
// the laminate mirrors. A floor lamp stands beyond the guest's left corner and throws the long
// rail shadows. A sconce on the far wall, by the host's end, is as strong, so that neither player has the dull half.
export function lampsOf(P) {
  const U = P.U, half = P.T / 2;
  const z = 0.8 * U;
  return [
    { type: 'rect', pos: [P.cx + 0.05 * U, P.cy - 0.03 * U, z], halfW: 0.095 * U, halfH: 0.25 * U, rot: 0.05, color: [1, 0.85, 0.64], intensity: P.solo ? 0.74 : 0.8, specular: 0.5 },
    { type: 'point', pos: [P.x0 - 0.6 * U, P.cy - 0.62 * half, 0.72 * U], radius: 0.1 * U, color: [1, 0.81, 0.58], intensity: 1.75, specular: 0.5 },
    { type: 'point', pos: [P.x0 + 1.6 * U, P.cy + (P.solo ? 0.68 : 0.6) * half, 0.7 * U], radius: 0.08 * U, color: [1, 0.8, 0.57], intensity: 2.0, specular: 0.55 },
  ];
}
/** How strongly lamp L lights a flat spot at x, y (paint px), on the same scale for all lamps. */
export function lampAt(L, x, y) {
  const dx = x - L.pos[0], dy = y - L.pos[1], z = L.pos[2], d2 = dx * dx + dy * dy + z * z;
  const c = (z * z) / d2;
  return L.intensity * (L.type === 'rect' ? c * c : c * Math.sqrt(c));
}

let ceilingCv = null;
function ceiling() {
  if (ceilingCv) return ceilingCv;
  const cv = mk(512, 512), c = cv.getContext('2d');
  c.fillStyle = '#4e3f34'; c.fillRect(0, 0, 512, 512);
  // tongue-and-groove boards and two beams
  const r = rng(12);
  for (let x = 0; x < 512; x += 16) {
    c.fillStyle = `rgba(${205 + r() * 45},${168 + r() * 40},142,${0.12 + r() * 0.24})`; c.fillRect(x, 0, 15, 512);
    c.fillStyle = 'rgba(8,4,1,0.7)'; c.fillRect(x + 14, 0, 2, 512);
  }
  c.fillStyle = 'rgba(14,7,3,0.85)'; c.fillRect(0, 120, 512, 34); c.fillRect(0, 350, 512, 34);
  let g = c.createRadialGradient(256, 256, 20, 256, 256, 300);
  g.addColorStop(0, 'rgba(255,212,170,0.45)'); g.addColorStop(0.45, 'rgba(160,116,88,0.12)'); g.addColorStop(1, 'rgba(0,0,0,0.35)');
  c.fillStyle = g; c.fillRect(0, 0, 512, 512);
  for (const [x, y, rad, a] of [[40, 90, 130, 0.9], [480, 410, 130, 0.8], [430, 40, 80, 0.5], [90, 450, 80, 0.5]]) {
    g = c.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, `rgba(255,228,188,${a})`); g.addColorStop(1, 'rgba(255,205,150,0)');
    c.fillStyle = g; c.fillRect(0, 0, 512, 512);
  }
  ceilingCv = cv;
  return cv;
}

/** The room, for bakeLit: the same for the table and for every sprite. */
export function roomOf(P) {
  const U = P.U, h = P.T / 2 + 1.5 * U;
  return {
    lights: lampsOf(P),
    eye: [P.cx, P.cy, 1.9 * U],
    env: { canvas: ceiling(), rect: [P.cx - 2 * U, P.cy - h, P.cx + 2 * U, P.cy + h], z: 2 * U, gain: 1.7 },
    ambient: { color: [1, 0.8, 0.6], intensity: 0.2 },
    exposure: 1.12,
  };
}

// --- the printing ---------------------------------------------------------------
/** The view's mode card ("Classic, first to 7"): its height, and how far from the seam's edge it may
 * reach (CSS px). retro.js moves the card to where this leaves room for it. */
export function modeCard(u, solo, pass) {
  const h = Math.max(12, 15 * u) * 1.9;
  return { h, band: solo ? (pass ? h + 1 : h / 2) : h + 4 };
}
// Where the mark goes: as large as fits inside the circle on a player's side, clear of the card.
function markFit(P, inner) {
  const top = P.G / 2 + modeCard(P.u / P.d, P.solo, P.pass).band * P.d + 0.011 * P.U;
  for (let lh = 0.034 * P.U; ; lh *= 0.95) {
    const half = displayWidth('REC ROOM', lh, 0.7) / 2, my = Math.max(top + lh * 0.5, P.solo ? inner * 0.36 : 0), pad = 0.008 * P.U;
    const fits = Math.hypot(half, my + lh * 0.5) < inner - pad && Math.hypot(half * 0.86, my + lh * 1.33) < inner - pad;
    if (fits) return { lh, my };
    if (lh < 0.021 * P.U) return null; // a small phone with a wide gap: no room for it
  }
}
// Two inks for the rink's lines, three more for the stripes. Used by the stand-in too.
function printArt(c, P) {
  const { cx, cy, U } = P;
  const lw = Math.max(1.6 * P.d, 0.0058 * U);
  const yT = P.y0, yB = P.y0 + P.T;
  const slip = 0.0011 * U; // the navy screen sat a hair to one side
  c.lineCap = 'butt';

  // the stripes: in from one rail, round the centre circle, and out at the other (point symmetric)
  const sw = 0.0125 * U, gap = 0.0035 * U, R0 = 0.18 * U;
  STRIPES.forEach((col, i) => {
    const R = R0 + sw * 0.5 + (sw + gap) * (1 - i);
    c.strokeStyle = col; c.lineWidth = sw;
    c.beginPath(); c.arc(cx, cy, R, 0, TAU);
    c.moveTo(P.x0, cy + R); c.lineTo(cx, cy + R);
    c.moveTo(P.x0 + U, cy - R); c.lineTo(cx, cy - R);
    c.stroke();
  });

  // red: centre line, goal arcs, face-off dots
  const Rg = P.goalW * 0.78;
  c.strokeStyle = c.fillStyle = INK_RED;
  const inner = R0 - sw - gap * 1.5;
  c.lineWidth = lw * 1.5;
  c.beginPath();
  c.moveTo(P.x0, cy); c.lineTo(cx - inner, cy); c.moveTo(cx + inner, cy); c.lineTo(P.x0 + U, cy);
  c.stroke();
  c.lineWidth = lw * 1.25;
  for (const [y, a] of [[yT, 0], [yB, Math.PI]]) { c.beginPath(); c.arc(cx, y, Rg, a, a + Math.PI); c.stroke(); }
  const spotY = [yT + (P.T - P.G) / 4, yB - (P.T - P.G) / 4];
  for (const y of spotY) for (const f of [0.2, 0.8]) { c.beginPath(); c.arc(P.x0 + U * f, y, 0.0085 * U, 0, TAU); c.fill(); }

  c.save();
  c.translate(slip, slip * 0.7);
  c.strokeStyle = c.fillStyle = INK_NAVY;
  c.lineWidth = lw * 0.62;
  for (const [y, a] of [[yT, 0], [yB, Math.PI]]) { c.beginPath(); c.arc(cx, y, Rg - lw * 2.1, a, a + Math.PI); c.stroke(); }
  for (const y of spotY) {
    for (const f of [0.2, 0.8]) { c.beginPath(); c.arc(P.x0 + U * f, y, 0.034 * U, 0, TAU); c.stroke(); }
    c.beginPath(); c.arc(cx, y, P.puckR * 2.1, 0, TAU); c.stroke();
    c.beginPath(); c.arc(cx, y, 0.006 * U, 0, TAU); c.fill();
  }
  // the mark, once for each player, inside the circle on their own side of the line
  const mark = markFit(P, inner), { lh, my } = mark || { lh: 0, my: 0 };
  for (const turn of [0, Math.PI]) {
    c.save();
    c.translate(cx, cy); c.rotate(turn);
    if (mark) display(c, 'REC ROOM', 0, my, lh, INK_NAVY, 2.35, 0.7);
    const w = mark ? displayWidth('REC ROOM', lh, 0.7) : 0;
    if (mark) STRIPES.forEach((col, i) => { c.fillStyle = col; c.fillRect(-w * (0.5 - i * 0.07), my + lh * (0.72 + i * 0.22), w * (1 - i * 0.14), lh * 0.14); });
    // small caps under the goal arc, at each player's end
    c.fillStyle = INK_NAVY;
    c.font = `600 ${0.0125 * U}px ${SANS}`;
    spaced(c, 'DELUXE AIR CUSHION HOCKEY', 0, P.T / 2 - Rg - 0.026 * U, 0.0042 * U);
    c.restore();
  }
  // the maker's notice down the long rails, one way up as on any real table
  c.font = `600 ${0.0112 * U}px ${SANS}`;
  c.fillStyle = INK_NAVY;
  for (const [sx, sy, a] of [[P.x0 + U - 0.03 * U, cy + P.T * 0.22, -Math.PI / 2], [P.x0 + 0.03 * U, cy - P.T * 0.22, Math.PI / 2]]) {
    c.save(); c.translate(sx, sy); c.rotate(a);
    spaced(c, 'REC ROOM TABLE NO. 72   \u2022   KEEP SURFACE CLEAN AND DRY   \u2022   NO DRINKS ON THE RAIL', 0, 0, 0.0034 * U);
    c.restore();
  }
  c.restore();
}

// --- the stand-in ------------------------------------------------------------------
const toLin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toSrgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const film = (x) => (x < 0.62 ? x : 0.62 + 0.38 * (1 - Math.exp(-(x - 0.62) / 0.38))); // bake.js's tone curve
const BED = [0.815, 0.775, 0.67].map(toLin); // the melamine, yellowed

/**
 * The lamps' light over the whole screen as a small picture, by the same sums the bake makes.
 * 'bed': the lit melamine itself. 'mul': what to multiply an unlit picture by.
 */
function lightPicture(P, kind) {
  const n = 40, m = Math.max(8, Math.round((n * P.h) / P.w)), cv = mk(n, m), c = cv.getContext('2d'), im = c.createImageData(n, m), q = im.data;
  const Ls = lampsOf(P), room = roomOf(P), am = room.ambient, gx = Ls[0].pos[0], gy = Ls[0].pos[1], gs = 0.3 * P.U, out = [0, 0, 0];
  for (let j = 0, k = 0; j < m; j++) for (let i = 0; i < n; i++, k += 4) {
    const x = ((i + 0.5) / n) * P.w, y = ((j + 0.5) / m) * P.h;
    const e = Ls.map((L) => lampAt(L, x, y));
    const glare = 0.05 * Math.exp(-(((x - gx) / gs) ** 2) - ((y - gy) / (gs * 1.6)) ** 2) + 0.012;
    let top = 1;
    for (let r = 0; r < 3; r++) {
      let l = am.color[r] * am.intensity;
      for (let t = 0; t < e.length; t++) l += e[t] * Ls[t].color[r];
      out[r] = toSrgb(film(room.exposure * (BED[r] * l + glare * Ls[0].color[r])));
      if (kind === 'mul') { out[r] /= toSrgb(BED[r]); top = Math.max(top, out[r]); } // cannot brighten: keep the lamp's colour
    }
    for (let r = 0; r < 3; r++) q[k + r] = 255 * (kind === 'mul' ? Math.min(out[r] / top, [1, 0.95, 0.85][r]) : out[r]);
    q[k + 3] = 255;
  }
  c.putImageData(im, 0, 0);
  return cv;
}
function railShade(c, P) {
  c.save();
  c.beginPath(); ring(c, P, 0); c.clip();
  const w = P.fw * 1.5;
  for (const [x, y, x1, y1, a] of [[P.x0, 0, P.x0 + w, 0, 0.5], [0, P.y0, 0, P.y0 + w, 0.24], [P.x0 + P.U, 0, P.x0 + P.U - w, 0, 0.42], [0, P.y0 + P.T, 0, P.y0 + P.T - w, 0.24]]) {
    const g = c.createLinearGradient(x, y, x1, y1);
    g.addColorStop(0, `rgba(48,34,14,${a})`); g.addColorStop(0.45, `rgba(48,34,14,${a * 0.6})`); g.addColorStop(1, 'rgba(48,34,14,0)');
    c.fillStyle = g; c.fillRect(0, 0, P.w, P.h);
  }
  c.restore();
}
/** Light for a flat picture: the pool, the rails' shadows. For a device that cannot bake. */
export function flatLight(c, P) {
  const l = lightPicture(P, 'mul');
  c.save();
  c.globalCompositeOperation = 'multiply'; c.imageSmoothingQuality = 'high';
  c.drawImage(l, 0, 0, P.w, P.h);
  c.restore();
  drop(l);
  railShade(c, P);
}

/** The table in a few milliseconds: the finished one out of focus. Its light, its colours, no detail. */
export function paintStandIn(P) {
  const cv = mk(P.w, P.h), c = cv.getContext('2d'), { fw, x0, y0, U, T, d } = P, F = fw + P.ap;
  c.imageSmoothingQuality = 'high';
  c.fillStyle = P.room ? '#4a2614' : '#1c110a'; c.fillRect(0, 0, P.w, P.h);
  if (P.room) for (let i = 0; i < 12; i++) { c.strokeStyle = 'rgba(20,14,11,0.13)'; c.lineWidth = F * 6.5 * Math.pow((i + 1) / 12, 1.5); c.beginPath(); ring(c, P, F); c.stroke(); }
  const lay = (q, col) => { c.fillStyle = col; c.beginPath(); ring(c, P, q); c.fill(); };
  const line = (q, col, w) => { c.strokeStyle = col; c.lineWidth = w; c.beginPath(); ring(c, P, q); c.stroke(); };
  if (P.ap) { lay(F, '#5e3a26'); line(F, 'rgba(20,9,4,0.6)', fw * 0.2); line(fw, '#1d100a', fw * 0.09); }
  lay(fw, '#593622');
  // a hint of grain: long soft streaks down each board
  const r = rng(91);
  for (const [col, n] of [['rgba(24,10,4,0.4)', 40], ['rgba(190,126,82,0.2)', 24]]) {
    c.strokeStyle = col; c.lineWidth = Math.max(1, 0.055 * fw); c.beginPath();
    for (let i = 0; i < n * 4; i++) {
      const t = fw * 0.4 + r() * (F - fw * 0.45), a = r(), l = 0.08 + r() * 0.3, k = i & 3;
      if (k < 2) { const x = k ? x0 + U + t : x0 - t; c.moveTo(x, y0 + a * T); c.lineTo(x + (r() - 0.5) * fw * 0.1, y0 + (a + l) * T); }
      else { const y = k === 2 ? y0 - t : y0 + T + t; c.moveTo(x0 + a * U * 0.8, y); c.lineTo(x0 + (a * 0.8 + l * 0.6) * U, y); }
    }
    c.stroke();
  }
  line(fw * 0.86, 'rgba(20,9,4,0.4)', fw * 0.1);
  lay(fw * (ALU + 0.03), '#24170f');
  lay(fw * ALU, '#62553f');
  line(fw * 0.16, 'rgba(206,192,160,0.38)', fw * 0.09);
  line(0, 'rgba(40,28,16,0.8)', fw * 0.06);
  // the corner brackets
  const L = fw * 3;
  c.save(); c.beginPath();
  for (const [px, py] of [[x0 - fw, y0 - fw], [x0 + U + fw - L, y0 - fw], [x0 - fw, y0 + T + fw - L], [x0 + U + fw - L, y0 + T + fw - L]]) c.rect(px, py, L, L);
  c.clip();
  line(fw * 0.69, '#1f150d', fw * 0.74); line(fw * 0.69, '#574733', fw * 0.6);
  c.restore();
  // the bed, lit; the print on it, worn
  const bed = lightPicture(P, 'bed');
  c.save();
  c.beginPath(); ring(c, P, 0); c.clip();
  c.drawImage(bed, 0, 0, P.w, P.h);
  c.globalAlpha = 0.68;
  printArt(c, P);
  c.restore();
  drop(bed);
  holes(c, P, 1.25, '#1b120b');
  railShade(c, P);
  return cv;
}

function holes(c, P, k, col, o) {
  const pitch = 0.0365 * P.U, r = Math.max(0.85 * P.d, 0.0016 * P.U), m = 0.022 * P.U;
  perforation(c, [P.x0 + m, P.y0 + m, P.U - 2 * m, P.T - 2 * m], pitch, r * k, col, { stagger: false, ...o });
}

// --- the maps ----------------------------------------------------------------------
// each(M, fn): the same shape cut out of every map. A new part must reset all of them.
const clipAll = (M, path, rule) => { for (const c of M.all) { c.save(); c.beginPath(); path(c); c.clip(rule || 'nonzero'); } };
const freeAll = (M) => { for (const c of M.all) c.restore(); };

/** A tile of ragged specks, black on clear. Its own noise: reading a canvas back would wait for the GPU. */
function speckle(n) {
  const cv = mk(n, n), c = cv.getContext('2d'), im = c.createImageData(n, n), q = im.data, r = rng(8), sum = new Float32Array(n * n);
  for (let o = 0, cells = 27, amp = 0.5; o < 4; o++, cells *= 2, amp *= 0.5) {
    const g = new Float32Array(cells * cells); for (let i = 0; i < g.length; i++) g[i] = r();
    for (let y = 0, k = 0; y < n; y++) {
      const v = (y / n) * cells, y0 = Math.floor(v), fy = v - y0, sy = fy * fy * (3 - 2 * fy), a = y0 * cells, b = ((y0 + 1) % cells) * cells;
      for (let x = 0; x < n; x++, k++) {
        const u = (x / n) * cells, x0 = Math.floor(u), fx = u - x0, sx = fx * fx * (3 - 2 * fx), x1 = (x0 + 1) % cells;
        const t = g[a + x0] + (g[a + x1] - g[a + x0]) * sx, w = g[b + x0] + (g[b + x1] - g[b + x0]) * sx;
        sum[k] += amp * (t + (w - t) * sy);
      }
    }
  }
  for (let i = 0; i < sum.length; i++) q[i * 4 + 3] = 255 * clamp(((sum[i] / 0.9375 - 0.5) * 3.2 + 0.5 - 0.62) * 2.6 + (r() < 0.05 ? 0.35 : 0), 0, 1);
  c.putImageData(im, 0, 0);
  return cv;
}

/** A grey roughness picture times red (and no metal), ready to be a material. */
function toMaterial(pic) {
  const cv = mk(pic.width, pic.height), k = cv.getContext('2d');
  k.drawImage(pic, 0, 0);
  k.globalCompositeOperation = 'multiply'; k.fillStyle = '#f00'; k.fillRect(0, 0, cv.width, cv.height);
  return cv;
}

// Two steps: the grain (made a third shorter than the board and drawn out to its length, which is how
// grain runs anyway), then its place in the maps.
function boardGrain(P, w, h, o) {
  const k = 0.7, vert = o.dir === 'y';
  return woodGrainMaps(vert ? w : w * k, vert ? h * k : h, { species: 'walnut', scale: P.d * 0.62, cut: 0.35, gloss: 0.72, contrast: 1.12, ...o });
}
function board(M, wd, x, y, w, h, tint) {
  const rough = toMaterial(wd.rough);
  M.a.drawImage(wd.color, x, y, w, h);
  if (tint) { M.a.save(); M.a.globalCompositeOperation = 'multiply'; M.a.fillStyle = tint; M.a.fillRect(x, y, w, h); M.a.restore(); }
  M.m.drawImage(rough, x, y, w, h);
  M.b.drawImage(wd.bump, x, y, w, h);
  M.n.fillStyle = '#000'; M.n.fillRect(x, y, w, h);
  drop(wd.color); drop(wd.bump); drop(wd.rough); drop(rough);
}

function screw(M, P, x, y, r, rot, h0, tone = '#cfcabd') {
  const { a, h, m, b, n } = M;
  const disc = (c, rr, col) => { c.fillStyle = col; c.beginPath(); c.arc(x, y, rr, 0, TAU); c.fill(); };
  disc(h, r * 1.22, grey(h0 - 0.06));
  for (let i = 0; i <= 8; i++) disc(h, r * (1 - i * 0.1), grey(h0 - 0.02 + 0.05 * Math.sqrt(1 - (1 - i / 8) ** 2)));
  disc(a, r * 1.22, '#2a2019'); disc(a, r, tone);
  disc(m, r * 1.22, mat(0.7)); disc(m, r, mat(0.3, 1));
  disc(b, r * 1.22, grey(0.5)); disc(n, r * 1.3, '#000');
  for (const [c, col] of [[h, grey(h0 - 0.12)], [a, '#1d1510'], [m, mat(0.8)]]) {
    c.save(); c.translate(x, y); c.rotate(rot); c.fillStyle = col;
    c.fillRect(-r * 0.92, -r * 0.17, r * 1.84, r * 0.34); c.restore();
  }
}

/**
 * The work, as a list of small steps. Each is called once, in order; `out.maps` holds the maps after
 * the last one, ready for bakeLit.
 */
export function mapSteps(P, out) {
  const { w, h: hh, d, fw, U, T, x0, y0, cx, cy } = P;
  const M = {};
  const steps = [];
  const add = (fn) => steps.push(fn);
  const ap = P.ap, F = fw + ap;
  const x1 = x0 + U, y1 = y0 + T;
  // which of the four sides are on this screen
  const topOn = y0 > -F, botOn = y1 < hh + F;
  const deep = fw * 0.45;

  add(() => {
    const layer = (fill) => { const cv = mk(w, hh), c = cv.getContext('2d'); c.fillStyle = fill; c.fillRect(0, 0, w, hh); return c; };
    M.a = layer('#2a1509'); M.h = layer('#000'); M.m = layer(mat(0.95)); M.b = layer(grey(0.5)); M.n = layer('#000');
    M.all = [M.a, M.h, M.m, M.b, M.n];
    out.free = () => { for (const c of M.all) drop(c.canvas); drop(M.p && M.p.canvas); };
  });

  // the carpet, a long way down: painted small and stretched, which is also what puts it out of focus
  let shag = null;
  if (P.room) add(() => {
    const k = 2.5 * d, cw = Math.ceil(w / k), ch = Math.ceil(hh / k);
    const cv = mk(cw, ch), c = cv.getContext('2d');
    c.fillStyle = '#7b3d17'; c.fillRect(0, 0, cw, ch);
    const r = rng(31), pal = ['#a1541f', '#8a4419', '#5e2c10', '#b8682a', '#6d3513', '#3f1d0b', '#c47c38'];
    c.lineCap = 'round';
    const nn = Math.min(26000, (cw * ch) / 5);
    for (let i = 0; i < nn; i++) {
      const x = r() * cw, y = r() * ch, a = r() * TAU, l = 2.5 + r() * 6;
      c.globalAlpha = 0.5 + 0.5 * r(); c.strokeStyle = pal[(r() * pal.length) | 0]; c.lineWidth = 0.9 + r() * 1.5;
      c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + Math.cos(a) * l, y + Math.sin(a) * l, x + Math.cos(a + 0.8) * l * 1.4, y + Math.sin(a + 0.8) * l * 1.4); c.stroke();
    }
    shag = cv;
  });
  if (P.room) add(() => {
    // out of focus by way of a smaller copy (blurCanvas reads its picture back, and that waits for the GPU)
    const cv = shag, soft = mk(cv.width / 2, cv.height / 2), sc = soft.getContext('2d');
    sc.imageSmoothingQuality = 'high'; sc.drawImage(cv, 0, 0, soft.width, soft.height);
    M.a.imageSmoothingQuality = 'high';
    M.a.drawImage(soft, 0, 0, w, hh);
    // far below the lamps, and the table stands between: dark near its foot
    M.a.fillStyle = 'rgba(22,9,3,0.5)'; M.a.fillRect(0, 0, w, hh);
    for (let i = 0; i < 44; i++) {
      M.a.strokeStyle = 'rgba(12,5,2,0.045)'; M.a.lineWidth = F * 6.5 * Math.pow((i + 1) / 44, 1.5); M.a.beginPath(); ring(M.a, P, F); M.a.stroke();
    }
    drop(cv); drop(soft);
  });

  // boards: each side in two parts, the apron and the rail. mitre = the half planes at the corners
  const side = (k) => (c) => { // 0 left, 1 right, 2 top, 3 bottom
    const X0 = x0 - F, X1 = x1 + F, Y0 = y0 - F, Y1 = y1 + F, q = F + deep;
    if (k === 0) { c.moveTo(X0, Y0); c.lineTo(X0 + q, Y0 + q); c.lineTo(X0 + q, Y1 - q); c.lineTo(X0, Y1); }
    else if (k === 1) { c.moveTo(X1, Y0); c.lineTo(X1 - q, Y0 + q); c.lineTo(X1 - q, Y1 - q); c.lineTo(X1, Y1); }
    else if (k === 2) { c.moveTo(X0, Y0); c.lineTo(X1, Y0); c.lineTo(X1 - q, Y0 + q); c.lineTo(X0 + q, Y0 + q); }
    else { c.moveTo(X0, Y1); c.lineTo(X1, Y1); c.lineTo(X1 - q, Y1 - q); c.lineTo(X0 + q, Y1 - q); }
    c.closePath();
  };
  const vis = (v, lo, hi) => clamp(Math.floor(v), lo, hi);
  for (let k = 0; k < 4; k++) {
    if ((k === 2 && !topOn) || (k === 3 && !botOn)) continue;
    const vert = k < 2;
    const from = vert ? vis(y0 - F, 0, hh) : vis(x0 - F, 0, w), to = vert ? vis(y1 + F + 1, 0, hh) : vis(x1 + F + 1, 0, w);
    const parts = ap ? [[fw, F, 40, '#d2b9a4'], [-deep, fw, 60, null]] : [[-deep, fw, 60, null]];
    for (const [a0, a1, sd, tint] of parts) {
      const th = Math.ceil(a1 - a0) + 1, len = to - from;
      const at = Math.floor(k === 0 ? x0 - a1 : k === 1 ? x1 + a0 : k === 2 ? y0 - a1 : y1 + a0);
      let wd = null;
      add(() => { wd = boardGrain(P, vert ? th : len, vert ? len : th, { seed: sd + k * 7, dir: vert ? 'y' : 'x' }); });
      add(() => {
        clipAll(M, (c) => ring(c, P, a1));
        clipAll(M, side(k));
        if (vert) board(M, wd, at, from, th, len, tint); else board(M, wd, from, at, len, th, tint);
        freeAll(M); freeAll(M);
      });
    }
  }

  // heights of the frame: strokes from the outside in
  add(() => {
    const { h, a } = M;
    const prof = (t) => { // t in frame widths from the bed's edge
      if (t > 1) { // apron
        const e = (F / fw - t) / 0.3;
        return e < 1 ? H_APRON * (0.45 + 0.55 * Math.sqrt(Math.max(0, 1 - (1 - e) ** 2))) : H_APRON;
      }
      if (t > 0.84) return 0.62 + 0.38 * Math.sqrt(Math.max(0, 1 - ((t - 0.84) / 0.16) ** 2));
      if (t > 0.5) return 1;
      if (t > ALU + 0.035) return 0.78 + 0.22 * Math.sqrt(Math.max(0, 1 - ((0.5 - t) / (0.5 - ALU - 0.035)) ** 2));
      if (t > ALU) return 0.66;
      if (t > 0.07) return H_ALU;
      return 0.52 + (H_ALU - 0.52) * Math.sqrt(Math.max(0, 1 - ((0.07 - t) / 0.07) ** 2));
    };
    const st = 0.45;
    h.fillStyle = grey(H_BED); h.beginPath(); ring(h, P, 0); h.fill();
    for (let q = F; q > 0; q -= st) {
      h.strokeStyle = grey(prof(q / fw)); h.lineWidth = st * 2.6; h.beginPath(); ring(h, P, q - st); h.stroke();
    }
    h.fillStyle = grey(H_BED); h.beginPath(); ring(h, P, 0); h.fill();
    // years of hands: the varnish is thin and pale along the inner edge, dirt sits in the joints
    a.strokeStyle = 'rgba(214,160,104,0.16)'; a.lineWidth = fw * 0.12; a.beginPath(); ring(a, P, fw * 0.43); a.stroke();
    a.strokeStyle = 'rgba(12,6,3,0.75)'; a.lineWidth = Math.max(1, fw * 0.045); a.beginPath(); ring(a, P, fw * (ALU + 0.015)); a.stroke();
    if (ap) { a.strokeStyle = 'rgba(12,6,3,0.6)'; a.lineWidth = fw * 0.07; a.beginPath(); ring(a, P, fw * 1.01); a.stroke(); }
    // mitres
    for (const c of [a, h]) { c.save(); c.beginPath(); c.rect(0, 0, w, hh); ring(c, P, fw); c.clip('evenodd'); }
    for (const [px, py, sx, sy] of [[x0 - F, y0 - F, 1, 1], [x1 + F, y0 - F, -1, 1], [x0 - F, y1 + F, 1, -1], [x1 + F, y1 + F, -1, -1]]) {
      for (const [c, col, lw] of [[a, 'rgba(10,5,2,0.8)', 0.7], [h, grey(0.38), 0.6]]) {
        c.strokeStyle = col; c.lineWidth = lw * d; c.beginPath(); c.moveTo(px, py); c.lineTo(px + sx * F * 1.2, py + sy * F * 1.2); c.stroke();
      }
    }
    a.restore(); h.restore();
    // dents, a few long knocks, one cigarette burn
    const r = rng(77);
    const len = T / U;
    for (let i = 0; i < Math.round(26 * len); i++) {
      const v = y0 + r() * T, t = 0.45 + r() * 0.45, right = r() < 0.5, x = right ? x1 + t * fw : x0 - t * fw;
      const rx = (0.02 + r() * 0.05) * fw, ry = rx * (0.8 + r() * 2.4), rot = r() * 3;
      h.fillStyle = grey(0.93); h.beginPath(); h.ellipse(x, v, rx, ry, rot, 0, TAU); h.fill();
      a.fillStyle = r() < 0.6 ? 'rgba(20,10,5,0.55)' : 'rgba(206,150,98,0.5)'; a.beginPath(); a.ellipse(x, v, rx * 0.9, ry * 0.9, rot, 0, TAU); a.fill();
    }
    for (const [bx, by, br] of [[x1 + fw * 0.62, y0 + T * 0.64, 0.1], [x0 - fw * 0.55, y0 + T * 0.29, 0.03]]) {
      const g = a.createRadialGradient(bx, by, 0, bx, by, fw * br * 2.4);
      g.addColorStop(0, 'rgba(8,4,2,0.95)'); g.addColorStop(0.45, 'rgba(24,10,4,0.75)'); g.addColorStop(1, 'rgba(40,18,8,0)');
      a.save(); a.translate(bx, by); a.scale(1, 2.6); a.translate(-bx, -by); a.fillStyle = g; a.fillRect(bx - fw, by - fw, 2 * fw, 2 * fw); a.restore();
    }
  });

  // the aluminium rebound strip
  add(() => {
    const t = fw * ALU, br = Math.ceil(t + deep);
    clipAll(M, (c) => { ring(c, P, t); ring(c, P, -0.5); }, 'evenodd');
    const strip = (vert, len, seed) => [
      brushedMetal(vert ? br : len, vert ? len : br, { seed, dir: vert ? 'y' : 'x', contrast: 0.12, color: [222, 219, 212], length: 150 * d }),
      brushedMetal(vert ? br : len, vert ? len : br, { seed, dir: vert ? 'y' : 'x', contrast: 0.5, color: [128, 128, 128], length: 90 * d }),
    ];
    const put = (k, s) => {
      const vert = k < 2;
      for (const c of M.all) { c.save(); c.beginPath(); side(k)(c); c.clip(); }
      const px = k === 0 ? x0 - t : k === 1 ? x1 + t - br : 0, py = k === 2 ? y0 - t : k === 3 ? y1 + t - br : 0;
      M.a.drawImage(s[0], px, py); M.b.drawImage(s[1], px, py);
      M.m.fillStyle = mat(0.42, 1); M.m.fillRect(0, 0, w, hh);
      M.n.fillStyle = `rgb(190,${vert ? 128 : 0},0)`; M.n.fillRect(0, 0, w, hh);
      for (const c of M.all) c.restore();
    };
    const v = strip(true, hh, 5);
    put(0, v); put(1, v);
    if (topOn || botOn) { const q = strip(false, w, 9); if (topOn) put(2, q); if (botOn) put(3, q); q.forEach(drop); }
    v.forEach(drop);
    // black rubs from the puck, dull patches
    const r = rng(15);
    for (let i = 0; i < 90 * (T / U); i++) {
      const y = y0 + r() * T, l = (0.004 + r() * r() * 0.04) * U, x = (r() < 0.5 ? x0 - t * (0.1 + r() * 0.6) : x1 + t * (0.1 + r() * 0.6));
      M.a.strokeStyle = `rgba(40,30,22,${0.1 + r() * 0.35})`; M.a.lineWidth = (0.3 + r() * 0.7) * d; M.a.beginPath(); M.a.moveTo(x, y); M.a.lineTo(x + (r() - 0.5) * d, y + l); M.a.stroke();
    }
    scratches(M.m, [0, 0, w, hh], { seed: 6, count: 500, length: 40 * d, width: 0.7 * d, color: '#ff0', alpha: 0.4, angle: Math.PI / 2, spread: 0.5 });
    freeAll(M);
    // its screws, every so often
    const rs = Math.max(1.35 * d, fw * 0.075), nS = Math.max(4, Math.round(T / (0.21 * U))), nT = 6;
    for (let i = 0; i < nS; i++) for (const x of [x0 - t * 0.56, x1 + t * 0.56]) screw(M, P, x, y0 + ((i + 0.5) / nS) * T, rs, r() * 3, H_ALU);
    for (let i = 0; i < nT; i++) for (const y of [y0 - t * 0.56, y1 + t * 0.56]) screw(M, P, x0 + ((i + 0.5) / nT) * U, y, rs, r() * 3, H_ALU);
  });

  // chrome corner brackets
  add(() => {
    const L = fw * 3.1, t0 = fw * 0.36, t1 = fw * 1.02, hb = 1;
    const r = rng(3);
    for (const [ox, oy, sx, sy] of [[x0 - fw, y0 - fw, 1, 1], [x1 + fw, y0 - fw, -1, 1], [x0 - fw, y1 + fw, 1, -1], [x1 + fw, y1 + fw, -1, -1]]) {
      if (oy < -L || oy > hh + L) continue;
      const corner = (g) => (c) => { // the bracket's square, its two ends cut to a point's round
        const e = L + g, k = fw * 0.2;
        c.moveTo(ox - sx * fw, oy - sy * fw); c.lineTo(ox + sx * (e - k), oy - sy * fw); c.lineTo(ox + sx * (e - k), oy); c.lineTo(ox + sx * e, oy + sy * fw * 0.32);
        c.lineTo(ox + sx * (e - k), oy + sy * fw * 0.72); c.lineTo(ox + sx * fw * 0.72, oy + sy * fw * 0.72); c.lineTo(ox + sx * fw * 0.72, oy + sy * (e - k)); c.lineTo(ox + sx * fw * 0.32, oy + sy * e);
        c.lineTo(ox, oy + sy * (e - k)); c.lineTo(ox - sx * fw, oy + sy * (e - k)); c.closePath();
      };
      const inset = (g) => (c) => { ring(c, P, t1 - g); ring(c, P, t0 + g); };
      clipAll(M, corner(1.2 * d)); clipAll(M, inset(-1 * d), 'evenodd');
      M.a.fillStyle = 'rgba(14,7,3,0.8)'; M.a.fillRect(0, 0, w, hh);
      freeAll(M); freeAll(M);
      for (let i = 0; i < 4; i++) {
        const g = i * 0.5 * d;
        clipAll(M, corner(-g)); clipAll(M, inset(g), 'evenodd');
        if (i === 0) {
          // the plating mirrors a dim room: broad soft bands, brighter toward the lamp
          const bg = M.a.createLinearGradient(ox, oy + sy * L * 0.9, ox + sx * L * 0.9, oy);
          [['#8d857a', 0], ['#d9d2c6', 0.16], ['#a79e92', 0.3], ['#f6f0e6', 0.47], ['#c9c1b4', 0.58], ['#978e82', 0.74], ['#e6dfd3', 0.88], ['#a0978a', 1]].forEach(([q, t]) => bg.addColorStop(t, q));
          M.a.fillStyle = bg; M.a.fillRect(0, 0, w, hh); M.m.fillStyle = mat(0.17, 1); M.m.fillRect(0, 0, w, hh);
          M.b.fillStyle = grey(0.5); M.b.fillRect(0, 0, w, hh); M.n.fillStyle = '#000'; M.n.fillRect(0, 0, w, hh);
        }
        M.h.fillStyle = grey(hb - 0.09 + 0.03 * i); M.h.fillRect(0, 0, w, hh);
        freeAll(M); freeAll(M);
      }
      // pits and rust freckles where the plating has gone
      clipAll(M, corner(0)); clipAll(M, inset(0), 'evenodd');
      for (let i = 0; i < 90; i++) {
        const px = ox + sx * r() * L, py = oy + sy * r() * L, q = (0.25 + r() * r() * 1.1) * d;
        M.a.fillStyle = `rgba(${70 + r() * 40},${38 + r() * 20},16,${0.35 + r() * 0.5})`; M.a.beginPath(); M.a.arc(px, py, q, 0, TAU); M.a.fill();
        M.m.fillStyle = mat(0.7, 0); M.m.beginPath(); M.m.arc(px, py, q, 0, TAU); M.m.fill();
      }
      scratches(M.m, [Math.min(ox, ox + sx * L), Math.min(oy, oy + sy * L), L, L], { seed: 8, count: 80, length: 18 * d, width: 0.5 * d, color: '#ff0', alpha: 0.5 });
      freeAll(M); freeAll(M);
      const q = fw * 0.36;
      for (const [px, py] of [[L * 0.8, q * 0.98], [q * 0.98, L * 0.8], [fw * 0.76, fw * 0.76]]) screw(M, P, ox + sx * px, oy + sy * py, fw * 0.15, r() * 3, 0.98, '#d8d2c4');
    }
  });

  // --- the playfield
  const bed = (c) => { c.beginPath(); ring(c, P, 0); };
  add(() => { // the melamine: cream, unevenly yellowed, dirt along the rails
    const { a, m, b, n } = M;
    const X = Math.max(0, x0), Y = Math.max(0, y0), W2 = Math.min(w, x1) - X, H2 = Math.min(hh, y1) - Y;
    M.r = [X, Y, W2, H2];
    a.fillStyle = '#d9d2c0'; bed(a); a.fill();
    a.save(); bed(a); a.clip();
    const k = 10 * d, s1 = P.role === 'guest' ? 5 : 4;
    const stain = fbmCanvas(W2 / k, H2 / k, { seed: s1, scale: (U * 0.33) / k, contrast: 2.1, octaves: 4 });
    a.imageSmoothingQuality = 'high';
    const tint = mk(stain.width, stain.height), tc = tint.getContext('2d');
    tc.drawImage(stain, 0, 0); tc.globalCompositeOperation = 'lighter'; tc.fillStyle = '#6a4c10'; tc.fillRect(0, 0, tint.width, tint.height);
    tc.globalCompositeOperation = 'source-over'; tc.globalAlpha = 0.5; tc.fillStyle = '#fff'; tc.fillRect(0, 0, tint.width, tint.height);
    a.globalCompositeOperation = 'multiply'; a.globalAlpha = 0.28;
    a.drawImage(tint, X, Y, W2, H2);
    a.globalAlpha = 1; a.globalCompositeOperation = 'source-over';
    for (let i = 1; i < 34; i++) { a.strokeStyle = 'rgba(92,58,22,0.011)'; a.lineWidth = Math.pow(i / 33, 1.8) * 62 * d + d; bed(a); a.stroke(); }
    drop(stain); drop(tint);
    a.restore();
    m.fillStyle = mat(0.15); bed(m); m.fill();
    b.fillStyle = grey(0.5); bed(b); b.fill();
    n.fillStyle = '#000'; bed(n); n.fill();
  });

  add(() => { // the printing, on a sheet of its own so that it can be worn away
    const cv = mk(w, hh), p = cv.getContext('2d');
    M.p = p;
    printArt(p, P);
  });
  add(() => { // wear
    const p = M.p, [X, Y, W2, H2] = M.r, r = rng(41);
    p.save();
    p.globalCompositeOperation = 'destination-out';
    // a speckled sheet: ink that never took, ink rubbed through on the high spots
    const n1 = speckle(300);
    const pat = p.createPattern(n1, 'repeat');
    const spk = (al, ang, sc) => { p.save(); p.globalAlpha = al; p.beginPath(); p.rect(X, Y, W2, H2); p.clip(); p.translate(cx, cy); p.rotate(ang); p.scale(sc, sc); p.fillStyle = pat; const L = (T + U) / sc; p.fillRect(-L, -L, 2 * L, 2 * L); p.restore(); };
    spk(0.42, 0.4, 0.2 * d); spk(0.22, 2.1, 0.5 * d); spk(0.14, 1.3, 1.9 * d);
    // where mallets live, and the lane the puck runs up and down
    const rub = (x, y, rx, ry, al) => {
      p.save(); p.translate(x, y); p.scale(rx, ry);
      const g = p.createRadialGradient(0, 0, 0, 0, 0, 1);
      g.addColorStop(0, `rgba(0,0,0,${al})`); g.addColorStop(0.5, `rgba(0,0,0,${al * 0.7})`); g.addColorStop(1, 'rgba(0,0,0,0)');
      p.fillStyle = g; p.fillRect(-1, -1, 2, 2); p.restore();
    };
    for (const y of [y0, y1]) { const s = y === y0 ? 1 : -1; rub(cx - 0.06 * U, y + s * 0.27 * U, 0.3 * U, 0.12 * U, 0.55); rub(cx + 0.17 * U, y + s * 0.16 * U, 0.12 * U, 0.14 * U, 0.4); }
    rub(cx - 0.12 * U, cy + 0.16 * U, 0.14 * U, 0.1 * U, 0.14); rub(cx + 0.15 * U, cy - 0.12 * U, 0.12 * U, 0.12 * U, 0.14);
    // chips, thickest on the lines' edges
    for (let i = 0; i < 260 * (T / U); i++) {
      const x = x0 + r() * U, y = y0 + r() * T, s = (0.4 + r() * r() * r() * 3.4) * d;
      p.globalAlpha = 0.5 + r() * 0.5;
      p.beginPath();
      for (let j = 0; j < 6; j++) { const an = (j / 6) * TAU, rr = s * (0.5 + r() * 0.7); p.lineTo(x + Math.cos(an) * rr, y + Math.sin(an) * rr); }
      p.fill();
    }
    p.globalAlpha = 1;
    scratches(p, [X, Y, W2, H2], { seed: 19, count: 420, length: 150 * d, width: 0.8 * d, color: '#000', alpha: 0.75, arcs: 0.4 });
    p.restore();
    drop(n1);
  });
  add(() => { // ink onto the board, and a rougher sheen where there is ink
    const { a, m, p } = M;
    a.save(); bed(a); a.clip(); a.globalAlpha = 0.86; a.drawImage(p.canvas, 0, 0); a.restore();
    p.globalCompositeOperation = 'source-in'; p.fillStyle = mat(0.23); p.fillRect(0, 0, w, hh);
    m.save(); bed(m); m.clip(); m.drawImage(p.canvas, 0, 0); m.restore();
    drop(p.canvas); M.p = null;
  });
  add(() => { // use: scuffs, a glass ring, dust, hairs
    const { a, m } = M, r = rng(52);
    a.save(); bed(a); a.clip(); m.save(); bed(m); m.clip();
    a.lineCap = 'round';
    // arcs swept by mallets in front of each goal
    for (const [gy, s] of [[y0, 1], [y1, -1]]) for (let i = 0; i < 130; i++) {
      const ex = cx + (r() - 0.5) * 0.5 * U, ey = gy - s * r() * 0.12 * U, R = (0.14 + r() * 0.34) * U;
      const mid = (s * Math.PI) / 2 + (r() - 0.5) * 1.6, sp = 0.06 + r() * r() * 0.6, v = r();
      a.strokeStyle = v < 0.72 ? `rgba(52,40,30,${0.03 + v * v * 0.2})` : `rgba(246,240,222,${0.06 + r() * 0.16})`;
      a.lineWidth = (0.35 + r() * r() * 2.6) * d;
      a.beginPath(); a.arc(ex, ey, R, mid - sp, mid + sp); a.stroke();
    }
    // black rubber marks along the rails and off them
    for (let i = 0; i < 95 * (T / U); i++) {
      const left = r() < 0.5, x = left ? x0 + (0.004 + r() * 0.03) * U : x1 - (0.004 + r() * 0.03) * U, y = y0 + r() * T;
      const an = (left ? 0 : Math.PI) + (r() - 0.5) * 2.4, l = (0.005 + r() * r() * 0.05) * U;
      a.strokeStyle = `rgba(38,30,26,${0.04 + r() * r() * 0.3})`; a.lineWidth = (0.25 + r() * r() * 0.9) * d;
      a.beginPath(); a.moveTo(x, y); a.quadraticCurveTo(x + Math.cos(an) * l * 0.5, y + Math.sin(an) * l * 0.6, x + Math.cos(an) * l, y + Math.sin(an + 0.15) * l); a.stroke();
    }
    // rings left by glasses: two overlapping wet circles, broken
    for (const [gx, gy, R, al] of [[x0 + 0.8 * U, cy + 0.29 * T, 0.043 * U, 0.34], [x0 + 0.832 * U, cy + 0.283 * T, 0.043 * U, 0.15], [x0 + 0.16 * U, cy - 0.37 * T, 0.05 * U, 0.2]]) {
      for (let i = 0; i < 46; i++) {
        const t0 = r() * TAU, sp = 0.1 + r() * 0.45;
        a.strokeStyle = `rgba(104,58,20,${al * (0.15 + 0.35 * r())})`; a.lineWidth = (0.5 + r() * 2.2) * d;
        a.beginPath(); a.arc(gx, gy, R + (r() - 0.5) * 2.4 * d, t0, t0 + sp); a.stroke();
      }
      a.fillStyle = `rgba(120,76,30,${al * 0.13})`; a.beginPath(); a.arc(gx, gy, R, 0, TAU); a.fill();
    }
    // nicks through the melamine to the brown board
    for (let i = 0; i < 26 * (T / U); i++) {
      const x = x0 + r() * U, y = y0 + r() * T, s = (0.5 + r() * r() * 2) * d;
      a.fillStyle = 'rgba(92,62,34,0.8)'; a.beginPath(); a.ellipse(x, y, s, s * (0.4 + r() * 0.5), r() * 3, 0, TAU); a.fill();
    }
    for (let i = 0; i < 420 * (T / U); i++) {
      a.fillStyle = r() < 0.55 ? `rgba(250,244,228,${0.2 + r() * 0.35})` : `rgba(60,44,30,${0.15 + r() * 0.3})`;
      const s = (0.25 + r() * 0.5) * d; a.fillRect(x0 + r() * U, y0 + r() * T, s, s);
    }
    for (let i = 0; i < 7; i++) {
      const x = x0 + (0.1 + 0.8 * r()) * U, y = y0 + (0.06 + 0.88 * r()) * T, l = 0.028 * U, g = () => (r() - 0.5) * 2 * l;
      a.strokeStyle = 'rgba(44,30,20,0.5)'; a.lineWidth = 0.42 * d; a.beginPath(); a.moveTo(x, y); a.bezierCurveTo(x + g(), y + g(), x + g(), y + g(), x + g(), y + g()); a.stroke();
    }
    a.restore(); m.restore();
  });
  add(() => { // the sheen: wipe marks, a dull lane, scratches that only the lamp finds
    const { m } = M, [X, Y, W2, H2] = M.r;
    m.save(); bed(m); m.clip();
    m.globalCompositeOperation = 'lighter';
    const k = 5 * d;
    const f = fbmCanvas(W2 / k, H2 / k, { seed: 21, scale: (0.11 * U) / k, scaleY: (0.2 * U) / k, contrast: 2.4, octaves: 4, hi: 0.1 }), fm = toMaterial(f);
    m.imageSmoothingQuality = 'high'; m.drawImage(fm, X, Y, W2, H2);
    const lane = m.createLinearGradient(x0, 0, x1, 0);
    lane.addColorStop(0, 'rgba(255,0,0,0.05)'); lane.addColorStop(0.3, 'rgba(255,0,0,0)'); lane.addColorStop(0.62, 'rgba(255,0,0,0.05)'); lane.addColorStop(1, 'rgba(255,0,0,0.02)');
    m.fillStyle = lane; m.fillRect(X, Y, W2, H2);
    m.restore();
    drop(f); drop(fm);
  });
  add(() => {
    const { m } = M, [X, Y, W2, H2] = M.r, n = T / U;
    m.save(); bed(m); m.clip();
    m.globalCompositeOperation = 'lighter';
    scratches(m, [X, Y, W2, H2], { seed: 5, count: 1500, length: 170 * d, width: 0.62 * d, color: '#f00', alpha: 0.24, arcs: 0.6 });
    scratches(m, [X, Y, W2, H2], { seed: 6, count: Math.round(260 * n), length: 330 * d, width: 1 * d, color: '#f00', alpha: 0.3, angle: Math.PI / 2, spread: 0.5, arcs: 0.3 });
    m.restore();
  });
  add(() => {
    const { b } = M, [X, Y, W2, H2] = M.r, k = 5 * d;
    // the board is not perfectly flat: the lamp's reflection wobbles a little
    b.save(); bed(b); b.clip();
    const wv = fbmCanvas(W2 / k, H2 / k, { seed: 33, scale: (0.05 * U) / k, contrast: 1.5, octaves: 2, lo: 0.36, hi: 0.64 });
    b.imageSmoothingQuality = 'high'; b.drawImage(wv, X, Y, W2, H2);
    b.restore(); drop(wv);
  });
  add(() => { // air holes: grime round each, a soft lip, the bore
    const { a } = M;
    a.save(); bed(a); a.clip();
    a.globalAlpha = 0.16; holes(a, P, 2.7, '#4a2c10', { soft: 1.6 * d });
    a.restore();
  });
  add(() => {
    const { a } = M;
    a.save(); bed(a); a.clip();
    holes(a, P, 1.25, '#6b543a', { soft: 0.4 * d }); holes(a, P, 1, '#0d0906');
    a.restore();
  });
  add(() => {
    const { a, h } = M;
    h.save(); bed(h); h.clip();
    holes(h, P, 1.5, [Math.round(255 * (H_BED - 0.025)), 0, 0]); holes(h, P, 1, '#000');
    h.restore();
    out.maps = { albedo: a.canvas, heightMap: h.canvas, material: M.m.canvas, bump: M.b.canvas, bumpPx: 0.6 * d, aniso: M.n.canvas, heightPx: P.hpx };
  });
  return steps;
}
