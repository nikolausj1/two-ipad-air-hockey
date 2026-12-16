// Skee Ball in 3D: the cameras. Pure maths: no DOM, runs under plain node. Written by package G.
// See docs/rec-room/CONTRACT-skee3d.md section 3.
//
// Every camera is a pinhole with a lens shift, in the style of games/hoops/camera.js: a picture
// W by L px (on one device, the screen's own shape, or 820 : 1180 when the screen is wider), an
// eye, an orthonormal basis (r right, f forward, u picture-up) and a focal length F in picture px
// with its principal point (cx, cy). A world point is
//     q = p - eye;  d = q . f;  u_px = cx + F (q . r) / d;  v_px = cy - F (q . u) / d.
//
// The two fixed views are FITTED, not placed: for the eye the views' numbers give, the camera
// tries pitches (and, for the stand view, a few distances back) and keeps the one that makes the
// picture's key points (the ball in the hand, the foul line, the rails' near ends, the hop, the
// board's corners, every ring's wall, the hood) fill the picture with a margin all round, biggest
// first. A lens shift (cy) then centres the key points vertically, the way an architectural
// photographer keeps verticals parallel. So a phone and an iPad each get the best picture their
// shape allows, and the test checks the key points are on screen, not the numbers.

import { REF_W, REF_H } from './tuning.js';

export const VIEWS = ['stand', 'top', 'ball'];

/** The screen shape at which the tall camera is fully in (a 9 : 19.5 phone, 375 x 812 and its kin). */
export const TALL_ASPECT = 2.16;

const DEG = Math.PI / 180;
const mix = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * The world on one device. `viewH` the screen's height, `viewW` its width (same CSS px). The picture
 * is as tall as the screen and 820 : 1180 wide, unless the screen is narrower than that (a phone):
 * then it is the screen's own shape, so the play uses the whole height.
 * @returns {{W:number, H:number, G:number, L:number, tall:number}} L = 2H + G is the picture's height
 */
export function soloWorld(viewH, viewW) {
  const refW = (viewH * REF_W) / REF_H;
  const W = Number.isFinite(viewW) && viewW > 0 && viewW < refW ? viewW : refW;
  const w = { W, H: viewH / 2, G: 0, L: viewH, tall: 0 };
  w.tall = tallness(w);
  return w;
}

/** 0 for a picture 820 : 1180 or wider, rising to 1 at TALL_ASPECT (and held there beyond). */
export function tallness(cfg) {
  const L = cfg.L != null ? cfg.L : 2 * cfg.H + (cfg.G || 0);
  const a = L / cfg.W;
  const a0 = REF_H / REF_W;
  const t = (a - a0) / (TALL_ASPECT - a0);
  return t <= 1e-9 ? 0 : t >= 1 ? 1 : t;
}

// ---- the camera object -------------------------------------------------------------------------

function blank() {
  return { kind: 'stand', W: 1, L: 1, F: 1, cx: 0.5, cy: 0.5, pitch: 0, ex: 0, ey: 0, ez: 0, f: [0, 1, 0], u: [0, 0, 1], r: [1, 0, 0], tall: 0, rig: null };
}

function pose(cam, ex, ey, ez, f, u) {
  cam.ex = ex;
  cam.ey = ey;
  cam.ez = ez;
  cam.f[0] = f[0];
  cam.f[1] = f[1];
  cam.f[2] = f[2];
  cam.u[0] = u[0];
  cam.u[1] = u[1];
  cam.u[2] = u[2];
  // r = f x u (right-handed: r x f = u)
  cam.r[0] = f[1] * u[2] - f[2] * u[1];
  cam.r[1] = f[2] * u[0] - f[0] * u[2];
  cam.r[2] = f[0] * u[1] - f[1] * u[0];
  cam.pitch = Math.asin(clamp(-f[2], -1, 1));
  return cam;
}

