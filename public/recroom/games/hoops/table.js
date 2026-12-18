// Hoops table: one iPad's copy of a two-iPad game. The link, the phases and the shared clock, with
// no DOM, no window and no timers of its own, so tools/recroom-hoops-duo-test.mjs can run two of
// them against each other under plain node.
// See docs/rec-room/CONTRACT-hoops.md section 19.
//
// Each iPad runs its own machine live (the DRIVER: it steps in real time and stamps every input
// with the sim tick it entered at) and a REPLICA of the other iPad's machine (the follower: it
// applies the same inputs at the same ticks and steps only as far as the owner has promised
// nothing more will enter). A GHOST, a throwaway copy of the replica stepped a little ahead, is
// what the far screen draws. The result is built only from the two machines' own `fin` messages.
//
//   const table = createHoopsTable({ mode, cfg, tuning, send, rtt, peerPresent, now, on });
//   table.tick(now)            every frame and every background tick
//   table.coin(), table.grab(id), table.hold(id, x, y, z), table.drop(id, x, y), table.shoot(id, shot)
//   table.onMessage(msg), table.onPeer(ev), table.sync(), table.resync(), table.applyState(msg)

import { createMachine, TPS } from './cab.js';
import { sanitizeTuning, LOOKS, STYLES, STYLE_DEFAULT } from './tuning.js';

export const BEAT_TICKS = 4; // a beat every 4 ticks (30 a second) from the first coin to the result
export const BEAT_IDLE_TICKS = 30; // 4 a second otherwise
export const HASH_TICKS = 120; // a state hash rides on a beat once a second
export const GHOST_MAX = 30; // the ghost runs at most 0.25 s ahead of the replica
export const GO_TICKS = 60; // the countdown starts half a second after the host says go
export const FIX_RETRY_MS = 1000; // an unlinked follower asks again this often
export const MAX_STEPS = 1200; // the most replica ticks made up in one tick() (10 s)
export const MAX_CATCHUP_S = 60; // the most of my own machine's time made up in one tick()
export const MAX_OVERTIMES = 3; // still level after this many: a draw (flagged for the owner, section 27)
const HOLE_MS = 1000; // an input the replica waits for has not come after this long: it was lost
const STEP_S = 1 / TPS;

