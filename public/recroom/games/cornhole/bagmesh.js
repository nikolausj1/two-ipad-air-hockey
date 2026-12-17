// Cornhole: a bag's 4 x 4 particles (sim.js) turned into a plump cloth pillow of corn.
// See docs/rec-room/CONTRACT-cornhole.md sections 4 and 9.2.
//
// The particles are the bag's middle sheet. A Catmull-Rom surface runs through them (carried half
// a spacing past the outer row, out to the seam, by straight extrapolation), and the cloth sits on
// either side of it: the top is the middle sheet pushed out along its normal by the bag's half
// thickness, the bottom the same pushed the other way. The thickness is full in the middle and
// falls to almost nothing at the seam, faster at the corners, so the corners pinch into soft
// ears. Whichever face is lying downward is made fuller and flatter (the corn settles into it).
// A narrow rounded welt joins the two faces round the edge. Normals come from the finished
// surface, so a bag draped over the hole's lip shades as it bends.
//
// The mesher is pure maths on typed arrays: nothing is allocated after createBagMesher.

import { CLOTH, css } from './theme.js';
import { rng, hash2, canvas2d } from '../../gl/kit.js';

/** Thickness profile along one edge-distance (0 at the seam, 0.5 in the middle). */
function edgeRise(e) {
  const k = Math.min(1, e / 0.36);
  return 1 - Math.pow(1 - k, 2.1);
}

/** Catmull-Rom basis and its derivative at t. */
function cr(t, w, d) {
  const t2 = t * t, t3 = t2 * t;
  w[0] = (-t3 + 2 * t2 - t) / 2;
  w[1] = (3 * t3 - 5 * t2 + 2) / 2;
  w[2] = (-3 * t3 + 4 * t2 + t) / 2;
  w[3] = (t3 - t2) / 2;
  d[0] = (-3 * t2 + 4 * t - 1) / 2;
  d[1] = (9 * t2 - 10 * t) / 2;
  d[2] = (-9 * t2 + 8 * t + 1) / 2;
  d[3] = (3 * t2 - 2 * t) / 2;
}

/**
 * The weights over the n real points (index 0..n-1) of the extended point k, where points past
 * the ends are carried on in a straight line.
 */
function extWeights(k, n, out) {
  out.fill(0);
  if (k >= 0 && k <= n - 1) out[k] = 1;
  else if (k < 0) { out[0] = 1 - k; out[1] = k; }
  else { const e = k - (n - 1); out[n - 1] = 1 + e; out[n - 2] = -e; }
  return out;
}

/**
 * @param {object} geo yardGeometry(tuning): bagN, bagR, bagSide
 * @param {{ seg?: number, maxBags?: number }} opts seg: cells per face side (14 is smooth at the
 *   size a bag is drawn on an iPad)
 */
