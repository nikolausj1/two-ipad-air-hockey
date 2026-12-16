// Headless test for skee3d's ball physics (games/skee3d/sim.js).
// Run: node tools/recroom-skee3d-test.mjs   (prints "N/N checks passed" last, exit 1 on a failure)
// See docs/rec-room/CONTRACT-skee3d.md sections 4 and 8.
import { TUNING, geometry } from '../public/recroom/games/skee3d/tuning.js';
import { createSim, DT, LIVE_S } from '../public/recroom/games/skee3d/sim.js';
import { THROW } from '../public/recroom/games/skee3d/throw.js';

let checks = 0;
let failures = 0;
function check(cond, msg) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL ' + msg);
  } else console.log('ok   ' + msg);
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const DEG = Math.PI / 180;

const geo = geometry();
const r = geo.ballR;
const bd = geo.board;
const ct = Math.cos(bd.tilt);
const st = Math.sin(bd.tilt);

/** A straight roll from the lane: speed m/s, aim degrees off straight up the lane (+ to the right), start x, side spin about z. */
function launch(speed, aim = 0, x0 = 0, spin = 0, y0 = 0.5) {
  const a = aim * DEG;
  return { pos: [x0, y0, r], vel: [Math.sin(a) * speed, Math.cos(a) * speed, 0], spin: [0, 0, spin] };
}

const KEYS = ['t', 'speed', 'p', 'ring', 'value'];
/** Roll one ball to its end. Returns { kind, value, ring, t, events: [kinds], nudges }. */
function play(sim, l, each) {
  if (!sim.roll(l)) throw new Error('roll refused');
  const kinds = [];
  const evs = [];
  let k = 0;
  while (sim.live && k++ < LIVE_S * 240 + 20) {
    const ev = sim.step(DT);
    for (const e of ev) {
      kinds.push(e.t);
      evs.push(e);
    }
    if (each) each(sim, ev);
  }
  const res = sim.result;
  return { kind: res ? res.t : 'live', value: res ? res.value : null, ring: res ? res.ring : null, t: sim.time, kinds, evs, nudges: sim.nudges };
}
const letter = (o) => (o.kind === 'back' ? 'B' : o.kind === 'live' ? '?' : o.value === 100 ? 'H' : String(o.value / 10));

// ---- the shape ----------------------------------------------------------------------------------
{
  const sim = createSim({ geo, tuning: TUNING, seed: 1 });
  check(sim.ball === null, 'no ball before the first roll');
  check(sim.roll(launch(3)) === true, 'roll() takes a launch');
  const b = sim.ball;
  check(b && b.p.length === 3 && b.v.length === 3 && b.w.length === 3 && b.q.length === 4, 'ball is { p, v, w, q } of 3, 3, 3, 4');
  check(['lane', 'air', 'board', 'drop', 'back'].includes(b.state) && b.ring === null, 'ball.state is one of the five, ring null while rolling');
  check(Math.abs(Math.hypot(...b.q) - 1) < 1e-9, 'q is a unit quaternion');
  check(Math.abs(b.w[0] + b.v[1] / r) < 1e-9 && Math.abs(b.w[2]) < 1e-9, 'released rolling true: w = n x v / r (forward roll about -x)');
  check(sim.roll(launch(3)) === false, 'roll() while a ball is live is refused');
  check(sim.roll({ pos: [0, 0.5, r], vel: [NaN, 3, 0] }) === false, 'roll() with a NaN is refused');
  const e1 = sim.step(DT * 3.5);
  const e2 = sim.step(DT * 0.4);
  check(e1 === e2 && Array.isArray(e1), 'step() returns one reused array');
  check(sim.alpha >= 0 && sim.alpha < 1 && Math.abs(sim.alpha - 0.9) < 1e-6, `alpha is the step left over (${sim.alpha.toFixed(3)} after 3.9 steps: 0.9)`);
  check(sim.time > 0 && Math.abs(sim.time - 3 * DT) < 1e-9, 'time counts whole fixed steps (3 of 3.9)');
  const out = sim.drawPose();
  check(out.p.length === 3 && out.q.length === 4 && out.p[1] > sim.prevP[1] && out.p[1] < b.p[1], 'drawPose() lies between the last two steps');
  check(Math.abs(Math.hypot(...out.q) - 1) < 1e-9, 'the drawn orientation is a unit quaternion');
  const q0 = b.q.slice();
  sim.step(0.2);
  const rolled = Math.hypot(b.q[0] - q0[0], b.q[1] - q0[1], b.q[2] - q0[2], b.q[3] - q0[3]);
  check(rolled > 0.3, `q follows w: the ball turns as it rolls (${rolled.toFixed(2)} in 0.2 s)`);
  sim.reset();
  check(sim.ball === null && sim.stats.balls === 0, 'reset() takes the ball away and zeroes the counts');
}

