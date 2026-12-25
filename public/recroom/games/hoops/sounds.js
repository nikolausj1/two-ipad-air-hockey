// Hoops sound: Web Audio only. Recorded sounds where the owner picked them on 2026-12-24
// (sounds/SOURCES.md, table RECORDED below), computed ones elsewhere and while a recording is
// still loading.
//
//   const sounds = createHoopsSounds(audio);   // audio = the shell's createAudio()
//   sounds.grab();  sounds.shot(0.7);  sounds.rim(0.6);  sounds.board(0.5);  sounds.swish();
//   sounds.roll(0.4);  sounds.score(3, true);  sounds.coin();  sounds.gate();  sounds.horn();
//
// Plays into audio.output ({ ctx, out } or null until the shell has unlocked sound). While output
// is null every call is a silent no-op, and nothing here ever throws.
//
// How the computed ones are made. The physical sounds are computed ONCE in plain code into small mono buffers (a
// few variants each, baked lazily on first use) and played as buffer sources with a random pitch,
// level and pan; speed01 sets the loudness and how bright (a lowpass) each one is. The machine is
// a 1990s arcade hoop: a steel ring on a sprung bracket bolted to a fibreboard backboard, a nylon
// net, rubber balls on a wooden ramp, a coin mech. The rim (2026-12-17) is what a small rubber ball
// does to that ring: a short dull metallic clank, low-mid heavy (most of it 150 to 600 Hz), the
// steel only a brief edge on top, a little chatter of the bracket after it, gone in about a tenth of
// a second; no bell, no chime. Hit again within a moment the bracket rattles. The backboard is a
// flat dead thunk near 150 to 300 Hz. The swish is a soft downward-swept "ffsht" of noise. The roll
// is rubber balls rolling on wood: a loop of soft low knocks (no hiss), whose rate and level follow
// how many balls really roll and how fast, silent when none do. There is no room hush. The
// electronics (buzzer, horn, beeps, score chirp) are raw square and sawtooth tones, as on the real
// machines. Pure ES module, no DOM.

import { createRecordings, slope } from '../../recordings.js';

// The picked recordings; `gain` is the loudness each was heard and chosen at. The shot borrows
// Cornhole's whoosh.
const RECORDED = {
  swish: { src: 'hoops/swish', gain: 0.795 },
  rim: { src: 'hoops/rim', takes: 4, gain: 0.163 },
  board: { src: 'hoops/board', gain: 0.415 },
  net: { src: 'hoops/net', gain: 0.217 },
  ramp: { src: 'hoops/ramp', takes: 3, gain: 0.652 },
  wall: { src: 'hoops/wall', gain: 0.657 },
  ball: { src: 'hoops/ball', gain: 0.431 },
  roll: { src: 'hoops/roll', gain: 0.1025 },
  grab: { src: 'hoops/grab', gain: 0.324 },
  coin: { src: 'hoops/coin', gain: 0.911, bend: 0 },
  gate: { src: 'hoops/gate', gain: 0.281 },
  shot: { src: 'cornhole/whoosh', takes: 3, gain: 0.142 },
};

const FLOOR = 0.0001; // never ramp an exponential to 0
const BAKE_RATE = 22050; // nothing baked here has content above 8 kHz worth keeping
const MAX_EVENTS = 16; // sounds alive at once; past this a new one is dropped
const PRIORITY_EXTRA = 8; // the buzzer, horn, coin, gate and score may use these extra slots
const MIN_GAP = 0.018; // the same sound is not started twice within 18 ms (ctx seconds)
const ROLL_STALE_MS = 130; // roll() not called for this long and the rumble fades itself
const RATTLE_WINDOW = 0.2; // a second rim hit this soon after the first rattles
const TAU2 = Math.PI * 2;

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
  const att = Math.max(1, Math.round(0.0006 * BAKE_RATE));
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

