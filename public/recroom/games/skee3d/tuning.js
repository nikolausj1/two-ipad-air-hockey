// Skee Ball in 3D ("skee3d"): the machine's sizes, the physics numbers and the geometry worked out
// from them. Pure: no DOM, runs under plain node. Written by package G.
// See docs/rec-room/CONTRACT-skee3d.md sections 1 and 2.
//
// The machine's frame: x to the player's right, y up the lane away from the player, z up. The
// origin is on the lane's surface, on its centre line, at the lane's near end. Metres, seconds,
// kilograms, radians.

/** The reference screen (CSS px, portrait), as every game of the room. */
export const REF_W = 820;
export const REF_H = 1180;

export const TUNING = {
  // --- the ball ---------------------------------------------------------------------------
  ballR: 0.04, // ball radius (a small wooden ball, 8 cm across)
  ballMass: 0.26, // kg
  ballInertiaK: 0.4, // moment of inertia over m r^2: a solid sphere

  // --- the lane and the hand (section 2's table) ------------------------------------------
  laneHalfW: 0.26, // the lane is 0.52 wide between the rails' inner faces
  laneLen: 2.3, // the flat lane, y 0 .. laneLen
  foulY: 0.5, // the ball must leave the hand before this line
  handY: 0.16, // where the next ball waits, on the centre line
  railW: 0.06, // each side rail's width; its inner face is at +-laneHalfW
  railH: 0.11, // the rails' tops

  // --- the hop (the ramp that throws the ball) --------------------------------------------
  hopLen: 0.32, // y length of the arc, from where it leaves the lane to its lip
  // The contract said about 32. At 32 a ball comes off the lip nearly flat, lands on the board with
  // most of its speed still up the slope and rolls on to whatever wall it meets first: the rings come
  // in no order (tools/recroom-skee3d-test.mjs prints the table). At 45 it climbs, hangs and drops
  // steeply, so a centred roll finds the 10, 20, 30, 40, 50 in that order, each in a band 0.2 to 0.4
  // m/s wide, and drops into a cup instead of skimming over it. Package A, 2026-12-16.
  hopExitDeg: 45, // the arc's angle at the lip (tangent to the lane at its start)
  gutterLen: 0.08, // y gap between the lip and the board's near edge
  gutterDepth: 0.06, // the gutter's floor is this far below the lane

  // --- the target board -------------------------------------------------------------------
  // The contract said 42 degrees. At 42 the board rises faster than the ball can leave the hop (32),
  // so the ball would meet the board a hand's breadth after the lip and never reach a cup. Real
  // machines tilt their boards about 20 degrees: 24 lets a ball of about 2 to 6 m/s reach every
  // cup's mouth (tools/recroom-skee3d-geo-test.mjs proves it).
  boardTiltDeg: 24,
  boardW: 0.74, // across (u), the full width of the board
  boardLen: 0.98, // up the slope (v)
  boardNearZ: 0.03, // the near edge's height at y = boardNearY
  sideWallH: 0.12, // side and top walls' height above the board
  sideWallT: 0.012, // and their thickness
  cageH: 0.55, // the net cage's soft ceiling above the board (along its normal)
  floorDrop: 0.8, // the floor is this far below the lane

  // --- the rings, in ball radii (ported from games/alley/tuning.js alleyGeometry) ------------
  cupRatio: 2.0, // a 30, 40 or 50 cup's ring radius over the ball radius
  cup100K: 1.47, // a 100 cup's ring radius over the ball radius (a ball only just fits)
  hole10K: 1.3, // the 10 hole's radius over the ball radius
  hole20K: 1.15, // the 20 hole's radius over the ball radius
  wallK: 1.7, // a ring wall's height over the ball radius
  wallTK: 0.12, // a ring wall's thickness over the ball radius
  tightK: 0.15, // cups stand this close to each other and to the ring wall: no ball passes
  troughK: 0.7, // the strip along the board's near edge before the horseshoe's arc
  shoeGapK: 0.5, // the horseshoe's lowest point is this far above that strip
  cup100TopK: 0.4, // a 100 cup's far edge is this far below the board's top edge
  cup100SideK: 0.45, // and this far from the board's side wall

  // --- the hood and the ball return -------------------------------------------------------
  hoodBottom: 0.32, // the hood's underside above the board's far edge (z)
  hoodTop: 0.8, // its top above the same
  hoodDepth: 0.3, // how far it reaches back past the board's far edge (y)
  hoodSide: 0.08, // how far it overhangs the board's sides (x)
  hoodFwd: 0.12, // how far its face stands forward of the board's far edge, over the board (y)
  rackX: 0.47, // the ball return on the right, outside the rail
  rackY0: 0.3, // the nearest waiting ball (the next out)
  rackZ: 0.02, // the waiting balls' centres
  holeDepth: 0.13, // a hole's dark throat, below the board (the two-iPad machine's cups are shallower)

  // --- physics (sim.js; package A tunes these) --------------------------------------------
  gravity: 9.81, // m/s^2
  laneRollRes: 0.02, // rolling resistance on the lane: deceleration is this times gravity
  laneSlideMu: 0.28, // sliding friction, wood on waxed maple, while the ball skids (after a spin or a drop)
  spinDecay: 1.1, // 1/s: how fast spin about the vertical axis dies on the lane
  railRest: 0.55, // restitution off a rail's inner face (wood on wood)
  railMu: 0.2, // friction against a rail
  hopRest: 0.2, // a ball landing on the hop (rare: it is almost tangent)
  boardRest: 0.32, // restitution landing on the board along its normal
  boardMu: 0.35, // sliding friction on the board
  boardRollRes: 0.04, // rolling resistance on the board (the carpet-like finish is rougher)
  wallRest: 0.4, // off the board's side and top walls
  ringWallRest: 0.35, // off a ring's wall face
  rimRest: 0.3, // off the top of a ring's wall (a rounded rim)
  netRest: 0.1, // off the net cage
  netDrag: 6, // 1/s: how much the net slows a ball touching it (exp(-netDrag * 0.1) of its speed, once, on contact)
  ballRest: 0.7, // ball on ball (the balls in the ball return)
  airDrag: 0.05, // 1/s: air resistance of a ball in flight
  dropMargin: 0.3, // a ball drops when its centre is this fraction of a ball radius inside the hole's edge
  maxSpeed: 9, // m/s: the throw cannot make a faster roll
  spinCurve: 0.015, // rad of heading per rad of side spin (about z), on the lane and the hop: a spun ball curves (package A)
  boardCurve: 0.4, // the same on the board, as a fraction
  bounceJitter: 0.05, // +- fraction of the board's bounce, seeded: no two landings are quite alike
  dropSpeed: 1.8, // m/s: a ball crossing a hole faster than this skips over it

  // --- the cameras (camera.js) ------------------------------------------------------------
  // Stand: the player's eye above and behind the lane's near end. The numbers are the iPad's; on a
  // phone (camera.js `tallness`) they blend towards the `standTall*` ones.
  standBack: 0.95, // eye this far behind the near end (the contract said about 0.55: see camera.js)
  standUp: 1.0, // eye height above the lane
  standBackMax: 1.6, // the fit may step the eye back this far to make the board bigger
  standPitchMin: 8, // degrees looked down: the fit tries these
  standPitchMax: 40,
  standMargin: 0.055, // empty border round the key points, as a fraction of the picture's width / height
  standTallBack: 1.25, // a phone: stood a little further back,
  standTallUp: 1.15, // and taller, to give the picture's height something to do
  standTallBackMax: 2.0,
  topHeight: 7, // the top view's eye height above the lane
  topMargin: 0.045,
  ballBack: 0.42, // the ball camera: this far behind the ball
  ballUp: 0.16, // this far above it
  ballAhead: 0.7, // it looks at a point this far ahead of the ball
  ballHfovDeg: 58, // its lens, as a horizontal field of view
  ballOmega: 7, // 1/s, how stiffly it follows (critically damped: it settles in about 0.7 s)
  ballYawMaxDeg: 28, // the ball camera's heading never swings further from straight up the lane than this
  eyeMargin: 0.05, // the ball camera's eye keeps at least this far from every surface (more than a ball radius)
};

