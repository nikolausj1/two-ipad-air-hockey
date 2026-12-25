// Foosball, the view: the shapes of the moving parts, built once.
//
// A man is the moulded part a real table has: a round head on a blocky body that is clamped round the rod, arms
// moulded to its sides, legs fused into one tapering foot. His frame: x along the rod, y the way he kicks, z up,
// the rod's axis at the origin (table.js MAN: 70 mm down to the toe, 48 up to the crown).
//
// Every mesh carries `extra` = [part, anchor]. The part tells the shader what it is made of; the anchor lets one rod
// mesh serve four kinds of rod: the vertex shader moves each end, bumper and bearing to its place (view-live.js).

import { TABLE } from './table.js';

export const HANDLE_L = 0.105; // m, a handle's length
export const HANDLE_R = 0.0165;
// parts
export const P = { CHROME: 0, RUBBER: 1, BEARING: 2, GRIP: 3, GRIP_END: 4, COLLAR: 5, FOOT: 10, LEG: 11, SHORTS: 12, SHIRT: 13, HEAD: 14, ARM: 15, BOLT: 16 };
// anchors: 0 none, 1 the plain end, 2 the handle, 3 and 4 the bumpers, 5 and 6 the bearings (they do not move with the rod)

function bag() {
  const pos = [], nor = [], ex = [], idx = [];
  return {
    pos, nor, ex, idx,
    v(p, n, m, a = 0) { const l = Math.hypot(...n) || 1; pos.push(...p); nor.push(n[0] / l, n[1] / l, n[2] / l); ex.push(m, a); return ex.length / 2 - 1; },
    tri(...t) { idx.push(...t); },
    done() { return { position: new Float32Array(pos), normal: new Float32Array(nor), extra: new Float32Array(ex), extraSize: 2, index: new Uint16Array(idx) }; },
  };
}

/**
 * A body drawn up through sections [z, half width, half depth, y offset, part, groove]. Two sections at one height
 * make a hard edge. e: how square the sections are (1 round). The ends are closed.
 */
function loft(b, secs, R, e = 0.62) {
  const ring = ([z, w, d, y0, , gr = 0]) => Array.from({ length: R }, (_, i) => {
    const t = (i / R) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
    const x = w * Math.sign(c) * Math.abs(c) ** e; let y = d * Math.sign(s) * Math.abs(s) ** e;
    y *= 1 - gr * Math.exp(-((x / 0.0021) ** 2)); // the groove between two legs moulded as one
    return [x, y + y0, z];
  });
  const rs = secs.map(ring), n = secs.length;
  const sub = (a, c) => [a[0] - c[0], a[1] - c[1], a[2] - c[2]], cross = (a, c) => [a[1] * c[2] - a[2] * c[1], a[2] * c[0] - a[0] * c[2], a[0] * c[1] - a[1] * c[0]];
  const hard = (k) => k < 0 || k >= n - 1 || Math.abs(secs[k][0] - secs[k + 1][0]) < 1e-6; // between k and k + 1
  let prev = null;
  for (let k = 0; k < n; k++) {
    const lo = k > 0 && !hard(k - 1) ? k - 1 : k, hi = k < n - 1 && !hard(k) ? k + 1 : k;
    const ids = rs[k].map((p, i) => {
      const du = sub(rs[k][(i + 1) % R], rs[k][(i + R - 1) % R]), dv = hi > lo ? sub(rs[hi][i], rs[lo][i]) : [0, 0, 1];
      return b.v(p, cross(du, dv), secs[k][4]);
    });
    if (prev) for (let i = 0; i < R; i++) { const j = (i + 1) % R; b.tri(prev[i], prev[j], ids[i], ids[i], prev[j], ids[j]); }
    prev = ids;
    if (hard(k) && k < n - 1) { // a step: a flat ring between the two
      const s = Math.sign(secs[k + 1][1] - secs[k][1]) || 1, a = rs[k].map((p) => b.v(p, [0, 0, -s], secs[k + 1][4])), c = rs[k + 1].map((p) => b.v(p, [0, 0, -s], secs[k + 1][4]));
      for (let i = 0; i < R; i++) { const j = (i + 1) % R; b.tri(a[i], a[j], c[i], c[i], a[j], c[j]); }
      prev = null;
    }
    if (k === 0 || k === n - 1) {
      const s = k ? 1 : -1, c = b.v([0, secs[k][3], secs[k][0]], [0, 0, s], secs[k][4]), q = rs[k].map((p) => b.v(p, [0, 0, s], secs[k][4]));
      for (let i = 0; i < R; i++) b.tri(c, q[i], q[(i + 1) % R]);
    }
  }
}