// Noise through a lowpass whose cutoff glides from `from` to `to` Hz over `dur`; the envelope
// rises over `rise` and falls with `tau`. The nylon swish is this, sweeping down.
function addSweep(d, t0, o, r) {
  const n0 = Math.max(0, Math.round(t0 * BAKE_RATE));
  let l1 = 0;
  let l2 = 0;
  let h = 0;
  const aL = Math.exp((-TAU2 * (o.lo || 250)) / BAKE_RATE);
  for (let i = 0, n = n0; n < d.length; i++, n++) {
    const t = i / BAKE_RATE;
    if (t > o.dur) break;
    const fc = o.to + (o.from - o.to) * Math.exp((-3 * t) / o.dur);
    const a = Math.exp((-TAU2 * fc) / BAKE_RATE);
    const x = r() * 2 - 1;
    l1 = a * l1 + (1 - a) * x;
    l2 = a * l2 + (1 - a) * l1;
    h = aL * h + (1 - aL) * l2;
    const env = Math.min(1, t / o.rise) * Math.exp(-Math.max(0, t - o.rise) / o.tau);
    d[n] += (l2 - h) * 3.2 * o.amp * env;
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

// One strike of a small rubber ball on the steel rim. The rubber is soft, so the contact (a few ms)
// drives the ring's low bending modes and the bracket, not its high partials: a dull clank. The
// body: three inharmonic low modes (a ring's ratios) between about 170 and 600 Hz that die within
// 40 ms; the steel: two short, weak modes near 1 to 1.7 kHz that are gone in 10 ms; the rubber: a
// soft low thump of noise. `bright` 0..1 (how hard) lifts the steel a little.
function rimStrike(d, t0, f, gain, r, bright = 0.5) {
  addModes(
    d,
    t0,
    [
      [f, 0.8, 0.03, f * 0.97, 0.02],
      [f * 1.53, 0.55, 0.024],
      [f * 2.37, 0.38, 0.016],
      [f * 4.6, 0.3 + 0.2 * bright, 0.012],
      [f * 7.3, 0.14 + 0.1 * bright, 0.008],
    ],
    gain
  );
  addNoise(d, t0, { lo: 90, hi: 900, tau: 0.006, amp: 0.5 * gain, swell: 0.0015 }, r); // the rubber's thump
}

// A one-pole highpass: takes out the offset a burst of low modes can leave (no DC in a baked sound).
function highpass1(d, fc) {
  const a = Math.exp((-TAU2 * fc) / BAKE_RATE);
  let x1 = 0;
  let y = 0;
  for (let i = 0; i < d.length; i++) {
    const x = d[i];
    y = a * (y + x - x1);
    x1 = x;
    d[i] = y;
  }
}

// The bracket's chatter after a hit: the sprung arm and its bolts knocking a few times, low-mid and
// fast dying. Tiny knocks at 300 to 700 Hz, closer and weaker each time.
function addChatter(d, t0, n, gain, r) {
  let t = t0;
  for (let i = 0; i < n; i++) {
    const g = gain * Math.exp(-i * 0.55) * (0.6 + 0.4 * r());
    const f = 330 + r() * 260;
    addModes(d, t, [[f, 0.6 * g, 0.009], [f * 1.7, 0.25 * g, 0.006]], 1);
    t += 0.016 + r() * 0.014;
  }
}

// The rim: a short dull clank with a little bracket chatter, quick to die.
function bakeRim(variant) {
  const r = mulberry32(1000 + variant * 77);
  const d = blank(0.26);
  rimStrike(d, 0, 235 + r() * 40, 1, r, 0.5);
  addModes(d, 0.002, [[120 + r() * 20, 0.25, 0.02]], 1); // the board behind the bracket, a little body
  addChatter(d, 0.028 + r() * 0.01, 3, 0.35, r);
  lowpass1(d, 3600);
  highpass1(d, 60);
  return finish(d, 0.9);
}

// A rattle: the ring and its bracket shaking after a quick second hit: a run of small dull clanks
// that die away fast. Played on top of the clank when hits come close together.
function bakeRattle(variant) {
  const r = mulberry32(2000 + variant * 53);
  const d = blank(0.36);
  let t = 0.004;
  let gap = 0.062;
  for (let i = 0; i < 5; i++) {
    // the ball bouncing side to side inside the ring: each knock weaker, each gap shorter
    const g = 0.75 * Math.exp(-i * 0.4) * (0.7 + 0.3 * r());
    rimStrike(d, t, 250 + r() * 60, g, r, 0.2);
    t += gap + r() * 0.01;
    gap *= 0.78;
  }
  addChatter(d, t, 3, 0.25, r);
  lowpass1(d, 3000);
  highpass1(d, 60);
  return finish(d, 0.8);
}

// The backboard: a flat hollow thunk. Fibreboard in a frame: a low body at 150 to 300 Hz that dies
// at once, a dull slap, and almost nothing above 1.5 kHz.
function bakeBoard(variant) {
  const r = mulberry32(3000 + variant * 41);
  const d = blank(0.3);
  const body = 175 + r() * 60;
  addModes(
    d,
    0,
    [
      [body, 0.9, 0.035, body * 0.9, 0.03],
      [body * 1.5, 0.45, 0.025],
      [body * 2.4, 0.22, 0.016],
    ],
    1
  );
  addNoise(d, 0, { lo: 80, hi: 700, tau: 0.012, amp: 0.55 }, r);
  lowpass1(d, 1600);
  return finish(d, 0.9);
}

// Nylon swish: a soft, brief, downward sweep of noise. "ffsht".
function bakeSwish(variant) {
  const r = mulberry32(4000 + variant * 29);
  const d = blank(0.42);
  addSweep(d, 0, { from: 7000, to: 1300, dur: 0.34, rise: 0.035, tau: 0.1, amp: 1, lo: 700 }, r);
  addNoise(d, 0.2, { lo: 1200, hi: 3200, tau: 0.04, amp: 0.1, swell: 0.02 }, r); // the cords letting go
  return finish(d, 0.55);
}

// The ball into the net after the rim: shorter, duller, a little bag of cord at the end.
function bakeNet(variant) {
  const r = mulberry32(5000 + variant * 31);
  const d = blank(0.3);
  addSweep(d, 0, { from: 3000, to: 900, dur: 0.2, rise: 0.025, tau: 0.07, amp: 1, lo: 300 }, r);
  addModes(d, 0.01, [[130 + r() * 20, 0.2, 0.03]], 1);
  lowpass1(d, 2800);
  return finish(d, 0.5);
}

// A rubber ball landing on the wooden ramp: a round thump with a woody top.
function bakeRamp(variant) {
  const r = mulberry32(6000 + variant * 61);
  const d = blank(0.3);
  const f = 105 + r() * 40;
  addModes(
    d,
    0,
    [
      [f * 1.15, 0.85, 0.05, f * 0.9, 0.035],
      [f * 2.2, 0.3, 0.025],
      [310 + r() * 60, 0.22, 0.015],
    ],
    1
  );
  addNoise(d, 0, { lo: 100, hi: 600, tau: 0.02, amp: 0.45 }, r);
  lowpass1(d, 3000);
  return finish(d, 0.9);
}

// A ball hitting netting: nearly nothing, a soft slap.
function bakeSlap(variant) {
  const r = mulberry32(7000 + variant * 17);
  const d = blank(0.2);
  addNoise(d, 0, { lo: 200, hi: 900 + r() * 200, tau: 0.03, amp: 0.7, swell: 0.004 }, r);
  addModes(d, 0, [[95 + r() * 15, 0.25, 0.025]], 1);
  lowpass1(d, 1500);
  return finish(d, 0.4);
}

// A ball on the steel rail: a dull tink.
function bakeTink(variant) {
  const r = mulberry32(8000 + variant * 13);
  const d = blank(0.22);
  const f = 880 + r() * 300;
  addModes(d, 0, [[f, 0.7, 0.02], [f * 1.9, 0.3, 0.012], [260, 0.25, 0.02]], 1);
  addNoise(d, 0, { lo: 800, hi: 3000, tau: 0.004, amp: 0.3 }, r);
  lowpass1(d, 3400);
  return finish(d, 0.7);
}

// Ball on ball: rubbery, a light double knock.
function bakeBall(variant) {
  const r = mulberry32(9000 + variant * 19);
  const d = blank(0.24);
  const f = 190 + r() * 40;
  addModes(d, 0, [[f * 1.2, 0.8, 0.028, f * 0.85, 0.02], [f * 2.3, 0.35, 0.016], [f * 3.6, 0.12, 0.01]], 1);
  addNoise(d, 0, { lo: 200, hi: 1800, tau: 0.01, amp: 0.4 }, r);
  addModes(d, 0.024, [[f * 1.35, 0.3, 0.018, f, 0.015]], 1); // the second ball answering
  lowpass1(d, 3600);
  return finish(d, 0.75);
}

// A hand closing on a rubber ball: a small pat and a squeak-free rub.
function bakeGrab(variant) {
  const r = mulberry32(10000 + variant * 23);
  const d = blank(0.22);
  addNoise(d, 0, { lo: 300, hi: 1800, tau: 0.03, amp: 0.55, swell: 0.012 }, r);
  addModes(d, 0.005, [[150 + r() * 30, 0.4, 0.025]], 1);
  lowpass1(d, 3000);
  return finish(d, 0.5);
}

// The coin: two bright metal taps as it rolls through the slot, then a clunk in the cash box.
function bakeCoin() {
  const r = mulberry32(11000);
  const d = blank(0.6);
  const ping = (t0, f, g) => {
    addModes(d, t0, [[f, 0.7 * g, 0.045], [f * 2.76, 0.4 * g, 0.03], [f * 5.4, 0.18 * g, 0.015]], 1);
    addNoise(d, t0, { lo: 2500, hi: 7500, tau: 0.003, amp: 0.3 * g }, r);
  };
  ping(0.0, 2650, 0.9);
  ping(0.075, 3100, 0.7);
  ping(0.15, 2400, 0.5);
  addModes(d, 0.26, [[120, 0.9, 0.06, 95, 0.05], [260, 0.35, 0.03]], 1); // the clunk
  addNoise(d, 0.26, { lo: 100, hi: 900, tau: 0.02, amp: 0.5 }, r);
  return finish(d, 0.85);
}

// The ball gate dropping: a wooden clack.
function bakeClack() {
  const r = mulberry32(12000);
  const d = blank(0.2);
  addModes(d, 0, [[380, 0.8, 0.012], [760, 0.45, 0.01], [1500, 0.2, 0.006], [160, 0.2, 0.02]], 1);
  addNoise(d, 0, { lo: 500, hi: 4000, tau: 0.005, amp: 0.5 }, r);
  addModes(d, 0.07, [[300, 0.35, 0.012], [140, 0.25, 0.02]], 1); // the latch settling
  return finish(d, 0.85);
}

// Rubber balls rolling on the wooden ramp, as a loop: soft low knocks (the ball's seams and the
// planks' grain meeting under it), about 30 a second with random spacing and weight, each a damped
// low mode near 90 to 160 Hz with a softer second one; no noise bed at all, so there is no hiss, wash
// or wind. Played looping, faster (more knocks, a little higher) when the balls roll faster and
// louder when more roll. The tail of the last knocks is folded onto the start, so the loop has no seam.
function bakeRollLoop() {
  const r = mulberry32(14200);
  const secs = 2.0;
  const n = Math.round(secs * BAKE_RATE);
  const tail = Math.round(0.15 * BAKE_RATE);
  const raw = new Float32Array(n + tail);
  let t = 0.004;
  while (t < secs) {
    const f = 150 + r() * 90;
    const g = 0.35 + 0.65 * r() * r();
    addModes(raw, t, [[f, 0.8 * g, 0.014, f * 0.92, 0.01], [f * 2.6, 0.32 * g, 0.007]], 1);
    if (r() < 0.3) addNoise(raw, t, { lo: 250, hi: 1100, tau: 0.002, amp: 0.3 * g, swell: 0.001 }, r); // a tick of the wood's grain
    t += 0.012 + r() * 0.045;
  }
  lowpass1(raw, 1400); // filtered before the fold, so the seam is continuous
  const d = new Float32Array(n);
  for (let i = 0; i < n; i++) d[i] = raw[i];
  for (let i = 0; i < tail; i++) d[i] += raw[n + i];
  // no DC: the low modes start at zero phase and the lowpass can leave a tiny offset
  let mean = 0;
  for (let i = 0; i < n; i++) mean += d[i];
  mean /= n;
  for (let i = 0; i < n; i++) d[i] -= mean;
  // finish without the fade (a loop must not dip at its end)
  let m = 0;
  for (let i = 0; i < n; i++) m = Math.max(m, Math.abs(d[i]));
  const k = m > 1e-9 ? 0.8 / m : 1;
  for (let i = 0; i < n; i++) d[i] *= k;
  return d;
}

// White-ish noise for the shot's whoosh (a band swept through it): one second, looped.
function bakeAir() {
  const r = mulberry32(14100);
  const n = BAKE_RATE;
  const d = new Float32Array(n);
  for (let i = 0; i < n; i++) d[i] = (r() * 2 - 1) * 0.5;
  return d;
}

// Exposed for the node check: every baked sound by name, so the shapes can be measured.
export const _bake = {
  rate: BAKE_RATE,
  rim: bakeRim,
  rattle: bakeRattle,
  board: bakeBoard,
  swish: bakeSwish,
  net: bakeNet,
  ramp: bakeRamp,
  slap: bakeSlap,
  tink: bakeTink,
  ball: bakeBall,
  grab: bakeGrab,
  coin: bakeCoin,
  clack: bakeClack,
  roll: bakeRollLoop,
  air: bakeAir,
};

// ==================================================================================================
// The player: Web Audio nodes
// ==================================================================================================

/**
 * Hoops' sounds. All calls are safe when `audio` is missing, locked or throws.
 * @param {{ output: ({ ctx: AudioContext, out: AudioNode } | null) }} audio the shell's createAudio()
 * @returns {object} sounds, as in docs/rec-room/CONTRACT-hoops.md section 8
 */
export function createHoopsSounds(audio) {
  let bus = null; // { ctx, out, input } the game bus on the current context
  let disposed = false;
  const bakedArrays = new Map(); // key -> Float32Array (context independent)
  let bufCtx = null;
  const bufs = new Map(); // key -> AudioBuffer on bufCtx
  let live = 0; // sounds alive
  const lastStart = {}; // name -> ctx time of its last start
  let lastRim = -1; // ctx time of the last rim hit
  let rimRun = 0; // hits in the current rattle run
  const rec = createRecordings(audio, RECORDED);
  let recEnds = []; // ctx end times of the recordings sounding: they count against the voice limit

  // roll: one live voice
  let roll = null; // { src, gain, lp, ctx }
  let rollTarget = 0;
  let rollSpeed = 0;
  let rollLast = 0;
  let rollTimer = null;
  let rollReaper = null;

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
    // A compressor so four balls, the rim and a horn never clip together.
    const input = ctx.createGain();
    input.gain.value = 0.9;
    let tail = input;
    let comp = null;
    if (typeof ctx.createDynamicsCompressor === 'function') {
      comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 10;
      comp.ratio.value = 4;
      comp.attack.value = 0.003;
      comp.release.value = 0.18;
      input.connect(comp);
      tail = comp;
    }
    tail.connect(o.out);
    bus = { ctx, out: o.out, input, comp };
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

  function release(src, nodes) {
    src.onended = () => {
      live = Math.max(0, live - 1);
      try {
        src.disconnect();
        for (const n of nodes) n.disconnect();
      } catch {
        // already gone
      }
    };
  }

  // Room for one more sound? Computed voices and recordings share the limit.
  function full(t, prio) {
    recEnds = recEnds.filter((end) => end > t);
    return live + recEnds.length >= MAX_EVENTS + (prio ? PRIORITY_EXTRA : 0);
  }

  // Play the recording `name`, behind the same limits as the computed sound `as` it replaces. False:
  // it cannot play, so the computed one stands in. (Held back by a limit counts as played.)
  function recorded(as, name, o, prio) {
    const out = getOutput();
    if (!out) return false;
    const t = out.ctx.currentTime;
    if (full(t, prio) || t - (lastStart[as] ?? -1) < (as === 'shot' ? 0.08 : MIN_GAP)) return rec.has(name);
    const v = rec.play(name, o);
    if (!v) return false;
    lastStart[as] = t;
    recEnds.push(v.end);
    return true;
  }

  // Play one baked buffer once. o = { gain, rate, lp (Hz), hp (Hz), pan, delay (s), prio }
  function playBuf(name, key, make, o) {
    const b = getBus();
    if (!b) return;
    const ctx = b.ctx;
    const t = ctx.currentTime + (o.delay || 0);
    if (full(ctx.currentTime, o.prio)) return;
    if (t - (lastStart[name] ?? -1) < MIN_GAP && !o.delay) return;
    lastStart[name] = t;
    const src = ctx.createBufferSource();
    src.buffer = buffer(ctx, key, make);
    src.playbackRate.value = clamp(num(o.rate, 1), 0.5, 2);
    const g = ctx.createGain();
    g.gain.value = clamp(num(o.gain, 0.5), 0, 1.5);
    let node = src;
    const nodes = [g];
    if (o.hp) {
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = o.hp;
      node.connect(hp);
      node = hp;
      nodes.push(hp);
    }
    if (o.lp) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = clamp(num(o.lp, 8000), 100, 12000);
      lp.Q.value = 0.5;
      node.connect(lp);
      node = lp;
      nodes.push(lp);
    }
    node.connect(g);
    const pn = panNode(ctx, o.pan);
    if (pn) {
      g.connect(pn);
      pn.connect(b.input);
      nodes.push(pn);
    } else g.connect(b.input);
    live++;
    release(src, nodes);
    src.start(t);
  }

  // One electronic tone: a raw square, sawtooth or triangle with a fast attack, a held level and a
  // short release. o = { type, gain, glideTo, lp, rel }
  function tone(freq, t0, dur, o) {
    const b = getBus();
    if (!b || live >= MAX_EVENTS + PRIORITY_EXTRA) return;
    const ctx = b.ctx;
    const t = ctx.currentTime + Math.max(0, t0);
    const d = Math.max(0.02, dur);
    const rel = Math.min(d * 0.6, o.rel === undefined ? 0.03 : o.rel);
    const gain = clamp(num(o.gain, 0.1), 0.001, 1);
    const osc = ctx.createOscillator();
    osc.type = o.type || 'square';
    osc.frequency.setValueAtTime(clamp(freq, 20, 12000), t);
    if (o.glideTo) osc.frequency.exponentialRampToValueAtTime(clamp(o.glideTo, 20, 12000), t + d);
    const g = ctx.createGain();
    g.gain.setValueAtTime(FLOOR, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.004);
    g.gain.setValueAtTime(gain, t + Math.max(0.005, d - rel));
    g.gain.exponentialRampToValueAtTime(FLOOR, t + d);
    const nodes = [g];
    let node = osc;
    if (o.lp) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = clamp(o.lp, 200, 12000);
      node.connect(lp);
      node = lp;
      nodes.push(lp);
    }
    node.connect(g);
    g.connect(b.input);
    live++;
    release(osc, nodes);
    osc.start(t);
    osc.stop(t + d + 0.05);
  }

  // The shot: a soft whoosh off the fingers. Noise through a band that sweeps up, short.
  function shotVoice(power) {
    const b = getBus();
    if (!b || live >= MAX_EVENTS) return;
    const ctx = b.ctx;
    const t = ctx.currentTime;
    if (t - (lastStart.shot ?? -1) < 0.08) return;
    lastStart.shot = t;
    const dur = 0.3 - 0.1 * power;
    const src = ctx.createBufferSource();
    src.buffer = buffer(ctx, 'air', _bake.air);
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 0.9;
    bp.frequency.setValueAtTime(300 + 250 * power, t);
    bp.frequency.exponentialRampToValueAtTime(1100 + 1600 * power, t + dur * 0.5);
    bp.frequency.exponentialRampToValueAtTime(700 + 500 * power, t + dur);
    const g = ctx.createGain();
    const peak = 0.14 + 0.4 * power * power;
    g.gain.setValueAtTime(FLOOR, t);
    g.gain.linearRampToValueAtTime(peak, t + dur * 0.35);
    g.gain.exponentialRampToValueAtTime(FLOOR, t + dur);
    src.connect(bp);
    bp.connect(g);
    const nodes = [bp, g];
    const pn = panNode(ctx, rand(-0.1, 0.1));
    if (pn) {
      g.connect(pn);
      pn.connect(b.input);
      nodes.push(pn);
    } else g.connect(b.input);
    live++;
    release(src, nodes);
    src.start(t, rand(0, 1.5));
    src.stop(t + dur + 0.05);
  }

  // ---- the roll: one looping voice of knocks that follows roll(level01, n) smoothly ---------------------
  function rollEnsure(b) {
    if (roll && roll.ctx === b.ctx) return roll;
    rollKill();
    const ctx = b.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buffer(ctx, 'roll', _bake.roll);
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 0.5;
    lp.frequency.value = 400;
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(lp);
    lp.connect(g);
    g.connect(b.input);
    src.start(ctx.currentTime, rand(0, 1.5));
    roll = { ctx, src, gain: g, lp };
    return roll;
  }

  function rollKill() {
    if (roll) {
      try {
        roll.src.stop();
        roll.src.disconnect();
        roll.lp.disconnect();
        roll.gain.disconnect();
      } catch {
        // already stopped
      }
      roll = null;
    }
  }

  function rollApply() {
    const b = getBus();
    if (!b) {
      rollKill();
      return;
    }
    const stale = Date.now() - rollLast > ROLL_STALE_MS;
    const s = stale ? 0 : rollTarget;
    // the recording, when it is there: its level follows the balls, brighter as they go faster
    const share = Math.pow(s / 0.6, 0.85) * (0.72 + 0.28 * clamp((rollSpeed - 0.2) / 0.4, 0, 1));
    if (rec.roll('roll', { share, hz: slope(2500, 6000, (rollSpeed - 0.25) / 0.35) })) {
      rollKill(); // never both
      if (s <= 0.001 && rollTimer) {
        clearInterval(rollTimer);
        rollTimer = null;
      }
      return;
    }
    if (s <= 0.001 && !roll) return;
    const v = rollEnsure(b);
    const t = b.ctx.currentTime;
    // rubber on wood: the knocks come faster and a little brighter as the balls go faster, louder as more roll
    v.gain.gain.setTargetAtTime(s > 0.001 ? 0.03 + 0.22 * Math.pow(s, 0.9) : 0, t, 0.05);
    v.lp.frequency.setTargetAtTime(380 + 520 * rollSpeed, t, 0.06);
    v.src.playbackRate.setTargetAtTime(0.75 + 0.55 * rollSpeed, t, 0.08);
    if (s <= 0.001) {
      if (!rollReaper) {
        rollReaper = setTimeout(() => {
          rollReaper = null;
          if (rollTarget <= 0.001 || Date.now() - rollLast > ROLL_STALE_MS) rollKill();
        }, 450);
        if (rollReaper && typeof rollReaper.unref === 'function') rollReaper.unref();
      }
      if (rollTimer) {
        clearInterval(rollTimer);
        rollTimer = null;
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

  // Loudness and brightness from speed01: a soft touch is quieter and duller.
  const loud = (s, floor) => floor + (1 - floor) * Math.pow(s, 1.2);

  function bounceOn(on, s) {
    const pan = rand(-0.25, 0.25);
    switch (on) {
      case 'wall': {
        if (recorded('slap', 'wall', { share: (0.06 + 0.47 * s) / 0.34 })) break;
        const v = pick1(2);
        playBuf('slap', 'slap' + v, () => bakeSlap(v), { gain: 0.1 + 0.4 * s, rate: rand(0.92, 1.08), lp: 900 + 1600 * s, pan });
        break;
      }
      case 'rail': {
        // no recording of its own: the rim's, higher
        if (recorded('tink', 'rim', { share: 0.34 + 0.8 * s, rate: 1.15 })) break;
        const v = pick1(2);
        playBuf('tink', 'tink' + v, () => bakeTink(v), { gain: 0.12 + 0.45 * s, rate: rand(0.94, 1.06), lp: 1500 + 3500 * s, pan });
        break;
      }
      case 'ball': {
        if (recorded('ball', 'ball', { share: (0.15 + 0.6 * loud(s, 0)) / 0.411 })) break;
        const v = pick1(2);
        playBuf('ball', 'ball' + v, () => bakeBall(v), { gain: 0.15 + 0.6 * loud(s, 0), rate: rand(0.93, 1.07), lp: 1500 + 3500 * s, pan });
        break;
      }
      case 'roof': {
        // the board's recording, higher and duller
        if (recorded('roof', 'board', { share: Math.min(1, 0.58 + 0.72 * s), rate: 1.15, lp: 900 + 1500 * s })) break;
        const v = pick1(2);
        playBuf('roof', 'board' + v, () => bakeBoard(v), { gain: 0.15 + 0.4 * s, rate: rand(1.1, 1.25), lp: 900 + 1500 * s, pan });
        break;
      }
      default: {
        // 'ramp' and anything unknown: rubber on the wood
        if (recorded('ramp', 'ramp', { share: (0.14 + 0.7 * loud(s, 0)) / 0.676 })) break;
        const v = pick1(3);
        playBuf('ramp', 'ramp' + v, () => bakeRamp(v), { gain: 0.14 + 0.7 * loud(s, 0), rate: rand(0.94, 1.06) * (1.05 - 0.1 * s), lp: 900 + 5000 * s, pan });
      }
    }
  }

  const api = {
    grab: safe(() => {
      if (recorded('grab', 'grab', { share: rand(0.28, 0.4) / 0.34 })) return;
      const v = pick1(2);
      playBuf('grab', 'grab' + v, () => bakeGrab(v), { gain: rand(0.28, 0.4), rate: rand(0.94, 1.06), lp: 4000, pan: rand(-0.2, 0.2) });
    }),

    shot: safe((power01) => {
      const power = level01(power01, 0.5);
      if (recorded('shot', 'shot', { share: (0.14 + 0.4 * power * power) / 0.224 })) return;
      shotVoice(power);
    }),

    rim: safe((speed01) => {
      const s = level01(speed01, 0.5);
      const b = getBus();
      if (!b) return;
      const t = b.ctx.currentTime;
      const close = lastRim >= 0 && t - lastRim < RATTLE_WINDOW;
      rimRun = close ? rimRun + 1 : 0;
      lastRim = t;
      // The recording needs no rattle layer: a rattle is the real hits, one after another.
      if (recorded('rim', 'rim', { share: Math.pow(s / 0.6, 0.42) * (close ? 0.8 : 1) }, true)) return;
      const v = pick1(3);
      // harder: louder and brighter (the lowpass opens from a dull 900 Hz to about 4 kHz)
      const g = (0.16 + 0.8 * Math.pow(s, 1.1)) * (close ? 0.8 : 1);
      playBuf('rim', 'rim' + v, () => bakeRim(v), { gain: g, rate: rand(0.95, 1.05) * (0.97 + 0.06 * s), lp: 900 + 3200 * s, pan: rand(-0.12, 0.12), prio: true });
      if (close && rimRun <= 6) {
        const r = pick1(2);
        playBuf('rattle', 'rattle' + r, () => bakeRattle(r), { gain: (0.25 + 0.4 * s) * Math.exp(-0.15 * rimRun), rate: rand(0.95, 1.08), lp: 1400 + 1800 * s, pan: rand(-0.12, 0.12), delay: 0.012 });
      }
    }),

    board: safe((speed01) => {
      const s = level01(speed01, 0.5);
      if (recorded('board', 'board', { share: (0.2 + 0.8 * Math.pow(s, 1.1)) / 0.656 }, true)) return;
      const v = pick1(2);
      playBuf('board', 'board' + v, () => bakeBoard(v), { gain: 0.2 + 0.8 * Math.pow(s, 1.1), rate: rand(0.94, 1.06), lp: 700 + 2200 * s, pan: rand(-0.1, 0.1), prio: true });
    }),

    swish: safe(() => {
      if (recorded('swish', 'swish', { share: rand(0.5, 0.62) / 0.56 }, true)) return;
      const v = pick1(2);
      playBuf('swish', 'swish' + v, () => bakeSwish(v), { gain: rand(0.5, 0.62), rate: rand(0.95, 1.06), pan: rand(-0.08, 0.08), prio: true });
    }),

    net: safe((speed01) => {
      const s = level01(speed01, 0.5);
      if (recorded('net', 'net', { share: (0.3 + 0.35 * s) / 0.51 }, true)) return;
      const v = pick1(2);
      playBuf('net', 'net' + v, () => bakeNet(v), { gain: 0.3 + 0.35 * s, rate: rand(0.94, 1.06), pan: rand(-0.08, 0.08), prio: true });
    }),

    bounce: safe((speed01, on) => {
      bounceOn(on, level01(speed01, 0.5));
    }),

    // Called every frame. level01: how much rolling there is (play.js: the balls really rolling on the
    // ramp, by how fast, summed; 0 when none). speed01 (optional): the fastest one's speed, which sets
    // how fast the knocks come; without it the level does. The live voice follows with a short
    // smoothing time, and stops when the level is 0 or the calls stop.
    roll: safe((level01In, speed01) => {
      const s = level01(level01In, 0);
      rollTarget = s;
      rollSpeed = level01(speed01, s);
      if (s > 0.001) rollLast = Date.now();
      else rollLast = 0;
      rollApply();
      if (s > 0.001 && !rollTimer && getOutput()) {
        // a watchdog: if the caller just stops calling, the rumble fades by itself
        rollTimer = setInterval(() => {
          try {
            rollApply();
          } catch {
            // never throw from a timer
          }
        }, 60);
        if (rollTimer && typeof rollTimer.unref === 'function') rollTimer.unref();
      }
    }),

    // The machine's score blip: a bright two-note chirp, higher for 3 points; lit adds a flourish.
    score: safe((points, lit) => {
      const three = num(points, 2) >= 3;
      const f = three ? [1319, 1976] : [988, 1480];
      tone(f[0], 0, 0.07, { type: 'square', gain: 0.075, lp: 6000, rel: 0.02 });
      tone(f[1], 0.075, three ? 0.16 : 0.12, { type: 'square', gain: 0.075, lp: 6000, rel: 0.05 });
      if (three) tone(f[1] * 1.5, 0.075, 0.16, { type: 'triangle', gain: 0.04, rel: 0.05 });
      if (lit === true) {
        // the lit rim: a quick run up
        [1319, 1568, 1976, 2637, 3136].forEach((hz, i) => tone(hz, 0.2 + i * 0.05, 0.07, { type: 'square', gain: 0.055, lp: 7000, rel: 0.02 }));
      }
    }),

    // The bonus ball went in: a short bright chime of pure tones, just after the score's chirp.
    bonus: safe(() => {
      [2093, 2637, 3136].forEach((hz, i) => tone(hz, 0.16 + i * 0.07, 0.16, { type: 'sine', gain: 0.08, rel: 0.09 }));
      tone(4186, 0.37, 0.3, { type: 'triangle', gain: 0.045, rel: 0.2 });
    }),

    // A coin through the mech.
    coin: safe(() => {
      if (recorded('coin', 'coin', {}, true)) return;
      playBuf('coin', 'coin', bakeCoin, { gain: 0.65, rate: rand(0.98, 1.03), pan: rand(-0.05, 0.05), prio: true });
    }),

    // The gate drops. (The balls rolling down after it are the live roll, and their knocks on each
    // other the ball bounces: what is heard is what the machine really does.)
    gate: safe(() => {
      if (recorded('gateClack', 'gate', {}, true)) return;
      playBuf('gateClack', 'clack', bakeClack, { gain: 0.7, rate: rand(0.97, 1.03), prio: true });
    }),

    countdown: safe((n) => {
      const k = clamp(Math.round(num(n, 3)), 1, 3);
      tone([0, 523, 659, 784][4 - k], 0, 0.16, { type: 'square', gain: 0.07, lp: 5000, rel: 0.04 }); // 3 lowest, 1 highest
    }),

    // The start buzzer: loud and raw, two detuned sawtooths.
    buzzer: safe(() => {
      tone(196, 0, 0.7, { type: 'sawtooth', gain: 0.12, lp: 3500, rel: 0.05 });
      tone(202, 0, 0.7, { type: 'square', gain: 0.07, lp: 3000, rel: 0.05 });
    }),

    // The clock's beep in the last five seconds.
    tick: safe(() => {
      tone(2093, 0, 0.055, { type: 'square', gain: 0.07, lp: 6000, rel: 0.02 });
    }),

    // The horn at 0:00: about 1.2 s, a raw electronic blare, two sawtooths a fourth apart.
    horn: safe(() => {
      tone(233, 0, 1.2, { type: 'sawtooth', gain: 0.13, lp: 3200, rel: 0.1 });
      tone(311, 0, 1.2, { type: 'sawtooth', gain: 0.1, lp: 3200, rel: 0.1 });
      tone(117, 0, 1.2, { type: 'square', gain: 0.07, lp: 1200, rel: 0.1 });
    }),

    // The lights going hot at ten seconds: two quick rising alarm sweeps.
    hot: safe(() => {
      tone(700, 0, 0.16, { type: 'square', gain: 0.07, glideTo: 1400, lp: 5000, rel: 0.03 });
      tone(700, 0.2, 0.16, { type: 'square', gain: 0.07, glideTo: 1400, lp: 5000, rel: 0.03 });
      tone(1400, 0.4, 0.24, { type: 'square', gain: 0.06, lp: 5000, rel: 0.08 });
    }),

    // The rim lighting (a run up), or going out (a short fall).
    streak: safe((on) => {
      if (on === true || on === 1) [660, 880, 1320].forEach((hz, i) => tone(hz, i * 0.06, 0.1, { type: 'square', gain: 0.065, lp: 5500, rel: 0.03 }));
      else tone(660, 0, 0.22, { type: 'square', gain: 0.055, glideTo: 220, lp: 3500, rel: 0.06 });
    }),

    win: safe(() => {
      [523, 659, 784].forEach((hz, i) => tone(hz, i * 0.11, 0.12, { type: 'square', gain: 0.07, lp: 5500, rel: 0.03 }));
      [784, 988, 1175, 1568].forEach((hz) => tone(hz, 0.38, 0.7, { type: 'square', gain: 0.045, lp: 5000, rel: 0.25 }));
    }),

    lose: safe(() => {
      [392, 330, 262].forEach((hz, i) => tone(hz, i * 0.2, 0.3, { type: 'triangle', gain: 0.12, glideTo: hz * 0.97, rel: 0.12 }));
      tone(196, 0.6, 0.6, { type: 'triangle', gain: 0.12, glideTo: 170, rel: 0.3 });
    }),

    // The arcade room's hush is gone (2026-12-17: it was heard as a far-off sea). Kept as a no-op so
    // older callers are safe.
    arcade: safe(() => {}),

    dispose() {
      try {
        disposed = true;
        if (rollTimer) clearInterval(rollTimer);
        rollTimer = null;
        if (rollReaper) clearTimeout(rollReaper);
        rollReaper = null;
        rollTarget = 0;
        rollKill();
        rec.dispose();
        recEnds = [];
        if (bus) {
          try {
            bus.input.disconnect();
            if (bus.comp) bus.comp.disconnect();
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