/**
 * The machine on two iPads (CONTRACT-skee3d.md section 11): the classic machine's proportions, so the 3D
 * machine fills the two screens as the classic one does. Measured from games/alley/tuning.js at 820 x 1180
 * (its ball is 41 px, ours 0.04 m, so a classic px is 0.04 / 41 m across) and lengthened up the lane by
 * about 1 / sin(42 degrees), the duo camera's look down (duocam.js DUO.classicPitch), so that on the glass
 * the lane's length against its width is the classic lane's. The board, the rings and the physics numbers
 * are the 3D machine's own (the rings are laid out in ball radii, as the classic's are); the speeds that
 * find each ring are within a tenth of a metre a second of the one-iPad machine's.
 */
export const DUO_SHAPE = Object.freeze({
  laneHalfW: 0.272, // the classic lane, 558 px of 820
  railW: 0.128, // the classic rails, 131 px each: the coin, the lever and the ball return are on them
  railH: 0.05,
  laneLen: 1.5, // with the hop, as long on the glass as the classic lane from its lip to the rails' near end
  foulY: 0.785, // the classic's foul line, through duoart.js's map
  handY: 0.174, // where the classic's ball waits in the hand (0.1 of a screen above the near end)
  hopLen: 0.24, // a shorter hop: from the look down a long one fills too much of the glass (the sim's bands hold, SK checked)
  gutterLen: 0.2, // the drop between the lip and the board spans the seam, as the classic's does
  boardW: 0.77, // the classic board is 722 px of 820; seen from further off than the lane, ours needs a little more to look as wide
  boardLen: 0.82, // the rings need 0.78; the classic's board is drawn foreshortened to about this on the glass
  rackX: 0.336, // the ball return down the middle of the right rail, as the classic chute
  rackY0: 0.06,
  rackZ: 0.03,
  hoodSide: 0.015, // the glass spans the whole machine, as the classic's
  hoodFwd: 0,
  hoodBottom: 0.12,
  hoodTop: 0.56, // the glass and the back panel under it fill the far screen to near its top
  hoodDepth: 0.025, // a thin glass box: its top shows little
  holeDepth: 0.035, // shallow cups: the bottom shows, lit, close under the rim
});

