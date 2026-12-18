// Headless test for the first-person bowling camera (games/bowling/camera3d.js) on the long 3D lane.
// Run: node tools/recroom-bowling3d-cam-test.mjs   (exit 1 on a failure, summary line last)
import { TUNING, sanitizeTuning, bowlingGeometry3d, isOneIpad, LANE3D } from '../public/recroom/games/bowling/tuning.js';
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
const KS = [2.5, LANE3D.k, 3.5].filter((k, i, a) => a.indexOf(k) === i);


// The ball return: every ball, the housing and each ball's touch target are whole on the screen, 8 px in,
// and the targets are 44 px across at least and do not overlap (play.js slotAt reaches half the gap).
function rackChecks(tag, geo, c, w, bottom, top) {
  const z = 1.5 * geo.r;
  const n = geo.rackSlots.length;
  let prev = null;
  geo.rackSlots.forEach((s, i) => {
    const a = pt(c, s.x, s.y, z);
    const e = pt(c, s.x + geo.r, s.y, z);
    const rr = Math.abs(e.u - a.u);
    check(a.u + rr <= w - 8 && a.u - rr >= 8 && a.v + rr <= bottom - 8 && a.v - rr >= top, `${tag}: rack ball ${i} is whole on the bowler's screen, 8 px in`);
    // play.js slotAt: under half the gap to the nearer neighbour
    const reach = 0.49 * Math.min(i + 1 < n ? s.y - geo.rackSlots[i + 1].y : 1e9, i > 0 ? geo.rackSlots[i - 1].y - s.y : 1e9);
    const u0 = pt(c, s.x - reach, s.y, z).u;
    const u1 = pt(c, s.x + reach, s.y, z).u;
    const v0 = pt(c, s.x, s.y - reach, z).v;
    const v1 = pt(c, s.x, s.y + reach, z).v;
    check(u1 - u0 >= 44 && v1 - v0 >= 44, `${tag}: rack ball ${i}'s touch target is ${(u1 - u0).toFixed(0)} by ${(v1 - v0).toFixed(0)} px (at least 44)`);
    if (prev) check(prev.v0 >= v1 - 1e-6, `${tag}: rack ball ${i}'s target does not overlap the next (${(prev.v0 - v1).toFixed(1)} px)`);
    prev = { v0 };
  });
  const r = geo.r;
  check(geo.ret.y0 - 2.1 * r >= geo.foulY, `${tag}: the hood's far end is at or behind the foul line (${((geo.ret.y0 - 2.1 * r - geo.foulY) / r).toFixed(2)} ball radii)`);
  check(geo.rackSlots.every((s) => s.y - r >= geo.foulY), `${tag}: every rack ball is behind the foul line`);
  const rx = geo.rackSlots[0].x;
  const y1 = geo.rackSlots[0].y + 1.6 * r;
  const hw = 1.32 * r;
  for (const [x, z2] of [[rx - hw, 0], [rx + hw, 0], [rx + hw, 0.5 * r]]) {
    const p = pt(c, x, y1, z2);
    check(p.u <= w - 8 && p.v <= bottom - 8, `${tag}: the rack's housing is whole on the screen, 8 px in`);
  }
}

