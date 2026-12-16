// Headless test for the arcade basketball sim (games/hoops/sim.js).
// Run: node tools/recroom-hoops-test.mjs            (all checks, exit 1 on a failure)
//      node tools/recroom-hoops-test.mjs --sweep    (also print the make window for a range of lofts)
//      node tools/recroom-hoops-test.mjs --with '{"rimBounce":0.7}'   (try other tuning on top)
// See docs/rec-room/CONTRACT-hoops.md section 4.4.
import { readFileSync } from 'node:fs';
import { TUNING, sanitizeTuning, machineGeometry } from '../public/recroom/games/hoops/tuning.js';
import { createSim, DT, ST } from '../public/recroom/games/hoops/sim.js';
import { NAME } from '../public/recroom/games/hoops/name.js';

// ---- the tuned defaults under test ------------------------------------------
// Merged over TUNING. The sim builder recommends a steeper loft (see the report printed at the
// end): with tuning.js's loft the perfect shot meets the front rim. When the lead copies these
// into tuning.js this object can be emptied and every check must still pass.
const TUNED = { loftDeg: 77, rimBounce: 0.7 };

const SWEEP = process.argv.includes('--sweep');
// --with '{"rimBounce":0.7}' tries other numbers on top of TUNED.
const withAt = process.argv.indexOf('--with');
const WITH = withAt > 0 ? JSON.parse(process.argv[withAt + 1]) : {};
const tune = sanitizeTuning({ ...TUNING, ...TUNED, ...WITH });
const geo = machineGeometry();
const R = geo.ballR;

let failures = 0;
let checks = 0;
function check(cond, msg) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}

// A small deterministic generator (no Math.random anywhere).
function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// The shot: throw.js's launch when it exists, else the formula of CONTRACT section 6.
let launchFn = null;
try {
  launchFn = (await import('../public/recroom/games/hoops/throw.js')).launch;
} catch {
  launchFn = null;
}
function ownLaunch(t, g, tn) {
  const phi = (tn.loftDeg * Math.PI) / 180;
  const dyR = Math.max(0.05, g.rimY - t.y);
  const slope = -t.x / dyR + (t.aim || 0);
  const n = Math.sqrt(slope * slope + 1);
  const dx = slope / n;
  const dy = 1 / n;
  const Rr = Math.max(0.05, Math.hypot(t.x, g.rimY - t.y));
  const h = g.rimZ - g.handZ;
  const c = Math.cos(phi);
  const v = t.power * Math.sqrt((tn.gravity * Rr * Rr) / (2 * c * c * Math.max(0.01, Rr * Math.tan(phi) - h)));
  const vh = v * c;
  return { x: t.x, y: t.y, z: g.handZ, vx: vh * dx, vy: vh * dy, vz: v * Math.sin(phi), wx: tn.spinBack * dy, wy: -tn.spinBack * dx, wz: 0 };
}
const launch = launchFn || ownLaunch;
/** A shot from (x, y) at `power`, turned `deg` degrees from the line to the rim's centre. */
function shotAt(tn, x, y, power, deg = 0) {
  const s0 = -x / Math.max(0.05, geo.rimY - y);
  const aim = Math.tan(Math.atan(s0) + (deg * Math.PI) / 180) - s0;
  return launch({ x, y, power, aim }, geo, tn);
}

/** A machine with the gate opened and the balls at rest in the tray. */
function readySim(tn) {
  const sim = createSim(tn);
  sim.openGate();
  for (let i = 0; i < 480; i++) sim.step();
  return sim;
}

