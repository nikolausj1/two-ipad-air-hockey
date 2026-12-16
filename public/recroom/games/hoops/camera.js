// Arcade basketball: the shooter's camera. Pure maths: no DOM, runs under plain node.
// Written by the lead. See docs/rec-room/CONTRACT-hoops.md section 3.
//
// The same kind of camera as cornhole's (and its picture maths is imported from there): a
// pinhole above and behind the shooter, looking down the machine. Its picture is W by L px
// with the shooter at the bottom. The pitch and the distance are the art choices; two things
// are pinned in the picture: the front rail and the backboard's top edge.

import { TUNING, MACHINE } from './tuning.js';

export { project, unproject, scaleAt, pictureMatrix, screenMatrix, mul4 } from '../cornhole/camera.js';

/** The world on one iPad: one screen is the whole picture (so H is half of it and G is 0). */
export function soloWorld(h, refW = 820, refH = 1180) {
  return { W: (h * refW) / refH, H: h / 2, G: 0 };
}

/**
 * @param {{W:number,H:number,G:number}} cfg the picture: W wide, 2H + G long
 * @param {object} tuning
 * @param {'solo'} kind (the two-iPad layouts come with M2)
 * @returns {object} cam, the same shape as cornhole's: { kind, W, L, F, cx, cy, pitch, ex, ey, ez, f, u }
 */
export function makeCamera(cfg, tuning, kind = 'solo') {
  const t = tuning || TUNING;
  const W = cfg.W;
  const L = 2 * cfg.H + cfg.G;
  const pitch = (t.soloPitchDeg * Math.PI) / 180;
  const c = Math.cos(pitch);
  const s = Math.sin(pitch);
  const v0 = t.soloRailFrac * L; // the front rail's middle, (0, 0, 0)
  const v1 = t.soloTopFrac * L; // the backboard's top edge, (0, backY, boardZ1)
  const D = t.soloDist; // depth of the front rail along the view
  const cx = W / 2;
  const cy = L / 2;
  // As cornhole/camera.js: depth is a(P) + D, height in the camera is b(P) + K.
  const a1 = MACHINE.backY * c - MACHINE.boardZ1 * s;
  const b1 = MACHINE.backY * s + MACHINE.boardZ1 * c;
  const FK = (cy - v0) * D;
  const F = ((cy - v1) * (a1 + D) - FK) / b1;
  const K = FK / F;
  return {
    kind,
    W,
    L,
    F,
    cx,
    cy,
    pitch,
    ex: 0,
    ey: -(D * c + K * s),
    ez: D * s - K * c,
    f: [0, c, -s],
    u: [0, s, c],
  };
}
