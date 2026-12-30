// Skee Ball in 3D, Cosmic only: the painted light. Neon lettering and outlines on black glass, as 2D canvases that
// the Cosmic machine's shaders add to its surfaces: the ring numbers, the marquee, the front's result window and
// (two iPads) the plates on the wide rails. Loaded only when the scene is Cosmic. No font files: the script is the
// one iPads and Macs carry, with a plain slanted face where it is missing.

import { canvas2d } from '../../gl/kit.js';
import { NAME } from '../alley/name.js';
import { NUM_ROWS, hoodLayout } from './machine.js';
import { classicGeometry, classicPanel, duoArtMaps } from './duoart.js';
import { FONT, COSMIC } from './theme.js';

const SCRIPT = "'Snell Roundhand', 'Savoye LET', 'Brush Script MT', 'Segoe Script', cursive";
const BOLD = "'Avenir Next Condensed', 'DIN Condensed', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif";
const rgba = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const hot = (c, k) => c.map((v) => Math.round(v + (255 - v) * k));

/** One stroke of neon: a wide soft glow, the coloured tube, its hot middle. `draw` strokes or fills the current path. */
function neon(c, rgb, w, glow, draw, core = 0.72) {
  c.save();
  c.lineJoin = 'round';
  c.lineCap = 'round';
  c.shadowColor = rgba(rgb, 0.9);
  c.strokeStyle = rgba(rgb, 0.85);
  c.lineWidth = w;
  c.shadowBlur = glow * 2.4;
  draw(c);
  c.shadowBlur = glow * 0.8;
  draw(c);
  c.shadowBlur = 0;
  c.strokeStyle = rgba(hot(rgb, core), 1);
  c.lineWidth = w * 0.46;
  draw(c);
  c.restore();
}

/** Lettering lit from inside: a glow and a bright face. */
function lit(c, text, x, y, rgb, glow, maxW, k = 0.55) {
  c.save();
  const m = c.measureText(text).width;
  c.translate(x, y);
  if (maxW && m > maxW) c.scale(maxW / m, maxW / m);
  c.shadowColor = rgba(rgb, 0.95);
  c.shadowBlur = glow;
  c.fillStyle = rgba(rgb, 0.8);
  c.fillText(text, 0, 0);
  c.shadowBlur = 0;
  c.fillStyle = rgba(hot(rgb, k));
  c.fillText(text, 0, 0);
  c.restore();
}

/** The name in script, one stroke of neon round every letter, a paler tube along its middle. */
function script(c, text, x, y, size, maxW, rgb, glow) {
  c.save();
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  let s = size;
  const font = (v) => `900 ${Math.round(v)}px ${SCRIPT}`;
  c.font = font(s);
  const m = c.measureText(text).width;
  if (m > maxW) c.font = font((s *= maxW / m));
  c.lineJoin = 'round';
  c.shadowColor = rgba(rgb, 1);
  c.strokeStyle = rgba(rgb, 0.95);
  c.fillStyle = rgba(rgb, 0.95);
  for (const [b, lw] of [[glow * 2.6, 0.05], [glow, 0.045]]) {
    c.shadowBlur = b;
    c.lineWidth = s * lw;
    c.strokeText(text, x, y);
  }
  c.shadowBlur = 0;
  c.fillStyle = rgba(hot(rgb, 0.86));
  c.fillText(text, x, y);
  c.restore();
}

/**
 * The ring numbers, neon outlines: six rows (as machine.js NUM_ROWS), twice side by side: what a pocket is worth, and
 * what it is worth to the sun (`times` as much). R: the tube, G: its glow.
 */
export function paintNeonNumbers(times = 2) {
  const w = 512;
  const rh = 296;
  const H = rh * NUM_ROWS.length;
  const layer = (blur, lw) => {
    const cv = canvas2d(w * 2, H);
    const c = cv.getContext('2d', { willReadFrequently: true });
    c.fillStyle = '#000';
    c.fillRect(0, 0, w * 2, H);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    c.strokeStyle = c.shadowColor = '#fff';
    c.shadowBlur = blur;
    c.lineWidth = lw;
    for (let k = 0; k < 2; k++) NUM_ROWS.forEach((n, i) => {
      c.save();
      c.beginPath();
      c.rect(k * w, i * rh, w, rh);
      c.clip();
      const s = String(k ? n * times : n);
      let size = s.length === 3 ? 250 : 280;
      const set = () => { c.font = `800 ${Math.round(size)}px ${BOLD}`; };
      set();
      const m = c.measureText(s).width;
      if (m > w * 0.8) { size *= (w * 0.8) / m; set(); }
      c.strokeText(s, (k + 0.5) * w, i * rh + rh * 0.54);
      c.restore();
    });
    return c.getImageData(0, 0, w * 2, H);
  };
  const tube = layer(0, 17);
  const glow = layer(40, 20);
  for (let i = 0; i < tube.data.length; i += 4) {
    tube.data[i + 1] = glow.data[i];
    tube.data[i + 2] = 0;
    tube.data[i + 3] = 255;
  }
  const cv = canvas2d(w * 2, H);
  cv.getContext('2d').putImageData(tube, 0, 0);
  return cv;
}

