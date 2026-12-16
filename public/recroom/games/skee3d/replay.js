// Skee Ball in 3D: the replay of a 100. Pure maths, no DOM: it runs under plain node. play.js draws it.
// See docs/rec-room/CONTRACT-skee3d.md section 0 ("Replay").
//
// The runner records the ball's centre `p` and orientation `q` at every sim step (1/240 s) from the
// release (`createRecorder`: a ring buffer made once, 12 s long, nothing allocated per sample). When
// a ball drops in a 100 pocket, `planReplay` picks the stretch to show (from just before the hop's
// lip to just after the drop: at most 0.875 s of play, shown in about 2.5 s at 0.35 speed), and
// `replayShot` gives the camera for a point `s` (0..1) of the replay: low behind the ball as it
// leaves the hop, swinging round the pocket's open side and up to look down into it as it drops.
// The ball is played back from the recording, never re-simulated. The camera is a function of
// `s` and the recorded path only (a smoothed copy of the path carries the eye, so the bounces do
// not shake it), and it is lifted by camera.js `minEyeZ` so it is never inside the machine.
// The shot is `{ eye, target, fov }`; play.js turns it into a camera with view.js `lookCamera`.

import { minEyeZ } from './camera.js';

export const HZ = 240; // samples a second: the sim's fixed step
export const REPLAY = {
  slow: 0.35, // playback speed against real time
  maxS: 2.5, // the longest replay, seconds
  maxRate: 0.6, // a flight longer than maxS x slow is shown faster than `slow`, up to this speed, to keep the lip in
  minS: 1.8, // the shortest (a flight that is short is shown a little slower)
  preS: 0.15, // sim seconds before the lip that the replay starts
  postS: 0.18, // sim seconds after the drop it runs on (the ball sinking)
  smoothS: 0.07, // the eye follows the path averaged over +-this many sim seconds
  rho0: 0.3, // m: the eye's distance from the ball at the start
  rho1: 0.44, // and at the end
  theta0: 10, // deg: the eye's elevation over the ball at the start (low, behind it)
  theta1: 70, // and at the end (looking down into the pocket)
  phi1: 85, // deg: how far round the pocket the eye swings
  fov0: 66, // deg, horizontal
  fov1: 54,
  margin: 0.05, // m kept clear of the lane, hop, rails and board
  blendIn: 0.4, // s: the cut from the player's camera to the replay's, blended
  blendOut: 0.8, // s: and back (exitShot: up and away, never through the machine)
  liftOut: 0.6, // m: how far the eye rises on the way out
};

const DEG = Math.PI / 180;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const ease = (t) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};
const mix = (a, b, t) => a + (b - a) * t;

// ---- the recorder --------------------------------------------------------------------------------

/**
 * A ring buffer of ball states, one per sim step. Index 0 is the oldest sample kept.
 * @param {number} [seconds] how long a roll it holds (12: the sim's longest)
 */
