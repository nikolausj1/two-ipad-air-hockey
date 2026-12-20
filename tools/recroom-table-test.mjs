// Headless test for Rec Room's table (public/recroom/table.js): a host table and a
// guest table run against each other with a fake clock and a fake link.
// Run: node tools/recroom-table-test.mjs
import { createTable } from '../public/recroom/table.js';
import { sanitizeTuning } from '../public/recroom/tuning.js';
import { createSim, DT } from '../public/recroom/games/shuffleboard/sim.js';
import { puckValue, PUCKS_EACH } from '../public/recroom/games/shuffleboard/rules.js';

// The shot library below was measured on the friction and drag of 2026-12-16; the defaults have moved
// (1000 and 1.2), so these tables keep the old two. Nothing here is about the numbers themselves.
const OLD_PHYSICS = { friction: 900, drag: 1.8 };

let failures = 0;
let checks = 0;
function check(name, cond, detail) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && detail !== undefined ? '  -> ' + detail : ''));
  if (!cond) failures++;
}
const J = (v) => JSON.stringify(v);

// ---------------------------------------------------------------------------
// Harness

const CFG = { W: 820, H: 1180, G: 83 };
const VIEW = { w: 820, h: 1180 };
const STEP = 1000 / 60;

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

/**
 * Two tables (or one, in solo) on a fake clock and a fake link.
 * opt: { rule, mode, latHG, latGH, spinMs, summaryMs, target, seed, rtt, guestPeer, botSeat }
 */
function makeWorld(opt = {}) {
  const w = {
    t: 0,
    queue: [],
    seq: 0,
    sent: [], // every message ever sent: { from, msg }
    log: [], // every delivery: { t, to, type, spinning }
    stalled: { host: false, guest: false },
    ev: { host: [], guest: [] },
    lat: { toGuest: opt.latHG ?? 40, toHost: opt.latGH ?? 40 },
    tuning: { ...sanitizeTuning(null), ...OLD_PHYSICS, spinMs: opt.spinMs ?? 300, summaryMs: opt.summaryMs ?? 1000 },
    host: null,
    guest: null,
  };
  const solo = opt.mode === 'solo';
  function make(role) {
    const mode = solo ? 'solo' : role;
    const to = role === 'host' ? 'guest' : 'host';
    return createTable({
      mode,
      cfg: { ...CFG },
      tuning: w.tuning,
      target: opt.target,
      rule: opt.rule,
      view: VIEW,
      botSeat: opt.botSeat,
      random: mulberry32((opt.seed ?? 1) + (role === 'host' ? 0 : 99)),
      now: () => w.t,
      on: (type, data) => w.ev[role].push([type, data]),
      send: (msg) => {
        w.sent.push({ from: role, msg: JSON.parse(J(msg)) });
        w.queue.push({ at: w.t + (role === 'host' ? w.lat.toGuest : w.lat.toHost), seq: w.seq++, to, msg: JSON.parse(J(msg)) });
        return true;
      },
      rtt: role === 'host' ? opt.rtt ?? (() => w.lat.toGuest + w.lat.toHost) : undefined,
      peerPresent: role === 'guest' && opt.guestPeer === false ? () => false : () => true,
    });
  }
  w.make = make;
  w.host = make('host');
  if (!solo) {
    w.guest = make('guest');
    w.host.onPeer('joined'); // as the app does when the guest connects
  }
  /** Throw the guest away and start a new one with the same cfg and tuning. */
  w.newGuest = () => {
    w.ev.guest = [];
    w.guest = make('guest');
    return w.guest;
  };
  function deliver() {
    w.queue.sort((a, b) => a.at - b.at || a.seq - b.seq);
    while (w.queue.length && w.queue[0].at <= w.t + 1e-9) {
      const m = w.queue.shift();
      const rx = w[m.to];
      w.log.push({ t: w.t, to: m.to, type: m.msg.t, spinning: !!rx && rx.spinning });
      if (rx) rx.onMessage(m.msg);
    }
  }
  w.step = () => {
    w.t += STEP;
    deliver();
    for (const r of ['host', 'guest']) if (w[r] && !w.stalled[r]) w[r].tick(w.t);
  };
  w.advance = (ms) => {
    const end = w.t + ms;
    while (w.t + 1e-9 < end) w.step();
  };
  /** Step until done() (checked after each step and its hook), at most maxMs. True when done. */
  w.run = (maxMs, hook, done) => {
    const end = w.t + maxMs;
    while (w.t < end) {
      w.step();
      if (hook) hook();
      if (done && done()) return true;
    }
    return false;
  };
  return w;
}

// ---- shots: lane coordinates, fired from the table's home spot toward y = 0
// Speeds found by sweeping a lone puck on CFG with the defaults of 2026-12-16 (OLD_PHYSICS; see the shot library check).
const V = { OFF: 5800, D3: 5060, D2: 4725, D1: 4000, SHORT: 2000 };
const shotFrom = (tb, dx, v, vx = 0) => ({ x: tb.sim.geo.homeX + dx, y: tb.sim.geo.homeY, vx, vy: -v });

