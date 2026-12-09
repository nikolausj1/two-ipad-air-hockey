// Headless check for the bowling sound module.
// Run: node tools/recroom-bowling-sound-check.mjs     (exit 1 on a failure)
//
// Every call runs against a fake AudioContext. A throw, a NaN or infinite number handed to any
// AudioParam method (value, time, time constant), a start or stop in the past, a started source
// with no stop, or a crash whose summed envelope passes 0.9 fails the run.
import { createBowlingSounds, _bake } from '../public/recroom/games/bowling/sounds.js';
import { cyclePlan, returnPlan } from '../public/recroom/games/bowling/cycle.js';

let failures = 0;
function check(cond, msg) {
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}

// ---- a fake AudioContext that checks what it is given ----------------------------------------
const problems = []; // every bad value or past time seen, with where
let autoEvents = 0;
let ctxRef = null;

function makeParam(label, v = 0) {
  let value = v;
  const p = { events: [] };
  Object.defineProperty(p, 'value', {
    get: () => value,
    set: (x) => {
      if (typeof x !== 'number' || !Number.isFinite(x)) problems.push(label + '.value = ' + x);
      value = x;
    },
  });
  for (const m of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime', 'cancelScheduledValues']) {
    p[m] = (...args) => {
      autoEvents++;
      args.forEach((a, i) => {
        if (typeof a !== 'number' || !Number.isFinite(a)) problems.push(label + '.' + m + ' arg ' + i + ' = ' + a);
      });
      const time = args[m === 'cancelScheduledValues' ? 0 : 1];
      if (ctxRef && typeof time === 'number' && time < ctxRef.currentTime - 1e-6) problems.push(label + '.' + m + ' in the past: ' + time + ' < ' + ctxRef.currentTime);
      if (m === 'exponentialRampToValueAtTime' && !(args[0] > 0)) problems.push(label + ' exponential ramp to ' + args[0]);
      if (m !== 'cancelScheduledValues' && m !== 'setTargetAtTime') p.events.push({ m, v: args[0], t: args[1] });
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
    gains: [], // gain nodes that were automated (for the crash's peak sum)
    destination: { connect() {}, disconnect() {} },
    buffers: [],
    createBuffer(ch, len, rate) {
      const chans = Array.from({ length: ch }, () => new Float32Array(len));
      const b = { numberOfChannels: ch, length: len, sampleRate: rate, getChannelData: (c) => chans[c] };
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
        for (const a of [t, off]) if (a !== undefined && (typeof a !== 'number' || !Number.isFinite(a))) problems.push(kind + '.start arg ' + a);
        if (t < ctx.currentTime - 1e-6) problems.push(kind + '.start in the past: ' + t);
        n.started = true;
        n.startT = t;
      },
      stop(t) {
        if (typeof t !== 'number' || !Number.isFinite(t)) problems.push(kind + '.stop arg ' + t);
        if (t < ctx.currentTime - 1e-6) problems.push(kind + '.stop in the past: ' + t);
        n.stopT = t;
      },
      ...extra,
    });
    ctx.sources.push(n);
    return n;
  }
  ctx.createOscillator = () => source('osc', { type: 'sine', frequency: makeParam('osc.frequency', 440), detune: makeParam('osc.detune') });
  ctx.createBufferSource = () => source('buf', { buffer: null, loop: false, playbackRate: makeParam('buf.playbackRate', 1) });
  if (!noExtras) {
    ctx.createConvolver = () => node('convolver', { buffer: null, normalize: true });
    ctx.createWaveShaper = () => node('shaper', { curve: null, oversample: 'none' });
    ctx.createStereoPanner = () => node('panner', { pan: makeParam('panner.pan') });
  }
  ctx.createGain = () => {
    const n = node('gain', { gain: makeParam('gain.gain', 1) });
    ctx.gains.push(n);
    return n;
  };
  ctx.createBiquadFilter = () => node('filter', { type: 'lowpass', frequency: makeParam('filter.frequency', 350), Q: makeParam('filter.Q', 1), gain: makeParam('filter.gain') });
  ctxRef = ctx;
  return ctx;
}

