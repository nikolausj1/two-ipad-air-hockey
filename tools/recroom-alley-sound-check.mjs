// Headless check for the alley roller's sound and ticket modules.
// Run: node tools/recroom-alley-sound-check.mjs     (exit 1 on a failure)
import { readFileSync } from 'node:fs';
import { createAlleySounds } from '../public/recroom/games/alley/sounds.js';
import * as tickets from '../public/recroom/games/alley/tickets.js';
import { TICKET_TITLE } from '../public/recroom/games/alley/name.js';

let failures = 0;
function check(cond, msg) {
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}

// ---- a small fake AudioContext ------------------------------------------------
function makeParam(v = 0) {
  const p = { value: v };
  for (const m of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime', 'cancelScheduledValues', 'setValueCurveAtTime']) {
    p[m] = (a) => {
      if (typeof a === 'number' && m === 'setValueAtTime') p.value = a;
      return p;
    };
  }
  return p;
}

function makeCtx({ failOn = null } = {}) {
  const ctx = {
    currentTime: 0,
    sampleRate: 8000,
    state: 'running',
    nodes: 0,
    sources: [], // oscillators and buffer sources
    destination: { connect() {}, disconnect() {} },
    createBuffer(ch, len) {
      return { getChannelData: () => new Float32Array(len) };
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
    const n = {
      kind,
      disc: false,
      connect() {
        return n;
      },
      disconnect() {
        n.disc = true;
      },
      ...extra,
    };
    return n;
  }
  function source(kind, extra) {
    const n = node(kind, {
      started: false,
      ended: false,
      startT: null,
      stopT: null,
      onended: null,
      start(t) {
        n.started = true;
        n.startT = t;
      },
      stop(t) {
        n.stopT = t === undefined ? ctx.currentTime : t;
      },
      ...extra,
    });
    ctx.sources.push(n);
    return n;
  }
  ctx.createOscillator = () => source('osc', { type: 'sine', frequency: makeParam(440), detune: makeParam(0) });
  ctx.createBufferSource = () => source('buf', { buffer: null, loop: false, playbackRate: makeParam(1) });
  ctx.createGain = () => node('gain', { gain: makeParam(1) });
  ctx.createBiquadFilter = () => node('filter', { type: 'lowpass', frequency: makeParam(350), Q: makeParam(1), gain: makeParam(0) });
  return ctx;
}

const audioWith = (ctx) => ({ output: ctx ? { ctx, out: { connect() {}, disconnect() {} } } : null });

// Every call of section 22, with a sensible argument.
const CALLS = [
  ['rumble', ['b1', 0.6]],
  ['quiet', []],
  ['thump', [0.7]],
  ['land', [0.7]],
  ['clack', [0.7]],
  ['knock', [0.7]],
  ['rail', [0.7]],
  ['net', [0.7]],
  ['drop', [50]],
  ['gutter', []],
  ['back', []],
  ['tick', []],
  ['bell', ['hundred']],
  ['bell', ['winner']],
  ['bell', ['best']],
  ['coin', []],
  ['coinPick', []],
  ['ratchet', []],
  ['leverBack', []],
  ['ballDown', []],
  ['ballsLoad', [9]],
  ['ticket', []],
  ['lose', []],
];
const NAMES = [...new Set(CALLS.map(([n]) => n))];

// ---- the banned words (assembled so this file does not hold them) ---------------
const BANNED = [['ske', 'e', 'ball'], ['ske', 'e', '-ball'], ['ske', 'e', ' ball'], ['ski', ' ball'], ['ski', '-ball'], ['ske', 'ball'], ['ski', 'ball']].map((p) => p.join(''));
const FILES = [
  'public/recroom/games/alley/sounds.js',
  'public/recroom/games/alley/tickets.js',
  'public/recroom/dev/alley-sound.html',
  'tools/recroom-alley-sound-check.mjs',
];
for (const f of FILES) {
  const text = readFileSync(new URL('../' + f, import.meta.url), 'utf8').toLowerCase();
  const hit = BANNED.filter((w) => text.includes(w));
  check(hit.length === 0, 'no banned name in ' + f);
}

// ---- imports --------------------------------------------------------------------
check(typeof createAlleySounds === 'function', 'sounds.js exports createAlleySounds');
check(typeof tickets.createTicketStrip === 'function' && typeof document === 'undefined', 'tickets.js imports under node with no DOM');

// ---- no audio: everything is a silent no-op -------------------------------------
{
  let threw = false;
  const s = createAlleySounds(audioWith(null));
  check(NAMES.every((n) => typeof s[n] === 'function'), 'every call of section 22 exists');
  try {
    for (const [n, a] of CALLS) s[n](...a);
  } catch {
    threw = true;
  }
  check(!threw, 'every call is a no-op without audio (output null)');
  try {
    const s2 = createAlleySounds(undefined);
    for (const [n, a] of CALLS) s2[n](...a);
    const s3 = createAlleySounds({});
    for (const [n, a] of CALLS) s3[n](...a);
  } catch {
    threw = true;
  }
  check(!threw, 'a missing or empty audio object is also fine');
}

// ---- with a fake context: every call works ---------------------------------------
{
  const ctx = makeCtx();
  const s = createAlleySounds(audioWith(ctx));
  let threw = null;
  const zero = [];
  let t = 1;
  for (const [n, a] of CALLS) {
    ctx.advance(t);
    t += 10; // far apart, so nothing is rate limited
    const before = ctx.nodes;
    try {
      s[n](...a);
    } catch (e) {
      threw = e;
    }
    if (ctx.nodes === before && n !== 'quiet') zero.push(n);
  }
  check(threw === null, 'every call works against a fake AudioContext without throwing');
  check(zero.length === 0, 'every sound builds nodes when audio runs' + (zero.length ? ' (silent: ' + zero.join(',') + ')' : ''));
  s.quiet();
  // garbage arguments never throw
  try {
    for (const n of NAMES) for (const a of [[], [NaN], [null, undefined], ['x', Infinity], [-5, 'q'], [{}, []]]) s[n](...a);
  } catch (e) {
    threw = e;
  }
  check(threw === null, 'odd arguments (NaN, undefined, strings) never throw');
  try {
    s.ballsLoad(0);
    s.ballsLoad();
  } catch (e) {
    threw = e;
  }
  check(threw === null, 'ballsLoad(0) and ballsLoad() do not throw');
  s.quiet();
  ctx.advance(10000);
  const ended = ctx.sources.filter((x) => x.ended);
  check(ended.length > 0 && ended.every((x) => x.disc), 'every finished source disconnects itself (' + ended.length + ' sources)');
  check(ctx.sources.every((x) => !x.started || x.stopT !== null), 'every started source has a stop time');
}

// ---- a context that throws never reaches the caller -------------------------------
{
  let threw = false;
  for (const failOn of ['osc', 'gain', 'filter', 'buf']) {
    const s = createAlleySounds(audioWith(makeCtx({ failOn })));
    try {
      for (const [n, a] of CALLS) s[n](...a);
    } catch {
      threw = true;
    }
  }
  check(!threw, 'a failing AudioContext never throws out of a call');
}

// ---- rate limit and event cap ------------------------------------------------------
{
  const ctx = makeCtx();
  const s = createAlleySounds(audioWith(ctx));
  ctx.advance(1);
  s.clack(0.8);
  const one = ctx.nodes;
  for (let i = 0; i < 50; i++) s.clack(0.8);
  check(ctx.nodes === one && one > 0, 'the same short sound twice within 25 ms builds nothing new (' + one + ' nodes)');
  ctx.advance(1.03);
  s.clack(0.8);
  check(ctx.nodes > one, 'the same sound 30 ms later plays again');

  const c2 = makeCtx();
  const s2 = createAlleySounds(audioWith(c2));
  c2.advance(1);
  const shorts = ['thump', 'land', 'clack', 'knock', 'rail', 'net', 'drop', 'gutter', 'back', 'tick', 'coin', 'coinPick', 'ratchet', 'leverBack', 'ballDown', 'ticket'];
  let played = 0;
  for (const n of shorts) {
    const before = c2.nodes;
    s2[n](0.8);
    if (c2.nodes > before) played++;
  }
  check(played <= 12 && played >= 10, 'sixteen different short sounds at one instant: ' + played + ' play (cap about a dozen)');
  const b = c2.nodes;
  s2.bell('best');
  s2.lose();
  check(c2.nodes > b, 'the bell and the loser figure still get through at the cap');

  const c3 = makeCtx();
  const s3 = createAlleySounds(audioWith(c3));
  c3.advance(1);
  const nb = c3.nodes;
  s3.bell('best');
  console.log('     (a best run builds ' + (c3.nodes - nb) + ' nodes)');
  check(c3.nodes - nb < 400, 'a best bell run stays under 400 nodes');
}

// ---- the rumble: voice cap, quiet, stale fade ----------------------------------------
{
  const ctx = makeCtx();
  const s = createAlleySounds(audioWith(ctx));
  ctx.advance(1);
  const live = () => ctx.sources.filter((x) => x.kind === 'buf' && x.started && x.stopT === null).length;
  for (let i = 0; i < 10; i++) s.rumble('id' + i, 0.3 + 0.05 * i);
  check(live() === 6, 'ten balls rumbling: exactly six voices (' + live() + ')');
  s.rumble('id9', 0.9); // an existing voice keeps its place
  s.rumble('quietest', 0.05); // a newcomer quieter than all six does not get in
  check(live() === 6, 'a very quiet newcomer does not push a louder voice out');
  s.rumble('loud', 1);
  check(live() === 6, 'a louder newcomer takes the quietest voice (still six)');
  s.rumble('id9', 0);
  check(live() === 5, 'level 0 stops that ball at once');
  s.quiet();
  check(live() === 0, 'quiet() fades every voice');
  s.rumble('a', 0.5);
  check(live() === 1, 'a voice can start again after quiet()');
  await new Promise((r) => setTimeout(r, 400));
  check(live() === 0, 'a voice not called for 120 ms fades out on its own');
  ctx.advance(100);
  const rumbleSrc = ctx.sources.filter((x) => x.ended);
  check(rumbleSrc.length > 0 && rumbleSrc.every((x) => x.disc), 'rumble voices disconnect when they end');
}

// ---- clack(level, size): the ring hit ------------------------------------------------
{
  const count = (call) => {
    const ctx = makeCtx();
    const s = createAlleySounds(audioWith(ctx));
    ctx.advance(1);
    let threw = false;
    try {
      call(s);
    } catch {
      threw = true;
    }
    return { n: ctx.nodes, threw };
  };
  const SOFT_NODES = 7; // a soft hit: body thump (2), flat overtone (2), noise click (3)
  const HARD_NODES = 12; // a hard hit (level above 0.6) adds the hollow second knock: a tone (2) and a noise tick (3)
  check(count((s) => s.clack(0.5)).n === SOFT_NODES && count((s) => s.clack(0.3, 1)).n === SOFT_NODES, 'a soft clack builds exactly ' + SOFT_NODES + ' nodes');
  check(count((s) => s.clack(0.7)).n === HARD_NODES && count((s) => s.clack(1, 0)).n === HARD_NODES, 'a hard clack builds exactly ' + HARD_NODES + ' nodes (one more knock)');
  let prev = 0;
  let mono = true;
  for (let l = 0; l <= 1.0001; l += 0.05) {
    const n = count((s) => s.clack(l, 0.5)).n;
    if (n < prev) mono = false;
    prev = n;
  }
  check(mono, 'a higher level builds at least as many nodes as a lower one');
  let junkThrew = false;
  for (const a of [NaN, -1, 5, 'x', Infinity, null, undefined, {}]) {
    for (const [l, z] of [[a, 0.5], [0.8, a], [a, a]]) if (count((s) => s.clack(l, z)).threw) junkThrew = true;
  }
  check(!junkThrew, 'clack with junk level or size (NaN, -1, 5, "x") never throws');
  const none = createAlleySounds(audioWith(null));
  let t0 = false;
  try {
    none.clack(1, 1);
  } catch {
    t0 = true;
  }
  check(!t0, 'clack(1, 1) with output null is a silent no-op');
}

// ---- tickets: the pure parts ------------------------------------------------------------
{
  const { printPlan, countWording, ticketText, PRINT_BUDGET_MS } = tickets;
  check(typeof printPlan === 'function' && typeof countWording === 'function' && typeof ticketText === 'function', 'tickets.js exports printPlan, countWording, ticketText');
  const p0 = printPlan(0);
  check(p0.times.length === 0 && p0.total === 0, 'plan for 0 tickets is empty');
  const p1 = printPlan(1);
  check(p1.times.length === 1 && p1.times[0] === 0 && p1.total > 0 && p1.total < 600, 'plan for 1 ticket: one at once, done soon (' + p1.total + ' ms)');
  for (const n of [7, 30, 99]) {
    const p = printPlan(n);
    const sorted = p.times.every((x, i) => i === 0 || x >= p.times[i - 1]);
    check(p.times.length === n && sorted && p.total <= PRINT_BUDGET_MS + 50, 'plan for ' + n + ' tickets: ' + n + ' in order, all out in ' + p.total + ' ms');
  }
  const p30 = printPlan(30);
  check(p30.times.every((x, i) => i === 0 || x > p30.times[i - 1]), 'the 30 tickets leave at distinct times');
  check(printPlan(-3).times.length === 0 && printPlan(NaN).times.length === 0 && printPlan('x').times.length === 0, 'odd counts give an empty plan');
  check(countWording(0) === 'No tickets this time' && countWording(1) === '1 ticket' && countWording(7) === '7 tickets' && countWording(30) === '30 tickets', 'wording for 0, 1, 7, 30');
  const a = ticketText(1);
  const b = ticketText(2);
  check(a.title === TICKET_TITLE, 'ticket title is TICKET_TITLE');
  check(Array.isArray(a.place) && a.place.length === 2 && a.place[0] === 'NIKOLAUS AMUSEMENT PARK' && a.place[1] === 'SEATTLE, WA', 'ticket place lines');
  check(a.stub === 'ONE POINT' && a.band === 'ONE POINT', 'ticket stub and band say ONE POINT');
  check(Array.isArray(a.worth) && a.worth.length === 2 && a.worth.join(' ') === 'THIS TICKET WORTH ONE POINT IN MERCHANDISE', 'ticket worth lines read THIS TICKET WORTH ONE POINT IN MERCHANDISE');
  check(a.serial === '104201' && b.serial === '104202', 'ticket serials run 104201, 104202');
  check(ticketText(0).serial === '104201', 'ticket 0 is read as ticket 1');
}

console.log(failures === 0 ? 'all sound checks passed' : failures + ' sound check(s) FAILED');
process.exit(failures === 0 ? 1 - 1 : 1);
