// Darts throw input: the flick, turned into a thrown dart. Pure: no DOM, no clock of its own
// (time is the `tMs` arguments), randomness only from the injected `random`.
// See docs/rec-room/CONTRACT-darts.md section 4.
//
// The flick itself (release velocity, speed cap, the minimum, the throw line) is createFlick
// unchanged. This file keeps its own record of the finger and, in 'aim' mode, the aim: a settled
// point that follows a slow finger and stands still under a fast one, plus the hand's sway.
//
// Draws from `random`, in this order: six sway phases when an 'aim' hold begins; at release the
// seed, then (only when `scatter` > 0) two draws for the scatter's x and two for its y.

import { createFlick } from '../../flick.js';
import { setSpec } from './tuning.js';

const SPEED_WINDOW_MS = 40; // the finger's speed is measured over this much of its last movement
const QUICK_MS = 16; // ...or over this, if that is faster
const LOCK_HOLD_MS = 40; // after a fast event the aim stays locked this long (the speed window)
const GAP_MS = 32; // no events for this long means the finger was resting (as in flick.js)
const FRAME_MS = 16;
const KEEP_MS = 200; // finger history kept
const FLIGHT_MIN = 0.6; // flight time stays within these shares of tuning.flightMs
const FLIGHT_MAX = 1.5;

// The sway: three sines per axis, periods between 1 and 4 seconds, weights that sum to 1 so the
// bound `A` holds exactly on each axis. Different periods per axis keep the ring from tracing a line.
const SWAY_X = [{ period: 3700, w: 0.5 }, { period: 2300, w: 0.3 }, { period: 1300, w: 0.2 }];
const SWAY_Y = [{ period: 3100, w: 0.5 }, { period: 1900, w: 0.3 }, { period: 1100, w: 0.2 }];

const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);

/**
 * @param {{ geo: object, tuning: object, mode?: 'aim'|'flick', set?: number, gain?: number,
 *   random?: () => number, onHold?: Function, onThrow?: Function, onLift?: Function, onCancel?: Function }} opts
 *   `onHold(x, y)`: the finger is down or moved (as flick.js). `onThrow({ x0, y0, x, y, speed, dur,
 *   mode, seed })`. `onLift(x, y)`: the finger let go (or ran over the oche) too slowly to throw.
 *   `onCancel()`: the hold was taken away.
 */
