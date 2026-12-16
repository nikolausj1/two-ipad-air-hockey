// Headless test for the corner stack in 3D (tickets/paper/stack3d.js, CONTRACT 37): the folded geometry,
// the camera fit, the landing bodies, the no-WebGL fallback, and that stack.js still loads and keeps its
// pure helpers. The WebGL drawing itself is judged in a browser (public/recroom/dev/stack3d.html).
// Run: node tools/recroom-stack3d-test.mjs   (exit 1 on a failure)
import { packPile, paperRuns, createBodies, stackCamera, createStack3D, C, R, V, BRICK_SHEETS, MAX_BRICKS, MAX_PILE } from '../public/recroom/tickets/paper/stack3d.js';
import * as stackMod from '../public/recroom/tickets/stack.js';
import { TICKET_W, TICKET_H } from '../public/recroom/tickets/paper/sim.js';

let failures = 0;
function check(cond, msg) {
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}

const OPT = { pitch: 0.0003, air: 2.4, jx: 0.0011, jz: 0.0009, jyaw: 0.012, seed: 5, x: -0.043, y: 0, z: 0.001, yaw: -0.05, slump: true };
function pile(n, o = {}) {
  const pos = new Float32Array(n * V * 3), nrm = new Float32Array(n * V * 3);
  const info = packPile(pos, nrm, 0, Object.assign({ n }, OPT, o));
  return { pos, nrm, info, n };
}
const vert = (p, k, r, c) => { const i = (k * V + r * C + c) * 3; return [p.pos[i], p.pos[i + 1], p.pos[i + 2]]; };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// ---- runs ------------------------------------------------------------------------------------
{
  check(JSON.stringify(paperRuns([{ paper: 'pink', n: 5 }], 8)) === JSON.stringify([{ paper: 'buff', n: 3 }, { paper: 'pink', n: 5 }]), 'paperRuns pads short runs with buff at the front');
  check(JSON.stringify(paperRuns([{ paper: 'pink', n: 5 }, { paper: 'green', n: 5 }], 7)) === JSON.stringify([{ paper: 'pink', n: 5 }, { paper: 'green', n: 2 }]), 'paperRuns trims long runs from the newest end');
  check(paperRuns(null, 0).length === 0 && paperRuns([{ paper: 'x', n: -3 }, { n: 'a' }], 0).length === 0, 'paperRuns takes junk and nothing');
}

// ---- the folded pile -------------------------------------------------------------------------
for (const n of [1, 2, 3, 7, 29, 98, 99]) {
  const p = pile(n);
  let bad = 0, low = 0, nonUnit = 0;
  for (let i = 0; i < n * V * 3; i++) if (!Number.isFinite(p.pos[i]) || !Number.isFinite(p.nrm[i])) bad++;
  for (let i = 0; i < n * V; i++) {
    if (p.pos[i * 3 + 1] < 0.0002 - 1e-7) low++;
    if (Math.abs(Math.hypot(p.nrm[i * 3], p.nrm[i * 3 + 1], p.nrm[i * 3 + 2]) - 1) > 1e-3) nonUnit++;
  }
  check(bad === 0, n + ' tickets: every position and normal is a number');
  check(low === 0, n + ' tickets: nothing below the floor');
  check(nonUnit === 0, n + ' tickets: normals are unit length');
  // each ticket is about as long as a ticket, end to end
  let worst = 0;
  for (let k = 0; k < n; k++) {
    const a = vert(p, k, 0, 1), b = vert(p, k, R, 1);
    worst = Math.max(worst, Math.abs(Math.hypot(a[0] - b[0], a[2] - b[2]) - TICKET_H));
  }
  check(worst < 0.012, n + ' tickets: each is a ticket long, within 12 mm (worst off by ' + (worst * 1000).toFixed(1) + ' mm)');
  // across, a ticket is a ticket wide
  const w = dist(vert(p, n - 1, 6, 0), vert(p, n - 1, 6, C - 1));
  check(Math.abs(w - TICKET_W) < 0.0015, n + ' tickets: the top one is ' + (w * 1000).toFixed(1) + ' mm wide');
  // the pile is as tall as its pitch says, give or take the curl and the drooping ends
  let top = 0;
  for (let i = 0; i < n * V; i++) top = Math.max(top, p.pos[i * 3 + 1]);
  const want = 0.0004 + (n - 1) * OPT.pitch * 1.48;
  check(top > want * 0.75 - 0.0006 && top < want * 1.3 + 0.0075, n + ' tickets: ' + (top * 1000).toFixed(1) + ' mm tall (pitch says ' + (want * 1000).toFixed(1) + ')');
  // the top ticket is printed face up: its middle normals point up
  const nTop = n - 1;
  let ny = 0;
  for (let r = 3; r < R - 2; r++) ny += p.nrm[(nTop * V + r * C + 1) * 3 + 1];
  check(ny / (R - 5) > 0.9, n + ' tickets: the top ticket faces up (mean ny ' + (ny / (R - 5)).toFixed(2) + ')');
}

