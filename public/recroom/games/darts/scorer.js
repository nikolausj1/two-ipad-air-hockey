// Darts scorer (package S): the scoreboard across the far end of the table, in three looks and for
// four games, plus the big animated calls. See docs/rec-room/CONTRACT-darts.md section 9.
//
// How it is built: one layout per game (x01, cricket, clock, count-up; two players and one) that
// asks a "renderer" for a handful of primitives (a number, a word, a mark, a lamp, a rule, a plate,
// a clock cell). Each look has its own renderer:
//   0 Pub        chalk on slate in an oak frame. Hand-written strokes from a stroke font drawn here
//                from lines and arcs; every stroke is dusty, thicker where it starts, with gaps.
//   1 Arcade     a late-80s coin-op display: smoked glass, red seven-segment digits with the unlit
//                segments faintly there, round lamps, printed legends.
//   2 Blacklight neon tubes (core, halo, a faint reflection on the wall) and glowing dots on black.
// Everything animates only from model.nowMs, model.changedAt and call.t, so both iPads match.
// Nothing touches the DOM at import time; offscreen canvases are made lazily and only when a
// document exists, so this module imports under plain node.

import { CALL_MS } from './cycle.js';

// ------------------------------------------------------------------ small helpers

const TAU = Math.PI * 2;
const D2R = Math.PI / 180;
const SANS = '"Avenir Next Condensed", "Futura", "Helvetica Neue", Arial, sans-serif';

/** Clamp that turns NaN into the low end, so no NaN is ever handed to the canvas. */
const clamp = (v, a, b) => (!(v >= a) ? a : v > b ? b : v);
const seg = (t, a, b) => clamp((t - a) / (b - a), 0, 1);
const ease = (x) => x * x * (3 - 2 * x);
const easeOut = (x) => 1 - (1 - x) * (1 - x);
const fin = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v) => (v === null || v === undefined ? '' : String(v));

/** Deterministic hash of an integer to 0..1, so strokes never shimmer from frame to frame. */
function hash(n) {
  n = Math.imul(n | 0, 0x2c1b3c6d) ^ 0x5bd1e995;
  n = Math.imul(n ^ (n >>> 15), 0x297a2d39);
  n = Math.imul(n ^ (n >>> 13), 0x1b873593);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
const jit = (n) => hash(n) * 2 - 1;
function strHash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h | 0;
}

function rrect(c, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

/** A canvas to cache into, or null when there is no DOM (node). */
function makeCanvas(w, h) {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.ceil(w));
  cv.height = Math.max(1, Math.ceil(h));
  return cv;
}

/**
 * Give a canvas's backing store back at once (iPad Safari counts canvas memory against a hard limit
 * and collects slowly): a 1 x 1 canvas is all a dropped cache may leave behind.
 */
function dropCanvas(cv) {
  if (cv) {
    cv.width = 1;
    cv.height = 1;
  }
}

/** How many device pixels one unit of the context's coordinates covers (for caches). */
function ctxScale(ctx) {
  if (!ctx.getTransform) return 1;
  const m = ctx.getTransform();
  if (!m || !(m.a === m.a) || !(m.b === m.b)) return 1;
  return clamp(Math.round(Math.hypot(m.a, m.b) * 2) / 2, 1, 3);
}

/**
 * The context's plain scale and offset when it has no rotation or skew, else null; caches use it to
 * land a baked picture on whole device pixels, so it stays as crisp as drawing it live.
 */
function snapTM(ctx) {
  if (!ctx.getTransform) return null;
  const m = ctx.getTransform();
  if (!m || !(m.a > 0) || !(m.d > 0) || !(Math.abs(m.b) < 1e-6) || !(Math.abs(m.c) < 1e-6) || !Number.isFinite(m.e) || !Number.isFinite(m.f)) return null;
  return { a: m.a, d: m.d, e: m.e, f: m.f };
}

/** Draw `cv` (a w x h unit picture) with its corner at the context's origin, on whole device pixels. */
function blit(ctx, cv, w, h) {
  const tm = env.tm;
  if (tm) ctx.drawImage(cv, (Math.round(tm.e) - tm.e) / tm.a, (Math.round(tm.f) - tm.f) / tm.d, w, h);
  else ctx.drawImage(cv, 0, 0, w, h);
}

/** `rgb.join(',')` for the colour constants that end up in cache keys, made once each. */
const rgbKeys = new WeakMap();
function rgbKey(rgb) {
  let k = rgbKeys.get(rgb);
  if (k === undefined) {
    k = rgb.join(',');
    rgbKeys.set(rgb, k);
  }
  return k;
}

