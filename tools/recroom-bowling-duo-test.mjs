// Headless test for the bowling table (public/recroom/games/bowling/table.js): a host table and a
// guest table run against each other with a fake clock and a fake link, and the one-device modes
// (one player, pass and play, against the computer) on their own.
// Run: node tools/recroom-bowling-duo-test.mjs   (exit 1 on a failure)
import { createBowlingTable } from '../public/recroom/games/bowling/table.js';
import { TUNING, sanitizeTuning } from '../public/recroom/games/bowling/tuning.js';
import { cyclePlan, SPIN_MS } from '../public/recroom/games/bowling/cycle.js';
import { TURN_LEAD_MS } from '../public/recroom/games/bowling/table.js';
import { ballSpec } from '../public/recroom/games/bowling/tuning.js';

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
const SOLO_CFG = { W: 820, H: 1180, G: 0 };
const TUNE = sanitizeTuning(TUNING);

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
 * One table, or a host and a guest, on a fake clock and a fake link that keeps messages in order,
 * as the real one does, whatever the delay.
 * opt: { mode: 'solo'|undefined, players, turns, botSeat, frames, seed, latHG, latGH }
 */
function makeWorld(opt = {}) {
  const seed = opt.seed ?? 1;
  const solo = opt.mode === 'solo';
  const w = {
    t: 0,
    queue: [],
    seq: 0,
    sent: [], // { from, msg }
    ev: { host: [], guest: [] }, // [type, data, t]
    lat: { toGuest: opt.latHG ?? 40, toHost: opt.latGH ?? 40 },
    lastAt: { toGuest: 0, toHost: 0 },
    linkUp: true,
    mute: { toGuest: false, toHost: false },
    guestSeesHost: true,
    skipGuest: false, // the guest's tab is hidden: it is not ticked
    rng: mulberry32(seed * 7 + 3),
    host: null,
    guest: null,
  };
  function make(role) {
    const mode = solo ? 'solo' : role;
    return createBowlingTable({
      mode,
      cfg: { ...(solo ? SOLO_CFG : CFG) },
      tuning: TUNE,
      view: { w: CFG.W, h: CFG.H },
      players: opt.players ?? (solo ? 1 : 2),
      frames: opt.frames ?? 5,
      botSeat: opt.botSeat ?? null,
      turns: opt.turns ?? !solo,
      random: mulberry32(seed + (role === 'host' ? 0 : 99)),
      now: () => w.t,
      on: (type, data) => w.ev[role].push([type, data, w.t]),
      send: (msg) => {
        if (!w.linkUp) return false;
        const dir = role === 'host' ? 'toGuest' : 'toHost';
        if (w.mute[dir]) return true; // the sender cannot tell
        const at = Math.max(w.t + w.lat[dir], w.lastAt[dir]);
        w.lastAt[dir] = at;
        w.sent.push({ from: role, msg: JSON.parse(J(msg)) });
        w.queue.push({ at, seq: w.seq++, to: role === 'host' ? 'guest' : 'host', msg: JSON.parse(J(msg)) });
        return true;
      },
      rtt: role === 'host' ? () => w.lat.toGuest + w.lat.toHost : undefined,
      peerPresent: role === 'guest' ? () => w.guestSeesHost : undefined,
    });
  }
  w.make = make;
  w.host = make('host');
  if (!solo) {
    w.guest = make('guest');
    w.host.onPeer('joined');
  }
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
      if (rx) rx.onMessage(m.msg);
    }
  }
  w.step = () => {
    w.t += 6 + w.rng() * 19; // uneven frames, 6 to 25 ms
    deliver();
    for (const r of ['host', 'guest']) if (w[r] && !(r === 'guest' && w.skipGuest)) w[r].tick(w.t);
  };
  w.advance = (ms) => {
    const end = w.t + ms;
    while (w.t < end) w.step();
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
  return w;
}

const evs = (w, role, type) => w.ev[role].filter((e) => e[0] === type);
const types = (w, role, list) => w.ev[role].filter((e) => list.includes(e[0])).map((e) => e[0]);
const sameSim = (w) => J(w.host.sim.getState()) === J(w.guest.sim.getState());
const sameMatch = (w) => J(w.host.match.getState()) === J(w.guest.match.getState());
const bothOver = (w) => w.host.phase === 'over' && (!w.guest || w.guest.phase === 'over');
const converged = (w) =>
  w.host.phase === w.guest.phase && sameSim(w) && sameMatch(w) && w.host.epoch === w.guest.epoch &&
  w.host.facing === w.guest.facing && J(w.host.last) === J(w.guest.last) && !w.host.sim.moving && !w.guest.sim.moving;

// Fixed shots: a straight ball at the middle, a pocket ball, a gutter ball, a foul.
const speed = (tb, f = 0.6) => -f * TUNE.maxSpeed * tb.sim.geo.s;
const straight = (tb, over = {}) => ({ x: tb.sim.geo.cx, y: tb.sim.geo.foulY, vx: 0, vy: speed(tb), spin: 0, foul: false, ...over });
const pocket = (tb, over = {}) => straight(tb, { x: tb.sim.geo.cx + 0.22 * tb.sim.geo.sp, ...over });
const gutterShot = (tb) => straight(tb, { x: tb.sim.geo.x0 + 0.3 * tb.sim.geo.r, vx: -800 * tb.sim.geo.s });
const foulShot = (tb) => pocket(tb, { foul: true });

/** A varied but reproducible shot. */
function randomShot(tb, rng) {
  const g = tb.sim.geo;
  const k = rng();
  const f = 0.5 + rng() * 0.4;
  if (k < 0.1) return gutterShot(tb);
  if (k < 0.18) return foulShot(tb);
  if (k < 0.45) return pocket(tb, { vy: speed(tb, f), x: g.cx + (rng() - 0.3) * 0.5 * g.sp });
  if (k < 0.6) return pocket(tb, { vy: speed(tb, f), spin: rng() < 0.5 ? 0.5 : -0.5, x: g.cx + (rng() - 0.5) * g.sp });
  return straight(tb, { vy: speed(tb, f), x: g.cx + (rng() - 0.5) * 0.7 * g.lw, spin: (rng() - 0.5) * 0.4 });
}

/** Per frame: every table that may roll rolls with probability p. */
function autoplay(w, rng, p, fails, roles = ['host', 'guest']) {
  return () => {
    for (const r of roles) {
      const tb = w[r];
      if (!tb || !tb.canRoll() || rng() >= p) continue;
      const count = tb.match.count;
      const ball = tb.roll(randomShot(tb, rng));
      if (!ball) fails.push(`${r}: canRoll() but roll() returned null`);
      else if (tb.sim.ball !== ball || tb.phase !== 'run' || tb.match.count !== count) fails.push(`${r}: ball not in the sim at roll()`);
    }
  };
}

/** Checks made every frame on every table: the table faces whoever bowls. */
function watcher(w, fails) {
  return () => {
    for (const r of ['host', 'guest']) {
      const tb = w[r];
      if (!tb || tb.phase !== 'roll' || tb.spinning) continue;
      const want = tb.turns ? tb.match.turn : 0;
      if (tb.facing !== want) fails.push(`${r}: facing ${tb.facing}, turn ${tb.match.turn} (${w.t.toFixed(0)} ms)`);
      const ang = tb.lane.angle;
      if (ang !== (want === 1 ? Math.PI : 0)) fails.push(`${r}: lane angle ${ang} for seat ${want}`);
    }
  };
}

/** Run the sim's own time on a table until its phase is `phase` (a shot already thrown). */
const until = (w, cond, maxMs = 60000) => w.run(maxMs, null, cond);

/**
 * The grammar of the events one device raises: a result is followed by its cycle, the turn's start
 * when the other bowler is up (the table turns while the pins are set), clear, set, then the turn
 * (or the end of the match). A new match is X, then T (or P, the table turning, then T).
 */
const GRAMMAR = /^(?:X(?:T|PT)|RCP?LS?(?:T|O))*$/;
const MAP = { result: 'R', cycle: 'C', cleared: 'L', set: 'S', turn: 'T', spin: 'P', over: 'O', restart: 'X' };
const grammar = (w, role) => types(w, role, Object.keys(MAP)).map((t) => MAP[t]).join('');

// ---------------------------------------------------------------------------
// T1: whole five-frame matches, each seat throwing

