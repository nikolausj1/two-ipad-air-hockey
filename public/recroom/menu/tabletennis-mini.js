// Mini model: a table tennis table, built from gl/kit.js primitives for the games menu's room
// (menu/room7.js, look `room7`), in the same form as ./airhockey-mini.js. Not one of the kit's own
// models: room7.js registers it on the shared kit with `minis.register` (its prepare()).
// The table of the game's Arcade scene (games/tabletennis/scene-arcade.js) at its real measurements
// (games/tabletennis/court.js): a blue top with white lines, a dark steel undercarriage on wheels, a net
// with a white tape on two clamped posts, a red paddle (the near end, +Z), a blue one, a white ball.
// The ball, the paddles and the lines are drawn a touch over size so they still read across the room.
// The loop: the paddles lie on the table, lift, blue serves (a bounce on each half), a rally, blue's
// last ball drops off the net's tape and rolls home, and the paddles lie down again. Every flight is a
// real parabola between a paddle and a bounce, all under one gravity.
//
// Model space: Y up, metres, +Z toward the near (red) end, as CONTRACT-minis section 2.

import { mat4, boxGeometry, roundedBoxGeometry, latheGeometry, cylinderGeometry, mergeGeometry, transformGeometry, tubeGeometry, planeGeometry, rng, canvas2d } from '../gl/kit.js';
import { COURT } from '../games/tabletennis/court.js';

const HAS_DOM = typeof document !== 'undefined';

// ---- dimensions (metres)
const { L, W, H, NET_H, NET_OVER } = COURT;
const POST_X = W / 2 + NET_OVER - 0.006;
const BR = 0.027;                     // the ball (a real one is 0.02)
const PAD_R = 0.098, PAD_T = 0.016;   // a paddle's blade and its thickness (a real one is 0.085)
const LEG_X = 0.62, LEG_IN = 0.45, LEG_OUT = 1.14;

const T = (x, y, z) => mat4.translate(x, y, z);
const at = (g, x, y, z) => transformGeometry(g, T(x, y, z));
const box = (sx, sy, sz, x, y, z) => at(boxGeometry(sx, sy, sz), x, y, z);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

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

function paintTop() {
  const w = 768, h = 1380, k = w / W;
  const cv = canvas2d(w, h), c = cv.getContext('2d'), R = rng(41);
  c.fillStyle = '#174da6'; c.fillRect(0, 0, w, h);
  for (const y of [h * 0.24, h * 0.76]) {               // worn a little paler where the play is
    const g = c.createRadialGradient(w / 2, y, 0, w / 2, y, w * 0.55);
    g.addColorStop(0, 'rgba(150,190,240,.13)'); g.addColorStop(1, 'rgba(150,190,240,0)');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
  }
  for (let i = 0; i < 2600; i++) { c.fillStyle = R() < 0.5 ? 'rgba(255,255,255,.03)' : 'rgba(0,10,40,.06)'; c.fillRect(R() * w, R() * h, 1 + R() * 3, 1 + R() * 3); }
  for (let i = 0; i < 46; i++) { c.fillStyle = 'rgba(225,235,250,.10)'; c.beginPath(); c.arc(w * (0.15 + R() * 0.7), h * (R() < 0.5 ? 0.06 + R() * 0.36 : 0.58 + R() * 0.36), 2 + R() * 3, 0, 7); c.fill(); }
  const e = 0.024 * k, m = 0.009 * k;                   // the edge lines and the centre line
  c.fillStyle = '#f3f4f2';
  c.fillRect(0, 0, w, e); c.fillRect(0, h - e, w, e); c.fillRect(0, 0, e, h); c.fillRect(w - e, 0, e, h);
  c.fillRect(w / 2 - m / 2, 0, m, h);
  c.fillStyle = 'rgba(4,10,30,.75)'; c.fillRect(0, h / 2 - 1.5, w, 3);      // the joint under the net
  return cv;
}

