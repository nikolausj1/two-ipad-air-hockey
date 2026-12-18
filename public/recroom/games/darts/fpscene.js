// Darts, first person: where every dart is in 3D. Pure (no DOM), so it runs under node for the tests.
// See docs/rec-room/CONTRACT-darts.md section 14, "The first-person view in 3D".
//
// The world is the lane frame stood up: x across (lane x), y down the wall (lane y), z out of the wall
// toward the thrower's eye. The wall is the plane z = 0, and a point on it is drawn exactly where the
// lane puts it: the board, the ring, the label and the landing point are the classic ones. The eye is
// at (g.cx, g.by, D), level with the bull and looking straight at it, so the picture is a camera whose
// film is parallel to the wall (a shift lens): a point at (x, y, z) is drawn at
//   V + (p - V) * D / (D - z),  V = (g.cx, g.by).
// The thrower's iPad is the lower part of the same picture: there the hand holds the dart a short way
// in front of the eye, below it, and a finger on the glass is the hand's place in the picture.
//
// Nothing here changes where a dart lands: the flight ends at the landing point the table gives.

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/** The picture's numbers, as shares of the board's face radius `Rd` (or of the eye's distance). */
export const FP = {
  /** The eye's distance from the wall, in face radii. A real oche is about 14; less shows the depth on two iPads. */
  EYE: 4.2,
  /** The hand's distance from the eye, as a share of the eye's distance from the wall. */
  HAND_Z: 0.34,
  /** A dart's length, in face radii (the same dart in the hand, in the air and in the board). */
  LEN: 0.52,
  /** Where the fingers hold it: the middle of the barrel, as a share of its length from the tip. */
  GRIP: 0.33,
  /** The grip stands this far up the picture from the finger (face radii), so the finger does not hide it. */
  GRIP_UP: 0.35,
  /** The flight's arc: its highest point above the straight line, as a share of the distance flown. */
  ARC: 0.075,
  /** The point goes into the board this deep (share of the length). */
  SINK: 0.045,
  /** The dart in the hand is turned a little about its axis, so the flights read as a cross. */
  HAND_ROLL: 0.42,
};

/**
 * The camera for a geometry. `out` is reused.
 * @returns {{ vx:number, vy:number, D:number, Ld:number, Dh:number, near:number, far:number, Rd:number }}
 */
export function fpCamera(g, out = {}) {
  const Rd = num(g.Rd, 300);
  out.vx = num(g.cx, 0);
  out.vy = num(g.by, 0);
  out.Rd = Rd;
  out.D = FP.EYE * Rd;
  out.Ld = FP.LEN * Rd;
  out.Dh = FP.HAND_Z * out.D;
  out.near = 0.06 * out.D;
  out.far = 1.6 * out.D;
  return out;
}

/** Where a 3D point is drawn (lane px), and how much bigger than on the wall: `out = { x, y, k }`. */
export function project(cam, p, out = {}) {
  const d = Math.max(1e-6, cam.D - p[2]);
  const k = cam.D / d;
  out.x = cam.vx + (p[0] - cam.vx) * k;
  out.y = cam.vy + (p[1] - cam.vy) * k;
  out.k = k;
  return out;
}

/**
 * The 4 x 4 (column-major, for WebGL) that takes a world point to clip space through the eye and then
 * through the 2D canvas transform `t = { a, b, c, d, e, f }` (lane px to device px) of a canvas `cw` by `ch`.
 * Whatever the lane transform does (the other iPad's offset, the table turned, one iPad's half size), the
 * 3D picture lands on the 2D one pixel for pixel.
 */
export function clipMatrix(cam, t, cw, ch, out = new Float32Array(16)) {
  const D = cam.D;
  const { vx, vy } = cam;
  // rows over (x, y, z, 1)
  const px = [1, 0, -vx / D, 0];
  const py = [0, 1, -vy / D, 0];
  const w = [0, 0, -1 / D, 1];
  const n = cam.near;
  const f = cam.far;
  const A = (f + n) / (f - n);
  const B = (-2 * f * n) / (f - n);
  const rows = [[], [], [], []];
  for (let i = 0; i < 4; i++) {
    const dx = t.a * px[i] + t.c * py[i] + t.e * w[i];
    const dy = t.b * px[i] + t.d * py[i] + t.f * w[i];
    rows[0][i] = (2 / cw) * dx - w[i];
    rows[1][i] = (-2 / ch) * dy + w[i];
    rows[3][i] = w[i];
  }
  // depth from the eye's distance d = D - z: z_ndc = A + B / d
  rows[2][0] = 0;
  rows[2][1] = 0;
  rows[2][2] = -A / D;
  rows[2][3] = (A * D + B) / D;
  for (let col = 0; col < 4; col++) for (let r = 0; r < 4; r++) out[col * 4 + r] = rows[r][col];
  return out;
}