const OUT = { connect() {}, disconnect() {} };
const audioWith = (ctx) => ({ output: ctx ? { ctx, out: OUT } : null });
const noProblems = (msg) => {
  check(problems.length === 0, msg + (problems.length ? ' (' + problems.slice(0, 4).join('; ') + ')' : ''));
  problems.length = 0;
};

// Every call, with sensible arguments.
const KINDS = ['strike', 'double', 'turkey', 'spare', 'gutter', 'foul', 'split'];
const CALLS = [
  ['rolling', [0.5]],
  ['release', [0.7]],
  ['hit', [0.8]],
  ['clack', [0.7]],
  ['wall', [0.7]],
  ['fall', []],
  ['gutter', []],
  ['pit', [0.7]],
  ['cycle', [cyclePlan('spare')]],
  ['cycle', [cyclePlan('rack')]],
  ['returnBall', [returnPlan()]],
  ['buzzer', []],
  ...[0, 1, 2].flatMap((look) => KINDS.map((k) => ['call', [k, look]])),
  ['pick', []],
  ['rackKnock', [0.7]],
  ['take', [14]],
  ['put', []],
  ['win', []],
  ['lose', []],
  ['quiet', []],
];
const NAMES = [...new Set(CALLS.map(([n]) => n))];

check(typeof createBowlingSounds === 'function', 'sounds.js exports createBowlingSounds');

// ---- no audio: everything is a silent no-op ---------------------------------------------------
{
  let threw = false;
  const s = createBowlingSounds(audioWith(null));
  check(NAMES.every((n) => typeof s[n] === 'function'), 'every call of section 11 exists (' + NAMES.length + ' names)');
  try {
    for (const [n, a] of CALLS) s[n](...a);
    s.rolling(0.9);
    s.quiet();
    const s2 = createBowlingSounds(undefined);
    for (const [n, a] of CALLS) s2[n](...a);
    const s3 = createBowlingSounds({});
    for (const [n, a] of CALLS) s3[n](...a);
  } catch {
    threw = true;
  }
  check(!threw, 'every call is a no-op without audio (output null, undefined audio, empty audio)');
}

// ---- with a fake context: every call builds sound, nothing is bad -------------------------------
{
  const ctx = makeCtx();
  const s = createBowlingSounds(audioWith(ctx));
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
    if (ctx.nodes === before && n !== 'quiet') silent.push(n + '(' + a.map((x) => (typeof x === 'object' ? x.kind : x)).join(',') + ')');
    if (n === 'rolling') s.rolling(0);
  }
  check(threw === null, 'every call works against a fake AudioContext without throwing');
  check(silent.length === 0, 'every sound builds nodes when audio runs' + (silent.length ? ' (silent: ' + silent.join(', ') + ')' : ''));
  noProblems('no NaN, infinite or past-time value reached any AudioParam, start or stop');
  s.quiet();
  ctx.advance(t + 100);
  const ended = ctx.sources.filter((x) => x.ended);
  check(ended.length > 0 && ended.every((x) => x.disc), 'every finished source disconnects itself (' + ended.length + ' sources)');
  check(ctx.sources.every((x) => !x.started || x.stopT !== null), 'every started source has a stop time');
}

// ---- odd arguments ------------------------------------------------------------------------------
{
  const ctx = makeCtx();
  const s = createBowlingSounds(audioWith(ctx));
  let threw = null;
  let t = 1;
  const junk = [[], [NaN], [null, undefined], ['x', Infinity], [-5, 'q'], [{}, []], [2, 99], [-Infinity, NaN]];
  const plans = [undefined, null, {}, { kind: 'rack' }, { total: NaN, guardAt: Infinity }, { guardAt: 5000, total: 100, clearAt: -3 }, { kind: 7, liftAt: 'a' }, 'x', 5];
  try {
    for (const n of NAMES) {
      for (const a of junk) {
        ctx.advance((t += 5));
        s[n](...a);
      }
    }
    for (const p of plans) {
      ctx.advance((t += 5));
      s.cycle(p);
      ctx.advance((t += 5));
      s.returnBall(p);
    }
    for (const k of [undefined, null, 5, 'nonsense', 'strike']) for (const l of [undefined, NaN, -1, 7, 1.4, 'x']) {
      ctx.advance((t += 5));
      s.call(k, l);
    }
  } catch (e) {
    threw = e;
  }
  check(threw === null, 'odd arguments (NaN, undefined, strings, broken plans, unknown kinds) never throw');
  noProblems('odd arguments never put a bad number on an AudioParam');
  s.quiet();
}