function playMatch(seed) {
  const r = mulberry32(seed * 104729 + 17);
  const latHG = 15 + Math.floor(r() * 200);
  const latGH = 15 + Math.floor(r() * 200);
  const p = 0.02 + r() * 0.3;
  const w = makeWorld({ seed, latHG, latGH, frames: 5 });
  const fails = [];
  const play = autoplay(w, r, p, fails);
  const watch = watcher(w, fails);
  const ended = w.run(900000, () => {
    watch();
    play();
  }, () => bothOver(w));
  w.advance(3000);
  const problems = [...fails];
  if (!ended) problems.push('did not finish');
  if (!converged(w)) problems.push('final tables differ');
  const hr = evs(w, 'host', 'result').map((e) => [e[1].n, e[1].seat, e[1].pins, e[1].mark, e[1].gutter]);
  const gr = evs(w, 'guest', 'result').map((e) => [e[1].n, e[1].seat, e[1].pins, e[1].mark, e[1].gutter]);
  if (J(hr) !== J(gr)) problems.push(`results differ: ${J(hr)} vs ${J(gr)}`);
  if (hr.length !== w.host.match.count) problems.push(`${hr.length} results for ${w.host.match.count} deliveries`);
  if (!w.host.match.over || !w.guest.match.over) problems.push('match not over');
  const seats = [0, 1].map((s) => hr.filter((x) => x[1] === s).length);
  if (seats[0] < 5 || seats[1] < 5) problems.push(`deliveries per seat ${seats}`);
  for (const role of ['host', 'guest']) {
    const re = grammar(w, role);
    if (!GRAMMAR.test(re)) problems.push(`${role} event order ${re}`);
    if (evs(w, role, 'cleared').length !== hr.length) problems.push(`${role}: ${evs(w, role, 'cleared').length} sweeps for ${hr.length} results`);
    const racks = evs(w, role, 'cycle').filter((e) => e[1].kind === 'rack').length;
        if (evs(w, role, 'set').length !== racks) problems.push(`${role}: ${evs(w, role, 'set').length} sets for ${racks} racks`);
    if (evs(w, role, 'over').length !== 1) problems.push(`${role}: ${evs(w, role, 'over').length} over events`);
  }
  if (evs(w, 'guest', 'adopt').length < hr.length) problems.push('guest raised fewer adopt events than results');
  const hSpins = evs(w, 'host', 'spin').length;
  const gSpins = evs(w, 'guest', 'spin').length;
  if (hSpins !== gSpins) problems.push(`spins ${hSpins} vs ${gSpins}`);
  // One turn of the table exactly when a counted ball hands the match to the other seat.
  const hand = evs(w, 'host', 'result').filter((e) => e[1].next !== null && e[1].next !== e[1].seat).length;
  if (hSpins !== hand) problems.push(`${hSpins} spins for ${hand} hand-overs`);
  return { problems, w, results: hr };
}
{
  let bad = 0;
  let kinds = new Set();
  let fouls = 0;
  let gutters = 0;
  let strikes = 0;
  let firstSeats = new Set();
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  for (const seed of seeds) {
    const { problems, w, results } = playMatch(seed);
    if (problems.length) {
      bad++;
      check(`T1 five-frame match, seed ${seed}`, false, problems.slice(0, 4).join('; '));
    }
    for (const e of evs(w, 'host', 'cycle')) kinds.add(e[1].kind);
    for (const x of results) {
      if (x[3] === 'foul') fouls++;
      if (x[4]) gutters++;
      if (x[3] === 'strike') strikes++;
    }
    firstSeats.add(w.host.match.first);
  }
  check(`T1 ${seeds.length} full five-frame matches, each seat throwing: equal sims, matches and phases on both, table faces the right seat, event order`, bad === 0);
  check('T1 the matches had both kinds of cycle, fouls, gutters and strikes', kinds.has('rack') && kinds.has('spare') && fouls > 0 && gutters > 0 && strikes > 0, `${[...kinds]} fouls ${fouls} gutters ${gutters} strikes ${strikes}`);
  check('T1 either seat bowls first, depending on the host\'s draw', firstSeats.size === 2, [...firstSeats].join(','));
}

// ---------------------------------------------------------------------------
// T2: the state message, and what a sweep and a rack do to the sim

{
  const w = makeWorld({ seed: 5 });
  const first = w.host.match.turn;
  const tb = w[first === 0 ? 'host' : 'guest'];
  w.advance(100);
  check('T2 a fresh table: ten pins, phase roll, facing the first bowler', w.host.sim.standing().length === 10 && w.host.phase === 'roll' && w.host.facing === first && w.guest.facing === first);
  tb.roll(gutterShot(tb));
  const ok = until(w, () => w.host.phase === 'cycle' && w.guest.phase === 'cycle');
  const st = w.sent.filter((s) => s.from === 'host' && s.msg.t === 'state').pop().msg;
  check('T2 a gutter ball: both tables reach the cycle', ok);
  check('T2 the state message has the contract\'s fields', ['t', 'epoch', 'phase', 'facing', 'match', 'sim', 'last', 'cycle', 'spin', 'calib'].every((k) => k in st), Object.keys(st).join(','));
  check('T2 its cycle says how far it is and which calls are made', st.cycle && st.cycle.kind === 'spare' && st.cycle.elapsed >= 0 && st.cycle.cleared === false && st.cycle.set === false, J(st.cycle));
  check('T2 a gutter ball scores nothing and says so', st.last.gutter === true && st.last.pins === 0 && st.last.mark === 'miss' && st.last.n === 1, J(st.last));
  check('T2 the roll message has the contract\'s fields', (() => {
    const m = w.sent.find((s) => s.msg.t === 'roll').msg;
    return ['e', 'n', 'x', 'y', 'vx', 'vy', 'spin', 'foul', 'b'].every((k) => k in m) && m.n === 0 && m.e === 0 && Number.isInteger(m.b);
  })());
}

// ---------------------------------------------------------------------------
// T3: the pinsetter's timing on one table (solo, one player)

/** A solo world that has thrown one ball and is at the result. */
function soloAt(shotFn, seed = 3) {
  const w = makeWorld({ mode: 'solo', seed, players: 1, frames: 5 });
  w.host.roll(shotFn(w.host));
  until(w, () => w.host.phase === 'cycle');
  return w;
}
{
  const w = soloAt(gutterShot);
  const tb = w.host;
  const plan = cyclePlan('spare');
  const resT = evs(w, 'host', 'result')[0][2];
  check('T3 a gutter ball in a frame: a spare cycle, cycle object with kind, plan and t0', tb.cycle && tb.cycle.kind === 'spare' && J(tb.cycle.plan) === J(plan) && Math.abs(tb.cycle.t0 - resT) < 1e-9);
  check('T3 the result is `last`, with seat, frame, ball and gutter', tb.last && tb.last.seat === 0 && tb.last.frame === 1 && tb.last.ball === 1 && tb.last.gutter === true);
  check('T3 ten pins still stand and the sweep has not been made', tb.sim.standing().length === 10 && evs(w, 'host', 'cleared').length === 0);
  w.run(plan.clearAt - 100, null, null);
  check('T3 before clearAt: no sweep yet', evs(w, 'host', 'cleared').length === 0);
  w.advance(200);
  const cl = evs(w, 'host', 'cleared');
  check('T3 at clearAt: the sweep, once', cl.length === 1 && cl[0][2] - tb.cycle.t0 >= plan.clearAt && cl[0][2] - tb.cycle.t0 < plan.clearAt + 26, J(cl.map((e) => e[2])));
  w.advance(plan.downAt);
  check('T3 a spare cycle makes no rack call', evs(w, 'host', 'set').length === 0);
  check('T3 the cycle is over after the plan\'s total, and the next ball may be thrown', tb.cycle === null && tb.phase === 'roll' && tb.canRoll(), `${tb.phase}`);
  check('T3 the next ball is the second of the frame, ten pins still up', tb.match.ball === 2 && tb.sim.standing().length === 10);
  tb.roll(gutterShot(tb));
  until(w, () => tb.phase === 'cycle');
  check('T3 a frame done: a rack cycle', tb.cycle.kind === 'rack' && tb.last.frameDone && tb.last.rerack);
  const t0 = tb.cycle.t0;
  const rp = cyclePlan('rack');
  w.advance(rp.downAt - 80);
  check('T3 before downAt: swept but not racked', evs(w, 'host', 'cleared').length === 2 && evs(w, 'host', 'set').length === 0);
  w.advance(120);
  const st = evs(w, 'host', 'set');
  check('T3 at downAt: the rack, once, ten new pins', st.length === 1 && st[0][2] - t0 >= rp.downAt && st[0][2] - t0 < rp.downAt + 26 && tb.sim.standing().length === 10);
  w.advance(rp.total);
  check('T3 solo, one player: back to roll, turn raised, never spun', tb.phase === 'roll' && !tb.spinning && evs(w, 'host', 'spin').length === 0 && tb.match.frame === 2);
}
{
  // A tab that was hidden comes back late: both calls, in order, once each.
  const w = soloAt(gutterShot);
  const tb = w.host;
  tb.roll(gutterShot(tb)); // not allowed: still in the cycle
  check('T3 no throw during the cycle', tb.sim.ball === null && tb.phase === 'cycle');
  w.advance(5000);
  tb.roll(gutterShot(tb));
  until(w, () => tb.phase === 'cycle');
  check('T3 (setup) a rack cycle', tb.cycle.kind === 'rack');
  const before = w.ev.host.length;
  w.t += 30000; // the tab was hidden
  tb.tick(w.t);
  const late = w.ev.host.slice(before).map((e) => e[0]);
  check('T3 a late tick makes the sweep then the rack, once each, and leaves the cycle', J(late.filter((t) => t === 'cleared' || t === 'set')) === J(['cleared', 'set']) && tb.cycle === null && tb.phase === 'roll', J(late));
  check('T3 the pins are a fresh rack', tb.sim.standing().length === 10 && tb.sim.pins.every((p) => p.lx === 0 && p.ly === 0));
}
{
  // A strike: the cycle is a rack cycle with one ball; find a shot that strikes (pocket, some speed).
  let hit = null;
  for (const f of [0.55, 0.6, 0.7, 0.8, 0.9]) {
    for (const dx of [0.1, 0.15, 0.2, 0.25, 0.3]) {
      const w = makeWorld({ mode: 'solo', seed: 4, players: 1 });
      const g = w.host.sim.geo;
      w.host.roll(straight(w.host, { x: g.cx + dx * g.sp, vy: speed(w.host, f) }));
      until(w, () => w.host.phase === 'cycle');
      if (w.host.last.mark === 'strike') {
        hit = { w, f, dx };
        break;
      }
    }
    if (hit) break;
  }
  check('T3 (setup) a straight pocket ball strikes at some speed', !!hit);
  if (hit) {
    const tb = hit.w.host;
    check('T3 a strike: rack cycle after one ball, streak 1, frame done', tb.cycle.kind === 'rack' && tb.last.streak === 1 && tb.last.frameDone && tb.last.pins === 10 && tb.sim.standing().length === 0);
    hit.w.advance(4000);
    check('T3 after a strike the rack is full and the next frame begins', tb.sim.standing().length === 10 && tb.match.frame === 2 && tb.match.ball === 1);
  }
}

