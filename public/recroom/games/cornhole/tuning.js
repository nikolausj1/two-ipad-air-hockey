// Cornhole: the world's fixed sizes, the numbers the Tuning panel can change, and the
// bag styles. Pure: no DOM, runs under plain node. Written by the lead.
// See docs/rec-room/CONTRACT-cornhole.md sections 1 and 2.

/** The reference screen (CSS px, portrait): what one iPad's picture is shaped like. */
export const REF_W = 820;
export const REF_H = 1180;

/**
 * The yard, in metres. x: to the thrower's right. y: forward, from the foul line toward the
 * board. z: up from the grass. The thrower stands behind y = 0 and throws toward +y.
 * Distances are squeezed (PRD decision 4): the board is real size, the throw is short.
 * These never change during play and are not in the Tuning panel: both iPads must agree.
 */
export const WORLD = {
  boardW: 0.61, // across (24 in)
  boardLen: 1.2, // front edge to back edge, measured along the ground (48 in board, tilted)
  boardFrontY: 0.55, // the front edge is this far past the foul line
  boardFrontZ: 0.1, // top surface at the front edge (4 in)
  boardBackZ: 0.3, // top surface at the back edge (12 in)
  boardThick: 0.018, // the deck; under it the board is hollow (bags that drop in land on the grass)
  holeFromBack: 0.23, // hole centre, back from the back edge along the ground (9 in)
  bagSide: 0.15, // a bag is about 6 in square
  bagN: 4, // particles per side of a bag (bagN * bagN in all)
  handZ: 0.22, // a held bag hovers this high
  holdMinY: -0.62, // where a held bag may be carried: behind the foul line (less where the picture ends sooner)...
  holdMaxY: 0.1, // ...and a little over it (letting go past y = 0 is a foul)
  holdMaxX: 0.42,
  rackY: -0.42, // the thrower's waiting bags lie in a row here (nearer where the picture ends sooner)
  bagsEach: 4,
};

export const TUNING = {
  // The flick (throw.js)
  flickGain: 1.0, // multiplies the finger's speed
  flickWindowMs: 80, // how far back the release velocity looks (flick.js)
  minShotSpeed: 0.45, // screen heights per second: slower than this is a set-down, not a throw
  powerSpeed: 2.6, // a flick of this many screen heights per second throws the bag `powerRange` metres
  powerRange: 1.45, // ...which is about the middle of the board
  powerCurve: 1.4, // range grows as (finger speed) to this power: 2 is a real arm, 1 is the gentlest
  maxRange: 3.2, // no flick throws farther than this (metres)
  loftDeg: 42, // the angle the bag leaves the hand at
  aimGain: 1.0, // how much a sideways flick turns the throw
  soloFlick: 1, // one iPad: the same finger speed throws this much of what it does on two (under 1 asks for a faster flick, and there is little room before the foul line)
  spinGain: 2.2, // finger curve to spin (as bowling)
  spinDead: 0.05,
  spinRate: 9, // rad/s of flat spin at full spin
  tumbleRate: 10, // rad/s of end-over-end tumble with no spin at all (near 6.5 or 13 the bag lands flat again: a half or a whole turn)
  foulOn: 1, // 1: letting go past the foul line is a foul

  // The bag and the board (sim.js)
  gravity: 6.5, // m/s^2: lower than the real thing so the short throw still hangs in the air
  boardFriction: 0.34, // bag on the painted deck
  bagFriction: 0.55, // bag on bag
  grassFriction: 1.3, // bag on grass: it stops almost where it lands
  spinEffect: 1.0, // how much a flat spin calms the landing (0: spin does nothing)
  slopePull: 1.0, // multiplies the pull down the board's slope
  bounce: 0.12, // how much of a hard landing comes back
  bagStiff: 0.75, // 0 limp .. 1 stiff: how well a bag holds its square
  holeR: 0.095, // the hole's radius, metres (a real one is 0.076: this is the friendly board)
  windMax: 0.5, // the strongest breeze, m/s^2 sideways on a bag in the air (0.5 drifts a full throw about 15 cm: half the board's half-width)

  // The picture (camera.js). Two iPads: fractions of one screen's height.
  duoPitchDeg: 55, // how far the camera looks down from level
  duoDist: 2.5, // metres from the camera to the foul line along its view: smaller is a wider, deeper picture
  duoFoulFrac: 0.22, // the foul line is this far down the thrower's iPad from the seam (was 0.3: with the board pushed out, a nearer line keeps the board's back edge and some ground behind it on the far iPad)
  duoFrontFrac: 0.16, // the board's front edge is this far up the far iPad from the seam (was 0.07: a little more room round the seam)
  // One iPad: fractions of the whole picture.
  soloPitchDeg: 40,
  soloDist: 1.7,
  soloFoulFrac: 0.8, // the foul line is this far down the picture
  soloFrontFrac: 0.5, // the board's front edge is this far down the picture
  // One iPad or phone, a screen taller than REF_W : REF_H (CONTRACT 38.2): the picture takes the
  // screen's own shape and these four replace the four above, fully at `soloTallAspect` (width
  // over height) and narrower, blended in by aspect between that and the reference shape. A phone
  // is 0.46. Below, a taller screen sees ground to about 5 m and the board is about 70% of the width.
  soloTallPitchDeg: 36,
  soloTallDist: 1.7,
  soloTallFoulFrac: 0.8, // more room under the line for the hand: a flick needs a run before it
  soloTallFrontFrac: 0.54,
  soloTallAspect: 0.46,
  // The flick on a tall screen (throw.js). Finger speed is in screen heights per second, and a
  // phone is twice as tall as it is wide, so a thumb's 260 px in 110 ms is 2.9 of them.
  soloTallSpeed: 1.5, // the same finger speed asks for this much more on a tall screen (1: as the reference)
  soloTallCurve: 0.65, // powerCurve on a tall screen (a flatter curve spreads the board over the thumb's span)

  // Turn flow (table.js)
  spinMs: 1000, // the table turn
  restMs: 350, // after the last bag rests, before the turn or the count
  countMs: 3200, // the round's count stays up this long
  maxFlightS: 7, // a bag that has not come to rest by now is frozen where it is

  // The view (CONTRACT-cornhole "As built: the Far view"): 0 Classic, 1 Far. One for both iPads,
  // carried in the tuning so the host's `cfg` brings it to the guest. Not a slider.
  view: 0,
};

