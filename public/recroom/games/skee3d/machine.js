// Skee Ball in 3D: the machine's meshes and painted textures. Every size comes from `GEO`
// (tuning.js `geometry()`): the lane, the rails, the hop, the gutter, the tilted board with its seven
// rings (their walls, trims and holes with a dark throat), the net cage, the hood, the ball return,
// and then the cabinet, the front, the room round them. Nothing is hard-coded that GEO gives, so the
// ball the sim moves rolls on the lane drawn here and drops in the hole drawn here to the millimetre.
// Built once; the view draws the cabinet in one call.
// See docs/rec-room/CONTRACT-skee3d.md section 6.
//
// Every vertex of the solid meshes carries `extra` = [material, param]:
//   LANE    the runway and the hop (laneTex)        uv 0..1 across, 0..1 along (to the lip)
//   YELLOW  yellow enamel: rails, decks, hood frame  param 1 rivet row along y, 2 plain
//   RED     red enamel on the cabinet's sides
//   BOARD   the target board (boardTex), holes cut in its program
//   RING    cream ring walls, the numbers on them   param = ring index
//   TRIM    the lit cap on a ring wall              param = ring index
//   THROAT  a hole's dark throat                    param = ring index
//   STEEL   brushed steel: 0 bright, 1 dark, 2 black powder coat, 3 zinc screws
//   FRONT   the front's enamel (front.js wear masks)
//   WORN    scratched steel: param 1 the kick plate, 2 the coin door, 3 the leave/play blocks
//   HOOD    the sign and score glass on the hood's front (faceTex, glowTex, digits in the shader)
//   BULB    a marquee bulb                          param = its place round the chase, 0..1
//   DISPLAY the result window (a canvas the view paints)
//   BUTTON  a push button's cap: param 1 PLAY AGAIN (lit), 2 LEAVE, 3 the dispenser's printed face
//   CARPET  the arcade floor                        uv metres
//   WALL    the arcade's walls                      param 1 neon strip
//   DARK    black housings, the cabinet's insides
//   WOOD    the ball return's stained wood
//   LAMP    a fluorescent tube under the hood
//   NEON    a neighbouring cabinet's screen         param = its colour index
//   PLASTIC param 1 the red lever knob, 2 a cabinet's plastic trim
//   NET     the cage's netting (its own program, alpha-tested)
//   CLASSIC the two-iPad machine's lane, rail tops and chute: the classic machine's own painting
//           (duoart.js), looked up by the point's x and y

import { mat4, boxGeometry, cylinderGeometry, latheGeometry, planeGeometry, roundedBoxGeometry, transformGeometry, mergeGeometry, rng, canvas2d } from '../../gl/kit.js';
import { NAME } from '../alley/name.js';
import { FRONT, dispenserFace } from './front.js';
import { PAL, FONT, NEON, hex } from './theme.js';
import { classicPanel } from './duoart.js';

export const MAT = {
  LANE: 1, YELLOW: 2, RED: 3, BOARD: 4, RING: 5, TRIM: 6, THROAT: 7, STEEL: 8, FRONT: 9, WORN: 10, HOOD: 11, BULB: 12,
  DISPLAY: 13, BUTTON: 14, CARPET: 15, WALL: 16, DARK: 17, WOOD: 18, LAMP: 19, NEON: 20, PLASTIC: 21, NET: 22,
  CLASSIC: 23,
};

/** The cabinet's own sizes (the part GEO does not give). */
export const CAB = {
  wingX: 0.62, // the wide front's half width (the ball return on the right, the coin plate on the left)
  deckZ: 0.045, // the wings' top
  frontY: FRONT.y,
  cheekX: 0.45, // the board section's half width (the hood's)
  backY: 3.9,
  bulbR: 0.0085,
  frame: 0.034, // the hood's frame
  pitch: 1.92, // two machines side by side, centre to centre
};

// ---------------------------------------------------------------------------------------------
// Small builders (geometry in the machine's frame)

function setExtra(g, mat, param = 0) {
  const nv = g.position.length / 3;
  g.extra = new Float32Array(nv * 2);
  g.extraSize = 2;
  for (let v = 0; v < nv; v++) { g.extra[v * 2] = mat; g.extra[v * 2 + 1] = param; }
  return g;
}

/** A flat quad: corner p, edge vectors a and b. Normal a x b. uv (0..ua, 0..vb). */
function quad(p, a, b, ua = 1, vb = 1) {
  const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  const pos = new Float32Array(12), nrm = new Float32Array(12), uv = new Float32Array(8);
  [[0, 0], [1, 0], [0, 1], [1, 1]].forEach(([s, t], i) => {
    for (let k = 0; k < 3; k++) { pos[i * 3 + k] = p[k] + a[k] * s + b[k] * t; nrm[i * 3 + k] = n[k] / l; }
    uv[i * 2] = s * ua; uv[i * 2 + 1] = t * vb;
  });
  return { position: pos, normal: nrm, uv, index: new Uint32Array([0, 1, 2, 2, 1, 3]) };
}

/** A quad from four corners (p0 p1 along the bottom, p2 p3 along the top), facing `n` (unit). uv: u across, v along. */
function quad4(p0, p1, p2, p3, n, ua = 1, vb = 1) {
  const pos = new Float32Array(12), nrm = new Float32Array(12), uv = new Float32Array(8);
  [p0, p1, p2, p3].forEach((p, i) => {
    for (let k = 0; k < 3; k++) { pos[i * 3 + k] = p[k]; nrm[i * 3 + k] = n[k]; }
    uv[i * 2] = (i & 1) * ua; uv[i * 2 + 1] = (i >> 1) * vb;
  });
  return { position: pos, normal: nrm, uv, index: new Uint32Array([0, 1, 2, 2, 1, 3]) };
}

/**
 * A bar along y between x0 and x1 whose top follows the lane and the hop: z = up + hopZ(y).z, its foot
 * at zb. ys are the stations. Returns the top, the two flanks and the two ends (as an array of geometries).
 */
function hopBar(geo, x0, x1, ys, zb, up, ends = true) {
  const out = [];
  const zt = (y) => up + geo.hopZ(y).z;
  for (let i = 0; i < ys.length - 1; i++) {
    const ya = ys[i], yb = ys[i + 1];
    const za = zt(ya), zbb = zt(yb);
    const dz = zbb - za, dy = yb - ya;
    const l = Math.hypot(dy, dz) || 1;
    out.push(quad4([x0, ya, za], [x1, ya, za], [x0, yb, zbb], [x1, yb, zbb], [0, -dz / l, dy / l], x1 - x0, dy));
    out.push(quad4([x0, ya, zb], [x0, yb, zb], [x0, ya, za], [x0, yb, zbb], [-1, 0, 0], dy, 1));
    out.push(quad4([x1, ya, zb], [x1, yb, zb], [x1, ya, za], [x1, yb, zbb], [1, 0, 0], dy, 1));
  }
  if (ends) {
    const ya = ys[0], yb = ys[ys.length - 1];
    out.push(quad4([x0, ya, zb], [x1, ya, zb], [x0, ya, zt(ya)], [x1, ya, zt(ya)], [0, -1, 0]));
    out.push(quad4([x0, yb, zb], [x1, yb, zb], [x0, yb, zt(yb)], [x1, yb, zt(yb)], [0, 1, 0]));
  }
  return out;
}

function xbox(x0, x1, y0, y1, z0, z1) {
  return transformGeometry(boxGeometry(x1 - x0, y1 - y0, z1 - z0), mat4.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2));
}

/** A box's six faces as separate quads so each may have its own material: m = { px, nx, py, ny, pz, nz } (mat or [mat, param]). */
function faces(acc, x0, x1, y0, y1, z0, z1, m) {
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
  const f = (key, p, a, b, ua, vb) => {
    const v = m[key];
    if (v == null) return;
    const [mat, param] = Array.isArray(v) ? v : [v, 0];
    acc.add(quad(p, a, b, ua, vb), mat, param);
  };
  f('px', [x1, y0, z0], [0, dy, 0], [0, 0, dz], dy, dz);
  f('nx', [x0, y1, z0], [0, -dy, 0], [0, 0, dz], dy, dz);
  f('py', [x1, y1, z0], [-dx, 0, 0], [0, 0, dz], dx, dz);
  f('ny', [x0, y0, z0], [dx, 0, 0], [0, 0, dz], dx, dz);
  f('pz', [x0, y0, z1], [dx, 0, 0], [0, dy, 0], dx, dy);
  f('nz', [x0, y1, z0], [dx, 0, 0], [0, -dy, 0], dx, dy);
}

