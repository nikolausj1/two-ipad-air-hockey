// Headless test for skee3d's geometry and cameras (games/skee3d/tuning.js and camera.js).
// Run: node tools/recroom-skee3d-geo-test.mjs   (prints "N/N checks passed" last, exit 1 on a failure)
// See docs/rec-room/CONTRACT-skee3d.md sections 2 and 3.
import { TUNING, sanitizeTuning, geometry, TUNING_META, rangeOf } from '../public/recroom/games/skee3d/tuning.js';
import * as C from '../public/recroom/games/skee3d/camera.js';

let checks = 0;
let failures = 0;
function check(cond, msg) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL ' + msg);
  } else console.log('ok   ' + msg);
}
const near = (a, b, e = 1e-9) => Math.abs(a - b) <= e;
const DEG = Math.PI / 180;

const geo = geometry();
const r = geo.ballR;

// ---- the shape of GEO ---------------------------------------------------------------------------
{
  check(Object.isFrozen(geo) && Object.isFrozen(geo.rings) && Object.isFrozen(geo.rings[0]) && Object.isFrozen(geo.hop) && Object.isFrozen(geo.board), 'GEO is frozen, and so are its rings, hop and board');
  check(near(r, 0.04) && near(geo.ballMass, 0.26), 'ball radius 0.040 and mass 0.26');
  check(near(geo.lane.x0, -0.26) && near(geo.lane.x1, 0.26) && near(geo.lane.y1, 2.3) && geo.foulY === 0.5, 'lane x +-0.26, 2.30 long, foul line at 0.50');
  check(near(geo.rails.innerX, 0.26) && near(geo.rails.top, 0.11) && near(geo.rails.outerX - geo.rails.innerX, 0.06), 'rails: inner faces +-0.26, tops 0.11, 0.06 wide');
  check(near(geo.hop.y0, 2.3) && near(geo.hop.y1, 2.62) && near(geo.gutter.y0, 2.62) && near(geo.gutter.y1, 2.7), 'hop y 2.30 to 2.62, gutter 2.62 to 2.70');
  check(near(geo.board.origin[1], 2.7) && near(geo.board.width, 0.74) && near(geo.board.length, 0.98), 'board: near edge y 2.70, 0.74 wide, 0.98 long');
  check(geo.floorZ === -0.8 && near(geo.hand[0], 0) && near(geo.hand[1], 0.16) && near(geo.hand[2], r), 'floor at -0.80; hand ball on the centre line at y 0.16, resting on the lane');
  check(geo.rack.length === 9 && geo.rack.every((p) => p.length === 3 && p[0] > geo.rails.outerX), 'rack: nine positions, outside the right rail');
  check(geo.rack.every((p, i) => i === 0 || Math.hypot(p[0] - geo.rack[i - 1][0], p[1] - geo.rack[i - 1][1], p[2] - geo.rack[i - 1][2]) >= 2 * r - 1e-9), 'rack: waiting balls do not overlap');
  const h = geo.hood;
  check(h.min[2] > geo.board.far[2] && h.max[2] > h.min[2] && h.min[0] < -0.37 && h.max[0] > 0.37, 'hood is a box above the board\'s far end');
  const b = geo.board;
  const dot = (a, c) => a[0] * c[0] + a[1] * c[1] + a[2] * c[2];
  check(near(dot(b.u, b.v), 0) && near(dot(b.u, b.n), 0) && near(dot(b.v, b.n), 0) && near(Math.hypot(...b.n), 1) && near(Math.hypot(...b.v), 1), 'board: u, v, n are orthonormal');
  check(b.n[2] > 0 && b.v[2] > 0, 'board: n points up and v rises up the slope');
  check(near(Math.atan2(b.v[2], b.v[1]), b.tilt) && geo.board.tiltDeg > 15 && geo.board.tiltDeg < 35, `board tilt ${geo.board.tiltDeg} degrees (the contract's 42 cannot throw a ball onto a rising board: see the reach check)`);
}

// ---- toBoard / fromBoard ------------------------------------------------------------------------
{
  let worst = 0;
  for (let i = 0; i < 200; i++) {
    const u = -0.5 + (i * 7919 % 100) / 100;
    const v = ((i * 104729) % 120) / 100;
    const hh = ((i * 15485863) % 50) / 100 - 0.1;
    const p = geo.fromBoard(u, v, hh);
    const q = geo.toBoard(p);
    worst = Math.max(worst, Math.abs(q[0] - u), Math.abs(q[1] - v), Math.abs(q[2] - hh));
  }
  check(worst < 1e-12, `fromBoard then toBoard round-trips (worst ${worst.toExponential(1)})`);
  const q = geo.toBoard([0.1, 2.9, 0.2]);
  const p = geo.fromBoard(q[0], q[1], q[2]);
  check(near(p[0], 0.1) && near(p[1], 2.9) && near(p[2], 0.2), 'toBoard then fromBoard round-trips');
  const o = geo.toBoard(geo.board.origin);
  check(near(o[0], 0) && near(o[1], 0) && near(o[2], 0), 'the board origin is (0, 0, 0) in board coordinates');
  const reuse = [0, 0, 0];
  check(geo.toBoard([0, 3, 0.2], reuse) === reuse && geo.fromBoard(0, 0.5, 0, reuse) === reuse, 'toBoard and fromBoard fill `out` when given');
  check(near(geo.toBoard(geo.fromBoard(0, 0.5, 0.3))[2], 0.3), 'h is the height above the board along n');
}

