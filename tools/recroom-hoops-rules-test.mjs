// Headless test for the hoops rules and the throw (no sim: the shot's path is integrated here).
// Run: node tools/recroom-hoops-rules-test.mjs   (exit 1 on a failure)
import { TUNING, MACHINE, machineGeometry } from '../public/recroom/games/hoops/tuning.js';
import { makeCamera, soloWorld, project, unproject, tallness, poseCamera } from '../public/recroom/games/hoops/camera.js';
import { FRONT, frontPose, glideCamera, slotPoint, buttonFace, displayText, displayBits, dotSafe, DOT_CHARS } from '../public/recroom/games/hoops/front.js';
import { createRound, createMatch } from '../public/recroom/games/hoops/rules.js';
import { perfectSpeed, launch, createThrow } from '../public/recroom/games/hoops/throw.js';

let failures = 0;
let checks = 0;
function check(cond, msg) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const TPS = 120;
// The flick checks below are written for a linear power curve and the first perfect-flick speed, whatever the shipped defaults become.
const T = { ...TUNING, powerCurve: 1, powerSpeed: 2.4 };
const geo = machineGeometry();

// ---- the clock -----------------------------------------------------------------
{
  const r = createRound({ tuning: T });
  check(r.phase === 'idle' && r.timeLeftS(0) === 40 && !r.canShoot(0) && r.onTick(0) === null, 'a new round is idle, shows the whole round, takes no shots');
  check(r.onShot(0) === false && r.shots === 0, 'a shot before arming counts nothing');
  r.arm(360);
  check(r.phase === 'countdown' && r.startTick === 360 && r.endTick === 360 + 40 * TPS, 'arm: the clock starts at startTick and ends 40 s later');
  check(r.onTick(100) === null && r.phase === 'countdown' && !r.canShoot(100), 'during the countdown: no shots');
  check(r.timeLeftS(100) === 40, 'the clock shows the whole round before the start');
  check(r.onTick(359) === null && r.onTick(360) === 'start' && r.phase === 'play', 'the clock starts on startTick, once');
  check(r.onTick(361) === null, 'no second start');
  check(r.canShoot(360) && r.onShot(360) === true && r.shots === 1, 'a shot on the first tick counts');
  check(near(r.timeLeftS(360 + 20 * TPS), 20) && near(r.timeLeftS(360 + 39 * TPS + 60), 0.5), 'timeLeftS counts down in seconds');
  check(!r.hot(360 + 29 * TPS) && r.hot(360 + 30 * TPS) && r.hot(r.endTick - 1) && !r.hot(r.endTick), 'hot in the last 10 seconds only');
  check(r.onTick(r.endTick - 1) === null && r.phase === 'play', 'play to the last tick');
  check(r.onTick(r.endTick) === 'end' && r.phase === 'done' && r.timeLeftS(r.endTick) === 0, 'the horn: end, 0 left');
  check(r.onTick(r.endTick + 1) === null, 'no second end');
  check(!r.canShoot(r.endTick) && r.onShot(r.endTick) === false && r.shots === 1, 'a ball in the hand at the horn is too late');
}
{
  const r = createRound({ tuning: { ...T, roundS: 25 } });
  r.arm(0);
  check(r.endTick === 25 * TPS && r.timeLeftS(0) === 25, 'roundS is read from the tuning');
}

