// Ping Pong, the view: where the two cameras stand, and the maps between the screen and the world.
//
// Everything the view draws is in the "view frame": X to the player's right, Y away from the player
// (their own end line is at Y = -COURT.L / 2, the net at 0), Z up. The world (court.js) turned half round
// about z for the host, and as it is for the guest: view = sgn * world in x and y. So a host's right hand is
// the world's -x. Nothing is mirrored.
//
//   layoutOf({ w, h, role, view, gapPx, sgn, floor }) -> lay
//     lay.eye, lay.c0, lay.cx, lay.cy   a pixel's ray: c0 + ndcX * cx + ndcY * cy (not normalised)
//     lay.vp                            the same camera as a GL matrix
//     Above only: lay.s (CSS px per metre across the playing surface), lay.sy (along it: lay.s * lay.ky, and
//     ky is over 1 on two devices only), lay.netY (CSS px of the net's line), lay.eyeY (the camera's Y: 0, over
//     the net, but on two devices)

import { COURT } from './court.js';
import { mat4 } from '../../gl/kit.js';

export const ABOVE_EYE = 5; // m over the middle of the net: the fixed things are seen from here
export const PLANE_Z = 0.15; // the paddle plane in Behind (contract, section 5)
const NEAR = 0.4, FAR = 40;

/** The floor kept past the table's two ends in Above when only the near player is a person, metres. */
const FAR_FLOOR = 0.12, NEAR_FLOOR = 0.70;

export function layoutOf({ w, h, role, view, gapPx, sgn, floor }) {
  const lay = { w, h, role, view, sgn, duo: role !== 'solo', nearFloor: role === 'solo' && floor === 'near' };
  if (view === 0) above(lay, gapPx || 0); else behind(lay);
  return lay;
}

/**
 * Two devices, Above: the table is drawn longer than it is, so that a half fills most of a tall screen and not
 * half of it. Lengths along the table take lay.ky times the px that lengths across it take; the world, the
 * physics and every other view keep the true table. The end line comes to this share of the screen's height ...
 */
const DUO_END = 0.7, DUO_KY_MAX = 1.4; // ... as far as this much stretch brings it
/**
 * ... and the net, which stands on the seam, is on both screens: its foot this far inside each (CSS px on an
 * iPad), and the camera this far back from it (metres, towards the player), so that the net shows its mesh as
 * a band with the tape along the top, and not as a line seen from straight above.
 */
const DUO_NET_PX = 36, DUO_EYE_BACK = 1.4;

function above(lay, gap) {
  const { w, h, duo } = lay;
  const HL = COURT.L / 2;
  // The table's width takes 86 % of the screen's; a wide screen is ruled by its height instead.
  lay.s = duo
    ? Math.min((w * 0.86) / COURT.W, (h + gap / 2) / (HL + 0.62))
    : Math.min((w * 0.86) / COURT.W, h / (COURT.L + (lay.nearFloor ? FAR_FLOOR + NEAR_FLOOR : 0.84)));
  lay.netY = duo ? Math.round(DUO_NET_PX * Math.max(0.6, Math.min(1.3, w / 820))) : lay.nearFloor ? (HL + FAR_FLOOR) * lay.s : h / 2;
  lay.ky = duo ? Math.max(1, Math.min(DUO_KY_MAX, (DUO_END * h - lay.netY) / (HL * lay.s))) : 1;
  const s = lay.s, sy = (lay.sy = s * lay.ky), E = ABOVE_EYE;
  const midY = (lay.netY - h / 2) / sy; // the Y at the middle of the screen
  lay.eyeY = duo ? -DUO_EYE_BACK : 0;
  lay.eye = [0, lay.eyeY, E];
  lay.c0 = [0, midY - lay.eyeY, -E];
  lay.cx = [w / 2 / s, 0, 0];
  lay.cy = [0, h / 2 / sy, 0];
  lay.bottomY = (lay.netY - h) / sy; // the playing surface's height plane at the screen's bottom edge
  lay.topY = lay.netY / sy;
  lay.halfX = w / 2 / s;
  lay.pxPerM = s;
  matrices(lay);
}

function behind(lay) {
  const { w, h } = lay;
  const a = w / h;
  // Narrow screens stand a little higher and farther back, so the table is not a stub in a tall picture.
  const nar = Math.max(0, Math.min(1, (0.7 - a) / 0.24));
  const eye = [0, -(3.42 + 0.35 * nar), 2.12 + 0.34 * nar];
  // The half width the picture has at the near end line, metres: the table and room for a wide paddle.
  const need = 0.93 - 0.03 * nar;
  const dNear = Math.hypot(eye[2], eye[1] + COURT.L / 2);
  let tx = need / dNear;
  let ty = tx / a;
  const minTy = 0.5; // wide screens: the height rules
  if (ty < minTy) { ty = minTy; tx = ty * a; }
  // The bottom edge looks at the paddle plane this far behind the end line.
  const yb = -(COURT.REACH_FAR + 0.02);
  const down = Math.atan2(eye[2] - PLANE_Z, yb - eye[1]);
  let pitch = down - Math.atan(ty);
  pitch = Math.max(pitch, 0.38);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  lay.eye = eye;
  lay.pitch = pitch;
  lay.c0 = [0, cp, -sp];
  lay.cx = [tx, 0, 0];
  lay.cy = [0, ty * sp, ty * cp];
  lay.tanX = tx; lay.tanY = ty;
  lay.halfX = 1.4;
  lay.pxPerM = h / 2 / ty / Math.hypot(eye[1], eye[2]); // at the net
  matrices(lay);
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

/** CSS px to the view frame's X, Y on the paddle plane, or null. */
export function toPlane(lay, px, py) {
  if (lay.view === 0) return [(px - lay.w / 2) / lay.s, (lay.netY - py) / lay.sy];
  const u = (px / lay.w) * 2 - 1, v = 1 - (py / lay.h) * 2;
  const dx = lay.c0[0] + u * lay.cx[0] + v * lay.cy[0];
  const dy = lay.c0[1] + u * lay.cx[1] + v * lay.cy[1];
  const dz = lay.c0[2] + u * lay.cx[2] + v * lay.cy[2];
  // At or over the horizon: as far as a paddle may go, in that direction.
  const k = dz < -0.02 ? (PLANE_Z - lay.eye[2]) / dz : 60;
  const X = lay.eye[0] + dx * k, Y = lay.eye[1] + dy * k;
  return [
    Math.max(-COURT.REACH_X, Math.min(COURT.REACH_X, X)),
    Math.max(-COURT.REACH_FAR, Math.min(-COURT.REACH_NEAR, Y)),
  ];
}

/** The view frame to CSS px. In Above a thing over the table is drawn straight over its place. */
export function toPx(lay, X, Y, Z) {
  if (lay.view === 0) {
    const k = Z < 0 ? ABOVE_EYE / (ABOVE_EYE - Z) : 1;
    return [lay.w / 2 + X * k * lay.s, lay.netY - (lay.eyeY + (Y - lay.eyeY) * k) * lay.sy];
  }
  const p = mat4.transformPoint(lay.vp, X, Y, Z);
  return [((p[0] + 1) / 2) * lay.w, ((1 - p[1]) / 2) * lay.h];
}
