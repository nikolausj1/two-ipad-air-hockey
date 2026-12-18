// Bowling in true 3D: the one first-person camera both iPads share. Pure maths: no DOM, runs
// under plain node. See docs/rec-room/CONTRACT-bowling3d.md sections 3.2 and 3.7.
//
// The picture is the room frame of the bowling contract: W wide and L = 2H + G long, in the host's
// CSS px, the bowler at the bottom (v = L), the pins at the top. A pinhole camera stands behind the
// approach, above it, and looks down the lane with a small pitch and no yaw, so the lane's edges meet
// at one vanishing point above the picture. The two iPads show their halves of that one picture, so
// the lane runs across the seam. On one iPad the picture is the screen (`pictureOf`).
//
// The camera is fitted, not placed (the long lane, 2026-12-17 round two). Five numbers (VIEW3D) and the
// closed form below give the pitch, the focal length and where the eye is, so two iPads given the same
// cfg get the same camera to the last bit:
//   taper  the lane's width at the head pin over its width at the foul line: how fast the lane runs away
//          (a real bowler sees about 0.15; the pins must stay big enough to aim at, so it is 0.47 on two iPads
  //          and 0.42 on one; round two B3 pushed it down from about 0.6 for a longer-looking lane)
//   foulW  the lane (not the gutters) is this wide at the foul line, as a fraction of the picture width
//   foulF  the foul line (its middle) lands this far down the picture: two iPads, a fraction of H down the
//          bowler's iPad; one iPad, a fraction of the screen's height
//   headF  the head pin's base lands this far down: two iPads, down the FAR iPad (fraction of H); one
//          iPad, down the screen
//   shift  how far the eye stands to the right of the lane's middle, in lane widths (the ball rack is
//          on the right, and a bowler does not stand on the centre line)
//   centre how much of that shift a lens shift takes back at the head pin (0 none, 1 the head pin is in
//          the middle of the picture): the pins stand in the middle as on the classic lane, and the
//          near end still leaves room for the rack on the right
// The taper fixes the eye's distance in units of the lane's length, so a longer lane (tuning.js
// LANE3D.k) moves the eye back and keeps the picture's shape: the lane looks as long as it is.
//
// The world is the lane frame of tuning.js with z up from the lane's surface (the deck is z = 0).

import { pictureMatrix, screenMatrix, mul4 } from '../cornhole/camera.js';
import { REF_W, REF_H } from './tuning.js';

export { screenMatrix, mul4 };

/** The numbers to tune. `duo`: two iPads. `solo`: one. Each is a fraction (see the file header). */
export const VIEW3D = {
  duo: { taper: 0.47, foulW: 0.6, foulF: 0.51, headF: 0.42, shift: 0.08, centre: 1 },
  solo: { taper: 0.42, foulW: 0.52, foulF: 0.69, headF: 0.27, shift: 0.02, centre: 1 },
  dprCap: 2, // device pixel ratio cap
};

/**
 * Heights and depths of the world in lane px, from the geometry. The lane's surface is z = 0.
 * @param {object} geo bowlingGeometry(...)
 */
export function worldSizes(geo) {
  const r = geo.r;
  const inch = geo.lw / 41.5; // a lane is 41.5 in wide
  return {
    inch,
    laneZ: r, // the centre of a ball on the lane
    handZ: 1.9 * r, // the centre of a ball carried in the hand: the plane the finger moves in
    rackBase: 0.5 * r, // the ball return's cradle stands this high; a ball on it has its centre at rackZ
    rackZ: 1.5 * r,
    gutterD: 1.875 * inch, // the gutter's depth at its middle (a circular arc)
    pitD: 10 * inch, // the pit's floor is this far below the deck
    kickH: 5 * inch, // how far the kickback walls stand above the deck
    cap: 0.6 * geo.ph, // the capping between lanes stands this high above the lane
    wallTop: 11 * geo.ph, // the masking unit's wall rises to this height above the lane
    sweepH: 0.26 * geo.ph, // the sweep bar's height
    sweepUp: 1.7 * geo.ph, // how high it lifts
    tableH: 1.55 * geo.ph, // how far the pinsetter's table lifts a pin
  };
}

/**
 * The picture a screen shows. Two iPads (`mode` host or guest): the room frame, W by 2H + G, from the
 * host's cfg. One iPad (`solo`): the screen itself, `cssW` by `cssH` (the lane is sized by the screen's
 * height, as in the reference shape, if the screen is wider).
 * @returns {{W:number, L:number, H:number, G:number, solo:boolean, wd:number}}
 */
export function pictureOf(geo, mode, cssW, cssH) {
  if (mode === 'solo') {
    const W = Math.max(1, cssW);
    const L = Math.max(1, cssH);
    return { W, L, H: L / 2, G: 0, solo: true, wd: Math.min(W, (L * REF_W) / REF_H) };
  }
  // (the room frame is two screens and the gap: not geo.L, which on the long 3D lane is the lane's own length)
  return { W: geo.W, L: 2 * geo.H + geo.G, H: geo.H, G: geo.G, solo: false, wd: geo.W };
}

