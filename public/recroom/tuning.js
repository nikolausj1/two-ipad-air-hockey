// Rec Room tuning: defaults, slider metadata, sanitising and lane geometry.
// Pure: no DOM, safe to import under plain node.

/** Default tuning values, shared by every module. */
export const TUNING = {
  puckRFrac: 0.055, // puck radius / W (on a portrait screen; see laneGeometry)
  // The gutters are a little wider than a puck (2 * puckRFrac of W), so a puck
  // that falls off the board can lie flat on the felt.
  gutterFrac: 0.115, // side gutter width / W
  endFrac: 0.085, // far end: gap between board end and lane end / H
  nearEndFrac: 0.03, // shooter's end: the same gap, kept small to leave room to wind up
  nearFoulFrac: 0.42, // near foul line: this fraction of H from the seam, on the shooter's screen
  farFoulFrac: 0.05, // far foul line: this fraction of H past the seam, on the far screen
  zone3Frac: 0.18, // depth of the 3 zone / H
  zone2Frac: 0.18, // depth of the 2 zone / H
  friction: 1000, // constant deceleration, px/s^2 (the owner's choice, 2026-12-17; was 900)
  drag: 1.2, // linear drag, 1/s (the owner's choice, 2026-12-17; was 1.8)
  restitution: 0.9, // puck to puck
  stopSpeed: 6, // below this a puck is at rest, px/s
  maxSpeed: 6000, // cap on release speed, px/s
  minShotSpeed: 250, // forward speed below which a release is not a shot, px/s
  flickGain: 1.0, // multiplies finger velocity
  flickWindowMs: 80, // how far back the release velocity looks
  spinMs: 1000, // table spin duration
  summaryMs: 3500, // how long the round summary shows
  view3d: 0, // 0 Overhead: the table from straight above; 2 First person: from the shooter's end, on a table LONG.k times as long (games/shuffleboard/view3d.js). 1 (the old short first-person table) is no longer offered: a stored or received 1 becomes 2 (migrateTuning, table.js). One for both iPads.
  scene: 0, // 0 Classic, 1 Cosmic (LOOKS in games/shuffleboard/theme.js). One for both iPads.
};

/** Allowed range of every key (used by sanitizeTuning). */
const RANGES = {
  puckRFrac: [0.02, 0.12, 0.005],
  gutterFrac: [0, 0.2, 0.005],
  endFrac: [0, 0.15, 0.005],
  nearEndFrac: [0, 0.1, 0.005],
  nearFoulFrac: [0.1, 0.8, 0.01],
  farFoulFrac: [0.01, 0.3, 0.01],
  zone3Frac: [0.05, 0.4, 0.01],
  zone2Frac: [0.05, 0.4, 0.01],
  friction: [0, 4000, 10],
  drag: [0, 6, 0.05],
  restitution: [0, 1, 0.02],
  stopSpeed: [1, 50, 1],
  maxSpeed: [500, 12000, 100],
  minShotSpeed: [0, 2000, 10],
  flickGain: [0.2, 3, 0.05],
  flickWindowMs: [20, 250, 5],
  spinMs: [200, 4000, 50],
  summaryMs: [1000, 8000, 100],
  view3d: [0, 2, 1],
  scene: [0, 1, 1],
};

const LABELS = {
  puckRFrac: 'Puck size',
  friction: 'Friction',
  drag: 'Drag',
  restitution: 'Bounciness',
  maxSpeed: 'Top speed',
  minShotSpeed: 'Minimum shot',
  flickGain: 'Flick gain',
  flickWindowMs: 'Flick window (ms)',
  spinMs: 'Spin time (ms)',
  summaryMs: 'Summary time (ms)',
  nearFoulFrac: 'Near foul line',
  farFoulFrac: 'Far foul line',
  zone3Frac: '3 zone depth',
  zone2Frac: '2 zone depth',
};

/** Keys worth a slider: { key, label, min, max, step }. */
export const TUNING_META = Object.keys(LABELS).map((key) => ({
  key,
  label: LABELS[key],
  min: RANGES[key][0],
  max: RANGES[key][1],
  step: RANGES[key][2],
}));

/**
 * Full tuning object from anything: unknown keys dropped, non-numbers replaced
 * by the default, numbers clamped to range.
 * @param {*} obj
 * @returns {typeof TUNING}
 */