// A varied list per seat; the round number shifts it so rounds differ.
const LIST = [
  [[-250, V.D3, 0], [-80, V.D2, 10], [120, V.D1, -10], [260, V.SHORT, 0], [-170, 4400, 0], [30, 4800, 20], [170, 4100, 0], [-30, 3300, 0]],
  [[-170, 4400, 0], [30, 4800, 20], [170, 4100, 0], [-30, 3300, 0], [-250, V.D3, 0], [-80, V.D2, 10], [120, V.D1, -10], [260, V.SHORT, 0]],
];
function variedShot(tb, seat) {
  const k = PUCKS_EACH - tb.match.left[seat];
  const e = LIST[seat][(k + tb.match.round * 3) % LIST[seat].length];
  return shotFrom(tb, e[0], e[1], e[2]);
}

/** Per-frame hook: any device that may shoot fires shotFn(table, seat). */
function autoplay(w, shotFn, onFire, roles = ['host', 'guest']) {
  return () => {
    for (const r of roles) {
      const tb = w[r];
      if (!tb) continue;
      const seat = tb.localSeat();
      if (seat < 0 || !tb.canShoot(seat)) continue;
      const shot = shotFn(tb, seat, r);
      if (shot && tb.fire(shot, seat) && onFire) onFire(r, seat);
    }
  };
}

// ---- agreement
const idle = (w) =>
  w.queue.length === 0 && ['host', 'guest'].every((r) => !w[r].sim.moving && !w[r].spinning);

/** Names of the fields in which host and guest differ (empty = they agree). */
function diffs(w, a = w.host, b = w.guest) {
  const d = [];
  if (J(a.sim.getState().pucks) !== J(b.sim.getState().pucks)) d.push('pucks');
  if (J(a.match.getState()) !== J(b.match.getState())) d.push('match');
  if (J(a.turns.getState()) !== J(b.turns.getState())) d.push('turns');
  if (a.epoch !== b.epoch) d.push('epoch');
  if (!(Math.abs(a.lane.angle - b.lane.angle) <= 1e-9)) d.push('angle');
  return d;
}

/** Checks agreement at every new settled state during a run. */
function watcher(w) {
  const r = {
    n: 0,
    pauses: 0,
    bad: [],
    lastKey: null,
    step() {
      if (!idle(w)) return;
      const key = J([w.host.turns.getState(), w.host.match.getState(), w.host.epoch]);
      if (key === r.lastKey) return;
      r.lastKey = key;
      r.n++;
      if (w.host.turns.phase === 'pause') r.pauses++;
      const d = diffs(w);
      if (d.length) r.bad.push(`t=${Math.round(w.t)} ${w.host.turns.phase} round ${w.host.match.round}: ${d.join(',')}`);
    },
  };
  return r;
}

/** Run with no more shots until everything is quiet (or maxMs). */
const settleAll = (w, maxMs = 20000) => w.run(maxMs, null, () => idle(w));
const evs = (w, role, type) => w.ev[role].filter((e) => e[0] === type);
const matchOver = (w) => w.host.match.over && w.host.turns.phase === 'over' && (!w.guest || w.guest.turns.phase === 'over');

// ---------------------------------------------------------------------------
// Scenarios

function shotLibrary() {
  const tuning = sanitizeTuning(OLD_PHYSICS);
  const geo = createSim(CFG, tuning).geo;
  const fly = (v) => {
    const sim = createSim(CFG, tuning);
    const p = sim.shoot({ owner: 0, x: geo.homeX, y: geo.homeY, vx: 0, vy: -v });
    for (let i = 0; i < 40000 && sim.moving; i++) sim.step();
    return { sim, p };
  };
  check('library: D1 rests in the 1 zone', puckValue(geo, fly(V.D1).p) === 1);
  check('library: D2 rests in the 2 zone', puckValue(geo, fly(V.D2).p) === 2);
  check('library: D3 rests in the 3 zone', puckValue(geo, fly(V.D3).p) === 3);
  const s = fly(V.SHORT);
  check('library: SHORT stops short of the far foul line and settle removes it', s.p.y + geo.r > geo.farFoulY && s.sim.settle().removed.length === 1 && s.sim.pucks.length === 0);
  check('library: OFF leaves the far end', fly(V.OFF).sim.pucks.length === 0);
  check('library: step is DT based (sanity)', DT === 1 / 120);
}