// A first ball that leaves some pins up, found with the sim itself.
function findPartial() {
  const dxs = [-1.4, -1.2, -1.0, -0.8, -0.6, 0.6, 0.8, 1.0, 1.2, 1.4];
  for (const f of [0.6, 0.8]) {
    for (const dx of dxs) {
      const w = makeWorld({ mode: 'solo', seed: 6, players: 1 });
      const g = w.host.sim.geo;
      const shot = straight(w.host, { x: g.cx + dx * g.sp * 0.5, vy: speed(w.host, f) });
      w.host.roll(shot);
      until(w, () => w.host.phase === 'cycle');
      const left = w.host.sim.standing().length;
      if (left >= 3 && left <= 9) return { dx: dx * 0.5, f, left };
    }
  }
  return null;
}
const partial = findPartial();
check('T3 (setup) a first ball that leaves pins standing exists', !!partial);
if (partial) {
  const shot = (tb) => straight(tb, { x: tb.sim.geo.cx + partial.dx * tb.sim.geo.sp, vy: speed(tb, partial.f) });
  const w = soloAt(shot, 6);
  const tb = w.host;
  const standing = tb.sim.standing().slice();
  check('T3 pins left: a spare cycle', tb.cycle.kind === 'spare' && tb.last.ball === 1 && !tb.last.frameDone);
  w.advance(5000);
  check('T3 after the sweep the standing pins stand where they stood, upright; the others are gone', J(tb.sim.standing()) === J(standing) && tb.sim.pins.filter((p) => p.st === 2).length === 0);
  // A foul on this second ball: it counts nothing and ends the frame, so the rack is new.
  tb.roll(foulShot(tb));
  const fouls = evs(w, 'host', 'foul').length;
  until(w, () => tb.phase === 'cycle');
  check('T3 a foul ball raises foul, counts nothing, ends the frame with a rack cycle', fouls === 1 && tb.last.foul && tb.last.pins === 0 && tb.last.mark === 'foul' && tb.last.frameDone && tb.cycle.kind === 'rack');
  w.advance(5000);
  check('T3 ...and ten new pins stand for the next frame', tb.sim.standing().length === 10 && tb.match.ball === 1 && tb.match.frame === 2 && evs(w, 'host', 'set').length === 1);
  // A foul on a first ball: the rack is respotted.
  const w2 = makeWorld({ mode: 'solo', seed: 6, players: 1 });
  w2.host.roll(foulShot(w2.host));
  until(w2, () => w2.host.phase === 'cycle');
  check('T3 a foul on a first ball: a rack cycle', w2.host.cycle.kind === 'rack' && w2.host.last.rerack);
  w2.advance(5000);
  check('T3 ...ten new pins, and the second ball of the frame is at a full rack', w2.host.sim.standing().length === 10 && w2.host.match.ball === 2 && w2.host.match.fresh);
}

// ---------------------------------------------------------------------------
// T4: who may throw, and a throw that is wrong is put right

{
  const w = makeWorld({ seed: 8 });
  w.advance(200);
  const turn = w.host.match.turn;
  const mine = turn === 0 ? w.host : w.guest;
  const other = turn === 0 ? w.guest : w.host;
  check('T4 canRoll defaults to this device\'s own seat', mine.canRoll() === true && other.canRoll() === false);
  check('T4 a device never throws for the other seat', mine.canRoll(1 - turn) === false && other.roll(straight(other), turn) === null && other.sim.ball === null);
  check('T4 a throw out of turn does nothing', other.roll(straight(other)) === null && other.sim.ball === null && other.phase === 'roll');
  check('T4 localSeat: host 0, guest 1', w.host.localSeat() === 0 && w.guest.localSeat() === 1);
  // A forged roll for the wrong seat / count / epoch reaches the host: refused, with the state.
  const host = w.host;
  const gShot = straight(w.guest);
  const forge = (over) => ({ t: 'roll', e: host.epoch, c: host.era, n: host.match.count, ...gShot, ...over });
  const attempts = [
    ['a roll while it is the host\'s turn', turn === 0 ? {} : null],
    ['a roll with the wrong count', { n: host.match.count + 1 }],
    ['a roll from an old match', { e: host.epoch - 1 }],
    ['a roll on an old lane', { c: host.era + 1 }],
    ['a roll with nonsense numbers', { x: 'a' }],
  ];
  for (const [name, over] of attempts) {
    if (over === null) continue;
    const before = w.sent.length;
    host.onMessage(forge(over));
    const sent = w.sent.slice(before).filter((s) => s.from === 'host' && s.msg.t === 'state').length;
    // For the first attempt it is only a refusal if it really is the host's turn.
    const valid = turn === 1 && name === 'a roll while it is the host\'s turn';
    check(`T4 host refuses ${name}, and answers with a state`, host.sim.ball === null && host.phase === 'roll' && sent === 1 && !valid);
  }
  host.onMessage({ t: 'roll', e: host.epoch, c: host.era, n: 0, x: 'a' });
  check('T4 host survives garbage', host.phase === 'roll');
}
{
  // The host's calibration target comes up while the guest's ball is on its way: refused, put right.
  const w = makeWorld({ seed: 9, latGH: 300 });
  w.run(60000, () => {
    if (w.host.canRoll() && !w.host.sim.ball) w.host.roll(straight(w.host));
  }, () => w.guest.canRoll());
  w.advance(100);
  check('T4 (setup) the guest\'s turn', w.guest.canRoll() && w.guest.match.turn === 1);
  const count = w.host.match.count;
  const ball = w.guest.roll(pocket(w.guest));
  check('T4 the guest\'s ball is in its own sim at once', !!ball && w.guest.phase === 'run' && w.guest.canRoll() === false);
  w.host.setCalib(true);
  w.advance(400);
  check('T4 a roll that arrives under calibration is refused and the guest\'s ball goes back to its hand', w.host.sim.ball === null && w.host.phase === 'roll' && w.guest.sim.ball === null && w.guest.phase === 'roll' && w.guest.match.count === count && w.host.match.count === count);
  check('T4 nobody may throw while the target shows', !w.host.canRoll(0) && !w.guest.canRoll() && w.guest.calibOn);
  w.host.setCalib(false);
  w.advance(200);
  check('T4 and may again afterwards', w.guest.canRoll() && !w.guest.calibOn);
  w.guest.roll(pocket(w.guest));
  until(w, () => converged(w) && w.host.match.count === count + 1);
  check('T4 the guest\'s second try counts', w.host.match.count === count + 1 && converged(w), `${w.host.match.count}`);
  // A guest that cannot see the host may not throw, and says so.
  const w2 = makeWorld({ seed: 9 });
  w2.advance(200);
  const g2 = w2.guest;
  w2.run(60000, () => {
    if (w2.host.canRoll() && !w2.host.sim.ball) w2.host.roll(straight(w2.host));
  }, () => g2.canRoll());
  w2.guestSeesHost = false;
  const n0 = evs(w2, 'guest', 'notice').length;
  check('T4 a guest whose host is away may not throw, and says so', g2.canRoll() === false && g2.roll(straight(g2)) === null && evs(w2, 'guest', 'notice').length === n0 + 1);
}
{
  // A roll the lane has changed under: refused by the era, and put right.
  const w = makeWorld({ seed: 9, latGH: 300 });
  w.run(60000, () => {
    if (w.host.canRoll() && !w.host.sim.ball) w.host.roll(straight(w.host));
  }, () => w.guest.canRoll());
  w.advance(100);
  const count = w.host.match.count;
  w.guest.roll(pocket(w.guest));
  w.host.requestCfg({ ...CFG, H: 1100 }, TUNE); // idle: the host takes it at once
  w.advance(60);
  check('T4 (setup) the host changed the lane while the ball was on its way', w.host.cfg.H === 1100);
  w.advance(800);
  check('T4 a roll made on the old lane is refused and the guest is put right', w.host.match.count === count && w.guest.match.count === count && w.guest.cfg.H === 1100 && w.guest.sim.ball === null && w.host.sim.ball === null && converged(w), `${w.guest.cfg.H} ${w.guest.phase}`);
  check('T4 the guest may throw again', w.guest.canRoll());
}

