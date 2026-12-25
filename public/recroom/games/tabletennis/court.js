// Ping Pong: the table's real measurements, shared by the physics, the views and the runner.
// World units are metres, seconds and radians.
//   x  across the table, 0 on the centre line
//   y  along the table, 0 at the net; the host plays from +y, the guest from -y
//   z  up, 0 on the playing surface (the floor is at -COURT.H)

export const COURT = Object.freeze({
  L: 2.74,        // length
  W: 1.525,       // width
  H: 0.76,        // the playing surface above the floor
  NET_H: 0.1525,  // the net's height
  NET_OVER: 0.1525, // how far the net runs past each side line
  BALL_R: 0.02,
  PADDLE_R: 0.085, // the blade, as a disc
  // Where a paddle may go (the host's numbers; the guest's are mirrored in y):
  REACH_X: 1.15,   // |x| at most
  REACH_NEAR: 0.22, // no nearer the net than this
  REACH_FAR: 2.15, // no farther from the net than this (0.78 behind the end line)
});

/** +1 for the host's end, -1 for the guest's. */
export const endOf = (side) => (side === 'guest' ? -1 : 1);
/** The side whose half holds y (the net itself, y 0, counts as neither). */
export const halfOf = (y) => (y > 0 ? 'host' : y < 0 ? 'guest' : null);
export const other = (side) => (side === 'host' ? 'guest' : 'host');