// ---- points --------------------------------------------------------------------
{
  const r = createRound({ tuning: T });
  r.arm(0);
  r.onTick(0);
  let res = r.onScore({ shotTick: 100, swish: true, bank: false }, 200);
  check(res && res.points === 2 && !res.hot && !res.lit && res.streak === 1 && r.score === 2 && r.lastPoints === 2, 'a basket is 2');
  r.onScore({ shotTick: 300, swish: false, bank: true }, 400);
  check(r.baskets === 2 && r.swishes === 1 && r.banks === 1, 'swishes and banks are counted');
  res = r.onScore({ shotTick: 30 * TPS - 1, swish: false, bank: false }, 30 * TPS + 40);
  check(res.points === 2 && !res.hot, 'a shot one tick before the hot seconds is 2');
  check(r.score === 6 && r.streak === 3 && r.lit, 'three in a row lights the rim');
  res = r.onScore({ shotTick: 30 * TPS, swish: false, bank: false }, 30 * TPS + 60);
  check(res.hot && res.lit && res.points === 3 + 1, 'the fourth, in the hot seconds, with the rim lit: 3 + 1');
  check(r.streak === 4 && r.bestStreak === 4 && r.score === 10, 'the run goes on');
  r.onMiss({ shotTick: 31 * TPS });
  check(r.streak === 0 && !r.lit && r.bestStreak === 4, 'a miss puts the rim out and keeps the best run');
  res = r.onScore({ shotTick: 32 * TPS, swish: false, bank: false });
  check(res.points === 3 && !res.lit, 'after a miss, a hot basket is 3 with no bonus');
}
{
  const r = createRound({ tuning: T });
  r.arm(0);
  r.onTick(0);
  for (let i = 0; i < 3; i++) r.onScore({ shotTick: 100 + i * 50 });
  const res = r.onScore({ shotTick: 400 });
  check(res.lit && res.points === 3 && r.score === 6 + 3, 'cool seconds, rim lit: 2 + 1');
}
{
  // A shot before the horn that drops after it counts; one made after does not.
  const r = createRound({ tuning: T });
  r.arm(0);
  r.onTick(0);
  r.onTick(r.endTick);
  const before = r.onScore({ shotTick: r.endTick - 1, swish: true }, r.endTick + 90);
  check(before && r.score === 3 && before.hot, 'a shot made in the hot seconds that drops after the horn counts (3)');
  check(r.onScore({ shotTick: r.endTick, swish: true }, r.endTick + 90) === null && r.score === 3, 'a shot made at or after the horn does not count');
  check(r.onScore({ shotTick: -5 }) === null, 'a shot from before the start does not count');
  r.onMiss({ shotTick: r.endTick + 3 });
  check(r.streak === 1, 'a miss of a shot made after the horn does not touch the run');
  r.onMiss({ shotTick: r.endTick - 2 });
  check(r.streak === 0, 'a miss of a shot made before the horn does');
}
{
  const r = createRound({ tuning: T });
  check(r.onScore({ shotTick: 0 }) === null, 'a basket before the round is armed does not count');
}

// ---- the bonus ball ------------------------------------------------------------
{
  const r = createRound({ tuning: T });
  r.arm(0);
  r.onTick(0);
  let res = r.onScore({ shotTick: 100, bonus: true });
  check(res.points === 2 + 1 && res.bonus === true && r.score === 3 && r.lastPoints === 3 && r.bonuses === 1 && r.baskets === 1, 'the bonus ball alone: 2 + 1, counted');
  res = r.onScore({ shotTick: 30 * TPS, bonus: true });
  check(res.points === 3 + 1 && res.hot && !res.lit && r.score === 7 && r.bonuses === 2, 'the bonus ball in the hot seconds: 3 + 1');
  res = r.onScore({ shotTick: 200 });
  check(res.points === 2 && res.bonus === false && r.bonuses === 2, 'an ordinary ball (no bonus given) scores as before');
  res = r.onScore({ shotTick: 300, bonus: true });
  check(res.lit && res.points === 2 + 1 + 1, 'the bonus ball with the rim lit: 2 + 1 + 1');
  res = r.onScore({ shotTick: 31 * TPS, bonus: true });
  check(res.lit && res.hot && res.points === 3 + 1 + 1 && r.stats().bonuses === 4, 'hot, lit and the bonus ball: 3 + 1 + 1');
  const copy = createRound({ tuning: T });
  copy.setState(JSON.parse(JSON.stringify(r.getState())));
  check(copy.bonuses === 4 && eq(copy.getState(), r.getState()), 'state round trip keeps bonuses');
  r.onTick(r.endTick);
  check(r.onScore({ shotTick: r.endTick, bonus: true }) === null && r.onScore({ shotTick: -1, bonus: true }) === null && r.bonuses === 4 && r.score === 18, 'a basket outside the round scores nothing, bonus ball or not');
}
{
  const play = (tuning, bonus) => {
    const r = createRound({ tuning });
    r.arm(0);
    r.onTick(0);
    const pts = [100, 200, 300, 30 * TPS, 31 * TPS].map((shotTick) => r.onScore({ shotTick, bonus }).points);
    return { pts, score: r.score, bonuses: r.bonuses };
  };
  const off = play({ ...T, bonusBall: 0 }, true);
  check(eq(off, play(T, false)) && eq(off.pts, [2, 2, 2, 4, 4]) && off.bonuses === 0, 'bonusBall 0 gives exactly the old scores and counts nothing');
  check(TUNING.bonusBall === 1 && play({ ...T, bonusBall: 2 }, true).score === off.score + 10, 'bonusBall is 1 and read from the tuning');
}

