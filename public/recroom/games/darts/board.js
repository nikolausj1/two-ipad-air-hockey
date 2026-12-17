// Darts: the board. Which bed a point is in, how near a wire it is, where a thrown dart ends
// up, and where to aim for a bed. Pure: no DOM. See docs/rec-room/CONTRACT-darts.md section 2.
//
// The board is upright for the thrower: the 20 is toward -y and the 1 is to its right (+x).
// Angles here run clockwise from the top as the thrower sees it: a = atan2(dx, -dy).

import { bounceChance } from './tuning.js';

/** The numbers clockwise from the top. */
export const NUMBERS = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];

const TAU = Math.PI * 2;
const WEDGE = TAU / 20;
/** Index into NUMBERS of each number. */
const INDEX = {};
NUMBERS.forEach((n, i) => {
  INDEX[n] = i;
});

const MISS = { ring: 'miss', n: 0, mult: 0, score: 0, label: 'MISS' };
const BOUNCE = { ring: 'bounce', n: 0, mult: 0, score: 0, label: 'OUT' };

/** A dart that scored nothing: in the number ring or the wall. A new object each time. */
export const missHit = () => ({ ...MISS });
/** A dart that hit a wire and fell out. A new object each time. */
export const bounceHit = () => ({ ...BOUNCE });

/** The angle of a point about the board's centre, clockwise from the top, 0..2pi. */
function angleOf(dx, dy) {
  let a = Math.atan2(dx, -dy);
  if (a < 0) a += TAU;
  return a;
}

/** Which of the twenty wedges an angle is in: an index into NUMBERS. The 20's wedge straddles the top. */
function wedgeOf(a) {
  return Math.floor(((a + WEDGE / 2) % TAU) / WEDGE) % 20;
}

/**
 * The bed at a point of the lane.
 * @param {object} geo dartsGeometry
 * @param {number} x
 * @param {number} y
 * @returns {{ring:string,n:number,mult:number,score:number,label:string}}
 */
export function hitAt(geo, x, y) {
  const dx = x - geo.bx;
  const dy = y - geo.by;
  const d = Math.hypot(dx, dy);
  const r = geo.rings;
  if (!(d <= r.d1)) return missHit(); // also a NaN
  if (d <= r.bull) return { ring: 'bull', n: 25, mult: 2, score: 50, label: 'BULL' };
  if (d <= r.outer) return { ring: 'outer', n: 25, mult: 1, score: 25, label: '25' };
  const n = NUMBERS[wedgeOf(angleOf(dx, dy))];
  if (d >= r.d0) return { ring: 'double', n, mult: 2, score: 2 * n, label: `D${n}` };
  if (d >= r.t0 && d <= r.t1) return { ring: 'treble', n, mult: 3, score: 3 * n, label: `T${n}` };
  return { ring: 'single', n, mult: 1, score: n, label: String(n) };
}

/** The six wire circles, inside out. */
const circles = (r) => [r.bull, r.outer, r.t0, r.t1, r.d0, r.d1];

/**
 * How far a point is from the nearest wire, px. Infinity for a point outside the face by more
 * than the outer wire could matter (the number ring has no wires).
 */
export function wireDist(geo, x, y) {
  const dx = x - geo.bx;
  const dy = y - geo.by;
  const d = Math.hypot(dx, dy);
  const r = geo.rings;
  if (!(d <= r.d1 + geo.wireW)) return Infinity;
  let best = Infinity;
  for (const c of circles(r)) best = Math.min(best, Math.abs(d - c));
  // The twenty spokes run from the outer bull to the double wire, on the wedge boundaries.
  if (d >= r.outer) {
    const a = angleOf(dx, dy);
    const off = ((a + WEDGE / 2) % WEDGE) - 0; // 0..WEDGE from the boundary behind
    const toSpoke = Math.min(off, WEDGE - off); // radians to the nearer boundary
    best = Math.min(best, d * Math.sin(Math.min(toSpoke, Math.PI / 2)));
  }
  return best;
}