export function createBagMesher(geo, opts = {}) {
  const n = geo.bagN;
  const S = opts.seg || 14;
  const maxBags = opts.maxBags || 24;
  const G = S + 1; // samples per side
  const FACE = G * G;
  const RING = 4 * S; // seam loop
  const V = 2 * FACE + 3 * RING; // vertices per bag
  const I = 2 * S * S * 6 + 2 * RING * 6; // indices per bag
  const H = geo.bagR; // half thickness at the middle
  const HMIN = 0.0016; // half thickness at the seam
  const WELT = 0.0026; // how far the rounded seam stands out
  const SETTLE = 0.6 * H; // how far the seam sinks toward the ground on a bag lying flat

  // 1D weights over the n real points for each sample, and their derivatives (per grid unit).
  const W = new Float64Array(G * n);
  const D = new Float64Array(G * n);
  {
    const w = new Float64Array(4), d = new Float64Array(4), e = new Float64Array(n);
    for (let i = 0; i < G; i++) {
      const x = -0.5 + (n * i) / S; // -0.5 .. n - 0.5, the seam on each side
      let s = Math.floor(x); // -1 .. n - 1: the end segments run to extrapolated points
      if (s > n - 1) s = n - 1;
      if (s < -1) s = -1;
      cr(x - s, w, d);
      for (let q = 0; q < 4; q++) {
        extWeights(s - 1 + q, n, e);
        for (let k = 0; k < n; k++) {
          W[i * n + k] += w[q] * e[k];
          D[i * n + k] += d[q] * e[k];
        }
      }
    }
  }

  // The static thickness profile: f (domed top) and g (fuller, settled) per sample.
  const prof = new Float64Array(FACE);
  const profFull = new Float64Array(FACE);
  for (let j = 0; j < G; j++) {
    for (let i = 0; i < G; i++) {
      const a = i / S, b = j / S;
      const ea = Math.min(a, 1 - a), eb = Math.min(b, 1 - b);
      const r2 = ((a - 0.5) * (a - 0.5) + (b - 0.5) * (b - 0.5)) * 4;
      const f = edgeRise(ea) * edgeRise(eb) * (0.9 + 0.1 * (1 - Math.min(1, r2)));
      prof[j * G + i] = f;
      profFull[j * G + i] = Math.pow(f, 0.45);
    }
  }

  // The seam loop: grid sample (i, j) of each ring vertex, and its inward neighbour.
  const ringI = new Int32Array(RING), ringJ = new Int32Array(RING);
  {
    let k = 0;
    for (let i = 0; i < S; i++) { ringI[k] = i; ringJ[k++] = 0; }
    for (let j = 0; j < S; j++) { ringI[k] = S; ringJ[k++] = j; }
    for (let i = S; i > 0; i--) { ringI[k] = i; ringJ[k++] = S; }
    for (let j = S; j > 0; j--) { ringI[k] = 0; ringJ[k++] = j; }
  }

  // Static per-vertex data: uv (the face's 0..1) and extra (side: 0 top, 1 bottom, 2 seam; across
  // the seam 0..1).
  const uv1 = new Float32Array(V * 2);
  const ex1 = new Float32Array(V * 2);
  for (let side = 0; side < 2; side++) {
    for (let j = 0; j < G; j++) {
      for (let i = 0; i < G; i++) {
        const v = side * FACE + j * G + i;
        uv1[v * 2] = side ? 1 - i / S : i / S; // mirror the bottom so its pattern reads the same way
        uv1[v * 2 + 1] = j / S;
        ex1[v * 2] = side;
        ex1[v * 2 + 1] = 0;
      }
    }
  }
  for (let row = 0; row < 3; row++) {
    for (let k = 0; k < RING; k++) {
      const v = 2 * FACE + row * RING + k;
      uv1[v * 2] = ringI[k] / S;
      uv1[v * 2 + 1] = ringJ[k] / S;
      ex1[v * 2] = 2;
      ex1[v * 2 + 1] = row / 2;
    }
  }
  const idx1 = new Uint32Array(I);
  {
    let q = 0;
    for (let side = 0; side < 2; side++) {
      const base = side * FACE;
      for (let j = 0; j < S; j++) {
        for (let i = 0; i < S; i++) {
          const a = base + j * G + i, b = a + 1, c = a + G, d = c + 1;
          if (side === 0) { idx1[q++] = a; idx1[q++] = b; idx1[q++] = c; idx1[q++] = c; idx1[q++] = b; idx1[q++] = d; }
          else { idx1[q++] = a; idx1[q++] = c; idx1[q++] = b; idx1[q++] = c; idx1[q++] = d; idx1[q++] = b; }
        }
      }
    }
    for (let row = 0; row < 2; row++) {
      for (let k = 0; k < RING; k++) {
        const k2 = (k + 1) % RING;
        const a = 2 * FACE + row * RING + k, b = 2 * FACE + row * RING + k2;
        const c = a + RING, d = b + RING;
        idx1[q++] = a; idx1[q++] = c; idx1[q++] = b; idx1[q++] = b; idx1[q++] = c; idx1[q++] = d;
      }
    }
  }

  // Buffers for every slot.
  const positions = new Float32Array(maxBags * V * 3);
  const normals = new Float32Array(maxBags * V * 3);
  const uvs = new Float32Array(maxBags * V * 2);
  const extras = new Float32Array(maxBags * V * 2);
  const indices = new Uint32Array(maxBags * I);
  for (let s = 0; s < maxBags; s++) {
    uvs.set(uv1, s * V * 2);
    extras.set(ex1, s * V * 2);
    for (let k = 0; k < I; k++) indices[s * I + k] = idx1[k] + s * V;
  }

  // Scratch
  const R = new Float64Array(n * G * 3); // rows interpolated along a
  const RD = new Float64Array(n * G * 3); // and their a-derivative
  const M = new Float64Array(FACE * 3); // the middle sheet
  const NM = new Float64Array(FACE * 3); // its unit normal
  const T = new Float64Array(FACE * 3); // top surface (then bottom), for the normals

  /**
   * Fill slot `slot` from the particles `p` (x, y, z per particle, row by row).
   * @param {number} slot 0..maxBags-1
   * @param {ArrayLike<number>} p
   */
  function build(slot, p) {
    // rows along a
    for (let r = 0; r < n; r++) {
      for (let i = 0; i < G; i++) {
        let x = 0, y = 0, z = 0, dx = 0, dy = 0, dz = 0;
        for (let c = 0; c < n; c++) {
          const w = W[i * n + c], d = D[i * n + c];
          const o = (r * n + c) * 3;
          x += w * p[o]; y += w * p[o + 1]; z += w * p[o + 2];
          dx += d * p[o]; dy += d * p[o + 1]; dz += d * p[o + 2];
        }
        const o = (r * G + i) * 3;
        R[o] = x; R[o + 1] = y; R[o + 2] = z;
        RD[o] = dx; RD[o + 1] = dy; RD[o + 2] = dz;
      }
    }
    // then along b: the middle sheet and its normal
    for (let j = 0; j < G; j++) {
      for (let i = 0; i < G; i++) {
        let x = 0, y = 0, z = 0, ax = 0, ay = 0, az = 0, bx = 0, by = 0, bz = 0;
        for (let r = 0; r < n; r++) {
          const w = W[j * n + r], d = D[j * n + r];
          const o = (r * G + i) * 3;
          x += w * R[o]; y += w * R[o + 1]; z += w * R[o + 2];
          ax += w * RD[o]; ay += w * RD[o + 1]; az += w * RD[o + 2];
          bx += d * R[o]; by += d * R[o + 1]; bz += d * R[o + 2];
        }
        const o = (j * G + i) * 3;
        M[o] = x; M[o + 1] = y; M[o + 2] = z;
        let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
        const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        NM[o] = nx / l; NM[o + 1] = ny / l; NM[o + 2] = nz / l;
      }
    }
    // A bag lying flat settles: the corn slumps outward and the seam sinks toward the ground,
    // so the top domes up from a seam near the bottom (rather than a pillow seamed at mid-height).
    for (let k = 0; k < FACE; k++) {
      const o = k * 3;
      let w = NM[o + 2] * 1.6;
      w = w > 1 ? 1 : w < -1 ? -1 : w;
      const d = SETTLE * (1 - prof[k]) * w;
      M[o] -= NM[o] * d;
      M[o + 1] -= NM[o + 1] * d;
      M[o + 2] -= NM[o + 2] * d;
    }
    const base = slot * V;
    // the two faces
    for (let side = 0; side < 2; side++) {
      const sg = side ? -1 : 1;
      for (let k = 0; k < FACE; k++) {
        const o = k * 3;
        const nz = NM[o + 2] * sg; // this face's outward direction, z part
        // a face turned down carries the corn: fuller, flatter
        const down = nz < -0.25 ? Math.min(1, (-nz - 0.25) / 0.6) : 0;
        const f = prof[k] + (profFull[k] - prof[k]) * down * 0.85;
        const h = (HMIN + (H - HMIN) * f) * sg;
        T[o] = M[o] + NM[o] * h;
        T[o + 1] = M[o + 1] + NM[o + 1] * h;
        T[o + 2] = M[o + 2] + NM[o + 2] * h;
      }
      const vb = (base + side * FACE) * 3;
      for (let j = 0; j < G; j++) {
        for (let i = 0; i < G; i++) {
          const k = j * G + i;
          const o = k * 3;
          positions[vb + o] = T[o];
          positions[vb + o + 1] = T[o + 1];
          positions[vb + o + 2] = T[o + 2];
          // normal from the surface itself (central differences, one-sided at the seam)
          const i0 = i > 0 ? i - 1 : i, i1 = i < S ? i + 1 : i;
          const j0 = j > 0 ? j - 1 : j, j1 = j < S ? j + 1 : j;
          const pa = (j * G + i1) * 3, ma = (j * G + i0) * 3, pb = (j1 * G + i) * 3, mb = (j0 * G + i) * 3;
          const ax = T[pa] - T[ma], ay = T[pa + 1] - T[ma + 1], az = T[pa + 2] - T[ma + 2];
          const bx = T[pb] - T[mb], by = T[pb + 1] - T[mb + 1], bz = T[pb + 2] - T[mb + 2];
          let nx = (ay * bz - az * by) * sg, ny = (az * bx - ax * bz) * sg, nz = (ax * by - ay * bx) * sg;
          const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
          normals[vb + o] = nx / l;
          normals[vb + o + 1] = ny / l;
          normals[vb + o + 2] = nz / l;
        }
      }
    }
    // the welt round the edge: top edge, standing out, bottom edge
    const tb = base * 3, bb = (base + FACE) * 3, rb = (base + 2 * FACE) * 3;
    for (let k = 0; k < RING; k++) {
      const i = ringI[k], j = ringJ[k];
      const g = j * G + i;
      const ii = i === 0 ? 1 : i === S ? S - 1 : i;
      const jj = j === 0 ? 1 : j === S ? S - 1 : j;
      const gi = jj * G + ii;
      // outward in the sheet: away from the inward neighbour, square to the normal
      const o = g * 3, oi = gi * 3;
      let ox = M[o] - M[oi], oy = M[o + 1] - M[oi + 1], oz = M[o + 2] - M[oi + 2];
      const dn = ox * NM[o] + oy * NM[o + 1] + oz * NM[o + 2];
      ox -= dn * NM[o]; oy -= dn * NM[o + 1]; oz -= dn * NM[o + 2];
      const ol = Math.sqrt(ox * ox + oy * oy + oz * oz) || 1;
      ox /= ol; oy /= ol; oz /= ol;
      for (let row = 0; row < 3; row++) {
        const v = (row * RING + k) * 3;
        let px, py, pz, nx, ny, nz;
        if (row === 1) {
          px = (positions[tb + o] + positions[bb + o]) / 2 + ox * WELT;
          py = (positions[tb + o + 1] + positions[bb + o + 1]) / 2 + oy * WELT;
          pz = (positions[tb + o + 2] + positions[bb + o + 2]) / 2 + oz * WELT;
          nx = ox; ny = oy; nz = oz;
        } else {
          const src = row === 0 ? tb : bb;
          const sg = row === 0 ? 1 : -1;
          px = positions[src + o]; py = positions[src + o + 1]; pz = positions[src + o + 2];
          nx = ox + NM[o] * sg * 0.8; ny = oy + NM[o + 1] * sg * 0.8; nz = oz + NM[o + 2] * sg * 0.8;
          const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
          nx /= l; ny /= l; nz /= l;
        }
        positions[rb + v] = px; positions[rb + v + 1] = py; positions[rb + v + 2] = pz;
        normals[rb + v] = nx; normals[rb + v + 1] = ny; normals[rb + v + 2] = nz;
      }
    }
  }

  return { V, I, S, maxBags, positions, normals, uvs, extras, indices, build };
}