/** Shoot one ball and follow it until it is back in the tray (or maxS). */
function follow(sim, shot, maxS = 10) {
  const id = sim.grabbable()[0];
  const out = { id, ok: false, result: null, swish: false, bank: false, rim: 0, board: 0, roof: 0, ramp: 0, lost: 0, back: 0, net: 0, decidedS: 0, trayS: 0, firstHit: null };
  if (id === undefined || !sim.grab(id)) return out;
  out.ok = sim.shoot(id, shot);
  const t0 = sim.tick;
  for (let n = 0; n < maxS / DT; n++) {
    const evs = sim.step();
    for (const e of evs) {
      if (e.id !== id) continue;
      if (e.type === 'rim' || e.type === 'board' || (e.type === 'bounce' && e.on !== 'ball')) {
        if (!out.firstHit) out.firstHit = e.type === 'bounce' ? e.on : e.type;
      }
      if (e.type === 'rim') out.rim++;
      else if (e.type === 'board') out.board++;
      else if (e.type === 'bounce' && e.on === 'roof') out.roof++;
      else if (e.type === 'bounce' && e.on === 'ramp') out.ramp++;
      else if (e.type === 'net') out.net++;
      else if (e.type === 'lost') out.lost++;
      else if (e.type === 'back') out.back++;
      else if ((e.type === 'score' || e.type === 'miss') && !out.result) {
        out.result = e.type;
        out.swish = !!e.swish;
        out.bank = !!e.bank;
        out.shotTick = e.shotTick;
        out.decidedS = (sim.tick - t0) * DT;
      } else if (e.type === 'tray' && out.result && !out.trayS) {
        out.trayS = (sim.tick - t0) * DT;
      }
    }
    if (out.trayS) break;
  }
  return out;
}

// ---- invariants ------------------------------------------------------------------

const TOL = 0.004; // m of overlap allowed mid-contact
function rampDist(b) {
  return geo.rampNy * (b.y - geo.trayLen) + geo.rampNz * b.z;
}
/** A string naming what is wrong with the machine's balls, or ''. */
function badness(sim) {
  const bs = sim.balls;
  for (const b of bs) {
    for (const k of ['x', 'y', 'z', 'vx', 'vy', 'vz', 'wx', 'wy', 'wz']) if (!Number.isFinite(b[k])) return `ball ${b.id} ${k} not finite`;
    if (b.st !== ST.FREE && b.st !== ST.GATE) continue;
    if (Math.abs(b.x) > geo.halfW - R + TOL) return `ball ${b.id} in a side wall (x ${b.x.toFixed(4)})`;
    if (b.y > geo.backY - R + TOL) return `ball ${b.id} in the back wall (y ${b.y.toFixed(4)})`;
    if (b.z > geo.wallZ - R + TOL) return `ball ${b.id} in the roof`;
    if (b.y < -0.15) return `ball ${b.id} out of the front but not lost`;
    if (b.y >= 0 && b.z < R - TOL) return `ball ${b.id} in the tray floor (z ${b.z.toFixed(4)})`;
    if (b.y >= 0 && rampDist(b) < R - TOL) return `ball ${b.id} sunk in the ramp (${(R - rampDist(b)).toFixed(4)} m)`;
    if (b.z < geo.railZ - 0.02 && b.y > -0.04 - R + TOL && b.y < R - TOL) return `ball ${b.id} in the front rail (y ${b.y.toFixed(4)} z ${b.z.toFixed(4)})`;
    const dy = b.y - geo.rimY;
    const p = Math.hypot(b.x, dy);
    const dt = Math.hypot(p - geo.rimR, b.z - geo.rimZ);
    if (dt < R + geo.rimTube - TOL) return `ball ${b.id} through the rim's tube`;
  }
  for (let i = 0; i < bs.length; i++) {
    const a = bs[i];
    if (a.st !== ST.FREE && a.st !== ST.GATE) continue;
    for (let j = i + 1; j < bs.length; j++) {
      const b = bs[j];
      if (b.st !== ST.FREE && b.st !== ST.GATE) continue;
      const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
      if (d < 2 * R - 2 * TOL) return `balls ${a.id} and ${b.id} overlap by ${(2 * R - d).toFixed(4)} m`;
    }
  }
  return '';
}
function inTrayAtRest(b) {
  return b.st === ST.FREE && b.y < geo.trayLen + R && b.z < R + 0.06 && Math.hypot(b.vx, b.vy, b.vz) < 0.15;
}

// ---- 0. the name ----------------------------------------------------------------
{
  const src = readFileSync(new URL('../public/recroom/games/hoops/sim.js', import.meta.url), 'utf8');
  check(!src.toLowerCase().includes(NAME.toLowerCase()), "sim.js does not spell the game's name");
  check(!/Math\.random|Date\.|performance\.|Math\.(sin|cos|tan|atan|atan2|pow|exp|log|hypot)\b/.test(src), 'sim.js: no Math.random, no clocks, no trig or pow in the step');
}

