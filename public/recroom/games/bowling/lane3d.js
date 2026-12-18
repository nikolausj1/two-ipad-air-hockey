// Bowling in true 3D: the lane, the room and their paint. Mesh arrays and 2D canvases (no GL). See
// docs/rec-room/CONTRACT-bowling3d.md section 3.
//
// World: the lane frame of tuning.js, z up from the lane's surface. Every static piece is one merged
// mesh whose vertices carry (material, r, g, b) in `extra`; the materials are numbered in scene3d.js
// (WORLD_FS): 1 approach boards, 2 gutter, 3 pit, 4 cushion, 5 kickback, 6 capping and neighbours'
// wood, 7 the masking unit's wall, 8 painted part, 9 metal, 10 light, 11 scoreboard, 12 enamel.

import { LOOK, BALLS } from './theme.js';
import { createView, wallUnit, bakeBallTex, TEX_W, TEX_H } from './view.js';

const TAU = Math.PI * 2;

/** sRGB hex to linear [r, g, b]. */
export function lin(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  const f = (v) => Math.pow(v / 255, 2.2);
  return [f((n >> 16) & 255), f((n >> 8) & 255), f(n & 255)];
}

/** Where the room ends: floor and wall, in lane px. */
export function extent(geo) {
  return { XL: geo.cx - 1700, XR: geo.cx + 1700, YB: geo.L + 30 * geo.lw };
}

// ------------------------------------------------------------------ a tiny mesh builder

