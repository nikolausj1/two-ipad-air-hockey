// Headless test for the alley roller: geometry, sim, rules, tuning targets.
// Run: node tools/recroom-alley-test.mjs            (all checks, exit 1 on a failure)
//      node tools/recroom-alley-test.mjs --sweep    (also print the release-speed table)
import { TUNING, sanitizeTuning, alleyGeometry, boardZ, laneZ } from '../public/recroom/games/alley/tuning.js';
import { createSim, DT, DROP_S, SAFETY_S, ST } from '../public/recroom/games/alley/sim.js';
import { createGame, createMatch, ticketsFor, BALLS } from '../public/recroom/games/alley/rules.js';
import { createArcade } from '../public/recroom/games/alley/arcade.js';

// ---- the tuned defaults under test ------------------------------------------
// Merged over TUNING through sanitizeTuning. When the lead copies these into
// tuning.js this object can be emptied and every check must still pass.
const TUNED = {};

const SWEEP = process.argv.includes('--sweep');
const tune = sanitizeTuning({ ...TUNING, ...TUNED });
const CFGS = [
  { W: 820, H: 1180, G: 0 },
  { W: 820, H: 1180, G: 83 },
];

let failures = 0;
let checks = 0;
function check(cond, msg) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

// A small deterministic generator for the sweeps (no Math.random anywhere).
function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Roll one ball straight up the lane and report what happened. */
function shoot1(cfg, t, x, vx, v, maxS = 20) {
  const sim = createSim(cfg, t);
  const geo = sim.geo;
  sim.shoot({ x, y: geo.nearFoulY, vx, vy: -v });
  let n = 0;
  let launchN = 0;
  let scoreN = 0;
  let peak = 0;
  let res = 'none';
  let backNet = false;
  let safety = false;
  let hole = null;
  const lim = Math.round(maxS / DT);
  while (sim.moving && n < lim) {
    const evs = sim.step();
    n++;
    for (let i = 0; i < sim.balls.length; i++) {
      const b = sim.balls[i];
      if (b.st === ST.AIR && b.z > peak) peak = b.z;
      if (b.st === ST.AIR && b.y <= geo.boardY0 + geo.r + 0.01) backNet = true;
    }
    for (let i = 0; i < evs.length; i++) {
      const e = evs[i];
      if (e.type === 'launch') launchN = n;
      else if (e.type === 'back' && res === 'none') res = 'back';
      else if (e.type === 'score' && res === 'none') {
        res = e.value;
        hole = e.hole;
        scoreN = n;
        safety = e.safety;
      }
    }
  }
  return { res, hole, safety, backNet, launchN, scoreN, hang: launchN && scoreN ? (scoreN - launchN) * DT : 0, peak: peak - geo.rampH, geo, end: sim.balls.length };
}

/** Straight centre shots over a range of release speeds. */
function scan(cfg, t, v0, v1, step) {
  const out = [];
  for (let v = v0; v <= v1; v += step) out.push({ v, ...shoot1(cfg, t, cfg.W / 2, 0, v) });
  return out;
}

/** Runs of equal result, by release speed. */
function runsOf(out, step) {
  const runs = [];
  for (const o of out) {
    const key = o.res;
    const last = runs[runs.length - 1];
    if (last && last.key === key) last.v1 = o.v;
    else runs.push({ key, v0: o.v, v1: o.v });
  }
  for (const r of runs) r.w = r.v1 - r.v0 + step;
  return runs;
}

function longest(runs, key) {
  let best = null;
  for (const r of runs) if (r.key === key && (!best || r.w > best.w)) best = r;
  return best;
}

// ---- geometry -----------------------------------------------------------------
for (const cfg of CFGS) {
  const tag = `W${cfg.W} H${cfg.H} G${cfg.G}`;
  const g = alleyGeometry(cfg, tune);
  const r = g.r;
  const t2 = g.lipT / 2;
  check(near(g.L, 2 * cfg.H + cfg.G), `geometry ${tag}: L = 2H + G`);
  check(g.boardY0 < g.troughY && g.troughY < g.boardY1 && g.boardY1 < g.lipY && g.lipY < g.rampBaseY && g.rampBaseY < g.nearFoulY && g.nearFoulY < g.y1, `geometry ${tag}: back net < trough < board edge < lip < ramp base < foul line < lane end`);
  check(g.H + g.G < g.nearFoulY && g.boardY1 < g.H && g.lipY > g.H + g.G, `geometry ${tag}: lip on the roller's screen, board on the far screen`);
  check(g.homeY > g.nearFoulY && g.holdMaxY < g.y1 && g.holdMinX > g.x0 && g.holdMaxX < g.x1, `geometry ${tag}: hold limits inside the lane, home beyond the foul line`);
  check(near(laneZ(g, g.lipY), g.rampH) && laneZ(g, g.rampBaseY) === 0, `geometry ${tag}: ramp rises from 0 to rampH`);
  check(boardZ(g, g.boardY1) === g.boardZ0 && boardZ(g, g.boardY0) > boardZ(g, g.boardY1), `geometry ${tag}: board rises toward the far end`);
  check(g.boardZ0 < g.rampH, `geometry ${tag}: the board's near edge is below the ramp lip`);
  const rings = g.rings;
  const byId = {};
  for (const q of rings) byId[q.id] = q;
  let okIn = true;
  let okHole = true;
  for (const q of rings) {
    if (q.cx - q.R < g.bx0 || q.cx + q.R > g.bx1 || q.cy - q.R < g.boardY0 || q.cy + q.R > g.troughY) okIn = false;
    const dh = Math.sqrt((q.hole.x - q.cx) ** 2 + (q.hole.y - q.cy) ** 2);
    if (dh + q.hole.R > q.R - t2 + 1e-9) okHole = false;
  }
  check(okIn, `geometry ${tag}: every ring lies inside the board and above the trough`);
  check(okHole, `geometry ${tag}: every hole lies inside its ring`);
  const dist = (a, b) => Math.sqrt((a.cx - b.cx) ** 2 + (a.cy - b.cy) ** 2);
  check(dist(byId.r10, byId.r20) + byId.r20.R < byId.r10.R && dist(byId.r20, byId.c30) + byId.c30.R < byId.r20.R, `geometry ${tag}: r20 inside r10, c30 inside r20`);
  // Where a ball must pass, two walls are at least a ball apart: the bottom of each ring-in-ring channel,
  // and between the big ring and the board sides.
  const need = 2 * r + 2 * t2;
  const bottomGap = (outer, inner) => (outer.cy + outer.R) - (inner.cy + inner.R);
  check(bottomGap(byId.r10, byId.r20) >= need, `geometry ${tag}: bottom channel between r10 and r20 fits a ball (${bottomGap(byId.r10, byId.r20).toFixed(1)} >= ${need.toFixed(1)})`);
  check(bottomGap(byId.r20, byId.c30) >= need, `geometry ${tag}: bottom channel between r20 and c30 fits a ball (${bottomGap(byId.r20, byId.c30).toFixed(1)} >= ${need.toFixed(1)})`);
  check(byId.r10.cx - byId.r10.R - g.bx0 >= need && g.bx1 - (byId.r10.cx + byId.r10.R) >= need, `geometry ${tag}: a ball fits between the big ring and each board side`);
  check(g.troughY - (byId.r10.cy + byId.r10.R) >= 0 && g.bx0 + r < g.bx1 - r, `geometry ${tag}: the trough lies below the big ring`);
  // Hole centres: a ball whose centre reaches 0.8 R of a hole can be inside it.
  const c = byId.c30;
  check(c.R - r - t2 < 0.8 * c.hole.R, `geometry ${tag}: a ball inside a cup is inside the drop radius`);
  // Ring lips must not be passable by the ball's centre: ball cannot rest wedged between the cups and the board sides.
  const cl = byId.c100l;
  check(cl.cx - cl.R >= g.bx0 && cl.cy - cl.R >= g.boardY0, `geometry ${tag}: corner cups sit inside the board`);
}