// ---- the hop ------------------------------------------------------------------------------------
{
  const hp = geo.hop;
  const a = geo.hopZ(hp.y0 - 0.5);
  const s0 = geo.hopZ(hp.y0);
  check(a.z === 0 && a.slope === 0 && s0.z === 0 && s0.slope === 0, 'hopZ: flat on the lane and tangent to it at the hop\'s start');
  const e = geo.hopZ(hp.y1);
  check(near(Math.atan(e.slope) / DEG, hp.exitDeg, 1e-9) && near(hp.exitDeg, geo.tuning.hopExitDeg) && hp.exitDeg >= 30 && hp.exitDeg <= 50, `hopZ: exit angle at the lip is ${hp.exitDeg} degrees`);
  check(near(e.z, hp.lip[1]) && hp.lip[1] > 0.08 && hp.lip[1] < 0.16, `hop lip at z = ${hp.lip[1].toFixed(4)} (about 0.10 at a 32 degree exit, 0.13 at package A's 45)`);
  let maxJump = 0;
  let maxSlopeErr = 0;
  let prev = geo.hopZ(hp.y0 - 0.1, {}).z;
  const out = { z: 0, slope: 0 };
  for (let y = hp.y0 - 0.1; y <= hp.y1 + 0.1; y += 0.0005) {
    geo.hopZ(y, out);
    maxJump = Math.max(maxJump, Math.abs(out.z - prev));
    prev = out.z;
    const d = (geo.hopZ(y + 1e-6).z - geo.hopZ(y - 1e-6).z) / 2e-6;
    if (y > hp.y0 + 1e-3 && y < hp.y1 - 1e-3) maxSlopeErr = Math.max(maxSlopeErr, Math.abs(d - out.slope));
  }
  check(maxJump < 0.0005 * Math.tan(hp.exit) * 1.01 + 1e-9, `hopZ is continuous (largest step per 0.5 mm: ${maxJump.toExponential(2)})`);
  check(maxSlopeErr < 1e-4, `hopZ's slope matches its own difference quotient (worst ${maxSlopeErr.toExponential(1)})`);
  check(geo.hopZ(hp.y1 + 0.05).z > hp.lip[1] && near(geo.hopZ(hp.y1 + 1e-9).z, hp.lip[1], 1e-6), 'hopZ continues the lip\'s tangent line beyond it, continuously');
  let mono = true;
  for (let y = hp.y0; y < hp.y1; y += 0.001) if (geo.hopZ(y + 0.001).slope < geo.hopZ(y).slope) mono = false;
  check(mono, 'the hop curves up steadily (slope rises along it)');
  check(near(Math.hypot(hp.lip[0] - hp.c[0], hp.lip[1] - hp.c[1]), hp.R, 1e-9), 'the lip lies on the arc about its centre');
}