// ---- 1. a fresh machine -----------------------------------------------------------
{
  const sim = createSim(tune);
  check(sim.balls.length === geo.balls && sim.balls.every((b) => b.st === ST.GATE), `a fresh machine has ${geo.balls} balls waiting at the gate`);
  check(sim.gateOpen === false && sim.grabbable().length === 0, 'the gate starts closed and no ball can be grabbed');
  check(sim.balls.every((b) => b.y > geo.gateY), 'the balls wait up the ramp behind the gate');
  check(badness(sim) === '', `the waiting balls sit in no wall and overlap nothing ${badness(sim)}`);
  // Nothing moves while the gate is closed.
  const before = JSON.stringify(sim.balls.map((b) => [b.x, b.y, b.z]));
  let evs = 0;
  for (let i = 0; i < 240; i++) evs += sim.step().length;
  const moved = Math.max(...sim.balls.map((b, i) => Math.abs(b.y - JSON.parse(before)[i][1])));
  check(moved < 0.002 && evs === 0, `with the gate closed the balls stay put (moved ${(moved * 1000).toFixed(2)} mm, ${evs} events)`);
  check(sim.tick === 240, 'tick counts steps');
}

// ---- 2. the gate ----------------------------------------------------------------------
{
  const sim = createSim(tune);
  sim.openGate();
  const trays = new Set();
  let restAt = 0;
  let bad = '';
  for (let n = 1; n <= 4 / DT; n++) {
    for (const e of sim.step()) if (e.type === 'tray') trays.add(e.id);
    bad = bad || badness(sim);
    if (!restAt && trays.size === 4 && sim.balls.every(inTrayAtRest)) restAt = n * DT;
  }
  check(restAt > 0, `opening the gate brings all four balls to rest in the tray within 4 s (${restAt ? restAt.toFixed(2) + ' s' : 'never'})`);
  check(sim.grabbable().length === 4, 'and all four can be grabbed');
  check(bad === '', `none overlapping or in a wall on the way ${bad}`);
  let minD = 9;
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) minD = Math.min(minD, Math.hypot(sim.balls[i].x - sim.balls[j].x, sim.balls[i].y - sim.balls[j].y, sim.balls[i].z - sim.balls[j].z));
  check(minD > 2 * R - 0.002, `the resting balls do not overlap (closest centres ${(minD * 100).toFixed(2)} cm, a ball is ${(2 * R * 100).toFixed(1)})`);
  check(sim.balls.every((b) => b.y > 0 && b.y < geo.trayLen + R), 'they rest behind the front rail');
  // grab / drop / grabbable
  const id = sim.grabbable()[0];
  check(sim.grab(id) === true && sim.balls[id].st === ST.HELD, 'grab takes a resting ball into the hand');
  check(sim.grab(id) === false, 'a held ball cannot be grabbed again');
  check(!sim.grabbable().includes(id), 'grabbable leaves out the held ball');
  const other = sim.balls.find((b) => b.id !== id);
  check(sim.drop(id, other.x, other.y) === true && sim.balls[id].st === ST.FREE, 'drop sets a held ball back down');
  check(badness(sim) === '', 'dropped onto another ball, it is nudged clear of it');
  check(sim.shoot(id, shotAt(tune, 0, 0.15, 1)) === false, 'shoot refuses a ball that is not held');
  // reset
  sim.grab(id);
  sim.shoot(id, shotAt(tune, 0, 0.15, 1));
  for (let i = 0; i < 30; i++) sim.step();
  const t = sim.tick;
  sim.reset();
  check(sim.tick === t && !sim.gateOpen && sim.balls.every((b) => b.st === ST.GATE && b.shot === 0) && badness(sim) === '', 'reset puts every ball back behind a closed gate and keeps the tick');
  const fresh = createSim(tune);
  const same = JSON.stringify(sim.balls.map((b) => [b.x, b.y, b.z])) === JSON.stringify(fresh.balls.map((b) => [b.x, b.y, b.z]));
  check(same, 'a reset machine is the same as a fresh one');
}

