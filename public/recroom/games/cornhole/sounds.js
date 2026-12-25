// Cornhole sound: Web Audio only. Recorded sounds where the owner picked them on 2026-12-24
// (sounds/SOURCES.md): the throw, the landings, the slide and the hole. Computed ones elsewhere
// (picking a bag up, the foul, the stings, the places' ambience) and while a recording is loading.
//
//   const sounds = createCornholeSounds(audio);   // audio = the shell's createAudio()
//   sounds.pickup();  sounds.whoosh(0.7);  sounds.thud(0.6);  sounds.slide(0.4);  sounds.hole(false);
//   sounds.crickets(true);         // the place's ambience on (the name is the yard's)
//   sounds.setPlace('beach');      // 'yard' | 'arcade' | 'beach': the ambience and the landing change
//
// Plays into audio.output ({ ctx, out } or null until the shell has unlocked sound). While output
// is null every call is a silent no-op, and nothing here ever throws.
//
// How the computed ones are made. The short physical sounds (a bag on the deck, on grass, on another bag, the drop
// through the hole) are computed ONCE in plain code into small mono buffers (a few variants each,
// baked lazily on first use, no files) and played as buffer sources with a random pitch, level and
// pan. The bag is cloth full of dry corn: a dull thump plus a short granular rattle of tiny noise
// ticks. The deck is a hollow plywood box: a low knock with body resonances near 120 to 220 Hz that
// dies quickly. The continuous sounds (the slide hiss, the evening crickets and their night-air
// bed) are live graphs over looped baked noise and baked chirp trains. Pure ES module, no DOM.
//
// Each place has its own ambience under everything (crickets(on) switches it, whatever the place):
// the yard's evening crickets; the arcade's low room of machines (a room tone, the mains hum, far
// chiptune jingles from attract modes, now and then a coin dropping and a far bell), all invented
// here; the beach's surf rolling in and sliding back, a breeze and gulls far off. A bag landing off
// the board sounds of the place's ground: grass, carpet (a dull pat) or sand (softer still, a hiss of
// grains). setPlace crossfades one ambience into the next.

import { createRecordings } from '../../recordings.js';

// `gain` is the loudness the owner heard each one at. They go straight to the shell's output, past
// the game bus below (its master level and compressor).
const RECORDED = {
  thud: { src: 'cornhole/thud', takes: 3, gain: 0.495 },
  slide: { src: 'cornhole/slide', gain: 0.148 },
  hole: { src: 'cornhole/hole', gain: 0.302 },
  scuff: { src: 'cornhole/scuff', gain: 0.425 },
  grass: { src: 'cornhole/grass', gain: 0.169 },
  whoosh: { src: 'cornhole/whoosh', takes: 3, gain: 0.142 },
};
const RIM_SECS = 0.165; // the hole recording from here on is the drop alone, without the rim
// Shares for the sounds that borrow a recording, found by measuring them against the computed ones.
const AIRMAIL = 0.89;
const CARPET_A = 0.054;
const CARPET_B = 0.101;
const SAND_A = 0.48;
const SAND_B = 0.84;

const FLOOR = 0.0001; // never ramp an exponential to 0
// The one master level every sound (effects, stings and the ambience under them) passes through, so their balance is
// unchanged. It was 0.9; the owner asked for about 30 percent less (2026-12-17): 0.9 x 0.7 = 0.63.
const MASTER = 0.63;
const BAKE_RATE = 22050; // everything here is dull or sits under 8 kHz, so a low rate is plenty
const MAX_EVENTS = 14; // short sounds alive at once; past this a new one is dropped
const MIN_GAP = 0.02; // the same sound is not started twice within 20 ms (ctx seconds)
const SLIDE_STALE_MS = 130; // slide() not called for this long and the hiss fades itself
const CRICKET_VOICES = 5;
const CHIP_VOICES = 4; // arcade machines heard far off
const SURF_PERIOD = 7.4; // seconds between waves (beach.js draws the same rhythm)
const TAU2 = Math.PI * 2;
const PLACE_IDS = ['yard', 'arcade', 'beach'];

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

// Damped sine partials. mode = [freq, amp, tau (s), endFreq?, glideTau?]. A short attack ramp
// keeps every start free of a click.
function addModes(d, t0, modes, gain) {
  const n0 = Math.max(0, Math.round(t0 * BAKE_RATE));
  const att = Math.max(1, Math.round(0.0008 * BAKE_RATE));
  for (const m of modes) {
    const f0 = m[0];
    const amp = m[1] * gain;
    const tau = m[2];
    const f1 = m[3] || f0;
    const gt = m[4] || 0.05;
    let ph = 0;
    for (let i = 0, n = n0; n < d.length; i++, n++) {
      const t = i / BAKE_RATE;
      if (t > tau * 9) break;
      const f = f1 + (f0 - f1) * Math.exp(-t / gt);
      ph += (TAU2 * f) / BAKE_RATE;
      d[n] += amp * Math.exp(-t / tau) * Math.sin(ph) * (i < att ? i / att : 1);
    }
  }
}

// A burst of band-limited noise: two-pole lowpass at `hi`, minus a one-pole lowpass at `lo`,
// decaying with tau, roughly level-compensated for the band. o = { lo, hi, tau, amp, swell? }.
// swell (s) shapes a slow attack for cloth sounds.
function addNoise(d, t0, o, r) {
  const n0 = Math.max(0, Math.round(t0 * BAKE_RATE));
  const aH = Math.exp((-TAU2 * o.hi) / BAKE_RATE);
  const aL = Math.exp((-TAU2 * Math.max(1, o.lo)) / BAKE_RATE);
  const comp = Math.min(10, 0.87 * Math.sqrt(BAKE_RATE / 2 / Math.max(200, o.hi - o.lo)));
  const att = Math.max(1, Math.round((o.swell || 0.0006) * BAKE_RATE));
  let l1 = 0;
  let l2 = 0;
  let h = 0;
  for (let i = 0, n = n0; n < d.length; i++, n++) {
    const t = i / BAKE_RATE;
    if (t > o.tau * 9) break;
    const x = r() * 2 - 1;
    l1 = aH * l1 + (1 - aH) * x;
    l2 = aH * l2 + (1 - aH) * l1;
    h = aL * h + (1 - aL) * l2;
    d[n] += (l2 - h) * comp * o.amp * Math.exp(-t / o.tau) * (i < att ? i / att : 1);
  }
}

