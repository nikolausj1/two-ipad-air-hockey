// Headless test for the darts throw input (throw.js).
// Run: node tools/recroom-darts-throw-test.mjs   (exit 1 on a failure)
import { TUNING, sanitizeTuning, dartsGeometry, setSpec } from '../public/recroom/games/darts/tuning.js';
import { createDartThrow } from '../public/recroom/games/darts/throw.js';

let failures = 0;
function check(cond, msg) {
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

const TU = sanitizeTuning({ ...TUNING });
const TU0 = sanitizeTuning({ ...TUNING, sway: 0, scatter: 0 }); // no sway, no scatter: exact answers
const geo = dartsGeometry({ W: 820, H: 1180, G: 0 }, TU);
const half = dartsGeometry({ W: 410, H: 590, G: 0 }, TU);

/** A seeded random (mulberry32) so a run is repeatable. */
function seeded(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rig({ g = geo, tuning = TU0, mode = 'aim', set = 1, gain = 1, random = seeded(1) } = {}) {
  const out = { throws: [], lifts: [], cancels: 0, holds: 0 };
  out.th = createDartThrow({
    geo: g,
    tuning,
    mode,
    set,
    gain,
    random,
    onHold: () => out.holds++,
    onThrow: (t) => out.throws.push(t),
    onLift: (x, y) => out.lifts.push({ x, y }),
    onCancel: () => out.cancels++,
  });
  return out;
}

const sweetOf = (g, tu, set) => tu.sweetSpeed * g.s * setSpec(set, tu).speed;

/** Rest at (x, y) from t0 for restMs with an event every 16 ms; returns the time the rest ends. */
function rest(th, x, y, t0, restMs) {
  th.down(x, y, t0);
  let t = t0;
  for (t = t0 + 16; t <= t0 + restMs; t += 16) th.move(x, y, t);
  return t - 16;
}

/**
 * A flick from (x, y): direction `ang` radians from straight ahead (positive leans toward +x),
 * `speed` px/s, `ms` long, a sample every 8 ms; lifts at the end unless `noUp`.
 */
function flickFrom(th, x, y, tRest, { ang = 0, speed, ms = 160, noUp = false }) {
  const dx = Math.sin(ang) * speed;
  const dy = -Math.cos(ang) * speed;
  let t = tRest;
  for (let k = 8; k <= ms; k += 8) {
    t = tRest + k;
    th.move(x + (dx * k) / 1000, y + (dy * k) / 1000, t);
  }
  if (!noUp) th.up(t);
  return t;
}

/** Rest at (x, y), then flick; returns the one throw. */
function throwAt(r, x, y, o, restMs = 600) {
  const tr = rest(r.th, x, y, 1000, restMs);
  flickFrom(r.th, x, y, tr, o);
  return r.throws[r.throws.length - 1];
}

const padX = geo.pad.cx;
const padY = geo.pad.cy;
const ringOf = (g, fx, fy) => ({ x: g.bx + (fx - g.pad.cx) * g.aimGain, y: g.by + (fy - g.pad.cy) * g.aimGain });
const leanAng = (ux) => Math.asin(ux); // direction angle whose unit x is ux

// ---- aim: where a straight sweet flick lands ---------------------------------------------------

{
  const r = rig();
  const fx = padX + 70;
  const fy = padY - 40;
  const th = throwAt(r, fx, fy, { speed: sweetOf(geo, TU0, 1) });
  const ring = ringOf(geo, fx, fy);
  check(r.throws.length === 1 && r.lifts.length === 0 && r.cancels === 0 && r.holds > 0, 'a flick makes one throw, no lift, no cancel, and reports holds');
  check(th && th.mode === 'aim' && near(th.x, ring.x, 1e-4) && near(th.y, ring.y, 1e-4), 'aim: a straight flick at the sweet speed lands exactly on the ring (sway and scatter 0)');
  check(th && near(th.speed, sweetOf(geo, TU0, 1), 1e-3), 'speed is the finger\'s speed as flick.js reports it');
  check(th && near(th.dur, TU0.flightMs, 1e-6), 'a sweet throw takes tuning.flightMs in the air');
  check(th && th.y0 < fy && near(th.x0, fx, 1e-6), 'x0, y0 is where the finger was at release');
  check(Number.isInteger(th.seed) && th.seed >= 0 && th.seed <= 2147483646, 'seed is a whole number in range');
}
{
  // With the default sway and scatter it lands near the ring: within the sway bound and a few sigma.
  const fx = padX - 50;
  const fy = padY + 60;
  const ring = ringOf(geo, fx, fy);
  const bound = TU.sway * geo.Rd * setSpec(1, TU).sway;
  const rand = seeded(7);
  let worst = 0;
  for (let i = 0; i < 100; i++) {
    const r = rig({ tuning: TU, random: rand });
    const th = throwAt(r, fx, fy, { speed: sweetOf(geo, TU, 1) });
    worst = Math.max(worst, Math.abs(th.x - ring.x) - bound, Math.abs(th.y - ring.y) - bound);
  }
  check(worst <= 4 * TU.scatter * geo.Rd, 'aim: with sway and scatter on, a clean flick lands within the sway bound plus 4 sigma of the ring (100 throws)');
}

// ---- the mat is a map of the board -----------------------------------------------------------

{
  const r = rig();
  const t = (fx, fy) => {
    const rr = rig();
    rr.th.down(fx, fy, 0);
    const a = rr.th.aimAt(0);
    rr.th.cancel();
    return a;
  };
  const c = t(padX, padY);
  check(near(c.x, geo.bx) && near(c.y, geo.by), 'a finger at the mat\'s centre aims at the middle of the board');
  const a = t(padX + 100, padY - 60);
  check(near(a.x - geo.bx, 100 * geo.aimGain) && near(a.y - geo.by, -60 * geo.aimGain), 'a finger (dx, dy) from the centre aims (dx, dy) * aimGain from the board centre');
  const e = t(padX + geo.pad.half, padY);
  check(near(e.x - geo.bx, TU.aimReach * geo.Rd, 1e-6), 'the mat\'s edge aims aimReach face radii out');
  void r;
}

// ---- the settled point: a flick does not move it, a slow drag does -------------------------------

{
  const r = rig();
  const fx = padX - 30;
  const fy = padY - 20;
  const tr = rest(r.th, fx, fy, 1000, 600);
  const before = r.th.aimAt(tr);
  check(near(before.x, ringOf(geo, fx, fy).x, 1e-3) && near(before.y, ringOf(geo, fx, fy).y, 1e-3), 'a finger that rested: the settled point is already at the finger');
  flickFrom(r.th, fx, fy, tr, { speed: sweetOf(geo, TU0, 1), ms: 160, noUp: true });
  // The finger has now travelled ~300 px up the mat; the aim must still be where it rested.
  const during = r.th.aimAt(tr + 160);
  check(near(during.x, before.x, 1e-3) && near(during.y, before.y, 1e-3), 'a flick does not drag the aim');
  r.th.up(tr + 160);
  const th = r.throws[0];
  check(th && near(th.x, before.x, 1e-3) && near(th.y, before.y, 1e-3), 'the dart lands where the finger rested, not where the flick ended');
}
{
  // A slow drag moves the settled point: 200 px/s is under the lock speed (450).
  const r = rig();
  const x0 = padX - 100;
  const y0 = padY;
  r.th.down(x0, y0, 1000);
  let t = 1000;
  for (let k = 1; k <= 60; k++) {
    t = 1000 + k * 16;
    r.th.move(x0 + 200 * (k * 16) / 1000, y0, t); // 200 px/s for 960 ms: 192 px
  }
  const lag = r.th.aimAt(t);
  const want = ringOf(geo, x0 + 192, y0);
  check(lag.x > ringOf(geo, x0, y0).x + 100 && lag.x <= want.x + 1e-6, 'a slow drag moves the settled point (and it trails the finger a little)');
  check(want.x - lag.x < 200 / 1000 * TU.aimSettleMs * geo.aimGain * 1.3 + 1, 'the settled point trails a slow finger by about speed x settle time');
  const later = r.th.aimAt(t + 500);
  check(near(later.x, want.x, 0.05), 'and it catches up once the finger rests');
}
{
  // A finger that never slows below the lock speed: the settled point is where it went down.
  const r = rig();
  const fx = padX + 20;
  const fy = padY + 100;
  r.th.down(fx, fy, 1000);
  flickFrom(r.th, fx, fy, 1000, { speed: sweetOf(geo, TU0, 1), ms: 160 });
  const th = r.throws[0];
  const ring = ringOf(geo, fx, fy);
  check(th && near(th.x, ring.x, 1e-3) && near(th.y, ring.y, 1e-3), 'a finger that never slows after touching down: the aim is where it went down');
}
{
  // Slow to a stop under the lock speed for a moment before the flick: the point catches the finger.
  const r = rig();
  const x0 = padX;
  const y0 = padY;
  r.th.down(x0, y0, 1000);
  let t = 1000;
  for (let k = 1; k <= 20; k++) {
    t = 1000 + k * 16;
    r.th.move(x0 + 3 * k, y0, t); // 190 px/s
  }
  const fx = x0 + 60;
  const tr = rest(r.th, fx, y0, t + 16, 500);
  flickFrom(r.th, fx, y0, tr, { speed: sweetOf(geo, TU0, 1) });
  const th = r.throws[0];
  check(th && near(th.x, ringOf(geo, fx, y0).x, 0.05), 'a slow adjustment and a pause, then a flick: the aim is where the finger paused');
}

// ---- drift, drop and rise ---------------------------------------------------------------------

{
  const sweet = sweetOf(geo, TU0, 1);
  const fx = padX;
  const fy = padY;
  const ring = ringOf(geo, fx, fy);
  const Rd = geo.Rd;
  const d = TU0.aimStraight;
  const right = throwAt(rig(), fx, fy, { ang: leanAng(0.15), speed: sweet });
  const left = throwAt(rig(), fx, fy, { ang: leanAng(-0.15), speed: sweet });
  check(right.x > ring.x && left.x < ring.x, 'a crooked flick drifts to the side it leans');
  check(near(right.x - ring.x, TU0.aimDrift * Rd * (0.15 - d), 1e-3) && near(left.x - ring.x, -TU0.aimDrift * Rd * (0.15 - d), 1e-3), 'the drift is aimDrift * Rd * (lean - straight zone)');
  check(near(right.y, ring.y, 1e-3), 'a crooked flick at the sweet speed is not higher or lower');
  const inside = throwAt(rig(), fx, fy, { ang: leanAng(d * 0.9), speed: sweet });
  check(near(inside.x, ring.x, 1e-3), 'inside the straight zone nothing moves');
  const outside = throwAt(rig(), fx, fy, { ang: leanAng(d * 1.5), speed: sweet });
  check(outside.x > ring.x + 1e-3, 'just outside the straight zone it starts to drift');

  const b = TU0.sweetBand;
  const soft = throwAt(rig(), fx, fy, { speed: sweet * 0.5 });
  const hard = throwAt(rig(), fx, fy, { speed: sweet * 1.6 });
  check(soft.y > ring.y && hard.y < ring.y, 'a soft flick lands lower, a hard one higher');
  check(near(soft.y - ring.y, TU0.aimDrop * Rd * (1 - b - 0.5), 1e-3), 'the drop is aimDrop * Rd * (how far under the band)');
  check(near(hard.y - ring.y, -TU0.aimRise * Rd * (1.6 - (1 + b)), 1e-3), 'the rise is aimRise * Rd * (how far over the band)');
  check(near(soft.x, ring.x, 1e-3) && near(hard.x, ring.x, 1e-3), 'a straight soft or hard flick does not drift sideways');
  for (const f of [1 - b + 0.01, 1, 1 + b - 0.01]) {
    const t = throwAt(rig(), fx, fy, { speed: sweet * f });
    check(near(t.y, ring.y, 1e-3), 'inside the sweet band (x' + f.toFixed(2) + ') nothing moves');
  }
}

// ---- sway --------------------------------------------------------------------------------------

{
  const tu = sanitizeTuning({ ...TUNING, scatter: 0 });
  const bound = tu.sway * geo.Rd * setSpec(1, tu).sway;
  const r = rig({ tuning: tu, random: seeded(3) });
  const fx = padX;
  const fy = padY;
  r.th.down(fx, fy, 0);
  const c = ringOf(geo, fx, fy);
  let mx = 0;
  let my = 0;
  for (let t = 0; t <= 120000; t += 7) {
    const a = r.th.aimAt(t);
    mx = Math.max(mx, Math.abs(a.x - c.x));
    my = Math.max(my, Math.abs(a.y - c.y));
  }
  console.log('     sway max over 120 s: x ' + mx.toFixed(2) + ' y ' + my.toFixed(2) + ' of bound ' + bound.toFixed(2) + ' px');
  check(mx <= bound + 1e-9 && my <= bound + 1e-9, 'the sway stays within its bound on each axis over a long hold');
  check(mx > 0.6 * bound && my > 0.6 * bound, 'and it does use the room (reaches more than 60% of the bound)');
  // A slow wander: no jump between 7 ms frames bigger than a small share of the bound.
  let jump = 0;
  let prev = r.th.aimAt(0);
  for (let t = 7; t <= 20000; t += 7) {
    const a = r.th.aimAt(t);
    jump = Math.max(jump, Math.hypot(a.x - prev.x, a.y - prev.y));
    prev = a;
  }
  check(jump < 0.05 * bound, 'the sway is smooth from frame to frame');
  r.th.cancel();

  const a = rig({ tuning: tu, random: seeded(11) });
  const b = rig({ tuning: tu, random: seeded(12) });
  a.th.down(fx, fy, 0);
  b.th.down(fx, fy, 0);
  check(Math.hypot(a.th.aimAt(1500).x - b.th.aimAt(1500).x, a.th.aimAt(1500).y - b.th.aimAt(1500).y) > 0.05, 'the sway differs between holds');
  const a2 = rig({ tuning: tu, random: seeded(11) });
  a2.th.down(fx, fy, 0);
  check(a2.th.aimAt(1500).x === a.th.aimAt(1500).x, 'and is the same for the same random');
}

// ---- house sets ----------------------------------------------------------------------------------

{
  const tu = sanitizeTuning({ ...TUNING, scatter: 0 });
  const amp = (set) => {
    const r = rig({ tuning: tu, set, random: seeded(5) });
    r.th.down(padX, padY, 0);
    const c = ringOf(geo, padX, padY);
    let m = 0;
    for (let t = 0; t <= 60000; t += 11) {
      const a = r.th.aimAt(t);
      m = Math.max(m, Math.abs(a.x - c.x), Math.abs(a.y - c.y));
    }
    return m;
  };
  const l = amp(0);
  const m = amp(1);
  const hv = amp(2);
  check(l > m && m > hv, 'a heavier set sways less (light ' + l.toFixed(1) + ', medium ' + m.toFixed(1) + ', heavy ' + hv.toFixed(1) + ' px)');
  check(near(hv / m, tu.heavySway, 0.02) && near(l / m, tu.lightSway, 0.02), 'by the set\'s sway multiplier');

  const sw = sweetOf(geo, TU0, 1);
  const lands = (set, f) => throwAt(rig({ set }), padX, padY, { speed: sw * f });
  const ring = ringOf(geo, padX, padY);
  check(near(lands(1, 0.85).y, ring.y, 1e-3) && lands(2, 0.85).y > ring.y + 1, 'a flick that is sweet for the medium set is soft for the heavy one');
  check(near(lands(2, 1.12).y, ring.y, 1e-3), 'the heavy set\'s own sweet speed is 1.12 x the medium\'s');
  check(near(lands(1, 1.15).y, ring.y, 1e-3) && lands(0, 1.15).y < ring.y - 1, 'a flick that is sweet for the medium set is hard for the light one');
  check(near(lands(0, 0.9).y, ring.y, 1e-3), 'the light set is sweet at 0.9 x the medium speed');
}

// ---- pure flick ------------------------------------------------------------------------------------

{
  const sw = sweetOf(geo, TU0, 1);
  const Rd = geo.Rd;
  const r0 = rig({ mode: 'flick' });
  r0.th.down(padX, padY, 0);
  check(r0.th.aimAt(100) === null, 'flick mode: no ring (aimAt is null)');
  r0.th.cancel();
  const rA = rig({ mode: 'aim' });
  check(rA.th.aimAt(0) === null, 'aim mode: aimAt is null when nothing is held');

  const mid = throwAt(rig({ mode: 'flick' }), padX, padY, { speed: sw });
  check(mid.mode === 'flick' && near(mid.x, geo.bx, 1e-3) && near(mid.y, geo.by, 1e-3), 'flick: a straight sweet flick from the middle lands on the board\'s centre');
  const fast = throwAt(rig({ mode: 'flick' }), padX, padY, { speed: sw * 1.2 });
  const slow = throwAt(rig({ mode: 'flick' }), padX, padY, { speed: sw * 0.8 });
  check(fast.y < mid.y && slow.y > mid.y, 'flick: faster is higher');
  check(near(fast.y, geo.by - (0.2 / TU0.flickSpan) * Rd, 1e-3), 'flick: the height is (q - 1) / flickSpan face radii');
  check(near(throwAt(rig({ mode: 'flick' }), padX, padY, { speed: sw * (1 + TU0.flickSpan) }).y, geo.by - Rd, 1e-2), 'flick: flickSpan over the sweet speed lands on the top wire');
  const rt = throwAt(rig({ mode: 'flick' }), padX, padY, { ang: 0.1, speed: sw });
  const lt = throwAt(rig({ mode: 'flick' }), padX, padY, { ang: -0.1, speed: sw });
  check(rt.x > mid.x && lt.x < mid.x && near(rt.x - mid.x, mid.x - lt.x, 1e-3), 'flick: leaning right is further right, leaning left further left');
  const ux = Math.sin(0.1);
  const uy = Math.cos(0.1);
  check(near(rt.x - geo.bx - (rt.x0 - padX) * TU0.flickStand, (ux / uy) * TU0.flickThrow * Rd, 1e-3), 'flick: the lean steers by (ux / -uy) * flickThrow * Rd (plus where the hand ended up, by flickStand)');
  const sr = throwAt(rig({ mode: 'flick' }), padX + 80, padY, { speed: sw });
  const sl = throwAt(rig({ mode: 'flick' }), padX - 80, padY, { speed: sw });
  check(sr.x > mid.x && sl.x < mid.x && near(sr.x - geo.bx, 80 * TU0.flickStand, 1e-3), 'flick: standing right is further right (by flickStand)');
  const drops = [];
  for (const f of [0.6, 0.8, 1, 1.2, 1.4]) drops.push(throwAt(rig({ mode: 'flick' }), padX, padY, { speed: sw * f }).y);
  check(drops.every((y, i) => i === 0 || y < drops[i - 1]), 'flick: height rises steadily with speed');
}

// ---- the minimum, the oche -------------------------------------------------------------------------

{
  const r = rig();
  const tr = rest(r.th, padX, padY, 1000, 300);
  flickFrom(r.th, padX, padY, tr, { speed: TU0.minThrowSpeed * geo.s * 0.5 });
  check(r.throws.length === 0 && r.lifts.length === 1 && r.cancels === 0, 'a release under the minimum calls onLift, not onThrow (and not onCancel)');
  check(r.lifts[0] && r.lifts[0].y < padY, 'onLift gets the finger\'s place');
  check(!r.th.held && r.th.aimAt(tr + 200) === null, 'and the hold is over');
  const s = rig();
  rest(s.th, padX, padY, 1000, 300);
  s.th.up(1400);
  check(s.throws.length === 0 && s.lifts.length === 1, 'letting go of a still finger is a lift');
  const ok = rig();
  const t2 = rest(ok.th, padX, padY, 1000, 300);
  flickFrom(ok.th, padX, padY, t2, { speed: TU0.minThrowSpeed * geo.s * 1.2 });
  check(ok.throws.length === 1, 'just over the minimum throws');
  check(ok.throws[0] && near(ok.throws[0].dur, 1.5 * TU0.flightMs, 1e-6), 'a very soft throw is slow: the flight is capped at 1.5 x flightMs');
  const hard = throwAt(rig(), padX, padY, { speed: sweetOf(geo, TU0, 1) * 4 });
  check(hard && near(hard.dur, 0.6 * TU0.flightMs, 1e-6), 'a very hard throw is quick: the flight is floored at 0.6 x flightMs');
  const mid = throwAt(rig(), padX, padY, { speed: sweetOf(geo, TU0, 1) * 1.25 });
  check(mid && near(mid.dur, TU0.flightMs / 1.25, 1e-3), 'in between, the flight is flightMs / q');
}
{
  // A finger carried over the oche releases the dart there, fast: a throw; slow: a lift.
  const r = rig();
  const y0 = geo.nearFoulY + 100;
  const tr = rest(r.th, padX + 10, y0, 1000, 300);
  const sw = sweetOf(geo, TU0, 1);
  flickFrom(r.th, padX + 10, y0, tr, { speed: sw, noUp: true });
  const th = r.throws[0];
  check(r.throws.length === 1 && !r.th.held && th && near(th.y0, geo.nearFoulY, 1e-6), 'a finger carried over the oche throws, releasing there');
  const ring = ringOf(geo, padX + 10, y0);
  check(near(th.x, ring.x, 1e-3) && near(th.y, ring.y, 1e-3), 'and still lands at the aim the finger had settled on');
  const r2 = rig();
  const tr2 = rest(r2.th, padX, y0, 1000, 300);
  flickFrom(r2.th, padX, y0, tr2, { speed: TU0.minThrowSpeed * geo.s * 0.6, ms: 800, noUp: true });
  check(r2.throws.length === 0 && r2.lifts.length === 1 && !r2.th.held, 'a slow finger over the oche is a lift, not a throw');
}

// ---- everything scales with geo.s --------------------------------------------------------------------

{
  // The same gesture on a half-size world (every px and px/s halved, the same ms) lands in the same place on the board.
  const relative = (g, th) => ({ x: (th.x - g.bx) / g.Rd, y: (th.y - g.by) / g.Rd });
  const gesture = (g, mode, tu, f, ang, fxK, fyK) => {
    const r = rig({ g, tuning: tu, mode, random: seeded(21) });
    const fx = g.pad.cx + fxK * g.pad.half;
    const fy = g.pad.cy + fyK * g.pad.half;
    const th = throwAt(r, fx, fy, { ang, speed: f * g.s * TU.sweetSpeed });
    return { th, g };
  };
  let ok = true;
  let msg = '';
  for (const mode of ['aim', 'flick']) {
    for (const [f, ang, fxK, fyK] of [[1, 0, 0, 0], [0.5, 0.2, 0.4, -0.3], [1.5, -0.15, -0.6, 0.5], [1.1, 0.05, 0.2, 0.2]]) {
      const a = gesture(geo, mode, TU, f, ang, fxK, fyK);
      const b = gesture(half, mode, TU, f, ang, fxK, fyK);
      const ra = relative(geo, a.th);
      const rb = relative(half, b.th);
      if (!near(ra.x, rb.x, 1e-6) || !near(ra.y, rb.y, 1e-6) || !near(a.th.dur, b.th.dur, 1e-6) || a.th.seed !== b.th.seed || !near(a.th.speed, 2 * b.th.speed, 1e-3)) {
        ok = false;
        msg += ' ' + mode + ':' + [f, ang, fxK, fyK].join(',');
      }
    }
  }
  check(ok, 'the same gesture on a half-size world lands at the same place on the board, with the same flight' + msg);
  // Sway scales: same bound in face radii.
  const bound = (g) => TU.sway * g.Rd;
  check(near(bound(geo) / geo.Rd, bound(half) / half.Rd), 'the sway bound is a share of the face radius at any size');
}

// ---- gain ---------------------------------------------------------------------------------------------

{
  const sw = sweetOf(geo, TU0, 1);
  const a = throwAt(rig({ gain: 0.5 }), padX, padY, { speed: sw * 2 });
  check(a && near(a.speed, sw, 1e-3), 'gain multiplies the finger\'s velocity before anything else');
  const full = throwAt(rig({ gain: 1 }), padX, padY, { speed: sw });
  check(near(full.speed, sw, 1e-3), 'gain 1 leaves it alone');
}

// ---- scatter and seed ----------------------------------------------------------------------------------

{
  const sw = sweetOf(geo, TU0, 1);
  const tu = sanitizeTuning({ ...TUNING, sway: 0, scatter: 0.02 });
  const ring = ringOf(geo, padX, padY);
  const rand = seeded(99);
  const dx = [];
  const dy = [];
  for (let i = 0; i < 600; i++) {
    const r = rig({ tuning: tu, random: rand });
    const th = throwAt(r, padX, padY, { speed: sw });
    dx.push(th.x - ring.x);
    dy.push(th.y - ring.y);
  }
  const sd = (v) => Math.sqrt(v.reduce((s, a) => s + a * a, 0) / v.length - (v.reduce((s, a) => s + a, 0) / v.length) ** 2);
  const want = tu.scatter * geo.Rd;
  check(Math.abs(sd(dx) / want - 1) < 0.15 && Math.abs(sd(dy) / want - 1) < 0.15, 'scatter is a normal with sigma scatter * Rd in each axis (sd ' + (sd(dx) / want).toFixed(2) + ', ' + (sd(dy) / want).toFixed(2) + ' of it)');
  check(Math.abs(dx.reduce((s, a) => s + a, 0) / dx.length) < 0.15 * want, 'and it is not biased');

  const same = [0.1, 0.5, 0.93].map((u) => throwAt(rig({ random: () => u }), padX, padY, { speed: sw }));
  check(same.every((t) => near(t.x, ring.x, 1e-3) && near(t.y, ring.y, 1e-3)), 'with scatter 0 and sway 0 the random changes nothing about where it lands');
  check(same[0].seed === Math.floor(0.1 * 2147483647) && same[1].seed === Math.floor(0.5 * 2147483647), 'seed is floor(random() * 2147483647)');
  const lo = throwAt(rig({ random: () => 0 }), padX, padY, { speed: sw });
  const hi = throwAt(rig({ random: () => 0.9999999999 }), padX, padY, { speed: sw });
  check(lo.seed === 0 && hi.seed === 2147483646, 'seed stays in 0 .. 2^31 - 1 at the extremes of random');
  const none = throwAt(rig({ random: () => 0, tuning: tu }), padX, padY, { speed: sw });
  check(Number.isFinite(none.x) && Number.isFinite(none.y), 'a random of exactly 0 does not break the scatter draw');
}

// ---- the wall ------------------------------------------------------------------------------------------

{
  const sw = sweetOf(geo, TU0, 1);
  const w = geo.wall;
  const far = throwAt(rig(), padX + geo.pad.half * 0.98, padY - geo.pad.half * 0.98, { ang: 0.6, speed: sw * 3 });
  check(far.x >= w.x0 && far.x <= w.x1 && far.y >= w.y0 && far.y <= w.y1, 'the landing point is clamped into geo.wall');
  check(far.y === w.y0 || far.x === w.x1, 'a wild flick really does hit the clamp');
  const low = throwAt(rig({ mode: 'flick' }), padX, padY, { speed: TU0.minThrowSpeed * geo.s * 1.1 });
  check(low.y <= w.y1 && low.y >= w.y0, 'a barely-thrown dart in flick mode is clamped too');
}

// ---- mode, set, geo and aimAt do not disturb a hold -----------------------------------------------------------

{
  const sw = sweetOf(geo, TU0, 1);
  const clean = rig({ random: seeded(8) });
  const a = throwAt(clean, padX + 40, padY, { speed: sw * 1.1 });

  const r = rig({ random: seeded(8) });
  const tr = rest(r.th, padX + 40, padY, 1000, 600);
  // a view that asks every frame, and settings that change mid-hold
  for (let t = 1000; t <= tr; t += 4) r.th.aimAt(t);
  r.th.setMode('flick');
  r.th.setSet(2);
  check(r.th.aimAt(tr) !== null, 'setMode mid-hold does not take the ring away');
  flickFrom(r.th, padX + 40, padY, tr, { speed: sw * 1.1, noUp: true });
  for (let t = tr; t <= tr + 160; t += 3) r.th.aimAt(t);
  r.th.up(tr + 160);
  const b = r.throws[0];
  check(b && b.mode === 'aim' && near(a.x, b.x, 1e-9) && near(a.y, b.y, 1e-9) && a.seed === b.seed, 'aimAt every frame, and setMode / setSet mid-hold, change nothing about the throw in hand');
  const c = throwAt(r, padX, padY, { speed: sw });
  check(c.mode === 'flick', 'setMode takes effect at the next hold');
  const sets = rig({ tuning: sanitizeTuning({ ...TUNING, scatter: 0 }), random: seeded(2) });
  sets.th.down(padX, padY, 0);
  const m1 = sets.th.aimAt(1700);
  sets.th.cancel();
  sets.th.setSet(2);
  const sets2 = rig({ tuning: sanitizeTuning({ ...TUNING, scatter: 0 }), set: 2, random: seeded(2) });
  sets2.th.down(padX, padY, 0);
  const m2 = sets2.th.aimAt(1700);
  sets.th.down(padX, padY, 0);
  const m3 = sets.th.aimAt(1700);
  const c0 = ringOf(geo, padX, padY);
  check(!near(m1.x, m3.x, 1e-6) && Math.abs(m1.x - c0.x) > 0, 'setSet takes effect at the next hold (the sway changes)');
  void m2;
  // setGeo: the hold follows the new geometry
  const g2 = dartsGeometry({ W: 820, H: 1180, G: 0 }, sanitizeTuning({ ...TUNING, aimReach: 1.3 }));
  const q = rig();
  q.th.down(padX + 100, padY, 0);
  q.th.setGeo(g2, TU0);
  check(near(q.th.aimAt(0).x - g2.bx, 100 * g2.aimGain, 1e-6), 'setGeo applies to the hold in progress, as in bowling');
}

// ---- cancel and enabled ----------------------------------------------------------------------------------------

{
  const r = rig();
  const tr = rest(r.th, padX, padY, 1000, 300);
  check(r.th.held && r.th.aimAt(tr) !== null, 'a hold is held with a ring');
  r.th.cancel();
  check(!r.th.held && r.cancels === 1 && r.throws.length === 0 && r.lifts.length === 0 && r.th.aimAt(tr) === null, 'cancel drops the hold, calls onCancel once, throws nothing');
  r.th.cancel();
  check(r.cancels === 1, 'cancel with nothing held does nothing');
  check(r.th.up(2000) === false && r.throws.length === 0, 'up with nothing held does nothing');
  r.th.move(padX, padY - 200, 2100);
  check(r.throws.length === 0 && !r.th.held, 'move with nothing held does nothing');

  const e = rig();
  e.th.enabled = false;
  check(e.th.down(padX, padY, 0) === false && !e.th.held, 'a disabled thrower refuses a touch');
  e.th.enabled = true;
  e.th.down(padX, padY, 0);
  e.th.enabled = false;
  check(!e.th.held && e.cancels === 0 && e.lifts.length === 0 && e.th.aimAt(10) === null, 'disabling mid-hold drops it silently');
  check(e.th.up(500) === false && e.throws.length === 0, 'and the lift after that throws nothing');
  check(e.th.enabled === false, 'enabled reads back');
  const off = rig({ mode: 'aim' });
  check(off.th.down(padX, geo.nearFoulY - 5, 0) === false, 'a touch beyond the oche is not grabbed');
}
{
  // The press at the foul line itself and holds reported to the view.
  const r = rig();
  r.th.down(padX, padY, 0);
  r.th.move(padX + 20, padY, 16);
  check(r.holds === 2 && near(r.th.x, padX + 20) && near(r.th.y, padY), 'x, y and onHold follow the finger');
}

console.log('\n' + (failures ? failures + ' FAILED' : 'all passed'));
process.exit(failures ? 1 : 0);