// ---- determinism, snapshot -----------------------------------------------------------------------
{
  const run = (seed, chunk) => {
    const sim = createSim({ seed });
    sim.roll(launch(3.6, 1.5, 0.05, -8));
    const log = [];
    for (let i = 0; i < 1600 / chunk; i++) {
      for (const e of sim.step(DT * chunk)) log.push([e.t, e.speed, e.ring, e.value, e.p[0], e.p[1], e.p[2]]);
    }
    return { log, ball: JSON.stringify([sim.ball.p, sim.ball.v, sim.ball.w, sim.ball.q, sim.ball.state, sim.ball.ring]), res: sim.result, t: sim.time };
  };
  const A = run(7, 1);
  const B = run(7, 1);
  check(eq(A.log, B.log) && A.ball === B.ball && A.log.length > 3, `same seed, same launch: the same ${A.log.length} events and the same final state, bit for bit`);
  const C = run(7, 4);
  check(eq(A.log, C.log) && A.ball === C.ball, 'stepping 4 fixed steps at a time gives the same result as one at a time');
  const D = run(8, 1);
  check(A.ball !== D.ball, 'another seed shows the ball another face');

  const sim = createSim({ seed: 3 });
  sim.roll(launch(3.3, 0, 0, 0));
  for (let i = 0; i < 200; i++) sim.step(DT);
  const snap = sim.snapshot();
  const rest = (s) => {
    const log = [];
    let k = 0;
    while (s.live && k++ < 3000) for (const e of s.step(DT)) log.push([e.t, e.speed, e.value, e.p[0], e.p[1], e.p[2]]);
    return JSON.stringify([log, s.ball.p, s.ball.q, s.result, s.time, s.stats]);
  };
  const first = rest(sim);
  sim.restore(snap);
  const again = rest(sim);
  check(first === again, 'restore() into the same sim: the rest of the ball plays out bit for bit the same');
  const sim2 = createSim({ seed: 99 });
  sim2.restore(JSON.parse(JSON.stringify(snap)));
  check(rest(sim2) === first, 'restore() of a JSON round trip into a fresh sim: the same again');
}

