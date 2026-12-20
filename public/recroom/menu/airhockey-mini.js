// Mini model: an arcade air hockey table, built from gl/kit.js primitives for the games menu's New
// Room (menu/room7.js, look `room7`). Not one of the kit's own models: room7.js registers it on the
// shared kit with `minis.register` (its prepare()). Copied from the room mock's dev/room8/airhockey.js.
// A white playfield with a faint grid of air holes, a red centre line and circle, blue goal creases,
// a goal slot in each end rail; cream side rails, a red end (the near end, +Z) and a blue end; a dark
// lacquered body with a chrome band and an icy blue pinstripe, on four square legs with chrome feet.
// Two mallets and an amber puck. The loop: a short rally off the rails, a goal into the blue end with
// the red lights flashing, the puck set down again, and the rally starts over.
//
// Model space: Y up, metres, +Z toward the near (red) end, as CONTRACT-minis section 2.

import { mat4, boxGeometry, roundedBoxGeometry, latheGeometry, cylinderGeometry, mergeGeometry, transformGeometry, rng, canvas2d } from '../gl/kit.js';

const HAS_DOM = typeof document !== 'undefined';

// ---- dimensions (metres)
const FW = 0.96, FL = 1.96;           // the playfield inside the rails
const Y_PF = 0.78;                    // the playfield's top
const RT = 0.07;                      // rail thickness
const Y_RB = 0.735, Y_RT = 0.835;     // rails: bottom, top
const GW = 0.26;                      // goal slot width
const BODY_W = 1.08, BODY_L = 2.08, Y_B0 = 0.43, Y_B1 = 0.725;
const LEG_X = 0.43, LEG_Z = 0.86;
const PUCK_R = 0.041, PUCK_H = 0.011;
const MAL_R = 0.05;
const HIT = MAL_R + PUCK_R;

const T = (x, y, z) => mat4.translate(x, y, z);
const UPR = mat4.rotateX(-Math.PI / 2);          // a lathe about +z stood up on +Y
const at = (g, x, y, z) => transformGeometry(g, T(x, y, z));
const upright = (g, x = 0, y = 0, z = 0) => transformGeometry(g, mat4.mul(T(x, y, z), UPR));

function topQuad(x0, x1, z0, z1, y) {
  return {
    position: new Float32Array([x0, y, z0, x0, y, z1, x1, y, z0, x1, y, z1]),
    normal: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    uv: new Float32Array([0, 0, 0, 1, 1, 0, 1, 1]),
    index: new Uint32Array([0, 1, 2, 2, 1, 3]),
  };
}

// ---------------------------------------------------------------------------------------------
// textures (browser only)

function paintField() {
  const W = 512, H = 1024, kx = W / FW, ky = H / FL;
  const cv = canvas2d(W, H), c = cv.getContext('2d');
  c.fillStyle = '#f3f5f4'; c.fillRect(0, 0, W, H);
  // a soft sheen and a little wear down the middle
  const g = c.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, 'rgba(120,130,135,.10)'); g.addColorStop(0.12, 'rgba(120,130,135,0)');
  g.addColorStop(0.88, 'rgba(120,130,135,0)'); g.addColorStop(1, 'rgba(120,130,135,.10)');
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  // the air holes: a faint grid
  const step = 0.03;
  c.fillStyle = 'rgba(70,82,92,.42)';
  for (let z = step / 2; z < FL; z += step) for (let x = step / 2; x < FW; x += step) {
    c.beginPath(); c.arc(x * kx, z * ky, 1.25, 0, 7); c.fill();
  }
  const cx = W / 2, cy = H / 2;
  const RED = '#d42a1e', BLUE = '#1f4fc4';
  // the centre line and circle
  c.fillStyle = RED; c.fillRect(0, cy - 0.006 * ky, W, 0.012 * ky);
  c.strokeStyle = RED; c.lineWidth = 0.011 * kx;
  c.beginPath(); c.arc(cx, cy, 0.13 * kx, 0, 7); c.stroke();
  c.fillStyle = RED; c.beginPath(); c.arc(cx, cy, 0.018 * kx, 0, 7); c.fill();
  // the goal creases, blue, at both ends
  c.strokeStyle = BLUE; c.lineWidth = 0.011 * kx;
  c.beginPath(); c.arc(cx, 0, 0.22 * kx, 0, Math.PI); c.stroke();
  c.beginPath(); c.arc(cx, H, 0.22 * kx, Math.PI, 2 * Math.PI); c.stroke();
  // two faint blue lines a third of the way out, as most arcade tables have
  c.fillStyle = 'rgba(31,79,196,.55)';
  for (const z of [FL / 2 - 0.5, FL / 2 + 0.5]) c.fillRect(0, z * ky - 0.004 * ky, W, 0.008 * ky);
  // fine scuffs
  const R = rng(19);
  for (let i = 0; i < 900; i++) { c.fillStyle = `rgba(60,60,60,${0.02 + R() * 0.04})`; c.fillRect(R() * W, R() * H, 1 + R() * 6, 1); }
  return cv;
}

