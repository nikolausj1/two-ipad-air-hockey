// Headless test for the 3D paper strip (tickets/paper/strip3d.js): print counts, tear, hand-off, collect,
// clear, reduced motion, the camera fit, and the booth's `kind: 'paper'`.
// Run: node tools/recroom-paper-strip-test.mjs   (exit 1 on a failure)
import { createPaperStrip, fitPlacement, projector } from '../public/recroom/tickets/paper/strip3d.js';
import { createBooth } from '../public/recroom/tickets/booth.js';
import { createWallet } from '../public/recroom/tickets/wallet.js';

let failures = 0;
function check(cond, msg) {
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}
const LAYOUT = { vw: 768, vh: 1024, dpr: 1, slot: { x: 384, y: 205, w: 130 }, floorPx: 757, floor: 'carpet' };
const run = (strip, sec) => { for (let i = 0; i < Math.round(sec * 60); i++) strip._tick(1 / 60); };
const mkCalls = () => {
  const c = { tickets: 0, tears: [], folds: 0, folded: [], printed: 0, order: [] };
  return {
    c,
    o: {
      lines: ['a line'],
      onTicket: () => { c.tickets++; },
      onTear: (n) => { c.tears.push(n); c.order.push('tear'); },
      onFold: () => { c.folds++; c.order.push('fold'); },
      onPrinted: () => { c.printed++; c.order.push('printed'); },
      onFolded: (e) => { c.folded.push(e); c.order.push('folded'); },
    },
  };
};
const memory = () => { const m = {}; return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: (k) => { delete m[k]; } }; };

// ---- the camera fit -----------------------------------------------------------------------
{
  const fit = fitPlacement({ vw: 768, vh: 1024, slot: { x: 384, y: 205, w: 130 }, floorPx: 757, elevationDeg: 20 });
  const pr = projector(fit.cam, 768, 1024);
  const s = pr([0, 0, 0]);
  check(Math.abs(s[0] - 384) < 0.5 && Math.abs(s[1] - 205) < 0.5, 'the slot centre lands on its screen px (' + s[0].toFixed(1) + ', ' + s[1].toFixed(1) + ')');
  const w = pr([0.0125, 0, 0])[0] - pr([-0.0125, 0, 0])[0];
  check(Math.abs(w - 0.9 * 130) < 1, 'a ticket at the slot is 0.9 of the slot wide (' + w.toFixed(1) + ' px)');
  const f = pr([0, fit.floorY, 0])[1];
  check(Math.abs(f - 757) < 1, 'the face/floor line lands on floorPx (' + f.toFixed(1) + '), sim floorY ' + fit.floorY.toFixed(3));
  const edge = fitPlacement({ vw: 1024, vh: 768, slot: { x: 512, y: 150, w: 120 }, floorPx: 768, elevationDeg: 4 });
  const pe = projector(edge.cam, 1024, 768)([0, edge.floorY, 0])[1];
  check(Math.abs(pe - 768) < 1, 'floor at the bottom edge: the line is at vh (' + pe.toFixed(1) + ')');
}

// ---- print: counts, one onTicket per ticket, onPrinted once, in order ----------------------------
for (const n of [1, 9, 29]) {
  const st = createPaperStrip({ seed: 3 });
  st.layout(LAYOUT);
  const { c, o } = mkCalls();
  st.print(n, o);
  check(st.count === n && !st.printed && !st.torn && !st.folded, n + ': count is ' + n + ' and nothing is printed yet');
  run(st, 6);
  check(c.tickets === n, n + ': onTicket fired once per ticket (' + c.tickets + ')');
  check(st.printed && c.printed === 1, n + ': printed, onPrinted once');
  check(st.label.textContent === (n === 1 ? '1 ticket' : n + ' tickets'), n + ': the label reads ' + st.label.textContent);
  check(st.receipt.textContent === 'a line', n + ': the receipt has the lines');
  st.dispose();
}