// ---- 3. single shots --------------------------------------------------------------------
{
  check(!!launchFn, `the shots are built with throw.js's launch (${launchFn ? 'found' : 'missing: the contract formula is used'})`);
  for (const [x, y] of [
    [0, 0.15],
    [0, 0.3],
    [0.15, 0.2],
    [-0.2, 0.12],
  ]) {
    const r = follow(readySim(tune), shotAt(tune, x, y, 1));
    check(r.result === 'score' && r.swish, `a perfect shot from (${x}, ${y}) swishes (${r.result}${r.swish ? ', swish' : ''}, ${r.rim} rim, ${r.board} board, net ${r.net})`);
  }
  {
    // A little long: the first long power that scores again after the back-rim misses is a bank.
    let found = null;
    for (let p = 1.03; p <= 1.2 && !found; p += 0.01) {
      const r = follow(readySim(tune), shotAt(tune, 0, 0.15, p));
      if (r.result === 'score' && r.bank) found = { p, r };
    }
    check(!!found && found.r.board > 0, `a shot a little long banks in off the board (power ${found ? found.p.toFixed(2) : '-'}${found ? ', first hit ' + found.r.firstHit : ''})`);
  }
  {
    const outs = [];
    let rims = 0;
    for (let p = 0.92; p <= 0.975; p += 0.005) {
      const r = follow(readySim(tune), shotAt(tune, 0, 0.15, p));
      if (r.firstHit === 'rim') {
        rims++;
        outs.push(r.result === 'score' ? 'in' : r.result === 'miss' ? 'out' : '?');
      }
    }
    check(rims >= 3 && outs.every((o) => o !== '?'), `shots onto the front rim hit it first and are decided (${outs.join(' ')})`);
    check(outs.includes('in') && outs.includes('out'), 'some front-rim shots rattle in and some rattle out');
  }
  {
    const r = follow(readySim(tune), shotAt(tune, 0, 0.15, 0.7));
    check(r.result === 'miss' && r.firstHit === 'ramp' && r.rim === 0, `too soft falls short onto the ramp, a miss (${r.result}, first hit ${r.firstHit})`);
  }
  {
    const r = follow(readySim(tune), shotAt(tune, 0, 0.15, 1.6));
    check(r.result === 'miss' && (r.board > 0 || r.roof > 0) && (r.firstHit === 'board' || r.firstHit === 'roof' || r.firstHit === 'wall'), `too hard hits the board high or the roof and comes back, a miss (${r.result}, first hit ${r.firstHit})`);
    check(r.trayS > 0 && r.trayS < 6, `and is back at rest in the tray (${r.trayS.toFixed(2)} s)`);
  }
  {
    // Hammered at the roof from anywhere: the roof's net drops it short, it hardly ever falls in.
    let n = 0;
    let made = 0;
    for (const [x, y] of [[0, 0.1], [0, 0.2], [0, 0.3], [0.2, 0.2], [-0.2, 0.25]]) {
      for (let p = 1.35; p <= 1.9; p += 0.05) {
        for (const d of [-3, 0, 3]) {
          const r = follow(readySim(tune), shotAt(tune, x, y, p, d), 4);
          n++;
          if (r.result === 'score') made++;
        }
      }
    }
    check(made / n < 0.15, `hammering the ball at the roof seldom goes in (${made} of ${n})`);
  }
  {
    // Pushed up through the hoop from below: it rises through the ring and falls back through it.
    const sim = readySim(tune);
    const r = follow(sim, { x: 0, y: geo.rimY, z: 0.4, vx: 0, vy: 0, vz: 2.2, wx: 0, wy: 0, wz: 0 });
    check(r.net > 0 && r.result === 'miss', `a ball pushed up through the hoop from below does not score (${r.result}, ${r.net} pass down through the ring)`);
  }
  {
    const sim = readySim(tune);
    const r = follow(sim, { x: 0, y: 0.15, z: geo.handZ, vx: 0.3, vy: -3, vz: 1.5, wx: 0, wy: 0, wz: 0 });
    check(r.lost === 1 && r.result === 'miss' && r.back === 1, `a wild shot out of the front is lost, a miss, and comes back (${r.lost} lost, ${r.back} back)`);
    check(r.trayS > tune.lostBallS && r.trayS < tune.lostBallS + 4, `and rolls down to the tray (${r.trayS.toFixed(2)} s after the shot)`);
  }
  {
    // Every normal miss is back at rest in the tray within 6 s.
    let worst = 0;
    let never = 0;
    let n = 0;
    for (const p of [0.6, 0.8, 0.9, 0.95, 1.1, 1.3, 1.5, 1.8]) {
      for (const d of [-15, -6, 0, 6, 15]) {
        const r = follow(readySim(tune), shotAt(tune, 0.05, 0.2, p, d), 12);
        if (r.result !== 'miss' || r.lost) continue;
        n++;
        if (!r.trayS) never++;
        else worst = Math.max(worst, r.trayS);
      }
    }
    check(never === 0 && worst < 6, `every missed shot comes back to rest in the tray within 6 s (${n} misses, slowest ${worst.toFixed(2)} s)`);
  }
}

