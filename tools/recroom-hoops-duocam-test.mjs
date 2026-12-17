// Headless test for hoops on two iPads: the bridge's warp (games/hoops/bridge.js) and the two cameras
// (games/hoops/camera.js duoCameras, pictureMatrix). Plain node, no DOM.
// Run: node tools/recroom-hoops-duocam-test.mjs      (exit 1 on a failure)
// See docs/rec-room/CONTRACT-hoops.md sections 14, 15 and 23.2.
import { BRIDGE, warpY, visualGeometry, visualFloorZ } from '../public/recroom/games/hoops/bridge.js';
import { makeCamera, soloWorld, duoCameras, pictureMatrix, project, unproject, referenceShot, crossing } from '../public/recroom/games/hoops/camera.js';
import { TUNING, MACHINE, machineGeometry, floorZ, sanitizeTuning } from '../public/recroom/games/hoops/tuning.js';
import { pictureMatrix as cornholeMatrix } from '../public/recroom/games/cornhole/camera.js';
import { ledLayout } from '../public/recroom/games/hoops/machine.js';

let failures = 0;
let checks = 0;
function check(cond, msg) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}
const geo = machineGeometry();
const near0 = (a, b, e = 1e-9) => Math.abs(a - b) <= e;

// ---- the warp ------------------------------------------------------------------------------
{
  const len = 2.99;
  let ident = true, rigid = true, cont = true, mono = true, ramp = true;
  for (let y = -0.1; y <= 1.0; y += 0.005) {
    for (let z = 0; z <= 1.6; z += 0.05) {
      if (y <= 0.2 && warpY(geo, len, y, z) !== y) ident = false;
      if (y >= 0.48 && !near0(warpY(geo, len, y, z), y + len)) rigid = false;
      if (z - floorZ(geo, y) <= 0.2 && y <= 0.34 && warpY(geo, len, y, z) !== y) ident = false;
      const a = warpY(geo, len, y, z), b = warpY(geo, len, y + 0.001, z), c = warpY(geo, len, y, z + 0.001);
      if (b < a - 1e-12) mono = false;
      if (b - a > 0.001 * (1 + len * 40) || Math.abs(c - a) > 0.001 * len * 8) cont = false;
    }
  }
  check(ident, 'warpY is the identity for y <= 0.20 at any height and for y <= 0.34 on the floor');
  check(rigid, 'warpY(y, z) = y + len exactly for y >= 0.48 at any height');
  check(cont && mono, 'warpY is continuous in y and z and never decreases in y');
  check(warpY(geo, 0, 0.4, 0.5) === 0.4, 'len 0 gives y back unchanged');
  const vg = visualGeometry(geo, 2.99);
  for (let y = 0; y <= geo.rampEndY; y += 0.01) {
    const yv = warpY(geo, 2.99, y, floorZ(geo, y) + geo.ballR / geo.rampNz);
    if (Math.abs(visualFloorZ(vg, yv) - floorZ(geo, y)) > 1e-9) ramp = false;
  }
  check(ramp, 'a ball resting or rolling on the true ramp sits on the visual ramp (three pieces, 1e-9)');
  const slope = (a, b) => (visualFloorZ(vg, b) - visualFloorZ(vg, a)) / (b - a);
  check(near0(slope(0.26, 0.33), geo.rampSlope) && near0(slope(vg.bridge.y1 + vg.bridge.len + 0.02, vg.rampEndY - 0.02), geo.rampSlope), 'the visual ramp has the true slope before and after the bridge');
  check(slope(1, 2) < geo.rampSlope / 8 && slope(1, 2) > 0, 'the bridge is one long, nearly flat, rising piece');
  check(near0(visualFloorZ(vg, vg.rampEndY), geo.rampTopZ), 'the ramp ends at the true top height');
  let moved = true;
  for (const k of ['gateY', 'rimY', 'rampEndY', 'backY']) if (!near0(vg[k], geo[k] + 2.99)) moved = false;
  check(moved && vg.trayLen === geo.trayLen && vg.holdMaxY === geo.holdMaxY && vg.rimZ === geo.rimZ, 'visualGeometry moves gateY, rimY, rampEndY and backY by len and nothing before the tray');
  const v0 = visualGeometry(geo, 0);
  check(v0.bridge === null && Object.keys(geo).every((k) => v0[k] === geo[k]), 'visualGeometry with len 0 equals geo with bridge null');
  check(near0(vg.bridge.z0, floorZ(geo, BRIDGE.y0)) && near0(vg.bridge.z1, floorZ(geo, BRIDGE.y1)), 'the bridge records its floor heights');
}

