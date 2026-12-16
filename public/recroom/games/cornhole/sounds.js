// Cornhole sound: Web Audio only, synthesised, no sample files.
//
//   const sounds = createCornholeSounds(audio);   // audio = the shell's createAudio()
//   sounds.pickup();  sounds.whoosh(0.7);  sounds.thud(0.6);  sounds.slide(0.4);  sounds.hole(false);
//   sounds.crickets(true);
//
// Plays into audio.output ({ ctx, out } or null until the shell has unlocked sound). While output
// is null every call is a silent no-op, and nothing here ever throws.
//
// How it is made. The short physical sounds (a bag on the deck, on grass, on another bag, the drop
// through the hole) are computed ONCE in plain code into small mono buffers (a few variants each,
// baked lazily on first use, no files) and played as buffer sources with a random pitch, level and
// pan. The bag is cloth full of dry corn: a dull thump plus a short granular rattle of tiny noise
// ticks. The deck is a hollow plywood box: a low knock with body resonances near 120 to 220 Hz that
// dies quickly. The continuous sounds (the slide hiss, the evening crickets and their night-air
// bed) are live graphs over looped baked noise and baked chirp trains. Pure ES module, no DOM.

const FLOOR = 0.0001; // never ramp an exponential to 0
const BAKE_RATE = 22050; // everything here is dull or sits under 8 kHz, so a low rate is plenty
const MAX_EVENTS = 14; // short sounds alive at once; past this a new one is dropped
const MIN_GAP = 0.02; // the same sound is not started twice within 20 ms (ctx seconds)
const SLIDE_STALE_MS = 130; // slide() not called for this long and the hiss fades itself
const CRICKET_VOICES = 5;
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
};

// ==================================================================================================
// The player: Web Audio nodes
// ==================================================================================================

/**
 * Cornhole's sounds. All calls are safe when `audio` is missing, locked or throws.
 * @param {{ output: ({ ctx: AudioContext, out: AudioNode } | null) }} audio the shell's createAudio()
 * @returns {object} sounds: pickup, whoosh, thud, grass, scuff, slide, hole, foul, call, crickets, dispose
 */
export function createCornholeSounds(audio) {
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
  let crick = null; // { ctx, master, srcs: [] }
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
    input.gain.value = 0.9;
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
    if (crick && crick.ctx === b.ctx) {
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
    crick = { ctx, master, srcs };
  }

  function cricketsKill() {
    if (crickStop) {
      clearTimeout(crickStop);
      crickStop = null;
    }
    if (crick) {
      for (const s of crick.srcs) {
        try {
          s.stop();
          s.disconnect();
        } catch {
          // already stopped
        }
      }
      try {
        crick.master.disconnect();
      } catch {
        // already gone
      }
      crick = null;
    }
  }

  function cricketsSync() {
    if (disposed) return;
    if (cricketsWanted) {
      const b = getBus();
      if (b) {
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
      whooshVoice(level01(speed01, 0.5));
    }),

    thud: safe((speed01) => {
      const s = level01(speed01, 0.5);
      const v = pick1(4);
      playBuf('thud', 'thud' + v, () => bakeThud(v), {
        gain: 0.22 + 0.78 * Math.pow(s, 1.2),
        rate: rand(0.94, 1.06) * (1.04 - 0.08 * s),
        lp: 900 + 7000 * s, // a soft toss is duller, a hard one brighter
        pan: rand(-0.2, 0.2),
      });
    }),

    grass: safe((speed01) => {
      const s = level01(speed01, 0.5);
      const v = pick1(3);
      playBuf('grass', 'grass' + v, () => bakeGrass(v), { gain: 0.12 + 0.3 * s, rate: rand(0.94, 1.06), lp: 700 + 1800 * s, pan: rand(-0.2, 0.2) });
    }),

    scuff: safe((speed01) => {
      const s = level01(speed01, 0.5);
      const v = pick1(3);
      playBuf('scuff', 'scuff' + v, () => bakeScuff(v), { gain: 0.16 + 0.5 * s, rate: rand(0.92, 1.08), lp: 1800 + 5000 * s, pan: rand(-0.25, 0.25) });
    }),

    // Called every frame while a bag slides. Records the level; the live voice follows it with a
    // short smoothing time, and stops when the value is 0 or the calls stop.
    slide: safe((speed01) => {
      const s = level01(speed01, 0);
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

    dispose() {
      try {
        disposed = true;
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