export function createMB() {
  const P = [];
  const N = [];
  const U = [];
  const E = [];
  const I = [];
  let ex = [0, 0, 0, 0];
  const mb = {
    mat(m, r = 0, g = 0, b = 0) {
      ex = [m, r, g, b];
      return mb;
    },
    matc(m, c) {
      ex = [m, c[0], c[1], c[2]];
      return mb;
    },
    v(x, y, z, nx, ny, nz, u, v) {
      P.push(x, y, z);
      N.push(nx, ny, nz);
      U.push(u, v);
      E.push(ex[0], ex[1], ex[2], ex[3]);
      return P.length / 3 - 1;
    },
    tri(a, b, c) {
      I.push(a, b, c);
    },
    quad(a, b, c, d) {
      I.push(a, b, c, a, c, d);
    },
    /** A flat quad p0 p1 p2 p3 (each [x, y, z]) facing n, with uv at each corner. */
    q(p0, p1, p2, p3, n0, uv) {
      const nl = Math.hypot(n0[0], n0[1], n0[2]) || 1;
      const n = [n0[0] / nl, n0[1] / nl, n0[2] / nl];
      const u = uv || [0, 0, 1, 0, 1, 1, 0, 1];
      const a = mb.v(p0[0], p0[1], p0[2], n[0], n[1], n[2], u[0], u[1]);
      const b = mb.v(p1[0], p1[1], p1[2], n[0], n[1], n[2], u[2], u[3]);
      const c = mb.v(p2[0], p2[1], p2[2], n[0], n[1], n[2], u[4], u[5]);
      const d = mb.v(p3[0], p3[1], p3[2], n[0], n[1], n[2], u[6], u[7]);
      mb.quad(a, b, c, d);
    },
    /**
     * A box. `sides`: a string of the faces to build among 'tbfnlr' (top, bottom, front = +y,
     * back = -y, left = -x, right = +x). uv: the face's own metres-ish (px) coordinates, with v on the
     * side faces = z / vz (default 1).
     */
    box(x0, y0, z0, x1, y1, z1, sides = 'tbfnlr', vz = 1) {
      if (sides.includes('t')) mb.q([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], [x0, y0, x1, y0, x1, y1, x0, y1]);
      if (sides.includes('b')) mb.q([x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [x0, y0, z0], [0, 0, -1], [x0, y1, x1, y1, x1, y0, x0, y0]);
      if (sides.includes('f')) mb.q([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0], [x0, z0 / vz, x1, z0 / vz, x1, z1 / vz, x0, z1 / vz]);
      if (sides.includes('n')) mb.q([x1, y0, z0], [x0, y0, z0], [x0, y0, z1], [x1, y0, z1], [0, -1, 0], [x1, z0 / vz, x0, z0 / vz, x0, z1 / vz, x1, z1 / vz]);
      if (sides.includes('l')) mb.q([x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [-1, 0, 0], [y0, z0 / vz, y1, z0 / vz, y1, z1 / vz, y0, z1 / vz]);
      if (sides.includes('r')) mb.q([x1, y1, z0], [x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [1, 0, 0], [y1, z0 / vz, y0, z0 / vz, y0, z1 / vz, y1, z1 / vz]);
    },
    /** A disc in the plane z, facing up. */
    disc(cx, cy, z, r, seg = 20) {
      const c = mb.v(cx, cy, z, 0, 0, 1, 0.5, 0.5);
      let first = -1;
      let prev = -1;
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * TAU;
        const k = mb.v(cx + r * Math.cos(a), cy + r * Math.sin(a), z, 0, 0, 1, 0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a));
        if (first < 0) first = k;
        if (prev >= 0) mb.tri(c, prev, k);
        prev = k;
      }
    },
    /** A tube along a closed or open path, as a ring of boxes' worth of triangles. */
    tube(path, r, seg = 8, closed = false) {
      const np = path.length;
      const rows = [];
      for (let k = 0; k < np; k++) {
        const a = path[closed ? (k + np - 1) % np : Math.max(0, k - 1)];
        const b = path[closed ? (k + 1) % np : Math.min(np - 1, k + 1)];
        let tx = b[0] - a[0];
        let ty = b[1] - a[1];
        let tz = b[2] - a[2];
        const tl = Math.hypot(tx, ty, tz) || 1;
        tx /= tl;
        ty /= tl;
        tz /= tl;
        // a normal frame: up is z unless the path is vertical
        let nx = 0;
        let ny = 0;
        let nz = 1;
        if (Math.abs(tz) > 0.9) {
          nx = 1;
          nz = 0;
        }
        const d = nx * tx + ny * ty + nz * tz;
        nx -= d * tx;
        ny -= d * ty;
        nz -= d * tz;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl;
        ny /= nl;
        nz /= nl;
        const bx = ty * nz - tz * ny;
        const by = tz * nx - tx * nz;
        const bz = tx * ny - ty * nx;
        const row = [];
        for (let s = 0; s <= seg; s++) {
          const ang = (s / seg) * TAU;
          const c = Math.cos(ang);
          const sn = Math.sin(ang);
          const px = nx * c + bx * sn;
          const py = ny * c + by * sn;
          const pz = nz * c + bz * sn;
          row.push(mb.v(path[k][0] + px * r, path[k][1] + py * r, path[k][2] + pz * r, px, py, pz, k, s / seg));
        }
        rows.push(row);
      }
      const last = closed ? np : np - 1;
      for (let k = 0; k < last; k++) {
        const A = rows[k];
        const B = rows[(k + 1) % np];
        for (let s = 0; s < seg; s++) mb.quad(A[s], B[s], B[s + 1], A[s + 1]);
      }
    },
    data() {
      return {
        position: new Float32Array(P),
        normal: new Float32Array(N),
        uv: new Float32Array(U),
        extra: new Float32Array(E),
        extraSize: 4,
        index: new Uint32Array(I),
      };
    },
  };
  return mb;
}

// ------------------------------------------------------------------ the classic floor, the lanes of the hall

/**
 * The classic lane's tile: the classic view paints the floor of one lane from `x0` (left of our left
 * capping) to `x0 + pw` (the middle of the ball return's track cover). The hall is that tile mirrored
 * again and again, as the classic far screen draws it (lanes come in mirrored pairs).
 */
export function floorTile(geo) {
  const u = geo.W / 820;
  const x0 = geo.gx0 - 14 * u;
  return { x0, pw: geo.ret.trackX - x0 };
}

/** The middle of every lane of the hall between xa and xb: ours, and its mirrored neighbours. */
export function laneCenters(geo, xa, xb) {
  const { x0, pw } = floorTile(geo);
  const out = [];
  const m = 2 * x0 - geo.cx; // our left neighbour, mirrored about the tile's left edge
  for (let j = -6; j <= 6; j++) {
    for (const [c, mirror] of [[geo.cx + 2 * j * pw, false], [m + 2 * j * pw, true]]) {
      if (c > xa - geo.lw && c < xb + geo.lw) out.push({ c, mirror, ours: j === 0 && !mirror });
    }
  }
  out.sort((p, q) => p.c - q.c);
  return out;
}

// ------------------------------------------------------------------ the static world

/**
 * Everything that never moves: the hall's floor (the classic painting, see paintFloor), the gutters
 * of every lane as real channels, the capping, the pit, the kickbacks, the ball return and its rack,
 * the masking unit's wall. Materials: see scene3d.js WORLD_FS.
 */
export function buildWorld(geo, sz, look, panel) {
  const th = LOOK[look];
  const g = geo;
  const { XL, XR, YB } = extent(g);
  const mb = createMB();
  const inch = sz.inch;
  const r = g.r;
  const u = g.W / 820;
  const capW = 28 * u;
  const capH = 0.55 * inch;
  const kickEnd = g.headY + 1.35 * g.sp;
  const lanes = laneCenters(g, XL, XR);
  const hl = g.lw / 2;
  const hg = hl + g.gw;

  // ---- the floor in front of the foul line (the approaches) and between the lanes, at z = 0
  mb.mat(13);
  mb.q([XL, g.foulY, 0], [XR, g.foulY, 0], [XR, YB, 0], [XL, YB, 0], [0, 0, 1]);
  // between the lanes, from the deck's back edge to the foul line: strips beside each lane's gutters
  const strips = [];
  let prev = XL;
  for (const ln of lanes) {
    strips.push([prev, ln.c - hg]);
    prev = ln.c + hg;
  }
  strips.push([prev, XR]);
  for (const [a, b] of strips) if (b > a) mb.q([a, g.deckY0, 0], [b, g.deckY0, 0], [b, g.foulY, 0], [a, g.foulY, 0], [0, 0, 1]);
  // the neighbours' lanes are flat painted floor too (ours is buildLaneTop's quad)
  for (const ln of lanes) {
    if (ln.ours) continue;
    mb.q([ln.c - hl, g.deckY0, 0], [ln.c + hl, g.deckY0, 0], [ln.c + hl, g.foulY, 0], [ln.c - hl, g.foulY, 0], [0, 0, 1]);
  }
  // the capping: a low raised strip each side of every lane's gutters, painted as the classic floor
  const capSide = lin(th.capping.dark);
  for (const ln of lanes) {
    for (const s of [-1, 1]) {
      const xa = s < 0 ? ln.c - hg - capW : ln.c + hg;
      const xb = xa + capW;
      mb.mat(13);
      mb.q([xa, g.deckY0, capH], [xb, g.deckY0, capH], [xb, g.foulY, capH], [xa, g.foulY, capH], [0, 0, 1]);
      mb.matc(8, capSide);
      // the face toward the gutter
      if (s < 0) mb.q([xb, g.foulY, 0], [xb, g.deckY0, 0], [xb, g.deckY0, capH], [xb, g.foulY, capH], [1, 0, 0]);
      else mb.q([xa, g.deckY0, 0], [xa, g.foulY, 0], [xa, g.foulY, capH], [xa, g.deckY0, capH], [-1, 0, 0]);
      // its end at the foul line
      mb.q([xa, g.foulY, 0], [xb, g.foulY, 0], [xb, g.foulY, capH], [xa, g.foulY, capH], [0, 1, 0]);
    }
  }

  // ---- the gutters of every lane: a circular dip from the lane's edge to the capping
  const gd = sz.gutterD;
  const segN = 14;
  for (const ln of lanes) {
    for (const side of [-1, 1]) {
      mb.mat(2, ln.ours ? 1 : 0, 0, 0);
      const xa = ln.c + side * hl; // the lane's edge
      const xb = ln.c + side * hg; // the outer edge
      const rowA = [];
      const rowB = [];
      for (let i = 0; i <= segN; i++) {
        const s = i / segN;
        const x = xa + (xb - xa) * s;
        const z = -gd * (1 - (2 * s - 1) * (2 * s - 1));
        const dz = -gd * (-2 * (2 * s - 1) * 2);
        const dxds = xb - xa;
        let nx = -dz / dxds;
        let nz = 1;
        const nl = Math.hypot(nx, nz);
        nx /= nl;
        nz /= nl;
        rowA.push(mb.v(x, g.deckY0, z, nx, 0, nz, 0, s));
        rowB.push(mb.v(x, g.foulY, z, nx, 0, nz, 1, s));
      }
      for (let i = 0; i < segN; i++) {
        if (side < 0) mb.quad(rowA[i], rowB[i], rowB[i + 1], rowA[i + 1]);
        else mb.quad(rowA[i], rowA[i + 1], rowB[i + 1], rowB[i]);
      }
      // the gutter's mouth at the foul line is closed by the approach's edge (a dark face)
      mb.matc(3, lin(th.gutterDeep));
      const x0 = Math.min(xa, xb);
      const x1 = Math.max(xa, xb);
      mb.q([x0, g.foulY, -gd * 1.2], [x1, g.foulY, -gd * 1.2], [x1, g.foulY, 0], [x0, g.foulY, 0], [0, 1, 0]);
    }
  }

  // ---- the pit: a dark well behind every deck, the cushion at its back, the kickbacks
  const pitC = lin(th.pit.floor);
  mb.matc(3, pitC);
  mb.q([XL, g.maskY, -sz.pitD], [XR, g.maskY, -sz.pitD], [XR, g.deckY0, -sz.pitD], [XL, g.deckY0, -sz.pitD], [0, 0, 1]);
  // the deck's back edge: a face toward the pit
  mb.matc(3, lin(th.pit.deep));
  mb.q([XR, g.deckY0, -sz.pitD], [XL, g.deckY0, -sz.pitD], [XL, g.deckY0, 0], [XR, g.deckY0, 0], [0, -1, 0]);
  // the cushion: quilted rolls hanging at the back of the pit, across every lane
  const cushionTop = 0.62 * g.ph;
  mb.mat(4);
  mb.q([XL, g.maskY + 1.5, -sz.pitD], [XR, g.maskY + 1.5, -sz.pitD], [XR, g.maskY + 1.5, cushionTop], [XL, g.maskY + 1.5, cushionTop], [0, 1, 0],
    [XL / (0.8 * g.lw), 1, XR / (0.8 * g.lw), 1, XR / (0.8 * g.lw), 0, XL / (0.8 * g.lw), 0]);
  // the kickbacks: plates standing at every lane's gutters' outer edges, from the cushion to the deck's front
  const kw = 0.05 * g.W;
  const kc = lin(th.kick.face);
  for (const ln of lanes) {
    mb.matc(5, kc);
    mb.box(ln.c - hg - kw, g.maskY + 1, -sz.pitD, ln.c - hg, kickEnd, sz.kickH, 'tflrn', sz.kickH);
    mb.box(ln.c + hg, g.maskY + 1, -sz.pitD, ln.c + hg + kw, kickEnd, sz.kickH, 'tflrn', sz.kickH);
  }

  // ---- the ball return, where the classic floor has it: the track's cover, the hood, the rack
  const rx = g.rackSlots[0].x;
  const hw = 1.32 * r;
  const y1 = g.rackSlots[0].y + 1.6 * r;
  const botY = g.ret.y0 + 0.2 * r;
  const topY = g.ret.y0 - 2.1 * r;
  const cw = (g.W - g.gx1) * 0.27;
  const shell = lin(th.ret.shell);
  const shellD = lin(th.ret.shellDark);
  const rail = lin(th.ret.rail);
  const well = lin(th.ret.well);
  // the track's cover: a low ribbed lid from the pit to the hood (painted on its top)
  mb.mat(13);
  mb.box(g.ret.trackX - cw, g.deckY0 + 4, 0, g.ret.trackX + cw, topY + 0.5 * r, 0.22 * r, 't');
  mb.matc(12, shellD);
  mb.box(g.ret.trackX - cw, g.deckY0 + 4, 0, g.ret.trackX + cw, topY + 0.5 * r, 0.22 * r, 'lr');
  // the hood over the end of the rack: a rounded cowl, the mouth the balls come out of
  const hoodH = 2.35 * r;
  const hx0 = Math.min(rx - hw, g.ret.trackX - cw);
  const hx1 = Math.max(rx + hw, g.ret.trackX + cw);
  const hc = (hx0 + hx1) / 2;
  const hr = (hx1 - hx0) / 2;
  const NS = 16;
  const ring = [];
  for (let i = 0; i <= NS; i++) {
    const a = (i / NS) * Math.PI;
    ring.push([hc - Math.cos(a) * hr, Math.sin(a), -Math.cos(a)]);
  }
  mb.matc(12, shell);
  for (let i = 0; i < NS; i++) {
    const A = ring[i];
    const B = ring[i + 1];
    const za = 0.25 * r + A[1] * (hoodH - 0.25 * r);
    const zb = 0.25 * r + B[1] * (hoodH - 0.25 * r);
    const na = [A[2], 0, A[1]];
    const nB = [B[2], 0, B[1]];
    const a0 = mb.v(A[0], topY, za, na[0], 0, na[2], 0, 0);
    const a1 = mb.v(A[0], botY, za, na[0], 0, na[2], 0, 1);
    const b1 = mb.v(B[0], botY, zb, nB[0], 0, nB[2], 1, 1);
    const b0 = mb.v(B[0], topY, zb, nB[0], 0, nB[2], 1, 0);
    mb.quad(a0, a1, b1, b0);
  }
  // its skirt down to the floor, and its face toward the bowler with the dark mouth
  mb.box(hx0, topY, 0, hx1, botY, 0.25 * r, 'flrn');
  {
    const fc = [hc, botY, 0];
    const c0 = mb.v(fc[0], botY, 0.25 * r, 0, 1, 0, 0.5, 0);
    let pv = -1;
    for (let i = 0; i <= NS; i++) {
      const A = ring[i];
      const k = mb.v(A[0], botY, 0.25 * r + A[1] * (hoodH - 0.25 * r), 0, 1, 0, i / NS, 1);
      if (pv >= 0) mb.tri(c0, k, pv);
      pv = k;
    }
  }
  mb.matc(3, well);
  {
    const mw = 1.12 * r;
    const NM = 12;
    const c0 = mb.v(rx, botY + 0.6, 0.2 * r, 0, 1, 0, 0, 0);
    let pv = -1;
    for (let i = 0; i <= NM; i++) {
      const a = (i / NM) * Math.PI;
      const k = mb.v(rx - Math.cos(a) * mw, botY + 0.6, 0.2 * r + Math.sin(a) * 1.45 * r, 0, 1, 0, 0, 0);
      if (pv >= 0) mb.tri(c0, k, pv);
      pv = k;
    }
  }
  // the rack: a housing with its trough and cups painted on top (the classic floor), shell sides
  mb.mat(13);
  mb.box(rx - hw, botY, 0, rx + hw, y1, sz.rackBase, 't');
  mb.matc(12, shell);
  mb.box(rx - hw, botY, 0, rx + hw, y1, sz.rackBase, 'flr');
  mb.matc(9, rail);
  for (const s of [-1, 1]) mb.box(rx + s * 1.2 * r - 0.1 * r, botY, sz.rackBase, rx + s * 1.2 * r + 0.1 * r, y1 - 0.2 * r, sz.rackBase + 0.55 * r, 'tflr');
  mb.box(rx - 1.25 * r, y1 - 0.34 * r, sz.rackBase, rx + 1.25 * r, y1 - 0.12 * r, sz.rackBase + 0.42 * r, 'tfn');
  void well;

  // ---- the masking unit's wall: one painting for the whole width (see paintWall)
  mb.mat(7);
  const top = sz.wallTop;
  const zb = -sz.pitD;
  mb.q([XL, g.maskY - 2, zb], [XR, g.maskY - 2, zb], [XR, g.maskY - 2, top], [XL, g.maskY - 2, top], [0, 1, 0], [0, 1, 1, 1, 1, 0, 0, 0]);

  // ---- the scoreboard: a screen hung in front of the unit, turned to face the bowler's eye
  if (panel) {
    const hx = panel.w / 2;
    const hy = panel.h / 2;
    const c = [panel.cx, panel.cy, panel.cz];
    const R = panel.right;
    const U = panel.up;
    const pt = (sx, sy) => [c[0] + R[0] * hx * sx + U[0] * hy * sy, c[1] + R[1] * hx * sx + U[1] * hy * sy, c[2] + R[2] * hx * sx + U[2] * hy * sy];
    mb.mat(11);
    mb.q(pt(-1, -1), pt(1, -1), pt(1, 1), pt(-1, 1), panel.n, [0, 1, 1, 1, 1, 0, 0, 0]);
  }
  return mb.data();
}

/** The lane's top: one quad, u across the lane, v from the foul line (0) to the deck's back edge (1). */
export function buildLaneTop(geo) {
  const g = geo;
  const mb = createMB();
  mb.mat(0);
  mb.q([g.x0, g.foulY, 0], [g.x1, g.foulY, 0], [g.x1, g.deckY0, 0], [g.x0, g.deckY0, 0], [0, 0, 1], [0, 0, 1, 0, 1, 1, 0, 1]);
  return mb.data();
}

/** A box of unit size centred at the origin, one lit material: for the sweep bar and brackets. */
export function buildBar(geo, sz, look) {
  const th = LOOK[look];
  const g = geo;
  const mb = createMB();
  const x0 = g.gx0 + 2;
  const x1 = g.gx1 - 2;
  const hB = sz.sweepH;
  const dB = 0.14 * g.ph;
  const body = lin(th.sweep.mid);
  mb.matc(9, body);
  mb.box(x0, -dB / 2, 0, x1, dB / 2, hB, 'tbfnlr');
  mb.matc(look === 2 ? 10 : 8, lin(th.sweep.band));
  mb.box(x0 + 3, dB / 2, hB * 0.28, x1 - 3, dB / 2 + 0.8, hB * 0.62, 'f');
  mb.matc(9, lin(th.sweep.top));
  mb.box(x0, -dB / 2, hB, x1, dB / 2, hB + 1.4, 't');
  mb.matc(9, lin(th.sweep.dark));
  for (const x of [x0, x1 - 9]) mb.box(x, -dB / 2 - 2, -2, x + 9, dB / 2 + 2, hB + 4, 'tbfnlr');
  return mb.data();
}

/** The pinsetter's table: a ring round each pin's neck and the frame that joins them. Centred at the deck's level. */
export function buildTable(geo, sz, look) {
  const th = LOOK[look];
  const g = geo;
  const mb = createMB();
  const T = th.table;
  const zN = 0.71 * g.ph; // the neck
  const ringR = 1.12 * g.pr;
  const body = lin(look === 2 ? T.neon || T.body : T.body);
  const rail = lin(look === 2 ? T.neon || T.rail : T.rail);
  const mt = look === 2 ? 10 : 9;
  for (const s of g.pins) {
    const ring = [];
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * TAU;
      ring.push([s.x + ringR * Math.cos(a), s.y + ringR * Math.sin(a), zN]);
    }
    mb.matc(mt, body);
    mb.tube(ring, 0.1 * g.pr, 6, true);
  }
  // the frame: the triangle through the three corners, and the rows
  const P = (i) => [g.pins[i].x, g.pins[i].y, zN + 0.18 * g.pr];
  mb.matc(mt, rail);
  const rowsIdx = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]];
  void rowsIdx;
  const corners = [0, 6, 9];
  for (let k = 0; k < 3; k++) {
    const a = P(corners[k]);
    const b = P(corners[(k + 1) % 3]);
    mb.tube([a, b], 0.17 * g.pr, 6);
  }
  // a cross beam above, as the machine's carrier
  const c = [g.cx, g.pins[3].y, zN + 1.4 * g.pr];
  mb.tube([[g.pins[6].x - 1.4 * g.pr, g.pins[6].y, zN + 1.4 * g.pr], [g.pins[9].x + 1.4 * g.pr, g.pins[9].y, zN + 1.4 * g.pr]], 0.3 * g.pr, 8);
  mb.tube([c, [g.cx, g.pins[0].y, zN + 1.4 * g.pr]], 0.3 * g.pr, 8);
  for (const i of [0, 6, 9]) mb.tube([[g.pins[i].x, g.pins[i].y, zN + 0.1], [g.pins[i].x, g.pins[i].y, zN + 1.4 * g.pr]], 0.16 * g.pr, 6);
  void sz;
  return mb.data();
}