/** Allowed range of every key: [min, max, slider step]. */
const RANGES = {
  ballR: [0.025, 0.06, 0.001],
  ballMass: [0.05, 1, 0.01],
  ballInertiaK: [0.2, 0.7, 0.01],
  laneHalfW: [0.15, 0.4, 0.005],
  laneLen: [0.6, 3.5, 0.05], // ranges reach the two-iPad shape (DUO_SHAPE): geometry() clamps to them
  foulY: [0.2, 1.2, 0.01],
  handY: [0.06, 0.4, 0.01],
  railW: [0.02, 0.15, 0.005],
  railH: [0.04, 0.25, 0.005],
  hopLen: [0.15, 0.6, 0.01],
  hopExitDeg: [15, 55, 0.5],
  gutterLen: [0.04, 0.3, 0.01],
  gutterDepth: [0.02, 0.2, 0.01],
  boardTiltDeg: [8, 45, 0.5],
  boardW: [0.5, 1.2, 0.01],
  boardLen: [0.6, 1.6, 0.01],
  boardNearZ: [0, 0.2, 0.005],
  sideWallH: [0.04, 0.3, 0.005],
  sideWallT: [0.004, 0.05, 0.002],
  cageH: [0.2, 1.2, 0.01],
  floorDrop: [0.3, 1.5, 0.01],
  cupRatio: [1.3, 2.6, 0.01],
  cup100K: [1.2, 2.0, 0.01],
  hole10K: [1.1, 2, 0.01],
  hole20K: [1.1, 2, 0.01],
  wallK: [0.3, 2.2, 0.02],
  wallTK: [0.05, 0.3, 0.01],
  tightK: [0.05, 0.5, 0.01],
  troughK: [0.2, 3, 0.05],
  shoeGapK: [0.2, 2, 0.05],
  cup100TopK: [0.1, 2, 0.05],
  cup100SideK: [0.1, 2, 0.05],
  hoodBottom: [0.1, 0.9, 0.01],
  hoodTop: [0.5, 2, 0.01],
  hoodDepth: [0.02, 0.8, 0.005],
  hoodSide: [0, 0.3, 0.01],
  rackX: [0.3, 0.8, 0.002],
  hoodFwd: [0, 0.3, 0.01],
  rackY0: [0.05, 1, 0.01],
  rackZ: [0, 0.2, 0.005],
  holeDepth: [0.02, 0.3, 0.005],
  gravity: [3, 20, 0.1],
  laneRollRes: [0, 0.15, 0.002],
  laneSlideMu: [0.05, 0.8, 0.01],
  spinDecay: [0, 5, 0.05],
  railRest: [0, 0.95, 0.01],
  railMu: [0, 0.8, 0.01],
  hopRest: [0, 0.8, 0.01],
  boardRest: [0, 0.8, 0.01],
  boardMu: [0.02, 1, 0.01],
  boardRollRes: [0, 0.3, 0.005],
  wallRest: [0, 0.9, 0.01],
  ringWallRest: [0, 0.9, 0.01],
  rimRest: [0, 0.9, 0.01],
  netRest: [0, 0.8, 0.01],
  netDrag: [0, 10, 0.1],
  ballRest: [0, 0.95, 0.01],
  airDrag: [0, 1, 0.01],
  dropMargin: [0, 0.9, 0.05],
  maxSpeed: [3, 20, 0.5],
  spinCurve: [0, 0.05, 0.001],
  boardCurve: [0, 1, 0.05],
  bounceJitter: [0, 0.3, 0.01],
  dropSpeed: [0.5, 5, 0.1],
  standBack: [0.4, 2.5, 0.05],
  standUp: [0.5, 2, 0.05],
  standBackMax: [0.4, 3, 0.05],
  standPitchMin: [2, 30, 1],
  standPitchMax: [20, 60, 1],
  standMargin: [0.01, 0.15, 0.005],
  standTallBack: [0.4, 3, 0.05],
  standTallUp: [0.5, 2.5, 0.05],
  standTallBackMax: [0.4, 3.5, 0.05],
  topHeight: [2, 12, 0.1],
  topMargin: [0.01, 0.15, 0.005],
  ballBack: [0.15, 1.5, 0.01],
  ballUp: [0.08, 0.6, 0.01],
  ballAhead: [0.2, 2, 0.05],
  ballHfovDeg: [30, 90, 1],
  ballOmega: [2, 20, 0.5],
  ballYawMaxDeg: [0, 60, 1],
  eyeMargin: [0.045, 0.2, 0.005],
};

