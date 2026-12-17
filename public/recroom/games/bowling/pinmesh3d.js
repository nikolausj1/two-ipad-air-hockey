// Bowling in true 3D: the meshes of a pin and a ball, and the matrix of a pose. Pure maths and
// arrays (no DOM, no GL): runs under plain node. See docs/rec-room/CONTRACT-bowling3d.md section 3.
//
// A pin is a lathe of the regulation outline in pinshape.js (the sim's own table), resampled
// smoothly so the belly and the neck shade like plastic and not like a stack of cones. It is built
// in px for a pin of height `ph`, standing on z = 0 with its axis along +z (the pin's own frame of
// contract section 1). A ball is a sphere of radius `r` about the origin.

import { PIN_PROFILE } from './pinshape.js';

/**
 * The outline as a smooth function: [h, r] in units of the pin's height, resampled to `n + 1`
 * points with a monotone cubic through the table (no overshoot at the neck). Dense near both ends.
 * @param {number} n
 */
export function smoothProfile(n = 72) {
  const P = PIN_PROFILE;
  const m = P.length;
  const h = P.map((p) => p[0]);
  const r = P.map((p) => p[1]);
  // Fritsch-Carlson slopes
  const d = [];
  for (let i = 0; i < m - 1; i++) d.push((r[i + 1] - r[i]) / (h[i + 1] - h[i]));
  const t = new Array(m).fill(0);
  t[0] = d[0];
  t[m - 1] = d[m - 2];
  for (let i = 1; i < m - 1; i++) {
    if (d[i - 1] * d[i] <= 0) t[i] = 0;
    else {
      const w1 = 2 * (h[i + 1] - h[i]) + (h[i] - h[i - 1]);
      const w2 = (h[i + 1] - h[i]) + 2 * (h[i] - h[i - 1]);
      t[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  const out = [];
  let seg = 0;
  for (let k = 0; k <= n; k++) {
    // cosine spacing: more points at the foot and the crown, where the outline turns fastest
    const x = 0.5 - 0.5 * Math.cos((k / n) * Math.PI);
    while (seg < m - 2 && x > h[seg + 1]) seg++;
    const x0 = h[seg];
    const x1 = h[seg + 1];
    const w = x1 - x0;
    const s = Math.min(1, Math.max(0, (x - x0) / w));
    const h00 = 2 * s * s * s - 3 * s * s + 1;
    const h10 = s * s * s - 2 * s * s + s;
    const h01 = -2 * s * s * s + 3 * s * s;
    const h11 = s * s * s - s * s;
    const rv = h00 * r[seg] + h10 * w * t[seg] + h01 * r[seg + 1] + h11 * w * t[seg + 1];
    out.push([x, Math.max(0, rv)]);
  }
  return out;
}

/**
 * The pin's mesh: { position, normal, uv, index } in px, base centre at the origin, axis +z. The
 * foot is a flat disc. uv.x is the angle round (0..1), uv.y the height in units of the pin's height.
 * @param {number} ph the pin's height in px
 * @param {number} seg steps round
 */
export function pinGeometry(ph, seg = 40) {
  const prof = smoothProfile(72);
  const np = prof.length;
  const nv = (seg + 1) * (np + 2);
  const position = new Float32Array(nv * 3);
  const normal = new Float32Array(nv * 3);
  const uv = new Float32Array(nv * 2);
  const index = new Uint32Array(seg * (np + 1) * 6);
  // rows: 0 foot centre, 1 foot rim (both facing down), then the outline (smooth normals)
  const rows = [];
  rows.push({ r: 0, z: 0, nr: 0, nz: -1, h: 0 });
  rows.push({ r: prof[0][1], z: 0, nr: 0, nz: -1, h: 0 });
  for (let k = 0; k < np; k++) {
    const [h, r] = prof[k];
    const a = prof[Math.max(0, k - 1)];
    const b = prof[Math.min(np - 1, k + 1)];
    // outward normal of the outline: (dh, -dr) in (r, z) means n = (dz, -dr) with dz along the height
    let nr = b[0] - a[0];
    let nz = -(b[1] - a[1]);
    const l = Math.hypot(nr, nz) || 1;
    nr /= l;
    nz /= l;
    rows.push({ r, z: h, nr, nz, h });
  }
  // the first outline row is the foot's rim again but with the side's normal
  const R = rows.length;
  let v = 0;
  for (let s = 0; s <= seg; s++) {
    const a = (s / seg) * Math.PI * 2;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    for (let k = 0; k < R; k++) {
      const row = rows[k];
      position[v * 3] = row.r * ph * c;
      position[v * 3 + 1] = row.r * ph * sn;
      position[v * 3 + 2] = row.z * ph;
      normal[v * 3] = row.nr * c;
      normal[v * 3 + 1] = row.nr * sn;
      normal[v * 3 + 2] = row.nz;
      uv[v * 2] = s / seg;
      uv[v * 2 + 1] = row.h;
      v++;
    }
  }
  let ii = 0;
  for (let s = 0; s < seg; s++) {
    for (let k = 0; k < R - 1; k++) {
      const a = s * R + k;
      const b = a + R;
      if (k === 0) {
        // the foot's disc: seen from below, counter-clockwise
        index[ii++] = a;
        index[ii++] = b + 1;
        index[ii++] = a + 1;
        index[ii++] = a;
        index[ii++] = b;
        index[ii++] = b + 1;
      } else {
        index[ii++] = a;
        index[ii++] = b;
        index[ii++] = a + 1;
        index[ii++] = a + 1;
        index[ii++] = b;
        index[ii++] = b + 1;
      }
    }
  }
  return { position, normal, uv, index: index.subarray(0, ii) };
}

/**
 * A UV sphere of radius `r`, normals pointing out. uv is (round, down) in 0..1.
 */
export function sphereGeometry(r, segU = 48, segV = 26) {
  const nv = (segU + 1) * (segV + 1);
  const position = new Float32Array(nv * 3);
  const normal = new Float32Array(nv * 3);
  const uv = new Float32Array(nv * 2);
  const index = new Uint32Array(segU * segV * 6);
  let v = 0;
  for (let j = 0; j <= segV; j++) {
    const th = (j / segV) * Math.PI;
    const st = Math.sin(th);
    const ct = Math.cos(th);
    for (let i = 0; i <= segU; i++) {
      const ph = (i / segU) * Math.PI * 2;
      const x = st * Math.cos(ph);
      const y = st * Math.sin(ph);
      position[v * 3] = x * r;
      position[v * 3 + 1] = y * r;
      position[v * 3 + 2] = ct * r;
      normal[v * 3] = x;
      normal[v * 3 + 1] = y;
      normal[v * 3 + 2] = ct;
      uv[v * 2] = i / segU;
      uv[v * 2 + 1] = j / segV;
      v++;
    }
  }
  let ii = 0;
  for (let j = 0; j < segV; j++) {
    for (let i = 0; i < segU; i++) {
      const a = j * (segU + 1) + i;
      const b = a + segU + 1;
      index[ii++] = a;
      index[ii++] = b;
      index[ii++] = a + 1;
      index[ii++] = a + 1;
      index[ii++] = b;
      index[ii++] = b + 1;
    }
  }
  return { position, normal, uv, index };
}

/**
 * The matrix of a pose: rotation by the unit quaternion (w, x, y, z), scaled by `s`, then moved to
 * (tx, ty, tz). Column-major, for GL. Hamilton product `v_lane = q v conj(q)` (contract section 1).
 */
export function poseMatrix(qw, qx, qy, qz, tx, ty, tz, s, out) {
  const m = out || new Float32Array(16);
  const xx = qx * qx;
  const yy = qy * qy;
  const zz = qz * qz;
  const xy = qx * qy;
  const xz = qx * qz;
  const yz = qy * qz;
  const wx = qw * qx;
  const wy = qw * qy;
  const wz = qw * qz;
  m[0] = (1 - 2 * (yy + zz)) * s;
  m[1] = 2 * (xy + wz) * s;
  m[2] = 2 * (xz - wy) * s;
  m[3] = 0;
  m[4] = 2 * (xy - wz) * s;
  m[5] = (1 - 2 * (xx + zz)) * s;
  m[6] = 2 * (yz + wx) * s;
  m[7] = 0;
  m[8] = 2 * (xz + wy) * s;
  m[9] = 2 * (yz - wx) * s;
  m[10] = (1 - 2 * (xx + yy)) * s;
  m[11] = 0;
  m[12] = tx;
  m[13] = ty;
  m[14] = tz;
  m[15] = 1;
  return m;
}

/** a * b for unit quaternions as [w, x, y, z] arrays, into `out` (may be a or b). */
export function quatMul(a, b, out) {
  const aw = a[0], ax = a[1], ay = a[2], az = a[3];
  const bw = b[0], bx = b[1], by = b[2], bz = b[3];
  out[0] = aw * bw - ax * bx - ay * by - az * bz;
  out[1] = aw * bx + ax * bw + ay * bz - az * by;
  out[2] = aw * by - ax * bz + ay * bw + az * bx;
  out[3] = aw * bz + ax * by - ay * bx + az * bw;
  return out;
}

/** The quaternion for a turn of `angle` about the unit axis (ax, ay, az), into `out`. */
export function quatAxis(ax, ay, az, angle, out) {
  const h = angle / 2;
  const s = Math.sin(h);
  out[0] = Math.cos(h);
  out[1] = ax * s;
  out[2] = ay * s;
  out[3] = az * s;
  return out;
}

/** Normalise a quaternion in place. */
export function quatNorm(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  q[0] /= l;
  q[1] /= l;
  q[2] /= l;
  q[3] /= l;
  return q;
}

/**
 * The pin's axis (+z of its own frame) in the lane frame, into `out` [x, y, z].
 * @param {{qw:number,qx:number,qy:number,qz:number}} p
 */
export function pinAxis(p, out) {
  const qw = p.qw === undefined ? 1 : p.qw;
  const qx = p.qx || 0;
  const qy = p.qy || 0;
  const qz = p.qz || 0;
  out[0] = 2 * (qx * qz + qw * qy);
  out[1] = 2 * (qy * qz - qw * qx);
  out[2] = 1 - 2 * (qx * qx + qy * qy);
  return out;
}
