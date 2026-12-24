// Headless test for the two-iPad hoops game: the machine (games/hoops/cab.js) and the link
// (games/hoops/table.js). A host table and a guest table run against each other on a fake clock
// and a fake link with delay, jitter and reordering; every message goes through JSON.
// Run: node tools/recroom-hoops-duo-test.mjs
// See docs/rec-room/CONTRACT-hoops.md sections 18, 19 and 23.1.
import { createMachine, TPS } from '../public/recroom/games/hoops/cab.js';
import {
  createHoopsTable, GHOST_MAX, GO_TICKS, HASH_TICKS, MAX_OVERTIMES, MAX_CATCHUP_S, FIX_RETRY_MS,
} from '../public/recroom/games/hoops/table.js';
import { BONUS_BALL, TUNING, sanitizeTuning, machineGeometry } from '../public/recroom/games/hoops/tuning.js';
import { createSim } from '../public/recroom/games/hoops/sim.js';
import { launch } from '../public/recroom/games/hoops/throw.js';
import { LOOKS } from '../public/recroom/games/hoops/tuning.js';
import { pickLook, SCENES } from '../public/recroom/games/hoops/theme.js';

let failures = 0;
let checks = 0;
const tally = {}; // per T: [checks, failures]
let curT = '';
function section(name) {
  curT = name;
  tally[name] = tally[name] || [0, 0];
  console.log('\n' + name);
}
function check(name, cond, detail) {
  checks++;
  tally[curT][0]++;
  if (!cond) {
    failures++;
    tally[curT][1]++;
  }
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && detail !== undefined ? '  -> ' + detail : ''));
}
const J = (v) => JSON.stringify(v);
const sameJ = (a, b) => J(a) === J(b);
const T0 = Date.now(); // only for the report's run time: nothing under test reads a clock

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function fnv(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

// ---------------------------------------------------------------------------
// The tuning every test runs on (tuning.js's defaults; the numbers T10 froze depend on them)

const TUNE = sanitizeTuning({ ...TUNING });
const geo = machineGeometry();
const CFG = { W: 820, H: 1180, G: 83 };
const ROUND_TICKS = Math.round(TUNE.roundS * TPS);
const OT_TICKS = Math.round(TUNE.overtimeS * TPS);
const COUNT_TICKS = Math.round((TUNE.countdownS || 3) * TPS);

// ---------------------------------------------------------------------------
// The shot library: found by search, never typed in. Shots from a few hand spots.

function classify(shot) {
  const sim = createSim(TUNE);
  sim.openGate();
  for (let i = 0; i < 480; i++) sim.step();
  const id = sim.grabbable()[0];
  sim.grab(id);
  sim.shoot(id, shot);
  let rim = 0;
  let res = null;
  for (let i = 0; i < 6 * TPS; i++) {
    for (const e of sim.step()) {
      if (e.id !== id) continue;
      if (e.type === 'rim') rim++;
      if (e.type === 'score' && !res) res = 'make';
      if (e.type === 'miss' && !res) res = rim > 0 ? 'rimout' : 'miss';
    }
    if (res) break;
  }
  return res;
}
const SPOTS = [[0, 0.1], [0.1, 0.15], [-0.12, 0.12], [0.2, 0.2], [-0.2, 0.05]];
function buildLibrary() {
  const lib = { make: [], rimout: [], miss: [] };
  for (const [x, y] of SPOTS) {
    const s0 = -x / Math.max(0.05, geo.rimY - y);
    for (let p = 0.9; p <= 1.1001; p += 0.01) {
      for (const dx of [0, 0.02, -0.02]) {
        const shot = launch({ x, y, power: p, aim: dx }, geo, TUNE);
        const r = classify(shot);
        if (r && lib[r].length < 12) lib[r].push(shot);
      }
    }
    // clear misses: far too hard or too soft
    for (const p of [0.6, 1.5, 1.7]) {
      const shot = launch({ x, y, power: p, aim: 0.1 }, geo, TUNE);
      if (classify(shot) === 'miss') lib.miss.push(shot);
    }
  }
  return lib;
}
const LIB = buildLibrary();
// One make that is the same for every player: the first the search found.
const MAKE = LIB.make[0];

// ---------------------------------------------------------------------------
// The world: a host table and a guest table, a fake clock, a fake link.
// opt: { seed, latHG, latGH, jit, swap, frame: [lo, hi], ghostMax, tuning, holdIn }

function makeWorld(opt = {}) {
  const seed = opt.seed ?? 1;
  const w = {
    t: 1000,
    queue: [],
    seq: 0,
    sent: [], // { from, msg, t }
    ev: { host: [], guest: [] }, // [type, data, t]
    lat: { toGuest: opt.latHG ?? 40, toHost: opt.latGH ?? 40 },
    jit: opt.jit ?? 0,
    swap: opt.swap ?? 0,
    lastAt: { toGuest: 0, toHost: 0 },
    linkUp: true,
    seesHost: true, // what the guest's peerPresent says
    seesGuest: true,
    rng: mulberry32(seed * 7 + 3), // frames
    lrng: mulberry32(seed * 13 + 5), // the link
    frame: opt.frame || [12, 22],
    skip: { host: null, guest: null }, // [t0, t1]: no tick() while w.t is in this range (a hidden tab)
    rest: { host: null, guest: null }, // [t0, t1]: the player does nothing (the table still ticks)
    sample: { host: new Map(), guest: new Map() }, // owner's hashes by tick
    sampleMod: opt.sampleMod || 600,
    mismatch: { host: [], guest: [] }, // replicas' hash differences against `sample`
    checked: { host: 0, guest: 0 },
    pendingGuest: { cfg: null, state: null },
    createdAt: { host: 0, guest: 0 }, // w.t when each table was made: wall(tick k) = createdAt + k * 1000 / 120
    firstLinkAt: null, // the first time both replicas were linked
    jsonLoss: [], // messages that carried something JSON cannot
    onEvent: opt.onEvent || null,
    host: null,
    guest: null,
    tuning: opt.tuning || TUNE,
  };
  const dirOf = (role) => (role === 'host' ? 'toGuest' : 'toHost');
  function wrap(role, tb) {
    const other = role === 'host' ? 'guest' : 'host';
    const ostep = tb.own.step;
    tb.own.step = () => {
      ostep();
      if (tb.own.tick % w.sampleMod === 0) w.sample[role].set(tb.own.tick, tb.own.hash());
    };
    const rstep = tb.rep.step;
    tb.rep.step = () => {
      rstep();
      const h = w.sample[other].get(tb.rep.tick);
      if (h !== undefined && tb.linked) {
        w.checked[role]++;
        if (tb.rep.hash() !== h) w.mismatch[role].push(tb.rep.tick);
      }
    };
    return tb;
  }
  function badValue(v, path, out) {
    if (v === undefined || typeof v === 'function' || (typeof v === 'number' && !Number.isFinite(v))) out.push(path);
    else if (v && typeof v === 'object') {
      if (!Array.isArray(v) && Object.getPrototypeOf(v) !== Object.prototype) out.push(path);
      for (const k of Object.keys(v)) badValue(v[k], path + '.' + k, out);
    }
  }
  function make(role, cfgMsg) {
    const ref = {};
    w.createdAt[role] = w.t;
    const tuning = cfgMsg ? sanitizeTuning(cfgMsg.tuning) : JSON.parse(J(w.tuning));
    const cfg = cfgMsg ? { W: cfgMsg.W, H: cfgMsg.H, G: cfgMsg.G } : { ...CFG };
    const tb = createHoopsTable({
      mode: role,
      cfg,
      tuning,
      look: cfgMsg ? cfgMsg.look : opt.look, // a guest is built from the host's `cfg` (main.js)
      random: mulberry32(seed + (role === 'host' ? 0 : 99) + w.seq),
      now: () => w.t,
      ghostMax: opt.ghostMax,
      on: (type, data) => {
        const tb = ref.tb;
        const tk = tb && type === 'm' ? (data.copy === 'own' ? tb.own.tick : tb.rep.tick) : null;
        w.ev[role].push([type, data, w.t, tk]);
        if (w.onEvent) w.onEvent(role, type, data, tb, w);
      },
      send: (msg) => {
        if (!w.linkUp) return false;
        const bad = [];
        badValue(msg, msg.t, bad);
        if (bad.length) w.jsonLoss.push(...bad);
        const copy = JSON.parse(J(msg));
        const dir = dirOf(role);
        let at = w.t + w.lat[dir] + w.lrng() * w.jit;
        const extra = opt.holdIn ? opt.holdIn(copy, role, w) : 0;
        if (w.swap > 0 && w.lrng() < w.swap) at += 30; // lands after the next one
        else {
          at = Math.max(at, w.lastAt[dir]);
          w.lastAt[dir] = at;
        }
        at += extra;
        w.sent.push({ from: role, msg: copy, t: w.t });
        w.queue.push({ at, seq: w.seq++, to: role === 'host' ? 'guest' : 'host', msg: copy });
        return true;
      },
      rtt: () => w.lat.toGuest + w.lat.toHost,
      peerPresent: role === 'host' ? () => w.seesGuest : () => w.seesHost,
    });
    ref.tb = tb;
    return wrap(role, tb);
  }
  w.make = make;
  w.host = make('host');
  w.host.sync(); // main.js does this right after creating the host's game
  /** The guest is built from the host's `cfg`, then given the `state` that followed (main.js). */
  function receiveForGuest(msg) {
    if (w.guest) return w.guest.onMessage(msg);
    if (msg.t === 'state') w.pendingGuest.state = msg;
    else if (msg.t === 'cfg') {
      w.guest = make('guest', msg);
      if (w.pendingGuest.state) w.guest.applyState(w.pendingGuest.state);
      w.pendingGuest.state = null;
    }
  }
  /** Throw the guest away; the next `cfg` builds a new one (a reload). */
  w.dropGuest = () => {
    w.queue = w.queue.filter((m) => m.to !== 'host'); // the dead page's messages die with its connection
    w.guest = null;
    w.ev.guest = [];
    w.sample.guest = new Map();
    w.pendingGuest = { cfg: null, state: null };
    w.checked.guest = 0;
  };
  /** The host is thrown away and built again: both start from nothing. */
  w.restartAll = () => {
    w.queue.length = 0;
    w.dropGuest();
    w.ev.host = [];
    w.sample.host = new Map();
    w.host = make('host');
    w.host.sync();
  };
  w.cut = () => {
    w.linkUp = false;
    w.seesHost = false;
    w.seesGuest = false;
    w.queue.length = 0;
    w.host.onPeer('left');
    if (w.guest) w.guest.onPeer('left');
  };
  w.restore = () => {
    w.linkUp = true;
    w.seesHost = true;
    w.seesGuest = true;
    w.host.onPeer('rejoined');
    if (w.guest) w.guest.onPeer('rejoined');
  };
  function deliver() {
    w.queue.sort((a, b) => a.at - b.at || a.seq - b.seq);
    while (w.queue.length && w.queue[0].at <= w.t + 1e-9) {
      const m = w.queue.shift();
      if (m.to === 'host') w.host.onMessage(m.msg);
      else receiveForGuest(m.msg);
    }
  }
  w.step = () => {
    w.t += w.frame[0] + w.rng() * (w.frame[1] - w.frame[0]);
    deliver();
    for (const r of ['host', 'guest']) {
      const tb = w[r];
      if (!tb) continue;
      const sk = w.skip[r];
      if (sk && w.t >= sk[0] && w.t < sk[1]) continue;
      tb.tick(w.t);
    }
    if (w.firstLinkAt === null && w.host.linked && w.guest && w.guest.linked) w.firstLinkAt = w.t;
  };
  w.run = (maxMs, hook, done) => {
    const end = w.t + maxMs;
    while (w.t < end) {
      w.step();
      if (hook) hook();
      if (done && done()) return true;
    }
    return false;
  };
  w.advance = (ms) => w.run(ms);
  return w;
}

const evs = (w, role, type) => w.ev[role].filter((e) => e[0] === type);
const mevs = (w, role, copy, type) => w.ev[role].filter((e) => e[0] === 'm' && e[1].copy === copy && e[1].type === type);
const bothOver = (w) => w.host.phase === 'over' && w.guest && w.guest.phase === 'over';
const msgs = (w, t, from) => w.sent.filter((s) => s.msg.t === t && (!from || s.from === from));

// ---------------------------------------------------------------------------
// Scripted players

/** A shot from the library: 55 percent makes, 20 rim-outs, the rest misses. */
function pickShot(rng) {
  const r = rng();
  const set = r < 0.55 ? LIB.make : r < 0.75 ? LIB.rimout : LIB.miss;
  const s = (set.length ? set : LIB.make)[Math.floor(rng() * (set.length || LIB.make.length))];
  return { ...s };
}

/**
 * One frame of a player on `tb`: the coin when it can, then up to three shots a second: a ball
 * grabbed, held for a frame or three, flicked (or set down). `st` is the player's own notes.
 */
function playFrame(tb, st, rng, rate = 0.05) {
  if (tb.canCoin && rng() < 0.2) tb.coin();
  for (let i = st.held.length - 1; i >= 0; i--) {
    const h = st.held[i];
    h.wait--;
    if (h.wait > 0) continue;
    st.held.splice(i, 1);
    if (rng() < 0.08) tb.drop(h.id, 0, 0.1);
    else tb.shoot(h.id, pickShot(rng));
  }
  if (st.held.length < 2 && rng() < rate && tb.own.canGrab) {
    const g = tb.own.sim.grabbable();
    const id = g.find((x) => !st.held.some((h) => h.id === x));
    if (id !== undefined && tb.grab(id)) st.held.push({ id, wait: 1 + Math.floor(rng() * 3) });
  }
}
const newPlayer = () => ({ held: [] });

/** Both players on random timing until both results show (or maxMs). */
function playRound(w, rng, rate, maxMs = 150000) {
  const st = { host: newPlayer(), guest: newPlayer() };
  return w.run(maxMs, () => {
    for (const r of ['host', 'guest']) if (w[r]) playFrame(w[r], st[r], rng, rate);
  }, () => bothOver(w));
}

// ===========================================================================
// T10: cab.js is the old machine
// The recording was made BEFORE the duel options were added, from createMachine as copied out of
// play.js, and checked to be the same text and the same output as play.js's own copy.

function runOldScript(make, bonusBall = 0) {
  const tune = sanitizeTuning({ ...TUNING, bonusBall });
  // The recording is older than the bonus ball: its two new names (`bonus` on a verdict, `bonuses` in a
  // round) are left out of what is hashed, so with the rule off everything else must be what it was.
  const J = (v) => JSON.stringify(v, (k, x) => (k === 'bonus' || k === 'bonuses' ? undefined : x));
  const evsL = [];
  let m = null;
  m = make({ side: 0, tuning: tune, on: (type, data) => evsL.push([m ? m.tick : 0, type, data]) });
  const g = m.geo;
  const shots = [
    launch({ x: 0, y: 0.1, power: 1, aim: 0 }, g, tune),
    launch({ x: 0.1, y: 0.15, power: 1.02, aim: 0.01 }, g, tune),
    launch({ x: -0.12, y: 0.12, power: 0.8, aim: 0 }, g, tune),
    launch({ x: 0, y: 0.1, power: 1.3, aim: 0.2 }, g, tune),
  ];
  const log = [];
  let next = 0;
  let late = -1;
  const ids = [];
  const grabOne = () => {
    const gr = m.sim.grabbable();
    if (!gr.length) return -1;
    return m.grab(gr[0]) ? gr[0] : -1;
  };
  for (let t = 0; t < 7200; t++) {
    if (t === 100) log.push(['coin', m.coin()]);
    if (t === 101) log.push(['coin2', m.coin()]);
    if (t === 450) {
      const id = grabOne();
      log.push(['grabEarly', id]);
      ids.push(id);
    }
    if (t === 470 && ids.length) {
      log.push(['early', m.shoot(ids[0], shots[0])]);
      ids.length = 0;
    }
    if (m.stage === 'play' && t % 150 === 0) {
      const id = grabOne();
      if (id >= 0) log.push(['shot', t, id, m.shoot(id, shots[next++ % shots.length])]);
    }
    if (t === m.round.endTick - 3 && m.stage === 'play') {
      const id = grabOne();
      if (id >= 0) log.push(['edge', t, id, m.shoot(id, shots[0])]);
    }
    if (t === m.round.endTick - 2 && m.stage === 'play') {
      const id = grabOne();
      if (id >= 0) log.push(['edge2', t, id, m.shoot(id, shots[0])]);
    }
    if (t === m.round.endTick - 40 && m.stage === 'play') {
      const id = grabOne();
      late = id;
      log.push(['grabLate', id]);
    }
    if (t === m.round.endTick + 1 && late >= 0) log.push(['late', t, late, m.shoot(late, shots[0])]);
    m.step();
    if (m.stage === 'play' && t % 700 === 0) {
      const id = grabOne();
      if (id >= 0) {
        m.hold(id, 0, 0.2, 0.3);
        m.drop(id, 0.05, 0.2);
      }
    }
  }
  const state = J([m.sim.getState(), m.match.getState(), m.stage, m.inputs]);
  const types = {};
  for (const e of evsL) types[e[1]] = (types[e[1]] || 0) + 1;
  return {
    stateHash: fnv(state), evHash: fnv(J(evsL)), logHash: fnv(J(log)), nEv: evsL.length, types,
    stage: m.stage, tick: m.tick, score: m.round.score, inputs: m.inputs.length, log,
    bonuses: m.round.bonuses, bonusScored: evsL.filter((e) => e[1] === 'score' && e[2].res && e[2].id === BONUS_BALL).length,
  };
}

section('T10: cab.js is the old machine');
{
  const r = runOldScript(createMachine);
  // Frozen from play.js's createMachine, before cab.js gained anything; frozen again on 2026-12-17 for the
  // honest machine and real gravity (tuning.js), the same on every run.
  const FROZEN = {
    stateHash: 2728949576, evHash: 3684023040, logHash: 1121310665, nEv: 298, stage: 'over', tick: 7200, score: 39, inputs: 87,
    types: { coin: 1, gate: 1, count: 3, bounce: 197, tray: 29, start: 1, net: 17, score: 17, rim: 8, miss: 16, hot: 1, second: 5, end: 1, over: 1 },
  };
  check('the 60 s script ends in the frozen state', r.stateHash === FROZEN.stateHash, r.stateHash);
  check('...with the frozen event list', r.evHash === FROZEN.evHash && r.nEv === FROZEN.nEv, `${r.evHash} ${r.nEv}`);
  check('...and the frozen return values of coin, grab, shoot', r.logHash === FROZEN.logHash, r.logHash);
  check('...counts: score, inputs, stage, tick', r.score === FROZEN.score && r.inputs === FROZEN.inputs && r.stage === 'over' && r.tick === 7200);
  check('...event counts by type', sameJ(r.types, FROZEN.types), J(r.types));
  check('the early flick and the late flick were refused (set down)', r.log.some((l) => l[0] === 'early' && l[1] === 'dropped') && r.log.some((l) => l[0] === 'late' && l[3] === 'dropped'));
  check('a second coin was refused', r.log.some((l) => l[0] === 'coin2' && l[1] === false));
  check('the new members are off: no armed or settled event', !('armed' in r.types) && !('settled' in r.types));
  const on = runOldScript(createMachine, 1);
  check('the same script with the bonus ball on: one more point for each counted basket with that ball, nothing else moves',
    on.bonusScored > 0 && on.bonuses === on.bonusScored && on.score === FROZEN.score + on.bonusScored && on.logHash === FROZEN.logHash && on.nEv === FROZEN.nEv, `${on.score} ${on.bonuses} ${on.bonusScored}`);
}

// ---- the duel additions of cab.js, on their own ----
section('T10b: the duel machine (cab.js alone)');
{
  const mk = (extra = {}) => {
    const log = [];
    let m = null;
    m = createMachine({ side: 0, tuning: TUNE, duel: true, on: (type, data) => log.push([m.tick, type, data && data.r !== undefined ? data.r : null]), ...extra });
    return { m, log };
  };
  const { m, log } = mk();
  check('a duel machine: duel true, part 0, countTick -1', m.duel === true && m.part === 0 && m.countTick === -1);
  m.coin();
  check('coin() drops the gate only: no countdown, no armed round', m.stage === 'coin' && m.countTick === -1 && m.round.phase === 'idle');
  for (let i = 0; i < 400; i++) m.step();
  check('rolled once the balls have rolled; the stage waits in coin for ever', m.rolled === true && m.stage === 'coin' && m.sim.gateOpen);
  check('count() before a coin is in, or in the past, is refused', createMachine({ side: 0, tuning: TUNE, duel: true, on() {} }).count(500, 0) === false && m.count(m.tick, 0) === false);
  check('count(at, 1) in stage coin is refused (not an overtime)', m.count(m.tick + 10, 1) === false);
  check('count(at, 0) takes', m.count(m.tick + 10, 0) === true && m.countTick === m.tick + 10 && m.round.phase === 'countdown' && m.round.startTick === m.tick + 10 + COUNT_TICKS);
  check('...and a second count is refused', m.count(m.tick + 50, 0) === false);
  const armed = m.inputs.filter((e) => e.kind === 'count');
  check('...and it is logged as count { at, r }', armed.length === 1 && armed[0].at === m.countTick && armed[0].r === 0);
  // play: one make, then the horn
  let t0 = 0;
  while (m.stage !== 'play' && t0++ < 2000) m.step();
  check('the countdown ran and the clock started', m.stage === 'play' && m.round.phase === 'play');
  const id = m.sim.grabbable()[0];
  m.grab(id);
  check('a shot in the clock is a shot', m.shoot(id, MAKE) === 'shot');
  while (m.stage === 'play' || m.stage === 'done') m.step();
  check('after the horn it ends in "wait", never "over", and fired settled once', m.stage === 'wait' && log.filter((e) => e[1] === 'settled').length === 1 && !log.some((e) => e[1] === 'over'));
  check('canGrab is false in wait', m.canGrab === false);
  const st = JSON.parse(J(m.getState()));
  check('getState survives JSON and holds part, stage, countTick', st.stage === 'wait' && st.part === 0 && st.countTick === m.countTick && Array.isArray(st.held));
  check('count(at, 1) takes in wait (an overtime): part 1, armed again', m.count(m.tick + 5, 1) === true && m.part === 1 && m.stage === 'coin' && m.round.overtime === true);
  m.setState(st);
  check('setState restores it, with no events', m.stage === 'wait' && m.part === 0);
  m.finish();
  check('finish() sets over and fires it', m.stage === 'over' && log.some((e) => e[1] === 'over'));

  // A copy made by setState(JSON(getState())) carries on bit for bit.
  const a = mk();
  a.m.coin();
  for (let i = 0; i < 300; i++) a.m.step();
  a.m.count(a.m.tick + 20, 0);
  while (a.m.stage !== 'play') a.m.step();
  const gid = a.m.sim.grabbable()[0];
  a.m.grab(gid);
  a.m.shoot(gid, LIB.rimout[0] || MAKE);
  for (let i = 0; i < 60; i++) a.m.step();
  const b = mk();
  b.m.setState(JSON.parse(J(a.m.getState())));
  check('setState(JSON(getState())) gives the same hash', a.m.hash() === b.m.hash(), `${a.m.hash()} ${b.m.hash()}`);
  for (let i = 0; i < 1500; i++) {
    a.m.step();
    b.m.step();
  }
  check('...and 1500 steps later the same hash, stage and score', a.m.hash() === b.m.hash() && a.m.stage === b.m.stage && a.m.round.score === b.m.round.score);
  check('hash() is an unsigned 32-bit number that moves with the state', Number.isInteger(a.m.hash()) && a.m.hash() >= 0 && a.m.hash() < 2 ** 32 && a.m.hash() !== mk().m.hash());
  // the hash sees every field of every ball and of the round
  {
    const base = JSON.parse(J(a.m.getState()));
    const h0 = a.m.hash();
    const probe = mk().m;
    let blind = [];
    for (let bi = 0; bi < base.sim.balls.length; bi++) {
      for (let k = 0; k < base.sim.balls[bi].length; k++) {
        const st2 = JSON.parse(J(base));
        const v = st2.sim.balls[bi][k];
        st2.sim.balls[bi][k] = typeof v === 'boolean' ? !v : v + 0.5;
        probe.setState(st2);
        if (probe.hash() === h0) blind.push(`${bi}.${k}`);
      }
    }
    for (const key of ['startTick', 'endTick', 'score', 'baskets', 'shots', 'streak', 'bestStreak', 'swishes', 'banks', 'lastPoints', 'bonuses']) {
      const st2 = JSON.parse(J(base));
      st2.match.rounds[0][key] += 1;
      probe.setState(st2);
      if (probe.hash() === h0) blind.push('round.' + key);
    }
    const st3 = JSON.parse(J(base));
    st3.sim.tick += 1;
    probe.setState(st3);
    if (probe.hash() === h0) blind.push('tick');
    check('hash() changes with every one of the 31 fields of each of the 4 balls, every round field and the tick', blind.length === 0, blind.join(' '));
  }
  // apply: a replica replays the log
  const o = mk({ onInput: (e) => sent.push(e) });
  const sent = [];
  o.m.coin();
  for (let i = 0; i < 300; i++) o.m.step();
  o.m.count(o.m.tick + 20, 0);
  while (o.m.stage !== 'play') o.m.step();
  const oid = o.m.sim.grabbable()[0];
  o.m.grab(oid);
  o.m.shoot(oid, MAKE);
  const r2 = mk();
  const q = sent.filter((e) => e.kind !== 'gate').map((e) => JSON.parse(J(e)));
  let okApply = true;
  let qi = 0;
  while (r2.m.tick < o.m.tick) {
    while (qi < q.length && q[qi].tick === r2.m.tick) okApply = r2.m.apply(q[qi++]) && okApply;
    r2.m.step();
  }
  while (qi < q.length && q[qi].tick === r2.m.tick) okApply = r2.m.apply(q[qi++]) && okApply;
  check('apply() replays coin, count, grab and shoot onto a fresh machine: all taken', okApply && qi === q.length && q.length === 4, `${okApply} ${qi}/${q.length}`);
  check('...and the replica has the owner\'s hash', r2.m.hash() === o.m.hash());
  check('apply() of something the machine refuses is false', r2.m.apply({ kind: 'grab', id: 99 }) === false && r2.m.apply({ kind: 'nonsense' }) === false);
}

// ===========================================================================
// T1: equal scores, 200 rounds over seeds (T8, the ghost, is checked inside the first rounds)

section('T1: equal scores, 200 rounds');
const T1_ROUNDS = 200;
{
  const agg = {
    rounds: 0, over: 0, same: 0, ownScore: 0, repScore: 0, desync: 0, fixAfter: 0, mismatch: 0, checkedMin: 1e9,
    jsonLoss: 0, never: [], ties: 0, ots: 0, winners: [0, 0, 0], notLinked: 0, goOnce: 0, overOnce: 0, replayed: 0,
  };
  const ghost = { frames: 0, behind: 0, tooFar: 0, maxLead: 0, near: 0, nearFrames: 0, maxErr: 0 };
  for (let seed = 1; seed <= T1_ROUNDS; seed++) {
    const r = mulberry32(seed * 104729 + 17);
    const latHG = 5 + Math.floor(r() * 116);
    const latGH = 5 + Math.floor(r() * 116);
    const rate = 0.02 + r() * 0.06;
    const w = makeWorld({ seed, latHG, latGH, jit: 40, swap: 0.1 });
    const st = { host: newPlayer(), guest: newPlayer() };
    const watchGhost = seed <= 12;
    const ended = w.run(150000, () => {
      for (const role of ['host', 'guest']) if (w[role]) playFrame(w[role], st[role], r, rate);
      if (watchGhost && w.guest && w.host.phase === 'round' && w.host.linked) {
        for (const [tb, owner] of [[w.host, w.guest], [w.guest, w.host]]) {
          const far = tb.far;
          ghost.frames++;
          if (far.tick < tb.rep.tick) ghost.behind++;
          if (far.tick - tb.rep.tick > GHOST_MAX) ghost.tooFar++;
          ghost.maxLead = Math.max(ghost.maxLead, far.tick - tb.rep.tick);
        }
      }
    }, () => bothOver(w));
    w.advance(2600); // the replicas catch up
    agg.rounds++;
    if (!ended) {
      agg.never.push(seed);
      continue;
    }
    agg.over++;
    if (sameJ(w.host.result, w.guest.result)) agg.same++;
    else agg.never.push(`${seed}: results ${J(w.host.result)} ${J(w.guest.result)}`);
    const res = w.host.result;
    if (res.sc[0] === w.host.own.round.score && res.sc[1] === w.guest.own.round.score) agg.ownScore++;
    if (w.guest.rep.round.score === res.sc[0] && w.host.rep.round.score === res.sc[1]) agg.repScore++;
    else agg.never.push(`${seed}: replica scores ${w.guest.rep.round.score} ${w.host.rep.round.score} vs ${J(res.sc)}`);
    if (evs(w, 'host', 'desync').length + evs(w, 'guest', 'desync').length === 0) agg.desync++;
    if (w.firstLinkAt !== null && msgs(w, 'fix').every((s) => s.t <= w.firstLinkAt)) agg.fixAfter++;
    else agg.never.push(`${seed}: fix after link-up`);
    if (w.mismatch.host.length + w.mismatch.guest.length === 0) agg.mismatch++;
    agg.checkedMin = Math.min(agg.checkedMin, w.checked.host, w.checked.guest);
    if (w.jsonLoss.length === 0) agg.jsonLoss++;
    if (res.w === null) agg.ties++;
    agg.ots += res.ot;
    if (w.host.linked && w.guest.linked) agg.notLinked++;
    if (msgs(w, 'go', 'host').filter((s) => s.msg.r === 0).length === 1) agg.goOnce++;
    if (msgs(w, 'over', 'host').length === 1) agg.overOnce++;
  }
  const n = T1_ROUNDS;
  check(`all ${n} rounds end 'over' on both iPads`, agg.over === n, `${agg.over} (never: ${agg.never.slice(0, 3).join(' | ')})`);
  check('host.result deep-equals guest.result in every round', agg.same === n, agg.same);
  check("result.sc[s] equals machine s's owner's round.score in every round", agg.ownScore === n, agg.ownScore);
  check("...and, once the replica has caught up, the replica's", agg.repScore === n, agg.repScore);
  check("no 'desync' event in any round, on either iPad", agg.desync === n, agg.desync);
  check('no fix after the first link-up, in any round', agg.fixAfter === n, agg.fixAfter);
  check('the harness\'s own hash samples (every 600 ticks) never differ', agg.mismatch === n && agg.checkedMin >= 5, `rounds ok ${agg.mismatch}, fewest samples a round ${agg.checkedMin}`);
  check('every message survived JSON: no undefined, NaN or odd object in any of them', agg.jsonLoss === n);
  check('one go { r: 0 } and one over a round', agg.goOnce === n && agg.overOnce === n, `${agg.goOnce} ${agg.overOnce}`);
  check('both replicas stay linked to the end', agg.notLinked === n);
  console.log(`      (${agg.ties} draws, ${agg.ots} overtimes in all; ghost frames watched: ${ghost.frames})`);
  section('T8: the ghost (watched in the first 12 rounds of T1)');
  check('far.tick >= rep.tick on every frame', ghost.frames > 1000 && ghost.behind === 0, `${ghost.behind} of ${ghost.frames}`);
  check(`far.tick - rep.tick <= GHOST_MAX (${GHOST_MAX}) on every frame`, ghost.tooFar === 0, `max lead ${ghost.maxLead}`);
  check('...and the ghost does lead (max lead above 0)', ghost.maxLead > 0, ghost.maxLead);
}

// ===========================================================================
// More scripted players and helpers

/** Per-frame players that survive a table being replaced (a reload): notes are kept per table. */
function autoplay(w, rng, rate = 0.05) {
  const notes = new WeakMap();
  return () => {
    for (const r of ['host', 'guest']) {
      const tb = w[r];
      if (!tb) continue;
      const sk = w.skip[r];
      const rs = w.rest[r];
      if ((sk && w.t >= sk[0] && w.t < sk[1]) || (rs && w.t >= rs[0] && w.t < rs[1])) continue; // a hidden or resting player plays nothing
      if (!notes.has(tb)) notes.set(tb, newPlayer());
      playFrame(tb, notes.get(tb), rng, rate);
    }
  };
}
/** Play until `done()`, then say whether it came true. */
const playUntil = (w, play, done, maxMs = 150000) => w.run(maxMs, play, done);
const inPlay = (tb, s) => tb && tb.own.stage === 'play' && tb.own.tick - tb.own.round.startTick >= s * TPS;
const linkedBoth = (w) => !!(w.guest && w.host.linked && w.guest.linked);
const scoresRight = (w) => {
  const r = w.host.result;
  return !!r && r.sc[0] === w.host.own.round.score && r.sc[1] === w.guest.own.round.score;
};
/** Both tables are in attract on the same epoch, linked. */
const freshBoth = (w) => !!w.guest && w.host.phase === 'attract' && w.guest.phase === 'attract' && w.host.epoch === w.guest.epoch && linkedBoth(w);
/** Ticks of the machine's play (start to end) per part, from its 'm' events. */
function playTicks(w, role, copy) {
  const out = [];
  let start = null;
  for (const e of w.ev[role]) {
    if (e[0] !== 'm' || e[1].copy !== copy) continue;
    if (e[1].type === 'start') start = e[3];
    else if (e[1].type === 'end' && start !== null) {
      out.push(e[3] - start);
      start = null;
    }
  }
  return out;
}
/** The wall time (ms) tick k of this table's own machine happens at. */
const wallOf = (w, role, k) => w.createdAt[role] + (k * 1000) / TPS;
/** The extra points a basket with ball `id` scores. */
const bonusFor = (id) => (id === BONUS_BALL ? TUNE.bonusBall : 0);
const armedAt = (w, role) => mevs(w, role, 'own', 'armed').map((e) => e[1].data.at);

// ===========================================================================
// T2: the horn

section('T2: the horn');
{
  // (a) and (b): frames of 4 ms (never two ticks in a frame), so a shot lands on an exact tick.
  const w = makeWorld({ seed: 5, frame: [4, 4], latHG: 40, latGH: 40 });
  const note = { h: null, g: null, hres: null, gres: null, hEnd: 0, gEnd: 0 };
  w.run(150000, () => {
    for (const r of ['host', 'guest']) if (w[r] && w[r].canCoin) w[r].coin();
    const h = w.host;
    const g = w.guest;
    if (h.own.stage === 'play' && note.h === null && h.own.tick >= h.own.round.endTick - 200) {
      note.hEnd = h.own.round.endTick;
      const id = h.own.sim.grabbable()[0];
      if (h.grab(id)) note.h = id;
    }
    if (note.h !== null && note.hres === null && h.own.tick === note.hEnd - 2) note.hres = h.shoot(note.h, MAKE);
    if (g && g.own.stage === 'play' && note.g === null && g.own.tick >= g.own.round.endTick - 200) {
      note.gEnd = g.own.round.endTick;
      const id = g.own.sim.grabbable()[0];
      if (g.grab(id)) note.g = id;
    }
    if (note.g !== null && note.gres === null && g.own.tick === note.gEnd + 1) note.gres = g.shoot(note.g, MAKE);
  }, () => bothOver(w));
  w.advance(3000);
  const hostShot = w.sent.find((s) => s.from === 'host' && s.msg.t === 'in' && s.msg.a === 'shoot');
  const guestIn = w.sent.filter((s) => s.from === 'guest' && s.msg.t === 'in');
  const hostScores = mevs(w, 'host', 'own', 'score');
  const repScores = mevs(w, 'guest', 'rep', 'score');
  check('(a) a shot released 2 ticks before the horn went (shot) and was sent with that tick', note.hres === 'shot' && hostShot && hostShot.msg.k === note.hEnd - 2, J([note.hres, hostShot && hostShot.msg.k, note.hEnd]));
  check('(a) ...it dropped after the horn and scored on the owner', hostScores.length === 1 && hostScores[0][3] > note.hEnd, J(hostScores.map((e) => e[3])));
  check('(a) ...it scored on the replica too, at the same tick', repScores.length === 1 && repScores[0][3] === hostScores[0][3]);
  check('(a) ...and in the result (a hot basket, 3 for the host, 0 for the guest)', J(w.host.result) === J({ sc: [TUNE.hotBasket + bonusFor(note.h), 0], w: 0, ot: 0 }) && sameJ(w.host.result, w.guest.result), J(w.host.result));
  check('(b) a flick one tick after the horn is set down: shoot() says dropped', note.gres === 'dropped', note.gres);
  check('(b) ...no shoot input went out, a drop with that tick did', !guestIn.some((s) => s.msg.a === 'shoot') && guestIn.some((s) => s.msg.a === 'drop' && s.msg.k === note.gEnd + 1));
  check('(b) ...and no points', w.guest.own.round.score === 0 && w.guest.own.round.shots === 0);
  check('(d) each machine\'s play lasted exactly roundS * 120 ticks (own, and the other iPad\'s replica of it)',
    sameJ(playTicks(w, 'host', 'own'), [ROUND_TICKS]) && sameJ(playTicks(w, 'guest', 'own'), [ROUND_TICKS]) && sameJ(playTicks(w, 'host', 'rep'), [ROUND_TICKS]) && sameJ(playTicks(w, 'guest', 'rep'), [ROUND_TICKS]),
    J([playTicks(w, 'host', 'own'), playTicks(w, 'guest', 'own'), playTicks(w, 'host', 'rep'), playTicks(w, 'guest', 'rep')]));
  check('no desync', evs(w, 'host', 'desync').length + evs(w, 'guest', 'desync').length === 0);
}
{
  // (c) the `in` of a last-second shot held back 900 ms
  let holdSeen = 0;
  const w = makeWorld({
    seed: 6, frame: [4, 4],
    holdIn: (msg, role, world) => {
      if (role === 'host' && msg.t === 'in' && msg.a === 'shoot' && world.host.own.round.endTick - msg.k <= 30) {
        holdSeen++;
        return 900;
      }
      return 0;
    },
  });
  const note = { id: null, res: null, end: 0 };
  w.run(150000, () => {
    for (const r of ['host', 'guest']) if (w[r] && w[r].canCoin) w[r].coin();
    const h = w.host;
    if (h.own.stage === 'play' && note.id === null && h.own.tick >= h.own.round.endTick - 200) {
      note.end = h.own.round.endTick;
      const id = h.own.sim.grabbable()[0];
      if (h.grab(id)) note.id = id;
    }
    if (note.id !== null && note.res === null && h.own.tick === note.end - 2) note.res = h.shoot(note.id, MAKE);
  }, () => bothOver(w));
  const overAt = w.t;
  const inMsg = w.sent.find((s) => s.from === 'host' && s.msg.t === 'in' && s.msg.a === 'shoot');
  const repAtOver = w.guest.rep.round.score;
  w.advance(3000);
  check('(c) the last-second `in` was held back 900 ms on the link', holdSeen === 1 && note.res === 'shot');
  check('(c) the result is equal on both and has the basket', sameJ(w.host.result, w.guest.result) && w.host.result.sc[0] === TUNE.hotBasket + bonusFor(note.id), J(w.host.result));
  check('(c) the replica caught up later and has the same score; no desync, no fix after link-up', w.guest.rep.round.score === w.host.own.round.score && evs(w, 'host', 'desync').length + evs(w, 'guest', 'desync').length === 0 && msgs(w, 'fix').every((s) => s.t <= w.firstLinkAt), `rep when result showed ${repAtOver}`);
  check('(c) the result never used the replica: it showed while the replica still lacked the basket, or equal if it caught up first', repAtOver === 0 || repAtOver === w.host.own.round.score);
  check('(d) play lasted exactly roundS * 120 ticks on both machines', sameJ(playTicks(w, 'host', 'own'), [ROUND_TICKS]) && sameJ(playTicks(w, 'guest', 'own'), [ROUND_TICKS]));
}

// ===========================================================================
// T3: the start

section('T3: the start');
{
  const run = (seed, latHG, latGH) => {
    const goSnap = [];
    const w = makeWorld({
      seed, latHG, latGH,
      onEvent: (role, type, data, tb) => {
        if (role === 'host' && type === 'go' && data.r === 0) goSnap.push({ own: tb.own.stage, rep: tb.rep.stage, ownRolled: tb.own.rolled, repRolled: tb.rep.rolled, linked: tb.linked });
      },
    });
    const play = autoplay(w, mulberry32(seed), 0.04);
    playUntil(w, play, () => bothOver(w));
    return { w, goSnap };
  };
  const a = run(41, 40, 40);
  const hA = armedAt(a.w, 'host');
  const gA = armedAt(a.w, 'guest');
  const dA = Math.abs(wallOf(a.w, 'host', hA[0]) - wallOf(a.w, 'guest', gA[0]));
  check('lat 40 both ways: the two countdowns start within 25 ms of each other', dA <= 25, `${dA.toFixed(1)} ms`);
  const b = run(42, 5, 120);
  const hB = armedAt(b.w, 'host');
  const gB = armedAt(b.w, 'guest');
  const dB = Math.abs(wallOf(b.w, 'host', hB[0]) - wallOf(b.w, 'guest', gB[0]));
  check('lat 5 and 120: within 70 ms', dB <= 70, `${dB.toFixed(1)} ms`);
  const c = run(43, 120, 5);
  const dC = Math.abs(wallOf(c.w, 'host', armedAt(c.w, 'host')[0]) - wallOf(c.w, 'guest', armedAt(c.w, 'guest')[0]));
  check('lat 120 and 5: within 70 ms', dC <= 70, `${dC.toFixed(1)} ms`);
  console.log(`      (start differences: ${dA.toFixed(1)}, ${dB.toFixed(1)}, ${dC.toFixed(1)} ms)`);
  const all = [a, b, c];
  check('the host sent go { r: 0 } only with both machines in stage coin and rolled, and linked', all.every((x) => x.goSnap.length === 1 && x.goSnap[0].own === 'coin' && x.goSnap[0].rep === 'coin' && x.goSnap[0].ownRolled && x.goSnap[0].repRolled && x.goSnap[0].linked), J(all.map((x) => x.goSnap)));
  check('...and the guest took no countdown before that go (its armed event came after the go message arrived)', all.every((x) => {
    const go = x.w.sent.find((s) => s.msg.t === 'go');
    const arm = x.w.ev.guest.find((e) => e[0] === 'm' && e[1].type === 'armed');
    return go && arm && arm[2] > go.t;
  }));
  check('the countdown lasted exactly countdownS * 120 ticks before the clock on each machine', all.every((x) => {
    const arm = mevs(x.w, 'host', 'own', 'armed')[0][1].data;
    return arm.startTick - arm.at === COUNT_TICKS;
  }));
  // a coin with the peer away
  const w = makeWorld({ seed: 44 });
  w.run(5000, null, () => linkedBoth(w));
  check('(set-up) both linked, both can coin', linkedBoth(w) && w.host.canCoin && w.guest.canCoin);
  w.seesGuest = false;
  w.seesHost = false;
  check('the peer away: canCoin is false and coin() refuses, on both iPads', !w.host.canCoin && !w.guest.canCoin && w.host.coin() === false && w.guest.coin() === false && w.host.own.stage === 'attract');
  w.seesGuest = true;
  w.seesHost = true;
  check('the peer back: the coin goes in', w.host.coin() === true && w.host.own.stage === 'coin');
}

// ===========================================================================
// T4: overtime

section('T4: overtime');
{
  /** Everyone makes MAKE at the planned ticks after their own start: plan[part] = offsets. */
  const planned = (tb, st, plan) => {
    if (tb.canCoin) tb.coin();
    if (st.hold !== undefined) {
      tb.shoot(st.hold, MAKE);
      st.hold = undefined;
    }
    const o = tb.own;
    if (o.stage !== 'play') return;
    const offs = (plan[o.part] && plan[o.part][tb.seat]) || [];
    st.done = st.done || {};
    const n = st.done[o.part] || 0;
    if (n < offs.length && o.tick - o.round.startTick >= offs[n]) {
      const id = o.sim.grabbable()[0];
      if (id !== undefined && tb.grab(id)) {
        st.hold = id;
        st.done[o.part] = n + 1;
        (st.ids = st.ids || []).push({ part: o.part, id });
      }
    }
  };
  const run = (seed, plan) => {
    const w = makeWorld({ seed, jit: 10 });
    const st = { host: {}, guest: {} };
    w.run(300000, () => {
      for (const r of ['host', 'guest']) if (w[r]) planned(w[r], st[r], plan);
    }, () => bothOver(w));
    w.advance(2500);
    w.shotIds = { host: st.host.ids || [], guest: st.guest.ids || [] };
    return w;
  };
  const same = [600, 1200, 1800, 2400];
  const w = run(51, [[same, same], [[400], [400]], [[400], []]]);
  const fin = (role, r) => msgs(w, 'fin', role).filter((s) => s.msg.r === r).map((s) => s.msg.sc);
  check('both make the same shots: level after the round, so go { r: 1 } is sent, once', msgs(w, 'go', 'host').filter((s) => s.msg.r === 1).length === 1 && fin('host', 0)[0] === fin('guest', 0)[0] && fin('host', 0)[0] > 0, J([fin('host', 0), fin('guest', 0)]));
  check('...level again after overtime 1: go { r: 2 }, once, and no go { r: 3 }', msgs(w, 'go', 'host').filter((s) => s.msg.r === 2).length === 1 && fin('host', 1)[0] === fin('guest', 1)[0] && msgs(w, 'go', 'host').every((s) => s.msg.r <= 2));
  const otBasket = (role, part) => TUNE.basket + bonusFor(w.shotIds[role].find((e) => e.part === part).id);
  check('scores carry over, and the streak starts again: one basket is worth 2 (no lit bonus, plus the bonus ball\'s 1 if it was that ball) in overtime 1', fin('host', 1)[0] === fin('host', 0)[0] + otBasket('host', 1) && fin('guest', 1)[0] === fin('guest', 0)[0] + otBasket('guest', 1), J([fin('host', 0), fin('host', 1), fin('host', 2)]));
  check('...the round ended with the rim lit (streak of 4), so the restart is what kept it at 2', w.host.own.round.getState().bestStreak >= 4);
  check('a winner after overtime 2: ot 2 on both, the same result', w.host.result && w.host.result.ot === 2 && w.host.result.w === 0 && sameJ(w.host.result, w.guest.result) && scoresRight(w), J(w.host.result));
  check('...host ahead by exactly the one basket of overtime 2', w.host.result.sc[0] - w.host.result.sc[1] === otBasket('host', 2), J(w.host.result.sc));
  const want = [ROUND_TICKS, OT_TICKS, OT_TICKS];
  check('each machine played roundS * 120, then overtimeS * 120 twice', ['host', 'guest'].every((r) => ['own', 'rep'].every((c) => sameJ(playTicks(w, r, c), want))), J([playTicks(w, 'host', 'own'), playTicks(w, 'guest', 'own'), playTicks(w, 'host', 'rep'), playTicks(w, 'guest', 'rep')]));
  check('no desync, one `over` message', evs(w, 'host', 'desync').length + evs(w, 'guest', 'desync').length === 0 && msgs(w, 'over').length === 1);

  // level for ever: nobody shoots
  const d = run(52, []);
  const goR = msgs(d, 'go', 'host').map((s) => s.msg.r);
  check(`nobody scores: go for r 0, 1, 2, ${MAX_OVERTIMES}, each once`, sameJ(goR, [0, 1, 2, 3].slice(0, MAX_OVERTIMES + 1)), J(goR));
  check(`still level after ${MAX_OVERTIMES} overtimes: a draw, w null, ot ${MAX_OVERTIMES}, the same on both`, sameJ(d.host.result, { sc: [0, 0], w: null, ot: MAX_OVERTIMES }) && sameJ(d.host.result, d.guest.result), J(d.host.result));
  check('...and each overtime lasted overtimeS * 120 ticks on both', sameJ(playTicks(d, 'host', 'own'), [ROUND_TICKS, OT_TICKS, OT_TICKS, OT_TICKS]) && sameJ(playTicks(d, 'guest', 'own'), [ROUND_TICKS, OT_TICKS, OT_TICKS, OT_TICKS]));
}

// ===========================================================================
// T5: reloads and drops

section('T5: reload mid-round, drops');
{
  /** A fresh whole round on `w` from both in attract; true when it ended with equal results that match the owners. */
  const wholeRound = (w, play) => {
    const ended = playUntil(w, play, () => bothOver(w));
    w.advance(2500);
    return ended && sameJ(w.host.result, w.guest.result) && scoresRight(w);
  };
  const noDesync = (w) => evs(w, 'host', 'desync').length + evs(w, 'guest', 'desync').length === 0;

  // (a) the guest page is reloaded 12 s into a round
  {
    const w = makeWorld({ seed: 61, jit: 10 });
    const play = autoplay(w, mulberry32(61), 0.05);
    playUntil(w, play, () => inPlay(w.host, 12) && inPlay(w.guest, 12));
    const e0 = w.host.epoch;
    w.dropGuest();
    w.host.onMessage({ t: 'sync' }); // main.js forwards the reloaded guest's `sync`
    const voids = evs(w, 'host', 'void');
    check("(a) the host fires 'void' { why: 'reload' } and its epoch grew by one", voids.length === 1 && voids[0][1].why === 'reload' && w.host.epoch === e0 + 1, J(voids.map((v) => v[1])));
    check('(a) ...and shows the notice', evs(w, 'host', 'notice').some((n) => /starts over/.test(n[1].text)));
    w.run(8000, null, () => freshBoth(w));
    check('(a) the new guest was built from `cfg` and `state`: same epoch, both machines in attract, both linked', freshBoth(w) && w.host.own.stage === 'attract' && w.guest.own.stage === 'attract' && w.guest.epoch === e0 + 1);
    check('(a) coins again, a whole round, equal results', wholeRound(w, play));
    check('(a) no desync', noDesync(w));
  }
  // (b) the host page is reloaded: both are built again
  {
    const w = makeWorld({ seed: 62, jit: 10 });
    const play = autoplay(w, mulberry32(62), 0.05);
    playUntil(w, play, () => inPlay(w.host, 12) && inPlay(w.guest, 12));
    w.restartAll();
    w.run(8000, null, () => freshBoth(w));
    check('(b) both rebuilt: epoch 1 on both, attract, linked', freshBoth(w) && w.host.epoch === 1 && w.guest.epoch === 1);
    check('(b) a whole round, equal results', wholeRound(w, play) && noDesync(w));
  }
  // (c) a drop with no reload
  {
    const w = makeWorld({ seed: 63, jit: 10 });
    const play = autoplay(w, mulberry32(63), 0.05);
    playUntil(w, play, () => inPlay(w.host, 12) && inPlay(w.guest, 12));
    const e0 = w.host.epoch;
    w.cut();
    w.advance(2000);
    check('(c) while the peer is away: canCoin false, both replicas not linked', !w.host.canCoin && !w.guest.canCoin && !w.host.linked && !w.guest.linked);
    w.restore();
    const hv = evs(w, 'host', 'void');
    const gv = evs(w, 'guest', 'void');
    check("(c) both fire 'void' { why: 'left' }", hv.length === 1 && hv[0][1].why === 'left' && gv.length === 1 && gv[0][1].why === 'left', J([hv.map((v) => v[1]), gv.map((v) => v[1])]));
    playUntil(w, play, () => freshBoth(w), 8000);
    // the autoplay coins the moment it may, so a machine can already be at 'coin' in the frame the test stops on
    const fresh = (st) => st === 'attract' || st === 'coin';
    check('(c) the same epoch on both after (old + 1), both machines in attract (or just coined)', freshBoth(w) && w.host.epoch === e0 + 1 && fresh(w.host.own.stage) && fresh(w.guest.own.stage), J([w.host.epoch, w.guest.epoch, e0, w.host.own.stage, w.guest.own.stage]));
    check('(c) a whole round, equal results', wholeRound(w, play) && noDesync(w));
  }
  // (d) only the guest sees 'left'
  {
    const w = makeWorld({ seed: 64, jit: 10 });
    const play = autoplay(w, mulberry32(64), 0.05);
    playUntil(w, play, () => inPlay(w.host, 12) && inPlay(w.guest, 12));
    const e0 = w.host.epoch;
    w.seesHost = false;
    w.guest.onPeer('left');
    w.advance(500);
    w.seesHost = true;
    w.guest.onPeer('rejoined');
    w.advance(500);
    check("(d) the guest sent void; the host followed: 'void' { why: 'left' }, epoch + 1", msgs(w, 'void', 'guest').length >= 1 && evs(w, 'host', 'void').length === 1 && w.host.epoch === e0 + 1, J([msgs(w, 'void', 'guest').length, w.host.epoch, e0]));
    playUntil(w, play, () => freshBoth(w), 8000);
    check('(d) both in attract on the same epoch; a whole round follows with equal results', freshBoth(w) && wholeRound(w, play) && noDesync(w));
  }
  // (e) a drop while the result shows, then (f) a guest reloaded behind a result
  {
    const w = makeWorld({ seed: 65, jit: 10 });
    const play = autoplay(w, mulberry32(65), 0.05);
    check('(e) set-up: a round to its result', wholeRound(w, play));
    const res = J(w.host.result);
    const e0 = w.host.epoch;
    const voidsBefore = evs(w, 'host', 'void').length + evs(w, 'guest', 'void').length;
    w.cut();
    w.advance(2000);
    w.restore();
    w.advance(2500);
    check('(e) a drop while the result shows: both keep the same result, phase over and epoch', w.host.phase === 'over' && w.guest.phase === 'over' && J(w.host.result) === res && J(w.guest.result) === res && w.host.epoch === e0 && w.guest.epoch === e0);
    check("(e) ...no 'void' at all", evs(w, 'host', 'void').length + evs(w, 'guest', 'void').length === voidsBefore);
    check('(e) ...the replicas are linked again after the drop', linkedBoth(w));
    // (f) the guest page is reloaded now
    w.dropGuest();
    w.host.onMessage({ t: 'sync' });
    playUntil(w, play, () => w.guest && w.guest.epoch === e0 && linkedBoth(w), 8000);
    check("(f) a guest rebuilt behind a result is 'idle', with the result, and the host still shows it", w.guest.phase === 'idle' && J(w.guest.result) === res && w.host.phase === 'over' && w.host.epoch === e0);
    w.advance(1500);
    check('(f) ...and it cannot coin', w.guest.canCoin === false && w.guest.coin() === false && w.guest.own.stage === 'attract');
    w.host.again();
    w.advance(1500);
    check('(f) after the host\'s Play again it is in attract on the new epoch and can coin', w.guest.phase === 'attract' && w.guest.epoch === e0 + 1 && w.guest.canCoin === true);
    check('(f) a whole round after that', wholeRound(w, play) && noDesync(w));
  }
}

// ===========================================================================
// T6: rematch

section('T6: rematch');
{
  const w = makeWorld({ seed: 71, jit: 10 });
  const play = autoplay(w, mulberry32(71), 0.05);
  playUntil(w, play, () => bothOver(w));
  w.advance(1500);
  const reset = (tb) => tb.own.stage === 'attract' && tb.own.round.score === 0 && !tb.own.sim.gateOpen && tb.own.round.phase === 'idle';
  let e = w.host.epoch;
  w.guest.again();
  w.advance(1500);
  check("guest.again(): epoch + 1 on both, 'attract' on both, both machines reset, results cleared", w.host.epoch === e + 1 && w.guest.epoch === e + 1 && w.host.phase === 'attract' && w.guest.phase === 'attract' && reset(w.host) && reset(w.guest) && w.host.result === null && w.guest.result === null);
  check("...the host's replica of the guest's machine is reset too, and both linked", reset({ own: w.host.rep }) && reset({ own: w.guest.rep }) && linkedBoth(w));
  playUntil(w, play, () => bothOver(w));
  w.advance(1500);
  e = w.host.epoch;
  w.host.again();
  w.advance(1500);
  check("host.again(): epoch + 1 on both, 'attract' on both, both machines reset", w.host.epoch === e + 1 && w.guest.epoch === e + 1 && w.host.phase === 'attract' && w.guest.phase === 'attract' && reset(w.host) && reset(w.guest));
  // an again during a round
  playUntil(w, play, () => inPlay(w.host, 8) && inPlay(w.guest, 8));
  e = w.host.epoch;
  const hv = evs(w, 'host', 'void').length;
  const gv = evs(w, 'guest', 'void').length;
  w.guest.again();
  w.advance(1500);
  const hvs = evs(w, 'host', 'void').slice(hv);
  const gvs = evs(w, 'guest', 'void').slice(gv);
  check("an again during a round: 'void' { why: 'again' } on both, the epoch + 1, both attract", hvs.length === 1 && hvs[0][1].why === 'again' && gvs.length === 1 && gvs[0][1].why === 'again' && w.host.epoch === e + 1 && w.guest.epoch === e + 1 && reset(w.host) && reset(w.guest), J([hvs.map((v) => v[1]), gvs.map((v) => v[1])]));
  // an again with an old epoch
  e = w.host.epoch;
  const ph = evs(w, 'host', 'phase').length;
  w.host.onMessage({ t: 'again', e: e - 1 });
  w.advance(500);
  check('an again with an old e does nothing', w.host.epoch === e && w.guest.epoch === e && evs(w, 'host', 'phase').length === ph);
  check('the game is still playable after all that: a whole round, equal results', (playUntil(w, play, () => bothOver(w)), sameJ(w.host.result, w.guest.result) && scoresRight(w)));
}

// ===========================================================================
// T7: a hidden tab

section('T7: a hidden tab');
{
  const w = makeWorld({ seed: 81, jit: 10 });
  const play = autoplay(w, mulberry32(81), 0.05);
  playUntil(w, play, () => inPlay(w.host, 10) && inPlay(w.guest, 10));
  const t0 = w.t + 1;
  w.skip.guest = [t0, t0 + 3000];
  const jumps = [];
  let last = w.guest.own.tick;
  let ghostBad = 0;
  let frames = 0;
  playUntil(w, () => {
    play();
    if (w.guest.own.tick !== last) {
      jumps.push(w.guest.own.tick - last);
      last = w.guest.own.tick;
    }
    if (w.host.linked) {
      frames++;
      if (w.host.far.tick - w.host.rep.tick > GHOST_MAX || w.host.far.tick < w.host.rep.tick) ghostBad++;
    }
  }, () => bothOver(w));
  w.advance(2500);
  const big = Math.max(...jumps);
  check('the hidden guest\'s next tick() stepped about 3 s of ticks at once (no pause)', big >= 355 && big <= 385, `${big} ticks`);
  check('its horn came at the right tick: play lasted exactly roundS * 120 on both machines and both replicas', ['host', 'guest'].every((r) => ['own', 'rep'].every((c) => sameJ(playTicks(w, r, c), [ROUND_TICKS]))), J([playTicks(w, 'guest', 'own'), playTicks(w, 'host', 'rep')]));
  check('the results are equal and match the owners', sameJ(w.host.result, w.guest.result) && scoresRight(w), J(w.host.result));
  check('no desync, no void, nothing left', evs(w, 'host', 'desync').length + evs(w, 'guest', 'desync').length + evs(w, 'host', 'void').length + evs(w, 'guest', 'void').length === 0);
  check('meanwhile host.far.tick - host.rep.tick stayed within 0..GHOST_MAX', frames > 500 && ghostBad === 0, `${ghostBad} of ${frames}`);
}

// ===========================================================================
// T8: the ghost against the owner's true tick, and the ghost never touching the truth

section('T8: the ghost, steady link');
{
  const trace = (ghostMax) => {
    const w = makeWorld({ seed: 91, latHG: 40, latGH: 40, ghostMax });
    const play = autoplay(w, mulberry32(91), 0.05);
    const tr = { host: [], guest: [] };
    let maxErr = 0;
    let n = 0;
    playUntil(w, () => {
      play();
      for (const [role, other] of [['host', 'guest'], ['guest', 'host']]) {
        const tb = w[role];
        if (!tb || !w[other]) continue;
        const far = tb.far; // asking for it builds it
        tr[role].push(tb.rep.tick, tb.rep.hash());
        if (tb.linked && tb.rep.stage === 'play') {
          n++;
          maxErr = Math.max(maxErr, Math.abs(far.tick - w[other].own.tick));
        }
      }
    }, () => bothOver(w));
    return { w, tr, maxErr, n };
  };
  const on = trace(undefined);
  check('with steady lat 40 the ghost is within 3 ticks of the owner\'s true tick', on.n > 1000 && on.maxErr <= 3, `max ${on.maxErr} over ${on.n} frames`);
  const off = trace(0);
  check('with GHOST_MAX 0 the far machine is the replica itself, tick for tick', off.n > 1000 && off.maxErr > 3);
  check('the replicas\' hashes are the same with the ghost on and with GHOST_MAX 0 (every frame, both iPads)', sameJ(on.tr.host, off.tr.host) && sameJ(on.tr.guest, off.tr.guest) && on.tr.host.length > 2000, `${on.tr.host.length / 2} frames`);
  check('...and the results are the same', sameJ(on.w.host.result, off.w.host.result));
}

// ===========================================================================
// T9: repair

section('T9: repair');
{
  const w = makeWorld({ seed: 101, jit: 10, sampleMod: 120 });
  const play = autoplay(w, mulberry32(101), 0.05);
  playUntil(w, play, () => inPlay(w.host, 10) && inPlay(w.guest, 10));
  const hit = w.t;
  // The guest's player rests for two seconds: a grab or a shot would put the ball back where the
  // owner has it, which heals the damage before the next hash comes round.
  w.rest.guest = [hit, hit + 2000];
  // One field of one ball of the host's replica of the guest's machine: a ball that is on the
  // table (a lost ball's place is thrown away when it comes back, a held ball's when it is shot).
  const victim = w.host.rep.sim.balls.find((b) => b.st === 1) || w.host.rep.sim.balls[0];
  victim.x += 0.05;
  const got = playUntil(w, play, () => evs(w, 'host', 'desync').length > 0, 4000);
  const dsAt = w.t;
  const fixes = msgs(w, 'fix', 'host').filter((s) => s.t >= hit);
  check("the hash catches it within a second or so: 'desync' on the host for the guest's machine", got && dsAt - hit < 1300 && evs(w, 'host', 'desync')[0][1].seat === 1, `${(dsAt - hit).toFixed(0)} ms`);
  check('...a fix goes out at once, and the guest answers with a snap', fixes.length >= 1 && fixes[0].t <= dsAt + 1);
  playUntil(w, play, () => w.host.linked, 2500);
  check('...and the replica is linked again within 2.5 s of the desync', w.host.linked && w.t - dsAt <= 2500, `${(w.t - dsAt).toFixed(0)} ms`);
  const snaps = msgs(w, 'snap', 'guest').filter((s) => s.t >= dsAt - 1);
  check('...by a snap of the guest\'s machine', snaps.length >= 1);
  const c0 = w.checked.host;
  const m0 = w.mismatch.host.length;
  w.advance(2500);
  check('after the repair the hashes agree again: at least two more samples, none differ', w.checked.host >= c0 + 2 && w.mismatch.host.length === m0, `${w.checked.host - c0} samples, ${w.mismatch.host.length - m0} differ`);
  playUntil(w, play, () => bothOver(w));
  w.advance(2500);
  check('exactly one desync in all, none on the guest', evs(w, 'host', 'desync').length === 1 && evs(w, 'guest', 'desync').length === 0);
  check('the result is still equal and right: it never used the replica', sameJ(w.host.result, w.guest.result) && scoresRight(w), J(w.host.result));
  check('the repaired replica ends with the owner\'s score', w.host.rep.round.score === w.guest.own.round.score);
}

// ===========================================================================
// T11: cfg

section('T11: cfg');
{
  const w = makeWorld({ seed: 111, jit: 10 });
  const play = autoplay(w, mulberry32(111), 0.05);
  playUntil(w, play, () => inPlay(w.host, 10) && inPlay(w.guest, 10));
  const hh = w.host.own.stage;
  const e0 = w.host.epoch;
  const cfgN = msgs(w, 'cfg', 'host').length;
  const world = { W: 900, H: 1180, G: 96 };
  w.host.requestCfg(world, null);
  w.advance(500);
  const cm = msgs(w, 'cfg', 'host').slice(cfgN);
  check('requestCfg({ W, H, G }) mid-round: one cfg message with the world and the tuning, the guest has the new world', cm.length === 1 && cm[0].msg.W === 900 && cm[0].msg.G === 96 && sameJ(cm[0].msg.tuning, w.host.tuning) && sameJ(w.guest.cfg, world) && sameJ(w.host.cfg, world));
  check("...the guest's table fired 'cfg' once", evs(w, 'guest', 'cfg').length === 1 && evs(w, 'host', 'cfg').length === 1);
  check('...and no machine changed: still the same round, epoch, stage and phase on both', w.host.epoch === e0 && w.guest.epoch === e0 && w.host.phase === 'round' && w.guest.phase === 'round' && w.host.own.stage === hh && w.guest.own.stage === 'play');
  // a tuning change in the middle of a round
  const t30 = { ...w.host.tuning, roundS: 30 };
  w.host.requestCfg(null, t30);
  w.advance(800);
  check('requestCfg(null, tuning) mid-round is held: the tuning is unchanged on both, no new game, nothing sent', w.host.tuning.roundS === TUNE.roundS && w.guest.tuning.roundS === TUNE.roundS && w.host.epoch === e0 && msgs(w, 'cfg', 'host').length === cfgN + 1);
  playUntil(w, play, () => w.host.phase === 'over');
  const overT = w.t;
  w.advance(1500);
  const cm2 = msgs(w, 'cfg', 'host').slice(cfgN + 1);
  check('when the round ends it goes out in one cfg message, and starts a new game on both with the same tuning', cm2.length === 1 && cm2[0].msg.tuning.roundS === 30 && cm2[0].t >= overT - 1 && w.host.epoch === e0 + 1 && w.guest.epoch === e0 + 1 && w.host.tuning.roundS === 30 && w.guest.tuning.roundS === 30 && sameJ(w.host.tuning, w.guest.tuning), J([cm2.length, w.host.epoch, w.guest.epoch, w.guest.tuning.roundS]));
  check("...both are in attract, with the new world and tuning, a 'void' did not fire (nothing was under way)", w.host.phase === 'attract' && w.guest.phase === 'attract' && evs(w, 'host', 'void').length === 0 && evs(w, 'guest', 'void').length === 0);
  const first = w.host.result;
  playUntil(w, play, () => bothOver(w));
  w.advance(2500);
  check('the next round runs on the new tuning on both machines: 30 s, exactly', ['host', 'guest'].every((r) => ['own', 'rep'].every((c) => sameJ(playTicks(w, r, c).slice(-1), [30 * TPS]))), J([playTicks(w, 'host', 'own'), playTicks(w, 'guest', 'rep')]));
  check('...with equal results and no desync', sameJ(w.host.result, w.guest.result) && scoresRight(w) && evs(w, 'host', 'desync').length + evs(w, 'guest', 'desync').length === 0 && first !== undefined);
}

// ===========================================================================
// T12: scenes (CONTRACT-scenes.md): one scene for both iPads, the host decides

section('T12: scenes');
{
  check('LOOKS is Classic, Retro, Cosmic and theme.js has a scene for each', sameJ(LOOKS, ['Classic', 'Retro', 'Cosmic']) && SCENES.length === 3 && SCENES.every((sc, i) => sc.name === LOOKS[i]));
  check('pickLook: a scene given wins over the saved one; a bad one falls back to the saved; nothing is Classic', pickLook(2, 1) === 2 && pickLook(0, 2) === 0 && pickLook(undefined, 1) === 1 && pickLook(9, 2) === 2 && pickLook(undefined, 7) === 0 && pickLook(null, null) === 0 && pickLook(1.5, '2') === 2);

  // the scene travels host to guest in `cfg`
  const w = makeWorld({ seed: 121, look: 2 });
  w.advance(600);
  const cfgs = msgs(w, 'cfg', 'host');
  check('the host\'s cfg message carries look', cfgs.length >= 1 && cfgs.every((m) => m.msg.look === 2), J(cfgs.map((m) => m.msg.look)));
  check('the guest is built in the host\'s scene (its table starts with cfg.look)', w.guest && w.guest.look === 2 && w.host.look === 2);

  // a guest's choice reaches the host, which tells both
  const before = msgs(w, 'cfg', 'host').length;
  const sentLook = w.guest.askLook(1);
  w.advance(500);
  check('askLook(1) on the guest sends { t: "look", look: 1 } and the host takes it', sentLook === true && msgs(w, 'look', 'guest').length === 1 && msgs(w, 'look', 'guest')[0].msg.look === 1 && w.host.look === 1);
  check('the host answers with a cfg that carries the new scene, and both end on the same scene', msgs(w, 'cfg', 'host').length === before + 1 && msgs(w, 'cfg', 'host').slice(-1)[0].msg.look === 1 && w.guest.look === 1 && w.host.look === w.guest.look);
  check("both tables fired 'look' once", evs(w, 'host', 'look').length === 1 && evs(w, 'guest', 'look').length === 1 && evs(w, 'guest', 'look')[0][1].look === 1);
  check('a bad scene is refused on both sides (guest will not send, host ignores a forged one)', w.guest.askLook(7) === false && w.host.setLook(-1) === false && w.guest.setLook(2) === false && (w.host.onMessage({ t: 'look', look: 9 }), w.host.look === 1));
  check('the host can set it itself: applied at once, one cfg to the guest', (() => { const n = msgs(w, 'cfg', 'host').length; const ok = w.host.setLook(0); w.advance(300); return ok && w.host.look === 0 && w.guest.look === 0 && msgs(w, 'cfg', 'host').length === n + 1; })());

  // a scene change in the middle of a round touches no clock, score or ball
  const run = (change) => {
    const x = makeWorld({ seed: 122, look: 0 });
    const play = autoplay(x, mulberry32(122), 0.05);
    playUntil(x, play, () => inPlay(x.host, 12) && inPlay(x.guest, 12));
    const snap = () => ({ tick: x.host.own.tick, hash: x.host.own.hash(), score: x.host.own.round.score, stage: x.host.own.stage, balls: J(x.host.own.sim.getState()), rep: x.host.rep.hash(), epoch: x.host.epoch });
    let moved = null;
    if (change) {
      const a = snap();
      x.guest.askLook(1);
      x.host.setLook(2);
      const b = snap();
      moved = sameJ(a, b);
    }
    playUntil(x, play, () => bothOver(x));
    x.advance(2500);
    return { x, moved };
  };
  const A = run(true);
  const B = run(false);
  check('the call itself leaves the tick, the hash, the score, the balls and the epoch exactly as they were', A.moved === true);
  check('...and the round plays out the same as one with no change: same result, same final hash, same epoch, no desync, no void', sameJ(A.x.host.result, B.x.host.result) && A.x.host.own.hash() === B.x.host.own.hash() && A.x.host.epoch === B.x.host.epoch && sameJ(A.x.guest.result, A.x.host.result) && evs(A.x, 'host', 'desync').length + evs(A.x, 'guest', 'desync').length === 0 && evs(A.x, 'host', 'void').length === 0, J([A.x.host.result, B.x.host.result]));
  check('...and both iPads ended on the same scene (the host applies a guest\'s ask when it arrives, so the later word wins)', A.x.host.look === A.x.guest.look && A.x.host.look === 1, J([A.x.host.look, A.x.guest.look]));
}

// ===========================================================================
// T13: the bonus ball on two iPads

section('T13: the bonus ball');
{
  const run = (seed, { bonusBall = 1, repair = false } = {}) => {
    const tuning = sanitizeTuning({ ...TUNING, bonusBall });
    const w = makeWorld({ seed, tuning, jit: 20, swap: 0.05 });
    const play = autoplay(w, mulberry32(seed), 0.05);
    let repaired = false;
    w.run(150000, () => {
      play();
      // both ask for a snapshot mid-round, once a bonus basket is on the board: the replica is rebuilt from it
      if (repair && !repaired && w.guest && w.host.own.round.bonuses > 0 && w.guest.own.round.bonuses > 0) {
        repaired = true;
        w.host.resync();
        w.guest.resync();
      }
    }, () => bothOver(w));
    w.advance(2600);
    return { w, repaired };
  };
  const desyncs = (w) => evs(w, 'host', 'desync').length + evs(w, 'guest', 'desync').length;
  const agree = (w) => {
    const h = w.host;
    const g = w.guest;
    return (
      sameJ(h.result, g.result) && h.result.sc[0] === h.own.round.score && h.result.sc[1] === g.own.round.score &&
      sameJ(h.own.round.stats(), g.rep.round.stats()) && sameJ(g.own.round.stats(), h.rep.round.stats())
    );
  };
  let total = 0;
  let allAgree = true;
  let allQuiet = true;
  for (let seed = 131; seed <= 142; seed++) {
    const { w } = run(seed);
    total += w.host.own.round.bonuses + w.guest.own.round.bonuses;
    allAgree = agree(w) && allAgree;
    allQuiet = desyncs(w) === 0 && allQuiet;
  }
  check('12 rounds with bonus baskets in them: both tables agree on the result, each score and each count of bonus baskets', allAgree && total > 12, `${total} bonus baskets`);
  check('...with no desync', allQuiet);
  const on = run(131).w;
  const off = run(131, { bonusBall: 0 }).w;
  check('the same seed with bonusBall 0: the same shots, lower scores by the bonus baskets, no bonus counted',
    off.host.own.round.bonuses === 0 && off.host.own.round.shots === on.host.own.round.shots &&
    on.host.own.round.score - off.host.own.round.score === on.host.own.round.bonuses &&
    on.guest.own.round.score - off.guest.own.round.score === on.guest.own.round.bonuses,
    J([on.host.result, off.host.result]));
  const R = run(133, { repair: true });
  check('a snapshot taken mid-round after bonus baskets keeps them: the rebuilt replicas agree to the end', R.repaired && agree(R.w) && desyncs(R.w) === 0 && R.w.host.own.round.bonuses > 0, J(R.w.host.result));
}

console.log('\nchecks per section:');
for (const [k, [n, f]] of Object.entries(tally)) console.log(`  ${k.split(':')[0].padEnd(5)} ${String(n - f).padStart(3)} of ${String(n).padStart(3)}  ${k}`);
console.log(`\n${checks - failures} of ${checks} checks passed (${Date.now() - T0} ms)`);
process.exit(failures ? 1 : 0);
