// Hoops sound: Web Audio only, synthesised, no sample files.
//
//   const sounds = createHoopsSounds(audio);   // audio = the shell's createAudio()
//   sounds.grab();  sounds.shot(0.7);  sounds.rim(0.6);  sounds.board(0.5);  sounds.swish();
//   sounds.roll(0.4);  sounds.score(3, true);  sounds.coin();  sounds.gate();  sounds.horn();
//
// Plays into audio.output ({ ctx, out } or null until the shell has unlocked sound). While output
// is null every call is a silent no-op, and nothing here ever throws.
//
// How it is made. The physical sounds are computed ONCE in plain code into small mono buffers (a
// few variants each, baked lazily on first use) and played as buffer sources with a random pitch,
// level and pan; speed01 sets the loudness and how bright (a lowpass) each one is. The machine is
// a 1990s arcade hoop: a steel ring bolted to a fibreboard backboard, a nylon net, rubber balls on
// a wooden ramp, a coin mech. The rim is a short ringing clank of inharmonic partials between 500
// and 2500 Hz; hit again within a moment it rattles. The backboard is a flat dead thunk near 150
// to 300 Hz. The swish is a soft downward-swept "ffsht" of noise. The roll is a looping low rumble
// that follows the value each frame. The electronics (buzzer, horn, beeps, score chirp) are raw
// square and sawtooth tones, as on the real machines. Pure ES module, no DOM.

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

// One strike of the steel rim: inharmonic partials (ratios of a ring, not of a string) between about
// 500 and 2500 Hz, each decaying fast, plus a hard click on the front.
function rimStrike(d, t0, f, gain, r, decay) {
  const k = decay || 1;
  addModes(
    d,
    t0,
    [
      [f, 0.8, 0.075 * k],
      [f * 1.62, 0.55, 0.055 * k],
      [f * 2.31, 0.4, 0.04 * k],
      [f * 3.07, 0.26, 0.028 * k],
      [f * 3.9, 0.15, 0.018 * k],
    ],
    gain
  );
  addNoise(d, t0, { lo: 1500, hi: 5000, tau: 0.004, amp: 0.35 * gain }, r); // the metallic click
}

// The rim: a short ringing clank, quick decay.
function bakeRim(variant) {
  const r = mulberry32(1000 + variant * 77);
  const d = blank(0.55);
  rimStrike(d, 0, 520 + r() * 130, 1, r);
  addModes(d, 0, [[160 + r() * 30, 0.1, 0.02]], 1); // the bolts and the board behind it, a little body
  return finish(d, 0.9);
}

