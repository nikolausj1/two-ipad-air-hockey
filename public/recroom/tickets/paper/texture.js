// The ticket's face, back and serial digits painted to canvases for the 3D paper (render.js).
// The same artwork as strip.js's ticketText and the colours of fanfold.js's paperOf. Browser only
// (needs a canvas); nothing is touched at import. See docs/rec-room/CONTRACT.md section 34.3.
//
// The atlas is two panels side by side, each a portrait ticket 84 x 200 design units times `scale`:
//   left  = the printed face (alpha 0 = punched hole or notch, as a real strip has)
//   right = the back (plain stock with the print faintly showing through)
// The serial is NOT in the face: render.js draws each ticket's own digits from the digit strip,
// so one face serves any number of tickets.

import { ticketText, HOUSE_TITLE, serialInk } from '../strip.js';
import { paperOf } from '../fanfold.js';

export const TEX_W = 84; // design units across a ticket
export const TEX_H = 200; // design units along it, perforation to perforation
export const HOLE_R = 4.8;
export const NOTCH_R = 4.6;
// Where the serial goes, in the face panel's 0..1 coordinates (u across, v from the top).
export const SERIAL_BOX = { u0: 21 / TEX_W, u1: 63 / TEX_W, v0: 178.5 / TEX_H, v1: 189.5 / TEX_H };

const SLAB = "'Rockwell', 'American Typewriter', 'Courier New', serif";
const GROT = "'Avenir Next Condensed', 'Helvetica Neue', Arial, sans-serif";
const DECO = "'Futura-CondensedExtraBold', 'Futura', 'Avenir Next Condensed', 'Arial Narrow', sans-serif";

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rgb(hex) {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}
function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
function css(c, a = 1) {
  return 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + a + ')';
}

function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined' && typeof document === 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

