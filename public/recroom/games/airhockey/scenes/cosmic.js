// Air Hockey scene "Cosmic": the neon rink over deep space, in Rec Room's blacklight family.
//
// A sheet of black glass over a nebula (cosmic-sky.js), the rink's lines as neon tubes with their
// reflection in the glass, a gunmetal frame with a magenta and a cyan tube let into it, goals
// that are portals, a puck like a small comet and neon-ringed glossy mallets.
// The interface is docs/rec-room/CONTRACT-airhockey-scenes.md, section 3.
//
// Static: the sky (kept for the module, by screen, so the seam-gap slider and a scene change do
// not paint it again), the lines and the frame, all in the view's background canvas.
// Moving: the galaxy's slow turn, a few dozen twinkling stars, a shooting star, light running down
// the tubes, the portals, the trail and its dust. All of it from sprites made once per layout.
//
// The living sky (COSMIC_MOTION): the background canvas then holds a black sky with the far stars,
// the lines and the frame, and `under` adds the moving nebula on top as light, from a small WebGL
// canvas (cosmic-sky.js, createNebula) that a mask keeps off the frame and out of its shadow. The
// near stars, the twinkling ones, the galaxy and the shooting stars are sprites. Everything in the
// sky runs on Date.now(), the one clock two iPads share. Without WebGL2 the clouds stay still and
// the rest moves; with reduced motion, or at 0, the sky is the older one, painted once.

import { paintNebula, paintGalaxy, eachStar, STAR_RGB, createNebula, shootingStar } from './cosmic-sky.js';

/** How much the sky moves: 1 as shipped, 0 the still sky, 2 twice the speed and depth. */
export let COSMIC_MOTION = 1;
/** For the dev page; takes effect when the next view is built. */
export function setCosmicMotion(n) {
  if (Number.isFinite(n)) COSMIC_MOTION = Math.max(0, n);
}
const stillWanted = () => {
  try {
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};

const TAU = Math.PI * 2;
const CYAN = '64,236,255';
const MAG = '255,62,206';
const VIO = '150,104,255';
const UV = '232,255,74';
const SIDE_RGB = { host: '255,122,69', guest: '79,209,255' };
const SIDE_HOT = { host: '#ffe9d8', guest: '#e6faff' };

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const outCubic = (t) => 1 - Math.pow(1 - t, 3);

// The few big stars, placed by hand: p, q (table widths from the middle of the seam), size, tint.
// They stay out of the middle of each half, where the puck is served.
const BIG = [
  [-0.37, 0.22, 1.0, 0], [0.41, 0.5, 0.62, 4], [-0.21, 0.63, 0.56, 1], [0.27, 0.93, 0.85, 3], [-0.42, 1.02, 0.6, 2],
  [0.36, -0.17, 0.72, 2], [-0.4, -0.52, 0.66, 3], [0.2, -0.64, 0.56, 1], [-0.28, -0.9, 0.9, 0], [0.43, -1.08, 0.6, 4],
  [-0.62, 0.06, 0.8, 0], [0.66, -0.34, 0.9, 4], [0.74, 0.4, 0.7, 3], [-0.8, -0.5, 0.75, 1], [-0.95, 0.42, 0.8, 4], [1.05, -0.1, 0.8, 0],
];

// --- shared between views -------------------------------------------------------
let sky = null; // the last sky painted: { key, cv (device px), tw (the stars that twinkle) }
let galaxy = null; // { px, cv }
let nebula; // the WebGL clouds, one for every view: undefined not tried, null not to be had
let nebulaUsers = 0;
let nebulaDrop = 0;
// Sprites by layout, newest first. Dropped ones are left to the garbage collector: a view that is
// still on the screen may be drawing with them.
const sets = [];

const mk = (w, h) => {
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.ceil(w));
  cv.height = Math.max(1, Math.ceil(h));
  return cv;
};