const LABELS = {
  gravity: 'Gravity',
  laneRollRes: 'Lane rolling resistance',
  laneSlideMu: 'Lane sliding friction',
  railRest: 'Rail bounce',
  boardRest: 'Board bounce',
  boardMu: 'Board friction',
  boardRollRes: 'Board rolling resistance',
  wallRest: 'Board wall bounce',
  ringWallRest: 'Ring wall bounce',
  rimRest: 'Rim bounce',
  netRest: 'Net bounce',
  hopExitDeg: 'Hop exit angle',
  boardTiltDeg: 'Board tilt',
  cupRatio: 'Cup size',
  wallK: 'Ring wall height',
  maxSpeed: 'Top speed',
};

/** Keys worth a slider: { key, label, min, max, step }. */
export const TUNING_META = Object.keys(LABELS).map((key) => ({
  key,
  label: LABELS[key],
  min: RANGES[key][0],
  max: RANGES[key][1],
  step: RANGES[key][2],
}));

/** Range of one key, [min, max, step], or undefined. */
export function rangeOf(key) {
  return RANGES[key];
}

/** A full tuning object: unknown keys dropped, non-numbers replaced by the default, numbers clamped to range. */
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

const DEG = Math.PI / 180;

/**
 * The machine worked out from the tuning, frozen. Everything the sim and the view need.
 * Board coordinates: `u` across the board (0 on its centre line, to the player's right), `v` up
 * the slope from the near edge, `h` the height above the board along its normal.
 * @param {typeof TUNING} [tuning]
 */