/** A small deterministic generator from a whole-number seed (mulberry32): the same on both iPads. */
function seeded(seed) {
  let a = (Number(seed) || 0) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Where a dart thrown at (x, y) ends up. A dart on a wire either falls out (`bounce`) or is
 * pushed off the wire into the bed its point is nearer. `off`: it missed the board altogether
 * and is in the wall. The same answer for the same arguments on every device.
 * @param {object} geo
 * @param {object} tuning
 * @param {number} x
 * @param {number} y
 * @param {number} seed whole number
 * @returns {{x:number,y:number,hit:object,bounce:boolean,off:boolean}}
 */
export function resolveLanding(geo, tuning, x, y, seed) {
  const w = geo.wall;
  let px = Math.min(w.x1, Math.max(w.x0, Number.isFinite(x) ? x : geo.bx));
  let py = Math.min(w.y1, Math.max(w.y0, Number.isFinite(y) ? y : geo.by));
  const dx = px - geo.bx;
  const dy = py - geo.by;
  const d = Math.hypot(dx, dy);
  const r = geo.rings;
  if (d > geo.R) return { x: px, y: py, hit: missHit(), bounce: false, off: true };
  const ww = geo.wireW;
  if (ww > 0 && wireDist(geo, px, py) < ww) {
    const rnd = seeded(seed);
    if (rnd() < bounceChance(tuning || {})) {
      return { x: px, y: py, hit: bounceHit(), bounce: true, off: false };
    }
    // Pushed off the wire: first off the nearest circle along the radius, then off the nearest
    // spoke around the board. One and a half wire widths is clear of both.
    const clear = 1.5 * ww;
    let rad = d;
    for (const c of circles(r)) {
      if (Math.abs(rad - c) < ww) {
        // The outer wire only pushes inward (outside it is the number ring, a miss, kept as thrown).
        if (c === r.d1 && rad > c) break;
        rad = rad >= c ? c + clear : Math.max(0, c - clear);
        break;
      }
    }
    let a = angleOf(dx, dy);
    if (rad >= r.outer && rad > 0) {
      const off = (a + WEDGE / 2) % WEDGE; // 0..WEDGE from the boundary behind
      const need = Math.asin(Math.min(1, clear / rad));
      if (rad * Math.sin(Math.min(off, Math.PI / 2)) < ww) a += need - off;
      else if (rad * Math.sin(Math.min(WEDGE - off, Math.PI / 2)) < ww) a -= need - (WEDGE - off);
    }
    px = geo.bx + rad * Math.sin(a);
    py = geo.by - rad * Math.cos(a);
  }
  return { x: px, y: py, hit: hitAt(geo, px, py), bounce: false, off: false };
}

/**
 * The middle of a bed, to aim at. `ring`: 'treble', 'double', 'single' (the fat outer single),
 * 'inner' (the thin single between the bull and the trebles), 'outer' (the 25 ring: the point
 * straight above the bull), 'bull'. A number that is not on the board gives the bull.
 * @returns {{x:number,y:number}}
 */
export function targetPoint(geo, ring, n) {
  const r = geo.rings;
  if (ring === 'bull' || !(n in INDEX)) {
    if (ring === 'outer') return { x: geo.bx, y: geo.by - (r.bull + r.outer) / 2 };
    return { x: geo.bx, y: geo.by };
  }
  let rad;
  if (ring === 'treble') rad = (r.t0 + r.t1) / 2;
  else if (ring === 'double') rad = (r.d0 + r.d1) / 2;
  else if (ring === 'inner') rad = (r.outer + r.t0) / 2;
  else rad = (r.t1 + r.d0) / 2;
  const a = INDEX[n] * WEDGE;
  return { x: geo.bx + rad * Math.sin(a), y: geo.by - rad * Math.cos(a) };
}

/**
 * A label as the scorer and the finish hints write them: 'T20', 'D16', 'S5' or '5', '25',
 * 'BULL'. Null for anything else.
 * @returns {{ring:string,n:number}|null}
 */
export function parseTarget(label) {
  const s = String(label == null ? '' : label).trim().toUpperCase();
  if (s === 'BULL' || s === 'B' || s === '50') return { ring: 'bull', n: 25 };
  if (s === '25' || s === 'OB') return { ring: 'outer', n: 25 };
  const m = /^([TDS]?)(\d{1,2})$/.exec(s);
  if (!m) return null;
  const n = Number(m[2]);
  if (!(n in INDEX)) return null;
  return { ring: m[1] === 'T' ? 'treble' : m[1] === 'D' ? 'double' : 'single', n };
}
