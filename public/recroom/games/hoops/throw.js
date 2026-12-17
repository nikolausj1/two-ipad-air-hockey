// Hoops throw: the finger's flick in picture px in, a shot for `sim.shoot` out. Pure.
// See docs/rec-room/CONTRACT-hoops.md section 6.
//
// `launch` turns an abstract throw (where the ball leaves the hand, how hard against the perfect
// shot from there, which way) into the numbers the sim needs. `createThrow` reads the finger.
// The bot calls `launch` too, so a person and the computer shoot through one door.

import { unproject } from './camera.js';

const MIN_SPAN_MS = 8; // a fit over less time than this is just noise (as in flick.js)
const STILL_MS = 60; // finger still for this long before lift: velocity zero (flick.js)
const MOVE_EPS = 0.5; // px; smaller than this is the same place (flick.js)
const GAP_MS = 32; // no events for this long means the finger was resting (flick.js)
const FRAME_MS = 16; // a resting finger is assumed to have started moving this long before its next event
const KEEP_MS = 300; // history kept
const AIM_MAX = 0.6; // the sideways slope a flick can give, dx per dy
const POWER_MIN = 0.4;
const POWER_MAX = 1.9;

const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * The speed at loft `loftDeg`, toward the rim's centre, for which a point leaving (x, y, handZ)
 * passes through the rim's centre on the way down: `v^2 = g R^2 / (2 cos^2(phi) (R tan(phi) - h))`
 * with R the level distance to the rim's centre and h = rimZ - handZ (no drag).
 */
export function perfectSpeed(geo, tuning, x, y) {
  const g = num(tuning.gravity, 5.5);
  const phi = (num(tuning.loftDeg, 66) * Math.PI) / 180;
  const dx = -x;
  const dy = geo.rimY - y;
  const R = Math.max(0.05, Math.sqrt(dx * dx + dy * dy));
  const h = geo.rimZ - geo.handZ;
  const cosP = Math.cos(phi);
  const den = 2 * cosP * cosP * Math.max(0.01, R * Math.tan(phi) - h);
  return Math.sqrt((g * R * R) / den);
}

/**
 * @param {{x:number, y:number, power:number, aim:number}} t
 * @param {object} geo `machineGeometry()`
 * @param {object} tuning
 * @returns {{x:number, y:number, z:number, vx:number, vy:number, vz:number, wx:number, wy:number, wz:number}}
 */
export function launch(t, geo, tuning) {
  const phi = (num(tuning.loftDeg, 66) * Math.PI) / 180;
  const x = num(t.x, 0);
  const y = num(t.y, 0);
  const power = num(t.power, 1);
  const aim = num(t.aim, 0);
  // The level line from the hand to the rim's centre, as a slope (dx per dy), turned by `aim`.
  const dyRim = Math.max(0.05, geo.rimY - y);
  const slope = -x / dyRim + aim;
  const n = Math.sqrt(slope * slope + 1);
  const dx = slope / n;
  const dy = 1 / n;
  const v = power * perfectSpeed(geo, tuning, x, y);
  const vh = v * Math.cos(phi);
  // Backspin: the top of the ball turns back toward the shooter, about the level axis across the throw.
  const back = num(tuning.spinBack, 0);
  return {
    x,
    y,
    z: geo.handZ,
    vx: vh * dx,
    vy: vh * dy,
    vz: v * Math.sin(phi),
    wx: back * dy,
    wy: -back * dx,
    wz: 0,
  };
}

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

/**
 * @param {{ cam: object, geo: object, tuning: object, onHold?: Function, onShot?: Function,
 *   onLift?: Function, onCancel?: Function }} opts
 *   `onHold(x, y, z)`: the ball's world place under the finger, while held.
 *   `onShot(shot)`: `launch(...)` of the flick. `onLift(x, y)`: let go too slowly or not upward.
 *   `onCancel()`: a hold taken away.
 * The caller decides whether a touch is on a ball; `down` takes any point.
 */