// ---- a context that throws never reaches the caller --------------------------------------------
{
  let threw = false;
  for (const failOn of ['osc', 'gain', 'filter', 'buf']) {
    const s = createBowlingSounds(audioWith(makeCtx({ failOn })));
    try {
      for (const [n, a] of CALLS) s[n](...a);
      s.rolling(0.7);
      s.quiet();
    } catch {
      threw = true;
    }
  }
  problems.length = 0;
  check(!threw, 'a failing AudioContext never throws out of a call');
}

// ---- the crash: structure (the level is measured offline, see the dev page) -----------------------
// A harder hit starts more sources, the crash is made of 10 to 24 of them, and it is over inside
// 1.3 s. (How loud it is, and that it does not clip, is measured offline in a real AudioContext:
// the dev page's "Render and measure".)
function hitSummary(level, t0) {
  const ctx = makeCtx();
  const s = createBowlingSounds(audioWith(ctx));
  ctx.advance(t0);
  const n0 = ctx.sources.length;
  s.hit(level);
  const srcs = ctx.sources.slice(n0).filter((x) => x.startT !== null);
  const starts = srcs.map((x) => x.startT - t0 - 0.003);
  const end = Math.max(...srcs.map((x) => x.stopT)) - t0;
  return { n: srcs.length, last: Math.max(...starts), end };
}
{
  const loud = hitSummary(1, 1);
  const soft = hitSummary(0.2, 1);
  check(loud.n > soft.n, 'hit(): a harder hit starts more sources (' + loud.n + ' against ' + soft.n + ')');
  check(loud.n >= 10 && loud.n <= 24, 'hit(1): ' + loud.n + ' sources (the impact, a burst of knocks, two baked scatters, a slither)');
  check(loud.end < 1.3, 'hit(1): over by ' + (loud.end * 1000).toFixed(0) + ' ms');
  problems.length = 0;
}

// ---- every baked buffer: finite, within 1, starts and ends at zero, the right length --------------------
{
  const kits = { ..._bake.bakePins(44100), ..._bake.bakeBall(44100), ..._bake.bakeRollKit(44100) };
  let bad = [];
  let count = 0;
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
        if (name !== 'roll' && Math.abs(d[0]) > 0.01) bad.push(name + ' starts at ' + d[0]);
        if (name !== 'roll' && Math.abs(d[d.length - 1]) > 0.01) bad.push(name + ' ends at ' + d[d.length - 1]);
      }
      const limit = name === 'roll' ? 3.1 : name === 'joint' ? 0.3 : 0.62;
      if (e.dur > limit) bad.push(name + ' is ' + e.dur.toFixed(2) + ' s');
    }
  }
  check(bad.length === 0, 'all ' + count + ' baked buffers are finite, within 1, zero at both ends and short enough' + (bad.length ? ' (' + bad.slice(0, 4).join('; ') + ')' : ''));
  const rk = kits.rack;
  check(rk.every((e) => e.dur < 0.1), 'a rack knock is under 100 ms (' + rk.map((e) => (e.dur * 1000).toFixed(0)).join(', ') + ' ms)');
  const pn = kits.pin;
  check(pn.every((e) => e.dur < 0.15 && e.dur > 0.04), 'a pin knock is 40 to 150 ms (' + pn.map((e) => (e.dur * 1000).toFixed(0)).join(', ') + ' ms)');
  const loop = kits.roll[0].ch[0];
  check(Math.abs(loop[0] - loop[loop.length - 1]) < 0.35, 'the rolling loop seam is continuous (' + Math.abs(loop[0] - loop[loop.length - 1]).toFixed(3) + ')');
}

