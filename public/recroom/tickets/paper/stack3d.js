// The corner stack of tickets as a small, real, lit 3D scene (CONTRACT 37): a fanfold pile and a
// rubber-banded brick for every 100, drawn by render.js (the same paper, shaders, shadows and paper
// colours as the 3D strip) on a transparent WebGL canvas. The pile is folded back and forth at the
// perforations, printed face up on top; new pleats drop onto it when a bundle lands. Nothing runs
// while it is still: it renders once per change and only runs a frame loop while something moves.
//
//   const s3 = createStack3D(canvas, { seed: 1, flipped: false });   // s3.ok false: no WebGL2, paint 2D
//   s3.resize(190, 120, dpr);
//   s3.set({ count: 57, runs: [{ paper: 'buff', n: 20 }, { paper: 'pink', n: 37 }] });
//   s3.land(64, runs);        // the new pleats drop on the pile, bounce a little, and settle
//   s3.hop();                 // a small hop of the whole pile
//   s3.landPoint();           // { x, y } css px on the canvas: the top of the pile, where a bundle lands
//   s3.dispose();
//
// Pure helpers for tests: `packPile`, `paperRuns`. Touches `document` only inside createStack3D.

import { createPaperRenderer } from './render.js';
import { TICKET_W, TICKET_H } from './sim.js';
import { paperOf as paperPalette } from '../fanfold.js';

export const C = 3; // render columns across a ticket
export const R = 12; // render rows along it
export const V = C * (R + 1);
export const MAX_BRICKS = 5;
export const MAX_PILE = 99;
export const BRICK_SHEETS = 50; // a brick of 100 tickets is drawn as this many sheets (at 1 px a ticket they cannot be told apart)
const MAX_TICKETS = MAX_BRICKS * BRICK_SHEETS + MAX_PILE + 4;
const DEG = Math.PI / 180;
const PITCH_PILE = 0.0003; // m between tickets in the pile, at least; the air in a loose pile (AIR) adds about 0.14 mm a ticket on average
const AIR = 2.4;
const PILE_STEP = PITCH_PILE * (1 + AIR * 0.2); // a ticket's mean height in the pile
const PITCH_BRICK = 0.0004; // 50 sheets = 2 cm, the thickness of 100 real tickets // squeezed square under the rubber band
const LIFT = 0.0004;
const HALF_T = 0.00015;
const DROP_H = 0.04; // m above the pile the new pleats are let go
const MAX_FALL = 24; // pleats animated when a bundle lands; the rest of a bigger bundle is just there
const PILE_X = -0.043;
const BRICK_X = 0.043;
const BRICK_SLOTS = [
  { x: 0, z: 0, up: 0 },
  { x: 0, z: 0.0275, up: 0 },
  { x: 0, z: -0.0275, up: 0 },
  { x: 0, z: 0.0138, up: 1 },
  { x: 0, z: -0.0138, up: 1 },
];

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function whole(n) {
  const x = Math.floor(Number(n));
  return Number.isFinite(x) && x > 0 ? x : 0;
}

// `runs` (oldest first) fitted to `total` tickets: padded with buff at the front when short, trimmed from the
// newest end when long. Returns clean runs.
export function paperRuns(runs, total) {
  const out = [];
  let sum = 0;
  for (const r of Array.isArray(runs) ? runs : []) {
    const n = whole(r && r.n);
    if (n > 0) {
      out.push({ paper: typeof r.paper === 'string' ? r.paper : 'buff', n });
      sum += n;
    }
  }
  const t = whole(total);
  if (sum < t) out.unshift({ paper: 'buff', n: t - sum });
  let over = sum - t;
  while (over > 0 && out.length) {
    const last = out[out.length - 1];
    const cut = Math.min(last.n, over);
    last.n -= cut;
    over -= cut;
    if (last.n === 0) out.pop();
  }
  return out;
}

// The paper of the ticket at overall index `i` (oldest 0) in fitted runs.
function paperAt(runs, i) {
  let at = 0;
  for (const r of runs) {
    at += r.n;
    if (i < at) return r.paper;
  }
  return runs.length ? runs[runs.length - 1].paper : 'buff';
}
// The paper most of tickets [from, from + 100) are.
function paperOfBlock(runs, from) {
  const tally = {};
  let at = 0;
  for (const r of runs) {
    const lo = Math.max(at, from);
    const hi = Math.min(at + r.n, from + 100);
    if (hi > lo) tally[r.paper] = (tally[r.paper] || 0) + (hi - lo);
    at += r.n;
  }
  let best = 'buff';
  let most = 0;
  for (const k of Object.keys(tally)) if (tally[k] > most) { most = tally[k]; best = k; }
  return best;
}