function scenarioFullMatch() {
  const w = makeWorld({ latHG: 40, latGH: 40, seed: 7 });
  const watch = watcher(w);
  const fired = { host: 0, guest: 0 };
  const play = autoplay(w, variedShot, (r) => fired[r]++);
  const ended = w.run(1200000, () => { watch.step(); play(); }, () => matchOver(w));
  settleAll(w);
  check('1 match: ends on both devices', ended && w.host.match.over && w.guest.match.over);
  check('1 match: both devices shot', fired.host > 0 && fired.guest > 0, J(fired));
  check('1 match: agreed at every settled point', watch.bad.length === 0 && watch.n > 20, `${watch.n} points, bad: ${J(watch.bad.slice(0, 3))}`);
  check('1 match: same winner', w.host.match.winner === w.guest.match.winner, `${w.host.match.winner} vs ${w.guest.match.winner}`);
  check('1 match: same scores', J(w.host.match.scores) === J(w.guest.match.scores), `${J(w.host.match.scores)} vs ${J(w.guest.match.scores)}`);
  check('1 match: final tables agree', diffs(w).length === 0, J(diffs(w)));
  check('1 match: host emitted exactly one over', evs(w, 'host', 'over').length === 1, evs(w, 'host', 'over').length);
  check('1 match: guest emitted exactly one over', evs(w, 'guest', 'over').length === 1, evs(w, 'guest', 'over').length);
  const hr = evs(w, 'host', 'round');
  const gr = evs(w, 'guest', 'round');
  check('1 match: round events equal in number and one per round', hr.length === gr.length && hr.length === w.host.match.round, `${hr.length} ${gr.length} rounds ${w.host.match.round}`);
  check('1 match: round summaries equal', J(hr.map((e) => e[1].summary)) === J(gr.map((e) => e[1].summary)));
}

function scenarioSolo() {
  const w = makeWorld({ mode: 'solo', seed: 3 });
  let followed = true;
  const play = autoplay(w, variedShot);
  const ended = w.run(1200000, () => {
    if (w.host.localSeat() !== w.host.turns.turn) followed = false;
    play();
  }, () => w.host.match.over && w.host.turns.phase === 'over');
  check('2 solo: match ends with match.over', ended && w.host.match.over);
  check('2 solo: localSeat follows turns.turn throughout', followed);
  check('2 solo: sent nothing', w.sent.length === 0);
  check('2 solo: one over event', evs(w, 'host', 'over').length === 1);
}

function scenarioLatencies() {
  for (const lat of [0, 250]) {
    const w = makeWorld({ latHG: lat, latGH: lat, summaryMs: 1000, seed: 11 });
    const watch = watcher(w);
    const play = autoplay(w, variedShot);
    w.run(600000, () => { watch.step(); play(); }, () => watch.pauses >= 2);
    check(`3 latency ${lat}: two round ends reached`, watch.pauses >= 2, watch.pauses);
    check(`3 latency ${lat}: agreed at every settled point`, watch.bad.length === 0 && watch.n > 8, `${watch.n} points, bad: ${J(watch.bad.slice(0, 3))}`);
    check(`3 latency ${lat}: summaries equal at round end`, J(w.host.summary) === J(w.guest.summary) && w.host.summary !== null);
  }
}

function scenarioGuestReload() {
  const w = makeWorld({ seed: 5 });
  const fired = { host: 0, guest: 0 };
  const play = autoplay(w, variedShot, (r) => fired[r]++);
  const total = () => fired.host + fired.guest;
  w.run(120000, play, () => total() >= 3);
  settleAll(w);
  check('4 reload: three shots were played, pucks on the table', total() === 3 && w.host.sim.pucks.length > 0, `${total()} shots, ${w.host.sim.pucks.length} pucks`);
  const g2 = w.newGuest();
  check('4 reload: the new guest starts out of step', J(g2.match.getState()) !== J(w.host.match.getState()) || J(g2.sim.getState().pucks) !== J(w.host.sim.getState().pucks));
  g2.resync();
  settleAll(w, 3000);
  w.advance(500);
  const d = diffs(w);
  check('4 reload: pucks agree after resync', !d.includes('pucks'));
  check('4 reload: match agrees after resync', !d.includes('match'));
  check('4 reload: turns agree after resync', !d.includes('turns'));
  check('4 reload: epoch agrees after resync', !d.includes('epoch'));
  check('4 reload: angle agrees after resync', !d.includes('angle'));
  const watch = watcher(w);
  const before = total();
  w.run(120000, () => { watch.step(); play(); }, () => total() >= before + 3);
  settleAll(w);
  watch.step();
  check('4 reload: play continues and the tables keep agreeing', total() >= before + 3 && diffs(w).length === 0 && watch.bad.length === 0, J(watch.bad.slice(0, 3)));
}

/** Get to a quiet table where it is `seat`'s turn to aim (the other device shoots if it must). */
function toTurnOf(w, seat) {
  const mine = seat === 0 ? 'guest' : 'host';
  const play = autoplay(w, variedShot, null, [mine]);
  w.run(60000, play, () => idle(w) && w.host.turns.phase === 'aim' && w.host.turns.turn === seat);
}

