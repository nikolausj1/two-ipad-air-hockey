// Skee Ball in 3D: the flick. A finger on the screen in, a launch for `sim.roll` out. Pure: no DOM.
// Written by package A. See docs/rec-room/CONTRACT-skee3d.md section 5.
//
// The finger is turned into a point on the lane's plane (camera.js `unprojectToPlane`), in whichever
// camera is in use ('stand' or 'top'; the 'ball' view throws from the stand camera: the runner gives
// that camera). The held ball follows the finger, clamped between the rails and behind the foul line.
// The release is the finger's velocity over the last 80 ms. Its direction is the finger's direction
// on the lane's plane (so the view's perspective is honoured). Its size is read in screen heights a
// second, as games/hoops/throw.js does, so a flick feels the same in every view: the comfortable
// flick of each screen (about 250 px in 120 ms on a 390 x 844 phone, 380 px in 120 ms on an 820 x
// 1180 iPad: 2.47 and 2.68 screen heights a second, by the camera's `tall`) leaves at
// `THROW.speed40`, the speed at which a centred roll finds the 40 (tools/recroom-skee3d-test.mjs
// proves that figure against the sim), and speed goes as the finger's speed to the power `curve`,
// so a flick 10% harder is only 6% faster and the bands are not a knife edge.
// A path that bends puts side spin on the ball; a straight one puts none.

import { unprojectToPlane, project } from './camera.js';

/** The flick's constants (not tuning: they are how a finger feels, not how a ball rolls). */
export const THROW = {
  windowMs: 80, // the velocity is the finger's over this long before the lift
  stillMs: 60, // finger still for this long before the lift: no velocity (a put-down)
  gapMs: 32, // no events for this long: the finger was resting
  frameMs: 16, // a resting finger is taken to have started moving this long before its next event
  keepMs: 400, // history kept
  moveEps: 0.5, // px: less than this is the same place
  bendMs: 140, // the path's bend is read over this long before the lift
  bendMinLen: 0.1, // of the picture's height: a flick shorter than this has no bend
  bendMinLeg: 0.025, // of the picture's height: each half of the path must be this long to give an angle
  // The turn is measured between the first and last thirds of the path, which is about a third of
  // the angle the finger's path turns through in all: 0.07 here is about 12 degrees of real bend.
  bendDead: 0.07, // rad of measured turn the path may have and still count as straight
  bendGain: 90, // rad/s of spin for each rad of measured turn beyond the dead zone
  maxSpin: 30, // rad/s: the most side spin a flick can give (the sim: about 0.23 m of curve across the lane)
  minSpeed: 1.0, // m/s: slower than this is a put-down, not a throw
  minForward: 0.5, // cos of the angle the flick may stray from straight up the lane
  speed40: 3.3, // m/s: where a centred roll finds the 40 (sim.js, tuning.js as shipped)
  comfyPad: 2.68, // screen heights a second of a comfortable flick on an 820 x 1180 iPad (380 px in 120 ms)
  comfyPhone: 2.47, // and on a 390 x 844 phone (250 px in 120 ms)
  comfyMs: 120,
  curve: 0.65, // launch speed goes as (finger speed over the comfortable flick) to this power
  pickMinPx: 44, // the finger picks the ball up within this many px of it (at least)
  pickBalls: 3, // or this many ball radii on screen
  overSlack: 0.0, // m: the finger this far past the foul line is over it
};

const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Least-squares velocity (units/s) of the samples (field `a`, `b`) with from <= t <= to; null when
 * too few or too brief.
 */
function fit(samples, from, to, fa, fb, needOk) {
  let n = 0;
  let mt = 0;
  let ma = 0;
  let mb = 0;
  for (const s of samples) {
    if ((needOk && !s.ok) || s.t < from || s.t > to) continue;
    n++;
    mt += s.t;
    ma += s[fa];
    mb += s[fb];
  }
  if (n < 2) return null;
  mt /= n;
  ma /= n;
  mb /= n;
  let stt = 0;
  let sta = 0;
  let stb = 0;
  let tmin = Infinity;
  let tmax = -Infinity;
  for (const s of samples) {
    if ((needOk && !s.ok) || s.t < from || s.t > to) continue;
    const dt = s.t - mt;
    stt += dt * dt;
    sta += dt * (s[fa] - ma);
    stb += dt * (s[fb] - mb);
    if (s.t < tmin) tmin = s.t;
    if (s.t > tmax) tmax = s.t;
  }
  if (tmax - tmin < 8 || stt < 1e-9) return null;
  return [(sta / stt) * 1000, (stb / stt) * 1000];
}