// The corn: a spray of tiny bright ticks, thinning out over `span` seconds. Dry corn in cloth
// rattles; it does not ring.
function addGrains(d, t0, count, span, amp, r) {
  for (let k = 0; k < count; k++) {
    // squared random bunches the grains early, like corn settling
    const t = t0 + span * r() * r();
    const a = amp * (0.35 + 0.65 * r()) * Math.exp(-(t - t0) / (span * 0.7));
    addNoise(d, t, { lo: 900 + r() * 1000, hi: 2600 + r() * 3200, tau: 0.0016 + r() * 0.0016, amp: a }, r);
  }
}

function lowpass1(d, fc) {
  const a = Math.exp((-TAU2 * fc) / BAKE_RATE);
  let y = 0;
  for (let i = 0; i < d.length; i++) {
    y = a * y + (1 - a) * d[i];
    d[i] = y;
  }
}

// Scale so the peak is `peak`, and make the last 3 ms fade so a cut-off tail never clicks.
function finish(d, peak) {
  let m = 0;
  for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i]));
  const k = m > 1e-9 ? peak / m : 1;
  const fade = Math.min(d.length, Math.round(0.003 * BAKE_RATE));
  for (let i = 0; i < d.length; i++) {
    let g = k;
    const left = d.length - i;
    if (left < fade) g *= left / fade;
    d[i] *= g;
  }
  return d;
}

function blank(seconds) {
  return new Float32Array(Math.max(8, Math.round(seconds * BAKE_RATE)));
}

// A bag landing on the plywood deck: the corn's dull thump, the hollow box answering at its body
// resonance (120 to 220 Hz, a quick decay), then a short granular rattle.
function bakeThud(variant) {
  const r = mulberry32(1000 + variant * 77);
  const d = blank(0.36);
  const body = 125 + r() * 85; // 125 to 210 Hz: the box
  addModes(
    d,
    0,
    [
      [body * 1.12, 0.75, 0.05, body * 0.96, 0.03], // the box's fundamental, dropping a little as it settles
      [body * 2.1, 0.32, 0.03], // second panel mode
      [body * 3.3, 0.16, 0.018], // a woody top
    ],
    1
  );
  addModes(d, 0, [[68 + r() * 14, 0.6, 0.03]], 1); // the bag's own mass
  addNoise(d, 0, { lo: 60, hi: 520 + r() * 200, tau: 0.02, amp: 0.7 }, r); // the cloth slap, dull
  addGrains(d, 0.012, 14 + Math.floor(r() * 10), 0.17, 0.2, r); // the corn rattle
  return finish(d, 0.9);
}

// A soft landing on grass: a muffled pat, a hint of rustle, nearly nothing.
function bakeGrass(variant) {
  const r = mulberry32(2000 + variant * 53);
  const d = blank(0.28);
  addModes(d, 0, [[70 + r() * 20, 0.5, 0.025]], 1);
  addNoise(d, 0, { lo: 80, hi: 380 + r() * 120, tau: 0.03, amp: 0.8 }, r);
  addNoise(d, 0.01, { lo: 1200, hi: 3200, tau: 0.04, amp: 0.1 }, r); // blades
  addGrains(d, 0.02, 5, 0.1, 0.05, r);
  lowpass1(d, 1500);
  return finish(d, 0.5);
}

// A bag over another bag: a cloth scuff, a quick swell of band-limited noise and a few ticks.
function bakeScuff(variant) {
  const r = mulberry32(3000 + variant * 41);
  const d = blank(0.34);
  addNoise(d, 0, { lo: 300, hi: 2600 + r() * 600, tau: 0.09, amp: 0.8, swell: 0.012 }, r);
  addNoise(d, 0.05, { lo: 1500, hi: 4200, tau: 0.05, amp: 0.3, swell: 0.02 }, r);
  addModes(d, 0, [[88 + r() * 20, 0.35, 0.03]], 1);
  addGrains(d, 0.02, 9, 0.2, 0.14, r);
  return finish(d, 0.8);
}

// Lifting a bag: cloth shifting, then corn settling inside it.
function bakePickup(variant) {
  const r = mulberry32(4000 + variant * 29);
  const d = blank(0.42);
  addNoise(d, 0, { lo: 350, hi: 2200, tau: 0.11, amp: 0.55, swell: 0.04 }, r);
  addNoise(d, 0.09, { lo: 600, hi: 2800, tau: 0.07, amp: 0.3, swell: 0.02 }, r);
  addModes(d, 0.02, [[95 + r() * 20, 0.25, 0.04]], 1);
  addGrains(d, 0.04, 18, 0.3, 0.16, r);
  return finish(d, 0.6);
}

// The bag brushing the rim of the hole on its way in.
function bakeRim(variant) {
  const r = mulberry32(5000 + variant * 31);
  const d = blank(0.2);
  addNoise(d, 0, { lo: 400, hi: 2400, tau: 0.05, amp: 0.8, swell: 0.01 }, r);
  addModes(d, 0.005, [[210 + r() * 40, 0.18, 0.02]], 1);
  addGrains(d, 0.01, 6, 0.1, 0.12, r);
  return finish(d, 0.6);
}

// The boxy thump from under the board: a bag landing on the ground inside a hollow plywood box. Lower and
// duller than the deck, with a closed-box boom and the bag's own thump.
function bakeUnder(variant) {
  const r = mulberry32(6000 + variant * 61);
  const d = blank(0.5);
  const box = 105 + r() * 35;
  addModes(
    d,
    0,
    [
      [box * 1.1, 0.8, 0.07, box * 0.92, 0.05],
      [box * 2.35, 0.3, 0.04],
      [box * 3.8, 0.12, 0.025],
    ],
    1
  );
  addNoise(d, 0, { lo: 40, hi: 380, tau: 0.035, amp: 0.7 }, r);
  addGrains(d, 0.015, 8, 0.12, 0.08, r);
  lowpass1(d, 2400); // it is inside a box
  return finish(d, 0.9);
}

// One short, dry knock for the foul: wood on wood, softer than a bag.
function bakeKnock() {
  const r = mulberry32(7000);
  const d = blank(0.22);
  addModes(d, 0, [[170, 0.8, 0.03, 150, 0.03], [390, 0.3, 0.015], [92, 0.4, 0.035]], 1);
  addNoise(d, 0, { lo: 200, hi: 1400, tau: 0.01, amp: 0.4 }, r);
  lowpass1(d, 3000);
  return finish(d, 0.8);
}