// the strip is one piece of paper: neighbours share their fold
{
  const p = pile(29);
  let worst = 0;
  for (let k = 0; k < 28; k++) {
    // ticket k and k + 1 meet at one end: the end rows (row 0, the right-hand end) of the pair that turn together
    const ends = [];
    for (const r of [0, R]) for (const r2 of [0, R]) ends.push(dist(vert(p, k, r, 1), vert(p, k + 1, r2, 1)));
    worst = Math.max(worst, Math.min(...ends));
  }
  check(worst < 1e-6, 'neighbouring tickets share their fold (worst gap ' + worst.toExponential(1) + ' m)');
  // the folds alternate: tickets' right-hand ends meet in pairs, so ticket k and k + 1 join at the right when k is odd, left when even... either way at one end only
  let both = 0;
  for (let k = 0; k < 28; k++) {
    const a = [dist(vert(p, k, 0, 1), vert(p, k + 1, 0, 1)), dist(vert(p, k, R, 1), vert(p, k + 1, R, 1))];
    if (a[0] < 1e-6 && a[1] < 1e-6) both++;
  }
  check(both === 0, 'a fold is at one end only, then the strip turns and goes back');
}

// stable: adding a ticket does not move the ones below (the lower pile does not shuffle when a bundle lands)
{
  const a = pile(40), b = pile(41);
  let worst = 0;
  for (let k = 0; k < 30; k++) for (let r = 0; r <= R; r++) worst = Math.max(worst, dist(vert(a, k, r, 1), vert(b, k, r, 1)));
  check(worst < 1e-6, 'a new ticket leaves the tickets far below it where they were (worst ' + worst.toExponential(1) + ' m)');
  const c1 = pile(40, { seed: 5 }), c2 = pile(40, { seed: 6 });
  check(dist(vert(c1, 20, 6, 1), vert(c2, 20, 6, 1)) > 1e-5, 'a different seed gives a different pile');
  const d1 = pile(40, { seed: 5 });
  check(dist(vert(c1, 20, 6, 1), vert(d1, 20, 6, 1)) === 0, 'the same seed gives the same pile');
}

// the offsets the landing uses lift and tilt single tickets
{
  const dy = new Float32Array(30), tilt = new Float32Array(30);
  dy[29] = 0.02; tilt[28] = 0.1;
  const base = pile(30), moved = pile(30, { dy, tilt });
  check(Math.abs(vert(moved, 29, 6, 1)[1] - vert(base, 29, 6, 1)[1] - 0.02) < 1e-5, 'dy lifts a ticket');
  check(Math.abs(vert(moved, 28, 0, 1)[1] - vert(base, 28, 0, 1)[1]) > 0.002 && dist(vert(moved, 10, 6, 1), vert(base, 10, 6, 1)) === 0, 'tilt rocks one ticket and leaves the others');
}

