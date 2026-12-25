// Ping Pong sound: Web Audio only. The ball on the paddle, the table, the net and the floor are recordings the
// owner picked on 2026-12-24 (sounds/SOURCES.md). The tunes for a point and a match are computed, and so is a
// stand-in for each knock, heard only while its recording is still loading.
//
//   const sounds = createSounds(audio);            // audio = the shell's createAudio()
//   sounds.paddle(speed, vol);  sounds.table(speed, vol);  sounds.net(speed, vol);  sounds.floor(speed, vol);
//   sounds.point('won' | 'lost' | 'any');  sounds.match('won' | 'lost');  sounds.warm();
//
// Plays into audio.output ({ ctx, out } or null until the shell has unlocked sound), so the shell's sound
// setting and limiter apply. While output is null every call does nothing, and nothing here throws.
//
// A faster ball is louder; a slow one, or one at the far end, is also a little duller.

import { createRecordings } from '../../recordings.js';

// `gain` is the loudness the owner heard each one at.
const RECORDED = {
  paddle: { src: 'pingpong/paddle', takes: 6, gain: 1.1 },
  table: { src: 'pingpong/table', takes: 6, gain: 1.1 },
  net: { src: 'pingpong/net', takes: 6, gain: 1.1 },
  floor: { src: 'pingpong/floor', takes: 6, gain: 0.882 },
};

// How strong a knock is, 0.3 to 1, goes by the ball's speed, from `slow` to `fast`, m/s. `heard` is how strong the
// one was that the owner heard: a ball of 6.5 m/s on the paddle, 3.2 on the table, 5.3 into the net, and 5.2 on
// the floor (which the game plays at 0.8). The rest is the stand-in's: its level, its pitch and its lowpass, Hz.
const KINDS = {
  paddle: { slow: 3, fast: 11, heard: 0.606, level: 0.85, pitch: [0.88, 1.16], bright: [1800, 7000] },
  table: { slow: 1, fast: 5, heard: 0.685, level: 0.62, pitch: [0.92, 1.14], bright: [3200, 12000] },
  net: { slow: 0, fast: 9, heard: 0.712, level: 0.55, pitch: [0.85, 1.1], bright: [1500, 4000] },
  floor: { slow: 0, fast: 5, heard: 0.8, level: 0.4, pitch: [0.9, 1.05], bright: [1500, 4500] },
};
const SETTLING = 0.9; // m/s: a ball slower than this is coming to rest, and fades in step with its speed, as a real one does

// The stand-ins. The game's name is its two notes. The paddle is the low one ("pong", about 640 Hz: a ball on
// rubber and wood, a little wood in it); the table the high one ("ping", about 1500 Hz: a light shell on a hard
// board). Each knock is worked out once into a short buffer in a few variants and played back at a speed that
// sets its pitch: a faster ball is brighter and a little higher.

const RATE = 32000;
const TAU = Math.PI * 2;
const MAX_EVENTS = 12;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const rand = (a, b) => a + Math.random() * (b - a);

// partials [Hz, level, decay s]; noise { level, decay s, low, high Hz }
const KNOCKS = {
  paddle: { len: 0.13, modes: [[640, 1, 0.02], [1010, 0.32, 0.011], [310, 0.38, 0.016], [1720, 0.12, 0.006]], noise: { amp: 0.42, tau: 0.0035, lo: 500, hi: 3800 } },
  table: { len: 0.13, modes: [[1500, 1, 0.017], [2380, 0.3, 0.009], [3900, 0.12, 0.004], [420, 0.16, 0.022]], noise: { amp: 0.3, tau: 0.0018, lo: 1500, hi: 9000 } },
  net: { len: 0.24, modes: [[190, 0.35, 0.03], [1480, 0.06, 0.05]], noise: { amp: 1, tau: 0.045, lo: 300, hi: 2600, swell: 0.006 } },
  floor: { len: 0.2, modes: [[980, 0.7, 0.012], [480, 0.5, 0.02], [150, 0.4, 0.03]], noise: { amp: 0.2, tau: 0.004, lo: 300, hi: 2500 } },
};

function bake(k, bend) {
  const d = new Float32Array(Math.round(k.len * RATE));
  for (const [f, a, tau] of k.modes) {
    const w = (TAU * f * (1 + bend * rand(-1, 1))) / RATE;
    const p = rand(0, 0.6);
    for (let i = 0; i < d.length; i++) d[i] += a * Math.exp(-i / RATE / tau) * Math.sin(p + w * i) * Math.min(1, i / 14);
  }
  const { amp, tau, lo, hi, swell = 0.0004 } = k.noise;
  const h = 1 - Math.exp((-TAU * hi) / RATE);
  const l = 1 - Math.exp((-TAU * lo) / RATE);
  let a = 0;
  let b = 0;
  for (let i = 0; i < d.length; i++) {
    a += h * (rand(-1, 1) - a);
    b += l * (a - b);
    d[i] += (a - b) * amp * 1.6 * Math.exp(-i / RATE / tau) * Math.min(1, i / RATE / swell);
  }
  let top = 0;
  for (const v of d) top = Math.max(top, Math.abs(v));
  const fade = Math.round(0.004 * RATE);
  for (let i = 0; i < d.length; i++) d[i] = (d[i] / top) * Math.min(1, (d.length - 1 - i) / fade);
  return d;
}