/**
 * A bag lying in a simple pose, written into `out` (Float64Array or Float32Array of 3 N):
 * centred at (x, y, z) (z: the middle sheet's height), turned by `yaw` (radians, the rows' axis
 * from +x), tipped by `tilt` (radians about the rows' axis), with `droop` metres of sag at the
 * corners relative to the middle (a held bag hangs off the fingers; a bag lying on another drapes)
 * and a little seeded unevenness so a row of bags is not a row of tiles.
 */
export function poseBag(out, geo, x, y, z, yaw = 0, tilt = 0, droop = 0, seed = 0) {
  const n = geo.bagN;
  const sp = geo.bagSide / n;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const half = ((n - 1) * sp) / 2;
  for (let r = 0; r < n; r++) {
    for (let k = 0; k < n; k++) {
      const u = (k - (n - 1) / 2) * sp; // along the row
      const v = (r - (n - 1) / 2) * sp; // across the rows
      const rr = (u * u + v * v) / (2 * half * half);
      // a deterministic wobble per particle
      let h = Math.imul((seed + 1) * 2654435761, r * 31 + k + 7) >>> 0;
      h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
      const j1 = (h & 1023) / 1023 - 0.5, j2 = ((h >>> 10) & 1023) / 1023 - 0.5, j3 = ((h >>> 20) & 1023) / 1023 - 0.5;
      const lu = u + j1 * 0.003, lv = v + j2 * 0.003;
      let lz = -droop * rr + j3 * 0.0025;
      // tip about the row axis (u): v and z turn
      const tv = lv * ct - lz * st;
      const tz = lv * st + lz * ct;
      const o = (r * n + k) * 3;
      out[o] = x + lu * c - tv * s;
      out[o + 1] = y + lu * s + tv * c;
      out[o + 2] = z + tz;
    }
  }
  return out;
}

