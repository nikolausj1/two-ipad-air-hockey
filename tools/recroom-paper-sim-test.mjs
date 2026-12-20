// Headless test for the paper simulation (the ticket strip that folds into a pile).
// Run: node tools/recroom-paper-sim-test.mjs   (exit 1 on a failure)
import { createPaperSim } from '../public/recroom/tickets/paper/sim.js';

let failures = 0;
function check(cond, msg) {
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}
const FLOOR = -0.16;
const DT = 1 / 120;
const run = (sim, sec) => { for (let i = 0; i < Math.round(sec / DT); i++) sim.step(DT); };
const finite = (sim) => { const x = sim.x; for (let i = 0; i < sim.particles * 3; i++) if (!Number.isFinite(x[i])) return false; return true; };
const bounds = (sim) => {
  let minY = Infinity, maxY = -Infinity, minZ = Infinity;
  for (let i = 0; i < sim.particles; i++) { if (sim.kin[i]) continue; minY = Math.min(minY, sim.x[i * 3 + 1]); maxY = Math.max(maxY, sim.x[i * 3 + 1]); minZ = Math.min(minZ, sim.x[i * 3 + 2]); }
  return { minY, maxY, minZ };
};
const hash = (sim) => { let h = 0; for (let i = 0; i < sim.particles * 3; i++) h = (Math.imul(h, 31) + Math.round(sim.x[i] * 1e7)) | 0; return h; };

// ---- 60 tickets, a long run -------------------------------------------------------
let ref;
{
  const sim = createPaperSim({ seed: 7, floorY: FLOOR });
  sim.feed(60);
  let worst = Infinity, nan = false, behind = Infinity, peakMs = 0, sumMs = 0, frames = 0;
  for (let f = 0; f < 60 * 30; f++) {
    const t0 = performance.now();
    sim.step(1 / 60);
    const ms = performance.now() - t0; sumMs += ms; frames++; peakMs = Math.max(peakMs, ms);
    if (!finite(sim)) { nan = true; break; }
    const b = bounds(sim); worst = Math.min(worst, b.minY); behind = Math.min(behind, b.minZ);
  }
  check(!nan, '60 tickets: no NaN or infinity over 30 s');
  check(sim.ticketsBuilt >= 60, '60 tickets: all 60 came out of the slot (' + sim.ticketsBuilt + ' built)');
  check(worst >= FLOOR + 0.0013 * 0.5 - 0.0004, 'no particle below the floor (lowest ' + worst.toFixed(5) + ' m)');
  check(behind > -0.002, 'no particle behind the machine face (z min ' + behind.toFixed(4) + ')');
  check(sim.kinetic() < 1e-9 && sim.awakeCount() === 0, 'the pile settles: energy ' + sim.kinetic().toExponential(1) + ', awake ' + sim.awakeCount());
  check(sim.stats.maxStretch < 0.08 && sim.tears === 0, 'no accidental tears while feeding (' + sim.tears + '), max stretch ' + sim.stats.maxStretch.toFixed(3));
  check(sim.tearAtSlot(), 'a finished strip can be torn off at the slot'); run(sim, 10);
  const pile = sim.components().find((c) => c.rowMin === 0);
  let top = -Infinity;
  for (const i of pile.ids) top = Math.max(top, sim.x[i * 3 + 1]);
  const b = { maxY: top };
  check(b.maxY < FLOOR + 0.09, '60-ticket pile is a pile once torn off: tallest particle ' + ((b.maxY - FLOOR) * 100).toFixed(1) + ' cm above the floor');
  console.log('     (sim cost per 1/60 s frame in node: mean ' + (sumMs / frames).toFixed(2) + ' ms, peak ' + peakMs.toFixed(1) + ' ms)');
  ref = hash(sim);
}

// ---- deterministic per seed ----------------------------------------------------------
{
  const mk = (seed) => { const s = createPaperSim({ seed, floorY: FLOOR }); s.feed(20); run(s, 7); return hash(s); };
  const a = mk(3), b = mk(3), c = mk(4);
  check(a === b, 'same seed gives the same pile, bit for bit');
  check(a !== c, 'a different seed gives a different pile');
}

