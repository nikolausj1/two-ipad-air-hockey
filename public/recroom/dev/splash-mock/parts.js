// Splash options: what the five share. Easing, the lockup and the green drawn from plain numbers,
// the landing on Home's band, a camera that matches the minis' stage, and fitting a model to a box.
// Every draw is a pure function of the option's time, so any moment can be frozen.

export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const mix = (a, b, t) => a + (b - a) * t;
export const DEG = Math.PI / 180;

/** 0..1 along [start, start + dur]. */
export const span = (t, start, dur) => clamp((t - start) / dur);

export function bezier(x1, y1, x2, y2) {
  const f = (a, b, s) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0, hi = 1;
    for (let i = 0; i < 22; i++) { const m = (lo + hi) / 2; if (f(x1, x2, m) < x) lo = m; else hi = m; }
    return f(y1, y2, (lo + hi) / 2);
  };
}
export const outCubic = (u) => 1 - (1 - u) ** 3;
export const outExpo = (u) => (u >= 1 ? 1 : 1 - 2 ** (-10 * u));
export const inCubic = (u) => u ** 3;
export const smooth = (u) => u * u * (3 - 2 * u);
export const outBack = (u, s = 1.6) => 1 + (s + 1) * (u - 1) ** 3 + s * (u - 1) ** 2;
export function outBounce(u) {
  if (u < 0.5) return (u / 0.5) ** 2;
  if (u < 0.82) return 1 - 0.13 * (1 - ((u - 0.66) / 0.16) ** 2);
  return 1 - 0.025 * (1 - ((u - 0.91) / 0.09) ** 2);
}
const TRAVEL = bezier(0.7, -0.1, 0.16, 1);   // a small dip, then away, then a long settle
const PULL = bezier(0.72, 0, 0.16, 1);
const STRETCH = bezier(0.66, 0, 0.12, 1);

// ------------------------------------------------------------------------------ drawing

/** x, y: the word's top left; k: its size against Home's. clip: show only what is above this screen y. */
export function drawWord(c, x, y, k, alpha = 1, clip = null) {
  const s = c.el.word.style;
  s.transform = `translate(${x}px, ${y}px) scale(${k})`;
  s.opacity = alpha;
  s.clipPath = clip == null ? 'none' : `inset(-20% -5% ${clamp(((y + c.home.fs * k * 1.1 - clip) / k) / c.home.fs, 0, 1.3) * 100 - 10}% -5%)`;
}
export function drawBar(c, i, b, alpha = 1, skew = 0) {
  const s = c.el.bars[i].style;
  s.opacity = b.w <= 0 || b.h <= 0 ? 0 : alpha;
  s.transform = `translate(${b.x}px, ${b.y}px) skewX(${skew}deg) scale(${b.w / 100}, ${b.h / 10})`;
  const r = b.r || 0;
  s.borderRadius = r ? `${(r * 100) / Math.max(b.w, 1)}px / ${(r * 10) / b.h}px` : '0';
}
/** The green covers the screen down to y; whatever is inside it (the 3D) stays still and is wiped with it. */
export function drawEdge(c, y, shade = 0) {
  c.el.curtain.style.transform = `translateY(${y - c.H}px)`;
  c.el.inner.style.transform = `translateY(${c.H - y}px)`;
  c.el.shade.style.transform = `translateY(${y - 1}px)`;
  c.el.shade.style.opacity = shade;
}

// ------------------------------------------------------------------------------ the lockup

/** The small lockup centred on cx, cy: the word with three short stripes as wide as it. */
export function lockup(c, cx, cy, k) {
  const em = c.home.fs * k, w = c.home.wordW * k, top = cy - em * 0.7;
  const bars = [0, 1, 2].map((i) => ({ x: cx - w / 2, y: top + em * (1.13 + i * 0.12), w, h: em * 0.075, r: em * 0.037 }));
  return { x: cx - w / 2, y: top, k, w, em, cx, bars, bottom: bars[2].y + bars[2].h };
}
/** The size the lockup opens at: a good share of the screen's width, always a little under Home's. */
export const openSize = (c, share = 0.54) => Math.min(0.85, (share * c.W) / c.home.wordW);

/** The lockup arriving, from flat green. Done by 400 ms. */
export function lockupIn(c, L, t) {
  const a = smooth(span(t, 20, 230)), z = mix(0.9, 1, outCubic(span(t, 20, 380)));
  drawWord(c, L.cx - (L.w * z) / 2, L.y + (L.em * (1 - z)) / 2 + L.em * 0.1 * (1 - outCubic(span(t, 20, 380))), L.k * z, a);
  for (let i = 0; i < 3; i++) {
    const u = outExpo(span(t, 90 + i * 45, 300)), b = L.bars[i];
    drawBar(c, i, { ...b, x: L.cx - (b.w * u) / 2, w: b.w * u });
  }
  drawEdge(c, c.H);
}

/** From a lockup (or any bars) to Home's band: the word grows into place, the stripes run out to the
    edges one after another, and the green's lower edge comes up to meet them. dur is about 720 ms. */