// Looped noise for the slide and the night air: pink-ish, with the end crossfaded into the start so
// the loop has no seam. kind 'slide' is a brighter dry cloth hiss, 'air' a very dark hush.
function bakeNoiseLoop(kind) {
  const r = mulberry32(kind === 'air' ? 8100 : 8200);
  const secs = 2.4;
  const n = Math.round(secs * BAKE_RATE);
  const xf = Math.round(0.15 * BAKE_RATE);
  const raw = new Float32Array(n + xf);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < raw.length; i++) {
    const w = r() * 2 - 1; // Paul Kellet's cheap pink filter
    b0 = 0.99765 * b0 + w * 0.099046;
    b1 = 0.963 * b1 + w * 0.2965164;
    b2 = 0.57 * b2 + w * 1.0526913;
    raw[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
  }
  if (kind === 'air') lowpass1(raw, 700);
  const d = new Float32Array(n);
  for (let i = 0; i < n; i++) d[i] = raw[i];
  for (let i = 0; i < xf; i++) {
    const g = i / xf; // the tail (raw[n + i]) fades out as the head fades in
    d[i] = raw[i] * g + raw[n + i] * (1 - g);
  }
  return finish(d, 0.8);
}

// One cricket's chirp train, built to loop: groups of short pulses of a ~4.5 kHz tone, repeating
// every `period` seconds, the buffer an exact whole number of periods long.
function bakeChirp(voice) {
  const r = mulberry32(9000 + voice * 131);
  const fc = 4200 + voice * 190 + r() * 120;
  const period = 0.5 + voice * 0.17 + r() * 0.08; // each voice has its own rate, so they drift
  const reps = Math.max(2, Math.round(3.2 / period));
  const pulses = 2 + (voice % 3); // 2, 3 or 4 chirps in a group
  const gap = 0.034 + r() * 0.012;
  const len = Math.round(period * reps * BAKE_RATE);
  const d = new Float32Array(len);
  const phase = r() * period * 0.4;
  for (let g = 0; g < reps; g++) {
    for (let p = 0; p < pulses; p++) {
      const t0 = phase + g * period + p * gap;
      const n0 = Math.round(t0 * BAKE_RATE);
      const dur = 0.022;
      const nn = Math.round(dur * BAKE_RATE);
      for (let i = 0; i < nn && n0 + i < len; i++) {
        const t = i / BAKE_RATE;
        // a cricket's pulse: a fast rise and a decay, with a wobble of 2 x pulse rate in the tone
        const env = Math.sin(Math.PI * Math.min(1, t / dur)) ** 1.5;
        d[n0 + i] += env * (Math.sin(TAU2 * fc * t) + 0.25 * Math.sin(TAU2 * fc * 2 * t));
      }
    }
  }
  return finish(d, 0.9);
}

// ---- the other places' ground ---------------------------------------------------------------------

// A bag on the arcade's carpet: a dull pat, the pile swallowing the top, the corn barely heard.
function bakeCarpet(variant) {
  const r = mulberry32(2500 + variant * 59);
  const d = blank(0.24);
  addModes(d, 0, [[78 + r() * 18, 0.55, 0.022], [150 + r() * 30, 0.18, 0.012]], 1);
  addNoise(d, 0, { lo: 60, hi: 300 + r() * 80, tau: 0.022, amp: 0.7 }, r);
  addGrains(d, 0.015, 4, 0.08, 0.035, r);
  lowpass1(d, 1000);
  return finish(d, 0.5);
}

// A bag on sand: softer than grass, a sunk thump and a short hiss of grains thrown up and falling.
function bakeSand(variant) {
  const r = mulberry32(2700 + variant * 67);
  const d = blank(0.4);
  addModes(d, 0, [[62 + r() * 14, 0.45, 0.03]], 1);
  addNoise(d, 0, { lo: 50, hi: 260 + r() * 60, tau: 0.035, amp: 0.65, swell: 0.004 }, r);
  // the spray: fine grains, a soft hiss that falls back over a quarter second
  addNoise(d, 0.012, { lo: 1800, hi: 5200, tau: 0.09, amp: 0.05, swell: 0.02 }, r);
  for (let k = 0; k < 26; k++) {
    const t = 0.03 + 0.26 * r() * Math.sqrt(r());
    addNoise(d, t, { lo: 2500, hi: 6500, tau: 0.002, amp: 0.012 + 0.02 * r() }, r);
  }
  lowpass1(d, 2600);
  return finish(d, 0.42);
}

// ---- the arcade's room ------------------------------------------------------------------------------

// The mains hum of a room full of machines: 60 Hz and its harmonics, an exact second so it loops.
function bakeHum() {
  const n = BAKE_RATE;
  const d = new Float32Array(n);
  const parts = [[60, 0.5], [120, 0.8], [180, 0.35], [240, 0.2], [360, 0.08]];
  for (let i = 0; i < n; i++) {
    const t = i / BAKE_RATE;
    let x = 0;
    for (const [f, a] of parts) x += a * Math.sin(TAU2 * f * t);
    d[i] = x;
  }
  return finish(d, 0.6);
}

// One machine's attract jingle heard across the room: a little square-wave tune (made up here from
// a seeded walk over a pentatonic scale), a bass under it, then a long silence; the loop's length
// differs per machine so they drift past one another. Dulled, as from across the room.
function bakeChip(voice) {
  const r = mulberry32(9500 + voice * 173);
  const secs = 9 + voice * 2.3 + r() * 1.5;
  const d = new Float32Array(Math.round(secs * BAKE_RATE));
  const scale = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
  const root = [262, 294, 220, 330][voice % 4];
  const step = 0.09 + 0.03 * (voice % 3);
  const notes = 12 + Math.floor(r() * 10);
  const t0 = 0.4 + r() * (secs - notes * step - 1.2);
  const duty = [0.5, 0.25, 0.125][voice % 3];
  let k = Math.floor(r() * 5);
  const sq = (ph) => ((ph % 1) < duty ? 1 : -1);
  for (let i = 0; i < notes; i++) {
    k = Math.max(0, Math.min(scale.length - 1, k + Math.floor(r() * 5) - 2));
    if (r() < 0.12) continue; // a rest
    const f = root * Math.pow(2, scale[k] / 12);
    const n0 = Math.round((t0 + i * step) * BAKE_RATE);
    const nn = Math.round(step * 0.85 * BAKE_RATE);
    let ph = 0, pb = 0;
    const fb = root / 2 * Math.pow(2, scale[(i >> 2) % 3 * 2] / 12);
    for (let j = 0; j < nn && n0 + j < d.length; j++) {
      const env = Math.min(1, j / 40) * Math.exp(-j / (nn * 0.9));
      ph += f / BAKE_RATE;
      pb += fb / BAKE_RATE;
      d[n0 + j] += env * (0.5 * sq(ph) + 0.25 * (Math.abs(((pb % 1) * 4) - 2) - 1)); // square lead, triangle bass
    }
  }
  lowpass1(d, 1700);
  lowpass1(d, 2400);
  return finish(d, 0.8);
}

