// Cornhole: the yard's props. A string of warm bulbs slung low behind the board, a red cooler
// with a white lid and a can on it, a folding lawn chair (aluminium tube, striped webbing), and a
// small pennant on a stick that shows the breeze. All of it is real geometry, built once from the
// kit's builders and merged into one mesh; the textures (scuffs on the cooler, the chair's webbing)
// are painted once on a 2D canvas, the wood and the cloth in the fragment shader.
// See docs/rec-room/CONTRACT-cornhole.md section 9.2 and PRD-cornhole.md sections 5.4 and 6.
//
// The picture is a high camera looking down the yard, so what is "overhead" is cut off by the top
// of the frame: the string hangs low (0.4 m) behind the board, the cooler, the chair and the flag
// stand out at the edges, where a bag hardly ever goes: 0.25 m or more from the board's sides and
// back. They are partly cut by the frame, which is right. Props do not collide with bags.
//
// Interface (kept from the stub): createProps(kit, geo) -> { lights, update, draw, dispose }.
//   lights   8 bulbs, moved in place by the breeze
//   update   called once a frame; true while the breeze moves the flag or the string
//   draw     'shadow' (the flag, cooler, chair and posts into the key light's map) and 'colour'
//
// One mesh, one program (a material number rides in the vertex's `extra`):
//   extra = [material, mode, a, b]   mode 0 static, 1 the pennant (a, b = s, t on the cloth),
//                                    2 hung on the string (a = sway weight, b = x along it)
//   materials: 0 cooler body, 1 cooler lid, 2 dark plastic, 3 aluminium, 4 webbing, 5 wood,
//              6 pennant cloth, 7 cord, 8 bulb glass, 9 the can, 10 brass

import {
  mat4, roundedBoxGeometry, latheGeometry, cylinderGeometry, tubeGeometry, transformGeometry, mergeGeometry,
  rng, fbm2, canvas2d,
} from '../../gl/kit.js';
import { LIGHT } from './theme.js';
import { WIND_SPOT } from './placekit.js';

const WIND_MAX = 0.9; // tuning.windMax: the strongest breeze the sim makes, m/s^2

// ---- where things stand (metres: x right, y forward from the foul line, z up) ----------------
// Board: x -0.305..0.305, y 0.55..1.75. Everything below keeps 0.25 m or more off its sides and
// back, and none of it is in front of it.
const COOLER = { x: -0.78, y: 2.3, yaw: 0.2 }; // its nearest corner is 0.42 m from the board's back left
const CHAIR = { x: 0.93, y: 2.4, yaw: -0.75 };
const FLAG = { x: WIND_SPOT.x, y: WIND_SPOT.y, h: 0.27, hoist: 0.06, L: 0.16, H: 0.115 }; // stick top z = h, hoist centre z = h - hoist
const STRING = { xe: 1.12, yMid: 1.93, yEnd: 2.45, zMid: 0.4, zEnd: 1.02, n: 8, step: 0.24, drop: 0.05, bulb: 0.85 };

/**
 * The Far view's keep-outs (keepout.js): where a bag may not come to rest, as boxes round what stands
 * on the lawn, [x0, x1, y0, y1, top] in metres before the Far shift. A box's half sizes cover the
 * thing turned by its yaw.
 */
export const FAR_KEEP_OUT = [
  [COOLER.x - 0.29, COOLER.x + 0.29, COOLER.y - 0.21, COOLER.y + 0.21, 0.4], // the cooler
  [CHAIR.x - 0.36, CHAIR.x + 0.36, CHAIR.y - 0.36, CHAIR.y + 0.36, 0.44], // the chair, its seat
  [FLAG.x - 0.03, FLAG.x + 0.03, FLAG.y - 0.03, FLAG.y + 0.03, FLAG.h], // the pennant's stick
  [-STRING.xe - 0.03, -STRING.xe + 0.03, STRING.yEnd - 0.03, STRING.yEnd + 0.03, STRING.zEnd], // the posts
  [STRING.xe - 0.03, STRING.xe + 0.03, STRING.yEnd - 0.03, STRING.yEnd + 0.03, STRING.zEnd],
];

// ---------------------------------------------------------------------------------------------
// small helpers

function tag(g, mat, mode = 0, a = 0, b = 0) {
  const nv = g.position.length / 3;
  g.extra = new Float32Array(nv * 4);
  g.extraSize = 4;
  for (let v = 0; v < nv; v++) {
    g.extra[v * 4] = mat; g.extra[v * 4 + 1] = mode; g.extra[v * 4 + 2] = a; g.extra[v * 4 + 3] = b;
  }
  return g;
}
const at = (x, y, z, yaw = 0) => mat4.mul(mat4.translate(x, y, z), mat4.rotateZ(yaw));
const place = (g, m) => transformGeometry(g, m);
const scaleM = (k) => mat4.fromBasis(0, 0, 0, [k, 0, 0], [0, k, 0], [0, 0, k]);

