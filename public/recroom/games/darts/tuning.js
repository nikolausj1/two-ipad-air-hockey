// Darts tuning: defaults, slider metadata, sanitising and geometry.
// Pure: no DOM, safe to import under plain node.
// See docs/rec-room/CONTRACT-darts.md sections 1 and 2.

/** Screen height the numbers were tuned on. */
export const REF_H = 1180;
/** Screen width that goes with it. One iPad always plays in this shape. */
export const REF_W = 820;

/** The three looks (chosen 2026-12-09). `tuning.look` is an index into this. */
export const LOOKS = ['Pub', 'Arcade', 'Cosmic'];

/** The two views of the table (round of 2026-12-17). Only the picture differs. The runner's `style` is an index into this. */
export const STYLES = ['Overhead', 'First person'];
/** What the menu calls the style row. */
export const STYLE_LABEL = 'View';

/** The two ways to throw. A device keeps its own choice; it is not part of the tuning. */
export const THROW_MODES = ['aim', 'flick'];

/** The three sets of house darts, by index: light, medium, heavy. */
export const SETS = [
  { name: 'Light', grams: 18 },
  { name: 'Medium', grams: 22 },
  { name: 'Heavy', grams: 26 },
];

/**
 * What set `i` does, as multipliers of the medium set: `sway` (how much the hand wanders while
 * aiming) and `speed` (how fast a flick it wants). A missing or out-of-range index is the medium
 * set, exactly 1 and 1.
 * @param {number} [i]
 * @param {object} [tuning]
 * @returns {{name:string,grams:number,sway:number,speed:number}}
 */
export function setSpec(i, tuning) {
  const t = tuning || TUNING;
  const k = Number.isInteger(i) && i >= 0 && i < SETS.length ? i : 1;
  const s = SETS[k];
  if (k === 0) return { name: s.name, grams: s.grams, sway: t.lightSway, speed: t.lightSpeed };
  if (k === 2) return { name: s.name, grams: s.grams, sway: t.heavySway, speed: t.heavySpeed };
  return { name: s.name, grams: s.grams, sway: 1, speed: 1 };
}

/** Default tuning values. Speeds are in reference px/s (H = REF_H). */
export const TUNING = {
  // --- sizes ---------------------------------------------------------------
  boardFrac: 0.94, // the whole board (to the outside of the number ring) / the screen's width
  faceFrac: 0.8, // outside of the double ring / outside of the number ring (a real board: 0.75)
  scoreFrac: 0.25, // height of the scoreboard across the far end / H
  ocheFrac: 0.16, // the throw line: this fraction of H from the seam, on the thrower's screen
  padFrac: 0.4, // half the aim mat's side / the screen's width
  ringFat: 2, // treble and double rings: this many times a real board's 8 mm
  bullFat: 1.6, // both bulls: this many times a real board's
  wireK: 0.005, // half the width of a wire / the face's radius (a dart this near a wire has hit it)
  bounceOuts: 0, // 1: a dart that hits a wire may fall out (off by default: the owner's wish, 2026-12-17)
  bounce: 0.15, // chance a dart that hits a wire falls out when bounceOuts is on (the rest are pushed into a bed)
  // --- the flick -----------------------------------------------------------
  flickGain: 1.0, // multiplies finger velocity
  flickWindowMs: 80, // how far back the release velocity looks
  maxSpeed: 5000, // cap on release speed, px/s
  minThrowSpeed: 450, // forward speed below which a release is not a throw, px/s
  sweetSpeed: 1900, // the flick a medium dart wants, px/s
  flightMs: 520, // a sweet throw's time in the air
  scatter: 0.012, // nobody is perfect: sigma of the landing / the face's radius
  // --- aim, then flick -----------------------------------------------------
  aimReach: 1.12, // the mat's edge aims this far out, in face radii (just past the doubles)
  aimLockSpeed: 450, // a finger faster than this is flicking, not aiming, px/s
  aimSettleMs: 70, // how quickly the aim follows a slow finger
  sway: 0.035, // how far the hand wanders while aiming / the face's radius
  sweetBand: 0.22, // a flick within this share of the sweet speed lands on the ring
  aimStraight: 0.08, // sideways share of a flick that still counts as straight (0.08 is about 5 degrees)
  aimDrift: 1.2, // sideways miss of a crooked flick, face radii per unit of sideways share past that
  aimDrop: 1.4, // how far a soft flick drops, face radii per unit under the band
  aimRise: 0.8, // how far a hard flick sails, face radii per unit over the band
  // --- pure flick ----------------------------------------------------------
  flickThrow: 3.6, // sideways landing per unit of the flick's lean (vx / forward speed), face radii
  flickSpan: 0.4, // a flick this share over the sweet speed lands on the top wire (under: the bottom)
  flickStand: 0.5, // how much standing left or right on the mat moves the landing
  // --- house darts (multipliers of the medium set) ---------------------------
  lightSway: 1.3,
  lightSpeed: 0.9,
  heavySway: 0.75,
  heavySpeed: 1.12,
  // --- look ----------------------------------------------------------------
  look: 0, // index into LOOKS
};

