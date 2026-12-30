// Skee Ball in 3D on two iPads: one device's copy of the game. Turn flow, the host / guest messages
// and the table's turn, with no DOM, so tools/recroom-skee3d-duo-test.mjs can run two of them against
// each other under plain node. See docs/rec-room/CONTRACT-skee3d.md section 10.
//
// The match is the classic game's (games/alley/rules.js `createMatch`): nine balls each, the other
// seat's run, a one-ball tie-break while the totals are level. With `ritual` (the two-iPad machine as
// built since CONTRACT-skee3d.md section 11) a run starts as the classic's does: the roller drops the
// dime and pulls the lever, and the `prep` message tells the other iPad how far they have got (the
// classic table's own message). Without it there is no coin and no lever, and every run starts ready.
//
// The ball is NOT stepped on both iPads. sim.js is deterministic on one machine (a fixed step, a seeded
// generator) but uses sin, cos and exp, which two engines may round differently, and a ring's rim turns
// a rounding error into a different pocket. So the ROLLER'S device runs the ball (the sim) and is the
// only one that does. It tells the other iPad what the ball does about 20 times a second (its place,
// its turn, how it is moving, the sounds it made) and the other draws it a tenth of a second behind,
// between those samples. The pocket is the roller's word: it sends `end` (resent until it is
// acknowledged), the host puts the score in the match, and the host's `state` (sent at every change and
// as a heartbeat) carries the match, so a scoreboard cannot disagree for longer than the next state.
// A message that is late, lost, twice or out of order costs at most a hiccup in the picture:
//   - `roll` and `ball` carry the ball's number `n` and a counter `k`; an older one is dropped;
//   - `end` is counted once per ball number (the host counts the roll too if it never saw it);
//   - a `state` older than the last one seen is dropped; and a roller does not take a state that is
//     older than its own last ball (the host has not yet heard of it).
// If the roller's device goes quiet in the middle of a ball, the host picks the ball up from the last
// full snapshot it was sent (every half second) and plays it out itself (a new `gen`); a guest's late
// message of the old `gen` is refused and answered with a `state`.
//
//   const table = createSkeeTable({ mode, cfg, geo, tuning, send, rtt, peerPresent, random, now, on });
//   table.tick(now)            every frame (and from a timer while the tab is hidden)
//   table.roll(launch)         a flick from this device (sim.roll's `{ pos, vel, spin }`)
//   table.onMessage(msg)       a game message from the other device

import { createSim, DT } from './sim.js';
import { createMatch, pocketValue } from '../alley/rules.js';

/** The views a two-iPad picture can have (duocam.js DUO_VIEWS). */
export const DUO_VIEW_NAMES = Object.freeze(['classic', 'stand', 'top']);
const isView = (v) => DUO_VIEW_NAMES.includes(v);

export const HOLD_MS = 1400; // the score holds after a run's last ball (as the classic table)
export const SPIN_MS = 1000;
export const BALL_MS = 50; // the roller says what the ball does this often
export const SNAP_EVERY = 10; // and sends a full snapshot every this many messages (half a second)
export const DELAY_S = 0.1; // the watcher draws the ball this far behind the newest news
export const SINK_MS = 700; // after a run's last ball is decided, the table waits this long before the hold
export const HEARTBEAT_MS = 1500; // the host says everything this often
export const HOST_QUIET_MS = 1000; // the host takes a guest's ball over after this much silence
export const END_RESEND_MS = 400;
export const END_TRIES = 12;
const SPIN_DELAY_MAX_MS = 150;
const BACK_CLEAR_MS = 600; // a ball that came back goes to the hand this long after (as the one-iPad runner)
const DROP_CLEAR_MS = 450; // a ball that dropped is cleared this long after
const GAP_RESET_MS = 400;
const MAX_CATCHUP_S = 3;
const TRACK_KEEP = 80; // samples kept by the watcher
const TRACK_QUIET_S = 3; // a watched ball with no news for this long is let go
const SYNC_GAP_MS = 500;
const GUEST_QUIET_MS = 2500;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const defaultNow = () => performance.now();
const finite = (...ns) => ns.every((n) => typeof n === 'number' && Number.isFinite(n));
const r5 = (v) => Math.round(v * 1e5) / 1e5;
const r3 = (v) => Math.round(v * 1e3) / 1e3;
const arr = (a, n) => Array.isArray(a) && a.length >= n && a.every((x) => typeof x === 'number' && Number.isFinite(x));

/**
 * @param {object} o
 * @param {'host'|'guest'} o.mode
 * @param {{W:number,H:number,G:number}} o.cfg the world (a guest passes the host's)
 * @param {object} o.geo skee3d `geometry(tuning)`
 * @param {object} [o.tuning] the same tuning the geometry was made from (for the sim)
 * @param {number} [o.seed] the sim's seed
 * @param {(msg: object) => boolean} [o.send]
 * @param {() => number|null} [o.rtt]
 * @param {() => boolean} [o.peerPresent]
 * @param {() => number} [o.random]
 * @param {() => number} [o.now]
 * @param {(type: string, data?: object) => void} [o.on]
 * @param {boolean} [o.ritual] the coin and the lever start each run (section 11)
 * @param {string} [o.view] the view a new table starts with (one of DUO_VIEW_NAMES; default 'stand')
 * @param {number} [o.look] the scene it starts in (theme.js LOOKS: 0 Classic, 1 Cosmic; default 0)
 */
