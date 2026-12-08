// Alley roller tuning: defaults, slider metadata, sanitising and geometry.
// Pure: no DOM, safe to import under plain node.
// See docs/rec-room/CONTRACT-alley.md sections 1 and 2.

/** Screen height the physics numbers were tuned on. */
export const REF_H = 1180;
/** Screen width that goes with it: the shape the ring layout was drawn for. */
export const REF_W = 820;

/** Default tuning values. Speeds and accelerations are in reference px (H = REF_H). */
export const TUNING = {
  // --- sizes ---------------------------------------------------------------
  ballRFrac: 0.048, // ball radius / W
  railFrac: 0.16, // width of each side rail / W; the lane is what is left
  nearEndFrac: 0.03, // gap between the lane's near end and the lane rectangle / H
  nearFoulFrac: 0.55, // near foul line: this fraction of H from the seam, on the shooter's screen
  rampLipFrac: 0.03, // ramp lip: this fraction of H from the seam, on the shooter's screen
  rampLenFrac: 0.11, // ramp length / H
  rampHFrac: 0.125, // ramp height at the lip / H
  boardEdgeFrac: 0.02, // board near edge: this fraction of H from the seam, on the far screen
  boardSideFrac: 0.06, // gap between the board and the lane rectangle, each side / W
  glassFrac: 0.19, // depth of the score glass at the far end / H
  troughFrac: 0.025, // depth of the open trough along the board's near edge / H
  boardSlope: 0.19, // board rise per px toward the far end
  boardZ0Frac: 0, // height of the board's near edge / ramp height
  cupRatio: 2.3, // cup (30, 40, 50) ring radius / ball radius: a cup is a quarter of the board's width, as on the pictured machine. (It was cupK, 1.47: a new key, so an old saved value is not kept.)
  wallK: 1.7, // ring wall height / ball radius. The wall is drawn at this height and is solid to that height. (It was lipHK, 0.44, a low lip drawn taller than it was: a new key, so an old saved value is not kept.)
  // --- physics -------------------------------------------------------------
  gravity: 5600, // px/s^2
  rollFriction: 170, // rolling resistance on the lane, px/s^2
  rollDrag: 0.12, // linear drag on the lane, 1/s
  railRest: 0.6, // ball against a side rail
  boardRest: 0.16, // landing on the board: speed kept along the board's normal
  boardGrip: 0.3, // landing on the board: speed kept along the board
  lipRest: 0.12, // ball against the top of a ring lip, in the air
  wallRest: 0.3, // rolling ball against a ring wall or the board's sides
  netRest: 0.4, // ball against the nets
  ballRest: 0.8, // ball against ball
  boardFriction: 80, // rolling resistance on the board, px/s^2
  boardDrag: 0.6, // linear drag on the board, 1/s
  stopSpeed: 8, // below this a ball on the flat lane is at rest, px/s
  // --- flick ---------------------------------------------------------------
  maxSpeed: 3200, // cap on release speed, px/s
  minShotSpeed: 400, // forward speed below which a release is not a roll, px/s
  flickGain: 1.0, // multiplies finger velocity
  flickWindowMs: 80, // how far back the release velocity looks
  // --- arcade touches --------------------------------------------------------
  ticketPoints: 30, // one ticket for this many points
};

/** Allowed range of every key: [min, max, slider step]. */
const RANGES = {
  ballRFrac: [0.03, 0.07, 0.001],
  railFrac: [0.08, 0.24, 0.005],
  nearEndFrac: [0, 0.1, 0.005],
  nearFoulFrac: [0.3, 0.85, 0.01],
  rampLipFrac: [0.01, 0.1, 0.005],
  rampLenFrac: [0.05, 0.35, 0.005],
  rampHFrac: [0.01, 0.2, 0.001],
  boardEdgeFrac: [0, 0.1, 0.005],
  boardSideFrac: [0, 0.15, 0.005],
  glassFrac: [0.1, 0.3, 0.005],
  troughFrac: [0.02, 0.1, 0.005],
  boardSlope: [0.02, 0.6, 0.01],
  boardZ0Frac: [0, 1, 0.05],
  cupRatio: [1.3, 2.6, 0.01],
  wallK: [0.3, 2.2, 0.02],
  gravity: [300, 12000, 50],
  rollFriction: [0, 1500, 10],
  rollDrag: [0, 3, 0.01],
  railRest: [0, 1, 0.02],
  boardRest: [0, 1, 0.02],
  boardGrip: [0, 1, 0.02],
  lipRest: [0, 1, 0.02],
  wallRest: [0, 1, 0.02],
  netRest: [0, 1, 0.01],
  ballRest: [0, 1, 0.02],
  boardFriction: [0, 3000, 10],
  boardDrag: [0, 6, 0.05],
  stopSpeed: [1, 50, 1],
  maxSpeed: [500, 12000, 50],
  minShotSpeed: [0, 2000, 10],
  flickGain: [0.1, 3, 0.02],
  flickWindowMs: [20, 250, 5],
  ticketPoints: [10, 100, 10],
};