// ---- tuning targets ------------------------------------------------------------
const STEP = 10;
const results = [];
for (const cfg of CFGS) {
  const tag = `G${cfg.G}`;
  const out = scan(cfg, tune, 300, tune.maxSpeed, STEP);
  // The slowest speed from which five 10 px/s steps in a row reach the back net.
  let bn = null;
  for (let i = 0; i + 4 < out.length && !bn; i++) if (out[i].backNet && out[i + 1].backNet && out[i + 2].backNet && out[i + 3].backNet && out[i + 4].backNet) bn = out[i];
  // The bands are the runs of a result below the back-net speed: past it the ball bounces off the net.
  const direct = bn ? out.filter((o) => o.v < bn.v) : out;
  const runs = runsOf(direct, STEP);
  const b = {};
  for (const k of [20, 30, 40, 50]) b[k] = longest(runs, k);
  const firstNon = out.findIndex((o) => o.res !== 'back');
  results.push({ cfg, out, runs, b, bn });

  check(firstNon > 0 && out.slice(0, firstNon).every((o) => o.res === 'back'), `T1 ${tag}: slow balls do not clear the ramp (back below ${firstNon > 0 ? out[firstNon].v : '?'} px/s)`);
  check(out.slice(firstNon).every((o) => o.res !== 'back'), `T1 ${tag}: a ball that has cleared the ramp never comes back to the roller, up to top speed`);
  check(!!(b[20] && b[30] && b[40] && b[50]), `T2 ${tag}: 20, 30, 40 and 50 each have a band`);
  if (b[20] && b[30] && b[40] && b[50]) {
    const ordered = b[20].v0 < b[30].v0 && b[30].v0 < b[40].v0 && b[40].v0 < b[50].v0;
    check(ordered, `T2 ${tag}: bands come in order 20 ${b[20].v0}-${b[20].v1}, 30 ${b[30].v0}-${b[30].v1}, 40 ${b[40].v0}-${b[40].v1}, 50 ${b[50].v0}-${b[50].v1}`);
    check(b[20].w >= 120 && b[30].w >= 120 && b[40].w >= 120 && b[50].w >= 120, `T2 ${tag}: each band is at least 120 px/s wide (${b[20].w}, ${b[30].w}, ${b[40].w}, ${b[50].w})`);
    const before = direct.filter((o) => o.v < b[20].v0);
    check(before.every((o) => o.res === 'back' || o.res === 10 || o.res === 20) && before.some((o) => o.res === 10), `T2 ${tag}: below the 20 band the result is back, 10 or 20, and the 10 shows`);
    check(b[30].v0 >= 1400 && b[30].v1 <= 2000, `T3 ${tag}: the 30 band lies inside 1400-2000 px/s (${b[30].v0}-${b[30].v1})`);
    const mid = Math.round((b[30].v0 + b[30].v1) / 2 / STEP) * STEP;
    const m = shoot1(cfg, tune, cfg.W / 2, 0, mid);
    check(m.res === 30, `T3 ${tag}: a mid-band shot (${mid}) scores 30`);
    check(m.hang >= 0.3 && m.hang <= 0.5, `T3 ${tag}: hang time of the 30 is ${m.hang.toFixed(3)} s (0.3-0.5)`);
    check(m.peak >= 0.6 * m.geo.r, `T3 ${tag}: peak ${m.peak.toFixed(1)} px above the lip is at least 0.6 r (${(0.6 * m.geo.r).toFixed(1)})`);
    check(b[50].v1 < 3000, `T4 ${tag}: the 50 band tops out at ${b[50].v1 + STEP} px/s, below 3000`);
  }
  check(!!bn && bn.v > (b[50] ? b[50].v1 : 0), `T4 ${tag}: faster balls reach the back net (from ${bn ? bn.v : '?'} px/s, above the 50 band)`);
  if (bn) {
    const ratio = tune.maxSpeed / bn.v;
    check(ratio >= 1.15 && ratio <= 1.35, `T4 ${tag}: maxSpeed ${tune.maxSpeed} is ${ratio.toFixed(2)} x the slowest back-net speed ${bn.v} (about 1.25)`);
  }
  check(out.every((o) => !o.safety && o.res !== 'none'), `T7 ${tag}: no straight shot ends by the safety net or stays alive`);
}

// T5: a ball on the floor of r10 (not in a hole) drops within 2 s.
{
  const cfg = CFGS[0];
  const geo = alleyGeometry(cfg, tune);
  const r10 = geo.rings[0];
  const rnd = lcg(5);
  let worst = 0;
  let worstAt = '';
  let n = 0;
  let missed = 0;
  for (let i = 0; i < 4000 && n < 200; i++) {
    const x = r10.cx + (rnd() * 2 - 1) * (r10.R - geo.r - 3);
    const y = r10.cy + (rnd() * 2 - 1) * (r10.R - geo.r - 3);
    const vx = (rnd() * 2 - 1) * 400;
    const vy = (rnd() * 2 - 1) * 400;
    if ((x - r10.cx) ** 2 + (y - r10.cy) ** 2 > (r10.R - geo.r - 3) ** 2) continue;
    // Plain floor of r10: not on or inside another ring, not over a hole.
    let free = true;
    for (let k = 0; k < geo.rings.length; k++) {
      const q = geo.rings[k];
      if (k > 0 && (x - q.cx) ** 2 + (y - q.cy) ** 2 < (q.R + geo.r + 6) ** 2) free = false;
      if ((x - q.hole.x) ** 2 + (y - q.hole.y) ** 2 < q.hole.R ** 2) free = false;
    }
    if (!free) continue;
    const sim = createSim(cfg, tune);
    const b = sim.shoot({ x, y, vx, vy });
    b.st = ST.BOARD;
    b.z = boardZ(geo, y);
    b.air = 0.5;
    let t = 0;
    let scored = null;
    while (sim.moving && t < 1200) {
      const evs = sim.step();
      t++;
      for (let k = 0; k < evs.length; k++) if (evs[k].type === 'score' && scored === null) scored = t;
    }
    n++;
    if (scored === null) missed++;
    else if (scored * DT > worst) {
      worst = scored * DT;
      worstAt = `(${x.toFixed(0)}, ${y.toFixed(0)})`;
    }
  }
  check(n >= 150 && missed === 0 && worst <= 2, `T5: balls set down anywhere free on the floor of r10 all drop, slowest ${worst.toFixed(2)} s at ${worstAt} (${n} tried, limit 2 s)`);
}

// T5b: balls that land from the air inside r10 (a drop onto the floor of the ring).
{
  const cfg = CFGS[0];
  const geo = alleyGeometry(cfg, tune);
  const r10 = geo.rings[0];
  const rnd = lcg(11);
  let worst = 0;
  let n = 0;
  let bad = 0;
  for (let i = 0; i < 300; i++) {
    const x = r10.cx + (rnd() * 2 - 1) * (r10.R - geo.r - 5);
    const y = r10.cy + (rnd() * 2 - 1) * (r10.R - geo.r - 5);
    if ((x - r10.cx) ** 2 + (y - r10.cy) ** 2 > (r10.R - geo.r - 5) ** 2) continue;
    const sim = createSim(cfg, tune);
    const b = sim.shoot({ x, y, vx: (rnd() * 2 - 1) * 300, vy: (rnd() * 2 - 1) * 300 });
    b.st = ST.AIR;
    b.z = boardZ(geo, y) + 3 * geo.r;
    b.vz = -300;
    b.air = 0.3;
    let t = 0;
    let at = null;
    while (sim.moving && t < 600) {
      const evs = sim.step();
      t++;
      for (let k = 0; k < evs.length; k++) if (evs[k].type === 'score' && at === null) at = t;
    }
    n++;
    if (at === null) bad++;
    else if (at * DT > worst) worst = at * DT;
  }
  // 2.5 s, not 2: since the channels were widened a ball can come down at the very top of the
  // r10 channel, which is the longest way round and starts with almost no slope under it.
  check(bad === 0 && worst <= 2.5, `T5: balls dropped from just above onto r10: all score, slowest ${worst.toFixed(2)} s (${n} tried, limit 2.5 s)`);
}

// T6: 100s are possible with an angled shot and rare. The grid: 7 start x across the lane, 9 sideways speeds
// from -900 to 900 px/s, and release speeds from 1600 px/s to the top speed in steps of 100.
{
  const cfg = CFGS[0];
  const geo = alleyGeometry(cfg, tune);
  let total = 0;
  let hundreds = 0;
  let sample = null;
  for (let xi = 0; xi < 7; xi++) {
    const x = geo.x0 + geo.r + ((geo.x1 - geo.x0 - 2 * geo.r) * xi) / 6;
    for (let vi = -4; vi <= 4; vi++) {
      const vx = vi * 225;
      for (let v = 1600; v <= tune.maxSpeed; v += 100) {
        const o = shoot1(cfg, tune, x, vx, v);
        total++;
        if (o.res === 100) {
          hundreds++;
          if (!sample) sample = { x: x.toFixed(0), vx, v };
        }
      }
    }
  }
  const rate = hundreds / total;
  check(hundreds > 0, `T6: a 100 is possible (first: x ${sample ? sample.x : '-'}, vx ${sample ? sample.vx : '-'}, speed ${sample ? sample.v : '-'})`);
  check(rate < 0.08, `T6: 100s are rare: ${hundreds} of ${total} fast shots = ${(rate * 100).toFixed(2)}% (under 8%)`);
}