/** The running lights along both gutters (cosmic): small quads, brightness set each frame in `extra`. */
export function buildGutterLights(geo, n) {
  const g = geo;
  const mb = createMB();
  const xL = (g.gx0 + g.x0) / 2;
  const xR = (g.x1 + g.gx1) / 2;
  const span = g.foulY - 20 - (g.deckY0 + 10);
  const h = 17;
  for (let k = 0; k < n; k++) {
    const y = g.foulY - 20 - (span * k) / (n - 1);
    for (const [x, c] of [[xL, 0], [xR, 1]]) {
      mb.mat(c, 0, 0, 0);
      mb.q([x - h, y - h, -g.pr * 0.0 - 2], [x + h, y - h, -2], [x + h, y + h, -2], [x - h, y + h, -2], [0, 0, 1]);
    }
  }
  return mb.data();
}

// ------------------------------------------------------------------ the classic floor, painted by the classic view

/**
 * How the floor's texture maps the lane's y to its rows: from y0 to y1 (the far part of the hall, seen
 * small) at `a` rows a px, then from y1 to y2 (the last part of the lane, the foul line and the
 * approach, seen big) at `b` rows a px. `rows` in all; across, `dx` texels a px over the tile.
 */
export function floorMap(geo, maxRows = 8192) {
  const { x0, pw } = floorTile(geo);
  const y0 = geo.maskY - 4;
  const y1 = Math.max(y0 + 10, geo.foulY - 2.2 * geo.lw);
  const y2 = geo.L - 8; // the classic painting stops a few px short of L: past y2 the sampler repeats the last row
  let a = 0.75;
  let b = 1.6;
  let rows = (y1 - y0) * a + (y2 - y1) * b;
  if (rows > maxRows) {
    a *= maxRows / rows;
    b *= maxRows / rows;
    rows = maxRows;
  }
  const dx = 2;
  return { x0, pw, y0, y1, y2, a, b, rows: Math.floor(rows), w: Math.ceil(pw * dx), dx };
}