/** A basis whose z axis is along `d`, at `p` (for a cylinder or cap standing along a direction). */
function along(p, d) {
  const l = Math.hypot(d[0], d[1], d[2]);
  const z = [d[0] / l, d[1] / l, d[2] / l];
  const up = Math.abs(z[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  let x = [up[1] * z[2] - up[2] * z[1], up[2] * z[0] - up[0] * z[2], up[0] * z[1] - up[1] * z[0]];
  const xl = Math.hypot(x[0], x[1], x[2]);
  x = [x[0] / xl, x[1] / xl, x[2] / xl];
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  return mat4.fromBasis(p[0], p[1], p[2], x, y, z);
}

/** Wood grain wants uv.x along the grain and uv.y across it: set it from a box's own positions. */
function grainAlong(g, axis, cross) {
  const nv = g.position.length / 3;
  for (let v = 0; v < nv; v++) {
    g.uv[v * 2] = g.position[v * 3 + axis];
    g.uv[v * 2 + 1] = g.position[v * 3 + cross] * 16;
  }
  return g;
}

/** A grid surface from a function (a, b in 0..1) -> [x, y, z]; uv in metres from the corner. */
function sheet(nx, ny, f, uLen, vLen, hint) {
  const np = (nx + 1) * (ny + 1);
  const position = new Float32Array(np * 3), normal = new Float32Array(np * 3), uv = new Float32Array(np * 2);
  const index = new Uint32Array(nx * ny * 6);
  const P = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) P.push(f(i / nx, j / ny));
  const at2 = (i, j) => P[Math.max(0, Math.min(ny, j)) * (nx + 1) + Math.max(0, Math.min(nx, i))];
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const v = j * (nx + 1) + i;
      const p = P[v];
      position.set(p, v * 3);
      const a = at2(i + 1, j), b = at2(i - 1, j), c = at2(i, j + 1), d = at2(i, j - 1);
      const t1 = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], t2 = [c[0] - d[0], c[1] - d[1], c[2] - d[2]];
      let n = [t1[1] * t2[2] - t1[2] * t2[1], t1[2] * t2[0] - t1[0] * t2[2], t1[0] * t2[1] - t1[1] * t2[0]];
      const l = Math.hypot(n[0], n[1], n[2]) || 1;
      n = [n[0] / l, n[1] / l, n[2] / l];
      if (n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2] < 0) n = [-n[0], -n[1], -n[2]];
      normal.set(n, v * 3);
      uv[v * 2] = (i / nx) * uLen;
      uv[v * 2 + 1] = (j / ny) * vLen;
    }
  }
  let k = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i;
    index.set([a, a + 1, a + nx + 1, a + nx + 1, a + 1, a + nx + 2], k);
    k += 6;
  }
  return { position, normal, uv, index };
}

// ---------------------------------------------------------------------------------------------
// The geometry

/** The cooler in its own frame (long side along x, z up from the grass), then placed. */
function coolerParts() {
  const parts = [];
  const sx = 0.52, sy = 0.32, sz = 0.3;
  parts.push(place(tag(roundedBoxGeometry(sx, sy, sz, 0.03, 3), 0), mat4.translate(0, 0, 0.012 + sz / 2)));
  // the seam between body and lid: a dark gap you can see
  parts.push(place(tag(roundedBoxGeometry(sx - 0.02, sy - 0.02, 0.014, 0.005, 1), 2), mat4.translate(0, 0, 0.012 + sz + 0.001)));
  const lx = 0.545, ly = 0.34, lz = 0.064;
  parts.push(place(tag(roundedBoxGeometry(lx, ly, lz, 0.03, 3), 1, 0, lx, ly), mat4.translate(0, 0, 0.012 + sz + 0.006 + lz / 2)));
  // feet under it
  for (const fx of [-0.2, 0.2]) for (const fy of [-0.11, 0.11]) {
    parts.push(place(tag(roundedBoxGeometry(0.08, 0.05, 0.014, 0.004, 1), 2), mat4.translate(fx, fy, 0.007)));
  }
  // a swing handle at each end: a grey loop standing off the end wall
  for (const side of [-1, 1]) {
    const e = side * (sx / 2);
    const path = [];
    for (let k = 0; k <= 10; k++) {
      const a = (k / 10) * Math.PI;
      const y = -0.075 * Math.cos(a);
      const out = 0.055 * Math.sin(a);
      path.push([e + side * (out + 0.004), y, 0.255 + 0.022 * Math.sin(a)]);
    }
    parts.push(place(tag(tubeGeometry(path, 0.0105, 8), 2), mat4.identity(new Float32Array(16))));
    // the lugs it hangs from
    for (const y of [-0.078, 0.078]) parts.push(place(tag(roundedBoxGeometry(0.012, 0.03, 0.04, 0.004, 1), 2), mat4.translate(e + side * 0.004, y, 0.248)));
  }
  // hinges at the back, a latch at the front
  for (const hx of [-0.15, 0.15]) {
    parts.push(place(tag(roundedBoxGeometry(0.075, 0.026, 0.05, 0.006, 1), 2), mat4.translate(hx, sy / 2 - 0.004, 0.012 + sz + 0.004)));
  }
  parts.push(place(tag(roundedBoxGeometry(0.07, 0.016, 0.07, 0.006, 1), 2), mat4.translate(0, -sy / 2 - 0.002, 0.012 + sz - 0.006)));
  // a drink can standing on the lid
  const top = 0.012 + sz + 0.006 + lz;
  const can = latheGeometry([[0.0, 0.0], [0.026, 0.0], [0.0325, 0.006], [0.0335, 0.02], [0.0335, 0.1], [0.0325, 0.108], [0.0285, 0.115], [0.0285, 0.1175], [0.0225, 0.1175], [0.0, 0.1165]], 24);
  parts.push(place(tag(can, 9), mat4.translate(-0.15, -0.02, top)));
  return parts;
}