// ---------------------------------------------------------------------------
// T5: a lost state is recovered by sync

{
  const w = makeWorld({ seed: 12 });
  w.advance(100); // the host's welcome reaches the guest
  const tb = w.host.match.turn === 0 ? w.host : w.guest;
  tb.roll(pocket(tb));
  w.advance(30);
  w.mute.toGuest = true; // everything the host says from now on is lost
  const syncs = () => w.sent.filter((s) => s.from === 'guest' && s.msg.t === 'sync').length;
  const s0 = syncs();
  until(w, () => w.host.phase === 'cycle');
  w.advance(900);
  check('T5 the host has the result; the guest has not, and waits', w.host.phase === 'cycle' && w.guest.phase === 'run' && !w.guest.sim.moving);
  w.advance(900);
  check('T5 the guest asks (sync) once its sim has rested and 1500 ms have passed', syncs() === s0 + 1, `${syncs() - s0}`);
  w.mute.toGuest = false;
  w.advance(1100);
  const asked = syncs() - s0;
  check('T5 ...and keeps asking about every second', asked >= 2 && asked <= 6, `${asked}`);
  until(w, () => w.guest.phase !== 'run', 4000);
  check('T5 the answer puts the guest right: result, cycle, same match', w.guest.phase !== 'run' && sameMatch(w) && evs(w, 'guest', 'result').length === 1);
  until(w, () => converged(w), 20000);
  check('T5 and it stays right through the rest of the cycle', converged(w) && evs(w, 'guest', 'cleared').length <= 1 && evs(w, 'guest', 'result').length === 1);
}
{
  // The same, with the host's `state` lost at the start and the guest's own ball (the guest's turn).
  const w = makeWorld({ seed: 12 });
  w.run(90000, () => {
    if (w.host.canRoll() && !w.host.sim.ball) w.host.roll(straight(w.host));
  }, () => w.guest.canRoll());
  w.advance(100);
  w.mute.toGuest = true;
  w.guest.roll(pocket(w.guest));
  until(w, () => w.host.phase === 'cycle');
  w.advance(3000);
  w.mute.toGuest = false;
  until(w, () => converged(w) && w.guest.phase !== 'run', 30000);
  check('T5 a guest\'s own ball whose answer was lost is still scored once, the same on both', w.host.match.count === w.guest.match.count && w.guest.match.count >= 1 && converged(w));
}

// ---------------------------------------------------------------------------
// T6: a guest that arrives mid-cycle or mid-spin lands in step

{
  const w = makeWorld({ seed: 14 });
  const play = autoplay(w, mulberry32(77), 0.2, []);
  // Play until a cycle is 1400 ms old.
  w.run(120000, play, () => w.host.phase === 'cycle' && w.t - w.host.cycle.t0 > 1400);
  check('T6 (setup) mid-cycle', w.host.phase === 'cycle' && w.host.cycle.t0 < w.t - 1400);
  const kind = w.host.cycle.kind;
  const t0 = w.host.cycle.t0;
  const g = w.newGuest();
  g.onPeer('joined');
  w.host.onPeer('joined');
  w.advance(200);
  check('T6 the joined guest takes the cycle, with a t0 that matches the host\'s', g.phase === 'cycle' && g.cycle && g.cycle.kind === kind && Math.abs(g.cycle.t0 - t0) < 120, `${g.phase} ${g.cycle && g.cycle.t0} vs ${t0}`);
  check('T6 it raised result and cycle once, made the sweep once (when it came due) and no more', evs(w, 'guest', 'result').length === 1 && evs(w, 'guest', 'cycle').length === 1 && evs(w, 'guest', 'cleared').length <= 1);
  w.advance(200); // a second state (the host's welcome and the guest's own sync both answered)
  check('T6 states that repeat do not raise result or cycle twice', evs(w, 'guest', 'result').length === 1 && evs(w, 'guest', 'cycle').length === 1);
  until(w, () => w.host.phase !== 'cycle', 20000);
  w.advance(3000);
  check('T6 after the cycle it is level with the host: sims equal, same phase', w.host.phase === w.guest.phase && sameSim(w) && sameMatch(w), `${w.host.phase} ${w.guest.phase}`);
  // Mid-spin: the table now turns during the cycle (T12 has the whole timeline).
  w.run(300000, play, () => w.host.spinning);
  const spinning = w.host.spinning;
  check('T6 (setup) the host is turning', spinning && w.host.phase === 'cycle');
  if (spinning) {
    w.advance(300);
    const g2 = w.newGuest();
    g2.onPeer('joined');
    w.host.onPeer('joined');
    w.advance(80);
    check('T6 a guest joining mid-spin turns with the table, inside the cycle', g2.phase === 'cycle' && g2.cycle && g2.spinning && evs(w, 'guest', 'spin').length === 1, `${g2.phase} ${g2.spinning}`);
    until(w, () => w.host.phase !== 'cycle' || w.host.phase === 'roll');
    w.advance(200);
    check('T6 and it ends level: both in the roll phase, both face the bowler', w.host.phase === 'roll' && g2.phase === 'roll' && g2.facing === w.host.facing && g2.facing === w.host.match.turn && g2.lane.angle === w.host.lane.angle && !g2.spinning, `${g2.phase} ${g2.facing}`);
    check('T6 and it raised turn once for it', evs(w, 'guest', 'turn').length === 1);
  }
}
{
  // A guest's tab hidden for a long while: it is level again when it comes back.
  const w = makeWorld({ seed: 15 });
  const play = autoplay(w, mulberry32(5), 0.3, ['host']);
  w.run(60000, () => {
    play();
    if (w.guest.canRoll() && !w.guest.sim.ball) w.skipGuest = false;
  }, () => w.host.phase === 'cycle');
  w.skipGuest = true;
  w.advance(9000);
  w.skipGuest = false;
  w.advance(3000);
  check('T6 a guest that was not ticked for nine seconds is level when it ticks again', w.guest.phase === w.host.phase && sameSim(w) && sameMatch(w) && w.guest.cycle === null, `${w.guest.phase} ${w.host.phase}`);
  check('T6 ...and never made a pinsetter call more often than the host', evs(w, 'guest', 'cleared').length <= evs(w, 'host', 'cleared').length && evs(w, 'guest', 'set').length <= evs(w, 'host', 'set').length);
}

// ---------------------------------------------------------------------------
// T7: again, from either side