// ---- the camera ------------------------------------------------------------------------------
for (const [w, h] of [[190, 120], [160, 100], [380, 240], [100, 100]]) {
  const { cam, project } = stackCamera(w, h);
  let inside = true;
  for (const x of [-0.08, 0.08]) for (const y of [0, 0.05]) for (const z of [-0.042, 0.042]) {
    const q = project([x, y, z]);
    if (!(q.x >= 0 && q.x <= w && q.y >= 0 && q.y <= h)) inside = false;
  }
  check(inside, w + 'x' + h + ': the whole heap fits the canvas');
  check(cam.eye.every(Number.isFinite) && cam.near > 0 && cam.far > cam.near, w + 'x' + h + ': a sane camera');
}

// ---- the landing bodies ----------------------------------------------------------------------
{
  const B = createBodies();
  B.drop(54, 24, 0.04);
  let t = 0, active = true, minOff = 0, order = true, peakEps = 0;
  while (active && t < 5) {
    active = B.step(1 / 240, 54);
    t += 1 / 240;
    for (let k = 0; k < 54; k++) {
      minOff = Math.min(minOff, B.off[k]);
      if (k > 0 && B.off[k] < B.off[k - 1] - 1e-9) order = false;
    }
    peakEps = Math.max(peakEps, Math.abs(B.eps));
  }
  check(!active && t < 1.8, 'a landing settles by itself in ' + t.toFixed(2) + ' s');
  check(minOff >= 0, 'a falling pleat never goes below where it rests');
  check(order, 'a pleat never passes through the one below it');
  check(peakEps > 0.002 && peakEps < 0.06, 'the pile squeezes a touch (' + (peakEps * 100).toFixed(1) + ' % of its height at most)');
  check(Math.abs(B.eps) < 3e-4 && B.off.every((x) => x === 0 || Math.abs(x) < 2e-5), 'and it is flat again after');
  const H = createBodies();
  H.hop(40);
  let a2 = true, t2 = 0;
  while (a2 && t2 < 5) { a2 = H.step(1 / 240, 40); t2 += 1 / 240; }
  check(!a2 && t2 < 1.5, 'a hop settles by itself in ' + t2.toFixed(2) + ' s');
  const E = createBodies();
  check(E.step(1 / 60, 0) === false && E.step(1 / 60, 99) === false, 'an empty or untouched pile is asleep at once (costs nothing)');
}

// ---- no WebGL2: ok false, today's 2D painting takes over ------------------------------------------
{
  const dead = createStack3D({ getContext: () => null });
  check(dead.ok === false && dead.landPoint() === null && dead.busy === false, 'without a document, ok is false and the calls do nothing');
  dead.set({ count: 5 }); dead.land(9, []); dead.hop(); dead.resize(190, 120, 2); dead.dispose();
  globalThis.document = { createElement: () => ({ getContext: () => null, style: {} }) };
  try {
    const noGl = createStack3D({ getContext: () => null, style: {}, width: 1, height: 1 });
    check(noGl.ok === false, 'a canvas that gives no WebGL2 context gives ok false');
  } finally {
    delete globalThis.document;
  }
}

// ---- stack.js is intact -------------------------------------------------------------------------
{
  check(typeof stackMod.createStack === 'function' && typeof stackMod.pileLayers === 'function' && typeof stackMod.brickPlan === 'function', 'stack.js keeps its exports');
  check(stackMod.brickPlan(1234).drawn === MAX_BRICKS && stackMod.brickPlan(1234).times === 12 && stackMod.brickPlan(250).drawn === 2, 'brickPlan: drawn bricks and the x-N tag');
  check(stackMod.pileLayers(0) === 0 && stackMod.pileLayers(99) === 8, 'pileLayers is as it was');
  check(JSON.stringify(stackMod.fitRuns([{ paper: 'pink', n: 4 }], 6)) === JSON.stringify([{ paper: 'buff', n: 2 }, { paper: 'pink', n: 4 }]), 'fitRuns is as it was');
  check(BRICK_SHEETS >= 20 && MAX_PILE === 99, 'a brick is drawn as ' + BRICK_SHEETS + ' sheets, a pile holds up to ' + MAX_PILE);
}

console.log(failures ? '\n' + failures + ' stack3d check(s) FAILED' : '\nall stack3d checks passed');
process.exit(failures ? 1 : 0);
