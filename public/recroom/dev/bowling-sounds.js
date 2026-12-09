// The owner's page for the bowling sounds: every sound, whole moments played as the game would,
// an Old / New switch, and an offline "Render and measure" that checks the shapes with numbers.
import { createAudio } from '../audio.js';
import { createBowlingSounds as createNew } from '../games/bowling/sounds.js';
import { createBowlingSounds as createOld } from './bowling-sounds-old.js';
import { cyclePlan, returnPlan } from '../games/bowling/cycle.js';

const $ = (id) => document.getElementById(id);
const audio = createAudio();

// The page's own volume: a gain between the sounds and the shell's master.
let vol = null;
let volCtx = null;
const pageAudio = {
  get output() {
    const o = audio.output;
    if (!o) return null;
    if (volCtx !== o.ctx) {
      vol = o.ctx.createGain();
      vol.gain.value = Number($('vol').value);
      vol.connect(o.out);
      volCtx = o.ctx;
    }
    return { ctx: o.ctx, out: vol };
  },
};
const engines = { new: createNew(pageAudio), old: createOld(pageAudio) };
let which = 'new';
const S = () => engines[which];

const status = $('status');
function refresh(extra) {
  const run = audio.output !== null;
  status.textContent = 'Audio: ' + (run ? 'running' : 'not running (' + audio.state + ')') + '. Sounds: ' + which.toUpperCase() + (extra ? '. ' + extra : '');
}
function press(fn) {
  return () => {
    audio.unlock();
    fn();
    setTimeout(refresh, 100);
  };
}
function call(name, ...args) {
  const e = S();
  if (typeof e[name] === 'function') e[name](...args);
  else refresh('(' + name + ' does not exist in the ' + which + ' sounds)');
}
function add(parent, label, fn) {
  const b = document.createElement('button');
  b.textContent = label;
  b.addEventListener('pointerdown', press(fn));
  (typeof parent === 'string' ? $(parent) : parent).append(b);
  return b;
}

// ---- the rolling voice, as the game drives it -------------------------------------------------------
const lvl = () => Number($('lvl').value);
const farAuto = () => $('farAuto').checked;
const farV = () => Number($('far').value);
const lbV = () => Number($('lb').value);
function rollOpts(far) {
  const o = { lb: lbV() };
  if (!farAuto()) o.far = far == null ? farV() : far;
  return o;
}
let toggled = false;
let held = false;
let rollTimer = 0;
function rollTick() {
  if (toggled || held) S().rolling(lvl(), rollOpts());
  else {
    clearInterval(rollTimer);
    rollTimer = 0;
  }
}
function wakeRoll() {
  if (!rollTimer) rollTimer = setInterval(rollTick, 16);
}
$('lvl').addEventListener('input', () => ($('lvlOut').textContent = lvl().toFixed(2)));
$('far').addEventListener('input', () => ($('farOut').textContent = farV().toFixed(2)));
$('hold').addEventListener('pointerdown', press(() => { held = true; wakeRoll(); }));
for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) $('hold').addEventListener(ev, () => { held = false; });
$('toggle').addEventListener('pointerdown', press(() => {
  toggled = !toggled;
  $('toggle').classList.toggle('on', toggled);
  wakeRoll();
}));
$('vol').addEventListener('input', () => {
  $('volOut').textContent = Number($('vol').value).toFixed(2);
  if (vol) vol.gain.value = Number($('vol').value);
});
for (const b of document.querySelectorAll('[data-engine]')) {
  b.addEventListener('pointerdown', () => {
    stopAll();
    which = b.dataset.engine;
    document.querySelectorAll('[data-engine]').forEach((x) => x.classList.toggle('on', x === b));
    refresh();
  });
}

