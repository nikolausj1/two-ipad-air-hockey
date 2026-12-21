// Headless test for the cornhole table (public/recroom/games/cornhole/table.js): a host table and a
// guest table run against each other with a fake clock and a fake link, and the one-device modes
// (one player, pass and play, against the computer) on their own.
// Run: node tools/recroom-cornhole-duo-test.mjs   (exit 1 on a failure)
import { createCornholeTable } from '../public/recroom/games/cornhole/table.js';
import { TUNING, sanitizeTuning, BAG_STYLES, LOOKS, LOOK_PLACE, startLook, lookOfPlace } from '../public/recroom/games/cornhole/tuning.js';
import { launch } from '../public/recroom/games/cornhole/throw.js';
import { soloWorld, makeCamera } from '../public/recroom/games/cornhole/camera.js';
import { TARGET, SOLO_ROUNDS } from '../public/recroom/games/cornhole/rules.js';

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
const SOLO_CFG = soloWorld(1180);
const TUNE = sanitizeTuning(TUNING);
const SPIN_MS = TUNE.spinMs;
const REST_MS = TUNE.restMs;
const COUNT_MS = TUNE.countMs;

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
 * opt: { mode: 'solo'|undefined, players, turns, botSeat, wind, seed, latHG, latGH }
 */
