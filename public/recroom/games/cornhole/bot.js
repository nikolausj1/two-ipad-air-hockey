// Cornhole computer player: picks one abstract throw (section 6 of the contract) per bag,
// at three levels. Pure: no DOM, no clock, no Math.random. All chance comes through `random`,
// so the same seed gives the same throw. See docs/rec-room/CONTRACT-cornhole.md section 7.
//
// How it works. The ideal throw is found once against the real sim on an empty board: the
// range of throws that end in the hole with a flat spin is a band, and the middle of that
// band is the target. Because `launch` depends on the range only (not on where the hand is),
// moving the hand along y just moves where the bag comes down, so one search at a reference
// spot serves every release spot: the band is stored as the landing distance from the hand
// (landing = range + y), and a hand off to the side just aims at the hole. A breeze is the one
// thing that changes the flight, so the search is repeated per breeze bucket and finds how far
// to lean into it (an aim offset) and where the band sits then. Then the level's error is
// added, like a person's: a bit long or short, a bit left or right, a bit less flat.
// The search is a few dozen sim runs per entry (about 10 ms each); `warm` does it up front.

import { TUNING, isFar } from './tuning.js';
import { createSim } from './sim.js';
import { launch } from './throw.js';

export const LEVELS = ['easy', 'medium', 'hard'];

// What makes a level. All errors are 1 sigma of a roughly normal draw (cut at 2.5 sigma).
//   range: relative error of the range (0.1 is a tenth too long or short)
//   bias: how much it plays short on average (negative): the board drops away behind the hole, so
//     a bag that lands long is lost and one that lands short stays on the board; a careful
//     thrower leaves it short, a good one only a little
//   aim: sideways slope error, dx per dy (0.05 is 5 cm across at a metre)
//   wild: chance of a bad throw, and wildK: how many times bigger its errors are
//   spin: the flat spin it throws with (a flatter bag is calmer on landing), spinErr its spread
//   lean: how much of the breeze's pull it allows for (1 all of it)
// Tuned until the empty-board rates sit in the middle of PRD decision 10's bands.
export const LEVEL_SPEC = {
  easy: { range: 0.17, bias: -0.28, aim: 0.075, wild: 0.1, wildK: 1.6, spin: 0.25, spinErr: 0.3, lean: 0.35 },
  medium: { range: 0.22, bias: -0.11, aim: 0.062, wild: 0.08, wildK: 1.6, spin: 0.6, spinErr: 0.2, lean: 0.7 },
  hard: { range: 0.14, bias: -0.13, aim: 0.04, wild: 0.02, wildK: 1.6, spin: 0.95, spinErr: 0.05, lean: 1 },
};

// The Far view's levels: the throw is three times as long, so the same share of it would miss
// by more and the board is harder to stay on; these are tuned until the empty-board rates sit in
// the same bands as Classic's (node tools/recroom-cornhole-bot-test.mjs --far).
export const FAR_LEVEL_SPEC = {
  easy: { range: 0.07, bias: -0.13, aim: 0.03, wild: 0.1, wildK: 1.6, spin: 0.25, spinErr: 0.3, lean: 0.35 },
  medium: { range: 0.07, bias: -0.075, aim: 0.035, wild: 0.08, wildK: 1.6, spin: 0.6, spinErr: 0.2, lean: 0.7 },
  hard: { range: 0.035, bias: -0.08, aim: 0.02, wild: 0.02, wildK: 1.6, spin: 0.95, spinErr: 0.05, lean: 1 },
};

const HAND_X = 0.03; // the hand's sideways spread, metres (1 sigma)
const HAND_Y_FRAC = 0.66; // how far from the back of the hand zone to the foul line it lets go
const HAND_Y_SPREAD = 0.04; // metres (1 sigma)
const FOUL_MARGIN = 0.05; // never release closer to the line than this
const REF_Y = -0.3; // where the search throws from
const SCAN_STEP = 0.1; // coarse step of the range scan, metres
const SCAN_FROM = 0.8; // range scan limits at the reference spot
const SCAN_TO = 2.6;
const REFINE = 4; // bisection steps for each edge of the band
const WIND_STEP = 0.25; // breeze buckets, as a share of windMax
const SEARCH_SPIN = 1; // the search throws flat

const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Roughly normal from two uniforms, cut at 2.5 sigma. Always consumes two randoms. */
function gauss(random) {
  const u = Math.max(random(), 1e-12);
  const v = random();
  return clamp(Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v), -2.5, 2.5);
}