// ----- the geometry ---------------------------------------------------------------------------------

// Fold n tickets into a fanfold block and write their render vertices.
//   pos, nrm   Float32Array, V * 3 floats per ticket, from ticket `t0`
//   o          { n, pitch, jx, jz, jyaw, seed, x, y, z, yaw, slump, dy, tilt }
//     dy[k]    extra height of ticket k (m), tilt[k] its rocking (rad); optional
// The strip is one piece of paper folded at every perforation: ticket k runs one way, k + 1 comes back,
// and the fold between them is shared. The top ticket is face up (printed side), so the printed side of
// ticket k is up when (n - 1 - k) is even.
export function packPile(pos, nrm, t0, o) {
  const n = o.n | 0;
  if (n <= 0) return { top: o.y, bottom: o.y };
  const L = TICKET_H, W = TICKET_W;
  const rnd = mulberry32((o.seed | 0) * 7919 + 17);
  const cxs = new Float64Array(n), czs = new Float64Array(n), yws = new Float64Array(n), ys = new Float64Array(n);
  const small = n < 10 ? 1.8 : 1;
  let cx = 0, cz = 0, yw = 0, lift = 0;
  const slumpN = o.slump ? Math.min(4, Math.floor(n / 7)) : 0;
  for (let k = 0; k < n; k++) {
    cx = cx * 0.8 + (rnd() * 2 - 1) * o.jx * small;
    cz = cz * 0.8 + (rnd() * 2 - 1) * o.jz * small;
    yw = yw * 0.8 + (rnd() * 2 - 1) * o.jyaw * small;
    let sx = 0, sy = 0;
    const fromTop = n - 1 - k;
    if (fromTop < slumpN) {
      // the last few pleats have slid off to one side and turned a little
      sx = -(slumpN - fromTop) * 0.0026;
      sy = (slumpN - fromTop) * 0.045;
    }
    cxs[k] = cx + sx;
    czs[k] = cz + (slumpN && fromTop < slumpN ? (slumpN - fromTop) * 0.0009 : 0);
    yws[k] = yw + sy;
    // a loose pile has air in it: some pleats stand a little off the one below, and the fold between them opens
    const r4 = rnd();
    lift += o.pitch * (1 + (o.air || 0) * r4 * r4 * r4 * r4);
    ys[k] = o.y + LIFT + lift - o.pitch + (o.dy ? o.dy[k] : 0);
  }
  const cy = Math.cos(o.yaw || 0), sy2 = Math.sin(o.yaw || 0);
  // chord ends of each ticket
  const ax = new Float64Array(n), az = new Float64Array(n), bx = new Float64Array(n), bz = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const s = k % 2 === 0 ? 1 : -1;
    const dx = Math.cos(yws[k]) * s * (L / 2), dz = Math.sin(yws[k]) * s * (L / 2);
    ax[k] = cxs[k] - dx; az[k] = czs[k] - dz;
    bx[k] = cxs[k] + dx; bz[k] = czs[k] + dz;
  }
  // the joint between k and k + 1: where both ends meet (a little outside, the fold bulges), at the height between
  const jx = new Float64Array(n), jz = new Float64Array(n), jy = new Float64Array(n);
  for (let k = 0; k < n - 1; k++) {
    const s = k % 2 === 0 ? 1 : -1;
    jx[k] = (bx[k] + ax[k + 1]) / 2 + s * 0.0006;
    jz[k] = (bz[k] + az[k + 1]) / 2;
    jy[k] = (ys[k] + ys[k + 1]) / 2;
  }
  let top = -1, bot = 1;
  const px = new Float64Array(V), py = new Float64Array(V), pz = new Float64Array(V);
  for (let k = 0; k < n; k++) {
    // The mesh's rows run from the right-hand end to the left-hand one, so every printed face reads the
    // same way up on the pile (tickets that run the other way round are face down, and hidden).
    const s = k % 2 === 0 ? 1 : -1; // +1: this ticket's A end (joint with k - 1) is on the left
    const rightJ = s > 0 ? k < n - 1 : k > 0; // is there a joint at the right-hand end
    const leftJ = s > 0 ? k > 0 : k < n - 1;
    const jRight = s > 0 ? k : k - 1, jLeft = s > 0 ? k - 1 : k;
    const A = rightJ ? [jx[jRight], jz[jRight]] : [s > 0 ? bx[k] : ax[k], s > 0 ? bz[k] : az[k]];
    const B = leftJ ? [jx[jLeft], jz[jLeft]] : [s > 0 ? ax[k] : bx[k], s > 0 ? az[k] : bz[k]];
    let lx = B[0] - A[0], lz = B[1] - A[1];
    const ll = Math.hypot(lx, lz) || 1;
    lx /= ll; lz /= ll;
    const faceUp = (n - 1 - k) % 2 === 0;
    // width direction: face up -> (L x up) = (-lz, 0, lx)
    const wx = faceUp ? -lz : lz, wz = faceUp ? lx : -lx;
    const hasA = rightJ, hasB = leftJ;
    const yA = hasA ? jy[jRight] : ys[k], yB = hasB ? jy[jLeft] : ys[k];
    const tilt = o.tilt ? o.tilt[k] : 0;
    // card stock curls a little: each ticket has its own bow along and across
    const kr = mulberry32((o.seed | 0) * 131 + k * 977 + 5);
    const bow = (kr() * 2 - 1) * 0.0004 + 0.00035;
    const cup = (kr() * 2 - 1) * 0.00028;
    const tipUp = !hasB ? 0.0016 + kr() * 0.0014 : 0;
    const tipUpA = !hasA ? 0.0006 + kr() * 0.0008 : 0;
    for (let j = 0; j <= R; j++) {
      const t = j / R;
      const e0 = Math.max(0, 1 - t / 0.17), e1 = Math.max(0, 1 - (1 - t) / 0.17);
      let y = ys[k] + (hasA ? (yA - ys[k]) * e0 * e0 : 0) + (hasB ? (yB - ys[k]) * e1 * e1 : 0);
      y += bow * (1 - (2 * t - 1) * (2 * t - 1));
      y += tipUp * t * t * t * t + tipUpA * (1 - t) * (1 - t) * (1 - t) * (1 - t);
      y += tilt * (0.5 - t) * L;
      const hx = A[0] + (B[0] - A[0]) * t, hz = A[1] + (B[1] - A[1]) * t;
      for (let c = 0; c < C; c++) {
        const w = (c - (C - 1) / 2) * (W / 2) * 2 / (C - 1);
        const i = j * C + c;
        px[i] = hx + wx * w;
        pz[i] = hz + wz * w;
        py[i] = y + cup * Math.abs(c - 1);
      }
    }
    // to the world: turn the whole block about its middle, move it
    const base = (t0 + k) * V * 3;
    for (let i = 0; i < V; i++) {
      const X = o.x + px[i] * cy - pz[i] * sy2;
      const Z = o.z + px[i] * sy2 + pz[i] * cy;
      pos[base + i * 3] = X; pos[base + i * 3 + 1] = Math.max(py[i], 0.0002); pos[base + i * 3 + 2] = Z;
      if (py[i] > top) top = py[i];
      if (py[i] < bot) bot = py[i];
    }
    // normals the way sim.fillMesh does it: sum of the triangle normals at each vertex
    for (let i = 0; i < V * 3; i++) nrm[base + i] = 0;
    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C - 1; c++) {
        const i0 = r * C + c, i1 = r * C + c + 1, i2 = (r + 1) * C + c + 1, i3 = (r + 1) * C + c;
        for (const [a, b, d] of [[i0, i1, i2], [i0, i2, i3]]) {
          const A3 = base + a * 3, B3 = base + b * 3, D3 = base + d * 3;
          const e1x = pos[B3] - pos[A3], e1y = pos[B3 + 1] - pos[A3 + 1], e1z = pos[B3 + 2] - pos[A3 + 2];
          const e2x = pos[D3] - pos[A3], e2y = pos[D3 + 1] - pos[A3 + 1], e2z = pos[D3 + 2] - pos[A3 + 2];
          const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
          for (const q of [A3, B3, D3]) { nrm[q] += nx; nrm[q + 1] += ny; nrm[q + 2] += nz; }
        }
      }
    }
    for (let i = 0; i < V; i++) {
      const q = base + i * 3;
      const l = Math.hypot(nrm[q], nrm[q + 1], nrm[q + 2]) || 1;
      nrm[q] /= l; nrm[q + 1] /= l; nrm[q + 2] /= l;
    }
  }
  return { top: o.y + LIFT + (n - 1) * o.pitch + 0.0008, bottom: o.y };
}

