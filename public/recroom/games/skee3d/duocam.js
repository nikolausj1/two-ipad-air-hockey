// Skee Ball in 3D on two iPads: the camera. Pure maths: no DOM, runs under plain node.
// See docs/rec-room/CONTRACT-skee3d.md section 10 (two iPads).
//
// ONE picture for both screens. The room is W wide and L = 2H + G tall (the host's screen H high at the
// bottom, the gap G, the guest's screen H high at the top), exactly as the classic game's lane.js. A
// base camera looks at the machine and fills that whole picture: the near lane and the ball return on
// the roller's iPad (the bottom), the lane running straight across the seam, the hop and the target
// board on the other iPad (the top). It is FITTED, like the one-device stand camera, from pinned
// picture points rather than placed:
//   - the ball in the hand sits `handFrac` of a screen height above the picture's bottom;
//   - the highest key point (the far hood's lower edge, the board's far corners, the rings) sits
//     `topM` of a screen height below the picture's top;
//   - the first waiting ball in the ball return is inside the picture's width, with a margin;
//   - the board's near edge (and so the hop's lip before it) is on the far iPad, above the seam;
//   - and among the eye positions that do all that (standing height, so the eye is `eyeMin` to `eyeMax`
//     above the lane) the one that makes the target board biggest wins.
//
// Each device draws that same picture turned by an angle `beta`: the host's screen is the bottom H rows
// of the room, the guest's is the top H rows turned half a turn (so its beta is the table's angle plus
// pi). `deviceCamera` makes the camera of one screen from the base camera: the picture is rolled about
// its own centre (so the machine turns on the table as the classic lane does, through every angle) and
// cut to the screen's rows. Every function of camera.js (`project`, `unprojectToPlane`,
// `pictureMatrix`) works on it as it is.

import { keyPoints } from './camera.js';

const DEG = Math.PI / 180;

/** The numbers the fit uses (fractions of the picture's width W or the screen's height H). */
export const DUO = {
  eyeMin: 1.2, // m above the lane
  eyeMax: 2.0,
  backMin: 0.2, // m behind the lane's near end (the eye's y is -back)
  backMax: 4.0,
  pitchMin: 45, // degrees looked down
  pitchMax: 88,
  mx: 0.03, // empty border at the sides, of W
  topM: 0.03, // the highest key point's distance from the picture's top, of H
  handFrac: 0.15, // the hand ball's bottom, this far above the picture's bottom, of H
  lipM: 0.02, // the hop's lip this far above the seam, of H
  topEyeZ: 7, // the straight-down view's eye height
  // 'classic': the classic machine's picture in real 3D (CONTRACT-skee3d.md section 11). A long lens
  // looking down the lane at the classic picture's slant, the lane as wide on the near glass as the
  // classic lane, the marquee wholly on the far glass.
  classicPitch: 42, // degrees looked down: the classic painting is an oblique view of about 39 (heights lean 0.8 up the glass)
  classicDist: 16, // m from the eye to the machine: a little perspective, so the near end is a touch bigger
  classicLane: 0.68, // the lane's width at the hand, of W (the classic lane is 558 px of 820)
  classicHand: 0.07, // the hand ball's centre, at least this far above the picture's bottom, of H (classic: 0.1)
  classicEdge: 0.012, // the board's near edge, this far above the far screen's bottom edge, of H (classic: 0.02)
  classicPitchMin: 36, // the shallowest and steepest looks down the fit may take for a screen's shape
  classicPitchMax: 48,
  classicTop: 0.015, // the marquee's top, at least this far below the picture's top, of H
  classicSide: 0.0, // the machine's widest point (the rails, the glass) within this of the sides, of W
};

/** The picture of two screens: `cfg` is the host's `{ W, H, G }`. */
export function duoWorld(cfg) {
  const W = Math.max(1, +cfg.W || 820);
  const H = Math.max(1, +cfg.H || 1180);
  const G = Math.max(0, +cfg.G || 0);
  return { W, H, G, L: 2 * H + G };
}