/** A tube through points [x, y, z, r], round at both ends. */
function limb(b, pts, part, R = 9) {
  let prev = null;
  const n = pts.length, all = [];
  const cap = (p, q, s) => { const l = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), d = [(p[0] - q[0]) / l, (p[1] - q[1]) / l, (p[2] - q[2]) / l]; const o = [0.92, 0.6, 0.08].map((c) => [p[0] + d[0] * p[3] * Math.sqrt(1 - c * c), p[1] + d[1] * p[3] * Math.sqrt(1 - c * c), p[2] + d[2] * p[3] * Math.sqrt(1 - c * c), p[3] * c]); return s ? o : o.reverse(); };
  all.push(...cap(pts[0], pts[1], false), ...pts, ...cap(pts[n - 1], pts[n - 2], true));
  all.forEach((p, k) => {
    const a = all[Math.max(0, k - 1)], c = all[Math.min(all.length - 1, k + 1)], T = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], l = Math.hypot(...T) || 1, t = T.map((v) => v / l);
    const u0 = [0, t[2], -t[1]], ul = Math.hypot(...u0) || 1, u = u0.map((v) => v / ul), w = [t[1] * u[2] - t[2] * u[1], t[2] * u[0] - t[0] * u[2], t[0] * u[1] - t[1] * u[0]], sl = (c[3] - a[3]) / l;
    const ids = Array.from({ length: R + 1 }, (_, i) => { const g = (i / R) * Math.PI * 2, d = [0, 1, 2].map((q) => u[q] * Math.cos(g) + w[q] * Math.sin(g)); return b.v([p[0] + d[0] * p[3], p[1] + d[1] * p[3], p[2] + d[2] * p[3]], d.map((v, q) => v - t[q] * sl), part); });
    if (prev) for (let i = 0; i < R; i++) b.tri(prev[i], prev[i + 1], ids[i], ids[i], prev[i + 1], ids[i + 1]);
    prev = ids;
  });
}

/** A turned part about x: profile [[x, r], ...]. */
let fine = 1; // how finely the turned parts are cut: 1 for a pad's handle, less for the small ones on the table
function turned(b, prof, part, anchor, R0 = 20) {
  const R = Math.max(8, Math.round((R0 * fine) / 2) * 2);
  let prev = null;
  prof.forEach(([x, r], k) => {
    const same = (i) => i >= 0 && i < prof.length;
    const a = same(k - 1) ? prof[k - 1] : prof[k], c = same(k + 1) ? prof[k + 1] : prof[k];
    const seg = (p, q) => { const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [-(q[1] - p[1]) / l, (q[0] - p[0]) / l]; };
    const n1 = seg(a, prof[k]), n2 = seg(prof[k], c), flat = k > 0 && k < prof.length - 1 && n1[0] * n2[0] + n1[1] * n2[1] < 0.75;
    const ring = (n) => Array.from({ length: R + 1 }, (_, i) => { const t = (i / R) * Math.PI * 2; return b.v([x, r * Math.cos(t), r * Math.sin(t)], [n[0], n[1] * Math.cos(t), n[1] * Math.sin(t)], part, anchor); });
    const m = k === 0 ? n2 : k === prof.length - 1 ? n1 : [n1[0] + n2[0], n1[1] + n2[1]];
    const A = ring(flat ? n1 : m);
    if (prev) for (let i = 0; i < R; i++) b.tri(prev[i], A[i], prev[i + 1], prev[i + 1], A[i], A[i + 1]);
    prev = flat ? ring(n2) : A;
  });
}