// ---- 4. rapid fire: determinism, state round trip, robustness ------------------------
/**
 * Drive sims with a person firing as fast as balls come back. `sims[0]` decides; every call goes
 * to all sims at the same tick. Returns the stats.
 */
function rapidFire(sims, seed, shots, opts = {}) {
  const rnd = lcg(seed);
  const a = sims[0];
  let held = -1;
  let holdT = 0;
  let fired = 0;
  const live = new Map(); // id -> shotTick
  const st = { shots: 0, decided: 0, twice: 0, unknown: 0, scores: 0, swish: 0, bank: 0, lost: 0, back: 0, bad: '', mismatch: '', steps: 0, ms: 0, drops: 0 };
  const all = (f) => {
    const rs = sims.map(f);
    return rs[0];
  };
  const maxSteps = shots * 120 + 120 * 30;
  let quietFor = 0;
  for (let n = 0; n < maxSteps; n++) {
    if (fired < shots) {
      if (held < 0) {
        const g = a.grabbable();
        if (g.length) {
          const id = g[Math.floor(rnd() * g.length)];
          if (all((s) => s.grab(id))) {
            held = id;
            holdT = Math.floor(rnd() * 24);
          }
        }
      } else if (holdT-- <= 0) {
        const k = rnd();
        if (k < 0.04) {
          const x = (rnd() - 0.5) * 0.6;
          const y = rnd() * 0.3;
          all((s) => s.drop(held, x, y));
          st.drops++;
        } else {
          let shot;
          if (k < 0.14) {
            // Wild: anywhere, any way, up to the fastest flick.
            shot = { x: (rnd() - 0.5) * 0.6, y: 0.09 + rnd() * 0.21, z: geo.handZ, vx: (rnd() - 0.5) * 8, vy: (rnd() - 0.3) * 9, vz: rnd() * 8, wx: (rnd() - 0.5) * 40, wy: (rnd() - 0.5) * 40, wz: (rnd() - 0.5) * 40 };
          } else {
            const x = (rnd() - 0.5) * 0.5;
            const y = 0.09 + rnd() * 0.21;
            const power = 0.4 + rnd() * 1.5;
            const aim = (rnd() - 0.5) * 1.2;
            shot = launch({ x, y, power, aim }, geo, tune);
          }
          const t = a.tick;
          if (all((s) => s.shoot(held, shot))) {
            if (live.has(held)) st.unknown++;
            live.set(held, t);
            st.shots++;
            fired++;
          }
        }
        held = -1;
      }
    }
    const t0 = performance.now();
    const evs = a.step();
    st.ms += performance.now() - t0;
    st.steps++;
    for (let i = 1; i < sims.length; i++) sims[i].step();
    for (const e of evs) {
      if (e.type === 'score' || e.type === 'miss') {
        if (live.get(e.id) === e.shotTick) {
          live.delete(e.id);
          st.decided++;
        } else st.twice++;
        if (e.type === 'score') {
          st.scores++;
          if (e.swish) st.swish++;
          if (e.bank) st.bank++;
        }
      } else if (e.type === 'lost') st.lost++;
      else if (e.type === 'back') st.back++;
    }
    if (!st.bad) {
      const b = badness(a);
      if (b) st.bad = `tick ${a.tick}: ${b}`;
    }
    if (opts.onStep) opts.onStep(n, sims);
    if (sims.length > 1 && (n % 30 === 0) && !st.mismatch) {
      const j0 = JSON.stringify(a.getState());
      for (let i = 1; i < sims.length; i++) if (JSON.stringify(sims[i].getState()) !== j0) st.mismatch = `sim ${i} differs at step ${n}`;
    }
    if (fired >= shots && held < 0) {
      if (a.balls.every(inTrayAtRest) && live.size === 0) {
        if (++quietFor > 60) break;
      } else quietFor = 0;
    }
  }
  st.live = live.size;
  st.allHome = a.balls.every(inTrayAtRest) && a.grabbable().length === a.balls.length;
  st.endTick = a.tick;
  return st;
}