// Coins: now and then a token dropping into a tray (bright inharmonic clinks bouncing), and once a
// far bell from a prize machine. Silent at both ends, so the loop has no seam.
function bakeCoins() {
  const r = mulberry32(9900);
  const secs = 13.7;
  const d = new Float32Array(Math.round(secs * BAKE_RATE));
  const clink = (t, amp) => {
    const f = 2300 + r() * 900;
    addModes(d, t, [[f, amp, 0.05], [f * 1.51, amp * 0.6, 0.035], [f * 2.27, amp * 0.4, 0.02], [f * 0.52, amp * 0.3, 0.03]], 1);
  };
  for (const t of [1.2, 6.8, 10.4]) {
    let tt = t, a = 0.5;
    for (let b = 0; b < 4; b++) { clink(tt, a); tt += 0.07 * Math.pow(0.7, b) + 0.02 * r(); a *= 0.55; }
    // tokens tumbling into the cup
    for (let k = 0; k < 6; k++) clink(t + 0.25 + k * 0.05 + 0.03 * r(), 0.12 + 0.08 * r());
  }
  // a far bell
  addModes(d, 4.1, [[1320, 0.35, 0.5], [1320 * 2.76, 0.12, 0.25], [1320 * 5.4, 0.05, 0.1]], 1);
  addModes(d, 4.35, [[1320, 0.3, 0.5], [1320 * 2.76, 0.1, 0.25]], 1);
  lowpass1(d, 4500);
  return finish(d, 0.75);
}

// ---- the beach ---------------------------------------------------------------------------------

// Pink-ish noise, n samples, from r.
function pinkNoise(n, r) {
  const d = new Float32Array(n);
  let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < n; i++) {
    const w = r() * 2 - 1;
    b0 = 0.99765 * b0 + w * 0.099046;
    b1 = 0.963 * b1 + w * 0.2965164;
    b2 = 0.57 * b2 + w * 1.0526913;
    d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
  }
  return d;
}
// A one-pole highpass in place.
function highpass1(d, fc) {
  const a = Math.exp((-TAU2 * fc) / BAKE_RATE);
  let y = 0, x0 = 0;
  for (let i = 0; i < d.length; i++) { const x = d[i]; y = a * (y + x - x0); x0 = x; d[i] = y; }
}
// Make a loop of `n` samples from `n + xf`: the tail fades into the head, no seam.
function seamless(raw, n, xf) {
  const d = new Float32Array(n);
  for (let i = 0; i < n; i++) d[i] = raw[i];
  for (let i = 0; i < xf; i++) { const g = i / xf; d[i] = raw[i] * g + raw[n + i] * (1 - g); }
  return d;
}

// The surf: two waves a loop. Each swells as a low rumble, breaks (a broad crash with a long fall),
// then its swash runs up the sand and slides back with a fizzing hiss of foam and grains.
function bakeSurf() {
  const r = mulberry32(12001);
  const n = Math.round(SURF_PERIOD * 2 * BAKE_RATE);
  const xf = Math.round(0.6 * BAKE_RATE);
  const low = pinkNoise(n + xf, r);
  lowpass1(low, 350);
  lowpass1(low, 500);
  const hiss = pinkNoise(n + xf, r);
  highpass1(hiss, 1200);
  lowpass1(hiss, 6000);
  const mid = pinkNoise(n + xf, r);
  lowpass1(mid, 1500);
  const raw = new Float32Array(n + xf);
  const P = SURF_PERIOD;
  const env = (t, w) => {
    // t into the wave's cycle (s): swell, crash at 0.15 P, swash up to 0.45 P, then the backwash
    const c = ((t % P) + P) % P;
    const crash = 0.15 * P;
    let lo = 0.25 + 0.2 * Math.exp(-Math.pow((c - crash * 0.7) / (0.12 * P), 2));
    let m = 0, h = 0;
    if (c >= crash) {
      const u = c - crash;
      m = (u < 0.04 ? u / 0.04 : 1) * Math.exp(-u / (0.22 * P)) * (0.9 + 0.2 * w);
      lo += 0.6 * Math.exp(-u / (0.12 * P));
      // the swash's fizz, then the backwash's drawn-out hiss
      h = 0.35 * Math.exp(-u / (0.3 * P)) + 0.4 * Math.exp(-Math.pow((u - 0.45 * P) / (0.18 * P), 2));
    }
    return [lo, m, h];
  };
  for (let i = 0; i < n + xf; i++) {
    const t = i / BAKE_RATE;
    const w = t < P ? 0 : 1;
    const [a, b, c] = env(t, w);
    raw[i] = low[i] * a * 1.6 + mid[i] * b * 1.1 + hiss[i] * c * 0.9;
  }
  return finish(seamless(raw, n, xf), 0.85);
}

// The breeze off the sea: dark noise that rises and falls in gusts over a 12 s loop.
function bakeWind() {
  const r = mulberry32(12101);
  const n = Math.round(12 * BAKE_RATE);
  const xf = Math.round(0.5 * BAKE_RATE);
  const d = pinkNoise(n + xf, r);
  lowpass1(d, 900);
  highpass1(d, 120);
  for (let i = 0; i < d.length; i++) {
    const t = (i % n) / BAKE_RATE;
    d[i] *= 0.55 + 0.3 * Math.sin((TAU2 * t) / 12) + 0.15 * Math.sin((TAU2 * t * 3) / 12 + 1);
  }
  return finish(seamless(d, n, xf), 0.7);
}

// Gulls far off: a few cries in a 17 s loop, each a run of falling "kee-ow" calls (a rough tone
// gliding up then down, its harmonics), dulled by distance. Silent at both ends.
function bakeGulls() {
  const r = mulberry32(12201);
  const secs = 17.3;
  const d = new Float32Array(Math.round(secs * BAKE_RATE));
  const cry = (t0, f0, n) => {
    for (let k = 0; k < n; k++) {
      const ts = t0 + k * (0.32 + 0.06 * r());
      const dur = 0.24 + 0.08 * r();
      const nn = Math.round(dur * BAKE_RATE);
      const s0 = Math.round(ts * BAKE_RATE);
      let ph = 0;
      const f = f0 * (1 - 0.06 * k);
      for (let i = 0; i < nn && s0 + i < d.length; i++) {
        const u = i / nn;
        const fr = f * (0.85 + 0.45 * Math.sin(Math.PI * Math.min(1, u * 1.6)) - 0.25 * u);
        ph += (TAU2 * fr) / BAKE_RATE;
        const env = Math.sin(Math.PI * u) ** 1.5 * (1 - 0.5 * u);
        const rough = 1 + 0.35 * Math.sin(ph * 0.5 + 3 * Math.sin(ph * 0.031));
        d[s0 + i] += env * rough * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.25 * Math.sin(3 * ph)) * (0.8 + 0.4 * r());
      }
    }
  };
  cry(1.5, 1150, 4);
  cry(7.9, 1300, 3);
  cry(12.6, 1050, 5);
  lowpass1(d, 2600);
  lowpass1(d, 3500);
  return finish(d, 0.8);
}

