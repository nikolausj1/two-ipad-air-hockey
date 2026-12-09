// A ten-pin as a true solid of revolution, drawn for any view angle and any orientation. Canvas 2D only.
//
// World axes: X right, D away from the bowler, Z up. A pin has a unit axis a = (ax, ad, az) (base to head) and
// its base centre on the floor at screen (X, Y). A small world offset (dx, dd, dz) lands on the screen (y down) at
//   sx = s * dx,   sy = -(e * s * dd) - (kz * s * dz)
// where e is how much floor depth is foreshortened against width and kz how much height is. The direction to the
// camera is c = normalize(0, -kz, e).
//
// The pin is cut into thin slices along its axis. Each slice is a circle in the plane square to the axis, so on the
// screen an ellipse; they are painted far to near, each with a linear gradient across it that carries the light on
// the surface (diffuse from the profile's slope and the rim angle, gloss, a warm bounce, ambient dark at the floor,
// a thin darker edge). Stripes are just slices of another material, so they bend like the front of an ellipse.
//
// Two ways to draw:
//   at rest (standing, or lying still): full quality, cached as a sprite per (look, e, kz, size, quantised axis);
//   moving: a few thick slices painted straight into the canvas, no cache, no outline, no bloom. A pin in motion is
//   on screen for well under a second and smeared by its own speed; this is several times cheaper.
//
//   const pin = createPin3d({ ph, pr });
//   pin.shadow(ctx, X, Y, axis, s, e, kz, alpha, pal, moving);      // the pin laid on the floor away from the light
//   pin.draw(ctx, X, Y, axis, s, e, kz, pal, alpha, dim, moving);   // pal = LOOK[look].pin; dim 0..1 darkens (pit)
//   pinView('pitched'|'true', k0, s) -> { e, kz }                  // the two camera models

const TAU = Math.PI * 2;
const HIN = 15; // pin height, inches
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// ---------------------------------------------------------------- the profile (diameter in inches at height)

// Nine control points and a clamped cubic spline through them: C2 everywhere, and the curvature changes sign
// exactly twice (belly to neck, neck to head), so the outline has no lumps. Key diameters: base 2.03, belly 4.77 at
// 4.5, neck 1.80 at 10.0, head 2.55 at 13.5. The crown above 13.5 is an ellipse.
const KNOTS = [[0, 2.03], [1.5, 3.4], [3.2, 4.42], [4.5, 4.77], [6.5, 4.17], [8.5, 2.6], [10, 1.8], [11.6, 2.1], [13.5, 2.55]];
const HEAD_H = 13.5;
const HEAD_R = 1.275;
const HEAD_B = HIN - HEAD_H; // the crown: an ellipse, 1.5 tall over the head's radius
const SPL = (() => {
  const n = KNOTS.length;
  const xs = KNOTS.map((k) => k[0]);
  const ys = KNOTS.map((k) => k[1] / 2);
  const h = [];
  for (let i = 0; i < n - 1; i++) h[i] = xs[i + 1] - xs[i];
  const A = Array.from({ length: n }, () => new Array(n).fill(0));
  const b = new Array(n).fill(0);
  A[0][0] = 2 * h[0];
  A[0][1] = h[0];
  b[0] = 6 * ((ys[1] - ys[0]) / h[0] - 0.55); // the base flares out at a slope of 0.55
  for (let i = 1; i < n - 1; i++) {
    A[i][i - 1] = h[i - 1];
    A[i][i] = 2 * (h[i - 1] + h[i]);
    A[i][i + 1] = h[i];
    b[i] = 6 * ((ys[i + 1] - ys[i]) / h[i] - (ys[i] - ys[i - 1]) / h[i - 1]);
  }
  A[n - 1][n - 2] = h[n - 2];
  A[n - 1][n - 1] = 2 * h[n - 2];
  b[n - 1] = 6 * (0 - (ys[n - 1] - ys[n - 2]) / h[n - 2]); // level at the head, to meet the crown
  for (let i = 0; i < n; i++) {
    const p = A[i][i];
    for (let j = i + 1; j < n; j++) {
      const f = A[j][i] / p;
      for (let k = i; k < n; k++) A[j][k] -= f * A[i][k];
      b[j] -= f * b[i];
    }
  }
  const M = new Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let k = i + 1; k < n; k++) s -= A[i][k] * M[k];
    M[i] = s / A[i][i];
  }
  return { xs, ys, h, M, n };
})();
function splineR(x) {
  const { xs, ys, h, M, n } = SPL;
  let k = 0;
  while (k < n - 2 && x > xs[k + 1]) k++;
  const hh = h[k];
  const a = (xs[k + 1] - x) / hh;
  const c = (x - xs[k]) / hh;
  return a * ys[k] + c * ys[k + 1] + (((a * a * a - a) * M[k] + (c * c * c - c) * M[k + 1]) * hh * hh) / 6;
}

const TAB_N = 1500;
const TAB_R = new Float32Array(TAB_N + 1);
(function bake() {
  for (let i = 0; i <= TAB_N; i++) {
    const h = (i / TAB_N) * HIN;
    if (h >= HEAD_H) {
      const q = (h - HEAD_H) / HEAD_B;
      TAB_R[i] = HEAD_R * Math.sqrt(Math.max(0, 1 - q * q));
    } else TAB_R[i] = splineR(h);
  }
})();
/** Radius in inches at height h. */
function radiusAt(h) {
  const f = (clamp(h, 0, HIN) / HIN) * TAB_N;
  const i = Math.min(TAB_N - 1, f | 0);
  return TAB_R[i] + (TAB_R[i + 1] - TAB_R[i]) * (f - i);
}
/** dr/dh, by a short central difference. */
function slopeAt(h) {
  const d = 0.04;
  const a = Math.max(0, h - d);
  const b = Math.min(HIN, h + d);
  return (radiusAt(b) - radiusAt(a)) / (b - a);
}

// stripes (inches), the base plate ring and the darker band above it
const RING_H = 0.28;
const BAND_H = 0.75;
function matAt(h) {
  if (h < RING_H) return 2;
  if (h < BAND_H) return 3;
  if ((h > 10.15 && h < 10.65) || (h > 11.05 && h < 11.55)) return 1;
  return 0;
}

// ---------------------------------------------------------------- light