export function sanitizeTuning(obj) {
  const src = obj && typeof obj === 'object' ? obj : {};
  const out = {};
  for (const key of Object.keys(TUNING)) {
    let v = src[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) v = TUNING[key];
    const [lo, hi] = RANGES[key];
    v = Math.min(hi, Math.max(lo, v));
    out[key] = v;
  }
  out.scene = src.scene === 1 ? 1 : 0; // a scene is one or the other: anything else is Classic
  return out;
}

/** The names of the views the player can pick: index 0 is `view3d` 0 (Overhead), index 1 is `view3d` 2 (First person, the long table). `view3d` 1 is no longer offered. */
export const VIEWS = ['Overhead', 'First person'];

/** The view number the player's choice `i` (0 or 1) is in storage and on the wire: 0 or 2. */
export const viewOfChoice = (i) => (i ? 2 : 0);
/** The row's choice for a `view3d`: 0 for Overhead, 1 for the long table (and for a stray 1). */
export const choiceOfView = (v) => (v ? 1 : 0);

/**
 * The long table (view3d 2). See docs/rec-room/CONTRACT-shuffle3d.md section 7.
 * The board is `k` times as long as the others (same width, same puck); a shot takes `b` times as long.
 * The camera is pinned in the picture by `nearV`, `farV`, `taper` and `nearWidth` (camera3d.js fits it);
 * the foul lines are placed in the picture and turned into lane y through the camera's map along the
 * centre line, so this file and the camera agree to the last bit.
 */
export const LONG = {
  k: 2.5, // the board's length, against the other views' board
  b: 1.3, // a shot lasts this many times as long (time scale of the physics)
  // The finger's track on the long table is foreshortened more along the table (and a little less across it)
  // than on the first-person table: these even it out, so the same finger movement on screen sends the puck
  // to the same share of the table and the same place across it as there (measured near the near foul line).
  flickY: 0.57,
  flickX: 1.1,
  nearV: 0.95, // the board's near end lands this far down the picture, as a fraction of its length 2H + G
  farV: 0.12, // the board's far end lands this far into the FAR iPad from its outer edge, as a fraction of H
  taper: 0.5, // the far end is this wide in the picture against the near end
  nearWidth: 0.88, // the near end is this wide in the picture, as a fraction of W
  foulV: 0.9, // the far foul line lands no nearer the seam than this, as a fraction of H on the far iPad
  nearFoul: 0.6, // the near foul line lands this share of the overhead view's distance past the seam (nearFoulFrac):
  // where the first-person view has it (0.25 H by default), so the finger has as long a run up
};

/**
 * The tuning a game plays with: on the long table the speeds, friction and drag are rescaled so a shot is
 * the same shot on a table `k` times as long that takes `b` times as long (positions along the table times
 * k, time times b: speeds times k / b, friction times k / b^2, drag divided by b). The table is not wider, so
 * a flick's sideways part is not stretched: `flickSide` scales it back (the flick's vx is multiplied by
 * flickGain * flickSide, so a shot drifts across the long table as far as across the short one). Every user
 * of the physics goes through this (the sim, the flick, the computer player), so the sliders keep meaning
 * what they say. Any other view: `t` itself. Never sanitize the result: it may lie outside the sliders' ranges.
 * @param {typeof TUNING} t a sanitized tuning
 */
export function playTuning(t) {
  if (!t || t.view3d !== 2) return t;
  const v = LONG.k / LONG.b;
  return {
    ...t,
    friction: (t.friction * LONG.k) / (LONG.b * LONG.b),
    drag: t.drag / LONG.b,
    stopSpeed: t.stopSpeed * v,
    maxSpeed: t.maxSpeed * v,
    minShotSpeed: t.minShotSpeed * v,
    flickGain: t.flickGain * v * LONG.flickY,
    flickSide: LONG.flickX / (LONG.k * LONG.flickY),
  };
}

/**
 * A saved tuning, before it is sanitized: one that still holds exactly the old defaults for friction and
 * drag (900 and 1.8) takes the new ones. Anything else is the person's own and is kept.
 * @param {*} obj
 */
export function migrateTuning(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  let out = obj;
  if (out.friction === 900 && out.drag === 1.8) out = { ...out, friction: TUNING.friction, drag: TUNING.drag };
  // The short first-person table is gone as a choice: a saved or received 1 is the long table (2).
  if (out.view3d === 1) out = { ...out, view3d: 2 };
  return out;
}

/** Width / height of the widest portrait iPad (4:3). */
const PORTRAIT_MAX = 0.75;