// T7: a 2000-shot random sweep, several balls in play at once, never ends by the safety net.
{
  const cfg = CFGS[0];
  const rnd = lcg(2024);
  let shots = 0;
  let safeties = 0;
  let stuck = 0;
  let invariant = 0;
  let worstEnd = 0;
  let events = 0;
  const kinds = {};
  while (shots < 2000) {
    const sim = createSim(cfg, tune);
    const geo = sim.geo;
    const k = 1 + Math.floor(rnd() * 5);
    const plan = [];
    for (let i = 0; i < k; i++) {
      plan.push({
        tick: Math.floor(rnd() * 40),
        x: geo.x0 + geo.r + rnd() * (geo.x1 - geo.x0 - 2 * geo.r),
        vx: (rnd() * 2 - 1) * 900,
        v: 800 + rnd() * (tune.maxSpeed * 1.05 - 800),
      });
    }
    plan.sort((a, b) => a.tick - b.tick);
    let n = 0;
    let pi = 0;
    while ((pi < plan.length || sim.moving) && n < 2400) {
      while (pi < plan.length && plan[pi].tick <= n) {
        const p = plan[pi++];
        sim.shoot({ x: p.x, y: geo.nearFoulY, vx: p.vx, vy: -p.v });
        shots++;
      }
      const evs = sim.step();
      n++;
      for (let i = 0; i < evs.length; i++) {
        const e = evs[i];
        events++;
        kinds[e.type] = (kinds[e.type] || 0) + 1;
        if (e.type === 'score' && e.safety) safeties++;
      }
      for (let i = 0; i < sim.balls.length; i++) {
        const b = sim.balls[i];
        if (!(Number.isFinite(b.x) && Number.isFinite(b.y) && Number.isFinite(b.z))) invariant++;
        else if (b.st === ST.BOARD && (b.x < geo.bx0 - 0.01 || b.x > geo.bx1 + 0.01 || b.y < geo.boardY0 - 0.01)) invariant++;
        else if (b.st === ST.AIR && b.y >= geo.boardY0 && b.y <= geo.boardY1 && b.z < boardZ(geo, b.y) - 1e-6) invariant++;
        else if (b.st === ST.LANE && (b.x < geo.x0 - 0.01 || b.x > geo.x1 + 0.01)) invariant++;
      }
    }
    if (sim.moving) stuck++;
    if (n > worstEnd) worstEnd = n;
  }
  check(safeties === 0, `T7: ${shots} random shots (1-5 balls at once): ${safeties} ended by the safety net`);
  check(stuck === 0, `T7: every ball was gone within 20 s (longest trial ${(worstEnd * DT).toFixed(1)} s)`);
  check(invariant === 0, `T7: positions stay finite and inside the walls, no ball under the board (${invariant} violations)`);
  check((kinds.hit || 0) > 0 && (kinds.lip || 0) > 0 && (kinds.land || 0) > 0 && (kinds.score || 0) > 0 && (kinds.back || 0) > 0 && (kinds.net || 0) > 0 && (kinds.rail || 0) > 0 && (kinds.launch || 0) > 0 && (kinds.gone || 0) > 0, `events: every kind fired in the sweep (${Object.keys(kinds).sort().map((k) => k + ' ' + kinds[k]).join(', ')})`);
}

// ---- tunnelling: the fastest shots never go through the board, the nets or a ring --------
{
  const cfg = CFGS[0];
  let ok = true;
  let hits = 0;
  for (let v = tune.maxSpeed * 0.9; v <= tune.maxSpeed * 1.3; v += 40) {
    for (let k = 0; k < 3; k++) {
      const o = shoot1(cfg, tune, cfg.W / 2 + (k - 1) * 150, (k - 1) * 600, v);
      hits++;
      if (o.res === 'none' || o.safety) ok = false;
    }
  }
  check(ok, `tunnelling: ${hits} shots at and above top speed all end in a score or a return`);
  // Direct: one ball at 12000 px/s straight down onto the board, and sideways into the net, stays out of the floor.
  const sim = createSim(cfg, tune);
  const geo = sim.geo;
  const b = sim.shoot({ x: 100, y: geo.boardY1 - 200, vx: 0, vy: 0 });
  b.st = ST.AIR;
  b.z = boardZ(geo, b.y) + 300;
  b.vz = -9000;
  b.vx = 9000;
  let under = false;
  for (let i = 0; i < 400 && sim.moving; i++) {
    sim.step();
    for (let j = 0; j < sim.balls.length; j++) {
      const q = sim.balls[j];
      if (q.st === ST.AIR && q.z < boardZ(geo, q.y) - 1e-6) under = true;
      if (q.x < geo.bx0 - 0.01 || q.x > geo.bx1 + 0.01) under = true;
    }
  }
  check(!under && !sim.moving, 'tunnelling: a ball fired into the floor and the side net at 9000 px/s is stopped by both');
}

// ---- determinism ---------------------------------------------------------------
function rapidPlan(cfg) {
  const geo = alleyGeometry(cfg, tune);
  const plan = [];
  const rnd = lcg(77);
  // Nine balls, several shot on the same tick, some close behind another so they meet on the lane.
  const ticks = [0, 0, 2, 2, 5, 9, 9, 14, 20];
  for (let i = 0; i < 9; i++) {
    plan.push({
      tick: ticks[i],
      x: geo.x0 + geo.r + rnd() * (geo.x1 - geo.x0 - 2 * geo.r),
      vx: (rnd() * 2 - 1) * 500,
      v: 1300 + rnd() * 1300,
    });
  }
  // Two on the same line, the faster one behind: they must meet.
  plan.push({ tick: 30, x: cfg.W / 2, vx: 0, v: 1500 });
  plan.push({ tick: 36, x: cfg.W / 2, vx: 0, v: 2300 });
  plan.sort((a, b) => a.tick - b.tick);
  return plan;
}

{
  const cfg = CFGS[0];
  const a = createSim(cfg, tune);
  const b = createSim(cfg, tune);
  const plan = rapidPlan(cfg);
  let same = true;
  let evSame = true;
  let hitEvents = 0;
  let pi = 0;
  let n = 0;
  let maxBalls = 0;
  while ((pi < plan.length || a.moving || b.moving) && n < 3000) {
    while (pi < plan.length && plan[pi].tick <= n) {
      const p = plan[pi++];
      a.shoot({ x: p.x, y: a.geo.nearFoulY, vx: p.vx, vy: -p.v });
      b.shoot({ x: p.x, y: b.geo.nearFoulY, vx: p.vx, vy: -p.v });
    }
    const ea = JSON.stringify(a.step());
    const eb = JSON.stringify(b.step());
    if (ea !== eb) evSame = false;
    if (JSON.stringify(a.getState()) !== JSON.stringify(b.getState())) same = false;
    if (a.balls.length > maxBalls) maxBalls = a.balls.length;
    hitEvents += (ea.match(/"type":"hit"/g) || []).length;
    n++;
  }
  check(same && evSame && n > 100, `determinism: two sims fed the same shots on the same ticks stay bit-identical (${n} steps, up to ${maxBalls} balls in play)`);
  check(hitEvents > 0, `rapid fire: balls collided (${hitEvents} hit events) and both sims agreed on every one`);
  check(!a.moving && !b.moving, 'rapid fire: every ball was resolved');
}

{
  // getState / setState round trip mid-flight: three different moments, each continues identically.
  const cfg = CFGS[0];
  const plan = rapidPlan(cfg);
  for (const cut of [60, 140, 260]) {
    const a = createSim(cfg, tune);
    const b = createSim(cfg, tune);
    let pi = 0;
    let n = 0;
    let same = true;
    let evSame = true;
    let moved = false;
    while ((pi < plan.length || a.moving) && n < 3000) {
      while (pi < plan.length && plan[pi].tick <= n) {
        const p = plan[pi++];
        a.shoot({ x: p.x, y: a.geo.nearFoulY, vx: p.vx, vy: -p.v });
        b.shoot({ x: p.x, y: b.geo.nearFoulY, vx: p.vx, vy: -p.v });
      }
      if (n === cut) {
        // b is replaced by a fresh sim that receives a's state through JSON.
        const s = JSON.parse(JSON.stringify(a.getState()));
        const c2 = createSim(cfg, tune);
        c2.setState(s);
        moved = true;
        // Swap: continue b as the restored copy.
        b.setState(JSON.parse(JSON.stringify(s)));
        if (JSON.stringify(c2.getState()) !== JSON.stringify(a.getState())) same = false;
      }
      const ea = JSON.stringify(a.step());
      const eb = JSON.stringify(b.step());
      if (ea !== eb) evSame = false;
      if (JSON.stringify(a.getState()) !== JSON.stringify(b.getState())) same = false;
      n++;
    }
    check(moved && same && evSame, `determinism: getState/setState round trip at step ${cut} continues identically (${n} steps)`);
  }
}

{
  // A different grid, a different seed: the same sim run twice gives the same events and the same end state.
  const cfg = CFGS[1];
  const run = () => {
    const r2 = lcg(31337);
    const sim = createSim(cfg, tune);
    const log = [];
    let n = 0;
    while (n < 2400) {
      if (n % 17 === 0 && n < 500) sim.shoot({ x: sim.geo.x0 + sim.geo.r + r2() * (sim.geo.x1 - sim.geo.x0 - 2 * sim.geo.r), y: sim.geo.nearFoulY, vx: (r2() * 2 - 1) * 700, vy: -(900 + r2() * 2000) });
      const evs = sim.step();
      for (let i = 0; i < evs.length; i++) log.push(JSON.stringify(evs[i]));
      n++;
    }
    return log.join('|') + JSON.stringify(sim.getState());
  };
  check(run() === run(), 'determinism: a long run on the G = 83 grid repeats exactly, event for event');
}