/** The texture row of lane y under floorMap `m`. */
export function floorRow(m, y) {
  return y < m.y1 ? (y - m.y0) * m.a : (m.y1 - m.y0) * m.a + (y - m.y1) * m.b;
}

/**
 * Paint the hall's floor with the classic view itself: its boards and their joints, the arrows, the
 * dots and the pin spots, the gutters, the capping, the neighbours' lanes, the ball return's cover
 * and rack, the foul line and its lamps, the lacquer's gloss; for one tile (floorTile) and the rows of
 * floorMap. `onChunk(canvas, row)` receives the picture a piece at a time (each piece's rows start at
 * `row`), so no canvas is ever bigger than a band of the classic view. Returns the map.
 */
export function paintFloor(geo, tuning, look, onChunk, maxRows) {
  const m = floorMap(geo, maxRows);
  if (typeof document === 'undefined') return m;
  const tn = { ...tuning, look, perspTaper: 1, deckDepth: 1, nearLean: 0 };
  const quiet = { draw() {}, drawCall() {}, dispose() {} };
  const classic = createView({ geo, tuning: tn, scorer: quiet });
  const model = {
    nowMs: 0, ball: null, ballColor: 0, hand: null, placed: null, pins: [], cycle: null, ret: null,
    rack: { colors: [0, 1, 2, 3, 4, 5], out: [0, 1, 2, 3, 4, 5], pick: -1 }, canRoll: false, pickHint: false,
    foulT: -1, scorer: null, call: null,
  };
  // pieces: the classic view's bands (it bakes 3400 device px a band at two px a lane px), split where the density changes
  const band = 1700;
  const cuts = [m.y0];
  for (let y = Math.ceil(m.y0 / band) * band; y < m.y2; y += band) if (y > m.y0) cuts.push(y);
  cuts.push(m.y1, m.y2);
  cuts.sort((p, q) => p - q);
  for (let i = 0; i + 1 < cuts.length; i++) {
    const ya = cuts[i];
    const yb = cuts[i + 1];
    if (yb - ya < 0.5) continue;
    const ra = Math.round(floorRow(m, ya));
    const rb = i + 2 === cuts.length ? m.rows : Math.min(m.rows, Math.round(floorRow(m, yb)));
    if (rb <= ra) continue;
    const dens = ya < m.y1 ? m.a : m.b;
    const cv = document.createElement('canvas');
    cv.width = m.w;
    cv.height = rb - ra;
    const c = cv.getContext('2d');
    c.setTransform(m.dx, 0, 0, dens, -m.x0 * m.dx, -ya * dens);
    classic.draw(liveless(c), model);
    onChunk(cv, ra);
    cv.width = cv.height = 0;
    classic.dispose();
  }
  return m;
}