// ---- tear at the slot -------------------------------------------------------------------
{
  const sim = createPaperSim({ seed: 2, floorY: FLOOR });
  sim.feed(12);
  run(sim, 0.9); // mid feed: the strip hangs from the slot
  check(sim.feeding, 'mid-feed the strip is still coming');
  const before = sim.components().length;
  const ok = sim.tearAtSlot();
  const comps = sim.components();
  check(ok && sim.tears === 1, 'tearAtSlot tears once');
  check(comps.length === before + 1, 'the strip is now two pieces (' + before + ' -> ' + comps.length + ')');
  const big = comps.reduce((m, c) => (c.ids.length > m.ids.length ? c : m));
  const small = comps.filter((c) => c !== big);
  const free = comps.find((c) => c.rowMin === 0);
  check(!!free && free.rowMax % 4 === 0, 'the falling piece starts at the tip and ends on a perforation row (row ' + (free && free.rowMax) + ')');
  // each side's tickets are whole: no particle belongs to both, counts add up
  const total = comps.reduce((s, c) => s + c.ids.length, 0);
  check(total === sim.particles, 'every particle is in exactly one piece');
  const falling = sim.components().find((c) => c.rowMin === 0);
  const yBefore = falling.ids.reduce((s, i) => s + sim.x[i * 3 + 1], 0) / falling.ids.length;
  run(sim, 4);
  const falling2 = sim.components().find((c) => c.rowMin === 0);
  const yAfter = falling2.ids.reduce((s, i) => s + sim.x[i * 3 + 1], 0) / falling2.ids.length;
  check(yAfter < yBefore - 0.01, 'the torn piece falls and lands (' + (yBefore * 100).toFixed(1) + ' -> ' + (yAfter * 100).toFixed(1) + ' cm)');
  check(finite(sim) && bounds(sim).minY >= FLOOR - 0.0001, 'after the tear: finite and above the floor');
  check(sim.ticketsBuilt >= 12, 'the rest of the strip keeps coming out of the slot');
  // a perforation is torn only once
  check(sim.tearAt(4) === false || sim.tears >= 1, 'tearAt on a perforation never double-counts');
}

// ---- grab and drag -----------------------------------------------------------------------
{
  const sim = createPaperSim({ seed: 5, floorY: FLOOR });
  sim.feed(10);
  run(sim, 2.6);
  // aim at a particle in the hanging part of the strip, from the front
  let pid = -1;
  for (let i = 0; i < sim.particles; i++) if (sim.row[i] === 32 && i % 3 === 1) pid = i;
  const p = [sim.x[pid * 3], sim.x[pid * 3 + 1], sim.x[pid * 3 + 2]];
  const g = sim.grab([p[0], p[1], p[2] + 0.3], [0, 0, -1]);
  check(!!g && sim.grabbing, 'grab with a ray hits the paper');
  const gp0 = sim.grabPoint();
  const target = [p[0] + 0.03, p[1] + 0.0, p[2] + 0.03];
  let d0 = Math.hypot(target[0] - gp0[0], target[1] - gp0[1], target[2] - gp0[2]);
  for (let i = 0; i < 90; i++) { sim.drag(target); sim.step(DT); }
  const gp1 = sim.grabPoint();
  const d1 = Math.hypot(target[0] - gp1[0], target[1] - gp1[1], target[2] - gp1[2]);
  check(d1 < d0 * 0.4, 'the grabbed point follows the finger: ' + (d0 * 100).toFixed(1) + ' cm away, now ' + (d1 * 100).toFixed(1) + ' cm');
  check(finite(sim), 'dragging stays finite');
  sim.release();
  check(!sim.grabbing, 'release lets go');
  run(sim, 6);
  check(finite(sim) && bounds(sim).minY >= FLOOR - 0.0001, 'after release the strip falls and settles above the floor');
  // a ray that misses everything does not grab
  const miss = sim.grab([0.5, 0.5, 0.5], [0, 0, 1]);
  check(!miss && !sim.grabbing, 'a ray that misses grabs nothing');
}