/** A convex polygon in (y, z) extruded across x0..x1, flat shaded. */
function prismYZ(pts, x0, x1) {
  const n = pts.length;
  const cy = pts.reduce((s, p) => s + p[0], 0) / n;
  const cz = pts.reduce((s, p) => s + p[1], 0) / n;
  const pos = [], nrm = [], uv = [], idx = [];
  const tri = (a, b, c, nn) => {
    const base = pos.length / 3;
    for (const p of [a, b, c]) { pos.push(p[0], p[1], p[2]); nrm.push(nn[0], nn[1], nn[2]); uv.push(p[1], p[2]); }
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const cx = uy * vz - uz * vy, cyy = uz * vx - ux * vz, cz2 = ux * vy - uy * vx;
    if (cx * nn[0] + cyy * nn[1] + cz2 * nn[2] >= 0) idx.push(base, base + 1, base + 2);
    else idx.push(base, base + 2, base + 1);
  };
  for (let i = 1; i < n - 1; i++) {
    tri([x0, pts[0][0], pts[0][1]], [x0, pts[i][0], pts[i][1]], [x0, pts[i + 1][0], pts[i + 1][1]], [-1, 0, 0]);
    tri([x1, pts[0][0], pts[0][1]], [x1, pts[i][0], pts[i][1]], [x1, pts[i + 1][0], pts[i + 1][1]], [1, 0, 0]);
  }
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    let ny = b[1] - a[1], nz = -(b[0] - a[0]);
    const l = Math.hypot(ny, nz) || 1;
    ny /= l; nz /= l;
    if (ny * ((a[0] + b[0]) / 2 - cy) + nz * ((a[1] + b[1]) / 2 - cz) < 0) { ny = -ny; nz = -nz; }
    tri([x0, a[0], a[1]], [x1, a[0], a[1]], [x1, b[0], b[1]], [0, ny, nz]);
    tri([x0, a[0], a[1]], [x1, b[0], b[1]], [x0, b[0], b[1]], [0, ny, nz]);
  }
  return { position: new Float32Array(pos), normal: new Float32Array(nrm), uv: new Float32Array(uv), index: new Uint32Array(idx) };
}

