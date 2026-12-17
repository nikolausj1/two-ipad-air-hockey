// Headless test for the spin in games/shuffleboard/sim.js: pucks turn, and the turning never
// changes where they go.
// Run: node tools/recroom-spin-test.mjs

import { TUNING } from '../public/recroom/tuning.js';
import { createSim, spawnAngle, ST } from '../public/recroom/games/shuffleboard/sim.js';

let fails = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : detail ? '  (' + detail + ')' : ''}`);
  if (!ok) fails++;
}

const CFG = { W: 820, H: 1180, G: 40 };
const J = (v) => JSON.stringify(v);

function run(sim, max = 4000) {
  let n = 0;
  while (sim.moving && n++ < max) sim.step();
  return n;
}

/** Rows of a resting pack in the scoring zone, eight long (the old format). */
function pack(geo) {
  const y = geo.zone2Y + 60;
  return [
    [1, 1, geo.W / 2 + 20, y, 0, 0, ST.REST, 0],
    [2, 0, geo.W / 2 - 80, y - 110, 0, 0, ST.REST, 0],
    [3, 1, geo.W / 2 + 95, y - 150, 0, 0, ST.REST, 0],
  ];
}

// ---- 1. a straight shot does not turn; an angled one does, and stops turning when it stops
{
  const sim = createSim(CFG, TUNING);
  const g = sim.geo;
  const p = sim.shoot({ owner: 0, x: g.homeX, y: g.homeY, vx: 0, vy: -2400 });
  const a0 = p.a;
  check('1 a new puck lies at its spawn angle', a0 === spawnAngle(p.id));
  run(sim);
  check('1 a straight shot does not turn', p.w === 0 && p.a === a0);

  const sim2 = createSim(CFG, TUNING);
  const q = sim2.shoot({ owner: 0, x: g.homeX, y: g.homeY, vx: 320, vy: -2300 });
  const b0 = q.a;
  check('1 a shot drifting right spins one way', q.w > 0, `w ${q.w}`);
  let turning = 0;
  while (sim2.moving) {
    sim2.step();
    if (q.st === ST.MOVING && q.w > 0) turning++;
  }
  check('1 it turns all the way down the board', turning > 60, `steps ${turning}`);
  check('1 it has turned by a visible, sane amount', q.a - b0 > 0.4 && q.a - b0 < 12, `turned ${(q.a - b0).toFixed(2)} rad`);
  check('1 a puck at rest does not spin', q.st !== ST.MOVING && q.w === 0);

  const sim3 = createSim(CFG, TUNING);
  const l = sim3.shoot({ owner: 0, x: g.homeX, y: g.homeY, vx: -320, vy: -2300 });
  check('1 a shot drifting left spins the other way', l.w === -q.w || l.w < 0);
  const fast = createSim(CFG, TUNING).shoot({ owner: 0, x: g.homeX, y: g.homeY, vx: 5000, vy: -100 });
  check('1 the spin is capped', Math.abs(fast.w) <= 16);
}

// ---- 2. the spin is a passenger: wipe it every step and every puck still goes the same way
{
  const shots = [
    { vx: 260, vy: -4300 }, { vx: -180, vy: -4150 }, { vx: 90, vy: -4500 }, { vx: -400, vy: -4700 },
  ];
  const a = createSim(CFG, TUNING);
  const b = createSim(CFG, TUNING);
  const rows = pack(a.geo);
  a.setState({ tick: 0, nextId: 10, pucks: rows.map((r) => r.slice()) });
  b.setState({ tick: 0, nextId: 10, pucks: rows.map((r) => r.slice()) });
  let same = true;
  let hits = 0;
  let spun = 0;
  for (const s of shots) {
    const shot = { owner: 0, x: a.geo.homeX + 14, y: a.geo.homeY, ...s };
    a.shoot(shot);
    b.shoot(shot);
    let n = 0;
    while ((a.moving || b.moving) && n++ < 4000) {
      for (const ev of a.step()) if (ev.type === 'hit') hits++;
      b.step();
      for (const p of a.pucks) if (p.w !== 0) spun++;
      for (const p of b.pucks) p.w = 0; // b never spins
      const pa = a.pucks.map((p) => [p.id, p.x, p.y, p.vx, p.vy, p.st, p.fallS]);
      const pb = b.pucks.map((p) => [p.id, p.x, p.y, p.vx, p.vy, p.st, p.fallS]);
      if (J(pa) !== J(pb)) same = false;
    }
    a.settle();
    b.settle();
  }
  check('2 the test had collisions and spin in it', hits > 0 && spun > 0, `hits ${hits} spun ${spun}`);
  check('2 paths are identical to the last bit with and without spin', same);
}

// ---- 3. two pucks that meet off centre both pick up spin, the same way; head on, none
{
  const sim = createSim(CFG, TUNING);
  const g = sim.geo;
  const y = g.zone2Y + 80;
  sim.setState({ tick: 0, nextId: 5, pucks: [[1, 1, g.W / 2 + g.r * 1.2, y, 0, 0, ST.REST, 0]] });
  const s = sim.shoot({ owner: 0, x: g.W / 2, y: g.homeY, vx: 0, vy: -4400 });
  const t = sim.pucks[0];
  let seen = null;
  let n = 0;
  while (sim.moving && n++ < 4000) {
    const ev = sim.step();
    if (!seen && ev.some((e) => e.type === 'hit')) seen = { ws: s.w, wt: t.w };
  }
  check('3 an off centre hit happened', !!seen);
  check('3 both pucks spin after it', !!seen && seen.ws !== 0 && seen.wt !== 0, seen ? `${seen.ws} ${seen.wt}` : '');
  check('3 both spin the same way', !!seen && seen.ws * seen.wt > 0);
  check('3 the hit spin is a few rad/s, not a blur', !!seen && Math.abs(seen.ws) > 0.5 && Math.abs(seen.ws) < 16, seen ? `${seen.ws.toFixed(2)}` : '');

  const head = createSim(CFG, TUNING);
  head.setState({ tick: 0, nextId: 5, pucks: [[1, 1, g.W / 2, y, 0, 0, ST.REST, 0]] });
  const h = head.shoot({ owner: 0, x: g.W / 2, y: g.homeY, vx: 0, vy: -4400 });
  let hit = false;
  n = 0;
  while (head.moving && n++ < 4000) if (head.step().some((e) => e.type === 'hit')) hit = true;
  check('3 a dead centre hit gives no spin', hit && h.w === 0 && head.pucks.every((p) => p.w === 0));
}

// ---- 4. state: old rows load, new rows round trip, and two sims given the same shots agree exactly
{
  const sim = createSim(CFG, TUNING);
  const rows = pack(sim.geo);
  sim.setState({ tick: 0, nextId: 10, pucks: rows.map((r) => r.slice()) });
  check('4 eight long rows load at rest, at their spawn angle', sim.pucks.every((p) => p.w === 0 && p.a === spawnAngle(p.id)));
  sim.shoot({ owner: 0, x: sim.geo.homeX + 30, y: sim.geo.homeY, vx: 240, vy: -2550 });
  for (let i = 0; i < 90; i++) sim.step();
  const snap = sim.getState();
  check('4 rows carry the angle and the spin', snap.pucks.every((r) => r.length === 10 && typeof r[8] === 'number' && typeof r[9] === 'number'));
  check('4 something is spinning in the snapshot', snap.pucks.some((r) => r[9] !== 0));
  const twin = createSim(CFG, TUNING);
  twin.setState(JSON.parse(J(snap)));
  check('4 a snapshot sent as JSON loads back the same', J(twin.getState()) === J(snap));
  run(sim);
  run(twin);
  check('4 the twin ends exactly where the first did, angles included', J(twin.getState().pucks) === J(sim.getState().pucks));
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