// ---- the rings ----------------------------------------------------------------------------------
const rg = Object.fromEntries(geo.rings.map((q) => [q.id, q]));
const dist = (a, b) => Math.hypot(a.c[0] - b.c[0], a.c[1] - b.c[1]);
{
  check(geo.rings.length === 7 && geo.rings.map((q) => q.value).join() === '10,20,30,40,50,100,100', 'seven rings: 10, 20, 30, 40, 50, 100, 100');
  check(rg.r10.shoe === true && near(rg.r10.arc.a0, Math.PI) && near(rg.r10.arc.a1, 2 * Math.PI) && near(rg.r10.R, geo.board.width / 2), 'the horseshoe: an arc of the lower half spanning the board, with its angles');
  check(geo.rings.every((q) => q.c.length === 2 && q.hole.c.length === 2 && q.wallH > 0 && q.wallT > 0 && q.R > 0 && q.hole.R > 0), 'every ring has c, R, wallH, wallT and a hole');
  // proportions of the classic board, in ball radii
  check(near(rg.c30.R / r, 2.0) && near(rg.c50.R / r, 2.0) && near(rg.c100l.R / r, 1.47) && near(rg.c30.wallH / r, 1.7), 'proportions of the classic board kept: cups 2.0 r, 100s 1.47 r, walls 1.7 r');
  check(near(dist(rg.c30, rg.c40) - 2 * rg.c30.R, 0.15 * r) && near(dist(rg.r20, rg.c50) - rg.r20.R - rg.c50.R, 0.15 * r), 'the cups stand 0.15 r from each other and from the ring (no ball passes)');
  check(near(rg.r20.R, (rg.r20.hole.R * 2 + 0.16 * r + 3 * 0.15 * r + 4 * rg.c30.R) / 2, 1e-9), 'R20 follows the classic formula');
  // every hole inside its ring
  check(geo.rings.every((q) => Math.hypot(q.hole.c[0] - q.c[0], q.hole.c[1] - q.c[1]) + q.hole.R <= q.R + 1e-9), 'every hole is inside its ring');
  check(geo.rings.every((q) => q.hole.R > r), 'every hole is wider than the ball');
  check(rg.r10.hole.c[1] < rg.r10.c[1] && rg.r10.hole.c[1] - rg.r10.hole.R >= rg.r10.c[1] - rg.r10.R, 'the 10 hole sits just inside the horseshoe\'s arc');
  // on the board
  const hw = geo.board.width / 2;
  check(geo.rings.every((q) => q.c[0] - q.R >= -hw - 1e-9 && q.c[0] + q.R <= hw + 1e-9 && q.c[1] + (q.shoe ? 0 : q.R) <= geo.board.length - 1e-9 && q.c[1] - q.R >= -1e-9), 'every ring is on the board');
  check(rg.c100l.c[1] + rg.c100l.R < geo.board.length && rg.c50.c[1] + rg.c50.R < rg.c100l.c[1] - rg.c100l.R, 'the 50 cup ends before the 100s begin');
  // nothing overlaps: rings are disjoint, or one holds the other
  const holds = (A, B) => dist(A, B) + B.R <= A.R - B.wallT * 0.5 + 1e-9; // B stands inside A's wall
  const disjoint = (A, B) => dist(A, B) >= A.R + B.R - 1e-9;
  let bad = [];
  for (let i = 0; i < geo.rings.length; i++) {
    for (let j = i + 1; j < geo.rings.length; j++) {
      const A = geo.rings[i];
      const B = geo.rings[j];
      if (!(holds(A, B) || holds(B, A) || disjoint(A, B))) bad.push(A.id + '/' + B.id);
    }
  }
  check(bad.length === 0, `no two rings overlap (${bad.join(' ') || 'none'})`);
  // the shoe holds everything above its arc: the horseshoe wall is only the near half, and the rest stand clear of it
  bad = [];
  for (const q of geo.rings) {
    if (q === rg.r10) continue;
    const d = Math.hypot(q.c[0] - rg.r10.c[0], q.c[1] - rg.r10.c[1]);
    if (q.c[1] < rg.r10.c[1] && d + q.R > rg.r10.R - rg.r10.wallT) bad.push(q.id);
  }
  check(bad.length === 0, `the horseshoe's arc touches no other ring (${bad.join(' ') || 'none'})`);
  const inside = (A, id) => holds(A, rg[id]);
  check(inside(rg.r20, 'c30') && inside(rg.r20, 'c40') && !inside(rg.r20, 'c50'), 'the 20 ring holds the 30 and 40 cups, and not the 50');
  const hole = (id) => ({ c: rg[id].hole.c, R: rg[id].hole.R });
  check(dist(hole('r20'), rg.c30) >= hole('r20').R + rg.c30.R - 1e-9 && dist(hole('r10'), rg.r20) >= hole('r10').R + rg.r20.R - 1e-9, 'the 20 hole clears the 30 cup and the 10 hole clears the 20 ring');
  // where a ball may pass and where not: a ball needs 2 r of room
  const gap = (A, B) => dist(A, B) - A.R - B.R;
  check(gap(rg.c30, rg.c40) < 2 * r && gap(rg.r20, rg.c50) < 2 * r, 'no ball passes between the 30 and 40 cups, or between the 20 ring and the 50 cup');
  check(rg.r20.c[1] - rg.r20.R - (rg.r10.c[1] - rg.r10.R) >= 2 * r, 'a ball passes between the horseshoe\'s arc and the 20 ring');
  check(hw - (rg.r20.c[0] + rg.r20.R) >= 2 * r && hw - (rg.c50.c[0] + rg.c50.R) >= 2 * r, 'a ball passes at the sides of the 20 ring and the 50 cup');
  check(rg.c100l.c[0] - rg.c100l.R + hw < 2 * r && geo.board.length - (rg.c100l.c[1] + rg.c100l.R) < 2 * r, 'no ball passes behind or beside a 100 cup');
}

