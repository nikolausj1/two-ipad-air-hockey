// Darts view. Draws in lane coordinates; the caller has already applied the lane transform.
// See docs/rec-room/CONTRACT-darts.md section 7.
//
// What is cached and what is live:
//  - The far screen's room (wall, cabinet or machine face, the board with its beds, wires, numerals,
//    wear and lighting, the shelf or tray at its foot) is painted once per geometry, look and pixel
//    scale into bands under 4096 device px and blitted with one drawImage each. The scoreboard's
//    frame is a second small layer drawn over what the scorer draws (so its edges stay tidy and its
//    inner shadow falls on the slate).
//  - The thrower's screen (floor, oche, mat, holder, chip plates) is another baked layer; the mat's
//    markings (a ghost of the board, or a line and an arrow) are three small bitmaps, one blitted.
//  - Live, per frame: the darts (each through dartart.js, with its shadow), the aim ring, the score
//    label, the mat's soft pulse, the cabinet doors during the intro, a few fills.
//  - Anything that moves is a function of the model's `t` or `nowMs`, never of a clock of its own.

import { NUMBERS } from './board.js';
import { LOOK } from './theme.js';
import { createDartArt } from './dartart.js';
import { createScorer as createRealScorer } from './scorer.js';
import { SETS } from './tuning.js';
import { INTRO_MS, LABEL_MS } from './cycle.js';
import { createFirstPerson } from './view-fp.js';

const TAU = Math.PI * 2;
const SEAM_INK = '#1a0f08'; // the shuffleboard's ink, so every game's seam target matches
const MAX_BAND_PX = 3400; // tallest band canvas, device px (iPad Safari: no side over 4096)
const BAND_OVERLAP = 2; // world px shared by neighbouring bands, so no join shows at any rotation
const SCALES = [0.5, 0.75, 1, 1.5, 2, 2.5, 3];
const MAX_SIDE_PX = 4096; // no baked canvas may be longer than this on a side (iPad Safari)
const RETRY_MS = 1000; // after a bake failed (no 2d context: memory is tight), try again no sooner than this
const BACKDROP_K = 0.5; // the room beyond the table is soft and dark: baked at half size, drawn stretched
const CALL_ASPECT = 0.5; // a call panel is 400 wide by 200 high in the scorer's own units
const A0 = -Math.PI / 2; // canvas angle of the 20's centre (the top of the board)
const WEDGE = TAU / 20;

// ---------------------------------------------------------------- helpers

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
const ease = (t) => {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
};
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

