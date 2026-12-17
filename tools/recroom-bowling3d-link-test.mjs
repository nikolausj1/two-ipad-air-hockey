// Headless test for bowling's lane style on the table (table.js with sim3d.js): one iPad and two,
// the 3D lane's games played to the end with a fake clock and a fake link, the host and the guest
// ending every ball with the same pins, and a change of lane from either iPad starting a fresh game.
// Run: node tools/recroom-bowling3d-link-test.mjs   (exit 1 on a failure)
import { createBowlingTable } from '../public/recroom/games/bowling/table.js';
import { TUNING, sanitizeTuning } from '../public/recroom/games/bowling/tuning.js';

let failures = 0;
let checks = 0;
function check(name, cond, detail) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && detail !== undefined ? '  -> ' + detail : ''));
  if (!cond) failures++;
}
const J = (v) => JSON.stringify(v);
const TUNE = sanitizeTuning(TUNING);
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

/** A host and a guest (or one table) on a fake clock and an in-order link. */
function makeWorld({ solo = false, style, guestStyle, seed = 1 } = {}) {
  const w = { t: 0, queue: [], seq: 0, sent: [], ev: { host: [], guest: [] }, rng: mulberry32(seed), host: null, guest: null };
  const make = (role, st) =>
    createBowlingTable({
      mode: solo ? 'solo' : role,
      cfg: { ...CFG, G: solo ? 0 : CFG.G },
      tuning: TUNE,
      view: { w: CFG.W, h: CFG.H },
      players: solo ? 1 : 2,
      frames: 5,
      turns: !solo,
      style: st,
      random: mulberry32(seed + (role === 'host' ? 0 : 99)),
      now: () => w.t,
      on: (type, data) => {
        w.ev[role].push([type, data]);
        // The runner's part: a guest's ask for the other lane is applied as the host's own choice.
        if (type === 'style' && role === 'host') w.host.setStyle(data.style);
      },
      send: (msg) => {
        if (role === 'host') w.sent.push(JSON.parse(J(msg)));
        w.queue.push({ at: w.t + 40, seq: w.seq++, to: role === 'host' ? 'guest' : 'host', msg: JSON.parse(J(msg)) });
        return true;
      },
      peerPresent: () => true,
    });
  w.host = make('host', style);
  if (!solo) {
    // The shell builds the guest from the host's first `cfg` (its `style`).
    w.guest = make('guest', guestStyle);
    w.host.onPeer('joined');
  }
  w.step = () => {
    w.t += 6 + w.rng() * 19;
    w.queue.sort((a, b) => a.at - b.at || a.seq - b.seq);
    while (w.queue.length && w.queue[0].at <= w.t) {
      const m = w.queue.shift();
      if (w[m.to]) w[m.to].onMessage(m.msg);
    }
    w.host.tick(w.t);
    if (w.guest) w.guest.tick(w.t);
  };
  w.advance = (ms) => {
    const end = w.t + ms;
    while (w.t < end) w.step();
  };
  return w;
}

const is3d = (tb) => tb.sim.getState().d3 === 1;
const sameSim = (w) => J(w.host.sim.getState()) === J(w.guest.sim.getState());
const sameMatch = (w) => J(w.host.match.getState()) === J(w.guest.match.getState());

function shot(tb, rng) {
  const g = tb.sim.geo;
  return {
    x: g.cx + (rng() - 0.35) * 0.5 * g.sp,
    y: g.foulY,
    vx: 0,
    vy: -(0.5 + 0.4 * rng()) * TUNE.maxSpeed * g.s,
    spin: (rng() - 0.5) * 0.6,
    foul: false,
  };
}

/** Play until the match is over: every table that may roll does, now and then. Returns per-ball checks. */
function playOut(w, rng, maxMs) {
  const end = w.t + maxMs;
  let balls = 0;
  let mismatch = 0;
  let lastCount = -1;
  while (w.t < end && w.host.phase !== 'over') {
    w.step();
    for (const tb of [w.host, w.guest]) {
      if (tb && tb.canRoll() && rng() < 0.2) {
        tb.roll(shot(tb, rng));
        balls++;
      }
    }
    // Each time both have settled on a new count, the pins must agree.
    if (w.guest && w.host.phase === 'roll' && w.guest.phase === 'roll' && !w.host.sim.moving && !w.guest.sim.moving &&
        w.host.match.count === w.guest.match.count && w.host.match.count !== lastCount) {
      lastCount = w.host.match.count;
      if (!sameSim(w) || !sameMatch(w)) mismatch++;
    }
  }
  return { balls, mismatch };
}

