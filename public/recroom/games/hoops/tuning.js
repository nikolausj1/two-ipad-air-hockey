// Arcade basketball ("hoops"): the machine's fixed sizes and the numbers the Tuning panel can
// change. Pure: no DOM, runs under plain node. Written by the lead.
// See docs/rec-room/CONTRACT-hoops.md sections 1 and 2.

/** The reference screen (CSS px, portrait). */
export const REF_W = 820;
export const REF_H = 1180;

/**
 * One machine, in metres. x: to the shooter's right. y: forward, from the front rail toward
 * the backboard. z: up. The origin is the middle of the front rail at the tray's floor.
 * Honest proportions (2026-12-17): the hoop is 1.85 m up the machine from the rail, as on a real
 * arcade machine, so the ball can fly on real gravity at a real arc. (Until then the machine was
 * squeezed to 0.85 m deep and the ball floated on 5.5 m/s^2.) The ball is a 7 in mini ball and the
 * rim a little over twice its width inside, as on a real machine. The cameras do the fitting.
 * These never change during play: both iPads must agree.
 */
export const MACHINE = {
  halfW: 0.34, // inside half width, wall to wall
  trayLen: 0.24, // the level tray at the front where the balls wait (y 0..trayLen)
  rampEndY: 2.05, // the ramp runs from the tray up to the back wall
  rampTopZ: 0.3, // ...where it is this high (about 7 degrees: the balls roll back briskly)
  backY: 2.05, // the back wall and the backboard's face
  boardHalfW: 0.3, // backboard 60 cm wide
  boardZ0: 0.63, // its bottom edge
  boardZ1: 1.08, // its top edge
  rimY: 1.85, // rim centre: 20 cm in front of the backboard
  rimZ: 0.74,
  rimR: 0.16, // to the middle of the rim's tube (30 cm across inside: the ball has room)
  rimTube: 0.008,
  ballR: 0.089, // a 7 in mini ball
  balls: 4,
  wallZ: 1.45, // the cage's side netting reaches this high; a net roof closes it
  railZ: 0.1, // the front rail's height
  gateY: 1.2, // the ball gate across the ramp (balls wait above it until a coin drops)
  handZ: 0.3, // a held ball hovers this high
  holdMaxY: 0.2, // a held ball may be carried this far up the machine
  netLen: 0.3, // the net hangs this far below the rim
};

export const TUNING = {
  // The flick (throw.js)
  flickGain: 1.0,
  flickWindowMs: 80,
  minShotSpeed: 0.5, // screen heights per second: slower is a set-down
  powerSpeed: 2.3, // a flick this fast (screen heights per second) is the perfect shot
  powerCurve: 0.35, // launch speed grows as (finger speed) to this power: under 1 squeezes a finger's speed error (on real gravity over 1.7 m the make window is only about 3% either way)
  loftDeg: 57, // the angle the ball leaves the hand at: a real shot's, about 55 degrees (it comes down into the rim at about 45)
  aimGain: 0.3, // the ball's sideways slope per finger slope: a real 1.7 m shot is only about 2.5 degrees wide, a finger's flick much wider
  spinBack: 8, // rad/s of backspin on every shot (about 1.3 turns a second: it softens rim and board bounces)

  // The ball and the machine (sim.js)
  gravity: 9.81, // m/s^2: real (the machine has honest proportions since 2026-12-17)
  rimBounce: 0.6, // restitution of a rubber mini ball off the steel rim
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
  bonusBall: 1, // a basket with the bonus ball (BONUS_BALL) is worth this much more; 0 switches the rule off
  overtimeS: 10,
  countdownS: 3,

  // The picture (camera.js), one iPad: fractions of the picture's height.
  soloPitchDeg: 20, // how far the camera looks down from level (the honest machine is long: the camera stands well back and looks up it)
  soloDist: 2.2, // metres from the camera to the front rail along its view
  soloRailFrac: 1.01, // the front rail is this far down the picture
  soloTopFrac: 0.08, // the backboard's top edge is this far down the picture (used when soloRimFrac is 0)
  soloRimFrac: 0.18, // when > 0: the rim's centre is pinned this far down the picture instead (a high hoop: the shot gets the screen's height)

  // One device on a screen taller than 820 : 1180 (a phone): the picture takes the screen's own
  // shape and these take over, blended in by how tall the screen is (camera.js `tallness`): 0 at
  // 820 : 1180 and wider (the values above, unchanged), 1 at a phone's 9 : 19.5. CONTRACT.md 38.2.
  soloTallPitchDeg: 36, // the machine fills the width; the rim sits at soloTallRimFrac, the balls in the tray at the bottom
  soloTallDist: 1.2,
  soloTallRailFrac: 0.98,
  soloTallTopFrac: 0.28, // (used when soloTallRimFrac is 0)
  soloTallRimFrac: 0.24, // the same, for the phone
  soloTallFlick: 1.4, // the perfect flick is this many times faster (in screen heights per second) on a phone: a thumb flicks a short screen fast

  // The 3D view (style 1, camera.js viewCamera): the same machine through a lower, closer camera where a player's eye
  // really is, half a metre behind the rail and a little over half a metre above the tray. Pinned like the Classic
  // picture: the front rail at fpRailFrac, the rim's centre at fpRimFrac of the picture's height.
  fpPitchDeg: 8, // the camera looks down this much from level
  fpDist: 0.75, // metres from the camera to the front rail along its view
  fpRailFrac: 1.02, // the front rail, this far down the picture (just under its bottom edge: the balls are the foreground)
  fpRimFrac: 0.31, // the rim's centre, this far down the picture (low enough that a shot's arc stays on the screen)
};