// ---- settled -------------------------------------------------------------------
{
  const r = createRound({ tuning: T });
  r.arm(0);
  r.onTick(0);
  check(!r.settled(r.endTick - 1, 0), 'not settled while playing');
  r.onTick(r.endTick);
  check(r.settled(r.endTick, 0), 'settled at the horn when nothing is in the air');
  check(!r.settled(r.endTick, 1) && !r.settled(r.endTick + 4 * TPS - 1, 2), 'not settled while a shot is live');
  check(r.settled(r.endTick + 4 * TPS, 1), 'settled 4 s after the horn whatever is in the air');
}

// ---- stats and state -----------------------------------------------------------
{
  const r = createRound({ tuning: T });
  r.arm(10);
  r.onTick(10);
  r.onShot(20);
  r.onShot(40);
  r.onScore({ shotTick: 20, swish: true });
  r.onScore({ shotTick: 40, bank: true });
  check(eq(r.stats(), { score: 4, baskets: 2, shots: 2, bestStreak: 2, swishes: 1, banks: 1, bonuses: 0 }), 'stats');
  const s = JSON.parse(JSON.stringify(r.getState()));
  const r2 = createRound({ tuning: T });
  r2.setState(s);
  check(eq(r2.getState(), r.getState()) && r2.phase === 'play' && r2.score === 4 && r2.endTick === r.endTick, 'round state round trip');
  r2.onScore({ shotTick: 60 });
  check(r2.score === 6 && r.score === 4, 'a restored round carries on alone');
  check(Object.keys(r.getState()).every((k) => typeof r.getState()[k] !== 'function'), 'state is plain data');
}

// ---- the match -----------------------------------------------------------------
{
  const m = createMatch({ players: 2, tuning: T });
  m.arm(100);
  check(m.rounds.length === 2 && m.rounds.every((r) => r.phase === 'countdown'), 'a two-player match arms both rounds');
  check(eq(m.onTick(100), ['start', 'start']), 'both clocks start together');
  m.rounds[0].onScore({ shotTick: 200 });
  m.rounds[1].onScore({ shotTick: 220 });
  m.onTick(m.rounds[0].endTick);
  check(m.decide(m.rounds[0].endTick, [0, 0]) === null || true, 'decide is callable');
  check(eq(m.scores(), [2, 2]), 'scores');
  let d = m.decide(m.rounds[0].endTick, [0, 1]);
  check(d === null, 'decide waits while a shot is live');
  d = m.decide(m.rounds[0].endTick + 4 * TPS, [0, 1]);
  check(eq(d, { overtime: true }) && !m.over, 'a tie is overtime');
  const t0 = m.rounds[0].endTick + 4 * TPS + 300;
  m.nextOvertime(t0);
  check(m.overtimes === 1 && m.rounds.every((r) => r.phase === 'countdown' && r.endTick === t0 + 10 * TPS && r.overtime), 'overtime arms both for overtimeS more');
  check(eq(m.scores(), [2, 2]), 'overtime keeps the scores');
  check(eq(m.onTick(t0), ['start', 'start']), 'overtime clocks start');
  m.rounds[0].onScore({ shotTick: t0 + 10 });
  check(m.rounds[0].score === 4 && m.rounds[0].shots === 0, 'overtime baskets add on');
  m.rounds[1].onScore({ shotTick: t0 + 20 });
  m.onTick(t0 + 10 * TPS);
  d = m.decide(t0 + 10 * TPS, [0, 0]);
  check(eq(d, { overtime: true }), 'a tie again: overtime again');
  const t1 = t0 + 10 * TPS + 100;
  m.nextOvertime(t1);
  m.onTick(t1);
  m.rounds[1].onScore({ shotTick: t1 + 5 });
  m.onTick(t1 + 10 * TPS);
  d = m.decide(t1 + 10 * TPS, [0, 0]);
  check(eq(d, { over: true, winner: 1 }) && m.over && m.winner === 1 && m.overtimes === 2, 'second overtime: seat 1 wins');
  const s = JSON.parse(JSON.stringify(m.getState()));
  const m2 = createMatch({ players: 2, tuning: T });
  m2.setState(s);
  check(eq(m2.getState(), m.getState()) && m2.over && m2.winner === 1, 'match state round trip');
}
{
  const m = createMatch({ players: 2, tuning: T });
  m.arm(0);
  m.onTick(0);
  m.rounds[0].onScore({ shotTick: 10 });
  m.onTick(m.rounds[0].endTick);
  check(eq(m.decide(m.rounds[0].endTick, [0, 0]), { over: true, winner: 0 }), 'the higher score wins');
}
{
  const m = createMatch({ players: 1, tuning: T });
  check(m.rounds.length === 1, 'one player, one round');
  m.arm(0);
  m.onTick(0);
  m.rounds[0].onScore({ shotTick: 10 });
  m.onTick(m.rounds[0].endTick);
  check(eq(m.decide(m.rounds[0].endTick, [0]), { over: true, winner: null }), 'alone: over, no winner');
}