/**
 * The pose for a geometry and a picture: pitch, focal length and eye. Closed form, with one fixed-point
 * loop for the pitch (a fixed number of rounds, so both iPads get the same bits).
 * For a floor point at depth d along the view, its width scale is F / d and its row is
 *   v = cy - F tan(p) + (F ez / cos(p)) / d.
 * The taper fixes d at the head pin over d at the foul line; the two pinned rows then fix F ez / cos(p),
 * the foul line's width fixes F, and the foul line's row fixes the pitch.
 */
function fit(geo, pic, v) {
  const run = geo.foulY - geo.headY; // foul line to head pin, along the lane
  const tau = Math.min(0.95, Math.max(0.2, v.taper));
  const vF = pic.solo ? v.foulF * pic.L : pic.H + pic.G + v.foulF * pic.H;
  const vH = pic.solo ? v.headF * pic.L : v.headF * pic.H;
  const cy = pic.L / 2;
  const B = (vF - vH) / (1 - tau); // F ez / cos(p) / dF
  let c = 0.95;
  let s = Math.sqrt(1 - c * c);
  let dF = 0;
  let F = 0;
  for (let i = 0; i < 48; i++) {
    dF = (run * c * tau) / (1 - tau); // the foul line's depth
    F = (v.foulW * pic.wd * dF) / geo.lw;
    const t = (cy - vF + B) / F; // tan(pitch)
    c = 1 / Math.sqrt(1 + t * t);
    s = t * c;
  }
  dF = (run * c * tau) / (1 - tau);
  F = (v.foulW * pic.wd * dF) / geo.lw;
  const ez = (B * dF * c) / F;
  const sF = (dF - ez * s) / c; // the foul line's distance from the eye, along the floor
  return { s, c, pitch: Math.asin(s), F, ez, ey: geo.foulY + sF, dH: dF / tau };
}

/**
 * The camera. `cam` fields: W, L (the picture), F (focal length, picture px), cx, cy (principal point:
 * the picture's middle), pitch, ex, ey, ez (the eye, lane px), f (unit view direction), u (unit
 * picture-up direction); right is +x.
 * @param {object} geo bowlingGeometry(...)
 * @param {{W:number,L:number,H:number,G:number,wd:number,solo:boolean}} pic pictureOf(...)
 */
export function makeCamera3d(geo, pic, v, out) {
  const p = v || (pic.solo ? VIEW3D.solo : VIEW3D.duo);
  const a = fit(geo, pic, p);
  const cam = out || { f: [0, 0, 0], u: [0, 0, 0] };
  cam.W = pic.W;
  cam.L = pic.L;
  // the lens shift: the principal point moves so the head pin stands `centre` of the way back to the middle
  cam.cx = pic.W / 2 + ((p.centre || 0) * a.F * (p.shift || 0) * geo.lw) / a.dH;
  cam.cy = pic.L / 2;
  cam.F = a.F;
  cam.pitch = a.pitch;
  cam.ex = geo.cx + (p.shift || 0) * geo.lw;
  cam.ey = a.ey;
  cam.ez = a.ez;
  cam.f[0] = 0;
  cam.f[1] = -a.c;
  cam.f[2] = -a.s;
  cam.u[0] = 0;
  cam.u[1] = -a.s;
  cam.u[2] = a.c;
  return cam;
}

/**
 * World point to picture px. `out.d` is the depth along the view (px; <= 0 is behind the camera).
 * @returns {{u:number, v:number, d:number}}
 */
export function project(cam, x, y, z, out) {
  const o = out || { u: 0, v: 0, d: 0 };
  const qx = x - cam.ex;
  const qy = y - cam.ey;
  const qz = z - cam.ez;
  const d = qy * cam.f[1] + qz * cam.f[2];
  const up = qy * cam.u[1] + qz * cam.u[2];
  o.d = d;
  o.u = cam.cx + (cam.F * qx) / d;
  o.v = cam.cy - (cam.F * up) / d;
  return o;
}

/**
 * Picture px to the point of the plane z (default 0, the lane's surface) under it, in lane coordinates.
 * `out.ok` is false when the ray never comes down to that plane in front of the camera.
 * @returns {{x:number, y:number, ok:boolean}}
 */
export function pictureToLane(cam, u, v, out, z = 0) {
  const o = out || { x: 0, y: 0, ok: false };
  const rx = (u - cam.cx) / cam.F;
  const ru = (cam.cy - v) / cam.F;
  const dy = cam.f[1] + ru * cam.u[1];
  const dz = cam.f[2] + ru * cam.u[2];
  const k = dz < -1e-9 ? (z - cam.ez) / dz : -1;
  o.ok = k > 0;
  o.x = cam.ex + rx * k;
  o.y = cam.ey + dy * k;
  return o;
}

/**
 * World to picture clip, with the depth range in px. Column-major 4x4 (see cornhole/camera.js), plus the
 * lens shift: clip x gains (2 (cx - W/2) / W) times the depth.
 */
export function pictureMatrix3d(cam, out) {
  const m = pictureMatrix(cam, 60, 90000, out);
  const k = (2 * (cam.cx - cam.W / 2)) / cam.W;
  if (k !== 0) {
    m[4] += k * cam.f[1];
    m[8] += k * cam.f[2];
    m[12] += k * -(cam.ey * cam.f[1] + cam.ez * cam.f[2]);
  }
  return m;
}
