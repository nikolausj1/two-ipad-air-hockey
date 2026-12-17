// Skee Ball's glide, the pure part (CONTRACT 39.1): the relief model of the machine and the camera that
// leaves the play picture. No DOM, no GL: plain arrays and numbers, so node can check it.
//
// THE IDEA. The play picture (view.js) is a painting in lane units that already fakes a slanted view: a
// height z is drawn `LEAN` px up the screen per px, and the board is drawn foreshortened (`TILT`). Read
// that as a real camera: an orthographic one, pitched `ALPHA` = atan(LEAN) from straight down, whose
// picture is `screen = A (x, y - LEAN z)` ( A: the lane's own map to the screen). Stretch y and z by
// K = 1 / cos(ALPHA) and that is an exact, rigid orthographic camera in a metric world:
//
//     world = (x, y K, z K)        ( x, y: lane units; z: the picture's "lift" )
//
// So the machine is built in lane units, lifted by heights, and the first frame of the glide is that
// camera over it: every surface is textured by looking its position up in the picture through the same
// camera (projective texturing), which is the picture itself, pixel for pixel. The glide then moves the
// camera (pitch, roll, centre) while its lens goes from orthographic to a pinhole (`b` 0 to 1), ending at
// the machine's front. What the picture could not show (faces turned away, what a wall hid) is painted.
//
// World units are lane px; the world's x is the lane's x, its y runs toward the roller (the near end of
// the machine is the largest y), its z is up, and the floor is `-hc`.

import { __test } from './view.js';

export const LEAN = __test.LEAN; // 0.8: px up the screen per px of height in the picture
export const TILT = __test.TILT; // 0.62: the board's foreshortening
export const ALPHA = Math.atan(LEAN);
export const CA = Math.cos(ALPHA);
export const SA = Math.sin(ALPHA);
export const K = 1 / CA;
export const BETA0 = Math.PI / 2 - ALPHA; // the play camera's elevation above the horizon

/** A lane point (x, y on the footprint, z lift) in the metric world. */
export function laneWorld(x, y, z, out = [0, 0, 0]) {
  out[0] = x;
  out[1] = y * K;
  out[2] = z * K;
  return out;
}

// ---------------------------------------------------------------------------- the machine's measures

export const MAT = { LANE: 0, BOARD: 1, RAIL: 2, WALL: 3, HOOD: 4, PIT: 5, RAILIN: 6, GLASS: 7 };
/** Where each material falls back to a colour (linear-ish sRGB 0..1) and whether the picture is projected on it. */
export const MAT_INFO = [
  { fb: [0.5, 0.15, 0.1], proj: 1 }, // LANE
  { fb: [0.62, 0.68, 0.58], proj: 1 }, // BOARD
  { fb: [0.78, 0.58, 0.1], proj: 1 }, // RAIL
  { fb: [0.72, 0.66, 0.5], proj: 1 }, // WALL (ring walls)
  { fb: [0.36, 0.42, 0.37], proj: 1 }, // HOOD (the back panel)
  { fb: [0.03, 0.045, 0.04], proj: 1 }, // PIT
  { fb: [0.5, 0.38, 0.07], proj: 0 }, // RAILIN: the rails' inner faces, painted
  { fb: [0.06, 0.05, 0.05], proj: 1 }, // GLASS: the score glass
];

/** The machine's sizes that do not come from the lane: all follow the machine's width. */
export function machineDims(g) {
  const W = g.W;
  const hc = 1.5 * W; // cabinet height: floor to the lane (was 1.2; taller so the paper has room to hang, CONTRACT.md section 40; = FACE.hc in frontart.js)
  const hr = 0.055 * W; // side rails above the lane (world units)
  const lipD = 0.03 * W; // the lip's depth in front of the near end
  return { W, L: g.L, hc, hr, lipD, hrL: hr * CA, yFront: g.L * K + lipD };
}

const RISE = 0.205; // the board's rise per lane unit up it (a 24 degree board): its run follows from TILT
const RUN = TILT - LEAN * RISE;