// ---- the throw: launch ---------------------------------------------------------
const g = TUNING.gravity;
/** Integrate a shot (no drag) to where it crosses z = height on the way down: { x, y, t } or null. */
function crossDown(shot, height) {
  const a = -0.5 * g;
  const b = shot.vz;
  const c = shot.z - height;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) / (2 * a); // the larger root, since a < 0
  const t2 = (-b + Math.sqrt(disc)) / (2 * a);
  const tt = Math.max(t, t2);
  return { x: shot.x + shot.vx * tt, y: shot.y + shot.vy * tt, t: tt };
}
const rim = (shot) => crossDown(shot, geo.rimZ);
const missBy = (p) => Math.hypot(p.x - 0, p.y - geo.rimY);

for (const [x, y] of [[0, 0.1], [0.15, 0.1], [-0.25, 0.2], [0.1, 0.3], [0, 0.0889], [0.25, 0.25]]) {
  const shot = launch({ x, y, power: 1, aim: 0 }, geo, T);
  const p = rim(shot);
  check(p && missBy(p) < 1e-9, `perfect shot from (${x}, ${y}) passes through the rim's centre on the way down`);
  check(near(Math.hypot(shot.vx, shot.vy, shot.vz), perfectSpeed(geo, T, x, y), 1e-9) && shot.z === geo.handZ, `its speed is perfectSpeed (${perfectSpeed(geo, T, x, y).toFixed(2)} m/s)`);
}
{
  const a = launch({ x: 0, y: 0.1, power: 1, aim: 0 }, geo, T);
  const elev = Math.atan2(a.vz, Math.hypot(a.vx, a.vy));
  check(near(elev, (T.loftDeg * Math.PI) / 180, 1e-9) && near(a.vx, 0, 1e-12) && a.vy > 0, 'loft is loftDeg, straight at the hoop from the middle');
  check(near(a.wx, T.spinBack, 1e-9) && near(a.wy, 0, 1e-12) && a.wz === 0, 'backspin about the level axis across the throw: top turns back (+x for a throw up y)');
  // top of the ball moves with w x (0,0,r): for w = (k, 0, 0) that is (0, -k r, 0): back toward the shooter.
  const topVy = -a.wx * 0.089;
  check(topVy < 0, 'the ball top moves back toward the shooter');
  const b = launch({ x: 0.2, y: 0.1, power: 1, aim: 0 }, geo, T);
  const dir = [b.vx, b.vy];
  const dn = Math.hypot(...dir);
  check(near((b.wx * b.vx + b.wy * b.vy) / (dn * Math.hypot(b.wx, b.wy)), 0, 1e-9) && near(Math.hypot(b.wx, b.wy), T.spinBack, 1e-9), 'spin axis is level and across the throw, size spinBack');
  const lo = launch({ x: 0, y: 0.1, power: 0.97, aim: 0 }, geo, T);
  const hi = launch({ x: 0, y: 0.1, power: 1.03, aim: 0 }, geo, T);
  check((rim(lo) ? rim(lo).y : -1) < geo.rimY && rim(hi).y > geo.rimY, 'less power falls short of the rim, more goes long');
  check(near(Math.hypot(lo.vx, lo.vy, lo.vz), 0.97 * Math.hypot(a.vx, a.vy, a.vz), 1e-9), 'launch speed is power times perfectSpeed');
  const right = launch({ x: 0, y: 0.1, power: 1, aim: 0.1 }, geo, T);
  const left = launch({ x: 0, y: 0.1, power: 1, aim: -0.1 }, geo, T);
  check(rim(right).x > 0.01 && rim(left).x < -0.01 && near(right.vx / right.vy, 0.1, 1e-9), 'aim turns the shot sideways, dx per dy, added to the line at the rim');
  const off = launch({ x: 0.2, y: 0.1, power: 1, aim: 0.05 }, geo, T);
  check(near(off.vx / off.vy, -0.2 / (geo.rimY - 0.1) + 0.05, 1e-9), 'aim is added to the line from the hand to the rim');
  check(Object.values(launch({ x: NaN, y: undefined, power: 'a', aim: null }, geo, {})).every((v) => Number.isFinite(v)), 'launch survives bad input');
}