/**
 * A 2D context that drops what the classic view draws with 'lighter' as images (the cosmic gutters'
 * chasing lights, which the 3D view runs live): everything else goes straight through.
 */
function liveless(c) {
  return new Proxy(c, {
    get(t, k) {
      if (k === 'drawImage') {
        return (...a) => {
          if (t.globalCompositeOperation === 'lighter') return undefined;
          return t.drawImage(...a);
        };
      }
      const v = t[k];
      return typeof v === 'function' ? v.bind(t) : v;
    },
    set(t, k, v) {
      t[k] = v;
      return true;
    },
  });
}

/**
 * The six house balls of a look, each the classic view's own surface map (bakeBallTex: the swirl and
 * the finger holes, a lat/long map), stacked in one canvas: ball i is rows i * TEX_H to (i + 1) * TEX_H.
 */
export function paintBallAtlas(look) {
  const c = cv2(TEX_W, TEX_H * 6);
  if (!c) return null;
  const x = c.getContext('2d');
  for (let i = 0; i < 6; i++) {
    const t = bakeBallTex(look, BALLS[look][i]);
    const img = x.createImageData(TEX_W, TEX_H);
    for (let p = 0, q = 0; p < TEX_W * TEX_H; p++, q += 3) {
      img.data[p * 4] = t.data[q];
      img.data[p * 4 + 1] = t.data[q + 1];
      img.data[p * 4 + 2] = t.data[q + 2];
      img.data[p * 4 + 3] = 255;
    }
    x.putImageData(img, 0, i * TEX_H);
  }
  return c;
}