export function createThrow({ cam, geo, tuning, onHold, onShot, onLift, onCancel }) {
  let c = cam;
  let g = geo;
  let tu = tuning;
  let enabled = true;
  let held = false;
  let samples = [];
  let hx = 0;
  let hy = 0;
  const tmp = { x: 0, y: 0, z: 0, ok: false };

  function push(x, y, t) {
    const last = samples[samples.length - 1];
    if (last && t < last.t) t = last.t;
    if (last && t - last.t > GAP_MS) samples.push({ x: last.x, y: last.y, t: t - FRAME_MS });
    samples.push({ x, y, t });
    const cut = t - KEEP_MS;
    let i = 0;
    while (i < samples.length - 2 && samples[i].t < cut) i++;
    if (i > 0) samples = samples.slice(i);
  }

  function drop() {
    held = false;
    samples = [];
  }

  /** The finger's picture place to the ball's world place, clamped. False when the finger is off the machine's plane. */
  function place(u, v) {
    const p = unproject(c, u, v, g.handZ, tmp);
    if (!p.ok) return false;
    hx = clamp(p.x, -(g.halfW - g.ballR), g.halfW - g.ballR);
    hy = clamp(p.y, g.ballR, g.holdMaxY);
    return true;
  }

  function release(tMs) {
    const windowMs = num(tu.flickWindowMs, 80);
    const gain = num(tu.flickGain, 1);
    let vx = 0;
    let vy = 0;
    const last = samples[samples.length - 1];
    if (last) {
      let arrive = last.t;
      for (let i = samples.length - 2; i >= 0; i--) {
        const s = samples[i];
        if (Math.abs(s.x - last.x) > MOVE_EPS || Math.abs(s.y - last.y) > MOVE_EPS) break;
        arrive = s.t;
      }
      if (tMs - arrive < STILL_MS) {
        const f = fitVelocity(samples, tMs - windowMs, tMs);
        if (f) {
          vx = f[0];
          vy = f[1];
        }
      }
    }
    const x = hx;
    const y = hy;
    drop();
    // Speed in screen heights per second (the picture is the screen). On a tall screen the camera's
    // flickScale (camera.js, 38.2) asks for a faster flick: a thumb crosses a phone's short height fast.
    const fs = Number.isFinite(c.flickScale) && c.flickScale > 0 ? c.flickScale : 1;
    const sp = (Math.sqrt(vx * vx + vy * vy) / c.L) * (gain / fs);
    if (-vy <= 0 || sp < num(tu.minShotSpeed, 0.5)) {
      if (onLift) onLift(x, y);
      return false;
    }
    const power = clamp(Math.pow(sp / num(tu.powerSpeed, 2.4), num(tu.powerCurve, 1)), POWER_MIN, POWER_MAX);
    // A camera that foreshortens the tray differently from the flat view's (the one-view style) says so in `aimK`
    // (camera.js oneCamera), so the same flick goes the same way. The other cameras have none: 1, as before.
    const ak = Number.isFinite(c.aimK) && c.aimK > 0 ? c.aimK : 1;
    const aim = clamp(num(tu.aimGain, 1) * ak * (vx / -vy), -AIM_MAX, AIM_MAX);
    if (onShot) onShot(launch({ x, y, power, aim }, g, tu));
    return true;
  }

  return {
    get enabled() {
      return enabled;
    },
    set enabled(v) {
      enabled = !!v;
      if (!enabled && held) drop();
    },
    get held() {
      return held;
    },
    get x() {
      return hx;
    },
    get y() {
      return hy;
    },

    /** A hold begins at picture point (u, v). Returns true if the ball is now held. */
    down(u, v, tMs) {
      if (!enabled || held) return false;
      if (!place(u, v)) return false;
      held = true;
      samples = [];
      push(u, v, tMs);
      if (onHold) onHold(hx, hy, g.handZ);
      return true;
    },

    move(u, v, tMs) {
      if (!held) return;
      push(u, v, tMs);
      if (!place(u, v)) return;
      if (onHold) onHold(hx, hy, g.handZ);
    },

    /** The finger lifts. Returns true when a shot was made. */
    up(tMs) {
      if (!held) return false;
      return release(tMs);
    },

    cancel() {
      if (!held) return;
      drop();
      if (onCancel) onCancel();
    },

    setCamera(cam2, geo2, tuning2) {
      c = cam2;
      g = geo2;
      tu = tuning2;
    },
  };
}
