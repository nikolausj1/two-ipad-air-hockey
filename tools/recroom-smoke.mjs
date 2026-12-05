// Headless smoke test for Rec Room: tuning, shuffleboard sim, turns.
// Run: node tools/recroom-smoke.mjs
import { TUNING, TUNING_META, sanitizeTuning, laneGeometry } from '../public/recroom/tuning.js';
import { createSim, DT, FALL_S, ST } from '../public/recroom/games/shuffleboard/sim.js';
import { createTurns, PHASE } from '../public/recroom/turns.js';

const cfg = { W: 810, H: 1080, G: 100 };
let failures = 0;
let checks = 0;
function check(cond, msg) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

function runOut(sim, max = 6000) {
  let n = 0;
  const evs = [];
  while (sim.moving && n++ < max) for (const e of sim.step()) evs.push({ ...e });
  return evs;
}
function zoneOf(geo, y) {
  if (y < geo.y0) return 'off far end';
  if (y <= geo.zone3Y) return '3 zone';
  if (y <= geo.zone2Y) return '2 zone';
  if (y <= geo.farFoulY) return '1 zone';
  return 'short of far foul line';
}
function rest(sim, owner, x, y) {
  const p = sim.shoot({ owner, x, y, vx: 0, vy: 0 });
  p.st = ST.REST;
  return p;
}

// ---- geometry
{
  const g = laneGeometry(cfg, TUNING);
  check(near(g.x0 + g.x1, g.W) && near(g.y0 + g.y1, g.L), 'geometry: board symmetric about the lane centre');
  check(g.y0 < g.zone3Y && g.zone3Y < g.zone2Y && g.zone2Y < g.farFoulY && g.farFoulY < g.H, 'geometry: y0 < zone3 < zone2 < far foul < seam');
  check(g.H + g.G < g.nearFoulY && g.nearFoulY < g.y1, 'geometry: seam < near foul < board end');
  const inGap = (y) => y >= g.H && y <= g.H + g.G;
  check(!inGap(g.farFoulY) && !inGap(g.nearFoulY) && !inGap(g.zone3Y) && !inGap(g.zone2Y), 'geometry: no line inside the seam gap');
  check(g.holdMinX > g.x0 && g.holdMaxX < g.x1 && g.holdMaxY < g.y1 && g.homeY > g.nearFoulY, 'geometry: hold limits inside the board, home in the approach area');
}

// ---- lone puck
{
  const geo = laneGeometry(cfg, TUNING);
  const dist = (v) => {
    const sim = createSim(cfg, TUNING);
    const p = sim.shoot({ owner: 0, x: 405, y: geo.nearFoulY, vx: 0, vy: -v });
    const evs = runOut(sim);
    const off = evs.find((e) => e.type === 'off');
    return { d: geo.nearFoulY - p.y, off, y: p.y, evs, left: sim.pucks.length, st: p.st };
  };
  const a = dist(1000);
  check(a.left === 1 && a.st === ST.REST && a.d > 0 && a.evs.some((e) => e.type === 'stop'), 'lone puck: decelerates, stops and emits stop');
  const b = dist(2000);
  check(b.d > a.d * 2, 'lone puck: a faster release goes clearly farther');
  console.log('     release px/s | stop distance px | result');
  for (const v of [1000, 2000, 3000, 4000, 5000, 6000]) {
    const r = dist(v);
    const res = r.off ? `fell off the ${r.off.side} end` : zoneOf(geo, r.y);
    console.log(`     ${String(v).padStart(12)} | ${r.off ? '     -' : String(Math.round(r.d)).padStart(6)}           | ${res}`);
  }
  const m = dist(3000);
  check(!m.off && Math.abs(m.y - (geo.y0 + geo.farFoulY) / 2) < 250, 'lone puck: 3000 px/s stops roughly mid scoring area');
  const t = dist(6000);
  check(t.off && t.off.side === 'far', 'lone puck: top of the range goes off the far end');
}