{
  // Re-config keeps balls, and the events array is reused.
  const cfg = CFGS[0];
  const sim = createSim(cfg, tune);
  sim.shoot({ x: 410, y: sim.geo.nearFoulY, vx: 0, vy: -1800 });
  const e1 = sim.step();
  const e2 = sim.step();
  check(e1 === e2, 'events: the returned array is reused between steps');
  const px = sim.balls[0].x;
  sim.setConfig(cfg, tune);
  check(sim.balls[0].x === px && sim.moving, 'setConfig: balls keep their positions');
  sim.clear();
  check(!sim.moving && sim.balls.length === 0, 'clear: removes every ball');
  const b = sim.shoot({ x: 410, y: sim.geo.nearFoulY, vx: 9000, vy: -9000 });
  const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
  check(near(sp, tune.maxSpeed * sim.geo.s, 1e-6) && b.id === 2 && sim.nextId === 3, 'shoot: speed is capped at maxSpeed and ids count up');
}

// ---- no ball rests on the board -----------------------------------------------------
{
  const cfg = CFGS[0];
  const geo = alleyGeometry(cfg, tune);
  // Balls set down on the board at awkward places, each alone, and pairs pressed together against walls and rings.
  const spots = [];
  const R = geo.rings;
  for (const q of R) {
    spots.push({ x: q.cx, y: q.cy - q.R - geo.r - 2, vx: 0, vy: 0 }); // on the axis, on the uphill side of the ring
    spots.push({ x: q.cx + 1e-3, y: q.cy - q.R - geo.r - 2, vx: 0, vy: 0 });
  }
  spots.push({ x: geo.bx0 + geo.r, y: geo.boardY0 + geo.r, vx: 0, vy: 0 }); // back corners
  spots.push({ x: geo.bx1 - geo.r, y: geo.boardY0 + geo.r, vx: 0, vy: 0 });
  spots.push({ x: geo.W / 2, y: geo.boardY0 + geo.r, vx: 0, vy: 0 });
  // the gap between c40 and r10, and the top of the channel between r10 and r20
  spots.push({ x: geo.W / 2, y: (R[3].cy + R[3].R + R[0].cy - R[0].R) / 2, vx: 0, vy: 0 });
  spots.push({ x: geo.W / 2, y: R[0].cy - R[0].R + geo.r + 1, vx: 0, vy: 0 });
  spots.push({ x: geo.W / 2, y: R[1].cy - R[1].R + geo.r + 1, vx: 0, vy: 0 });
  let worst = 0;
  let notOk = 0;
  for (const s of spots) {
    s.y = Math.max(s.y, geo.boardY0 + geo.r);
    const sim = createSim(cfg, tune);
    const b = sim.shoot(s);
    b.st = ST.BOARD;
    b.z = boardZ(sim.geo, s.y);
    b.air = 0;
    let t = 0;
    let at = null;
    let safe = false;
    while (sim.moving && t < 1500) {
      const evs = sim.step();
      t++;
      for (let k = 0; k < evs.length; k++) {
        if (evs[k].type === 'score') {
          at = t;
          if (evs[k].safety) safe = true;
        }
      }
    }
    if (at === null || safe) notOk++;
    else if (at * DT > worst) worst = at * DT;
  }
  check(notOk === 0, `no rest: ${spots.length} balls set down on ring tops, wedges and corners all drop without the safety net (slowest ${worst.toFixed(2)} s)`);

  // Two balls pressed together against a wall and a ring.
  let pairsBad = 0;
  let pairs = 0;
  const rnd = lcg(909);
  for (let i = 0; i < 120; i++) {
    const sim = createSim(cfg, tune);
    const q = R[Math.floor(rnd() * R.length)];
    const sx = rnd() < 0.5 ? -1 : 1;
    // Start the pair beside a ring wall or the board side, touching each other.
    let x = q.cx + sx * (q.R + geo.r + 3);
    let y = q.cy + (rnd() * 2 - 1) * q.R * 0.6;
    if (rnd() < 0.3) x = sx < 0 ? geo.bx0 + geo.r : geo.bx1 - geo.r;
    for (let j = 0; j < 2; j++) {
      const b = sim.shoot({ x: x + (j ? -sx * geo.r * 0.3 : 0), y: y - j * geo.r * 1.9, vx: -sx * 60, vy: 0 });
      b.st = ST.BOARD;
      b.z = boardZ(sim.geo, b.y);
    }
    let t = 0;
    let fine = true;
    while (sim.moving && t < 1800) {
      const evs = sim.step();
      t++;
      for (let k = 0; k < evs.length; k++) if (evs[k].type === 'score' && evs[k].safety) fine = false;
    }
    pairs++;
    if (sim.moving) fine = false;
    if (!fine) pairsBad++;
  }
  check(pairsBad === 0, `no rest: ${pairs} pairs of balls pressed together against rings and walls all drop`);
}

// ---- ball to ball, in the air and on the lane --------------------------------------
{
  const cfg = CFGS[0];
  const sim = createSim(cfg, tune);
  const geo = sim.geo;
  const a = sim.shoot({ x: 410, y: geo.nearFoulY - 400, vx: 0, vy: -600 });
  const b = sim.shoot({ x: 410, y: geo.nearFoulY, vx: 0, vy: -1400 });
  let hit = null;
  let n = 0;
  while (n < 600 && sim.moving && !hit) {
    const evs = sim.step();
    n++;
    for (let i = 0; i < evs.length; i++) if (evs[i].type === 'hit') hit = evs[i];
  }
  check(!!hit && hit.a === a.id && hit.b === b.id && hit.speed > 0, 'ball to ball: a faster ball rolled up behind a slow one hits it on the lane');
  // Equal masses, ballRest: a head-on hit of a moving ball on a resting ball swaps most of the speed.
  const s2 = createSim(cfg, tune);
  const p = s2.shoot({ x: 410, y: 1900, vx: 0, vy: -1000 });
  const q = s2.shoot({ x: 410, y: 1900 - 2 * s2.geo.r + 1, vx: 0, vy: 0 });
  // p is behind q (larger y) and moving forward (-y): q is ahead of it.
  q.vy = 0;
  s2.step();
  const e = (1 + tune.ballRest) / 2;
  check(q.vy < -e * 900 * 0.5 && Math.abs(p.vy) < Math.abs(q.vy), 'ball to ball: a rolling ball hitting a still one hands most of its speed on');
  // Two balls dropping into holes ignore each other.
  const s3 = createSim(cfg, tune);
  const g3 = s3.geo;
  const h = g3.rings[2].hole;
  const d1 = s3.shoot({ x: h.x, y: h.y, vx: 0, vy: 0 });
  d1.st = ST.BOARD;
  d1.z = boardZ(g3, h.y);
  s3.step();
  const d2 = s3.shoot({ x: h.x, y: h.y, vx: 0, vy: 0 });
  d2.st = ST.BOARD;
  d2.z = boardZ(g3, h.y);
  const x2 = d1.x;
  const y2 = d1.y;
  const ev3 = s3.step();
  check(
    d1.st === ST.DROP && d2.st === ST.DROP && !ev3.some((e) => e.type === 'hit') && Math.abs(d1.x - x2) < 0.5 && Math.abs(d1.y - y2) < 0.5,
    'ball to ball: a ball in a hole drops (DROP) and takes no further hits',
  );
}

// ---- rules ------------------------------------------------------------------------------
{
  const g = createGame();
  check(BALLS === 9 && g.balls === 9 && g.left === 9 && g.canRoll && !g.over && g.score === 0, 'rules: a new game has nine balls and a zero score');
  check(g.onRoll() && g.played === 1 && g.left === 8, 'rules: onRoll plays a ball');
  g.onBack();
  check(g.played === 0 && g.left === 9, 'rules: onBack gives the ball back');
  for (let i = 0; i < 9; i++) g.onRoll();
  check(!g.canRoll && g.left === 0 && g.onRoll() === false && g.played === 9, 'rules: no tenth roll, and a refused roll changes nothing');
  let sum = 0;
  const vals = [10, 20, 30, 40, 50, 100, 10, 10, 30];
  for (let i = 0; i < 9; i++) {
    if (g.over) check(false, `rules: over too early after ${i} balls dropped`);
    g.onScore(vals[i]);
    sum += vals[i];
  }
  check(g.over && g.score === sum && g.dropped === 9 && g.last === 30, 'rules: after nine drops the game is over and the score is their sum');
  const s = JSON.parse(JSON.stringify(g.getState()));
  const g2 = createGame();
  g2.setState(s);
  check(JSON.stringify(g2.getState()) === JSON.stringify(g.getState()) && g2.over, 'rules: getState / setState round trip');
  g.reset();
  check(g.score === 0 && g.played === 0 && g.dropped === 0 && g.last === 0 && g.canRoll, 'rules: reset starts a new game');
  const small = createGame({ balls: 3 });
  check(small.balls === 3 && small.left === 3, 'rules: ball count option');
}

