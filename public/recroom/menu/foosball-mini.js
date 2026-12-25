// Mini model: a foosball table, built from gl/kit.js primitives for the games menu's room
// (menu/room7.js, look `room7`), in the same form as ./tabletennis-mini.js. Not one of the kit's own
// models: room7.js registers it on the shared kit with `minis.register` (its prepare()).
// The table of the game's Arcade scene at its real measurements (games/foosball/table.js): a dark
// laminate cabinet with silver edging on four legs, a green playfield with white lines, a goal box
// behind a mouth in each end, eight chromed rods with black rubber handles, eleven red men (the near
// end, +Z) and eleven blue in the 1-2-5-3, bead scorers on the ends, a white ball.
// The men and the ball are drawn a touch over size so they still read across the room.
// The loop: the ball rolls in from the side, is passed up, shot, blocked, saved and at last shot the
// length of the table into blue's goal; the rods slide and kick, and lift their men to let it by.
//
// Model space: Y up, metres, +Z toward the near (red) end, as CONTRACT-minis section 2. The game's
// (x, y, z) is the model's (-x, H + z, y): a turn, not a mirror, so each player's handles stay on
// their right.

import { mat4, boxGeometry, roundedBoxGeometry, latheGeometry, cylinderGeometry, mergeGeometry, transformGeometry, rng, canvas2d } from '../gl/kit.js';
import { TABLE, MAN, RODS, SIDES, endOf, rodY, goalY, handleX } from '../games/foosball/table.js';

const HAS_DOM = typeof document !== 'undefined';

// ---- dimensions (metres)
const { L, W, H, WALL_H, RAIL, END, GOAL_W, GOAL_H, GOAL_D, ROD_Z, ROD_R, ROD_OUT } = TABLE;
const HW = W / 2 + RAIL;              // the cabinet's half width
const HL = L / 2 + END;               // its half length
const Y_B = H - 0.17;                 // the foot of the cabinet
const TOP = H + WALL_H;
const AXIS = H + ROD_Z;
const BR = 0.023;                     // the ball (a real one is 0.0175)
const BIG = 1.14;                     // the men across, over size
const HIT_OFF = BR + MAN.T / 2;       // the ball's middle from the rod line when a foot meets it

const T = (x, y, z) => mat4.translate(x, y, z);
const at = (g, x, y, z) => transformGeometry(g, T(x, y, z));
const box = (sx, sy, sz, x, y, z) => at(boxGeometry(sx, sy, sz), x, y, z);
const rbox = (sx, sy, sz, r, x, y, z) => at(roundedBoxGeometry(sx, sy, sz, r, 1), x, y, z);
const alongX = (r, len, x, y, z, seg = 14) => transformGeometry(cylinderGeometry(r, len, seg), mat4.mul(T(x - len / 2, y, z), mat4.rotateY(Math.PI / 2)));
const upright = (r, len, x, y, z, seg = 14) => transformGeometry(cylinderGeometry(r, len, seg), mat4.mul(T(x, y, z), mat4.rotateX(-Math.PI / 2)));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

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
  const w = 512, h = 904, k = w / W;
  const cv = canvas2d(w, h), c = cv.getContext('2d'), R = rng(29);
  c.fillStyle = '#1d8a45'; c.fillRect(0, 0, w, h);
  for (let i = 0; i < 6; i++) if (i % 2) { c.fillStyle = 'rgba(255,255,255,.045)'; c.fillRect(0, (i * h) / 6, w, h / 6); }
  for (let i = 0; i < 3000; i++) { c.fillStyle = R() < 0.5 ? 'rgba(255,255,255,.035)' : 'rgba(0,25,5,.07)'; c.fillRect(R() * w, R() * h, 1 + R() * 3, 1 + R() * 3); }
  c.strokeStyle = '#eef2e6'; c.fillStyle = '#eef2e6'; c.lineWidth = 0.009 * k;
  c.strokeRect(0.012 * k, 0.012 * k, w - 0.024 * k, h - 0.024 * k);
  c.beginPath(); c.moveTo(0, h / 2); c.lineTo(w, h / 2); c.stroke();
  c.beginPath(); c.arc(w / 2, h / 2, 0.1 * k, 0, 7); c.stroke();
  c.beginPath(); c.arc(w / 2, h / 2, 0.012 * k, 0, 7); c.fill();
  for (const end of [0, 1]) {                      // the goal areas and their arcs
    const y = end ? h : 0, d = end ? -1 : 1;
    c.strokeRect(w / 2 - 0.19 * k, Math.min(y, y + d * 0.15 * k), 0.38 * k, 0.15 * k);
    c.beginPath(); c.arc(w / 2, y + d * 0.15 * k, 0.075 * k, end ? Math.PI : 0, end ? 2 * Math.PI : Math.PI); c.stroke();
  }
  return cv;
}

