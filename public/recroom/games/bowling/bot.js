// Rec Room bowling bot: picks one throw for a seat, at three levels.
// Pure: no DOM, no clock, no sim import. All chance comes through `random`, so the same
// sequence of numbers gives the same shot. The game calls it once per throw on an iPad, so
// it does a few hundred multiplications and nothing more. See CONTRACT-bowling.md section 8.

/** Bot levels, weakest first. */
export const LEVELS = ['easy', 'medium', 'hard'];

// What makes a level. aim: sideways error where the ball reaches the pins, in lane widths (1 sigma).
// wild: chance of a worse throw, and how much worse (a multiple of aim). speed: relative error of
// the release speed (1 sigma). v: usual speed in reference px/s. hook: spin it puts on the ball on
// purpose (hard only). spinErr: spin it did not mean to put on (1 sigma).
// A guess until tried on real iPads; the bot test pins the resulting averages to a band.
const LEVEL = {
  easy: { aim: 0.165, wild: 0.16, wildK: 2.4, speed: 0.3, v: 1500, hook: 0, spinErr: 0.06 },
  medium: { aim: 0.065, wild: 0.06, wildK: 2.0, speed: 0.16, v: 1750, hook: 0, spinErr: 0.02 },
  hard: { aim: 0.012, wild: 0.01, wildK: 2.0, speed: 0.04, v: 1950, hook: 0.22, spinErr: 0.012 },
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Roughly normal from two uniforms, cut at 3 sigma. Always consumes two randoms. */
function gauss(random) {
  const u = Math.max(random(), 1e-12);
  const v = random();
  return clamp(Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v), -3, 3);
}

/**
 * How far sideways a ball with `spin` drifts by the time it has travelled `dist`, from the
 * hook model in the sim (late grip, spin fading with grip). Same arithmetic, coarser steps.
 */
function hookDrift(geo, tuning, speed, spin, dist) {
  const S = geo.s;
  const lane = geo.foulY - geo.headY;
  const h = 0.02;
  let d = 0;
  let vx = 0;
  let x = 0;
  let v = speed;
  let sp = spin;
  for (let i = 0; i < 400 && d < dist; i++) {
    v = Math.max(0, v - tuning.laneFriction * S * h);
    if (v <= 0) break;
    const u = clamp(d / lane, 0, 1);
    const grip = tuning.hookEarly + (1 - tuning.hookEarly) * u * u;
    vx += tuning.hookAccel * S * sp * grip * h;
    sp *= Math.max(0, 1 - tuning.hookDecay * grip * h);
    x += vx * h;
    d += v * h;
  }
  return x;
}

/**
 * Where to aim at a spare: the straight line (a sideways position) that takes the most of what
 * is left. A pin on the line counts one; a pin a ball's width and a pin's belly away still gets
 * knocked about by its neighbours, so it counts a third; a little for the pins beyond that.
 * Returns the line and the y of the first pin it meets.
 */
function spareLine(geo, standing) {
  const R = geo.r + geo.pr;
  const lo = geo.holdMinX;
  const hi = geo.holdMaxX;
  let best = null;
  const n = 48;
  for (let i = 0; i <= n; i++) {
    const xc = lo + ((hi - lo) * i) / n;
    let score = 0;
    let first = null;
    for (const p of standing) {
      const d = Math.abs(p.x - xc);
      if (d < 0.9 * R) {
        score += 1;
        if (first === null || p.y > first) first = p.y; // nearest the bowler = largest y
      } else if (d < R + 0.9 * geo.sp) score += 0.35 * (1 - (d - 0.9 * R) / (R + 0.9 * geo.sp - 0.9 * R)) + 0.1;
    }
    if (first === null) continue;
    // Prefer lines near the middle when equal: the ball then has the most room for error.
    score -= 0.001 * Math.abs(xc - geo.cx) / geo.lw;
    if (best === null || score > best.score) best = { xc, y: first, score };
  }
  return best;
}

/**
 * One throw.
 * @param {{geo: object, tuning: object, standing: {id:number,x:number,y:number}[], level: 'easy'|'medium'|'hard', random: () => number}} a
 * @returns {{x:number,y:number,vx:number,vy:number,spin:number}}
 */
export function chooseShot({ geo, tuning, standing, level, random }) {
  const lv = LEVEL[level] || LEVEL.medium;
  const rnd = typeof random === 'function' ? random : Math.random;
  const pins = Array.isArray(standing) ? standing.filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y)) : [];
  const R = geo.r + geo.pr;
  const y0 = geo.foulY + 0.5 * geo.r;
  const spinDir = 1; // the hook bends toward +x, so the pocket is on the -x side of the head pin

  // Draw every random up front, so the number consumed does not depend on the rack.
  const gA = gauss(rnd);
  const gV = gauss(rnd);
  const gS = gauss(rnd);
  const wild = rnd() < lv.wild;
  const lean = rnd(); // spread in where it lets go, so no two throws are the same line

  // The aim point: where the ball's line should be when it reaches the pins.
  const hook = lv.hook;
  let tx;
  let ty;
  if (pins.length >= 10 || pins.length === 0) {
    ty = geo.headY;
    tx = geo.cx + (hook > 0 ? -spinDir : 1) * 0.45 * R;
  } else {
    const line = spareLine(geo, pins);
    if (line) {
      tx = line.xc;
      ty = line.y;
    } else {
      tx = geo.cx;
      ty = geo.headY;
    }
  }

  // Speed, with error. Slow throws are weaker and drift more; fast ones are wilder.
  const vRef = lv.v * (1 + lv.speed * gV);
  const vMin = tuning.minShotSpeed * geo.s * 1.05;
  const vMax = tuning.maxSpeed * geo.s;
  const speed = clamp(vRef * geo.s, vMin * 1.1, vMax);

  // Allow for the hook it means to throw: aim that much to the other side.
  const spinWant = hook * spinDir;
  const dist = Math.max(1, y0 - ty);
  const drift = spinWant ? hookDrift(geo, tuning, speed, spinWant, dist) : 0;

  // Error in aim, in lane widths.
  const aimErr = lv.aim * (wild ? lv.wildK : 1) * gA * geo.lw;
  const lineX = tx - drift + aimErr; // where the straight part of the line points at ty

  // Where it lets go: usually near the line, a little toward the middle when the spin is on.
  let x = lineX - drift * (0.4 + 0.4 * lean);
  x = clamp(x, geo.holdMinX, geo.holdMaxX);
  const dx = lineX - x;
  const dy = y0 - ty;
  const len = Math.sqrt(dx * dx + dy * dy) || 1;
  let vx = (dx / len) * speed;
  let vy = -(dy / len) * speed;

  // The forward speed must be a throw: at least minShotSpeed, and the total at most maxSpeed.
  const vyMin = tuning.minShotSpeed * geo.s * 1.02;
  if (-vy < vyMin) {
    vy = -vyMin;
  }
  const tot = Math.sqrt(vx * vx + vy * vy);
  if (tot > vMax) {
    vx *= vMax / tot;
    vy *= vMax / tot;
  }
  const spin = clamp(spinWant + lv.spinErr * gS, -1, 1);
  return { x, y: y0, vx, vy, spin };
}