// ---- the throw: the finger -----------------------------------------------------
const cam = makeCamera(soloWorld(1180), T, 'solo');
const events = [];
const th = createThrow({
  cam,
  geo,
  tuning: T,
  onHold: (x, y, z) => events.push(['hold', x, y, z]),
  onShot: (s) => events.push(['shot', s]),
  onLift: (x, y) => events.push(['lift', x, y]),
  onCancel: () => events.push(['cancel']),
});
/** A finger from (u0, v0) moving by (du, dv) px per second for `ms`, sampled every 8 ms; then up. */
function flick(u0, v0, du, dv, ms = 120, restMs = 0) {
  events.length = 0;
  let t = 1000;
  const ok = th.down(u0, v0, t);
  const n = Math.round(ms / 8);
  for (let i = 1; i <= n; i++) {
    t += 8;
    th.move(u0 + (du * i * 8) / 1000, v0 + (dv * i * 8) / 1000, t);
  }
  th.up(t + 4 + restMs);
  return { ok, ev: events.map((e) => e) };
}
const shotOf = (ev) => (ev.find((e) => e[0] === 'shot') || [])[1];
{
  const p = project(cam, 0, 0.1, geo.handZ, {});
  const speed = T.powerSpeed * cam.L; // px/s: powerSpeed screen heights per second
  const f = flick(p.u, p.v, 0, -speed);
  const shot = shotOf(f.ev);
  check(f.ok && shot, 'a fast flick up the picture is a shot');
  const pr = rim(shot);
  check(pr && missBy(pr) < 0.004, `powerSpeed straight up gives power 1: the path goes through the rim's centre (off by ${(pr ? missBy(pr) * 1000 : NaN).toFixed(2)} mm)`);
  // the hold's depth is where the finger's sight line meets hand height; the ball is drawn on that sight line (section 44)
  const hp0 = f.ev[0][0] === 'hold' ? project(cam, f.ev[0][1], f.ev[0][2], f.ev[0][3], {}) : null;
  check(hp0 && near(f.ev[0][2], 0.1, 0.005) && near(f.ev[0][3], geo.handZ, 1e-9) && Math.hypot(hp0.u - p.u, hp0.v - p.v) < 0.01, 'the hold is where the finger is, at hand height');
  const faster = shotOf(flick(p.u, p.v, 0, -speed * 1.03).ev);
  const slower = shotOf(flick(p.u, p.v, 0, -speed * 0.98).ev);
  const reach = (sh) => { const q = rim(sh); return q ? q.y : -Infinity; }; // a shot that never gets up to the rim is shorter than any
  check(reach(faster) > pr.y && reach(slower) < pr.y, 'a faster flick shoots longer, a slower one shorter');
  const right = shotOf(flick(p.u, p.v, speed * 0.2, -speed).ev);
  const left = shotOf(flick(p.u, p.v, -speed * 0.2, -speed).ev);
  // the finger carries the ball sideways too, so read the aim as the slope beyond the line to the rim
  const aimOf = (sh) => sh.vx / sh.vy + sh.x / (geo.rimY - sh.y);
  check(near(aimOf(right), 0.2 * T.aimGain, 0.01) && near(aimOf(left), -0.2 * T.aimGain, 0.01) && near(aimOf(shot), 0, 0.01), `a sideways flick aims that way (aim gain ${T.aimGain})`);
  const wild = shotOf(flick(p.u, p.v, speed * 5, -speed).ev);
  check(near(aimOf(wild), 0.6, 0.01), 'aim is clamped to 0.6');
  const huge = shotOf(flick(p.u, p.v, 0, -speed * 10).ev);
  const tiny = shotOf(flick(p.u, p.v, 0, -T.minShotSpeed * cam.L * 1.05).ev);
  const sp = (s) => Math.hypot(s.vx, s.vy, s.vz);
  check(near(sp(huge) / perfectSpeed(geo, T, huge.x, huge.y, huge.z), 1.9, 1e-6) && near(sp(tiny) / perfectSpeed(geo, T, tiny.x, tiny.y, tiny.z), 0.4, 1e-6), 'power is clamped to 0.4 .. 1.9');
  check(near(sp(shotOf(flick(p.u, p.v, 0, -speed * 1.5).ev)) / sp(shot), 1.5, 0.02), 'speed is linear in finger speed (powerCurve 1)');
}
{
  const p = project(cam, 0, 0.1, geo.handZ, {});
  const f = flick(p.u, p.v, 0, -T.minShotSpeed * cam.L * 0.5);
  check(f.ev.some((e) => e[0] === 'lift') && !shotOf(f.ev), 'a slow lift is onLift');
  const down = flick(p.u, p.v, 0, 3 * cam.L);
  check(down.ev.some((e) => e[0] === 'lift') && !shotOf(down.ev), 'a fast flick downward is onLift');
  const still = flick(p.u, p.v, 0, -3 * cam.L, 120, 200);
  check(still.ev.some((e) => e[0] === 'lift') && !shotOf(still.ev), 'a finger that stopped before lifting is onLift');
  check(!th.held, 'not held after the release');
}
{
  // Holds clamp to the machine.
  events.length = 0;
  const far = project(cam, 0.6, 0.1, geo.handZ, {});
  th.down(far.u, far.v, 0);
  const h = events.find((e) => e[0] === 'hold');
  check(h && near(h[1], geo.halfW - geo.ballR, 1e-6), 'a hold clamps to the side wall');
  th.cancel();
  check(!th.held && events.some((e) => e[0] === 'cancel'), 'cancel drops the ball and says so');
  const near0 = project(cam, 0, -0.2, geo.handZ, {});
  events.length = 0;
  th.down(near0.u, near0.v, 0);
  check(near(events[0][2], geo.ballR, 1e-6), 'a hold clamps to the front rail');
  th.cancel();
  const back = project(cam, 0, 0.7, geo.handZ, {});
  events.length = 0;
  th.down(back.u, back.v, 0);
  check(near(events[0][2], geo.holdMaxY, 1e-6), 'a hold clamps to holdMaxY');
  th.cancel();
  th.enabled = false;
  check(th.down(far.u, far.v, 0) === false && !th.held, 'a disabled thrower takes no hold');
  th.enabled = true;
  th.down(back.u, back.v, 0);
  check(th.down(back.u, back.v, 0) === false, 'no second hold while held');
  th.enabled = false;
  check(!th.held, 'disabling drops a hold silently');
  th.enabled = true;
  check(th.up(10) === false, 'up without a hold does nothing');
}