// ------------------------------------------------------------------ painting (2D canvases)

function cv2(w, h) {
  const c = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (!c) return null;
  c.width = w;
  c.height = h;
  return c;
}

function rnd(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * The masking units' wall: what the far end looks like above the pits, and what the lane and the balls
 * mirror. x across the whole width of the room, z from the pit's floor to the wall's top. One masking
 * unit over every lane, painted by the classic view's own wallUnit (the starbursts, the rising sun,
 * the neon pin), the neighbours' dimmer as on the classic far screen; under the units' lower edge
 * (`spec.zU0`) the dark of the pinsetters; the hall's wall between and above them.
 * spec: { zU0, zU1 } the units' lower and upper edges (z). Returns a 4096-wide canvas.
 */
export function paintWall(geo, sz, look, panel, spec) {
  const { XL, XR } = extent(geo);
  const W = 4096;
  const zb = -sz.pitD;
  const top = sz.wallTop;
  const H = Math.round((W * (top - zb)) / (XR - XL));
  const c = cv2(W, H);
  if (!c) return null;
  const x = c.getContext('2d');
  const th = LOOK[look];
  const wl = th.wall;
  const X = (wx) => ((wx - XL) / (XR - XL)) * W;
  const Z = (wz) => H - ((wz - zb) / (top - zb)) * H;
  const zU0 = spec ? spec.zU0 : 1.3 * geo.ph;
  const zU1 = spec ? spec.zU1 : 3.2 * geo.ph;
  // the hall's wall: the classic far screen's gradient, darker toward the ceiling
  const g0 = x.createLinearGradient(0, 0, 0, Z(zU0));
  g0.addColorStop(0, wl.top);
  g0.addColorStop(1, wl.bottom);
  x.fillStyle = g0;
  x.fillRect(0, 0, W, H);
  // a unit over every lane: as wide as the lane and its gutters
  const unitW = geo.gx1 - geo.gx0;
  const uy0 = Z(zU1);
  const uy1 = Z(zU0);
  const bh = uy1 - uy0; // the panel's height; wallUnit keeps the bottom part of its rectangle for the pit's opening
  const h = bh / 0.7 < 90 / 0.3 ? bh / 0.7 : bh + 90;
  const lanes = laneCenters(geo, XL, XR);
  let i = 0;
  for (const ln of lanes) {
    const x0 = X(ln.c - unitW / 2);
    const x1 = X(ln.c + unitW / 2);
    wallUnit(x, look, th, x0, uy0, x1, uy0 + h, 9 + i++);
    if (!ln.ours) {
      const far = Math.min(4, Math.round(Math.abs(ln.c - geo.cx) / (geo.gx1 - geo.gx0 + 1)));
      x.fillStyle = `rgba(0,0,0,${Math.min(0.8, 0.38 + 0.12 * (far - 1))})`;
      x.fillRect(x0, uy0, x1 - x0, bh);
    }
  }
  // under the units: the dark of the pinsetters, falling to black; a lit arris along the units' edge
  const g1 = x.createLinearGradient(0, uy1, 0, H);
  g1.addColorStop(0, '#000000');
  g1.addColorStop(0.25, th.pit.deep);
  g1.addColorStop(1, th.pit.floor);
  x.fillStyle = g1;
  x.fillRect(0, uy1, W, H - uy1);
  x.fillStyle = look === 2 ? 'rgba(154,92,255,0.85)' : 'rgba(255,244,214,0.6)';
  x.fillRect(0, uy1 - 3, W, 2.5);
  x.fillStyle = 'rgba(0,0,0,0.65)';
  x.fillRect(0, uy1 - 0.5, W, 4);
  // the scoreboard's place: a pale rectangle, so the lane and the balls mirror a lit screen
  if (panel) {
    const px = X(panel.cx);
    const pw = (panel.w / (XR - XL)) * W;
    const pz = Z(panel.cz);
    const ph2 = (panel.h / (top - zb)) * H;
    x.fillStyle = look === 2 ? 'rgba(110,60,220,0.9)' : look === 1 ? 'rgba(40,24,10,0.95)' : 'rgba(255,248,225,0.95)';
    x.fillRect(px - pw / 2, pz - ph2 / 2, pw, ph2);
  }
  return c;
}