/**
 * The Cosmic bags' designs, drawn on the face before the weave goes over them. The cloth is a
 * fluorescent dye (`pal.base`); `pal.alt` is a dark or contrasting dye, `pal.acc` the bright one.
 * `size` px across the 0.15 m face, `k` px per metre. Everything stays 1.2 cm inside the seam.
 */
function paintCosmic(ctx, pattern, pal, size, k, R) {
  const c = size / 2;
  const col = (v, a = 1) => css(v, a);
  const dot = (x, y, r, fill) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); };
  const sparkle = (x, y, r, fill) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.quadraticCurveTo(x, y, x, y + r);
    ctx.quadraticCurveTo(x, y, x - r, y);
    ctx.quadraticCurveTo(x, y, x, y - r);
    ctx.fill();
  };
  const inside = () => 0.02 * k + R() * (size - 0.04 * k);
  const specks = (n, fill, rmin, rmax, avoid) => {
    for (let i = 0; i < n; i++) {
      const x = inside(), y = inside();
      if (avoid && Math.hypot(x - c, y - c) < avoid) continue;
      dot(x, y, (rmin + R() * (rmax - rmin)) * k, fill);
    }
  };
  if (pattern === 'planet') {
    // the far half of the ring, the planet with its bands, the near half of the ring
    const tilt = -0.38;
    const ring = (from, to, w, fill) => {
      ctx.strokeStyle = fill;
      ctx.lineWidth = w * k;
      ctx.beginPath();
      ctx.ellipse(c, c, 0.066 * k, 0.019 * k, tilt, from, to);
      ctx.stroke();
    };
    specks(14, col(pal.alt, 0.7), 0.0016, 0.0034, 0.075 * k);
    ring(Math.PI, Math.PI * 2, 0.0085, col(pal.acc));
    const r = 0.037 * k;
    const g = ctx.createRadialGradient(c - r * 0.35, c - r * 0.4, r * 0.1, c, c, r);
    g.addColorStop(0, col(pal.alt.map((v) => Math.min(1, v * 1.6 + 0.12))));
    g.addColorStop(1, col(pal.alt.map((v) => v * 0.55)));
    dot(c, c, r, g);
    ctx.save();
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = col(pal.base, 0.28);
    for (const [dy, h] of [[-0.016, 0.006], [-0.002, 0.009], [0.014, 0.005]]) ctx.fillRect(c - r, c + dy * k, 2 * r, h * k);
    ctx.restore();
    ring(0, Math.PI, 0.0085, col(pal.acc));
    ring(0, Math.PI, 0.0022, col(pal.base, 0.55));
    sparkle(c - 0.052 * k, c - 0.05 * k, 0.009 * k, col(pal.acc));
    sparkle(c + 0.05 * k, c + 0.046 * k, 0.006 * k, col(pal.alt));
  } else if (pattern === 'galaxy') {
    const halo = ctx.createRadialGradient(c, c, 0, c, c, 0.062 * k);
    halo.addColorStop(0, col(pal.alt, 0.95));
    halo.addColorStop(0.7, col(pal.alt, 0.7));
    halo.addColorStop(1, col(pal.alt, 0));
    dot(c, c, 0.062 * k, halo);
    for (let arm = 0; arm < 2; arm++) {
      for (let i = 0; i < 150; i++) {
        const t = i / 149;
        const th = t * 3.7 + arm * Math.PI + 0.3;
        const r = (0.005 + t * 0.052) * k;
        const x = c + Math.cos(th) * r + (R() - 0.5) * 0.007 * k * (0.3 + t);
        const y = c + Math.sin(th) * r * 0.9 + (R() - 0.5) * 0.007 * k * (0.3 + t);
        dot(x, y, (0.0042 - 0.0026 * t + R() * 0.0012) * k, col(pal.acc, 0.95 - 0.45 * t));
      }
    }
    const core = ctx.createRadialGradient(c, c, 0, c, c, 0.014 * k);
    core.addColorStop(0, col(pal.acc));
    core.addColorStop(1, col(pal.acc, 0));
    dot(c, c, 0.014 * k, core);
    specks(18, col(pal.alt, 0.85), 0.0013, 0.0028, 0.07 * k);
  } else if (pattern === 'comet') {
    // a head up in the right corner, a tail of streaks back toward the lower left
    const hx = c + 0.03 * k, hy = c - 0.034 * k, dx = -0.8, dy = 0.6; // the tail's direction
    const L = 0.115 * k;
    const tg = ctx.createLinearGradient(hx, hy, hx + dx * L, hy + dy * L);
    tg.addColorStop(0, col(pal.alt, 0.95));
    tg.addColorStop(1, col(pal.alt, 0));
    ctx.fillStyle = tg;
    ctx.beginPath();
    ctx.moveTo(hx - dy * 0.019 * k, hy + dx * 0.019 * k);
    ctx.lineTo(hx + dx * L, hy + dy * L);
    ctx.lineTo(hx + dy * 0.019 * k, hy - dx * 0.019 * k);
    ctx.closePath();
    ctx.fill();
    ctx.lineCap = 'round';
    for (let i = 0; i < 9; i++) {
      const off = (i - 4) * 0.0048 * k;
      const len = L * (0.45 + R() * 0.5);
      const sx = hx - dy * off, sy = hy + dx * off;
      const sg = ctx.createLinearGradient(sx, sy, sx + dx * len, sy + dy * len);
      sg.addColorStop(0, col(pal.acc, 0.95));
      sg.addColorStop(1, col(pal.acc, 0));
      ctx.strokeStyle = sg;
      ctx.lineWidth = (0.0034 - Math.abs(i - 4) * 0.00045) * k;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + dx * len, sy + dy * len);
      ctx.stroke();
    }
    dot(hx, hy, 0.017 * k, col(pal.alt));
    dot(hx, hy, 0.012 * k, col(pal.acc));
    specks(16, col(pal.alt, 0.8), 0.0014, 0.0032, 0);
    sparkle(c - 0.045 * k, c - 0.04 * k, 0.008 * k, col(pal.alt));
  } else if (pattern === 'stars') {
    specks(70, col(pal.alt, 0.55), 0.0012, 0.0045, 0);
    for (let i = 0; i < 26; i++) dot(inside(), inside(), (0.0016 + R() * 0.0026) * k, col(pal.acc, 0.9));
    sparkle(c - 0.018 * k, c - 0.02 * k, 0.026 * k, col(pal.acc));
    sparkle(c + 0.036 * k, c + 0.03 * k, 0.017 * k, col(pal.acc));
    sparkle(c - 0.04 * k, c + 0.04 * k, 0.013 * k, col(pal.acc));
    sparkle(c + 0.04 * k, c - 0.045 * k, 0.01 * k, col(pal.alt));
  } else if (pattern === 'moon') {
    const r = 0.04 * k;
    // a soft glow round the disc, the disc, craters, and a shadowed side
    const gl2 = ctx.createRadialGradient(c, c, r * 0.9, c, c, r * 1.5);
    gl2.addColorStop(0, col(pal.acc, 0.5));
    gl2.addColorStop(1, col(pal.acc, 0));
    dot(c, c, r * 1.5, gl2);
    dot(c, c, r, col(pal.acc));
    ctx.save();
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.clip();
    for (const [x, y, rr] of [[-0.014, -0.012, 0.011], [0.016, 0.006, 0.014], [-0.006, 0.02, 0.008], [0.02, -0.022, 0.006], [-0.026, 0.008, 0.006]]) {
      dot(c + x * k, c + y * k, rr * k, col(pal.alt, 0.7));
      dot(c + (x - 0.002) * k, c + (y - 0.002) * k, rr * 0.8 * k, col(pal.acc, 0.6));
    }
    dot(c + 0.034 * k, c + 0.012 * k, r * 0.95, col(pal.base, 0.55));
    ctx.restore();
    specks(18, col(pal.acc, 0.9), 0.0012, 0.0028, 0.065 * k);
    sparkle(c - 0.054 * k, c - 0.048 * k, 0.008 * k, col(pal.acc));
  } else if (pattern === 'grid') {
    // a neon grid: dark violet lines over the yellow, bright nodes where they cross
    const p = 0.025 * k;
    ctx.strokeStyle = col(pal.alt);
    ctx.lineWidth = 0.0032 * k;
    for (let x = c - 3 * p; x < size; x += p) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, size); ctx.stroke(); }
    for (let x = c - 3 * p; x > 0; x -= p) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, size); ctx.stroke(); }
    for (let y = c - 3 * p; y < size; y += p) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size, y); ctx.stroke(); }
    for (let y = c - 3 * p; y > 0; y -= p) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size, y); ctx.stroke(); }
    for (let x = c - 3 * p; x < size; x += p) for (let y = c - 3 * p; y < size; y += p) dot(x, y, 0.0036 * k, col(pal.acc, 0.9));
  }
}