// ---- single sounds ----------------------------------------------------------------------------------------
const LV = [['soft', 0.25], ['medium', 0.6], ['hard', 1]];
for (const [n, v] of LV) add('lane', 'Release ' + n, () => call('release', v));
for (const [n, v] of LV) add('pins', 'Hit ' + n, () => call('hit', v));
for (const [n, v] of LV) add('pins', 'Clack ' + n, () => call('clack', v));
add('pins', 'Clack run: 8 over 400 ms', () => { for (let i = 0; i < 8; i++) later(i * 50 + Math.random() * 20, () => call('clack', 0.4 + Math.random() * 0.5)); });
add('pins', 'Clack flood: 15 in 200 ms', () => { for (let i = 0; i < 15; i++) later(i * 13 + Math.random() * 6, () => call('clack', 0.5 + Math.random() * 0.5)); });
for (const [n, v] of LV) add('pins', 'Wall ' + n, () => call('wall', v));
add('pins', 'Fall', () => call('fall'));
add('pins', 'Fall x5', () => { for (let i = 0; i < 5; i++) later(i * 140 + Math.random() * 40, () => call('fall')); });
for (const [n, v] of LV) add('pins', 'Pit ' + n, () => call('pit', v));
add('lane', 'Gutter', () => call('gutter'));
add('lane', 'Roll 2 s (speed 0.8, far 0 to 1)', () => rollRun(2000, 0.8, 0.8));
add('lane', 'Roll 3 s slowing (0.6 to 0.2)', () => rollRun(3000, 0.6, 0.2));
add('return', 'returnBall', () => call('returnBall', returnPlan()));
for (const [n, v] of LV) add('return', 'Rack knock ' + n, () => call('rackKnock', v));
for (const lb of [8, 12, 14, 16]) add('return', 'Take ' + lb + ' lb', () => call('take', lb));
add('return', 'Put', () => call('put'));
add('return', 'Pick', () => call('pick'));
add('machine', "cycle('spare')", () => call('cycle', cyclePlan('spare')));
add('machine', "cycle('rack')", () => call('cycle', cyclePlan('rack')));
add('machine', 'Foul buzzer', () => call('buzzer'));
add('match', 'win', () => call('win'));
add('match', 'lose', () => call('lose'));
const KINDS = ['strike', 'double', 'turkey', 'spare', 'gutter', 'foul', 'split'];
for (const k of KINDS) {
  const tr = document.createElement('tr');
  const th = document.createElement('th');
  th.textContent = k;
  tr.append(th);
  for (const look of [0, 1, 2]) {
    const td = document.createElement('td');
    add(td, 'look ' + look, () => call('call', k, look));
    tr.append(td);
  }
  $('calls').append(tr);
}
add('callsrow', 'Selected look: play a strike', () => call('call', 'strike', Number($('look').value)));

// ---- timed helpers (everything cancellable by Stop) ----------------------------------------------------
const timers = new Set();
function later(ms, fn) {
  const id = setTimeout(() => {
    timers.delete(id);
    fn();
  }, ms);
  timers.add(id);
}
let runTimers = new Set();
function rollRun(ms, l0, l1, far0 = 0, far1 = 1) {
  const t0 = performance.now();
  const id = setInterval(() => {
    const u = (performance.now() - t0) / ms;
    if (u >= 1) {
      S().rolling(0);
      clearInterval(id);
      runTimers.delete(id);
      return;
    }
    S().rolling(l0 + (l1 - l0) * u, farAuto() ? { lb: lbV() } : { lb: lbV(), far: far0 + (far1 - far0) * u });
  }, 16);
  runTimers.add(id);
}
function stopAll() {
  toggled = false;
  held = false;
  $('toggle').classList.remove('on');
  for (const id of timers) clearTimeout(id);
  timers.clear();
  for (const id of runTimers) clearInterval(id);
  runTimers.clear();
  for (const e of Object.values(engines)) e.quiet();
}
$('stop').addEventListener('pointerdown', press(stopAll));

