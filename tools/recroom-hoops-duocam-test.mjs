// Headless test for the hoops cameras (games/hoops/camera.js): the two views, Classic and 3D, on one
// iPad and on two (2026-12-17: Flat's two cameras, the bridge and One view are gone; this file kept its
// name so the test list does not change). Plain node, no DOM.
//   - viewCamera is pure; both views have the one-iPad shape (the picture is the screen)
//   - pictureMatrix agrees with project for both, and equals cornhole's bit for bit
//   - the tray, the hold box, the rim, the net and the board are on screen in both, on every iPad size
//   - a flick is measured in screen heights a second in both
//   - both cameras are frozen at two sizes
// Run: node tools/recroom-hoops-duocam-test.mjs      (exit 1 on a failure)
// See docs/rec-room/CONTRACT-hoops.md section 43.
import { makeCamera, soloWorld, soloCamera, viewCamera, pictureMatrix, project } from '../public/recroom/games/hoops/camera.js';
import { TUNING, machineGeometry } from '../public/recroom/games/hoops/tuning.js';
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
const SCREENS = [[820, 1180], [834, 1194], [744, 1133], [768, 1024], [810, 1080], [834, 1112], [1024, 1366], [1032, 1376]];
const NAME = ['Classic', '3D'];

for (const style of [0, 1]) {
  let pure = '', shape = '', tray = '', hoop = '', fs = '', mat = '';
  for (const [w, h] of SCREENS) {
    const tag = `${w}x${h}`;
    const a = viewCamera(w, h, TUNING, style);
    const b = viewCamera(w, h, TUNING, style);
    if (JSON.stringify(a) !== JSON.stringify(b)) pure += tag + ' ';
    const cam = a.cam;
    if (cam.kind !== 'solo' || !(cam.W <= w + 1e-9 && cam.W > w * 0.85) || cam.L !== h || cam.cx !== cam.W / 2 || cam.cy !== h / 2 || (style === 1) !== (cam.view === 1)) shape += tag + ' ';
    const inside = (p, lo = 0, hi = h) => p.d > 0 && p.u >= 0 && p.u <= w && p.v >= lo && p.v <= hi;
    // the hold box, where a ball is held and flicked from (the rail itself may sit just under the edge in 3D)
    for (const x of [-0.2, 0, 0.2]) for (const y of [0.1, geo.holdMaxY]) {
      const p = project(cam, x, y, geo.handZ);
      if (!inside(p)) { tray += `${tag}(${x},${y} -> ${p.u.toFixed(0)},${p.v.toFixed(0)}) `; break; }
    }
    // the rim, the bottom of the net, the board's lower edge and the score panel
    const pts = [];
    for (let i = 0; i < 24; i++) { const t = (i / 24) * 2 * Math.PI; pts.push([Math.cos(t) * (geo.rimR + geo.rimTube), geo.rimY + Math.sin(t) * (geo.rimR + geo.rimTube), geo.rimZ]); }
    pts.push([0, geo.rimY, geo.rimZ - geo.netLen], [-geo.boardHalfW, geo.backY, geo.boardZ0], [geo.boardHalfW, geo.backY, geo.boardZ0]);
    const led = ledLayout({ ...geo, ledAside: true });
    pts.push([0, geo.backY, (led.z0 + led.z1) / 2]);
    for (const q of pts) { const p = project(cam, q[0], q[1], q[2]); if (!inside(p)) { hoop += `${tag}(${q.map((v) => v.toFixed(2)).join(',')} -> ${p.u.toFixed(0)},${p.v.toFixed(0)}) `; break; } }
    // a flick is measured against the screen's height; a taller screen (cam.tall) asks a little more of it, as on one iPad always
    if (!(cam.L === h && cam.flickScale >= 1 && cam.flickScale <= 1 + 0.4 * cam.tall + 1e-9)) fs += tag + ' ';
    const m = pictureMatrix(cam, 0.05, 40);
    for (const [x, y, z] of [[0.1, 0.3, 0.2], [-0.3, 1.5, 0.7], [0.2, geo.rimY, geo.rimZ], [0, 0.1, geo.handZ]]) {
      const cx = m[0] * x + m[4] * y + m[8] * z + m[12], cy = m[1] * x + m[5] * y + m[9] * z + m[13], cw = m[3] * x + m[7] * y + m[11] * z + m[15];
      const u = ((cx / cw + 1) / 2) * cam.W, v = ((1 - cy / cw) / 2) * cam.L;
      const p = project(cam, x, y, z);
      if (cw <= 0 || Math.abs(u - p.u) > 1e-3 || Math.abs(v - p.v) > 1e-3) mat += tag + ' ';
    }
  }
  const n = NAME[style];
  check(pure === '', `${n}: viewCamera is pure${pure ? ' (' + pure + ')' : ''}`);
  check(shape === '', `${n}: the one-iPad shape (the picture is the screen's height, at most its width; 3D marked view 1)${shape ? ' (' + shape + ')' : ''}`);
  check(tray === '', `${n}: the hold box, where the ball is flicked from, is on screen on every iPad${tray ? ' (' + tray + ')' : ''}`);
  check(hoop === '', `${n}: the rim, the net, the board's edge and the score panel are on screen on every iPad${hoop ? ' (' + hoop + ')' : ''}`);
  check(fs === '', `${n}: flickScale measures a flick in screen heights a second (more only on taller screens)${fs ? ' (' + fs + ')' : ''}`);
  check(mat === '', `${n}: pictureMatrix agrees with project to 1e-3 px${mat ? ' (' + mat + ')' : ''}`);
}
{
  let same = true;
  for (const [w, h] of SCREENS) if (JSON.stringify(viewCamera(w, h, TUNING, 0)) !== JSON.stringify(soloCamera(w, h, TUNING))) same = false;
  check(same, 'Classic is soloCamera exactly; any view other than 1 is Classic');
  check(JSON.stringify(viewCamera(820, 1180, TUNING, 2)) === JSON.stringify(soloCamera(820, 1180, TUNING)), 'an old view 2 (One view) gets Classic');
}