/** A capped cylinder between points a and b. */
function rod(a, b, r, seg = 10) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len = Math.hypot(d[0], d[1], d[2]) || 1e-6;
  const az = [d[0] / len, d[1] / len, d[2] / len];
  const t = Math.abs(az[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  let ax = [az[1] * t[2] - az[2] * t[1], az[2] * t[0] - az[0] * t[2], az[0] * t[1] - az[1] * t[0]];
  const al = Math.hypot(ax[0], ax[1], ax[2]);
  ax = [ax[0] / al, ax[1] / al, ax[2] / al];
  const ay = [az[1] * ax[2] - az[2] * ax[1], az[2] * ax[0] - az[0] * ax[2], az[0] * ax[1] - az[1] * ax[0]];
  return transformGeometry(cylinderGeometry(r, len, seg), mat4.fromBasis(a[0], a[1], a[2], ax, ay, az));
}

function sphere(r, seg = 8, rings = 5) {
  const prof = [];
  for (let i = 0; i <= rings; i++) {
    const t = -Math.PI / 2 + (i / rings) * Math.PI;
    prof.push([Math.max(1e-5, r * Math.cos(t)), r * Math.sin(t)]);
  }
  return latheGeometry(prof, seg);
}

function placed(g, x, y, z, rotX = 0) {
  const m = mat4.translate(x, y, z);
  if (rotX) mat4.mul(m, mat4.rotateX(rotX), m);
  return transformGeometry(g, m);
}

class Acc {
  constructor() { this.parts = []; this.extras = []; }
  add(g, mat, param = 0) { this.parts.push(g); this.extras.push([mat, param]); }
  merge() { return mergeGeometry(this.parts, this.extras); }
}

// ---------------------------------------------------------------------------------------------
// The sizes the shader and the painters share

/** Where things are on the hood's front (uv of the face texture: u right, v down), and in metres. */
export function hoodLayout(geo, opts = {}) {
  const h = geo.hood;
  const fr = opts.duo ? 0 : CAB.frame;
  const x0 = h.min[0] + fr, x1 = h.max[0] - fr;
  // the two-iPad machine's face runs down to the board's far edge: the classic's glass, and its back panel under it
  const z0 = opts.duo ? geo.fromBoard(0, geo.board.length, 0)[2] : h.min[2] + fr * 0.9;
  const z1 = h.max[2] - fr;
  const W = x1 - x0, H = z1 - z0;
  return {
    y: h.min[1],
    x0, x1, z0, z1, W, H,
    // the windows (uv): the ball count, the score, the plaque
    balls: { u0: 0.08, u1: 0.24, v0: 0.61, v1: 0.9, n: 1 },
    score: { u0: 0.33, u1: 0.67, v0: 0.61, v1: 0.9, n: 3 },
    plaque: { u0: 0.76, u1: 0.92, v0: 0.61, v1: 0.9 },
  };
}

// ---------------------------------------------------------------------------------------------
// The machine

/**
 * @param {object} geo GEO from tuning.js geometry()
 * @param {{ duo?: boolean, rack?: object }} [opts] duo: the two-iPad machine (CONTRACT-skee3d.md section 11): the
 *   classic's wide rails carry the coin, the lever and the chute (`rack`: duoart.js duoRack), the lane and the rail
 *   tops wear the classic's painting, the glass spans the machine, no wings, no ceiling net, no bulbs
 * @returns {{ solid, board, net, halo, room, nBulbs, hood, rings: object[], lamp: number[], bounds }}
 */
export function buildMachine(geo, opts = {}) {
  const duo = !!opts.duo;
  const A = new Acc();
  const N = new Acc(); // the netting
  const R = new Acc(); // the room
  const r = geo.ballR;
  const L = geo.lane;
  const rl = geo.rails;
  const hop = geo.hop;
  const B = geo.board;
  const floor = geo.floorZ;
  const y1 = hop.y1;
  const deckZ = duo ? geo.rails.top : CAB.deckZ;
  const wx = duo ? geo.rails.outerX : CAB.wingX;
  const cheekX = duo ? geo.rails.outerX : CAB.cheekX;
  const fy = CAB.frontY;
  const bOrg = B.origin;
  const toWorld = mat4.fromBasis(bOrg[0], bOrg[1], bOrg[2], B.u, B.v, B.n);
  const inBoard = (g) => transformGeometry(g, toWorld);
  const bbox = (u0, u1, v0, v1, h0, h1) => inBoard(xbox(u0, u1, v0, v1, h0, h1));

  // ---- the lane and the hop: one strip -----------------------------------------------------------
  {
    const ys = [0, 0.25, geo.foulY - 0.01, geo.foulY + 0.01, 1.2, 2.0].filter((y) => y < hop.y0 - 1e-6);
    ys.push(hop.y0);
    const nh = 18;
    for (let i = 1; i <= nh; i++) ys.push(hop.y0 + ((hop.y1 - hop.y0) * i) / nh);
    const nv = ys.length * 2;
    const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
    const idx = [];
    ys.forEach((y, i) => {
      const h = geo.hopZ(y);
      const l = Math.hypot(h.slope, 1);
      for (let k = 0; k < 2; k++) {
        const v = i * 2 + k;
        pos[v * 3] = k ? L.x1 : L.x0;
        pos[v * 3 + 1] = y;
        pos[v * 3 + 2] = h.z;
        nrm[v * 3 + 1] = -h.slope / l;
        nrm[v * 3 + 2] = 1 / l;
        uv[v * 2] = k;
        uv[v * 2 + 1] = y / y1;
      }
      if (i) idx.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1);
    });
    A.add({ position: pos, normal: nrm, uv, index: new Uint32Array(idx) }, duo ? MAT.CLASSIC : MAT.LANE, 0);
  }
  // under the lane's near end: the yellow lip across the front, a bullnose a little proud of the lane
  A.add(placed(roundBox(duo ? 2 * wx + 0.01 : 1.28, 0.082, 0.066, 0.015), 0, fy + 0.012 - 0.0, duo ? geo.rails.top - 0.033 : -0.027), MAT.YELLOW, 2);
  // the rails: yellow bars along the lane and up the hop, their tops at 0.11 + the lane's height
  {
    const rys = [0, 0.6, 1.2, 1.8].filter((y) => y < hop.y0 - 1e-6);
    rys.push(hop.y0);
    for (let i = 1; i <= 12; i++) rys.push(hop.y0 + ((hop.y1 - hop.y0) * i) / 12);
    if (!duo) {
      for (const sx of [-1, 1]) {
        const xa = sx > 0 ? rl.innerX : -rl.outerX, xb = sx > 0 ? rl.outerX : -rl.innerX;
        for (const g of hopBar(geo, xa, xb, rys, -0.07, rl.top)) A.add(g, MAT.YELLOW, 1);
      }
    } else {
      // the classic's wide rails: their tops wear the classic's painting (the coin and lever plates, the
      // NINE BALLS plate, the chips and rivets), the right one with the chute let into it
      const railBar = (xa, xb, ys) => {
        hopBar(geo, xa, xb, ys, -0.07, rl.top).forEach((g, i, all) => {
          const top = i < all.length - 2 ? i % 3 === 0 : false;
          A.add(g, top ? MAT.CLASSIC : MAT.YELLOW, top ? 0 : 2);
        });
      };
      railBar(-rl.outerX, -rl.innerX, rys);
      const rk = opts.rack;
      if (rk) {
        const t0 = rk.x - rk.halfW, t1 = rk.x + rk.halfW;
        railBar(rl.innerX, t0, rys);
        railBar(t1, rl.outerX, rys);
        const ys0 = [0, Math.max(0.001, rk.y0)];
        const ys1 = [rk.y1];
        for (const y of rys) if (y > rk.y1 + 1e-6) ys1.push(y);
        if (rk.y0 > 0.002) railBar(t0, t1, ys0);
        railBar(t0, t1, ys1);
        // the chute's floor and walls, sunk into the rail: the classic's chute painting on its floor
        const zf = rk.slots[0][2] - r - 0.002;
        A.add(quad([t0, rk.y0, zf], [t1 - t0, 0, 0], [0, rk.y1 - rk.y0, 0], 1, 1), MAT.CLASSIC, 0);
        for (const x of [t0, t1]) A.add(quad4([x, rk.y0, zf], [x, rk.y1, zf], [x, rk.y0, rl.top], [x, rk.y1, rl.top], [x === t0 ? 1 : -1, 0, 0]), MAT.DARK, 0);
        A.add(quad4([t0, rk.y0, zf], [t1, rk.y0, zf], [t0, rk.y0, rl.top], [t1, rk.y0, rl.top], [0, 1, 0]), MAT.STEEL, 1);
        A.add(quad4([t0, rk.y1, zf], [t1, rk.y1, zf], [t0, rk.y1, rl.top], [t1, rk.y1, rl.top], [0, -1, 0]), MAT.DARK, 1);
      } else railBar(rl.innerX, rl.outerX, rys);
    }
  }
  // the hop's lip: a steel plate across, and the dark face under it down to the gutter
  {
    const lipZ = hop.lip[1];
    A.add(placed(roundBox(2 * L.halfW, 0.022, 0.011, 0.004), 0, y1 - 0.007, lipZ - 0.004, hop.exit), MAT.STEEL, 0);
    A.add(quad([-L.halfW, y1, geo.gutter.zFloor], [2 * L.halfW, 0, 0], [0, 0, lipZ - 0.008 - geo.gutter.zFloor], 1, 1), MAT.STEEL, 1);
    // under the arc: a dark box so no gap shows from the side
    A.add(xbox(-L.halfW, L.halfW, hop.y0, y1 - 0.002, geo.gutter.zFloor, -0.004), MAT.DARK, 0);
  }
  // the gutter: a dark steel pan between the lip and the board
  A.add(quad([-geo.gutter.halfW, geo.gutter.y0, geo.gutter.zFloor], [2 * geo.gutter.halfW, 0, 0], [0, geo.gutter.y1 - geo.gutter.y0, 0]), MAT.STEEL, 1);
  // the gutter's side walls: the board's own side walls carried down into the pit, cream like them, and the pit's end walls
  {
    const gg = geo.gutter;
    const zTop = geo.fromBoard(0, 0, geo.walls.h)[2];
    for (const sx of [-1, 1]) {
      const xa = sx > 0 ? gg.halfW : gg.halfW + 0.012, xb = sx > 0 ? gg.halfW + 0.012 : gg.halfW;
      void xa; void xb;
      faces(A, sx > 0 ? gg.halfW : -gg.halfW - geo.walls.t, sx > 0 ? gg.halfW + geo.walls.t : -gg.halfW, gg.y0, gg.y1, gg.zFloor, zTop, { nx: sx > 0 ? [MAT.RING, 7] : null, px: sx < 0 ? [MAT.RING, 7] : null, py: [MAT.RING, 7], ny: [MAT.RING, 7] });
    }
    // the pit's floor is dark enamel, grimy; its far wall is the board's steel nosing, dark below
    A.add(quad([-gg.halfW, gg.y1, gg.zFloor], [2 * gg.halfW, 0, 0], [0, 0, 0.09], 1, 1), MAT.STEEL, 1);
  }
  // ---- the cabinet's body and wings --------------------------------------------------------------
  // the wide front: red enamel to the floor, a plain wall at the near face (the FRONT mat overlays it)
  const bx = duo ? CAB.wingX : wx; // the two-iPad machine's body below keeps the one-iPad front's width
  faces(A, -bx, bx, fy, B.origin[1], floor, -0.003, { px: MAT.RED, nx: MAT.RED, py: MAT.RED, nz: MAT.DARK });
  A.add(quad([-bx, fy - 0.0008, floor], [2 * bx, 0, 0], [0, 0, 0 - 0.055 - floor], 1, 1), MAT.FRONT, 0);
  if (duo) for (const sx of [-1, 1]) faces(A, sx > 0 ? wx : -bx, sx > 0 ? bx : -wx, fy, B.origin[1], -0.04, -0.003, { pz: [MAT.YELLOW, 2] });
  // yellow deck tops on the wings
  const gx = geo.gutter.halfW;
  const sides = [-1, 1];
  const deck = (x0, x1, ya, yb, zt, param = 2) => {
    faces(A, x0, x1, ya, yb, 0, zt, { pz: [MAT.YELLOW, param], nx: [MAT.YELLOW, 2], px: [MAT.YELLOW, 2], ny: [MAT.YELLOW, 2], py: [MAT.YELLOW, 2] });
  };
  for (const sx of sides) {
    const x0 = Math.min(sx * rl.outerX, sx * wx), x1 = Math.max(sx * rl.outerX, sx * wx);
    if (duo) {
      // no wings: the rails are the machine's edges; only the steps either side of the gutter
      deck(Math.min(sx * gx, sx * wx), Math.max(sx * gx, sx * wx), y1, B.origin[1], deckZ);
      continue;
    }
    if (sx < 0) {
      deck(x0, x1, fy + 0.0, y1, deckZ);
    } else {
      // the right wing: the ball return's trough between two cheeks
      const t0 = geo.rack[0][0] - r - 0.008, t1 = geo.rack[0][0] + r + 0.008;
      const ya = geo.rack[0][1] - r - 0.008;
      const yb = geo.rack[geo.rack.length - 1][1] + r + 0.01;
      deck(x0, t0, fy, y1, deckZ);
      deck(t1, x1, fy, y1, deckZ);
      deck(t0, t1, fy, ya, deckZ);
      deck(t0, t1, yb, y1, deckZ);
      // the trough's floor: stained wood, a steel stop at its near end
      A.add(quad([t0, ya, -0.03], [t1 - t0, 0, 0], [0, yb - ya, 0], t1 - t0, yb - ya), MAT.WOOD, 0);
      A.add(xbox(t0, t1, ya - 0.002, ya + 0.0, -0.03, 0.018), MAT.STEEL, 1);
      A.add(xbox(t0 + 0.004, t1 - 0.004, yb - 0.004, yb, -0.03, 0.05), MAT.DARK, 0); // the chute's dark mouth
      // steel rails along the trough's lips
      for (const x of [t0, t1]) A.add(xbox(x - 0.002 + (x === t0 ? 0.0 : 0.002), x + 0.002 + (x === t0 ? 0.0 : 0.002), ya, yb, deckZ - 0.002, deckZ + 0.004), MAT.STEEL, 0);
    }
    // the steps either side of the gutter, past the rails
    const gx0 = sx * gx;
    const x2 = sx * rl.outerX;
    deck(Math.min(gx0, sx * wx), Math.max(gx0, sx * wx), y1, B.origin[1], deckZ);
    // the rails' outer foot: the near wing's slab under the rail
    faces(A, Math.min(sx * rl.innerX, x2), Math.max(sx * rl.innerX, x2), 0, y1, -0.06, 0.0, { nx: MAT.DARK, px: MAT.DARK });
  }
  // the left wing's furniture: a coin plate and a lever plate in brushed steel with a red knob
  if (!duo) {
    const px0 = -0.585, px1 = -0.355;
    A.add(xbox(px0, px1, 0.1, 0.4, deckZ, deckZ + 0.004), MAT.WORN, 3);
    A.add(xbox(-0.51, -0.43, 0.15, 0.2, deckZ + 0.004, deckZ + 0.0055), MAT.DARK, 0); // the coin slot
    A.add(xbox(px0, px1, 0.5, 0.86, deckZ, deckZ + 0.004), MAT.WORN, 3);
    A.add(xbox(-0.482, -0.458, 0.56, 0.8, deckZ + 0.004, deckZ + 0.0058), MAT.DARK, 0); // the lever's slot
    A.add(rod([-0.47, 0.62, deckZ + 0.004], [-0.47, 0.62, deckZ + 0.07], 0.0045, 8), MAT.STEEL, 0);
    A.add(placed(sphere(0.019, 14, 9), -0.47, 0.62, deckZ + 0.085), MAT.PLASTIC, 1);
    // a rivet row of aluminium along each wing's outer edge
    for (const sx of sides) {
      for (let y = 0.06; y < y1 - 0.04; y += 0.06) A.add(placed(sphere(0.0058, 8, 4), sx * 0.595, y, deckZ - 0.0005), MAT.STEEL, 3);
    }
    // the plates' screws
    for (const [pa, pb] of [[0.1, 0.4], [0.5, 0.86]]) {
      for (const x of [px0 + 0.014, px1 - 0.014]) for (const y of [pa + 0.014, pb - 0.014]) A.add(placed(sphere(0.0065, 8, 4), x, y, deckZ + 0.0045), MAT.STEEL, 3);
    }
  }
  // ---- the target board ---------------------------------------------------------------------------
  const boardG = setExtra(inBoard(planeGeometryRect(B.width, B.length)), MAT.BOARD, 0);
  // under the board: the body, and the cheeks either side
  {
    const zb = (y) => B.origin[2] + (y - B.origin[1]) * Math.tan(B.tilt);
    const yf = CAB.backY;
    const pts = [[B.origin[1], floor], [yf, floor], [yf, zb(yf) - 0.012], [B.origin[1], zb(B.origin[1]) - 0.012]];
    for (const sx of sides) {
      const xa = sx > 0 ? geo.walls.uMax + geo.walls.t : -cheekX;
      const xb = sx > 0 ? cheekX : -(geo.walls.uMax + geo.walls.t);
      A.add(prismYZ(pts, xa, xb), MAT.RED, 0);
      // the yellow cheek along the board's side, a slab in board coordinates
      const u0 = sx > 0 ? geo.walls.uMax + geo.walls.t : -cheekX;
      const u1 = sx > 0 ? cheekX : -(geo.walls.uMax + geo.walls.t);
      A.add(bbox(u0, u1, -0.0, (yf - B.origin[1]) / Math.cos(B.tilt), -0.012, geo.walls.h), MAT.YELLOW, 2);
    }
    // the dark body behind and under the board (hidden but closes the box from the sides)
    // (the two-iPad machine's cups are shallow and lit: the body's top is no higher than the cups' floors, so a floor shows)
    const bodyPts = duo ? pts.map((p, i) => (i >= 2 ? [p[0], p[1] - Math.max(0, (geo.holeDepth || 0.13) - 0.012) - 0.03] : p)) : pts;
    A.add(prismYZ(bodyPts, -geo.walls.uMax - geo.walls.t, geo.walls.uMax + geo.walls.t), MAT.DARK, 0);
    // the board's near edge: a steel nosing, and the dark face under it down to the gutter
    A.add(bbox(-B.width / 2, B.width / 2, -0.014, 0.0, -0.09, 0.007), MAT.STEEL, 0);
  }
  // the board's walls: cream-painted side and top walls
  const wallH = geo.walls.h, wallT = geo.walls.t;
  for (const sx of sides) {
    const u0 = sx > 0 ? geo.walls.uMax : -geo.walls.uMax - wallT;
    A.add(bbox(u0, u0 + wallT, 0, B.length + wallT, 0, wallH), MAT.RING, 7);
  }
  A.add(bbox(-B.width / 2 - wallT, B.width / 2 + wallT, B.length, B.length + wallT, 0, wallH), MAT.RING, 7);
  // the back wall: from the board's far edge up to the hood
  const hd = geo.hood;
  const farTop = geo.fromBoard(0, B.length + wallT, 0);
  const bh = cheekX;
  {
    const yb = farTop[1];
    faces(A, -bh, bh, yb, CAB.backY, farTop[2] - 0.1, hd.min[2] + 0.004, { ny: [MAT.RED, 0], px: MAT.RED, nx: MAT.RED, py: MAT.DARK });
  }
  // ---- the rings ---------------------------------------------------------------------------------
  const ringInfo = [];
  const H = new Acc(); // the soft halos that bloom over a lit ring
  geo.rings.forEach((q, i) => {
    const wallHq = q.wallH, wT = q.wallT;
    const a0 = q.arc ? q.arc.a0 : 0, a1 = q.arc ? q.arc.a1 : Math.PI * 2;
    const span = a1 - a0;
    const seg = Math.max(18, Math.ceil((q.R * span) / 0.008));
    const rr = Math.min(wT * 0.8, 0.0035);
    // the wall: outer face up, over a rounded cap, down the inner face
    const prof = [[q.R, 0], [q.R, wallHq - rr]];
    for (let k = 1; k <= 4; k++) {
      const t = (k / 4) * Math.PI;
      prof.push([q.R - wT / 2 + (wT / 2) * Math.cos(t), wallHq - rr + rr * Math.sin(t)]);
    }
    prof.push([q.R - wT, 0]);
    const wall = latheGeometry(prof, seg, a0, a1);
    A.add(inBoard(transformGeometry(wall, mat4.translate(q.c[0], q.c[1], 0))), MAT.RING, i);
    // the trim: a half-round cap that lights
    const tr = wT * 0.9;
    const tp = [];
    for (let k = 0; k <= 8; k++) {
      const t = (k / 8) * Math.PI;
      tp.push([q.R - wT / 2 + tr * Math.cos(t), wallHq - 0.0006 + tr * 0.85 * Math.sin(t)]);
    }
    const trim = latheGeometry(tp, seg, a0, a1);
    A.add(inBoard(transformGeometry(trim, mat4.translate(q.c[0], q.c[1], 0))), MAT.TRIM, i);
    // the hole: a bevelled aluminium lip at the board, a dark throat down
    const hR = q.hole.R;
    const depth = geo.holeDepth || 0.13;
    const throatProf = [[hR, 0.0004], [hR, -depth], [1e-4, -depth]];
    const throat = latheGeometry(throatProf, 28);
    A.add(inBoard(transformGeometry(throat, mat4.translate(q.hole.c[0], q.hole.c[1], 0))), MAT.THROAT, i);
    const bev = latheGeometry([[hR + 0.007, 0.0006], [hR + 0.0008, 0.0006], [hR, -0.004]], 28);
    A.add(inBoard(transformGeometry(bev, mat4.translate(q.hole.c[0], q.hole.c[1], 0))), MAT.STEEL, 0);
    // the halo: a sheet over the rim, uv in metres from the ring's centre (the view lights it additively)
    const S = q.R + 0.12;
    const hq = quad([q.c[0] - S, q.c[1] - S, wallHq + 0.012], [2 * S, 0, 0], [0, 2 * S, 0]);
    for (let v = 0; v < 4; v++) { hq.uv[v * 2] = (v & 1) ? S : -S; hq.uv[v * 2 + 1] = (v >> 1) ? S : -S; }
    H.add(inBoard(hq), i, S);
    const wp = geo.fromBoard(q.c[0], q.c[1], wallHq * 0.6);
    const hp = geo.fromBoard(q.hole.c[0], q.hole.c[1], 0.03);
    ringInfo.push({ id: q.id, value: q.value, world: wp, holeWorld: hp, c: q.c, R: q.R, hole: q.hole, shoe: !!q.shoe });
  });
  // ---- the net cage --------------------------------------------------------------------------------
  const cageH = geo.cage.h;
  const farV = (() => {
    // extend the ceiling to the hood's face
    const hy = hd.min[1];
    return (hy - bOrg[1] + cageH * Math.sin(B.tilt)) / Math.cos(B.tilt);
  })();
  const wallTopH = wallH + 0.003;
  {
    const uw = geo.walls.uMax + wallT * 0.5;
    const ceil = (u0, u1, v0, v1) => quadBoard(toWorld, [u0, v0, cageH], [u1 - u0, 0, 0], [0, v1 - v0, 0], (u1 - u0), (v1 - v0));
    if (!duo) N.add(ceil(-uw, uw, 0, farV), MAT.NET, 0);
    // (the two-iPad machine has no cage to see: from its look down the nets and their tubes would lie across the board)
    for (const sx of duo ? [] : sides) {
      N.add(netSide(toWorld, sx * uw, wallTopH, cageH, 0, farV), MAT.NET, 0);
    }
    // the frame: thin tubes along the cage's top edges and a post at each front corner; no bars across the board
    const tube = (a, b, rad = 0.0038) => A.add(rod(geo.fromBoard(...a), geo.fromBoard(...b), rad, 6), MAT.STEEL, 2);
    for (const sx of duo ? [] : sides) {
      tube([sx * uw, 0, cageH], [sx * uw, farV, cageH]);
      tube([sx * uw, 0, wallTopH], [sx * uw, 0, cageH], 0.0045);
    }
    // the ceiling's back edge at the hood
  }
  // ---- the hood ------------------------------------------------------------------------------------
  const HL = hoodLayout(geo, opts);
  const bulbs = buildHood(A, geo, HL, duo);
  // ---- the ball return's waiting balls' own cradle is the trough; the front below -------------------
  buildFront(A);
  // ---- the room --------------------------------------------------------------------------------------
  const room = buildRoom(R, geo);
  return {
    solid: A.merge(),
    board: boardG,
    net: N.merge(),
    halo: H.merge(),
    room: R.merge(),
    nBulbs: bulbs,
    hood: HL,
    rings: ringInfo,
    lamp: [0, hd.min[1] + 0.2, hd.min[2] - 0.02],
    neon: room.neon,
    bounds: { x0: -CAB.wingX, x1: CAB.wingX, y0: fy - 0.1, y1: CAB.backY, z0: floor, z1: hd.max[2] + 0.1 },
    farV,
  };
}

