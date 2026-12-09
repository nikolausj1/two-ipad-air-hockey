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

/** The house balls, by ball index (also the colour index): two of each weight, in pounds. */
export const BALLS = [{ lb: 8 }, { lb: 8 }, { lb: 12 }, { lb: 12 }, { lb: 16 }, { lb: 16 }];

/**
 * What ball `i` does, as multipliers of the 12 lb ball: `mass` (of tuning.ballMass, at the pins),
 * `speed` (of the throw: the thrower applies it, the sim does not) and `hook` (of tuning.hookAccel).
 * A missing or out-of-range index is the 12 lb ball, exactly 1, 1, 1.
 * @param {number} [i]
 * @param {object} [tuning]
 * @returns {{lb:number,mass:number,speed:number,hook:number}}
 */
export function ballSpec(i, tuning) {
  const t = tuning || TUNING;
  const lb = Number.isInteger(i) && i >= 0 && i < BALLS.length ? BALLS[i].lb : 12;
  if (lb === 8) return { lb, mass: t.lightMass, speed: t.lightSpeed, hook: t.lightHook };
  if (lb === 16) return { lb, mass: t.heavyMass, speed: t.heavySpeed, hook: t.heavyHook };
  return { lb: 12, mass: 1, speed: 1, hook: 1 };
}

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
  deckFrac: 0.235, // back edge of the pin deck, from the far end / H. The pit is between the mask and this.
  deckTailK: 0.075, // back edge of the deck to the back row of pins / lane width
  nearFoulFrac: 0.42, // foul line: this fraction of H from the seam, on the bowler's screen
  viewTilt: 0.9, // how far up the screen a unit of height is drawn: 0 is straight down, 1 is the bowler's eye
  deckDepth: 0.62, // flat lane only: the pin deck's depth as drawn / as played (under 1 the rows close up)
  // The far screen in perspective (the user's choice of 2026-12-08, concept B): the lane runs away
  // into the second iPad. The bowler's screen stays flat, and the game underneath stays top-down.
  perspTaper: 0.62, // the lane's width at the back row of pins / its width at the seam. 1 is the flat lane.
  perspStretch: 1.3, // how much the lane is drawn out just past the seam (1 is a true camera; more lifts the pins up the screen)
  nearLean: 0.12, // perspective only: how much wider the lane is drawn at the foul line than at the seam (0 is the flat bowler's screen)
  scoreFrac: 0.17, // perspective only: height of the scoreboard across the top of the far screen / H
  pinHero: 1.1, // perspective only: pins drawn this much larger than true, so the hit reads at a distance
  // --- ball ----------------------------------------------------------------
  laneFriction: 40, // the ball slowing on the lane, px/s^2
  hookAccel: 2100, // sideways pull of a full-spin ball on the dry back end, px/s^2
  hookDecay: 1.2, // how fast spin is used up at full grip, 1/s
  hookEarly: 0.05, // grip on the oiled front of the lane, as a share of the back end's
  gutterDrag: 0.3, // linear drag on a ball in the gutter, 1/s
  ballMass: 6.5, // ball mass / pin mass (tuned by the sim's sweeps: the pocket strikes about one time in three)
  // House balls (CONTRACT-bowling.md 17.1): multipliers of what the 12 lb ball does.
  lightMass: 0.72, // 8 lb: ball weight / the 12 lb ball's (carries less, deflects)
  lightSpeed: 1.12, // 8 lb: how much faster it is thrown (the thrower applies this)
  lightHook: 1.25, // 8 lb: hook strength / the 12 lb ball's
  heavyMass: 1.6, // 16 lb: ball weight (tuned by the sweeps: a pocket hit strikes about one time in two, the 12 lb ball two in five)
  heavySpeed: 0.95, // 16 lb: how fast it is thrown
  heavyHook: 0.8, // 16 lb: hook strength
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
  viewTilt: [0, 1.1, 0.01],
  deckDepth: [0.4, 1, 0.01],
  perspTaper: [0.4, 1, 0.01],
  perspStretch: [1, 1.6, 0.01],
  nearLean: [0, 0.25, 0.01],
  scoreFrac: [0.12, 0.3, 0.01],
  pinHero: [1, 1.4, 0.01],
  laneFriction: [0, 400, 5],
  hookAccel: [0, 6000, 50],
  hookDecay: [0, 6, 0.05],
  hookEarly: [0, 1, 0.01],
  gutterDrag: [0, 3, 0.05],
  ballMass: [1.5, 8, 0.1],
  lightMass: [0.3, 1.2, 0.01],
  lightSpeed: [0.6, 1.6, 0.01],
  lightHook: [0.3, 2.5, 0.01],
  heavyMass: [0.8, 2.5, 0.01],
  heavySpeed: [0.5, 1.4, 0.01],
  heavyHook: [0.2, 1.5, 0.01],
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
  lightMass: '8 lb ball: weight (12 lb is 1)',
  lightSpeed: '8 lb ball: throw speed (12 lb is 1)',
  lightHook: '8 lb ball: hook (12 lb is 1)',
  heavyMass: '16 lb ball: weight (12 lb is 1)',
  heavySpeed: '16 lb ball: throw speed (12 lb is 1)',
  heavyHook: '16 lb ball: hook (12 lb is 1)',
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
  perspTaper: 'Lane taper at the pins (1 is flat)',
  perspStretch: 'Lane stretch past the seam',
  nearLean: 'Near lane lean (0 is flat)',
  scoreFrac: 'Scoreboard height',
  pinHero: 'Pin size boost',
  viewTilt: 'Flat lane: pin height',
  deckDepth: 'Flat lane: pin deck depth',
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

/** Is the far screen drawn in perspective? At a taper of 1 the lane is the flat one. */
export function perspOn(tuning) {
  return Number(tuning && tuning.perspTaper) < 0.995;
}

/**
 * The bowler's screen leans toward the bowler: a point of the lane at (x, y) is drawn at
 * cx + (x - cx) * nearScale(geo, tuning, y), with y where it is. The scale is 1 from the seam
 * up the lane, grows in a straight line to 1 + nearLean at the foul line, and holds that across
 * the approach, so a ball in the hand stays under the finger. The view draws with it and the
 * runner turns touches back with it: one rule for both.
 */
export function nearScale(geo, tuning, y) {
  if (!perspOn(tuning)) return 1;
  const lean = Number(tuning.nearLean) || 0;
  if (lean <= 0 || y <= geo.H) return 1;
  if (y >= geo.foulY) return 1 + lean;
  return 1 + (lean * (y - geo.H)) / (geo.foulY - geo.H);
}