const LRAW = [-0.6, -0.3, 0.74]; // toward the light: left, a little toward the bowler, up (world X, D, Z)
const LN = Math.hypot(LRAW[0], LRAW[1], LRAW[2]);
const LX = LRAW[0] / LN;
const LD = LRAW[1] / LN;
const LZ = LRAW[2] / LN;
// Shadows: the light comes from the upper left of the screen, along the screen direction (LSX, LSY) = (-0.778, -0.628)
// that the view uses, so a point at height z is thrown SH_T * z along the opposite direction. On the floor that is
// (SH_X, -SH_Y / e): the 1/e makes the screen direction exactly (+0.778, +0.628) however the floor is foreshortened.
const SH_X = 0.778;
const SH_Y = 0.628;
const SH_T = 0.55;

// ---------------------------------------------------------------- palettes

const hex = (h) => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const palCache = new Map();
let palIds = 0;
function parsePal(p) {
  let q = palCache.get(p);
  if (q) return q;
  const glowOn = !!p.glow;
  q = {
    id: palIds++,
    body: hex(p.body), shade: hex(p.shade), deep: hex(p.shadeDark), warm: hex(p.warm),
    core: hex(p.shadeDark).map((v) => v * 0.42),
    stripe: hex(p.stripe), stripeDark: hex(p.stripeDark),
    stripeDeep: hex(p.stripeDark).map((v) => v * 0.55),
    glowOn, glowPre: p.glow || '', outlineA: glowOn ? 0 : 0.5, glint: p.glint,
  };
  palCache.set(p, q);
  return q;
}

/**
 * The colour of the surface at normal (nx, ny, nz) (world), rim facing nc (cosine to the camera), height of the point
 * above the floor zi (inches), material mat, occlusion occ (0..1, a pin seen end-on is darker the deeper it lies);
 * the result goes into OUT.
 */
const OUT = [0, 0, 0];
function surface(P, mat, nx, ny, nz, nc, zi, hx, hy, hz, spec, full, occ) {
  const diff = Math.max(0, nx * LX + ny * LD + nz * LZ);
  const stripe = mat === 1;
  const albedo = stripe ? P.stripe : P.body;
  const shade = stripe ? P.stripeDark : P.shade;
  let r;
  let g;
  let b;
  const nh = Math.max(0, nx * hx + ny * hy + nz * hz);
  const n2 = nh * nh;
  const n4 = n2 * n2;
  const n8 = n4 * n4;
  const n16 = n8 * n8;
  const n32 = n16 * n16;
  if (P.glowOn) {
    // black light: a white pin that glows violet. Dark violet core in the shade, bright violet-white where lit.
    const lit = clamp(0.02 + 1.12 * Math.pow(diff, 0.85), 0, 1.1);
    const deep = stripe ? P.stripeDeep : P.core;
    if (lit < 0.42) {
      const t = lit / 0.42;
      r = deep[0] + (shade[0] - deep[0]) * t;
      g = deep[1] + (shade[1] - deep[1]) * t;
      b = deep[2] + (shade[2] - deep[2]) * t;
    } else {
      const t = Math.min(1, (lit - 0.42) / 0.58);
      r = shade[0] + (albedo[0] - shade[0]) * t;
      g = shade[1] + (albedo[1] - shade[1]) * t;
      b = shade[2] + (albedo[2] - shade[2]) * t;
    }
    if (stripe) {
      // neon: never dark, hot toward white where the light is
      const fl = 0.62 + 0.38 * diff;
      r = Math.max(r, albedo[0] * fl);
      g = Math.max(g, albedo[1] * fl);
      b = Math.max(b, albedo[2] * fl);
      const w = 0.45 * diff * diff;
      r += (255 - r) * w;
      g += (255 - g) * w;
      b += (255 - b) * w;
    } else {
      // fluorescence: even the shade carries a little violet light of its own
      r += 14;
      g += 6;
      b += 34;
    }
    const sp = (n32 * n8 * n4 * n2 * 0.7 + n4 * n2 * nh * 0.1) * spec * (stripe ? 0.5 : 1);
    r += 255 * sp;
    g += 255 * sp;
    b += 255 * sp;
    // a violet edge light on the silhouette, strongest where the light is not
    const rim = Math.pow(1 - clamp(nc, 0, 1), 2.4) * (0.34 + 0.4 * (1 - diff));
    r += 110 * rim;
    g += 70 * rim;
    b += 255 * rim;
  } else {
    const lit = clamp(0.36 + 0.82 * diff, 0, 1.1);
    const deep = stripe ? P.stripeDeep : P.deep;
    if (lit < 0.5) {
      const t = lit * 2;
      r = deep[0] + (shade[0] - deep[0]) * t;
      g = deep[1] + (shade[1] - deep[1]) * t;
      b = deep[2] + (shade[2] - deep[2]) * t;
    } else {
      const t = Math.min(1, (lit - 0.5) * 2);
      r = shade[0] + (albedo[0] - shade[0]) * t;
      g = shade[1] + (albedo[1] - shade[1]) * t;
      b = shade[2] + (albedo[2] - shade[2]) * t;
    }
    // a warm bounce on the dark side, and from the floor on whatever faces down
    const away = Math.max(0, -(nx * LX + ny * LD)) * (1 - Math.max(0, nz)) * 0.5;
    const down = Math.max(0, -nz) * 0.55;
    const bo = (away + down) * 0.35 * (stripe ? 0.4 : 1);
    r += P.warm[0] * bo;
    g += P.warm[1] * bo;
    b += P.warm[2] * bo;
    // gloss: a tight highlight and a broad one
    const sp = (n32 * n8 * n4 * n2 * 0.85 + n4 * n2 * nh * 0.12) * spec * (stripe ? 0.55 : 1);
    r += 255 * sp;
    g += 255 * sp;
    b += 255 * sp;
  }
  // the dark of the floor close to it
  const ao = (1 - 0.3 * Math.exp(-Math.max(0, zi) / 1.3)) * (1 - occ);
  r *= ao;
  g *= ao;
  b *= ao;
  if (mat === 2) {
    r = r * 0.55 + P.deep[0] * 0.25;
    g = g * 0.55 + P.deep[1] * 0.25;
    b = b * 0.55 + P.deep[2] * 0.25;
  } else if (mat === 3) {
    r *= 0.84;
    g *= 0.84;
    b *= 0.84;
  }
  if (full && P.outlineA > 0) {
    // a thin darker line at the silhouette
    const ed = 1 - clamp(nc, 0, 1);
    const e4 = ed * ed * ed * ed;
    const oa = P.outlineA * e4;
    r += (20 - r) * oa;
    g += (14 - g) * oa;
    b += (10 - b) * oa;
  }
  OUT[0] = r;
  OUT[1] = g;
  OUT[2] = b;
}
const rgb = () => `rgb(${clamp(OUT[0], 0, 255) | 0},${clamp(OUT[1], 0, 255) | 0},${clamp(OUT[2], 0, 255) | 0})`;