// ---------------------------------------------------------------------------------------------
// the loop of play, in the game's coordinates (x across, y along, the host at +y)

const rodOf = (side, i) => SIDES.indexOf(side) * 4 + i;
const SERVE = { x: -0.31, y: 0.012 };
// [time, side, rod, x of the ball, +1 the ball leaves towards +y or -1 towards -y]
const TOUCHES = [
  [1.15, 'host', 2, -0.2, -1],                    // red's midfield takes the serve and passes up
  [1.85, 'host', 3, -0.14, -1],                   // red's attack shoots
  [2.3, 'guest', 0, -0.04, 1],                    // blue's goalie blocks
  [3.0, 'guest', 2, 0.17, 1],                     // blue's midfield passes
  [3.75, 'guest', 3, 0.1, 1],                     // blue's attack shoots
  [4.2, 'host', 0, 0.06, -1],                     // red's goalie saves
  [5.0, 'host', 1, 0.14, -1],                     // red's defense winds up and shoots the length of the table
];
const T_SERVE = 0.45, T_IN = 5.72, T_DROP = 6.05, T_GONE = 6.6, T_BACK = 7.3;
const LOOP = 8.0;

// The ball's keys: [t, x, y, z over the playfield]; straight lines between them.
const KEYS = [[0, SERVE.x, SERVE.y, BR], [T_SERVE, SERVE.x, SERVE.y, BR]];
for (const [t, side, i, x, dir] of TOUCHES) {
  KEYS.push([t, x, rodY(side, i) + dir * HIT_OFF, BR]);
  KEYS.push([t + 0.1, x, rodY(side, i) + dir * HIT_OFF, BR]);
}
KEYS.push([T_IN, 0.01, goalY('guest') - 0.03, BR], [T_DROP, 0.0, goalY('guest') - GOAL_D + BR, BR - 0.05], [T_GONE, 0.0, goalY('guest') - GOAL_D + BR, BR - 0.05]);
KEYS.push([T_GONE + 0.01, SERVE.x, SERVE.y, BR], [LOOP, SERVE.x, SERVE.y, BR]);

/** 1 with the ball to be seen; it shrinks away in the goal box and pops up again at the side wall. */
const ballSize = (t) => (t < T_GONE ? 1 - ss(T_GONE - 0.25, T_GONE, t) : ss(T_BACK - 0.3, T_BACK, t));

function ballAt(t, o) {
  let i = 0;
  while (i < KEYS.length - 2 && KEYS[i + 1][0] <= t) i++;
  const a = KEYS[i], b = KEYS[i + 1], u = clamp((t - a[0]) / (b[0] - a[0]), 0, 1);
  o[0] = a[1] + (b[1] - a[1]) * u; o[1] = a[2] + (b[2] - a[2]) * u; o[2] = a[3] + (b[3] - a[3]) * u;
  return o;
}

// Each rod's slide keys [t, s], its kicks [t] and its lifts [from, to].
const SLIDES = [], KICKS = [], LIFTS = [];
for (let r = 0; r < 8; r++) { SLIDES.push([[0, 0]]); KICKS.push([]); LIFTS.push([]); }
for (const [t, side, i, x] of TOUCHES) {
  const rod = RODS[i], r = rodOf(side, i);
  // the man who reaches the ball with the least slide from the middle
  let best = 0;
  for (const m of rod.men) if (Math.abs(x - m) < Math.abs(x - best) || best === 0) best = m;
  const s = clamp(x - best, -rod.travel, rod.travel);
  SLIDES[r].push([t - 0.22, s], [t + 0.3, s]);
  KICKS[r].push(t);
}
// the keepers shuffle across to cover
SLIDES[rodOf('guest', 0)].push([5.0, -0.05], [T_IN - 0.15, 0.09], [T_DROP + 0.5, 0.09]);
SLIDES[rodOf('guest', 1)].push([1.6, 0.05], [2.3, 0.03], [4.8, -0.06], [5.5, 0.05]);
SLIDES[rodOf('host', 1)].push([3.6, 0.07]);
for (const keys of SLIDES) { keys.sort((p, q) => p[0] - q[0]); keys.push([LOOP - 0.3, 0], [LOOP, 0]); }

