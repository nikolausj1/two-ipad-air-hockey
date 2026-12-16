// Arcade basketball ("hoops"): the machine's fixed sizes and the numbers the Tuning panel can
// change. Pure: no DOM, runs under plain node. Written by the lead.
// See docs/rec-room/CONTRACT-hoops.md sections 1 and 2.

/** The reference screen (CSS px, portrait). */
export const REF_W = 820;
export const REF_H = 1180;

/**
 * One machine, in metres. x: to the shooter's right. y: forward, from the front rail toward
 * the backboard. z: up. The origin is the middle of the front rail at the tray's floor.
 * The machine is squeezed front to back (a real one is about 2 m deep; this is 0.85) so the hoop is big
 * on an iPad; the ball, rim and backboard are real size for a mini-ball machine.
 * These never change during play: both iPads must agree.
 */
export const MACHINE = {
  halfW: 0.34, // inside half width, wall to wall
  trayLen: 0.24, // the level tray at the front where the balls wait (y 0..trayLen)
  rampEndY: 0.85, // the ramp runs from the tray up to the back wall
  rampTopZ: 0.22, // ...where it is this high
  backY: 0.85, // the back wall and the backboard's face
  boardHalfW: 0.3, // backboard 60 cm wide
  boardZ0: 0.63, // its bottom edge
  boardZ1: 1.08, // its top edge
  rimY: 0.69, // rim centre: 16 cm in front of the backboard
  rimZ: 0.74,
  rimR: 0.115, // to the middle of the rim's tube (9 in across inside)
  rimTube: 0.008,
  ballR: 0.089, // a 7 in mini ball
  balls: 4,
  wallZ: 1.45, // the cage's side netting reaches this high; a net roof closes it
  railZ: 0.1, // the front rail's height
  gateY: 0.6, // the ball gate across the ramp (balls wait above it until a coin drops)
  handZ: 0.3, // a held ball hovers this high
  holdMaxY: 0.2, // a held ball may be carried this far up the machine (closer and the shot gets much easier)
  netLen: 0.2, // the net hangs this far below the rim
};

export const TUNING = {
  // The flick (throw.js)
  flickGain: 1.0,
  flickWindowMs: 80,
  minShotSpeed: 0.5, // screen heights per second: slower is a set-down
  powerSpeed: 2.3, // a flick this fast (screen heights per second) is the perfect shot
  powerCurve: 0.5, // launch speed grows as (finger speed) to this power: under 1 squeezes a finger's speed error (the make window is only about 5% either way)
  loftDeg: 77, // the angle the ball leaves the hand at: steep, because the mini ball nearly fills the rim and must come down at about 58 degrees or more to go in clean
  aimGain: 1.0,
  spinBack: 6, // rad/s of backspin on every shot (it softens rim and board bounces)

  // The ball and the machine (sim.js)
  gravity: 5.5, // m/s^2: well under real, because the machine is squeezed and the shot must still hang
  rimBounce: 0.7, // restitution off the rim (lower and close-range shots bank in too easily)
  boardBounce: 0.62, // off the backboard
  rampBounce: 0.35, // off the ramp, the walls and the netting
  ballBounce: 0.7, // ball on ball
  rollFriction: 0.5, // sliding friction where a ball touches (it turns slide into roll)
  rollDrag: 0.35, // 1/s: what slows a rolling ball
  netDrag: 3.5, // 1/s: how much the net slows a ball going through
  returnSpeed: 1.0, // multiplies the pull down the ramp (how fast balls come back)
  lostBallS: 2.5, // a ball that leaves the machine comes back at the top of the ramp after this long

  // The round (rules.js)
  roundS: 40,
  hotS: 10, // the last seconds, when a basket is worth more
  basket: 2,
  hotBasket: 3,
  streakAt: 3, // this many in a row lights the rim
  streakBonus: 1, // each basket is worth this much more while it is lit
  overtimeS: 10,
  countdownS: 3,

  // The picture (camera.js), one iPad: fractions of the picture's height.
  soloPitchDeg: 34, // how far the camera looks down from level
  soloDist: 1.6, // metres from the camera to the front rail along its view
  soloRailFrac: 0.95, // the front rail is this far down the picture
  soloTopFrac: 0.08, // the backboard's top edge is this far down the picture

  // One device on a screen taller than 820 : 1180 (a phone): the picture takes the screen's own
  // shape and these take over, blended in by how tall the screen is (camera.js `tallness`): 0 at
  // 820 : 1180 and wider (the values above, unchanged), 1 at a phone's 9 : 19.5. CONTRACT.md 38.2.
  soloTallPitchDeg: 25, // a lower, closer camera: the machine fills the width, the marquee shows at the top
  soloTallDist: 1.0,
  soloTallRailFrac: 0.95,
  soloTallTopFrac: 0.28, // the backboard's top edge lower down, so the score panel and the marquee fit above it
  soloTallFlick: 1.4, // the perfect flick is this many times faster (in screen heights per second) on a phone: a thumb flicks a short screen fast
};

const LABELS = {
  flickGain: ['Flick gain', 0.4, 2.5, 0.05],
  powerSpeed: ['Perfect flick speed', 1, 5, 0.05],
  powerCurve: ['Power curve', 0.3, 1.6, 0.05],
  loftDeg: ['Loft (degrees)', 40, 80, 1],
  aimGain: ['Aim gain', 0.3, 2, 0.05],
  spinBack: ['Backspin', 0, 20, 0.5],
  gravity: ['Gravity', 3, 12, 0.1],
  rimBounce: ['Rim bounce', 0.2, 0.9, 0.01],
  boardBounce: ['Backboard bounce', 0.2, 0.9, 0.01],
  rampBounce: ['Ramp and net bounce', 0.1, 0.8, 0.01],
  netDrag: ['Net drag', 0, 10, 0.1],
  returnSpeed: ['Return speed', 0.4, 2.5, 0.05],
  roundS: ['Round (seconds)', 10, 90, 5],
  soloPitchDeg: ['One iPad: camera pitch', 20, 65, 1],
  soloDist: ['One iPad: camera distance', 0.7, 4, 0.05],
  soloTallPitchDeg: ['Phone: camera pitch', 12, 55, 1],
  soloTallDist: ['Phone: camera distance', 0.6, 3, 0.05],
  soloTallFlick: ['Phone: perfect flick speed ×', 0.6, 2.5, 0.05],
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
    const m = LABELS[key];
    out[key] = m ? Math.min(m[2], Math.max(m[1], v)) : v;
  }
  return out;
}

/** The machine in metres, with the few things worked out from MACHINE. */
export function machineGeometry() {
  const m = MACHINE;
  const run = m.rampEndY - m.trayLen;
  const len = Math.sqrt(run * run + m.rampTopZ * m.rampTopZ);
  return {
    ...m,
    rampSlope: m.rampTopZ / run, // dz / dy on the ramp
    // The ramp's unit normal (0, ny, nz).
    rampNy: -m.rampTopZ / len,
    rampNz: run / len,
    netZ: m.rimZ - m.netLen,
  };
}

/** The ramp's (or the tray's) height under ground point y. */
export function floorZ(geo, y) {
  return y <= geo.trayLen ? 0 : (y - geo.trayLen) * geo.rampSlope;
}

/** The two machines' colours, by seat. */
export const SIDES = ['red', 'blue'];

/** How the computer shoots at each level: seconds between shots and the chance a shot is a good one. */
export const LEVELS = ['easy', 'medium', 'hard'];
