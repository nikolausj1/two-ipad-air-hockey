// Bowling tuning: defaults, slider metadata, sanitising and geometry.
// Pure: no DOM, safe to import under plain node.
// See docs/rec-room/CONTRACT-bowling.md sections 1 and 2.

/** Screen height the physics numbers were tuned on. */
export const REF_H = 1180;
/** Screen width that goes with it. One iPad always plays in this shape. */
export const REF_W = 820;

/** The three looks the user asked to compare (2026-12-07). `tuning.look` is an index into this. */
export const LOOKS = ['Fifties', 'Seventies', 'Cosmic'];

/** How many house balls sit on the return rack, one per colour. */
export const BALL_COLORS = 6;

/** Default tuning values. Speeds and accelerations are in reference px (H = REF_H). */
export const TUNING = {
  // --- sizes ---------------------------------------------------------------
  laneFrac: 0.484, // lane width / W. With the two gutters this is about two thirds of the screen.
  gutterFrac: 0.108, // width of each gutter / W
  ballK: 0.1025, // ball radius / lane width (a real ball on a real lane)
  pinK: 0.057, // pin belly radius / lane width
  pinBaseK: 0.027, // pin base radius / lane width
  pinSpaceK: 0.289, // distance between neighbouring pin spots / lane width
  pinHK: 0.361, // pin height / lane width
  maskFrac: 0.12, // depth of the masking unit (the scorer) at the far end / H
  deckFrac: 0.175, // back edge of the pin deck, from the far end / H. The pit is between the mask and this.
  deckTailK: 0.075, // back edge of the deck to the back row of pins / lane width
  nearFoulFrac: 0.42, // foul line: this fraction of H from the seam, on the bowler's screen
  viewTilt: 0.55, // how far up the screen a unit of height is drawn (pins lean away from the bowler)
  // --- ball ----------------------------------------------------------------
  laneFriction: 40, // the ball slowing on the lane, px/s^2
  hookAccel: 1900, // sideways pull of a full-spin ball on the dry back end, px/s^2
  hookDecay: 1.2, // how fast spin is used up at full grip, 1/s
  hookEarly: 0.05, // grip on the oiled front of the lane, as a share of the back end's
  gutterDrag: 0.3, // linear drag on a ball in the gutter, 1/s
  ballMass: 6.5, // ball mass / pin mass (tuned by the sim's sweeps: the pocket strikes about one time in three)
  // --- pins ----------------------------------------------------------------
  pinRest: 0.92, // ball against pin
  pinPinRest: 0.92, // pin against pin
  wallRest: 0.45, // pin or ball against a kickback or the pit cushion
  pinSlide: 500, // a standing pin sliding on the deck, px/s^2
  downSlide: 450, // a fallen pin sliding on the deck, px/s^2
  yawDamp: 3, // a fallen pin's turning dying away, 1/s
  tipLean: 0.19, // lean (sine of the angle) past which a pin goes over
  wobbleHz: 3.2, // a rocked pin's wobble
  wobbleDamp: 2.5, // and how fast it dies away, 1/s
  fallRate: 40, // how hard a pin past the tipping point accelerates over, 1/s^2
  topLag: 1.0, // how much a kick to the base leaves the top behind
  stopSpeed: 6, // below this a pin or ball is at rest, px/s
  // --- throw ---------------------------------------------------------------
  maxSpeed: 3000, // cap on release speed, px/s
  minShotSpeed: 550, // forward speed below which a release is not a throw, px/s
  flickGain: 1.0, // multiplies finger velocity
  flickWindowMs: 80, // how far back the release velocity looks
  spinGain: 2.2, // multiplies the finger's change of direction to give spin
  spinDead: 0.05, // a change of direction smaller than this is a straight ball
  foulOn: 1, // 1: a finger over the foul line is a foul. 0: the line only releases the ball.
  // --- look ----------------------------------------------------------------
  look: 0, // index into LOOKS
};

/** Allowed range of every key: [min, max, slider step]. */
const RANGES = {
  laneFrac: [0.36, 0.6, 0.004],
  gutterFrac: [0.08, 0.14, 0.002],
  ballK: [0.07, 0.13, 0.0005],
  pinK: [0.04, 0.075, 0.001],
  pinBaseK: [0.018, 0.04, 0.001],
  pinSpaceK: [0.24, 0.32, 0.001],
  pinHK: [0.25, 0.45, 0.001],
  maskFrac: [0.08, 0.16, 0.005],
  deckFrac: [0.14, 0.24, 0.005],
  deckTailK: [0.04, 0.15, 0.005],
  nearFoulFrac: [0.25, 0.7, 0.01],
  viewTilt: [0, 0.9, 0.01],
  laneFriction: [0, 400, 5],
  hookAccel: [0, 6000, 50],
  hookDecay: [0, 6, 0.05],
  hookEarly: [0, 1, 0.01],
  gutterDrag: [0, 3, 0.05],
  ballMass: [1.5, 8, 0.1],
  pinRest: [0, 1, 0.02],
  pinPinRest: [0, 1, 0.02],
  wallRest: [0, 1, 0.02],
  pinSlide: [100, 4000, 20],
  downSlide: [100, 4000, 20],
  yawDamp: [0, 12, 0.1],
  tipLean: [0.05, 0.5, 0.01],
  wobbleHz: [1, 8, 0.1],
  wobbleDamp: [0.2, 10, 0.1],
  fallRate: [5, 200, 1],
  topLag: [0, 3, 0.05],
  stopSpeed: [1, 50, 1],
  maxSpeed: [800, 9000, 50],
  minShotSpeed: [100, 2000, 10],
  flickGain: [0.1, 3, 0.02],
  flickWindowMs: [20, 250, 5],
  spinGain: [0, 8, 0.1],
  spinDead: [0, 0.3, 0.01],
  foulOn: [0, 1, 1],
  look: [0, LOOKS.length - 1, 1],
};

