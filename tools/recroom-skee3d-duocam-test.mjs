// Headless test for the two-iPad camera (public/recroom/games/skee3d/duocam.js): one picture across two
// screens. Round trips, the seam for several gaps, the board inside the far screen on several sizes, the
// two devices agreeing at every turn of the table, and the fit's speed.
// Run: node tools/recroom-skee3d-duocam-test.mjs   (prints "N of N checks passed" last, exit 1 on a failure)
import { duoWorld, duoCamera, deviceCamera, blendDuo, copyDuo } from '../public/recroom/games/skee3d/duocam.js';
import { project, unprojectToPlane } from '../public/recroom/games/skee3d/camera.js';
import { geometry } from '../public/recroom/games/skee3d/tuning.js';

let failures = 0;
let checks = 0;
function check(name, cond, detail) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && detail !== undefined ? '  -> ' + detail : ''));
  if (!cond) failures++;
}

const geo = geometry();
const MM = 132 / 25.4; // CSS px per mm on an iPad
const SIZES = [
  [820, 1180],
  [834, 1194],
  [744, 1133],
  [1024, 1366],
];
const GAPS = [0, 30, 60].map((mm) => Math.round(mm * MM));
const P = { u: 0, v: 0, d: 0 };

// the board's four corners and its centre, on the board's own plane, as machine points
function boardPoints() {
  const pts = [];
  const w = geo.board.width / 2;
  const len = geo.tuning.boardLen != null ? geo.tuning.boardLen : 0.98;
  for (const [x, y] of [[-w, 0], [w, 0], [-w, len], [w, len], [0, len / 2]]) pts.push(geo.fromBoard(x, y, 0.03, [0, 0, 0]));
  return pts;
}

for (const [W, H] of SIZES) {
  for (const G of GAPS) {
    const world = duoWorld({ W, H, G });
    const t0 = performance.now();
    const base = duoCamera(world, geo, 'stand');
    const ms = performance.now() - t0;
    const tag = `${W}x${H} gap ${G}px`;
    check(`${tag}: the fit takes under 40 ms (${ms.toFixed(1)})`, ms < 40);
    check(`${tag}: the picture is W by 2H+G`, base.W === W && base.L === 2 * H + G);

    // 1. round trip: a lane point projects and comes back
    let worst = 0;
    for (const [x, y] of [[0, 0.6], [0.1, 1.2], [-0.12, 2.0], [0, 2.3]]) {
      project(base, x, y, 0, P);
      const back = unprojectToPlane(base, P.u, P.v, 0, { x: 0, y: 0, z: 0, ok: false });
      worst = Math.max(worst, Math.hypot(back.x - x, back.y - y), back.ok ? 0 : 1);
    }
    check(`${tag}: project and unproject agree on the lane (worst ${worst.toExponential(1)} m)`, worst < 1e-6);

    // 2. the hand ball and the rack on the near screen; the board on the far screen
    const hand = project(base, geo.hand[0], geo.hand[1], geo.hand[2], { u: 0, v: 0, d: 0 });
    const nearTop = H + G;
    check(`${tag}: the hand ball is on the near screen`, hand.v > nearTop && hand.v < 2 * H + G && hand.u > 0 && hand.u < W, `v ${hand.v.toFixed(0)}`);
    for (const rk of [geo.rack[0], geo.rack[geo.rack.length - 1]]) {
      project(base, rk[0], rk[1], rk[2], P);
      check(`${tag}: the rack is on the near screen`, P.v > nearTop && P.v < 2 * H + G && P.u > 0 && P.u < W, `u ${P.u.toFixed(0)} v ${P.v.toFixed(0)}`);
    }
    let inFar = true;
    let minV = Infinity;
    let maxV = -Infinity;
    let minU = Infinity;
    let maxU = -Infinity;
    for (const bp of boardPoints()) {
      project(base, bp[0], bp[1], bp[2], P);
      minV = Math.min(minV, P.v);
      maxV = Math.max(maxV, P.v);
      minU = Math.min(minU, P.u);
      maxU = Math.max(maxU, P.u);
      if (P.v < 0 || P.v > H || P.u < 0 || P.u > W) inFar = false;
    }
    check(`${tag}: the whole board is inside the far screen (rows ${minV.toFixed(0)} to ${maxV.toFixed(0)} of 0 to ${H})`, inFar);
    check(`${tag}: the board is large (${(maxU - minU).toFixed(0)} px wide, ${(((maxU - minU) / W) * 100).toFixed(0)}% of the width)`, (maxU - minU) / W > 0.4);
    // the board's near edge is clear of the gap (the seam hides rows H to H+G)
    project(base, 0, geo.board.origin[1], geo.board.origin[2], P);
    check(`${tag}: the board's near edge is above the gap (row ${P.v.toFixed(0)} vs ${H})`, P.v < H);

    // 3. a lane point across the seam: its row moves smoothly and keeps its x (one vanishing point)
    const rows = [];
    for (let y = 1.6; y <= 2.7; y += 0.1) {
      project(base, 0, y, 0, P);
      rows.push([P.u, P.v]);
    }
    let mono = true;
    let xs = true;
    for (let i = 1; i < rows.length; i++) {
      if (!(rows[i][1] < rows[i - 1][1])) mono = false;
      if (Math.abs(rows[i][0] - W / 2) > 1e-6) xs = false;
    }
    check(`${tag}: the lane's centre line is straight across the seam and runs one way`, mono && xs);

    // 4. each device's camera at every turn of the table agrees with the picture it is a piece of
    let dev = 0;
    for (const beta of [0, 0.4, 1.3, Math.PI / 2, 2.2, Math.PI]) {
      for (const [vw, vh] of [[W, H]]) {
        const dc = deviceCamera(base, world, vw, vh, beta);
        // a point's picture position under the roll, by hand: rotate (u, v) about the centre, then shift up by H+G
        project(base, 0.05, 1.0, 0, P);
        const cu = W / 2;
        const cv = base.L / 2;
        const du = P.u - cu;
        const dv = P.v - cv;
        const ru = cu + Math.cos(beta) * du - Math.sin(beta) * dv;
        const rv = cv + Math.sin(beta) * du + Math.cos(beta) * dv - (H + G);
        const q = project(dc, 0.05, 1.0, 0, { u: 0, v: 0, d: 0 });
        dev = Math.max(dev, Math.hypot(q.u - ru, q.v - rv));
      }
    }
    check(`${tag}: a device's camera is the picture rolled and cut (worst ${dev.toExponential(1)} px)`, dev < 1e-4);

    // 5. the two screens at rest show the two halves of one picture: the host's at beta 0, the guest's at beta pi + 0 (the table facing the host)
    const host = deviceCamera(base, world, W, H, 0);
    const guest = deviceCamera(base, world, W, H, Math.PI);
    // a lane point just short of the seam (row H+G+20 on the host) and one just past it (row H-20 on the guest) are the same distance either side
    let yNear = 0;
    let yFar = 0;
    for (let y = 0.5, best = 1e9; y < 3; y += 0.002) {
      project(base, 0, y, 0, P);
      const e = Math.abs(P.v - (H + G + 20));
      if (e < best) {
        best = e;
        yNear = y;
      }
    }
    for (let y = 0.5, best = 1e9; y < 3; y += 0.002) {
      project(base, 0, y, 0, P);
      const e = Math.abs(P.v - (H - 20));
      if (e < best) {
        best = e;
        yFar = y;
      }
    }
    const a = project(host, 0, yNear, 0, { u: 0, v: 0, d: 0 });
    const b = project(guest, 0, yFar, 0, { u: 0, v: 0, d: 0 });
    check(`${tag}: just short of the seam on the host is row 20 of its screen (${a.v.toFixed(1)})`, Math.abs(a.v - 20) < 1.5);
    check(`${tag}: just past the seam on the guest is row ${H - 20} of its screen, turned (${b.v.toFixed(1)})`, Math.abs(b.v - (H - 20)) < 1.5 || Math.abs(b.v - 20) < 1.5, `v ${b.v.toFixed(1)}`);
    check(`${tag}: ahead of the camera in both (depth ${a.d.toFixed(2)}, ${b.d.toFixed(2)})`, a.d > 0 && b.d > 0);
  }
}

