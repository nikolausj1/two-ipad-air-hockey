// Foosball, the view: where the two cameras stand, where the handle pads lie, and the maps between the
// screen and the world.
//
// Everything the view draws is in the "view frame": X to the near player's right, Y away from them (their own
// goal is at Y < 0, the halfway line at 0), Z up from the playfield. The world (table.js) turned half round
// about z for the host, and as it is for the guest: view = sgn * world in x and y. Nothing is mirrored.
//
//   layoutOf({ w, h, role, view, gapPx, gap, sgn, pads }) -> lay
//     lay.eye, lay.c0, lay.cx, lay.cy   a pixel's ray: c0 + ndcX * cx + ndcY * cy (not normalised)
//     lay.vp                            the same camera as a GL matrix
//     lay.FL, lay.OY                    the goal line's and the cabinet end's distance from halfway
//     Above only: lay.s (CSS px a metre on the playfield), lay.netY (CSS px of the halfway line)
//     lay.pads                          the handle pads (see padsOf); lay.padLay the camera they are seen by

import { TABLE, RODS } from './table.js';
import { mat4 } from '../../gl/kit.js';

export const EYE = 2.4; // m over the halfway line: Above is a real camera there, so that height shows a little
export const OX = TABLE.W / 2 + TABLE.RAIL; // the cabinet's half width
export const PAD_S = 1000; // Behind: the pads are a picture of their own, at so many CSS px a metre
const NEAR = 0.25, FAR = 14;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, k) => a + (b - a) * clamp(k, 0, 1);
const TOP = EYE / (EYE - TABLE.WALL_H); // how much larger the cabinet's top shows than the playfield it stands on

/** Px a metre of the Above picture on a w by h screen of two devices. */
export function duoScale(w, h) {
  const across = w / 2 / (OX * TOP + 0.003); // the side rails just inside the screen's edges
  const apron = clamp(h * 0.27, 130, 300);
  return Math.min(across, (h - apron) / ((TABLE.L / 2 + TABLE.END) * TOP));
}

export function layoutOf({ w, h, role, view, gapPx, gap, sgn, pads }) {
  const duo = role !== 'solo';
  if (duo && gap == null) gap = (gapPx || 0) / duoScale(w, h);
  gap = duo ? gap || 0 : 0;
  const lay = { w, h, role, view, sgn, duo, gap, FL: TABLE.L / 2 + gap / 2, padsMode: duo ? (pads === 'none' ? 'none' : 'near') : pads || 'near' };
  lay.OY = lay.FL + TABLE.END;
  if (view === 0) above(lay); else behind(lay);
  return lay;
}

function above(lay) {
  const { w, h, duo, OY } = lay, k = OY * TOP;
  if (duo) {
    lay.s = duoScale(w, h);
    lay.netY = (-lay.gap / 2) * lay.s;
  } else {
    const near = lay.padsMode === 'none' ? 12 : clamp(h * (lay.padsMode === 'both' ? 0.19 : 0.25), 104, 310), far = lay.padsMode === 'both' ? near : 12;
    lay.s = Math.min(w / 2 / (OX * TOP + 0.02), (h - near - far) / (2 * k));
    const spare = h - near - far - 2 * k * lay.s;
    lay.netY = far + spare * (lay.padsMode === 'near' ? 0.12 : 0.5) + k * lay.s;
  }
  camera(lay, 0);
  lay.endPx = lay.netY + k * lay.s; // the cabinet's near end, and its far one
  lay.farPx = lay.netY - k * lay.s;
  lay.pads = [];
  if (lay.padsMode !== 'none') lay.pads.push(...consoleAt(lay, lay.endPx, h - lay.endPx, 1));
  if (lay.padsMode === 'both') lay.pads.push(...consoleAt(lay, lay.farPx, lay.farPx, -1));
  lay.padLay = lay;
}

/** A camera straight above, whose playfield plane is lay.s px a metre with Y = 0 at lay.netY and X = 0 mid-screen. */
function camera(lay, eyeY) {
  const { w, h, s } = lay, midY = (lay.netY - h / 2) / s;
  lay.eye = [0, eyeY, EYE];
  lay.c0 = [0, midY - eyeY, -EYE]; lay.cx = [w / 2 / s, 0, 0]; lay.cy = [0, h / 2 / s, 0];
  lay.bottomY = (lay.netY - h) / s; lay.topY = lay.netY / s; lay.halfX = w / 2 / s; lay.pxPerM = s;
  matrices(lay);
}

/**
 * The board under a goal with its two wells, as one player sees it, in CSS px. `dir` 1: below the near end;
 * -1: over the far end and turned to face the player there. A pad: { near, handle, x, y, w, h (its well),
 * plate: { x, y, w, h }, dir, len (the handle), thick, reach (how far the handle slides each way) }.
 */