// ---- match (two players, tie-break) -----------------------------------------------------
{
  const J = (v) => JSON.stringify(v);
  /** Roll and drop `balls` balls scoring `value` each for the current run. */
  const runOut = (m, value, balls = m.game.balls) => {
    for (let i = 0; i < balls; i++) m.onRoll();
    for (let i = 0; i < balls; i++) m.onScore(value);
  };

  const m = createMatch({ players: 2, firstSeat: 1 });
  check(m.players === 2 && m.first === 1 && m.turn === 1 && m.stage === 'main' && m.game.balls === 9 && J(m.scores) === '[0,0]' && m.winner === null, 'match: a new match starts at the first seat with nine balls');
  check(!m.canRoll && !m.ready, 'match: a fresh innings cannot roll until the coin is in and the lever has run');
  m.dropCoin();
  m.rack(9);
  check(m.canRoll && !m.inningDone && m.toBeat === null, 'match: first roller may roll once ready, and has nothing to beat');
  m.onRoll();
  m.onBack();
  check(m.game.played === 0, 'match: onBack gives the ball back');
  runOut(m, 20);
  check(!m.canRoll && m.inningDone && m.scores[1] === 180 && m.scores[0] === 0, 'match: nine drops end the run and score for the roller');
  let r = m.endInning();
  check(r.next === 0 && !r.over && !r.tie && m.turn === 0 && m.game.balls === 9 && m.game.played === 0 && m.stage === 'main', 'match: the other seat gets a fresh nine');
  check(m.toBeat === 180, 'match: toBeat is the other seat\'s total once it has finished its nine');
  // A mid-run round trip of the state.
  m.onRoll();
  m.onRoll();
  m.onScore(30);
  const saved = J(m.getState());
  const copy = createMatch({ players: 1 });
  copy.setState(JSON.parse(saved));
  check(J(copy.getState()) === saved && copy.turn === 0 && copy.players === 2 && copy.toBeat === 180 && copy.game.played === 2 && copy.scores[0] === 30, 'match: getState / setState round trip mid-run, inner game included');
  copy.onScore(10);
  m.onScore(10);
  check(J(copy.getState()) === J(m.getState()), 'match: the copy goes on identically');
  // Finish seat 0 on 180 as well (30 + 10 + 140, six more balls going in for nothing): a tie.
  for (let i = 0; i < 7; i++) m.onRoll();
  m.onScore(140);
  check(m.scores[0] === 180, 'match: setup for a tie reaches 180 on seat 0');
  while (!m.inningDone) m.onScore(0);
  r = m.endInning();
  check(r.tie && !r.over && r.next === 1 && m.stage === 'tie' && m.turn === 1 && m.game.balls === 1 && m.winner === null, 'match: equal totals start a tie-break with the first seat and one ball');
  check(m.toBeat === null, 'match: nobody has rolled yet in the tie round');
  // Tie ball 1: both score 10, level again.
  runOut(m, 10);
  check(m.inningDone && m.scores[1] === 190 && m.canRoll === false, 'match: a tie ball scores into the running total');
  r = m.endInning();
  check(!r.tie && !r.over && r.next === 0 && m.turn === 0 && m.toBeat === 190 && m.game.balls === 1, 'match: then the other seat rolls its tie ball, with the first seat\'s total to beat');
  runOut(m, 10);
  r = m.endInning();
  check(r.tie && r.next === 1 && m.stage === 'tie' && m.turn === 1 && m.scores[0] === 190 && m.scores[1] === 190, 'match: a tied pair of tie balls tie again (first seat leads again)');
  runOut(m, 10);
  m.endInning();
  runOut(m, 50);
  const mid = createMatch();
  mid.setState(JSON.parse(J(m.getState())));
  check(m.inningDone && J(mid.getState()) === J(m.getState()), 'match: round trip in the second tie pair');
  r = m.endInning();
  check(r.over && r.next === null && !r.tie && m.stage === 'over' && m.winner === 0 && m.scores[0] === 240 && m.scores[1] === 200, 'match: the seat with more after a tie pair wins');
  check(!m.canRoll && m.onRoll() === false && m.toBeat === null, 'match: nothing can be rolled once the match is over');
  check(J(m.endInning()) === J({ next: null, over: true, tie: false }), 'match: endInning after the end changes nothing');
  m.reset({ firstSeat: 0 });
  check(m.first === 0 && m.turn === 0 && m.stage === 'main' && J(m.scores) === '[0,0]' && m.winner === null && m.game.balls === 9 && m.game.played === 0 && m.players === 2 && m.toBeat === null, 'match: reset starts afresh and keeps the player count');
  // The match is decided by the second seat when it scores more.
  runOut(m, 10);
  m.endInning();
  runOut(m, 20);
  r = m.endInning();
  check(r.over && m.winner === 1 && m.scores[0] === 90 && m.scores[1] === 180, 'match: the second seat can win outright');
  const n1 = createMatch({ players: 1 });
  check(n1.players === 1 && n1.turn === 0 && n1.toBeat === null, 'match: one player');
  runOut(n1, 30);
  r = n1.endInning();
  check(r.over && r.next === null && !r.tie && n1.stage === 'over' && n1.winner === 0 && n1.scores[0] === 270 && n1.toBeat === null, 'match: one player is over after its only run, winner 0, no tie-break');
  // onBack shifts the count only for the run in progress.
  const b = createMatch();
  b.onRoll();
  b.onRoll();
  b.onBack();
  check(b.game.played === 1 && b.game.left === 8, 'match: onBack on the run in progress');
  b.onBack();
  b.onBack();
  check(b.game.played === 0, 'match: onBack never goes below zero');
}

// ---- the coin and the lever (match.prep) ----------------------------------------------------
{
  const J = (v) => JSON.stringify(v);
  const m = createMatch({ players: 2, firstSeat: 0 });
  check(J(m.prep) === '{"coin":false,"racked":0}' && m.inning === 0 && !m.ready && !m.canRoll, 'prep: a new match starts with no coin and no balls racked, and nothing can roll');
  check(m.rack(3) === false && m.prep.racked === 0, 'prep: the lever does nothing before the coin is in');
  check(m.dropCoin() === true && m.prep.coin && !m.ready && !m.canRoll, 'prep: the coin goes in, still not ready');
  check(m.dropCoin() === false, 'prep: a second coin changes nothing');
  check(m.rack(4) === true && m.prep.racked === 4 && !m.ready, 'prep: rack(4) lets four balls in');
  check(m.rack(2) === false && m.prep.racked === 4, 'prep: the lever never goes backwards');
  check(m.rack(4) === false, 'prep: racking the same count changes nothing');
  check(m.rack(99) === true && m.prep.racked === 9 && m.ready && m.canRoll, 'prep: racking past nine stops at the ball count, and then the roller may roll');
  check(m.rack(NaN) === false && m.rack(-3) === false && m.prep.racked === 9, 'prep: nonsense counts are refused');
  // Rolling a ball keeps the innings ready.
  m.onRoll();
  check(m.ready && m.canRoll, 'prep: playing a ball does not undo ready');

  // State round trip carries prep and inning; a state without prep counts as complete.
  const mid = createMatch({ players: 2, firstSeat: 1 });
  mid.dropCoin();
  mid.rack(5);
  const st = JSON.parse(J(mid.getState()));
  const copy = createMatch();
  copy.setState(st);
  check(J(copy.prep) === '{"coin":true,"racked":5}' && copy.inning === 0 && J(copy.getState()) === J(mid.getState()), 'prep: getState / setState round trip keeps the coin and the count');
  const old = JSON.parse(J(mid.getState()));
  delete old.prep;
  delete old.inning;
  const oldCopy = createMatch();
  oldCopy.setState(old);
  check(oldCopy.ready && oldCopy.canRoll && oldCopy.inning === 0, 'prep: a state without prep counts as complete');

  // mergePrep: never backwards, same result in either order.
  const a = createMatch();
  const b = createMatch();
  a.dropCoin();
  a.rack(3);
  b.dropCoin();
  b.rack(6);
  const pa = { ...a.prep };
  const pb = { ...b.prep };
  check(a.mergePrep(pb) === true && J(a.prep) === '{"coin":true,"racked":6}', 'prep: mergePrep takes the higher count');
  check(b.mergePrep(pa) === false && J(b.prep) === '{"coin":true,"racked":6}', 'prep: mergePrep from a lower state changes nothing and says so');
  const c = createMatch();
  c.mergePrep({ coin: false, racked: 7 });
  check(J(c.prep) === '{"coin":false,"racked":0}', 'prep: mergePrep does not rack without a coin');
  c.mergePrep({ coin: true, racked: 2 });
  c.mergePrep({ coin: false, racked: 0 });
  check(J(c.prep) === '{"coin":true,"racked":2}', 'prep: mergePrep never takes the coin out');
  const d = createMatch();
  const e = createMatch();
  d.mergePrep({ coin: true, racked: 4 });
  d.mergePrep({ coin: true, racked: 1 });
  e.mergePrep({ coin: true, racked: 1 });
  e.mergePrep({ coin: true, racked: 4 });
  check(J(d.prep) === J(e.prep), 'prep: merging in any order ends in the same place');
  check(createMatch().mergePrep(null) === false, 'prep: mergePrep of nothing is a no-op');

  // A new innings starts again; a tie-break innings starts complete; a rematch needs both again.
  const t = createMatch({ players: 2, firstSeat: 0 });
  const ready = (mm) => {
    mm.dropCoin();
    mm.rack(mm.game.balls);
  };
  ready(t);
  for (let i = 0; i < 9; i++) t.onRoll();
  for (let i = 0; i < 9; i++) t.onScore(10);
  let r = t.endInning();
  check(r.next === 1 && t.inning === 1 && J(t.prep) === '{"coin":false,"racked":0}' && !t.canRoll, 'prep: the turn passing starts the next innings without coin or balls, inning counts up');
  ready(t);
  for (let i = 0; i < 9; i++) t.onRoll();
  for (let i = 0; i < 9; i++) t.onScore(10);
  r = t.endInning();
  check(r.tie && t.stage === 'tie' && t.inning === 2 && J(t.prep) === '{"coin":true,"racked":1}' && t.ready && t.canRoll, 'prep: a tie-break innings needs neither coin nor lever (inning counts up)');
  t.onRoll();
  t.onScore(10);
  r = t.endInning();
  check(!r.tie && t.turn === 1 - t.first && t.inning === 3 && t.ready && t.canRoll, 'prep: the other seat\'s tie ball is complete too, inning counts up again');
  t.onRoll();
  t.onScore(40);
  r = t.endInning();
  check(r.over && t.stage === 'over' && t.inning === 3, 'prep: the end of the match does not start another innings');
  check(t.dropCoin() === false && t.rack(9) === false && t.mergePrep({ coin: true, racked: 9 }) === false, 'prep: nothing changes once the match is over');
  t.reset({ firstSeat: 1 });
  check(t.inning === 0 && J(t.prep) === '{"coin":false,"racked":0}' && !t.canRoll, 'prep: reset needs the coin and the lever again, inning back to 0');
  // One player: a single innings, prep once.
  const one = createMatch({ players: 1 });
  check(!one.canRoll, 'prep: one iPad needs the coin and the lever too');
  ready(one);
  check(one.canRoll, 'prep: one iPad rolls once ready');

  // ticketsFor
  const per = TUNING.ticketPoints;
  check(per === 30 && ticketsFor(0, TUNING) === 0 && ticketsFor(29, TUNING) === 0 && ticketsFor(30, TUNING) === 1 && ticketsFor(59, TUNING) === 1 && ticketsFor(60, TUNING) === 2 && ticketsFor(270, TUNING) === 9, 'tickets: one for every 30 points, rounded down');
  check(ticketsFor(-50, TUNING) === 0 && ticketsFor(100, { ticketPoints: 10 }) === 10, 'tickets: never negative, follows tuning.ticketPoints');
}