// ---- the search ------------------------------------------------------------

const cache = new Map(); // tuning key -> { sim, geo, winds: Map(bucket -> entry) }
let builds = 0; // how many band searches have run (for the test)
let runs = 0; // how many sim runs they took

const tuningKey = (tuning) => TUNING_KEYS.map((k) => num(tuning[k], 0)).join('|');
const TUNING_KEYS = Object.keys(TUNING);

function slotFor(tuning) {
  const key = tuningKey(tuning);
  let slot = cache.get(key);
  if (!slot) {
    if (cache.size >= 6) cache.delete(cache.keys().next().value); // a tuning panel being dragged
    const sim = createSim(tuning);
    slot = { sim, geo: sim.geo, winds: new Map() };
    cache.set(key, slot);
  }
  return slot;
}

/** One bag from the reference spot on an empty board: what it ended as, and where it lies. */
function probe(slot, tuning, wind, range, aim) {
  const { sim, geo } = slot;
  sim.clear();
  sim.setWind(wind);
  const shot = launch({ x: 0, y: REF_Y, range, aim, spin: SEARCH_SPIN, roll: 0.5 }, geo, tuning);
  sim.throwBag({ ...shot, owner: 0 });
  let n = 0;
  while (sim.moving && n++ < 4000) sim.step();
  runs++;
  const r = sim.results()[0];
  const c = sim.centre(r.id);
  sim.clear();
  return { hole: r.result === 'hole', result: r.result, x: c.x, y: c.y };
}

/** Where one bag first comes down (its centre at the first landing), for measuring the breeze's carry. */
function probeLanding(slot, tuning, wind, range, aim) {
  const { sim, geo } = slot;
  sim.clear();
  sim.setWind(wind);
  const shot = launch({ x: 0, y: REF_Y, range, aim, spin: SEARCH_SPIN, roll: 0.5 }, geo, tuning);
  const bag = sim.throwBag({ ...shot, owner: 0 });
  let n = 0;
  let down = false;
  while (!down && sim.moving && n++ < 4000) {
    const evs = sim.step();
    if (evs) for (const e of evs) if (e.type === 'land' || e.type === 'off' || e.type === 'hole') down = true;
  }
  runs++;
  const c = sim.centre(bag.id);
  const at = { x: c.x, y: c.y };
  sim.clear();
  return at;
}

/** Finds the band of ranges that end in the hole at this aim: { lo, hi } or null. */
function findBand(slot, tuning, wind, aim, from, to, step) {
  let first = -1;
  let last = -1;
  let r = from;
  let missesAfter = 0;
  for (; r <= to; r += step) {
    if (probe(slot, tuning, wind, r, aim).hole) {
      if (first < 0) first = r;
      last = r;
      missesAfter = 0;
    } else if (first >= 0 && ++missesAfter >= 2) break;
  }
  if (first < 0) return null;
  // Bisect each edge between the last miss and the first hole.
  let lo = first;
  let loMiss = first - step;
  for (let i = 0; i < REFINE; i++) {
    const m = (lo + loMiss) / 2;
    if (probe(slot, tuning, wind, m, aim).hole) lo = m;
    else loMiss = m;
  }
  let hi = last;
  let hiMiss = last + step;
  for (let i = 0; i < REFINE; i++) {
    const m = (hi + hiMiss) / 2;
    if (probe(slot, tuning, wind, m, aim).hole) hi = m;
    else hiMiss = m;
  }
  return { lo, hi };
}

