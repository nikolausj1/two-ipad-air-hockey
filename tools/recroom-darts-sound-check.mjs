// Headless check for the darts sound module.
// Run: node tools/recroom-darts-sound-check.mjs     (exit 1 on a failure)
//
// Every call runs against a fake AudioContext. A throw, a NaN, infinite or negative number handed
// to any AudioParam method (value, time, time constant), a start or stop in the past, or a started
// source with no stop fails the run. Also: every baked buffer is finite, within 1, zero at both
// ends and has the length and the spectrum of the thing it stands for; and say() (the caller's
// voice) against a fake speechSynthesis.
import { createDartsSounds, CALL_KINDS, _bake } from '../public/recroom/games/darts/sounds.js';
import { PULL_MS, INTRO_MS, CALL_MS } from '../public/recroom/games/darts/cycle.js';

let failures = 0;
function check(cond, msg) {
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}

// ---- a fake AudioContext that checks what it is given ----------------------------------------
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
      if (typeof time === 'number' && time < 0) problems.push(label + '.' + m + ' negative time ' + time);
      if (m === 'setTargetAtTime' && !(args[2] > 0)) problems.push(label + ' time constant ' + args[2]);
      if (ctxRef && typeof time === 'number' && time < ctxRef.currentTime - 1e-6) problems.push(label + '.' + m + ' in the past: ' + time + ' < ' + ctxRef.currentTime);
      if (m === 'exponentialRampToValueAtTime' && !(args[0] > 0)) problems.push(label + ' exponential ramp to ' + args[0]);
      if (m === 'setValueAtTime') value = args[0];
      return p;
    };
  }
  return p;
}

