// Rec Room flick input. `createFlick` is pure logic (lane coordinates and
// millisecond timestamps in, no DOM); `bindFlickPointer` wires it to a canvas.
// See docs/rec-room/CONTRACT.md section 6 and PRD 8.2 (F1 to F5).

import { playTuning } from './tuning.js';

const STILL_MS = 60; // finger still for this long before lift: velocity zero
const MIN_SPAN_MS = 8; // a fit over less time than this is just noise
const MOVE_EPS = 0.5; // px; smaller than this is the same place
const KEEP_MS = 300; // how much history to keep
const GAP_MS = 32; // no events for this long means the finger was resting
const FRAME_MS = 16; // a resting finger is assumed to have started moving this long before its next event

/**
 * Least-squares slope of position against time over the samples inside the
 * window ending at `tMs`. A fit uses every sample, so one jittery or
 * quantised touch point cannot swing the result the way a first-to-last
 * difference does. Returns zero with fewer than two samples in the window or
 * when they span too little time.
 * @returns {[number, number]} velocity in px/s
 */
function windowVelocity(samples, tMs, windowMs) {
  const from = tMs - windowMs;
  let n = 0;
  let mt = 0;
  let mx = 0;
  let my = 0;
  for (const s of samples) {
    if (s.t < from) continue;
    n++;
    mt += s.t;
    mx += s.x;
    my += s.y;
  }
  if (n < 2) return [0, 0];
  mt /= n;
  mx /= n;
  my /= n;
  let stt = 0;
  let stx = 0;
  let sty = 0;
  let tmin = Infinity;
  let tmax = -Infinity;
  for (const s of samples) {
    if (s.t < from) continue;
    const dt = s.t - mt;
    stt += dt * dt;
    stx += dt * (s.x - mx);
    sty += dt * (s.y - my);
    if (s.t < tmin) tmin = s.t;
    if (s.t > tmax) tmax = s.t;
  }
  if (tmax - tmin < MIN_SPAN_MS || stt < 1e-9) return [0, 0];
  return [(stx / stt) * 1000, (sty / stt) * 1000];
}

/**
 * @param {{ geo: object, tuning: object, onHold?: Function, onShot?: Function, onCancel?: Function }} opts
 */
export function createFlick({ geo, tuning, onHold, onShot, onCancel }) {
  let g = geo;
  let tu = tuning;
  let enabled = true;
  let held = false;
  let px = 0;
  let py = 0;
  let samples = [];

  const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);

  function clampX(x) {
    return Math.min(g.holdMaxX, Math.max(g.holdMinX, x));
  }

  function push(x, y, t) {
    const last = samples[samples.length - 1];
    if (last && t < last.t) t = last.t; // never let time run backwards
    // A resting finger sends no events, so its last sample can be old. Without
    // this, a hold followed by a sudden flick has one sample in the window and
    // reads as no movement at all.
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

  /** Release at the puck position at time tMs. */
  function release(tMs) {
    const pt = playTuning(tu); // the long table rescales the gain and the speed limits
    const windowMs = num(pt.flickWindowMs, 80);
    const gain = num(pt.flickGain, 1);
    const maxSpeed = num(pt.maxSpeed, 6000);
    const minShot = num(pt.minShotSpeed, 250);
    let vx = 0;
    let vy = 0;
    const last = samples[samples.length - 1];
    if (last) {
      // When did the finger arrive at where it is now? If that was long ago it stopped.
      let arrive = last.t;
      for (let i = samples.length - 2; i >= 0; i--) {
        const s = samples[i];
        if (Math.abs(s.x - last.x) > MOVE_EPS || Math.abs(s.y - last.y) > MOVE_EPS) break;
        arrive = s.t;
      }
      const still = tMs - arrive >= STILL_MS;
      if (!still) {
        [vx, vy] = windowVelocity(samples, tMs, windowMs);
        vx *= gain * num(pt.flickSide, 1); // the long table does not stretch a flick sideways
        vy *= gain;
        const sp = Math.sqrt(vx * vx + vy * vy);
        if (sp > maxSpeed) {
          vx = (vx / sp) * maxSpeed;
          vy = (vy / sp) * maxSpeed;
        }
      }
    }
    const x = px;
    const y = py;
    drop();
    if (-vy < minShot) {
      if (onCancel) onCancel();
      return false;
    }
    if (onShot) onShot({ x, y, vx, vy });
    return true;
  }

  const flick = {
    get enabled() {
      return enabled;
    },
    set enabled(v) {
      enabled = !!v;
      if (!enabled && held) drop(); // silent
    },
    get held() {
      return held;
    },
    get x() {
      return px;
    },
    get y() {
      return py;
    },

    /** Grab the puck if (x, y) is in the approach area. */
    down(x, y, tMs) {
      if (!enabled) return false;
      if (x < 0 || x > g.W || y < g.nearFoulY || y > g.L) return false;
      held = true;
      samples = [];
      px = clampX(x);
      py = Math.min(g.holdMaxY, y);
      push(x, y, tMs);
      if (onHold) onHold(px, py);
      return true;
    },

    /** Finger moved. May release the puck at the near foul line. */
    move(x, y, tMs) {
      if (!enabled || !held) return;
      const nx = clampX(x);
      const ny = Math.min(g.holdMaxY, y);
      if (ny < g.nearFoulY) {
        // Crossed the line between the last position and this one: release exactly on it,
        // with the velocity the finger has right now (the real sample, not a made-up one).
        const f = py > ny ? (py - g.nearFoulY) / (py - ny) : 0;
        const cx = px + (nx - px) * f;
        push(x, y, tMs);
        px = cx;
        py = g.nearFoulY;
        release(tMs);
        return;
      }
      px = nx;
      py = ny;
      push(x, y, tMs);
      if (onHold) onHold(px, py);
    },

    /** Finger lifted. */
    up(tMs) {
      if (!held) return false;
      if (!enabled) {
        drop();
        return false;
      }
      return release(tMs);
    },

    /** Drop the hold without a shot. */
    cancel() {
      if (!held) return;
      drop();
      if (onCancel) onCancel();
    },

    setGeo(geo2, tuning2) {
      g = geo2;
      tu = tuning2;
    },
  };
  return flick;
}