// ---- the grid: no tunnelling, no NaN, every ball ends -------------------------------------------
const seen = new Set();
const seenFields = { ok: true, bad: '' };
let gridBalls = 0;
let gridLive = 0;
let gridMaxT = 0;
let gridMaxPen = 0;
let gridMaxOut = 0;
let gridNaN = 0;
let gridNudged = 0;
let gridForced = 0;
let gridLost = 0;
const gridEnds = {};
{
  const sim = createSim({ seed: 11 });
  // a penetration, measured here and not in the sim: how deep the ball is into anything solid
  const tb = [0, 0, 0];
  const penetration = (p) => {
    let m = 0;
    const y = p[1];
    if (y <= geo.hop.y0 && Math.abs(p[0]) < geo.rails.innerX) m = Math.max(m, r - p[2]);
    if (y < geo.hop.y1) {
      const top = geo.rails.top + geo.hopZ(y).z;
      if (p[2] < top) m = Math.max(m, Math.abs(p[0]) - (geo.rails.innerX - r));
    } else m = Math.max(m, Math.abs(p[0]) - (geo.walls.uMax - r));
    geo.toBoard(p, tb);
    if (tb[1] >= 0 && tb[1] <= geo.board.length && tb[2] > -r) m = Math.max(m, r - tb[2]);
    if (tb[1] > geo.board.length - r) m = Math.max(m, tb[1] - (geo.board.length - r));
    for (const q of geo.rings) {
      const du = tb[0] - q.c[0];
      const dv = tb[1] - q.c[1];
      if (q.shoe && dv > 0) continue;
      const rho = Math.hypot(du, dv);
      const cap = q.wallT / 2;
      const hc = Math.min(Math.max(tb[2], 0), q.wallH - cap);
      const d = Math.hypot(rho - (q.R - cap), tb[2] - hc);
      m = Math.max(m, r + cap - d);
    }
    return m;
  };
  const checkEvents = (ev) => {
    for (const e of ev) {
      seen.add(e.t);
      if (typeof e.speed !== 'number' || !(e.speed >= 0) || !Array.isArray(e.p) || e.p.length !== 3 || !e.p.every(Number.isFinite)) {
        seenFields.ok = false;
        seenFields.bad = JSON.stringify(e);
      }
      if (e.t === 'drop' && (typeof e.ring !== 'string' || ![10, 20, 30, 40, 50, 100].includes(e.value))) {
        seenFields.ok = false;
        seenFields.bad = 'drop ' + JSON.stringify(e);
      }
      if (e.t === 'back' && e.ring !== undefined) {
        seenFields.ok = false;
        seenFields.bad = 'back ' + JSON.stringify(e);
      }
    }
  };
  const t0 = Date.now();
  for (let s = 0.6; s <= TUNING.maxSpeed + 1e-9; s += 0.4) {
    for (let a = -24; a <= 24; a += 4) {
      for (const sp of [-60, -25, 0, 25, 60]) {
        for (const x0 of [-0.22, 0, 0.22]) {
          const o = play(sim, launch(s, a, x0, sp), (sm, ev) => {
            checkEvents(ev);
            const b = sm.ball;
            if (sm.result && sm.result.t === 'drop') return;
            if (!Number.isFinite(b.p[0] + b.p[1] + b.p[2] + b.v[0] + b.v[1] + b.v[2] + b.q[3])) gridNaN++;
            else {
              const pen = penetration(b.p);
              if (pen > gridMaxPen) gridMaxPen = pen;
              const out = Math.max(Math.abs(b.p[0]) - 0.38, -b.p[1], b.p[1] - 3.9, geo.floorZ - b.p[2]);
              if (out > gridMaxOut) gridMaxOut = out;
            }
          });
          gridBalls++;
          if (o.kind === 'live') gridLive++;
          if (o.t > gridMaxT) gridMaxT = o.t;
          if (o.nudges) gridNudged++;
          const key = o.kind === 'back' ? 'back' : o.value;
          gridEnds[key] = (gridEnds[key] || 0) + 1;
        }
      }
    }
  }
  gridForced = sim.stats.forced;
  gridLost = sim.stats.lost;
  console.log(`grid: ${gridBalls} balls in ${Date.now() - t0} ms; ends ${JSON.stringify(gridEnds)}; longest ${gridMaxT.toFixed(2)} s; deepest overlap ${(gridMaxPen * 1000).toFixed(2)} mm; events seen ${[...seen].sort().join(',')}`);
}
check(gridBalls > 1500, `a dense grid: ${gridBalls} launches (speed 0.6 to ${TUNING.maxSpeed}, aim +-24, side spin +-60, start x +-0.22)`);
check(gridNaN === 0, 'no NaN or infinity in any ball, any step');
check(gridMaxPen < 0.008, `no tunnelling: the deepest overlap with the lane, rails, board, walls or a ring's wall is ${(gridMaxPen * 1000).toFixed(2)} mm (< 8)`);
check(gridMaxOut <= 0, 'no ball ever left the machine (the walls, the floor, the far end)');
check(gridLive === 0 && gridMaxT < LIVE_S, `every ball ends in drop or back within ${LIVE_S} s (the longest took ${gridMaxT.toFixed(2)} s)`);
check(gridForced === 0 && gridLost === 0, `the 10-second fail-safe never fired and no ball was lost (forced ${gridForced}, lost ${gridLost})`);
check(seenFields.ok, 'every event has a speed, a point, and drops name their ring and value' + (seenFields.bad ? ' ' + seenFields.bad : ''));
for (const k of ['hop', 'land', 'rim', 'wall', 'net', 'rail', 'drop', 'back']) check(seen.has(k), `event '${k}' occurs`);

