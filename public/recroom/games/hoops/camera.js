// Arcade basketball: the shooter's camera. Pure maths: no DOM, runs under plain node.
// Written by the lead. See docs/rec-room/CONTRACT-hoops.md section 3.
//
// The same kind of camera as cornhole's (and its picture maths is imported from there): a
// pinhole above and behind the shooter, looking down the machine. Its picture is W by L px
// with the shooter at the bottom. The pitch and the distance are the art choices; two things
// are pinned in the picture: the front rail and the backboard's top edge.
//
// Tall screens (CONTRACT.md 38.2, worker H): on one device whose screen is taller than
// 820 : 1180 the picture is the screen itself, and the camera blends towards the `soloTall*`
// tuning by `tallness` (0 at 820 : 1180 and wider, so nothing changes there; 1 at a phone).

import { TUNING, MACHINE, REF_W, REF_H } from './tuning.js';

export { project, unproject, scaleAt, pictureMatrix, screenMatrix, mul4 } from '../cornhole/camera.js';

/** The screen shape at which the tall camera is fully in (a 9 : 19.5 phone, 375 x 812 and its kin). */
export const TALL_ASPECT = 2.16;

/**
 * The world on one device: one screen is the whole picture (so H is half of it and G is 0).
 * With the screen's width `w` and a screen taller than 820 : 1180, the picture is the screen's
 * own shape; otherwise (or without `w`) it is 820 : 1180 as tall as the screen, as before.
 */
export function soloWorld(h, w) {
  const refW = (h * REF_W) / REF_H;
  const W = Number.isFinite(w) && w > 0 && w < refW ? w : refW;
  return { W, H: h / 2, G: 0 };
}

/** 0 for a picture 820 : 1180 or wider, rising to 1 at TALL_ASPECT (and held there beyond). */
export function tallness(cfg) {
  const L = 2 * cfg.H + cfg.G;
  const a = L / cfg.W;
  const a0 = REF_H / REF_W;
  const t = (a - a0) / (TALL_ASPECT - a0);
  return t <= 1e-9 ? 0 : t >= 1 ? 1 : t;
}

const num = (v, d) => (Number.isFinite(v) ? v : d);
const mix = (a, b, t) => a + (b - a) * t;

/** The four camera numbers for this picture (the iPad's, blended to the phone's by tallness). */
export function soloFraming(cfg, tuning) {
  const t = tuning || TUNING;
  const k = tallness(cfg);
  return {
    tall: k,
    pitchDeg: mix(t.soloPitchDeg, num(t.soloTallPitchDeg, TUNING.soloTallPitchDeg), k),
    dist: mix(t.soloDist, num(t.soloTallDist, TUNING.soloTallDist), k),
    railFrac: mix(t.soloRailFrac, num(t.soloTallRailFrac, TUNING.soloTallRailFrac), k),
    topFrac: mix(t.soloTopFrac, num(t.soloTallTopFrac, TUNING.soloTallTopFrac), k),
    flickScale: mix(1, num(t.soloTallFlick, TUNING.soloTallFlick), k),
  };
}

/**
 * @param {{W:number,H:number,G:number}} cfg the picture: W wide, 2H + G long
 * @param {object} tuning
 * @param {'solo'} kind (the two-iPad layouts come with M2)
 * @returns {object} cam, the same shape as cornhole's: { kind, W, L, F, cx, cy, pitch, ex, ey, ez, f, u },
 *   plus `tall` (0..1) and `flickScale` (throw.js divides the finger's speed by it).
 */
export function makeCamera(cfg, tuning, kind = 'solo') {
  const W = cfg.W;
  const L = 2 * cfg.H + cfg.G;
  const fr = soloFraming(cfg, tuning);
  const pitch = (fr.pitchDeg * Math.PI) / 180;
  const c = Math.cos(pitch);
  const s = Math.sin(pitch);
  const v0 = fr.railFrac * L; // the front rail's middle, (0, 0, 0)
  const v1 = fr.topFrac * L; // the backboard's top edge, (0, backY, boardZ1)
  const D = fr.dist; // depth of the front rail along the view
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
    tall: fr.tall,
    flickScale: fr.flickScale,
  };
}

/**
 * The same camera turned to `pitch` (radians) with its eye at (0, ey, ez): the picture's size
 * and focal length kept. For the glide down to the machine's front (front.js).
 */
export function poseCamera(cam, pitch, ey, ez, out) {
  const o = out || { ...cam };
  const c = Math.cos(pitch);
  const s = Math.sin(pitch);
  o.kind = cam.kind;
  o.W = cam.W;
  o.L = cam.L;
  o.F = cam.F;
  o.cx = cam.cx;
  o.cy = cam.cy;
  o.pitch = pitch;
  o.ex = 0;
  o.ey = ey;
  o.ez = ez;
  o.f = [0, c, -s];
  o.u = [0, s, c];
  o.tall = cam.tall;
  o.flickScale = cam.flickScale;
  return o;
}