function scenarioOutOfTurn() {
  const w = makeWorld({ seed: 2 });
  toTurnOf(w, 0);
  const h = w.host;
  const snap = () => J([h.sim.getState(), h.match.getState(), h.turns.getState()]);
  const before = snap();
  const sentBefore = w.sent.length;
  h.onMessage({ t: 'shot', e: h.epoch, x: 410, y: h.sim.geo.homeY, vx: 0, vy: -3000 });
  const newMsgs = w.sent.slice(sentBefore).filter((s) => s.from === 'host').map((s) => s.msg.t);
  check('5 out of turn: host was in its own aim turn', h.turns.turn === 0 && h.turns.phase === 'aim');
  check('5 out of turn: host state unchanged', snap() === before);
  check('5 out of turn: host sent a state message', newMsgs.includes('state'), J(newMsgs));
  settleAll(w);
  check('5 out of turn: the guest still agrees', diffs(w).length === 0, J(diffs(w)));
}

function scenarioStaleShot() {
  const w = makeWorld({ seed: 4 });
  const h = w.host;
  let oldEpoch = h.epoch;
  let sharp = false;
  for (let i = 0; i < 20 && !sharp; i++) {
    oldEpoch = h.epoch;
    h.again();
    sharp = h.turns.phase === 'aim' && h.turns.turn === 1;
    if (!sharp) w.advance(w.tuning.spinMs + 400);
  }
  const phase = h.turns.phase;
  const left = J(h.match.left);
  const sentBefore = w.sent.length;
  check('6 stale shot: epoch moved on', oldEpoch < h.epoch, `${oldEpoch} < ${h.epoch}`);
  check('6 stale shot: set up with the guest up to aim (sharp case)', sharp);
  h.onMessage({ t: 'shot', e: oldEpoch, x: 410, y: h.sim.geo.homeY, vx: 0, vy: -3000 });
  check('6 stale shot: no puck', h.sim.pucks.length === 0, h.sim.pucks.length);
  check('6 stale shot: phase unchanged', h.turns.phase === phase, `${phase} -> ${h.turns.phase}`);
  check('6 stale shot: pucks left unchanged', J(h.match.left) === left);
  check('6 stale shot: nothing sent back', w.sent.length === sentBefore);
}

function scenarioDoubleAgain() {
  const w = makeWorld({ seed: 6 });
  const play = autoplay(w, variedShot);
  let n = 0;
  w.run(60000, () => { play(); }, () => (n = w.host.sim.pucks.length) >= 2 && idle(w));
  const e0 = w.host.epoch;
  w.guest.again();
  w.guest.again();
  settleAll(w);
  w.advance(w.tuning.spinMs + 600);
  settleAll(w);
  check('7 double again: host epoch up by exactly 1', w.host.epoch === e0 + 1, `${e0} -> ${w.host.epoch}`);
  check('7 double again: guest epoch matches', w.guest.epoch === w.host.epoch);
  check('7 double again: tables agree', diffs(w).length === 0, J(diffs(w)));
  check('7 double again: scores 0-0 on both', J(w.host.match.scores) === '[0,0]' && J(w.guest.match.scores) === '[0,0]');
  check('7 double again: table was cleared', w.host.sim.pucks.length === 0 && w.guest.sim.pucks.length === 0 && n >= 2);
  check('7 double again: a restart event on the guest', evs(w, 'guest', 'restart').length >= 1);
}

function scenarioTarget() {
  const w = makeWorld({ seed: 8 });
  w.host.again({ target: 11 });
  settleAll(w);
  check('8 target: host target is 11', w.host.match.target === 11);
  check('8 target: guest target is 11', w.guest.match.target === 11);
  check('8 target: tables agree', diffs(w).length === 0, J(diffs(w)));
}

function scenarioEarlyShot() {
  for (const variant of ['rtt 160', 'rtt 0']) {
    const w = makeWorld({ latHG: 120, latGH: 0, spinMs: 300, seed: 9, rtt: variant === 'rtt 0' ? () => 0 : undefined });
    const watch = watcher(w);
    const fired = { host: 0, guest: 0 };
    const play = autoplay(w, variedShot, (r) => fired[r]++);
    w.run(300000, () => { watch.step(); play(); }, () => fired.host + fired.guest >= 8 && idle(w));
    settleAll(w);
    watch.step();
    // Host shots that reached the guest while it was still turning.
    const early = w.log.filter((m) => m.to === 'guest' && m.type === 'shot' && m.spinning).length;
    const guestPlayed = evs(w, 'guest', 'shot').filter((e) => !e[1].local).length;
    console.log(`     info: ${variant}: ${early} host shot(s) reached the guest mid-spin`);
    check(`9 early shot (${variant}): host fired at least 3 shots`, fired.host >= 3, fired.host);
    check(`9 early shot (${variant}): the guest played every host shot`, guestPlayed === fired.host, `${guestPlayed} of ${fired.host}`);
    check(`9 early shot (${variant}): tables agree at every settled point`, watch.bad.length === 0 && watch.n >= 3, `${watch.n} points, bad: ${J(watch.bad.slice(0, 3))}`);
    check(`9 early shot (${variant}): round ended on both with the same summary`, w.host.turns.phase === 'pause' && J(w.host.summary) === J(w.guest.summary), w.host.turns.phase);
  }
}