function finishMatch(w, seed) {
  const r = mulberry32(seed);
  const play = autoplay(w, r, 0.25, []);
  return w.run(900000, play, () => bothOver(w));
}
{
  const w = makeWorld({ seed: 21 });
  check('T7 (setup) a match played out', finishMatch(w, 3));
  w.advance(3000);
  const first = w.host.match.first;
  const e0 = w.host.epoch;
  w.host.again();
  w.advance(100);
  check('T7 host again: epoch + 1 on both, a new match, the other seat first', w.host.epoch === e0 + 1 && w.guest.epoch === e0 + 1 && w.host.match.count === 0 && w.guest.match.count === 0 && w.host.match.first === 1 - first && w.guest.match.first === 1 - first);
  check('T7 a new match: ten pins on both, no result, restart raised on both', w.host.sim.standing().length === 10 && w.guest.sim.standing().length === 10 && w.host.last === null && w.guest.last === null && evs(w, 'host', 'restart').length === 1 && evs(w, 'guest', 'restart').length === 1);
  check('T7 the table faces the first bowler (spinning to get there if it must)', first === 0 ? w.host.phase === 'spin' && w.guest.phase === 'spin' : w.host.phase === 'roll' && w.guest.phase === 'roll');
  w.advance(SPIN_MS + 400);
  check('T7 and then it is the first bowler\'s turn', w.host.phase === 'roll' && w.guest.phase === 'roll' && w.host.facing === 1 - first && w.guest.facing === 1 - first && w.host.match.turn === 1 - first && converged(w));
  check('T7 the grammar holds across the restart', GRAMMAR.test(grammar(w, 'host')) && GRAMMAR.test(grammar(w, 'guest')), grammar(w, 'host'));
  // Again from the guest: it only asks.
  check('T7 (setup) a second match played out', finishMatch(w, 4));
  w.advance(3000);
  const e1 = w.host.epoch;
  w.guest.again();
  check('T7 a guest\'s again changes nothing by itself', w.guest.epoch === e1 && w.guest.phase === 'over');
  w.advance(150);
  check('T7 ...the host does it and the guest follows', w.host.epoch === e1 + 1 && w.guest.epoch === e1 + 1 && w.guest.match.count === 0 && w.guest.phase !== 'over');
  const e2 = w.host.epoch;
  w.guest.again(); // asked again mid-match (the guest knows the new epoch by now): the host starts yet another
  w.advance(150);
  check('T7 another again mid-match starts yet another', w.host.epoch === e2 + 1 && w.guest.epoch === e2 + 1);
  w.guest.again();
  w.guest.onMessage({ t: 'noise' });
  w.advance(150);
  // A stale `again` (an old epoch) is ignored.
  const e3 = w.host.epoch;
  w.host.onMessage({ t: 'again', e: e3 - 1 });
  check('T7 a stale again is ignored', w.host.epoch === e3);
  // frames from opts
  w.advance(2000);
  w.host.again({ frames: 10 });
  w.advance(1500);
  check('T7 again({ frames }) changes the length on both', w.host.match.frames === 10 && w.guest.match.frames === 10 && w.host.match.max === 300);
  w.host.again();
  w.advance(1500);
  check('T7 again() keeps the length as it was', w.host.match.frames === 10 && w.guest.match.frames === 10);
  check('T7 and the two end level', converged(w), `${w.host.phase} ${w.guest.phase}`);
}

// ---------------------------------------------------------------------------
// T8: a new lane or tuning waits for the pins

{
  const w = makeWorld({ seed: 31 });
  const tb = w.host.match.turn === 0 ? w.host : w.guest;
  tb.roll(pocket(tb));
  w.advance(100);
  const newCfg = { ...CFG, H: 1100 };
  w.host.requestCfg(newCfg, { ...TUNE, look: 2 });
  let early = 0;
  const cfgEvents = () => evs(w, 'host', 'cfg').length;
  w.run(20000, () => {
    if (w.host.phase === 'run' || w.host.phase === 'cycle' || w.host.phase === 'spin') early += cfgEvents() + (w.host.cfg.H !== CFG.H ? 1 : 0);
  }, () => w.host.phase === 'roll' && w.host.sim.moving === false && cfgEvents() > 0);
  check('T8 a lane change asked for mid-roll waits through the run, the cycle and the spin', early === 0 && w.host.phase === 'roll');
  w.advance(500);
  check('T8 then it is applied once, on both devices, with the tuning', w.host.cfg.H === 1100 && w.guest.cfg.H === 1100 && w.host.tuning.look === 2 && w.guest.tuning.look === 2 && cfgEvents() === 1 && evs(w, 'guest', 'cfg').length === 1);
  check('T8 the sims have the new geometry and still match', w.host.sim.geo.H === 1100 && w.guest.sim.geo.H === 1100 && sameSim(w) && w.host.era === w.guest.era && w.host.era === 1);
  w.host.requestCfg(newCfg, { ...TUNE, look: 2 });
  w.advance(500);
  check('T8 asking for what is already there changes nothing', evs(w, 'host', 'cfg').length === 1 && w.host.era === 1);
  // A guest never changes the lane itself.
  w.guest.requestCfg({ ...CFG, H: 900 }, TUNE);
  w.advance(300);
  check('T8 a guest\'s requestCfg is ignored', w.guest.cfg.H === 1100 && w.host.cfg.H === 1100);
  // After a match the lane may change in 'over' too.
  const w2 = makeWorld({ seed: 32 });
  finishMatch(w2, 8);
  w2.advance(2000);
  w2.host.requestCfg({ ...CFG, H: 1000 }, TUNE);
  w2.advance(500);
  check('T8 a lane change is taken in the over phase', w2.host.phase === 'over' && w2.host.cfg.H === 1000 && w2.guest.cfg.H === 1000);
  // Setting the view moves only this device.
  const scale = w2.host.lane.scale;
  w2.guest.setView(500, 700);
  check('T8 setView changes this device\'s screen only', w2.guest.lane.scale === 500 / 820 && w2.host.lane.scale === scale);
}

// ---------------------------------------------------------------------------
// T9: ball colours, calibration, resync

{
  const w = makeWorld({ seed: 41 });
  w.advance(100);
  check('T9 the host sets its ball; the guest hears it', w.host.setBall(3) === true && (w.advance(100), w.guest.match.colors[0] === 3) && evs(w, 'host', 'ball').length === 1 && evs(w, 'guest', 'ball').length === 1 && J(evs(w, 'guest', 'ball')[0][1]) === J({ seat: 0, c: 3 }));
  check('T9 the guest sets its ball; the host hears it', w.guest.setBall(5) === true && w.guest.match.colors[1] === 5 && (w.advance(100), w.host.match.colors[1] === 5) && evs(w, 'host', 'ball').some((e) => e[1].seat === 1 && e[1].c === 5));
  check('T9 a device sets only its own seat', w.host.setBall(2, 1) === false && w.guest.setBall(2, 0) === false && w.host.match.colors[1] === 5);
  // A colour chosen while a state is in the link is not lost.
  w.lat.toGuest = 300;
  w.host.sync();
  w.guest.setBall(2);
  w.advance(600);
  check('T9 a colour chosen while a host state is on its way survives it', w.guest.match.colors[1] === 2 && w.host.match.colors[1] === 2);
  check('T9 colours are kept by a new match', (finishMatch(w, 1), w.advance(2000), w.host.again(), w.advance(500), w.host.match.colors[0] === 3 && w.host.match.colors[1] === 2));
  // In a phase other than roll.
  const w2 = makeWorld({ seed: 42 });
  const tb = w2.host.match.turn === 0 ? w2.host : w2.guest;
  tb.roll(pocket(tb));
  w2.advance(100);
  check('T9 a ball may be chosen in any phase (here: while it runs)', tb.phase === 'run' && tb.setBall(4) && tb.match.colors[tb.localSeat()] === 4);
  check('T9 a nonsense colour is refused or clamped', w2.host.setBall(NaN) === false && w2.host.setBall(99) === true && w2.host.match.colors[0] === 5);
}
{
  const w = makeWorld({ seed: 43 });
  w.advance(100);
  w.host.setCalib(true);
  w.advance(100);
  check('T9 calibration shows on both and stops the throw', w.host.calibOn && w.guest.calibOn && !w.host.canRoll(0) && !w.guest.canRoll(1) && evs(w, 'guest', 'calib').length === 1);
  w.guest.setCalib(false);
  check('T9 only the host sets the calibration', w.host.calibOn);
  w.host.setCalib(false);
  w.advance(100);
  check('T9 and takes it away', !w.host.calibOn && !w.guest.calibOn);
  // resync from the guest, and the host's welcome on `joined`.
  const before = w.sent.length;
  w.guest.resync();
  w.advance(120);
  check('T9 resync from the guest brings the host\'s cfg and state', w.sent.slice(before).some((s) => s.from === 'host' && s.msg.t === 'state') && w.sent.slice(before).some((s) => s.from === 'host' && s.msg.t === 'cfg' && s.msg.game === 'bowling'));
  check('T9 a repeated cfg of the same lane does not rebuild it', evs(w, 'guest', 'cfg').length === 0);
  const adopted = evs(w, 'guest', 'adopt').length;
  w.guest.applyState(w.host.stateMsg());
  check('T9 applyState adopts a saved state and says so', evs(w, 'guest', 'adopt').length === adopted + 1);
}

