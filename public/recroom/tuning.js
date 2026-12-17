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
  friction: 900, // constant deceleration, px/s^2
  drag: 1.8, // linear drag, 1/s
  restitution: 0.9, // puck to puck
  stopSpeed: 6, // below this a puck is at rest, px/s
  maxSpeed: 6000, // cap on release speed, px/s
  minShotSpeed: 250, // forward speed below which a release is not a shot, px/s
  flickGain: 1.0, // multiplies finger velocity
  flickWindowMs: 80, // how far back the release velocity looks
  spinMs: 1000, // table spin duration
  summaryMs: 3500, // how long the round summary shows
  view3d: 0, // 0: the table from straight above; 1: first person, from the shooter's end (games/shuffleboard/view3d.js). One for both iPads.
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
  view3d: [0, 1, 1],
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