// ---- a ball can reach each cup's mouth ----------------------------------------------------------
// A ball leaves the lip on a parabola (the exit angle, any speed up to the throw's top, a straight
// run across the board towards the target). It "reaches" a mouth when, before touching the board or
// meeting a ring's wall (its centre must clear the wall's top by a ball radius), it is over the
// hole's mouth, within hole.R - r/2 of its centre, at a height from which it can drop in.
function reaches(g, ring, xl, v) {
  const rr = g.ballR;
  const ex = g.hop.exit;
  const y0 = g.hop.y1;
  const z0 = g.hop.lip[1] + rr * Math.cos(ex);
  const tg = g.fromBoard(ring.hole.c[0], ring.hole.c[1], 0);
  let dx = tg[0] - xl;
  let dy = tg[1] - y0;
  const dn = Math.hypot(dx, dy);
  dx /= dn;
  dy /= dn;
  const vh = v * Math.cos(ex);
  const vz = v * Math.sin(ex);
  const grav = g.tuning.gravity;
  for (let t = 0; t < 1.5; t += 0.0005) {
    const p = [xl + dx * vh * t, y0 + dy * vh * t, z0 + vz * t - 0.5 * grav * t * t];
    const b = g.toBoard(p);
    if (b[1] > 0) {
      for (const q of g.rings) {
        const rad = Math.hypot(b[0] - q.c[0], b[1] - q.c[1]);
        if (q.shoe && b[1] > q.c[1]) continue;
        if (Math.abs(rad - q.R) < rr + q.wallT / 2 && b[2] < q.wallH + rr && b[2] > -0.1) return false;
      }
      const d = Math.hypot(b[0] - ring.hole.c[0], b[1] - ring.hole.c[1]);
      if (d <= ring.hole.R - 0.5 * rr) return b[2] >= rr && b[2] <= ring.wallH + 2 * rr;
      if (b[2] <= rr) return false;
    }
    if (p[2] < -0.3) return false;
  }
  return false;
}
function reachCount(g, ring) {
  let n = 0;
  const lim = g.lane.halfW - g.ballR;
  for (const xl of [0, 0.08, -0.08, 0.16, -0.16, Math.max(-lim, Math.min(lim, ring.c[0] * 0.7))]) {
    for (let v = 1; v <= 7; v += 0.05) if (reaches(g, ring, xl, v)) n++;
  }
  return n;
}
{
  const counts = geo.rings.map((q) => [q.id, reachCount(geo, q)]);
  check(counts.every(([, n]) => n >= 10), `every cup's mouth can be reached from the hop (launch samples: ${counts.map(([id, n]) => id + ':' + n).join(' ')})`);
  const steep = geometry({ boardTiltDeg: 42, hopExitDeg: 32 }); // the first draft's board and hop
  check(steep.rings.filter((q) => q.id !== 'r10').every((q) => reachCount(steep, q) === 0), 'at the first draft\'s 42 degree board and 32 degree hop no ring beyond the 10 could be reached (why the tilt is lower)');
  // the order up the board is the order of the speeds
  const speedOf = (id) => {
    let best = null;
    for (let v = 1; v <= 7; v += 0.02) if (reaches(geo, rg[id], 0, v)) best = best === null ? v : Math.min(best, v);
    return best;
  };
  const sp = ['r10', 'r20', 'c30', 'c40', 'c50'].map(speedOf);
  check(sp.every((s) => s !== null) && sp.every((s, i) => i === 0 || s > sp[i - 1]), `a centred ball's speed climbs the board: ${sp.map((s) => s && s.toFixed(2)).join(' < ')} m/s`);
}

// ---- sanitizeTuning -----------------------------------------------------------------------------
{
  const s = sanitizeTuning({ ballR: 99, gravity: -3, hopExitDeg: 'x', boardTiltDeg: NaN, bogus: 1, cupRatio: 2.2, foulY: Infinity });
  check(s.ballR === rangeOf('ballR')[1] && s.gravity === rangeOf('gravity')[0], 'sanitizeTuning clamps to the range (high and low)');
  check(s.hopExitDeg === TUNING.hopExitDeg && s.boardTiltDeg === TUNING.boardTiltDeg && s.foulY === TUNING.foulY, 'sanitizeTuning replaces non-numbers and NaN/Infinity with the default');
  check(!('bogus' in s) && s.cupRatio === 2.2, 'sanitizeTuning drops unknown keys and keeps good values');
  const all = sanitizeTuning(null);
  check(Object.keys(TUNING).every((k) => all[k] === TUNING[k]) && Object.keys(all).length === Object.keys(TUNING).length, 'sanitizeTuning(null) is the defaults');
  check(Object.keys(TUNING).every((k) => rangeOf(k) && TUNING[k] >= rangeOf(k)[0] && TUNING[k] <= rangeOf(k)[1]), 'every default is inside its own range');
  check(TUNING_META.every((m) => m.min < m.max && TUNING[m.key] >= m.min && TUNING[m.key] <= m.max), 'TUNING_META sliders cover real keys');
  const g2 = geometry({ ballR: 0.05, boardTiltDeg: 30 });
  check(g2.ballR === 0.05 && near(g2.board.tiltDeg, 30) && near(g2.rings[2].R, 2 * 0.05), 'geometry(tuning) follows the tuning');
  const g3 = geometry({ ballR: 1e9, hopLen: -5 });
  check(Number.isFinite(g3.hop.R) && g3.ballR === rangeOf('ballR')[1], 'geometry survives a wild tuning object');
}