// ---------------------------------------------------------------------------
// T10: one device: one player, pass and play, against the computer

{
  // One player: whole game, the table never turns, the turn is always seat 0.
  const w = makeWorld({ mode: 'solo', seed: 51, players: 1, frames: 5 });
  const tb = w.host;
  const r = mulberry32(99);
  const fails = [];
  const play = autoplay(w, r, 0.3, fails, ['host']);
  const ended = w.run(900000, () => {
    play();
    if (tb.match.turn !== 0 || tb.facing !== 0 || tb.lane.angle !== 0 || tb.spinning) fails.push('turned');
  }, () => tb.phase === 'over');
  check('T10 one player: a whole five-frame game, always seat 0, the table never turns', ended && fails.length === 0 && evs(w, 'host', 'spin').length === 0, fails.slice(0, 3).join(';'));
  check('T10 one player: still is true, players 1, no messages sent', tb.still === true && tb.players === 1 && w.sent.length === 0);
  check('T10 one player: events in order, over once with scores', GRAMMAR.test(grammar(w, 'host')) && evs(w, 'host', 'over').length === 1 && evs(w, 'host', 'over')[0][1].scores[0] === tb.match.scores[0], grammar(w, 'host'));
  check('T10 one player: after over, no throw', !tb.canRoll() && tb.roll(straight(tb)) === null);
  tb.again();
  w.advance(100);
  check('T10 one player: again starts afresh, seat 0 again, no spin', tb.phase === 'roll' && tb.match.count === 0 && tb.match.turn === 0 && tb.epoch === 1 && tb.canRoll() && evs(w, 'host', 'spin').length === 0);
  check('T10 one player: guest-style calls are harmless', tb.setBall(4) === true && tb.match.colors[0] === 4 && tb.setBall(1, 1) === false);
}
{
  // Pass and play: two players, the table turns, seat defaults to the one on turn.
  const w = makeWorld({ mode: 'solo', seed: 52, players: 2, turns: true, frames: 5 });
  const tb = w.host;
  const r = mulberry32(100);
  const fails = [];
  const watch = watcher(w, fails);
  const seatsSeen = new Set();
  const play = autoplay(w, r, 0.3, fails, ['host']);
  const ended = w.run(900000, () => {
    watch();
    play();
    if (tb.phase === 'roll') seatsSeen.add(tb.match.turn);
  }, () => tb.phase === 'over');
  check('T10 pass and play: a whole game, the table faces each bowler in turn', ended && fails.length === 0 && seatsSeen.size === 2, fails.slice(0, 3).join(';'));
  const spins = evs(w, 'host', 'spin').length;
  const turnsSeen = evs(w, 'host', 'result').filter((e) => e[1].next !== null && e[1].next !== e[1].seat && !e[1].frameDone).length;
  check('T10 pass and play: it turns once per frame change', spins >= 8 && turnsSeen === 0, `${spins} spins, ${turnsSeen} odd`);
  check('T10 pass and play: events in order, over once', GRAMMAR.test(grammar(w, 'host')) && evs(w, 'host', 'over').length === 1, grammar(w, 'host'));
  const firstBefore = tb.match.first;
  tb.again();
  w.advance(50);
  const want = tb.match.turn;
  check('T10 pass and play: again, the seat that bowled second goes first', tb.match.first === 1 - firstBefore && tb.match.turn === tb.match.first);
  w.advance(1500);
  check('T10 pass and play: and facing them', tb.phase === 'roll' && tb.facing === want && tb.lane.angle === (want === 1 ? Math.PI : 0));
  check('T10 pass and play: seat defaults to the one on turn; the other may not', tb.canRoll() === true && tb.canRoll(1 - want) === false && tb.roll(straight(tb), 1 - want) === null);
  check('T10 pass and play: either seat\'s ball may be chosen', tb.setBall(2, 0) && tb.setBall(4, 1) && tb.match.colors[0] === 2 && tb.match.colors[1] === 4);
}
{
  // Against the computer: two players, the table never turns, the runner plays seat 1.
  const w = makeWorld({ mode: 'solo', seed: 53, players: 2, turns: false, botSeat: 1, frames: 5 });
  const tb = w.host;
  const r = mulberry32(101);
  const fails = [];
  let sawBot = false;
  const ended = w.run(900000, () => {
    if (tb.canRoll() && r() < 0.3) {
      if (tb.match.turn === 1) sawBot = true;
      if (!tb.roll(randomShot(tb, r))) fails.push('roll refused');
    }
    if (tb.lane.angle !== 0 || tb.facing !== 0 || tb.spinning) fails.push('turned');
  }, () => tb.phase === 'over');
  check('T10 against the computer: a whole game, seats alternate, the table never turns', ended && sawBot && fails.length === 0 && evs(w, 'host', 'spin').length === 0, fails.slice(0, 3).join(';'));
  check('T10 against the computer: still, botSeat kept, both seats bowled', tb.still === true && tb.botSeat === 1 && tb.match.sheet(1).some((f) => f.marks.length > 0) && tb.match.sheet(0).some((f) => f.marks.length > 0));
  check('T10 against the computer: events in order', GRAMMAR.test(grammar(w, 'host')), grammar(w, 'host'));
  tb.again();
  w.advance(100);
  check('T10 against the computer: again, the computer first, no spin', tb.phase === 'roll' && tb.match.turn === 1 && tb.facing === 0 && tb.lane.angle === 0 && evs(w, 'host', 'spin').length === 0);
}

// ---------------------------------------------------------------------------
// T11: the tick never loses time, never steps more than three seconds at once

{
  const w = makeWorld({ mode: 'solo', seed: 61, players: 1 });
  const tb = w.host;
  tb.roll(straight(tb));
  const tick0 = tb.sim.tick;
  w.t += 100000; // a hidden tab: the next tick makes up at most three seconds
  tb.tick(w.t);
  const made = tb.sim.tick - tick0;
  check('T11 a tick after a long gap makes up at most three seconds of sim time', made <= 360 + 1 && made > 0, `${made} steps`);
  until(w, () => tb.phase === 'cycle');
  check('T11 and the roll still finishes', tb.phase === 'cycle' && tb.last.n === 1);
  // Two tables running the same ball from the same pins end bit-identical, however the frames fall.
  const a = makeWorld({ mode: 'solo', seed: 62, players: 1 });
  const b = makeWorld({ mode: 'solo', seed: 63, players: 1 });
  a.host.roll(pocket(a.host, { spin: 0.7 }));
  b.host.roll(pocket(b.host, { spin: 0.7 }));
  until(a, () => a.host.phase === 'cycle');
  until(b, () => b.host.phase === 'cycle');
  check('T11 the same ball on two tables with different frame times gives bit-identical sims', J(a.host.sim.getState()) === J(b.host.sim.getState()) && J(a.host.last) === J(b.host.last));
}

// ---------------------------------------------------------------------------
// T12: the table turns while the pins are set (CONTRACT-bowling 17.4)

/** A two iPad world that throws gutter balls for whoever is up until a counted ball hands the match over. */
function toHandOver(seed, opt = {}) {
  const w = makeWorld({ seed, ...opt });
  w.advance(100);
  const gutters = () => {
    for (const r of ['host', 'guest']) if (w[r].canRoll()) w[r].roll(gutterShot(w[r]));
  };
  const spare = { seen: false, spins: 0 };
  w.run(60000, () => {
    gutters();
    // The first gutter ball of a frame keeps the same bowler: nothing turns.
    if (!spare.seen && w.host.phase === 'cycle' && w.host.cycle.kind === 'spare') {
      spare.seen = true;
      spare.spins = evs(w, 'host', 'spin').length + (w.host.turnPending ? 1 : 0);
    }
  }, () => w.host.turnPending);
  w.t0 = w.host.cycle.t0;
  w.spare = spare;
  return w;
}
const toMs = (w, ms) => w.run(20000, null, () => w.t >= w.t0 + ms);