/** The net's mesh: dark threads with clear holes between them, one repeat. */
function paintNet() {
  const n = 64, cv = canvas2d(n, n), c = cv.getContext('2d');
  c.clearRect(0, 0, n, n);
  c.fillStyle = 'rgba(12,15,20,1)';
  for (let i = 0; i < n; i += 16) { c.fillRect(i, 0, 5, n); c.fillRect(0, i, n, 5); }
  return cv;
}

// ---------------------------------------------------------------------------------------------
// the loop of play

const G = 7.4;                        // the flights' gravity: a little under the real one, so the eye can follow a small ball
const Y0 = H + BR;                    // the ball's middle when it touches the table
const HOME = [0.3, Y0, -0.62];        // where it lies between rallies
const T_LIFT = 0.8, T_SERVE = 1.95;
const HIT_Z = 1.36;                   // the paddles meet it just over their end lines

// [time to the bounce, time on to the paddle, bounce x, bounce z (share of the half), contact x, contact height over the table]
const RALLY = [
  [0.52, 0.27, 0.30, 0.66, 0.42, 0.20],     // red's return
  [0.50, 0.26, -0.28, 0.68, -0.40, 0.19],
  [0.56, 0.30, -0.36, 0.60, -0.50, 0.23],
  [0.50, 0.25, 0.10, 0.70, 0.16, 0.18],
  [0.66, 0.34, 0.34, 0.62, 0.46, 0.28],     // a slower, higher one
  [0.47, 0.24, -0.34, 0.70, -0.46, 0.18],   // and a drive back
  [0.52, 0.27, 0.04, 0.66, 0.05, 0.20],
];
// The ball's keys: [t, x, y, z]; between two keys it flies a parabola, unless the later one says 'roll'.
const KEYS = [], HITS = [];           // HITS: [t, x, y, z, side], side +1 red, -1 blue
{
  const key = (t, x, y, z, roll) => KEYS.push([t, x, y, z, roll ? 1 : 0]);
  key(0, ...HOME); key(T_LIFT + 0.32, ...HOME, true);
  let t = T_SERVE, x = -0.12, y = H + 0.2, side = -1;
  key(t, x, y, side * HIT_Z); HITS.push([t, x, y, side * HIT_Z, side]);
  // the serve: down onto blue's own half, over the net, onto red's
  key(t += 0.1, x + 0.05, Y0, -0.83); key(t += 0.5, 0.2, Y0, 0.74);
  t += 0.27; x = 0.3; y = H + 0.19; side = 1;
  key(t, x, y, HIT_Z); HITS.push([t, x, y, HIT_Z, side]);
  for (const [t1, t2, bx, bz, cx, cy] of RALLY) {
    side = -side;
    key(t += t1, bx, Y0, side * bz * L / 2);
    t += t2; x = cx; y = H + cy;
    key(t, x, y, side * HIT_Z); HITS.push([t, x, y, side * HIT_Z, side]);
  }
  // blue's last one catches the tape and falls back: small bounces on blue's half, and a roll home
  key(t += 0.36, 0.12, H + NET_H + BR + 0.004, 0.012);
  key(t += 0.42, 0.19, Y0, -0.24); key(t += 0.24, 0.23, Y0, -0.38); key(t += 0.14, 0.25, Y0, -0.45);
  key(t += 0.75, ...HOME, true);
}
const T_DOWN = KEYS[KEYS.length - 1][0] - 0.75;
const LOOP = T_DOWN + 1.5;
KEYS.push([LOOP, ...HOME, 1]);

function ballAt(t, o) {
  let i = 0;
  while (i < KEYS.length - 2 && KEYS[i + 1][0] <= t) i++;
  const a = KEYS[i], b = KEYS[i + 1], d = b[0] - a[0], s = clamp(t - a[0], 0, d);
  let u = s / d;
  if (b[4]) u = 1 - (1 - u) * (1 - u);                  // a roll slows to a stop
  o[0] = a[1] + (b[1] - a[1]) * u; o[2] = a[3] + (b[3] - a[3]) * u;
  o[1] = a[2] + (b[2] - a[2]) * u + (b[4] ? 0 : 0.5 * G * s * (d - s));
  return o;
}