/** lod 0: as drawn; 1: his reflection. */
export function buildMan(lod = 0) {
  const b = bag(), mm = (l) => l.map((s) => [s[0] / 1000, s[1] / 1000, s[2] / 1000, (s[3] || 0) / 1000, s[4], s[5]]);
  loft(b, mm([
    [-70, 9.6, 5.6, 0.3, P.FOOT], [-69.4, 11.6, 7.2, 0.3, P.FOOT], [-67.5, 12.7, 8.0, 0.3, P.FOOT], [-61, 12.5, 7.9, 0.2, P.FOOT], [-56, 11.4, 7.0, 0.1, P.FOOT, 0.12],
    [-52, 9.4, 5.7, 0, P.LEG, 0.3], [-47, 8.3, 5.2, 0, P.LEG, 0.42], [-40, 8.7, 5.8, -0.2, P.LEG, 0.45], [-34, 9.4, 6.4, -0.2, P.LEG, 0.45], [-28, 9.1, 6.2, 0.2, P.LEG, 0.45], [-22, 9.8, 7.0, 0.2, P.LEG, 0.42], [-17, 10.5, 7.8, 0, P.LEG, 0.35],
    [-17, 11.7, 9.0, 0, P.SHORTS, 0.18], [-12, 11.6, 9.9, 0, P.SHORTS, 0.1], [-7, 10.3, 10.6, 0, P.SHORTS],
    [-7, 10.6, 11.0, 0, P.SHIRT], [-3, 9.8, 11.5, 0, P.SHIRT], [3, 9.8, 11.6, 0, P.SHIRT], [9, 10.6, 11.1, 0, P.SHIRT], [15, 12.0, 9.8, 0, P.SHIRT], [19.5, 12.3, 8.3, 0, P.SHIRT], [22.6, 10.6, 6.8, 0, P.SHIRT], [24.6, 7.4, 5.4, 0, P.SHIRT], [25.6, 4.6, 4.4, 0, P.SHIRT],
  ]), lod ? 10 : 14);
  const HN = lod ? 5 : 6, hd = []; // the head: a ball a little deeper than wide
  for (let i = 0; i <= HN; i++) { const t = -1.02 + (i / HN) * (Math.PI / 2 + 1.02 - 0.12), c = Math.cos(t); hd.push([37.4 + 10.4 * Math.sin(t) + (i === HN ? 0.1 : 0), 9.0 * c, 9.7 * c, 0.3, P.HEAD]); }
  loft(b, mm([[24.8, 4.7, 4.7, 0, P.HEAD], [28.2, 4.7, 5.0, 0, P.HEAD], ...hd]), lod ? 10 : 12, 1);
  for (const s of [-1, 1]) limb(b, [[s * 10.6, 0, 18.6, 3.4], [s * 11.6, 0.4, 11, 2.9], [s * 11.9, 1.2, 3, 2.6], [s * 11.6, 3.2, -5, 2.2], [s * 11.2, 4.4, -9.5, 2.5]].map((p) => p.map((v) => v / 1000)), P.ARM, lod ? 5 : 6);
  // the bolt that clamps him to the rod, low in his back
  const c0 = b.v([0, -0.0126, 0.001], [0, -1, 0], P.BOLT), r1 = [], r2 = [];
  for (let i = 0; i < 6; i++) { const t = (i / 6) * Math.PI * 2, x = 0.0030 * Math.cos(t), z = 0.001 + 0.0030 * Math.sin(t); r1.push(b.v([x, -0.0126, z], [0, -1, 0], P.BOLT)); r2.push([b.v([x, -0.0126, z], [x, -0.001, z - 0.001], P.BOLT), b.v([x, -0.0108, z], [x, 0, z - 0.001], P.BOLT)]); }
  for (let i = 0; i < 6; i++) { const j = (i + 1) % 6; b.tri(c0, r1[i], r1[j], r2[i][0], r2[i][1], r2[j][0], r2[j][0], r2[i][1], r2[j][1]); }
  return b.done();
}