// Exposed for the node check: every baked sound by name, so the shapes can be measured.
export const _bake = {
  rate: BAKE_RATE,
  thud: bakeThud,
  grass: bakeGrass,
  scuff: bakeScuff,
  pickup: bakePickup,
  rim: bakeRim,
  under: bakeUnder,
  knock: bakeKnock,
  noiseSlide: () => bakeNoiseLoop('slide'),
  noiseAir: () => bakeNoiseLoop('air'),
  chirp: bakeChirp,
  voices: CRICKET_VOICES,
  carpet: bakeCarpet,
  sand: bakeSand,
  hum: bakeHum,
  chip: bakeChip,
  chipVoices: CHIP_VOICES,
  coins: bakeCoins,
  surf: bakeSurf,
  wind: bakeWind,
  gulls: bakeGulls,
  surfPeriod: SURF_PERIOD,
};

// ==================================================================================================
// The player: Web Audio nodes
// ==================================================================================================

/**
 * Cornhole's sounds. All calls are safe when `audio` is missing, locked or throws.
 * @param {{ output: ({ ctx: AudioContext, out: AudioNode } | null) }} audio the shell's createAudio()
 * @returns {object} sounds: pickup, whoosh, thud, grass, scuff, slide, hole, foul, call, crickets, setPlace, dispose
 */
