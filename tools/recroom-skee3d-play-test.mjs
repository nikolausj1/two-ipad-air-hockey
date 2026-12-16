// Headless test for skee3d's replay maths (games/skee3d/replay.js) and the runner's pure bits.
// Run: node tools/recroom-skee3d-play-test.mjs   (prints "N/N checks passed" last, exit 1 on a failure)
// See docs/rec-room/CONTRACT-skee3d.md sections 0 and 7.
import { geometry } from '../public/recroom/games/skee3d/tuning.js';
import { createSim, DT, LIVE_S } from '../public/recroom/games/skee3d/sim.js';
import { minEyeZ, soloWorld, viewCamera } from '../public/recroom/games/skee3d/camera.js';
import { createRecorder, planReplay, replayShot, replayIndex, smoothPoint, exitShot, lipIndex, REPLAY, HZ } from '../public/recroom/games/skee3d/replay.js';
import { loadView, VIEW_KEY } from '../public/recroom/games/skee3d/play.js';

let checks = 0;
let failures = 0;
function check(cond, msg) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL ' + msg);
  } else console.log('ok   ' + msg);
}

const geo = geometry();
const r = geo.ballR;
const DEG = Math.PI / 180;

// ---- the recorder ----------------------------------------------------------------------------------
{
  const rec = createRecorder(12);
  check(rec.capacity >= 12 * HZ, `the recorder holds a 12 s roll (${rec.capacity} samples)`);
  for (let i = 0; i < 100; i++) rec.push([i, i * 2, i * 3], [0, 0, Math.sin(i * 0.01), Math.cos(i * 0.01)]);
  const p = rec.pAt(10.5, [0, 0, 0]);
  check(rec.count === 100 && Math.abs(p[0] - 10.5) < 1e-4 && Math.abs(p[1] - 21) < 1e-4 && Math.abs(p[2] - 31.5) < 1e-4, 'samples are read back, and a fractional index interpolates');
  check(rec.pAt(-5, [0, 0, 0])[0] === 0 && rec.pAt(500, [0, 0, 0])[0] === 99, 'an index out of range is clamped');
  const q = rec.qAt(33.3, [0, 0, 0, 1]);
  check(Math.abs(Math.hypot(q[0], q[1], q[2], q[3]) - 1) < 1e-5, 'an interpolated orientation is a unit quaternion');
  rec.markNow();
  check(rec.mark === 99, 'the mark is the newest sample');
  // a ring: past capacity the oldest samples fall off and the mark moves with its sample
  const rec2 = createRecorder(1);
  const cap = rec2.capacity;
  for (let i = 0; i < cap + 50; i++) {
    rec2.push([i, 0, 0], [0, 0, 0, 1]);
    if (i === cap - 1) rec2.markNow();
  }
  check(rec2.count === cap && rec2.total === cap + 50, `a full ring keeps its newest ${cap} samples`);
  check(rec2.pAt(0, [0, 0, 0])[0] === 50 && rec2.pAt(cap - 1, [0, 0, 0])[0] === cap + 49, 'the oldest is the 51st pushed, the newest the last');
  check(rec2.mark === cap - 1 - 50 && rec2.pAt(rec2.mark, [0, 0, 0])[0] === cap - 1, 'the mark still names the sample it was set on');
  rec2.reset();
  check(rec2.count === 0 && rec2.mark === -1, 'reset empties it');
}

// ---- real 100s from the sim ----------------------------------------------------------------------------
function rollRecord(speed, aim, x0 = 0, seed = 5) {
  const sim = createSim({ geo, seed });
  const rec = createRecorder(12);
  const a = aim * DEG;
  sim.roll({ pos: [x0, 0.5, r], vel: [Math.sin(a) * speed, Math.cos(a) * speed, 0], spin: [0, 0, 0] });
  rec.push(sim.ball.p, sim.ball.q);
  let drop = null;
  let k = 0;
  while ((sim.live || !sim.settled) && k++ < (LIVE_S + 2) * HZ) {
    const ev = sim.step(DT);
    if (sim.ball && !sim.settled) rec.push(sim.ball.p, sim.ball.q);
    for (const e of ev) if (e.t === 'drop') drop = e;
    if (drop && rec.mark < 0) rec.markNow();
    if (drop && sim.settled) break;
  }
  return { rec, drop, sim };
}