/** The folding lawn chair in its own frame: facing -y, z up from the grass. */
function chairParts() {
  const parts = [];
  const r = 0.0115;
  const tube = (path, rr = r) => parts.push(tag(tubeGeometry(path, rr, 8), 3));
  const plug = (p, d) => parts.push(place(tag(cylinderGeometry(0.0128, 0.014, 10), 2), along(p, d)));
  const W = 0.255;
  for (const s of [-1, 1]) {
    const x = s * W;
    // front leg: from the foot up past the seat to carry the arm
    tube([[x * 1.08, -0.3, 0.014], [x * 1.0, -0.19, 0.43], [x * 1.0, -0.15, 0.63]]);
    // rear leg and back upright in one bent tube
    tube([[x * 1.08, 0.32, 0.014], [x, 0.215, 0.385], [x * 0.96, 0.34, 0.87]]);
    // the seat rail
    tube([[x, -0.19, 0.43], [x, 0.215, 0.385]], 0.01);
    // the crossed brace under the arm, front to rear leg
    tube([[x * 1.04, -0.245, 0.17], [x * 1.04, 0.27, 0.17]], 0.008);
    // rubber feet and caps
    plug([x * 1.08, -0.3, 0.0], [0, 0, 1]);
    plug([x * 1.08, 0.32, 0.0], [0, 0, 1]);
    plug([x * 0.96, 0.34, 0.862], [0.0, 0.1, 1]);
    // a wooden arm
    const arm = grainAlong(tag(roundedBoxGeometry(0.052, 0.4, 0.02, 0.007, 2), 5), 1, 0);
    parts.push(place(arm, mat4.translate(x * 1.06, 0.05, 0.64)));
  }
  // cross tubes: front and rear of the seat, the top of the back, and one low
  tube([[-W, -0.19, 0.43], [W, -0.19, 0.43]], 0.01);
  tube([[-W, 0.215, 0.385], [W, 0.215, 0.385]], 0.01);
  tube([[-W * 0.96, 0.34, 0.87], [W * 0.96, 0.34, 0.87]], 0.0095);
  tube([[-W * 1.04, -0.2, 0.17], [W * 1.04, -0.2, 0.17]], 0.008);
  // the webbing: straps across, seat and back, sagging a little
  const sag = (a) => 0.6 + 0.4 * (1 - (2 * a - 1) * (2 * a - 1));
  const seat = sheet(14, 14, (a, b) => [(a - 0.5) * 0.49, -0.19 + b * 0.405, 0.43 - b * 0.045 - 0.032 * Math.sin(Math.PI * b) * sag(a)], 0.49, 0.41, [0, 0, 1]);
  parts.push(tag(seat, 4));
  const back = sheet(14, 14, (a, b) => [(a - 0.5) * 0.49, 0.222 + b * 0.115 + 0.012 * Math.sin(Math.PI * b) * sag(a), 0.39 + b * 0.45], 0.49, 0.47, [0, -1, 0]);
  parts.push(tag(back, 4));
  return parts;
}

/** The flag's stick, its finial and the pennant (which the vertex shader flies). */
function flagParts() {
  const parts = [];
  const sx = FLAG.x;
  parts.push(tag(tubeGeometry([[sx, FLAG.y, 0], [sx, FLAG.y, FLAG.h]], 0.0055, 8), 5));
  parts.push(place(tag(cylinderGeometry(0.0055, 0.002, 8), 5), mat4.translate(sx, FLAG.y, FLAG.h)));
  const ball = latheGeometry([[0, -0.01], [0.006, -0.008], [0.0095, -0.002], [0.0095, 0.004], [0.006, 0.0085], [0, 0.0105]], 12);
  parts.push(place(tag(ball, 5), mat4.translate(sx, FLAG.y, FLAG.h + 0.008)));
  // the pennant: s along it, t across its height at the hoist
  const nx = 14, ny = 4;
  const g = sheet(nx, ny, (a, b) => [0, 0, 0], 1, 1, [0, 1, 0]);
  const nv = (nx + 1) * (ny + 1);
  g.extra = new Float32Array(nv * 4);
  g.extraSize = 4;
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const v = j * (nx + 1) + i;
    g.extra[v * 4] = 6; g.extra[v * 4 + 1] = 1; g.extra[v * 4 + 2] = i / nx; g.extra[v * 4 + 3] = j / ny - 0.5;
    g.position[v * 3] = FLAG.x; g.position[v * 3 + 1] = FLAG.y - 0.008; g.position[v * 3 + 2] = FLAG.h - FLAG.hoist;
    g.normal[v * 3 + 1] = 1;
  }
  parts.push(g);
  return parts;
}

/** The two stakes the string is hung from. */
function postParts() {
  const parts = [];
  for (const s of [-1, 1]) {
    const x = s * STRING.xe, y = STRING.yEnd;
    parts.push(tag(tubeGeometry([[x, y, 0], [x, y, STRING.zEnd + 0.03]], 0.021, 10), 5));
    parts.push(place(tag(cylinderGeometry(0.021, 0.004, 10), 5), mat4.translate(x, y, STRING.zEnd + 0.03)));
    // an eye screw the wire goes through
    parts.push(place(tag(latheGeometry([[0.0, 0.0], [0.009, 0.0], [0.009, 0.012], [0.0, 0.012]], 8), 10), mat4.translate(x, y, STRING.zEnd + 0.034)));
  }
  return parts;
}

/** The wire's height and y at x (a catenary in z, a shallow bow in y toward the camera). */
function makeWire() {
  const xe = STRING.xe;
  // z = zMid + a (cosh(x/a) - 1) reaching zEnd at xe
  let lo = 0.2, hi = 40;
  for (let i = 0; i < 40; i++) {
    const a = (lo + hi) / 2;
    const rise = a * (Math.cosh(xe / a) - 1);
    if (rise > STRING.zEnd - STRING.zMid) lo = a; else hi = a;
  }
  const a = (lo + hi) / 2;
  return {
    z: (x) => STRING.zMid + a * (Math.cosh(x / a) - 1),
    y: (x) => STRING.yMid + (STRING.yEnd - STRING.yMid) * (x / xe) * (x / xe),
    w: (x) => Math.max(0, 1 - (x / xe) * (x / xe)), // how freely it swings
  };
}