// ---- straight shot across the seam
{
  const sim = createSim(cfg, TUNING);
  const p = sim.shoot({ owner: 0, x: 405, y: sim.geo.nearFoulY, vx: 0, vy: -3500 });
  let straight = true;
  let crossed = false;
  let before = false;
  let smooth = true;
  let prevY = p.y;
  let prevV = p.vy;
  let prevStep = Infinity;
  let n = 0;
  while (p.st === ST.MOVING && n++ < 5000) {
    sim.step();
    if (p.st !== ST.MOVING) break;
    if (p.x !== 405) straight = false;
    const dy = prevY - p.y;
    if (dy < 0 || dy > prevStep + 1e-9) smooth = false; // step length never grows
    if (Math.abs(p.vy) > Math.abs(prevV) + 1e-9) smooth = false; // speed never grows
    if (Math.abs(dy - -prevV * DT) > 0.05 * -prevV * DT + 0.1) smooth = false; // step matches speed
    if (prevY > sim.geo.H + sim.geo.G) before = true;
    if (before && p.y < sim.geo.H) crossed = true;
    prevStep = dy;
    prevY = p.y;
    prevV = p.vy;
  }
  check(straight, 'straight shot: x never changes');
  check(crossed, 'straight shot: crosses the seam region');
  check(smooth, 'straight shot: step length and speed change smoothly, no jump at the seam');
}

// ---- collisions
{
  const sim = createSim(cfg, TUNING);
  const r = sim.geo.r;
  const rp = rest(sim, 1, 405, 1000);
  const hitter = sim.shoot({ owner: 0, x: 405, y: 1000 + 4 * r, vx: 0, vy: -1500 });
  let hits = 0;
  let vAfter = 0;
  for (let i = 0; i < 40; i++) {
    for (const e of sim.step()) if (e.type === 'hit') hits++;
    if (hits && !vAfter) vAfter = -rp.vy;
  }
  check(hits === 1, 'collision: head-on hit emits one hit event');
  check(vAfter > 0.9 * 1300 && Math.abs(hitter.vy) < 0.15 * 1500, 'collision: head-on transfers nearly all speed to the resting puck');
  check(rp.st === ST.MOVING, 'collision: resting puck is woken');
}
{
  const sim = createSim(cfg, TUNING);
  const r = sim.geo.r;
  const a = rest(sim, 1, 405, 900);
  const b = sim.shoot({ owner: 0, x: 405 + r, y: 900 + 3 * r, vx: 0, vy: -2000 });
  const p0 = 2000;
  for (let i = 0; i < 20; i++) sim.step();
  check(Math.abs(a.vx) > 50 && Math.abs(b.vx) > 50 && a.vx * b.vx < 0, 'collision: off-centre hit sends the pucks apart sideways');
  check(Math.hypot(a.vx + b.vx, a.vy + b.vy) <= p0, 'collision: total momentum does not increase');
  check(Math.hypot(a.x - b.x, a.y - b.y) >= 2 * r - 1e-6, 'collision: no overlap remains');
}
{
  const sim = createSim(cfg, TUNING);
  const r = sim.geo.r;
  for (let i = 0; i < 4; i++) rest(sim, i % 2, 300 + i * 70, 700 + (i % 2) * 40);
  sim.shoot({ owner: 0, x: 400, y: 1000, vx: 100, vy: -2500 });
  for (let i = 0; i < 600; i++) sim.step();
  const live = sim.pucks.filter((p) => p.st !== ST.FALLING);
  let ok = true;
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      if (Math.hypot(live[i].x - live[j].x, live[i].y - live[j].y) < 2 * r - 1e-3) ok = false;
    }
  }
  check(ok, 'collision: no overlap among pucks after a scattered scene');
}