function blackGlass(c, w, h) {
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#0d0a26');
  g.addColorStop(0.5, '#06041a');
  g.addColorStop(1, '#090620');
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
}

function specks(c, w, h, n) {
  let s = 91;
  const r = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < n; i++) {
    const v = r();
    c.fillStyle = `rgba(${190 + 60 * r()},${200 + 50 * r()},255,${0.12 + 0.5 * v * v * v})`;
    c.beginPath();
    c.arc(r() * w, r() * h, 0.6 + 1.5 * v * v * v, 0, Math.PI * 2);
    c.fill();
  }
}

const box = (x, y, w, h, r) => (c) => { c.beginPath(); c.roundRect(x, y, w, h, r); c.stroke(); };

/** One iPad's marquee: the name over the three windows (the digits are the shader's). */
export function paintNeonFace(geo) {
  const HL = hoodLayout(geo);
  const w = 1280;
  const h = Math.round((w * HL.H) / HL.W);
  const cv = canvas2d(w, h);
  const c = cv.getContext('2d');
  blackGlass(c, w, h);
  specks(c, w, h, 130);
  script(c, NAME, w * 0.5, h * 0.42, h * 0.46, w * 0.8, COSMIC.mag, 20);
  // a comet under the name in place of the painted line
  const y = h * 0.505;
  const g = c.createLinearGradient(w * 0.14, 0, w * 0.86, 0);
  g.addColorStop(0, rgba(COSMIC.cyan, 0));
  g.addColorStop(1, rgba(COSMIC.cyan, 1));
  c.shadowColor = rgba(COSMIC.cyan, 1);
  c.shadowBlur = 18;
  c.fillStyle = g;
  c.beginPath();
  c.moveTo(w * 0.14, y);
  c.lineTo(w * 0.855, y - 4);
  c.arc(w * 0.857, y, 5, -Math.PI / 2, Math.PI / 2);
  c.closePath();
  c.fill();
  c.shadowBlur = 0;
  const win = (r, label, rgb) => {
    const x0 = r.u0 * w, x1 = r.u1 * w, y0 = r.v0 * h, y1 = r.v1 * h;
    c.fillStyle = 'rgba(2,1,10,0.8)';
    c.beginPath(); c.roundRect(x0, y0, x1 - x0, y1 - y0, 14); c.fill();
    neon(c, rgb, 6, 12, box(x0 - 5, y0 - 5, x1 - x0 + 10, y1 - y0 + 10, 18));
    c.font = `800 ${Math.round(h * 0.052)}px ${FONT.plate}`;
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    c.letterSpacing = '5px';
    lit(c, label, (x0 + x1) / 2, y0 - 17, rgb, 8, 0, 0.6);
    c.letterSpacing = '0px';
  };
  win(HL.balls, 'BALLS', COSMIC.mag);
  win(HL.score, 'SCORE', COSMIC.cyan);
  win(HL.plaque, 'TICKETS', COSMIC.vio);
  const px = ((HL.plaque.u0 + HL.plaque.u1) / 2) * w;
  const py = HL.plaque.v0 * h;
  const ph = (HL.plaque.v1 - HL.plaque.v0) * h;
  c.textBaseline = 'middle';
  c.font = `800 ${Math.round(h * 0.055)}px ${FONT.plate}`;
  lit(c, '1 PER', px, py + ph * 0.3, COSMIC.amber, 8, 0, 0.5);
  lit(c, '30 PTS', px, py + ph * 0.55, COSMIC.amber, 8, 0, 0.5);
  c.font = `800 ${Math.round(h * 0.035)}px ${FONT.plate}`;
  lit(c, 'ROLL HIGH', px, py + ph * 0.82, COSMIC.amber, 6, 0, 0.4);
  return cv;
}