function norm3(v) {
  const m = Math.hypot(v[0], v[1], v[2]) || 1;
  v[0] /= m;
  v[1] /= m;
  v[2] /= m;
  return v;
}

/** A dart to draw: its tip, the way its tail points from the tip (unit), its turn about its axis. */
export function makeDart() {
  return { tip: [0, 0, 0], dir: [0, 0, 1], roll: 0, len: 1, alpha: 1, set: 1, shadow: 0, hand: 0, dart: 1, on: false };
}

/** The 3D point of the grip for a finger at (fx, fy) on the thrower's screen (lane px). */
export function gripAt(cam, fx, fy, out = [0, 0, 0]) {
  const k = cam.Dh / cam.D;
  const gy = fy - FP.GRIP_UP * cam.Rd;
  out[0] = cam.vx + (fx - cam.vx) * k;
  out[1] = cam.vy + (gy - cam.vy) * k;
  out[2] = cam.D - cam.Dh;
  return out;
}

const tmpG = [0, 0, 0];
/**
 * The dart in the hand: held at the finger, pointing at (ax, ay) on the wall (the aim ring, or the bull).
 * `lower` (0..1) drops the hand out of the bottom of the picture (it comes up with the next dart).
 */
export function handPose(cam, fx, fy, ax, ay, out, lower = 0) {
  const G = gripAt(cam, num(fx, cam.vx), num(fy, cam.vy) + lower * 1.4 * cam.D, tmpG);
  const fx3 = num(ax, cam.vx) - G[0];
  const fy3 = num(ay, cam.vy) - G[1];
  const fz3 = 0 - G[2];
  const m = Math.hypot(fx3, fy3, fz3) || 1;
  out.dir[0] = -fx3 / m;
  out.dir[1] = -fy3 / m;
  out.dir[2] = -fz3 / m;
  const back = FP.GRIP * cam.Ld; // grip to tip
  out.tip[0] = G[0] + (fx3 / m) * back;
  out.tip[1] = G[1] + (fy3 / m) * back;
  out.tip[2] = G[2] + (fz3 / m) * back;
  out.len = cam.Ld;
  out.roll = FP.HAND_ROLL;
  out.alpha = 1;
  out.shadow = 0;
  out.on = true;
  return out;
}

/**
 * Which way a dart that has stuck points (tip to tail), from the three numbers of its seed: out of the wall
 * toward the thrower, the tail a little up (it came in on a falling arc) and to one side.
 */
export function restDir(lean, out = [0, 0, 1]) {
  out[0] = (num(lean.h1, 0.5) - 0.5) * 0.34;
  out[1] = -(0.1 + 0.3 * num(lean.h2, 0.5));
  out[2] = 1;
  return norm3(out);
}

/** A dart in the board (or the wall round it), from the table's dart `d`; `lean` from its seed. */
export function stuckPose(cam, d, lean, out) {
  restDir(lean, out.dir);
  const sink = FP.SINK * cam.Ld;
  out.tip[0] = num(d.x, cam.vx) - out.dir[0] * sink;
  out.tip[1] = num(d.y, cam.vy) - out.dir[1] * sink;
  out.tip[2] = -out.dir[2] * sink;
  out.len = cam.Ld;
  out.roll = num(lean.h3, 0) * TAU;
  out.alpha = 1;
  out.shadow = 1;
  out.on = true;
  return out;
}

/** A dart that bounced out, lying on the cabinet's shelf at `floorY`. */
export function shelfPose(cam, d, lean, floorY, W, out) {
  const dir = num(lean.h1, 0.5) < 0.5 ? 1 : -1;
  const a = (num(lean.h2, 0.5) - 0.5) * 0.5;
  out.dir[0] = dir * Math.cos(a);
  out.dir[1] = 0;
  out.dir[2] = Math.sin(a);
  const reach = cam.Ld * Math.abs(out.dir[0]);
  const x = num(d.x, cam.vx);
  out.tip[0] = clamp(x, 14 + (dir < 0 ? reach : 0), W - 14 - (dir > 0 ? reach : 0));
  out.tip[1] = floorY - 0.03 * cam.Ld;
  out.tip[2] = 0.3 * cam.Ld;
  out.len = cam.Ld;
  out.roll = num(lean.h3, 0) * TAU;
  out.alpha = 1;
  out.shadow = 0.5;
  out.on = true;
  return out;
}

const fa = makeDart();
const P0 = [0, 0, 0];
const P1 = [0, 0, 0];
const RD = [0, 0, 1];
/**
 * A dart in the air at p (0..1) of its flight: from the tip in the hand (the release point `x0, y0`, aimed
 * at the landing point) to the landing point `x, y` on the wall, on a slight arc, its tail behind it, turning
 * to the pose it keeps in the board. Speed is even in space, so in the picture it rushes away and slows.
 */