/** Allowed range of every key: [min, max, slider step]. */
const RANGES = {
  boardFrac: [0.7, 0.98, 0.01],
  faceFrac: [0.7, 0.9, 0.01],
  scoreFrac: [0.18, 0.3, 0.01],
  ocheFrac: [0.08, 0.3, 0.01],
  padFrac: [0.25, 0.44, 0.01],
  ringFat: [1, 3, 0.05],
  bullFat: [1, 3, 0.05],
  wireK: [0, 0.012, 0.0005],
  bounceOuts: [0, 1, 1],
  bounce: [0, 1, 0.01],
  flickGain: [0.1, 3, 0.02],
  flickWindowMs: [20, 250, 5],
  maxSpeed: [1500, 9000, 50],
  minThrowSpeed: [100, 2000, 10],
  sweetSpeed: [600, 5000, 25],
  flightMs: [250, 1200, 10],
  scatter: [0, 0.1, 0.001],
  aimReach: [0.9, 1.4, 0.01],
  aimLockSpeed: [100, 2000, 10],
  aimSettleMs: [10, 300, 5],
  sway: [0, 0.15, 0.001],
  sweetBand: [0.05, 0.6, 0.01],
  aimStraight: [0, 0.2, 0.005],
  aimDrift: [0, 5, 0.05],
  aimDrop: [0, 4, 0.05],
  aimRise: [0, 4, 0.05],
  flickThrow: [1, 8, 0.1],
  flickSpan: [0.15, 1, 0.01],
  flickStand: [0, 1.2, 0.05],
  lightSway: [0.5, 2.5, 0.05],
  lightSpeed: [0.5, 1.5, 0.01],
  heavySway: [0.2, 1.5, 0.05],
  heavySpeed: [0.6, 1.8, 0.01],
  look: [0, LOOKS.length - 1, 1],
};

/** Keys kept whole numbers. */
const WHOLE = ['look', 'bounceOuts'];

const LABELS = {
  flickGain: 'Flick gain',
  sweetSpeed: 'Sweet flick speed',
  sweetBand: 'Aim: sweet band (wider is kinder)',
  minThrowSpeed: 'Minimum throw',
  maxSpeed: 'Top speed',
  flickWindowMs: 'Flick window (ms)',
  sway: 'Aim: hand sway',
  aimDrift: 'Aim: crooked flick drifts',
  aimStraight: 'Aim: straight zone',
  aimDrop: 'Aim: soft flick drops',
  aimRise: 'Aim: hard flick sails',
  aimReach: 'Aim: mat reach',
  aimLockSpeed: 'Aim: finger speed that locks the aim',
  aimSettleMs: 'Aim: follow time (ms)',
  flickThrow: 'Pure flick: steer',
  flickSpan: 'Pure flick: speed for the top wire',
  flickStand: 'Pure flick: where you stand',
  scatter: 'Scatter',
  flightMs: 'Time in the air (ms)',
  ringFat: 'Treble and double width (1 is a real board)',
  bullFat: 'Bull size (1 is a real board)',
  bounceOuts: 'Bounce-outs (0 off, 1 on)',
  bounce: 'Bounce-out chance off a wire (when on)',
  wireK: 'Wire width',
  lightSway: 'Light darts: sway (medium is 1)',
  lightSpeed: 'Light darts: flick speed (medium is 1)',
  heavySway: 'Heavy darts: sway (medium is 1)',
  heavySpeed: 'Heavy darts: flick speed (medium is 1)',
  boardFrac: 'Board size',
  ocheFrac: 'Throw line',
  padFrac: 'Aim mat size',
};

/** Keys worth a slider: { key, label, min, max, step }. `look` has its own menu row. */
export const TUNING_META = Object.keys(LABELS).map((key) => ({
  key,
  label: LABELS[key],
  min: RANGES[key][0],
  max: RANGES[key][1],
  step: RANGES[key][2],
}));