/** Two iPads' score glass and the panel under it: the classic's places, the name split either side of the score. */
export function paintNeonGlass(geo, sc) {
  const g = classicGeometry();
  const P = classicPanel();
  const W = g.W;
  const H = P.glassRows / P.glassFrac;
  const gh = P.glassRows;
  const maps = duoArtMaps(geo);
  const cv = canvas2d(Math.round(W * sc), Math.round(H * sc));
  const c = cv.getContext('2d');
  c.scale(sc, sc);
  blackGlass(c, W, H);
  specks(c, W, H, 150);
  neon(c, COSMIC.vio, 3.4, 9 * sc, box(9, 9, W - 18, gh - 18, 12));
  const S = maps.score.map((v, i) => v * (i % 2 ? H : W));
  const B = maps.played.map((v, i) => v * (i % 2 ? H : W));
  const cy = (S[1] + S[3]) / 2;
  const [a, b] = NAME.split(' ');
  const side = S[0] - 40;
  script(c, a, 22 + side / 2, cy + 26, 104, side * 0.86, COSMIC.mag, 11 * sc);
  script(c, b || '', W - 22 - side / 2, cy + 26, 104, side * 0.86, COSMIC.mag, 11 * sc);
  for (const [q, rgb] of [[S, COSMIC.cyan], [B, COSMIC.mag]]) {
    c.fillStyle = 'rgba(2,1,10,0.85)';
    c.beginPath(); c.roundRect(q[0], q[1], q[2] - q[0], q[3] - q[1], 6); c.fill();
    neon(c, rgb, 2.8, 7 * sc, box(q[0] - 3, q[1] - 3, q[2] - q[0] + 6, q[3] - q[1] + 6, 8));
  }
  c.textBaseline = 'middle';
  c.font = `800 15px ${FONT.plate}`;
  c.letterSpacing = '2px';
  const by = (B[1] + B[3]) / 2;
  c.textAlign = 'right';
  lit(c, 'BALLS', B[0] - 16, by, COSMIC.mag, 5 * sc, 0, 0.6);
  c.textAlign = 'left';
  lit(c, 'PLAYED', B[2] + 18, by, COSMIC.mag, 5 * sc, 0, 0.6);
  // the lozenge over the score, and a star where each round lamp was
  c.textAlign = 'center';
  const ly = 30;
  neon(c, COSMIC.amber, 2.2, 5 * sc, box(W / 2 - 96, ly - 12, 192, 24, 12));
  lit(c, 'WINNER', W / 2, ly + 1, COSMIC.amber, 4 * sc, 0, 0.45);
  for (const x of [96, W - 96]) {
    neon(c, COSMIC.cyan, 2, 5 * sc, (k) => {
      k.beginPath();
      for (let i = 0; i <= 8; i++) {
        const t = (i / 8) * Math.PI * 2 - Math.PI / 2;
        const r = i % 2 ? 4.5 : 13;
        k.lineTo(x + Math.cos(t) * r, ly + Math.sin(t) * r);
      }
      k.closePath();
      k.stroke();
    });
  }
  c.letterSpacing = '0px';
  // the panel: quiet, so the 100s in front of it stand out
  neon(c, COSMIC.vio, 2, 6 * sc, (k) => {
    k.globalAlpha = 0.55;
    for (const x of [26, W - 26]) { k.beginPath(); k.moveTo(x, gh + 16); k.lineTo(x, H - 8); k.stroke(); }
  });
  return cv;
}

/**
 * Two iPads: the light on the wide rails' tops and in the chute, in the classic picture's own px (duoart.js), rows
 * from the seam to the near end. Only what is on the rails is painted: the lane is the shader's.
 */