/** The same man in few triangles, for his shadow. */
export function buildManShadow() {
  const b = bag(), mm = (l) => l.map((s) => [s[0] / 1000, s[1] / 1000, s[2] / 1000, 0, 0]);
  loft(b, mm([[-70, 11.8, 7.4], [-60, 12.5, 7.9], [-50, 8.9, 5.6], [-17, 11.2, 8.4], [4, 13.6, 11.5], [19, 13.4, 9], [26.5, 4.9, 5], [33, 8.6, 9], [41, 8.8, 9.4], [47.4, 3.4, 3.6]]), 6, 0.9);
  return b.done();
}

/** A handle from x = 0 out to HANDLE_L, in each scene's shape. `anchor` moves it to the rod's end. */
function handle(b, look, anchor) {
  const L = HANDLE_L, R = HANDLE_R;
  if (look === 1) { // turned wood: a brass ferrule, a waist, a round end
    turned(b, [[-0.002, 0.0085], [-0.002, 0.0118], [0.009, 0.0122], [0.009, 0.0085]], P.COLLAR, anchor, 28);
    turned(b, [[0.009, 0.0110], [0.012, 0.0126], [0.020, 0.0132], [0.030, 0.0126], [0.045, 0.0138], [0.062, 0.0158], [0.078, R], [0.090, 0.0162], [0.099, 0.0136], [0.1035, 0.0086], [L, 0.0001]], P.GRIP, anchor, 28);
  } else if (look === 2) { // black glass with rings of light let into it
    turned(b, [[-0.001, 0.0085], [-0.001, 0.0125], [0.007, 0.0135], [0.007, 0.0085]], P.COLLAR, anchor, 28);
    turned(b, [[0.007, 0.0130], [0.012, 0.0150], [0.030, 0.0156], [0.070, 0.0162], [0.094, R], [0.101, 0.0148], [0.1045, 0.0100], [L, 0.0001]], P.GRIP, anchor, 28);
  } else { // a black rubber grip: eight flats, a lip at each end, ribs between
    turned(b, [[-0.002, 0.0085], [-0.002, 0.0112], [0.006, 0.0118], [0.006, 0.0085]], P.COLLAR, anchor, 28);
    const pr = [[0.006, 0.0120], [0.007, 0.0160], [0.010, 0.0172], [0.015, 0.0168], [0.018, 0.0152]];
    for (let i = 0; i < 9; i++) { const x = 0.0205 + i * 0.0078; pr.push([x, 0.0149], [x + 0.0016, 0.0157], [x + 0.0052, 0.0157], [x + 0.0066, 0.0149]); }
    pr.push([0.092, 0.0154], [0.095, 0.0168], [0.101, 0.0168], [0.104, 0.0152], [L, 0.0120], [L + 0.0002, 0.0001]);
    turned(b, pr, P.GRIP, anchor, 32);
  }
}

