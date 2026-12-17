// Headless test for games/shuffleboard/camera3d.js (and the screen maps it relies on in lane.js).
// Run: node tools/recroom-shuffle3d-test.mjs

import { laneGeometry, TUNING } from '../public/recroom/tuning.js';
import { createLane } from '../public/recroom/lane.js';
import { VIEW3D, makeCamera3d, project, pictureToLane, liftOf, alongRay, worldSizes } from '../public/recroom/games/shuffleboard/camera3d.js';

let fails = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : detail ? '  (' + detail + ')' : ''}`);
  if (!ok) fails++;
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

const sizes = [];
for (const G of [0, 40, 83, 150]) sizes.push({ W: 820, H: 1180, G });
sizes.push({ W: 390, H: 422, G: 0 });
const P = { u: 0, v: 0, d: 0 };

for (const cfg of sizes) {
  const tag = `${cfg.W}x${cfg.H} G${cfg.G}`;
  const g = laneGeometry(cfg, TUNING);
  const cam = makeCamera3d(g, 0);
  const p = (x, y, z = 0) => project(cam, x, y, z, { u: 0, v: 0, d: 0 });
  const mid = cfg.W / 2;
  // pins
  check(`${tag}: near end lands at nearV`, near(p(mid, g.y1).v, VIEW3D.nearV * g.L, 0.01));
  check(`${tag}: far foul line lands at foulV of H`, near(p(mid, g.farFoulY).v, VIEW3D.foulV * cfg.H, 0.01));
  const wn = p(g.x1, g.y1).u - p(g.x0, g.y1).u;
  const wf = p(g.x1, g.y0).u - p(g.x0, g.y0).u;
  check(`${tag}: near end is nearWidth of W`, near(wn, VIEW3D.nearWidth * cfg.W, 0.01));
  check(`${tag}: far end ${(wf / wn).toFixed(2)} of the near end`, wf / wn > 0.45 && wf / wn < 0.55);
  // far foul line on the far iPad: above the seam (v = H), puck's depth included
  const rPx = (g.r * cam.F) / p(mid, g.farFoulY).d;
  check(`${tag}: a puck on the far foul line is on the far iPad`, p(mid, g.farFoulY).v + rPx < cfg.H);
  // everything on the board is in front of the camera, at every lift
  let front = true;
  for (let l = 0; l <= 1.001; l += 0.1) {
    const c = makeCamera3d(g, Math.min(1, l));
    for (const [x, y] of [[0, 0], [cfg.W, 0], [0, g.L], [cfg.W, g.L]]) if (!(project(c, x, y, 0, P).d > 0)) front = false;
  }
  check(`${tag}: the lane is in front of the camera at every lift`, front);
  // round trips
  let worst = 0;
  for (const lift of [0, 0.25, 0.5, 0.75, 1]) {
    const c = makeCamera3d(g, lift);
    for (let i = 0; i <= 8; i++) {
      for (let j = 0; j <= 8; j++) {
        const x = g.x0 + ((g.x1 - g.x0) * i) / 8;
        const y = g.y0 + ((g.y1 - g.y0) * j) / 8;
        for (const z of [0, worldSizes(g).touchZ]) {
          const q = project(c, x, y, z, P);
          const b = pictureToLane(c, q.u, q.v, { x: 0, y: 0, ok: false }, z);
          worst = Math.max(worst, Math.hypot(b.x - x, b.y - y));
        }
      }
    }
  }
  check(`${tag}: pictureToLane(project(p)) round-trips (worst ${worst.toExponential(1)} px)`, worst < 1e-3);
  // lift 1 is the 2D mapping
  const c1 = makeCamera3d(g, 1);
  let w1 = 0;
  for (let i = 0; i <= 10; i++) for (let j = 0; j <= 10; j++) {
    const x = (cfg.W * i) / 10;
    const y = (g.L * j) / 10;
    const q = project(c1, x, y, 0, P);
    w1 = Math.max(w1, Math.hypot(q.u - x, q.v - y));
  }
  check(`${tag}: lift 1 matches the 2D lane mapping (worst ${w1.toExponential(1)} px)`, w1 < 0.5);
  // a thing moved along the eye ray stays under the finger
  const zt = worldSizes(g).touchZ;
  const ray = alongRay(cam, 300, g.nearFoulY + 20, zt, g.r * 1.25, { x: 0, y: 0 });
  const a = project(cam, 300, g.nearFoulY + 20, zt, { u: 0, v: 0, d: 0 });
  const b = project(cam, ray.x, ray.y, g.r * 1.25, { u: 0, v: 0, d: 0 });
  check(`${tag}: alongRay keeps the same picture point`, near(a.u, b.u, 1e-6) && near(a.v, b.v, 1e-6));
}

// the sizes: a held puck stays on the board, the finger's plane is the top of a puck
for (const cfg of sizes) {
  const g = laneGeometry(cfg, TUNING);
  const z = worldSizes(g);
  check(`${cfg.W}x${cfg.H}: touchZ is puckH, liftZ is 0, the gutter is deeper than a puck is tall`, z.touchZ === z.puckH && z.liftZ === 0 && z.gutterD > z.puckH);
}

// lift of the turn
check('lift is 0 at angle 0 and pi, exactly', liftOf(0) === 0 && liftOf(Math.PI) === 0 && liftOf(2 * Math.PI) === 0 && liftOf(-Math.PI) === 0);
let sym = true;
for (let q = 0.01; q < 1; q += 0.03) {
  if (!near(liftOf(q * Math.PI), liftOf((1 - q) * Math.PI), 1e-9)) sym = false;
  if (!near(liftOf(q * Math.PI), liftOf(Math.PI + q * Math.PI), 1e-9)) sym = false;
}
check('lift is symmetric through each half turn and the same for 0 to pi and pi to 2pi', sym);
check('lift is 1 in the middle of the turn', near(liftOf(Math.PI / 2), 1));

// host and guest agree along the seam: a picture point on the host's top row and the same point on the guest's
// edge at the seam are at the same physical x (the guest iPad is turned half a turn), at every table angle
for (const cfg of sizes.slice(0, 4)) {
  const host = createLane(cfg);
  const guest = createLane(cfg);
  host.setView('host', 820, 1180);
  guest.setView('guest', 820, 1180);
  let worst = 0;
  for (const ang of [0, 1, Math.PI]) {
    host.setAngle(ang);
    guest.setAngle(ang);
    for (let u = 100; u < 800; u += 140) {
      // the same picture column on the host's top edge and the guest's edge at the seam, as lane points
      const hl = host.roomToLane(u, cfg.H + cfg.G, { x: 0, y: 0 });
      const gl = guest.roomToLane(u, cfg.H, { x: 0, y: 0 });
      const hs = host.laneToScreen(hl.x, hl.y, { x: 0, y: 0 });
      const gs = guest.laneToScreen(gl.x, gl.y, { x: 0, y: 0 });
      worst = Math.max(worst, Math.abs(hs.y), Math.abs(gs.y), Math.abs(hs.x + gs.x - 820));
    }
  }
  check(`G${cfg.G}: host and guest screens meet along the seam (worst ${worst.toFixed(3)})`, worst < 1e-6);
}

// screenToLane inverts laneToScreen, for each role and at angle 0 and pi (same code as view3d.js)
for (const role of ['host', 'guest', 'solo']) {
  for (const ang of [0, Math.PI]) {
    const cfg = role === 'solo' ? { W: 390, H: 422, G: 0 } : { W: 820, H: 1180, G: 83 };
    const g = laneGeometry(cfg, TUNING);
    const lane = createLane(cfg);
    lane.setAngle(ang);
    const cw = role === 'solo' ? 390 : 820;
    const ch = role === 'solo' ? 844 : 1180;
    lane.setView(role, cw, ch);
    const cam = makeCamera3d(g, 0);
    const touchZ = worldSizes(g).touchZ;
    let worst = 0;
    for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) {
      const x = g.x0 + ((g.x1 - g.x0) * i) / 6;
      const y = g.y0 + ((g.y1 - g.y0) * j) / 6;
      const q = project(cam, x, y, touchZ, P);
      const s = lane.laneToScreen(q.u, q.v, { x: 0, y: 0 });
      const rm = lane.screenToLane(s.x, s.y, { x: 0, y: 0 });
      const b = pictureToLane(cam, rm.x, rm.y, { x: 0, y: 0, ok: false }, touchZ);
      worst = Math.max(worst, Math.hypot(b.x - x, b.y - y));
    }
    check(`${role} angle ${ang === 0 ? '0' : 'pi'}: screenToLane inverts laneToScreen (worst ${worst.toExponential(1)})`, worst < 1e-6);
  }
}

// how the flick feels: lane px per screen px along the shot, near the foul line, against overhead
{
  const cfg = { W: 820, H: 1180, G: 83 };
  const g = laneGeometry(cfg, TUNING);
  for (const lift of [0, 1]) {
    const c = makeCamera3d(g, lift);
    const z = worldSizes(g).touchZ;
    const at = (y) => project(c, cfg.W / 2, y, z, { u: 0, v: 0, d: 0 }).v;
    const k = (at(g.nearFoulY + 1) - at(g.nearFoulY - 1)) / 2;
    const kFar = (at(g.farFoulY + 1) - at(g.farFoulY - 1)) / 2;
    console.log(`INFO  lift ${lift}: screen px per lane px along the shot, at the near foul line ${k.toFixed(2)}, at the far foul line ${kFar.toFixed(2)}`);
  }
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
