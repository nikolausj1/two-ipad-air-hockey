// Cornhole: the one camera both iPads share. Pure maths: no DOM, runs under plain node.
// Written by the lead. See docs/rec-room/CONTRACT-cornhole.md section 3.
//
// The picture is the lane frame of CONTRACT.md section 1: W wide and L = 2H + G long, in
// the host's CSS px, with the thrower at the bottom (v = L). A pinhole camera stands behind
// and above the thrower and looks down the yard; the two iPads each show their part of that
// one picture, so a bag flies across the seam. On one iPad the picture is one screen.
//
// The camera is fitted, not placed: the pitch and the distance are the art choices, and two
// things are pinned in the picture (where the foul line is and where the board's front edge
// is). The fit is closed form, so both iPads get the same camera from the same cfg.

import { TUNING, WORLD, REF_W, REF_H, FAR, isFar } from './tuning.js';

/**
 * The world on one device: one screen is the whole picture (so H is half of it and G is 0).
 * The picture is as tall as the screen and REF_W : REF_H wide, unless the screen is narrower
 * than that (a phone): then it is the screen's own shape, so the play uses the whole height.
 * `w` is the screen's width in the same px as `h`; left out, the reference shape.
 */
export function soloWorld(h, w) {
  const ref = REF_W / REF_H;
  const a = typeof w === 'number' && w > 0 && h > 0 ? Math.min(ref, w / h) : ref;
  return { W: a === ref ? (h * REF_W) / REF_H : h * a, H: h / 2, G: 0 };
}

/**
 * How far a one-device picture of this shape has moved from the reference camera to the tall
 * one: 0 at REF_W : REF_H and wider (nothing changes there), 1 at `soloTallAspect` and narrower,
 * smooth in between.
 * @param {number} aspect picture width over picture height
 */
export function tallness(aspect, tuning) {
  const t = tuning || TUNING;
  const ref = REF_W / REF_H;
  const to = t.soloTallAspect;
  if (!(aspect < ref - 1e-6)) return 0;
  const k = Math.min(1, Math.max(0, (ref - aspect) / (ref - to)));
  return k * k * (3 - 2 * k);
}

/**
 * @param {{W:number,H:number,G:number}} cfg the picture: W wide, 2H + G long
 * @param {object} tuning
 * @param {'duo'|'solo'} kind two iPads (seam in the middle) or one
 * @returns {object} cam: { W, L, F, cx, cy, pitch, ex, ey, ez, f:[x,y,z], u:[x,y,z], kind }
 *   eye (ex, ey, ez) in metres; `f` the unit view direction, `u` the unit picture-up
 *   direction, right is +x; F the focal length in picture px; (cx, cy) the principal point.
 */
export function makeCamera(cfg, tuning, kind) {
  const t0 = tuning || TUNING;
  // Far: the board stands farther down the yard and the camera is lower, from FAR's numbers.
  const far = isFar(t0);
  const t = far ? { ...t0, ...FAR } : t0;
  const frontY = far ? FAR.boardFrontY : WORLD.boardFrontY;
  const W = cfg.W;
  const L = 2 * cfg.H + cfg.G;
  const solo = kind === 'solo';
  const tall = solo ? tallness(W / L, t) : 0;
  const mix = (a, b) => a + (b - a) * tall;
  const pitch = ((solo ? mix(t.soloPitchDeg, t.soloTallPitchDeg) : t.duoPitchDeg) * Math.PI) / 180;
  const c = Math.cos(pitch);
  const s = Math.sin(pitch);
  // Where the pinned things are in the picture (px from the top).
  const v0 = solo ? mix(t.soloFoulFrac, t.soloTallFoulFrac) * L : cfg.H + cfg.G + t.duoFoulFrac * cfg.H; // the foul line (0, 0, 0)
  const v1 = solo ? mix(t.soloFrontFrac, t.soloTallFrontFrac) * L : cfg.H - t.duoFrontFrac * cfg.H; // the board's front top edge
  const D = solo ? mix(t.soloDist, t.soloTallDist) : t.duoDist; // depth of the foul line's middle along the view
  const cx = W / 2;
  const cy = L / 2;
  // A point's depth is a(P) + D and its height in the camera is b(P) + K, with
  // a = y cos - z sin, b = y sin + z cos, D = back cos + height sin, K = back sin - height cos.
  // The foul line gives F K = (cy - v0) D; the front edge then gives F.
  const a1 = frontY * c - WORLD.boardFrontZ * s;
  const b1 = frontY * s + WORLD.boardFrontZ * c;
  const FK = (cy - v0) * D;
  const F = ((cy - v1) * (a1 + D) - FK) / b1;
  const K = FK / F;
  const back = D * c + K * s;
  const height = D * s - K * c;
  return {
    kind: solo ? 'solo' : 'duo',
    far: far ? 1 : 0,
    tall, // 0 on the reference picture, 1 on a phone's
    W,
    L,
    F,
    cx,
    cy,
    pitch,
    ex: 0,
    ey: -back,
    ez: height,
    f: [0, c, -s],
    u: [0, s, c],
  };
}

/**
 * World point to picture px. `out.d` is the depth along the view (metres; <= 0 is behind the camera).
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
 * Picture px to the world point at height `z` under it (the finger on a level plane).
 * `out.ok` is false when the ray does not come down to that height in front of the camera.
 * @returns {{x:number, y:number, z:number, ok:boolean}}
 */
