// Air Hockey, the 3D mallets: what each style is. A mallet is a solid of revolution, so a style is one
// outline (radius against height) with a material on each stretch of it. This file turns an outline
// into the two small textures the shader reads (mallet-glsl.js):
//   field   distance to the surface, the surface's own normal, and where along the outline it is
//   strip   everything that depends only on where along the outline: colour, gloss, how much sky and
//           how much lit table it sees, how thin the wall is, how exposed the edge is
// Units: the mallet's radius is 1, the table is z = 0. No canvas and no GPU in here.

export const MALLET_STYLES = ['Today', 'Classic', 'Tournament', 'Clear', 'Two-tone'];

/** Materials' kinds, as the shader knows them. */
export const KIND = { plastic: 0, metal: 1, felt: 2, wood: 3, rubber: 4 };

const lin1 = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const lin = (hex) => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255].map((v) => lin1(v / 255)); };
const mix = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// Colours: [host, guest]. Arcade is the table's own orange and blue, new; Retro brick and teal, aged.
const NEW = ['#e2460a', '#0a50bd'], AGED = ['#a8431b', '#175f77'];
const plastic = (c, rough, o = {}) => ({ kind: 'plastic', color: c, rough, metal: 0, ...o });
const FELT_NEW = { kind: 'felt', color: ['#6d7076', '#6d7076'], rough: 1, metal: 0 };
const FELT_OLD = { kind: 'felt', color: ['#cdbf9f', '#cdbf9f'], rough: 1, metal: 0 };

// Every outline starts on the axis at the top and goes down and out to the foot, then back under to
// the axis: [radius, height, corner rounding, material from here on].
// The foot: the body stops a hair inside radius 1 and the felt ring under it is radius 1 exactly.
const foot = (z, m = 'body') => [[0.982, z, 0.014, m], [0.945, z - 0.004, 0.003, 'felt'], [1, z - 0.014, 0.012, 'felt'], [1, 0, 0.006, 'felt'], [0, 0, 0, 'felt']];