const slideAt = (keys, t) => {
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1][0] <= t) i++;
  const a = keys[i], b = keys[i + 1];
  return a[1] + (b[1] - a[1]) * ss(a[0], b[0], t);
};

// men in the ball's way lift as it goes by
for (let k = 1; k < KEYS.length; k++) {
  const a = KEYS[k - 1], b = KEYS[k];
  if (a[2] === b[2] || (b[0] - a[0]) < 0.02) continue;
  for (const side of SIDES) for (let i = 0; i < RODS.length; i++) {
    const y = rodY(side, i), u = (y - a[2]) / (b[2] - a[2]);
    if (u <= 0.06 || u >= 0.94) continue;
    const t = a[0] + (b[0] - a[0]) * u, x = a[1] + (b[1] - a[1]) * u, r = rodOf(side, i), s = slideAt(SLIDES[r], t);
    if (RODS[i].men.some((m) => Math.abs(m + s - x) < 0.07)) LIFTS[r].push([t - 0.1, t + 0.1]);
  }
}

/** A rod's angle (the game's sign: positive swings the feet at the other side's goal). */
function angleAt(r, t) {
  let kick = 0;
  for (const c of KICKS[r]) {
    const d = t - c;
    if (d <= -0.34 || d >= 0.6) continue;
    if (d < -0.09) kick = -0.62 * ss(-0.34, -0.14, d);
    else if (d < 0.1) kick = -0.62 + 1.55 * ss(-0.09, 0.1, d);
    else kick = 0.93 * (1 - ss(0.18, 0.6, d));
  }
  let lift = 0;
  for (const [from, to] of LIFTS[r]) lift = Math.max(lift, ss(from - 0.2, from, t) * (1 - ss(to, to + 0.22, t)));
  return kick * (1 - lift) - 1.2 * lift;
}

// ---------------------------------------------------------------------------------------------

/** One man about the rod's axis, hanging down -Y, at model x. */
function manParts(x) {
  const w = MAN.W * BIG;
  const head = latheGeometry(Array.from({ length: 9 }, (_, i) => { const a = -Math.PI / 2 + (i / 8) * Math.PI; return [Math.max(0.0002, 0.0135 * Math.cos(a)), 0.0135 * Math.sin(a)]; }), 14);
  return [
    transformGeometry(head, mat4.mul(T(x, MAN.HEAD - 0.012, 0), mat4.rotateX(-Math.PI / 2))),
    rbox(w * 0.6, 0.014, 0.014, 0.003, x, 0.022, 0),
    rbox(w * 1.45, 0.044, 0.022, 0.006, x, 0.0, 0),        // the shoulders, round the rod
    rbox(w, 0.036, 0.018, 0.004, x, -0.034, 0),           // the legs
    rbox(w * 1.15, 0.02, MAN.T * 1.3, 0.004, x, -MAN.LEG + 0.01, 0),
  ];
}