// ---- the classic lane is unchanged -----------------------------------------
{
  const w = makeWorld({});
  check('no style: the classic lane (style 0, sim.js)', w.host.style === 0 && !is3d(w.host) && w.guest.style === 0 && !is3d(w.guest));
  w.advance(200);
  const cfg = w.sent.filter((m) => m.t === 'cfg').pop();
  check('no style: the host\'s cfg says style 0', !!cfg && cfg.style === 0);
}

// ---- one iPad on the 3D lane --------------------------------------------------
{
  const w = makeWorld({ solo: true, style: 1 });
  check('one iPad, style 1: the 3D sim', w.host.style === 1 && is3d(w.host));
  const rng = mulberry32(5);
  const r = playOut(w, rng, 20 * 60 * 1000);
  check(`one iPad, 3D lane: a 5-frame game plays to the end (${r.balls} balls, score ${w.host.match.scores[0]})`, w.host.phase === 'over');
  const e0 = w.host.epoch;
  w.host.setStyle(0);
  check('one iPad: the classic lane chosen starts a fresh game on sim.js', w.host.style === 0 && !is3d(w.host) && w.host.epoch === e0 + 1 && w.host.match.count === 0 && w.host.phase === 'roll');
  w.host.setStyle(1);
  check('one iPad: and back to the 3D lane, another fresh game', w.host.style === 1 && is3d(w.host) && w.host.epoch === e0 + 2);
}

// ---- two iPads on the 3D lane -------------------------------------------------
{
  const w = makeWorld({ style: 1, guestStyle: 1, seed: 3 });
  w.advance(300);
  check('two iPads, style 1: host and guest both on the 3D sim', is3d(w.host) && is3d(w.guest) && w.guest.style === 1);
  const rng = mulberry32(11);
  const r = playOut(w, rng, 40 * 60 * 1000);
  w.advance(3000);
  check(`two iPads, 3D lane: the game plays to the end on both (${r.balls} balls, ${w.host.match.scores.join('-')})`, w.host.phase === 'over' && w.guest.phase === 'over');
  check('two iPads, 3D lane: after every ball the guest has the host\'s pins and score', r.mismatch === 0 && sameSim(w) && sameMatch(w), `${r.mismatch} mismatches`);

  // The guest asks for the classic lane: the host starts a fresh game on it for both.
  const e0 = w.host.epoch;
  check('the guest asks for the classic lane (sent)', w.guest.setStyle(0) === true && w.guest.style === 1);
  w.advance(500);
  check('the host answers: both on the classic lane, a fresh game', w.host.style === 0 && w.guest.style === 0 && !is3d(w.host) && !is3d(w.guest) && w.host.epoch === e0 + 1 && w.guest.epoch === e0 + 1 && w.guest.match.count === 0);
  const cfg = w.sent.filter((m) => m.t === 'cfg').pop();
  const st = w.sent.filter((m) => m.t === 'state').pop();
  check('the host\'s cfg and state carry the new style', !!cfg && cfg.style === 0 && !!st && st.style === 0);
  // The host chooses the 3D lane again mid-ball.
  const rng2 = mulberry32(17);
  for (let i = 0; i < 400 && !(w.host.phase === 'run'); i++) {
    w.step();
    for (const tb of [w.host, w.guest]) if (tb.canRoll()) tb.roll(shot(tb, rng2));
  }
  w.advance(200);
  w.host.setStyle(1);
  w.advance(600);
  check('the host changes the lane mid-ball: both on the 3D lane, a fresh game, the same state', w.host.style === 1 && w.guest.style === 1 && is3d(w.guest) && w.host.epoch === w.guest.epoch && w.host.match.count === 0 && sameSim(w) && sameMatch(w));
  const r2 = playOut(w, mulberry32(23), 40 * 60 * 1000);
  w.advance(3000);
  check(`and that game plays to the end in step (${r2.balls} balls)`, w.host.phase === 'over' && r2.mismatch === 0 && sameSim(w));
}

// ---- a guest built on the wrong lane follows the host's state ---------------------
{
  const w = makeWorld({ style: 1, guestStyle: 0, seed: 9 });
  w.advance(500);
  check('a guest started on the classic lane takes the host\'s 3D lane from its cfg and state', w.guest.style === 1 && is3d(w.guest) && sameSim(w));
}

console.log(`\n${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ''}`);
process.exit(failures ? 1 : 0);