// ---------------------------------------------------------------- pose geometry

function mkStops(n) {
  const X = [];
  const S = [];
  for (let i = 0; i < n; i++) {
    const x = -1 + (2 * i) / (n - 1);
    X.push(x);
    S.push(Math.sqrt(Math.max(0, 1 - x * x)));
  }
  return { X, S, n };
}
const STOPS_FULL = mkStops(11);
const STOPS_FAST = mkStops(5);

function mkCanvas(w, h) {
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.ceil(w));
  cv.height = Math.max(1, Math.ceil(h));
  return cv;
}

/** How far the pin's axis is lifted so that its lowest point rests on the floor. */
function liftOf(az) {
  const sin2 = Math.sqrt(Math.max(0, 1 - az * az));
  let zl = 0;
  for (let h = 0; h <= HIN; h += 0.25) zl = Math.max(zl, radiusAt(h) * sin2 - h * az);
  return zl;
}

/** Everything a pose needs, with U canvas units per inch. */
function geom(e, kz, a, U) {
  const ax = a[0];
  const ad = a[1];
  const az = a[2];
  const cn = Math.hypot(kz, e);
  const cD = -kz / cn;
  const cZ = e / cn;
  let tx = 0;
  let td = 0;
  let tz = 1;
  if (Math.abs(az) >= 0.9) {
    tx = 1;
    tz = 0;
  }
  let ux = td * az - tz * ad;
  let ud = tz * ax - tx * az;
  let uz = tx * ad - td * ax;
  const ul = Math.hypot(ux, ud, uz);
  ux /= ul;
  ud /= ul;
  uz /= ul;
  const vx = ad * uz - az * ud;
  const vd = az * ux - ax * uz;
  const vz = ax * ud - ad * ux;
  const hxr = LX;
  const hdr = LD + cD;
  const hzr = LZ + cZ;
  const hl = Math.hypot(hxr, hdr, hzr);
  const ac = ad * cD + az * cZ;
  return {
    U, e, kz, ax, ad, az, cD, cZ, ux, ud, uz, vx, vd, vz,
    zl: liftOf(az),
    sux: U * ux, suy: -U * (e * ud + kz * uz), svx: U * vx, svy: -U * (e * vd + kz * vz),
    cu: ud * cD + uz * cZ, cv: vd * cD + vz * cZ, ac, asc: ac > 0,
    HX: hxr / hl, HD: hdr / hl, HZ: hzr / hl,
  };
}

/** The pose's extent relative to the base centre, in canvas units. */
function extent(g) {
  const { U, e, kz, ax, ad, az, zl, sux, suy, svx, svy } = g;
  const rx = Math.hypot(sux, svx);
  const ry = Math.hypot(suy, svy);
  let x0 = 1e9;
  let y0 = 1e9;
  let x1 = -1e9;
  let y1 = -1e9;
  for (let i = 0; i <= 30; i++) {
    const h = (i / 30) * HIN;
    const r = radiusAt(h);
    const cx = U * h * ax;
    const cy = -U * (e * h * ad + kz * (h * az + zl));
    if (cx - r * rx < x0) x0 = cx - r * rx;
    if (cx + r * rx > x1) x1 = cx + r * rx;
    if (cy - r * ry < y0) y0 = cy - r * ry;
    if (cy + r * ry > y1) y1 = cy + r * ry;
  }
  return { x0, y0, x1, y1 };
}

/** Slice boundaries (inches): even steps up the body, a run round the crown, and the material edges. */
function boundaries(nU, nC) {
  const set = [0, RING_H, BAND_H, 10.15, 10.65, 11.05, 11.55, HIN];
  for (let i = 1; i < nU; i++) set.push((HEAD_H * i) / nU);
  set.push(HEAD_H);
  for (let j = 1; j < nC; j++) set.push(HEAD_H + HEAD_B * Math.sin(((j / nC) * Math.PI) / 2));
  set.sort((p, q) => p - q);
  const out = [set[0]];
  for (let i = 1; i < set.length; i++) if (set[i] - out[out.length - 1] > 1e-4) out.push(set[i]);
  return out;
}

/**
 * Paint one pose into c with the base centre at (ox, oy). full: eleven gradient stops, outline, stripe bloom;
 * otherwise five stops and nothing else. spacing is the slice step in canvas units.
 */
