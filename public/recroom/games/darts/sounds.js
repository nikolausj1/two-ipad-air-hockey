// Darts sound: Web Audio only, synthesised, no sample files. Plus the caller's voice, which is the
// device's own speech (speechSynthesis).
//
//   const sounds = createDartsSounds(audio);   // audio = the shell's createAudio()
//   sounds.thud(0.7, look);  sounds.call('180', look);  sounds.say('one hundred and eighty');
//
// Plays into audio.output ({ ctx, out } or null until the shell has unlocked sound). While output
// is null every call is a silent no-op, and nothing here ever throws. See docs/rec-room/
// CONTRACT-darts.md section 10.
//
// How it is made (the house method of bowling/sounds.js). The short physical sounds (a steel point
// into sisal, a soft tip into plastic, a wire, a dart on the floor, a coin, a latch, the relay of a
// machine) are small modal syntheses: damped sine partials at the frequencies of the real object
// plus a snap of band-limited noise, computed ONCE in plain code into short buffers (a few variants
// each, "baked" lazily at first use), and played with a random pitch, level and pan. The strokes
// of chalk and the ticks of the counter are baked too and laid end to end for the length asked.
// The crowd of the pub is formant-filtered noise (never a synth choir). The fanfares and the
// sweeps are live oscillator graphs. Everything goes through one game bus (a soft limiter) and one
// shared generated room. Pure ES module; one import (the timings), no DOM access.

import { PULL_MS } from './cycle.js';

const FLOOR = 0.0001; // never ramp an exponential to 0
const MAX_EVENTS = 14; // short sounds alive at once (a slot each); past this a new one is dropped
const MAX_EVENTS_HARD = 24; // the calls, the intro and the end of a match may use the last few
const MIN_GAP = 0.02; // the same sound is not started twice within 20 ms (ctx seconds)
const TAU2 = Math.PI * 2;

// Reverb send amounts by class (0 none, 1 a whisper, 2 a little, 3 a fair amount, 4 a lot)
const WET = [0, 0.06, 0.14, 0.26, 0.42];
const PANS = [-0.8, -0.5, -0.2, 0, 0.2, 0.5, 0.8];
export const CALL_KINDS = ['win', 'tie', 'leg', 'bust', '180', 'ton', 'closed', 'bull', 'bounce'];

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
function lookOf(x) {
  return Math.round(clamp(num(x, 0), 0, 2));
}