/**
 * The chance a dart on a wire falls out: `bounce` when bounce-outs are on, else 0. Every place that
 * needs the chance reads it here.
 * @param {object} [t] a tuning
 * @returns {number}
 */
export function bounceChance(t) {
  const x = t || TUNING;
  return x.bounceOuts ? Number(x.bounce) || 0 : 0;
}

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
    out[key] = WHOLE.includes(key) ? Math.round(v) : v;
  }
  return out;
}

// A real board, in mm from the centre. The face is everything inside the outer double wire.
const MM = { face: 170, treble: 103, ring: 8, bull: 6.35, outer: 15.9 };

/**
 * The table in the lane frame: the thrower stands at y = L and throws toward y = 0.
 *
 * Far screen, from the far end: the scoreboard across the top, then the board, centred in what
 * is left, upright for the thrower (the 20 toward -y). Thrower's screen: a strip of floor past
 * the seam, the throw line (the oche), then the aim mat, with the dart holder to its right and
 * the three sets of house darts to its left.
 *
 * @param {{W:number,H:number,G:number}} cfg
 * @param {typeof TUNING} [tuning]
 */
export function dartsGeometry(cfg, tuning) {
  const t = tuning || TUNING;
  const { W, H, G } = cfg;
  const L = 2 * H + G;
  const s = H / REF_H;
  // Sizes follow the screen's width, but never more than a screen of the reference shape would
  // give: on a shorter screen the board would otherwise run into the scoreboard.
  const base = Math.min(W, (H * REF_W) / REF_H);
  const cx = W / 2;

  // Far screen.
  const scoreH = t.scoreFrac * H;
  const room = H - scoreH; // what the board hangs in
  const R = Math.min(0.5 * t.boardFrac * base, 0.5 * room - 0.012 * H);
  const Rd = R * t.faceFrac;
  const by = scoreH + room / 2;
  const u = Rd / MM.face; // world px per mm of board
  const half = (MM.ring * t.ringFat) / 2;
  const rings = {
    bull: MM.bull * t.bullFat * u,
    outer: MM.outer * t.bullFat * u,
    t0: (MM.treble - half) * u,
    t1: (MM.treble + half) * u,
    d0: (MM.face - 2 * half) * u,
    d1: Rd,
  };
  const pocket = Math.max(0, cx - R); // what is left of the screen beside the board at its widest
  const hudFar = { x: W - Math.max(0.085 * base, pocket / 2 + 0.07 * base), y: scoreH + 0.075 * H };

  // Thrower's screen.
  const top = H + G;
  const ocheY = top + t.ocheFrac * H;
  const zone = L - ocheY; // the floor the thrower has
  const padHalf = Math.min(t.padFrac * base, 0.36 * zone);
  const pad = { cx, cy: ocheY + Math.min(0.1 * H, 0.12 * zone) + padHalf, half: padHalf };
  const aimGain = (t.aimReach * Rd) / padHalf;
  const side = Math.max(0.04 * base, (W - 2 * padHalf) / 4); // middle of the strip either side of the mat
  const step = 0.085 * base;
  const holder = { x: W - side, y: pad.cy - step, step };
  const chipR = Math.min(0.048 * base, 0.9 * side);
  const chips = [0, 1, 2].map((i) => ({ x: side, y: pad.cy + (i - 1) * 2.5 * chipR, r: chipR }));
  const hudNear = { x: 0.2 * base + (W - base) / 2, y: top + (ocheY - top) / 2 };

  return {
    W, H, G, L, s, base, cx,
    // the board
    bx: cx, by, R, Rd, rings,
    wireW: t.wireK * Rd,
    scorer: { x: 0, y: 0, w: W, h: scoreH },
    wall: { x0: 0.03 * W, y0: 0.3 * scoreH, x1: 0.97 * W, y1: H - 0.02 * H },
    floorY: Math.min(H - 0.015 * H, by + R + 0.5 * (H - by - R)),
    hudFar,
    // the thrower's end
    ocheY, pad, aimGain, holder, chips, hudNear,
    // what flick.js reads (CONTRACT.md section 6)
    nearFoulY: ocheY,
    holdMinX: 0.02 * W,
    holdMaxX: 0.98 * W,
    holdMaxY: L - 0.012 * H,
    homeX: cx,
    homeY: pad.cy,
  };
}