function paintBody(c, g, P, ox, oy, full, nU, nC, spacing, wEnd) {
  const { U, e, kz, ax, ad, az, zl, sux, suy, svx, svy, cu, cv, ac, asc, cD, cZ, ux, ud, uz, vx, vd, vz, HX, HD, HZ } = g;
  const ST = full ? STOPS_FULL : STOPS_FAST;
  const bs = boundaries(nU, nC);
  const M = bs.length - 1;
  const occK = 0.32 * Math.pow(Math.abs(ac), 6); // end-on: what lies deeper is darker
  c.lineJoin = 'round';
  let collared = false;
  for (let q = 0; q < M; q++) {
    const k = asc ? q : M - 1 - q;
    const hMid = (bs[k] + bs[k + 1]) / 2;
    const hE = asc ? bs[k] : bs[k + 1]; // the rim this band's ellipse is drawn at
    const r = radiusAt(hE);
    if (r < 0.004) continue;
    if (wEnd > 0 && asc && !collared && hE >= 11.0) {
      collared = true;
      collar(c, g, ox, oy, wEnd);
    }
    const mat = matAt(hMid);
    const sl = slopeAt(hMid);
    const cb = 1 / Math.sqrt(1 + sl * sl);
    const sb = -sl * cb;
    const Px = r * sux;
    const Py = r * suy;
    const Qx = r * svx;
    const Qy = r * svy;
    const cx = ox + U * hE * ax;
    const cy = oy - U * (e * hE * ad + kz * (hE * az + zl));
    const A = Px * Px + Qx * Qx;
    const B = Px * Py + Qx * Qy;
    const C = Py * Py + Qy * Qy;
    const tr = (A + C) / 2;
    const dd = Math.sqrt(((A - C) / 2) * ((A - C) / 2) + B * B);
    const rx = Math.sqrt(tr + dd);
    const ry = Math.sqrt(Math.max(0, tr - dd));
    const ang = 0.5 * Math.atan2(2 * B, A - C);
    // gradient along the major axis; psi is the rim angle that lands there
    const pu = Px * Px + Py * Py;
    const pq = Px * Qx + Py * Qy;
    const qq = Qx * Qx + Qy * Qy;
    const psi = 0.5 * Math.atan2(2 * pq, pu - qq);
    const cp = Math.cos(psi);
    const sp = Math.sin(psi);
    const gx = Px * cp + Qx * sp;
    const gy = Py * cp + Qy * sp;
    const gr = c.createLinearGradient(cx - gx, cy - gy, cx + gx, cy + gy);
    const zc = zl + hMid * az;
    const rm = radiusAt(hMid);
    const depth = asc ? (HIN - hMid) / HIN : hMid / HIN;
    const occ = occK * depth;
    for (let i = 0; i < ST.n; i++) {
      const x = ST.X[i];
      const sn = ST.S[i];
      // the two rim points at this x: psi + acos(x) and psi - acos(x); take the one facing the camera
      const c1 = cp * x - sp * sn;
      const s1 = sp * x + cp * sn;
      const c2 = cp * x + sp * sn;
      const s2 = sp * x - cp * sn;
      const f1 = c1 * cu + s1 * cv;
      const f2 = c2 * cu + s2 * cv;
      const ct = f1 >= f2 ? c1 : c2;
      const st = f1 >= f2 ? s1 : s2;
      const ipx = ct * ux + st * vx;
      const ipd = ct * ud + st * vd;
      const ipz = ct * uz + st * vz;
      const nx = cb * ipx + sb * ax;
      const nd = cb * ipd + sb * ad;
      const nz = cb * ipz + sb * az;
      const nc = nd * cD + nz * cZ;
      const zi = zc + rm * ipz;
      surface(P, mat, nx, nd, nz, nc, zi, HX, HD, HZ, 1, full, occ);
      gr.addColorStop(i / (ST.n - 1), rgb());
    }
    c.fillStyle = gr;
    c.beginPath();
    c.ellipse(cx, cy, rx, Math.max(ry, 0.01), ang, 0, TAU);
    c.fill();
    if (!full) {
      // thick slices: join this rim to the other end of its band with the outline between the two ellipses, so the
      // silhouette is smooth and an edge-on pin has no gaps between its slices
      const hO = asc ? bs[k + 1] : bs[k];
      const r2 = radiusAt(hO);
      const c2x = ox + U * hO * ax;
      const c2y = oy - U * (e * hO * ad + kz * (hO * az + zl));
      const dx = c2x - cx;
      const dy = c2y - cy;
      const dl = Math.hypot(dx, dy);
      if (dl > 0.2) {
        const nx = -dy / dl;
        const ny = dx / dl;
        // the point of each ellipse furthest along the normal n: c +- M (M^T n) / |M^T n|, M = [P Q]
        const a1 = Px * nx + Py * ny;
        const b1 = Qx * nx + Qy * ny;
        const l1 = Math.hypot(a1, b1) || 1;
        const e1x = (Px * a1 + Qx * b1) / l1;
        const e1y = (Py * a1 + Qy * b1) / l1;
        const kk = r2 / r;
        const e2x = e1x * kk;
        const e2y = e1y * kk;
        c.beginPath();
        c.moveTo(cx + e1x, cy + e1y);
        c.lineTo(c2x + e2x, c2y + e2y);
        c.lineTo(c2x - e2x, c2y - e2y);
        c.lineTo(cx - e1x, cy - e1y);
        c.closePath();
        c.fill();
      }
    } else if (ry < spacing * 1.3) {
      // edge-on: the circle has no area, so a stroke as thick as the step carries the body
      c.strokeStyle = gr;
      c.lineWidth = spacing * 1.4;
      c.stroke();
    }
  }

  if (wEnd > 0) rimDark(c, g, ox, oy, wEnd);

  // black light: the neon stripes bloom, an additive glow on and just past the paint
  if (full && P.glowOn) {
    c.save();
    c.globalCompositeOperation = 'lighter';
    const phi = Math.atan2(cv, cu);
    const sc = P.stripe;
    c.shadowColor = `rgba(${sc[0]},${sc[1]},${sc[2]},0.9)`;
    c.shadowBlur = 0.55 * U;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.strokeStyle = `rgba(${sc[0]},${sc[1]},${sc[2]},0.3)`;
    c.lineWidth = 0.2 * U;
    for (const [h0, h1] of [[10.15, 10.65], [11.05, 11.55]]) {
      for (let j = 0; j < 3; j++) {
        const h = h0 + ((h1 - h0) * (j + 0.5)) / 3;
        const r = radiusAt(h);
        const cx = ox + U * h * ax;
        const cy = oy - U * (e * h * ad + kz * (h * az + zl));
        c.beginPath();
        for (let t = 0; t <= 20; t++) {
          const th = phi - Math.PI / 2 + (t / 20) * Math.PI;
          const co = Math.cos(th) * r;
          const si = Math.sin(th) * r;
          const px = cx + co * sux + si * svx;
          const py = cy + co * suy + si * svy;
          if (t === 0) c.moveTo(px, py);
          else c.lineTo(px, py);
        }
        c.stroke();
      }
    }
    c.restore();
  }

  // the underside of the base, when it faces the camera: the flat plate with its hollow
  if (!asc) {
    const r0 = radiusAt(0);
    const Px = r0 * sux;
    const Py = r0 * suy;
    const Qx = r0 * svx;
    const Qy = r0 * svy;
    const cx = ox;
    const cy = oy - U * kz * zl;
    const A = Px * Px + Qx * Qx;
    const B = Px * Py + Qx * Qy;
    const C = Py * Py + Qy * Qy;
    const tr = (A + C) / 2;
    const dd = Math.sqrt(((A - C) / 2) * ((A - C) / 2) + B * B);
    const rx = Math.sqrt(tr + dd);
    const ry = Math.sqrt(Math.max(0, tr - dd));
    const ang = 0.5 * Math.atan2(2 * B, A - C);
    surface(P, 2, -ax, -ad, -az, -ad * 0 + (-ad) * cD + -az * cZ, zl, HX, HD, HZ, 0.6, full, 0);
    c.fillStyle = rgb();
    c.beginPath();
    c.ellipse(cx, cy, rx, Math.max(ry, 0.01), ang, 0, TAU);
    c.fill();
    c.save();
    c.translate(cx, cy);
    c.rotate(ang);
    c.scale(1, Math.max(ry, 0.01) / rx);
    c.translate(-cx, -cy);
    if (full) {
      c.strokeStyle = `rgba(${P.deep[0] | 0},${P.deep[1] | 0},${P.deep[2] | 0},0.55)`;
      c.lineWidth = Math.max(1, 0.1 * U);
      c.beginPath();
      c.arc(cx, cy, rx * 0.95, 0, TAU);
      c.stroke();
      const gh = c.createRadialGradient(cx, cy, 0, cx, cy, rx * 0.66);
      gh.addColorStop(0, 'rgba(8,4,14,0.62)');
      gh.addColorStop(0.75, 'rgba(8,4,14,0.45)');
      gh.addColorStop(1, 'rgba(8,4,14,0)');
      c.fillStyle = gh;
    } else c.fillStyle = 'rgba(8,4,14,0.5)';
    c.beginPath();
    c.arc(cx, cy, rx * 0.62, 0, TAU);
    c.fill();
    c.restore();
  }
}