// A rubber band round a brick: a flat ribbon swept along a rounded rectangle in the brick's cross-section
// plane (y up, z across), at local x = bx. Writes 10 floats per vertex (pos, normal, rgb, gloss) and indices.
function bandMesh(o, out) {
  const N = 56, K = 8;
  const hz = o.hz, y0 = o.y0, y1 = o.y1;
  const rc = Math.min(0.0032, (y1 - y0) / 2.2, hz);
  const wHalf = 0.0023, th = 0.00085;
  const col = o.rgb;
  // loop in (z, y), counter-clockwise seen from +x; with outward normals
  const pts = [];
  const nrmv = [];
  const corner = (cz, cyy, a0) => {
    for (let i = 0; i <= 6; i++) {
      const a = a0 + (i / 6) * (Math.PI / 2);
      pts.push([cz + Math.cos(a) * rc, cyy + Math.sin(a) * rc]);
      nrmv.push([Math.cos(a), Math.sin(a)]);
    }
  };
  corner(hz - rc, y1 - rc, 0); // top front (z+, y+)
  corner(-hz + rc, y1 - rc, Math.PI / 2);
  corner(-hz + rc, y0 + rc, Math.PI);
  corner(hz - rc, y0 + rc, Math.PI * 1.5);
  const M = pts.length;
  const cs = Math.cos(o.yaw), sn = Math.sin(o.yaw);
  const base = out.v.length / 10;
  // cross-section: a rounded rectangle, K points (x across the width, r radial)
  const sec = [];
  for (let i = 0; i < K; i++) {
    const a = (i / K) * Math.PI * 2;
    const cx = Math.cos(a), cr = Math.sin(a);
    // superellipse-ish: flat sides, soft edges
    const sx = Math.sign(cx) * Math.pow(Math.abs(cx), 0.45), sr = Math.sign(cr) * Math.pow(Math.abs(cr), 0.45);
    sec.push([sx * wHalf, sr * th * 0.5, cx, cr]);
  }
  for (let m = 0; m < M; m++) {
    const [pz, py] = pts[m];
    const [nz, ny] = nrmv[m];
    for (let i = 0; i < K; i++) {
      const [dxm, drm, ncx, ncr] = sec[i];
      // local position
      const lx = o.bx + dxm;
      const lz = pz + nz * drm;
      const ly = py + ny * drm;
      // normal: radial part along the loop normal, width part along x
      let nlx = ncx * 0.35, nlz = nz * ncr, nly = ny * ncr;
      const nl = Math.hypot(nlx, nlz, nly) || 1;
      nlx /= nl; nlz /= nl; nly /= nl;
      const X = o.x + lx * cs - lz * sn, Z = o.z + lx * sn + lz * cs;
      const NX = nlx * cs - nlz * sn, NZ = nlx * sn + nlz * cs;
      out.v.push(X, o.y + ly, Z, NX, nly, NZ, col[0], col[1], col[2], 0.75);
    }
  }
  for (let m = 0; m < M; m++) {
    const m2 = (m + 1) % M;
    for (let i = 0; i < K; i++) {
      const i2 = (i + 1) % K;
      const a = base + m * K + i, b = base + m * K + i2, c = base + m2 * K + i, d = base + m2 * K + i2;
      out.i.push(a, b, d, a, d, c);
    }
  }
}