// A soft round light: a tight core and a wide faint skirt.
function glowDot(px, rgb, core) {
  const cv = mk(px, px);
  const c = cv.getContext('2d');
  const h = px / 2;
  const g = c.createRadialGradient(h, h, 0, h, h, h);
  g.addColorStop(0, `rgba(${core || rgb},1)`);
  g.addColorStop(0.1, `rgba(${core || rgb},0.8)`);
  g.addColorStop(0.22, `rgba(${rgb},0.42)`);
  g.addColorStop(0.45, `rgba(${rgb},0.13)`);
  g.addColorStop(0.72, `rgba(${rgb},0.035)`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  c.fillStyle = g;
  c.fillRect(0, 0, px, px);
  return cv;
}

// A bright star with four soft spikes (and four short ones between them).
function spikeStar(px, rgb) {
  const cv = glowDot(px, rgb, '255,255,255');
  const c = cv.getContext('2d');
  const h = px / 2;
  const base = mk(px, px);
  const b = base.getContext('2d');
  b.globalAlpha = 0.5;
  b.drawImage(cv, px * 0.2, px * 0.2, px * 0.6, px * 0.6);
  c.clearRect(0, 0, px, px);
  c.drawImage(base, 0, 0);
  base.width = 0;
  c.globalCompositeOperation = 'lighter';
  c.translate(h, h);
  for (let i = 0; i < 8; i++) {
    const long = i % 2 === 0;
    const len = h * (long ? 0.98 : 0.36);
    const w = px * (long ? 0.011 : 0.009);
    const g = c.createLinearGradient(0, 0, len, 0);
    g.addColorStop(0, `rgba(255,255,255,${long ? 0.95 : 0.5})`);
    g.addColorStop(0.25, `rgba(${rgb},${long ? 0.42 : 0.2})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    c.fillStyle = g;
    c.save();
    c.rotate((i * Math.PI) / 4);
    c.beginPath();
    c.moveTo(0, -w);
    c.lineTo(len, 0);
    c.lineTo(0, w);
    c.fill();
    c.restore();
  }
  c.fillStyle = '#fff';
  c.beginPath();
  c.arc(0, 0, px * 0.017, 0, TAU);
  c.fill();
  return cv;
}

// --- neon -----------------------------------------------------------------------
// One tube: bloom from a stack of additive strokes, the coloured glass, the white-hot gas.
// `path` adds the subpath; `col` is a stroke style, `w` the tube's width in px, `k` its power.
// `reach` is how far the bloom goes, in tube widths.
function neon(c, path, col, w, k = 1, hot = 'rgba(255,255,255,0.92)', reach = 24) {
  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.strokeStyle = col;
  c.globalCompositeOperation = 'lighter';
  for (let i = 18; i >= 1; i--) {
    const j = i * 0.61;
    c.lineWidth = w * (1 + (reach * j * j) / 121);
    c.globalAlpha = k * 0.62 * (0.012 + 0.2 / (j * j * 0.55 + 1.6));
    c.beginPath();
    path(c);
    c.stroke();
  }
  if (k <= 0.3) { // a reflection: light without a tube
    c.restore();
    return;
  }
  c.globalCompositeOperation = 'source-over';
  c.globalAlpha = Math.min(1, 0.35 + 0.65 * k);
  c.lineWidth = w;
  c.beginPath();
  path(c);
  c.stroke();
  c.strokeStyle = hot;
  c.globalAlpha = Math.min(1, 0.95 * k);
  c.lineWidth = w * 0.42;
  c.stroke();
  c.restore();
}

// A tube that changes from one colour to the other across the box x, y, w, h. Each colour is
// drawn whole on a spare canvas and faded across: stroking the bloom with a gradient would add up
// the browser's dithering, layer on layer, into a visible grid. ax..by is the fade's axis (box px).
function neonFade(c, dpr, box, axis, path, rgbA, rgbB, w, k) {
  const [x, y, bw, bh] = box;
  const cv = mk(bw * dpr, bh * dpr);
  const t = cv.getContext('2d');
  for (let i = 0; i < 2; i++) {
    t.setTransform(1, 0, 0, 1, 0, 0);
    t.globalCompositeOperation = 'source-over';
    t.clearRect(0, 0, cv.width, cv.height);
    t.setTransform(dpr, 0, 0, dpr, -x * dpr, -y * dpr);
    neon(t, path, `rgb(${i ? rgbB : rgbA})`, w, k);
    t.globalCompositeOperation = 'destination-in';
    const g = t.createLinearGradient(x + axis[0], y + axis[1], x + axis[2], y + axis[3]);
    g.addColorStop(0.12, `rgba(0,0,0,${i ? 0 : 1})`);
    g.addColorStop(0.88, `rgba(0,0,0,${i ? 1 : 0})`);
    t.fillStyle = g;
    t.fillRect(x, y, bw, bh);
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.drawImage(cv, x, y, cv.width / dpr, cv.height / dpr);
    c.restore();
  }
  cv.width = 0;
}

// Neon seven-ish: each digit is bent from one or two tubes. Unit box, 1 tall, centred.
const DIGIT = {
  0: (c) => { c.moveTo(-0.27, -0.2); c.arc(0, -0.2, 0.27, Math.PI, 0); c.lineTo(0.27, 0.2); c.arc(0, 0.2, 0.27, 0, Math.PI); c.closePath(); },
  1: (c) => { c.moveTo(-0.15, -0.3); c.lineTo(0.05, -0.47); c.lineTo(0.05, 0.47); },
  2: (c) => { c.arc(0, -0.2, 0.27, Math.PI * 1.02, Math.PI * 2.2); c.lineTo(-0.27, 0.47); c.lineTo(0.28, 0.47); },
  3: (c) => { c.arc(-0.01, -0.235, 0.235, Math.PI * 1.12, Math.PI * 2.5); c.arc(-0.01, 0.215, 0.255, Math.PI * 1.5, Math.PI * 2.88); },
  4: (c) => { c.moveTo(0.12, 0.47); c.lineTo(0.12, -0.47); c.lineTo(-0.29, 0.2); c.lineTo(0.3, 0.2); },
  5: (c) => { c.moveTo(0.24, -0.47); c.lineTo(-0.2, -0.47); c.lineTo(-0.235, -0.04); c.arc(-0.01, 0.19, 0.28, Math.PI * 1.24, Math.PI * 2.84); },
  6: (c) => { c.moveTo(0.17, -0.47); c.quadraticCurveTo(-0.27, -0.2, -0.27, 0.2); c.arc(0, 0.2, 0.27, Math.PI, -Math.PI, true); },
  7: (c) => { c.moveTo(-0.27, -0.47); c.lineTo(0.27, -0.47); c.lineTo(-0.08, 0.47); },
  8: (c) => { c.moveTo(0.22, -0.25); c.arc(0, -0.25, 0.22, 0, TAU); c.moveTo(0.265, 0.21); c.arc(0, 0.21, 0.262, 0, TAU); },
  9: (c) => { c.moveTo(-0.17, 0.47); c.quadraticCurveTo(0.27, 0.2, 0.27, -0.2); c.arc(0, -0.2, 0.27, 0, -TAU, true); },
};

export function createSkin() {
  let S = null; // everything built for the current layout
  let warnT = -1e9; // glitch mode: the last warning
  let skyTop = 0; // where the top of the sky's bitmap sits on this screen, px
  const motion = stillWanted() ? 0 : COSMIC_MOTION;
  let live = false; // the clouds are the moving ones
  let holds = false; // this view counts as a user of the WebGL clouds
  const win = [0, 0, 0, 0];
  const shot = {};
  // The clouds are drawn a few times a second and cross-faded: handing a WebGL picture to a 2D
  // canvas makes the browser wait for the GPU, whatever its size, so it must not happen every frame.
  const KEY = 0.25; // seconds between two pictures; both screens use the same moments
  const keys = [{ cv: null, k: -1 }, { cv: null, k: -1 }];
  let mask = null; // where the clouds show
  let since = 0; // when the clouds were first drawn: they come up softly
  let stars = null; // the stars drawn live (paintLiveSky)
  const dust = { n: 40, i: 0, x: new Float32Array(56), y: new Float32Array(56), vx: new Float32Array(56), vy: new Float32Array(56), t: new Float32Array(56), c: new Uint8Array(56), carry: 0 };
  let seed = 1234567;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const kicks = { n: 6, i: 0, x: new Float32Array(6), y: new Float32Array(6), t: new Float64Array(6).fill(-1e9), s: new Float32Array(6) };

  // Stretchable glow strip for a rail tube: a soft line across, faded at both ends along.
  function strip(rgb, vertical) {
    const cv = vertical ? mk(48, 128) : mk(128, 48);
    const c = cv.getContext('2d');
    const g = vertical ? c.createLinearGradient(0, 0, 48, 0) : c.createLinearGradient(0, 0, 0, 48);
    for (let i = 0; i <= 16; i++) {
      const d = Math.abs(i / 16 - 0.5) * 2;
      g.addColorStop(i / 16, `rgba(${rgb},${(0.85 * Math.pow(1 - d, 2.6)).toFixed(3)})`);
    }
    c.fillStyle = g;
    c.fillRect(0, 0, cv.width, cv.height);
    c.globalCompositeOperation = 'destination-in';
    const f = vertical ? c.createLinearGradient(0, 0, 0, 128) : c.createLinearGradient(0, 0, 128, 0);
    f.addColorStop(0, 'rgba(0,0,0,0)');
    f.addColorStop(0.08, 'rgba(0,0,0,1)');
    f.addColorStop(0.92, 'rgba(0,0,0,1)');
    f.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = f;
    c.fillRect(0, 0, cv.width, cv.height);
    return cv;
  }

  // The light a portal throws on the glass: half a disc of rings and streaks, flat side at the
  // top (y 0 is the goal line), 2 wide by 1 tall in units of the canvas height.
  function spillSprite(rgb, hot, h) {
    const cv = mk(h * 2, h);
    const c = cv.getContext('2d');
    c.scale(h, h);
    c.translate(1, 0);
    let g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(${rgb},0.95)`);
    g.addColorStop(0.3, `rgba(${rgb},0.5)`);
    g.addColorStop(0.62, `rgba(${rgb},0.16)`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    c.fillStyle = g;
    c.fillRect(-1, 0, 2, 1);
    c.globalCompositeOperation = 'lighter';
    // Streaks falling in.
    let s = 991;
    const r = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < 70; i++) {
      const a = r() * Math.PI;
      const r0 = 0.2 + r() * 0.45;
      const r1 = Math.min(0.97, r0 + 0.08 + r() * 0.32);
      const w = 0.004 + r() * 0.012;
      g = c.createLinearGradient(Math.cos(a) * r0, Math.sin(a) * r0, Math.cos(a + 0.16) * r1, Math.sin(a + 0.16) * r1);
      g.addColorStop(0, `rgba(${hot},${0.04 + r() * 0.1})`);
      g.addColorStop(1, `rgba(${rgb},0)`);
      c.strokeStyle = g;
      c.lineWidth = w;
      c.beginPath();
      c.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
      c.quadraticCurveTo(Math.cos(a + 0.05) * (r0 + r1) * 0.5, Math.sin(a + 0.05) * (r0 + r1) * 0.5, Math.cos(a + 0.16) * r1, Math.sin(a + 0.16) * r1);
      c.stroke();
    }
    return cv;
  }

  // The energy inside the slot: soft clouds of light that tile from left to right.
  function slotSprite(api, rgb, hot) {
    const w = 256; // one period; the canvas holds two, so a window can slide along it
    const h = 32;
    const cv = mk(w * 2, h);
    const c = cv.getContext('2d');
    c.globalCompositeOperation = 'lighter';
    const r = api.rng(rgb.length * 977 + rgb.charCodeAt(0));
    for (let i = 0; i < 26; i++) {
      const x = r() * w;
      const y = h * (0.35 + r() * 0.75);
      const rx = 24 + r() * 46;
      const ry = 9 + r() * 14;
      const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
      const white = r() < 0.3;
      g.addColorStop(0, `rgba(${white ? hot : rgb},${white ? 0.34 : 0.4})`);
      g.addColorStop(0.5, `rgba(${rgb},0.13)`);
      g.addColorStop(1, `rgba(${rgb},0)`);
      c.fillStyle = g;
      for (const o of [-w, 0, w, w * 2]) {
        c.save();
        c.translate(x + o, y);
        c.scale(rx, ry);
        c.fillRect(-1, -1, 2, 2);
        c.restore();
      }
    }
    return cv;
  }

  function raySprite(rgb) {
    const w = 512;
    const h = 256;
    const cv = mk(w, h);
    const c = cv.getContext('2d');
    c.translate(w / 2, 0);
    let s = 31;
    const r = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
    c.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 30; i++) {
      const a = Math.PI * (0.05 + 0.9 * ((i + r() * 0.9) / 30));
      const half = 0.006 + r() * 0.022;
      const g = c.createRadialGradient(0, 0, 0, 0, 0, h * (0.55 + r() * 0.45));
      g.addColorStop(0, `rgba(255,255,255,${0.35 + r() * 0.2})`);
      g.addColorStop(0.18, `rgba(${rgb},0.34)`);
      g.addColorStop(1, `rgba(${rgb},0)`);
      c.fillStyle = g;
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(Math.cos(a - half) * h * 1.2, Math.sin(a - half) * h * 1.2);
      c.lineTo(Math.cos(a + half) * h * 1.2, Math.sin(a + half) * h * 1.2);
      c.fill();
    }
    return cv;
  }

  // --- pieces ----------------------------------------------------------------------
  function malletBody(c, cx, cy, r, rgb, side, dpr) {
    // Light thrown on the glass, then a contact shadow, then the disc.
    c.save();
    let g = c.createRadialGradient(cx, cy, r * 0.8, cx, cy, r * 1.62);
    g.addColorStop(0, `rgba(${rgb},0.55)`);
    g.addColorStop(0.35, `rgba(${rgb},0.2)`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    c.fillStyle = g;
    c.beginPath();
    c.arc(cx, cy, r * 1.65, 0, TAU);
    c.fill();
    c.shadowColor = 'rgba(0,0,8,0.85)';
    c.shadowBlur = r * 0.38 * dpr;
    c.shadowOffsetX = r * 0.09 * dpr;
    c.shadowOffsetY = r * 0.17 * dpr;
    c.fillStyle = '#05030d';
    c.beginPath();
    c.arc(cx, cy, r, 0, TAU);
    c.fill();
    c.restore();
    const host = side === 'host';
    // Glossy dish, darker toward the middle well, lit from the top left.
    g = c.createRadialGradient(cx - r * 0.42, cy - r * 0.5, r * 0.05, cx, cy, r * 1.06);
    g.addColorStop(0, host ? '#ff9258' : '#5ccbff');
    g.addColorStop(0.3, host ? '#ff7432' : '#2fb6f2');
    g.addColorStop(0.68, host ? '#c23d0c' : '#0d6fb4');
    g.addColorStop(1, host ? '#5a1406' : '#062f5c');
    c.fillStyle = g;
    c.beginPath();
    c.arc(cx, cy, r * 0.985, 0, TAU);
    c.fill();
    // Rim light from the rails: magenta on the left, cyan on the right.
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.lineWidth = r * 0.07;
    g = c.createLinearGradient(cx - r, cy, cx + r, cy);
    g.addColorStop(0, `rgba(${MAG},0.5)`);
    g.addColorStop(0.35, `rgba(${MAG},0)`);
    g.addColorStop(0.65, `rgba(${CYAN},0)`);
    g.addColorStop(1, `rgba(${CYAN},0.3)`);
    c.strokeStyle = g;
    c.beginPath();
    c.arc(cx, cy, r * 0.95, 0, TAU);
    c.stroke();
    c.restore();
    // The neon ring let into the dish.
    c.strokeStyle = 'rgba(8,2,16,0.6)';
    c.lineWidth = r * 0.2;
    c.beginPath();
    c.arc(cx, cy, r * 0.79, 0, TAU);
    c.stroke();
    neon(c, (k) => k.arc(cx, cy, r * 0.79, 0, TAU), `rgb(${rgb})`, Math.max(1.6, r * 0.095), 0.8, SIDE_HOT[side], 7);
    // Well round the knob.
    g = c.createRadialGradient(cx, cy, r * 0.36, cx, cy, r * 0.66);
    g.addColorStop(0, 'rgba(10,2,16,0.75)');
    g.addColorStop(1, 'rgba(10,2,16,0)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(cx, cy, r * 0.66, 0, TAU);
    c.fill();
    // Two window reflections on the lacquer.
    c.save();
    c.beginPath();
    c.arc(cx, cy, r * 0.95, 0, TAU);
    c.clip();
    c.lineCap = 'round';
    c.strokeStyle = 'rgba(255,255,255,0.5)';
    c.lineWidth = r * 0.055;
    c.beginPath();
    c.arc(cx, cy, r * 0.915, Math.PI * 1.13, Math.PI * 1.47);
    c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.16)';
    c.beginPath();
    c.arc(cx, cy, r * 0.915, Math.PI * 0.18, Math.PI * 0.4);
    c.stroke();
    c.restore();
  }

  function malletKnob(c, cx, cy, r, rgb, side, dpr) {
    const host = side === 'host';
    const k = r * 0.43;
    c.save();
    c.shadowColor = 'rgba(0,0,8,0.8)';
    c.shadowBlur = r * 0.22 * dpr;
    c.shadowOffsetX = r * 0.05 * dpr;
    c.shadowOffsetY = r * 0.1 * dpr;
    c.fillStyle = '#05030d';
    c.beginPath();
    c.arc(cx, cy, k, 0, TAU);
    c.fill();
    c.restore();
    let g = c.createRadialGradient(cx - k * 0.32, cy - k * 0.4, k * 0.04, cx, cy, k * 1.02);
    g.addColorStop(0, host ? '#ffd9bd' : '#d6f7ff');
    g.addColorStop(0.28, host ? '#ff8f55' : '#5fd0ff');
    g.addColorStop(0.72, host ? '#e0500f' : '#1287cf');
    g.addColorStop(1, host ? '#7d1f04' : '#07407c');
    c.fillStyle = g;
    c.beginPath();
    c.arc(cx, cy, k, 0, TAU);
    c.fill();
    c.strokeStyle = `rgba(${rgb},0.9)`;
    c.lineWidth = Math.max(1, r * 0.03);
    c.beginPath();
    c.arc(cx, cy, k - c.lineWidth * 0.5, 0, TAU);
    c.stroke();
    // Highlight with a soft lower edge, and a glint.
    c.save();
    c.translate(cx - k * 0.28, cy - k * 0.42);
    c.rotate(-0.6);
    c.scale(1, 0.58);
    g = c.createRadialGradient(0, 0, 0, 0, 0, k * 0.42);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.7)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(-k, -k, k * 2, k * 2);
    c.restore();
    c.strokeStyle = 'rgba(255,255,255,0.28)';
    c.lineWidth = Math.max(0.8, r * 0.025);
    c.lineCap = 'round';
    c.beginPath();
    c.arc(cx, cy, k * 0.8, Math.PI * 0.15, Math.PI * 0.45);
    c.stroke();
  }

  // --- the static table --------------------------------------------------------------
  function paintStars(api, c, n, top, bottom) {
    const { screenW, screenH, scale, X0, Y0, kx, ky, W, H, G, u, dpr, rx, ry, rw, rh } = api;
    const mid = H + G / 2;
    const toP = (x) => ((x - X0) / kx - W / 2) / W;
    const toQ = (y) => ((y - Y0) / ky - mid) / W;
    const U = W * scale;
    const px = 1 / dpr;
    const tw = { n: 0, max: 40, x: new Float32Array(64), y: new Float32Array(64), r: new Float32Array(64), f: new Float32Array(64), v: new Float32Array(64), c: new Uint8Array(64) };
    let far = 0;
    c.save();
    c.globalCompositeOperation = 'lighter';
    const put = (p, q, m, tint, sd) => {
      const x = X0 + kx * (W / 2 + p * W);
      const y = Y0 + ky * (mid + q * W);
      const inside = x > rx && x < rx + rw && y < ry + rh && (!api.solo || y > ry);
      if (!inside && sd < 0.45) return; // thinner outside the table
      const i = clamp(Math.floor(((p - n.p0) / (n.p1 - n.p0)) * n.w), 0, n.w - 1);
      const j = clamp(Math.floor(((q - n.q0) / (n.q1 - n.q0)) * n.h), 0, n.h - 1);
      const tr = n.dim[j * n.w + i] / 255;
      const a = (0.14 + 0.95 * Math.pow(m, 0.5)) * tr;
      if (a < 0.05) return;
      if (m < 0.42) {
        c.globalAlpha = Math.min(1, a * 1.15);
        c.fillStyle = S.starCol[tint];
        const z = Math.max(px, (0.55 + m * 2) * Math.max(0.75, u));
        c.fillRect(x - z / 2, y - z / 2, z, z);
      } else {
        const z = (0.6 + 7.4 * m) * Math.max(0.58, u);
        c.globalAlpha = Math.min(1, 0.45 + a * 0.6);
        c.drawImage(S.starSpr[tint], x - z, y - z, z * 2, z * 2);
        far++;
        if (tw.n < tw.max && far % 8 === 0) {
          tw.x[tw.n] = x;
          tw.y[tw.n] = y - top;
          tw.r[tw.n] = z * 1.35;
          tw.f[tw.n] = sd * TAU;
          tw.v[tw.n] = 0.0011 + 0.0021 * ((sd * 7.13) % 1);
          tw.c[tw.n] = tint;
          tw.n++;
        }
      }
    };
    eachStar(toP(0), toP(screenW), toQ(top), toQ(bottom), 24, put);
    for (const [p, q, z, tint] of BIG) {
      const x = X0 + kx * (W / 2 + p * W);
      const y = Y0 + ky * (mid + q * W);
      const s = U * 0.052 * z;
      if (x < -s || x > screenW + s || y < top - s || y > bottom + s) continue;
      c.globalAlpha = 0.95;
      c.drawImage(S.big[tint % 2 ? 'a' : 'b'], x - s, y - s, s * 2, s * 2);
    }
    c.restore();
    return tw;
  }

  // Where the nebula shows, as a small picture of the screen: not on the frame, weaker in the
  // frame's shadow and outside the table. The same shadow and dimming as paintGlass and paintSky.
  function skyMask(api, w, h) {
    const { screenW, screenH, fw, framePath, rx, rw, scale, G, goals, goalW0, ry, rh } = api;
    const cv = mk(w, h);
    const c = cv.getContext('2d');
    c.fillStyle = '#808080';
    c.fillRect(0, 0, w, h);
    c.scale(w / screenW, h / screenH);
    c.save();
    c.beginPath();
    framePath(c, 0);
    c.clip();
    c.fillStyle = '#fff';
    c.fillRect(0, 0, screenW, screenH);
    c.shadowColor = 'rgba(0,0,0,0.85)';
    c.shadowBlur = (fw * 0.8 * w) / screenW;
    c.fillStyle = '#000';
    c.beginPath();
    c.rect(-200, -300, screenW + 400, screenH + 600);
    framePath(c, 0);
    c.fill('evenodd');
    c.shadowColor = 'transparent';
    // Calmer in front of the goals, where a puck must never be lost.
    for (const g of goals) {
      const y = g.top ? ry : ry + rh;
      const R = goalW0 * scale * 0.85;
      const k = c.createRadialGradient(rx + rw / 2, y, 0, rx + rw / 2, y, R);
      k.addColorStop(0, 'rgba(0,0,0,0.4)');
      k.addColorStop(0.6, 'rgba(0,0,0,0.25)');
      k.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = k;
      c.fillRect(rx, y - R, rw, R * 2);
    }
    if (api.solo && G > 0) {
      const y = api.syw(api.H);
      const y2 = api.syw(api.H + G);
      c.fillStyle = '#000';
      c.fillRect(rx, Math.min(y, y2), rw, Math.abs(y2 - y));
    }
    c.restore();
    c.fillStyle = '#000';
    c.beginPath();
    framePath(c, fw);
    framePath(c, 0);
    c.fill('evenodd');
    return cv;
  }

  // The black sky with the far stars, and the lists of the stars that move or twinkle.
  function paintLiveSky(api, c) {
    const { screenW, screenH, scale, W, H, G, X0, Y0, kx, ky, u, dpr, rx, ry, rw, rh, fw, solo } = api;
    const mid = H + G / 2;
    win[0] = ((0 - X0) / kx - W / 2) / W;
    win[1] = ((0 - Y0) / ky - mid) / W;
    win[2] = ((screenW - X0) / kx - W / 2) / W;
    win[3] = ((screenH - Y0) / ky - mid) / W;
    const f = Math.min(0.62, Math.sqrt(260000 / (screenW * screenH)));
    const w = Math.round(screenW * f);
    const h = Math.round(screenH * f);
    mask = skyMask(api, w, h);
    for (const o of keys) {
      if (!o.cv || o.cv.width !== w || o.cv.height !== h) o.cv = mk(w, h);
      o.k = -1;
    }

    c.fillStyle = 'rgb(3,2,9)';
    c.fillRect(0, 0, screenW, screenH);
    c.save();
    c.globalCompositeOperation = 'lighter';
    const px = 1 / dpr;
    const near = [];
    const tiny = [];
    const inRink = (x, y, d) => x > rx + d && x < rx + rw - d && y < ry + rh - d && (!solo || y > ry + d);
    const offTable = (x, y, d) => x < rx - fw - d || x > rx + rw + fw + d || y > ry + rh + fw + d || (solo && y < ry - fw - d);
    const e = 0.06; // the near stars wander in from outside the screen
    const g = (a, b) => (a < b ? [a - e, b + e] : [a + e, b - e]);
    const [p0, p1] = g(win[0], win[2]);
    const [q0, q1] = g(win[1], win[3]);
    eachStar(p0, p1, q0, q1, 24, (p, q, m, tint, sd) => {
      const x = X0 + kx * (W / 2 + p * W);
      const y = Y0 + ky * (mid + q * W);
      const inside = inRink(x, y, 0);
      if (!inside && sd < 0.45) return;
      const dim = inside ? 1 : 0.5;
      if (m >= 0.42) {
        near.push({ x, y, z: (0.6 + 7.4 * m) * Math.max(0.58, u), a: Math.min(1, 0.45 + (0.14 + 0.95 * Math.sqrt(m)) * 0.6), c: tint, f: sd * TAU, v: 1.3 + 2.4 * ((sd * 7.13) % 1), tw: (sd * 31.7) % 1 < 0.35 });
        return;
      }
      const a = 0.14 + 0.95 * Math.sqrt(m);
      const z = Math.max(px, (0.55 + m * 2) * Math.max(0.75, u));
      if ((sd * 53.1) % 1 < 0.2 && a > 0.17 && tiny.length < 320) {
        if (inside || offTable(x, y, 1)) tiny.push({ x, y, z: z * 1.25, a: Math.min(1, 0.3 + a) * dim, c: tint, f: sd * 97, v: 0.9 + 2.6 * ((sd * 11.9) % 1) });
        return;
      }
      c.globalAlpha = Math.min(1, a * 1.05) * dim;
      c.fillStyle = S.starCol[tint];
      c.fillRect(x - z / 2, y - z / 2, z, z);
    });
    const big = [];
    for (const [p, q, z, tint] of BIG) {
      const x = X0 + kx * (W / 2 + p * W);
      const y = Y0 + ky * (mid + q * W);
      const s = W * scale * 0.052 * z;
      if (x < -s || x > screenW + s || y < -s || y > screenH + s) continue;
      const inside = inRink(x, y, 0);
      c.globalAlpha = inside ? 0.7 : 0.4;
      c.drawImage(S.big[tint % 2 ? 'a' : 'b'], x - s, y - s, s * 2, s * 2);
      if (inRink(x, y, s * 0.3)) big.push({ x, y, s, c: tint % 2 ? 'a' : 'b', f: p * 40 + q * 17, v: 0.7 + z * 0.5 });
    }
    c.restore();
    tiny.sort((a, b) => a.c - b.c); // fewer changes of colour
    stars = { near, tiny, big, inRink, offTable };
  }

  // The moving clouds and stars. tm: seconds on the shared clock, times the strength.
  function drawLiveSky(api, tm) {
    const { ctx, screenW, screenH, W, H, scale, u } = api;
    if (nebula.ready()) {
      if (mask) {
        nebula.layout(mask.width, mask.height, mask);
        mask = null;
      }
      const at = Date.now() / 1000 / KEY;
      if (!since) since = performance.now();
      const fade = Math.min(1, (performance.now() - since) / 400);
      const n = Math.floor(at);
      for (let i = 0; i < 2; i++) {
        const o = keys[(n + i) & 1];
        if (o.k !== n + i) {
          const t = (n + i) * KEY * motion;
          nebula.draw(win, H / 2 / W, t, 1 + 0.15 * Math.min(1.6, motion) * Math.sin((t / 10) * TAU));
          const c = o.cv.getContext('2d');
          c.globalCompositeOperation = 'copy';
          c.drawImage(nebula.cv, 0, 0);
          o.k = n + i;
        }
        ctx.globalAlpha = (i ? at - n : 1 - at + n) * fade;
        ctx.drawImage(o.cv, 0, 0, screenW, screenH);
      }
    }
    const { near, tiny, big, inRink, offTable } = stars;
    let col = -1;
    for (let i = 0; i < tiny.length; i++) {
      const s = tiny[i];
      const k = 0.5 + 0.5 * Math.sin(tm * s.v + s.f);
      const a = s.a * (0.08 + 1.1 * k * k);
      if (s.c !== col) ctx.fillStyle = S.starCol[(col = s.c)];
      ctx.globalAlpha = a > 1 ? 1 : a;
      const z = s.z * (0.8 + 0.5 * k);
      ctx.fillRect(s.x - z / 2, s.y - z / 2, z, z);
    }
    // The near stars wander on a slow loop, all together, over the far ones.
    const r = W * scale * 0.035 * Math.min(1.6, motion) * Math.sign(api.kx);
    const dx = r * Math.sin((tm / 37) * TAU);
    const dy = r * Math.cos((tm / 29) * TAU);
    for (let i = 0; i < near.length; i++) {
      const s = near[i];
      const x = s.x + dx;
      const y = s.y + dy;
      let a = s.a;
      if (!inRink(x, y, s.z * 0.4)) {
        if (!offTable(x, y, s.z * 0.4)) continue;
        a *= 0.5;
      }
      let z = s.z;
      if (s.tw) {
        const k = 0.5 + 0.5 * Math.sin(tm * s.v + s.f);
        a *= 0.25 + 0.9 * k;
        z *= 0.85 + 0.6 * k * k;
      }
      light(ctx, S.starSpr[s.c], x, y, z, z, a);
    }
    for (let i = 0; i < big.length; i++) {
      const s = big[i];
      const k = 0.5 + 0.5 * Math.sin(tm * s.v + s.f);
      light(ctx, S.big[s.c], s.x, s.y, s.s, s.s, 0.55 * k * k);
    }
  }

  // Dimmer and far thinner than the puck, and dimmer still near a goal mouth or the puck itself.
  function drawShot(api, snap, o, wide, bright) {
    const { ctx, W, H, G, scale, kx, ky, u } = api;
    const wx = W / 2 + o.p * W;
    const wy = H + G / 2 + o.q * W;
    const gd = Math.hypot(Math.max(0, Math.abs(o.p) - 0.18), (H + G / 2) / W - Math.abs(o.q));
    let a = bright * o.a * clamp((gd - 0.1) / 0.25, 0, 1);
    if (snap && snap.p) a *= 0.2 + 0.8 * clamp((Math.hypot(wx - snap.p[0], wy - snap.p[1]) / W - 0.08) / 0.14, 0, 1);
    if (a < 0.01) return;
    const len = o.len * W * scale;
    const t = 4.6 * wide * Math.max(0.7, u);
    ctx.save();
    ctx.translate(api.sxw(wx), api.syw(wy));
    ctx.rotate(Math.atan2(o.dq * Math.sign(ky), o.dp * Math.sign(kx)));
    ctx.globalAlpha = a;
    ctx.drawImage(S.shoot, -len, -t, len + 2, t * 2);
    ctx.restore();
    light(ctx, S.starSpr[3], api.sxw(wx), api.syw(wy), t * 1.9, t * 1.9, a * 0.8);
  }

  function drawShots(api, snap, tm) {
    const q = (api.H + api.G / 2) / api.W;
    // The table on two iPads is twice as long, so it gets a few more.
    const every = api.solo ? 5.5 : 4;
    let o = shootingStar(tm, 0, every, 0.85 * motion, 0.5, q, shot);
    if (o) drawShot(api, snap, o, 1, 0.95);
    o = shootingStar(tm, 1, 30, 1.9 * motion, 0.85, q, shot);
    if (o) drawShot(api, snap, o, 1.6, 0.95);
  }

  function paintSky(api, c) {
    const { screenW, screenH, rx, ry, rw, rh, scale, W, H, G, X0, Y0, kx, ky, dpr, role } = api;
    const mid = H + G / 2;
    const solo = role === 'solo';
    // The window onto the sky, in table coordinates. On two iPads it starts at the middle of the
    // seam and is taller than the screen by the widest gap, so the gap only slides it.
    const p0 = ((0 - X0) / kx - W / 2) / W;
    const p1 = ((screenW - X0) / kx - W / 2) / W;
    const U = W * scale;
    const slack = 0.16;
    const q0 = solo ? ((0 - Y0) / ky - mid) / W : 0;
    const q1 = solo ? ((screenH - Y0) / ky - mid) / W : Math.sign(ky) * (screenH / U + slack);
    const top = Math.round((Y0 + ky * (mid + q0 * W)) * dpr) / dpr;
    const hpx = Math.abs(q1 - q0) * U;
    const key = [role, screenW, screenH, dpr, U.toFixed(2), H, W, solo ? G : ''].join(' ');
    if (!sky || sky.key !== key) {
      if (sky) sky.cv.width = 0;
      // The clouds are soft, so they are worked out small and drawn up; the stars go on at full size.
      const f = Math.min(0.62, Math.sqrt(330000 / (screenW * hpx)));
      const w = Math.round(screenW * f);
      const h = Math.round(hpx * f);
      const n = paintNebula(w, h, p0, p1, q0, q1, H / 2 / W);
      Object.assign(n, { w, h, p0, p1, q0, q1 });
      const cv = mk(screenW * dpr, hpx * dpr);
      const t = cv.getContext('2d');
      t.scale(dpr, dpr);
      t.translate(0, -top);
      t.imageSmoothingEnabled = true;
      t.imageSmoothingQuality = 'high';
      t.drawImage(n.cv, 0, top, screenW, hpx);
      n.cv.width = 0;
      sky = { key, cv, tw: paintStars(api, t, n, top, top + hpx) };
    }
    skyTop = top;
    S.tw = sky.tw;
    c.drawImage(sky.cv, 0, top, sky.cv.width / dpr, sky.cv.height / dpr);

    // Outside the table the sky is further away.
    c.save();
    c.fillStyle = 'rgba(3,2,14,0.5)';
    c.beginPath();
    c.rect(0, 0, screenW, screenH);
    api.framePath(c, api.fw);
    c.fill('evenodd');
    c.restore();
  }

  // Runs `f` with the canvas scaled about the middle of the table, which is how a reflection a
  // little below the glass sits for somebody looking down at the middle.
  function reflected(api, c, f) {
    const cx = api.sxw(api.W / 2);
    const cy = api.syw(api.H + api.G / 2);
    c.save();
    c.translate(cx, cy);
    c.scale(0.988, 0.988);
    c.translate(-cx, -cy);
    f();
    c.restore();
  }

  function paintLines(api, c) {
    const { rx, ry, rw, rh, u, W, H, G, scale, puckR, goalW0, goals, role, syw, dpr } = api;
    const cx = rx + rw / 2;
    const ccy = syw(H + G / 2);
    const cr = W * 0.18 * scale;
    const lw = Math.max(1.7, 2.7 * u);
    // Magenta on the host's side of the seam, cyan on the guest's.
    const pad = 34 * lw * 0.42;
    const box = [cx - cr - pad, ccy - cr - pad, (cr + pad) * 2, (cr + pad) * 2];
    const down = api.ky > 0; // the host's end is at the bottom of the screen
    const ringAxis = down ? [0, 0, 0, box[3]] : [0, box[3], 0, 0];
    const lineBox = [rx, ccy - pad, rw, pad * 2];

    const spots = [];
    if (role !== 'guest') spots.push([H + G + H / 2, MAG]);
    if (role !== 'host') spots.push([H / 2, CYAN]);

    const draw = (k) => {
      // Centre line (one screen only: on two iPads the seam is the line), broken by the circle.
      if (api.solo && G === 0) {
        neonFade(c, dpr, lineBox, [0, 0, rw, 0], (g) => { g.moveTo(rx + lw, ccy); g.lineTo(cx - cr - lw * 3, ccy); g.moveTo(cx + cr + lw * 3, ccy); g.lineTo(rx + rw - lw, ccy); }, MAG, CYAN, lw * 0.8, 0.72 * k);
      }
      neonFade(c, dpr, box, ringAxis, (g) => g.arc(cx, ccy, cr, 0, TAU), CYAN, MAG, lw * 1.1, k);
      for (const [wy, rgb] of spots) {
        const y = syw(wy);
        for (const f of [0.2, 0.8]) neon(c, (g) => g.arc(rx + rw * f, y, 26 * u, 0, TAU), `rgb(${rgb})`, lw * 0.62, 0.62 * k);
        neon(c, (g) => g.arc(cx, y, puckR * 2.1 * scale, 0, TAU), `rgb(${rgb})`, lw * 0.55, 0.42 * k);
      }
      for (const gl of goals) {
        const top = gl.top;
        const gy = top ? ry : ry + rh;
        const R = goalW0 * scale * 0.78;
        neon(c, (g) => (top ? g.arc(cx, gy, R, 0.02, Math.PI - 0.02) : g.arc(cx, gy, R, Math.PI + 0.02, TAU - 0.02)), `rgb(${SIDE_RGB[gl.side]})`, lw, 0.95 * k);
      }
    };

    // Colour of each goal's zone in the glass.
    for (const gl of goals) {
      const gy = gl.top ? ry : ry + rh;
      const R = goalW0 * scale * 0.78;
      const rgb = SIDE_RGB[gl.side];
      const g = c.createRadialGradient(cx, gy, R * 0.15, cx, gy, R);
      g.addColorStop(0, `rgba(${rgb},0.2)`);
      g.addColorStop(0.8, `rgba(${rgb},0.05)`);
      g.addColorStop(1, `rgba(${rgb},0.11)`);
      c.fillStyle = g;
      c.beginPath();
      c.arc(cx, gy, R, gl.top ? 0 : Math.PI, gl.top ? Math.PI : TAU);
      c.fill();
    }

    reflected(api, c, () => draw(0.3));

    // Orbits: hairlines round the galaxy, each a little open.
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.lineWidth = Math.max(0.8, 1 * u);
    for (const [f, a] of [[0.34, 0.5], [0.58, 0.3], [0.8, 0.24]]) {
      c.strokeStyle = f === 0.34 ? `rgba(${UV},${a})` : `rgba(${VIO},${a + 0.12})`;
      c.beginPath();
      c.arc(cx, ccy, cr * f, 0, TAU);
      c.stroke();
    }
    // Ticks just outside the ring, like the scale of an instrument.
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * TAU;
      const big = i % 6 === 0;
      const r0 = cr + 9 * u;
      const r1 = r0 + (big ? 8 : 3.6) * u;
      c.strokeStyle = big ? `rgba(${UV},0.6)` : 'rgba(170,150,255,0.3)';
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * r0, ccy + Math.sin(a) * r0);
      c.lineTo(cx + Math.cos(a) * r1, ccy + Math.sin(a) * r1);
      c.stroke();
    }
    c.restore();

    draw(1);

    // Spots in UV yellow.
    c.save();
    c.globalCompositeOperation = 'lighter';
    for (const [wy] of spots) {
      const y = syw(wy);
      for (const f of [0.2, 0.5, 0.8]) {
        const x = rx + rw * f;
        const z = 15 * u;
        c.globalAlpha = f === 0.5 ? 0.5 : 0.8;
        c.drawImage(S.uvDot, x - z, y - z, z * 2, z * 2);
        c.globalAlpha = f === 0.5 ? 0.75 : 1;
        c.fillStyle = '#f7ffc4';
        c.beginPath();
        c.arc(x, y, Math.max(1.6, 2.7 * u), 0, TAU);
        c.fill();
      }
    }
    c.restore();

    // The little clips that hold the tubes down.
    c.save();
    const clip = (x, y, a) => {
      c.save();
      c.translate(x, y);
      c.rotate(a);
      c.fillStyle = 'rgba(7,5,20,0.92)';
      c.fillRect(-lw * 0.75, -lw * 1.25, lw * 1.5, lw * 2.5);
      c.fillStyle = 'rgba(190,190,255,0.5)';
      c.fillRect(-lw * 0.75, -lw * 1.25, lw * 1.5, Math.max(0.6, lw * 0.22));
      c.restore();
    };
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + Math.PI / 6;
      clip(cx + Math.cos(a) * cr, ccy + Math.sin(a) * cr, a + Math.PI / 2);
    }
    for (const gl of goals) {
      const gy = gl.top ? ry : ry + rh;
      const R = goalW0 * scale * 0.78;
      for (const t of [0.17, 0.39, 0.61, 0.83]) {
        const a = (gl.top ? 0 : Math.PI) + t * Math.PI;
        clip(cx + Math.cos(a) * R, gy + Math.sin(a) * R, a + Math.PI / 2);
      }
    }
    c.restore();
  }

  // The rink's outline drawn in by d px (framePath cannot go in further than the corner radius).
  function inset(api, c, d) {
    const { rx, ry, rw, rh, ri, solo } = api;
    const r = Math.max(ri * 0.6, 2);
    const y = solo ? ry + d : -80;
    api.rrPath(c, rx + d, y, rw - 2 * d, ry + rh - d - y, solo ? r : 0, r);
  }

  // The rail tubes mirrored in the glass, and the frame's shadow on it.
  function paintGlass(api, c) {
    const { rx, ry, rw, rh, fw, dpr, framePath, screenW, screenH } = api;
    c.save();
    c.globalCompositeOperation = 'lighter';
    // Mirror of the two tubes: the nearer (cyan) first, the outer (magenta) a little deeper.
    for (const [d, rgb, a, w] of [[-0.2, CYAN, 0.013, 0.42], [-0.75, MAG, 0.006, 0.8]]) {
      c.strokeStyle = `rgb(${rgb})`;
      for (let i = 0; i < 26; i++) {
        c.lineWidth = fw * w * (0.3 + i * i * 0.0075);
        c.globalAlpha = a;
        c.beginPath();
        inset(api, c, -fw * d);
        c.stroke();
      }
    }
    c.restore();
    // The frame's shadow on the glass.
    c.save();
    c.shadowColor = 'rgba(0,0,10,0.85)';
    c.shadowBlur = fw * 0.8 * dpr;
    c.fillStyle = '#000';
    c.beginPath();
    c.rect(-200, -300, screenW + 400, screenH + 600);
    framePath(c, 0);
    c.fill('evenodd');
    c.restore();
  }

  function paintFrame(api, c) {
    const { rx, ry, rw, rh, fw, dpr, framePath, solo, syw, W, H, G, scale, screenW } = api;
    // Lift it off the sky.
    c.save();
    c.shadowColor = 'rgba(0,0,6,0.9)';
    c.shadowBlur = fw * 1.5 * dpr;
    c.fillStyle = '#04030c';
    c.beginPath();
    framePath(c, fw);
    framePath(c, 0);
    c.fill('evenodd');
    c.restore();

    c.save();
    c.beginPath();
    framePath(c, fw);
    framePath(c, 0);
    c.clip('evenodd');
    // The extrusion's profile, from the outer edge in: chamfer, flat, channel, ridge, channel,
    // inner chamfer. Drawn as rings so the corners turn properly.
    const prof = [
      [1.0, 96, 100, 140], [0.955, 62, 64, 92], [0.91, 38, 39, 58], [0.86, 30, 31, 47],
      [0.81, 12, 11, 22], [0.76, 6, 5, 14], [0.7, 5, 4, 12], [0.64, 8, 7, 18], [0.6, 58, 60, 88],
      [0.56, 46, 48, 70], [0.51, 34, 35, 53], [0.46, 26, 27, 42], [0.42, 12, 11, 22],
      [0.37, 6, 5, 14], [0.31, 5, 4, 12], [0.25, 7, 6, 16], [0.2, 64, 66, 98], [0.15, 44, 46, 70],
      [0.1, 28, 29, 46], [0.05, 18, 18, 32], [0.0, 90, 94, 140],
    ];
    c.lineWidth = Math.max(1.6, fw * 0.075);
    for (const [d, r, g, b] of prof) {
      c.strokeStyle = `rgb(${r},${g},${b})`;
      c.beginPath();
      framePath(c, fw * d);
      c.stroke();
    }
    // Long soft reflections of the sky along the metal, fixed to the table.
    const y0 = syw(H + G / 2 - 1.6 * W);
    const y1 = syw(H + G / 2 + 1.6 * W);
    const g = c.createLinearGradient(0, y0, 0, y1);
    const r = api.rng(77);
    for (let i = 0; i <= 26; i++) {
      const a = i % 2 ? 0.02 + r() * 0.05 : 0.12 + r() * 0.2;
      g.addColorStop(i / 26, i % 4 === 0 ? `rgba(190,170,255,${a})` : i % 4 === 2 ? `rgba(150,225,255,${a})` : `rgba(0,0,10,${a * 5})`);
    }
    c.fillStyle = g;
    c.fillRect(rx - fw, -80, rw + 2 * fw, ry + rh + fw + 90);
    c.restore();

    // The tubes. Their bloom falls on the metal, the glass and the dark outside.
    const tw = Math.max(1.3, fw * 0.085);
    neon(c, (k) => framePath(k, fw * 0.71), `rgb(${MAG})`, tw, 0.8, '#ffe0f6', 13);
    neon(c, (k) => framePath(k, fw * 0.32), `rgb(${CYAN})`, tw, 0.8, '#e2fdff', 13);

    // Saddles over the channels, evenly spaced from the seam, each with a bolt.
    const saddle = (x, y, turn) => {
      c.save();
      c.translate(x, y);
      if (turn) c.rotate(turn);
      const w = fw * 0.92;
      const h = Math.max(4, fw * 0.5);
      const k = c.createLinearGradient(-w / 2, 0, w / 2, 0);
      k.addColorStop(0, '#6a6d96');
      k.addColorStop(0.12, '#2c2d45');
      k.addColorStop(0.5, '#3d3f5e');
      k.addColorStop(0.88, '#1e1f33');
      k.addColorStop(1, '#63679a');
      c.fillStyle = 'rgba(0,0,8,0.55)';
      c.fillRect(-w / 2, -h / 2 - 1, w, h + 2.4);
      c.fillStyle = k;
      c.fillRect(-w / 2, -h / 2, w, h);
      c.fillStyle = 'rgba(214,214,255,0.4)';
      c.fillRect(-w / 2, -h / 2, w, Math.max(0.6, fw * 0.035));
      const b = Math.max(1, fw * 0.1);
      c.fillStyle = '#0a0916';
      c.beginPath();
      c.arc(0, 0, b * 1.25, 0, TAU);
      c.fill();
      c.fillStyle = '#b9bce4';
      c.beginPath();
      c.arc(-b * 0.12, -b * 0.16, b * 0.8, 0, TAU);
      c.fill();
      c.restore();
    };
    const step = 0.36 * W;
    const lim = ry + rh - fw * 2;
    for (let i = solo ? -8 : 0; i <= 8; i++) {
      const y = syw(H + G / 2 + (i + (solo ? 0 : 0.5)) * step * (api.ky < 0 ? -1 : 1));
      if (y < (solo ? ry + fw * 2 : 4) || y > lim) continue;
      saddle(rx - fw / 2, y, 0);
      saddle(rx + rw + fw / 2, y, Math.PI);
    }
    // Corner studs.
    const cr = api.ri + fw / 2;
    const e = cr * (1 - Math.SQRT1_2) - fw / 2;
    const pts = [[rx + e, ry + rh - e], [rx + rw - e, ry + rh - e]];
    if (solo) pts.push([rx + e, ry + e], [rx + rw - e, ry + e]);
    for (const [x, y] of pts) stud(c, x, y, fw * 0.47, UV, '#fbffd8');
    S.studs = pts;
  }

  function stud(c, x, y, r, rgb, hot) {
    let g = c.createLinearGradient(x - r, y - r, x + r, y + r);
    g.addColorStop(0, '#a6a9d2');
    g.addColorStop(0.4, '#3b3c5a');
    g.addColorStop(1, '#0d0c1a');
    c.fillStyle = 'rgba(0,0,8,0.6)';
    c.beginPath();
    c.arc(x + r * 0.08, y + r * 0.14, r * 1.12, 0, TAU);
    c.fill();
    c.fillStyle = g;
    c.beginPath();
    c.arc(x, y, r, 0, TAU);
    c.fill();
    c.fillStyle = '#07060f';
    c.beginPath();
    c.arc(x, y, r * 0.7, 0, TAU);
    c.fill();
    g = c.createRadialGradient(x - r * 0.15, y - r * 0.2, 0, x, y, r * 0.56);
    g.addColorStop(0, hot);
    g.addColorStop(0.5, `rgb(${rgb})`);
    g.addColorStop(1, `rgba(${rgb},0.55)`);
    c.fillStyle = g;
    c.beginPath();
    c.arc(x, y, r * 0.54, 0, TAU);
    c.fill();
    c.save();
    c.globalCompositeOperation = 'lighter';
    g = c.createRadialGradient(x, y, 0, x, y, r * 2.6);
    g.addColorStop(0, `rgba(${rgb},0.5)`);
    g.addColorStop(0.35, `rgba(${rgb},0.16)`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    c.fillStyle = g;
    c.beginPath();
    c.arc(x, y, r * 2.6, 0, TAU);
    c.fill();
    c.restore();
  }

  function digit(api, ch, side) {
    const key = side + ch;
    let cv = S.digits.get(key);
    if (!cv) {
      const h = 52 * api.u;
      cv = api.makeSprite(h * 2.1, (c, cx, cy) => {
        c.translate(cx, cy);
        const path = (k) => {
          k.save();
          k.scale(h, h);
          DIGIT[ch](k);
          k.restore();
        };
        // A dark bed so the tube reads over a bright cloud.
        c.lineCap = 'round';
        c.lineJoin = 'round';
        c.strokeStyle = 'rgba(5,2,18,0.6)';
        c.lineWidth = h * 0.26;
        c.beginPath();
        path(c);
        c.stroke();
        neon(c, path, `rgb(${SIDE_RGB[side]})`, h * 0.13, 0.95, SIDE_HOT[side], 6);
      });
      S.digits.set(key, cv);
    }
    return cv;
  }

  // A light on the slab: position along a rail, additive.
  function light(ctx, cv, x, y, rx_, ry_, a) {
    ctx.globalAlpha = a > 1 ? 1 : a;
    ctx.drawImage(cv, x - rx_, y - ry_, rx_ * 2, ry_ * 2);
  }

  return {
    bg: '#04020c',
    bokeh: false,
    malletGlow: 0.9,
    puckGlow: 0.8,

    resize(api) {
      const { u, dpr, scale, W, fw } = api;
      const key = [u.toFixed(4), dpr, scale.toFixed(4), W, api.malletR].join(' ');
      S = sets.find((x) => x.key === key) || null;
      if (S) return;
      const gpx = clamp(Math.round(W * 0.44 * scale * dpr), 160, 760);
      if (!galaxy || galaxy.px !== gpx) galaxy = { px: gpx, cv: paintGalaxy(gpx) };
      const trail = [];
      for (let i = 0; i < 10; i++) {
        const t = i / 9;
        const mix = (a, b) => Math.round(a + (b - a) * t);
        const rgb = `${mix(70, 255)},${mix(232, 52)},${mix(255, 214)}`;
        trail.push(glowDot(64, rgb, i < 3 ? '225,255,255' : rgb));
      }
      const starPx = Math.round(26 * Math.max(1, u) * Math.min(dpr, 2));
      const bigPx = Math.round(W * scale * 0.104 * dpr);
      S = {
        key,
        digits: new Map(),
        trail,
        starCol: STAR_RGB.map((t) => `rgb(${t})`),
        starSpr: STAR_RGB.map((t) => glowDot(starPx, t, '255,255,255')),
        big: { a: spikeStar(bigPx, '150,205,255'), b: spikeStar(bigPx, '255,190,235') },
        uvDot: glowDot(64, UV),
        cyanDot: glowDot(96, CYAN, '235,255,255'),
        magDot: glowDot(96, MAG, '255,235,250'),
        magV: strip(MAG, true),
        magH: strip(MAG, false),
        cyV: strip(CYAN, true),
        cyH: strip(CYAN, false),
        sideDot: { host: glowDot(96, SIDE_RGB.host, '255,240,228'), guest: glowDot(96, SIDE_RGB.guest, '235,252,255') },
        spill: { host: spillSprite(SIDE_RGB.host, '255,228,205', 220), guest: spillSprite(SIDE_RGB.guest, '225,250,255', 220) },
        slot: { host: slotSprite(api, SIDE_RGB.host, '255,226,200'), guest: slotSprite(api, SIDE_RGB.guest, '220,250,255') },
        rays: { host: raySprite(SIDE_RGB.host), guest: raySprite(SIDE_RGB.guest) },
        shoot: (() => {
          const cv = mk(256, 16);
          const c = cv.getContext('2d');
          const g = c.createLinearGradient(0, 0, 250, 0);
          g.addColorStop(0, 'rgba(120,170,255,0)');
          g.addColorStop(0.7, 'rgba(170,215,255,0.35)');
          g.addColorStop(1, 'rgba(255,255,255,1)');
          c.fillStyle = g;
          c.beginPath();
          c.moveTo(0, 8);
          c.lineTo(246, 5.6);
          c.arc(247, 8, 2.4, -Math.PI / 2, Math.PI / 2);
          c.closePath();
          c.fill();
          return cv;
        })(),
        tw: null, // the sky's twinkling stars (paintSky)
        studs: [],
      };
      const mr = api.malletR * scale;
      const part = (f, side, pad) => api.makeSprite(mr * pad, (c, cx, cy) => f(c, cx, cy, mr, SIDE_RGB[side], side, dpr));
      S.hostBody = part(malletBody, 'host', 3.4);
      S.guestBody = part(malletBody, 'guest', 3.4);
      S.hostKnob = part(malletKnob, 'host', 1.5);
      S.guestKnob = part(malletKnob, 'guest', 1.5);
      S.tube = { m: fw * 0.71, c: fw * 0.32 };
      sets.unshift(S);
      if (sets.length > 2) sets.length = 2;
    },

    paintBg(api, c) {
      if (!S) return false;
      live = false;
      if (motion > 0) {
        if (nebula === undefined || (nebula && nebula.lost && !holds)) nebula = createNebula();
        live = !!nebula && !nebula.lost;
        if (live && !holds) {
          holds = true;
          nebulaUsers++;
          clearTimeout(nebulaDrop);
        }
      }
      if (live) paintLiveSky(api, c);
      else paintSky(api, c);
      c.save();
      c.beginPath();
      api.framePath(c, 0);
      c.clip();
      paintLines(api, c);
      if (api.solo && api.G > 0) api.base.band(c);
      paintGlass(api, c);
      c.restore();
      paintFrame(api, c);
      if (!api.solo) {
        // The seam: a breath of light, so the halves read as one table.
        const g = c.createLinearGradient(0, api.ry, 0, api.ry + 16 * api.u);
        g.addColorStop(0, `rgba(${VIO},0.3)`);
        g.addColorStop(1, `rgba(${VIO},0)`);
        c.fillStyle = g;
        c.fillRect(api.rx, api.ry, api.rw, 16 * api.u);
      }
      return true;
    },

    makePuck(api, r) {
      return api.makeSprite(r * 3.3, (c, cx, cy) => {
        // Halo on the glass: white-violet, a comet's coma.
        let g = c.createRadialGradient(cx, cy, r * 0.85, cx, cy, r * 1.62);
        g.addColorStop(0, 'rgba(206,214,255,0.62)');
        g.addColorStop(0.25, 'rgba(150,170,255,0.26)');
        g.addColorStop(0.6, 'rgba(130,120,255,0.08)');
        g.addColorStop(1, 'rgba(130,120,255,0)');
        c.fillStyle = g;
        c.beginPath();
        c.arc(cx, cy, r * 1.64, 0, TAU);
        c.fill();
        // Edge: UV white with the rails' colours caught in it.
        g = c.createLinearGradient(cx - r, cy - r * 0.5, cx + r, cy + r * 0.5);
        g.addColorStop(0, '#ffd2f4');
        g.addColorStop(0.3, '#ffffff');
        g.addColorStop(0.65, '#dfe3ff');
        g.addColorStop(1, '#9fe9ff');
        c.fillStyle = g;
        c.beginPath();
        c.arc(cx, cy, r, 0, TAU);
        c.fill();
        c.strokeStyle = 'rgba(60,40,140,0.55)';
        c.lineWidth = Math.max(0.8, r * 0.045);
        c.beginPath();
        c.arc(cx, cy, r * 0.8, 0, TAU);
        c.stroke();
        // Face.
        const f = r * 0.77;
        g = c.createRadialGradient(cx - f * 0.35, cy - f * 0.42, f * 0.05, cx, cy, f * 1.05);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.5, '#eceaff');
        g.addColorStop(0.86, '#c3bdf4');
        g.addColorStop(1, '#a79fe6');
        c.fillStyle = g;
        c.beginPath();
        c.arc(cx, cy, f, 0, TAU);
        c.fill();
        // A turned groove and a small ringed mark in the middle.
        c.lineWidth = Math.max(0.8, r * 0.05);
        c.strokeStyle = 'rgba(92,72,190,0.5)';
        c.beginPath();
        c.arc(cx, cy, r * 0.5, 0, TAU);
        c.stroke();
        c.strokeStyle = 'rgba(255,255,255,0.95)';
        c.beginPath();
        c.arc(cx + r * 0.02, cy + r * 0.04, r * 0.455, 0, TAU);
        c.stroke();
        g = c.createRadialGradient(cx - r * 0.08, cy - r * 0.1, 0, cx, cy, r * 0.42);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(1, '#d9d4ff');
        c.fillStyle = g;
        c.beginPath();
        c.arc(cx, cy, r * 0.42, 0, TAU);
        c.fill();
        // Highlight.
        c.strokeStyle = 'rgba(255,255,255,0.95)';
        c.lineCap = 'round';
        c.lineWidth = r * 0.1;
        c.beginPath();
        c.arc(cx, cy, r * 0.66, Math.PI * 1.12, Math.PI * 1.45);
        c.stroke();
      });
    },

    makePuckShadow(api, r) {
      return api.makeSprite(r * 3.4, (c, cx, cy) => {
        const g = c.createRadialGradient(cx, cy, r * 0.4, cx, cy, r * 1.5);
        g.addColorStop(0, 'rgba(2,0,14,0.8)');
        g.addColorStop(0.5, 'rgba(2,0,14,0.5)');
        g.addColorStop(1, 'rgba(2,0,14,0)');
        c.fillStyle = g;
        c.fillRect(0, 0, cx * 2, cy * 2);
      });
    },

    makeMallet(api, side, r) {
      return api.makeSprite(r * 3.4, (c, cx, cy) => {
        malletBody(c, cx, cy, r, SIDE_RGB[side], side, api.dpr);
        malletKnob(c, cx, cy, r, SIDE_RGB[side], side, api.dpr);
      });
    },

    // Held close under the puck: a shadow that lags would put a dark smudge on the comet's tail.
    puckShadow(api, sx, sy, pr, k) {
      api.ctx.globalAlpha *= 0.8;
      api.drawSprite(api.sprites.puckShadow, sx + pr * 0.1, sy + pr * 0.16, k * 0.92);
    },

    // While a glitch is coming the view adds cyan and magenta copies of the puck on top. Over a
    // white puck they would only make it whiter, so it goes dim and lets the colours show.
    puck(api, sx, sy, pr, k, wx, wy, now) {
      if (now - warnT >= 380 || now < warnT) return false;
      api.ctx.globalAlpha *= 0.3;
      api.drawSprite(api.sprites.puck, sx, sy, k);
      return true;
    },

    // The disc, and the knob on top leaning away from the middle of the table.
    mallet(api, side, sx, sy, R, k, wx, wy) {
      if (!S) return false;
      const host = side === 'host';
      api.drawSprite(host ? S.hostBody : S.guestBody, sx, sy, k);
      const lx = clamp((api.kx * (wx - api.W / 2)) / (api.W * api.scale), -0.6, 0.6);
      const ly = clamp((api.ky * (wy - api.H - api.G / 2)) / (api.W * api.scale), -1.5, 1.5);
      api.drawSprite(host ? S.hostKnob : S.guestKnob, sx + lx * R * 0.16, sy + ly * R * 0.09, k);
      return true;
    },

    under(api, now, snap) {
      if (!S) return;
      const { ctx, rx, ry, rw, rh, fw, u, scale, W, H, G, screenH } = api;
      const cx = rx + rw / 2;
      const ccy = api.syw(H + G / 2);
      ctx.globalCompositeOperation = 'lighter';
      const tm = (Date.now() / 1000) * motion;
      if (live) {
        if (nebula.lost) {
          live = false;
          api.repaint(); // the painted sky from the next frame on
        } else drawLiveSky(api, tm);
      }

      // Twinkling stars: a second, brighter star over the painted one, coming and going.
      const tw = live ? null : S.tw;
      for (let i = 0; tw && i < tw.n; i++) {
        const s = Math.sin(now * tw.v[i] + tw.f[i]);
        if (s < 0.05) continue;
        const r = tw.r[i] * (0.7 + 0.5 * s);
        light(ctx, S.starSpr[tw.c[i]], tw.x[i], tw.y[i] + skyTop, r, r, 0.85 * s * s);
      }

      ctx.save();
      ctx.beginPath();
      ctx.rect(rx, ry, rw, rh);
      ctx.clip();

      // The galaxy turns once in 50 seconds, its arms trailing, and its heart once in 31 (in five
      // minutes on the still sky). Wall-clock time, so two iPads agree.
      const ang = motion ? -((tm % 50) / 50) * TAU : ((Date.now() % 300000) / 300000) * TAU;
      const gr = W * 0.205 * scale;
      ctx.save();
      ctx.translate(cx, ccy);
      if (api.kx < 0) ctx.rotate(Math.PI);
      ctx.rotate(-0.5);
      ctx.scale(1, 0.66);
      ctx.rotate(ang);
      ctx.globalAlpha = 0.74 + 0.06 * Math.sin(now / 2300);
      ctx.drawImage(galaxy.cv, -gr, -gr, gr * 2, gr * 2);
      if (motion) {
        const g = Math.min(1.6, motion) * Math.sin((tm / 7) * TAU);
        ctx.rotate(-((tm % 31) / 31) * TAU - ang);
        ctx.globalAlpha = 0.24;
        ctx.drawImage(galaxy.cv, -gr * 0.5, -gr * 0.5, gr, gr);
        light(ctx, S.magDot, 0, 0, gr * 0.42, gr * 0.42, 0.13 + 0.12 * g);
      }
      ctx.restore();

      // Small moons on the orbits.
      const day = Date.now() % 3600000;
      const turn = api.kx < 0 ? Math.PI : 0;
      for (let i = 0; i < 3; i++) {
        const f = i === 0 ? 0.34 : i === 1 ? 0.58 : 0.8;
        const a = (day / (i === 0 ? 14400 : i === 1 ? 24000 : 40000)) * TAU + i * 2.2 + turn;
        const r = W * 0.18 * scale * f;
        const z = (i === 1 ? 9 : 7) * u;
        light(ctx, i === 0 ? S.uvDot : i === 1 ? S.magDot : S.cyanDot, cx + Math.cos(a) * r, ccy + Math.sin(a) * r, z, z, 0.8);
      }

      // Specks floating just under the glass, nearer than the stars: the only thing that drifts.
      for (let i = 0; i < 14; i++) {
        const v = 5 + (i % 5) * 2.4;
        const x = rx + rw * ((((i * 0.6180339 + (now * v) / 5200000) % 1) + 1) % 1);
        const y = ry + rh * ((((i * 0.7548777 - (now * v * (i & 1 ? 1 : 0.6)) / 4100000) % 1) + 1) % 1);
        const z = (2.6 + (i % 4) * 1.1) * u;
        light(ctx, i % 3 ? S.trail[(i * 3) % 10] : S.uvDot, x, y, z, z, 0.34 + 0.26 * Math.sin(now / 1700 + i * 1.9));
      }

      // Bombs and mines are black: on this table they need light behind them to be seen.
      const ob = snap.ob;
      if (ob) {
        for (let i = 0; i < ob.length; i++) {
          const o = ob[i];
          if (o.k !== 'bomb' && o.k !== 'mine') continue;
          const x = api.sxw(o.x);
          const y = api.syw(o.y);
          const r = o.r * scale;
          const a = o.a === 1 ? 1 : 0.5;
          light(ctx, api.base.glows.gold, x, y, r * 2.5, r * 2.5, 0.62 * a);
          ctx.globalAlpha = 0.8 * a;
          ctx.strokeStyle = '#ffc65a';
          ctx.lineWidth = Math.max(1.2, r * 0.09);
          ctx.beginPath();
          ctx.arc(x, y, r * 1.1, 0, TAU);
          ctx.stroke();
        }
      }

      // Star dust left by the puck.
      const dt = api.dt;
      for (let i = 0; i < dust.n; i++) {
        if (dust.t[i] <= 0) continue;
        dust.t[i] -= dt * 1.5;
        if (dust.t[i] <= 0) continue;
        dust.x[i] += dust.vx[i] * dt;
        dust.y[i] += dust.vy[i] * dt;
        const t = dust.t[i];
        const z = (3 + 5.5 * t) * u;
        light(ctx, S.trail[dust.c[i]], dust.x[i], dust.y[i], z, z, Math.min(1, t * 1.7));
      }

      // Shooting stars; on the still sky one every eleven seconds, at a new place each time.
      if (motion) drawShots(api, snap, tm);
      const lap = 11000;
      const n = Math.floor(now / lap);
      const t = motion ? 1 : (now - n * lap) / 620;
      if (t < 1) {
        const h = Math.imul(n + 11, 2654435761) >>> 0;
        const a = 0.35 + ((h & 255) / 255) * 0.6 + (h & 256 ? Math.PI / 2 : 0);
        const len = rw * 0.24;
        const run = rw * 0.75 * outCubic(t);
        const x = rx + rw * (0.12 + 0.62 * (((h >>> 9) & 255) / 255)) + Math.cos(a) * run;
        const y = ry + rh * (0.08 + 0.6 * (((h >>> 17) & 255) / 255)) + Math.sin(a) * run;
        ctx.translate(x, y);
        ctx.rotate(a);
        ctx.globalAlpha = Math.sin(Math.PI * Math.min(1, t * 1.02)) * 0.75;
        ctx.drawImage(S.shoot, -len, -2.6 * u, len, 5.2 * u);
      }
      ctx.restore();

      // The tubes breathe, magenta and cyan by turns.
      const bm = 0.15 + 0.14 * Math.sin(now / 1150);
      const bc = 0.15 - 0.14 * Math.sin(now / 1150);
      const w = fw * 0.8;
      const top = api.solo ? ry : -rh * 0.1;
      const len = ry + rh - top;
      const m = S.tube.m;
      const q = S.tube.c;
      ctx.globalAlpha = bm;
      ctx.drawImage(S.magV, rx - m - w, top, w * 2, len);
      ctx.drawImage(S.magV, rx + rw + m - w, top, w * 2, len);
      ctx.drawImage(S.magH, rx, ry + rh + m - w, rw, w * 2);
      if (api.solo) ctx.drawImage(S.magH, rx, ry - m - w, rw, w * 2);
      ctx.globalAlpha = bc;
      ctx.drawImage(S.cyV, rx - q - w, top, w * 2, len);
      ctx.drawImage(S.cyV, rx + rw + q - w, top, w * 2, len);
      ctx.drawImage(S.cyH, rx, ry + rh + q - w, rw, w * 2);
      if (api.solo) ctx.drawImage(S.cyH, rx, ry - q - w, rw, w * 2);

      // A charge runs from the middle of the table down each tube to the goals.
      const half = api.solo ? rh / 2 : rh;
      for (let i = 0; i < 2; i++) {
        const s = ((now + i * 1900) % 3800) / 3800;
        const d = s * half;
        const a = Math.sin(Math.PI * s) * 0.85;
        const o = i ? q : m;
        const cv = i ? S.cyanDot : S.magDot;
        const z = fw * 0.5;
        const l = fw * 3.4;
        const y = api.solo ? ccy : ry;
        light(ctx, cv, rx - o, y + d, z, l, a);
        light(ctx, cv, rx + rw + o, y + d, z, l, a);
        if (api.solo) {
          light(ctx, cv, rx - o, y - d, z, l, a);
          light(ctx, cv, rx + rw + o, y - d, z, l, a);
        }
      }

      // A rail lights up where the puck strikes it.
      for (let i = 0; i < kicks.n; i++) {
        const e = (now - kicks.t[i]) / 420;
        if (e < 0 || e >= 1) continue;
        const x = api.sxw(kicks.x[i]);
        const y = api.syw(kicks.y[i]);
        const side = kicks.x[i] < W * 0.06 || kicks.x[i] > W * 0.94;
        const l = fw * (3 + 5 * outCubic(e));
        const a = (1 - e) * (1 - e) * kicks.s[i];
        light(ctx, S.cyanDot, x, y, side ? fw * 1.1 : l, side ? l : fw * 1.1, a);
        light(ctx, S.magDot, x, y, side ? fw * 1.5 : l * 0.7, side ? l * 0.7 : fw * 1.5, a * 0.8);
      }

      // Corner studs.
      for (let i = 0; i < S.studs.length; i++) {
        const z = fw * 1.5;
        light(ctx, S.uvDot, S.studs[i][0], S.studs[i][1], z, z, 0.35 + 0.3 * Math.sin(now / 760 + i * 1.6));
      }
    },

    onEvent(api, e, snap, now) {
      if (e.k === 'glitchwarn') warnT = now;
      if (e.k !== 'wall') return;
      const i = kicks.i;
      kicks.i = (i + 1) % kicks.n;
      kicks.x[i] = e.x;
      kicks.y[i] = e.y;
      kicks.t[i] = now;
      kicks.s[i] = clamp(0.35 + (e.s || 0.4) * 1.1, 0, 1);
    },

    goalSlot(api, g, now) {
      if (!S) return false;
      const { ctx, fw, scale } = api;
      const gw = g.w * scale;
      const half = gw / 2;
      const rgb = SIDE_RGB[g.side];
      const col = g.side === 'host' ? api.HOST_COL : api.GUEST_COL;
      const pulse = 0.84 + 0.16 * Math.sin(now / 420 + g.idx * 2);
      const ft = (now - api.fx.state.goalFlash[g.side]) / 1100;
      const hit = ft >= 0 && ft < 1 ? (1 - ft) * (1 - ft) : 0;
      ctx.translate(api.sxw(g.x), g.top ? api.ry : api.ry + api.rh);
      ctx.scale(1, g.top ? -1 : 1); // +y runs out of the rink into the slot
      ctx.fillStyle = '#04020c';
      ctx.fillRect(-half - 2, -1, gw + 4, fw + 2);
      ctx.save();
      ctx.beginPath();
      ctx.rect(-half, -0.5, gw, fw + 1);
      ctx.clip();
      ctx.globalCompositeOperation = 'lighter';
      // Light at the bottom of the well, then two sheets of energy sliding over each other.
      light(ctx, S.sideDot[g.side], 0, fw * 1.05, half * 1.35, fw * 2.1, 0.6 * pulse + hit);
      const tex = S.slot[g.side];
      ctx.fillStyle = col;
      ctx.globalAlpha = 0.16 * pulse;
      ctx.fillRect(-half, fw * 0.12, gw, fw);
      const part = Math.min(256, (gw / fw) * 34); // how much of the texture the mouth shows
      ctx.globalAlpha = Math.min(1, 0.7 * pulse + hit);
      ctx.drawImage(tex, ((now / 5200) % 1) * 256, 0, part, 32, -half, 0, gw, fw);
      ctx.globalAlpha = 0.5 * pulse;
      ctx.drawImage(tex, (1 - ((now / 7900) % 1)) * 256, 0, part, 32, -half, 0, gw, fw);
      ctx.restore();
      // The lip on the goal line, and the back wall: two bright tubes.
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = col;
      const lip = Math.max(1.4, fw * 0.1);
      ctx.globalAlpha = 0.95;
      ctx.fillRect(-half, fw - lip * 1.5, gw, lip * 1.5);
      light(ctx, S.sideDot[g.side], 0, fw - lip, half * 1.1, fw * 0.55, 0.45 * pulse);
      // Posts.
      ctx.globalCompositeOperation = 'source-over';
      const pr = Math.max(4, fw * 0.4);
      for (let s = -1; s <= 1; s += 2) {
        const x = s * half;
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#080614';
        ctx.beginPath();
        ctx.arc(x, 0, pr * 1.22, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = 'rgba(176,178,226,0.75)';
        ctx.lineWidth = Math.max(0.8, pr * 0.14);
        ctx.stroke();
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(x, 0, pr * 0.82, 0, TAU);
        ctx.fill();
        ctx.fillStyle = SIDE_HOT[g.side];
        ctx.beginPath();
        ctx.arc(x, 0, pr * 0.44, 0, TAU);
        ctx.fill();
        ctx.globalCompositeOperation = 'lighter';
        light(ctx, S.sideDot[g.side], x, 0, pr * 3.4, pr * 3.4, 0.6 * pulse + hit * 0.4);
        ctx.globalCompositeOperation = 'source-over';
      }
    },

    goalInside(api, g, now, snap) {
      if (!S) return false;
      const { ctx, scale, rh, rw, u } = api;
      const gw = g.w * scale;
      const half = gw / 2;
      const deep = Math.max(34, rw * 0.115);
      const pulse = 0.85 + 0.15 * Math.sin(now / 420 + g.idx * 2);
      const cv = S.spill[g.side];
      ctx.translate(api.sxw(g.x), g.top ? api.ry : api.ry + api.rh);
      ctx.scale(1, g.top ? 1 : -1); // +y runs into the rink
      ctx.globalCompositeOperation = 'lighter';
      const wide = half * 1.16;
      // Battle: a wide goal pulses gold and a magnet's target magenta; the portal's own light steps
      // back, or the sum of the two would be white.
      const bt = api.snap && api.snap.bt;
      const wg = bt && bt.wg ? bt.wg[g.idx] : 0;
      const mg = bt && bt.mg ? bt.mg[g.idx] : 0;
      const own = wg > 0 || mg > 0 ? 0.15 : 1;
      ctx.globalAlpha = 0.8 * pulse * own;
      ctx.drawImage(cv, -wide, 0, wide * 2, deep);
      // Rings sinking into the mouth.
      ctx.strokeStyle = g.side === 'host' ? api.HOST_COL : api.GUEST_COL;
      for (let i = 0; i < 3; i++) {
        const t = (now / 3600 + i / 3) % 1;
        const f = 1 - t;
        const a = Math.sin(Math.PI * t);
        ctx.globalAlpha = a * 0.13 * own;
        ctx.lineWidth = Math.max(4, 8 * u);
        ctx.beginPath();
        ctx.ellipse(0, 0, half * (0.3 + 0.74 * f), deep * (0.06 + 0.72 * f), 0, 0, Math.PI);
        ctx.stroke();
        ctx.globalAlpha = a * 0.6 * own;
        ctx.lineWidth = Math.max(0.9, 1.3 * u);
        ctx.stroke();
      }
      if (wg > 0) {
        const a = Math.min(1, wg / 0.3) * (0.7 + 0.3 * Math.sin(now / 150));
        light(ctx, api.base.glows.gold, 0, 0, half * 1.2, deep * 1.3, a);
        ctx.fillStyle = '#ffd166';
        ctx.fillRect(-half, 0, gw, Math.max(2, 3 * u));
      }
      if (mg > 0) {
        const a = Math.min(1, mg / 0.2) * (0.7 + 0.3 * Math.sin(now / 80));
        light(ctx, S.trail[9], 0, 0, half * 1.4, deep * 2.2, a);
        ctx.fillStyle = '#ff4fd8';
        ctx.fillRect(-half, 0, gw, Math.max(2, 3 * u));
      }
      // Goal: the portal bursts.
      const ft = now - api.fx.state.goalFlash[g.side];
      if (ft >= 0 && ft < 1500) {
        const t = ft / 1500;
        const a = 1 - t;
        const big = Math.min(rh * 0.85, rw * 0.95);
        light(ctx, S.sideDot[g.side], 0, 0, half * (1.6 + t), deep * (2.4 + 2.2 * t), a * a * a);
        ctx.globalAlpha = Math.min(1, ft / 80) * Math.pow(a, 1.5);
        ctx.save();
        ctx.rotate(Math.sin(now / 500) * 0.05);
        ctx.drawImage(S.rays[g.side], -big, 0, big * 2, big);
        ctx.restore();
        for (let i = 0; i < 3; i++) {
          const e = t * 1.35 - i * 0.13;
          if (e <= 0 || e >= 1) continue;
          const r = big * outCubic(e) * 0.95;
          const f = (1 - e) * (1 - e);
          ctx.strokeStyle = i === 1 ? '#ffffff' : g.side === 'host' ? api.HOST_COL : api.GUEST_COL;
          ctx.globalAlpha = 0.16 * f;
          ctx.lineWidth = 16 * u;
          ctx.beginPath();
          ctx.ellipse(0, 0, half * 0.4 + r, r, 0, 0, Math.PI);
          ctx.stroke();
          ctx.globalAlpha = 0.85 * f;
          ctx.lineWidth = Math.max(1.5, 3 * u);
          ctx.stroke();
        }
      }
    },

    // A comet's tail: soft lights from cyan to magenta, a white-hot thread, and star dust.
    trail(api, m, wMax, k, rkF, speed) {
      if (!S) return false;
      const { ctx, trail, u, puckR, scale } = api;
      const { x, y, f, nx, ny } = trail;
      const end = f[m - 1] + 0.0001;
      ctx.globalCompositeOperation = 'lighter';
      const step = Math.max(2.5, puckR * scale * 0.24);
      const pw = 0.34 + 0.5 * k;
      let left = 0;
      let n = 0;
      for (let j = 1; j < m && n < 70; j++) {
        const dx = x[j] - x[j - 1];
        const dy = y[j] - y[j - 1];
        const d = Math.hypot(dx, dy);
        while (left < d && n < 70) {
          const t = left / d;
          const g = (f[j - 1] + (f[j] - f[j - 1]) * t) / end;
          const r = wMax * (3.7 - 2.5 * g) * (1 + 0.3 * rkF);
          const a = Math.pow(1 - g, 1.1) * pw * 0.46;
          const cv = rkF > 0.05 ? S.sideDot.host : S.trail[Math.min(9, (g * 1.5 * 10) | 0)];
          light(ctx, cv, x[j - 1] + dx * t, y[j - 1] + dy * t, r, r, a);
          left += step;
          n++;
        }
        left -= d;
      }
      // The thread.
      const c1 = Math.max(3, (m * 0.8) | 0);
      ctx.fillStyle = rkF > 0.05 ? '#ffe2b8' : '#d8fbff';
      for (let pass = 0; pass < 2; pass++) {
        const w0 = wMax * (pass ? 0.24 : 0.6);
        ctx.globalAlpha = (pass ? 0.4 : 0.13) * (0.4 + 0.6 * k);
        ctx.beginPath();
        for (let j = 0; j < c1; j++) {
          const w = w0 * Math.pow(1 - (f[j] / (f[c1 - 1] + 0.0001)) * 0.999, 1.2);
          if (j === 0) ctx.moveTo(x[j] + nx[j] * w, y[j] + ny[j] * w);
          else ctx.lineTo(x[j] + nx[j] * w, y[j] + ny[j] * w);
        }
        for (let j = c1 - 1; j >= 0; j--) {
          const w = w0 * Math.pow(1 - (f[j] / (f[c1 - 1] + 0.0001)) * 0.999, 1.2);
          ctx.lineTo(x[j] - nx[j] * w, y[j] - ny[j] * w);
        }
        ctx.fill();
      }
      // Dust: more of it the faster the puck goes.
      dust.carry += api.dt * (14 + 70 * k);
      while (dust.carry > 1) {
        dust.carry -= 1;
        const i = dust.i;
        dust.i = (i + 1) % dust.n;
        const j = Math.min(m - 1, (rnd() * m * 0.7) | 0);
        const o = (rnd() * 2 - 1) * wMax * 1.1;
        dust.x[i] = x[j] + nx[j] * o;
        dust.y[i] = y[j] + ny[j] * o;
        dust.vx[i] = nx[j] * o * 1.6 + (rnd() - 0.5) * 26 * u;
        dust.vy[i] = ny[j] * o * 1.6 + (rnd() - 0.5) * 26 * u;
        dust.t[i] = 0.55 + rnd() * 0.45;
        dust.c[i] = Math.min(9, ((f[j] / end) * 9 + rnd() * 3) | 0);
      }
      return true;
    },

    score(api, x, y, rot, value, label, side, idx, pop, prog) {
      if (!S) return false;
      const { ctx, u, target } = api;
      const col = side === 'host' ? api.HOST_COL : api.GUEST_COL;
      ctx.translate(x, y);
      if (rot) ctx.rotate(Math.PI);
      ctx.font = api.font(Math.max(10, 13 * u), 800);
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = 0.78;
      ctx.fillText(label, 0, -50 * u);
      let sc = 1;
      let hot = 0;
      if (pop >= 0 && pop < 0.55) {
        sc = 1 + 0.75 * Math.exp(-pop * 7) * Math.cos(pop * 9);
        hot = Math.exp(-pop * 5);
      }
      ctx.save();
      ctx.scale(sc, sc);
      const str = String(value);
      const adv = 36 * u;
      let dx = (-adv * (str.length - 1)) / 2;
      for (let i = 0; i < str.length; i++, dx += adv) {
        const cv = DIGIT[str[i]] ? digit(api, str[i], side) : null;
        if (!cv) continue;
        ctx.globalAlpha = 1;
        api.drawSprite(cv, dx, 0, 1);
        if (hot > 0.02) {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = hot;
          api.drawSprite(cv, dx, 0, 1);
          ctx.globalCompositeOperation = 'source-over';
        }
      }
      if (hot > 0.02) {
        ctx.globalCompositeOperation = 'lighter';
        light(ctx, S.sideDot[side], 0, 0, 90 * u, 90 * u, hot * 0.8);
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.restore();
      // One short tube for each goal to go; the ones scored are lit.
      const bw = 96 * u;
      const n = target <= 21 ? target : 10;
      const gap = Math.max(1.5, 3 * u);
      const cw = (bw - gap * (n - 1)) / n;
      const bh = Math.max(3, 5 * u);
      const by = 46 * u;
      const lit = clamp(prog, 0, 1) * n;
      ctx.fillStyle = 'rgba(8,4,24,0.85)';
      ctx.globalAlpha = 0.75;
      ctx.fillRect(-bw / 2 - 3 * u, by - bh / 2 - 3 * u, bw + 6 * u, bh + 6 * u);
      for (let i = 0; i < n; i++) {
        const bx = -bw / 2 + i * (cw + gap);
        ctx.globalAlpha = 0.3;
        ctx.fillStyle = '#8f86d8';
        ctx.fillRect(bx, by - bh / 2, cw, bh);
        const p = clamp(lit - i, 0, 1);
        if (p < 0.03) continue;
        ctx.globalAlpha = 1;
        ctx.fillStyle = col;
        ctx.fillRect(bx, by - bh / 2, cw * p, bh);
        ctx.fillStyle = SIDE_HOT[side];
        ctx.globalAlpha = 0.85;
        ctx.fillRect(bx + 1, by - bh * 0.16, Math.max(0, cw * p - 2), bh * 0.32);
        ctx.globalCompositeOperation = 'lighter';
        light(ctx, S.sideDot[side], bx + (cw * p) / 2, by, cw * 0.9 + 4 * u, 11 * u, 0.5);
        ctx.globalCompositeOperation = 'source-over';
      }
    },

    glowText(api, str, x, y, size, fill, alpha, weight, glow) {
      const { ctx } = api;
      ctx.font = api.font(size, weight);
      ctx.lineJoin = 'round';
      // A dark bed first, so the letters hold over a bright cloud; then the bloom.
      ctx.strokeStyle = '#05021a';
      ctx.lineWidth = size * 0.24;
      ctx.globalAlpha = alpha * 0.4;
      ctx.strokeText(str, x, y);
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = glow;
      const n = size > 48 * api.u ? 8 : 4; // big words need more steps to look like light
      for (let i = n; i >= 1; i--) {
        const f = i / n;
        ctx.lineWidth = size * (0.05 + 0.42 * f * f);
        ctx.globalAlpha = (alpha * (0.04 + 0.3 * (1 - f))) / (n / 4);
        ctx.strokeText(str, x, y);
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = fill;
      ctx.globalAlpha = alpha;
      ctx.fillText(str, x, y);
    },

    plate(api, w, h, y, alpha) {
      const { ctx } = api;
      ctx.beginPath();
      api.rrPath(ctx, -w / 2, y - h / 2, w, h, h / 2, h / 2);
      ctx.fillStyle = '#070318';
      ctx.globalAlpha = Math.min(0.86, alpha * 1.7);
      ctx.fill();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = '#8a5cff';
      ctx.lineWidth = Math.max(3, h * 0.09);
      ctx.globalAlpha = alpha * 0.3;
      ctx.stroke();
      ctx.lineWidth = Math.max(1, h * 0.028);
      ctx.strokeStyle = '#c9a4ff';
      ctx.globalAlpha = Math.min(1, alpha * 1.5);
      ctx.stroke();
    },

    destroy() {
      S = null;
      for (const o of keys) if (o.cv) o.cv.width = 0;
      if (!holds) return;
      holds = false;
      // The next view (a scene change, a seam-gap step) usually follows at once and wants it again.
      if (--nebulaUsers > 0) return;
      clearTimeout(nebulaDrop);
      nebulaDrop = setTimeout(() => {
        if (nebulaUsers > 0 || !nebula) return;
        nebula.destroy();
        nebula = undefined;
      }, 4000);
    },
  };
}
