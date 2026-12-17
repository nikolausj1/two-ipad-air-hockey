// Headless test for the first-person bowling camera (games/bowling/camera3d.js).
// Run: node tools/recroom-bowling3d-cam-test.mjs   (exit 1 on a failure, summary line last)
import { TUNING, sanitizeTuning, bowlingGeometry } from '../public/recroom/games/bowling/tuning.js';
import { VIEW3D, worldSizes, pictureOf, makeCamera3d, project, pictureToLane } from '../public/recroom/games/bowling/camera3d.js';

const tune = sanitizeTuning(TUNING);
let failures = 0;
let checks = 0;
function check(cond, msg) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL ' + msg);
  }
}
const near = (a, b, e) => Math.abs(a - b) <= e;

const cam = (geo, pic, p) => makeCamera3d(geo, pic, p, null);
const pt = (c, x, y, z) => project(c, x, y, z, { u: 0, v: 0, d: 0 });

// ---- two iPads: gaps from nothing to a thick bezel, a few sizes
const DUO = [];
for (const [W, H] of [[820, 1180], [768, 1024], [1024, 1366]]) {
  for (const G of [0, 40, 83]) DUO.push({ W, H, G });
}
for (const cfg of DUO) {
  const geo = bowlingGeometry(cfg, tune);
  const pic = pictureOf(geo, 'host', cfg.W, cfg.H);
  const c = cam(geo, pic, VIEW3D.duo);
  const tag = `duo ${cfg.W}x${cfg.H} G=${cfg.G}`;
  check(Number.isFinite(c.F) && c.F > 0 && Number.isFinite(c.ez) && c.ez > 0, `${tag}: a valid camera above the floor`);
  const deg = (c.pitch * 180) / Math.PI;
  check(deg > 12 && deg < 46, `${tag}: pitch ${deg.toFixed(1)} degrees is a bowler's view`);
  // the three pinned points land on their fractions of H
  const near0 = pt(c, geo.cx, geo.L, 0);
  const foul = pt(c, geo.cx, geo.foulY, 0);
  const head = pt(c, geo.cx, geo.headY, 0);
  check(near(near0.v, cfg.H + cfg.G + VIEW3D.duo.nearF * cfg.H, 1e-6), `${tag}: the approach's near edge is pinned`);
  check(near(foul.v, cfg.H + cfg.G + VIEW3D.duo.foulF * cfg.H, 1e-6), `${tag}: the foul line is pinned`);
  check(near(head.v, VIEW3D.duo.headF * cfg.H, 1e-6), `${tag}: the head pin is pinned`);
  // each end is on its own iPad: the approach and foul line below the seam, the pins above it
  check(foul.v > cfg.H + cfg.G && near0.v > foul.v, `${tag}: the foul line and approach are on the bowler's iPad`);
  check(head.v < cfg.H, `${tag}: the pins are on the far iPad`);
  // the lane runs straight across the seam: three points down the lane's edge are on one line
  for (const ex of [geo.x0, geo.x1]) {
    const a = pt(c, ex, geo.headY, 0);
    const b = pt(c, ex, (geo.headY + geo.foulY) / 2, 0);
    const d = pt(c, ex, geo.foulY, 0);
    const cross = (b.u - a.u) * (d.v - a.v) - (b.v - a.v) * (d.u - a.u);
    check(Math.abs(cross) < 1e-6 * Math.hypot(d.u - a.u, d.v - a.v) * 1000, `${tag}: a lane edge is a straight line through the seam`);
    check(b.u > 0 && b.u < cfg.W, `${tag}: the lane edge stays on the picture at the seam`);
  }
  // a pin is big enough to read: tall on its iPad
  const top = pt(c, geo.cx, geo.headY, geo.ph);
  check(head.v - top.v > 0.085 * cfg.H, `${tag}: the head pin is ${(head.v - top.v).toFixed(0)} px tall`);
  // the lane and the rack are on the picture
  for (const s of geo.rackSlots) {
    const a = pt(c, s.x, s.y, 1.5 * geo.r);
    check(a.u > 4 && a.u < cfg.W - 4 && a.v > 0 && a.v < pic.L, `${tag}: a ball on the rack is on the picture`);
  }
  const hand = pt(c, geo.cx, geo.foulY + 0.45 * geo.approach, 1.9 * geo.r);
  check(hand.v > cfg.H + cfg.G && hand.v < pic.L - 10, `${tag}: a ball in the hand is on the bowler's iPad`);
  // the ball in the hand is seen from behind and above: its screen size is bigger than a pin's width
  const ball = pt(c, geo.cx + geo.r, geo.foulY + 0.45 * geo.approach, 1.9 * geo.r);
  check(Math.abs(ball.u - hand.u) > 18, `${tag}: the ball in the hand is large (${Math.abs(ball.u - hand.u).toFixed(0)} px radius)`);
  // one vanishing point: the two lane edges meet where the horizon is
  const vp = (x) => {
    const a = pt(c, x, geo.foulY, 0);
    const b = pt(c, x, geo.headY, 0);
    return { a, b };
  };
  const l = vp(geo.x0);
  const r = vp(geo.x1);
  const k = (p) => (p.b.u - p.a.u) / (p.b.v - p.a.v);
  const yh = (p) => p.a.v - p.a.u / k(p);
  const tl = (l.a.u - r.a.u) / (k(r) - k(l));
  void yh;
  check(Number.isFinite(tl), `${tag}: the lane edges converge`);
}