const SHAPES = {
  // One moulding: wide flange, deep dish, tall stem with a round top.
  classic: [
    [0, 1.175, 0, 'body'], [0.405, 1.155, 0.235, 'body'], [0.315, 0.66, 0.42, 'body'], [0.385, 0.15, 0.17, 'body'],
    [0.765, 0.115, 0.13, 'body'], [0.835, 0.43, 0.05, 'body'], [0.925, 0.425, 0.045, 'body'], ...foot(0.072),
  ],
  // Low and wide: thick wall with a turned line on top, broad flat grip with a thumb dimple, finger groove round it.
  tournament: [
    [0, 0.695, 0, 'body'], [0.17, 0.702, 0.25, 'body'], [0.3, 0.755, 0.12, 'body'], [0.485, 0.755, 0.05, 'body'],
    [0.435, 0.5, 0.12, 'body'], [0.475, 0.13, 0.07, 'body'], [0.68, 0.115, 0.07, 'body'], [0.71, 0.45, 0.04, 'body'],
    [0.79, 0.45, 0.006, 'body'], [0.802, 0.432, 0.006, 'body'], [0.82, 0.432, 0.006, 'body'], [0.832, 0.45, 0.006, 'body'],
    [0.925, 0.445, 0.055, 'body'], [0.975, 0.24, 0.12, 'body'], ...foot(0.072),
  ],
  // The old "sombrero": a flat grip, a sloping brim with moulded ridges, a turned-up edge.
  sombrero: [
    [0, 0.83, 0, 'body'], [0.385, 0.835, 0.055, 'body'], [0.36, 0.6, 0.14, 'body'], [0.41, 0.385, 0.09, 'body'],
    ...[0.5, 0.585, 0.67, 0.755].flatMap((r) => { const z = mix(0.365, 0.2, (r - 0.45) / 0.4); return [[r - 0.02, z, 0.014, 'body'], [r, z + 0.032, 0.013, 'body'], [r + 0.022, z - 0.008, 0.014, 'body']]; }),
    [0.855, 0.165, 0.05, 'body'], [0.885, 0.32, 0.04, 'body'], [0.955, 0.315, 0.034, 'body'], ...foot(0.078),
  ],
  // Cast acrylic, chunky so the light has something to bend in.
  clear: [
    [0, 1.075, 0, 'body'], [0.415, 1.045, 0.26, 'body'], [0.32, 0.62, 0.36, 'body'], [0.4, 0.17, 0.15, 'body'],
    [0.735, 0.135, 0.11, 'body'], [0.79, 0.42, 0.045, 'body'], [0.93, 0.415, 0.06, 'body'], [0.982, 0.045, 0.012, 'body'],
    [0.955, 0.04, 0.003, 'felt'], [1, 0.034, 0.01, 'felt'], [1, 0, 0.006, 'felt'], [0.905, 0, 0.004, 'felt'], [0.9, 0.036, 0.003, 'body'], [0, 0.036, 0, 'body'],
  ],
  // A ball on a short neck: how the 1970s did it in resin.
  clearball: [
    [0, 1.12, 0, 'body'], [0.41, 1.12, 0.4, 'body'], [0.41, 0.42, 0.33, 'body'], [0.24, 0.42, 0.1, 'body'], [0.27, 0.2, 0.13, 'body'],
    [0.735, 0.15, 0.13, 'body'], [0.8, 0.37, 0.06, 'body'], [0.92, 0.365, 0.075, 'body'], [0.982, 0.05, 0.02, 'body'],
    [0.955, 0.045, 0.003, 'felt'], [1, 0.038, 0.012, 'felt'], [1, 0, 0.006, 'felt'], [0.905, 0, 0.004, 'felt'], [0.9, 0.04, 0.003, 'body'], [0, 0.04, 0, 'body'],
  ],
  // Coloured body, black rubber band round the rim, a spun aluminium cap let into the grip.
  capped: [
    [0, 1.072, 0, 'cap'], [0.29, 1.09, 0.1, 'cap'], [0.345, 1.09, 0.01, 'cap'], [0.375, 1.06, 0.012, 'cap'], [0.375, 0.99, 0.006, 'cap'],
    [0.352, 0.985, 0.004, 'seam'], [0.352, 0.965, 0.004, 'seam'], [0.41, 0.955, 0.028, 'body'], [0.32, 0.58, 0.36, 'body'], [0.39, 0.15, 0.16, 'body'],
    [0.755, 0.115, 0.12, 'body'], [0.79, 0.41, 0.028, 'body'], [0.85, 0.41, 0.012, 'body'], [0.854, 0.385, 0.004, 'seam'], [0.868, 0.385, 0.004, 'band'],
    [0.878, 0.395, 0.02, 'band'], [0.955, 0.385, 0.05, 'band'], [0.992, 0.25, 0.09, 'band'], [0.992, 0.12, 0.05, 'band'], [0.955, 0.115, 0.004, 'body'], ...foot(0.072),
  ],
  // A turned hardwood handle, a brass collar, a coloured base on thick felt.
  turned: [
    [0, 1.23, 0, 'wood'], [0.385, 1.2, 0.29, 'wood'], [0.375, 0.86, 0.16, 'wood'], [0.235, 0.62, 0.12, 'wood'], [0.29, 0.44, 0.06, 'wood'],
    [0.3, 0.41, 0.004, 'brass'], [0.44, 0.4, 0.02, 'brass'], [0.475, 0.36, 0.02, 'brass'], [0.475, 0.3, 0.006, 'brass'], [0.5, 0.295, 0.01, 'body'],
    [0.755, 0.205, 0.12, 'body'], [0.815, 0.35, 0.05, 'body'], [0.93, 0.345, 0.055, 'body'], [0.975, 0.13, 0.03, 'body'],
    [0.95, 0.122, 0.004, 'felt'], [1, 0.108, 0.022, 'felt'], [1, 0, 0.012, 'felt'], [0, 0, 0, 'felt'],
  ],
};