/**
 * The two-iPad machine's moving parts, each about its own origin: the lever's red knob on its short steel
 * stem (the origin is the stem's foot on the rail's top), and the dime (a milled silver disc lying flat,
 * the origin its centre). `ctl` is duoart.js duoControls (null: one iPad's sizes, never drawn).
 */
export function buildProps(geo, ctl) {
  const kr = ctl ? ctl.lever.r : 0.02;
  const cr = ctl ? ctl.coin.r : 0.012;
  const K = new Acc();
  K.add(rod([0, 0, -0.004], [0, 0, kr * 1.2], 0.0042, 8), MAT.STEEL, 0);
  K.add(placed(sphere(kr, 18, 12), 0, 0, kr * 1.55), MAT.PLASTIC, 1);
  const D = new Acc();
  // a worn silver coin: a dull face, a raised rim that catches the light, a milled edge
  D.add(transformGeometry(cylinderGeometry(cr, 0.0018, 28), mat4.translate(0, 0, -0.0011)), MAT.STEEL, 1);
  D.add(latheGeometry([[cr, 0.0007], [cr * 0.86, 0.0011], [cr * 0.8, 0.0007]], 28), MAT.STEEL, 0);
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    D.add(xbox(cr * Math.cos(a) - 0.0004, cr * Math.cos(a) + 0.0004, cr * Math.sin(a) - 0.0004, cr * Math.sin(a) + 0.0004, -0.0011, 0.0007), MAT.STEEL, 3);
  }
  return { knob: K.merge(), dime: D.merge() };
}