/**
 * A pin pointing nearly at (or away from) the camera is a disc: its slices are circles, and a linear gradient cannot
 * shade a ring. So, with source-atop (the caller guarantees it is safe: a sprite or a scratch canvas, never the
 * screen) put a soft dark collar where the head stands in front of the shoulders (painted just before the neck and
 * head, so only the shoulders take it) and the rim darkening of a body seen end-on (painted last). w is 0..1, how
 * end-on the view is.
 */
function ellipseOf(g, r) {
  const Px = r * g.sux;
  const Py = r * g.suy;
  const Qx = r * g.svx;
  const Qy = r * g.svy;
  const A = Px * Px + Qx * Qx;
  const B = Px * Py + Qx * Qy;
  const C = Py * Py + Qy * Qy;
  const tr = (A + C) / 2;
  const dd = Math.sqrt(((A - C) / 2) * ((A - C) / 2) + B * B);
  return { rx: Math.sqrt(tr + dd), ry: Math.sqrt(Math.max(1e-6, tr - dd)), ang: 0.5 * Math.atan2(2 * B, A - C) };
}
function atH(g, ox, oy, h) {
  return [ox + g.U * h * g.ax, oy - g.U * (g.e * h * g.ad + g.kz * (h * g.az + g.zl))];
}
function collar(c, g, ox, oy, w) {
  const [hx, hy] = atH(g, ox, oy, 13.0);
  const he = ellipseOf(g, HEAD_R);
  c.save();
  c.globalCompositeOperation = 'source-atop';
  c.translate(hx, hy);
  c.rotate(he.ang);
  c.scale(1, he.ry / he.rx);
  const R = he.rx * 2.1;
  const gc = c.createRadialGradient(0, 0, he.rx * 0.8, 0, 0, R);
  gc.addColorStop(0, `rgba(12,6,20,${(0.38 * w).toFixed(3)})`);
  gc.addColorStop(1, 'rgba(12,6,20,0)');
  c.fillStyle = gc;
  c.beginPath();
  c.arc(0, 0, R, 0, TAU);
  c.fill();
  c.restore();
}
function rimDark(c, g, ox, oy, w) {
  const [bx, by] = atH(g, ox, oy, 4.7);
  const be = ellipseOf(g, radiusAt(4.7));
  c.save();
  c.globalCompositeOperation = 'source-atop';
  c.translate(bx, by);
  c.rotate(be.ang);
  c.scale(1, be.ry / be.rx);
  const gr = c.createRadialGradient(0, 0, be.rx * 0.5, 0, 0, be.rx);
  gr.addColorStop(0, 'rgba(12,6,20,0)');
  gr.addColorStop(0.75, `rgba(12,6,20,${(0.1 * w).toFixed(3)})`);
  gr.addColorStop(1, `rgba(12,6,20,${(0.42 * w).toFixed(3)})`);
  c.fillStyle = gr;
  c.beginPath();
  c.arc(0, 0, be.rx, 0, TAU);
  c.fill();
  c.restore();
}

const END_ON_FROM = 0.72;
const endOnW = (ac) => clamp((Math.abs(ac) - END_ON_FROM) / 0.24, 0, 1);

/** One pose into a fresh canvas, full quality. Returns { cv, ox, oy, w, h }, (ox, oy) the sprite pixel of the base centre. */
function buildBody(P, e, kz, a, U, spacing) {
  const g = geom(e, kz, a, U);
  const ex = extent(g);
  const pad = P.glowOn ? 0.9 * U + 4 : 3;
  const ox = -ex.x0 + pad;
  const oy = -ex.y0 + pad;
  const cvs = mkCanvas(ex.x1 - ex.x0 + 2 * pad, ex.y1 - ex.y0 + 2 * pad);
  const c = cvs.getContext('2d');
  const nU = Math.max(14, Math.ceil((HEAD_H * U) / spacing));
  const nC = Math.max(10, Math.ceil((HEAD_B * 1.6 * U) / spacing));
  paintBody(c, g, P, ox, oy, true, nU, nC, spacing, endOnW(g.ac));
  return { cv: cvs, ox, oy, w: cvs.width, h: cvs.height };
}

// ---------------------------------------------------------------- the cosmic halo

const HALO_F = 0.35; // the halo is soft, so it is built at a third of the size and scaled up

/** The additive outer glow of a black-light pin: soft stamps along the axis, in a small canvas. */
function buildHalo(P, e, kz, a, U) {
  const ax = a[0];
  const ad = a[1];
  const az = a[2];
  const zl = liftOf(az);
  const N = 8;
  const R = 5.1 * U;
  const pts = [];
  let x0 = 1e9;
  let y0 = 1e9;
  let x1 = -1e9;
  let y1 = -1e9;
  for (let i = 0; i <= N; i++) {
    const h = 0.5 + (i / N) * 13.6;
    const cx = U * h * ax;
    const cy = -U * (e * h * ad + kz * (h * az + zl));
    const Ri = (radiusAt(h) + 1.0) * 1.55 * U;
    pts.push([cx, cy, Ri]);
    x0 = Math.min(x0, cx - Ri);
    x1 = Math.max(x1, cx + Ri);
    y0 = Math.min(y0, cy - Ri);
    y1 = Math.max(y1, cy + Ri);
  }
  void R;
  const ox = -x0 + 1;
  const oy = -y0 + 1;
  const cvs = mkCanvas(x1 - x0 + 2, y1 - y0 + 2);
  const c = cvs.getContext('2d');
  c.globalCompositeOperation = 'lighter';
  for (const [cx, cy, Ri] of pts) {
    const gr = c.createRadialGradient(ox + cx, oy + cy, 0, ox + cx, oy + cy, Ri);
    gr.addColorStop(0, `${P.glowPre}0.2)`);
    gr.addColorStop(0.45, `${P.glowPre}0.11)`);
    gr.addColorStop(1, `${P.glowPre}0)`);
    c.fillStyle = gr;
    c.fillRect(ox + cx - Ri, oy + cy - Ri, 2 * Ri, 2 * Ri);
  }
  return { cv: cvs, ox, oy, w: cvs.width, h: cvs.height };
}