// ---- the cameras ---------------------------------------------------------------------------
const SCREENS = [[820, 1180], [834, 1194], [744, 1133], [768, 1024], [810, 1080], [834, 1112], [1024, 1366], [1032, 1376]];
const GAPS = [0, 83, 312];

function edgeY(cam, v, vg) {
  const o = { x: 0, y: 0, z: 0, ok: false };
  let z = 0.05;
  for (let i = 0; i < 6; i++) { unproject(cam, cam.cx, v, z, o); z = visualFloorZ(vg, o.y); }
  return o.y;
}

const lens = [];
let bad1 = '', bad2 = '', bad3 = '', bad4 = '', bad5 = '', bad6 = '', bad7 = '';
for (const [w, h] of SCREENS) {
  for (const G of GAPS) {
    const S = { W: w / 2, H: h, G };
    const tag = `${w}x${h} G${G}`;
    const d = duoCameras(S, TUNING);
    const d2 = duoCameras(S, TUNING);
    if (JSON.stringify(d) !== JSON.stringify(d2)) bad7 += tag + ' ';
    if (G === 0) lens.push(`${w}x${h}: ${d.len.toFixed(2)}`);
    const vg = visualGeometry(geo, d.len);
    const lo = (0.04 * h), hi = 0.9 * h, SW = w / 2;
    const inFar = (p) => p.d > 0 && p.v >= lo && p.v <= hi && p.u >= 0 && p.u <= SW;
    const pts = [];
    for (let i = 0; i < 48; i++) { const a = (i / 48) * Math.PI * 2; pts.push([Math.cos(a) * (geo.rimR + geo.rimTube), vg.rimY + Math.sin(a) * (geo.rimR + geo.rimTube), geo.rimZ]); }
    for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; pts.push([Math.cos(a) * geo.rimR * 0.7, vg.rimY + Math.sin(a) * geo.rimR * 0.7, geo.netZ]); }
    for (const x of [-geo.boardHalfW, geo.boardHalfW]) for (const z of [geo.boardZ0, geo.boardZ1]) pts.push([x, vg.backY, z]);
    const led = ledLayout(vg);
    for (const x of [-geo.halfW, geo.halfW]) for (const z of [led.z0, led.z1]) pts.push([x, vg.backY, z]);
    for (const q of pts) { const p = project(d.far, q[0], q[1], q[2]); if (!inFar(p)) { bad1 += `${tag}(${p.u.toFixed(0)},${p.v.toFixed(0)}) `; break; } }
    // near: rail, tray end, the hold box, inside the owner's screen
    const top = h + G, L = 2 * h + G;
    const inNear = (p) => p.d > 0 && p.v >= top && p.v <= L && p.u >= 0 && p.u <= SW;
    const np = [];
    for (const x of [-geo.halfW, 0, geo.halfW]) { np.push([x, 0, 0], [x, geo.trayLen, 0]); }
    for (const x of [-0.2, 0, 0.2]) for (const y of [0, 0.1, geo.holdMaxY]) np.push([x, y, geo.handZ], [x, y, geo.ballR]);
    for (const q of np) { const p = project(d.near, q[0], q[1], q[2]); if (!inNear(p)) { bad2 += `${tag}(${q.join(',')} -> ${p.u.toFixed(0)},${p.v.toFixed(0)}) `; break; } }
    // the sides meet across the seam
    const yN = edgeY(d.near, top, vg), yF = edgeY(d.far, h, vg);
    const wN = Math.abs(project(d.near, geo.halfW, yN, visualFloorZ(vg, yN)).u - d.near.cx);
    const wF = Math.abs(project(d.far, geo.halfW, yF, visualFloorZ(vg, yF)).u - d.far.cx);
    if (Math.abs(wN - wF) >= 12) bad3 += `${tag}(${wN.toFixed(0)} vs ${wF.toFixed(0)}) `;
    // the crossing, for the reference shot and 6 % and 12 % softer and harder
    for (const k of [0.88, 0.94, 1, 1.06, 1.12]) {
      const c = crossing(geo, referenceShot(geo, TUNING, k), d.len, d.near, d.far, h, G);
      const gap = c.in - c.out;
      if (c.out < 0 || c.in < 0 || gap < 0 || gap > 4) bad4 += `${tag} x${k}:${c.in - c.out} `;
    }
    // flickScale: throw.js divides |vel| by cam.L * flickScale: that is the screen's height, as on a solo camera of a screen as tall
    if (!near0(d.near.L * d.near.flickScale, h, 1e-9)) bad5 += tag + ' ';
    // pictureMatrix against project
    for (const cam of [d.near, d.far]) {
      const m = pictureMatrix(cam, 0.05, 40);
      for (const [x, y, z] of [[0.1, 0.3, 0.2], [-0.3, 1.5, 0.7], [0.2, vg.rimY, geo.rimZ], [0, 0, 0]]) {
        const cx = m[0] * x + m[4] * y + m[8] * z + m[12], cy = m[1] * x + m[5] * y + m[9] * z + m[13], cw = m[3] * x + m[7] * y + m[11] * z + m[15];
        const u = ((cx / cw + 1) / 2) * cam.W, v = ((1 - cy / cw) / 2) * cam.L;
        const p = project(cam, x, y, z);
        if (cw <= 0 || Math.abs(u - p.u) > 1e-3 || Math.abs(v - p.v) > 1e-3) bad6 += `${tag}/${cam.kind} `;
      }
    }
    if (d.near.kind !== 'duoNear' || d.far.kind !== 'duoFar' || d.near.cx !== SW / 2 || d.far.cy !== h / 2) bad7 += 'shape ' + tag + ' ';
  }
}
check(bad1 === '', `seam fact 1: the hoop, net, board and LED panel project inside 4 % to 90 % of the far screen${bad1 ? ' (' + bad1 + ')' : ''}`);
check(bad2 === '', `seam fact 2: the rail, tray and the hold box project inside the owner's screen${bad2 ? ' (' + bad2 + ')' : ''}`);
check(bad3 === '', `seam fact 3: the cabinet's sides meet across the seam within 12 px${bad3 ? ' (' + bad3 + ')' : ''}`);
check(bad4 === '', `seam fact 4: the crossing is 0 to 4 ticks for the reference shot and 6 % and 12 % either way${bad4 ? ' (' + bad4 + ')' : ''}`);
check(bad5 === '', `seam fact 5: flickScale makes the flick measure in screen heights a second${bad5 ? ' (' + bad5 + ')' : ''}`);
check(bad6 === '', `pictureMatrix agrees with project to 1e-3 px for both cameras${bad6 ? ' (' + bad6 + ')' : ''}`);
check(bad7 === '', `duoCameras is pure and has the contract's shape${bad7 ? ' (' + bad7 + ')' : ''}`);
console.log('solved bridge lengths (G 0): ' + lens.join(', '));
{
  const S = { W: 410, H: 1180, G: 83 };
  const forced = duoCameras(S, sanitizeTuning({ duoBridge: 2.5 }));
  check(forced.len === 2.5 && near0(project(forced.far, 0, MACHINE.rimY + 2.5, MACHINE.rimZ).v, 826, 0.5), 'duoBridge forces the length; the rim lands at 30 % past the seam edge');
  const d = duoCameras(S, TUNING);
  const rail = project(d.near, 0, 0, 0);
  check(Math.abs(rail.v - (1180 + 83 + 0.965 * 1180)) < 1e-6 && near0(rail.u, 205, 1e-9), 'the rail foot lands where duoNearRailFrac says');
  const k = sanitizeTuning({ duoBridge: 99, duoNearPitchDeg: 5 });
  check(k.duoBridge === 8 && k.duoNearPitchDeg === 40, 'sanitizeTuning keeps and clamps the duo keys');
}