{
  // Determinism: two sims fed the same calls at the same ticks; a third picked up mid-flight.
  const A = readySim(tune);
  const B = readySim(tune);
  const sims = [A, B];
  let picked = -1;
  const st = rapidFire(sims, 12345, 150, {
    onStep(n, ss) {
      if (picked < 0 && n >= 600 && ss[0].balls.some((b) => b.st === ST.FREE && b.z > 0.5)) {
        const C = createSim(tune);
        C.setState(JSON.parse(JSON.stringify(ss[0].getState())));
        ss.push(C);
        picked = n;
      }
    },
  });
  check(!st.mismatch && sims.length === 3, `determinism: two machines fed the same grabs and shots stay bit-identical every 30 steps, four balls in rapid fire (${st.shots} shots, ${st.steps} steps) ${st.mismatch}`);
  check(picked > 0 && !st.mismatch, `setState(getState()) with a ball in the air carries on identically (taken at step ${picked})`);
  check(JSON.stringify(A.getState()) === JSON.stringify(B.getState()) && JSON.stringify(A.getState()) === JSON.stringify(sims[2].getState()), 'and all three are identical at the end');
  // Different tuning, different future (the test of the test).
  const D = readySim(sanitizeTuning({ ...tune, rimBounce: 0.6 }));
  const E = readySim(tune);
  const st2 = rapidFire([E, D], 999, 20);
  check(!!st2.mismatch, 'two machines with different tuning drift apart (the comparison works)');
}

{
  const sim = readySim(tune);
  const st = rapidFire([sim], 2026, 2000);
  check(st.shots === 2000, `2,000 random shots fired in rapid fire (${st.drops} set-downs between, ${(st.steps * DT).toFixed(0)} s of play)`);
  check(st.bad === '', `no ball ever outside the machine, inside a wall, sunk in the ramp or through the rim ${st.bad}`);
  check(st.decided === st.shots && st.twice === 0 && st.unknown === 0 && st.live === 0, `every shot decided exactly once (${st.decided} of ${st.shots}: ${st.scores} scores, ${st.swish} swishes, ${st.bank} banks; ${st.twice} extra, ${st.live} undecided)`);
  check(st.lost === st.back, `every lost ball came back (${st.lost} lost, ${st.back} back)`);
  check(st.allHome, 'afterwards all four balls are at rest in the tray, grabbable');
  const per = st.ms / st.steps;
  check(per < 0.3, `timing: one step with four balls costs ${per.toFixed(4)} ms on average (under 0.3)`);
}

{
  // A ball balanced on the rim, the bracket or the rail is nudged off and comes home.
  const spots = [
    ['the front rim', 0, geo.rimY - geo.rimR, geo.rimZ + geo.rimTube + R],
    ['the bracket', 0, (geo.rimY + geo.rimR + geo.backY) / 2 - 0.01, geo.rimZ + geo.rimTube + R],
    ['between rim and board', 0, geo.backY - R, geo.rimZ + 0.09],
    ['the side rim', geo.rimR, geo.rimY, geo.rimZ + geo.rimTube + R],
    ['the front rail', 0, -0.02, geo.railZ + R],
  ];
  for (const [name, x, y, z] of spots) {
    const sim = readySim(tune);
    const r = follow(sim, { x, y, z, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0 }, 15);
    check(r.result !== null && r.trayS > 0 && r.trayS < 8 && badness(sim) === '', `a ball set at rest on ${name} does not stay there (${r.result}, home in ${r.trayS.toFixed(2)} s)`);
  }
}

