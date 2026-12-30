// Ping Pong, the view: pieces all three scenes put in their rooms.

import { COURT } from './court.js';
import { ABOVE_EYE } from './view-layout.js';

const { W, L, NET_H, NET_OVER } = COURT;
export const POST_X = W / 2 + NET_OVER - 0.006;

/** The two net posts with their arms and screw clamps on the table's edge. */
export function netPosts(o, mat) {
  for (const x of [-1, 1]) {
    o.rod(0, [x * POST_X, 0, -0.03], [x * POST_X, 0, NET_H + 0.001], 0.0085, mat);
    o.rod(0, [x * (W / 2 - 0.03), 0, -0.036], [x * POST_X, 0, -0.03], 0.0085, mat);
    o.box(0, [x * (W / 2 - 0.012), 0, 0.002], [0.026, 0.03, 0.002], mat, 0.001);
    o.box(0, [x * (W / 2 + 0.013), 0, -0.018], [0.006, 0.024, 0.026], mat, 0.002);
    o.rod(0, [x * (W / 2 - 0.02), 0, -0.095], [x * (W / 2 - 0.02), 0, -0.04], 0.008, mat);
  }
}

/** Above, Arcade: the side barriers stand where the screen's edge shows their tops, but never nearer the table than this. */
export const sideBarrierX = (lay) => Math.max(1.13, Math.min(3.2, lay.halfX - 0.05));

/**
 * Above: where the score boards lie, so that they show at a set place on the screen. Each player reads
 * the one at their own end: the near one here, and on one device the far one, turned round. Where the far
 * player is the computer (floor: 'near') there is only the near one, larger: it has both scores on it.
 * { c middle, r half side to the reader's right, u half side up the numbers, near }
 */
export function boardPlaces(lay, z) {
  const k = (ABOVE_EYE - z) / ABOVE_EYE; // a point at height z shows at 1 / k of its place
  const one = lay.duo || lay.nearFloor;
  const w0 = lay.nearFloor ? Math.min(0.48, Math.max(0.4, 128 / lay.s)) : one ? Math.min(0.52, Math.max(0.4, 128 / lay.s)) : 0.40;
  const hw = w0 / 2, hh = w0 / 4;
  const edge = -lay.halfX;
  const beside = lay.halfX > W / 2 + w0 + 0.3; // a wide screen has floor beside the table: clear of the paddle
  // Against the computer: right in the corner, out of the paddle's way, but clear of the foot of Arcade's barrier.
  const foot = -sideBarrierX(lay) * (ABOVE_EYE / (ABOVE_EYE + COURT.H)) + 0.03;
  const x = (lay.nearFloor ? Math.max(edge + 0.05, foot, -COURT.REACH_X - 0.05 - w0) : beside ? -W / 2 - w0 - 0.2 : Math.max(edge + 0.05, -W / 2 - 0.02)) + hw;
  const room = -L / 2 - lay.bottomY; // floor behind the end line
  const y = lay.nearFloor ? lay.bottomY + hh + 0.075 : lay.duo ? -L / 2 - Math.min(room - hh - 0.3, 0.86) : -L / 2 - Math.max(hh + 0.075, room / 2);
  const ey = lay.eyeY || 0; // the camera's foot: over the net, but on two devices
  const near = { c: [x * k, ey + (y - ey) * k, z], r: [hw * k, 0, 0], u: [0, hh * k, 0], near: true };
  if (one) return [near];
  return [near, { c: [-x * k, -y * k, z], r: [-hw * k, 0, 0], u: [0, -hh * k, 0], near: false }];
}
export function boardBoxes(o, boards, mat, thick, edge = 0.012, tag = 0) {
  for (const b of boards) o.box(2, [b.c[0], b.c[1], b.c[2] - thick - 0.002], [Math.abs(b.r[0]) + edge, Math.abs(b.u[1]) + edge, thick], mat, 0.008, 0, tag);
}