function buildEntry(slot, tuning, bucket) {
  builds++;
  const wind = bucket * WIND_STEP * num(tuning.windMax, 0.9);
  const geo = slot.geo;
  const straight = (geo.holeX - 0) / (geo.holeY - REF_Y); // from x = 0, straight at the hole
  let aim = straight;
  let band = null;
  if (bucket === 0) {
    band = findBand(slot, tuning, 0, aim, SCAN_FROM + (geo.shift || 0), SCAN_TO + (geo.shift || 0), SCAN_STEP);
  } else {
    const calm = getEntry(slot, tuning, 0);
    // Lean: throw at the middle of the calm band and see how far across the breeze has carried
    // the bag when it first comes down (where it comes to rest says more about the slide than
    // about the breeze); turn against it, twice, from the sideways miss.
    const probeR = calm.mid - REF_Y;
    for (let i = 0; i < 2; i++) {
      const p = probeLanding(slot, tuning, wind, probeR, aim);
      aim -= (p.x - geo.holeX) / Math.max(0.5, p.y - REF_Y);
    }
    band = findBand(slot, tuning, wind, aim, calm.mid - REF_Y - 0.4, calm.mid - REF_Y + 0.4, SCAN_STEP);
  }
  if (!band) band = findBand(slot, tuning, wind, aim, SCAN_FROM + (geo.shift || 0), SCAN_TO + (geo.shift || 0), SCAN_STEP / 2.5);
  if (!band) {
    // No way into the hole at all (a tiny hole with a hard breeze): aim for the middle of the board.
    const mid = (geo.boardY0 + geo.holeY) / 2 - REF_Y;
    band = { lo: mid, hi: mid };
  }
  // The band as the distance the bag comes down from the hand; mid is the target.
  const entry = {
    mid: (band.lo + band.hi) / 2 + REF_Y,
    width: band.hi - band.lo,
    lean: aim - straight,
  };
  slot.winds.set(bucket, entry);
  return entry;
}

function getEntry(slot, tuning, bucket) {
  return slot.winds.get(bucket) || buildEntry(slot, tuning, bucket);
}

const bucketOf = (tuning, wind) => {
  const step = WIND_STEP * num(tuning.windMax, 0.9);
  return step > 1e-6 ? Math.round(num(wind, 0) / step) : 0;
};

/**
 * Fill the cache for this tuning and breeze (and for no breeze) so that `chooseThrow` never
 * has to search inside a frame. Takes a few hundred milliseconds on a desktop the first time
 * (about 25 sim runs per breeze), nothing after that. Call it when the game starts and when a
 * new round brings a new breeze.
 * @param {{geo?: object, tuning: object, zone?: object, wind?: number}} a
 * @returns {{mid:number, width:number, lean:number}} the entry for this breeze
 */
export function warm({ tuning, wind = 0 }) {
  const slot = slotFor(tuning);
  getEntry(slot, tuning, 0);
  return getEntry(slot, tuning, bucketOf(tuning, wind));
}

/** For the test: how many band searches and sim runs have been made, and how many tunings are cached. */
export function cacheStats() {
  return { builds, runs, tunings: cache.size };
}

/** For the test: forget everything. */
export function clearCache() {
  cache.clear();
}

// ---- the throw -------------------------------------------------------------

/**
 * One throw for the computer. Always aims for the hole, whatever lies in the way. Consumes
 * exactly ten randoms per call. Searches (slowly) only when `warm` has not been called for
 * this tuning and breeze.
 * @param {{geo: object, tuning: object, zone: {holdMinY:number, rackY:number}, level: 'easy'|'medium'|'hard', random: () => number, wind?: number}} a
 * @returns {{x:number, y:number, range:number, aim:number, spin:number, roll:number}}
 */
export function chooseThrow({ geo, tuning, zone, level, random, wind = 0 }) {
  const spec = isFar(tuning) ? FAR_LEVEL_SPEC : LEVEL_SPEC;
  const lv = spec[level] || spec.medium;
  const rnd = typeof random === 'function' ? random : Math.random;
  const slot = slotFor(tuning);
  const e = getEntry(slot, tuning, bucketOf(tuning, wind));

  // Where the hand lets go: near the middle, about two thirds of the way to the line.
  const holdMin = num(zone && zone.holdMinY, -0.6);
  const x = clamp((rnd() - 0.5) * 2 * HAND_X * 1.2, -geo.holdMaxX, geo.holdMaxX);
  const y = Math.min(
    -FOUL_MARGIN,
    holdMin + (0 - holdMin) * HAND_Y_FRAC + (rnd() - 0.5) * 2 * HAND_Y_SPREAD
  );

  // The error: a bad throw is a bigger one of the same kind.
  const wildK = rnd() < lv.wild ? lv.wildK : 1;
  const gr = gauss(rnd);
  const ga = gauss(rnd);
  const ideal = e.mid - y; // range that brings the bag down on the middle of the band
  const range = ideal * (1 + (lv.bias || 0) + lv.range * wildK * gr);
  const aimAtHole = (num(geo.holeX, 0) - x) / (geo.holeY - y);
  const aim = aimAtHole + e.lean * lv.lean + lv.aim * wildK * ga;
  const spin = clamp(lv.spin + (rnd() - 0.5) * 2 * lv.spinErr, 0, 1) * (rnd() < 0.5 ? -1 : 1);
  return { x, y, range, aim, spin, roll: rnd() };
}
