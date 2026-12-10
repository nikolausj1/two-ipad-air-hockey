// Rec Room darts bot: picks one throw for a seat, at three levels.
// Pure: no DOM, no clock. All chance comes through `random`, so the same numbers give the same
// dart. It chooses a bed like a sensible club player (not a perfect one), aims at the middle of
// it and misses by a normal scatter. See docs/rec-room/CONTRACT-darts.md section 6.

import { targetPoint, parseTarget } from './board.js';
import { checkout } from './checkout.js';

/** Bot levels, weakest first. */
export const LEVELS = ['easy', 'medium', 'hard'];

// Scatter sigma, as a share of the double ring's outer radius (geo.Rd), in each axis.
// Tuned so a 501 double-out leg takes about 60 / 33 / 21 darts on the default friendly board.
const SIGMA = { easy: 0.275, medium: 0.14, hard: 0.088 };

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** A normal draw (Box-Muller), cut at 3 sigma. Always uses two randoms. */
function gauss(random) {
  const u = Math.max(random(), 1e-12);
  const v = random();
  return clamp(Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v), -3, 3);
}

/** Double-out leaves a player likes to be left on, best first. */
const LEAVES = [40, 32, 36, 24, 16, 20];

/** A bed as a label: the treble or single of a number. */
const T = (n) => `T${n}`;

/** x01: the bed to aim at for this seat. */
function x01Bed(match, seat) {
  const left = match.summary(seat).left;
  const darts = match.dartsLeft;
  const dbl = match.opts.out !== 'straight';
  const fin = checkout(left, darts, dbl ? 'double' : 'straight');
  if (fin && fin.length) return fin[0];
  // Scoring with the treble 20 is fine while the result stays on the board.
  if (dbl ? left >= 62 : left >= 60) return T(20);
  if (!dbl) {
    // Straight out: the biggest bed that does not go under 0 (there is no finish in hand).
    for (let n = 20; n >= 1; n--) if (3 * n <= left) return T(n);
    for (let n = 20; n >= 1; n--) if (n <= left) return String(n);
    return T(20);
  }
  // Double out, no finish: a single that leaves a good double, else any even leave, else the
  // biggest single that leaves two or more.
  for (const want of LEAVES) {
    const n = left - want;
    if (n >= 1 && n <= 20) return String(n);
  }
  for (let n = 20; n >= 1; n--) {
    const rest = left - n;
    if (rest >= 2 && rest <= 40 && rest % 2 === 0) return String(n);
  }
  for (let n = 20; n >= 1; n--) if (left - n >= 2) return String(n);
  for (let n = 20; n >= 1; n--) if (left - 3 * n >= 2) return T(n);
  return '1';
}

const CRICKET = [20, 19, 18, 17, 16, 15, 25];

/** cricket: the highest open number; behind on points, score first on one only we have shut. */
function cricketBed(match, seat) {
  const me = match.summary(seat);
  const other = match.players > 1 ? match.summary(1 - seat) : null;
  const bed = (n) => (n === 25 ? 'BULL' : T(n));
  if (other && match.opts.points && me.points < other.points) {
    const n = CRICKET.find((k) => me.marks[k] >= 3 && other.marks[k] < 3);
    if (n) return bed(n);
  }
  const open = CRICKET.find((k) => me.marks[k] < 3);
  if (open) return bed(open);
  const scoring = other ? CRICKET.find((k) => other.marks[k] < 3) : null;
  return scoring ? bed(scoring) : T(20);
}

/** The label the bot goes for with the next dart of this seat's visit. */
function chooseBed(match, seat) {
  switch (match.game) {
    case 'cricket':
      return cricketBed(match, seat);
    case 'clock': {
      const next = match.summary(seat).next;
      return next >= 1 && next <= 20 ? String(next) : 'BULL';
    }
    case 'countup':
      return T(20);
    default:
      return x01Bed(match, seat);
  }
}

/**
 * Pick one throw. Never throws: a broken match or an unknown level falls back to a plain T20
 * on the medium level.
 * @returns {{x0:number,y0:number,x:number,y:number,speed:number,dur:number,seed:number,target:string}}
 */
export function chooseThrow({ geo, tuning, match, seat, level, random } = {}) {
  const rnd = typeof random === 'function' ? random : Math.random;
  let target;
  try {
    target = chooseBed(match, seat || 0);
  } catch (e) {
    target = T(20);
  }
  const t = parseTarget(target) || parseTarget('T20');
  const sigma = (SIGMA[level] || SIGMA.medium) * geo.Rd;
  const p = targetPoint(geo, t.ring, t.n);
  const w = geo.wall;
  const x = clamp(p.x + gauss(rnd) * sigma, w.x0, w.x1);
  const y = clamp(p.y + gauss(rnd) * sigma, w.y0, w.y1);
  // Release point: the hand moves a little each dart, always on the mat.
  const x0 = clamp(geo.homeX + (rnd() - 0.5) * 0.08 * geo.W, geo.holdMinX, geo.holdMaxX);
  const y0 = clamp(geo.homeY + (rnd() - 0.5) * 0.06 * geo.W, geo.nearFoulY, geo.holdMaxY);
  return {
    x0,
    y0,
    x,
    y,
    speed: tuning.sweetSpeed * geo.s,
    dur: tuning.flightMs,
    seed: Math.floor(rnd() * 2147483647),
    target,
  };
}