// ---- two iPads: the iPads the game runs on, gaps from nothing to a thick bezel, the whole range of k
const DUO = [];
for (const [W, H] of [[744, 1133], [820, 1180], [768, 1024], [1024, 1366]]) {
  for (const G of [0, 40, 83]) DUO.push({ W, H, G });
}
let minPin = 1;
for (const k of KS) {
  for (const cfg of DUO) {
    const geo = bowlingGeometry3d(cfg, tune, k);
    const pic = pictureOf(geo, 'host', cfg.W, cfg.H);
    const c = cam(geo, pic, VIEW3D.duo);
    const tag = `duo k=${k} ${cfg.W}x${cfg.H} G=${cfg.G}`;
    check(pic.L === 2 * cfg.H + cfg.G && pic.W === cfg.W, `${tag}: the picture is the two screens and the gap`);
    check(Number.isFinite(c.F) && c.F > 0 && Number.isFinite(c.ez) && c.ez > 0, `${tag}: a valid camera above the floor`);
    const deg = (c.pitch * 180) / Math.PI;
    check(deg > 8 && deg < 40, `${tag}: pitch ${deg.toFixed(1)} degrees is a bowler's view`);
    // the two pinned rows: the foul line on the bowler's iPad, the head pin on the far one
    const foul = pt(c, geo.cx, geo.foulY, 0);
    const head = pt(c, geo.cx, geo.headY, 0);
    check(near(foul.v, cfg.H + cfg.G + VIEW3D.duo.foulF * cfg.H, 1e-3), `${tag}: the foul line is pinned`);
    check(near(head.v, VIEW3D.duo.headF * cfg.H, 1e-3), `${tag}: the head pin is pinned`);
    check(foul.v > cfg.H + cfg.G, `${tag}: the foul line is on the bowler's iPad`);
    check(head.v < cfg.H, `${tag}: the pins are on the far iPad`);
    check(near(head.u, cfg.W / 2, 0.02 * cfg.W), `${tag}: the head pin is in the middle of the far screen (${(head.u / cfg.W).toFixed(2)})`);
    // the lane runs straight across the seam: three points down the lane's edge are on one line
    for (const ex of [geo.x0, geo.x1]) {
      const a = pt(c, ex, geo.headY, 0);
      const b = pt(c, ex, (geo.headY + geo.foulY) / 2, 0);
      const d = pt(c, ex, geo.foulY, 0);
      const cross = (b.u - a.u) * (d.v - a.v) - (b.v - a.v) * (d.u - a.u);
      check(Math.abs(cross) < 1e-6 * Math.hypot(d.u - a.u, d.v - a.v) * 1000, `${tag}: a lane edge is a straight line through the seam`);
      check(b.u > 0 && b.u < cfg.W, `${tag}: the lane edge stays on the picture at the seam`);
      check(d.u > -0.1 * cfg.W && d.u < 1.1 * cfg.W, `${tag}: the lane's edge at the foul line is on (or just at) the picture`);
    }
    // a pin is big enough to read on its iPad: at least 6.3 percent of the screen's height (the shipped k)
    const top = pt(c, geo.cx, geo.headY, geo.ph);
    const pin = (head.v - top.v) / cfg.H;
    const ship = k === LANE3D.k;
    if (ship) minPin = Math.min(minPin, pin);
    check(pin > (ship ? 0.063 : 0.05), `${tag}: the head pin is ${(pin * 100).toFixed(1)} percent of the screen`);
    // the lane runs away fast: its width at the head pin over its width at the foul line is 0.42 to 0.48
    const lwAt = (y) => pt(c, geo.x1, y, 0).u - pt(c, geo.x0, y, 0).u;
    const taper = lwAt(geo.headY) / lwAt(geo.foulY);
    if (ship) check(taper >= 0.42 - 1e-6 && taper <= 0.48 + 1e-6, `${tag}: the taper is ${taper.toFixed(3)} (0.42 to 0.48)`);
    // and the lane's centre line is almost upright on the glass (the classic's is dead upright)
    const lean = (Math.atan2(foul.u - head.u, foul.v - head.v) * 180) / Math.PI;
    check(Math.abs(lean) <= 2.5, `${tag}: the lane leans ${lean.toFixed(2)} degrees (at most 2.5)`);
    // the back row stands under the scoreboard and the masking units (the top quarter of the far screen)
    const back = pt(c, geo.cx, geo.pins[geo.pins.length - 1].y, geo.ph);
    check(back.v > 0.27 * cfg.H, `${tag}: the back pins' tops (${(back.v / cfg.H).toFixed(2)} H) leave room for the scoreboard`);
    // room to throw (at 820 by 1180: 470 below the foul line, 250 from the hand to it; the same proportions elsewhere)
    const bottom = pic.L;
    const hand = pt(c, geo.homeX, geo.homeY, 1.9 * geo.r);
    const ball = pt(c, geo.homeX + geo.r, geo.homeY, 1.9 * geo.r);
    const hr = Math.abs(ball.u - hand.u);
    if (ship) {
      check(bottom - foul.v >= (470 * cfg.H) / 1180, `${tag}: ${(bottom - foul.v).toFixed(0)} px from the foul line to the bottom edge`);
      check(hand.v - foul.v >= (250 * cfg.H) / 1180, `${tag}: ${(hand.v - foul.v).toFixed(0)} px from the hand's home to the foul line`);
    }
    if (ship && !isOneIpad(cfg)) check(hand.v > cfg.H + cfg.G && hand.v + hr < bottom - 8, `${tag}: a ball in the hand is whole on the bowler's iPad, 8 px in`);
    check(hr > 18, `${tag}: the ball in the hand is large (${hr.toFixed(0)} px radius)`);
    if (ship && !isOneIpad(cfg)) rackChecks(tag, geo, c, pic.W, bottom, cfg.H + cfg.G);
  }
}
console.log(`duo: the smallest head pin is ${(minPin * 100).toFixed(1)} percent of its screen`);