// ---- the print takes about the existing budget -----------------------------------------------------
{
  const st = createPaperStrip({ seed: 3 });
  st.layout(LAYOUT);
  const { c, o } = mkCalls();
  st.print(29, o);
  let t = 0;
  let outAt = 0;
  while (t < 8 && c.printed === 0) { st._tick(1 / 60); t += 1 / 60; if (c.tickets === 29 && !outAt) outAt = t; }
  check(outAt > 1.0 && outAt < 3.4, '29 tickets are all out at ' + outAt.toFixed(2) + ' s (the DOM strip: about 2.5 s)');
  st.dispose();
}

// ---- tear by tap (tearNow through the keyboard path is the same) hands off once -----------------------
{
  const st = createPaperStrip({ seed: 5 });
  st.layout(LAYOUT);
  const { c, o } = mkCalls();
  st.print(12, o);
  run(st, 4);
  check(st.printed, 'tear: printed first');
  check(st.sim.tears === 0 && !st.torn, 'tear: not torn yet');
  const ok = st.sim.tearAtSlot();
  run(st, 0.1);
  check(ok && st.torn && c.tears.length === 1 && c.tears[0] === 12, 'tear: onTear(12) fired once');
  run(st, 4);
  check(st.folded && c.folds === 1 && c.folded.length === 1, 'tear: onFold once, then onFolded once');
  check(c.order.join() === 'printed,tear,fold,folded', 'tear: order is printed, tear, fold, folded (' + c.order.join() + ')');
  check(c.folded[0].count === 12, 'tear: onFolded carries the count');
  check(c.folded[0].rect === null && c.folded[0].clone === null, 'tear: headless (no GL) hands off rect null, which the stack handles');
  check(st.sim.particles === 0, 'tear: the paper is gone from the sim after the hand-off');
  run(st, 3);
  check(c.folded.length === 1 && c.tears.length === 1, 'tear: nothing fires twice afterwards');
  st.dispose();
}

// ---- a hard tug inside the sim tears it too (onTear through the tick) --------------------------------------
{
  const st = createPaperStrip({ seed: 1 });
  st.layout(LAYOUT);
  const { c, o } = mkCalls();
  st.print(10, o);
  run(st, 2.6);
  // grab the hanging strip (as the sim test does) and yank it
  const sim = st.sim;
  let pid = -1;
  for (let i = 0; i < sim.particles; i++) if (sim.row[i] === 32 && i % 3 === 1) pid = i;
  const p = [sim.x[pid * 3], sim.x[pid * 3 + 1], sim.x[pid * 3 + 2]];
  sim.params.autoTear = true;
  sim.grab([p[0], p[1] + 0.1, p[2] + 0.3], [0, -0.3, -0.95]);
  for (let k = 0; k < 12; k++) { const f = k / 12; sim.drag([p[0], p[1] - 0.05 * f, p[2] + 0.3 * f]); st._tick(1 / 60); }
  check(c.tears.length >= 1 || st.sim.tears >= 1, 'tug: the yank tore the strip');
  sim.release();
  run(st, 8);
  check(c.tears.length === 1 && c.folded.length === 1, 'tug: onTear and onFolded once each (' + c.tears.length + ', ' + c.folded.length + ')');
  st.dispose();
}

// ---- collect: while printing and when printed ------------------------------------------------------------
{
  const st = createPaperStrip({ seed: 2 });
  st.layout(LAYOUT);
  const { c, o } = mkCalls();
  check(st.collect() === false, 'collect with nothing printed does nothing');
  st.print(20, o);
  run(st, 0.8);
  check(st.collect() === true, 'collect mid-print is accepted');
  run(st, 10);
  check(st.torn && st.folded && c.tears.length === 1 && c.folded.length === 1 && c.folded[0].count === 20, 'collect mid-print: torn, folded, count 20, once each');
  check(c.tickets === 20, 'collect mid-print: every ticket was still announced (' + c.tickets + ')');
  check(st.collect() === false, 'collect after the hand-off does nothing');
  st.dispose();
}
{
  const st = createPaperStrip({ seed: 2 });
  st.layout(LAYOUT);
  const { c, o } = mkCalls();
  st.print(9, o);
  run(st, 4);
  st.collect();
  run(st, 8);
  check(st.folded && c.folded.length === 1, 'collect when printed: handed off once');
  st.dispose();
}

