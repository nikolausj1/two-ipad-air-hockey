// Headless smoke test for Rec Room: tuning, shuffleboard sim, turns.
// Run: node tools/recroom-smoke.mjs
import { TUNING, TUNING_META, sanitizeTuning, laneGeometry } from '../public/recroom/tuning.js';
import { createSim, DT, FALL_S, ST } from '../public/recroom/games/shuffleboard/sim.js';
import { createTurns, PHASE } from '../public/recroom/turns.js';
import { LOOKS, COSMIC_MOTION } from '../public/recroom/games/shuffleboard/theme.js';
import { PUCKS_EACH, TARGETS, DEFAULT_TARGET, puckValue, scoreRound, createMatch } from '../public/recroom/games/shuffleboard/rules.js';
// These checks are the Table rules (the original scoring); the Difference rule has its own test, tools/recroom-shuffle-rules-test.mjs.
const scoreTable = (geo, pucks) => scoreRound(geo, pucks, 'table');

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
  check(near(g.x0 + g.x1, g.W), 'geometry: board centred between the side gutters');
  check(near(g.y0, TUNING.endFrac * g.H) && near(g.L - g.y1, TUNING.nearEndFrac * g.H), 'geometry: far and near end gaps follow endFrac and nearEndFrac');
  check(g.x0 >= 2 * g.r && g.y0 >= 2 * g.r, 'geometry: a puck fits flat in the side and far gutters');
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
  // 2500 since the defaults became friction 1000 and drag 1.2 (2026-12-17; it was 3000 on 900 and 1.8)
  const m = dist(2500);
  check(!m.off && Math.abs(m.y - (geo.y0 + geo.farFoulY) / 2) < 250, 'lone puck: 2500 px/s stops roughly mid scoring area');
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
  const t = createTurns();
  check(t.phase === PHASE.AIM && t.turn === 0 && t.next === 0, 'turns: starts in AIM facing seat 0');
  check(t.canShoot(0) && !t.canShoot(1), 'turns: only the shooting seat can shoot');
  check(t.onShot() === true && t.phase === PHASE.MOVING && !t.canShoot(0) && t.onShot() === false, 'turns: onShot is AIM -> MOVING, false in any other phase');
  check(t.onSettled({ roundOver: false }) === true && t.phase === PHASE.SPIN && t.next === 1 && t.turn === 0, 'turns: settle without round over goes to SPIN toward the other seat');
  check(t.onSettled({ roundOver: false }) === false && t.onPauseDone({ nextSeat: 0 }) === false, 'turns: onSettled and onPauseDone are false in the wrong phase');
  check(t.onSpinDone() === true && t.phase === PHASE.AIM && t.turn === 1 && t.onSpinDone() === false, 'turns: onSpinDone is SPIN -> AIM and the table now faces next');
  t.onShot();
  check(t.onSettled({ roundOver: true }) === true && t.phase === PHASE.PAUSE && t.turn === 1, 'turns: settle with roundOver goes to PAUSE');
  check(t.onPauseDone({ nextSeat: 0 }) === true && t.phase === PHASE.SPIN && t.next === 0, 'turns: PAUSE -> SPIN when the next shooter is the other seat');
  t.onSpinDone();
  check(t.phase === PHASE.AIM && t.turn === 0, 'turns: spin done faces the next shooter');
  t.onShot();
  t.onSettled({ roundOver: true });
  check(t.onPauseDone({ nextSeat: 0 }) === true && t.phase === PHASE.AIM && t.turn === 0, 'turns: PAUSE -> AIM with no spin when the table already faces the next shooter');
  t.onShot();
  t.onSettled({ roundOver: true });
  t.onPauseDone({ over: true });
  check(t.phase === PHASE.OVER && !t.canShoot(0) && !t.canShoot(1) && t.onShot() === false, 'turns: over goes to OVER and nobody can shoot');
  t.restart({ nextSeat: 1 });
  check(t.phase === PHASE.SPIN && t.next === 1 && t.turn === 0, 'turns: restart spins when the next seat differs from the one the table faces');
  t.restart({ nextSeat: 0 });
  check(t.phase === PHASE.AIM && t.turn === 0 && t.next === 0, 'turns: restart goes straight to AIM when the table already faces that seat');
  check(t.angleFor(0) === 0 && t.angleFor(1) === Math.PI, 'turns: angleFor');
  t.onShot();
  const s = t.getState();
  const v = createTurns();
  v.setState(JSON.parse(JSON.stringify(s)));
  check(JSON.stringify(s) === '{"phase":"moving","turn":0,"next":0}' && JSON.stringify(v.getState()) === JSON.stringify(s), 'turns: getState/setState round-trips { phase, turn, next }');
  check(createTurns({ firstSeat: 1 }).turn === 1, 'turns: firstSeat');
}

