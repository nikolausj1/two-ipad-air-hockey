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
  check(c.folded[0].rect === undefined && c.folded[0].clone === undefined, 'tear: onFolded carries only { count }: no rect, no clone (the paper lies where it fell)');
  check(st.sim.particles > 0 && st.sim.awakeCount() === 0 && st.sim.dormant, 'tear: the paper lies on in the sim, asleep and dormant after it has landed');
  const lyingY = [];
  for (let i = 0; i < st.sim.particles; i++) if (!st.sim.kin[i]) lyingY.push(st.sim.x[i * 3 + 1]);
  check(Math.min(...lyingY) < st.sim.params.floorY + 0.02, 'tear: it lies on the floor');
  const before = Array.from(st.sim.x.slice(0, st.sim.particles * 3));
  run(st, 3);
  check(Array.from(st.sim.x.slice(0, st.sim.particles * 3)).every((v, i) => v === before[i]), 'tear: lying there nothing moves');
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


// ---- clear() while the paper is still falling: nothing is lost, nothing fires after (CONTRACT 39.2) ---------------------
{
  const wallet = createWallet({ local: memory(), session: memory() });
  const booth = createBooth({ wallet });
  const s = booth.strip('me', { kind: 'paper' });
  s.layout(LAYOUT);
  const { c, o } = mkCalls();
  s.print(9, o);
  for (let i = 0; i < 60 * 8; i++) s.inner._tick(1 / 60);
  s.collect();
  for (let i = 0; i < 12; i++) s.inner._tick(1 / 60); // 0.2 s: torn, still falling
  check(s.torn && !s.folded && c.folded.length === 0, 'clear mid-fall: torn and still falling, not landed yet');
  s.clear();
  for (let i = 0; i < 60 * 4; i++) s.inner._tick(1 / 60);
  check(wallet.session('me') === 9 && c.folded.length === 0 && s.inner.sim.particles === 0, 'clear mid-fall: all 9 tickets are credited, the paper is gone, onFolded never fires');
  // and landing once: print again, let it fall
  const r = mkCalls();
  s.print(9, r.o);
  for (let i = 0; i < 60 * 8; i++) s.inner._tick(1 / 60);
  s.collect();
  for (let i = 0; i < 60 * 6; i++) s.inner._tick(1 / 60);
  check(r.c.folded.length === 1 && r.c.folded[0].count === 9 && wallet.session('me') === 18, 'landing: onFolded once with { count: 9 }, the wallet at 18');
  check(s.inner.sim.particles > 0 && s.inner.sim.dormant, 'landing: the paper still lies there, dormant');
  s.clear();
  check(s.inner.sim.particles === 0, 'clear: it takes the paper away');
  s.dispose();
  booth.dispose();
}

