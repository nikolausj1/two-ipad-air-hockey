// Cornhole throw: the finger's flick in picture px in, a shot for `sim.throwBag` out. Pure.
// See docs/rec-room/CONTRACT-cornhole.md section 6.
//
// `launch` turns an abstract throw (where it leaves the hand, how far it would fly, which way,
// how much it spins) into the numbers the sim needs. `createThrow` reads the finger: it holds
// the bag under the finger, watches for the foul line, and on release works the abstract throw
// out of the finger's speed, direction and curve. The bot builds the same abstract throw and
// calls `launch` too, so a person and the computer throw through one door.

import { unproject } from './camera.js';
import { FAR, isFar, farShift } from './tuning.js';

const MIN_SPAN_MS = 8; // a fit over less time than this is just noise (as in flick.js)
const STILL_MS = 60; // finger still for this long before lift: velocity zero (flick.js)
const MOVE_EPS = 0.5; // px; smaller than this is the same place (flick.js)
const GAP_MS = 32; // no events for this long means the finger was resting (flick.js)
const FRAME_MS = 16; // a resting finger is assumed to have started moving this long before its next event
const KEEP_MS = 500; // history kept: the early stretch reaches 240 ms back and more with a long window
const EARLY_FROM_MS = 90; // spin: the early stretch ends this long before release...
const EARLY_LEN_MS = 150; // ...and reaches this much further back
const EARLY_MIN_SPEED = 60; // px/s: an early stretch slower than this has no direction worth reading
const AIM_MAX = 0.7; // the sideways slope a flick can give, dx per dy
const LAND_Z = 0.2; // a throw's range is measured to this height (about mid-deck)
const TIP_RANGE = 0.9; // rad: how far `roll` can tip a tumble's axis either way

