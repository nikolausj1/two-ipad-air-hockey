// Hoops throw: the finger's flick in picture px in, a shot for `sim.shoot` out. Pure.
// See docs/rec-room/CONTRACT-hoops.md section 6.
//
// `launch` turns an abstract throw (where the ball leaves the hand, how hard against the perfect
// shot from there, which way) into the numbers the sim needs. `createThrow` reads the finger.
// The bot calls `launch` too, so a person and the computer shoot through one door.

import { unproject, project, scaleAt } from './camera.js';

const MIN_SPAN_MS = 8; // a fit over less time than this is just noise (as in flick.js)
const STILL_MS = 60; // finger still for this long before lift: velocity zero (flick.js)
const MOVE_EPS = 0.5; // px; smaller than this is the same place (flick.js)
const GAP_MS = 32; // no events for this long means the finger was resting (flick.js)
const FRAME_MS = 16; // a resting finger is assumed to have started moving this long before its next event
const KEEP_MS = 300; // history kept
const AIM_MAX = 0.6; // the sideways slope a flick can give, dx per dy
const POWER_MIN = 0.4;
const POWER_MAX = 1.9;
const HOLD_FAR_Y = 0.5; // 3D: a ball raised to the hoop's height on screen is held this far up the machine (m)

const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** How much of the hand's rise above handZ the loft gives back (see `loftAt`). */
const LOFT_GIVE = 1.5;

/**
 * The loft (radians) a shot leaves (x, y, z) at. From the hand's height handZ it is `loftDeg`, exactly.
 * From higher (the 3D view's hand rises with the finger, up to about 0.9 m) the same loft would send the
 * arc into the cage's net roof and make the shot much harder, so the loft comes down as the hand goes up:
 * `tan(phi) = tan(loftDeg) - LOFT_GIVE (z - handZ) / R`, R the level distance to the rim's centre. With 2
 * the perfect shot would come down into the rim at the same angle as from handZ (the parabola through the
 * rim's centre has slope `2 h / R - tan(phi)` there); 1.5 was measured to keep the make rate of a spread
 * of flicks the same from every height (CONTRACT-hoops.md section 44). Clamped to 25..80 degrees.
 */
export function loftAt(geo, tuning, x, y, z) {
  const phi0 = (num(tuning.loftDeg, 66) * Math.PI) / 180;
  const zz = num(z, geo.handZ);
  if (zz === geo.handZ) return phi0;
  const dx = -num(x, 0);
  const dy = geo.rimY - num(y, 0);
  const R = Math.max(0.05, Math.sqrt(dx * dx + dy * dy));
  const t = Math.tan(phi0) - (LOFT_GIVE * (zz - geo.handZ)) / R;
  return clamp(Math.atan(t), (25 * Math.PI) / 180, (80 * Math.PI) / 180);
}

/**
 * The speed at the loft `loftAt(...)`, toward the rim's centre, for which a point leaving (x, y, z)
 * passes through the rim's centre on the way down: `v^2 = g R^2 / (2 cos^2(phi) (R tan(phi) - h))`
 * with R the level distance to the rim's centre and h = rimZ - z (no drag). `z` defaults to handZ.
 */
export function perfectSpeed(geo, tuning, x, y, z) {
  const g = num(tuning.gravity, 5.5);
  const phi = loftAt(geo, tuning, x, y, z);
  const dx = -x;
  const dy = geo.rimY - y;
  const R = Math.max(0.05, Math.sqrt(dx * dx + dy * dy));
  const h = geo.rimZ - num(z, geo.handZ);
  const cosP = Math.cos(phi);
  const den = 2 * cosP * cosP * Math.max(0.01, R * Math.tan(phi) - h);
  return Math.sqrt((g * R * R) / den);
}

/**
 * @param {{x:number, y:number, z?:number, power:number, aim:number}} t  z: the height the ball leaves
 *   from (the held ball's real place); handZ when left out (the dev robot).
 * @param {object} geo `machineGeometry()`
 * @param {object} tuning
 * @returns {{x:number, y:number, z:number, vx:number, vy:number, vz:number, wx:number, wy:number, wz:number}}
 */