// a plane in board coordinates covering width x length from the near edge (u -w/2..w/2, v 0..len), facing +h
function planeGeometryRect(w, len) {
  const g = planeGeometry(w, len, 1, 1);
  for (let i = 0; i < g.position.length / 3; i++) { g.position[i * 3 + 1] += len / 2; }
  return g;
}

// a flat quad given in board coordinates (origin p in (u, v, h), edges a and b in the same), moved to the world
function quadBoard(toWorld, p, a, b, ua, vb) {
  const q = quad(p, a, b, ua, vb);
  return transformGeometry(q, toWorld);
}

// the cage's side netting: a quad in board coordinates standing at u, from h0 to h1 over v0..v1, normal along u
function netSide(toWorld, u, h0, h1, v0, v1) {
  const q = quad([u, v0, h0], [0, v1 - v0, 0], [0, 0, h1 - h0], v1 - v0, h1 - h0);
  return transformGeometry(q, toWorld);
}

function roundedBox(sx, sy, sz, r) {
  return roundedBoxGeometry(sx, sy, sz, r, 2);
}
const roundBox = roundedBox;

// ---------------------------------------------------------------------------------------------
// The hood

function buildHood(A, geo, HL, duo = false) {
  const hd = geo.hood;
  const fr = CAB.frame;
  const x0 = hd.min[0], x1 = hd.max[0], y0 = hd.min[1], y1 = hd.max[1], z0 = hd.min[2], z1 = hd.max[2];
  if (duo) {
    // the classic's score glass and the back panel under it: its own painting (duoart.js) on one face; the
    // glass part stands out as a box, the panel goes down behind the board's far wall
    A.add(quad([HL.x0, y0 - 0.0005, HL.z0], [HL.W, 0, 0], [0, 0, HL.H], 1, 1), MAT.HOOD, 0);
    const zb = z1 - (z1 - HL.z0) * classicPanel().glassFrac;
    faces(A, x0, x1, y0, y1, zb, z1, { pz: [MAT.YELLOW, 2], nx: [MAT.YELLOW, 2], px: [MAT.YELLOW, 2], py: [MAT.RED, 0] });
    faces(A, x0, x1, y0, y1, HL.z0 - 0.05, zb, { nx: [MAT.DARK, 0], px: [MAT.DARK, 0], py: [MAT.DARK, 0] });
    return 0;
  }
  // the sign: the face texture on a quad, inset in a frame of yellow bars
  A.add(quad([HL.x0, y0 + 0.004, HL.z0], [HL.W, 0, 0], [0, 0, HL.H], 1, 1), MAT.HOOD, 0);
  const bar = (xa, xb, za, zb) => A.add(placed(roundedBox(xb - xa, 0.05, zb - za, 0.01), (xa + xb) / 2, y0 + 0.021, (za + zb) / 2), MAT.YELLOW, 2);
  bar(x0, x1, z1 - fr, z1); // top
  bar(x0, x1, z0, z0 + fr * 0.9); // bottom
  bar(x0, x0 + fr, z0, z1);
  bar(x1 - fr, x1, z0, z1);
  // the box behind the face: top, sides, back, a dark underside
  faces(A, x0, x1, y0 + 0.04, y1, z0, z1, { pz: [MAT.YELLOW, 2], nx: [MAT.YELLOW, 2], px: [MAT.YELLOW, 2], py: [MAT.RED, 0], nz: MAT.DARK });
  // the bulbs round the frame
  const per = [];
  const inset = fr * 0.5;
  const bx0 = x0 + inset, bx1 = x1 - inset, bz0 = z0 + inset * 0.9, bz1 = z1 - inset;
  const pitch = 0.05;
  const nx = Math.max(2, Math.round((bx1 - bx0) / pitch));
  const nz = Math.max(2, Math.round((bz1 - bz0) / pitch));
  // walked once round: along the bottom to the right, up the right, along the top to the left, down the left
  for (let i = 0; i < nx; i++) per.push([bx0 + ((bx1 - bx0) * i) / nx, bz0]);
  for (let i = 0; i < nz; i++) per.push([bx1, bz0 + ((bz1 - bz0) * i) / nz]);
  for (let i = 0; i < nx; i++) per.push([bx1 - ((bx1 - bx0) * i) / nx, bz1]);
  for (let i = 0; i < nz; i++) per.push([bx0, bz1 - ((bz1 - bz0) * i) / nz]);
  const proto = sphere(CAB.bulbR, 10, 6);
  per.forEach((p, i) => {
    const g = transformGeometry(proto, mat4.translate(p[0], y0 - 0.002, p[1]));
    A.add(g, MAT.BULB, i / per.length);
  });
  // a socket under each bulb
  for (const p of per) A.add(placed(roundedBox(0.022, 0.014, 0.022, 0.004), p[0], y0 + 0.01, p[1]), MAT.STEEL, 1);
  // under the hood: the fluorescent tube that lights the board, in a steel tray
  A.add(xbox(x0 + 0.05, x1 - 0.05, y0 + 0.06, y0 + 0.14, z0 - 0.0, z0 + 0.004), MAT.STEEL, 1);
  A.add(placed(roundedBox(x1 - x0 - 0.16, 0.026, 0.02, 0.008), 0, y0 + 0.1, z0 - 0.012), MAT.LAMP, 0);
  return per.length;
}

// ---------------------------------------------------------------------------------------------
// The front: the lip's face, the window, the blocks and the buttons, the dispenser, the plates

function buildFront(A) {
  const F = FRONT;
  const y = F.y;
  const prud = (x0, x1, z0, z1, d, matTop, matFace, rad = 0.004) => {
    // a block proud of the face by d, rounded; one mesh with the given material
    const g = placed(roundedBox(x1 - x0, d * 2, z1 - z0, Math.min(rad, d * 0.9, (x1 - x0) / 3, (z1 - z0) / 3)), (x0 + x1) / 2, y, (z0 + z1) / 2);
    A.add(g, matTop, matFace);
  };
  // the result window: a black bezel with the smoked glass in it
  const w = F.window;
  prud(w.x0 - w.bezel, w.x1 + w.bezel, w.z0 - w.bezel, w.z1 + w.bezel, 0.01, MAT.STEEL, 2, 0.006);
  A.add(quad([w.x0, y - 0.0102 - 0.0004, w.z0], [w.x1 - w.x0, 0, 0], [0, 0, w.z1 - w.z0], 1, 1), MAT.DISPLAY, 0);
  // the yellow strip under the window
  A.add(xbox(F.x0 + 0.014, F.x1 - 0.014, y - 0.004, y + 0.0, F.bar.z0, F.bar.z1), MAT.YELLOW, 2);
  // LEAVE and PLAY AGAIN: steel blocks with the caps in them
  const block = (b) => prud(b.x0, b.x1, b.z0, b.z1, b.d, MAT.WORN, 3, 0.006);
  block(F.leave);
  block(F.play);
  const cap = (c, blk, which) => {
    const x0 = c.x0, x1 = c.x1, z0 = c.z0, z1 = c.z1;
    const g = placed(roundedBox(x1 - x0, c.d * 2, z1 - z0, 0.01), (x0 + x1) / 2, y - blk.d - c.d + 0.003, (z0 + z1) / 2);
    A.add(g, MAT.BUTTON, which);
  };
  cap(F.leaveCap, F.leave, 2);
  cap(F.playCap, F.play, 1);
  // the ticket dispenser: a black housing, its printed face, a slot at the foot
  const d = F.disp;
  prud(d.x0, d.x1, d.z0, d.z1, d.d, MAT.STEEL, 2, 0.005);
  const df = dispenserFace();
  A.add(quad([df.x0, y - d.d - 0.0006, df.z0], [df.x1 - df.x0, 0, 0], [0, 0, df.z1 - df.z0], 1, 1), MAT.BUTTON, 3);
  A.add(xbox(-d.slotW / 2, d.slotW / 2, y - d.d - 0.0008, y - d.d + 0.002, d.slotZ0, d.slotZ1), MAT.DARK, 1);
  // the vent grille on the dispenser's face is in the print; a screw in each corner of each block
  const screw = (x, z, dep) => A.add(placed(sphere(0.0055, 8, 4), x, y - dep, z), MAT.STEEL, 3);
  for (const b of [F.leave, F.play, F.disp]) {
    for (const sx of [b.x0 + 0.012, b.x1 - 0.012]) for (const sz of [b.z0 + 0.012, b.z1 - 0.012]) screw(sx, sz, b.d + 0.0005);
  }
  // the rivet row
  for (let x = F.x0 + 0.04; x < F.x1 - 0.03; x += 0.05) A.add(placed(sphere(0.0048, 8, 4), x, y - 0.0005, F.rivetZ), MAT.STEEL, 3);
  // the coin door and the service plate
  const dr = F.door;
  prud(dr.x0, dr.x1, dr.z0, dr.z1, dr.d, MAT.WORN, 2, 0.004);
  A.add(xbox(dr.x0 + 0.1, dr.x0 + 0.2, y - dr.d - 0.0015, y - dr.d + 0.002, dr.z0 + 0.05, dr.z0 + 0.056), MAT.DARK, 1); // a coin return flap
  A.add(placed(sphere(0.011, 10, 6), dr.x1 - 0.03, y - dr.d - 0.002, (dr.z0 + dr.z1) / 2), MAT.STEEL, 0); // the lock
  const pl = F.plate;
  prud(pl.x0, pl.x1, pl.z0, pl.z1, pl.d, MAT.WORN, 0, 0.002);
  for (const x of [pl.x0 + 0.01, pl.x1 - 0.01]) for (const z of [pl.z0 + 0.01, pl.z1 - 0.01]) screw(x, z, pl.d + 0.0004);
  // the kick plate along the floor
  const k = F.kick;
  prud(F.x0 + 0.01, F.x1 - 0.01, k.z0, k.z1, k.d, MAT.WORN, 1, 0.002);
  for (let x = F.x0 + 0.05; x < F.x1 - 0.04; x += 0.2) for (const z of [k.z0 + 0.025, k.z1 - 0.025]) screw(x, z, k.d + 0.0004);
}