function hex(h) {
  return [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
}

// ----- the camera -------------------------------------------------------------------------------------
const BOX = { x0: -0.082, x1: 0.08, y0: 0, y1: 0.05, z0: -0.042, z1: 0.042 };

// A camera fitted to a w x h canvas, and the projection that goes with it (css px).
export function stackCamera(w, h) {
  const az = 20 * DEG, el = 38 * DEG, fov = 16;
  const dirv = [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];
  const target = [0.002, 0.016, 0];
  const fv = fov * DEG;
  const tn = Math.tan(fv / 2);
  const asp = w / h;
  const fwd = [-dirv[0], -dirv[1], -dirv[2]];
  let sx = [fwd[2] * 0 - fwd[1] * 0, 0, 0];
  // right = fwd x up
  sx = [fwd[1] * 0 - fwd[2] * 1, fwd[2] * 0 - fwd[0] * 0, fwd[0] * 1 - fwd[1] * 0];
  const sl = Math.hypot(sx[0], sx[1], sx[2]) || 1;
  const right = [sx[0] / sl, sx[1] / sl, sx[2] / sl];
  const up = [right[1] * fwd[2] - right[2] * fwd[1], right[2] * fwd[0] - right[0] * fwd[2], right[0] * fwd[1] - right[1] * fwd[0]];
  const corners = [];
  for (const x of [BOX.x0, BOX.x1]) for (const y of [BOX.y0, BOX.y1]) for (const z of [BOX.z0, BOX.z1]) corners.push([x, y, z]);
  const ext = (d) => {
    const eye = [target[0] + dirv[0] * d, target[1] + dirv[1] * d, target[2] + dirv[2] * d];
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const p of corners) {
      const r = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]];
      const z = r[0] * fwd[0] + r[1] * fwd[1] + r[2] * fwd[2];
      const nx = (r[0] * right[0] + r[1] * right[1] + r[2] * right[2]) / z / tn / asp;
      const ny = (r[0] * up[0] + r[1] * up[1] + r[2] * up[2]) / z / tn;
      x0 = Math.min(x0, nx); x1 = Math.max(x1, nx); y0 = Math.min(y0, ny); y1 = Math.max(y1, ny);
    }
    return { eye, x0, x1, y0, y1 };
  };
  const mx = 1 - 3 / (w / 2), my = 1 - 3 / (h / 2); // a few px of margin
  let lo = 0.1, hi = 3;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const e = ext(mid);
    if (e.x1 - e.x0 <= 2 * mx && e.y1 - e.y0 <= 2 * my) hi = mid; else lo = mid;
  }
  const d = hi;
  const e = ext(d);
  const shift = [-(e.x0 + e.x1) / 2, -(e.y0 + e.y1) / 2];
  const cam = { eye: e.eye, target, fov, up: [0, 1, 0], shift, near: d * 0.2, far: d * 4, faceShadow: 0, floor: 'carpet' };
  const project = (p) => {
    const r = [p[0] - cam.eye[0], p[1] - cam.eye[1], p[2] - cam.eye[2]];
    const z = r[0] * fwd[0] + r[1] * fwd[1] + r[2] * fwd[2];
    const nx = (r[0] * right[0] + r[1] * right[1] + r[2] * right[2]) / z / tn / asp + shift[0];
    const ny = (r[0] * up[0] + r[1] * up[1] + r[2] * up[2]) / z / tn + shift[1];
    return { x: (nx * 0.5 + 0.5) * w, y: (0.5 - ny * 0.5) * h };
  };
  return { cam, project };
}

