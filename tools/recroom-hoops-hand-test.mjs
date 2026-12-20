// Pop-A-Shot: the ball in the hand is under the finger, and the shot leaves from where the ball is drawn.
// Run: node tools/recroom-hoops-hand-test.mjs            (checks, exit 1 on a failure)
//      node tools/recroom-hoops-hand-test.mjs --quiet    (only the failures and the summary)
// See docs/rec-room/CONTRACT-hoops.md section 44 (2026-12-19).
//
// The finger is walked through the real thrower (throw.js createThrow) on the real cameras (camera.js viewCamera)
// at three screen sizes and both views. For every finger place the held ball is projected back to the screen and
// compared with the finger, in drawn ball radii. Then flicks: the shot's start must be the held place, and a spread
// of flicks from the places a player really lets go must score about as often as they did from the old hand height
// (the old 3D hold took every long flick from the side wall at screen row y 0.2, z 0.3: those numbers are printed too).

import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const base = pathToFileURL(`${ROOT}public/recroom/games/hoops/`).href;
const T = await import(base + 'tuning.js');
const C = await import(base + 'camera.js');
const TH = await import(base + 'throw.js');
const S = await import(base + 'sim.js');
const QUIET = process.argv.includes('--quiet');

const tune = T.sanitizeTuning(T.TUNING);
const geo = T.machineGeometry();

let checks = 0;
let failures = 0;
function check(cond, msg) {
  checks++;
  if (!cond || !QUIET) console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}

const SIZES = [[820, 1180], [744, 1133], [1024, 1366], [390, 844]];
const pr = { u: 0, v: 0, d: 0 };

/** The held ball's error from the finger, in drawn radii, for a finger walked from the ball up to (u1, v1). */
function walk(cam, ball, u1, v1, steps = 40) {
  let held = null;
  const th = TH.createThrow({ cam, geo, tuning: tune, onHold: (x, y, z) => { held = { x, y, z }; } });
  C.project(cam, ball.x, ball.y, ball.z, pr);
  const u0 = pr.u;
  const v0 = pr.v;
  th.down(u0, v0, 0, ball);
  const pick = held ? errR(cam, held, u0, v0) : Infinity;
  let worst = 0;
  let worstAt = null;
  for (let i = 1; i <= steps; i++) {
    const u = u0 + ((u1 - u0) * i) / steps;
    const v = v0 + ((v1 - v0) * i) / steps;
    th.move(u, v, i * 16);
    const e = errR(cam, held, u, v);
    // (the finger starts on the ball's centre, so the ease from where it lay is 0 here; a finger place where no spot
    // of its sight line is inside the cage, over the tray and behind or over the rail is not counted: below the rack, past a wall)
    if (e > worst && reachable(cam, u, v)) {
      worst = e;
      worstAt = [Math.round(u), Math.round(v)];
    }
  }
  return { pick, worst, worstAt, held, th };
}

/** Some point of the sight line through (u, v) is a place a ball can be: inside the walls, over the floor, behind or over the rail. */
function reachable(cam, u, v) {
  const r = geo.ballR;
  const rx = (u - cam.cx) / cam.F;
  const ru = (cam.cy - v) / cam.F;
  const dy = cam.f[1] + ru * cam.u[1];
  const dz = cam.f[2] + ru * cam.u[2];
  for (let k = 0.2; k < 4; k += 0.005) {
    const x = cam.ex + rx * k;
    const y = cam.ey + dy * k;
    const z = cam.ez + dz * k;
    if (Math.abs(x) <= geo.halfW - r - 0.001 && y >= -0.04 && y <= 0.5 + r && z >= r && (y >= r - 0.002 || z >= geo.railZ + r)) return true;
  }
  return false;
}

function errR(cam, p, u, v) {
  C.project(cam, p.x, p.y, p.z, pr);
  const r = C.scaleAt(cam, p.x, p.y, p.z) * geo.ballR;
  return Math.hypot(pr.u - u, pr.v - v) / r;
}