/** The pit's cushion: quilted, stitched, a little worn. */
export function paintCushion(look) {
  const c = cv2(512, 256);
  if (!c) return null;
  const x = c.getContext('2d');
  const P = LOOK[look].pit;
  const g = x.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, P.cushionHi);
  g.addColorStop(0.5, P.cushion);
  g.addColorStop(1, P.belt);
  x.fillStyle = g;
  x.fillRect(0, 0, 512, 256);
  // diamond quilting
  x.strokeStyle = P.stitch;
  x.lineWidth = 2;
  for (let i = -8; i < 16; i++) {
    x.beginPath();
    x.moveTo(i * 64, 0);
    x.lineTo(i * 64 + 256, 256);
    x.moveTo(i * 64 + 256, 0);
    x.lineTo(i * 64, 256);
    x.stroke();
  }
  // each diamond bulges: a soft highlight
  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 4; j++) {
      const cx = i * 64 + (j % 2 ? 32 : 0);
      const cy = j * 64 + 32;
      const rg = x.createRadialGradient(cx, cy, 2, cx, cy, 34);
      rg.addColorStop(0, 'rgba(255,255,255,0.16)');
      rg.addColorStop(1, 'rgba(0,0,0,0.0)');
      x.fillStyle = rg;
      x.fillRect(cx - 34, cy - 34, 68, 68);
    }
  }
  x.fillStyle = 'rgba(0,0,0,0.25)';
  x.fillRect(0, 0, 512, 8);
  return c;
}

