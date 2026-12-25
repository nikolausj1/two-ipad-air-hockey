// Cornhole: where a bag may not come to rest in the Far view. The Far camera is low and sees the
// cooler, the chair and the beach things close behind and beside the board, and Cosmic's few cabinets
// far off to the sides (out of a bag's reach: behind that board the glass floor is open);
// the sim knows only the board and the ground, so a bag thrown into one of them would lie inside it,
// plain to see. In Far each scene's things are boxes the sim's bags stop against (sim.setKeepOut):
// a bag lands on top of a low one or thumps into its side and drops beside it. Classic has none, so
// its sim, numbers and pictures are as they were.
//
// The boxes come from each scene's own module (FAR_KEEP_OUT, before the Far shift, next to the
// constants that place the things), moved down the yard by geo.shift as everything else is.

import { FAR_KEEP_OUT as YARD } from './props.js';
import { FAR_KEEP_OUT as BEACH } from './beach.js';
import { FAR_KEEP_OUT as ARCADE } from './arcade.js';

const BY_LOOK = [YARD, BEACH, ARCADE]; // tuning.js LOOKS order: Backyard, Beach, Cosmic

/**
 * The keep-out boxes for a scene in world metres: [x0, x1, y0, y1, top] each, in a fixed order.
 * Empty in Classic (no shift) and for a scene with none.
 * @param {number} look tuning.js LOOKS index
 * @param {object} geo yardGeometry(tuning)
 * @returns {number[][]}
 */
export function keepOutFor(look, geo) {
  const s = geo && geo.shift > 0 ? geo.shift : 0;
  const list = s ? BY_LOOK[look] : null;
  if (!list) return [];
  return list.map((b) => [b[0], b[1], b[2] + s, b[3] + s, b[4]]);
}