// ---- the fail-safe, over throws a flick can make ------------------------------------------------
{
  const sim = createSim({ seed: 21 });
  let n = 0;
  let nudged = 0;
  let nudges = 0;
  let longest = 0;
  for (let i = 0; i < 1200; i++) {
    // a deterministic scatter: speed 1.9 to 5.2, aim +-7, start x +-0.2, bend +-30
    const u = (k) => {
      const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
      return x - Math.floor(x);
    };
    const o = play(sim, launch(1.9 + 3.3 * u(1), (u(2) - 0.5) * 14, (u(3) - 0.5) * 0.4, (u(4) - 0.5) * 60));
    n++;
    if (o.nudges) nudged++;
    nudges += o.nudges;
    if (o.t > longest) longest = o.t;
    if (o.kind === 'live') nudged += 1000;
  }
  const rate = nudged / n;
  console.log(`fail-safe: ${n} flick-like balls: ${nudged} needed a nudge (${(rate * 100).toFixed(2)}%), ${nudges} nudges in all, forced ${sim.stats.forced}, longest ${longest.toFixed(2)} s`);
  check(sim.stats.forced === 0 && sim.stats.lost === 0, 'flick-like balls: the 10-second fail-safe (forced drop) and the lost-ball catch never fire');
  check(rate < 0.04, `the nudge of a ball at rest on the board is rare: ${(rate * 100).toFixed(2)}% of ${n} flick-like balls (< 4%)`);
  check(longest < 10, `and every one of them ends in under 10 s (${longest.toFixed(2)} s)`);
}

// ---- the tables ------------------------------------------------------------------------------------
const bandOf = (fn, from, to, step) => {
  // the longest run of speeds giving one ring: { ring: [start, end] }
  const best = {};
  let cur = null;
  let start = from;
  let prev = from;
  for (let s = from; s <= to + 1e-9; s += step) {
    const k = fn(s);
    if (k !== cur) {
      if (cur !== null && (!best[cur] || prev - start > best[cur][1] - best[cur][0])) best[cur] = [start, prev];
      cur = k;
      start = s;
    }
    prev = s;
  }
  if (cur !== null && (!best[cur] || prev - start > best[cur][1] - best[cur][0])) best[cur] = [start, prev];
  return best;
};
{
  const sim = createSim({ seed: 5 });
  const cache = new Map();
  const centred = (s) => {
    const k = s.toFixed(3);
    if (!cache.has(k)) cache.set(k, letter(play(sim, launch(s))));
    return cache.get(k);
  };
  let line = '';
  for (let s = 1.5; s <= 6.0 + 1e-9; s += 0.05) line += `${s.toFixed(2)}:${centred(s)} `;
  console.log('centred straight roll, launch speed m/s -> ring (1 = 10 ... 5 = 50, H = 100, B = came back):\n' + line);
  const bands = bandOf(centred, 1.5, 4.0, 0.02);
  const width = (k) => (bands[k] ? bands[k][1] - bands[k][0] + 0.02 : 0);
  console.log('widest centred band of each ring (m/s): ' + ['B', '1', '2', '3', '4', '5'].map((k) => `${k}: ${bands[k] ? bands[k][0].toFixed(2) + '-' + bands[k][1].toFixed(2) + ' (' + width(k).toFixed(2) + ')' : 'none'}`).join('  '));
  check(centred(0.8) === 'B' && centred(1.2) === 'B' && centred(1.7) === 'B', 'a soft roll (0.8, 1.2, 1.7 m/s) is too slow to crest the hop and comes back');
  check(width('1') >= 0.25 && width('2') >= 0.25, `the 10 and 20 are easy: bands ${width('1').toFixed(2)} and ${width('2').toFixed(2)} m/s wide (>= 0.25)`);
  check(width('3') >= 0.25, `the 30 band is ${width('3').toFixed(2)} m/s wide (>= 0.25)`);
  check(width('4') >= 0.25, `the 40 needs touch: its band is ${width('4').toFixed(2)} m/s wide (>= 0.25)`);
  check(width('5') >= 0.12, `the 50 needs more: its band is ${width('5').toFixed(2)} m/s wide (>= 0.12)`);
  const first = (k) => (bands[k] ? bands[k][0] : Infinity);
  check(first('1') < first('2') && first('2') < first('3') && first('3') < first('4') && first('4') < first('5'), 'harder rolls reach farther rings: the 10, 20, 30, 40, 50 bands come in that order');
  check(bands['4'] && bands['4'][0] <= THROW.speed40 && bands['4'][1] >= THROW.speed40, `throw.js's speed40 of ${THROW.speed40} m/s is inside the 40 band`);
  check(bands['5'] && bands['5'][1] < 4.0, 'the 50 band lies below 4 m/s (a 20% harder flick than the 40)');
  const hard = Array.from({ length: 41 }, (_, i) => centred(6.5 + i * 0.1)).join('');
  const hardB = hard.split('B').length - 1;
  check(hardB <= 2, `a hard roll almost never comes back unplayed: ${hardB} of 41 (6.5 to 10.5 m/s, centred) came back after a freak bounce over the horseshoe`);

  // aim x speed. The 100 pockets are in the far corners: aim and speed both matter.
  console.log('aim (deg, rows) x launch speed (4.0 .. 5.8 m/s step 0.05), from x 0: 1-5 rings, H a 100');
  const hundreds = { l: 0, r: 0 };
  const hunSet = [];
  for (let a = -8; a <= 8 + 1e-9; a += 0.5) {
    let row = a.toFixed(1).padStart(5) + ' ';
    for (let s = 4.0; s <= 5.8 + 1e-9; s += 0.05) {
      const o = play(sim, launch(s, a, 0, 0));
      row += letter(o);
      if (o.value === 100) {
        if (o.ring === 'c100l') hundreds.l++;
        else hundreds.r++;
        hunSet.push([a, s, o.ring]);
      }
    }
    console.log(row);
  }
  check(hundreds.l >= 10 && hundreds.r >= 10, `both 100 pockets are reachable by straight rolls from the middle (left ${hundreds.l}, right ${hundreds.r} of the grid)`);
  const mirror = hunSet.filter((h) => hunSet.some((g) => Math.abs(g[0] + h[0]) < 1e-9 && Math.abs(g[1] - h[1]) < 1e-9 && g[2] !== h[2])).length;
  check(mirror >= hunSet.length * 0.5, `the two pockets are mirror images (${mirror} of ${hunSet.length} hitting launches have a mirror twin)`);

  // How hard is a 100 for a hand that aims at it and is a little off? Gaussian aim (2 degrees) and
  // speed (5%) scatter around the best aim and speed, a fixed seed.
  let best = null;
  let bestN = -1;
  for (const [a, s] of hunSet) {
    if (a < 0) continue;
    let n = 0;
    for (let da = -0.5; da <= 0.5; da += 0.25) for (let ds = -0.1; ds <= 0.1; ds += 0.05) if (play(sim, launch(s + ds, a + da)).value === 100) n++;
    if (n > bestN) {
      bestN = n;
      best = [a, s];
    }
  }
  let hits = 0;
  const N = 400;
  let seed = 12345;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return ((seed >>> 0) + 0.5) / 4294967296;
  };
  const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
  for (let i = 0; i < N; i++) if (play(sim, launch(best[1] * (1 + 0.05 * gauss()), best[0] + 2 * gauss(), 0, 0)).value === 100) hits++;
  const p100 = hits / N;
  console.log(`a flick aimed at the right-hand 100 (aim ${best[0].toFixed(2)}, speed ${best[1].toFixed(2)}), scatter 2 degrees and 5%: ${hits}/${N} = ${(p100 * 100).toFixed(1)}% drop in a 100`);
  check(p100 >= 0.05 && p100 <= 0.35, `a skilled flick makes a 100 about one try in eight: ${(p100 * 100).toFixed(1)}% (5 to 35%)`);
}