/** The bulb in its own frame (z up; the socket on top, the glass hanging). Origin: the glass's middle. */
function bulbParts(w, x) {
  const parts = [];
  const glass = latheGeometry([[0, -0.0345], [0.0085, -0.031], [0.0165, -0.019], [0.0205, -0.002], [0.0185, 0.012], [0.012, 0.024], [0.0085, 0.031]], 18);
  parts.push(tag(glass, 8, 2, w, x));
  const socket = latheGeometry([[0.0, 0.028], [0.0098, 0.028], [0.0098, 0.0345], [0.0108, 0.0365], [0.0108, 0.0475], [0.0085, 0.0495], [0.0, 0.0495]], 12);
  parts.push(tag(socket, 10, 2, w, x));
  return parts;
}

/** The effects mesh: soft shadow patches on the grass under the props, and halos round the bulbs. */
function fxGeometry(bulbs) {
  const quads = [];
  // grass contact patches: centre (x, y), radii, yaw, darkness
  const patch = (x, y, rx, ry, yaw, a) => quads.push({ x, y, z: 0.003, e: [rx, ry, yaw, a], bill: 0 });
  const cy = Math.cos(COOLER.yaw), sy = Math.sin(COOLER.yaw);
  patch(COOLER.x, COOLER.y, 0.36, 0.25, COOLER.yaw, 0.55);
  patch(COOLER.x + 0.01 * cy, COOLER.y + 0.01 * sy, 0.3, 0.2, COOLER.yaw, 0.35);
  patch(CHAIR.x, CHAIR.y, 0.38, 0.38, CHAIR.yaw, 0.28);
  for (const s of [-1, 1]) for (const lf of [[-0.3, 1.08], [0.32, 1.08]]) {
    const c = Math.cos(CHAIR.yaw), n = Math.sin(CHAIR.yaw);
    const lx = s * 0.255 * lf[1], ly = lf[0];
    patch(CHAIR.x + lx * c - ly * n, CHAIR.y + lx * n + ly * c, 0.05, 0.05, 0, 0.5);
  }
  patch(FLAG.x, FLAG.y, 0.025, 0.025, 0, 0.5);
  for (const s of [-1, 1]) patch(s * STRING.xe, STRING.yEnd, 0.06, 0.06, 0, 0.5);
  const nPatch = quads.length;
  for (const b of bulbs) quads.push({ x: b.x, y: b.y, z: b.z + 0.002, e: [0.115, 1.0, b.w, b.x], bill: 1 });
  const nq = quads.length;
  const position = new Float32Array(nq * 12), uv = new Float32Array(nq * 8), extra = new Float32Array(nq * 16), index = new Uint32Array(nq * 6);
  quads.forEach((q, i) => {
    const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
    corners.forEach((c, k) => {
      const v = i * 4 + k;
      position.set([q.x, q.y, q.z], v * 3);
      uv.set(c, v * 2);
      extra.set(q.e, v * 4);
    });
    index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3], i * 6);
  });
  return { position, uv, extra, extraSize: 4, index, nPatch, nq };
}

// ---------------------------------------------------------------------------------------------
// The paint: a scuffed-plastic tile for the cooler and the chair's strap tile, 2D canvas, seeded.

/** Red channel: grime (soft, streaked); green: pale scratches and scuffs. Tiles in both directions. */
function paintGrime() {
  const S = 512;
  const cv = canvas2d(S, S);
  const ctx = cv.getContext('2d');
  const R = rng(9021);
  const n = 128;
  const small = canvas2d(n, n);
  const sc = small.getContext('2d');
  const img = sc.createImageData(n, n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const v = fbm2((x / n) * 4, (y / n) * 4, 31, 4, 4);
    const streak = fbm2((x / n) * 3, (y / n) * 24, 57, 3, 3);
    const d = Math.max(0, Math.min(1, (v - 0.38) * 1.9)) * (0.5 + 0.7 * streak);
    const o = (y * n + x) * 4;
    img.data[o] = Math.min(255, d * 255);
    img.data[o + 1] = 0;
    img.data[o + 2] = 0;
    img.data[o + 3] = 255;
  }
  sc.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(small, 0, 0, S, S);
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  const wrap = (fn) => { for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) { ctx.save(); ctx.translate(dx, dy); fn(); ctx.restore(); } };
  // scratches: mostly a few cm long, a few long gouges
  for (let k = 0; k < 70; k++) {
    const x = R() * S, y = R() * S;
    const len = (k % 12 === 0 ? 40 : 6) + R() * (k % 12 === 0 ? 70 : 22);
    const a = (R() < 0.7 ? 0.1 : 1.45) + (R() - 0.5) * 0.9;
    const g = 20 + R() * 55;
    const w = 0.6 + R() * 0.7;
    wrap(() => {
      ctx.strokeStyle = `rgb(0, ${g | 0}, 0)`;
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
      ctx.stroke();
    });
  }
  // abrasion: fine pale flecks and hairlines where it has been dragged about
  for (let k = 0; k < 420; k++) {
    const x = R() * S, y = R() * S, a = R() * Math.PI * 2, len = 2 + R() * 7;
    const g = 20 + R() * 60;
    wrap(() => {
      ctx.strokeStyle = `rgb(0, ${g | 0}, 0)`;
      ctx.lineWidth = 0.8 + R() * 0.6;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + Math.cos(a + 0.6) * len * 0.5, y + Math.sin(a + 0.6) * len * 0.5, x + Math.cos(a) * len, y + Math.sin(a) * len);
      ctx.stroke();
    });
  }
  // drips of grime running down
  for (let k = 0; k < 40; k++) {
    const x = R() * S, y = R() * S, len = 20 + R() * 90;
    wrap(() => {
      const gr = ctx.createLinearGradient(x, y, x, y + len);
      gr.addColorStop(0, `rgba(${(60 + R() * 60) | 0}, 0, 0, 1)`);
      gr.addColorStop(1, 'rgba(0, 0, 0, 1)');
      ctx.strokeStyle = gr;
      ctx.lineWidth = 1.5 + R() * 3;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (R() - 0.5) * 6, y + len);
      ctx.stroke();
    });
  }
  return cv;
}