// ---- scoring: worked examples
{
  const geo = laneGeometry(cfg, TUNING);
  const r = geo.r;
  const plain = JSON.stringify(TUNING);
  check(JSON.stringify(TUNING) === plain && PUCKS_EACH === 4 && DEFAULT_TARGET === 15 && TARGETS.join() === '11,15,21', 'rules: constants');
  // yFor('3', 'in') puts a puck 1 px fully inside that zone; 'out' 1 px short of it (lower value).
  const edge = { 3: geo.zone3Y, 2: geo.zone2Y, far: geo.farFoulY };
  const yIn = (line) => edge[line] - r - 1; // fully past the line by 1 px
  const yOut = (line) => edge[line] - r + 1; // 1 px short of fully past
  const val = (y) => puckValue(geo, { id: 1, owner: 0, x: 405, y });
  check(val(yIn('far')) === 1 && val(yOut('far')) === 0, 'value: 1 px past the far foul line scores 1, 1 px short scores 0');
  check(val(edge.far - r) === 1, 'value: a puck touching the far foul line (fully past it exactly) still counts as 1');
  check(val(yIn(2)) === 2 && val(yOut(2)) === 1, 'value: 2 zone starts when fully past the 2 line; 1 px short is 1');
  check(val(edge[2] - r) === 1, 'value: a puck touching the 2 line scores the lower value, 1');
  check(val(yIn(3)) === 3 && val(yOut(3)) === 2, 'value: 3 zone starts when fully past the 3 line; 1 px short is 2');
  check(val(edge[3] - r) === 2, 'value: a puck touching the 3 line scores the lower value, 2');
  check(val(geo.y0 + r + 1) === 3 && val(geo.y0 + r - 1) === 4, 'value: overhanging the far edge by 1 px scores 4, wholly on the board scores 3');
  check(val(geo.y0 + r) === 3, 'value: touching the far edge from inside scores 3, not 4');
  check(val(geo.y0 - 5) === 4, 'value: a hanger with its centre past the edge line scores 4');
  check(puckValue(geo, { id: 1, owner: 0, x: 405, y: 300, st: ST.FALLING }) === 0, 'value: a falling puck is worth 0');

  const at = (owner, y, id) => ({ id, owner, x: 405, y });
  const deep3 = geo.y0 + r + 20; // value 3
  const mid2 = (geo.zone3Y + geo.zone2Y) / 2 + r / 2 + 5; // value 2
  const low1 = geo.zone2Y + r + 40; // value 1
  check(val(deep3) === 3 && val(mid2) === 2 && val(low1) === 1, 'examples: the named depths below are worth 3, 2 and 1');
  const ids = (res) => res.counted.map((c) => c.id).join(',');

  let res = scoreTable(geo, [at(0, deep3, 1), at(0, mid2, 2), at(0, low1, 3), at(1, geo.farFoulY - r - 1, 4)]);
  check(res.winner === 0 && res.points === 6 && ids(res) === '1,2,3' && res.cutY === geo.farFoulY - r - 1, 'one player with all the deep pucks: seat 0 has 3, 2, 1 and seat 1 only a 1 behind them, so all of seat 0 scores 6');

  res = scoreTable(geo, [at(0, deep3, 1), at(1, mid2 - 30, 2), at(0, mid2, 3), at(1, low1, 4), at(0, low1 - 10, 5)]);
  check(res.winner === 0 && ids(res) === '1' && res.points === 3 && res.cutY === mid2 - 30, 'interleaved: only seat 0 pucks deeper than seat 1 best puck count (3 only; the 2 and the 1 are shallower)');

  res = scoreTable(geo, [at(0, deep3, 1), at(0, deep3 + 60, 2), at(1, deep3 + 120, 3), at(1, low1, 4)]);
  check(res.winner === 0 && res.points === 6 && ids(res) === '1,2', 'interleaved: seat 0 two pucks both beat the best of seat 1, so both score (3 + 3)');

  res = scoreTable(geo, [at(1, geo.y0 - 2, 1), at(0, deep3, 2), at(1, low1, 3)]);
  check(res.winner === 1 && res.points === 4 && ids(res) === '1' && res.cutY === deep3, 'a hanger: seat 1 puck hanging off the far edge (4) wins the round; their 1 is shallower than the 3 of seat 0, so only the hanger scores 4');
  res = scoreTable(geo, [at(1, geo.y0 - 2, 1), at(0, deep3, 2), at(1, deep3 - 5, 3)]);
  check(res.winner === 1 && res.points === 7 && ids(res) === '1,3', 'a hanger: hanger (4) plus a second seat 1 puck deeper than the opponent (3) scores 7');

  res = scoreTable(geo, []);
  check(res.winner === null && res.points === 0 && res.counted.length === 0 && res.cutY === null, 'empty table: nobody scores');
  res = scoreTable(geo, [at(0, geo.farFoulY + 20, 1), { id: 2, owner: 1, x: 405, y: 100, st: ST.FALLING }]);
  check(res.winner === null && res.points === 0, 'only worthless pucks (short of the foul line, or falling): nobody scores');

  res = scoreTable(geo, [at(1, mid2, 1), at(1, low1, 2)]);
  check(res.winner === 1 && res.points === 3 && res.cutY === null && ids(res) === '1,2', 'only one player on the table: all of their pucks score (2 + 1) and there is no cut line');

  res = scoreTable(geo, [at(0, deep3, 1), at(1, deep3 + 0.3, 2)]);
  check(res.winner === null && res.points === 0, 'level deepest pucks (0.3 px apart): nobody scores');
  res = scoreTable(geo, [at(0, deep3, 1), at(1, deep3 + 0.6, 2)]);
  check(res.winner === 0 && res.points === 3, 'deepest pucks 0.6 px apart are not level: the deeper puck wins');
  // Seat 0 wins on its 3; its second puck sits level with seat 1's best (0.06 px deeper, as two pucks
  // that came to rest side by side do). Level is not deeper, so it does not count.
  res = scoreTable(geo, [at(0, deep3, 1), at(0, mid2 - 0.06, 2), at(1, mid2, 3)]);
  check(res.winner === 0 && res.points === 3 && ids(res) === '1', 'a puck level with the other player\'s best (0.06 px deeper) does not count');
  res = scoreTable(geo, [at(0, deep3, 1), at(0, mid2 - 0.6, 2), at(1, mid2, 3)]);
  check(res.winner === 0 && res.points === 5 && ids(res) === '1,2', '...but 0.6 px deeper it does (3 + 2)');

  // A landscape screen: the puck follows the height, so a 3 is still a fair target.
  {
    const portrait = laneGeometry({ W: 820, H: 1180, G: 0 }, TUNING);
    const land = laneGeometry({ W: 1180, H: 820, G: 0 }, TUNING);
    check(portrait.r === TUNING.puckRFrac * 820, 'portrait iPad: the puck is sized from the width, as before');
    const room = (g) => (g.zone3Y - g.y0 - 2 * g.r) / (g.zone3Y - g.y0); // share of the 3 zone a puck centre can score 3 in
    check(room(land) > 0.4 && room(portrait) > 0.4, `landscape: a puck still fits well inside the 3 zone (room ${room(land).toFixed(2)}, portrait ${room(portrait).toFixed(2)})`);
  }

  res = scoreTable(geo, [at(0, deep3, 1), at(0, mid2, 2), at(1, deep3 + 400, 3)]);
  check(res.winner === 0 && res.counted[0].id === 1 && res.counted[1].id === 2, 'counted is listed deepest first');
  const before = JSON.stringify([at(0, deep3, 1), at(1, mid2, 2)]);
  const pk = [at(0, deep3, 1), at(1, mid2, 2)];
  scoreTable(geo, pk);
  check(JSON.stringify(pk) === before, 'scoreRound does not modify the pucks');
}