// ---- the solo camera is frozen -------------------------------------------------------------
{
  const FROZEN = {
    '820x1180': { W: 820, L: 1180, F: 1621.7107874387534, cx: 410, cy: 590, pitch: 0.767944870877505, ey: -0.8308067520409792, ez: 1.7308761946859885, tall: 0, flickScale: 1 },
    '390x844': { W: 390, L: 844, F: 958.6415644335852, cx: 195, cy: 422, pitch: 0.6981317007977318, ey: -0.7819912123958008, ez: 1.5572172862268623, tall: 1, flickScale: 1.4 },
  };
  for (const [key, f] of Object.entries(FROZEN)) {
    const [w, h] = key.split('x').map(Number);
    const cam = makeCamera(soloWorld(h, w), TUNING, 'solo');
    let ok = cam.kind === 'solo' && cam.ex === 0;
    for (const k of Object.keys(f)) if (cam[k] !== f[k]) ok = false;
    const m = pictureMatrix(cam, 0.05, 40);
    check(ok, `makeCamera solo ${key} is what it was (frozen values)`);
    const mc = cornholeMatrix(cam, 0.05, 40);
    check(m.every((v, k) => v === mc[k]), `pictureMatrix solo ${key} equals cornhole's bit for bit (no principal point offset)`);
  }
}

console.log('');
console.log(`${checks - failures} of ${checks} checks passed`);
process.exit(failures ? 1 : 0);