// ---- the coin and the lever under a finger (arcade.js) --------------------------------------
{
  const geo = alleyGeometry(CFGS[1], tune);
  const J = (v) => JSON.stringify(v);
  /** A fresh arcade, a log of what it reported, and a fake clock. `st` is what the match says. */
  const rig = (over = {}) => {
    const log = [];
    const st = { active: true, coin: false, racked: 0, balls: 9, ...over };
    const t = { now: 1000 };
    const a = createArcade({ geo, on: (type, data) => log.push({ type, ...data, at: t.now }) });
    const sync = () => a.sync(st);
    sync();
    // Run `ms` of frames (16 ms), syncing before each tick as the game does.
    const run = (ms) => {
      const end = t.now + ms;
      while (t.now < end) {
        t.now = Math.min(end, t.now + 16);
        sync();
        a.tick(t.now);
      }
    };
    const count = (type) => log.filter((e) => e.type === type).length;
    return { a, log, st, t, sync, run, count };
  };
  const slot = geo.slot;
  const dime = geo.coin;
  const lev = geo.lever;
  const onSlot = { x: slot.x, y: slot.y };

  // The dime is there while the match has no coin, whoever may touch it.
  {
    const q = rig({ active: false });
    const c = q.a.coin;
    check(c && c.x === dime.x && c.y === dime.y && c.drop === 0 && q.a.lever === 0 && !q.a.held, 'arcade: the dime shows at rest while the match has no coin, even when this device may not touch it');
    check(q.a.down(dime.x, dime.y, q.t.now) === false && !q.a.held, 'arcade: a device that may not prep does not take the dime');
    q.st.coin = true;
    q.run(32);
    check(q.a.coin === null, 'arcade: no dime once the match says the coin is in');
    q.st.coin = false;
    q.run(32);
    check(q.a.coin !== null && q.a.coin.x === dime.x, 'arcade: and it is back for the next innings');
  }

  // A tap on the dime: it glides, drops, and the coin is reported once.
  {
    const q = rig();
    check(q.a.down(dime.x, dime.y, q.t.now) === true && q.a.held && q.count('coinPick') === 1, 'arcade: a finger on the dime takes it (coinPick)');
    q.run(16);
    q.a.up(q.t.now);
    check(!q.a.held && q.count('coin') === 0, 'arcade: a tap lets go of the finger and the coin is not reported yet');
    q.run(150);
    const mid = q.a.coin;
    check(mid && mid.drop === 0 && mid.y < dime.y && mid.y > slot.y, 'arcade: the dime glides toward the slot');
    q.run(150);
    const d = q.a.coin;
    check(d && d.x === slot.x && d.y === slot.y && d.drop > 0 && d.drop < 1 && q.count('coin') === 0, 'arcade: then it drops into the slot');
    q.run(150);
    check(q.count('coin') === 1 && q.a.coin.drop === 1, 'arcade: the coin is reported once, the dime all the way in');
    check(q.log.find((e) => e.type === 'coin').at - 1016 >= 220 + 180 - 20 && q.log.find((e) => e.type === 'coin').at - 1016 <= 220 + 180 + 40, 'arcade: about 400 ms after the tap (glide 220 plus drop 180)');
    q.st.coin = true;
    q.run(32);
    check(q.a.coin === null && q.count('coin') === 1, 'arcade: the match takes the coin and the dime goes');
    q.run(1000);
    check(q.count('coin') === 1, 'arcade: still reported just once');
  }

  // The table refuses the coin: half a second later the dime is home again.
  {
    const q = rig();
    q.a.down(dime.x, dime.y, q.t.now);
    q.a.up(q.t.now);
    q.run(420);
    check(q.count('coin') === 1 && q.a.coin.drop === 1, 'arcade: refused coin setup: the dime is in the slot');
    q.run(560);
    check(q.a.coin && q.a.coin.drop === 0 && q.a.coin.y > slot.y, 'arcade: no coin from the match for 500 ms: the dime starts back');
    q.run(400);
    check(q.a.coin && q.a.coin.x === dime.x && q.a.coin.y === dime.y, 'arcade: and is at rest');
    check(q.a.down(dime.x, dime.y, q.t.now) === true, 'arcade: it can be taken again');
  }

  // Drag into the slot and let go.
  {
    const q = rig();
    q.a.down(dime.x + 10, dime.y + 5, q.t.now);
    for (let i = 1; i <= 6; i++) {
      q.t.now += 16;
      q.a.move(dime.x + (slot.x - dime.x) * (i / 6), dime.y + (slot.y - dime.y) * (i / 6), q.t.now);
    }
    q.sync();
    const c = q.a.coin;
    check(q.a.held && c.x === slot.x && c.y === slot.y, 'arcade: a dragged dime follows the finger');
    q.t.now += 16;
    q.a.up(q.t.now);
    q.run(80);
    check(q.a.coin.y === slot.y && q.count('coin') === 0, 'arcade: let go on the slot it goes in (the glide has nowhere to go)');
    q.run(340);
    check(q.count('coin') === 1, 'arcade: the coin is reported after the drop');
  }

  // Let go within 1.8 r of the slot but not on it: still goes in. Let go further: slides home.
  {
    const q = rig();
    q.a.down(dime.x, dime.y, q.t.now);
    q.t.now += 16;
    q.a.move(slot.x + 1.7 * dime.r, slot.y, q.t.now);
    q.t.now += 16;
    q.a.move(slot.x + 1.7 * dime.r, slot.y, q.t.now);
    q.a.up(q.t.now);
    q.run(500);
    check(q.count('coin') === 1, 'arcade: let go within 1.8 coin radii of the slot, it goes in');
    const f = rig();
    f.a.down(dime.x, dime.y, f.t.now);
    f.t.now += 16;
    f.a.move(dime.x + 4 * dime.r, dime.y - 4 * dime.r, f.t.now);
    f.t.now += 16;
    f.a.move(dime.x + 4 * dime.r, dime.y - 4 * dime.r, f.t.now);
    f.a.up(f.t.now);
    f.run(90);
    const half = f.a.coin;
    check(half.x !== dime.x && half.y !== dime.y && !f.a.held, 'arcade: let go elsewhere, the dime starts sliding home');
    f.run(200);
    check(f.a.coin.x === dime.x && f.a.coin.y === dime.y && f.count('coin') === 0, 'arcade: back at rest within 180 ms, no coin');
  }

  // Where a finger takes the dime and where it does not.
  {
    const q = rig();
    const reach = Math.max(2.2 * dime.r, 0.45 * geo.x0);
    check(q.a.down(dime.x + reach + 2, dime.y, q.t.now) === false, 'arcade: a finger beyond the dime\'s reach takes nothing');
    check(q.a.down(dime.x, dime.y + reach - 2, q.t.now) === true, 'arcade: a finger just inside its reach takes it');
    q.a.cancel();
    check(!q.a.held && q.a.coin.x === dime.x, 'arcade: cancel lets go of a held dime (it goes home)');
    q.run(400);
    check(q.a.down(slot.x + 1.4 * geo.r, slot.y, q.t.now) === true, 'arcade: the slot itself takes the dime too');
    q.a.cancel();
    q.run(400);
    check(q.a.down(slot.x + 1.7 * geo.r, slot.y - 2 * geo.r - slot.h, q.t.now) === (Math.hypot(slot.x + 1.7 * geo.r - dime.x, slot.y - 2 * geo.r - slot.h - dime.y) <= reach), 'arcade: outside the slot box only the dime\'s own reach counts');
    q.a.cancel();
    q.run(400);
    check(q.a.down(dime.x, dime.y, q.t.now) && !q.a.down(dime.x, dime.y, q.t.now), 'arcade: a second finger does not take the dime too');
  }

  // The match takes the coin (or the device stops being active) in the middle of each phase of the dime.
  {
    const a = rig();
    a.a.down(dime.x, dime.y, a.t.now);
    a.st.coin = true;
    a.run(16);
    check(!a.a.held && a.a.coin === null, 'arcade: the coin arriving from the other side takes the dime out of a hand');
    a.a.move(10, 10, a.t.now + 1);
    a.a.up(a.t.now + 2);
    a.run(500);
    check(a.count('coin') === 0, 'arcade: and the lifted finger reports nothing');

    for (const [label, ms] of [['held', 0], ['gliding', 100], ['dropping', 300]]) {
      const q = rig();
      q.a.down(dime.x, dime.y, q.t.now);
      if (ms) {
        q.a.up(q.t.now);
        q.run(ms);
      }
      q.st.active = false;
      q.run(16);
      check(!q.a.held && q.a.coin && q.a.coin.drop === 0, `arcade: not active while the dime is ${label}: the finger is let go and the dime heads home`);
      q.run(600);
      check(q.count('coin') === 0 && q.a.coin.x === dime.x && q.a.coin.y === dime.y, `arcade: not active while ${label}: no coin is reported and the dime is at rest`);
    }
  }

  // The lever.
  const pull = (q, x = lev.x) => {
    q.a.down(x, lev.y0, q.t.now);
    for (let i = 1; i <= 10; i++) {
      q.t.now += 16;
      q.a.move(x, lev.y0 + (lev.y1 - lev.y0) * (i / 10), q.t.now);
      q.sync();
      q.a.tick(q.t.now);
    }
  };
  {
    const q = rig({ coin: true });
    check(q.a.coin === null && q.a.lever === 0, 'arcade: with the coin in there is no dime and the lever is at rest');
    check(q.a.down(geo.x0 + 5, lev.y0, q.t.now) === false && q.a.down(lev.x, lev.y0 - 1.5 * lev.r - 3, q.t.now) === false && q.a.down(lev.x, lev.y1 + 1.5 * lev.r + 3, q.t.now) === false, 'arcade: the lever is taken only across the left rail and its travel');
    check(q.a.down(1, lev.y0 - 1.4 * lev.r, q.t.now) === true && q.a.held, 'arcade: anywhere across the rail takes it');
    q.a.cancel();
    q.run(300);
    // Pulled all the way and held for nine balls.
    pull(q);
    check(Math.abs(q.a.lever - 1) < 1e-9 && q.count('ratchet') === 6 && q.log.filter((e) => e.type === 'ratchet').every((e, i) => e.step === i + 1), 'arcade: the lever clicks six times on the way down, steps 1 to 6');
    const t0 = q.t.now;
    // The match follows rack events a frame later, as play.js will.
    let guard = 0;
    while (q.count('rack') < 9 && guard++ < 400) {
      q.run(16);
      const last = q.log.filter((e) => e.type === 'rack').pop();
      q.st.racked = last ? last.n : 0;
    }
    const racks = q.log.filter((e) => e.type === 'rack');
    check(racks.length === 9 && racks.every((e, i) => e.n === i + 1), 'arcade: held down, the lever lets balls go one at a time, 1 to 9');
    check(racks[0].at - t0 >= 100 && racks[0].at - t0 <= 160 + 30, `arcade: the first ball goes about 120 ms in (${racks[0].at - t0} ms from the end of the pull)`);
    const gaps = racks.slice(1).map((e, i) => e.at - racks[i].at);
    check(gaps.every((g) => g >= 230 - 17 && g <= 230 + 17), `arcade: then one every 230 ms (${Math.min(...gaps)} to ${Math.max(...gaps)} ms)`);
    check(q.count('leverBack') === 1 && q.a.held, 'arcade: with the last ball out the lever lets go by itself, once, and the finger is still down');
    q.run(300);
    check(q.a.lever === 0 && q.count('rack') === 9, 'arcade: the knob is back at rest and no tenth ball goes');
    q.a.up(q.t.now);
    check(!q.a.held && q.count('leverBack') === 1 && q.count('rack') === 9, 'arcade: lifting the finger changes nothing');
  }
  {
    // Let go at four, pull again for the rest.
    const q = rig({ coin: true });
    pull(q);
    let guard = 0;
    while (q.count('rack') < 4 && guard++ < 400) {
      q.run(16);
      const last = q.log.filter((e) => e.type === 'rack').pop();
      q.st.racked = last ? last.n : 0;
    }
    q.a.up(q.t.now);
    check(q.count('rack') === 4 && q.count('leverBack') === 1 && !q.a.held, 'arcade: let go at four: four balls out, the lever springs back (leverBack once)');
    q.run(166);
    check(q.a.lever === 0, 'arcade: the knob is home within 160 ms');
    q.run(1000);
    check(q.count('rack') === 4, 'arcade: and no more balls go');
    pull(q);
    guard = 0;
    while (q.count('rack') < 9 && guard++ < 400) {
      q.run(16);
      const last = q.log.filter((e) => e.type === 'rack').pop();
      q.st.racked = last ? last.n : 0;
    }
    const racks = q.log.filter((e) => e.type === 'rack').map((e) => e.n);
    check(J(racks) === '[1,2,3,4,5,6,7,8,9]' && q.count('leverBack') === 2, 'arcade: pulled again it carries on from five to nine');
  }
  {
    // A lever that is not pulled far enough lets nothing go; a fast sync that is ahead is respected.
    const q = rig({ coin: true });
    q.a.down(lev.x, lev.y0, q.t.now);
    q.t.now += 16;
    q.a.move(lev.x, lev.y0 + 0.85 * (lev.y1 - lev.y0), q.t.now);
    q.run(1000);
    check(q.count('rack') === 0 && q.a.lever > 0.8 && q.a.lever < 0.9, 'arcade: not pulled to 0.9, no ball goes');
    q.t.now += 16;
    q.a.move(lev.x, lev.y1 + 100, q.t.now);
    check(q.a.lever === 1, 'arcade: the knob stops at the end of its travel');
    q.st.racked = 5;
    q.run(160);
    check(q.log.filter((e) => e.type === 'rack')[0].n === 6, 'arcade: the next ball is one more than the higher of what the match says and what was reported');
    q.a.up(q.t.now);
  }
  {
    // The knob keeps its offset from the finger.
    const q = rig({ coin: true });
    q.a.down(lev.x, lev.y0 + lev.r, q.t.now);
    q.t.now += 16;
    q.a.move(lev.x, lev.y0 + lev.r + 50, q.t.now);
    check(Math.abs(q.a.lever - 50 / (lev.y1 - lev.y0)) < 1e-9, 'arcade: the knob moves by what the finger moves');
    q.a.cancel();
  }
  // Cancel, the match taking the coin away, the device not being active: the lever springs back once.
  for (const [label, act] of [
    ['cancelled', (q) => q.a.cancel()],
    ['no longer active', (q) => { q.st.active = false; q.run(16); }],
    ['the coin taken away', (q) => { q.st.coin = false; q.run(16); }],
    ['every ball racked by the match', (q) => { q.st.racked = 9; q.run(16); }],
  ]) {
    const q = rig({ coin: true });
    q.a.down(lev.x, lev.y0, q.t.now);
    q.t.now += 16;
    q.a.move(lev.x, lev.y0 + 0.5 * (lev.y1 - lev.y0), q.t.now);
    act(q);
    q.run(200);
    check(q.a.lever === 0 && q.count('leverBack') === 1 && q.count('rack') === 0, `arcade: lever ${label} mid-pull: back to 0, leverBack once, no ball`);
    q.a.move(lev.x, lev.y1, q.t.now + 5);
    q.a.up(q.t.now + 10);
    q.run(400);
    check(q.a.lever === 0 && q.count('leverBack') === 1 && q.count('rack') === 0, `arcade: and the same finger is ignored afterwards (${label})`);
  }
  {
    // Active goes false while balls are going: they stop.
    const q = rig({ coin: true });
    pull(q);
    q.run(300);
    const n = q.count('rack');
    q.st.active = false;
    q.run(16);
    q.run(1000);
    check(n >= 1 && q.count('rack') === n && q.a.lever === 0 && q.count('leverBack') === 1, 'arcade: not active while balls are going: no more go, the knob is home');
    check(q.a.held, 'arcade: the finger that was told to let go stays down, ignored');
    q.a.up(q.t.now);
    q.st.active = true;
    q.sync();
    check(q.a.down(lev.x, lev.y0, q.t.now) === true, 'arcade: active again and the finger lifted, the lever can be taken');
  }
  {
    // Not active: no lever; all balls racked: no lever; rest of the geometry follows setGeo.
    const q = rig({ coin: true, active: false });
    check(q.a.down(lev.x, lev.y0, q.t.now) === false, 'arcade: not active, the lever is not taken');
    q.st.active = true;
    q.st.racked = 9;
    q.run(16);
    check(q.a.down(lev.x, lev.y0, q.t.now) === false, 'arcade: every ball racked, the lever is not taken');
    const g2 = alleyGeometry(CFGS[0], tune);
    q.a.setGeo(g2);
    check(q.a.coin === null, 'arcade: setGeo takes a new geometry');
  }
  {
    // A tie-break needs neither: the lead sends active false (canPrep) and nothing is taken or shown as pending.
    const q = rig({ coin: true, active: false, racked: 1, balls: 1 });
    check(q.a.coin === null && q.a.down(dime.x, dime.y, q.t.now) === false && q.a.down(lev.x, lev.y0, q.t.now) === false && !q.a.held, 'arcade: a complete innings shows no dime and takes no finger');
  }
}