// A paddle's keys: [t, x, y, z, roll] for the blade's middle. The roll hangs the handle toward the
// middle of the table's end, where the player would stand.
const READY = [0, H + 0.17, 1.46];
const rollOf = (x) => clamp(x * 2.3, -1.15, 1.15);
function padKeys(side) {
  const mine = HITS.filter((h) => h[4] === side), out = [];
  const end = [side * 0.36, H + 0.02, side * 1.03];     // lying on its own half, clear of the ball's way home
  out.push([0, ...end, 0], [T_LIFT, ...end, 0]);
  mine.forEach(([t, x, y, z], i) => {
    const off = BR + PAD_T / 2, zc = z + side * off, r = rollOf(x), last = i === mine.length - 1;
    out.push([t - 0.24, x * 1.04, y - 0.05, zc + side * 0.13, r]);
    out.push([t, x, y, zc, r]);
    out.push([t + 0.13, x * 0.9, y + 0.075, zc - side * 0.1, r]);
    if (!last) { const n = mine[i + 1]; out.push([(t + n[0]) / 2 + 0.02, (x + n[1]) / 2, READY[1], side * READY[2], rollOf((x + n[1]) / 2)]); }
  });
  const e = out[out.length - 1][0];
  out.push([Math.max(e + 0.35, T_DOWN - 0.15), side * 0.2, H + 0.16, side * 1.25, 0]);
  out.push([T_DOWN + 1.05, ...end, 0], [LOOP, ...end, 0]);
  return out;
}
const RED = padKeys(1), BLUE = padKeys(-1);

/** Cubic through the keys with slopes held to zero at the two ends and never overshooting a rest. */
function track(keys, t, o) {
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1][0] <= t) i++;
  const a = keys[i], b = keys[i + 1], p = keys[i - 1] || a, q = keys[i + 2] || b;
  const h = b[0] - a[0], u = clamp((t - a[0]) / h, 0, 1), u2 = u * u, u3 = u2 * u;
  for (let c = 1; c <= 4; c++) {
    const slope = (x, y, z) => ((y[c] - x[c]) * (z[c] - y[c]) <= 0 ? 0 : (z[c] - x[c]) / (z[0] - x[0]));
    const m0 = i === 0 ? 0 : slope(p, a, b) * h, m1 = i + 2 >= keys.length ? 0 : slope(a, b, q) * h;
    o[c - 1] = (2 * u3 - 3 * u2 + 1) * a[c] + (u3 - 2 * u2 + u) * m0 + (3 * u2 - 2 * u3) * b[c] + (u3 - u2) * m1;
  }
  return o;
}
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** 1 with the paddles lying on the table, 0 in play. */
const lying = (t) => 1 - ss(T_LIFT, T_LIFT + 0.55, t) + ss(T_DOWN + 0.2, T_DOWN + 1.0, t);

// ---------------------------------------------------------------------------------------------

/** One side's cover (flat, dz thick) in the blade's outline, about +z, its handle end toward -y. */
function bladeGeometry(r, dz) {
  const g = cylinderGeometry(r, dz, 36), p = g.position;
  for (let i = 0; i < p.length; i += 3) { p[i + 1] *= p[i + 1] < 0 ? 1.1 : 1.0; p[i + 2] -= dz / 2; }
  return g;
}