function blank() {
  return { kind: 'duo', W: 1, L: 1, F: 1, cx: 0.5, cy: 0.5, pitch: 0, ex: 0, ey: 0, ez: 0, f: [0, 1, 0], u: [0, 0, 1], r: [1, 0, 0], tall: 0, rig: null };
}

function pose(cam, ex, ey, ez, f, u) {
  cam.ex = ex;
  cam.ey = ey;
  cam.ez = ez;
  for (let i = 0; i < 3; i++) {
    cam.f[i] = f[i];
    cam.u[i] = u[i];
  }
  cam.r[0] = f[1] * u[2] - f[2] * u[1];
  cam.r[1] = f[2] * u[0] - f[0] * u[2];
  cam.r[2] = f[0] * u[1] - f[1] * u[0];
  cam.pitch = Math.asin(Math.max(-1, Math.min(1, -f[2])));
  return cam;
}

/** What the picture must show: camera.js's key points without the hood's top corners, plus the ball return. */
export function duoKeyPoints(geo) {
  const all = keyPoints(geo);
  const zTop = geo.hood.max[2];
  const pts = [];
  for (let i = 0; i < all.length; i += 3) {
    if (Math.abs(all[i + 2] - zTop) < 1e-9) continue;
    pts.push(all[i], all[i + 1], all[i + 2]);
  }
  return pts;
}

/** The ball return's two end balls (their outer edges). */
function rackPoints(geo) {
  const r = geo.ballR;
  const out = [];
  for (const k of [0, geo.rack.length - 1]) {
    const b = geo.rack[k];
    out.push(b[0] + r, b[1], b[2]);
  }
  return out;
}

/**
 * Fit the base camera's eye, pitch, focal length and lens shift to the picture. Returns the numbers
 * (`ey`, `ez`, `pitch` rad, `F`, `cy`, and what it measured), never null: a picture no eye can satisfy
 * gets the nearest thing (the lip rule is dropped first, then the eye height).
 * @param {{W:number,H:number,G:number,L:number}} world
 * @param {object} geo
 * @param {'stand'|'top'} [kind]
 */