function paintSide() {
  const W = 1024, H = 160;
  const cv = canvas2d(W, H), c = cv.getContext('2d');
  c.fillStyle = '#16181c'; c.fillRect(0, 0, W, H);
  const R = rng(23);
  for (let i = 0; i < 1600; i++) { c.fillStyle = R() < 0.5 ? 'rgba(255,255,255,.025)' : 'rgba(0,0,0,.12)'; c.fillRect(R() * W, R() * H, 1 + R() * 8, 1); }
  // an icy blue band with a cream pinstripe either side, mid height
  const m = H / 2;
  c.fillStyle = '#39b7e6'; c.fillRect(0, m - 9, W, 18);
  c.fillStyle = 'rgba(255,255,255,.18)'; c.fillRect(0, m - 9, W, 3);
  c.fillStyle = '#efe4c8'; c.fillRect(0, m - 17, W, 3); c.fillRect(0, m + 14, W, 3);
  return cv;
}

// ---------------------------------------------------------------------------------------------
// the loop of play: puck waypoints (time, x, z) piecewise straight; mallets on smooth key paths

const LOOP = 6.0;
const T_GOAL = 2.74, T_SLOT = 2.84, T_GONE = 3.0, T_BACK = 3.7, T_SET = 3.95;
const PUCK_KEYS = [
  [0.00, -0.14, 0.60],   // red strikes
  [0.49, 0.439, 0.00],   // the right rail
  [0.95, -0.10, -0.56],  // blue strikes
  [1.31, -0.439, -0.06], // the left rail
  [1.90, 0.12, 0.76],    // red strikes, hard
  [2.25, 0.439, 0.045],  // the right rail
  [T_GOAL, 0.0, -0.94],  // in at the blue goal's mouth
  [T_SLOT, 0.0, -1.04],  // through the slot
  [T_GONE, 0.0, -1.04],
  [T_BACK, -0.2, 0.45],  // (hidden in between) set down on the red side
  [4.40, -0.2, 0.45],    // red strikes
  [4.65, -0.439, 0.068], // the left rail
  [5.21, 0.10, -0.794],  // blue strikes
  [6.00, -0.14, 0.60],   // back to the start
];
function strike(i, pre = 0.2, post = 0.02) {
  const [t, x, z] = PUCK_KEYS[i], n = PUCK_KEYS[i + 1] || PUCK_KEYS[1];
  let dx = n[1] - x, dz = n[2] - z; const l = Math.hypot(dx, dz); dx /= l; dz /= l;
  return [[t - 0.14, x - dx * pre, z - dz * pre], [t, x - dx * HIT, z - dz * HIT], [t + 0.12, x + dx * post, z + dz * post]];
}
const RED_KEYS = [
  ...strike(0).map((k) => [((k[0] % LOOP) + LOOP) % LOOP, k[1], k[2]]),
  [0.75, 0.05, 0.82],
  ...strike(4, 0.16),
  [2.7, 0.0, 0.82], [3.6, -0.05, 0.8],
  ...strike(10),
  [5.2, -0.1, 0.8],
].sort((a, b) => a[0] - b[0]);
const BLUE_KEYS = [
  [0.3, 0.0, -0.8],
  ...strike(2),
  [1.7, 0.0, -0.82], [2.45, 0.12, -0.72], [2.65, 0.21, -0.8], [3.4, 0.0, -0.84], [4.6, 0.05, -0.84],
  ...strike(12, 0.13),
].sort((a, b) => a[0] - b[0]);