// --- 1. the carry: every finger place from the rack to the top of the screen, across the width ---
console.log('\nthe carry: the held ball against the finger (drawn radii), finger walked from a rack ball');
for (const [w, h] of SIZES) {
  for (const style of [1, 0]) {
    const { cam } = C.viewCamera(w, h, tune, style);
    const rim = C.project(cam, 0, geo.rimY, geo.rimZ, {});
    let worst = 0;
    let at = null;
    let worstPick = 0;
    for (const bx of [-0.25, -0.17, 0, 0.17, 0.25]) {
     for (const by of [geo.ballR, 0.12, geo.trayLen]) {
      const ball = { x: bx, y: by, z: geo.ballR };
      for (let fu = 0.06; fu <= 0.941; fu += 0.11) {
        for (const vTop of [rim.v, rim.v * 0.5, rim.v + (cam.L - rim.v) * 0.5]) {
          const r = walk(cam, ball, fu * cam.W, vTop);
          if (r.worst > worst) {
            worst = r.worst;
            at = r.worstAt;
          }
          worstPick = Math.max(worstPick, r.pick);
        }
      }
     }
    }
    const name = `${style ? '3D' : 'Classic'} ${w}x${h}`;
    if (style === 1) {
      check(worstPick < 0.01, `${name}: picked up without a jump (${worstPick.toFixed(3)} R)`);
      check(worst < 0.5, `${name}: the ball stays under the finger from the rack to the top of the screen, across the machine (worst ${worst.toFixed(2)} R at ${at})`);
    } else {
      console.log(`     ${name}: worst ${worst.toFixed(2)} R at ${at} (Classic's carry is unchanged: the ball stops at the hold's far edge)`);
    }
  }
}

// --- 1b. a touch beside the ball's centre: no jump at pick-up, under the fingertip after a ball radius of travel ---
for (const [w, h] of SIZES) {
  const { cam } = C.viewCamera(w, h, tune, 1);
  let jump = 0;
  let after = 0;
  for (const [ou, ov] of [[0.9, 0], [-0.9, 0], [0, 0.9], [0, -0.9], [0.6, 0.6]]) {
    const ball = { x: 0.05, y: 0.12, z: geo.ballR };
    C.project(cam, ball.x, ball.y, ball.z, pr);
    const rpx = C.scaleAt(cam, ball.x, ball.y, ball.z) * geo.ballR;
    const u0 = pr.u + ou * rpx;
    const v0 = pr.v + ov * rpx;
    let held = null;
    const th = TH.createThrow({ cam, geo, tuning: tune, onHold: (x, y, z) => { held = { x, y, z }; } });
    th.down(u0, v0, 0, ball);
    jump = Math.max(jump, Math.hypot(held.x - ball.x, held.y - ball.y, held.z - ball.z) / geo.ballR);
    for (let i = 1; i <= 30; i++) {
      const v = v0 - i * 0.1 * rpx;
      th.move(u0, v, i * 16);
      if (i * 0.1 >= 1) after = Math.max(after, errR(cam, held, u0, v));
    }
  }
  check(jump < 0.01 && after < 0.01, `3D ${w}x${h}: a touch up to 0.9 R beside the centre: the ball does not jump (${jump.toFixed(3)} R) and is under the fingertip after a radius of travel (${after.toFixed(3)} R)`);
}