// ----- the landing: tickets as little falling bodies ---------------------------------------------------
// Each ticket of the pile has an offset above where it rests (`off`), a speed and a rocking tilt; a landing
// squeezes the whole pile a touch (`eps`, a fraction of its height, on a spring). Pure, for the tests.
export function createBodies(size = MAX_PILE + 2) {
  const B = {
    off: new Float64Array(size), vel: new Float64Array(size), rock: new Float64Array(size), rockV: new Float64Array(size),
    eps: 0, epsV: 0,
    fallFrom: size + 1, // tickets at or above this index are the dropped pleats
    clear() {
      B.off.fill(0); B.vel.fill(0); B.rock.fill(0); B.rockV.fill(0);
      B.eps = B.epsV = 0;
      B.fallFrom = size + 1;
    },
    // pleats fallFrom .. rem - 1 are let go `dH` above where they rest, one above the other
    drop(rem, falling, dH) {
      B.fallFrom = rem - falling;
      for (let k = B.fallFrom; k < rem; k++) {
        B.off[k] = dH + (k - B.fallFrom) * 0.0011;
        B.vel[k] = -0.15;
        B.rock[k] = (((k * 5) % 7) - 3) * 0.045;
      }
    },
    // every ticket of an n-ticket pile jumps, the top ones most
    hop(n) {
      for (let k = 0; k < n; k++) {
        B.vel[k] = 0.32 * (0.35 + 0.65 * (k / Math.max(1, n)));
        B.off[k] = 1e-5;
      }
      B.fallFrom = size + 1;
    },
    // advance by dt seconds over n tickets; true while anything still moves
    step(dt, n) {
      const g = 3.2, drag = 1.6, rest = 0.2;
      const { off, vel, rock, rockV } = B;
      let active = false;
      let impact = 0;
      for (let k = 0; k < n; k++) {
        if (off[k] !== 0 || vel[k] !== 0) {
          vel[k] += (-g - drag * vel[k]) * dt * (off[k] > 0 || vel[k] > 0 ? 1 : 0);
          off[k] += vel[k] * dt;
          if (off[k] <= 0) {
            if (vel[k] < -0.04) {
              impact = Math.max(impact, -vel[k]);
              vel[k] = -vel[k] * rest;
            } else vel[k] = 0;
            off[k] = 0;
          }
        }
        // paper never passes through the sheet below it
        if (k > 0 && off[k] < off[k - 1]) {
          const v = (vel[k] + vel[k - 1]) / 2;
          off[k] = off[k - 1];
          vel[k] = v;
        }
        // rocking: a sprung, damped tilt
        rockV[k] += (-420 * rock[k] - 9 * rockV[k]) * dt;
        rock[k] += rockV[k] * dt;
        if (Math.abs(off[k]) > 2e-5 || Math.abs(vel[k]) > 4e-3 || Math.abs(rock[k]) > 4e-4 || Math.abs(rockV[k]) > 4e-3) active = true;
      }
      if (impact > 0) {
        B.epsV += impact * 0.8;
        // a landing rocks the sheets that came down
        for (let k = Math.max(0, B.fallFrom); k < n; k++) rockV[k] += (((k * 7) % 5) - 2) * 0.12 * impact;
      }
      B.epsV += (-1500 * B.eps - 34 * B.epsV) * dt;
      B.eps += B.epsV * dt;
      if (Math.abs(B.eps) > 3e-4 || Math.abs(B.epsV) > 3e-3) active = true;
      return active;
    },
  };
  return B;
}