/** The views a player can pick (the set-up screen's and the menu's View row). */
export const VIEWS = ['Classic', 'Far'];
export const VIEW_LABEL = 'View';

/**
 * The Far view: the board stands farther down the yard and a lower camera sees it with real depth.
 * These numbers replace the camera's and the yard's in Far; Classic never reads them. The throw's
 * length grows by the extra distance (`farShift`), so the same flick still lands mid-board.
 */
export const FAR = {
  boardFrontY: 2.8, // the board's front edge, metres past the foul line (Classic: WORLD.boardFrontY)
  // Two iPads: fractions of one screen's height, as the Classic numbers.
  duoPitchDeg: 28,
  duoDist: 1.9,
  duoFoulFrac: 0.5, // the foul line crosses the middle of the thrower's iPad
  duoFrontFrac: 0.3, // the board's front edge, this far up the far iPad from the seam
  // One iPad: fractions of the whole picture.
  soloPitchDeg: 26,
  soloDist: 1.6,
  soloFoulFrac: 0.82,
  soloFrontFrac: 0.3,
  soloTallPitchDeg: 26,
  soloTallDist: 1.6,
  soloTallFoulFrac: 0.82,
  soloTallFrontFrac: 0.34,
  // The throw and the landing (throw.js, sim.js): a longer, harder throw, tuned to land as Classic's.
  aimScale: 0.41, // a sideways slip turns the throw this much as in Classic (the longer throw carries it further)
  windScale: 0.28, // the breeze's push: a full throw drifts about the same share of the board
  loftAdd: 6, // degrees more loft: the longer throw comes down steeper, so it lands as softly as Classic's
  boardFriction: 1.1, // multiplies the deck's friction
  bounce: 1.0, // multiplies the bounce
  gravity: 1.0, // multiplies gravity
};

/** Is this tuning the Far view? */
export const isFar = (t) => !!t && t.view === 1;

/** How much farther the board is in this tuning's view than in Classic (metres; 0 in Classic). */
export const farShift = (t) => (isFar(t) ? FAR.boardFrontY - WORLD.boardFrontY : 0);