export function fitDuo(world, geo, kind = 'stand') {
  const { W, H, L } = world;
  const key = duoKeyPoints(geo);
  const rack = rackPoints(geo);
  const topV = DUO.topM * H;
  const handV = L - DUO.handFrac * H;
  const hy = geo.hand[1];
  const hz = geo.hand[2] - geo.ballR;
  // the hop's lip and the board's near edge both stay on the far iPad: the nearer of the two in the
  // picture is the board's near edge at the board's surface (it is lower than the lip)
  const lipY = geo.board.origin[1];
  const lipZ = geo.board.origin[2];
  const boardMid = [0, geo.board.origin[1] + 0.2, 0.2];
  const half = W * (0.5 - DUO.mx);

  function evaluate(ey, ez, pitch, lipRule) {
    const c = Math.cos(pitch);
    const s = Math.sin(pitch);
    let sxMax = 0;
    let svMax = -Infinity;
    for (let i = 0; i < key.length; i += 3) {
      const qy = key[i + 1] - ey;
      const qz = key[i + 2] - ez;
      const d = qy * c - qz * s;
      if (d < 0.1) return null;
      const sx = Math.abs(key[i]) / d;
      const sv = (qy * s + qz * c) / d;
      if (sx > sxMax) sxMax = sx;
      if (sv > svMax) svMax = sv;
    }
    for (let i = 0; i < rack.length; i += 3) {
      const qy = rack[i + 1] - ey;
      const qz = rack[i + 2] - ez;
      const d = qy * c - qz * s;
      if (d < 0.1) return null;
      const sx = Math.abs(rack[i]) / d;
      if (sx > sxMax) sxMax = sx;
    }
    const qyh = hy - ey;
    const qzh = hz - ez;
    const dh = qyh * c - qzh * s;
    if (dh < 0.1) return null;
    const svh = (qyh * s + qzh * c) / dh;
    const dv = svMax - svh;
    if (!(dv > 1e-6)) return null;
    const F = (handV - topV) / dv;
    if (!(F > 0) || F * sxMax > half) return null;
    const cy = topV + F * svMax;
    const ql = lipY - ey;
    const zl = lipZ - ez;
    const dl = ql * c - zl * s;
    if (dl < 0.1) return null;
    const vLip = cy - (F * (ql * s + zl * c)) / dl;
    if (lipRule && vLip > H * (1 - DUO.lipM)) return null;
    const qb = boardMid[1] - ey;
    const zb = boardMid[2] - ez;
    const db = qb * c - zb * s;
    return { ey, ez, pitch, F, cy, scale: F / db, vLip };
  }

  let best = null;
  if (kind === 'top') {
    // straight down, from `topEyeZ`: the eye's y is the centre of the machine's extent
    let y0 = Infinity;
    let y1 = -Infinity;
    for (let i = 1; i < key.length; i += 3) {
      y0 = Math.min(y0, key[i]);
      y1 = Math.max(y1, key[i]);
    }
    const ey = (y0 + y1) / 2;
    best = evaluate(ey, DUO.topEyeZ, Math.PI / 2, true) || evaluate(ey, DUO.topEyeZ, Math.PI / 2, false);
    if (!best) {
      // the width is what limits: keep the eye, shrink F to fit (the near end then runs off the bottom)
      const c = 0;
      let sxMax = 0;
      let svMax = -Infinity;
      for (let i = 0; i < key.length; i += 3) {
        const d = DUO.topEyeZ - key[i + 2];
        sxMax = Math.max(sxMax, Math.abs(key[i]) / d);
        svMax = Math.max(svMax, (key[i + 1] - ey) / d);
      }
      for (let i = 0; i < rack.length; i += 3) sxMax = Math.max(sxMax, Math.abs(rack[i]) / (DUO.topEyeZ - rack[i + 2]));
      const F = half / sxMax;
      best = { ey, ez: DUO.topEyeZ, pitch: Math.PI / 2 + c, F, cy: topV + F * svMax, scale: F / DUO.topEyeZ, vLip: 0 };
    }
  } else {
    for (const lipRule of [true, false]) {
      for (let back = DUO.backMin; back <= DUO.backMax + 1e-9; back += 0.1) {
        for (let ez = DUO.eyeMin; ez <= DUO.eyeMax + 1e-9; ez += 0.1) {
          for (let pd = DUO.pitchMin; pd <= DUO.pitchMax + 1e-9; pd += 1) {
            const r = evaluate(-back, ez, pd * DEG, lipRule);
            if (r && (!best || r.scale > best.scale)) best = r;
          }
        }
      }
      if (best) break;
    }
    if (!best) {
      // nothing fits (a very odd screen): the top view's numbers, tilted a little
      best = fitDuo(world, geo, 'top');
    }
  }
  return best;
}

/**
 * The base camera for the whole picture (the table facing the host: the roller at the bottom).
 * @param {'stand'|'top'} [kind]
 */
export function duoCamera(world, geo, kind = 'stand', out) {
  if (kind === 'classic') return classicCamera(world, geo, out);
  const fit = fitDuo(world, geo, kind);
  const cam = out || blank();
  cam.kind = kind === 'top' ? 'duo-top' : 'duo';
  cam.W = world.W;
  cam.L = world.L;
  cam.F = fit.F;
  cam.cx = world.W / 2;
  cam.cy = fit.cy;
  cam.tall = 0;
  cam.rig = null;
  const c = Math.cos(fit.pitch);
  const s = Math.sin(fit.pitch);
  pose(cam, 0, fit.ey, fit.ez, [0, c, -s], [0, s, c]);
  cam.fit = fit;
  return cam;
}

/** The points the classic picture must hold: the marquee's top corners and the machine's widest points. */
function classicPoints(geo) {
  const hd = geo.hood;
  const top = [];
  for (const x of [hd.min[0], hd.max[0]]) for (const y of [hd.min[1], hd.max[1]]) top.push([x, y, hd.max[2]]);
  const ow = geo.rails.outerX;
  const side = [[-ow, 0, geo.rails.top], [ow, 0, geo.rails.top], [hd.min[0], hd.min[1], hd.min[2]], [hd.max[0], hd.min[1], hd.min[2]]];
  return { top, side };
}

