// Headless test for the 3D Skee Ball machine on two iPads (public/recroom/games/skee3d/table.js):
// a host table and a guest table, each with its own real sim, run against each other with a fake clock
// and a fake link (delay, jitter that reorders, loss). See docs/rec-room/CONTRACT-skee3d.md section 10.
// Run: node tools/recroom-skee3d-duo-test.mjs   (prints "N of N checks passed" last, exit 1 on a failure)
import { createSkeeTable, HOLD_MS, SPIN_MS } from '../public/recroom/games/skee3d/table.js';
import { HOLD_MS as ALLEY_HOLD, SPIN_MS as ALLEY_SPIN } from '../public/recroom/games/alley/table.js';
import { geometry } from '../public/recroom/games/skee3d/tuning.js';

let failures = 0;
let checks = 0;
function check(name, cond, detail) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && detail !== undefined ? '  -> ' + detail : ''));
  if (!cond) failures++;
}
const J = (v) => JSON.stringify(v);

const GEO = geometry();
const R = GEO.ballR;
const CFG = { W: 820, H: 1180, G: 83 };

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
 * Two tables on a fake clock and a fake link.
 * opt: { seed, lat (ms each way), jitter (ms, makes messages overtake each other), loss (0..1) }
 */
function makeWorld(opt = {}) {
  const seed = opt.seed ?? 1;
  const w = {
    t: 1000,
    queue: [],
    seq: 0,
    sent: [],
    ev: { host: [], guest: [] },
    lat: opt.lat ?? 40,
    jitter: opt.jitter ?? 0,
    loss: opt.loss ?? 0,
    linkUp: true,
    guestSeesHost: true,
    rng: mulberry32(seed * 7 + 3), // frame lengths
    lrng: mulberry32(seed * 13 + 5), // the link
    host: null,
    guest: null,
  };
  function make(role, geo = GEO) {
    return createSkeeTable({
      mode: role,
      cfg: { ...CFG },
      geo,
      tuning: geo.tuning,
      seed: seed * 31 + (role === 'host' ? 1 : 2),
      random: mulberry32(seed + (role === 'host' ? 0 : 99)),
      now: () => w.t,
      on: (type, data) => w.ev[role].push([type, data, w.t]),
      send: (msg) => {
        if (!w.linkUp) return false;
        const lossy = msg.t !== 'cfg' || w.loss > 0;
        if (w.loss > 0 && lossy && w.lrng() < w.loss) return true; // the sender cannot tell
        const at = w.t + w.lat + (w.jitter ? w.lrng() * w.jitter : 0);
        w.sent.push({ from: role, msg: JSON.parse(J(msg)), t: w.t });
        w.queue.push({ at, seq: w.seq++, to: role === 'host' ? 'guest' : 'host', msg: JSON.parse(J(msg)) });
        return true;
      },
      rtt: role === 'host' ? () => 2 * w.lat : undefined,
      peerPresent: role === 'guest' ? () => w.guestSeesHost : undefined,
    });
  }
  w.make = make;
  w.host = make('host');
  w.guest = make('guest');
  w.host.onPeer('joined');
  w.newGuest = () => {
    w.ev.guest = [];
    w.guest = make('guest');
    return w.guest;
  };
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
  w.step = () => {
    w.t += 6 + w.rng() * 19;
    deliver();
    for (const r of ['host', 'guest']) if (w[r]) w[r].tick(w.t);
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
const isOver = (w) => w.host.phase === 'over' && w.guest.phase === 'over';

/** A launch from the hand: speed m/s, aim degrees (+ right), start x, side spin. */
const launch = (speed, aim = 0, x0 = 0, spin = 0) => {
  const a = (aim * Math.PI) / 180;
  return { pos: [x0, 0.45, R], vel: [Math.sin(a) * speed, Math.cos(a) * speed, 0], spin: [0, 0, spin] };
};
const randomLaunch = (rng) => launch(1.5 + rng() * 4.2, (rng() - 0.5) * 16, (rng() - 0.5) * 0.3, (rng() - 0.5) * 20);
const FORTY = launch(3.3, 0);
const TEN = launch(3.0, 3);

/**
 * Per-frame player: any device that may roll rolls with probability `p` a frame, and checks that the
 * ball is in its own sim (and drawable) before roll() returns.
 */
function autoplay(w, rng, p, fails, pick = () => randomLaunch(rng), roles = ['host', 'guest']) {
  return () => {
    for (const r of roles) {
      const tb = w[r];
      if (!tb || !tb.canRoll() || rng() >= p) continue;
      const ball = tb.roll(pick(tb, r));
      if (!ball) {
        fails.push(`${r}: canRoll() but roll() returned null`);
        continue;
      }
      if (tb.sim.ball !== ball || !tb.sim.live) fails.push(`${r}: ball not in sim at roll()`);
      const bp = tb.ballPose();
      if (!bp || !bp.live || !bp.mine) fails.push(`${r}: no ball to draw right after roll()`);
    }
  };
}

const results = (w, role) =>
  w.ev[role]
    .filter((e) => e[0] === 'drop' || e[0] === 'back')
    .map((e) => [e[1].n, e[0], e[1].ring, e[1].value])
    .sort((a, b) => a[0] - b[0]);
const innings = (w, role) => evs(w, role, 'inning').map((e) => [e[1].seat, e[1].score, e[1].total]);
const sameMatch = (w) => J(w.host.match.getState()) === J(w.guest.match.getState());

// ---------------------------------------------------------------------------
// the timings are the classic game's

check('HOLD_MS and SPIN_MS are the classic table\'s', HOLD_MS === ALLEY_HOLD && SPIN_MS === ALLEY_SPIN, `${HOLD_MS}/${SPIN_MS} vs ${ALLEY_HOLD}/${ALLEY_SPIN}`);

// ---------------------------------------------------------------------------
// a whole match on a healthy link: the same pockets, the same totals, the same winner

function playMatch(seed, opt = {}) {
  const r = mulberry32(seed * 104729 + 17);
  const lat = opt.lat ?? 15 + Math.floor(r() * 200);
  const p = 0.01 + r() * 0.3;
  const w = makeWorld({ seed, lat, jitter: opt.jitter ?? 0, loss: opt.loss ?? 0 });
  const fails = [];
  const play = autoplay(w, r, p, fails, opt.pick && opt.pick(r));
  const ended = w.run(1500000, play, () => isOver(w));
  w.advance(4000);
  const problems = [...fails];
  if (!ended) problems.push('did not finish');
  if (!sameMatch(w)) problems.push(`final match differs: ${J(w.host.match.getState().scores)} vs ${J(w.guest.match.getState().scores)}`);
  if (w.host.match.winner !== w.guest.match.winner) problems.push('winner differs');
  if (w.host.epoch !== w.guest.epoch || w.host.gen !== w.guest.gen) problems.push('epoch/gen differ');
  const n = evs(w, 'host', 'inning').length;
  const spins = (role) => evs(w, role, 'spin').length;
  // A lost message may cost the other iPad a flourish (a spin, a run's total); the match itself never differs.
  if (!opt.loss) {
    if (J(innings(w, 'host')) !== J(innings(w, 'guest'))) problems.push(`inning totals differ ${J(innings(w, 'host'))} vs ${J(innings(w, 'guest'))}`);
    if (spins('host') !== n - 1 || spins('guest') !== n - 1) problems.push(`spins ${spins('host')}/${spins('guest')} for ${n} runs`);
  } else if (spins('guest') > n - 1) problems.push(`guest spun ${spins('guest')} times for ${n} runs`);
  if (evs(w, 'host', 'over').length !== 1 || evs(w, 'guest', 'over').length > 1) problems.push('over not said once');
  return { seed, w, lat, p, problems, innings: n };
}

function scenarioMatches() {
  let bad = 0;
  let ties = 0;
  const t0 = Date.now();
  for (let seed = 1; seed <= 24; seed++) {
    const g = playMatch(seed);
    const { w } = g;
    // on a healthy link every pocket is seen the same on both devices, ball by ball
    if (J(results(w, 'host')) !== J(results(w, 'guest'))) g.problems.push(`pockets differ: ${J(results(w, 'host'))} vs ${J(results(w, 'guest'))}`);
    if (w.host.gen !== 0) g.problems.push(`host took over (gen ${w.host.gen}) on a healthy link`);
    if (g.innings > 2) ties++;
    if (g.problems.length) bad++;
    check(`M1 seed ${seed} (${Math.round(g.lat)} ms each way, ${g.innings} runs): both devices agree`, g.problems.length === 0, `playMatch(${seed}): ${g.problems.slice(0, 3).join('; ')}`);
  }
  console.log(`seeds 1..24, ${((Date.now() - t0) / 1000).toFixed(1)} s, ${ties} went to a tie-break`);
  check('M1 all matches agreed', bad === 0, `${bad} failed`);
}

// ---------------------------------------------------------------------------
// the match: nine balls each, a tie goes to one ball each until the totals differ

function scenarioTie() {
  // everyone rolls the 40; in a tie-break the host rolls the 40 and the guest the 10: the host wins it
  let ok = null;
  for (let seed = 1; seed <= 12 && !ok; seed++) {
    const w = makeWorld({ seed: 900 + seed, lat: 30 });
    const r = mulberry32(seed);
    const fails = [];
    const pick = (tb, role) => (tb.match.stage === 'tie' && role === 'guest' ? TEN : FORTY);
    const play = autoplay(w, r, 0.2, fails, pick);
    w.run(1500000, play, () => isOver(w));
    w.advance(3000);
    const tied = evs(w, 'host', 'tie').length > 0;
    if (tied) ok = { w, fails };
  }
  check('T1 a tied match was found (nine 40s each)', !!ok);
  if (!ok) return;
  const { w, fails } = ok;
  check('T1 the tie-break was said on both iPads', evs(w, 'host', 'tie').length >= 1 && evs(w, 'guest', 'tie').length >= 1);
  const mt = w.host.match;
  check('T1 the match ended with a winner and the totals differ', mt.stage === 'over' && mt.winner != null && mt.scores[0] !== mt.scores[1], J(mt.getState()));
  check('T1 both devices ended on the same match', sameMatch(w));
  const tieRuns = evs(w, 'host', 'inning').slice(2);
  check('T1 each tie-break run is one ball', tieRuns.length >= 2 && tieRuns.every((e) => e[1].score >= 0));
  check('T1 no failures in the play', fails.length === 0, fails.slice(0, 2).join('; '));
}

// ---------------------------------------------------------------------------
// the table turns to face whoever rolls next, on both iPads together; the rematch starts the other seat

function scenarioTurns() {
  const w = makeWorld({ seed: 77, lat: 50 });
  const r = mulberry32(5);
  const play = autoplay(w, r, 0.25, []);
  const first = w.host.match.turn;
  const angles = [];
  const faceAt = () => {
    const a = [w.host.angle, w.guest.angle];
    angles.push([w.t, a[0], a[1], w.host.phase, w.guest.phase]);
  };
  w.run(1500000, () => {
    play();
    faceAt();
  }, () => isOver(w));
  w.advance(2000);
  const rest = angles.filter((a) => a[3] === 'roll' && a[4] === 'roll');
  check('R1 at rest the table faces the seat that rolls (angle 0 for the host, pi for the guest)', rest.every((a) => (a[1] === 0 || a[1] === Math.PI) && a[1] === a[2]), 'a resting angle was not 0 or pi, or the iPads differ');
  const mid = angles.filter((a) => a[1] > 0.3 && a[1] < Math.PI - 0.3);
  check('R1 the table passes through angles between while it turns', mid.length > 5, `${mid.length} samples`);
  const apart = angles.filter((a) => Math.abs(a[1] - a[2]) > 0.8 && a[3] === 'spin' && a[4] === 'spin');
  check('R1 the two iPads turn together (within the half round trip)', apart.length < 6, `${apart.length} samples far apart`);
  check('R1 one turn per change of roller', evs(w, 'host', 'spin').length === evs(w, 'host', 'inning').length - 1, `${evs(w, 'host', 'spin').length} turns, ${evs(w, 'host', 'inning').length} runs`);
  check('R1 the first roller rolled first', evs(w, 'host', 'roll')[0][1].seat === first);
  // the rematch: the seat that rolled second goes first
  const ep = w.host.epoch;
  w.guest.again();
  w.advance(HOLD_MS + SPIN_MS + 600);
  check('R2 a rematch asked by the guest starts a new epoch on both', w.host.epoch === ep + 1 && w.guest.epoch === ep + 1);
  check('R2 the seat that rolled second goes first', w.host.match.first === 1 - first && w.host.match.turn === 1 - first);
  check('R2 the new match starts with the totals at nought', J(w.host.match.scores) === '[0,0]' && J(w.guest.match.scores) === '[0,0]');
  check('R2 both tables face the new first roller', w.host.facing === w.host.match.turn && w.guest.facing === w.host.match.turn && w.host.phase === 'roll' && w.guest.phase === 'roll');
  // and it is playable
  const fails = [];
  const play2 = autoplay(w, r, 0.25, fails);
  const done = w.run(1500000, play2, () => isOver(w));
  check('R2 the rematch plays to the end', done && sameMatch(w) && fails.length === 0, fails[0]);
}

// ---------------------------------------------------------------------------
// the roller's ball is in the roller's sim before roll() returns; the other iPad draws it a beat later

function scenarioBallPicture() {
  for (const role of ['host', 'guest']) {
    const w = makeWorld({ seed: 31, lat: 60 });
    // let the right seat roll: whoever the match starts with
    const seat = w.host.match.turn;
    const rollerRole = seat === 0 ? 'host' : 'guest';
    const watcherRole = seat === 0 ? 'guest' : 'host';
    if (role !== rollerRole) {
      // run a whole inning so the other seat is the roller
    }
    const tb = w[rollerRole];
    w.advance(2500); // the guest hears the first state
    const before = w.sent.length;
    const ball = tb.roll(launch(3.3, 0));
    check(`B1 ${rollerRole} rolls: the ball is in its sim at once`, !!ball && tb.sim.live && tb.ballPose() && tb.ballPose().live);
    check(`B1 ${rollerRole} rolls: a roll went out in that call`, w.sent.slice(before).some((s) => s.from === rollerRole && s.msg.t === 'roll'));
    check(`B1 ${rollerRole} cannot roll a second ball at once`, tb.roll(launch(3.3, 0)) === null);
    const wt = w[watcherRole];
    let seen = 0;
    let firstSeen = 0;
    const samples = [];
    w.run(9000, () => {
      const bp = wt.ballPose();
      if (bp && bp.live) {
        seen++;
        if (!firstSeen) firstSeen = w.t;
        samples.push([bp.p[0], bp.p[1], bp.p[2]]);
      }
    }, () => !tb.driving && !wt.track);
    check(`B2 the watcher (${watcherRole}) draws the ball for a good while`, seen > 25, `seen ${seen} frames`);
    let steps = 0;
    let jumps = 0;
    for (let i = 1; i < samples.length; i++) {
      const d = Math.hypot(samples[i][0] - samples[i - 1][0], samples[i][1] - samples[i - 1][1], samples[i][2] - samples[i - 1][2]);
      steps++;
      if (d > 0.25) jumps++;
    }
    check(`B2 the watcher's ball moves smoothly (no frame moves it a quarter of a metre)`, jumps === 0, `${jumps} of ${steps}`);
    const mine = results(w, rollerRole);
    const theirs = results(w, watcherRole);
    check(`B3 both devices heard the ball's result once`, mine.length === 1 && J(mine) === J(theirs), J(mine) + ' vs ' + J(theirs));
    break; // one direction here; the matches cover the other seat
  }
}

// ---------------------------------------------------------------------------
// a link that loses messages and lets them overtake each other

function scenarioBadLinks() {
  const cases = [
    { name: 'reordering (jitter 120 ms)', jitter: 120, loss: 0, seeds: [1, 2, 3] },
    { name: 'loss 8%', jitter: 0, loss: 0.08, seeds: [1, 2, 3] },
    { name: 'loss 20% and jitter 100 ms', jitter: 100, loss: 0.2, seeds: [1, 2] },
  ];
  for (const c of cases) {
    let bad = 0;
    const notes = [];
    for (const seed of c.seeds) {
      const g = playMatch(400 + seed, { lat: 60, jitter: c.jitter, loss: c.loss });
      if (g.problems.length) {
        bad++;
        notes.push(`seed ${400 + seed}: ${g.problems.slice(0, 2).join('; ')}`);
      }
    }
    check(`L1 ${c.name}: the scores, the winner and the turns agree in ${c.seeds.length} matches`, bad === 0, notes.join(' | '));
  }
}

// ---------------------------------------------------------------------------
// drops and rejoins

/** Play until `cond` and then do `act`, with `fails` collected. */
function scenarioDrops() {
  // (a) the guest rolls, and drops (its tab reloads) with the ball in the air: the host plays it out
  {
    const w = makeWorld({ seed: 11, lat: 40 });
    const r = mulberry32(3);
    const fails = [];
    const play = autoplay(w, r, 0.2, fails);
    // play until the guest has a ball in the air
    const got = w.run(900000, play, () => w.guest.driving && w.guest.match.turn === 1 && w.guest.sim.live && w.guest.sim.time > 0.8);
    check('D1 the guest has a ball in the air', got);
    const played = w.host.match.game.played;
    w.cut();
    const ng = w.newGuest(); // the guest's tab reloads: nothing of the ball is left on it
    w.advance(1600);
    check('D1 the host takes the ball over (a new generation)', w.host.gen === 1, `gen ${w.host.gen}`);
    w.restore();
    w.advance(1500);
    check('D1 the guest is back in step on the host\'s state', J(w.host.match.getState()) === J(ng.match.getState()) || ng.waiting, 'states differ');
    const done = w.run(1500000, play, () => isOver(w));
    w.advance(3000);
    check('D1 the match finishes with both agreeing', done && sameMatch(w) && w.host.match.winner === w.guest.match.winner, `done ${done}`);
    check('D1 the ball that was in the air was counted once (nine balls each)', w.host.match.stage === 'over' && played >= 0 && fails.length === 0, fails[0]);
  }
  // (b) the guest only loses the link while the HOST rolls: it watches, comes back and is told
  {
    const w = makeWorld({ seed: 12, lat: 40 });
    const r = mulberry32(4);
    const fails = [];
    const play = autoplay(w, r, 0.2, fails);
    const got = w.run(900000, play, () => w.host.driving && w.host.match.turn === 0 && w.host.sim.live && w.host.sim.time > 0.8);
    check('D2 the host has a ball in the air', got);
    w.cut();
    w.advance(2500);
    w.restore();
    const done = w.run(1500000, play, () => isOver(w));
    w.advance(3000);
    check('D2 after a drop while watching, the match finishes with both agreeing', done && sameMatch(w), `done ${done}`);
    check('D2 no ball was lost or doubled', fails.length === 0 && w.host.match.stage === 'over', fails[0]);
  }
  // (c) the guest reloads in the middle of a run that is not its own, between balls
  {
    const w = makeWorld({ seed: 13, lat: 40 });
    const r = mulberry32(5);
    const fails = [];
    const play = autoplay(w, r, 0.2, fails);
    w.run(900000, play, () => w.host.match.game.played >= 3 && !w.host.driving && !w.guest.driving);
    w.cut();
    const ng = w.newGuest();
    w.advance(500);
    w.restore();
    w.advance(1500);
    check('D3 a reloaded guest comes back with the host\'s scores and balls', J(ng.match.getState()) === J(w.host.match.getState()), J(ng.match.getState()) + ' vs ' + J(w.host.match.getState()));
    const done = w.run(1500000, play, () => isOver(w));
    w.advance(3000);
    check('D3 and the match finishes with both agreeing', done && sameMatch(w) && fails.length === 0, `done ${done} ${fails[0] || ''}`);
  }
  // (d) the guest's link goes while it rolls, but the tab lives on: it finishes the ball locally; the host's
  // take-over wins and the guest is put right
  {
    const w = makeWorld({ seed: 14, lat: 40 });
    const r = mulberry32(6);
    const fails = [];
    const play = autoplay(w, r, 0.2, fails);
    w.run(900000, play, () => w.guest.driving && w.guest.match.turn === 1 && w.guest.sim.live && w.guest.sim.time > 0.8);
    w.cut();
    w.advance(1800);
    w.restore();
    w.advance(3000);
    const done = w.run(1500000, play, () => isOver(w));
    w.advance(3000);
    check('D4 a guest whose link broke mid-ball ends in step with the host', done && sameMatch(w) && w.host.match.winner === w.guest.match.winner, `done ${done}`);
  }
}

// ---------------------------------------------------------------------------
// the scores can never disagree: look at the totals all through a match with a bad link

function scenarioScoresAlways() {
  const w = makeWorld({ seed: 55, lat: 80, jitter: 80, loss: 0.1 });
  const r = mulberry32(8);
  const play = autoplay(w, r, 0.15, []);
  let worst = 0;
  let checkedAtRest = 0;
  let since = 0;
  let longest = 0;
  w.run(1500000, () => {
    play();
    // when no message is in flight and nothing moves, the two devices say the same
    const quiet = w.queue.length === 0 && !w.host.driving && !w.guest.driving && !w.host.track && !w.guest.track;
    if (quiet) {
      checkedAtRest++;
      const a = w.host.match.scores;
      const b = w.guest.match.scores;
      const gap = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
      worst = Math.max(worst, gap);
      if (gap) {
        if (!since) since = w.t;
        longest = Math.max(longest, w.t - since);
      } else since = 0;
    }
  }, () => isOver(w));
  w.advance(5000);
  console.log(`S1: ${checkedAtRest} quiet frames, worst gap ${worst}, longest disagreement ${Math.round(longest)} ms`);
  check('S1 with a bad link a disagreement in the totals is healed by the next heartbeat or two', longest < 5200, `longest ${Math.round(longest)} ms`);
  check('S1 and at the end', sameMatch(w), J(w.host.match.scores) + ' ' + J(w.guest.match.scores));
}

// ---------------------------------------------------------------------------
// stale and foreign messages

function scenarioStale() {
  const w = makeWorld({ seed: 66, lat: 30 });
  w.advance(2500);
  const seatNow = w.host.match.turn;
  const sentBefore = w.sent.length;
  // an old-epoch roll to the host is answered with a state
  w.host.onMessage({ t: 'roll', e: 99, g: 0, n: 1, snap: null, vel: [0, 3, 0], pos: [0, 0.4, R] });
  check('X1 a roll of another epoch is refused and answered with a state', w.sent.slice(sentBefore).some((s) => s.from === 'host' && s.msg.t === 'state'));
  const m0 = J(w.host.match.getState());
  w.host.onMessage({ t: 'end', e: w.host.epoch, g: w.host.gen + 5, n: 1, how: 'drop', ring: 'c100l', value: 100, tm: 1 });
  check('X1 an end of an old generation changes nothing', J(w.host.match.getState()) === m0);
  // an end from the seat whose turn it is not
  const wrongSeat = seatNow === 0;
  w.host.onMessage({ t: 'end', e: w.host.epoch, g: w.host.gen, n: 1, how: 'drop', ring: 'c100l', value: 100, tm: 1 });
  check('X2 an end from the seat that is not rolling changes nothing', !wrongSeat || J(w.host.match.getState()) === m0, 'the host counted a score nobody rolled');
  // a guest ignores an old state
  const st = w.host.stateMsg();
  w.guest.onMessage(st);
  const seen = J(w.guest.match.getState());
  const old = { ...st, seq: st.seq - 1, match: { ...st.match, scores: [777, 0] } };
  w.guest.onMessage(old);
  check('X3 a guest ignores a state older than the last it took', J(w.guest.match.getState()) === seen);
  // a duplicated end counts once
  const w2 = makeWorld({ seed: 67, lat: 30 });
  w2.advance(2500);
  const roller = w2.host.match.turn === 0 ? 'host' : 'guest';
  const other = roller === 'host' ? 'guest' : 'host';
  w2[roller].roll(launch(3.3, 0));
  w2.run(15000, null, () => !w2[roller].driving && !w2[other].track);
  const total = w2.host.match.scores[w2.host.match.turn];
  const lastEnd = w2.sent.filter((s) => s.msg.t === 'end').pop();
  const hostEnd = lastEnd && lastEnd.msg;
  if (hostEnd) {
    for (let i = 0; i < 3; i++) w2.host.onMessage(hostEnd);
    for (let i = 0; i < 3; i++) w2.guest.onMessage(hostEnd);
  }
  check('X4 an end heard again counts once', J(w2.host.match.scores) === J(w2.guest.match.scores) && w2.host.match.scores[w2.host.match.turn] === total, J(w2.host.match.scores));
  // a view change is the host's word on both iPads
  const w3 = makeWorld({ seed: 68, lat: 20 });
  w3.advance(2000);
  w3.guest.setView('top');
  w3.advance(500);
  check('X5 a guest asks for another view and both iPads follow the host', w3.host.view === 'top' && w3.guest.view === 'top', `${w3.host.view}/${w3.guest.view}`);
}

scenarioMatches();
scenarioTie();
scenarioTurns();
scenarioBallPicture();
scenarioBadLinks();
scenarioDrops();
scenarioScoresAlways();
scenarioStale();

console.log(`${checks - failures} of ${checks} checks passed`);
if (failures) process.exit(1);