export function geometry(tuning = TUNING) {
  const t = sanitizeTuning(tuning);
  const r = t.ballR;

  // --- lane, rails, foul line, hand ---
  const lane = { x0: -t.laneHalfW, x1: t.laneHalfW, y0: 0, y1: t.laneLen, z: 0, halfW: t.laneHalfW };

  // --- the hop: a circular arc tangent to the lane at y0, leaving at hopExitDeg at the lip ---
  const ex = t.hopExitDeg * DEG;
  const hopR = t.hopLen / Math.sin(ex);
  const hopY0 = t.laneLen;
  const hopY1 = hopY0 + t.hopLen;
  const lipZ = hopR * (1 - Math.cos(ex));
  const tanEx = Math.tan(ex);
  const hop = Object.freeze({
    y0: hopY0,
    y1: hopY1,
    len: t.hopLen,
    R: hopR,
    c: Object.freeze([hopY0, hopR]), // the arc's centre in (y, z): above the lane at the arc's start
    lip: Object.freeze([hopY1, lipZ]), // the lip's surface point in (y, z)
    exit: ex, // radians above horizontal
    exitDeg: t.hopExitDeg,
  });
  /**
   * The lane + hop profile at y: `{ z, slope }`, the surface height and dz/dy. 0 and 0 before the hop;
   * on the arc the circle; past the lip, the tangent line continuing (a ball in free flight does not
   * follow it: the gutter and the board take over).
   */
  function hopZ(y, out) {
    const o = out || { z: 0, slope: 0 };
    const s = y - hopY0;
    if (s <= 0) {
      o.z = 0;
      o.slope = 0;
    } else if (s <= t.hopLen) {
      const q = Math.sqrt(hopR * hopR - s * s);
      o.z = hopR - q;
      o.slope = s / q;
    } else {
      o.z = lipZ + tanEx * (s - t.hopLen);
      o.slope = tanEx;
    }
    return o;
  }

  const rails = Object.freeze({
    innerX: t.laneHalfW,
    outerX: t.laneHalfW + t.railW,
    top: t.railH,
    y0: 0,
    y1: hopY1, // the rails run along the lane and the hop; beyond the lip the board's side walls take over
  });

  const boardNearY = hopY1 + t.gutterLen;
  const gutter = Object.freeze({
    y0: hopY1,
    y1: boardNearY,
    halfW: t.boardW / 2,
    zFloor: -t.gutterDepth, // a ball that comes down here goes back to the hand
  });

  // --- the board's plane ---
  const th = t.boardTiltDeg * DEG;
  const cth = Math.cos(th);
  const sth = Math.sin(th);
  const origin = Object.freeze([0, boardNearY, t.boardNearZ]); // the near edge's centre
  const bu = Object.freeze([1, 0, 0]);
  const bv = Object.freeze([0, cth, sth]);
  const bn = Object.freeze([0, -sth, cth]);
  const board = Object.freeze({
    origin,
    u: bu,
    v: bv,
    n: bn,
    width: t.boardW,
    length: t.boardLen,
    tilt: th,
    tiltDeg: t.boardTiltDeg,
    uMin: -t.boardW / 2,
    uMax: t.boardW / 2,
    far: Object.freeze([0, boardNearY + t.boardLen * cth, t.boardNearZ + t.boardLen * sth]), // far edge centre
  });

  function toBoard(p, out) {
    const o = out || [0, 0, 0];
    const dy = p[1] - origin[1];
    const dz = p[2] - origin[2];
    o[0] = p[0];
    o[1] = dy * cth + dz * sth;
    o[2] = -dy * sth + dz * cth;
    return o;
  }
  function fromBoard(u, v, h, out) {
    const o = out || [0, 0, 0];
    o[0] = u;
    o[1] = origin[1] + v * cth - h * sth;
    o[2] = origin[2] + v * sth + h * cth;
    return o;
  }

  // --- the rings (CONTRACT-alley 28 and games/alley/tuning.js, in ball radii) ---
  const cupR = t.cupRatio * r;
  const cup100R = t.cup100K * r;
  const hole10R = t.hole10K * r;
  const hole20R = t.hole20K * r;
  const wallH = t.wallK * r;
  const wallT = t.wallTK * r;
  const cupHoleR = cupR - wallT;
  const cup100HoleR = cup100R - wallT;
  const gapHole = wallT / 2 + 0.1 * r;
  const tight = t.tightK * r;
  const RU = t.boardW / 2; // the horseshoe's arc spans the board
  const R20 = (gapHole + 2 * hole20R + 3 * tight + 4 * cupR) / 2;
  const vU = t.troughK * r + t.shoeGapK * r + RU; // the horseshoe's centre
  const vHole10 = vU - RU + gapHole + hole10R;
  const v20 = vHole10 + hole10R + tight + R20;
  const vHole20 = v20 - R20 + gapHole + hole20R;
  const v30 = vHole20 + hole20R + tight + cupR;
  const v40 = v30 + 2 * cupR + tight;
  const v50 = v20 + R20 + tight + cupR;
  const v100 = t.boardLen - cup100R - t.cup100TopK * r;
  const u100 = t.boardW / 2 - cup100R - t.cup100SideK * r;
  const mk = (id, value, cu, cv, R, hu, hv, hR, extra) =>
    Object.freeze({
      id,
      value,
      ...(extra || {}),
      c: Object.freeze([cu, cv]),
      R,
      wallH,
      wallT,
      hole: Object.freeze({ c: Object.freeze([hu, hv]), R: hR }),
    });
  const rings = Object.freeze([
    mk('r10', 10, 0, vU, RU, 0, vHole10, hole10R, {
      shoe: true,
      // The wall is the circle's near half (v <= centre): angles from +u, counter-clockwise, pi to 2 pi.
      // Above the centre the board's own sides are the arms, up to `armTop`.
      arc: Object.freeze({ a0: Math.PI, a1: 2 * Math.PI }),
      armTop: t.boardLen,
    }),
    mk('r20', 20, 0, v20, R20, 0, vHole20, hole20R),
    mk('c30', 30, 0, v30, cupR, 0, v30, cupHoleR),
    mk('c40', 40, 0, v40, cupR, 0, v40, cupHoleR),
    mk('c50', 50, 0, v50, cupR, 0, v50, cupHoleR),
    mk('c100l', 100, -u100, v100, cup100R, -u100, v100, cup100HoleR),
    mk('c100r', 100, u100, v100, cup100R, u100, v100, cup100HoleR),
  ]);

  // --- walls, cage, floor, hood, ball return ---
  const walls = Object.freeze({
    uMin: -t.boardW / 2,
    uMax: t.boardW / 2,
    vMin: 0, // the near edge is open (the gutter side)
    vMax: t.boardLen,
    h: t.sideWallH,
    t: t.sideWallT,
  });
  const cage = Object.freeze({
    h: t.cageH, // a soft ceiling this far above the board along its normal
    uMin: -t.boardW / 2,
    uMax: t.boardW / 2,
    vMin: 0,
    vMax: t.boardLen,
  });
  const hoodY = board.far[1];
  const hoodZ = board.far[2];
  const hood = Object.freeze({
    min: Object.freeze([-t.boardW / 2 - t.hoodSide, hoodY - t.hoodFwd, hoodZ + t.hoodBottom]),
    max: Object.freeze([t.boardW / 2 + t.hoodSide, hoodY + t.hoodDepth, hoodZ + t.hoodTop]),
  });
  const rack = [];
  for (let i = 0; i < 9; i++) rack.push(Object.freeze([t.rackX, t.rackY0 + i * 2.05 * r, t.rackZ]));
  const camera = Object.freeze({
    standBack: t.standBack,
    standUp: t.standUp,
    standBackMax: t.standBackMax,
    standPitchMin: t.standPitchMin,
    standPitchMax: t.standPitchMax,
    standMargin: t.standMargin,
    standTallBack: t.standTallBack,
    standTallUp: t.standTallUp,
    standTallBackMax: t.standTallBackMax,
    topHeight: t.topHeight,
    topMargin: t.topMargin,
    ballBack: t.ballBack,
    ballUp: t.ballUp,
    ballAhead: t.ballAhead,
    ballHfovDeg: t.ballHfovDeg,
    ballOmega: t.ballOmega,
    ballYawMaxDeg: t.ballYawMaxDeg,
    eyeMargin: t.eyeMargin,
  });

  const planes = Object.freeze({
    lane: Object.freeze({ n: Object.freeze([0, 0, 1]), d: 0 }),
    board: Object.freeze({ n: bn, d: bn[0] * origin[0] + bn[1] * origin[1] + bn[2] * origin[2] }),
  });

  return Object.freeze({
    tuning: Object.freeze(t),
    ballR: r,
    ballMass: t.ballMass,
    lane: Object.freeze(lane),
    rails,
    foulY: t.foulY,
    hop,
    hopZ,
    gutter,
    board,
    rings,
    toBoard,
    fromBoard,
    walls,
    cage,
    floorZ: -t.floorDrop,
    hand: Object.freeze([0, t.handY, r]),
    rack: Object.freeze(rack),
    hood,
    holeDepth: t.holeDepth,
    planes,
    camera,
  });
}