// ---- 5. the make window ---------------------------------------------------------------------
const HANDS = [
  [0, 0.1],
  [0, 0.2],
  [0, 0.3],
  [0.15, 0.2],
  [-0.2, 0.15],
];
/** The contiguous run of makes around the perfect shot, in power and in degrees of aim. */
function windowAt(tn, x, y) {
  const base = readySim(tn);
  const S0 = base.getState();
  const sim = createSim(tn);
  const res = (p, d) => {
    sim.setState(S0);
    return follow(sim, shotAt(tn, x, y, p, d), 4).result === 'score';
  };
  const pStep = 0.005;
  let lo = 0;
  let hi = 0;
  if (res(1, 0)) {
    while (lo < 40 && res(1 - (lo + 1) * pStep, 0)) lo++;
    while (hi < 40 && res(1 + (hi + 1) * pStep, 0)) hi++;
  }
  let al = 0;
  let ah = 0;
  const dStep = 0.5;
  if (res(1, 0)) {
    while (al < 60 && res(1, -(al + 1) * dStep)) al++;
    while (ah < 60 && res(1, (ah + 1) * dStep)) ah++;
  }
  // The share of a +-8% by +-6 degree box that scores (banks and rattles included).
  let made = 0;
  let all = 0;
  for (let p = 0.92; p <= 1.0801; p += 0.01) {
    for (let d = -6; d <= 6.01; d += 1) {
      all++;
      if (res(p, d)) made++;
    }
  }
  return { lo: -lo * pStep * 100, hi: hi * pStep * 100, al: -al * dStep, ah: ah * dStep, box: made / all, dist: Math.hypot(x, geo.rimY - y) };
}
function printWindow(tn, label) {
  console.log(`\nmake window, ${label} (loft ${tn.loftDeg} deg, gravity ${tn.gravity}, rim ${tn.rimBounce}, board ${tn.boardBounce}, backspin ${tn.spinBack}):`);
  console.log('  hand (x, y)   to rim   speed window (contiguous)   aim window (ball degrees)   makes in +-8% x +-6 deg');
  const out = [];
  for (const [x, y] of HANDS) {
    const w = windowAt(tn, x, y);
    out.push(w);
    console.log(
      `  (${x.toFixed(2)}, ${y.toFixed(2)})  ${w.dist.toFixed(2)} m   ${w.lo.toFixed(1)}% .. +${w.hi.toFixed(1)}%`.padEnd(54) +
        `${w.al.toFixed(1)} .. +${w.ah.toFixed(1)}`.padEnd(28) +
        `${(w.box * 100).toFixed(0)}%`,
    );
  }
  return out;
}
{
  const ws = printWindow(tune, 'the tuning under test');
  const minSpeed = Math.min(...ws.map((w) => Math.min(-w.lo, w.hi)));
  const maxSpeed = Math.max(...ws.map((w) => Math.max(-w.lo, w.hi)));
  check(minSpeed >= 2 && maxSpeed <= 8, `the speed window round the perfect shot is a few percent either way (${minSpeed.toFixed(1)}% to ${maxSpeed.toFixed(1)}%; the lead wants about 4)`);
  check(ws.every((w) => w.box > 0.1 && w.box < 0.95), 'a sloppy shot is neither always in nor never in');
  printWindow(sanitizeTuning(TUNING), "tuning.js's shipped defaults");
  if (SWEEP) for (const loft of [72, 74, 76, 78, 80]) printWindow(sanitizeTuning({ ...tune, loftDeg: loft }), `loft ${loft}`);
}

console.log(`\n${checks - failures} of ${checks} checks passed${failures ? `, ${failures} FAILED` : ''}`);
process.exit(failures ? 1 : 0);