// ---- whole moments, as data so the offline measure can replay them ----------------------------------------------
// A step: { t (ms), fn, args } or { roll: [t0, t1, level0, level1, far0, far1] }.
const rnd = (a, b) => a + Math.random() * (b - a);
function strikeSteps(t0 = 0, travel = 1800) {
  const s = [];
  const at = (t, fn, ...args) => s.push({ t: t0 + t, fn, args });
  at(0, 'release', 0.75);
  s.push({ roll: [t0 + 120, t0 + travel, 0.82, 0.74, 0, 1] });
  const h = travel;
  at(h, 'hit', 0.95);
  for (let i = 0; i < 14; i++) at(h + 20 + i * 14 + rnd(0, 8), 'clack', rnd(0.35, 0.9));
  at(h + 90, 'wall', 0.55);
  at(h + 180, 'wall', 0.4);
  for (let i = 0; i < 7; i++) at(h + 220 + i * 120 + rnd(0, 50), 'fall');
  at(h + 520, 'pit', 0.7);
  at(h + 700, 'returnBall', returnPlan());
  at(h + 1000, 'call', 'strike', 0);
  at(h + 1700, 'cycle', cyclePlan('rack'));
  return s;
}
function spareSteps() {
  const s = [];
  const at = (t, fn, ...args) => s.push({ t, fn, args });
  at(0, 'release', 0.6);
  s.push({ roll: [120, 1700, 0.7, 0.62, 0, 1] });
  at(1700, 'hit', 0.7);
  for (let i = 0; i < 5; i++) at(1730 + i * 40 + rnd(0, 20), 'clack', rnd(0.3, 0.7));
  at(1850, 'wall', 0.4);
  for (let i = 0; i < 3; i++) at(1950 + i * 150, 'fall');
  at(2200, 'pit', 0.55);
  at(2400, 'returnBall', returnPlan());
  at(2800, 'cycle', cyclePlan('spare'));
  at(6700, 'take', 12);
  at(7500, 'put');
  at(8100, 'release', 0.5);
  s.push({ roll: [8220, 9700, 0.62, 0.56, 0, 1] });
  at(9700, 'hit', 0.45);
  for (let i = 0; i < 3; i++) at(9730 + i * 50, 'clack', rnd(0.3, 0.6));
  for (let i = 0; i < 2; i++) at(9850 + i * 130, 'fall');
  at(10100, 'pit', 0.5);
  at(10800, 'call', 'spare', 0);
  return s;
}
function gutterSteps() {
  const s = [];
  const at = (t, fn, ...args) => s.push({ t, fn, args });
  at(0, 'release', 0.55);
  s.push({ roll: [100, 500, 0.7, 0.7, 0, 0.3] });
  at(520, 'gutter');
  at(1700, 'pit', 0.3);
  at(1950, 'returnBall', returnPlan());
  at(2100, 'call', 'gutter', 0);
  return s;
}
function takePutSteps() {
  const s = [];
  const at = (t, fn, ...args) => s.push({ t, fn, args });
  at(0, 'take', 14);
  at(1200, 'put');
  at(2400, 'take', 8);
  at(3600, 'put');
  at(4800, 'take', 16);
  at(6000, 'put');
  at(7000, 'pick');
  at(7300, 'rackKnock', 0.5);
  return s;
}
const MOMENTS = {
  strike: ['A strike', strikeSteps],
  spare: ['A spare leave (ball one, the pinsetter, take, put, ball two)', spareSteps],
  gutter: ['A gutter ball', gutterSteps],
  takeput: ['Take a ball and put it back', takePutSteps],
};
function playSteps(steps, engine) {
  const E = engine || S();
  const t0 = performance.now();
  for (const st of steps) {
    if (st.roll) {
      const [a, b, l0, l1, f0, f1] = st.roll;
      later(a, () => {
        const id = setInterval(() => {
          const u = (performance.now() - t0 - a) / (b - a);
          if (u >= 1) {
            E.rolling(0);
            clearInterval(id);
            runTimers.delete(id);
            return;
          }
          E.rolling(l0 + (l1 - l0) * u, farAuto() ? { lb: lbV() } : { lb: lbV(), far: f0 + (f1 - f0) * u });
        }, 16);
        runTimers.add(id);
      });
    } else {
      later(st.t, () => {
        const a = st.fn === 'call' ? [st.args[0], Number($('look').value)] : st.args;
        if (typeof E[st.fn] === 'function') E[st.fn](...a);
      });
    }
  }
}
for (const [key, [label, build]] of Object.entries(MOMENTS)) add('moments', label, () => playSteps(build()));
add('moments', 'Strike, three in a row (overlap stress)', () => {
  for (let i = 0; i < 3; i++) playSteps(strikeSteps(i * 3200, 1500));
});

// ================================================================================================
// Offline: render each sound into an OfflineAudioContext and measure it.
// ================================================================================================
const RATE = 44100;

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}
// Magnitude spectrum of x[from, from+n) (Hann window), zero padded to a power of two.
function spectrum(x, from, n, pad) {
  const N = pad || 1 << Math.ceil(Math.log2(Math.max(8, n)));
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let i = 0; i < n && from + i < x.length; i++) re[i] = x[from + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / Math.max(1, n - 1)));
  fft(re, im);
  const mag = new Float64Array(N / 2);
  for (let i = 0; i < N / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
  return { mag, df: RATE / N };
}
function centroid(sp, lo, hi) {
  let a = 0;
  let b = 0;
  for (let i = Math.ceil(lo / sp.df); i < Math.min(sp.mag.length, hi / sp.df); i++) {
    a += i * sp.df * sp.mag[i];
    b += sp.mag[i];
  }
  return b > 0 ? a / b : 0;
}
function peakFreq(sp, lo, hi) {
  let best = 0;
  let bf = 0;
  for (let i = Math.ceil(lo / sp.df); i < Math.min(sp.mag.length, hi / sp.df); i++) if (sp.mag[i] > best) { best = sp.mag[i]; bf = i * sp.df; }
  return bf;
}
const BANDS = [[20, 150], [150, 500], [500, 1500], [1500, 4000], [4000, 12000]];
function bandShares(sp) {
  const e = BANDS.map(([lo, hi]) => {
    let s = 0;
    for (let i = Math.ceil(lo / sp.df); i < Math.min(sp.mag.length, hi / sp.df); i++) s += sp.mag[i] * sp.mag[i];
    return s;
  });
  const tot = e.reduce((a, b) => a + b, 0) || 1;
  return e.map((v) => Math.round((100 * v) / tot));
}