// ---------------------------------------------------------------- the floor shadow

const SH_RGB = '10,5,18';

/**
 * The pin's silhouette laid on the floor away from the light: for each height along the axis, a floor ellipse as wide
 * as the pin there, thrown SH_T * z along the light. pts are in canvas units from the base centre.
 */
function shadowPlan(a, e, U, N) {
  const ax = a[0];
  const ad = a[1];
  const az = a[2];
  const sin2 = Math.sqrt(Math.max(0, 1 - az * az));
  const zl = liftOf(az);
  const pts = [];
  let x0 = 1e9;
  let y0 = 1e9;
  let x1 = -1e9;
  let y1 = -1e9;
  for (let i = 0; i <= N; i++) {
    const h = (i / N) * HIN;
    const r = radiusAt(h);
    const z = zl + az * h;
    const px = U * (ax * h + SH_T * z * SH_X);
    const py = -U * e * ad * h + U * SH_T * z * SH_Y;
    const f = Math.min(1, z / 12);
    pts.push({ px, py, r, z, gap: z - r * sin2, f, h });
    const R = (r * 1.6 + 3.2) * U;
    if (px - R < x0) x0 = px - R;
    if (px + R > x1) x1 = px + R;
    if (py - R * e < y0) y0 = py - R * e;
    if (py + R * e > y1) y1 = py + R * e;
  }
  // the contact patch under the base and along whatever touches the floor
  x0 = Math.min(x0, -4 * U);
  x1 = Math.max(x1, 4 * U);
  y0 = Math.min(y0, -4 * U * e);
  y1 = Math.max(y1, 4 * U * e);
  return { pts, x0, y0, x1, y1, N, sin2 };
}

function fadeFill(c, p0, p1, a0, a1) {
  const dx = p1.px - p0.px;
  const dy = p1.py - p0.py;
  if (dx * dx + dy * dy < 4) return `rgba(${SH_RGB},${((a0 + a1) / 2).toFixed(3)})`;
  return null;
}

/** Paint a shadow plan with the base centre at (ox, oy). The look's own tint is the dark violet; glow looks get a light pool. */
function paintShadow(c, pl, ox, oy, U, e, alpha, P, light) {
  const pts = pl.pts;
  const n = pts.length;
  const first = pts[0];
  const last = pts[n - 1];
  if (P && P.glowOn) {
    // black light: a dark shadow is invisible on the floor, so the pin throws a pool of its own light instead
    c.save();
    c.globalCompositeOperation = 'lighter';
    const stamp = (x, y, R, a) => {
      c.save();
      c.translate(x, y);
      c.scale(1, e);
      const gr = c.createRadialGradient(0, 0, 0, 0, 0, R);
      gr.addColorStop(0, `${P.glowPre}${(a * alpha).toFixed(3)})`);
      gr.addColorStop(0.5, `${P.glowPre}${(a * 0.4 * alpha).toFixed(3)})`);
      gr.addColorStop(1, `${P.glowPre}0)`);
      c.fillStyle = gr;
      c.fillRect(-R, -R, 2 * R, 2 * R);
      c.restore();
    };
    const step = light ? 3 : 2;
    for (let i = 0; i < n; i += step) {
      const p = pts[i];
      const near = Math.exp(-Math.max(0, p.gap) / 2.2);
      if (near < 0.05) continue;
      const R = (p.r * 1.7 + 1.7) * U;
      const w = (0.2 * near * Math.min(1, (pl.N > 0 ? (HIN / pl.N) * step * pl.sin2 + 0.5 : 1) / (p.r * 0.9 + 0.3)));
      // the pool sits on the floor under the body, not under the shadow offset
      const fx = ox + p.px - U * SH_T * p.z * SH_X * 0.85;
      const fy = oy + p.py - U * SH_T * p.z * SH_Y * 0.85;
      stamp(fx, fy, R, w);
    }
    // a hotter core right under the base
    stamp(ox, oy, 1.5 * U, 0.34);
    c.restore();
    return;
  }
  c.save();
  // [floor width in inches at f = 0, extra width per f, width kept per f, alpha]: the umbra is the pin's own width,
  // narrowing with height; the penumbras widen with it, as a shadow does with distance from what throws it
  const layers = light
    ? [[0.3, 2.4, 1, 0.07], [0.1, 1.0, 1, 0.12], [0, 0, 0.6, 0.3]]
    : [[0.3, 3.4, 1, 0.04], [0.25, 2.4, 1, 0.05], [0.15, 1.5, 1, 0.07], [0.05, 0.7, 1, 0.1], [0, 0, 0.6, 0.3]];
  for (const [w0, w1, keep, alphaL] of layers) {
    c.beginPath();
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      if (p.r < 0.03) continue;
      const R = Math.max(0.05, p.r * (1 - (1 - keep) * p.f) + w0 + w1 * p.f);
      const rx = R * U;
      c.moveTo(ox + p.px + rx, oy + p.py);
      c.ellipse(ox + p.px, oy + p.py, rx, Math.max(R * U * e, 0.3), 0, 0, TAU);
    }
    // darkest at the base, thinning toward the head
    const x0 = ox + first.px;
    const y0 = oy + first.py;
    const x1 = ox + last.px;
    const y1 = oy + last.py;
    const flat = fadeFill(c, first, last, alphaL * alpha, alphaL * alpha * 0.3);
    if (flat) c.fillStyle = flat;
    else {
      const gr = c.createLinearGradient(x0, y0, x1, y1);
      gr.addColorStop(0, `rgba(${SH_RGB},${(alphaL * alpha).toFixed(3)})`);
      gr.addColorStop(1, `rgba(${SH_RGB},${(alphaL * alpha * 0.32).toFixed(3)})`);
      c.fillStyle = gr;
    }
    c.fill();
  }
  // the contact: a tight dark patch where the body touches the floor
  const stamp = (x, y, R, a) => {
    c.save();
    c.translate(x, y);
    c.scale(1, e);
    const gr = c.createRadialGradient(0, 0, 0, 0, 0, R);
    gr.addColorStop(0, `rgba(${SH_RGB},${a.toFixed(3)})`);
    gr.addColorStop(0.6, `rgba(${SH_RGB},${(a * 0.6).toFixed(3)})`);
    gr.addColorStop(1, `rgba(${SH_RGB},0)`);
    c.fillStyle = gr;
    c.fillRect(-R, -R, 2 * R, 2 * R);
    c.restore();
  };
  const run = Math.max(0.3, (HIN / pl.N) * pl.sin2);
  const step = light ? 3 : 2;
  for (let i = 0; i < n; i += step) {
    const p = pts[i];
    if (p.r < 0.2 || p.gap > 2.2) continue;
    const R = (p.r * 1.12 + 0.35) * U;
    const w = 0.55 * Math.exp(-Math.max(0, p.gap) / 0.55) * Math.min(1, (run * step * 1.1) / (p.r * 0.9 + 0.3));
    // the contact sits under the body itself, not under the thrown shadow
    stamp(ox + p.px - U * SH_T * p.z * SH_X, oy + p.py - U * SH_T * p.z * SH_Y, R, w * alpha);
  }
  c.restore();
}