const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${clamp(a, 0, 1).toFixed(3)})`;
const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

// ------------------------------------------------------------------ per-draw environment
// Set at the start of every draw / drawCall (they are synchronous, so a module level object is safe).

const env = {
  now: 0, // model.nowMs
  changedAt: -1e9, // model.changedAt
  mem: null, // what each key showed last, to animate from (per scorer)
  sprites: null, // cached finished texts (per scorer)
  sc: 1, // device pixels per unit
  look: 0,
  tm: null, // the context's plain scale and offset (snapTM), for landing sprites on whole device pixels
  anim: false, // set by track() when something is still animating (a still board may be cached whole)
};
const ANIM_MS = 1000; // after this long past changedAt everything is still

/**
 * Remember what `key` shows. Returns { val, prev, at }: `prev` was the value before the last
 * change and `at` the nowMs the change was seen with (model.changedAt), so animations run from it.
 */
function track(key, value) {
  const mem = env.mem;
  if (!mem) return { val: value, prev: null, at: -1e9 };
  let e = mem.get(key);
  if (!e) {
    if (mem.size > 500) mem.clear();
    e = { val: value, prev: null, at: env.changedAt };
    mem.set(key, e);
  } else if (e.val !== value) {
    e.prev = e.val;
    e.val = value;
    e.at = env.changedAt;
  }
  if (!(env.now - e.at >= ANIM_MS)) env.anim = true;
  return e;
}

// The sprite store: finished pieces baked to small canvases. Bounded in count, in device pixels
// per sprite and in device pixels in all; the oldest go first, and every canvas that leaves the
// store is shrunk to 1 x 1 on the spot instead of waiting for the garbage collector.
const SPRITE_MAX_PX = 4e6; // one sprite, device pixels (Safari's own canvas limit is 16.7 million)
const SPRITE_STORE_PX = 12e6; // all sprites of one scorer, device pixels
const SPRITE_STORE_N = 700;

function clearStore(store) {
  for (const cv of store.values()) dropCanvas(cv);
  store.clear();
  store.px = 0;
}

/** Make room for a sprite of `addPx` device pixels: evict the oldest down to 70% of the bounds. */
function trimStore(store, addPx) {
  const px = store.px || 0;
  if (store.size < SPRITE_STORE_N && px + addPx <= SPRITE_STORE_PX) return;
  const goalN = SPRITE_STORE_N * 0.7;
  const goalPx = SPRITE_STORE_PX * 0.7 - addPx;
  for (const [k, cv] of store) {
    if (store.size <= goalN && store.px <= goalPx) break;
    store.px -= cv.width * cv.height;
    dropCanvas(cv);
    store.delete(k);
  }
}

/**
 * Draw a finished piece from a cache when there is one: `fn(c, x, y)` paints with its anchor at
 * (x, y) on context c. The cached canvas has the anchor at (ax, ay) and is bw x bh units. Without a
 * DOM, or when the piece would be over SPRITE_MAX_PX device pixels, it paints straight on ctx.
 */
function sprite(ctx, id, x, y, bw, bh, ax, ay, fn) {
  const store = env.sprites;
  if (store) {
    bw = Math.ceil(bw);
    bh = Math.ceil(bh);
    const key = `${env.sc}|${id}`;
    let sp = store.get(key);
    if (!sp && bw > 0 && bh > 0 && bw * bh * env.sc * env.sc <= SPRITE_MAX_PX) {
      const cv = makeCanvas(bw * env.sc, bh * env.sc);
      const c = cv && cv.getContext('2d');
      if (c) {
        let ok = false;
        try {
          c.scale(env.sc, env.sc);
          fn(c, ax, ay);
          ok = true;
        } finally {
          if (!ok) dropCanvas(cv);
        }
        trimStore(store, cv.width * cv.height);
        store.set(key, cv);
        store.px = (store.px || 0) + cv.width * cv.height;
        sp = cv;
      } else dropCanvas(cv);
    }
    if (sp) {
      const tm = env.tm;
      if (tm) {
        // whole device pixels, one canvas pixel to one device pixel
        ctx.drawImage(sp, (Math.round((x - ax) * tm.a + tm.e) - tm.e) / tm.a, (Math.round((y - ay) * tm.d + tm.f) - tm.f) / tm.d, sp.width / env.sc, sp.height / env.sc);
      } else ctx.drawImage(sp, x - ax, y - ay, bw, bh);
      return;
    }
  }
  fn(ctx, x, y);
}

// ------------------------------------------------------------------ the stroke font
// Drawn here from lines and arcs, as flat x,y runs in a box of height 1 (y down, 0 is the top, 1 the
// baseline) and width `w`. Used for the chalk and the neon.

const arc = (cx, cy, rx, ry, a0, a1, n) => {
  const m = n || Math.max(6, Math.ceil(Math.abs(a1 - a0) / 22));
  const o = [];
  for (let i = 0; i <= m; i++) {
    const a = (a0 + ((a1 - a0) * i) / m) * D2R;
    o.push(cx + rx * Math.cos(a), cy + ry * Math.sin(a));
  }
  return o;
};
const cat = (...a) => [].concat(...a);

const GL = {
  '0': { w: 0.6, s: [arc(0.3, 0.5, 0.27, 0.5, -90, -450, 18)] },
  '1': { w: 0.36, s: [[0.03, 0.26, 0.3, 0, 0.3, 1]] },
  '2': { w: 0.6, s: [cat(arc(0.3, 0.27, 0.26, 0.27, 190, 390, 12), [0.04, 1, 0.58, 1])] },
  '3': { w: 0.6, s: [cat(arc(0.27, 0.25, 0.25, 0.25, 200, 450, 10), arc(0.27, 0.75, 0.3, 0.25, 270, 520, 12))] },
  '4': { w: 0.6, s: [[0.46, 1, 0.46, 0, 0.02, 0.68, 0.6, 0.68]] },
  '5': { w: 0.6, s: [cat([0.55, 0, 0.14, 0, 0.1, 0.46], arc(0.28, 0.68, 0.3, 0.3, -130, 150, 12))] },
  '6': { w: 0.6, s: [cat([0.5, 0, 0.18, 0.18, 0.04, 0.6], arc(0.3, 0.68, 0.26, 0.32, 180, 540, 16))] },
  '7': { w: 0.58, s: [[0.02, 0, 0.56, 0, 0.2, 1]] },
  '8': { w: 0.6, s: [cat(arc(0.3, 0.255, 0.22, 0.255, 90, 450, 12), arc(0.3, 0.745, 0.27, 0.255, -90, 270, 14))] },
  '9': { w: 0.6, s: [cat(arc(0.3, 0.32, 0.26, 0.32, 0, -360, 14), [0.56, 0.32, 0.52, 0.7, 0.34, 0.92, 0.08, 1])] },
  A: { w: 0.62, s: [[0.02, 1, 0.31, 0, 0.6, 1], [0.13, 0.66, 0.49, 0.66]] },
  B: { w: 0.6, s: [cat([0.04, 1, 0.04, 0], arc(0.34, 0.25, 0.22, 0.25, -90, 90, 8), arc(0.34, 0.75, 0.26, 0.25, -90, 90, 8), [0.04, 1])] },
  C: { w: 0.6, s: [arc(0.32, 0.5, 0.28, 0.5, 320, 40, 14)] },
  D: { w: 0.62, s: [cat([0.04, 0, 0.04, 1, 0.2, 1], arc(0.2, 0.5, 0.36, 0.5, 90, -90, 10), [0.04, 0])] },
  E: { w: 0.56, s: [[0.55, 0, 0.04, 0, 0.04, 1, 0.55, 1], [0.04, 0.5, 0.46, 0.5]] },
  F: { w: 0.54, s: [[0.54, 0, 0.04, 0, 0.04, 1], [0.04, 0.5, 0.42, 0.5]] },
  G: { w: 0.62, s: [cat(arc(0.32, 0.5, 0.28, 0.5, 320, 40, 14), [0.58, 0.82, 0.58, 0.54, 0.34, 0.54])] },
  H: { w: 0.62, s: [[0.04, 0, 0.04, 1], [0.58, 0, 0.58, 1], [0.04, 0.5, 0.58, 0.5]] },
  I: { w: 0.34, s: [[0.17, 0, 0.17, 1], [0.04, 0, 0.3, 0], [0.04, 1, 0.3, 1]] },
  J: { w: 0.48, s: [cat([0.44, 0, 0.44, 0.7], arc(0.26, 0.7, 0.18, 0.3, 0, 165, 6))] },
  K: { w: 0.6, s: [[0.04, 0, 0.04, 1], [0.56, 0, 0.04, 0.6], [0.2, 0.44, 0.6, 1]] },
  L: { w: 0.52, s: [[0.04, 0, 0.04, 1, 0.52, 1]] },
  M: { w: 0.78, s: [[0.04, 1, 0.04, 0, 0.39, 0.66, 0.74, 0, 0.74, 1]] },
  N: { w: 0.62, s: [[0.04, 1, 0.04, 0, 0.58, 1, 0.58, 0]] },
  O: { w: 0.64, s: [arc(0.32, 0.5, 0.29, 0.5, -90, -450, 18)] },
  P: { w: 0.58, s: [cat([0.04, 1, 0.04, 0], arc(0.32, 0.27, 0.24, 0.27, -90, 90, 8), [0.04, 0.54])] },
  Q: { w: 0.64, s: [arc(0.32, 0.5, 0.29, 0.5, -90, -450, 18), [0.38, 0.72, 0.62, 1.04]] },
  R: { w: 0.6, s: [cat([0.04, 1, 0.04, 0], arc(0.32, 0.27, 0.24, 0.27, -90, 90, 8), [0.04, 0.54]), [0.3, 0.54, 0.58, 1]] },
  S: { w: 0.58, s: [cat(arc(0.29, 0.26, 0.25, 0.26, 340, 90, 10), arc(0.29, 0.75, 0.27, 0.25, 270, 520, 12))] },
  T: { w: 0.6, s: [[0.02, 0, 0.58, 0], [0.3, 0, 0.3, 1]] },
  U: { w: 0.62, s: [cat([0.04, 0, 0.04, 0.68], arc(0.31, 0.68, 0.27, 0.32, 180, 0, 10), [0.58, 0])] },
  V: { w: 0.62, s: [[0.02, 0, 0.31, 1, 0.6, 0]] },
  W: { w: 0.92, s: [[0.02, 0, 0.2, 1, 0.46, 0.38, 0.72, 1, 0.9, 0]] },
  X: { w: 0.6, s: [[0.04, 0, 0.56, 1], [0.56, 0, 0.04, 1]] },
  Y: { w: 0.6, s: [[0.02, 0, 0.3, 0.5, 0.58, 0], [0.3, 0.5, 0.3, 1]] },
  Z: { w: 0.58, s: [[0.04, 0, 0.54, 0, 0.04, 1, 0.56, 1]] },
  '.': { w: 0.16, s: [arc(0.08, 0.94, 0.05, 0.05, 0, 360, 6)] },
  ',': { w: 0.16, s: [[0.1, 0.92, 0.06, 1.08]] },
  '-': { w: 0.4, s: [[0.04, 0.5, 0.36, 0.5]] },
  ':': { w: 0.16, s: [arc(0.08, 0.3, 0.04, 0.04, 0, 360, 6), arc(0.08, 0.76, 0.04, 0.04, 0, 360, 6)] },
  '/': { w: 0.4, s: [[0.04, 1, 0.36, 0]] },
  '!': { w: 0.18, s: [[0.09, 0, 0.09, 0.7], [0.09, 0.94, 0.09, 1]] },
  "'": { w: 0.14, s: [[0.07, 0, 0.07, 0.25]] },
  '+': { w: 0.5, s: [[0.04, 0.5, 0.46, 0.5], [0.25, 0.28, 0.25, 0.72]] },
};
const GAP = 0.15;

/** Width of `s` in the stroke font in units of the text height. */
function strUnits(s) {
  let w = 0;
  for (let i = 0; i < s.length; i++) {
    const g = GL[s[i]];
    w += (g ? g.w : 0.3) + GAP;
  }
  return Math.max(0, w - GAP);
}

/**
 * The strokes of `s` as px runs, the text starting at `left`, centred on `yc`, `hh` tall.
 * `wob` 1 is hand written (each letter a little tilted, sized and off the baseline), 0 is clean.
 * `charOf`, when given, receives the index of the character each stroke belongs to.
 */
function buildStrokes(s, left, yc, hh, seed, wob, slant, charOf) {
  const out = [];
  let x = 0;
  for (let i = 0; i < s.length; i++) {
    const g = GL[s[i]];
    if (!g) {
      x += 0.3 + GAP;
      continue;
    }
    const tilt = wob * jit(seed + i * 7) * 0.06;
    const sz = 1 + wob * jit(seed + i * 7 + 1) * 0.05;
    const base = wob * jit(seed + i * 7 + 2) * 0.022 * hh;
    const cr = Math.cos(tilt);
    const sr = Math.sin(tilt);
    for (const st of g.s) {
      const P = new Array(st.length);
      for (let k = 0; k < st.length; k += 2) {
        const dx = (st[k] - g.w / 2) * hh * sz;
        const dy = (st[k + 1] - 0.5) * hh * sz;
        const sx = dx - dy * slant;
        P[k] = left + (x + g.w / 2) * hh + sx * cr - dy * sr;
        P[k + 1] = yc + base + sx * sr + dy * cr;
      }
      out.push(P);
      if (charOf) charOf.push(i);
    }
    x += g.w + GAP;
  }
  return out;
}

const pathLen = (P) => {
  let L = 0;
  for (let i = 2; i < P.length; i += 2) L += Math.hypot(P[i] - P[i - 2], P[i + 1] - P[i - 1]);
  return L;
};

// ------------------------------------------------------------------ look 0: chalk and slate

const CHALK = {
  a: [236, 239, 236], b: [236, 239, 236], w: [226, 231, 229], y: [240, 219, 124],
  r: [236, 128, 116], g: [172, 228, 172], p: [244, 170, 190],
};
const SLATE = [49, 61, 68];

/**
 * One chalk stroke: `P` a px run, `frac` of its length drawn. Dusty and uneven: a body, a heavier
 * start (where the chalk lands), a thin second pass off to one side, grains of dust around it
 * and slate showing through in specks.
 */
function chalkStroke(c, P, frac, lw, seed, rgb, alpha) {
  const n = P.length >> 1;
  if (n < 2 || !(frac > 0) || !(alpha > 0)) return;
  const cum = [0];
  let tot = 0;
  for (let i = 1; i < n; i++) {
    tot += Math.hypot(P[2 * i] - P[2 * i - 2], P[2 * i + 1] - P[2 * i - 1]);
    cum.push(tot);
  }
  const L = tot * Math.min(1, frac);
  if (L < 0.6) return;
  const step = Math.max(1.4, lw * 0.5);
  const cnt = Math.max(2, Math.ceil(L / step) + 1);
  const ph1 = hash(seed) * TAU;
  const ph2 = hash(seed + 1) * TAU;
  const amp = lw * 0.3;
  const xs = new Array(cnt);
  const ys = new Array(cnt);
  let sg = 1;
  for (let k = 0; k < cnt; k++) {
    const d = Math.min(L, (k * L) / (cnt - 1));
    while (sg < n - 1 && cum[sg] < d) sg++;
    const s0 = cum[sg - 1];
    const s1 = cum[sg];
    const u = s1 > s0 ? (d - s0) / (s1 - s0) : 0;
    const ax = P[2 * sg - 2];
    const ay = P[2 * sg - 1];
    const bx = P[2 * sg];
    const by = P[2 * sg + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const dl = Math.hypot(dx, dy) || 1;
    const wob = (Math.sin(d * 0.05 + ph1) + 0.6 * Math.sin(d * 0.13 + ph2)) * amp + jit(seed + k * 3 + 5) * lw * 0.08;
    xs[k] = ax + dx * u - (dy / dl) * wob;
    ys[k] = ay + dy * u + (dx / dl) * wob;
  }
  c.lineCap = 'round';
  c.lineJoin = 'round';
  // normals, to lay the streaks side by side across the stroke
  const nx = new Array(cnt);
  const ny = new Array(cnt);
  for (let k = 0; k < cnt; k++) {
    const k0 = Math.max(0, k - 1);
    const k1 = Math.min(cnt - 1, k + 1);
    const dx = xs[k1] - xs[k0];
    const dy = ys[k1] - ys[k0];
    const dl = Math.hypot(dx, dy) || 1;
    nx[k] = -dy / dl;
    ny[k] = dx / dl;
  }
  const trace = (from, to, off, wv, ph) => {
    c.beginPath();
    for (let k = from; k < to; k++) {
      const o = off + wv * Math.sin(k * 0.21 + ph);
      const x = xs[k] + nx[k] * o;
      const y = ys[k] + ny[k] * o;
      if (k === from) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
  };
  // the body: a firm core, soft uneven edges, and dark streaks where the chalk skipped
  trace(0, cnt, 0, lw * 0.04, 0);
  c.lineWidth = lw * 0.74;
  c.strokeStyle = rgba(rgb, 0.8 * alpha);
  c.stroke();
  trace(0, cnt, lw * 0.22, lw * 0.06, 1);
  c.lineWidth = lw * 0.46;
  c.strokeStyle = rgba(rgb, 0.26 * alpha);
  c.stroke();
  trace(0, cnt, -lw * 0.22, lw * 0.06, 3);
  c.lineWidth = lw * 0.4;
  c.strokeStyle = rgba(rgb, 0.22 * alpha);
  c.stroke();
  const streaks = clamp(Math.round(lw / 6), 0, 2);
  for (let j = 0; j < streaks; j++) {
    trace(0, cnt, jit(seed + j * 5 + 3) * lw * 0.28, lw * 0.08, j * 2.3 + seed);
    c.lineWidth = Math.max(0.6, lw * 0.06);
    c.strokeStyle = rgba(SLATE, 0.18 * Math.min(1, alpha + 0.2));
    c.stroke();
  }
  // heavier where the stroke starts
  const heavy = Math.min(cnt, Math.max(2, Math.ceil(cnt * 0.12)));
  trace(0, heavy, 0, 0, 0);
  c.lineWidth = lw * 0.98;
  c.strokeStyle = rgba(rgb, 0.3 * alpha);
  c.stroke();
  // grains: bright ones inside, dust around, and slate showing through in specks
  const gs = Math.max(1, lw * 0.11);
  const per = 1 + Math.floor(lw / 3.2);
  for (let k = 0; k < cnt; k++) {
    const x = xs[k];
    const y = ys[k];
    const h1 = hash(seed * 13 + k * 5 + 11);
    for (let q = 0; q < per; q++) {
      const t = k * 4 + q * 131;
      const sz = gs * (0.5 + hash(seed + t + 3) * 0.9);
      c.fillStyle = rgba(rgb, (0.2 + 0.4 * hash(seed + t + 7)) * alpha);
      c.fillRect(x + jit(seed + t + 1) * lw * 1.0, y + jit(seed + t + 2) * lw * 1.0, sz, sz);
      if (hash(seed + t + 17) < 0.55) {
        c.fillStyle = rgba(rgb, 0.55 * alpha);
        c.fillRect(x + jit(seed + t + 41) * lw * 0.38, y + jit(seed + t + 42) * lw * 0.38, gs * 0.9, gs * 0.8);
      }
      if (hash(seed + t + 19) < 0.5) {
        const g = gs * (0.6 + hash(seed + t + 9) * 1.1);
        c.fillStyle = rgba(SLATE, (0.35 + 0.4 * hash(seed + t + 13)) * Math.min(1, alpha + 0.2));
        c.fillRect(x + jit(seed + t + 4) * lw * 0.4, y + jit(seed + t + 5) * lw * 0.4, g, g * 0.8);
      }
    }
    void h1;
  }
}

/** A whole string of chalk strokes, written to `prog` (0..1), stroke by stroke. */
function chalkRun(c, s, left, yc, hh, rgb, alpha, seed, prog, lwK) {
  const lw = clamp(hh * 0.07 * (lwK || 1), 1.4, 9);
  const strokes = buildStrokes(s, left, yc, hh, seed, 1, 0.1);
  chalkStrokes(c, strokes, lw, rgb, alpha, seed, prog);
}

function chalkStrokes(c, strokes, lw, rgb, alpha, seed, prog) {
  const lens = strokes.map(pathLen);
  let rem = lens.reduce((a, b) => a + b, 0) * clamp(prog, 0, 1);
  for (let i = 0; i < strokes.length; i++) {
    if (rem <= 0) break;
    const f = lens[i] > 0 ? Math.min(1, rem / lens[i]) : 1;
    chalkStroke(c, strokes[i], f, lw, seed + i * 101, rgb, alpha);
    rem -= lens[i];
  }
}

/** Chalk text at `left` (start of the text), vertically centred on `yc`; cached once finished. */
function chalkPut(ctx, s, left, yc, hh, rgb, alpha, seed, prog) {
  if (!s) return;
  if (prog < 1) {
    chalkRun(ctx, s, left, yc, hh, rgb, alpha, seed, prog);
    return;
  }
  const W = strUnits(s) * hh;
  const pad = Math.ceil(hh * 0.25 + 4);
  sprite(ctx, `ch|${s}|${hh.toFixed(1)}|${rgbKey(rgb)}|${alpha.toFixed(2)}|${seed}`, left, yc, W + pad * 2, hh * 1.5 + pad * 2, pad, hh * 0.75 + pad, (c, x, y) => {
    chalkRun(c, s, x, y, hh, rgb, alpha, seed, 1);
  });
}

/**
 * Strokes of chalk (a rule, a mark, a scribble) given relative to a local origin that sits at
 * (ox, oy) on ctx; (bx, by, bw, bh) is their box in local coordinates. Cached once finished.
 */
function chalkLines(ctx, id, strokes, ox, oy, bx, by, bw, bh, lw, rgb, alpha, seed, prog) {
  if (prog < 1) {
    ctx.save();
    ctx.translate(ox, oy);
    chalkStrokes(ctx, strokes, lw, rgb, alpha, seed, prog);
    ctx.restore();
    return;
  }
  const pad = Math.ceil(lw * 2 + 4);
  sprite(ctx, `cl|${id}|${lw.toFixed(1)}|${rgbKey(rgb)}|${alpha.toFixed(2)}|${seed}`, ox, oy, bw + pad * 2, bh + pad * 2, pad - bx, pad - by, (c, x, y) => {
    c.save();
    c.translate(x, y);
    chalkStrokes(c, strokes, lw, rgb, alpha, seed, 1);
    c.restore();
  });
}

/** Oak: four mitred bars, grain, a bevel, and the lip. */
function woodFrame(c, w, h, f, seed) {
  const bars = [
    { p: [[0, 0], [w, 0], [w - f, f], [f, f]], col: ['#a8763f', '#8f6030'], horiz: true, y0: 0, y1: f, x0: 0, x1: w },
    { p: [[0, h], [w, h], [w - f, h - f], [f, h - f]], col: ['#6c4421', '#5a3718'], horiz: true, y0: h - f, y1: h, x0: 0, x1: w },
    { p: [[0, 0], [f, f], [f, h - f], [0, h]], col: ['#936334', '#82552b'], horiz: false, y0: 0, y1: h, x0: 0, x1: f },
    { p: [[w, 0], [w - f, f], [w - f, h - f], [w, h]], col: ['#7a4e26', '#6a4220'], horiz: false, y0: 0, y1: h, x0: w - f, x1: w },
  ];
  bars.forEach((b, bi) => {
    c.save();
    c.beginPath();
    c.moveTo(b.p[0][0], b.p[0][1]);
    for (let i = 1; i < 4; i++) c.lineTo(b.p[i][0], b.p[i][1]);
    c.closePath();
    c.clip();
    const g = b.horiz ? c.createLinearGradient(0, b.y0, 0, b.y1) : c.createLinearGradient(b.x0, 0, b.x1, 0);
    g.addColorStop(0, b.col[0]);
    g.addColorStop(1, b.col[1]);
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    // grain: long thin wavy lines along the bar
    const lines = Math.max(10, Math.round(f * 2.2));
    for (let i = 0; i < lines; i++) {
      const u = (i + hash(seed + bi * 100 + i) * 0.9) / lines;
      const dark = hash(seed + bi * 100 + i + 50) < 0.6;
      c.strokeStyle = dark ? `rgba(46,24,6,${0.1 + hash(seed + i * 3) * 0.2})` : `rgba(230,180,120,${0.05 + hash(seed + i * 5) * 0.1})`;
      c.lineWidth = 0.5 + hash(seed + bi + i * 9) * 1.2;
      c.beginPath();
      const wv = 0.5 + hash(seed + i * 13 + bi) * 1.4;
      if (b.horiz) {
        const y = b.y0 + (b.y1 - b.y0) * u;
        c.moveTo(0, y);
        c.bezierCurveTo(w * 0.3, y + wv, w * 0.6, y - wv, w, y + wv * 0.4);
      } else {
        const x = b.x0 + (b.x1 - b.x0) * u;
        c.moveTo(x, 0);
        c.bezierCurveTo(x + wv, h * 0.3, x - wv, h * 0.6, x + wv * 0.4, h);
      }
      c.stroke();
    }
    c.restore();
  });
  // mitre joints
  c.lineWidth = 1;
  c.strokeStyle = 'rgba(30,14,2,0.55)';
  c.beginPath();
  c.moveTo(0, 0); c.lineTo(f, f);
  c.moveTo(w, 0); c.lineTo(w - f, f);
  c.moveTo(0, h); c.lineTo(f, h - f);
  c.moveTo(w, h); c.lineTo(w - f, h - f);
  c.stroke();
  // outer bevel: lit from above
  c.lineWidth = 1.4;
  c.strokeStyle = 'rgba(255,224,176,0.4)';
  c.beginPath(); c.moveTo(0.7, h - 0.7); c.lineTo(0.7, 0.7); c.lineTo(w - 0.7, 0.7); c.stroke();
  c.strokeStyle = 'rgba(0,0,0,0.5)';
  c.beginPath(); c.moveTo(w - 0.7, 0.7); c.lineTo(w - 0.7, h - 0.7); c.lineTo(0.7, h - 0.7); c.stroke();
  // inner lip: the top edge is in shadow, the bottom edge catches the light
  c.lineWidth = 2;
  c.strokeStyle = 'rgba(20,8,0,0.6)';
  c.beginPath(); c.moveTo(f, h - f); c.lineTo(f, f); c.lineTo(w - f, f); c.stroke();
  c.strokeStyle = 'rgba(255,214,160,0.36)';
  c.beginPath(); c.moveTo(w - f, f); c.lineTo(w - f, h - f); c.lineTo(f, h - f); c.stroke();
}

/** Slate: a grey-blue stone with grain, soft mottling and hairline scratches. */
function slateFill(c, x, y, w, h, seed) {
  const g = c.createLinearGradient(x, y, x + w * 0.3, y + h);
  g.addColorStop(0, '#34424a');
  g.addColorStop(0.55, '#2d3a41');
  g.addColorStop(1, '#273239');
  c.fillStyle = g;
  c.fillRect(x, y, w, h);
  c.save();
  c.beginPath();
  c.rect(x, y, w, h);
  c.clip();
  for (let i = 0; i < 7; i++) {
    const px = x + hash(seed + i * 3) * w;
    const py = y + hash(seed + i * 3 + 1) * h;
    const r = (0.2 + hash(seed + i * 3 + 2) * 0.35) * Math.max(w, h);
    const rg = c.createRadialGradient(px, py, 0, px, py, r);
    const light = i % 2 === 0;
    rg.addColorStop(0, light ? 'rgba(120,145,158,0.10)' : 'rgba(8,14,18,0.13)');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = rg;
    c.fillRect(x, y, w, h);
  }
  const n = Math.min(9000, Math.round((w * h) / 70));
  for (let i = 0; i < n; i++) {
    const px = x + hash(seed + i * 2 + 1000) * w;
    const py = y + hash(seed + i * 2 + 1001) * h;
    const k = hash(seed + i * 5 + 77);
    c.fillStyle = k < 0.5 ? `rgba(170,190,200,${0.025 + k * 0.1})` : `rgba(6,10,13,${0.05 + (k - 0.5) * 0.2})`;
    c.fillRect(px, py, 1 + (k > 0.9 ? 1 : 0), 1);
  }
  c.lineWidth = 0.6;
  for (let i = 0; i < 12; i++) {
    const px = x + hash(seed + i * 7 + 400) * w;
    const py = y + hash(seed + i * 7 + 401) * h;
    const a = (hash(seed + i * 7 + 402) - 0.5) * 1.2;
    const len = (0.04 + hash(seed + i * 7 + 403) * 0.12) * w;
    c.strokeStyle = `rgba(190,205,212,${0.04 + hash(seed + i) * 0.06})`;
    c.beginPath();
    c.moveTo(px, py);
    c.lineTo(px + Math.cos(a) * len, py + Math.sin(a) * len);
    c.stroke();
  }
  c.restore();
}

/** Half-wiped old chalk under the current numbers: ghost numerals, then cloth wipes across them. */
function ghostChalk(c, x, y, w, h, seed) {
  const bits = ['501', '141', '60', '45', 'T20', '180', '26', '85', '20', '19', 'D16', '100', '301', 'AVG', '57', '9'];
  const n = 8;
  c.save();
  c.beginPath();
  c.rect(x, y, w, h);
  c.clip();
  for (let i = 0; i < n; i++) {
    const s = bits[Math.floor(hash(seed + i * 11) * bits.length)];
    const hh = h * (0.12 + hash(seed + i * 11 + 1) * 0.2);
    c.save();
    c.translate(x + w * (0.05 + 0.9 * hash(seed + i * 11 + 2)), y + h * (0.12 + 0.76 * hash(seed + i * 11 + 3)));
    c.rotate((hash(seed + i * 11 + 4) - 0.5) * 0.2);
    chalkRun(c, s, 0, 0, hh, CHALK.w, 0.06 + hash(seed + i * 11 + 5) * 0.06, seed + i * 31, 1);
    c.restore();
  }
  // the cloth: wide sweeps in the slate's own colour lift the chalk, and leave a pale smear
  c.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    const y0 = y + h * (0.08 + 0.84 * hash(seed + i * 17 + 200));
    const x0 = x + w * (hash(seed + i * 17 + 201) * 0.5 - 0.1);
    const x1 = x0 + w * (0.4 + hash(seed + i * 17 + 202) * 0.5);
    const bow = (hash(seed + i * 17 + 203) - 0.5) * h * 0.4;
    for (let pass = 0; pass < 3; pass++) {
      c.lineWidth = h * (0.16 - pass * 0.04);
      c.strokeStyle = `rgba(${SLATE[0] + 4},${SLATE[1] + 4},${SLATE[2] + 4},${0.28 + pass * 0.1})`;
      c.beginPath();
      c.moveTo(x0, y0);
      c.quadraticCurveTo((x0 + x1) / 2, y0 + bow, x1, y0 + bow * 0.2);
      c.stroke();
    }
    c.lineWidth = h * 0.2;
    c.strokeStyle = 'rgba(210,222,228,0.028)';
    c.beginPath();
    c.moveTo(x0, y0 + h * 0.02);
    c.quadraticCurveTo((x0 + x1) / 2, y0 + bow + h * 0.02, x1, y0 + bow * 0.2 + h * 0.02);
    c.stroke();
  }
  c.restore();
}

const CH = {
  insetOf(w, h) {
    const f = clamp(h * 0.062, 6, 26);
    const p = f + Math.max(3, h * 0.025);
    return { x: p, y: p, w: w - 2 * p, h: h - 2 * p, f };
  },

  base(c, w, h) {
    const { f } = CH.insetOf(w, h);
    slateFill(c, f, f, w - 2 * f, h - 2 * f, 1234 + Math.round(w));
    ghostChalk(c, f, f, w - 2 * f, h - 2 * f, 77 + Math.round(h));
    // the frame casts a shadow inside its lip, deepest under the top bar
    const sh = (x0, y0, x1, y1, a, rx, ry, rw, rh) => {
      const g = c.createLinearGradient(x0, y0, x1, y1);
      g.addColorStop(0, `rgba(0,0,0,${a})`);
      g.addColorStop(0.4, `rgba(0,0,0,${a * 0.35})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g;
      c.fillRect(rx, ry, rw, rh);
    };
    const d = f * 1.5;
    sh(0, f, 0, f + d, 0.62, f, f, w - 2 * f, d);
    sh(f, 0, f + d * 0.8, 0, 0.4, f, f, d * 0.8, h - 2 * f);
    sh(w - f, 0, w - f - d * 0.5, 0, 0.22, w - f - d * 0.5, f, d * 0.5, h - 2 * f);
    sh(0, h - f, 0, h - f - d * 0.4, 0.2, f, h - f - d * 0.4, w - 2 * f, d * 0.4);
    woodFrame(c, w, h, f, 4242);
  },

  hasOver: false, // nothing goes over the writing: no overlay canvas is made

  over() {},

  /** Chalk text: numbers and words alike are written from the stroke font. */
  text(c, s, x, y, hh, align, o) {
    s = str(s).toUpperCase();
    if (!s || !(hh > 1)) return;
    let W = strUnits(s) * hh;
    if (o.maxW && W > o.maxW) {
      hh *= o.maxW / W;
      W = o.maxW;
    }
    const left = align === 'left' ? x : align === 'right' ? x - W : x - W / 2;
    const rgb = CHALK[o.tone || 'w'] || CHALK.w;
    const alpha = o.dim ? 0.62 : 1;
    const seed = strHash(o.key || s) & 0xffff;
    const e = o.key ? track(o.key, s) : null;
    const age = e ? env.now - e.at : 1e9;
    if (age >= ANIM_MS) {
      chalkPut(c, s, left, y, hh, rgb, alpha, seed, 1);
      return;
    }
    // the old value is wiped, the new one written stroke by stroke
    if (e.prev !== null && e.prev !== '' && age < 260) {
      const pw = strUnits(e.prev) * hh;
      const pl = align === 'left' ? x : align === 'right' ? x - pw : x - pw / 2;
      chalkPut(c, e.prev, pl, y, hh, rgb, alpha * (1 - age / 260) * 0.8, seed + 9, 1);
      c.fillStyle = `rgba(214,224,230,${0.06 * (1 - age / 260)})`;
      c.fillRect(pl - hh * 0.1, y - hh * 0.55, pw + hh * 0.2, hh * 1.1);
    }
    const prog = seg(age, 180, 180 + 420 + s.length * 70);
    if (prog > 0) chalkPut(c, s, left, y, hh, rgb, alpha, seed, prog);
  },

  /** A line struck through: one long, firm stroke. */
  strike(c, x0, y0, x1, y1, o) {
    const e = o.key ? track(o.key, '1') : null;
    const age = e ? env.now - e.at : 1e9;
    const prog = seg(age, 120, 420);
    if (prog <= 0) return;
    const lw = Math.max(1.6, (o.hh || 10) * 0.1);
    const dx = x1 - x0;
    const dy = y1 - y0;
    const P = [0, 0, dx / 2 + 0.5, dy / 2 - 0.8, dx, dy];
    chalkLines(c, `st|${Math.round(dx)}|${Math.round(dy)}`, [P], x0, y0, Math.min(0, dx), Math.min(0, dy), Math.abs(dx), Math.abs(dy), lw, CHALK.r, 0.95, strHash(o.key || 'st') & 0xffff, prog);
  },

  /** Cricket marks the way a marker chalks them: a slash, then a cross, then a circle round it. */
  mark(c, n, cx, cy, r, o) {
    n = clamp(n | 0, 0, 3);
    const e = track(o.key, String(n));
    const prevN = e.prev === null ? n : clamp(Number(e.prev) | 0, 0, 3);
    const age = env.now - e.at;
    const rgb = CHALK[o.tone || 'w'];
    const seed = strHash(o.key) & 0xffff;
    const lw = clamp(r * 0.2, 1.5, 6);
    const S = [
      [-r * 0.62, r * 0.68, r * 0.66, -r * 0.7],
      [-r * 0.64, -r * 0.66, r * 0.62, r * 0.7],
      arc(0, 0, r * 1.0, r * 1.0, -60, -420, 22),
    ];
    const alpha = o.dim ? 0.55 : 1;
    const animating = age < ANIM_MS && prevN !== n;
    for (let i = 0; i < n; i++) {
      let prog = 1;
      if (animating && i >= prevN) prog = seg(age, 150, 150 + 320 * (n - prevN)) * (n - prevN) - (i - prevN);
      prog = clamp(prog, 0, 1);
      if (prog <= 0) continue;
      chalkLines(c, `mk|${i}|${r.toFixed(1)}`, [S[i]], cx, cy, -r * 1.1, -r * 1.1, r * 2.2, r * 2.2, lw, rgb, alpha, seed + i * 7, prog);
    }
  },

  /** whose turn it is, a dart's slot, a leg won: a chalk dot (scribbled in) or an empty ring. */
  lamp(c, cx, cy, r, on, o) {
    const rgb = CHALK[o.tone || 'y'];
    const seed = strHash(o.key || 'lamp') & 0xffff;
    const lw = clamp(r * 0.34, 1.3, 5);
    const S = [arc(0, 0, r, r, -80, -440, 14)];
    if (on) {
      for (let i = 0; i < 4; i++) S.push([-r * 0.62, -r * (0.55 - i * 0.37), r * 0.62, -r * (0.38 - i * 0.37)]);
    }
    const pad = r;
    if (!on) {
      chalkLines(c, `lampo|${r.toFixed(1)}`, S, cx, cy, -pad, -pad, pad * 2, pad * 2, lw * 0.8, rgb, 0.4, seed, 1);
      return;
    }
    const e = track(o.key || 'lamp', '1');
    const age = env.now - e.at;
    const prog = e.prev === null ? 1 : seg(age, 100, 500);
    chalkLines(c, `lampn|${r.toFixed(1)}`, S, cx, cy, -pad, -pad, pad * 2, pad * 2, lw, rgb, 0.95, seed, age < ANIM_MS ? prog : 1);
  },

  /** A chalked divider. */
  rule(c, x0, y0, x1, y1, o) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const L = Math.hypot(dx, dy);
    if (L < 2) return;
    const pts = [];
    const m = Math.max(2, Math.ceil(L / 40));
    for (let i = 0; i <= m; i++) pts.push((dx * i) / m, (dy * i) / m);
    chalkLines(c, `rl|${Math.round(dx)}|${Math.round(dy)}`, [pts], x0, y0, Math.min(0, dx), Math.min(0, dy), Math.abs(dx), Math.abs(dy), clamp(L * 0.007, 1.4, 3.2), CHALK.w, 0.5, strHash(o.key || 'rule') & 0xffff, 1);
  },

  plate() {},

  /** One target of the clock: crossed off when done, ringed in yellow when next. */
  cell(c, cx, cy, w, h, label, state, o) {
    const hh = Math.min(h * 0.6, w * 0.62);
    const tone = state === 'next' ? 'y' : 'w';
    CH.text(c, label, cx, cy, hh, 'center', { key: o.key, tone, dim: state === 'todo' ? false : state === 'done', maxW: w * 0.82 });
    if (state === 'done') {
      const ww = Math.min(w * 0.7, strUnits(label.toUpperCase()) * hh + hh * 0.3);
      CH.strike(c, cx - ww / 2, cy + hh * 0.38, cx + ww / 2, cy - hh * 0.42, { key: `${o.key}x`, hh });
    } else if (state === 'next') {
      const S = [arc(0, 0, Math.max(w * 0.4, hh * 0.65), hh * 0.72, 200, 560, 22)];
      chalkLines(c, `ring|${w.toFixed(0)}|${hh.toFixed(0)}`, S, cx, cy, -w, -hh, w * 2, hh * 2, clamp(hh * 0.07, 1.3, 3), CHALK.y, 0.85, strHash(o.key) & 0xffff, 1);
    }
  },
};

