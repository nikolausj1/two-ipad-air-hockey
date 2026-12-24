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
const NAMES = ['grab', 'shot', 'rim', 'board', 'swish', 'net', 'bounce', 'roll', 'score', 'coin', 'gate', 'countdown', 'buzzer', 'tick', 'horn', 'hot', 'streak', 'bonus', 'win', 'lose', 'arcade', 'dispose'];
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
  s.bonus();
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
  check(ctx.sources.filter((x) => x.kind === 'osc' && x.stopT === null).length === 0, 'every electronic tone has a stop time (there is no room hum)');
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
  check(peak <= 26, 'rapid fire of every sound keeps at most ' + peak + ' sources alive (cap 24 plus the roll)');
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

// ---- no room hush: arcade() is a no-op, in every scene; the roll is silent at 0 and follows the count --------
{
  const ctx = makeCtx();
  ctxRef = ctx;
  const s = createHoopsSounds(makeAudio(ctx));
  s.arcade(true);
  s.arcade(1);
  check(ctx.sources.length === 0, 'arcade(true) plays nothing: the room hush is gone (' + ctx.sources.length + ' sources)');
  s.roll(0);
  s.roll(0, 0);
  check(ctx.sources.length === 0, 'roll(0) with no ball rolling makes no sound at all');
  const gains = [];
  const orig = ctx.createGain;
  ctx.createGain = () => {
    const g = orig();
    const st = g.gain.setTargetAtTime;
    g.gain.setTargetAtTime = (...a) => {
      gains.push(a[0]);
      return st(...a);
    };
    return g;
  };
  s.roll(0.3, 0.5);
  const one = gains[gains.length - 1];
  s.roll(0.6, 0.5);
  const two = gains[gains.length - 1];
  check(two > one * 1.5, 'roll: two balls rolling (level 0.6) are louder than one (0.3): ' + one.toFixed(3) + ' to ' + two.toFixed(3));
  const loop = ctx.sources.find((x) => x.loop);
  const lastRate = () => {
    const l = loop ? loop.playbackRate.log.filter((e) => e[0] === 'setTargetAtTime') : [];
    return l.length ? l[l.length - 1][1] : 0;
  };
  const r1 = lastRate();
  s.roll(0.6, 1);
  const r2 = lastRate();
  check(r1 > 0 && r2 > r1, 'roll: faster balls knock faster (rate ' + r1.toFixed(2) + ' to ' + r2.toFixed(2) + ')');
  check(two < 0.25, 'roll stays quiet under the rim and the score (gain ' + two.toFixed(3) + ')');
  s.dispose();
}
// a hard rim hit is louder and brighter than a soft one
{
  const ctx = makeCtx();
  ctxRef = ctx;
  const s = createHoopsSounds(makeAudio(ctx));
  const lps = [];
  const gs = [];
  const oc = ctx.createBiquadFilter;
  ctx.createBiquadFilter = () => {
    const f = oc();
    lps.push(f);
    return f;
  };
  const og = ctx.createGain;
  ctx.createGain = () => {
    const g = og();
    gs.push(g);
    return g;
  };
  s.rim(0.1);
  const softLp = lps[lps.length - 1].frequency.value;
  const softG = gs[gs.length - 1].gain.value;
  ctx.advance(1);
  s.rim(1);
  const hardLp = lps[lps.length - 1].frequency.value;
  const hardG = gs[gs.length - 1].gain.value;
  check(hardG > softG * 2 && hardLp > softLp * 2, 'rim: a hard hit is louder (gain ' + softG.toFixed(2) + ' to ' + hardG.toFixed(2) + ') and brighter (lowpass ' + softLp.toFixed(0) + ' to ' + hardLp.toFixed(0) + ' Hz)');
  check(hardLp <= 4500, 'rim: even the hardest hit is kept dull, lowpass at most 4.5 kHz (' + hardLp.toFixed(0) + ' Hz)');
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
  roll: _bake.roll(),
};
check(_bake.noiseBed === undefined && _bake.ballsDown === undefined, 'the room hush and the canned balls-down sound are gone from the bakes');
for (const [name, d] of Object.entries(baked)) {
  const st = stats(d);
  check(st.bad === 0 && st.peak > 0.2 && st.peak <= 1, name + ': finite, peak ' + st.peak.toFixed(2) + ', rms ' + st.rms.toFixed(3) + ', ' + (d.length / R).toFixed(2) + ' s');
}