/** Looking along f (unit) with the picture's up as near the world's as possible. */
function lookPose(cam, ex, ey, ez, fx, fy, fz) {
  const n = Math.hypot(fx, fy, fz) || 1;
  const f = [fx / n, fy / n, fz / n];
  // r = normalize(f x z): (fy, -fx, 0)
  let rx = f[1];
  let ry = -f[0];
  const rn = Math.hypot(rx, ry);
  if (rn < 1e-6) {
    rx = 1;
    ry = 0;
  } else {
    rx /= rn;
    ry /= rn;
  }
  // u = r x f
  const u = [ry * f[2], -rx * f[2], rx * f[1] - ry * f[0]];
  return pose(cam, ex, ey, ez, f, u);
}

// ---- the picture's key points ------------------------------------------------------------------

/** What every view must show, as a flat [x, y, z, ...] list. */
export function keyPoints(geo) {
  const pts = [];
  const r = geo.ballR;
  const add = (x, y, z) => pts.push(x, y, z);
  // the ball in the hand
  const h = geo.hand;
  for (const dx of [-r, r]) for (const dz of [-r, r]) add(h[0] + dx, h[1], h[2] + dz);
  add(h[0], h[1] - r, h[2]);
  add(h[0], h[1] + r, h[2]);
  // the foul line
  add(-geo.lane.halfW, geo.foulY, 0);
  add(geo.lane.halfW, geo.foulY, 0);
  // the rails' near ends
  for (const sx of [-1, 1]) {
    add(sx * geo.rails.innerX, 0, 0);
    add(sx * geo.rails.outerX, 0, 0);
    add(sx * geo.rails.outerX, 0, geo.rails.top);
    add(sx * geo.rails.innerX, 0, geo.rails.top);
  }
  // the hop's lip
  add(-geo.lane.halfW, geo.hop.y1, geo.hop.lip[1]);
  add(geo.lane.halfW, geo.hop.y1, geo.hop.lip[1]);
  // the board's corners, at the wall tops, and the walls' ends
  const b = geo.board;
  for (const u of [b.uMin, b.uMax]) {
    for (const v of [0, b.length]) {
      const a = geo.fromBoard(u, v, geo.walls.h);
      add(a[0], a[1], a[2]);
    }
  }
  // every ring: its wall's top all round (the horseshoe: its arc and arms) and the hole's centre
  for (const q of geo.rings) {
    const a0 = q.shoe ? Math.PI : 0;
    const a1 = q.shoe ? 2 * Math.PI : 2 * Math.PI;
    for (let i = 0; i <= 8; i++) {
      const a = a0 + ((a1 - a0) * i) / 8;
      const p = geo.fromBoard(q.c[0] + q.R * Math.cos(a), q.c[1] + q.R * Math.sin(a), q.wallH);
      add(p[0], p[1], p[2]);
    }
    const c = geo.fromBoard(q.hole.c[0], q.hole.c[1], 0);
    add(c[0], c[1], c[2]);
  }
  // the hood's eight corners
  const hd = geo.hood;
  for (const x of [hd.min[0], hd.max[0]]) for (const y of [hd.min[1], hd.max[1]]) for (const z of [hd.min[2], hd.max[2]]) add(x, y, z);
  return pts;
}

/** Fit a lens to `pts` for an eye and a pitch: { F, cy } with the points centred and inside the margins, or null. */
function fitLens(W, L, ex, ey, ez, pitch, pts, mx, my) {
  const c = Math.cos(pitch);
  const s = Math.sin(pitch);
  let sxMax = 0;
  let svMin = Infinity;
  let svMax = -Infinity;
  for (let i = 0; i < pts.length; i += 3) {
    const qy = pts[i + 1] - ey;
    const qz = pts[i + 2] - ez;
    const d = qy * c - qz * s;
    if (d < 0.08) return null;
    const up = qy * s + qz * c;
    const sx = Math.abs(pts[i] - ex) / d;
    const sv = up / d;
    if (sx > sxMax) sxMax = sx;
    if (sv < svMin) svMin = sv;
    if (sv > svMax) svMax = sv;
  }
  const Fh = (W * (0.5 - mx)) / Math.max(sxMax, 1e-6);
  const Fv = (L * (1 - 2 * my)) / Math.max(svMax - svMin, 1e-6);
  const F = Math.min(Fh, Fv);
  return { F, cy: L / 2 + (F * (svMax + svMin)) / 2 };
}