export function createSounds(audio) {
  const rec = createRecordings(audio, RECORDED);
  let ctx = null;
  let bank = null;
  let ends = [];

  /** The output, or null while there is none. */
  function get() {
    const o = audio && audio.enabled !== false ? audio.output : null;
    if (!o) return null;
    if (o.ctx !== ctx) {
      ctx = o.ctx;
      bank = {};
      ends = [];
      for (const name of Object.keys(KNOCKS)) {
        bank[name] = [0, 1, 2].map(() => {
          const d = bake(KNOCKS[name], 0.012);
          const b = ctx.createBuffer(1, d.length, RATE);
          b.getChannelData(0).set(d);
          return b;
        });
      }
    }
    return o;
  }
  const claim = (end) => {
    ends = ends.filter((t) => t > ctx.currentTime);
    if (ends.length >= MAX_EVENTS) return false;
    ends.push(end);
    return true;
  };

  function knock(name, speed, vol) {
    const o = get();
    if (!o || !(vol > 0.01)) return;
    const { slow, fast, heard, level, pitch, bright } = KINDS[name];
    const p = clamp((speed - slow) / (fast - slow), 0, 1);
    const strength = vol * (0.3 + 0.7 * p) * clamp(speed / SETTLING, 0, 1);
    if (rec.play(name, { share: strength / heard })) return;
    const t = ctx.currentTime;
    if (!claim(t + 0.2)) return;
    const src = ctx.createBufferSource();
    src.buffer = bank[name][(Math.random() * 3) | 0];
    src.playbackRate.value = (pitch[0] + (pitch[1] - pitch[0]) * p) * rand(0.985, 1.015);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = bright[0] + (bright[1] - bright[0]) * p;
    const g = ctx.createGain();
    g.gain.value = level * strength;
    src.connect(f).connect(g).connect(o.out);
    src.onended = () => g.disconnect();
    src.start(t);
  }

  /** Notes [semitones over A4, start s, length s, level] on a soft bell. */
  function notes(list, vol, soft) {
    const o = get();
    if (!o) return;
    const t0 = ctx.currentTime + 0.01;
    for (const [n, at, len, lev] of list) {
      if (!claim(t0 + at + len)) return;
      const f = 440 * 2 ** (n / 12);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0 + at);
      g.gain.linearRampToValueAtTime(vol * lev, t0 + at + (soft ? 0.02 : 0.005));
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
      g.connect(o.out);
      let left = 0;
      for (const [k, a] of soft ? [[1, 1]] : [[1, 1], [2, 0.3], [4.02, 0.12]]) {
        const osc = ctx.createOscillator();
        osc.type = soft ? 'triangle' : 'sine';
        osc.frequency.value = f * k;
        const og = ctx.createGain();
        og.gain.value = a;
        osc.connect(og).connect(g);
        left++;
        osc.onended = () => --left || g.disconnect();
        osc.start(t0 + at);
        osc.stop(t0 + at + len + 0.02);
      }
    }
  }

  const safe = (fn) => (...a) => {
    try {
      fn(...a);
    } catch {
      /* no sound is no reason to stop a game */
    }
  };
  return {
    /** Work the buffers out ahead of the first knock. */
    warm: safe(() => void get()),
    paddle: safe((speed = 6, vol = 1) => knock('paddle', speed, vol)),
    table: safe((speed = 3, vol = 1) => knock('table', speed, vol)),
    net: safe((speed = 5, vol = 1) => knock('net', speed, vol)),
    floor: safe((speed = 3, vol = 1) => knock('floor', speed, vol)),
    point: safe((how) => {
      if (how === 'lost') notes([[-5, 0, 0.22, 0.8], [-9, 0.13, 0.34, 0.8]], 0.2, true);
      else notes(how === 'won' ? [[7, 0, 0.3, 0.8], [12, 0.09, 0.5, 1]] : [[7, 0, 0.45, 0.9]], 0.2, false);
    }),
    match: safe((how) => {
      if (how === 'lost') notes([[3, 0, 0.3, 0.8], [0, 0.2, 0.3, 0.8], [-5, 0.4, 0.7, 0.9]], 0.2, true);
      else notes([[3, 0, 0.35, 0.8], [7, 0.12, 0.35, 0.8], [10, 0.24, 0.35, 0.9], [15, 0.36, 1.1, 1], [10, 0.36, 1, 0.5]], 0.24, false);
    }),
    /** For tests: the baked samples of a knock. */
    bake: (name) => bake(KNOCKS[name], 0),
  };
}
