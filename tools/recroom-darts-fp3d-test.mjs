// Darts, first person in 3D: the camera and the poses of fpscene.js (CONTRACT-darts section 14).
// No browser: the numbers only. The WebGL drawing itself is looked at on the dev page.
// Run: node tools/recroom-darts-fp3d-test.mjs

import { dartsGeometry, TUNING } from '../public/recroom/games/darts/tuning.js';
import {
  FP, fpCamera, project, clipMatrix, makeDart, gripAt, heldPose, restDir, stuckPose, shelfPose, flightPose, pullPose,
} from '../public/recroom/games/darts/fpscene.js';
import '../public/recroom/games/darts/view-fp3d.js';

let failed = 0;
let total = 0;
function check(name, ok, extra) {
  total++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`);
  if (!ok) failed++;
}
const near = (a, b, e) => Math.abs(a - b) <= e;
const finite = (...v) => v.every((x) => Number.isFinite(x));
const fin3 = (p) => finite(p[0], p[1], p[2]);

const GEOS = [
  ['two iPads', { W: 820, H: 1180, G: 83 }],
  ['one iPad', { W: 820, H: 1180, G: 0 }],
  ['a wide gap', { W: 834, H: 1194, G: 240 }],
];

/** clip = M * (x, y, z, 1); device px from it. */
function viaClip(M, p, cw, ch) {
  const c = [0, 0, 0, 0];
  for (let r = 0; r < 4; r++) c[r] = M[r] * p[0] + M[4 + r] * p[1] + M[8 + r] * p[2] + M[12 + r];
  const nx = c[0] / c[3];
  const ny = c[1] / c[3];
  return { x: ((nx + 1) / 2) * cw, y: ((1 - ny) / 2) * ch, z: c[2] / c[3] };
}

for (const [name, cfg] of GEOS) {
  const g = dartsGeometry(cfg, TUNING);
  const cam = fpCamera(g);
  check(`${name}: the eye is level with the bull, in front of it`, cam.vx === g.cx && cam.vy === g.by && cam.D > 2 * g.Rd);

  // The 3D picture lands on the 2D one: through the canvas transform of each screen, the table turned or not.
  const cw = 1640;
  const ch = 2360;
  const xforms = [
    ['near, upright', { a: 2, b: 0, c: 0, d: 2, e: 0, f: -(g.H + g.G) * 2 }],
    ['far, upright', { a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 }],
    ['turned', { a: -2, b: 0, c: 0, d: -2, e: g.W * 2, f: g.H * 2 }],
    ['one iPad half size', { a: 1, b: 0, c: 0, d: 1, e: 410, f: 0 }],
  ];
  for (const [xn, t] of xforms) {
    const M = clipMatrix(cam, t, cw, ch);
    let worst = 0;
    let wall = 0;
    let order = true;
    for (const p of [[100, 300, 0], [g.cx, g.by, 0], [700, 1100, 0], [300, 1500, 300], [500, 2000, cam.D - cam.Dh], [410, 900, 120]]) {
      const a = viaClip(M, p, cw, ch);
      const pr = project(cam, p);
      const bx = t.a * pr.x + t.c * pr.y + t.e;
      const by = t.b * pr.x + t.d * pr.y + t.f;
      worst = Math.max(worst, Math.hypot(a.x - bx, a.y - by));
      if (p[2] === 0) wall = Math.max(wall, Math.hypot(a.x - (t.a * p[0] + t.c * p[1] + t.e), a.y - (t.b * p[0] + t.d * p[1] + t.f)));
    }
    // nearer the eye is nearer in depth
    const zf = viaClip(M, [410, 700, 0], cw, ch).z;
    const zn = viaClip(M, [410, 700, cam.D - cam.Dh], cw, ch).z;
    order = zn < zf && zf < 1 && zn > -1;
    check(`${name}, ${xn}: the clip matrix draws a point where the 2D picture does`, worst < 1e-3, worst.toExponential(2));
    check(`${name}, ${xn}: a point on the wall is exactly where the lane puts it`, wall < 1e-3, wall.toExponential(2));
    check(`${name}, ${xn}: depth runs from the eye to the wall inside the clip range`, order, `${zn.toFixed(3)} < ${zf.toFixed(3)}`);
  }

  // The held dart: the finger is where it is held in the picture; the dart points at the aim.
  const d = makeDart();
  let ptsOk = true;
  let aimOk = true;
  let lowOk = true;
  for (const [fx, fy] of [[g.pad.cx, g.pad.cy], [g.pad.cx - 250, g.pad.cy - 200], [g.pad.cx + 300, g.L - 30], [40, g.H + g.G + 200]]) {
    for (const [ax, ay] of [[g.bx, g.by], [g.bx, g.by - 0.62 * g.Rd], [g.bx + 0.9 * g.Rd, g.by + 0.4 * g.Rd]]) {
      heldPose(cam, fx, fy, ax, ay, d);
      if (!fin3(d.tip) || !fin3(d.dir)) ptsOk = false;
      // the tip lies on the line from the grip to the aim; the tail points back from it
      const G = gripAt(cam, fx, fy);
      const ux = ax - G[0];
      const uy = ay - G[1];
      const uz = -G[2];
      const m = Math.hypot(ux, uy, uz);
      const dot = -(d.dir[0] * ux + d.dir[1] * uy + d.dir[2] * uz) / m;
      if (!(dot > 0.99999)) aimOk = false;
      // the grip is drawn just above the finger
      const pg = project(cam, G);
      if (!near(pg.x, fx, 1e-6) || !near(pg.y, fy - FP.GRIP_UP * g.Rd, 1e-6)) ptsOk = false;
      heldPose(cam, fx, fy, ax, ay, d, 1);
      if (!(project(cam, d.tip).y > g.L)) lowOk = false;
    }
  }
  check(`${name}: the held dart's grip is drawn at the finger (a little above it), every number finite`, ptsOk);
  check(`${name}: the held dart points at the aim`, aimOk);
  check(`${name}: a lowered held dart is below the picture`, lowOk);
  heldPose(cam, g.pad.cx, g.pad.cy, g.bx, g.by, d);
  const ph = project(cam, d.tip);
  const tail = [d.tip[0] + d.dir[0] * d.len, d.tip[1] + d.dir[1] * d.len, d.tip[2] + d.dir[2] * d.len];
  const pt = project(cam, tail);
  check(`${name}: at rest the dart is big in the foreground (over ${Math.round(0.25 * g.H)} px from tip to tail), the tail nearer the eye`, Math.hypot(pt.x - ph.x, pt.y - ph.y) > 0.25 * g.H && pt.k > ph.k);

  // Stuck darts stand out of the wall toward the eye, tail up a little.
  let stuckOk = true;
  const st = makeDart();
  for (let s = 0; s < 200; s++) {
    const lean = { h1: (s * 0.37) % 1, h2: (s * 0.61) % 1, h3: (s * 0.13) % 1 };
    stuckPose(cam, { x: 300 + s, y: 500 + s }, lean, st);
    const tl = st.tip[2] + st.dir[2] * st.len;
    if (!(st.dir[2] > 0.9 && st.dir[1] < 0 && tl > 0.8 * st.len && st.tip[2] <= 0 && fin3(st.tip))) stuckOk = false;
  }
  check(`${name}: a dart in the board points out toward the eye, its tail a little up, its point in the board`, stuckOk);

  // The flight: from the held dart's tip to the landing point, ending in the stuck pose, shrinking with distance.
  const f = { x0: g.pad.cx + 40, y0: g.pad.cy - 60, x: g.bx + 70, y: g.by - 120 };
  const lean = { h1: 0.3, h2: 0.7, h3: 0.45 };
  const a = makeDart();
  const b = makeDart();
  flightPose(cam, f, 0, lean, a);
  heldPose(cam, f.x0, f.y0, f.x, f.y, b);
  check(`${name}: the flight starts where the dart was held`, Math.hypot(a.tip[0] - b.tip[0], a.tip[1] - b.tip[1], a.tip[2] - b.tip[2]) < 1e-6 && Math.hypot(a.dir[0] - b.dir[0], a.dir[1] - b.dir[1], a.dir[2] - b.dir[2]) < 1e-6);
  flightPose(cam, f, 1, lean, a);
  stuckPose(cam, f, lean, b);
  check(`${name}: the flight ends in the pose the dart keeps in the board`, Math.hypot(a.tip[0] - b.tip[0], a.tip[1] - b.tip[1], a.tip[2] - b.tip[2]) < 1e-6 && Math.hypot(a.dir[0] - b.dir[0], a.dir[1] - b.dir[1], a.dir[2] - b.dir[2]) < 1e-6 && near(((a.roll - b.roll) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI), 0, 1e-6));
  const pe = project(cam, b.tip);
  check(`${name}: and its point goes in where the table says it lands`, Math.hypot(project(cam, [f.x, f.y, 0]).x - f.x, project(cam, [f.x, f.y, 0]).y - f.y) < 1e-9 && Math.hypot(pe.x - f.x, pe.y - f.y) < 0.05 * g.Rd);
  let shrink = true;
  let lastK = Infinity;
  let arc = 0;
  for (let i = 0; i <= 40; i++) {
    flightPose(cam, f, i / 40, lean, a);
    const p = project(cam, a.tip);
    if (!(p.k <= lastK + 1e-9) || !fin3(a.tip) || !fin3(a.dir)) shrink = false;
    lastK = p.k;
    // height over the straight line in space
    flightPose(cam, f, 0, lean, b);
    const t0 = b.tip.slice();
    stuckPose(cam, f, lean, b);
    const ly = t0[1] + (b.tip[1] - t0[1]) * (i / 40);
    arc = Math.max(arc, ly - a.tip[1]);
  }
  check(`${name}: in the air the dart only gets smaller (it goes away from the eye)`, shrink);
  check(`${name}: it flies on an arc that rises above the straight line`, arc > 0.02 * cam.D, arc.toFixed(1));

  // The pull: out of the board, down across the seam toward the thrower, bigger, then gone.
  const pl = makeDart();
  const pts = [];
  let gone = false;
  for (let t = 0; t <= 1000; t += 50) {
    stuckPose(cam, { x: g.bx, y: g.by - 150 }, lean, pl);
    const on = pullPose(cam, 0, 1, { t, dur: 1000 }, g.pad.cx, g.pad.cy, pl);
    if (!on) gone = true;
    else pts.push(project(cam, pl.tip));
  }
  const first = pts[0];
  const last = pts[pts.length - 1];
  check(`${name}: a pulled dart comes toward the thrower (larger) and down onto their screen, then is gone`, last.k > 1.6 * first.k && last.y > g.H + g.G && gone);
  shelfPose(cam, { x: g.cx, y: g.floorY }, lean, g.floorY, g.W, pl);
  check(`${name}: a bounced dart lies on the shelf, inside the screen`, fin3(pl.tip) && near(pl.dir[1], 0, 1e-9) && pl.tip[0] >= 0 && pl.tip[0] <= g.W);
}