// line: how strong the mould's parting line is. scuff, dust, wear: 0..1. scratch: fine
// scratches. lathe: turning marks. absorb, cloud (clear styles): what a radius of plastic takes out of the light.
const STYLES = {
  arcade: [
    { shape: 'classic', mats: { body: plastic(NEW, 0.16), felt: FELT_NEW }, line: 0.6, scuff: 0.1, dust: 0, wear: 0.05, scratch: 0.5, thin: 1 },
    { shape: 'tournament', mats: { body: plastic(NEW, 0.27), felt: FELT_NEW }, line: 0, scuff: 0.12, dust: 0, wear: 0.06, scratch: 0.55, thin: 0.25, lathe: 0.5 },
    { shape: 'clear', clear: true, mats: { body: plastic(NEW, 0.07), felt: { ...FELT_NEW, color: ['#d8d9da', '#d8d9da'] } }, line: 0, scuff: 0.05, dust: 0, wear: 0, scratch: 0.3, thin: 0,
      absorb: [[0.05, 2.6, 6.5], [5, 1.3, 0.07]], cloud: 0.09 },
    { shape: 'capped', mats: { body: plastic(NEW, 0.15), felt: FELT_NEW, band: { kind: 'rubber', color: ['#17181a', '#17181a'], rough: 0.46, metal: 0 }, seam: { kind: 'rubber', color: ['#060607', '#060607'], rough: 0.8, metal: 0 },
      cap: { kind: 'metal', color: ['#d3d6da', '#d3d6da'], rough: 0.26, metal: 1 } }, line: 0, scuff: 0.08, dust: 0, wear: 0.05, scratch: 0.45, thin: 0.6 },
  ],
  retro: [
    { shape: 'classic', mats: { body: plastic(AGED, 0.28), felt: FELT_OLD }, line: 1, scuff: 0.8, dust: 0.75, wear: 0.65, scratch: 1, thin: 0.5 },
    { shape: 'sombrero', mats: { body: plastic(AGED, 0.31), felt: FELT_OLD }, line: 0.6, scuff: 0.7, dust: 0.7, wear: 0.7, scratch: 0.9, thin: 0.35 },
    { shape: 'clearball', clear: true, mats: { body: plastic(AGED, 0.16), felt: FELT_OLD }, line: 0, scuff: 0.6, dust: 0.3, wear: 0.4, scratch: 1, thin: 0,
      absorb: [[0.3, 2.1, 5.2], [3.4, 1.08, 0.4]], cloud: 0.2 },
    { shape: 'turned', mats: { body: plastic(AGED, 0.3), felt: FELT_OLD, wood: { kind: 'wood', color: ['#87552c', '#87552c'], rough: 0.2, metal: 0 },
      paint: plastic(['#b23f14', '#11627d'], 0.22), cream: plastic(['#e2d2a8', '#e2d2a8'], 0.24), brass: { kind: 'metal', color: ['#c99a3f', '#c99a3f'], rough: 0.24, metal: 1 } },
      over: (r, z) => (z < 0.85 || r < 0.2 ? '' : (r > 0.272 && r < 0.284) || (r > 0.35 && r < 0.361) ? 'cream' : r > 0.284 && r < 0.35 ? 'paint' : ''),
      line: 0, scuff: 0.55, dust: 0.6, wear: 0.6, scratch: 0.8, thin: 0.2 },
  ],
};
/** The definition of style n (1..4) for a table ('arcade' | 'retro'). */
export const styleOf = (table, n) => STYLES[table][n - 1];

// ---------------------------------------------------------------------------------------------
// The outline as a fine chain of points with true normals