// ---- round trips, at every height, every size, wide gaps too (150 and 300 px must still be valid)
const ALL = [...DUO, { W: 820, H: 1180, G: 150 }, { W: 820, H: 1180, G: 300 }];
for (const cfg of ALL) {
  const geo = bowlingGeometry3d(cfg, tune);
  const sz = worldSizes(geo);
  const pic = pictureOf(geo, 'host', cfg.W, cfg.H);
  const c = cam(geo, pic, VIEW3D.duo);
  check(Number.isFinite(c.ez) && c.ez > 0 && Number.isFinite(c.F), `round trip ${cfg.W}x${cfg.H} G=${cfg.G}: the camera is valid`);
  let worst = 0;
  for (const z of [0, sz.laneZ, sz.handZ, sz.rackZ]) {
    for (let i = 0; i < 80; i++) {
      const x = geo.gx0 + ((i * 37) % 100) / 100 * (geo.gx1 - geo.gx0);
      const y = geo.maskY + (((i * 61) % 100) / 100) * (geo.L - geo.maskY);
      const p = pt(c, x, y, z);
      const q = pictureToLane(c, p.u, p.v, { x: 0, y: 0, ok: false }, z);
      if (!q.ok) worst = 1e9;
      worst = Math.max(worst, Math.hypot(q.x - x, q.y - y));
    }
  }
  check(worst < 1e-4, `round trip ${cfg.W}x${cfg.H} G=${cfg.G}: picture to lane is the exact inverse (worst ${worst.toExponential(1)} px)`);
}

