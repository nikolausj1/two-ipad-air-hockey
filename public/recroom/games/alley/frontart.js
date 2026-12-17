// Skee Ball's front, painted (CONTRACT 39.1): the textures of the 3D cabinet's front (glide.js). The lane's own
// painters do the weathering (view.js: chips, screws, alloy plates, rails; cabinet.js: red enamel, the kick plate,
// the worn glass), so the front is the hand the owner already likes, now on textures for real geometry.
//
// Everything here is laid out in fractions of the machine's width W (`FACE`), x from the left edge, y DOWN from the
// lane's level (the top of the lip). Static art is one atlas, `paintFaceAtlas`; what changes (the words in the
// window, the ticket plate, the two buttons' lamps) has its own small canvas. Seeded: the same every time.
// This module touches `document` only inside functions, so it imports under node.

import { makeRng, lin, glow, roundRectPath, paintChip, paintScrew, paintAlloyPlate, bakeBackdrop } from './view.js';
import { weatherRed, paintKick, paintTrim, paintPanelWear, paintGlassWear } from './cabinet.js';

const TAU = Math.PI * 2;
const COND = "'Avenir Next Condensed', 'Futura-CondensedExtraBold', 'Helvetica Neue', 'Arial Narrow', Arial, sans-serif";

/** Where everything stands on the front, in W (x from the left, y down from the lane's level). */
export const FACE = {
  hr: 0.055, // the rails' ends stand this far above the lane
  hc: 1.5, // the face runs down to the floor (was 1.2: a taller cabinet gives the paper room to hang, CONTRACT.md section 40; keep in step with machineDims in relief.js)
  lip: { y0: 0, y1: 0.07, d: 0.03 }, // the yellow lip across the top, standing out by d
  post: 0.03, // the yellow posts at the corners
  panel: { x0: 0.05, x1: 0.95, y0: 0.1, y1: 0.585, d: 0.012 },
  window: { x0: 0.065, x1: 0.935, y0: 0.112, y1: 0.352, d: 0.006 },
  rail: { x0: 0.065, x1: 0.935, y0: 0.368, y1: 0.384 },
  left: { x0: 0.065, x1: 0.325, y0: 0.405, y1: 0.572, d: 0.012 },
  right: { x0: 0.675, x1: 0.935, y0: 0.405, y1: 0.572, d: 0.012 },
  door: { x0: 0.335, x1: 0.665, y0: 0.405, y1: 0.585, d: 0.014 },
  leave: { x0: 0.095, x1: 0.295, y0: 0.482, y1: 0.552, d: 0.018 },
  play: { x0: 0.705, x1: 0.905, y0: 0.448, y1: 0.552, d: 0.024 },
  plate: { x0: 0.4, x1: 0.6, y0: 0.5, y1: 0.55 }, // the count's plate and "tear off" line, on the door
  bezel: { x0: 0.352, x1: 0.648, y0: 0.562, y1: 0.585, d: 0.03 }, // the dispenser's mouth
  slot: { x: 0.5, y: 0.575, w: 0.14 }, // the paper leaves here
  seam: 0.64,
  kick: { y0: 1.375, y1: 1.5, d: 0.012 }, // the kick plate stays 0.125 high, at the foot (CONTRACT.md section 40)
};

export const ATLAS_W = 1536;
export const ATLAS_H = Math.round(((FACE.hr + FACE.hc) * ATLAS_W) | 0);

/** Atlas texture coordinates of a point on the face: X along the width (0..W), Z up from the lane's level. */
export function faceUV(X, Z, W) {
  return [X / W, (FACE.hr - Z / W) / (FACE.hr + FACE.hc)];
}

function mk(w, h) {
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(w));
  cv.height = Math.max(1, Math.round(h));
  return cv;
}

/** The atlas's pixel for a face coordinate. */
function px(f) {
  return f * ATLAS_W;
}
function py(f) {
  return (f + FACE.hr) * ATLAS_W;
}

// ---------------------------------------------------------------------------- the static atlas