export function land(c, L, t, start, dur = 720) {
  const H = c.home, p = TRAVEL(span(t, start, dur));
  drawWord(c, mix(L.x, H.word.x, p), mix(L.y, H.word.y, p), mix(L.k, 1, p));
  let low = 0;
  for (let i = 0; i < 3; i++) {
    const a = L.bars[i], b = H.bars[i];
    const wide = STRETCH(span(t, start - 60 + i * 45, dur * 0.72)), up = TRAVEL(span(t, start, dur));
    const x0 = mix(a.x, b.x, wide), x1 = mix(a.x + a.w, b.x + b.w, wide), y = mix(a.y, b.y, up), h = mix(a.h, b.h, up);
    drawBar(c, i, { x: x0, y, w: x1 - x0, h, r: (a.r || 0) * (1 - wide) });
    low = y + h;
  }
  const e = PULL(span(t, start + 20, dur - 20));
  drawEdge(c, Math.max(mix(c.H, H.edge, e), low + (H.edge - H.bars[2].y - H.bars[2].h)), smooth(clamp(e * 6)) * (1 - smooth(span(t, start + dur * 0.55, dur * 0.45))));
}
/** The last moment: everything already sits on Home's own band, so fading it out only brings in the tagline. */
export const handOver = (c, t, end, dur = 180) => { c.el.splash.style.opacity = 1 - smooth(span(t, end - dur, dur - 8)); };

// ------------------------------------------------------------------------------ glows behind the 3D (plain CSS gradients)

export function makeGlows(c, list) {
  c.el.glows.textContent = '';
  return list.map((g) => {
    const e = document.createElement('div');
    e.className = 'glow';
    e.style.width = g.w + 'px'; e.style.height = g.h + 'px'; e.style.background = g.bg;
    if (g.mask) { e.style.webkitMaskImage = g.mask; e.style.maskImage = g.mask; }
    if (g.clip) e.style.clipPath = g.clip;
    c.el.glows.appendChild(e);
    return { ...g, e };
  });
}
export const drawGlow = (g, x, y, k, alpha) => { g.e.style.transform = `translate(${x}px, ${y}px) scale(${k})`; g.e.style.opacity = alpha; };

// ------------------------------------------------------------------------------ the camera (the same sums as the minis' stage)

export function lens(c, { eye, target, fov }) {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(...a); return a.map((v) => v / l); };
  const f = norm(sub(target, eye)), r = norm(cross(f, [0, 1, 0])), u = cross(r, f), px = c.H / 2 / Math.tan((fov * DEG) / 2);
  return {
    project(p) { const d = sub(p, eye), z = dot(d, f); return { x: c.W / 2 + (dot(d, r) / z) * px, y: c.H / 2 - (dot(d, u) / z) * px, scale: px / z }; },
    /** The point of the floor (y = 0) seen at a screen point. */
    floor(x, y) {
      const a = (x - c.W / 2) / px, b = (c.H / 2 - y) / px, d = [0, 1, 2].map((i) => f[i] + r[i] * a + u[i] * b), t = -eye[1] / d[1];
      return [eye[0] + d[0] * t, 0, eye[2] + d[2] * t];
    },
  };
}
export const orbit = (target, dist, pitch, fov) => ({ target, fov, eye: [target[0], target[1] + dist * Math.sin(pitch), target[2] + dist * Math.cos(pitch)] });

/** A model's outline on screen, in its own metres, turned by yaw and seen from pitch. */
export function outline(model, yaw, pitch) {
  const b = model.bounds, cy = Math.cos(yaw), sy = Math.sin(yaw), o = { x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9 };
  for (let i = 0; i < 8; i++) {
    const x = i & 1 ? b.max[0] : b.min[0], y = i & 2 ? b.max[1] : Math.max(0, b.min[1]), z = i & 4 ? b.max[2] : b.min[2];
    const X = cy * x + sy * z, Z = -sy * x + cy * z, Y = y * Math.cos(pitch) - Z * Math.sin(pitch);
    o.x0 = Math.min(o.x0, X); o.x1 = Math.max(o.x1, X); o.y0 = Math.min(o.y0, Y); o.y1 = Math.max(o.y1, Y);
  }
  o.w = o.x1 - o.x0; o.h = o.y1 - o.y0;
  return o;
}

/** A stage on its own canvas, off until its option plays. The clock is ours: items never run by
    themselves. One item is marked as playing at speed 0, which keeps the kit drawing on every frame. */
export function makeStage(c, { items, extras, camera, light, floor }) {
  const canvas = document.createElement('canvas');
  c.el.inner.appendChild(canvas);
  const s = c.minis.stage(canvas, { items: items.map((d, i) => (i ? d : { ...d, playing: true, speed: 0, phase: d.at ?? c.minis.model(d.game).rest })), extras, camera, light, floor });
  s.pause();
  return s;
}
/** Set an item from our clock; `at` works for the kept-awake one too. */
export function setItem(s, id, first, { pos, yaw, scale, at }) {
  const p = { pos, yaw, scale };
  if (at != null) { if (first) p.loopClock = at; else p.at = at; }
  s.item(id, p);
}

export const SHOWROOM = {
  key: { dir: [-0.42, 0.9, 0.55], color: [2.6, 2.3, 1.85] }, rim: { dir: [0.8, 0.4, -0.6], color: [1.5, 1.45, 1.2] },
  sky: [0.3, 0.33, 0.33], ground: [0.12, 0.17, 0.14], env: 'studio', envGain: 1, shadow: 0.62, soft: 0.09,
};