// ---- one iPad: the picture is the screen; the whole lane, hand to scoreboard, on it
let minSolo = 1;
for (const k of KS) {
  for (const [w, h] of [[744, 1133], [820, 1180], [1024, 1366], [410, 590], [390, 844], [1180, 820], [1024, 768]]) {
    const geo = bowlingGeometry3d({ W: (h * 820) / 1180, H: h, G: 0 }, tune, k);
    const pic = pictureOf(geo, 'solo', w, h);
    const c = cam(geo, pic, VIEW3D.solo);
    const tag = `solo k=${k} ${w}x${h}`;
    check(pic.W === w && pic.L === h && pic.solo, `${tag}: the picture is the screen`);
    check(Number.isFinite(c.F) && c.ez > 0, `${tag}: a valid camera`);
    const head = pt(c, geo.cx, geo.headY, 0);
    const foul = pt(c, geo.cx, geo.foulY, 0);
    check(near(head.v, VIEW3D.solo.headF * h, 1e-3), `${tag}: the head pin is pinned`);
    check(near(foul.v, VIEW3D.solo.foulF * h, 1e-3), `${tag}: the foul line is pinned`);
    const top = pt(c, geo.cx, geo.headY, geo.ph);
    const pin = (head.v - top.v) / h;
    const portrait = h > w;
    if (portrait && w >= 700) {
      const ship = k === LANE3D.k;
      if (ship) minSolo = Math.min(minSolo, pin);
      check(pin > (ship ? 0.05 : 0.04), `${tag}: the head pin is ${(pin * 100).toFixed(1)} percent of the screen`);
      const lwAt = (y) => pt(c, geo.x1, y, 0).u - pt(c, geo.x0, y, 0).u;
      const taper = lwAt(geo.headY) / lwAt(geo.foulY);
      if (ship) check(taper >= 0.4 - 1e-6 && taper <= 0.48 + 1e-6, `${tag}: the taper is ${taper.toFixed(3)} (0.40 to 0.48)`);
      const lean = (Math.atan2(foul.u - head.u, foul.v - head.v) * 180) / Math.PI;
      check(Math.abs(lean) <= 2.5, `${tag}: the lane leans ${lean.toFixed(2)} degrees (at most 2.5)`);
      const hand = pt(c, geo.homeX, geo.homeY, 1.9 * geo.r);
      const hr = Math.abs(pt(c, geo.homeX + geo.r, geo.homeY, 1.9 * geo.r).u - hand.u);
      if (ship) {
        check(h - foul.v >= (300 * h) / 1180, `${tag}: ${(h - foul.v).toFixed(0)} px from the foul line to the bottom edge`);
        check(hand.v - foul.v >= (170 * h) / 1180, `${tag}: ${(hand.v - foul.v).toFixed(0)} px from the hand's home to the foul line`);
      }
      if (ship) check(hand.v > foul.v && hand.v + hr < h - 8, `${tag}: a ball in the hand is whole on the screen, 8 px in`);
      if (ship) rackChecks(tag, geo, c, w, h, 0);
    }
    let worst = 0;
    for (let i = 0; i < 60; i++) {
      const x = geo.gx0 + ((i * 29) % 100) / 100 * (geo.gx1 - geo.gx0);
      const y = geo.maskY + (((i * 53) % 100) / 100) * (geo.L - geo.maskY);
      const p = pt(c, x, y, 0);
      const q = pictureToLane(c, p.u, p.v, { x: 0, y: 0, ok: false }, 0);
      worst = Math.max(worst, Math.hypot(q.x - x, q.y - y));
    }
    check(worst < 1e-4, `${tag}: round trip is exact (worst ${worst.toExponential(1)})`);
    const lw = pt(c, geo.x1, geo.foulY, 0).u - pt(c, geo.x0, geo.foulY, 0).u;
    check(lw > 0.2 * Math.min(w, h * 0.6944), `${tag}: the lane is wide enough at the foul line (${lw.toFixed(0)} px)`);
  }
}
console.log(`solo: the smallest head pin on a portrait iPad is ${(minSolo * 100).toFixed(1)} percent of the screen`);

// ---- the same cfg on both iPads gives the same camera (it is a pure function of the cfg)
{
  const cfg = { W: 820, H: 1180, G: 83 };
  const geo = bowlingGeometry3d(cfg, tune);
  const a = cam(geo, pictureOf(geo, 'host', 820, 1180), VIEW3D.duo);
  const b = cam(bowlingGeometry3d(cfg, tune), pictureOf(geo, 'guest', 820, 1180), VIEW3D.duo);
  const same = ['F', 'ex', 'ey', 'ez', 'pitch', 'cx'].every((k) => a[k] === b[k]);
  check(same, 'host and guest build the identical camera from the same cfg');
}

console.log(`recroom-bowling3d-cam-test: ${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ''}`);
process.exit(failures ? 1 : 0);
