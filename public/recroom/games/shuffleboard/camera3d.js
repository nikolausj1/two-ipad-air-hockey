// Shuffleboard, first-person view: the one camera both iPads share. Pure maths: no DOM, runs
// under plain node. See docs/rec-room/CONTRACT-shuffle3d.md.
//
// The picture is the room frame of CONTRACT 1: W wide and L = 2H + G long, in the host's CSS px,
// shooter at the bottom (v = L). The world is the lane frame with a height: x across, y along
// (y = L at the shooter's end, the far end near y = 0), z up from the board's top (the felt in the
// gutters is below it, the rails above it). A pinhole camera hangs over the shooter's end and
// looks down the table; the two iPads show their halves of that one picture, so the table runs
// across the seam. On one device the picture is the screen.
//
// The camera is fitted, not placed. Four things are pinned in the picture (VIEW3D) and the
// closed form of that fit gives the pitch, the focal length and where the eye is, so two iPads
// given the same cfg get the same camera to the last bit.
//
// `lift` slides the camera from that first-person pose (0) to straight overhead (1). At 1 the
// table top (z = 0) lands on the same px as the 2D view's lane: lane (x, y) is picture (x, y).

import { pictureMatrix, screenMatrix, mul4 } from '../cornhole/camera.js';
import { LONG, longMap } from '../../tuning.js';

export { screenMatrix, mul4 };

const TAU = Math.PI * 2;
const LONG_OVER = 0.92; // the long table seen from overhead fills this share of the picture's length

/**
 * The numbers to tune. Each pin is a fraction, so every screen size gets the same picture.
 */
export const VIEW3D = {
  nearV: 0.94, // the board's near end (middle of it) lands this far down the picture, as a fraction of its length L
  foulV: 0.9, // the far foul line lands this far down the FAR iPad, as a fraction of H (under 1: above the seam and the bezel gap)
  taper: 0.5, // the board's far end is this wide in the picture compared with its near end (0.45 to 0.55 reads as a clear taper)
  nearWidth: 0.86, // the board's near end is this wide in the picture, as a fraction of W
  overheadF: 1.5, // the overhead camera has this many times the first-person focal length (and stands that high: less parallax in a spin)
  liftRamp: 0.2, // the turn: lift rises over this first share of the half turn, holds at 1, and falls over the last share
  dprCap: 2, // device pixel ratio cap
};

/**
 * Heights and sizes of the world in lane px, from the geometry. The board's top is z = 0.
 * @param {{W:number,r:number}} geo laneGeometry(...)
 */
export function worldSizes(geo) {
  const W = geo.W;
  const r = geo.r;
  const puckH = r * 0.64; // a table shuffleboard weight is about a third as tall as it is wide
  return {
    railW: W * 0.045, // the rail's width: the same as the 2D table's painted rail (view.js RAIL_FRAC)
    railH: W * 0.05, // how far the rail stands above the board
    gutterD: r * 1.05, // how far the felt lies below the board (the board is a thick slab in a deep cradle)
    puckH, // the puck's height
    domeH: r * 0.09, // how far the resin cap bulges above its rim
    liftZ: 0, // nobody lifts a shuffleboard puck: a held one stays on the board
    touchZ: puckH, // the finger's plane: the top of a puck lying on the board (the same number as puckH)
    floorZ: -W * 1.5, // the floor of the room
    lampH: W * 0.85, // the pendant lamps hang this high
  };
}

function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * How far the camera has lifted toward overhead for a table angle: 0 at rest (angle 0 or pi,
 * exactly), a smooth bump over each half turn, 1 in the middle of it. Depends on the angle alone,
 * so both iPads agree to the frame.
 * @param {number} angle lane.angle
 */
export function liftOf(angle, v = VIEW3D) {
  let a = angle % TAU;
  if (a < 0) a += TAU;
  if (a === 0 || a === Math.PI) return 0;
  const q = (a % Math.PI) / Math.PI; // progress through this half turn, 0..1
  if (!(q > 0)) return 0;
  const k = Math.min(0.5, Math.max(1e-3, v.liftRamp));
  return smooth(0, k, q) * smooth(0, k, 1 - q);
}

/** The picture's length (2H + G): the world's length too, except on the long table. */
export function pictureLength(geo) {
  return geo.long ? geo.PL : geo.L;
}

/**
 * The long table's pose (view3d 2): pinned by LONG (tuning.js) at the board's near end, its far end, the
 * near end's width and the taper. The map along the centre line is longMap's, the one laneGeometry placed the
 * foul lines with. Closed form, the same arithmetic as `fit` with the far end in place of the foul line.
 */
function fitLong(geo) {
  const W = geo.W;
  const PL = geo.PL;
  const Wb = geo.x1 - geo.x0;
  const Lb = geo.y1 - geo.y0;
  const { D, vN, vF } = longMap(geo, Lb);
  const m = (LONG.nearWidth * W * D) / Wb;
  const kappa = ((vN - vF) * D * (D + Lb)) / (m * Lb);
  let s = (PL / 2 - vN + (m * kappa) / D) / m;
  s = Math.min(0.985, Math.max(0.2, s));
  const c = Math.sqrt(1 - s * s);
  const ez = kappa * c;
  const ey = geo.y1 + (D - s * kappa); // behind the near end
  return { s, c, pitch: Math.asin(s), F: m * c, ey, ez };
}

/**
 * The first-person pose for a geometry: pitch, focal length and eye. Closed form.
 * @returns {{s:number, c:number, pitch:number, F:number, ey:number, ez:number}}
 */