// ---- clear: everything gone at once; nothing fires afterwards ---------------------------------------------------
{
  const st = createPaperStrip({ seed: 2 });
  st.layout(LAYOUT);
  const { c, o } = mkCalls();
  st.print(15, o);
  run(st, 1);
  st.clear();
  check(st.sim.particles === 0 && st.count === 0 && !st.printed && !st.torn && !st.folded, 'clear: no paper, flags reset');
  check(st.label.textContent === '' && st.receipt.textContent === '', 'clear: label and receipt emptied');
  const before = c.tickets;
  run(st, 6);
  check(c.tickets === before && c.folded.length === 0 && c.printed === 0, 'clear: no more callbacks');
  // and it can print again
  st.print(3, o);
  run(st, 5);
  check(st.printed && st.count === 3, 'clear: prints again afterwards');
  // a second print replaces the first
  st.print(4, o);
  check(st.count === 4 && !st.printed, 'a new print replaces the old one');
  st.dispose();
}

// ---- more than the sim holds: counted and heard, not drawn -------------------------------------------------------
{
  const st = createPaperStrip({ seed: 2 });
  st.layout(LAYOUT);
  const { c, o } = mkCalls();
  st.print(130, o);
  run(st, 8);
  check(st.sim.ticketsQueued === 100 && st.count === 130, '130 asked: 100 drawn, count 130');
  st.dispose();
}

// ---- reduced motion: the whole run settles off-screen; a tear hands off at once ----------------------------------------
{
  const st = createPaperStrip({ seed: 4, reducedMotion: true });
  st.layout(LAYOUT);
  const { c, o } = mkCalls();
  st.print(29, o);
  check(st.printed && c.printed === 1, 'reduced motion: printed at once, no animation');
  check(st.sim.awakeCount() === 0 && !st.sim.feeding, 'reduced motion: the pile is already settled');
  check(st.sim.ticketsQueued === 29 && st.sim.ticketsBuilt >= 29, 'reduced motion: all tickets out');
  check(st.label.textContent === '29 tickets', 'reduced motion: label shows the full count');
  st.collect();
  check(st.folded && c.folded.length === 1 && c.folded[0].count === 29, 'reduced motion: collect hands off at once');
  st.dispose();
}

// ---- the layout may change; paper stays where it lies -----------------------------------------------------------------
{
  const st = createPaperStrip({ seed: 6 });
  st.layout(LAYOUT);
  const { c, o } = mkCalls();
  st.print(20, o);
  run(st, 8);
  let minY = Infinity;
  for (let i = 0; i < st.sim.particles; i++) if (!st.sim.kin[i]) minY = Math.min(minY, st.sim.x[i * 3 + 1]);
  const floor1 = st._placement.floorY;
  st.layout({ ...LAYOUT, vw: 1024, vh: 768, slot: { x: 512, y: 150, w: 120 }, floorPx: 768, floor: 'edge' });
  run(st, 2);
  let minY2 = Infinity;
  for (let i = 0; i < st.sim.particles; i++) if (!st.sim.kin[i]) minY2 = Math.min(minY2, st.sim.x[i * 3 + 1]);
  check(Number.isFinite(minY2) && minY2 >= st._placement.floorY - 0.0005, 'layout change: paper rests on the new floor (floorY ' + floor1.toFixed(3) + ' -> ' + st._placement.floorY.toFixed(3) + ')');
  st.dispose();
}