/** The board's footprint y and lift at distance u up from the trough. */
export function boardAt(g, u, out = { y: 0, z: 0 }) {
  out.y = g.troughY - RUN * u;
  out.z = RISE * u;
  return out;
}

// ---------------------------------------------------------------------------- a tiny mesh builder

function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function norm(a) {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

export function mesher() {
  const P = [];
  const N = [];
  const U = [];
  const E = [];
  const I = [];
  const api = {
    get vertexCount() {
      return P.length / 3;
    },
    /** One triangle, wound to face `n` (the intended outward normal). */
    tri(a, b, c, n, mat = 0, uv = null) {
      const g = cross(sub(b, a), sub(c, a));
      const flip = g[0] * n[0] + g[1] * n[1] + g[2] * n[2] < 0;
      const base = P.length / 3;
      const vs = flip ? [a, c, b] : [a, b, c];
      const us = uv ? (flip ? [uv[0], uv[2], uv[1]] : uv) : [[0, 0], [0, 0], [0, 0]];
      for (let i = 0; i < 3; i++) {
        P.push(vs[i][0], vs[i][1], vs[i][2]);
        N.push(n[0], n[1], n[2]);
        U.push(us[i][0], us[i][1]);
        E.push(mat);
      }
      I.push(base, base + 1, base + 2);
    },
    /** A quad a b c d (in order round it), facing `n` if given, else its own winding. */
    quad(a, b, c, d, n, mat = 0, uv = null) {
      const nn = n || norm(cross(sub(b, a), sub(c, b)));
      api.tri(a, b, c, nn, mat, uv && [uv[0], uv[1], uv[2]]);
      api.tri(a, c, d, nn, mat, uv && [uv[0], uv[2], uv[3]]);
    },
    build() {
      return { position: new Float32Array(P), normal: new Float32Array(N), uv: new Float32Array(U), extra: new Float32Array(E), extraSize: 1, index: new Uint32Array(I) };
    },
  };
  return api;
}

// ---------------------------------------------------------------------------- the relief

/** The ring wall paths on the board, in the board's own (x, u) plane: a list of { points: [[x, u]...], closed }. */
export function ringPaths(g) {
  const um = g.troughY - g.boardY0;
  const out = [];
  for (const ring of g.rings) {
    const uc = g.troughY - ring.cy;
    const pts = [];
    if (ring.shoe) {
      // the horseshoe: up one side of the board, round the near arc, up the other side
      const n = 40;
      pts.push([ring.cx - ring.R, um]);
      for (let i = 0; i <= n; i++) {
        const a = Math.PI + (Math.PI * i) / n; // from the left, through the near side, to the right
        pts.push([ring.cx + ring.R * Math.cos(a), uc + ring.R * Math.sin(a)]); // sin < 0: nearer the roller, a smaller u
      }
      pts.push([ring.cx + ring.R, um]);
      out.push({ id: ring.id, points: pts, closed: false, center: [ring.cx, uc] });
    } else {
      const n = Math.max(24, Math.min(56, Math.round(ring.R / 4)));
      for (let i = 0; i < n; i++) {
        const a = (Math.PI * 2 * i) / n;
        pts.push([ring.cx + ring.R * Math.cos(a), uc + ring.R * Math.sin(a)]);
      }
      out.push({ id: ring.id, points: pts, closed: true, center: [ring.cx, uc] });
    }
  }
  return out;
}

/**
 * The whole machine's relief as one geometry in the metric world, with the material in `extra`.
 * @param {object} g the lane's geometry (tuning.js alleyGeometry)
 */
export function buildRelief(g) {
  const m = mesher();
  const D = machineDims(g);
  const W = g.W;
  const L = g.L;
  const lw = (x, y, z) => laneWorld(x, y, z);
  const UP = [0, 0, 1];
  const TOWARD = [0, 1, 0]; // toward the roller
  const um = g.troughY - g.boardY0;
  const bf = boardAt(g, um);
  const nbB = 0.55 * g.r;
  const edgePic = g.troughY - TILT * um; // where the board's far edge is drawn
  const topPic = g.glassY - nbB; // the back panel's top edge in the picture
  const panelH = Math.max(0, (edgePic - topPic) / LEAN);
  const glassH = Math.max(0, topPic / LEAN);
  const hrL = D.hrL;

  // ---- the lane, the ramp, the pit, the trough, the board
  m.quad(lw(g.x0, L, 0), lw(g.x1, L, 0), lw(g.x1, g.rampBaseY, 0), lw(g.x0, g.rampBaseY, 0), UP, MAT.LANE);
  const rn = norm(cross(sub(lw(g.x1, g.rampBaseY, 0), lw(g.x0, g.rampBaseY, 0)), sub(lw(g.x0, g.lipY, g.rampH), lw(g.x0, g.rampBaseY, 0))));
  m.quad(lw(g.x0, g.rampBaseY, 0), lw(g.x1, g.rampBaseY, 0), lw(g.x1, g.lipY, g.rampH), lw(g.x0, g.lipY, g.rampH), rn[2] < 0 ? [-rn[0], -rn[1], -rn[2]] : rn, MAT.LANE);
  // the lip's drop, facing the board, and the pit floor under the flight
  m.quad(lw(g.x0, g.lipY, g.rampH), lw(g.x1, g.lipY, g.rampH), lw(g.x1, g.lipY, 0), lw(g.x0, g.lipY, 0), [0, -1, 0], MAT.PIT);
  m.quad(lw(g.x0, g.lipY, 0), lw(g.x1, g.lipY, 0), lw(g.x1, g.troughY, 0), lw(g.x0, g.troughY, 0), UP, MAT.PIT);
  // the board: foot at the trough, rising to its far edge
  const nSeg = 6;
  const prev = { y: 0, z: 0 };
  const cur = { y: 0, z: 0 };
  for (let i = 0; i < nSeg; i++) {
    boardAt(g, (um * i) / nSeg, prev);
    boardAt(g, (um * (i + 1)) / nSeg, cur);
    const a = lw(g.bx0, prev.y, prev.z);
    const b = lw(g.bx1, prev.y, prev.z);
    const c = lw(g.bx1, cur.y, cur.z);
    const d = lw(g.bx0, cur.y, cur.z);
    const n = norm(cross(sub(b, a), sub(d, a)));
    m.quad(a, b, c, d, n[2] < 0 ? [-n[0], -n[1], -n[2]] : n, MAT.BOARD);
  }

  // ---- the back panel and the score glass: a wall standing at the board's far edge, facing the roller
  const yb = bf.y;
  m.quad(lw(g.bx0, yb, bf.z), lw(g.bx1, yb, bf.z), lw(g.bx1, yb, bf.z + panelH), lw(g.bx0, yb, bf.z + panelH), TOWARD, MAT.HOOD);
  m.quad(lw(0, yb, bf.z + panelH), lw(W, yb, bf.z + panelH), lw(W, yb, bf.z + panelH + glassH), lw(0, yb, bf.z + panelH + glassH), TOWARD, MAT.GLASS);
  // beside the back panel the hood's frame goes straight up (the yellow of the sides, in the picture)
  m.quad(lw(0, yb, bf.z), lw(g.bx0, yb, bf.z), lw(g.bx0, yb, bf.z + panelH), lw(0, yb, bf.z + panelH), TOWARD, MAT.RAIL);
  m.quad(lw(g.bx1, yb, bf.z), lw(W, yb, bf.z), lw(W, yb, bf.z + panelH), lw(g.bx1, yb, bf.z + panelH), TOWARD, MAT.RAIL);
  // the hood's lid
  const hoodTop = bf.z + panelH + glassH;
  m.quad(lw(0, yb, hoodTop), lw(W, yb, hoodTop), lw(W, yb - 0.35 * W * CA, hoodTop), lw(0, yb - 0.35 * W * CA, hoodTop), UP, MAT.HOOD);

  // ---- the side rails: tops follow the lane, the ramp and the board; the faces toward the lane are painted
  const topAt = (zg) => zg + hrL;
  const samples = [
    { y: L, zg: 0, zt: hrL, xin: g.x0 },
    { y: g.rampBaseY, zg: 0, zt: hrL, xin: g.x0 },
    { y: g.lipY, zg: g.rampH, zt: topAt(g.rampH), xin: g.x0 },
    { y: g.lipY, zg: g.rampH, zt: topAt(g.rampH), xin: g.bx0 },
    { y: g.troughY, zg: 0, zt: topAt(g.rampH), xin: g.bx0 },
  ];
  for (let i = 1; i <= 6; i++) {
    const p = boardAt(g, (um * i) / 6);
    samples.push({ y: p.y, zg: p.z, zt: topAt(Math.max(g.rampH, p.z + g.lipH)), xin: g.bx0 });
  }
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    if (a.y === b.y) continue;
    for (const side of [0, 1]) {
      const fx = (x) => (side ? W - x : x);
      const outer = side ? W : 0;
      // top: from the outer edge to the inner one
      const ta = lw(outer, a.y, a.zt);
      const tb = lw(outer, b.y, b.zt);
      const ia = lw(fx(a.xin), a.y, a.zt);
      const ib = lw(fx(b.xin), b.y, b.zt);
      const up = norm(cross(sub(ia, ta), sub(tb, ta)));
      m.quad(ta, ia, ib, tb, up[2] < 0 ? [-up[0], -up[1], -up[2]] : up, MAT.RAIL);
      // the face toward the lane
      const ga = lw(fx(a.xin), a.y, a.zg);
      const gb = lw(fx(b.xin), b.y, b.zg);
      m.quad(ia, ib, gb, ga, [side ? -1 : 1, 0, 0], MAT.RAILIN);
    }
  }
  // a step in the rail's inner edge where the lane's rails give way to the board's (at the lip)
  for (const side of [0, 1]) {
    const fx = (x) => (side ? W - x : x);
    const zt = topAt(g.rampH);
    m.quad(lw(fx(g.x0), g.lipY, zt), lw(fx(g.bx0), g.lipY, zt), lw(fx(g.bx0), g.lipY, g.rampH), lw(fx(g.x0), g.lipY, g.rampH), [0, -1, 0], MAT.RAILIN);
  }

  // ---- the ring walls: thin, standing on the board
  const lipH = g.lipH;
  const lipT = g.lipT;
  const onBoard = (x, u, z, out) => {
    const p = boardAt(g, Math.max(0, u));
    return laneWorld(x, p.y, p.z + z, out);
  };
  for (const path of ringPaths(g)) {
    const pts = path.points;
    const n = pts.length;
    const segs = path.closed ? n : n - 1;
    const centre = path.center;
    for (let i = 0; i < segs; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      let dx = b[0] - a[0];
      let du = b[1] - a[1];
      const l = Math.hypot(dx, du) || 1;
      dx /= l;
      du /= l;
      let nx = du; // a normal in the board plane (x, u), turned to point away from the ring's centre
      let nu = -dx;
      if (((a[0] + b[0]) / 2 - centre[0]) * nx + ((a[1] + b[1]) / 2 - centre[1]) * nu < 0) {
        nx = -nx;
        nu = -nu;
      }
      const h = lipT / 2;
      const q = (p, s, z) => onBoard(p[0] + nx * h * s, p[1] + nu * h * s, z);
      const o0 = q(a, 1, 0), o1 = q(b, 1, 0), o2 = q(b, 1, lipH), o3 = q(a, 1, lipH);
      const i0 = q(a, -1, 0), i1 = q(b, -1, 0), i2 = q(b, -1, lipH), i3 = q(a, -1, lipH);
      // u runs up the board, toward the far end: the world's -y
      const outward = norm([nx, -nu, 0]);
      m.quad(o0, o1, o2, o3, outward, MAT.WALL);
      m.quad(i1, i0, i3, i2, [-outward[0], -outward[1], 0], MAT.WALL);
      m.quad(o3, o2, i2, i3, UP, MAT.WALL);
    }
  }
  return m.build();
}