// ---- both cameras are frozen (2026-12-17: the honest machine; Classic pitch 20, 2.2 m, rim at 18 %; 3D pitch 8, 0.75 m) ----
{
  const FROZEN = {
    '0 820x1180': { W: 820, L: 1180, F: 2044.6675654203655, cx: 410, cy: 590, pitch: 0.3490658503988659, ey: -1.8458594080917923, ez: 1.3609126371387195, tall: 0, flickScale: 1 },
    '0 390x844': { W: 390, L: 844, F: 582.6880439824749, cx: 195, cy: 422, pitch: 0.6283185307179586, ey: -0.4804237279305669, ez: 1.3803154067559014, tall: 1, flickScale: 1.4 },
    '1 820x1180': { W: 820, L: 1180, F: 1025.9777480517694, cx: 410, cy: 590, pitch: 0.13962634015954636, ey: -0.6802752716760178, ez: 0.5485623297755616, tall: 0, flickScale: 1 },
    '1 390x844': { W: 390, L: 844, F: 733.8349316573674, cx: 195, cy: 422, pitch: 0.13962634015954636, ey: -0.6802752716760178, ez: 0.5485623297755615, tall: 1, flickScale: 1.4 },
  };
  for (const [key, f] of Object.entries(FROZEN)) {
    const [s, size] = key.split(' ');
    const [w, h] = size.split('x').map(Number);
    const cam = viewCamera(w, h, TUNING, Number(s)).cam;
    let ok = cam.kind === 'solo' && cam.ex === 0;
    for (const k of Object.keys(f)) if (cam[k] !== f[k]) ok = false;
    check(ok, `${NAME[s]} ${size} is what it was (frozen values)`);
    const m = pictureMatrix(cam, 0.05, 40);
    const mc = cornholeMatrix(cam, 0.05, 40);
    check(m.every((v, k) => v === mc[k]), `pictureMatrix ${NAME[s]} ${size} equals cornhole's bit for bit (no principal point offset)`);
  }
  const plain = makeCamera(soloWorld(1180, 820), TUNING, 'solo');
  check(JSON.stringify(plain) === JSON.stringify(viewCamera(820, 1180, TUNING, 0).cam), 'makeCamera of the screen\'s own world is the Classic camera');
}

console.log('');
console.log(`${checks - failures} of ${checks} checks passed`);
process.exit(failures ? 1 : 0);