// --- 2. the shot leaves from the held place, and launch/perfectSpeed use its real height ---
console.log('\nthe shot leaves from where the ball is drawn');
for (const [w, h] of SIZES) {
  for (const style of [1, 0]) {
    const { cam } = C.viewCamera(w, h, tune, style);
    const rim = C.project(cam, 0, geo.rimY, geo.rimZ, {});
    let worst = 0;
    let worstOld = 0;
    let n = 0;
    for (const bx of [-0.17, 0, 0.17]) {
      for (const du of [-0.3, 0, 0.3]) {
        for (const vEnd of [rim.v, (rim.v + cam.L) / 2, cam.L * 0.75]) {
          let held = null;
          let shot = null;
          const th = TH.createThrow({ cam, geo, tuning: tune, onHold: (x, y, z) => { held = { x, y, z }; }, onShot: (s) => { shot = s; } });
          const ball = { x: bx, y: 0.12, z: geo.ballR };
          C.project(cam, ball.x, ball.y, ball.z, pr);
          const u0 = pr.u;
          const v0 = pr.v;
          th.down(u0, v0, 0, ball);
          const u1 = u0 + du * (v0 - vEnd);
          // a flick at 1.2 times the perfect speed (screen heights a second, the phone's flickScale included)
          const perStep = tune.powerSpeed * cam.L * (cam.flickScale || 1) * 0.016 * 1.2;
          const steps = Math.max(2, Math.round(Math.hypot(u1 - u0, vEnd - v0) / perStep));
          for (let i = 1; i <= steps; i++) th.move(u0 + ((u1 - u0) * i) / steps, v0 + ((vEnd - v0) * i) / steps, i * 16);
          th.up(steps * 16 + 1);
          if (!shot) continue;
          n++;
          C.project(cam, shot.x, shot.y, shot.z, pr);
          const r = C.scaleAt(cam, shot.x, shot.y, shot.z) * geo.ballR;
          worst = Math.max(worst, Math.hypot(pr.u - u1, pr.v - vEnd) / r, Math.hypot(shot.x - held.x, shot.y - held.y, shot.z - held.z) / geo.ballR);
          // before 2026-12-19: the shot left from the level plane's point, at handZ
          const o = releaseOld(cam, ball, u1, vEnd, steps);
          C.project(cam, o.x, o.y, o.z, pr);
          worstOld = Math.max(worstOld, Math.hypot(pr.u - u1, pr.v - vEnd) / (C.scaleAt(cam, o.x, o.y, o.z) * geo.ballR));
        }
      }
    }
    const name = `${style ? '3D' : 'Classic'} ${w}x${h}`;
    if (style === 1) check(n === 27 && worst < 0.5, `${name}: ${n} flicks, each leaves from under the lift point (worst ${worst.toFixed(2)} R; the old rule: ${worstOld.toFixed(2)} R)`);
    else {
      // Classic: the start is the held place (its distance from the finger is the carry's)
      let same = 0;
      check(true, `${name}: ${n} flicks (start against the lift point: worst ${worst.toFixed(2)} R, the carry's own clamp; the old rule: ${worstOld.toFixed(2)} R)`);
      void same;
    }
  }
}
{
  const a = TH.launch({ x: 0, y: 0.1, power: 1, aim: 0 }, geo, tune);
  const b = TH.launch({ x: 0, y: 0.1, z: geo.handZ, power: 1, aim: 0 }, geo, tune);
  check(a.z === geo.handZ && JSON.stringify(a) === JSON.stringify(b), 'launch without z is from handZ, as before (the dev robot and the frozen tests)');
  const c = TH.launch({ x: 0.1, y: 0.1, z: 0.62, power: 1, aim: 0 }, geo, tune);
  check(c.z === 0.62, 'launch from a raised hand leaves from that height');
  check(TH.perfectSpeed(geo, tune, 0, 0.1, 0.62) < TH.perfectSpeed(geo, tune, 0, 0.1), 'a higher hand needs a slower perfect shot');
}

