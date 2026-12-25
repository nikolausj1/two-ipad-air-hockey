// Bowling sound: Web Audio only. Recorded sounds where the owner picked them on 2026-12-24
// (sounds/SOURCES.md), computed ones elsewhere and while a recording is still loading.
//
//   const sounds = createBowlingSounds(audio);   // audio = the shell's createAudio()
//   sounds.rolling(level01);                      // every frame while the ball rolls
//   sounds.hit(0.8);  sounds.cycle(cyclePlan('rack'));  sounds.call('strike', look);
//
// Plays into audio.output ({ ctx, out } or null until the shell has unlocked sound). While output
// is null every call is a silent no-op, and nothing here ever throws.
//
// The recordings play straight into the shell's output (rack and back through a gain node of their
// own, so the calls can dip them). A recorded crash holds the pins and the pit in it, so for a
// moment the physics' small sounds are left out.
//
// How the computed ones are made. The short physical sounds (a pin, a ball landing, two balls on the rack, a
// clunk of the machine) are small modal syntheses: a handful of damped sine partials at the
// frequencies of the real object plus a snap of band-limited noise, computed ONCE in plain code
// into short buffers (a few variants each, "baked" lazily at first use, no files). Playing one is
// a buffer source with a random pitch, level and pan, so a strike of twenty knocks costs twenty
// cheap sources rather than sixty oscillators. The continuous sounds (the rolling ball, the
// gutter, the return track, the pinsetter's motor) are live node graphs. Everything goes through
// one game bus (a gentle compressor) and one shared convolution room (a generated impulse
// response, built once). Pure ES module: the imports are the pinsetter's timing plan and the
// recording player, no DOM access.

import { cyclePlan, returnPlan } from './cycle.js';
import { createRecordings, slope } from '../../recordings.js';

// The picked recordings; `gain` is the loudness the owner heard each at.
const RECORDED = {
  strike: { src: 'bowling/strike-1', gain: 1 },
  strike2: { src: 'bowling/strike-2', gain: 0.58 },
  few: { src: 'bowling/few', gain: 0.51 },
  clack: { src: 'bowling/clack', takes: 4, gain: 0.21 },
  fall: { src: 'bowling/fall', takes: 3, gain: 0.105 },
  land: { src: 'bowling/land', gain: 0.31 },
  roll: { src: 'bowling/roll', gain: 0.34, start: 0 },
  pit: { src: 'bowling/pit', gain: 0.3 },
  rack: { src: 'bowling/rack', gain: 0.145, bend: 0 },
  back: { src: 'bowling/return', gain: 0.238, bend: 0 },
  knock: { src: 'bowling/knock', gain: 0.306 },
};
// How long after a recorded crash begins the small sounds it already holds are left out, seconds.
const CRASH_HAS_CLACKS = 0.45;
const CRASH_HAS_THE_REST = 0.9; // pins falling and hitting the wall, the ball dropping off the deck
const RACK_SETS = 2.2; // where the new pins touch down in the rack recording, s
const RACK_LIFTED = 0.95; // the two later pieces of it for a 'spare' start here, s
const RACK_SETTING = 1.95;
const BACK_THUMP = 1.4; // where the ball arrives in the return recording, s
// Sounds with no recording of their own borrow one. These bring each to the computed one's level.
const WALL_SHARE = (L) => 0.215 + 0.647 * Math.pow(L, 1.4);
const GUTTER_DROP = 1.13;
const GUTTER_RUN = 1.13;
const TAKE_FIRST = 0.66;
const TAKE_NEXT = 1.1;
const PUT_SHARE = 0.37;

const FLOOR = 0.0001; // never ramp an exponential to 0
const MAX_EVENTS = 16; // short sounds alive at once (a slot each); past this a new one is dropped
const MAX_EVENTS_HARD = 26; // the crash, the machine, the calls and the buzzer may use the last few
const MIN_GAP = 0.025; // the same sound is not started twice within 25 ms (ctx seconds)
const ROLL_STALE_MS = 140; // rolling() not called for this long and the voice fades itself
const TAU2 = Math.PI * 2;

// Reverb send amounts by class (0 none, 1 a whisper, 2 a little, 3 a fair amount, 4 a lot, 5 hall)
const MACH = 0.5; // the pinsetter and the return track sit this far under the rest
const WET = [0, 0.07, 0.16, 0.3, 0.5, 0.75];
const PANS = [-0.8, -0.5, -0.2, 0, 0.2, 0.5, 0.8];

function num(x, def) {
  return typeof x === 'number' && Number.isFinite(x) ? x : def;
}
function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}
function level01(x, def) {
  return clamp(num(x, def), 0, 1);
}
function rand(a, b) {
  return a + Math.random() * (b - a);
}
function pick1(n) {
  return Math.floor(Math.random() * n);
}

// Bell partials (ratio to the prime, weight, decay share): a hum below the strike tone, a
// minor-third tierce and the odd upper partials of struck metal. Same family as the alley's bell.
const BELL_PARTIALS = [
  [0.5, 0.5, 1.0],
  [1.0, 1.0, 0.9],
  [1.183, 0.6, 0.7],
  [1.506, 0.5, 0.5],
  [2.0, 0.7, 0.45],
  [2.514, 0.3, 0.3],
  [2.662, 0.25, 0.25],
];

const PLAN_KEYS = ['guardAt', 'liftAt', 'liftedAt', 'backAt', 'clearAt', 'fwdAt', 'setAt', 'downAt', 'upAt', 'total'];
const RETURN_KEYS = ['liftAt', 'underAt', 'showAt', 'total'];

// A plan with every field a finite, non-decreasing number of ms (missing ones from the defaults),
// returned in seconds. A broken plan from the table never makes the sound throw or go backwards.
function planSeconds(plan, keys, defaults) {
  const out = {};
  let prev = 0;
  for (const k of keys) {
    const v = clamp(num(plan && plan[k], defaults[k]), 0, 20000);
    prev = Math.max(prev, v);
    out[k] = prev / 1000;
  }
  return out;
}

// ==================================================================================================
// Sample synthesis: pure functions on Float32Arrays (no Web Audio), so they can be measured in node.
// ==================================================================================================