const LABELS = {
  flickGain: ['Flick gain', 0.4, 2.5, 0.05],
  powerSpeed: ['Perfect flick speed', 1, 5, 0.05],
  powerCurve: ['Power curve', 0.2, 1.6, 0.05],
  loftDeg: ['Loft (degrees)', 40, 80, 1],
  aimGain: ['Aim gain', 0.1, 2, 0.05],
  spinBack: ['Backspin', 0, 20, 0.5],
  gravity: ['Gravity', 3, 12, 0.01],
  rimBounce: ['Rim bounce', 0.2, 0.9, 0.01],
  boardBounce: ['Backboard bounce', 0.2, 0.9, 0.01],
  rampBounce: ['Ramp and net bounce', 0.1, 0.8, 0.01],
  netDrag: ['Net drag', 0, 10, 0.1],
  returnSpeed: ['Return speed', 0.4, 2.5, 0.05],
  roundS: ['Round (seconds)', 10, 90, 5],
  soloPitchDeg: ['Close up view: camera pitch', 10, 65, 1],
  soloDist: ['Close up view: camera distance', 0.7, 4, 0.05],
  soloRimFrac: ['Close up view: rim height on the screen (0 = pin the board top)', 0, 0.6, 0.005],
  soloTallPitchDeg: ['Phone: camera pitch', 12, 55, 1],
  soloTallDist: ['Phone: camera distance', 0.6, 3, 0.05],
  soloTallRimFrac: ['Phone: rim height on the screen (0 = pin the board top)', 0, 0.6, 0.005],
  soloTallFlick: ['Phone: perfect flick speed ×', 0.6, 2.5, 0.05],
  fpPitchDeg: ['First person view: camera pitch', 0, 30, 1],
  fpDist: ['First person view: camera distance', 0.4, 1.6, 0.05],
  fpRailFrac: ['First person view: rail height on the screen', 0.85, 1.1, 0.005],
  fpRimFrac: ['First person view: rim height on the screen', 0.15, 0.45, 0.005],
};

/** One slider per key worth one: `{ key, label, min, max, step }`. */
export const TUNING_META = Object.keys(LABELS).map((key) => ({
  key,
  label: LABELS[key][0],
  min: LABELS[key][1],
  max: LABELS[key][2],
  step: LABELS[key][3],
  ...(key.startsWith('fp') ? { group: 'First person view' } : null),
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

/**
 * The bonus ball: on every machine the ball with this id (sim.js makes ids 0..MACHINE.balls - 1) is the
 * special one. A basket with it is worth TUNING.bonusBall more (rules.js), and every scene paints it
 * differently (ballart.js): red, white and blue in Classic, the same faded in Retro, a glass galaxy in Cosmic.
 */
export const BONUS_BALL = 0;

/**
 * The scenes (CONTRACT-scenes.md): the machine's whole look, in the order the menus list them. The
 * palettes, lights and paints of each are in theme.js (`SCENES`), in this order.
 */
export const LOOKS = ['Classic', 'Retro', 'Cosmic'];

/**
 * The styles (CONTRACT-scenes.md section 7; CONTRACT-hoops.md section 43), on one iPad and two: how the machine is
 * seen. Classic: the picture the game always had, from above and behind the shooter. 3D: the same machine and game
 * through a lower, closer, first-person camera. Only the camera differs, so a change shows at once, mid-game too.
 * (Until 2026-12-17 two iPads had three styles, Own hoop, Flat and One view; Own hoop is Classic, the other two are
 * gone. Their saved values are under another key, so nothing saved from then is read.)
 */
export const STYLES = ['Close up', 'First person'];
export const STYLE_LABEL = 'View';
export const STYLE_DEFAULT = 0;

/** The line `play.setStyle` returns (a toast). The view changes at once. */
export function styleLine(i) {
  if (!Number.isInteger(i) || i < 0 || i >= STYLES.length) return '';
  return `View: ${STYLES[i]}`;
}

/** How the computer shoots at each level: seconds between shots and the chance a shot is a good one. */
export const LEVELS = ['easy', 'medium', 'hard'];