export function unproject(cam, u, v, z, out) {
  const o = out || { x: 0, y: 0, z: 0, ok: false };
  const rx = (u - cam.cx) / cam.F;
  const ru = (cam.cy - v) / cam.F;
  // The ray: f + rx * right + ru * up.
  const dx = rx;
  const dy = cam.f[1] + ru * cam.u[1];
  const dz = cam.f[2] + ru * cam.u[2];
  const k = dz < -1e-9 ? (z - cam.ez) / dz : -1;
  o.ok = k > 0;
  o.x = cam.ex + dx * k;
  o.y = cam.ey + dy * k;
  o.z = z;
  return o;
}

/**
 * Where the thrower's bags wait and how far back a held bag may be carried, for this picture.
 * The yard's own numbers (WORLD) hold unless the picture ends sooner, as it does on one iPad.
 * @returns {{rackY:number, holdMinY:number}} metres (y, negative: behind the foul line)
 */
export function handZone(cam) {
  const tmp = { x: 0, y: 0, z: 0, ok: false };
  const foulV = project(cam, 0, 0, 0).v;
  const room = cam.L - foulV; // picture px below the foul line
  const rackV = cam.L - Math.min(0.36 * room, 0.16 * cam.L);
  const rack = unproject(cam, cam.cx, rackV, 0, tmp);
  const rackY = rack.ok ? Math.max(WORLD.rackY, rack.y) : WORLD.rackY;
  const edge = unproject(cam, cam.cx, cam.L, WORLD.handZ, tmp);
  const holdMinY = edge.ok ? Math.max(WORLD.holdMinY, edge.y + 0.04) : WORLD.holdMinY;
  return { rackY, holdMinY };
}

/** Picture px per metre for something facing the camera at world point (x, y, z). */
export function scaleAt(cam, x, y, z) {
  const d = (y - cam.ey) * cam.f[1] + (z - cam.ez) * cam.f[2];
  return cam.F / d;
}

/**
 * World to "picture clip": a column-major 4x4 for WebGL in which the picture frame is the
 * square -1..1 (x right, y up: v = 0 is y = +1), and depth runs near..far to -1..1.
 * @returns {Float32Array} 16 numbers
 */
export function pictureMatrix(cam, near = 0.05, far = 40, out) {
  const m = out || new Float32Array(16);
  const { F, W, L, ex, ey, ez, f, u } = cam;
  // Camera space: xc = x - ex; yc = (p - e) . u; d = (p - e) . f. Then
  // clip.x = (2F/W) xc, clip.y = (2F/L) yc, clip.w = d, clip.z = A d + B.
  const sx = (2 * F) / W;
  const sy = (2 * F) / L;
  const A = (far + near) / (far - near);
  const B = (-2 * far * near) / (far - near);
  const tu = -(ey * u[1] + ez * u[2]);
  const tf = -(ey * f[1] + ez * f[2]);
  // column 0 (x)
  m[0] = sx;
  m[1] = 0;
  m[2] = 0;
  m[3] = 0;
  // column 1 (y)
  m[4] = 0;
  m[5] = sy * u[1];
  m[6] = A * f[1];
  m[7] = f[1];
  // column 2 (z)
  m[8] = 0;
  m[9] = sy * u[2];
  m[10] = A * f[2];
  m[11] = f[2];
  // column 3 (1)
  m[12] = -sx * ex;
  m[13] = sy * tu;
  m[14] = A * tf + B;
  m[15] = tf;
  return m;
}

/**
 * Picture clip to this device's clip: where the picture frame lands on this screen, with the
 * table's turn. Column-major 4x4 (a 2D affine map; depth untouched). Multiply
 * `screenMatrix * pictureMatrix` to draw the world on this device.
 * @param {object} lane lane.js's lane (its `laneToScreen` knows the role, the size and the angle)
 * @param {number} cw this canvas, CSS px
 * @param {number} ch
 */
export function screenMatrix(lane, cw, ch, out) {
  const m = out || new Float32Array(16);
  const { W } = lane.cfg;
  const L = lane.L;
  const o = lane.laneToScreen(0, 0, { x: 0, y: 0 });
  const ex = lane.laneToScreen(W, 0, { x: 0, y: 0 });
  const ey = lane.laneToScreen(0, L, { x: 0, y: 0 });
  // Screen px of picture clip (X, Y): lane u = (X + 1) W / 2, v = (1 - Y) L / 2.
  // sx = o.x + (ex.x - o.x)(X + 1)/2 + (ey.x - o.x)(1 - Y)/2, and the same for sy.
  const ax = (ex.x - o.x) / 2;
  const bx = (ey.x - o.x) / 2;
  const ay = (ex.y - o.y) / 2;
  const by = (ey.y - o.y) / 2;
  const sx0 = o.x + ax + bx;
  const sy0 = o.y + ay + by;
  // Device clip: x = 2 sx / cw - 1, y = 1 - 2 sy / ch.
  m.fill(0);
  m[0] = (2 * ax) / cw;
  m[1] = (-2 * ay) / ch;
  m[4] = (-2 * bx) / cw;
  m[5] = (2 * by) / ch;
  m[10] = 1;
  m[12] = (2 * sx0) / cw - 1;
  m[13] = 1 - (2 * sy0) / ch;
  m[15] = 1;
  return m;
}

/** out = a * b for column-major 4x4s. */
export function mul4(a, b, out) {
  const m = out || new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      m[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return m;
}