export function createRecorder(seconds = 12) {
  const cap = Math.ceil(seconds * HZ) + 8;
  const buf = new Float32Array(cap * 7);
  let head = 0; // where the next sample goes
  let count = 0; // samples held
  let mark = -1; // logical index of a marked sample (the drop), or -1
  let total = 0; // samples pushed since reset
  const rec = {
    capacity: cap,
    get count() {
      return count;
    },
    get total() {
      return total;
    },
    reset() {
      head = 0;
      count = 0;
      total = 0;
      mark = -1;
    },
    /** Record one step: `p` [x, y, z] and `q` [x, y, z, w]. */
    push(p, q) {
      const o = head * 7;
      buf[o] = p[0];
      buf[o + 1] = p[1];
      buf[o + 2] = p[2];
      buf[o + 3] = q[0];
      buf[o + 4] = q[1];
      buf[o + 5] = q[2];
      buf[o + 6] = q[3];
      head = head + 1 === cap ? 0 : head + 1;
      if (count < cap) count++;
      else if (mark >= 0) mark--; // the oldest fell off: the mark's logical index moves down
      total++;
    },
    /** Mark the newest sample (the ball has just dropped). */
    markNow() {
      mark = count - 1;
      return mark;
    },
    get mark() {
      return mark;
    },
    /** Position at logical index i (clamped), fractional values interpolate. */
    pAt(i, out) {
      const o = out || [0, 0, 0];
      if (count === 0) {
        o[0] = o[1] = o[2] = 0;
        return o;
      }
      const f = clamp(i, 0, count - 1);
      const i0 = Math.floor(f);
      const i1 = Math.min(count - 1, i0 + 1);
      const a = f - i0;
      const s0 = slot(i0) * 7;
      const s1 = slot(i1) * 7;
      o[0] = buf[s0] + (buf[s1] - buf[s0]) * a;
      o[1] = buf[s0 + 1] + (buf[s1 + 1] - buf[s0 + 1]) * a;
      o[2] = buf[s0 + 2] + (buf[s1 + 2] - buf[s0 + 2]) * a;
      return o;
    },
    /** Orientation at logical index i (clamped), fractional values blended and renormalised. */
    qAt(i, out) {
      const o = out || [0, 0, 0, 1];
      if (count === 0) {
        o[0] = o[1] = o[2] = 0;
        o[3] = 1;
        return o;
      }
      const f = clamp(i, 0, count - 1);
      const i0 = Math.floor(f);
      const i1 = Math.min(count - 1, i0 + 1);
      const a = f - i0;
      const s0 = slot(i0) * 7 + 3;
      const s1 = slot(i1) * 7 + 3;
      const d = buf[s0] * buf[s1] + buf[s0 + 1] * buf[s1 + 1] + buf[s0 + 2] * buf[s1 + 2] + buf[s0 + 3] * buf[s1 + 3];
      const sg = d < 0 ? -1 : 1;
      let n = 0;
      for (let k = 0; k < 4; k++) {
        o[k] = buf[s0 + k] + (sg * buf[s1 + k] - buf[s0 + k]) * a;
        n += o[k] * o[k];
      }
      n = 1 / Math.sqrt(n || 1);
      for (let k = 0; k < 4; k++) o[k] *= n;
      return o;
    },
  };
  function slot(i) {
    const k = head - count + i;
    return k < 0 ? k + cap : k >= cap ? k - cap : k;
  }
  return rec;
}

// ---- the plan ------------------------------------------------------------------------------------

/** Index of the first recorded sample past the hop's lip (the ball has left the ramp), or 0. */
export function lipIndex(rec, geo) {
  const y1 = geo.hop.y1;
  const p = [0, 0, 0];
  for (let i = 0; i < rec.count; i++) {
    rec.pAt(i, p);
    if (p[1] >= y1) return i;
  }
  return 0;
}

/**
 * Which stretch of the recording to show, and for how long.
 * @returns {{ i0: number, i1: number, dur: number, lip: number, drop: number, end: [number, number, number], side: number }|null}
 *   `i0`..`i1` samples shown over `dur` real seconds; `end` the ball's place at the drop; `side` +1 or -1:
 *   which way the camera swings round the pocket (towards the machine's middle).
 */
export function planReplay(rec, geo, opts = {}) {
  const K = { ...REPLAY, ...opts };
  if (rec.count < 12) return null;
  const drop = rec.mark >= 0 ? rec.mark : rec.count - 1;
  const lip = lipIndex(rec, geo);
  const i1 = Math.min(rec.count - 1, drop + Math.round(K.postS * HZ));
  const maxN = Math.round(K.maxS * K.maxRate * HZ);
  const want = lip - Math.round(K.preS * HZ);
  const i0 = Math.max(0, want, i1 - maxN); // from just before the lip, or the last `maxN` steps if the flight was longer than that
  const span = i1 - i0;
  if (span < 6) return null;
  const dur = clamp(span / HZ / K.slow, K.minS, K.maxS);
  const end = rec.pAt(drop, [0, 0, 0]);
  return { i0, i1, dur, lip, drop, end, side: end[0] > 0 ? -1 : 1 };
}

/** The recorded index (fractional) at `s` (0..1) of the replay: even slow motion. */
export function replayIndex(plan, s) {
  return plan.i0 + (plan.i1 - plan.i0) * clamp(s, 0, 1);
}