// ---------------------------------------------------------------------------------------------
// The room: the carpet, the walls, some neon cabinets

function buildRoom(R, geo) {
  const floor = geo.floorZ;
  const X0 = -6.2, X1 = 6.2, Y0 = -5.6, Y1 = 7.4, ZH = floor + 3.1;
  // carpet
  R.add(quad([X0, Y0, floor - 0.0015], [X1 - X0, 0, 0], [0, Y1 - Y0, 0], X1 - X0, Y1 - Y0), MAT.CARPET, 0);
  // walls, inside faces (each given its inward normal; the shader also turns a normal that faces away from the eye), and a low ceiling
  const wq = (p0, p1, p2, p3, n, param = 0) => R.add(quad4(p0, p1, p2, p3, n), MAT.WALL, param);
  wq([X0, Y1, floor], [X1, Y1, floor], [X0, Y1, ZH], [X1, Y1, ZH], [0, -1, 0]); // back
  wq([X0, Y0, floor], [X0, Y1, floor], [X0, Y0, ZH], [X0, Y1, ZH], [1, 0, 0]); // left
  wq([X1, Y0, floor], [X1, Y1, floor], [X1, Y0, ZH], [X1, Y1, ZH], [-1, 0, 0]); // right
  wq([X0, Y0, floor], [X1, Y0, floor], [X0, Y0, ZH], [X1, Y0, ZH], [0, 1, 0]); // the wall behind the player
  wq([X0, Y0, ZH], [X1, Y0, ZH], [X0, Y1, ZH], [X1, Y1, ZH], [0, 0, -1], 8); // ceiling
  const neon = [];
  // neon strips round the walls
  const strip = (x0, x1, y0, y1, z0, z1, ci) => R.add(xbox(x0, x1, y0, y1, z0, z1), MAT.WALL, 1 + ci);
  strip(X0 + 0.02, X1 - 0.02, Y1 - 0.04, Y1 - 0.02, floor + 2.25, floor + 2.3, 0);
  strip(X0 + 0.02, X1 - 0.02, Y1 - 0.04, Y1 - 0.02, floor + 0.55, floor + 0.6, 1);
  strip(X0 + 0.02, X0 + 0.06, Y0, Y1, floor + 2.3, floor + 2.35, 2);
  strip(X1 - 0.06, X1 - 0.02, Y0, Y1, floor + 2.3, floor + 2.35, 3);
  strip(X0 + 0.02, X1 - 0.02, Y0 + 0.02, Y0 + 0.06, floor + 2.25, floor + 2.3, 1);
  // arcade cabinets: a body, a glowing screen, a lit marquee
  const cabs = [
    [-4.2, 6.4, 0, 0], [-1.2, 6.8, 0, 2], [2.4, 6.6, 0, 1], [5.0, 6.5, 0, 3],
    [-5.4, 4.2, 1, 4], [-5.4, 1.6, 1, 1], [-5.4, -1.6, 1, 0], [5.6, 4.6, -1, 2], [5.6, 1.0, -1, 3], [5.6, -2.8, -1, 0],
    [-3.5, -4.9, 2, 2], [3.2, -4.9, 2, 4],
  ];
  cabs.forEach(([x, y, face, ci]) => {
    // face: 0 looks -y, 1 looks +x, -1 looks -x, 2 looks +y
    const rot = face === 0 ? 0 : face === 1 ? Math.PI / 2 : face === -1 ? -Math.PI / 2 : Math.PI;
    const m = mat4.mul(mat4.translate(x, y, floor), mat4.rotateZ(rot));
    const parts = [];
    const add = (g, mat, p) => R.add(transformGeometry(g, m), mat, p);
    add(xbox(-0.42, 0.42, -0.4, 0.4, 0, 1.0), MAT.PLASTIC, 2); // body
    add(xbox(-0.4, 0.4, -0.8, 0.0, 0.0, 0.92), MAT.DARK, 0); // deck
    add(xbox(-0.4, 0.4, -0.4, 0.4, 1.0, 1.9), MAT.PLASTIC, 2); // upper
    add(quad([-0.34, -0.405, 1.02], [0.68, 0, 0], [0, 0, 0.62], 1, 1), MAT.NEON, ci); // screen
    add(quad([-0.36, -0.405, 1.7], [0.72, 0, 0], [0, 0, 0.16], 1, 1), MAT.NEON, (ci + 1) % NEON.length); // marquee
    // the world position of the screen's glow
    const c = [x + (face === 0 ? 0 : face === 1 ? -0.5 : face === -1 ? 0.5 : 0), y + (face === 0 ? -0.5 : face === 2 ? 0.5 : 0), floor + 1.3];
    neon.push({ p: c, ci });
    void parts;
  });
  // neon table positions for floor lights: choose the closest six to the machine
  return { neon };
}

// ---------------------------------------------------------------------------------------------
// Painters (2D canvases, seeded; the same every time)

/** The runway: deep red carpet with dark worn patches where the balls land and roll. sRGB colour, 512 x 2048 (v = y / the hop's far end). The chevrons and the foul line are drawn by the shader. */
export function paintLane(geo, seed = 31) {
  const w = 512, h = 2048;
  const R = rng(seed);
  const cv = canvas2d(w, h);
  const c = cv.getContext('2d');
  const hy = geo.hop.y1;
  const Y = (y) => (y / hy) * h;
  const X = (x) => ((x + geo.lane.halfW) / (2 * geo.lane.halfW)) * w;
  const mpx = w / (2 * geo.lane.halfW); // px per metre across
  const mpy = h / hy; // px per metre along
  const blob = (x, y, rx, ry, rgba, rot = 0) => {
    const m = Math.max(rx, ry);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, m);
    g.addColorStop(0, rgba);
    g.addColorStop(1, rgba.replace(/[\d.]+\)$/, '0)'));
    c.save();
    c.translate(x, y);
    c.rotate(rot);
    c.scale(rx / m, ry / m);
    c.fillStyle = g;
    c.beginPath();
    c.arc(0, 0, m, 0, Math.PI * 2);
    c.fill();
    c.restore();
  };
  // the base: dyed wool, a touch brighter in the middle, darker to the rails
  let g = c.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, '#3e0f0b');
  g.addColorStop(0.18, '#561510');
  g.addColorStop(0.5, '#611812');
  g.addColorStop(0.82, '#561510');
  g.addColorStop(1, '#3e0f0b');
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  // slow tonal drift: big soft patches lighter and darker
  for (let i = 0; i < 70; i++) {
    const x = R() * w, y = R() * h, r = 50 + R() * 170;
    blob(x, y, r * (0.4 + R() * 0.5), r, R() < 0.5 ? `rgba(40,6,5,${0.05 + R() * 0.12})` : `rgba(170,60,40,${0.03 + R() * 0.07})`, R() * 3);
  }
  // the pile's lie: long soft streaks along the lane (it was brushed), light and dark
  for (let i = 0; i < 160; i++) {
    const x = R() * w, y = R() * h;
    c.strokeStyle = R() < 0.5 ? `rgba(30,4,3,${0.04 + R() * 0.08})` : `rgba(190,80,55,${0.025 + R() * 0.045})`;
    c.lineWidth = 4 + R() * 22;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + (R() - 0.5) * 12, y + 40 + R() * 220);
    c.stroke();
  }
  // the track: a broad, dark, flattened band where the balls roll, wider where they land (just past the foul line)
  for (let i = 0; i < 90; i++) {
    const y = geo.foulY - 0.15 + Math.pow(R(), 0.8) * (geo.hop.y0 - geo.foulY + 0.2);
    const spread = 0.07 + 0.05 * (1 - y / hy);
    const x = (R() + R() + R() - 1.5) * 2 * spread;
    blob(X(x), Y(y), (14 + R() * 30), (40 + R() * 120), `rgba(26,5,4,${0.09 + R() * 0.14})`);
  }
  // where the ball first lands: a dark scuffed apron and black rubber
  blob(X(0), Y(geo.foulY + 0.28), 0.17 * mpx, 0.34 * mpy, 'rgba(22,4,3,0.42)');
  for (let i = 0; i < 46; i++) {
    const x = (R() - 0.5) * 0.3, y = geo.foulY + 0.03 + R() * 0.5;
    c.fillStyle = `rgba(8,2,2,${0.1 + R() * 0.3})`;
    c.beginPath();
    c.ellipse(X(x), Y(y), 2 + R() * 8, 2 + R() * 7, 0, 0, Math.PI * 2);
    c.fill();
  }
  // the hand: where the next ball waits, a pressed dark spot
  blob(X(0), Y(geo.handY || 0.16), 0.07 * mpx, 0.09 * mpy, 'rgba(18,3,3,0.5)');
  // the last stretch before the hop: swept to a dull pale where balls rub as they speed up
  const sw = c.createLinearGradient(0, Y(geo.hop.y0 - 0.6), 0, Y(hy));
  sw.addColorStop(0, 'rgba(200,90,60,0)');
  sw.addColorStop(1, 'rgba(200,90,60,0.16)');
  c.fillStyle = sw;
  c.fillRect(X(-0.12), Y(geo.hop.y0 - 0.6), X(0.12) - X(-0.12), Y(hy) - Y(geo.hop.y0 - 0.6));
  // the worn centre strip: longer dark smears
  for (let i = 0; i < 60; i++) {
    const x = (R() + R() - 1) * 0.1, y = R() * hy;
    c.strokeStyle = `rgba(14,3,2,${0.05 + R() * 0.12})`;
    c.lineWidth = 2 + R() * 10;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(X(x), Y(y));
    c.lineTo(X(x) + (R() - 0.5) * 10, Y(y) + 60 + R() * 260);
    c.stroke();
  }
  // grime along both rails
  for (const side of [0, 1]) {
    const gg = c.createLinearGradient(side ? w : 0, 0, side ? w - 70 : 70, 0);
    gg.addColorStop(0, 'rgba(14,3,2,0.7)');
    gg.addColorStop(0.35, 'rgba(14,3,2,0.25)');
    gg.addColorStop(1, 'rgba(14,3,2,0)');
    c.fillStyle = gg;
    c.fillRect(side ? w - 70 : 0, 0, 70, h);
  }
  // (the pale chevrons and the foul line are drawn crisp in the lane's shader, so they stay sharp up close; here only the dark pressed patch round the foul line)
  blob(X(0), Y(geo.foulY), 0.12 * mpx, 0.02 * mpy, 'rgba(26,5,4,0.3)');
  // cigarette burns, gum, a few pale nicks: the carpet's life
  for (let i = 0; i < 14; i++) {
    const x = X((R() - 0.5) * 0.46), y = R() * h;
    blob(x, y, 3 + R() * 5, 3 + R() * 4, 'rgba(10,2,2,0.7)');
  }
  for (let i = 0; i < 160; i++) {
    c.fillStyle = `rgba(190,100,80,${0.03 + R() * 0.07})`;
    c.fillRect(R() * w, R() * h, 1 + R() * 2.5, 1 + R() * 3);
  }
  return cv;
}

