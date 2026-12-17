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

import { TUNING, MACHINE, REF_W, REF_H, machineGeometry } from './tuning.js';
import { project, pictureMatrix as cornholePictureMatrix } from '../cornhole/camera.js';
import { warpY } from './bridge.js';

export { project, unproject, scaleAt, screenMatrix, mul4 } from '../cornhole/camera.js';

/**
 * The picture clip matrix (cornhole's), for a camera whose principal point may be off the picture's
 * centre (the two-iPad cameras, whose centre is their own screen's). Adds the offset times the w
 * row to the x and y rows. Never different from cornhole's for the solo camera (its offset is exactly 0).
 */
export function pictureMatrix(cam, near, far, out) {
  const m = cornholePictureMatrix(cam, near, far, out);
  const ox = (2 * cam.cx) / cam.W - 1;
  const oy = 1 - (2 * cam.cy) / cam.L;
  if (ox !== 0 || oy !== 0) {
    m[0] += ox * m[3]; m[4] += ox * m[7]; m[8] += ox * m[11]; m[12] += ox * m[15];
    m[1] += oy * m[3]; m[5] += oy * m[7]; m[9] += oy * m[11]; m[13] += oy * m[15];
  }
  return m;
}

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

/**
 * Two iPads, style "Own hoop": the picture is the one-iPad one, built from the screen alone (never the seam's gap, never the seat).
 * @returns {{ cfg: object, cam: object }}
 */