/**
 * Pointer events with capture, one pointer at a time, coalesced samples,
 * event.timeStamp, no added delay. Touches the DOM only when called.
 * @returns {() => void} unbind
 */
export function bindFlickPointer(canvas, lane, flick) {
  let active = null; // pointerId
  const pt = { x: 0, y: 0 };
  let lastSx = NaN;
  let lastSy = NaN;

  function toLane(e) {
    const r = canvas.getBoundingClientRect();
    lane.screenToLane(e.clientX - r.left, e.clientY - r.top, pt);
    return pt;
  }

  function onDown(e) {
    e.preventDefault();
    if (active !== null) return;
    const p = toLane(e);
    if (!flick.down(p.x, p.y, e.timeStamp)) return;
    active = e.pointerId;
    lastSx = e.clientX;
    lastSy = e.clientY;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic or already-released pointer */
    }
  }

  function end() {
    active = null;
  }

  function onMove(e) {
    if (e.pointerId !== active) return;
    e.preventDefault();
    const co = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
    const list = co && co.length ? co : [e];
    for (const c of list) {
      if (!flick.held) break;
      const p = toLane(c);
      lastSx = c.clientX;
      lastSy = c.clientY;
      flick.move(p.x, p.y, c.timeStamp || e.timeStamp);
    }
    if (!flick.held) end(); // auto-released at the foul line, or cancelled from outside
  }

  function onUp(e) {
    if (e.pointerId !== active) return;
    e.preventDefault();
    if (flick.held) {
      if (Math.abs(e.clientX - lastSx) > 0.5 || Math.abs(e.clientY - lastSy) > 0.5) {
        const p = toLane(e);
        flick.move(p.x, p.y, e.timeStamp);
      }
      if (flick.held) flick.up(e.timeStamp);
    }
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    end();
  }

  function onCancel(e) {
    if (e.pointerId !== active) return;
    flick.cancel();
    end();
  }

  function onLost(e) {
    if (e.pointerId !== active) return;
    if (flick.held) flick.cancel();
    end();
  }

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('lostpointercapture', onLost);

  return function unbind() {
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onCancel);
    canvas.removeEventListener('lostpointercapture', onLost);
    if (active !== null && flick.held) flick.cancel();
    active = null;
  };
}