// ---- falling
{
  const run = (x, y, vx, vy) => {
    const sim = createSim(cfg, TUNING);
    const p = sim.shoot({ owner: 0, x, y, vx, vy });
    const evs = [];
    let n = 0;
    let fellAt = -1;
    while (sim.moving && n++ < 2000) {
      for (const e of sim.step()) evs.push({ ...e });
      if (p.st === ST.FALLING && fellAt < 0) fellAt = n;
    }
    return { sim, evs, n, fellAt };
  };
  for (const [name, args] of [
    ['left', [300, 1500, -1200, 0]],
    ['right', [500, 1500, 1200, 0]],
    ['far', [400, 300, 0, -1500]],
    ['near', [400, 2150, 0, 1200]],
  ]) {
    const r = run(...args);
    const offs = r.evs.filter((e) => e.type === 'off');
    check(offs.length === 1 && offs[0].side === name, `falling: off the ${name} edge emits exactly one off event with side '${name}'`);
    check(r.sim.pucks.length === 0 && Math.abs((r.n - r.fellAt) * DT - FALL_S) < 3 * DT, `falling: ${name} puck is deleted after FALL_S`);
  }
  const sim = createSim(cfg, TUNING);
  const r = sim.geo.r;
  const rp = rest(sim, 1, 400, 500);
  const f = sim.shoot({ owner: 0, x: 400, y: 500 + r, vx: 0, vy: 0 });
  f.st = ST.FALLING;
  f.vy = -30;
  for (let i = 0; i < 5; i++) sim.step();
  check(rp.st === ST.REST && rp.x === 400 && rp.y === 500, 'falling: a falling puck does not collide');
}

// ---- settle
{
  const sim = createSim(cfg, TUNING);
  const r = sim.geo.r;
  const far = sim.geo.farFoulY;
  const shortP = rest(sim, 0, 300, far - r + 5);
  const behind = rest(sim, 0, 500, far + 10);
  const deep = rest(sim, 0, 400, 300);
  const exact = rest(sim, 1, 600, far - r);
  const res = sim.settle();
  const ids = sim.pucks.map((p) => p.id);
  check(res.removed.length === 2 && res.removed.includes(shortP.id) && res.removed.includes(behind.id), 'settle: removes pucks not fully past the far foul line');
  check(ids.length === 2 && ids.includes(deep.id) && ids.includes(exact.id), 'settle: keeps pucks fully past the line');
}

// ---- determinism
{
  const mk = () => {
    const s = createSim(cfg, TUNING);
    s.shoot({ owner: 0, x: 405, y: s.geo.nearFoulY, vx: 40, vy: -2600 });
    return s;
  };
  const a = mk();
  const b = mk();
  let same = true;
  for (let i = 0; i < 900 && same; i++) {
    if (i === 100) {
      for (const s of [a, b]) s.shoot({ owner: 1, x: 380, y: s.geo.nearFoulY, vx: -10, vy: -3300 });
    }
    a.step();
    b.step();
    if (JSON.stringify(a.getState()) !== JSON.stringify(b.getState())) same = false;
  }
  check(same, 'determinism: two sims with the same shots match bit for bit at every step');
  const c = mk();
  c.shoot({ owner: 1, x: 380, y: c.geo.nearFoulY - 300, vx: 0, vy: -1800 });
  for (let i = 0; i < 60; i++) c.step();
  const d = createSim(cfg, TUNING);
  d.setState(JSON.parse(JSON.stringify(c.getState())));
  let same2 = true;
  for (let i = 0; i < 600 && same2; i++) {
    c.step();
    d.step();
    if (JSON.stringify(c.getState()) !== JSON.stringify(d.getState())) same2 = false;
  }
  check(same2, 'determinism: setState(getState()) mid-motion then stepping both gives identical results');
}

// ---- tunnelling
{
  const sim = createSim(cfg, TUNING);
  const rp = rest(sim, 1, 405, 900);
  const p = sim.shoot({ owner: 0, x: 405, y: sim.geo.nearFoulY, vx: 0, vy: -1e9 });
  check(Math.abs(Math.hypot(p.vx, p.vy) - TUNING.maxSpeed) < 1e-6, 'shoot: speed capped at maxSpeed');
  let hit = false;
  let passed = false;
  for (let i = 0; i < 200; i++) {
    for (const e of sim.step()) if (e.type === 'hit') hit = true;
    if (!hit && p.y < rp.y - sim.geo.r) passed = true;
  }
  check(hit && !passed, 'no tunnelling: a maxSpeed puck hits a resting puck instead of passing through');
}