function fixedCamera(kind, world, geo, eyeBack, eyeUp, backMax, pitchLo, pitchHi, margin, tall) {
  const W = world.W;
  const L = world.L != null ? world.L : 2 * world.H + (world.G || 0);
  const pts = keyPoints(geo);
  const board = geo.board;
  const bc = geo.fromBoard(0, board.length * 0.5, 0);
  let best = null;
  const myScale = W / L; // the same border in px both ways: margin * W each side
  const mx = margin;
  const my = margin * myScale;
  if (kind === 'top') {
    let ymin = Infinity;
    let ymax = -Infinity;
    for (let i = 1; i < pts.length; i += 3) {
      ymin = Math.min(ymin, pts[i]);
      ymax = Math.max(ymax, pts[i]);
    }
    const ey = (ymin + ymax) / 2;
    const lens = fitLens(W, L, 0, ey, eyeUp, Math.PI / 2, pts, mx, my);
    best = { ey, ez: eyeUp, pitch: Math.PI / 2, ...lens };
  } else {
    const steps = Math.max(1, Math.round((backMax - eyeBack) / 0.05));
    for (let k = 0; k <= steps; k++) {
      const back = eyeBack + ((backMax - eyeBack) * k) / steps;
      const ey = -back;
      for (let pd = pitchLo; pd <= pitchHi + 1e-9; pd += 0.5) {
        const lens = fitLens(W, L, 0, ey, eyeUp, pd * DEG, pts, mx, my);
        if (!lens) continue;
        const c = Math.cos(pd * DEG);
        const s = Math.sin(pd * DEG);
        const depth = (bc[1] - ey) * c - (bc[2] - eyeUp) * s;
        const score = lens.F / depth; // how big the board comes out
        if (!best || score > best.score) best = { ey, ez: eyeUp, pitch: pd * DEG, score, ...lens };
      }
    }
  }
  const cam = blank();
  cam.kind = kind;
  cam.W = W;
  cam.L = L;
  cam.F = best.F;
  cam.cx = W / 2;
  cam.cy = best.cy;
  cam.tall = tall;
  const c = Math.cos(best.pitch);
  const s = Math.sin(best.pitch);
  pose(cam, 0, best.ey, best.ez, [0, c, -s], [0, s, c]);
  cam.pitch = best.pitch;
  return cam;
}

/**
 * The fixed cameras: 'stand' (standing behind the lane, looking up it) and 'top' (straight down).
 * @returns {object} cam: { kind, W, L, F, cx, cy, pitch, ex, ey, ez, f, u, r, tall, rig }
 */
export function viewCamera(view, world, geo) {
  const k = geo.camera;
  const tall = world.tall != null ? world.tall : tallness(world);
  if (view === 'top') {
    return fixedCamera('top', world, geo, 0, k.topHeight, 0, 90, 90, k.topMargin, tall);
  }
  return fixedCamera(
    'stand',
    world,
    geo,
    mix(k.standBack, k.standTallBack, tall),
    mix(k.standUp, k.standTallUp, tall),
    mix(k.standBackMax, k.standTallBackMax, tall),
    k.standPitchMin,
    k.standPitchMax,
    k.standMargin,
    tall,
  );
}

// ---- the screen mapping ------------------------------------------------------------------------