/** Keys kept whole numbers. */
const WHOLE = ['foulOn', 'look'];

const LABELS = {
  flickGain: 'Flick gain',
  maxSpeed: 'Top speed',
  minShotSpeed: 'Minimum throw',
  flickWindowMs: 'Flick window (ms)',
  spinGain: 'Hook from the finger',
  spinDead: 'Straight-ball zone',
  hookAccel: 'Hook strength',
  hookDecay: 'Hook fade',
  hookEarly: 'Grip on the oil',
  laneFriction: 'Lane friction',
  ballMass: 'Ball weight',
  pinRest: 'Ball to pin bounce',
  pinPinRest: 'Pin to pin bounce',
  wallRest: 'Kickback bounce',
  pinSlide: 'Standing pin grip',
  downSlide: 'Fallen pin grip',
  tipLean: 'Pin tipping point',
  wobbleHz: 'Pin wobble speed',
  wobbleDamp: 'Pin wobble fade',
  fallRate: 'Pin fall speed',
  topLag: 'Pin top lag',
  ballK: 'Ball size',
  pinK: 'Pin size',
  nearFoulFrac: 'Foul line',
  viewTilt: 'Pin lean (view)',
  foulOn: 'Foul line counts (0 off, 1 on)',
};

/** Keys worth a slider: { key, label, min, max, step }. `look` has its own menu button. */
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
    out[key] = WHOLE.includes(key) ? Math.round(v) : v;
  }
  return out;
}

const ROW = 0.8660254037844386; // sqrt(3) / 2: the pin triangle's row spacing over the pin spacing

/**
 * The lane in the lane frame: the bowler stands at y = L and rolls toward y = 0.
 *
 * Far screen, from the far end: the masking unit (the scorer is drawn on it), the pit, the pin
 * deck, then lane. Bowler's screen: lane down to the foul line, then the approach, with the ball
 * return rack to its right. The lane and its two gutters are centred; the strips either side of
 * the gutters are the capping, the return track (right) and the neighbouring lanes.
 *
 * Pins are numbered as on a real lane: 1 is the head pin (nearest the bowler), 7 is the back row's
 * left corner and 10 its right corner, as the bowler sees them (left is the smaller x).
 *
 * @param {{W:number,H:number,G:number}} cfg
 * @param {typeof TUNING} [tuning]
 */
export function bowlingGeometry(cfg, tuning) {
  const t = tuning || TUNING;
  const { W, H, G } = cfg;
  const L = 2 * H + G;
  const s = H / REF_H;
  // Sizes follow the screen's width, but never more than a screen of the reference shape would
  // give: on a shorter screen the pin triangle would otherwise run into the pit.
  const base = Math.min(W, (H * REF_W) / REF_H);
  const lw = t.laneFrac * base;
  const gw = t.gutterFrac * base;
  const cx = W / 2;
  const x0 = cx - lw / 2;
  const x1 = cx + lw / 2;
  const gx0 = x0 - gw;
  const gx1 = x1 + gw;

  const r = t.ballK * lw;
  const pr = t.pinK * lw;
  const pbr = t.pinBaseK * lw;
  const ph = t.pinHK * lw;
  const sp = t.pinSpaceK * lw;
  const rowGap = sp * ROW;

  // Far screen.
  const maskY = t.maskFrac * H;
  const deckY0 = t.deckFrac * H;
  const backY = deckY0 + t.deckTailK * lw;
  const headY = backY + 3 * rowGap;
  const sweepY = headY + 2.2 * pr + 0.35 * r; // where the sweep bar comes down, in front of the head pin

  const pins = [];
  let id = 1;
  for (let row = 0; row < 4; row++) {
    const y = headY - row * rowGap;
    for (let k = 0; k <= row; k++) pins.push({ id: id++, x: cx + (k - row / 2) * sp, y });
  }

  // Bowler's screen.
  const foulY = H + G + t.nearFoulFrac * H;
  const approach = L - foulY;
  const arrowsY = foulY - 0.3 * (foulY - headY);
  const dotsY = foulY - 0.1 * (foulY - headY);

  // Ball return: the track runs under the strip right of the right gutter and surfaces at the far
  // end of a rack beside the approach. Slot 0 is the nearest the bowler.
  const rackX = x1 + (W - x1) / 2;
  const step = 2.1 * r;
  const rackY1 = L - Math.max(1.3 * r, 0.07 * H);
  const rackSlots = [];
  for (let i = 0; i < BALL_COLORS; i++) rackSlots.push({ x: rackX, y: rackY1 - i * step });
  const ret = { x: rackX, y0: rackY1 - BALL_COLORS * step, y1: rackY1, step, trackX: gx1 + (W - gx1) / 2 };

  return {
    W, H, G, L, s,
    // lane and gutters
    lw, gw, cx, x0, x1, gx0, gx1,
    // sizes
    r, pr, pbr, ph, sp, rowGap,
    // far end
    maskY, deckY0, backY, headY, sweepY, pins,
    scorer: { x: 0, y: 0, w: W, h: maskY },
    // bowler's end
    foulY, arrowsY, dotsY, approach,
    ret, rackSlots,
    // what flick.js reads (CONTRACT.md section 6)
    nearFoulY: foulY,
    holdMinX: x0 + r,
    holdMaxX: x1 - r,
    holdMaxY: L - 0.6 * r,
    homeX: cx,
    homeY: foulY + 0.55 * approach,
  };
}