// ---- spin ---------------------------------------------------------------------------------------------
{
  const sim = createSim({ seed: 2 });
  const xAt = (spin, y) => {
    sim.roll(launch(3.3, 0, 0, spin));
    let k = 0;
    while (sim.live && sim.ball.p[1] < y && k++ < 3000) sim.step(DT);
    const x = sim.ball.p[0];
    const wz = sim.ball.w[2];
    while (sim.live && k++ < 6000) sim.step(DT);
    return { x, wz };
  };
  const a = xAt(0, 2.0);
  const b = xAt(-15, 2.0);
  const c = xAt(15, 2.0);
  check(a.x === 0, 'a straight roll with no spin stays exactly on the centre line (x = 0 to the last bit)');
  check(b.x > 0.05 && c.x < -0.05 && Math.abs(b.x + c.x) < 1e-6, `side spin curves the ball the right way: spin -15 (clockwise) goes right ${b.x.toFixed(3)} m, +15 goes left ${c.x.toFixed(3)} m, mirror images`);
  const d = xAt(-30, 2.0);
  check(d.x > b.x * 1.5, `twice the spin curves it about twice as far (${d.x.toFixed(3)} m against ${b.x.toFixed(3)})`);
  check(Math.abs(b.wz) < 15 * 0.7 && Math.abs(b.wz) > 15 * 0.3, `the spin is used up: |w_z| ${Math.abs(b.wz).toFixed(1)} of 15 left after 2 m of lane`);
  // banks
  const bank = (spin, aim) => {
    sim.roll(launch(3.6, aim, 0, spin));
    const xs = [];
    let rails = 0;
    let railAt = null;
    let k = 0;
    while (sim.live && k++ < 3000) {
      for (const e of sim.step(DT)) if (e.t === 'rail') {
        rails++;
        if (!railAt) railAt = e.p.slice();
      }
      if (sim.ball.p[1] < geo.hop.y0) xs.push(sim.ball.p[0]);
    }
    return { rails, railAt, maxX: Math.max(...xs), minX: Math.min(...xs), result: sim.result };
  };
  const hook = bank(-45, 0);
  check(hook.rails >= 1 && hook.railAt[0] > 0.2, `a hard-spun ball (-45) curves into the right rail and banks (${hook.rails} rail hits, the first at x ${hook.railAt ? hook.railAt[0].toFixed(2) : 'none'})`);
  const mir = bank(45, 0);
  check(mir.rails >= 1 && mir.railAt[0] < -0.2, 'and the same spun the other way banks off the left rail');
  const plain = bank(0, 0);
  check(plain.rails === 0, 'a straight, unspun ball never touches a rail');
  const off = bank(0, 9);
  check(off.rails >= 1 && off.minX > -0.23 && off.maxX < 0.23, `a ball aimed into a rail banks off it and stays on the lane (${off.rails} hits, x within +-0.23)`);
}