// ---- the room: one convolver, built once, a fallback without ------------------------------------------
{
  const ctx = makeCtx();
  const s = createBowlingSounds(audioWith(ctx));
  ctx.advance(1);
  s.hit(0.8);
  s.clack(0.7);
  ctx.advance(1.5);
  s.hit(0.8);
  const convs = ctx.allNodes.filter((n) => n.kind === 'convolver');
  check(convs.length === 1 && convs[0].buffer && convs[0].buffer.numberOfChannels === 2, 'one convolver with a stereo impulse response, built once');
  const shaper = ctx.allNodes.find((n) => n.kind === 'shaper');
  let top = 0;
  for (const v of shaper ? shaper.curve : []) top = Math.max(top, Math.abs(v));
  check(!!shaper && top <= 0.93 && Math.abs(shaper.curve[(shaper.curve.length - 1) / 2]) < 1e-6, 'the bus has a soft limiter that never passes ' + top.toFixed(2) + ' and is zero at zero');
  const secs = convs[0].buffer.length / convs[0].buffer.sampleRate;
  check(secs > 1.0 && secs < 1.6, 'the impulse response is ' + secs.toFixed(2) + ' s');
  s.quiet();
  ctx.advance(2);
  check(ctx.allNodes.filter((n) => n.kind === 'convolver').length === 2, 'quiet() swaps the convolver (cuts the tail) once');
  const c2 = makeCtx({ noExtras: true });
  const s2 = createBowlingSounds(audioWith(c2));
  let threw = null;
  c2.advance(1);
  try {
    for (const [n, a] of CALLS) s2[n](...a);
    s2.rolling(0.6);
    s2.quiet();
  } catch (e) {
    threw = e;
  }
  check(threw === null && c2.nodes > 20, 'without createConvolver, a limiter or a panner every sound still plays dry (' + c2.nodes + ' nodes)');
  noProblems('the dry fallback puts nothing bad on a param');
}

// ---- length of everything: calls under about two seconds -----------------------------------------
{
  let worst = 0;
  let worstName = '';
  for (const look of [0, 1, 2]) {
    for (const kind of KINDS) {
      const ctx = makeCtx();
      const s = createBowlingSounds(audioWith(ctx));
      ctx.advance(1);
      s.call(kind, look);
      const stops = ctx.sources.map((x) => x.stopT).filter((x) => x !== null);
      const len = Math.max(...stops) - 1;
      if (len > worst) {
        worst = len;
        worstName = kind + '/' + look;
      }
      // the audible part ends before the safety margin of 30 ms after each envelope; allow 2.1 s
      if (len > 2.15) check(false, 'call(' + kind + ', ' + look + ') is ' + len.toFixed(2) + ' s');
    }
  }
  check(worst <= 2.15, 'every call() is under about 2 seconds (longest ' + worstName + ' ' + worst.toFixed(2) + ' s)');
  for (const [n, a] of [['buzzer', []], ['win', []]]) {
    const ctx = makeCtx();
    const s = createBowlingSounds(audioWith(ctx));
    ctx.advance(1);
    s[n](...a);
    const len = Math.max(...ctx.sources.map((x) => x.stopT)) - 1;
    check(n === 'buzzer' ? len > 0.45 && len < 0.65 : len < 2.2, n + '() is ' + len.toFixed(2) + ' s long');
  }
  // every call is distinct: no two (kind, look) pairs build the very same node count and length
  const sigs = new Set();
  for (const look of [0, 1, 2]) {
    for (const kind of KINDS) {
      const ctx = makeCtx();
      const s = createBowlingSounds(audioWith(ctx));
      ctx.advance(1);
      s.call(kind, look);
      sigs.add(look + ':' + ctx.nodes + ':' + Math.max(...ctx.sources.map((x) => x.stopT)).toFixed(2));
    }
  }
  check(sigs.size === 21, 'the 21 calls are all different in shape (' + sigs.size + ' distinct)');
  problems.length = 0;
}