// A rattle: the ring shaking against its bolts, several small clanks that die away, each higher
// and shorter than the main one. Played on top of the clank when hits come close together.
function bakeRattle(variant) {
  const r = mulberry32(2000 + variant * 53);
  const d = blank(0.4);
  let t = 0.005;
  for (let i = 0; i < 7; i++) {
    const g = 0.7 * Math.exp(-i * 0.3) * (0.6 + 0.4 * r());
    rimStrike(d, t, 780 + r() * 250, g, r, 0.4);
    t += 0.022 + r() * 0.03 + i * 0.006;
  }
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

// Four balls rumbling down the ramp one after another: a low roll under each, a knock as each hits
// the one before. About 1.1 s.
function bakeBallsDown() {
  const r = mulberry32(13000);
  const d = blank(1.15);
  for (let k = 0; k < 4; k++) {
    const t0 = 0.02 + k * 0.17 + r() * 0.04;
    // the roll of one ball: a low band-limited noise swelling then fading
    addNoise(d, t0, { lo: 60, hi: 420 + r() * 140, tau: 0.16, amp: 0.55 - k * 0.04, swell: 0.07 }, r);
    // the ball hopping over the ramp's boards
    for (let j = 0; j < 4; j++) addModes(d, t0 + 0.05 + j * (0.06 + r() * 0.03), [[110 + r() * 40, 0.3, 0.03]], 1);
    // and meeting the end of the line
    if (k > 0) addModes(d, t0 + 0.34, [[200 + r() * 30, 0.5, 0.025, 170, 0.02], [420, 0.15, 0.012]], 1);
  }
  lowpass1(d, 2200);
  return finish(d, 0.85);
}

// Looped noise: a low rumble for the ball roll, a dark hush for the arcade room. Pink-ish, with the
// end crossfaded into the start so the loop has no seam.
function bakeNoiseLoop(kind) {
  const r = mulberry32(kind === 'bed' ? 14100 : 14200);
  const secs = 2.6;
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
  lowpass1(raw, kind === 'bed' ? 900 : 380);
  if (kind === 'roll') {
    // a rubber ball on boards bumps along: a slow lumpy amplitude
    for (let i = 0; i < raw.length; i++) raw[i] *= 0.72 + 0.28 * Math.sin((TAU2 * 11 * i) / BAKE_RATE) * Math.sin((TAU2 * 3.7 * i) / BAKE_RATE);
  }
  const d = new Float32Array(n);
  for (let i = 0; i < n; i++) d[i] = raw[i];
  for (let i = 0; i < xf; i++) {
    const g = i / xf; // the tail (raw[n + i]) fades out as the head fades in
    d[i] = raw[i] * g + raw[n + i] * (1 - g);
  }
  return finish(d, 0.8);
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
  ballsDown: bakeBallsDown,
  noiseRoll: () => bakeNoiseLoop('roll'),
  noiseBed: () => bakeNoiseLoop('bed'),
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

  // roll: one live voice
  let roll = null; // { src, gain, lp, ctx }
  let rollTarget = 0;
  let rollLast = 0;
  let rollTimer = null;
  let rollReaper = null;

  // arcade bed: wanted flag survives a locked context; the graph exists only while running and on
  let bedWanted = false;
  let bed = null; // { ctx, master, srcs: [] }
  let bedPoll = null;
  let bedStop = null;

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
    // A compressor so four balls, the rim, a horn and the bed never clip together.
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

  // Play one baked buffer once. o = { gain, rate, lp (Hz), hp (Hz), pan, delay (s), prio }
  function playBuf(name, key, make, o) {
    const b = getBus();
    if (!b) return;
    const ctx = b.ctx;
    const t = ctx.currentTime + (o.delay || 0);
    if (live >= MAX_EVENTS + (o.prio ? PRIORITY_EXTRA : 0)) return;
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
    src.buffer = buffer(ctx, 'noiseBed', _bake.noiseBed);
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

  // ---- the roll: one looping rumble that follows roll(speed01) smoothly ----------------------------
  function rollEnsure(b) {
    if (roll && roll.ctx === b.ctx) return roll;
    rollKill();
    const ctx = b.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buffer(ctx, 'noiseRoll', _bake.noiseRoll);
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 0.5;
    lp.frequency.value = 300;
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
    if (s <= 0.001 && !roll) return;
    const v = rollEnsure(b);
    const t = b.ctx.currentTime;
    // rubber on boards: a low rumble that brightens and swells with speed
    v.gain.gain.setTargetAtTime(s > 0.001 ? 0.04 + 0.34 * Math.pow(s, 0.9) : 0, t, 0.05);
    v.lp.frequency.setTargetAtTime(220 + 900 * s, t, 0.06);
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

  // ---- the arcade bed: a dark murmur of a room with a faint mains hum -----------------------------
  function bedStart(b) {
    if (bed && bed.ctx === b.ctx) {
      const t = b.ctx.currentTime;
      bed.master.gain.cancelScheduledValues(t);
      bed.master.gain.setTargetAtTime(1, t, 0.8);
      if (bedStop) {
        clearTimeout(bedStop);
        bedStop = null;
      }
      return;
    }
    bedKill();
    const ctx = b.ctx;
    const t = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.setValueAtTime(0, t);
    master.gain.setTargetAtTime(1, t, 0.8); // a slow fade in, no click
    master.connect(b.input);
    const srcs = [];
    const room = ctx.createBufferSource();
    room.buffer = buffer(ctx, 'noiseBed', _bake.noiseBed);
    room.loop = true;
    const rg = ctx.createGain();
    rg.gain.value = 0.03; // very quiet
    room.connect(rg);
    rg.connect(master);
    room.start(t, rand(0, 1.5));
    srcs.push(room);
    const hum = ctx.createOscillator();
    hum.type = 'sine';
    hum.frequency.setValueAtTime(120, t);
    const hg = ctx.createGain();
    hg.gain.value = 0.004;
    hum.connect(hg);
    hg.connect(master);
    hum.start(t);
    srcs.push(hum);
    bed = { ctx, master, srcs };
  }

  function bedKill() {
    if (bedStop) {
      clearTimeout(bedStop);
      bedStop = null;
    }
    if (bed) {
      for (const s of bed.srcs) {
        try {
          s.stop();
          s.disconnect();
        } catch {
          // already stopped
        }
      }
      try {
        bed.master.disconnect();
      } catch {
        // already gone
      }
      bed = null;
    }
  }

  function bedSync() {
    if (disposed) return;
    if (bedWanted) {
      const b = getBus();
      if (b) {
        bedStart(b);
        if (bedPoll) {
          clearInterval(bedPoll);
          bedPoll = null;
        }
      } else if (!bedPoll) {
        // sound is still locked: try again until the first tap opens it
        bedPoll = setInterval(() => {
          try {
            bedSync();
          } catch {
            // never throw from a timer
          }
        }, 500);
        if (bedPoll && typeof bedPoll.unref === 'function') bedPoll.unref();
      }
    } else {
      if (bedPoll) {
        clearInterval(bedPoll);
        bedPoll = null;
      }
      if (bed) {
        const c = bed;
        const t = c.ctx.currentTime;
        c.master.gain.cancelScheduledValues(t);
        c.master.gain.setTargetAtTime(0, t, 0.35); // fades out; the sources stop once it is silent
        if (bedStop) clearTimeout(bedStop);
        bedStop = setTimeout(() => {
          bedStop = null;
          if (bed === c && !bedWanted) bedKill();
        }, 2600);
        if (bedStop && typeof bedStop.unref === 'function') bedStop.unref();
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
        const v = pick1(2);
        playBuf('slap', 'slap' + v, () => bakeSlap(v), { gain: 0.1 + 0.4 * s, rate: rand(0.92, 1.08), lp: 900 + 1600 * s, pan });
        break;
      }
      case 'rail': {
        const v = pick1(2);
        playBuf('tink', 'tink' + v, () => bakeTink(v), { gain: 0.12 + 0.45 * s, rate: rand(0.94, 1.06), lp: 1500 + 3500 * s, pan });
        break;
      }
      case 'ball': {
        const v = pick1(2);
        playBuf('ball', 'ball' + v, () => bakeBall(v), { gain: 0.15 + 0.6 * loud(s, 0), rate: rand(0.93, 1.07), lp: 1500 + 3500 * s, pan });
        break;
      }
      case 'roof': {
        const v = pick1(2);
        playBuf('roof', 'board' + v, () => bakeBoard(v), { gain: 0.15 + 0.4 * s, rate: rand(1.1, 1.25), lp: 900 + 1500 * s, pan });
        break;
      }
      default: {
        // 'ramp' and anything unknown: rubber on the wood
        const v = pick1(3);
        playBuf('ramp', 'ramp' + v, () => bakeRamp(v), { gain: 0.14 + 0.7 * loud(s, 0), rate: rand(0.94, 1.06) * (1.05 - 0.1 * s), lp: 900 + 5000 * s, pan });
      }
    }
  }

  const api = {
    grab: safe(() => {
      const v = pick1(2);
      playBuf('grab', 'grab' + v, () => bakeGrab(v), { gain: rand(0.28, 0.4), rate: rand(0.94, 1.06), lp: 4000, pan: rand(-0.2, 0.2) });
    }),

    shot: safe((power01) => {
      shotVoice(level01(power01, 0.5));
    }),

    rim: safe((speed01) => {
      const s = level01(speed01, 0.5);
      const b = getBus();
      if (!b) return;
      const t = b.ctx.currentTime;
      const close = lastRim >= 0 && t - lastRim < RATTLE_WINDOW;
      rimRun = close ? rimRun + 1 : 0;
      lastRim = t;
      const v = pick1(3);
      const g = (0.16 + 0.8 * Math.pow(s, 1.1)) * (close ? 0.8 : 1);
      playBuf('rim', 'rim' + v, () => bakeRim(v), { gain: g, rate: rand(0.94, 1.08), lp: 2800 + 7000 * s, pan: rand(-0.12, 0.12), prio: true });
      if (close && rimRun <= 6) {
        const r = pick1(2);
        playBuf('rattle', 'rattle' + r, () => bakeRattle(r), { gain: (0.25 + 0.4 * s) * Math.exp(-0.15 * rimRun), rate: rand(0.95, 1.1), lp: 5000, pan: rand(-0.12, 0.12), delay: 0.012 });
      }
    }),

    board: safe((speed01) => {
      const s = level01(speed01, 0.5);
      const v = pick1(2);
      playBuf('board', 'board' + v, () => bakeBoard(v), { gain: 0.2 + 0.8 * Math.pow(s, 1.1), rate: rand(0.94, 1.06), lp: 700 + 2200 * s, pan: rand(-0.1, 0.1), prio: true });
    }),

    swish: safe(() => {
      const v = pick1(2);
      playBuf('swish', 'swish' + v, () => bakeSwish(v), { gain: rand(0.5, 0.62), rate: rand(0.95, 1.06), pan: rand(-0.08, 0.08), prio: true });
    }),

    net: safe((speed01) => {
      const s = level01(speed01, 0.5);
      const v = pick1(2);
      playBuf('net', 'net' + v, () => bakeNet(v), { gain: 0.3 + 0.35 * s, rate: rand(0.94, 1.06), pan: rand(-0.08, 0.08), prio: true });
    }),

    bounce: safe((speed01, on) => {
      bounceOn(on, level01(speed01, 0.5));
    }),

    // Called every frame while balls roll down the ramp. Records the level; the live voice follows it
    // with a short smoothing time, and stops when the value is 0 or the calls stop.
    roll: safe((speed01) => {
      const s = level01(speed01, 0);
      rollTarget = s;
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

    // A coin through the mech.
    coin: safe(() => {
      playBuf('coin', 'coin', bakeCoin, { gain: 0.65, rate: rand(0.98, 1.03), pan: rand(-0.05, 0.05), prio: true });
    }),

    // The gate drops, then four balls rumble down.
    gate: safe(() => {
      playBuf('gateClack', 'clack', bakeClack, { gain: 0.7, rate: rand(0.97, 1.03), prio: true });
      playBuf('gateBalls', 'ballsDown', bakeBallsDown, { gain: 0.7, rate: rand(0.97, 1.03), delay: 0.14, prio: true });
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

    // A quiet arcade room bed. true fades in, false fades out (no click).
    arcade: safe((on) => {
      bedWanted = on === true || on === 1;
      bedSync();
    }),

    dispose() {
      try {
        disposed = true;
        bedWanted = false;
        if (bedPoll) clearInterval(bedPoll);
        if (rollTimer) clearInterval(rollTimer);
        bedPoll = null;
        rollTimer = null;
        if (rollReaper) clearTimeout(rollReaper);
        rollReaper = null;
        rollTarget = 0;
        rollKill();
        bedKill();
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