export function createSkeeTable(o) {
  const mode = o.mode === 'guest' ? 'guest' : 'host';
  const authority = mode === 'host';
  const ownSeat = authority ? 0 : 1;
  const random = typeof o.random === 'function' ? o.random : Math.random;
  const clock = typeof o.now === 'function' ? o.now : defaultNow;

  function send(msg) {
    if (typeof o.send !== 'function') return false;
    try {
      return !!o.send(msg);
    } catch {
      return false;
    }
  }
  function emit(type, data) {
    if (typeof o.on !== 'function') return;
    try {
      o.on(type, data);
    } catch (err) {
      if (typeof console !== 'undefined') console.error(err);
    }
  }
  const peerHere = () => typeof o.peerPresent !== 'function' || !!o.peerPresent();

  let cfg = { W: o.cfg.W, H: o.cfg.H, G: o.cfg.G };
  const geo = o.geo;
  const sim = createSim({ geo, tuning: o.tuning, seed: o.seed != null ? o.seed : 1 });
  const match = createMatch({ players: 2, firstSeat: authority ? (random() < 0.5 ? 0 : 1) : 0 });
  const ritual = !!o.ritual;
  /** No coin and no lever (without `ritual`): every run starts ready. With it the roller works them (a tie ball needs neither). */
  const complete = () => (ritual ? false : match.mergePrep({ coin: true, racked: match.game.balls }));
  complete();
  const angleFor = (seat) => (seat === 0 ? 0 : Math.PI);

  let phase = 'roll'; // 'roll' | 'hold' | 'spin' | 'over'
  let facing = match.turn; // the seat the table faces
  let angle = angleFor(facing); // the table's turn now (radians; exactly 0 or pi at rest)
  let epoch = 0; // counts matches on this table
  let gen = 0; // counts the times the host has taken a guest's ball over
  let spin = null; // { from, to, startMs, durMs } while the table is turning
  let holdUntil = 0;
  let calibOn = false;
  let view = isView(o.view) ? o.view : 'stand'; // the picture's view, one for both iPads (the host's word)
  let look = o.look === 1 ? 1 : 0; // the scene, one for both iPads (the host's word)
  let waiting = false; // guest: the host is still playing out a ball it took over
  let peerAway = false; // host: the guest has left
  let stateSeq = 0; // host: numbers its states
  let lastSeq = -1; // guest: the newest state taken
  let lastHeartbeat = clock();
  let lastTick = clock();
  let lastSyncAt = -1e9;

  // The ball. `curN` is the highest ball number known in this match; `live` the ball this device's sim runs.
  let curN = 0;
  let live = null; // { n, sentAt, k, ev: [], snapAt } while this device's sim runs a ball
  let hostRun = false; // host: it is playing out a guest's ball it took over
  let myMaxN = 0; // the highest ball number this device rolled
  const rolled = new Set(); // ball numbers counted into the match on this device
  const ended = new Map(); // ball number -> { how, ring, value } the result
  let lastRes = null; // { n, how, ring, value } the newest result known
  let lastEndAt = 0; // the clock when the newest result was known
  let unacked = null; // { msg, tries, at } the roller's `end`, resent until the other iPad has it
  let track = null; // watcher: the ball the other iPad runs
  let acc = 0; // sim time owed, seconds
  const pose = { p: [0, 0, 0], q: [0, 0, 0, 1], v: [0, 0, 0], st: 'lane', n: 0, live: false, mine: false };
  let nextSerial = 1;

  const localSeat = () => ownSeat;
  /** This device steps the ball: the roller's, or the host after a take-over. */
  const isDriver = () => hostRun || (!waiting && match.turn === ownSeat);

  // -------------------------------------------------------------------------
  // Messages out

  const cfgMsg = () => ({ t: 'cfg', game: 'alley', style: 1, W: cfg.W, H: cfg.H, G: cfg.G, view, look });

  function ballNow() {
    // The newest thing known about a ball this device runs (for a `state`).
    if (!live || !sim.ball) return null;
    const b = sim.ball;
    return { n: live.n, k: live.k, tm: r5(sim.time), p: b.p.map(r5), q: b.q.map(r5), v: b.v.map(r3), st: b.state, snap: sim.snapshot() };
  }

  function stateMsg() {
    const now = clock();
    return {
      t: 'state',
      epoch,
      gen,
      seq: ++stateSeq,
      phase,
      facing,
      match: match.getState(),
      spin: spin ? { from: spin.from, to: spin.to, elapsed: now - spin.startMs, dur: spin.durMs } : null,
      calib: calibOn ? 1 : 0,
      view,
      look,
      wait: hostRun,
      n: curN,
      res: lastRes,
      ago: lastRes ? Math.max(0, Math.round(now - lastEndAt)) : 0,
      ball: authority ? ballNow() : null,
    };
  }

  /** Host: bring the guest fully up to date. */
  function sync() {
    if (!authority) return;
    send(cfgMsg());
    send(stateMsg());
    lastHeartbeat = clock();
  }

  const current = (m) => m.e === epoch && m.g === gen;

  // -------------------------------------------------------------------------
  // Results: counted once per ball number

  /** Put the roll into the match (once per ball number). */
  function countRoll(n) {
    if (rolled.has(n)) return;
    rolled.add(n);
    match.onRoll();
  }

  /**
   * A ball's result goes into the match (once per ball number). Returns true the first time. The roll is
   * counted first if this device never saw it.
   */
  function countResult(n, res, now) {
    if (ended.has(n)) return false;
    countRoll(n);
    // what the pocket pays this ball: Cosmic's ninth, the sun, twice its number. The host's sum is the one that counts.
    if (res.how === 'drop') res.pays = pocketValue(res.value, match.game.played, match.game.balls, look);
    ended.set(n, res);
    if (res.how === 'drop') match.onScore(res.pays);
    else match.onBack();
    lastRes = { n, how: res.how, ring: res.ring == null ? null : res.ring, value: res.value == null ? 0 : res.value, pays: res.pays || 0 };
    lastEndAt = now;
    return true;
  }

  // -------------------------------------------------------------------------
  // The roller: the sim, and what it says

  const KINDS = { rail: 1, hop: 1, land: 1, rim: 1, wall: 1, net: 1 };

  function runEvents(evs, now) {
    for (let i = 0; i < evs.length; i++) {
      const e = evs[i];
      if (KINDS[e.t]) {
        const item = { t: e.t, s: r3(e.speed), p: e.p.map(r3), tm: r5(sim.time) };
        live.ev.push(item);
        emit(e.t, { speed: e.speed, p: item.p, seat: match.turn, local: true, n: live.n });
      } else if (e.t === 'drop' || e.t === 'back') {
        finishBall(e, now);
      }
    }
  }

  function finishBall(e, now) {
    const n = live.n;
    if (ended.has(n)) return;
    const res = e.t === 'drop' ? { how: 'drop', ring: e.ring, value: e.value } : { how: 'back', ring: null, value: 0 };
    const seat = match.turn;
    countResult(n, res, now);
    const msg = { t: 'end', e: epoch, g: gen, n, how: res.how, ring: res.ring, value: res.value, pays: res.pays || 0, tm: r5(sim.time), p: e.p.map(r3), gutter: !!(e.t === 'back' && e.p && e.p[1] > geo.hop.y1 - 0.02) };
    unacked = { msg, tries: 0, at: now };
    live.clearAt = now + (res.how === 'back' ? BACK_CLEAR_MS : DROP_CLEAR_MS);
    send(msg);
    emit(res.how === 'drop' ? 'drop' : 'back', { seat, n, ring: res.ring, value: res.value, pays: res.pays || 0, p: msg.p, gutter: msg.gutter, local: true });
    if (authority) send(stateMsg());
  }

  function sendBall(now, fin) {
    const b = sim.ball;
    if (!b) return;
    live.k += 1;
    const msg = {
      t: 'ball',
      e: epoch,
      g: gen,
      n: live.n,
      k: live.k,
      tm: r5(sim.time),
      p: b.p.map(r5),
      q: b.q.map(r5),
      v: b.v.map(r3),
      st: b.state,
    };
    if (live.ev.length) {
      msg.ev = live.ev;
      live.ev = [];
    }
    if (fin) msg.fin = 1;
    if (live.k % SNAP_EVERY === 0 || live.k === 1) msg.snap = sim.snapshot();
    live.sentAt = now;
    send(msg);
  }

  function endLive(now) {
    // the sim's ball has settled (sunk, or come back and stopped): say so, and let it go
    sendBall(now, true);
    sim.clearBall();
    live = null;
    acc = 0;
    if (hostRun) {
      hostRun = false;
      send(stateMsg());
    }
  }

  function driverRun(dt, now) {
    if (!live || !sim.ball) {
      acc = 0;
      return;
    }
    let left = dt;
    while (left > 0 && live && sim.ball && !sim.settled) {
      const h = Math.min(left, 0.25);
      left -= h;
      runEvents(sim.step(h), now);
    }
    if (!live) return;
    if (!sim.ball || sim.settled || sim.time > 14 || (live.clearAt && now >= live.clearAt)) {
      endLive(now);
    } else if (now - live.sentAt >= BALL_MS) {
      sendBall(now, false);
    }
  }

  function canRoll(seat = localSeat()) {
    if (phase !== 'roll' || seat !== localSeat() || match.turn !== seat) return false;
    if (!match.canRoll || calibOn || waiting || hostRun) return false;
    if (live) return false; // the last ball has not gone back to the rack yet
    if (!authority && !peerHere()) return false;
    return true;
  }

  // -------------------------------------------------------------------------
  // The coin and the lever (with `ritual`): the classic table's `prep` (games/alley/table.js)

  /** This device's roller may still be working the coin or the lever. */
  function canPrep(seat = localSeat()) {
    if (!ritual) return false;
    if (phase !== 'roll' || seat !== localSeat() || match.turn !== seat) return false;
    if (match.stage === 'over' || match.ready) return false;
    if (calibOn || waiting || hostRun) return false;
    if (!authority && !peerHere()) return false;
    return true;
  }

  /** Tell the other device how far this roller has got. Not tied to a generation. */
  function sendPrep() {
    send({ t: 'prep', e: epoch, i: match.inning, c: match.prep.coin ? 1 : 0, n: match.prep.racked });
  }

  /** The dime goes in. True when it did. */
  function coin() {
    if (!canPrep() || !match.dropCoin()) return false;
    emit('coin', { seat: match.turn, local: true });
    sendPrep();
    return true;
  }

  /** The lever lets ball `n` (and every one before it) into the chute. True when that moved anything. */
  function rack(n) {
    if (!canPrep() || !match.rack(n)) return false;
    emit('rack', { seat: match.turn, n: match.prep.racked, local: true });
    sendPrep();
    if (match.ready) emit('ready', { seat: match.turn });
    return true;
  }

  /** The other device's roller has done more with the coin or the lever. */
  function receivePrep(msg) {
    if (!ritual || msg.e !== epoch || msg.i !== match.inning || match.turn === ownSeat) return;
    if (match.stage === 'over' || !finite(msg.n)) return;
    const was = { coin: match.prep.coin, racked: match.prep.racked, ready: match.ready };
    match.mergePrep({ coin: !!msg.c, racked: msg.n });
    const seat = match.turn;
    if (match.prep.coin && !was.coin) emit('coin', { seat, local: false });
    if (match.prep.racked !== was.racked) emit('rack', { seat, n: match.prep.racked, local: false });
    if (match.ready && !was.ready) emit('ready', { seat });
    if (authority) send(stateMsg());
  }

  /** A flick from this device. The ball is in this device's sim before this returns. */
  function roll(launch) {
    if (!launch || !launch.vel || !finite(...launch.vel)) return null;
    if (!canRoll()) {
      if (!authority && !peerHere() && phase === 'roll' && match.turn === ownSeat && match.canRoll) {
        emit('notice', { text: 'Not connected to the other iPad yet.' });
      }
      return null;
    }
    if (!sim.roll(launch)) return null;
    const now = clock();
    const n = Math.max(curN, myMaxN) + 1;
    curN = n;
    myMaxN = n;
    live = { n, sentAt: now, k: 0, ev: [], snapAt: 0 };
    acc = 0;
    countRoll(n);
    const msg = {
      t: 'roll',
      e: epoch,
      g: gen,
      n,
      pos: launch.pos ? launch.pos.map(r5) : null,
      vel: launch.vel.map(r5),
      spin: launch.spin ? launch.spin.map(r5) : null,
      snap: sim.snapshot(),
    };
    send(msg);
    live.k = 0;
    emit('roll', { seat: match.turn, local: true, n, launch });
    return sim.ball;
  }

  // -------------------------------------------------------------------------
  // The watcher: the other iPad's ball, drawn between the samples it sends

  /** Let go of the watched ball: what it had still to say (a result waiting for the picture) is said now. */
  function flushTrack() {
    if (!track) return;
    const q = track.evq;
    track.evq = [];
    for (const e of q) {
      if (e.kind === 'ev') emit(e.t, { speed: e.speed, p: e.p, seat: match.turn, local: false, n: track.n });
      else announce(e, false);
    }
  }

  function startTrack(n) {
    flushTrack();
    track = { n, samples: [], k: -1, disp: 0, running: false, lastRecv: clock(), evq: [], fin: false, finAt: 0, snap: null, from: authority ? 'guest' : 'host', resLate: null };
    pose.live = false;
  }

  function pushSample(s) {
    const a = track.samples;
    // keep them in order of the roller's clock
    let i = a.length;
    while (i > 0 && a[i - 1].tm > s.tm) i--;
    if (i > 0 && a[i - 1].tm === s.tm) return;
    a.splice(i, 0, s);
    if (a.length > TRACK_KEEP) a.splice(0, a.length - TRACK_KEEP);
  }

  /** A `roll` or a `ball` from the roller (both carry what the ball is doing). */
  function watchBall(msg, now) {
    if (!finite(msg.n) || msg.n < curN && !(track && track.n === msg.n)) return;
    if (!track || track.n !== msg.n) {
      if (track && msg.n < track.n) return;
      if (ended.has(msg.n) && !track) return; // the ball is over and gone
      startTrack(msg.n);
      curN = Math.max(curN, msg.n);
    }
    if (msg.t === 'roll') {
      if (msg.snap) track.snap = msg.snap;
      if (!track.samples.length && msg.snap && msg.snap.ball) {
        const b = msg.snap.ball;
        pushSample({ tm: 0, p: b.p.slice(), q: b.q.slice(), v: b.v.slice(), st: b.state });
      }
      track.lastRecv = now;
      emit('roll', { seat: match.turn, local: false, n: msg.n, launch: { pos: msg.pos, vel: msg.vel, spin: msg.spin } });
      return;
    }
    if (!finite(msg.k, msg.tm) || !arr(msg.p, 3) || !arr(msg.q, 4)) return;
    if (msg.k <= track.k) return; // older than what we have: out of order
    track.k = msg.k;
    track.lastRecv = now;
    if (msg.snap) track.snap = msg.snap;
    pushSample({ tm: msg.tm, p: msg.p, q: msg.q, v: arr(msg.v, 3) ? msg.v : [0, 0, 0], st: msg.st || 'lane' });
    if (Array.isArray(msg.ev)) {
      for (const e of msg.ev) if (e && KINDS[e.t] && finite(e.tm)) track.evq.push({ kind: 'ev', tm: e.tm, t: e.t, speed: e.s, p: e.p });
      track.evq.sort((a, b) => a.tm - b.tm);
    }
    if (msg.fin) {
      track.fin = true;
      track.finAt = msg.tm;
    }
  }

  /** The newest sample time. */
  const newest = () => (track && track.samples.length ? track.samples[track.samples.length - 1].tm : 0);

  function watcherRun(dt, now) {
    if (!track) {
      pose.live = false;
      return;
    }
    const a = track.samples;
    if (!a.length) {
      if (now - track.lastRecv > TRACK_QUIET_S * 1000) dropTrack();
      return;
    }
    const top = newest();
    if (!track.running) {
      track.disp = top - DELAY_S;
      track.running = true;
    } else track.disp += dt;
    if (track.disp > top) track.disp = top;
    if (track.disp < top - 0.5) track.disp = top - 0.2;
    // the sounds and the result, when the picture gets there
    const q = track.evq;
    while (q.length && q[0].tm <= track.disp + 1e-9) {
      const e = q.shift();
      if (e.kind === 'ev') emit(e.t, { speed: e.speed, p: e.p, seat: match.turn, local: false, n: track.n });
      else announce(e, false);
    }
    if (track.fin && track.disp >= track.finAt - 1e-9) {
      pose.live = false;
      if (!q.length) {
        dropTrack();
        return;
      }
    } else if (now - track.lastRecv > TRACK_QUIET_S * 1000) {
      dropTrack();
      return;
    }
    // the pose between the two samples round the display time
    let i = a.length - 1;
    while (i > 0 && a[i - 1].tm > track.disp) i--;
    const s1 = a[i];
    const s0 = i > 0 ? a[i - 1] : s1;
    const span = s1.tm - s0.tm;
    const f = span > 1e-9 ? clamp((track.disp - s0.tm) / span, 0, 1) : 1;
    for (let j = 0; j < 3; j++) {
      pose.p[j] = s0.p[j] + (s1.p[j] - s0.p[j]) * f;
      pose.v[j] = s0.v[j] + (s1.v[j] - s0.v[j]) * f;
    }
    const sg = s0.q[0] * s1.q[0] + s0.q[1] * s1.q[1] + s0.q[2] * s1.q[2] + s0.q[3] * s1.q[3] < 0 ? -1 : 1;
    let nn = 0;
    for (let j = 0; j < 4; j++) {
      pose.q[j] = s0.q[j] + (sg * s1.q[j] - s0.q[j]) * f;
      nn += pose.q[j] * pose.q[j];
    }
    nn = 1 / Math.sqrt(nn || 1);
    for (let j = 0; j < 4; j++) pose.q[j] *= nn;
    pose.st = f > 0.5 ? s1.st : s0.st;
    pose.n = track.n;
    pose.live = true;
    pose.mine = false;
  }

  function dropTrack() {
    flushTrack();
    track = null;
    pose.live = false;
  }

  /** What the other iPad's roller did with a ball: the lights and the sounds, here. */
  function announce(r, local) {
    const seat = match.turn;
    if (r.how === 'drop') emit('drop', { seat, n: r.n, ring: r.ring, value: r.value, pays: r.pays, p: r.p || null, local });
    else emit('back', { seat, n: r.n, ring: null, value: 0, p: r.p || null, gutter: !!r.gutter, local });
  }

  /** The roller's `end`, on the other iPad. */
  function receiveEnd(msg, now) {
    if (!finite(msg.n) || (msg.how !== 'drop' && msg.how !== 'back')) return;
    // acknowledge always (the roller resends until it hears this)
    send({ t: 'ack', e: epoch, g: gen, n: msg.n });
    const res = { how: msg.how, ring: msg.ring == null ? null : msg.ring, value: finite(msg.value) ? msg.value : 0, pays: finite(msg.pays) ? msg.pays : finite(msg.value) ? msg.value : 0 };
    const first = !ended.has(msg.n);
    if (first) {
      if (authority) {
        countResult(msg.n, res, now);
      } else {
        // a guest takes the score from the host's `state`; it only records the result and shows it
        ended.set(msg.n, res);
        lastRes = { n: msg.n, how: res.how, ring: res.ring, value: res.value, pays: res.pays };
        lastEndAt = now;
      }
      curN = Math.max(curN, msg.n);
      const ev = { kind: 'res', tm: finite(msg.tm) ? msg.tm : 0, how: res.how, ring: res.ring, value: res.value, pays: res.pays, n: msg.n, p: arr(msg.p, 3) ? msg.p : null, gutter: !!msg.gutter };
      if (track && track.n === msg.n && track.running && ev.tm > track.disp) {
        track.evq.push(ev);
        track.evq.sort((a, b) => a.tm - b.tm);
      } else announce(ev, false);
    }
    if (authority) send(stateMsg());
  }

  // -------------------------------------------------------------------------
  // The host takes a guest's ball over

  function resolveGuestBall(now) {
    gen += 1;
    const t = track;
    track = null;
    pose.live = false;
    if (t && !ended.has(t.n) && match.turn === 1) {
      if (t.snap) {
        sim.restore(t.snap);
        live = { n: t.n, sentAt: now, k: t.k + 1000, ev: [], snapAt: 0 };
        hostRun = true;
        acc = 0;
        myMaxN = Math.max(myMaxN, t.n);
      } else {
        // never had a snapshot: the ball comes back, unplayed
        countResult(t.n, { how: 'back', ring: null, value: 0 }, now);
        announce({ how: 'back', n: t.n, p: null, gutter: false }, true);
      }
    }
    send(stateMsg());
  }

  // -------------------------------------------------------------------------
  // Messages in

  function onMessage(msg) {
    if (!msg || typeof msg.t !== 'string') return;
    const now = clock();
    if (authority) hostMessage(msg, now);
    else guestMessage(msg, now);
  }

  function ackMsg(msg) {
    if (unacked && msg.e === epoch && finite(msg.n) && msg.n >= unacked.msg.n) unacked = null;
  }

  function hostMessage(msg, now) {
    switch (msg.t) {
      case 'sync':
        // a guest that asks while its ball is in the air has lost track of it
        if (match.turn === 1 && phase === 'roll' && !hostRun && track && !ended.has(track.n)) resolveGuestBall(now);
        sync();
        break;
      case 'roll':
      case 'ball':
        if (!current(msg) || msg.e !== epoch) {
          send(stateMsg());
          break;
        }
        if (match.turn !== 1 || phase === 'over' || phase === 'hold' || hostRun) {
          send(stateMsg());
          break;
        }
        if (msg.t === 'roll') countRoll(msg.n);
        watchBall(msg, now);
        break;
      case 'end':
        if (!current(msg)) {
          send({ t: 'ack', e: msg.e, g: msg.g, n: msg.n });
          send(stateMsg());
          break;
        }
        if (!ended.has(msg.n) && (match.turn !== 1 || phase === 'over' || hostRun)) {
          send({ t: 'ack', e: msg.e, g: msg.g, n: msg.n });
          send(stateMsg());
          break;
        }
        receiveEnd(msg, now);
        break;
      case 'ack':
        ackMsg(msg);
        break;
      case 'again':
        if (msg.e === epoch) again();
        break;
      case 'prep':
        receivePrep(msg);
        break;
      case 'view':
        if (isView(msg.v)) setView(msg.v);
        break;
      case 'look':
        if (isLook(msg.look)) setLook(msg.look);
        break;
      default:
    }
  }

  function guestMessage(msg, now) {
    switch (msg.t) {
      case 'cfg':
        applyCfg(msg);
        break;
      case 'state':
        receiveState(msg, now);
        break;
      case 'roll':
      case 'ball':
        if (msg.e !== epoch || msg.g !== gen) {
          if (msg.e > epoch || msg.g > gen) askForSync(now);
          break;
        }
        if (!isDriver()) watchBall(msg, now);
        break;
      case 'end':
        if (msg.e !== epoch || msg.g !== gen) {
          if (msg.e > epoch || msg.g > gen) askForSync(now);
          break;
        }
        if (isDriver()) break;
        receiveEnd(msg, now);
        break;
      case 'ack':
        ackMsg(msg);
        break;
      case 'calib':
        calibOn = !!msg.on;
        emit('calib', { on: calibOn });
        break;
      case 'prep':
        receivePrep(msg);
        break;
      default:
    }
  }

  function applyCfg(msg) {
    if (!finite(msg.W, msg.H, msg.G)) return;
    const changed = msg.W !== cfg.W || msg.H !== cfg.H || msg.G !== cfg.G;
    cfg = { W: msg.W, H: msg.H, G: msg.G };
    const was = view;
    if (isView(msg.view)) view = msg.view;
    if (changed) emit('cfg');
    if (view !== was) emit('view', { view });
    takeLook(msg.look);
  }

  function askForSync(now) {
    if (now - lastSyncAt < SYNC_GAP_MS) return;
    lastSyncAt = now;
    send({ t: 'sync' });
  }

  /** A state that does not yet include the ball this roller has just played is old news to it. */
  function staleForMe(msg) {
    if (msg.epoch !== epoch || msg.gen !== gen) return false;
    if (!(myMaxN > 0)) return false;
    if (finite(msg.n) && msg.n < myMaxN) return true;
    if (unacked && !(msg.res && msg.res.n >= unacked.msg.n)) return true;
    return false;
  }

  function receiveState(msg, now) {
    if (typeof msg.epoch === 'number' && msg.epoch < epoch) return;
    if (msg.epoch === epoch && finite(msg.seq) && msg.seq <= lastSeq) return; // older than the last
    if (staleForMe(msg)) return;
    adopt(msg, now);
  }

  /** Guest: take the host's full state (join, rejoin, a run changed, a new match, the heartbeat). */
  function adopt(msg, now) {
    const was = { phase, epoch, view };
    const turnWas = match.turn;
    // A spin the guest has already turned through (this state was sent while the host was turning, and
    // the guest's own turn is the earlier one to finish): the table is facing the new roller already.
    if (msg.phase === 'spin' && msg.epoch === epoch && phase === 'roll' && !spin && msg.match && msg.match.turn === facing && msg.facing !== facing) {
      msg = { ...msg, phase: 'roll', facing, spin: null };
    }
    if (finite(msg.seq)) lastSeq = msg.epoch === epoch ? Math.max(lastSeq, msg.seq) : msg.seq;
    const newEpoch = msg.epoch !== epoch;
    const keepBall = live && !newEpoch && msg.gen === gen && !msg.wait && msg.match && msg.match.turn === ownSeat;
    if (newEpoch) {
      rolled.clear();
      ended.clear();
      lastRes = null;
      unacked = null;
      curN = 0;
      myMaxN = 0;
      dropTrack();
    }
    if (live && !keepBall) {
      // the host took the ball over, or a new match began: this device's ball is not played
      sim.clearBall();
      live = null;
      acc = 0;
      unacked = null;
      emit('cancelInput');
    }
    // this device's own roller knows best how far it has got with the coin and the lever
    const mine = { epoch, inning: match.inning, coin: match.prep.coin, racked: match.prep.racked };
    epoch = msg.epoch;
    gen = typeof msg.gen === 'number' ? msg.gen : 0;
    const prepWas = { coin: match.prep.coin, racked: match.prep.racked, inning: match.inning };
    match.setState(msg.match);
    complete();
    if (ritual && msg.epoch === mine.epoch && match.inning === mine.inning && match.turn === ownSeat && match.mergePrep(mine)) sendPrep();
    // the host's roller has done more with the coin or the lever (a `prep` that came inside the state)
    if (ritual && match.turn !== ownSeat && match.inning === prepWas.inning && msg.epoch === mine.epoch) {
      if (match.prep.coin && !prepWas.coin) emit('coin', { seat: match.turn, local: false });
      if (match.prep.racked > prepWas.racked) emit('rack', { seat: match.turn, n: match.prep.racked, local: false });
    }
    phase = msg.phase;
    facing = msg.facing;
    waiting = !!msg.wait;
    if (finite(msg.n) && msg.n > curN) curN = msg.n;
    if (isView(msg.view)) view = msg.view;
    takeLook(msg.look);
    const calibWas = calibOn;
    calibOn = !!msg.calib;
    if (calibOn !== calibWas) emit('calib', { on: calibOn });
    // everything the match says is counted: the roll numbers up to the newest result are accounted for
    if (msg.res && finite(msg.res.n)) {
      const r = msg.res;
      if (unacked && r.n >= unacked.msg.n) unacked = null;
      for (let n = 1; n <= r.n; n++) rolled.add(n);
      if (!ended.has(r.n)) {
        ended.set(r.n, { how: r.how, ring: r.ring, value: r.value, pays: r.pays });
        lastRes = { n: r.n, how: r.how, ring: r.ring, value: r.value, pays: r.pays };
        lastEndAt = now;
        // a result this device never heard of (a lost `end`): show it, unless it is old news (a rejoin)
        if (!(msg.ago > 2500)) announce({ how: r.how, ring: r.ring, value: r.value, pays: r.pays, n: r.n, p: null, gutter: false }, false);
      }
    }
    // the host's own ball, if it has one in the air
    if (msg.ball && !keepBall && finite(msg.ball.n) && arr(msg.ball.p, 3) && arr(msg.ball.q, 4)) {
      const b = msg.ball;
      if (!track || track.n !== b.n) {
        if (!ended.has(b.n)) {
          startTrack(b.n);
          curN = Math.max(curN, b.n);
        }
      }
      if (track && track.n === b.n && finite(b.tm, b.k) && b.k > track.k) {
        track.k = b.k;
        track.lastRecv = now;
        if (b.snap) track.snap = b.snap;
        pushSample({ tm: b.tm, p: b.p, q: b.q, v: arr(b.v, 3) ? b.v : [0, 0, 0], st: b.st || 'lane' });
      }
    } else if (!keepBall && track && ended.has(track.n)) {
      // nothing in the air any more
    }
    // a finger on the ball or on the dime lets go only when the state changed what it may do (a heartbeat
    // that changes nothing leaves it be; without the ritual every state lets go, as before)
    if (!ritual || newEpoch || msg.phase !== was.phase || (msg.match && msg.match.turn !== turnWas)) emit('cancelInput');
    if (phase === 'spin') {
      const s = msg.spin;
      const from = s ? s.from : angleFor(facing);
      const elapsed = s ? Math.max(0, s.elapsed) : 0;
      spin = { from, to: s ? s.to : from + Math.PI, startMs: now - elapsed, durMs: s ? s.dur : SPIN_MS };
      angle = from;
    } else {
      spin = null;
      angle = angleFor(facing);
    }
    announceChange(was, now);
  }

  /** Guest: the events the host raised itself, from what the state says changed. */
  function announceChange(was, now) {
    if (epoch !== was.epoch) emit('restart');
    if (view !== was.view) emit('view', { view });
    if (phase === 'hold' && was.phase !== 'hold') {
      emit('inning', { seat: match.turn, score: match.game.score, total: match.scores[match.turn] });
    } else if (phase === 'over' && was.phase !== 'over') {
      emit('over', { winner: match.winner, scores: [match.scores[0], match.scores[1]] });
    } else if (phase === 'spin' && was.phase !== 'spin') {
      if (match.stage === 'tie' && match.turn === match.first && match.game.played === 0) emit('tie');
      emit('spin', { durMs: spin.durMs, delayMs: Math.max(0, spin.startMs - now) });
    } else if (phase === 'roll' && (was.phase !== 'roll' || epoch !== was.epoch)) {
      emit('turn', { seat: match.turn });
    }
  }

  // -------------------------------------------------------------------------
  // Turn flow (host)

  function spinDelay() {
    if (!authority || typeof o.rtt !== 'function') return 0;
    const rtt = o.rtt();
    return rtt == null ? 0 : clamp(rtt / 2, 0, SPIN_DELAY_MAX_MS);
  }

  function beginSpin(startMs) {
    const from = angleFor(facing);
    spin = { from, to: from + Math.PI, startMs, durMs: SPIN_MS };
    angle = from;
    emit('spin', { durMs: SPIN_MS, delayMs: Math.max(0, startMs - clock()) });
  }

  function startHold(now) {
    phase = 'hold';
    holdUntil = now + HOLD_MS;
    emit('inning', { seat: match.turn, score: match.game.score, total: match.scores[match.turn] });
    send(stateMsg());
  }

  function endHold(now) {
    const r = match.endInning();
    complete();
    if (r.over) {
      phase = 'over';
      send(stateMsg());
      emit('over', { winner: match.winner, scores: [match.scores[0], match.scores[1]] });
      return;
    }
    if (r.tie) emit('tie');
    if (facing === r.next) {
      phase = 'roll';
      send(stateMsg());
      emit('turn', { seat: r.next });
    } else {
      phase = 'spin';
      beginSpin(now + spinDelay());
      send(stateMsg());
    }
  }

  function authorityTick(now) {
    if (phase === 'roll' && match.inningDone && !hostRun) {
      if (!live && !track && now - lastEndAt >= SINK_MS) startHold(now);
      else if (!live && track && now - lastEndAt >= SINK_MS + 600) {
        dropTrack();
        startHold(now);
      }
    } else if (phase === 'hold' && now >= holdUntil) endHold(now);
    // a guest's ball has gone quiet: play it out here
    if (track && !hostRun && match.turn === 1 && phase === 'roll' && !ended.has(track.n)) {
      if (peerAway || now - track.lastRecv >= HOST_QUIET_MS) resolveGuestBall(now);
    }
    if (now - lastHeartbeat >= HEARTBEAT_MS && peerHere()) sync();
  }

  function guestTick(now) {
    // a ball on the other iPad that has gone quiet for good: ask where things are
    if (track && !track.fin && now - track.lastRecv >= GUEST_QUIET_MS) {
      askForSync(now);
      track.lastRecv = now;
    }
  }

  /** A new match on the same table. Either device may ask; the host does it. The seat that rolled second goes first. */
  function again() {
    if (!authority) {
      send({ t: 'again', e: epoch });
      return;
    }
    const now = clock();
    epoch += 1;
    gen = 0;
    hostRun = false;
    if (live) {
      sim.clearBall();
      live = null;
    }
    dropTrack();
    rolled.clear();
    ended.clear();
    lastRes = null;
    unacked = null;
    curN = 0;
    myMaxN = 0;
    acc = 0;
    spin = null;
    holdUntil = 0;
    emit('cancelInput');
    match.reset({ firstSeat: 1 - match.first });
    complete();
    if (facing !== match.turn) {
      phase = 'spin';
      beginSpin(now + spinDelay());
    } else {
      phase = 'roll';
      angle = angleFor(facing);
    }
    send(stateMsg());
    emit('restart');
    if (phase === 'roll') emit('turn', { seat: match.turn });
  }

  function setView(v) {
    if (!isView(v)) return;
    if (!authority) {
      send({ t: 'view', v });
      return;
    }
    if (v === view) return;
    view = v;
    emit('view', { view });
    send(cfgMsg());
    send(stateMsg());
  }

  const isLook = (v) => v === 0 || v === 1;

  /** Guest: the host's word on the scene. */
  function takeLook(v) {
    if (!isLook(v) || v === look) return;
    look = v;
    emit('look', { look });
  }

  /** The scene (0 Classic, 1 Cosmic): the host decides and tells both, a guest asks. Nothing in the match changes. */
  function setLook(v) {
    if (!isLook(v)) return;
    if (!authority) {
      send({ t: 'look', look: v });
      return;
    }
    if (v === look) return;
    look = v;
    emit('look', { look });
    send(cfgMsg());
    send(stateMsg());
  }

  // -------------------------------------------------------------------------
  // Loop

  function tick(now) {
    if (now - lastTick > GAP_RESET_MS && track) track.lastRecv = now; // a pause is not silence
    let dt = (now - lastTick) / 1000;
    lastTick = now;
    if (!(dt > 0)) dt = 0;
    if (dt > MAX_CATCHUP_S) dt = MAX_CATCHUP_S;

    if (live) {
      if (sim.ball) driverRun(dt, now);
      else live = null;
    }
    watcherRun(dt, now);

    if (unacked && now - unacked.at >= END_RESEND_MS) {
      if (unacked.tries >= END_TRIES) unacked = null;
      else {
        unacked.tries += 1;
        unacked.at = now;
        send(unacked.msg);
      }
    }

    if (authority) authorityTick(now);
    else guestTick(now);

    if (spin) {
      if (now < spin.startMs) angle = spin.from;
      else {
        const t = spin.durMs > 0 ? (now - spin.startMs) / spin.durMs : 1;
        if (t >= 1) {
          angle = angleFor(match.turn);
          spin = null;
          facing = match.turn;
          phase = 'roll';
          emit('turn', { seat: match.turn });
        } else {
          angle = spin.from + (spin.to - spin.from) * ease(t);
        }
      }
    }
  }

  function ease(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  /** The ball to draw: a pose `{ p, q, v, st, live, mine, n }` or null. Reused; do not keep it. */
  function ballPose() {
    if (live && sim.ball) {
      const b = sim.ball;
      const a = clamp(sim.alpha, 0, 1);
      const pp = sim.prevP;
      const pq = sim.prevQ;
      for (let i = 0; i < 3; i++) {
        pose.p[i] = pp[i] + (b.p[i] - pp[i]) * a;
        pose.v[i] = b.v[i];
      }
      const sg = pq[0] * b.q[0] + pq[1] * b.q[1] + pq[2] * b.q[2] + pq[3] * b.q[3] < 0 ? -1 : 1;
      let nn = 0;
      for (let i = 0; i < 4; i++) {
        pose.q[i] = pq[i] + (sg * b.q[i] - pq[i]) * a;
        nn += pose.q[i] * pose.q[i];
      }
      nn = 1 / Math.sqrt(nn || 1);
      for (let i = 0; i < 4; i++) pose.q[i] *= nn;
      pose.st = b.state;
      pose.n = live.n;
      pose.live = sim.live;
      pose.mine = true;
      return pose;
    }
    return track && pose.live ? pose : null;
  }

  return {
    mode,
    sim,
    match,
    geo,
    get cfg() {
      return cfg;
    },
    get epoch() {
      return epoch;
    },
    get gen() {
      return gen;
    },
    get phase() {
      return phase;
    },
    get facing() {
      return facing;
    },
    /** The table's turn now, radians: 0 faces the host, pi the guest, anything between while it turns. */
    get angle() {
      return angle;
    },
    get spinning() {
      return spin !== null;
    },
    get calibOn() {
      return calibOn;
    },
    get lastTick() {
      return lastTick;
    },
    get waiting() {
      return waiting;
    },
    get view() {
      return view;
    },
    get look() {
      return look;
    },
    /** The coin and the lever start each run on this table. */
    ritual,
    /** How far the roller has got with the coin and the lever: `{ coin, racked }` (read only). */
    get prep() {
      return match.prep;
    },
    canPrep,
    coin,
    rack,
    /** The ball number the match has got to. */
    get ballNo() {
      return curN;
    },
    /** This device is stepping a ball right now. */
    get driving() {
      return !!live;
    },
    /** The roller's `end`, still waiting to be acknowledged (for tests). */
    get unacked() {
      return unacked ? unacked.msg.n : 0;
    },
    get track() {
      return track;
    },
    get lastResult() {
      return lastRes;
    },
    localSeat,
    canRoll,
    roll,
    tick,
    again,
    ballPose,
    onMessage,
    sync,
    stateMsg,
    setView,
    setLook,
    /** Guest: take a `state` message kept from before the table existed. */
    applyState(msg) {
      adopt(msg, clock());
    },
    /** Guest: ask the host for everything (after a reconnect or coming back to the tab). */
    resync() {
      if (!authority && !(live && sim.live)) send({ t: 'sync' });
    },
    /** The other device joined or came back (`ev` 'left' when it went). */
    onPeer(ev) {
      if (ev === 'left') {
        peerAway = true;
        return;
      }
      peerAway = false;
      if (authority) sync();
      else send({ t: 'sync' });
    },
    /** Host: a new world (the screen or the gap changed): applied and sent at once (it only moves the camera). */
    requestCfg(newCfg) {
      if (!authority) return;
      cfg = { W: newCfg.W, H: newCfg.H, G: newCfg.G };
      emit('cfg');
      send(cfgMsg());
    },
    /** Host: show or hide the seam target on both screens. While it shows nobody can roll. */
    setCalib(on) {
      if (!authority) return;
      calibOn = !!on;
      if (calibOn) emit('cancelInput');
      send({ t: 'calib', on: calibOn ? 1 : 0 });
    },
  };
}