function scenarioStalledGuest() {
  const w = makeWorld({ spinMs: 200, seed: 12 });
  const fired = { host: 0, guest: 0 };
  let slowDone = false;
  const shotFn = (tb, seat, r) => {
    if (r === 'guest' && !slowDone) {
      slowDone = true;
      return shotFrom(tb, 0, 300); // gentle: stops within a fraction of a second
    }
    return variedShot(tb, seat);
  };
  const play = autoplay(w, shotFn, (r) => fired[r]++);
  w.run(60000, play, () => fired.guest >= 1);
  check('10 stalled guest: the guest fired first', fired.guest === 1);
  w.stalled.guest = true;
  const t0 = w.t;
  const hostBefore = fired.host;
  const hostPlay = autoplay(w, variedShot, (r) => fired[r]++, ['host']);
  const reached = () => w.log.some((m) => m.t > t0 && m.to === 'guest' && m.type === 'shot');
  w.run(8000, hostPlay, () => w.t - t0 >= 400 && fired.host > hostBefore && reached());
  check('10 stalled guest: host settled, spun and fired meanwhile', fired.host > hostBefore && reached());
  const gShotsBefore = evs(w, 'guest', 'shot').filter((e) => !e[1].local).length;
  w.stalled.guest = false;
  settleAll(w);
  w.advance(300);
  settleAll(w);
  const gShots = evs(w, 'guest', 'shot').filter((e) => !e[1].local).length;
  check('10 stalled guest: the guest played the host shot after waking', gShots > gShotsBefore || gShots >= fired.host, `${gShotsBefore} -> ${gShots}, host fired ${fired.host}`);
  check('10 stalled guest: tables agree after everything settles', diffs(w).length === 0, J(diffs(w)));
  check('10 stalled guest: both have the same pucks left to shoot', J(w.host.match.left) === J(w.guest.match.left), `${J(w.host.match.left)} vs ${J(w.guest.match.left)}`);
}

function scenarioCfgChange() {
  const w = makeWorld({ seed: 13 });
  const tuning = w.tuning;
  let fired = false;
  const play = autoplay(w, variedShot, () => (fired = true), ['host']);
  w.run(60000, play, () => fired && w.host.sim.moving);
  const hostFirst = fired;
  if (!hostFirst) {
    // The guest is first: let it shoot, then it is the host's turn.
    w.run(60000, autoplay(w, variedShot, null, ['guest']), () => w.host.sim.moving);
  }
  w.host.requestCfg({ W: 820, H: 1180, G: 120 }, tuning);
  w.advance(100);
  check('11 cfg: not applied while pucks move', w.host.sim.moving && w.host.cfg.G === 83, `moving ${w.host.sim.moving} G ${w.host.cfg.G}`);
  settleAll(w);
  w.advance(300);
  settleAll(w);
  check('11 cfg: host has G 120 after settle', w.host.cfg.G === 120, w.host.cfg.G);
  check('11 cfg: guest has G 120 after settle', w.guest.cfg.G === 120, w.guest.cfg.G);
  check('11 cfg: sim.geo equal', J(w.host.sim.geo) === J(w.guest.sim.geo));
  check('11 cfg: geometry really changed', w.host.sim.geo.L === 2 * 1180 + 120, w.host.sim.geo.L);
  check('11 cfg: host emitted cfg', evs(w, 'host', 'cfg').length >= 1);
  check('11 cfg: guest emitted cfg', evs(w, 'guest', 'cfg').length >= 1);
  check('11 cfg: tables agree', diffs(w).length === 0, J(diffs(w)));
}

/** Eight shots a round: the seat in `deep` shoots 3/2/1/1 zone pucks, others fall short or go off. */
function roundShots(plan) {
  return (tb, seat) => {
    const kind = plan[tb.match.round - 1] || plan[plan.length - 1];
    const k = PUCKS_EACH - tb.match.left[seat];
    const xs = [-250, -100, 50, 200];
    const dx = xs[k] + (seat === 1 ? 40 : 0);
    if (kind === 'none') return shotFrom(tb, dx, seat === 0 ? V.SHORT : V.OFF);
    const deepSeat = kind === 'deep0' ? 0 : 1;
    if (seat === deepSeat) return shotFrom(tb, dx, [V.D3, V.D2, V.D1, V.D1][k]);
    return shotFrom(tb, dx, V.SHORT);
  };
}