// ---------------------------------------------------------------- the pose key

const STEP = (1.5 * Math.PI) / 180;
const STAND = [0, 0, 1];
function quantAxis(axis) {
  const az = clamp(axis.az, 0, 1);
  const th = Math.acos(az);
  const ti = Math.round(th / STEP);
  if (ti === 0) return { key: 'S', a: STAND };
  const T = ti * STEP;
  const pi = Math.round(Math.atan2(axis.ad, axis.ax) / STEP);
  const Ph = pi * STEP;
  const st = Math.sin(T);
  return { key: `${ti}_${pi}`, a: [st * Math.cos(Ph), st * Math.sin(Ph), Math.cos(T)] };
}

// ---------------------------------------------------------------- the renderer

const RATIO = 1.07;
const LNR = Math.log(RATIO);

/** The two camera models: the floor's own foreshortening (true), or a real camera tilted down at the pins (pitched). */
export function pinView(mode, k0, s) {
  if (mode === 'true') return { e: k0 * s, kz: 1 };
  const phi = Math.atan(k0 * s);
  return { e: Math.sin(phi), kz: Math.cos(phi) };
}

/**
 * Options: ph (pin height in canvas units), pr (belly radius, unused), maxEntries and maxPixels (the sprite cache),
 * maxBuilds (optional: at most this many new sprites of lying or leaning poses per frame, between two calls of
 * beginFrame(); the rest are drawn as moving this frame and get their turn on a later one. No clock is used.
 * 0, the default, builds whatever is asked for. setBudget(n) changes it; 0 lifts it, as for a still picture).
 * deferred(): how many pins were drawn as moving this frame for want of budget.
 */