// a guest whose screen is another size sees the same picture scaled to its width
{
  const world = duoWorld({ W: 820, H: 1180, G: 83 });
  const base = duoCamera(world, geo, 'stand');
  const dc = deviceCamera(base, world, 744, 1133, Math.PI);
  check('a smaller guest screen: the picture keeps the host width and takes the screen height / scale', dc.W === 820 && Math.abs(dc.L - 1133 / (744 / 820)) < 1e-9, `${dc.W} x ${dc.L}`);
}

// the top view fits too, and the blend between two views holds the picture size
{
  const world = duoWorld({ W: 820, H: 1180, G: 83 });
  const a = duoCamera(world, geo, 'stand');
  const b = duoCamera(world, geo, 'top');
  const m = blendDuo(a, b, 0.5, {});
  check('the top view is a camera of the same picture', b.W === a.W && b.L === a.L && b.kind === 'duo-top');
  project(b, geo.hand[0], geo.hand[1], geo.hand[2], P);
  check('top view: the hand is on the near screen', P.v > world.H + world.G && P.v < world.L, `v ${P.v.toFixed(0)}`);
  check('a blend keeps the picture size', m.W === a.W && m.L === a.L);
  const c = copyDuo(a, {});
  project(c, 0, 1, 0, P);
  const d = { ...P };
  project(a, 0, 1, 0, P);
  check('a copy projects as its original', Math.abs(d.u - P.u) < 1e-9 && Math.abs(d.v - P.v) < 1e-9);
}

// a landscape pair (two iPads side by side on a table, turned): the fit still finds something that fits
{
  const world = duoWorld({ W: 1180, H: 820, G: 83 });
  const base = duoCamera(world, geo, 'stand');
  project(base, geo.hand[0], geo.hand[1], geo.hand[2], P);
  check('landscape: the hand ball is on the near screen', P.v > world.H + world.G && P.v < world.L, `v ${P.v.toFixed(0)}`);
}

console.log(`${checks - failures} of ${checks} checks passed`);
if (failures) process.exit(1);