function scenarioSummary() {
  const w = makeWorld({ summaryMs: 1500, seed: 14 });
  const play = autoplay(w, roundShots(['deep0', 'none', 'deep1']));
  const both = (ph) => w.host.turns.phase === ph && w.guest.turns.phase === ph && idle(w);
  const expectWinner = [0, null, 1];
  let first = w.host.match.first;
  for (let r = 1; r <= 3; r++) {
    const ok = w.run(120000, play, () => both('pause'));
    const tag = `12 summary round ${r}`;
    check(`${tag}: both tables reach pause`, ok);
    const s = w.host.summary;
    check(`${tag}: summaries equal and present`, s !== null && J(w.host.summary) === J(w.guest.summary));
    check(`${tag}: winner ${expectWinner[r - 1]}`, s.winner === expectWinner[r - 1], J(s));
    if (expectWinner[r - 1] !== null) check(`${tag}: scored 7 (3+2+1+1)`, s.points === 7, s.points);
    else check(`${tag}: scoreless (no points, nothing counted)`, s.points === 0 && s.counted.length === 0);
    check(`${tag}: nobody can shoot`, [w.host, w.guest].every((t) => !t.canShoot(0) && !t.canShoot(1)));
    const nextFirst = s.winner !== null ? s.winner : first;
    w.advance(1500 + 200);
    settleAll(w);
    first = nextFirst;
    check(`${tag}: next round started`, w.host.match.round === r + 1 && w.guest.match.round === r + 1, `${w.host.match.round}`);
    check(`${tag}: next round's first seat is ${nextFirst}`, w.host.match.first === nextFirst && w.guest.match.first === nextFirst, `${w.host.match.first}`);
    check(`${tag}: the table turned to that seat`, w.host.turns.turn === nextFirst && w.guest.turns.turn === nextFirst, `${w.host.turns.turn}/${w.guest.turns.turn}`);
    check(`${tag}: summary cleared and tables agree`, w.host.summary === null && w.guest.summary === null && diffs(w).length === 0, J(diffs(w)));
  }
  // The device that shoots first is the winner's: check via shot events.
  const shotSeats = evs(w, 'host', 'shot').map((e) => e[1].seat);
  const startsOfRound = (r) => shotSeats[(r - 1) * 2 * PUCKS_EACH];
  check('12 summary: round 2 was opened by the round 1 winner', startsOfRound(2) === 0, startsOfRound(2));
  check('12 summary: round 3 was opened by the same seat (scoreless round)', startsOfRound(3) === 0, startsOfRound(3));
}

function scenarioNoPeer() {
  const w = makeWorld({ seed: 15, guestPeer: false });
  toTurnOf(w, 1);
  const g = w.guest;
  const left = J(g.match.left);
  const sentBefore = w.sent.length;
  const ok = g.fire(shotFrom(g, 0, V.D1));
  check('13 no peer: fire returns false on the guest\'s turn', g.canShoot(1) && ok === false);
  check('13 no peer: a notice event was emitted', evs(w, 'guest', 'notice').length >= 1);
  check('13 no peer: match.left unchanged', J(g.match.left) === left);
  check('13 no peer: the puck is still in hand and nothing was sent', g.turns.phase === 'aim' && g.sim.pucks.length === w.host.sim.pucks.length && w.sent.length === sentBefore);
}

function scenarioBot() {
  const w = makeWorld({ mode: 'solo', botSeat: 1, seed: 16 });
  const t = w.host;
  const play = autoplay(w, variedShot);
  w.run(60000, play, () => t.turns.turn === 1 && t.turns.phase === 'aim');
  check('14 bot: it is the bot seat\'s turn', t.turns.turn === 1 && t.turns.phase === 'aim');
  check('14 bot: localSeat is -1', t.localSeat() === -1, t.localSeat());
  check('14 bot: the finger cannot fire', t.fire(shotFrom(t, 0, V.D1)) === false);
  const left = t.match.left[1];
  check('14 bot: the bot can fire for seat 1', t.fire(shotFrom(t, 0, V.D1), 1) === true && t.match.left[1] === left - 1);

  // Against the computer the table never turns: both seats shoot from the same end.
  const s = makeWorld({ mode: 'solo', botSeat: 1, seed: 21 });
  const b = s.host;
  let turned = false;
  const seats = new Set();
  const ended = s.run(1200000, () => {
    if (b.lane.angle !== 0) turned = true;
    if (b.turns.phase === 'aim' && b.hand) {
      seats.add(b.turns.turn);
      b.fire(variedShot(b, b.turns.turn), b.turns.turn);
    }
  }, () => b.match.over && b.turns.phase === 'over');
  check('14 bot: a whole match is played', ended && b.match.over);
  check('14 bot: both seats shot', seats.has(0) && seats.has(1));
  check('14 bot: the table angle stays 0 all match', b.still === true && !turned);
  check('14 bot: no spin event (no spin sound)', evs(s, 'host', 'spin').length === 0, evs(s, 'host', 'spin').length);
  check('14 bot: turn events still mark each new turn', evs(s, 'host', 'turn').length >= 8, evs(s, 'host', 'turn').length);

  // Pass and play still turns: someone sits at each end.
  const pw = makeWorld({ mode: 'solo', seed: 21 });
  const pt = pw.host;
  const playPass = autoplay(pw, variedShot);
  let seat1Angle = null;
  pw.run(60000, () => {
    if (pt.turns.turn === 1 && pt.turns.phase === 'aim') seat1Angle = pt.lane.angle;
    else playPass();
  }, () => seat1Angle !== null);
  check('14 pass and play: the table has turned for seat 1', pt.still === false && seat1Angle === Math.PI, seat1Angle);
  check('14 pass and play: a spin event was emitted', evs(pw, 'host', 'spin').length >= 1);
}