export function launch(t, geo, tuning) {
  const x = num(t.x, 0);
  const y = num(t.y, 0);
  const z = num(t.z, geo.handZ);
  const phi = loftAt(geo, tuning, x, y, z);
  const power = num(t.power, 1);
  const aim = num(t.aim, 0);
  // The level line from the hand to the rim's centre, as a slope (dx per dy), turned by `aim`.
  const dyRim = Math.max(0.05, geo.rimY - y);
  const slope = -x / dyRim + aim;
  const n = Math.sqrt(slope * slope + 1);
  const dx = slope / n;
  const dy = 1 / n;
  const v = power * perfectSpeed(geo, tuning, x, y, z);
  const vh = v * Math.cos(phi);
  // Backspin: the top of the ball turns back toward the shooter, about the level axis across the throw.
  const back = num(tuning.spinBack, 0);
  return {
    x,
    y,
    z,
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
 *   `onHold(x, y, z)`: the ball's world place under the finger, while held: where it is drawn.
 *   `onShot(shot)`: `launch(...)` of the flick, from exactly that place. `onLift(x, y)`: let go too
 *   slowly or not upward. `onCancel()`: a hold taken away.
 * The caller decides whether a touch is on a ball; `down` takes any point.
 *
 * Where the held ball is (CONTRACT-hoops.md section 44): always on the finger's own sight line.
 * Classic (`cam.view` not 1): the depth is where the sight line meets the level plane z = handZ,
 * clamped to `ballR..holdMaxY`; the ball is drawn at that depth on the sight line (its height
 * clamped to `ballR..handZ + 0.25`), as it always was. 3D (`cam.view` 1): the low camera sees that
 * plane nearly edge on, so the ball is held on an upright surface that faces the camera: at the
 * depth it was picked up from while the finger is low, going smoothly up the machine to HOLD_FAR_Y
 * as the finger rises to the rim's row on screen. It rises as the finger rises, to the top of the
 * screen. It comes nearer the camera only to stay inside the side walls and over the floor and the
 * rail, and at pick-up it eases from where it lay to under the fingertip over the first ball radius
 * of travel (no jump).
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
  let hz = 0;
  const tmp = { x: 0, y: 0, z: 0, ok: false };
  const tmpP = { u: 0, v: 0, d: 0 };
  // 3D: the upright hold plane's depth, the picture offset from the finger to the ball's centre at
  // pick-up, the drawn ball radius then (px), and how far the finger has gone since (px)
  let holdY = 0;
  let vLay = 0; // 3D: the picture row of the ball where it lay, and of the rim's centre
  let vRim = 0;
  let offU = 0;
  let offV = 0;
  let offR = 1;
  let travel = 0;
  let lastU = 0;
  let lastV = 0;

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

  /** The finger's picture place to the ball's world place (hx, hy, hz). False when there is none (the last place stays). */
  function place(u, v) {
    return c && c.view === 1 ? place3d(u, v) : placeClassic(u, v);
  }

  function placeClassic(u, v) {
    const p = unproject(c, u, v, g.handZ, tmp);
    if (!p.ok) return false;
    const xm = g.halfW - g.ballR;
    hy = clamp(p.y, g.ballR, g.holdMaxY);
    // drawn on the finger's sight line at that depth (what play.js did until 2026-12-19)
    const rx = (u - c.cx) / c.F;
    const ru = (c.cy - v) / c.F;
    const dy = c.f[1] + ru * c.u[1];
    const k = dy > 1e-6 ? (hy - c.ey) / dy : -1;
    if (k > 0) {
      hx = clamp(c.ex + rx * k, -xm, xm);
      hz = clamp(c.ez + (c.f[2] + ru * c.u[2]) * k, g.ballR, g.handZ + 0.25);
    } else {
      hx = clamp(p.x, -xm, xm);
      hz = g.handZ;
    }
    return true;
  }

  function place3d(u, v) {
    const r = g.ballR;
    const xm = g.halfW - r - 0.001;
    // from where the ball lay to under the fingertip over the first ball radius of travel
    const fade = Math.max(0, 1 - travel / offR);
    const pu = u + offU * fade;
    const pv = v + offV * fade;
    const rx = (pu - c.cx) / c.F;
    const ru = (c.cy - pv) / c.F;
    const dy = c.f[1] + ru * c.u[1];
    const dz = c.f[2] + ru * c.u[2];
    if (!(dy > 1e-6)) return false;
    // the hold's depth: where the ball lay, going smoothly up the machine to HOLD_FAR_Y as the finger rises to the
    // rim's row (as an arm pushes a shot out: the ball gets smaller and leaves the hoop in sight). Never shallower.
    let s = vLay - vRim > 1 ? (vLay - pv) / (vLay - vRim) : 0;
    s = s <= 0 ? 0 : s >= 1 ? 1 : s * s * (3 - 2 * s);
    const depth = holdY + Math.max(0, HOLD_FAR_Y - holdY) * s;
    let k = (depth - c.ey) / dy;
    // nearer the camera along the same sight line to stay inside the side walls
    if (Math.abs(rx) > 1e-9) {
      const kx = (rx > 0 ? xm - c.ex : -xm - c.ex) / rx;
      if (kx > 0 && kx < k) k = kx;
    }
    // ...and to stay over the tray's floor, and over the rail where the ball would overlap it (a sight line
    // going down rises toward the camera). A ball resting against the rail is at y = r exactly.
    if (dz < -1e-9) {
      const kFloor = (c.ez - r) / -dz;
      if (k > kFloor) k = kFloor;
      const kBehind = (r - 0.002 - c.ey) / dy; // nearer than this the ball is over the rail
      if (k < kBehind) {
        const kRail = (c.ez - g.railZ - r) / -dz;
        if (k > kRail) k = kRail;
      }
    }
    // never in front of the rail's front face (the sim takes a shot from y >= -0.05)
    const kMin = (-0.04 - c.ey) / dy;
    if (k < kMin) k = kMin;
    if (!(k > 0)) return false;
    hx = clamp(c.ex + rx * k, -xm, xm);
    hy = c.ey + dy * k;
    // where no spot of the sight line will do (below the rack, past a wall at the bottom) the nearest one that does
    const zMin = hy < r - 0.002 ? g.railZ + r : r;
    hz = clamp(c.ez + dz * k, zMin, g.wallZ - r - 0.01);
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
    const z = hz;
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
    const aim = clamp(num(tu.aimGain, 1) * (vx / -vy), -AIM_MAX, AIM_MAX);
    if (onShot) onShot(launch({ x, y, z, power, aim }, g, tu));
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
    get z() {
      return hz;
    },

    /**
     * A hold begins at picture point (u, v). `ball` ({x, y, z}, optional): where the picked ball lies;
     * the 3D view holds it at that depth and eases it from there to the fingertip. Returns true if the ball is now held.
     */
    down(u, v, tMs, ball) {
      if (!enabled || held) return false;
      travel = 0;
      lastU = u;
      lastV = v;
      offU = 0;
      offV = 0;
      offR = 1;
      holdY = clamp(ball ? num(ball.y, g.ballR) : (g.ballR + g.trayLen) / 2, g.ballR, g.trayLen + g.ballR);
      if (ball && c) {
        const bx = num(ball.x, 0);
        const bz = num(ball.z, g.ballR);
        project(c, bx, holdY, bz, tmpP);
        if (tmpP.d > 1e-6) {
          offU = tmpP.u - u;
          offV = tmpP.v - v;
          offR = Math.max(1, scaleAt(c, bx, holdY, bz) * g.ballR);
        }
      }
      vLay = offV + v;
      if (c) {
        project(c, 0, g.rimY, g.rimZ, tmpP);
        vRim = tmpP.v;
      }
      if (!place(u, v)) return false;
      held = true;
      samples = [];
      push(u, v, tMs);
      if (onHold) onHold(hx, hy, hz);
      return true;
    },

    move(u, v, tMs) {
      if (!held) return;
      push(u, v, tMs);
      travel += Math.hypot(u - lastU, v - lastV);
      lastU = u;
      lastV = v;
      if (!place(u, v)) return;
      if (onHold) onHold(hx, hy, hz);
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