/** Three straps of webbing (cream, teal, navy), 0.12 m across by 0.138 m along, tileable. sRGB. */
function paintWebbing() {
  const W = 256, H = 512;
  const cv = canvas2d(W, H);
  const ctx = cv.getContext('2d');
  const R = rng(515);
  const cols = [[238, 230, 205], [38, 128, 132], [26, 48, 100]];
  ctx.fillStyle = 'rgb(14, 15, 16)';
  ctx.fillRect(0, 0, W, H);
  const strap = 148, pitch = H / 3;
  cols.forEach((c, i) => {
    const y0 = Math.round(i * pitch + 11);
    ctx.fillStyle = `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
    ctx.fillRect(0, y0, W, strap);
    // the weave: long threads along the strap and a short rib across it
    for (let y = 0; y < strap; y++) {
      const k = (R() - 0.5) * 0.16 + (y % 4 < 2 ? 0.035 : -0.035);
      ctx.fillStyle = k > 0 ? `rgba(255, 250, 235, ${k})` : `rgba(0, 0, 0, ${-k})`;
      ctx.fillRect(0, y0 + y, W, 1);
    }
    for (let x = 0; x < W; x += 5) {
      ctx.fillStyle = `rgba(0, 0, 0, ${0.07 + R() * 0.07})`;
      ctx.fillRect(x, y0, 2, strap);
    }
    // the selvedge edges and a line of stitching near each
    ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
    ctx.fillRect(0, y0, W, 5);
    ctx.fillRect(0, y0 + strap - 5, W, 5);
    ctx.fillStyle = `rgba(255, 250, 235, ${i === 0 ? 0.0 : 0.3})`;
    for (let x = 0; x < W; x += 12) { ctx.fillRect(x, y0 + 10, 7, 1.5); ctx.fillRect(x, y0 + strap - 11, 7, 1.5); }
  });
  return cv;
}

// ---------------------------------------------------------------------------------------------
// The shaders

const GLSL_SWAY = `
uniform float uTime;
uniform float uWindS;   // the breeze, smoothed, -1..1 (+x is to the right)
uniform float uSway;    // metres of swing on the string
uniform float uLean;    // metres the string leans downwind in the middle
vec3 swayOff(float w, float x) {
  float a = uSway;
  return vec3(uLean * w + a * 0.4 * sin(uTime * 1.3 + x * 2.1) * w,
              a * sin(uTime * 0.9 + x * 1.7 + 1.0) * w + uLean * 0.25 * w, 0.0);
}`;

const VS_PROPS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec2 aUV;
layout(location=3) in vec4 aEx;
uniform mat4 uVP;
uniform vec3 uOff;
${GLSL_SWAY}
const vec3 FO = vec3(${FLAG.x}, ${FLAG.y - 0.008}, ${FLAG.h - FLAG.hoist});
const float FL = ${FLAG.L};
const float FH = ${FLAG.H};
out vec3 vPos; out vec3 vN; out vec2 vUV; out vec4 vEx;

// The pennant: s from the hoist (0) to the free tip (1), t across its height (-0.5..0.5). With no
// breeze it hangs down the stick in soft folds; with one it streams downwind, rising to nearly
// level, and a ripple runs out along it.
vec3 flagPos(float s, float t) {
  float k = min(1.0, abs(uWindS) * 1.6);
  // downwind when there is a breeze; with none it hangs a little toward the board
  float dx = mix(-1.0, uWindS >= 0.0 ? 1.0 : -1.0, smoothstep(0.0, 0.3, abs(uWindS)));
  float phi = mix(1.2, 0.1, k);
  float fl = FL * (1.0 - 0.3 * (1.0 - k));   // hanging limp, it is bunched up shorter
  float cx = fl * s * cos(phi);
  float cz = -fl * s * sin(phi) - FL * 0.12 * s * s * (1.0 - k) * (1.0 - k);
  float rip = sin(s * 9.0 - uTime * (5.0 + 9.0 * k) + t * 2.5) * s;
  float y = rip * FL * (0.03 + 0.11 * k) + sin(s * 13.0 + t * 5.0 + 1.0) * 0.011 * (1.0 - k) * s;
  float width = FH * (1.0 - s);
  return FO + vec3(dx * cx, y, cz + rip * 0.014 * k + t * width);
}

void main() {
  int mode = int(aEx.y + 0.5);
  vec3 P = aPos; vec3 N = aNrm;
  if (mode == 1) {
    float s = aEx.z, t = aEx.w;
    P = flagPos(s, t);
    float sn = clamp(s, 0.03, 0.9);
    vec3 dS = flagPos(sn + 0.02, t) - flagPos(sn - 0.02, t);
    vec3 dT = flagPos(sn, t + 0.05) - flagPos(sn, t - 0.05);
    N = normalize(cross(dS, dT));
  } else if (mode == 2) {
    P += swayOff(aEx.z, aEx.w);
  }
  P += uOff; // the Far view: everything round the board stands further down the yard with it
  vPos = P; vN = N; vUV = aUV; vEx = aEx;
  gl_Position = uVP * vec4(P, 1.0);
}`;

const FS_DEPTH = `#version 300 es
precision highp float;
out vec4 o;
void main() { o = vec4(1.0); }`;

const FS_PROPS = (glsl) => `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;
precision highp sampler2DArray;
${glsl}
uniform sampler2D uGrime;
uniform sampler2D uWeb;
in vec3 vPos; in vec3 vN; in vec2 vUV; in vec4 vEx;
out vec4 o;

vec3 S(vec3 c) { return pow(c, vec3(2.2)); }

void main() {
  int m = int(vEx.x + 0.5);
  vec3 N = normalize(vN);
  vec3 V = normalize(uKEye - vPos);
  bool twoSided = (m == 4 || m == 6);
  if (twoSided && dot(N, V) < 0.0) N = -N;
  vec3 alb = vec3(0.4);
  float gloss = 0.3, spec = 0.3, ao = 1.0;
  vec3 emis = vec3(0.0);
  float low = 1.0 - smoothstep(0.0, 0.16, vPos.z);   // dirt and shade near the ground

  if (m <= 1) {
    // ---- the cooler: red body, white lid, scuffed ----
    vec4 g = texture(uGrime, vUV / 0.62);
    float grime = g.r, scratch = g.g;
    vec3 base = m == 0 ? S(vec3(0.62, 0.085, 0.075)) : S(vec3(0.66, 0.64, 0.58));
    float h = 0.0;
    if (m == 0 && abs(N.z) < 0.5) {
      // the moulded ribs down the walls
      float zz = vPos.z / 0.06;
      h = 0.0014 * smoothstep(0.0, 0.5, abs(fract(zz) - 0.5) * 2.0);
      float edge = smoothstep(0.045, 0.01, vUV.y);
      h *= 1.0 - edge;
    }
    if (m == 1 && N.z > 0.8) {
      // the lid's top: a recessed panel inside a raised rim
      float d = min(min(vUV.x, vEx.z - vUV.x), min(vUV.y, vEx.w - vUV.y));
      float groove = 1.0 - smoothstep(0.0, 0.0035, abs(d - 0.032));
      h = -0.0016 * groove - 0.0012 * smoothstep(0.032, 0.04, d);
      base *= 1.0 - 0.45 * groove;
    }
    if (h != 0.0) N = bumpN(N, vPos, h, 1.0);
    alb = base * (1.0 - 0.55 * grime - 0.25 * low * (0.5 + grime));
    alb = mix(alb, mix(base, vec3(0.7), 0.4), clamp(scratch * 0.9, 0.0, 0.45));
    if (m == 0) alb = mix(alb, S(vec3(0.46, 0.06, 0.05)), 0.4 * low);
    gloss = 0.55 - 0.25 * grime; spec = 0.5 - 0.2 * scratch;
  } else if (m == 2) {
    alb = S(vec3(0.1, 0.105, 0.115)) * (0.8 + 0.4 * vnoise(vPos.xy * 90.0 + vPos.z * 70.0));
    gloss = 0.4; spec = 0.45;
  } else if (m == 3) {
    // brushed aluminium tube: a faint scratch along it and a little dulling
    float br = vnoise(vec2(vUV.x * 4.0, vUV.y * 40.0));
    alb = S(vec3(0.5, 0.52, 0.54)) * (0.8 + 0.3 * br) * (1.0 - 0.3 * low);
    gloss = 0.6; spec = 0.55;
  } else if (m == 4) {
    // webbing: the painted strap tile, a slight sag of dirt
    vec2 st = vec2(vUV.x / 0.12, vUV.y / 0.138);
    vec3 c = texture(uWeb, st).rgb;
    float dirt = fbm(vUV * 9.0);
    alb = c * (0.92 - 0.2 * smoothstep(0.45, 0.8, dirt));
    float rib = sin(vUV.x * 1300.0) * 0.5 + 0.5;
    N = bumpN(N, vPos, 0.0004 * rib, 1.0);
    gloss = 0.08; spec = 0.1;
  } else if (m == 5) {
    // wood (the stick, the stakes, the chair's arms): grain along u, weathered
    float gr = vnoise(vec2(vUV.x * 22.0, vUV.y * 3.0 + vEx.z));
    float fine = vnoise(vec2(vUV.x * 90.0, vUV.y * 14.0));
    alb = S(vec3(0.5, 0.34, 0.2)) * (0.7 + 0.5 * gr) * (0.9 + 0.2 * fine);
    alb = mix(alb, S(vec3(0.42, 0.3, 0.19)), 0.25 * low);
    gloss = 0.2; spec = 0.15;
  } else if (m == 6) {
    // the pennant: coral cloth with a cream stripe down the middle, a loose weave
    float s = vEx.z, t = vEx.w;
    vec3 cloth = S(vec3(0.9, 0.34, 0.2));
    vec3 cream = S(vec3(0.95, 0.9, 0.78));
    float weave = 0.9 + 0.1 * sin(vPos.x * 900.0) * sin(vPos.z * 900.0 + vPos.y * 300.0);
    float band = 1.0 - smoothstep(0.1, 0.15, abs(t));
    alb = mix(cloth, cream, band) * weave;
    gloss = 0.1; spec = 0.12;
    emis = alb * 0.05; // a little light through the cloth
  } else if (m == 7) {
    alb = S(vec3(0.05, 0.06, 0.05));
    gloss = 0.4; spec = 0.4;
  } else if (m == 8) {
    // the glass: bright warm filament light, whiter in the middle
    float nv = clamp(dot(N, V), 0.0, 1.0);
    vec3 warm = vec3(1.0, 0.6, 0.26);
    emis = warm * (2.4 + 7.0 * pow(nv, 3.0)) + vec3(0.5, 0.45, 0.35) * pow(nv, 10.0) * 4.0;
    alb = vec3(0.0);
  } else if (m == 9) {
    // the can: a painted can with a cream wave, bare metal at the rim and the base
    float v = vUV.y, a = vUV.x;
    vec3 paint = S(vec3(0.1, 0.5, 0.55));
    float wave = smoothstep(0.0, 0.012, abs(v - 0.056 - 0.014 * sin(a * 6.2832 * 2.0)) - 0.011);
    paint = mix(S(vec3(0.8, 0.76, 0.64)), paint, wave);
    float band2 = smoothstep(0.0, 0.004, abs(v - 0.094) - 0.003);
    paint = mix(S(vec3(0.85, 0.3, 0.18)), paint, band2);
    float bare = smoothstep(0.114, 0.12, v) + (1.0 - smoothstep(0.012, 0.02, v));
    alb = mix(paint, S(vec3(0.7, 0.72, 0.74)), clamp(bare, 0.0, 1.0));
    gloss = 0.7; spec = 0.9;
  } else {
    alb = S(vec3(0.62, 0.45, 0.2));
    gloss = 0.65; spec = 0.8;
  }

  float sh = keyShadow(vPos, N);
  ao = contact(vPos, N) * (0.62 + 0.38 * smoothstep(0.0, 0.16, vPos.z));
  vec3 col = shade(vPos, N, alb, gloss, spec, ao, sh) + emis;
  o = finish(col);
}`;

// The effects: dark patches on the grass under the props and a glow round each bulb.
const VS_FX = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=2) in vec2 aUV;
layout(location=3) in vec4 aEx;
uniform mat4 uVP;
uniform vec3 uEye;
uniform float uBill;
uniform vec3 uOff;
${GLSL_SWAY}
out vec2 vC; out float vA;
void main() {
  vec3 p;
  if (uBill > 0.5) {
    vec3 c = aPos + swayOff(aEx.z, aEx.w);
    vec3 te = normalize(uEye - c);
    vec3 r = normalize(cross(vec3(0.0, 0.0, 1.0), te));
    vec3 u = cross(te, r);
    p = c + (r * aUV.x + u * aUV.y) * aEx.x - te * 0.03;
    vA = aEx.y;
  } else {
    float cs = cos(aEx.z), sn = sin(aEx.z);
    vec2 q = aUV * aEx.xy;
    p = aPos + vec3(q.x * cs - q.y * sn, q.x * sn + q.y * cs, 0.0);
    vA = aEx.w;
  }
  vC = aUV;
  p += uOff;
  gl_Position = uVP * vec4(p, 1.0);
}`;
const FS_FX = `#version 300 es
precision highp float;
uniform float uBill;
in vec2 vC; in float vA;
out vec4 o;
void main() {
  float r2 = dot(vC, vC);
  if (r2 >= 1.0) discard;
  if (uBill > 0.5) {
    // added to the finished picture, so it is in display colour: a hot core and a wide soft halo
    float g = exp(-r2 * 9.0) * 0.5 + exp(-r2 * 2.6) * 0.1 + exp(-r2 * 60.0) * 0.5;
    g *= 1.0 - r2;
    o = vec4(vec3(1.0, 0.62, 0.3) * g * vA, 1.0);
  } else {
    float a = (1.0 - r2);
    o = vec4(0.0, 0.0, 0.0, a * a * vA);
  }
}`;

// ---------------------------------------------------------------------------------------------

/**
 * @param {object} kit gl/kit.js kit (its context, programs, meshes and textures; freed with it)
 * @param {object} geo yardGeometry(tuning)
 * @returns {{lights: object[], update: Function, draw: Function, dispose: Function}}
 */
export function createProps(kit, geo) {
  const gl = kit.gl;
  // The props stand where the yard's numbers say the board is not (see the top). In the Far view the
  // board is `geo.shift` further down the yard, and they all stand that much further with it.
  const off = geo && geo.shift ? geo.shift : 0;

  // ---- the string of bulbs ----
  const wire = makeWire();
  const bulbs = [];
  for (let k = 0; k < STRING.n; k++) {
    const x = (k - (STRING.n - 1) / 2) * STRING.step;
    bulbs.push({ x, y: wire.y(x), z: wire.z(x) - STRING.drop, w: wire.w(x) });
  }
  const bulbK = 0.14; // the light a bulb gives: a 5 W festoon bulb, close
  const lights = bulbs.map((b) => ({ x: b.x, y: b.y + off, z: b.z, r: LIGHT.bulbCol[0] * bulbK, g: LIGHT.bulbCol[1] * bulbK, b: LIGHT.bulbCol[2] * bulbK }));

  // ---- the geometry: casters first (they go in the shadow map), then the wire and the bulbs ----
  const solid = [
    ...coolerParts().map((g) => place(g, at(COOLER.x, COOLER.y, 0, COOLER.yaw))),
    ...chairParts().map((g) => place(g, at(CHAIR.x, CHAIR.y, 0, CHAIR.yaw))),
    ...flagParts(),
    ...postParts(),
  ];
  const nSolidIdx = solid.reduce((n, g) => n + g.index.length, 0);
  const strung = [];
  {
    const path = [];
    const N = 60;
    for (let i = 0; i <= N; i++) {
      const x = -STRING.xe + (2 * STRING.xe * i) / N;
      path.push([x, wire.y(x), wire.z(x)]);
    }
    const t = tubeGeometry(path, 0.0022, 5);
    // each ring's vertices carry their own sway weight and x
    const ring = 6;
    const nv = t.position.length / 3;
    t.extra = new Float32Array(nv * 4);
    t.extraSize = 4;
    for (let v = 0; v < nv; v++) {
      const i = Math.floor(v / ring);
      const x = -STRING.xe + (2 * STRING.xe * i) / N;
      t.extra[v * 4] = 7; t.extra[v * 4 + 1] = 2; t.extra[v * 4 + 2] = wire.w(x); t.extra[v * 4 + 3] = x;
    }
    strung.push(t);
    // the drop cord from the wire to each socket
    for (const b of bulbs) {
      strung.push(place(tag(tubeGeometry([[b.x, b.y, wire.z(b.x)], [b.x, b.y, b.z + 0.0495 * STRING.bulb]], 0.0022, 5), 7, 2, b.w, b.x), mat4.identity(new Float32Array(16))));
      for (const g of bulbParts(b.w, b.x)) strung.push(place(g, mat4.mul(mat4.translate(b.x, b.y, b.z), scaleM(STRING.bulb))));
    }
  }
  const merged = mergeGeometry([...solid, ...strung]);
  const mesh = kit.mesh({ position: merged.position, normal: merged.normal, uv: merged.uv, extra: merged.extra, extraSize: 4, index: merged.index });
  const fxg = fxGeometry(bulbs);
  const fx = kit.mesh({ position: fxg.position, uv: fxg.uv, extra: fxg.extra, extraSize: 4, index: fxg.index });
  const grime = kit.texture(paintGrime(), { mipmap: true, repeat: true, srgb: false, aniso: 8 });
  const web = kit.texture(paintWebbing(), { mipmap: true, repeat: true, srgb: true, aniso: 8 });
  const pDepth = kit.program(VS_PROPS, FS_DEPTH);
  const pFx = kit.program(VS_FX, FS_FX);
  let pColour = null;

  // ---- the breeze ----
  let windS = 0; // smoothed, -1..1
  let last = NaN;
  let time = 0;
  let sway = 0, lean = 0;
  let drawn = NaN; // the breeze the last frame was drawn with

  function applySway() {
    for (let k = 0; k < bulbs.length; k++) {
      const b = bulbs[k], l = lights[k];
      const x = b.x, w = b.w;
      l.x = b.x + lean * w + sway * 0.4 * Math.sin(time * 1.3 + x * 2.1) * w;
      l.y = b.y + sway * Math.sin(time * 0.9 + x * 1.7 + 1.0) * w + lean * 0.25 * w + off;
      l.z = b.z;
    }
  }

  let shownAt = 0; // when a breeze last asked for a new picture

  const props = {
    lights,
    /** Called once a frame. True while the breeze is moving the flag or the string. */
    update(model, timeS) {
      const target = Math.max(-1, Math.min(1, (model.wind || 0) / WIND_MAX));
      const reduced = !!model.reducedMotion;
      const dt = Number.isNaN(last) ? 1 : Math.max(0, Math.min(0.1, timeS - last));
      last = timeS;
      windS += (target - windS) * (reduced || dt >= 1 ? 1 : 1 - Math.exp(-dt * 2.2));
      if (Math.abs(target - windS) < 0.004) windS = target;
      time = reduced ? 0 : timeS;
      sway = reduced ? 0 : 0.02 * Math.abs(windS);
      lean = 0.05 * windS;
      applySway();
      const changed = windS !== drawn;
      drawn = windS;
      if (changed) { shownAt = timeS; return true; } // the breeze is still settling
      if (reduced || windS === 0) return false;
      // While it blows steadily: about 20 pictures a second is plenty for a pennant, and the yard is otherwise asleep.
      if (timeS - shownAt >= 0.05 || timeS < shownAt) { shownAt = timeS; return true; }
      return false;
    },
    draw(pass, u, model) {
      void model;
      if (pass === 'shadow') {
        pDepth.use();
        gl.uniformMatrix4fv(pDepth.u.uVP, false, u.viewProj);
        gl.uniform1f(pDepth.u.uTime, time);
        gl.uniform1f(pDepth.u.uWindS, windS);
        gl.uniform1f(pDepth.u.uSway, sway);
        gl.uniform1f(pDepth.u.uLean, lean);
        gl.uniform3f(pDepth.u.uOff, 0, off, 0);
        mesh.draw(gl.TRIANGLES, nSolidIdx, 0);
        return;
      }
      if (!pColour) pColour = kit.program(VS_PROPS, FS_PROPS(u.glsl));
      const p = pColour;
      p.use();
      u.bindLighting(p);
      gl.uniformMatrix4fv(p.u.uVP, false, u.viewProj);
      gl.uniform1f(p.u.uTime, time);
      gl.uniform1f(p.u.uWindS, windS);
      gl.uniform1f(p.u.uSway, sway);
      gl.uniform1f(p.u.uLean, lean);
      gl.uniform3f(p.u.uOff, 0, off, 0);
      kit.bindTexture(p.u.uGrime, 0, grime);
      kit.bindTexture(p.u.uWeb, 1, web);
      mesh.draw();

      // the soft patches on the grass, then the glow of the bulbs (added)
      pFx.use();
      gl.uniformMatrix4fv(pFx.u.uVP, false, u.viewProj);
      gl.uniform3f(pFx.u.uEye, u.eye[0], u.eye[1], u.eye[2]);
      gl.uniform1f(pFx.u.uTime, time);
      gl.uniform1f(pFx.u.uWindS, windS);
      gl.uniform1f(pFx.u.uSway, sway);
      gl.uniform1f(pFx.u.uLean, lean);
      gl.uniform3f(pFx.u.uOff, 0, off, 0);
      gl.enable(gl.BLEND);
      gl.depthMask(false);
      gl.uniform1f(pFx.u.uBill, 0);
      gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
      fx.draw(gl.TRIANGLES, fxg.nPatch * 6, 0);
      gl.uniform1f(pFx.u.uBill, 1);
      gl.blendFunc(gl.ONE, gl.ONE);
      fx.draw(gl.TRIANGLES, (fxg.nq - fxg.nPatch) * 6, fxg.nPatch * 6);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(null);
    },
    dispose() {
      mesh.dispose();
      fx.dispose();
      grime.dispose();
      web.dispose();
      pDepth.dispose();
      pFx.dispose();
      if (pColour) pColour.dispose();
      pColour = null;
    },
  };
  applySway();
  return props;
}
