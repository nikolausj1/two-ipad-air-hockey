// Headless test for public/recroom/lane.js and flick.js (createFlick).
// Run: node tools/recroom-lane-test.mjs

import { createLane } from '../public/recroom/lane.js';
import { createFlick } from '../public/recroom/flick.js';

let fails = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : detail ? '  (' + detail + ')' : ''}`);
  if (!ok) fails++;
}
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// Local geometry with the fields the contract lists for laneGeometry.
const cfg = { W: 810, H: 1080, G: 100 };
const L = 2 * cfg.H + cfg.G;
const r = 0.06 * cfg.W;
const x0 = 0.07 * cfg.W;
const x1 = cfg.W - x0;
const y0 = 0.03 * cfg.H;
const y1 = L - y0;
const geo = {
  ...cfg,
  L,
  r,
  x0,
  x1,
  y0,
  y1,
  nearFoulY: cfg.H + cfg.G + 0.42 * cfg.H,
  farFoulY: cfg.H - 0.05 * cfg.H,
  holdMinX: x0 + r,
  holdMaxX: x1 - r,
  holdMaxY: y1 - r,
};
const tuning = { flickWindowMs: 80, flickGain: 1, maxSpeed: 6000, minShotSpeed: 250 };

const views = [
  ['host', 810, 1080],
  ['host', 405, 540],
  ['guest', 810, 1080],
  ['guest', 600, 800],
  ['solo', 1024, 768],
  ['solo', 500, 1400],
];
const pts = [
  [0, 0],
  [100, 300],
  [405, 1130],
  [700, 2000],
  [810, 2260],
];
const angles = [0, Math.PI, 1.1];

// 1. Round trips
{
  let worst = 0;
  for (const [role, cw, ch] of views) {
    for (const a of angles) {
      const lane = createLane(cfg);
      lane.setView(role, cw, ch);
      lane.setAngle(a);
      for (const [x, y] of pts) {
        const s = lane.laneToScreen(x, y);
        const p = lane.screenToLane(s.x, s.y);
        worst = Math.max(worst, Math.abs(p.x - x), Math.abs(p.y - y));
        const rm = lane.laneToRoom(x, y);
        const q = lane.roomToLane(rm.x, rm.y);
        worst = Math.max(worst, Math.abs(q.x - x), Math.abs(q.y - y));
      }
    }
  }
  check('round trips: screen<->lane, room<->lane, 3 roles x 3 angles', worst < 1e-8, `worst ${worst}`);
}

// 2. Anchors
{
  const lane = createLane(cfg);
  lane.setView('host', 405, 540);
  lane.setAngle(0);
  const s = lane.laneToScreen(cfg.W / 2, L);
  check('host angle 0: lane (W/2, L) at bottom centre of host screen', near(s.x, 202.5) && near(s.y, 540), JSON.stringify(s));
  lane.setView('guest', 600, 800);
  lane.setAngle(Math.PI);
  const g2 = lane.laneToScreen(cfg.W / 2, L);
  check('guest angle pi: lane (W/2, L) at bottom centre of guest screen', near(g2.x, 300) && near(g2.y, cfg.H * (600 / cfg.W), 1e-6), JSON.stringify(g2));
  lane.setView('solo', 1024, 768);
  lane.setAngle(0);
  const k = Math.min(1024 / cfg.W, 768 / L);
  const c = lane.laneToScreen(cfg.W / 2, L / 2);
  const tl = lane.roomToScreen(0, 0);
  const br = lane.roomToScreen(cfg.W, L);
  check(
    'solo: room centred and whole room visible',
    near(c.x, 512) && near(c.y, 384) && tl.x >= 0 && tl.y >= -1e-9 && br.x <= 1024 + 1e-9 && br.y <= 768 + 1e-9 && near(lane.scale, k) && near(tl.x + br.x, 1024) && near(tl.y + br.y, 768),
    JSON.stringify({ c, tl, br }),
  );
}

// 3. Seam
for (const a of [0, Math.PI]) {
  const host = createLane(cfg);
  host.setView('host', 810, 1080);
  host.setAngle(a);
  const guest = createLane(cfg);
  guest.setView('guest', 810, 1080);
  guest.setAngle(a);
  // Lane y at the far edge of each screen: the top (sy = 0) of the host and of the guest.
  const yh = host.screenToLane(405, 0).y;
  const yg = guest.screenToLane(405, 0).y;
  check(`seam gap at angle ${a === 0 ? '0' : 'pi'}: lane y at the two seam edges differ by exactly G`, near(Math.abs(yh - yg), cfg.G), `${yh} ${yg}`);
  // A point moving at constant lane speed from shooter end toward y = 0.
  const v = 1500;
  const dt = 1 / 120;
  let onHost = 0;
  let onGuest = 0;
  let inGap = 0;
  let prev = null;
  let monotone = true;
  const p = { x: 0, y: 0 };
  for (let t = 0; ; t += dt) {
    const y = L - v * t;
    if (y < 0) break;
    const sh = host.laneToScreen(405, y, p);
    const inH = sh.y >= 0 && sh.y <= 1080;
    const sg = guest.laneToScreen(405, y, p);
    const inG = sg.y >= 0 && sg.y <= 1080;
    if (inH && inG) monotone = false;
    if (inH) onHost++;
    else if (inG) onGuest++;
    else inGap++;
    prev = y;
  }
  const expectGap = cfg.G / (v * dt);
  check(
    `moving point at angle ${a === 0 ? '0' : 'pi'}: visible on exactly one screen at a time, gap time matches G`,
    monotone && Math.abs(inGap - expectGap) <= 1.01 && onHost > 0 && onGuest > 0,
    `host ${onHost} guest ${onGuest} gap ${inGap} expect ${expectGap.toFixed(2)}`,
  );
  void prev;
}

// 4. Spin
{
  const lane = createLane(cfg);
  lane.startSpin(0, Math.PI, 1000, 500);
  const t0 = lane.tickSpin(900);
  check('spin: before startMs holds at from and still spinning', lane.angle === 0 && t0 === true && lane.spinning);
  const t1 = lane.tickSpin(1250);
  check('spin: midway strictly between', t1 === true && lane.angle > 0 && lane.angle < Math.PI);
  const mid = lane.angle;
  check('spin: ease in-out midpoint is half way', near(mid, Math.PI / 2, 1e-9));
  const p0 = lane.laneToRoom(200, 700);
  void p0;
  lane.setAngle(0);
  const before = lane.laneToRoom(200, 700);
  lane.startSpin(0, Math.PI, 0, 400);
  lane.tickSpin(399);
  const t2 = lane.tickSpin(400);
  const after = lane.laneToRoom(200, 700);
  check('spin: end lands exactly on pi and spinning goes false', lane.angle === Math.PI && t2 === false && !lane.spinning);
  check(
    'spin: resting lane point ends 180 degrees round the centre',
    near(after.x, cfg.W - before.x, 0) && near(after.y, L - before.y, 0) && near(after.x - cfg.W / 2, -(before.x - cfg.W / 2)) && near(after.y - L / 2, -(before.y - L / 2)),
    JSON.stringify({ before, after }),
  );
  lane.startSpin(Math.PI, 2 * Math.PI, 0, 400);
  lane.tickSpin(1e6);
  check('spin: pi -> 2pi ends exactly 0', lane.angle === 0 && !lane.spinning);
  lane.startSpin(3 * Math.PI, 4 * Math.PI, 0, 400);
  lane.tickSpin(1e6);
  check('spin: 3pi -> 4pi reduces to exactly 0', lane.angle === 0);
  lane.startSpin(0, Math.PI, 0, 400);
  lane.setAngle(0);
  check('setAngle cancels a spin', !lane.spinning && lane.tickSpin(100) === false && lane.angle === 0);
}

// 4b. Same rotational sense on host and guest
{
  const senses = {};
  for (const role of ['host', 'guest']) {
    const lane = createLane(cfg);
    lane.setView(role, 810, 1080);
    const cScreen = lane.roomToScreen(cfg.W / 2, L / 2);
    let prev = null;
    let sign = 0;
    let consistent = true;
    for (let a = 0; a <= Math.PI + 1e-9; a += 0.05) {
      lane.setAngle(a);
      const s = lane.laneToScreen(cfg.W / 2 + 300, L / 2 + 100);
      const v = { x: s.x - cScreen.x, y: s.y - cScreen.y };
      if (prev) {
        const cross = prev.x * v.y - prev.y * v.x;
        const sg = Math.sign(cross);
        if (sign === 0) sign = sg;
        if (sg !== sign || sg === 0) consistent = false;
      }
      prev = v;
    }
    senses[role] = consistent ? sign : 0;
  }
  check('spin sense: host and guest screen paths turn the same way (clockwise on screen)', senses.host === 1 && senses.guest === 1, JSON.stringify(senses));
}

// 5. Canvas transforms agree with the point functions
{
  let worst = 0;
  for (const [role, cw, ch] of views) {
    for (const a of angles) {
      const lane = createLane(cfg);
      lane.setView(role, cw, ch);
      lane.setAngle(a);
      for (const [kind, apply, f] of [
        ['lane', 'applyLaneTransform', 'laneToScreen'],
        ['room', 'applyRoomTransform', 'roomToScreen'],
      ]) {
        let m = null;
        const ctx = { setTransform: (...args) => (m = args) };
        lane[apply](ctx, 2);
        for (const [x, y] of pts) {
          const s = lane[f](x, y);
          const [A, B, C, D, E, F] = m;
          const sx = A * x + C * y + E;
          const sy = B * x + D * y + F;
          worst = Math.max(worst, Math.abs(sx - s.x * 2), Math.abs(sy - s.y * 2));
        }
        void kind;
      }
    }
  }
  check('applyLaneTransform / applyRoomTransform match point functions (dpr 2)', worst < 1e-8, `worst ${worst}`);
}

// 6. Flick
function rig(over = {}) {
  const ev = { holds: [], shots: [], cancels: 0 };
  const f = createFlick({
    geo,
    tuning: { ...tuning, ...over },
    onHold: (x, y) => ev.holds.push([x, y]),
    onShot: (s) => ev.shots.push(s),
    onCancel: () => ev.cancels++,
  });
  return { f, ev };
}
// Straight push: finger at (x, y) moving at (vx, vy) px/s sampled every stepMs for n steps, then up after upDelayMs.
function push(f, { x = 405, y = geo.nearFoulY + 300, vx = 0, vy = 0, stepMs = 16, n = 8, upDelayMs = 4 }) {
  let t = 0;
  f.down(x, y, t);
  for (let i = 0; i < n; i++) {
    t += stepMs;
    f.move(x + vx * (t / 1000), y + vy * (t / 1000), t);
  }
  f.up(t + upDelayMs);
}
const speed = (s) => Math.sqrt(s.vx * s.vx + s.vy * s.vy);

{
  const a = rig();
  push(a.f, { vy: -500 });
  const b = rig();
  push(b.f, { vy: -2000 });
  const sa = a.ev.shots[0];
  const sb = b.ev.shots[0];
  check(
    'flick: slow vs fast push give clearly different speeds (about 500 vs 2000)',
    sa && sb && near(speed(sa), 500, 5) && near(speed(sb), 2000, 20) && speed(sb) > 3 * speed(sa),
    JSON.stringify([sa && speed(sa), sb && speed(sb)]),
  );
  const c = rig();
  push(c.f, { vx: 600, vy: -1000 });
  const d = rig();
  push(d.f, { vx: -600, vy: -1000 });
  check('flick: direction follows the finger (left/right/forward)', c.ev.shots[0].vx > 0 && d.ev.shots[0].vx < 0 && c.ev.shots[0].vy < 0 && near(c.ev.shots[0].vx / -c.ev.shots[0].vy, 0.6, 0.02));
}
{
  const s = rig();
  s.f.down(405, geo.nearFoulY + 300, 0);
  let t = 0;
  for (let i = 0; i < 5; i++) {
    t += 16;
    s.f.move(405, geo.nearFoulY + 300 - 40 * (i + 1), t);
  }
  s.f.up(t + 80);
  check('flick: finger stopped 80 ms before lifting cancels', s.ev.shots.length === 0 && s.ev.cancels === 1 && !s.f.held);
  const s2 = rig();
  s2.f.down(405, geo.nearFoulY + 300, 0);
  s2.f.move(405, geo.nearFoulY + 290, 16);
  s2.f.move(405, geo.nearFoulY + 280, 32);
  s2.f.move(405, geo.nearFoulY + 280, 60); // jitter-free repeat at the same place
  s2.f.up(140);
  check('flick: repeated same-place samples count as stopped', s2.ev.shots.length === 0 && s2.ev.cancels === 1);
  const s3 = rig();
  s3.f.down(405, geo.nearFoulY + 300, 0);
  s3.f.up(10);
  check('flick: single sample (no movement) cancels, no NaN', s3.ev.shots.length === 0 && s3.ev.cancels === 1);
  const s4 = rig();
  s4.f.down(405, geo.nearFoulY + 300, 0);
  s4.f.move(405, geo.nearFoulY + 100, 0);
  s4.f.move(405, geo.nearFoulY + 50, 0);
  s4.f.up(1);
  check('flick: zero time differences give no shot and no NaN', s4.ev.shots.length === 0 && s4.ev.cancels === 1);
  const s5 = rig();
  s5.f.down(405, geo.nearFoulY + 300, 0);
  s5.f.move(405, geo.nearFoulY + 200, 20); // one stale fast sample long before release
  s5.f.up(500);
  check('flick: a single stale sample is ignored', s5.ev.shots.length === 0 && s5.ev.cancels === 1);
}
{
  const s = rig();
  push(s.f, { vy: -100 });
  check('flick: too-weak release cancels and calls onCancel', s.ev.shots.length === 0 && s.ev.cancels === 1 && !s.f.held);
}
{
  const s = rig();
  s.f.down(405, geo.nearFoulY + 120, 0);
  s.f.move(405, geo.nearFoulY + 60, 16);
  s.f.move(405, geo.nearFoulY + 5, 32);
  s.f.move(420, geo.nearFoulY - 50, 48);
  const sh = s.ev.shots[0];
  check(
    'flick: carrying past the near foul line auto-releases at the line',
    s.ev.shots.length === 1 && !s.f.held && sh && near(sh.y, geo.nearFoulY) && sh.vy < 0 && near(sh.x, 405 + 15 * ((geo.nearFoulY + 5 - geo.nearFoulY) / 55), 1e-6),
    JSON.stringify(sh),
  );
  s.f.up(60);
  check('flick: up after auto-release does nothing', s.ev.shots.length === 1 && s.ev.cancels === 0);
}
{
  const s = rig();
  s.f.down(405, geo.holdMaxY - 10, 0);
  let t = 0;
  for (let i = 0; i < 6; i++) {
    t += 4;
    s.f.move(405, geo.holdMaxY - 10 - 80 * (i + 1), t);
  }
  s.f.up(t + 1);
  const sh = s.ev.shots[0];
  check('flick: speed capped at maxSpeed (finger 20000 px/s)', sh && near(speed(sh), 6000, 1e-6), JSON.stringify(sh && speed(sh)));
  const s2 = rig({ flickGain: 2 });
  push(s2.f, { vy: -1000 });
  check('flick: flickGain multiplies velocity', near(speed(s2.ev.shots[0]), 2000, 20));
}
{
  const s = rig();
  s.f.enabled = false;
  const g1 = s.f.down(405, geo.nearFoulY + 100, 0);
  s.f.move(405, geo.nearFoulY + 50, 16);
  s.f.up(32);
  check('flick: enabled = false ignores input', g1 === false && !s.f.held && s.ev.holds.length === 0 && s.ev.shots.length === 0 && s.ev.cancels === 0);
  s.f.enabled = true;
  s.f.down(405, geo.nearFoulY + 100, 0);
  s.f.enabled = false;
  check('flick: disabling mid-hold drops it silently', !s.f.held && s.ev.cancels === 0 && s.ev.shots.length === 0);
}
{
  const s = rig();
  const a = s.f.down(405, geo.nearFoulY - 10, 0);
  const b = s.f.down(-5, geo.nearFoulY + 100, 0);
  const c = s.f.down(820, geo.nearFoulY + 100, 0);
  const d = s.f.down(405, L + 5, 0);
  check('flick: down outside the approach area does not grab', !a && !b && !c && !d && !s.f.held && s.ev.holds.length === 0);
}
{
  const s = rig();
  check('flick: down on the foul line itself grabs', s.f.down(405, geo.nearFoulY, 0) === true && s.f.held);
  s.f.cancel();
  check('flick: cancel() drops hold and calls onCancel', !s.f.held && s.ev.cancels === 1);
}
{
  const s = rig();
  s.f.down(3, L - 1, 0);
  const c1 = [s.f.x, s.f.y];
  s.f.move(geo.W, geo.nearFoulY + 50, 10);
  const c2 = [s.f.x, s.f.y];
  s.f.move(geo.W, 5000, 20);
  check(
    'flick: held puck clamped to hold limits (x min/max, y max); onHold on grab and every move',
    near(c1[0], geo.holdMinX) && near(c1[1], geo.holdMaxY) && near(c2[0], geo.holdMaxX) && near(s.f.y, geo.holdMaxY) && s.ev.holds.length === 3,
    JSON.stringify({ c1, c2, y: s.f.y }),
  );
}
{
  // Puck sits exactly under the finger while held and inside the limits.
  const s = rig();
  s.f.down(300, geo.nearFoulY + 200, 0);
  s.f.move(333.3, geo.nearFoulY + 150.5, 16);
  check('flick: held puck sits exactly under the finger', s.f.x === 333.3 && s.f.y === geo.nearFoulY + 150.5);
}

{
  // A long hold, then one sudden move over the line: still a shot (the resting sample is stale).
  const s = rig();
  s.f.down(400, geo.nearFoulY + 30, 0);
  s.f.move(400, geo.nearFoulY - 20, 200);
  check(
    'flick: hold then a sudden move over the foul line is a shot, released on the line',
    s.ev.shots.length === 1 && s.ev.cancels === 0 && near(s.ev.shots[0].y, geo.nearFoulY) && -s.ev.shots[0].vy > 1000,
    JSON.stringify(s.ev.shots),
  );
}
{
  // A long hold, then a quick flick lifted before the line.
  const s = rig();
  s.f.down(400, geo.nearFoulY + 300, 0);
  s.f.move(400, geo.nearFoulY + 260, 200);
  s.f.move(400, geo.nearFoulY + 220, 216);
  s.f.up(218);
  check('flick: hold then a quick two-sample flick is a shot', s.ev.shots.length === 1 && -s.ev.shots[0].vy > 1500, JSON.stringify(s.ev));
}

console.log(fails === 0 ? '\nALL PASSED' : `\n${fails} FAILED`);
process.exit(fails === 0 ? 0 : 1);
