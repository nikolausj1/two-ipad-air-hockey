// Foosball: the hands. Fingers in, where each rod should be out. No DOM and no clock of its own (every call is
// given its time, ms), so tools/recroom-foosball-hands-test.mjs plays scripted fingers through it into the
// real sim. See docs/rec-room/CONTRACT-foosball.md sections 6 and 12.
//
//   const hands = createHands({ sides: ['host'], handles: 2 });
//   hands.down(id, side, 'def' | 'off', t, x, y, { full, fx, up });  hands.move(id, t, x, y);  hands.up(id);
//       full  CSS px of finger that move this handle from the middle to its stop
//       fx    +1 where right on the screen is world +x, -1 where it is world -x
//       up    -1 where away from this player is up the screen, +1 where it is down (the far player of two)
//   hands.advance(t, ctx)      bring the hands to `t`: a few ms at a time, one call for each step of the sim
//   hands.want(side)  -> [{ s, a } x 4]      the sim's input
//
// A finger holds a handle by how far it has moved, not by where it is.
//
// ACROSS. The slide is a fraction of the way to the stop, the same for all of the handle's rods. A finger that
// pushes on past the stop takes a new hold after SLIP px, so it does not have to come all the way back first.
//
// ALONG. Three things, told apart by how fast the finger goes:
//   a slow push     the angle follows the finger (`pxPerRad`), so the foot pushes the ball: a pass
//   a pull back     the same the other way, up to BACK: past MAN.A_CLEAR the men are clear of the ball. A finger
//                   that stays back holds them there; anywhere else a finger at rest lets the men hang (a wall)
//   a flick         from `flickAt` px/s on it is a kick, and a kick is one whole stroke: a short backswing, unless
//                   the men are back already, and then forward to the end as fast as the finger went. The sim
//                   makes the ball's speed out of the foot's, and a foot that starts against the ball never gets
//                   going (3 m/s at most), so the backswing is what makes a shot out of a trapped ball. It costs
//                   25 ms. A stroke once begun goes on if the finger lifts: a flick of 40 px is over in 27 ms.
// The finger's speed over the glass sets the kick, never the table's scale, so a phone kicks like an iPad.

import { MAN, RODS, HANDLES, TABLE, endOf, rodY } from './table.js';

/** What the owner can turn in the Tuning panel. */
export const HANDS = {
  padGain: 1, // 1: the drawn handle stays under the thumb; 1.5: two thirds of the thumb's way
  pxPerRad: 22, // CSS px along that turn the men one radian, slowly
  flickAt: 620, // CSS px/s from which a push is a kick
  flickPower: 1, // how fast a kick swings, of what the finger's speed says
  backswing: 1, // rad a kick swings back first
  settle: 90, // ms: how fast the men swing back down
};
export const HANDS_META = [
  { key: 'flickPower', label: 'Kick strength', min: 0.4, max: 1.8, step: 0.05 },
  { key: 'flickAt', label: 'Flick starts at (px/s)', min: 300, max: 1200, step: 20 },
  { key: 'backswing', label: 'Kick backswing', min: 0, max: 1.3, step: 0.05 },
  { key: 'pxPerRad', label: 'Push distance (px a radian)', min: 12, max: 60, step: 1 },
  { key: 'padGain', label: 'Thumb slide gain', min: 0.6, max: 2.5, step: 0.05 },
  { key: 'settle', label: 'Men swing down in (ms)', min: 30, max: 300, step: 10 },
];
export function cleanHands(t) {
  const out = { ...HANDS };
  for (const { key, min, max } of HANDS_META) {
    const v = t && typeof t === 'object' ? t[key] : undefined;
    if (typeof v === 'number' && Number.isFinite(v)) out[key] = Math.min(max, Math.max(min, v));
  }
  return out;
}