function harness(dur, dry, noComp) {
  const oc = new OfflineAudioContext(2, Math.ceil(RATE * dur), RATE);
  let now = 0;
  const master = oc.createGain();
  master.gain.value = 0.8;
  if (noComp) master.connect(oc.destination);
  else {
    const comp = oc.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 14;
    comp.ratio.value = 5;
    comp.attack.value = 0.004;
    comp.release.value = 0.2;
    master.connect(comp);
    comp.connect(oc.destination);
  }
  const ctx = new Proxy(oc, {
    get(t, k) {
      if (k === 'currentTime') return now;
      if (dry && k === 'createConvolver') return undefined;
      const v = t[k];
      return typeof v === 'function' ? v.bind(t) : v;
    },
    set(t, k, v) {
      t[k] = v;
      return true;
    },
  });
  return { oc, sounds: createNew({ output: { ctx, out: master } }), at: (s) => (now = s) };
}

async function render(dur, drive, opts) {
  const h = harness(dur, opts && opts.dry, opts && opts.noComp);
  drive(h.sounds, h.at);
  const buf = await h.oc.startRendering();
  const L = buf.getChannelData(0);
  const R = buf.getChannelData(1);
  const mono = new Float32Array(L.length);
  let peak = 0;
  for (let i = 0; i < L.length; i++) {
    mono[i] = 0.5 * (L[i] + R[i]);
    peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  }
  return { mono, peak, L, R };
}

function describe(r) {
  const x = r.mono;
  let pk = 0;
  let pi = 0;
  for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > pk) { pk = Math.abs(x[i]); pi = i; }
  let first = 0;
  while (first < x.length && Math.abs(x[first]) < 0.01 * pk) first++;
  let last = x.length - 1;
  while (last > first && Math.abs(x[last]) < 0.01 * pk) last--; // -40 dB
  let last50 = last;
  while (last50 > first && Math.abs(x[last50]) < 0.003 * pk) last50--; // -50 dB
  let ss = 0;
  for (let i = first; i <= last; i++) ss += x[i] * x[i];
  const rms = Math.sqrt(ss / Math.max(1, last - first + 1));
  const w = 2048;
  const cs = [];
  for (let k = 0; k < 6; k++) {
    const from = first + k * w;
    if (from + w > x.length) break;
    cs.push(Math.round(centroid(spectrum(x, from, w), 60, 9000)));
  }
  const early = spectrum(x, Math.max(0, first), Math.min(x.length - first, 16384), 16384);
  const whole = spectrum(x, 0, x.length, 1 << Math.ceil(Math.log2(Math.max(2048, x.length))));
  let dcA = 0;
  let dcB = 0;
  for (let i = 0; i < 441; i++) {
    dcA += x[i] || 0;
    dcB += x[x.length - 1 - i] || 0;
  }
  return {
    peak: +r.peak.toFixed(3),
    peakAtMs: Math.round((pi / RATE) * 1000),
    onsetMs: Math.round((first / RATE) * 1000),
    len40Ms: Math.round(((last - first) / RATE) * 1000),
    len50Ms: Math.round(((last50 - first) / RATE) * 1000),
    rmsDb: +(20 * Math.log10(rms + 1e-9)).toFixed(1),
    centroidsHz: cs,
    peakHz20_300: Math.round(peakFreq(early, 20, 300)),
    peakHz300_6k: Math.round(peakFreq(early, 300, 6000)),
    bandsPct: bandShares(whole), // 20-150, 150-500, 500-1.5k, 1.5-4k, 4k+
    firstSample: +Math.abs(x[0]).toExponential(1),
    lastSample: +Math.abs(x[x.length - 1]).toExponential(1),
    dcStart: +(dcA / 441).toExponential(1),
    dcEnd: +(dcB / 441).toExponential(1),
  };
}

