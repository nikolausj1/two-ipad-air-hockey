// The live light of Skee Ball's Cosmic scene (Overhead view): the trail behind a rolling ball, the sun's fire and the
// light it throws on the rails and the runway, and what happens in a pocket. Loaded only when the scene is Cosmic.
// Everything is drawn in lane coordinates with 'lighter', from soft dots painted once. Light only: nothing here
// changes how a ball looks where it rolls next, or where anything is.

import { boardScreenY, wallRise, wallWidth, TILT, WALL_LABELS } from './view.js';
import { COSMIC } from './theme.js';
import { BALL_RGB, SUN } from './cosmic-balls.js';
import { valueRgb, rgba, mixc, labelSpot } from './cosmic-machine.js';

const TAU = Math.PI * 2;
const MOON_MS = 230; // how long a moon's trail hangs
const SUN_MS = 560; // and the sun's fire
const MAX_BURSTS = 8;

/** A seeded 0..1 from two whole numbers. */
function rnd(n, k) {
  let h = Math.imul(n ^ Math.imul(k + 7, 1013904223), 2654435761) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

export function createFx() {
  const dots = new Map(); // colour -> a soft round dot, 96 px
  const bursts = [];
  let flareAt = null; // { spots, on, t0 } while the pockets' numbers change

  function dot(rgb) {
    const key = rgb.map((v) => v | 0).join();
    let cv = dots.get(key);
    if (cv) return cv;
    cv = document.createElement('canvas');
    cv.width = cv.height = 96;
    const c = cv.getContext('2d');
    const g = c.createRadialGradient(48, 48, 0, 48, 48, 48);
    for (const [t, a] of [[0, 1], [0.12, 0.84], [0.28, 0.5], [0.48, 0.21], [0.7, 0.06], [1, 0]]) g.addColorStop(t, rgba(rgb, a));
    c.fillStyle = g;
    c.fillRect(0, 0, 96, 96);
    dots.set(key, cv);
    return cv;
  }
  const put = (ctx, rgb, x, y, rx, ry, a) => {
    if (!(a > 0.004)) return;
    ctx.globalAlpha = Math.min(1, a);
    ctx.drawImage(dot(rgb), x - rx, y - ry, 2 * rx, 2 * ry);
  };

  const FIRE = [[255, 244, 200], [255, 196, 80], [255, 120, 24], [226, 44, 10]];

  /** Where a ball was just drawn: the trail follows it. */
  function note(st, x, y, r, now) {
    const tr = st.trail || (st.trail = []);
    const last = tr[tr.length - 1];
    if (last) {
      const d = Math.hypot(x - last.x, y - last.y);
      if (d > 8 * r || now < last.t) tr.length = 0;
      else if (d < 0.02 * r) return;
      tr.push({ x, y, t: now, d: (tr.length ? last.d : 0) + d });
    } else tr.push({ x, y, t: now, d: 0 });
    if (tr.length > 60) tr.shift();
  }

  function trail(ctx, st, r, now, still) {
    const tr = st.trail;
    if (!tr || tr.length < 2) return;
    const sun = st.kind === SUN;
    const life = sun ? SUN_MS : MOON_MS;
    while (tr.length && now - tr[0].t > life) tr.shift();
    if (tr.length < 2) return;
    const rgb = BALL_RGB[st.kind];
    const step = (sun ? 0.2 : 0.34) * r;
    // The ball is noted as it is drawn, after this: run the trail on to where it is by now.
    const z = tr[tr.length - 1];
    const q = tr[tr.length - 2];
    const ahead = z.t > q.t && now > z.t && now - z.t < 60 ? (now - z.t) / (z.t - q.t) : 0;
    if (ahead) tr.push({ x: z.x + (z.x - q.x) * ahead, y: z.y + (z.y - q.y) * ahead, t: now, d: z.d + (z.d - q.d) * ahead });
    // dots at whole steps of the way travelled, so each stays where it was lit
    let i = tr.length - 1;
    for (let n = Math.floor(tr[i].d / step); n * step > tr[0].d; n--) {
      const at = n * step;
      while (i > 1 && tr[i - 1].d > at) i--;
      const a = tr[i - 1];
      const b = tr[i];
      const k = b.d > a.d ? (at - a.d) / (b.d - a.d) : 0;
      const u = (now - (a.t + (b.t - a.t) * k)) / life;
      if (!(u >= 0 && u < 1)) continue;
      const x = a.x + (b.x - a.x) * k;
      const y = a.y + (b.y - a.y) * k;
      if (!sun) {
        const s = r * (1.12 - 0.7 * u);
        put(ctx, rgb, x, y, s, s, 0.3 * (1 - u) * (1 - u));
        continue;
      }
      // Fire: tongues that spread, lift and cool from white through gold and orange to a red ember.
      const w = r * (0.25 + 1.05 * u);
      const wob = still ? 0 : Math.sin(now * 0.011 + n * 1.7) * 0.16 * r;
      const ox = (rnd(n, 1) - 0.5) * 1.5 * w + wob * u;
      const oy = (rnd(n, 2) - 0.5) * 0.9 * w;
      const c = FIRE[Math.min(3, Math.floor(u * 3.2 + 0.25 + rnd(n, 3) * 1.1))];
      const s = r * (1.15 - 0.75 * u) * (0.6 + 0.7 * rnd(n, 4));
      put(ctx, c, x + ox, y + oy, s, s * 1.25, 0.4 * Math.pow(1 - u, 1.25));
      if (n % 5 === 0) put(ctx, FIRE[1], x + ox * 2.4, y + oy * 2, 0.12 * r, 0.12 * r, 1 - u);
    }
    if (ahead) tr.pop();
  }

  /** The sun's light on what is round it. `st.sx`, `st.sy`: where it was last drawn. */
  function sunlight(ctx, g, st, over, now, still) {
    const r = g.r;
    const x = st.sx;
    const y = st.sy;
    const fl = still ? 1 : 1 + 0.05 * Math.sin(now * 0.013) + 0.04 * Math.sin(now * 0.031 + 2);
    if (over) {
      put(ctx, [255, 150, 50], x, y, 5.4 * r, 5.4 * r, 0.2 * fl);
      return;
    }
    put(ctx, [255, 126, 34], x, y, 8.5 * r, 8.5 * r, 0.5 * fl);
    put(ctx, [255, 190, 90], x, y, 3.6 * r, 3.6 * r, 0.42 * fl);
    // Along the rails: the gloss takes a long warm streak level with it.
    const lane = y > g.lipY;
    const reach = (rx) => 1 / (1 + Math.pow((x - rx) / (3.4 * r), 2));
    for (const [rx, wide] of lane ? [[g.x0 - 0.3 * r, 1.5], [g.x1 + 0.3 * r, 1.5]] : [[g.bx0 - 0.3 * r, 0.8], [g.bx1 + 0.3 * r, 0.8]]) {
      const k = reach(rx);
      put(ctx, [255, 158, 60], rx, y, wide * r, 5 * r, 0.95 * k * fl);
      put(ctx, [255, 232, 180], rx, y, 0.32 * r, 2.9 * r, 0.9 * k * fl);
    }
  }

  function pocket(b, ring, g, kind, now) {
    if (bursts.length >= MAX_BURSTS) bursts.shift();
    const sun = kind === SUN;
    if (!ring) {
      bursts.push({ x: b.x, y: b.y <= g.boardY1 ? (g.troughY + g.boardY1) / 2 : (g.boardY1 + g.lipY) / 2, ring: null, rgb: sun ? COSMIC.amber : COSMIC.vio, t0: now, ms: sun ? 900 : 480, size: sun ? 0.55 : 0.3, sun, seed: b.id });
      return;
    }
    const top = ring.value >= 100;
    bursts.push({
      x: ring.hole.x, y: boardScreenY(g, ring.hole.y), ring, rgb: valueRgb(ring.value), t0: now,
      ms: sun ? 1500 : top ? 1150 : 700, size: sun ? 1.9 : top ? 1.45 : 1, sun, seed: b.id, top,
    });
  }

  function rimFlash(ctx, g, ring, rgb, k) {
    const tw = wallWidth(g);
    ctx.save();
    ctx.translate(ring.cx, boardScreenY(g, ring.cy) - wallRise(g));
    ctx.scale(1, TILT);
    for (const [m, a] of [[9, 0.09], [5, 0.17], [2.6, 0.4], [1, 1]]) {
      ctx.globalAlpha = a * k;
      ctx.lineWidth = tw * m;
      ctx.strokeStyle = m === 1 ? '#fff' : rgba(rgb, 1);
      ctx.beginPath();
      ctx.arc(0, 0, ring.R, 0, ring.shoe ? Math.PI : TAU);
      ctx.stroke();
    }
    ctx.restore();
  }

  function burst(ctx, g, q, now, still) {
    const u = (now - q.t0) / q.ms;
    const r = g.r;
    const f = 1 - u;
    const hot = q.sun ? [255, 206, 110] : mixc(q.rgb, COSMIC.white, 0.4);
    const R = q.ring ? q.ring.hole.R : r;
    // The well fills with light, which spills up and out of it.
    put(ctx, hot, q.x, q.y, R * (1.6 + 2.2 * q.size), R * (1.2 + 1.9 * q.size), 0.95 * f * f * Math.min(1, q.size * 1.4));
    if (q.sun) put(ctx, [255, 116, 24], q.x, q.y, 17 * r * (0.6 + 0.4 * Math.sqrt(u)), 14 * r * (0.6 + 0.4 * Math.sqrt(u)), 0.75 * f * f);
    else if (q.top) put(ctx, q.rgb, q.x, q.y, 10 * r, 8 * r, 0.6 * f * f);
    if (q.ring) {
      const k = Math.max(0, 1 - (now - q.t0) / Math.min(q.ms, 620));
      // three quick beats of the tube
      rimFlash(ctx, g, q.ring, q.sun ? [255, 170, 60] : q.rgb, k * (still ? 1 : 0.7 + 0.3 * Math.cos((now - q.t0) * 0.045)));
    }
    // Rings of light opening flat on the board.
    ctx.save();
    ctx.translate(q.x, q.y);
    ctx.scale(1, TILT);
    const waves = still ? 1 : q.sun ? 4 : q.top ? 3 : 2;
    for (let i = 0; i < waves; i++) {
      const v = (u - i * 0.12) / (1 - i * 0.12);
      if (!(v > 0 && v < 1)) continue;
      const e = 1 - (1 - v) * (1 - v) * (1 - v);
      const rad = R * (0.9 + (1.7 + 2.6 * q.size) * e);
      const a = (1 - v) * (1 - v);
      for (const [m, k, col] of [[4, 0.12, q.rgb], [2, 0.3, q.sun ? [255, 150, 40] : q.rgb], [0.8, 0.95, hot]]) {
        ctx.globalAlpha = a * k * Math.min(1, 0.5 + q.size * 0.5);
        ctx.strokeStyle = rgba(col, 1);
        ctx.lineWidth = r * 0.2 * m * (1 - 0.6 * v);
        ctx.beginPath();
        ctx.arc(0, 0, rad, 0, TAU);
        ctx.stroke();
      }
    }
    ctx.restore();
    if (still || !(q.top || q.sun)) return;
    // Sparks thrown up out of the pocket, falling back.
    const n = q.sun ? 84 : 40;
    const T = ((now - q.t0) / 1000) * 1.25;
    ctx.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      const life = 0.45 + 0.55 * rnd(i + q.seed * 97, 1);
      const v = u / life;
      if (v >= 1) continue;
      const an = rnd(i + q.seed * 97, 2) * TAU;
      const sp = r * (5 + 15 * rnd(i + q.seed * 97, 3)) * (q.sun ? 1.25 : 0.9);
      const vx = Math.cos(an) * sp;
      const vy = Math.sin(an) * sp * 0.72 - r * (q.sun ? 9 : 7);
      const G = r * 26;
      const x = q.x + vx * T;
      const y = q.y + vy * T + 0.5 * G * T * T;
      const dt = 0.035;
      ctx.globalAlpha = (1 - v) * (1 - v * 0.4);
      ctx.strokeStyle = rgba(q.sun ? FIRE[(rnd(i, 5) * 2.4) | 0] : rnd(i, 5) < 0.5 ? COSMIC.white : q.rgb, 1);
      ctx.lineWidth = r * (0.06 + 0.09 * rnd(i, 6)) * (1 - 0.6 * v);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - vx * dt, y - (vy + G * T) * dt);
      ctx.stroke();
    }
  }

  return {
    note,
    pocket,
    sunlight,
    /** The pockets' numbers have just changed: a flash on each, from the near rings to the far. */
    flare(g, on, now) {
      const spots = WALL_LABELS.map((L) => labelSpot(g, L)).sort((a, b) => b.y - a.y);
      flareAt = { spots, on, t0: now };
    },
    /** Trails, under the balls. */
    trails(ctx, states, r, now, still) {
      for (const st of states) if (st.trail && st.trail.length) trail(ctx, st, r, now, still);
    },
    /** Pockets, over everything on the board. */
    bursts(ctx, g, now, still) {
      for (let i = bursts.length - 1; i >= 0; i--) {
        const q = bursts[i];
        if (!(now >= q.t0 && now - q.t0 < q.ms)) bursts.splice(i, 1);
      }
      for (const q of bursts) burst(ctx, g, q, now, still);
      if (!flareAt) return;
      const ms = flareAt.on ? 900 : 420;
      let any = false;
      flareAt.spots.forEach((s, i) => {
        const u = (now - flareAt.t0 - (flareAt.on && !still ? i * 45 : 0)) / ms;
        if (u < 1) any = true;
        if (!(u >= 0 && u < 1)) return;
        const f = (1 - u) * (1 - u) * (flareAt.on ? 1 : 0.5);
        const w = s.size * (1.5 + 1.6 * u);
        put(ctx, [255, 150, 40], s.x, s.y, w * 2.2, w * 1.2, 0.8 * f);
        put(ctx, [255, 240, 190], s.x, s.y, w * 1.1, w * 0.55, f);
      });
      if (!any || now < flareAt.t0) flareAt = null;
    },
    put,
    clear() {
      bursts.length = 0;
      flareAt = null;
    },
    dispose() {
      for (const cv of dots.values()) cv.width = cv.height = 0;
      dots.clear();
      bursts.length = 0;
    },
  };
}
