// Bowling throw input: the flick, plus the hook and the foul line. Pure.
// See docs/rec-room/CONTRACT-bowling.md section 6.
//
// Speed and release come from createFlick unchanged; this file only keeps its
// own record of the finger and, when the flick reports a shot, adds `spin` (how
// much the finger turned toward +x or -x as it let go) and `foul` (the ball
// left because the finger ran over the foul line instead of lifting).

import { createFlick } from '../../flick.js';

const MIN_SPAN_MS = 8; // a fit over less time than this is just noise (as in flick.js)
const KEEP_MS = 500; // history kept: the early stretch can reach 240 ms back and more with a long window
const EARLY_FROM_MS = 90; // the early stretch ends this long before release...
const EARLY_LEN_MS = 150; // ...and reaches this much further back
const EARLY_MIN_SPEED = 60; // px/s: an early stretch slower than this has no direction worth reading

/** Least-squares velocity (px/s) of the samples with `from <= t <= to`; null when too few or too brief. */
function fitVelocity(samples, from, to) {
  let n = 0;
  let mt = 0;
  let mx = 0;
  let my = 0;
  for (const s of samples) {
    if (s.t < from || s.t > to) continue;
    n++;
    mt += s.t;
    mx += s.x;
    my += s.y;
  }
  if (n < 2) return null;
  mt /= n;
  mx /= n;
  my /= n;
  let stt = 0;
  let stx = 0;
  let sty = 0;
  let tmin = Infinity;
  let tmax = -Infinity;
  for (const s of samples) {
    if (s.t < from || s.t > to) continue;
    const dt = s.t - mt;
    stt += dt * dt;
    stx += dt * (s.x - mx);
    sty += dt * (s.y - my);
    if (s.t < tmin) tmin = s.t;
    if (s.t > tmax) tmax = s.t;
  }
  if (tmax - tmin < MIN_SPAN_MS || stt < 1e-9) return null;
  return [(stx / stt) * 1000, (sty / stt) * 1000];
}

const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);

/**
 * @param {{ geo: object, tuning: object, onHold?: Function, onShot?: Function, onCancel?: Function, onLift?: Function }} opts
 *   `onShot({ x, y, vx, vy, spin, foul })`: spin is -1..1, positive bends toward +x.
 *   `onLift(x, y)`: the finger let go (or ran over the foul line) too slowly to throw: a set-down.
 *   (x, y) is where the finger was, not clamped to the approach. `onCancel()` stays for a hold that
 *   was taken away (a menu, a resize, a new match).
 *
 * A hold may begin anywhere on the screen's near half, for instance at the ball rack: `down` does not
 * ask whether the touch is on the approach, the caller does. The flick is measured over the last
 * `flickWindowMs` as always, so a ball carried from the rack and flicked on the approach throws the
 * same as one picked up from the approach.
 */
export function createThrow({ geo, tuning, onHold, onShot, onCancel, onLift }) {
  let tu = tuning;
  let samples = [];
  let inMove = false; // true while flick.move runs: a shot made then crossed the line
  let releaseT = 0; // the time the flick is releasing at
  let inUp = false; // true while flick.up runs: a cancel then is a slow lift, not a taken-away hold

  function push(x, y, t) {
    const last = samples[samples.length - 1];
    if (last && t < last.t) t = last.t;
    samples.push({ x, y, t });
    const cut = t - KEEP_MS;
    let i = 0;
    while (i < samples.length - 2 && samples[i].t < cut) i++;
    if (i > 0) samples = samples.slice(i);
  }

  /** Spin from the change of direction between an earlier stretch and the last `flickWindowMs`. */
  function spinFor(vx, vy, tMs) {
    const win = num(tu.flickWindowMs, 80);
    // The 3D lane damps a flick's sideways part (`flickSide`) so a turn of the finger lands the ball at
    // the same place across the long lane; the hook is read from the finger as it is on the glass
    // (`spinSide` says how a sideways step of the glass compares with a forward one), not from the
    // damped shot. On the classic lane both are 1 and nothing changes.
    const side = num(tu.flickSide, 1);
    const gl = num(tu.spinSide, 1);
    if (side !== 1 && side > 1e-9) vx = (vx / side) * gl;
    else vx *= gl;
    const sp = Math.sqrt(vx * vx + vy * vy);
    if (sp < 1e-6) return 0;
    const earlyEnd = Math.max(EARLY_FROM_MS, win);
    const early = fitVelocity(samples, tMs - earlyEnd - EARLY_LEN_MS, tMs - earlyEnd);
    if (!early) return 0; // too short a stroke to have an earlier stretch: a straight ball
    const ex = early[0] * gl;
    const es = Math.sqrt(ex * ex + early[1] * early[1]);
    if (es < EARLY_MIN_SPEED) return 0;
    const d = vx / sp - ex / es;
    const dead = num(tu.spinDead, 0.05);
    const gain = num(tu.spinGain, 2.2);
    if (Math.abs(d) <= dead) return 0;
    const s = gain * (d > 0 ? d - dead : d + dead);
    return Math.max(-1, Math.min(1, s));
  }

  const flick = createFlick({
    geo,
    tuning,
    onHold,
    onCancel() {
      const at = samples[samples.length - 1];
      samples = [];
      // flick.js cancels a release that is under the minimum speed: that is a lift, not a cancel.
      if ((inUp || inMove) && onLift) onLift(at ? at.x : flick.x, at ? at.y : flick.y);
      else if (onCancel) onCancel();
    },
    onShot(shot) {
      const spin = spinFor(shot.vx, shot.vy, releaseT);
      const foul = num(tu.foulOn, 1) === 1 && inMove;
      samples = [];
      if (onShot) onShot({ x: shot.x, y: shot.y, vx: shot.vx, vy: shot.vy, spin, foul });
    },
  });

  return {
    get enabled() {
      return flick.enabled;
    },
    set enabled(v) {
      flick.enabled = v;
      if (!flick.held) samples = [];
    },
    get held() {
      return flick.held;
    },
    get x() {
      return flick.x;
    },
    get y() {
      return flick.y;
    },

    down(x, y, tMs) {
      samples = [];
      const ok = flick.down(x, y, tMs);
      if (ok) push(x, y, tMs);
      return ok;
    },

    move(x, y, tMs) {
      if (!flick.held) return;
      push(x, y, tMs);
      releaseT = tMs;
      inMove = true;
      try {
        flick.move(x, y, tMs);
      } finally {
        inMove = false;
      }
    },

    up(tMs) {
      if (!flick.held) return false;
      releaseT = tMs;
      inUp = true;
      try {
        return flick.up(tMs);
      } finally {
        inUp = false;
      }
    },

    cancel() {
      flick.cancel();
      samples = [];
    },

    setGeo(geo2, tuning2) {
      tu = tuning2;
      flick.setGeo(geo2, tuning2);
    },
  };
}