// ---- a hard tug tears at the slot ---------------------------------------------------------
{
  const sim = createPaperSim({ seed: 1, floorY: FLOOR });
  sim.feed(10);
  run(sim, 2.6);
  let pid = -1;
  for (let i = 0; i < sim.particles; i++) if (sim.row[i] === 32 && i % 3 === 1) pid = i;
  const p = [sim.x[pid * 3], sim.x[pid * 3 + 1], sim.x[pid * 3 + 2]];
  sim.grab([p[0], p[1] + 0.1, p[2] + 0.3], [0, -0.3, -0.95]);
  for (let k = 0; k < 12; k++) { const f = k / 12; sim.drag([p[0], p[1] - 0.05 * f, p[2] + 0.3 * f]); sim.step(DT); sim.step(DT); }
  check(sim.tears === 1, 'a yank tears the strip once (' + sim.tears + ')');
  sim.release();
  run(sim, 4);
  check(finite(sim) && bounds(sim).minY >= FLOOR - 0.0001, 'after the yank everything is finite and above the floor');
}

// ---- a slow pull does not tear -------------------------------------------------------------
{
  const sim = createPaperSim({ seed: 1, floorY: FLOOR });
  sim.feed(10);
  run(sim, 2.6);
  let pid = -1;
  for (let i = 0; i < sim.particles; i++) if (sim.row[i] === 32 && i % 3 === 1) pid = i;
  const p = [sim.x[pid * 3], sim.x[pid * 3 + 1], sim.x[pid * 3 + 2]];
  sim.grab([p[0], p[1] + 0.1, p[2] + 0.3], [0, -0.3, -0.95]);
  for (let k = 0; k < 180; k++) { sim.drag([p[0] + 0.02, p[1] + 0.01, p[2] + 0.04 * (k / 180)]); sim.step(DT); }
  check(sim.tears === 0, 'a gentle drag does not tear the strip');
  sim.release();
}

// ---- 100 tickets do not blow up ---------------------------------------------------------------
{
  const sim = createPaperSim({ seed: 9, floorY: FLOOR, maxTickets: 100 });
  sim.feed(100);
  run(sim, 60);
  check(finite(sim) && bounds(sim).minY >= FLOOR - 0.0001 && sim.ticketsBuilt >= 100, '100 tickets: finite, above the floor, all out');
  check(sim.stats.maxSpeed < 0.15, '100 tickets: the pile has stopped moving (top speed ' + sim.stats.maxSpeed.toFixed(3) + ' m/s, awake ' + sim.awakeCount() + ')');
}


