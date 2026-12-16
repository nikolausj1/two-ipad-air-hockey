// A small hand-written WebGL2 kit, with no game in it: a context, programs, meshes, textures,
// a depth-only shadow target, the mat4 helpers the cameras lack, mesh builders and a tiny seeded
// noise for painting textures on a 2D canvas. Used by Cornhole's view (games/cornhole/view.js) and
// meant for the next 3D game too. Plain ES module, no dependencies.
//
//   const k = createKit(canvas, { onLost, onRestored });   // k.gl is the WebGL2 context
//   const p = k.program(vs, fs);      p.use(); gl.uniform1f(p.u.uTime, t);
//   const m = k.mesh({ position, normal, uv, extra, index, dynamic });  m.update('position', arr); m.draw();
//   const t = k.texture(canvas, { mipmap: true, repeat: true, srgb: false });
//   const s = k.shadowTarget(2048);   // { tex, fbo, size }
//   k.dispose();                      // everything made through k
//
// Attribute locations are fixed so any program can draw any mesh:
//   0 position (vec3), 1 normal (vec3), 2 uv (vec2), 3 extra (1 to 4 floats).
// Shaders declare them with layout(location = n).

export const ATTR = { position: 0, normal: 1, uv: 2, extra: 3 };

// ---------------------------------------------------------------------------------------------
// mat4 (column-major Float32Array(16), as GL wants). Every function writes into `out` when given,
// so a frame can run without allocating.