/** The path averaged over +-`smoothS` sim seconds around index `idx` (the window shrinks at the ends). */
export function smoothPoint(rec, idx, smoothS, out) {
  const o = out || [0, 0, 0];
  const h = Math.max(0, Math.floor(Math.min(smoothS * HZ, idx, rec.count - 1 - idx)));
  if (h === 0) return rec.pAt(idx, o);
  const c = Math.round(idx);
  let x = 0;
  let y = 0;
  let z = 0;
  const t = [0, 0, 0];
  const lo = Math.max(0, c - h);
  const hi = Math.min(rec.count - 1, c + h);
  for (let i = lo; i <= hi; i++) {
    rec.pAt(i, t);
    x += t[0];
    y += t[1];
    z += t[2];
  }
  const n = hi - lo + 1;
  o[0] = x / n;
  o[1] = y / n;
  o[2] = z / n;
  return o;
}

const _b = [0, 0, 0];
const _s = [0, 0, 0];

/**
 * The camera for point `s` (0..1) of the replay.
 * @returns {{ eye: number[], target: number[], fov: number }} (`out` reused when given)
 */
export function replayShot(rec, plan, geo, s, out, opts = {}) {
  const K = { ...REPLAY, ...opts };
  const o = out || { eye: [0, 0, 0], target: [0, 0, 0], fov: 60 };
  s = clamp(s, 0, 1);
  const idx = replayIndex(plan, s);
  const b = rec.pAt(idx, _b);
  const c = smoothPoint(rec, idx, K.smoothS, _s);
  // the swing: round first, then up, both easing in and out
  const sPhi = ease((s - 0.05) / 0.75);
  const sTh = ease((s - 0.1) / 0.62);
  const sRho = ease(s);
  const phi = plan.side * K.phi1 * DEG * sPhi;
  const th = mix(K.theta0, K.theta1, sTh) * DEG;
  const rho = mix(K.rho0, K.rho1, sRho);
  const ct = Math.cos(th);
  let ex = c[0] + rho * Math.sin(phi) * ct;
  let ey = c[1] - rho * Math.cos(phi) * ct;
  let ez = c[2] + rho * Math.sin(th);
  ez = Math.max(ez, minEyeZ(geo, ex, ey, K.margin));
  // look at the ball, and in the end at the pocket it fell in
  const k = ease((s - 0.5) / 0.5); // it follows the ball, and in the last half settles on the pocket
  const lead = 0.06 * (1 - k); // a little ahead of the ball while it flies
  o.eye[0] = ex;
  o.eye[1] = ey;
  o.eye[2] = ez;
  o.target[0] = mix(b[0], plan.end[0], k);
  o.target[1] = mix(b[1] + lead, plan.end[1], k);
  o.target[2] = mix(b[2], plan.end[2], k);
  o.fov = mix(K.fov0, K.fov1, ease(s));
  return o;
}

/**
 * The way back to the player's camera: from the replay's last shot `a` ({ eye, target, fov }) to the
 * stand (or top) camera `cam` (a camera.js camera), `t` 0..1. The eye rises as it goes, so it flies
 * over the hood and the net rather than through them; the aim turns from the pocket to where the
 * camera looks. The caller blends the last part into the real camera (its lens shift is not a
 * look-at's), see play.js.
 * @returns {{ eye: number[], target: number[], fov: number }}
 */
export function exitShot(a, cam, t, out, opts = {}) {
  const K = { ...REPLAY, ...opts };
  const o = out || { eye: [0, 0, 0], target: [0, 0, 0], fov: 60 };
  const k = ease(t);
  const D = 4;
  const fovB = (2 * Math.atan(cam.W / 2 / cam.F)) / DEG;
  o.eye[0] = mix(a.eye[0], cam.ex, k);
  o.eye[1] = mix(a.eye[1], cam.ey, k);
  o.eye[2] = mix(a.eye[2], cam.ez, k) + K.liftOut * Math.sin(Math.PI * k);
  o.target[0] = mix(a.target[0], cam.ex + cam.f[0] * D, k);
  o.target[1] = mix(a.target[1], cam.ey + cam.f[1] * D, k);
  o.target[2] = mix(a.target[2], cam.ez + cam.f[2] * D, k);
  o.fov = mix(a.fov, fovB, k);
  return o;
}