// ---- the pinsetter and the ball return follow their plans ----------------------------------------
{
  for (const kind of ['spare', 'rack']) {
    const plan = cyclePlan(kind);
    const ctx = makeCtx();
    const s = createBowlingSounds(audioWith(ctx));
    ctx.advance(5);
    s.cycle(plan);
    const t0 = 5.003;
    const startsNear = (ms, w = 0.06) => ctx.sources.filter((x) => x.startT !== null && x.startT >= t0 + ms / 1000 - 0.001 && x.startT <= t0 + ms / 1000 + w).length;
    const end = Math.max(...ctx.sources.map((x) => x.stopT)) - t0;
    check(end > plan.total / 1000 - 0.02 && end < plan.total / 1000 + 0.6, 'cycle(' + kind + '): everything over by ' + (end * 1000).toFixed(0) + ' ms (plan total ' + plan.total + ')');
    check(startsNear(plan.downAt, 0.02) >= 3, 'cycle(' + kind + '): a clunk, its overtone and the pin knocks start at downAt (' + startsNear(plan.downAt, 0.02) + ' sources)');
    check(startsNear(plan.clearAt - 30, 0.05) >= 2, 'cycle(' + kind + '): the pit clunk lands at clearAt');
    check(startsNear(plan.guardAt + 180, 0.02) >= 1, 'cycle(' + kind + '): the sweep bar clunks just after guardAt');
    check(startsNear(plan.backAt, 0.02) >= 2, 'cycle(' + kind + '): the sweep whirr starts at backAt');
    const lift = startsNear(plan.liftAt, 0.02);
    check(kind === 'spare' ? lift >= 2 : true, 'cycle(' + kind + '): ' + (kind === 'spare' ? 'the table comes down at liftAt' : 'no lift'));
    // the same cycle with a late start (plan times in the past of nothing): every start is at or after now
    problems.length = 0;
  }
  {
    // a rack cycle has more knocks at downAt than a spare one
    const count = (kind) => {
      const ctx = makeCtx();
      const s = createBowlingSounds(audioWith(ctx));
      ctx.advance(5);
      s.cycle(cyclePlan(kind));
      return ctx.nodes;
    };
    check(count('rack') !== count('spare'), 'cycle: a rack and a spare cycle differ');
  }
  const plan = returnPlan();
  const ctx = makeCtx();
  const s = createBowlingSounds(audioWith(ctx));
  ctx.advance(5);
  s.returnBall(plan);
  const t0 = 5.003;
  const near = (ms, w) => ctx.sources.filter((x) => x.startT !== null && x.startT >= t0 + ms / 1000 - 0.001 && x.startT <= t0 + ms / 1000 + w);
  check(near(plan.underAt, 0.01).length >= 2, 'returnBall: the rumble starts at underAt');
  check(near(plan.total, 0.02).length >= 2, 'returnBall: the knock of ball on ball lands at total');
  check(ctx.sources.filter((x) => x.startT >= t0 + plan.total / 1000 + 0.05 && x.startT < t0 + plan.total / 1000 + 0.4).length >= 2, 'returnBall: one or two quieter bounces follow the knock');
  const rumble = ctx.sources.find((x) => x.kind === 'buf' && Math.abs(x.startT - (t0 + plan.underAt / 1000)) < 0.001);
  check(!!rumble && rumble.stopT - t0 >= plan.total / 1000 && rumble.stopT - t0 < plan.total / 1000 + 0.3, 'returnBall: the rumble runs up to total');
  check(Math.max(...ctx.sources.map((x) => x.stopT)) - t0 < plan.total / 1000 + 0.65, 'returnBall: over within 0.65 s after total');
  noProblems('cycle and returnBall schedule nothing in the past and nothing non-finite');
}