/** The board's paint: sage under old varnish, a rubbed middle, dust at the walls, rings of cream at each hole. u across, v up (v down in the canvas). 1024 x 1356. */
export function paintBoard(geo, seed = 17) {
  const B = geo.board;
  const W = 1024;
  const pxm = W / B.width;
  const H = Math.round(B.length * pxm);
  const R = rng(seed);
  const cv = canvas2d(W, H);
  const c = cv.getContext('2d');
  const X = (u) => (u + B.width / 2) * pxm;
  const Y = (v) => H - v * pxm;
  // the base: lighter at the top under the hood's lamp, darker at the bottom
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#a6b59e');
  g.addColorStop(0.45, '#9aa993');
  g.addColorStop(1, '#859782');
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
  // paper-grain mottle: soft blotches
  for (let i = 0; i < 520; i++) {
    const x = R() * W, y = R() * H, r = 10 + R() * 70;
    const rg = c.createRadialGradient(x, y, 0, x, y, r);
    const dark = R() < 0.55;
    rg.addColorStop(0, dark ? `rgba(60,76,60,${0.03 + R() * 0.07})` : `rgba(255,255,236,${0.03 + R() * 0.07})`);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = rg;
    c.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  // the old varnish crazing: hairlines
  for (let i = 0; i < 90; i++) {
    c.strokeStyle = `rgba(70,80,60,${0.04 + R() * 0.07})`;
    c.lineWidth = 0.8;
    c.beginPath();
    let x = R() * W, y = R() * H;
    c.moveTo(x, y);
    for (let k = 0; k < 5; k++) { x += (R() - 0.5) * 90; y += (R() - 0.5) * 90; c.lineTo(x, y); }
    c.stroke();
  }
  // wear: balls rolling up the board rub the bottom half pale and then dark with rubber
  for (let i = 0; i < 360; i++) {
    const v = Math.pow(R(), 1.7) * B.length * 0.7;
    const u = (R() + R() + R() - 1.5) * 0.5 * B.width * 0.9;
    const len = 30 + R() * 110;
    const a = 0.025 + R() * 0.08;
    c.strokeStyle = R() < 0.55 ? `rgba(240,240,220,${a})` : `rgba(50,50,40,${a * 0.9})`;
    c.lineWidth = 2 + R() * 14;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(X(u), Y(v));
    c.lineTo(X(u + (R() - 0.5) * 0.12), Y(v) - len);
    c.stroke();
  }
  // black rubber scuffs where balls land from the hop (a broad zone low on the board)
  for (let i = 0; i < 170; i++) {
    const v = 0.02 + Math.pow(R(), 1.5) * 0.4;
    const u = (R() - 0.5) * B.width * 0.8;
    c.fillStyle = `rgba(20,20,14,${0.05 + R() * 0.2})`;
    c.beginPath();
    c.ellipse(X(u), Y(v), 2 + R() * 9, 1 + R() * 6, R() * 3, 0, Math.PI * 2);
    c.fill();
  }
  // dents from the ball's drops: little pale and dark pairs
  for (let i = 0; i < 80; i++) {
    const v = 0.03 + R() * 0.5, u = (R() - 0.5) * B.width * 0.9;
    const x = X(u), y = Y(v), r = 2 + R() * 4;
    c.fillStyle = 'rgba(40,52,40,0.28)';
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
    c.fillStyle = 'rgba(255,255,240,0.22)';
    c.beginPath(); c.arc(x + 1.5, y + 1.5, r * 0.8, 0, Math.PI * 2); c.fill();
  }
  // rings: a painted band round each wall, a dark halo outside it, bright target lines round each hole
  for (const q of geo.rings) {
    const a0 = q.arc ? q.arc.a0 : 0, a1 = q.arc ? q.arc.a1 : Math.PI * 2;
    const arc = (r, a, col, lw) => {
      c.strokeStyle = col;
      c.lineWidth = lw * pxm;
      c.beginPath();
      // canvas y is flipped: angle a in board coords is -a here
      c.arc(X(q.c[0]), Y(q.c[1]), r * pxm, -a1, -a0);
      c.stroke();
    };
    arc(q.R + 0.012, 0, 'rgba(20,30,20,0.16)', 0.022);
    arc(q.R + 0.006, 0, 'rgba(239,230,207,0.6)', 0.006);
    arc(q.R + 0.016, 0, 'rgba(120,32,22,0.5)', 0.0035);
    // the hole's own halo
    const hx = X(q.hole.c[0]), hy = Y(q.hole.c[1]);
    const hg = c.createRadialGradient(hx, hy, q.hole.R * pxm, hx, hy, (q.hole.R + 0.03) * pxm);
    hg.addColorStop(0, 'rgba(10,16,10,0.55)');
    hg.addColorStop(1, 'rgba(10,16,10,0)');
    c.fillStyle = hg;
    c.beginPath();
    c.arc(hx, hy, (q.hole.R + 0.03) * pxm, 0, Math.PI * 2);
    c.fill();
  }
  // dust gathered at the walls and the near edge, and the shadow under the walls
  for (const [x0, x1, y0, y1, lg] of [[0, 46, 0, H, 'h'], [W - 46, W, 0, H, 'h'], [0, W, 0, 70, 'v'], [0, W, H - 70, H, 'v']]) {
    const gg = lg === 'h' ? c.createLinearGradient(x0 === 0 ? 0 : W, 0, x0 === 0 ? 46 : W - 46, 0) : c.createLinearGradient(0, y0 === 0 ? 0 : H, 0, y0 === 0 ? 70 : H - 70);
    gg.addColorStop(0, 'rgba(30,40,30,0.38)');
    gg.addColorStop(1, 'rgba(30,40,30,0)');
    c.fillStyle = gg;
    c.fillRect(x0, y0, x1 - x0, y1 - y0);
  }
  // the numerals' ghosts: the cups are numbered on their walls; here the old paint's faded rings and a sun-bleached lane in the middle
  {
    const gg = c.createRadialGradient(W / 2, Y(0.45), 20, W / 2, Y(0.45), 480);
    gg.addColorStop(0, 'rgba(255,255,230,0.10)');
    gg.addColorStop(1, 'rgba(255,255,230,0)');
    c.fillStyle = gg;
    c.fillRect(0, 0, W, H);
  }
  return cv;
}

/** The ring walls' numbers: six rows of 512 x 296, dark red ink as a white-on-black mask (R). Rows: 10 20 30 40 50 100. */
export const NUM_ROWS = [10, 20, 30, 40, 50, 100];
export function paintNumbers() {
  const w = 512, rh = 296;
  const cv = canvas2d(w, rh * NUM_ROWS.length);
  const c = cv.getContext('2d');
  c.fillStyle = '#000';
  c.fillRect(0, 0, cv.width, cv.height);
  c.fillStyle = '#fff';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  NUM_ROWS.forEach((n, i) => {
    const s = String(n);
    const size = s.length === 3 ? 270 : 300;
    c.font = `900 ${size}px 'Avenir Next Condensed', 'DIN Condensed', 'Futura', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif`;
    c.letterSpacing = '-4px';
    const m = c.measureText(s).width;
    if (m > w * 0.96) c.font = c.font.replace(/\d+px/, `${Math.floor((size * w * 0.96) / m)}px`);
    c.fillText(s, w / 2, i * rh + rh * 0.54);
  });
  c.letterSpacing = '0px';
  return cv;
}

/** The hood's front: [colour canvas, glow mask canvas]. 1280 x 640. The glow mask is what the bulbs behind it light. */
export function paintFace(geo, seed = 53) {
  const HL = hoodLayout(geo);
  const w = 1280, h = Math.round((1280 * HL.H) / HL.W);
  const R = rng(seed);
  const cv = canvas2d(w, h);
  const c = cv.getContext('2d');
  const gv = canvas2d(w, h);
  const gc = gv.getContext('2d');
  // the glass: black, a faint depth, a gold keyline
  c.fillStyle = '#060507';
  c.fillRect(0, 0, w, h);
  let g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#1a1112');
  g.addColorStop(0.55, '#0a0707');
  g.addColorStop(1, '#0d0809');
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  gc.fillStyle = '#000';
  gc.fillRect(0, 0, w, h);
  const gold = c.createLinearGradient(0, 0, w, 0);
  gold.addColorStop(0, '#9c700c');
  gold.addColorStop(0.5, '#e2b21f');
  gold.addColorStop(1, '#9c700c');
  c.strokeStyle = gold;
  c.lineWidth = 7;
  c.strokeRect(14, 14, w - 28, h - 28);
  gc.strokeStyle = 'rgba(255,255,255,0.35)';
  gc.lineWidth = 7;
  gc.strokeRect(14, 14, w - 28, h - 28);
  // the title: the room's own lettering, red with a cream rim, as the classic marquee
  const title = NAME.toUpperCase();
  const draw = (ctx, fill, stroke, glow) => {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `italic 900 ${Math.round(h * 0.36)}px ${FONT.marquee}`;
    ctx.letterSpacing = '3px';
    let size = h * 0.36;
    const mw = ctx.measureText(title).width;
    if (mw > w * 0.86) { size *= (w * 0.86) / mw; ctx.font = `italic 900 ${Math.round(size)}px ${FONT.marquee}`; }
    const cx = w / 2, cy = h * 0.3;
    ctx.transform(1, 0, -0.08, 1, 0.08 * cy, 0);
    if (glow) {
      ctx.shadowColor = 'rgba(255,120,60,0.8)';
      ctx.shadowBlur = glow;
    }
    if (stroke) {
      ctx.lineJoin = 'round';
      ctx.strokeStyle = stroke;
      ctx.lineWidth = size * 0.1;
      ctx.strokeText(title, cx, cy);
    }
    ctx.shadowBlur = 0;
    ctx.fillStyle = fill(cy, size);
    ctx.fillText(title, cx, cy);
    ctx.restore();
  };
  // a dark shadow, then a cream rim, then the red face with a lighter top
  c.save();
  c.translate(8, 10);
  draw(c, () => '#000', '#000', 0);
  c.restore();
  draw(c, (cy, size) => {
    const lg = c.createLinearGradient(0, cy - size * 0.5, 0, cy + size * 0.5);
    lg.addColorStop(0, '#ff4a2c');
    lg.addColorStop(0.5, '#d8261c');
    lg.addColorStop(1, '#8e1710');
    return lg;
  }, '#efe6cf', 18);
  draw(gc, () => '#ffffff', 'rgba(255,255,255,0.9)', 0);
  // the underline flourish and the tag line
  c.strokeStyle = '#efe6cf';
  c.lineWidth = 5;
  c.beginPath();
  c.moveTo(w * 0.12, h * 0.52);
  c.lineTo(w * 0.88, h * 0.52);
  c.stroke();
  gc.strokeStyle = 'rgba(255,255,255,0.7)';
  gc.lineWidth = 5;
  gc.beginPath();
  gc.moveTo(w * 0.12, h * 0.52);
  gc.lineTo(w * 0.88, h * 0.52);
  gc.stroke();
  // the windows
  const win = (rect, label, col) => {
    const x0 = rect.u0 * w, x1 = rect.u1 * w, y0 = rect.v0 * h, y1 = rect.v1 * h;
    const rr = 14;
    c.fillStyle = '#020102';
    c.beginPath(); c.roundRect(x0, y0, x1 - x0, y1 - y0, rr); c.fill();
    c.strokeStyle = gold; c.lineWidth = 5; c.beginPath(); c.roundRect(x0 - 5, y0 - 5, x1 - x0 + 10, y1 - y0 + 10, rr + 4); c.stroke();
    gc.strokeStyle = 'rgba(255,255,255,0.3)'; gc.lineWidth = 5; gc.beginPath(); gc.roundRect(x0 - 5, y0 - 5, x1 - x0 + 10, y1 - y0 + 10, rr + 4); gc.stroke();
    c.fillStyle = col;
    c.font = `800 ${Math.round(h * 0.052)}px ${FONT.plate}`;
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    c.letterSpacing = '5px';
    c.fillText(label, (x0 + x1) / 2, y0 - 16);
    gc.fillStyle = 'rgba(255,255,255,0.6)';
    gc.font = c.font;
    gc.textAlign = 'center';
    gc.letterSpacing = '5px';
    gc.fillText(label, (x0 + x1) / 2, y0 - 16);
    c.letterSpacing = '0px';
    gc.letterSpacing = '0px';
  };
  win(HL.balls, 'BALLS', '#efe6cf');
  win(HL.score, 'SCORE', '#efe6cf');
  win(HL.plaque, 'TICKETS', '#efe6cf');
  // the plaque: the rule of the house
  c.fillStyle = '#c9a24a';
  c.font = `800 ${Math.round(h * 0.055)}px ${FONT.plate}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const px = ((HL.plaque.u0 + HL.plaque.u1) / 2) * w;
  const py0 = HL.plaque.v0 * h;
  const ph = (HL.plaque.v1 - HL.plaque.v0) * h;
  c.fillText('1 PER', px, py0 + ph * 0.3);
  c.fillText('30 PTS', px, py0 + ph * 0.55);
  c.font = `800 ${Math.round(h * 0.035)}px ${FONT.plate}`;
  c.fillText('ROLL HIGH', px, py0 + ph * 0.82);
  gc.fillStyle = 'rgba(255,255,255,0.4)';
  gc.font = c.font;
  gc.textAlign = 'center';
  gc.fillText('ROLL HIGH', px, py0 + ph * 0.82);
  // weathering on the glass: scratches, dust, a flaking
  for (let i = 0; i < 220; i++) {
    const x = R() * w, y = R() * h, len = 6 + R() * R() * 140, a = R() * Math.PI;
    c.strokeStyle = `rgba(255,240,220,${0.03 + R() * 0.09})`;
    c.lineWidth = 0.5 + R() * 1.1;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len * 0.5);
    c.stroke();
  }
  for (let i = 0; i < 40; i++) {
    const x = R() * w, y = R() * h, r = 20 + R() * 90;
    const rg = c.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, 'rgba(80,60,50,0.08)');
    rg.addColorStop(1, 'rgba(80,60,50,0)');
    c.fillStyle = rg;
    c.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  // paint flakes off the lettering's edge
  for (let i = 0; i < 90; i++) {
    const x = w * (0.12 + R() * 0.76), y = h * (0.1 + R() * 0.38);
    c.fillStyle = `rgba(6,5,7,${0.4 + R() * 0.5})`;
    c.fillRect(x, y, 1 + R() * 5, 1 + R() * 3);
  }
  return [cv, gv];
}

/** The carpet: dark purple pile with neon confetti, tiling every 2 m. */
export function paintCarpet(seed = 7, size = 1024) {
  const R = rng(seed);
  const cv = canvas2d(size, size);
  const c = cv.getContext('2d');
  c.fillStyle = '#17112a';
  c.fillRect(0, 0, size, size);
  const draw = (fn) => {
    // draw wrapped so it tiles
    for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size]) { c.save(); c.translate(dx, dy); fn(); c.restore(); }
  };
  const cols = ['#e0188c', '#1ab4d6', '#f2cb26', '#7440e6', '#20d870'];
  for (let i = 0; i < 110; i++) {
    const x = R() * size, y = R() * size, ci = (R() * cols.length) | 0, kind = (R() * 4) | 0, s = 12 + R() * 26, rot = R() * 6.28;
    c.strokeStyle = cols[ci];
    c.fillStyle = cols[ci];
    c.lineWidth = 4 + R() * 3;
    c.lineCap = 'round';
    c.globalAlpha = 0.55 + R() * 0.3;
    draw(() => {
      c.save();
      c.translate(x, y);
      c.rotate(rot);
      c.beginPath();
      if (kind === 0) c.arc(0, 0, s, 0, Math.PI * 2);
      else if (kind === 1) { c.moveTo(-s, 0); c.bezierCurveTo(-s / 2, -s, s / 2, s, s, 0); }
      else if (kind === 2) { c.moveTo(0, -s); c.lineTo(s, s * 0.8); c.lineTo(-s, s * 0.8); c.closePath(); }
      else { c.moveTo(-s, -s * 0.3); c.lineTo(0, s * 0.4); c.lineTo(s, -s * 0.3); }
      c.stroke();
      c.restore();
    });
  }
  c.globalAlpha = 1;
  // the pile: speckle
  const id = c.getImageData(0, 0, size, size);
  const d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = 0.75 + R() * 0.5;
    d[i] *= n; d[i + 1] *= n; d[i + 2] *= n;
  }
  c.putImageData(id, 0, 0);
  return cv;
}

export { hex };