export const mat4 = {
  create() {
    const m = new Float32Array(16);
    m[0] = m[5] = m[10] = m[15] = 1;
    return m;
  },
  identity(out) {
    out.fill(0);
    out[0] = out[5] = out[10] = out[15] = 1;
    return out;
  },
  /** out = a * b */
  mul(a, b, out) {
    const o = out || new Float32Array(16);
    const a0 = a[0], a1 = a[1], a2 = a[2], a3 = a[3], a4 = a[4], a5 = a[5], a6 = a[6], a7 = a[7];
    const a8 = a[8], a9 = a[9], a10 = a[10], a11 = a[11], a12 = a[12], a13 = a[13], a14 = a[14], a15 = a[15];
    for (let c = 0; c < 4; c++) {
      const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
      o[c * 4] = a0 * b0 + a4 * b1 + a8 * b2 + a12 * b3;
      o[c * 4 + 1] = a1 * b0 + a5 * b1 + a9 * b2 + a13 * b3;
      o[c * 4 + 2] = a2 * b0 + a6 * b1 + a10 * b2 + a14 * b3;
      o[c * 4 + 3] = a3 * b0 + a7 * b1 + a11 * b2 + a15 * b3;
    }
    return o;
  },
  ortho(l, r, b, t, n, f, out) {
    const o = out || new Float32Array(16);
    o.fill(0);
    o[0] = 2 / (r - l);
    o[5] = 2 / (t - b);
    o[10] = -2 / (f - n);
    o[12] = -(r + l) / (r - l);
    o[13] = -(t + b) / (t - b);
    o[14] = -(f + n) / (f - n);
    o[15] = 1;
    return o;
  },
  perspective(fovy, aspect, n, f, out) {
    const o = out || new Float32Array(16);
    const t = 1 / Math.tan(fovy / 2);
    o.fill(0);
    o[0] = t / aspect;
    o[5] = t;
    o[10] = (f + n) / (n - f);
    o[11] = -1;
    o[14] = (2 * f * n) / (n - f);
    return o;
  },
  lookAt(eye, target, up, out) {
    const o = out || new Float32Array(16);
    let fx = target[0] - eye[0], fy = target[1] - eye[1], fz = target[2] - eye[2];
    let l = Math.hypot(fx, fy, fz) || 1;
    fx /= l; fy /= l; fz /= l;
    let sx = fy * up[2] - fz * up[1], sy = fz * up[0] - fx * up[2], sz = fx * up[1] - fy * up[0];
    l = Math.hypot(sx, sy, sz) || 1;
    sx /= l; sy /= l; sz /= l;
    const ux = sy * fz - sz * fy, uy = sz * fx - sx * fz, uz = sx * fy - sy * fx;
    o[0] = sx; o[4] = sy; o[8] = sz;
    o[1] = ux; o[5] = uy; o[9] = uz;
    o[2] = -fx; o[6] = -fy; o[10] = -fz;
    o[3] = 0; o[7] = 0; o[11] = 0;
    o[12] = -(sx * eye[0] + sy * eye[1] + sz * eye[2]);
    o[13] = -(ux * eye[0] + uy * eye[1] + uz * eye[2]);
    o[14] = fx * eye[0] + fy * eye[1] + fz * eye[2];
    o[15] = 1;
    return o;
  },
  transpose(a, out) {
    const o = out || new Float32Array(16);
    if (o === a) {
      let t;
      t = a[1]; a[1] = a[4]; a[4] = t;
      t = a[2]; a[2] = a[8]; a[8] = t;
      t = a[3]; a[3] = a[12]; a[12] = t;
      t = a[6]; a[6] = a[9]; a[9] = t;
      t = a[7]; a[7] = a[13]; a[13] = t;
      t = a[11]; a[11] = a[14]; a[14] = t;
      return o;
    }
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r * 4 + c];
    return o;
  },
  /** General inverse; a singular matrix gives zeros. */
  invert(a, out) {
    const o = out || new Float32Array(16);
    const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
    const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
    const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
    const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
    const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
    const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
    const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
    const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
    let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
    det = det ? 1 / det : 0;
    o[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
    o[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
    o[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
    o[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
    o[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
    o[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
    o[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
    o[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
    o[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
    o[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
    o[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
    o[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
    o[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
    o[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
    o[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
    o[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
    return o;
  },
  /** The 3x3 normal matrix (inverse transpose of the upper 3x3) as a Float32Array(9). */
  normalMatrix(a, out) {
    const o = out || new Float32Array(9);
    const a00 = a[0], a01 = a[1], a02 = a[2], a10 = a[4], a11 = a[5], a12 = a[6], a20 = a[8], a21 = a[9], a22 = a[10];
    const b01 = a22 * a11 - a12 * a21, b11 = -a22 * a10 + a12 * a20, b21 = a21 * a10 - a11 * a20;
    let det = a00 * b01 + a01 * b11 + a02 * b21;
    det = det ? 1 / det : 0;
    o[0] = b01 * det;
    o[1] = (-a22 * a01 + a02 * a21) * det;
    o[2] = (a12 * a01 - a02 * a11) * det;
    o[3] = b11 * det;
    o[4] = (a22 * a00 - a02 * a20) * det;
    o[5] = (-a12 * a00 + a02 * a10) * det;
    o[6] = b21 * det;
    o[7] = (-a21 * a00 + a01 * a20) * det;
    o[8] = (a11 * a00 - a01 * a10) * det;
    // that is the inverse; transpose it
    let t;
    t = o[1]; o[1] = o[3]; o[3] = t;
    t = o[2]; o[2] = o[6]; o[6] = t;
    t = o[5]; o[5] = o[7]; o[7] = t;
    return o;
  },
  /** A rigid transform from an origin and three axis vectors (columns). */
  fromBasis(ox, oy, oz, ax, ay, az, out) {
    const o = out || new Float32Array(16);
    o[0] = ax[0]; o[1] = ax[1]; o[2] = ax[2]; o[3] = 0;
    o[4] = ay[0]; o[5] = ay[1]; o[6] = ay[2]; o[7] = 0;
    o[8] = az[0]; o[9] = az[1]; o[10] = az[2]; o[11] = 0;
    o[12] = ox; o[13] = oy; o[14] = oz; o[15] = 1;
    return o;
  },
  translate(x, y, z, out) {
    const o = mat4.identity(out || new Float32Array(16));
    o[12] = x; o[13] = y; o[14] = z;
    return o;
  },
  rotateX(a, out) {
    const o = mat4.identity(out || new Float32Array(16));
    const c = Math.cos(a), s = Math.sin(a);
    o[5] = c; o[6] = s; o[9] = -s; o[10] = c;
    return o;
  },
  rotateY(a, out) {
    const o = mat4.identity(out || new Float32Array(16));
    const c = Math.cos(a), s = Math.sin(a);
    o[0] = c; o[2] = -s; o[8] = s; o[10] = c;
    return o;
  },
  rotateZ(a, out) {
    const o = mat4.identity(out || new Float32Array(16));
    const c = Math.cos(a), s = Math.sin(a);
    o[0] = c; o[1] = s; o[4] = -s; o[5] = c;
    return o;
  },
  /** Transform the point (x, y, z, 1) and divide by w. */
  transformPoint(m, x, y, z, out) {
    const o = out || [0, 0, 0];
    const w = m[3] * x + m[7] * y + m[11] * z + m[15] || 1;
    o[0] = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w;
    o[1] = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
    o[2] = (m[2] * x + m[6] * y + m[10] * z + m[14]) / w;
    return o;
  },
};

// ---------------------------------------------------------------------------------------------
// Geometry builders. Each returns plain arrays { position, normal, uv, index } (Float32Array /
// Uint32Array) in the object's own frame. `transformGeometry` bakes a matrix in; `mergeGeometry`
// joins several (with an optional per-part `extra` value) so a static scene is one draw.

function geom(nv, ni) {
  return { position: new Float32Array(nv * 3), normal: new Float32Array(nv * 3), uv: new Float32Array(nv * 2), index: new Uint32Array(ni) };
}

/**
 * A box centred on the origin, `sx` by `sy` by `sz`. UVs are in metres on each face (u along the
 * face's longer in-plane box axis in the order x, y, z), so a procedural grain can run along u.
 */
export function boxGeometry(sx, sy, sz) {
  const g = geom(24, 36);
  const hx = sx / 2, hy = sy / 2, hz = sz / 2;
  // face: normal, u axis, v axis (unit), half sizes along u and v
  const faces = [
    [[1, 0, 0], [0, 1, 0], [0, 0, 1], hy, hz, hx],
    [[-1, 0, 0], [0, -1, 0], [0, 0, 1], hy, hz, hx],
    [[0, 1, 0], [-1, 0, 0], [0, 0, 1], hx, hz, hy],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1], hx, hz, hy],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0], hx, hy, hz],
    [[0, 0, -1], [-1, 0, 0], [0, 1, 0], hx, hy, hz],
  ];
  let v = 0, i = 0;
  for (const [n, a, b, ha, hb, hn] of faces) {
    // put u along the longer side
    const swap = hb > ha;
    const ua = swap ? b : a, va = swap ? a : b, hu = swap ? hb : ha, hv = swap ? ha : hb;
    const base = v;
    for (const [su, sv] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      for (let k = 0; k < 3; k++) {
        g.position[v * 3 + k] = n[k] * hn + ua[k] * hu * su + va[k] * hv * sv;
        g.normal[v * 3 + k] = n[k];
      }
      g.uv[v * 2] = (su + 1) * hu;
      g.uv[v * 2 + 1] = (sv + 1) * hv;
      v++;
    }
    // winding: counter-clockwise seen from outside
    const cx = ua[1] * va[2] - ua[2] * va[1], cy = ua[2] * va[0] - ua[0] * va[2], cz = ua[0] * va[1] - ua[1] * va[0];
    const out = cx * n[0] + cy * n[1] + cz * n[2] > 0;
    const q = out ? [0, 1, 2, 2, 1, 3] : [0, 2, 1, 1, 2, 3];
    for (const k of q) g.index[i++] = base + k;
  }
  return g;
}

/**
 * A box with its edges rounded (radius r) by pushing a subdivided box's vertices onto a rounded
 * shape; `seg` subdivisions per edge region. Normals are smooth. UVs as boxGeometry (metres).
 */
export function roundedBoxGeometry(sx, sy, sz, r, seg = 3) {
  const n = seg * 2 + 1; // grid per face side
  const faces = [
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, -1, 0], [0, 0, 1]],
    [[0, 1, 0], [-1, 0, 0], [0, 0, 1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
  ];
  const nv = 6 * (n + 1) * (n + 1);
  const g = geom(nv, 6 * n * n * 6);
  const h = [sx / 2, sy / 2, sz / 2];
  const rr = Math.min(r, h[0], h[1], h[2]);
  // positions along a side: the flat middle and `seg` steps over each rounded end
  const along = (hs) => {
    const t = [];
    for (let k = 0; k <= n; k++) {
      let s;
      if (k <= seg) s = -hs + (rr * k) / seg;
      else if (k >= n - seg) s = hs - (rr * (n - k)) / seg;
      else s = -hs + rr + ((2 * hs - 2 * rr) * (k - seg)) / (n - 2 * seg);
      t.push(s);
    }
    return t;
  };
  let v = 0, ii = 0;
  for (const [nn, a, b] of faces) {
    const ia = a.findIndex((c) => c !== 0), ib = b.findIndex((c) => c !== 0), inn = nn.findIndex((c) => c !== 0);
    const ta = along(h[ia]), tb = along(h[ib]);
    const base = v;
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        const p = [0, 0, 0];
        p[ia] = ta[i] * a[ia];
        p[ib] = tb[j] * b[ib];
        p[inn] = h[inn] * nn[inn];
        // the inner box and the push out to the rounded surface
        const c = [Math.max(-h[0] + rr, Math.min(h[0] - rr, p[0])), Math.max(-h[1] + rr, Math.min(h[1] - rr, p[1])), Math.max(-h[2] + rr, Math.min(h[2] - rr, p[2]))];
        let dx = p[0] - c[0], dy = p[1] - c[1], dz = p[2] - c[2];
        const l = Math.hypot(dx, dy, dz) || 1;
        dx /= l; dy /= l; dz /= l;
        g.position[v * 3] = c[0] + dx * rr;
        g.position[v * 3 + 1] = c[1] + dy * rr;
        g.position[v * 3 + 2] = c[2] + dz * rr;
        g.normal[v * 3] = dx; g.normal[v * 3 + 1] = dy; g.normal[v * 3 + 2] = dz;
        g.uv[v * 2] = ta[i] + h[ia];
        g.uv[v * 2 + 1] = tb[j] + h[ib];
        v++;
      }
    }
    const cx = a[1] * b[2] - a[2] * b[1], cy = a[2] * b[0] - a[0] * b[2], cz = a[0] * b[1] - a[1] * b[0];
    const out = cx * nn[0] + cy * nn[1] + cz * nn[2] > 0;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const q0 = base + j * (n + 1) + i, q1 = q0 + 1, q2 = q0 + n + 1, q3 = q2 + 1;
        if (out) { g.index.set([q0, q1, q2, q2, q1, q3], ii); } else { g.index.set([q0, q2, q1, q1, q2, q3], ii); }
        ii += 6;
      }
    }
  }
  return g;
}

/** A flat grid in the x-y plane, `sx` by `sy`, centred, facing +z, `nx` by `ny` cells. UV 0..1. */
export function planeGeometry(sx, sy, nx = 1, ny = 1) {
  const g = geom((nx + 1) * (ny + 1), nx * ny * 6);
  let v = 0;
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      g.position[v * 3] = (i / nx - 0.5) * sx;
      g.position[v * 3 + 1] = (j / ny - 0.5) * sy;
      g.normal[v * 3 + 2] = 1;
      g.uv[v * 2] = i / nx;
      g.uv[v * 2 + 1] = j / ny;
      v++;
    }
  }
  let k = 0;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      g.index.set([a, a + 1, a + nx + 1, a + nx + 1, a + 1, a + nx + 2], k);
      k += 6;
    }
  }
  return g;
}

/**
 * A surface of revolution about +z: `profile` is [[r, z], ...] from one end to the other; `seg`
 * steps round. UV: u round (0..1), v along the profile (metres of profile length). Normals come
 * from the profile's slope (outward for a profile walked upward).
 */
export function latheGeometry(profile, seg = 32, a0 = 0, a1 = Math.PI * 2) {
  const np = profile.length;
  const g = geom((seg + 1) * np, seg * (np - 1) * 6);
  const len = [0];
  for (let k = 1; k < np; k++) len.push(len[k - 1] + Math.hypot(profile[k][0] - profile[k - 1][0], profile[k][1] - profile[k - 1][1]));
  let v = 0;
  for (let s = 0; s <= seg; s++) {
    const a = a0 + ((a1 - a0) * s) / seg;
    const c = Math.cos(a), sn = Math.sin(a);
    for (let k = 0; k < np; k++) {
      const [r, z] = profile[k];
      const p = profile[Math.max(0, k - 1)], q = profile[Math.min(np - 1, k + 1)];
      // tangent (dr, dz); the outward normal is (dz, -dr)
      let nr = q[1] - p[1], nz = -(q[0] - p[0]);
      const l = Math.hypot(nr, nz) || 1;
      nr /= l; nz /= l;
      g.position[v * 3] = r * c;
      g.position[v * 3 + 1] = r * sn;
      g.position[v * 3 + 2] = z;
      g.normal[v * 3] = nr * c;
      g.normal[v * 3 + 1] = nr * sn;
      g.normal[v * 3 + 2] = nz;
      g.uv[v * 2] = s / seg;
      g.uv[v * 2 + 1] = len[k];
      v++;
    }
  }
  let ii = 0;
  for (let s = 0; s < seg; s++) {
    for (let k = 0; k < np - 1; k++) {
      const a = s * np + k, b = a + np;
      g.index.set([a, b, a + 1, a + 1, b, b + 1], ii);
      ii += 6;
    }
  }
  return g;
}

/** A capped cylinder about +z from z = 0 to z = h. */
export function cylinderGeometry(r, h, seg = 24) {
  const side = latheGeometry([[r, 0], [r, h]], seg);
  const cap = (z, up) => {
    const g = geom(seg + 2, seg * 3);
    g.position[2] = z;
    g.normal[2] = up ? 1 : -1;
    g.uv[0] = 0.5; g.uv[1] = 0.5;
    for (let s = 0; s <= seg; s++) {
      const a = (s / seg) * Math.PI * 2;
      const v = s + 1;
      g.position[v * 3] = r * Math.cos(a);
      g.position[v * 3 + 1] = r * Math.sin(a);
      g.position[v * 3 + 2] = z;
      g.normal[v * 3 + 2] = up ? 1 : -1;
      g.uv[v * 2] = 0.5 + 0.5 * Math.cos(a);
      g.uv[v * 2 + 1] = 0.5 + 0.5 * Math.sin(a);
    }
    for (let s = 0; s < seg; s++) {
      if (up) g.index.set([0, s + 1, s + 2], s * 3);
      else g.index.set([0, s + 2, s + 1], s * 3);
    }
    return g;
  };
  return mergeGeometry([side, cap(0, false), cap(h, true)]);
}

/**
 * A tube of radius r along a path of points [[x, y, z], ...], `seg` steps round. UV: u along the
 * path in metres, v round 0..1.
 */
export function tubeGeometry(path, r, seg = 8) {
  const np = path.length;
  const g = geom(np * (seg + 1), (np - 1) * seg * 6);
  let len = 0;
  // a frame carried along the path (parallel transport, near enough for gentle curves)
  let prevN = null;
  let v = 0;
  for (let k = 0; k < np; k++) {
    const p = path[k];
    const a = path[Math.max(0, k - 1)], b = path[Math.min(np - 1, k + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2];
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl; ty /= tl; tz /= tl;
    let n = prevN || (Math.abs(tz) < 0.9 ? [0, 0, 1] : [1, 0, 0]);
    // remove the tangent part and normalise
    const d = n[0] * tx + n[1] * ty + n[2] * tz;
    n = [n[0] - d * tx, n[1] - d * ty, n[2] - d * tz];
    const nl = Math.hypot(n[0], n[1], n[2]) || 1;
    n = [n[0] / nl, n[1] / nl, n[2] / nl];
    prevN = n;
    const bx = ty * n[2] - tz * n[1], by = tz * n[0] - tx * n[2], bz = tx * n[1] - ty * n[0];
    if (k > 0) len += Math.hypot(p[0] - path[k - 1][0], p[1] - path[k - 1][1], p[2] - path[k - 1][2]);
    for (let s = 0; s <= seg; s++) {
      const ang = (s / seg) * Math.PI * 2;
      const c = Math.cos(ang), sn = Math.sin(ang);
      const nx = n[0] * c + bx * sn, ny = n[1] * c + by * sn, nz = n[2] * c + bz * sn;
      g.position[v * 3] = p[0] + nx * r;
      g.position[v * 3 + 1] = p[1] + ny * r;
      g.position[v * 3 + 2] = p[2] + nz * r;
      g.normal[v * 3] = nx; g.normal[v * 3 + 1] = ny; g.normal[v * 3 + 2] = nz;
      g.uv[v * 2] = len;
      g.uv[v * 2 + 1] = s / seg;
      v++;
    }
  }
  let ii = 0;
  for (let k = 0; k < np - 1; k++) {
    for (let s = 0; s < seg; s++) {
      const a = k * (seg + 1) + s, b = a + seg + 1;
      g.index.set([a, b, a + 1, a + 1, b, b + 1], ii);
      ii += 6;
    }
  }
  return g;
}

/** Bake a 4x4 into a geometry (positions as points, normals by the normal matrix). Returns a new one. */
export function transformGeometry(g, m) {
  const nm = mat4.normalMatrix(m);
  const out = { position: new Float32Array(g.position.length), normal: new Float32Array(g.normal.length), uv: g.uv.slice(), index: g.index.slice() };
  if (g.extra) { out.extra = g.extra.slice(); out.extraSize = g.extraSize; }
  const nv = g.position.length / 3;
  for (let v = 0; v < nv; v++) {
    const x = g.position[v * 3], y = g.position[v * 3 + 1], z = g.position[v * 3 + 2];
    out.position[v * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
    out.position[v * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    out.position[v * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
    const a = g.normal[v * 3], b = g.normal[v * 3 + 1], c = g.normal[v * 3 + 2];
    let nx = nm[0] * a + nm[3] * b + nm[6] * c, ny = nm[1] * a + nm[4] * b + nm[7] * c, nz = nm[2] * a + nm[5] * b + nm[8] * c;
    const l = Math.hypot(nx, ny, nz) || 1;
    out.normal[v * 3] = nx / l; out.normal[v * 3 + 1] = ny / l; out.normal[v * 3 + 2] = nz / l;
  }
  return out;
}

/**
 * Join geometries into one. `extras` (optional) gives each part a constant `extra` value (a number
 * or an array of up to 4), so one shader can tell the parts apart (a material id, say).
 */
export function mergeGeometry(parts, extras) {
  let nv = 0, ni = 0;
  for (const p of parts) { nv += p.position.length / 3; ni += p.index.length; }
  const g = geom(nv, ni);
  // parts may carry their own per-vertex `extra` (extraSize floats each); `extras` overrides
  let es = 0;
  if (extras) es = Math.max(...extras.map((e) => (Array.isArray(e) ? e.length : 1)));
  for (const p of parts) if (p.extra) es = Math.max(es, p.extraSize || 1);
  if (es) { g.extra = new Float32Array(nv * es); g.extraSize = es; }
  let v = 0, i = 0;
  parts.forEach((p, pi) => {
    const n = p.position.length / 3;
    g.position.set(p.position, v * 3);
    g.normal.set(p.normal, v * 3);
    if (p.uv) g.uv.set(p.uv, v * 2);
    for (let k = 0; k < p.index.length; k++) g.index[i + k] = p.index[k] + v;
    if (es) {
      const e = extras ? extras[pi] : null;
      const ps = p.extraSize || 1;
      for (let k = 0; k < n; k++) {
        for (let c = 0; c < es; c++) {
          let val = 0;
          if (e != null) val = Array.isArray(e) ? e[c] || 0 : c === 0 ? e : 0;
          else if (p.extra && c < ps) val = p.extra[k * ps + c];
          g.extra[(v + k) * es + c] = val;
        }
      }
    }
    v += n;
    i += p.index.length;
  });
  return g;
}

// ---------------------------------------------------------------------------------------------
// Seeded noise for painting textures on a 2D canvas (and anything else that must look the same
// on every device). Not for the sim.

/** mulberry32: a small fast seeded generator, returns () => [0, 1). */
export function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Integer hash of (x, y, seed) to [0, 1). */
export function hash2(x, y, seed = 0) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 2246822519)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * Smooth value noise in 2D, [0, 1). With `period` (an integer) it tiles every `period` units, so
 * a texture painted from it repeats without a seam.
 */
export function noise2(x, y, seed = 0, period = 0) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  let x0 = xi, x1 = xi + 1, y0 = yi, y1 = yi + 1;
  if (period) {
    x0 = ((x0 % period) + period) % period; x1 = ((x1 % period) + period) % period;
    y0 = ((y0 % period) + period) % period; y1 = ((y1 % period) + period) % period;
  }
  const a = hash2(x0, y0, seed), b = hash2(x1, y0, seed), c = hash2(x0, y1, seed), d = hash2(x1, y1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/** Fractal sum of noise2, `oct` octaves, [0, 1). `period` tiles the first octave (doubling after). */
export function fbm2(x, y, seed = 0, oct = 4, period = 0) {
  let s = 0, amp = 0.5, tot = 0, f = 1;
  for (let o = 0; o < oct; o++) {
    s += amp * noise2(x * f, y * f, seed + o * 17, period ? period * f : 0);
    tot += amp;
    amp *= 0.5;
    f *= 2;
  }
  return s / tot;
}

/** A 2D canvas (an OffscreenCanvas is not used: iPad Safari's 2D in it is too new to rely on). */
export function canvas2d(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

// ---------------------------------------------------------------------------------------------
// The GL kit

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(s);
    const lines = src.split('\n').map((l, i) => `${i + 1}: ${l}`);
    const m = /ERROR: \d+:(\d+)/.exec(log || '');
    const at = m ? lines.slice(Math.max(0, m[1] - 4), +m[1] + 2).join('\n') : '';
    gl.deleteShader(s);
    throw new Error('shader: ' + log + '\n' + at);
  }
  return s;
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{ antialias?: boolean, alpha?: boolean, onLost?: Function, onRestored?: Function, preserve?: boolean }} opts
 *   onLost: the context went away (stop drawing). onRestored: it is back, and every resource made
 *   through this kit is gone: make them again.
 */
export function createKit(canvas, opts = {}) {
  const attrs = {
    antialias: opts.antialias !== false,
    alpha: !!opts.alpha,
    premultipliedAlpha: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: !!opts.preserve,
    depth: true,
    stencil: false,
  };
  const gl = canvas.getContext('webgl2', attrs);
  if (!gl) throw new Error('WebGL2 is not available');
  const owned = new Set(); // things to free on dispose
  let lost = false;

  const onLost = (e) => {
    e.preventDefault(); // lets the browser give the context back
    lost = true;
    owned.clear();
    if (opts.onLost) opts.onLost();
  };
  const onRestored = () => {
    lost = false;
    if (opts.onRestored) opts.onRestored();
  };
  canvas.addEventListener('webglcontextlost', onLost, false);
  canvas.addEventListener('webglcontextrestored', onRestored, false);

  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  const maxAniso = aniso ? gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 1;

  function track(o) {
    owned.add(o);
    const d = o.dispose;
    o.dispose = () => {
      if (owned.has(o)) { owned.delete(o); if (!lost) d(); }
    };
    return o;
  }

  /**
   * A linked program with every active uniform's location in `u` (arrays under their base name).
   * `use()` binds it. Throws with the shader log and the offending lines on an error.
   */
  function program(vs, fs) {
    const p = gl.createProgram();
    const v = compile(gl, gl.VERTEX_SHADER, vs);
    const f = compile(gl, gl.FRAGMENT_SHADER, fs);
    gl.attachShader(p, v);
    gl.attachShader(p, f);
    gl.linkProgram(p);
    gl.deleteShader(v);
    gl.deleteShader(f);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('link: ' + gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i);
      u[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, info.name);
    }
    return track({
      p,
      u,
      use() { gl.useProgram(p); },
      dispose() { gl.deleteProgram(p); },
    });
  }

  /**
   * A VAO over the given attributes. `dynamic` (true or a list of names) marks buffers that will be
   * rewritten with `update(name, data, count?)` (count in vertices; data may be longer).
   * `index` may be Uint16Array or Uint32Array. `draw(mode?, count?, offset?)` draws it
   * (count and offset in indices, or vertices without an index).
   */
  function mesh(spec) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const bufs = {};
    const dyn = (name) => spec.dynamic === true || (Array.isArray(spec.dynamic) && spec.dynamic.includes(name));
    const sizes = { position: 3, normal: 3, uv: 2, extra: spec.extraSize || 1 };
    let nv = 0;
    for (const name of ['position', 'normal', 'uv', 'extra']) {
      const data = spec[name];
      if (!data) continue;
      const b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, dyn(name) ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
      gl.enableVertexAttribArray(ATTR[name]);
      gl.vertexAttribPointer(ATTR[name], sizes[name], gl.FLOAT, false, 0, 0);
      bufs[name] = b;
      if (name === 'position') nv = data.length / 3;
    }
    let ib = null, indexType = 0, count = nv;
    if (spec.index) {
      ib = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, spec.index, dyn('index') ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
      indexType = spec.index instanceof Uint16Array ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT;
      count = spec.index.length;
    }
    gl.bindVertexArray(null);
    const bytes = indexType === gl.UNSIGNED_SHORT ? 2 : 4;
    return track({
      vao,
      get count() { return count; },
      vertexCount: nv,
      update(name, data, n) {
        if (name === 'index') {
          gl.bindVertexArray(vao);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
          gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, data, 0, n == null ? data.length : n);
          gl.bindVertexArray(null);
          return;
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, bufs[name]);
        const len = n == null ? data.length : n * sizes[name];
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, len);
      },
      draw(mode, n, offset = 0) {
        gl.bindVertexArray(vao);
        const m = mode == null ? gl.TRIANGLES : mode;
        if (ib) gl.drawElements(m, n == null ? count : n, indexType, offset * bytes);
        else gl.drawArrays(m, offset, n == null ? count : n);
      },
      dispose() {
        for (const k in bufs) gl.deleteBuffer(bufs[k]);
        if (ib) gl.deleteBuffer(ib);
        gl.deleteVertexArray(vao);
      },
    });
  }

  function texParams(target, o, mip) {
    const wrap = o.repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, wrap);
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, o.nearest ? gl.NEAREST : gl.LINEAR);
    if (aniso && mip) gl.texParameterf(target, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(o.aniso || 8, maxAniso));
  }

  /**
   * A 2D texture from a canvas, an ImageData or { width, height, data } (RGBA bytes).
   * @param {{ mipmap?: boolean, repeat?: boolean, srgb?: boolean, aniso?: number, nearest?: boolean }} o
   *   srgb: store as SRGB8_ALPHA8 so sampling returns linear colour (use for colour, not data).
   */
  function texture(src, o = {}) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    const ifmt = o.srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8;
    if (src.data && !(typeof ImageData !== 'undefined' && src instanceof ImageData)) {
      gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, src.width, src.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, src.data);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, gl.RGBA, gl.UNSIGNED_BYTE, src);
    }
    const mip = o.mipmap !== false;
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    texParams(gl.TEXTURE_2D, o, mip);
    return track({ tex: t, width: src.width, height: src.height, dispose() { gl.deleteTexture(t); } });
  }

  /** A 2D texture array from same-sized canvases (one layer each). Options as texture(). */
  function textureArray(srcs, o = {}) {
    const t = gl.createTexture();
    const w = srcs[0].width, h = srcs[0].height;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, o.srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, w, h, srcs.length, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    srcs.forEach((s, i) => gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, w, h, 1, gl.RGBA, gl.UNSIGNED_BYTE, s));
    const mip = o.mipmap !== false;
    if (mip) gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    texParams(gl.TEXTURE_2D_ARRAY, o, mip);
    return track({ tex: t, width: w, height: h, layers: srcs.length, dispose() { gl.deleteTexture(t); } });
  }

  /**
   * A depth-only render target for a shadow map, set up for hardware compare (sampler2DShadow:
   * texture() returns the lit fraction, linearly filtered, so a few taps give a soft PCF edge).
   */
  function shadowTarget(size) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, size, size);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return track({
      tex,
      fbo,
      size,
      /** Bind it, set the viewport and clear the depth. */
      begin() {
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.viewport(0, 0, size, size);
        gl.clear(gl.DEPTH_BUFFER_BIT);
      },
      dispose() { gl.deleteFramebuffer(fbo); gl.deleteTexture(tex); },
    });
  }

  /**
   * Paint a texture once on the GPU: run a fragment shader over a w by h RGBA8 target and keep the
   * result (so a field of noise that never changes is one texture fetch a frame, not dozens of
   * noise calls). The shader gets `in vec2 vUV` (0..1, texel centres) and writes `out vec4 o`;
   * `setup(program)` may set its uniforms. Options as texture() (mipmap, repeat, aniso).
   */
  function bake(fs, w, h, o = {}, setup) {
    const vs = `#version 300 es
out vec2 vUV;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUV = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
    const p = program(vs, fs);
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    const mip = o.mipmap !== false;
    const levels = mip ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1;
    gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, w, h);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    p.use();
    if (setup) setup(p);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.deleteVertexArray(vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
    p.dispose();
    gl.bindTexture(gl.TEXTURE_2D, t);
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    texParams(gl.TEXTURE_2D, o, mip);
    gl.enable(gl.DEPTH_TEST);
    return track({ tex: t, width: w, height: h, dispose() { gl.deleteTexture(t); } });
  }

  /** Bind a texture (kit texture, or a raw WebGLTexture) to unit `unit` and point `loc` at it. */
  function bindTexture(loc, unit, t, target) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target || gl.TEXTURE_2D, t && t.tex ? t.tex : t);
    if (loc != null) gl.uniform1i(loc, unit);
  }

  return {
    gl,
    get lost() { return lost || gl.isContextLost(); },
    maxAniso,
    program,
    mesh,
    texture,
    textureArray,
    bake,
    shadowTarget,
    bindTexture,
    /** Free everything made through this kit and stop listening for context loss. */
    dispose() {
      for (const o of [...owned]) o.dispose();
      owned.clear();
      canvas.removeEventListener('webglcontextlost', onLost, false);
      canvas.removeEventListener('webglcontextrestored', onRestored, false);
    },
  };
}