/** The weights printed on the balls: 8, 12, 16 in three cells (alpha only). */
export function paintNumbers() {
  const c = cv2(384, 128);
  if (!c) return null;
  const x = c.getContext('2d');
  x.clearRect(0, 0, 384, 128);
  x.fillStyle = '#fff';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.font = 'bold 84px "Avenir Next Condensed", "Helvetica Neue", Arial, sans-serif';
  ['8', '12', '16'].forEach((t, i) => x.fillText(t, i * 128 + 64, 68));
  return c;
}

/** A soft round glow (alpha). */
export function paintGlow() {
  const c = cv2(128, 128);
  if (!c) return null;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 128);
  return c;
}

/** A ring (alpha). */
export function paintRing() {
  const c = cv2(128, 128);
  if (!c) return null;
  const x = c.getContext('2d');
  x.strokeStyle = '#fff';
  x.lineWidth = 7;
  x.shadowColor = '#fff';
  x.shadowBlur = 8;
  x.beginPath();
  x.arc(64, 64, 50, 0, TAU);
  x.stroke();
  return c;
}

/** A chevron pointing up (alpha). */
export function paintChevron() {
  const c = cv2(128, 128);
  if (!c) return null;
  const x = c.getContext('2d');
  x.strokeStyle = '#fff';
  x.lineWidth = 14;
  x.lineCap = 'round';
  x.lineJoin = 'round';
  x.beginPath();
  x.moveTo(24, 84);
  x.lineTo(64, 40);
  x.lineTo(104, 84);
  x.stroke();
  return c;
}

/** A ball colour's palette (linear). */
export function ballColors(look, ci) {
  const b = BALLS[look][((ci | 0) % 6 + 6) % 6];
  return { base: lin(b.base), dark: lin(b.dark), light: lin(b.light), swirl: lin(b.swirl) };
}

export { LOOK, BALLS };