// The finger's speed, CSS px/s, and how fast the kick swings, rad/s. The sim turns a rod 78 rad/s at most; asking
// for more only makes it get there sooner.
const SWING = [[0, 24], [620, 30], [800, 44], [1500, 57], [2000, 140], [2600, 400]];
const HARD = [1500, 2000]; // between these the backswing grows from the short one to the long one
const SNAP_MS = [12, 16];
const SNAP_MORE = 0.3; // rad deeper, at the hard end

const WINDOW_MS = 26; // the speed is measured over the last samples this long
const REST_MS = 20; // after a gap this long the finger had stopped: it began to move just before this sample ...
const ONSET_MS = 16; // ... this long before, say
const START_PX = 8; // a kick needs this much of a way: a touch landing or a twitch is none
const EARLY_MS = 45; // a finger this newly on its way ...
const EARLY = 0.5; // ... and this fast, of flickAt, may be starting a flick: nudging the ball now would spoil it
const LATER = 4; // rad/s: what was held back so is let out at this rate
const LEAN = 0.7; // a kick goes at least this much forward for each px across
const AIM = [0.25, 0.8]; // a kick keeps the men where they were aimed: only this share of the finger's way across counts,
const AIM_BY = [0.6, 1.2]; // the first for a straight one, the second for one that goes this much across for each px forward
const DRIFT = [0.35, 0.7]; // below the first a finger is sliding, and a thumb's arc must not tilt the men
const IDLE_MS = 110; // no way along for this long: the men swing down
const HOLD_BACK = -0.45; // rad: pulled back farther than this they stay
const BACK = -1.15; // rad: as far back as a pull takes them
const PUSH = 0.8; // rad: as far forward as a slow push does (a man past A_CLEAR is no wall)
const AFTER_MS = 70; // the men stay up this long after a kick
const CALM = 0.4; // of flickAt: the finger is this slow before it can kick again
const SMOOTH_MS = 10; // samples come 8 or 16 ms apart; the angle runs smoothly through them
const DOWN = 14; // rad/s: the fastest the men swing back down
const LIFT = 18; // rad/s: and are pulled back. With the ball behind the man ...
const HEEL = 7; // ... only this fast, so that the heel does not shoot at one's own goal
const SLIP = 10; // px past the stop before the finger takes a new hold
const TAKE_PX = 12; // a second finger takes a handle over when it moves this far ...
const STALE_MS = 400; // ... and the first has not really moved for this long (a palm)
const PAUSE_MS = 900; // a finger that has been moving may pause this long before another one gets its handle
const STILL_PX = 6; // nearer than this to where it last counted as moving, a finger only wobbles
const PULLED = 0.15; // rad: a finger that has pulled back this much keeps the men up; one that only landed does not

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const ramp = (v, [a, b]) => clamp((v - a) / (b - a), 0, 1);
function swingOf(v) {
  for (let i = 1; i < SWING.length; i++) {
    const [v0, w0] = SWING[i - 1];
    const [v1, w1] = SWING[i];
    if (v <= v1) return w0 + ((w1 - w0) * (v - v0)) / (v1 - v0);
  }
  return SWING[SWING.length - 1][1];
}

/** Which of `side`'s rods have the ball close behind a man (the wrong side of him to kick it). */
export function behindOf(state, side) {
  const b = state.ball;
  return RODS.map((r, i) => {
    if (!b.live) return false;
    const f = (b.y - rodY(side, i, state.gap)) * -endOf(side);
    if (f > 0 || f < -0.08) return false;
    const wide = MAN.W / 2 + TABLE.BALL_R + 0.015;
    return r.men.some((m) => Math.abs(b.x - m - state.rods[side][i].s) < wide);
  });
}

/**
 * @param {object} o
 * @param {string[]} o.sides the sides this device plays
 * @param {1|2} [o.handles] 1: every touch of a player works all four rods
 * @param {object} [o.tuning]
 * @param {() => number} [o.small] a small screen's strokes are shorter: this share of an iPad's px counts as the same
 */