const cases = [
  [4.6, 4.6, 'c100r'],
  [4.6, -4.6, 'c100l'],
  [4.5, 5.25, 'c100r'],
  [4.7, -5.5, 'c100l'],
  [4.4, 4.0, 'c100r'],
];
let all = 0;
let worstStep = 0;
let worstTStep = 0;
let minDist = Infinity;
let maxDist = 0;
let worstClear = Infinity;
let worstAngle = 0;
let badNum = 0;
let monotone = true;
for (const [sp, aim, want] of cases) {
  const { rec, drop } = rollRecord(sp, aim);
  check(!!drop && drop.value === 100 && drop.ring === want, `launch ${sp} m/s at ${aim} deg drops in ${want} (${drop ? drop.ring : 'no drop'})`);
  if (!drop) continue;
  const plan = planReplay(rec, geo);
  check(!!plan, `${want}: a plan is made`);
  if (!plan) continue;
  check(plan.i0 >= 0 && plan.i0 < plan.lip + 1 && plan.drop <= plan.i1 && plan.i1 <= rec.count - 1, `${want}: the replay runs from before the lip (${plan.i0} <= lip ${plan.lip}) to after the drop (${plan.drop} <= ${plan.i1})`);
  check(plan.dur >= REPLAY.minS - 1e-9 && plan.dur <= REPLAY.maxS + 1e-9, `${want}: it lasts ${plan.dur.toFixed(2)} s (${REPLAY.minS} to ${REPLAY.maxS})`);
  const rate = (plan.i1 - plan.i0) / HZ / plan.dur;
  check(rate <= REPLAY.maxRate + 1e-9 && rate >= 0.2, `${want}: slow motion: ${rate.toFixed(3)}x (0.2 to ${REPLAY.maxRate}x; ${REPLAY.slow}x for an ordinary flight)`);
  check(plan.side === (want === 'c100r' ? -1 : 1), `${want}: the camera swings towards the middle (${plan.side})`);
  const sh = { eye: [0, 0, 0], target: [0, 0, 0], fov: 0 };
  const b = [0, 0, 0];
  let prev = null;
  let prevIdx = -1;
  const N = 400;
  for (let k = 0; k <= N; k++) {
    const s = k / N;
    replayShot(rec, plan, geo, s, sh);
    const idx = replayIndex(plan, s);
    if (idx < prevIdx) monotone = false;
    prevIdx = idx;
    if (![...sh.eye, ...sh.target, sh.fov].every(Number.isFinite)) badNum++;
    all++;
    rec.pAt(idx, b);
    const d = Math.hypot(sh.eye[0] - b[0], sh.eye[1] - b[1], sh.eye[2] - b[2]);
    minDist = Math.min(minDist, d);
    maxDist = Math.max(maxDist, d);
    worstClear = Math.min(worstClear, sh.eye[2] - minEyeZ(geo, sh.eye[0], sh.eye[1], REPLAY.margin));
    // the ball is in the picture: angle between the view direction and the ball
    const f = [sh.target[0] - sh.eye[0], sh.target[1] - sh.eye[1], sh.target[2] - sh.eye[2]];
    const fl = Math.hypot(...f);
    const v = [b[0] - sh.eye[0], b[1] - sh.eye[1], b[2] - sh.eye[2]];
    const vl = Math.hypot(...v);
    const ang = Math.acos(Math.max(-1, Math.min(1, (f[0] * v[0] + f[1] * v[1] + f[2] * v[2]) / (fl * vl)))) / DEG;
    worstAngle = Math.max(worstAngle, ang);
    if (prev) {
      worstStep = Math.max(worstStep, Math.hypot(sh.eye[0] - prev.eye[0], sh.eye[1] - prev.eye[1], sh.eye[2] - prev.eye[2]));
      worstTStep = Math.max(worstTStep, Math.hypot(sh.target[0] - prev.target[0], sh.target[1] - prev.target[1], sh.target[2] - prev.target[2]));
    }
    prev = { eye: sh.eye.slice(), target: sh.target.slice() };
  }
  // the first shot is low behind the ball, the last looks down into the pocket
  replayShot(rec, plan, geo, 0, sh);
  rec.pAt(plan.i0, b);
  check(sh.eye[1] < b[1] && sh.eye[2] - b[2] < 0.12, `${want}: it starts behind the ball (${(b[1] - sh.eye[1]).toFixed(2)} m) and low (${(sh.eye[2] - b[2]).toFixed(2)} m above it)`);
  replayShot(rec, plan, geo, 1, sh);
  rec.pAt(plan.i1, b); // the ball at the last step (sunk in its hole)
  const down = Math.atan2(sh.eye[2] - b[2], Math.hypot(sh.eye[0] - b[0], sh.eye[1] - b[1])) / DEG;
  check(down > 55, `${want}: it ends looking down into the pocket (${down.toFixed(0)} degrees)`);
  const ring = geo.rings.find((x) => x.id === want);
  const wp = geo.fromBoard(ring.c[0], ring.c[1], 0, [0, 0, 0]);
  check(Math.hypot(sh.target[0] - wp[0], sh.target[1] - wp[1]) < 0.06, `${want}: and its aim is the pocket`);
}
check(badNum === 0, `${all} shots: every number is finite`);
check(monotone, 'the recorded index only moves forward');
check(worstClear >= -1e-9, `${all} shots: the eye is never below camera.js minEyeZ (worst margin ${(worstClear * 1000).toFixed(1)} mm)`);
check(minDist > 0.2 && maxDist < 0.6, `the eye stays ${minDist.toFixed(2)} to ${maxDist.toFixed(2)} m from the ball (0.2 to 0.6)`);
check(worstStep < 0.03, `smooth: the eye moves at most ${(worstStep * 1000).toFixed(1)} mm in a 1/400 of the replay (< 30)`);
check(worstTStep < 0.03, `smooth: the aim moves at most ${(worstTStep * 1000).toFixed(1)} mm in a 1/400 of the replay (< 30)`);
check(worstAngle < 22, `the ball stays near the middle of the picture (worst ${worstAngle.toFixed(1)} degrees off the aim; half the lens is 27 to 33)`);

