// The machine's front, as a scene (CONTRACT 33.5): when a game of Skee Ball ends the lane tips away
// above, and the result panel (front.js) sits in the lower front of the cabinet, standing on the
// arcade carpet, with the ticket strip hanging from its dispenser to the floor.
//
//   const scene = createCabinetScene({ canvas, front, machine, view });
//   scene.show();   // the lane tips back (about a second), the cabinet fades in
//   scene.hide();   // and back
//   scene.dispose();
//
// Three layers, bottom to top:
//   1. room    (z-index -1, under the game canvas): the wall and the carpet, painted by `paintRoom`.
//   2. the game canvas itself, which gets a CSS 3D transform (perspective, rotateX, scale, translate) and
//      a clip to the machine's own rectangle, so only the machine tips and the room shows around it.
//   3. front   (z-index 5, under the corner menu button, which is 6, and the ticket stack, which is 30):
//      the cabinet (lip, face, angled side walls, kick plate, shadow, a worn patch of carpet), the panel,
//      the wear laid over the panel, and the strip at the dispenser slot. Not a modal and no dim.
//
// All the weathering uses the lane's own painters from view.js (rails, chips, screws, alloy plates, the
// carpet backdrop, the seeded generator), so the front is the same hand as the lane; every random
// stream is seeded, so it is the same every time. Pieces are painted once per size (and pixel ratio) and
// only repainted when the screen changes. This module touches `document` only inside functions, so it
// imports under node (the layout and tilt maths are pure and exported).

import { makeRng, lin, glow, roundRectPath, paintChip, paintScrew, paintAlloyPlate, paintRail, bakeBackdrop } from './view.js';

const TAU = Math.PI * 2;
const STYLE_ID = 'alley-scene-styles';
export const TILT_MS = 1000;
export const TIX_STYLES = ['carpet', 'edge'];
const OLD_TIX = { pile: 'carpet', bunch: 'edge', slump: 'edge' }; // the names of 33.6 map over (35.4)
const normTix = (v) => (TIX_STYLES.includes(v) ? v : OLD_TIX[v] || null);

// How wide the 3D paper draws, as a share of the dispenser bezel's width (a ticket comes out at about
// 0.9 of this). Smaller puts the camera further back: the pile then sits on the carpet in view.
const PAPER_SCALE = +(typeof location !== 'undefined' && new URLSearchParams(location.search).get('paperScale')) || 0.5;

/** Where the tickets land: `?tix=carpet|edge` on the page, else localStorage 'recRoom.dev.alleyTix', else 'carpet' (CONTRACT 35.4). */
export function tixStyleFromPage() {
  try {
    const q = normTix(new URLSearchParams(location.search).get('tix'));
    if (q) return q;
    const v = normTix(localStorage.getItem('recRoom.dev.alleyTix'));
    if (v) return v;
  } catch {
    /* no page, no storage: the default */
  }
  return 'carpet';
}
const EASE = 'cubic-bezier(0.45, 0, 0.25, 1)';

// Where things stand, as fractions of the screen's height (CONTRACT 33.5).
export const LIP = 0.085; // the machine's near end meets the lip here (raised 2026-12-15: more room for the paper to come out)
export const PANEL_TOP = 0.1;
export const PANEL_BOTTOM = 0.38; // the dispenser slot
export const FLOOR = 0.74; // the foot of the cabinet, where the carpet begins in front of it: room below for the paper pile (CONTRACT 35)
const TOP_AIM = 0.02; // the tipped lane's far end reaches this far from the top, when the angle allows

// ---------------------------------------------------------------------------- layout and tilt (pure)

/**
 * Where everything stands on a screen of vw x vh (CSS px). `nat` is the panel's natural size {w, h} in
 * px (front.js lays it out at about 400-560 px wide and 253 px tall); it is scaled to fill the box
 * between PANEL_TOP and PANEL_BOTTOM, as wide as the face allows.
 */
export function sceneLayout(vw, vh, nat, style = 'carpet') {
  const onCarpet = style === 'carpet';
  const portrait = vh >= vw;
  const lipY = Math.round(LIP * vh);
  const roomFloorY = Math.round(FLOOR * vh); // where the room's floor meets the wall, behind the machine
  const floorY = onCarpet ? roomFloorY : vh; // edge: the screen's bottom edge is the floor
  const railH = Math.max(10, Math.round(0.022 * vh));
  const postW = Math.max(8, Math.round(0.018 * vh));
  const faceW = Math.round(portrait ? 0.75 * vw : 0.52 * vw);
  const fx0 = Math.round((vw - faceW) / 2);
  const fx1 = fx0 + faceW;
  const wallW = Math.round(portrait ? (vw - faceW) / 2 : Math.min((vw - faceW) / 2, 0.14 * vw));
  const kickH = Math.max(30, Math.round(0.075 * vh));
  const boxTop = Math.round(PANEL_TOP * vh);
  const boxH = Math.round((PANEL_BOTTOM - PANEL_TOP) * vh);
  const natH = nat && nat.h > 0 ? nat.h : 253;
  const s = boxH / natH;
  const natW = Math.max(400, Math.min(560, (0.94 * faceW) / s));
  const panelW = natW * s;
  return {
    vw, vh, portrait, style, onCarpet, lipY, floorY, roomFloorY, railH, postW, faceW, fx0, fx1, wallW, kickH, kickY: floorY - kickH,
    panel: { x: Math.round((vw - panelW) / 2), y: boxTop, w: panelW, h: boxH, s, natW, natH },
  };
}

/**
 * The CSS 3D transform that tips the machine (its rectangle `m` on screen: left, top, right, bottom)
 * back until its near end lies along the lip, as wide as the face there. The transform origin is the
 * middle of the near end, so at the lip the width is exact (no perspective at that line), and the angle
 * is the one that lets the far end of the machine just reach the top of the screen (kept between 50 and
 * 78 degrees).
 */