// Paper stock: base tone, soft mottling, short fibres, a little grain.
function paintStock(ctx, w, h, base, dark, light, rnd, S) {
  ctx.fillStyle = css(base);
  ctx.fillRect(0, 0, w, h);
  // large soft blotches
  for (let i = 0; i < 26; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const r = (30 + rnd() * 90) * S;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const c = rnd() < 0.5 ? dark : light;
    g.addColorStop(0, css(c, 0.14 + rnd() * 0.14));
    g.addColorStop(1, css(c, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // a long slow lengthwise tone drift (the web's direction)
  for (let i = 0; i < 18; i++) {
    const x = rnd() * w;
    const wd = (2 + rnd() * 9) * S;
    const g = ctx.createLinearGradient(x, 0, x + wd, 0);
    const c = rnd() < 0.5 ? dark : light;
    g.addColorStop(0, css(c, 0));
    g.addColorStop(0.5, css(c, 0.05 + rnd() * 0.05));
    g.addColorStop(1, css(c, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, wd, h);
  }
  // fibres
  ctx.lineCap = 'round';
  const n = Math.floor((w * h) / (70 * S * S));
  for (let i = 0; i < n; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const a = rnd() * Math.PI;
    const l = (1 + rnd() * 4) * S;
    ctx.strokeStyle = css(rnd() < 0.55 ? dark : light, 0.05 + rnd() * 0.09);
    ctx.lineWidth = Math.max(0.5, S * 0.18);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    ctx.stroke();
  }
  // grain
  const m = Math.floor((w * h) / (9 * S));
  for (let i = 0; i < m; i++) {
    ctx.fillStyle = css(rnd() < 0.5 ? dark : light, 0.05 + rnd() * 0.07);
    ctx.fillRect(rnd() * w, rnd() * h, Math.max(1, S * 0.35), Math.max(1, S * 0.35));
  }
}

// The printed face, drawn in landscape (200 x 84, as the CSS ticket) and turned into the portrait panel.
function paintPrint(ctx, S, pal, text, rnd) {
  const ink = pal.ink;
  ctx.save();
  ctx.translate(TEX_W * S, 0);
  ctx.rotate(Math.PI / 2);
  ctx.scale(S, S);
  // slight mis-registration: the print sits a hair off the cut, the red a hair off the black
  const jx = (rnd() - 0.5) * 0.5;
  const jy = (rnd() - 0.5) * 0.4;
  ctx.translate(jx, jy);
  const fx = 6, fy = 3, fw = 200 - 6 - 9, fh = 84 - 6;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.92;
  ctx.strokeRect(fx + 0.5, fy + 0.5, fw - 1, fh - 1);
  // stub dividers
  ctx.beginPath();
  ctx.moveTo(fx + 14, fy);
  ctx.lineTo(fx + 14, fy + fh);
  ctx.moveTo(fx + fw - 14, fy);
  ctx.lineTo(fx + fw - 14, fy + fh);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // left stub: ONE POINT, turned
  ctx.save();
  ctx.translate(fx + 7, fy + fh / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.font = '800 8.5px ' + GROT;
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0.85px';
  ctx.fillText(text.stub, 0, 0.5);
  ctx.restore();
  // body
  const bx = fx + 14;
  const bw = fw - 28;
  const cx = bx + bw / 2;
  // title: striped slab (ink with thin horizontal gaps)
  const tcv = makeCanvas(Math.ceil(bw * S), Math.ceil(24 * S));
  const tctx = tcv.getContext('2d');
  tctx.scale(S, S);
  tctx.fillStyle = ink;
  tctx.textAlign = 'center';
  tctx.textBaseline = 'middle';
  tctx.font = '900 22px ' + DECO;
  if ('letterSpacing' in tctx) tctx.letterSpacing = '3.6px';
  tctx.fillText(text.title, bw / 2 + 1.8, 12.5);
  tctx.globalCompositeOperation = 'destination-out';
  tctx.fillStyle = '#000';
  for (let y = 2.4; y < 24; y += 3.2) tctx.fillRect(0, y, bw, 0.8);
  ctx.drawImage(tcv, 0, 0, tcv.width, tcv.height, bx, fy + 0.5, bw, 24);
  // place
  ctx.font = '800 8px ' + GROT;
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0.25px';
  ctx.fillText(text.place[0], cx, fy + 24 + 4.5);
  ctx.font = '700 7px ' + GROT;
  ctx.fillText(text.place[1], cx, fy + 24 + 12.5);
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  // band
  const by = fy + 40;
  ctx.fillRect(bx, by, bw, 1);
  ctx.fillRect(bx, by + 14.5, bw, 1);
  ctx.font = '900 10.5px ' + SLAB;
  ctx.fillText('1 — ' + text.band + ' — 1', cx, by + 8);
  // worth
  ctx.font = '800 8px ' + GROT;
  const wy = by + 15.5 + (fy + fh - (by + 15.5)) / 2;
  ctx.fillText(text.worth[0], cx, wy - 5);
  ctx.fillText(text.worth[1], cx, wy + 5);
  ctx.restore();
}

// ink wear: tiny drop-outs where the print is, so it is not a vector
function wearInk(ctx, w, h, S, rnd, base) {
  const n = Math.floor((w * h) / (28 * S * S));
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = css(base, 0.1 + rnd() * 0.5);
    const s = Math.max(0.6, S * (0.18 + rnd() * 0.4));
    ctx.fillRect(rnd() * w, rnd() * h, s, s);
  }
}

// Alpha cut-outs: the punched hole across every perforation and the notches at its ends.
function cutHoles(ctx, w, h, S) {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = '#000';
  const circles = [
    [w / 2, 0, HOLE_R * S],
    [w / 2, h, HOLE_R * S],
    [0, 0, NOTCH_R * S],
    [w, 0, NOTCH_R * S],
    [0, h, NOTCH_R * S],
    [w, h, NOTCH_R * S],
  ];
  for (const [x, y, r] of circles) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// A cut edge a shade darker, with a hairline of light along the very edge where the blade burnished it.
function cutEdge(ctx, w, h, S, edge) {
  ctx.save();
  const t = 1.7 * S * 0.5;
  let g = ctx.createLinearGradient(0, 0, t * 2.6, 0);
  g.addColorStop(0, css(edge, 0.62));
  g.addColorStop(0.5, css(edge, 0.25));
  g.addColorStop(1, css(edge, 0));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, t * 2.6, h);
  g = ctx.createLinearGradient(w, 0, w - t * 2.6, 0);
  g.addColorStop(0, css(edge, 0.62));
  g.addColorStop(0.5, css(edge, 0.25));
  g.addColorStop(1, css(edge, 0));
  ctx.fillStyle = g;
  ctx.fillRect(w - t * 2.6, 0, t * 2.6, h);
  g = ctx.createLinearGradient(0, 0, 0, t * 2.2);
  g.addColorStop(0, css(edge, 0.55));
  g.addColorStop(1, css(edge, 0));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, t * 2.2);
  g = ctx.createLinearGradient(0, h, 0, h - t * 2.2);
  g.addColorStop(0, css(edge, 0.55));
  g.addColorStop(1, css(edge, 0));
  ctx.fillStyle = g;
  ctx.fillRect(0, h - t * 2.2, w, t * 2.2);
  ctx.restore();
}

// Perforation: a row of tiny stitch marks along each crease line, a little darker, so the fold is
// where the paper was cut.
function perfMarks(ctx, w, h, S, edge) {
  ctx.fillStyle = css(edge, 0.55);
  const step = 3.6 * S;
  for (const y of [0.9 * S, h - 0.9 * S]) {
    for (let x = step * 1.4; x < w - step; x += step) {
      if (Math.abs(x - w / 2) < HOLE_R * S + step * 0.5) continue;
      ctx.fillRect(x, y - 0.5 * S, 1.6 * S, 1 * S);
    }
  }
}

// paper: a name of fanfold.js's PAPERS. Returns { canvas, panelW, panelH, scale }.
export function paintTicketAtlas({ paper = 'buff', title = HOUSE_TITLE, scale = 6, seed = 1 } = {}) {
  const pal = paperOf(paper);
  const S = scale;
  const pw = Math.round(TEX_W * S);
  const ph = Math.round(TEX_H * S);
  const canvas = makeCanvas(pw * 2, ph);
  const ctx = canvas.getContext('2d');
  const rnd = mulberry32(seed * 977 + 31);
  const face = rgb(pal.face);
  const faceDark = rgb(pal.faceDark);
  const edge = rgb(pal.edge);
  const light = mix(face, [255, 250, 230], 0.55);
  const dark = mix(faceDark, [60, 40, 15], 0.2);
  const edgeDark = mix(edge, [40, 28, 10], 0.38);
  const text = ticketText(1, title);

  // the face panel
  {
    const p = makeCanvas(pw, ph);
    const c = p.getContext('2d');
    paintStock(c, pw, ph, face, dark, light, rnd, S);
    // the print on its own layer, laid on the stock as ink soaks in: a soft halo (ink spreading into
    // the fibres), the body, and a slightly offset red-ish ghost of mis-registration
    const pr = makeCanvas(pw, ph);
    paintPrint(pr.getContext('2d'), S, pal, text, rnd);
    c.save();
    c.globalCompositeOperation = 'multiply';
    const b = 0.32 * S;
    c.globalAlpha = 0.16;
    for (const [dx, dy] of [[b, 0], [-b, 0], [0, b], [0, -b], [b, b], [-b, -b], [b, -b], [-b, b]]) c.drawImage(pr, dx, dy);
    c.globalAlpha = 0.9;
    c.drawImage(pr, 0, 0);
    c.restore();
    // fibres lying over the ink, so the print belongs to the paper and does not float on it
    c.save();
    c.lineCap = 'round';
    const nf = Math.floor((pw * ph) / (55 * S * S));
    for (let i = 0; i < nf; i++) {
      const x = rnd() * pw, y = rnd() * ph, a = (rnd() - 0.5) * 1.1 + Math.PI / 2, l = (1.5 + rnd() * 5) * S;
      c.strokeStyle = css(light, 0.1 + rnd() * 0.22);
      c.lineWidth = Math.max(0.6, S * 0.2);
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); c.stroke();
    }
    c.restore();
    wearInk(c, pw, ph, S, rnd, face);
    perfMarks(c, pw, ph, S, edgeDark);
    cutEdge(c, pw, ph, S, edgeDark);
    cutHoles(c, pw, ph, S);
    ctx.drawImage(p, 0, 0);
  }
  // the back panel: plain stock, a touch greyer, no print (the show-through is mixed in the shader)
  {
    const p = makeCanvas(pw, ph);
    const c = p.getContext('2d');
    const backBase = mix(face, faceDark, 0.28);
    paintStock(c, pw, ph, backBase, dark, light, rnd, S);
    perfMarks(c, pw, ph, S, edgeDark);
    cutEdge(c, pw, ph, S, edgeDark);
    cutHoles(c, pw, ph, S);
    ctx.drawImage(p, pw, 0);
  }
  return { canvas, panelW: pw, panelH: ph, scale: S, serialInk: serialInk(pal), pal };
}

// The digits 0..9 in the serial's face, one cell each, for the shader to lay out per ticket.
// Each cell is cellW x cellH px, white on transparent (the shader colours it).
export function paintDigits({ cellW = 64, cellH = 128 } = {}) {
  const canvas = makeCanvas(cellW * 10, cellH);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 ' + Math.round(cellH * 0.86) + 'px ' + SLAB;
  for (let d = 0; d < 10; d++) ctx.fillText(String(d), d * cellW + cellW / 2, cellH * 0.54);
  return { canvas, cellW, cellH };
}
