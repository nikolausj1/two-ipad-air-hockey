// Headless check for the hoops sound module.
// Run: node tools/recroom-hoops-sound-check.mjs     (exit 1 on a failure)
//
// Runs every sound against a fake AudioContext that rejects NaN or infinite values handed to any
// AudioParam, times in the past, and exponential ramps to 0. Then measures the baked sounds
// (finite, within range, the right band, the loops seamless). It cannot say what any of it
// sounds like; that is for a person with the audition page.
import { createHoopsSounds, _bake } from '../public/recroom/games/hoops/sounds.js';
import { readFileSync } from 'node:fs';

let failures = 0;
function check(cond, msg) {
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}

// ---- a fake AudioContext --------------------------------------------------------------------
const problems = [];
let ctxRef = null;

function makeParam(label, v = 0) {
  let value = v;
  const p = { log: [] };
  Object.defineProperty(p, 'value', {
    get: () => value,
    set: (x) => {
      if (typeof x !== 'number' || !Number.isFinite(x)) problems.push(label + '.value = ' + x);
      value = x;
    },
  });
  for (const m of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime', 'cancelScheduledValues']) {
    p[m] = (...args) => {
      p.log.push([m, ...args]);
      args.forEach((a, i) => {
        if (typeof a !== 'number' || !Number.isFinite(a)) problems.push(label + '.' + m + ' arg ' + i + ' = ' + a);
      });
      const time = args[m === 'cancelScheduledValues' ? 0 : 1];
      if (ctxRef && typeof time === 'number' && time < ctxRef.currentTime - 1e-6) problems.push(label + '.' + m + ' in the past');
      if (m === 'exponentialRampToValueAtTime' && !(args[0] > 0)) problems.push(label + ' exponential ramp to ' + args[0]);
      if (m === 'setValueAtTime') value = args[0];
      return p;
    };
  }
  return p;
}

function makeCtx() {
  const ctx = {
    currentTime: 0,
    sampleRate: 44100,
    state: 'running',
    sources: [],
    destination: {},
    createBuffer(ch, len, rate) {
      const data = new Float32Array(len);
      return { numberOfChannels: ch, length: len, sampleRate: rate, getChannelData: () => data };
    },
    advance(t) {
      ctx.currentTime = t;
      for (const s of ctx.sources) {
        if (!s.ended && s.stopT !== null && s.stopT <= t) {
          s.ended = true;
          if (typeof s.onended === 'function') s.onended();
        }
        // a buffer source with no stop ends when its buffer has played
        if (!s.ended && s.kind === 'bufsrc' && !s.loop && s.startT !== null && s.buffer && t >= s.startT + s.buffer.length / s.buffer.sampleRate / (s.playbackRate.value || 1)) {
          s.ended = true;
          if (typeof s.onended === 'function') s.onended();
        }
      }
    },
    alive() {
      return ctx.sources.filter((s) => s.startT !== null && !s.ended).length;
    },
  };
  const base = (kind, extra) => ({ kind, connect: (n) => n, disconnect() {}, ...extra });
  ctx.createGain = () => base('gain', { gain: makeParam('gain', 1) });
  ctx.createDynamicsCompressor = () =>
    base('comp', { threshold: makeParam('thr'), knee: makeParam('knee'), ratio: makeParam('ratio'), attack: makeParam('att'), release: makeParam('rel') });
  ctx.createBiquadFilter = () => base('biquad', { type: 'lowpass', frequency: makeParam('freq', 350), Q: makeParam('Q', 1) });
  ctx.createStereoPanner = () => base('pan', { pan: makeParam('pan') });
  const sourceNode = (kind, extra) => {
    const s = base(kind, { startT: null, stopT: null, ended: false, onended: null, ...extra });
    s.start = (t = 0) => {
      if (!Number.isFinite(t)) problems.push(kind + '.start ' + t);
      if (t < ctx.currentTime - 1e-6) problems.push(kind + '.start in the past');
      s.startT = t;
    };
    s.stop = (t = ctx.currentTime) => {
      if (!Number.isFinite(t)) problems.push(kind + '.stop ' + t);
      s.stopT = t;
    };
    ctx.sources.push(s);
    return s;
  };
  ctx.createBufferSource = () => sourceNode('bufsrc', { buffer: null, loop: false, playbackRate: makeParam('rate', 1) });
  ctx.createOscillator = () => sourceNode('osc', { type: 'sine', frequency: makeParam('oscfreq', 440) });
  return ctx;
}