export function createHands({ sides, handles = 2, tuning, small = () => 1 }) {
  let T = cleanHands(tuning);
  let one = handles === 1;
  const fingers = new Map(); // id -> { h, x, y, map, at }: where, and when, it last moved; for one that waits, where it last had to
  const make = (side, name) => ({
    side,
    name,
    rods: HANDLES[name],
    f: 0, // the slide, -1 to 1, in world x
    raw: 0, // the same, not cut off at the stop
    to: 0, // the angle the finger asks for
    a: [0, 0, 0, 0], // the angle each rod is asked for
    id: null,
    map: null,
    trail: [], // { t, x, y }: this stroke's last samples
    onset: null,
    kept: 0, // rad of a push held back a moment, while it may still become a flick
    guess: false, // the first of the trail is a guess at when it began
    pulled: 0, // rad this finger has pulled back, all told
    alongAt: -1e9, // the finger last went along ...
    pushAt: -1e9, // ... and last away from the player
    spent: false, // it has kicked, and has not slowed down since
    kick: null, // { t0, v, across, swinging, doneAt, back: which rods swing back first }
    queue: [], // samples not reached yet
  });
  const table = {};
  for (const side of sides) table[side] = { def: make(side, 'def'), off: make(side, 'off'), t: null };
  /** With one handle for all, the defense one holds the finger and the offense one does as it does. */
  const pick = (side, name) => table[side][one ? 'def' : name];

  function speed(h) {
    const b = h.trail[h.trail.length - 1];
    const a = h.trail[0];
    if (!a || a === b) return { v: 0, across: 0 };
    const ms = Math.max(4, b.t - a.t);
    const k = small();
    return { v: (((b.y - a.y) * h.map.up) / ms / k) * 1000, across: (Math.abs(b.x - a.x) / ms / k) * 1000 };
  }

  function take(h, q) {
    h.map = q.map;
    h.trail = [{ t: q.t, x: q.x, y: q.y, raw: h.f }];
    h.onset = h.trail[0];
    h.guess = false;
    h.spent = false;
    h.kept = 0;
    h.raw = h.f;
    h.pulled = 0;
    h.alongAt = q.t;
  }

  function moved(h, q, ctx) {
    const last = h.trail[h.trail.length - 1];
    if (!last) return;
    const p = { t: Math.max(q.t, last.t + 0.5), x: q.x, y: q.y };
    const dx = p.x - last.x;
    const dy = (p.y - last.y) * h.map.up;
    if (!dx && !dy) return;
    if (p.t - last.t > REST_MS) {
      h.trail = [{ t: p.t - ONSET_MS, x: last.x, y: last.y, raw: h.raw }, p];
      h.onset = h.trail[0];
      h.guess = true;
    } else {
      if (h.guess) h.trail.shift();
      h.guess = false;
      h.trail.push(p);
      while (h.trail.length > 2 && h.trail[0].t < p.t - WINDOW_MS) h.trail.shift();
    }

    const more = SLIP / h.map.full;
    const slide = ((dx * h.map.fx) / h.map.full) * (h.map.gain ? T.padGain : 1);
    h.raw = clamp(h.raw + slide * (h.kick ? h.kick.across : 1), -1 - more, 1 + more);
    h.f = clamp(h.raw, -1, 1);
    p.raw = h.raw;

    const { v, across } = speed(h);
    if (h.kick) {
      h.kick.v = Math.max(h.kick.v, v);
      return;
    }
    if (v < T.flickAt * CALM) h.spent = false;
    const way = (p.y - h.onset.y) * h.map.up;
    if (!h.spent && v >= T.flickAt && v >= LEAN * across && way >= START_PX * small()) return begin(h, p.t, v, across, ctx);
    if (dy > 0 && h.spent) return;
    const steep = across > 0 ? Math.abs(v) / across : 1;
    const along = (dy * ramp(steep, DRIFT)) / (T.pxPerRad * small());
    if (dy > 0 && (h.guess || (v > T.flickAt * EARLY && p.t - h.onset.t < EARLY_MS))) {
      h.kept += along;
      return;
    }
    if (along < 0) h.kept = 0;
    push(h, along, p.t);
  }
  /** The angle goes along with the finger. */
  function push(h, along, t) {
    if (Math.abs(along) > 0.01) h.alongAt = t;
    if (along > 0.01) h.pushAt = t;
    h.pulled = clamp(h.pulled - along, 0, -BACK);
    const now = mean(h);
    // The finger turns round: it goes on from where the men are, not from where it had wanted them.
    if (along < 0) h.to = Math.max(BACK, Math.min(h.to, Math.max(now, 0)) + along);
    else if (h.to < PUSH) h.to = Math.min(PUSH, Math.max(h.to, Math.min(now, 0)) + along);
  }
  const rodsOf = (h) => (one ? [0, 1, 2, 3] : h.rods);
  const mean = (h) => rodsOf(h).reduce((s, i) => s + h.a[i], 0) / rodsOf(h).length;

  function begin(h, t, v, across, ctx) {
    const behind = (ctx && ctx.behind) || [];
    const share = AIM[0] + (AIM[1] - AIM[0]) * ramp(across / v, AIM_BY);
    const from = h.trail[0].raw ?? h.raw;
    h.raw = from + (h.raw - from) * share; // the flick's first samples too
    h.f = clamp(h.raw, -1, 1);
    h.kick = { t0: t, v, across: share, swinging: false, doneAt: 0, back: h.a.map((a, i) => T.backswing > 0.05 && a > HOLD_BACK && !behind[i]) };
    h.spent = true;
    h.kept = 0;
    h.pulled = 0;
  }

  function swing(h, t, dt, ctx) {
    const k = h.kick;
    const hard = ramp(k.v, HARD);
    if (!k.swinging) {
      const ms = SNAP_MS[0] + (SNAP_MS[1] - SNAP_MS[0]) * hard;
      if (k.back.some((b, i) => b && rodsOf(h).includes(i)) && t - k.t0 < ms) {
        for (const i of rodsOf(h)) if (k.back[i]) h.a[i] = Math.max(-MAN.A_MAX, -T.backswing - SNAP_MORE * hard * T.backswing);
        return;
      }
      k.swinging = true;
      // Forward from where the men have got to, not from where the backswing was aimed.
      for (const i of rodsOf(h)) if (k.back[i]) h.a[i] = ctx && ctx.rods ? Math.max(h.a[i], ctx.rods[i].a) : Math.max(h.a[i], -0.4);
    }
    const w = swingOf(k.v) * T.flickPower;
    let end = true;
    for (const i of rodsOf(h)) {
      h.a[i] = Math.min(MAN.A_MAX, h.a[i] + w * dt);
      if (h.a[i] < MAN.A_MAX) end = false;
    }
    if (!end) return;
    if (!k.doneAt) k.doneAt = t;
    if (t - k.doneAt < AFTER_MS) return;
    h.kick = null;
    h.to = MAN.A_MAX;
    h.pushAt = -1e9; // straight down again, whatever the finger does
  }

  function follow(h, t, dt, ctx) {
    if (h.kept && t - h.onset.t > EARLY_MS) {
      const some = Math.min(h.kept, LATER * dt);
      push(h, some, t);
      h.kept -= some;
    }
    // Men left up by the last finger come down under a new one that only rests there, as if nobody held them.
    const rest = h.id === null || (h.to > HOLD_BACK ? t - (h.to > 0 ? h.pushAt : h.alongAt) > IDLE_MS : h.pulled < PULLED);
    if (rest) h.to -= clamp(h.to * (1 - Math.exp((-dt * 1000) / T.settle)), -DOWN * dt, DOWN * dt);
    if (Math.abs(h.to) < 0.002) h.to = 0;
    const behind = (ctx && ctx.behind) || [];
    const k = 1 - Math.exp((-dt * 1000) / SMOOTH_MS);
    for (const i of rodsOf(h)) {
      const err = h.to - h.a[i];
      h.a[i] = Math.abs(err) < 0.002 ? h.to : h.a[i] + Math.max(err * k, -(behind[i] ? HEEL : LIFT) * dt);
    }
  }

  const hold = (id, h, x, y, t, map) => {
    h.id = id;
    Object.assign(fingers.get(id), { x, y, at: t, x0: x, y0: y, goes: false });
    h.queue.push({ k: 'down', t, x, y, map });
  };

  return {
    /** A finger lands on a handle. A second one on the same handle waits (see TAKE_PX). */
    down(id, side, name, t, x, y, map) {
      if (!table[side]) return;
      const h = pick(side, name);
      fingers.set(id, { h, x, y, map, at: t });
      if (h.id === null) hold(id, h, x, y, t, map);
    },
    move(id, t, x, y) {
      const g = fingers.get(id);
      if (!g) return;
      const { h } = g;
      if (h.id === id) {
        // Only a real move keeps the handle: a palm that lies there wobbles for ever.
        if (Math.hypot(x - g.x, y - g.y) >= STILL_PX) Object.assign(g, { x, y, at: t, goes: g.goes || Math.hypot(x - g.x0, y - g.y0) >= TAKE_PX });
        return void h.queue.push({ k: 'move', t, x, y });
      }
      const holder = h.id !== null && fingers.get(h.id);
      if (holder && t - holder.at < (holder.goes ? PAUSE_MS : STALE_MS)) return void Object.assign(g, { x, y });
      if (Math.hypot(x - g.x, y - g.y) < TAKE_PX) return;
      if (holder) Object.assign(holder, h.trail[h.trail.length - 1]);
      hold(id, h, x, y, t, g.map);
    },
    up(id) {
      const g = fingers.get(id);
      fingers.delete(id);
      if (g && g.h.id === id) g.h.id = null;
    },
    /** All let go, at once: a finger still on the glass has to be put down anew. */
    clear() {
      fingers.clear();
      for (const side of sides) for (const h of [table[side].def, table[side].off]) Object.assign(h, { id: null, queue: [], trail: [], kick: null, kept: 0 });
    },
    advance(t, ctx = {}) {
      for (const side of sides) {
        const g = table[side];
        const dt = g.t === null ? 0 : clamp((t - g.t) / 1000, 0, 0.1);
        g.t = t;
        const c = ctx[side];
        for (const h of one ? [g.def] : [g.def, g.off]) {
          while (h.queue.length && h.queue[0].t <= t) {
            const q = h.queue.shift();
            if (q.k === 'down') take(h, q);
            else if (q.k === 'move') moved(h, q, c);
          }
          if (h.kick) swing(h, t, dt, c);
          else follow(h, t, dt, c);
        }
        if (one) Object.assign(g.off, { f: g.def.f, raw: g.def.f, to: g.def.to, a: g.def.a.slice() });
      }
    },
    want(side) {
      const { def, off } = table[side];
      return RODS.map((r, i) => {
        const h = i < 2 ? def : off;
        return { s: h.f * r.travel, a: h.a[i] };
      });
    },
    /** Is a finger on this handle? (With one handle for all, on both.) */
    held: (side, name) => pick(side, name).id !== null,
    /** Is this handle in the middle of a kick? (Tests and dev pages.) */
    kicking: (side, name) => !!pick(side, name).kick,
    get handles() {
      return one ? 1 : 2;
    },
    setHandles(n) {
      if ((n === 1) === one) return;
      this.clear();
      one = n === 1;
    },
    get tuning() {
      return { ...T };
    },
    setTuning(t) {
      T = cleanHands(t);
    },
  };
}

/** The rod of a handle that slides farthest: on the playfield it is the one that follows the finger. */
export function longestOf(name, handles = 2) {
  const list = handles === 1 ? [0, 1, 2, 3] : HANDLES[name];
  return list.reduce((best, i) => (RODS[i].travel > RODS[best].travel ? i : best), list[0]);
}