const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * The shot for a throw. Direction `d = normalize(aim, 1)` on the ground; the bag leaves at
 * `loftDeg` above level, with the speed that brings it down to z = 0.2 after `range` metres
 * (no drag): `v^2 = g R^2 / (2 cos^2(phi) (R tan(phi) - (0.2 - handZ)))`.
 * Yaw convention (the sim's `c`, `s`): the bag's rows lie along the world direction (c, s) in
 * (x, y), so `c, s` is the throw direction itself (a straight throw is c = 0, s = 1).
 * @param {{x:number, y:number, range:number, aim:number, spin:number, roll:number}} t
 * @param {object} geo `yardGeometry(tuning)`
 * @param {object} tuning
 * @returns {{x:number, y:number, z:number, vx:number, vy:number, vz:number, wx:number, wy:number,
 *   wz:number, c:number, s:number, spin:number}} no `owner`: the table adds it
 */
export function launch(t, geo, tuning) {
  const g = num(tuning.gravity, 6.5) * (isFar(tuning) ? FAR.gravity : 1); // as the sim's
  const phi = ((num(tuning.loftDeg, 42) + (isFar(tuning) ? FAR.loftAdd : 0)) * Math.PI) / 180; // Far: a higher lob for the longer throw
  const R = clamp(num(t.range, 1), LAND_Z, num(tuning.maxRange, 3.2) + farShift(tuning));
  const aim = num(t.aim, 0);
  const spin = clamp(num(t.spin, 0), -1, 1);
  const roll = clamp(num(t.roll, 0.5), 0, 1);
  const z0 = geo.handZ;
  const cosP = Math.cos(phi);
  const tanP = Math.tan(phi);
  const n = Math.sqrt(aim * aim + 1);
  const dx = aim / n;
  const dy = 1 / n;
  const v = Math.sqrt((g * R * R) / (2 * cosP * cosP * (R * tanP - (LAND_Z - z0))));
  const vh = v * cosP;
  // Tumble: end over end, about a level axis across the throw (z cross d), tipped by `roll`.
  const tumble = (1 - Math.abs(spin)) * num(tuning.tumbleRate, 7);
  const tip = (roll - 0.5) * 2 * TIP_RANGE;
  const ax = -dy * Math.cos(tip) - dx * Math.sin(tip);
  const ay = dx * Math.cos(tip) - dy * Math.sin(tip);
  return {
    x: t.x,
    y: t.y,
    z: z0,
    vx: vh * dx,
    vy: vh * dy,
    vz: v * Math.sin(phi),
    wx: ax * tumble,
    wy: ay * tumble,
    wz: spin * num(tuning.spinRate, 9),
    c: dx,
    s: dy,
    spin,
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

/** A number in 0..1 from the last few samples: the same finger gives the same roll on both iPads. */
function rollHash(samples) {
  let h = 2166136261;
  const from = Math.max(0, samples.length - 6);
  for (let i = from; i < samples.length; i++) {
    const s = samples[i];
    h = Math.imul(h ^ Math.round(s.x * 4), 16777619);
    h = Math.imul(h ^ Math.round(s.y * 4), 16777619);
    h = Math.imul(h ^ Math.round(s.t), 16777619);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/**
 * @param {{ cam: object, geo: object, zone: {rackY:number, holdMinY:number}, tuning: object,
 *   solo?: boolean, onHold?: Function, onShot?: Function, onFoul?: Function, onLift?: Function,
 *   onCancel?: Function }} opts
 *   `onHold(x, y, z)`: the bag's world place under the finger, while held.
 *   `onShot(shot)`: `launch(...)` of the flick. `onFoul(x, y)`: the finger carried the bag over
 *   the foul line (with `tuning.foulOn`); the hold ends and nothing is thrown.
 *   `onLift(x, y)`: let go too slowly, or not upward: a set-down. `onCancel()`: a hold taken away.
 *   `solo`: one iPad. The camera's own `kind` wins when it has one, so `setCamera` can switch.
 *
 * The caller decides whether a touch is on a bag; `down` takes any point.
 */
export function createThrow({ cam, geo, zone, tuning, solo, onHold, onShot, onFoul, onLift, onCancel }) {
  let c = cam;
  let g = geo;
  let z = zone;
  let tu = tuning;
  let enabled = true;
  let held = false;
  let samples = [];
  let hx = 0; // the held bag's place, world, clamped
  let hy = 0;
  const tmp = { x: 0, y: 0, z: 0, ok: false };

  const isSolo = () => (c && typeof c.kind === 'string' ? c.kind === 'solo' : !!solo);

  function push(x, y, t) {
    const last = samples[samples.length - 1];
    if (last && t < last.t) t = last.t; // never let time run backwards
    // A resting finger sends no events, so its last sample can be old: without a stand-in a
    // hold followed by a sudden flick has one sample in the window and reads as no movement.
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

  /** The finger's picture place to the bag's world place. Returns the raw (unclamped) y, or null. */
  function place(u, v) {
    const p = unproject(c, u, v, g.handZ, tmp);
    if (!p.ok) return null;
    hx = clamp(p.x, -g.holdMaxX, g.holdMaxX);
    hy = clamp(p.y, z.holdMinY, g.holdMaxY);
    return p.y;
  }

  /** Is the finger past the foul line as painted on the ground? */
  function groundPast(u, v) {
    const p = unproject(c, u, v, 0, tmpG);
    return p.ok && p.y > 0;
  }
  const tmpG = { x: 0, y: 0, z: 0, ok: false };

  /** Spin from the change of direction between an earlier stretch and the last `flickWindowMs` (as bowling). */
  function spinFor(vx, vy, tMs) {
    const win = num(tu.flickWindowMs, 80);
    const sp = Math.sqrt(vx * vx + vy * vy);
    if (sp < 1e-6) return 0;
    const earlyEnd = Math.max(EARLY_FROM_MS, win);
    const early = fitVelocity(samples, tMs - earlyEnd - EARLY_LEN_MS, tMs - earlyEnd);
    if (!early) return 0; // too short a stroke to have an earlier stretch: no spin
    const es = Math.sqrt(early[0] * early[0] + early[1] * early[1]);
    if (es < EARLY_MIN_SPEED) return 0;
    const d = vx / sp - early[0] / es;
    const dead = num(tu.spinDead, 0.05);
    const gain = num(tu.spinGain, 2.2);
    if (Math.abs(d) <= dead) return 0;
    return clamp(gain * (d > 0 ? d - dead : d + dead), -1, 1);
  }

  /** Is the finger moving up the yard at shot speed right now (what `release` would call a shot)? */
  function fastEnough(tMs) {
    const f = fitVelocity(samples, tMs - num(tu.flickWindowMs, 80), tMs);
    if (!f || -f[1] <= 0) return false;
    const H = isSolo() ? c.L : c.L / 2;
    return (Math.sqrt(f[0] * f[0] + f[1] * f[1]) / H) * num(tu.flickGain, 1) >= num(tu.minShotSpeed, 0.45);
  }

  /** Release at `tMs`: a shot, or a set-down. Returns true for a shot. */
  function release(tMs) {
    const windowMs = num(tu.flickWindowMs, 80);
    const gain = num(tu.flickGain, 1);
    let vx = 0;
    let vy = 0;
    const last = samples[samples.length - 1];
    if (last) {
      // When did the finger arrive where it is now? If that was long ago it stopped.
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
    const sp0 = Math.sqrt(vx * vx + vy * vy);
    const spin = spinFor(vx, vy, tMs);
    const roll = rollHash(samples);
    drop();
    // Speed in screen heights per second. Two iPads: one screen is half the picture,
    // H = L / 2. One iPad: the picture is one screen, H = L, and the squeezed picture throws
    // `soloFlick` as far: on one iPad the same finger speed in px/s gives
    //   range = soloFlick * powerRange * (|vel| / L * flickGain / powerSpeed) ^ powerCurve
    // where the two-iPad iPad of the same size (H = L) would give the same without soloFlick.
    // The minimum-speed test uses the unscaled speed, so a set-down is a set-down on either.
    const solo1 = isSolo();
    const H = solo1 ? c.L : c.L / 2;
    const sp = (sp0 / H) * gain;
    if (-vy <= 0 || sp < num(tu.minShotSpeed, 0.45)) {
      if (onLift) onLift(x, y);
      return false;
    }
    // A tall screen (a phone, camera `tall` 0..1) is twice as tall as it is wide, so the same
    // thumb is a faster speed in screen heights: ask for `soloTallSpeed` times more, and let the
    // range grow more gently with speed, so a comfortable flick lands on the board and a firm one
    // reaches the hole instead of flying over it. `tall` is 0 on every two-iPad camera and on
    // the reference picture, so nothing changes there.
    const tall = solo1 && typeof c.tall === 'number' ? clamp(c.tall, 0, 1) : 0;
    const speed0 = num(tu.powerSpeed, 2.6) * (1 + (num(tu.soloTallSpeed, 1) - 1) * tall);
    const curve = num(tu.powerCurve, 1.4) + (num(tu.soloTallCurve, num(tu.powerCurve, 1.4)) - num(tu.powerCurve, 1.4)) * tall;
    let range = num(tu.powerRange, 1.45) * Math.pow(sp / speed0, curve);
    if (solo1) range *= num(tu.soloFlick, 0.6);
    // Far: the board stands `farShift` further off, so every throw is that much longer and the
    // same flick lands on the same part of the board; a sideways slip turns it less, so it misses
    // by about the same share of the board as in Classic.
    const shift = farShift(tu);
    range = Math.min(range + shift, num(tu.maxRange, 3.2) + shift);
    const aimK = isFar(tu) ? FAR.aimScale : 1;
    const aim = clamp(num(tu.aimGain, 1) * aimK * (vx / -vy), -AIM_MAX, AIM_MAX);
    if (onShot) onShot(launch({ x, y, range, aim, spin, roll }, g, tu));
    return true;
  }

  return {
    get enabled() {
      return enabled;
    },
    set enabled(v) {
      enabled = !!v;
      if (!enabled && held) drop(); // silent, as flick.js
    },
    get held() {
      return held;
    },
    /** The held bag's world place. */
    get x() {
      return hx;
    },
    get y() {
      return hy;
    },

    /** A hold begins at picture point (u, v). Returns true if the bag is now held. */
    down(u, v, tMs) {
      if (!enabled || held) return false;
      if (place(u, v) === null) return false;
      held = true;
      samples = [];
      push(u, v, tMs);
      if (onHold) onHold(hx, hy, g.handZ);
      return true;
    },

    move(u, v, tMs) {
      if (!held) return;
      push(u, v, tMs);
      const rawY = place(u, v);
      if (rawY === null) return;
      // Far: the low camera puts the hand's height well above the painted line on the glass, and the
      // held bag stops at the line; a slow carry is judged where the player sees the line (the
      // ground), so carrying the bag over it is a foul there. A flick still goes at the hand's line.
      const overLine = rawY > 0 || (isFar(tu) && !fastEnough(tMs) && groundPast(u, v));
      if (overLine) {
        // The finger is past the foul line. A flick that is still on the glass as it crosses
        // is a throw let go at the line (there is little room behind it, least of all on one
        // iPad, and a real arm follows through). Carrying the bag over slowly is the foul;
        // with the rule off that is a set-down or a throw like any other release.
        if (num(tu.foulOn, 1) === 1 && !fastEnough(tMs)) {
          const x = hx;
          const y = hy;
          drop();
          if (onFoul) onFoul(x, y);
        } else if (rawY > 0) {
          release(tMs);
        } else {
          if (onHold) onHold(hx, hy, g.handZ);
        }
        return;
      }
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

    setCamera(cam2, geo2, zone2, tuning2) {
      c = cam2;
      g = geo2;
      z = zone2;
      tu = tuning2;
    },
  };
}