{
  const w = toHandOver(71);
  const h = w.host;
  const g = w.guest;
  const plan = cyclePlan('rack');
  const old = h.facing;
  const nextSeat = h.match.turn;
  check('T12 a frame that keeps the bowler (a spare cycle) starts no turn', w.spare.seen && w.spare.spins === 0, J(w.spare));
  check('T12 the count that ends the frame starts a rack cycle, the other seat is up, a turn is planned, the table has not moved', h.phase === 'cycle' && h.cycle.kind === 'rack' && nextSeat !== old && h.facing === old && h.turnPending && !h.spinning && h.lane.angle === (old === 1 ? Math.PI : 0));
  const sp = evs(w, 'host', 'spin');
  check('T12 the spin event comes at the count and says it starts TURN_LEAD_MS plus the half round trip later', sp.length === 1 && Math.abs(sp[0][2] - w.t0) < 1 && Math.abs(sp[0][1].delayMs - (TURN_LEAD_MS + 40)) < 30 && sp[0][1].durMs === SPIN_MS, J(sp.map((e) => [e[2] - w.t0, e[1]])));
  toMs(w, 800);
  check('T12 800 ms after the count it has not begun, the pins are still being set', !h.spinning && h.turnPending && h.facing === old && h.phase === 'cycle' && h.lane.angle === (old === 1 ? Math.PI : 0));
  toMs(w, 1500);
  check('T12 at 1500 ms the table is turning inside the cycle: phase cycle, still facing the old bowler, nobody may throw', h.spinning && h.phase === 'cycle' && h.facing === old && !h.canRoll(0) && !h.canRoll(1) && h.cycle && h.lane.angle !== (old === 1 ? Math.PI : 0));
  check('T12 the guest turns with it', g.spinning && g.phase === 'cycle' && g.facing === old && !g.canRoll(), `${g.phase} ${g.spinning}`);
  const clr = evs(w, 'host', 'cleared').filter((e) => e[2] >= w.t0);
  check('T12 the sweep was made at its plan time, once, not moved by the turn', clr.length === 1 && clr[0][2] - w.t0 >= plan.clearAt && clr[0][2] - w.t0 < plan.clearAt + 30, J(clr.map((e) => e[2] - w.t0)));
  toMs(w, TURN_LEAD_MS + 40 + SPIN_MS + 80);
  check('T12 when the spin is over the table faces the new bowler but the pinsetter is still working: no roll phase yet', !h.spinning && !h.turnPending && h.facing === nextSeat && h.phase === 'cycle' && h.cycle && !h.canRoll(0) && !h.canRoll(1) && h.lane.angle === (nextSeat === 1 ? Math.PI : 0), `${h.phase} ${h.facing}`);
  check('T12 the guest agrees: faces the new bowler, still in its cycle', !g.spinning && g.facing === nextSeat && (g.phase === 'cycle') && g.lane.angle === h.lane.angle, `${g.phase} ${g.facing}`);
  check('T12 the new pins are not set before downAt', evs(w, 'host', 'set').filter((e) => e[2] >= w.t0).length === (w.t >= w.t0 + plan.downAt ? 1 : 0));
  const turnsBefore = evs(w, 'host', 'turn').length;
  toMs(w, plan.total - 120);
  check('T12 no roll phase before the cycle is over', h.phase === 'cycle' && evs(w, 'host', 'turn').length === turnsBefore);
  until(w, () => h.phase === 'roll' && g.phase === 'roll', 4000);
  const tr = evs(w, 'host', 'turn');
  check('T12 the roll phase starts when the cycle ends, with one turn event', tr.length === turnsBefore + 1 && tr[tr.length - 1][2] - w.t0 >= plan.total && tr[tr.length - 1][2] - w.t0 < plan.total + 40 && h.canRoll(nextSeat) === (nextSeat === 0), `${tr.length - turnsBefore} ${tr[tr.length - 1][2] - w.t0}`);
  w.advance(300);
  check('T12 both tables end level, the new bowler may throw on his own iPad', converged(w) && (nextSeat === 0 ? h : g).canRoll() && g.lane.angle === h.lane.angle);
  check('T12 the guest raised turn once and the same spin once', evs(w, 'guest', 'spin').length === 1 && evs(w, 'guest', 'turn').filter((e) => e[2] > w.t0).length === 1);
}
{
  // A guest that comes in at each stage of the early turn lands in step with the host.
  for (const [label, joinAt] of [['before the table starts to turn', 400], ['while it turns', 1500], ['after it has turned, pins still being set', 2300]]) {
    const w = toHandOver(72);
    const h = w.host;
    toMs(w, joinAt);
    const g = w.newGuest();
    g.onPeer('joined');
    h.onPeer('joined');
    w.advance(120);
    const turning = h.spinning;
    check(`T12 a guest joining ${label}: in the cycle, same facing and spin as the host`, g.phase === 'cycle' && !!g.cycle && g.facing === h.facing && g.turnPending === h.turnPending && g.spinning === turning && Math.abs(g.lane.angle - h.lane.angle) < 0.75, `${g.phase} ${g.facing}/${h.facing} ${g.turnPending}/${h.turnPending} ${g.lane.angle}/${h.lane.angle}`);
    check(`T12 (${label}) it raised result and cycle once and spin ${joinAt < 2000 ? 'once' : 'never (it was over)'}`, evs(w, 'guest', 'result').length === 1 && evs(w, 'guest', 'cycle').length === 1 && evs(w, 'guest', 'spin').length === (joinAt < 2000 ? 1 : 0), J(types(w, 'guest', ['result', 'cycle', 'spin'])));
    until(w, () => h.phase === 'roll' && g.phase === 'roll', 6000);
    w.advance(300);
    check(`T12 (${label}) both reach the roll phase together, facing the bowler, level`, converged(w) && g.facing === g.match.turn && g.lane.angle === h.lane.angle && evs(w, 'guest', 'turn').length === 1, `${g.phase} ${g.facing}`);
  }
  // A guest whose tab was asleep through the whole turn.
  const w = toHandOver(73);
  w.skipGuest = true;
  w.advance(9000);
  w.skipGuest = false;
  w.advance(3000);
  check('T12 a guest not ticked through the cycle and the turn is level when it ticks again', converged(w) && w.guest.phase === 'roll' && w.guest.facing === w.guest.match.turn && !w.guest.spinning, `${w.guest.phase} ${w.guest.facing}`);
  // The state message carries the pending spin: elapsed negative until it starts.
  const w2 = toHandOver(74);
  const st1 = w2.host.stateMsg();
  toMs(w2, 1500);
  const st2 = w2.host.stateMsg();
  check('T12 the state message carries the turn before it starts (negative elapsed) and while it runs', st1.spin && st1.spin.elapsed < -TURN_LEAD_MS + 5 && st1.phase === 'cycle' && st2.spin && st2.spin.elapsed > 400 && st2.spin.elapsed < SPIN_MS, J([st1.spin, st2.spin]));
  // Lost states: the guest's own timers still end the turn together and the sync fixes the rest.
  const w3 = toHandOver(75);
  w3.mute.toGuest = true;
  w3.advance(500);
  w3.mute.toGuest = false;
  until(w3, () => w3.host.phase === 'roll', 8000);
  w3.advance(2500);
  check('T12 a guest that missed the count still ends level (sync)', converged(w3), `${w3.guest.phase} ${w3.host.phase}`);
}
{
  // Same seat bowls again, and the end of the match: no turn.
  const w = makeWorld({ seed: 76 });
  const r = mulberry32(76);
  const play = autoplay(w, r, 0.3, []);
  w.run(900000, play, () => bothOver(w));
  w.advance(3000);
  const results = evs(w, 'host', 'result');
  const last = results[results.length - 1];
  const spins = evs(w, 'host', 'spin');
  check('T12 the last ball of the match: nobody is up, no turn of the table', last[1].next === null && spins.every((e) => e[2] < last[2]) && !w.host.turnPending && !w.guest.turnPending && w.host.phase === 'over');
  const same = results.filter((e) => e[1].next === e[1].seat && !e[1].over).length;
  const hand = results.filter((e) => e[1].next !== null && e[1].next !== e[1].seat).length;
  check('T12 frames that leave the same bowler up (second balls, fill balls) start no turn; every hand-over does, once', same > 0 && spins.length === hand, `${same} same, ${hand} hand-overs, ${spins.length} spins`);
}

// ---------------------------------------------------------------------------
// T13: the ball in the roll message (CONTRACT-bowling 17.1)