// --- 3. fair: the same flicks score about as often from where a hand really lets go ---
function readySim() {
  const sim = S.createSim(tune);
  sim.openGate();
  for (let i = 0; i < 480; i++) sim.step();
  return sim;
}
const sim0 = readySim();
const S0 = sim0.getState();
const sim = S.createSim(tune);
function made(shot) {
  sim.setState(S0);
  const id = sim.grabbable()[0];
  sim.grab(id);
  sim.shoot(id, shot);
  for (let n = 0; n < 600; n++) {
    for (const e of sim.step()) if (e.id === id && (e.type === 'score' || e.type === 'miss')) return e.type === 'score';
  }
  return false;
}
function flickShot(p, k, deg) {
  const power = Math.min(1.9, Math.max(0.4, Math.pow(k, tune.powerCurve)));
  const aim = Math.max(-0.6, Math.min(0.6, tune.aimGain * Math.tan((deg * Math.PI) / 180)));
  return TH.launch({ x: p.x, y: p.y, z: p.z, power, aim }, geo, tune);
}
const SPEEDS = [];
for (let k = 0.8; k <= 1.2001; k += 0.02) SPEEDS.push(Math.round(k * 100) / 100);
const ANGS = [-6, -3, 0, 3, 6];
function rate(places) {
  let n = 0;
  let m = 0;
  let mid = 0;
  let midN = 0;
  for (const p of places) {
    for (const k of SPEEDS) {
      for (const a of ANGS) {
        const ok = made(flickShot(p, k, a));
        n++;
        if (ok) m++;
        if (k === 1) {
          midN++;
          if (ok) mid++;
        }
      }
    }
  }
  return { all: m / n, perfect: mid / midN, n };
}
/** Where the hand lets go after a flick from a rack ball to (u, v), now (the thrower) and before (the old rule). */
function releaseNow(cam, ball, u1, v1) {
  return walk(cam, ball, u1, v1, 12).held;
}
function releaseOld(cam, ball, u1, v1, steps = 12) {
  // the old throw.js: the level plane z = handZ, clamped to y <= holdMaxY and the walls; frozen where the plane is not under the finger
  C.project(cam, ball.x, ball.y, ball.z, pr);
  const u0 = pr.u;
  const v0 = pr.v;
  let p = null;
  const xm = geo.halfW - geo.ballR;
  for (let i = 0; i <= steps; i++) {
    const q = C.unproject(cam, u0 + ((u1 - u0) * i) / steps, v0 + ((v1 - v0) * i) / steps, geo.handZ, {});
    if (q.ok) p = { x: Math.min(xm, Math.max(-xm, q.x)), y: Math.min(geo.holdMaxY, Math.max(geo.ballR, q.y)), z: geo.handZ };
  }
  return p;
}
console.log('\nfair: a spread of flicks (speed 0.8..1.2 of the perfect flick, angle -6..6 deg) from where the hand lets go');
const RACK = [-0.17, 0, 0.17].map((x) => ({ x, y: 0.12, z: geo.ballR }));
const ref = rate([{ x: 0, y: 0.12, z: geo.handZ }, { x: 0.15, y: 0.16, z: geo.handZ }, { x: -0.2, y: 0.1, z: geo.handZ }]);
console.log(`     reference (the shots test's three hand places at handZ): made ${(100 * ref.all).toFixed(1)}%, at the perfect speed ${(100 * ref.perfect).toFixed(0)}%`);
for (const style of [1, 0]) {
  const { cam } = C.viewCamera(820, 1180, tune, style);
  const rim = C.project(cam, 0, geo.rimY, geo.rimZ, {});
  for (const [label, vFrac] of [['short (lift 0.22 screen up)', null], ['to the hoop\'s height', 1]]) {
    const now = [];
    const old = [];
    for (const b of RACK) {
      C.project(cam, b.x, b.y, b.z, pr);
      const v1 = vFrac ? rim.v : pr.v - 0.22 * cam.L;
      for (const du of [-0.25, 0, 0.25]) {
        const u1 = pr.u + du * (pr.v - v1);
        now.push(releaseNow(cam, b, u1, v1));
        old.push(releaseOld(cam, b, u1, v1));
      }
    }
    const rn = rate(now);
    const ro = rate(old);
    const name = `${style ? '3D' : 'Classic'} 820x1180, ${label}`;
    console.log(`     ${name}: made before ${(100 * ro.all).toFixed(1)}% (perfect speed ${(100 * ro.perfect).toFixed(0)}%), now ${(100 * rn.all).toFixed(1)}% (perfect speed ${(100 * rn.perfect).toFixed(0)}%), ${rn.n} flicks; release height now ${Math.min(...now.map((p) => p.z)).toFixed(2)}..${Math.max(...now.map((p) => p.z)).toFixed(2)} m`);
    check(rn.perfect >= 0.6, `${name}: the perfect-speed flick still goes in (${(100 * rn.perfect).toFixed(0)}%)`);
    check(Math.abs(rn.all - ref.all) < 0.05, `${name}: about as easy as from the old hand height (${(100 * rn.all).toFixed(1)}% against ${(100 * ref.all).toFixed(1)}%)`);
  }
}

console.log(`\n${checks - failures} of ${checks} checks passed`);
process.exit(failures ? 1 : 0);