// ---- match
{
  const m = createMatch();
  check(m.target === 15 && m.round === 1 && m.first === 0 && m.hammer === 1 && !m.over && m.winner === null && m.last === null && m.left.join() === '4,4', 'match: starts round 1, target 15, seat 0 first, seat 1 has the hammer');
  check(m.nextSeat() === 0 && m.canShoot(0) && !m.canShoot(1), 'match: seat 0 is due');
  check(m.onShot(1) === false && m.left.join() === '4,4', 'match: a shot out of turn is refused and changes nothing');
  const order = [];
  while (!m.roundDone) {
    const seat = m.nextSeat();
    order.push(seat);
    if (!m.onShot(seat)) break;
  }
  check(order.join('') === '01010101' && m.roundDone && m.left.join() === '0,0', 'match: eight shots alternate 0 1 0 1 0 1 0 1');
  check(m.canShoot(0) === false && m.onShot(0) === false, 'match: nobody can shoot once the round is done');

  // hammer after a win, and after a scoreless round
  let r = m.endRound({ winner: 1, points: 3, counted: [], cutY: null });
  check(r.over === false && r.nextFirst === 1 && m.scores.join() === '0,3' && m.last.winner === 1, 'match: seat 1 wins the round, scores 3 and shoots first next');
  m.nextRound(r.nextFirst);
  check(m.round === 2 && m.first === 1 && m.hammer === 0 && m.left.join() === '4,4' && m.nextSeat() === 1, 'match: after a win the winner shoots first and the loser has the hammer');
  for (let i = 0; i < 8; i++) m.onShot(m.nextSeat());
  r = m.endRound({ winner: null, points: 0, counted: [], cutY: null });
  check(r.nextFirst === 1 && m.scores.join() === '0,3' && m.last.winner === null, 'match: a scoreless round keeps the same first shooter and the scores');
  m.nextRound(r.nextFirst);
  check(m.round === 3 && m.first === 1 && m.hammer === 0, 'match: after a scoreless round the order stays');

  // ends exactly on and past the target
  const e = createMatch({ target: 11 });
  e.scores = [8, 5];
  r = e.endRound({ winner: 0, points: 3 });
  check(r.over && e.over && e.winner === 0 && e.scores[0] === 11, 'match: ends exactly on the target');
  e.nextRound(0);
  check(e.round === 1 && e.over, 'match: nextRound has no effect once over');
  const f = createMatch({ target: 11 });
  f.scores = [10, 9];
  r = f.endRound({ winner: 1, points: 4 });
  check(r.over && f.winner === 1 && f.scores.join() === '10,13', 'match: ends past the target (13 to 10)');
  const g = createMatch({ target: 11 });
  g.scores = [10, 9];
  r = g.endRound({ winner: 1, points: 1 });
  check(!r.over && g.scores.join() === '10,10' && g.winner === null, 'match: one short of the target keeps going');
  check(!f.canShoot(0) && !f.canShoot(1), 'match: nobody can shoot once over');

  // reset and state
  f.reset({ firstSeat: 1 });
  check(!f.over && f.winner === null && f.scores.join() === '0,0' && f.round === 1 && f.first === 1 && f.target === 11 && f.last === null && f.left.join() === '4,4', 'match: reset keeps omitted fields (target) and clears the rest');
  f.reset({ target: 21 });
  check(f.target === 21 && f.first === 1, 'match: reset can change the target and keeps the first seat');
  const h = createMatch({ target: 21, firstSeat: 1 });
  h.onShot(1);
  h.endRound({ winner: 0, points: 2, counted: [{ id: 1, value: 2 }], cutY: 100 });
  const st = JSON.parse(JSON.stringify(h.getState()));
  const k = createMatch();
  k.setState(st);
  check(JSON.stringify(k.getState()) === JSON.stringify(st) && k.hammer === h.hammer && k.nextSeat() === h.nextSeat(), 'match: getState/setState round-trips');
}