export function paintNeonRails(geo, sc) {
  const g = classicGeometry();
  const row0 = g.H + g.G;
  const rows = g.L - row0;
  const cv = canvas2d(Math.round(g.W * sc), Math.round(rows * sc));
  const c = cv.getContext('2d');
  c.fillStyle = '#000';
  c.fillRect(0, 0, cv.width, cv.height);
  c.scale(sc, sc);
  c.translate(0, -row0);
  const r = g.r;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  // the coin plate
  const dish = g.coin.r * 1.14;
  const pw = 2.3 * r;
  const cx = g.slot.x;
  const y0 = g.slot.y - 1.95 * r;
  const y1 = g.coin.y + dish + 0.24 * r;
  const plate = (y, h, rgb) => {
    c.fillStyle = 'rgba(22,16,58,0.75)';
    c.beginPath(); c.roundRect(cx - pw / 2, y, pw, h, 0.2 * r); c.fill();
    neon(c, rgb, 2.6, 7 * sc, box(cx - pw / 2, y, pw, h, 0.2 * r));
  };
  plate(y0, y1 - y0, COSMIC.amber);
  c.font = `800 ${0.64 * r}px ${FONT.plate}`;
  lit(c, '10¢', cx, g.slot.y - 1.2 * r, COSMIC.amber, 6 * sc, 1.9 * r);
  c.fillStyle = '#000';
  c.beginPath(); c.roundRect(cx - g.slot.w, g.slot.y - g.slot.h / 2, 2 * g.slot.w, g.slot.h, g.slot.w); c.fill();
  neon(c, COSMIC.white, 2.2, 6 * sc, box(cx - g.slot.w, g.slot.y - g.slot.h / 2, 2 * g.slot.w, g.slot.h, g.slot.w));
  c.font = `800 ${0.28 * r}px ${FONT.plate}`;
  c.letterSpacing = '2px';
  lit(c, 'COIN', cx, (g.slot.y + g.slot.h / 2 + g.coin.y - dish) / 2, COSMIC.amber, 4 * sc, 1.6 * r);
  neon(c, COSMIC.amber, 2, 5 * sc, (k) => { k.beginPath(); k.arc(cx, g.coin.y, dish, 0, Math.PI * 2); k.stroke(); });
  // the lever's plate and its track
  const ly = g.lever.y0 - g.lever.r - 0.14 * r;
  const lh = g.L - 0.26 * r - ly;
  plate(ly, lh, COSMIC.mag);
  c.fillStyle = '#000';
  c.beginPath(); c.roundRect(cx - 7, g.lever.y0 - 6, 14, g.lever.y1 - g.lever.y0 + 12, 7); c.fill();
  neon(c, COSMIC.cyan, 1.8, 5 * sc, box(cx - 7, g.lever.y0 - 6, 14, g.lever.y1 - g.lever.y0 + 12, 7));
  c.font = `800 ${0.27 * r}px ${FONT.plate}`;
  c.letterSpacing = '1px';
  const wy = Math.min(g.lever.y1 + 0.62 * r, ly + lh - 0.56 * r);
  lit(c, 'PULL FOR', cx, wy, COSMIC.mag, 4 * sc, 1.7 * r, 0.7);
  lit(c, 'NINE BALLS', cx, wy + 0.34 * r, COSMIC.mag, 4 * sc, 1.9 * r, 0.7);
  // the sign: an arch
  const sx = cx - 38, sy = 1564, sw = 76, sh = 100;
  neon(c, COSMIC.vio, 2.4, 7 * sc, (k) => {
    k.beginPath();
    k.moveTo(sx, sy + sh);
    k.lineTo(sx, sy + sw / 2);
    k.arc(cx, sy + sw / 2, sw / 2, Math.PI, 0);
    k.lineTo(sx + sw, sy + sh);
    k.closePath();
    k.stroke();
  });
  const words = [['NINE', 17, 26, COSMIC.cyan], ['BALLS', 20, 45, COSMIC.cyan], ['ROLL TO', 11, 62, COSMIC.white], ['THE HIGH', 11, 75, COSMIC.white], ['RINGS', 14, 89, COSMIC.white]];
  for (const [t, px, dy, rgb] of words) {
    c.font = `800 ${px}px ${FONT.plate}`;
    lit(c, t, cx, sy + dy, rgb, 4 * sc, sw * 0.8, 0.6);
  }
  c.letterSpacing = '0px';
  // the chute's floor: a faint light down each side
  const h = g.chute;
  for (const s of [-1, 1]) {
    const x = h.x + (s * h.w) / 2;
    const lg = c.createLinearGradient(x, 0, x - s * h.w * 0.4, 0);
    lg.addColorStop(0, rgba(COSMIC.vio, 0.4));
    lg.addColorStop(1, rgba(COSMIC.vio, 0));
    c.fillStyle = lg;
    c.fillRect(Math.min(x, x - s * h.w * 0.4), h.y0, h.w * 0.4, h.y1 - h.y0);
  }
  return cv;
}

/** The front's result window, in cyan neon. `t`: front.js displayText()'s result. Fills `cv`. */
export function paintNeonDisplay(cv, t) {
  const w = (cv.width = 1024);
  const h = (cv.height = Math.round((1024 * 0.17) / 1.0));
  const k = h / 174;
  const c = cv.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0);
  blackGlass(c, w, h);
  const rows = [{ s: t.headline, big: true }];
  if (t.sub) rows.push({ s: t.sub });
  for (const l of t.lines) rows.push({ s: l });
  const bigH = (rows.length > 2 ? 68 : rows.length > 1 ? 80 : 96) * k;
  const smallH = (rows.length > 3 ? 23 : 29) * k;
  const gap = 8 * k;
  let y = (h - bigH - (rows.length - 1) * (smallH + gap)) / 2;
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  for (const r of rows) {
    const px = r.big ? bigH : smallH;
    c.font = `${r.big ? 800 : 700} ${px * 1.02}px ${BOLD}`;
    c.letterSpacing = r.big ? '2px' : '3px';
    lit(c, r.s, w / 2, y + px * 0.86, r.big ? COSMIC.cyan : COSMIC.white, r.big ? 22 : 10, w * 0.92, r.big ? 0.7 : 0.5);
    y += px + gap;
  }
  c.letterSpacing = '0px';
}