// ---- cameras: the key points on screen ----------------------------------------------------------
const SIZES = [
  [390, 844],
  [820, 1180],
  [1180, 820],
];
const margin = 0.025;
function onScreen(cam, p) {
  const o = C.project(cam, p[0], p[1], p[2]);
  return o.d > 0 && o.u >= margin * cam.W && o.u <= (1 - margin) * cam.W && o.v >= margin * cam.W && o.v <= cam.L - margin * cam.W;
}
const worlds = SIZES.map(([w, h]) => [w, h, C.soloWorld(h, w)]);
{
  const w = C.soloWorld(844, 390);
  check(near(w.W, 390) && near(w.H, 422) && w.G === 0 && w.tall === 1, 'soloWorld on a phone is the screen\'s own shape, tall = 1');
  const i = C.soloWorld(1180, 820);
  check(near(i.W, 820) && near(i.H, 590) && i.tall === 0, 'soloWorld on an iPad is 820 : 1180, tall = 0');
  const l = C.soloWorld(820, 1180);
  check(near(l.W, 820 * 820 / 1180) && near(l.H, 410) && l.tall === 0, 'soloWorld in landscape keeps the 820 : 1180 picture');
  check(C.tallness({ W: 820, H: 590, G: 0 }) === 0 && C.tallness({ W: 390, H: 422, G: 0 }) === 1 && C.tallness({ W: 600, H: 590, G: 0 }) > 0 && C.tallness({ W: 600, H: 590, G: 0 }) < 1, 'tallness: 0 at 820 : 1180, 1 at a phone, between in between');
  check(C.VIEWS.join() === 'stand,top,ball', 'VIEWS is stand, top, ball');
}
for (const view of ['stand', 'top']) {
  for (const [w, h, world] of worlds) {
    const cam = C.viewCamera(view, world, geo);
    const tag = `${view} ${w}x${h}`;
    check(cam.kind === view && cam.W === world.W && cam.L === world.L, `${tag}: the camera has the picture's size and its kind`);
    check(onScreen(cam, geo.hand) && onScreen(cam, [geo.hand[0], geo.hand[1], geo.hand[2] - r]) && onScreen(cam, [geo.hand[0], geo.hand[1] - r, geo.hand[2]]), `${tag}: the hand ball is on screen`);
    check(onScreen(cam, [-0.26, geo.foulY, 0]) && onScreen(cam, [0.26, geo.foulY, 0]) && onScreen(cam, [0, geo.foulY, 0]), `${tag}: the foul line is on screen`);
    check([-1, 1].every((s) => onScreen(cam, [s * geo.rails.innerX, 0, geo.rails.top]) && onScreen(cam, [s * geo.rails.outerX, 0, 0])), `${tag}: both rails' near ends are on screen`);
    check(geo.rings.every((q) => onScreen(cam, geo.fromBoard(q.c[0], q.c[1], 0)) && onScreen(cam, geo.fromBoard(q.c[0], q.c[1], q.wallH))), `${tag}: every ring's centre is on screen`);
    check(geo.rings.every((q) => [0, 1, 2, 3].every((k) => onScreen(cam, geo.fromBoard(q.c[0] + q.R * Math.cos(k * 1.5708), q.c[1] + q.R * Math.sin(k * 1.5708), q.wallH)) || (q.shoe && k < 2))), `${tag}: every ring's whole wall is on screen`);
    const hd = geo.hood;
    check([hd.min, hd.max].every((c) => [c[0] === hd.min[0] ? hd.min[0] : hd.max[0]].every(() => onScreen(cam, [hd.min[0], hd.min[1], c[2]]) && onScreen(cam, [hd.max[0], hd.max[1], c[2]]))), `${tag}: the hood is on screen`);
    // readable: the ball's size on the board in px
    const bpx = C.scaleAt(cam, ...geo.fromBoard(0, 0.4, 0)) * r;
    const need = view === 'stand' ? (w === 390 ? 9 : 6) : 5.5;
    check(bpx >= need, `${tag}: a ball on the board is ${(2 * bpx).toFixed(1)} px across (at least ${2 * need})`);
    check(Math.abs(C.project(cam, 0, 1, 0).u - cam.W / 2) < 1e-6, `${tag}: the centre line is the picture's middle`);
    // near end at the bottom, board at the top
    const near0 = C.project(cam, 0, 0, 0);
    const far = C.project(cam, ...geo.fromBoard(0, geo.board.length, 0));
    check(near0.v > far.v + 0.4 * cam.L, `${tag}: the near end is at the bottom and the board at the top`);
    // lens: ball at the bottom area, lane fills the height (the foul line below the middle)
    check(C.project(cam, 0, geo.foulY, 0).v > cam.L * 0.5, `${tag}: the foul line is in the lower half`);
  }
}
{
  // the stand view of a phone is pitched to give the board room; the two blend smoothly in tallness
  const phone = C.viewCamera('stand', C.soloWorld(844, 390), geo);
  const pad = C.viewCamera('stand', C.soloWorld(1180, 820), geo);
  const a = (phone.pitch / DEG).toFixed(1);
  const b = (pad.pitch / DEG).toFixed(1);
  check(phone.pitch > 0.1 && pad.pitch > 0.1 && phone.ez > 0.5 && pad.ez > 0.5 && phone.ey < -0.5 && pad.ey < -0.5, `stand eye is behind and above the lane (phone pitch ${a}, iPad ${b} degrees)`);
  const mid = C.viewCamera('stand', C.soloWorld(1000, 600), geo);
  check(mid.tall > 0 && mid.tall < 1, 'a screen in between gets a camera in between');
  const top = C.viewCamera('top', C.soloWorld(1180, 820), geo);
  check(near(top.pitch, Math.PI / 2) && near(top.f[2], -1, 1e-9) && near(top.u[1], 1, 1e-9), 'top looks straight down with up = +y');
}