// Bell partials (ratio to the prime, weight, decay share): a counter bell is a small struck cup:
// a hum under the strike tone, a minor-third tierce and the odd upper partials of struck metal.
const BELL_PARTIALS = [
  [0.5, 0.4, 1.0],
  [1.0, 1.0, 0.9],
  [1.183, 0.6, 0.7],
  [1.506, 0.5, 0.5],
  [2.0, 0.7, 0.45],
  [2.514, 0.3, 0.3],
  [2.662, 0.25, 0.25],
];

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
// pitch glides from freq to endFreq with glideTau. A 0.4 ms attack ramp keeps every start free of
// a click that is not meant.
function addModes(d, rate, t0, modes, gain) {
  const n0 = Math.max(0, Math.round(t0 * rate));
  const att = Math.max(1, Math.round(0.0004 * rate));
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
  const comp = Math.min(12, 0.87 * Math.sqrt(rate / 2 / Math.max(200, o.hi - o.lo)));
  const att = Math.max(1, Math.round(0.0003 * rate));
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

// A band-pass (RBJ biquad, 0 dB at the centre) whose centre glides f0 to f1 over the buffer.
// Returns a new array. The coefficients are refreshed every 16 samples.
function bandpassGlide(x, rate, f0, f1, q) {
  const n = x.length;
  const y = new Float32Array(n);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  let b0 = 0;
  let a1 = 0;
  let a2 = 0;
  for (let i = 0; i < n; i++) {
    if ((i & 15) === 0) {
      const f = clamp(f0 + ((f1 - f0) * i) / n, 40, rate * 0.45);
      const w = (TAU2 * f) / rate;
      const al = Math.sin(w) / (2 * q);
      const a0 = 1 + al;
      b0 = al / a0;
      a1 = (-2 * Math.cos(w)) / a0;
      a2 = (1 - al) / a0;
    }
    const v = b0 * x[i] - b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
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

// ---- the dart into the board -------------------------------------------------------------------
// A steel point driven into compressed sisal is dense and damped. Two layers so that the throw's
// level can set weight and brightness separately: the BODY (the board's thump, most of it between
// 150 and 400 Hz, gone in about 60 ms) and the BRIGHT layer (the point's click and the barrel's
// tiny ring, a few kHz, 40 ms).
function bakeThudBody(rate, r, v) {
  const d = buf1(rate, 0.12);
  const f = 205 + 48 * v + r() * 24;
  addModes(d, rate, 0, [[f, 1, 0.013, f * 0.82, 0.02], [f * 1.5, 0.5, 0.009], [f * 2.2, 0.22, 0.006]], 1);
  addNoise(d, rate, 0, { amp: 0.8, tau: 0.007, lo: 110, hi: 800 }, r);
  return fin([d], rate);
}
function bakeThudBright(rate, r, v) {
  const d = buf1(rate, 0.08);
  addNoise(d, rate, 0, { amp: 1, tau: 0.0007, lo: 2200, hi: 7500 }, r);
  addModes(d, rate, 0, [[3300 + 260 * v + r() * 80, 0.5, 0.01], [4750 + 200 * v, 0.2, 0.007], [1450, 0.25, 0.003]], 1);
  return fin([d], rate);
}
// Look 1: a soft plastic tip into a moulded segment over a hollow cabinet: higher, hollow, with a
// short boxy resonance underneath.
function bakeTock(rate, r, v) {
  const d = buf1(rate, 0.14);
  const f = 610 + 45 * v + r() * 30;
  addModes(d, rate, 0, [[f, 1, 0.012, f * 0.92, 0.02], [f * 1.9, 0.42, 0.008], [f * 3.1, 0.2, 0.005], [345 + 10 * v, 0.55, 0.02]], 1);
  addNoise(d, rate, 0, { amp: 0.3, tau: 0.003, lo: 1800, hi: 5000 }, r);
  return fin([d], rate);
}
// A dart into the surround: a duller knock.
function bakeWall(rate, r, v) {
  const d = buf1(rate, 0.16);
  addModes(d, rate, 0, [[135 + 12 * v, 1, 0.022, 98, 0.03], [310, 0.5, 0.014], [560, 0.25, 0.01]], 1);
  addNoise(d, rate, 0, { amp: 0.4, tau: 0.012, lo: 250, hi: 1200 }, r);
  return fin([d], rate);
}
// A thin steel wire struck by a steel point: bright, inharmonic (the ratios of a stiff bar, not a
// string), short.
function bakeWire(rate, r, v) {
  const d = buf1(rate, 0.3);
  const f = 2350 + 260 * v + r() * 80;
  const ratios = [1, 2.32, 4.18, 6.9];
  const amps = [1, 0.7, 0.5, 0.3];
  const taus = [0.03, 0.022, 0.015, 0.01];
  addModes(d, rate, 0, ratios.map((q, i) => [f * q * (1 + 0.01 * r()), amps[i], taus[i]]), 1);
  addModes(d, rate, 0, [[920, 0.18, 0.02]], 1);
  addNoise(d, rate, 0, { amp: 0.5, tau: 0.0008, lo: 3000, hi: 9000 }, r);
  return fin([d], rate);
}
// A light metal dart touching wood: a tick with a wood body.
function bakeKnock(rate, r, v) {
  const d = buf1(rate, 0.08);
  addModes(d, rate, 0, [[760 + 90 * v, 1, 0.007], [1500 + 120 * v, 0.5, 0.005], [2650, 0.3, 0.003], [215 + 10 * v, 0.5, 0.012]], 1);
  addNoise(d, rate, 0, { amp: 0.5, tau: 0.002, lo: 800, hi: 4000 }, r);
  return fin([d], rate);
}
// A dart landing on the floor and rattling to rest: four knocks that come faster and softer.
function bakeFloor(rate, r, knocks, v) {
  const d = buf1(rate, 0.5);
  const base = [0, 0.118, 0.198, 0.252];
  const gain = [1, 0.62, 0.4, 0.26];
  for (let i = 0; i < 4; i++) {
    const k = knocks[(v + i * 2) % knocks.length].ch[0];
    mixInto(d, k, Math.round((base[i] + 0.006 * (r() - 0.5)) * rate), gain[i] * (0.85 + 0.3 * r()), 0.85 + 0.25 * r());
  }
  return fin([d], rate);
}
// A dart lifted from the holder: a small tick of metal on wood.
function bakeTake(rate, r, v) {
  const d = buf1(rate, 0.06);
  addModes(d, rate, 0, [[2050 + 180 * v, 0.6, 0.004], [820, 0.7, 0.009], [3400, 0.2, 0.002]], 1);
  addNoise(d, rate, 0, { amp: 0.6, tau: 0.0012, lo: 1500, hi: 6000 }, r);
  return fin([d], rate);
}
// The door latch: a metal click and the small second click of it letting go.
function bakeLatch(rate, r, v) {
  const d = buf1(rate, 0.12);
  addModes(d, rate, 0, [[1900 + 120 * v, 0.6, 0.005], [2900, 0.4, 0.003], [640, 0.6, 0.012]], 1);
  addNoise(d, rate, 0, { amp: 0.8, tau: 0.0012, lo: 1200, hi: 6000 }, r);
  addModes(d, rate, 0.024, [[2300, 0.35, 0.003], [720, 0.35, 0.008]], 1);
  addNoise(d, rate, 0.024, { amp: 0.4, tau: 0.001, lo: 1200, hi: 5000 }, r);
  return fin([d], rate);
}
// A coin on metal: a ring of inharmonic partials (a few kHz) with a click, 100 to 300 ms.
function bakeClink(rate, r, v) {
  const d = buf1(rate, 0.4);
  const f = 2950 + 260 * v + r() * 60;
  addModes(d, rate, 0, [[f, 1, 0.05], [f * 2.76, 0.55, 0.03], [f * 5.4, 0.25, 0.017], [f * 0.5, 0.15, 0.04]], 1);
  addNoise(d, rate, 0, { amp: 0.5, tau: 0.001, lo: 2000, hi: 8000 }, r);
  return fin([d], rate);
}
// The machine's relay or solenoid clunking over: a low thump, a plate ringing, two clicks.
function bakeRelay(rate, r, v) {
  const d = buf1(rate, 0.25);
  addModes(d, rate, 0, [[150 + 8 * v, 1, 0.018, 105, 0.03], [420, 0.5, 0.012], [1100, 0.3, 0.006]], 1);
  addNoise(d, rate, 0, { amp: 0.7, tau: 0.0015, lo: 1500, hi: 5000 }, r);
  addModes(d, rate, 0.03, [[900, 0.3, 0.01]], 1);
  addNoise(d, rate, 0.03, { amp: 0.35, tau: 0.0012, lo: 1500, hi: 5000 }, r);
  return fin([d], rate);
}
// A small relay tick of the counter: 10 to 20 ms.
function bakeTick(rate, r, v) {
  const d = buf1(rate, 0.04);
  addModes(d, rate, 0, [[2400 + 200 * v, 1, 0.0022], [900, 0.4, 0.004]], 1);
  addNoise(d, rate, 0, { amp: 0.8, tau: 0.0009, lo: 1200, hi: 5000 }, r);
  return fin([d], rate);
}

function bakeHits(rate) {
  const r = mulberry32(11);
  const K = {};
  K.thudBody = [0, 1, 2, 3].map((v) => bakeThudBody(rate, r, v));
  K.thudBright = [0, 1, 2, 3].map((v) => bakeThudBright(rate, r, v));
  K.tock = [0, 1, 2, 3].map((v) => bakeTock(rate, r, v));
  K.wall = [0, 1].map((v) => bakeWall(rate, r, v));
  K.wire = [0, 1, 2, 3].map((v) => bakeWire(rate, r, v));
  K.knock = [0, 1, 2, 3].map((v) => bakeKnock(rate, r, v));
  K.floor = [0, 1, 2].map((v) => bakeFloor(rate, r, K.knock, v));
  K.take = [0, 1].map((v) => bakeTake(rate, r, v));
  K.latch = [0, 1].map((v) => bakeLatch(rate, r, v));
  K.clink = [0, 1, 2].map((v) => bakeClink(rate, r, v));
  K.relay = [0, 1].map((v) => bakeRelay(rate, r, v));
  K.tick = [0, 1, 2].map((v) => bakeTick(rate, r, v));
  return K;
}

// ---- soft and long sounds -----------------------------------------------------------------------

// The dart leaving the hand: barely there. A little band of air, rising and falling quickly.
function bakeWhoosh(rate, r) {
  const n = Math.ceil(0.16 * rate);
  const d = new Float32Array(n);
  addNoise(d, rate, 0, { amp: 1, tau: 5, lo: 700, hi: 3200 }, r);
  for (let i = 0; i < n; i++) {
    const u = i / n;
    d[i] *= Math.pow(Math.sin(Math.PI * Math.pow(u, 0.7)), 2);
  }
  return fin([d], rate);
}
// A point drawn out of sisal: a soft drag of fibres that builds, and the small tick of it coming free.
function bakePull(rate, r, v) {
  const n = Math.ceil(0.15 * rate);
  const d = new Float32Array(n);
  addNoise(d, rate, 0, { amp: 1, tau: 5, lo: 500 + 60 * v, hi: 2600 }, r);
  const cut = Math.round(0.086 * rate);
  for (let i = 0; i < n; i++) {
    const u = i / cut;
    d[i] *= i < cut ? Math.pow(u, 1.4) * (0.7 + 0.3 * Math.sin(i * 0.011 + v)) : 0;
  }
  const drag = Math.max(1e-6, d.reduce((m, x) => Math.max(m, Math.abs(x)), 0));
  for (let i = 0; i < n; i++) d[i] *= 0.5 / drag;
  addModes(d, rate, 0.088, [[1850 + 120 * v, 0.55, 0.004], [740, 0.4, 0.009]], 1);
  addNoise(d, rate, 0.088, { amp: 0.4, tau: 0.0012, lo: 1200, hi: 5000 }, r);
  return fin([d], rate);
}
// A wooden door creaking open: a sawtooth whose pitch wanders (stick and slip of a dry hinge),
// through a resonant band around 300 to 500 Hz, swelling and fading. 0.9 s.
function bakeCreak(rate, r, v) {
  const n = Math.ceil(0.9 * rate);
  const raw = new Float32Array(n);
  let ph = 0;
  let wob = 0;
  const base = 70 + 12 * v;
  for (let i = 0; i < n; i++) {
    wob += 0.0006 * ((r() * 2 - 1) - wob * 6);
    const u = i / n;
    const f = base * (0.8 + 0.6 * u) * (1 + 6 * wob) * (1 + 0.1 * Math.sin(u * 40 + v));
    ph += f / rate;
    ph -= Math.floor(ph);
    raw[i] = 2 * ph - 1;
  }
  const d = bandpassGlide(raw, rate, 330 + 40 * v, 520 + 40 * v, 4);
  for (let i = 0; i < n; i++) {
    const u = i / n;
    d[i] *= Math.pow(Math.sin(Math.PI * Math.pow(u, 0.8)), 1.5) * (0.6 + 0.4 * Math.abs(Math.sin(u * 30 + v)));
  }
  return fin([d], rate);
}
// Stick chalk on slate: one short scraping stroke, 60 to 140 ms. Noise in a band around 1.8 to 6
// kHz broken up by the stick and slip of the stick (about 100 Hz), and a faint squeak (a narrow
// resonance near 3.5 kHz that glides a little) on top.
function bakeChalkStroke(rate, r, v) {
  const len = 0.06 + 0.02 * v;
  const n = Math.ceil((len + 0.02) * rate);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = r() * 2 - 1;
  const scrape = bandpassGlide(x, rate, 3000, 2400 + 400 * r(), 0.7);
  const squeakSrc = new Float32Array(n);
  for (let i = 0; i < n; i++) squeakSrc[i] = r() * 2 - 1;
  const squeak = bandpassGlide(squeakSrc, rate, 3300 + 250 * v, 3700 + 300 * v, 22);
  const d = new Float32Array(n);
  const f = 85 + 25 * r() + 6 * v;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const u = t / len;
    const env = u >= 1 ? 0 : Math.pow(Math.sin(Math.PI * Math.pow(u, 0.6)), 1.2);
    const slip = 0.55 + 0.45 * Math.abs(Math.sin(Math.PI * f * t + v));
    d[i] = (scrape[i] * 1.0 + squeak[i] * 3.2 * (0.4 + 0.6 * slip)) * env * slip;
  }
  return fin([d], rate);
}

function bakeSoft(rate) {
  const r = mulberry32(23);
  const K = {};
  K.whoosh = [0, 1, 2].map(() => bakeWhoosh(rate, r));
  K.pull = [0, 1, 2].map((v) => bakePull(rate, r, v));
  K.creak = [0, 1].map((v) => bakeCreak(rate, r, v));
  K.chalk = [0, 1, 2, 3, 4, 5].map((v) => bakeChalkStroke(rate, r, v % 4));
  return K;
}

// ---- the pub's voices ---------------------------------------------------------------------------
// A vowel from noise: white noise broken at 90 to 220 Hz (the folds of the throat), through three
// glided band-passes at the formants of the vowel, one short breath of a person. Never a synth.
function voice(rate, r, o) {
  const n = Math.ceil(o.len * rate);
  const x = new Float32Array(n);
  const hz = o.am[0] * (0.9 + 0.25 * r());
  const ph = r() * TAU2;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const rough = 1 - o.am[1] * 0.5 * (1 + Math.sin(TAU2 * hz * (1 + 0.04 * Math.sin(t * 9)) * t + ph));
    x[i] = (r() * 2 - 1) * rough;
  }
  const k = o.scale * (0.92 + 0.2 * r());
  const y = new Float32Array(n);
  const F = o.f;
  for (let j = 0; j < 3; j++) {
    const b = bandpassGlide(x, rate, F[j][0] * k, F[j][1] * k, 6);
    for (let i = 0; i < n; i++) y[i] += b[i] * F[j][2];
  }
  for (let i = 0; i < n; i++) {
    const u = i / n;
    y[i] *= Math.pow(Math.sin(Math.PI * Math.pow(u, o.skew)), 2);
  }
  return y;
}
// A few voices over a short span: o.n voices starting within o.spread of each other.
function bakeCrowdSound(rate, r, o) {
  const d = buf1(rate, o.spread + o.len + 0.05);
  for (let i = 0; i < o.n; i++) {
    const v = voice(rate, r, { ...o, len: o.len * (0.85 + 0.3 * r()), scale: o.scale * (0.9 + 0.25 * r()) });
    mixInto(d, v, Math.round(r() * o.spread * rate), 0.6 + 0.4 * r(), 1);
  }
  lowpass1(d, rate, 4200);
  return fin([d], rate);
}
function bakeCrowd(rate) {
  const r = mulberry32(37);
  const K = {};
  // A short cheer, "ahh-yeah": the vowel opens up and rises, quick onset.
  K.cheer = [0, 1].map(() => bakeCrowdSound(rate, r, { n: 5, spread: 0.09, len: 0.34, scale: 1, skew: 0.6, am: [170, 0.45], f: [[700, 840, 1], [1100, 1350, 0.6], [2500, 2600, 0.3]] }));
  // An "ooh" of the room: closed vowel, slow swell.
  K.ooh = [0, 1].map(() => bakeCrowdSound(rate, r, { n: 4, spread: 0.1, len: 0.46, scale: 1, skew: 0.9, am: [120, 0.5], f: [[330, 300, 1], [880, 800, 0.55], [2300, 2200, 0.2]] }));
  // A low groan of disappointment: dark vowel falling, rough.
  K.groan = [0, 1].map(() => bakeCrowdSound(rate, r, { n: 4, spread: 0.12, len: 0.62, scale: 0.88, skew: 0.8, am: [85, 0.6], f: [[520, 360, 1], [900, 640, 0.5], [2200, 1900, 0.12]] }));
  return K;
}

// ---- assembled runs: chalk strokes and counter ticks laid end to end --------------------------------
// Chalk for ms: strokes 60 to 140 ms with gaps of 40 to 110 ms between. Returns a kit entry.
export function assembleChalk(rate, strokes, ms, r) {
  const total = clamp(ms, 80, 4000) / 1000;
  const d = buf1(rate, total + 0.05);
  let t = 0.004;
  while (t < total - 0.03) {
    const s = strokes[Math.floor(r() * strokes.length)].ch[0];
    const k = 0.9 + 0.25 * r();
    mixInto(d, s, Math.round(t * rate), 0.65 + 0.35 * r(), k);
    t += (s.length / rate) / k + 0.04 + 0.07 * r();
  }
  return fin([d], rate);
}
// Counter ticks for ms: one every 28 to 48 ms, each a little different.
export function assembleTicks(rate, ticks, ms, r) {
  const total = clamp(ms, 60, 3000) / 1000;
  const d = buf1(rate, total + 0.05);
  let t = 0.002;
  let i = 0;
  while (t < total - 0.01 && i < 80) {
    const s = ticks[Math.floor(r() * ticks.length)].ch[0];
    mixInto(d, s, Math.round(t * rate), 0.7 + 0.3 * r(), 0.95 + 0.1 * r());
    t += 0.028 + 0.02 * r();
    i++;
  }
  return fin([d], rate);
}

// ---- the room: a generated impulse response ---------------------------------------------------------
// A small hard room (a games room: 6 ms of pre-delay, a few early reflections, a diffuse tail
// decaying 60 dB in about 0.6 s that gets darker as it goes).
function bakeIR(rate) {
  const r = mulberry32(5);
  const len = Math.floor(rate * 0.75);
  const pre = Math.floor(0.006 * rate);
  const chs = [new Float32Array(len), new Float32Array(len)];
  for (const d of chs) {
    let y = 0;
    for (let i = pre; i < len; i++) {
      const t = (i - pre) / rate;
      const k = 0.05 + 0.5 * Math.exp(-t / 0.12);
      y += k * (r() * 2 - 1 - y);
      d[i] = y * Math.sqrt((2 - k) / k) * 0.5 * Math.exp((-6.91 * t) / 0.6);
    }
    for (let j = 0; j < 6; j++) {
      const idx = pre + Math.floor((0.003 + r() * 0.03) * rate);
      d[idx] += (0.5 + 0.5 * r()) * (r() < 0.5 ? -1 : 1) * Math.exp(-j * 0.3);
    }
    const fade = Math.floor(0.04 * rate);
    for (let i = 0; i < fade; i++) d[len - 1 - i] *= i / fade;
  }
  return chs;
}

const GROUP_OF = {
  thudBody: 'hits', thudBright: 'hits', tock: 'hits', wall: 'hits', wire: 'hits', knock: 'hits', floor: 'hits', take: 'hits',
  latch: 'hits', clink: 'hits', relay: 'hits', tick: 'hits',
  whoosh: 'soft', pull: 'soft', creak: 'soft', chalk: 'soft',
  cheer: 'crowd', ooh: 'crowd', groan: 'crowd',
};
const BAKERS = { hits: bakeHits, soft: bakeSoft, crowd: bakeCrowd };
const kitCache = new Map(); // `${group}:${rate}` -> baked arrays, shared by every sounds object
const irCache = new Map(); // rate -> impulse response channels

export const _bake = { bakeHits, bakeSoft, bakeCrowd, bakeIR, assembleChalk, assembleTicks, mulberry32 };

const FADE_TC = 0.025; // quiet(): time constant of the fade, seconds
const FADE_STOP = 0.2; // quiet(): sources stop this long after (8 time constants)
const SAY_DELAY_MS = 80; // say(): wait after a cancel() before the next phrase (WebKit drops it otherwise)

export function createDartsSounds(audio) {
  let ctx = null;
  let out = null;
  let rate = 44100;
  let noiseBuf = null;
  let noiseCtx = null;
  const voiceEnds = []; // ctx end times of live short sounds (one entry per slot)
  const lastAt = {}; // per sound name: ctx time it last started
  const live = new Map(); // source -> its gain node, so quiet() can silence everything
  const bufs = new Map(); // `${name}:${i}` -> { buf, dur }, the AudioBuffers of this context
  let busIn = null;
  let sendBus = null;
  let conv = null;
  let wetG = null;
  let ports = {}; // `${pan}:${wet}` -> panner node feeding busIn and the reverb send
  let trims = {}; // level -> a gain node in front of port(0, 1), for the calls
  let curTrim = 1; // set for the length of one call() so all its voices share a level
  let waves = {}; // duty -> PeriodicWave
  let runR = mulberry32(991);

  function bind() {
    if (audio && audio.enabled === false) return false; // sound off: no member does any work
    const o = audio && audio.output;
    if (!o || !o.ctx || !o.out) return false;
    if (o.ctx !== ctx) {
      ctx = o.ctx;
      voiceEnds.length = 0;
      live.clear();
      bufs.clear();
      noiseBuf = null;
      busIn = sendBus = conv = wetG = null;
      ports = {};
      trims = {};
      waves = {};
      rate = ctx.sampleRate || 44100;
    }
    out = o.out;
    if (!noiseBuf || noiseCtx !== ctx) {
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
    w.gain.value = 0.8;
    c.connect(w);
    w.connect(into);
    return { c, w };
  }

  // The game bus: busIn -> a soft limiter -> the shell's master. The limiter is a static
  // waveshaper: linear to 0.7, then a smooth knee that never passes 0.98, so a call and a dart
  // on top of each other cannot clip. Every piece is optional (no waveshaper, no convolver: the
  // sounds go through as they are).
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
    let sb = null;
    let rv = null;
    if (typeof ctx.createConvolver === 'function') {
      try {
        sb = ctx.createGain();
        rv = buildReverb(bi);
        sb.connect(rv.c);
      } catch {
        sb = rv = null;
      }
    }
    busIn = bi;
    sendBus = sb;
    conv = rv ? rv.c : null;
    wetG = rv ? rv.w : null;
  }

  // The input for a voice: a panner feeding the bus and, by `wet` class, the reverb send.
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

  function destFor(o) {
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

  // Fade a gain to silence without a click: hold the present value (cancelling a ramp in flight
  // would otherwise leave the param at its earlier peak), then a 25 ms time constant.
  function fadeOut(g, now) {
    const p = g.gain;
    let held = false;
    try {
      if (typeof p.cancelAndHoldAtTime === 'function') {
        p.cancelAndHoldAtTime(now);
        held = true;
      }
    } catch {
      /* fall through to the plain way */
    }
    if (!held) {
      const v = p.value;
      p.cancelScheduledValues(now);
      if (typeof v === 'number' && Number.isFinite(v)) p.setValueAtTime(v, now);
    }
    p.setTargetAtTime(0, now, FADE_TC);
  }

  // After quiet(): cut the room's tail too, by swapping the convolver for a fresh one.
  function resetReverb() {
    if (!conv || !sendBus || !wetG) return;
    const oldC = conv;
    const oldW = wetG;
    try {
      const now = ctx.currentTime;
      fadeOut(oldW, now);
      sendBus.disconnect(oldC);
      const rv = buildReverb(busIn);
      sendBus.connect(rv.c);
      conv = rv.c;
      wetG = rv.w;
      if (typeof setTimeout === 'function') {
        const h = setTimeout(() => disconnectAll(oldC, oldW), 260);
        if (h && typeof h.unref === 'function') h.unref();
      } else disconnectAll(oldC, oldW);
    } catch {
      /* ignore */
    }
  }

  // --- baked buffers ----------------------------------------------------------------------

  function kitOf(name) {
    const group = GROUP_OF[name];
    const gk = group + ':' + rate;
    let kit = kitCache.get(gk);
    if (!kit) {
      kit = BAKERS[group](rate);
      kitCache.set(gk, kit);
    }
    return kit;
  }

  // The AudioBuffer of variant i of a baked sound, made on first use for this context.
  function B(name, i) {
    const key = name + ':' + i;
    const hit = bufs.get(key);
    if (hit) return hit;
    const variants = kitOf(name)[name];
    const e = variants[((i % variants.length) + variants.length) % variants.length];
    const w = fromEntry(e);
    bufs.set(key, w);
    return w;
  }
  function fromEntry(e) {
    const buf = ctx.createBuffer(e.ch.length, e.ch[0].length, rate);
    for (let c = 0; c < e.ch.length; c++) buf.getChannelData(c).set(e.ch[c]);
    return { buf, dur: e.dur };
  }
  function nVar(name) {
    return { thudBody: 4, thudBright: 4, tock: 4, wall: 2, wire: 4, knock: 4, floor: 3, take: 2, latch: 2, clink: 3, relay: 2, tick: 3, whoosh: 3, pull: 3, creak: 2, cheer: 2, ooh: 2, groan: 2 }[name] || 1;
  }
  const V = (name) => B(name, pick1(nVar(name)));

  // Play a baked sound at ctx time t. o: gain, rate (pitch and speed together), pan, wet.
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

  function gate(name, gap) {
    const now = ctx.currentTime;
    if (name in lastAt && now - lastAt[name] < gap && now >= lastAt[name]) return false;
    lastAt[name] = now;
    return true;
  }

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
  // zero (a struck sound) or, with opts.flat, a held level and a short linear release.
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

  // A pulse wave of the given duty (0 to 1), as a PeriodicWave; a plain square where there is no
  // createPeriodicWave.
  function pulseWave(duty) {
    const key = String(duty);
    if (waves[key]) return waves[key];
    if (typeof ctx.createPeriodicWave !== 'function') return null;
    const N = 48;
    const re = new Float32Array(N);
    const im = new Float32Array(N);
    for (let n = 1; n < N; n++) {
      const s = Math.sin(n * Math.PI * duty);
      re[n] = ((2 / (n * Math.PI)) * s * Math.cos(n * Math.PI * duty)) * 0.9;
      im[n] = ((2 / (n * Math.PI)) * s * s) * 0.9;
    }
    waves[key] = ctx.createPeriodicWave(re, im);
    return waves[key];
  }

  // A pitched partial: osc -> (lowpass) -> gain -> its destination. type may be 'pulse25' or
  // 'pulse12' (narrow pulses of a sound chip). opts: attack, endFreq, lp, lpEnd, flat, rel, wet, pan
  function tone(t, type, freq, dur, gain, opts) {
    const o = opts || {};
    const osc = ctx.createOscillator();
    let wave = null;
    if (type === 'pulse25' || type === 'pulse12') wave = pulseWave(type === 'pulse25' ? 0.25 : 0.125);
    if (wave && typeof osc.setPeriodicWave === 'function') osc.setPeriodicWave(wave);
    else osc.type = type === 'pulse25' || type === 'pulse12' ? 'square' : type;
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

  // A burst of filtered noise. opts: attack, q, sweepTo, flat, rel, wet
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

  // One strike of a counter bell: inharmonic partials with their own decays, a faint beating twin
  // of the prime, and the click of the clapper.
  function bellStrike(t, f0, gain, dur, partials) {
    const n = Math.min(partials, BELL_PARTIALS.length);
    for (let i = 0; i < n; i++) {
      const [ratio, w, share] = BELL_PARTIALS[i];
      tone(t, 'sine', f0 * ratio, Math.max(0.1, dur * share), gain * w, { attack: 0.0012 });
    }
    if (n > 1) tone(t, 'sine', f0 * 1.004, dur * 0.8, gain * 0.45, { attack: 0.0012 });
    noise(t, 0.01, 'bandpass', 4600, gain * 0.35, { q: 1.2 });
  }

  // --- the dart and the board -----------------------------------------------------------

  // A steel point into sisal (looks 0 and 2): the body and the bright layer, each scaled by the
  // level on its own, so a soft throw is mostly a dull thump and a hard one has the click and the
  // ring of the barrel. Look 1: a plastic tock (one layer).
  function thud(level, look) {
    const L = level01(level, 0.6);
    const lk = lookOf(look);
    const t = begin('thud', 0.14, false, lk === 1 ? 1 : 2);
    if (t < 0) return;
    const rt = rand(0.95, 1.06);
    const pan = rand(-0.1, 0.1);
    if (lk === 1) {
      play(V('tock'), t, { gain: 0.14 + 0.36 * Math.pow(L, 1.1), rate: rt, pan, wet: 2 });
      return;
    }
    const vi = pick1(4);
    play(B('thudBody', vi), t, { gain: 0.1 + 0.5 * Math.pow(L, 1.1), rate: rt, pan, wet: 1 });
    play(B('thudBright', pick1(4)), t, { gain: 0.015 + 0.2 * Math.pow(L, 1.8), rate: rand(0.95, 1.08), pan, wet: 1 });
  }

  function wall(level) {
    const L = level01(level, 0.5);
    const t = begin('wall', 0.2, false, 1);
    if (t < 0) return;
    play(V('wall'), t, { gain: 0.1 + 0.4 * L, rate: rand(0.92, 1.08), pan: rand(-0.4, 0.4), wet: 2 });
  }

  function wire() {
    const t = begin('wire', 0.3, false, 1);
    if (t < 0) return;
    play(V('wire'), t, { gain: rand(0.14, 0.2), rate: rand(0.95, 1.06), pan: rand(-0.2, 0.2), wet: 2 });
  }

  function floor() {
    const t = begin('floor', 0.55, false, 2, 0.1);
    if (t < 0) return;
    play(V('floor'), t, { gain: rand(0.2, 0.28), rate: rand(0.92, 1.08), pan: rand(-0.3, 0.3), wet: 3 });
  }

  function whoosh(level) {
    const L = level01(level, 0.5);
    const t = begin('whoosh', 0.2, false, 1, 0.05);
    if (t < 0) return;
    play(V('whoosh'), t, { gain: 0.02 + 0.09 * L, rate: rand(0.9, 1.15), pan: rand(-0.2, 0.2), wet: 1 });
  }

  function take() {
    const t = begin('take', 0.08, false, 1, 0.05);
    if (t < 0) return;
    play(V('take'), t, { gain: rand(0.1, 0.16), rate: rand(0.94, 1.08), pan: rand(-0.5, 0.5), wet: 1 });
  }

  // The machine counting the dart (look 1 only): a short chirp of a pulse wave whose pitch
  // follows the score (0 to 60: from about A4 up to a little over G6).
  function blip(score, look) {
    if (lookOf(look) !== 1) return;
    const s = clamp(num(score, 0), 0, 60);
    const t = begin('blip', 0.1, false, 1, 0.04);
    if (t < 0) return;
    const f = 440 * Math.pow(2, (s / 60) * 1.75);
    tone(t, 'pulse25', f, 0.075, 0.05, { attack: 0.002, flat: true, rel: 0.02, lp: 4500, endFreq: f * 1.12, wet: 1 });
  }

  // Chalk on slate for ms: strokes, with a faint squeak. Look 0.
  function chalk(ms) {
    const m = clamp(num(ms, 600), 80, 4000);
    const t = begin('chalk', m / 1000 + 0.1, false, 2, 0.1);
    if (t < 0) return;
    const e = assembleChalk(rate, kitOf('chalk').chalk, m, runR);
    play(fromEntry(e), t, { gain: 0.18, rate: 1, pan: rand(-0.1, 0.1), wet: 1 });
  }

  // Digits counting down for ms: relay ticks. Look 1.
  function tick(ms) {
    const m = clamp(num(ms, 500), 60, 3000);
    const t = begin('tick', m / 1000 + 0.1, false, 2, 0.1);
    if (t < 0) return;
    const e = assembleTicks(rate, kitOf('tick').tick, m, runR);
    play(fromEntry(e), t, { gain: 0.1, rate: 1, pan: rand(-0.1, 0.1), wet: 1 });
  }

  // n darts pulled from the board one after another over PULL_MS.
  function pull(n) {
    const k = Math.round(clamp(num(n, 3), 1, 6));
    const t = begin('pull', PULL_MS / 1000 + 0.2, false, 2, 0.1);
    if (t < 0) return;
    for (let i = 0; i < k; i++) {
      play(V('pull'), t + (i * PULL_MS) / 1000 / k + 0.02 * Math.random(), { gain: rand(0.08, 0.14), rate: rand(0.92, 1.1), pan: rand(-0.3, 0.3), wet: 1 });
    }
  }

  // --- the starts of a match ----------------------------------------------------------------

  // Look 0: a latch, a low creak of two oak doors, a soft knock as each meets its stop. About 1.5 s.
  function doors() {
    const t = begin('doors', 1.8, true, 4, 0.5);
    if (t < 0) return;
    play(V('latch'), t, { gain: 0.2, rate: rand(0.95, 1.05), wet: 2 });
    play(B('creak', 0), t + 0.1, { gain: 0.13, rate: 0.95, pan: -0.3, wet: 2 });
    play(B('creak', 1), t + 0.16, { gain: 0.1, rate: 1.1, pan: 0.3, wet: 2 });
    play(V('wall'), t + 1.0, { gain: 0.22, rate: 0.8, pan: -0.35, wet: 3 });
    play(V('wall'), t + 1.07, { gain: 0.18, rate: 0.72, pan: 0.35, wet: 3 });
  }

  // Look 1: a coin through a mechanism (three clinks falling in pitch), a relay clunk, then a short
  // rising square-wave start-up jingle (original). About 1.5 s.
  function coin() {
    const t = begin('coin', 1.9, true, 4, 0.5);
    if (t < 0) return;
    [[0, 1.0, 0.16], [0.095, 0.84, 0.13], [0.18, 0.7, 0.11]].forEach(([dt, k, g], i) => play(B('clink', i), t + dt, { gain: g, rate: k, wet: 2, pan: -0.1 }));
    play(V('relay'), t + 0.42, { gain: 0.32, rate: 1, wet: 1 });
    curTrim = 1.2;
    try {
      const notes = [[523, 0.07], [659, 0.07], [784, 0.07], [1047, 0.07], [784, 0.07], [1047, 0.07], [1319, 0.07], [1568, 0.4]];
      let at = t + 0.62;
      for (const [f, len] of notes) {
        chip(at, f, len, 0.06);
        at += len + 0.012;
      }
    } finally {
      curTrim = 1;
    }
  }

  // Look 2: fluorescent black-light tubes striking: two flickers of buzz (each with the tick of
  // the starter), then a steady faint hum that fades. About 2 s.
  function power() {
    const t = begin('power', 2.4, true, 5, 0.5);
    if (t < 0) return;
    const flick = (at, len, gn) => {
      tone(at, 'sawtooth', 120, len, gn, { attack: 0.003, flat: true, rel: 0.01, lp: 1400 });
      tone(at, 'sine', 60, len, gn * 0.6, { attack: 0.003, flat: true, rel: 0.01 });
      noise(at, 0.006, 'bandpass', 2800, gn * 1.2, { q: 1.2 });
    };
    flick(t, 0.06, 0.05);
    flick(t + 0.17, 0.08, 0.06);
    flick(t + 0.37, 0.05, 0.05);
    // the steady hum: mains at 120 Hz with its harmonics, easing in and out
    const humAt = t + 0.52;
    const humLen = 1.6;
    tone(humAt, 'sawtooth', 120, humLen, 0.034, { attack: 0.12, flat: true, rel: 0.9, lp: 700 });
    tone(humAt, 'sine', 60, humLen, 0.03, { attack: 0.12, flat: true, rel: 0.9 });
    tone(humAt, 'sine', 240.6, humLen, 0.012, { attack: 0.12, flat: true, rel: 0.9 });
    noise(humAt, humLen, 'highpass', 5000, 0.006, { q: 0.7, attack: 0.15, flat: true, rel: 0.9 });
  }

  // --- the calls ------------------------------------------------------------------------

  // A voice of the pub: a baked crowd sound at a level, kept low under the bell.
  function crowd(name, t, gain, k) {
    play(V(name), t, { gain, rate: k || 1, wet: 3, pan: rand(-0.15, 0.15) });
  }
  function knock(t, gain, k) {
    play(V('wall'), t, { gain, rate: k, wet: 2 });
  }

  // Look 0: a pub and nothing electronic. The brass counter bell for the good news (twice for 180
  // and a win), a few voices' cheer or "ooh" kept brief and low, a groan or a dull knock for the bad.
  function callPub(kind, t) {
    const f0 = 1650;
    switch (kind) {
      case 'win':
        bellStrike(t, f0, 0.12, 1.1, 7);
        bellStrike(t + 0.24, f0 * 1.06, 0.13, 1.5, 7);
        crowd('cheer', t + 0.12, 0.2);
        crowd('cheer', t + 0.5, 0.13, 0.95);
        break;
      case '180':
        bellStrike(t, f0, 0.11, 0.9, 6);
        bellStrike(t + 0.22, f0 * 1.04, 0.12, 1.3, 7);
        crowd('cheer', t + 0.1, 0.17);
        break;
      case 'tie':
        bellStrike(t, f0 * 0.84, 0.09, 1.0, 5);
        crowd('ooh', t + 0.15, 0.12, 0.95);
        break;
      case 'leg':
        bellStrike(t, f0, 0.1, 1.1, 6);
        crowd('cheer', t + 0.1, 0.1, 1.05);
        break;
      case 'ton':
        bellStrike(t, f0 * 1.1, 0.085, 0.8, 5);
        crowd('ooh', t + 0.08, 0.09, 1.1);
        break;
      case 'closed':
        bellStrike(t, f0 * 1.3, 0.06, 0.45, 4);
        break;
      case 'bull':
        bellStrike(t, f0 * 1.06, 0.1, 1.0, 6);
        crowd('cheer', t + 0.1, 0.12, 1.1);
        break;
      case 'bust':
        crowd('groan', t, 0.2, 1);
        knock(t + 0.05, 0.3, 0.78);
        break;
      case 'bounce':
        knock(t, 0.3, 0.9);
        crowd('groan', t + 0.08, 0.1, 1.25);
        break;
      default:
    }
  }

  // One note of a late-1980s coin-op fanfare: a narrow pulse and a square a hair apart (the
  // chorus of a cheap sound chip) through a lowpass, flat with a short release.
  function chip(t, f, len, gn, endFreq) {
    const o = { attack: 0.003, flat: true, rel: Math.min(0.04, len * 0.4), lp: 4200, endFreq, wet: 1 };
    tone(t, 'pulse25', f, len, gn, o);
    tone(t, 'square', f * 1.006, len, gn * 0.5, { ...o, endFreq: endFreq ? endFreq * 1.006 : undefined });
  }
  function run(t, notes, step, len, gn) {
    notes.forEach((f, i) => chip(t + i * step, f, len, gn));
    return t + notes.length * step;
  }

  // Look 1: square and pulse fanfares of the late 1980s, original tunes, a descending buzz for a bust.
  function callArcade(kind, t) {
    const g = 0.07;
    switch (kind) {
      case 'win': {
        const e = run(t, [392, 523, 659, 784, 1047], 0.075, 0.07, g);
        chip(e, 1047, 0.2, g);
        chip(e + 0.22, 784, 0.1, g);
        const e2 = run(e + 0.34, [880, 1047, 1319, 1568], 0.06, 0.055, g);
        chip(e2, 1047, 0.65, g);
        chip(e2, 1319, 0.65, g * 0.8);
        chip(e2, 1568, 0.65, g * 0.6);
        break;
      }
      case 'tie':
        chip(t, 659, 0.14, g);
        chip(t + 0.17, 659, 0.14, g);
        chip(t + 0.34, 523, 0.4, g);
        chip(t + 0.34, 392, 0.4, g * 0.6);
        break;
      case 'leg': {
        const e = run(t, [523, 659, 784, 1047], 0.07, 0.06, g);
        chip(e, 1047, 0.3, g);
        chip(e, 1319, 0.3, g * 0.7);
        break;
      }
      case '180': {
        for (let i = 0; i < 14; i++) chip(t + i * 0.036, i % 2 ? 1319 : 880, 0.032, g * 0.9);
        const e = t + 0.52;
        chip(e, 1047, 0.7, g);
        chip(e, 1568, 0.7, g * 0.7);
        chip(e, 2093, 0.7, g * 0.45);
        for (let i = 0; i < 6; i++) chip(e + 0.7 + i * 0.04, i % 2 ? 2093 : 2637, 0.03, g * 0.4);
        break;
      }
      case 'ton':
        run(t, [784, 1047, 1319], 0.07, 0.06, g);
        chip(t + 0.21, 1568, 0.22, g);
        break;
      case 'closed':
        chip(t, 1568, 0.05, g * 0.9);
        chip(t + 0.06, 2093, 0.16, g * 0.9);
        break;
      case 'bull': {
        const e = run(t, [523, 784, 1047, 1319, 1568], 0.05, 0.045, g);
        for (let i = 0; i < 8; i++) chip(e + i * 0.045, i % 2 ? 2093 : 1568, 0.04, g * 0.9);
        chip(e + 0.4, 2093, 0.3, g);
        break;
      }
      case 'bust': {
        const o = { attack: 0.01, flat: true, rel: 0.1, lp: 1600, lpEnd: 160, endFreq: 48, wet: 1 };
        tone(t, 'sawtooth', 330, 0.95, g * 1.1, o);
        tone(t, 'square', 165 * 1.01, 0.95, g * 0.7, { ...o, endFreq: 24, lp: 900 });
        run(t, [392, 330], 0.1, 0.09, g * 0.6);
        break;
      }
      case 'bounce':
        run(t, [494, 370], 0.1, 0.08, g);
        chip(t + 0.22, 247, 0.2, g, 190);
        break;
      default:
    }
  }

  // A synth sweep: a detuned sawtooth pair rising (or falling) f0 to f1 through a lowpass that
  // opens as it goes.
  function sweep(t, f0, f1, dur, gn, lp0, lp1) {
    const o = { attack: 0.03, flat: true, rel: 0.08, endFreq: f1, lp: lp0, lpEnd: lp1, wet: 2 };
    tone(t, 'sawtooth', f0, dur, gn, o);
    tone(t, 'sawtooth', f0 * 1.012, dur, gn * 0.7, { ...o, endFreq: f1 * 1.012 });
  }
  function subDrop(t, dur, gn) {
    tone(t, 'sine', 130, dur, gn, { attack: 0.006, endFreq: 36, wet: 0 });
  }
  function sparkle(t, gn) {
    [1760, 2217, 2637].forEach((f, i) => tone(t + i * 0.035, 'sine', f, 0.5, gn, { attack: 0.003, wet: 3 }));
  }
  // A chord of detuned sawtooths through a lowpass, gated on and off `rateHz` times a second.
  function gatedChord(t, freqs, dur, rateHz, gn, lp) {
    const gt = ctx.createGain();
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(lp, t);
    filt.frequency.linearRampToValueAtTime(lp * 0.5, t + dur);
    filt.connect(gt);
    gt.connect(destFor({ wet: 2 }));
    const step = 1 / (rateHz * 2);
    const steps = Math.min(40, Math.floor(dur / step));
    gt.gain.setValueAtTime(FLOOR, t);
    for (let i = 0; i < steps; i++) {
      const at = t + i * step;
      const on = i % 2 === 0;
      const k = 1 - (i / steps) * 0.6;
      gt.gain.linearRampToValueAtTime(on ? gn * k : FLOOR, at + 0.006);
      gt.gain.setValueAtTime(on ? gn * k : FLOOR, at + step - 0.002);
    }
    gt.gain.linearRampToValueAtTime(FLOOR, t + dur);
    const oscs = [];
    for (const f of freqs) {
      for (const dt of [-6, 6]) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(f, t);
        if (osc.detune && osc.detune.setValueAtTime) osc.detune.setValueAtTime(dt, t);
        osc.connect(filt);
        osc.start(t);
        osc.stop(t + dur + 0.03);
        oscs.push(osc);
        live.set(osc, gt);
      }
    }
    finish(oscs[0], gt, filt);
    for (let i = 1; i < oscs.length; i++) finish(oscs[i]);
  }

  // Look 2: synth sweeps and gated chords.
  function callSynth(kind, t) {
    const maj = [262, 330, 392, 523];
    switch (kind) {
      case 'win':
        sweep(t, 150, 2400, 0.5, 0.08, 400, 5000);
        gatedChord(t + 0.45, maj, 1.0, 7, 0.05, 2600);
        noise(t + 0.45, 0.3, 'highpass', 3000, 0.06, { q: 0.7, attack: 0.01 });
        subDrop(t + 0.5, 0.8, 0.26);
        sparkle(t + 0.55, 0.04);
        break;
      case 'tie':
        sweep(t, 500, 900, 0.45, 0.07, 1200, 2500);
        sweep(t, 1400, 900, 0.45, 0.07, 3000, 2500);
        tone(t + 0.45, 'sine', 900, 0.35, 0.08, { attack: 0.01 });
        break;
      case 'leg':
        sweep(t, 200, 1800, 0.4, 0.075, 400, 4500);
        gatedChord(t + 0.38, [330, 415, 494], 0.45, 8, 0.045, 2400);
        subDrop(t + 0.4, 0.4, 0.2);
        break;
      case '180':
        sweep(t, 150, 3000, 0.45, 0.08, 400, 6000);
        gatedChord(t + 0.4, maj, 1.1, 8, 0.05, 3000);
        noise(t + 0.4, 0.35, 'highpass', 3000, 0.06, { q: 0.7, attack: 0.01 });
        subDrop(t + 0.45, 0.8, 0.28);
        sparkle(t + 0.5, 0.045);
        break;
      case 'ton':
        sweep(t, 250, 1600, 0.35, 0.07, 500, 4000);
        tone(t + 0.35, 'sine', 1760, 0.35, 0.08, { attack: 0.003, wet: 3 });
        subDrop(t + 0.36, 0.25, 0.14);
        break;
      case 'closed':
        tone(t, 'sine', 1320, 0.2, 0.06, { attack: 0.003, wet: 3 });
        tone(t + 0.07, 'sine', 1760, 0.25, 0.06, { attack: 0.003, wet: 3 });
        break;
      case 'bull':
        sweep(t, 400, 2800, 0.32, 0.075, 800, 5500);
        gatedChord(t + 0.3, [392, 494, 587], 0.5, 10, 0.045, 3000);
        sparkle(t + 0.32, 0.045);
        subDrop(t + 0.32, 0.4, 0.2);
        break;
      case 'bust':
        sweep(t, 700, 55, 0.85, 0.08, 2400, 180);
        tone(t + 0.25, 'sine', 90, 0.6, 0.2, { attack: 0.02, endFreq: 34, wet: 0 });
        noise(t, 0.6, 'bandpass', 900, 0.04, { q: 0.6, attack: 0.02, flat: true, rel: 0.1 });
        break;
      case 'bounce':
        sweep(t, 900, 200, 0.4, 0.07, 2600, 400);
        gatedChord(t + 0.1, [196, 233], 0.35, 12, 0.035, 1200);
        break;
      default:
    }
  }

  // The big call: kind is one of CALL_KINDS, look 0, 1 or 2. Everything is over inside about two
  // seconds (CALL_MS).
  function call(kind, look) {
    const k = typeof kind === 'string' ? kind : '';
    if (!CALL_KINDS.includes(k)) return;
    const lk = lookOf(look);
    const t = begin('call', 2.0, true, 4, 0.05);
    if (t < 0) return;
    // each look has its own loudness (a bell is sparse, a square wave is not): levelled by trim
    curTrim = lk === 1 ? 1.4 : lk === 2 ? 1.5 : 1.5;
    try {
      if (lk === 1) callArcade(k, t);
      else if (lk === 2) callSynth(k, t);
      else callPub(k, t);
    } finally {
      curTrim = 1;
    }
  }

  // The match won: bells climbing, the last left to ring. Under two seconds. (look is optional.)
  function win(look) {
    const t = begin('win', 2.2, true, 4);
    if (t < 0) return;
    const lk = lookOf(look);
    curTrim = 1.5;
    try {
      if (lk === 1) {
        const e = run(t, [523, 659, 784, 1047, 1319], 0.08, 0.07, 0.07);
        chip(e, 1568, 0.7, 0.07);
        chip(e, 1047, 0.7, 0.05);
      } else if (lk === 2) {
        sweep(t, 150, 2400, 0.45, 0.08, 400, 5000);
        gatedChord(t + 0.4, [262, 330, 392, 523], 0.9, 6, 0.05, 2600);
        subDrop(t + 0.45, 0.7, 0.24);
      } else {
        bellStrike(t, 1320, 0.1, 0.7, 5);
        bellStrike(t + 0.16, 1660, 0.1, 0.7, 5);
        bellStrike(t + 0.32, 1980, 0.13, 1.5, 7);
        crowd('cheer', t + 0.34, 0.16);
      }
    } finally {
      curTrim = 1;
    }
  }

  // The match lost: short and plain. Two soft falling notes.
  function lose(look) {
    const t = begin('lose', 1.2, true, 3);
    if (t < 0) return;
    const lk = lookOf(look);
    curTrim = 1.4;
    try {
      if (lk === 1) {
        run(t, [392, 330, 262], 0.16, 0.14, 0.07);
        chip(t + 0.5, 196, 0.4, 0.07, 98);
      } else if (lk === 2) {
        sweep(t, 500, 70, 0.8, 0.07, 1800, 200);
        tone(t + 0.2, 'sine', 80, 0.6, 0.18, { attack: 0.02, endFreq: 34, wet: 0 });
      } else {
        for (const [dt, f, gn] of [[0, 262, 0.18], [0.24, 196, 0.2]]) {
          tone(t + dt, 'sine', f, 0.5, gn, { attack: 0.004 });
          tone(t + dt, 'sine', f * 2, 0.18, gn * 0.2, { attack: 0.003 });
          noise(t + dt, 0.015, 'bandpass', 900, gn * 0.25, { q: 0.9 });
        }
        crowd('groan', t + 0.1, 0.1, 1.1);
      }
    } finally {
      curTrim = 1;
    }
  }

  // --- the caller ---------------------------------------------------------------------------

  function speech() {
    const g = typeof globalThis !== 'undefined' ? globalThis : {};
    const ss = g.speechSynthesis;
    const U = g.SpeechSynthesisUtterance;
    if (!ss || typeof U !== 'function' || typeof ss.speak !== 'function') return null;
    return { ss, U };
  }

  let sayTimer = null; // the delayed phrase after a cancel(), newest wins
  let curU = null; // the utterance being spoken, held until onend/onerror (WebKit may collect it otherwise)
  let curAt = 0;
  let primed = false;
  let primeU = null;
  let primeAt = 0;

  function clearSayTimer() {
    if (sayTimer !== null) {
      try {
        clearTimeout(sayTimer);
      } catch {
        /* ignore */
      }
      sayTimer = null;
    }
  }

  function cancelSpeech(sp) {
    try {
      if (sp) sp.ss.cancel();
    } catch {
      /* ignore */
    }
  }

  function speakNow(sp, str) {
    const u = new sp.U(str);
    let voices = [];
    try {
      voices = (typeof sp.ss.getVoices === 'function' && sp.ss.getVoices()) || [];
    } catch {
      voices = [];
    }
    const gb = Array.from(voices).filter((v) => v && typeof v.lang === 'string' && v.lang.replace('_', '-').toLowerCase() === 'en-gb');
    // prefer one that lives on the device (it answers at once) over a network voice
    const v = gb.find((x) => x.localService) || gb[0];
    if (v) u.voice = v;
    u.lang = 'en-GB';
    u.rate = 0.9;
    u.pitch = 0.8;
    u.volume = 1;
    const done = () => {
      if (curU === u) curU = null;
    };
    u.onstart = () => {
      primed = true; // speech works: no need to prime any more
    };
    u.onend = () => {
      primed = true;
      done();
    };
    u.onerror = done;
    curU = u;
    curAt = Date.now();
    sp.ss.speak(u);
  }

  // The caller's voice: speechSynthesis, a British voice if there is one (asked again at each call,
  // since voices may load late), a little slow and low. A silent no-op with no speech or before
  // sound is unlocked; with sound off it also stops a phrase. A new call replaces one still
  // speaking: cancel only if something is speaking or pending, then speak after SAY_DELAY_MS
  // (WebKit drops a speak() straight after a cancel()); the newest phrase wins.
  function say(text) {
    try {
      if (audio && audio.enabled === false) {
        clearSayTimer();
        curU = null;
        cancelSpeech(speech());
        return;
      }
      if (!audio || !audio.output) return;
      const sp = speech();
      if (!sp) return;
      const raw = typeof text === 'number' && Number.isFinite(text) ? String(text) : typeof text === 'string' ? text : '';
      const str = raw.trim().slice(0, 80).toLowerCase();
      if (!str) return;
      let busy = false;
      try {
        busy = !!(sp.ss.speaking || sp.ss.pending);
      } catch {
        busy = false;
      }
      const waiting = sayTimer !== null;
      clearSayTimer();
      if (busy) cancelSpeech(sp);
      if (busy || waiting) {
        sayTimer = setTimeout(() => {
          sayTimer = null;
          try {
            if (audio && audio.enabled === false) return;
            speakNow(sp, str);
          } catch {
            /* ignore */
          }
        }, SAY_DELAY_MS);
        return;
      }
      speakNow(sp, str);
    } catch {
      /* the caller must never break the game */
    }
  }

  // WebKit ignores speak() until one call has been made inside a user gesture. The shell calls
  // this from every gesture: the first time with speech there and sound on (and no real phrase
  // speaking or waiting) it speaks one silent utterance, then does nothing more. Cheap, never throws.
  function prime() {
    try {
      if (primed) return;
      if (audio && audio.enabled === false) return;
      if (primeU && Date.now() - primeAt < 5000) return; // one silent utterance outstanding at a time
      const sp = speech();
      if (!sp) return;
      if (sayTimer !== null) return;
      if (curU && Date.now() - curAt < 10000) return;
      let busy = false;
      try {
        busy = !!(sp.ss.speaking || sp.ss.pending);
      } catch {
        busy = false;
      }
      if (busy) return;
      const u = new sp.U('');
      u.volume = 0;
      const ok = () => {
        primed = true; // it spoke (or at least began): primed for good
        if (primeU === u) primeU = null;
      };
      u.onstart = ok;
      u.onend = ok;
      u.onerror = () => {
        if (primeU === u) primeU = null; // refused (e.g. not-allowed): the next gesture tries again
      };
      primeU = u;
      primeAt = Date.now();
      sp.ss.speak(u);
    } catch {
      primeU = null;
    }
  }

  // --- warm up ----------------------------------------------------------------------------

  let warmTimer = null;
  let warmedCtx = null;

  // Bake everything ahead of the first throw: the bus and the room, then each sound group, one per
  // timer tick so no task does more than one bake. Idempotent; before audio is unlocked (or with
  // sound off) it does nothing, so call it again later.
  function warm() {
    try {
      // fast path once everything is baked: a flag test
      if (warmedCtx !== null && audio && audio.enabled !== false && audio.output && audio.output.ctx === warmedCtx) return;
      if (warmTimer !== null) return;
      if (!bind()) return;
      if (warmedCtx === ctx) return;
      const myCtx = ctx;
      const steps = [() => ensureBus(), () => kitOf('take'), () => kitOf('whoosh'), () => kitOf('cheer')];
      let i = 0;
      const next = () => {
        warmTimer = null;
        try {
          if (!bind() || ctx !== myCtx) return;
          steps[i++]();
          if (i >= steps.length) {
            warmedCtx = myCtx;
            return;
          }
          warmTimer = setTimeout(next, 0);
          if (warmTimer && typeof warmTimer.unref === 'function') warmTimer.unref();
        } catch {
          /* give up quietly; a later warm() tries again */
        }
      };
      warmTimer = setTimeout(next, 0);
      if (warmTimer && typeof warmTimer.unref === 'function') warmTimer.unref();
    } catch {
      warmTimer = null;
    }
  }

  // --- stop everything ------------------------------------------------------------------

  function quiet() {
    clearSayTimer();
    curU = null;
    try {
      cancelSpeech(speech());
    } catch {
      /* ignore */
    }
    try {
      if (!ctx) return;
      const now = ctx.currentTime;
      for (const [src, g] of Array.from(live)) {
        try {
          fadeOut(g, now);
          src.stop(now + FADE_STOP);
        } catch {
          /* ignore */
        }
      }
      live.clear();
      voiceEnds.length = 0;
      resetReverb();
    } catch {
      /* ignore */
    }
  }

  return {
    take: guard(take),
    whoosh: guard(whoosh),
    thud: guard(thud),
    wall: guard(wall),
    wire: guard(wire),
    floor: guard(floor),
    blip: guard(blip),
    chalk: guard(chalk),
    tick: guard(tick),
    pull: guard(pull),
    doors: guard(doors),
    coin: guard(coin),
    power: guard(power),
    call: guard(call),
    say,
    prime,
    warm,
    win: guard(win),
    lose: guard(lose),
    quiet,
  };
}
