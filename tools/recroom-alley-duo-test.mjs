// Headless test for the alley roller's two-iPad table (public/recroom/games/alley/table.js):
// a host table and a guest table run against each other with a fake clock and a fake link.
// Run: node tools/recroom-alley-duo-test.mjs
import { createAlleyTable, HOLD_MS, SPIN_MS } from '../public/recroom/games/alley/table.js';
import { TUNING, sanitizeTuning } from '../public/recroom/games/alley/tuning.js';
import { createSim, DT } from '../public/recroom/games/alley/sim.js';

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
const VIEW = { w: CFG.W, h: CFG.H };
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
 * Two tables (or one, in solo) on a fake clock and a fake link. The link keeps
 * messages in order, as the real one does, whatever the delay.
 * opt: { mode, seed, latHG, latGH, jitter }
 */
function makeWorld(opt = {}) {
  const seed = opt.seed ?? 1;
  const w = {
    t: 0,
    queue: [],
    seq: 0,
    sent: [], // every message ever sent: { from, msg }
    ev: { host: [], guest: [] }, // [type, data, t]
    lat: { toGuest: opt.latHG ?? 40, toHost: opt.latGH ?? 40 },
    lastAt: { toGuest: 0, toHost: 0 },
    linkUp: true,
    mute: { toGuest: false, toHost: false }, // a direction that silently loses everything sent
    guestSeesHost: true,
    rng: mulberry32(seed * 7 + 3), // frame lengths
    host: null,
    guest: null,
  };
  const solo = opt.mode === 'solo';
  function make(role) {
    const mode = solo ? 'solo' : role;
    return createAlleyTable({
      mode,
      cfg: { ...CFG },
      tuning: TUNE,
      view: VIEW,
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
    w.host.onPeer('joined'); // as the app does when the guest connects
  }
  /** Throw the guest away and build a new one from nothing (a reload). */
  w.newGuest = () => {
    w.ev.guest = [];
    w.guest = make('guest');
    return w.guest;
  };
  /** The link breaks: whatever was in flight is lost. */
  w.cut = () => {
    w.linkUp = false;
    w.guestSeesHost = false;
    w.queue.length = 0;
    w.host.onPeer('left');
  };
  w.restore = () => {
    w.linkUp = true;
    w.guestSeesHost = true;
    w.host.onPeer('joined');
    w.guest.onPeer('joined');
  };
  function deliver() {
    w.queue.sort((a, b) => a.at - b.at || a.seq - b.seq);
    while (w.queue.length && w.queue[0].at <= w.t + 1e-9) {
      const m = w.queue.shift();
      const rx = w[m.to];
      if (rx) rx.onMessage(m.msg);
    }
  }
  // Uneven frames: 6 to 25 ms.
  w.step = () => {
    w.t += 6 + w.rng() * 19;
    deliver();
    for (const r of ['host', 'guest']) if (w[r]) w[r].tick(w.t);
  };
  w.advance = (ms) => {
    const end = w.t + ms;
    while (w.t < end) w.step();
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

const evs = (w, role, type) => w.ev[role].filter((e) => e[0] === type);
const isOver = (w) => w.host.phase === 'over' && (!w.guest || w.guest.phase === 'over');
const idle = (w) => w.queue.length === 0 && ['host', 'guest'].every((r) => !w[r] || (!w[r].sim.moving && !w[r].spinning));

/** What a roll message carried, to check the stamp: the table's sim.tick when the ball entered. */
function randomShot(tb, rng) {
  const g = tb.sim.geo;
  return {
    x: g.x0 + 40 + rng() * (g.x1 - g.x0 - 80),
    y: g.nearFoulY,
    vx: (rng() - 0.5) * 600,
    vy: -(800 + rng() * 2400),
  };
}

/** The coin and the whole lever at once, for scenarios that are about something else. True when it made the innings ready. */
function prepNow(tb) {
  if (!tb.canPrep()) return false;
  tb.coin();
  tb.rack(tb.match.game.balls);
  return tb.match.ready;
}

/**
 * One frame of a roller working the coin and the lever with random timing: the coin on one frame,
 * then a ball or two a frame at most.
 */
function prepStep(tb, rng, p = 0.5) {
  if (!tb.canPrep() || rng() >= p) return;
  if (!tb.match.prep.coin) tb.coin();
  else tb.rack(tb.match.prep.racked + 1 + (rng() < 0.3 ? 1 : 0));
}

/** A per-frame hook that only does the coin and the lever, for the devices in `roles`. */
function prepper(w, rng, roles) {
  return () => {
    for (const r of roles) if (w[r]) prepStep(w[r], rng);
  };
}

/**
 * Per-frame player: any device that may prep works the coin and the lever, and any device that may
 * roll rolls with probability `p` a frame, and checks that the ball is in its own sim, at the tick
 * it will be stamped with, before roll() returns (T2).
 */
function autoplay(w, rng, p, fails, roles = ['host', 'guest'], shotFn = randomShot) {
  return () => {
    for (const r of roles) {
      const tb = w[r];
      if (!tb) continue;
      prepStep(tb, rng);
      if (!tb.canRoll() || rng() >= p) continue;
      const tick = tb.sim.tick;
      const before = w.sent.length;
      const ball = tb.roll(shotFn(tb, rng));
      if (!ball) {
        fails.push(`${r}: canRoll() but roll() returned null`);
        continue;
      }
      const msg = w.sent.slice(before).find((s) => s.from === r && s.msg.t === 'roll');
      if (!tb.sim.balls.includes(ball) || tb.sim.tick !== tick) fails.push(`${r}: ball not in sim at roll()`);
      if (tb.mode !== 'solo' && w.linkUp && (!msg || msg.msg.k !== tick)) fails.push(`${r}: roll stamped ${msg && msg.msg.k}, tick ${tick}`);
    }
  };
}

/** Every frame: the follower's lag behind the driver (ticks) and how long it sat at `safe`. */
function probe() {
  const p = { max: 0, sum: 0, n: 0, ahead: 0, pastSafe: 0, stallMax: 0, since: 0, hist: [] };
  p.step = (w) => {
    const t = [w.host, w.guest];
    const drv = t.find((x) => x.driving && x.sim.moving);
    const fol = t.find((x) => x !== drv);
    if (!drv || !fol || !fol.sim.moving) {
      p.since = 0;
      return;
    }
    const lag = drv.sim.tick - fol.sim.tick;
    if (lag < 0) p.ahead++;
    if (fol.sim.tick > fol.safe) p.pastSafe++;
    p.max = Math.max(p.max, lag);
    p.sum += lag;
    p.n++;
    if (fol.sim.tick >= fol.safe) {
      if (!p.since) p.since = w.t;
      p.stallMax = Math.max(p.stallMax, w.t - p.since);
    } else p.since = 0;
  };
  return p;
}

/** The holes of every ball a device scored, by ball id. */
const holes = (w, role) => evs(w, role, 'score').map((e) => [e[1].id, e[1].hole, e[1].value, e[1].seat]).sort((a, b) => a[0] - b[0]);
const innings = (w, role) => evs(w, role, 'inning').map((e) => [e[1].seat, e[1].score, e[1].total]);
const sameMatch = (w) => J(w.host.match.getState()) === J(w.guest.match.getState());
const sameSim = (w) => J(w.host.sim.getState()) === J(w.guest.sim.getState());

// ---------------------------------------------------------------------------
// T1: 100 complete games

function playGame(seed) {
  const r = mulberry32(seed * 104729 + 17);
  const latHG = 20 + Math.floor(r() * 231);
  const latGH = 20 + Math.floor(r() * 231);
  const p = 0.01 + r() * 0.3; // per frame: from one ball every 1.6 s to rapid fire
  const w = makeWorld({ seed, latHG, latGH });
  const fails = [];
  const pr = probe();
  const play = autoplay(w, r, p, fails);
  const ended = w.run(900000, () => {
    pr.step(w);
    play();
  }, () => isOver(w));
  w.advance(3000);
  const problems = [...fails];
  if (!ended) problems.push('did not finish');
  if (J(holes(w, 'host')) !== J(holes(w, 'guest'))) problems.push(`holes differ: ${J(holes(w, 'host'))} vs ${J(holes(w, 'guest'))}`);
  if (J(innings(w, 'host')) !== J(innings(w, 'guest'))) problems.push('inning totals differ');
  if (!sameMatch(w)) problems.push('final match differs');
  if (!sameSim(w)) problems.push('final sim differs');
  if (w.host.match.winner !== w.guest.match.winner) problems.push('winner differs');
  if (w.host.epoch !== w.guest.epoch || w.host.gen !== w.guest.gen) problems.push('epoch/gen differ');
  if (pr.ahead || pr.pastSafe) problems.push(`follower ahead ${pr.ahead}, past safe ${pr.pastSafe}`);
  if (w.host.gen !== 0) problems.push(`host took over (gen ${w.host.gen}) on a healthy link`);
  if (w.sent.some((s) => s.from === 'guest' && s.msg.t === 'sync')) problems.push('guest asked for a sync on a healthy link');
  // The follower's own tally of a run agrees with the host's rules (not just the adopted state).
  const own = evs(w, 'guest', 'inning').length;
  if (own !== evs(w, 'host', 'inning').length) problems.push('inning counts differ');
  const spins = (role) => evs(w, role, 'spin').length;
  const n = evs(w, 'host', 'inning').length;
  if (spins('host') !== n - 1 || spins('guest') !== n - 1) problems.push(`spins ${spins('host')}/${spins('guest')} for ${n} runs`);
  // The coin and the lever: both devices saw one coin and one full lever per main innings, alike.
  const prepLog = (role) => w.ev[role].filter((e) => e[0] === 'coin' || e[0] === 'rack' || e[0] === 'ready').map((e) => [e[0], e[1].seat, e[1].n]);
  const mains = 2;
  if (evs(w, 'host', 'coin').length !== mains || evs(w, 'guest', 'coin').length !== mains) problems.push(`coins ${evs(w, 'host', 'coin').length}/${evs(w, 'guest', 'coin').length}`);
  if (evs(w, 'host', 'ready').length !== mains || evs(w, 'guest', 'ready').length !== mains) problems.push('ready events differ from two');
  if (J(prepLog('host')) !== J(prepLog('guest'))) problems.push(`prep events differ: ${J(prepLog('host'))} vs ${J(prepLog('guest'))}`);
  if (evs(w, 'host', 'coin').filter((e) => e[1].local).length + evs(w, 'guest', 'coin').filter((e) => e[1].local).length !== mains) problems.push('each coin should be local on exactly one device');
  // Lag stays inside the link delay plus the start buffer, with room for a burst of frames.
  const bound = Math.ceil(((Math.max(latHG, latGH) + 350) * 120) / 1000) + 20;
  if (pr.max > bound) problems.push(`lag ${pr.max} ticks over ${bound}`);
  return { seed, latHG, latGH, p, problems, lag: pr.max, innings: n };
}

function scenarioHundredGames() {
  const seeds = [];
  let bad = 0;
  let maxLag = 0;
  let tieGames = 0;
  const t0 = Date.now();
  for (let seed = 1; seed <= 100; seed++) {
    const g = playGame(seed);
    seeds.push(seed);
    maxLag = Math.max(maxLag, g.lag);
    if (g.innings > 2) tieGames++;
    if (g.problems.length) bad++;
    check(
      `T1 seed ${seed} (delay ${g.latHG}/${g.latGH} ms, ${g.innings} runs, lag ${g.lag}): both devices agree`,
      g.problems.length === 0,
      `replay with playGame(${seed}): ${g.problems.slice(0, 3).join('; ')}`,
    );
  }
  console.log(`seeds 1..100, ${((Date.now() - t0) / 1000).toFixed(1)} s, ${tieGames} games went to a tie-break, max lag ${maxLag} ticks`);
  check('T1 all 100 games agreed', bad === 0, `${bad} games failed`);
}

// ---------------------------------------------------------------------------
// Follower lag at fixed delays

function scenarioLag() {
  for (const lat of [20, 100, 250]) {
    let max = 0;
    let sum = 0;
    let n = 0;
    let stall = 0;
    let syncs = 0;
    let taken = 0;
    let ok = true;
    for (let seed = 1; seed <= 3; seed++) {
      const w = makeWorld({ seed: 500 + seed, latHG: lat, latGH: lat });
      const r = mulberry32(seed * 31);
      const pr = probe();
      const play = autoplay(w, r, 0.12, []);
      w.run(900000, () => {
        pr.step(w);
        play();
      }, () => isOver(w));
      max = Math.max(max, pr.max);
      sum += pr.sum;
      n += pr.n;
      stall = Math.max(stall, pr.stallMax);
      syncs += w.sent.filter((s) => s.msg.t === 'sync').length;
      taken += w.host.gen;
      ok = ok && isOver(w) && sameMatch(w) && pr.ahead === 0 && pr.pastSafe === 0;
    }
    console.log(
      `lag at ${lat} ms: max ${max} ticks (${((max * 1000) / 120).toFixed(0)} ms), mean ${(sum / n).toFixed(1)} ticks, longest wait at safe ${stall.toFixed(0)} ms, syncs ${syncs}, takeovers ${taken}`,
    );
    check(`lag ${lat} ms: games finish in agreement, never ahead of the driver or past safe`, ok);
    check(`lag ${lat} ms: no stall (no sync asked, no takeover, no wait at safe over 1 s)`, syncs === 0 && taken === 0 && stall < 1000, `${syncs} ${taken} ${stall}`);
  }
}

// ---------------------------------------------------------------------------
// Turns, spin, tie, rematch

/** Lone straight shots on a fresh sim: the value each release speed scores (0 = came back, or fell short into the trough, which scores 0). */
function shotLibrary() {
  const geo = createSim(CFG, TUNE).geo;
  const valueAt = (v) => {
    const sim = createSim(CFG, TUNE);
    sim.shoot({ x: geo.W / 2, y: geo.nearFoulY, vx: 0, vy: -v });
    let value = 0;
    for (let i = 0; i < 20 / DT && sim.moving; i++) for (const e of sim.step()) if (e.type === 'score') value = e.value;
    return value;
  };
  const troughAt = (v) => {
    const sim = createSim(CFG, TUNE);
    sim.shoot({ x: geo.W / 2, y: geo.nearFoulY, vx: 0, vy: -v });
    let hit = false;
    for (let i = 0; i < 20 / DT && sim.moving; i++) for (const e of sim.step()) if (e.type === 'score' && e.hole === 'trough' && e.value === 0) hit = true;
    return hit;
  };
  let zero = null;
  let low = null;
  let high = null;
  let mid = null;
  for (let v = 600; v <= 3200; v += 25) {
    const val = valueAt(v);
    if (zero === null && troughAt(v)) zero = v;
    if (val === 10 && low === null) low = v;
    if (val >= 20 && mid === null) mid = v;
    if (val >= 50 && high === null) high = v;
  }
  return { geo, zero, low, mid, high };
}

/** A lone ball at a time, `v` chosen by `pick(seat, k)`; used where two players must score alike. */
function sequentialPlayer(w, pick, counters) {
  return () => {
    for (const r of ['host', 'guest']) {
      const tb = w[r];
      prepNow(tb);
      if (!tb.canRoll() || tb.sim.moving) continue;
      const g = tb.sim.geo;
      const seat = tb.localSeat();
      const k = (counters[seat] = (counters[seat] || 0) + 1);
      tb.roll({ x: g.W / 2, y: g.nearFoulY, vx: 0, vy: -pick(seat, k, tb) });
    }
  };
}

function scenarioTieBreak() {
  const lib = shotLibrary();
  check('library: a straight shot scores 10, another 50 or more, a short one falls in the trough for 0', lib.low !== null && lib.high !== null && lib.zero !== null && lib.zero < lib.low, J(lib));
  const w = makeWorld({ seed: 21, latHG: 60, latGH: 60 });
  const first = w.host.match.first;
  const counters = {};
  // Both players roll the same ball every time, so the totals are level, until the third tie ball.
  const pick = (seat, k, tb) => {
    const tieBall = k - 9; // 1.. once the nine are done
    if (tieBall >= 3 && seat === first) return lib.high;
    if (tieBall >= 3) return lib.low;
    return lib.mid;
  };
  const ended = w.run(900000, sequentialPlayer(w, pick, counters), () => isOver(w));
  w.advance(2000);
  const ties = (r) => evs(w, r, 'tie').length;
  check('tie: the match ends on both devices', ended && w.host.match.stage === 'over' && w.guest.match.stage === 'over');
  check('tie: three tie events, the same on both devices (main round tied, then two tied pairs)', ties('host') === 3 && ties('guest') === 3, `${ties('host')} ${ties('guest')}`);
  const turnSeats = (r) => evs(w, r, 'turn').map((e) => e[1].seat);
  const expect = [1 - first, first, 1 - first, first, 1 - first, first, 1 - first];
  check('tie: the first roller leads every pair and the rolls alternate', J(turnSeats('host')) === J(expect) && J(turnSeats('guest')) === J(expect), `${J(turnSeats('host'))} ${J(turnSeats('guest'))}`);
  check('tie: 8 runs (two of nine balls, then three pairs of one)', evs(w, 'host', 'inning').length === 8 && evs(w, 'guest', 'inning').length === 8);
  const rolls = (r) => evs(w, r, 'roll').length;
  check('tie: 24 balls rolled on each device (18 + 6 tie balls)', rolls('host') === 24 && rolls('guest') === 24, `${rolls('host')} ${rolls('guest')}`);
  check('tie: the winner is the seat that rolled the high tie ball, on both devices', w.host.match.winner === first && w.guest.match.winner === first, `${w.host.match.winner} ${w.guest.match.winner} first ${first}`);
  check('tie: totals differ at the end and are the same on both devices', w.host.match.scores[0] !== w.host.match.scores[1] && sameMatch(w));
  const prepEv = (r, t) => evs(w, r, t).length;
  check('tie: the coin and the lever were needed only for the two main runs (two coins, two ready), on both devices', prepEv('host', 'coin') === 2 && prepEv('guest', 'coin') === 2 && prepEv('host', 'ready') === 2 && prepEv('guest', 'ready') === 2, J([prepEv('host', 'coin'), prepEv('guest', 'coin'), prepEv('host', 'ready'), prepEv('guest', 'ready')]));
  check('tie: one over event each', evs(w, 'host', 'over').length === 1 && evs(w, 'guest', 'over').length === 1);
  check('tie: one table turn per run: spins are runs minus one', evs(w, 'host', 'spin').length === 7 && evs(w, 'guest', 'spin').length === 7);
  return w;
}

function scenarioSpinTogether() {
  const w = makeWorld({ seed: 33, latHG: 80, latGH: 80 });
  const r = mulberry32(5);
  const play = autoplay(w, r, 0.2, []);
  // Sample the angle a few times mid-spin on both devices.
  let samples = 0;
  let worst = 0;
  w.run(900000, () => {
    play();
    if (w.host.spinning && w.guest.spinning) {
      samples++;
      worst = Math.max(worst, Math.abs(w.host.lane.angle - w.guest.lane.angle));
    }
  }, () => isOver(w));
  const starts = (role) => evs(w, role, 'spin').map((e) => e[2] + e[1].delayMs);
  const sh = starts('host');
  const sg = starts('guest');
  const diffs = sh.map((t, i) => Math.abs(t - sg[i]));
  check('spin: both tables turn together (start times within 60 ms)', sh.length > 0 && sh.length === sg.length && diffs.every((d) => d < 60), J(diffs));
  check('spin: the turn events come within 60 ms of each other', evs(w, 'host', 'turn').every((e, i) => Math.abs(e[2] - evs(w, 'guest', 'turn')[i][2]) < 60));
  check('spin: the angle on the two devices stays within 0.4 rad while turning', samples > 10 && worst < 0.4, `${samples} samples, worst ${worst.toFixed(3)}`);
  check('spin: lasts SPIN_MS and the angle ends at 0 or pi for the seat rolling', Math.abs(w.host.lane.angle - (w.host.facing === 0 ? 0 : Math.PI)) < 1e-9 && SPIN_MS === 1000);
  check('hold: the score holds HOLD_MS after the last ball', HOLD_MS === 1400);
  const gaps = [];
  evs(w, 'host', 'inning').forEach((e, i) => {
    const next = [...evs(w, 'host', 'spin'), ...evs(w, 'host', 'over')].find((x) => x[2] > e[2] && true);
    if (next) gaps.push(next[2] - e[2]);
  });
  check('hold: the next spin (or the end) comes at least HOLD_MS later', gaps.length > 0 && gaps.every((g) => g >= HOLD_MS - 1), J(gaps.slice(0, 4)));
}

function scenarioRematch() {
  const w = makeWorld({ seed: 44, latHG: 70, latGH: 70 });
  const r = mulberry32(8);
  const play = autoplay(w, r, 0.15, []);
  w.run(900000, play, () => isOver(w));
  w.advance(1500);
  const first0 = w.host.match.first;
  const e0 = w.host.epoch;
  // A stale `again` (an old epoch) does nothing.
  w.host.onMessage({ t: 'again', e: e0 - 1 });
  check('rematch: a stale again is ignored', w.host.epoch === e0 && w.host.phase === 'over');
  w.guest.again(); // the guest asks; the host does it
  w.advance(1500);
  check('rematch: the guest can ask for it and both tables start the next match', w.host.epoch === e0 + 1 && w.guest.epoch === e0 + 1, `${w.host.epoch} ${w.guest.epoch}`);
  check('rematch: the seat that rolled second goes first', w.host.match.first === 1 - first0 && w.guest.match.first === 1 - first0, `${first0} -> ${w.host.match.first}`);
  check('rematch: fresh scores and gen on both', J(w.host.match.scores) === '[0,0]' && sameMatch(w) && w.host.gen === 0 && w.guest.gen === 0);
  check('rematch: restart event on both', evs(w, 'host', 'restart').length === 1 && evs(w, 'guest', 'restart').length === 1);
  const roller = w.host.match.turn === 0 ? w.host : w.guest;
  w.advance(1200); // the table turns if it has to
  check('rematch: both need the coin and the lever again', J(w.host.match.prep) === '{"coin":false,"racked":0}' && J(w.guest.match.prep) === '{"coin":false,"racked":0}' && w.host.match.inning === 0 && !roller.canRoll() && roller.canPrep(), J([w.host.match.prep, w.guest.match.prep]));
  const first1 = w.host.match.first;
  const aEnded = w.run(900000, play, () => isOver(w));
  w.advance(1500);
  check('rematch: the second match plays out in agreement', aEnded && sameMatch(w) && sameSim(w) && J(holes(w, 'host')) === J(holes(w, 'guest')));
  w.host.again();
  w.advance(1500);
  check('rematch: the host can ask too, and the first seat alternates again', w.host.epoch === e0 + 2 && w.guest.epoch === e0 + 2 && w.host.match.first === 1 - first1 && w.guest.match.first === 1 - first1);
  check('rematch: the table faces the first seat (spun if it had to)', w.host.facing === w.host.match.turn && w.guest.facing === w.guest.match.turn);
  const cEnded = w.run(900000, play, () => isOver(w));
  w.advance(1500);
  check('rematch: the third match also agrees', cEnded && sameMatch(w) && J(holes(w, 'host')) === J(holes(w, 'guest')));
}

// ---------------------------------------------------------------------------
// The link breaks

/** Run until it is `seat`'s run and that device has `n` balls moving. */
function toRapid(w, seat, n, r) {
  const roles = [seat === 0 ? 'host' : 'guest'];
  const rolled = { n: 0 };
  const shot = (tb) => randomShot(tb, r);
  const hook = () => {
    const tb = w[roles[0]];
    prepNow(tb);
    if (tb.canRoll() && (tb.sim.balls.length < n || tb.sim.balls.length === 0) && rolled.n < n) {
      if (tb.roll(shot(tb))) rolled.n++;
    }
  };
  // The other device plays its own runs normally.
  const other = autoplay(w, r, 0.2, [], [seat === 0 ? 'guest' : 'host']);
  w.run(900000, () => {
    other();
    if (w.host.phase === 'roll' && w.host.match.turn === seat && w[roles[0]].match.turn === seat) hook();
  }, () => rolled.n >= n && w[roles[0]].sim.moving);
  return rolled.n;
}

function finishAndCompare(label, w, r, lastSeat) {
  const play = autoplay(w, r, 0.15, []);
  const ended = w.run(900000, play, () => isOver(w));
  w.advance(3000);
  check(`${label}: the match finishes on both devices`, ended);
  check(`${label}: the same match state, sim and winner at the end`, sameMatch(w) && sameSim(w) && w.host.match.winner === w.guest.match.winner && w.host.epoch === w.guest.epoch && w.host.gen === w.guest.gen, J([sameMatch(w), sameSim(w)]));
}

function scenarioGuestDrops() {
  const w = makeWorld({ seed: 60, latHG: 50, latGH: 50 });
  const r = mulberry32(60);
  const n = toRapid(w, 1, 3, r);
  check('guest drops: three balls are moving on the guest', n === 3 && w.guest.sim.balls.length > 0, `${n}`);
  w.advance(100); // some of the rolls have reached the host
  // Rolls the guest has sent that were still in the link when it broke never reached the host.
  const inFlight = w.queue.filter((m) => m.to === 'host' && m.msg.t === 'roll').length;
  const hostSaw = w.sent.filter((s) => s.from === 'guest' && s.msg.t === 'roll').length - inFlight;
  w.cut();
  // The guest cannot roll with the host gone.
  const noticeBefore = evs(w, 'guest', 'notice').length;
  check('guest drops: a guest cannot roll while the host is absent', w.guest.canRoll() === false && w.guest.roll({ x: 400, y: 1000, vx: 0, vy: -1500 }) === null);
  check('guest drops: it says so (notice)', evs(w, 'guest', 'notice').length === noticeBefore + 1);
  const gen0 = w.host.gen;
  w.advance(6000);
  check('guest drops: the host took over and resolved the balls it knew of (gen up, table empty)', w.host.gen === gen0 + 1 && !w.host.sim.moving && !w.host.driving, `gen ${w.host.gen}`);
  check('guest drops: the host counted only the balls that reached it', w.host.match.game.played === hostSaw && w.host.match.game.dropped <= hostSaw, `${w.host.match.game.played} vs ${hostSaw}`);
  w.restore();
  w.advance(2500);
  check('guest drops: the guest is back in step (match and sim equal the host\'s)', sameMatch(w) && sameSim(w), J([sameMatch(w), sameSim(w)]));
  check('guest drops: the guest rolls on as the driver', !w.guest.waiting && w.guest.gen === w.host.gen);
  // A stale roll (old generation) is refused and answered with a state.
  const before = { balls: w.host.sim.balls.length, played: w.host.match.game.played, tick: w.host.sim.tick };
  const sent = w.sent.length;
  w.host.onMessage({ t: 'roll', e: w.host.epoch, g: w.host.gen - 1, k: w.host.sim.tick, x: 400, y: 1000, vx: 0, vy: -1500 });
  const reply = w.sent.slice(sent).filter((s) => s.from === 'host').map((s) => s.msg.t);
  check('stale roll (old g): refused, no ball, answered with a state', w.host.sim.balls.length === before.balls && w.host.match.game.played === before.played && reply.includes('state'), J(reply));
  const sent2 = w.sent.length;
  w.host.onMessage({ t: 'roll', e: w.host.epoch - 1, g: w.host.gen, k: w.host.sim.tick, x: 400, y: 1000, vx: 0, vy: -1500 });
  const reply2 = w.sent.slice(sent2).filter((s) => s.from === 'host').map((s) => s.msg.t);
  check('stale roll (old e): refused, no ball, answered with a state', w.host.sim.balls.length === before.balls && w.host.match.game.played === before.played && reply2.includes('state'), J(reply2));
  finishAndCompare('guest drops', w, r);
}

function scenarioHostRunGuestDrops() {
  for (const [name, away] of [['short', 300], ['long', 6000]]) {
    const w = makeWorld({ seed: 71, latHG: 50, latGH: 50 });
    const r = mulberry32(71);
    const n = toRapid(w, 0, 3, r);
    check(`host run, guest drops (${name}): three balls moving on the host`, n === 3 && w.host.sim.moving);
    w.advance(200);
    w.cut();
    w.advance(away);
    check(`host run, guest drops (${name}): the host kept stepping its own run`, w.host.gen === 0);
    w.restore();
    w.advance(3000);
    check(`host run, guest drops (${name}): the guest is back in step`, sameMatch(w) && (away > 3000 ? sameSim(w) : true), J([sameMatch(w), sameSim(w)]));
    finishAndCompare(`host run, guest drops (${name})`, w, r);
  }
}

function scenarioReload() {
  for (const seat of [1, 0]) {
    const w = makeWorld({ seed: 80 + seat, latHG: 50, latGH: 50 });
    const r = mulberry32(80 + seat);
    const n = toRapid(w, seat, 3, r);
    w.advance(150);
    const g2 = w.newGuest(); // a reload: nothing but cfg and what the host says
    check(`reload (${seat ? 'guest' : 'host'} run): the new guest starts out of step`, !sameMatch(w) || !sameSim(w), `${n}`);
    g2.resync();
    w.advance(1500);
    w.run(30000, null, () => idle(w)); // the run it joined has to be over before the two can be compared
    check(`reload (${seat ? 'guest' : 'host'} run): after the state it has the host's match`, sameMatch(w), J([w.host.match.getState(), g2.match.getState()]));
    check(`reload (${seat ? 'guest' : 'host'} run): and the host's tick (it follows, so no later)`, g2.sim.tick <= w.host.sim.tick + 1, `${g2.sim.tick} ${w.host.sim.tick}`);
    finishAndCompare(`reload (${seat ? 'guest' : 'host'} run)`, w, r);
  }
}

// ---------------------------------------------------------------------------
// Small things

function scenarioSolo() {
  const w = makeWorld({ mode: 'solo', seed: 9 });
  const r = mulberry32(9);
  const fails = [];
  const play = autoplay(w, r, 0.2, fails, ['host']);
  const t = w.host;
  check('solo: mode, seat and a table that never turns', t.mode === 'solo' && t.localSeat() === 0 && t.match.players === 1 && t.facing === 0);
  const ended = w.run(900000, play, () => t.phase === 'over');
  check('solo: the coin and the lever came first (one coin, ready once, local)', evs(w, 'host', 'coin').length === 1 && evs(w, 'host', 'ready').length === 1 && evs(w, 'host', 'coin')[0][1].local === true);
  check('solo: nine balls rolled and the run ends in over', ended && t.match.stage === 'over' && t.match.game.played === 9 && t.match.game.dropped === 9, J(t.match.getState()));
  check('solo: the winner is seat 0 and the total is the sum of the holes', t.match.winner === 0 && t.match.scores[0] === holes(w, 'host').reduce((s, h) => s + h[2], 0));
  check('solo: one inning, one over, no spin, no tie', evs(w, 'host', 'inning').length === 1 && evs(w, 'host', 'over').length === 1 && evs(w, 'host', 'spin').length === 0 && evs(w, 'host', 'tie').length === 0);
  check('solo: balls were in the sim as roll() returned', fails.length === 0, J(fails.slice(0, 2)));
  check('solo: no message was sent', w.sent.length === 0);
  const e0 = t.epoch;
  t.again();
  check('solo: again() starts a new match at once, facing seat 0, and the coin and lever are needed again', t.epoch === e0 + 1 && t.phase === 'roll' && t.match.scores[0] === 0 && t.match.game.played === 0 && !t.canRoll() && t.canPrep() && !t.spinning);
  check('solo: coin and lever work with no message sent', t.coin() === true && t.coin() === false && t.rack(9) === true && t.canRoll() && !t.canPrep() && w.sent.length === 0 && evs(w, 'host', 'ready').length === 2);
  const ended2 = w.run(900000, play, () => t.phase === 'over');
  check('solo: the second match also ends, still nothing sent', ended2 && w.sent.length === 0);
  check('solo: roll() refused when no ball is left', t.roll({ x: 400, y: 1000, vx: 0, vy: -1500 }) === null);
  check('solo: the table angle stays 0', t.lane.angle === 0);
}

function scenarioGates() {
  const w = makeWorld({ seed: 15, latHG: 40, latGH: 40 });
  const rolling = w.host.match.turn === 0 ? w.host : w.guest;
  const waiter = rolling === w.host ? w.guest : w.host;
  const shot = (tb) => ({ x: 410, y: tb.sim.geo.nearFoulY, vx: 0, vy: -1700 });
  w.advance(500);
  check('gates: before the coin and the lever nobody can roll, only the roller can prep', !rolling.canRoll() && rolling.roll(shot(rolling)) === null && rolling.canPrep() && !waiter.canPrep() && waiter.coin() === false && waiter.rack(9) === false);
  w.host.setCalib(true);
  w.advance(200);
  check('gates: while the seam target shows the roller cannot prep either', !rolling.canPrep() && rolling.coin() === false && !rolling.match.prep.coin);
  w.host.setCalib(false);
  w.advance(200);
  prepNow(rolling);
  w.advance(300);
  check('gates: only the roller can roll', rolling.canRoll() && !waiter.canRoll() && waiter.roll(shot(waiter)) === null);
  w.host.setCalib(true);
  w.advance(300);
  check('gates: the seam target shows on both and nobody can roll', w.guest.calibOn && w.host.calibOn && !rolling.canRoll() && rolling.roll(shot(rolling)) === null);
  const sentBeforeCalib = w.sent.length;
  w.guest.setCalib(false);
  check('gates: a guest cannot switch the seam target off or on', w.guest.calibOn === true && w.sent.length === sentBeforeCalib);
  w.host.setCalib(false);
  w.advance(300);
  check('gates: cleared, rolling is possible again', rolling.canRoll() && !w.guest.calibOn);
  check('gates: a ready innings cannot be prepped again', !rolling.canPrep() && rolling.coin() === false && rolling.rack(9) === false);
  const ball = rolling.roll(shot(rolling));
  check('gates: roll() returns the ball, which is already in the roller\'s sim', ball && rolling.sim.balls.includes(ball));
  check('gates: roll event on the roller (local) and, later, on the other device', evs(w, rolling === w.host ? 'host' : 'guest', 'roll')[0][1].local === true);
  w.advance(1500);
  const otherRole = rolling === w.host ? 'guest' : 'host';
  check('gates: the other device added the same ball (same id), not local', evs(w, otherRole, 'roll').length >= 1 && evs(w, otherRole, 'roll')[0][1].id === ball.id && evs(w, otherRole, 'roll')[0][1].local === false);
  check('gates: an invalid shot is refused', rolling.roll({ x: NaN, y: 0, vx: 0, vy: 0 }) === null);
}

function scenarioCfg() {
  const w = makeWorld({ seed: 17, latHG: 40, latGH: 40 });
  w.advance(300); // the guest has the host's state
  const rolling = w.host.match.turn === 0 ? w.host : w.guest;
  prepNow(rolling);
  rolling.roll({ x: 410, y: rolling.sim.geo.nearFoulY, vx: 0, vy: -1700 });
  w.advance(150); // the host has been told of the ball
  w.host.requestCfg({ ...CFG, G: 40 }, TUNE);
  w.advance(100);
  check('cfg: not applied under a moving ball', w.host.cfg.G === CFG.G);
  w.run(30000, null, () => !w.host.sim.moving && !w.guest.sim.moving);
  w.advance(500);
  check('cfg: applied and sent once the table is empty', w.host.cfg.G === 40 && w.guest.cfg.G === 40, `${w.host.cfg.G} ${w.guest.cfg.G}`);
  check('cfg: the message says which game it is for', w.sent.some((s) => s.msg.t === 'cfg' && s.msg.game === 'alley' && s.msg.G === 40));
}

/** Silence, not a clean drop: nobody says the other device left. */
function scenarioQuiet() {
  // Host following the guest's run: the guest's messages stop. After 1 s at `safe` the host takes over.
  const w = makeWorld({ seed: 90, latHG: 50, latGH: 50 });
  const r = mulberry32(90);
  const n = toRapid(w, 1, 3, r);
  check('quiet guest: three balls moving on the guest', n === 3);
  w.advance(120);
  w.mute.toHost = true;
  const t0 = w.t;
  const gen0 = w.host.gen;
  let tookAt = null;
  w.run(8000, () => {
    if (tookAt === null && w.host.gen > gen0) tookAt = w.t;
  }, () => !w.host.sim.moving && w.host.gen > gen0);
  check('quiet guest: the host waited at safe (not at once) and then took over', tookAt !== null && tookAt - t0 >= 700, `took over after ${tookAt === null ? 'never' : (tookAt - t0).toFixed(0)} ms`);
  check('quiet guest: the host resolved the balls it knew of', !w.host.sim.moving && w.host.gen === gen0 + 1);
  w.mute.toHost = false;
  w.guest.resync();
  w.advance(2500);
  check('quiet guest: after the link comes back both agree', sameMatch(w) && sameSim(w), J([sameMatch(w), sameSim(w)]));
  finishAndCompare('quiet guest', w, r);

  // Guest following the host's run: the host goes quiet. After 1.5 s the guest asks for a sync.
  const v = makeWorld({ seed: 91, latHG: 50, latGH: 50 });
  const r2 = mulberry32(91);
  toRapid(v, 0, 3, r2);
  v.advance(150);
  v.mute.toGuest = true;
  const syncs0 = v.sent.filter((x) => x.from === 'guest' && x.msg.t === 'sync').length;
  const g0 = v.t;
  let askedAt = null;
  v.run(6000, () => {
    if (askedAt === null && v.sent.filter((x) => x.from === 'guest' && x.msg.t === 'sync').length > syncs0) askedAt = v.t;
  }, () => askedAt !== null);
  check('quiet host: the guest asks for a sync after waiting at safe about 1.5 s', askedAt !== null && askedAt - g0 >= 1400 && askedAt - g0 < 2600, `${askedAt === null ? 'never' : (askedAt - g0).toFixed(0)} ms`);
  v.mute.toGuest = false;
  v.advance(2500);
  check('quiet host: the state carries the moving sim and the guest follows to agreement', sameMatch(v) && (sameSim(v) || v.guest.sim.tick <= v.host.sim.tick), J([sameMatch(v), sameSim(v)]));
  finishAndCompare('quiet host', v, r2);
}

/** The host changes the lane or the tuning while rolls are in the air or in the link. */
function scenarioCfgInFlight() {
  // The guest is the roller and one of its rolls is still in the link when the host changes the lane.
  const w = makeWorld({ seed: 31, latHG: 120, latGH: 120 });
  const r = mulberry32(31);
  const prepGuest = prepper(w, r, ['guest']);
  const playHost = autoplay(w, r, 0.2, [], ['host']);
  w.run(900000, () => {
    playHost();
    prepGuest();
  }, () => w.host.phase === 'roll' && w.host.match.turn === 1 && w.guest.canRoll() && idle(w));
  const g = w.guest.sim.geo;
  const gen0 = w.host.gen;
  const played0 = w.host.match.game.played;
  w.guest.roll({ x: g.W / 2, y: g.nearFoulY, vx: 0, vy: -1710 });
  w.advance(20);
  w.host.requestCfg({ ...CFG, W: 900 }, TUNE);
  w.run(30000, null, () => idle(w));
  w.advance(1500);
  check('cfg in flight (guest rolls): the roll made on the old lane is handed back, not replayed on the new one', w.host.gen === gen0 + 1 && w.host.match.game.played === played0 && w.guest.match.game.played === played0, J([w.host.gen - gen0, w.host.match.game.played, w.guest.match.game.played]));
  check('cfg in flight (guest rolls): both devices are on the new lane', w.host.cfg.W === 900 && w.guest.cfg.W === 900, `${w.host.cfg.W} ${w.guest.cfg.W}`);
  check('cfg in flight (guest rolls): the same match state and sim afterwards', sameMatch(w) && sameSim(w) && w.host.gen === w.guest.gen, J([sameMatch(w), sameSim(w), w.host.gen, w.guest.gen]));
  finishAndCompare('cfg in flight (guest rolls)', w, r);

  // The host is the roller, the guest lags, and the host rolls again the moment the new lane is in.
  const v = makeWorld({ seed: 32, latHG: 250, latGH: 60 });
  const r2 = mulberry32(32);
  const prepHost = prepper(v, r2, ['host']);
  const playGuest = autoplay(v, r2, 0.2, [], ['guest']);
  v.run(900000, () => {
    playGuest();
    prepHost();
  }, () => v.host.phase === 'roll' && v.host.match.turn === 0 && v.host.canRoll() && idle(v));
  const hg = v.host.sim.geo;
  const before = { host: holes(v, 'host').length, guest: holes(v, 'guest').length };
  v.host.roll({ x: hg.W / 2, y: hg.nearFoulY, vx: 0, vy: -1710 });
  v.advance(200);
  v.host.requestCfg({ ...CFG, W: 900 }, TUNE);
  let second = false;
  v.run(30000, () => {
    if (!second && v.host.cfg.W === 900 && v.host.canRoll()) {
      const g2 = v.host.sim.geo;
      second = !!v.host.roll({ x: g2.W / 2, y: g2.nearFoulY, vx: 0, vy: -1710 });
    }
  }, () => second && idle(v));
  v.advance(1500);
  check('cfg in flight (host rolls): the second ball went out on the new lane', second && v.host.cfg.W === 900 && v.guest.cfg.W === 900);
  check('cfg in flight (host rolls): both devices scored the two balls alike', J(holes(v, 'host').slice(before.host)) === J(holes(v, 'guest').slice(before.guest)) && holes(v, 'host').length === before.host + 2, J([holes(v, 'host').slice(before.host), holes(v, 'guest').slice(before.guest)]));
  check('cfg in flight (host rolls): no new generation was needed', v.host.gen === v.guest.gen && sameMatch(v) && sameSim(v));
  finishAndCompare('cfg in flight (host rolls)', v, r2);
}

/** A paused host tab is not a silent guest, and coming back to the tab does not rewind one's own run. */
function scenarioPauses() {
  for (const order of ['tick first', 'messages first']) {
    const w = makeWorld({ seed: 95, latHG: 50, latGH: 50 });
    const r = mulberry32(95);
    toRapid(w, 1, 3, r);
    w.advance(100);
    const gen0 = w.host.gen;
    // The host's tab is suspended: no ticks, and what arrives waits.
    const realTick = w.host.tick;
    const realOn = w.host.onMessage;
    const held = [];
    w.host.tick = () => {};
    w.host.onMessage = (m) => held.push(m);
    w.advance(1600);
    w.host.tick = realTick;
    w.host.onMessage = realOn;
    if (order === 'tick first') w.host.tick(w.t);
    for (const m of held) w.host.onMessage(m);
    if (order !== 'tick first') w.host.tick(w.t);
    w.run(30000, null, () => idle(w));
    w.advance(500);
    check(`paused host (${order}): the host did not take the guest's run over`, w.host.gen === gen0 && w.guest.gen === gen0, `${gen0} -> ${w.host.gen}`);
    check(`paused host (${order}): both agree afterwards`, sameMatch(w) && sameSim(w), J([sameMatch(w), sameSim(w)]));
    finishAndCompare(`paused host (${order})`, w, r);
  }

  const v = makeWorld({ seed: 96, latHG: 50, latGH: 50 });
  const r2 = mulberry32(96);
  toRapid(v, 1, 2, r2);
  const syncs = () => v.sent.filter((x) => x.from === 'guest' && x.msg.t === 'sync').length;
  const s0 = syncs();
  const gen0 = v.host.gen;
  v.guest.resync(); // the guest's tab comes back to the front in the middle of its own run
  v.run(30000, null, () => idle(v));
  check('resync in own run: the guest does not ask, and the run is not taken over', syncs() === s0 && v.host.gen === gen0, `${syncs() - s0} syncs, gen ${gen0} -> ${v.host.gen}`);
  v.guest.resync();
  v.advance(400);
  check('resync with an empty table: the guest asks', syncs() === s0 + 1);
  finishAndCompare('resync in own run', v, r2);
}

// ---------------------------------------------------------------------------
// The coin and the lever across the link

/** A world where `seat` rolls first (the first seat is random, so look for a seed that gives it). */
function worldFirst(seat, opt = {}) {
  for (let seed = 1; seed < 200; seed++) {
    const w = makeWorld({ ...opt, seed });
    if (w.host.match.turn === seat) return w;
  }
  throw new Error('no seed');
}
const preps = (w, from) => w.sent.filter((x) => x.msg.t === 'prep' && (!from || x.from === from));

function scenarioPrep() {
  // A roll before ready is refused; only the roller can prep; the watcher learns of the coin and every ball.
  for (const seat of [0, 1]) {
    const name = seat === 0 ? 'host rolls' : 'guest rolls';
    const w = worldFirst(seat, { latHG: 90, latGH: 90 });
    const roller = seat === 0 ? w.host : w.guest;
    const watcher = seat === 0 ? w.guest : w.host;
    const rRole = seat === 0 ? 'host' : 'guest';
    const wRole = seat === 0 ? 'guest' : 'host';
    w.advance(500);
    const shot = { x: 410, y: roller.sim.geo.nearFoulY, vx: 0, vy: -1700 };
    check(`prep (${name}): nothing can roll before the coin`, !roller.canRoll() && roller.roll(shot) === null && roller.sim.balls.length === 0);
    check(`prep (${name}): the lever does nothing before the coin`, roller.rack(3) === false && roller.match.prep.racked === 0 && preps(w).length === 0);
    check(`prep (${name}): the watcher cannot work the coin`, watcher.coin() === false && watcher.rack(9) === false && preps(w).length === 0);
    check(`prep (${name}): the roller can prep`, roller.canPrep() === true);
    const spent = [];
    check(`prep (${name}): coin() puts the dime in`, roller.coin() === true && roller.match.prep.coin && roller.coin() === false);
    check(`prep (${name}): and the coin event is local`, evs(w, rRole, 'coin').length === 1 && evs(w, rRole, 'coin')[0][1].local === true && evs(w, rRole, 'coin')[0][1].seat === seat);
    check(`prep (${name}): not ready yet, so still no roll`, !roller.canRoll() && roller.roll(shot) === null);
    check(`prep (${name}): the watcher does not know yet (the message is in the link)`, !watcher.match.prep.coin && evs(w, wRole, 'coin').length === 0);
    w.advance(120);
    check(`prep (${name}): then it learns of the coin (coin event, not local)`, watcher.match.prep.coin && evs(w, wRole, 'coin').length === 1 && evs(w, wRole, 'coin')[0][1].local === false && evs(w, wRole, 'coin')[0][1].seat === seat);
    const m1 = preps(w, rRole)[0].msg;
    check(`prep (${name}): the message is {t:'prep', e, i, c, n} and carries no generation`, m1.t === 'prep' && m1.e === roller.epoch && m1.i === roller.match.inning && m1.c === 1 && m1.n === 0 && !('g' in m1), J(m1));
    for (let n = 1; n <= 8; n++) {
      roller.rack(n);
      w.advance(15 + (n % 3) * 10);
      spent.push(n);
    }
    w.advance(200);
    const rackEv = (r) => evs(w, r, 'rack').map((e) => [e[1].n, e[1].local, e[1].seat]);
    check(`prep (${name}): the watcher heard every ball, as the roller counted them`, J(rackEv(wRole).map((e) => e[0])) === J(spent) && J(rackEv(rRole).map((e) => e[0])) === J(spent) && rackEv(wRole).every((e) => e[1] === false && e[2] === seat) && rackEv(rRole).every((e) => e[1] === true), J(rackEv(wRole)));
    check(`prep (${name}): eight of nine balls is not ready on either device`, !roller.match.ready && !watcher.match.ready && evs(w, rRole, 'ready').length === 0);
    check(`prep (${name}): racking fewer balls is a no-op and sends nothing`, (() => { const k = preps(w).length; return roller.rack(3) === false && preps(w).length === k; })());
    roller.rack(9);
    check(`prep (${name}): the ninth makes it ready on the roller at once`, roller.match.ready && roller.canRoll() && evs(w, rRole, 'ready').length === 1 && !roller.canPrep());
    w.advance(120);
    check(`prep (${name}): and on the watcher a moment later (ready event, same seat)`, watcher.match.ready && evs(w, wRole, 'ready').length === 1 && evs(w, wRole, 'ready')[0][1].seat === seat && sameMatch(w), J([watcher.match.prep, roller.match.prep]));
    check(`prep (${name}): the roll now goes and is played by both`, !!roller.roll(shot) && (w.advance(1500), true) && evs(w, wRole, 'roll').length === 1 && !watcher.sim.moving);
    // Messages that should be ignored.
    const before = J(w.host.match.getState());
    const st = (extra) => ({ t: 'prep', e: w.host.epoch, i: w.host.match.inning, c: 1, n: 9, ...extra });
    w.host.onMessage(st({ e: w.host.epoch - 1 }));
    w.guest.onMessage(st({ i: w.guest.match.inning + 1 }));
    (seat === 0 ? w.host : w.guest).onMessage(st()); // a message "from" the other side to the roller itself
    check(`prep (${name}): a prep of another epoch or innings, or one sent to the roller itself, changes nothing`, J(w.host.match.getState()) === before && sameMatch(w));
  }

  // A stale prep does not make an unready innings ready, and a watcher ignores one for the innings before.
  {
    const w = worldFirst(1, { latHG: 50, latGH: 50 });
    w.advance(500);
    w.host.onMessage({ t: 'prep', e: w.host.epoch, i: w.host.match.inning, c: 1, n: 9 });
    check('prep (stale): the host takes a prep from the roller (the guest) in the current innings', w.host.match.ready);
    const m = makeWorld({ seed: 2 });
    m.advance(500);
    const roller = m.host.match.turn === 0 ? m.host : m.guest;
    m.host.onMessage({ t: 'prep', e: 5, i: 0, c: 1, n: 9 });
    m.guest.onMessage({ t: 'prep', e: 5, i: 0, c: 1, n: 9 });
    check('prep (stale): a prep of a different epoch makes nothing ready', !m.host.match.ready && !m.guest.match.ready && !roller.canRoll());
  }

  // A guest that reloads in the middle of the lever keeps the count (the host knew it), whoever rolls.
  for (const seat of [1, 0]) {
    const name = seat === 1 ? 'guest rolls' : 'host rolls';
    const w = worldFirst(seat, { latHG: 60, latGH: 60 });
    w.advance(500);
    const roller = seat === 0 ? w.host : w.guest;
    roller.coin();
    roller.rack(4);
    w.advance(300);
    const g2 = w.newGuest(); // a reload
    g2.resync();
    w.advance(600);
    const rr = seat === 0 ? w.host : g2;
    check(`reload mid-lever (${name}): the new guest has the coin and four balls`, J(g2.match.prep) === '{"coin":true,"racked":4}' && J(w.host.match.prep) === '{"coin":true,"racked":4}' && sameMatch(w), J([g2.match.prep, w.host.match.prep]));
    check(`reload mid-lever (${name}): still not ready, and the roller can carry on`, !rr.canRoll() && rr.canPrep());
    rr.rack(9);
    w.advance(300);
    check(`reload mid-lever (${name}): the rest of the balls reach both devices and the roll works`, g2.match.ready && w.host.match.ready && !!rr.roll({ x: 410, y: rr.sim.geo.nearFoulY, vx: 0, vy: -1700 }));
    finishAndCompare(`reload mid-lever (${name})`, w, mulberry32(seat + 400));
  }

  // A host state that crosses the guest's prep (a lane change during the lever): both end on the higher count.
  {
    const w = worldFirst(1, { latHG: 120, latGH: 120 });
    w.advance(500);
    w.guest.coin();
    w.guest.rack(3);
    w.advance(400); // the host knows three
    check('crossing: the host knows the coin and three balls', J(w.host.match.prep) === '{"coin":true,"racked":3}');
    const gen0 = w.host.gen;
    w.guest.rack(6); // in the link for 120 ms
    w.advance(20);
    w.host.requestCfg({ ...CFG, W: 900 }, TUNE);
    w.advance(40);
    check('crossing: the host changed the lane and sent a state while the guest\'s prep was still on its way', w.host.gen === gen0 + 1 && w.host.cfg.W === 900 && w.host.match.prep.racked === 3, J([w.host.gen - gen0, w.host.cfg.W, w.host.match.prep]));
    const before = preps(w, 'guest').length;
    const rackEv0 = evs(w, 'guest', 'rack').length;
    w.advance(900);
    check('crossing: both devices end on the higher count', J(w.host.match.prep) === '{"coin":true,"racked":6}' && J(w.guest.match.prep) === '{"coin":true,"racked":6}' && sameMatch(w), J([w.host.match.prep, w.guest.match.prep]));
    check('crossing: the guest, whose state overwrote its count for a moment, said it again', preps(w, 'guest').length === before + 1 && preps(w, 'guest').pop().msg.n === 6);
    check('crossing: the state the guest adopted raised no coin or rack event', evs(w, 'guest', 'rack').length === rackEv0 && evs(w, 'guest', 'coin').length === 1);
    w.guest.rack(9);
    w.advance(400);
    check('crossing: the lever finishes and both are ready', w.guest.match.ready && w.host.match.ready);
    finishAndCompare('crossing', w, mulberry32(61));
  }

  // The same, the other way round: the guest watches and a host state with a lower count than it already knows is not taken backwards.
  {
    const w = worldFirst(0, { latHG: 50, latGH: 50 });
    w.advance(500);
    w.host.coin();
    w.host.rack(5);
    w.advance(200);
    const old = w.host.stateMsg();
    w.host.rack(8);
    w.advance(200);
    w.guest.onMessage(JSON.parse(J({ ...old, match: { ...old.match, prep: { coin: true, racked: 2 } } })));
    check('watcher: a state is the host\'s word and is taken as it is (only the roller\'s own device merges its own count)', w.guest.match.prep.racked === 2);
    w.advance(100);
    w.host.rack(9);
    w.advance(200);
    check('watcher: the next prep from the roller puts it right', w.guest.match.prep.racked === 9 && w.guest.match.ready);
  }

  // A tie-break innings needs neither, a rematch needs both again.
  {
    const w = makeWorld({ seed: 77, latHG: 40, latGH: 40 });
    const lib = shotLibrary();
    const counters = {};
    const pick = (seat, k) => (k > 9 && k % 2 === 0 ? lib.high : lib.mid);
    const stopAtTie = () => w.host.match.stage === 'tie' && w.host.phase === 'roll';
    const player = sequentialPlayer(w, pick, counters);
    w.run(900000, () => {
      if (!stopAtTie()) player(); // stop before the tie ball is rolled
    }, stopAtTie);
    const rollerT = w.host.match.turn === 0 ? w.host : w.guest;
    w.advance(100);
    check('tie-break innings: the roller can roll at once, with no coin and no lever', rollerT.canRoll() && !rollerT.canPrep() && J(rollerT.match.prep) === '{"coin":true,"racked":1}' && w.host.match.inning === 2 && w.guest.match.inning === 2, J([rollerT.match.prep, w.host.match.inning]));
    check('tie-break innings: coin() and rack() do nothing and send nothing', (() => { const k = w.sent.length; return rollerT.coin() === false && rollerT.rack(1) === false && w.sent.length === k; })());
    w.run(900000, sequentialPlayer(w, pick, counters), () => isOver(w));
    w.advance(1500);
    const e0 = w.host.epoch;
    w.host.again();
    w.advance(1500);
    const first = w.host.match.turn === 0 ? w.host : w.guest;
    check('rematch: the coin and the lever are needed again on both devices', w.host.epoch === e0 + 1 && J(w.host.match.prep) === '{"coin":false,"racked":0}' && J(w.guest.match.prep) === '{"coin":false,"racked":0}' && w.host.match.inning === 0 && !first.canRoll() && first.canPrep());
  }

  // A guest cannot prep without its host; coming back it can.
  {
    const w = worldFirst(1, { latHG: 40, latGH: 40 });
    w.advance(500);
    check('guest alone: it may prep while connected', w.guest.canPrep());
    w.cut();
    const k = w.sent.length;
    check('guest alone: not without the host, and the coin is not taken', !w.guest.canPrep() && w.guest.coin() === false && !w.guest.match.prep.coin && w.sent.length === k);
    w.restore();
    w.advance(600);
    check('guest alone: back with the host it may prep again', w.guest.canPrep() && w.guest.coin() === true);
    w.advance(200);
    check('guest alone: and the host heard', w.host.match.prep.coin);
  }

  // Not while the table is turning or the match is over.
  {
    const w = makeWorld({ seed: 5, latHG: 40, latGH: 40 });
    const r = mulberry32(5);
    const play = autoplay(w, r, 0.3, []);
    let sawSpinPrep = false;
    w.run(900000, () => {
      play();
      for (const t of [w.host, w.guest]) if (t.phase === 'spin' && (t.canPrep() || t.coin())) sawSpinPrep = true;
    }, () => isOver(w));
    check('gates: nobody can prep while the table turns', !sawSpinPrep);
    check('gates: nobody can prep when the match is over', !w.host.canPrep() && !w.guest.canPrep() && w.host.coin() === false);
  }
}

scenarioHundredGames();
scenarioLag();
scenarioTieBreak();
scenarioSpinTogether();
scenarioRematch();
scenarioGuestDrops();
scenarioHostRunGuestDrops();
scenarioReload();
scenarioQuiet();
scenarioSolo();
scenarioGates();
scenarioCfg();
scenarioCfgInFlight();
scenarioPauses();
scenarioPrep();

console.log(`\n${checks - failures} of ${checks} checks passed${failures ? `, ${failures} FAILED` : ''}`);
process.exit(failures ? 1 : 0);