function mulberry32(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Damped sine partials. mode = [freq, amp, tau (s, amplitude e-fold), endFreq?, glideTau?]. The
// pitch glides from freq to endFreq with glideTau (a ball's thump falls in pitch as it is
// damped). A 0.6 ms attack ramp keeps every start free of a click.
function addModes(d, rate, t0, modes, gain) {
  const n0 = Math.max(0, Math.round(t0 * rate));
  const att = Math.max(1, Math.round(0.0006 * rate));
  for (const m of modes) {
    const f0 = m[0];
    const amp = m[1] * gain;
    const tau = m[2];
    const f1 = m[3] || f0;
    const gt = m[4] || 0.04;
    let ph = 0;
    for (let i = 0, n = n0; n < d.length; i++, n++) {
      const t = i / rate;
      if (t > tau * 9.2) break;
      const f = f1 + (f0 - f1) * Math.exp(-t / gt);
      ph += (TAU2 * f) / rate;
      d[n] += amp * Math.exp(-t / tau) * Math.sin(ph) * (i < att ? i / att : 1);
    }
  }
}

// A burst of band-limited noise (two-pole lowpass at `hi`, minus a one-pole lowpass at `lo`),
// decaying with tau, level-compensated so its rms is about o.amp / 2 whatever the band.
function addNoise(d, rate, t0, o, r) {
  const n0 = Math.max(0, Math.round(t0 * rate));
  const aH = Math.exp((-TAU2 * o.hi) / rate);
  const aL = Math.exp((-TAU2 * o.lo) / rate);
  const comp = Math.min(12, 0.87 * Math.sqrt((rate / 2) / Math.max(200, o.hi - o.lo)));
  const att = Math.max(1, Math.round(0.0004 * rate));
  let l1 = 0;
  let l2 = 0;
  let h = 0;
  for (let i = 0, n = n0; n < d.length; i++, n++) {
    const t = i / rate;
    if (t > o.tau * 9.2) break;
    const x = r() * 2 - 1;
    l1 = aH * l1 + (1 - aH) * x;
    l2 = aH * l2 + (1 - aH) * l1;
    h = aL * h + (1 - aL) * l2;
    d[n] += (l2 - h) * comp * o.amp * Math.exp(-t / o.tau) * (i < att ? i / att : 1);
  }
}

function lowpass1(d, rate, fc) {
  const a = Math.exp((-TAU2 * fc) / rate);
  let y = 0;
  for (let i = 0; i < d.length; i++) {
    y = a * y + (1 - a) * d[i];
    d[i] = y;
  }
}

// Add src, resampled by k (1 = as is, 1.1 = a tenth higher and shorter), into dst at sample n0.
function mixInto(dst, src, n0, gain, k) {
  const len = Math.floor((src.length - 2) / k);
  for (let i = 0; i < len && n0 + i < dst.length; i++) {
    const p = i * k;
    const j = p | 0;
    const f = p - j;
    dst[n0 + i] += gain * (src[j] * (1 - f) + src[j + 1] * f);
  }
}

// Finish a set of channels: scale the loudest sample to 1, trim the silent tail, fade the last
// 5 ms to exactly zero. Returns a kit entry { ch, dur }.
function fin(chs, rate) {
  let peak = 1e-9;
  for (const d of chs) for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  let end = 0;
  for (const d of chs) for (let i = d.length - 1; i > end; i--) if (Math.abs(d[i]) > 0.004 * peak) end = Math.max(end, i);
  const len = Math.max(8, Math.min(chs[0].length, end + Math.round(0.004 * rate)));
  const fade = Math.min(len >> 1, Math.round(0.005 * rate));
  const out = chs.map((d) => {
    const o = new Float32Array(len);
    for (let i = 0; i < len; i++) o[i] = d[i] / peak;
    for (let i = 0; i < fade; i++) o[len - 1 - i] *= i / fade;
    o[0] = 0;
    return o;
  });
  return { ch: out, dur: len / rate };
}

const buf1 = (rate, secs) => new Float32Array(Math.ceil(secs * rate));

// ---- one wooden pin struck: hard maple with a plastic coat, hollow and bright ----------------------
// Five damped partials between about 700 Hz and 3.5 kHz (a little detuned per variant) over a woody
// body mode near 400 Hz, and a noise snap on the front. 40 to 120 ms.
function bakePin(rate, r, v) {
  const d = buf1(rate, 0.16);
  const f0 = 880 + 45 * v + r() * 40;
  const ratios = [1, 1.6 + 0.06 * r(), 2.35 + 0.08 * r(), 3.1 + 0.1 * r()];
  const amps = [1, 0.9, 0.7, 0.45];
  const taus = [0.019, 0.015, 0.011, 0.008];
  addModes(d, rate, 0, ratios.map((q, i) => [f0 * q, amps[i] * (0.85 + 0.3 * r()), taus[i], f0 * q * 0.985, 0.02]), 1);
  addModes(d, rate, 0, [[f0 * 0.45, 0.3, 0.025]], 1);
  addNoise(d, rate, 0, { amp: 0.7, tau: 0.0025, lo: 2500, hi: 8000 }, r);
  return fin([d], rate);
}

// A pin on the deck, or on another pin lying down: lower and duller, with a short thud in it.
function bakeDeck(rate, r, v) {
  const d = buf1(rate, 0.2);
  const f0 = 300 + 32 * v + r() * 20;
  addModes(d, rate, 0, [[f0, 1, 0.03, f0 * 0.9, 0.03], [f0 * 1.8, 0.5, 0.02], [f0 * 2.9, 0.25, 0.012], [110, 0.6, 0.035, 85, 0.04]], 1);
  addNoise(d, rate, 0, { amp: 0.45, tau: 0.008, lo: 300, hi: 1500 }, r);
  return fin([d], rate);
}

// The ball striking the head pin: the loudest single event. A heavy body falling 100 to 58 Hz, a
// body above it, a wide crack of wood on wood and a bright snap on the very front.
function bakeImpact(rate, r, v) {
  const d = buf1(rate, 0.5);
  addModes(d, rate, 0, [[98 + 6 * v, 1, 0.05, 58, 0.045], [170, 0.55, 0.03, 110, 0.04], [260, 0.3, 0.02]], 1);
  addNoise(d, rate, 0, { amp: 0.9, tau: 0.012, lo: 250, hi: 3500 }, r);
  addNoise(d, rate, 0, { amp: 0.5, tau: 0.004, lo: 1500, hi: 6500 }, r);
  return fin([d], rate);
}

// A pin or the ball against the kickback: a duller thump.
function bakeWall(rate, r) {
  const d = buf1(rate, 0.2);
  addModes(d, rate, 0, [[150, 1, 0.03, 100, 0.03], [340, 0.5, 0.02], [620, 0.3, 0.012]], 1);
  addNoise(d, rate, 0, { amp: 0.5, tau: 0.01, lo: 300, hi: 1400 }, r);
  return fin([d], rate);
}

// A pin going over for good: it lands on the deck, bounces twice smaller and lower, and rolls a
// little on its side (ticks that come faster and softer).
function bakeFall(rate, r, deck, v) {
  const d = buf1(rate, 0.55);
  const at = (t, g, k) => mixInto(d, deck[(v + Math.floor(t * 40)) % deck.length].ch[0], Math.round(t * rate), g, k);
  at(0, 1, 1.02);
  at(0.085 + 0.01 * r(), 0.5, 0.92);
  at(0.17 + 0.015 * r(), 0.28, 0.84);
  let t = 0.22;
  let gap = 0.05;
  let g = 0.14;
  while (t < 0.46) {
    at(t, g * (0.7 + 0.3 * r()), 0.8 + 0.3 * r());
    t += gap;
    gap *= 0.8;
    g *= 0.85;
  }
  return fin([d], rate);
}

// A scatter of knocks over a span, in stereo: o.n knocks, front-loaded, quieter as they go, a
// share of them bright pins (base.pin) and the rest dull (base.deck), each at its own pitch and
// pan. One buffer is a whole stretch of the crash; played alone it is a "pile of pins".
function bakeScatter(rate, r, base, o) {
  const len = Math.ceil((o.span + 0.25) * rate);
  const L = new Float32Array(len);
  const R = new Float32Array(len);
  for (let i = 0; i < o.n; i++) {
    const u = (i + 0.1 + 0.8 * r()) / o.n;
    const at = 0.004 + o.span * Math.pow(u, o.curve);
    const g = (1 - o.fall * u) * (0.55 + 0.45 * r());
    const pool = r() < o.pinFrac ? base.pin : base.deck;
    const src = pool[Math.floor(r() * pool.length)].ch[0];
    const k = 0.88 + 0.3 * r();
    const pan = (r() * 2 - 1) * 0.8;
    const n0 = Math.round(at * rate);
    mixInto(L, src, n0, g * Math.cos(((pan + 1) * Math.PI) / 4), k);
    mixInto(R, src, n0, g * Math.sin(((pan + 1) * Math.PI) / 4), k);
  }
  if (o.lp) {
    lowpass1(L, rate, o.lp);
    lowpass1(R, rate, o.lp);
  }
  return fin([L, R], rate);
}

// A heavy mechanical clunk: metal and wood. A thump falling 120 to 70 Hz, metal modes above it.
function bakeClunk(rate, r, v) {
  const d = buf1(rate, 0.4);
  addModes(d, rate, 0, [[120 + 8 * v, 1, 0.07, 70, 0.05], [280, 0.5, 0.04], [640, 0.25, 0.025], [1150, 0.15, 0.015]], 1);
  addNoise(d, rate, 0, { amp: 0.5, tau: 0.015, lo: 200, hi: 2500 }, r);
  return fin([d], rate);
}

// The ball dropping onto the padded pit: soft and heavy, no wood in it at all.
function bakeCushion(rate, r) {
  const d = buf1(rate, 0.5);
  addModes(d, rate, 0, [[74, 1, 0.055, 44, 0.06]], 1);
  addNoise(d, rate, 0, { amp: 1.1, tau: 0.06, lo: 50, hi: 500 }, r);
  return fin([d], rate);
}

// The ball dropping into the gutter channel: a hollow knock (a plastic-lined trough rings low).
function bakeGutterDrop(rate, r, v) {
  const d = buf1(rate, 0.4);
  addModes(d, rate, 0, [[110, 0.9, 0.04, 75, 0.04], [240 + 10 * v, 1, 0.05], [395, 0.8, 0.04], [610, 0.4, 0.03]], 1);
  addNoise(d, rate, 0, { amp: 0.4, tau: 0.012, lo: 300, hi: 2500 }, r);
  return fin([d], rate);
}

function bakePins(rate) {
  const r = mulberry32(7);
  const K = {};
  K.pin = [0, 1, 2, 3, 4, 5].map((v) => bakePin(rate, r, v));
  K.deck = [0, 1, 2, 3, 4].map((v) => bakeDeck(rate, r, v));
  K.impact = [0, 1, 2].map((v) => bakeImpact(rate, r, v));
  K.wall = [0, 1].map(() => bakeWall(rate, r));
  K.fall = [0, 1, 2].map((v) => bakeFall(rate, r, K.deck, v));
  K.scCrash = [0, 1, 2].map(() => bakeScatter(rate, r, K, { n: 15, span: 0.48, fall: 0.7, curve: 1.5, pinFrac: 0.6 }));
  K.scPit = [0, 1].map(() => bakeScatter(rate, r, K, { n: 9, span: 0.42, fall: 0.6, curve: 1.2, pinFrac: 0, lp: 1500 }));
  K.scPush = [0, 1].map(() => bakeScatter(rate, r, K, { n: 7, span: 0.3, fall: 0.3, curve: 1, pinFrac: 0.2, lp: 2500 }));
  K.scRack10 = [0, 1].map(() => bakeScatter(rate, r, K, { n: 10, span: 0.05, fall: 0.2, curve: 1, pinFrac: 0, lp: 2200 }));
  K.scRack5 = [0, 1].map(() => bakeScatter(rate, r, K, { n: 5, span: 0.05, fall: 0.2, curve: 1, pinFrac: 0, lp: 2200 }));
  K.clunk = [0, 1, 2].map((v) => bakeClunk(rate, r, v));
  K.cushion = [0, 1].map(() => bakeCushion(rate, r));
  K.gutterDrop = [0, 1].map((v) => bakeGutterDrop(rate, r, v));
  return K;
}

// ---- the ball on the lane and on the rack -------------------------------------------------------------

// A 12 to 16 lb ball set down on maple. The body: a low thump at 55 to 90 Hz that falls in pitch
// and dies in 150 to 250 ms.
function bakeLandThump(rate, r, v) {
  const d = buf1(rate, 0.4);
  addModes(d, rate, 0, [[84 + 4 * v, 1, 0.045, 56, 0.05], [150, 0.6, 0.035, 105, 0.04], [235, 0.25, 0.025]], 1);
  return fin([d], rate);
}
// The boards answering: a duller wooden knock, damped modes at 200 to 500 Hz and band-passed noise, 60 to 120 ms.
function bakeLandBoards(rate, r, v) {
  const d = buf1(rate, 0.2);
  addModes(d, rate, 0, [[210 + 12 * v, 0.7, 0.03], [330 + 14 * v, 1, 0.022], [470 + 10 * v, 0.6, 0.016]], 1);
  addNoise(d, rate, 0, { amp: 0.8, tau: 0.025, lo: 150, hi: 900 }, r);
  return fin([d], rate);
}
// The contact click on top: a few ms of bright noise.
function bakeLandClick(rate, r) {
  const d = buf1(rate, 0.03);
  addNoise(d, rate, 0, { amp: 1, tau: 0.0012, lo: 1500, hi: 5000 }, r);
  addModes(d, rate, 0, [[1800, 0.3, 0.002]], 1);
  return fin([d], rate);
}
// A ball set down on the approach: a softer, lower thump and a faint knock of the boards.
function bakePut(rate, r, v) {
  const d = buf1(rate, 0.4);
  addModes(d, rate, 0, [[78 + 4 * v, 1, 0.04, 54, 0.05], [150, 0.5, 0.03, 105, 0.04], [190, 0.35, 0.025], [310, 0.22, 0.02]], 1);
  addNoise(d, rate, 0, { amp: 0.25, tau: 0.02, lo: 120, hi: 700 }, r);
  return fin([d], rate);
}
// Two hard polymer spheres meeting: short, dense, fairly low (a body at 180 to 350 Hz) with a sharp
// click on top (2 to 3 kHz), 50 to 90 ms, damped hard so it does not ring.
function bakeRack(rate, r, v) {
  const d = buf1(rate, 0.12);
  const f = 185 + 52 * v + r() * 15;
  addModes(d, rate, 0, [[f, 1, 0.014, f * 0.9, 0.02], [f * 1.9, 0.45, 0.01], [650 + 40 * v, 0.28, 0.008]], 1);
  addModes(d, rate, 0, [[2300 + 150 * v, 0.55, 0.0016], [3100, 0.25, 0.001]], 1);
  addNoise(d, rate, 0, { amp: 0.6, tau: 0.0012, lo: 1800, hi: 4800 }, r);
  return fin([d], rate);
}
// The faint rattle of the rails after a knock: a few tiny bright ticks, irregular, dying away.
function bakeRailRattle(rate, r) {
  const d = buf1(rate, 0.36);
  let t = 0.004;
  let g = 0.5;
  while (t < 0.3) {
    addNoise(d, rate, t, { amp: g * (0.6 + 0.4 * r()), tau: 0.0022, lo: 2000, hi: 5500 }, r);
    addModes(d, rate, t, [[1500 + 800 * r(), g * 0.2, 0.004]], 1);
    t += 0.018 + 0.05 * r();
    g *= 0.78;
  }
  return fin([d], rate);
}
// A ball lifted from the rack: a soft rub of a hand and resin, swelling and fading with a slow flutter.
function bakeRub(rate, r) {
  const n = Math.ceil(0.34 * rate);
  const d = new Float32Array(n);
  const sm = new Float32Array(n);
  let y = 0;
  const a = Math.exp((-TAU2 * 14) / rate);
  for (let i = 0; i < n; i++) {
    y = a * y + (1 - a) * (r() * 2 - 1);
    sm[i] = y;
  }
  addNoise(d, rate, 0, { amp: 1, tau: 5, lo: 500, hi: 2400 }, r);
  for (let i = 0; i < n; i++) {
    const u = i / n;
    d[i] *= Math.sin(Math.PI * u) * Math.sin(Math.PI * u) * (0.65 + 4 * Math.abs(sm[i]));
  }
  return fin([d], rate);
}
// The neighbours rolling down a place: a short soft low rumble that swells and ends.
function bakeSlide(rate, r) {
  const n = Math.ceil(0.4 * rate);
  const d = new Float32Array(n);
  let y = 0;
  const leak = Math.exp((-TAU2 * 60) / rate);
  for (let i = 0; i < n; i++) {
    y = leak * y + (r() * 2 - 1);
    d[i] = y;
  }
  lowpass1(d, rate, 380);
  for (let i = 0; i < n; i++) {
    const u = i / n;
    d[i] *= Math.pow(Math.sin(Math.PI * Math.pow(u, 0.7)), 2);
  }
  return fin([d], rate);
}

function bakeBall(rate) {
  const r = mulberry32(21);
  const K = {};
  K.landThump = [0, 1, 2].map((v) => bakeLandThump(rate, r, v));
  K.landBoards = [0, 1].map((v) => bakeLandBoards(rate, r, v));
  K.landClick = [0, 1].map(() => bakeLandClick(rate, r));
  K.put = [0, 1].map((v) => bakePut(rate, r, v));
  K.rack = [0, 1, 2, 3].map((v) => bakeRack(rate, r, v));
  K.railRattle = [0, 1].map(() => bakeRailRattle(rate, r));
  K.rub = [bakeRub(rate, r)];
  K.slide = [bakeSlide(rate, r)];
  return K;
}

// ---- the rolling ball ---------------------------------------------------------------------------------

// A seamless loop of brown-ish noise (a rumble: flat below about 45 Hz, falling 6 dB per octave).
function bakeRollLoop(rate, r, secs) {
  const n = Math.round(secs * rate);
  const x = Math.round(0.25 * rate);
  const tmp = new Float32Array(n + x);
  const leak = Math.exp((-TAU2 * 140) / rate);
  let y = 0;
  for (let i = 0; i < tmp.length; i++) {
    y = leak * y + (r() * 2 - 1);
    tmp[i] = y;
  }
  const d = new Float32Array(n);
  for (let i = 0; i < n; i++) d[i] = i < x ? (tmp[i] * i + tmp[n + i] * (x - i)) / x : tmp[i];
  let sum = 0;
  for (let i = 0; i < n; i++) sum += d[i] * d[i];
  const k = 0.2 / Math.sqrt(sum / n);
  for (let i = 0; i < n; i++) d[i] = clamp(d[i] * k, -1, 1);
  return { ch: [d], dur: n / rate };
}
// A board joint under the ball: a quarter of a second of nothing and one small low tick at the
// front. Looped, its playbackRate sets how fast the ticks come.
function bakeJoint(rate, r) {
  const d = buf1(rate, 0.25);
  addModes(d, rate, 0.01, [[170, 1, 0.01], [540, 0.5, 0.006]], 1);
  addNoise(d, rate, 0.01, { amp: 0.6, tau: 0.003, lo: 500, hi: 3000 }, r);
  const e = fin([d], rate);
  const out = new Float32Array(Math.ceil(0.25 * rate));
  out.set(e.ch[0].subarray(0, Math.min(e.ch[0].length, out.length)), Math.round(0.01 * rate));
  return { ch: [out], dur: 0.25 };
}

function bakeRollKit(rate) {
  const r = mulberry32(99);
  return { roll: [bakeRollLoop(rate, r, 3.0)], joint: [bakeJoint(rate, r)] };
}

// ---- the room: a generated impulse response ---------------------------------------------------------
// A long hard hall: 11 ms of pre-delay, a few early reflections, a diffuse tail decaying 60 dB in
// about 1.2 s that gets darker as it goes (a one-pole lowpass whose cutoff falls with time; the
// level is kept flat by compensation so only the colour changes).
function bakeIR(rate) {
  const r = mulberry32(5);
  const len = Math.floor(rate * 1.35);
  const pre = Math.floor(0.011 * rate);
  const chs = [new Float32Array(len), new Float32Array(len)];
  for (const d of chs) {
    let y = 0;
    for (let i = pre; i < len; i++) {
      const t = (i - pre) / rate;
      const k = 0.04 + 0.5 * Math.exp(-t / 0.18);
      y += k * ((r() * 2 - 1) - y);
      d[i] = y * Math.sqrt((2 - k) / k) * 0.5 * Math.exp((-6.91 * t) / 1.2);
    }
    for (let j = 0; j < 7; j++) {
      const idx = pre + Math.floor((0.004 + r() * 0.05) * rate);
      d[idx] += (0.5 + 0.5 * r()) * (r() < 0.5 ? -1 : 1) * Math.exp(-j * 0.3);
    }
    const fade = Math.floor(0.05 * rate);
    for (let i = 0; i < fade; i++) d[len - 1 - i] *= i / fade;
  }
  return chs;
}

// Which group of the kit holds each name (a group is baked once per sample rate, on first use).
const GROUP_OF = {
  pin: 'pins', deck: 'pins', impact: 'pins', wall: 'pins', fall: 'pins', scCrash: 'pins', scPit: 'pins', scPush: 'pins',
  scRack10: 'pins', scRack5: 'pins', clunk: 'pins', cushion: 'pins', gutterDrop: 'pins',
  landThump: 'ball', landBoards: 'ball', landClick: 'ball', put: 'ball', rack: 'ball', railRattle: 'ball', rub: 'ball', slide: 'ball',
  roll: 'roll', joint: 'roll',
};
const BAKERS = { pins: bakePins, ball: bakeBall, roll: bakeRollKit };
const kitCache = new Map(); // `${group}:${rate}` -> baked arrays, shared by every sounds object
const irCache = new Map(); // rate -> impulse response channels

export const _bake = { bakePins, bakeBall, bakeRollKit, bakeIR };

export function createBowlingSounds(audio) {
  const rec = createRecordings(audio, RECORDED);
  let crashAt = -1e9; // ctx time the last recorded crash began
  let rollSince = -1; // ctx time this roll began, or -1
  let ctx = null;
  let out = null;
  let rate = 44100;
  let noiseBuf = null;
  let noiseCtx = null;
  const voiceEnds = []; // ctx end times of live short sounds (one entry per slot)
  const lastAt = {}; // per sound name: ctx time it last started
  const live = new Map(); // source -> its gain node, so quiet() can silence everything
  const bufs = new Map(); // `${name}:${i}` -> { buf, dur }, the AudioBuffers of this context
  const clackTimes = []; // ctx start times of recent clacks (for ducking a burst)
  let watch = null; // interval that fades the roll voice if nobody feeds it
  let roll = null; // the one standing voice of rolling(), or null while it is idle
  let rollSeen = 0;
  // the shared bus, built lazily on the first sound of a context
  let busIn = null; // everything dry goes in here
  let mach = null; // the pinsetter and the return track: a sub-bus the calls duck
  let recMach = null; // the same for their recordings, which pass the bus by
  let sendBus = null; // the reverb input
  let conv = null;
  let wetG = null;
  let machSend = null;
  let ports = {}; // `${pan}:${wet}` -> panner node feeding busIn and the reverb send
  let trims = {}; // level -> a gain node in front of port(0, 1), for the calls
  let curTrim = 1; // set for the length of one call() so all its voices share a level

  // Look up the output for this call. A new context (the shell rebuilt it) drops old state.
  function bind() {
    const o = audio && audio.output;
    if (!o || !o.ctx || !o.out) return false;
    if (o.ctx !== ctx) {
      ctx = o.ctx;
      roll = null; // its graph belongs to the old context
      voiceEnds.length = 0;
      live.clear();
      bufs.clear();
      clackTimes.length = 0;
      noiseBuf = null;
      crashAt = -1e9;
      rollSince = -1;
      busIn = mach = recMach = sendBus = conv = wetG = machSend = null;
      ports = {};
      trims = {};
      rate = ctx.sampleRate || 44100;
    }
    out = o.out;
    if (!noiseBuf || noiseCtx !== ctx) {
      // Built once: two seconds of white noise that every noise voice loops over.
      const len = Math.max(1, Math.floor(rate * 2));
      noiseBuf = ctx.createBuffer(1, len, rate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      noiseCtx = ctx;
    }
    return true;
  }

  function guard(fn) {
    return (...args) => {
      try {
        if (!bind()) return;
        fn(...args);
      } catch {
        /* a sound must never break the game */
      }
    };
  }

  function disconnectAll(...nodes) {
    for (const n of nodes) {
      try {
        if (n) n.disconnect();
      } catch {
        /* ignore */
      }
    }
  }

  // --- the bus and the room ---------------------------------------------------------------

  function buildReverb(into) {
    const c = ctx.createConvolver();
    let ir = irCache.get(rate);
    if (!ir) {
      ir = bakeIR(rate);
      irCache.set(rate, ir);
    }
    const b = ctx.createBuffer(2, ir[0].length, rate);
    b.getChannelData(0).set(ir[0]);
    b.getChannelData(1).set(ir[1]);
    c.buffer = b;
    const w = ctx.createGain();
    w.gain.value = 0.85;
    c.connect(w);
    w.connect(into);
    return { c, w };
  }

  // The game bus: busIn -> a soft limiter -> the shell's master (which has its own compressor; a
  // second compressor here would only flatten the short transients that make a knock a knock).
  // The limiter is a static waveshaper: linear to 0.7, then a smooth knee that never passes 0.92,
  // so a strike, a call and the pinsetter on top of each other cannot clip. Built once per
  // context, on the first sound (so after the audio is unlocked), and every piece is optional: no
  // waveshaper, no convolver (an old browser) and the sounds simply go through as they are.
  function ensureBus() {
    if (busIn) return;
    const bi = ctx.createGain();
    let lim = null;
    if (typeof ctx.createWaveShaper === 'function') {
      lim = ctx.createWaveShaper();
      const n = 2049;
      const curve = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * 2 - 1;
        const ax = Math.abs(x);
        curve[i] = ax < 0.7 ? x : Math.sign(x) * (0.7 + 0.28 * Math.tanh((ax - 0.7) / 0.28));
      }
      lim.curve = curve;
    }
    if (lim) {
      bi.connect(lim);
      lim.connect(out);
    } else {
      bi.connect(out);
    }
    const m = ctx.createGain();
    m.gain.value = MACH;
    m.connect(bi);
    const rm = ctx.createGain();
    rm.gain.value = 1;
    rm.connect(out);
    let sb = null;
    let rv = null;
    let ms = null;
    if (typeof ctx.createConvolver === 'function') {
      try {
        sb = ctx.createGain();
        rv = buildReverb(bi);
        sb.connect(rv.c);
        ms = ctx.createGain();
        ms.gain.value = 0.3;
        m.connect(ms);
        ms.connect(sb);
      } catch {
        sb = rv = ms = null;
      }
    }
    busIn = bi;
    mach = m;
    recMach = rm;
    sendBus = sb;
    conv = rv ? rv.c : null;
    wetG = rv ? rv.w : null;
    machSend = ms;
  }

  // The input for a voice: a panner feeding the bus and, by `wet` class, the reverb send. Ports are
  // built the first time a (pan, wet) pair is used and live as long as the context.
  function port(pan, wet) {
    ensureBus();
    let pi = 3;
    let best = 9;
    const p = clamp(num(pan, 0), -1, 1);
    for (let i = 0; i < PANS.length; i++) {
      const dd = Math.abs(PANS[i] - p);
      if (dd < best) {
        best = dd;
        pi = i;
      }
    }
    const wi = clamp(Math.round(num(wet, 1)), 0, WET.length - 1);
    const key = pi * 10 + wi;
    if (ports[key]) return ports[key];
    let node;
    if (typeof ctx.createStereoPanner === 'function' && PANS[pi] !== 0) {
      node = ctx.createStereoPanner();
      node.pan.value = PANS[pi];
    } else {
      node = ctx.createGain();
    }
    node.connect(busIn);
    if (sendBus && WET[wi] > 0) {
      const sg = ctx.createGain();
      sg.gain.value = WET[wi];
      node.connect(sg);
      sg.connect(sendBus);
    }
    ports[key] = node;
    return node;
  }

  // Where a voice with these options goes: the machine sub-bus, or a pan/wet port.
  function destFor(o) {
    if (o && o.mach) {
      ensureBus();
      return mach;
    }
    if (curTrim !== 1 && !(o && o.pan)) {
      const k = String(curTrim);
      if (!trims[k]) {
        const g = ctx.createGain();
        g.gain.value = curTrim;
        g.connect(port(0, 1));
        trims[k] = g;
      }
      return trims[k];
    }
    return port(o && o.pan, o && o.wet != null ? o.wet : 1);
  }

  // The calls and the buzzer sit above the machine: the pinsetter and the return track dip for them.
  function duck(len) {
    ensureBus(); // recordings need no bus, so a call may be the first to want one
    const now = ctx.currentTime;
    for (const [g, rest] of [[mach, MACH], [recMach, 1]]) {
      g.gain.cancelScheduledValues(now);
      g.gain.setTargetAtTime(rest * 0.5, now, 0.04);
      g.gain.setTargetAtTime(rest, now + len, 0.25);
    }
  }

  // After quiet(): cut the room's tail too, by swapping the convolver for a fresh one.
  function resetReverb() {
    if (!conv || !sendBus || !wetG) return;
    const oldC = conv;
    const oldW = wetG;
    try {
      const now = ctx.currentTime;
      oldW.gain.cancelScheduledValues(now);
      oldW.gain.setTargetAtTime(0, now, 0.008);
      sendBus.disconnect(oldC);
      const rv = buildReverb(busIn);
      sendBus.connect(rv.c);
      conv = rv.c;
      wetG = rv.w;
      if (typeof setTimeout === 'function') {
        const h = setTimeout(() => disconnectAll(oldC, oldW), 120);
        if (h && typeof h.unref === 'function') h.unref();
      } else disconnectAll(oldC, oldW);
    } catch {
      /* ignore */
    }
  }

  // --- baked buffers ----------------------------------------------------------------------

  // The AudioBuffer of variant i of a baked sound, made on first use for this context.
  function B(name, i) {
    const key = name + ':' + i;
    const hit = bufs.get(key);
    if (hit) return hit;
    const group = GROUP_OF[name];
    const gk = group + ':' + rate;
    let kit = kitCache.get(gk);
    if (!kit) {
      kit = BAKERS[group](rate);
      kitCache.set(gk, kit);
    }
    const variants = kit[name];
    const e = variants[((i % variants.length) + variants.length) % variants.length];
    const buf = ctx.createBuffer(e.ch.length, e.ch[0].length, rate);
    for (let c = 0; c < e.ch.length; c++) buf.getChannelData(c).set(e.ch[c]);
    const w = { buf, dur: e.dur };
    bufs.set(key, w);
    return w;
  }
  function nVar(name) {
    return { pin: 6, deck: 5, impact: 3, wall: 2, fall: 3, scCrash: 3, scPit: 2, scPush: 2, scRack10: 2, scRack5: 2, clunk: 3, cushion: 2, gutterDrop: 2, landThump: 3, landBoards: 2, landClick: 2, put: 2, rack: 4, railRattle: 2, rub: 1, slide: 1 }[name] || 1;
  }
  const V = (name) => B(name, pick1(nVar(name)));

  // Play a baked sound at ctx time t. o: gain, rate (pitch and speed together), pan, wet, mach.
  function play(b, t, o) {
    const rt = clamp(num(o && o.rate, 1), 0.4, 2.5);
    const src = ctx.createBufferSource();
    src.buffer = b.buf;
    src.playbackRate.value = rt;
    const g = ctx.createGain();
    g.gain.value = Math.max(0, num(o && o.gain, 0.3));
    src.connect(g);
    g.connect(destFor(o));
    src.start(t);
    src.stop(t + b.dur / rt + 0.03);
    live.set(src, g);
    finish(src, g);
    return t + b.dur / rt;
  }

  // --- voice accounting -----------------------------------------------------------

  // The same sound twice inside `gap` s is dropped; false means "do not play".
  function gate(name, gap) {
    const now = ctx.currentTime;
    if (name in lastAt && now - lastAt[name] < gap && now >= lastAt[name]) return false;
    lastAt[name] = now;
    return true;
  }

  // Claim `w` event slots until `end` (ctx time). False when the cap is reached.
  function claim(end, hard, w) {
    const now = ctx.currentTime;
    for (let i = voiceEnds.length - 1; i >= 0; i--) if (voiceEnds[i] <= now) voiceEnds.splice(i, 1);
    if (voiceEnds.length + w > (hard ? MAX_EVENTS_HARD : MAX_EVENTS)) return false;
    for (let i = 0; i < w; i++) voiceEnds.push(end);
    return true;
  }

  // gate + claim in one: the usual start of a sound. Returns its start time, or -1.
  function begin(name, len, hard, w, gap) {
    if (!gate(name, gap == null ? MIN_GAP : gap)) return -1;
    const t = ctx.currentTime + 0.003;
    if (!claim(t + len, hard, w || 1)) {
      delete lastAt[name];
      return -1;
    }
    return t;
  }

  // --- building blocks (live oscillators and noise) ------------------------------------------

  // Gain envelope: linear attack from near zero, then either an exponential decay back to near
  // zero (a struck sound) or, with opts.flat, a held level and a short linear release (a motor, a
  // fanfare note). Every ramp starts and ends at a defined value, so nothing clicks.
  function env(g, t, attack, peak, dur, o) {
    const a = Math.max(0.0015, attack);
    const d = Math.max(a + 0.004, dur);
    const pk = Math.max(FLOOR * 2, peak);
    g.gain.setValueAtTime(FLOOR, t);
    g.gain.linearRampToValueAtTime(pk, t + a);
    if (o && o.flat) {
      const rel = clamp(num(o.rel, 0.02), 0.002, d - a);
      g.gain.setValueAtTime(pk, t + d - rel);
      g.gain.linearRampToValueAtTime(FLOOR, t + d);
    } else {
      g.gain.exponentialRampToValueAtTime(FLOOR, t + d);
    }
    return d;
  }

  function finish(src, ...others) {
    src.onended = () => {
      live.delete(src);
      disconnectAll(src, ...others);
    };
  }

  // A pitched partial: osc -> (lowpass) -> gain -> its destination (o.wet, o.mach, o.pan).
  // opts: attack, endFreq, lp, lpEnd, flat, rel
  function tone(t, type, freq, dur, gain, opts) {
    const o = opts || {};
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freq), t);
    if (o.endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.endFreq), t + dur);
    const g = ctx.createGain();
    const d = env(g, t, o.attack || 0.003, gain, dur, o);
    let filt = null;
    if (o.lp) {
      filt = ctx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.setValueAtTime(o.lp, t);
      if (o.lpEnd) filt.frequency.exponentialRampToValueAtTime(Math.max(20, o.lpEnd), t + d);
      osc.connect(filt);
      filt.connect(g);
    } else {
      osc.connect(g);
    }
    g.connect(destFor(o));
    osc.start(t);
    osc.stop(t + d + 0.03);
    live.set(osc, g);
    finish(osc, g, filt);
    return t + d;
  }

  // A burst of filtered noise. opts: attack, q, sweepTo, flat, rel, wet, mach
  function noise(t, dur, type, freq, gain, opts) {
    const o = opts || {};
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(Math.max(20, freq), t);
    if (o.sweepTo) f.frequency.linearRampToValueAtTime(Math.max(20, o.sweepTo), t + dur);
    f.Q.value = o.q || 0.7;
    const g = ctx.createGain();
    const d = env(g, t, o.attack || 0.002, gain, dur, o);
    src.connect(f);
    f.connect(g);
    g.connect(destFor(o));
    src.start(t, Math.random() * 0.8);
    src.stop(t + d + 0.03);
    live.set(src, g);
    finish(src, f, g);
    return t + d;
  }

  // One strike of a bell: inharmonic partials, each with its own decay, a faint beating twin of
  // the prime, and a hammer click. `partials` trims the list for rapid runs.
  function bellStrike(t, f0, gain, dur, partials) {
    const n = Math.min(partials, BELL_PARTIALS.length);
    for (let i = 0; i < n; i++) {
      const [ratio, w, share] = BELL_PARTIALS[i];
      tone(t, 'sine', f0 * ratio, Math.max(0.12, dur * share), gain * w, { attack: 0.0015 });
    }
    if (n > 1) tone(t, 'sine', f0 * 1.004, dur * 0.8, gain * 0.45, { attack: 0.0015 }); // slow beat
    noise(t, 0.012, 'bandpass', 4200, gain * 0.35, { q: 1.2 });
  }

  // A heavy mechanical clunk of the machine: a baked thump of metal on wood, pitched by f (Hz of
  // its body, 100 is as baked).
  function clunk(t, gn, f) {
    play(V('clunk'), t, { gain: gn * 1.25, rate: clamp(f / 105, 0.6, 2.2), mach: true });
  }

  // A rumbling voice that follows a schedule: noise -> filter -> flutter -> envelope -> destination.
  // o: type, f0, f1, q, pts [[fraction of dur, gain]...], lfo (Hz), depth (0..1), roll (use the
  // brown loop), to (destination options)
  function rumble(t, dur, o) {
    const src = ctx.createBufferSource();
    src.buffer = o.roll ? B('roll', 0).buf : noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = o.type;
    f.Q.value = o.q || 0.8;
    f.frequency.setValueAtTime(Math.max(20, o.f0), t);
    f.frequency.linearRampToValueAtTime(Math.max(20, o.f1), t + dur);
    const depth = clamp(num(o.depth, 0.4), 0, 0.9);
    const wob = ctx.createGain();
    wob.gain.value = 1 - depth / 2;
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = clamp(num(o.lfo, 3), 0.3, 12);
    const lg = ctx.createGain();
    lg.gain.value = depth / 2;
    lfo.connect(lg);
    lg.connect(wob.gain);
    const g = ctx.createGain();
    g.gain.setValueAtTime(FLOOR, t);
    for (const [u, gn] of o.pts) g.gain.linearRampToValueAtTime(Math.max(FLOOR * 2, gn), t + dur * clamp(u, 0.001, 0.999));
    g.gain.linearRampToValueAtTime(FLOOR, t + dur);
    src.connect(f);
    f.connect(wob);
    wob.connect(g);
    g.connect(destFor(o.to));
    src.start(t, Math.random() * 1.5);
    lfo.start(t);
    src.stop(t + dur + 0.05);
    lfo.stop(t + dur + 0.05);
    live.set(src, g);
    live.set(lfo, lg);
    finish(src, f, wob, g);
    finish(lfo, lg);
    return g;
  }

  // --- the rolling ball -----------------------------------------------------------

  // ONE standing voice for the whole module, fed the ball's speed (0 to 1) every frame. A seamless
  // rumble loop (brown noise) through a lowpass that opens with speed gives the ball's body
  // (about 80 to 380 Hz); a looped white noise through a bandpass is the grain of the boards; both
  // pass a flutter (two slow oscillators, 2 to 6 Hz at game speeds, nudged at random as the ball
  // is never round) and a sub hum sits under them. Separately, board-joint ticks (a looped tick
  // whose playbackRate follows speed). The result recedes with distance: quieter, an airier
  // lowpass closing on it, more of it sent to the room. Everything eases with setTargetAtTime and
  // is touched only when something moved by more than a small step.
  const ROLL_TC = 0.05;
  function rollParams(r, L, far, lb) {
    const now = ctx.currentTime;
    const heavy = (clamp(lb, 8, 16) - 8) / 8;
    const fs = Math.pow(14 / clamp(lb, 8, 16), 0.5);
    r.master.gain.setTargetAtTime(0.3 * Math.pow(L, 0.85) * (1 - 0.4 * far) * (0.85 + 0.3 * heavy), now, ROLL_TC);
    r.bodyLp.frequency.setTargetAtTime((150 + 280 * L) * fs * (1 - 0.35 * far), now, ROLL_TC);
    r.gritBp.frequency.setTargetAtTime((320 + 900 * L) * (1 - 0.4 * far), now, ROLL_TC);
    r.gritG.gain.setTargetAtTime((0.04 + 0.22 * L) * (1 - 0.5 * far), now, ROLL_TC);
    r.tickG.gain.setTargetAtTime((0.025 + 0.06 * L) * (1 - 0.3 * far), now, ROLL_TC);
    r.joint.playbackRate.setTargetAtTime(0.55 + 1.6 * L, now, 0.1);
    r.hum.frequency.setTargetAtTime((34 + 40 * L) * fs, now, ROLL_TC);
    r.humG.gain.setTargetAtTime(0.02 + 0.04 * L, now, ROLL_TC);
    r.air.frequency.setTargetAtTime(9000 * (1 - 0.8 * far), now, 0.15);
    if (r.sendG) r.sendG.gain.setTargetAtTime(0.1 + 0.5 * far, now, 0.15);
    r.level = L;
    r.far = far;
    r.lb = lb;
  }
  // Every third of a second or so the flutter's rate and depth drift a little.
  function rollNudge(r, L) {
    const now = ctx.currentTime;
    if (now < r.nextNudge) return;
    r.nextNudge = now + rand(0.3, 0.6);
    r.lfoA.frequency.setTargetAtTime((2 + 4 * L) * rand(0.8, 1.25), now, 0.15);
    r.lfoB.frequency.setTargetAtTime((0.9 + 1.6 * L) * rand(0.8, 1.3), now, 0.2);
    r.dA.gain.setTargetAtTime(rand(0.12, 0.24), now, 0.2);
  }

  function buildRoll() {
    ensureBus();
    const now = ctx.currentTime;
    const roar = ctx.createBufferSource();
    roar.buffer = B('roll', 0).buf;
    roar.loop = true;
    const bodyLp = ctx.createBiquadFilter();
    bodyLp.type = 'lowpass';
    bodyLp.frequency.value = 120;
    bodyLp.Q.value = 0.9;
    const bodyG = ctx.createGain();
    bodyG.gain.value = 2.2; // the loop is quiet before this (and a lowpass removes most of it)
    const grit = ctx.createBufferSource();
    grit.buffer = noiseBuf;
    grit.loop = true;
    const gritBp = ctx.createBiquadFilter();
    gritBp.type = 'bandpass';
    gritBp.frequency.value = 500;
    gritBp.Q.value = 0.7;
    const gritG = ctx.createGain();
    gritG.gain.value = 0.1;
    const wob = ctx.createGain();
    wob.gain.value = 0.72;
    const ticks = ctx.createBufferSource();
    ticks.buffer = B('joint', 0).buf;
    ticks.loop = true;
    const tickG = ctx.createGain();
    tickG.gain.value = 0.03;
    const hum = ctx.createOscillator();
    hum.type = 'sine';
    hum.frequency.value = 40;
    const humG = ctx.createGain();
    humG.gain.value = 0.08;
    const lfoA = ctx.createOscillator();
    lfoA.type = 'sine';
    lfoA.frequency.value = rand(2, 3);
    const lfoB = ctx.createOscillator();
    lfoB.type = 'sine';
    lfoB.frequency.value = rand(1, 1.7);
    const dA = ctx.createGain();
    dA.gain.value = 0.18;
    const dB = ctx.createGain();
    dB.gain.value = 0.1;
    const master = ctx.createGain();
    master.gain.value = 0;
    const air = ctx.createBiquadFilter();
    air.type = 'lowpass';
    air.frequency.value = 9000;
    air.Q.value = 0.5;
    roar.connect(bodyLp);
    bodyLp.connect(bodyG);
    bodyG.connect(wob);
    grit.connect(gritBp);
    gritBp.connect(gritG);
    gritG.connect(wob);
    hum.connect(humG);
    humG.connect(wob);
    wob.connect(master);
    ticks.connect(tickG);
    tickG.connect(master);
    master.connect(air);
    air.connect(busIn);
    let sendG = null;
    if (sendBus) {
      sendG = ctx.createGain();
      sendG.gain.value = 0.1;
      air.connect(sendG);
      sendG.connect(sendBus);
    }
    lfoA.connect(dA);
    dA.connect(wob.gain);
    lfoB.connect(dB);
    dB.connect(wob.gain);
    const offs = [rand(0, 2), rand(0, 1.5), rand(0, 0.2)];
    roar.start(now, offs[0]);
    grit.start(now, offs[1]);
    ticks.start(now, offs[2]);
    hum.start(now);
    lfoA.start(now);
    lfoB.start(now);
    return {
      ctx, roar, grit, ticks, hum, lfoA, lfoB, joint: ticks, bodyLp, bodyG, gritBp, gritG, wob, tickG, master, air, sendG, humG, dA, dB,
      level: -1, far: -1, lb: -1, born: now, nextNudge: now + 0.4,
    };
  }

  // Release the voice. hard: silence and cut it now (quiet(), sound off); otherwise ease out in ~120 ms.
  function dropRoll(hard) {
    const r = roll;
    if (!r) return;
    roll = null;
    try {
      const now = r.ctx.currentTime;
      r.master.gain.cancelScheduledValues(now);
      if (hard) r.master.gain.setValueAtTime(0, now);
      else r.master.gain.setTargetAtTime(0, now, 0.03);
      const stopT = now + (hard ? 0.01 : 0.16);
      for (const s of [r.roar, r.grit, r.ticks, r.hum, r.lfoA, r.lfoB]) s.stop(stopT);
      if (hard) disconnectAll(r.master);
    } catch {
      /* ignore */
    }
    finish(r.roar, r.bodyLp, r.bodyG, r.wob, r.master, r.air, r.sendG);
    finish(r.grit, r.gritBp, r.gritG);
    finish(r.ticks, r.tickG);
    finish(r.hum, r.humG);
    finish(r.lfoA, r.dA);
    finish(r.lfoB, r.dB);
  }

  function startWatch() {
    if (watch !== null || typeof setInterval !== 'function') return;
    watch = setInterval(() => {
      try {
        if (!roll || Date.now() - rollSeen > ROLL_STALE_MS) {
          dropRoll(false);
          stopWatch();
        }
      } catch {
        stopWatch();
      }
    }, 40);
    if (watch && typeof watch.unref === 'function') watch.unref();
  }

  function stopWatch() {
    if (watch !== null && typeof clearInterval === 'function') clearInterval(watch);
    watch = null;
  }

  // Called every frame: must stay cheap. Builds the voice once, then only moves params on a change.
  // level: the ball's speed 0..1. opts (all optional): far 0..1 (how far down the lane, 0 at the
  // foul line, 1 at the pins; by default it grows over the first 2.3 s of a roll), lb 8..16 (the
  // ball's weight, default 14).
  function rolling(level, opts) {
    try {
      const L = level01(level, 0);
      if (!bind()) {
        dropRoll(true); // sound off: nothing keeps running
        stopWatch();
        return;
      }
      if (L < 0.01) {
        rollSince = -1;
        rec.roll('roll', { share: 0 });
        dropRoll(false);
        stopWatch();
        return;
      }
      if (rollSince < 0) rollSince = ctx.currentTime;
      const o = opts && typeof opts === 'object' ? opts : null;
      const lb = clamp(num(o && o.lb, 14), 8, 16);
      const far = o && typeof o.far === 'number' && Number.isFinite(o.far) ? clamp(o.far, 0, 1) : clamp((ctx.currentTime - rollSince) / 2.3, 0, 1) * 0.6;
      const share = Math.pow(L / 0.75, 1.15) * (1 - 0.5 * far) * (0.85 + (0.3 * (lb - 8)) / 8);
      if (rec.roll('roll', { share, hz: slope(9000, 1200, far) })) {
        dropRoll(false); // the computed voice, if it stood in while the file loaded
        stopWatch();
        return;
      }
      rollSeen = Date.now();
      if (!roll) {
        if (L < 0.02) return;
        roll = buildRoll();
      }
      if (Math.abs(L - roll.level) > 0.02 || Math.abs(far - roll.far) > 0.03 || lb !== roll.lb) rollParams(roll, L, far, lb);
      rollNudge(roll, L);
      startWatch();
    } catch {
      /* a sound must never break the game */
    }
  }

  // Stop everything at once: the standing voice, and every short sound still sounding or still
  // waiting to start. Works from the last known context even when output has just gone null.
  function quiet() {
    try {
      dropRoll(true);
      stopWatch();
      rec.quiet();
      crashAt = -1e9;
      rollSince = -1;
      if (!ctx) return;
      const now = ctx.currentTime;
      for (const [src, g] of Array.from(live)) {
        try {
          g.gain.cancelScheduledValues(now);
          g.gain.setTargetAtTime(0, now, 0.012);
          src.stop(now + 0.08);
        } catch {
          /* ignore */
        }
      }
      live.clear();
      voiceEnds.length = 0;
      clackTimes.length = 0;
      if (mach) {
        mach.gain.cancelScheduledValues(now);
        mach.gain.setValueAtTime(MACH, now);
      }
      if (recMach) {
        recMach.gain.cancelScheduledValues(now);
        recMach.gain.setValueAtTime(1, now);
      }
      resetReverb();
    } catch {
      /* ignore */
    }
  }

  // --- short sounds ---------------------------------------------------------------

  // The ball landing on the lane, in three layers: the heavy thump (a body falling 84 to 56 Hz,
  // dead in 200 ms), the boards answering (a duller wooden knock, 200 to 500 Hz), and a very
  // short click of contact. A gentle set-down is nearly only the thump; a lofted one lands hard
  // and, above about 0.5, bounces once more, smaller, 90 to 150 ms later.
  function release(level) {
    const L = level01(level, 0.5);
    const t = begin('release', 0.6, false, 2);
    if (t < 0) return;
    const g = Math.pow(L, 1.25);
    if (rec.play('land', { t, share: (0.06 + 0.62 * g) / 0.457 })) return;
    const k = rand(0.95, 1.06);
    const pan = rand(-0.1, 0.1);
    play(V('landThump'), t, { gain: 0.06 + 0.62 * g, rate: k, pan, wet: 2 });
    play(V('landBoards'), t, { gain: 0.05 + 0.55 * g, rate: rand(0.95, 1.08), pan, wet: 2 });
    if (L > 0.15) play(V('landClick'), t, { gain: 0.04 + 0.3 * g, rate: rand(0.95, 1.1), pan, wet: 1 });
    if (L > 0.5) {
      const tb = t + rand(0.09, 0.15);
      play(V('landThump'), tb, { gain: 0.3 * g, rate: k * 1.15, pan, wet: 2 });
      play(V('landBoards'), tb, { gain: 0.18 * g, rate: 1.1, pan, wet: 2 });
    }
  }

  // The crash: the ball strikes. `full` (the default): most of a rack goes over, one of two strike
  // recordings; false: a few pins. A recording is the whole crash, pins and pit and all.
  // The computed one, the same either way: the heavy first impact (a body falling 100 to 58 Hz and a wide
  // crack), at once a short burst of 4 to 10 bright pin knocks over about 110 ms, and under them
  // two stretches of the baked scatter (15 knocks each over about 0.5 s, some dull on the deck),
  // quieter as it goes, and a sliding rumble of pins on the boards. The runner's clacks add the
  // knocks of the real collisions.
  function hit(level, opts) {
    const L = level01(level, 0.6);
    // The ball touching another pin while a recorded crash still sounds is part of that crash, not a second one.
    if (inCrash(CRASH_HAS_THE_REST)) return clack(L * 0.8);
    const t = begin('hit', 1.2, true, 5);
    if (t < 0) return;
    const full = !(opts && opts.full === false);
    const name = full ? (Math.random() < 0.6 ? 'strike' : 'strike2') : 'few';
    const played = rec.play(name, { t, share: (0.5 + 0.5 * L) / (full ? 0.925 : 0.8) });
    if (played) {
      if (played.end) crashAt = t; // not when there was no voice free: then nothing is heard twice
      return;
    }
    const f = 0.5 + 0.5 * L;
    play(V('impact'), t, { gain: 0.7 * f + 0.12, rate: rand(0.95, 1.05), wet: 3 });
    const n = 4 + Math.round(6 * L);
    for (let i = 0; i < n; i++) {
      const u = (i + rand(0.1, 0.9)) / n;
      play(V('pin'), t + 0.004 + 0.11 * Math.pow(u, 1.3), {
        gain: 0.3 * f * (1 - 0.5 * u) * rand(0.7, 1),
        rate: rand(0.9, 1.14),
        pan: rand(-0.7, 0.7),
        wet: 3,
      });
    }
    play(V('scCrash'), t + 0.03, { gain: 0.72 * f, rate: rand(0.95, 1.05), wet: 4 });
    if (L > 0.55) play(V('scCrash'), t + 0.1, { gain: 0.5 * f, rate: rand(0.85, 0.95), wet: 4 });
    noise(t + 0.08, 0.5 + 0.2 * L, 'bandpass', 520, 0.012 + 0.03 * L, { q: 0.8, attack: 0.1, sweepTo: 300, wet: 3 });
  }

  /** Is a recorded crash still sounding what this small sound would add? */
  const inCrash = (secs) => ctx.currentTime < crashAt + secs;

  // Pin against pin: one or two bright wooden knocks. The more clacks arrive close together (a
  // strike sends ten or fifteen in 200 ms) the quieter each one is, and past nine in 120 ms a new
  // one is dropped: a crowd of knocks reads as a crash, not as mush. Every knock has its own pitch,
  // variant and pan; a harder one is followed by a second, softer knock as the pins part, or a
  // dull one on the deck.
  function clack(level) {
    if (inCrash(CRASH_HAS_CLACKS)) return;
    const L = level01(level, 0.5);
    const now = ctx.currentTime;
    while (clackTimes.length && clackTimes[0] < now - 0.12) clackTimes.shift();
    const recent = clackTimes.length;
    if (recent >= 9) return;
    const t = begin('clack', 0.3, false, 1, 0.006);
    if (t < 0) return;
    clackTimes.push(now);
    const thin = 1 / (1 + 0.16 * recent);
    const gn = (0.06 + 0.3 * Math.pow(L, 1.2)) * thin;
    if (rec.play('clack', { t, share: gn / 0.29 })) return;
    const pan = rand(-0.7, 0.7);
    play(V('pin'), t, { gain: gn, rate: rand(0.92, 1.14), pan, wet: 3 });
    if (L > 0.4 && Math.random() < 0.6) {
      play(V('pin'), t + rand(0.02, 0.055), { gain: gn * 0.5, rate: rand(0.85, 1.05), pan: clamp(pan + rand(-0.4, 0.4), -1, 1), wet: 3 });
    } else if (L > 0.7 && recent < 3) {
      play(V('deck'), t + rand(0.01, 0.03), { gain: gn * 0.6, rate: rand(0.9, 1.1), pan, wet: 3 });
    }
  }

  // A pin or the ball against a kickback: a duller thump. A low body near 150 Hz, a woody
  // 340 to 620 Hz knock and a soft noise, nothing above 1.5 kHz; a hard one ends in a deck knock.
  function wall(level) {
    if (inCrash(CRASH_HAS_THE_REST)) return;
    const L = level01(level, 0.5);
    const t = begin('wall', 0.35);
    if (t < 0) return;
    // borrowed: the ball-return knock, lower and duller
    if (rec.play('knock', { t, share: WALL_SHARE(L), rate: 0.85, lp: 1500 })) return;
    const pan = rand(-0.5, 0.5);
    play(V('wall'), t, { gain: 0.1 + 0.4 * Math.pow(L, 1.1), rate: rand(0.93, 1.08), pan, wet: 2 });
    if (L > 0.5) play(V('deck'), t + rand(0.035, 0.06), { gain: 0.12 * L, rate: rand(0.85, 1), pan, wet: 3 });
  }

  // A pin going over for good: it lands on the deck, bounces twice smaller and lower, and rolls a
  // little on its side (one baked sequence, a few variants).
  function fall() {
    if (inCrash(CRASH_HAS_THE_REST)) return;
    const t = begin('fall', 0.6);
    if (t < 0) return;
    if (rec.play('fall', { t, share: rand(0.2, 0.34) / 0.27 })) return;
    play(V('fall'), t, { gain: rand(0.2, 0.34), rate: rand(0.9, 1.12), pan: rand(-0.7, 0.7), wet: 3 });
  }

  // The ball dropping into the gutter channel (a hollow knock of the drop) and running down it:
  // higher, hollower and more plastic than the lane (two narrow resonances near 560 and 800 Hz
  // that fall as the ball slows, with a quick flutter) over a faint low rumble; the room rings it.
  function gutter() {
    if (inCrash(CRASH_HAS_THE_REST)) return; // off the side of the deck, in the crash
    const t = begin('gutter', 1.3, false, 3);
    if (t < 0) return;
    // borrowed: the landing for the drop, a piece of the roll, going dull, for the run down the channel
    if (rec.has('land') && rec.has('roll')) {
      rec.play('land', { t, share: GUTTER_DROP, rate: 0.9, lp: 1800 });
      rec.play('roll', { t, at: 0.07, secs: 0.9, rise: 0.06, fall: 0.3, fade: 0.15, bright: [1400, 600], share: GUTTER_RUN });
      return;
    }
    const pan = rand(-0.2, 0.2);
    play(V('gutterDrop'), t, { gain: 0.5, rate: rand(0.95, 1.06), pan, wet: 3 });
    const tr = t + 0.07;
    const rd = 0.85;
    const to = { wet: 3, pan };
    const pts = (k) => [[0.08, 0.6 * k], [0.3, 0.9 * k], [0.7, 0.55 * k], [0.95, 0.2 * k]];
    rumble(tr, rd, { type: 'bandpass', f0: 600, f1: 420, q: 5, pts: pts(0.8), lfo: 5, depth: 0.5, to });
    rumble(tr, rd, { type: 'bandpass', f0: 860, f1: 600, q: 6, pts: pts(0.5), lfo: 4.2, depth: 0.5, to });
    rumble(tr, rd, { type: 'lowpass', f0: 330, f1: 200, q: 0.9, roll: true, pts: pts(0.55), lfo: 3.4, depth: 0.45, to: { wet: 2, pan } });
  }

  // The ball into the pit: a dull, deep thump onto the padded cushion with no wood in it, and the
  // pins tumbling in behind it: a soft, muffled rattle of knocks over about 0.4 s. A harder drop is heavier.
  function pit(level) {
    if (inCrash(CRASH_HAS_THE_REST)) return;
    const L = level01(level, 0.5);
    const t = begin('pit', 0.8, false, 2);
    if (t < 0) return;
    if (rec.play('pit', { t, share: (0.14 + 0.5 * L) / 0.49 })) return;
    play(V('cushion'), t, { gain: 0.14 + 0.5 * L, rate: rand(0.95, 1.05), wet: 3 });
    play(V('scPit'), t + 0.03, { gain: 0.1 + 0.26 * L, rate: rand(0.92, 1.06), wet: 3 });
    play(V('deck'), t + 0.015, { gain: 0.03 + 0.1 * L, rate: 0.8, wet: 3 });
  }

  // Two balls on the rack. rackKnockAt plays the knock itself: a short, dense, fairly low "tock"
  // of a polymer sphere on a polymer sphere (a body at 180 to 350 Hz, a sharp click on top at 2
  // to 3 kHz, 50 to 90 ms, no ring), then one or two quieter bounces 60 to 140 ms apart as the
  // balls settle, and a faint rattle of the rails.
  function rackKnockAt(t, L, extraWet) {
    const wet = extraWet != null ? extraWet : 2;
    const pan = rand(-0.3, 0.3);
    const k = rand(0.95, 1.05);
    play(V('rack'), t, { gain: 0.1 + 0.5 * Math.pow(L, 1.1), rate: k, pan, wet });
    const t1 = t + rand(0.06, 0.14);
    play(V('rack'), t1, { gain: (0.1 + 0.5 * L) * 0.42, rate: k * rand(1.04, 1.14), pan: pan + 0.1, wet });
    if (L > 0.3) play(V('rack'), t1 + rand(0.06, 0.12), { gain: (0.1 + 0.5 * L) * 0.2, rate: k * rand(1.1, 1.25), pan: pan - 0.1, wet });
    play(V('railRattle'), t + 0.012, { gain: 0.05 + 0.13 * L, rate: rand(0.95, 1.1), pan, wet: 2 });
  }
  function rackKnock(level) {
    const L = level01(level, 0.6);
    const t = begin('rackKnock', 0.6, false, 2, 0.05);
    if (t < 0) return;
    if (rec.play('knock', { t, share: (0.1 + 0.5 * Math.pow(L, 1.1)) / 0.491 })) return;
    rackKnockAt(t, L);
  }

  // A ball lifted off the rack: a soft rub of the hand on resin, the neighbours rolling down a
  // place and knocking gently (one or two quiet knocks). A heavier ball (lb 8 to 16) is lower
  // and a little louder.
  function take(lb) {
    const w = clamp(num(lb, 14), 8, 16);
    const t = begin('take', 1.0, false, 3, 0.06);
    if (t < 0) return;
    const heavy = (w - 8) / 8;
    const k = Math.pow(14 / w, 0.55);
    const loud = 0.8 + 0.4 * heavy;
    // borrowed: the ball-return knock twice, the ball off the rack and its neighbour arriving
    if (rec.play('knock', { t, share: TAKE_FIRST * loud ** 1.5, rate: 1.15 * k })) {
      rec.play('knock', { t: t + 0.34, share: TAKE_NEXT * loud ** 1.5, rate: 0.95 * k });
      return;
    }
    const pan = rand(-0.3, 0.3);
    play(B('rub', 0), t, { gain: 0.1 * loud, rate: k * rand(0.95, 1.05), pan, wet: 1 });
    play(B('slide', 0), t + 0.1, { gain: 0.16 * loud, rate: k * rand(0.95, 1.05), pan, wet: 2 });
    const tk = t + 0.34 + rand(0, 0.05);
    play(V('rack'), tk, { gain: 0.16 * loud, rate: k * rand(0.95, 1.03), pan, wet: 2 });
    if (Math.random() < 0.8) play(V('rack'), tk + rand(0.11, 0.2), { gain: 0.08 * loud, rate: k * rand(1.05, 1.15), pan, wet: 2 });
  }

  // A ball set down on the approach: a soft low thump of the boards, no roll after it.
  function put() {
    const t = begin('put', 0.5, false, 1, 0.06);
    if (t < 0) return;
    if (rec.play('land', { t, share: PUT_SHARE, rate: 1.1, lp: 1200 })) return; // borrowed: a soft, dull landing
    play(V('put'), t, { gain: 0.32, rate: rand(0.95, 1.05), pan: rand(-0.15, 0.15), wet: 2 });
  }

  // A ball chosen on the rack: a hard resin tock and a small answering knock of the next ball along.
  function pick() {
    const t = begin('pick', 0.3);
    if (t < 0) return;
    const pan = rand(-0.2, 0.2);
    play(B('rack', 2), t, { gain: 0.3, rate: rand(0.98, 1.05), pan, wet: 2 });
    play(B('rack', 1), t + 0.055, { gain: 0.12, rate: 1.1, pan: pan + 0.15, wet: 2 });
  }

  // --- the pinsetter --------------------------------------------------------------

  // The motor under the whole cycle: a low sawtooth (about 48 Hz, lowpassed) with mains hum at
  // 120 and 240 Hz and a slight irregular wobble, swelling in from t0, loaded (a little higher and
  // louder) while the table or the sweep move, and winding down at the end. `loads` are
  // [start s, end s] spans. Not loud: it is the background.
  function motor(t, total, loads) {
    const pts = [[0, 0.5]];
    for (const [a, b] of loads) {
      if (b - a < 0.05) continue;
      pts.push([a, 0.5], [a + 0.08, 1], [Math.max(a + 0.08, b - 0.06), 1], [b, 0.5]);
    }
    const dur = total + 0.25;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(52, t);
    const hum = ctx.createOscillator();
    hum.type = 'sine';
    hum.frequency.setValueAtTime(120, t);
    const hum2 = ctx.createOscillator();
    hum2.type = 'sine';
    hum2.frequency.setValueAtTime(240, t);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    lp.Q.value = 0.7;
    const g = ctx.createGain();
    g.gain.setValueAtTime(FLOOR, t);
    g.gain.linearRampToValueAtTime(0.05, t + 0.18);
    let last = t + 0.18;
    for (const [s, k] of pts.slice(1)) {
      const at = Math.max(last, t + s);
      g.gain.linearRampToValueAtTime(0.05 * k, at);
      osc.frequency.linearRampToValueAtTime(52 + 8 * (k - 0.5) * 2, at);
      last = at;
    }
    g.gain.linearRampToValueAtTime(0.035, t + total);
    g.gain.linearRampToValueAtTime(FLOOR, t + dur);
    osc.frequency.linearRampToValueAtTime(40, t + dur);
    // a slow flutter on the motor's pitch: the load never quite steady
    const wob = ctx.createOscillator();
    wob.type = 'sine';
    wob.frequency.value = rand(5, 8);
    const wg = ctx.createGain();
    wg.gain.value = 1.2;
    wob.connect(wg);
    wg.connect(osc.frequency);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(FLOOR, t);
    g2.gain.linearRampToValueAtTime(0.016, t + 0.25);
    g2.gain.linearRampToValueAtTime(0.016, t + total);
    g2.gain.linearRampToValueAtTime(FLOOR, t + dur);
    const dest = destFor({ mach: true });
    osc.connect(lp);
    lp.connect(g);
    g.connect(dest);
    hum.connect(g2);
    hum2.connect(g2);
    g2.connect(dest);
    for (const o of [osc, hum, hum2, wob]) {
      o.start(t);
      o.stop(t + dur + 0.03);
    }
    live.set(osc, g);
    live.set(hum, g2);
    live.set(hum2, g2);
    live.set(wob, wg);
    finish(osc, lp, g);
    finish(hum, g2);
    finish(hum2);
    finish(wob, wg);
  }

  // A rising or falling electric whirr: a lowpassed sawtooth sliding f0 to f1 and a band of noise
  // sliding with it, held flat between a short fade in and out.
  function whirr(t, dur, f0, f1, gn) {
    if (dur < 0.06) return;
    const m = { mach: true };
    tone(t, 'sawtooth', f0, dur, gn, { ...m, attack: 0.05, endFreq: f1, lp: 900, flat: true, rel: 0.05 });
    tone(t, 'square', f0 * 2.01, dur, gn * 0.3, { ...m, attack: 0.06, endFreq: f1 * 2.01, lp: 1300, flat: true, rel: 0.05 });
    noise(t, dur, 'bandpass', f0 * 6, gn * 0.45, { ...m, q: 1.5, attack: 0.05, sweepTo: f1 * 6, flat: true, rel: 0.05 });
  }

  // The pinsetter for one cycle. From the plan (ms from the moment the pins are counted): the
  // sweep bar drops with a clunk at guardAt; for a 'spare' the table comes down at liftAt with a
  // whirr, meets the pins with a clunk and lifts them by liftedAt (a latch clack); the sweep runs
  // back from backAt to clearAt with a rising whirr and a rattle of pins pushed along, ending in a
  // fall of pins into the pit; it comes forward again (fwdAt, a falling whirr); the table comes
  // down with the pins from setAt, and downAt is the heavy clunk of it meeting the deck with the
  // pins knocking on it (ten soft knocks nearly together for a 'rack', five for a 'spare'); upAt
  // the table rises and the sweep lifts; at total the motor winds down.
  function cycle(plan) {
    const kind = plan && plan.kind === 'rack' ? 'rack' : 'spare';
    const p = planSeconds(plan, PLAN_KEYS, cyclePlan(kind));
    const t = begin('cycle', p.total + 0.9, true, 5);
    if (t < 0) return;
    const at = (s) => t + s;
    if (rec.has('rack')) {
      ensureBus();
      // A piece of the recording from `from`, heard at `when` s into the cycle (before the start: cut in).
      const piece = (from, when, o) => rec.play('rack', { ...o, t: at(Math.max(0, when)), from: from + Math.max(0, -when), out: recMach });
      if (kind === 'rack') piece(0, p.downAt - RACK_SETS);
      else {
        // The machine takes longer to lift the standing pins: the recording in three overlapping pieces.
        piece(0, 0.1, { secs: 1.75, fade: 0.15 });
        piece(RACK_LIFTED, 1.7, { secs: 1.1, rise: 0.15, fade: 0.15 });
        piece(RACK_SETTING, p.downAt - (RACK_SETS - RACK_SETTING), { rise: 0.1 });
      }
      return;
    }
    const lifts = kind === 'spare' && p.liftedAt - p.liftAt > 0.1;
    const M = { mach: true };
    motor(t, p.total, [
      [p.guardAt, p.guardAt + 0.25],
      lifts ? [p.liftAt, p.liftedAt] : [0, 0],
      [p.backAt, p.fwdAt],
      [p.fwdAt, p.setAt],
      [p.setAt, p.downAt],
      [p.upAt - 0.1, p.total],
    ]);
    // the sweep bar comes down in front of the deck
    clunk(at(p.guardAt + 0.18), 0.13, 140);
    if (lifts) {
      // the table comes down onto the standing pins and picks them up
      whirr(at(p.liftAt), Math.min(0.32, p.liftedAt - p.liftAt), 90, 170, 0.04);
      clunk(at(p.liftAt + Math.min(0.3, (p.liftedAt - p.liftAt) * 0.4)), 0.18, 110);
      whirr(at(p.liftAt + 0.4), Math.max(0, p.liftedAt - p.liftAt - 0.5), 170, 110, 0.03);
      tone(at(p.liftedAt), 'sine', 900, 0.05, 0.05, { ...M, attack: 0.001 }); // the latch
      noise(at(p.liftedAt), 0.015, 'bandpass', 2400, 0.06, { ...M, q: 1.5, attack: 0.001 });
    }
    // the sweep goes back and clears the deck
    const back = p.clearAt - p.backAt;
    whirr(at(p.backAt), back, 80, 250, 0.045);
    noise(at(p.backAt), back, 'bandpass', 420, 0.05, { ...M, q: 0.8, attack: 0.1, sweepTo: 700, flat: true, rel: 0.1 }); // pins pushed on the boards
    play(V('scPush'), at(p.backAt + back * 0.25), { gain: 0.1, rate: rand(0.95, 1.05), ...M });
    clunk(at(p.clearAt - 0.03), 0.16, 85);
    play(V('scPit'), at(p.clearAt - 0.02), { gain: 0.2, rate: rand(0.95, 1.05), ...M }); // the pins fall into the pit
    // the sweep comes forward again
    whirr(at(p.fwdAt), p.setAt - p.fwdAt, 230, 90, 0.035);
    // the table comes down with the pins and sets them on the deck
    whirr(at(p.setAt), Math.max(0, p.downAt - p.setAt - 0.05), 100, 190, 0.04);
    clunk(at(p.downAt), 0.22, 100);
    clunk(at(p.downAt + 0.01), 0.08, 210);
    play(V(kind === 'rack' ? 'scRack10' : 'scRack5'), at(p.downAt), { gain: 0.2, rate: rand(0.95, 1.05), ...M });
    // up again: the table rises, the sweep lifts
    whirr(at(p.upAt), Math.max(0, p.total - p.upAt - 0.04), 200, 100, 0.03);
    clunk(at(p.upAt + 0.12), 0.08, 160);
    tone(at(p.total - 0.02), 'sine', 760, 0.04, 0.04, { ...M, attack: 0.001 }); // the last latch
  }

  // The ball coming home (plan in ms from the moment it reaches the pit). liftAt: the lift takes
  // it, a clank and a short motor whine. From underAt a far, low rumble under the lane (the brown
  // rumble through a lowpass sliding 90 up to 280 Hz, with the flutter of the track's joints and a
  // sub), growing to showAt, where the hood opens and the rails come in (a brighter band and a
  // rattle of ticks, faster as it speeds up) until total, where the ball meets the others on the
  // rack: rackKnockAt, the tock, the settle and the rail rattle.
  function returnBall(plan) {
    const p = planSeconds(plan, RETURN_KEYS, returnPlan());
    const t = begin('return', p.total + 0.9, true, 5);
    if (t < 0) return;
    const at = (s) => t + s;
    // The recording ends on its own knock of ball on ball, so none is added.
    if (rec.has('back')) {
      ensureBus();
      const when = p.total - BACK_THUMP;
      rec.play('back', { t: at(Math.max(0, when)), from: Math.max(0, -when), out: recMach });
      return;
    }
    const M = { mach: true };
    // the lift
    clunk(at(p.liftAt), 0.1, 150);
    tone(at(p.liftAt), 'sawtooth', 70, Math.max(0.1, p.underAt - p.liftAt), 0.03, { ...M, attack: 0.08, endFreq: 110, lp: 300, flat: true, rel: 0.1 });
    // the rumble down the track
    const rd = Math.max(0.2, p.total - p.underAt);
    const t0 = at(p.underAt);
    const showFrac = clamp((p.showAt - p.underAt) / rd, 0.2, 1);
    const pts = [];
    const steps = 14;
    for (let i = 1; i <= steps; i++) {
      const u = (i / steps) * 0.97;
      const grow = u < showFrac ? 0.08 + 0.4 * (u / showFrac) : 0.48 + 0.22 * ((u - showFrac) / Math.max(0.05, 1 - showFrac));
      pts.push([u, grow * (0.8 + 0.2 * Math.abs(Math.sin(i * 1.7))) * 1.3]);
    }
    rumble(t0, rd + 0.05, { type: 'lowpass', f0: 130, f1: 330, q: 1.1, roll: true, pts, lfo: 3, depth: 0.5, to: M });
    tone(t0, 'sine', 60, rd, 0.06, { ...M, attack: 0.3, endFreq: 100, flat: true, rel: 0.15 });
    // the joints of the track, ticking faster and brighter as the ball speeds up
    {
      const ts = ctx.createBufferSource();
      ts.buffer = B('joint', 0).buf;
      ts.loop = true;
      ts.playbackRate.setValueAtTime(0.6, t0);
      ts.playbackRate.linearRampToValueAtTime(1.5, t0 + rd);
      const tlp = ctx.createBiquadFilter();
      tlp.type = 'lowpass';
      tlp.frequency.setValueAtTime(700, t0);
      tlp.frequency.linearRampToValueAtTime(2600, t0 + rd);
      const tg = ctx.createGain();
      tg.gain.setValueAtTime(FLOOR, t0);
      tg.gain.linearRampToValueAtTime(0.03, t0 + rd * 0.5);
      tg.gain.linearRampToValueAtTime(0.09, t0 + rd * 0.97);
      tg.gain.linearRampToValueAtTime(FLOOR, t0 + rd);
      ts.connect(tlp);
      tlp.connect(tg);
      tg.connect(destFor(M));
      ts.start(t0);
      ts.stop(t0 + rd + 0.05);
      live.set(ts, tg);
      finish(ts, tlp, tg);
    }
    // the ball comes out of the hood: the rails in the open, a brighter band and a rattle
    const th = at(p.showAt);
    noise(th, Math.max(0.1, p.total - p.showAt), 'bandpass', 650, 0.045, { ...M, q: 1.2, attack: 0.15, sweepTo: 1100, flat: true, rel: 0.08 });
    for (let tr = th + 0.15, g = 0.05; tr < at(p.total) - 0.2; tr += 0.22, g += 0.012) play(V('railRattle'), tr, { gain: g, rate: rand(0.9, 1.1), wet: 2 });
    // the knock of ball on ball, and the settle
    rackKnockAt(at(p.total), 0.8);
  }

  // The foul buzzer: a harsh mains-style buzz of half a second. Square and sawtooth near 100 Hz
  // (a rectified mains hum: every harmonic, none of them tuned), a second slightly off-pitch pair
  // for the beating that makes it ugly, a rasp of noise, a quick on and off.
  function buzzer() {
    const t = begin('buzzer', 0.7, true);
    if (t < 0) return;
    duck(0.6);
    const d = 0.52;
    const o = { attack: 0.008, flat: true, rel: 0.03 };
    tone(t, 'sawtooth', 100, d, 0.08, { ...o, lp: 2200 });
    tone(t, 'square', 100.7, d, 0.055, { ...o, lp: 1900 });
    tone(t, 'sawtooth', 200.9, d, 0.04, { ...o, lp: 2400 });
    tone(t, 'square', 50, d, 0.07, { ...o, lp: 400 });
    noise(t, d, 'bandpass', 1500, 0.04, { q: 0.6, attack: 0.01, flat: true, rel: 0.03 });
  }

  // --- the calls ------------------------------------------------------------------

  // Look 0: a bell and nothing electronic. A strike one bell, a double two, a turkey a longer
  // ringing run ending on a long bell, a spare a single higher ding, a gutter a dull wooden
  // knock, a split two soft falling notes, a foul two flat clanks.
  function callMechanical(kind, t) {
    const f0 = 1180;
    switch (kind) {
      case 'strike':
        bellStrike(t, f0, 0.13, 1.5, 7);
        break;
      case 'double':
        bellStrike(t, f0, 0.11, 0.9, 5);
        bellStrike(t + 0.24, f0 * 1.06, 0.13, 1.4, 7);
        break;
      case 'turkey':
        for (let i = 0; i < 6; i++) bellStrike(t + i * 0.09, f0 * (1 + 0.003 * (i % 2)), 0.075, 0.5, 3);
        bellStrike(t + 0.6, f0 * 1.06, 0.13, 1.35, 7);
        break;
      case 'spare':
        bellStrike(t, 1580, 0.11, 1.0, 5);
        break;
      case 'gutter':
        play(V('wall'), t, { gain: 0.45, rate: 0.85, wet: 1 });
        tone(t, 'sine', 120, 0.2, 0.2, { attack: 0.003, endFreq: 65 });
        break;
      case 'split':
        bellStrike(t, 990, 0.1, 0.8, 4);
        bellStrike(t + 0.26, 740, 0.1, 1.1, 4);
        break;
      case 'foul':
        for (let i = 0; i < 2; i++) {
          const tc = t + i * 0.22;
          play(V('clunk'), tc, { gain: 0.3, rate: 1.5, wet: 1 });
          tone(tc, 'sine', 640, 0.06, 0.07, { attack: 0.001 });
        }
        break;
      default:
    }
  }

  // One note of a late-1970s arcade fanfare: two square waves a hair apart (the chorus of a cheap
  // sound chip) through a lowpass, flat with a short release.
  function chip(t, f, len, gn, endFreq) {
    const o = { attack: 0.004, flat: true, rel: Math.min(0.05, len * 0.4), lp: 3000, endFreq };
    tone(t, 'square', f, len, gn, o);
    tone(t, 'square', f * 1.008, len, gn * 0.6, { ...o, endFreq: endFreq ? endFreq * 1.008 : undefined });
  }
  function run(t, notes, step, len, gn) {
    notes.forEach((f, i) => chip(t + i * step, f, len, gn));
    return t + notes.length * step;
  }

  // Look 1: square-wave fanfares, each call its own shape.
  function callArcade(kind, t) {
    const g = 0.075;
    switch (kind) {
      case 'strike': {
        const e = run(t, [523, 659, 784, 1047], 0.07, 0.065, g);
        chip(e, 1047, 0.5, g);
        chip(e, 1319, 0.5, g * 0.8);
        for (let i = 0; i < 6; i++) chip(e + 0.5 + i * 0.04, i % 2 ? 1568 : 2093, 0.035, g * 0.5);
        break;
      }
      case 'double': {
        const e = run(t, [523, 659, 784, 1047], 0.065, 0.06, g);
        const e2 = run(e, [659, 784, 1047, 1319], 0.065, 0.06, g);
        chip(e2, 1047, 0.5, g);
        chip(e2, 1319, 0.5, g * 0.8);
        break;
      }
      case 'turkey': {
        for (let i = 0; i < 3; i++) chip(t + i * 0.13, 392, 0.09, g);
        for (let i = 0; i < 12; i++) chip(t + 0.42 + i * 0.04, i % 2 ? 880 : 740, 0.036, g * 0.9);
        const e = run(t + 0.92, [523, 659, 784, 1047, 1319], 0.06, 0.055, g);
        chip(e, 1047, 0.55, g);
        chip(e, 1568, 0.55, g * 0.7);
        break;
      }
      case 'spare':
        chip(t, 784, 0.14, g);
        chip(t + 0.15, 1047, 0.5, g);
        chip(t + 0.15, 1568, 0.5, g * 0.5);
        break;
      case 'gutter':
        run(t, [330, 262, 196], 0.18, 0.16, g);
        chip(t + 0.56, 196, 0.55, g, 62);
        break;
      case 'foul':
        for (let i = 0; i < 6; i++) chip(t + i * 0.12, i % 2 ? 311 : 466, 0.1, g * 1.1);
        chip(t + 0.74, 156, 0.25, g * 1.1);
        break;
      case 'split':
        chip(t, 660, 0.45, g, 330);
        chip(t, 440, 0.45, g, 880);
        run(t + 0.5, [523, 659], 0.1, 0.09, g);
        chip(t + 0.7, 784, 0.25, g * 0.8);
        break;
      default:
    }
  }

  // A synth sweep: a detuned sawtooth pair rising (or falling) f0 to f1 through a lowpass that
  // opens as it goes.
  function sweep(t, f0, f1, dur, gn, lp0, lp1) {
    const o = { attack: 0.03, flat: true, rel: 0.08, endFreq: f1, lp: lp0, lpEnd: lp1 };
    tone(t, 'sawtooth', f0, dur, gn, o);
    tone(t, 'sawtooth', f0 * 1.012, dur, gn * 0.7, { ...o, endFreq: f1 * 1.012 });
  }
  function subDrop(t, dur, gn) {
    tone(t, 'sine', 130, dur, gn, { attack: 0.006, endFreq: 36 });
  }
  function sparkle(t, gn) {
    [1760, 2217, 2637].forEach((f, i) => tone(t + i * 0.035, 'sine', f, 0.5, gn, { attack: 0.003 }));
  }

  // Look 2: synth sweeps and a sub drop.
  function callSynth(kind, t) {
    switch (kind) {
      case 'strike':
        sweep(t, 180, 2400, 0.5, 0.085, 400, 5000);
        noise(t + 0.45, 0.35, 'highpass', 3000, 0.07, { q: 0.7, attack: 0.01 });
        subDrop(t + 0.5, 0.9, 0.28);
        sparkle(t + 0.55, 0.045);
        break;
      case 'double':
        sweep(t, 180, 1800, 0.4, 0.08, 400, 4500);
        sweep(t + 0.4, 300, 2800, 0.4, 0.085, 500, 6000);
        noise(t + 0.78, 0.3, 'highpass', 3000, 0.07, { q: 0.7, attack: 0.01 });
        subDrop(t + 0.8, 0.8, 0.28);
        sparkle(t + 0.85, 0.045);
        break;
      case 'turkey':
        sweep(t, 180, 1500, 0.4, 0.08, 400, 4000);
        sweep(t + 0.45, 260, 2100, 0.4, 0.08, 500, 5000);
        sweep(t + 0.9, 360, 3000, 0.4, 0.085, 600, 6500);
        noise(t + 1.28, 0.3, 'highpass', 3000, 0.07, { q: 0.7, attack: 0.01 });
        subDrop(t + 1.3, 0.6, 0.3);
        sparkle(t + 1.35, 0.045);
        break;
      case 'spare':
        sweep(t, 300, 1500, 0.4, 0.08, 600, 4500);
        tone(t + 0.4, 'sine', 2093, 0.5, 0.09, { attack: 0.003 });
        tone(t + 0.4, 'sine', 3135, 0.35, 0.04, { attack: 0.003 });
        subDrop(t + 0.4, 0.3, 0.15);
        break;
      case 'gutter':
        sweep(t, 700, 50, 0.9, 0.08, 2200, 200);
        tone(t + 0.3, 'sine', 80, 0.6, 0.2, { attack: 0.02, endFreq: 34 });
        break;
      case 'foul':
        sweep(t, 230, 110, 0.55, 0.085, 1600, 500);
        tone(t, 'square', 90, 0.55, 0.065, { attack: 0.01, flat: true, rel: 0.05, lp: 600, endFreq: 70 });
        noise(t, 0.4, 'bandpass', 1200, 0.045, { q: 0.6, attack: 0.01, flat: true, rel: 0.05 });
        subDrop(t + 0.1, 0.5, 0.22);
        break;
      case 'split':
        sweep(t, 300, 1800, 0.55, 0.07, 600, 4500);
        sweep(t, 1800, 300, 0.55, 0.07, 4500, 600);
        subDrop(t + 0.55, 0.5, 0.22);
        tone(t + 0.55, 'sine', 1320, 0.3, 0.06, { attack: 0.003 });
        break;
      default:
    }
  }

  // The big call: kind is strike / double / turkey / spare / gutter / foul / split, look 0, 1 or 2.
  // Everything is over inside about two seconds, and the machine dips under it.
  function call(kind, look) {
    const k = typeof kind === 'string' ? kind : '';
    if (!['strike', 'double', 'turkey', 'spare', 'gutter', 'foul', 'split'].includes(k)) return;
    const lk = Math.round(clamp(num(look, 0), 0, 2));
    const t = begin('call', 2.2, true, 3);
    if (t < 0) return;
    duck(2.0);
    // each look has its own loudness (a bell is sparse, a square wave is not): levelled by trim
    curTrim = lk === 1 ? 1.4 : lk === 2 ? 1.5 : 1.8;
    try {
      if (lk === 1) callArcade(k, t);
      else if (lk === 2) callSynth(k, t);
      else callMechanical(k, t);
    } finally {
      curTrim = 1;
    }
  }

  // The match won: three bright bells climbing, the last one left to ring. Under two seconds.
  function win() {
    const t = begin('win', 2.2, true, 3);
    if (t < 0) return;
    duck(1.8);
    curTrim = 1.5;
    try {
      bellStrike(t, 880, 0.1, 0.7, 5);
      bellStrike(t + 0.16, 1108, 0.1, 0.7, 5);
      bellStrike(t + 0.32, 1320, 0.13, 1.6, 7);
      bellStrike(t + 0.32, 1760, 0.055, 1.2, 3);
    } finally {
      curTrim = 1;
    }
  }

  // The match lost: short and plain. Two soft wooden mallet notes falling a fourth.
  function lose() {
    const t = begin('lose', 1.2, true, 2);
    if (t < 0) return;
    duck(1.0);
    curTrim = 1.4;
    try {
      for (const [dt, f, gn] of [
        [0, 262, 0.18],
        [0.24, 196, 0.2],
      ]) {
        tone(t + dt, 'sine', f, 0.5, gn, { attack: 0.004 });
        tone(t + dt, 'sine', f * 2, 0.18, gn * 0.2, { attack: 0.003 });
        tone(t + dt, 'sine', f * 4.1, 0.05, gn * 0.2, { attack: 0.002 });
        noise(t + dt, 0.015, 'bandpass', 900, gn * 0.25, { q: 0.9 });
      }
    } finally {
      curTrim = 1;
    }
  }

  return {
    rolling,
    quiet,
    release: guard(release),
    hit: guard(hit),
    clack: guard(clack),
    wall: guard(wall),
    fall: guard(fall),
    gutter: guard(gutter),
    pit: guard(pit),
    cycle: guard(cycle),
    returnBall: guard(returnBall),
    rackKnock: guard(rackKnock),
    take: guard(take),
    put: guard(put),
    buzzer: guard(buzzer),
    call: guard(call),
    pick: guard(pick),
    win: guard(win),
    lose: guard(lose),
  };
}