function hex(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgba(c, a) {
  return `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;
}
function hexa(h, a) {
  return rgba(hex(h), a);
}
function mixc(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}
function css(c) {
  return `rgb(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])})`;
}
function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}
function rng(seed) {
  let t = (seed >>> 0) + 0x6d2b79f5;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
/** A normal draw (sum of three uniforms: close enough for wear). */
function gauss(r) {
  return (r() + r() + r() - 1.5) * 1.1547;
}
function lin(c, x0, y0, x1, y1, stops) {
  const gr = c.createLinearGradient(x0, y0, x1, y1);
  for (const [t, col] of stops) gr.addColorStop(t, col);
  return gr;
}
function rad(c, x0, y0, r0, x1, y1, r1, stops) {
  const gr = c.createRadialGradient(x0, y0, Math.max(0, r0), x1, y1, Math.max(0.01, r1));
  for (const [t, col] of stops) gr.addColorStop(t, col);
  return gr;
}
function roundRectPath(c, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  c.beginPath();
  c.moveTo(x + rr, y);
  c.lineTo(x + w - rr, y);
  c.arcTo(x + w, y, x + w, y + rr, rr);
  c.lineTo(x + w, y + h - rr);
  c.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  c.lineTo(x + rr, y + h);
  c.arcTo(x, y + h, x, y + h - rr, rr);
  c.lineTo(x, y + rr);
  c.arcTo(x, y, x + rr, y, rr);
  c.closePath();
}
function dropCanvas(cv) {
  if (cv) {
    cv.width = 1;
    cv.height = 1;
  }
}
/** The 2d context of a baked canvas, or null when the browser will not give one (memory tight). */
function ctx2d(cv) {
  try {
    return cv.getContext('2d') || null;
  } catch (e) {
    return null;
  }
}

// ---------------------------------------------------------------- noise

function hash3(ix, iy, iz) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(iz, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function noise3(x, y, z) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  let fx = x - ix;
  let fy = y - iy;
  let fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  fz = fz * fz * (3 - 2 * fz);
  const a = lerp(lerp(hash3(ix, iy, iz), hash3(ix + 1, iy, iz), fx), lerp(hash3(ix, iy + 1, iz), hash3(ix + 1, iy + 1, iz), fx), fy);
  const b = lerp(lerp(hash3(ix, iy, iz + 1), hash3(ix + 1, iy, iz + 1), fx), lerp(hash3(ix, iy + 1, iz + 1), hash3(ix + 1, iy + 1, iz + 1), fx), fy);
  return lerp(a, b, fz);
}
function fbm3(x, y, z, oct) {
  let s = 0;
  let a = 0.5;
  let f = 1;
  let n = 0;
  for (let i = 0; i < oct; i++) {
    s += a * noise3(x * f, y * f, z * f);
    n += a;
    a *= 0.5;
    f *= 2.03;
  }
  return s / n;
}
/** Value noise that repeats every `p` cells in both axes (for seamless tiles). */
function tnoise(x, y, p, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx0 = x - ix;
  const fy0 = y - iy;
  const fx = fx0 * fx0 * (3 - 2 * fx0);
  const fy = fy0 * fy0 * (3 - 2 * fy0);
  const m = (v) => ((v % p) + p) % p;
  const h = (a, b) => hash3(m(a), m(b), seed);
  return lerp(lerp(h(ix, iy), h(ix + 1, iy), fx), lerp(h(ix, iy + 1), h(ix + 1, iy + 1), fx), fy);
}

// ---------------------------------------------------------------- tiles (baked once per look, any scale)

const GRAIN_W = 128; // texels across: 64 world px at two texels per px
const GRAIN_H = 512; // texels along the grain: 256 world px, periodic

/**
 * A tile of wood grain, the grain running down the canvas, periodic along y. Two texels to a world
 * pixel. `o`: ring (contrast of the growth rings), fibre (fine streaks), freq (ring spacing),
 * pore (darker pores), knot (0 none).
 */
function bakeGrain(pal, o, seed) {
  const cv = makeCanvas(GRAIN_W, GRAIN_H);
  const cx = ctx2d(cv);
  if (!cx) return null;
  const img = cx.createImageData(GRAIN_W, GRAIN_H);
  const d = img.data;
  const cb = hex(pal.base);
  const cd = hex(pal.dark);
  const cl = hex(pal.light);
  const R = 0.5;
  for (let y = 0; y < GRAIN_H; y++) {
    const ang = (y / GRAIN_H) * TAU;
    const sy = Math.cos(ang) * R;
    const sz = Math.sin(ang) * R;
    for (let x = 0; x < GRAIN_W; x++) {
      const u = x / 2;
      const warp = fbm3(u * 0.07 + seed, sy, sz, 3);
      const ring = 0.5 + 0.5 * Math.sin(u * (o.freq || 1.6) + warp * 8.5);
      const fibre = fbm3(u * 0.9 + 5, sy * 3.4, sz * 3.4, 2);
      const pore = noise3(u * 2.1 + 9, sy * 13, sz * 13);
      let s = 0.5 + (ring - 0.5) * o.ring * 0.75 + (fibre - 0.5) * o.fibre * 1.1;
      if (o.knot > 0) {
        const kx = u - 22;
        const ky = (y / 2 - 90) * 0.4;
        const kd = Math.sqrt(kx * kx + ky * ky);
        if (kd < 6.5) s -= o.knot * (0.5 + 0.5 * Math.sin(kd * 2.6)) * (1 - kd / 6.5) * 1.3;
      }
      s = clamp(s, 0, 1);
      let col = s < 0.5 ? mixc(cd, cb, s * 2) : mixc(cb, cl, (s - 0.5) * 2);
      if (pore > 0.8 && o.pore !== 0) {
        const k = 1 - 0.18 * ((pore - 0.8) / 0.2) * (o.pore || 1);
        col = [col[0] * k, col[1] * k, col[2] * k];
      }
      const p = (y * GRAIN_W + x) * 4;
      d[p] = col[0];
      d[p + 1] = col[1];
      d[p + 2] = col[2];
      d[p + 3] = 255;
    }
  }
  cx.putImageData(img, 0, 0);
  return cv;
}

/**
 * A tile of fine speckle with transparent gaps: light and dark flecks, clumped a little. Repeats
 * seamlessly. `dark` and `light` are the strongest alphas.
 */
function bakeSpeckle(size, seed, dark, light, grainK) {
  const cv = makeCanvas(size, size);
  const cx = ctx2d(cv);
  if (!cx) return null;
  const img = cx.createImageData(size, size);
  const d = img.data;
  const p1 = Math.max(2, Math.round(size / 5));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const big = tnoise((x / size) * p1, (y / size) * p1, p1, seed);
      const h = hash3(x, y, seed + 31);
      const g2 = hash3(x >> 1, y >> 1, seed + 77);
      const v = h * 0.5 + g2 * 0.3 + big * 0.2 * (grainK || 1);
      const o = (y * size + x) * 4;
      if (v < 0.43) {
        d[o] = 0;
        d[o + 1] = 0;
        d[o + 2] = 0;
        d[o + 3] = Math.round(255 * dark * Math.min(1, (0.43 - v) / 0.18));
      } else if (v > 0.57) {
        d[o] = 255;
        d[o + 1] = 252;
        d[o + 2] = 240;
        d[o + 3] = Math.round(255 * light * Math.min(1, (v - 0.57) / 0.18));
      }
    }
  }
  cx.putImageData(img, 0, 0);
  return cv;
}

/** Draw `fn(ox, oy)` at the tile's offsets that matter, so a shape near an edge wraps round. */
function wrapDraw(T, x, y, r, fn) {
  const xs = [0];
  const ys = [0];
  if (x < r) xs.push(T);
  if (x > T - r) xs.push(-T);
  if (y < r) ys.push(T);
  if (y > T - r) ys.push(-T);
  for (const ox of xs) for (const oy of ys) fn(ox, oy);
}

/**
 * Patterned carpet of the arcade era: a dark ground strewn with squiggles, triangles and rings in a
 * few colours, a little pile noise. A seamless tile, 192 world px, two texels to a px.
 */
function bakeCarpet(pal, seed) {
  const T = 192;
  const k = 2;
  const cv = makeCanvas(T * k, T * k);
  const c = ctx2d(cv);
  if (!c) return null;
  c.scale(k, k);
  c.fillStyle = pal.base;
  c.fillRect(0, 0, T, T);
  const r = rng(seed);
  const cols = [pal.a, pal.b, pal.c, pal.d];
  for (let i = 0; i < 34; i++) {
    const x = r() * T;
    const y = r() * T;
    const col = cols[Math.floor(r() * cols.length)];
    const s = 7 + r() * 11;
    const kind = Math.floor(r() * 4);
    const rot = r() * TAU;
    wrapDraw(T, x, y, s * 1.6, (ox, oy) => {
      c.save();
      c.translate(x + ox, y + oy);
      c.rotate(rot);
      c.strokeStyle = col;
      c.fillStyle = col;
      c.lineWidth = 3.2;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.globalAlpha = 0.78;
      c.beginPath();
      if (kind === 0) {
        c.moveTo(0, -s);
        c.lineTo(s * 0.9, s * 0.7);
        c.lineTo(-s * 0.9, s * 0.7);
        c.closePath();
        c.fill();
      } else if (kind === 1) {
        c.arc(0, 0, s * 0.6, 0, TAU);
        c.stroke();
      } else if (kind === 2) {
        c.moveTo(-s, 0);
        c.quadraticCurveTo(-s * 0.5, -s * 0.9, 0, 0);
        c.quadraticCurveTo(s * 0.5, s * 0.9, s, 0);
        c.stroke();
      } else {
        c.rect(-s * 0.35, -s * 0.35, s * 0.7, s * 0.7);
        c.fill();
      }
      c.restore();
    });
  }
  // pile: short light and dark strokes
  for (let i = 0; i < 2600; i++) {
    const x = r() * T;
    const y = r() * T;
    c.fillStyle = r() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.16)';
    c.fillRect(x, y, 0.9, 1.5);
  }
  return cv;
}

// ---------------------------------------------------------------- the view

/**
 * @param {{geo: object, tuning: object, scorer?: object, art?: object}} opts
 *   `scorer` and `art` may be given (tests); a view that makes its own disposes them.
 */
export function createView(opts) {
  let g = opts.geo;
  let tn = opts.tuning || {};
  const givenScorer = opts.scorer || null;
  const givenArt = opts.art || null;
  const scorer = givenScorer || createRealScorer();
  const art = givenArt || createDartArt();
  let look = clamp(Math.round(num(tn.look, 0)), 0, 2);
  let th = LOOK[look];
  let sig = '';

  // caches (dropped by setGeo, dispose)
  let bs = 0; // bake scale, device px per world px
  let tiles = null; // grain, speckle and carpet tiles of this look
  let far = null; // the far screen's room, in bands
  let over = null; // the scoreboard's frame, drawn over what the scorer draws
  let near = null; // the thrower's screen, in bands
  let nearFp = null; // the same screen in first person (style 1), in bands; made only when that style is on
  let fpOn = false; // style 1: the thrower's screen is a perspective picture (view-fp.js)
  let ghosts = null; // the mat's three markings: { aim, flick }
  let doors = null; // the cabinet's two doors (look 0): { l, r }, baked when the intro first needs them
  let backdrop = null;
  let builds = 0;
  let lastBuildMs = 0;
  let cosmic = null; // look 2's sky and effects (cosmic.js), fetched when the look is first Cosmic
  let cosmicAsked = false;
  let gone = false; // disposed: a late answer to that fetch is dropped
  let skyOn = false; // the sky is under the table: the far wall and the first-person floor are baked open
  let retryAt = 0; // a bake that found no 2d context waits until this time before the next try
  let introSeen = false; // an intro has been drawn: warm() no longer bakes the doors ahead
  let saveDepth = 0; // ctx.save() calls the view has made and not yet undone (draw unwinds them on a throw)
  const sv = (c) => {
    c.save();
    saveDepth++;
  };
  const rs = (c) => {
    c.restore();
    saveDepth--;
  };
  const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const canBake = () => retryAt === 0 || clock() >= retryAt;
  const failBake = () => {
    retryAt = clock() + RETRY_MS;
  };

  /** True inside the watcher's score strip (130 x 150, centred on hudFar) grown by `m`: detail stays out of it. */
  const inFarHud = (x, y, m) => Math.abs(x - g.hudFar.x) < 65 + m && Math.abs(y - g.hudFar.y) < 75 + m;
  /** The same for the thrower's strip (300 x 70). */
  const inNearHud = (x, y, m) => Math.abs(x - g.hudNear.x) < 150 + m && Math.abs(y - g.hudNear.y) < 35 + m;

  const pose = { x: 0, y: 0, len: 1, yaw: 0, pitch: 0, roll: 0, alpha: 1 };
  const style = { look: 0, set: 1 };

  function setup(geo, tuning) {
    g = geo;
    tn = tuning || tn;
    look = clamp(Math.round(num(tn.look, 0)), 0, 2);
    th = LOOK[look];
    style.look = look;
  }
  setup(g, tn);

  function signature() {
    const t = tn;
    return [g.W, g.H, g.G, g.R, g.Rd, g.bx, g.by, g.scorer.h, g.ocheY, g.pad.half, g.pad.cy, g.aimGain, g.holder.step, g.chips[0].r, g.floorY, look, num(t.ringFat, 2), num(t.bullFat, 1.6)]
      .map((v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v))
      .join(',');
  }

  // ------------------------------------------------------------ tiles

  /** True when the tiles exist; false when a tile could not be baked (nothing is cached then). */
  function ensureTiles() {
    if (tiles) return true;
    if (!canBake()) return false;
    const t = { speck: bakeSpeckle(256, 3, 0.75, look === 0 ? 0.38 : 0.55, 1) };
    if (look === 0) {
      t.oak = bakeGrain(th.oak, { ring: 0.85, fibre: 0.7, freq: 1.25, pore: 1 }, 2.1);
      t.back = bakeGrain(th.oakBack, { ring: 0.7, fibre: 0.7, freq: 1.5, pore: 1 }, 5.3);
      t.floor = bakeGrain(th.floor, { ring: 0.55, fibre: 0.75, freq: 1.9, pore: 1, knot: 0.45 }, 8.8);
      t.rubber = bakeSpeckle(128, 9, 0.5, 0.12, 0.5);
    } else if (look === 1) {
      t.carpet = bakeCarpet(th.carpet, 17);
      t.laminate = bakeSpeckle(128, 21, 0.35, 0.16, 0.6);
    } else {
      t.floorFleck = bakeSpeckle(256, 44, 0.0, 0.5, 1.2);
    }
    if (Object.keys(t).some((k) => !t[k])) {
      for (const k of Object.keys(t)) dropCanvas(t[k]);
      failBake();
      return false;
    }
    tiles = t;
    return true;
  }

  /** Fill a rectangle with grain, shifted by (ox, oy); horizontal puts the grain along x. */
  function fillGrain(c, tex, x, y, w, h, ox, oy, horizontal, k) {
    const pat = c.createPattern(tex, 'repeat');
    c.save();
    c.beginPath();
    c.rect(x, y, w, h);
    c.clip();
    c.translate(x + ox, y + oy);
    if (horizontal) c.rotate(-Math.PI / 2);
    const s = k || 0.5;
    c.scale(s, s);
    c.fillStyle = pat;
    c.fillRect(-6000, -6000, 12000, 12000);
    c.restore();
  }
  /** A speckle tile laid over a region (rotated and scaled so it does not repeat in rows). */
  function fillSpeck(c, tex, x, y, w, h, scale, rot, alpha) {
    const pat = c.createPattern(tex, 'repeat');
    c.save();
    c.beginPath();
    c.rect(x, y, w, h);
    c.clip();
    c.globalAlpha *= alpha;
    c.translate(x + w / 2, y + h / 2);
    c.rotate(rot);
    c.scale(scale, scale);
    c.fillStyle = pat;
    c.fillRect(-6000, -6000, 12000, 12000);
    c.restore();
  }

  // ------------------------------------------------------------ the board

  const circles = () => {
    const r = g.rings;
    return [r.bull, r.outer, r.t0, r.t1, r.d0, r.d1];
  };

  /** Fill every bed. `pick(kind, i)` gives a colour for 'single', 'treble', 'double', 'outer', 'bull'. */
  function fillBeds(c, pick) {
    const { bx, by, rings: r } = g;
    const seg = (r0, r1, i, col) => {
      const a0 = A0 + i * WEDGE - WEDGE / 2 - 0.004;
      const a1 = a0 + WEDGE + 0.008;
      c.fillStyle = col;
      c.beginPath();
      c.arc(bx, by, r1, a0, a1);
      c.arc(bx, by, r0, a1, a0, true);
      c.closePath();
      c.fill();
    };
    c.fillStyle = pick('outer', 0);
    c.beginPath();
    c.arc(bx, by, r.outer, 0, TAU);
    c.fill();
    c.fillStyle = pick('bull', 0);
    c.beginPath();
    c.arc(bx, by, r.bull, 0, TAU);
    c.fill();
    for (let i = 0; i < 20; i++) {
      seg(r.outer, r.t0, i, pick('single', i));
      seg(r.t0, r.t1, i, pick('treble', i));
      seg(r.t1, r.d0, i, pick('single', i));
      seg(r.d0, r.d1, i, pick('double', i));
    }
  }

  /** The wire spider as one path: the six circles and the twenty spokes. */
  function spiderPath(c) {
    const { bx, by, rings: r } = g;
    c.beginPath();
    for (const rr of circles()) {
      c.moveTo(bx + rr, by);
      c.arc(bx, by, rr, 0, TAU);
    }
    for (let i = 0; i < 20; i++) {
      const a = A0 + i * WEDGE - WEDGE / 2;
      c.moveTo(bx + Math.cos(a) * r.outer, by + Math.sin(a) * r.outer);
      c.lineTo(bx + Math.cos(a) * r.d1, by + Math.sin(a) * r.d1);
    }
  }
  function strokeSpider(c, lw, ox, oy, sty) {
    c.save();
    c.translate(ox, oy);
    c.lineWidth = lw;
    c.strokeStyle = sty;
    spiderPath(c);
    c.stroke();
    c.restore();
  }

  /** The numerals round the number ring. kind: 'wire' (nickel, embossed), 'paint' (printed), 'neon'. */
  function paintNumerals(c, kind) {
    const { bx, by, R, Rd } = g;
    const B = th.board;
    const mid = (Rd + R) / 2 + 0.01 * (R - Rd);
    const fs = Math.round((R - Rd) * (kind === 'paint' ? 0.66 : 0.62));
    c.font = `${kind === 'wire' ? 600 : 800} ${fs}px ${th.font}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    for (let i = 0; i < 20; i++) {
      const a = i * WEDGE;
      const x = bx + Math.sin(a) * mid;
      const y = by - Math.cos(a) * mid;
      let rot = a;
      if (a > Math.PI / 2 + 0.01 && a < (3 * Math.PI) / 2 - 0.01) rot += Math.PI; // the lower half reads upright
      const cs = Math.cos(rot);
      const sn = Math.sin(rot);
      // a world-space offset (right, down) in the digit's own turned frame
      const off = (dx, dy) => [dx * cs + dy * sn, -dx * sn + dy * cs];
      const txt = String(NUMBERS[i]);
      c.save();
      c.translate(x, y);
      c.rotate(rot);
      if (kind === 'wire') {
        let o = off(1.0, 2.0);
        c.fillStyle = 'rgba(0,0,0,0.38)';
        c.fillText(txt, o[0] * 1.5, o[1] * 1.5);
        c.fillStyle = 'rgba(0,0,0,0.7)';
        o = off(0.7, 1.4);
        c.fillText(txt, o[0], o[1]);
        o = off(-0.6, -0.95);
        c.fillStyle = '#ffffff';
        c.fillText(txt, o[0], o[1]);
        c.fillStyle = B.numeral;
        c.fillText(txt, 0, 0);
        c.strokeStyle = B.numeralLo;
        c.lineWidth = 0.7;
        c.strokeText(txt, 0, 0);
      } else if (kind === 'paint') {
        const o = off(0.5, 1.2);
        c.fillStyle = 'rgba(0,0,0,0.55)';
        c.fillText(txt, o[0], o[1]);
        c.fillStyle = B.numeral;
        c.fillText(txt, 0, 0);
        c.fillStyle = 'rgba(255,255,255,0.0)';
      } else {
        c.globalCompositeOperation = 'lighter';
        c.strokeStyle = hexa(B.numeralGlow, 0.18);
        c.lineWidth = fs * 0.34;
        c.strokeText(txt, 0, 0);
        c.strokeStyle = hexa(B.numeralGlow, 0.35);
        c.lineWidth = fs * 0.16;
        c.strokeText(txt, 0, 0);
        c.globalCompositeOperation = 'source-over';
        c.fillStyle = B.numeral;
        c.fillText(txt, 0, 0);
        c.fillStyle = 'rgba(255,255,255,0.55)';
        c.font = `800 ${Math.round(fs * 0.94)}px ${th.font}`;
        c.fillText(txt, 0, 0);
        c.font = `800 ${fs}px ${th.font}`;
      }
      c.restore();
    }
  }

  /** The board's shadow into whatever it hangs on: a tight dark one and a wide soft one. */
  function boardShadow(c, drop, soft, alpha) {
    const { bx, by, R } = g;
    c.save();
    c.shadowColor = `rgba(${th.shadowRgb},${alpha})`;
    c.shadowBlur = soft * bs;
    c.shadowOffsetX = 0;
    c.shadowOffsetY = drop * bs;
    c.fillStyle = '#000';
    c.beginPath();
    c.arc(bx, by, R + 3, 0, TAU);
    c.fill();
    c.shadowBlur = soft * 0.28 * bs;
    c.shadowOffsetY = drop * 0.3 * bs;
    c.fill();
    c.restore();
  }

  /** Sisal: fine fibre, a mottle, radial hairs and the wear of thousands of darts. Clipped to the disc. */
  function sisalMaterial(c) {
    const { bx, by, R, Rd, rings: r } = g;
    const rs = rng(77);
    c.save();
    c.beginPath();
    c.arc(bx, by, R, 0, TAU);
    c.clip();
    // low mottle: dyed fibre is never even
    for (let i = 0; i < 520; i++) {
      const a = rs() * TAU;
      const rr = Math.sqrt(rs()) * R;
      const x = bx + Math.cos(a) * rr;
      const y = by + Math.sin(a) * rr;
      const s = 5 + rs() * 20;
      const dk = rs() > 0.45;
      c.fillStyle = rad(c, x, y, 0, x, y, s, [[0, dk ? 'rgba(0,0,0,0.12)' : 'rgba(255,248,225,0.05)'], [1, 'rgba(0,0,0,0)']]);
      c.fillRect(x - s, y - s, s * 2, s * 2);
    }
    // fine gritty fibre, twice at different turns and sizes so it never reads as a tile
    fillSpeck(c, tiles.speck, bx - R, by - R, 2 * R, 2 * R, 0.5, 0.31, 0.8);
    fillSpeck(c, tiles.speck, bx - R, by - R, 2 * R, 2 * R, 0.33, -0.83, 0.5);
    // radial hairs (the sisal end-grain lies along the bristles)
    const classes = [
      ['rgba(255,250,232,0.10)', 0.5], ['rgba(255,250,232,0.2)', 0.4], ['rgba(0,0,0,0.12)', 0.5], ['rgba(0,0,0,0.24)', 0.45],
    ];
    for (const [col, lw] of classes) {
      c.strokeStyle = col;
      c.lineWidth = lw;
      c.beginPath();
      for (let i = 0; i < 1300; i++) {
        const a = rs() * TAU;
        const rr = Math.sqrt(rs()) * R * 0.99;
        const len = 2 + rs() * 9;
        const cs = Math.cos(a);
        const sn = Math.sin(a);
        c.moveTo(bx + cs * rr, by + sn * rr);
        c.lineTo(bx + cs * (rr + len), by + sn * (rr + len));
      }
      c.stroke();
    }
    // wear: darts go in the 20 and the bull most, then the 19 and 18
    const clusters = [
      [bx, by - (r.t0 + r.t1) / 2, 0.075 * Rd, 0.08 * Rd, 640],
      [bx, by - (r.t1 + r.d0) / 2, 0.07 * Rd, 0.1 * Rd, 300],
      [bx, by, 0.07 * Rd, 0.07 * Rd, 340],
      [bx + Math.sin(WEDGE * 2) * (r.t0 + r.t1) / 2, by - Math.cos(WEDGE * 2) * (r.t0 + r.t1) / 2, 0.05 * Rd, 0.05 * Rd, 190],
      [bx + Math.sin(-WEDGE * 9) * (r.t0 + r.t1) / 2, by - Math.cos(-WEDGE * 9) * (r.t0 + r.t1) / 2, 0.05 * Rd, 0.05 * Rd, 150],
      [bx, by, 0.7 * Rd, 0.7 * Rd, 420],
    ];
    for (const [cx, cy, sx, sy, n] of clusters) {
      // lifted, fuzzy fibre: a pale soft patch
      if (sx < 0.2 * Rd) {
        c.fillStyle = rad(c, cx, cy, 0, cx, cy, sx * 2.4, [[0, 'rgba(255,244,214,0.07)'], [1, 'rgba(255,244,214,0)']]);
        c.fillRect(cx - sx * 2.4, cy - sx * 2.4, sx * 4.8, sx * 4.8);
      }
      for (let k = 0; k < n; k++) {
        const x = cx + gauss(rs) * sx;
        const y = cy + gauss(rs) * sy;
        const rr = 0.45 + rs() * 0.9;
        const dark = rs() > 0.45;
        c.fillStyle = dark ? `rgba(6,4,2,${0.35 + rs() * 0.35})` : `rgba(215,190,140,${0.25 + rs() * 0.3})`;
        c.beginPath();
        c.arc(x, y, rr, 0, TAU);
        c.fill();
        if (rs() > 0.8) {
          c.strokeStyle = 'rgba(255,240,205,0.28)';
          c.lineWidth = 0.5;
          c.beginPath();
          c.moveTo(x, y);
          c.lineTo(x + (rs() - 0.5) * 7, y + (rs() - 0.5) * 7);
          c.stroke();
        }
      }
    }
    // age: the cream has yellowed, the black greyed round the middle
    c.fillStyle = 'rgba(110,76,18,0.035)';
    c.fillRect(bx - R, by - R, 2 * R, 2 * R);
    c.restore();
  }

  /** Light from above on the round board: bright top, dark foot, a crease where the rim meets the face. */
  function boardLight(c, strength, tint) {
    const { bx, by, R } = g;
    c.save();
    c.beginPath();
    c.arc(bx, by, R, 0, TAU);
    c.clip();
    c.fillStyle = lin(c, 0, by - R, 0, by + R, [[0, `rgba(${tint},${0.1 * strength})`], [0.45, `rgba(${tint},0)`], [1, `rgba(0,0,0,${0.3 * strength})`]]);
    c.fillRect(bx - R, by - R, 2 * R, 2 * R);
    c.fillStyle = rad(c, bx, by, R * 0.84, bx, by, R, [[0, 'rgba(0,0,0,0)'], [1, `rgba(0,0,0,${0.34 * strength})`]]);
    c.fillRect(bx - R, by - R, 2 * R, 2 * R);
    c.restore();
  }

  function paintBoardPub(c) {
    const { bx, by, R, Rd } = g;
    const B = th.board;
    boardShadow(c, 17, 30, 0.7);
    // the rim: a thin turned ring (dark, with a light edge on top)
    c.fillStyle = lin(c, 0, by - R - 8, 0, by + R + 8, [[0, B.rimHi], [0.3, B.rim], [1, '#0c0b09']]);
    c.beginPath();
    c.arc(bx, by, R + 7, 0, TAU);
    c.fill();
    c.fillStyle = B.numRing;
    c.beginPath();
    c.arc(bx, by, R + 0.6, 0, TAU);
    c.fill();
    fillBeds(c, (kind, i) => {
      const even = i % 2 === 0;
      if (kind === 'single') return even ? B.black : B.cream;
      if (kind === 'outer') return B.green;
      if (kind === 'bull') return B.red;
      return even ? B.red : B.green;
    });
    sisalMaterial(c);
    // the number ring is black: take the grey the fibre put into it back out
    c.fillStyle = 'rgba(0,0,0,0.34)';
    c.beginPath();
    c.arc(bx, by, R, 0, TAU);
    c.arc(bx, by, Rd + 1, 0, TAU, true);
    c.fill();
    // wires: soft shadow, tight shadow, the wire itself lit from above, its highlight
    c.lineCap = 'round';
    c.lineJoin = 'round';
    strokeSpider(c, 3.6, 0.5, 1.9, 'rgba(0,0,0,0.3)');
    strokeSpider(c, 2.7, 0.3, 1.2, 'rgba(0,0,0,0.6)');
    strokeSpider(c, 2.0, 0, 0, lin(c, 0, by - Rd, 0, by + Rd, [[0, '#d8d9d2'], [0.45, B.wire], [1, B.wireLo]]));
    strokeSpider(c, 0.7, 0, -0.55, lin(c, 0, by - Rd, 0, by + Rd, [[0, 'rgba(255,255,255,0.9)'], [0.5, 'rgba(255,255,255,0.3)'], [1, 'rgba(255,255,255,0)']]));
    paintNumerals(c, 'wire');
    boardLight(c, 1, th.lampRgb);
    // the rim's catch of the lamp, once, on the top
    c.strokeStyle = lin(c, 0, by - R - 8, 0, by - R * 0.3, [[0, 'rgba(255,240,205,0.55)'], [1, 'rgba(255,240,205,0)']]);
    c.lineWidth = 1.2;
    c.beginPath();
    c.arc(bx, by, R + 5.8, 0, TAU);
    c.stroke();
  }

  function paintBoardArcade(c) {
    const { bx, by, R, Rd, rings: r } = g;
    const B = th.board;
    const P = th.plastic;
    boardShadow(c, 12, 20, 0.75);
    // the bezel: a chunky black ring and a chrome edge
    c.fillStyle = lin(c, 0, by - R - 16, 0, by + R + 16, [[0, B.rimHi], [0.22, '#26262d'], [1, '#07070a']]);
    c.beginPath();
    c.arc(bx, by, R + 13, 0, TAU);
    c.fill();
    c.strokeStyle = lin(c, 0, by - R - 14, 0, by + R + 14, [[0, '#f2f5f8'], [0.5, '#7b828b'], [1, '#2e333a']]);
    c.lineWidth = 1.6;
    c.beginPath();
    c.arc(bx, by, R + 12.4, 0, TAU);
    c.stroke();
    c.fillStyle = B.numRing;
    c.beginPath();
    c.arc(bx, by, R + 0.8, 0, TAU);
    c.fill();
    fillBeds(c, (kind, i) => {
      const even = i % 2 === 0;
      if (kind === 'single') return even ? P.black : P.white;
      if (kind === 'outer') return P.green;
      if (kind === 'bull') return P.red;
      return even ? P.red : P.green;
    });
    // a moulded sheen on every bed: the plastic is a little darker toward its edges
    c.save();
    c.beginPath();
    c.arc(bx, by, Rd, 0, TAU);
    c.clip();
    // the field of small holes: lit lip below, dark hole above
    const pitch = 5.4 * (Rd / 308);
    const hr = pitch * 0.25;
    const dy = pitch * 0.866;
    c.beginPath();
    for (let row = 0, y = by - Rd; y < by + Rd; row++, y = by - Rd + row * dy) {
      for (let x = bx - Rd + (row & 1 ? pitch / 2 : 0); x < bx + Rd; x += pitch) {
        const d = Math.hypot(x - bx, y - by);
        if (d > Rd - pitch * 0.5) continue;
        c.moveTo(x + hr * 1.05, y + hr * 0.55);
        c.arc(x, y + hr * 0.55, hr * 1.05, 0, TAU);
      }
    }
    c.fillStyle = 'rgba(255,255,255,0.2)';
    c.fill();
    c.beginPath();
    for (let row = 0, y = by - Rd; y < by + Rd; row++, y = by - Rd + row * dy) {
      for (let x = bx - Rd + (row & 1 ? pitch / 2 : 0); x < bx + Rd; x += pitch) {
        const d = Math.hypot(x - bx, y - by);
        if (d > Rd - pitch * 0.5) continue;
        c.moveTo(x + hr, y);
        c.arc(x, y, hr, 0, TAU);
      }
    }
    c.fillStyle = 'rgba(0,0,0,0.66)';
    c.fill();
    c.restore();
    // raised plastic dividers: shadow, body, lit top edge
    c.lineCap = 'round';
    c.lineJoin = 'round';
    strokeSpider(c, 5.4, 0.7, 2.1, 'rgba(0,0,0,0.5)');
    strokeSpider(c, 3.9, 0, 0, lin(c, 0, by - Rd, 0, by + Rd, [[0, '#4c4c55'], [1, B.divider]]));
    strokeSpider(c, 1.3, 0, -0.95, lin(c, 0, by - Rd, 0, by + Rd, [[0, 'rgba(255,255,255,0.6)'], [1, 'rgba(255,255,255,0.12)']]));
    // the outer double wall is a heavier lip
    c.strokeStyle = 'rgba(0,0,0,0.5)';
    c.lineWidth = 6.5;
    c.beginPath();
    c.arc(bx, by + 1.6, r.d1 + 1.5, 0, TAU);
    c.stroke();
    c.strokeStyle = lin(c, 0, by - Rd, 0, by + Rd, [[0, '#55555e'], [1, '#1c1c22']]);
    c.lineWidth = 5.2;
    c.beginPath();
    c.arc(bx, by, r.d1 + 1.5, 0, TAU);
    c.stroke();
    // glossy light over the plastic
    c.save();
    c.beginPath();
    c.arc(bx, by, R, 0, TAU);
    c.clip();
    c.fillStyle = lin(c, bx - R * 0.7, by - R, bx + R * 0.35, by + R * 0.5, [[0, 'rgba(255,255,255,0.3)'], [0.38, 'rgba(255,255,255,0.05)'], [0.7, 'rgba(0,0,0,0.0)'], [1, 'rgba(0,0,0,0.2)']]);
    c.fillRect(bx - R, by - R, 2 * R, 2 * R);
    c.restore();
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.strokeStyle = 'rgba(255,255,255,0.13)';
    c.lineWidth = 7;
    c.lineCap = 'round';
    c.beginPath();
    c.arc(bx, by, Rd * 0.9, -2.45, -1.45);
    c.stroke();
    c.lineWidth = 2.4;
    c.strokeStyle = 'rgba(255,255,255,0.22)';
    c.beginPath();
    c.arc(bx, by, Rd * 0.9, -2.3, -1.6);
    c.stroke();
    c.restore();
    paintNumerals(c, 'paint');
    boardLight(c, 0.75, '255,255,255');
  }

  function paintBoardBlack(c) {
    const { bx, by, R, Rd, rings: r } = g;
    const B = th.board;
    const N = th.neon;
    // the halo on the wall, behind
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = rad(c, bx, by, R * 0.9, bx, by, R * 1.28, [[0, 'rgba(154,92,255,0.34)'], [0.5, 'rgba(154,92,255,0.11)'], [1, 'rgba(154,92,255,0)']]);
    c.fillRect(bx - R * 1.3, by - R * 1.3, R * 2.6, R * 2.6);
    c.restore();
    boardShadow(c, 8, 18, 0.9);
    c.fillStyle = B.numRing;
    c.beginPath();
    c.arc(bx, by, R + 4, 0, TAU);
    c.fill();
    fillBeds(c, (kind, i) => {
      const even = i % 2 === 0;
      if (kind === 'single') return even ? B.single0 : B.single1;
      if (kind === 'outer') return B.outer;
      if (kind === 'bull') return B.bull;
      return even ? B.double0 : B.double1;
    });
    // blacklight sisal glows in flecks
    c.save();
    c.beginPath();
    c.arc(bx, by, R, 0, TAU);
    c.clip();
    fillSpeck(c, tiles.speck, bx - R, by - R, 2 * R, 2 * R, 0.5, 0.31, 0.75);
    fillSpeck(c, tiles.speck, bx - R, by - R, 2 * R, 2 * R, 0.3, -0.83, 0.45);
    const rs = rng(91);
    c.strokeStyle = 'rgba(200,180,255,0.2)';
    c.lineWidth = 0.5;
    c.beginPath();
    for (let i = 0; i < 1500; i++) {
      const a = rs() * TAU;
      const rr = Math.sqrt(rs()) * R;
      c.moveTo(bx + Math.cos(a) * rr, by + Math.sin(a) * rr);
      c.lineTo(bx + Math.cos(a) * (rr + 2 + rs() * 8), by + Math.sin(a) * (rr + 2 + rs() * 8));
    }
    c.stroke();
    c.restore();
    // a soft bloom inside the beds' colours
    c.save();
    c.beginPath();
    c.arc(bx, by, Rd, 0, TAU);
    c.clip();
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = rad(c, bx, by, 0, bx, by, Rd, [[0, 'rgba(120,70,255,0.10)'], [1, 'rgba(120,70,255,0.0)']]);
    c.fillRect(bx - Rd, by - Rd, 2 * Rd, 2 * Rd);
    c.restore();
    // the glowing wire: wide halo, narrow halo, a white-hot core
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.save();
    c.globalCompositeOperation = 'lighter';
    strokeSpider(c, 9, 0, 0, hexa(B.wireGlow, 0.1));
    strokeSpider(c, 5.4, 0, 0, hexa(B.wireGlow, 0.22));
    c.restore();
    strokeSpider(c, 2.4, 0, 0, hexa(B.wireGlow, 0.95));
    strokeSpider(c, 1.1, 0, 0, '#ffffff');
    // the glowing ring round the board: a neon tube
    c.save();
    c.globalCompositeOperation = 'lighter';
    for (const [lw, a] of [[18, 0.07], [10, 0.16], [5, 0.35]]) {
      c.strokeStyle = hexa(B.rim, a);
      c.lineWidth = lw;
      c.beginPath();
      c.arc(bx, by, R + 8, 0, TAU);
      c.stroke();
    }
    c.restore();
    c.strokeStyle = '#e6d6ff';
    c.lineWidth = 2.2;
    c.beginPath();
    c.arc(bx, by, R + 8, 0, TAU);
    c.stroke();
    // bull and outer bull: lit edges
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.strokeStyle = hexa(B.bull, 0.3);
    c.lineWidth = 5;
    c.beginPath();
    c.arc(bx, by, r.bull, 0, TAU);
    c.stroke();
    c.restore();
    paintNumerals(c, 'neon');
  }

  function paintBoard(c) {
    if (look === 0) paintBoardPub(c);
    else if (look === 1) paintBoardArcade(c);
    else paintBoardBlack(c);
  }

  // ------------------------------------------------------------ the far screen: pub cabinet

  /** Old dart holes in the cabinet's back panel, where people missed. */
  function oldHoles(c, x0, y0, x1, y1, n, avoid, seed) {
    const rs = rng(seed);
    let made = 0;
    for (let tries = 0; tries < n * 12 && made < n; tries++) {
      // weight toward the upper part and the board's edge: darts that miss go high and wide
      const x = x0 + rs() * (x1 - x0);
      const y = y0 + Math.pow(rs(), 1.35) * (y1 - y0);
      const d = Math.hypot(x - g.bx, y - g.by);
      if (d < avoid || inFarHud(x, y, 6)) continue;
      made++;
      const a = rs() * TAU;
      c.fillStyle = 'rgba(255,214,160,0.16)';
      c.beginPath();
      c.arc(x - 0.3, y - 0.9, 1.9, 0, TAU);
      c.fill();
      c.fillStyle = 'rgba(6,3,1,0.92)';
      c.beginPath();
      c.arc(x, y, 1.25 + rs() * 0.5, 0, TAU);
      c.fill();
      if (rs() > 0.7) {
        // a torn grain where the flight clipped the wood
        c.strokeStyle = 'rgba(255,214,160,0.3)';
        c.lineWidth = 0.7;
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x + Math.cos(a) * (3 + rs() * 7), y + Math.sin(a) * (3 + rs() * 7));
        c.stroke();
      }
    }
  }

  function brassBar(c, x, y, w, h) {
    const B = th.brass;
    c.fillStyle = lin(c, 0, y, 0, y + h, [[0, B.light], [0.28, B.base], [0.62, B.base], [1, B.dark]]);
    roundRectPath(c, x, y, w, h, h / 2);
    c.fill();
    c.fillStyle = 'rgba(255,255,255,0.5)';
    roundRectPath(c, x + h * 0.4, y + h * 0.14, w - h * 0.8, Math.max(1, h * 0.16), h * 0.08);
    c.fill();
  }

  function farPub(c) {
    const { W, H, bx, by, R } = g;
    const sy = g.scorer.h;
    const T = tiles;
    const rs = rng(5);
    const railH = 46;
    const stile = 17;
    const ys = by + R + 9; // the shelf's back edge
    // the wall under the scoreboard's frame
    c.fillStyle = lin(c, 0, 0, 0, sy, [[0, th.wall.hi], [1, th.wall.lo]]);
    c.fillRect(0, 0, W, sy + 2);
    // the cabinet's back: tongue-and-groove boards of stained oak
    const bw = 68;
    for (let x = 0; x < W; x += bw) {
      const w = Math.min(bw, W - x);
      fillGrain(c, T.back, x, sy, w, H - sy, rs() * 64, rs() * 256, false);
      c.fillStyle = rs() > 0.5 ? `rgba(0,0,0,${0.04 + rs() * 0.1})` : `rgba(255,190,120,${0.02 + rs() * 0.05})`;
      c.fillRect(x, sy, w, H - sy);
      c.fillStyle = 'rgba(0,0,0,0.6)';
      c.fillRect(x - 0.7, sy, 1.4, H - sy);
      c.fillStyle = 'rgba(255,214,160,0.11)';
      c.fillRect(x + 0.7, sy, 1, H - sy);
    }
    oldHoles(c, stile, sy + railH, W - stile, ys, 110, R + 10, 301);
    // years of smoke: the panel is yellowed and darkened toward the top and in the corners
    c.fillStyle = lin(c, 0, sy + railH, 0, ys, [[0, 'rgba(120,80,10,0.2)'], [0.5, 'rgba(60,34,6,0.08)'], [1, 'rgba(0,0,0,0.1)']]);
    c.fillRect(stile, sy + railH, W - 2 * stile, ys - sy - railH);
    for (const [cx2, cy2] of [[stile, sy + railH], [W - stile, sy + railH], [stile, ys], [W - stile, ys]]) {
      c.fillStyle = rad(c, cx2, cy2, 0, cx2, cy2, 150, [[0, 'rgba(0,0,0,0.4)'], [1, 'rgba(0,0,0,0)']]);
      c.fillRect(cx2 - 150, cy2 - 150, 300, 300);
    }
    paintBoard(c);
    // the lamp's light: warm and brightest at the top, falling away down the cabinet
    c.save();
    c.beginPath();
    c.rect(stile, sy + railH, W - 2 * stile, ys - sy - railH);
    c.clip();
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = rad(c, W / 2, sy + 38, 6, W / 2, sy + 38, 900, [[0, `rgba(${th.lampRgb},0.28)`], [0.3, `rgba(${th.lampRgb},0.09)`], [1, `rgba(${th.lampRgb},0)`]]);
    c.fillRect(0, sy, W, H - sy);
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = lin(c, 0, sy + railH, 0, ys, [[0, 'rgba(0,0,0,0)'], [0.6, 'rgba(0,0,0,0.06)'], [1, 'rgba(0,0,0,0.42)']]);
    c.fillRect(0, sy, W, H - sy);
    // the cabinet's depth: dark side walls
    c.fillStyle = lin(c, stile, 0, stile + 44, 0, [[0, 'rgba(0,0,0,0.6)'], [1, 'rgba(0,0,0,0)']]);
    c.fillRect(stile, sy, 44, H - sy);
    c.fillStyle = lin(c, W - stile, 0, W - stile - 44, 0, [[0, 'rgba(0,0,0,0.6)'], [1, 'rgba(0,0,0,0)']]);
    c.fillRect(W - stile - 44, sy, 44, H - sy);
    c.restore();
    // the top rail, with its moulding, and the shadow it throws
    fillGrain(c, T.oak, 0, sy, W, railH, 0, 40, true);
    c.fillStyle = 'rgba(0,0,0,0.12)';
    c.fillRect(0, sy, W, railH);
    c.fillStyle = lin(c, 0, sy + railH - 11, 0, sy + railH, [[0, 'rgba(0,0,0,0.0)'], [0.15, 'rgba(255,220,170,0.28)'], [0.45, 'rgba(0,0,0,0.25)'], [1, 'rgba(0,0,0,0.75)']]);
    c.fillRect(0, sy + railH - 11, W, 11);
    c.fillStyle = 'rgba(255,230,190,0.22)';
    c.fillRect(0, sy + 1, W, 1.2);
    c.fillStyle = lin(c, 0, sy + railH, 0, sy + railH + 34, [[0, 'rgba(0,0,0,0.62)'], [1, 'rgba(0,0,0,0)']]);
    c.fillRect(stile, sy + railH, W - 2 * stile, 34);
    // the brass lamp on the rail
    const lw = 360;
    const lx = (W - lw) / 2;
    c.fillStyle = 'rgba(0,0,0,0.5)';
    roundRectPath(c, lx + 2, sy + 17, lw, 22, 11);
    c.fill();
    brassBar(c, lx, sy + 11, lw, 22);
    c.fillStyle = lin(c, 0, sy + 33, 0, sy + 38, [[0, 'rgba(255,247,222,0.98)'], [1, `rgba(${th.lampRgb},0.4)`]]);
    c.fillRect(lx + 16, sy + 33, lw - 32, 4);
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = rad(c, W / 2, sy + 36, 4, W / 2, sy + 36, 190, [[0, `rgba(${th.lampRgb},0.4)`], [1, `rgba(${th.lampRgb},0)`]]);
    c.fillRect(W / 2 - 200, sy + 20, 400, 150);
    c.restore();
    for (const sx of [lx + 12, lx + lw - 12]) {
      c.fillStyle = '#6a4a12';
      c.beginPath();
      c.arc(sx, sy + 22, 2.4, 0, TAU);
      c.fill();
      c.fillStyle = 'rgba(255,240,190,0.7)';
      c.beginPath();
      c.arc(sx - 0.6, sy + 21.2, 1, 0, TAU);
      c.fill();
    }
    // the shelf the darts that fall out land on
    fillGrain(c, T.oak, stile, ys, W - 2 * stile, H - ys, 0, 30, true);
    c.fillStyle = 'rgba(0,0,0,0.1)';
    c.fillRect(stile, ys, W - 2 * stile, H - ys);
    c.fillStyle = lin(c, 0, ys, 0, ys + 40, [[0, 'rgba(0,0,0,0.78)'], [0.45, 'rgba(0,0,0,0.22)'], [1, 'rgba(0,0,0,0)']]);
    c.fillRect(stile, ys, W - 2 * stile, 40);
    c.fillStyle = lin(c, 0, ys + 20, 0, H - 14, [[0, 'rgba(255,214,150,0)'], [1, 'rgba(255,214,150,0.18)']]);
    c.fillRect(stile, ys + 20, W - 2 * stile, H - 14 - ys - 20);
    // the front edge, rounded over: a bright line, the body, a dark underside
    c.fillStyle = lin(c, 0, H - 14, 0, H, [[0, '#e8bd82'], [0.22, th.oak.light], [0.6, th.oak.base], [1, '#1d0f05']]);
    c.fillRect(stile, H - 14, W - 2 * stile, 14);
    c.fillStyle = 'rgba(255,236,200,0.55)';
    c.fillRect(stile, H - 14, W - 2 * stile, 1.1);
    // scratches and a ring from a glass on the shelf
    for (let i = 0; i < 90; i++) {
      const x = stile + rs() * (W - 2 * stile);
      const y = ys + 10 + rs() * (H - 16 - ys - 10);
      const a = (rs() - 0.5) * 0.5;
      const l = 6 + rs() * 22;
      c.strokeStyle = rs() > 0.5 ? 'rgba(255,224,180,0.16)' : 'rgba(0,0,0,0.3)';
      c.lineWidth = 0.6 + rs() * 0.5;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      c.stroke();
    }
    c.strokeStyle = 'rgba(30,14,4,0.28)';
    c.lineWidth = 1.6;
    c.beginPath();
    c.arc(W * 0.84, ys + 22, 12, 0.4, 5.2);
    c.stroke();
    // the stiles, and the doors folded back against them
    for (const left of [true, false]) {
      const x = left ? 0 : W - stile;
      fillGrain(c, T.oak, x, sy, stile, H - sy, left ? 10 : 33, 0, false);
      c.fillStyle = 'rgba(0,0,0,0.15)';
      c.fillRect(x, sy, stile, H - sy);
      // the door, edge on: lighter, with its moulding
      const dx = left ? 0 : W - 8;
      c.fillStyle = lin(c, dx, 0, dx + 8, 0, left ? [[0, th.oak.light], [1, th.oak.base]] : [[0, th.oak.base], [1, th.oak.light]]);
      c.fillRect(dx, sy, 8, H - sy);
      c.fillStyle = 'rgba(0,0,0,0.45)';
      c.fillRect(left ? 8 : W - 9, sy, 1.2, H - sy);
      c.fillStyle = 'rgba(255,230,190,0.3)';
      c.fillRect(left ? 0 : W - 1.2, sy, 1.2, H - sy);
      // hinges
      for (const hy of [sy + 78, (sy + ys) / 2, ys - 78]) {
        c.fillStyle = 'rgba(0,0,0,0.5)';
        c.fillRect(x + (left ? 1.5 : 0.5), hy - 13, 15, 28);
        const B = th.brass;
        c.fillStyle = lin(c, 0, hy - 14, 0, hy + 14, [[0, B.light], [0.4, B.base], [1, B.dark]]);
        c.fillRect(x + 1, hy - 14, 15, 28);
        c.fillStyle = B.dark;
        c.fillRect(x + (left ? 9 : 5), hy - 14, 2, 28);
        c.fillStyle = 'rgba(0,0,0,0.6)';
        for (const sy2 of [hy - 8, hy + 8]) {
          c.beginPath();
          c.arc(x + (left ? 5 : 12), sy2, 1.5, 0, TAU);
          c.fill();
        }
      }
      c.fillStyle = 'rgba(0,0,0,0.5)';
      c.fillRect(left ? stile - 1.2 : W - stile, sy, 1.2, H - sy);
    }
    // a lamp-lit ring of dust and age over everything: the cabinet is old
    c.fillStyle = 'rgba(40,20,4,0.1)';
    c.fillRect(0, sy, W, H - sy);
  }

  // ------------------------------------------------------------ the far screen: arcade machine

  function domeLamp(c, x, y, r) {
    const L = th.lamp;
    c.fillStyle = 'rgba(0,0,0,0.55)';
    c.beginPath();
    c.arc(x + 1.5, y + 3.5, r + 5, 0, TAU);
    c.fill();
    c.fillStyle = lin(c, 0, y - r - 5, 0, y + r + 5, [[0, '#4a4b58'], [1, L.base]]);
    c.beginPath();
    c.arc(x, y, r + 5, 0, TAU);
    c.fill();
    c.fillStyle = rad(c, x - r * 0.3, y - r * 0.4, r * 0.1, x, y, r, [[0, L.domeHi], [0.35, L.dome], [1, L.domeLo]]);
    c.beginPath();
    c.arc(x, y, r, 0, TAU);
    c.fill();
    c.fillStyle = 'rgba(255,255,255,0.65)';
    c.beginPath();
    c.ellipse(x - r * 0.3, y - r * 0.45, r * 0.3, r * 0.14, -0.5, 0, TAU);
    c.fill();
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = rad(c, x, y, r * 0.6, x, y, r * 4.2, [[0, `rgba(${th.lampRgb},0.45)`], [1, `rgba(${th.lampRgb},0)`]]);
    c.fillRect(x - r * 4.2, y - r * 4.2, r * 8.4, r * 8.4);
    c.restore();
  }

  function farArcade(c) {
    const { W, H, bx, by, R } = g;
    const sy = g.scorer.h;
    const T = tiles;
    const F = th.face;
    const C = th.chrome;
    const ys = by + R + 15;
    const rs = rng(19);
    // the face of the machine: dark laminate, lighter toward the top where the lamps are
    c.fillStyle = lin(c, 0, sy, 0, H, [[0, F.hi], [0.4, F.base], [1, F.lo]]);
    c.fillRect(0, 0, W, H);
    fillSpeck(c, T.laminate, 0, sy, W, H - sy, 0.5, 0.1, 0.8);
    // a recessed panel with a chrome moulding
    const px = 44;
    c.fillStyle = 'rgba(0,0,0,0.22)';
    c.fillRect(px, sy + 8, W - 2 * px, ys - sy - 8);
    c.strokeStyle = lin(c, 0, sy, 0, H, [[0, C.light], [1, C.dark]]);
    c.lineWidth = 1.6;
    c.strokeRect(px, sy + 8, W - 2 * px, ys - sy - 8);
    c.strokeStyle = 'rgba(0,0,0,0.6)';
    c.lineWidth = 1.2;
    c.strokeRect(px + 2, sy + 10, W - 2 * px - 4, ys - sy - 12);
    // the vinyl stripes down each side: three colours
    for (const left of [true, false]) {
      const dir = left ? 1 : -1;
      const x0 = left ? 0 : W;
      c.fillStyle = lin(c, 0, 0, 0, H, [[0, C.light], [1, C.dark]]);
      c.fillRect(left ? 0 : W - 4, sy, 4, H - sy);
      for (let i = 0; i < 3; i++) {
        const w = i === 1 ? 6 : 5;
        const x = x0 + dir * (7 + i * 10);
        c.fillStyle = th.stripe[i];
        c.fillRect(left ? x : x - w, sy, w, H - sy);
        c.fillStyle = 'rgba(255,255,255,0.28)';
        c.fillRect(left ? x : x - w, sy, w, 1.2);
        c.fillStyle = 'rgba(0,0,0,0.3)';
        c.fillRect(left ? x + w - 1 : x - w, sy, 1, H - sy);
      }
    }
    // marquee: a chrome bar of chase lamps under the display
    c.fillStyle = lin(c, 0, sy, 0, sy + 30, [[0, '#3a3c48'], [0.5, '#171822'], [1, '#0a0b10']]);
    c.fillRect(px, sy, W - 2 * px, 30);
    c.fillStyle = 'rgba(255,255,255,0.18)';
    c.fillRect(px, sy, W - 2 * px, 1);
    const nb = 21;
    for (let i = 0; i < nb; i++) {
      const x = px + 26 + (i * (W - 2 * px - 52)) / (nb - 1);
      const y = sy + 17;
      c.save();
      c.globalCompositeOperation = 'lighter';
      c.fillStyle = rad(c, x, y, 1, x, y, 15, [[0, `rgba(${th.lampRgb},0.55)`], [1, `rgba(${th.lampRgb},0)`]]);
      c.fillRect(x - 15, y - 15, 30, 30);
      c.restore();
      c.fillStyle = rad(c, x - 0.8, y - 1, 0.5, x, y, 4.6, [[0, '#fffbe8'], [0.5, '#ffd774'], [1, '#c8841a']]);
      c.beginPath();
      c.arc(x, y, 4.4, 0, TAU);
      c.fill();
    }
    // lamps in the corners (the top right is left clear for the watcher's strip)
    domeLamp(c, 78, sy + 78, 22);
    domeLamp(c, 78, ys - 54, 22);
    // coin door, bottom right
    const cx0 = W - 128;
    const cy0 = ys - 106;
    c.fillStyle = 'rgba(0,0,0,0.5)';
    roundRectPath(c, cx0 + 2, cy0 + 4, 100, 92, 8);
    c.fill();
    c.fillStyle = lin(c, 0, cy0, 0, cy0 + 92, [[0, th.coin.plate], [1, th.coin.plateLo]]);
    roundRectPath(c, cx0, cy0, 100, 92, 8);
    c.fill();
    c.strokeStyle = 'rgba(255,255,255,0.5)';
    c.lineWidth = 1;
    roundRectPath(c, cx0 + 0.5, cy0 + 0.5, 99, 91, 8);
    c.stroke();
    c.fillStyle = th.coin.slot;
    roundRectPath(c, cx0 + 24, cy0 + 16, 10, 36, 4);
    c.fill();
    c.fillStyle = 'rgba(255,255,255,0.2)';
    c.fillRect(cx0 + 23, cy0 + 52, 12, 1);
    c.fillStyle = th.coin.lamp;
    roundRectPath(c, cx0 + 19, cy0 + 58, 20, 14, 4);
    c.fill();
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = rad(c, cx0 + 29, cy0 + 65, 2, cx0 + 29, cy0 + 65, 26, [[0, 'rgba(255,182,46,0.5)'], [1, 'rgba(255,182,46,0)']]);
    c.fillRect(cx0 + 3, cy0 + 40, 52, 52);
    c.restore();
    c.fillStyle = rad(c, cx0 + 66, cy0 + 36, 1, cx0 + 68, cy0 + 40, 15, [[0, '#ff7a7a'], [0.5, th.coin.ret], [1, '#600808']]);
    c.beginPath();
    c.arc(cx0 + 68, cy0 + 40, 13, 0, TAU);
    c.fill();
    c.strokeStyle = 'rgba(0,0,0,0.6)';
    c.lineWidth = 1.2;
    c.beginPath();
    c.arc(cx0 + 68, cy0 + 40, 14, 0, TAU);
    c.stroke();
    for (const [sx, sy2] of [[8, 8], [92, 8], [8, 84], [92, 84]]) {
      c.fillStyle = '#2c3138';
      c.beginPath();
      c.arc(cx0 + sx, cy0 + sy2, 2.2, 0, TAU);
      c.fill();
    }
    paintBoard(c);
    // light from the lamps: a cool bloom on the face, brightest high up
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = rad(c, W / 2, sy + 10, 20, W / 2, sy + 10, 760, [[0, 'rgba(180,200,255,0.16)'], [1, 'rgba(180,200,255,0)']]);
    c.fillRect(0, sy, W, H - sy);
    c.restore();
    c.fillStyle = lin(c, 0, ys - 120, 0, ys, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.3)']]);
    c.fillRect(0, ys - 120, W, 120);
    // the dart tray: a dark rubber mat in a recess with a chrome lip
    const T2 = th.tray;
    c.fillStyle = lin(c, 0, ys, 0, H, [[0, '#0a0508'], [0.25, T2.base], [1, T2.hi]]);
    c.fillRect(0, ys, W, H - ys);
    c.fillStyle = 'rgba(255,255,255,0.05)';
    for (let x = -20; x < W + 20; x += 11) {
      c.beginPath();
      c.moveTo(x, ys + 6);
      c.lineTo(x + 6, ys + 6);
      c.lineTo(x - 10, H - 14);
      c.lineTo(x - 16, H - 14);
      c.closePath();
      c.fill();
    }
    c.fillStyle = lin(c, 0, ys, 0, ys + 36, [[0, 'rgba(0,0,0,0.85)'], [1, 'rgba(0,0,0,0)']]);
    c.fillRect(0, ys, W, 36);
    c.fillStyle = lin(c, 0, H - 13, 0, H, [[0, T2.lip], [0.3, '#8a919a'], [1, T2.lipLo]]);
    c.fillRect(0, H - 13, W, 13);
    c.fillStyle = 'rgba(255,255,255,0.7)';
    c.fillRect(0, H - 13, W, 1.2);
    // scuffs on the plastic
    for (let i = 0; i < 60; i++) {
      const x = 50 + rs() * (W - 100);
      const y = sy + 40 + rs() * (ys - sy - 60);
      c.strokeStyle = 'rgba(255,255,255,0.07)';
      c.lineWidth = 0.6;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + 5 + rs() * 14, y + (rs() - 0.5) * 6);
      c.stroke();
    }
  }

  // ------------------------------------------------------------ the far screen: blacklight

  function neonLine(c, pathFn, color, w) {
    c.save();
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.globalCompositeOperation = 'lighter';
    c.strokeStyle = hexa(color, 0.1);
    c.lineWidth = w * 6;
    pathFn();
    c.stroke();
    c.strokeStyle = hexa(color, 0.22);
    c.lineWidth = w * 3;
    pathFn();
    c.stroke();
    c.restore();
    c.lineCap = 'round';
    c.strokeStyle = hexa(color, 0.95);
    c.lineWidth = w * 1.4;
    pathFn();
    c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.9)';
    c.lineWidth = w * 0.5;
    pathFn();
    c.stroke();
  }

  function farBlack(c) {
    const { W, H, bx, by, R } = g;
    const sy = g.scorer.h;
    const N = th.neon;
    const ys = by + R + 9;
    const rs = rng(29);
    c.fillStyle = lin(c, 0, 0, 0, H, [[0, th.wall.hi], [0.25, th.wall.base], [1, th.wall.lo]]);
    if (!skyOn) c.fillRect(0, 0, W, H); // over the moving sky the wall is open, and has no paint on it
    // ultraviolet haze from the tubes above
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = rad(c, W / 2, sy, 20, W / 2, sy, 760, [[0, 'rgba(120,70,255,0.18)'], [1, 'rgba(120,70,255,0)']]);
    if (!skyOn) c.fillRect(0, sy, W, H - sy);
    c.restore();
    // paint splatter that only shows under the black light
    const cols = [N.cyan, N.magenta, N.lime, N.orange, N.violet, N.yellow];
    for (let i = 0; i < (skyOn ? 0 : 70); i++) {
      const x = rs() * W;
      const y = sy + rs() * (H - sy);
      if (Math.hypot(x - bx, y - by) < R + 24 || inFarHud(x, y, 8)) continue;
      const col = cols[Math.floor(rs() * cols.length)];
      const r = 1 + rs() * 3.6;
      c.save();
      c.globalCompositeOperation = 'lighter';
      c.fillStyle = hexa(col, 0.12);
      c.beginPath();
      c.arc(x, y, r * 3.2, 0, TAU);
      c.fill();
      c.fillStyle = hexa(col, 0.75);
      c.beginPath();
      c.arc(x, y, r, 0, TAU);
      c.fill();
      c.restore();
      if (rs() > 0.6) {
        c.fillStyle = hexa(col, 0.6);
        for (let k = 0; k < 4; k++) {
          c.beginPath();
          c.arc(x + (rs() - 0.5) * r * 7, y + (rs() - 0.5) * r * 7, 0.5 + rs() * 0.9, 0, TAU);
          c.fill();
        }
      }
    }
    // neon tubes: one under the scoreboard, two up the sides
    neonLine(c, () => {
      c.beginPath();
      c.moveTo(20, sy + 20);
      c.lineTo(W - 20, sy + 20);
    }, N.magenta, 1.5);
    neonLine(c, () => {
      c.beginPath();
      c.moveTo(9, sy + 50);
      c.lineTo(9, H - 30);
    }, N.cyan, 1.4);
    neonLine(c, () => {
      c.beginPath();
      c.moveTo(W - 9, sy + 50);
      c.lineTo(W - 9, H - 30);
    }, N.cyan, 1.4);
    paintBoard(c);
    // the ledge at the board's foot: black, lit along its edge
    c.fillStyle = lin(c, 0, ys, 0, H, [[0, '#010103'], [0.3, '#0a0814'], [1, '#14102a']]);
    c.fillRect(0, ys, W, H - ys);
    c.fillStyle = lin(c, 0, ys, 0, ys + 30, [[0, 'rgba(0,0,0,0.9)'], [1, 'rgba(0,0,0,0)']]);
    c.fillRect(0, ys, W, 30);
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = lin(c, 0, H - 40, 0, H, [[0, 'rgba(255,61,240,0)'], [1, 'rgba(255,61,240,0.22)']]);
    c.fillRect(0, H - 40, W, 40);
    c.restore();
    neonLine(c, () => {
      c.beginPath();
      c.moveTo(0, H - 5);
      c.lineTo(W, H - 5);
    }, N.magenta, 1.2);
    // UV specks on the ledge
    for (let i = 0; i < 160; i++) {
      c.fillStyle = `rgba(190,170,255,${0.1 + rs() * 0.3})`;
      c.fillRect(rs() * W, ys + 6 + rs() * (H - ys - 12), 1, 1);
    }
    // the black light itself: cool wash from the top
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = lin(c, 0, sy, 0, sy + 120, [[0, 'rgba(120,70,255,0.12)'], [1, 'rgba(120,70,255,0)']]);
    c.fillRect(0, sy, W, 120);
    c.restore();
  }

  function paintFar(c) {
    if (look === 0) farPub(c);
    else if (look === 1) farArcade(c);
    else farBlack(c);
  }

  // ------------------------------------------------------------ the scoreboard's frame (over the scorer)

  /** How far the frame reaches in from each side of the scoreboard's rectangle. */
  function frameInset() {
    return look === 0 ? { t: 9, s: 11, b: 15 } : look === 1 ? { t: 9, s: 11, b: 14 } : { t: 6, s: 6, b: 8 };
  }

  function paintOver(c) {
    const W = g.W;
    const h = g.scorer.h;
    const f = frameInset();
    const T = tiles;
    const inner = { x: f.s, y: f.t, w: W - 2 * f.s, h: h - f.t - f.b };
    if (look === 0) {
      fillGrain(c, T.oak, 0, 0, W, f.t, 5, 0, true);
      fillGrain(c, T.oak, 0, h - f.b, W, f.b, 60, 0, true);
      fillGrain(c, T.oak, 0, f.t, f.s, h - f.t - f.b, 20, 0, false);
      fillGrain(c, T.oak, W - f.s, f.t, f.s, h - f.t - f.b, 41, 0, false);
      // mitres, bevels: lit on the top and left, dark below and right
      c.strokeStyle = 'rgba(0,0,0,0.6)';
      c.lineWidth = 1;
      for (const [x0, y0, x1, y1] of [[0, 0, f.s, f.t], [W, 0, W - f.s, f.t], [0, h, f.s, h - f.b], [W, h, W - f.s, h - f.b]]) {
        c.beginPath();
        c.moveTo(x0, y0);
        c.lineTo(x1, y1);
        c.stroke();
      }
      c.fillStyle = 'rgba(255,226,180,0.55)';
      c.fillRect(inner.x, inner.y - 1.4, inner.w, 1.4);
      c.fillRect(inner.x - 1.4, inner.y, 1.4, inner.h);
      c.fillStyle = 'rgba(0,0,0,0.7)';
      c.fillRect(inner.x, inner.y + inner.h, inner.w, 1.4);
      c.fillRect(inner.x + inner.w, inner.y, 1.4, inner.h);
      c.fillStyle = 'rgba(255,226,180,0.22)';
      c.fillRect(0, 0, W, 1.2);
      // the chalk ledge: its top catches the light and is dusted white
      c.fillStyle = lin(c, 0, inner.y + inner.h, 0, h, [[0, 'rgba(255,220,170,0.35)'], [0.4, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.4)']]);
      c.fillRect(inner.x, inner.y + inner.h, inner.w, f.b);
      const rs = rng(63);
      for (let i = 0; i < 160; i++) {
        c.fillStyle = `rgba(245,242,230,${0.08 + rs() * 0.25})`;
        c.fillRect(rs() * (W - 40) + 20, h - f.b + 1 + rs() * (f.b - 2), 1 + rs() * 3, 0.8 + rs());
      }
      // two bits of chalk and the shadow they cast
      for (const [cx2, a, len] of [[96, -0.05, 26], [150, 0.12, 15]]) {
        c.save();
        c.translate(cx2, h - f.b + 7.5);
        c.rotate(a);
        c.fillStyle = 'rgba(0,0,0,0.4)';
        roundRectPath(c, -len / 2 + 1, -1.5 + 2, len, 5, 2);
        c.fill();
        c.fillStyle = lin(c, 0, -3, 0, 3, [[0, '#ffffff'], [0.6, '#e6e1d0'], [1, '#aaa493']]);
        roundRectPath(c, -len / 2, -3, len, 6, 2.2);
        c.fill();
        c.restore();
      }
      // brass nails in the corners
      for (const [x, y] of [[5.5, 4.5], [W - 5.5, 4.5], [5.5, h - 7], [W - 5.5, h - 7]]) {
        c.fillStyle = 'rgba(0,0,0,0.5)';
        c.beginPath();
        c.arc(x + 0.5, y + 1, 2.7, 0, TAU);
        c.fill();
        c.fillStyle = rad(c, x - 0.7, y - 0.8, 0.2, x, y, 3, [[0, th.brass.light], [1, th.brass.dark]]);
        c.beginPath();
        c.arc(x, y, 2.6, 0, TAU);
        c.fill();
      }
      // the shadow the frame throws on the slate: strongest below the top rail
      c.fillStyle = lin(c, 0, inner.y, 0, inner.y + 20, [[0, 'rgba(0,0,0,0.5)'], [1, 'rgba(0,0,0,0)']]);
      c.fillRect(inner.x, inner.y, inner.w, 20);
      c.fillStyle = lin(c, inner.x, 0, inner.x + 16, 0, [[0, 'rgba(0,0,0,0.38)'], [1, 'rgba(0,0,0,0)']]);
      c.fillRect(inner.x, inner.y, 16, inner.h);
      c.fillStyle = lin(c, inner.x + inner.w, 0, inner.x + inner.w - 12, 0, [[0, 'rgba(0,0,0,0.25)'], [1, 'rgba(0,0,0,0)']]);
      c.fillRect(inner.x + inner.w - 12, inner.y, 12, inner.h);
    } else if (look === 1) {
      const F = th.face;
      c.fillStyle = lin(c, 0, 0, 0, h, [[0, '#262833'], [0.5, '#0f1017'], [1, '#08090d']]);
      c.fillRect(0, 0, W, f.t);
      c.fillRect(0, h - f.b, W, f.b);
      c.fillRect(0, f.t, f.s, h - f.t - f.b);
      c.fillRect(W - f.s, f.t, f.s, h - f.t - f.b);
      fillSpeck(c, T.laminate, 0, 0, W, h, 0.5, 0.2, 0.6);
      c.strokeStyle = lin(c, 0, 0, 0, h, [[0, th.chrome.light], [1, th.chrome.dark]]);
      c.lineWidth = 1.7;
      c.strokeRect(inner.x - 0.9, inner.y - 0.9, inner.w + 1.8, inner.h + 1.8);
      c.strokeStyle = 'rgba(255,255,255,0.15)';
      c.lineWidth = 1;
      c.strokeRect(0.5, 0.5, W - 1, h - 1);
      for (const [x, y] of [[5.5, 4.5], [W - 5.5, 4.5], [5.5, h - 7], [W - 5.5, h - 7]]) {
        c.fillStyle = rad(c, x - 0.8, y - 0.8, 0.3, x, y, 3.2, [[0, '#f2f5f8'], [1, '#4e555d']]);
        c.beginPath();
        c.arc(x, y, 2.8, 0, TAU);
        c.fill();
        c.strokeStyle = 'rgba(0,0,0,0.6)';
        c.lineWidth = 0.8;
        c.beginPath();
        c.moveTo(x - 1.7, y);
        c.lineTo(x + 1.7, y);
        c.stroke();
      }
      void F;
      // the glass: a deep inner shadow and a slanted glare
      c.fillStyle = lin(c, 0, inner.y, 0, inner.y + 18, [[0, 'rgba(0,0,0,0.55)'], [1, 'rgba(0,0,0,0)']]);
      c.fillRect(inner.x, inner.y, inner.w, 18);
      c.fillStyle = lin(c, inner.x, 0, inner.x + 12, 0, [[0, 'rgba(0,0,0,0.4)'], [1, 'rgba(0,0,0,0)']]);
      c.fillRect(inner.x, inner.y, 12, inner.h);
      c.save();
      c.beginPath();
      c.rect(inner.x, inner.y, inner.w, inner.h);
      c.clip();
      for (const [x0, w0, a] of [[0.12, 0.2, 0.07], [0.36, 0.05, 0.045]]) {
        c.fillStyle = lin(c, 0, inner.y, 0, inner.y + inner.h, [[0, `rgba(255,255,255,${a})`], [1, 'rgba(255,255,255,0)']]);
        c.beginPath();
        c.moveTo(W * x0, inner.y);
        c.lineTo(W * (x0 + w0), inner.y);
        c.lineTo(W * (x0 + w0) - inner.h * 0.5, inner.y + inner.h);
        c.lineTo(W * x0 - inner.h * 0.5, inner.y + inner.h);
        c.closePath();
        c.fill();
      }
      c.restore();
    } else {
      c.fillStyle = '#020104';
      c.fillRect(0, 0, W, f.t);
      c.fillRect(0, h - f.b, W, f.b);
      c.fillRect(0, f.t, f.s, h - f.t - f.b);
      c.fillRect(W - f.s, f.t, f.s, h - f.t - f.b);
      const N = th.neon;
      neonLine(c, () => {
        roundRectPath(c, inner.x + 1, inner.y + 1, inner.w - 2, inner.h - 2, 8);
      }, N.magenta, 1.1);
      c.fillStyle = lin(c, 0, inner.y, 0, inner.y + 16, [[0, 'rgba(0,0,0,0.5)'], [1, 'rgba(0,0,0,0)']]);
      c.fillRect(inner.x, inner.y, inner.w, 16);
    }
  }

  // ------------------------------------------------------------ the thrower's screen

  /** A worn patch: a soft ellipse of `rgb` fading out. */
  function softPatch(c, cx, cy, rx, ry, rgb, a) {
    c.save();
    c.translate(cx, cy);
    c.scale(1, ry / rx);
    c.fillStyle = rad(c, 0, 0, 0, 0, 0, rx, [[0, `rgba(${rgb},${a})`], [1, `rgba(${rgb},0)`]]);
    c.fillRect(-rx, -rx, 2 * rx, 2 * rx);
    c.restore();
  }

  function paintMat(c) {
    const p = g.pad;
    const x = p.cx - p.half;
    const y = p.cy - p.half;
    const w = 2 * p.half;
    const Rb = th.rubber;
    const rr = 0.04 * w;
    c.save();
    c.shadowColor = `rgba(${th.shadowRgb},0.6)`;
    c.shadowBlur = 18 * bs;
    c.shadowOffsetY = 8 * bs;
    c.fillStyle = '#000';
    roundRectPath(c, x, y, w, w, rr);
    c.fill();
    c.restore();
    c.fillStyle = lin(c, 0, y, 0, y + w, [[0, Rb.hi], [0.2, Rb.base], [1, Rb.edge]]);
    roundRectPath(c, x, y, w, w, rr);
    c.fill();
    c.save();
    roundRectPath(c, x, y, w, w, rr);
    c.clip();
    if (look === 0 && tiles.rubber) fillSpeck(c, tiles.rubber, x, y, w, w, 0.5, 0.3, 0.9);
    // ribs across the mat, lit from above: a dark groove with a bright shoulder under it
    const gap = look === 1 ? 9 : 12;
    if (look !== 2) {
      for (let yy = y + 26; yy < y + w - 26; yy += gap) {
        c.fillStyle = 'rgba(0,0,0,0.4)';
        c.fillRect(x + 22, yy, w - 44, 2.6);
        c.fillStyle = 'rgba(255,255,255,0.09)';
        c.fillRect(x + 22, yy + 2.6, w - 44, 1.1);
      }
    } else {
      c.strokeStyle = 'rgba(154,92,255,0.1)';
      c.lineWidth = 1;
      for (let yy = y + 26; yy < y + w - 26; yy += gap) {
        c.beginPath();
        c.moveTo(x + 22, yy);
        c.lineTo(x + w - 22, yy);
        c.stroke();
      }
    }
    // the flat border is smooth, with a bevel round its inside edge
    c.strokeStyle = 'rgba(255,255,255,0.07)';
    c.lineWidth = 2;
    roundRectPath(c, x + 22, y + 22, w - 44, w - 44, rr * 0.5);
    c.stroke();
    // the worn middle, where a hand always rests
    softPatch(c, p.cx, p.cy + 0.1 * w, 0.42 * w, 0.4 * w, look === 2 ? '154,92,255' : '170,160,150', look === 2 ? 0.07 : 0.1);
    // the lamp's pool on it
    softPatch(c, p.cx, p.cy - 0.25 * w, 0.6 * w, 0.4 * w, th.lampRgb, look === 2 ? 0.0 : 0.07);
    c.restore();
    // the piping inset from the edge
    c.strokeStyle = 'rgba(0,0,0,0.7)';
    c.lineWidth = 6;
    roundRectPath(c, x + 18, y + 18, w - 36, w - 36, rr * 0.7);
    c.stroke();
    if (look === 2) {
      c.save();
      c.globalCompositeOperation = 'lighter';
      c.strokeStyle = hexa(Rb.bind, 0.16);
      c.lineWidth = 12;
      roundRectPath(c, x + 18, y + 18, w - 36, w - 36, rr * 0.7);
      c.stroke();
      c.restore();
    }
    c.strokeStyle = Rb.bind;
    c.lineWidth = 3.4;
    roundRectPath(c, x + 18, y + 18, w - 36, w - 36, rr * 0.7);
    c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.22)';
    c.lineWidth = 1;
    roundRectPath(c, x + 18, y + 16.6, w - 36, w - 36, rr * 0.7);
    c.stroke();
    // the raised lip all round
    c.strokeStyle = lin(c, 0, y, 0, y + w, [[0, 'rgba(255,255,255,0.38)'], [0.5, 'rgba(255,255,255,0.05)'], [1, 'rgba(0,0,0,0.7)']]);
    c.lineWidth = 3;
    roundRectPath(c, x + 1.5, y + 1.5, w - 3, w - 3, rr);
    c.stroke();
  }

  function paintHolder(c) {
    const { x, y, step } = g.holder;
    const x0 = x - 30;
    const y0 = y - step * 0.65;
    const w = 60;
    const h = step * 3.3;
    const Hd = th.holder;
    c.save();
    c.shadowColor = `rgba(${th.shadowRgb},0.65)`;
    c.shadowBlur = 12 * bs;
    c.shadowOffsetY = 6 * bs;
    c.fillStyle = '#000';
    roundRectPath(c, x0, y0, w, h, 10);
    c.fill();
    c.restore();
    if (look === 0) {
      fillGrain(c, tiles.oak, x0, y0, w, h, 4, 10, false);
      c.fillStyle = 'rgba(0,0,0,0.12)';
      roundRectPath(c, x0, y0, w, h, 10);
      c.fill();
    } else {
      c.fillStyle = lin(c, 0, y0, 0, y0 + h, [[0, look === 1 ? '#2c2c36' : '#161230'], [1, Hd.wood]]);
      roundRectPath(c, x0, y0, w, h, 10);
      c.fill();
    }
    c.strokeStyle = lin(c, 0, y0, 0, y0 + h, [[0, 'rgba(255,255,255,0.4)'], [0.5, 'rgba(255,255,255,0.04)'], [1, 'rgba(0,0,0,0.6)']]);
    c.lineWidth = 2;
    roundRectPath(c, x0 + 1, y0 + 1, w - 2, h - 2, 9);
    c.stroke();
    if (look === 2) {
      c.save();
      c.globalCompositeOperation = 'lighter';
      c.strokeStyle = hexa(Hd.ferrule, 0.3);
      c.lineWidth = 6;
      roundRectPath(c, x0, y0, w, h, 10);
      c.stroke();
      c.restore();
      c.strokeStyle = Hd.ferrule;
      c.lineWidth = 1.6;
      roundRectPath(c, x0, y0, w, h, 10);
      c.stroke();
    }
    for (let i = 0; i < 3; i++) {
      const sy2 = y + i * step;
      c.fillStyle = 'rgba(0,0,0,0.5)';
      c.beginPath();
      c.arc(x + 0.5, sy2 + 1.6, 13.5, 0, TAU);
      c.fill();
      c.fillStyle = lin(c, 0, sy2 - 14, 0, sy2 + 14, [[0, '#f6e7b0'], [0.4, Hd.ferrule], [1, '#4a3510']]);
      c.beginPath();
      c.arc(x, sy2, 13, 0, TAU);
      c.fill();
      c.fillStyle = '#050403';
      c.beginPath();
      c.arc(x, sy2, 8.6, 0, TAU);
      c.fill();
      c.fillStyle = 'rgba(255,255,255,0.18)';
      c.beginPath();
      c.arc(x, sy2 + 1.2, 8.6, 0.15, Math.PI - 0.15);
      c.fill();
      c.fillStyle = '#050403';
      c.beginPath();
      c.arc(x, sy2 - 0.4, 8, 0, TAU);
      c.fill();
    }
  }

  function paintChips(c) {
    const C = th.chip;
    g.chips.forEach((ch, i) => {
      c.save();
      c.shadowColor = `rgba(${th.shadowRgb},0.65)`;
      c.shadowBlur = 10 * bs;
      c.shadowOffsetY = 5 * bs;
      c.fillStyle = '#000';
      c.beginPath();
      c.arc(ch.x, ch.y, ch.r, 0, TAU);
      c.fill();
      c.restore();
      c.fillStyle = lin(c, 0, ch.y - ch.r, 0, ch.y + ch.r, [[0, hexa(C.rim, 1)], [1, '#201a14']]);
      c.beginPath();
      c.arc(ch.x, ch.y, ch.r, 0, TAU);
      c.fill();
      c.fillStyle = lin(c, 0, ch.y - ch.r, 0, ch.y + ch.r, [[0, '#0a0a0c'], [1, C.plate]]);
      c.beginPath();
      c.arc(ch.x, ch.y, ch.r - 4.5, 0, TAU);
      c.fill();
      if (look === 2) {
        c.save();
        c.globalCompositeOperation = 'lighter';
        c.strokeStyle = hexa(C.rim, 0.3);
        c.lineWidth = 8;
        c.beginPath();
        c.arc(ch.x, ch.y, ch.r - 1, 0, TAU);
        c.stroke();
        c.restore();
      }
      c.strokeStyle = 'rgba(255,255,255,0.35)';
      c.lineWidth = 1;
      c.beginPath();
      c.arc(ch.x, ch.y - 0.6, ch.r - 0.6, Math.PI * 1.1, Math.PI * 1.9);
      c.stroke();
      c.fillStyle = C.text;
      c.font = `700 ${Math.round(ch.r * 0.34)}px ${th.font}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(`${SETS[i].grams}g`, ch.x, ch.y + ch.r * 0.58);
    });
  }

  function nearPub(c) {
    const { W, L } = g;
    const y0 = g.H + g.G;
    const T = tiles;
    const rs = rng(13);
    // worn boards running toward the board
    const pw = 52;
    const n = Math.ceil(W / pw);
    for (let i = 0; i < n; i++) {
      const x = i * pw;
      fillGrain(c, T.floor, x, y0, pw, L - y0, rs() * 64, rs() * 256, false);
      c.fillStyle = rs() > 0.45 ? `rgba(0,0,0,${0.06 + rs() * 0.2})` : `rgba(255,214,150,${0.03 + rs() * 0.1})`;
      c.fillRect(x, y0, pw, L - y0);
      // grime gathers along the edges of a board and the middle is polished by shoes
      c.fillStyle = lin(c, x, 0, x + 7, 0, [[0, 'rgba(10,4,0,0.34)'], [1, 'rgba(10,4,0,0)']]);
      c.fillRect(x, y0, 7, L - y0);
      c.fillStyle = lin(c, x + pw, 0, x + pw - 6, 0, [[0, 'rgba(10,4,0,0.26)'], [1, 'rgba(10,4,0,0)']]);
      c.fillRect(x + pw - 6, y0, 6, L - y0);
      // the seam: a dark gap with a lit shoulder beside it
      c.fillStyle = 'rgba(14,6,0,0.82)';
      c.fillRect(x - 0.7, y0, 1.5, L - y0);
      c.fillStyle = 'rgba(255,226,180,0.16)';
      c.fillRect(x + 0.8, y0, 1, L - y0);
      // butt joints and their nails
      let yj = y0 + rs() * 330;
      while (yj < L) {
        c.fillStyle = 'rgba(10,4,0,0.65)';
        c.fillRect(x, yj, pw, 1.4);
        c.fillStyle = 'rgba(255,226,180,0.1)';
        c.fillRect(x, yj + 1.4, pw, 1);
        for (const nx of [x + 8, x + pw - 8]) {
          for (const ny of [yj - 7, yj + 9]) {
            c.fillStyle = 'rgba(20,10,2,0.7)';
            c.beginPath();
            c.arc(nx, ny, 1.2, 0, TAU);
            c.fill();
          }
        }
        yj += 260 + rs() * 220;
      }
    }
    // scuffs
    for (let i = 0; i < 1500; i++) {
      const x = rs() * W;
      const y = y0 + rs() * (L - y0);
      const a = Math.PI / 2 + (rs() - 0.5) * 1.3;
      const l = 4 + rs() * 30;
      c.strokeStyle = rs() > 0.45 ? `rgba(255,232,190,${0.06 + rs() * 0.18})` : `rgba(10,4,0,${0.1 + rs() * 0.25})`;
      c.lineWidth = 0.6 + rs() * 1.1;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      c.stroke();
    }
    // spills and the rings glasses leave
    for (let i = 0; i < 6; i++) {
      softPatch(c, rs() * W, y0 + rs() * (L - y0), 22 + rs() * 40, 14 + rs() * 30, '30,14,2', 0.12 + rs() * 0.12);
    }
    for (let i = 0; i < 6; i++) {
      const x = 30 + rs() * (W - 60);
      const y = y0 + 40 + rs() * (L - y0 - 80);
      c.strokeStyle = `rgba(40,18,4,${0.16 + rs() * 0.14})`;
      c.lineWidth = 1.2 + rs();
      c.beginPath();
      c.arc(x, y, 13 + rs() * 3, rs() * 3, rs() * 3 + 3.5 + rs() * 2);
      c.stroke();
    }
    // light and dark overall
    c.fillStyle = rad(c, g.cx, g.pad.cy, 120, g.cx, g.pad.cy, 900, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.5)']]);
    c.fillRect(0, y0, W, L - y0);
    c.fillStyle = lin(c, 0, y0, 0, y0 + 80, [[0, 'rgba(0,0,0,0.35)'], [1, 'rgba(0,0,0,0)']]);
    c.fillRect(0, y0, W, 80);
    // the thrower's score strip goes here: calm the boards under it
    softPatch(c, g.hudNear.x, g.hudNear.y, 190, 60, '70,44,22', 0.5);
    // feet have sanded a pale path to the oche, and the rest has gone dark with age
    softPatch(c, g.cx, g.ocheY + 110, 430, 250, '236,206,150', 0.34);
    softPatch(c, g.cx - 130, g.ocheY + 60, 140, 60, '255,236,196', 0.16);
    softPatch(c, g.cx + 90, g.ocheY + 70, 110, 50, '255,236,196', 0.14);
    softPatch(c, W * 0.04, g.pad.cy, 140, 520, '6,2,0', 0.42);
    softPatch(c, W * 0.96, g.pad.cy, 140, 520, '6,2,0', 0.42);
    softPatch(c, g.cx, L - 40, 520, 150, '6,2,0', 0.4);
    // the oche: a brass strip let into the boards
    const ox = W * 0.03;
    const ow = W * 0.94;
    const oy = g.ocheY - 4.5;
    const B = th.brass;
    c.fillStyle = 'rgba(0,0,0,0.5)';
    c.fillRect(ox - 1, oy - 2, ow + 2, 14);
    c.save();
    c.shadowColor = 'rgba(0,0,0,0.55)';
    c.shadowBlur = 6 * bs;
    c.shadowOffsetY = 3 * bs;
    c.fillStyle = B.base;
    roundRectPath(c, ox, oy, ow, 9, 2.5);
    c.fill();
    c.restore();
    c.fillStyle = lin(c, 0, oy, 0, oy + 9, [[0, B.light], [0.25, B.base], [0.7, B.base], [1, B.dark]]);
    roundRectPath(c, ox, oy, ow, 9, 2.5);
    c.fill();
    c.fillStyle = 'rgba(255,255,255,0.55)';
    c.fillRect(ox + 3, oy + 1, ow - 6, 1.1);
    for (let i = 0; i < 700; i++) {
      c.fillStyle = rs() > 0.5 ? 'rgba(70,40,6,0.3)' : 'rgba(255,240,180,0.2)';
      c.fillRect(ox + rs() * ow, oy + 1 + rs() * 7, 1 + rs() * 2.5, 0.8);
    }
    for (let x = ox + 14; x < ox + ow - 8; x += 118) {
      c.fillStyle = B.dark;
      c.beginPath();
      c.arc(x, oy + 4.5, 2.1, 0, TAU);
      c.fill();
      c.fillStyle = 'rgba(255,240,190,0.7)';
      c.beginPath();
      c.arc(x - 0.5, oy + 3.8, 0.8, 0, TAU);
      c.fill();
    }
    paintMat(c);
    paintHolder(c);
    paintChips(c);
  }

  function nearArcade(c) {
    const { W, L } = g;
    const y0 = g.H + g.G;
    const T = tiles;
    const rs = rng(23);
    fillSpeck(c, T.carpet, 0, y0, W, L - y0, 0.5, 0, 1);
    // the carpet is darker and flatter than the pattern wants to be
    c.fillStyle = 'rgba(4,6,16,0.34)';
    c.fillRect(0, y0, W, L - y0);
    // wear in the pile where feet stand
    softPatch(c, g.cx, g.ocheY + 150, 420, 300, '160,170,200', 0.1);
    softPatch(c, g.cx, g.pad.cy, 520, 520, '0,0,0', 0.0);
    c.fillStyle = rad(c, g.cx, g.pad.cy, 140, g.cx, g.pad.cy, 920, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,6,0.58)']]);
    c.fillRect(0, y0, W, L - y0);
    c.fillStyle = lin(c, 0, y0, 0, y0 + 90, [[0, 'rgba(0,0,6,0.4)'], [1, 'rgba(0,0,6,0)']]);
    c.fillRect(0, y0, W, 90);
    // the machine's glow spills across the first of the carpet; stains and a worn track
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = lin(c, 0, y0, 0, y0 + 260, [[0, 'rgba(32,214,207,0.13)'], [1, 'rgba(32,214,207,0)']]);
    c.fillRect(0, y0, W, 260);
    softPatch(c, W * 0.2, y0 + 20, 260, 90, '232,38,127', 0.07);
    c.restore();
    for (let i = 0; i < 7; i++) softPatch(c, rs() * W, y0 + rs() * (L - y0), 26 + rs() * 50, 16 + rs() * 30, '0,0,4', 0.2 + rs() * 0.15);
    softPatch(c, g.hudNear.x, g.hudNear.y, 190, 56, '6,8,20', 0.72);
    // the line: white paint on the carpet, worn through in places
    const oy = g.ocheY - 4;
    c.fillStyle = 'rgba(0,0,0,0.4)';
    c.fillRect(W * 0.03, oy + 6, W * 0.94, 3);
    c.fillStyle = th.stripeLine;
    c.fillRect(W * 0.03, oy, W * 0.94, 8);
    for (let i = 0; i < 520; i++) {
      c.fillStyle = rs() > 0.4 ? 'rgba(20,28,50,0.5)' : 'rgba(255,255,255,0.6)';
      c.fillRect(W * 0.03 + rs() * W * 0.94, oy + rs() * 8, 1 + rs() * 3, 0.8 + rs() * 1.6);
    }
    c.fillStyle = 'rgba(255,255,255,0.5)';
    c.fillRect(W * 0.03, oy, W * 0.94, 1);
    paintMat(c);
    paintHolder(c);
    paintChips(c);
  }

  function nearBlack(c) {
    const { W, L } = g;
    const y0 = g.H + g.G;
    const N = th.neon;
    const T = tiles;
    c.fillStyle = th.floor.base;
    c.fillRect(0, y0, W, L - y0);
    fillSpeck(c, T.floorFleck, 0, y0, W, L - y0, 0.5, 0.2, 0.9);
    const rs = rng(31);
    // confetti glowing under the light: a few, not a carpet
    const cols = [N.cyan, N.magenta, N.lime, N.orange, N.violet, N.yellow];
    for (let i = 0; i < 90; i++) {
      const x = rs() * W;
      const y = y0 + rs() * (L - y0);
      if (inNearHud(x, y, 12)) continue;
      const col = cols[Math.floor(rs() * cols.length)];
      const s = 3 + rs() * 6;
      c.fillStyle = hexa(col, 0.3);
      c.strokeStyle = hexa(col, 0.45);
      c.lineWidth = 1.3;
      c.beginPath();
      if (i % 3 === 0) c.arc(x, y, s * 0.6, 0, TAU);
      else {
        c.moveTo(x, y - s);
        c.lineTo(x + s, y + s * 0.8);
        c.lineTo(x - s, y + s * 0.8);
        c.closePath();
      }
      if (i % 3 === 0) c.stroke();
      else c.fill();
    }
    c.fillStyle = rad(c, g.cx, g.pad.cy, 140, g.cx, g.pad.cy, 920, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.6)']]);
    c.fillRect(0, y0, W, L - y0);
    // the tape's light lies on the floor
    c.save();
    c.globalCompositeOperation = 'lighter';
    softPatch(c, g.cx, g.ocheY, 460, 70, '56,240,255', 0.1);
    softPatch(c, g.pad.cx, g.pad.cy, g.pad.half * 1.35, g.pad.half * 1.35, '255,61,240', 0.07);
    c.restore();
    // neon tape: the oche, a frame round the mat, a short run beside the holder
    const p = g.pad;
    neonLine(c, () => {
      c.beginPath();
      c.moveTo(W * 0.03, g.ocheY);
      c.lineTo(W * 0.97, g.ocheY);
    }, N.cyan, 2.6);
    neonLine(c, () => {
      roundRectPath(c, p.cx - p.half - 14, p.cy - p.half - 14, 2 * p.half + 28, 2 * p.half + 28, 30);
    }, N.magenta, 1.4);
    neonLine(c, () => {
      c.beginPath();
      c.moveTo(14, g.ocheY + 28);
      c.lineTo(14, g.ocheY + 90);
      c.moveTo(W - 14, g.ocheY + 28);
      c.lineTo(W - 14, g.ocheY + 90);
    }, N.lime, 1.4);
    paintMat(c);
    paintHolder(c);
    paintChips(c);
  }

  function paintNear(c) {
    if (look === 0) nearPub(c);
    else if (look === 1) nearArcade(c);
    else nearBlack(c);
  }

  // ------------------------------------------------------------ the mat's markings

  /** A ghost of the board at 1 / aimGain scale, or the line and arrow of a pure flick, in mat-local px. */
  function paintGhost(c, mode) {
    const p = g.pad;
    const half = p.half;
    const rgb = th.ghostRgb;
    c.translate(half, half);
    c.lineCap = 'round';
    if (mode === 'aim') {
      const k = 1 / g.aimGain;
      const r = g.rings;
      const rs = rng(5);
      // the beds' rings, faintly tinted, so the treble and double bands can be found
      for (const [a, b, al] of [[r.t0, r.t1, 0.12], [r.d0, r.d1, 0.12]]) {
        c.fillStyle = `rgba(${rgb},${al})`;
        c.beginPath();
        c.arc(0, 0, b * k, 0, TAU);
        c.arc(0, 0, a * k, 0, TAU, true);
        c.fill();
      }
      c.fillStyle = `rgba(${rgb},0.2)`;
      c.beginPath();
      c.arc(0, 0, r.outer * k, 0, TAU);
      c.fill();
      c.strokeStyle = `rgba(${rgb},0.6)`;
      c.lineWidth = 2;
      for (const rr of [r.bull, r.outer, r.t0, r.t1, r.d0, r.d1]) {
        c.beginPath();
        c.arc(0, 0, rr * k, 0, TAU);
        c.stroke();
      }
      c.strokeStyle = `rgba(${rgb},0.34)`;
      c.lineWidth = 1.4;
      c.beginPath();
      for (let i = 0; i < 20; i++) {
        const a = A0 + i * WEDGE - WEDGE / 2;
        c.moveTo(Math.cos(a) * r.outer * k, Math.sin(a) * r.outer * k);
        c.lineTo(Math.cos(a) * r.d1 * k, Math.sin(a) * r.d1 * k);
      }
      c.stroke();
      // the 20 marker: a wedge-shaped tab and the number above the ring
      const ty = -r.d1 * k - 4;
      c.fillStyle = `rgba(${rgb},0.7)`;
      c.beginPath();
      c.moveTo(0, ty + 2);
      c.lineTo(-10, ty - 14);
      c.lineTo(10, ty - 14);
      c.closePath();
      c.fill();
      c.font = `800 ${Math.round(0.1 * half)}px ${th.font}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = `rgba(${rgb},0.7)`;
      c.fillText('20', 0, -((r.t1 + r.d0) / 2) * k);
      // a cross at the middle
      c.strokeStyle = `rgba(${rgb},0.5)`;
      c.lineWidth = 1.6;
      c.beginPath();
      c.moveTo(-9, 0);
      c.lineTo(9, 0);
      c.moveTo(0, -9);
      c.lineTo(0, 9);
      c.stroke();
      // the print is worn: scuffs take it away
      c.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < 260; i++) {
        c.strokeStyle = `rgba(0,0,0,${0.25 + rs() * 0.5})`;
        c.lineWidth = 0.7 + rs() * 1.3;
        const x = (rs() - 0.5) * 2 * half;
        const y = (rs() - 0.5) * 2 * half;
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x + (rs() - 0.5) * 22, y + (rs() - 0.5) * 6);
        c.stroke();
      }
      c.globalCompositeOperation = 'source-over';
    } else {
      // a pure flick: stand where you like and flick up the line
      c.strokeStyle = `rgba(${rgb},0.34)`;
      c.lineWidth = 3;
      c.setLineDash([16, 14]);
      c.beginPath();
      c.moveTo(0, half * 0.82);
      c.lineTo(0, -half * 0.36);
      c.stroke();
      c.setLineDash([]);
      c.strokeStyle = `rgba(${rgb},0.6)`;
      c.lineWidth = 7;
      c.lineJoin = 'round';
      c.beginPath();
      c.moveTo(-half * 0.2, -half * 0.52);
      c.lineTo(0, -half * 0.72);
      c.lineTo(half * 0.2, -half * 0.52);
      c.stroke();
      c.beginPath();
      c.moveTo(-half * 0.14, -half * 0.3);
      c.lineTo(0, -half * 0.44);
      c.lineTo(half * 0.14, -half * 0.3);
      c.stroke();
      c.strokeStyle = `rgba(${rgb},0.3)`;
      c.lineWidth = 2;
      for (const s of [-1, 1]) {
        c.beginPath();
        c.moveTo(s * half * 0.5, half * 0.2);
        c.lineTo(s * half * 0.5, -half * 0.5);
        c.stroke();
      }
    }
  }

  // ------------------------------------------------------------ the cabinet door (look 0, intro)

  /** The doors' bake scale: the bake scale, held down so neither side of a door canvas passes MAX_SIDE_PX. */
  function doorScale() {
    return Math.min(bs, (MAX_SIDE_PX - 96) / Math.max(1, g.H - g.scorer.h, g.W / 2));
  }

  /** One door, closed, as the left hand door. The right one is the same drawn flipped, so its stencil is baked back to front. */
  function bakeDoor(right, k) {
    const W = g.W;
    const sy = g.scorer.h;
    const dw = W / 2;
    const dh = g.H - sy;
    const cv = makeCanvas(dw * k, dh * k);
    const c = ctx2d(cv);
    if (!c) {
      dropCanvas(cv);
      return null;
    }
    c.setTransform(k, 0, 0, k, 0, 0);
    const O = th.oak;
    const T = tiles;
    const frame = 30;
    fillGrain(c, T.oak, 0, 0, dw, dh, 5, 0, false);
    c.fillStyle = 'rgba(0,0,0,0.1)';
    c.fillRect(0, 0, dw, dh);
    // the raised panel
    const px = frame;
    const py = frame + 4;
    const pw = dw - frame * 1.5;
    const ph = dh - frame * 2 - 18;
    c.fillStyle = 'rgba(0,0,0,0.6)';
    c.fillRect(px - 3, py - 3, pw + 6, ph + 6);
    fillGrain(c, T.back, px, py, pw, ph, 22, 80, false);
    c.fillStyle = 'rgba(255,190,120,0.06)';
    c.fillRect(px, py, pw, ph);
    // mouldings round the panel: lit on top and left, dark below and right
    c.fillStyle = 'rgba(255,226,180,0.45)';
    c.fillRect(px - 3, py - 3, pw + 6, 2.2);
    c.fillRect(px - 3, py - 3, 2.2, ph + 6);
    c.fillStyle = 'rgba(0,0,0,0.75)';
    c.fillRect(px - 3, py + ph + 1, pw + 6, 2.4);
    c.fillRect(px + pw + 1, py - 3, 2.4, ph + 6);
    c.fillStyle = lin(c, 0, py, 0, py + ph, [[0, 'rgba(255,214,160,0.16)'], [1, 'rgba(0,0,0,0.3)']]);
    c.fillRect(px, py, pw, ph);
    // the white stencil that says what is inside: the name on one door, a target on the other
    c.save();
    if (right) {
      c.translate(dw, 0);
      c.scale(-1, 1);
    }
    c.fillStyle = 'rgba(236,226,196,0.78)';
    c.strokeStyle = 'rgba(236,226,196,0.7)';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const sx = right ? dw - (px + pw / 2 + 4) : px + pw / 2 + 4;
    const sy2 = py + ph / 2;
    if (right) {
      for (const [r2, lw] of [[0.4, 5], [0.27, 4], [0.14, 4]]) {
        c.lineWidth = lw;
        c.beginPath();
        c.arc(sx, sy2, pw * r2, 0, TAU);
        c.stroke();
      }
      c.beginPath();
      c.arc(sx, sy2, pw * 0.05, 0, TAU);
      c.fill();
      c.lineWidth = 3;
      c.beginPath();
      for (const a of [0, 1, 2, 3]) {
        const cs = Math.cos((a * Math.PI) / 2);
        const sn = Math.sin((a * Math.PI) / 2);
        c.moveTo(sx + cs * pw * 0.4, sy2 + sn * pw * 0.4);
        c.lineTo(sx + cs * pw * 0.47, sy2 + sn * pw * 0.47);
      }
      c.stroke();
    } else {
      c.font = `700 ${Math.round(dw * 0.2)}px ${th.font}`;
      c.fillText('DARTS', sx, sy2);
      c.lineWidth = 2;
      c.strokeRect(px + 18, sy2 - dw * 0.16, pw - 28, dw * 0.32);
    }
    c.restore();
    // handle, brass, at the meeting edge
    const hx = dw - 26;
    const hy = dh / 2;
    c.fillStyle = 'rgba(0,0,0,0.5)';
    c.beginPath();
    c.arc(hx + 1.5, hy + 3, 12, 0, TAU);
    c.fill();
    c.fillStyle = rad(c, hx - 3, hy - 4, 1, hx, hy, 12, [[0, th.brass.light], [0.5, th.brass.base], [1, th.brass.dark]]);
    c.beginPath();
    c.arc(hx, hy, 11, 0, TAU);
    c.fill();
    // edges: the meeting edge catches the light, the hinge side is in shade
    c.fillStyle = 'rgba(0,0,0,0.55)';
    c.fillRect(0, 0, 1.5, dh);
    c.fillStyle = 'rgba(255,226,180,0.4)';
    c.fillRect(dw - 2, 0, 2, dh);
    c.fillStyle = lin(c, 0, 0, 0, dh, [[0, 'rgba(255,230,190,0.18)'], [0.4, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.38)']]);
    c.fillRect(0, 0, dw, dh);
    void O;
    return cv;
  }

  /** Both doors, or null (and nothing kept) when either could not be baked. */
  function bakeDoors() {
    if (!canBake() || !ensureTiles()) return null;
    const k = doorScale();
    const l = bakeDoor(false, k);
    const r = l ? bakeDoor(true, k) : null;
    if (!l || !r) {
      dropCanvas(l);
      dropCanvas(r);
      failBake();
      return null;
    }
    return { l, r, k };
  }

  function freeDoors() {
    if (!doors) return;
    dropCanvas(doors.l);
    dropCanvas(doors.r);
    doors = null;
  }

  // ------------------------------------------------------------ baking and blitting

  function ctmScale(ctx) {
    try {
      const m = ctx.getTransform && ctx.getTransform();
      if (m) return Math.hypot(m.a, m.b) || 1;
    } catch (e) {
      /* a context without getTransform: assume 1 */
    }
    return 1;
  }
  function bucketScale(sc) {
    // up to 5 percent undersampled is not seen: a scale of 2.1 bakes at 2, not at 2.5
    for (const b of SCALES) if (b >= sc * 0.97 || (b === 2 && sc <= 2.1)) return b;
    return SCALES[SCALES.length - 1];
  }
  /** The bake scale for a device scale: the bucket, held so a band (the full width W) fits MAX_SIDE_PX. */
  function fitScale(sc) {
    const cap = MAX_SIDE_PX / Math.max(1, g.W);
    let b = bucketScale(sc);
    if (b > cap) {
      b = SCALES[0];
      for (const v of SCALES) if (v <= cap) b = v;
    }
    return b;
  }
  const bandHeight = () => Math.floor(MAX_BAND_PX / bs);
  function bandVisible(ctx, y0, y1) {
    return rectVisible(ctx, 0, y0, g.W, y1);
  }
  /** Whether the world rectangle (x0, y0)-(x1, y1) reaches the canvas, under the context's transform (16 device px of slack). */
  function rectVisible(ctx, x0, y0, x1, y1) {
    let m = null;
    try {
      m = ctx.getTransform && ctx.getTransform();
    } catch (e) {
      m = null;
    }
    const cw = ctx.canvas && ctx.canvas.width;
    const ch = ctx.canvas && ctx.canvas.height;
    if (!m || !cw || !ch) return true;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [x, y] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) {
      const dx = m.a * x + m.c * y + m.e;
      const dy = m.b * x + m.d * y + m.f;
      if (dx < minX) minX = dx;
      if (dx > maxX) maxX = dx;
      if (dy < minY) minY = dy;
      if (dy > maxY) maxY = dy;
    }
    return maxX > -16 && minX < cw + 16 && maxY > -16 && minY < ch + 16;
  }

  function dropStatics() {
    for (const L of [far, over, near, nearFp]) {
      if (L) for (const b of L.bands) if (b) dropCanvas(b.cv);
    }
    far = null;
    over = null;
    near = null;
    nearFp = null;
    if (fp) fp.drop();
    if (ghosts) {
      dropCanvas(ghosts.aim);
      dropCanvas(ghosts.flick);
    }
    ghosts = null;
    freeDoors();
    bs = 0;
  }
  function dropTiles() {
    if (tiles) for (const k of Object.keys(tiles)) dropCanvas(tiles[k]);
    tiles = null;
  }

  function ensureScale(ctx) {
    const want = fitScale(ctmScale(ctx));
    if (bs !== want) {
      dropStatics();
      bs = want;
    }
    if (!far) {
      far = { ya: 0, yb: g.H, painter: paintFar, bands: [] };
      over = { ya: 0, yb: g.scorer.h, painter: paintOver, bands: [] };
      near = { ya: g.H + g.G, yb: g.L, painter: paintNear, bands: [] };
    }
    if (fpOn && !nearFp) nearFp = { ya: g.H + g.G, yb: g.L, painter: (c) => fp.paintNear(c), bands: [] };
  }

  /** One band of a layer, or null when it cannot be baked now (no 2d context): nothing is cached, a later frame tries again. */
  function bakeBand(L, y0, y1) {
    if (!canBake() || !ensureTiles()) return null;
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const cv = makeCanvas(g.W * bs, (y1 - y0 + BAND_OVERLAP) * bs);
    const c = ctx2d(cv);
    if (!c) {
      dropCanvas(cv);
      failBake();
      return null;
    }
    c.setTransform(bs, 0, 0, bs, 0, -y0 * bs);
    c.beginPath();
    c.rect(0, y0, g.W, y1 - y0 + BAND_OVERLAP);
    c.clip();
    try {
      L.painter(c);
    } catch (e) {
      dropCanvas(cv);
      failBake();
      throw e;
    }
    builds++;
    lastBuildMs = (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
    return { cv, y0, y1 };
  }

  function drawLayer(ctx, L) {
    const bh = bandHeight();
    const n = Math.ceil((L.yb - L.ya) / bh);
    for (let i = 0; i < n; i++) {
      const y0 = L.ya + i * bh;
      const y1 = Math.min(L.yb, y0 + bh);
      if (!bandVisible(ctx, y0, y1 + BAND_OVERLAP)) continue;
      if (!L.bands[i]) L.bands[i] = bakeBand(L, y0, y1);
      const b = L.bands[i];
      if (!b) continue;
      ctx.drawImage(b.cv, 0, b.y0, g.W, b.cv.height / bs);
    }
  }

  /** The mat's marking for `mode`, baked on first use; null when it cannot be baked now (nothing cached, retried later). */
  function ghost(mode) {
    if (!ghosts) ghosts = { aim: null, flick: null };
    if (!ghosts[mode]) {
      if (!canBake() || !ensureTiles()) return null;
      const side = 2 * g.pad.half;
      const cv = makeCanvas(side * bs, side * bs);
      const c = ctx2d(cv);
      if (!c) {
        dropCanvas(cv);
        failBake();
        return null;
      }
      c.setTransform(bs, 0, 0, bs, 0, 0);
      paintGhost(c, mode);
      ghosts[mode] = cv;
    }
    return ghosts[mode];
  }
  /** The mat's square, as the lane transform of this context shows it. */
  function matVisible(ctx) {
    const p = g.pad;
    return rectVisible(ctx, p.cx - p.half, p.cy - p.half, p.cx + p.half, p.cy + p.half);
  }

  // ------------------------------------------------------------ the backdrop (the room beyond the table)

  /** The room at w x h device px, baked at BACKDROP_K of that size (its coordinates are still w x h); null if it cannot be baked now. */
  function bakeBackdrop(w, h) {
    if (!canBake() || !ensureTiles()) return null;
    const cv = makeCanvas(w * BACKDROP_K, h * BACKDROP_K);
    const c = ctx2d(cv);
    if (!c) {
      dropCanvas(cv);
      failBake();
      return null;
    }
    c.scale(cv.width / w, cv.height / h);
    const k = Math.max(0.5, Math.min(w, h) / 900);
    if (look === 0) {
      c.fillStyle = '#120a04';
      c.fillRect(0, 0, w, h);
      const pw = 56 * k;
      const rs = rng(3);
      for (let x = 0; x < w; x += pw) {
        fillGrain(c, tiles.floor, x, 0, pw, h, rs() * 64, rs() * 256, false, 0.5 * k);
        c.fillStyle = `rgba(0,0,0,${0.12 + rs() * 0.15})`;
        c.fillRect(x, 0, pw, h);
        c.fillStyle = 'rgba(0,0,0,0.6)';
        c.fillRect(x - 0.6, 0, 1.4, h);
      }
      c.fillStyle = 'rgba(8,3,0,0.6)';
      c.fillRect(0, 0, w, h);
    } else if (look === 1) {
      c.fillStyle = '#060913';
      c.fillRect(0, 0, w, h);
      fillSpeck(c, tiles.carpet, 0, 0, w, h, 0.5 * k, 0, 1);
      c.fillStyle = 'rgba(2,4,12,0.72)';
      c.fillRect(0, 0, w, h);
    } else {
      c.fillStyle = '#010102';
      c.fillRect(0, 0, w, h);
      const rs = rng(8);
      for (let i = 0; i < 220; i++) {
        c.fillStyle = `rgba(160,120,255,${0.05 + rs() * 0.25})`;
        c.fillRect(rs() * w, rs() * h, 1 + rs() * 1.5, 1 + rs() * 1.5);
      }
    }
    c.fillStyle = rad(c, w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.hypot(w, h) * 0.62, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.7)']]);
    c.fillRect(0, 0, w, h);
    return cv;
  }

  // ------------------------------------------------------------ live drawing: darts

  const HAND_PITCH = 0.62;
  const stuckLen = () => 0.42 * g.Rd;
  const handLen = () => 380 * g.s;
  const handTipDy = (len) => -0.28 * len * Math.cos(HAND_PITCH); // the dart is held in the middle: its tip is up the mat from the finger

  function setStyle(set) {
    style.look = look;
    style.set = Number.isInteger(set) && set >= 0 && set < 3 ? set : 1;
  }

  /** The pose of a dart standing in the board, the wall, or lying on the shelf. */
  const lean = { h1: 0, h2: 0, h3: 0 };
  /** The three numbers a seed gives a dart's lean and roll: the stuck dart and the flying one with the same seed agree. */
  function leanOf(seed) {
    const s = (Number(seed) | 0) >>> 0;
    lean.h1 = hash3(s, 3, 11);
    lean.h2 = hash3(s, 5, 17);
    lean.h3 = hash3(s, 7, 23);
    return lean;
  }

  function restPose(d) {
    const { h1, h2, h3 } = leanOf(d.seed);
    const len = stuckLen();
    pose.len = len;
    pose.alpha = 1;
    pose.roll = h3 * TAU;
    if (d.bounce) {
      // lying on the shelf: along it, one way or the other, a little askew
      const dir = h1 < 0.5 ? 1 : -1;
      pose.pitch = 0.1 + h2 * 0.12;
      pose.yaw = dir > 0 ? (h2 - 0.5) * 0.3 : Math.PI + (h2 - 0.5) * 0.3;
      const reach = len * Math.cos(pose.pitch) * Math.cos(pose.yaw);
      pose.x = clamp(num(d.x, g.cx), 14 + Math.max(0, -reach), g.W - 14 - Math.max(0, reach));
      pose.y = g.floorY + (h3 - 0.5) * 8;
    } else {
      pose.x = num(d.x, 0);
      pose.y = num(d.y, 0);
      pose.yaw = Math.PI / 2 + (h1 - 0.5) * 0.22;
      pose.pitch = 1.0 + h2 * 0.25;
    }
  }

  /** Apply the pull to the pose set by restPose; returns the shadow's lift. */
  function pullDart(k, n, pull) {
    const dur = Math.max(1, pull.dur);
    const stag = n > 1 ? 0.2 * dur : 0;
    const span = Math.max(1, dur - (n - 1) * stag);
    const q = clamp((pull.t - k * stag) / span, 0, 1);
    if (q <= 0) return 0;
    const wob = Math.min(1, q / 0.3);
    if (q < 0.3) {
      pose.yaw += Math.sin(q * 95) * 0.11 * wob;
      pose.pitch += Math.sin(q * 61) * 0.05 * wob;
      pose.x += Math.sin(q * 73) * 1.4 * wob;
      return 2 * wob;
    }
    const u = (q - 0.3) / 0.7;
    const out = smooth(0, 0.6, u);
    pose.len *= 1 + 1.25 * out;
    pose.pitch += (1.46 - pose.pitch) * smooth(0, 0.55, u);
    pose.y += (g.H - pose.y + 0.5 * pose.len) * u * u;
    pose.roll += u * 2.2;
    pose.alpha = 1 - smooth(0.88, 1, u);
    return 3 + 80 * out;
  }

  /**
   * What the dartart's shadow does not say: the flights stand well off the board, so a soft dark patch
   * lies on it below them (the lamp is above). `lift` is how far the dart has come out in a pull.
   */
  function flightShadow(ctx, lift) {
    const k = look === 2 ? 0.2 : look === 1 ? 0.45 : 0.6;
    const c = Math.cos(pose.pitch);
    const tx = pose.x + Math.cos(pose.yaw) * pose.len * c;
    const ty = pose.y + Math.sin(pose.yaw) * pose.len * c;
    const hgt = Math.sin(pose.pitch) * pose.len;
    const cx = tx + 0.1 * pose.len + lift * 0.2;
    const cy = ty + 0.24 * hgt + 0.1 * pose.len + lift * 0.7;
    const rx = 0.26 * pose.len + lift * 0.15;
    const ry = 0.15 * pose.len + lift * 0.1;
    const a = k * (1 - lift * 0.004) * (pose.alpha == null ? 1 : pose.alpha);
    if (!(a > 0.01)) return;
    sv(ctx);
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    ctx.fillStyle = rad(ctx, 0, 0, 0, 0, 0, rx, [[0, `rgba(${th.shadowRgb},${a})`], [1, `rgba(${th.shadowRgb},0)`]]);
    ctx.fillRect(-rx, -rx, 2 * rx, 2 * rx);
    rs(ctx);
  }

  function drawStuck(ctx, darts, pull) {
    const n = darts.length;
    if (!n) return;
    // shadows first, so no dart's shadow lies over another dart
    for (let k = 0; k < n; k++) {
      const d = darts[k];
      setStyle(d.set);
      restPose(d);
      const lift = pull ? pullDart(k, n, pull) : 0;
      if (!d.bounce && !pull) {
        // the point's dent in the board
        ctx.fillStyle = look === 1 ? 'rgba(0,0,0,0.5)' : 'rgba(0,0,0,0.7)';
        ctx.beginPath();
        ctx.arc(pose.x, pose.y, look === 1 ? 1.5 : 1.9, 0, TAU);
        ctx.fill();
      }
      art.shadow(ctx, pose, style, lift);
      if (!d.bounce) flightShadow(ctx, lift);
    }
    for (let k = 0; k < n; k++) {
      const d = darts[k];
      setStyle(d.set);
      restPose(d);
      if (pull) pullDart(k, n, pull);
      art.draw(ctx, pose, style);
    }
  }

  function drawHolder(ctx, holder) {
    const left = holder ? clamp(Math.round(num(holder.left, 0)), 0, 3) : 0;
    if (!left) return;
    setStyle(holder.set);
    const { x, y, step } = g.holder;
    const len = 1.5 * step;
    for (let i = 3 - left; i < 3; i++) {
      pose.x = x;
      pose.y = y + i * step;
      pose.len = len;
      pose.yaw = Math.PI / 2 + (i - 1) * 0.07;
      pose.pitch = 1.12;
      pose.roll = i * 1.7;
      pose.alpha = 1;
      art.shadow(ctx, pose, style, 3);
      art.draw(ctx, pose, style);
    }
  }

  function drawChips(ctx, chips, now) {
    if (!chips) return;
    const on = chips.on !== false;
    g.chips.forEach((ch, i) => {
      style.look = look;
      style.set = i;
      pose.x = ch.x - 0.8 * ch.r;
      pose.y = ch.y - 0.2 * ch.r;
      pose.len = 1.7 * ch.r;
      pose.yaw = 0.08;
      pose.pitch = 0.3;
      pose.roll = 0.6;
      pose.alpha = 1;
      art.shadow(ctx, pose, style, 2);
      art.draw(ctx, pose, style);
    });
    if (!on) {
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      for (const ch of g.chips) {
        ctx.beginPath();
        ctx.arc(ch.x, ch.y, ch.r + 0.5, 0, TAU);
        ctx.fill();
      }
    }
    const pick = Number.isInteger(chips.pick) ? chips.pick : -1;
    const ch = g.chips[pick];
    if (ch) {
      const pulse = 0.75 + 0.25 * Math.sin(now / 380);
      sv(ctx);
      ctx.lineWidth = 7;
      ctx.strokeStyle = `rgba(${th.pulseRgb},${0.18 * pulse})`;
      ctx.beginPath();
      ctx.arc(ch.x, ch.y, ch.r + 5, 0, TAU);
      ctx.stroke();
      ctx.lineWidth = 2.8;
      ctx.strokeStyle = `rgba(${th.pulseRgb},${on ? 0.95 : 0.55})`;
      ctx.beginPath();
      ctx.arc(ch.x, ch.y, ch.r + 5, 0, TAU);
      ctx.stroke();
      rs(ctx);
    }
  }

  function drawHandDart(ctx, hand) {
    if (!hand) return;
    const len = handLen();
    setStyle(hand.set);
    pose.len = len;
    pose.pitch = HAND_PITCH;
    pose.yaw = Math.PI / 2;
    pose.roll = 0.4;
    pose.alpha = 1;
    pose.x = num(hand.x, 0);
    pose.y = num(hand.y, 0) + handTipDy(len);
    // the finger's contact: a soft dark dimple on the mat
    ctx.fillStyle = rad(ctx, pose.x, num(hand.y, 0), 2, pose.x, num(hand.y, 0), 34 * g.s, [[0, 'rgba(0,0,0,0.38)'], [1, 'rgba(0,0,0,0)']]);
    ctx.beginPath();
    ctx.arc(pose.x, num(hand.y, 0), 34 * g.s, 0, TAU);
    ctx.fill();
    art.shadow(ctx, pose, style, 46 * g.s);
    art.draw(ctx, pose, style);
  }

  function drawFlight(ctx, f) {
    if (!f) return;
    const dur = Math.max(1, num(f.dur, 1));
    const p = clamp(num(f.t, 0) / dur, 0, 1);
    const s = g.s;
    const L0 = handLen();
    const Lb = stuckLen();
    const tx0 = num(f.x0, 0);
    const ty0 = num(f.y0, 0) + handTipDy(L0);
    const tx1 = num(f.x, 0);
    const ty1 = num(f.y, 0);
    const bell = Math.sin(Math.PI * p);
    const gx = lerp(tx0, tx1, p);
    const gy = lerp(ty0, ty1, p);
    const h = 170 * s * Math.pow(bell, 0.9) * (1 - 0.3 * p);
    const vx = tx1 - tx0;
    const vy = ty1 - ty0;
    const travel = Math.atan2(-vy, -vx);
    // the dart leans along its way and straightens to face the board
    let dy = travel - Math.PI / 2;
    while (dy > Math.PI) dy -= TAU;
    while (dy < -Math.PI) dy += TAU;
    dy = clamp(dy, -0.7, 0.7);
    setStyle(f.set);
    pose.len = lerp(L0, Lb, ease(Math.pow(p, 0.8))) * (1 + 0.16 * bell);
    // With the seed the dart will carry once it sticks, the flight ends in exactly the pose the stuck dart holds
    // (restPose): its lean, its pitch and its roll. Without one it ends square on, as it always did.
    const seeded = f.seed != null && Number.isFinite(Number(f.seed));
    let endPitch = 1.12;
    let leanYaw = 0;
    let spin = 9.5;
    if (seeded) {
      const { h1, h2, h3 } = leanOf(f.seed);
      endPitch = 1.0 + h2 * 0.25;
      leanYaw = (h1 - 0.5) * 0.22 * smooth(0, 1, p);
      const rest = h3 * TAU;
      spin = rest + TAU * Math.round((9.5 - rest) / TAU); // about as many turns as before, landing on the stuck roll
    }
    pose.pitch = lerp(HAND_PITCH, endPitch, smooth(0, 0.95, p));
    pose.yaw = Math.PI / 2 + dy * Math.pow(bell, 0.8) + leanYaw;
    pose.roll = p * spin;
    pose.alpha = 1;
    pose.x = gx;
    pose.y = gy;
    // the shadow stays on what is under it: the floor for most of the way, the board at the end
    art.shadow(ctx, pose, style, h + 6 * s);
    pose.y = gy - h;
    art.draw(ctx, pose, style);
  }

  // ------------------------------------------------------------ live drawing: ring, label, mat, intro

  function drawRing(ctx, aim, now) {
    if (!aim || !(aim.x === aim.x) || !(aim.y === aim.y)) return;
    const r = 0.125 * g.Rd * (1 + 0.025 * Math.sin(now / 260));
    const R = th.ring;
    sv(ctx);
    ctx.lineCap = 'round';
    ctx.strokeStyle = R.halo;
    // Bold enough to read at half size, on one iPad, over busy sisal.
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.arc(aim.x, aim.y, r, 0, TAU);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(aim.x, aim.y, 6, 0, TAU);
    ctx.fillStyle = R.halo;
    ctx.fill();
    ctx.strokeStyle = R.core;
    ctx.globalAlpha = 0.95;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(aim.x, aim.y, r, 0, TAU);
    ctx.stroke();
    // four ticks pointing in: a target, not a blob
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      ctx.moveTo(aim.x + Math.cos(a) * (r + 5), aim.y + Math.sin(a) * (r + 5));
      ctx.lineTo(aim.x + Math.cos(a) * (r + 15), aim.y + Math.sin(a) * (r + 15));
    }
    ctx.stroke();
    ctx.fillStyle = R.dot;
    ctx.beginPath();
    ctx.arc(aim.x, aim.y, 3.8, 0, TAU);
    ctx.fill();
    rs(ctx);
  }

  function drawLabel(ctx, lb) {
    if (!lb || !(lb.t >= 0) || lb.t > LABEL_MS || lb.text == null) return;
    const s = g.s;
    const k = lb.t / LABEL_MS;
    const text = String(lb.text);
    const L = th.label;
    const a = Math.min(1, lb.t / 90) * (1 - smooth(0.7, 1, k));
    if (!(a > 0.01)) return;
    const pop = 1 + 0.3 * Math.max(0, 1 - lb.t / 150);
    const fs = Math.round(32 * s);
    const w = (text.length * 0.62 * fs + 26 * s) * pop;
    const h = fs * 1.5 * pop;
    const rise = 26 * s * ease(k);
    let cx = num(lb.x, 0) + 30 * s + w * 0.45;
    let cy = num(lb.y, 0) - 34 * s - rise;
    cx = clamp(cx, w / 2 + 8, g.W - w / 2 - 8);
    cy = Math.max(h / 2 + 8, cy);
    sv(ctx);
    ctx.globalAlpha = a;
    ctx.fillStyle = L.plate;
    roundRectPath(ctx, cx - w / 2, cy - h / 2, w, h, h * 0.3);
    ctx.fill();
    ctx.strokeStyle = L.fill;
    ctx.lineWidth = 1.6;
    ctx.globalAlpha = a * 0.7;
    ctx.stroke();
    ctx.globalAlpha = a;
    ctx.font = `800 ${Math.round(fs * pop)}px ${th.font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = L.edge;
    ctx.lineWidth = 4;
    ctx.strokeText(text, cx, cy + fs * 0.04);
    ctx.fillStyle = L.fill;
    ctx.fillText(text, cx, cy + fs * 0.04);
    rs(ctx);
  }

  function drawMat(ctx, m, now) {
    if (!matVisible(ctx)) return; // the other iPad's half of the table: bake and draw nothing for it
    const p = g.pad;
    const mode = m.mat === 'aim' || m.mat === 'flick' ? m.mat : '';
    const gh = mode ? ghost(mode) : null;
    if (gh) ctx.drawImage(gh, p.cx - p.half, p.cy - p.half, 2 * p.half, 2 * p.half);
    if (m.canThrow && mode) {
      const k = 0.5 + 0.5 * Math.sin(now / 420);
      sv(ctx);
      ctx.lineWidth = 6;
      ctx.strokeStyle = `rgba(${th.pulseRgb},${0.08 + 0.2 * k})`;
      roundRectPath(ctx, p.cx - p.half + 8, p.cy - p.half + 8, 2 * p.half - 16, 2 * p.half - 16, 0.03 * 2 * p.half);
      ctx.stroke();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = `rgba(${th.pulseRgb},${0.2 + 0.5 * k})`;
      ctx.stroke();
      rs(ctx);
    }
  }

  /** How lit the room is in the intro of looks 1 and 2: 0 dark .. 1 on. */
  function introLevel(t) {
    if (t < 0) return 1;
    if (look === 2) {
      const K = [[0, 0], [250, 0], [262, 0.8], [330, 0.05], [430, 0.05], [442, 0.95], [560, 0.12], [650, 0.12], [662, 0.85], [780, 0.3], [900, 0.3], [912, 1], [1060, 0.82], [1072, 1], [INTRO_MS, 1]];
      for (let i = 1; i < K.length; i++) {
        if (t <= K[i][0]) {
          const [t0, v0] = K[i - 1];
          const [t1, v1] = K[i];
          return lerp(v0, v1, (t - t0) / Math.max(1, t1 - t0));
        }
      }
      return 1;
    }
    return 1 - 0.93 * (1 - smooth(1300, 2050, t));
  }

  function wedgePath(ctx, i, r0, r1) {
    const a0 = A0 + i * WEDGE - WEDGE / 2;
    ctx.moveTo(g.bx + Math.cos(a0) * r0, g.by + Math.sin(a0) * r0);
    ctx.arc(g.bx, g.by, r1, a0, a0 + WEDGE);
    ctx.arc(g.bx, g.by, r0, a0 + WEDGE, a0, true);
    ctx.closePath();
  }

  /** Look 1: the machine wakes. Darkness over the face, the segments light in a chase, then the lot. */
  function drawWake(ctx, t) {
    const sy = g.scorer.h;
    const W = g.W;
    const lvl = introLevel(t);
    const dark = 1 - lvl;
    if (dark > 0.002) {
      sv(ctx);
      ctx.fillStyle = `rgba(2,3,8,${dark * 0.97})`;
      ctx.beginPath();
      ctx.rect(0, sy, W, g.H - sy);
      // the lit segments are left out of the darkness
      const lit = [];
      for (let i = 0; i < 20; i++) {
        const t0 = 520 + i * 36;
        if (t >= t0) {
          lit.push([i, t - t0]);
          wedgePath(ctx, i, g.rings.outer, g.R);
        }
      }
      if (t >= 380) {
        ctx.moveTo(g.bx + g.rings.outer, g.by);
        ctx.arc(g.bx, g.by, g.rings.outer, 0, TAU);
      }
      ctx.fill('evenodd');
      ctx.fillStyle = `rgba(2,3,8,${dark * 0.6})`;
      ctx.fillRect(0, 0, W, sy);
      rs(ctx);
      // a flash as each segment comes on
      sv(ctx);
      ctx.globalCompositeOperation = 'lighter';
      for (const [i, age] of lit) {
        if (age > 260) continue;
        ctx.fillStyle = `rgba(255,255,255,${0.32 * (1 - age / 260)})`;
        ctx.beginPath();
        wedgePath(ctx, i, g.rings.outer, g.R);
        ctx.fill();
      }
      // the coin lamp blinks while the machine is asleep
      if (t < 1300) {
        const on = Math.floor(t / 210) % 2 === 0;
        const cx0 = g.W - 128 + 29;
        const cy0 = g.by + g.R + 9 - 106 + 65;
        ctx.fillStyle = rad(ctx, cx0, cy0, 1, cx0, cy0, 44, [[0, `rgba(255,182,46,${on ? 0.75 : 0.1})`], [1, 'rgba(255,182,46,0)']]);
        ctx.fillRect(cx0 - 44, cy0 - 44, 88, 88);
      }
      rs(ctx);
    }
  }

  /** Look 0: the doors, closed over the board at first, swinging back to leave only their edges. */
  function drawDoors(ctx, t) {
    const W = g.W;
    const sy = g.scorer.h;
    const dh = g.H - sy;
    const half = W / 2;
    const open = ease((t - 280) / 1700);
    const th0 = open * 1.52;
    const sliver = 8;
    const wd = Math.max(sliver, half * Math.cos(th0));
    if (!doors) doors = bakeDoors();
    if (!doors) return;
    const dk = doors.k;
    const N = 18;
    const grow = 1 + 0.075 * Math.sin(th0);
    for (const left of [true, false]) {
      sv(ctx);
      if (!left) {
        ctx.translate(W, 0);
        ctx.scale(-1, 1);
      }
      for (let j = 0; j < N; j++) {
        const sx = (j / N) * half;
        const dx = (j / N) * wd;
        const sc = lerp(1, grow, (j + 0.5) / N);
        const hh = dh * sc;
        const img = left ? doors.l : doors.r;
        ctx.drawImage(img, (sx * dk) | 0, 0, Math.ceil((half / N) * dk), img.height, dx, sy + (dh - hh) / 2, wd / N + 0.7, hh);
      }
      // the door turns from the lamp: its face darkens, and it throws a shadow on what it uncovers
      const sh = 0.5 * Math.sin(th0);
      ctx.fillStyle = `rgba(0,0,0,${sh})`;
      ctx.beginPath();
      ctx.moveTo(0, sy + (dh - dh) / 2);
      ctx.lineTo(wd, sy + (dh - dh * grow) / 2);
      ctx.lineTo(wd, sy + (dh + dh * grow) / 2);
      ctx.lineTo(0, sy + dh);
      ctx.closePath();
      ctx.fill();
      if (open > 0 && open < 1) {
        ctx.fillStyle = lin(ctx, wd, 0, wd + 46, 0, [[0, `rgba(0,0,0,${0.55 * Math.sin(th0)})`], [1, 'rgba(0,0,0,0)']]);
        ctx.fillRect(wd, sy, 46, dh);
      }
      rs(ctx);
    }
  }

  // ------------------------------------------------------------ the view

  function prepare(ctx) {
    ensureScale(ctx);
    ensureTiles();
  }

  function syncLook() {
    if (clamp(Math.round(num(tn.look, 0)), 0, 2) !== look) view.setGeo(g, tn);
  }

  /** Look 2: fetch the sky the first time; take it in or give it back as it comes and goes (the open layers are baked anew). */
  function syncSky() {
    if (look === 2 && !cosmicAsked && typeof document !== 'undefined') {
      cosmicAsked = true;
      import('./cosmic.js').then(
        (mod) => {
          if (!gone && cosmicAsked) cosmic = mod.createCosmic();
        },
        () => {}, // offline before it was ever fetched: the plain black wall stays
      );
    }
    const on = look === 2 && !!cosmic && cosmic.ready();
    if (on === skyOn) return;
    skyOn = on;
    dropStatics();
    if (backdrop) dropCanvas(backdrop.cv);
    backdrop = null;
  }
  function dropSky() {
    if (cosmic) cosmic.dispose();
    cosmic = null;
    cosmicAsked = false;
    skyOn = false;
  }

  /** The body of draw, between its save and its restore. */
  function drawAll(ctx, m, now, intro, it) {
    const W = g.W;
    // ---- the far screen
    if (skyOn && (bandVisible(ctx, 0, g.H) || fpOn)) cosmic.drawSky(ctx, ctx.getTransform(), m.room || null, g, fpOn, now, m.shower || null);
    if (look === 2 && intro && it < INTRO_MS) {
      ctx.fillStyle = '#010103';
      if (skyOn) {
        // the sky is there from the start; the board is a dark disc on it until the power is on
        ctx.beginPath();
        ctx.arc(g.bx, g.by, g.R + 8, 0, TAU);
        ctx.fill();
      } else ctx.fillRect(0, 0, W, g.H);
      ctx.globalAlpha = introLevel(it);
    }
    drawLayer(ctx, far);
    ctx.globalAlpha = 1;
    // the scoreboard, kept inside its frame, then the frame over its edges
    const sc = g.scorer;
    const f = frameInset();
    if (bandVisible(ctx, sc.y, sc.y + sc.h + BAND_OVERLAP)) {
      sv(ctx);
      ctx.beginPath();
      ctx.rect(sc.x + f.s, sc.y + f.t, sc.w - 2 * f.s, sc.h - f.t - f.b);
      ctx.clip();
      scorer.draw(ctx, sc, m.scorer || { look, nowMs: now });
      rs(ctx);
    }
    drawLayer(ctx, over);
    if (look === 2 && intro && it < INTRO_MS) {
      ctx.fillStyle = `rgba(1,1,3,${1 - introLevel(it)})`;
      ctx.fillRect(sc.x, sc.y, sc.w, sc.h);
    }
    // the darts in the board, the wall, the shelf
    const darts = m.darts || [];
    const pullOn = m.pull && m.pull.dur > 0 ? m.pull : null;
    // First person draws the darts in 3D when it can (view-fp3d.js); while they are pulled they are drawn with
    // what moves, last, since they come out toward the thrower and across the seam.
    const fp3 = fpOn && fp.has3d();
    if (m.hit && skyOn) cosmic.drawBurst(ctx, g, m.hit); // under the darts and the label
    if (!fp3) drawStuck(ctx, darts, pullOn);
    else if (!pullOn) fp.drawStuck3d(ctx, darts);
    drawLabel(ctx, m.label);
    drawRing(ctx, m.aim, now);
    if (intro && it < INTRO_MS) {
      introSeen = true;
      if (look === 0) {
        if (bandVisible(ctx, g.scorer.h, g.H)) drawDoors(ctx, it);
      } else if (look === 1) drawWake(ctx, it);
    } else {
      freeDoors(); // the intro is over: the doors' bitmaps (about 12 MB) are not needed until the next one
    }
    // ---- the thrower's screen
    if (look === 2 && intro && it < INTRO_MS) {
      ctx.fillStyle = '#010103';
      if (!skyOn || !fpOn) ctx.fillRect(0, g.H + g.G, W, g.L - g.H - g.G);
      ctx.globalAlpha = introLevel(it);
    }
    drawLayer(ctx, fpOn ? nearFp : near);
    ctx.globalAlpha = 1;
    if (look === 1 && intro && it < INTRO_MS) {
      const dark = 1 - introLevel(it);
      if (dark > 0.002) {
        ctx.fillStyle = `rgba(2,3,8,${dark * 0.9})`;
        ctx.fillRect(0, g.H + g.G, W, g.L - g.H - g.G);
      }
    }
    if (!fp3) drawMat(ctx, m, now); // in 3D there is no mat: the finger takes the dart in the hand
    drawChips(ctx, m.chips, now);
    drawHolder(ctx, m.holder);
    if (fp3) {
      fp.drawLive3d(ctx, m);
    } else if (fpOn) {
      fp.drawHeldDart(ctx, m.hand);
      fp.drawFlight(ctx, m.flight);
    } else {
      drawHandDart(ctx, m.hand);
      drawFlight(ctx, m.flight);
    }
  }

  // The first-person picture of the thrower's screen (style 1) lives in view-fp.js and borrows what it needs.
  const fp = createFirstPerson({
    g: () => g,
    th: () => th,
    look: () => look,
    tiles: () => tiles,
    bs: () => bs || 1,
    art,
    pose,
    style,
    setStyle,
    leanOf,
    handLen,
    stuckLen,
    makeCanvas,
    dropCanvas,
    ctx2d,
    rng,
    lin,
    rad,
    hexa,
    roundRectPath,
    fillGrain,
    fillSpeck,
    softPatch,
    neonLine,
    paintHolder,
    paintChips,
    sky: () => (skyOn ? cosmic : null),
  });

  const view = {
    /**
     * Style 1 (first person) on or off: the thrower's screen is drawn as a perspective picture, and the dart in
     * the hand and in the air follow it. Only the picture changes. Cheap to call every frame.
     * @param {boolean} on
     */
    setFirstPerson(on) {
      const v = !!on;
      if (v === fpOn) return;
      fpOn = v;
      // The picture is made at the next draw, at the scale then in use; leaving it frees its bitmaps.
      if (nearFp) for (const b of nearFp.bands) if (b) dropCanvas(b.cv);
      nearFp = null;
      if (!fpOn) fp.drop();
    },

    /** The vanishing point of the first-person picture, in lane px: `{ x, y }` (for tests and the dev page). */
    vanishing() {
      return fp.vanishing();
    },

    /**
     * New geometry or tuning (also when only `tuning.look` changed): drops what is cached when anything
     * that shapes it changed.
     * @param {object} geo
     * @param {object} tuning
     */
    setGeo(geo, tuning) {
      const oldLook = look;
      setup(geo, tuning);
      const s = signature();
      if (s === sig) return;
      sig = s;
      dropStatics();
      if (oldLook !== look) dropTiles();
      if (look !== 2) dropSky();
      if (backdrop) dropCanvas(backdrop.cv);
      backdrop = null;
    },

    /**
     * The room, the board and everything on and in front of it. The lane transform is already applied.
     * @param {CanvasRenderingContext2D} ctx
     * @param {object} m the model of CONTRACT-darts.md section 7
     */
    draw(ctx, m) {
      syncLook();
      if (!sig) sig = signature();
      syncSky();
      prepare(ctx);
      const now = num(m.nowMs, 0);
      const intro = m.intro && num(m.intro.dur, 0) > 0 ? m.intro : null;
      const it = intro ? clamp(num(intro.t, 0), 0, intro.dur) : -1;
      // Whatever throws below (a bake with no 2d context, a scorer), the context goes back as it came: every
      // save the view made is undone and the alpha and composite mode are what they were.
      const base = saveDepth;
      const alpha0 = ctx.globalAlpha;
      const comp0 = ctx.globalCompositeOperation;
      try {
        sv(ctx);
        drawAll(ctx, m, now, intro, it);
        rs(ctx);
      } finally {
        while (saveDepth > base) rs(ctx);
        if (typeof alpha0 === 'number') ctx.globalAlpha = alpha0;
        if (typeof comp0 === 'string') ctx.globalCompositeOperation = comp0;
      }
    },

    /**
     * A call for one reader, in screen space: the caller has reset the transform to canvas pixels (as
     * for drawBackdrop). The scorer draws the panel; this only places it.
     * @param {CanvasRenderingContext2D} ctx
     * @param {number} cx centre x, canvas px
     * @param {number} cy centre y, canvas px
     * @param {number} width the panel's width, canvas px (300 and up looks complete)
     * @param {boolean} turned true: rotated 180 degrees about its centre (for the reader across the table)
     * @param {{kind:string,text:string,t:number}} call t in ms since the call started
     * @returns {number} the panel's height, canvas px
     */
    drawCallAt(ctx, cx, cy, width, turned, call) {
      const w = Math.max(1, Number(width) || 0);
      const h = w * CALL_ASPECT;
      if (!scorer || !call || typeof scorer.drawCall !== 'function' || !(cx === cx) || !(cy === cy)) return h;
      syncLook();
      const base = saveDepth;
      sv(ctx);
      try {
        ctx.translate(cx, cy);
        if (turned) ctx.rotate(Math.PI);
        // the scorer centres a panel of 0.92 of the rect's width, or 1.9 times its height, whichever is less
        const rect = { x: -w / 1.84, y: -w / 3.8, w: w / 0.92, h: w / 1.9 };
        scorer.drawCall(ctx, rect, { kind: call.kind, text: call.text, t: call.t, look, nowMs: call.nowMs || call.t || 0 });
      } finally {
        while (saveDepth > base) rs(ctx);
      }
      return h;
    },

    /**
     * The room around the table. Identity transform, device pixels.
     * @param {CanvasRenderingContext2D} ctx
     * @param {number} wPx canvas width in device pixels
     * @param {number} hPx canvas height in device pixels
     */
    drawBackdrop(ctx, wPx, hPx) {
      syncLook();
      const w = Math.max(1, Math.round(num(wPx, 1)));
      const h = Math.max(1, Math.round(num(hPx, 1)));
      if (skyOn) {
        ctx.fillStyle = '#010102'; // draw() lays the sky over all of it
        ctx.fillRect(0, 0, w, h);
        return;
      }
      const key = `${w}x${h}x${look}`;
      if (!backdrop || backdrop.key !== key) {
        if (backdrop) dropCanvas(backdrop.cv);
        backdrop = null;
        const cv = bakeBackdrop(w, h);
        if (cv) backdrop = { key, cv };
      }
      if (backdrop) ctx.drawImage(backdrop.cv, 0, 0, w, h);
    },

    /**
     * The seam target, in room coordinates (the caller has applied the room transform): a ring and a
     * cross on the seam. Same signature and geometry as the shuffleboard's, the alley's and bowling's.
     * @param {CanvasRenderingContext2D} ctx
     * @param {{W:number,H:number,G:number}} cfg
     */
    drawSeamTarget(ctx, cfg) {
      const cx = cfg.W / 2;
      const cy = (2 * cfg.H + cfg.G) / 2;
      const r = cfg.W * 0.32;
      const d = r * 1.3;
      const lw = Math.max(3, cfg.W * 0.008);
      const trace = () => {
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, TAU);
        ctx.moveTo(cx - d, cy - d);
        ctx.lineTo(cx + d, cy + d);
        ctx.moveTo(cx + d, cy - d);
        ctx.lineTo(cx - d, cy + d);
      };
      sv(ctx);
      ctx.lineCap = 'butt';
      ctx.strokeStyle = SEAM_INK;
      ctx.lineWidth = lw + 5;
      trace();
      ctx.stroke();
      ctx.strokeStyle = '#fff6dc';
      ctx.lineWidth = lw;
      trace();
      ctx.stroke();
      rs(ctx);
    },

    /**
     * Bake what the next frames need at the pixel scale of `ctx` (its current transform), so the first
     * frame in play does not stutter. Optional.
     * @param {CanvasRenderingContext2D} ctx
     */
    warm(ctx) {
      prepare(ctx);
      drawLayer(ctx, far);
      drawLayer(ctx, over);
      drawLayer(ctx, fpOn ? nearFp : near);
      // only what this context can show: the far iPad has no use for the mat's markings, the thrower's none for the doors
      if (matVisible(ctx)) {
        ghost('aim');
        ghost('flick');
      }
      if (look === 0 && !introSeen && !doors && bandVisible(ctx, g.scorer.h, g.H)) doors = bakeDoors();
    },

    /** Free every cached bitmap. The view bakes again if it is drawn after this. */
    dispose() {
      dropStatics();
      dropTiles();
      gone = true;
      dropSky();
      fp.dispose3d();
      if (backdrop) dropCanvas(backdrop.cv);
      backdrop = null;
      sig = '';
      introSeen = false;
      retryAt = 0;
      if (!givenScorer && scorer && typeof scorer.dispose === 'function') scorer.dispose();
      if (!givenArt && art && typeof art.dispose === 'function') art.dispose();
    },

    /** Numbers for the art page. */
    info() {
      const sizes = (L) => (L ? L.bands.map((b) => (b ? [b.cv.width, b.cv.height] : null)) : []);
      return { builds, lastBuildMs, bakeScale: bs, far: sizes(far), near: sizes(near), over: sizes(over), look };
    },
  };
  return view;
}