{
  // A whole game through the sim and the rules, rapid fire: balls and score are conserved.
  const cfg = CFGS[0];
  let allOk = true;
  const detail = [];
  for (let trial = 0; trial < 12; trial++) {
    const rnd = lcg(1000 + trial);
    const sim = createSim(cfg, tune);
    const geo = sim.geo;
    const game = createGame();
    const scored = [];
    let n = 0;
    let nextShot = 0;
    const idToHole = {};
    while (n < 6000 && !(game.over && !sim.moving)) {
      if (game.canRoll && n >= nextShot) {
        game.onRoll();
        const v = trial % 3 === 0 ? 1000 + rnd() * 700 : 1500 + rnd() * 1100; // some rolls too weak
        sim.shoot({ x: geo.x0 + geo.r + rnd() * (geo.x1 - geo.x0 - 2 * geo.r), y: geo.nearFoulY, vx: (rnd() * 2 - 1) * 400, vy: -v });
        nextShot = n + 1 + Math.floor(rnd() * 25);
      }
      const evs = sim.step();
      for (let i = 0; i < evs.length; i++) {
        const e = evs[i];
        if (e.type === 'back') game.onBack();
        if (e.type === 'score') {
          game.onScore(e.value);
          scored.push(e.value);
          idToHole[e.id] = (idToHole[e.id] || 0) + 1;
        }
      }
      n++;
    }
    const sum = scored.reduce((p, c) => p + c, 0);
    const once = Object.keys(idToHole).every((k) => idToHole[k] === 1);
    const ok = game.over && game.score === sum && game.dropped === 9 && scored.length === 9 && game.played === 9 && !sim.moving && once;
    if (!ok) {
      allOk = false;
      detail.push(`trial ${trial}: over ${game.over} score ${game.score} sum ${sum} dropped ${game.dropped} played ${game.played} moving ${sim.moving}`);
    }
  }
  check(allOk, `conservation: 12 whole games through sim and rules end with nine drops, score = sum, one score per ball ${detail.join('; ')}`);
}