export function tiltFor(m, L) {
  const mw = Math.max(1, m.right - m.left);
  const mh = Math.max(1, m.bottom - m.top);
  const s = L.faceW / mw;
  const P = Math.max(600, 0.9 * L.vh);
  const h = mh * s;
  const want = L.lipY - TOP_AIM * L.vh; // how far above the lip the far end should land
  const up = (deg) => {
    const a = (deg * Math.PI) / 180;
    return ((h * Math.cos(a)) * P) / (P + h * Math.sin(a));
  };
  let lo = 50;
  let hi = 78;
  let a = lo;
  if (up(hi) >= want) a = hi;
  else if (up(lo) <= want) a = lo;
  else {
    for (let i = 0; i < 30; i++) {
      a = (lo + hi) / 2;
      if (up(a) > want) lo = a;
      else hi = a;
    }
  }
  const cx = (m.left + m.right) / 2;
  const oy = m.bottom;
  return {
    s, a, P, cx, oy,
    tx: L.vw / 2 - cx,
    ty: L.lipY - oy,
    origin: `${cx}px ${oy}px`,
    transform: `translate(${L.vw / 2 - cx}px, ${L.lipY - oy}px) perspective(${P}px) rotateX(${a}deg) scale(${s})`,
    rest: `translate(0px, 0px) perspective(${P}px) rotateX(0deg) scale(1)`,
    clip: `inset(${m.top}px ${L.vw - m.right}px ${L.vh - m.bottom}px ${m.left}px)`,
    clipOpen: 'inset(0px 0px 0px 0px)',
  };
}

// ---------------------------------------------------------------------------- weathered paint