const LABELS = {
  flickGain: 'Flick gain',
  maxSpeed: 'Top speed',
  minShotSpeed: 'Minimum roll',
  flickWindowMs: 'Flick window (ms)',
  gravity: 'Gravity',
  rollFriction: 'Lane friction',
  rollDrag: 'Lane drag',
  rampHFrac: 'Ramp height',
  rampLenFrac: 'Ramp length',
  boardSlope: 'Board slope',
  boardRest: 'Board bounce',
  boardGrip: 'Board grip',
  lipRest: 'Lip bounce',
  wallRest: 'Ring wall bounce',
  netRest: 'Net bounce',
  ballRest: 'Ball to ball bounce',
  railRest: 'Rail bounce',
  boardFriction: 'Board friction',
  boardDrag: 'Board drag',
  ballRFrac: 'Ball size',
  cupRatio: 'Cup size',
  wallK: 'Ring wall height',
  nearFoulFrac: 'Foul line',
  ticketPoints: 'Points per ticket',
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
    out[key] = Math.min(hi, Math.max(lo, v));
  }
  return out;
}

/**
 * The machine in the lane frame: the roller stands at y = L and rolls toward
 * y = 0. Heights (z) are px above the flat lane surface.
 *
 * The rings (CONTRACT-alley 28): r10 is a horseshoe whose arc spans the board
 * and whose arms are the board's sides, so every ball past its front wall is
 * inside it. r20 stands inside it and holds the 30 and 40 cups; the 50 cup
 * stands just above r20, the two 100 cups in the top corners. Cup and hole
 * sizes come from the ball radius. The 100 cups are small (CUP100_K), the
 * others a quarter of the board's width at the default sizes.
 *
 * @param {{W:number,H:number,G:number}} cfg
 * @param {typeof TUNING} [tuning]
 */
const CUP100_K = 1.47; // a 100 cup's ring radius / ball radius: only a little wider than a ball