function fit(geo, v) {
  if (geo.long) return fitLong(geo);
  const W = geo.W;
  const L = geo.L;
  const H = geo.H;
  const Wb = geo.x1 - geo.x0; // the board
  const Lb = geo.y1 - geo.y0;
  const rho = Math.min(0.95, Math.max(0.2, v.taper));
  const D = (Lb * rho) / (1 - rho); // the near end's depth is c * D, the far end's is c * D / rho
  const m = (v.nearWidth * W * D) / Wb; // F / cos(pitch), fixed by the width of the near end
  const vN = v.nearV * L;
  const vF = v.foulV * H;
  const lf = geo.y1 - geo.farFoulY; // how far the far foul line is from the near end along the board
  // In the plane down the middle, v(l) = cy - m s + m K / (c (D + l)) for a point l along the board
  // from its near end, with K the eye's height. The near end and the foul line give K and s.
  const kappa = ((vN - vF) * D * (D + lf)) / (m * lf); // K / c
  let s = (L / 2 - vN + (m * kappa) / D) / m;
  s = Math.min(0.985, Math.max(0.2, s));
  const c = Math.sqrt(1 - s * s);
  const ez = kappa * c;
  const ey = geo.y1 + (D - s * kappa); // behind the near end when positive, over the table when not
  return { s, c, pitch: Math.asin(s), F: m * c, ey, ez };
}

/**
 * The camera for a geometry at a lift. `cam` fields: W, L, F (focal length, picture px), cx, cy
 * (principal point: the picture's middle), pitch, ex, ey, ez (the eye, lane px), f (unit view
 * direction), u (unit picture-up direction), right is +x, lift.
 * @param {object} geo laneGeometry(...)
 * @param {number} [lift] 0 first person .. 1 overhead
 */
export function makeCamera3d(geo, lift = 0, v = VIEW3D, out) {
  const W = geo.W;
  const L = pictureLength(geo);
  const a = fit(geo, v);
  const t = Math.min(1, Math.max(0, lift));
  const F1 = a.F * v.overheadF;
  // Overhead, the short table's top lands on the 2D lane: one picture px per lane px. The long table does
  // not fit that picture, so its overhead camera stands higher, over the table's middle, and shows all of
  // it (LONG_OVER of the picture's length): during the turn it lifts away to see the whole table turn.
  const Lw = geo.L;
  const yMid = geo.long ? Lw / 2 : L / 2;
  const z1 = geo.long ? (F1 * Lw) / (LONG_OVER * L) : F1;
  let pitch;
  let c;
  let s;
  if (t >= 1) {
    pitch = Math.PI / 2;
    c = 0;
    s = 1;
  } else {
    pitch = a.pitch + (Math.PI / 2 - a.pitch) * t;
    c = Math.cos(pitch);
    s = Math.sin(pitch);
  }
  const cam = out || { f: [0, 0, 0], u: [0, 0, 0] };
  cam.W = W;
  cam.L = L;
  cam.cx = W / 2;
  cam.cy = L / 2;
  cam.F = a.F + (F1 - a.F) * t;
  cam.pitch = pitch;
  cam.ex = W / 2;
  if (geo.long && t > 0) {
    // The long table lifts about the point the camera looks at, which slides to the table's middle, so the
    // table stays in the middle of the picture all the way up (moving the eye in a straight line would
    // swing the table out of the picture half way).
    const aim0 = a.ey - (a.ez * a.c) / a.s;
    const dist0 = a.ez / a.s;
    const aim = aim0 + (yMid - aim0) * t;
    const dist = dist0 + (z1 - dist0) * t;
    cam.ey = aim + dist * c;
    cam.ez = dist * s;
  } else {
    cam.ey = a.ey + (yMid - a.ey) * t;
    cam.ez = a.ez + (z1 - a.ez) * t; // overhead, the eye stands F high: one picture px per lane px on the board (the long table: higher)
  }
  cam.f[0] = 0;
  cam.f[1] = -c;
  cam.f[2] = -s;
  cam.u[0] = 0;
  cam.u[1] = -s;
  cam.u[2] = c;
  cam.lift = t;
  cam.long = !!geo.long;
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
 * Picture px to the point of the plane z (default 0, the board's top) under it, in lane coordinates.
 * `out.ok` is false when the ray never comes down to that plane in front of the camera.
 * @returns {{x:number, y:number, ok:boolean}}
 */
export function pictureToLane(cam, u, v, out, z = 0) {
  const o = out || { x: 0, y: 0, ok: false };
  const rx = (u - cam.cx) / cam.F;
  const ru = (cam.cy - v) / cam.F;
  const dx = rx;
  const dy = cam.f[1] + ru * cam.u[1];
  const dz = cam.f[2] + ru * cam.u[2];
  const k = dz < -1e-9 ? (z - cam.ez) / dz : -1;
  o.ok = k > 0;
  o.x = cam.ex + dx * k;
  o.y = cam.ey + dy * k;
  return o;
}

/**
 * The point on the ray from the eye through (x, y, z0) that is at height z1: where something
 * lifted to z1 must sit so it still appears at the same place in the picture as (x, y, z0).
 */
export function alongRay(cam, x, y, z0, z1, out) {
  const o = out || { x: 0, y: 0 };
  const k = (z1 - cam.ez) / (z0 - cam.ez);
  o.x = cam.ex + (x - cam.ex) * k;
  o.y = cam.ey + (y - cam.ey) * k;
  return o;
}

/** World to picture clip, with the depth range in px. Column-major 4x4 (see cornhole/camera.js). */
export function pictureMatrix3d(cam, out) {
  // The long table's eye stands thousands of px back: a nearer near plane would waste the depth buffer.
  return pictureMatrix(cam, cam.long ? 400 : 20, 60000, out);
}