/** World point to picture px. `out.d` is the depth along the view in metres (<= 0 is behind the camera). */
export function project(cam, x, y, z, out) {
  const o = out || { u: 0, v: 0, d: 0 };
  const qx = x - cam.ex;
  const qy = y - cam.ey;
  const qz = z - cam.ez;
  const f = cam.f;
  const u = cam.u;
  const r = cam.r;
  const d = qx * f[0] + qy * f[1] + qz * f[2];
  const up = qx * u[0] + qy * u[1] + qz * u[2];
  const rt = qx * r[0] + qy * r[1] + qz * r[2];
  o.d = d;
  o.u = cam.cx + (cam.F * rt) / d;
  o.v = cam.cy - (cam.F * up) / d;
  return o;
}

/**
 * Picture px to the point of a plane under it. `plane` is `{ n: [x, y, z], d }` (n . p = d), or
 * `{ n, point: [x, y, z] }`, or a number (the horizontal plane z = number). `out.ok` is false when
 * the ray does not meet the plane in front of the camera.
 * @returns {{x:number, y:number, z:number, ok:boolean}}
 */
export function unprojectToPlane(cam, sx, sy, plane, out) {
  const o = out || { x: 0, y: 0, z: 0, ok: false };
  let n;
  let pd;
  if (typeof plane === 'number') {
    n = UP;
    pd = plane;
  } else {
    n = plane.n;
    pd = plane.d != null ? plane.d : n[0] * plane.point[0] + n[1] * plane.point[1] + n[2] * plane.point[2];
  }
  const a = (sx - cam.cx) / cam.F;
  const b = (cam.cy - sy) / cam.F;
  const dx = cam.f[0] + a * cam.r[0] + b * cam.u[0];
  const dy = cam.f[1] + a * cam.r[1] + b * cam.u[1];
  const dz = cam.f[2] + a * cam.r[2] + b * cam.u[2];
  const den = n[0] * dx + n[1] * dy + n[2] * dz;
  const k = Math.abs(den) > 1e-9 ? (pd - (n[0] * cam.ex + n[1] * cam.ey + n[2] * cam.ez)) / den : -1;
  o.ok = k > 0 && Number.isFinite(k);
  o.x = cam.ex + dx * k;
  o.y = cam.ey + dy * k;
  o.z = cam.ez + dz * k;
  return o;
}
const UP = [0, 0, 1];

/** Picture px per metre for something facing the camera at world point (x, y, z). */
export function scaleAt(cam, x, y, z) {
  const d = (x - cam.ex) * cam.f[0] + (y - cam.ey) * cam.f[1] + (z - cam.ez) * cam.f[2];
  return cam.F / d;
}

/**
 * World to clip for WebGL: the picture frame is the square -1..1 (x right, y up), depth near..far to
 * -1..1. Column-major 16 numbers; agrees with `project` (lens shift included).
 * @returns {Float32Array}
 */
export function pictureMatrix(cam, near = 0.05, far = 40, out) {
  const m = out || new Float32Array(16);
  const { F, W, L, f, u, r } = cam;
  const sx = (2 * F) / W;
  const sy = (2 * F) / L;
  const kx = (2 * cam.cx) / W - 1;
  const ky = 1 - (2 * cam.cy) / L;
  const A = (far + near) / (far - near);
  const B = (-2 * far * near) / (far - near);
  const er = cam.ex * r[0] + cam.ey * r[1] + cam.ez * r[2];
  const eu = cam.ex * u[0] + cam.ey * u[1] + cam.ez * u[2];
  const ef = cam.ex * f[0] + cam.ey * f[1] + cam.ez * f[2];
  for (let i = 0; i < 3; i++) {
    m[i * 4 + 0] = sx * r[i] + kx * f[i];
    m[i * 4 + 1] = sy * u[i] + ky * f[i];
    m[i * 4 + 2] = A * f[i];
    m[i * 4 + 3] = f[i];
  }
  m[12] = -(sx * er + kx * ef);
  m[13] = -(sy * eu + ky * ef);
  m[14] = B - A * ef;
  m[15] = -ef;
  return m;
}

// ---- blending ----------------------------------------------------------------------------------