function trace(shape) {
  const C = SHAPES[shape], pts = [];
  const add = (r, z, nr, nz, m) => {
    const p = pts[pts.length - 1];
    if (p && Math.hypot(p.r - r, p.z - z) < 1e-5) { p.nr = nr; p.nz = nz; p.m = m; return; }
    pts.push({ r, z, nr, nz, m, s: p ? p.s + Math.hypot(p.r - r, p.z - z) : 0 });
  };
  const n = C.length, dir = (i) => { const dx = C[i + 1][0] - C[i][0], dz = C[i + 1][1] - C[i][1], l = Math.hypot(dx, dz) || 1; return [dx / l, dz / l, l]; };
  const cut = C.map(() => 0);   // how much of each side a rounded corner takes
  for (let i = 1; i < n - 1; i++) {
    const a = dir(i - 1), b = dir(i), turn = Math.acos(clamp(a[0] * b[0] + a[1] * b[1], -1, 1));
    cut[i] = turn < 0.01 ? 0 : Math.min(C[i][2] * Math.tan(turn / 2), a[2] * (i === 1 ? 0.96 : 0.49), b[2] * 0.49);
  }
  const line = (x0, z0, x1, z1, nr, nz, m) => { const l = Math.hypot(x1 - x0, z1 - z0), k = Math.max(1, Math.ceil(l / 0.02)); for (let j = 0; j <= k; j++) add(mix(x0, x1, j / k), mix(z0, z1, j / k), nr, nz, m); };
  for (let i = 0; i < n - 1; i++) {
    const [dx, dz] = dir(i), a = C[i], b = C[i + 1], nr = -dz, nz = dx;   // going outwards along the top, out of the solid is up
    line(a[0] + dx * cut[i], a[1] + dz * cut[i], b[0] - dx * cut[i + 1], b[1] - dz * cut[i + 1], nr, nz, a[3]);
    if (i + 1 < n - 1 && cut[i + 1] > 0) {
      const [ex, ez] = dir(i + 1), c = cut[i + 1], k = 14;
      const p0 = [b[0] - dx * c, b[1] - dz * c], p2 = [b[0] + ex * c, b[1] + ez * c];
      const turn = Math.atan2(dx * ez - dz * ex, dx * ex + dz * ez), R = c / Math.tan(Math.abs(turn) / 2), sg = Math.sign(turn);
      const ox = p0[0] - dz * R * sg, oz = p0[1] + dx * R * sg, a0 = Math.atan2(p0[1] - oz, p0[0] - ox);
      for (let j = 1; j < k; j++) {
        const t = a0 + (turn * j) / k, x = Math.cos(t), z = Math.sin(t);
        add(ox + x * R, oz + z * R, -x * sg, -z * sg, j < k / 2 ? a[3] : b[3]);
      }
      add(p2[0], p2[1], -ez, ex, b[3]);
    }
  }
  return pts;
}

// ---------------------------------------------------------------------------------------------
// The field

export const FIELD = { w: 224, h: 256, r1: 1.12, z0: -0.03, z1: 1.27 };