// ---- a short ball comes back ---------------------------------------------------------------------------
{
  const sim = createSim({ seed: 6 });
  const o = play(sim, launch(1.2));
  check(o.kind === 'back' && !o.kinds.includes('hop') && !o.kinds.includes('drop'), `a roll at 1.2 m/s climbs the hop, stalls, rolls back: 'back', never 'hop' or 'drop' (${o.t.toFixed(2)} s)`);
  const ev = o.evs.find((e) => e.t === 'back');
  check(ev && ev.p[1] > geo.hop.y0, `and 'back' is called as it turns on the hop, not a long roll later (at y ${ev ? ev.p[1].toFixed(2) : '-'})`);
  const o2 = play(sim, launch(0.45));
  check(o2.kind === 'back' && o2.t < 8, `a roll that dies on the lane (0.45 m/s) is 'back' too (${o2.t.toFixed(2)} s)`);
  // some launch just short of the crest ends in the gutter or comes back, never in play
  let gut = 0;
  for (let s = 1.7; s <= 2.1; s += 0.02) {
    const q = play(sim, launch(s));
    if (q.kind === 'back') gut++;
  }
  check(gut >= 5, `rolls that only just fail to make it (1.7 to 2.1 m/s) come back (${gut} of 21)`);
  let ended = null;
  const o3 = play(sim, launch(THROW.speed40));
  check(o3.kind === 'drop' && o3.value === 40 && sim.ball.state === 'drop' && sim.ball.ring === 'c40', 'a centred speed40 roll drops in the 40: ball.state is \'drop\' and ball.ring \'c40\'');
  const dropEv = o3.evs.find((e) => e.t === 'drop');
  check(dropEv && dropEv.ring === 'c40' && dropEv.value === 40, "the 'drop' event carries the ring id and the value");
  const rest = [];
  for (let i = 0; i < 400; i++) sim.step(DT);
  geo.toBoard(sim.ball.p, rest);
  check(sim.settled && rest[2] < -0.1 && Math.hypot(rest[0] - geo.rings[3].hole.c[0], rest[1] - geo.rings[3].hole.c[1]) < 0.01, 'the dropped ball sinks into its hole and rests at the bottom');
  const hopEv = o3.evs.find((e) => e.t === 'hop');
  check(hopEv && hopEv.speed > 2 && hopEv.p[1] > 2.55 && hopEv.p[1] < 2.7, `'hop' is called as the ball leaves the lip (${hopEv ? hopEv.speed.toFixed(1) : '-'} m/s)`);
  const landEv = o3.evs.find((e) => e.t === 'land');
  check(o3.kinds.indexOf('hop') < o3.kinds.indexOf('drop'), 'the hop comes before the drop');
}