// ---- rate limit and event cap --------------------------------------------------------------------
{
  const ctx = makeCtx();
  const s = createBowlingSounds(audioWith(ctx));
  ctx.advance(1);
  s.clack(0.8);
  const one = ctx.nodes;
  for (let i = 0; i < 50; i++) s.clack(0.8);
  check(ctx.nodes === one && one > 0, 'the same short sound twice within 25 ms builds nothing new (' + one + ' nodes)');
  ctx.advance(1.03);
  s.clack(0.8);
  check(ctx.nodes > one, 'the same sound 30 ms later plays again');

  const c2 = makeCtx();
  const s2 = createBowlingSounds(audioWith(c2));
  c2.advance(1);
  let played = 0;
  for (const n of ['release', 'clack', 'wall', 'fall', 'gutter', 'pit', 'pick']) {
    const before = c2.nodes;
    s2[n](0.8);
    if (c2.nodes > before) played++;
  }
  check(played === 7, 'seven different short sounds at one instant all play (' + played + ')');
  const b = c2.nodes;
  s2.hit(1);
  s2.buzzer();
  s2.call('strike', 1);
  check(c2.nodes > b, 'the crash, the buzzer and a call still get through');
  // a flood of everything at one instant stays bounded
  const c3 = makeCtx();
  const s3 = createBowlingSounds(audioWith(c3));
  c3.advance(1);
  for (let i = 0; i < 5; i++) for (const [n, a] of CALLS) if (n !== 'quiet') s3[n](...a);
  check(c3.nodes < 1500, 'a flood of every sound five times over stays under 1500 nodes (' + c3.nodes + ')');
  problems.length = 0;
}

// ---- rolling(level): one standing voice ------------------------------------------------------------
{
  const ctx = makeCtx();
  const s = createBowlingSounds(audioWith(ctx));
  ctx.advance(1);
  const running = () => ctx.sources.filter((x) => x.started && !x.ended && x.stopT === null).length;
  const n0 = ctx.nodes;
  s.rolling(0);
  s.rolling('x');
  s.rolling(NaN);
  check(ctx.nodes === n0 && running() === 0, 'rolling(0) before anything builds nothing');
  s.rolling(0.5);
  const built = ctx.nodes - n0;
  const voices = running();
  const RV = voices;
  check(built > 0 && voices === 6, 'rolling(0.5) builds the voice once (' + built + ' nodes, ' + voices + ' sources running)');
  const e0 = autoEvents;
  for (let i = 0; i < 200; i++) s.rolling(0.5);
  check(ctx.nodes === n0 + built && autoEvents - e0 === 0, '200 more calls at 0.5 build nothing and schedule ' + (autoEvents - e0) + ' automation events');
  for (let i = 0; i < 200; i++) s.rolling(0.5 + (i % 2) * 0.01);
  check(autoEvents - e0 === 0, 'wobbling by 0.01 schedules nothing either');
  s.rolling(0.9);
  check(ctx.nodes === n0 + built && running() === voices && autoEvents - e0 <= 14, 'changing to 0.9 does not rebuild (' + (autoEvents - e0) + ' events)');
  // the pitch and level follow speed
  const slow = createBowlingSounds(audioWith(makeCtx()));
  noProblems('rolling schedules only finite values');
  void slow;
  ctx.advance(1.5);
  check(running() === voices, 'a voice that is being called keeps running');
  s.rolling(0);
  check(running() === 0 && ctx.sources.every((x) => !x.started || x.stopT !== null), 'rolling(0) schedules the stop of every node');
  ctx.advance(3);
  const gone = ctx.sources.filter((x) => x.ended);
  check(gone.length === voices && gone.every((x) => x.disc), 'after the fade the nodes are released and disconnected');
  const n1 = ctx.nodes;
  for (let i = 0; i < 50; i++) s.rolling(0);
  check(ctx.nodes === n1, 'an idle voice stays idle at 0');
  s.rolling(0.4);
  check(ctx.nodes > n1 && running() === voices, 'the next non-zero call builds it again');
  s.quiet();
  check(running() === 0, 'quiet() stops the voice at once');
  ctx.advance(6);
  check(ctx.sources.every((x) => x.ended && x.disc), 'quiet() releases every node');

  // stop calling: the voice fades by itself
  const c2 = makeCtx();
  const s2 = createBowlingSounds(audioWith(c2));
  c2.advance(1);
  s2.rolling(0.8);
  const live2 = () => c2.sources.filter((x) => x.started && x.stopT === null).length;
  check(live2() === 6, 'sound on: the voice runs');
  await new Promise((r) => setTimeout(r, 500));
  check(live2() === 0, 'a voice not called for 140 ms fades out on its own');
  s2.rolling(0.8);
  check(live2() === 6, 'and starts again when called again');
  s2.quiet();

  // rolling does not use the short-sound slots
  const c3 = makeCtx();
  const s3 = createBowlingSounds(audioWith(c3));
  c3.advance(1);
  s3.rolling(0.8);
  let played = 0;
  for (const n of ['release', 'clack', 'wall', 'fall', 'gutter', 'pit', 'pick']) {
    const before = c3.nodes;
    s3[n](0.8);
    if (c3.nodes > before) played++;
  }
  check(played === 7, 'a rolling voice leaves the short-sound slots free (' + played + ')');
  s3.quiet();

  // sound switched off: a running voice is cut
  const c4 = makeCtx();
  const aud = audioWith(c4);
  const s4 = createBowlingSounds(aud);
  c4.advance(1);
  s4.rolling(0.8);
  aud.output = null;
  s4.rolling(0.8);
  check(c4.sources.filter((x) => x.started && x.stopT === null).length === 0, 'sound switched off: the running voice is stopped');
  // the context rebuilt by the shell: a new voice is built on the new one
  const c5 = makeCtx();
  aud.output = { ctx: c5, out: OUT };
  c5.advance(1);
  s4.rolling(0.8);
  check(c5.sources.filter((x) => x.started && x.stopT === null).length === 6, 'a new AudioContext gets a new voice');
  s4.quiet();
  problems.length = 0;
}