function buildField(pts) {
  const { w, h, r1, z0, z1 } = FIELD, n = pts.length - 1, total = pts[n].s;
  const out = new Float32Array(w * h * 4);
  // for each block of cells, the stretches of outline that can be nearest to any of them
  const B = 8, near = [], diag = Math.hypot((r1 / w) * B, ((z1 - z0) / h) * B);
  const dist2 = (i, x, z) => {
    const a = pts[i], b = pts[i + 1], ex = b.r - a.r, ez = b.z - a.z, t = clamp(((x - a.r) * ex + (z - a.z) * ez) / (ex * ex + ez * ez || 1), 0, 1);
    return (x - a.r - ex * t) ** 2 + (z - a.z - ez * t) ** 2;
  };
  for (let y = 0; y < h; y += B) for (let x = 0; x < w; x += B) {
    const cx = ((x + B / 2) / w) * r1, cz = z0 + ((y + B / 2) / h) * (z1 - z0), d = new Float32Array(n);
    let m = 1e9;
    for (let i = 0; i < n; i++) { d[i] = Math.sqrt(dist2(i, cx, cz)); if (d[i] < m) m = d[i]; }
    const l = [];
    for (let i = 0; i < n; i++) if (d[i] <= m + diag) l.push(i);
    near.push(l);
  }
  const bw = Math.ceil(w / B);
  for (let y = 0; y < h; y++) {
    const z = z0 + ((y + 0.5) / h) * (z1 - z0), cross = [];   // where this row passes through the outline
    for (let i = 0; i < n; i++) { const a = pts[i], b = pts[i + 1]; if ((a.z > z) !== (b.z > z)) cross.push(a.r + ((z - a.z) / (b.z - a.z)) * (b.r - a.r)); }
    for (let x = 0; x < w; x++) {
      const r = ((x + 0.5) / w) * r1, l = near[((y / B) | 0) * bw + ((x / B) | 0)];
      let m = 1e9, at = 0;
      for (const i of l) { const q = dist2(i, r, z); if (q < m) { m = q; at = i; } }
      let c = 0;
      for (const q of cross) if (q > r) c++;
      const a = pts[at], b = pts[at + 1], ex = b.r - a.r, ez = b.z - a.z, t = clamp(((r - a.r) * ex + (z - a.z) * ez) / (ex * ex + ez * ez || 1), 0, 1);
      const nr = mix(a.nr, b.nr, t), nz = mix(a.nz, b.nz, t), k = Math.hypot(nr, nz) || 1, o = (y * w + x) * 4;
      out[o] = Math.sqrt(m) * (c & 1 ? -1 : 1); out[o + 1] = nr / k; out[o + 2] = nz / k; out[o + 3] = mix(a.s, b.s, t) / total;
    }
  }
  return out;
}

function sampler(f) {
  const { w, h, r1, z0, z1 } = FIELD;
  return (r, z) => {
    const x = clamp((r / r1) * w - 0.5, 0, w - 1.001), y = clamp(((z - z0) / (z1 - z0)) * h - 0.5, 0, h - 1.001), i = x | 0, j = y | 0, u = x - i, v = y - j, o = (j * w + i) * 4;
    return (f[o] * (1 - u) + f[o + 4] * u) * (1 - v) + (f[o + w * 4] * (1 - u) + f[o + w * 4 + 4] * u) * v + Math.max(0, r - r1) + Math.max(0, z - z1);
  };
}

// ---------------------------------------------------------------------------------------------
// The strip

export const STRIP = { w: 1024, rows: 6, reach: 3 };   // rows: 2 for each player, 1 shared, 1 the table round the foot
const DIRS = (() => {   // 64 directions, thicker toward the pole, as a matte surface gathers light
  const l = [];
  for (let i = 0; i < 64; i++) { const u = (i + 0.5) / 64, a = i * 2.39996323, s = Math.sqrt(u); l.push([Math.cos(a) * s, Math.sin(a) * s, Math.sqrt(1 - u)]); }
  return l;
})();