function scenarioEvents() {
  const w = makeWorld({ seed: 17 });
  const script = [shotFrom(w.host, -110, 5000), shotFrom(w.host, -110, 5500), shotFrom(w.host, 150, V.OFF), shotFrom(w.host, 100, V.SHORT)];
  const shooters = [];
  let i = 0;
  const play = autoplay(w, () => script[i], (r) => { shooters.push(r); i++; });
  w.run(120000, () => { if (i < script.length) play(); }, () => i >= script.length && idle(w));
  settleAll(w);
  const n = (role, type, local) => evs(w, role, type).filter((e) => local === undefined || e[1].local === local).length;
  const byHost = shooters.filter((r) => r === 'host').length;
  const byGuest = shooters.filter((r) => r === 'guest').length;
  check('15 events: all scripted shots were taken', shooters.length === script.length);
  check('15 events: host shots are local on host, remote on guest', n('host', 'shot', true) === byHost && n('guest', 'shot', false) === byHost, `${n('host', 'shot', true)} ${n('guest', 'shot', false)} of ${byHost}`);
  check('15 events: guest shots are local on guest, remote on host', n('guest', 'shot', true) === byGuest && n('host', 'shot', false) === byGuest, `${n('guest', 'shot', true)} ${n('host', 'shot', false)} of ${byGuest}`);
  check('15 events: spin on both after mid-round settles, equal in number', n('host', 'spin') >= 1 && n('host', 'spin') === n('guest', 'spin'), `${n('host', 'spin')} vs ${n('guest', 'spin')}`);
  check('15 events: hit on both devices', n('host', 'hit') >= 1 && n('guest', 'hit') >= 1, `${n('host', 'hit')} ${n('guest', 'hit')}`);
  check('15 events: off on both devices', n('host', 'off') >= 1 && n('guest', 'off') >= 1, `${n('host', 'off')} ${n('guest', 'off')}`);
  check('15 events: short (pucks removed at settle) on both', n('host', 'short') >= 1 && n('guest', 'short') >= 1, `${n('host', 'short')} ${n('guest', 'short')}`);
  check('15 events: tables agree', diffs(w).length === 0, J(diffs(w)));
}

function scenarioCalib() {
  const w = makeWorld({ seed: 18 });
  w.host.setCalib(true);
  w.advance(300);
  check('16 calib: guest.calibOn after setCalib(true)', w.guest.calibOn === true && w.host.calibOn === true);
  check('16 calib: guest emitted a calib event', evs(w, 'guest', 'calib').length === 1);
  w.host.setCalib(false);
  w.advance(300);
  check('16 calib: cleared after setCalib(false)', w.guest.calibOn === false && w.host.calibOn === false);
  w.guest.setCalib(true);
  check('16 calib: a guest cannot switch it on', w.guest.calibOn === false);
}