// ---- box, flipped, faceShadow (CONTRACT 36.2) ------------------------------------------------------------------
{
  const screen = { vw: 768, vh: 1024, dpr: 1 };
  const box = { x: 100, y: 300, w: 300, h: 724 };
  const st = createPaperStrip({ seed: 3 });
  st.layout({ ...screen, slot: { x: 250, y: 560, w: 96 }, floorPx: 1024, floor: 'edge', box, faceShadow: 0.5 });
  let p = st._placement;
  check(p.box.x === 100 && p.box.y === 300 && p.vw === 300 && p.vh === 724, 'box: the camera is fitted to the box (' + p.vw + 'x' + p.vh + ')');
  let q = projector(p.cam, p.vw, p.vh)([0, 0, 0]);
  check(Math.abs(q[0] + 100 - 250) < 0.6 && Math.abs(q[1] + 300 - 560) < 0.6, 'box: the slot lands on its screen px (' + (q[0] + 100).toFixed(1) + ', ' + (q[1] + 300).toFixed(1) + ')');
  check(p.faceShadow === 0.5 && p.cam.faceShadow === 0.5, 'faceShadow 0.5 is carried to the camera');
  st.dispose();

  const fl = createPaperStrip({ seed: 3 });
  fl.layout({ ...screen, slot: { x: 540, y: 400, w: 96 }, floorPx: 0, floor: 'edge', flipped: true, box: { x: 384, y: 0, w: 384, h: 800 } });
  p = fl._placement;
  q = projector(p.cam, p.vw, p.vh)([0, 0, 0]);
  check(Math.abs(q[0] + 384 - 540) < 0.6 && Math.abs(q[1] - 400) < 0.6, 'flipped: the slot lands on its screen px (' + (q[0] + 384).toFixed(1) + ', ' + q[1].toFixed(1) + ')');
  const w = Math.abs(projector(p.cam, p.vw, p.vh)([0.0125, 0, 0])[0] - projector(p.cam, p.vw, p.vh)([-0.0125, 0, 0])[0]);
  check(Math.abs(w - 0.9 * 96) < 1, 'flipped: a ticket at the slot is 0.9 of the slot wide (' + w.toFixed(1) + ' px)');
  const below = projector(p.cam, p.vw, p.vh)([0, -0.08, 0.02])[1];
  check(below < 400, 'flipped: paper hangs UP the screen (8 cm below the slot is at y ' + below.toFixed(0) + ' < 400)');
  fl.dispose();

  // two strips at once, one turned: no shared state
  const a = createPaperStrip({ seed: 1 });
  const b = createPaperStrip({ seed: 2 });
  a.layout({ ...screen, slot: { x: 230, y: 560, w: 96 }, floorPx: 1024, floor: 'edge', box: { x: 0, y: 300, w: 384, h: 724 } });
  b.layout({ ...screen, slot: { x: 540, y: 460, w: 96 }, floorPx: 0, floor: 'edge', flipped: true, box: { x: 384, y: 0, w: 384, h: 800 } });
  const ca = mkCalls();
  const cb = mkCalls();
  a.print(9, ca.o);
  b.print(5, cb.o);
  for (let i = 0; i < 60 * 5; i++) { a._tick(1 / 60); b._tick(1 / 60); }
  check(ca.c.tickets === 9 && cb.c.tickets === 5 && a.printed && b.printed, 'two strips: each prints its own count (9 and 5)');
  check(a.sim !== b.sim && a.sim.params.floorY !== b.sim.params.floorY, 'two strips: separate sims with their own floor');
  a.collect();
  for (let i = 0; i < 60 * 8; i++) { a._tick(1 / 60); b._tick(1 / 60); }
  check(ca.c.folded.length === 1 && cb.c.folded.length === 0 && !b.torn && b.sim.particles > 0, 'two strips: A handed off, B untouched');
  b.clear();
  check(b.sim.particles === 0 && ca.c.folded.length === 1, 'two strips: clearing B does not disturb A');
  a.dispose();
  b.dispose();
}

// ---- the booth: kind 'paper', pending, stack count ------------------------------------------------------------------------
{
  const wallet = createWallet({ local: memory(), session: memory() });
  const booth = createBooth({ wallet });
  const s = booth.strip('me', { kind: 'paper' });
  check(typeof s.layout === 'function' && s.el && s.label && s.receipt, "booth.strip(..., { kind: 'paper' }) returns the strip API with layout, el, label, receipt");
  s.layout(LAYOUT);
  const { c, o } = mkCalls();
  s.print(7, o);
  check(wallet.session('me') === 7, 'booth: the wallet is credited at print');
  for (let i = 0; i < 60 * 8; i++) s.inner._tick(1 / 60);
  check(s.printed && !s.torn, 'booth: printed through the wrapper');
  s.collect();
  for (let i = 0; i < 60 * 8; i++) s.inner._tick(1 / 60);
  check(c.folded.length === 1 && c.folded[0].count === 7, 'booth: onFolded passes through once');
  s.dispose();
  booth.dispose();
}

console.log(failures ? '\n' + failures + ' FAILED' : '\nall paper strip checks passed');
process.exit(failures ? 1 : 0);
