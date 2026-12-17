// The bowling pin's shape, for the 3D sim's collider and the 3D view's mesh (one table for both).
// Pure: no DOM, safe under plain node. See docs/rec-room/CONTRACT-bowling3d.md section 1.
//
// A regulation ten-pin is 15 in tall and 4.766 in across at the belly (4.5 in up). Its outline,
// as (height, diameter) in inches from the base, follows the published pin drawing closely; here
// both numbers are divided by the pin's height, and the diameter is halved to a radius.

/** A pin's height over the lane's width: 15 in on a lane 41.5 in wide. */
export const PIN_HEIGHT_PER_LANE_W = 15 / 41.5;

/** The pin's mass in kg (3 lb 6 oz). */
export const PIN_MASS_KG = 1.53;

// [height in, diameter in], base to top.
const INCHES = [
  [0, 2.031],
  [0.375, 2.4],
  [0.75, 2.828],
  [1.5, 3.414],
  [2.25, 3.906],
  [3.0, 4.312],
  [3.375, 4.51],
  [3.94, 4.68],
  [4.5, 4.766],
  [5.2, 4.72],
  [5.875, 4.563],
  [6.6, 4.2],
  [7.25, 3.703],
  [7.94, 3.08],
  [8.625, 2.472],
  [9.375, 1.965],
  [10.0, 1.797],
  [10.875, 1.87],
  [11.75, 2.064],
  [12.5, 2.35],
  [13.0, 2.49],
  [13.5, 2.547],
  [14.0, 2.42],
  [14.375, 2.11],
  [14.7, 1.5],
  [14.9, 0.8],
  [15, 0],
];

/**
 * The outline as [h, r] pairs in units of the pin's height: h from 0 (the base) to 1 (the top),
 * r the radius at that height. Base to top. The base is a flat disc of radius PIN_PROFILE[0][1].
 * @type {ReadonlyArray<readonly [number, number]>}
 */
export const PIN_PROFILE = Object.freeze(INCHES.map(([h, d]) => Object.freeze([h / 15, d / 2 / 15])));

/**
 * The pin's radius at height `u` (units of its height, 0..1), by straight lines between the
 * table's points. Not for the sim's step: it is for set-up and for meshes.
 * @param {number} u
 */
export function pinRadiusAt(u) {
  const P = PIN_PROFILE;
  if (u <= 0) return P[0][1];
  if (u >= 1) return 0;
  for (let i = 1; i < P.length; i++) {
    if (u <= P[i][0]) {
      const a = P[i - 1];
      const b = P[i];
      const k = (u - a[0]) / (b[0] - a[0]);
      return a[1] + (b[1] - a[1]) * k;
    }
  }
  return 0;
}

/**
 * The pin's size in lane px for a geometry from `bowlingGeometry`: its height and the factor that
 * turns PIN_PROFILE into px (the same number).
 * @param {{lw:number}} geo
 */
export function pinHeightPx(geo) {
  return geo.lw * PIN_HEIGHT_PER_LANE_W;
}

/**
 * Mass properties of a solid pin of uniform density with this outline, in units of its height
 * and with its mass 1: the centre of mass's height `zc`, and the moments of inertia about its
 * axis (`ia`) and across it through the centre of mass (`it`). Multiply `ia` and `it` by mass
 * times height squared. (A real pin has a denser core low down; uniform density puts the centre
 * of mass within a few hundredths of an inch of a real pin's.)
 */
export function pinMassProps() {
  const n = 600;
  let m = 0;
  let mz = 0;
  let ia = 0;
  let iz2 = 0;
  let ir2 = 0;
  for (let i = 0; i < n; i++) {
    const z = (i + 0.5) / n;
    const r = pinRadiusAt(z);
    const dm = r * r; // pi * r^2 * dz, with pi and dz dropped (they cancel)
    m += dm;
    mz += dm * z;
    ia += 0.5 * r * r * dm;
    ir2 += 0.25 * r * r * dm;
    iz2 += z * z * dm;
  }
  const zc = mz / m;
  return { zc, ia: ia / m, it: ir2 / m + iz2 / m - zc * zc };
}