/** Paint the cabinet's front: the red face with the panel, the posts, the lip and the kick plate. */
export function paintFaceAtlas(cv) {
  const c = cv.getContext('2d');
  const FW = ATLAS_W;
  const unit = FW / 24;
  const rng = makeRng(7001);
  c.clearRect(0, 0, cv.width, cv.height);
  // The whole face in worn red enamel (the part above the lane's level is the rails' ends: painted over in yellow below).
  weatherRed(c, 0, py(0), FW, py(FACE.hc), makeRng(7002), { density: 1.1, unit });
  c.fillStyle = lin(c, 0, py(0), 0, py(FACE.hc), [[0, 'rgba(255,230,200,0.06)'], [0.5, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.25)']]);
  c.fillRect(0, py(0), FW, py(FACE.hc) - py(0));

  // The panel: a board a little redder than the face, its rim lit above and dark below.
  const P = FACE.panel;
  c.save();
  roundRectPath(c, px(P.x0), py(P.y0), px(P.x1 - P.x0), px(P.y1 - P.y0), 10);
  c.clip();
  weatherRed(c, px(P.x0), py(P.y0), px(P.x1), py(P.y1), makeRng(7003), { density: 0.8, unit });
  c.restore();
  c.strokeStyle = 'rgba(255,205,190,0.3)';
  c.lineWidth = 3;
  roundRectPath(c, px(P.x0), py(P.y0), px(P.x1 - P.x0), px(P.y1 - P.y0), 10);
  c.stroke();
  c.strokeStyle = 'rgba(14,2,2,0.6)';
  c.lineWidth = 2;
  roundRectPath(c, px(P.x0) - 2, py(P.y0) - 2, px(P.x1 - P.x0) + 4, px(P.y1 - P.y0) + 4, 12);
  c.stroke();

  // The result window: the frame and a dark glass (the words are a canvas of their own, laid over it).
  {
    const w = FACE.window;
    c.fillStyle = '#080605';
    roundRectPath(c, px(w.x0) - 7, py(w.y0) - 7, px(w.x1 - w.x0) + 14, px(w.y1 - w.y0) + 14, 11);
    c.fill();
    c.strokeStyle = '#2a2a2e';
    c.lineWidth = 3;
    c.stroke();
  }
  // The yellow rail across the panel, scuffed to the wood.
  {
    const r = FACE.rail;
    c.fillStyle = lin(c, 0, py(r.y0), 0, py(r.y1), [[0, '#ffe07a'], [0.5, '#f2c230'], [1, '#b98c14']]);
    roundRectPath(c, px(r.x0), py(r.y0), px(r.x1 - r.x0), py(r.y1) - py(r.y0), 4);
    c.fill();
    c.fillStyle = 'rgba(0,0,0,0.5)';
    c.fillRect(px(r.x0), py(r.y1), px(r.x1 - r.x0), 2);
  }
  // The steel blocks (the lane's own stamped alloy), barrel locks and a coin slit.
  for (const [key, seed] of [['left', 11], ['right', 12]]) {
    const b = FACE[key];
    const x = px(b.x0);
    const y = py(b.y0);
    const w = px(b.x1 - b.x0);
    const h = py(b.y1) - py(b.y0);
    paintAlloyPlate(c, { r: h * 0.3 }, x, y, w, h, makeRng(7010 + seed));
    c.fillStyle = 'rgba(40,34,30,0.18)';
    roundRectPath(c, x, y, w, h, 8);
    c.fill();
    barrelLock(c, x + w / 2, y + h * 0.17, h * 0.085);
    if (key === 'left') {
      c.fillStyle = '#050505';
      roundRectPath(c, x + w * 0.22, y + h * 0.33, w * 0.56, 5, 2);
      c.fill();
      c.fillStyle = 'rgba(255,255,255,0.5)';
      c.fillRect(x + w * 0.22, y + h * 0.33 + 6, w * 0.56, 1.4);
    }
  }
  // The door: black, with a speaker grille, a lock, the lock's screws.
  {
    const d = FACE.door;
    const x = px(d.x0);
    const y = py(d.y0);
    const w = px(d.x1 - d.x0);
    const h = py(d.y1) - py(d.y0);
    c.fillStyle = lin(c, 0, y, 0, y + h, [[0, '#1f1f23'], [0.4, '#121214'], [1, '#09090a']]);
    roundRectPath(c, x, y, w, h, 7);
    c.fill();
    c.strokeStyle = 'rgba(255,255,255,0.12)';
    c.lineWidth = 1.5;
    roundRectPath(c, x + 1, y + 1, w - 2, h - 2, 7);
    c.stroke();
    const gx = x + w * 0.07;
    const gw = w * 0.66;
    const gy = y + h * 0.1;
    const gh = h * 0.2;
    c.fillStyle = '#050505';
    roundRectPath(c, gx, gy, gw, gh, 4);
    c.fill();
    for (let yy = gy + 4; yy < gy + gh - 3; yy += gh / 7) {
      c.fillStyle = '#34343a';
      c.fillRect(gx + 3, yy, gw - 6, 2);
    }
    for (let xx = gx + gw * 0.05; xx < gx + gw; xx += gw / 13) {
      c.fillStyle = '#050505';
      c.fillRect(xx, gy, gw / 52, gh);
    }
    barrelLock(c, x + w * 0.86, gy + gh / 2, gh * 0.4);
    for (const [sx, sy] of [[x + 12, y + 12], [x + w - 12, y + 12], [x + 12, y + h * 0.7], [x + w - 12, y + h * 0.7]]) paintScrew(c, sx, sy, 4.5, makeRng(sx + sy));
  }
  // The seam where the lower front's boards meet, and the screws along it.
  {
    const y = py(FACE.seam);
    c.fillStyle = 'rgba(20,4,4,0.55)';
    c.fillRect(0, y, FW, 3);
    c.fillStyle = 'rgba(255,200,190,0.2)';
    c.fillRect(0, y + 3, FW, 2);
    const srng = makeRng(7005);
    const pitch = FW / 12;
    for (let x = pitch / 2; x < FW; x += pitch) paintScrew(c, x, y - 13, 6.5, srng);
  }
  // The panel's own screws, along its foot.
  {
    const srng = makeRng(7006);
    const n = 8;
    for (let i = 0; i < n; i++) paintScrew(c, px(P.x0) + ((px(P.x1 - P.x0)) * (i + 0.5)) / n, py(P.y1) + 17, 5.5, srng);
  }
  // The kick plate: the lane's stamped alloy, dulled, with shoe marks.
  paintKick(c, 0, py(FACE.kick.y0), FW, py(FACE.kick.y1) - py(FACE.kick.y0), makeRng(7007));
  // Shadow under the panel and under the lip.
  c.fillStyle = lin(c, 0, py(P.y1), 0, py(P.y1) + 26, [[0, 'rgba(0,0,0,0.45)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(px(P.x0), py(P.y1), px(P.x1 - P.x0), 26);

  // The yellow trim: the lip across the top and a post at each corner, painted by the lane's rail painter.
  const lipH = py(FACE.lip.y1) - py(FACE.lip.y0);
  paintTrim(c, 0, py(FACE.lip.y0), FW, py(FACE.lip.y0) + lipH, true, 1, makeRng(7008), 1);
  const postW = px(FACE.post);
  paintTrim(c, 0, py(FACE.lip.y1), postW, py(FACE.kick.y0), false, 1, makeRng(7009), 1);
  paintTrim(c, FW - postW, py(FACE.lip.y1), FW, py(FACE.kick.y0), false, -1, makeRng(7010), 1);
  // The rails' ends above the lane's level: the same yellow, from the rail's own corner of the picture.
  for (const [x0, x1, dir, s] of [[0, px(0.16), 1, 7021], [FW - px(0.16), FW, -1, 7022]]) {
    paintTrim(c, x0, 0, x1, py(0), false, dir, makeRng(s), 1);
  }
  // Worn through at the corners: bare wood where the trim meets the lip.
  const crng = makeRng(7011);
  for (const [x, dir] of [[2, 1], [FW - 2, -1]]) {
    paintChip(c, x, py(FACE.lip.y0) + lipH * 0.5, unit * 0.2, dir, crng, true);
    paintChip(c, x, py(FACE.lip.y0) + lipH * 0.9, unit * 0.12, dir, crng, true);
  }
  for (const x of [postW, FW - postW]) {
    paintChip(c, x, py(FACE.kick.y0) - 8, unit * 0.22, x < FW / 2 ? 1 : -1, crng, true);
    paintChip(c, x, py(FACE.lip.y1) + lipH * 1.4, unit * 0.16, x < FW / 2 ? 1 : -1, crng, false);
  }
  // Under the lip: a dark shadow on the face.
  c.fillStyle = lin(c, 0, py(FACE.lip.y1), 0, py(FACE.lip.y1) + 40, [[0, 'rgba(0,0,0,0.5)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(postW, py(FACE.lip.y1), FW - 2 * postW, 40);

  // The wear laid over the panel (the same hand as before), composited from a canvas of its own.
  const pw = Math.round(px(P.x1 - P.x0));
  const ph = Math.round(py(P.y1) - py(P.y0));
  const wear = mk(pw, ph);
  const rel = (r) => ({ x: px(r.x0) - px(P.x0), y: py(r.y0) - py(P.y0), w: px(r.x1 - r.x0), h: py(r.y1) - py(r.y0) });
  paintPanelWear(wear.getContext('2d'), pw, ph, {
    window: rel(FACE.window), left: rel(FACE.left), right: rel(FACE.right), door: rel(FACE.door), leave: rel(FACE.leave), play: rel(FACE.play), rail: rel(FACE.rail),
  }, 1);
  c.drawImage(wear, px(P.x0), py(P.y0));
  return cv;
}

function barrelLock(c, x, y, r) {
  c.fillStyle = 'rgba(0,0,0,0.45)';
  c.beginPath();
  c.arc(x + 1, y + 2, r * 1.05, 0, TAU);
  c.fill();
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, '#26262a');
  g.addColorStop(0.3, '#26262a');
  g.addColorStop(0.35, '#8c9197');
  g.addColorStop(0.6, '#eceff1');
  g.addColorStop(0.68, '#6c7178');
  g.addColorStop(1, '#3b3e43');
  c.fillStyle = g;
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
  c.fill();
  c.save();
  c.translate(x, y);
  c.rotate(0.42);
  c.fillStyle = '#0a0a0b';
  c.fillRect(-r * 0.09, -r * 0.45, r * 0.18, r * 0.9);
  c.restore();
}

// ---------------------------------------------------------------------------- the words

function fit(c, text, weight, size, maxW) {
  let s = size;
  for (let i = 0; i < 14; i++) {
    c.font = `${weight} ${s}px ${COND}`;
    if (c.measureText(text).width <= maxW) break;
    s *= 0.92;
  }
  return s;
}

/** Letters spaced by `track` px (a canvas that has no letterSpacing still can), centred on cx. */
function spaced(c, text, cx, y, track, mode = 'fill') {
  let w = 0;
  const ws = [];
  for (const ch of text) {
    const cw = c.measureText(ch).width;
    ws.push(cw);
    w += cw + track;
  }
  w -= track;
  let x = cx - w / 2;
  c.textAlign = 'left';
  let i = 0;
  for (const ch of text) {
    if (mode === 'stroke') c.strokeText(ch, x, y);
    else c.fillText(ch, x, y);
    x += ws[i++] + track;
  }
  c.textAlign = 'center';
  return w;
}

function wrapLines(c, text, maxW) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const wd of words) {
    const t = cur ? `${cur} ${wd}` : wd;
    if (c.measureText(t).width <= maxW || !cur) cur = t;
    else {
      lines.push(cur);
      cur = wd;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

export const WINDOW_W = 1336;
export const WINDOW_H = Math.round((WINDOW_W * (FACE.window.y1 - FACE.window.y0)) / (FACE.window.x1 - FACE.window.x0));

/**
 * The result window: dark glass, the headline glowing amber, the verdict, the lines of what the tickets are for, and
 * (when the buttons are locked) the reason, in a dimmer red amber. `r` is { headline, sub, receipt, note }.
 */
export function paintWindow(cv, r) {
  const c = cv.getContext('2d');
  const w = cv.width;
  const h = cv.height;
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, w, h);
  roundRectPath(c, 0, 0, w, h, 9);
  c.clip();
  const bg = c.createRadialGradient(w / 2, h * 0.3, 0, w / 2, h * 0.3, w * 0.62);
  bg.addColorStop(0, '#231a13');
  bg.addColorStop(0.6, '#0a0806');
  bg.addColorStop(1, '#030303');
  c.fillStyle = bg;
  c.fillRect(0, 0, w, h);
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  const pad = w * 0.05;
  const headline = String(r.headline || '').toUpperCase();
  const sub = String(r.sub || '').toUpperCase();
  const receipt = String(r.receipt || '').toUpperCase();
  const note = String(r.note || '').toUpperCase();
  // headline
  const hs = fit(c, headline, 800, h * 0.3, w - 2 * pad);
  const hy = h * (note ? 0.27 : 0.33) + hs * 0.3;
  c.font = `800 ${hs}px ${COND}`;
  for (const [blur, col, a] of [[hs * 0.75, 'rgba(255,80,0,0.4)', 1], [hs * 0.35, 'rgba(255,140,20,0.95)', 1], [hs * 0.1, '#ffd18a', 1]]) {
    c.shadowColor = col;
    c.shadowBlur = blur;
    c.fillStyle = '#ffb64a';
    c.globalAlpha = a;
    spaced(c, headline, w / 2, hy, hs * 0.06);
  }
  c.globalAlpha = 1;
  c.shadowBlur = 0;
  c.fillStyle = '#ffb64a';
  spaced(c, headline, w / 2, hy, hs * 0.06);
  // the verdict
  let y = hy + h * 0.15;
  if (sub) {
    const ss = fit(c, sub, 600, h * 0.085, w - 2 * pad);
    c.font = `600 ${ss}px ${COND}`;
    c.fillStyle = 'rgba(234,223,196,0.9)';
    c.shadowColor = 'rgba(255,200,120,0.35)';
    c.shadowBlur = 6;
    spaced(c, sub, w / 2, y, ss * 0.16);
    c.shadowBlur = 0;
    y += h * 0.11;
  }
  if (receipt) {
    const rs = fit(c, receipt, 600, h * 0.075, w - 2 * pad);
    c.font = `600 ${rs}px ${COND}`;
    c.fillStyle = 'rgba(234,223,196,0.78)';
    spaced(c, receipt, w / 2, y, rs * 0.1);
    y += h * 0.1;
  }
  if (note) {
    const ns = h * 0.072;
    c.font = `700 ${ns}px ${COND}`;
    c.fillStyle = '#ff7a4a';
    c.shadowColor = 'rgba(255,60,20,0.7)';
    c.shadowBlur = 8;
    const lines = wrapLines(c, note, w - 2 * pad);
    let ny = h - h * 0.07 - (lines.length - 1) * ns * 1.15;
    for (const ln of lines) {
      spaced(c, ln, w / 2, ny, ns * 0.08);
      ny += ns * 1.15;
    }
    c.shadowBlur = 0;
  }
  // glass: a diagonal sheen, then the lane's own wear
  c.fillStyle = lin(c, 0, 0, w * 0.45, h, [[0, 'rgba(255,255,255,0.11)'], [0.7, 'rgba(255,255,255,0.03)'], [0.71, 'rgba(255,255,255,0)']]);
  c.fillRect(0, 0, w, h);
  paintGlassWear(c, { x: 0, y: 0, w, h }, makeRng(9101));
  const vg = c.createRadialGradient(w / 2, h / 2, h * 0.5, w / 2, h / 2, w * 0.62);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.55)');
  c.fillStyle = vg;
  c.fillRect(0, 0, w, h);
  c.restore();
  return cv;
}

export const PLATE_W = 512;
export const PLATE_H = Math.round((PLATE_W * (FACE.plate.y1 - FACE.plate.y0)) / (FACE.plate.x1 - FACE.plate.x0));

/** The ticket plate on the door: a steel plate with the count, and "tear off your tickets" under it when it is due. */
export function paintPlateTex(cv, count, tear) {
  const c = cv.getContext('2d');
  const w = cv.width;
  const h = cv.height;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = lin(c, 0, 0, 0, h, [[0, '#17171a'], [1, '#0d0d0f']]);
  c.fillRect(0, 0, w, h);
  const ph = h * 0.52;
  c.fillStyle = lin(c, 0, 0, w, 0, [[0, '#8b9096'], [0.28, '#d6dade'], [0.52, '#aeb3b9'], [0.78, '#cdd1d6'], [1, '#868b92']]);
  roundRectPath(c, w * 0.12, 2, w * 0.76, ph, 3);
  c.fill();
  c.strokeStyle = 'rgba(0,0,0,0.45)';
  c.lineWidth = 1;
  c.stroke();
  c.fillStyle = 'rgba(255,255,255,0.6)';
  c.fillRect(w * 0.12 + 2, 3, w * 0.76 - 4, 1.2);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const text = String(count || '').toUpperCase();
  if (text) {
    const s = fit(c, text, 700, ph * 0.6, w * 0.7);
    c.font = `700 ${s}px ${COND}`;
    c.fillStyle = '#2a2d31';
    c.shadowColor = 'rgba(255,255,255,0.6)';
    c.shadowOffsetY = 1;
    spaced(c, text, w / 2, 2 + ph / 2 + 1, s * 0.1);
    c.shadowColor = 'transparent';
    c.shadowOffsetY = 0;
  }
  if (tear) {
    const t = 'TEAR OFF YOUR TICKETS';
    const s = fit(c, t, 700, h * 0.22, w * 0.9);
    c.font = `700 ${s}px ${COND}`;
    c.fillStyle = '#a9aeb5';
    c.shadowColor = '#000';
    c.shadowOffsetY = -1;
    spaced(c, t, w / 2, h * 0.76, s * 0.16);
    c.shadowColor = 'transparent';
    c.shadowOffsetY = 0;
  }
  return cv;
}

export const LEAVE_W = 400;
export const LEAVE_H = Math.round((LEAVE_W * (FACE.leave.y1 - FACE.leave.y0)) / (FACE.leave.x1 - FACE.leave.x0));
export const PLAY_W = 400;
export const PLAY_H = Math.round((PLAY_W * (FACE.play.y1 - FACE.play.y0)) / (FACE.play.x1 - FACE.play.x0));

/** The LEAVE button's cap: a dark push-plate. `dim` for locked. */
export function paintLeaveTex(cv, dim) {
  const c = cv.getContext('2d');
  const w = cv.width;
  const h = cv.height;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = lin(c, 0, 0, 0, h, [[0, '#44444a'], [0.5, '#2a2a2e'], [1, '#19191c']]);
  roundRectPath(c, 0, 0, w, h, h * 0.1);
  c.fill();
  c.strokeStyle = 'rgba(255,255,255,0.18)';
  c.lineWidth = 2;
  roundRectPath(c, 2, 2, w - 4, h - 4, h * 0.1);
  c.stroke();
  const rng = makeRng(8821);
  c.lineCap = 'round';
  for (let i = 0; i < 28; i++) {
    c.strokeStyle = `rgba(255,255,255,${0.04 + rng() * 0.12})`;
    c.lineWidth = 0.5 + rng() * 0.6;
    const x = rng() * w;
    const y = rng() * h;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + (rng() - 0.5) * 50, y + (rng() - 0.5) * 12);
    c.stroke();
  }
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const s = fit(c, 'LEAVE', 700, h * 0.36, w * 0.7);
  c.font = `700 ${s}px ${COND}`;
  c.fillStyle = dim ? '#6a6b70' : '#cfd0d4';
  c.shadowColor = 'rgba(0,0,0,0.9)';
  c.shadowOffsetY = -1;
  spaced(c, 'LEAVE', w / 2, h / 2, s * 0.18);
  c.shadowOffsetY = 0;
  c.shadowColor = 'transparent';
  if (dim) {
    c.fillStyle = 'rgba(0,0,0,0.38)';
    roundRectPath(c, 0, 0, w, h, h * 0.1);
    c.fill();
  }
  return cv;
}

/** The PLAY AGAIN button: a red plastic lens in a black bezel. `lit` is the lamp behind it (off when locked). */
export function paintPlayTex(cv, lit) {
  const c = cv.getContext('2d');
  const w = cv.width;
  const h = cv.height;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = lin(c, 0, 0, 0, h, [[0, '#2c2c31'], [1, '#0a0a0b']]);
  roundRectPath(c, 0, 0, w, h, h * 0.08);
  c.fill();
  const m = h * 0.07;
  const lw = w - 2 * m;
  const lh = h - 2 * m;
  c.save();
  roundRectPath(c, m, m, lw, lh, h * 0.05);
  c.clip();
  const g = c.createRadialGradient(w / 2, h * 0.52, 0, w / 2, h * 0.52, lw * 0.62);
  if (lit) {
    g.addColorStop(0, '#ff9a86');
    g.addColorStop(0.32, '#ff4d3c');
    g.addColorStop(0.62, '#d4211d');
    g.addColorStop(1, '#6d0a08');
  } else {
    g.addColorStop(0, '#6a2b27');
    g.addColorStop(0.4, '#4a1816');
    g.addColorStop(1, '#220808');
  }
  c.fillStyle = g;
  c.fillRect(m, m, lw, lh);
  c.fillStyle = lin(c, 0, m, 0, m + lh * 0.45, [[0, lit ? 'rgba(255,255,255,0.6)' : 'rgba(255,255,255,0.14)'], [1, 'rgba(255,255,255,0.04)']]);
  roundRectPath(c, m + lw * 0.05, m, lw * 0.9, lh * 0.42, h * 0.05);
  c.fill();
  c.fillStyle = lin(c, 0, m + lh * 0.7, 0, m + lh, [[0, 'rgba(70,0,0,0)'], [1, 'rgba(70,0,0,0.5)']]);
  c.fillRect(m, m + lh * 0.7, lw, lh * 0.3);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const s = fit(c, 'PLAY', 800, lh * 0.3, lw * 0.7);
  c.font = `800 ${s}px ${COND}`;
  c.fillStyle = lit ? '#ffe9e2' : '#a58a86';
  c.shadowColor = lit ? 'rgba(255,215,195,0.55)' : 'transparent';
  c.shadowBlur = lit ? 5 : 0;
  spaced(c, 'PLAY', w / 2, m + lh * 0.38, s * 0.09);
  spaced(c, 'AGAIN', w / 2, m + lh * 0.7, s * 0.09);
  c.shadowBlur = 0;
  c.restore();
  const rng = makeRng(8822);
  c.lineCap = 'round';
  for (let i = 0; i < 14; i++) {
    c.strokeStyle = `rgba(255,${200 + ((rng() * 40) | 0)},${190 + ((rng() * 40) | 0)},${0.1 + rng() * 0.2})`;
    c.lineWidth = 0.5 + rng() * 0.5;
    const x = m + rng() * lw;
    const y = m + rng() * lh;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + (rng() - 0.5) * 30, y + (rng() - 0.5) * 10);
    c.stroke();
  }
  return cv;
}

// ---------------------------------------------------------------------------- the room

/** The room's back wall (the lane's own paintRoom wall: dim papered wall over wood panelling). */
export function paintWallTex(cv, paintRoom) {
  const c = cv.getContext('2d');
  const w = cv.width;
  const h = cv.height;
  paintRoom(c, { vw: w, vh: h, roomFloorY: Math.round(h * 1.07) }, 1, 4243);
  // the rest of the room is dark: fall away at the top and the corners
  const vg = c.createRadialGradient(w / 2, h * 0.55, h * 0.1, w / 2, h * 0.55, w * 0.7);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.7)');
  c.fillStyle = vg;
  c.fillRect(0, 0, w, h);
  return cv;
}

/** A tiling arcade carpet: the lane's own confetti carpet, with the corners left alone so it repeats without a seam. */
export function paintCarpetTile(size) {
  return bakeBackdrop(size, size, { tile: true });
}

/** The worn patch in front of the machine, as a transparent decal. */
export function paintWornDecal(cv, paintWorn) {
  const c = cv.getContext('2d');
  const w = cv.width;
  const h = cv.height;
  c.clearRect(0, 0, w, h);
  c.save();
  paintWorn(c, w / 2, h / 2, w * 0.46, h * 0.46, makeRng(7013));
  c.restore();
  return cv;
}

/** A soft dark oval: the machine's shadow on the floor, as a decal. */
export function paintShadowDecal(cv) {
  const c = cv.getContext('2d');
  const w = cv.width;
  const h = cv.height;
  c.clearRect(0, 0, w, h);
  c.save();
  c.translate(w / 2, h / 2);
  c.scale(w / 2, h / 2);
  const sg = c.createRadialGradient(0, 0, 0, 0, 0, 1);
  sg.addColorStop(0, 'rgba(0,0,0,0.85)');
  sg.addColorStop(0.55, 'rgba(0,0,0,0.55)');
  sg.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = sg;
  c.fillRect(-1, -1, 2, 2);
  c.restore();
  return cv;
}

export { glow };
