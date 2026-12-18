// Headless test for the 3D bowling view's parts that need no GL: the static meshes, the pin lathe,
// the ball sphere, the pose matrices, the look palettes and the shader sources' uniforms.
// Run: node tools/recroom-bowling3d-view-test.mjs   (exit 1 on a failure, summary line last)
import { readFileSync } from 'node:fs';
import { TUNING, sanitizeTuning, bowlingGeometry3d } from '../public/recroom/games/bowling/tuning.js';
import { worldSizes } from '../public/recroom/games/bowling/camera3d.js';
import { buildWorld, buildLaneTop, buildBar, buildTable, buildGutterLights, paintWall, lin, ballColors, extent,
  floorTile, laneCenters, floorMap, floorRow, paintFloor, paintBallAtlas } from '../public/recroom/games/bowling/lane3d.js';
import { pinGeometry, sphereGeometry, poseMatrix, smoothProfile } from '../public/recroom/games/bowling/pinmesh3d.js';
import * as SC from '../public/recroom/games/bowling/scene3d.js';
import { PIN_PROFILE } from '../public/recroom/games/bowling/pinshape.js';

let failures = 0;
let checks = 0;
function check(cond, msg) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL ' + msg);
  }
}
const here = (f) => new URL('../public/recroom/games/bowling/' + f, import.meta.url);

const geo = bowlingGeometry3d({ W: 820, H: 1180, G: 83 }, sanitizeTuning(TUNING));
const sz = worldSizes(geo);

function meshOk(m, name) {
  const nv = m.position.length / 3;
  check(nv > 0 && m.index.length % 3 === 0, `${name}: has triangles`);
  let bad = 0;
  for (let i = 0; i < m.position.length; i++) if (!Number.isFinite(m.position[i]) || !Number.isFinite(m.normal[i])) bad++;
  check(bad === 0, `${name}: every vertex is finite`);
  let oob = 0;
  for (let i = 0; i < m.index.length; i++) if (m.index[i] >= nv) oob++;
  check(oob === 0, `${name}: every index is in range`);
  check(m.normal.length === m.position.length && m.uv.length === nv * 2 && m.extra.length === nv * 4, `${name}: the attribute arrays agree`);
  let nbad = 0;
  for (let v = 0; v < nv; v++) {
    const l = Math.hypot(m.normal[v * 3], m.normal[v * 3 + 1], m.normal[v * 3 + 2]);
    if (Math.abs(l - 1) > 1e-3) nbad++;
  }
  check(nbad === 0, `${name}: unit normals`);
}

// ---- the static world in each look
const panel = { cx: geo.cx, cy: geo.maskY + 100, cz: 3.9 * geo.ph, w: 1200, h: 220, right: [1, 0, 0], up: [0, -0.5, 0.87], n: [0, -0.87, -0.5] };
for (let look = 0; look < 3; look++) {
  const w = buildWorld(geo, sz, look, panel);
  meshOk(w, `world look ${look}`);
  const mats = new Set();
  for (let v = 0; v < w.extra.length / 4; v++) mats.add(w.extra[v * 4]);
  for (const m of [2, 3, 4, 5, 7, 8, 11, 12, 13]) check(mats.has(m), `world look ${look}: material ${m} is used`);
  // nothing in the room lies above the wall or below the pit
  let lo = 1e9;
  for (let v = 0; v < w.position.length / 3; v++) lo = Math.min(lo, w.position[v * 3 + 2]);
  check(lo >= -sz.pitD - 1e-6, `world look ${look}: nothing under the pit's floor`);
  meshOk(buildBar(geo, sz, look), `bar look ${look}`);
  meshOk(buildTable(geo, sz, look), `table look ${look}`);
  check(paintWall(geo, sz, look, panel) === null, `look ${look}: painting needs a DOM and returns null here`);
}
meshOk(buildLaneTop(geo), 'lane top');
meshOk(buildGutterLights(geo, 22), 'gutter lights');
{
  const { XL, XR } = extent(geo);
  check(XL < 0 && XR > geo.W, 'the room is wider than the screen');
  const t = buildLaneTop(geo);
  let xs = [];
  for (let v = 0; v < 4; v++) xs.push(t.position[v * 3]);
  check(Math.abs(Math.min(...xs) - geo.x0) < 1e-3 && Math.abs(Math.max(...xs) - geo.x1) < 1e-3, 'the lane top spans the lane');
}