function copyCam(a, out) {
  out.kind = a.kind;
  out.W = a.W;
  out.L = a.L;
  out.F = a.F;
  out.cx = a.cx;
  out.cy = a.cy;
  out.pitch = a.pitch;
  out.ex = a.ex;
  out.ey = a.ey;
  out.ez = a.ez;
  out.f = out.f || [0, 0, 0];
  out.u = out.u || [0, 0, 0];
  out.r = out.r || [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    out.f[i] = a.f[i];
    out.u[i] = a.u[i];
    out.r[i] = a.r[i];
  }
  out.tall = a.tall;
  out.rig = null;
  return out;
}

/**
 * Between two cameras, t from 0 (a) to 1 (b). The eye and the lens move linearly, the aim turns
 * the short way (the directions are blended and renormalised: 0 and 1 give the ends exactly).
 * Pass an `out` to avoid allocating. For the 0.5 s view change and the glide to the front.
 */
export function blendCamera(a, b, t, out) {
  const o = out || blank();
  if (!(t > 0)) return copyCam(a, o);
  if (!(t < 1)) return copyCam(b, o);
  o.kind = t < 0.5 ? a.kind : b.kind;
  o.W = mix(a.W, b.W, t);
  o.L = mix(a.L, b.L, t);
  o.F = mix(a.F, b.F, t);
  o.cx = mix(a.cx, b.cx, t);
  o.cy = mix(a.cy, b.cy, t);
  o.tall = mix(a.tall, b.tall, t);
  o.rig = null;
  const f = [mix(a.f[0], b.f[0], t), mix(a.f[1], b.f[1], t), mix(a.f[2], b.f[2], t)];
  const fn = Math.hypot(f[0], f[1], f[2]) || 1;
  f[0] /= fn;
  f[1] /= fn;
  f[2] /= fn;
  // up: blend, then make it perpendicular to f
  let ux = mix(a.u[0], b.u[0], t);
  let uy = mix(a.u[1], b.u[1], t);
  let uz = mix(a.u[2], b.u[2], t);
  const dot = ux * f[0] + uy * f[1] + uz * f[2];
  ux -= dot * f[0];
  uy -= dot * f[1];
  uz -= dot * f[2];
  const un = Math.hypot(ux, uy, uz) || 1;
  o.f = o.f || [0, 0, 0];
  o.u = o.u || [0, 0, 0];
  o.r = o.r || [0, 0, 0];
  pose(o, mix(a.ex, b.ex, t), mix(a.ey, b.ey, t), mix(a.ez, b.ez, t), f, [ux / un, uy / un, uz / un]);
  return o;
}

// ---- the ball camera ---------------------------------------------------------------------------

/**
 * The lowest an eye (or anything a ball's size) may be at (x, y): above the lane, the hop, the board
 * and the rails, `m` clear of each. The gutter and the open air are free.
 */
export function minEyeZ(geo, x, y, m) {
  let z = geo.floorZ + 0.3;
  const ax = Math.abs(x);
  const hp = geo.hop;
  if (y <= hp.y1 + 1e-9) {
    z = Math.max(z, geo.hopZ(y).z + m);
    if (y >= -0.2 && ax > geo.rails.innerX - m) z = Math.max(z, geo.rails.top + m);
  } else if (y < geo.gutter.y1) {
    // over the gutter: above the lip's height so the eye does not dip into the gap's far side
    z = Math.max(z, geo.board.origin[2] + m);
  }
  if (y >= geo.board.origin[1] - 1e-9) {
    const b = geo.board;
    const dy = y - b.origin[1];
    const tanT = Math.tan(b.tilt);
    const cosT = Math.cos(b.tilt);
    const plane = b.origin[2] + dy * tanT;
    // the board's own height plus the walls: stay above their tops everywhere over the board
    z = Math.max(z, plane + (geo.walls.h + m) / cosT);
  }
  return z;
}