/** One rod: tube, both bumpers, handle, and the two bearings in the walls. */
export function buildRod(look) {
  fine = 0.6; const b = bag(), r = TABLE.ROD_R;
  // the tube's two halves: from the middle to each end's anchor
  const tube = (s, anchor) => {
    let prev = null; const R = 12;
    for (const [x, a, q] of [[0, 0, r], [0, anchor, r]]) { const ids = Array.from({ length: R + 1 }, (_, i) => { const t = (i / R) * Math.PI * 2; return b.v([x, q * Math.cos(t), q * Math.sin(t)], [0, Math.cos(t), Math.sin(t)], P.CHROME, a); }); if (prev) for (let i = 0; i < R; i++) { if (s > 0) b.tri(prev[i], ids[i], prev[i + 1], prev[i + 1], ids[i], ids[i + 1]); else b.tri(prev[i], prev[i + 1], ids[i], ids[i], prev[i + 1], ids[i + 1]); } prev = ids; }
  };
  tube(-1, 1); tube(1, 2);
  turned(b, [[-0.004, 0.0001], [-0.0036, 0.007], [-0.001, 0.0098], [0.010, 0.0098], [0.011, 0.0080]], P.RUBBER, 1, 18); // a cap on the plain end
  const bump = (a, s) => turned(b, (s > 0 ? [[-0.018, 0.008], [-0.018, 0.0125], [-0.0165, 0.0140], [-0.0060, 0.0140], [-0.0050, 0.0122], [-0.0038, 0.0122], [-0.0028, 0.0140], [-0.0012, 0.0140], [0, 0.0125], [0, 0.008]] : [[0, 0.008], [0, 0.0125], [0.0012, 0.0140], [0.0028, 0.0140], [0.0038, 0.0122], [0.0050, 0.0122], [0.0060, 0.0140], [0.0165, 0.0140], [0.018, 0.0125], [0.018, 0.008]]), P.RUBBER, a, 20);
  bump(3, 1); bump(4, -1);
  const w = TABLE.RAIL;
  turned(b, [[-w - 0.0045, 0.0085], [-w - 0.0045, 0.0165], [-w - 0.0030, 0.0180], [-w, 0.0180]], P.BEARING, 5, 22); turned(b, [[0, 0.0180], [0.0018, 0.0180], [0.0030, 0.0166], [0.0030, 0.0085]], P.BEARING, 5, 22);
  turned(b, [[-0.0030, 0.0085], [-0.0030, 0.0166], [-0.0018, 0.0180], [0, 0.0180]], P.BEARING, 6, 22); turned(b, [[w, 0.0180], [w + 0.0030, 0.0180], [w + 0.0045, 0.0165], [w + 0.0045, 0.0085]], P.BEARING, 6, 22);
  fine = 0.45; handle(b, look, 2);
  fine = 1;
  return b.done();
}

/** What of a rod throws a shadow on the playfield, in few triangles: tube and bumpers. */
export function buildRodShadow() {
  const b = bag(), r = TABLE.ROD_R;
  const tube = (list) => { let prev = null; for (const [x, a, q] of list) { const ids = Array.from({ length: 8 }, (_, i) => { const t = (i / 8) * Math.PI * 2; return b.v([x, q * Math.cos(t), q * Math.sin(t)], [0, Math.cos(t), Math.sin(t)], 0, a); }); if (prev) for (let i = 0; i < 8; i++) { const j = (i + 1) % 8; b.tri(prev[i], ids[i], prev[j], prev[j], ids[i], ids[j]); } prev = ids; } };
  tube([[0, 1, r], [0, 2, r]]); tube([[-0.018, 3, 0.014], [0, 3, 0.014]]); tube([[0, 4, 0.014], [0.018, 4, 0.014]]);
  return b.done();
}

/** A pad's handle: the handle and a length of its rod, the rod running off to -x (as long as anchor 1 says). */
export function buildPadHandle(look) {
  const b = bag(); let prev = null; const R = 24, r = TABLE.ROD_R;
  for (const a of [1, 0]) { const ids = Array.from({ length: R + 1 }, (_, i) => { const t = (i / R) * Math.PI * 2; return b.v([0, r * Math.cos(t), r * Math.sin(t)], [0, Math.cos(t), Math.sin(t)], P.CHROME, a); }); if (prev) for (let i = 0; i < R; i++) b.tri(prev[i], ids[i], prev[i + 1], prev[i + 1], ids[i], ids[i + 1]); prev = ids; }
  handle(b, look, 0);
  turned(b, [[0, 0.0085], [0, 0.0150], [0.0030, 0.0166], [0.0050, 0.0166], [0.0062, 0.0150], [0.0062, 0.0085]], P.BEARING, 1, 24); // where the rod comes through the well's wall
  return b.done();
}

/** A scorer's bead, its hole along x, a unit wide. */
export function buildBead() {
  const b = bag(), prof = [];
  for (let i = 0; i <= 10; i++) { const t = -1.22 + (2.44 * i) / 10; prof.push([0.5 * (Math.sin(t) / Math.sin(1.22)), 0.30 + 0.36 * Math.cos(t)]); }
  turned(b, [[-0.5, 0.12], ...prof, [0.5, 0.12]], 0, 0, 22);
  return b.done();
}