// ---- a short and a no-lip recording ----------------------------------------------------------------------
{
  const rec = createRecorder(12);
  for (let i = 0; i < 5; i++) rec.push([0, 1, r], [0, 0, 0, 1]);
  check(planReplay(rec, geo) === null, 'a recording of five steps makes no replay');
  const rec2 = createRecorder(12);
  for (let i = 0; i < 60; i++) rec2.push([0, 0.5 + i * 0.01, r], [0, 0, 0, 1]);
  check(lipIndex(rec2, geo) === 0, 'a ball that never reaches the lip: the lip index is 0');
  const pl = planReplay(rec2, geo);
  check(pl && pl.i0 === 0 && pl.dur >= REPLAY.minS, 'it still plans from the start, at least the shortest duration');
}

// ---- the smoothed path --------------------------------------------------------------------------------------
{
  const rec = createRecorder(12);
  for (let i = 0; i < 200; i++) rec.push([0, i * 0.01, 0.1 + (i % 2 ? 0.02 : -0.02)], [0, 0, 0, 1]); // a jittering ball
  const a = smoothPoint(rec, 100, 0.09, [0, 0, 0]);
  check(Math.abs(a[2] - 0.1) < 0.002 && Math.abs(a[1] - 1) < 1e-6, 'the smoothed path takes the jitter out and keeps the place');
  const e = smoothPoint(rec, 0, 0.09, [0, 0, 0]);
  const e2 = [0, 0, 0];
  rec.pAt(0, e2);
  check(Math.abs(e[1] - e2[1]) < 1e-9, 'at the ends the window shrinks to the sample itself');
}

// ---- the way out ----------------------------------------------------------------------------------------------
{
  const world = soloWorld(844, 390);
  const cam = viewCamera('stand', world, geo);
  const a = { eye: [0.1, 2.9, 0.5], target: [0.28, 3.0, 0.2], fov: 54 };
  const o = { eye: [0, 0, 0], target: [0, 0, 0], fov: 0 };
  exitShot(a, cam, 0, o);
  check(Math.abs(o.eye[0] - a.eye[0]) < 1e-12 && Math.abs(o.eye[2] - a.eye[2]) < 1e-12 && Math.abs(o.fov - a.fov) < 1e-9, 'the way out starts at the last shot');
  exitShot(a, cam, 1, o);
  check(Math.abs(o.eye[1] - cam.ey) < 1e-12 && Math.abs(o.eye[2] - cam.ez) < 1e-12, 'and ends at the player camera');
  const hfov = (2 * Math.atan(cam.W / 2 / cam.F)) / DEG;
  check(Math.abs(o.fov - hfov) < 1e-9, 'with its lens');
  let top = 0;
  let low = Infinity;
  let smooth = 0;
  let pz = null;
  for (let k = 0; k <= 100; k++) {
    exitShot(a, cam, k / 100, o);
    top = Math.max(top, o.eye[2]);
    low = Math.min(low, o.eye[2]);
    if (pz != null) smooth = Math.max(smooth, Math.abs(o.eye[2] - pz));
    pz = o.eye[2];
  }
  check(top > Math.max(a.eye[2], cam.ez) + 0.3 && low >= Math.min(a.eye[2], cam.ez) - 1e-9, `it rises as it goes (to ${top.toFixed(2)} m) and never dips under its ends`);
  check(smooth < 0.05, 'and moves smoothly');
}

// ---- the saved view ---------------------------------------------------------------------------------------------
{
  const store = {};
  globalThis.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => (store[k] = String(v)), removeItem: (k) => delete store[k] };
  check(loadView() === 'stand', "no saved view: 'stand'");
  store[VIEW_KEY] = JSON.stringify('top');
  check(loadView() === 'top', "'top' is read back");
  store[VIEW_KEY] = JSON.stringify('ball');
  check(loadView() === 'ball' && loadView(true) === 'stand', "'ball' is read back, but with reduced motion it is 'stand'");
  store[VIEW_KEY] = JSON.stringify('sideways');
  check(loadView() === 'stand', "an unknown value is 'stand'");
  store[VIEW_KEY] = '{not json';
  check(loadView() === 'stand', "a broken value is 'stand'");
  delete globalThis.localStorage;
}

console.log(`${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