const defaultNow = () => performance.now();
const finite = (...ns) => ns.every((n) => typeof n === 'number' && Number.isFinite(n));
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * @param {object} o
 * @param {'host'|'guest'} o.mode
 * @param {{W:number,H:number,G:number}} o.cfg the host's world
 * @param {number} [o.look] the scene (tuning.js LOOKS) to start in; the host's `cfg` message carries it to the guest
 * @param {number} [o.style] the style (tuning.js STYLES) to start in; the same way
 * @param {object} o.tuning a live sanitized object (the host's own; a guest's comes from `cfg`)
 * @param {(msg: object) => *} [o.send] to the other iPad
 * @param {() => number|null} [o.rtt] round trip, ms
 * @param {() => boolean} [o.peerPresent]
 * @param {() => number} [o.random] unused today (kept so the signature matches alley's)
 * @param {() => number} [o.now] ms; the clock `tick` is driven by
 * @param {(type: string, data?: object) => void} [o.on]
 * @param {number} [o.ghostMax] test hook: GHOST_MAX 0 switches the ghost off
 */
export function createHoopsTable(o) {
  const mode = o.mode === 'guest' ? 'guest' : 'host';
  const seat = mode === 'host' ? 0 : 1;
  const other = 1 - seat;
  const clock = typeof o.now === 'function' ? o.now : defaultNow;
  const ghostMax = finite(o.ghostMax) ? o.ghostMax : GHOST_MAX;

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
  const rttNow = () => {
    const r = typeof o.rtt === 'function' ? o.rtt() : null;
    return finite(r) && r > 0 ? r : 0;
  };

  let cfg = { W: o.cfg.W, H: o.cfg.H, G: o.cfg.G };
  const tuning = o.tuning && typeof o.tuning === 'object' ? o.tuning : sanitizeTuning(null);
  const tuningJson = () => JSON.stringify(sanitizeTuning(tuning));
  // The scene (CONTRACT-scenes.md): one for both iPads, the host's choice. It is not part of the sim, so
  // changing it never touches a clock, a score or a ball: the table only tells the other iPad.
  const isLook = (v) => Number.isInteger(v) && v >= 0 && v < LOOKS.length;
  let look = isLook(o.look) ? o.look : 0;
  // The view (CONTRACT-scenes.md section 7): Classic or 3D, the camera each iPad sees its own machine through.
  // One for both iPads, the host's choice. Like the scene it is not part of the sim; play.js shows a change at once.
  // An old 2 (One view, gone 2026-12-17) is out of range, so it is refused and the default (Classic) is used.
  const isStyle = (v) => Number.isInteger(v) && v >= 0 && v < STYLES.length;
  let style = isStyle(o.style) ? o.style : STYLE_DEFAULT;

  // ---- the game ---------------------------------------------------------------------------------
  let epoch = mode === 'host' ? 1 : 0; // a guest takes the host's from its first message
  let phase = 'attract'; // 'attract' | 'round' | 'over' | 'idle'
  let part = 0;
  let result = null;
  let calibOn = false;
  let fin = [{}, {}]; // fin[seat][r] = { sc, k }
  let repFin = {}; // the replica's own settled scores by part: compared with the owner's `fin`
  let lost = null; // guest: the epoch of a round it dropped on its own
  let firstState = true; // guest: its first `state` is followed by a snap
  let wantTuning = null; // host: a tuning waiting for the round to end
  let disposed = false;

  // ---- my machine: the driver --------------------------------------------------------------------
  let inIdx = 0; // counts this machine's `in` messages from 0
  let lastBeatTick = 0;
  let lastHashTick = 0;
  let acc = 0; // sim time owed, seconds
  let lastT = clock();
  let lastNow = lastT;

  function onInput(entry) {
    if (entry.kind === 'gate') return; // step() makes it on every copy
    const { tick, kind, ...rest } = entry;
    send({ t: 'in', s: seat, i: inIdx++, k: tick, a: kind, ...rest });
  }
  function onOwn(type, data) {
    emit('m', { seat, copy: 'own', type, data });
    if (type === 'settled') {
      fin[seat][data.r] = { sc: data.score, k: data.tick };
      send({ t: 'fin', s: seat, e: epoch, r: data.r, sc: data.score, k: data.tick });
    }
  }
  const own = createMachine({ side: seat, tuning, on: onOwn, duel: true, onInput });

  // ---- the other machine: the replica and the ghost ---------------------------------------------
  function onRep(type, data) {
    emit('m', { seat: other, copy: 'rep', type, data });
    if (type === 'settled') {
      repFin[data.r] = data.score;
      const f = fin[other][data.r];
      if (f && f.sc !== data.score) outOfStep('fin');
    }
  }
  const rep = createMachine({ side: other, tuning, on: onRep, duel: true });
  const ghost = createMachine({ side: other, tuning, on: () => {}, duel: true });
  let linked = false;
  let next = 0; // the next `in` index wanted
  let promise = 0; // the highest tick the replica may reach
  let todo = []; // consecutive inputs waiting for their tick
  let heldIn = new Map(); // `in`s by index, until they are consecutive
  let pendingBeats = []; // beats whose `i` is not reached yet
  const hashes = new Map(); // tick -> the owner's hash
  let off = null; // the owner's tick minus this clock's, ticks
  let holeSince = 0;
  let lastFixAt = lastT;
  let farDirty = true;
  let farMachine = rep;

  function setLinked(v) {
    if (linked === v) return;
    linked = v;
    farDirty = true;
    emit('link', { linked });
  }

  /** The replica cannot be trusted: stop it, ask for a snapshot. */
  function outOfStep(why) {
    if (linked) emit('desync', { seat: other, k: rep.tick, why });
    setLinked(false);
    todo = [];
    heldIn.clear();
    pendingBeats = [];
    hashes.clear();
    sendFix(clock());
  }
  function sendFix(t) {
    lastFixAt = t;
    send({ t: 'fix', s: other });
  }
  function sendSnap() {
    send({ t: 'snap', s: seat, i: inIdx, k: own.tick, st: own.getState() });
  }

  function noteStamp(k, t) {
    const v = k - t * 0.12;
    off = off === null ? v : Math.max(off - 0.01, v);
  }
  const estOwner = (t) => (off === null ? rep.tick : t * 0.12 + off + rttNow() * 0.06);

  function chain() {
    while (heldIn.has(next)) {
      const e = heldIn.get(next);
      heldIn.delete(next);
      todo.push(e);
      next++;
      if (e.tick > promise) promise = e.tick;
    }
  }
  function consumeBeats() {
    if (!pendingBeats.length) return;
    const keep = [];
    for (const b of pendingBeats) {
      if (b.i <= next) {
        if (b.k > promise) promise = b.k;
        if (b.h !== undefined && b.k > rep.tick) hashes.set(b.k, b.h);
      } else keep.push(b);
    }
    pendingBeats = keep;
  }

  function recvIn(m) {
    if (m.s !== other || !Number.isInteger(m.i) || !finite(m.k) || typeof m.a !== 'string') return;
    noteStamp(m.k, clock());
    // Not linked: kept (not dropped) for the snapshot that is about to land, which a reordering
    // link can let the stream overtake; the snapshot throws away what it already contains.
    if ((linked && m.i < next) || heldIn.has(m.i)) return;
    if (!linked && heldIn.size > 400) heldIn.clear();
    const { t, s, i, k, a, ...rest } = m;
    heldIn.set(i, { kind: a, tick: k, ...rest });
    if (!linked) return;
    chain();
    consumeBeats();
  }
  function recvBeat(m) {
    if (m.s !== other || !Number.isInteger(m.i) || !finite(m.k)) return;
    noteStamp(m.k, clock());
    pendingBeats.push({ i: m.i, k: m.k, h: finite(m.h) ? m.h : undefined });
    if (!linked) {
      if (pendingBeats.length > 32) pendingBeats.shift();
      return;
    }
    consumeBeats();
  }
  function recvSnap(m) {
    if (m.s !== other || !Number.isInteger(m.i) || !finite(m.k) || !m.st || typeof m.st !== 'object') return;
    noteStamp(m.k, clock());
    // A snapshot older than a replica that is in step would send it back in time.
    if (linked && m.k < rep.tick) return;
    rep.setState(m.st);
    next = m.i;
    promise = m.k;
    todo = [];
    for (const key of [...heldIn.keys()]) if (key < next) heldIn.delete(key);
    pendingBeats = pendingBeats.filter((b) => b.k >= m.k);
    hashes.clear();
    holeSince = 0;
    farDirty = true;
    setLinked(true);
    chain();
    consumeBeats();
  }

  /** Step the replica as far as the owner has promised (19.4). */
  function replicaRun(t, gap) {
    if (!linked) {
      if (peerHere() && t - lastFixAt >= FIX_RETRY_MS) sendFix(t);
      return;
    }
    // A hole: something the replica waits for has not come for a second.
    const hole = (heldIn.size > 0 && !heldIn.has(next)) || pendingBeats.some((b) => b.i > next);
    if (!hole || gap > 400) holeSince = 0;
    else if (!holeSince) holeSince = t;
    else if (t - holeSince > HOLE_MS) return outOfStep('lost');
    consumeBeats();
    let n = 0;
    for (;;) {
      while (todo.length && todo[0].tick === rep.tick) {
        if (!rep.apply(todo.shift())) return outOfStep('apply');
      }
      if (todo.length && todo[0].tick < rep.tick) return outOfStep('late');
      if (rep.tick >= promise || n >= MAX_STEPS) break;
      rep.step();
      n++;
      if (!linked) return; // an event of this step found it out of step
      const hv = hashes.get(rep.tick);
      if (hv !== undefined) {
        hashes.delete(rep.tick);
        if (rep.hash() !== hv) return outOfStep('hash');
      }
    }
    if (hashes.size > 8) for (const k of hashes.keys()) if (k < rep.tick) hashes.delete(k);
    farDirty = true;
  }

  /** The ghost, built on demand from the replica (19.4): what the far screen draws. */
  function getFar() {
    if (!farDirty) return farMachine;
    farDirty = false;
    if (!linked || rep.stage === 'attract' || rep.stage === 'over') return (farMachine = rep);
    const far = clamp(Math.floor(estOwner(lastNow)), rep.tick, rep.tick + ghostMax);
    ghost.setState(rep.getState());
    while (ghost.tick < far) ghost.step();
    return (farMachine = ghost);
  }

  // ---- my machine's clock ---------------------------------------------------------------------
  /** Step `own` so its tick follows the wall clock (19.3 step 1 and 2). */
  function advanceOwn(t) {
    let dt = (t - lastT) / 1000;
    lastT = t;
    if (!(dt > 0)) dt = 0;
    if (dt > MAX_CATCHUP_S) dt = MAX_CATCHUP_S;
    acc += dt;
    while (acc >= STEP_S) {
      own.step();
      acc -= STEP_S;
    }
    // A multiple of HASH_TICKS passed: the hash of this tick rides on a beat now, before anything
    // of this frame enters.
    if (Math.floor(own.tick / HASH_TICKS) !== Math.floor(lastHashTick / HASH_TICKS)) {
      lastHashTick = own.tick;
      sendBeat(own.hash());
    }
  }
  function sendBeat(h) {
    lastBeatTick = own.tick;
    const m = { t: 'beat', s: seat, i: inIdx, k: own.tick };
    if (h !== undefined) m.h = h;
    send(m);
  }

  // ---- phases -----------------------------------------------------------------------------------
  const underWay = () => phase === 'round' || (phase === 'attract' && own.stage !== 'attract');
  function setPhase(p) {
    if (phase === p) return;
    phase = p;
    emit('phase', { phase, epoch });
  }
  function clearGame() {
    fin = [{}, {}];
    repFin = {};
    result = null;
    part = 0;
    lost = null;
  }

  const cfgMsg = () => ({ t: 'cfg', game: 'hoops', W: cfg.W, H: cfg.H, G: cfg.G, tuning, e: epoch, look, style });
  const stateMsg = (why) => {
    const m = { t: 'state', e: epoch, ph: phase, r: part, res: result, calib: calibOn ? 1 : 0 };
    if (why) m.why = why;
    return m;
  };

  /** Host: a new game. Everything under way is dropped. */
  function newGame(why, quiet) {
    const was = underWay();
    epoch += 1;
    own.reset();
    clearGame();
    phase = 'attract';
    emit('phase', { phase, epoch });
    if (was) {
      emit('void', { why });
      if (why === 'left' || why === 'reload') emit('notice', { text: 'The other iPad dropped out. This round starts over.' });
    }
    if (!quiet) send(stateMsg(why));
  }

  /** Guest: the host's epoch is newer than mine. */
  function adoptEpoch(e, why) {
    const was = underWay();
    epoch = e;
    own.reset();
    clearGame();
    phase = 'attract';
    emit('phase', { phase, epoch });
    if (was) emit('void', { why: why || 'again' });
  }

  function applyTuning(next) {
    if (JSON.stringify(next) === tuningJson()) return false;
    Object.assign(tuning, next);
    own.setTuning(tuning);
    rep.setTuning(tuning);
    ghost.setTuning(tuning);
    return true;
  }
  /** Host: a tuning that waited for the round to end. */
  function tryTuning() {
    if (mode !== 'host' || !wantTuning || phase === 'round') return;
    const w = wantTuning;
    wantTuning = null;
    if (!applyTuning(w)) return;
    emit('cfg', { cfg, tuning });
    send(cfgMsg());
    newGame('asked');
  }

  /** The host's go, and the verdict (19.5), made inside `tick`. */
  function hostDecisions() {
    if (phase === 'attract' && linked && own.stage === 'coin' && rep.stage === 'coin' && own.rolled && rep.rolled && own.countTick < 0) {
      if (own.count(own.tick + GO_TICKS, 0)) {
        part = 0;
        setPhase('round');
        send({ t: 'go', e: epoch, r: 0 });
        emit('go', { r: 0 });
      }
    }
    if (phase !== 'round') return;
    const a = fin[0][part];
    const b = fin[1][part];
    if (!a || !b) return;
    if (a.sc !== b.sc || part >= MAX_OVERTIMES) {
      result = { sc: [a.sc, b.sc], w: a.sc === b.sc ? null : a.sc > b.sc ? 0 : 1, ot: part };
      send({ t: 'over', e: epoch, sc: result.sc, w: result.w, ot: result.ot });
      own.finish();
      rep.finish();
      setPhase('over');
      emit('over', result);
    } else if (own.count(own.tick + GO_TICKS, part + 1)) {
      part += 1;
      send({ t: 'go', e: epoch, r: part });
      emit('go', { r: part });
    } else {
      newGame('left'); // cannot happen: own settled when its fin was made
    }
  }

  // ---- messages ----------------------------------------------------------------------------------
  function onMessage(msg) {
    if (disposed || !msg || typeof msg.t !== 'string') return;
    switch (msg.t) {
      case 'in':
        return recvIn(msg);
      case 'beat':
        return recvBeat(msg);
      case 'snap':
        return recvSnap(msg);
      case 'fix':
        if (msg.s === seat) sendSnap();
        return;
      case 'fin':
        return recvFin(msg);
      case 'sync':
        if (mode === 'host') sync();
        return;
      case 'again':
        if (mode === 'host' && msg.e === epoch) newGame('again');
        return;
      case 'void':
        if (mode === 'host' && msg.e === epoch && underWay()) newGame('left');
        return;
      case 'ask':
        if (mode === 'host') send(stateMsg());
        return;
      case 'cfg':
        if (mode === 'guest') recvCfg(msg);
        return;
      case 'look':
        // a guest's choice of scene: the host takes it as its own and tells both tables
        if (mode === 'host' && isLook(msg.look)) table.setLook(msg.look);
        return;
      case 'style':
        // a guest's choice of style: the same
        if (mode === 'host' && isStyle(msg.style)) table.setStyle(msg.style);
        return;
      case 'state':
        if (mode === 'guest') recvState(msg);
        return;
      case 'go':
        if (mode === 'guest') recvGo(msg);
        return;
      case 'over':
        if (mode === 'guest') recvOver(msg);
        return;
      case 'calib':
        if (mode === 'guest') {
          calibOn = !!msg.on;
          emit('calib', { on: calibOn });
        }
        return;
      default:
    }
  }

  /** A host message about a game: a newer epoch first resets this iPad's machine (19.5). */
  function hostEpoch(e, why) {
    if (!Number.isInteger(e) || e < epoch) return false;
    if (e > epoch) adoptEpoch(e, why);
    return true;
  }

  function recvCfg(m) {
    if (!finite(m.W, m.H, m.G)) return;
    const nc = { W: m.W, H: m.H, G: m.G };
    const worldChanged = nc.W !== cfg.W || nc.H !== cfg.H || nc.G !== cfg.G;
    cfg = nc;
    const tuneChanged = m.tuning && typeof m.tuning === 'object' ? applyTuning(sanitizeTuning(m.tuning)) : false;
    if (worldChanged || tuneChanged) emit('cfg', { cfg, tuning });
    if (isLook(m.look) && m.look !== look) {
      look = m.look;
      emit('look', { look });
    }
    if (isStyle(m.style) && m.style !== style) {
      style = m.style;
      emit('style', { style });
    }
  }

  function recvState(m) {
    if (!hostEpoch(m.e, m.why)) return;
    const c = !!m.calib;
    if (c !== calibOn) {
      calibOn = c;
      emit('calib', { on: calibOn });
    }
    if (m.ph === 'over' && m.res && typeof m.res === 'object') {
      if (phase === 'round') recvOver({ ...m.res, e: m.e });
      else if (phase !== 'over' && phase !== 'idle') {
        // This iPad was reloaded after the result: it waits for the next game.
        result = m.res;
        setPhase('idle');
      }
    } else if (m.ph === 'round' && own.stage === 'attract' && phase === 'attract') {
      send({ t: 'void', e: epoch }); // I dropped this round and the host did not
    }
    if (firstState) {
      firstState = false;
      sendSnap();
    }
  }

  function recvGo(m) {
    if (!hostEpoch(m.e) || !Number.isInteger(m.r)) return;
    if (phase === 'over' || phase === 'idle') return;
    if (phase === 'round' && m.r <= part) return; // a repeat
    advanceOwn(clock());
    const lead = Math.max(1, GO_TICKS - Math.round(rttNow() * 0.06));
    if (!own.count(own.tick + lead, m.r)) {
      send({ t: 'void', e: epoch });
      return;
    }
    part = m.r;
    setPhase('round');
    emit('go', { r: m.r });
  }

  function recvFin(m) {
    if (m.s !== other || !Number.isInteger(m.r) || !finite(m.sc, m.k)) return;
    if (mode === 'guest' ? !hostEpoch(m.e) : m.e !== epoch) return;
    fin[other][m.r] = { sc: m.sc, k: m.k };
    if (repFin[m.r] !== undefined && repFin[m.r] !== m.sc) outOfStep('fin');
  }

  function recvOver(m) {
    if (!hostEpoch(m.e) || !Array.isArray(m.sc) || !finite(m.sc[0], m.sc[1]) || !Number.isInteger(m.ot)) return;
    if (phase === 'over') return;
    result = { sc: [m.sc[0], m.sc[1]], w: m.w === 0 || m.w === 1 ? m.w : null, ot: m.ot };
    own.finish();
    rep.finish();
    farDirty = true;
    setPhase('over');
    const mine = fin[seat][m.ot];
    if (mine && mine.sc !== result.sc[seat]) emit('desync', { seat, k: mine.k });
    emit('over', result);
  }

  // ---- the host's side of a joining or a reloaded guest -------------------------------------------
  function sync() {
    if (mode !== 'host') return;
    const was = underWay();
    if (was) newGame('reload', true);
    setLinked(false); // the guest's machine is a new one
    lastFixAt = clock();
    send(cfgMsg());
    send(stateMsg(was ? 'reload' : ''));
    sendSnap();
  }

  function onPeer(ev) {
    if (disposed) return;
    if (ev === 'left') {
      setLinked(false);
      lastFixAt = clock();
      if (!underWay()) return;
      if (mode === 'host') newGame('left');
      else {
        const e = epoch;
        own.reset();
        clearGame();
        phase = 'attract';
        emit('phase', { phase, epoch });
        emit('void', { why: 'left' });
        emit('notice', { text: 'The other iPad dropped out. This round starts over.' });
        lost = e;
        send({ t: 'void', e });
      }
      return;
    }
    sendSnap();
    if (mode === 'host') send(stateMsg());
    else if (lost !== null && lost === epoch) send({ t: 'void', e: lost });
  }

  // ---- the frame ------------------------------------------------------------------------------
  function tick(t) {
    if (disposed) return;
    const gap = t - lastNow;
    advanceOwn(t);
    lastNow = t;
    if (mode === 'host') {
      tryTuning();
      hostDecisions();
    }
    const active = own.stage !== 'attract' && own.stage !== 'over';
    if (own.tick - lastBeatTick >= (active ? BEAT_TICKS : BEAT_IDLE_TICKS)) sendBeat();
    replicaRun(t, gap);
    farDirty = true;
  }

  const table = {
    mode,
    seat,
    own,
    rep,
    get far() {
      return getFar();
    },
    get cfg() {
      return cfg;
    },
    get tuning() {
      return tuning;
    },
    /** The scene in use, 0..2 (tuning.js LOOKS). */
    get look() {
      return look;
    },
    /** Host: the scene. It is applied here at once and sent to the guest in a `cfg` message; the round goes on. */
    setLook(v) {
      if (mode !== 'host' || !isLook(v)) return false;
      if (v !== look) {
        look = v;
        emit('look', { look });
      }
      send(cfgMsg());
      return true;
    },
    /** Guest: ask the host for a scene. It comes back in the host's next `cfg`. */
    askLook(v) {
      if (mode !== 'guest' || !isLook(v)) return false;
      return send({ t: 'look', look: v });
    },
    /** The view in use, 0 Classic or 1 3D (tuning.js STYLES). */
    get style() {
      return style;
    },
    /** Host: the style. Kept here at once and sent to the guest in a `cfg` message; the runner decides when it shows. */
    setStyle(v) {
      if (mode !== 'host' || !isStyle(v)) return false;
      if (v !== style) {
        style = v;
        emit('style', { style });
      }
      send(cfgMsg());
      return true;
    },
    /** Guest: ask the host for a style. It comes back in the host's next `cfg`. */
    askStyle(v) {
      if (mode !== 'guest' || !isStyle(v)) return false;
      return send({ t: 'style', style: v });
    },
    /** A game is under way (a round, or the countdown to one): a style change waits for the next. */
    get underWay() {
      return underWay();
    },
    get linked() {
      return linked;
    },
    get phase() {
      return phase;
    },
    get epoch() {
      return epoch;
    },
    get part() {
      return part;
    },
    get result() {
      return result;
    },
    get calibOn() {
      return calibOn;
    },
    get lastTick() {
      return lastNow;
    },
    get canCoin() {
      return phase === 'attract' && own.stage === 'attract' && linked && peerHere();
    },
    tick,
    coin() {
      return table.canCoin ? own.coin() : false;
    },
    grab: (id) => own.grab(id),
    hold: (id, x, y, z) => own.hold(id, x, y, z),
    drop: (id, x, y) => own.drop(id, x, y),
    shoot: (id, shot) => own.shoot(id, shot),
    again() {
      if (mode === 'host') newGame('again');
      else send({ t: 'again', e: epoch });
    },
    onMessage,
    onPeer,
    sync,
    resync() {
      if (disposed) return;
      sendFix(clock());
      sendSnap();
      if (mode === 'guest') send({ t: 'ask' });
    },
    applyState(msg) {
      onMessage(msg);
    },
    requestCfg(newCfg, newTuning) {
      if (mode !== 'host') return;
      if (newCfg && finite(newCfg.W, newCfg.H, newCfg.G)) {
        cfg = { W: newCfg.W, H: newCfg.H, G: newCfg.G };
        emit('cfg', { cfg, tuning });
        send(cfgMsg());
      }
      if (newTuning && typeof newTuning === 'object') wantTuning = sanitizeTuning(newTuning);
      tryTuning();
    },
    setCalib(on) {
      if (mode !== 'host') return;
      calibOn = !!on;
      send({ t: 'calib', on: calibOn ? 1 : 0 });
      emit('calib', { on: calibOn });
    },
    dispose() {
      disposed = true;
    },
  };
  return table;
}