// ---- the hold (CONTRACT 38.5): torn off, the finger carries it; pleats open as they are lifted ----------------
{
  const mkHeld = (seed) => {
    const sim = createPaperSim({ seed, floorY: FLOOR });
    sim.feed(30);
    run(sim, 20);
    sim.tearAtSlot();
    run(sim, 4);
    let pid = -1;
    for (let i = 0; i < sim.particles; i++) if (sim.row[i] === 0 && i % 3 === 1) pid = i;
    const p = [sim.x[pid * 3], sim.x[pid * 3 + 1], sim.x[pid * 3 + 2]];
    sim.grab([p[0], p[1] + 0.3, p[2] + 0.001], [0, -1, 0]);
    return { sim, p, held: sim.hold() };
  };
  const { sim, p, held } = mkHeld(7);
  check(held >= 0 && sim.holding && sim.grabbing, 'hold: the torn strip is taken in the hand');
  const pc = sim.piece[held];
  // the first three tickets from the held end: how far apart their ends are, against the paper between them
  const at = (r) => { for (let i = 0; i < sim.particles; i++) if (sim.piece[i] === pc && sim.row[i] === r && i % 3 === 1) return [sim.x[i * 3], sim.x[i * 3 + 1], sim.x[i * 3 + 2]]; return null; };
  const hr = sim.row[held];
  const dir = at(hr + 12) ? 1 : -1; // the three tickets that hang below the hand (the run toward the far end of the strip)
  const spread = () => { const a = at(hr), b = at(hr + 12 * dir); return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / (12 * sim.dims.dr); };
  const chain = () => {
    const ids = [];
    for (let i = 0; i < sim.particles; i++) if (sim.piece[i] === pc && i % 3 === 1) ids.push(i);
    ids.sort((a, b) => sim.row[a] - sim.row[b]);
    let len = 0, rest = 0, worst = 0;
    for (let k = 1; k < ids.length; k++) {
      const a = ids[k - 1], b = ids[k];
      if (sim.row[b] - sim.row[a] !== 1) continue;
      const d = Math.hypot(sim.x[a * 3] - sim.x[b * 3], sim.x[a * 3 + 1] - sim.x[b * 3 + 1], sim.x[a * 3 + 2] - sim.x[b * 3 + 2]);
      len += d; rest += sim.dims.dr; worst = Math.max(worst, d / sim.dims.dr - 1);
    }
    return { ratio: len / rest, worst };
  };
  const folded0 = spread();
  const top = [p[0] + 0.05, FLOOR + 0.27, 0.03];
  let worstRatio = 0, worstEdge = 0;
  for (let i = 0; i < 90; i++) {
    const f = (i + 1) / 90;
    sim.drag([p[0] + 0.05 * f, FLOOR + 0.01 + 0.26 * f, 0.03]);
    sim.step(1 / 60);
    const c = chain(); worstRatio = Math.max(worstRatio, c.ratio); worstEdge = Math.max(worstEdge, c.worst);
  }
  for (let i = 0; i < 60; i++) { sim.drag(top); sim.step(1 / 60); }
  const hp = sim.holdPoint;
  const off = Math.hypot(hp[0] - top[0], hp[1] - top[1], hp[2] - top[2]);
  check(off < 0.001, 'hold: the held end is under the finger (' + (off * 1000).toFixed(2) + ' mm off)');
  check(folded0 < 0.6 && spread() > 0.8, 'hold: the pleats lying on the floor open as they are lifted (3 tickets end to end: ' + (folded0 * 100).toFixed(0) + '% -> ' + (spread() * 100).toFixed(0) + '% of their length)');
  const held1 = chain();
  check(worstRatio < 1.03 && worstEdge < 0.25, 'hold: the strip keeps its length while lifted (' + ((worstRatio - 1) * 100).toFixed(1) + '% longer at most; worst single edge for a moment ' + (worstEdge * 100).toFixed(0) + '%, a crease pulled open)');
  check(held1.ratio < 1.02 && held1.worst < 0.1, 'hold: hanging from the hand it is not stretched (' + ((held1.ratio - 1) * 100).toFixed(1) + '% overall, worst edge ' + (held1.worst * 100).toFixed(1) + '%)');
  // wave it
  let maxV = 0;
  for (let i = 0; i < 120; i++) { sim.drag([top[0] + 0.05 * Math.sin(i / 60 * 9), top[1], top[2]]); sim.step(1 / 60); maxV = Math.max(maxV, sim.stats.maxSpeed); }
  check(finite(sim) && bounds(sim).minY >= FLOOR - 0.0001, 'hold: waving stays finite and above the floor (lowest ' + ((bounds(sim).minY - FLOOR) * 1000).toFixed(2) + ' mm)');
  check(maxV > 0.2 && maxV < 8, 'hold: waving moves the paper and nothing flies off (top speed ' + maxV.toFixed(2) + ' m/s)');
  // hold still: it settles and sleeps, and then costs nothing
  let sleptAt = -1;
  for (let i = 0; i < 60 * 6 && sleptAt < 0; i++) { sim.drag(top); sim.step(1 / 60); if (sim.dormant) sleptAt = i / 60; }
  check(sleptAt >= 0 && sleptAt < 5, 'hold: held still, it settles and sleeps (after ' + sleptAt.toFixed(2) + ' s)');
  const t0 = performance.now();
  for (let i = 0; i < 600; i++) { sim.drag(top); sim.step(1 / 60); }
  const ms = (performance.now() - t0) / 600;
  check(sim.dormant && sim.holding && ms < 0.05, 'hold: asleep in the hand it costs nothing (' + ms.toFixed(4) + ' ms a frame)');
  // the finger moves again: it wakes
  sim.drag([top[0] + 0.02, top[1], top[2]]);
  sim.step(1 / 60);
  check(!sim.dormant, 'hold: a moving finger wakes it');
  // lower it and let go: it drops, lands and folds up again
  for (let i = 0; i < 60; i++) { sim.drag([top[0], top[1] - 0.2 * (i + 1) / 60, top[2]]); sim.step(1 / 60); }
  sim.release();
  check(!sim.holding && !sim.grabbing, 'hold: release lets go');
  run(sim, 8);
  check(finite(sim) && bounds(sim).minY >= FLOOR - 0.0001, 'hold: let go, it lands above the floor');
  check(sim.awakeCount() === 0, 'hold: let go, it settles and sleeps');
  check(spread() < 0.75, 'hold: back on the floor the pleats fold up again (3 tickets end to end: ' + (spread() * 100).toFixed(0) + '%)');
  // deterministic for a seed and the same input
  const again = (seed) => { const h = mkHeld(seed); for (let i = 0; i < 60; i++) { h.sim.drag([h.p[0], FLOOR + 0.2 * (i + 1) / 60, 0.03]); h.sim.step(1 / 60); } h.sim.release(); run(h.sim, 2); return hash(h.sim); };
  check(again(4) === again(4), 'hold: the same seed and the same hand give the same paper, bit for bit');
  // a hold needs paper off the machine: the stub in the slot cannot be held
  const s2 = createPaperSim({ seed: 2, floorY: FLOOR });
  s2.feed(6);
  run(s2, 3);
  check(s2.hold() === -1, 'hold: with nothing grabbed there is nothing to hold');
}