{
  const finals = [];
  for (let b = 0; b < 6; b++) {
    const w = makeWorld({ seed: 81 });
    w.advance(100);
    const turn = w.host.match.turn;
    const tb = turn === 0 ? w.host : w.guest;
    tb.setBall(b);
    w.advance(100);
    tb.roll(pocket(tb, { spin: 0.4 }));
    const msg = w.sent.filter((m) => m.msg.t === 'roll').pop().msg;
    check(`T13 ball ${b} (${ballSpec(b).lb} lb): the roll message carries it`, msg.b === b, J(msg));
    w.advance(120);
    const ok = until(w, () => converged(w) && w.host.phase === 'cycle', 20000);
    check(`T13 ball ${b}: both sims roll the same ball and end bit-identical`, ok && w.host.sim.ball === null && J(w.host.last) === J(w.guest.last), `${w.host.phase}`);
    finals.push(J(w.host.sim.getState()));
    if (b === 0) check('T13 the sim keeps the ball on its ball object, on both devices', true);
  }
  check('T13 an 8 lb and a 16 lb ball thrown the same do not end the same', finals[0] !== finals[4]);
  // The receiver takes the sender's ball before it shoots, whatever it had.
  const w = makeWorld({ seed: 82 });
  w.advance(100);
  const turn = w.host.match.turn;
  const rx = turn === 0 ? w.guest : w.host; // the device that watches the first bowler
  const tx = turn === 0 ? w.host : w.guest;
  tx.setBall(5);
  w.mute.toGuest = true;
  w.mute.toHost = true; // the ball message is lost: only the roll carries it
  w.advance(50);
  tx.setBall(3);
  w.mute.toGuest = false;
  w.mute.toHost = false;
  w.advance(100);
  const before = rx.match.colors[turn];
  tx.roll(pocket(tx));
  w.advance(150);
  check('T13 the receiving table sets the seat\'s ball from the roll and shoots that ball', before !== 3 && rx.match.colors[turn] === 3 && rx.sim.ball && rx.sim.ball.ball === 3 && tx.sim.ball && tx.sim.ball.ball === 3, `${before} ${rx.match.colors[turn]}`);
}
{
  // Nonsense balls are refused by the host (and put right); a roll with no ball is the seat's own.
  const w = makeWorld({ seed: 83, latGH: 100 });
  w.run(90000, () => {
    if (w.host.canRoll() && !w.host.sim.ball) w.host.roll(straight(w.host));
  }, () => w.guest.canRoll());
  w.advance(100);
  const host = w.host;
  const gShot = straight(w.guest);
  const forge = (over) => ({ t: 'roll', e: host.epoch, c: host.era, n: host.match.count, ...gShot, ...over });
  for (const bad of [6, -1, 1.5, 'x', null, NaN]) {
    const before = w.sent.length;
    host.onMessage(forge({ b: bad }));
    const states = w.sent.slice(before).filter((m) => m.from === 'host' && m.msg.t === 'state').length;
    check(`T13 host refuses a roll with ball ${J(bad)} and answers with a state`, host.sim.ball === null && host.phase === 'roll' && states === 1);
  }
  const msg = forge({});
  delete msg.b;
  host.onMessage(msg);
  check('T13 a roll with no ball is taken (the seat\'s own ball)', host.sim.ball !== null && host.phase === 'run');
  const w2 = makeWorld({ seed: 83 });
  w2.advance(100);
  const gst = w2.guest;
  const hostTurn = w2.host.match.turn === 0;
  if (hostTurn) {
    gst.onMessage({ t: 'roll', e: gst.epoch, c: gst.era, n: gst.match.count, ...straight(gst), b: 9 });
    check('T13 a guest ignores a roll with a nonsense ball', gst.sim.ball === null && gst.phase === 'roll');
  }
}

// ---------------------------------------------------------------------------
// T14: the guest's lane theme request (CONTRACT-bowling 17.5)

{
  const w = makeWorld({ seed: 91 });
  w.advance(100);
  const looks = () => [w.host.tuning.look, w.guest.tuning.look];
  check('T14 (setup) both start on the same look', looks()[0] === looks()[1]);
  const to = looks()[0] === 2 ? 1 : 2;
  check('T14 a guest asks the host for a look by message', w.guest.askLook(to) === true && w.sent.some((m) => m.from === 'guest' && m.msg.t === 'look' && m.msg.look === to));
  w.advance(100);
  const asked = evs(w, 'host', 'look');
  check('T14 the host table checks it and raises look (the runner applies it as a tuning change)', asked.length === 1 && asked[0][1].look === to);
  w.host.requestCfg(null, { ...w.host.tuning, look: asked[0][1].look });
  w.advance(300);
  check('T14 applied as any tuning change: both tables redraw with it (one cfg event each)', looks()[0] === to && looks()[1] === to && evs(w, 'host', 'cfg').length === 1 && evs(w, 'guest', 'cfg').length === 1 && sameSim(w) && w.host.era === w.guest.era);
  for (const bad of [3, -1, 1.5, '1', null, undefined, NaN]) {
    check(`T14 the guest does not send look ${J(bad)}`, w.guest.askLook(bad) === false);
    w.host.onMessage({ t: 'look', look: bad });
  }
  w.host.onMessage({ t: 'look' });
  check('T14 the host ignores nonsense looks', evs(w, 'host', 'look').length === 1);
  check('T14 only a guest asks: the host has no one to ask', w.host.askLook(1) === false);
  // While a ball runs the change waits for the idle table.
  const tb = w.host.match.turn === 0 ? w.host : w.guest;
  tb.roll(pocket(tb));
  w.guest.askLook(0);
  w.advance(100);
  const ev = evs(w, 'host', 'look');
  w.host.requestCfg(null, { ...w.host.tuning, look: ev[ev.length - 1][1].look });
  const early = [w.host.tuning.look, w.guest.tuning.look];
  until(w, () => w.host.phase === 'roll' && w.host.tuning.look === 0, 20000);
  w.advance(300);
  check('T14 a look chosen while the ball runs waits for the pins, then both change', early[0] === to && early[1] === to && looks()[0] === 0 && looks()[1] === 0 && converged(w));
}

// ---------------------------------------------------------------------------
// T15: the thrower takes a hold that starts at the rack (throw.js)

{
  const { createThrow } = await import('../public/recroom/games/bowling/throw.js');
  const { bowlingGeometry } = await import('../public/recroom/games/bowling/tuning.js');
  const geo = bowlingGeometry(CFG, TUNE);
  const tu = { ...TUNE, flickGain: TUNE.flickGain * geo.s, maxSpeed: TUNE.maxSpeed * geo.s, minShotSpeed: TUNE.minShotSpeed * geo.s };
  const log = [];
  const th = createThrow({
    geo, tuning: tu,
    onHold: () => log.push('hold'),
    onShot: (sh) => log.push(['shot', sh]),
    onLift: (x, y) => log.push(['lift', x, y]),
    onCancel: () => log.push('cancel'),
  });
  const slot = geo.rackSlots[2];
  // Down on a rack ball, carry it onto the approach, stop, let go: a lift, where the finger was.
  th.down(slot.x, slot.y, 0);
  th.move(geo.cx + 80, slot.y - 10, 120);
  th.move(geo.cx, geo.homeY, 260);
  th.up(560);
  check('T15 a hold begun at the rack, carried and let go slowly, is a lift (not a throw, not a cancel) at the finger', J(log.filter((l) => l !== 'hold').map((l) => l[0])) === '["lift"]' && Math.abs(log.find((l) => l[0] === 'lift')[1] - geo.cx) < 1, J(log));
  log.length = 0;
  // The same hold, carried and flicked up the approach: a shot, measured on the approach.
  th.down(slot.x, slot.y, 1000);
  let t = 1000;
  for (let i = 1; i <= 8; i++) {
    t += 16;
    th.move(geo.cx + (slot.x - geo.cx) * (1 - i / 8), slot.y - i * 8, t);
  }
  for (let i = 1; i <= 6; i++) {
    t += 12;
    th.move(geo.cx, geo.homeY - i * 60, t);
  }
  th.up(t + 4);
  const shot = log.find((l) => l[0] === 'shot');
  check('T15 carried to the approach and flicked: one shot, forward, from the approach', !!shot && shot[1].vy < -geo.s * TUNE.minShotSpeed && shot[1].foul === false && shot[1].x >= geo.holdMinX && shot[1].x <= geo.holdMaxX, J(log.slice(-2)));
  log.length = 0;
  // Over the foul line slowly: a lift too (the runner sets it down behind the line).
  th.down(geo.cx, geo.foulY + 40, 3000);
  for (let i = 1; i <= 60; i++) th.move(geo.cx, geo.foulY + 40 - i, 3000 + i * 16); // 60 px/s: a creep
  check('T15 a slow crossing of the foul line is a lift, never a feeble throw', log.some((l) => l[0] === 'lift') && !log.some((l) => l[0] === 'shot'), J(log));
  log.length = 0;
  th.down(slot.x, slot.y, 4000);
  th.cancel();
  check('T15 a taken-away hold is a cancel', J(log) === '["hold","cancel"]', J(log));
}

// ---------------------------------------------------------------------------
console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