// ------------------------------------------------------------------ look 1: coin-op, LED and lamps

const LED = {
  a: [255, 58, 36], b: [255, 58, 36], w: [255, 58, 36], r: [255, 58, 36], y: [255, 178, 44], g: [84, 255, 110], p: [255, 120, 90],
};
const SEG7 = {
  '0': 'abcdef', '1': 'bc', '2': 'abdeg', '3': 'abcdg', '4': 'bcfg', '5': 'acdfg', '6': 'acdefg', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg',
  '-': 'g', ' ': '', A: 'abcefg', b: 'cdefg', c: 'deg', d: 'bcdeg', E: 'adefg', F: 'aefg', H: 'bcefg', L: 'def', n: 'ceg', o: 'cdeg', O: 'abcdef',
  P: 'abefg', r: 'eg', S: 'acdfg', t: 'defg', U: 'bcdef', y: 'bcdfg',
};

/** The polygon of one segment of a seven segment digit, as flat x,y. */
function segPoly(name, dw, hh, t) {
  const g = t * 0.1;
  const hz = (cy) => {
    const xa = t / 2 + g;
    const xb = dw - t / 2 - g;
    return [xa, cy, xa + t * 0.55, cy - t / 2, xb - t * 0.55, cy - t / 2, xb, cy, xb - t * 0.55, cy + t / 2, xa + t * 0.55, cy + t / 2];
  };
  const vt = (cx, ya, yb) => {
    ya += g;
    yb -= g;
    return [cx, ya, cx + t / 2, ya + t * 0.55, cx + t / 2, yb - t * 0.55, cx, yb, cx - t / 2, yb - t * 0.55, cx - t / 2, ya + t * 0.55];
  };
  switch (name) {
    case 'a': return hz(t / 2);
    case 'g': return hz(hh / 2);
    case 'd': return hz(hh - t / 2);
    case 'f': return vt(t / 2, t / 2, hh / 2);
    case 'b': return vt(dw - t / 2, t / 2, hh / 2);
    case 'e': return vt(t / 2, hh / 2, hh - t / 2);
    default: return vt(dw - t / 2, hh / 2, hh - t / 2);
  }
}

