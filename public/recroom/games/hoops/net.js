// Hoops: the net. A white nylon net hanging from the rim's hooks as a real moving thing: a few
// dozen points joined by cords (a diamond mesh that tapers to a narrower bottom), stepped with
// Verlet integration, pushed aside by the balls the sim moves through it, then swinging and
// settling. Cosmetic: nothing here feeds back into the sim (CONTRACT-hoops.md section 4.1, the net
// is not a collider there). Allocates nothing after createNet.
//
//   const net = createNet(geo, hooks);          // hooks: [[x, y, z], ...] round the rim (machine.js)
//   net.step(dtS, balls, n, ballR) -> awake     // balls: anything with x, y, z (the first n count)
//   net.ribbons(ex, ey, ez) -> vertex count     // camera-facing strips for every cord, into
//   net.position / net.normal / net.uv          // ...these arrays (draw with net.index)
//   net.reset()                                 // back to hanging still

const H = 1 / 240; // the net's own fixed step (s)
const MAX_SUB = 10; // at most this many steps a frame (a stall does not spiral)
const GRAV = 9.8; // m/s^2: the net is real nylon, whatever the sim's tuned gravity
const DAMP = 3.2; // 1/s: air and the cord's own stiffness
const SHAPE_K = 140; // 1/s^2: the knotted mesh's pull back to its hanging shape
const ITERS = 4;
const CORD = 0.0017; // the cord's half width (m)
const SLEEP_MOVE = 4e-7; // m per step: below this everywhere the net is still
const SLEEP_STEPS = 60;

/**
 * @param {object} geo machineGeometry()
 * @param {number[][]} hooks the top ring's points
 * @param {{ rows?: number }} opt
 */