/**
 * The side spin a path gives: the turn between the first and last thirds of the points within the
 * last `bendMs`, read on the screen (what the finger drew, in whichever view). Exactly 0 inside the
 * dead zone, and for a path shorter than `bendMinLen` of the picture's height `L`.
 * @returns {number} rad/s about z: negative when the path turns right (clockwise), and the ball curves right
 */
export function bendSpin(samples, tEnd, L = 1180) {
  const pts = [];
  for (const s of samples) if (s.t >= tEnd - THROW.bendMs && s.t <= tEnd) pts.push(s);
  if (pts.length < 6) return 0;
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].sx - pts[i - 1].sx, pts[i].sy - pts[i - 1].sy);
  if (len < THROW.bendMinLen * L) return 0;
  const k = Math.floor(pts.length / 3);
  const cen = (a, b) => {
    let x = 0;
    let y = 0;
    for (let i = a; i < b; i++) {
      x += pts[i].sx;
      y -= pts[i].sy; // screen y runs down: flip it, so a turn to the right is clockwise
    }
    return [x / (b - a), y / (b - a)];
  };
  const A = cen(0, k);
  const B = cen(k, pts.length - k);
  const C = cen(pts.length - k, pts.length);
  const ax = B[0] - A[0];
  const ay = B[1] - A[1];
  const bx = C[0] - B[0];
  const by = C[1] - B[1];
  const minLeg = THROW.bendMinLeg * L;
  if (Math.hypot(ax, ay) < minLeg || Math.hypot(bx, by) < minLeg) return 0;
  const th = Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
  const mag = Math.abs(th) - THROW.bendDead;
  if (mag <= 0) return 0;
  return Math.sign(th) * Math.min(THROW.maxSpin, THROW.bendGain * mag);
}

/**
 * @param {{ world: {L:number, H?:number, W?:number, tall?:number}, geo: object, tuning?: object }} o
 */