/** One seven segment digit with its unlit segments faintly there. (x, y) top left. */
function led7Draw(c, ch, x, y, dw, hh, col, k) {
  const t = Math.max(1.6, hh * 0.115);
  const on = SEG7[ch] || '';
  c.save();
  c.translate(x, y);
  c.transform(1, 0, -0.1, 1, hh * 0.05, 0);
  const litP = [];
  const offP = [];
  for (const n of 'abcdefg') (on.includes(n) ? litP : offP).push(segPoly(n, dw, hh, t));
  const trace = (list) => {
    c.beginPath();
    for (const P of list) {
      c.moveTo(P[0], P[1]);
      for (let i = 2; i < P.length; i += 2) c.lineTo(P[i], P[i + 1]);
      c.closePath();
    }
  };
  trace(offP);
  c.fillStyle = 'rgba(120,16,8,0.2)';
  c.fill();
  c.lineWidth = 0.6;
  c.strokeStyle = 'rgba(0,0,0,0.45)';
  c.stroke();
  if (litP.length) {
    trace(litP);
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.lineJoin = 'round';
    c.lineWidth = t * 2.1;
    c.strokeStyle = rgba(col, 0.1 * k);
    c.stroke();
    c.lineWidth = t * 1.1;
    c.strokeStyle = rgba(col, 0.16 * k);
    c.stroke();
    c.restore();
    c.fillStyle = rgba(col, 0.96 * k);
    c.fill();
    c.lineWidth = Math.max(0.6, t * 0.16);
    c.strokeStyle = rgba(mix(col, [255, 255, 255], 0.6), 0.55 * k);
    c.stroke();
  }
  c.restore();
}

/** A digit from the cache: one picture per character, size and colour, so a ticking number costs nothing new. */
function led7(c, ch, x, y, dw, hh, col, k) {
  const t = Math.max(1.6, hh * 0.115);
  const pad = Math.ceil(t * 1.1 + hh * 0.06 + 2); // the glow, and the lean of the digit
  sprite(c, `l7|${ch}|${dw.toFixed(2)}|${hh.toFixed(2)}|${rgbKey(col)}|${k}`, x, y, dw + pad * 2, hh + pad * 2, pad, pad, (cc, ax, ay) => led7Draw(cc, ch, ax, ay, dw, hh, col, k));
}

/** A round lamp in a socket: a glass dome that glows when lit. */
function ledLampDraw(c, cx, cy, r, on, col, k) {
  c.beginPath();
  c.arc(cx, cy, r * 1.2, 0, TAU);
  c.fillStyle = '#040404';
  c.fill();
  c.lineWidth = Math.max(0.7, r * 0.16);
  c.strokeStyle = 'rgba(150,150,158,0.5)';
  c.stroke();
  if (on) {
    c.save();
    c.globalCompositeOperation = 'lighter';
    const halo = c.createRadialGradient(cx, cy, r * 0.5, cx, cy, r * 2.8);
    halo.addColorStop(0, rgba(col, 0.4 * k));
    halo.addColorStop(1, rgba(col, 0));
    c.fillStyle = halo;
    c.beginPath();
    c.arc(cx, cy, r * 2.8, 0, TAU);
    c.fill();
    c.restore();
  }
  const g = c.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.05, cx, cy, r);
  if (on) {
    g.addColorStop(0, rgba(mix(col, [255, 255, 255], 0.75), 1));
    g.addColorStop(0.45, rgba(col, 1));
    g.addColorStop(1, rgba(mix(col, [0, 0, 0], 0.55), 1));
  } else {
    g.addColorStop(0, 'rgba(78,46,36,0.95)');
    g.addColorStop(1, 'rgba(16,9,7,1)');
  }
  c.fillStyle = g;
  c.beginPath();
  c.arc(cx, cy, r, 0, TAU);
  c.fill();
  c.fillStyle = `rgba(255,255,255,${on ? 0.55 : 0.2})`;
  c.beginPath();
  c.ellipse(cx - r * 0.32, cy - r * 0.4, r * 0.26, r * 0.15, -0.6, 0, TAU);
  c.fill();
}

/** A lamp from the cache: one picture per size, state and colour. */
function ledLamp(c, cx, cy, r, on, col, k) {
  const pad = Math.ceil(r * (on ? 2.8 : 1.3) + 2);
  const id = on ? `lm|1|${r.toFixed(2)}|${rgbKey(col)}|${k}` : `lm|0|${r.toFixed(2)}`;
  sprite(c, id, cx, cy, pad * 2, pad * 2, pad, pad, (cc, ax, ay) => ledLampDraw(cc, ax, ay, r, on, col, k));
}

const textWidths = new Map();
/** Width of `t` in the arcade's lettering at `px` (measured once per text and size). */
function textWidth(c, wt, px, t) {
  const key = `${wt}|${px}|${t}`;
  let w = textWidths.get(key);
  if (w === undefined) {
    if (textWidths.size > 400) textWidths.clear();
    c.save();
    c.font = `${wt} ${px}px ${SANS}`;
    w = c.measureText(t).width;
    c.restore();
    textWidths.set(key, w);
  }
  return w;
}

const LEDK = (o) => (o.dim ? 0.5 : 1);

