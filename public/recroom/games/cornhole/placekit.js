// Cornhole: small helpers shared by the places other than the yard (arcade.js, beach.js): tagging
// a piece of geometry with its material, placing it, a grid surface from a function, a soft
// billboard pass for glows, and the throttle every animated place uses. No game in it.
//
// Every place module returns the same shape (view.js calls it):
//   createX(kit, geo, { glsl, light }) -> {
//     clear: [r, g, b],            the colour behind everything (never seen but past the far plane)
//     shadowBox: [x0, x1, y0, y1, z1],  what the key light's shadow map covers
//     lights: [{ x, y, z, r, g, b }],   up to 8 point lights (view.js MAX_LIGHTS)
//     update(model, timeS) -> bool,     once a frame; true when a new picture is due
//     drawGround(u, model),             the floor (u: view.js propsU)
//     draw(pass, u, model),             'shadow' (casters into the key's map) and 'colour'
//     dispose(),
//   }

import { mat4, transformGeometry } from '../../gl/kit.js';

/**
 * Where the breeze is shown in every place: the yard's pennant, the beach flag and the chevrons of light in Cosmic's glass
 * stand at this ground point (metres: x right, y forward from the foul line). It is behind the
 * board and to the LEFT of it, in the thrower's view. The scoreboards sit at each player's own
 * bottom-left corner, which on the far iPad is the picture's top right, so the right side was
 * taken. In the two-iPad picture the board hides the ground right behind it, so the spot is just
 * outside its left edge (95 mm clear of it) and 0.15 m behind its back: the pole and pennant are in
 * view there on one iPad and on two, inside the frame, clear of the board and of the bags.
 * `tools/recroom-cornhole-wind-test.mjs` projects it through the cameras in use.
 */
export const WIND_SPOT = { x: -0.4, y: 1.9 };

/** Tag every vertex of `g` with extra = [mat, mode, a, b]. */
export function tag(g, mat, mode = 0, a = 0, b = 0) {
  const nv = g.position.length / 3;
  g.extra = new Float32Array(nv * 4);
  g.extraSize = 4;
  for (let v = 0; v < nv; v++) {
    g.extra[v * 4] = mat; g.extra[v * 4 + 1] = mode; g.extra[v * 4 + 2] = a; g.extra[v * 4 + 3] = b;
  }
  if (!g.uv) g.uv = new Float32Array(nv * 2);
  if (!g.normal) g.normal = new Float32Array(nv * 3);
  return g;
}

/** A translation then a turn about z. */
export const at = (x, y, z, yaw = 0) => mat4.mul(mat4.translate(x, y, z), mat4.rotateZ(yaw));
export const place = (g, m) => transformGeometry(g, m);
export const scaleXYZ = (sx, sy, sz) => mat4.fromBasis(0, 0, 0, [sx, 0, 0], [0, sy, 0], [0, 0, sz]);
export const rotX = (a) => mat4.fromBasis(0, 0, 0, [1, 0, 0], [0, Math.cos(a), Math.sin(a)], [0, -Math.sin(a), Math.cos(a)]);
export const rotY = (a) => mat4.fromBasis(0, 0, 0, [Math.cos(a), 0, -Math.sin(a)], [0, 1, 0], [Math.sin(a), 0, Math.cos(a)]);
export const ident = () => mat4.identity(new Float32Array(16));
/** m1 * m2 * ... */
export function chain(...ms) {
  let m = ms[0];
  for (let i = 1; i < ms.length; i++) m = mat4.mul(m, ms[i]);
  return m;
}

/** A basis whose z axis is along `d`, at `p` (for a cylinder or cap standing along a direction). */
export function along(p, d) {
  const l = Math.hypot(d[0], d[1], d[2]);
  const z = [d[0] / l, d[1] / l, d[2] / l];
  const up = Math.abs(z[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  let x = [up[1] * z[2] - up[2] * z[1], up[2] * z[0] - up[0] * z[2], up[0] * z[1] - up[1] * z[0]];
  const xl = Math.hypot(x[0], x[1], x[2]);
  x = [x[0] / xl, x[1] / xl, x[2] / xl];
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  return mat4.fromBasis(p[0], p[1], p[2], x, y, z);
}

/** A grid surface from a function (a, b in 0..1) -> [x, y, z]; uv = (a, b) scaled; normals face `hint`. */
export function sheet(nx, ny, f, uLen, vLen, hint) {
  const np = (nx + 1) * (ny + 1);
  const position = new Float32Array(np * 3), normal = new Float32Array(np * 3), uv = new Float32Array(np * 2);
  const index = new Uint32Array(nx * ny * 6);
  const P = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) P.push(f(i / nx, j / ny));
  const at2 = (i, j) => P[Math.max(0, Math.min(ny, j)) * (nx + 1) + Math.max(0, Math.min(nx, i))];
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const v = j * (nx + 1) + i;
      position.set(P[v], v * 3);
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

/** A flat rectangle w by h facing `n` ('+x' '-x' '+y' '-y' '+z'), centred at the origin; uv 0..1. */
export function quad(w, h, n = '-y') {
  const hw = w / 2, hh = h / 2;
  let P;
  let N;
  if (n === '-y') { P = [[-hw, 0, -hh], [hw, 0, -hh], [-hw, 0, hh], [hw, 0, hh]]; N = [0, -1, 0]; }
  else if (n === '+y') { P = [[hw, 0, -hh], [-hw, 0, -hh], [hw, 0, hh], [-hw, 0, hh]]; N = [0, 1, 0]; }
  else if (n === '+x') { P = [[0, -hw, -hh], [0, hw, -hh], [0, -hw, hh], [0, hw, hh]]; N = [1, 0, 0]; }
  else if (n === '-x') { P = [[0, hw, -hh], [0, -hw, -hh], [0, hw, hh], [0, -hw, hh]]; N = [-1, 0, 0]; }
  else { P = [[-hw, -hh, 0], [hw, -hh, 0], [-hw, hh, 0], [hw, hh, 0]]; N = [0, 0, 1]; }
  return {
    position: new Float32Array(P.flat()),
    normal: new Float32Array([...N, ...N, ...N, ...N]),
    uv: new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
    index: new Uint32Array([0, 1, 2, 2, 1, 3]),
  };
}

/** Index count of a list of parts (for drawing a leading range of a merged mesh). */
export const indexCount = (parts) => parts.reduce((n, g) => n + g.index.length, 0);

/**
 * The redraw throttle: at most `fps` pictures a second while something moves on its own.
 * `due(timeS)` is true when the next one is due.
 */
export function throttle(fps) {
  let shownAt = -1e9;
  const gap = 1 / fps;
  return {
    due(timeS) {
      if (timeS - shownAt >= gap || timeS < shownAt) { shownAt = timeS; return true; }
      return false;
    },
    reset() { shownAt = -1e9; },
  };
}

/** sRGB 0..1 to linear, for colours handed to shaders as uniforms. */
export const linC = (c) => c.map((v) => Math.pow(v, 2.2));