export function createThrow({ world, geo, tuning }) {
  let wld = world;
  let view = 'stand';
  let cam = null;
  let enabled = true;
  let holding = false;
  let samples = [];
  let reason = null;
  let overLine = false;
  const hand = [geo.hand[0], geo.hand[1], geo.hand[2]];
  const held = [hand[0], hand[1], hand[2]];
  const r = geo.ballR;
  const maxSpeed = num(tuning && tuning.maxSpeed, geo.tuning ? geo.tuning.maxSpeed : 9);
  const lanePlane = geo.planes.lane;
  const tmp = { x: 0, y: 0, z: 0, ok: false };
  const tmpP = { u: 0, v: 0, d: 0 };
  const xLim = geo.lane.halfW - r;
  const yLo = r;
  const yHi = geo.foulY - r; // a held ball stays wholly behind the line

  function lane(sx, sy, out) {
    if (!cam) {
      out.ok = false;
      return out;
    }
    const p = unprojectToPlane(cam, sx, sy, lanePlane, tmp);
    out.ok = p.ok;
    out.X = p.x;
    out.Y = p.y;
    return out;
  }

  function push(sx, sy, t) {
    const last = samples[samples.length - 1];
    if (last && t < last.t) t = last.t;
    if (last && t - last.t > THROW.gapMs) {
      samples.push({ ...last, t: t - THROW.frameMs });
    }
    const s = { sx, sy, t, X: 0, Y: 0, ok: false };
    lane(sx, sy, s);
    samples.push(s);
    const cut = t - THROW.keepMs;
    let i = 0;
    while (i < samples.length - 2 && samples[i].t < cut) i++;
    if (i > 0) samples = samples.slice(i);
  }

  function place(s) {
    if (!s || !s.ok) return;
    held[0] = clamp(s.X, -xLim, xLim);
    held[1] = clamp(s.Y, yLo, yHi);
    held[2] = r;
    overLine = s.Y > geo.foulY + THROW.overSlack;
  }

  /** The comfortable flick of this screen, px a second (picture px; the picture is the screen's shape). */
  function comfyPx() {
    const tall = clamp(num(wld.tall, num(cam && cam.tall, 0)), 0, 1);
    const comfy = THROW.comfyPad + (THROW.comfyPhone - THROW.comfyPad) * tall; // screen heights a second
    return comfy * num(wld.L, num(cam && cam.L, 1180));
  }

  /** The finger's release: `{ dir: [dx, dy] unit on the lane, px }` px a second on the screen; null when still or unknown. */
  function releaseVelocity(tMs) {
    const last = samples[samples.length - 1];
    if (!last) return null;
    let arrive = last.t;
    for (let i = samples.length - 2; i >= 0; i--) {
      const s = samples[i];
      if (Math.abs(s.sx - last.sx) > THROW.moveEps || Math.abs(s.sy - last.sy) > THROW.moveEps) break;
      arrive = s.t;
    }
    if (tMs - arrive >= THROW.stillMs) return null;
    const sv = fit(samples, tMs - THROW.windowMs, tMs, 'sx', 'sy', false);
    const lv = fit(samples, tMs - THROW.windowMs, tMs, 'X', 'Y', true);
    if (!sv || !lv) return null;
    const ln = Math.hypot(lv[0], lv[1]);
    if (!(ln > 1e-9)) return null;
    return { dir: [lv[0] / ln, lv[1] / ln], px: Math.hypot(sv[0], sv[1]) };
  }

  const th = {
    get enabled() {
      return enabled;
    },
    set enabled(v) {
      enabled = !!v;
      if (!enabled && holding) th.cancel();
    },

    /** A ball is under the finger. */
    get holding() {
      return holding;
    },

    /** Where the held ball is, for drawing: `[x, y, z]` on the lane (clamped to the rails and behind the foul line); null when none is held. */
    get held() {
      return holding ? held : null;
    },

    /** The finger is past the foul line right now (the runner may show the line red). */
    get overLine() {
      return holding && overLine;
    },

    /** Why the last `up` made no throw: 'slow' (a put-down), 'direction' (not up the lane), 'foul' (carried over the line); null after a throw. */
    get reason() {
      return reason;
    },

    /** The comfortable flick of the screen in use, px a second (for the tests and the dev page). */
    get comfy() {
      return comfyPx();
    },

    /** The launch speed a finger speed (px a second) gives, m/s (before the clamp to the top speed). */
    speedFor(px) {
      return px > 0 ? THROW.speed40 * Math.pow(px / comfyPx(), THROW.curve) : 0;
    },

    get view() {
      return view;
    },

    /** Where the next ball waits (default `geo.hand`); a held ball starts there. */
    setHand(p) {
      hand[0] = p[0];
      hand[1] = p[1];
      hand[2] = p[2];
    },

    /** The view and the camera in use (for 'ball', the stand camera); recalibrates the flick for this screen. */
    setView(v, c, w) {
      view = v;
      cam = c;
      if (w) wld = w;
      if (holding) th.cancel();
    },

    /** Does a touch at (x, y) pick the ball up? Picture px. */
    near(x, y) {
      if (!cam) return false;
      const p = project(cam, hand[0], hand[1], hand[2], tmpP);
      if (!(p.d > 0)) return false;
      const rad = Math.max(THROW.pickMinPx, THROW.pickBalls * (cam.F * r) / p.d);
      return Math.hypot(x - p.u, y - p.v) <= rad;
    },

    /** A finger goes down. True when it picked the ball up. */
    down(x, y, tMs) {
      if (!enabled || holding || !cam || !th.near(x, y)) return false;
      holding = true;
      reason = null;
      samples = [];
      held[0] = hand[0];
      held[1] = hand[1];
      held[2] = hand[2];
      push(x, y, tMs);
      overLine = false;
      return true;
    },

    move(x, y, tMs) {
      if (!holding) return;
      push(x, y, tMs);
      place(samples[samples.length - 1]);
    },

    /**
     * The finger lifts. A launch `{ pos, vel, spin }` for `sim.roll`, or null (then `reason` says why:
     * the ball goes back to the hand).
     */
    up(x, y, tMs) {
      if (!holding) return null;
      if (Number.isFinite(x) && Number.isFinite(y)) {
        const last = samples[samples.length - 1];
        if (!last || Math.abs(last.sx - x) > 1e-9 || Math.abs(last.sy - y) > 1e-9) push(x, y, tMs);
        place(samples[samples.length - 1]);
      }
      const vel = releaseVelocity(tMs);
      const pos = [held[0], held[1], held[2]];
      const spinZ = bendSpin(samples, tMs, num(wld.L, cam ? cam.L : 1180));
      const over = overLine;
      holding = false;
      samples = [];
      overLine = false;
      const sp = vel ? Math.min(maxSpeed, th.speedFor(vel.px)) : 0;
      if (!vel || sp < THROW.minSpeed) {
        reason = over ? 'foul' : 'slow';
        return null;
      }
      if (vel.dir[1] < THROW.minForward) {
        reason = over ? 'foul' : 'direction';
        return null;
      }
      reason = null;
      return { pos, vel: [vel.dir[0] * sp, vel.dir[1] * sp, 0], spin: [0, 0, spinZ] };
    },

    /** The hold is taken away (a call, a view change): the ball goes back to the hand. */
    cancel() {
      holding = false;
      samples = [];
      overLine = false;
      held[0] = hand[0];
      held[1] = hand[1];
      held[2] = hand[2];
    },
  };

  return th;
}