// No hand is drawn (the owner's verdict of 2026-12-19): nothing in fpscene.js or view-fp3d.js offers one
{
  const fs = await import('../public/recroom/games/darts/fpscene.js');
  const v3 = await import('../public/recroom/games/darts/view-fp3d.js');
  const bad = (m) => Object.keys(m).filter((k) => /hand|elbow|sle{2}ve|skin/i.test(k));
  check('no hand in fpscene.js or view-fp3d.js: no export named for a hand or its parts', bad(fs).length === 0 && bad(v3).length === 0, [...bad(fs), ...bad(v3)].join(','));
  const d0 = fs.makeDart();
  check('a dart to draw carries no hand pose (no hand, open, snap, tilt, curl or elbow)', !['hand', 'open', 'snap', 'tilt', 'curl', 'elbow'].some((k) => k in d0));
  check('FP names no hand number', !Object.keys(fs.FP).some((k) => /hand/i.test(k)));
}
check('restDir is a unit vector', (() => {
  const v = restDir({ h1: 0.9, h2: 0.1, h3: 0 });
  return near(Math.hypot(v[0], v[1], v[2]), 1, 1e-12);
})());

console.log(`\n${failed === 0 ? 'all ok' : `${failed} FAILED`} (${total} checks)`);
process.exit(failed ? 1 : 0);