/** A scuffed, chipped brick-red enamel surface (the panel's red), worn the way the lane's rails are. */
export function weatherRed(c, x0, y0, x1, y1, rng, o = {}) {
  const w = x1 - x0;
  const h = y1 - y0;
  const dens = o.density === undefined ? 1 : o.density;
  const R = o.unit || 26; // what a ball radius is to the chips, in px
  c.save();
  c.beginPath();
  c.rect(x0, y0, w, h);
  c.clip();
  // The enamel, with the lamp's long sheen and an uneven tone.
  c.fillStyle = lin(c, 0, y0, 0, y1, [[0, '#a23b3f'], [0.4, '#8f2f33'], [1, '#6c2125']]);
  c.fillRect(x0, y0, w, h);
  c.fillStyle = lin(c, x0, 0, x1, 0, [[0, 'rgba(0,0,0,0.18)'], [0.2, 'rgba(0,0,0,0)'], [0.55, 'rgba(255,220,210,0.05)'], [0.8, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.2)']]);
  c.fillRect(x0, y0, w, h);
  for (let i = 0; i < w / 3; i++) {
    c.fillStyle = rng() < 0.5 ? 'rgba(0,0,0,0.035)' : 'rgba(255,200,190,0.03)';
    c.fillRect(x0 + rng() * w, y0, 1 + rng() * 2, h);
  }
  for (let i = 0; i < (w * h) / 9000; i++) {
    glow(c, x0 + rng() * w, y0 + rng() * h, 40 + rng() * 90, 30 + rng() * 70, rng() < 0.55 ? [86, 18, 22] : [214, 116, 104], 0.05 + rng() * 0.07);
  }
  // Wear: the paint thins and dulls along the edges, where hands and shoulders rub it.
  const edge = Math.min(w * 0.06, 36);
  for (let i = 0; i < (h / 34) * dens; i++) {
    glow(c, x0 + rng() * edge, y0 + rng() * h, 3 + rng() * 9, 16 + rng() * 50, [196, 132, 110], 0.1 + rng() * 0.16);
    glow(c, x1 - rng() * edge, y0 + rng() * h, 3 + rng() * 9, 16 + rng() * 50, [196, 132, 110], 0.1 + rng() * 0.16);
  }
  // Dulled where people lean: broad matte patches at the hips, either side of the middle.
  for (const fx of [0.22, 0.78]) {
    glow(c, x0 + w * (fx + (rng() - 0.5) * 0.08), y0 + h * (0.5 + rng() * 0.12), w * 0.17, h * 0.1, [186, 118, 104], 0.2 * dens);
  }
  // The foot of the machine, shoe height: scuffs worst here. Pale rubbed streaks, black rubber marks,
  // and long scuffs that go through the paint to the grey primer and the wood.
  const foot = y1 - h * 0.3;
  for (let i = 0; i < (w / 5) * dens; i++) {
    const x = x0 + rng() * w;
    const y = foot + (rng() * rng()) * h * 0.3 * 1.5 + h * 0.02;
    const len = 8 + rng() * 44;
    const ang = (rng() - 0.5) * 0.7;
    const k = rng();
    c.lineCap = 'round';
    if (k < 0.45) {
      c.strokeStyle = `rgba(255,205,190,${0.1 + rng() * 0.2})`;
      c.lineWidth = 0.6 + rng() * 0.8;
    } else if (k < 0.8) {
      c.strokeStyle = `rgba(28,8,8,${0.18 + rng() * 0.28})`;
      c.lineWidth = 1.2 + rng() * 2.6;
    } else {
      c.strokeStyle = rng() < 0.6 ? `rgba(128,118,108,${0.45 + rng() * 0.3})` : `rgba(176,128,70,${0.5 + rng() * 0.3})`;
      c.lineWidth = 1.2 + rng() * 2.4;
    }
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len * 0.5);
    c.stroke();
  }
  c.lineCap = 'butt';
  // Long scuffs to the wood, like the rails': a pale ellipse with a tapering edge.
  for (let i = 0; i < ((w * h) / 60000) * dens; i++) {
    const wx = x0 + rng() * w;
    const wy = y0 + h * (0.25 + 0.75 * (1 - rng() * rng()));
    const len = 14 + rng() * 44;
    const wd = 1.5 + rng() * 3;
    c.fillStyle = lin(c, wx - wd, 0, wx + wd * 2, 0, [[0, 'rgba(150,108,80,0)'], [0.4, `rgba(${rng() < 0.5 ? '150,108,80' : '130,124,118'},${0.35 + rng() * 0.3})`], [1, 'rgba(150,108,80,0)']]);
    c.beginPath();
    c.ellipse(wx, wy, wd * 1.6, len / 2, (rng() - 0.5) * 0.5, 0, TAU);
    c.fill();
  }
  // Grime: soot along the foot, in the corners, and drips from the lip.
  c.fillStyle = lin(c, 0, y1 - h * 0.1, 0, y1, [[0, 'rgba(24,8,6,0)'], [1, 'rgba(24,8,6,0.55)']]);
  c.fillRect(x0, y1 - h * 0.1, w, h * 0.1);
  c.fillStyle = lin(c, 0, y0, 0, y0 + h * 0.06, [[0, 'rgba(24,8,6,0.5)'], [1, 'rgba(24,8,6,0)']]);
  c.fillRect(x0, y0, w, h * 0.06);
  for (const [gx, gy] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) glow(c, gx, gy, w * 0.14, h * 0.1, [20, 6, 4], 0.42);
  for (let i = 0; i < (w / 55) * dens; i++) {
    const x = x0 + rng() * w;
    const len = 20 + rng() * h * 0.22;
    const wd = 1.5 + rng() * 3;
    c.fillStyle = lin(c, 0, y0, 0, y0 + len, [[0, `rgba(30,10,8,${0.18 + rng() * 0.16})`], [1, 'rgba(30,10,8,0)']]);
    c.fillRect(x, y0, wd, len);
  }
  c.fillStyle = 'rgba(36,12,8,0.4)';
  c.beginPath();
  for (let i = 0; i < (w * h) / 700; i++) c.rect(x0 + rng() * w, y0 + rng() * h, 0.7 + rng() * 1.1, 0.7 + rng() * 1.1);
  c.fill();
  // Chips: along both edges mostly (and low), a few in the field; to the wood or the grey primer.
  const nChip = Math.round((h / 36) * dens);
  for (let i = 0; i < nChip; i++) {
    const k = rng();
    const sz = (0.07 + rng() * 0.2) * R;
    const ey = y0 + 6 + (k < 0.5 ? rng() : 1 - rng() * rng()) * (h - 12);
    const wood = rng() < 0.6;
    if (k < 0.4) paintChip(c, x0, ey, sz, 1, rng, wood);
    else if (k < 0.8) paintChip(c, x1, ey, sz, -1, rng, wood);
    else paintChip(c, x0 + w * (0.1 + 0.8 * rng()), ey, sz * 0.6, rng() < 0.5 ? 1 : -1, rng, wood);
  }
  // Dents and cracked paint: small, here and there.
  for (let i = 0; i < ((w * h) / 30000) * dens; i++) {
    const x = x0 + rng() * w;
    const y = y0 + rng() * h;
    const rr = 1.5 + rng() * 2.5;
    c.fillStyle = 'rgba(20,6,6,0.35)';
    c.beginPath();
    c.arc(x + 0.6, y + 0.8, rr, 0, TAU);
    c.fill();
    c.fillStyle = 'rgba(255,200,190,0.28)';
    c.beginPath();
    c.arc(x - 0.5, y - 0.6, rr * 0.7, Math.PI, TAU * 0.95);
    c.fill();
  }
  c.restore();
}

/** The kick plate: the lane's own stamped alloy, dulled, with shoe marks and scratches. */
export function paintKick(c, x, y, w, h, rng) {
  paintAlloyPlate(c, { r: h * 0.9 }, x, y, w, h, rng);
  c.save();
  roundRectPath(c, x, y, w, h, h * 0.2);
  c.clip();
  c.fillStyle = 'rgba(44,34,30,0.34)';
  c.fillRect(x, y, w, h);
  c.fillStyle = lin(c, 0, y, 0, y + h, [[0, 'rgba(0,0,0,0.12)'], [0.5, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.38)']]);
  c.fillRect(x, y, w, h);
  for (let i = 0; i < w / 40; i++) glow(c, x + rng() * w, y + h * (0.4 + rng() * 0.6), 14 + rng() * 40, 6 + rng() * 14, rng() < 0.7 ? [58, 42, 30] : [210, 205, 195], 0.14 + rng() * 0.14);
  // Shoe marks: scuffed arcs of black rubber, and the pale scrape of a toe.
  c.lineCap = 'round';
  for (let i = 0; i < w / 16; i++) {
    const cx = x + rng() * w;
    const cy = y + h * (0.2 + 0.8 * rng());
    const rad = 8 + rng() * 26;
    const a0 = rng() * TAU;
    const dark = rng() < 0.65;
    c.strokeStyle = dark ? `rgba(14,8,6,${0.16 + rng() * 0.32})` : `rgba(235,232,225,${0.12 + rng() * 0.25})`;
    c.lineWidth = dark ? 1.5 + rng() * 3.5 : 0.6 + rng() * 1;
    c.beginPath();
    c.arc(cx, cy, rad, a0, a0 + 0.5 + rng() * 1.1);
    c.stroke();
  }
  for (let i = 0; i < w / 6; i++) {
    c.strokeStyle = `rgba(${rng() < 0.6 ? '255,255,255' : '30,30,34'},${0.12 + rng() * 0.3})`;
    c.lineWidth = 0.4 + rng() * 0.5;
    const sx = x + rng() * w;
    const sy = y + rng() * h;
    c.beginPath();
    c.moveTo(sx, sy);
    c.lineTo(sx + (rng() - 0.5) * 36, sy + (rng() - 0.5) * 10);
    c.stroke();
  }
  c.lineCap = 'butt';
  for (const [gx, gy] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) glow(c, gx, gy, h * 0.9, h * 0.9, [26, 18, 10], 0.4);
  c.restore();
}

/** A rail of the lane (yellow enamel, aluminium strip, rivets, scuffs, chips) laid along a line. */
export function paintTrim(c, x0, y0, x1, y1, horizontal, dir, rng, dpr) {
  const g = { r: 34 };
  c.save();
  if (horizontal) {
    // Local x runs down the screen from the top edge, local y runs along the lip from its right end.
    c.translate(x1, y0);
    c.rotate(Math.PI / 2);
    paintRail(c, g, { xa: 0, xb: y1 - y0, ya: 0, yb: x1 - x0, dir: 1 }, rng, dpr);
  } else {
    paintRail(c, g, { xa: x0, xb: x1, ya: y0, yb: y1, dir }, rng, dpr);
  }
  c.restore();
}

// ---------------------------------------------------------------------------- the room

/** The wall (a dim papered wall over wood panelling) and the arcade carpet, behind the tipped lane. */
export function paintRoom(c, L, dpr, seed = 4242) {
  const { vw, vh } = L;
  const rng = makeRng(seed);
  const baseY = Math.round(L.roomFloorY - 0.07 * vh); // where the wall meets the carpet
  const chairY = Math.round(baseY - 0.2 * vh);
  c.save();
  c.scale(dpr, dpr);
  // Papered wall: deep maroon, a faint stripe, a lamp-lit centre and dark corners.
  c.fillStyle = '#1b0d10';
  c.fillRect(0, 0, vw, baseY);
  for (let x = 0; x < vw; x += 38) {
    c.fillStyle = (x / 38) % 2 ? 'rgba(90,30,38,0.12)' : 'rgba(0,0,0,0.14)';
    c.fillRect(x, 0, 19, chairY);
  }
  for (let i = 0; i < vw / 14; i++) glow(c, rng() * vw, rng() * chairY, 20 + rng() * 60, 40 + rng() * 140, rng() < 0.5 ? [0, 0, 0] : [120, 50, 40], 0.05 + rng() * 0.08);
  for (let i = 0; i < vw / 40; i++) {
    const x = rng() * vw;
    c.fillStyle = lin(c, 0, 0, 0, chairY, [[0, 'rgba(0,0,0,0)'], [0.6, `rgba(10,4,4,${0.12 + rng() * 0.14})`], [1, 'rgba(10,4,4,0)']]);
    c.fillRect(x, 0, 1.5 + rng() * 3, chairY);
  }
  // Wood panelling under a chair rail, scuffed low.
  c.fillStyle = lin(c, 0, chairY, 0, baseY, [[0, '#3a2012'], [1, '#22120a']]);
  c.fillRect(0, chairY, vw, baseY - chairY);
  for (let x = 0; x < vw; x += 74) {
    c.fillStyle = 'rgba(0,0,0,0.38)';
    c.fillRect(x, chairY + 8, 2, baseY - chairY - 8);
    c.fillStyle = 'rgba(255,200,140,0.07)';
    c.fillRect(x + 2, chairY + 8, 1.5, baseY - chairY - 8);
  }
  c.fillStyle = lin(c, 0, chairY - 6, 0, chairY + 8, [[0, '#5a3a20'], [0.4, '#8a5c34'], [1, '#2a170b']]);
  c.fillRect(0, chairY - 6, vw, 14);
  c.fillStyle = 'rgba(255,220,170,0.25)';
  c.fillRect(0, chairY - 6, vw, 1);
  for (let i = 0; i < vw / 10; i++) glow(c, rng() * vw, baseY - rng() * rng() * (baseY - chairY) * 0.6, 10 + rng() * 30, 5 + rng() * 14, rng() < 0.7 ? [10, 4, 2] : [180, 130, 80], 0.14 + rng() * 0.16);
  c.fillStyle = lin(c, 0, baseY - 12, 0, baseY + 2, [[0, '#1a0e07'], [1, '#080403']]);
  c.fillRect(0, baseY - 12, vw, 14);
  c.fillStyle = 'rgba(255,210,150,0.18)';
  c.fillRect(0, baseY - 12, vw, 1);
  const rg = c.createRadialGradient(vw / 2, vh * 0.3, 0, vw / 2, vh * 0.3, Math.max(vw, vh) * 0.7);
  rg.addColorStop(0, 'rgba(255,150,90,0.16)');
  rg.addColorStop(1, 'rgba(0,0,0,0.4)');
  c.fillStyle = rg;
  c.fillRect(0, 0, vw, baseY);
  // The carpet: the lane's own backdrop, at the same scale, from the baseboard down.
  const carpet = bakeBackdrop(Math.round(vw * dpr), Math.round(vh * dpr));
  c.drawImage(carpet, 0, Math.round(baseY * dpr), carpet.width, carpet.height - Math.round(baseY * dpr), 0, baseY, vw, vh - baseY);
  c.fillStyle = lin(c, 0, baseY, 0, baseY + 0.08 * vh, [[0, 'rgba(0,0,0,0.65)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(0, baseY, vw, 0.08 * vh);
  c.restore();
}

// ---------------------------------------------------------------------------- the cabinet

/** The worn patch of carpet in front of the machine: the confetti rubbed flat and dull, dirt, shoe prints. */
function paintWornPatch(c, L, rng) {
  const cx = L.vw / 2 + (rng() - 0.5) * 0.04 * L.vw;
  const cy = L.floorY + (L.vh - L.floorY) * 0.58;
  paintWorn(c, cx, cy, L.faceW * 0.4, (L.vh - L.floorY) * 0.34, rng);
}

/** A worn oval of carpet at (cx, cy), radii rx and ry (any units): the confetti rubbed flat, dirt, shoe prints. */
export function paintWorn(c, cx, cy, rx, ry, rng) {
  c.save();
  c.translate(cx, cy);
  c.scale(rx, ry);
  const gr = c.createRadialGradient(0, 0, 0, 0, 0, 1);
  gr.addColorStop(0, 'rgba(58,46,64,0.95)');
  gr.addColorStop(0.55, 'rgba(50,40,56,0.75)');
  gr.addColorStop(1, 'rgba(46,36,52,0)');
  c.fillStyle = gr;
  c.fillRect(-1, -1, 2, 2);
  c.restore();
  // Matted pile: short strokes all one way, a lighter sheen where the light catches it.
  c.save();
  c.beginPath();
  c.ellipse(cx, cy, rx * 0.95, ry * 0.95, 0, 0, TAU);
  c.clip();
  for (let i = 0; i < 260; i++) {
    const x = cx + (rng() - 0.5) * 2 * rx;
    const y = cy + (rng() - 0.5) * 2 * ry;
    c.strokeStyle = rng() < 0.5 ? 'rgba(150,130,170,0.10)' : 'rgba(0,0,0,0.18)';
    c.lineWidth = 0.7 + rng() * 1.2;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + 4 + rng() * 12, y + (rng() - 0.5) * 3);
    c.stroke();
  }
  glow(c, cx - rx * 0.2, cy - ry * 0.1, rx * 0.5, ry * 0.4, [170, 150, 190], 0.1);
  glow(c, cx + rx * 0.25, cy + ry * 0.15, rx * 0.3, ry * 0.3, [70, 46, 30], 0.35); // a dirt smudge
  // Shoe prints: pairs of dark scuffs where people stand to roll.
  for (let i = 0; i < 9; i++) {
    const x = cx + (rng() - 0.5) * 1.5 * rx;
    const y = cy + (rng() - 0.5) * 1.4 * ry;
    c.save();
    c.translate(x, y);
    c.rotate((rng() - 0.5) * 0.9);
    c.fillStyle = `rgba(10,6,8,${0.12 + rng() * 0.16})`;
    c.beginPath();
    c.ellipse(0, 0, 3 + rng() * 3, 7 + rng() * 5, 0, 0, TAU);
    c.fill();
    c.restore();
  }
  c.restore();
}

/** The cabinet's front: lip, face, angled side walls, kick plate, its shadow and the worn carpet. */
export function paintFront(c, L, dpr, seed = 7001) {
  const { vw, vh, lipY, floorY, railH, postW, fx0, fx1, wallW, kickY, kickH } = L;
  const unit = Math.max(16, vh / 38);
  c.save();
  c.scale(dpr, dpr);
  // The carpet's worn patch, then the machine's shadow on the floor.
  if (L.onCarpet) paintWornPatch(c, L, makeRng(seed + 11));
  c.save();
  if (!L.onCarpet) c.scale(0, 0); // no floor to cast onto: the edge of the screen is the floor
  c.translate(vw / 2, floorY + 2);
  c.scale(L.faceW / 2 + wallW * 0.85, 0.035 * vh);
  const sg = c.createRadialGradient(0, 0, 0, 0, 0, 1);
  sg.addColorStop(0, 'rgba(0,0,0,0.85)');
  sg.addColorStop(0.6, 'rgba(0,0,0,0.5)');
  sg.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = sg;
  c.fillRect(-1, -1, 2, 2);
  c.restore();

  // The side walls, angled in (as in the mockup): the wall's inner edge is the face's edge; its outer edge leans
  // out toward the floor and its foot lifts as it recedes.
  const inL = fx0 - postW;
  const inR = fx1 + postW;
  const topY = lipY + railH * 0.5;
  const lowOut = L.onCarpet ? floorY - 0.05 * (floorY - lipY) : floorY;
  const walls = [
    { poly: [[inL, topY], [inL - wallW * 0.7, topY], [inL - wallW * 0.92, lowOut], [inL, floorY]], dir: -1, x0: inL - wallW * 0.92, x1: inL, seed: 3 },
    { poly: [[inR, topY], [inR + wallW * 0.7, topY], [inR + wallW * 0.92, lowOut], [inR, floorY]], dir: 1, x0: inR, x1: inR + wallW * 0.92, seed: 4 },
  ];
  for (const wl of walls) {
    c.save();
    c.beginPath();
    wl.poly.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.closePath();
    c.clip();
    weatherRed(c, wl.x0, topY, wl.x1, floorY, makeRng(seed + wl.seed), { density: 1, unit });
    // Receding: dark toward the outer edge, and a little lit where it meets the face.
    const a = wl.dir < 0 ? wl.x0 : wl.x1;
    const b = wl.dir < 0 ? wl.x1 : wl.x0;
    c.fillStyle = lin(c, a, 0, b, 0, [[0, 'rgba(14,2,4,0.8)'], [0.65, 'rgba(14,2,4,0.35)'], [1, 'rgba(14,2,4,0.05)']]);
    c.fillRect(wl.x0, topY, wl.x1 - wl.x0, floorY - topY);
    // Duller and greyer further in (dust on the paint), a lit edge where the wall meets the yellow post,
    // and grime and scuffs along the foot.
    c.fillStyle = lin(c, a, 0, b, 0, [[0, 'rgba(90,80,84,0.34)'], [0.7, 'rgba(90,80,84,0.1)'], [1, 'rgba(90,80,84,0)']]);
    c.fillRect(wl.x0, topY, wl.x1 - wl.x0, floorY - topY);
    const edgeW = Math.max(6, wallW * 0.09);
    const e0 = wl.dir < 0 ? wl.x1 - edgeW : wl.x0;
    c.fillStyle = lin(c, wl.dir < 0 ? wl.x1 - edgeW : wl.x0 + edgeW, 0, wl.dir < 0 ? wl.x1 : wl.x0, 0, [[0, 'rgba(255,190,170,0)'], [1, 'rgba(255,190,170,0.26)']]);
    c.fillRect(e0, topY, edgeW, floorY - topY);
    c.fillStyle = lin(c, 0, floorY - 0.1 * (floorY - topY), 0, floorY, [[0, 'rgba(20,6,4,0)'], [1, 'rgba(20,6,4,0.6)']]);
    c.fillRect(wl.x0, floorY - 0.1 * (floorY - topY), wl.x1 - wl.x0, 0.1 * (floorY - topY));
    c.restore();
  }

  // The face.
  weatherRed(c, fx0, lipY, fx1, floorY, makeRng(seed + 1), { density: 1, unit });
  // The lamp falls off toward the floor and the corners.
  c.fillStyle = lin(c, 0, lipY, 0, floorY, [[0, 'rgba(255,230,200,0.07)'], [0.5, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.22)']]);
  c.fillRect(fx0, lipY, L.faceW, floorY - lipY);
  // Panel seams and the screws along them: where the lower front's boards meet.
  const seamY = Math.round(L.panel.y + L.panel.h + 0.045 * vh);
  const srng = makeRng(seed + 5);
  c.fillStyle = 'rgba(20,4,4,0.55)';
  c.fillRect(fx0, seamY, L.faceW, 1.6);
  c.fillStyle = 'rgba(255,200,190,0.2)';
  c.fillRect(fx0, seamY + 1.6, L.faceW, 1);
  const pitch = Math.max(46, L.faceW / 12);
  for (let x = fx0 + pitch / 2; x < fx1; x += pitch) paintScrew(c, x, seamY - 7, 3.6, srng);

  // The kick plate across the foot.
  paintKick(c, fx0 - postW, kickY, L.faceW + postW * 2, kickH, makeRng(seed + 6));
  if (L.onCarpet) {
    c.fillStyle = 'rgba(0,0,0,0.5)';
    c.fillRect(fx0 - postW, floorY, L.faceW + postW * 2, 2);
  }

  // The yellow trim: the lip across the top and a post at each corner, painted by the lane's rail painter.
  paintTrim(c, fx0 - postW - 8, lipY, fx1 + postW + 8, lipY + railH, true, 1, makeRng(seed + 7), dpr);
  paintTrim(c, inL, lipY + railH, fx0, kickY, false, 1, makeRng(seed + 8), dpr);
  paintTrim(c, fx1, lipY + railH, inR, kickY, false, -1, makeRng(seed + 9), dpr);
  // Worn through at the corners: bare wood where the trim meets the lip.
  const crng = makeRng(seed + 10);
  for (const [x, dir] of [[fx0 - postW - 8, 1], [fx1 + postW + 8, -1]]) {
    paintChip(c, x, lipY + railH * 0.5, 0.2 * unit, dir, crng, true);
    paintChip(c, x, lipY + railH * 0.9, 0.12 * unit, dir, crng, true);
  }
  for (const x of [inL, inR]) {
    paintChip(c, x + (x === inL ? 0 : postW), kickY - 4, 0.22 * unit, x === inL ? 1 : -1, crng, true);
    paintChip(c, x + (x === inL ? 0 : postW), lipY + railH * 2.2, 0.16 * unit, x === inL ? 1 : -1, crng, false);
  }
  // Under the lip: a dark shadow on the face.
  c.fillStyle = lin(c, 0, lipY + railH, 0, lipY + railH + 0.03 * vh, [[0, 'rgba(0,0,0,0.5)'], [1, 'rgba(0,0,0,0)']]);
  c.fillRect(fx0, lipY + railH, L.faceW, 0.03 * vh);
  // Over the lane above: the tipped far end falls away into the dark.
  c.fillStyle = lin(c, 0, 0, 0, lipY, [[0, 'rgba(6,3,4,0.8)'], [0.55, 'rgba(6,3,4,0.35)'], [1, 'rgba(6,3,4,0)']]);
  c.fillRect(0, 0, vw, lipY);
  c.restore();
}

// ---------------------------------------------------------------------------- wear over the panel

/** The result window's glass: a haze, dust, fingerprints and fine scratches, kept light so the lettering reads. `r` is { x, y, w, h }. */
export function paintGlassWear(c, r, rng) {
  c.save();
  roundRectPath(c, r.x, r.y, r.w, r.h, 4);
  c.clip();
  glow(c, r.x + r.w * 0.3, r.y + r.h * 0.2, r.w * 0.5, r.h * 0.6, [235, 226, 210], 0.07);
  glow(c, r.x + r.w * 0.8, r.y + r.h * 0.85, r.w * 0.35, r.h * 0.4, [220, 210, 195], 0.06);
  c.fillStyle = lin(c, 0, r.y + r.h * 0.6, 0, r.y + r.h, [[0, 'rgba(190,180,160,0)'], [1, 'rgba(190,180,160,0.1)']]);
  c.fillRect(r.x, r.y + r.h * 0.6, r.w, r.h * 0.4);
  for (let i = 0; i < 5; i++) {
    c.strokeStyle = `rgba(240,230,215,${0.04 + rng() * 0.04})`;
    c.lineWidth = 5 + rng() * 6;
    c.beginPath();
    c.arc(r.x + rng() * r.w, r.y + r.h * (0.5 + rng() * 0.5), 14 + rng() * 24, rng() * TAU, rng() * TAU + 1.6);
    c.stroke();
  }
  c.lineCap = 'round';
  for (let i = 0; i < r.w / 7; i++) {
    const x = r.x + rng() * r.w;
    const y = r.y + rng() * r.h;
    const len = 5 + rng() * (rng() < 0.15 ? 90 : 36);
    const ang = -0.6 + (rng() - 0.5) * 1.6;
    c.strokeStyle = `rgba(255,248,235,${0.05 + rng() * (rng() < 0.2 ? 0.3 : 0.14)})`;
    c.lineWidth = 0.4 + rng() * 0.5;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    c.stroke();
  }
  c.lineCap = 'butt';
  c.fillStyle = 'rgba(255,245,230,0.3)';
  c.beginPath();
  for (let i = 0; i < r.w * 0.4; i++) c.rect(r.x + rng() * r.w, r.y + rng() * r.h, 0.6 + rng() * 0.9, 0.6 + rng() * 0.9);
  c.fill();
  for (const [gx, gy] of [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]]) glow(c, gx, gy, r.w * 0.12, r.h * 0.3, [8, 5, 3], 0.5);
  c.restore();
}

/**
 * What CSS cannot paint over the panel: haze and fine scratches on the glass window, scratches and a
 * hand-polished patch on the steel by the buttons, grime in the corners, worn paint at the door's edges.
 * `W`, `H` is the canvas in CSS px; `R` the rectangles of the panel's parts in the same frame:
 * { window, left, right, door, leave, play, rail }, each { x, y, w, h }.
 */
export function paintPanelWear(c, W, H, R, dpr, seed = 9100) {
  const rng = makeRng(seed);
  c.save();
  c.scale(dpr, dpr);
  c.clearRect(0, 0, W, H);

  // The glass: a haze, dust, fingerprints and fine scratches, kept light so the lettering reads.
  paintGlassWear(c, R.window, rng);

  // The steel blocks: scratches everywhere, then the patch the hand has polished smooth by the button.
  for (const [key, btn] of [['left', R.leave], ['right', R.play]]) {
    const r = R[key];
    c.save();
    roundRectPath(c, r.x, r.y, r.w, r.h, 4);
    c.clip();
    c.lineCap = 'round';
    for (let i = 0; i < (r.w * r.h) / 260; i++) {
      const x = r.x + rng() * r.w;
      const y = r.y + rng() * r.h;
      const len = 3 + rng() * (rng() < 0.12 ? 40 : 14);
      const ang = (rng() - 0.5) * 2.2;
      c.strokeStyle = rng() < 0.55 ? `rgba(255,255,255,${0.2 + rng() * 0.35})` : `rgba(34,34,40,${0.14 + rng() * 0.3})`;
      c.lineWidth = 0.35 + rng() * 0.55;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      c.stroke();
    }
    c.lineCap = 'butt';
    // Hand-polished: a soft ellipse about the button, bright and nearly scratch-free.
    const px = btn.x + btn.w / 2;
    const py = btn.y + btn.h / 2;
    c.save();
    c.translate(px, py);
    c.scale(r.w * 0.52, btn.h * 1.15);
    const pg = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    pg.addColorStop(0, 'rgba(226,229,233,0.62)');
    pg.addColorStop(0.6, 'rgba(214,218,222,0.38)');
    pg.addColorStop(1, 'rgba(214,218,222,0)');
    c.fillStyle = pg;
    c.fillRect(-1, -1, 2, 2);
    c.restore();
    c.fillStyle = 'rgba(30,26,22,0.4)';
    c.beginPath();
    for (let i = 0; i < r.w * r.h / 400; i++) c.rect(r.x + rng() * r.w, r.y + rng() * r.h, 0.5 + rng() * 0.8, 0.5 + rng() * 0.8);
    c.fill();
    for (const [gx, gy] of [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]]) glow(c, gx, gy, r.w * 0.28, r.h * 0.14, [26, 20, 12], 0.42);
    glow(c, r.x + r.w / 2, r.y + r.h, r.w * 0.5, r.h * 0.12, [24, 16, 8], 0.35);
    c.restore();
  }

  // The door: paint worn at its edges (grey metal showing), dust on the grille, soot at its foot.
  {
    const r = R.door;
    c.save();
    c.beginPath();
    c.rect(r.x - 2, r.y - 2, r.w + 4, r.h + 4);
    c.clip();
    for (let i = 0; i < r.h / 10; i++) {
      glow(c, r.x + rng() * 5, r.y + rng() * r.h, 4 + rng() * 5, 8 + rng() * 22, [150, 150, 148], 0.08 + rng() * 0.12);
      glow(c, r.x + r.w - rng() * 5, r.y + rng() * r.h, 4 + rng() * 5, 8 + rng() * 22, [150, 150, 148], 0.08 + rng() * 0.12);
    }
    for (let i = 0; i < r.w / 22; i++) glow(c, r.x + rng() * r.w, r.y + rng() * 4, 8 + rng() * 14, 3 + rng() * 4, [150, 150, 148], 0.08 + rng() * 0.1);
    const nChip = Math.round(r.h / 14);
    for (let i = 0; i < nChip; i++) {
      const left = rng() < 0.5;
      paintChip(c, left ? r.x : r.x + r.w, r.y + 4 + rng() * (r.h - 8), 1 + rng() * 2.6, left ? 1 : -1, rng, false);
    }
    c.fillStyle = lin(c, 0, r.y + r.h * 0.55, 0, r.y + r.h, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.32)']]);
    c.fillRect(r.x, r.y + r.h * 0.55, r.w, r.h * 0.45);
    for (let i = 0; i < r.w / 5; i++) {
      c.strokeStyle = `rgba(255,255,255,${0.04 + rng() * 0.1})`;
      c.lineWidth = 0.4;
      const x = r.x + rng() * r.w;
      const y = r.y + rng() * r.h * 0.5;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + (rng() - 0.5) * 20, y + (rng() - 0.5) * 8);
      c.stroke();
    }
    c.restore();
  }

  // The yellow rail across the panel: scuffed to the wood, with chips.
  {
    const r = R.rail;
    c.save();
    c.beginPath();
    c.rect(r.x, r.y - 1, r.w, r.h + 2);
    c.clip();
    for (let i = 0; i < r.w / 18; i++) glow(c, r.x + rng() * r.w, r.y + rng() * r.h, 6 + rng() * 14, r.h * 0.5, rng() < 0.6 ? [120, 80, 10] : [176, 126, 52], 0.14 + rng() * 0.2);
    for (let i = 0; i < r.w / 70; i++) paintChip(c, r.x + rng() * r.w, r.y + r.h * (0.3 + 0.4 * rng()), 0.8 + rng() * 1.2, rng() < 0.5 ? 1 : -1, rng, rng() < 0.6);
    c.restore();
  }

  // The play lens: a few fine scratches and a scuffed rim.
  {
    const r = R.play;
    c.save();
    roundRectPath(c, r.x + 3, r.y + 3, r.w - 6, r.h - 6, 3);
    c.clip();
    c.lineCap = 'round';
    for (let i = 0; i < 14; i++) {
      const x = r.x + rng() * r.w;
      const y = r.y + rng() * r.h;
      c.strokeStyle = `rgba(255,${200 + rng() * 40 | 0},${190 + rng() * 40 | 0},${0.1 + rng() * 0.22})`;
      c.lineWidth = 0.4 + rng() * 0.5;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + (rng() - 0.5) * 22, y + (rng() - 0.5) * 8);
      c.stroke();
    }
    c.restore();
  }

  // Grime: in the corners of the whole panel and round the dispenser, where tickets and fingers go.
  glow(c, R.door.x + R.door.w / 2, R.door.y + R.door.h, R.door.w * 0.4, R.door.h * 0.18, [14, 8, 4], 0.4);
  for (const [gx, gy] of [[0, H], [W, H], [0, 0], [W, 0]]) glow(c, gx, gy, W * 0.12, H * 0.12, [18, 6, 4], 0.36);
  c.restore();
}

// ---------------------------------------------------------------------------- the scene

const CSS = `
.alley-scene-back { position: fixed; inset: 0; z-index: -1; display: none; pointer-events: none; background: #120a0c; }
.alley-scene { position: fixed; inset: 0; z-index: 5; display: none; opacity: 0; transition: opacity 500ms ease-out 250ms; touch-action: none; -webkit-user-select: none; user-select: none; }
.alley-scene.is-on { opacity: 1; }
.alley-scene.is-leaving { transition: opacity 350ms ease-in; pointer-events: none; }
.alley-scene canvas { position: absolute; left: 0; top: 0; display: block; pointer-events: none; }
.alley-scene-panel { position: absolute; margin: 0; }
.alley-scene-slot { position: absolute; width: 0; height: 0; }
@media (prefers-reduced-motion: reduce) { .alley-scene, .alley-scene.is-leaving { transition: none; } }
`;

function addStylesOnce() {
  if (typeof document === 'undefined' || !document.head || document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = CSS;
  document.head.append(s);
}

function layer(cls) {
  const e = document.createElement('div');
  e.className = cls;
  return e;
}

function sized(cv, w, h, dpr) {
  cv.width = Math.max(1, Math.round(w * dpr));
  cv.height = Math.max(1, Math.round(h * dpr));
  cv.style.width = `${w}px`;
  cv.style.height = `${h}px`;
}

/**
 * @param {object} o
 * @param {HTMLCanvasElement} o.canvas the game's canvas: it is tipped back while the scene shows
 * @param {object} o.front the result panel (front.js `createFront`)
 * @param {() => {left:number,top:number,right:number,bottom:number}} o.machine the machine's rectangle on this screen, CSS px
 * @param {() => {w:number,h:number,dpr:number}} [o.view] the screen; the window's by default
 */
export function createCabinetScene(o) {
  addStylesOnce();
  const { canvas, front } = o;
  const view = o.view || (() => ({ w: window.innerWidth, h: window.innerHeight, dpr: Math.min(3, window.devicePixelRatio || 1) }));
  const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  const back = layer('alley-scene-back');
  const roomCv = document.createElement('canvas');
  back.append(roomCv);
  const root = layer('alley-scene');
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', 'Game over');
  const frontCv = document.createElement('canvas');
  const panel = layer('alley-scene-panel');
  const wearCv = document.createElement('canvas');
  wearCv.style.pointerEvents = 'none';
  const slot = layer('alley-scene-slot');
  front.el.classList.add('is-scene');
  panel.append(front.el, wearCv);
  root.append(frontCv, panel, slot);
  // The strip's element belongs at the dispenser slot, outside the scaled panel, so its pixels are the screen's.
  // A paper strip (tickets/paper/strip3d.js) is a full-screen layer with a `layout` method: it goes in the front
  // layer above the cabinet and the panel, and takes touches only where paper is. The DOM strip hangs from a
  // 0x0 mount at the slot.
  const strip = front.strip;
  const paper = !!(strip && typeof strip.layout === 'function');
  if (strip && strip.el) (paper ? root : slot).append(strip.el);
  document.body.append(back, root);

  let state = 'down'; // down | tipping | up | leaving
  let anim = null;
  let painted = ''; // what size and pixel ratio the layers are painted for
  let tilt = null;
  let disposedFlag = false;
  let tix = normTix(o.tix) || tixStyleFromPage();

  /** Lay the panel and the strip out and paint what is out of date. */
  function layout() {
    const v = view();
    const vw = Math.max(1, Math.round(v.w));
    const vh = Math.max(1, Math.round(v.h));
    const dpr = v.dpr || 1;
    // The panel's own height, at a mid width (it hardly depends on width): needs the layer displayed.
    front.el.style.width = '480px';
    front.el.style.transform = 'none';
    const nat = { w: 480, h: front.el.offsetHeight || 253 };
    const L = sceneLayout(vw, vh, nat, tix);
    const p = L.panel;
    front.el.style.width = `${p.natW}px`;
    front.el.style.transform = `scale(${p.s})`;
    panel.style.left = `${p.x}px`;
    panel.style.top = `${p.y}px`;
    panel.style.width = `${p.natW * p.s}px`;
    panel.style.height = `${front.el.offsetHeight * p.s}px`;
    // The slot is the panel's foot, in the middle (under the door's dispenser bezel).
    const pr = panel.getBoundingClientRect();
    const br = front.parts.bezel.getBoundingClientRect();
    const sx = br.left + br.width / 2;
    const sy = pr.bottom;
    slot.style.left = `${sx}px`;
    slot.style.top = `${sy}px`;
    // Nothing goes past the screen: the floor is the carpet line (the foot of the cabinet), or the bottom edge itself.
    if (paper) strip.layout({ vw, vh, dpr, slot: { x: sx, y: sy, w: br.width * PAPER_SCALE }, floorPx: L.floorY, floor: tix });
    else if (strip && strip.setFloor) strip.setFloor(Math.max(40, L.floorY + (L.onCarpet ? Math.min(32, (L.vh - L.floorY) * 0.25) : 0) - sy), { style: L.onCarpet ? 'pile' : 'bunch' });

    const key = `${tix}|${vw}x${vh}@${dpr}|${Math.round(p.natW)}x${front.el.offsetHeight}`;
    if (key !== painted) {
      painted = key;
      sized(roomCv, vw, vh, dpr);
      sized(frontCv, vw, vh, dpr);
      paintRoom(roomCv.getContext('2d'), L, dpr);
      paintFront(frontCv.getContext('2d'), L, dpr);
      const wr = panel.getBoundingClientRect();
      const rel = (e) => {
        const r = e.getBoundingClientRect();
        return { x: r.left - wr.left, y: r.top - wr.top, w: r.width, h: r.height };
      };
      sized(wearCv, wr.width, wr.height, dpr);
      wearCv.style.left = '0px';
      wearCv.style.top = '0px';
      const q = front.parts;
      paintPanelWear(wearCv.getContext('2d'), wr.width, wr.height, {
        window: rel(q.window), left: rel(q.left), right: rel(q.right), door: rel(q.door), leave: rel(q.leave), play: rel(q.play), rail: rel(q.rail),
      }, dpr);
    }
    tilt = tiltFor(o.machine(), L);
    return L;
  }

  function setFinal() {
    canvas.style.transformOrigin = tilt.origin;
    canvas.style.transform = tilt.transform;
    canvas.style.clipPath = tilt.clip;
  }

  function clearCanvas() {
    canvas.style.transform = '';
    canvas.style.transformOrigin = '';
    canvas.style.clipPath = '';
  }

  function frames(forward) {
    const a = { transform: tilt.rest, clipPath: tilt.clipOpen };
    const b = { transform: tilt.transform, clipPath: tilt.clip };
    return forward ? [a, b] : [b, a];
  }

  function runAnim(forward, done) {
    canvas.style.transformOrigin = tilt.origin;
    if (typeof canvas.animate !== 'function') return done();
    if (anim) anim.cancel();
    anim = canvas.animate(frames(forward), { duration: TILT_MS, easing: EASE, fill: 'both' });
    anim.onfinish = () => {
      anim = null;
      done();
    };
  }

  function finishDown() {
    anim = null;
    state = 'down';
    clearCanvas();
    root.style.display = 'none';
    back.style.display = 'none';
    root.classList.remove('is-on', 'is-leaving');
  }

  const scene = {
    /** The lane is tipped back, or on its way. */
    get busy() {
      return state !== 'down';
    },
    get state() {
      return state;
    },

    /** The lane tips back and the cabinet comes up. */
    show() {
      if (disposedFlag) return;
      if (state === 'up' || state === 'tipping') return;
      const wasLeaving = state === 'leaving';
      if (anim) {
        anim.cancel();
        anim = null;
      }
      back.style.display = 'block';
      root.style.display = 'block';
      root.classList.remove('is-leaving');
      layout();
      void root.offsetWidth; // so the fade starts from its first state
      root.classList.add('is-on');
      if (reduced()) {
        setFinal();
        state = 'up';
        return;
      }
      state = 'tipping';
      if (wasLeaving) canvas.style.clipPath = ''; // the animation sets both again
      runAnim(true, () => {
        if (disposedFlag || state !== 'tipping') return;
        state = 'up';
        setFinal();
      });
    },

    /** The cabinet goes and the lane tips forward again. */
    hide() {
      if (state === 'down' || state === 'leaving') return;
      state = 'leaving';
      root.classList.remove('is-on');
      root.classList.add('is-leaving');
      if (reduced()) return finishDown();
      if (tilt) {
        // A finished tilt is held in the inline style: run it back from there.
        runAnim(false, () => {
          if (disposedFlag || state !== 'leaving') return;
          finishDown();
        });
      } else finishDown();
    },

    get style() {
      return tix;
    },

    /** Change how the tickets land (and the floor under them) while the scene is up or not; re-lays out. */
    setStyle(next) {
      next = normTix(next);
      if (!next || next === tix) return;
      tix = next;
      painted = '';
      if (state === 'up' || state === 'tipping') scene.relayout();
    },

    /** The screen changed size or turned: lay everything out again where it stands. */
    relayout() {
      if (state === 'down' || disposedFlag) return;
      if (anim) {
        anim.cancel();
        anim = null;
      }
      layout();
      if (state === 'leaving') return finishDown();
      state = 'up';
      setFinal();
    },

    dispose() {
      disposedFlag = true;
      if (anim) anim.cancel();
      anim = null;
      clearCanvas();
      front.el.classList.remove('is-scene');
      back.remove();
      root.remove();
      state = 'down';
    },
  };
  return scene;
}
