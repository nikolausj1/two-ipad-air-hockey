// Headless test for the darts table (public/recroom/games/darts/table.js): a host table and a
// guest table run against each other with a fake clock and a delayed, lossy fake link, and the
// one-device modes (one player, pass and play, against the computer) on their own.
// Run: node tools/recroom-darts-duo-test.mjs   (exit 1 on a failure)
import { createDartsTable } from '../public/recroom/games/darts/table.js';
import { TUNING, sanitizeTuning, dartsGeometry } from '../public/recroom/games/darts/tuning.js';
import { SPIN_MS, PULL_LEAD_MS, PULL_MS, TURN_LEAD_MS } from '../public/recroom/games/darts/cycle.js';
import { resolveLanding, targetPoint, parseTarget, wireDist } from '../public/recroom/games/darts/board.js';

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
const TUNE = sanitizeTuning({ ...TUNING, bounceOuts: 1 }); // these tests exercise bounce-outs, which are off by default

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
 * as the real one does, whatever the delay. `loss` drops that share of messages at random.
 * opt: { mode: 'solo'|undefined, players, turns, botSeat, game, opts, seed, latHG, latGH, loss }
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
    loss: opt.loss ?? 0,
    guestSeesHost: true,
    skipGuest: false, // the guest's tab is hidden: it is not ticked
    skipHost: false,
    rng: mulberry32(seed * 7 + 3),
    lossRng: mulberry32(seed * 13 + 1),
    host: null,
    guest: null,
  };
  function make(role) {
    const mode = solo ? 'solo' : role;
    return createDartsTable({
      mode,
      cfg: { ...(solo ? SOLO_CFG : CFG) },
      tuning: TUNE,
      view: { w: CFG.W, h: CFG.H },
      players: opt.players ?? (solo ? 1 : 2),
      game: opt.game,
      opts: opt.opts,
      botSeat: opt.botSeat ?? null,
      turns: opt.turns ?? !solo,
      random: mulberry32(seed + (role === 'host' ? 0 : 99)),
      now: () => w.t,
      on: (type, data) => w.ev[role].push([type, data, w.t]),
      send: (msg) => {
        if (!w.linkUp) return false;
        const dir = role === 'host' ? 'toGuest' : 'toHost';
        if (w.mute[dir]) return true; // the sender cannot tell
        w.sent.push({ from: role, msg: JSON.parse(J(msg)) });
        if (w.loss && w.lossRng() < w.loss) return true;
        const at = Math.max(w.t + w.lat[dir], w.lastAt[dir]);
        w.lastAt[dir] = at;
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
    for (const r of ['host', 'guest']) if (w[r] && !(r === 'guest' && w.skipGuest) && !(r === 'host' && w.skipHost)) w[r].tick(w.t);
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
const sameMatch = (w) => J(w.host.match.getState()) === J(w.guest.match.getState());
const sameDarts = (w) => J(w.host.darts) === J(w.guest.darts);
const bothOver = (w) => w.host.phase === 'over' && (!w.guest || w.guest.phase === 'over');
const converged = (w) =>
  w.host.phase === w.guest.phase && sameMatch(w) && sameDarts(w) && w.host.epoch === w.guest.epoch &&
  w.host.facing === w.guest.facing && J(w.host.last) === J(w.guest.last) && J(w.host.sets) === J(w.guest.sets) &&
  !w.host.flight && !w.guest.flight && w.host.era === w.guest.era;
const until = (w, cond, maxMs = 60000) => w.run(maxMs, null, cond);

/** A throw at a bed ('T20', 'D16', '5', '25', 'BULL') or at a point, from the tabletop's home. */
function thAt(tb, target, seed = 1, seat = tb.match.turn) {
  const g = tb.geo;
  let p = target;
  if (typeof target === 'string') {
    const t = parseTarget(target);
    p = targetPoint(g, t.ring, t.n);
  }
  return { x0: g.homeX, y0: g.homeY, x: p.x, y: p.y, dur: tb.tuning.flightMs, seed, set: tb.sets[seat], mode: 'test' };
}
const throwAt = (tb, target, seed = 1, seat) => tb.throwDart(thAt(tb, target, seed, seat), seat);

/** The device whose turn it is (solo: the only one). */
const turnTb = (w) => (w.guest && w.host.match.turn === 1 ? w.guest : w.host);

/** Throw `labels` in turn, each as soon as its thrower may; returns once the last has been scored. */
function playLabels(w, labels, maxMs = 60000) {
  let i = 0;
  const n0 = w.host.match.count;
  w.run(maxMs, () => {
    const tb = turnTb(w);
    if (i < labels.length && tb.canThrow() && throwAt(tb, labels[i])) i++;
  }, () => i === labels.length && w.host.match.count === n0 + labels.length && !w.host.flight);
  return i === labels.length;
}

// Auto-play: a sensible aim for each game, scattered, so a whole match finishes.
function gaussish(rng) {
  return rng() + rng() + rng() + rng() - 2;
}
function aimFor(tb, rng, sigma = 0.1) {
  const m = tb.match;
  const g = tb.geo;
  const seat = m.turn;
  let ring = 'treble';
  let n = 20;
  if (m.game === 'x01') {
    const left = m.summary(seat).left;
    const straight = m.opts.out === 'straight';
    if (left > 60) {
      ring = 'treble';
      n = 20;
    } else if (straight && left <= 20) {
      ring = 'single';
      n = left;
    } else if (left <= 40 && left % 2 === 0) {
      ring = 'double';
      n = left / 2;
    } else if (left <= 41) {
      ring = 'single';
      n = 1;
    } else {
      ring = 'single';
      n = left - 32 > 20 ? 20 : left - 32 >= 1 ? left - 32 : 1;
    }
  } else if (m.game === 'cricket') {
    const mine = m.summary(seat).marks;
    const theirs = m.players === 2 ? m.summary(1 - seat).marks : null;
    const order = [20, 19, 18, 17, 16, 15, 25];
    const open = order.find((k) => mine[k] < 3) ?? order.find((k) => theirs && theirs[k] < 3) ?? 20;
    if (open === 25) {
      ring = 'bull';
      n = 25;
    } else {
      n = open;
    }
  } else if (m.game === 'clock') {
    const next = m.summary(seat).next;
    if (next === 25 || next === 0) {
      ring = 'bull';
      n = 25;
    } else {
      ring = 'single';
      n = next;
    }
  }
  const p = targetPoint(g, ring, n);
  return { x: p.x + gaussish(rng) * sigma * g.Rd, y: p.y + gaussish(rng) * sigma * g.Rd };
}

/** Per frame: every table that may throw throws with probability p, aimed and scattered. */
function autoplay(w, rng, p, fails, roles = ['host', 'guest'], sigma = 0.1) {
  return () => {
    for (const r of roles) {
      const tb = w[r];
      if (!tb || !tb.canThrow() || rng() >= p) continue;
      const count = tb.match.count;
      const th = { ...thAt(tb, aimFor(tb, rng, sigma), 1 + Math.floor(rng() * 2147483646)), dur: tb.tuning.flightMs * (0.9 + 0.2 * rng()) };
      if (!tb.throwDart(th)) fails.push(`${r}: canThrow() but throwDart() returned false`);
      else if (!tb.flight || tb.phase !== 'fly' || tb.match.count !== count) fails.push(`${r}: dart not in the air at throwDart()`);
    }
  };
}

/** Checks made every frame on every table: the table faces whoever throws. */
function watcher(w, fails) {
  return () => {
    for (const r of ['host', 'guest']) {
      const tb = w[r];
      if (!tb || tb.phase !== 'throw' || tb.spinning || tb.turnPending) continue;
      const want = tb.turns ? tb.match.turn : 0;
      if (tb.facing !== want) fails.push(`${r}: facing ${tb.facing}, turn ${tb.match.turn} (${w.t.toFixed(0)} ms)`);
      if (tb.lane.angle !== (want === 1 ? Math.PI : 0)) fails.push(`${r}: lane angle ${tb.lane.angle} for seat ${want}`);
    }
    // The two darts lists agree whenever both have scored the same dart and sit in the same phase.
    if (w.guest && w.host.last && w.guest.last && w.host.last.n === w.guest.last.n && w.host.phase === w.guest.phase &&
        !w.host.flight && !w.guest.flight && w.host.phase !== 'throw' && w.host.pull !== null === (w.guest.pull !== null)) {
      if (!sameDarts(w)) fails.push(`darts differ after dart ${w.host.last.n}: ${J(w.host.darts.map((d) => d.hit.label))} vs ${J(w.guest.darts.map((d) => d.hit.label))}`);
    }
  };
}

/**
 * The grammar of the events one device raises. w throw, l land, R result, P pull, S spin, D pulled,
 * T turn, O over, X restart. A dart is `wl` then `R`; a visit's last dart goes on with the pull
 * (and the spin), the darts out, and the turn; the match's last dart with the end; a new match is
 * X (then the table turning) then T.
 */
const GRAMMAR = /^(?:XS?T|wlR(?:O|PS?DT)?)*$/;
const MAP = { throw: 'w', land: 'l', result: 'R', pull: 'P', spin: 'S', pulled: 'D', turn: 'T', over: 'O', restart: 'X' };
const grammar = (w, role) => types(w, role, Object.keys(MAP)).map((t) => MAP[t]).join('');
const resultsOf = (w, role) => evs(w, role, 'result').map((e) => [e[1].n, e[1].seat, e[1].hit.label, e[1].turn, e[1].call && e[1].call.text]);

// ---------------------------------------------------------------------------
// T1: whole matches, each seat throwing, on a link with uneven delays

function playMatch(seed, game, opts, extra = {}) {
  const { sigma = 0.1, ...worldOpt } = extra;
  const r = mulberry32(seed * 104729 + 17);
  const latHG = 15 + Math.floor(r() * 200);
  const latGH = 15 + Math.floor(r() * 200);
  const p = 0.03 + r() * 0.3;
  const w = makeWorld({ seed, latHG, latGH, game, opts, ...worldOpt });
  const fails = [];
  const play = autoplay(w, r, p, fails, ['host', 'guest'], sigma);
  const watch = watcher(w, fails);
  const ended = w.run(3000000, () => {
    watch();
    play();
  }, () => bothOver(w));
  w.advance(3000);
  const problems = [...fails];
  if (!ended) problems.push('did not finish');
  if (!converged(w)) problems.push('final tables differ');
  const hr = resultsOf(w, 'host');
  const gr = resultsOf(w, 'guest');
  if (J(hr) !== J(gr)) problems.push(`results differ: ${J(hr.slice(-3))} vs ${J(gr.slice(-3))}`);
  if (hr.length !== w.host.match.count) problems.push(`${hr.length} results for ${w.host.match.count} darts`);
  if (!w.host.match.over || !w.guest.match.over) problems.push('match not over');
  const seats = [0, 1].map((s) => hr.filter((x) => x[1] === s).length);
  if (seats[0] < 3 || seats[1] < 3) problems.push(`darts per seat ${seats}`);
  const counts = {};
  for (const role of ['host', 'guest']) {
    const re = grammar(w, role);
    if (!GRAMMAR.test(re)) problems.push(`${role} event order ${re.slice(0, 40)}...${re.slice(-30)}`);
    for (const k of Object.keys(MAP)) (counts[k] = counts[k] || {})[role] = evs(w, role, k).length;
    if (evs(w, role, 'over').length !== 1) problems.push(`${role}: ${evs(w, role, 'over').length} over events`);
  }
  for (const k of Object.keys(counts)) if (counts[k].host !== counts[k].guest) problems.push(`${k} events ${counts[k].host} vs ${counts[k].guest}`);
  if (counts.land.host !== w.host.match.count) problems.push(`${counts.land.host} lands for ${w.host.match.count} darts`);
  // One visit end for the pull each, and one turn of the table exactly when the next thrower is the other seat.
  const visitEnds = evs(w, 'host', 'result').filter((e) => e[1].visitEnd && !e[1].matchEnd).length;
  if (counts.pull.host !== visitEnds || counts.pulled.host !== visitEnds) problems.push(`${counts.pull.host} pulls for ${visitEnds} visits`);
  // The table turns at the result exactly when the next thrower is not the one it faces.
  const hand = evs(w, 'host', 'result').filter((e) => e[1].visitEnd && !e[1].matchEnd && e[1].turn !== e[1].seat).length;
  const spinsAt = evs(w, 'host', 'spin').filter((s) => evs(w, 'host', 'result').some((e) => e[2] === s[2] && e[1].visitEnd && e[1].turn !== e[1].seat)).length;
  if (counts.spin.host !== hand || spinsAt !== hand) problems.push(`${counts.spin.host} spins (${spinsAt} at a result) for ${hand} hand-overs`);
  if (evs(w, 'guest', 'adopt').length < hr.length / 3) problems.push('guest adopted too few states');
  return { problems, w, results: hr };
}
{
  let bad = 0;
  let calls = new Set();
  let busts = 0;
  let bounces = 0;
  let misses = 0;
  let lastHits = 0;
  const firstSeats = new Set();
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
  for (const seed of seeds) {
    const double = seed % 2 === 0;
    const { problems, w } = playMatch(seed, 'x01', { start: 301, out: double ? 'double' : 'straight', legs: seed === 3 ? 3 : 1 }, { sigma: seed % 2 ? 0.22 : 0.1 });
    if (problems.length) {
      bad++;
      check(`T1 301 match, seed ${seed}`, false, problems.slice(0, 4).join('; '));
    }
    for (const e of evs(w, 'host', 'result')) {
      if (e[1].call) calls.add(e[1].call.kind);
      if (e[1].bust) busts++;
      if (e[1].hit.ring === 'bounce') bounces++;
      if (e[1].hit.ring === 'miss') misses++;
    }
    lastHits += w.host.match.count;
    firstSeats.add(w.host.match.first);
  }
  check(`T1 ${seeds.length} whole 301 matches, each seat throwing, on uneven links: equal matches, darts, results and event counts on both; the table faces the thrower; event order`, bad === 0);
  check('T1 the matches had busts, misses, bounce-outs and calls', busts > 0 && misses > 0 && bounces > 0 && calls.has('win'), `busts ${busts} misses ${misses} bounces ${bounces} calls ${[...calls]}`);
  check('T1 either seat throws first, depending on the host\'s draw', firstSeats.size === 2, [...firstSeats].join(','));
  check('T1 the 301s were real matches (many darts)', lastHits > 8 * 10, `${lastHits} darts`);
}
{
  const cases = [
    ['cricket', { points: true }, 11],
    ['cricket', { points: false }, 12],
    ['clock', {}, 13],
    ['countup', { rounds: 8 }, 14],
    ['x01', { start: 501, out: 'double', legs: 1 }, 15],
  ];
  for (const [game, opts, seed] of cases) {
    const { problems, w } = playMatch(seed, game, opts);
    check(`T1 a whole ${game} ${J(opts)} match: same on both, counts and event order equal`, problems.length === 0 && w.host.match.game === game, problems.slice(0, 4).join('; '));
  }
}
{
  // The same with a link that loses a twentieth of its messages: sync puts it right, the end is the same.
  let bad = 0;
  const seeds = [21, 22, 23, 24, 25, 26];
  for (const seed of seeds) {
    const r = mulberry32(seed);
    const w = makeWorld({ seed, loss: 0.06, latHG: 30 + Math.floor(r() * 100), latGH: 30 + Math.floor(r() * 100), game: 'x01', opts: { start: 301, out: 'straight', legs: 1 } });
    const fails = [];
    const play = autoplay(w, r, 0.25, fails);
    const ended = w.run(3000000, play, () => bothOver(w));
    w.advance(6000);
    const ok = ended && converged(w) && evs(w, 'guest', 'over').length === 1 && w.host.match.count === w.guest.match.count;
    if (!ok || fails.length) {
      bad++;
      check(`T1 lossy link, seed ${seed}`, false, `${ended} ${w.host.phase} ${w.guest.phase} ${fails.slice(0, 2)}`);
    }
  }
  check(`T1 ${seeds.length} whole matches on a link that loses 6% of its messages end level on both`, bad === 0);
}

// ---------------------------------------------------------------------------
// T2: the messages and the state

{
  const w = makeWorld({ seed: 5 });
  const first = w.host.match.turn;
  const tb = first === 0 ? w.host : w.guest;
  w.advance(100);
  check('T2 a fresh table: phase throw, facing the first thrower, no darts, sets 1 and 1', w.host.phase === 'throw' && w.host.facing === first && w.guest.facing === first && w.host.darts.length === 0 && J(w.host.sets) === '[1,1]' && w.host.flight === null && w.host.pull === null);
  const cfgMsg = w.sent.find((s) => s.from === 'host' && s.msg.t === 'cfg').msg;
  check('T2 the cfg message names the game and carries the board', cfgMsg.game === 'darts' && cfgMsg.W === CFG.W && cfgMsg.H === CFG.H && cfgMsg.G === CFG.G && cfgMsg.era === 0 && !!cfgMsg.tuning, J(cfgMsg).slice(0, 80));
  throwAt(tb, 'T20', 777);
  const thr = w.sent.find((s) => s.msg.t === 'throw').msg;
  check('T2 the throw message has the contract\'s fields', ['e', 'c', 'n', 'x0', 'y0', 'x', 'y', 'dur', 'seed', 'set'].every((k) => k in thr) && thr.n === 0 && thr.e === 0 && thr.c === 0 && thr.seed === 777 && thr.set === 1, J(thr));
  check('T2 a thrown dart is in the air at once, phase fly, flight stamped with the clock', tb.phase === 'fly' && tb.flight && tb.flight.t0 === w.t && tb.flight.dur === TUNE.flightMs && tb.flight.seat === first && tb.flight.seed === 777);
  const ok = until(w, () => w.host.match.count === 1 && w.guest.phase === 'throw');
  const st = w.sent.filter((s) => s.from === 'host' && s.msg.t === 'state').pop().msg;
  check('T2 a first dart: both tables score it and both are in the throw phase again', ok && w.host.phase === 'throw' && w.guest.phase === 'throw' && converged(w));
  check('T2 the state message has the contract\'s fields', ['t', 'epoch', 'era', 'phase', 'facing', 'match', 'darts', 'last', 'sets', 'pull', 'spin', 'flight', 'calib'].every((k) => k in st), Object.keys(st).join(','));
  check('T2 the state has this visit\'s dart, the result with n, no pull, no spin, no flight', st.darts.length === 1 && st.last.n === 1 && st.last.hit.label === 'T20' && st.pull === null && st.spin === null && st.flight === null && st.phase === 'throw', J(st.last));
  check('T2 the dart entry has its fields', (() => {
    const d = w.host.darts[0];
    return ['x', 'y', 'seat', 'set', 'seed', 'bounce', 'off', 'hit', 'i'].every((k) => k in d) && d.seat === first && d.i === 0 && d.seed === 777 && d.hit.label === 'T20';
  })());
  check('T2 the result event carries the rules\' result plus n', (() => {
    const e = evs(w, 'host', 'result')[0][1];
    return e.n === 1 && e.seat === first && e.dart === 1 && e.hit.label === 'T20' && 'counted' in e && 'visitEnd' in e && 'call' in e && 'turn' in e;
  })());
  check('T2 the guest raised the same result and the same land', J(evs(w, 'guest', 'result')[0][1]) === J(evs(w, 'host', 'result')[0][1]) && evs(w, 'guest', 'land').length === 1 && evs(w, 'host', 'land').length === 1);
  check('T2 `last` is the result raised, on both', J(w.host.last) === J(evs(w, 'host', 'result')[0][1]) && J(w.guest.last) === J(w.host.last));
}

// ---------------------------------------------------------------------------
// T3: the flight, the landing, the pull and the spin on the clock (one table, then two)

/** Throw three darts of a visit on a solo (or any) world and stop at the third result. */
{
  const w = makeWorld({ mode: 'solo', seed: 3, players: 1, game: 'x01', opts: { start: 501, out: 'double', legs: 1 } });
  const tb = w.host;
  throwAt(tb, 'T20', 5);
  const t0 = w.t;
  check('T3 the flight starts on the clock: t0 is now, dur the tuning\'s flightMs', tb.flight && tb.flight.t0 === t0 && tb.flight.dur === TUNE.flightMs && tb.phase === 'fly');
  check('T3 no second dart while one flies', !tb.canThrow() && throwAt(tb, 'T20') === false);
  w.run(2000, null, () => evs(w, 'host', 'land').length === 1);
  const landT = evs(w, 'host', 'land')[0][2];
  check('T3 the dart lands when t0 + dur has passed (by one frame at most), not before', landT >= t0 + TUNE.flightMs && landT < t0 + TUNE.flightMs + 26, `${landT - t0}`);
  check('T3 landing then result at the same instant, flight gone', evs(w, 'host', 'result')[0][2] === landT && tb.flight === null && tb.darts.length === 1);
  check('T3 not the end of the visit: the throw phase again, no pull', tb.phase === 'throw' && tb.pull === null && tb.canThrow() && evs(w, 'host', 'pull').length === 0);
  playLabels(w, ['T20', 'T20']);
  const tr = evs(w, 'host', 'result')[2][2];
  const res = evs(w, 'host', 'result')[2][1];
  check('T3 the third dart ends the visit: 180, a pull, phase pull, three darts stay in the board', res.visitEnd && res.visitTotal === 180 && res.call.kind === '180' && tb.phase === 'pull' && tb.darts.length === 3 && !tb.canThrow());
  check('T3 pull: starts PULL_LEAD_MS after the result and runs PULL_MS', tb.pull && Math.abs(tb.pull.t0 - (tr + PULL_LEAD_MS)) < 1e-9 && tb.pull.dur === PULL_MS);
  const pe = evs(w, 'host', 'pull')[0];
  check('T3 pull event carries { durMs, delayMs }', pe[2] === tr && pe[1].durMs === PULL_MS && pe[1].delayMs === PULL_LEAD_MS && J(Object.keys(pe[1]).sort()) === '["delayMs","durMs"]');
  w.advance(PULL_LEAD_MS + PULL_MS - 100);
  check('T3 the darts are still in the board just before the pull is done', tb.darts.length === 3 && tb.pull !== null && tb.phase === 'pull');
  w.advance(130);
  const pd = evs(w, 'host', 'pulled');
  check('T3 pulled once, at the pull\'s end; darts emptied, pull gone; one player: no spin, turn at once', pd.length === 1 && pd[0][2] >= tr + PULL_LEAD_MS + PULL_MS && pd[0][2] < tr + PULL_LEAD_MS + PULL_MS + 26 && tb.darts.length === 0 && tb.pull === null && tb.phase === 'throw' && evs(w, 'host', 'turn').length === 1 && evs(w, 'host', 'spin').length === 0);
  check('T3 the visit\'s darts are in the order thrown with i 0..2', tb.darts.length === 0 && J(evs(w, 'host', 'land').map((e) => e[1].dart.i)) === '[0,1,2]');
  check('T3 solo needs no link: nothing sent', w.sent.length === 0);
}
{
  // Two iPads, turns: the table turns while the darts come out, on both devices alike.
  const w = makeWorld({ seed: 8, latHG: 40, latGH: 40, game: 'x01', opts: { start: 501, out: 'double', legs: 1 } });
  w.advance(100);
  const first = w.host.match.turn;
  playLabels(w, ['T20', 'T20', 'T20']);
  const tr = evs(w, 'host', 'result')[2][2];
  const rtt = 80;
  const d = Math.min(150, rtt / 2);
  const hs = evs(w, 'host', 'spin');
  check('T3 a visit that hands over: the host\'s spin is planned TURN_LEAD_MS + half a round trip after the result', hs.length === 1 && hs[0][2] === tr && hs[0][1].durMs === SPIN_MS && hs[0][1].delayMs === TURN_LEAD_MS + d, J(hs.map((e) => [e[2] - tr, e[1]])));
  check('T3 the pull and the spin overlap: phase pull, a turn pending but not yet turning', w.host.phase === 'pull' && w.host.turnPending && !w.host.spinning && w.host.facing === first);
  until(w, () => w.guest.phase === 'pull' && evs(w, 'guest', 'result').length === 3);
  const gs = evs(w, 'guest', 'spin')[0];
  const gp = evs(w, 'guest', 'pull')[0];
  check('T3 the guest raised result, pull and spin once each for it, in that order', gs && gp && types(w, 'guest', ['result', 'pull', 'spin']).slice(-3).join() === 'result,pull,spin', types(w, 'guest', ['result', 'pull', 'spin']).join());
  check('T3 the guest\'s spin starts when the host\'s does (within a frame)', Math.abs(gs[2] + gs[1].delayMs - (hs[0][2] + hs[0][1].delayMs)) < 30, `${gs[2] + gs[1].delayMs} vs ${hs[0][2] + hs[0][1].delayMs}`);
  check('T3 the guest\'s pull starts at the host\'s plus the link (one way) and runs as long', Math.abs(gp[2] + gp[1].delayMs - (tr + 40 + PULL_LEAD_MS)) < 30 && gp[1].durMs === PULL_MS, J(gp[1]));
  w.run(5000, null, () => w.host.phase === 'throw' && w.guest.phase === 'throw');
  const hd = evs(w, 'host', 'pulled')[0][2];
  const gd = evs(w, 'guest', 'pulled')[0][2];
  const ht = evs(w, 'host', 'turn')[0][2];
  const gt = evs(w, 'guest', 'turn')[0][2];
  check('T3 pulled on the host at result + PULL_LEAD + PULL', hd >= tr + PULL_LEAD_MS + PULL_MS && hd < tr + PULL_LEAD_MS + PULL_MS + 26, `${hd - tr}`);
  check('T3 pulled on the guest one link later, within a frame or two', Math.abs(gd - (hd + 40)) < 55, `${gd - hd}`);
  const turnAt = tr + TURN_LEAD_MS + d + SPIN_MS;
  check('T3 the throw phase and the turn event come when both are done: after the spin ends', ht >= turnAt && ht < turnAt + 26 && Math.abs(gt - (ht + 40)) < 55, `${ht - tr} ${gt - tr}`);
  check('T3 now the table faces the other seat on both, the board is empty, the other seat may throw', w.host.facing === 1 - first && w.guest.facing === 1 - first && w.host.darts.length === 0 && w.guest.darts.length === 0 && converged(w) && turnTb(w).canThrow());
  check('T3 the other seat\'s device may throw, the thrower of the last visit may not', turnTb(w).canThrow() && !(w.host === turnTb(w) ? w.guest : w.host).canThrow());
}
{
  // The spin starts before the pull is done (always, with turns): TURN_LEAD_MS < PULL_LEAD_MS + PULL_MS.
  check('T3 (the timings) the table turns while the darts come out', TURN_LEAD_MS >= PULL_LEAD_MS && TURN_LEAD_MS < PULL_LEAD_MS + PULL_MS && SPIN_MS > 0);
}

// ---------------------------------------------------------------------------
// T4: who may throw, and a throw that is wrong is put right

{
  const w = makeWorld({ seed: 8 });
  w.advance(200);
  const turn = w.host.match.turn;
  const mine = turn === 0 ? w.host : w.guest;
  const other = turn === 0 ? w.guest : w.host;
  check('T4 canThrow defaults to this device\'s own seat', mine.canThrow() === true && other.canThrow() === false);
  check('T4 a device never throws for the other seat', mine.canThrow(1 - turn) === false && other.throwDart(thAt(other, 'T20', 1, turn), turn) === false && other.flight === null);
  check('T4 a throw out of turn does nothing', other.throwDart(thAt(other, 'T20')) === false && other.phase === 'throw' && !other.flight);
  check('T4 localSeat: host 0, guest 1', w.host.localSeat() === 0 && w.guest.localSeat() === 1);
  check('T4 a seat that does not exist and nonsense seats: false', mine.canThrow(2) === false && mine.canThrow(-1) === false && mine.canThrow(NaN) === false && mine.canThrow('0') === false);
  // A forged throw for the wrong seat / count / epoch reaches the host: refused, with the state.
  const host = w.host;
  const gThrow = thAt(w.guest, 'T20');
  const forge = (over) => ({ t: 'throw', e: host.epoch, c: host.era, n: host.match.count, ...gThrow, ...over });
  const attempts = [
    ['a throw while it is the host\'s turn', turn === 0 ? {} : null],
    ['a throw with the wrong count', { n: host.match.count + 1 }],
    ['a throw from an old match', { e: host.epoch - 1 }],
    ['a throw on an old board', { c: host.era + 1 }],
    ['a throw with nonsense numbers', { x: 'a' }],
    ['a throw with NaN', { dur: NaN }],
    ['a throw with no seed', { seed: undefined }],
  ];
  for (const [name, over] of attempts) {
    if (over === null) continue;
    const before = w.sent.length;
    host.onMessage(forge(over));
    const sent = w.sent.slice(before).filter((s) => s.from === 'host' && s.msg.t === 'state').length;
    check(`T4 host refuses ${name}, and answers with a state`, host.flight === null && host.phase === 'throw' && sent === 1);
  }
  host.onMessage({ t: 'throw', e: host.epoch, c: host.era, n: 0, x: 'a' });
  check('T4 host survives garbage', host.phase === 'throw' && !host.flight);
}
{
  // Bad numbers: refused or clamped, never flown as they are.
  const w = makeWorld({ mode: 'solo', seed: 2, players: 1 });
  const tb = w.host;
  const g = tb.geo;
  const good = thAt(tb, 'T20');
  const bad = [{ x: NaN }, { y: Infinity }, { x0: undefined }, { y0: 'a' }, { dur: NaN }, { seed: NaN }, { seed: Infinity }, { set: NaN }, { set: undefined }];
  check('T4 a throw with a NaN, an infinity, a string or a missing number is refused', bad.every((o) => tb.throwDart({ ...good, ...o }) === false) && tb.flight === null && tb.throwDart(null) === false && tb.throwDart(5) === false && tb.throwDart({}) === false && tb.phase === 'throw');
  check('T4 a landing far outside the wall is clamped into it', tb.throwDart({ ...good, x: -1e6, y: 1e9 }) === true && tb.flight.x === g.wall.x0 && tb.flight.y === g.wall.y1);
  w.advance(1500);
  check('T4 ...and lands in the wall, scores a miss', tb.last.hit.ring === 'miss' && tb.darts[0].off === true && tb.darts[0].x === g.wall.x0 && tb.darts[0].y === g.wall.y1);
  check('T4 absurdly long flights are clamped to twice the tuning\'s, short ones to half', (() => {
    tb.throwDart({ ...good, dur: 1e9 });
    const long = tb.flight.dur;
    w.advance(5000);
    tb.throwDart({ ...good, dur: 1 });
    const short = tb.flight.dur;
    w.advance(5000);
    tb.throwDart({ ...good, dur: -50 });
    const neg = tb.flight.dur;
    return long === 2 * TUNE.flightMs && short === 0.5 * TUNE.flightMs && neg === 0.5 * TUNE.flightMs;
  })());
  w.advance(5000);
  check('T4 set and seed are made whole: a set of 7 is 2, -3 is 0, 1.4 is 1; a seed of -5 is 0, 3.7 is 3', (() => {
    const set = (s) => {
      tb.throwDart({ ...good, set: s });
      const v = tb.flight.set;
      w.advance(5000);
      return v;
    };
    const seed = (s) => {
      tb.throwDart({ ...good, seed: s });
      const v = tb.flight.seed;
      w.advance(5000);
      return v;
    };
    return set(7) === 2 && set(-3) === 0 && set(1.4) === 1 && seed(-5) === 0 && seed(3.7) === 3;
  })());
  // The same on the wire: the host clamps a guest's absurd numbers and still flies the dart.
  const w2 = makeWorld({ seed: 9 });
  w2.run(60000, null, () => w2.host.canThrow() || w2.guest.canThrow());
  const guestTurn = w2.host.match.turn === 1;
  if (!guestTurn) {
    throwAt(w2.host, 'T20');
    w2.run(60000, null, () => w2.guest.canThrow());
  }
  const gm = w2.guest.geo;
  w2.host.onMessage({ t: 'throw', e: w2.host.epoch, c: w2.host.era, n: w2.host.match.count, x0: 1e9, y0: -1e9, x: 1e9, y: -1e9, dur: 1e9, seed: -9, set: 99 });
  const f = w2.host.flight;
  check('T4 a guest\'s absurd throw message is clamped by the host (wall, duration, set, seed) and flown', !!f && f.x === gm.wall.x1 && f.y === gm.wall.y0 && f.dur === 2 * TUNE.flightMs && f.set === 2 && f.seed === 0 && f.seat === 1 && f.x0 === gm.W && f.y0 === 0);
}
{
  // The host's seam target comes up while the guest's dart is on its way: refused, put right.
  const w = makeWorld({ seed: 9, latGH: 300 });
  w.run(60000, () => {
    if (w.host.canThrow() && !w.host.flight) throwAt(w.host, 'T20');
  }, () => w.guest.canThrow());
  w.advance(100);
  check('T4 (setup) the guest\'s turn', w.guest.canThrow() && w.guest.match.turn === 1);
  const count = w.host.match.count;
  check('T4 the guest\'s dart is in the air at once and it may not throw another', throwAt(w.guest, 'T20') && w.guest.phase === 'fly' && w.guest.canThrow() === false && w.guest.flight !== null);
  w.host.setCalib(true);
  w.advance(500);
  check('T4 a throw that arrives under calibration is refused and the guest\'s dart goes back to its hand', w.host.flight === null && w.host.phase === 'throw' && w.guest.flight === null && w.guest.phase === 'throw' && w.guest.match.count === count && w.host.match.count === count && w.guest.darts.length === w.host.darts.length);
  check('T4 nobody may throw while the target shows', !w.host.canThrow(0) && !w.guest.canThrow() && w.guest.calibOn);
  w.host.setCalib(false);
  w.advance(200);
  check('T4 and may again afterwards', w.guest.canThrow() && !w.guest.calibOn);
  throwAt(w.guest, 'T19');
  until(w, () => converged(w) && w.host.match.count === count + 1);
  check('T4 the guest\'s second try counts, the same on both', w.host.match.count === count + 1 && converged(w), `${w.host.match.count}`);
  // A guest that cannot see the host may not throw, and says so.
  const w2 = makeWorld({ seed: 9 });
  w2.advance(200);
  const g2 = w2.guest;
  w2.run(60000, () => {
    if (w2.host.canThrow() && !w2.host.flight) throwAt(w2.host, 'T20');
  }, () => g2.canThrow());
  w2.guestSeesHost = false;
  const n0 = evs(w2, 'guest', 'notice').length;
  check('T4 a guest whose host is away may not throw, and says so', g2.canThrow() === false && throwAt(g2, 'T20') === false && evs(w2, 'guest', 'notice').length === n0 + 1);
}
{
  // A throw the board has changed under: refused by the era, and put right.
  const w = makeWorld({ seed: 9, latGH: 300 });
  w.run(60000, () => {
    if (w.host.canThrow() && !w.host.flight) throwAt(w.host, 'T20');
  }, () => w.guest.canThrow());
  w.advance(100);
  const count = w.host.match.count;
  throwAt(w.guest, 'T20');
  w.host.requestCfg({ ...CFG, H: 1100 }, TUNE); // idle: the host takes it at once
  w.advance(60);
  check('T4 (setup) the host changed the board while the dart was on its way', w.host.cfg.H === 1100);
  w.advance(800);
  check('T4 a throw made on the old board is refused and the guest is put right', w.host.match.count === count && w.guest.match.count === count && w.guest.cfg.H === 1100 && w.guest.flight === null && w.host.flight === null && converged(w), `${w.guest.cfg.H} ${w.guest.phase}`);
  check('T4 the guest may throw again', w.guest.canThrow());
}
{
  // canThrow is false in every state it should be.
  const w = makeWorld({ seed: 4, game: 'countup', opts: { rounds: 1 } });
  w.advance(200);
  const tb = turnTb(w);
  const idle = tb.canThrow();
  const other = tb === w.host ? w.guest : w.host;
  const states = [];
  states.push(['idle, on turn', idle === true]);
  states.push(['the other device', other.canThrow() === false]);
  throwAt(tb, 'T20');
  states.push(['while a dart flies', tb.canThrow() === false && tb.phase === 'fly']);
  until(w, () => w.host.match.count === 1);
  states.push(['between darts of a visit, the same device', turnTb(w).canThrow() === true || tb.canThrow() === true]);
  w.host.setCalib(true);
  w.advance(100);
  states.push(['with the seam target up (both devices)', !w.host.canThrow(0) && !w.guest.canThrow(1) && !w.host.canThrow(1)]);
  w.host.setCalib(false);
  w.advance(100);
  playLabels(w, ['T20', 'T20']);
  states.push(['in the pull', w.host.phase === 'pull' && !w.host.canThrow(0) && !w.host.canThrow(1) && !w.guest.canThrow(1) && !w.guest.canThrow(0)]);
  w.advance(PULL_LEAD_MS + PULL_MS - 50);
  states.push(['with the table turning', w.host.phase === 'pull' || w.host.phase === 'spin' ? !w.host.canThrow(0) && !w.host.canThrow(1) && w.host.turnPending : false]);
  w.run(10000, null, () => w.host.phase === 'throw' && w.guest.phase === 'throw');
  states.push(['the next thrower may', turnTb(w).canThrow()]);
  playLabels(w, ['T20', 'T20', 'T20']);
  w.advance(1000);
  states.push(['after the match', w.host.phase === 'over' && w.host.match.over && !w.host.canThrow(0) && !w.host.canThrow(1) && !w.guest.canThrow(0) && !w.guest.canThrow(1)]);
  for (const [name, ok] of states) check(`T4 canThrow: ${name}`, ok);
  // A guest with a state held for its dart may not throw.
  const w2 = makeWorld({ seed: 9 });
  w2.run(60000, () => {
    if (w2.host.canThrow() && !w2.host.flight) throwAt(w2.host, 'T20');
  }, () => w2.guest.canThrow());
  w2.guestSeesHost = true;
  const g2 = w2.guest;
  throwAt(g2, 'T20');
  check('T4 canThrow: a guest\'s own dart has landed but the host\'s state has not come (phase fly)', (w2.advance(TUNE.flightMs + 30), g2.flight === null && g2.phase === 'fly' && g2.canThrow() === false && g2.darts.length === 1));
}

// ---------------------------------------------------------------------------
// T5: a lost state is recovered by sync

{
  const w = makeWorld({ seed: 12 });
  w.advance(100);
  const tb = turnTb(w);
  throwAt(tb, 'T20');
  w.advance(30);
  w.mute.toGuest = true; // everything the host says from now on is lost
  const syncs = () => w.sent.filter((s) => s.from === 'guest' && s.msg.t === 'sync').length;
  const s0 = syncs();
  until(w, () => w.host.match.count === 1);
  w.advance(900);
  check('T5 the host has the result; the guest has landed its dart and waits', w.host.match.count === 1 && w.guest.match.count === 0 && w.guest.phase === 'fly' && w.guest.flight === null && w.guest.darts.length === 1);
  w.advance(900);
  check('T5 the guest asks (sync) once 1500 ms have passed', syncs() === s0 + 1, `${syncs() - s0}`);
  w.mute.toGuest = false;
  w.advance(1100);
  const asked = syncs() - s0;
  check('T5 ...and keeps asking about every second', asked >= 2 && asked <= 6, `${asked}`);
  until(w, () => w.guest.phase !== 'fly', 4000);
  check('T5 the answer puts the guest right: result, same match, same darts', w.guest.phase === 'throw' && sameMatch(w) && sameDarts(w) && evs(w, 'guest', 'result').length === 1);
  w.advance(3000);
  check('T5 and it stays right, with no event twice', converged(w) && evs(w, 'guest', 'result').length === 1 && evs(w, 'guest', 'land').length === 1);
}
{
  // The visit's end lost: the guest waits after its pull, asks, and is put right with one turn.
  const w = makeWorld({ seed: 13 });
  w.advance(100);
  const first = w.host.match.turn;
  const i0 = playLabels(w, ['T20', 'T19']);
  w.mute.toGuest = true;
  const ok = (() => {
    const tb = turnTb(w);
    let done = false;
    w.run(30000, () => {
      if (!done && turnTb(w).canThrow()) done = throwAt(turnTb(w), 'T18');
    }, () => done);
    return done;
  })();
  until(w, () => w.host.match.count === 3);
  w.advance(5000);
  check('T5 (setup) the host ended the visit and has handed over; the guest heard nothing', i0 && ok && w.host.phase === 'throw' && w.host.facing === 1 - first && w.guest.match.count < 3);
  w.mute.toGuest = false;
  until(w, () => converged(w), 20000);
  check('T5 the sync answer brings the guest level, its table facing the new thrower', converged(w) && w.guest.facing === 1 - first && w.guest.lane.angle === (1 - first === 1 ? Math.PI : 0) && w.guest.darts.length === 0);
  check('T5 and it raised the missed result once, and the hand-over\'s turn once', evs(w, 'guest', 'result').length >= 1 && evs(w, 'guest', 'turn').length <= 2 && evs(w, 'guest', 'result').filter((e) => e[1].n === 3).length === 1, J(types(w, 'guest', ['result', 'turn'])));
}
{
  // A guest's own dart whose answer was lost, and one the host never heard.
  const w = makeWorld({ seed: 12 });
  w.run(90000, () => {
    if (w.host.canThrow() && !w.host.flight) throwAt(w.host, 'T20');
  }, () => w.guest.canThrow());
  w.advance(100);
  w.mute.toGuest = true;
  const n0 = w.host.match.count;
  throwAt(w.guest, 'T19');
  until(w, () => w.host.match.count === n0 + 1);
  w.advance(3000);
  w.mute.toGuest = false;
  until(w, () => converged(w) && w.guest.phase !== 'fly', 30000);
  check('T5 a guest\'s own dart whose answer was lost is still scored once, the same on both', w.host.match.count === n0 + 1 && w.guest.match.count === n0 + 1 && converged(w));
  const w2 = makeWorld({ seed: 12 });
  w2.run(90000, () => {
    if (w2.host.canThrow() && !w2.host.flight) throwAt(w2.host, 'T20');
  }, () => w2.guest.canThrow());
  w2.advance(100);
  w2.mute.toHost = true;
  const m0 = w2.host.match.count;
  throwAt(w2.guest, 'T19');
  w2.advance(4000);
  check('T5 a throw the host never heard: the guest waits, asks, is sent its hand back (nothing counted)', w2.guest.phase === 'fly' || w2.guest.phase === 'throw');
  w2.mute.toHost = false;
  w2.advance(100);
  w2.guest.resync();
  w2.advance(600);
  check('T5 ...and may throw again, same match on both', w2.host.match.count === m0 && w2.guest.match.count === m0 && w2.guest.canThrow() && converged(w2), `${w2.guest.phase} ${w2.host.match.count}`);
}

// ---------------------------------------------------------------------------
// T6: a guest that arrives mid-flight, mid-pull or mid-spin lands in step

{
  const w = makeWorld({ seed: 14 });
  w.advance(100);
  const tb = turnTb(w);
  throwAt(tb, 'T20');
  w.advance(200); // 200 ms into a 520 ms flight
  const hostFlight = w.host.flight;
  check('T6 (setup) a dart is in the air', !!w.host.flight || !!w.guest.flight);
  const g = w.newGuest();
  g.onPeer('joined');
  w.host.onPeer('joined');
  w.advance(100);
  check('T6 a guest that joins mid-flight sees the rest of it: phase fly, the host\'s dart in the air, same landing point', g.phase === 'fly' && g.flight && g.flight.seed === 1 && Math.abs(g.flight.t0 + g.flight.dur - (w.host.flight ? w.host.flight.t0 + w.host.flight.dur : g.flight.t0 + g.flight.dur)) < 100 && evs(w, 'guest', 'throw').length >= 1 && evs(w, 'guest', 'throw')[0][1].local === false, `${g.phase} ${g.flight && J(g.flight)}`);
  w.advance(1500);
  check('T6 it lands it, scores it through the host\'s state, once, and ends level', g.phase === 'throw' && evs(w, 'guest', 'land').length === 1 && evs(w, 'guest', 'result').length === 1 && converged(w) && sameDarts(w), `${g.phase} ${evs(w, 'guest', 'result').length}`);
  void hostFlight;
}
{
  const w = makeWorld({ seed: 15 });
  w.advance(100);
  const first = w.host.match.turn;
  playLabels(w, ['T20', 'T19', 'T18']);
  w.advance(300);
  check('T6 (setup) mid-pull on the host', w.host.phase === 'pull' && w.host.pull !== null && w.host.darts.length === 3);
  const tr = evs(w, 'host', 'result')[2][2];
  const g = w.newGuest();
  g.onPeer('joined');
  w.host.onPeer('joined');
  w.advance(150);
  check('T6 the joined guest takes the pull and the darts, with a t0 that matches the host\'s', g.phase === 'pull' && g.pull && g.darts.length === 3 && Math.abs(g.pull.t0 - w.host.pull.t0) < 100 && g.pull.dur === PULL_MS, `${g.phase} ${g.pull && g.pull.t0} vs ${w.host.pull.t0}`);
  check('T6 it raised result, pull and spin once each (the call it comes in on is still on)', evs(w, 'guest', 'result').length === 1 && evs(w, 'guest', 'pull').length === 1 && evs(w, 'guest', 'spin').length === 1, J(types(w, 'guest', ['result', 'pull', 'spin'])));
  w.advance(200); // the guest's own sync is answered too: a second state
  check('T6 states that repeat raise nothing twice', evs(w, 'guest', 'result').length === 1 && evs(w, 'guest', 'pull').length === 1 && evs(w, 'guest', 'spin').length === 1);
  w.run(8000, null, () => w.host.phase === 'throw' && g.phase === 'throw');
  w.advance(200);
  check('T6 and it ends level: both face the new thrower, same darts (none), one pulled, one turn', converged(w) && g.facing === 1 - first && g.lane.angle === w.host.lane.angle && evs(w, 'guest', 'pulled').length === 1 && evs(w, 'guest', 'turn').length === 1 && !g.spinning, `${g.phase} ${g.facing} ${J(types(w, 'guest', ['pulled', 'turn']))}`);
  void tr;
}
{
  // Mid-spin: the guest turns with the table.
  const w = makeWorld({ seed: 16 });
  w.advance(100);
  playLabels(w, ['T20', 'T19', 'T18']);
  w.run(5000, null, () => w.host.spinning);
  w.advance(150);
  check('T6 (setup) the host is turning', w.host.spinning && w.host.phase !== 'throw');
  const g = w.newGuest();
  g.onPeer('joined');
  w.host.onPeer('joined');
  w.advance(80);
  check('T6 a guest joining mid-spin turns with the table', g.turnPending && g.spinning && evs(w, 'guest', 'spin').length === 1, `${g.phase} ${g.spinning}`);
  w.run(5000, null, () => w.host.phase === 'throw' && g.phase === 'throw');
  w.advance(200);
  check('T6 and it ends level: both in the throw phase, both face the thrower', converged(w) && g.facing === w.host.match.turn && g.lane.angle === w.host.lane.angle && !g.spinning && evs(w, 'guest', 'turn').length === 1);
}
{
  // A guest's tab hidden for a long while: it is level again when it comes back.
  const w = makeWorld({ seed: 17 });
  const play = autoplay(w, mulberry32(5), 0.3, [], ['host', 'guest']);
  w.run(60000, play, () => w.host.match.count >= 4);
  w.skipGuest = true;
  w.advance(9000);
  w.skipGuest = false;
  w.advance(4000);
  check('T6 a guest that was not ticked for nine seconds is level when it ticks again', w.guest.phase === w.host.phase && sameMatch(w) && w.guest.pull === null, `${w.guest.phase} ${w.host.phase}`);
}

// ---------------------------------------------------------------------------
// T7: again, from either side, with a new game and options

function finishMatch(w, seed, p = 0.3) {
  const r = mulberry32(seed);
  const play = autoplay(w, r, p, []);
  return w.run(3000000, play, () => bothOver(w));
}
{
  const w = makeWorld({ seed: 21, game: 'x01', opts: { start: 301, out: 'straight', legs: 1 } });
  check('T7 (setup) a match played out', finishMatch(w, 3));
  w.advance(3000);
  const first = w.host.match.first;
  const e0 = w.host.epoch;
  const resultsBefore = evs(w, 'host', 'result').length;
  w.host.again();
  w.advance(100);
  check('T7 host again: epoch + 1 on both, a new match, the other seat first', w.host.epoch === e0 + 1 && w.guest.epoch === e0 + 1 && w.host.match.count === 0 && w.guest.match.count === 0 && w.host.match.first === 1 - first && w.guest.match.first === 1 - first);
  check('T7 a new match: no darts, no result, no flight, no pull; restart raised on both; the game is as it was', w.host.darts.length === 0 && w.guest.darts.length === 0 && w.host.last === null && w.guest.last === null && w.host.pull === null && evs(w, 'host', 'restart').length === 1 && evs(w, 'guest', 'restart').length === 1 && w.host.match.game === 'x01' && w.host.match.opts.start === 301 && w.guest.match.opts.start === 301);
  check('T7 the table faces the first thrower (spinning to get there if it must)', first === 0 ? w.host.phase === 'spin' && w.guest.phase === 'spin' : w.host.phase === 'throw' && w.guest.phase === 'throw');
  w.advance(SPIN_MS + 400);
  check('T7 and then it is the first thrower\'s turn', w.host.phase === 'throw' && w.guest.phase === 'throw' && w.host.facing === 1 - first && w.guest.facing === 1 - first && w.host.match.turn === 1 - first && converged(w));
  check('T7 the grammar holds across the restart, on both', GRAMMAR.test(grammar(w, 'host')) && GRAMMAR.test(grammar(w, 'guest')), grammar(w, 'host').slice(-12));
  check('T7 an old match\'s results were not repeated', evs(w, 'host', 'result').length === resultsBefore && evs(w, 'guest', 'result').length === resultsBefore);
  // Again from the guest: it only asks.
  check('T7 (setup) a second match played out', finishMatch(w, 4));
  w.advance(3000);
  const e1 = w.host.epoch;
  w.guest.again({ game: 'cricket', opts: { points: false } });
  check('T7 a guest\'s again changes nothing by itself', w.guest.epoch === e1 && w.guest.phase === 'over' && w.guest.match.game === 'x01');
  w.advance(200);
  check('T7 ...the host does it, with the new game and options, and the guest follows', w.host.epoch === e1 + 1 && w.guest.epoch === e1 + 1 && w.guest.match.game === 'cricket' && w.guest.match.opts.points === false && w.host.match.game === 'cricket' && w.host.match.opts.points === false && w.guest.match.count === 0 && w.guest.phase !== 'over');
  w.advance(1500);
  check('T7 ...and they end level', converged(w));
  const e2 = w.host.epoch;
  w.guest.again({ game: 'x01', opts: { start: 701, out: 'straight', legs: 3 } }); // asked mid-match: the host starts yet another
  w.advance(200);
  check('T7 another again mid-match starts yet another, with its options', w.host.epoch === e2 + 1 && w.guest.epoch === e2 + 1 && w.host.match.game === 'x01' && w.host.match.opts.start === 701 && w.guest.match.opts.legs === 3);
  // A stale `again` (an old epoch) is ignored.
  const e3 = w.host.epoch;
  w.host.onMessage({ t: 'again', e: e3 - 1, game: 'clock' });
  check('T7 a stale again is ignored', w.host.epoch === e3 && w.host.match.game === 'x01');
  w.advance(1500);
  w.host.again({ game: 'clock', opts: {} });
  w.advance(1500);
  check('T7 host again({ game }) changes it on both', w.host.match.game === 'clock' && w.guest.match.game === 'clock' && converged(w));
  w.host.again();
  w.advance(1500);
  check('T7 again() keeps the game as it was', w.host.match.game === 'clock' && w.guest.match.game === 'clock');
  w.host.again({ game: 'nonsense', opts: 5 });
  w.advance(1500);
  check('T7 nonsense game and options are dropped (the game stays)', w.host.match.game === 'clock' && w.guest.match.game === 'clock');
  w.host.again({ game: 'x01', opts: { start: 9999, out: 'sideways', legs: 'many', extra: true } });
  w.advance(1500);
  check('T7 options are sanitised by the rules', w.host.match.game === 'x01' && w.host.match.opts.start === 501 && w.host.match.opts.out === 'straight' && w.host.match.opts.legs === 1 && !('extra' in w.host.match.opts) && J(w.host.match.opts) === J(w.guest.match.opts), J(w.host.match.opts));
  w.guest.onMessage({ t: 'noise' });
  check('T7 the two end level after all of that', converged(w), `${w.host.phase} ${w.guest.phase}`);
}
{
  // The seat that threw second begins; the first match's first seat is the host's draw.
  const w = makeWorld({ seed: 22 });
  const f0 = w.host.match.first;
  w.advance(100);
  w.host.again();
  w.advance(1500);
  const f1 = w.host.match.first;
  w.host.again();
  w.advance(1500);
  check('T7 the starting seat alternates match to match', f1 === 1 - f0 && w.host.match.first === f0 && w.guest.match.first === f0);
  check('T7 a new match that starts with the seat the table already faces does not spin', (() => {
    const w2 = makeWorld({ seed: 23 });
    w2.advance(100);
    const before = evs(w2, 'host', 'spin').length;
    // Table faces `first`; again makes the other seat first: a spin. Again once more: back to the first: a spin.
    w2.host.again();
    return evs(w2, 'host', 'spin').length === before + 1;
  })());
  // A leg that begins with the seat the table already faces does not spin.
  const w3 = makeWorld({ mode: 'solo', seed: 5, players: 2, turns: true, game: 'x01', opts: { start: 301, out: 'straight', legs: 3 } });
  const r = mulberry32(1);
  const fails = [];
  const play = autoplay(w3, r, 0.4, fails, ['host']);
  w3.run(3000000, play, () => evs(w3, 'host', 'result').some((x) => x[1].legEnd && !x[1].matchEnd));
  w3.advance(4000);
  const le = evs(w3, 'host', 'result').find((x) => x[1].legEnd && !x[1].matchEnd);
  const spunAtLeg = evs(w3, 'host', 'spin').filter((e) => e[2] === le[2]).length;
  check('T7 a leg that ends the visit: the table turns exactly when the next seat differs from the one it faces', !!le && spunAtLeg === (le[1].turn !== le[1].seat ? 1 : 0) && w3.host.facing === le[1].turn && fails.length === 0 && w3.host.phase === 'throw', J([le && le[1].turn, le && le[1].seat, spunAtLeg]));
}
{
  // One player: again starts with seat 0 and never spins.
  const w = makeWorld({ mode: 'solo', seed: 24, players: 1, game: 'countup', opts: { rounds: 2 } });
  const r = mulberry32(8);
  w.run(300000, autoplay(w, r, 0.4, []), () => w.host.phase === 'over');
  w.host.again();
  w.advance(100);
  check('T7 one player: again, seat 0 again, no spin, epoch 1', w.host.match.turn === 0 && w.host.match.first === 0 && w.host.epoch === 1 && w.host.phase === 'throw' && evs(w, 'host', 'spin').length === 0 && w.host.canThrow());
}

// ---------------------------------------------------------------------------
// T8: house darts and the aim message

{
  const w = makeWorld({ seed: 41 });
  w.advance(100);
  check('T8 sets start at 1 and 1', J(w.host.sets) === '[1,1]' && J(w.guest.sets) === '[1,1]');
  check('T8 the host sets its darts; the guest hears it', w.host.setDarts(2) === true && (w.advance(100), w.guest.sets[0] === 2) && evs(w, 'host', 'set').length === 1 && evs(w, 'guest', 'set').length === 1 && J(evs(w, 'guest', 'set')[0][1]) === J({ seat: 0, set: 2 }));
  check('T8 the guest sets its darts; the host hears it', w.guest.setDarts(0) === true && w.guest.sets[1] === 0 && (w.advance(100), w.host.sets[1] === 0) && evs(w, 'host', 'set').some((e) => e[1].seat === 1 && e[1].set === 0));
  check('T8 a device sets only its own seat', w.host.setDarts(2, 1) === false && w.guest.setDarts(2, 0) === false && w.host.sets[1] === 0);
  check('T8 only whole sets 0..2 are taken', w.host.setDarts(3) === false && w.host.setDarts(-1) === false && w.host.setDarts(1.5) === false && w.host.setDarts(NaN) === false && w.host.setDarts('1') === false && w.host.sets[0] === 2);
  w.lat.toGuest = 300;
  w.host.sync();
  w.guest.setDarts(2);
  w.advance(600);
  check('T8 a set chosen while a host state is on its way survives it', w.guest.sets[1] === 2 && w.host.sets[1] === 2);
  check('T8 sets are kept by a new match', (finishMatch(w, 1), w.advance(2000), w.host.again(), w.advance(800), J(w.host.sets) === '[2,2]' && J(w.guest.sets) === '[2,2]'), J(w.host.sets));
  // A dart carries its set, and the set is the thrower's.
  const w2 = makeWorld({ seed: 42 });
  w2.advance(100);
  const tb = turnTb(w2);
  tb.setDarts(0);
  throwAt(tb, 'T20');
  until(w2, () => w2.host.match.count === 1 && w2.guest.phase === 'throw');
  check('T8 a dart carries the set it was thrown with, on both', w2.host.darts[0].set === 0 && w2.guest.darts[0].set === 0 && tb.flight === null);
  const w3 = makeWorld({ mode: 'solo', seed: 43, players: 2, turns: false, botSeat: 1 });
  check('T8 solo: either seat\'s darts may be chosen, only 0..2', w3.host.setDarts(2, 0) && w3.host.setDarts(0, 1) && J(w3.host.sets) === '[2,0]' && w3.host.setDarts(1, 2) === false && w3.sent.length === 0);
  const w4 = makeWorld({ mode: 'solo', seed: 44, players: 1 });
  check('T8 one player has no seat 1', w4.host.setDarts(2, 1) === false && w4.host.setDarts(2) === true);
}
{
  // The aim message.
  const w = makeWorld({ seed: 45 });
  w.advance(100);
  const aims = () => w.sent.filter((s) => s.msg.t === 'aim');
  const a0 = aims().length;
  w.guest.aim(300, 400);
  w.guest.aim(301, 401); // inside 40 ms: dropped
  w.advance(10);
  w.guest.aim(302, 402);
  check('T8 aim sends at most one message every 40 ms', aims().length - a0 === 1, `${aims().length - a0}`);
  w.advance(60);
  w.guest.aim(310, 410);
  check('T8 ...and the next one after 40 ms goes', aims().length - a0 === 2);
  check('T8 the aim message is { t, x, y }', J(aims()[a0].msg) === J({ t: 'aim', x: 300, y: 400 }), J(aims()[a0].msg));
  w.advance(50);
  check('T8 the other device keeps the ring', w.host.remoteAim !== null && w.host.remoteAim.x === 310 && w.host.remoteAim.y === 410);
  w.guest.aim(null, null);
  w.guest.aim(null, null);
  check('T8 the end of the hold is always sent (x null), as often as asked', aims().length - a0 === 4 && aims()[aims().length - 1].msg.x === null);
  w.advance(100);
  check('T8 a null aim clears the ring', w.host.remoteAim === null);
  w.guest.aim(320, 420);
  w.advance(60);
  check('T8 (ring set again)', w.host.remoteAim && w.host.remoteAim.x === 320);
  w.advance(300);
  check('T8 the ring stays while the other device is heard within 400 ms', w.host.remoteAim !== null);
  w.advance(200);
  check('T8 and goes after 400 ms of nothing', w.host.remoteAim === null);
  w.guest.aim(330, 430);
  w.advance(60);
  w.host.onMessage({ t: 'aim', x: NaN, y: 5 });
  w.host.onMessage({ t: 'aim', x: 'a', y: 5 });
  w.host.onMessage({ t: 'aim', x: 1, y: Infinity });
  check('T8 aim values that are not finite are ignored (the ring stays)', w.host.remoteAim !== null && w.host.remoteAim.x === 330);
  w.guest.aim(NaN, 5);
  check('T8 a non-finite aim from this device counts as the end of the hold', aims()[aims().length - 1].msg.x === null);
  // A throw clears the other device's ring.
  w.advance(100);
  const tb = turnTb(w);
  const watcher2 = tb === w.host ? w.guest : w.host;
  tb.aim(300, 300);
  w.advance(60);
  check('T8 (the watcher sees the thrower\'s ring)', watcher2.remoteAim !== null);
  throwAt(tb, 'T20');
  w.advance(60);
  check('T8 a throw arriving clears the ring on the receiver', watcher2.remoteAim === null && tb.remoteAim === null);
  // Never sent on one iPad.
  const w2 = makeWorld({ mode: 'solo', seed: 46, players: 2, turns: true });
  w2.host.aim(300, 300);
  w2.host.aim(null, null);
  check('T8 aim is never sent in solo', w2.sent.length === 0 && w2.host.remoteAim === null);
}

// ---------------------------------------------------------------------------
// T9: a new board or tuning waits for a visit's end

{
  const w = makeWorld({ seed: 31 });
  w.advance(100);
  const tb = turnTb(w);
  throwAt(tb, 'T20');
  w.advance(100);
  const newCfg = { ...CFG, H: 1100 };
  w.host.requestCfg(newCfg, { ...TUNE, look: 2 });
  let early = 0;
  const cfgEvents = () => evs(w, 'host', 'cfg').length;
  w.run(20000, () => {
    if (w.host.phase === 'fly') early += cfgEvents();
  }, () => w.host.phase === 'throw' && cfgEvents() > 0);
  check('T9 a board change asked for mid-flight waits through the flight', early === 0 && cfgEvents() === 1);
  w.advance(500);
  check('T9 then it is applied once, on both devices, with the tuning', w.host.cfg.H === 1100 && w.guest.cfg.H === 1100 && w.host.tuning.look === 2 && w.guest.tuning.look === 2 && cfgEvents() === 1 && evs(w, 'guest', 'cfg').length === 1);
  check('T9 both have the new geometry and the era moved by one on both', w.host.geo.H === 1100 && w.guest.geo.H === 1100 && J(w.host.geo) === J(w.guest.geo) && w.host.era === w.guest.era && w.host.era === 1);
  check('T9 the dart already in the board stays in its place on the board on both', J(w.host.darts) === J(w.guest.darts) && Math.abs(w.host.darts[0].x - w.host.geo.bx) < w.host.geo.Rd && converged(w));
  w.host.requestCfg(newCfg, { ...TUNE, look: 2 });
  w.advance(500);
  check('T9 asking for what is already there changes nothing', evs(w, 'host', 'cfg').length === 1 && w.host.era === 1);
  w.guest.requestCfg({ ...CFG, H: 900 }, TUNE);
  w.advance(300);
  check('T9 a guest\'s requestCfg is ignored', w.guest.cfg.H === 1100 && w.host.cfg.H === 1100);
  // A throw after the change is on the new era and counts.
  w.run(20000, null, () => turnTb(w).canThrow());
  throwAt(turnTb(w), 'T20');
  until(w, () => w.host.match.count === 2 && w.guest.match.count === 2);
  w.advance(200);
  check('T9 a throw after the change counts on both', w.host.match.count === 2 && w.guest.match.count === 2 && converged(w), `${w.host.match.count} ${w.guest.match.count} ${w.host.phase} ${w.guest.phase}`);
  // After a match the board may change in 'over' too.
  const w2 = makeWorld({ seed: 32, game: 'countup', opts: { rounds: 1 } });
  finishMatch(w2, 8);
  w2.advance(2000);
  w2.host.requestCfg({ ...CFG, H: 1000 }, TUNE);
  w2.advance(500);
  check('T9 a board change is taken in the over phase', w2.host.phase === 'over' && w2.host.cfg.H === 1000 && w2.guest.cfg.H === 1000 && converged(w2));
  const scale = w2.host.lane.scale;
  w2.guest.setView(500, 700);
  check('T9 setView changes this device\'s screen only', w2.guest.lane.scale === 500 / 820 && w2.host.lane.scale === scale);
}
{
  // A change that waits through a whole visit (the pull and the spin) and a lookless tuning.
  const w = makeWorld({ seed: 33 });
  w.advance(100);
  playLabels(w, ['T20', 'T20', 'T20']);
  w.host.requestCfg(null, { ...TUNE, look: 1 });
  const before = evs(w, 'host', 'cfg').length;
  let early = 0;
  w.run(20000, () => {
    if (w.host.phase === 'pull' || w.host.phase === 'spin') early += evs(w, 'host', 'cfg').length - before;
  }, () => w.host.phase === 'throw');
  w.advance(500);
  check('T9 a tuning change waits for the pull and the spin, then is applied once on both', early === 0 && evs(w, 'host', 'cfg').length === before + 1 && w.guest.tuning.look === 1 && w.host.tuning.look === 1 && converged(w), `${early} ${evs(w, 'host', 'cfg').length - before} ${w.guest.tuning.look} ${w.host.phase} ${w.guest.phase} ${w.host.era} ${w.guest.era}`);
  const w2 = makeWorld({ seed: 34 });
  w2.advance(100);
  w2.host.requestCfg(null, { ...TUNE, look: 2 });
  w2.advance(300);
  check('T9 a tuning change with no new world keeps the world', w2.host.cfg.H === CFG.H && w2.host.tuning.look === 2 && w2.guest.tuning.look === 2);
}

// ---------------------------------------------------------------------------
// T10: one device: one player, pass and play, against the computer

{
  const w = makeWorld({ mode: 'solo', seed: 51, players: 1, game: 'x01', opts: { start: 301, out: 'straight', legs: 1 } });
  const tb = w.host;
  const r = mulberry32(99);
  const fails = [];
  const play = autoplay(w, r, 0.3, fails, ['host']);
  const ended = w.run(3000000, () => {
    play();
    if (tb.match.turn !== 0 || tb.facing !== 0 || tb.lane.angle !== 0 || tb.spinning) fails.push('turned');
  }, () => tb.phase === 'over');
  check('T10 one player: a whole 301, always seat 0, the table never turns', ended && fails.length === 0 && evs(w, 'host', 'spin').length === 0, fails.slice(0, 3).join(';'));
  check('T10 one player: still is true, players 1, no messages sent', tb.still === true && tb.players === 1 && w.sent.length === 0);
  check('T10 one player: events in order, over once, a turn after every pull', GRAMMAR.test(grammar(w, 'host')) && evs(w, 'host', 'over').length === 1 && evs(w, 'host', 'over')[0][1].winner === 0, grammar(w, 'host').slice(-20));
  check('T10 one player: after over, no throw, and the darts stay in the board', !tb.canThrow() && throwAt(tb, 'T20') === false && tb.darts.length > 0 && tb.phase === 'over');
  tb.again();
  w.advance(100);
  check('T10 one player: again starts afresh, seat 0 again, no spin', tb.phase === 'throw' && tb.match.count === 0 && tb.match.turn === 0 && tb.epoch === 1 && tb.canThrow() && evs(w, 'host', 'spin').length === 0 && tb.darts.length === 0);
  check('T10 one player: set 2 is a no, set 1 is fine', tb.setDarts(0, 1) === false && tb.setDarts(2) === true && tb.sets[0] === 2);
}
{
  // Pass and play: two players, the table turns, the seat defaults to the one on turn.
  const w = makeWorld({ mode: 'solo', seed: 52, players: 2, turns: true, game: 'countup', opts: { rounds: 4 } });
  const tb = w.host;
  const r = mulberry32(100);
  const fails = [];
  const watch = watcher(w, fails);
  const seatsSeen = new Set();
  const play = autoplay(w, r, 0.3, fails, ['host']);
  const ended = w.run(900000, () => {
    watch();
    play();
    if (tb.phase === 'throw') seatsSeen.add(tb.match.turn);
  }, () => tb.phase === 'over');
  check('T10 pass and play: a whole game, the table faces each thrower in turn', ended && fails.length === 0 && seatsSeen.size === 2, fails.slice(0, 3).join(';'));
  const spins = evs(w, 'host', 'spin').length;
  check('T10 pass and play: it turns once per visit (the visits but the last)', spins === 7, `${spins} spins`);
  check('T10 pass and play: events in order, over once', GRAMMAR.test(grammar(w, 'host')) && evs(w, 'host', 'over').length === 1, grammar(w, 'host').slice(-20));
  check('T10 pass and play: every spin was one half turn and the table ended up where the last thrower sat', tb.lane.angle === (tb.facing === 1 ? Math.PI : 0) && w.sent.length === 0);
  const firstBefore = tb.match.first;
  tb.again();
  w.advance(50);
  const want = tb.match.turn;
  check('T10 pass and play: again, the seat that threw second goes first', tb.match.first === 1 - firstBefore && tb.match.turn === tb.match.first);
  w.advance(1500);
  check('T10 pass and play: and facing them', tb.phase === 'throw' && tb.facing === want && tb.lane.angle === (want === 1 ? Math.PI : 0));
  check('T10 pass and play: seat defaults to the one on turn; the other may not; either may be named', tb.canThrow() === true && tb.canThrow(want) === true && tb.canThrow(1 - want) === false && tb.throwDart(thAt(tb, 'T20', 1, 1 - want), 1 - want) === false);
  check('T10 pass and play: either seat\'s darts may be chosen', tb.setDarts(2, 0) && tb.setDarts(0, 1) && J(tb.sets) === '[2,0]');
  check('T10 pass and play: a throw uses the seat on turn', (() => {
    throwAt(tb, 'T20');
    return tb.flight && tb.flight.seat === want;
  })());
}
{
  // Against the computer: two players, the table never turns, the runner plays seat 1.
  const w = makeWorld({ mode: 'solo', seed: 53, players: 2, turns: false, botSeat: 1, game: 'countup', opts: { rounds: 3 } });
  const tb = w.host;
  const r = mulberry32(101);
  const fails = [];
  let sawBot = false;
  const ended = w.run(900000, () => {
    if (tb.canThrow() && r() < 0.3) {
      if (tb.match.turn === 1) sawBot = true;
      if (!tb.throwDart({ ...thAt(tb, aimFor(tb, r, 0.2), 3), seed: 3 })) fails.push('throw refused');
    }
    if (tb.lane.angle !== 0 || tb.facing !== 0 || tb.spinning) fails.push('turned');
  }, () => tb.phase === 'over');
  check('T10 against the computer: a whole game, seats alternate, the table never turns', ended && sawBot && fails.length === 0 && evs(w, 'host', 'spin').length === 0, fails.slice(0, 3).join(';'));
  check('T10 against the computer: still, botSeat kept, both seats threw', tb.still === true && tb.botSeat === 1 && tb.match.thrown[0] === 9 && tb.match.thrown[1] === 9);
  check('T10 against the computer: events in order, no spin, the pull still comes', GRAMMAR.test(grammar(w, 'host')) && evs(w, 'host', 'pull').length === 5, grammar(w, 'host').slice(-20));
  tb.again();
  w.advance(100);
  check('T10 against the computer: again, the computer first, no spin', tb.phase === 'throw' && tb.match.turn === 1 && tb.facing === 0 && tb.lane.angle === 0 && evs(w, 'host', 'spin').length === 0);
  check('T10 against the computer: the seat on turn (the computer\'s) may be thrown for', tb.canThrow(1) === true && tb.canThrow(0) === false && tb.throwDart(thAt(tb, 'T20', 1, 1), 1) === true && tb.flight.seat === 1);
}

// ---------------------------------------------------------------------------
// T11: bounce-outs, misses, and what the rules do with them

{
  const geo = dartsGeometry(CFG, TUNE);
  // A point on a wire (the treble ring's outer wire, inside the 20) and a seed that bounces out.
  const onWire = { x: geo.bx, y: geo.by - geo.rings.t1 };
  let bounceSeed = -1;
  let pushedSeed = -1;
  for (let s = 0; s < 500 && (bounceSeed < 0 || pushedSeed < 0); s++) {
    const r = resolveLanding(geo, TUNE, onWire.x, onWire.y, s);
    if (r.bounce && bounceSeed < 0) bounceSeed = s;
    if (!r.bounce && pushedSeed < 0 && !r.off) pushedSeed = s;
  }
  check('T11 (setup) a point on a wire and a seed that bounces out of it, one that does not', wireDist(geo, onWire.x, onWire.y) < geo.wireW && bounceSeed >= 0 && pushedSeed >= 0, `${bounceSeed} ${pushedSeed}`);
  const w = makeWorld({ seed: 61, game: 'x01', opts: { start: 501, out: 'double', legs: 1 } });
  w.advance(100);
  const tb = turnTb(w);
  const seat = tb.match.turn;
  const left0 = w.host.match.summary(seat).left;
  throwAt(tb, onWire, bounceSeed);
  until(w, () => w.host.match.count === 1 && w.guest.phase === 'throw');
  const d = w.host.darts[0];
  const gd = w.guest.darts[0];
  check('T11 a bounce-out dart is an ordinary dart in the list on both: bounce, ring bounce, seat, set, seed, i', d.bounce === true && d.hit.ring === 'bounce' && d.off === false && d.seed === bounceSeed && d.seat === seat && d.i === 0 && J(d) === J(gd));
  check('T11 it scores nothing on both: the same left, the result has bounce for its hit and the call', w.host.match.summary(seat).left === left0 && w.guest.match.summary(seat).left === left0 && w.host.last.hit.ring === 'bounce' && w.host.last.counted === 0 && w.host.last.call && w.host.last.call.kind === 'bounce' && J(w.guest.last) === J(w.host.last));
  check('T11 the land event gave the dart, with its bounce flag', evs(w, 'guest', 'land')[0][1].dart.bounce === true && evs(w, 'host', 'land')[0][1].dart.hit.label === 'OUT');
  check('T11 and it used up a dart of the visit (the next is the second)', w.host.match.dart === 2 && w.host.match.dartsLeft === 2 && w.host.match.visit.length === 1);
  // The same point with a seed that does not bounce is pushed into a bed and scores.
  throwAt(tb, onWire, pushedSeed);
  until(w, () => w.host.match.count === 2 && w.guest.phase === 'throw');
  check('T11 the same point with another seed is pushed off the wire into a bed, and counts', w.host.darts[1].bounce === false && w.host.last.hit.score > 0 && w.host.match.summary(seat).left === left0 - w.host.last.hit.score && converged(w));
  // A miss: off the board altogether.
  throwAt(tb, { x: geo.wall.x0, y: geo.wall.y1 }, 3);
  until(w, () => w.host.match.count === 3);
  w.advance(100);
  check('T11 a dart outside the board sticks in the wall: off, a miss, nothing counted, on both', w.host.darts.length === 3 && w.host.darts[2].off === true && w.host.last.hit.ring === 'miss' && w.host.last.counted === 0 && J(w.host.darts) === J(w.guest.darts));
  const mc = w.host.match.count;
  w.advance(10);
  check('T11 the visit ended: three darts, 0 + score + 0', w.host.last.visitEnd && w.host.last.dart === 3 && mc === 3);
  // Every game scores a bounce and a miss as nothing.
  for (const [game, opts] of [['x01', {}], ['cricket', {}], ['clock', {}], ['countup', {}]]) {
    const ws = makeWorld({ mode: 'solo', seed: 62, players: 1, game, opts });
    const t = ws.host;
    const before = J(t.match.scores);
    throwAt(t, onWire, bounceSeed);
    ws.advance(900);
    throwAt(t, { x: t.geo.wall.x0, y: t.geo.wall.y1 }, 1);
    ws.advance(900);
    const scored = J(t.match.scores);
    check(`T11 ${game}: a bounce-out and a miss score nothing`, scored === before && t.match.count === 2 && t.darts.length === 2 && t.darts[0].bounce && t.darts[1].off, `${before} ${scored}`);
  }
}

// ---------------------------------------------------------------------------
// T12: look, calibration, resync, applyState, hostile messages

{
  const w = makeWorld({ seed: 71 });
  w.advance(100);
  check('T12 askLook sends a look, only from a guest, only 0..2', w.guest.askLook(2) === true && w.guest.askLook(3) === false && w.guest.askLook(-1) === false && w.guest.askLook(1.5) === false && w.guest.askLook('1') === false && w.host.askLook(1) === false);
  w.advance(100);
  const lk = evs(w, 'host', 'look');
  check('T12 the host raises look { look } once, for the valid one', lk.length === 1 && J(lk[0][1]) === '{"look":2}');
  w.host.onMessage({ t: 'look', look: 9 });
  w.host.onMessage({ t: 'look', look: 'a' });
  check('T12 an invalid look from the wire is ignored', evs(w, 'host', 'look').length === 1);
  w.host.setCalib(true);
  w.advance(100);
  check('T12 calibration shows on both and stops the throw', w.host.calibOn && w.guest.calibOn && !w.host.canThrow(0) && !w.guest.canThrow(1) && evs(w, 'guest', 'calib').length === 1 && evs(w, 'host', 'cancelInput').length === 1);
  w.guest.setCalib(false);
  check('T12 only the host sets the calibration', w.host.calibOn && w.guest.calibOn);
  w.host.setCalib(false);
  w.advance(100);
  check('T12 and takes it away', !w.host.calibOn && !w.guest.calibOn);
  const before = w.sent.length;
  w.guest.resync();
  w.advance(120);
  check('T12 resync from the guest brings the host\'s cfg (with game darts) and state', w.sent.slice(before).some((s) => s.from === 'host' && s.msg.t === 'state') && w.sent.slice(before).some((s) => s.from === 'host' && s.msg.t === 'cfg' && s.msg.game === 'darts'));
  check('T12 a repeated cfg of the same board does not rebuild it', evs(w, 'guest', 'cfg').length === 0);
  const adopted = evs(w, 'guest', 'adopt').length;
  w.guest.applyState(w.host.stateMsg());
  check('T12 applyState adopts a saved state and says so', evs(w, 'guest', 'adopt').length === adopted + 1);
  w.host.applyState(w.guest.stateMsg());
  check('T12 only a guest takes a state', evs(w, 'host', 'adopt').length === 0);
  // peer events
  w.host.onPeer('left');
  check('T12 peerAway follows onPeer', w.host.peerAway === true && (w.host.onPeer('joined'), w.host.peerAway === false));
  // resync is not sent under the guest's own live dart.
  const w2 = makeWorld({ seed: 72 });
  w2.run(60000, () => {
    if (w2.host.canThrow() && !w2.host.flight) throwAt(w2.host, 'T20');
  }, () => w2.guest.canThrow());
  w2.advance(100);
  throwAt(w2.guest, 'T20');
  const b2 = w2.sent.length;
  w2.guest.resync();
  check('T12 resync is not asked under the guest\'s own live dart', w2.sent.length === b2);
}
{
  const garbage = [
    null, undefined, 5, 'x', [], {}, { t: 5 }, { t: 'state' }, { t: 'state', epoch: 0 }, { t: 'state', epoch: 0, match: {}, darts: [] },
    { t: 'state', epoch: 0, match: { game: 'x01' }, darts: 'a', phase: 'throw' },
    { t: 'state', epoch: 0, match: { game: 'x01', g: 5 }, darts: [], phase: 'nowhere' },
    { t: 'state', epoch: NaN, match: { game: 'x01' }, darts: [], phase: 'throw' },
    { t: 'throw' }, { t: 'throw', x: NaN, y: 1, x0: 1, y0: 1, dur: 1, seed: 1, set: 1 }, { t: 'aim' }, { t: 'aim', x: {}, y: [] },
    { t: 'cfg' }, { t: 'cfg', W: 'a', H: null, G: 5, tuning: 5 }, { t: 'cfg', W: NaN, H: 5, G: 5 },
    { t: 'set' }, { t: 'set', seat: 9, set: 9 }, { t: 'set', seat: 0, set: 'a' }, { t: 'again' }, { t: 'again', e: 0, game: {}, opts: [] },
    { t: 'look' }, { t: 'calib' }, { t: 'sync' }, { t: 'sync', junk: 1 }, { t: '__proto__' }, { t: 'constructor' },
  ];
  const w = makeWorld({ seed: 73 });
  w.advance(100);
  let threw = 0;
  for (const m of garbage) {
    for (const tb of [w.host, w.guest]) {
      try {
        tb.onMessage(m);
      } catch {
        threw++;
      }
    }
  }
  w.advance(1500);
  const st = w.host.phase;
  check('T12 hostile and malformed messages never throw, on host or guest', threw === 0);
  check('T12 ...and leave both tables playable (a state-shaped one from nowhere changes nothing it should not)', (st === 'throw' || st === 'spin') && w.host.match.count === 0 && w.guest.match.count === 0 && converged(w), `${w.host.phase} ${w.guest.phase}`);
  const t = turnTb(w);
  check('T12 a dart can still be thrown and counted after the noise', throwAt(t, 'T20') && until(w, () => w.host.match.count === 1 && w.guest.phase === 'throw') && converged(w));
}

// ---------------------------------------------------------------------------
// T13: the tick never loses a dart, however late

{
  const w = makeWorld({ mode: 'solo', seed: 81, players: 1 });
  const tb = w.host;
  throwAt(tb, 'T20');
  w.t += 100000; // a hidden tab: the next tick lands it
  tb.tick(w.t);
  check('T13 a tick after a long gap lands the dart and scores it', tb.match.count === 1 && tb.flight === null && tb.last.n === 1);
  playLabels(w, ['T20', 'T20']);
  w.t += 100000;
  tb.tick(w.t);
  check('T13 a late tick after a visit ends the pull', tb.pull === null && tb.darts.length === 0 && tb.phase === 'throw' && evs(w, 'host', 'pulled').length === 1);
  tb.tick(NaN);
  tb.tick(undefined);
  check('T13 a tick with a bad time is ignored', tb.phase === 'throw');
  // Two tables running the same dart from the same board end bit-identical, whatever the frames.
  const a = makeWorld({ mode: 'solo', seed: 82, players: 1 });
  const b = makeWorld({ mode: 'solo', seed: 83, players: 1 });
  throwAt(a.host, 'T20', 99);
  throwAt(b.host, 'T20', 99);
  a.advance(2000);
  b.advance(2000);
  check('T13 the same throw lands the same dart whatever the frame rate', J(a.host.darts) === J(b.host.darts) && J(a.host.last) === J(b.host.last));
}
{
  // A host that is ticked late (a hidden tab) while the guest's dart is on its way scores it when it ticks.
  const w = makeWorld({ seed: 84 });
  w.run(60000, () => {
    if (w.host.canThrow() && !w.host.flight) throwAt(w.host, 'T20');
  }, () => w.guest.canThrow());
  w.advance(50);
  const n0 = w.host.match.count;
  throwAt(w.guest, 'T20');
  w.advance(60); // the host has heard it
  w.skipHost = true;
  w.advance(6000);
  check('T13 (setup) the guest landed its dart and waits; the hidden host has not scored it', w.guest.darts.length === 1 && w.host.match.count === n0 && w.host.flight !== null);
  w.skipHost = false;
  w.advance(400);
  check('T13 a host ticked six seconds late lands and scores the guest\'s dart, and the two end level', w.host.match.count === n0 + 1 && w.guest.match.count === n0 + 1 && converged(w), `${w.host.match.count} ${w.host.phase}`);
}

// ---------------------------------------------------------------------------
// T14: what an independent review found.
{
  // A state the host sent before it heard of the guest's dart (its answer to a `sync`) arrives while
  // that dart is in the air: it must not take the dart out of the air or let a second one be thrown.
  const w = makeWorld({ seed: 31, latHG: 60, latGH: 60, game: 'countup' });
  w.run(60000, () => {
    if (w.host.canThrow() && !w.host.flight) throwAt(w.host, 'T20');
  }, () => w.guest.canThrow());
  w.advance(100);
  const n0 = w.host.match.count;
  const states0 = w.sent.filter((m) => m.from === 'host' && m.msg.t === 'state').length;
  w.guest.resync(); // as on coming back to the tab
  check('T14 (setup) the guest throws right after asking for the state', throwAt(w.guest, 'T20') && w.guest.phase === 'fly');
  w.advance(200); // the host's answer to the sync has arrived, mid-flight
  const answered = w.sent.filter((m) => m.from === 'host' && m.msg.t === 'state').length > states0;
  check('T14 a stale state mid-flight leaves the guest\'s own dart in the air', answered && w.guest.flight !== null && w.guest.phase === 'fly' && w.guest.canThrow() === false, `${answered} ${w.guest.phase}`);
  until(w, () => converged(w) && w.host.match.count === n0 + 1, 8000);
  check('T14 and the dart counts once, the same on both', w.host.match.count === n0 + 1 && w.guest.match.count === n0 + 1 && converged(w), `${w.host.match.count} ${w.guest.match.count}`);
}
{
  // A refusal is taken at once, dart in the air or not: it is marked, so it cannot be mistaken for
  // a stale state.
  const w = makeWorld({ seed: 32, latHG: 40, latGH: 40 });
  w.run(60000, () => {
    if (w.host.canThrow() && !w.host.flight) throwAt(w.host, 'T20');
  }, () => w.guest.canThrow());
  w.advance(100);
  const count = w.host.match.count;
  w.host.setCalib(true); // the host will refuse what is on its way
  w.mute.toGuest = true; // ...and the guest has not heard of the target yet
  w.advance(10);
  w.mute.toGuest = false;
  const thrown = throwAt(w.guest, 'T20');
  w.advance(150);
  const refusal = w.sent.filter((m) => m.from === 'host' && m.msg.t === 'state' && m.msg.refused).length;
  check('T14 a refused throw comes back to the hand before it would have landed', thrown && refusal === 1 && w.guest.flight === null && w.guest.phase === 'throw' && w.guest.match.count === count, `${thrown} ${refusal} ${w.guest.phase}`);
}
{
  // The guest sits on a finished match; the host starts another and the news is lost. A long
  // silence makes the guest ask, in any phase.
  const w = makeWorld({ seed: 33, game: 'countup', opts: { rounds: 1 } });
  w.run(120000, () => {
    for (const r of ['host', 'guest']) if (w[r].canThrow() && !w[r].flight) throwAt(w[r], 'T20');
  }, () => bothOver(w));
  w.advance(500);
  check('T14 (setup) the match is over on both', bothOver(w) && converged(w));
  w.mute.toGuest = true;
  w.host.again();
  w.advance(300);
  w.mute.toGuest = false;
  check('T14 (setup) the host began a new match and the guest never heard', w.host.phase !== 'over' && w.guest.phase === 'over' && w.host.epoch === w.guest.epoch + 1);
  until(w, () => w.guest.epoch === w.host.epoch, 9000);
  check('T14 a guest left on a finished match finds the new one by itself', w.guest.epoch === w.host.epoch && w.guest.phase === w.host.phase && sameMatch(w), `${w.guest.phase} ${w.host.phase}`);
}
{
  // The same, but the guest presses Play again on the old match: the host shows it the present one.
  const w = makeWorld({ seed: 34, game: 'countup', opts: { rounds: 1 } });
  w.run(120000, () => {
    for (const r of ['host', 'guest']) if (w[r].canThrow() && !w[r].flight) throwAt(w[r], 'T20');
  }, () => bothOver(w));
  w.advance(500);
  w.mute.toGuest = true;
  w.host.again();
  w.advance(300);
  w.mute.toGuest = false;
  const e = w.host.epoch;
  w.guest.again();
  w.advance(400);
  check('T14 a stale Play again from the guest starts nothing new and brings the guest up to date', w.host.epoch === e && w.guest.epoch === e && w.guest.phase === w.host.phase && sameMatch(w), `${w.host.epoch} ${w.guest.epoch} ${w.guest.phase}`);
}

// ---------------------------------------------------------------------------
console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