/**
 * The classic picture (CONTRACT-skee3d.md section 11): a fixed look down the lane (`classicPitch`) from
 * far off (`classicDist`), the hand ball pinned near the bottom of the near screen, and the lens as long as
 * it can be with the lane at `classicLane` of the width, the marquee under the far screen's top edge and
 * the machine inside the sides. Returns the camera; `cam.fit` has what it measured.
 */
export function classicCamera(world, geo, out) {
  // the classic's look down, or a little steeper or shallower when the screen's shape needs it: the
  // biggest picture, and of two as big the one nearest the classic's look
  let best = null;
  let bestOff = 0;
  for (let deg = DUO.classicPitchMin; deg <= DUO.classicPitchMax + 1e-9; deg += 1) {
    const t = classicFit(world, geo, deg);
    const off = Math.abs(deg - DUO.classicPitch);
    if (!best || t.F > best.F * 1.002 || (t.F > best.F * 0.998 && off < bestOff)) {
      best = t;
      bestOff = off;
    }
  }
  const cam = out || blank();
  cam.kind = 'duo-classic';
  cam.W = world.W;
  cam.L = world.L;
  cam.F = best.F;
  cam.cx = world.W / 2;
  cam.cy = best.cy;
  cam.tall = 0;
  cam.rig = null;
  pose(cam, 0, best.ey, best.ez, best.f, best.u);
  cam.fit = { F: best.F, limit: best.limit, handPx: best.handPx, laneFrac: best.laneFrac, topPx: best.topPx, pitch: best.pitch, ey: best.ey, ez: best.ez };
  return cam;
}

/** The classic view's fit at one look down (degrees). */
function classicFit(world, geo, deg) {
  const { W, H, L } = world;
  const e = deg * DEG;
  const c = Math.cos(e);
  const s = Math.sin(e);
  // the eye: far back along the view through a point over the middle of the machine
  const ty = (geo.board.origin[1] + 0.2) * 0.5;
  const tz = 0.1;
  const ey = ty - DUO.classicDist * c;
  const ez = tz + DUO.classicDist * s;
  const view = (x, y, z) => {
    const qy = y - ey;
    const qz = z - ez;
    const d = qy * c - qz * s;
    return { d, x: x / d, v: (qy * s + qz * c) / d };
  };
  const hand = view(geo.hand[0], geo.hand[1], geo.hand[2]);
  const B = geo.board;
  const edge = view(0, B.origin[1], B.origin[2]);
  const laneF = (DUO.classicLane * W) / 2 / (geo.lane.halfW / hand.d);
  const pts = classicPoints(geo);
  let vTop = -Infinity;
  for (const p of pts.top) vTop = Math.max(vTop, view(p[0], p[1], p[2]).v);
  let xMax = 0;
  for (const p of pts.side) xMax = Math.max(xMax, Math.abs(view(p[0], p[1], p[2]).x));
  // the board's near edge pinned just above the far screen's bottom edge (the board is never under the
  // bezel); the marquee's top under the far screen's top edge; the hand ball above the near screen's bottom
  const edgeV = H * (1 - DUO.classicEdge);
  const topV = DUO.classicTop * H;
  const handMax = L - DUO.classicHand * H;
  const topF = (edgeV - topV) / (vTop - edge.v);
  const handF = (handMax - edgeV) / (edge.v - hand.v);
  const sideF = (W * (0.5 - DUO.classicSide)) / xMax;
  const F = Math.min(laneF, topF, sideF, handF);
  const cy = edgeV + F * edge.v;
  return {
    F,
    cy,
    ey,
    ez,
    f: [0, c, -s],
    u: [0, s, c],
    limit: F === laneF ? 'lane' : F === topF ? 'marquee' : F === handF ? 'hand' : 'sides',
    handPx: cy - F * hand.v,
    laneFrac: (2 * F * geo.lane.halfW) / hand.d / W,
    topPx: cy - F * vTop,
    pitch: e,
  };
}