export function createNet(geo, hooks, opt = {}) {
  const NC = hooks.length;
  const NR = opt.rows || 7; // rows of knots, the hooks included
  const N = NC * NR;
  const pos = new Float32Array(N * 3);
  const prev = new Float32Array(N * 3);
  const rest = new Float32Array(N * 3);
  const hookZ = hooks[0][2];
  const len = geo.rimZ - geo.netLen - hookZ; // negative: down to the net's bottom
  const a0 = Math.atan2(hooks[0][1] - geo.rimY, hooks[0][0]);

  for (let k = 0; k < NR; k++) {
    const t = k / (NR - 1);
    const rr = geo.rimR * (1 - 0.4 * Math.pow(t, 1.15) + 0.04 * Math.sin(t * Math.PI));
    const z = hookZ + len * t;
    for (let c = 0; c < NC; c++) {
      const i = k * NC + c;
      if (k === 0) {
        rest[i * 3] = hooks[c][0]; rest[i * 3 + 1] = hooks[c][1]; rest[i * 3 + 2] = hooks[c][2];
        continue;
      }
      const a = a0 + ((c + 0.5 * (k % 2)) / NC) * Math.PI * 2;
      rest[i * 3] = Math.cos(a) * rr;
      rest[i * 3 + 1] = geo.rimY + Math.sin(a) * rr;
      rest[i * 3 + 2] = z;
    }
  }

  // Cords: each knot to the two nearest knots of the row below (the diamond mesh), and the bottom
  // row's ring. Rope: only stretching is resisted. A soft floor on the spacing round each row keeps
  // the mesh from folding flat.
  const la = [], lb = [], ll = [];
  const ra = [], rb = [], rl = [];
  const dist = (i, j) => Math.hypot(rest[i * 3] - rest[j * 3], rest[i * 3 + 1] - rest[j * 3 + 1], rest[i * 3 + 2] - rest[j * 3 + 2]);
  for (let k = 0; k < NR - 1; k++) {
    for (let c = 0; c < NC; c++) {
      const i = k * NC + c;
      // the row below is offset half a column: its nearest knots
      const c0 = k % 2 === 0 ? (c - 1 + NC) % NC : c;
      const c1 = k % 2 === 0 ? c : (c + 1) % NC;
      for (const cc of [c0, c1]) {
        const j = (k + 1) * NC + cc;
        la.push(i); lb.push(j); ll.push(dist(i, j) * 1.02);
      }
    }
  }
  for (let k = 1; k < NR; k++) {
    for (let c = 0; c < NC; c++) {
      const i = k * NC + c, j = k * NC + ((c + 1) % NC);
      ra.push(i); rb.push(j); rl.push(dist(i, j));
    }
  }
  const L = new Int32Array(la), LB = new Int32Array(lb), LL = new Float32Array(ll);
  const RA = new Int32Array(ra), RB = new Int32Array(rb), RL = new Float32Array(rl);
  const bottom = (NR - 1) * NC;

  // ribbons: the diamond cords and the bottom ring
  const segs = L.length + NC;
  const position = new Float32Array(segs * 4 * 3);
  const normal = new Float32Array(segs * 4 * 3);
  const uv = new Float32Array(segs * 4 * 2);
  const index = new Uint16Array(segs * 6);
  for (let s = 0; s < segs; s++) {
    const v = s * 4;
    index.set([v, v + 1, v + 2, v + 2, v + 1, v + 3], s * 6);
    // u runs along the cord (0.01 to 0.99) on top of the cord's number, so a scene's shader can tell the cords apart (the Retro net has snapped ones); v across, -1 to 1
    uv.set([s + 0.01, -1, s + 0.01, 1, s + 0.99, -1, s + 0.99, 1], s * 8);
  }

  let acc = 0;
  let still = 0;
  let awake = true;

  function reset() {
    pos.set(rest);
    prev.set(rest);
    acc = 0;
    still = SLEEP_STEPS;
    awake = false;
  }
  reset();

  function near(balls, n, br) {
    const reach = geo.rimR + br + 0.03;
    for (let b = 0; b < n; b++) {
      const o = balls[b];
      if (!o) continue;
      const dy = o.y - geo.rimY;
      if (o.x * o.x + dy * dy > reach * reach) continue;
      if (o.z > geo.rimZ + br + 0.02 || o.z < geo.rimZ - geo.netLen - br - 0.08) continue;
      return true;
    }
    return false;
  }

  function sub(balls, n, br) {
    const damp = 1 - DAMP * H;
    const h2 = H * H;
    let moved = 0;
    for (let i = NC; i < N; i++) {
      const x = i * 3;
      for (let k = 0; k < 3; k++) {
        const p = pos[x + k];
        let a = -SHAPE_K * (p - rest[x + k]);
        if (k === 2) a -= GRAV;
        const nv = (p - prev[x + k]) * damp + a * h2;
        prev[x + k] = p;
        pos[x + k] = p + nv;
      }
    }
    for (let it = 0; it < ITERS; it++) {
      // cords: rope (no push)
      for (let s = 0; s < L.length; s++) {
        const i = L[s] * 3, j = LB[s] * 3;
        const dx = pos[j] - pos[i], dy = pos[j + 1] - pos[i + 1], dz = pos[j + 2] - pos[i + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d <= LL[s] || d < 1e-9) continue;
        const f = (d - LL[s]) / d;
        if (L[s] < NC) {
          pos[j] -= dx * f; pos[j + 1] -= dy * f; pos[j + 2] -= dz * f;
        } else {
          pos[i] += dx * f * 0.5; pos[i + 1] += dy * f * 0.5; pos[i + 2] += dz * f * 0.5;
          pos[j] -= dx * f * 0.5; pos[j + 1] -= dy * f * 0.5; pos[j + 2] -= dz * f * 0.5;
        }
      }
      // rows: not closer than 70% of their spacing, and the bottom ring not much longer than it hangs
      for (let s = 0; s < RA.length; s++) {
        const i = RA[s] * 3, j = RB[s] * 3;
        const dx = pos[j] - pos[i], dy = pos[j + 1] - pos[i + 1], dz = pos[j + 2] - pos[i + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const lo = RL[s] * 0.7;
        const hi = RA[s] >= bottom ? RL[s] * 1.9 : RL[s] * 2.6;
        let target = d;
        if (d < lo) target = lo;
        else if (d > hi) target = hi;
        else continue;
        if (d < 1e-9) continue;
        const f = (d - target) / d * 0.5;
        pos[i] += dx * f; pos[i + 1] += dy * f; pos[i + 2] += dz * f;
        pos[j] -= dx * f; pos[j + 1] -= dy * f; pos[j + 2] -= dz * f;
      }
      // the balls push the cords aside
      for (let b = 0; b < n; b++) {
        const o = balls[b];
        if (!o) continue;
        const R = br + CORD * 1.5;
        for (let i = NC; i < N; i++) {
          const x = i * 3;
          const dx = pos[x] - o.x, dy = pos[x + 1] - o.y, dz = pos[x + 2] - o.z;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 >= R * R) continue;
          const d = Math.sqrt(d2);
          if (d < 1e-6) continue;
          const f = R / d;
          pos[x] = o.x + dx * f; pos[x + 1] = o.y + dy * f; pos[x + 2] = o.z + dz * f;
        }
      }
    }
    for (let i = NC * 3; i < N * 3; i++) {
      const m = Math.abs(pos[i] - prev[i]);
      if (m > moved) moved = m;
    }
    return moved;
  }

  /**
   * Advance by dtS seconds. Returns true while the net is moving (the view must keep drawing).
   * @param {number} dtS
   * @param {ArrayLike<{x:number,y:number,z:number}>} balls
   * @param {number} n how many of `balls` to use
   * @param {number} br the ball's radius
   */
  function step(dtS, balls, n, br) {
    const touching = near(balls, n, br);
    if (!awake && !touching) { acc = 0; return false; }
    awake = true;
    acc += Math.min(0.1, Math.max(0, dtS));
    let k = 0;
    while (acc >= H && k < MAX_SUB) {
      const m = sub(balls, n, br);
      acc -= H;
      k++;
      if (m < SLEEP_MOVE && !touching) still++;
      else still = 0;
    }
    if (k === MAX_SUB) acc = 0;
    if (still >= SLEEP_STEPS && !touching) awake = false;
    return awake;
  }

  function strip(s, i, j, ex, ey, ez) {
    const x0 = pos[i * 3], y0 = pos[i * 3 + 1], z0 = pos[i * 3 + 2];
    const x1 = pos[j * 3], y1 = pos[j * 3 + 1], z1 = pos[j * 3 + 2];
    let tx = x1 - x0, ty = y1 - y0, tz = z1 - z0;
    const mx = (x0 + x1) / 2 - ex, my = (y0 + y1) / 2 - ey, mz = (z0 + z1) / 2 - ez;
    // across = t x (to the eye), so the strip faces the camera
    let sx = ty * mz - tz * my, sy = tz * mx - tx * mz, sz = tx * my - ty * mx;
    const l = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
    sx /= l; sy /= l; sz /= l;
    const o = s * 12;
    const w = CORD;
    position[o] = x0 - sx * w; position[o + 1] = y0 - sy * w; position[o + 2] = z0 - sz * w;
    position[o + 3] = x0 + sx * w; position[o + 4] = y0 + sy * w; position[o + 5] = z0 + sz * w;
    position[o + 6] = x1 - sx * w; position[o + 7] = y1 - sy * w; position[o + 8] = z1 - sz * w;
    position[o + 9] = x1 + sx * w; position[o + 10] = y1 + sy * w; position[o + 11] = z1 + sz * w;
    for (let k = 0; k < 4; k++) { normal[o + k * 3] = sx; normal[o + k * 3 + 1] = sy; normal[o + k * 3 + 2] = sz; }
  }

  /** Rebuild the camera-facing strips for an eye at (ex, ey, ez). Returns the vertex count. */
  function ribbons(ex, ey, ez) {
    let s = 0;
    for (let c = 0; c < L.length; c++) strip(s++, L[c], LB[c], ex, ey, ez);
    for (let c = 0; c < NC; c++) strip(s++, bottom + c, bottom + ((c + 1) % NC), ex, ey, ez);
    return s * 4;
  }

  return {
    step,
    ribbons,
    reset,
    position,
    normal,
    uv,
    index,
    /** knots, for shadows or debugging */
    points: pos,
    get awake() { return awake; },
    segments: segs,
  };
}