export function alleyGeometry(cfg, tuning) {
  const t = tuning || TUNING;
  const { W, H, G } = cfg;
  const L = 2 * H + G;
  const s = H / REF_H;
  // The ball, and so the rings, follow the screen's width, but never more than a screen
  // of the reference shape would give: on a shorter screen (a browser tab, landscape)
  // the ring stack would otherwise run off the far end of the board.
  const r = t.ballRFrac * Math.min(W, (H * REF_W) / REF_H);

  // Lane and approach (the shooter's screen).
  const x0 = t.railFrac * W;
  const x1 = W - x0;
  const y1 = L - t.nearEndFrac * H;
  const nearFoulY = H + G + t.nearFoulFrac * H;
  const lipY = H + G + t.rampLipFrac * H;
  const rampBaseY = lipY + t.rampLenFrac * H;
  const rampH = t.rampHFrac * H;
  const rampSlope = rampH / (rampBaseY - lipY);

  // Ball return: a slot in the right rail holding the waiting balls, nearest ball first.
  const chuteX = x1 + (W - x1) / 2;
  const chuteY1 = y1 - 0.5 * r;
  const chute = { x: chuteX, y1: chuteY1, y0: chuteY1 - 18.6 * r, w: 2.3 * r, step: 2.05 * r };

  // Coin slot, the dime's resting place and the lever, down the left rail at the roller's end.
  // The lever's knob travels from y0 (at rest) to y1 (pulled all the way toward the roller).
  const railX = x0 / 2;
  const slot = { x: railX, y: y1 - 0.34 * H, w: 0.22 * r, h: 1.3 * r };
  const coin = { x: railX, y: slot.y + 2.1 * r, r: 0.6 * r };
  const lever = { x: railX, y0: y1 - 0.2 * H, y1: y1 - 0.045 * H, r: 0.72 * r };

  // Board (the far screen).
  const bx0 = t.boardSideFrac * W;
  const bx1 = W - bx0;
  const boardY1 = H - t.boardEdgeFrac * H;
  const boardY0 = t.glassFrac * H;
  const troughY = boardY1 - t.troughFrac * H;
  const boardZ0 = t.boardZ0Frac * rampH;
  const lipH = t.wallK * r;
  const lipT = 0.12 * r;
  const cx = W / 2;

  // Radii.
  const cupR = t.cupRatio * r;
  const cup100R = CUP100_K * r;
  const hole10R = 1.3 * r;
  const hole20R = 1.15 * r;
  const cupHoleR = cupR - lipT;
  const cup100HoleR = cup100R - lipT;
  const gapHole = lipT / 2 + 0.1 * r;
  const tight = 0.15 * r; // cups stand this close to each other and to the ring wall: no ball passes
  // The horseshoe: its arc runs from one side of the board to the other, the sides are its arms.
  const RU = (bx1 - bx0) / 2;
  // The second ring holds, up its middle, the 20 hole, the 30 cup and the 40 cup.
  const R20 = (gapHole + 2 * hole20R + 3 * tight + 4 * cupR) / 2;

  // Centres, measured up the board from its near edge (u), then turned into y.
  const uU = t.troughFrac * H + 0.5 * r + RU;
  const uHole10 = uU - RU + gapHole + hole10R;
  const u20 = uHole10 + hole10R + tight + R20;
  const uHole20 = u20 - R20 + gapHole + hole20R;
  const u30 = uHole20 + hole20R + tight + cupR;
  const u40 = u30 + 2 * cupR + tight;
  const u50 = u20 + R20 + tight + cupR;
  const uTop = boardY1 - boardY0;
  const u100 = uTop - cup100R - 0.4 * r;
  const x100 = cup100R + 0.45 * r;
  const Y = (u) => boardY1 - u;

  const rings = [
    { id: 'r10', value: 10, shoe: true, cx, cy: Y(uU), R: RU, hole: { x: cx, y: Y(uHole10), R: hole10R } },
    { id: 'r20', value: 20, cx, cy: Y(u20), R: R20, hole: { x: cx, y: Y(uHole20), R: hole20R } },
    { id: 'c30', value: 30, cx, cy: Y(u30), R: cupR, hole: { x: cx, y: Y(u30), R: cupHoleR } },
    { id: 'c40', value: 40, cx, cy: Y(u40), R: cupR, hole: { x: cx, y: Y(u40), R: cupHoleR } },
    { id: 'c50', value: 50, cx, cy: Y(u50), R: cupR, hole: { x: cx, y: Y(u50), R: cupHoleR } },
    { id: 'c100l', value: 100, cx: bx0 + x100, cy: Y(u100), R: cup100R, hole: { x: bx0 + x100, y: Y(u100), R: cup100HoleR } },
    { id: 'c100r', value: 100, cx: bx1 - x100, cy: Y(u100), R: cup100R, hole: { x: bx1 - x100, y: Y(u100), R: cup100HoleR } },
  ];

  return {
    W, H, G, L, s, r,
    x0, x1, y1,
    nearFoulY,
    homeX: cx,
    homeY: y1 - 2 * r,
    holdMinX: x0 + r,
    holdMaxX: x1 - r,
    holdMaxY: y1 - r,
    rampBaseY, lipY, rampH, rampSlope,
    chute,
    slot, coin, lever,
    bx0, bx1, boardY0, boardY1, troughY,
    boardZ0, boardSlope: t.boardSlope,
    glassY: boardY0,
    lipH, lipT,
    rings,
  };
}

/** Height of the board's surface at lane y (only meaningful for boardY0 <= y <= boardY1). */
export function boardZ(geo, y) {
  return geo.boardZ0 + geo.boardSlope * (geo.boardY1 - y);
}

/** Height of the lane or ramp surface at lane y (only meaningful for y >= lipY). */
export function laneZ(geo, y) {
  if (y >= geo.rampBaseY) return 0;
  return geo.rampSlope * (geo.rampBaseY - y);
}

/** True when a point of the board is inside ring g. The horseshoe holds everything above its arc. */
export function insideRing(g, x, y) {
  const dx = x - g.cx;
  const dy = y - g.cy;
  if (g.shoe && dy < 0) return true;
  return dx * dx + dy * dy < g.R * g.R;
}
