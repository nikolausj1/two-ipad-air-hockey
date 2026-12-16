// Headless check for the cornhole sound module.
// Run: node tools/recroom-cornhole-sound-check.mjs     (exit 1 on a failure)
//
// Runs every sound against a fake AudioContext that rejects NaN or infinite values handed to any
// AudioParam, times in the past, and exponential ramps to 0. Then measures the baked sounds
// (finite, within range, the right band, the loops seamless). It cannot say what any of it
// sounds like; that is for a person with the audition page.
import { createCornholeSounds, _bake } from '../public/recroom/games/cornhole/sounds.js';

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
  const p = {};
  Object.defineProperty(p, 'value', {
    get: () => value,
    set: (x) => {
      if (typeof x !== 'number' || !Number.isFinite(x)) problems.push(label + '.value = ' + x);
      value = x;
    },
  });
  for (const m of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime', 'cancelScheduledValues']) {
    p[m] = (...args) => {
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
    buffers: [],
    destination: {},
    createBuffer(ch, len, rate) {
      const data = new Float32Array(len);
      const b = { numberOfChannels: ch, length: len, sampleRate: rate, getChannelData: () => data };
      ctx.buffers.push(b);
      return b;
    },
    advance(t) {
      ctx.currentTime = t;
      for (const s of ctx.sources) {
        if (!s.ended && s.stopT !== null && s.stopT <= t) {
          s.ended = true;
          if (typeof s.onended === 'function') s.onended();
        }
      }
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
const NAMES = ['pickup', 'whoosh', 'thud', 'grass', 'scuff', 'slide', 'hole', 'foul', 'call', 'crickets', 'setPlace', 'dispose'];
const PLACES = ['yard', 'arcade', 'beach'];
const KINDS = ['cornhole', 'airmail', 'fourbagger', 'wash', 'win', 'lose'];
const JUNK = [undefined, null, NaN, Infinity, -Infinity, -3, 7, 'x', {}, [], 0, 1, 0.5, true];

function everything(s) {
  s.pickup();
  for (const v of [0, 0.2, 0.5, 0.8, 1]) {
    s.whoosh(v);
    s.thud(v);
    s.grass(v);
    s.scuff(v);
    s.slide(v);
  }
  s.slide(0);
  s.hole(false);
  s.hole(true);
  s.foul();
  for (const k of KINDS) s.call(k);
  s.call('nonsense');
  s.crickets(true);
  for (const p of [...PLACES, 'nowhere', undefined, 7, 'yard']) {
    s.setPlace(p);
    s.grass(0.5);
  }
}

// ---- the module's shape -------------------------------------------------------------------------
{
  const s = createCornholeSounds(makeAudio(null));
  for (const n of NAMES) check(typeof s[n] === 'function', 'sounds.' + n + ' is a function');
  s.dispose();
}

// ---- every call is safe with audio.output null, and with no audio at all ----------------------
{
  let threw = null;
  for (const a of [makeAudio(null), undefined, null, {}, { get output() { throw new Error('boom'); } }]) {
    try {
      const s = createCornholeSounds(a);
      everything(s);
      s.crickets(false);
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
  const s = createCornholeSounds(makeAudio(ctx));
  let threw = null;
  try {
    everything(s);
    for (const j of JUNK) {
      s.whoosh(j);
      s.thud(j);
      s.grass(j);
      s.scuff(j);
      s.slide(j);
      s.hole(j);
      s.call(j);
      s.crickets(j);
      s.setPlace(j);
    }
    s.crickets(true);
    s.slide(0);
    for (let t = 0.05; t < 4; t += 0.05) {
      ctx.advance(t);
      s.slide(0.5 + 0.3 * Math.sin(t * 5));
      if (Math.floor(t * 20) % 5 === 0) s.thud(0.6);
    }
  } catch (e) {
    threw = e;
  }
  check(!threw, 'every sound plays against a fake context, with junk arguments' + (threw ? ' (' + threw.message + ')' : ''));
  check(problems.length === 0, 'no NaN, past time or bad ramp given to any AudioParam' + (problems.length ? ': ' + problems.slice(0, 5).join('; ') : ''));
  check(ctx.sources.length > 20, 'sounds made sources (' + ctx.sources.length + ')');

  // every oscillator (the stings) is given a stop time
  check(ctx.sources.filter((x) => x.kind === 'osc').every((x) => x.stopT !== null), 'every oscillator has a stop time');

  // slide stops at 0: after a stale gap the gain target is 0
  s.slide(0.8);
  s.slide(0);
  await sleep(700);
  check(ctx.sources.filter((x) => x.loop && x.ended === false && x.kind === 'bufsrc').length >= 1, 'crickets still loop while the slide has stopped');

  // crickets(false) fades, then everything is torn down
  s.crickets(false);
  await sleep(2900);
  const stillLooping = ctx.sources.filter((x) => x.loop && x.startT !== null && x.stopT === null && x.kind === 'bufsrc');
  check(stillLooping.length === 0, 'crickets(false) fades and then stops its loops (' + stillLooping.length + ' left)');
  s.dispose();
  check(problems.length === 0, 'dispose and the crickets fade add no bad values' + (problems.length ? ': ' + problems.slice(0, 5).join('; ') : ''));
}

// ---- crickets(false) fades, it does not cut ---------------------------------------------------------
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
  const s = createCornholeSounds(makeAudio(ctx));
  s.crickets(true);
  const before = calls.length;
  s.crickets(false);
  const fade = calls.slice(before).find((a) => a[0] === 0 && a[2] >= 0.2);
  check(!!fade, 'crickets(false) schedules a fade (setTargetAtTime to 0 with a time constant of ' + (fade ? fade[2] : '?') + ' s), not a hard stop');
  await sleep(2800);
  s.dispose();
}

// ---- a locked context starts the crickets once it opens ------------------------------------------
{
  const ctx = makeCtx();
  ctxRef = ctx;
  let open = false;
  const audio = { get output() { return open ? { ctx, out: { connect: (n) => n, disconnect() {} } } : null; } };
  const s = createCornholeSounds(audio);
  s.crickets(true);
  const n0 = ctx.sources.length;
  open = true;
  await sleep(700);
  check(n0 === 0 && ctx.sources.length >= CRICKETS_MIN(), 'crickets asked for while locked start once sound opens (' + ctx.sources.length + ' sources)');
  s.dispose();
}
function CRICKETS_MIN() {
  return _bake.voices + 1;
}

// ---- the places: each has its own ambience, a change crossfades, junk names are the yard ------------------
{
  const ctx = makeCtx();
  ctxRef = ctx;
  problems.length = 0;
  const s = createCornholeSounds(makeAudio(ctx));
  check(s.place === 'yard', 'the place starts as the yard');
  s.setPlace('nowhere');
  check(s.place === 'yard', 'an unknown place is the yard');
  const live = () => ctx.sources.filter((x) => x.loop && x.startT !== null && x.stopT === null && x.kind === 'bufsrc');
  const lengths = () => new Set(live().map((x) => x.buffer && x.buffer.length));
  s.crickets(true);
  const yard = lengths();
  check(live().length === _bake.voices + 1, 'yard: the crickets and the night air (' + live().length + ' loops)');
  s.setPlace('arcade');
  const arcadeAll = live().length;
  check(arcadeAll >= _bake.voices + 1 + 2 + _bake.chipVoices + 1, 'arcade: its loops start while the yard\'s fade (' + arcadeAll + ' loops)');
  await sleep(3400);
  const arc = lengths();
  check(live().length === 2 + _bake.chipVoices + 1, 'arcade: room tone, hum, ' + _bake.chipVoices + ' machines and the coins, the crickets gone (' + live().length + ' loops)');
  check([...arc].every((n) => !yard.has(n) || n === _bake.noiseAir().length), 'arcade: no cricket among them');
  s.setPlace('beach');
  await sleep(3400);
  check(live().length === 4, 'beach: two surf voices, the breeze and the gulls (' + live().length + ' loops)');
  s.setPlace('beach');
  check(live().length === 4, 'setting the same place again changes nothing');
  // the same graph comes back after an off and on in the same place
  s.crickets(false);
  s.crickets(true);
  check(live().length === 4, 'off then on at once keeps the same beach graph');
  // a change of place while it is off: the next on is the new place
  s.crickets(false);
  await sleep(2800);
  check(live().length === 0, 'off: every loop stopped after the fade');
  s.setPlace('yard');
  check(live().length === 0, 'a change of place while off starts nothing');
  s.crickets(true);
  check(live().length === _bake.voices + 1, 'on again: the yard\'s crickets');
  s.setPlace('arcade');
  s.dispose();
  check(live().length === 0, 'dispose stops the ambience and anything still fading');
  check(problems.length === 0, 'changing place adds no bad values' + (problems.length ? ': ' + problems.slice(0, 5).join('; ') : ''));
  // the landing follows the place: the buffer played for grass() is a different one in each place
  const ctx2 = makeCtx();
  ctxRef = ctx2;
  const s2 = createCornholeSounds(makeAudio(ctx2));
  const played = {};
  for (const p of PLACES) {
    s2.setPlace(p);
    ctx2.advance(ctx2.currentTime + 0.1);
    const n0 = ctx2.sources.length;
    s2.grass(0.6);
    const src = ctx2.sources[n0];
    played[p] = src && src.buffer ? src.buffer.length : -1;
  }
  check(played.yard > 0 && played.arcade > 0 && played.beach > 0 && new Set(Object.values(played)).size === 3, 'grass() lands on grass, carpet or sand by the place (' + JSON.stringify(played) + ')');
  s2.dispose();
}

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
function bandSum(d, lo, hi, step, from, to) {
  let e = 0;
  for (let f = lo; f <= hi; f += step) e += band(d, f, from, to);
  return e;
}

const baked = {
  thud0: _bake.thud(0),
  thud1: _bake.thud(1),
  thud2: _bake.thud(2),
  thud3: _bake.thud(3),
  grass: _bake.grass(0),
  scuff: _bake.scuff(0),
  pickup: _bake.pickup(0),
  rim: _bake.rim(0),
  under: _bake.under(0),
  knock: _bake.knock(),
  slide: _bake.noiseSlide(),
  air: _bake.noiseAir(),
};
for (let v = 0; v < _bake.voices; v++) baked['chirp' + v] = _bake.chirp(v);
baked.carpet = _bake.carpet(0);
baked.sand = _bake.sand(0);
baked.hum = _bake.hum();
for (let v = 0; v < _bake.chipVoices; v++) baked['chip' + v] = _bake.chip(v);
baked.coins = _bake.coins();
baked.surf = _bake.surf();
baked.wind = _bake.wind();
baked.gulls = _bake.gulls();

for (const [name, d] of Object.entries(baked)) {
  const st = stats(d);
  check(st.bad === 0 && st.peak > 0.2 && st.peak <= 1, name + ': finite, peak ' + st.peak.toFixed(2) + ', rms ' + st.rms.toFixed(3));
}

// the deck: low body resonance (120 to 220 Hz) outweighs the top of the spectrum
for (const k of ['thud0', 'thud1', 'thud2', 'thud3']) {
  const d = baked[k];
  const n = Math.round(0.08 * R);
  const low = bandSum(d, 110, 230, 10, 0, n);
  const high = bandSum(d, 3000, 8000, 250, 0, n);
  check(low > high * 8, k + ': body resonance 110 to 230 Hz well above 3 to 8 kHz (' + (low / high).toFixed(0) + 'x)');
}
// the thud decays quickly: the last third is quiet next to the first
{
  const d = baked.thud0;
  const a = stats(d.subarray(0, Math.round(0.06 * R))).rms;
  const z = stats(d.subarray(Math.round(0.24 * R))).rms;
  check(z < a * 0.15, 'thud: tail rms is under 15% of the first 60 ms (' + (z / a).toFixed(3) + ')');
}
// the corn rattle: there is some energy above 1.5 kHz after the knock itself
{
  const d = baked.thud0;
  const from = Math.round(0.04 * R);
  const to = Math.round(0.2 * R);
  const hi = bandSum(d, 1500, 6000, 300, from, to);
  check(hi > 1e-8, 'thud: a granular rattle is present after the knock');
}
// grass is the quietest of the landings once played at the same level
{
  check(stats(baked.grass).rms < stats(baked.thud0).rms * 1.2 && bandSum(baked.grass, 1500, 6000, 300, 0, baked.grass.length) < bandSum(baked.thud0, 1500, 6000, 300, 0, baked.thud0.length), 'grass: duller than the deck thud');
}
// the hole's thump sits lower than the deck
{
  const u = baked.under;
  const n = Math.round(0.1 * R);
  check(bandSum(u, 80, 200, 10, 0, n) > bandSum(u, 800, 4000, 200, 0, n) * 20, 'hole: boxy thump is low (80 to 200 Hz over 0.8 to 4 kHz)');
}
// crickets: energy in the 3.8 to 6.5 kHz band, almost none below 1 kHz, and loops seamless
for (let v = 0; v < _bake.voices; v++) {
  const d = baked['chirp' + v];
  const hi = bandSum(d, 3800, 6500, 150, 0, d.length);
  const lo = bandSum(d, 100, 1000, 100, 0, d.length);
  const edge = Math.max(Math.abs(d[0]), Math.abs(d[d.length - 1]));
  check(hi > lo * 50 && edge < 0.05, 'chirp ' + v + ': ' + (d.length / R).toFixed(2) + ' s loop, tone at 3.8 to 6.5 kHz, quiet at the loop seam');
}
// no two crickets share a loop length (so they drift apart)
{
  const lens = new Set();
  for (let v = 0; v < _bake.voices; v++) lens.add(baked['chirp' + v].length);
  check(lens.size === _bake.voices, 'the cricket voices have different loop lengths');
}
// the noise loops: seam is smooth (the jump at the join is no bigger than a typical step)
for (const k of ['slide', 'air']) {
  const d = baked[k];
  let step = 0;
  for (let i = 1; i < d.length; i++) step += Math.abs(d[i] - d[i - 1]);
  step /= d.length;
  const jump = Math.abs(d[0] - d[d.length - 1]);
  check(jump < step * 8 + 0.02, 'noise loop ' + k + ': seam jump ' + jump.toFixed(3) + ' against a mean step ' + step.toFixed(3));
}
// sand: softer than grass (lower level, the deck's body nowhere), with its hiss of grains after the thump
{
  const sd = baked.sand, gr = baked.grass, th = baked.thud0;
  const sdPeak = stats(sd).peak, grPeak = stats(gr).peak;
  check(sdPeak < grPeak, 'sand: baked softer than grass (peak ' + sdPeak.toFixed(2) + ' against ' + grPeak.toFixed(2) + ')');
  const from = Math.round(0.04 * R), to = Math.round(0.3 * R);
  check(bandSum(sd, 2000, 5000, 250, from, to) > 1e-9, 'sand: a hiss of grains after the thump');
  const n = Math.round(0.08 * R);
  check(bandSum(sd, 110, 230, 10, 0, n) < bandSum(th, 110, 230, 10, 0, n) * 0.5, 'sand: no hollow wooden body like the deck');
}
// carpet: duller than grass (less above 1.5 kHz)
{
  const c = baked.carpet, g = baked.grass;
  check(bandSum(c, 1500, 6000, 300, 0, c.length) < bandSum(g, 1500, 6000, 300, 0, g.length), 'carpet: duller than grass');
}
// the hum loops on a whole number of cycles; the event loops (machines, coins, gulls) are silent at the seam
{
  const d = baked.hum;
  check(Math.abs(d[0] - d[d.length - 1]) < 0.05 && band(d, 120) > band(d, 1000) * 100, 'hum: 60 Hz and its harmonics, seamless');
}
for (const k of ['chip0', 'chip1', 'chip2', 'chip3', 'coins', 'gulls']) {
  const d = baked[k];
  const edge = Math.max(Math.abs(d[0]), Math.abs(d[d.length - 1]), Math.abs(d[d.length - 2]));
  check(edge < 0.02, k + ': ' + (d.length / R).toFixed(1) + ' s loop, silent at the seam');
}
{
  const lens = new Set();
  for (let v = 0; v < _bake.chipVoices; v++) lens.add(baked['chip' + v].length);
  check(lens.size === _bake.chipVoices, 'the machines have different loop lengths (they drift)');
  // far off: little above 4 kHz
  const d = baked.chip0;
  check(bandSum(d, 4000, 8000, 250, 0, d.length) < bandSum(d, 200, 1200, 50, 0, d.length) * 0.05, 'machines: dulled, as from across the room');
}
// the surf and the breeze: seamless noise loops; the surf rises and falls with the waves
for (const k of ['surf', 'wind']) {
  const d = baked[k];
  let step = 0;
  for (let i = 1; i < d.length; i++) step += Math.abs(d[i] - d[i - 1]);
  step /= d.length;
  const jump = Math.abs(d[0] - d[d.length - 1]);
  check(jump < step * 8 + 0.02, 'noise loop ' + k + ': seam jump ' + jump.toFixed(3) + ' against a mean step ' + step.toFixed(3));
}
{
  const d = baked.surf;
  const P = _bake.surfPeriod;
  check(Math.abs(d.length / R - 2 * P) < 0.01, 'surf: two waves a loop (' + (d.length / R).toFixed(2) + ' s, the beach draws one every ' + P + ' s)');
  // loudness in 0.5 s windows: the loudest is well above the quietest (waves, not a steady hiss)
  const w = Math.round(0.5 * R);
  let lo = Infinity, hi = 0;
  for (let i = 0; i + w <= d.length; i += w) { const r = stats(d.subarray(i, i + w)).rms; lo = Math.min(lo, r); hi = Math.max(hi, r); }
  check(hi > lo * 2.5, 'surf: the waves rise and fall (' + (hi / lo).toFixed(1) + 'x between the loudest and quietest half second)');
}
{
  const d = baked.gulls;
  check(bandSum(d, 800, 2500, 100, 0, d.length) > bandSum(d, 5000, 9000, 250, 0, d.length) * 20, 'gulls: cries in 0.8 to 2.5 kHz, dulled by distance');
}

// the night air is much quieter-sounding (darker) than the slide hiss
{
  const a = bandSum(baked.air, 2000, 6000, 400, 0, baked.air.length);
  const s = bandSum(baked.slide, 2000, 6000, 400, 0, baked.slide.length);
  check(a < s * 0.2, 'night air is darker than the slide hiss');
}

console.log(failures ? failures + ' failure(s)' : 'all ok');
process.exit(failures ? 1 : 0);