function buildStrip(def, pts, sd) {
  const { w, rows, reach } = STRIP, total = pts[pts.length - 1].s, out = new Float32Array(w * rows * 4);
  // sky and table seen from (r, z), facing (nr, nz)
  const gather = (r, z, nr, nz) => {
    let sky = 0, gnd = 0;
    for (const [a, b, c] of DIRS) {
      const dx = nr * c - nz * a, dy = b, dz = nz * c + nr * a;
      let t = 0.02, hit = false;
      for (let i = 0; i < 26 && t < 2.2; i++) {
        const x = r + nr * 0.01 + dx * t, y = dy * t, zz = z + nz * 0.01 + dz * t;
        if (zz <= 0) { hit = null; break; }
        const d = sd(Math.hypot(x, y), zz);
        if (d < 0.004) { hit = true; break; }
        t += Math.max(d, 0.012);
      }
      if (hit === null || (!hit && dz < 0)) { const g = t >= 2.2 ? 1 : clamp((Math.hypot(r + dx * t, dy * t) - 0.9) * 1.6, 0.05, 1); gnd += g; } else if (!hit) sky++;
    }
    return [sky / DIRS.length, gnd / DIRS.length];
  };
  let i = 0, last = null;
  for (let x = 0; x < w; x++) {
    const s = ((x + 0.5) / w) * total;
    while (i < pts.length - 2 && pts[i + 1].s < s) i++;
    const a = pts[i], b = pts[i + 1], t = clamp((s - a.s) / (b.s - a.s || 1), 0, 1), r = mix(a.r, b.r, t), z = mix(a.z, b.z, t);
    let nr = mix(a.nr, b.nr, t), nz = mix(a.nz, b.nz, t);
    const k = Math.hypot(nr, nz) || 1; nr /= k; nz /= k;
    if (x % 6 === 0 || !last) {
      const g = gather(r, z, nr, nz);
      let th = 0.03; while (th < 0.4 && sd(r - nr * th, z - nz * th) < 0) th += 0.015;             // the wall behind this point
      // how sharply the outline turns outwards here: edges that hands and pucks rub
      let j0 = i, j1 = i + 1;
      while (j0 > 0 && s - pts[j0].s < 0.035) j0--;
      while (j1 < pts.length - 1 && pts[j1].s - s < 0.035) j1++;
      const turn = Math.atan2(pts[j0].nz * pts[j1].nr - pts[j0].nr * pts[j1].nz, pts[j0].nr * pts[j1].nr + pts[j0].nz * pts[j1].nz);
      const v = [...g, th, clamp(turn / 1.2, 0, 1)];
      if (last) for (let j = last.x + 1; j < x; j++) for (let q = 0; q < 4; q++) set2(j, q, mix(last.v[q], v[q], (j - last.x) / (x - last.x)));
      for (let q = 0; q < 4; q++) set2(x, q, v[q]);
      last = { x, v };
    } else for (let q = 0; q < 4; q++) set2(x, q, last.v[q]);
    const mid = def.over && a.m === 'wood' ? def.over(r, z) : '', m = def.mats[mid || a.m];
    for (let side = 0; side < 2; side++) {
      const o = (side * 2 * w + x) * 4, c = lin(m.color[side]);
      out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = m.rough;
      const p = o + w * 4;
      out[p] = KIND[m.kind]; out[p + 1] = m.metal;
    }
  }
  function set2(x, q, v) { out[(4 * w + x) * 4 + q] = v; }
  // the table round the foot: how much of the room it still sees, out to `reach` radii
  for (let x = 0; x < w; x++) {
    if (x % 16) continue;
    const r = ((x + 0.5) / w) * reach, v = r < 1 ? 0.12 : gather(r, 0.004, 0, 1)[0];
    for (let j = 0; j < 16; j++) out[(5 * w + x + j) * 4] = v;
  }
  for (let x = 0; x < w; x++) { const j = x - (x % 16), j1 = Math.min(w - 16, j + 16); out[(5 * w + x) * 4 + 1] = mix(out[(5 * w + j) * 4], out[(5 * w + j1) * 4], (x % 16) / 16); }
  return out;
}

const cache = new Map();
/** Everything the GPU needs for one style on one table. Built once (about 40 ms), then kept. */
export function buildStyle(table, n) {
  const key = table + n;
  let e = cache.get(key);
  if (e) return e;
  const def = styleOf(table, n), pts = trace(def.shape), field = buildField(pts), sd = sampler(field);
  let top = 0, topR = 0;
  for (const p of pts) top = Math.max(top, p.z);
  for (const p of pts) if (p.z > top * 0.75) topR = Math.max(topR, p.r);
  e = { key, def, pts, field, strip: buildStrip(def, pts, sd), top, topR, length: pts[pts.length - 1].s, sd };
  cache.set(key, e);
  return e;
}