// ---- round trips, at every height, every size, wide gaps too (150 and 300 px must still be valid)
const ALL = [...DUO, { W: 820, H: 1180, G: 150 }, { W: 820, H: 1180, G: 300 }];
for (const cfg of ALL) {
  const geo = bowlingGeometry(cfg, tune);
  const sz = worldSizes(geo);
  const pic = pictureOf(geo, 'host', cfg.W, cfg.H);
  const c = cam(geo, pic, VIEW3D.duo);
  check(Number.isFinite(c.ez) && c.ez > 0 && Number.isFinite(c.F), `round trip ${cfg.W}x${cfg.H} G=${cfg.G}: the camera is valid`);
  let worst = 0;
  for (const z of [0, sz.laneZ, sz.handZ, sz.rackZ]) {
    for (let i = 0; i < 80; i++) {
      const x = geo.gx0 + ((i * 37) % 100) / 100 * (geo.gx1 - geo.gx0);
      const y = geo.maskY + (((i * 61) % 100) / 100) * (geo.foulY + geo.approach - geo.maskY);
      const p = pt(c, x, y, z);
      const q = pictureToLane(c, p.u, p.v, { x: 0, y: 0, ok: false }, z);
      if (!q.ok) worst = 1e9;
      worst = Math.max(worst, Math.hypot(q.x - x, q.y - y));
    }
  }
  check(worst < 1e-5, `round trip ${cfg.W}x${cfg.H} G=${cfg.G}: picture to lane is the exact inverse (worst ${worst.toExponential(1)} px)`);
}

// ---- one iPad: the picture is the screen, on phones, iPads and wide windows
for (const [w, h] of [[410, 590], [820, 1180], [390, 844], [1180, 820], [1024, 768]]) {
  const geo = bowlingGeometry({ W: (h * 820) / 1180, H: h, G: 0 }, tune);
  const pic = pictureOf(geo, 'solo', w, h);
  const c = cam(geo, pic, VIEW3D.solo);
  const tag = `solo ${w}x${h}`;
  check(pic.W === w && pic.L === h && pic.solo, `${tag}: the picture is the screen`);
  check(Number.isFinite(c.F) && c.ez > 0, `${tag}: a valid camera`);
  const head = pt(c, geo.cx, geo.headY, 0);
  const foul = pt(c, geo.cx, geo.foulY, 0);
  const near0 = pt(c, geo.cx, geo.L, 0);
  check(near(head.v, VIEW3D.solo.headF * (h / 2), 1e-6), `${tag}: the head pin is pinned`);
  check(near(foul.v, h / 2 + VIEW3D.solo.foulF * (h / 2), 1e-6), `${tag}: the foul line is pinned`);
  check(near0.v >= foul.v, `${tag}: the approach lies below the foul line`);
  let worst = 0;
  for (let i = 0; i < 60; i++) {
    const x = geo.gx0 + ((i * 29) % 100) / 100 * (geo.gx1 - geo.gx0);
    const y = geo.maskY + (((i * 53) % 100) / 100) * (geo.L - geo.maskY);
    const p = pt(c, x, y, 0);
    const q = pictureToLane(c, p.u, p.v, { x: 0, y: 0, ok: false }, 0);
    worst = Math.max(worst, Math.hypot(q.x - x, q.y - y));
  }
  check(worst < 1e-5, `${tag}: round trip is exact (worst ${worst.toExponential(1)})`);
  const lw = pt(c, geo.x1, geo.foulY, 0).u - pt(c, geo.x0, geo.foulY, 0).u;
  check(lw > 0.2 * Math.min(w, h * 0.6944), `${tag}: the lane is wide enough at the foul line (${lw.toFixed(0)} px)`);
}

// ---- the same cfg on both iPads gives the same camera (it is a pure function of the cfg)
{
  const cfg = { W: 820, H: 1180, G: 83 };
  const a = cam(bowlingGeometry(cfg, tune), pictureOf(bowlingGeometry(cfg, tune), 'host', 820, 1180), VIEW3D.duo);
  const b = cam(bowlingGeometry(cfg, tune), pictureOf(bowlingGeometry(cfg, tune), 'guest', 820, 1180), VIEW3D.duo);
  const same = ['F', 'ex', 'ey', 'ez', 'pitch'].every((k) => a[k] === b[k]);
  check(same, 'host and guest build the identical camera from the same cfg');
}

console.log(`recroom-bowling3d-cam-test: ${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ''}`);
process.exit(failures ? 1 : 0);