const LABELS = {
  flickGain: ['Flick gain', 0.4, 2.5, 0.05],
  powerRange: ['Throw length', 0.8, 2.4, 0.05],
  powerCurve: ['Throw curve', 1, 2, 0.05],
  loftDeg: ['Loft (degrees)', 20, 65, 1],
  aimGain: ['Aim gain', 0.3, 2, 0.05],
  soloFlick: ['One iPad flick', 0.3, 1.2, 0.05],
  spinGain: ['Spin from finger curve', 0, 5, 0.1],
  spinEffect: ['Spin effect', 0, 2, 0.05],
  tumbleRate: ['Tumble with no spin', 0, 16, 0.5],
  gravity: ['Gravity', 3, 12, 0.1],
  boardFriction: ['Board friction', 0.1, 0.9, 0.01],
  bagFriction: ['Bag-on-bag friction', 0.1, 1.2, 0.01],
  grassFriction: ['Grass friction', 0.4, 2.5, 0.05],
  slopePull: ['Slope pull', 0, 3, 0.05],
  bounce: ['Bounce', 0, 0.5, 0.01],
  bagStiff: ['Bag stiffness', 0.2, 1, 0.01],
  holeR: ['Hole size (radius, m)', 0.076, 0.12, 0.001],
  windMax: ['Wind strength', 0, 2, 0.05],
  duoPitchDeg: ['Two iPads: camera pitch', 40, 72, 1],
  duoDist: ['Two iPads: camera distance', 1.2, 8, 0.1],
  soloPitchDeg: ['One iPad: camera pitch', 28, 65, 1],
  soloDist: ['One iPad: camera distance', 1, 8, 0.1],
  foulOn: ['Foul line (0 off, 1 on)', 0, 1, 1],
};

/** One slider per key worth one: `{ key, label, min, max, step }`. */
export const TUNING_META = Object.keys(LABELS).map((key) => ({
  key,
  label: LABELS[key][0],
  min: LABELS[key][1],
  max: LABELS[key][2],
  step: LABELS[key][3],
}));

/** A full tuning object: unknown keys dropped, numbers clamped to their slider's range, defaults filled. */
export function sanitizeTuning(obj) {
  const out = { ...TUNING };
  if (!obj || typeof obj !== 'object') return out;
  for (const key of Object.keys(TUNING)) {
    const v = Number(obj[key]);
    if (!Number.isFinite(v)) continue;
    if (key === 'view') {
      out.view = v === 1 ? 1 : 0;
      continue;
    }
    const m = LABELS[key];
    out[key] = m ? Math.min(m[2], Math.max(m[1], v)) : v;
  }
  return out;
}

/**
 * The board and the yard in metres, from WORLD and the tuning. Everything the sim, the
 * view, the throw and the bot need to know about where things are.
 */
export function yardGeometry(tuning) {
  const t = tuning || TUNING;
  const w = WORLD;
  const rise = w.boardBackZ - w.boardFrontZ;
  const len = Math.sqrt(w.boardLen * w.boardLen + rise * rise); // along the deck
  const slope = rise / w.boardLen; // dz / dy on the deck
  const shift = farShift(t);
  const frontY = w.boardFrontY + shift;
  const holeY = frontY + w.boardLen - w.holeFromBack;
  return {
    view: isFar(t) ? 1 : 0,
    shift, // how much farther than Classic the board stands (0 in Classic): the scenes move what stands round it
    boardX0: -w.boardW / 2,
    boardX1: w.boardW / 2,
    boardY0: frontY,
    boardY1: frontY + w.boardLen,
    boardZ0: w.boardFrontZ,
    boardZ1: w.boardBackZ,
    boardThick: w.boardThick,
    slope,
    // The deck's unit normal (0, ny, nz) and the unit vector up the slope (0, ty, tz).
    ny: -rise / len,
    nz: w.boardLen / len,
    ty: w.boardLen / len,
    tz: rise / len,
    holeX: 0,
    holeY,
    holeZ: w.boardFrontZ + slope * (holeY - frontY),
    holeR: t.holeR,
    bagSide: w.bagSide,
    bagN: w.bagN,
    bagR: w.bagSide / w.bagN / 2, // a particle's radius: the particles of a flat bag just touch
    handZ: w.handZ,
    holdMaxY: w.holdMaxY,
    holdMaxX: w.holdMaxX,
    bagsEach: w.bagsEach,
  };
}