// ---- a full eight-shot round through sim, match and turns
{
  const sim = createSim(cfg, TUNING);
  const geo = sim.geo;
  const match = createMatch({ firstSeat: 0 });
  const turns = createTurns({ firstSeat: match.first });
  const speeds = [2800, 3000, 2600, 3200, 2900, 3100, 2700, 3050];
  const seats = [];
  let ok = true;
  let lastSettle = null;
  for (let i = 0; i < 8; i++) {
    const seat = turns.turn;
    seats.push(seat);
    ok = ok && turns.canShoot(seat) && match.canShoot(seat);
    ok = ok && match.onShot(seat) && turns.onShot() && turns.phase === PHASE.MOVING;
    sim.shoot({ owner: seat, x: 250 + 40 * i, y: geo.nearFoulY, vx: 0, vy: -speeds[i] });
    runOut(sim);
    sim.settle();
    lastSettle = turns.onSettled({ roundOver: match.roundDone });
    if (i < 7) ok = ok && turns.phase === PHASE.SPIN && turns.next === 1 - seat && turns.onSpinDone() && turns.phase === PHASE.AIM;
  }
  check(ok && seats.join('') === '01010101', 'full round: seats alternate 0 1 0 1 0 1 0 1 through match and turns together');
  check(lastSettle === true && turns.phase === PHASE.PAUSE && match.roundDone && turns.turn === 1, 'full round: the eighth shot settles into PAUSE with the table still facing seat 1');
  const result = scoreTable(geo, sim.pucks);
  const { over, nextFirst } = match.endRound(result);
  check(!over && nextFirst === (result.winner === null ? 0 : result.winner), 'full round: next first shooter follows the hammer rule (winner, or unchanged when nobody scored)');
  turns.onPauseDone({ nextSeat: nextFirst, over });
  match.nextRound(nextFirst);
  check(match.first === nextFirst && match.round === 2 && match.left.join() === '4,4', 'full round: next round starts with the right first shooter and four pucks each');
  if (nextFirst === 1) check(turns.phase === PHASE.AIM && turns.turn === 1, 'full round: winner is the seat the table already faces, so PAUSE goes straight to AIM with no spin');
  else check(turns.phase === PHASE.SPIN && turns.next === 0 && turns.onSpinDone() && turns.turn === 0 && turns.phase === PHASE.AIM, 'full round: first shooter differs from the table facing, so PAUSE -> SPIN -> AIM');
  console.log(`     (real round: winner ${result.winner}, points ${result.points}, nextFirst ${nextFirst})`);

  // The other branch of the same hand-over, with a forced result.
  const t2 = createTurns();
  t2.onShot();
  t2.onSettled({ roundOver: true });
  const m2 = createMatch();
  for (let i = 0; i < 8; i++) m2.onShot(m2.nextSeat());
  const r2 = m2.endRound({ winner: 1, points: 1, counted: [], cutY: null });
  t2.turn = 1;
  t2.onPauseDone({ nextSeat: r2.nextFirst, over: r2.over });
  check(r2.nextFirst === 1 && t2.phase === PHASE.AIM, 'full round: forced seat 1 win with the table facing seat 1 goes PAUSE -> AIM');
  const t3 = createTurns();
  t3.onShot();
  t3.onSettled({ roundOver: true });
  t3.turn = 1;
  t3.onPauseDone({ nextSeat: 0 });
  check(t3.phase === PHASE.SPIN && t3.next === 0, 'full round: forced seat 0 win with the table facing seat 1 goes PAUSE -> SPIN');
}