export function flightPose(cam, f, p, lean, out) {
  const q = clamp(num(p, 0), 0, 1);
  const x1 = num(f.x, cam.vx);
  const y1 = num(f.y, cam.vy);
  handPose(cam, num(f.x0, cam.vx), num(f.y0, cam.vy), x1, y1, fa);
  P0[0] = fa.tip[0];
  P0[1] = fa.tip[1];
  P0[2] = fa.tip[2];
  restDir(lean, RD);
  const sink = FP.SINK * cam.Ld;
  P1[0] = x1 - RD[0] * sink;
  P1[1] = y1 - RD[1] * sink;
  P1[2] = -RD[2] * sink;
  const dist = Math.hypot(P1[0] - P0[0], P1[1] - P0[1], P1[2] - P0[2]);
  const h = FP.ARC * dist;
  const bell = 4 * q * (1 - q);
  out.tip[0] = lerp(P0[0], P1[0], q);
  out.tip[1] = lerp(P0[1], P1[1], q) - h * bell;
  out.tip[2] = lerp(P0[2], P1[2], q);
  // along its way: the tail trails the velocity
  let vx = P1[0] - P0[0];
  let vy = P1[1] - P0[1] - h * 4 * (1 - 2 * q);
  let vz = P1[2] - P0[2];
  const vm = Math.hypot(vx, vy, vz) || 1;
  vx = -vx / vm;
  vy = -vy / vm;
  vz = -vz / vm;
  // from the hand's way of pointing, to its flight's, to the board's
  const a = smooth(0, 0.18, q);
  const b = smooth(0.78, 1, q);
  let dx = lerp(fa.dir[0], vx, a);
  let dy = lerp(fa.dir[1], vy, a);
  let dz = lerp(fa.dir[2], vz, a);
  dx = lerp(dx, RD[0], b);
  dy = lerp(dy, RD[1], b);
  dz = lerp(dz, RD[2], b);
  out.dir[0] = dx;
  out.dir[1] = dy;
  out.dir[2] = dz;
  norm3(out.dir);
  const rest = num(lean.h3, 0) * TAU;
  const turns = rest + TAU * Math.round((FP.HAND_ROLL + 9 - rest) / TAU);
  out.roll = lerp(FP.HAND_ROLL, turns, q);
  out.len = cam.Ld;
  out.alpha = 1;
  out.shadow = smooth(0.55, 1, q);
  out.on = true;
  return out;
}

/**
 * A dart being pulled (k of n), `pull = { t, dur }` as the classic view takes it, from the pose `out` holds
 * (stuckPose or shelfPose): it wobbles in the board,
 * comes straight out toward the thrower and is carried back past the eye to the bottom of the picture,
 * one after another. `homeX, homeY` is where the hand rests on the thrower's screen. Returns false when it
 * is gone.
 */
export function pullPose(cam, k, n, pull, homeX, homeY, out) {
  const dur = Math.max(1, num(pull.dur, 1));
  const stag = n > 1 ? 0.2 * dur : 0;
  const span = Math.max(1, dur - (n - 1) * stag);
  const q = clamp((num(pull.t, 0) - k * stag) / span, 0, 1);
  if (q <= 0) return true;
  if (q < 0.3) {
    const wob = Math.min(1, q / 0.3);
    out.dir[0] += Math.sin(q * 95) * 0.1 * wob;
    out.dir[1] += Math.sin(q * 61) * 0.06 * wob;
    norm3(out.dir);
    return true;
  }
  const u = (q - 0.3) / 0.7;
  // out of the board a hand's width first, then carried down and back toward the thrower's hand
  const out1 = smooth(0, 0.2, u);
  const xy = smooth(0.12, 0.85, u);
  const z = smooth(0.25, 1, u);
  const G = gripAt(cam, homeX - 0.25 * cam.Rd, homeY + 0.3 * cam.Rd, tmpG);
  out.tip[0] = lerp(out.tip[0], G[0], xy);
  out.tip[1] = lerp(out.tip[1], G[1], xy);
  out.tip[2] = lerp(out.tip[2] + out1 * 0.45 * cam.Ld, G[2] - 0.3 * cam.Dh, z);
  // it turns to point back at the board as it is carried
  const tw = smooth(0.2, 0.9, u);
  out.dir[0] = lerp(out.dir[0], 0.05, tw);
  out.dir[1] = lerp(out.dir[1], 0.55, tw);
  out.dir[2] = lerp(out.dir[2], 1, tw);
  norm3(out.dir);
  out.roll += u * 2.2;
  out.alpha = 1 - smooth(0.82, 1, u);
  out.shadow = 1 - smooth(0, 0.25, u);
  return out.alpha > 0.01;
}

export { smooth as fpSmooth, clamp as fpClamp };