function makeCtx({ failOn = null, noExtras = false } = {}) {
  const ctx = {
    currentTime: 0,
    sampleRate: 22050,
    state: 'running',
    nodes: 0,
    allNodes: [],
    sources: [],
    destination: { connect() {}, disconnect() {} },
    createBuffer(ch, len, rate) {
      const chans = Array.from({ length: ch }, () => new Float32Array(len));
      if (!(len > 0)) problems.push('createBuffer length ' + len);
      return { numberOfChannels: ch, length: len, sampleRate: rate, getChannelData: (c) => chans[c] };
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
  function node(kind, extra) {
    if (failOn === kind) throw new Error('fake failure');
    ctx.nodes++;
    const n = { kind, disc: false, connect: () => n, disconnect: () => (n.disc = true), ...extra };
    ctx.allNodes.push(n);
    return n;
  }
  function source(kind, extra) {
    const n = node(kind, {
      started: false,
      ended: false,
      startT: null,
      stopT: null,
      onended: null,
      start(t, off) {
        for (const a of [t, off]) if (a !== undefined && (typeof a !== 'number' || !Number.isFinite(a) || a < 0)) problems.push(kind + '.start arg ' + a);
        if (t < ctx.currentTime - 1e-6) problems.push(kind + '.start in the past: ' + t);
        n.started = true;
        n.startT = t;
      },
      stop(t) {
        if (typeof t !== 'number' || !Number.isFinite(t) || t < 0) problems.push(kind + '.stop arg ' + t);
        if (t < ctx.currentTime - 1e-6) problems.push(kind + '.stop in the past: ' + t);
        n.stopT = t;
      },
      ...extra,
    });
    ctx.sources.push(n);
    return n;
  }
  ctx.createOscillator = () => source('osc', { type: 'sine', setPeriodicWave() {}, frequency: makeParam('osc.frequency', 440), detune: makeParam('osc.detune') });
  ctx.createBufferSource = () => source('buf', { buffer: null, loop: false, playbackRate: makeParam('buf.playbackRate', 1) });
  if (!noExtras) {
    ctx.createConvolver = () => node('convolver', { buffer: null, normalize: true });
    ctx.createWaveShaper = () => node('shaper', { curve: null, oversample: 'none' });
    ctx.createStereoPanner = () => node('panner', { pan: makeParam('panner.pan') });
    ctx.createPeriodicWave = (re, im) => {
      for (const a of [...re, ...im]) if (!Number.isFinite(a)) problems.push('periodic wave coefficient ' + a);
      return { kind: 'wave' };
    };
  }
  ctx.createGain = () => node('gain', { gain: makeParam('gain.gain', 1) });
  ctx.createBiquadFilter = () => node('filter', { type: 'lowpass', frequency: makeParam('filter.frequency', 350), Q: makeParam('filter.Q', 1), gain: makeParam('filter.gain') });
  ctxRef = ctx;
  return ctx;
}

const OUT = { connect() {}, disconnect() {} };
const audioWith = (ctx, enabled = true) => ({ output: ctx ? { ctx, out: OUT } : null, enabled });
const noProblems = (msg) => {
  check(problems.length === 0, msg + (problems.length ? ' (' + problems.slice(0, 4).join('; ') + ')' : ''));
  problems.length = 0;
};

// Every call, with sensible arguments.
const CALLS = [
  ['take', []],
  ['whoosh', [0.6]],
  ...[0, 1, 2].map((look) => ['thud', [0.7, look]]),
  ['wall', [0.5]],
  ['wire', []],
  ['floor', []],
  ...[0, 1, 2].map((look) => ['blip', [40, look]]),
  ['chalk', [900]],
  ['tick', [500]],
  ['pull', [3]],
  ['doors', []],
  ['coin', []],
  ['power', []],
  ...[0, 1, 2].flatMap((look) => CALL_KINDS.map((k) => ['call', [k, look]])),
  ['win', []],
  ['win', [1]],
  ['win', [2]],
  ['lose', []],
  ['lose', [1]],
  ['lose', [2]],
  ['say', ['one hundred and eighty']],
  ['quiet', []],
];
const NAMES = [...new Set(CALLS.map(([n]) => n))];
const SAYS = { say: true, quiet: true }; // the voice builds no nodes

check(typeof createDartsSounds === 'function', 'sounds.js exports createDartsSounds');
check(CALL_KINDS.length === 9 && ['win', 'tie', 'leg', 'bust', '180', 'ton', 'closed', 'bull', 'bounce'].every((k) => CALL_KINDS.includes(k)), 'the nine call kinds of the contract are all handled');

// ---- no audio: everything is a silent no-op ---------------------------------------------------
{
  let threw = false;
  const s = createDartsSounds(audioWith(null));
  check(NAMES.every((n) => typeof s[n] === 'function'), 'every call of section 10 exists (' + NAMES.length + ' names)');
  try {
    for (const [n, a] of CALLS) s[n](...a);
    const s2 = createDartsSounds(undefined);
    for (const [n, a] of CALLS) s2[n](...a);
    const s3 = createDartsSounds({});
    for (const [n, a] of CALLS) s3[n](...a);
  } catch {
    threw = true;
  }
  check(!threw, 'every call is a no-op without audio (output null, undefined audio, empty audio)');
}

// ---- with a fake context: every call builds sound, nothing is bad -------------------------------
{
  const ctx = makeCtx();
  const s = createDartsSounds(audioWith(ctx));
  let threw = null;
  const silent = [];
  let t = 1;
  for (const [n, a] of CALLS) {
    ctx.advance(t);
    t += 10;
    const before = ctx.nodes;
    try {
      s[n](...a);
    } catch (e) {
      threw = e;
    }
    // blip and tick are silent in every look (the Arcade digits count in silence); say and quiet build no nodes
    const quietBy = n === 'blip' || n === 'tick';
    const expectSilent = SAYS[n] || quietBy;
    if (ctx.nodes === before && !expectSilent) silent.push(n + '(' + a.join(',') + ')');
    if (ctx.nodes > before && quietBy) silent.push(n + '(' + a.join(',') + ') should be silent');
  }
  check(threw === null, 'every call works against a fake AudioContext without throwing');
  check(silent.length === 0, 'every sound builds nodes when audio runs (blip and tick build none: the digits count in silence)' + (silent.length ? ' (wrong: ' + silent.join(', ') + ')' : ''));
  noProblems('no NaN, infinite, negative or past-time value reached any AudioParam, start or stop');
  s.quiet();
  ctx.advance(t + 100);
  const ended = ctx.sources.filter((x) => x.ended);
  check(ended.length > 0 && ended.every((x) => x.disc), 'every finished source disconnects itself (' + ended.length + ' sources)');
  check(ctx.sources.every((x) => !x.started || x.stopT !== null), 'every started source has a stop time');
}

// ---- odd arguments ------------------------------------------------------------------------------
{
  const ctx = makeCtx();
  const s = createDartsSounds(audioWith(ctx));
  let threw = null;
  let t = 1;
  const junk = [[], [NaN], [null, undefined], ['x', Infinity], [-5, 'q'], [{}, []], [2, 99], [-Infinity, NaN], [1e9, 1e9]];
  try {
    for (const n of NAMES) {
      for (const a of junk) {
        ctx.advance((t += 5));
        s[n](...a);
      }
    }
    for (const k of [undefined, null, 5, 'nonsense', '180', 'ton']) {
      for (const l of [undefined, NaN, -1, 7, 1.4, 'x']) {
        ctx.advance((t += 5));
        s.call(k, l);
      }
    }
  } catch (e) {
    threw = e;
  }
  check(threw === null, 'odd arguments (NaN, undefined, strings, huge numbers, unknown kinds) never throw');
  noProblems('odd arguments never put a bad number on an AudioParam');
  s.quiet();
}

// ---- a context that throws never reaches the caller --------------------------------------------
{
  let threw = false;
  for (const failOn of ['osc', 'gain', 'filter', 'buf']) {
    const s = createDartsSounds(audioWith(makeCtx({ failOn })));
    try {
      for (const [n, a] of CALLS) s[n](...a);
      s.quiet();
    } catch {
      threw = true;
    }
  }
  problems.length = 0;
  check(!threw, 'a failing AudioContext never throws out of a call');
}

// ---- no convolver, limiter or panner: still plays dry -----------------------------------------------
{
  const c2 = makeCtx({ noExtras: true });
  const s2 = createDartsSounds(audioWith(c2));
  let threw = null;
  c2.advance(1);
  try {
    for (const [n, a] of CALLS) s2[n](...a);
    s2.quiet();
  } catch (e) {
    threw = e;
  }
  check(threw === null && c2.nodes > 20, 'without createConvolver, a limiter, a panner or periodic waves every sound still plays dry (' + c2.nodes + ' nodes)');
  noProblems('the dry fallback puts nothing bad on a param');
}

// ---- lengths: calls fit CALL_MS, the intro sounds fit INTRO_MS, the pull fits PULL_MS ---------------
function lengthOf(fn, args) {
  const ctx = makeCtx();
  const s = createDartsSounds(audioWith(ctx));
  ctx.advance(1);
  s[fn](...args);
  const stops = ctx.sources.map((x) => x.stopT).filter((x) => x !== null);
  const starts = ctx.sources.map((x) => x.startT).filter((x) => x !== null);
  return { end: stops.length ? Math.max(...stops) - 1 : 0, last: starts.length ? Math.max(...starts) - 1 : 0, n: ctx.sources.length };
}
{
  let worst = 0;
  let worstName = '';
  const sigs = new Set();
  for (const look of [0, 1, 2]) {
    for (const kind of CALL_KINDS) {
      const { end, n } = lengthOf('call', [kind, look]);
      if (end > worst) {
        worst = end;
        worstName = kind + '/' + look;
      }
      sigs.add(look + ':' + n + ':' + end.toFixed(2));
      if (!(end > 0.1)) check(false, 'call(' + kind + ', ' + look + ') makes sound');
    }
  }
  check(worst * 1000 <= CALL_MS + 100, 'every call() is over by CALL_MS (' + CALL_MS + ' ms; longest ' + worstName + ' ' + (worst * 1000).toFixed(0) + ' ms incl. the 30 ms safety tail)');
  check(sigs.size >= 25, 'the 27 calls are different in shape (' + sigs.size + ' distinct)');
  const d = lengthOf('doors', []);
  const c = lengthOf('coin', []);
  const p = lengthOf('power', []);
  check(d.end * 1000 < INTRO_MS && c.end * 1000 < INTRO_MS && p.end * 1000 < INTRO_MS, 'doors ' + (d.end * 1000).toFixed(0) + ', coin ' + (c.end * 1000).toFixed(0) + ', power ' + (p.end * 1000).toFixed(0) + ' ms: all inside INTRO_MS (' + INTRO_MS + ')');
  const pl = lengthOf('pull', [3]);
  check(pl.last * 1000 < PULL_MS && pl.n === 3 && pl.end * 1000 < PULL_MS + 400, 'pull(3): three pulls start inside PULL_MS (' + PULL_MS + '), the last at ' + (pl.last * 1000).toFixed(0) + ' ms (' + pl.n + ' sources)');
  const ch = lengthOf('chalk', [900]);
  check(ch.end * 1000 > 880 && ch.end * 1000 < 1100, 'chalk(900) lasts about 900 ms (' + (ch.end * 1000).toFixed(0) + ')');
  const tk = lengthOf('tick', [500]);
  check(tk.n === 0, 'tick(500) starts no source: the Arcade digits count in silence');
  problems.length = 0;
}

// ---- voice cap and gap: a flood of darts never piles up ----------------------------------------------
{
  const ctx = makeCtx();
  const s = createDartsSounds(audioWith(ctx));
  ctx.advance(1);
  for (let i = 0; i < 200; i++) {
    s.thud(0.5, 0);
    s.floor();
  }
  check(ctx.sources.length <= 60, 'a flood of 400 calls inside one instant starts few sources (' + ctx.sources.length + ')');
  noProblems('the flood puts nothing bad on a param');
  s.thud(0.5, 0);
  const n1 = ctx.sources.length;
  ctx.advance(1.5);
  s.thud(0.5, 0);
  check(ctx.sources.length > n1, 'a repeat after the gap plays again');
}

// ---- every baked buffer: finite, within 1, starts and ends at zero, the right length and place ----------
{
  const rate = 44100;
  const kits = { ..._bake.bakeHits(rate), ..._bake.bakeSoft(rate), ..._bake.bakeCrowd(rate) };
  const bad = [];
  let count = 0;
  const maxDur = { chalk: 0.15, clack: 0.1, clackEdge: 0.02, creak: 0.95, groan: 0.75, ooh: 0.65, cheer: 0.5 };
  for (const [name, variants] of Object.entries(kits)) {
    for (const e of variants) {
      count++;
      for (const d of e.ch) {
        let peak = 0;
        for (let i = 0; i < d.length; i++) {
          if (!Number.isFinite(d[i])) bad.push(name + ' non-finite');
          peak = Math.max(peak, Math.abs(d[i]));
        }
        if (peak > 1.0001) bad.push(name + ' peak ' + peak);
        if (Math.abs(d[0]) > 0.01) bad.push(name + ' starts at ' + d[0]);
        if (Math.abs(d[d.length - 1]) > 0.01) bad.push(name + ' ends at ' + d[d.length - 1]);
      }
      if (e.dur > (maxDur[name] || 0.35)) bad.push(name + ' is ' + e.dur.toFixed(2) + ' s');
    }
  }
  check(bad.length === 0, 'all ' + count + ' baked buffers are finite, within 1, zero at both ends and short enough' + (bad.length ? ' (' + bad.slice(0, 4).join('; ') + ')' : ''));

  // A rough spectrum by a direct DFT on a decimated copy of the first 120 ms is plenty: energy
  // share by band, and the time by which 90% of the energy has gone by.
  function bands(e, edges, secs = 0.15) {
    const d = e.ch[0];
    const n = Math.min(d.length, Math.round(secs * rate));
    const out = edges.slice(1).map(() => 0);
    let tot = 0;
    for (let f = 40; f < 12000; f += secs > 0.3 ? 80 : 40) {
      let re = 0;
      let im = 0;
      for (let i = 0; i < n; i++) {
        const a = (2 * Math.PI * f * i) / rate;
        re += d[i] * Math.cos(a);
        im -= d[i] * Math.sin(a);
      }
      const p = re * re + im * im;
      tot += p;
      for (let b = 0; b < out.length; b++) if (f >= edges[b] && f < edges[b + 1]) out[b] += p;
    }
    return out.map((x) => x / tot);
  }
  const t90 = (e) => {
    const d = e.ch[0];
    let E = 0;
    for (const x of d) E += x * x;
    let c = 0;
    for (let i = 0; i < d.length; i++) {
      c += d[i] * d[i];
      if (c >= 0.9 * E) return i / rate;
    }
    return d.length / rate;
  };
  const E = [0, 100, 400, 1000, 2500, 6000, 12000];
  // the steel point into sisal: body 100 to 400 Hz, gone in 60 ms; the bright layer a few kHz, 40 ms
  for (const e of kits.thudBody) {
    const b = bands(e, E);
    check(b[1] > 0.7 && e.dur < 0.08, 'thud body: ' + (b[1] * 100).toFixed(0) + '% of its energy at 100 to 400 Hz, ' + (e.dur * 1000).toFixed(0) + ' ms long');
  }
  for (const e of kits.thudBright) {
    const b = bands(e, E);
    check(b[4] + b[3] > 0.8 && e.dur > 0.03 && e.dur < 0.065, 'thud bright: ' + ((b[3] + b[4]) * 100).toFixed(0) + '% at 1 to 6 kHz, ' + (e.dur * 1000).toFixed(0) + ' ms (the ring of the barrel)');
  }
  // Look 1: a hard plastic tip into a hard plastic board. Limits so it cannot drift back to a
  // soft "tock" or a steel thump. Band edges here: under 200, 200 to 1500, 1500 to 6000, over 6000.
  {
    const PE = [0, 200, 1500, 6000, 22000];
    check(kits.clack.length === 4, 'four plastic landing variants, so three darts in a row differ');
    const sig = new Set();
    let sameSecond = 0;
    for (const e of kits.clack) {
      const d = e.ch[0];
      const b = bands(e, PE, 0.12);
      const L = e.dur * 1000;
      // centroid over the same DFT grid
      let tot = 0;
      let cen = 0;
      for (let f = 40; f < 12000; f += 40) {
        let re = 0;
        let im = 0;
        for (let i = 0; i < d.length; i++) {
          const a = (2 * Math.PI * f * i) / rate;
          re += d[i] * Math.cos(a);
          im -= d[i] * Math.sin(a);
        }
        const p = re * re + im * im;
        tot += p;
        cen += p * f;
      }
      cen /= tot;
      // time for the 1 ms rms to fall 30 dB below its peak
      const w = Math.round(rate * 0.001);
      const rms = [];
      for (let i = 0; i + w <= d.length; i += w) {
        let q = 0;
        for (let j = 0; j < w; j++) q += d[i + j] * d[i + j];
        rms.push(Math.sqrt(q / w));
      }
      const top = Math.max(...rms);
      let last = 0;
      rms.forEach((x, i) => {
        if (x > top * 0.0316) last = i + 1;
      });
      let dc = 0;
      let peak = 0;
      for (const x of d) {
        dc += x;
        peak = Math.max(peak, Math.abs(x));
      }
      dc /= d.length;
      sig.add(L.toFixed(0) + ':' + cen.toFixed(0));
      const ok = L >= 45 && L <= 95 && b[0] < 0.05 && b[1] > 0.5 && b[1] < 0.9 && b[2] > 0.1 && b[2] < 0.4 && b[3] < 0.12 && cen > 1000 && cen < 2200 && last <= 60 && Math.abs(dc) < 0.01 && peak <= 1.0001;
      check(ok, 'plastic clack: ' + L.toFixed(0) + ' ms, centroid ' + cen.toFixed(0) + ' Hz, bands ' + b.map((x) => (x * 100).toFixed(0)).join('/') + '%, -30 dB at ' + last + ' ms, dc ' + dc.toExponential(1));
      // a second tick 15 to 30 ms in: the high-frequency energy (first difference, 1 ms windows) must
      // jump again, to three times the window before, somewhere between 12 and 34 ms
      const hw = Math.round(0.001 * rate);
      const hf = (k) => {
        let q = 0;
        for (let j = 1; j < hw; j++) {
          const x = d[k * hw + j] - d[k * hw + j - 1];
          q += x * x;
        }
        return Math.sqrt(q / hw);
      };
      let bump = false;
      for (let k = 12; k < 34; k++) if (hf(k) > 3 * hf(k - 1) && hf(k) > 0.03) bump = true;
      if (bump) sameSecond++;
    }
    check(sig.size === 4, 'the four clacks differ in length and brightness');
    check(sameSecond >= 2 && sameSecond <= 3, 'some clacks (not all) carry a small second tick 15 to 30 ms later (' + sameSecond + ' of 4)');
    const edgeB = bands(kits.clackEdge[0], PE, 0.03);
    check(edgeB[2] + edgeB[3] > 0.9 && kits.clackEdge.every((e) => e.dur < 0.02), 'the hard-throw edge is a click over 1.5 kHz, under 20 ms');
    // old soft sounds are gone from look 1
    check(!('tock' in kits) && !('tick' in kits), 'the soft "tock" and the counter "tick" are no longer baked');
    // Pub and Cosmic: the steel-into-sisal kits are exactly what they were (checksum of the baked samples)
    for (const [name, want] of [['thudBody', -496755457], ['thudBright', 22979070]]) {
      let h = 0;
      for (const e of kits[name]) for (const x of e.ch[0]) h = (h * 31 + Math.round(x * 1e4)) | 0;
      check(h === want, name + ' (Pub and Cosmic landing) is unchanged (checksum ' + h + ')');
    }
  }
  const wireB = bands(kits.wire[0], E);
  check(wireB[3] + wireB[4] + wireB[5] > 0.9, 'wire is bright: ' + ((wireB[3] + wireB[4] + wireB[5]) * 100).toFixed(0) + '% over 1 kHz, ' + (kits.wire[0].dur * 1000).toFixed(0) + ' ms');
  check(kits.wire.every((e) => e.dur < 0.2), 'a wire tink is under 200 ms');
  check(kits.floor.every((e) => e.dur > 0.2 && e.dur < 0.34), 'a dart on the floor rattles for 200 to 340 ms (' + kits.floor.map((e) => (e.dur * 1000).toFixed(0)).join(', ') + ' ms)');
  check(kits.chalk.every((e) => e.dur > 0.05 && e.dur < 0.15), 'a chalk stroke is 50 to 150 ms');
  const cb = bands(kits.chalk[1], E);
  check(cb[4] + cb[3] > 0.75, 'chalk is a scrape at 1 to 6 kHz, not a rumble (' + ((cb[3] + cb[4]) * 100).toFixed(0) + '%)');
  check(t90(kits.thudBody[0]) < 0.03, 'the thud body has given 90% of its energy within 30 ms (' + (t90(kits.thudBody[0]) * 1000).toFixed(0) + ' ms)');
  const gb = bands(kits.groan[0], E, 0.7);
  check(gb[1] + gb[2] > 0.75, 'the groan is low: ' + ((gb[1] + gb[2]) * 100).toFixed(0) + '% under 1 kHz');
}

// ---- the room: one convolver, built once -------------------------------------------------------
{
  const ctx = makeCtx();
  const s = createDartsSounds(audioWith(ctx));
  ctx.advance(1);
  s.thud(0.8, 0);
  ctx.advance(1.5);
  s.wire();
  const convs = ctx.allNodes.filter((n) => n.kind === 'convolver');
  check(convs.length === 1 && convs[0].buffer && convs[0].buffer.numberOfChannels === 2, 'one convolver with a stereo impulse response, built once');
  const shaper = ctx.allNodes.find((n) => n.kind === 'shaper');
  let top = 0;
  for (const v of shaper ? shaper.curve : []) top = Math.max(top, Math.abs(v));
  check(!!shaper && top <= 0.99, 'the bus has a soft limiter that never passes ' + top.toFixed(2));
  s.quiet();
  ctx.advance(2);
  check(ctx.allNodes.filter((n) => n.kind === 'convolver').length === 2, 'quiet() swaps the convolver (cuts the tail) once');
  const before = ctx.nodes;
  ctx.advance(3);
  s.thud(0.6, 1);
  check(ctx.nodes > before, 'sounds work again after quiet()');
  // a new context (the shell rebuilt it) starts from scratch
  const c2 = makeCtx();
  const au = { output: { ctx, out: OUT }, enabled: true };
  const s2 = createDartsSounds(au);
  ctx.advance(10);
  s2.thud(0.5, 0);
  au.output = { ctx: c2, out: OUT };
  c2.advance(1);
  const n0 = c2.nodes;
  s2.thud(0.5, 0);
  check(c2.nodes > n0, 'a rebuilt AudioContext is picked up');
  noProblems('quiet and a rebuilt context put nothing bad on a param');
}

// manual timers, so delays and ticks can be stepped
const realTimers = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
let timerQ = [];
let timerId = 0;
function fakeTimers() {
  timerQ = [];
  globalThis.setTimeout = (fn, ms) => {
    const t = { id: ++timerId, fn, ms: ms || 0 };
    timerQ.push(t);
    return t.id;
  };
  globalThis.clearTimeout = (id) => {
    timerQ = timerQ.filter((t) => t.id !== id);
  };
}
function realTimersBack() {
  globalThis.setTimeout = realTimers.setTimeout;
  globalThis.clearTimeout = realTimers.clearTimeout;
}
// run the timers queued right now (not the ones they queue): one "tick"
function tick() {
  const q = timerQ;
  timerQ = [];
  for (const t of q) t.fn();
  return q.length;
}

// ---- say: the caller's voice ----------------------------------------------------------------------
{
  const g = globalThis;
  const keep = { ss: Object.getOwnPropertyDescriptor(g, 'speechSynthesis'), U: Object.getOwnPropertyDescriptor(g, 'SpeechSynthesisUtterance') };
  const setG = (k, v) => Object.defineProperty(g, k, { value: v, configurable: true, writable: true });
  const delG = (k) => delete g[k];

  // no speechSynthesis at all
  delG('speechSynthesis');
  delG('SpeechSynthesisUtterance');
  const ctx = makeCtx();
  let threw = false;
  const s = createDartsSounds(audioWith(ctx));
  try {
    s.say('bust');
    s.quiet();
  } catch {
    threw = true;
  }
  check(!threw, 'say() and quiet() with no speechSynthesis do nothing and do not throw');

  // a fake speechSynthesis
  const log = [];
  let voices = [];
  class Utt {
    constructor(text) {
      this.text = text;
    }
  }
  const ss = {
    speaking: false,
    getVoices: () => voices,
    speak(u) {
      log.push(['speak', u]);
      this.speaking = true;
    },
    cancel() {
      log.push(['cancel']);
      this.speaking = false;
    },
  };
  setG('speechSynthesis', ss);
  setG('SpeechSynthesisUtterance', Utt);
  const au = { output: { ctx, out: OUT }, enabled: true };
  const s2 = createDartsSounds(au);
  fakeTimers();

  s2.say('one hundred and eighty');
  const speaks = log.filter((x) => x[0] === 'speak');
  check(speaks.length === 1 && speaks[0][1].text === 'one hundred and eighty', 'say() speaks once with the text');
  const u = speaks[0] && speaks[0][1];
  check(!!u && Math.abs(u.rate - 0.9) < 0.11 && Math.abs(u.pitch - 0.8) < 0.11 && u.lang === 'en-GB', 'rate about 0.9, pitch about 0.8, lang en-GB (' + (u && u.rate) + ', ' + (u && u.pitch) + ', ' + (u && u.lang) + ')');
  check(log.map((x) => x[0]).join() === 'speak', 'say() when idle does not call cancel()');
  check(typeof u.onend === 'function' && typeof u.onerror === 'function', 'the utterance has onend/onerror handlers (kept referenced until then)');
  log.length = 0;
  s2.say('bust');
  check(log.map((x) => x[0]).join() === 'cancel', 'a second say() while speaking cancels and waits (' + log.map((x) => x[0]).join() + ')');
  check(timerQ.length === 1 && timerQ[0].ms >= 50 && timerQ[0].ms <= 150, 'the new phrase waits about 80 ms in one timer');
  s2.say('treble twenty');
  ss.speaking = false;
  s2.say('game shot');
  check(timerQ.length === 1, 'several phrases inside the delay leave one timer');
  tick();
  const spoken = log.filter((x) => x[0] === 'speak');
  check(spoken.length === 1 && spoken[0][1].text === 'game shot', 'the newest phrase wins after the delay (' + spoken.map((x) => x[1].text).join('|') + ')');
  // idle again after the utterance ends: no cancel
  ss.speaking = false;
  spoken[0][1].onend();
  log.length = 0;
  s2.say('bust');
  check(log.map((x) => x[0]).join() === 'speak', 'after onend, say() is immediate again with no cancel');
  // quiet() clears a pending phrase
  s2.say('late phrase');
  s2.quiet();
  log.length = 0;
  tick();
  check(timerQ.length === 0 && log.length === 0, 'quiet() clears the pending phrase: nothing speaks later');
  ss.speaking = false;

  // an en-GB voice is chosen when it is there, asked again on each call (voices load late)
  log.length = 0;
  voices = [{ name: 'A', lang: 'en-US' }, { name: 'B', lang: 'fr-FR' }];
  ss.speaking = false;
  s2.say('game shot');
  check(log.find((x) => x[0] === 'speak')[1].voice === undefined, 'no en-GB voice: none is set (the device default speaks)');
  log.length = 0;
  voices = [{ name: 'A', lang: 'en-US' }, { name: 'Daniel', lang: 'en-GB' }, { name: 'Z', lang: 'en_GB', localService: true }];
  ss.speaking = false;
  s2.say('game shot');
  const chosen = log.find((x) => x[0] === 'speak')[1].voice;
  check(chosen && /^en[-_]GB$/.test(chosen.lang), 'an en-GB voice is picked once voices have loaded (' + (chosen && chosen.name) + ')');

  // sound off, and before unlock
  log.length = 0;
  ss.speaking = true;
  au.enabled = false;
  s2.say('nope');
  check(!log.some((x) => x[0] === 'speak'), 'say() is silent when audio.enabled === false');
  check(log.some((x) => x[0] === 'cancel'), 'say() with sound off stops a phrase still speaking');
  ss.speaking = false;
  au.enabled = true;
  log.length = 0;
  au.output = null;
  s2.say('nope');
  check(log.length === 0, 'say() is silent before audio.output exists');
  au.output = { ctx, out: OUT };

  // junk text
  log.length = 0;
  for (const x of [undefined, null, '', '   ', {}, NaN]) s2.say(x);
  check(log.length === 0, 'say() with no text speaks nothing');

  // quiet() cancels the voice
  log.length = 0;
  s2.quiet();
  check(log.some((x) => x[0] === 'cancel'), 'quiet() cancels the speech');
  au.output = null;
  log.length = 0;
  s2.quiet();
  check(log.some((x) => x[0] === 'cancel'), 'quiet() cancels the speech even before audio is unlocked');

  // a speechSynthesis that throws
  ss.speak = () => {
    throw new Error('no');
  };
  au.output = { ctx, out: OUT };
  let t2 = false;
  try {
    s2.say('x');
  } catch {
    t2 = true;
  }
  check(!t2, 'a throwing speechSynthesis never reaches the caller');

  realTimersBack();
  noProblems('say() puts nothing on an AudioParam (so far)');

  // ---- prime(): the silent first utterance, from a gesture
  {
    const plog = [];
    const pss = { speaking: false, pending: false, getVoices: () => [], speak(u) { plog.push(['speak', u]); }, cancel() { plog.push(['cancel']); } };
    setG('speechSynthesis', pss);
    const pau = { output: null, enabled: true };
    fakeTimers();
    const ps = createDartsSounds(pau);
    check(typeof ps.prime === 'function' && typeof ps.warm === 'function', 'prime() and warm() exist');
    pau.enabled = false;
    for (let i = 0; i < 20; i++) ps.prime();
    check(plog.length === 0, 'prime() does nothing with sound off');
    pau.enabled = true;
    for (let i = 0; i < 300; i++) ps.prime();
    const sp1 = plog.filter((x) => x[0] === 'speak');
    check(sp1.length === 1 && sp1[0][1].text === '' && sp1[0][1].volume === 0, 'prime() speaks one silent utterance (empty text, volume 0) across 300 calls');
    // refused: onerror clears it, the next gesture tries again, and only once
    sp1[0][1].onerror({ error: 'not-allowed' });
    for (let i = 0; i < 50; i++) ps.prime();
    const sp2 = plog.filter((x) => x[0] === 'speak');
    check(sp2.length === 2, 'after an onerror the next prime() tries again, once (' + sp2.length + ')');
    // started: primed for good
    sp2[1][1].onstart();
    sp2[1][1].onerror({ error: 'x' });
    for (let i = 0; i < 50; i++) ps.prime();
    check(plog.filter((x) => x[0] === 'speak').length === 2, 'after onstart/onend prime() never speaks again');

    // never while a real phrase is speaking or pending; stays unprimed so a later gesture primes
    plog.length = 0;
    const pau2 = { output: { ctx: makeCtx(), out: OUT }, enabled: true };
    const ps2 = createDartsSounds(pau2);
    pss.speaking = true;
    ps2.prime();
    check(plog.length === 0, 'prime() does not speak while something is speaking');
    pss.speaking = false;
    pss.pending = true;
    ps2.prime();
    check(plog.length === 0, 'prime() does not speak while something is pending');
    pss.pending = false;
    ps2.say('bust');
    ps2.prime();
    check(plog.filter((x) => x[0] === 'speak').length === 1 && !plog.some((x) => x[0] === 'cancel'), 'prime() leaves a phrase just said alone');
    // a real phrase that started counts as primed
    plog.find((x) => x[0] === 'speak')[1].onstart();
    pss.speaking = false;
    plog.length = 0;
    for (let i = 0; i < 10; i++) ps2.prime();
    check(plog.length === 0, 'a real phrase that started counts as primed');
    // pending delayed phrase blocks prime
    const ps3 = createDartsSounds({ output: { ctx: makeCtx(), out: OUT }, enabled: true });
    pss.speaking = true;
    ps3.say('a');
    ps3.say('b');
    pss.speaking = false;
    plog.length = 0;
    ps3.prime();
    check(plog.length === 0, 'prime() waits while a phrase is waiting out the cancel delay');
    // a throwing synth never reaches the caller
    pss.speak = () => { throw new Error('no'); };
    let pt = false;
    try { createDartsSounds(pau).prime(); } catch { pt = true; }
    check(!pt, 'prime() never throws');
    realTimersBack();
  }

  // put the globals back
  delG('speechSynthesis');
  delG('SpeechSynthesisUtterance');
  if (keep.ss) Object.defineProperty(g, 'speechSynthesis', keep.ss);
  if (keep.U) Object.defineProperty(g, 'SpeechSynthesisUtterance', keep.U);
  noProblems('say() puts nothing on an AudioParam');
}

// ---- warm(): bake everything ahead, one group per tick -------------------------------------------------
{
  fakeTimers();
  const wctx = makeCtx();
  const wau = { output: null, enabled: true };
  const ws = createDartsSounds(wau);
  ws.warm();
  check(timerQ.length === 0 && wctx.nodes === 0, 'warm() before unlock does nothing');
  wau.output = { ctx: wctx, out: OUT };
  const n0 = wctx.nodes;
  ws.warm();
  ws.warm();
  check(timerQ.length === 1, 'warm() schedules one timer however often it is called');
  const counts = [];
  let ticks = 0;
  while (timerQ.length && ticks < 20) {
    tick();
    ticks++;
    counts.push(wctx.nodes);
  }
  check(ticks >= 4, 'warm() spreads its work over several ticks (' + ticks + ')');
  check(wctx.allNodes.some((n) => n.kind === 'convolver'), 'warm() builds the bus and the reverb');
  const nAfter = wctx.nodes;
  ws.warm();
  ws.warm();
  check(timerQ.length === 0 && wctx.nodes === nAfter, 'warm() is idempotent once done (no timer, no node)');
  // the groups are baked: first use of each sound takes no new bake (kit cache hit): count bakes via timing is
  // unreliable, so check through a fresh sounds object at the same rate, which must find the kits cached.
  const t0 = process.hrtime.bigint();
  const ws2 = createDartsSounds({ output: { ctx: makeCtx(), out: OUT }, enabled: true });
  wctx.advance(1);
  ws2.thud(0.5, 0);
  ws2.whoosh(0.5);
  ws2.call('win', 0);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  check(ms < 40, 'after warm() the three groups are cached for every sounds object (' + ms.toFixed(1) + ' ms)');
  // ctx change and quiet() in the middle do not break it
  const c2 = makeCtx();
  const au2 = { output: { ctx: c2, out: OUT }, enabled: true };
  const w2 = createDartsSounds(au2);
  w2.warm();
  tick();
  w2.quiet();
  au2.output = { ctx: makeCtx(), out: OUT };
  tick();
  w2.warm();
  let guardTicks = 0;
  while (timerQ.length && guardTicks++ < 20) tick();
  check(au2.output.ctx.allNodes.some((n) => n.kind === 'convolver'), 'quiet() and a context change mid-warm do not break warm()');
  // sound off in the middle: stops, later resumes
  const au3 = { output: { ctx: makeCtx(), out: OUT }, enabled: true };
  const w3 = createDartsSounds(au3);
  w3.warm();
  au3.enabled = false;
  while (timerQ.length && guardTicks++ < 40) tick();
  check(au3.output.ctx.nodes === 0, 'warm() with sound switched off builds nothing');
  au3.enabled = true;
  w3.warm();
  while (timerQ.length && guardTicks++ < 60) tick();
  check(au3.output.ctx.allNodes.some((n) => n.kind === 'convolver'), 'warm() resumes when sound is switched back on');
  realTimersBack();
  noProblems('warm() puts nothing bad on a param');
}

// ---- sound off: no member creates a node ------------------------------------------------------------
{
  const octx = makeCtx();
  const oau = { output: { ctx: octx, out: OUT }, enabled: false };
  const os = createDartsSounds(oau);
  octx.advance(1);
  fakeTimers();
  for (const [n, a] of CALLS) os[n](...a);
  os.prime();
  os.warm();
  tick();
  check(octx.nodes === 0 && octx.sources.length === 0, 'with audio.enabled === false no member creates a node (' + octx.nodes + ')');
  oau.enabled = true;
  octx.advance(2);
  os.thud(0.5, 0);
  check(octx.nodes > 0, 'sound works again when switched back on');
  realTimersBack();
  // quiet() holds the value before fading (no jump to the envelope's peak)
  const qctx = makeCtx();
  const qs = createDartsSounds({ output: { ctx: qctx, out: OUT }, enabled: true });
  qctx.advance(1);
  qs.call('win', 0);
  const evs = [];
  for (const n of qctx.allNodes) if (n.gain && n.gain.setTargetAtTime) {
    const orig = n.gain.setTargetAtTime;
    n.gain.setTargetAtTime = (...a) => { evs.push(['target', a[2]]); return orig(...a); };
    const orig2 = n.gain.setValueAtTime;
    n.gain.setValueAtTime = (...a) => { evs.push(['set']); return orig2(...a); };
  }
  qs.quiet();
  const tg = evs.filter((e) => e[0] === 'target');
  check(tg.length > 0 && tg.every((e) => e[1] >= 0.02 && e[1] <= 0.03), 'quiet() fades with a 20 to 30 ms time constant');
  check(evs.some((e) => e[0] === 'set'), 'quiet() holds the present value before fading');
  noProblems('quiet() puts nothing bad on a param');
}

console.log(failures === 0 ? 'all darts sound checks passed' : failures + ' darts sound check(s) FAILED');
process.exit(failures === 0 ? 0 : 1);