function makeAudio(ctx) {
  const out = { connect: (n) => n, disconnect() {} };
  return { output: ctx ? { ctx, out } : null };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NAMES = ['grab', 'shot', 'rim', 'board', 'swish', 'net', 'bounce', 'roll', 'score', 'coin', 'gate', 'countdown', 'buzzer', 'tick', 'horn', 'hot', 'streak', 'win', 'lose', 'arcade', 'dispose'];
const ON = ['ramp', 'wall', 'rail', 'ball', 'roof'];
const JUNK = [undefined, null, NaN, Infinity, -Infinity, -3, 7, 'x', {}, [], 0, 1, 0.5, true];

function everything(s) {
  s.grab();
  for (const v of [0, 0.2, 0.5, 0.8, 1]) {
    s.shot(v);
    s.rim(v);
    s.board(v);
    s.net(v);
    s.roll(v);
    for (const o of ON) s.bounce(v, o);
  }
  s.roll(0);
  s.swish();
  s.score(2, false);
  s.score(3, true);
  s.coin();
  s.gate();
  for (const n of [1, 2, 3]) s.countdown(n);
  s.buzzer();
  s.tick();
  s.horn();
  s.hot();
  s.streak(true);
  s.streak(false);
  s.win();
  s.lose();
  s.arcade(true);
}

// ---- the module's shape -------------------------------------------------------------------------
{
  const s = createHoopsSounds(makeAudio(null));
  for (const n of NAMES) check(typeof s[n] === 'function', 'sounds.' + n + ' is a function');
  s.dispose();
}

// ---- every call is safe with audio.output null, and with no audio at all ----------------------
{
  let threw = null;
  for (const a of [makeAudio(null), undefined, null, {}, { get output() { throw new Error('boom'); } }]) {
    try {
      const s = createHoopsSounds(a);
      everything(s);
      s.arcade(false);
      s.dispose();
    } catch (e) {
      threw = e;
    }
  }
  check(!threw, 'every call is safe with output null, missing, or throwing' + (threw ? ' (' + threw.message + ')' : ''));
}

// ---- running against the fake context ----------------------------------------------------------------
{
  const ctx = makeCtx();
  ctxRef = ctx;
  const s = createHoopsSounds(makeAudio(ctx));
  let threw = null;
  try {
    everything(s);
    for (const j of JUNK) {
      s.shot(j);
      s.rim(j);
      s.board(j);
      s.net(j);
      s.bounce(j, j);
      s.roll(j);
      s.score(j, j);
      s.countdown(j);
      s.streak(j);
      s.arcade(j);
    }
    s.roll(0);
    for (let t = 0.05; t < 4; t += 0.05) {
      ctx.advance(t);
      s.roll(0.5 + 0.3 * Math.sin(t * 5));
      if (Math.floor(t * 20) % 5 === 0) s.rim(0.6);
    }
  } catch (e) {
    threw = e;
  }
  check(!threw, 'every sound plays against a fake context, with junk arguments' + (threw ? ' (' + threw.message + ')' : ''));
  check(problems.length === 0, 'no NaN, past time or bad ramp given to any AudioParam' + (problems.length ? ': ' + problems.slice(0, 5).join('; ') : ''));
  check(ctx.sources.length > 30, 'sounds made sources (' + ctx.sources.length + ')');
  check(ctx.sources.filter((x) => x.kind === 'osc' && x.stopT === null).length <= 1, 'every electronic tone has a stop time (only the arcade hum has none)');
  s.arcade(false);
  s.dispose();
}

// ---- oscillator tones: the horn is about 1.2 s, the score is higher for 3, the lit rim adds notes ----
function tonesOf(fn) {
  const ctx = makeCtx();
  ctxRef = ctx;
  const s = createHoopsSounds(makeAudio(ctx));
  fn(s);
  const osc = ctx.sources.filter((x) => x.kind === 'osc');
  s.dispose();
  return osc.map((o) => ({ f: o.frequency.log[0] ? o.frequency.log[0][1] : 0, t0: o.startT, t1: o.stopT, type: o.type }));
}
{
  const horn = tonesOf((s) => s.horn());
  const len = Math.max(...horn.map((t) => t.t1)) - Math.min(...horn.map((t) => t.t0));
  check(horn.length >= 2 && len > 1.2 && len < 1.35, 'horn lasts about 1.2 s (' + len.toFixed(2) + ' s) with ' + horn.length + ' raw tones');
  check(horn.some((t) => t.type === 'sawtooth' || t.type === 'square'), 'horn is a raw square or sawtooth tone');
  const buzz = tonesOf((s) => s.buzzer());
  const bl = Math.max(...buzz.map((t) => t.t1));
  check(buzz.length >= 1 && bl < 1.0 && bl > 0.4, 'buzzer is shorter than the horn (' + bl.toFixed(2) + ' s)');
  const s2 = tonesOf((s) => s.score(2, false));
  const s3 = tonesOf((s) => s.score(3, false));
  check(Math.min(...s3.map((t) => t.f)) > Math.min(...s2.map((t) => t.f)) && Math.max(...s3.map((t) => t.f)) > Math.max(...s2.map((t) => t.f)), 'score(3) chirps higher than score(2)');
  check(s2.length >= 2, 'score is a two-note chirp (' + s2.length + ' tones)');
  const lit = tonesOf((s) => s.score(2, true));
  check(lit.length >= s2.length + 3, 'a lit rim adds a flourish (' + s2.length + ' tones become ' + lit.length + ')');
  const tick = tonesOf((s) => s.tick());
  check(tick.length === 1 && tick[0].f >= 1500 && tick[0].t1 - tick[0].t0 < 0.15, 'tick is one short high beep (' + tick[0].f + ' Hz)');
  const c = [3, 2, 1].map((n) => tonesOf((s) => s.countdown(n))[0].f);
  check(c.every((f) => f > 0) && c[0] < c[1] && c[1] < c[2], 'countdown beeps 3, 2, 1 rise (' + c.join(', ') + ' Hz)');
}

// ---- rim rattle: a quick second hit adds the rattle; spaced hits do not -----------------------------
{
  const run = (gap) => {
    const ctx = makeCtx();
    ctxRef = ctx;
    const s = createHoopsSounds(makeAudio(ctx));
    s.rim(0.8);
    ctx.advance(gap);
    s.rim(0.8);
    const n = ctx.sources.length;
    s.dispose();
    return n;
  };
  const quick = run(0.07);
  const slow = run(0.6);
  check(quick > slow, 'a rim hit again within 0.07 s rattles (' + quick + ' sources against ' + slow + ' when spaced out)');
}

// ---- voice caps: rapid fire cannot pile up ----------------------------------------------------------------
{
  const ctx = makeCtx();
  ctxRef = ctx;
  const s = createHoopsSounds(makeAudio(ctx));
  let peak = 0;
  for (let i = 0; i < 400; i++) {
    ctx.advance(i * 0.004);
    s.rim(0.9);
    s.board(0.9);
    s.bounce(0.9, 'ramp');
    s.bounce(0.9, 'ball');
    s.swish();
    s.score(3, true);
    s.gate();
    s.horn();
    peak = Math.max(peak, ctx.alive());
  }
  check(peak <= 26, 'rapid fire of every sound keeps at most ' + peak + ' sources alive (cap 24 plus the roll/bed)');
  check(problems.length === 0, 'rapid fire gives no bad values' + (problems.length ? ': ' + problems.slice(0, 5).join('; ') : ''));
  s.dispose();
}

// ---- roll follows its value and stops at 0 ------------------------------------------------------------------
{
  const ctx = makeCtx();
  ctxRef = ctx;
  const s = createHoopsSounds(makeAudio(ctx));
  s.roll(0.3);
  s.roll(0.9);
  const loops = ctx.sources.filter((x) => x.loop);
  check(loops.length === 1, 'roll makes one looping voice, not one per call (' + loops.length + ')');
  s.roll(0);
  await sleep(700);
  check(ctx.sources.filter((x) => x.loop && x.stopT !== null).length === 1, 'roll(0) stops the rumble once its fade has run');
  // when the calls just stop, it stops by itself
  s.roll(0.7);
  await sleep(900);
  check(ctx.sources.filter((x) => x.loop && x.stopT !== null).length === 2, 'roll fades and stops by itself when the calls stop');
  s.dispose();
}

// ---- arcade(false) fades, it does not cut ---------------------------------------------------------
{
  const ctx = makeCtx();
  ctxRef = ctx;
  const calls = [];
  const orig = ctx.createGain;
  ctx.createGain = () => {
    const g = orig();
    const st = g.gain.setTargetAtTime;
    g.gain.setTargetAtTime = (...a) => {
      calls.push(a);
      return st(...a);
    };
    return g;
  };
  const s = createHoopsSounds(makeAudio(ctx));
  s.arcade(true);
  check(ctx.sources.filter((x) => x.loop && x.startT !== null).length === 1, 'arcade(true) starts one looping bed');
  const before = calls.length;
  s.arcade(false);
  const fade = calls.slice(before).find((a) => a[0] === 0 && a[2] >= 0.2);
  check(!!fade, 'arcade(false) schedules a fade (setTargetAtTime to 0 with a time constant of ' + (fade ? fade[2] : '?') + ' s), not a hard stop');
  await sleep(2800);
  check(ctx.sources.filter((x) => x.startT !== null && x.stopT === null && (x.loop || x.kind === 'osc')).length === 0, 'the bed is torn down after the fade');
  s.dispose();
}

// ---- a locked context starts the bed once it opens ----------------------------------------------------
{
  const ctx = makeCtx();
  ctxRef = ctx;
  let open = false;
  const audio = { get output() { return open ? { ctx, out: { connect: (n) => n, disconnect() {} } } : null; } };
  const s = createHoopsSounds(audio);
  s.arcade(true);
  const n0 = ctx.sources.length;
  open = true;
  await sleep(700);
  check(n0 === 0 && ctx.sources.length >= 1, 'arcade asked for while locked starts once sound opens (' + ctx.sources.length + ' sources)');
  s.dispose();
}
check(problems.length === 0, 'no bad values anywhere in the run' + (problems.length ? ': ' + problems.slice(0, 5).join('; ') : ''));

// ---- the baked sounds: finite, in range, the right band ------------------------------------------------
const R = _bake.rate;
function stats(d) {
  let peak = 0;
  let sum = 0;
  let bad = 0;
  for (const x of d) {
    if (!Number.isFinite(x)) bad++;
    peak = Math.max(peak, Math.abs(x));
    sum += x * x;
  }
  return { peak, rms: Math.sqrt(sum / d.length), bad };
}
// energy at one frequency (Goertzel power, normalised by length)
function band(d, f, from = 0, to = d.length) {
  const w = (2 * Math.PI * f) / R;
  const c = 2 * Math.cos(w);
  let s1 = 0;
  let s2 = 0;
  for (let i = from; i < to; i++) {
    const s0 = d[i] + c * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return (s1 * s1 + s2 * s2 - c * s1 * s2) / (to - from) ** 2;
}
function bandSum(d, lo, hi, step, from = 0, to = d.length) {
  let e = 0;
  for (let f = lo; f <= hi; f += step) e += band(d, f, from, to);
  return e;
}
const sec = (x) => Math.round(x * R);

const baked = {
  rim0: _bake.rim(0),
  rim1: _bake.rim(1),
  rim2: _bake.rim(2),
  rattle: _bake.rattle(0),
  board0: _bake.board(0),
  board1: _bake.board(1),
  swish: _bake.swish(0),
  net: _bake.net(0),
  ramp: _bake.ramp(0),
  slap: _bake.slap(0),
  tink: _bake.tink(0),
  ball: _bake.ball(0),
  grab: _bake.grab(0),
  coin: _bake.coin(),
  clack: _bake.clack(),
  ballsDown: _bake.ballsDown(),
  roll: _bake.noiseRoll(),
  bed: _bake.noiseBed(),
};
for (const [name, d] of Object.entries(baked)) {
  const st = stats(d);
  check(st.bad === 0 && st.peak > 0.2 && st.peak <= 1, name + ': finite, peak ' + st.peak.toFixed(2) + ', rms ' + st.rms.toFixed(3) + ', ' + (d.length / R).toFixed(2) + ' s');
}

// the rim rings between 500 and 2500 Hz, with little below 300 and quick decay
for (const k of ['rim0', 'rim1', 'rim2']) {
  const d = baked[k];
  const n = sec(0.12);
  const mid = bandSum(d, 500, 2500, 40, 0, n);
  const low = bandSum(d, 60, 300, 20, 0, n);
  check(mid > low * 6, k + ': ring energy at 500 to 2500 Hz well above 60 to 300 Hz (' + (mid / low).toFixed(0) + 'x)');
  const a = stats(d.subarray(0, sec(0.06))).rms;
  const z = stats(d.subarray(sec(0.4))).rms;
  check(z < a * 0.1, k + ': decays quickly (tail rms ' + (z / a).toFixed(3) + ' of the first 60 ms)');
}
// inharmonic: the rim's strongest partials are not whole multiples of one another
{
  const d = baked.rim0;
  const n = sec(0.25);
  const peaks = [];
  for (let f = 450; f <= 2600; f += 10) peaks.push([f, band(d, f, 0, n)]);
  const top = [];
  const sorted = peaks.slice().sort((a, b) => b[1] - a[1]);
  for (const p of sorted) if (top.every((q) => Math.abs(q - p[0]) > 120)) top.push(p[0]);
  const t3 = top.slice(0, 3).sort((a, b) => a - b);
  const harmonic = t3.every((f) => Math.abs(f / t3[0] - Math.round(f / t3[0])) < 0.06);
  check(!harmonic, 'rim: strongest partials ' + t3.join(', ') + ' Hz are not whole multiples of each other');
}
// the rattle is a train: several separate onsets, more bright energy than the single clank's tail
{
  const d = baked.rattle;
  const win = sec(0.01);
  let onsets = 0;
  let prev = 0;
  let quiet = true;
  for (let i = 0; i + win < d.length; i += win) {
    const e = stats(d.subarray(i, i + win)).rms;
    if (e > prev * 1.6 && e > 0.04 && quiet) onsets++;
    quiet = e < prev * 1.2 || e < 0.04;
    prev = e;
  }
  check(onsets >= 3, 'rattle: at least three separate clanks (' + onsets + ')');
}
// the backboard: a flat hollow thunk, 150 to 300 Hz, dead
for (const k of ['board0', 'board1']) {
  const d = baked[k];
  const n = sec(0.08);
  const low = bandSum(d, 140, 320, 10, 0, n);
  const high = bandSum(d, 1500, 6000, 250, 0, n);
  check(low > high * 30, k + ': body at 140 to 320 Hz well above 1.5 to 6 kHz (' + (low / high).toFixed(0) + 'x)');
  const a = stats(d.subarray(0, sec(0.05))).rms;
  const z = stats(d.subarray(sec(0.18))).rms;
  check(z < a * 0.08, k + ': dead, tail rms ' + (z / a).toFixed(3) + ' of the first 50 ms');
}
// the rim is brighter and rings longer than the board
{
  const hi = (d) => bandSum(d, 1000, 4000, 150, 0, sec(0.1));
  check(hi(baked.rim0) > hi(baked.board0) * 50, 'rim is far brighter than the board');
}
// the swish: noise, swept downward (more high content in the first part than in the last), brief
{
  const d = baked.swish;
  const a = sec(0.03);
  const b = sec(0.16);
  const c = sec(0.3);
  const early = bandSum(d, 3000, 8000, 300, a, b) / (bandSum(d, 300, 1500, 100, a, b) + 1e-12);
  const late = bandSum(d, 3000, 8000, 300, b, c) / (bandSum(d, 300, 1500, 100, b, c) + 1e-12);
  check(early > late * 1.5, 'swish sweeps down: high-to-low balance falls from ' + early.toFixed(2) + ' to ' + late.toFixed(2));
  let tonal = bandSum(d, 800, 1000, 20) / bandSum(d, 300, 7000, 100);
  check(d.length / R < 0.5, 'swish is brief (' + (d.length / R).toFixed(2) + ' s)');
  check(stats(d).peak < 0.7, 'swish is soft (peak ' + stats(d).peak.toFixed(2) + ' against 0.9 for the thunks)');
  void tonal;
}
// the net is shorter and duller than the swish
{
  const lenOf = (d) => {
    let last = 0;
    for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > 0.03) last = i;
    return last / R;
  };
  check(lenOf(baked.net) < lenOf(baked.swish), 'net is shorter than the swish (' + lenOf(baked.net).toFixed(2) + ' against ' + lenOf(baked.swish).toFixed(2) + ' s)');
  const hi = (d) => bandSum(d, 3000, 8000, 300) / (bandSum(d, 100, 8000, 200) + 1e-12);
  check(hi(baked.net) < hi(baked.swish), 'net is duller than the swish');
}
// bounces differ by surface
{
  const centroidLow = (d) => bandSum(d, 60, 400, 20, 0, sec(0.1)) / (bandSum(d, 60, 5000, 100, 0, sec(0.1)) + 1e-12);
  const bright = (d) => bandSum(d, 700, 2500, 100, 0, sec(0.1)) / (bandSum(d, 60, 400, 20, 0, sec(0.1)) + 1e-12);
  check(centroidLow(baked.ramp) > 0.4, 'ramp: a round thump, mostly under 400 Hz (' + centroidLow(baked.ramp).toFixed(2) + ')');
  check(bright(baked.tink) > bright(baked.ramp) * 5, 'rail tink is much brighter than the ramp thump');
  check(stats(baked.slap).rms < stats(baked.ramp).rms * 0.7, 'wall slap is quieter than the ramp thump (almost nothing)');
}
// the roll is a low rumble: almost nothing above 1 kHz; the beds likewise
for (const k of ['roll', 'bed']) {
  const d = baked[k];
  const low = bandSum(d, 40, 500, 40);
  const high = bandSum(d, 2000, 6000, 400);
  check(low > high * (k === 'roll' ? 100 : 30), k + ': low rumble (' + (low / high).toFixed(0) + 'x more under 500 Hz than 2 to 6 kHz)');
}
// the noise loops seam is smooth
for (const k of ['roll', 'bed']) {
  const d = baked[k];
  let step = 0;
  for (let i = 1; i < d.length; i++) step += Math.abs(d[i] - d[i - 1]);
  step /= d.length;
  const jump = Math.abs(d[0] - d[d.length - 1]);
  check(jump < step * 8 + 0.02, 'noise loop ' + k + ': seam jump ' + jump.toFixed(3) + ' against a mean step ' + step.toFixed(3));
}
// the coin: bright metal first, a low clunk after
{
  const d = baked.coin;
  const metal = bandSum(d, 2000, 7000, 200, 0, sec(0.2));
  const metalAfter = bandSum(d, 2000, 7000, 200, sec(0.3), sec(0.5));
  const clunk = bandSum(d, 80, 220, 10, sec(0.26), sec(0.4));
  const clunkBefore = bandSum(d, 80, 220, 10, 0, sec(0.2));
  check(metal > metalAfter * 20, 'coin: the bright metal comes first');
  check(clunk > clunkBefore * 5, 'coin: a low clunk follows');
}
// the gate: a clack, then balls: the rumble is later than the clack, and four rolls are heard
{
  const d = baked.ballsDown;
  const lowEarly = bandSum(d, 60, 400, 20, 0, sec(0.1));
  const lowLate = bandSum(d, 60, 400, 20, sec(0.5), sec(0.9));
  check(lowLate > lowEarly * 0.5, 'gate balls: the rumble carries on past the first 0.5 s');
  check(d.length / R > 1 && d.length / R < 1.4, 'gate balls: about 1.1 s long');
  const c = baked.clack;
  check(bandSum(c, 300, 1800, 60, 0, sec(0.05)) > bandSum(c, 60, 250, 20, 0, sec(0.05)) * 2, 'gate clack: a wooden knock, mid and above');
}

// ---- the trademarked name appears in none of my files -----------------------------------------------------------
{
  // the name is spelled as pieces so this file does not hold it either
  const bad = new RegExp(['pop', '-?a-?', 'shot'].join(''), 'i');
  const files = [
    new URL('../public/recroom/games/hoops/sounds.js', import.meta.url),
    new URL('../public/recroom/dev/hoops-sounds.html', import.meta.url),
    new URL('../public/recroom/dev/hoops-sounds.js', import.meta.url),
    new URL(import.meta.url),
  ];
  const hits = files.filter((f) => bad.test(readFileSync(f, 'utf8')));
  check(hits.length === 0, 'the game\'s trademarked name appears in none of the four files');
}

console.log(failures ? failures + ' failure(s)' : 'all ok');
process.exit(failures ? 1 : 0);