// ---------------------------------------------------------------------------------------------
// The cloth, painted once per style on a 2D canvas (browser only; nothing runs at import): duck
// canvas weave, the style's colour and pattern, a stitched seam just in from the edge, a little
// yard dirt. The canvas covers one face seam to seam (u across the rows, v along them).


/**
 * @param {{ colour: string, pattern: string }} style a BAG_STYLES entry
 * @param {number} seed
 * @param {number} size px (the bag is 0.15 m, so 512 is about 0.3 mm a pixel)
 * @returns {HTMLCanvasElement}
 */
export function paintCloth(style, seed = 1, size = 512) {
  const cv = canvas2d(size, size);
  const ctx = cv.getContext('2d');
  const pal = CLOTH[style.colour] || CLOTH.red;
  const R = rng(9001 + seed * 131);
  const k = size / 0.15; // px per metre
  ctx.fillStyle = css(pal.base);
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = css(pal.alt);
  if (style.pattern === 'stripe') {
    // awning stripes, 2 cm, along the rows
    const p = 0.04 * k;
    for (let x = -p * 0.25; x < size; x += p) ctx.fillRect(x, 0, p / 2, size);
  } else if (style.pattern === 'check') {
    // buffalo check: half-strength bands both ways, full where they cross
    const p = 0.03 * k;
    ctx.globalAlpha = 0.55;
    for (let x = 0; x < size; x += p) ctx.fillRect(x, 0, p / 2, size);
    for (let y = 0; y < size; y += p) ctx.fillRect(0, y, size, p / 2);
    ctx.globalAlpha = 1;
    ctx.fillStyle = css(pal.alt.map((c) => c * 0.8));
    for (let x = 0; x < size; x += p) for (let y = 0; y < size; y += p) ctx.fillRect(x, y, p / 2, p / 2);
  } else if (style.pattern === 'ticking') {
    // mattress ticking: pairs of narrow stripes
    const p = 0.017 * k, s = 0.0022 * k;
    for (let x = p * 0.3; x < size; x += p) {
      ctx.fillRect(x, 0, s, size);
      ctx.fillRect(x + 2 * s, 0, s * 0.6, size);
    }
  } else if (style.cosmic) {
    paintCosmic(ctx, style.pattern, pal, size, k, R);
  } else if (style.pattern === 'star') {
    // one big five-pointed star in the middle
    const r1 = 0.047 * k, r2 = r1 * 0.4;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 ? r2 : r1;
      ctx.lineTo(size / 2 + r * Math.cos(a), size / 2 + r * Math.sin(a) + 0.002 * k);
    }
    ctx.closePath();
    ctx.fill();
  }
  // the weave: plain-weave duck, each thread its own shade, over-under a few px across
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  const tw = 3; // px per thread
  for (let y = 0; y < size; y++) {
    const ty = Math.floor(y / tw);
    const rowShade = (hash2(ty, 7, seed) - 0.5) * 0.07;
    for (let x = 0; x < size; x++) {
      const tx = Math.floor(x / tw);
      const colShade = (hash2(tx, 13, seed) - 0.5) * 0.07;
      const over = (tx + ty) & 1; // which thread is on top here
      const fy = (y % tw) / (tw - 1) - 0.5, fx = (x % tw) / (tw - 1) - 0.5;
      // the thread on top is lit across its round, darker at its edges
      const round = over ? 1 - fx * fx * 1.3 : 1 - fy * fy * 1.3;
      const fleck = (hash2(x, y, seed + 3) - 0.5) * 0.05;
      // the cloth's own unevenness at a millimetre or two: what makes it read as canvas from afar
      const mott = (hash2(x >> 2, y >> 2, seed + 5) + hash2(x >> 3, y >> 3, seed + 6) - 1) * 0.07;
      const m = 0.84 + 0.16 * round + (over ? colShade : rowShade) + fleck + mott;
      const o = (y * size + x) * 4;
      d[o] = Math.min(255, d[o] * m);
      d[o + 1] = Math.min(255, d[o + 1] * m);
      d[o + 2] = Math.min(255, d[o + 2] * m);
    }
  }
  ctx.putImageData(img, 0, 0);
  // slubs: a thicker or thinner thread here and there runs across the whole cloth
  for (let i = 0; i < 40; i++) {
    const across = R() < 0.5;
    const at = Math.floor((R() * size) / tw) * tw;
    const a = 0.012 + R() * 0.022;
    ctx.fillStyle = R() < 0.5 ? `rgba(0, 0, 0, ${a})` : `rgba(255, 250, 235, ${a * 0.7})`;
    const s0 = R() * size, l = size * (0.2 + R() * 0.8);
    if (across) ctx.fillRect(s0, at, l, tw);
    else ctx.fillRect(at, s0, tw, l);
  }
  // yard dirt: soft blotches, more toward the edges and one corner
  // (a fluorescent bag in a clean arcade has far less of it, and it is dark violet, not yard dirt)
  const dirtN = style.cosmic ? 7 : 18;
  const dirtRGB = style.cosmic ? '40, 20, 60' : '70, 55, 38';
  for (let i = 0; i < dirtN; i++) {
    const edge = R() < 0.6;
    let x = R() * size, y = R() * size;
    if (edge) { if (R() < 0.5) x = R() < 0.5 ? R() * size * 0.15 : size - R() * size * 0.15; else y = R() < 0.5 ? R() * size * 0.15 : size - R() * size * 0.15; }
    const r = size * (0.04 + R() * 0.12);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const a = 0.05 + R() * 0.08;
    g.addColorStop(0, `rgba(${dirtRGB}, ${a})`);
    g.addColorStop(1, `rgba(${dirtRGB}, 0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  // the seam: a row of stitches 6 mm in from the edge, the cloth pulled in a little beside it
  const m = 0.0065 * k;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.16)';
  ctx.lineWidth = 0.0016 * k;
  ctx.strokeRect(m + 0.0012 * k, m + 0.0012 * k, size - 2 * m - 0.0024 * k, size - 2 * m - 0.0024 * k);
  ctx.strokeStyle = css(pal.thread);
  ctx.lineWidth = 0.0009 * k;
  ctx.setLineDash([0.0028 * k, 0.0014 * k]);
  ctx.strokeRect(m, m, size - 2 * m, size - 2 * m);
  ctx.setLineDash([]);
  // the outer edge darkens where the cloth turns under into the seam
  const eg = 0.008 * k;
  for (const [x0, y0, x1, y1, w, h] of [[0, 0, eg, 0, eg, size], [size, 0, size - eg, 0, eg, size], [0, 0, 0, eg, size, eg], [0, size, 0, size - eg, size, eg]]) {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, 'rgba(0, 0, 0, 0.22)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), w, h);
  }
  return cv;
}