// ---- how it moves: air time, the bounce, the rim --------------------------------------------------------
{
  const sim = createSim({ seed: 4 });
  let tLip = null;
  let tDown = null;
  let air = 0;
  let maxZ = 0;
  const o = play(sim, launch(THROW.speed40), (s, ev) => {
    if (s.ball.state === 'air') air += DT;
    if (s.ball.p[2] > maxZ) maxZ = s.ball.p[2];
  });
  check(air > 0.25 && air < 0.8, `the ball hangs in the air a believable moment: ${air.toFixed(2)} s over the board (0.25 to 0.8)`);
  check(maxZ > 0.2 && maxZ < 0.7, `and peaks ${maxZ.toFixed(2)} m above the lane`);
  // a landing bounces a little: count 'land' events, and the apex after a landing
  let bounced = 0;
  let rim = 0;
  let total = 0;
  const sim2 = createSim({ seed: 8 });
  for (let s = 2.0; s <= 5.0; s += 0.1) {
    for (const x0 of [-0.1, 0.05, 0.15]) {
      const q = play(sim2, launch(s, 0, x0));
      total++;
      if (q.kinds.includes('land')) bounced++;
      if (q.kinds.includes('rim')) rim++;
    }
  }
  check(bounced / total > 0.2, `balls land with a bounce: ${bounced} of ${total} balls have a 'land' impact`);
  check(rim / total > 0.3, `rims are struck often (${rim} of ${total}); a ball sits on one, rattles and falls`);
}

// ---- energy never grows ------------------------------------------------------------------------------------
{
  const sim = createSim({ seed: 13 });
  const m = geo.ballMass;
  const I = TUNING.ballInertiaK * m * r * r;
  const energy = (b) => m * TUNING.gravity * b.p[2] + 0.5 * m * (b.v[0] ** 2 + b.v[1] ** 2 + b.v[2] ** 2) + 0.5 * I * (b.w[0] ** 2 + b.w[1] ** 2 + b.w[2] ** 2);
  let worst = -Infinity;
  let worstMsg = '';
  let n = 0;
  let nudgedSkipped = 0;
  for (let s = 1.5; s <= 9; s += 0.5) {
    for (const a of [-12, -3, 0, 5, 14]) {
      for (const sp of [-30, 0, 30]) {
        if (!sim.roll(launch(s, a, 0.04, sp))) throw new Error('roll refused');
        const e0 = energy(sim.ball);
        let k = 0;
        let grew = -Infinity;
        while (sim.live && k++ < 3000) {
          sim.step(DT);
          if (sim.result) break;
          const g = energy(sim.ball) - e0;
          if (g > grew) grew = g;
        }
        n++;
        if (sim.nudges) {
          nudgedSkipped++;
          continue;
        }
        if (grew > worst) {
          worst = grew;
          worstMsg = `speed ${s} aim ${a} spin ${sp}`;
        }
      }
    }
  }
  console.log(`energy: ${n} balls (${nudgedSkipped} nudged ones skipped); the most the ball's energy ever exceeded its launch energy: ${(worst * 1000).toFixed(3)} mJ (${worstMsg})`);
  check(worst < 0.002, `energy never grows: no ball ever had more than 2 mJ over its launch energy (worst ${(worst * 1000).toFixed(3)} mJ)`);
}

// ---- the tuning is live --------------------------------------------------------------------------------------
{
  const soft = createSim({ tuning: { ...TUNING, laneRollRes: 0.12 }, seed: 1 });
  const base = createSim({ seed: 1 });
  const reach = (s) => {
    s.roll(launch(2.05));
    let k = 0;
    while (s.live && k++ < 3000) s.step(DT);
    return s.result.t;
  };
  check(reach(soft) === 'back' && reach(base) === 'drop', 'tuning is read: a rougher lane (laneRollRes 0.12) turns a 2.05 m/s roll that just makes it into one that comes back');
  const curved = createSim({ tuning: { ...TUNING, spinCurve: 0.03 }, seed: 1 });
  const xa = (s) => {
    s.roll(launch(3.3, 0, 0, -10));
    let k = 0;
    while (s.live && s.ball.p[1] < 2.0 && k++ < 3000) s.step(DT);
    return s.ball.p[0];
  };
  check(xa(curved) > xa(base) * 1.8, 'and a larger spinCurve curves it more');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