/**
 * The camera of one screen. `base` is `duoCamera`'s picture, `beta` the picture's turn on this screen
 * (the table's angle, plus pi on the guest), `vw` and `vh` the screen's CSS size. The result is a
 * picture W wide and `vh / s` tall (s = vw / W), the screen's rows of the turned room: the host's
 * screen starts at room row H + G. Pass `out` to avoid allocating.
 */
export function deviceCamera(base, world, vw, vh, beta, out) {
  const o = out || blank();
  const { W, H, G, L } = world;
  const s = vw / W;
  const cb = Math.cos(beta);
  const sb = Math.sin(beta);
  const snap = (v) => (Math.abs(v) < 1e-12 ? 0 : v);
  const C = snap(cb);
  const S = snap(sb);
  const r = base.r;
  const u = base.u;
  const f = base.f;
  const rx = C * r[0] + S * u[0];
  const ry = C * r[1] + S * u[1];
  const rz = C * r[2] + S * u[2];
  const ux = C * u[0] - S * r[0];
  const uy = C * u[1] - S * r[1];
  const uz = C * u[2] - S * r[2];
  // the principal point turns about the picture's centre
  const dx = base.cx - W / 2;
  const dy = base.cy - L / 2;
  const cx = W / 2 + C * dx - S * dy;
  const cy = L / 2 + S * dx + C * dy;
  o.kind = base.kind;
  o.W = W;
  o.L = vh / s;
  o.F = base.F;
  o.cx = cx;
  o.cy = cy - (H + G);
  o.ex = base.ex;
  o.ey = base.ey;
  o.ez = base.ez;
  o.f = o.f || [0, 0, 0];
  o.u = o.u || [0, 0, 0];
  o.r = o.r || [0, 0, 0];
  o.f[0] = f[0];
  o.f[1] = f[1];
  o.f[2] = f[2];
  o.r[0] = rx;
  o.r[1] = ry;
  o.r[2] = rz;
  o.u[0] = ux;
  o.u[1] = uy;
  o.u[2] = uz;
  o.pitch = base.pitch;
  o.tall = 0;
  o.rig = null;
  return o;
}

/**
 * Between two base cameras of the same picture (the view change), t from 0 to 1. The eye and the lens
 * move linearly, the aim turns the short way (as camera.js `blendCamera`).
 */
export function blendDuo(a, b, t, out) {
  const o = out || blank();
  const mix = (p, q) => p + (q - p) * t;
  o.kind = t < 0.5 ? a.kind : b.kind;
  o.W = a.W;
  o.L = a.L;
  o.F = mix(a.F, b.F);
  o.cx = mix(a.cx, b.cx);
  o.cy = mix(a.cy, b.cy);
  o.tall = 0;
  o.rig = null;
  const f = [mix(a.f[0], b.f[0]), mix(a.f[1], b.f[1]), mix(a.f[2], b.f[2])];
  const fn = Math.hypot(f[0], f[1], f[2]) || 1;
  f[0] /= fn;
  f[1] /= fn;
  f[2] /= fn;
  let ux = mix(a.u[0], b.u[0]);
  let uy = mix(a.u[1], b.u[1]);
  let uz = mix(a.u[2], b.u[2]);
  const dot = ux * f[0] + uy * f[1] + uz * f[2];
  ux -= dot * f[0];
  uy -= dot * f[1];
  uz -= dot * f[2];
  const un = Math.hypot(ux, uy, uz) || 1;
  o.f = o.f || [0, 0, 0];
  o.u = o.u || [0, 0, 0];
  o.r = o.r || [0, 0, 0];
  pose(o, mix(a.ex, b.ex), mix(a.ey, b.ey), mix(a.ez, b.ez), f, [ux / un, uy / un, uz / un]);
  return o;
}

/** A copy of a camera (a blend at t = 0). */
export function copyDuo(a, out) {
  return blendDuo(a, a, 0, out || blank());
}

/** The views a pair of iPads offers, in the order the button steps through them. */
export const DUO_VIEWS = ['classic', 'stand', 'top'];