export function createCornholeSounds(audio) {
  const rec = createRecordings(audio, RECORDED);
  const recEnds = []; // when each recorded short sound ends: they count towards MAX_EVENTS
  let bus = null; // { ctx, out, input } the game bus on the current context
  let disposed = false;
  const bakedArrays = new Map(); // key -> Float32Array (context independent)
  let bufCtx = null;
  const bufs = new Map(); // key -> AudioBuffer on bufCtx
  let live = 0; // short sounds alive
  const lastStart = {}; // name -> ctx time of its last start

  // slide: one live voice
  let slide = null; // { src, gain, bp, ctx }
  let slideTarget = 0;
  let slideLast = 0;
  let slideTimer = null;
  let slideReaper = null;

  // crickets: wanted flag survives a locked context; the graph exists only while running and on
  let cricketsWanted = false;
  let crick = null; // { ctx, master, srcs: [], place }
  let place = 'yard';
  const fading = new Set(); // ambiences fading out after a change of place: { graph, timer }
  let crickPoll = null;
  let crickStop = null; // timer that tears the graph down after the fade

  function getOutput() {
    if (disposed) return null;
    let o = null;
    try {
      o = audio && audio.output;
    } catch {
      return null;
    }
    if (!o || !o.ctx || !o.out) return null;
    return o;
  }

  function getBus() {
    const o = getOutput();
    if (!o) return null;
    if (bus && bus.ctx === o.ctx && bus.out === o.out) return bus;
    const ctx = o.ctx;
    // One gentle compressor so a pile-up of bags, a sting and the crickets never clip.
    const input = ctx.createGain();
    input.gain.value = MASTER;
    let tail = input;
    if (typeof ctx.createDynamicsCompressor === 'function') {
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 12;
      comp.ratio.value = 3;
      comp.attack.value = 0.004;
      comp.release.value = 0.2;
      input.connect(comp);
      tail = comp;
    }
    tail.connect(o.out);
    bus = { ctx, out: o.out, input };
    return bus;
  }

  function baked(key, make) {
    let a = bakedArrays.get(key);
    if (!a) {
      a = make();
      bakedArrays.set(key, a);
    }
    return a;
  }

  function buffer(ctx, key, make) {
    if (bufCtx !== ctx) {
      bufs.clear();
      bufCtx = ctx;
    }
    let b = bufs.get(key);
    if (!b) {
      const a = baked(key, make);
      b = ctx.createBuffer(1, a.length, BAKE_RATE);
      b.getChannelData(0).set(a);
      bufs.set(key, b);
    }
    return b;
  }

  function panNode(ctx, pan) {
    if (typeof ctx.createStereoPanner !== 'function') return null;
    const p = ctx.createStereoPanner();
    p.pan.value = clamp(num(pan, 0), -1, 1);
    return p;
  }

  // A recording for a short sound, within the same limits as playBuf: at most MAX_EVENTS at once,
  // none twice within `gap`. False when it cannot play, and then the computed one stands in.
  function recorded(name, take, o, gap = MIN_GAP) {
    const b = getBus();
    if (!b) return false;
    const t = b.ctx.currentTime;
    for (let i = recEnds.length - 1; i >= 0; i--) if (recEnds[i] <= t) recEnds.splice(i, 1);
    if (live + recEnds.length >= MAX_EVENTS) return true;
    if (t - (lastStart[name] ?? -1) < gap) return true;
    const v = rec.play(take, o);
    if (!v) return false;
    lastStart[name] = t;
    recEnds.push(v.end);
    return true;
  }

  // Play one baked buffer once. o = { gain, rate, lp (Hz), hp (Hz), pan, delay (s) }
  function playBuf(name, key, make, o) {
    const b = getBus();
    if (!b) return;
    const ctx = b.ctx;
    const t = ctx.currentTime + (o.delay || 0);
    if (live >= MAX_EVENTS) return;
    if (t - (lastStart[name] ?? -1) < MIN_GAP && !o.delay) return;
    lastStart[name] = t;
    const src = ctx.createBufferSource();
    src.buffer = buffer(ctx, key, make);
    src.playbackRate.value = clamp(num(o.rate, 1), 0.5, 2);
    const g = ctx.createGain();
    g.gain.value = clamp(num(o.gain, 0.5), 0, 1.5);
    let node = src;
    if (o.hp) {
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = o.hp;
      node.connect(hp);
      node = hp;
    }
    if (o.lp) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = clamp(num(o.lp, 8000), 100, 12000);
      lp.Q.value = 0.5;
      node.connect(lp);
      node = lp;
    }
    node.connect(g);
    const pn = panNode(ctx, o.pan);
    if (pn) {
      g.connect(pn);
      pn.connect(b.input);
    } else g.connect(b.input);
    live++;
    src.onended = () => {
      live = Math.max(0, live - 1);
      try {
        src.disconnect();
        g.disconnect();
      } catch {
        // already gone
      }
    };
    src.start(t);
  }

  // One tone for the stings: a sine or triangle with a plucked envelope, optional glide.
  function tone(freq, t0, dur, type, gain, glideTo) {
    const b = getBus();
    if (!b || live >= MAX_EVENTS + 8) return;
    const ctx = b.ctx;
    const t = ctx.currentTime + t0;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(FLOOR, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(FLOOR, t + dur);
    osc.connect(g);
    g.connect(b.input);
    live++;
    osc.onended = () => {
      live = Math.max(0, live - 1);
      try {
        osc.disconnect();
        g.disconnect();
      } catch {
        // already gone
      }
    };
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  // The whoosh of the throw: noise through a band that sweeps up then settles, with a swell.
  function whooshVoice(speed) {
    const b = getBus();
    if (!b || live >= MAX_EVENTS) return;
    const ctx = b.ctx;
    const t = ctx.currentTime;
    if (t - (lastStart.whoosh ?? -1) < 0.08) return;
    lastStart.whoosh = t;
    const dur = 0.42 - 0.15 * speed;
    const src = ctx.createBufferSource();
    src.buffer = buffer(ctx, 'noiseSlide', _bake.noiseSlide);
    src.loop = true;
    const off = rand(0, 1.5);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 0.8;
    bp.frequency.setValueAtTime(350 + 250 * speed, t);
    bp.frequency.exponentialRampToValueAtTime(900 + 1500 * speed, t + dur * 0.45);
    bp.frequency.exponentialRampToValueAtTime(500 + 400 * speed, t + dur);
    const g = ctx.createGain();
    const peak = 0.16 + 0.5 * speed * speed;
    g.gain.setValueAtTime(FLOOR, t);
    g.gain.linearRampToValueAtTime(peak, t + dur * 0.4);
    g.gain.exponentialRampToValueAtTime(FLOOR, t + dur);
    src.connect(bp);
    bp.connect(g);
    const pn = panNode(ctx, rand(-0.15, 0.15));
    if (pn) {
      g.connect(pn);
      pn.connect(b.input);
    } else g.connect(b.input);
    live++;
    src.onended = () => {
      live = Math.max(0, live - 1);
      try {
        src.disconnect();
        g.disconnect();
      } catch {
        // already gone
      }
    };
    src.start(t, off);
    src.stop(t + dur + 0.05);
  }

  // ---- the slide: one looping hiss that follows slide(speed01) smoothly ---------------------------
  function slideEnsure(b) {
    if (slide && slide.ctx === b.ctx) return slide;
    slideKill();
    const ctx = b.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buffer(ctx, 'noiseSlide', _bake.noiseSlide);
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 0.6;
    bp.frequency.value = 900;
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(bp);
    bp.connect(g);
    g.connect(b.input);
    src.start(ctx.currentTime, rand(0, 1.5));
    slide = { ctx, src, gain: g, bp };
    return slide;
  }

  function slideKill() {
    if (slide) {
      try {
        slide.src.stop();
        slide.src.disconnect();
        slide.gain.disconnect();
      } catch {
        // already stopped
      }
      slide = null;
    }
  }

  function slideApply() {
    const b = getBus();
    if (!b) {
      slideKill();
      return;
    }
    const stale = Date.now() - slideLast > SLIDE_STALE_MS;
    const s = stale ? 0 : slideTarget;
    if (s <= 0.001 && !slide) return;
    const v = slideEnsure(b);
    const t = b.ctx.currentTime;
    // dry cloth on plywood: darker and quieter when slow, brighter and louder when fast
    v.gain.gain.setTargetAtTime(s > 0.001 ? 0.03 + 0.2 * Math.pow(s, 0.9) : 0, t, 0.05);
    v.bp.frequency.setTargetAtTime(500 + 2400 * s, t, 0.06);
    if (s <= 0.001) {
      // silence has been requested; once the fade has had time, release the voice and the timer
      if (!slideReaper) {
        slideReaper = setTimeout(() => {
          slideReaper = null;
          if (slideTarget <= 0.001 || Date.now() - slideLast > SLIDE_STALE_MS) slideKill();
        }, 450);
        if (slideReaper && typeof slideReaper.unref === 'function') slideReaper.unref();
      }
      if (slideTimer) {
        clearInterval(slideTimer);
        slideTimer = null;
      }
    }
  }

  // ---- crickets ---------------------------------------------------------------------------------
  function cricketsStart(b) {
    if (crick && crick.ctx === b.ctx && crick.place === place) {
      // coming back during a fade: just bring the level up again
      const t = b.ctx.currentTime;
      crick.master.gain.cancelScheduledValues(t);
      crick.master.gain.setTargetAtTime(1, t, 0.8);
      if (crickStop) {
        clearTimeout(crickStop);
        crickStop = null;
      }
      return;
    }
    cricketsKill();
    const ctx = b.ctx;
    const t = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.setValueAtTime(0, t);
    master.gain.setTargetAtTime(1, t, 0.8); // a slow fade in, no click
    master.connect(b.input);
    const srcs = [];
    if (place === 'arcade') {
      arcadeGraph(ctx, master, srcs, t);
      crick = { ctx, master, srcs, place };
      return;
    }
    if (place === 'beach') {
      beachGraph(ctx, master, srcs, t);
      crick = { ctx, master, srcs, place };
      return;
    }
    // the night-air bed: a very dark hush, barely there
    const air = ctx.createBufferSource();
    air.buffer = buffer(ctx, 'noiseAir', _bake.noiseAir);
    air.loop = true;
    const ag = ctx.createGain();
    ag.gain.value = 0.02;
    air.connect(ag);
    ag.connect(master);
    air.start(t, rand(0, 1.5));
    srcs.push(air);
    for (let v = 0; v < CRICKET_VOICES; v++) {
      const s = ctx.createBufferSource();
      s.buffer = buffer(ctx, 'chirp' + v, () => bakeChirp(v));
      s.loop = true;
      s.playbackRate.value = 1 + (v - 2) * 0.012 + rand(-0.006, 0.006); // slightly detuned
      const g = ctx.createGain();
      g.gain.value = 0.014 + (v % 2) * 0.004; // every voice sits well under the bags
      const pn = panNode(ctx, -0.85 + (1.7 * v) / (CRICKET_VOICES - 1));
      s.connect(g);
      if (pn) {
        g.connect(pn);
        pn.connect(master);
      } else g.connect(master);
      s.start(t, rand(0, 2));
      srcs.push(s);
    }
    crick = { ctx, master, srcs, place };
  }

  // One looped baked buffer into `dest` at `gain`, panned; started at a random point in it.
  function loopInto(ctx, dest, srcs, t, key, make, gain, pan, rate = 1) {
    const s = ctx.createBufferSource();
    s.buffer = buffer(ctx, key, make);
    s.loop = true;
    s.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = gain;
    const pn = panNode(ctx, pan);
    s.connect(g);
    if (pn) {
      g.connect(pn);
      pn.connect(dest);
    } else g.connect(dest);
    s.start(t, rand(0, Math.max(0.01, s.buffer.length / BAKE_RATE - 0.05)));
    srcs.push(s);
    return s;
  }

  // The arcade: a low room tone and the mains hum, machines' jingles far off, coins and a bell.
  function arcadeGraph(ctx, master, srcs, t) {
    loopInto(ctx, master, srcs, t, 'noiseAir', _bake.noiseAir, 0.05, 0);
    loopInto(ctx, master, srcs, t, 'hum', bakeHum, 0.012, 0);
    for (let v = 0; v < CHIP_VOICES; v++) {
      loopInto(ctx, master, srcs, t, 'chip' + v, () => bakeChip(v), 0.016 + 0.004 * (v % 2), -0.8 + (1.6 * v) / (CHIP_VOICES - 1));
    }
    loopInto(ctx, master, srcs, t, 'coins', bakeCoins, 0.03, rand(-0.5, 0.5));
  }

  // The beach: the surf (two copies apart, for width), the breeze, gulls far off.
  function beachGraph(ctx, master, srcs, t) {
    loopInto(ctx, master, srcs, t, 'surf', bakeSurf, 0.11, -0.35);
    loopInto(ctx, master, srcs, t, 'surf', bakeSurf, 0.08, 0.4, 0.97);
    loopInto(ctx, master, srcs, t, 'wind', bakeWind, 0.035, 0.1);
    loopInto(ctx, master, srcs, t, 'gulls', bakeGulls, 0.02, rand(-0.6, 0.6));
  }

  // Fade a graph out and stop it once it is silent (a change of place, while it plays).
  function fadeAway(c) {
    const t = c.ctx.currentTime;
    c.master.gain.cancelScheduledValues(t);
    c.master.gain.setTargetAtTime(0, t, 0.5);
    const f = { graph: c, timer: null };
    f.timer = setTimeout(() => {
      fading.delete(f);
      killGraph(c);
    }, 3200);
    if (f.timer && typeof f.timer.unref === 'function') f.timer.unref();
    fading.add(f);
  }

  function killGraph(c) {
    for (const s of c.srcs) {
      try {
        s.stop();
        s.disconnect();
      } catch {
        // already stopped
      }
    }
    try {
      c.master.disconnect();
    } catch {
      // already gone
    }
  }

  function cricketsKill() {
    if (crickStop) {
      clearTimeout(crickStop);
      crickStop = null;
    }
    if (crick) {
      killGraph(crick);
      crick = null;
    }
  }

  function cricketsSync() {
    if (disposed) return;
    if (cricketsWanted) {
      const b = getBus();
      if (b) {
        if (crick && crick.ctx === b.ctx && crick.place !== place) {
          // the place changed while it played: the old ambience fades as the new one comes in
          if (crickStop) {
            clearTimeout(crickStop);
            crickStop = null;
          }
          fadeAway(crick);
          crick = null;
        }
        cricketsStart(b);
        if (crickPoll) {
          clearInterval(crickPoll);
          crickPoll = null;
        }
      } else if (!crickPoll) {
        // sound is still locked: try again until the first tap opens it
        crickPoll = setInterval(() => {
          try {
            cricketsSync();
          } catch {
            // never throw from a timer
          }
        }, 500);
        if (crickPoll && typeof crickPoll.unref === 'function') crickPoll.unref();
      }
    } else {
      if (crickPoll) {
        clearInterval(crickPoll);
        crickPoll = null;
      }
      if (crick) {
        const ctx = crick.ctx;
        const t = ctx.currentTime;
        const c = crick;
        c.master.gain.cancelScheduledValues(t);
        c.master.gain.setTargetAtTime(0, t, 0.35); // fades out; the sources stop once it is silent
        if (crickStop) clearTimeout(crickStop);
        crickStop = setTimeout(() => {
          crickStop = null;
          if (crick === c && !cricketsWanted) cricketsKill();
        }, 2600);
        if (crickStop && typeof crickStop.unref === 'function') crickStop.unref();
      }
    }
  }

  // ---- the public sounds ------------------------------------------------------------------------
  function safe(fn) {
    return (...args) => {
      try {
        fn(...args);
      } catch {
        // sound must never take the game down
      }
    };
  }

  const api = {
    pickup: safe(() => {
      playBuf('pickup', 'pickup' + pick1(2), () => bakePickup(pick1(2)), { gain: rand(0.28, 0.36), rate: rand(0.95, 1.05), lp: 6000, pan: rand(-0.2, 0.2) });
    }),

    whoosh: safe((speed01) => {
      const s = level01(speed01, 0.5);
      if (recorded('whoosh', 'whoosh', { share: (0.16 + 0.5 * s * s) / 0.405 }, 0.08)) return;
      whooshVoice(s);
    }),

    thud: safe((speed01) => {
      const s = level01(speed01, 0.5);
      if (recorded('thud', 'thud', { share: (0.22 + 0.78 * Math.pow(s, 1.2)) / 0.685 })) return;
      const v = pick1(4);
      playBuf('thud', 'thud' + v, () => bakeThud(v), {
        gain: 0.22 + 0.78 * Math.pow(s, 1.2),
        rate: rand(0.94, 1.06) * (1.04 - 0.08 * s),
        lp: 900 + 7000 * s, // a soft toss is duller, a hard one brighter
        pan: rand(-0.2, 0.2),
      });
    }),

    // A landing off the board: on the place's own ground (grass, the arcade's carpet, sand).
    grass: safe((speed01) => {
      const s = level01(speed01, 0.5);
      // Only the grass was recorded: the carpet borrows the hole's soft drop, the sand the grass, slower.
      if (place === 'arcade') {
        if (recorded('grass', 'hole', { share: CARPET_A + CARPET_B * s, from: RIM_SECS, lp: 1200 + 1000 * s })) return;
      } else if (place === 'beach') {
        if (recorded('grass', 'grass', { share: SAND_A + SAND_B * s, rate: 0.8, lp: 1500 + 2000 * s })) return;
      } else if (recorded('grass', 'grass', { share: 0.75 + 0.7 * s * s })) return;
      const v = pick1(3);
      if (place === 'beach') playBuf('grass', 'sand' + v, () => bakeSand(v), { gain: 0.1 + 0.24 * s, rate: rand(0.92, 1.06), lp: 1400 + 2600 * s, pan: rand(-0.2, 0.2) });
      else if (place === 'arcade') playBuf('grass', 'carpet' + v, () => bakeCarpet(v), { gain: 0.12 + 0.28 * s, rate: rand(0.94, 1.06), lp: 600 + 1400 * s, pan: rand(-0.2, 0.2) });
      else playBuf('grass', 'grass' + v, () => bakeGrass(v), { gain: 0.12 + 0.3 * s, rate: rand(0.94, 1.06), lp: 700 + 1800 * s, pan: rand(-0.2, 0.2) });
    }),

    scuff: safe((speed01) => {
      const s = level01(speed01, 0.5);
      if (recorded('scuff', 'scuff', { share: (0.16 + 0.5 * s) / 0.46 })) return;
      const v = pick1(3);
      playBuf('scuff', 'scuff' + v, () => bakeScuff(v), { gain: 0.16 + 0.5 * s, rate: rand(0.92, 1.08), lp: 1800 + 5000 * s, pan: rand(-0.25, 0.25) });
    }),

    // Called every frame while a bag slides. Records the level; the live voice follows it with a
    // short smoothing time, and stops when the value is 0 or the calls stop.
    slide: safe((speed01) => {
      const s = level01(speed01, 0);
      // louder and brighter the faster it slides, as recorded at s = 0.4 to 0.7
      const share = Math.min(1.31, Math.pow(s / 0.7, 1.3));
      const hz = clamp(2000 * Math.pow(4.5, (s - 0.4) / 0.3), 1200, 12000);
      if (rec.roll('slide', { share, hz })) {
        // a computed hiss that stood in while the file loaded fades out
        slideTarget = 0;
        slideLast = 0;
        if (slide) slideApply();
        return;
      }
      slideTarget = s;
      if (s > 0.001) slideLast = Date.now();
      else slideLast = 0;
      slideApply();
      if (s > 0.001 && !slideTimer && getOutput()) {
        // a watchdog: if the caller just stops calling, the hiss fades by itself
        slideTimer = setInterval(() => {
          try {
            slideApply();
          } catch {
            // never throw from a timer
          }
        }, 60);
        if (slideTimer && typeof slideTimer.unref === 'function') slideTimer.unref();
      }
    }),

    // The hole: the bag brushes the rim (unless it was an airmail, which goes in clean), then a
    // boxy thump from under the board.
    hole: safe((airmail) => {
      const air = airmail === true;
      // one recording has the rim and the drop; an airmail starts after the rim
      if (recorded('hole', 'hole', air ? { share: AIRMAIL, from: RIM_SECS } : { share: 1 })) return;
      const v = pick1(2);
      if (!air) playBuf('rim', 'rim' + v, () => bakeRim(v), { gain: rand(0.22, 0.3), rate: rand(0.95, 1.05), lp: 5000, pan: rand(-0.1, 0.1) });
      const u = pick1(3);
      playBuf('under', 'under' + u, () => bakeUnder(u), {
        gain: air ? 0.85 : 0.6,
        rate: rand(0.95, 1.05),
        lp: air ? 3000 : 1800,
        delay: air ? 0.02 : 0.11,
        pan: rand(-0.1, 0.1),
      });
    }),

    // A low "no": two soft wooden knocks, the second a little lower.
    foul: safe(() => {
      playBuf('knock1', 'knock', bakeKnock, { gain: 0.5, rate: 1, lp: 2600, delay: 0.001 });
      playBuf('knock2', 'knock', bakeKnock, { gain: 0.42, rate: 0.84, lp: 2200, delay: 0.19 });
    }),

    // A short sting under the big words.
    call: safe((kind) => {
      switch (kind) {
        case 'cornhole': // a quick bright arpeggio on a soft pluck
          [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.07, 0.34, 'triangle', 0.16));
          tone(130.8, 0, 0.3, 'sine', 0.2);
          break;
        case 'airmail': // a rising swoosh, then two bright notes
          tone(300, 0, 0.3, 'sine', 0.12, 1500);
          tone(1046.5, 0.22, 0.4, 'triangle', 0.14);
          tone(1568, 0.3, 0.45, 'triangle', 0.12);
          break;
        case 'fourbagger': // four climbing notes and a full chord
          [392, 523.25, 659.25, 783.99].forEach((f, i) => tone(f, i * 0.1, 0.3, 'triangle', 0.14));
          [523.25, 659.25, 783.99, 1046.5].forEach((f) => tone(f, 0.44, 0.9, 'triangle', 0.1));
          break;
        case 'wash': // a tipping down, a little wobble
          tone(440, 0, 0.3, 'triangle', 0.12, 415);
          tone(349.2, 0.16, 0.34, 'triangle', 0.12, 330);
          tone(261.6, 0.34, 0.6, 'triangle', 0.12, 246);
          break;
        case 'win': // a major fanfare
          [392, 523.25, 659.25].forEach((f, i) => tone(f, i * 0.12, 0.35, 'triangle', 0.15));
          [523.25, 659.25, 783.99, 1046.5].forEach((f) => tone(f, 0.4, 1.1, 'triangle', 0.1));
          break;
        case 'lose': // soft and kind: three falling notes
          [329.6, 293.7, 246.9].forEach((f, i) => tone(f, i * 0.2, 0.55, 'sine', 0.13));
          break;
        default:
          break;
      }
    }),

    // Evening crickets and a far-off yard. true fades in, false fades out (no click).
    crickets: safe((on) => {
      cricketsWanted = on === true || on === 1;
      cricketsSync();
    }),

    // Where the game is: 'yard' (the default) | 'arcade' | 'beach'; anything else is the yard.
    // Cheap and safe at any time: a playing ambience crossfades to the new place's.
    setPlace: safe((name) => {
      const id = PLACE_IDS.includes(name) ? name : 'yard';
      if (id === place) return;
      place = id;
      if (cricketsWanted) cricketsSync();
    }),

    /** The place the sounds are set for. */
    get place() {
      return place;
    },

    dispose() {
      try {
        disposed = true;
        rec.dispose();
        cricketsWanted = false;
        if (crickPoll) clearInterval(crickPoll);
        if (slideTimer) clearInterval(slideTimer);
        crickPoll = null;
        slideTimer = null;
        if (slideReaper) clearTimeout(slideReaper);
        slideReaper = null;
        slideTarget = 0;
        slideKill();
        cricketsKill();
        for (const f of fading) {
          clearTimeout(f.timer);
          killGraph(f.graph);
        }
        fading.clear();
        if (bus) {
          try {
            bus.input.disconnect();
          } catch {
            // already gone
          }
          bus = null;
        }
        bufs.clear();
      } catch {
        // dispose never throws
      }
    },
  };
  return api;
}