const AR = {
  insetOf(w, h) {
    const b = clamp(h * 0.075, 7, 26);
    const p = b + Math.max(3, h * 0.03);
    return { x: p, y: p, w: w - 2 * p, h: h - 2 * p, f: b };
  },

  base(c, w, h) {
    const b = AR.insetOf(w, h).f;
    // the plastic bezel
    const bg = c.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#2a2b2e');
    bg.addColorStop(0.5, '#1a1b1d');
    bg.addColorStop(1, '#101112');
    c.fillStyle = bg;
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < Math.min(3500, (w * h) / 60); i++) {
      c.fillStyle = hash(i * 3 + 5) < 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.1)';
      c.fillRect(hash(i * 3 + 700) * w, hash(i * 3 + 701) * h, 1, 1);
    }
    c.lineWidth = 1.5;
    c.strokeStyle = 'rgba(150,152,160,0.4)';
    c.beginPath(); c.moveTo(0.8, h); c.lineTo(0.8, 0.8); c.lineTo(w, 0.8); c.stroke();
    c.strokeStyle = 'rgba(0,0,0,0.7)';
    c.beginPath(); c.moveTo(w - 0.8, 0); c.lineTo(w - 0.8, h - 0.8); c.lineTo(0, h - 0.8); c.stroke();
    // screws at the corners
    const sr = b * 0.24;
    for (const [sx, sy] of [[b * 0.5, b * 0.5], [w - b * 0.5, b * 0.5], [b * 0.5, h - b * 0.5], [w - b * 0.5, h - b * 0.5]]) {
      const g = c.createRadialGradient(sx - sr * 0.3, sy - sr * 0.3, sr * 0.1, sx, sy, sr);
      g.addColorStop(0, '#b9bbc2');
      g.addColorStop(1, '#4b4d54');
      c.fillStyle = g;
      c.beginPath(); c.arc(sx, sy, sr, 0, TAU); c.fill();
      c.strokeStyle = 'rgba(0,0,0,0.7)';
      c.lineWidth = Math.max(0.8, sr * 0.22);
      c.beginPath();
      const a = (hash(Math.round(sx * 3 + sy)) - 0.5) * 2;
      c.moveTo(sx - Math.cos(a) * sr * 0.7, sy - Math.sin(a) * sr * 0.7);
      c.lineTo(sx + Math.cos(a) * sr * 0.7, sy + Math.sin(a) * sr * 0.7);
      c.stroke();
    }
    // the window: smoked glass over the printed panel
    const wx = b;
    const wy = b;
    const ww = w - 2 * b;
    const wh = h - 2 * b;
    c.save();
    c.beginPath();
    rrect(c, wx, wy, ww, wh, Math.min(8, b * 0.5));
    c.clip();
    const gg = c.createLinearGradient(0, wy, 0, wy + wh);
    gg.addColorStop(0, '#0b0e0f');
    gg.addColorStop(1, '#060808');
    c.fillStyle = gg;
    c.fillRect(wx, wy, ww, wh);
    const glow = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.6);
    glow.addColorStop(0, 'rgba(60,40,36,0.16)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = glow;
    c.fillRect(wx, wy, ww, wh);
    // shade under the bezel's lip
    const lip = c.createLinearGradient(0, wy, 0, wy + b * 1.4);
    lip.addColorStop(0, 'rgba(0,0,0,0.75)');
    lip.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = lip;
    c.fillRect(wx, wy, ww, b * 1.4);
    const lipL = c.createLinearGradient(wx, 0, wx + b, 0);
    lipL.addColorStop(0, 'rgba(0,0,0,0.5)');
    lipL.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = lipL;
    c.fillRect(wx, wy, b, wh);
    c.restore();
    c.lineWidth = 1.2;
    c.strokeStyle = 'rgba(0,0,0,0.9)';
    c.beginPath(); rrect(c, wx, wy, ww, wh, Math.min(8, b * 0.5)); c.stroke();
    c.strokeStyle = 'rgba(170,172,180,0.22)';
    c.beginPath(); c.moveTo(wx + 4, wy + wh + 1); c.lineTo(wx + ww - 4, wy + wh + 1); c.stroke();
  },

  over(c, w, h) {
    const b = AR.insetOf(w, h).f;
    c.save();
    c.beginPath();
    rrect(c, b, b, w - 2 * b, h - 2 * b, Math.min(8, b * 0.5));
    c.clip();
    // a diagonal reflection on the glass, and a bright line along its upper edge
    const g = c.createLinearGradient(0, 0, w * 0.55, h);
    g.addColorStop(0, 'rgba(255,255,255,0.085)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.02)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(b, b); c.lineTo(w * 0.62, b); c.lineTo(w * 0.34, h - b); c.lineTo(b, h - b);
    c.closePath();
    c.fill();
    c.fillStyle = 'rgba(255,255,255,0.045)';
    c.beginPath();
    c.moveTo(w * 0.68, b); c.lineTo(w * 0.74, b); c.lineTo(w * 0.46, h - b); c.lineTo(w * 0.4, h - b);
    c.closePath();
    c.fill();
    c.fillStyle = 'rgba(255,255,255,0.07)';
    c.fillRect(b, b, w - 2 * b, 1);
    const v = c.createRadialGradient(w / 2, h / 2, h * 0.3, w / 2, h / 2, Math.max(w, h) * 0.62);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.3)');
    c.fillStyle = v;
    c.fillRect(0, 0, w, h);
    c.restore();
  },

  text(c, s, x, y, hh, align, o) {
    s = str(s);
    if (!s || !(hh > 1)) return;
    const k = LEDK(o);
    const col = LED[o.tone || 'a'] || LED.a;
    if (o.kind === 'num') {
      let show = s;
      if (o.key) {
        const e = track(o.key, s);
        const age = env.now - e.at;
        const a = Number(e.prev);
        const b = Number(s);
        if (e.prev !== null && Number.isFinite(a) && Number.isFinite(b) && /^\d+$/.test(s) && age < 760) {
          show = String(Math.round(a + (b - a) * ease(seg(age, 30, 700))));
        }
      }
      const pos = Math.max(o.digits || 0, show.length);
      const dw = hh * 0.56;
      const sp = dw * 0.3;
      let W = pos * dw + (pos - 1) * sp;
      let sc = 1;
      if (o.maxW && W > o.maxW) sc = o.maxW / W;
      const h2 = hh * sc;
      const dw2 = dw * sc;
      const sp2 = sp * sc;
      W *= sc;
      const left = align === 'left' ? x : align === 'right' ? x - W : x - W / 2;
      const pad = pos - show.length;
      for (let i = 0; i < pos; i++) {
        const ch = i < pad ? ' ' : show[i - pad];
        led7(c, ch, left + i * (dw2 + sp2), y - h2 / 2, dw2, h2, col, k);
      }
      return;
    }
    // words: printed (legend), backlit (name) or lit (word); each is baked once
    const wt = o.kind === 'legend' ? 600 : 700;
    const t = s.toUpperCase();
    let px = Math.round(hh * 0.95);
    const W0 = textWidth(c, wt, px, t);
    if (o.maxW && W0 > o.maxW) px = Math.max(5, Math.round(hh * 0.95 * (o.maxW / W0)));
    const W = px === Math.round(hh * 0.95) ? W0 : textWidth(c, wt, px, t);
    const legend = o.kind === 'legend';
    const lit = !legend && (o.kind === 'name' ? !o.dim : true);
    const cc = o.kind === 'name' ? LED.y : col;
    const pad = Math.ceil(hh * 0.55 + 4); // room for the glow
    const ax = align === 'left' ? pad : align === 'right' ? pad + W : pad + W / 2;
    const ay = pad + px * 0.75;
    const id = `lt|${wt}|${px}|${align}|${hh.toFixed(1)}|${legend ? (o.dim ? 'p0' : 'p1') : lit ? rgbKey(cc) : 'u'}|${t}`;
    sprite(c, id, x, y, W + pad * 2, px * 1.5 + pad * 2, ax, ay, (g, gx, gy) => {
      g.save();
      g.font = `${wt} ${px}px ${SANS}`;
      g.textAlign = align;
      g.textBaseline = 'middle';
      if (legend) {
        g.fillStyle = `rgba(214,206,182,${o.dim ? 0.5 : 0.72})`;
        g.fillText(t, gx, gy + hh * 0.04);
      } else if (lit) {
        // canvas shadows ignore the transform: the blur is in device pixels, so it takes the device scale
        g.shadowColor = rgba(cc, 0.8);
        g.shadowBlur = hh * 0.55 * env.sc;
        g.fillStyle = rgba(mix(cc, [255, 255, 255], 0.25), 1);
        g.fillText(t, gx, gy + hh * 0.04);
        g.shadowBlur = 0;
        g.fillStyle = rgba(mix(cc, [255, 255, 255], 0.3), 1);
        g.fillText(t, gx, gy + hh * 0.04);
      } else {
        g.fillStyle = 'rgba(190,184,166,0.62)';
        g.fillText(t, gx, gy + hh * 0.04);
      }
      g.restore();
    });
  },

  strike(c, x0, y0, x1, y1, o) {
    c.save();
    c.lineCap = 'round';
    c.globalCompositeOperation = 'lighter';
    c.strokeStyle = rgba(LED.y, 0.25);
    c.lineWidth = Math.max(3, (o.hh || 8) * 0.3);
    c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
    c.restore();
    c.strokeStyle = rgba(mix(LED.y, [255, 255, 255], 0.3), 0.95);
    c.lineWidth = Math.max(1.2, (o.hh || 8) * 0.1);
    c.lineCap = 'round';
    c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
  },

  /** Three lamps in a row; one, two or three lit. */
  mark(c, n, cx, cy, r, o) {
    const lr = r * 0.46;
    const col = n >= 3 ? LED.g : LED.a;
    for (let i = 0; i < 3; i++) ledLamp(c, cx + (i - 1) * lr * 2.7, cy, lr, i < n, col, o.dim ? 0.6 : 1);
  },

  lamp(c, cx, cy, r, on, o) {
    ledLamp(c, cx, cy, r, on, LED[o.tone || 'y'] || LED.y, o.dim ? 0.6 : 1);
  },

  rule(c, x0, y0, x1, y1) {
    c.lineWidth = 1;
    c.strokeStyle = 'rgba(0,0,0,0.9)';
    c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
    c.strokeStyle = 'rgba(214,206,182,0.2)';
    c.beginPath(); c.moveTo(x0 + 1, y0 + 1); c.lineTo(x1 + 1, y1 + 1); c.stroke();
  },

  /** The recessed display window a number sits in. */
  plate(c, x, y, w, h, o) {
    c.save();
    c.beginPath();
    rrect(c, x, y, w, h, Math.min(6, h * 0.12));
    c.clip();
    const g = c.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, o.on ? '#1a0907' : '#120706');
    g.addColorStop(1, o.on ? '#0e0504' : '#080303');
    c.fillStyle = g;
    c.fillRect(x, y, w, h);
    const sh = c.createLinearGradient(0, y, 0, y + Math.min(h * 0.25, 9));
    sh.addColorStop(0, 'rgba(0,0,0,0.7)');
    sh.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = sh;
    c.fillRect(x, y, w, Math.min(h * 0.25, 9));
    c.restore();
    c.lineWidth = 1;
    c.strokeStyle = 'rgba(0,0,0,0.95)';
    c.beginPath(); rrect(c, x, y, w, h, Math.min(6, h * 0.12)); c.stroke();
    c.strokeStyle = 'rgba(214,206,182,0.16)';
    c.beginPath(); c.moveTo(x + 3, y + h + 1); c.lineTo(x + w - 3, y + h + 1); c.stroke();
  },

  cell(c, cx, cy, w, h, label, state, o) {
    const r = Math.min(w, h) * 0.2;
    const ly = cy - h * 0.16;
    ledLamp(c, cx, ly, r, state !== 'todo', state === 'done' ? LED.g : LED.y, 1);
    const px = Math.max(5, Math.round(h * 0.34));
    const W = textWidth(c, 700, px, label);
    const pad = 3;
    sprite(c, `lc|${px}|${state}|${label}`, cx, cy + h * 0.27, W + pad * 2, px * 1.5 + pad * 2, pad + W / 2, pad + px * 0.75, (g, gx, gy) => {
      g.save();
      g.font = `700 ${px}px ${SANS}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = state === 'next' ? 'rgba(255,214,120,0.95)' : `rgba(214,206,182,${state === 'done' ? 0.4 : 0.7})`;
      g.fillText(label, gx, gy);
      g.restore();
    });
    void o;
  },
};

// ------------------------------------------------------------------ look 2: neon on black

const NEON = {
  a: [58, 226, 255], b: [255, 78, 214], w: [150, 176, 255], y: [255, 214, 70], r: [255, 74, 58], g: [88, 255, 150], p: [255, 140, 200],
};

const NEON_TODO = [74, 80, 150]; // a tube not yet lit
const NEON_OFF = [60, 66, 140];
const NEON_RULE = [70, 80, 230];
const NEON_GLASS = [60, 70, 120];

/** Tubes: a wide faint reflection on the wall, a halo, a coloured glass, and a hot white core. */
function neonStrokes(c, strokes, lw, rgb, a) {
  if (!(a > 0.01)) return;
  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.globalCompositeOperation = 'lighter';
  const pass = (w, al, ox, oy, col) => {
    c.lineWidth = w;
    c.strokeStyle = rgba(col, al * a);
    c.beginPath();
    for (const P of strokes) {
      c.moveTo(P[0] + ox, P[1] + oy);
      for (let i = 2; i < P.length; i += 2) c.lineTo(P[i] + ox, P[i + 1] + oy);
    }
    c.stroke();
  };
  pass(lw * 9, 0.05, lw * 0.4, lw * 2.4, rgb); // its reflection on the wall behind
  pass(lw * 6, 0.07, 0, 0, rgb);
  pass(lw * 3.2, 0.17, 0, 0, rgb);
  pass(lw * 1.7, 0.6, 0, 0, rgb);
  pass(lw * 0.75, 0.95, 0, 0, mix(rgb, [255, 255, 255], 0.78));
  c.restore();
}

function neonRun(c, s, left, yc, hh, rgb, a) {
  const lw = clamp(hh * 0.07, 1.3, 9);
  neonStrokes(c, buildStrokes(s, left, yc, hh, 0, 0, 0.06), lw, rgb, a);
}

/** Neon text from a cache; `flick` (0..1) is the glow when it is still switching on. */
function neonPut(ctx, s, left, yc, hh, rgb, a) {
  if (!s) return;
  const W = strUnits(s) * hh;
  const pad = Math.ceil(hh * 0.7 + 8);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  sprite(ctx, `ne|${s}|${hh.toFixed(1)}|${rgbKey(rgb)}`, left, yc, W + pad * 2, hh * 1.3 + pad * 2, pad, hh * 0.65 + pad, (c, x, y) => {
    neonRun(c, s, x, y, hh, rgb, 1);
  });
  ctx.restore();
  void a;
}

/**
 * Neon strokes given relative to a local origin that sits at (ox, oy) on ctx; (bx, by, bw, bh) is
 * their box in local coordinates. `cache` false draws them live (a flicker changes `a` every frame);
 * true bakes them once per shape, width, colour and glow and adds the picture back as light.
 */
function neonLines(ctx, id, strokes, ox, oy, bx, by, bw, bh, lw, rgb, a, cache) {
  if (!(a > 0.01)) return;
  if (!cache) {
    ctx.save();
    ctx.translate(ox, oy);
    neonStrokes(ctx, strokes, lw, rgb, a);
    ctx.restore();
    return;
  }
  const pad = Math.ceil(lw * 7.5 + 3);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  sprite(ctx, `nl|${id}|${lw.toFixed(2)}|${rgbKey(rgb)}|${a.toFixed(2)}`, ox, oy, bw + pad * 2, bh + pad * 2, pad - bx, pad - by, (c, x, y) => {
    c.save();
    c.translate(x, y);
    neonStrokes(c, strokes, lw, rgb, a);
    c.restore();
  });
  ctx.restore();
}

/** A rounded rectangle as a px run. */
function rrectRun(x, y, w, h, r) {
  const P = [];
  const add = (cx, cy, a0) => {
    for (let i = 0; i <= 5; i++) {
      const a = (a0 + i * 18) * D2R;
      P.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
    }
  };
  add(x + w - r, y + r, -90);
  add(x + w - r, y + h - r, 0);
  add(x + r, y + h - r, 90);
  add(x + r, y + r, 180);
  P.push(P[0], P[1]);
  return P;
}

const NE = {
  insetOf(w, h) {
    const p = Math.max(7, h * 0.065);
    return { x: p, y: p, w: w - 2 * p, h: h - 2 * p, f: p };
  },

  base(c, w, h) {
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#07061a');
    g.addColorStop(1, '#03030a');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < Math.min(2500, (w * h) / 90); i++) {
      const k = hash(i * 3 + 9);
      c.fillStyle = k < 0.7 ? 'rgba(120,110,255,0.05)' : 'rgba(255,255,255,0.05)';
      c.fillRect(hash(i * 3 + 800) * w, hash(i * 3 + 801) * h, 1, 1);
    }
    // a frame of blue tube, and four standoff bolts holding the acrylic
    const m = Math.max(4, h * 0.03);
    const P = rrectRun(m, m, w - 2 * m, h - 2 * m, Math.max(6, h * 0.05));
    neonStrokes(c, [P], Math.max(1.5, h * 0.011), [60, 90, 255], 0.95);
    for (const [sx, sy] of [[m * 0.9, m * 0.9], [w - m * 0.9, m * 0.9], [m * 0.9, h - m * 0.9], [w - m * 0.9, h - m * 0.9]]) {
      const r = Math.max(2, m * 0.38);
      const bg = c.createRadialGradient(sx - r * 0.3, sy - r * 0.3, r * 0.1, sx, sy, r);
      bg.addColorStop(0, '#d8dbe8');
      bg.addColorStop(1, '#4a4d62');
      c.fillStyle = bg;
      c.beginPath(); c.arc(sx, sy, r, 0, TAU); c.fill();
    }
  },

  over(c, w, h) {
    const g = c.createLinearGradient(0, 0, w * 0.6, h);
    g.addColorStop(0, 'rgba(150,160,255,0.05)');
    g.addColorStop(0.5, 'rgba(150,160,255,0.012)');
    g.addColorStop(1, 'rgba(150,160,255,0)');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(0, 0); c.lineTo(w * 0.55, 0); c.lineTo(w * 0.28, h); c.lineTo(0, h);
    c.closePath();
    c.fill();
  },

  text(c, s, x, y, hh, align, o) {
    s = str(s).toUpperCase();
    if (!s || !(hh > 1)) return;
    let W = strUnits(s) * hh;
    if (o.maxW && W > o.maxW) {
      hh *= o.maxW / W;
      W = o.maxW;
    }
    const left = align === 'left' ? x : align === 'right' ? x - W : x - W / 2;
    const rgb = NEON[o.tone || 'a'] || NEON.a;
    const dimK = o.dim ? 0.5 : 1;
    const e = o.key ? track(o.key, s) : null;
    const age = e ? env.now - e.at : 1e9;
    c.save();
    c.globalAlpha = dimK;
    if (age >= ANIM_MS) neonPut(c, s, left, y, hh, rgb, 1);
    else {
      // an old value goes out, the new one flickers on
      if (e.prev !== null && e.prev !== '' && age < 160) {
        const pw = strUnits(e.prev) * hh;
        c.globalAlpha = dimK * (1 - age / 160);
        neonPut(c, e.prev, align === 'left' ? x : align === 'right' ? x - pw : x - pw / 2, y, hh, rgb, 1);
        c.globalAlpha = dimK;
      }
      const on = flicker(age - 120, strHash(o.key) & 0xffff);
      if (on > 0) {
        c.globalAlpha = dimK * on;
        neonPut(c, s, left, y, hh, rgb, 1);
      }
    }
    c.restore();
  },

  strike(c, x0, y0, x1, y1, o) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    neonLines(c, `ns|${dx.toFixed(1)}|${dy.toFixed(1)}`, [[0, 0, dx, dy]], x0, y0, Math.min(0, dx), Math.min(0, dy), Math.abs(dx), Math.abs(dy), Math.max(1.2, (o.hh || 8) * 0.07), NEON.r, 1, true);
  },

  mark(c, n, cx, cy, r, o) {
    n = clamp(n | 0, 0, 3);
    const rgb = NEON[o.tone || 'a'];
    const a = o.dim ? 0.55 : 1;
    const S = [
      [-r * 0.62, r * 0.68, r * 0.66, -r * 0.7],
      [-r * 0.64, -r * 0.66, r * 0.62, r * 0.7],
      arc(0, 0, r * 1.0, r * 1.0, -60, -420, 22),
    ];
    const e = track(o.key, String(n));
    const prevN = e.prev === null ? n : clamp(Number(e.prev) | 0, 0, 3);
    const age = env.now - e.at;
    const lw = clamp(r * 0.16, 1.3, 5);
    for (let i = 0; i < n; i++) {
      let al = a;
      if (age < ANIM_MS && i >= prevN) al *= flicker(age - 100 - (i - prevN) * 90, i + (strHash(o.key) & 0xff));
      neonLines(c, `mk|${i}|${r.toFixed(1)}`, [S[i]], cx, cy, -r * 1.1, -r * 1.1, r * 2.2, r * 2.2, lw, n >= 3 ? NEON.g : rgb, al, al === a);
    }
    if (n === 0) {
      // an unlit tube: just the glass
      neonLines(c, `mk0|${r.toFixed(1)}`, [[-r * 0.2, 0, r * 0.2, 0]], cx, cy, -r * 0.3, -2, r * 0.6, 4, lw * 0.7, NEON_GLASS, 0.3, true);
    }
  },

  /** A glowing dot: lit, or a dark bead of glass. */
  lamp(c, cx, cy, r, on, o) {
    const rgb = NEON[o.tone || 'y'] || NEON.y;
    const a = o.dim ? 0.6 : 1;
    c.save();
    if (on) {
      c.globalCompositeOperation = 'lighter';
      const h = c.createRadialGradient(cx, cy, r * 0.3, cx, cy, r * 3);
      h.addColorStop(0, rgba(rgb, 0.45 * a));
      h.addColorStop(1, rgba(rgb, 0));
      c.fillStyle = h;
      c.beginPath(); c.arc(cx, cy, r * 3, 0, TAU); c.fill();
      c.fillStyle = rgba(rgb, 0.95 * a);
      c.beginPath(); c.arc(cx, cy, r, 0, TAU); c.fill();
      c.fillStyle = rgba([255, 255, 255], 0.9 * a);
      c.beginPath(); c.arc(cx, cy, r * 0.5, 0, TAU); c.fill();
    } else {
      c.strokeStyle = 'rgba(110,120,190,0.4)';
      c.lineWidth = Math.max(1, r * 0.3);
      c.beginPath(); c.arc(cx, cy, r * 0.8, 0, TAU); c.stroke();
    }
    c.restore();
  },

  rule(c, x0, y0, x1, y1, o) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    neonLines(c, `nr|${dx.toFixed(1)}|${dy.toFixed(1)}`, [[0, 0, dx, dy]], x0, y0, Math.min(0, dx), Math.min(0, dy), Math.abs(dx), Math.abs(dy), 1.2, o.rgb || NEON_RULE, 0.55, true);
  },

  plate(c, x, y, w, h, o) {
    const rgb = o.on ? NEON[o.tone || 'a'] : NEON_OFF;
    neonLines(c, `np|${w.toFixed(1)}|${h.toFixed(1)}`, [rrectRun(0, 0, w, h, Math.min(10, h * 0.12))], x, y, 0, 0, w, h, Math.max(1.1, h * 0.012), rgb, o.on ? 0.55 : 0.4, true);
  },

  cell(c, cx, cy, w, h, label, state, o) {
    const hh = Math.min(h * 0.62, w * 0.62);
    if (state === 'todo') {
      const W = strUnits(label) * hh;
      neonLines(c, `nc|${label}|${hh.toFixed(1)}`, buildStrokes(label, -W / 2, 0, hh, 0, 0, 0.06), cx, cy, -W / 2, -hh * 0.6, W, hh * 1.2, Math.max(1, hh * 0.04), NEON_TODO, 0.55, true);
    } else NE.text(c, label, cx, cy, hh, 'center', { key: o.key, tone: state === 'next' ? 'y' : 'g', maxW: w * 0.9 });
  },
};

/** A neon tube starting up: sputters, then holds. 0..1 by `age` ms. */
function flicker(age, seed) {
  if (age <= 0) return 0;
  if (age > 360) return 0.96 + 0.04 * hash(Math.floor(age / 70) + seed);
  const slot = Math.floor(age / 40);
  const bias = age / 360;
  return hash(slot * 7 + seed) < 0.25 + bias * 0.6 ? 1 : 0.12;
}

const RENDERERS = [CH, AR, NE];
const LOOK_N = 3;

// ------------------------------------------------------------------ the layouts

const isTurn = (m, seat) => !m.over && (m.players < 2 || m.turn === seat);
const isWinner = (m, seat) => !!m.over && m.winner === seat;
const seatTone = (seat) => (seat === 1 ? 'b' : 'a');

/** The model's fields as the layouts want them, safe against anything missing. */
function read(model) {
  const players = model.players >= 2 ? 2 : 1;
  const names = Array.isArray(model.names) ? model.names : [];
  const sums = Array.isArray(model.sums) ? model.sums : [];
  const visit = Array.isArray(model.visit) ? model.visit : [];
  return {
    look: clamp(model.look | 0, 0, LOOK_N - 1),
    game: model.game === 'cricket' || model.game === 'clock' || model.game === 'countup' ? model.game : 'x01',
    opts: model.opts && typeof model.opts === 'object' ? model.opts : {},
    players,
    names: [str(names[0]) || 'Player 1', str(names[1]) || 'Player 2'],
    turn: model.turn === 1 ? 1 : 0,
    dart: clamp(fin(model.dart, 1) | 0, 1, 3),
    visit: visit.map(str).slice(0, 3),
    sums: [sums[0] && typeof sums[0] === 'object' ? sums[0] : {}, sums[1] && typeof sums[1] === 'object' ? sums[1] : {}],
    legs: Array.isArray(model.legs) ? [fin(model.legs[0], 0), fin(model.legs[1], 0)] : [0, 0],
    over: !!model.over,
    winner: model.winner === 0 || model.winner === 1 ? model.winner : null,
  };
}

/** The three dart slots of the visit under way. */
function strip(R, c, cx, cy, hh, maxW, m, seat) {
  const sw = Math.min(maxW / 3, hh * 3.4);
  for (let i = 0; i < 3; i++) {
    const x = cx + (i - 1) * sw;
    const label = m.visit[i];
    if (label) R.text(c, label, x, cy, hh, 'center', { key: `v${seat}_${i}`, tone: 'y', kind: 'word', maxW: sw * 0.92 });
    else R.lamp(c, x, cy, hh * 0.2, i === m.visit.length, { tone: 'y', key: `vl${seat}_${i}` });
  }
}

/** A seat's name with its turn lamp; returns the x where the name ends. */
function nameRow(R, c, x, y, hh, seat, m, maxW) {
  const on = isTurn(m, seat);
  const lit = on || isWinner(m, seat);
  const r = hh * 0.3;
  R.lamp(c, x + r, y, r, lit, { tone: 'y', key: `lamp${seat}` });
  const tone = lit ? 'y' : 'w';
  R.text(c, m.names[seat], x + r * 2.9, y, hh, 'left', { key: `name${seat}`, tone, dim: !lit, kind: 'name', maxW: maxW - r * 2.9 });
}

function layoutX01(R, c, g, m) {
  const n = m.players;
  const cw = g.w / n;
  for (let seat = 0; seat < n; seat++) x01Column(R, c, g.x + seat * cw, g.y, cw, g.h, seat, n, m);
  if (n === 2) R.rule(c, g.x + cw, g.y + g.h * 0.04, g.x + cw, g.y + g.h * 0.96, { key: 'div' });
}

function x01Column(R, c, x0, y0, cw, ih, seat, n, m) {
  const sum = m.sums[seat];
  const on = isTurn(m, seat);
  const lit = on || isWinner(m, seat);
  const pd = cw * 0.035;
  const rowsW = cw * (n === 1 ? 0.34 : 0.31);
  const lz = cw - rowsW - pd * 3;
  const lx = x0 + pd;
  const cxz = lx + lz / 2;
  const nh = ih * 0.115;
  const nameY = y0 + ih * 0.105;
  nameRow(R, c, lx, nameY, nh, seat, m, lz * 0.7);
  // legs won, when it is a best of three
  if (m.opts.legs === 3) {
    for (let i = 0; i < 2; i++) R.lamp(c, lx + lz - nh * 0.3 - (1 - i) * nh * 0.75, nameY, nh * 0.26, m.legs[seat] > i, { tone: 'g', key: `leg${seat}_${i}` });
  }
  // the remainder
  const left = sum.left !== undefined ? sum.left : sum.score;
  const bigH = ih * 0.4;
  const bigY = y0 + ih * 0.43;
  R.plate(c, lx, bigY - bigH * 0.6, lz, bigH * 1.2, { on: lit, tone: seatTone(seat) });
  R.text(c, left === undefined || left === null ? '' : str(left), cxz, bigY, bigH, 'center', { key: `L${seat}`, tone: seatTone(seat), dim: !lit, kind: 'num', maxW: lz * 0.94, digits: 3 });
  // the finish hint, for the seat on turn
  if (on && sum.hint) R.text(c, str(sum.hint), cxz, y0 + ih * 0.745, ih * 0.1, 'center', { key: `hint${seat}`, tone: 'y', kind: 'word', maxW: lz });
  if (on) strip(R, c, cxz, y0 + ih * 0.905, ih * 0.09, lz, m, seat);
  // the rows: scored, left
  const maxRows = n === 1 ? 5 : 4;
  const rows = Array.isArray(sum.rows) ? sum.rows : [];
  const show = rows.slice(-maxRows);
  const rx = lx + lz + pd;
  const rEnd = x0 + cw - pd;
  const rs = ih * (n === 1 ? 0.112 : 0.135);
  const rh = ih * (n === 1 ? 0.08 : 0.088);
  const hy = y0 + ih * 0.105;
  R.text(c, 'SCORED', rEnd - rowsW * 0.45, hy, ih * 0.052, 'right', { tone: 'w', dim: true, kind: 'legend', maxW: rowsW * 0.5 });
  R.text(c, 'LEFT', rEnd, hy, ih * 0.052, 'right', { tone: 'w', dim: true, kind: 'legend', maxW: rowsW * 0.4 });
  for (let i = 0; i < show.length; i++) {
    const r = show[i] || {};
    const abs = rows.length - show.length + i;
    const y = y0 + ih * (n === 1 ? 0.22 : 0.24) + i * rs;
    const bust = !!r.bust;
    const sc = fin(r.scored, 0);
    const sTxt = bust && sc <= 0 ? 'bUSt' : str(sc);
    const sx = rEnd - rowsW * 0.45;
    R.text(c, sTxt, sx, y, rh, 'right', { key: `r${seat}_${abs}s`, tone: bust ? 'r' : 'w', dim: !lit && false, kind: 'num', maxW: rowsW * 0.4, digits: 3 });
    R.text(c, str(fin(r.left, '')), rEnd, y, rh, 'right', { key: `r${seat}_${abs}l`, tone: 'w', kind: 'num', maxW: rowsW * 0.42, digits: 3 });
    if (bust) {
      const ww = Math.min(rowsW * 0.4, sTxt.length * rh * 0.6);
      R.strike(c, sx - ww - 2, y + rh * 0.12, sx + 2, y - rh * 0.12, { key: `r${seat}_${abs}x`, hh: rh });
    }
  }
  const avg = fin(sum.avg, null);
  const ay = y0 + ih * (n === 1 ? 0.82 : 0.905);
  if (avg !== null && avg > 0) {
    R.text(c, 'AVG', rx, ay, ih * 0.06, 'left', { tone: 'w', dim: true, kind: 'legend', maxW: rowsW * 0.3 });
    R.text(c, avg.toFixed(1), rEnd, ay, ih * 0.075, 'right', { key: `avg${seat}`, tone: 'w', kind: 'word', maxW: rowsW * 0.6 });
  }
  if (n === 1 && fin(sum.thrown, 0) > 0) {
    R.text(c, 'DARTS', rx, y0 + ih * 0.91, ih * 0.06, 'left', { tone: 'w', dim: true, kind: 'legend', maxW: rowsW * 0.4 });
    R.text(c, str(sum.thrown), rEnd, y0 + ih * 0.91, ih * 0.075, 'right', { key: `thr${seat}`, tone: 'w', kind: 'word', maxW: rowsW * 0.4 });
  }
}

const CRICKET_NUMS = [20, 19, 18, 17, 16, 15, 25];

function layoutCricket(R, c, g, m) {
  const n = m.players;
  const quick = m.opts.points === false;
  const zi = g.w * (n === 2 ? 0.215 : 0.3);
  const zm = n === 2 ? g.w - 2 * zi : g.w - zi;
  const xm = g.x + zi;
  const rh = g.h / 7.3;
  const ry = g.y + g.h * 0.035;
  const numW = zm * (n === 2 ? 0.26 : 0.17);
  const mkW = n === 2 ? (zm - numW) / 2 : zm - numW;
  for (let seat = 0; seat < n; seat++) {
    const sum = m.sums[seat];
    const on = isTurn(m, seat);
    const lit = on || isWinner(m, seat);
    const zx = n === 2 ? (seat === 0 ? g.x : g.x + g.w - zi) : g.x;
    const pd = zi * 0.07;
    const nh = g.h * 0.105;
    nameRow(R, c, zx + pd, g.y + g.h * 0.105, nh, seat, m, zi - 2 * pd);
    const showPts = !quick && n === 2;
    const big = showPts ? fin(sum.points, fin(sum.score, 0)) : fin(sum.closed, 0);
    const bigH = g.h * 0.34;
    R.plate(c, zx + pd, g.y + g.h * 0.44 - bigH * 0.62, zi - 2 * pd, bigH * 1.24, { on: lit, tone: seatTone(seat) });
    R.text(c, str(big), zx + zi / 2, g.y + g.h * 0.44, bigH, 'center', { key: `P${seat}`, tone: seatTone(seat), dim: !lit, kind: 'num', maxW: (zi - 2 * pd) * 0.9, digits: showPts ? 3 : 1 });
    R.text(c, showPts ? 'POINTS' : 'OF 7 CLOSED', zx + zi / 2, g.y + g.h * 0.72, g.h * 0.062, 'center', { tone: 'w', dim: true, kind: 'legend', maxW: zi - 2 * pd });
    if (on) strip(R, c, zx + zi / 2, g.y + g.h * 0.89, g.h * 0.072, zi - 2 * pd, m, seat);
  }
  // the numbers, and each seat's marks beside them
  const numX = n === 2 ? xm + mkW + numW / 2 : xm + numW / 2;
  for (let i = 0; i < 7; i++) {
    const num = CRICKET_NUMS[i];
    const y = ry + rh * (i + 0.5);
    const marks = (s) => clamp(fin(m.sums[s].marks && m.sums[s].marks[num], 0) | 0, 0, 3);
    const m0 = marks(0);
    const m1 = n === 2 ? marks(1) : 0;
    const dead = n === 2 && m0 >= 3 && m1 >= 3;
    const label = num === 25 ? 'BULL' : str(num);
    R.text(c, label, numX, y, rh * 0.66, 'center', { key: `cn${i}`, tone: 'y', dim: dead, kind: 'word', maxW: numW * 0.92 });
    const mr = Math.min(rh * 0.36, mkW * 0.16);
    if (n === 2) {
      R.mark(c, m0, xm + mkW / 2, y, mr, { key: `m0_${i}`, tone: 'a', dim: dead || !isTurn(m, 0) && false });
      R.mark(c, m1, xm + mkW + numW + mkW / 2, y, mr, { key: `m1_${i}`, tone: 'b', dim: dead });
    } else {
      R.mark(c, m0, xm + numW + mkW * 0.2, y, rh * 0.5, { key: `m0_${i}`, tone: 'a' });
    }
    if (i < 6) {
      const ly = ry + rh * (i + 1);
      R.rule(c, xm + zm * 0.02, ly, xm + zm * 0.98, ly, { key: `cr${i}`, rgb: [50, 56, 150] });
    }
  }
  if (n === 2) {
    R.rule(c, xm, g.y + g.h * 0.03, xm, g.y + g.h * 0.97, { key: 'cdl' });
    R.rule(c, xm + zm, g.y + g.h * 0.03, xm + zm, g.y + g.h * 0.97, { key: 'cdr' });
  } else R.rule(c, xm, g.y + g.h * 0.03, xm, g.y + g.h * 0.97, { key: 'cdl' });
}

function layoutClock(R, c, g, m) {
  const n = m.players;
  const cw = g.w / n;
  for (let seat = 0; seat < n; seat++) {
    const sum = m.sums[seat];
    const on = isTurn(m, seat);
    const lit = on || isWinner(m, seat);
    const x0 = g.x + seat * cw;
    const pd = cw * 0.035;
    const lz = n === 1 ? cw * 0.42 : cw - 2 * pd;
    const lx = x0 + pd;
    const nh = g.h * 0.115;
    nameRow(R, c, lx, g.y + g.h * 0.105, nh, seat, m, lz * 0.55);
    const done = clamp(fin(sum.done, 0) | 0, 0, 21);
    R.text(c, `${done}/21`, lx + lz, g.y + g.h * 0.105, g.h * 0.085, 'right', { key: `done${seat}`, tone: 'w', kind: 'word', maxW: lz * 0.3 });
    const next = fin(sum.next, 1);
    const finished = done >= 21 || next === 0;
    const label = finished ? 'dOnE' : next === 25 ? 'bULL' : str(next);
    const bigH = g.h * (n === 1 ? 0.4 : 0.3);
    const bigY = g.y + g.h * (n === 1 ? 0.45 : 0.4);
    R.plate(c, lx, bigY - bigH * 0.62, lz, bigH * 1.24, { on: lit, tone: seatTone(seat) });
    R.text(c, label, lx + lz / 2, bigY, bigH, 'center', { key: `N${seat}`, tone: seatTone(seat), dim: !lit, kind: 'num', maxW: lz * 0.92, digits: 2 });
    R.text(c, 'NEXT', lx + lz / 2, bigY - bigH * 0.78, g.h * 0.055, 'center', { tone: 'w', dim: true, kind: 'legend', maxW: lz * 0.4 });
    if (on) strip(R, c, lx + lz / 2, g.y + g.h * (n === 1 ? 0.905 : 0.637), g.h * 0.07, lz * 0.8, m, seat);
    // the 21 targets, three rows of seven
    const gx = n === 1 ? x0 + cw * 0.48 : lx;
    const gw = n === 1 ? cw * 0.5 : lz;
    const gy = n === 1 ? g.y + g.h * 0.08 : g.y + g.h * 0.68;
    const gh = n === 1 ? g.h * 0.84 : g.h * 0.3;
    const cwid = gw / 7;
    const chgt = gh / 3;
    for (let i = 0; i < 21; i++) {
      const col = i % 7;
      const row = Math.floor(i / 7);
      const target = i < 20 ? i + 1 : 25;
      const state = i < done ? 'done' : !finished && target === next ? 'next' : 'todo';
      R.cell(c, gx + cwid * (col + 0.5), gy + chgt * (row + 0.5), cwid, chgt, i < 20 ? str(target) : 'B', state, { key: `cell${seat}_${i}` });
    }
  }
  if (n === 2) R.rule(c, g.x + cw, g.y + g.h * 0.04, g.x + cw, g.y + g.h * 0.96, { key: 'div' });
}

function layoutCountup(R, c, g, m) {
  const n = m.players;
  const cw = g.w / n;
  const roundsMax = Math.max(1, fin(m.opts.rounds, 8) | 0);
  for (let seat = 0; seat < n; seat++) {
    const sum = m.sums[seat];
    const on = isTurn(m, seat);
    const lit = on || isWinner(m, seat);
    const x0 = g.x + seat * cw;
    const pd = cw * 0.035;
    const lz = n === 1 ? cw * 0.46 : cw - 2 * pd;
    const lx = x0 + pd;
    const nh = g.h * 0.115;
    nameRow(R, c, lx, g.y + g.h * 0.105, nh, seat, m, lz * 0.55);
    const bigH = g.h * (n === 1 ? 0.4 : 0.36);
    const bigY = g.y + g.h * (n === 1 ? 0.45 : 0.4);
    const total = fin(sum.total, fin(sum.score, 0));
    R.plate(c, lx, bigY - bigH * 0.62, lz, bigH * 1.24, { on: lit, tone: seatTone(seat) });
    R.text(c, str(total), lx + lz / 2, bigY, bigH, 'center', { key: `T${seat}`, tone: seatTone(seat), dim: !lit, kind: 'num', maxW: lz * 0.92, digits: 4 });
    if (on) strip(R, c, lx + lz / 2, g.y + g.h * (n === 1 ? 0.905 : 0.865), g.h * 0.08, lz * 0.8, m, seat);
    // the rounds' scores
    const rounds = Array.isArray(sum.rounds) ? sum.rounds : [];
    const cur = fin(sum.round, rounds.length + 1);
    const per = n === 1 ? 4 : roundsMax;
    const rowsN = Math.ceil(roundsMax / per);
    const gx = n === 1 ? x0 + cw * 0.52 : lx;
    const gw = n === 1 ? cw * 0.45 : lz;
    const gy = n === 1 ? g.y + g.h * 0.28 : g.y + g.h * 0.68;
    const gh = n === 1 ? g.h * 0.5 : g.h * 0.12;
    const cwid = gw / per;
    const chgt = gh / rowsN;
    const small = n === 1 ? g.h * 0.12 : g.h * 0.085;
    for (let i = 0; i < roundsMax; i++) {
      const col = i % per;
      const row = Math.floor(i / per);
      const x = gx + cwid * (col + 0.5);
      const y = gy + chgt * (row + 0.5);
      if (i < rounds.length) R.text(c, str(fin(rounds[i], 0)), x, y, small, 'center', { key: `rd${seat}_${i}`, tone: 'w', kind: 'num', maxW: cwid * 0.92, digits: 2 });
      else R.lamp(c, x, y, Math.min(small * 0.22, cwid * 0.12), i + 1 === cur && !m.over, { tone: 'y', key: `rl${seat}_${i}` });
    }
  }
  const cur = fin(m.sums[0].round, 1);
  const rl = `ROUND ${clamp(cur, 1, roundsMax)} OF ${roundsMax}`;
  if (n === 2) {
    R.text(c, rl, g.x + g.w / 2, g.y + g.h * 0.945, g.h * 0.07, 'center', { key: 'round', tone: 'y', kind: 'word', maxW: g.w * 0.3 });
    R.rule(c, g.x + cw, g.y + g.h * 0.04, g.x + cw, g.y + g.h * 0.9, { key: 'div' });
  } else R.text(c, rl, g.x + g.w * 0.75, g.y + g.h * 0.12, g.h * 0.085, 'center', { key: 'round', tone: 'y', kind: 'word', maxW: g.w * 0.4 });
}

const LAYOUTS = { x01: layoutX01, cricket: layoutCricket, clock: layoutClock, countup: layoutCountup };

// ------------------------------------------------------------------ the calls

const GOOD = { win: 1, '180': 1, ton: 1, leg: 1, closed: 1, bull: 1 };
const moodOf = (kind) => (GOOD[kind] ? 'good' : kind === 'bust' || kind === 'bounce' ? 'bad' : 'plain');
const DEFAULT_TEXT = { win: 'WINNER', '180': '180', ton: 'TON', leg: 'LEG', closed: 'CLOSED', bull: 'BULLSEYE', bust: 'BUST', bounce: 'BOUNCE OUT', tie: 'A TIE' };

/** Lines of the call and the room for them: long texts with a space go on two lines. */
function callLines(text) {
  const t = text.toUpperCase().trim();
  if (t.length > 7 && t.indexOf(' ') > 0) {
    const mid = t.length / 2;
    let best = -1;
    for (let i = 0; i < t.length; i++) if (t[i] === ' ' && (best < 0 || Math.abs(i - mid) < Math.abs(best - mid))) best = i;
    if (best > 0) return [t.slice(0, best), t.slice(best + 1)];
  }
  return [t];
}

/** The size of the text in the call's 400 x 200 space and the rows' centres. */
function callFit(lines, maxW, maxH, big) {
  let hh = Math.min(big, (maxH * 0.9) / (lines.length === 1 ? 1 : 1.9));
  for (const l of lines) hh = Math.min(hh, maxW / Math.max(0.5, strUnits(l)));
  const gap = hh * 1.18;
  return { hh, gap, ys: lines.map((_, i) => (i - (lines.length - 1) / 2) * gap) };
}

function starRun(cx, cy, r, rot) {
  const P = [];
  for (let i = 0; i <= 10; i++) {
    const a = rot - Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.42 : r;
    P.push(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  return P;
}

// ---- look 0: a hanging slate

function callChalk(c, kind, text, t) {
  const mood = moodOf(kind);
  const rgb = kind === 'bust' ? CHALK.r : mood === 'good' ? CHALK.y : CHALK.w;
  const seed = strHash(`${kind}${text}`) & 0xffff;
  // it drops in on its cords and swings a little; at the end it lifts away
  const drop = (1 - easeOut(seg(t, 0, 240))) * -70 + seg(t, CALL_MS - 260, CALL_MS) * -40;
  const swing = Math.sin(t * 0.011) * 0.025 * Math.exp(-t / 520) * (1 - seg(t, CALL_MS - 260, CALL_MS));
  const shake = kind === 'bust' || kind === 'bounce' ? Math.sin(t * 0.06) * 4 * Math.exp(-t / 380) : 0;
  c.save();
  c.translate(200 + shake, 14);
  c.rotate(swing);
  c.translate(-200, drop);
  // cords
  c.lineCap = 'round';
  for (const cx of [78, 322]) {
    c.strokeStyle = '#6a5436';
    c.lineWidth = 3;
    c.beginPath(); c.moveTo(cx, -80); c.lineTo(200 + (cx - 200) * 0.88, 2); c.stroke();
    c.strokeStyle = 'rgba(255,230,180,0.3)';
    c.lineWidth = 1;
    c.beginPath(); c.moveTo(cx - 0.8, -80); c.lineTo(200 + (cx - 200) * 0.88 - 0.8, 2); c.stroke();
  }
  // the slate in its frame, cached
  const PW = 376;
  const PH = 172;
  sprite(c, `callslate|${PW}`, 12, 0, PW + 16, PH + 16, 8, 0, (cc, x, y) => {
    cc.save();
    cc.translate(x - 0, y + 0);
    cc.shadowColor = 'rgba(0,0,0,0.5)';
    cc.shadowBlur = 8 * env.sc; // shadows ignore the transform: blur and offset are device pixels
    cc.shadowOffsetY = 4 * env.sc;
    cc.fillStyle = '#5a3718';
    cc.fillRect(0, 0, PW, PH);
    cc.shadowColor = 'transparent';
    slateFill(cc, 9, 9, PW - 18, PH - 18, 99);
    const lip = cc.createLinearGradient(0, 9, 0, 22);
    lip.addColorStop(0, 'rgba(0,0,0,0.55)');
    lip.addColorStop(1, 'rgba(0,0,0,0)');
    cc.fillStyle = lip;
    cc.fillRect(9, 9, PW - 18, 13);
    woodFrame(cc, PW, PH, 9, 31);
    cc.restore();
  });
  // everything on the slate lives in a 376 x 172 box at (12, 0)
  const decoLeft = kind === 'closed' || kind === 'bull' || kind === 'bounce';
  const areaX = decoLeft ? 12 + 112 : 12 + 20;
  const areaW = decoLeft ? PW - 112 - 24 : PW - 40;
  const lines = callLines(text || DEFAULT_TEXT[kind] || '');
  const fit = callFit(lines, areaW, PH - 52, kind === '180' ? 80 : 68);
  const cx = areaX + areaW / 2;
  const cy = PH / 2 - (kind === '180' || kind === 'win' || kind === 'leg' ? 10 : 0);
  const tProg = seg(t, 120, 120 + 260 + lines.join('').length * 85);
  let done = 0;
  const total = lines.reduce((a, l) => a + l.length, 0) || 1;
  lines.forEach((l, i) => {
    const W = strUnits(l) * fit.hh;
    const p = clamp(tProg * total - done, 0, l.length) / l.length;
    done += l.length;
    chalkPut(c, l, cx - W / 2, cy + fit.ys[i], fit.hh, rgb, 1, seed + i * 17, p);
  });
  const textBottom = cy + fit.ys[lines.length - 1] + fit.hh * 0.62;
  const lw = clamp(fit.hh * 0.06, 1.6, 6);
  const tEnd = 120 + 260 + lines.join('').length * 85;
  const widest = Math.max(...lines.map((l) => strUnits(l) * fit.hh));
  const under = (k, y, p, wScale) => {
    const w0 = widest * wScale;
    const P = [cx - w0 / 2, y + jit(seed + k) * 2, cx - w0 * 0.1, y + 2 + jit(seed + k + 1) * 2, cx + w0 / 2, y - 1 + jit(seed + k + 2) * 2];
    chalkLines(c, `ul|${k}|${Math.round(w0)}`, [P.map((v, i) => (i % 2 ? v - y : v - cx))], cx, y, -w0, -8, w0 * 2, 16, lw, rgb, 0.95, seed + k, p);
  };
  c.save();
  c.translate(0, 0);
  if (kind === 'bust') {
    const p = seg(t, tEnd, tEnd + 260);
    const W = widest;
    const P = [cx - W * 0.56, cy + fit.hh * 0.18, cx + W * 0.56, cy - fit.hh * 0.14];
    chalkLines(c, `bs|${Math.round(W)}`, [P.map((v, i) => (i % 2 ? v - cy : v - cx))], cx, cy, -W, -fit.hh, W * 2, fit.hh * 2, lw * 1.5, CHALK.r, 0.95, seed + 5, p);
  } else if (kind === '180' || kind === 'win') {
    under(1, textBottom + 4, seg(t, tEnd, tEnd + 240), 1.04);
    under(2, textBottom + 14, seg(t, tEnd + 200, tEnd + 440), 0.94);
  } else if (kind === 'leg' || kind === 'ton' || kind === 'tie') {
    under(1, textBottom + 6, seg(t, tEnd, tEnd + 260), 1.0);
  }
  // stars
  const stars = kind === '180' ? 5 : kind === 'win' ? 3 : kind === 'leg' ? 2 : 0;
  const spots = [[50, 40, 15], [350, 38, 16], [48, 134, 10], [352, 134, 12], [200, 24, 8]];
  for (let i = 0; i < stars; i++) {
    const [sx, sy, sr] = spots[i];
    const p = seg(t, tEnd + 300 + i * 110, tEnd + 520 + i * 110);
    if (p <= 0) continue;
    const pulse = 1;
    const P = starRun(sx, sy + 8, sr * pulse, i * 0.4);
    chalkLines(c, `star|${i}|${Math.round(sr)}`, [P.map((v, k) => v - (k % 2 ? sy + 8 : sx))], sx, sy + 8, -sr * 1.3, -sr * 1.3, sr * 2.6, sr * 2.6, lw, CHALK.y, 0.95, seed + i * 3, p);
  }
  // the pictures to the left: a cross in its circle, a target, a bounce
  const px = 12 + 58;
  const py = PH / 2;
  const dp = seg(t, 220, 700);
  if (kind === 'closed') {
    const r = 34;
    const S = [
      [px - r * 0.62, py + r * 0.68, px + r * 0.66, py - r * 0.7],
      [px - r * 0.64, py - r * 0.66, px + r * 0.62, py + r * 0.7],
      arc(px, py, r, r, -60, -420, 24),
    ];
    chalkStrokes(c, S, lw * 1.2, CHALK.y, 1, seed + 9, dp);
  } else if (kind === 'bull') {
    const S = [arc(px, py, 38, 38, -90, -450, 26), arc(px, py, 24, 24, -90, -450, 20), arc(px, py, 10, 10, -90, -450, 12)];
    chalkStrokes(c, S, lw * 1.1, CHALK.y, 1, seed + 13, dp);
    const ar = seg(t, 520, 760);
    chalkStrokes(c, [[px + 52, py - 44, px + 6, py - 4], [px + 6, py - 4, px + 20, py - 6], [px + 6, py - 4, px + 8, py - 18]], lw, CHALK.w, 1, seed + 21, ar);
  } else if (kind === 'bounce') {
    const S = [cat([px - 40, py + 34], arc(px - 40 + 40, py + 34, 40, 62, 180, 330, 12))];
    chalkStrokes(c, S, lw * 1.1, CHALK.w, 1, seed + 8, dp);
    const hx = px + 40 * Math.cos(330 * D2R);
    const hy = py + 34 + 62 * Math.sin(330 * D2R);
    chalkStrokes(c, [[hx - 3, hy + 14, hx + 2, hy, hx + 16, hy + 8]], lw * 1.1, CHALK.w, 1, seed + 14, seg(t, 600, 800));
  }
  c.restore();
  c.restore();
}

// ---- look 1: the lamp-and-LED panel

const DOT = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'], B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'], D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'], F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.####'], H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['.###.', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'], J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'], L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'], N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'], P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'], R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'], T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'], V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '#...#'], X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'], Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  '0': ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'], '1': ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  '2': ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'], '3': ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  '4': ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'], '5': ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  '6': ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'], '7': ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  '8': ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'], '9': ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  '!': ['..#..', '..#..', '..#..', '..#..', '..#..', '.....', '..#..'], '-': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'],
  '.': ['.....', '.....', '.....', '.....', '.....', '.##..', '.##..'],
};

/** Dot-matrix text; `vis(i, col)` says how much of each character shows. Returns nothing. */
function dotText(c, s, cx, cy, pitch, col, k, revealCols, flashOff) {
  const cw = 6 * pitch;
  const W = s.length * cw - pitch;
  const x0 = cx - W / 2;
  const y0 = cy - 3.5 * pitch;
  const dr = pitch * 0.4;
  const cells = [];
  let colIdx = 0;
  for (let i = 0; i < s.length; i++) {
    const gl = DOT[s[i]];
    for (let col2 = 0; col2 < 5; col2++, colIdx++) {
      for (let r = 0; r < 7; r++) {
        const on = !!gl && gl[r][col2] === '#' && colIdx < revealCols && !flashOff;
        cells.push(x0 + i * cw + (col2 + 0.5) * pitch, y0 + (r + 0.5) * pitch, on ? 1 : 0);
      }
    }
    colIdx++;
  }
  const dots = (wantOn) => {
    c.beginPath();
    for (let i = 0; i < cells.length; i += 3) {
      if (cells[i + 2] !== wantOn) continue;
      c.moveTo(cells[i] + dr, cells[i + 1]);
      c.arc(cells[i], cells[i + 1], dr, 0, TAU);
    }
  };
  dots(0);
  c.fillStyle = 'rgba(110,14,8,0.28)';
  c.fill();
  dots(1);
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.lineWidth = pitch * 0.9;
  c.strokeStyle = rgba(col, 0.16 * k);
  c.stroke();
  c.restore();
  c.fillStyle = rgba(col, 0.98 * k);
  c.fill();
}

function callLed(c, kind, text, t) {
  const mood = moodOf(kind);
  const col = kind === 'bust' ? LED.r : mood === 'good' ? LED.y : kind === 'tie' ? LED.y : LED.r;
  const out = seg(t, CALL_MS - 220, CALL_MS);
  const inK = easeOut(seg(t, 0, 140));
  c.save();
  c.globalAlpha = inK * (1 - out);
  // the bezel and the smoked glass
  const bg = c.createLinearGradient(0, 0, 0, 200);
  bg.addColorStop(0, '#2a2b2e');
  bg.addColorStop(1, '#0f1011');
  c.fillStyle = bg;
  c.beginPath(); rrect(c, 6, 10, 388, 180, 12); c.fill();
  c.lineWidth = 1.5;
  c.strokeStyle = 'rgba(160,162,170,0.4)';
  c.beginPath(); c.moveTo(8, 186); c.lineTo(8, 22); c.quadraticCurveTo(8, 12, 20, 12); c.lineTo(380, 12); c.stroke();
  const gw = c.createLinearGradient(0, 38, 0, 162);
  gw.addColorStop(0, '#0b0e0f');
  gw.addColorStop(1, '#050606');
  c.fillStyle = gw;
  c.beginPath(); rrect(c, 28, 38, 344, 124, 8); c.fill();
  c.lineWidth = 1.2;
  c.strokeStyle = 'rgba(0,0,0,0.9)';
  c.stroke();
  // chasing lamps round the glass
  const lamps = [];
  for (let i = 0; i < 18; i++) lamps.push([36 + (i * 328) / 17, 25]);
  for (let i = 0; i < 18; i++) lamps.push([364 - (i * 328) / 17, 175]);
  for (let i = 1; i < 4; i++) lamps.push([16, 25 + (i * 150) / 4], [384, 25 + (i * 150) / 4]);
  const beat = Math.floor(t / (kind === 'bust' ? 110 : 85));
  lamps.forEach(([lx, ly], i) => {
    let on;
    if (kind === 'bust') on = beat % 2 === 0;
    else if (kind === '180' || kind === 'win') on = (i + beat) % 3 !== 0 || t > 1500 && beat % 4 < 2;
    else on = (i + beat) % 4 === 0;
    ledLamp(c, lx, ly, 4, on, kind === 'bust' ? LED.r : kind === 'closed' ? LED.g : LED.y, 1);
  });
  // text
  c.save();
  c.beginPath(); rrect(c, 28, 38, 344, 124, 8); c.clip();
  const lines = callLines(text || DEFAULT_TEXT[kind] || '');
  const longest = Math.max(...lines.map((l) => l.length));
  const pitch = Math.min(lines.length === 1 ? 14 : 7, (kind === 'bull' ? 280 : 322) / (longest * 6 - 1), 112 / (lines.length === 1 ? 7 : 15.5));
  const reveal = kind === 'leg' ? 99 : Math.floor(seg(t, 80, 80 + 80 + longest * 40) * longest * 6);
  let flashOff = false;
  let kk = 1;
  let yoff = 0;
  let xoff = 0;
  if (kind === 'bust') flashOff = t > 500 && Math.floor(t / 130) % 2 === 1;
  if (kind === '180') kk = 0.75 + 0.25 * (Math.floor(t / 100) % 2);
  if (kind === 'win') flashOff = t > 700 && Math.floor(t / 180) % 4 === 3;
  if (kind === 'bounce') yoff = -Math.abs(Math.sin(t * 0.012)) * 22 * Math.exp(-t / 650);
  if (kind === 'leg') xoff = (1 - easeOut(seg(t, 60, 760))) * 360;
  if (kind === 'tie') kk = Math.floor(t / 220) % 2 ? 0.6 : 1;
  const rowGap = pitch * 9;
  lines.forEach((l, i) => {
    const colRow = kind === '180' && Math.floor(t / 100) % 2 ? LED.r : col;
    dotText(c, l, 200 + xoff, 100 + yoff + (i - (lines.length - 1) / 2) * rowGap, pitch, colRow, kk, reveal, flashOff);
  });
  c.restore();
  if (kind === 'bull') {
    // concentric lamps pulse out from the centre of each side
    const ph = Math.floor(t / 110) % 4;
    for (const bx of [44, 356]) for (let r = 0; r < 3; r++) ledLamp(c, bx, 100, 4 + r * 0, ph === r, LED.y, 1);
  }
  // glare
  const gl = c.createLinearGradient(28, 38, 200, 162);
  gl.addColorStop(0, 'rgba(255,255,255,0.08)');
  gl.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = gl;
  c.beginPath(); c.moveTo(28, 38); c.lineTo(250, 38); c.lineTo(160, 162); c.lineTo(28, 162); c.closePath(); c.fill();
  c.restore();
}

// ---- look 2: a neon sign

function callNeon(c, kind, text, t) {
  const mood = moodOf(kind);
  const base = kind === 'bust' ? NEON.r : kind === 'tie' ? NEON.y : mood === 'good' ? (kind === 'bull' ? NEON.y : NEON.a) : NEON.r;
  const alt = kind === '180' || kind === 'win' ? NEON.b : base;
  const out = seg(t, CALL_MS - 240, CALL_MS);
  c.save();
  c.globalAlpha = (1 - out) * easeOut(seg(t, 0, 80));
  const bg = c.createLinearGradient(0, 0, 0, 200);
  bg.addColorStop(0, '#08071c');
  bg.addColorStop(1, '#030309');
  c.fillStyle = bg;
  c.beginPath(); rrect(c, 8, 10, 384, 180, 12); c.fill();
  c.lineWidth = 1;
  c.strokeStyle = 'rgba(120,130,255,0.18)';
  c.stroke();
  // the sign's frame tubes switch on first
  const fr = flicker(t - 30, 5);
  neonStrokes(c, [rrectRun(20, 22, 360, 156, 12)], 2, kind === 'bust' ? NEON.r : [60, 90, 255], 0.9 * fr);
  const lines = callLines(text || DEFAULT_TEXT[kind] || '');
  const fit = callFit(lines, kind === 'closed' || kind === 'bull' ? 226 : 312, 118, kind === '180' ? 84 : 66);
  const seed = strHash(kind) & 0xffff;
  lines.forEach((l, li) => {
    const W = strUnits(l) * fit.hh;
    const left = 200 - W / 2;
    const yc = 100 + fit.ys[li];
    // letter by letter: each tube catches in turn, then they all hold
    const strokesOf = (i) => {
      const owner = [];
      const all = buildStrokes(l, left, yc, fit.hh, 0, 0, 0.06, owner);
      return all.filter((_, k) => owner[k] === i);
    };
    for (let i = 0; i < l.length; i++) {
      if (!GL[l[i]]) continue;
      let a = flicker(t - 160 - i * 70 - li * 200, seed + i * 5 + li * 31);
      if (kind === 'bust' && t > 900) a *= hash(Math.floor(t / 55) + i * 13) < 0.1 ? 0.15 : 1;
      let col = base;
      if (kind === '180' || kind === 'win') col = (Math.floor(t / 140) + i) % 2 ? alt : base;
      const lw = clamp(fit.hh * 0.062, 1.2, 8);
      neonStrokes(c, strokesOf(i), lw, col, a);
    }
  });
  const tOn = 160 + 70 * Math.max(...lines.map((l) => l.length)) + 360;
  if (kind === '180') {
    // two underline tubes and a burst of rays
    const bottom = 100 + fit.ys[0] + fit.hh * 0.66;
    const p1 = seg(t, tOn - 200, tOn + 120);
    const p2 = seg(t, tOn - 100, tOn + 220);
    const u = (y, p, w0) => [200 - (w0 / 2) * p, y, 200 + (w0 / 2) * p, y];
    neonStrokes(c, [u(bottom + 8, p1, 270)], 2.2, NEON.b, 1);
    neonStrokes(c, [u(bottom + 18, p2, 220)], 2.2, NEON.a, 1);
    const rays = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU;
      const r0 = 1 + Math.sin(t * 0.01 + i) * 0.02;
      rays.push([200 + Math.cos(a) * 128 * r0, 98 + Math.sin(a) * 62 * r0, 200 + Math.cos(a) * 146 * r0, 98 + Math.sin(a) * 70 * r0]);
    }
    neonStrokes(c, rays, 1.6, NEON.y, seg(t, tOn - 100, tOn + 200));
  } else if (kind === 'win' || kind === 'leg') {
    const bottom = 100 + fit.ys[lines.length - 1] + fit.hh * 0.66;
    const p = seg(t, tOn - 200, tOn + 160);
    neonStrokes(c, [[200 - 120 * p, bottom + 8, 200 + 120 * p, bottom + 8]], 2, NEON.y, 1);
  } else if (kind === 'closed') {
    neonStrokes(c, [arc(60, 100, 26, 26, -60, -420, 22), [44, 118, 76, 82], [44, 82, 76, 118]], 2.2, NEON.g, flicker(t - 300, 3));
  } else if (kind === 'bull') {
    const f = flicker(t - 300, 9);
    neonStrokes(c, [arc(50, 100, 24, 24, -90, -450, 24), arc(50, 100, 13, 13, -90, -450, 18)], 2.2, NEON.y, f);
    neonStrokes(c, [arc(350, 100, 24, 24, -90, -450, 24), arc(350, 100, 13, 13, -90, -450, 18)], 2.2, NEON.y, f);
  } else if (kind === 'bust') {
    const p = seg(t, tOn, tOn + 160);
    neonStrokes(c, [[70, 150, 70 + 260 * p, 56]], 2.4, NEON.r, 1);
  }
  c.restore();
}

// ------------------------------------------------------------------ the scorer

/**
 * @returns {{ draw: Function, drawCall: Function, dispose: Function, debug: boolean }}
 */
export function createScorer() {
  const mem = new Map();
  const sprites = new Map();
  sprites.px = 0;
  /**
   * per look: the cached frame, slate or glass (base), what goes over the writing (over) and, once
   * the numbers have been still for a moment, the whole finished scoreboard (frame, for the model
   * whose JSON is `sig`), so a board at rest costs a single picture.
   */
  let layers = [null, null, null];

  function freeLayer(L) {
    if (!L) return;
    dropCanvas(L.base);
    dropCanvas(L.over);
    dropCanvas(L.frame);
    L.base = L.over = L.frame = null;
    L.sig = null;
  }

  function layer(ctx, look, w, h) {
    const sc = ctxScale(ctx);
    let L = layers[look];
    if (L && L.w === w && L.h === h && L.sc === sc) return L;
    freeLayer(L);
    const R = RENDERERS[look];
    L = { w, h, sc, base: null, over: null, frame: null, sig: null, inset: R.insetOf(w, h) };
    const b = makeCanvas(w * sc, h * sc);
    const o = R.hasOver === false ? null : makeCanvas(w * sc, h * sc);
    const bc = b && b.getContext('2d');
    const oc = o && o.getContext('2d');
    if (bc && (oc || !o)) {
      bc.scale(sc, sc);
      R.base(bc, w, h);
      L.base = b;
      if (oc) {
        oc.scale(sc, sc);
        R.over(oc, w, h);
        L.over = o;
      }
    } else {
      dropCanvas(b);
      dropCanvas(o);
    }
    layers[look] = L;
    return L;
  }

  /**
   * Paint the finished scoreboard into the layer's own canvas. True when it is still (nothing was
   * animating), so the picture can stand for every following frame with the same model.
   */
  function bakeFrame(L, R, m, sig) {
    if (!L.frame && L.w * L.h * L.sc * L.sc <= SPRITE_MAX_PX) L.frame = makeCanvas(L.w * L.sc, L.h * L.sc);
    const fc = L.frame && L.frame.getContext('2d');
    if (!fc) {
      dropCanvas(L.frame);
      L.frame = null;
      return false;
    }
    fc.setTransform(1, 0, 0, 1, 0, 0);
    fc.clearRect(0, 0, L.frame.width, L.frame.height);
    fc.scale(L.sc, L.sc);
    const tm = env.tm;
    env.tm = snapTM(fc);
    env.anim = false;
    fc.save();
    try {
      fc.drawImage(L.base, 0, 0, L.w, L.h);
      LAYOUTS[m.game](R, fc, L.inset, m);
      if (L.over) fc.drawImage(L.over, 0, 0, L.w, L.h);
      else R.over(fc, L.w, L.h);
    } finally {
      fc.restore();
      env.tm = tm;
    }
    L.sig = env.anim ? null : sig;
    return !env.anim;
  }

  const api = {
    debug: false,

    draw(ctx, rect, model) {
      if (!ctx || !rect || !model) return;
      const w = fin(rect.w, 0);
      const h = fin(rect.h, 0);
      if (!(w > 20 && h > 20)) return;
      ctx.save();
      try {
        const m = read(model);
        env.now = fin(model.nowMs, 0);
        env.changedAt = fin(model.changedAt, -1e9);
        env.mem = mem;
        env.sprites = sprites;
        env.sc = ctxScale(ctx);
        env.look = m.look;
        const R = RENDERERS[m.look];
        const L = layer(ctx, m.look, w, h);
        ctx.translate(fin(rect.x, 0), fin(rect.y, 0));
        env.tm = snapTM(ctx);
        // still for a while: the whole board is one picture, painted again only when the numbers change
        if (L.base && env.now - env.changedAt >= ANIM_MS) {
          let sig = null;
          try {
            sig = JSON.stringify(m);
          } catch (e) {
            sig = null;
          }
          if (sig !== null) {
            if (L.sig === sig && L.frame) {
              blit(ctx, L.frame, w, h);
              return;
            }
            if (bakeFrame(L, R, m, sig)) {
              blit(ctx, L.frame, w, h);
              return;
            }
          }
        }
        ctx.beginPath();
        ctx.rect(0, 0, w, h);
        ctx.clip();
        if (L.base) blit(ctx, L.base, w, h);
        else R.base(ctx, w, h);
        LAYOUTS[m.game](R, ctx, L.inset, m);
        if (L.over) blit(ctx, L.over, w, h);
        else R.over(ctx, w, h);
      } catch (e) {
        if (api.debug) throw e;
      } finally {
        ctx.restore();
      }
    },

    drawCall(ctx, rect, call) {
      if (!ctx || !rect || !call) return;
      const t = fin(call.t, -1);
      if (!(t >= 0 && t < CALL_MS)) return;
      const w = fin(rect.w, 0);
      const h = fin(rect.h, 0);
      if (!(w > 20 && h > 10)) return;
      ctx.save();
      try {
        const kind = str(call.kind);
        const text = str(call.text) || DEFAULT_TEXT[kind] || '';
        const look = clamp((call.look | 0) || 0, 0, LOOK_N - 1);
        env.now = fin(call.nowMs, 0);
        env.changedAt = -1e9;
        env.mem = mem;
        env.sprites = sprites;
        env.look = look;
        const k = Math.min(w / 400, h / 200);
        ctx.translate(fin(rect.x, 0) + w / 2, fin(rect.y, 0) + h / 2);
        ctx.scale(k, k);
        ctx.translate(-200, -100);
        env.sc = ctxScale(ctx);
        env.tm = null; // the calls swing and shake: no snapping to the pixel grid
        ctx.beginPath();
        ctx.rect(0, 0, 400, 200);
        ctx.clip();
        if (look === 0) callChalk(ctx, kind, text, t);
        else if (look === 1) callLed(ctx, kind, text, t);
        else callNeon(ctx, kind, text, t);
      } catch (e) {
        if (api.debug) throw e;
      } finally {
        ctx.restore();
      }
    },

    dispose() {
      mem.clear();
      clearStore(sprites);
      for (const L of layers) freeLayer(L);
      layers = [null, null, null];
      if (env.sprites === sprites) env.sprites = null;
      if (env.mem === mem) env.mem = null;
    },
  };
  return api;
}