// ---- project / unproject / pictureMatrix --------------------------------------------------------
{
  let worst = 0;
  let worstB = 0;
  let n = 0;
  let worstM = 0;
  const lane = geo.planes.lane;
  const bp = geo.planes.board;
  const out = { x: 0, y: 0, z: 0, ok: false };
  for (const view of ['stand', 'top']) {
    for (const [, , world] of worlds) {
      const cam = C.viewCamera(view, world, geo);
      const m = C.pictureMatrix(cam, 0.05, 40);
      for (let i = 0; i < 40; i++) {
        const x = -0.25 + (i % 5) * 0.125;
        const y = 0.05 + i * 0.065;
        const s = C.project(cam, x, y, 0);
        C.unprojectToPlane(cam, s.u, s.v, lane, out);
        worst = Math.max(worst, Math.hypot(out.x - x, out.y - y, out.z), out.ok ? 0 : 1);
        C.unprojectToPlane(cam, s.u, s.v, 0, out);
        worst = Math.max(worst, Math.hypot(out.x - x, out.y - y, out.z));
        const q = geo.fromBoard(-0.3 + (i % 5) * 0.15, 0.02 + (i / 40) * 0.95, 0);
        const sb = C.project(cam, q[0], q[1], q[2]);
        C.unprojectToPlane(cam, sb.u, sb.v, bp, out);
        worstB = Math.max(worstB, Math.hypot(out.x - q[0], out.y - q[1], out.z - q[2]), out.ok ? 0 : 1);
        // the matrix agrees with project
        const X = m[0] * q[0] + m[4] * q[1] + m[8] * q[2] + m[12];
        const Y = m[1] * q[0] + m[5] * q[1] + m[9] * q[2] + m[13];
        const Wc = m[3] * q[0] + m[7] * q[1] + m[11] * q[2] + m[15];
        worstM = Math.max(worstM, Math.abs(((X / Wc + 1) / 2) * cam.W - sb.u), Math.abs(((1 - Y / Wc) / 2) * cam.L - sb.v));
        n++;
      }
    }
  }
  check(worst < 1e-6, `project then unprojectToPlane on the lane plane agree (${n} points, worst ${worst.toExponential(1)} m)`);
  check(worstB < 1e-6, `... and on the board plane (worst ${worstB.toExponential(1)} m)`);
  check(worstM < 1e-3, `pictureMatrix agrees with project (worst ${worstM.toExponential(1)} px)`);
  const cam = C.viewCamera('stand', worlds[1][2], geo);
  const hit = C.unprojectToPlane(cam, cam.cx, cam.L, { n: [0, 0, 1], d: -5 }, undefined);
  const up = C.unprojectToPlane(cam, cam.cx, cam.cy - 1000, 0, {});
  check(hit.ok === true && up.ok === false, 'unprojectToPlane says ok:false for a ray that misses the plane (looking up at the floor plane)');
  const pt = C.unprojectToPlane(cam, 100, 700, { n: [0, 1, 0], point: [0, 1.5, 0] }, {});
  check(pt.ok && near(pt.y, 1.5, 1e-9), 'unprojectToPlane takes { n, point } too');
  const pr = C.project(cam, 0.1, 1, 0.2);
  const o2 = { u: 0, v: 0, d: 0 };
  check(C.project(cam, 0.1, 1, 0.2, o2) === o2 && o2.u === pr.u && o2.d > 0, 'project fills `out`');
}

// ---- blendCamera --------------------------------------------------------------------------------
{
  const world = worlds[1][2];
  const A = C.viewCamera('stand', world, geo);
  const B = C.viewCamera('top', world, geo);
  const same = (p, q) =>
    ['W', 'L', 'F', 'cx', 'cy', 'ex', 'ey', 'ez'].every((k) => p[k] === q[k]) && [0, 1, 2].every((i) => p.f[i] === q.f[i] && p.u[i] === q.u[i] && p.r[i] === q.r[i]) && p.kind === q.kind;
  check(same(C.blendCamera(A, B, 0), A) && same(C.blendCamera(A, B, 1), B), 'blendCamera(a, b, 0 | 1) returns its ends exactly');
  check(same(C.blendCamera(A, B, -3), A) && same(C.blendCamera(A, B, 7), B), 'blendCamera clamps t');
  const buf = C.blendCamera(A, A, 0);
  check(C.blendCamera(A, B, 0.5, buf) === buf, 'blendCamera fills `out` when given');
  // in between: a proper orthonormal camera, and a smooth path in the pixels of a fixed world point
  let ok = true;
  let last = null;
  let jump = 0;
  for (let i = 1; i < 20; i++) {
    const c = C.blendCamera(A, B, i / 20);
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    if (!(near(dot(c.f, c.f), 1, 1e-9) && near(dot(c.u, c.u), 1, 1e-9) && near(dot(c.r, c.r), 1, 1e-9) && near(dot(c.f, c.u), 0, 1e-9) && near(dot(c.f, c.r), 0, 1e-9))) ok = false;
    const s = C.project(c, 0, 1.5, 0);
    if (last) jump = Math.max(jump, Math.hypot(s.u - last.u, s.v - last.v));
    last = { u: s.u, v: s.v };
  }
  check(ok, 'blendCamera in between is an orthonormal camera');
  check(jump < 0.15 * world.L, `a blended view moves smoothly (largest step of a point: ${jump.toFixed(0)} px per 5%)`);
  const m = C.blendCamera(A, B, 0.5);
  check(near(m.ez, (A.ez + B.ez) / 2) && near(m.F, (A.F + B.F) / 2), 'blendCamera moves the eye and the lens linearly');
}