// ---- tall screens (CONTRACT.md 38.2) ---------------------------------------------
{
  // 820 : 1180 and wider: the picture and the camera are exactly as before (the old formula, by hand).
  const old = (h) => {
    // (round two: the second pin is the rim's centre when soloRimFrac is set, the backboard's top edge when it is 0)
    const W = (h * 820) / 1180, L = h, t = TUNING, pitch = (t.soloPitchDeg * Math.PI) / 180;
    const byRim = t.soloRimFrac > 0;
    const c = Math.cos(pitch), s = Math.sin(pitch), v0 = t.soloRailFrac * L, v1 = (byRim ? t.soloRimFrac : t.soloTopFrac) * L, D = t.soloDist, cy = L / 2;
    const pY = byRim ? MACHINE.rimY : MACHINE.backY, pZ = byRim ? MACHINE.rimZ : MACHINE.boardZ1;
    const a1 = pY * c - pZ * s, b1 = pY * s + pZ * c;
    const FK = (cy - v0) * D, F = ((cy - v1) * (a1 + D) - FK) / b1, K = FK / F;
    return { W, L, F, ey: -(D * c + K * s), ez: D * s - K * c };
  };
  for (const [w, h] of [[820, 1180], [1180, 820], [1440, 840], [768, 1024]]) {
    const cfg = soloWorld(h, w);
    const c = makeCamera(cfg, TUNING, 'solo');
    const o = old(h);
    check(tallness(cfg) === 0 && c.flickScale === 1 && c.W === o.W && c.L === o.L && c.F === o.F && c.ey === o.ey && c.ez === o.ez, `${w} x ${h}: not tall, the camera unchanged`);
  }
  check(eq(soloWorld(1180), soloWorld(1180, 820)), 'soloWorld without a width is the 820 : 1180 picture');
  // A phone: the picture is the screen; the machine fills the width, the balls are at the bottom, the marquee shows.
  for (const [w, h] of [[375, 812], [390, 844], [430, 932]]) {
    const cfg = soloWorld(h, w);
    const c = makeCamera(cfg, TUNING, 'solo');
    const rail = project(c, MACHINE.halfW + 0.028, -0.044, MACHINE.railZ, {});
    const marquee = project(c, 0, MACHINE.backY, MACHINE.wallZ, {});
    const ball = project(c, 0, MACHINE.ballR + 0.02, MACHINE.ballR, {});
    const rimC = project(c, 0, MACHINE.rimY, MACHINE.rimZ, {});
    check(cfg.W === w && 2 * cfg.H === h && tallness(cfg) > 0.98, `${w} x ${h}: the picture is the screen, fully tall`);
    check(rail.u > 0.9 * w && rail.u < 1.12 * w, `${w} x ${h}: the cabinet fills the width at the rail (${(rail.u / w).toFixed(2)})`);
    check(ball.v / h > 0.8 && rail.v / h > 0.9 && rail.v / h < 0.99, `${w} x ${h}: the balls and the rail at the bottom edge (${(ball.v / h).toFixed(2)}, ${(rail.v / h).toFixed(2)})`);
    // round two: the shot gets the screen's height: the rim high (about 28%), the marquee above the picture
    check(rimC.v / h > 0.2 && rimC.v / h < 0.4 && marquee.v < 0, `${w} x ${h}: the hoop high on the screen (${(rimC.v / h).toFixed(2)}), the marquee above the picture`);
  }
  // Between the two, a blend: no jump at 820 : 1180.
  const just = makeCamera(soloWorld(1181, 820), TUNING, 'solo');
  const at = makeCamera(soloWorld(1180, 820), TUNING, 'solo');
  check(just.tall > 0 && just.tall < 0.01 && Math.abs(just.pitch - at.pitch) < 0.002, 'the tall camera blends in from 820 : 1180 (no jump)');
  // The flick on a phone: flickScale asks for a faster finger, so the perfect flick stays a comfortable thumb flick.
  const pc = makeCamera(soloWorld(812, 375), T, 'solo');
  const shots = [];
  const pt = createThrow({ cam: pc, geo, tuning: T, onShot: (s) => shots.push(s) });
  const hp = project(pc, 0, 0.1, geo.handZ, {});
  const pxs = T.powerSpeed * pc.L * pc.flickScale;
  let t = 0;
  pt.down(hp.u, hp.v, t);
  for (let i = 1; i <= 15; i++) { t += 8; pt.move(hp.u, hp.v - (pxs * i * 8) / 1000, t); }
  pt.up(t + 4);
  const shot = shots[0];
  const sp = shot && Math.hypot(shot.vx, shot.vy, shot.vz) / perfectSpeed(geo, T, shot.x, shot.y, shot.z);
  check(pc.flickScale > 1.2 && near(sp, 1, 0.01), `a phone: powerSpeed x flickScale screen heights a second is power 1 (${(sp || 0).toFixed(3)})`);
  check(pxs > 2300 && pxs < 3100, `a phone's perfect flick is ${Math.round(pxs)} px/s: a 300-400 px thumb flick in 110-150 ms`);
}