function consoleAt(lay, edge, room, dir) {
  // On a phone (`slim` 1) the board takes the whole apron: a thumb needs the same room there as on an iPad.
  const { w } = lay, slim = clamp((600 - w) / 200, 0, 1), cw = Math.min(w - 2 * clamp(w * 0.014, lerp(6, 4, slim), 16), 780), foot = clamp(room * 0.10, 8, 46);
  const ch = clamp(room - foot, 60, Math.max(170, cw * lerp(0.44, 1.2, slim)));
  const rim = clamp(cw * 0.026, lerp(9, 7, slim), 20), ww = (cw - rim * 3) / 2, lab = clamp(ch * 0.15, 15, 34), top = clamp(ch * 0.10, 8, 30);
  const wh = clamp(ch - top - lab - rim, 34, Math.min(lerp(170, 240, slim), ww * lerp(0.62, 1.25, slim)));
  const y0 = edge, extra = Math.max(0, ch - top - lab - rim - wh); // a deep board has its wells a little lower
  const plate = { x: (w - cw) / 2, y: dir > 0 ? y0 : edge - ch, w: cw, h: ch };
  return ['def', 'off'].map((handle, i) => {
    const wy = top + extra * 0.4;
    const x = plate.x + rim + (dir > 0 ? i : 1 - i) * (ww + rim), y = dir > 0 ? y0 + wy : edge - wy - wh;
    return well({ near: dir > 0, handle, x, y, w: ww, h: wh, plate, dir, lab });
  });
}
function well(p) {
  const slim = clamp((240 - p.w) / 40, 0, 1); // a phone's: less of the rod in sight, so that the handle slides further
  p.thick = clamp(Math.min(p.h * 0.36, p.w * 0.27), 17, 52); // the handle's thickness
  p.len = Math.min(p.w * lerp(0.40, 0.45, slim), p.thick * 3.4);
  p.stub = p.thick * lerp(0.55, 0.12, slim); // of the rod, always in sight
  p.reach = (p.w - p.len - p.stub - lerp(8, 6, slim)) / 2;
  return p;
}

function behind(lay) {
  const { w, h, OY } = lay, a = w / h;
  // Narrow screens stand higher, so that the table fills a tall picture instead of being a stub in it.
  const nar = clamp((0.72 - a) / 0.26, 0, 1);
  const eye = [0, -(1.36 + (OY - 0.7) - 0.14 * nar), 1.36 + 0.34 * nar];
  const dNear = Math.hypot(eye[2] - TABLE.WALL_H, eye[1] + OY);
  // The half width the picture has at the near end: the cabinet, and as much of the handles as there is room for.
  let tx = (0.485 - 0.055 * nar) / dNear, ty = tx / a;
  const minTy = 0.47; // wide screens: the height rules
  if (ty < minTy) { ty = minTy; tx = ty * a; }
  // The pads need the bottom of the picture: the cabinet's near end stands over them.
  const padH = lay.padsMode === 'none' ? 20 : clamp(h * 0.155, 78, 190);
  const down = Math.atan2(eye[2] - TABLE.WALL_H, -OY - eye[1]);
  const at = 1 - (2 * (a > 0.95 ? h * 0.05 : padH + 22)) / h; // where that end is, 0 the middle and 1 the bottom edge
  const pitch = clamp(down - Math.atan(ty * at), 0.42, 1.2);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  lay.eye = eye; lay.pitch = pitch;
  lay.c0 = [0, cp, -sp]; lay.cx = [tx, 0, 0]; lay.cy = [0, ty * sp, ty * cp];
  lay.tanX = tx; lay.tanY = ty;
  lay.pxPerM = h / 2 / ty / Math.hypot(eye[1], eye[2]);
  matrices(lay);
  lay.pads = [];
  if (lay.padsMode !== 'none') {
    const m = clamp(w * 0.014, 6, 14), pw = Math.min(w * 0.47 - m, padH * 1.75), y = h - padH - m;
    const rim = clamp(padH * 0.085, 7, 15), lab = clamp(padH * 0.19, 15, 32);
    lay.pads = ['def', 'off'].map((handle, i) => {
      const plate = { x: i ? w - m - pw : m, y, w: pw, h: padH };
      return well({ near: true, handle, x: plate.x + rim, y: y + rim, w: pw - 2 * rim, h: padH - rim - lab, plate, dir: 1, lab });
    });
    // their own picture: a strip along the bottom, seen straight from above
    const top = Math.max(0, Math.floor(y - m)), ph = h - top;
    const q = { w, h: ph, top, s: PAD_S, netY: ph / 2, view: 0, sgn: lay.sgn, duo: false, gap: 0, FL: lay.FL, OY: lay.OY, strip: true, pads: lay.pads, padsMode: 'near' };
    camera(q, 0);
    lay.padLay = q;
  }
}