const SPR_KEYS = ['e0', 'e1', 'e2', 'l0', 'l1', 'l2', 'F', 'cx', 'cy'];

/** Critically damped step of x (velocity v) towards target: exact for a fixed target. */
function spring(rig, key, target, w, dt) {
  const x = rig[key];
  const v = rig['v' + key];
  const d = x - target;
  const e = Math.exp(-w * dt);
  const c = v + w * d;
  rig[key] = target + (d + c * dt) * e;
  rig['v' + key] = (v - w * c * dt) * e;
}

function ballPos(b, out) {
  if (!b) return null;
  const p = b.pos || b.p;
  if (p) {
    out[0] = p[0];
    out[1] = p[1];
    out[2] = p[2];
    return out;
  }
  if (Number.isFinite(b.x)) {
    out[0] = b.x;
    out[1] = b.y;
    out[2] = b.z;
    return out;
  }
  return null;
}
function ballVel(b, out) {
  const v = b.vel || b.v;
  if (v) {
    out[0] = v[0];
    out[1] = v[1];
    out[2] = v[2];
  } else {
    out[0] = b.vx || 0;
    out[1] = b.vy || 0;
    out[2] = b.vz || 0;
  }
  return out;
}

/**
 * The live ball camera. A critically damped chase: the eye follows a point `ballBack` behind the ball
 * (along its heading, which never swings more than `ballYawMaxDeg` from straight up the lane) and
 * `ballUp` above it; the aim follows a point `ballAhead` in front of it; the lens eases from the stand
 * view's long one to a wide one. It never snaps and the eye never comes within `eyeMargin` (> a ball
 * radius) of the lane, the rails, the hop or the board.
 *
 * Call it every frame. The first call takes `prev` = the stand camera (`viewCamera('stand', ...)`),
 * so the camera starts from the stand view; later calls take the camera the last call returned.
 * With `out` (may be `prev`) nothing is allocated.
 *
 * @param {{W:number,H:number,G:number,L:number}} world
 * @param {object} geo
 * @param {object|null} ball the ball being followed, or null/undefined to let go. A position `pos` or
 *   `p` ([x, y, z]) or `x, y, z`; a velocity `vel` or `v` or `vx, vy, vz`. `live: false`, `dropped`,
 *   `over` or `done` truthy lets go too.
 *   When the ball is let go (it dropped into a ring, or into the gutter, or `ball` is null) the camera
 *   eases back to the stand camera (critically damped, no overshoot); `cam.settled` is true once it is
 *   there (to 1 mm and 1 mrad), so the caller may then switch to `viewCamera('stand', ...)`.
 * @param {object} prev the stand camera, or the camera this function last returned
 * @param {number} dt seconds since the last call
 */