export function soloCamera(w, h, tuning) {
  const cfg = soloWorld(h, w);
  return { cfg, cam: makeCamera(cfg, tuning, 'solo') };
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
    // the rim's centre, this far down the picture (the pin that takes the backboard's top edge's place when set)
    rimFrac: mix(num(t.soloRimFrac, TUNING.soloRimFrac), num(t.soloTallRimFrac, TUNING.soloTallRimFrac), k),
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
  // the second pin: the rim's centre (0, rimY, rimZ) when `rimFrac` is set (> 0), else the backboard's top edge (0, backY, boardZ1)
  const byRim = fr.rimFrac > 0;
  const v1 = (byRim ? fr.rimFrac : fr.topFrac) * L;
  const pY = byRim ? MACHINE.rimY : MACHINE.backY;
  const pZ = byRim ? MACHINE.rimZ : MACHINE.boardZ1;
  const D = fr.dist; // depth of the front rail along the view
  const cx = W / 2;
  const cy = L / 2;
  // As cornhole/camera.js: depth is a(P) + D, height in the camera is b(P) + K.
  const a1 = pY * c - pZ * s;
  const b1 = pY * s + pZ * c;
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

// ---------------------------------------------------------------------------------------------
// Two iPads (CONTRACT-hoops.md sections 13 to 15)

/** The reference shot: released at (0, 0.12, handZ) at the loft, at the speed that drops it through the rim's centre. */
export function referenceShot(geo, tuning, scale = 1) {
  const t = tuning || TUNING;
  const g = num(t.gravity, TUNING.gravity);
  const loft = (num(t.loftDeg, TUNING.loftDeg) * Math.PI) / 180;
  const y0 = 0.12;
  const R = geo.rimY - y0;
  const h = geo.rimZ - geo.handZ;
  const c = Math.cos(loft);
  const v = Math.sqrt((g * R * R) / (2 * c * c * (R * Math.tan(loft) - h))) * scale;
  return { x: 0, y: y0, z: geo.handZ, vy: v * c, vz: v * Math.sin(loft), g };
}

/**
 * The two cameras of one machine's strip and the bridge's length they need.
 * @param {{W:number,H:number,G:number}} S the STRIP's world: W is half the host's width
 * @param {object} tuning
 * @returns {{ near: object, far: object, len: number }}
 */
export function duoCameras(S, tuning) {
  const t = tuning || TUNING;
  const k = (key) => num(t[key], TUNING[key]);
  const SW = S.W;
  const H = S.H;
  const L = 2 * H + S.G;
  const mk = (kind, pitchDeg, D, F, cy, P, vP, flickScale) => {
    const pitch = (pitchDeg * Math.PI) / 180;
    const c = Math.cos(pitch);
    const s = Math.sin(pitch);
    const K = ((cy - vP) * D) / F;
    return {
      kind, W: SW, L, F, cx: SW / 2, cy, pitch,
      ex: 0,
      ey: P[0] - (D * c + K * s),
      ez: P[1] + D * s - K * c,
      f: [0, c, -s],
      u: [0, s, c],
      tall: 0,
      flickScale,
    };
  };
  const nearD = k('duoNearDist');
  const near = mk('duoNear', k('duoNearPitchDeg'), nearD,
    (nearD * k('duoNearFill') * SW) / (2 * (MACHINE.halfW + 0.03)),
    S.H + S.G + H / 2, [0, 0], S.H + S.G + k('duoNearRailFrac') * H, H / L);
  const farD = k('duoFarDist');
  const farF = (farD * k('duoFarBoardFill') * SW) / (2 * MACHINE.boardHalfW);
  const farAt = (len) => mk('duoFar', k('duoFarPitchDeg'), farD, farF, H / 2, [MACHINE.rimY + len, MACHINE.rimZ], H - k('duoFarRimFrac') * H, 1);

  const forced = k('duoBridge');
  let len = forced;
  if (!(forced > 0)) {
    const geo = machineGeometry();
    const shot = referenceShot(geo, t);
    const need = k('duoCrossTicks');
    const p = { u: 0, v: 0, d: 0 };
    const gap = (l) => crossGap(geo, shot, l, near, farAt(l), H, S.G, p);
    let lo = 0.5, hi = 8;
    if (gap(lo) >= need) hi = lo;
    else {
      for (let i = 0; i < 16; i++) {
        const mid = (lo + hi) / 2;
        if (gap(mid) >= need) hi = mid; else lo = mid;
      }
    }
    len = Math.ceil(hi * 100 - 1e-9) / 100;
  }
  return { near, far: farAt(len), len };
}

/**
 * For a shot and a bridge length: the tick the ball first leaves the near screen's top edge (`out`)
 * and the tick it is first inside the far screen (`in`), as `{ out, in }` (ticks of 1/120 s after the
 * release; -1 when it never happens within three seconds).
 */
export function crossing(geo, shot, len, near, far, H, G, p) {
  const pp = p || { u: 0, v: 0, d: 0 };
  let tOut = -1, tIn = -1;
  for (let i = 1; i <= 360; i++) {
    const tt = i / 120;
    const y = shot.y + shot.vy * tt;
    const z = shot.z + shot.vz * tt - 0.5 * shot.g * tt * tt;
    const yv = warpY(geo, len, y, z);
    if (tOut < 0) {
      project(near, shot.x, yv, z, pp);
      if (pp.v < H + G) tOut = i;
    }
    if (tIn < 0) {
      project(far, shot.x, yv, z, pp);
      if (pp.d > 0 && pp.v < H) tIn = i;
    }
    if (tOut >= 0 && tIn >= 0) break;
    if (z < -1) break;
  }
  return { out: tOut, in: tIn };
}

function crossGap(geo, shot, len, near, far, H, G, p) {
  const c = crossing(geo, shot, len, near, far, H, G, p);
  if (c.out < 0 || c.in < 0) return -1e9; // still on the near screen when it arrives (or never arrives): too short

  return c.in - c.out;
}

// ---------------------------------------------------------------------------------------------
// Two iPads, style "One view" (CONTRACT-hoops.md section 42): ONE pinhole camera for the whole strip

/**
 * The one camera of a machine's strip: both screens and the gap are windows on one picture, so there is
 * one vanishing point and no cut. It stands behind and above the owner's iPad and looks up the long machine.
 * Fitted in closed form (as `duoCameras`), from a pitch and three pinned picture points:
 *   the front rail's foot at `duoOneRailFrac` of the owner's screen, filling `duoOneFill` of the strip's width;
 *   the rim's centre at `duoOneRimFrac` of the far screen past the seam.
 * The bridge's length is then the one for which the backboard is `duoOneBoardFill` of the strip's width
 * (`duoBridge` > 0 forces it). The picture is the strip's: `cam.W` by `cam.L`, principal point at its middle.
 * @param {{W:number,H:number,G:number}} S the STRIP's world
 * @returns {{ cam: object, len: number }}
 */
export function oneCamera(S, tuning) {
  const t = tuning || TUNING;
  const k = (key) => num(t[key], TUNING[key]);
  const SW = S.W;
  const H = S.H;
  const L = 2 * H + S.G;
  const cy = L / 2;
  const th = (k('duoOnePitchDeg') * Math.PI) / 180;
  const c = Math.cos(th);
  const s = Math.sin(th);
  const k1 = (k('duoOneFill') * SW) / (2 * (MACHINE.halfW + 0.03)); // px per metre at the rail
  const vR = S.H + S.G + k('duoOneRailFrac') * H;
  const vM = H - k('duoOneRimFrac') * H;
  const bR = (cy - vR) / k1; // the rail's height over the optical axis
  const rimMid = (cy - vM) / k1;
  // F, the rail's depth and the eye for a bridge of length `len`: null when the pins cannot be met
  const fit = (len) => {
    const dy = MACHINE.rimY + len;
    const da = dy * c - MACHINE.rimZ * s;
    const bM = bR + dy * s + MACHINE.rimZ * c;
    const den = bM - rimMid;
    if (!(den > 1e-9) || !(da > 0)) return null;
    const F = ((cy - vM) * da) / den;
    const D = F / k1;
    if (!(F > 0) || !(D > 0)) return null;
    return { F, D, ey: -(D * c + bR * s), ez: D * s - bR * c };
  };
  const boardFrac = (len, f) => {
    const dy = MACHINE.backY + len;
    const dz = (MACHINE.boardZ0 + MACHINE.boardZ1) / 2;
    return (f.F * 2 * MACHINE.boardHalfW) / (f.D + dy * c - dz * s) / SW;
  };
  const forced = k('duoBridge');
  let len = forced;
  if (!(forced > 0)) {
    const target = k('duoOneBoardFill');
    // the pins are singular where the eye would be at infinity: the smallest bridge is just past that
    const lo0 = (rimMid - bR - MACHINE.rimY * s - MACHINE.rimZ * c) / s + 1e-3;
    let lo = Math.max(0.5, lo0);
    let hi = 14;
    const at = (l) => { const f = fit(l); return f ? boardFrac(l, f) : 9; };
    if (at(lo) <= target) hi = lo;
    else {
      for (let i = 0; i < 60; i++) {
        const mid = (lo + hi) / 2;
        if (at(mid) > target) lo = mid; else hi = mid;
      }
    }
    len = Math.round(hi * 100) / 100;
  }
  let f = fit(len);
  if (!f) { // a forced bridge the pins cannot take: the nearest one that they can
    len = Math.max(len, Math.ceil(((rimMid - bR - MACHINE.rimY * s - MACHINE.rimZ * c) / s + 0.05) * 100) / 100);
    f = fit(len);
  }
  const cam = {
    kind: 'one', W: SW, L, F: f.F, cx: SW / 2, cy, pitch: th,
    ex: 0, ey: f.ey, ez: f.ez,
    f: [0, c, -s], u: [0, s, c],
    tall: 0,
    flickScale: H / L,
    aimK: 1,
  };
  // The aim: throw.js reads the flick's slope in picture px. A world slope per picture slope at the hand,
  // compared with the flat view's near camera, keeps the same flick going the same way.
  cam.aimK = footScale(cam) / footScale(duoCameras(S, t).near);
  return { cam, len };
}

/** World slope per picture slope for a small step at the hand's place on the tray (ky / kx). */
function footScale(cam) {
  const a = project(cam, 0, 0.1, MACHINE.handZ, { u: 0, v: 0, d: 0 });
  const bx = project(cam, 0.01, 0.1, MACHINE.handZ, { u: 0, v: 0, d: 0 });
  const by = project(cam, 0, 0.11, MACHINE.handZ, { u: 0, v: 0, d: 0 });
  return Math.abs(by.v - a.v) / Math.abs(bx.u - a.u);
}