export function build(opts = {}) {
  const textures = HAS_DOM && !opts.noTextures;
  const P = {};
  const put = (m, g) => (P[m] || (P[m] = [])).push(g);

  // the top: a painted face on a dark blue board
  put('top', topQuad(-W / 2, W / 2, -L / 2, L / 2, H + 0.0015));
  put('board', at(roundedBoxGeometry(W, 0.028, L, 0.003, 1), 0, H - 0.014, 0));
  // the steel frame under it, and the two folding halves' legs with their braces and wheels
  for (const x of [-1, 1]) put('steel', box(0.026, 0.056, L - 0.07, x * (W / 2 - 0.035), H - 0.055, 0));
  for (const z of [-1, 1]) {
    put('steel', box(W - 0.09, 0.056, 0.026, 0, H - 0.055, z * (L / 2 - 0.035)));
    put('steel', box(1.2, 0.04, 0.04, 0, 0.2, z * LEG_IN));
    put('steel', box(1.2, 0.06, 0.03, 0, H - 0.2, z * LEG_OUT));
    for (const x of [-1, 1]) {
      put('steel', box(0.055, 0.63, 0.055, x * LEG_X, 0.385, z * LEG_IN));
      put('steel', box(0.055, 0.66, 0.055, x * LEG_X, 0.37, z * LEG_OUT));
      put('rubber', box(0.07, 0.04, 0.07, x * LEG_X, 0.02, z * LEG_OUT));
      put('steel', tubeGeometry([[x * LEG_X, 0.36, z * LEG_OUT], [x * LEG_X, H - 0.1, z * LEG_IN]], 0.013, 8));
      put('rubber', transformGeometry(cylinderGeometry(0.05, 0.034, 20), mat4.mul(T(x * LEG_X - 0.017, 0.05, z * LEG_IN), mat4.rotateY(Math.PI / 2))));
    }
  }
  // the net: its mesh, the white tape, a post and a clamp at each side
  const netW = 2 * POST_X - 0.012, mesh = planeGeometry(netW, NET_H - 0.018);
  for (let i = 0; i < mesh.uv.length; i += 2) { mesh.uv[i] *= netW / 0.1; mesh.uv[i + 1] *= (NET_H - 0.018) / 0.1; }
  put('net', at(mesh, 0, H + (NET_H - 0.018) / 2, 0));
  put('tape', box(netW, 0.022, 0.009, 0, H + NET_H - 0.011, 0));
  for (const x of [-1, 1]) {
    put('post', transformGeometry(cylinderGeometry(0.011, NET_H + 0.035, 14), mat4.mul(T(x * POST_X, H - 0.03, 0), mat4.rotateX(-Math.PI / 2))));
    put('post', box(NET_OVER + 0.03, 0.018, 0.022, x * (W / 2 + NET_OVER / 2 - 0.015), H - 0.036, 0));
    put('post', box(0.05, 0.005, 0.06, x * (W / 2 - 0.012), H + 0.003, 0));
    put('post', box(0.012, 0.052, 0.048, x * (W / 2 + 0.006), H - 0.02, 0));
  }

  // a paddle about its blade's middle, facing +-z, the handle toward -y
  const cover = [-1, 1].map((s) => at(bladeGeometry(PAD_R, 0.0045), 0, 0, s * (PAD_T / 2 - 0.00225)));
  const wood = [at(bladeGeometry(PAD_R + 0.0025, 0.0072), 0, 0, 0), at(roundedBoxGeometry(0.036, 0.13, 0.026, 0.009, 2), 0, -PAD_R - 0.06, 0), box(0.05, 0.03, PAD_T + 0.001, 0, -PAD_R + 0.0, 0)];
  const ballG = latheGeometry(Array.from({ length: 13 }, (_, i) => { const a = -Math.PI / 2 + (i / 12) * Math.PI; return [Math.max(0.0002, BR * Math.cos(a)), BR * Math.sin(a)]; }), 20);

  const materials = {
    top: { color: [1, 1, 1], map: textures ? paintTop() : null, rough: 0.46, coat: 0.22 },
    board: { color: [0.05, 0.13, 0.3], rough: 0.5, coat: 0.2 },
    steel: { color: [0.1, 0.11, 0.13], rough: 0.42, coat: 0.3 },
    rubber: { color: [0.035, 0.035, 0.04], rough: 0.8 },
    post: { color: [0.16, 0.17, 0.2], rough: 0.35, coat: 0.35 },
    net: { color: [1, 1, 1], map: textures ? paintNet() : null, repeat: true, blend: true, opacity: 0.85, twoSided: true, rough: 0.95 },
    tape: { color: [0.96, 0.96, 0.94], rough: 0.7 },
    red: { color: [0.84, 0.07, 0.05], rough: 0.5, coat: 0.15 },
    blue: { color: [0.1, 0.34, 0.92], rough: 0.5, coat: 0.15 },
    wood: { color: [0.8, 0.58, 0.34], rough: 0.5, coat: 0.25 },
    ball: { color: [0.99, 0.98, 0.95], rough: 0.4, coat: 0.2, emissive: [0.1, 0.1, 0.095] },
  };
  const parts = Object.keys(P).map((m) => ({ geometry: mergeGeometry(P[m]), material: m }));
  const coverG = mergeGeometry(cover), woodG = mergeGeometry(wood);
  parts.push({ geometry: coverG, material: 'red', node: 'padR' }, { geometry: woodG, material: 'wood', node: 'padR' });
  parts.push({ geometry: coverG, material: 'blue', node: 'padB' }, { geometry: woodG, material: 'wood', node: 'padB' });
  parts.push({ geometry: ballG, material: 'ball', node: 'ball' });

  // ---- pose (no allocations)
  const b = [0, 0, 0], k = [0, 0, 0, 0];
  // Ry(yaw) Rx(pitch) Rz(roll), then the place
  function setPaddle(m, side, t, keys) {
    track(keys, t, k);
    const l = lying(t), yaw = (side > 0 ? 0 : Math.PI) + l * 0.45, pitch = -l * Math.PI / 2 - (1 - l) * 0.16, roll = k[3] * side;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
    m[0] = cy * cr + sy * sp * sr; m[1] = cp * sr; m[2] = -sy * cr + cy * sp * sr; m[3] = 0;
    m[4] = -cy * sr + sy * sp * cr; m[5] = cp * cr; m[6] = sy * sr + cy * sp * cr; m[7] = 0;
    m[8] = sy * cp; m[9] = -sp; m[10] = cy * cp; m[11] = 0;
    m[12] = k[0]; m[13] = k[1]; m[14] = k[2]; m[15] = 1;
  }
  function pose(t, out) {
    t = ((t % LOOP) + LOOP) % LOOP;
    ballAt(t, b);
    const m = out.node('ball');
    m[12] = b[0]; m[13] = b[1]; m[14] = b[2];
    setPaddle(out.node('padR'), 1, t, RED);
    setPaddle(out.node('padB'), -1, t, BLUE);
  }

  return {
    id: 'tabletennis',
    // The table top's own outline: what stands on the floor and what a tap should hit. The net's posts
    // stand out 0.15 m at the sides and a paddle swings up to about 0.25 m past its end.
    bounds: { min: [-W / 2, 0, -L / 2], max: [W / 2, H + NET_H + 0.3, L / 2] },
    frames: {
      whole: { target: [0, 0.5, 0], radius: 1.6, yaw: 0.6, pitch: 0.6 },
      play: { target: [0, H, 0], radius: 1.45, yaw: 0.9, pitch: 0.5 },
    },
    materials,
    parts,
    loop: LOOP,
    rest: 0.3,
    pose,
  };
}

/** For checks: the loop's length, the ball and the paddles' middles at loop time t, and the ball's keys. */
export function _paths(t) { return { loop: LOOP, ball: ballAt(t, [0, 0, 0]), red: track(RED, t, [0, 0, 0, 0]), blue: track(BLUE, t, [0, 0, 0, 0]), keys: KEYS, hits: HITS }; }
