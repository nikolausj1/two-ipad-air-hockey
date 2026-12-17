// Bowling in true 3D: the lane, the room and their paint. Mesh arrays and 2D canvases (no GL). See
// docs/rec-room/CONTRACT-bowling3d.md section 3.
//
// World: the lane frame of tuning.js, z up from the lane's surface. Every static piece is one merged
// mesh whose vertices carry (material, r, g, b) in `extra`; the materials are numbered in scene3d.js
// (WORLD_FS): 1 approach boards, 2 gutter, 3 pit, 4 cushion, 5 kickback, 6 capping and neighbours'
// wood, 7 the masking unit's wall, 8 painted part, 9 metal, 10 light, 11 scoreboard, 12 enamel.

import { LOOK, BALLS } from './theme.js';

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
  return { XL: geo.cx - 1700, XR: geo.cx + 1700, YB: geo.L + 2400 };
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

// ------------------------------------------------------------------ the static world

/**
 * Everything that never moves: the room's floor, the approach's dots, the gutters, the pit, the
 * kickbacks, the capping, the ball return, the masking unit's wall. `panel` is where the scoreboard
 * hangs (from the camera): { cx, cy, cz, right, up, w, h }.
 */
export function buildWorld(geo, sz, look, panel) {
  const th = LOOK[look];
  const g = geo;
  const { XL, XR, YB } = extent(g);
  const mb = createMB();
  const inch = sz.inch;
  const r = g.r;
  const ct = 0.046 * g.W; // the capping beside each gutter
  const kw = 0.5 * g.gw; // a kickback's thickness
  const kickEnd = g.headY + 1.35 * g.sp;
  const dark = look === 2;

  // ---- the approach and the floor in front of the foul line
  mb.mat(1);
  mb.q([XL, g.foulY, 0], [XR, g.foulY, 0], [XR, YB, 0], [XL, YB, 0], [0, 0, 1]);
  // dots on the approach: two rows of five
  const dotC = lin(th.inlay);
  mb.matc(dark ? 10 : 8, dotC);
  for (const f of [0.2, 0.3]) {
    for (let k = 0; k < 5; k++) {
      const x = g.x0 + ((k + 0.5) / 5) * g.lw;
      mb.disc(x, g.foulY + f * g.approach, 0.4, 0.55 * g.lw / 39, 16);
    }
  }

  // ---- the neighbours' wood and the capping (y from the deck's back edge to the foul line)
  const nb = lin(th.neighbour.base);
  const wood = look === 2 ? [0.5, 0.5, 0.7] : [1, 1, 1];
  mb.mat(6, wood[0], wood[1], wood[2]);
  const capTop = 0.9 * inch;
  mb.q([XL, g.deckY0, 0], [g.gx0 - ct, g.deckY0, 0], [g.gx0 - ct, g.foulY, 0], [XL, g.foulY, 0], [0, 0, 1]);
  mb.q([g.gx1 + ct, g.deckY0, 0], [XR, g.deckY0, 0], [XR, g.foulY, 0], [g.gx1 + ct, g.foulY, 0], [0, 0, 1]);
  const capC = lin(th.capping.base);
  mb.matc(look === 2 ? 8 : 6, look === 2 ? capC : [capC[0] * 2.2, capC[1] * 2.2, capC[2] * 2.2]);
  mb.box(g.gx0 - ct, g.deckY0, -capTop, g.gx0, g.foulY, capTop, 'tlr');
  mb.box(g.gx1, g.deckY0, -capTop, g.gx1 + ct, g.foulY, capTop, 'tlr');
  // the return track's cover, right of the capping, out to the room's edge of the lane's strip
  const retC = lin(th.ret.shellDark);
  mb.matc(8, retC);
  mb.box(g.gx1 + ct, g.deckY0, 0, g.W, g.ret.y0 - 2 * r, 0.5 * r, 'tlr');
  // trim on the capping's outer edge
  const trim = lin(th.cappingTrim);
  mb.matc(look === 2 ? 10 : 9, trim);
  mb.box(g.gx0 - ct - 1.4, g.deckY0, 0, g.gx0 - ct + 1.4, g.foulY, capTop * 1.15, 'tfl');
  mb.box(g.gx1 + ct - 1.4, g.deckY0, 0, g.gx1 + ct + 1.4, g.foulY, capTop * 1.15, 'tfr');

  // ---- the gutters: a circular dip from the lane's edge to the kickback's foot
  const gd = sz.gutterD;
  const segN = 14;
  const gutC0 = lin(th.gutterLip);
  for (const side of [-1, 1]) {
    mb.matc(2, gutC0);
    const xa = side < 0 ? g.x0 : g.x1; // the lane's edge
    const xb = side < 0 ? g.gx0 : g.gx1; // the outer edge
    const rowA = [];
    const rowB = [];
    for (let i = 0; i <= segN; i++) {
      const s = i / segN;
      const x = xa + (xb - xa) * s;
      const z = -gd * (1 - (2 * s - 1) * (2 * s - 1));
      const dz = -gd * (-2 * (2 * s - 1) * 2); // dz/ds
      const dxds = xb - xa;
      // the surface normal: perpendicular to (dxds, dz) in the (x, z) plane, pointing up
      let nx = -dz / dxds;
      let nz = 1;
      const nl = Math.hypot(nx, nz);
      nx /= nl;
      nz /= nl;
      rowA.push(mb.v(x, g.deckY0, z, nx, 0, nz, 0, s));
      rowB.push(mb.v(x, g.foulY, z, nx, 0, nz, 1, s));
    }
    for (let i = 0; i < segN; i++) mb.quad(rowA[i], rowA[i + 1], rowB[i + 1], rowB[i]);
  }
  // the gutter's mouth at the foul line is closed by the approach's edge (a dark face)
  mb.matc(3, lin(th.gutterDeep));
  mb.q([g.gx0, g.foulY, -gd * 1.2], [g.x0, g.foulY, -gd * 1.2], [g.x0, g.foulY, 0], [g.gx0, g.foulY, 0], [0, 1, 0]);
  mb.q([g.x1, g.foulY, -gd * 1.2], [g.gx1, g.foulY, -gd * 1.2], [g.gx1, g.foulY, 0], [g.x1, g.foulY, 0], [0, 1, 0]);

  // ---- the pit: a dark well behind the deck, the cushion, the kickbacks
  const pitC = lin(th.pit.floor);
  mb.matc(3, pitC);
  mb.q([XL, g.maskY, -sz.pitD], [XR, g.maskY, -sz.pitD], [XR, g.deckY0, -sz.pitD], [XL, g.deckY0, -sz.pitD], [0, 0, 1]);
  const cushionTop = 0.55 * g.ph;
  mb.matc(3, lin(th.pit.deep));
  mb.q([XL, g.maskY, -sz.pitD], [g.gx0, g.maskY + 0.5, -sz.pitD], [g.gx0, g.maskY + 0.5, cushionTop], [XL, g.maskY, cushionTop], [0, 1, 0]);
  mb.q([g.gx1, g.maskY + 0.5, -sz.pitD], [XR, g.maskY, -sz.pitD], [XR, g.maskY, cushionTop], [g.gx1, g.maskY + 0.5, cushionTop], [0, 1, 0]);
  // the deck's back edge: a face toward the pit
  mb.matc(3, lin(th.pit.deep));
  mb.q([XR, g.deckY0, -sz.pitD], [XL, g.deckY0, -sz.pitD], [XL, g.deckY0, 0], [XR, g.deckY0, 0], [0, -1, 0]);
  // the cushion
  mb.mat(4);
  const cw = g.gx1 - g.gx0;
  mb.q([g.gx0, g.maskY + 0.5, -sz.pitD], [g.gx1, g.maskY + 0.5, -sz.pitD], [g.gx1, g.maskY + 0.5, cushionTop], [g.gx0, g.maskY + 0.5, cushionTop], [0, 1, 0],
    [0, 1, 1, 1, 1, 0, 0, 0].map((v, i) => (i % 2 === 0 ? v * (cw / (0.8 * g.lw)) : 1 - v)));
  // the kickbacks: plates standing at the gutters' outer edges, from the cushion to the deck's front
  const kc = lin(th.kick.face);
  mb.matc(5, kc);
  mb.box(g.gx0 - kw, g.maskY + 1, -sz.pitD, g.gx0, kickEnd, sz.kickH, 'tflrn', sz.kickH);
  mb.box(g.gx1, g.maskY + 1, -sz.pitD, g.gx1 + kw, kickEnd, sz.kickH, 'tflrn', sz.kickH);

  // ---- the foul line
  mb.matc(8, lin(th.foul));
  mb.q([g.gx0, g.foulY - 1.1 * inch, 0.3], [g.gx1, g.foulY - 1.1 * inch, 0.3], [g.gx1, g.foulY + 1.1 * inch, 0.3], [g.gx0, g.foulY + 1.1 * inch, 0.3], [0, 0, 1]);

  // ---- the ball return: the hood at the far end, the rail, the track's cover
  const rx = g.ret.x;
  const y0 = g.ret.y0;
  const y1 = g.ret.y1 + 1.2 * r;
  const shell = lin(th.ret.shell);
  const shellD = lin(th.ret.shellDark);
  const rail = lin(th.ret.rail);
  const well = lin(th.ret.well);
  const hw = 1.45 * r;
  mb.matc(12, shell);
  mb.box(rx - hw, y0 - 1.9 * r, 0, rx + hw, y0 + 0.3 * r, 2.3 * r, 'tflrn');
  mb.matc(8, well);
  mb.q([rx - 1.05 * r, y0 + 0.32 * r, 0.35 * r], [rx + 1.05 * r, y0 + 0.32 * r, 0.35 * r], [rx + 1.05 * r, y0 + 0.32 * r, 2.0 * r], [rx - 1.05 * r, y0 + 0.32 * r, 2.0 * r], [0, 1, 0]);
  mb.matc(12, shellD);
  mb.box(rx - 1.3 * r, y0 + 0.3 * r, 0, rx + 1.3 * r, y1, sz.rackBase, 'tfl' + 'r');
  mb.matc(9, rail);
  for (const s of [-1, 1]) mb.box(rx + s * 1.2 * r - 0.14 * r, y0 + 0.3 * r, 0, rx + s * 1.2 * r + 0.14 * r, y1, sz.rackBase + 0.75 * r, 'tflr');
  mb.box(rx - 1.3 * r, y1 - 0.12 * r, 0, rx + 1.3 * r, y1, sz.rackBase + 0.6 * r, 'tf');
  // the track's cover running to the pit, with a lighter seam
  mb.matc(look === 2 ? 10 : 9, lin(th.ret.rail));
  mb.box(g.ret.trackX - 0.9 * r, g.deckY0, 0, g.ret.trackX - 0.8 * r, g.ret.y0 - 2 * r, 0.52 * r, 'tl');

  // ---- the masking unit's wall: one painting for the whole width (see paintWall)
  mb.mat(7);
  const top = sz.wallTop;
  const zb = -sz.pitD;
  mb.q([XL, g.maskY - 2, zb], [XR, g.maskY - 2, zb], [XR, g.maskY - 2, top], [XL, g.maskY - 2, top], [0, 1, 0], [0, 1, 1, 1, 1, 0, 0, 0]);
  // the roof of the unit leans toward the bowler above the wall
  mb.matc(8, lin(th.mask.bezel));
  mb.q([XL, g.maskY - 2, top], [XR, g.maskY - 2, top], [XR, g.maskY + 400, top + 160], [XL, g.maskY + 400, top + 160], [0, -0.25, 0.97]);

  // ---- the scoreboard: a screen hung in the unit, turned to face the bowler's eye
  if (panel) {
    const hx = panel.w / 2;
    const hy = panel.h / 2;
    const c = [panel.cx, panel.cy, panel.cz];
    const R = panel.right;
    const U = panel.up;
    const pt = (sx, sy, k = 1) => [c[0] + R[0] * hx * sx * k + U[0] * hy * sy * k, c[1] + R[1] * hx * sx * k + U[1] * hy * sy * k, c[2] + R[2] * hx * sx * k + U[2] * hy * sy * k];
    const n = [panel.n[0], panel.n[1], panel.n[2]];
    mb.mat(11);
    mb.q(pt(-1, -1), pt(1, -1), pt(1, 1), pt(-1, 1), n, [0, 1, 1, 1, 1, 0, 0, 0]);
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
 * The masking unit's wall: what the far end looks like behind the pins, and what the lane and the
 * balls mirror. x across the whole width of the room, z from the pit's floor to the wall's top.
 * Returns the canvas (2048 wide) and the scoreboard's rectangle in it, for the reflection.
 */
export function paintWall(geo, sz, look, panel) {
  const W = 2048;
  const { XL, XR } = extent(geo);
  const zb = -sz.pitD;
  const top = sz.wallTop;
  const H = Math.round((W * (top - zb)) / (XR - XL));
  const c = cv2(W, H);
  if (!c) return null;
  const x = c.getContext('2d');
  const th = LOOK[look];
  const M = th.mask;
  const X = (wx) => ((wx - XL) / (XR - XL)) * W;
  const Z = (wz) => H - ((wz - zb) / (top - zb)) * H;
  const pitch = geo.gx1 - geo.gx0 + 0.12 * geo.W;
  const rand = rnd(77 + look);
  if (look === 0) {
    // cream units with turquoise bands, chrome rails and a row of small lamps
    const g0 = x.createLinearGradient(0, 0, 0, H);
    g0.addColorStop(0, '#d9ceb0');
    g0.addColorStop(0.5, '#efe6cc');
    g0.addColorStop(1, '#bfb394');
    x.fillStyle = g0;
    x.fillRect(0, 0, W, H);
    for (let k = -4; k <= 4; k++) {
      const cxw = geo.cx + k * pitch;
      const x0 = X(cxw - pitch / 2);
      const x1 = X(cxw + pitch / 2);
      x.fillStyle = k % 2 ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.05)';
      x.fillRect(x0, 0, x1 - x0, H);
      x.fillStyle = M.accentDark;
      x.fillRect(x0 - 3, 0, 6, H);
      // a turquoise band behind the pins and a starburst above
      x.fillStyle = M.accent;
      x.fillRect(x0, Z(0.9 * geo.ph), x1 - x0, Z(0.15 * geo.ph) - Z(0.9 * geo.ph));
      x.fillStyle = M.trim;
      x.fillRect(x0, Z(0.93 * geo.ph) - 4, x1 - x0, 4);
      for (let i = 0; i < 4; i++) {
        const sx = x0 + ((i + 0.5) / 4) * (x1 - x0);
        const sy = Z(sz.wallTop * 0.55);
        x.fillStyle = M.accent;
        x.globalAlpha = 0.5;
        star(x, sx, sy, 34, 8);
        x.globalAlpha = 1;
      }
    }
    x.fillStyle = 'rgba(255,243,196,0.95)';
    for (let i = 0; i < 90; i++) {
      x.beginPath();
      x.arc((i + 0.5) * (W / 90), Z(2.7 * geo.ph), 3.2, 0, TAU);
      x.fill();
    }
    x.fillStyle = M.trim;
    x.fillRect(0, Z(2.6 * geo.ph), W, 5);
  } else if (look === 1) {
    // brown wood panels, orange and gold stripes, big circles
    const g0 = x.createLinearGradient(0, 0, 0, H);
    g0.addColorStop(0, '#2c180c');
    g0.addColorStop(0.5, '#5a351c');
    g0.addColorStop(1, '#3a2010');
    x.fillStyle = g0;
    x.fillRect(0, 0, W, H);
    for (let i = 0; i < 160; i++) {
      x.strokeStyle = `rgba(20,8,0,${0.05 + rand() * 0.1})`;
      x.lineWidth = 1 + rand() * 2;
      const gx = rand() * W;
      x.beginPath();
      x.moveTo(gx, 0);
      x.lineTo(gx + (rand() - 0.5) * 30, H);
      x.stroke();
    }
    const stripes = [M.accent, M.trim, M.avocado || '#7c8a2c', M.trim, M.accent];
    stripes.forEach((col, i) => {
      x.fillStyle = col;
      const zz = 1.1 * geo.ph + i * 0.2 * geo.ph;
      x.fillRect(0, Z(zz), W, Z(zz - 0.16 * geo.ph) - Z(zz));
    });
    for (let k = -4; k <= 4; k++) {
      const cxw = geo.cx + k * pitch;
      x.strokeStyle = M.accent;
      x.lineWidth = 7;
      for (let i = 0; i < 3; i++) {
        x.beginPath();
        x.arc(X(cxw), Z(sz.wallTop * 0.6), 70 + i * 34, 0, TAU);
        x.stroke();
      }
      x.fillStyle = M.accentDark;
      x.fillRect(X(cxw - pitch / 2) - 4, 0, 8, H);
    }
  } else {
    // black light: near-black with neon lines, a grid and stars
    x.fillStyle = '#05030c';
    x.fillRect(0, 0, W, H);
    const g0 = x.createLinearGradient(0, H * 0.4, 0, H);
    g0.addColorStop(0, 'rgba(60,20,120,0)');
    g0.addColorStop(1, 'rgba(90,30,190,0.35)');
    x.fillStyle = g0;
    x.fillRect(0, 0, W, H);
    for (let i = 0; i < 260; i++) {
      x.fillStyle = `rgba(190,239,255,${0.15 + rand() * 0.6})`;
      const s = 1 + rand() * 2.4;
      x.fillRect(rand() * W, rand() * H * 0.7, s, s);
    }
    const neon = [th.neon.cyan, th.neon.magenta, th.neon.lime, th.neon.violet];
    neon.forEach((col, i) => {
      x.save();
      x.shadowColor = col;
      x.shadowBlur = 24;
      x.strokeStyle = col;
      x.lineWidth = 6;
      const zz = (0.9 + i * 0.32) * geo.ph;
      x.beginPath();
      x.moveTo(0, Z(zz));
      x.lineTo(W, Z(zz));
      x.stroke();
      x.restore();
    });
    for (let k = -4; k <= 4; k++) {
      const cxw = geo.cx + k * pitch;
      x.save();
      x.shadowColor = th.neon.violet;
      x.shadowBlur = 20;
      x.strokeStyle = th.neon.violet;
      x.lineWidth = 5;
      x.beginPath();
      x.moveTo(X(cxw - pitch / 2), 0);
      x.lineTo(X(cxw - pitch / 2), H);
      x.stroke();
      x.strokeStyle = th.neon.magenta;
      x.beginPath();
      x.arc(X(cxw), Z(sz.wallTop * 0.62), 80, 0, TAU);
      x.stroke();
      x.restore();
    }
  }
  // the scoreboard's place: a pale rectangle, so the lane and the balls mirror a lit screen
  if (panel) {
    const px = X(panel.cx);
    const pw = (panel.w / (XR - XL)) * W;
    const pz = Z(panel.cz);
    const ph2 = (panel.h / (top - zb)) * H;
    x.fillStyle = look === 2 ? 'rgba(110,60,220,0.9)' : 'rgba(255,248,225,0.95)';
    x.fillRect(px - pw / 2, pz - ph2 / 2, pw, ph2);
  }
  return c;
}

function star(x, cx, cy, R, n) {
  x.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const a = (i / (n * 2)) * TAU;
    const rr = i % 2 ? R * 0.28 : R;
    x.lineTo(cx + rr * Math.cos(a), cy + rr * Math.sin(a));
  }
  x.closePath();
  x.fill();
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

/** The look's colours as the lane's wood bake wants them (linear). */
export function woodParams(look) {
  const th = LOOK[look];
  return {
    maple: [lin(th.lane.base), lin(th.lane.dark), lin(th.lane.light)],
    pine: [lin(th.approach.base), lin(th.approach.dark), lin(th.approach.light)],
    deck: [lin(th.deck.base), lin(th.deck.dark), lin(th.deck.light)],
    neighbour: [lin(th.neighbour.base), lin(th.neighbour.dark), lin(th.neighbour.light)],
    ink: lin(th.inlay),
    wood: th.wood,
  };
}

/** A ball colour's palette (linear). */
export function ballColors(look, ci) {
  const b = BALLS[look][((ci | 0) % 6 + 6) % 6];
  return { base: lin(b.base), dark: lin(b.dark), light: lin(b.light), swirl: lin(b.swirl) };
}

export { LOOK, BALLS };
