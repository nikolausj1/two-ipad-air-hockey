// Skee Ball's glide, the pure part (games/alley/relief.js): the first frame of the camera is the play picture,
// the relief is closed and sane, and the front camera puts the lip where it is asked. Run: node tools/recroom-alley-glide-test.mjs
import { alleyGeometry, TUNING } from '../public/recroom/games/alley/tuning.js';
import { lockText } from '../public/recroom/games/alley/front3d.js';
import { FACE, faceUV } from '../public/recroom/games/alley/frontart.js';
import { buildRelief, playState, frontState, between, project, clipMatrix, depthRange, laneWorld, LEAN, K, MAT, machineDims } from '../public/recroom/games/alley/relief.js';

let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra && !ok ? ' ' + extra : ''}`);
};
const near = (a, b, e = 1e-3) => Math.abs(a - b) <= e;

// the lane's map to the screen, as lane.js gives it: solo (k, offsets) and a turned one (180 degrees)
const maps = {
  solo820: { a: 0.5, b: 0, c: 0, d: 0.5, ox: 205, oy: 0, vw: 820, vh: 1180, H: 1180 },
  solo390: { a: 0.5, b: 0, c: 0, d: 0.5, ox: 48.5, oy: 0, vw: 390, vh: 844, H: 844 },
  duoHost: { a: 1, b: 0, c: 0, d: 1, ox: 0, oy: -1000 - 100, vw: 820, vh: 1180, H: 1180, G: 80 },
  turned: { a: -0.5, b: 0, c: 0, d: -0.5, ox: 615, oy: 1180, vw: 820, vh: 1180, H: 1180 },
};
for (const [name, m] of Object.entries(maps)) {
  const H = m.H;
  const cfg = { W: (H * 820) / 1180, H, G: m.G || 0 };
  const g = alleyGeometry(cfg, TUNING);
  // a screen map from the lane: screen = A (x, y) + o. A turned map has c = sin(roll) k and a = cos(roll) k.
  const A = { a: m.a, b: m.b, c: m.c, d: m.d, ox: m.ox, oy: m.oy };
  const Dm = 1.7 * g.W;
  const st0 = playState({ a: A.a, c: A.c, ox: A.ox, oy: A.oy }, m.vw, m.vh, Dm);
  let worst = 0;
  for (let i = 0; i < 400; i++) {
    const x = Math.random() * g.W;
    const y = Math.random() * g.L;
    const z = Math.random() * 300;
    const want = [A.a * x + A.b * (y - LEAN * z) + A.ox, A.c * x + A.d * (y - LEAN * z) + A.oy];
    const p = laneWorld(x, y, z);
    const got = project(st0, m.vw, m.vh, p);
    worst = Math.max(worst, Math.hypot(got[0] - want[0], got[1] - want[1]));
    // and through the clip matrix
    const dr = depthRange(st0, g);
    const M = clipMatrix(st0, m.vw, m.vh, Math.max(1, dr.lo - 10), dr.hi + 10);
    const cl = [0, 1, 2, 3].map((r) => M[r] * p[0] + M[4 + r] * p[1] + M[8 + r] * p[2] + M[12 + r]);
    const px = ((cl[0] / cl[3]) * 0.5 + 0.5) * m.vw;
    const py = (0.5 - (cl[1] / cl[3]) * 0.5) * m.vh;
    worst = Math.max(worst, Math.hypot(px - want[0], py - want[1]));
    if (cl[2] / cl[3] < -1 || cl[2] / cl[3] > 1) worst = 1e9;
  }
  check(`${name}: the first camera is the picture (worst ${worst.toExponential(2)} px)`, worst < 1e-2);

  const st1 = frontState(g, m.vw, m.vh);
  const lip = project(st1, m.vw, m.vh, [g.W / 2, g.L * K, 0]);
  check(`${name}: the lip's middle is at 15% (CONTRACT.md section 40; was 20%) and the centre`, near(lip[0], m.vw / 2, 0.05) && near(lip[1], 0.15 * m.vh, 0.05), JSON.stringify(lip));
  const l = project(st1, m.vw, m.vh, [0, g.L * K, 0]);
  const r = project(st1, m.vw, m.vh, [g.W, g.L * K, 0]);
  check(`${name}: the face is about 0.9 of the width at the lip (${((r[0] - l[0]) / m.vw).toFixed(2)})`, near((r[0] - l[0]) / m.vw, 0.93, 0.08));
  const far = project(st1, m.vw, m.vh, [g.W / 2, 0, 0]);
  check(`${name}: the far end of the lane recedes above the lip, on screen`, far[1] < lip[1] && far[1] > -0.5 * m.vh, JSON.stringify(far));
  const mid = between(st0, st1, 0.5, {});
  const e0 = between(st0, st1, 0, {});
  check(`${name}: between() at 0 is the start`, near(e0.beta, st0.beta) && near(e0.b, 0));
  check(`${name}: halfway is a camera in between`, mid.beta < st0.beta && mid.beta > st1.beta && mid.b > 0 && mid.b < 1);
}

// the relief
const g = alleyGeometry({ W: 820, H: 1180, G: 0 }, TUNING);
const rel = buildRelief(g);
const nv = rel.position.length / 3;
check('relief: has geometry', nv > 500 && rel.index.length % 3 === 0, String(nv));
let badIdx = 0;
for (const i of rel.index) if (i >= nv) badIdx++;
check('relief: indices in range', badIdx === 0);
let nan = 0;
for (const v of rel.position) if (!Number.isFinite(v)) nan++;
for (const v of rel.normal) if (!Number.isFinite(v)) nan++;
check('relief: no NaN', nan === 0);
const mats = new Set(rel.extra);
check('relief: every material is used', Object.values(MAT).every((m) => mats.has(m)), [...mats].join());
// every vertex lies inside the machine's box
const D = machineDims(g);
let out = 0;
for (let i = 0; i < nv; i++) {
  const x = rel.position[i * 3];
  const y = rel.position[i * 3 + 1];
  if (x < -1 || x > g.W + 1 || y > g.L * K + 1 || y < -0.5 * g.W) out++;
}
check('relief: inside the machine\'s box', out === 0, String(out));
// the board rises toward the far end and every normal is unit
let badN = 0;
for (let i = 0; i < nv; i++) if (!near(Math.hypot(rel.normal[i * 3], rel.normal[i * 3 + 1], rel.normal[i * 3 + 2]), 1, 1e-3)) badN++;
check('relief: unit normals', badN === 0);
check('dims: the cabinet is as tall as 1.5 widths, as the face says', near(D.hc / g.W, 1.5) && near(D.hc / g.W, FACE.hc));
// the lock's lines (CONTRACT 39.3) and the front's layout
check('lock: them', lockText('them') === 'Waiting for the other player to take their tickets');
check('lock: strips', lockText('strips') === 'The computer is taking its tickets');
check('lock: none is empty', lockText(null) === '');
const inside = ['window', 'left', 'right', 'door', 'leave', 'play', 'plate', 'bezel'].every((k) => FACE[k].x0 >= FACE.panel.x0 && FACE[k].x1 <= FACE.panel.x1 && FACE[k].y1 <= FACE.panel.y1 + 0.03);
check('front: every part stands inside the panel', inside);
const uv0 = faceUV(0, FACE.hr * 1, 1);
const uv1 = faceUV(1, -FACE.hc, 1);
check('front: atlas corners map to 0 and 1', near(uv0[0], 0) && near(uv0[1], 0) && near(uv1[0], 1) && near(uv1[1], 1));
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