/** Periodic Catmull-Rom (uneven times) through keys [t, x, z]; writes [x, z] into o. */
function spline(keys, t, o) {
  const n = keys.length;
  let i = n - 1;
  for (let k = 0; k < n; k++) if (keys[k][0] > t) { i = k - 1; break; }
  const K = (j) => { const m = ((j % n) + n) % n, w = Math.floor(j / n); return keys[m][0] + w * LOOP; };
  const P = (j, c) => keys[((j % n) + n) % n][c];
  const t0 = K(i), t1 = K(i + 1), tm = K(i - 1), tp = K(i + 2);
  const h = t1 - t0, u = (t - t0) / h;
  const u2 = u * u, u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
  for (let c = 1; c <= 2; c++) {
    const m0 = (P(i + 1, c) - P(i - 1, c)) / (t1 - tm) * h, m1 = (P(i + 2, c) - P(i, c)) / (tp - t0) * h;
    o[c - 1] = h00 * P(i, c) + h10 * m0 + h01 * P(i + 1, c) + h11 * m1;
  }
  return o;
}
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** The puck at loop time t: [x, z, scale, drop]. */
function puckAt(t, o) {
  let i = 0;
  while (i < PUCK_KEYS.length - 2 && PUCK_KEYS[i + 1][0] <= t) i++;
  const a = PUCK_KEYS[i], b = PUCK_KEYS[i + 1];
  const u = Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0])));
  o[0] = a[1] + (b[1] - a[1]) * u; o[1] = a[2] + (b[2] - a[2]) * u;
  o[2] = 1 - ss(T_SLOT - 0.06, T_GONE, t) + ss(T_BACK, T_SET, t);
  o[3] = ss(T_GOAL, T_GONE, t) * (1 - ss(T_BACK - 0.01, T_BACK, t)) * 0.035;
  if (t >= T_GONE && t < T_BACK) { o[0] = PUCK_KEYS[9][1]; o[1] = PUCK_KEYS[9][2]; o[2] = 0; o[3] = 0; }
  return o;
}

// ---------------------------------------------------------------------------------------------