// ---- the hold (CONTRACT 38.5): the finger that rips it keeps it, carries it, lets it go ---------------------------
{
  // A stand-in renderer: no GL, but a pickRay. The test aims each ray from the camera's eye through a point.
  let aim = null;
  const fakeRenderer = () => ({ resize() {}, render() {}, dispose() {}, setFaceShadow() {}, pickRay: () => aim });
  const sizes = [];
  const mkStrip = (seed, extra) => {
    const st = createPaperStrip({ seed, reducedMotion: false, renderer: (cv, sim, o) => { const r = fakeRenderer(); r.resize = (w, h) => sizes.push([w, h]); return r; } });
    st.layout({ ...LAYOUT, ...(extra || {}) });
    return st;
  };
  const eye = (st) => st._placement.cam.eye;
  const rayTo = (st, p) => { const e = eye(st); const d = [p[0] - e[0], p[1] - e[1], p[2] - e[2]]; const l = Math.hypot(...d); return { o: e.slice(), d: d.map((v) => v / l) }; };
  const ev = (type, x, y, id = 1) => ({ type, pointerId: id, pointerType: 'touch', button: 0, buttons: 1, clientX: x, clientY: y, preventDefault() {}, stopImmediatePropagation() {} });
  const hanging = (st) => { const sim = st.sim; let best = -1, by = -1e9; for (let i = 0; i < sim.particles; i++) { if (sim.kin[i] || i % 3 !== 1) continue; const y = sim.x[i * 3 + 1]; if (y < -0.03 && y > by) { by = y; best = i; } } return [sim.x[best * 3], sim.x[best * 3 + 1], sim.x[best * 3 + 2]]; };
  // press on the hanging strip and pull it 64 px: it rips and stays in the hand
  const press = (st) => {
    const p = hanging(st);
    aim = rayTo(st, p);
    st._pointer.down(ev('pointerdown', 300, 300));
    return p;
  };
  const pull = (st, p, to, px = 64) => { aim = rayTo(st, to || [p[0], p[1] - 0.03, p[2]]); st._pointer.move(ev('pointermove', 300, 300 + px)); };

  const st = mkStrip(11, { box: { x: 200, y: 150, w: 360, h: 870 } });
  const { c, o } = mkCalls();
  let rustles = 0;
  st.print(29, { ...o, onRustle: (k) => { if (k > 0 && k <= 1) rustles++; } });
  run(st, 6);
  const w0 = sizes.length;
  const p0 = press(st);
  check(st.sim.grabbing && !st.torn, 'hold: a press on the hanging paper grabs it');
  check(sizes.length > w0 && sizes[sizes.length - 1][0] === LAYOUT.vw && sizes[sizes.length - 1][1] === LAYOUT.vh, 'hold: the canvas widens from its box to the whole screen while the paper is in the hand');
  pull(st, p0);
  check(st.torn && c.tears.length === 1 && st.holding, 'hold: pulled 64 px it rips (onTear once) and stays in the hand');
  // carry it up and across, above the slot: the end follows the finger
  const goal = [0.06, 0.05, 0.03];
  for (let i = 1; i <= 60; i++) {
    const f = i / 60;
    aim = rayTo(st, [p0[0] + (goal[0] - p0[0]) * f, p0[1] + (goal[1] - p0[1]) * f, goal[2]]);
    st._pointer.move(ev('pointermove', 300 + i, 300 - i * 4));
    st._tick(1 / 60);
  }
  run(st, 1);
  const hp = st.sim.holdPoint;
  // the plane through the grabbed point facing the camera: the finger's point is where the aimed ray meets it
  const e = eye(st);
  const cam = st._placement.cam;
  const fwd = (() => { const d = [cam.target[0] - cam.eye[0], cam.target[1] - cam.eye[1], cam.target[2] - cam.eye[2]]; const l = Math.hypot(...d); return d.map((v) => v / l); })();
  const onRay = (() => { const r = aim; const v = [hp[0] - r.o[0], hp[1] - r.o[1], hp[2] - r.o[2]]; const t = v[0] * r.d[0] + v[1] * r.d[1] + v[2] * r.d[2]; const q = [r.o[0] + r.d[0] * t, r.o[1] + r.d[1] * t, r.o[2] + r.d[2] * t]; return Math.hypot(hp[0] - q[0], hp[1] - q[1], hp[2] - q[2]); })();
  check(onRay < 0.001 && hp[1] > 0.02, 'hold: the torn end is under the finger, up above the slot (' + (onRay * 1000).toFixed(2) + ' mm off the finger\'s ray, ' + (hp[1] * 100).toFixed(1) + ' cm above the slot)');
  check(rustles > 0, 'hold: carrying it rustles (onRustle ' + rustles + ' times, strength 0..1)');
  run(st, 6);
  check(c.folds === 0 && c.folded.length === 0 && st.holding, 'hold: while in the hand nothing folds or flies, however long');
  check(st.sim.dormant, 'hold: held still, the paper settles and sleeps in the hand');
  // the finger cannot take it through the floor or behind the face
  aim = rayTo(st, [0, st.sim.params.floorY - 0.2, 0.03]);
  st._pointer.move(ev('pointermove', 300, 900));
  run(st, 1);
  check(st.sim.holdPoint[1] >= st.sim.params.floorY + 0.005, 'hold: pushed down through the floor, the held end stops above it');
  aim = rayTo(st, [0.0, 0.0, -0.5]);
  st._pointer.move(ev('pointermove', 300, 400));
  run(st, 0.5);
  check(st.sim.holdPoint[2] >= st.sim.params.faceZ + 0.003, 'hold: it cannot be pushed into the machine');
  // let go: it falls, folds and goes to the pile, once
  st._pointer.up(ev('pointerup', 300, 400));
  check(!st.holding && !st.sim.grabbing, 'hold: the finger lifted lets go');
  run(st, 5);
  check(st.folded && c.folds === 1 && c.folded.length === 1 && c.folded[0].count === 29, 'hold: let go, it folds and hands off once (onFold, onFolded with the count)');
  check(c.order.join() === 'printed,tear,fold,folded', 'hold: the booth sees printed, tear, fold, folded (' + c.order.join() + ')');
  const last = sizes[sizes.length - 1];
  check(last[0] < LAYOUT.vw || last[1] < LAYOUT.vh, 'hold: landed and asleep, the canvas is no longer the whole screen (' + last.join(' x ') + ')');
  check(last[0] >= 360 && last[1] >= 870 && st.sim.dormant && st.folded, 'hold: and it still holds the whole box; the paper lies, dormant');
  st.dispose();
}
{
  // a quick yank: down, pulled, up in the same instant
  let aim = null;
  const st = createPaperStrip({ seed: 12, renderer: () => ({ resize() {}, render() {}, dispose() {}, pickRay: () => aim }) });
  st.layout(LAYOUT);
  const { c, o } = mkCalls();
  st.print(12, o);
  run(st, 5);
  const sim = st.sim;
  let best = -1, by = -1e9;
  for (let i = 0; i < sim.particles; i++) { if (sim.kin[i] || i % 3 !== 1) continue; const y = sim.x[i * 3 + 1]; if (y < -0.03 && y > by) { by = y; best = i; } }
  const p = [sim.x[best * 3], sim.x[best * 3 + 1], sim.x[best * 3 + 2]];
  const e = st._placement.cam.eye;
  const toward = (q) => { const d = [q[0] - e[0], q[1] - e[1], q[2] - e[2]]; const l = Math.hypot(...d); return { o: e.slice(), d: d.map((v) => v / l) }; };
  const ev = (type, y) => ({ type, pointerId: 3, pointerType: 'touch', button: 0, buttons: 1, clientX: 100, clientY: y, preventDefault() {}, stopImmediatePropagation() {} });
  aim = toward(p);
  st._pointer.down(ev('pointerdown', 100));
  aim = toward([p[0], p[1] - 0.04, p[2]]);
  st._pointer.move(ev('pointermove', 150));
  st._pointer.up(ev('pointerup', 150));
  check(st.torn && !st.holding && c.tears.length === 1, 'yank: torn and let go in the same instant');
  run(st, 5);
  check(st.folded && c.folded.length === 1 && c.order.join() === 'printed,tear,fold,folded', 'yank: it drops, folds and hands off once');
  st.dispose();
}
{
  // the hold ends safely: pointer cancel, a second finger on the paper, the page hidden, a resize; clear() and collect() mid-hold
  let aim = null;
  const ends = [
    ['pointer cancel', (st) => st._pointer.up({ type: 'pointercancel', pointerId: 1, pointerType: 'touch', clientX: 0, clientY: 0, preventDefault() {}, stopImmediatePropagation() {} })],
    ['a second finger on the paper', (st, p) => { aim = toward(st, p()); st._pointer.down({ type: 'pointerdown', pointerId: 2, pointerType: 'touch', button: 0, clientX: 10, clientY: 10, preventDefault() {}, stopImmediatePropagation() {} }); }],
    ['the page hidden', (st) => st._pointer.hide()],
    ['a resize', (st) => st.layout({ ...LAYOUT, vw: 1024, vh: 768, slot: { x: 512, y: 150, w: 120 }, floorPx: 600 })],
    ['collect()', (st) => st.collect()],
  ];
  function toward(st, q) { const e = st._placement.cam.eye; const d = [q[0] - e[0], q[1] - e[1], q[2] - e[2]]; const l = Math.hypot(...d); return { o: e.slice(), d: d.map((v) => v / l) }; }
  const ev = (type, y, id = 1) => ({ type, pointerId: id, pointerType: 'touch', button: 0, buttons: 1, clientX: 100, clientY: y, preventDefault() {}, stopImmediatePropagation() {} });
  const start = (seed) => {
    const st = createPaperStrip({ seed, renderer: () => ({ resize() {}, render() {}, dispose() {}, pickRay: () => aim }) });
    st.layout(LAYOUT);
    const k = mkCalls();
    st.print(15, k.o);
    run(st, 5);
    const sim = st.sim;
    let best = -1, by = -1e9;
    for (let i = 0; i < sim.particles; i++) { if (sim.kin[i] || i % 3 !== 1) continue; const y = sim.x[i * 3 + 1]; if (y < -0.03 && y > by) { by = y; best = i; } }
    const p = [sim.x[best * 3], sim.x[best * 3 + 1], sim.x[best * 3 + 2]];
    aim = toward(st, p);
    st._pointer.down(ev('pointerdown', 100));
    aim = toward(st, [p[0], p[1] - 0.04, p[2]]);
    st._pointer.move(ev('pointermove', 170));
    run(st, 0.5);
    const held = () => st.sim.holdPoint || [0, 0, 0];
    return { st, k, held };
  };
  for (const [name, end] of ends) {
    const { st, k, held } = start(21);
    const was = st.holding;
    end(st, held);
    const off = !st.holding && !st.sim.grabbing;
    // a finger still on the glass moves on and lifts: nothing happens
    st._pointer.move(ev('pointermove', 400));
    st._pointer.up(ev('pointerup', 400));
    run(st, 6);
    check(was && off && st.folded && k.c.folded.length === 1 && k.c.tears.length === 1, 'hold ends on ' + name + ': let go, folded and handed off once');
    st.dispose();
  }
  {
    const { st, k } = start(22);
    st.layout({ ...LAYOUT }); // the same placement again (a ResizeObserver's echo)
    check(st.holding, 'hold: the same layout again does not end it');
    st.clear();
    check(!st.holding && st.sim.particles === 0 && st.count === 0, 'hold: clear() mid-hold takes the paper away at once');
    st._pointer.move(ev('pointermove', 400));
    st._pointer.up(ev('pointerup', 400));
    run(st, 4);
    check(k.c.folded.length === 0 && k.c.folds === 0, 'hold: after clear() mid-hold nothing fires');
    st.print(3, k.o);
    run(st, 5);
    check(st.printed && st.count === 3, 'hold: after clear() mid-hold it prints again');
    st.dispose();
  }
  {
    const { st } = start(23);
    st.dispose();
    check(!st.holding && st.sim.particles === 0, 'hold: dispose() mid-hold is clean');
  }
}
// ---- picked up again after the landing (CONTRACT 42): an end lifts it, anywhere else pushes it -------------------------
{
  let aim = null;
  const fake = () => ({ resize() {}, render() {}, dispose() {}, setFaceShadow() {}, pickRay: () => aim });
  const EDGE = { vw: 820, vh: 1180, dpr: 1, slot: { x: 410, y: 700, w: 62 }, floorPx: 1180, floor: 'edge' };
  const ev = (type, id = 1, target) => ({ type, pointerId: id, pointerType: 'touch', button: 0, buttons: 1, clientX: 0, clientY: 0, target, preventDefault() { this.prevented = true; }, stopImmediatePropagation() {} });
  // print, tear at the slot, let it land
  const landed = (seed, n, layout, extra) => {
    const st = createPaperStrip({ seed, reducedMotion: false, renderer: fake, ...(extra || {}) });
    st.layout(layout);
    const k = mkCalls();
    st.print(n, k.o);
    run(st, n / 8 + 3);
    st.sim.tearAtSlot();
    run(st, 7);
    return { st, k };
  };
  const rayTo = (st, p) => { const e = st._placement.cam.eye; const d = [p[0] - e[0], p[1] - e[1], p[2] - e[2]]; const l = Math.hypot(...d); return { o: e.slice(), d: d.map((v) => v / l) }; };
  const P = (st, i) => [st.sim.x[i * 3], st.sim.x[i * 3 + 1], st.sim.x[i * 3 + 2]];
  const freeIds = (st) => { const s = st.sim; const ids = []; for (let i = 0; i < s.particles; i++) if (!s.kin[i] && s.piece[i] !== s.attachedPiece) ids.push(i); return ids; };
  const rowsOf = (st) => { let a = Infinity, b = -1; for (const i of freeIds(st)) { a = Math.min(a, st.sim.row[i]); b = Math.max(b, st.sim.row[i]); } return [a, b]; };
  // a point on the paper the finger would really touch (the paper nearest the eye there), with its row
  const touchable = (st, want) => {
    const s = st.sim;
    for (const i of freeIds(st)) {
      if (!want(s.row[i])) continue;
      const r = rayTo(st, P(st, i));
      const pk = s.pick(r.o, r.d);
      if (pk && s.piece[pk.particle] === s.piece[i] && want(s.row[pk.particle])) return { p: P(st, i), row: s.row[pk.particle] };
    }
    return null;
  };
  const heights = (st) => freeIds(st).map((i) => st.sim.x[i * 3 + 1] - st.sim.params.floorY);
  const R = 4; // rows per ticket

  // an end lifts it
  {
    const { st, k } = landed(31, 20, LAYOUT);
    check(st.folded && st.sim.dormant && k.c.folded.length === 1, 'again: landed, asleep, onFolded once');
    const [a, b] = rowsOf(st);
    const end = touchable(st, (r) => r - a <= R || b - r <= R);
    aim = rayTo(st, end.p);
    const d = ev('pointerdown');
    st._pointer.down(d);
    check(d.prevented && st.holding && !st.sim.pushing, 'again: a finger on an end ticket (row ' + end.row + ' of ' + a + '..' + b + ') takes hold of it to lift it');
    for (let i = 1; i <= 60; i++) { aim = rayTo(st, [end.p[0] + 0.02 * i / 60, end.p[1] + 0.12 * i / 60, end.p[2]]); st._pointer.move(ev('pointermove')); st._tick(1 / 60); }
    run(st, 1.5);
    const hp = st.sim.holdPoint;
    const hs = heights(st);
    const onFloor = hs.filter((h) => h < 0.006).length;
    check(hp[1] - st.sim.params.floorY > 0.1, 'again: the end is lifted well clear of the floor (' + ((hp[1] - st.sim.params.floorY) * 100).toFixed(1) + ' cm)');
    check(onFloor > 0 && onFloor < hs.length, 'again: the rest trails, some of it still on the floor (' + onFloor + ' of ' + hs.length + ' points)');
    check(k.c.folds === 1 && k.c.folded.length === 1 && k.c.tears.length === 1 && st.folded && st.torn && st.count === 20, 'again: lifting fires nothing and changes no state (folded, torn, count 20)');
    st._pointer.up(ev('pointerup'));
    check(!st.holding && !st.sim.grabbing, 'again: the finger lifted lets go');
    run(st, 9);
    check(st.sim.dormant && st.sim.awakeCount() === 0, 'again: dropped, it lands and sleeps again');
    check(Math.max(...heights(st)) < 0.06, 'again: and lies on the floor (highest point ' + (Math.max(...heights(st)) * 1000).toFixed(0) + ' mm)');
    check(k.c.folds === 1 && k.c.folded.length === 1 && k.c.tears.length === 1, 'again: onTear, onFold and onFolded still once each');
    st.dispose();
  }

  // anywhere else pushes it, on a carpet and on an edge floor
  for (const [name, layout] of [['carpet', LAYOUT], ['edge', EDGE]]) {
    const { st, k } = landed(33, 20, layout);
    const [a, b] = rowsOf(st);
    const mid = touchable(st, (r) => r - a > R + 2 && b - r > R + 2);
    const h0 = heights(st);
    const top0 = Math.max(...h0);
    aim = rayTo(st, mid.p);
    st._pointer.down(ev('pointerdown'));
    check(st.holding && st.sim.pushing, name + ' push: a finger on the middle (row ' + mid.row + ') pushes, it does not lift');
    const held = st.sim.held;
    const p0 = P(st, held);
    let top = 0;
    let rise = 0;
    for (let i = 1; i <= 60; i++) {
      aim = rayTo(st, [p0[0] + 0.06 * i / 60, p0[1], p0[2]]);
      st._pointer.move(ev('pointermove'));
      st._tick(1 / 60);
      top = Math.max(top, ...heights(st));
      rise = Math.max(rise, st.sim.x[held * 3 + 1] - p0[1]);
    }
    run(st, 0.3);
    const p1 = P(st, held);
    check(p1[0] - p0[0] > 0.05, name + ' push: the paper under the finger slides 6 cm with it (' + ((p1[0] - p0[0]) * 1000).toFixed(0) + ' mm)');
    check(rise < 0.003, name + ' push: the pushed point never rises (at most ' + (rise * 1000).toFixed(1) + ' mm)');
    check(top < top0 + 0.012, name + ' push: the paper stays on the floor: highest ' + (top * 1000).toFixed(0) + ' mm, the pile was ' + (top0 * 1000).toFixed(0) + ' mm');
    const zs = freeIds(st).map((i) => st.sim.x[i * 3 + 2]);
    if (name === 'edge') check(Math.min(...zs) >= st.sim.params.faceZ - 0.001 && Math.max(...zs) <= st.sim.params.frontZ + 0.001, 'edge push: it stays on the ledge between the face and the glass');
    st._pointer.up(ev('pointerup'));
    run(st, 9);
    const p2 = P(st, held);
    check(p2[0] - p0[0] > 0.025, name + ' push: let go, it stays pushed (' + ((p2[0] - p0[0]) * 1000).toFixed(0) + ' mm from where it was)');
    check(st.sim.dormant && st.sim.awakeCount() === 0, name + ' push: and goes back to sleep');
    check(k.c.folds === 1 && k.c.folded.length === 1 && k.c.tears.length === 1 && st.folded, name + ' push: nothing fires again');
    // pushed about a lot, a landed run is never torn apart
    const tears = st.sim.tears;
    for (let rep = 0; rep < 3; rep++) {
      const m2 = touchable(st, (r) => r - a > R + 2 && b - r > R + 2);
      if (!m2) break;
      aim = rayTo(st, m2.p);
      st._pointer.down(ev('pointerdown', 5 + rep));
      for (let i = 1; i <= 30; i++) { aim = rayTo(st, [m2.p[0] + (rep % 2 ? -1 : 1) * 0.3 * i / 30, m2.p[1], m2.p[2] + 0.02]); st._pointer.move(ev('pointermove', 5 + rep)); st._tick(1 / 60); }
      st._pointer.up(ev('pointerup', 5 + rep));
      run(st, 2);
    }
    check(st.sim.tears === tears && st.sim.components().length === 2, name + ' push: shoved hard three times, the run stays in one piece');
    st.dispose();
  }

  // buttons always win; the stub stays; a second finger; clear() and dispose() mid pick-up; reduced motion
  {
    const { st, k } = landed(35, 12, LAYOUT);
    const [a, b] = rowsOf(st);
    const end = touchable(st, (r) => r - a <= R || b - r <= R);
    aim = rayTo(st, end.p);
    const button = { nodeType: 1, closest: (sel) => (sel.includes('button') ? {} : null) };
    const d = ev('pointerdown', 1, button);
    st._pointer.down(d);
    check(!d.prevented && !st.holding && !st.sim.grabbing, 'again: a press on a button over the paper is the button\'s, not the paper\'s');
    const menu = { nodeType: 1, closest: (sel) => (sel.includes('#menu') ? {} : null) };
    const d2 = ev('pointerdown', 1, menu);
    st._pointer.down(d2);
    check(!d2.prevented && !st.holding, 'again: nor a press inside the shell\'s menu');
    // the stub left in the slot
    const s = st.sim;
    let stub = -1;
    for (let i = 0; i < s.particles; i++) if (!s.kin[i] && s.piece[i] === s.attachedPiece) stub = i;
    if (stub >= 0) {
      aim = rayTo(st, P(st, stub));
      const pk = s.pick(aim.o, aim.d);
      if (pk && s.piece[pk.particle] === s.attachedPiece) {
        const d3 = ev('pointerdown');
        st._pointer.down(d3);
        check(!d3.prevented && !st.holding && !s.grabbing, 'again: the stub left in the slot is not taken');
      }
    }
    // hold, then a second finger on a button: the button's, the hold goes on; on the paper: it lets go
    aim = rayTo(st, end.p);
    st._pointer.down(ev('pointerdown', 1));
    const d4 = ev('pointerdown', 2, button);
    st._pointer.down(d4);
    check(st.holding && !d4.prevented, 'again: holding it, a second finger on a button is the button\'s and the hold goes on');
    aim = rayTo(st, st.sim.holdPoint);
    st._pointer.down(ev('pointerdown', 3));
    check(!st.holding, 'again: a second finger on the same paper makes the hand let go');
    st._pointer.up(ev('pointerup', 1));
    run(st, 6);
    // clear() mid pick-up
    const end2 = touchable(st, (r) => r - a <= R || b - r <= R);
    aim = rayTo(st, end2.p);
    st._pointer.down(ev('pointerdown', 4));
    check(st.holding, 'again: picked up once more');
    st.clear();
    check(!st.holding && st.sim.particles === 0 && st.count === 0 && !st.folded, 'again: clear() mid pick-up takes the paper away at once');
    st._pointer.move(ev('pointermove', 4));
    st._pointer.up(ev('pointerup', 4));
    run(st, 4);
    check(k.c.folds === 1 && k.c.folded.length === 1 && k.c.tears.length === 1, 'again: nothing fires after clear()');
    st.dispose();
  }
  {
    const { st } = landed(36, 12, LAYOUT);
    const [a, b] = rowsOf(st);
    aim = rayTo(st, touchable(st, (r) => r - a <= R || b - r <= R).p);
    st._pointer.down(ev('pointerdown'));
    st.dispose();
    check(!st.holding && st.sim.particles === 0, 'again: dispose() mid pick-up is clean');
  }
  {
    const { st } = landed(37, 12, LAYOUT, { reducedMotion: true });
    const [a, b] = rowsOf(st);
    const t = touchable(st, (r) => r - a <= R || b - r <= R);
    aim = rayTo(st, t.p);
    const d = ev('pointerdown');
    st._pointer.down(d);
    check(st.folded && !d.prevented && !st.holding, 'again: reduced motion: no pick-up');
    st.dispose();
  }
  // the same seed and the same touches give the same paper
  {
    const once = () => {
      const { st } = landed(38, 16, LAYOUT);
      const [a, b] = rowsOf(st);
      const mid = touchable(st, (r) => r - a > R + 2 && b - r > R + 2);
      aim = rayTo(st, mid.p);
      st._pointer.down(ev('pointerdown'));
      for (let i = 1; i <= 40; i++) { aim = rayTo(st, [mid.p[0] - 0.05 * i / 40, mid.p[1], mid.p[2] + 0.01 * i / 40]); st._pointer.move(ev('pointermove')); st._tick(1 / 60); }
      st._pointer.up(ev('pointerup'));
      const end = touchable(st, (r) => r - a <= R || b - r <= R);
      run(st, 3);
      aim = rayTo(st, end.p);
      st._pointer.down(ev('pointerdown'));
      for (let i = 1; i <= 40; i++) { aim = rayTo(st, [end.p[0], end.p[1] + 0.1 * i / 40, end.p[2]]); st._pointer.move(ev('pointermove')); st._tick(1 / 60); }
      st._pointer.up(ev('pointerup'));
      run(st, 8);
      const out = Array.from(st.sim.x.slice(0, st.sim.particles * 3));
      st.dispose();
      return out;
    };
    const r1 = once();
    const r2 = once();
    check(r1.length > 0 && r1.length === r2.length && r1.every((v, i) => v === r2[i]), 'again: the same seed and the same touches give the same paper, to the last bit');
  }
  // two strips on one screen: each takes only its own paper
  {
    const one = landed(39, 12, { ...EDGE, box: { x: 0, y: 200, w: 410, h: 980 }, slot: { x: 200, y: 700, w: 62 } });
    const two = landed(40, 12, { ...EDGE, box: { x: 410, y: 0, w: 410, h: 980 }, slot: { x: 620, y: 480, w: 62 }, floorPx: 0, flipped: true });
    const [a, b] = rowsOf(two.st);
    const t = touchable(two.st, (r) => r - a <= R || b - r <= R);
    aim = rayTo(two.st, t.p);
    two.st._pointer.down(ev('pointerdown', 9));
    for (let i = 1; i <= 30; i++) { aim = rayTo(two.st, [t.p[0], t.p[1] + 0.08 * i / 30, t.p[2]]); two.st._pointer.move(ev('pointermove', 9)); two.st._tick(1 / 60); one.st._tick(1 / 60); }
    check(two.st.holding && two.st._placement.flipped && two.st.sim.holdPoint[1] - two.st.sim.params.floorY > 0.06, 'again: the turned strip lifts by its end, for the player across the table');
    check(!one.st.holding && one.st.sim.dormant, 'again: the other strip is untouched and asleep');
    two.st._pointer.up(ev('pointerup', 9));
    one.st.dispose();
    two.st.dispose();
  }
}
{
  // the booth: the computer's strip is torn by collect() on a timer, with no hand, and still folds and flies
  const wallet = createWallet({ local: memory(), session: memory() });
  const booth = createBooth({ wallet });
  const s = booth.strip('bot', { kind: 'paper' });
  s.layout(LAYOUT);
  const { c, o } = mkCalls();
  s.print(9, o);
  for (let i = 0; i < 60 * 6; i++) s.inner._tick(1 / 60);
  await new Promise((r) => setTimeout(r, 1300)); // the booth's BOT_TEAR_MS
  for (let i = 0; i < 60 * 6; i++) s.inner._tick(1 / 60);
  check(s.torn && c.tears.length === 1 && c.folded.length === 1 && !s.inner.holding, "booth: the computer's strip tears itself, folds and hands off with no hand");
  s.dispose();
  booth.dispose();
}

console.log(failures ? '\n' + failures + ' FAILED' : '\nall paper strip checks passed');
process.exit(failures ? 1 : 0);