// ---- the hall's floor: the classic view's painting of one lane's tile, mirrored across
for (const [W, H, G] of [[744, 1133, 0], [820, 1180, 83], [1024, 1366, 40]]) {
  const g = bowlingGeometry3d({ W, H, G }, sanitizeTuning(TUNING));
  const tag = `floor ${W}x${H}`;
  const t = floorTile(g);
  check(t.x0 < g.gx0 && t.x0 + t.pw > g.gx1, `${tag}: the tile holds the lane, its gutters and capping`);
  const m = floorMap(g, 8192);
  check(m.rows <= 8192 && m.w <= 8192, `${tag}: the texture fits an iPad's GL (${m.w}x${m.rows})`);
  check(m.w * m.rows < 16.7e6, `${tag}: under Safari's canvas area`);
  check(m.y0 <= g.maskY && m.y2 > g.foulY + 0.9 * g.approach, `${tag}: it covers the pit to the end of the approach`);
  let up = true;
  for (let y = m.y0; y < m.y2; y += 37) if (floorRow(m, y + 37) <= floorRow(m, y)) up = false;
  check(up && floorRow(m, m.y0) === 0 && Math.abs(floorRow(m, m.y2) - m.rows) < 1.01, `${tag}: rows run down the lane, first to last`);
  check(m.b > m.a, `${tag}: the near end gets more rows a px than the far end`);
  const small = floorMap(g, 2048);
  check(small.rows <= 2048, `${tag}: a small GL limit is kept`);
  const lc = laneCenters(g, g.cx - 1700, g.cx + 1700);
  check(lc.filter((l) => l.ours).length === 1 && lc.some((l) => l.ours && Math.abs(l.c - g.cx) < 1e-6), `${tag}: our lane is one of the hall's`);
  let gap = true;
  for (let i = 1; i < lc.length; i++) if (lc[i].c - lc[i - 1].c < g.gx1 - g.gx0) gap = false;
  check(gap, `${tag}: the hall's lanes do not overlap`);
  check(paintFloor(g, TUNING, 0, () => {}) && typeof document === 'undefined', `${tag}: painting the floor needs a DOM and paints nothing here`);
}
check(paintBallAtlas(0) === null, 'the balls\' atlas needs a DOM');

// ---- the pin
{
  const g = pinGeometry(geo.ph, 40);
  meshOkSimple(g, 'pin');
  let zmax = -1e9;
  let zmin = 1e9;
  let rmax = 0;
  for (let v = 0; v < g.position.length / 3; v++) {
    zmax = Math.max(zmax, g.position[v * 3 + 2]);
    zmin = Math.min(zmin, g.position[v * 3 + 2]);
    rmax = Math.max(rmax, Math.hypot(g.position[v * 3], g.position[v * 3 + 1]));
  }
  check(Math.abs(zmax - geo.ph) < 1e-3 && Math.abs(zmin) < 1e-3, 'the pin stands on z = 0 and is ph tall');
  const prof = Math.max(...PIN_PROFILE.map((p) => p[1])) * geo.ph;
  check(Math.abs(rmax - prof) < 0.03 * prof, `the pin's belly is the regulation radius (${rmax.toFixed(1)} vs ${prof.toFixed(1)})`);
  // triangles agree with the normals (outward faces)
  let agree = 0;
  let total = 0;
  const P = g.position;
  const N = g.normal;
  for (let t = 0; t < g.index.length; t += 3) {
    const a = g.index[t] * 3;
    const b = g.index[t + 1] * 3;
    const c = g.index[t + 2] * 3;
    const ux = P[b] - P[a];
    const uy = P[b + 1] - P[a + 1];
    const uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a];
    const vy = P[c + 1] - P[a + 1];
    const vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    if (nx * N[a] + ny * N[a + 1] + nz * N[a + 2] > 0) agree++;
    total++;
  }
  check(agree / total > 0.97, `pin triangles face outward (${agree}/${total})`);
  check(smoothProfile(64).length === 65, 'the smoothed profile has n + 1 points');
}
// ---- the ball
{
  const g = sphereGeometry(geo.r, 48, 26);
  meshOkSimple(g, 'ball');
  let rmin = 1e9;
  let rmax = 0;
  for (let v = 0; v < g.position.length / 3; v++) {
    const r = Math.hypot(g.position[v * 3], g.position[v * 3 + 1], g.position[v * 3 + 2]);
    rmin = Math.min(rmin, r);
    rmax = Math.max(rmax, r);
  }
  check(Math.abs(rmin - geo.r) < 1e-3 && Math.abs(rmax - geo.r) < 1e-3, 'the ball is a sphere of radius r');
  let agree = 0;
  const P = g.position;
  const N = g.normal;
  for (let t = 0; t < g.index.length; t += 3) {
    const a = g.index[t] * 3;
    const b = g.index[t + 1] * 3;
    const c = g.index[t + 2] * 3;
    const nx = (P[b + 1] - P[a + 1]) * (P[c + 2] - P[a + 2]) - (P[b + 2] - P[a + 2]) * (P[c + 1] - P[a + 1]);
    const ny = (P[b + 2] - P[a + 2]) * (P[c] - P[a]) - (P[b] - P[a]) * (P[c + 2] - P[a + 2]);
    const nz = (P[b] - P[a]) * (P[c + 1] - P[a + 1]) - (P[b + 1] - P[a + 1]) * (P[c] - P[a]);
    if (nx * N[a] + ny * N[a + 1] + nz * N[a + 2] > 0) agree++;
  }
  check(agree / (g.index.length / 3) > 0.95, 'ball triangles face outward');
}
function meshOkSimple(g, name) {
  const nv = g.position.length / 3;
  let bad = 0;
  for (const a of [g.position, g.normal, g.uv]) for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) bad++;
  let oob = 0;
  for (let i = 0; i < g.index.length; i++) if (g.index[i] >= nv) oob++;
  check(bad === 0 && oob === 0 && g.index.length > 0, `${name}: a clean mesh`);
}