// ---- the ball camera ----------------------------------------------------------------------------
// distance from a point to the machine's solid parts (lane, rails, hop, board with its walls)
function clearance(p) {
  const hw = geo.lane.halfW;
  let m = Infinity;
  const [x, y, z] = p;
  // lane slab (z = 0 plane, between the rails, up to the hop)
  if (y >= -0.2 && y <= geo.hop.y0 + 0.001) m = Math.min(m, Math.hypot(Math.max(0, Math.abs(x) - hw), 0, z)); // above the lane
  if (y >= -0.2 && y <= geo.hop.y0) m = Math.min(m, Math.abs(x) <= hw ? z : Infinity);
  // the hop's arc surface (distance in the y-z plane, for |x| <= lane)
  for (let s = 0; s <= 80; s++) {
    const yy = geo.hop.y0 + (geo.hop.len * s) / 80;
    const zz = geo.hopZ(yy).z;
    m = Math.min(m, Math.hypot(Math.max(0, Math.abs(x) - hw), y - yy, z - zz));
  }
  // rails: boxes [inner, outer] x [0, y1] x [0, top]
  for (const sx of [-1, 1]) {
    const bx = Math.max(sx * geo.rails.innerX < sx * geo.rails.outerX ? Math.min(sx * geo.rails.innerX, sx * geo.rails.outerX) - x : 0, x - Math.max(sx * geo.rails.innerX, sx * geo.rails.outerX), 0);
    const by = Math.max(0 - y, y - geo.rails.y1, 0);
    const bz = Math.max(0 - z, z - geo.rails.top, 0);
    m = Math.min(m, Math.hypot(bx, by, bz));
  }
  // the board: the plane inside its rectangle, and its walls
  const q = geo.toBoard(p);
  if (q[1] >= 0 && q[1] <= geo.board.length && Math.abs(q[0]) <= geo.board.width / 2) m = Math.min(m, Math.abs(q[2]));
  const dx = Math.max(0, Math.abs(q[0]) - geo.board.width / 2);
  m = Math.min(m, Math.hypot(dx, Math.max(0, -q[1], q[1] - geo.board.length), q[2] < 0 ? q[2] : Math.max(0, q[2] - geo.walls.h)));
  if (q[1] > 0 && q[1] < geo.board.length && Math.abs(q[0]) > geo.board.width / 2 - 0.01 && q[2] < geo.walls.h) m = Math.min(m, 0);
  return m;
}
function launchSample(v, aim) {
  // a roll up the lane, then the arc and a flight, then a drop on the board
  const pts = [];
  const hop = geo.hop;
  let t = 0;
  const dt = 1 / 240;
  let x = 0;
  let y = 0.3;
  let z = r;
  let vx = aim * v;
  let vy = v;
  let vz = 0;
  let stage = 'lane';
  const grav = 9.81;
  while (t < 6) {
    if (stage === 'lane') {
      x += vx * dt;
      y += vy * dt;
      if (Math.abs(x) > geo.lane.halfW - r) {
        x = Math.sign(x) * (geo.lane.halfW - r);
        vx = -vx * 0.55;
      }
      z = r;
      if (y >= hop.y0) stage = 'hop';
    } else if (stage === 'hop') {
      y += vy * dt;
      x += vx * dt;
      const h = geo.hopZ(y);
      z = h.z + r / Math.cos(Math.atan(h.slope));
      if (y >= hop.y1) {
        stage = 'air';
        const sp = Math.hypot(vy, vx);
        vx = (vx / sp) * v * Math.cos(hop.exit);
        vy = (vy / sp) * v * Math.cos(hop.exit);
        vz = v * Math.sin(hop.exit);
      }
    } else {
      vz -= grav * dt;
      x += vx * dt;
      y += vy * dt;
      z += vz * dt;
      const b = geo.toBoard([x, y, z]);
      if (b[1] > 0 && b[2] <= r) {
        // landed: stop the sample (the drop)
        pts.push({ t, p: [x, y, z], v: [vx, vy, vz], dropped: true });
        break;
      }
    }
    pts.push({ t, p: [x, y, z], v: [vx, vy, vz], dropped: false });
    t += dt;
  }
  return pts;
}
{
  const world = worlds[0][2];
  const stand = C.viewCamera('stand', world, geo);
  const k = geo.camera;
  let worstClear = Infinity;
  let worstLane = Infinity;
  let ends = 0;
  let finite = true;
  let maxStep = 0;
  let lensOk = true;
  for (const [v, aim] of [[2.0, 0], [3.2, 0], [4.5, 0.05], [4.0, -0.12], [5.5, 0.08], [1.4, 0]]) {
    const sample = launchSample(v, aim);
    let cam = C.ballCamera(world, geo, { p: sample[0].p, v: sample[0].v }, stand, 1 / 60);
    let prevEye = [cam.ex, cam.ey, cam.ez];
    let nextT = 0;
    for (const s of sample) {
      if (s.t < nextT) continue;
      nextT += 1 / 60;
      cam = C.ballCamera(world, geo, { p: s.p, v: s.v }, cam, 1 / 60, cam);
      const eye = [cam.ex, cam.ey, cam.ez];
      if (!eye.every(Number.isFinite) || !Number.isFinite(cam.F)) finite = false;
      worstClear = Math.min(worstClear, clearance(eye));
      maxStep = Math.max(maxStep, Math.hypot(eye[0] - prevEye[0], eye[1] - prevEye[1], eye[2] - prevEye[2]));
      prevEye = eye;
      if (cam.F < 0.3 * world.W || cam.F > 6 * world.W) lensOk = false;
    }
    // let go on the board and ease back
    const last = sample[sample.length - 1];
    let t = 0;
    let c2 = cam;
    let settledAt = null;
    for (; t < 6; t += 1 / 60) {
      c2 = C.ballCamera(world, geo, { p: last.p, v: [0, 0, 0], dropped: true }, c2, 1 / 60, c2);
      worstClear = Math.min(worstClear, clearance([c2.ex, c2.ey, c2.ez]));
      if (c2.settled && settledAt === null) settledAt = t;
    }
    if (settledAt !== null) ends++;
  }
  check(finite, 'ballCamera stays finite along every sampled roll');
  check(worstClear >= r, `the ball camera's eye stays at least a ball radius (${(r * 1000).toFixed(0)} mm) from the lane, rails, hop and board over sampled rolls (closest ${(worstClear * 1000).toFixed(0)} mm)`);
  check(maxStep < 0.12, `the eye never jumps: its largest step per frame is ${(maxStep * 1000).toFixed(0)} mm`);
  check(lensOk, 'the ball camera\'s lens stays sane');
  check(ends === 6, `after the ball is let go, the camera settles back on the stand view within 6 s (${ends} of 6 rolls)`);
  // wide-open check on the settle: it ends exactly on the stand camera
  const mid = [0, 2.9, 0.3];
  let c = C.ballCamera(world, geo, { p: mid, v: [0, 0.2, 0] }, stand, 1 / 60);
  for (let i = 0; i < 90; i++) c = C.ballCamera(world, geo, { p: mid, v: [0, 0, 0] }, c, 1 / 60, c);
  check(c.kind === 'ball' && !c.settled, 'following a ball: not settled, kind "ball"');
  const dStand = (cc) => Math.hypot(cc.ex - stand.ex, cc.ey - stand.ey, cc.ez - stand.ez);
  let d0 = dStand(c);
  let mono = true;
  let overshoot = 0;
  let c3 = c;
  let t3 = 0;
  // from rest at the target-follow state, let go: the distance to the stand eye only falls
  let prevD = d0;
  for (; t3 < 8; t3 += 1 / 60) {
    c3 = C.ballCamera(world, geo, null, c3, 1 / 60, c3);
    const d = dStand(c3);
    if (d > prevD + 1e-9) {
      mono = false;
      overshoot = Math.max(overshoot, d - prevD);
    }
    prevD = d;
    if (c3.settled) break;
  }
  check(mono, `converging back to the stand eye never overshoots (distance falls monotonically from ${d0.toFixed(2)} m)`);
  check(c3.settled && dStand(c3) < 1e-3 && Math.abs(c3.F - stand.F) < 1e-2 * stand.F, `it settles in ${t3.toFixed(1)} s, on the stand eye (to ${(dStand(c3) * 1000).toFixed(2)} mm) and lens`);
  // the aim comes back too
  const cs = C.project(c3, 0, 1, 0);
  const ss = C.project(stand, 0, 1, 0);
  check(Math.hypot(cs.u - ss.u, cs.v - ss.v) < 1, 'and the picture matches the stand view (a point lands within a pixel)');
  // a long frame cannot throw the camera
  const big = C.ballCamera(world, geo, { p: [0, 1, r], v: [0, 3, 0] }, stand, 1.5);
  check(Number.isFinite(big.ex) && clearance([big.ex, big.ey, big.ez]) >= r, 'a very long frame (1.5 s) leaves a sane camera');
  const zero = C.ballCamera(world, geo, { p: [0, 1, r], v: [0, 3, 0] }, stand, 0);
  check(near(zero.ex, stand.ex) && near(zero.ey, stand.ey) && near(zero.ez, stand.ez), 'dt = 0 leaves the camera where it was');
  // follows a ball: the eye is behind and above it, the aim ahead, the ball in the picture's middle half
  let f = stand;
  const bp = [0, 1.2, r];
  for (let i = 0; i < 240; i++) f = C.ballCamera(world, geo, { p: bp, v: [0, 3, 0] }, f, 1 / 60, f);
  const sp = C.project(f, ...bp);
  const behind = bp[1] - f.ey;
  check(near(behind, k.ballBack, 0.02) && near(f.ez - bp[2], k.ballUp, 0.02), `following, the eye settles ${k.ballBack} m behind and ${k.ballUp} m above the ball (${behind.toFixed(3)}, ${(f.ez - bp[2]).toFixed(3)})`);
  check(sp.d > 0 && sp.u > 0.3 * world.W && sp.u < 0.7 * world.W && sp.v > 0.3 * world.L && sp.v < 0.9 * world.L, `and the ball is in the picture at ${sp.u.toFixed(0)}, ${sp.v.toFixed(0)}`);
  // first frame comes from the stand view
  const first = C.ballCamera(world, geo, { p: bp, v: [0, 3, 0] }, stand, 1 / 240);
  const dFirst = Math.hypot(first.ex - stand.ex, first.ey - stand.ey, first.ez - stand.ez);
  check(dFirst < 0.05, `the first frame starts from the stand camera (moved ${(dFirst * 1000).toFixed(1)} mm)`);
  // the ball camera's matrix works like any other
  const mm = C.pictureMatrix(f);
  check(mm.length === 16 && Array.from(mm).every(Number.isFinite), 'pictureMatrix works for the ball camera');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