// ---- sanitizeTuning
{
  check(JSON.stringify(sanitizeTuning({})) === JSON.stringify(TUNING), 'sanitizeTuning: fills defaults');
  check(!('bogus' in sanitizeTuning({ bogus: 1 })), 'sanitizeTuning: drops unknown keys');
  const c = sanitizeTuning({ friction: -5, maxSpeed: 1e9, restitution: 7, drag: 'x', flickGain: NaN });
  check(c.friction >= 0 && c.maxSpeed <= 12000 && c.restitution === 1 && c.drag === TUNING.drag && c.flickGain === TUNING.flickGain, 'sanitizeTuning: clamps and replaces non-numbers');
  const def = JSON.stringify(TUNING);
  check(JSON.stringify(sanitizeTuning(null)) === def && JSON.stringify(sanitizeTuning(42)) === def && JSON.stringify(sanitizeTuning('s')) === def, 'sanitizeTuning: survives null and non-objects');
  check(!('shotsPerRound' in TUNING) && TUNING.summaryMs === 3500 && TUNING_META.some((m) => m.key === 'summaryMs' && m.min === 1000 && m.max === 8000 && m.step === 100) && !TUNING_META.some((m) => m.key === 'shotsPerRound'), 'tuning: shotsPerRound is gone, summaryMs 3500 has a 1000 to 8000 slider');
  check(sanitizeTuning({ summaryMs: 99999 }).summaryMs === 8000 && !('shotsPerRound' in sanitizeTuning({ shotsPerRound: 3 })), 'sanitizeTuning: clamps summaryMs and drops shotsPerRound');
  check(TUNING.scene === 0 && sanitizeTuning({ scene: 1 }).scene === 1 && [undefined, null, '1', true, 2, -1, 0.5, NaN].every((v) => sanitizeTuning({ scene: v }).scene === 0), 'sanitizeTuning: scene is 0 or 1, and anything else (or an old save) is Classic');
  check(LOOKS.join() === 'Classic,Cosmic' && COSMIC_MOTION >= 0, 'theme: the two scenes, in the order of the tuning');
  check(TUNING_META.every((m) => m.key in TUNING && m.min < m.max && m.step > 0), 'TUNING_META: entries are valid');
}

console.log(failures ? `\n${failures} of ${checks} checks FAILED` : `\nAll ${checks} checks passed`);
process.exit(failures ? 1 : 0);