// ---- the rim: a short dull clank, low-mid heavy, no bell (limits from the 2026-12-17 analysis) -----------
// old (a ringing bell): centroid 700 to 850 Hz, 7 to 30 % of its energy at 1 to 4 kHz, -40 dB after 320 ms
// new: centroid 350 to 390 Hz, about 87 % at 250 Hz to 1 kHz, 4 to 6 % at 1 to 4 kHz, -40 dB after 120 ms
function spectrum(d, n = d.length) {
  const bands = [0, 0, 0, 0];
  let num = 0;
  let den = 0;
  for (let f = 20; f <= 8000; f += 20) {
    const p = band(d, f, 0, n);
    num += f * p;
    den += p;
    bands[f < 250 ? 0 : f < 1000 ? 1 : f < 4000 ? 2 : 3] += p;
  }
  return { centroid: num / den, share: bands.map((x) => x / den) };
}
function decay40(d) {
  const w = sec(0.005);
  const env = [];
  for (let i = 0; i + w <= d.length; i += w) env.push(stats(d.subarray(i, i + w)).rms);
  let bi = 0;
  for (let i = 0; i < env.length; i++) if (env[i] > env[bi]) bi = i;
  let last = bi;
  for (let i = bi; i < env.length; i++) if (env[i] > env[bi] * 0.01) last = i;
  return (last - bi) * 0.005;
}
function dc(d) {
  let m = 0;
  for (const x of d) m += x;
  return m / d.length;
}
for (const k of ['rim0', 'rim1', 'rim2']) {
  const d = baked[k];
  const sp = spectrum(d, sec(0.25));
  check(sp.centroid > 220 && sp.centroid < 520, k + ': dull, spectral centroid ' + sp.centroid.toFixed(0) + ' Hz (the old bell was 700 to 850)');
  check(sp.share[0] + sp.share[1] > 0.85, k + ': low-mid heavy, ' + ((sp.share[0] + sp.share[1]) * 100).toFixed(0) + ' % of the energy under 1 kHz');
  check(sp.share[2] > 0.01 && sp.share[2] < 0.12 && sp.share[3] < 0.01, k + ': a little steel on top, ' + (sp.share[2] * 100).toFixed(1) + ' % at 1 to 4 kHz, ' + (sp.share[3] * 100).toFixed(2) + ' % above');
  const dk = decay40(d);
  check(dk < 0.18, k + ': quick to die, -40 dB in ' + (dk * 1000).toFixed(0) + ' ms (the old ring took 320)');
  check(d.length / R < 0.35, k + ': short, ' + (d.length / R).toFixed(2) + ' s');
  check(Math.abs(dc(d)) < 1e-3, k + ': no DC (' + dc(d).toExponential(1) + ')');
  check(stats(d).peak < 0.95, k + ': no clipping (peak ' + stats(d).peak.toFixed(2) + ')');
  const a = stats(d.subarray(0, sec(0.03))).rms;
  const z = stats(d.subarray(sec(0.15))).rms;
  check(z < a * 0.03, k + ': no ring after 150 ms (tail rms ' + (z / a).toFixed(3) + ' of the first 30 ms)');
}
{
  const sp = spectrum(baked.rattle, sec(0.3));
  check(sp.centroid < 520 && sp.share[2] < 0.12, 'rattle: dull clanks too, centroid ' + sp.centroid.toFixed(0) + ' Hz, ' + (sp.share[2] * 100).toFixed(1) + ' % at 1 to 4 kHz');
  check(decay40(baked.rattle) < 0.36, 'rattle: dies within 0.36 s (' + (decay40(baked.rattle) * 1000).toFixed(0) + ' ms)');
}
// the rattle is a train: several separate onsets, more bright energy than the single clank's tail
{
  const d = baked.rattle;
  // 5 ms windows: a knock is a window at least 1.5x the one before it, after the level had been falling
  const win = sec(0.005);
  let onsets = 0;
  let prev = 0;
  let quiet = true;
  for (let i = 0; i + win < d.length; i += win) {
    const e = stats(d.subarray(i, i + win)).rms;
    if (e > prev * 1.5 && e > 0.02 && quiet) onsets++;
    quiet = e < prev * 1.05 || e < 0.02;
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
// the rim is metal, the board is wood: the rim has more above 1 kHz than the board's dead thunk
{
  const hi = (d) => bandSum(d, 1000, 4000, 150, 0, sec(0.1));
  check(hi(baked.rim0) > hi(baked.board0) * 3, 'rim has more metal edge than the board (' + (hi(baked.rim0) / hi(baked.board0)).toFixed(1) + 'x at 1 to 4 kHz)');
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
// the roll: rubber on wood, knocks not wash. Low (centroid near 200 Hz, nothing above 2 kHz), made of
// separate knocks (a good share of quiet gaps between them, where the old noise loop had few), no DC,
// and a seamless loop.
{
  const d = baked.roll;
  const sp = spectrum(d, d.length);
  check(sp.centroid < 320 && sp.share[2] < 0.03 && sp.share[3] < 0.002, 'roll: low knocking, centroid ' + sp.centroid.toFixed(0) + ' Hz, ' + (sp.share[2] * 100).toFixed(1) + ' % at 1 to 4 kHz');
  const low = bandSum(d, 40, 500, 40);
  const high = bandSum(d, 2000, 6000, 400);
  check(low > high * 100, 'roll: no hiss (' + (low / high).toFixed(0) + 'x more under 500 Hz than 2 to 6 kHz)');
  const w = sec(0.005);
  const rms = stats(d).rms;
  let q = 0;
  let n = 0;
  for (let i = 0; i + w <= d.length; i += w) {
    n++;
    if (stats(d.subarray(i, i + w)).rms < rms * 0.5) q++;
  }
  check(q / n > 0.35, 'roll: separate knocks, not a wash: ' + ((q / n) * 100).toFixed(0) + ' % of 5 ms windows under half the rms (the old noise loop: 27 %)');
  check(Math.abs(dc(d)) < 1e-4, 'roll: no DC (' + dc(d).toExponential(1) + ')');
  let step = 0;
  for (let i = 1; i < d.length; i++) step += Math.abs(d[i] - d[i - 1]);
  step /= d.length;
  const jump = Math.abs(d[0] - d[d.length - 1]);
  check(jump < step * 8 + 0.02, 'roll loop: seam jump ' + jump.toFixed(3) + ' against a mean step ' + step.toFixed(3));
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
// the gate: a clack (the balls after it are the live roll)
{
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