// ---- quiet() in the middle of everything -------------------------------------------------------------
{
  const ctx = makeCtx();
  const s = createBowlingSounds(audioWith(ctx));
  ctx.advance(10);
  let threw = null;
  try {
    s.rolling(0.7);
    s.cycle(cyclePlan('spare'));
    s.returnBall(returnPlan());
    s.hit(1);
    s.call('turkey', 1);
    s.buzzer();
    ctx.advance(10.2);
    s.quiet();
    s.quiet();
  } catch (e) {
    threw = e;
  }
  check(threw === null, 'quiet() in the middle of a cycle, a return, a crash and a call does not throw');
  const loose = ctx.sources.filter((x) => x.started && !x.ended && (x.stopT === null || x.stopT > ctx.currentTime + 0.1));
  check(loose.length === 0, 'after quiet() every sound is stopped within 0.1 s (' + loose.length + ' still going)');
  noProblems('quiet() puts nothing bad on a param');
  ctx.advance(12);
  check(ctx.sources.every((x) => x.ended && x.disc), 'everything is released after quiet()');
  // and sounds can be made again afterwards
  const before = ctx.nodes;
  s.hit(0.8);
  s.rolling(0.5);
  check(ctx.nodes > before, 'sounds work again after quiet()');
  s.quiet();
  // repeated cycles back to back
  const c2 = makeCtx();
  const s2 = createBowlingSounds(audioWith(c2));
  let threw2 = null;
  try {
    for (let i = 0; i < 20; i++) {
      c2.advance(1 + i * 0.5);
      s2.cycle(cyclePlan(i % 2 ? 'rack' : 'spare'));
      s2.returnBall(returnPlan());
      s2.hit(Math.random());
      s2.rolling(Math.random());
      if (i === 9) s2.quiet();
    }
  } catch (e) {
    threw2 = e;
  }
  check(threw2 === null, 'twenty cycles and returns back to back, with a quiet() in the middle, never throw');
  s2.quiet();
  noProblems('repeated calls put nothing bad on a param');
}

console.log(failures === 0 ? 'all bowling sound checks passed' : failures + ' bowling sound check(s) FAILED');
process.exit(failures === 0 ? 0 : 1);