function expand(steps, h) {
  // Run the steps in time order on an offline harness (rolling every 16 ms).
  const list = [];
  for (const st of steps) {
    if (st.roll) {
      const [a, b, l0, l1, f0, f1] = st.roll;
      for (let t = a; t < b; t += 16) {
        const u = (t - a) / (b - a);
        list.push({ t, fn: 'rolling', args: [l0 + (l1 - l0) * u, { lb: 14, far: f0 + (f1 - f0) * u }] });
      }
      list.push({ t: b, fn: 'rolling', args: [0] });
    } else list.push({ t: st.t, fn: st.fn, args: st.args[0] === 'strike' || st.fn !== 'call' ? st.args : st.args });
  }
  list.sort((p, q) => p.t - q.t);
  return list;
}
function driveSteps(steps) {
  return (s, at) => {
    for (const st of expand(steps)) {
      at(st.t / 1000);
      s[st.fn](...st.args);
    }
  };
}

const ONE = (fn, ...args) => (s, at) => {
  at(0);
  s[fn](...args);
};
const CASES = [
  ['release 0.25', 0.8, ONE('release', 0.25)],
  ['release 0.6', 0.8, ONE('release', 0.6)],
  ['release 1', 0.8, ONE('release', 1)],
  ['hit 0.5', 1.8, ONE('hit', 0.5)],
  ['hit 1', 1.8, ONE('hit', 1)],
  ['clack 0.5', 0.6, ONE('clack', 0.5)],
  ['clack 1', 0.6, ONE('clack', 1)],
  ['wall 0.7', 0.6, ONE('wall', 0.7)],
  ['fall', 0.8, ONE('fall')],
  ['pit 0.7', 1.2, ONE('pit', 0.7)],
  ['gutter', 2.2, ONE('gutter')],
  ['rackKnock 0.3', 0.9, ONE('rackKnock', 0.3)],
  ['rackKnock 0.8', 0.9, ONE('rackKnock', 0.8)],
  ['take 8', 1.4, ONE('take', 8)],
  ['take 16', 1.4, ONE('take', 16)],
  ['put', 0.7, ONE('put')],
  ['pick', 0.6, ONE('pick')],
  ['buzzer', 1.2, ONE('buzzer')],
  ['call strike look0', 2.6, ONE('call', 'strike', 0)],
  ['call strike look1', 2.6, ONE('call', 'strike', 1)],
  ['call strike look2', 2.6, ONE('call', 'strike', 2)],
  ['win', 2.6, ONE('win')],
  ['lose', 1.4, ONE('lose')],
  ['cycle rack', 5.0, ONE('cycle', cyclePlan('rack'))],
  ['cycle spare', 5.5, ONE('cycle', cyclePlan('spare'))],
  ['returnBall', 5.2, ONE('returnBall', returnPlan())],
];

// A rolling window: steady speed `level` at `far` for 3 s, measured over 1 s to 3 s.
function rollCase(level, far, lb) {
  return (s, at) => {
    for (let t = 0; t < 3000; t += 16) {
      at(t / 1000);
      s.rolling(level, { far, lb });
    }
    at(3);
    s.rolling(0);
  };
}
function rollStats(r) {
  const x = r.mono;
  const a = Math.round(1.0 * RATE);
  const b = Math.round(2.9 * RATE);
  let ss = 0;
  for (let i = a; i < b; i++) ss += x[i] * x[i];
  const rmsDb = 20 * Math.log10(Math.sqrt(ss / (b - a)) + 1e-9);
  const sp = spectrum(x, a, 16384 * 4, 16384 * 4);
  // the envelope in 10 ms blocks: depth and the flutter's main rate
  const blk = Math.round(0.01 * RATE);
  const env = [];
  for (let i = a; i + blk < b; i += blk) {
    let s = 0;
    for (let j = 0; j < blk; j++) s += x[i + j] * x[i + j];
    env.push(Math.sqrt(s / blk));
  }
  const mean = env.reduce((p, q) => p + q, 0) / env.length;
  const sd = Math.sqrt(env.reduce((p, q) => p + (q - mean) * (q - mean), 0) / env.length);
  const N = 512;
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let i = 0; i < Math.min(env.length, N); i++) re[i] = (env[i] - mean) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (Math.min(env.length, N) - 1)));
  fft(re, im);
  let best = 0;
  let bf = 0;
  for (let i = 1; i < N / 2; i++) {
    const f = (i * 100) / N;
    if (f >= 1 && f <= 12 && Math.hypot(re[i], im[i]) > best) { best = Math.hypot(re[i], im[i]); bf = f; }
  }
  return {
    rmsDb: +rmsDb.toFixed(1),
    centroidHz: Math.round(centroid(sp, 40, 6000)),
    peakHz: Math.round(peakFreq(sp, 40, 600)),
    bandsPct: bandShares(sp),
    flutterDepthPct: Math.round((100 * sd) / mean),
    flutterHz: +bf.toFixed(1),
  };
}