export function build(opts = {}) {
  const textures = HAS_DOM && !opts.noTextures;
  const P = {};
  const put = (m, g) => (P[m] || (P[m] = [])).push(g);

  // ---- the cabinet: two side walls, two ends with their goal mouths, a floor and the goal boxes
  put('field', topQuad(-W / 2, W / 2, -L / 2, L / 2, H + 0.0012));
  put('body', box(W, 0.03, L, 0, H - 0.015, 0));
  for (const x of [-1, 1]) {
    put('body', rbox(RAIL, TOP - Y_B, 2 * HL, 0.008, x * (W / 2 + RAIL / 2), (TOP + Y_B) / 2, 0));
    put('silver', box(RAIL + 0.006, 0.014, 2 * HL + 0.006, x * (W / 2 + RAIL / 2), TOP + 0.004, 0));
    put('silver', box(0.004, 0.012, 2 * HL, x * (HW + 0.001), H - 0.06, 0));
    for (const z of [-1, 1]) put('silver', box(RAIL + 0.012, TOP - Y_B + 0.016, 0.03, x * (W / 2 + RAIL / 2), (TOP + Y_B) / 2, z * (HL - 0.012)));
  }
  const half = (W - GOAL_W) / 2;
  for (const z of [-1, 1]) {
    const line = z * L / 2;
    // beside the mouth and over it, out to the end of the cabinet
    for (const x of [-1, 1]) put('body', box(half, WALL_H, END, x * (GOAL_W / 2 + half / 2), H + WALL_H / 2, line + z * END / 2));
    put('body', box(GOAL_W, WALL_H - GOAL_H, END, 0, H + GOAL_H + (WALL_H - GOAL_H) / 2, line + z * END / 2));
    put('void', box(GOAL_W, 0.012, GOAL_D, 0, H - 0.065, line + z * GOAL_D / 2));
    put('void', box(GOAL_W, GOAL_H + 0.06, 0.008, 0, H + GOAL_H / 2 - 0.03, line + z * (GOAL_D + 0.004)));
    put('body', box(GOAL_W, TOP - GOAL_H - Y_B, END - GOAL_D - 0.008, 0, (TOP - GOAL_H + Y_B) / 2 - 0.004, z * (HL - (END - GOAL_D - 0.008) / 2)));
    put('body', box(W, H - 0.07 - Y_B, END, 0, (H - 0.07 + Y_B) / 2, line + z * END / 2));
    put('silver', box(W, 0.014, END + 0.006, 0, TOP + 0.004, line + z * END / 2));
    put('silver', box(GOAL_W + 0.02, 0.01, 0.006, 0, H + GOAL_H + 0.004, line - z * 0.002));
    for (const x of [-1, 1]) put('silver', box(0.01, GOAL_H, 0.006, x * (GOAL_W / 2 + 0.005), H + GOAL_H / 2, line - z * 0.002));
    put('silver', box(2 * HW - 0.08, 0.012, 0.004, 0, H - 0.06, z * (HL + 0.001)));
    // bead scorers over the end, one colour a side
    put('silver', alongX(0.004, 0.34, 0, TOP + 0.035, z * (HL - 0.035), 8));
    for (const x of [-1, 1]) put('silver', box(0.012, 0.034, 0.012, x * 0.17, TOP + 0.024, z * (HL - 0.035)));
    for (let i = 0; i < 7; i++) put(z > 0 ? 'red' : 'blue', alongX(0.016, 0.014, z * (0.15 - i * 0.017), TOP + 0.035, z * (HL - 0.035), 12));
  }
  // the bearings the rods run in
  for (const side of SIDES) for (let i = 0; i < RODS.length; i++) {
    for (const x of [-1, 1]) put('silver', alongX(0.019, 0.012, x * (HW + 0.004), AXIS, rodY(side, i)));
  }
  // four legs, braced, on chrome levellers
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    put('leg', rbox(0.09, Y_B - 0.03, 0.09, 0.008, x * (HW - 0.065), 0.03 + (Y_B - 0.03) / 2, z * (HL - 0.075)));
    put('silver', upright(0.04, 0.016, x * (HW - 0.065), 0, z * (HL - 0.075)));
    put('silver', upright(0.014, 0.02, x * (HW - 0.065), 0.014, z * (HL - 0.075)));
  }
  for (const z of [-1, 1]) put('leg', box(2 * HW - 0.2, 0.07, 0.035, 0, 0.22, z * (HL - 0.075)));
  put('leg', box(0.06, 0.04, 2 * HL - 0.18, 0, 0.22, 0));

  const materials = {
    field: { color: [1, 1, 1], map: textures ? paintField() : null, rough: 0.62, coat: 0.15 },
    body: { color: [0.11, 0.1, 0.12], rough: 0.38, coat: 0.4 },
    leg: { color: [0.075, 0.07, 0.085], rough: 0.45, coat: 0.3 },
    void: { color: [0.012, 0.012, 0.012], rough: 0.95 },
    silver: { color: [0.72, 0.74, 0.77], metal: 1, rough: 0.34 },
    chrome: { color: [0.86, 0.87, 0.9], metal: 1, rough: 0.18, emissive: [0.03, 0.03, 0.035] },
    grip: { color: [0.025, 0.025, 0.03], rough: 0.72 },
    red: { color: [0.86, 0.07, 0.05], rough: 0.34, coat: 0.4, emissive: [0.05, 0.0, 0.0] },
    blue: { color: [0.08, 0.28, 0.95], rough: 0.34, coat: 0.4, emissive: [0.0, 0.008, 0.06] },
    ball: { color: [0.99, 0.98, 0.94], rough: 0.4, coat: 0.2, emissive: [0.12, 0.12, 0.11] },
  };
  if (!textures) materials.field.color = [0.11, 0.54, 0.27];
  const parts = Object.keys(P).map((m) => ({ geometry: mergeGeometry(P[m]), material: m }));

  // ---- the rods: each a node, turning about its own line and sliding along it. The handle is on the
  // owner's right: model +X for red (near), -X for blue.
  const men = RODS.map((rod) => mergeGeometry(rod.men.flatMap((m) => manParts(-m))));
  const bars = {}, grips = {};
  for (const side of SIDES) {
    const hx = -handleX(side);                       // model x of the handle's side
    const out = HW + ROD_OUT;                        // the handle's end, centred
    bars[side] = RODS.map((rod) => {
      const back = HW + rod.travel + 0.035;          // the far end still shows at the end of its travel
      const g = [alongX(ROD_R, out + back - 0.09, hx * (out - back - 0.09) / 2, 0, 0, 10), alongX(ROD_R + 0.005, 0.016, -hx * back, 0, 0, 10)];
      // the bumpers, which meet the walls when the rod is at the end of its travel
      for (const x of [-1, 1]) g.push(alongX(0.015, 0.012, x * (W / 2 - rod.travel - 0.006), 0, 0, 10));
      return mergeGeometry(g);
    });
    grips[side] = mergeGeometry([
      alongX(0.022, 0.105, hx * (out - 0.0525), 0, 0),
      alongX(0.027, 0.012, hx * (out - 0.108), 0, 0),
      alongX(0.0245, 0.012, hx * (out - 0.006), 0, 0),
    ]);
  }
  for (const side of SIDES) {
    for (let i = 0; i < RODS.length; i++) {
      const node = 'rod' + rodOf(side, i);
      parts.push({ geometry: bars[side][i], material: 'chrome', node }, { geometry: grips[side], material: 'grip', node });
      parts.push({ geometry: men[i], material: side === 'host' ? 'red' : 'blue', node });
    }
  }
  parts.push({ geometry: latheGeometry(Array.from({ length: 13 }, (_, i) => { const a = -Math.PI / 2 + (i / 12) * Math.PI; return [Math.max(0.0002, BR * Math.cos(a)), BR * Math.sin(a)]; }), 20), material: 'ball', node: 'ball' });

  // ---- pose (no allocations)
  const b = [0, 0, 0];
  const names = [], places = [];
  SIDES.forEach((side) => RODS.forEach((rod, i) => { names.push('rod' + rodOf(side, i)); places.push([endOf(side), rodY(side, i)]); }));
  function pose(t, out) {
    t = ((t % LOOP) + LOOP) % LOOP;
    for (let r = 0; r < 8; r++) {
      const m = out.node(names[r]), th = angleAt(r, t) * places[r][0], c = Math.cos(th), s = Math.sin(th);
      m[5] = c; m[6] = s; m[9] = -s; m[10] = c;
      m[12] = -slideAt(SLIDES[r], t); m[13] = AXIS; m[14] = places[r][1];
    }
    ballAt(t, b);
    const m = out.node('ball'), k = ballSize(t);
    m[0] = m[5] = m[10] = k;
    m[12] = -b[0]; m[13] = H + b[2]; m[14] = b[1];
  }

  return {
    id: 'foosball',
    // Everything, the rods' ends and handles at any point of their travel in the loop included.
    bounds: { min: [-(HW + ROD_OUT + 0.14), 0, -HL - 0.005], max: [HW + ROD_OUT + 0.14, TOP + 0.075, HL + 0.005] },
    frames: {
      whole: { target: [0, 0.55, 0], radius: 1.1, yaw: 0.6, pitch: 0.65 },
      play: { target: [0, H, 0], radius: 0.95, yaw: 0.9, pitch: 0.7 },
    },
    materials,
    parts,
    loop: LOOP,
    rest: 0.3,
    pose,
  };
}

/** For checks: the loop's length, the ball at loop time t and each rod's [slide, angle]. */
export function _paths(t) { return { loop: LOOP, ball: ballAt(t, [0, 0, 0]), size: ballSize(t), rods: SLIDES.map((k, r) => [slideAt(k, t), angleAt(r, t)]) }; }