// A GL matrix from the ray basis: clip.x = dot(d, X) and so on, where d = P - eye.
function matrices(lay) {
  const { eye, c0, cx, cy } = lay;
  // P - eye = k * (c0 + u * cx + v * cy): invert the 3 x 3 [cx cy c0]
  const m = [...cx, ...cy, ...c0];
  const det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[3] * (m[1] * m[8] - m[2] * m[7]) + m[6] * (m[1] * m[5] - m[2] * m[4]);
  const inv = [
    (m[4] * m[8] - m[7] * m[5]) / det, (m[7] * m[2] - m[1] * m[8]) / det, (m[1] * m[5] - m[4] * m[2]) / det,
    (m[6] * m[5] - m[3] * m[8]) / det, (m[0] * m[8] - m[6] * m[2]) / det, (m[3] * m[2] - m[0] * m[5]) / det,
    (m[3] * m[7] - m[6] * m[4]) / det, (m[6] * m[1] - m[0] * m[7]) / det, (m[0] * m[4] - m[3] * m[1]) / det,
  ]; // column-major: row r of the inverse is inv[r], inv[3 + r], inv[6 + r]
  const k = Math.hypot(...c0); // depth in metres along the middle ray = w * k
  const R = (r) => [inv[r], inv[3 + r], inv[6 + r]];
  const X = R(0), Y = R(1), W = R(2);
  const n = NEAR / k, f = FAR / k;
  const A = (f + n) / (f - n), B = (-2 * f * n) / (f - n);
  const o = new Float32Array(16);
  const put = (row, v, add) => {
    o[row] = v[0]; o[4 + row] = v[1]; o[8 + row] = v[2];
    o[12 + row] = -(v[0] * eye[0] + v[1] * eye[1] + v[2] * eye[2]) + add;
  };
  put(0, X, 0); put(1, Y, 0); put(2, W.map((q) => q * A), B); put(3, W, 0);
  lay.vp = o;
}

/** CSS px to the view frame's X, Y on the plane at height z (the playfield), or null where a ray never meets it. */
export function toPlane(lay, px, py, z = 0) {
  const u = (px / lay.w) * 2 - 1, v = 1 - (py / lay.h) * 2, d = [0, 1, 2].map((i) => lay.c0[i] + u * lay.cx[i] + v * lay.cy[i]);
  if (d[2] > -0.02) return null;
  const k = (z - lay.eye[2]) / d[2];
  return [lay.eye[0] + d[0] * k, lay.eye[1] + d[1] * k];
}

/** The view frame to CSS px. */
export function toPx(lay, X, Y, Z) {
  const p = mat4.transformPoint(lay.vp, X, Y, Z);
  return [((p[0] + 1) / 2) * lay.w, ((1 - p[1]) / 2) * lay.h];
}

/** A place in CSS px on the pads' plane, in the pads' own frame: metres. */
export const padXY = (q, px, py) => [(px - q.w / 2) / q.s, (q.netY - (py - (q.top || 0))) / q.s];

/** Which handle a touch at CSS px would take: { near, handle }. Every place on the screen has one. */
export function handleOf(lay, px, py) {
  const both = lay.padsMode === 'both', left = px < lay.w / 2;
  const border = (RODS[1].u + RODS[2].u) / 2 + lay.gap / 2; // midway between a side's defense and midfield rods
  if (lay.view === 0) {
    if (lay.padsMode !== 'none' && py > lay.endPx) return { near: true, handle: left ? 'def' : 'off' };
    if (both && py < lay.farPx) return { near: false, handle: left ? 'off' : 'def' };
    const Y = (lay.netY - py) / lay.s;
    if (Y > 0 && both) return { near: false, handle: Y > border ? 'def' : 'off' };
    return { near: true, handle: -Y > border ? 'def' : 'off' };
  }
  if (lay.pads.length) {
    const p = lay.pads[0].plate, reach = Math.min(40, p.h * 0.3);
    for (const q of lay.pads) if (py > q.plate.y - reach && px > q.plate.x - 30 && px < q.plate.x + q.plate.w + 30) return { near: true, handle: q.handle };
    if (py > p.y) return { near: true, handle: left ? 'def' : 'off' };
  }
  const g = toPlane(lay, px, py);
  return { near: true, handle: g && -g[1] > border ? 'def' : 'off' };
}