/**
 * Lane geometry in the lane frame (shooter at y = L, shooting toward y = 0).
 * @param {{W:number,H:number,G:number}} cfg
 * @param {typeof TUNING} tuning
 */
export function laneGeometry(cfg, tuning) {
  const t = tuning || TUNING;
  const { W, H, G } = cfg;
  const L = 2 * H + G;
  // The puck follows the width, but on a screen wider than a portrait iPad (4:3, so every
  // portrait iPad is unchanged) it follows the height instead. The scoring zones are fractions of
  // the height, and a puck sized from a landscape width is nearly as deep as a zone: almost every
  // puck would touch a line and score the lower value.
  const r = t.puckRFrac * Math.min(W, PORTRAIT_MAX * H);
  if (t.view3d === 2) return longGeometry(cfg, t, r);
  const x0 = t.gutterFrac * W;
  const x1 = W - x0;
  const y0 = t.endFrac * H;
  const y1 = L - t.nearEndFrac * H;
  const nearFoulY = H + G + t.nearFoulFrac * H;
  const farFoulY = H - t.farFoulFrac * H;
  const zone3Y = y0 + t.zone3Frac * H;
  const zone2Y = zone3Y + t.zone2Frac * H;
  return {
    W, H, G, L, r,
    x0, x1, y0, y1,
    nearFoulY, farFoulY,
    zone3Y, zone2Y,
    homeX: W / 2,
    homeY: y1 - 2 * r,
    holdMinX: x0 + r,
    holdMaxX: x1 - r,
    holdMaxY: y1 - r,
  };
}

/**
 * The long table's geometry. The world (the lane frame: the table, the sim, the flick) is `L` long; the
 * picture (the two screens) is still `PL` = 2H + G long, and the camera maps one onto the other. The board
 * is LONG.k times as long as the other views' board; the gutters at its ends are as deep as theirs; the 3 and
 * 2 zones keep their share of the board (k times as deep). The foul lines are placed in the PICTURE: the far
 * one at LONG.foulV of H on the far iPad (or farther from the seam if the slider says so), the near one
 * LONG.nearFoul * nearFoulFrac of H past the seam (about where the first-person view has it). Rational
 * arithmetic only.
 */
function longGeometry(cfg, t, r) {
  const { W, H, G } = cfg;
  const PL = 2 * H + G;
  const x0 = t.gutterFrac * W;
  const x1 = W - x0;
  const y0 = t.endFrac * H;
  const Lb = LONG.k * (PL - t.nearEndFrac * H - y0);
  const y1 = y0 + Lb;
  const L = y1 + t.nearEndFrac * H;
  const yOfV = pictureToLaneY(cfg, Lb, y1);
  const farFoulY = yOfV(H * Math.min(LONG.foulV, 1 - t.farFoulFrac));
  const nearFoulY = yOfV(H + G + LONG.nearFoul * t.nearFoulFrac * H);
  const zone3Y = y0 + LONG.k * t.zone3Frac * H;
  const zone2Y = zone3Y + LONG.k * t.zone2Frac * H;
  return {
    W, H, G, L, r,
    x0, x1, y0, y1,
    nearFoulY, farFoulY,
    zone3Y, zone2Y,
    homeX: W / 2,
    homeY: y1 - 2 * r,
    holdMinX: x0 + r,
    holdMaxX: x1 - r,
    holdMaxY: y1 - r,
    long: true,
    PL,
  };
}

/**
 * The long table's camera along the board's centre line, as a map from picture v to lane y. The depth of a
 * point l from the near end is proportional to D + l (D fixed by the taper), so v = A + B / (D + l), pinned
 * at the near end (LONG.nearV of PL) and the far end (LONG.farV of H). camera3d.js fits its camera to the same
 * pins, so this is exactly its map.
 * @returns {(v: number) => number}
 */
export function pictureToLaneY(cfg, Lb, y1) {
  const { D, A, B } = longMap(cfg, Lb);
  return (v) => y1 - (B / (v - A) - D);
}

/** The constants of the long table's map along the centre line: v = A + B / (D + l). */
export function longMap(cfg, Lb) {
  const PL = 2 * cfg.H + cfg.G;
  const rho = LONG.taper;
  const D = (Lb * rho) / (1 - rho);
  const vN = LONG.nearV * PL;
  const vF = LONG.farV * cfg.H;
  const B = ((vN - vF) * D * (D + Lb)) / Lb;
  const A = vN - B / D;
  return { D, A, B, vN, vF, rho };
}