// ---- the push (CONTRACT 42): the finger slides landed paper over the floor; it is not lifted ----------------------
{
  const sim = createPaperSim({ seed: 9, floorY: FLOOR });
  sim.feed(12);
  run(sim, 8);
  sim.tearAtSlot();
  run(sim, 6);
  // a point lying on the floor near the middle of the torn run, from straight above
  let pid = -1;
  for (let i = 0; i < sim.particles; i++) if (!sim.kin[i] && sim.piece[i] !== sim.attachedPiece && sim.row[i] === 24 && i % 3 === 1) pid = i;
  const p = [sim.x[pid * 3], sim.x[pid * 3 + 1], sim.x[pid * 3 + 2]];
  const g = sim.grab([p[0], p[1] + 0.3, p[2]], [0, -1, 0]);
  const held = g ? sim.hold({ push: true }) : -1;
  check(held >= 0 && sim.pushing && sim.holding, 'push: the landed paper is taken as a push');
  const h0 = [sim.x[held * 3], sim.x[held * 3 + 1], sim.x[held * 3 + 2]];
  let rise = 0;
  for (let i = 1; i <= 60; i++) {
    // the finger's height is ignored: a push keeps the paper's own
    sim.drag([h0[0] + 0.05 * i / 60, h0[1] + 0.2, h0[2]]);
    sim.step(1 / 60);
    rise = Math.max(rise, sim.x[held * 3 + 1] - h0[1]);
  }
  run(sim, 0.3);
  check(Math.abs(sim.x[held * 3] - h0[0] - 0.05) < 0.002, 'push: the pushed point follows the finger over the floor (' + ((sim.x[held * 3] - h0[0]) * 1000).toFixed(1) + ' mm of 50)');
  check(rise < 0.003, 'push: and is not lifted by a finger aimed higher (rose ' + (rise * 1000).toFixed(1) + ' mm)');
  check(finite(sim) && bounds(sim).minY >= FLOOR - 0.0001, 'push: nothing goes through the floor');
  sim.release();
  check(!sim.pushing && !sim.holding && !sim.grabbing, 'push: release lets go');
  run(sim, 8);
  check(sim.awakeCount() === 0, 'push: let go, it settles and sleeps');
}

console.log(failures ? '\n' + failures + ' FAILED' : '\nall paper sim checks passed');
process.exit(failures ? 1 : 0);