/** The deck's height at ground point (x, y); only meaningful over the board. */
export function deckZ(geo, y) {
  return geo.boardZ0 + geo.slope * (y - geo.boardY0);
}

/** The bag styles a player can pick: a cloth colour and a pattern. No brand marks. */
export const BAG_STYLES = [
  { id: 'red-plain', name: 'Barn red', colour: 'red', pattern: 'plain' },
  { id: 'blue-plain', name: 'Lake blue', colour: 'blue', pattern: 'plain' },
  { id: 'green-stripe', name: 'Green stripe', colour: 'green', pattern: 'stripe' },
  { id: 'mustard-check', name: 'Mustard check', colour: 'mustard', pattern: 'check' },
  { id: 'navy-star', name: 'Navy star', colour: 'navy', pattern: 'star' },
  { id: 'cream-ticking', name: 'Cream ticking', colour: 'cream', pattern: 'ticking' },
];
export const DEFAULT_STYLES = [0, 1]; // seat 0, seat 1 (indexes into BAG_STYLES)

/**
 * The bag choices in the Cosmic scene: the same six slots as BAG_STYLES (a player's chosen slot
 * still means a bag of their own, and the saved index is the same), with cosmic names and cloth.
 * `colour` is a theme.js CLOTH key, `pattern` one of the cosmic designs in bagmesh.js paintCloth.
 * Slots 0 and 1 are the two seats' defaults: orange and cyan, far apart.
 */
export const COSMIC_STYLES = [
  { id: 'cosmic-planet', name: 'Ringed planet', colour: 'uvOrange', pattern: 'planet', cosmic: true },
  { id: 'cosmic-galaxy', name: 'Spiral galaxy', colour: 'uvCyan', pattern: 'galaxy', cosmic: true },
  { id: 'cosmic-comet', name: 'Comet', colour: 'uvGreen', pattern: 'comet', cosmic: true },
  { id: 'cosmic-stars', name: 'Star field', colour: 'uvViolet', pattern: 'stars', cosmic: true },
  { id: 'cosmic-moon', name: 'Moon', colour: 'uvPink', pattern: 'moon', cosmic: true },
  { id: 'cosmic-grid', name: 'Neon grid', colour: 'uvYellow', pattern: 'grid', cosmic: true },
];

/** The scene whose bags are the cosmic set (LOOKS index). */
export const COSMIC_LOOK = 2;

/** The bag styles of scene `look`: the cosmic set in Cosmic, BAG_STYLES everywhere else. */
export function bagStyles(look) {
  return look === COSMIC_LOOK ? COSMIC_STYLES : BAG_STYLES;
}

/**
 * The scenes (CONTRACT-scenes.md): each is a place, the board's paint, the light and the ambience
 * together. The index is the scene; theme.js SCHEMES[i] is its paint and LOOK_PLACE[i] its place.
 */
export const LOOKS = ['Backyard', 'Beach', 'Cosmic'];
/** The place (theme.js PLACES id) each scene is played in. 'arcade' is the arcade room, lit by blacklight: the Cosmic scene. */
export const LOOK_PLACE = ['yard', 'beach', 'arcade'];

/** The scene a place used to mean (the shell passes `place` until it passes `look`): yard 0, beach 1, arcade 2. */
export function lookOfPlace(place) {
  const i = LOOK_PLACE.indexOf(place);
  return i < 0 ? 0 : i;
}

/**
 * The scene a game starts in. `o.look` (an integer in range) wins over everything; else `o.place`
 * (the old way) maps over; else the one saved on this device (`saved`, may be junk); else 0.
 */
export function startLook(o, saved) {
  if (o && Number.isInteger(o.look) && o.look >= 0 && o.look < LOOKS.length) return o.look;
  if (o && typeof o.place === 'string' && LOOK_PLACE.includes(o.place)) return lookOfPlace(o.place);
  const v = Number(saved);
  return Number.isInteger(v) && v >= 0 && v < LOOKS.length ? v : 0;
}