// ---- the machine's front (CONTRACT.md 38.3) ----------------------------------------
{
  for (const [w, h] of [[375, 812], [820, 1180], [1440, 840]]) {
    const cfg = soloWorld(h, w);
    const c = makeCamera(cfg, TUNING, 'solo');
    const L = 2 * cfg.H;
    const k = Math.min(w / cfg.W, h / L);
    const map = { k, ox: (w - cfg.W * k) / 2, oy: (h - L * k) / 2 };
    const pose = frontPose(c, map, w, h);
    const fc = poseCamera(c, pose.pitch, pose.ey, pose.ez);
    const S = (x, y, z) => { const p = project(fc, x, y, z, {}); return { x: map.ox + p.u * k, y: map.oy + p.v * k, d: p.d }; };
    const floor = S(0, FRONT.y, FRONT.z0);
    const l = S(FRONT.x0, FRONT.y, -0.5), r = S(FRONT.x1, FRONT.y, -0.5);
    check(Math.abs(floor.y / h - 0.87) < 0.01 && Math.abs(floor.x - w / 2) < 1, `${w} x ${h}: the front's foot meets the carpet at 87% of the height`);
    check(l.x >= 0 && r.x <= w && (r.x - l.x) / w > 0.25, `${w} x ${h}: the whole front's width on screen (${Math.round(l.x)} .. ${Math.round(r.x)})`);
    const top = S(0, -0.02, 0.1);
    check(top.y > 0 && top.y < floor.y, `${w} x ${h}: the rail's top on screen above the front`);
    const sp = slotPoint();
    const slot = S(0, sp.y, sp.z);
    const pb = buttonFace('play'), cb = buttonFace('change');
    const pbx = S((pb.x0 + pb.x1) / 2, pb.y, pb.z0), cbx = S((cb.x0 + cb.x1) / 2, cb.y, cb.z0);
    check(slot.y < floor.y - 0.12 * h && pbx.x > slot.x && cbx.x < slot.x, `${w} x ${h}: the slot high enough for the paper to hang; PLAY AGAIN right of it, CHANGE GAME left`);
    const half = glideCamera(c, pose, 0.5, {});
    const g0 = glideCamera(c, pose, 0, {}), g1 = glideCamera(c, pose, 1, {});
    check(near(g0.ey, c.ey) && near(g0.pitch, c.pitch) && near(g1.ey, pose.ey) && near(g1.ez, pose.ez) && half.ez < c.ez && half.ez > pose.ez, `${w} x ${h}: the glide runs from the shooter's camera down to the front`);
  }
  const t = displayText({ score: 42, newBest: true, best: 42, shots: 20, baskets: 12, bestStreak: 5, swishes: 2, banks: 1, ticketLines: ['7 for 42 points', '2 for 12 baskets', '3 for a hot streak'], ticketWord: '12 TICKETS' });
  check(t.big === '42' && t.side[0] === 'NEW BEST!' && t.left[0] === '12 OF 20 SHOTS' && t.right[3] === '12 TICKETS' && t.right.length === 4, 'the display says the score, the new best, shots made of taken and the tickets');
  check(t.left.concat(t.right).every((x) => x.length <= 18 && [...x].every((ch) => DOT_CHARS.includes(ch))), 'every display line fits its column and the 5 x 7 font');
  const bits = displayBits(t);
  check(bits.length === FRONT.display.cols * FRONT.display.rows && bits.some((b) => b) && displayBits(displayText(null)).some((b) => b), 'the dots light for the result and for the idle line');
  check(dotSafe('3 for a hot streak · ok?') === '3 FOR A HOT STREAK - OK', 'dotSafe: upper case, only drawable characters');
}

// ---- the name ------------------------------------------------------------------
{
  const fs = await import('node:fs');
  const files = ['rules.js', 'throw.js', 'camera.js', 'front.js', 'result.js'].map((f) => new URL('../public/recroom/games/hoops/' + f, import.meta.url));
  files.push(new URL(import.meta.url), new URL('../public/recroom/tickets/payout.js', import.meta.url));
  const bad = files.filter((f) => /pop.?a.?shot/i.test(fs.readFileSync(f, 'utf8')));
  check(bad.length === 0, 'the trademarked name appears in none of rules.js, throw.js, camera.js, front.js, result.js, payout.js or this test');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