// ---- the sweep table ---------------------------------------------------------------------------
if (SWEEP) {
  console.log('');
  console.log('release-speed table, straight centre shots (px/s), result by speed band');
  for (const rs of results) {
    const { cfg, runs, b, bn } = rs;
    console.log(`\nG = ${cfg.G}   maxSpeed ${tune.maxSpeed}`);
    for (const r of runs) console.log(`  ${String(r.key).padEnd(5)} ${String(r.v0).padStart(5)} - ${String(r.v1).padEnd(5)} (${r.w} wide)`);
    console.log('  longest bands:');
    const back = runs.find((r) => r.key === 'back');
    console.log(`    back  below ${back ? back.v1 + STEP : '?'}`);
    const ten = runs.find((r) => r.key === 10);
    console.log(`    10    ${ten ? ten.v0 + ' - ' + ten.v1 : '-'}`);
    for (const k of [20, 30, 40, 50]) console.log(`    ${k}    ${b[k] ? b[k].v0 + ' - ' + b[k].v1 + '  (' + b[k].w + ' wide)' : '-'}`);
    console.log(`    back net from ${bn ? bn.v : '-'} px/s`);
    if (b[30]) {
      const mid = Math.round((b[30].v0 + b[30].v1) / 2 / STEP) * STEP;
      const m = shoot1(cfg, tune, cfg.W / 2, 0, mid);
      console.log(`    mid-30 shot at ${mid}: hang ${m.hang.toFixed(3)} s, peak ${m.peak.toFixed(1)} px above the lip (${(m.peak / m.geo.r).toFixed(2)} r)`);
    }
  }
}

// ---- screen shapes (QA round) --------------------------------------------------
// The ring stack must stay on the board whatever shape the window is, and a game
// played there must still finish.
{
  const SHAPES = [[820, 1180], [820, 1000], [768, 900], [1180, 820], [1024, 768], [390, 844], [834, 1194], [1024, 1366]];
  for (const [W, H] of SHAPES) {
    for (const G of [0, 83]) {
      const g = alleyGeometry({ W, H, G }, tune);
      let bad = '';
      for (const ring of g.rings) {
        if (ring.cy - ring.R < g.boardY0 - 1e-6) bad += ` ${ring.id} past the far end`;
        if (ring.cy + ring.R > g.troughY + 1e-6) bad += ` ${ring.id} over the trough`;
        if (ring.cx - ring.R < g.bx0 - 1e-6 || ring.cx + ring.R > g.bx1 + 1e-6) bad += ` ${ring.id} off the side`;
      }
      check(bad === '', `screen ${W}x${H} gap ${G}: every ring is on the board${bad}`);
    }
    const rnd = lcg(W * 31 + H);
    const sim = createSim({ W, H, G: 0 }, tune);
    const g = sim.geo;
    let scored = 0;
    let back = 0;
    let safety = 0;
    let finite = true;
    const count = (evs) => {
      for (const e of evs) {
        if (e.type === 'score') {
          scored++;
          if (e.safety) safety++;
        } else if (e.type === 'back') back++;
      }
    };
    for (let k = 0; k < 40; k++) {
      const v = (900 + rnd() * 2100) * g.s;
      sim.shoot({ x: g.holdMinX + rnd() * (g.holdMaxX - g.holdMinX), y: g.nearFoulY, vx: (rnd() - 0.5) * 300 * g.s, vy: -v });
      for (let n = 0; n < 40; n++) count(sim.step());
    }
    for (let n = 0; n < 30 / DT && sim.moving; n++) {
      count(sim.step());
      for (const b of sim.balls) if (!(b.x === b.x && b.y === b.y && b.z === b.z)) finite = false;
    }
    check(!sim.moving && scored + back === 40 && safety === 0 && finite, `screen ${W}x${H}: 40 rapid balls all score or come back (${scored} scored, ${back} back, ${safety} by the safety net)`);
  }
}

// ---- a ball stuck on the ramp goes back (QA round) -----------------------------
{
  // Tuning-panel extremes: friction holds a ball against a very shallow ramp.
  const t = sanitizeTuning({ ...TUNING, gravity: 300, rampHFrac: 0.01, rampLenFrac: 0.35, rollFriction: 300 });
  let stuck = 0;
  for (let v = 300; v < 2500; v += 25) {
    const sim = createSim(CFGS[0], t);
    sim.shoot({ x: 410, y: sim.geo.nearFoulY, vx: 0, vy: -v });
    for (let n = 0; n < 60 / DT && sim.moving; n++) sim.step();
    if (sim.moving) stuck++;
  }
  check(stuck === 0, `no ball stays on a shallow, sticky ramp for ever (${stuck} stuck)`);
  // With the shipped tuning a ball that turns round on the ramp rolls back down it
  // and is taken off behind the foul line, not at the top of its climb.
  const sim = createSim(CFGS[0], tune);
  const g = sim.geo;
  sim.shoot({ x: g.W / 2, y: g.nearFoulY, vx: 0, vy: -900 });
  let backY = null;
  let lastY = g.nearFoulY;
  let minY = g.L;
  for (let n = 0; n < 20 / DT && sim.moving; n++) {
    const b = sim.balls[0];
    if (b) {
      lastY = b.y;
      if (b.y < minY) minY = b.y;
    }
    const evs = sim.step();
    if (evs.some((e) => e.type === 'back')) backY = lastY;
  }
  check(minY < g.rampBaseY && backY !== null && backY > g.rampBaseY, `a soft roll climbs part of the ramp, rolls back down and returns from the flat lane (turned at y ${minY.toFixed(0)}, returned at y ${backY === null ? 'never' : backY.toFixed(0)})`);
}

console.log(`\n${checks - failures} of ${checks} checks passed${failures ? `, ${failures} FAILED` : ''}`);
process.exit(failures ? 1 : 0);