export function createPin3d({ ph, pr, maxEntries = 360, maxPixels = 30e6, maxBuilds = 0 }) {
  const cache = new Map();
  let pixels = 0;
  const stats = { hits: 0, misses: 0, built: 0, moving: 0 };
  const scratch = document.createElement('canvas');
  const mscratch = document.createElement('canvas');
  let budget = maxBuilds;
  let frameN = 0;
  let deferredN = 0;
  void pr;

  function fetch(key, make) {
    let v = cache.get(key);
    if (v) {
      cache.delete(key);
      cache.set(key, v);
      stats.hits++;
      return v;
    }
    stats.misses++;
    v = make();
    pixels += v.w * v.h;
    cache.set(key, v);
    while (cache.size > maxEntries || pixels > maxPixels) {
      const k0 = cache.keys().next().value;
      if (k0 === key) break;
      const old = cache.get(k0);
      pixels -= old.w * old.h;
      cache.delete(k0);
    }
    return v;
  }

  const qv = (x) => Math.max(1, Math.round(clamp(x, 0.05, 1.6) * 40));
  const scaleOf = (ctx) => {
    const t = ctx.getTransform();
    return Math.hypot(t.a, t.b) || 1;
  };
  const unit = (axis) => {
    const l = Math.hypot(axis.ax, axis.ad, axis.az) || 1;
    return [axis.ax / l, axis.ad / l, Math.max(0, axis.az) / l];
  };

  /** A pin in motion, painted straight into ctx: thick slices, five stops, no cache, no outline, no bloom. */
  function drawMoving(ctx, X, Y, axis, inch, m, e, kz, P, alpha, dim) {
    stats.moving++;
    const a = unit(axis);
    const g = geom(e, kz, a, inch);
    const Ud = inch * m;
    const sp = 6.5 / m;
    const nU = clamp(Math.ceil((HEAD_H * Ud) / 6.5), 9, 14);
    const nC = clamp(Math.ceil((HEAD_B * 1.6 * Ud) / 6.5), 4, 6);
    const wEnd = endOnW(g.ac);
    if (P.glowOn && dim < 0.6) movingHalo(ctx, X, Y, g, P, inch, alpha * (1 - dim));
    if (alpha >= 0.999 && dim <= 0.01 && wEnd <= 0) {
      ctx.save();
      paintBody(ctx, g, P, X, Y, false, nU, nC, sp, 0);
      ctx.restore();
      return;
    }
    // faded, darkened or end-on: paint into a scratch canvas first (overlapping slices must not show through, and the
    // end-on shading needs source-atop)
    const ex = extent(g);
    const pad = 3 / m + 1;
    const w = Math.ceil((ex.x1 - ex.x0 + 2 * pad) * m);
    const h = Math.ceil((ex.y1 - ex.y0 + 2 * pad) * m);
    if (mscratch.width < w || mscratch.height < h) {
      mscratch.width = Math.max(w, mscratch.width);
      mscratch.height = Math.max(h, mscratch.height);
    }
    const sc = mscratch.getContext('2d');
    sc.setTransform(1, 0, 0, 1, 0, 0);
    sc.globalCompositeOperation = 'source-over';
    sc.clearRect(0, 0, mscratch.width, mscratch.height);
    sc.setTransform(m, 0, 0, m, 0, 0);
    paintBody(sc, g, P, pad - ex.x0, pad - ex.y0, false, nU, nC, sp, wEnd);
    sc.setTransform(1, 0, 0, 1, 0, 0);
    if (dim > 0.01) {
      sc.globalCompositeOperation = 'source-atop';
      sc.fillStyle = `rgba(5,3,10,${clamp(dim, 0, 1)})`;
      sc.fillRect(0, 0, w, h);
      sc.globalCompositeOperation = 'source-over';
    }
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.drawImage(mscratch, 0, 0, w, h, X + ex.x0 - pad, Y + ex.y0 - pad, w / m, h / m);
    ctx.restore();
  }

  let dotCv = null;
  /** A cheap halo for a moving black-light pin: five additive dots along the axis. */
  function movingHalo(ctx, X, Y, g, P, inch, k) {
    if (!dotCv) {
      dotCv = mkCanvas(48, 48);
    }
    if (dotCv.pal !== P.id) {
      dotCv.pal = P.id;
      const c = dotCv.getContext('2d');
      c.clearRect(0, 0, 48, 48);
      const gr = c.createRadialGradient(24, 24, 0, 24, 24, 24);
      gr.addColorStop(0, `${P.glowPre}0.42)`);
      gr.addColorStop(0.45, `${P.glowPre}0.2)`);
      gr.addColorStop(1, `${P.glowPre}0)`);
      c.fillStyle = gr;
      c.fillRect(0, 0, 48, 48);
    }
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = k;
    for (let i = 0; i < 5; i++) {
      const h = 1.2 + i * 3.1;
      const R = (radiusAt(h) + 1.0) * 1.55 * inch;
      const cx = X + inch * h * g.ax;
      const cy = Y - inch * (g.e * h * g.ad + g.kz * (h * g.az + g.zl));
      ctx.drawImage(dotCv, cx - R, cy - R, 2 * R, 2 * R);
    }
    ctx.restore();
  }

  /**
   * Draw the pin with its base centre at (X, Y). axis = { ax, ad, az } (unit). s: scale of the pin here.
   * e, kz: the view. pal: the look's pin palette. alpha 0..1. dim 0..1 darkens.
   * moving: this pin is in motion, so a cheaper drawing will do. A pin at rest, standing or lying, is not moving.
   */
  function draw(ctx, X, Y, axis, s, e, kz, pal, alpha = 1, dim = 0, moving = false) {
    if (alpha <= 0.01) return;
    const P = parsePal(pal);
    const m = scaleOf(ctx);
    const inch = (ph * s) / HIN; // canvas units per inch
    if (moving) {
      drawMoving(ctx, X, Y, axis, inch, m, e, kz, P, alpha, dim);
      return;
    }
    const idx = Math.round(Math.log(Math.max(1e-3, inch * m)) / LNR);
    const Ub = Math.exp(idx * LNR);
    const qe = qv(e);
    const qk = qv(kz);
    const q = quantAxis(axis);
    const key = `b${P.id}|${qe}|${qk}|${idx}|${q.key}`;
    if (budget > 0 && q.key !== 'S' && !cache.has(key)) {
      if (frameN >= budget) {
        deferredN++;
        drawMoving(ctx, X, Y, axis, inch, m, e, kz, P, alpha, dim);
        return;
      }
      frameN++;
    }
    const spacing = q.key === 'S' ? 1.5 : 1.8;
    const spr = fetch(key, () => buildBody(P, qe / 40, qk / 40, q.a, Ub, spacing));
    const k = inch / Ub;
    const w = spr.w * k;
    const h = spr.h * k;
    const dx = X - spr.ox * k;
    const dy = Y - spr.oy * k;
    if (P.glowOn && dim < 0.6) {
      const Uh = Ub * HALO_F;
      const hs = fetch(`h${P.id}|${qe}|${qk}|${idx}|${q.key}`, () => buildHalo(P, qe / 40, qk / 40, q.a, Uh));
      const hk = inch / Uh;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = alpha * (1 - dim);
      ctx.drawImage(hs.cv, X - hs.ox * hk, Y - hs.oy * hk, hs.w * hk, hs.h * hk);
      ctx.restore();
    }
    if (dim > 0.01) {
      // a pin dropping into the pit: the same shape darkened
      if (scratch.width !== spr.w || scratch.height !== spr.h) {
        scratch.width = spr.w;
        scratch.height = spr.h;
      }
      const sc = scratch.getContext('2d');
      sc.globalCompositeOperation = 'source-over';
      sc.clearRect(0, 0, spr.w, spr.h);
      sc.drawImage(spr.cv, 0, 0);
      sc.globalCompositeOperation = 'source-atop';
      sc.fillStyle = `rgba(5,3,10,${clamp(dim, 0, 1)})`;
      sc.fillRect(0, 0, spr.w, spr.h);
      sc.globalCompositeOperation = 'source-over';
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.drawImage(scratch, dx, dy, w, h);
      ctx.restore();
      return;
    }
    if (alpha < 0.999) {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.drawImage(spr.cv, dx, dy, w, h);
      ctx.restore();
    } else ctx.drawImage(spr.cv, dx, dy, w, h);
  }

  /**
   * The pin's floor shadow: its silhouette laid on the floor away from the light (upper left of the screen), sharp
   * and dark at the base, softer and fainter toward the head, with a tight contact patch. A standing pin's is a
   * cached sprite; any other pose is painted live (a few ellipse fills). With a pal that glows (black light) the
   * shadow is a faint pool of the pin's own light instead. moving: fewer, coarser shapes.
   */
  function shadow(ctx, X, Y, axis, s, e, kz, alpha = 1, pal = null, moving = false) {
    if (alpha <= 0.01) return;
    void kz;
    const P = pal ? parsePal(pal) : null;
    const m = scaleOf(ctx);
    const inch = (ph * s) / HIN;
    const q = quantAxis(axis);
    if (q.key === 'S') {
      const idx = Math.round(Math.log(Math.max(1e-3, inch * m * 0.6)) / LNR);
      const Ub = Math.exp(idx * LNR);
      const qe = qv(e);
      const spr = fetch(`s${P && P.glowOn ? P.id : -1}|${qe}|${idx}`, () => {
        const pl = shadowPlan(STAND, qe / 40, Ub, 30);
        const pad = 2;
        const cvs = mkCanvas(pl.x1 - pl.x0 + 2 * pad, pl.y1 - pl.y0 + 2 * pad);
        const ox = -pl.x0 + pad;
        const oy = -pl.y0 + pad;
        paintShadow(cvs.getContext('2d'), pl, ox, oy, Ub, qe / 40, 1, P, false);
        return { cv: cvs, ox, oy, w: cvs.width, h: cvs.height };
      });
      const k = inch / Ub;
      ctx.save();
      ctx.globalAlpha = alpha;
      if (P && P.glowOn) ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(spr.cv, X - spr.ox * k, Y - spr.oy * k, spr.w * k, spr.h * k);
      ctx.restore();
      return;
    }
    const a = unit(axis);
    const pl = shadowPlan(a, e, inch, moving ? 16 : 30);
    paintShadow(ctx, pl, X, Y, inch, e, alpha, P, moving);
  }

  return {
    draw, shadow, stats,
    beginFrame() { frameN = 0; deferredN = 0; },
    setBudget(n) { budget = Math.max(0, n | 0); },
    deferred() { return deferredN; },
    clear() { cache.clear(); pixels = 0; },
    get size() { return cache.size; },
    get pixels() { return pixels; },
  };
}

export const PIN_PROFILE = { radiusAt, height: HIN };