// ---- the pose: the quaternion turns the pin's own +z the way v_lane = q v conj(q) says
{
  const m = poseMatrix(1, 0, 0, 0, 10, 20, 30, 1, new Float32Array(16));
  check(m[12] === 10 && m[13] === 20 && m[14] === 30 && m[0] === 1 && m[5] === 1 && m[10] === 1, 'the identity pose is a translation');
  const s = Math.SQRT1_2;
  const q = poseMatrix(s, s, 0, 0, 0, 0, 0, 1, new Float32Array(16)); // a quarter turn about x
  // +z goes to -y; +y goes to +z
  check(Math.abs(q[8]) < 1e-6 && Math.abs(q[9] + 1) < 1e-6 && Math.abs(q[10]) < 1e-6, 'a quarter turn about x takes +z to -y');
  check(Math.abs(q[4]) < 1e-6 && Math.abs(q[5]) < 1e-6 && Math.abs(q[6] - 1) < 1e-6, 'and +y to +z');
  const sc = poseMatrix(1, 0, 0, 0, 0, 0, 0, 2, new Float32Array(16));
  check(sc[0] === 2 && sc[5] === 2 && sc[10] === 2, 'the scale applies');
}

// ---- the looks, the scenes, the ball colours
for (let look = 0; look < 3; look++) {
  const sc = SC.SCENE[look];
  check(sc && sc.kCol.length === 3 && sc.fCol.length === 3 && sc.oil.length === 4 && sc.lampBar.length === 4 && sc.glow.length === 2, `scene ${look}: every field is there`);
  const kd = Math.hypot(...sc.kDir);
  check(Math.abs(kd - 1) < 0.05, `scene ${look}: the key direction is a unit vector`);
  for (let i = 0; i < 6; i++) {
    const c = ballColors(look, i);
    check([c.base, c.dark, c.light, c.swirl].every((v) => v.every(Number.isFinite)), `look ${look}: ball colour ${i}`);
  }
}
check(lin('#ffffff').every((v) => Math.abs(v - 1) < 1e-9) && lin('#000').every((v) => v === 0), 'lin() maps white to 1 and black to 0');

// ---- shader sources: balanced, and every uniform the view sets exists in the shaders
{
  for (const k of ['WORLD_VS', 'WORLD_FS', 'PIN_VS', 'PIN_FS', 'BALL_FS', 'DEPTH_VS', 'DEPTH_FS', 'DECAL_VS', 'DECAL_FS', 'GLOW_VS', 'GLOW_FS', 'FULL_VS', 'FULL_FS']) {
    const s = SC[k];
    check(typeof s === 'string' && s.startsWith('#version 300 es'), `${k} is a GLSL ES 3.00 source`);
    const o = (s.match(/\{/g) || []).length;
    const c = (s.match(/\}/g) || []).length;
    const p = (s.match(/\(/g) || []).length - (s.match(/\)/g) || []).length;
    check(o === c && p === 0, `${k}: braces and parentheses balance`);
  }
  const src = readFileSync(here('view3d.js'), 'utf8');
  const all = Object.values(SC).filter((v) => typeof v === 'string').join('\n');
  const declared = new Set([...all.matchAll(/uniform\s+\w+\s+(\w+)/g)].map((m) => m[1]));
  const used = new Set([...src.matchAll(/\bu\.(u[A-Z]\w*)/g)].map((m) => m[1]));
  const U = new Set([...src.matchAll(/\bU\.(u[A-Z]\w*)/g)].map((m) => m[1]));
  const missing = [...used, ...U].filter((n) => !declared.has(n));
  check(missing.length === 0, `every uniform view3d sets is declared in a shader${missing.length ? ' (missing: ' + missing.join(', ') + ')' : ''}`);
}

// ---- house rules: no em dashes in what this package owns
for (const f of ['view3d.js', 'camera3d.js', 'lane3d.js', 'scene3d.js', 'pinmesh3d.js']) {
  check(!readFileSync(here(f), 'utf8').includes('\u2014'), `${f}: no em dashes`);
}
for (const f of ['../../dev/bowling3d.js', '../../dev/bowling3d.html']) {
  check(!readFileSync(here(f), 'utf8').includes('\u2014'), `${f}: no em dashes`);
}

console.log(`recroom-bowling3d-view-test: ${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ''}`);
process.exit(failures ? 1 : 0);