function makeWorld(opt = {}) {
  const seed = opt.seed ?? 1;
  const solo = opt.mode === 'solo';
  const w = {
    t: 0,
    queue: [],
    seq: 0,
    sent: [], // { from, msg }
    ev: { host: [], guest: [] }, // [type, data, t, facing]
    snap: { host: [], guest: [] }, // the sim's state at each `rest`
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
    return createCornholeTable({
      mode,
      cfg: { ...(solo ? SOLO_CFG : CFG) },
      tuning: TUNE,
      view: { w: CFG.W, h: CFG.H },
      players: opt.players ?? (solo ? 1 : 2),
      botSeat: opt.botSeat ?? null,
      turns: opt.turns ?? !solo,
      wind: !!opt.wind,
      look: role === 'host' || solo ? opt.look : opt.guestLook,
      place: opt.place,
      random: mulberry32(seed + (role === 'host' ? 0 : 99)),
      now: () => w.t,
      on: (type, data) => {
        const tb = w[role];
        w.ev[role].push([type, data, w.t, tb ? tb.facing : null]);
        if (type === 'rest' && tb) w.snap[role].push(J(tb.sim.getState()));
      },
      send: (msg) => {
        if (!w.linkUp) return false;
        const dir = role === 'host' ? 'toGuest' : 'toHost';
        if (w.mute[dir]) return true; // the sender cannot tell
        const at = Math.max(w.t + w.lat[dir], w.lastAt[dir]);
        w.lastAt[dir] = at;
        w.sent.push({ from: role, msg: JSON.parse(J(msg)), t: w.t });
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
    w.snap.guest = [];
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
const sameSim = (w) => J(w.host.sim.getState()) === J(w.guest.sim.getState());
const sameMatch = (w) => J(w.host.match.getState()) === J(w.guest.match.getState());
const bothOver = (w) => w.host.phase === 'over' && (!w.guest || w.guest.phase === 'over');
const converged = (w) =>
  w.host.phase === w.guest.phase && sameSim(w) && sameMatch(w) && w.host.epoch === w.guest.epoch &&
  w.host.facing === w.guest.facing && J(w.host.last) === J(w.guest.last) && J(w.host.ready) === J(w.guest.ready) &&
  !w.host.sim.moving && !w.guest.sim.moving && w.host.lane.angle === w.guest.lane.angle;
const until = (w, cond, maxMs = 60000) => w.run(maxMs, null, cond);

// Fixed throws, made by launch() from the abstract numbers: into the hole, an airmail, onto the
// board, onto the grass. `jit` (-0.5..0.5) moves the release a little sideways.
const RANGE = { in: 1.6, air: 1.8, board: 1.2, grass: 0.5 };
function shotOf(tb, kind, jit = 0) {
  return launch({ x: jit * 0.12, y: -0.2, aim: 0, spin: 1, roll: 0.3, range: RANGE[kind] }, tb.sim.geo, tb.tuning);
}
/** Throw `kind` for the seat on turn (or `seat`); 'foul' fouls. Returns what the table returned. */
function toss(tb, kind, seat, jit) {
  const s = seat === undefined ? undefined : seat;
  if (kind === 'foul') return tb.foul(s);
  return tb.throwBag(shotOf(tb, kind, jit), s);
}

/** Both seats pick nothing special and say ready; the match begins. */
function begin(w) {
  if (w.guest) {
    w.host.setReady();
    w.guest.setReady();
    until(w, () => w.host.phase === 'throw' && w.guest.phase === 'throw', 5000);
    w.advance(100);
  } else {
    for (const s of [0, 1]) if (!w.host.ready[s]) w.host.setReady(s);
    w.advance(60);
  }
  return w;
}

/** A varied but reproducible kind for a seat (seat 0 is the better thrower, so a match ends). */
function pickKind(seat, rng, cheap = false) {
  if (cheap) return rng() < 0.55 ? 'foul' : rng() < 0.5 ? 'in' : 'board';
  const r = rng();
  if (seat === 0) return r < 0.62 ? 'in' : r < 0.7 ? 'air' : r < 0.78 ? 'board' : r < 0.85 ? 'foul' : 'grass';
  return r < 0.05 ? 'in' : r < 0.2 ? 'board' : r < 0.45 ? 'grass' : 'foul';
}

/** Per frame: every table that may throw throws with probability p. */
function autoplay(w, rng, p, fails, roles = ['host', 'guest'], cheap = false) {
  return () => {
    for (const r of roles) {
      const tb = w[r];
      if (!tb || !tb.canThrow() || rng() >= p) continue;
      const seat = tb.mode === 'solo' ? tb.match.turn : tb.localSeat();
      const thrown = tb.match.thrown;
      const kind = pickKind(seat, rng, cheap);
      const out = toss(tb, kind, undefined, rng() - 0.5);
      if (!out) fails.push(`${r}: canThrow() but ${kind} returned ${out}`);
      else if (tb.phase !== 'fly' || tb.match.thrown !== thrown + 1) fails.push(`${r}: not in flight after ${kind}`);
      else if (kind !== 'foul' && tb.sim.bags[tb.sim.bags.length - 1].owner !== seat) fails.push(`${r}: bag has the wrong owner`);
    }
  };
}

/** Checks made every frame on every table: the table faces whoever throws. */
function watcher(w, fails) {
  return () => {
    for (const r of ['host', 'guest']) {
      const tb = w[r];
      if (!tb || tb.phase !== 'throw' || tb.spinning) continue;
      const want = tb.turns ? tb.match.turn : 0;
      if (tb.facing !== want) fails.push(`${r}: facing ${tb.facing}, turn ${tb.match.turn} (${w.t.toFixed(0)} ms)`);
      if (tb.lane.angle !== (want === 1 ? Math.PI : 0)) fails.push(`${r}: lane angle ${tb.lane.angle} for seat ${want}`);
    }
  };
}

/** The throws of a device's events, grouped by round: [[seat, ...], ...], and the round summaries. */
function rounds(w, role) {
  const out = [[]];
  const sums = [];
  for (const e of w.ev[role]) {
    if (e[0] === 'throw' || e[0] === 'foul') out[out.length - 1].push(e[1].seat);
    else if (e[0] === 'round') {
      sums.push(e[1].summary);
      out.push([]);
    } else if (e[0] === 'restart') {
      out.length = 0;
      out.push([]);
      sums.length = 0;
    }
  }
  if (out[out.length - 1].length === 0) out.pop();
  return { throws: out, sums };
}

/** Throw bags on a still table until the round is counted: seat 0 throws `k0`, seat 1 `k1`. */
function playRound(w, k0, k1, maxMs = 120000) {
  const r0 = evs(w, 'host', 'round').length;
  return w.run(maxMs, () => {
    for (const r of ['host', 'guest']) {
      const tb = w[r];
      if (!tb || !tb.canThrow()) continue;
      const seat = tb.mode === 'solo' ? tb.match.turn : tb.localSeat();
      toss(tb, seat === 0 ? k0 : k1);
    }
  }, () => evs(w, 'host', 'round').length > r0 && (!w.guest || evs(w, 'guest', 'round').length >= evs(w, 'host', 'round').length));
}

// ---------------------------------------------------------------------------
// T1: whole matches, each seat throwing

function playMatch(seed) {
  const r = mulberry32(seed * 104729 + 17);
  const latHG = 15 + Math.floor(r() * 200);
  const latGH = 15 + Math.floor(r() * 200);
  const p = 0.02 + r() * 0.3;
  const w = makeWorld({ seed, latHG, latGH, wind: seed % 2 === 0 });
  const fails = [];
  w.host.setStyle(3);
  w.guest.setStyle(4);
  begin(w);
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
  if (!w.host.match.over || !w.guest.match.over) problems.push('match not over');
  if (J(w.host.match.styles) !== '[3,4]' || J(w.guest.match.styles) !== '[3,4]') problems.push(`styles ${J(w.host.match.styles)} ${J(w.guest.match.styles)}`);
  const H = rounds(w, 'host');
  const G = rounds(w, 'guest');
  if (J(H.throws) !== J(G.throws)) problems.push(`throws differ: ${J(H.throws)} vs ${J(G.throws)}`);
  if (J(H.sums) !== J(G.sums)) problems.push('round summaries differ');
  if (H.sums.length !== w.host.match.history.length) problems.push(`${H.sums.length} round events for ${w.host.match.history.length} rounds`);
  // Whoever scored throws first next round; after a wash, the same seat. Bags alternate.
  let want = 0;
  H.throws.forEach((seats, i) => {
    if (seats.length !== 8) problems.push(`round ${i + 1} had ${seats.length} throws`);
    if (seats[0] !== want) problems.push(`round ${i + 1} first thrower ${seats[0]}, expected ${want}`);
    if (seats.some((s, k) => s !== (k % 2 === 0 ? want : 1 - want))) problems.push(`round ${i + 1} bags do not alternate: ${seats}`);
    const sum = H.sums[i];
    if (sum) {
      const next = sum.scorer !== null ? sum.scorer : want;
      if (sum.nextFirst !== next && !sum.over) problems.push(`nextFirst ${sum.nextFirst}, expected ${next}`);
      want = next;
    }
  });
  const nThrows = H.throws.reduce((n, s) => n + s.length, 0);
  if (nThrows !== w.host.match.thrown) problems.push(`${nThrows} throw events for ${w.host.match.thrown} counted`);
  for (const role of ['host', 'guest']) {
    // The table faces the right seat for every bag.
    for (const e of w.ev[role]) {
      if ((e[0] === 'throw' || e[0] === 'foul') && e[3] !== (w[role].turns ? e[1].seat : 0)) {
        problems.push(`${role}: ${e[0]} by seat ${e[1].seat} while facing ${e[3]}`);
        break;
      }
    }
    if (evs(w, role, 'over').length !== 1) problems.push(`${role}: ${evs(w, role, 'over').length} over events`);
    if (evs(w, role, 'cleared').length !== H.sums.length - 1) problems.push(`${role}: ${evs(w, role, 'cleared').length} clears for ${H.sums.length} rounds`);
  }
  // Both devices ran every bag themselves and came out the same, before the host's state.
  if (J(w.snap.host) !== J(w.snap.guest)) problems.push('the two sims did not agree at every rest');
  const bagsThrown = w.ev.host.filter((e) => e[0] === 'throw').length;
  if (w.snap.host.length !== bagsThrown || w.snap.guest.length !== bagsThrown) problems.push(`${w.snap.host.length} rests for ${bagsThrown} bags`);
  const spinsH = evs(w, 'host', 'spin').length;
  if (spinsH !== evs(w, 'guest', 'spin').length || spinsH < nThrows - 2 * H.sums.length) problems.push(`spins ${spinsH} vs ${evs(w, 'guest', 'spin').length}`);
  if (evs(w, 'guest', 'adopt').length < H.sums.length) problems.push('guest adopted fewer states than rounds');
  const syncs = w.sent.filter((s) => s.from === 'guest' && s.msg.t === 'sync').length;
  if (syncs !== 0) problems.push(`${syncs} sync requests`);
  return { problems, w, H };
}
{
  let bad = 0;
  let fouls = 0;
  let fourBaggers = 0;
  let washes = 0;
  let lean = 0;
  let full = 0;
  let repeat = 0;
  let maxLean = 0;
  const seeds = [1, 2, 3];
  for (const seed of seeds) {
    const { problems, w, H } = playMatch(seed);
    if (problems.length) {
      bad++;
      check(`T1 whole match, seed ${seed}`, false, problems.slice(0, 4).join('; '));
    }
    fouls += w.host.match.history.length ? w.ev.host.filter((e) => e[0] === 'foul').length : 0;
    for (const s of H.sums) {
      if (s.wash) washes++;
      if (s.fourBagger[0] || s.fourBagger[1]) fourBaggers++;
    }
    // The state message stays small: the sim rides only when it can have changed.
    let prev = null;
    for (const m of w.sent) {
      if (m.from !== 'host' || m.msg.t !== 'state') continue;
      if (m.msg.sim) {
        full++;
        const key = `${m.msg.simTick}:${m.msg.simN}`;
        if (key === prev) repeat++;
        prev = key;
      } else {
        lean++;
        maxLean = Math.max(maxLean, J(m.msg).length);
      }
    }
  }
  check(`T1 ${seeds.length} whole matches, each seat throwing on its own iPad: equal sims, matches and phases on both, the table faces the right seat for every bag, the first thrower follows the rules, bags alternate, both sims agree at every rest`, bad === 0);
  check('T1 the matches had fouls and four-baggers', fouls > 0 && fourBaggers > 0, `fouls ${fouls} washes ${washes} four-baggers ${fourBaggers}`);
  check('T1 the sim rides in a `state` only when it can have changed (no two in a row for one sim), and the others stay small', lean > 0 && full > 0 && repeat === 0 && maxLean < 6000, `lean ${lean} full ${full} repeat ${repeat} maxLean ${maxLean}`);
}

// ---------------------------------------------------------------------------
// T2: the first thrower, round after round, and the rematch

{
  const w = begin(makeWorld({ seed: 11 }));
  check('T2 the first match: seat 0 (who opened the table) throws first, both agree', w.host.match.turn === 0 && w.guest.match.turn === 0 && w.host.match.first === 0 && w.host.facing === 0);
  const firsts = [];
  const note = () => firsts.push(w.host.match.turn);
  // Round 1: seat 0 holes out, seat 1 misses: seat 0 scores and throws first again.
  note();
  playRound(w, 'in', 'foul');
  w.advance(COUNT_MS + SPIN_MS + 500);
  note();
  check('T2 after a score the scorer throws first (round 2: seat 0)', w.host.match.round === 2 && w.host.match.turn === 0 && w.host.match.first === 0 && converged(w), `${w.host.match.round} ${w.host.match.turn}`);
  // Round 2: seat 1 scores: seat 1 throws first, the table turns to it.
  playRound(w, 'foul', 'in');
  w.advance(COUNT_MS + SPIN_MS + 500);
  check('T2 the other seat scored: it throws first (round 3: seat 1), the table faces it on both iPads', w.host.match.round === 3 && w.host.match.turn === 1 && w.host.facing === 1 && w.guest.facing === 1 && w.host.lane.angle === Math.PI && converged(w), `${w.host.match.round} ${w.host.match.turn} ${w.host.facing}`);
  // Round 3: a wash (both hole out): the same seat goes first again.
  playRound(w, 'in', 'in');
  w.advance(COUNT_MS + SPIN_MS + 500);
  const wash = w.host.match.history[2];
  check('T2 a wash: nobody scores, and the same seat throws first again', wash.wash && wash.scorer === null && w.host.match.round === 4 && w.host.match.first === 1 && w.host.match.turn === 1 && w.host.match.scores[0] === 12 && w.host.match.scores[1] === 12 && converged(w), J([wash.wash, w.host.match.first, w.host.match.scores]));
  // Round 4: nobody scores anything (all on the grass): a wash again, same seat.
  playRound(w, 'foul', 'grass');
  w.advance(COUNT_MS + SPIN_MS + 500);
  check('T2 a round of misses is a wash too', w.host.match.history[3].wash && w.host.match.first === 1 && w.host.match.round === 5 && converged(w));
  // The rematch: the other seat first (seat 0 opened the table, so seat 1 now).
  playRound(w, 'in', 'foul');
  w.advance(COUNT_MS + 500);
  check('T2 (setup) seat 0 reaches 21 and the match is over', w.host.match.over && w.host.phase === 'over' && w.host.match.winner === 0 && w.host.match.scores[0] >= TARGET && converged(w), `${w.host.phase} ${J(w.host.match.scores)}`);
  w.host.again();
  w.advance(150);
  const spinning = w.host.phase === 'spin';
  w.advance(SPIN_MS + 300);
  check('T2 the rematch: the other seat (1) throws first, the table turns to it, styles kept, no choosing again', w.host.match.first === 1 && w.host.match.turn === 1 && w.host.phase === 'throw' && w.host.facing === 1 && spinning && J(w.host.match.styles) === J(w.guest.match.styles) && w.host.ready[0] && w.host.ready[1] && converged(w) && w.host.match.round === 1);
  check('T2 the rematch scores from nothing and keeps nothing on the board', J(w.host.match.scores) === '[0,0]' && w.host.sim.bags.length === 0 && w.guest.sim.bags.length === 0);
  // And once more: seat 0 again.
  playRound(w, 'foul', 'foul'); // seat 1 throws first, a wash
  w.advance(COUNT_MS + SPIN_MS + 500);
  check('T2 a wash on the rematch keeps seat 1 first', w.host.match.first === 1 && w.host.match.round === 2 && converged(w));
}

// ---------------------------------------------------------------------------
// T3: the messages as built

{
  const w = begin(makeWorld({ seed: 5, wind: true }));
  const cfgM = w.sent.find((s) => s.from === 'host' && s.msg.t === 'cfg').msg;
  check('T3 the cfg message: game, W, H, G, tuning, wind', cfgM.game === 'cornhole' && cfgM.W === 820 && cfgM.H === 1180 && cfgM.G === 83 && J(cfgM.tuning) === J(TUNE) && cfgM.wind === true, J(Object.keys(cfgM)));
  const st = w.host.stateMsg();
  check('T3 stateMsg() is whole: epoch, phase, facing, match, sim, last, count, spin, calib, ready', ['t', 'epoch', 'phase', 'facing', 'match', 'sim', 'last', 'count', 'spin', 'calib', 'ready', 'simTick', 'simN'].every((k) => k in st) && st.phase === 'throw' && st.count === null && st.spin === null && J(st.ready) === '[true,true]', J(Object.keys(st)));
  w.host.throwBag(shotOf(w.host, 'in'));
  const tm = w.sent.filter((s) => s.msg.t === 'throw').pop().msg;
  check('T3 the throw message: e, n, and the shot as launch() made it, without an owner', tm.e === 0 && tm.n === 0 && ['x', 'y', 'z', 'vx', 'vy', 'vz', 'wx', 'wy', 'wz', 'c', 's'].every((k) => typeof tm.shot[k] === 'number') && !('owner' in tm.shot), J(tm));
  check('T3 the bag is in the thrower\'s sim before throwBag returns, the count moved, the phase is fly', w.host.sim.bags.length === 1 && w.host.sim.bags[0].owner === 0 && w.host.match.thrown === 1 && w.host.match.left[0] === 3 && w.host.phase === 'fly');
  until(w, () => w.host.phase === 'throw' && w.guest.phase === 'throw' && w.host.match.turn === 1, 20000);
  w.advance(200);
  check('T3 after the rest the turn passes to seat 1 on both, sims equal', converged(w) && w.host.match.turn === 1 && w.guest.canThrow() && !w.host.canThrow(0) && w.host.match.left[0] === 3);
  const fl = w.guest.foul();
  const fm = w.sent.filter((s) => s.msg.t === 'foul').pop().msg;
  check('T3 the foul message: e and n, and no bag in either sim', fl === true && fm.e === 0 && fm.n === 1 && Object.keys(fm).length === 3 && w.guest.sim.bags.length === 1, J(fm));
  // Style and ready messages.
  const w2 = makeWorld({ seed: 6 });
  w2.advance(100);
  w2.guest.setStyle(4);
  w2.guest.setReady();
  const sm = w2.sent.find((s) => s.msg.t === 'style').msg;
  const rm = w2.sent.find((s) => s.msg.t === 'ready').msg;
  check('T3 style {e, seat, i} and ready {e, seat} messages', sm.e === 0 && sm.seat === 1 && sm.i === 4 && rm.e === 0 && rm.seat === 1, J([sm, rm]));
  w2.advance(120);
  check('T3 the host hears them: style 4 for seat 1, seat 1 ready, and it is not started until seat 0 is ready', w2.host.match.styles[1] === 4 && w2.host.ready[1] && w2.host.phase === 'choose' && w2.guest.phase === 'choose' && evs(w2, 'host', 'style').length === 1 && evs(w2, 'host', 'ready').length === 1);
  w2.host.setReady();
  w2.advance(120);
  check('T3 then both begin: phase throw, a turn event on each', w2.host.phase === 'throw' && w2.guest.phase === 'throw' && evs(w2, 'host', 'turn').length === 1 && evs(w2, 'guest', 'turn').length === 1 && evs(w2, 'guest', 'ready').length >= 1);
  const ag = w2.sent.length;
  w2.host.again();
  w2.guest.again();
  w2.advance(150);
  const am = w2.sent.slice(ag).find((s) => s.from === 'guest' && s.msg.t === 'again');
  check('T3 the again message: e', !!am && am.msg.e === 0 && Object.keys(am.msg).length === 2 && w2.host.epoch === 1 && w2.guest.epoch === 1, J(am));
}

// ---------------------------------------------------------------------------
// T4: who may throw, and a throw that is wrong is put right

{
  const w = begin(makeWorld({ seed: 8 }));
  const host = w.host;
  const turn = host.match.turn;
  const gShot = shotOf(w.guest, 'in');
  check('T4 canThrow defaults to this device\'s own seat: the host may, the guest may not', host.canThrow() === true && w.guest.canThrow() === false && host.localSeat() === 0 && w.guest.localSeat() === 1);
  check('T4 a device never throws for the other seat, or out of turn', w.guest.throwBag(gShot) === null && w.guest.throwBag(gShot, 0) === null && host.throwBag(shotOf(host, 'in'), 1) === null && w.guest.foul() === false && w.guest.sim.bags.length === 0 && turn === 0);
  check('T4 bad shots are refused', host.throwBag(null) === null && host.throwBag({ x: 'a' }) === null && host.throwBag({ ...shotOf(host, 'in'), vy: 1e9 }) === null && host.throwBag({ ...shotOf(host, 'in'), x: NaN }) === null && host.phase === 'throw' && host.sim.bags.length === 0);
  // The guest believes it is its turn (its copy is wrong): it throws locally, the host refuses and puts it right.
  w.guest.match.turn = 1;
  const stateBefore = w.sent.length;
  const out = w.guest.throwBag(gShot);
  check('T4 (setup) a guest that is wrong about whose turn it is throws locally', !!out && w.guest.phase === 'fly' && w.guest.sim.bags.length === 1);
  w.advance(2500);
  const answered = w.sent.slice(stateBefore).filter((s) => s.from === 'host' && s.msg.t === 'state').length;
  check('T4 the host refuses it and answers with a state; the guest is put right (no bag, its turn restored, same as the host)', answered >= 1 && host.sim.bags.length === 0 && host.match.thrown === 0 && w.guest.sim.bags.length === 0 && w.guest.match.turn === 0 && w.guest.phase === 'throw' && converged(w), `${answered} ${w.guest.phase} ${w.guest.match.turn}`);
  // Forged messages straight at the host, in seat 1's turn.
  host.throwBag(shotOf(host, 'board'));
  until(w, () => host.phase === 'throw' && w.guest.phase === 'throw' && host.match.turn === 1, 20000);
  w.advance(200);
  const forge = (over) => ({ t: 'throw', e: host.epoch, n: host.match.thrown, shot: cleanOf(gShot), ...over });
  const bagsBefore = host.sim.bags.length;
  const attempts = [
    ['a throw with the wrong count', { n: host.match.thrown + 1 }],
    ['a throw from an old match', { e: host.epoch - 1 }],
    ['a throw with nonsense numbers', { shot: { ...cleanOf(gShot), x: 'a' } }],
    ['a throw with no shot', { shot: null }],
    ['a foul with the wrong count', { t: 'foul', n: 7 }],
  ];
  for (const [name, over] of attempts) {
    const before = w.sent.length;
    host.onMessage(forge(over));
    const sent = w.sent.slice(before).filter((s) => s.from === 'host' && s.msg.t === 'state').length;
    check(`T4 host refuses ${name}, and answers with a state`, host.sim.bags.length === bagsBefore && host.phase === 'throw' && sent === 1);
  }
  const hostFirst = makeWorld({ seed: 9 });
  begin(hostFirst);
  const before = hostFirst.sent.length;
  hostFirst.host.onMessage({ t: 'throw', e: 0, n: 0, shot: cleanOf(gShot) });
  check('T4 a guest throw while it is the host\'s turn is refused', hostFirst.host.sim.bags.length === 0 && hostFirst.sent.slice(before).some((s) => s.msg.t === 'state'));
  host.onMessage({ t: 'throw', e: host.epoch, n: host.match.thrown, shot: cleanOf(gShot) });
  check('T4 and the right one is taken (seat 1, its turn, this count)', host.sim.bags.length === bagsBefore + 1 && host.phase === 'fly' && host.sim.bags[bagsBefore].owner === 1);
  host.onMessage(null);
  host.onMessage({ t: 'zzz' });
  host.onMessage({ t: 'style', e: 0, seat: 1, i: 'x' });
  check('T4 the host survives garbage', host.phase === 'fly');
}
function cleanOf(s) {
  const o = {};
  for (const k of ['x', 'y', 'z', 'vx', 'vy', 'vz', 'wx', 'wy', 'wz', 'c', 's', 'spin']) if (typeof s[k] === 'number') o[k] = s[k];
  return o;
}
{
  // The host's calibration target comes up while the guest's bag is on its way: refused, put right.
  const w = begin(makeWorld({ seed: 9, latGH: 300 }));
  w.host.throwBag(shotOf(w.host, 'board'));
  until(w, () => w.guest.canThrow(), 30000);
  w.advance(100);
  check('T4 (setup) the guest\'s turn', w.guest.canThrow() && w.guest.match.turn === 1);
  const count = w.host.match.thrown;
  const bag = w.guest.throwBag(shotOf(w.guest, 'in'));
  check('T4 the guest\'s bag is in its own sim at once', !!bag && w.guest.phase === 'fly' && !w.guest.canThrow());
  w.host.setCalib(true);
  w.advance(2500);
  check('T4 a throw that arrives under calibration is refused and the bag goes back to its hand', w.host.sim.bags.length === 1 && w.guest.sim.bags.length === 1 && w.host.phase === 'throw' && w.guest.phase === 'throw' && w.guest.match.thrown === count && w.host.match.thrown === count, `${w.guest.phase} ${w.guest.sim.bags.length}`);
  check('T4 nobody may throw while the target shows, and the guest sees it', !w.host.canThrow(1) && !w.guest.canThrow() && w.guest.calibOn && evs(w, 'guest', 'calib').length === 1);
  w.guest.setCalib(false);
  check('T4 only the host sets the calibration', w.host.calibOn);
  w.host.setCalib(false);
  w.advance(300);
  check('T4 and may again afterwards', w.guest.canThrow() && !w.guest.calibOn);
  w.guest.throwBag(shotOf(w.guest, 'in'));
  until(w, () => converged(w) && w.host.match.thrown === count + 1 && w.host.phase === 'throw', 20000);
  check('T4 the guest\'s second try counts', w.host.match.thrown === count + 1 && converged(w), `${w.host.match.thrown}`);
  // A guest that cannot see the host may not throw, and says so.
  const w2 = begin(makeWorld({ seed: 9 }));
  w2.host.throwBag(shotOf(w2.host, 'board'));
  until(w2, () => w2.guest.canThrow(), 30000);
  w2.guestSeesHost = false;
  const n0 = evs(w2, 'guest', 'notice').length;
  check('T4 a guest whose host is away may not throw, and says so', w2.guest.canThrow() === false && w2.guest.throwBag(shotOf(w2.guest, 'in')) === null && evs(w2, 'guest', 'notice').length === n0 + 1);
}

// ---------------------------------------------------------------------------
// T5: a lost state is recovered by sync

{
  const w = begin(makeWorld({ seed: 12 }));
  w.host.throwBag(shotOf(w.host, 'in'));
  w.advance(30);
  w.mute.toGuest = true; // everything the host says from now on is lost
  const syncs = () => w.sent.filter((s) => s.from === 'guest' && s.msg.t === 'sync').length;
  const s0 = syncs();
  until(w, () => w.host.phase === 'throw', 30000);
  w.advance(900);
  check('T5 the host has gone on to the next thrower; the guest has not, and waits', w.host.phase === 'throw' && w.host.match.turn === 1 && w.guest.phase === 'fly' && !w.guest.sim.moving);
  w.advance(1100);
  const first = w.sent.find((m) => m.from === 'guest' && m.msg.t === 'sync');
  const rested = evs(w, 'guest', 'rest')[0][2];
  check('T5 the guest asks (sync) once its bag has rested and 1500 ms have passed', !!first && first.t - rested >= 1470 && first.t - rested <= 1560 && syncs() - s0 <= 2, `${first && first.t - rested} ${syncs() - s0}`);
  w.mute.toGuest = false;
  w.advance(1100);
  const asked = syncs() - s0;
  check('T5 ...and keeps asking about every second', asked >= 2 && asked <= 6, `${asked}`);
  until(w, () => w.guest.phase !== 'fly', 4000);
  w.advance(200);
  check('T5 the answer puts the guest right: same match, same sim, its turn', w.guest.phase === 'throw' && converged(w) && w.guest.canThrow());
  const t0 = syncs();
  w.advance(4000);
  check('T5 and it stops asking', syncs() === t0);
}
{
  // The guest missed the host's throw message and the state: the next throw (or a lean state) shows it.
  const w = begin(makeWorld({ seed: 13 }));
  w.mute.toGuest = true;
  w.host.throwBag(shotOf(w.host, 'in'));
  until(w, () => w.host.phase === 'throw', 30000);
  w.mute.toGuest = false;
  const before = w.sent.length;
  // A lean state (nothing in the sim changed since the lost one): the guest sees its sim is not the host's.
  w.guest.onMessage({ t: 'zzz' });
  w.host.onMessage({ t: 'ready', e: 0, seat: 1 });
  w.advance(100);
  const lean = w.sent.slice(before).find((s) => s.from === 'host' && s.msg.t === 'state');
  check('T5 (setup) the host answered with a lean state (no sim)', !!lean && !lean.msg.sim && lean.msg.simTick > 0);
  w.advance(600);
  check('T5 a lean state the guest\'s sim does not match makes it ask for everything, and it ends level', w.sent.slice(before).some((s) => s.from === 'guest' && s.msg.t === 'sync') && converged(w) && w.guest.sim.bags.length === 1, `${w.guest.sim.bags.length}`);
  // The same guest, a throw message from the host that is ahead of it.
  const w2 = begin(makeWorld({ seed: 13 }));
  w2.mute.toGuest = true;
  w2.host.throwBag(shotOf(w2.host, 'in'));
  until(w2, () => w2.host.phase === 'throw', 30000);
  w2.mute.toGuest = false;
  const s0 = w2.sent.length;
  w2.host.match.turn = 0; // the host takes a second bag
  w2.host.throwBag(shotOf(w2.host, 'board'));
  w2.advance(200);
  check('T5 a throw from the host that is ahead of the guest\'s count makes the guest ask for everything', w2.sent.slice(s0).some((s) => s.from === 'guest' && s.msg.t === 'sync'));
}
{
  // The guest's own bag whose answer was lost is still scored once, the same on both.
  const w = begin(makeWorld({ seed: 12 }));
  w.host.throwBag(shotOf(w.host, 'board'));
  until(w, () => w.guest.canThrow(), 30000);
  w.advance(100);
  w.mute.toGuest = true;
  w.guest.throwBag(shotOf(w.guest, 'in'));
  until(w, () => w.host.phase === 'throw' && w.host.match.thrown === 2, 30000);
  w.advance(3000);
  w.mute.toGuest = false;
  until(w, () => converged(w) && w.guest.phase === 'throw', 30000);
  check('T5 a guest\'s own bag whose answer was lost is still counted once, the same on both', w.host.match.thrown === 2 && w.guest.match.thrown === 2 && w.host.sim.bags.length === 2 && converged(w));
}

// ---------------------------------------------------------------------------
// T6: a guest that arrives mid-flight, mid-count or mid-spin lands in step

{
  const w = begin(makeWorld({ seed: 14 }));
  const play = autoplay(w, mulberry32(77), 0.25, [], ['host', 'guest']);
  // Play until a bag has been in the air for 400 ms.
  let flyAt = 0;
  w.run(120000, () => {
    play();
    if (w.host.phase === 'fly' && !flyAt) flyAt = w.t;
    if (w.host.phase !== 'fly') flyAt = 0;
  }, () => w.host.phase === 'fly' && w.host.sim.moving && flyAt && w.t - flyAt > 400);
  check('T6 (setup) a bag in the air', w.host.phase === 'fly' && w.host.sim.moving);
  const g = w.newGuest();
  g.onPeer('joined');
  w.host.onPeer('joined');
  w.advance(150);
  check('T6 a guest joining mid-flight takes the bags and the phase and keeps running them', g.phase === 'fly' && g.sim.bags.length === w.host.sim.bags.length && g.match.thrown === w.host.match.thrown, `${g.phase} ${g.sim.bags.length}`);
  until(w, () => converged(w) && w.host.phase !== 'fly', 20000);
  w.advance(400);
  check('T6 ...and it ends level with the host: same sim, match, phase', converged(w), `${w.host.phase} ${g.phase}`);
}
{
  // Mid-count: the guest comes in while the round's count shows.
  const w = begin(makeWorld({ seed: 15 }));
  playRound(w, 'in', 'foul');
  w.advance(1000);
  check('T6 (setup) the round\'s count is showing', w.host.phase === 'count' && !!w.host.count && w.host.count.elapsed > 800);
  const g = w.newGuest();
  g.onPeer('joined');
  w.host.onPeer('joined');
  w.advance(150);
  const el = g.count && g.count.elapsed;
  check('T6 a guest joining mid-count takes the count where it stands, and raises the round once', g.phase === 'count' && el !== null && Math.abs(el - w.host.count.elapsed) < 100 && evs(w, 'guest', 'round').length === 1 && g.last && g.last.round === 1, `${g.phase} ${el}`);
  w.advance(COUNT_MS + SPIN_MS + 600);
  check('T6 after the count it clears and starts the next round level with the host', g.phase === 'throw' && converged(w) && g.match.round === 2 && g.sim.bags.length === 0 && evs(w, 'guest', 'cleared').length === 1, `${g.phase} ${g.match.round}`);
}
{
  // Mid-spin: the guest comes in while the table turns.
  const w = begin(makeWorld({ seed: 16 }));
  const play = autoplay(w, mulberry32(5), 0.3, []);
  w.run(120000, play, () => w.host.spinning);
  check('T6 (setup) the host is turning', w.host.spinning && w.host.phase === 'spin');
  w.advance(300);
  const g = w.newGuest();
  g.onPeer('joined');
  w.host.onPeer('joined');
  w.advance(100);
  check('T6 a guest joining mid-spin turns with the table (one spin event)', g.phase === 'spin' && g.spinning && evs(w, 'guest', 'spin').length === 1 && Math.abs(g.lane.angle - w.host.lane.angle) < 0.5, `${g.phase} ${g.spinning} ${g.lane.angle}/${w.host.lane.angle}`);
  until(w, () => w.host.phase === 'throw', 4000);
  w.advance(300);
  check('T6 and it ends level: both in the throw phase, facing the thrower, one turn event', w.host.phase === 'throw' && g.phase === 'throw' && g.facing === w.host.match.turn && converged(w) && evs(w, 'guest', 'turn').length === 1, `${g.phase} ${g.facing}`);
}
{
  // A guest's tab hidden for a long while: it is level again when it comes back.
  const w = begin(makeWorld({ seed: 17 }));
  w.host.throwBag(shotOf(w.host, 'in'));
  w.advance(100);
  w.skipGuest = true;
  w.advance(9000);
  w.skipGuest = false;
  w.advance(4000);
  check('T6 a guest that was not ticked for nine seconds is level when it ticks again', converged(w) && w.guest.phase === 'throw', `${w.guest.phase} ${w.host.phase}`);
  // The guest's table was asleep through a spin and a count.
  const w2 = begin(makeWorld({ seed: 18 }));
  playRound(w2, 'in', 'foul');
  w2.skipGuest = true;
  w2.advance(COUNT_MS + SPIN_MS + 2000);
  w2.skipGuest = false;
  w2.advance(4000);
  check('T6 a guest asleep through a whole count is level when it wakes (the next round)', converged(w2) && w2.guest.match.round === 2 && w2.guest.phase === 'throw' && w2.guest.sim.bags.length === 0, `${w2.guest.phase} ${w2.guest.match.round}`);
}
{
  // A throw that arrives while the table is still turning waits for the turn to end (both sides).
  const w = begin(makeWorld({ seed: 19 }));
  w.host.throwBag(shotOf(w.host, 'board'));
  until(w, () => w.host.phase === 'spin', 30000);
  const shot = cleanOf(shotOf(w.host, 'in'));
  check('T6 (setup) the host is about to turn to seat 1', w.host.phase === 'spin' && w.host.match.turn === 1 && w.host.facing === 0);
  // The guest's table finished turning a hair before the host's and throws: the host keeps it.
  w.host.onMessage({ t: 'throw', e: 0, n: w.host.match.thrown, shot });
  check('T6 the host holds a guest throw that comes mid-turn', w.host.sim.bags.length === 1 && w.host.phase === 'spin');
  until(w, () => w.host.phase !== 'spin', 4000);
  w.advance(20);
  check('T6 ...and runs it when the turn ends', w.host.sim.bags.length === 2 && w.host.sim.bags[1].owner === 1 && w.host.phase === 'fly', `${w.host.sim.bags.length} ${w.host.phase}`);
  until(w, () => w.host.phase === 'spin' && w.guest.phase === 'spin', 30000);
  // The same for the guest: the host's next throw arrives while the guest is still turning.
  const gn = w.guest.match.thrown;
  w.guest.onMessage({ t: 'throw', e: 0, n: gn, shot });
  w.advance(1);
  check('T6 the guest holds a host throw that comes mid-turn', w.guest.phase === 'spin' && w.guest.match.thrown === gn);
}

// ---------------------------------------------------------------------------
// T7: choosing bags

{
  const w = makeWorld({ seed: 21 });
  w.advance(100);
  check('T7 a fresh table is in the choose phase, nobody ready, different styles', w.host.phase === 'choose' && w.guest.phase === 'choose' && J(w.host.ready) === '[false,false]' && w.host.match.styles[0] !== w.host.match.styles[1] && !w.host.canThrow() && !w.guest.canThrow());
  check('T7 each device picks only its own seat', w.host.setStyle(2, 1) === false && w.guest.setStyle(2, 0) === false && w.host.setStyle(2) === true && w.host.match.styles[0] === 2);
  w.advance(100);
  check('T7 the guest hears it: seat 0 has style 2, a style event', w.guest.match.styles[0] === 2 && evs(w, 'guest', 'style').some((e) => e[1].seat === 0 && e[1].i === 2));
  check('T7 the other seat\'s style is refused (nothing changes, nothing is sent)', (() => {
    const n = w.sent.length;
    const ok = w.guest.setStyle(2);
    return ok === false && w.guest.match.styles[1] !== 2 && w.sent.length === n;
  })());
  check('T7 a style that does not exist is refused', w.guest.setStyle(BAG_STYLES.length) === false && w.guest.setStyle(-1) === false && w.guest.setStyle(1.5) === false);
  // Both pick the same style at once: the host's seat got there first, the guest is put right.
  w.host.setStyle(5);
  w.guest.setStyle(5);
  w.advance(400);
  check('T7 two seats picking the same style at once end with different styles, the same on both', w.host.match.styles[0] !== w.host.match.styles[1] && J(w.host.match.styles) === J(w.guest.match.styles) && w.host.match.styles[0] === 5, J([w.host.match.styles, w.guest.match.styles]));
  check('T7 the guest can pick another afterwards', w.guest.setStyle(1) === true && (w.advance(150), w.host.match.styles[1] === 1));
  w.guest.setReady();
  check('T7 a seat that is ready may not change its bags', w.guest.setStyle(3) === false);
  w.advance(150);
  check('T7 ready is heard, and the match waits for the other seat', w.host.ready[1] && w.host.phase === 'choose' && w.guest.phase === 'choose');
  check('T7 a throw is not possible while choosing', w.host.throwBag(shotOf(w.host, 'in')) === null && w.host.foul() === false);
  w.host.setReady();
  w.advance(150);
  check('T7 when every seat is ready the match begins on both: throw, a turn event each', w.host.phase === 'throw' && w.guest.phase === 'throw' && converged(w) && evs(w, 'host', 'turn').length === 1 && evs(w, 'guest', 'turn').length === 1);
  check('T7 and the choice is closed', w.host.setStyle(3) === false && w.host.setReady() === false);
}
{
  // Pass and play: one device, both seats in turn.
  const w = makeWorld({ mode: 'solo', seed: 22, players: 2, turns: true });
  const tb = w.host;
  check('T7 pass and play: choosing starts with seat 0', tb.phase === 'choose' && J(tb.ready) === '[false,false]');
  check('T7 pass and play: one device picks for each seat in turn', tb.setStyle(2, 0) === true && tb.setStyle(2, 1) === false && tb.setStyle(4, 1) === true && tb.match.styles[0] === 2 && tb.match.styles[1] === 4);
  tb.setReady(0);
  check('T7 pass and play: ready for seat 0 does not start it', tb.phase === 'choose' && J(tb.ready) === '[true,false]');
  tb.setReady(1);
  check('T7 pass and play: ready for seat 1 starts it', tb.phase === 'throw' && evs(w, 'host', 'turn').length === 1 && tb.facing === 0);
}
{
  // Against the computer: it takes the first free style after the person picks, and is ready at once.
  const w = makeWorld({ mode: 'solo', seed: 23, players: 2, turns: false, botSeat: 1 });
  const tb = w.host;
  check('T7 against the computer: it is ready from the start, the person is not', J(tb.ready) === '[false,true]' && tb.phase === 'choose');
  check('T7 the person may not pick for the computer', tb.setStyle(3, 1) === false && tb.setReady(1) === true && tb.phase === 'choose');
  tb.setStyle(1);
  check('T7 the person takes style 1: the computer steps aside to the first free one (0)', tb.match.styles[0] === 1 && tb.match.styles[1] === 0, J(tb.match.styles));
  tb.setStyle(0);
  check('T7 the person takes style 0: the computer takes 1', tb.match.styles[0] === 0 && tb.match.styles[1] === 1, J(tb.match.styles));
  tb.setStyle(4);
  check('T7 whatever the person takes, the computer has another', tb.match.styles[0] === 4 && tb.match.styles[1] === 0);
  tb.setReady(0);
  check('T7 the person ready: the match begins, the table does not turn', tb.phase === 'throw' && tb.facing === 0 && tb.still && tb.lane.angle === 0);
  // And the same when the person says ready without choosing.
  const w2 = makeWorld({ mode: 'solo', seed: 23, players: 2, turns: false, botSeat: 1 });
  w2.host.setReady(0);
  check('T7 ready without choosing: the computer has a different style', w2.host.phase === 'throw' && w2.host.match.styles[0] !== w2.host.match.styles[1]);
}
{
  // One player: only seat 0 is asked.
  const w = makeWorld({ mode: 'solo', seed: 24, players: 1 });
  const tb = w.host;
  check('T7 one player: only seat 0 is asked, seat 1 is ready already', J(tb.ready) === '[false,true]' && tb.setStyle(2, 1) === false && tb.setReady(1) === false && tb.setStyle(3) === true);
  tb.setReady();
  check('T7 one player: ready starts it', tb.phase === 'throw' && tb.match.styles[0] === 3 && tb.canThrow() && !tb.canThrow(1));
}
{
  // A rematch keeps styles and readiness and skips choosing (see also T2); again in choose does nothing.
  const w = makeWorld({ seed: 25 });
  w.advance(100);
  w.host.again();
  w.advance(100);
  check('T7 again while choosing does nothing', w.host.epoch === 0 && w.host.phase === 'choose' && w.guest.phase === 'choose');
}

// ---------------------------------------------------------------------------
// T8: again, from either side

/** Seat 0 holes out and seat 1 fouls until the match is over (two rounds), then the over phase shows. */
function finishMatch(w) {
  for (let i = 0; i < 4 && !w.host.match.over; i++) {
    playRound(w, 'in', 'foul');
    w.advance(COUNT_MS + SPIN_MS + 300);
  }
  return until(w, () => bothOver(w), 20000);
}
{
  const w = begin(makeWorld({ seed: 31 }));
  check('T8 (setup) a match played out', finishMatch(w));
  w.advance(3000);
  const e0 = w.host.epoch;
  const first = w.host.match.first;
  const styles = J(w.host.match.styles);
  w.host.again();
  w.advance(150);
  check('T8 host again: epoch + 1 on both, a new match, the other seat first, scores and bags cleared', w.host.epoch === e0 + 1 && w.guest.epoch === e0 + 1 && w.host.match.thrown === 0 && w.guest.match.thrown === 0 && w.host.match.round === 1 && J(w.host.match.scores) === '[0,0]' && w.host.sim.bags.length === 0 && w.guest.sim.bags.length === 0 && w.host.last === null && w.guest.last === null);
  w.advance(SPIN_MS + 300);
  check('T8 the other seat (1) throws first of the new match, the table faces it, styles kept, one restart event each', w.host.match.turn === 1 && w.guest.match.turn === 1 && w.host.facing === 1 && w.guest.facing === 1 && J(w.host.match.styles) === styles && evs(w, 'host', 'restart').length === 1 && evs(w, 'guest', 'restart').length === 1 && converged(w) && first !== undefined, `${w.host.phase} ${w.host.match.turn}`);
  // Again from the guest: it only asks.
  check('T8 (setup) a second match played out', finishMatch(w));
  w.advance(3000);
  const e1 = w.host.epoch;
  w.guest.again();
  check('T8 a guest\'s again changes nothing by itself', w.guest.epoch === e1 && w.guest.phase === 'over');
  w.advance(150);
  check('T8 ...the host does it and the guest follows', w.host.epoch === e1 + 1 && w.guest.epoch === e1 + 1 && w.guest.match.thrown === 0 && w.guest.phase !== 'over');
  w.advance(SPIN_MS + 300);
  check('T8 and the first thrower swaps back to seat 0, the table turns back, both level', w.host.match.first === 0 && w.host.facing === 0 && converged(w), `${w.host.match.first} ${w.host.facing}`);
  const e2 = w.host.epoch;
  w.guest.again(); // asked again mid-match (the guest knows the new epoch by now): the host starts yet another
  w.advance(150);
  check('T8 another again mid-match starts yet another', w.host.epoch === e2 + 1 && w.guest.epoch === e2 + 1);
  const e3 = w.host.epoch;
  w.host.onMessage({ t: 'again', e: e3 - 1 });
  check('T8 a stale again (an old epoch) is ignored', w.host.epoch === e3);
  w.advance(SPIN_MS + 300);
  check('T8 and the two end level', converged(w), `${w.host.phase} ${w.guest.phase}`);
}

// ---------------------------------------------------------------------------
// T9: a new picture or tuning waits for the bags

{
  const w = begin(makeWorld({ seed: 41 }));
  w.host.throwBag(shotOf(w.host, 'board'));
  w.advance(100);
  const newCfg = { ...CFG, H: 1100 };
  w.host.requestCfg(newCfg, { ...TUNE, gravity: 6.8 });
  let early = 0;
  const cfgEvents = () => evs(w, 'host', 'cfg').length;
  w.run(30000, () => {
    if (w.host.phase === 'fly') early += cfgEvents() + (w.host.cfg.H !== CFG.H ? 1 : 0);
  }, () => w.host.phase === 'throw' && cfgEvents() > 0);
  check('T9 a change asked for mid-flight waits through the flight', early === 0 && w.host.phase === 'throw');
  w.advance(500);
  check('T9 then it is applied once, on both devices, with the tuning, the camera and the zone', w.host.cfg.H === 1100 && w.guest.cfg.H === 1100 && w.host.tuning.gravity === 6.8 && w.guest.tuning.gravity === 6.8 && cfgEvents() === 1 && evs(w, 'guest', 'cfg').length === 1 && w.host.cam.L === 2 * 1100 + 83 && w.guest.cam.L === 2 * 1100 + 83 && J(w.host.cam) === J(makeCamera(newCfg, w.host.tuning, 'duo')) && w.host.zone.rackY < 0, `${w.host.cfg.H} ${cfgEvents()}`);
  check('T9 the bag that lay on the board stays where it lies, and the sims still match', w.host.sim.bags.length === 1 && sameSim(w) && w.host.sim.geo.holeR === w.guest.sim.geo.holeR);
  w.host.requestCfg(newCfg, { ...TUNE, gravity: 6.8 });
  w.advance(500);
  check('T9 asking for what is already there changes nothing', cfgEvents() === 1);
  w.guest.requestCfg({ ...CFG, H: 900 }, TUNE);
  w.advance(300);
  check('T9 a guest\'s requestCfg is ignored', w.guest.cfg.H === 1100 && w.host.cfg.H === 1100);
  // Hole size: the round's bags are cleared and the round starts again with the same thrower.
  const thrower = w.host.match.turn;
  const first = w.host.match.first;
  const scores = J(w.host.match.scores);
  const thrown = w.host.match.thrown;
  w.host.requestCfg(null, { ...w.host.tuning, holeR: 0.105 });
  w.advance(1500);
  check('T9 a different hole size clears the round\'s bags on both and starts the round again, with the round\'s first thrower, the same score, the count kept', w.host.sim.bags.length === 0 && w.guest.sim.bags.length === 0 && J(w.host.match.left) === '[4,4]' && w.host.match.turn === first && w.host.match.round === 1 && J(w.host.match.scores) === scores && w.host.match.thrown === thrown && w.guest.sim.geo.holeR === 0.105 && converged(w) && w.host.phase === 'throw' && thrower !== undefined, `${w.host.sim.bags.length} ${J(w.host.match.left)} ${w.host.phase}`);
  // A change in the over phase and in the choose phase.
  const w2 = makeWorld({ seed: 42 });
  w2.advance(100);
  w2.host.requestCfg({ ...CFG, H: 1000 }, TUNE);
  w2.advance(300);
  check('T9 a change is taken while choosing', w2.host.phase === 'choose' && w2.host.cfg.H === 1000 && w2.guest.cfg.H === 1000);
  begin(w2);
  finishMatch(w2);
  w2.advance(2000);
  w2.host.requestCfg({ ...CFG, H: 1050 }, TUNE);
  w2.advance(500);
  check('T9 and in the over phase', w2.host.phase === 'over' && w2.host.cfg.H === 1050 && w2.guest.cfg.H === 1050);
  const scale = w2.host.lane.scale;
  w2.guest.setView(500, 700);
  check('T9 setView changes this device\'s screen only', w2.guest.lane.scale === 500 / 820 && w2.host.lane.scale === scale);
}

// ---------------------------------------------------------------------------
// T10: one device: one player, pass and play, against the computer

{
  // One player: eight rounds of four bags, the table never turns, the seat is always 0.
  const w = makeWorld({ mode: 'solo', seed: 51, players: 1 });
  const tb = w.host;
  tb.setReady(0);
  const r = mulberry32(99);
  const fails = [];
  const play = autoplay(w, r, 0.4, fails, ['host'], true);
  const ended = w.run(900000, () => {
    play();
    if (tb.match.turn !== 0 || tb.facing !== 0 || tb.lane.angle !== 0 || tb.spinning) fails.push('turned');
  }, () => tb.phase === 'over');
  const R = rounds(w, 'host');
  check('T10 one player: eight rounds of four bags, always seat 0, the table never turns, no beat between bags', ended && fails.length === 0 && evs(w, 'host', 'spin').length === 0 && R.throws.length === SOLO_ROUNDS && R.throws.every((s) => s.length === 4 && s.every((x) => x === 0)), `${fails.slice(0, 2)} ${R.throws.map((s) => s.length)}`);
  check('T10 one player: still, players 1, no messages sent, the total is the sum of the rounds, no winner', tb.still && tb.players === 1 && w.sent.length === 0 && tb.match.winner === null && tb.match.scores[0] === tb.match.history.reduce((a, h) => a + h.net, 0) && tb.match.over);
  check('T10 one player: over once, a round event per round, a clear between them', evs(w, 'host', 'over').length === 1 && evs(w, 'host', 'round').length === SOLO_ROUNDS && evs(w, 'host', 'cleared').length === SOLO_ROUNDS - 1);
  check('T10 one player: after over, no throw', !tb.canThrow() && tb.throwBag(shotOf(tb, 'in')) === null);
  tb.again();
  w.advance(100);
  check('T10 one player: again starts afresh, seat 0, no spin, no choosing', tb.phase === 'throw' && tb.match.thrown === 0 && tb.match.round === 1 && tb.epoch === 1 && tb.canThrow() && evs(w, 'host', 'spin').length === 0);
}
{
  // Pass and play: two players, the table turns, the seat defaults to the one on turn.
  const w = makeWorld({ mode: 'solo', seed: 52, players: 2, turns: true });
  const tb = w.host;
  tb.setReady(0);
  tb.setReady(1);
  const r = mulberry32(100);
  const fails = [];
  const watch = watcher(w, fails);
  const seen = new Set();
  const play = autoplay(w, r, 0.4, fails, ['host']);
  const ended = w.run(900000, () => {
    watch();
    play();
    if (tb.phase === 'throw') seen.add(tb.match.turn);
  }, () => tb.phase === 'over');
  const R = rounds(w, 'host');
  const total = R.throws.reduce((n, s) => n + s.length, 0);
  check('T10 pass and play: a whole match, the table faces each thrower in turn', ended && fails.length === 0 && seen.size === 2 && R.throws.every((s) => s.length === 8), fails.slice(0, 3).join(';'));
  const spins = evs(w, 'host', 'spin').length;
  check('T10 pass and play: it turns before every bag but the first of the match', spins === total - 1 && tb.turns && !tb.still, `${spins} spins for ${total} throws`);
  check('T10 pass and play: over once, winner decided, no messages sent', evs(w, 'host', 'over').length === 1 && tb.match.winner !== null && w.sent.length === 0);
  tb.again();
  w.advance(50);
  const want = tb.match.turn;
  w.advance(SPIN_MS + 200);
  check('T10 pass and play: again, seat 1 first (seat 0 opened), and the table faces them', want === 1 && tb.phase === 'throw' && tb.facing === 1 && tb.lane.angle === Math.PI);
  check('T10 pass and play: the seat defaults to the one on turn; the other may not', tb.canThrow() === true && tb.canThrow(0) === false && tb.throwBag(shotOf(tb, 'in'), 0) === null && tb.foul(0) === false);
  check('T10 pass and play: either seat may throw when it is its turn', !!tb.throwBag(shotOf(tb, 'in'), 1));
}
{
  // Against the computer: two players, the table never turns, the runner plays seat 1.
  const w = makeWorld({ mode: 'solo', seed: 53, players: 2, turns: true /* ignored with a bot */, botSeat: 1 });
  const tb = w.host;
  tb.setReady(0);
  const r = mulberry32(101);
  const fails = [];
  let sawBot = false;
  const beats = [];
  let beatFrom = 0;
  const ended = w.run(900000, () => {
    if (tb.canThrow() && r() < 0.4) {
      const seat = tb.match.turn;
      if (seat === 1) sawBot = true;
      if (!toss(tb, pickKind(seat, r), undefined, r() - 0.5)) fails.push('throw refused');
    }
    if (tb.lane.angle !== 0 || tb.facing !== 0 || tb.spinning) fails.push('turned');
    if (tb.phase === 'spin' && !beatFrom) beatFrom = w.t;
    if (tb.phase !== 'spin' && beatFrom) {
      beats.push(w.t - beatFrom);
      beatFrom = 0;
    }
  }, () => tb.phase === 'over');
  check('T10 against the computer: a whole match, seats alternate, the table never turns and raises no spin', ended && sawBot && fails.length === 0 && evs(w, 'host', 'spin').length === 0 && !tb.turns, fails.slice(0, 3).join(';'));
  check('T10 against the computer: still, botSeat kept, every bag passed the turn through a 400 ms beat', tb.still && tb.botSeat === 1 && beats.length > 10 && beats.every((b) => b >= 380 && b <= 450), `${beats.length} beats ${Math.min(...beats).toFixed(0)}..${Math.max(...beats).toFixed(0)}`);
  tb.again();
  w.advance(100);
  check('T10 against the computer: again, the computer first, still no spin', tb.phase === 'spin' || tb.phase === 'throw');
  w.advance(600);
  check('T10 against the computer: ...then its turn, table unmoved', tb.phase === 'throw' && tb.match.turn === 1 && tb.facing === 0 && tb.lane.angle === 0 && evs(w, 'host', 'spin').length === 0 && w.sent.length === 0);
}

// ---------------------------------------------------------------------------
// T11: fouls

{
  const w = begin(makeWorld({ seed: 61 }));
  const bags0 = w.host.sim.bags.length;
  const ok = w.host.foul();
  check('T11 a foul uses the turn: no bag enters the sim, the bag is counted, the phase is fly, a foul event', ok === true && w.host.sim.bags.length === bags0 && w.host.match.thrown === 1 && w.host.match.left[0] === 3 && w.host.phase === 'fly' && evs(w, 'host', 'foul').length === 1 && evs(w, 'host', 'foul')[0][1].seat === 0 && w.host.match.fouls.length === 1);
  check('T11 and nobody may throw until it is over', !w.host.canThrow(0) && w.host.foul() === false);
  const t0 = w.t;
  until(w, () => w.host.phase !== 'fly', 5000);
  const dt = w.t - t0;
  until(w, () => w.host.phase === 'throw', 5000);
  check('T11 the flow goes on as after a rest: restMs later it is seat 1\'s turn (a turn event)', w.host.match.turn === 1 && w.host.phase === 'throw' && dt >= REST_MS - 30 && dt <= REST_MS + 50 && evs(w, 'host', 'turn').length === 2 && evs(w, 'host', 'rest').length === 0, `${dt}`);
  w.advance(SPIN_MS + 300);
  check('T11 the guest saw the foul, the same count, no bag, the same match and sim', w.guest.phase === 'throw' && evs(w, 'guest', 'foul').length === 1 && evs(w, 'guest', 'foul')[0][1].seat === 0 && w.guest.sim.bags.length === 0 && converged(w));
  // A guest foul.
  const gf = w.guest.foul();
  w.advance(REST_MS + SPIN_MS + 600);
  check('T11 a guest foul: counted by the host, seat 0 is up next, level', gf === true && w.host.match.thrown === 2 && w.host.match.turn === 0 && evs(w, 'host', 'foul').length === 2 && evs(w, 'host', 'foul')[1][1].seat === 1 && w.host.sim.bags.length === 0 && converged(w) && w.guest.phase === 'throw', `${w.host.match.thrown} ${w.host.phase} ${w.guest.phase}`);
  // A round with fouls scores them as 0 and still ends.
  playRound(w, 'foul', 'in');
  w.advance(500);
  const s = w.host.match.history[0];
  check('T11 fouled bags count 0 in the round (all of seat 0 fouled), the holes of seat 1 score, the fouls are remembered for the round', s.raw[0] === 0 && s.holes[1] >= 2 && w.host.last.round === 1 && w.host.match.fouls.length >= 3 && s.holes[0] === 0 && converged(w), J(s));
  // A foul in solo, and a whole round of them.
  const ws = makeWorld({ mode: 'solo', seed: 62, players: 1 });
  ws.host.setReady(0);
  for (let i = 0; i < 4; i++) {
    ws.host.foul();
    until(ws, () => ws.host.phase === 'throw' || ws.host.phase === 'count', 5000);
  }
  check('T11 solo: four fouls make a round that scores nothing, and the count shows', ws.host.phase === 'count' && ws.host.last.net === 0 && ws.host.match.scores[0] === 0 && ws.host.sim.bags.length === 0 && evs(ws, 'host', 'round').length === 1);
  // Not at the wrong time.
  const w2 = begin(makeWorld({ seed: 63 }));
  check('T11 a foul is refused out of turn, in the wrong phase and under calibration', w2.guest.foul() === false && (w2.host.setCalib(true), w2.host.foul()) === false);
}

// ---------------------------------------------------------------------------
// T12: the tick never loses time, never steps more than three seconds at once

{
  const w = makeWorld({ mode: 'solo', seed: 71, players: 1 });
  const tb = w.host;
  tb.setReady(0);
  w.advance(50);
  tb.throwBag(shotOf(tb, 'in'));
  const tick0 = tb.sim.tick;
  w.t += 100000; // a hidden tab: the next tick makes up at most three seconds
  tb.tick(w.t);
  const made = tb.sim.tick - tick0;
  check('T12 a tick after a long gap makes up at most three seconds of sim time', made <= 360 + 1 && made > 0, `${made} steps`);
  until(w, () => tb.phase === 'throw', 20000);
  check('T12 and the bag still comes to rest and the turn goes on', tb.phase === 'throw' && tb.match.thrown === 1 && tb.sim.bags.length === 1);
  // Two tables running the same bag from the same state end bit-identical, however the frames fall.
  const a = makeWorld({ mode: 'solo', seed: 72, players: 1 });
  const b = makeWorld({ mode: 'solo', seed: 73, players: 1 });
  for (const x of [a, b]) {
    x.host.setReady(0);
    x.advance(50);
    x.host.throwBag(shotOf(x.host, 'in', 0.2));
    until(x, () => x.host.phase === 'throw', 20000);
    x.host.throwBag(shotOf(x.host, 'board'));
    until(x, () => x.host.phase === 'throw', 20000);
  }
  check('T12 the same bags on two tables with different frame times give bit-identical sims', J(a.host.sim.getState()) === J(b.host.sim.getState()) && a.host.sim.bags.length === 2);
}

// ---------------------------------------------------------------------------
// T13: the breeze, the spin's timing, resync, applyState

{
  const w = begin(makeWorld({ seed: 81, wind: true }));
  const mism = [];
  const seen = new Set();
  const watch = () => {
    if (w.host.sim.wind !== w.host.match.wind || w.guest.sim.wind !== w.guest.match.wind) mism.push(w.t);
    if (w.host.phase === 'throw' && w.host.match.wind === w.guest.match.wind) seen.add(w.host.match.wind);
  };
  // Each round has its own breeze: record it at the start of every round.
  const per = [];
  for (let i = 0; i < 3 && !w.host.match.over; i++) {
    w.run(30000, watch, () => w.host.phase === 'throw' && w.guest.phase === 'throw');
    per.push(w.host.match.wind);
    playRound(w, 'in', 'foul');
    w.advance(COUNT_MS + SPIN_MS + 300);
  }
  const wmax = TUNE.windMax;
  check('T13 the breeze option rolls a wind each round: sim.wind equals match.wind on both, between 30% and 100% of the strongest, a new one each round', mism.length === 0 && per.length >= 2 && new Set(per).size === per.length && per.every((x) => Math.abs(x) >= 0.3 * wmax - 1e-9 && Math.abs(x) <= wmax + 1e-9), `${per.map((x) => x.toFixed(2))} ${mism.length}`);
  until(w, () => bothOver(w), 20000);
  w.advance(500);
  check('T13 and the two end level with it', converged(w) && w.host.match.windOn === true && w.guest.match.windOn === true);
  const off = begin(makeWorld({ seed: 82 }));
  playRound(off, 'in', 'foul');
  off.advance(COUNT_MS + SPIN_MS + 300);
  check('T13 with the option off the wind is always 0', off.host.match.wind === 0 && off.host.sim.wind === 0 && off.guest.sim.wind === 0 && off.host.match.windOn === false && off.host.match.round === 2);
}
{
  // The spin: both tables start and end together, delayed by the host's half round trip.
  const w = begin(makeWorld({ seed: 83, latHG: 60, latGH: 80 }));
  w.host.throwBag(shotOf(w.host, 'in'));
  until(w, () => w.host.phase === 'spin', 30000);
  const sp = evs(w, 'host', 'spin');
  const rest = evs(w, 'host', 'rest');
  check('T13 the spin event comes restMs after the rest, with the table\'s duration and the half round trip as its delay', sp.length === 1 && Math.abs(sp[0][2] - rest[0][2] - REST_MS) < 40 && sp[0][1].durMs === SPIN_MS && Math.abs(sp[0][1].delayMs - 70) < 30, J(sp.map((e) => [e[2] - rest[0][2], e[1]])));
  check('T13 the table has not started to turn yet (the delay), and nobody may throw', !w.host.spinning && w.host.phase === 'spin' && !w.host.canThrow(0) && !w.host.canThrow(1) && w.host.turnPending);
  w.advance(500);
  check('T13 500 ms later both tables are turning, inside the spin phase, still facing the old thrower', w.host.spinning && w.guest.spinning && w.host.facing === 0 && w.guest.facing === 0 && w.host.lane.angle > 0 && w.host.lane.angle < Math.PI);
  until(w, () => w.host.phase === 'throw' && w.guest.phase === 'throw', 4000);
  w.advance(100);
  check('T13 then both face seat 1, level, one turn event each for it', w.host.facing === 1 && w.guest.facing === 1 && w.host.lane.angle === Math.PI && w.guest.lane.angle === Math.PI && converged(w) && evs(w, 'guest', 'spin').length === 1 && evs(w, 'guest', 'turn').length === 2);
  const st1 = w.host.stateMsg();
  check('T13 a state in the throw phase carries no spin and no count', st1.spin === null && st1.count === null);
}
{
  const w = begin(makeWorld({ seed: 84 }));
  const before = w.sent.length;
  w.guest.resync();
  w.advance(150);
  check('T13 resync from the guest brings the host\'s cfg and a whole state', w.sent.slice(before).some((s) => s.from === 'host' && s.msg.t === 'state' && s.msg.sim) && w.sent.slice(before).some((s) => s.from === 'host' && s.msg.t === 'cfg' && s.msg.game === 'cornhole'));
  check('T13 a repeated cfg of the same picture does not rebuild it', evs(w, 'guest', 'cfg').length === 0);
  const adopted = evs(w, 'guest', 'adopt').length;
  w.guest.applyState(w.host.stateMsg());
  check('T13 applyState adopts a saved state and says so', evs(w, 'guest', 'adopt').length === adopted + 1);
  w.host.throwBag(shotOf(w.host, 'in'));
  w.advance(200);
  const sent = w.sent.length;
  w.guest.resync();
  check('T13 a guest running its own bag does not ask for everything mid-flight', w.sent.length === sent);
  w.host.onPeer('left');
  check('T13 peerAway follows the host\'s onPeer', w.host.peerAway === true && (w.host.onPeer('joined'), w.host.peerAway === false));
}

// ---------------------------------------------------------------------------
{
  // A phone: one device on a tall screen takes the screen's shape (CONTRACT 38.2); the table's camera is the tall one,
  // and a resize to the reference shape and back rebuilds it, as the runner does.
  const mk = (cfg) => createCornholeTable({ mode: 'solo', cfg, tuning: TUNE, view: { w: 375, h: 812 }, players: 1, turns: false, random: mulberry32(7), now: () => 0, on: () => {}, send: () => false });
  const ph = mk(soloWorld(812, 375));
  check('T12 a phone table: the camera is the tall one and the picture is the screen', ph.cam.tall > 0.99 && Math.abs(ph.cam.W - 375) < 1e-9 && Math.abs(ph.cam.L - 812) < 1e-9, `tall ${ph.cam.tall} ${ph.cam.W}x${ph.cam.L}`);
  const ip = mk(soloWorld(1180, 820));
  const ip0 = mk(SOLO_CFG);
  check('T12 an iPad table: the reference camera, exactly as before', ip.cam.tall === 0 && ip.cam.F === ip0.cam.F && ip.cam.ez === ip0.cam.ez && ip.zone.rackY === ip0.zone.rackY);
  const duo = createCornholeTable({ mode: 'host', cfg: { ...CFG }, tuning: TUNE, view: { w: CFG.W, h: CFG.H }, players: 2, turns: true, random: mulberry32(8), now: () => 0, on: () => {}, send: () => false });
  check('T12 two iPads: the duo camera, never tall', duo.cam.kind === 'duo' && duo.cam.tall === 0);
}


// ---------------------------------------------------------------------------
{
  // The scene (CONTRACT-scenes.md): three, one for both iPads, the host decides.
  check('S1 the scenes are Backyard, Beach, Cosmic, with the places they play in', J(LOOKS) === J(['Backyard', 'Beach', 'Cosmic']) && J(LOOK_PLACE) === J(['yard', 'beach', 'arcade']));
  check('S2 o.look in range wins over the saved one', startLook({ look: 2 }, 1) === 2 && startLook({ look: 0 }, 2) === 0 && startLook({ look: 1, place: 'arcade' }, 0) === 1);
  check('S3 no look: the old place maps over (yard 0, beach 1, arcade 2), then the saved one', startLook({ place: 'beach' }, 2) === 1 && startLook({ place: 'arcade' }, 0) === 2 && startLook({ place: 'yard' }, 2) === 0 && startLook({}, 1) === 1 && lookOfPlace('x') === 0);
  check('S4 a look out of range or junk is not taken (the saved one, or 0)', startLook({ look: 3 }, 1) === 1 && startLook({ look: -1 }, undefined) === 0 && startLook({ look: 1.5 }, 'x') === 0 && startLook(undefined, null) === 0);

  // the scene travels in cfg: the guest that joins takes the host's
  const w = makeWorld({ look: 2, guestLook: 0 });
  check('S5 the host starts in the scene it was given, the guest in its own until told', w.host.look === 2 && w.guest.look === 0);
  w.host.sync();
  w.advance(200);
  const cfgSent = w.sent.filter((e) => e.from === 'host' && e.msg.t === 'cfg').pop();
  check('S6 the host\'s cfg carries look (and place, for an older peer)', cfgSent && cfgSent.msg.look === 2 && cfgSent.msg.place === 'arcade', J(cfgSent && cfgSent.msg.look));
  check('S7 the guest takes the host\'s scene from cfg and says so', w.guest.look === 2 && evs(w, 'guest', 'look').length === 1 && evs(w, 'guest', 'look')[0][1].look === 2, `guest ${w.guest.look}`);
  check('S8 a table made with only the old place starts in that scene', createCornholeTable({ mode: 'solo', cfg: SOLO_CFG, tuning: TUNE, players: 1, place: 'beach', now: () => 0, on: () => {}, send: () => false }).look === 1);

  // a guest's choice reaches the host, which applies it and tells both
  begin(w);
  const stateNoWind = () => { const m = w.host.match.getState(); delete m.windOn; return J({ sim: w.host.sim.getState(), match: m, phase: w.host.phase, facing: w.host.facing }); };
  const before = stateNoWind();
  const windNow = w.host.match.wind;
  const asked = w.guest.askLook(1);
  check('S9 a guest asks; nothing changes on the guest until the host says so', asked === true && w.guest.look === 2);
  w.advance(300);
  check('S10 the host applied it and both ended on the same scene', w.host.look === 1 && w.guest.look === 1, `host ${w.host.look} guest ${w.guest.look}`);
  check('S11 each table said so once', evs(w, 'host', 'look').length === 1 && evs(w, 'guest', 'look').length === 2);
  check('S12 a scene change moves nothing: the same sim, match, phase and facing (the breeze setting aside)', stateNoWind() === before);
  check('S12b the breeze setting follows the scene (on in Beach), the round in play keeps its wind', w.host.match.windOn === true && w.host.match.wind === windNow);
  w.host.setLook(2);
  check('S12c back in Cosmic the breeze setting is off, the round in play keeps its wind', w.host.match.windOn === false && w.host.match.wind === windNow);
  check('S13 the guest\'s own table is unchanged too', J(w.guest.sim.getState()) === J(w.host.sim.getState()) && w.guest.phase === w.host.phase);
  check('S14 an out-of-range ask is not sent, and a host\'s askLook is refused', w.guest.askLook(3) === false && w.guest.askLook(-1) === false && w.host.askLook(0) === false);
  // the host's own choice goes to the guest at once, also mid-flight
  w.host.throwBag(shotOf(w.host, 'board'));
  w.advance(120);
  const flying = w.host.phase === 'fly';
  check('S15 the host chooses a scene in mid-flight: it applies at once and the guest follows', w.host.setLook(0) === true && (w.advance(200), w.host.look === 0 && w.guest.look === 0) && flying);
  until(w, () => converged(w), 20000);
  check('S16 the throw is not disturbed: the two tables still agree after it', converged(w));
  check('S17 a guest cannot set it itself, and a scene that is none is refused', w.guest.setLook(1) === false && w.host.setLook(7) === false && w.host.look === 0);
  // a late guest (a reconnect) gets it from the host's cfg
  w.host.setLook(2);
  w.advance(200);
  const late = w.newGuest();
  w.host.onPeer('joined');
  w.advance(300);
  check('S18 a guest that joins late takes the scene from the host', late.look === 2 && w.host.look === 2, `late ${late.look}`);
  // the one-device table applies at once
  const one = makeWorld({ mode: 'solo', look: 1 });
  check('S19 one device: setLook applies at once and says so', one.host.look === 1 && one.host.setLook(2) === true && one.host.look === 2 && evs(one, 'host', 'look').length === 1);
  check('S20 the same scene again says nothing', (one.host.setLook(2), evs(one, 'host', 'look').length === 1));
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
