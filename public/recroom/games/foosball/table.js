// Foosball: the table's measurements, shared by the physics, the views and the runner.
// See docs/rec-room/CONTRACT-foosball.md section 3. World units are metres, seconds and radians.
//
//   x  across the table, 0 on the centre line. Nothing is mirrored for a side: a rod's slide is world x.
//   y  along the table, 0 on the halfway line. The host defends the goal at +y and shoots towards -y;
//      the guest defends -y and shoots towards +y.
//   z  up, 0 on the playfield (the floor is at -TABLE.H).
//
// The table is a real one: a 1.20 by 0.68 m playfield, eight rods 0.15 m apart, eleven men a side
// (1 goalie, 2 defenders, 5 midfielders, 3 attackers), a 35 mm ball.
//
// The seam. On two devices laid end to end the halfway line is under the plastic between the screens.
// That strip is real table: a match on two devices is made with `gap` metres of extra playfield let in
// at the halfway line, so everything on a half moves gap / 2 away from the centre. One device: gap 0.
// Always go through geometry(gap), rodY and goalY; never add TABLE.L / 2 yourself.

export const TABLE = Object.freeze({
  L: 1.2, // playfield, goal line to goal line (before the seam's gap)
  W: 0.68, // playfield, wall to wall
  H: 0.8, // the playfield above the floor
  WALL_H: 0.105, // the walls above the playfield
  RAIL: 0.032, // the side walls' thickness
  END: 0.1, // the cabinet beyond each goal line: the goal box and the end board
  GOAL_W: 0.205, // the goal mouth
  GOAL_H: 0.085,
  GOAL_D: 0.065, // the box behind the mouth
  BALL_R: 0.0175,
  ROD_Z: 0.082, // a rod's axis above the playfield
  ROD_R: 0.008,
  ROD_GAP: 0.15, // from one rod to the next
  ROD_OUT: 0.2, // the room's miniature only: where a centred rod's handle ends, outside the cabinet. The game's
  // view puts each handle at the cabinet's edge + that rod's travel + 16 mm, so it never runs into the cabinet.
  CORNER: 0.09, // each corner has a ramp this long along both walls that rolls a ball back into play
});

// One man. He hangs from the rod's axis: LEG down to the toe, HEAD up to the crown.
export const MAN = Object.freeze({
  W: 0.026, // across (along the rod)
  T: 0.016, // front to back at the foot
  LEG: 0.07, // axis to the toe: the toe clears the playfield by ROD_Z - LEG
  HEAD: 0.048, // axis to the top of the head
  A_MAX: 1.35, // a rod turns this far each way and no farther (no spinning)
  A_CLEAR: 0.84, // from this angle the foot is above the ball: it rolls under
});

// A side's four rods, always in this order. `u` is the rod line's distance from the halfway line towards
// the side's own goal (the attack rod is on the other half, so its u is negative). `men` are the men's
// places along the rod at slide 0. `travel` is how far the rod slides each way before its bumper meets
// the wall.
export const RODS = Object.freeze([
  Object.freeze({ kind: 'goalie', u: 0.525, men: Object.freeze([0]), travel: 0.14 }),
  Object.freeze({ kind: 'defense', u: 0.375, men: Object.freeze([-0.12, 0.12]), travel: 0.189 }),
  Object.freeze({ kind: 'midfield', u: 0.075, men: Object.freeze([-0.24, -0.12, 0, 0.12, 0.24]), travel: 0.069 }),
  Object.freeze({ kind: 'attack', u: -0.225, men: Object.freeze([-0.185, 0, 0.185]), travel: 0.124 }),
]);
export const GOALIE = 0, DEFENSE = 1, MIDFIELD = 2, ATTACK = 3;

// The two handles a person holds (CONTRACT-foosball section 6): which rods each one works.
export const HANDLES = Object.freeze({ def: Object.freeze([GOALIE, DEFENSE]), off: Object.freeze([MIDFIELD, ATTACK]) });

export const SIDES = Object.freeze(['host', 'guest']);
/** +1 for the host's end, -1 for the guest's. */
export const endOf = (side) => (side === 'guest' ? -1 : 1);
export const other = (side) => (side === 'host' ? 'guest' : 'host');
/** The side whose half holds y (the halfway line itself counts as neither). */
export const halfOf = (y) => (y > 0 ? 'host' : y < 0 ? 'guest' : null);
/** The side a rod's handle is on: +1 world +x, -1 world -x. Each player's handles are on their right. */
export const handleX = (side) => (side === 'guest' ? 1 : -1);

/** World y of `side`'s rod `i` (0 goalie .. 3 attack) on a table with `gap` metres let in at halfway. */
export function rodY(side, i, gap = 0) {
  const u = RODS[i].u;
  return endOf(side) * (u + (u < 0 ? -gap / 2 : gap / 2));
}
/** World y of the goal line `side` defends. */
export const goalY = (side, gap = 0) => endOf(side) * (TABLE.L / 2 + gap / 2);
/** The playfield's whole length on such a table. */
export const lengthOf = (gap = 0) => TABLE.L + gap;

/**
 * A man's foot in the world: the point `r` metres down the leg from the rod's axis, for a rod at angle
 * `a`. a = 0 hangs straight down; a > 0 swings the feet towards the other side's goal (a kick); a < 0
 * swings them back towards the man's own goal.
 */
export function footOf(side, i, gap, a, r = MAN.LEG) {
  return { dy: -endOf(side) * r * Math.sin(a), z: TABLE.ROD_Z - r * Math.cos(a) };
}

/** All eight rod lines, from the host's goal to the guest's: [{ side, i, kind, y }]. */
export function rodLines(gap = 0) {
  const out = [];
  for (const side of SIDES) for (let i = 0; i < RODS.length; i++) out.push({ side, i, kind: RODS[i].kind, y: rodY(side, i, gap) });
  return out.sort((p, q) => q.y - p.y);
}