export function build(opts = {}) {
  const textures = HAS_DOM && !opts.noTextures;
  const G = {};
  const put = (m, g) => (G[m] || (G[m] = [])).push(g);

  // the playfield
  put('field', topQuad(-FW / 2, FW / 2, -FL / 2, FL / 2, Y_PF));
  // a thin deck under it so its edge never shows a gap against the rails
  put('dark', at(boxGeometry(FW + 0.02, 0.04, FL + 0.02), 0, Y_PF - 0.021, 0));

  // rails: cream along the sides, red at the near end, blue at the far end, a goal slot in each end
  const rh = Y_RT - Y_RB, ry = (Y_RT + Y_RB) / 2;
  for (const sx of [-1, 1]) put('rail', at(roundedBoxGeometry(RT, rh, FL + 2 * RT, 0.018, 2), sx * (FW / 2 + RT / 2), ry, 0));
  const endLen = (FW - GW) / 2;
  for (const [sz, mat] of [[1, 'railRed'], [-1, 'railBlue']]) {
    for (const sx of [-1, 1]) put(mat, at(roundedBoxGeometry(endLen, rh, RT, 0.018, 2), sx * (GW / 2 + endLen / 2), ry, sz * (FL / 2 + RT / 2)));
    // the slot: dark, open at the top, with a chrome lip at playfield height
    put('slot', at(boxGeometry(GW, 0.06, RT + 0.012), 0, Y_PF - 0.04, sz * (FL / 2 + RT / 2)));
    put('chrome', at(boxGeometry(GW + 0.004, 0.006, 0.012), 0, Y_PF - 0.006, sz * (FL / 2 + 0.006)));
    // the puck return under the slot, on the end of the body
    put('slot', at(boxGeometry(0.2, 0.06, 0.03), 0, 0.62, sz * (BODY_L / 2 + 0.005)));
    put('chrome', at(boxGeometry(0.24, 0.012, 0.05), 0, 0.585, sz * (BODY_L / 2 + 0.015)));
  }
  // goal lights on the end rails' corners
  const dome = latheGeometry([[0.001, 0], [0.024, 0], [0.024, 0.006], [0.018, 0.02], [0.001, 0.026]], 16);
  for (const sx of [-1, 1]) {
    put('lightRed', upright(dome, sx * (FW / 2 + RT / 2), Y_RT, FL / 2 + RT / 2));
    put('lightBlue', upright(dome, sx * (FW / 2 + RT / 2), Y_RT, -(FL / 2 + RT / 2)));
  }

  // the body: a chrome band under the rails, the dark lacquered box, four square legs
  put('chrome', at(boxGeometry(BODY_W + 0.05, 0.016, BODY_L + 0.05), 0, Y_RB - 0.006, 0));
  {
    const g = at(boxGeometry(BODY_W, Y_B1 - Y_B0, BODY_L), 0, (Y_B0 + Y_B1) / 2, 0);
    for (let i = 0; i < g.uv.length; i += 2) { g.uv[i] /= BODY_L; g.uv[i + 1] /= (Y_B1 - Y_B0); }
    put('body', g);
  }
  put('dark', at(boxGeometry(BODY_W - 0.04, 0.03, BODY_L - 0.04), 0, Y_B0 - 0.012, 0));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    put('dark', at(roundedBoxGeometry(0.1, Y_B0 - 0.03, 0.1, 0.012, 2), sx * LEG_X, (Y_B0 - 0.03) / 2 + 0.03, sz * LEG_Z));
    put('chrome', upright(latheGeometry([[0.001, 0], [0.058, 0], [0.058, 0.012], [0.045, 0.03], [0.001, 0.03]], 20), sx * LEG_X, 0, sz * LEG_Z));
  }
  for (const sx of [-1, 1]) put('dark', at(boxGeometry(0.05, 0.05, 2 * LEG_Z - 0.1), sx * LEG_X, 0.14, 0));
  put('dark', at(boxGeometry(2 * LEG_X - 0.1, 0.05, 0.05), 0, 0.14, 0));

  // mallets and the puck, each on a node
  const malletG = upright(latheGeometry([[0.001, 0], [MAL_R, 0], [MAL_R, 0.013], [MAL_R - 0.004, 0.019], [0.03, 0.024], [0.021, 0.03], [0.018, 0.058], [0.024, 0.068], [0.026, 0.079], [0.02, 0.09], [0.001, 0.094]], 28));
  const puckG = upright(cylinderGeometry(PUCK_R, PUCK_H, 28));

  const materials = {
    field: { color: [1, 1, 1], map: textures ? paintField() : null, rough: 0.32, coat: 0.5 },
    rail: { color: [0.93, 0.87, 0.74], rough: 0.32, coat: 0.55 },
    railRed: { color: [0.8, 0.1, 0.07], rough: 0.3, coat: 0.6 },
    railBlue: { color: [0.09, 0.27, 0.78], rough: 0.3, coat: 0.6 },
    chrome: { color: [0.86, 0.86, 0.88], metal: 1, rough: 0.18 },
    body: { color: [1, 1, 1], map: textures ? paintSide() : null, rough: 0.42, coat: 0.4 },
    dark: { color: [0.05, 0.05, 0.06], rough: 0.5, coat: 0.3 },
    slot: { color: [0.015, 0.015, 0.015], rough: 1, shadow: false },
    lightRed: { color: [1, 0.35, 0.3], rough: 0.3, emissive: [3.2, 0.35, 0.25] },
    lightBlue: { color: [0.4, 0.6, 1], rough: 0.3, emissive: [0.3, 0.75, 3.2] },
    malletRed: { color: [0.85, 0.08, 0.06], rough: 0.28, coat: 0.6 },
    malletBlue: { color: [0.08, 0.26, 0.82], rough: 0.28, coat: 0.6 },
    puck: { color: [0.98, 0.7, 0.1], rough: 0.32, coat: 0.5 },
  };
  const parts = Object.keys(G).map((m) => ({ geometry: mergeGeometry(G[m]), material: m }));
  parts.push({ geometry: malletG, material: 'malletRed', node: 'malletR' });
  parts.push({ geometry: malletG, material: 'malletBlue', node: 'malletB' });
  parts.push({ geometry: puckG, material: 'puck', node: 'puck' });

  // ---- pose (no allocations)
  const pk = [0, 0, 0, 0], mr = [0, 0], mb = [0, 0];
  const place = (m, x, y, z, s) => { m.fill(0); m[0] = m[5] = m[10] = s; m[15] = 1; m[12] = x; m[13] = y; m[14] = z; };
  function pose(t, out) {
    t = ((t % LOOP) + LOOP) % LOOP;
    puckAt(t, pk);
    place(out.node('puck'), pk[0], Y_PF + 0.001 - pk[3], pk[1], pk[2]);
    spline(RED_KEYS, t, mr);
    spline(BLUE_KEYS, t, mb);
    place(out.node('malletR'), mr[0], Y_PF + 0.001, Math.max(MAL_R, mr[1]), 1);
    place(out.node('malletB'), mb[0], Y_PF + 0.001, Math.min(-MAL_R, mb[1]), 1);
    // the red lights flash after the goal
    const since = t - T_GOAL;
    const flash = since > 0 && since < 0.9 ? (Math.sin(since * 22) > 0 ? 3.2 : 0.7) : 1;
    out.glow('lightRed', flash);
  }

  // ---- bounds: the static parts, then the mallets and puck over the loop
  const B = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] };
  const grow = (x, y, z) => { const p = [x, y, z]; for (let k = 0; k < 3; k++) { if (p[k] < B.min[k]) B.min[k] = p[k]; if (p[k] > B.max[k]) B.max[k] = p[k]; } };
  for (const p of parts) if (!p.node) { const a = p.geometry.position; for (let i = 0; i < a.length; i += 3) grow(a[i], a[i + 1], a[i + 2]); }
  for (let i = 0; i <= 240; i++) {
    const t = (i / 240) * LOOP;
    puckAt(t, pk); spline(RED_KEYS, t, mr); spline(BLUE_KEYS, t, mb);
    grow(pk[0] - PUCK_R, Y_PF - pk[3], pk[1] - PUCK_R); grow(pk[0] + PUCK_R, Y_PF + PUCK_H, pk[1] + PUCK_R);
    for (const q of [mr, mb]) { grow(q[0] - MAL_R, Y_PF, q[1] - MAL_R); grow(q[0] + MAL_R, Y_PF + 0.096, q[1] + MAL_R); }
  }
  for (let k = 0; k < 3; k++) { B.min[k] -= 0.003; B.max[k] += 0.003; }
  B.min[1] = 0;

  return {
    id: 'airhockey',
    bounds: B,
    frames: {
      whole: { target: [0, 0.45, 0], radius: 1.25, yaw: 0.6, pitch: 0.6 },
      play: { target: [0, Y_PF, 0], radius: 1.1, yaw: 0.25, pitch: 0.9 },
    },
    materials,
    parts,
    loop: LOOP,
    rest: 0.3,
    pose,
  };
}

/** For checks: the puck and mallet centres at loop time t. */
export function _paths(t) { const p = puckAt(t, [0, 0, 0, 0]), r = spline(RED_KEYS, t, [0, 0]), b = spline(BLUE_KEYS, t, [0, 0]); return { puck: p, red: r, blue: b }; }