async function measureAll() {
  const out = { sounds: {}, rolling: {}, sequences: {} };
  for (const [name, dur, drive] of CASES) {
    const r = await render(dur, drive, { dry: true, noComp: true });
    out.sounds[name] = describe(r);
  }
  for (const [lv, far] of [[0.3, 0], [0.6, 0], [1, 0], [0.6, 1], [1, 1]]) {
    const r = await render(3.2, rollCase(lv, far, 14), { dry: false, noComp: true });
    out.rolling['L' + lv + ' far' + far] = rollStats(r);
    out.rolling['L' + lv + ' far' + far].edge = { first: +Math.abs(r.mono[0]).toExponential(1), last: +Math.abs(r.mono[r.mono.length - 1]).toExponential(1) };
  }
  for (const [lb] of [[8], [16]]) {
    const r = await render(3.2, rollCase(0.6, 0, lb), { dry: false, noComp: true });
    out.rolling['L0.6 lb' + lb] = rollStats(r);
  }
  const seqs = { strike: strikeSteps(), strikeTriple: [...strikeSteps(0, 1500), ...strikeSteps(3200, 1500), ...strikeSteps(6400, 1500)], spare: spareSteps(), gutter: gutterSteps(), takeput: takePutSteps() };
  for (const [name, steps] of Object.entries(seqs)) {
    const dur = Math.max(...steps.map((s) => (s.roll ? s.roll[1] : s.t))) / 1000 + 6.5;
    const raw = await render(dur, driveSteps(steps), { noComp: true });
    const fin = await render(dur, driveSteps(steps), {});
    let clipsRaw = 0;
    for (let i = 0; i < raw.L.length; i++) if (Math.abs(raw.L[i]) > 0.999 || Math.abs(raw.R[i]) > 0.999) clipsRaw++;
    let clipsFin = 0;
    for (let i = 0; i < fin.L.length; i++) if (Math.abs(fin.L[i]) > 0.999 || Math.abs(fin.R[i]) > 0.999) clipsFin++;
    out.sequences[name] = { seconds: +dur.toFixed(1), peakBeforeMasterCompressor: +raw.peak.toFixed(3), peakAfter: +fin.peak.toFixed(3), clippedSamplesBefore: clipsRaw, clippedSamplesAfter: clipsFin, first: +Math.abs(fin.mono[0]).toExponential(1), last: +Math.abs(fin.mono[fin.mono.length - 1]).toExponential(1) };
    if (name === 'strike') {
      const win = (a, b) => {
        let ss = 0;
        let pk = 0;
        const i0 = Math.round(a * RATE);
        const i1 = Math.round(b * RATE);
        for (let i = i0; i < i1; i++) { ss += fin.mono[i] * fin.mono[i]; pk = Math.max(pk, Math.abs(fin.mono[i])); }
        return { rmsDb: +(20 * Math.log10(Math.sqrt(ss / (i1 - i0)) + 1e-9)).toFixed(1), peak: +pk.toFixed(3) };
      };
      out.sequences[name].windows = { 'the roll 0.6-1.7 s': win(0.6, 1.7), 'the crash 1.8-2.4 s': win(1.8, 2.4), 'the crash tail 2.4-2.8 s': win(2.4, 2.8), 'the call 2.8-3.4 s': win(2.8, 3.4), 'cycle 3.5-5 s': win(3.5, 5), 'return+rack 4.4-6 s': win(5.2, 6.6) };
      out.sequences[name].shape = describe(fin);
    }
  }
  return out;
}
window.__measure = measureAll;
$('measure').addEventListener('pointerdown', async () => {
  $('measureOut').textContent = 'Rendering...';
  try {
    const r = await measureAll();
    window.__measureResult = r;
    $('measureOut').textContent = JSON.stringify(r, null, 1);
  } catch (e) {
    $('measureOut').textContent = 'Failed: ' + (e && e.stack ? e.stack : e);
  }
});
refresh();