// ---- turns
{
  const t = createTurns({ shotsPerRound: 8 });
  check(t.phase === PHASE.AIM && t.turn === 0 && t.shot === 0 && t.round === 1, 'turns: starts in AIM, seat 0, round 1');
  check(t.canShoot(0) && !t.canShoot(1), 'turns: only the shooting seat can shoot');
  const seats = [];
  let ok = true;
  for (let i = 1; i <= 7; i++) {
    seats.push(t.turn);
    ok = ok && t.onShot() && t.phase === PHASE.MOVING && t.shot === i && !t.canShoot(t.turn);
    ok = ok && t.onSettled().roundOver === false && t.phase === PHASE.SPIN;
    ok = ok && t.onSpinDone() && t.phase === PHASE.AIM;
  }
  check(ok && seats.join('') === '0101010' && t.turn === 1, 'turns: AIM -> MOVING -> SPIN -> AIM alternates seats');
  check(t.onShot() === true && t.onShot() === false && t.shot === 8, 'turns: onShot outside AIM returns false and changes nothing');
  const last = t.onSettled();
  check(last.roundOver === true && t.phase === PHASE.PAUSE, 'turns: the 8th shot goes to PAUSE');
  t.onPauseDone();
  check(t.phase === PHASE.SPIN && t.shot === 0 && t.round === 2, 'turns: onPauseDone resets shot, bumps round, enters SPIN');
  t.onSpinDone();
  check(t.phase === PHASE.AIM && t.turn === 0, 'turns: after the pause the other seat shoots');
  check(t.angleFor(0) === 0 && t.angleFor(1) === Math.PI, 'turns: angleFor');
  const u = createTurns({ shotsPerRound: 0 });
  let paused = false;
  for (let i = 0; i < 30; i++) {
    u.onShot();
    if (u.onSettled().roundOver || u.phase === PHASE.PAUSE) paused = true;
    u.onSpinDone();
  }
  check(!paused && u.shot === 30 && u.round === 1, 'turns: shotsPerRound 0 never pauses');
  t.onShot();
  const s = t.getState();
  const v = createTurns();
  v.setState(JSON.parse(JSON.stringify(s)));
  check(JSON.stringify(v.getState()) === JSON.stringify(s), 'turns: getState/setState round-trips');
  const w = createTurns({ firstSeat: 1 });
  w.setShotsPerRound(3);
  check(w.turn === 1 && w.getState().shotsPerRound === 3, 'turns: firstSeat and setShotsPerRound');
}

// ---- sanitizeTuning
{
  check(JSON.stringify(sanitizeTuning({})) === JSON.stringify(TUNING), 'sanitizeTuning: fills defaults');
  check(!('bogus' in sanitizeTuning({ bogus: 1 })), 'sanitizeTuning: drops unknown keys');
  const c = sanitizeTuning({ friction: -5, maxSpeed: 1e9, restitution: 7, drag: 'x', shotsPerRound: 3.6, flickGain: NaN });
  check(c.friction >= 0 && c.maxSpeed <= 12000 && c.restitution === 1 && c.drag === TUNING.drag && c.shotsPerRound === 4 && c.flickGain === TUNING.flickGain, 'sanitizeTuning: clamps, replaces non-numbers, rounds shotsPerRound');
  const def = JSON.stringify(TUNING);
  check(JSON.stringify(sanitizeTuning(null)) === def && JSON.stringify(sanitizeTuning(42)) === def && JSON.stringify(sanitizeTuning('s')) === def, 'sanitizeTuning: survives null and non-objects');
  check(TUNING_META.every((m) => m.key in TUNING && m.min < m.max && m.step > 0), 'TUNING_META: entries are valid');
}

// Lowering shots per round below the shots already taken must still end the round.
{
  const t = createTurns({ shotsPerRound: 8 });
  for (let i = 0; i < 5; i++) {
    t.onShot();
    t.onSettled();
    t.onSpinDone();
  }
  t.setShotsPerRound(3);
  t.onShot();
  const r = t.onSettled();
  check(r.roundOver === true && t.phase === PHASE.PAUSE, 'turns: lowering shotsPerRound mid-round still ends the round');
}

console.log(failures ? `\n${failures} of ${checks} checks FAILED` : `\nAll ${checks} checks passed`);
process.exit(failures ? 1 : 0);