function scenarioRule() {
  // The scoring rule: Difference by default, changed by either iPad, the same on both, and it never restarts the game.
  const w = makeWorld({ seed: 21, summaryMs: 1500 });
  check('17 rule: both start under Difference', w.host.rule === 'difference' && w.guest.rule === 'difference');
  const opts = makeWorld({ seed: 21, rule: 'table' });
  check('17 rule: a table can start under Table rules', opts.host.rule === 'table' && opts.host.match.getState().rule === 'table');
  const play = autoplay(w, roundShots(['deep0', 'deep0', 'deep1']));
  // Part of round one first: three shots, then change the rule mid-round.
  let fired = 0;
  w.run(60000, () => { if (w.host.match.left[0] + w.host.match.left[1] > 5) play(); }, () => w.host.match.left[0] + w.host.match.left[1] <= 5 && idle(w));
  settleAll(w);
  check('17 rule: three shots in, mid-round', w.host.match.left[0] + w.host.match.left[1] === 5 && w.host.turns.phase !== 'pause', J(w.host.match.left));
  const before = J([w.host.sim.getState().pucks, w.host.match.scores, w.host.match.round, w.host.match.left, w.host.turns.getState()]);
  const g0 = evs(w, 'guest', 'rule').length;
  check('17 rule: the guest can ask', w.guest.setRule('table') === true);
  check('17 rule: the guest does not change it itself', w.guest.rule === 'difference');
  settleAll(w);
  w.advance(300);
  check('17 rule: after the ask both play under Table rules', w.host.rule === 'table' && w.guest.rule === 'table', `${w.host.rule}/${w.guest.rule}`);
  check('17 rule: both said so once', evs(w, 'host', 'rule').length === 1 && evs(w, 'guest', 'rule').length === g0 + 1);
  check('17 rule: the event names the rule', evs(w, 'guest', 'rule').at(-1)[1].rule === 'table' && evs(w, 'host', 'rule').at(-1)[1].rule === 'table');
  check('17 rule: the change did not touch pucks, scores, round, shots left or the turn', before === J([w.host.sim.getState().pucks, w.host.match.scores, w.host.match.round, w.host.match.left, w.host.turns.getState()]));
  check('17 rule: tables agree', diffs(w).length === 0, J(diffs(w)));
  check('17 rule: asking for the rule already in force says nothing', w.host.setRule('table') === false && evs(w, 'host', 'rule').length === 1);
  // Finish round one under Table rules.
  w.run(120000, play, () => w.host.turns.phase === 'pause' && w.guest.turns.phase === 'pause' && idle(w));
  check('17 rule: round one was counted under Table rules, the same on both', w.host.summary && w.host.summary.rule === 'table' && J(w.host.summary) === J(w.guest.summary), J(w.host.summary));
  // Change during the summary: it keeps its rule, the next count follows the new one.
  const sumBefore = J(w.host.summary);
  check('17 rule: the host can change it', w.host.setRule('difference') === true);
  w.advance(100);
  check('17 rule: the host reached the guest', w.guest.rule === 'difference' && evs(w, 'guest', 'rule').length === g0 + 2);
  check('17 rule: the summary on screen was not rescored', J(w.host.summary) === sumBefore && J(w.guest.summary) === sumBefore);
  w.advance(1500 + 200);
  settleAll(w);
  w.run(120000, play, () => w.host.turns.phase === 'pause' && w.guest.turns.phase === 'pause' && idle(w));
  check('17 rule: the next count is under Difference, the same on both', w.host.summary && w.host.summary.rule === 'difference' && J(w.host.summary) === J(w.guest.summary), J(w.host.summary));
  check('17 rule: the summary carries each side\'s total', Array.isArray(w.host.summary.totals) && w.host.summary.totals.length === 2);
  // A new match keeps the rule.
  w.host.again();
  settleAll(w);
  check('17 rule: a new match keeps the rule on both', w.host.rule === 'difference' && w.guest.rule === 'difference' && diffs(w).length === 0);
  // A guest that comes back gets the rule with the rest of the state.
  w.host.setRule('table');
  settleAll(w);
  const g2 = w.newGuest();
  g2.onPeer('joined');
  w.host.onPeer('joined');
  settleAll(w);
  check('17 rule: a guest that rejoins is under the host\'s rule', g2.rule === 'table' && J(diffs(w)) === '[]', `${g2.rule} ${J(diffs(w))}`);
  // An old `settled` waiting on the guest must not put the old rule back.
  const w2 = makeWorld({ seed: 22 });
  settleAll(w2); // the join's own `state` first
  const old = JSON.parse(J({ t: 'settled', epoch: 0, turns: w2.host.turns.getState(), sim: w2.host.sim.getState(), match: w2.host.match.getState(), summary: null, delay: 0 }));
  w2.guest.onMessage(old); // written under Difference, waiting for the guest's sim
  w2.guest.onMessage({ t: 'rule', v: 'table' });
  w2.advance(300);
  check('17 rule: a settled written under the old rule does not undo a newer change', w2.guest.rule === 'table', w2.guest.rule);
  // A guest with no link says so and changes nothing.
  const w3 = makeWorld({ seed: 23, guestPeer: false });
  check('17 rule: a guest with no link cannot ask', w3.guest.setRule('table') === false && evs(w3, 'guest', 'notice').length === 1 && w3.guest.rule === 'difference');
  // One iPad.
  const s1 = makeWorld({ mode: 'solo', seed: 24 });
  check('17 rule: one iPad changes it at once', s1.host.setRule('table') === true && s1.host.rule === 'table' && evs(s1, 'host', 'rule').length === 1);
  check('17 rule: nonsense is ignored', s1.host.setRule('nope') === false && s1.host.rule === 'table');
  void fired;
}

shotLibrary();
scenarioFullMatch();
scenarioSolo();
scenarioLatencies();
scenarioGuestReload();
scenarioOutOfTurn();
scenarioStaleShot();
scenarioDoubleAgain();
scenarioTarget();
scenarioEarlyShot();
scenarioStalledGuest();
scenarioCfgChange();
scenarioSummary();
scenarioNoPeer();
scenarioBot();
scenarioEvents();
scenarioCalib();
scenarioRule();

console.log(failures ? `${failures} of ${checks} checks FAILED` : `All ${checks} checks passed`);
process.exit(failures ? 1 : 0);