export function ballCamera(world, geo, ball, prev, dt, out) {
  const o = out || blank();
  const k = geo.camera;
  const W = world.W;
  const L = world.L != null ? world.L : 2 * world.H + (world.G || 0);
  let rig = prev.rig;
  if (!rig || rig.W !== W || rig.L !== L) {
    // The stand camera is the start (and the place to come back to).
    const stand = prev.kind === 'stand' && !prev.rig ? prev : viewCamera('stand', world, geo);
    const D = 4;
    rig = {
      W,
      L,
      stand,
      e0: prev.ex,
      e1: prev.ey,
      e2: prev.ez,
      l0: prev.ex + prev.f[0] * D,
      l1: prev.ey + prev.f[1] * D,
      l2: prev.ez + prev.f[2] * D,
      F: prev.F,
      cx: prev.cx,
      cy: prev.cy,
      yaw: 0,
      settled: false,
    };
    for (const key of SPR_KEYS) rig['v' + key] = 0;
  } else if (out !== prev) {
    rig = { ...rig };
  }
  const p = ballPos(ball, _p);
  const live = !!p && ball.live !== false && !ball.dropped && !ball.over && !ball.done;
  const st = rig.stand;
  let t0;
  let t1;
  let t2;
  let l0;
  let l1;
  let l2;
  let Ft;
  let cxT;
  let cyT;
  if (live) {
    const v = ballVel(ball, _v);
    const sp = Math.hypot(v[0], v[1]);
    const yMax = k.ballYawMaxDeg * DEG;
    if (sp > 0.3) {
      const want = clamp(Math.atan2(v[0], v[1]), -yMax, yMax);
      rig.yaw += (want - rig.yaw) * (1 - Math.exp(-8 * Math.min(dt, 0.1)));
    }
    const hx = Math.sin(rig.yaw);
    const hy = Math.cos(rig.yaw);
    t0 = p[0] - hx * k.ballBack;
    t1 = p[1] - hy * k.ballBack;
    t2 = p[2] + k.ballUp;
    t2 = Math.max(t2, minEyeZ(geo, t0, t1, k.eyeMargin * 1.2));
    l0 = p[0] + hx * k.ballAhead;
    l1 = p[1] + hy * k.ballAhead;
    l2 = p[2] + clamp(v[2], -2, 3) * 0.1;
    Ft = W / 2 / Math.tan((k.ballHfovDeg * DEG) / 2);
    cxT = W / 2;
    cyT = L * 0.5;
    rig.settled = false;
  } else {
    t0 = st.ex;
    t1 = st.ey;
    t2 = st.ez;
    const D = 4;
    l0 = st.ex + st.f[0] * D;
    l1 = st.ey + st.f[1] * D;
    l2 = st.ez + st.f[2] * D;
    Ft = st.F;
    cxT = st.cx;
    cyT = st.cy;
  }
  // Step the springs in slices of at most 1/60 s so a long frame cannot jump.
  let left = Math.max(0, Number.isFinite(dt) ? dt : 0);
  const w = k.ballOmega * (live ? 1 : 0.8);
  while (left > 1e-9) {
    const h = Math.min(left, 1 / 60);
    left -= h;
    spring(rig, 'e0', t0, w, h);
    spring(rig, 'e1', t1, w, h);
    spring(rig, 'e2', t2, w, h);
    spring(rig, 'l0', l0, w, h);
    spring(rig, 'l1', l1, w, h);
    spring(rig, 'l2', l2, w, h);
    spring(rig, 'F', Ft, w, h);
    spring(rig, 'cx', cxT, w, h);
    spring(rig, 'cy', cyT, w, h);
    // Never inside anything: lift the eye (the clamp keeps it continuous because the spring is smooth).
    const mz = minEyeZ(geo, rig.e0, rig.e1, k.eyeMargin * 1.2);
    if (rig.e2 < mz) {
      rig.e2 = mz;
      if (rig.ve2 < 0) rig.ve2 = 0;
    }
  }
  if (!live) {
    const dpos = Math.hypot(rig.e0 - st.ex, rig.e1 - st.ey, rig.e2 - st.ez);
    const dl = Math.hypot(rig.l0 - l0, rig.l1 - l1, rig.l2 - l2) / 4;
    rig.settled = dpos < 1e-3 && dl < 1e-3 && Math.abs(rig.F - st.F) < 1e-3 * st.F && Math.abs(rig.cy - st.cy) < 0.01;
  }
  o.kind = 'ball';
  o.W = W;
  o.L = L;
  o.F = rig.F;
  o.cx = rig.cx;
  o.cy = rig.cy;
  o.tall = world.tall != null ? world.tall : tallness(world);
  o.f = o.f || [0, 0, 0];
  o.u = o.u || [0, 0, 0];
  o.r = o.r || [0, 0, 0];
  lookPose(o, rig.e0, rig.e1, rig.e2, rig.l0 - rig.e0, rig.l1 - rig.e1, rig.l2 - rig.e2);
  o.rig = rig;
  o.settled = rig.settled;
  return o;
}
const _p = [0, 0, 0];
const _v = [0, 0, 0];