// ----- the scene ---------------------------------------------------------------------------------------
export function createStack3D(canvas, { seed = 1, flipped = false } = {}) {
  const dead = { ok: false, resize() {}, set() {}, land() {}, hop() {}, landPoint: () => null, project: () => null, setTimeScale() {}, dispose() {}, busy: false };
  if (typeof document === 'undefined' || !canvas || typeof canvas.getContext !== 'function') return dead;
  const nTriPer = R * (C - 1) * 2;
  const triSlot = new Uint32Array(MAX_TICKETS * nTriPer * 3);
  for (let k = 0; k < MAX_TICKETS; k++) {
    let t = k * nTriPer;
    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C - 1; c++) {
        const s = (rr, cc) => k * V + rr * C + cc;
        triSlot.set([s(r, c), s(r, c + 1), s(r + 1, c + 1)], t * 3); t++;
        triSlot.set([s(r, c), s(r + 1, c + 1), s(r + 1, c)], t * 3); t++;
      }
    }
  }
  const P = new Float32Array(MAX_TICKETS * V * 3);
  const N = new Float32Array(MAX_TICKETS * V * 3);
  const paperOf = new Uint8Array(MAX_TICKETS);
  let nT = 0;
  let version = 1;
  let dirty = true;
  const sim = {
    dims: { C, R, V, dx: TICKET_W / (C - 1), dr: TICKET_H / R, TW: TICKET_W, TH: TICKET_H },
    params: { maxTickets: MAX_TICKETS, floorY: 0, faceZ: -10, slot: { x: 0, y: 0, z: 0, w: 0.034 } },
    paperOf,
    triSlot,
    get triangles() { return nT * nTriPer; },
    get version() { return version; },
    fillMesh(pos, nrm) {
      const n = nT * V;
      pos.set(P.subarray(0, n * 3));
      nrm.set(N.subarray(0, n * 3));
      return n;
    },
  };
  let rend;
  try {
    rend = createPaperRenderer(canvas, sim, { papers: ['buff'], seed, transparent: true, faceShadow: 0, texScale: 3, keyShadow: 1024, skyShadow: 512, halfThickness: HALF_T, keyDir: [0.36, 0.84, 0.42], softness: 0.0022, aoRadius: 0.012 });
  } catch {
    return dead;
  }

  let W = 190, H = 120, dpr = 1;
  let view = stackCamera(W, H);
  const papers = ['buff']; // names in use, index = paperOf value (the renderer starts with buff)
  let count = 0;
  let runs = [];
  let bricksKey = '';
  let nBricks = 0;
  let brickTickets = 0;
  let pileN = 0;
  let pileTop = 0.002;
  let raf = 0;
  let gone = false;
  let lastT = 0;
  let stats = { renders: 0, lastMs: 0, buildMs: 0 };

  // the pile's tickets as falling bodies, for the landing and the hop
  const B = createBodies();
  const { off, rock } = B;
  const dyArr = new Float32Array(MAX_PILE + 2);
  let moving = false;
  let simT = 0; // seconds of landing so far
  let timeScale = 1; // dev: slow motion

  function paperIndex(name) {
    let i = papers.indexOf(name);
    if (i < 0) {
      if (papers.length >= 8) return 0;
      papers.push(name);
      rend.setPapers(papers);
      i = papers.length - 1;
    }
    return i;
  }

  function buildBricks(fit) {
    const hundreds = Math.floor(count / 100);
    const drawn = Math.min(MAX_BRICKS, hundreds);
    const key = hundreds + '|' + fit.map((r) => r.paper + r.n).join(',');
    if (key === bricksKey) return;
    bricksKey = key;
    dirty = true;
    nBricks = drawn;
    brickTickets = drawn * BRICK_SHEETS;
    const vb = [], ib = [];
    for (let i = 0; i < drawn; i++) {
      const block = hundreds - drawn + i;
      const paper = paperOfBlock(fit, block * 100);
      const pi = paperIndex(paper);
      const sl = BRICK_SLOTS[i];
      const r = mulberry32(seed * 31 + i * 101 + 3);
      const x = BRICK_X + sl.x + (r() * 2 - 1) * 0.0022;
      const z = sl.z + (r() * 2 - 1) * 0.0007;
      const yaw = (r() * 2 - 1) * 0.045;
      const y0 = sl.up ? 0.0214 : 0.0004;
      packPile(P, N, i * BRICK_SHEETS, { n: BRICK_SHEETS, pitch: PITCH_BRICK, jx: 0.00028, jz: 0.00022, jyaw: 0.0016, seed: seed * 13 + i * 7 + 1, x, y: y0, z, yaw, slump: false });
      for (let k = 0; k < BRICK_SHEETS; k++) paperOf[i * BRICK_SHEETS + k] = pi;
      const top = y0 + LIFT + (BRICK_SHEETS - 1) * PITCH_BRICK + 0.0008;
      bandMesh({ x, z, yaw, y: 0, bx: (r() * 2 - 1) * 0.0035 + 0.0, hz: TICKET_W / 2 + 0.0011, y0: y0 - 0.0004, y1: top + 0.0004, rgb: hex(PAPER_BAND(paper)) }, { v: vb, i: ib });
    }
    rend.setProps(new Float32Array(vb), new Uint32Array(ib));
  }

  function buildPile(fit) {
    const rem = count % 100;
    pileN = rem;
    const first = Math.floor(count / 100) * 100;
    for (let k = 0; k < rem; k++) {
      const pi = paperIndex(paperAt(fit, first + k));
      if (paperOf[brickTickets + k] !== pi) { paperOf[brickTickets + k] = pi; dirty = true; }
    }
    // squeeze: the pile is lower by eps of its height; the dropped pleats ride on it
    const seat = Math.min(B.fallFrom, rem);
    for (let k = 0; k < rem; k++) dyArr[k] = off[k] - B.eps * Math.min(k, seat) * PILE_STEP;
    if (rem > 0) {
      const info = packPile(P, N, brickTickets, { n: rem, pitch: PITCH_PILE, air: AIR, jx: 0.0011, jz: 0.0009, jyaw: 0.012, seed: seed * 17 + 5, x: PILE_X, y: 0, z: 0.001, yaw: -0.05, slump: true, dy: dyArr, tilt: rock });
      pileTop = info.top;
    } else pileTop = 0.0016;
    if (nT !== brickTickets + rem) dirty = true;
    nT = brickTickets + rem;
  }

  function drawNow() {
    if (gone) return;
    const t0 = performance.now();
    const fit = paperRuns(runs, count);
    buildBricks(fit);
    buildPile(fit);
    if (dirty) { version++; dirty = false; }
    stats.buildMs = performance.now() - t0;
    rend.render(view.cam);
    stats.renders++;
    stats.lastMs = performance.now() - t0;
  }

  function resize(w, h, d) {
    W = w; H = h; dpr = d || 1;
    rend.resize(w, h, dpr);
    view = stackCamera(w, h);
    drawNow();
  }

  function set({ count: c = 0, runs: r = [] } = {}) {
    if (gone) return;
    // the same count while pleats are still falling: only the paper colours may change, the landing goes on
    if (moving && whole(c) === count) {
      runs = Array.isArray(r) ? r : runs;
      return;
    }
    stopAnim();
    count = whole(c);
    runs = Array.isArray(r) ? r : [];
    B.clear();
    drawNow();
  }

  function frame(now) {
    raf = 0;
    if (gone) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000)) * timeScale;
    lastT = now;
    simT += dt;
    let active = false;
    const sub = 1 / 240;
    for (let t = 0; t < dt; t += sub) active = B.step(Math.min(sub, dt - t), pileN) || active;
    if (simT > 1.8) active = false;
    if (!active) {
      B.clear();
      moving = false;
    }
    drawNow();
    if (moving) raf = requestAnimationFrame(frame);
  }
  function startAnim() {
    simT = 0;
    lastT = performance.now();
    moving = true;
    if (!raf) raf = requestAnimationFrame(frame);
  }
  function stopAnim() {
    moving = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  // A bundle lands: `newCount` is the new total. The new pleats start above the pile and fall onto it.
  function land(newCount, r) {
    if (gone) return;
    const before = count;
    stopAnim();
    runs = Array.isArray(r) ? r : runs;
    count = whole(newCount);
    B.clear();
    const rem = count % 100;
    const crossed = Math.floor(count / 100) > Math.floor(before / 100);
    const baseRem = crossed ? 0 : before % 100;
    const added = Math.max(0, rem - baseRem);
    if (added === 0 || count <= before) {
      // nothing new on the pile (a brick formed, or the count did not grow): a small hop will do
      drawNow();
      if (count > before) hop();
      return;
    }
    const falling = Math.min(added, MAX_FALL);
    // the pile's top (without the new pleats) decides how high they start
    const dH = dropHeightFor(baseRem);
    B.drop(rem, falling, dH);
    startAnim();
    drawNow();
  }

  function hop() {
    if (gone || pileN === 0) return;
    stopAnim();
    B.hop(pileN);
    startAnim();
  }

  // where on the canvas (css px) the pleats of the next bundle are let go: above the top of the pile
  function dropHeightFor(rem) {
    const top = rem > 0 ? LIFT + (rem - 1) * PILE_STEP + 0.0008 : 0.0016;
    let h = DROP_H;
    while (h > 0.012 && view.project([PILE_X, top + h, 0]).y < 12) h -= 0.004;
    return h;
  }
  function dropHeight() {
    const top = Math.max(pileTop, 0.004);
    let h = DROP_H;
    while (h > 0.012 && view.project([PILE_X, top + h, 0]).y < 12) h -= 0.004; // a tall pile: let go lower, inside the canvas
    return h;
  }
  function landPoint(above = dropHeight()) {
    return view.project([PILE_X, Math.max(pileTop, 0.004) + above, 0]);
  }

  function dispose() {
    gone = true;
    stopAnim();
    try { rend.dispose(); } catch { /* ignore */ }
    try {
      const ext = rend.gl.getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
    } catch { /* ignore */ }
  }

  return {
    ok: true,
    resize, set, land, hop, landPoint, dispose,
    get busy() { return moving; },
    setTimeScale(v) { timeScale = Number(v) > 0 ? Number(v) : 1; },
    get stats() { return stats; },
    get pileTop() { return pileTop; },
    project: (p) => view.project(p),
    _rend: rend,
    _bodies: B,
  };
}

// the rubber band's colour for a paper (fanfold.js's PAPERS[..].band)
function PAPER_BAND(name) {
  return paperPalette(name).band;
}