// ---------------------------------------------------------------------------- the camera

export function ease(t) {
  const x = t <= 0 ? 0 : t >= 1 ? 1 : t;
  return x * x * (3 - 2 * x);
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** The basis of a camera looking toward -y, pitched down by `beta`: { r, u, f } (right, up, forward). */
export function basisOf(beta, out = {}) {
  const c = Math.cos(beta);
  const s = Math.sin(beta);
  out.r = [1, 0, 0];
  out.u = [0, -s, c];
  out.f = [0, -c, -s];
  return out;
}

/**
 * The state of the play camera for a screen: its map from the lane to the screen is
 * `screen = A (x, y) + o` with A = [[a, b], [c, d]] a turn and a uniform scale.
 * Returns { beta, roll, s, T, D, b } and the lane scale `k`.
 */
export function playState(map, vw, vh, D) {
  const k = Math.hypot(map.a, map.c) || 1;
  const roll = Math.atan2(map.c, map.a);
  // [T.right, T.down] = R(-roll) (centre - o) / k
  const cx = vw / 2 - map.ox;
  const cy = vh / 2 - map.oy;
  const cs = Math.cos(roll);
  const sn = Math.sin(roll);
  const tr = (cs * cx + sn * cy) / k;
  const td = (-sn * cx + cs * cy) / k;
  return { beta: BETA0, roll, s: k, T: [tr, td * K, 0], D, b: 0, k };
}

/**
 * The state at the front of the machine: the lip's middle at fraction `lipAt` of the height, the face `fill` of the
 * width (less if the floor would then fall off the screen). The pitch and the distance follow the screen's shape: a
 * taller screen looks down more and from further, so the lane still recedes above the lip.
 */
export function frontState(g, vw, vh, o = {}) {
  const dims = machineDims(g);
  const aspect = vh / vw;
  const pitchDeg = o.pitchDeg === undefined ? Math.max(20, Math.min(38, 28 + (aspect - 1.44) * 11)) : o.pitchDeg;
  const dist = o.dist === undefined ? Math.max(1.3, Math.min(1.9, 1.5 + (aspect - 1.44) * 0.4)) : o.dist;
  const fill = o.fill === undefined ? 0.9 : o.fill;
  const lipAt = o.lipAt === undefined ? 0.15 : o.lipAt; // was 0.2: the lip higher, so the dispenser is too (CONTRACT.md section 40)
  const floorAt = o.floorAt === undefined ? 0.84 : o.floorAt; // was 0.82: the foot of the face a little lower, so the paper's floor (0.12 of the width in front of it) lands near 0.87 (CONTRACT.md section 40)
  const st = { beta: (pitchDeg * Math.PI) / 180, roll: 0, s: (fill * vw) / dims.W, T: [dims.W / 2, g.L * K, -0.2 * dims.W], D: dist * dims.W, b: 1 };
  const P = [dims.W / 2, g.L * K, 0];
  const foot = [dims.W / 2, g.L * K + dims.lipD, -dims.hc];
  const out = [0, 0];
  const solve = () => {
    for (let i = 0; i < 12; i++) {
      const sp = project(st, vw, vh, P, out);
      const ex = vw / 2 - sp[0];
      const ey = lipAt * vh - sp[1];
      const B = basisOf(st.beta);
      const d = depthOf(st, P);
      const dr = (-ex * d) / (st.s * st.D);
      const du = (ey * d) / (st.s * st.D);
      st.T = [st.T[0] + B.r[0] * dr + B.u[0] * du, st.T[1] + B.r[1] * dr + B.u[1] * du, st.T[2] + B.r[2] * dr + B.u[2] * du];
      if (Math.abs(ex) + Math.abs(ey) < 0.01) break;
    }
  };
  solve();
  // a wide, short screen: shrink until the foot of the face is on it
  for (let i = 0; i < 6; i++) {
    const f = project(st, vw, vh, foot, out);
    if (f[1] <= floorAt * vh + 0.5) break;
    st.s *= (floorAt - lipAt) / ((f[1] / vh) - lipAt);
    solve();
  }
  return st;
}

function eyeOf(st) {
  const B = basisOf(st.beta);
  return [st.T[0] - B.f[0] * st.D, st.T[1] - B.f[1] * st.D, st.T[2] - B.f[2] * st.D];
}

function depthOf(st, p) {
  const B = basisOf(st.beta);
  const e = eyeOf(st);
  return dot3(B.f, [p[0] - e[0], p[1] - e[1], p[2] - e[2]]);
}

/** A world point to screen px (CSS px) through a camera state. */
export function project(st, vw, vh, p, out = [0, 0]) {
  const B = basisOf(st.beta);
  const e = eyeOf(st);
  const q = [p[0] - e[0], p[1] - e[1], p[2] - e[2]];
  const x = dot3(B.r, q);
  const y = dot3(B.u, q);
  const d = dot3(B.f, q);
  const ux = x;
  const uy = -y;
  const c = Math.cos(st.roll);
  const s = Math.sin(st.roll);
  const X = c * ux - s * uy;
  const Y = s * ux + c * uy;
  const w = 1 - st.b + (st.b * d) / st.D;
  out[0] = vw / 2 + (st.s * X) / w;
  out[1] = vh / 2 + (st.s * Y) / w;
  return out;
}

/** The camera between two states, `t` 0..1 eased (roll takes the short way round). */
export function between(a, b, t, out = {}) {
  const e = ease(t);
  let dr = b.roll - a.roll;
  while (dr > Math.PI) dr -= 2 * Math.PI;
  while (dr < -Math.PI) dr += 2 * Math.PI;
  out.beta = a.beta + (b.beta - a.beta) * e;
  out.roll = a.roll + dr * e;
  out.s = a.s + (b.s - a.s) * e;
  out.T = [a.T[0] + (b.T[0] - a.T[0]) * e, a.T[1] + (b.T[1] - a.T[1]) * e, a.T[2] + (b.T[2] - a.T[2]) * e];
  out.D = b.D;
  out.b = a.b + (b.b - a.b) * e;
  return out;
}

/**
 * The clip matrix (column-major, for `clip = M * (x, y, z, 1)`) of a camera state, with the lens blended between
 * an orthographic one (b = 0: w is 1) and a pinhole (b = 1). `near` and `far` bound the depth along the view.
 */
export function clipMatrix(st, vw, vh, near, far, out = new Float32Array(16)) {
  const B = basisOf(st.beta);
  const e = eyeOf(st);
  const c = Math.cos(st.roll);
  const sn = Math.sin(st.roll);
  const row = (v, add) => [v[0], v[1], v[2], add - dot3(v, e)];
  // X' = c (r.q) + sn (u.q);  Y' = sn (r.q) - c (u.q)
  const vx = [c * B.r[0] + sn * B.u[0], c * B.r[1] + sn * B.u[1], c * B.r[2] + sn * B.u[2]];
  const vy = [sn * B.r[0] - c * B.u[0], sn * B.r[1] - c * B.u[1], sn * B.r[2] - c * B.u[2]];
  const kx = (2 * st.s) / vw;
  const ky = (-2 * st.s) / vh;
  const rx = row(vx, 0).map((v) => v * kx);
  const ry = row(vy, 0).map((v) => v * ky);
  const b = st.b;
  const D = st.D;
  const rw = row(B.f.map((v) => (v * b) / D), 1 - b);
  const A = (1 - b) * (2 / (far - near)) + (b * (far + near)) / ((far - near) * D);
  const rz = row(B.f.map((v) => v * A), -(1 - b) * ((far + near) / (far - near)) - (b * 2 * far * near) / ((far - near) * D));
  const rows = [rx, ry, rz, rw];
  for (let col = 0; col < 4; col++) for (let r = 0; r < 4; r++) out[col * 4 + r] = rows[r][col];
  return out;
}

/** The depth range of the machine along a state's view direction: { near, far }, with room. */
export function depthRange(st, g, yBack = -0.8 * g.W) {
  const D = machineDims(g);
  const B = basisOf(st.beta);
  const e = eyeOf(st);
  let lo = Infinity;
  let hi = -Infinity;
  const xs = [-3 * D.W, 4 * D.W];
  const ys = [yBack, g.L * K + 3 * D.W];
  const zs = [-D.hc, (g.L * 0.5) * K];
  for (const x of xs) for (const y of ys) for (const z of zs) {
    const d = dot3(B.f, [x - e[0], y - e[1], z - e[2]]);
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  }
  return { lo, hi };
}