export function createDartThrow({ geo, tuning, mode = 'aim', set = 1, gain = 1, random = Math.random, onHold, onThrow, onLift, onCancel }) {
  let g = geo;
  let tu = tuning;
  let curMode = mode === 'flick' ? 'flick' : 'aim';
  let curSet = set;
  const rnd = () => random();

  let samples = []; // the finger: { x, y, t }
  let h = null; // the hold in progress (aim state); null when nothing is held
  let inMove = false;
  let inUp = false;
  let releaseT = 0;

  /** The tuning flick.js reads: speeds in world px, the gain folded in. */
  function flickTuning() {
    return {
      ...tu,
      flickGain: num(tu.flickGain, 1) * gain,
      maxSpeed: num(tu.maxSpeed, 5000) * g.s,
      minShotSpeed: num(tu.minThrowSpeed, 450) * g.s,
      flickWindowMs: num(tu.flickWindowMs, 80),
    };
  }

  function push(x, y, t) {
    const last = samples[samples.length - 1];
    if (last && t < last.t) t = last.t;
    // A resting finger sends no events: say it started moving one frame before this one (as
    // flick.js does), so a flick out of a rest reads as fast at once and does not drag the aim.
    if (last && t - last.t > GAP_MS) samples.push({ x: last.x, y: last.y, t: t - FRAME_MS });
    samples.push({ x, y, t });
    const cut = t - KEEP_MS;
    let i = 0;
    while (i < samples.length - 2 && samples[i].t < cut) i++;
    if (i > 0) samples = samples.slice(i);
    return t;
  }

  /** The finger's speed (px/s) over its last `win` ms, as of the newest sample. */
  function speedOver(win) {
    const n = samples.length;
    if (n < 2) return 0;
    const cur = samples[n - 1];
    let ref = samples[0];
    for (let i = n - 2; i >= 0; i--) {
      if (samples[i].t <= cur.t - win) {
        ref = samples[i];
        break;
      }
    }
    // A finger that rested and then jumped has an old reference: it moved within the window.
    const dt = Math.min(cur.t - ref.t, win);
    if (dt < 1) return 0;
    return (Math.hypot(cur.x - ref.x, cur.y - ref.y) / dt) * 1000;
  }

  /**
   * How fast the finger is moving: its speed over the last SPEED_WINDOW_MS, or over the last
   * QUICK_MS if that is higher, so the first quick step of a flick out of a rest locks the aim
   * at once instead of a frame or two late.
   */
  function fingerSpeed() {
    return Math.max(speedOver(SPEED_WINDOW_MS), speedOver(QUICK_MS));
  }

  /** The settled point at time t (pure: nothing is stored). Times only go forward. */
  function settledAt(hold, t) {
    let sx = hold.sx;
    let sy = hold.sy;
    let from = hold.ts;
    if (hold.locked) from = Math.max(from, hold.tl + LOCK_HOLD_MS);
    const dt = t - from;
    if (dt > 0) {
      const a = 1 - Math.exp(-dt / Math.max(1, num(tu.aimSettleMs, 70)));
      sx += (hold.fx - sx) * a;
      sy += (hold.fy - sy) * a;
    }
    return { sx, sy };
  }

  /** The hand's wander at time t, bounded per axis by tuning.sway * Rd * the set's sway. */
  function swayAt(hold, t) {
    const amp = num(tu.sway, 0) * g.Rd * setSpec(hold.set, tu).sway;
    if (amp <= 0) return { x: 0, y: 0 };
    const el = Math.max(0, t - hold.t0);
    let x = 0;
    let y = 0;
    for (let k = 0; k < 3; k++) {
      x += SWAY_X[k].w * Math.sin((2 * Math.PI * el) / SWAY_X[k].period + hold.px[k]);
      y += SWAY_Y[k].w * Math.sin((2 * Math.PI * el) / SWAY_Y[k].period + hold.py[k]);
    }
    return { x: amp * x, y: amp * y };
  }

  /** Where the ring is at time t: the settled point mapped onto the board, plus the sway. */
  function ringAt(hold, t) {
    const { sx, sy } = settledAt(hold, t);
    const sw = swayAt(hold, t);
    return {
      x: g.bx + (sx - g.pad.cx) * g.aimGain + sw.x,
      y: g.by + (sy - g.pad.cy) * g.aimGain + sw.y,
    };
  }

  /** A normal draw (Box-Muller). */
  function normal() {
    const u1 = Math.max(rnd(), 1e-12);
    const u2 = rnd();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }

  function land(shot, hold) {
    const Rd = g.Rd;
    const speed = Math.hypot(shot.vx, shot.vy);
    const ux = shot.vx / speed;
    const uy = shot.vy / speed;
    const sweet = num(tu.sweetSpeed, 1900) * g.s * setSpec(hold.set, tu).speed;
    const q = speed / sweet;
    let x;
    let y;
    if (hold.mode === 'aim') {
      const ring = ringAt(hold, releaseT);
      x = ring.x;
      y = ring.y;
      const d = num(tu.aimStraight, 0.04);
      if (Math.abs(ux) > d) x += num(tu.aimDrift, 0) * Rd * (ux - Math.sign(ux) * d);
      const b = num(tu.sweetBand, 0.22);
      if (q < 1 - b) y += num(tu.aimDrop, 0) * Rd * (1 - b - q);
      else if (q > 1 + b) y -= num(tu.aimRise, 0) * Rd * (q - (1 + b));
    } else {
      x = g.bx + (shot.x - g.pad.cx) * num(tu.flickStand, 0) + (ux / -uy) * num(tu.flickThrow, 0) * Rd;
      y = g.by - ((q - 1) / Math.max(1e-6, num(tu.flickSpan, 0.4))) * Rd;
    }
    const seed = Math.floor(rnd() * 2147483647);
    const sigma = num(tu.scatter, 0) * Rd;
    if (sigma > 0) {
      x += normal() * sigma;
      y += normal() * sigma;
    }
    const w = g.wall;
    x = Math.min(w.x1, Math.max(w.x0, x));
    y = Math.min(w.y1, Math.max(w.y0, y));
    const flight = num(tu.flightMs, 520);
    const dur = Math.min(FLIGHT_MAX * flight, Math.max(FLIGHT_MIN * flight, flight / q));
    return { x0: shot.x, y0: shot.y, x, y, speed, dur, mode: hold.mode, seed };
  }

  const flick = createFlick({
    geo,
    tuning: flickTuning(),
    onHold,
    onCancel() {
      const at = samples[samples.length - 1];
      samples = [];
      h = null;
      // flick.js cancels a release under the minimum speed: that is a lift, not a cancel.
      if ((inUp || inMove) && onLift) onLift(at ? at.x : flick.x, at ? at.y : flick.y);
      else if (onCancel) onCancel();
    },
    onShot(shot) {
      const hold = h;
      samples = [];
      h = null;
      if (!hold) return;
      const th = land(shot, hold);
      if (onThrow) onThrow(th);
    },
  });

  return {
    get enabled() {
      return flick.enabled;
    },
    set enabled(v) {
      flick.enabled = v;
      if (!flick.held) {
        samples = [];
        h = null;
      }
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
      h = null;
      const ok = flick.down(x, y, tMs);
      if (!ok) return false;
      push(x, y, tMs);
      h = {
        mode: curMode,
        set: curSet,
        t0: tMs,
        px: [0, 0, 0],
        py: [0, 0, 0],
        sx: x,
        sy: y,
        ts: tMs,
        fx: x,
        fy: y,
        locked: false,
        tl: tMs,
      };
      if (curMode === 'aim') {
        for (let k = 0; k < 3; k++) h.px[k] = rnd() * 2 * Math.PI;
        for (let k = 0; k < 3; k++) h.py[k] = rnd() * 2 * Math.PI;
      }
      return true;
    },

    move(x, y, tMs) {
      if (!flick.held || !h) return;
      const t = push(x, y, tMs);
      // Settle over the time since the last event with the finger where it was then (a resting
      // finger sends no events), then take the new position and whether it is flicking.
      const s = settledAt(h, t);
      h.sx = s.sx;
      h.sy = s.sy;
      h.ts = t;
      h.fx = x;
      h.fy = y;
      h.locked = fingerSpeed() >= num(tu.aimLockSpeed, 450) * g.s;
      h.tl = t;
      releaseT = t;
      inMove = true;
      try {
        flick.move(x, y, t);
      } finally {
        inMove = false;
      }
    },

    up(tMs) {
      if (!flick.held) return false;
      releaseT = Math.max(tMs, samples.length ? samples[samples.length - 1].t : tMs);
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
      h = null;
    },

    setGeo(geo2, tuning2) {
      g = geo2;
      tu = tuning2;
      flick.setGeo(geo2, flickTuning());
    },

    /** Takes effect at the next hold. */
    setMode(m) {
      curMode = m === 'flick' ? 'flick' : 'aim';
    },

    /** Takes effect at the next hold. */
    setSet(i) {
      curSet = i;
    },

    /** Where the ring is at `tMs`: only in 'aim' mode while held. Changes nothing. */
    aimAt(tMs) {
      if (!h || !flick.held || h.mode !== 'aim') return null;
      return ringAt(h, tMs);
    },
  };
}
