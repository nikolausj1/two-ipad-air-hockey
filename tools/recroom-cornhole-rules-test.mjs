// Headless test for the cornhole rules and the throw (no sim: the shot's path is integrated here).
// Run: node tools/recroom-cornhole-rules-test.mjs   (exit 1 on a failure)
import { TUNING, sanitizeTuning, yardGeometry, BAG_STYLES } from '../public/recroom/games/cornhole/tuning.js';
import { makeCamera, handZone, soloWorld, project, unproject, tallness } from '../public/recroom/games/cornhole/camera.js';
import { TARGET, SOLO_ROUNDS, scoreRound, createMatch } from '../public/recroom/games/cornhole/rules.js';
import { launch, createThrow } from '../public/recroom/games/cornhole/throw.js';

let failures = 0;
let checks = 0;
function check(cond, msg) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- rules ---------------------------------------------------------------------
const H = (owner, airmail = false) => ({ owner, result: 'hole', airmail });
const B = (owner) => ({ owner, result: 'board', airmail: false });
const G = (owner) => ({ owner, result: 'ground', airmail: false });
const F = (owner) => ({ owner, result: 'foul', airmail: false });

check(TARGET === 21 && SOLO_ROUNDS === 8, 'target 21, eight solo rounds');
{
  // seat 0: hole + two boards = 5; seat 1: board + ground + ground + ground = 1 -> 4 to seat 0
  const s = scoreRound([H(0), B(0), B(0), G(0), B(1), G(1), G(1), G(1)], 2);
  check(eq(s.raw, [5, 1]) && s.net === 4 && s.scorer === 0 && !s.wash, 'cancel scoring: 5 against 1 is 4 to the first seat');
  check(eq(s.holes, [1, 0]) && eq(s.boards, [2, 1]) && eq(s.airmails, [0, 0]), 'holes, boards, airmails counted');
}
{
  const s = scoreRound([H(0), H(1), B(1), B(1), B(0), B(0), G(0), G(1)], 2);
  check(eq(s.raw, [5, 5]) && s.net === 0 && s.scorer === null && s.wash, 'level raw scores are a wash');
  const z = scoreRound([G(0), G(1)], 2);
  check(z.wash && z.net === 0, 'nothing on the board either side is a wash');
}
{
  const s = scoreRound([H(1, true), H(1), G(1), F(1), B(0), B(0), B(0), F(0)], 2);
  check(eq(s.raw, [3, 6]) && s.net === 3 && s.scorer === 1 && eq(s.airmails, [0, 1]), 'seat 1 wins the round; the airmail counts for the thrower');
  check(eq(scoreRound([H(0), H(0), H(0), F(0)], 2).raw, [9, 0]), 'a foul counts 0');
}
{
  const s = scoreRound([H(0, true), H(0, true), H(0), H(0)], 2);
  check(eq(s.fourBagger, [true, false]) && s.raw[0] === 12 && eq(s.airmails, [2, 0]), 'four in the hole is a four-bagger');
  check(eq(scoreRound([H(0), H(0), H(0), B(0)], 2).fourBagger, [false, false]), 'three holes and a board is not');
  const solo = scoreRound([H(0), B(0), B(0), G(0)], 1);
  check(solo.scorer === 0 && solo.net === 5 && solo.raw[0] === 5 && !solo.wash, 'one player: net is the raw score');
  check(scoreRound([G(0), G(0), G(0), G(0)], 1).net === 0 && scoreRound([], 1).scorer === 0, 'one player with nothing scores 0 and is never a wash');
  check(scoreRound(undefined, 2).wash && scoreRound([null, { owner: 0, result: 'weird' }], 2).wash, 'junk in the results is ignored');
}

/** Throw a whole round through a match the way the table does: alternate, rest after each. */
function playRound(m, results, foulsAt = []) {
  const order = [];
  let guard = 0;
  while (guard++ < 20) {
    const seat = m.turn;
    if (!m.canThrow(seat)) break;
    const foul = foulsAt.includes(m.thrown);
    m.onThrow(seat, { foul });
    order.push(seat);
    const { roundDone } = m.onRest();
    if (roundDone) break;
  }
  return { order, summary: m.endRound(results) };
}

{
  const m = createMatch({ players: 2, firstSeat: 0 });
  check(m.turn === 0 && m.first === 0 && eq(m.left, [4, 4]) && m.round === 1 && !m.over, 'a new match: seat 0 first, four bags each');
  check(m.canThrow(0) && !m.canThrow(1), 'only the seat on turn can throw');
  const { order, summary } = playRound(m, [H(0), B(0), B(0), G(0), B(1), G(1), G(1), G(1)]);
  check(eq(order, [0, 1, 0, 1, 0, 1, 0, 1]), 'bags alternate, first thrower first');
  check(eq(m.left, [0, 0]) && m.thrown === 8 && !m.canThrow(0) && !m.canThrow(1), 'eight bags used, nobody can throw');
  check(summary.net === 4 && summary.scorer === 0 && eq(summary.scores, [4, 0]) && summary.round === 1 && !summary.over, 'the round scores 4 to seat 0');
  check(summary.nextFirst === 0 && m.history.length === 1 && m.history[0].round === 1, 'the history keeps the round');
  const again = m.endRound([H(1), H(1), H(1)]);
  check(eq(m.scores, [4, 0]) && again.net === 4, 'scoring the same round twice changes nothing');
  m.nextRound();
  check(m.round === 2 && m.turn === 0 && m.first === 0 && eq(m.left, [4, 4]) && eq(m.fouls, []), 'next round: the scorer throws first, bags refilled');
}
{
  // the other seat scores: it throws first next round
  const m = createMatch({ players: 2, firstSeat: 0 });
  const { summary } = playRound(m, [H(1), B(1), G(0)]);
  check(summary.scorer === 1 && summary.nextFirst === 1, 'seat 1 scored: it throws first next');
  m.nextRound();
  check(m.turn === 1 && m.first === 1, 'nextRound hands the throw to seat 1');
  const r2 = playRound(m, [B(0), B(1)]);
  check(r2.summary.wash && r2.summary.nextFirst === 1 && eq(r2.order.slice(0, 2), [1, 0]), 'after a wash the same seat throws first again');
  m.nextRound();
  check(m.turn === 1 && eq(m.scores, [0, 4]), 'wash: seat 1 throws first and the scores stand');
}
{
  // first seat 1 and a wash keeps seat 1
  const m = createMatch({ players: 2, firstSeat: 1 });
  check(m.turn === 1 && m.first === 1, 'firstSeat 1 starts seat 1');
  const r = playRound(m, []);
  check(r.summary.wash && r.summary.nextFirst === 1 && r.order[0] === 1, 'a first round wash keeps seat 1 first');
}
{
  // a foul uses the bag and counts 0
  const m = createMatch({ players: 2 });
  m.onThrow(0, { foul: true });
  check(m.left[0] === 3 && m.thrown === 1 && m.fouls.length === 1 && m.fouls[0].result === 'foul', 'a foul uses a bag and is remembered');
  check(m.turn === 0, 'onThrow does not move the turn');
  const r = m.onRest();
  check(!r.roundDone && m.turn === 1, 'after the foul the turn passes');
  const m2 = createMatch({ players: 2 });
  const ro = playRound(m2, [B(0), B(1)], [0, 2]);
  check(ro.order.length === 8 && m2.fouls.length === 2, 'fouled bags are thrown (used) like any other');
  const m3 = createMatch({ players: 2 });
  const rr = playRound(m3, [H(0), H(0), H(0)], [6]);
  check(eq(rr.summary.raw, [9, 0]) && eq(rr.summary.holes, [3, 0]) && !rr.summary.fourBagger[0], 'a fouled fourth bag is not a hole: no four-bagger');
  check(!m3.onThrow(0) && !m3.onThrow(1), 'no bag left, onThrow refuses');
}
{
  // one seat out of bags: the other goes on
  const m = createMatch({ players: 2 });
  m.left = [0, 2];
  m.turn = 1;
  m.onThrow(1);
  const r = m.onRest();
  check(!r.roundDone && m.turn === 1, 'when the other seat has no bags the turn stays');
}
{
  // 21 or more ends it only at a round's end
  const m = createMatch({ players: 2 });
  m.scores = [19, 17];
  m.onThrow(0);
  check(!m.over, 'not over while a round is being thrown, even at 20+');
  const m2 = createMatch({ players: 2 });
  m2.scores = [19, 17];
  const { summary } = playRound(m2, [H(0), H(0), B(0)]);
  check(summary.over && m2.over && m2.winner === 0 && m2.scores[0] === 26, 'ending a round at 21 or more ends the match, winner the higher');
  check(!m2.canThrow(0) && !m2.canThrow(1), 'nobody can throw after the match');
  m2.nextRound();
  check(m2.round === 1 && m2.over, 'nextRound after the end does nothing');
  const m3 = createMatch({ players: 2 });
  m3.scores = [18, 20];
  const r3 = playRound(m3, [H(0), B(1)]);
  check(!r3.summary.over && eq(m3.scores, [20, 20]) && m3.winner === null, '20 and 20 goes on: only >= 21 ends it');
  const m4 = createMatch({ players: 2 });
  m4.scores = [21 - 3, 5];
  playRound(m4, [H(0)]);
  check(m4.scores[0] === 21 && m4.over && m4.winner === 0, 'exactly 21 wins');
  const m5 = createMatch({ players: 2 });
  m5.scores = [3, 22 - 12];
  playRound(m5, [H(1), H(1), H(1), H(1)]);
  check(m5.scores[1] === 22 && m5.winner === 1 && m5.stats(1).fourBaggers === 1, 'seat 1 can win too, with a four-bagger counted');
}
{
  // solo: eight rounds and a total
  const m = createMatch({ players: 1 });
  check(eq(m.left, [4, 0]) && m.turn === 0 && m.canThrow(0) && !m.canThrow(1), 'solo: four bags, seat 0 only');
  let total = 0;
  for (let r = 1; r <= SOLO_ROUNDS; r++) {
    const res = [H(0, r === 1), B(0), G(0), B(0)].slice(0, 4);
    const x = playRound(m, res);
    total += 5;
    check(eq(x.order, [0, 0, 0, 0]) && m.turn === 0, `solo round ${r}: four bags, the turn stays`);
    check(x.summary.round === r && x.summary.scores[0] === total && x.summary.over === (r === SOLO_ROUNDS), `solo round ${r}: total ${total}, over only after round 8`);
    if (r < SOLO_ROUNDS) m.nextRound();
  }
  check(m.over && m.winner === null && m.scores[0] === 40, 'solo: eight rounds, total 40, no winner');
  const st = m.stats(0);
  check(st.points === 40 && st.holes === 8 && st.airmails === 1 && st.rounds === 8 && st.fourBaggers === 0, 'solo stats');
  check(eq(m.stats(1), { points: 0, holes: 0, airmails: 0, fourBaggers: 0, rounds: 8 }), 'seat 1 has no solo stats');
}
{
  // state round trip, mid round and with fouls and a wind
  const m = createMatch({ players: 2, wind: true });
  m.wind = -0.4;
  playRound(m, [H(0, true), B(1)]);
  m.nextRound();
  m.onThrow(1, { foul: true });
  m.onRest();
  m.setStyle(0, 3);
  const s = m.getState();
  const n = createMatch({ players: 1 });
  n.setState(JSON.parse(JSON.stringify(s)));
  check(eq(n.getState(), s), 'state round trip (through JSON)');
  check(n.players === 2 && n.windOn && n.wind === -0.4 && n.turn === m.turn && eq(n.left, m.left) && n.styles[0] === 3, 'the copy reads the same');
  check(eq(n.stats(0), m.stats(0)), 'the copy has the same stats');
  n.onThrow(n.turn);
  check(eq(m.getState(), s), 'a copy is independent of its source');
  const bad = createMatch({});
  bad.setState({ players: 2, round: 'x', left: 'no', scores: [-4, 'a'], styles: [99, -1], winner: 7 });
  check(bad.round === 1 && eq(bad.left, [0, 0]) && eq(bad.scores, [0, 0]) && eq(bad.styles, [0, 1]) && bad.winner === null, 'a damaged state is cleaned');
}
{
  // styles never clash
  const m = createMatch({});
  check(m.setStyle(0, 2) && m.styles[0] === 2, 'a free style is taken');
  check(!m.setStyle(1, 2) && m.styles[1] === 1, 'a taken style is refused and nothing changes');
  check(m.setStyle(0, 2) && m.setStyle(1, 4) && eq(m.styles, [2, 4]), 'one can pick its own again; the other picks another');
  check(!m.setStyle(0, 4) && !m.setStyle(0, BAG_STYLES.length) && !m.setStyle(0, -1) && !m.setStyle(2, 0) && !m.setStyle(0, NaN), 'bad indexes are refused');
  m.reset({ firstSeat: 1 });
  check(eq(m.styles, [2, 4]) && m.first === 1 && m.turn === 1 && m.round === 1 && eq(m.scores, [0, 0]) && eq(m.history, []) && m.thrown === 0 && !m.over, 'reset keeps the styles and starts afresh with the other seat');
  const solo = createMatch({ players: 1 });
  check(solo.setStyle(0, 1), 'on your own you may take any style');
}

// ---- the throw -----------------------------------------------------------------
const tune = sanitizeTuning(TUNING);
const geo = yardGeometry(tune);
const cfgDuo = { W: 820, H: 1180, G: 0 };
const camDuo = makeCamera(cfgDuo, tune, 'duo');
const zoneDuo = handZone(camDuo);
const camSolo = makeCamera(soloWorld(1180), tune, 'solo');
const zoneSolo = handZone(camSolo);

/** Fly a shot with no drag and return where it comes down to z = 0.2 (descending): { x, y, T }. */
function land(shot, g = tune.gravity) {
  // z(t) = z0 + vz t - g t^2 / 2 = 0.2: the later root
  const a = -g / 2;
  const b = shot.vz;
  const c = shot.z - 0.2;
  const disc = b * b - 4 * a * c;
  const T = (-b - Math.sqrt(disc)) / (2 * a);
  return { x: shot.x + shot.vx * T, y: shot.y + shot.vy * T, T };
}
const hdist = (shot) => {
  const l = land(shot);
  return Math.hypot(l.x - shot.x, l.y - shot.y);
};

// launch alone
{
  const s = launch({ x: 0.1, y: -0.3, range: 1.45, aim: 0, spin: 0, roll: 0.5 }, geo, tune);
  check(near(s.x, 0.1) && near(s.y, -0.3) && near(s.z, geo.handZ), 'launch: leaves the hand at x, y and handZ');
  check(near(hdist(s), 1.45, 1e-9) && near(land(s).x, 0.1, 1e-9), 'launch: comes down to z 0.2 exactly `range` away, straight up the yard');
  check(near(Math.atan2(s.vz, Math.hypot(s.vx, s.vy)), (tune.loftDeg * Math.PI) / 180, 1e-9), 'launch: leaves at loftDeg');
  check(near(s.c * s.c + s.s * s.s, 1) && near(s.s, 1) && near(s.c, 0), 'launch: yaw is the throw direction');
  const a = launch({ x: 0, y: 0, range: 1.45, aim: 0.5, spin: 0, roll: 0.5 }, geo, tune);
  const d = Math.sqrt(1.25);
  check(near(a.vx / a.vy, 0.5) && near(hdist(a), 1.45, 1e-9) && near(a.c, 0.5 / d) && near(a.s, 1 / d), 'launch: aim is dx per dy, the range is along the ground');
  const far = launch({ x: 0, y: 0, range: 99, aim: 0, spin: 0, roll: 0 }, geo, tune);
  const nearS = launch({ x: 0, y: 0, range: -4, aim: 0, spin: 0, roll: 0 }, geo, tune);
  check(near(hdist(far), tune.maxRange, 1e-9) && near(hdist(nearS), 0.2, 1e-9), 'launch: range clamps to 0.2 .. maxRange');
  let mono = true;
  let prev = 0;
  for (let r = 0.3; r <= 3.2; r += 0.1) {
    const v = launch({ x: 0, y: 0, range: r, aim: 0, spin: 0, roll: 0 }, geo, tune);
    const sp = Math.hypot(v.vx, v.vy, v.vz);
    if (sp <= prev) mono = false;
    prev = sp;
  }
  check(mono, 'launch: a longer range needs a faster bag');
  const sp = launch({ x: 0, y: 0, range: 1.4, aim: 0, spin: 1, roll: 0.5 }, geo, tune);
  const sn = launch({ x: 0, y: 0, range: 1.4, aim: 0, spin: -0.5, roll: 0.5 }, geo, tune);
  check(near(sp.wz, tune.spinRate) && near(sn.wz, -0.5 * tune.spinRate) && near(Math.hypot(sp.wx, sp.wy), 0), 'launch: full spin is spinRate and no tumble');
  const t0 = launch({ x: 0, y: 0, range: 1.4, aim: 0, spin: 0, roll: 0.5 }, geo, tune);
  check(near(t0.wz, 0) && near(Math.hypot(t0.wx, t0.wy), tune.tumbleRate), 'launch: no spin tumbles at tumbleRate');
  check(near(t0.wx, -tune.tumbleRate) && near(t0.wy, 0, 1e-9), 'launch: the tumble turns the bag end over end (top forward), about a level sideways axis');
  const half = launch({ x: 0, y: 0, range: 1.4, aim: 0, spin: 0.5, roll: 0.5 }, geo, tune);
  check(near(Math.hypot(half.wx, half.wy), 0.5 * tune.tumbleRate), 'launch: half spin tumbles half as much');
  const r0 = launch({ x: 0, y: 0, range: 1.4, aim: 0, spin: 0, roll: 0 }, geo, tune);
  const r1 = launch({ x: 0, y: 0, range: 1.4, aim: 0, spin: 0, roll: 1 }, geo, tune);
  check(near(Math.hypot(r0.wx, r0.wy), Math.hypot(r1.wx, r1.wy)) && r0.wy * r1.wy < 0 && r0.vx === r1.vx, 'launch: roll tips the tumble axis either way and changes nothing else');
  const again = launch({ x: 0, y: 0, range: 1.4, aim: 0.2, spin: 0.3, roll: 0.77 }, geo, tune);
  check(eq(again, launch({ x: 0, y: 0, range: 1.4, aim: 0.2, spin: 0.3, roll: 0.77 }, geo, tune)), 'launch: the same throw gives the same shot');
  check(near(launch({ x: 0, y: 0, range: 1, aim: 0, spin: 0, roll: 0 }, geo, { ...tune, gravity: 13 }).vz / launch({ x: 0, y: 0, range: 1, aim: 0, spin: 0, roll: 0 }, geo, tune).vz, Math.sqrt(2), 1e-9), 'launch: speed grows with the square root of gravity');
}

/** A finger stroke as samples. points: [[u, v, tMs], ...] -> a thrower that records. */
function rig(cam, zone, over = {}) {
  const log = { hold: [], shot: [], foul: [], lift: [], cancel: 0 };
  const th = createThrow({
    cam,
    geo,
    zone,
    tuning: { ...tune, ...over },
    onHold: (x, y, z) => log.hold.push({ x, y, z }),
    onShot: (s) => log.shot.push(s),
    onFoul: (x, y) => log.foul.push({ x, y }),
    onLift: (x, y) => log.lift.push({ x, y }),
    onCancel: () => log.cancel++,
  });
  return { th, log };
}
function stroke(th, pts) {
  th.down(pts[0][0], pts[0][1], pts[0][2]);
  for (let i = 1; i < pts.length; i++) th.move(pts[i][0], pts[i][1], pts[i][2]);
  const last = pts[pts.length - 1];
  return th.up(last[2]);
}
/**
 * A straight flick from (u0, v0) at `pxs` px/s along (dirU, dirV), samples 8 ms apart. It has as
 * many samples as fit before the foul line (a flick that crosses the line is a foul), at least 2.
 */
function flickPts(cam, u0, v0, dirU, dirV, pxs) {
  const k = Math.hypot(dirU, dirV);
  const room = v0 - project(cam, 0, 0, geo.handZ).v - 15;
  const perStep = (Math.abs(dirV) / k) * pxs * 0.008;
  const n = perStep > 1e-9 ? Math.max(2, Math.min(12, Math.floor(room / perStep) + 1)) : 12;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = i * 8;
    pts.push([u0 + (dirU / k) * pxs * (t / 1000), v0 + (dirV / k) * pxs * (t / 1000), 1000 + t]);
  }
  return pts;
}
const startU = camDuo.cx;
const startV = camDuo.L - 260; // the thrower's iPad, near the bottom

function shotFor(cam, zone, pxs, dirU, dirV, over) {
  const r = rig(cam, zone, over);
  const ok = stroke(r.th, flickPts(cam, startU, cam.L - 260, dirU, dirV, pxs));
  return { ok, shot: r.log.shot[0], log: r.log };
}

{
  // the start has to be a sensible hold
  const p = project(camDuo, 0, -0.3, geo.handZ);
  check(p.v < camDuo.L && p.v > camDuo.L / 2, 'the camera puts a bag held behind the line on the thrower\'s iPad');
}
{
  const slow = shotFor(camDuo, zoneDuo, 1.4 * camDuo.L / 2, 0, -1);
  const fast = shotFor(camDuo, zoneDuo, 3.2 * camDuo.L / 2, 0, -1);
  check(slow.ok && fast.ok && hdist(fast.shot) > hdist(slow.shot) + 0.3, 'a faster flick throws farther');
  let up = true;
  let prev = 0;
  for (const sp of [0.6, 1, 1.5, 2, 2.6, 3.2, 4]) {
    const d = hdist(shotFor(camDuo, zoneDuo, sp * camDuo.L / 2, 0, -1).shot);
    if (!(d > prev)) up = false;
    prev = d;
  }
  check(up, 'range grows with finger speed all the way up');
  const huge = shotFor(camDuo, zoneDuo, 40 * camDuo.L / 2, 0, -1);
  check(near(hdist(huge.shot), tune.maxRange, 1e-6), 'a huge flick is held to maxRange');
}
{
  const r = shotFor(camDuo, zoneDuo, tune.powerSpeed * camDuo.L / 2, 0, -1);
  const l = land(r.shot);
  check(r.ok && near(hdist(r.shot), tune.powerRange, 1e-6) && near(l.x, r.shot.x, 1e-6), 'powerSpeed straight up the picture throws powerRange (ballistic path to z = 0.2)');
  const h = launch({ x: r.shot.x, y: r.shot.y, range: tune.powerRange, aim: 0, spin: 0, roll: 0 }, geo, tune);
  check(near(r.shot.vz, h.vz) && near(r.shot.vy, h.vy), 'the flick shot is the launch of that range');
  check(r.shot.y > zoneDuo.holdMinY - 1e-9 && r.shot.y < 0 && Math.abs(r.shot.x) <= geo.holdMaxX, 'it leaves from where the bag was held, behind the line');
  // the middle of the board is in front of the foul line and in front of the board's back edge
  check(land(r.shot).y > geo.boardY0 && land(r.shot).y < geo.boardY1, 'a powerSpeed throw from the rack lands on the board');
  const half = shotFor(camDuo, zoneDuo, tune.powerSpeed * camDuo.L / 2 * 2, 0, -1, { powerCurve: 1 });
  check(near(hdist(half.shot), 2 * tune.powerRange, 1e-6), 'powerCurve 1: twice the speed is twice the range');
  const gain = shotFor(camDuo, zoneDuo, tune.powerSpeed * camDuo.L / 2, 0, -1, { flickGain: 0.5 });
  check(hdist(gain.shot) < tune.powerRange * 0.5, 'flickGain scales the finger speed');
}
{
  const right = shotFor(camDuo, zoneDuo, 2.6 * camDuo.L / 2, 0.4, -1);
  const left = shotFor(camDuo, zoneDuo, 2.6 * camDuo.L / 2, -0.4, -1);
  const straight = shotFor(camDuo, zoneDuo, 2.6 * camDuo.L / 2, 0, -1);
  check(land(right.shot).x > right.shot.x + 0.2 && land(left.shot).x < left.shot.x - 0.2, 'a sideways flick aims that way');
  check(near((right.shot.vx / right.shot.vy), tune.aimGain * 0.4, 1e-6), 'aim is the picture slope times aimGain');
  check(near(right.shot.vx, -left.shot.vx, 1e-6) && near(straight.shot.vx, 0, 1e-9), 'left and right are mirror images; straight has no sideways speed');
  const wide = shotFor(camDuo, zoneDuo, 2.6 * camDuo.L / 2, 5, -1);
  check(near(wide.shot.vx / wide.shot.vy, 0.7, 1e-6), 'aim is clamped to 0.7');
  const sideways = shotFor(camDuo, zoneDuo, 2.6 * camDuo.L / 2, 1, -0.0001);
  check(sideways.ok && near(Math.abs(sideways.shot.vx / sideways.shot.vy), 0.7, 1e-6), 'a nearly sideways flick that still moves up is a clamped throw');
  const g2 = shotFor(camDuo, zoneDuo, 2.6 * camDuo.L / 2, 0.4, -1, { aimGain: 0.5 });
  check(near(g2.shot.vx / g2.shot.vy, 0.2, 1e-6), 'aimGain scales the aim');
}
{
  // spin: a curved stroke spins, a straight one does not
  const straight = shotFor(camDuo, zoneDuo, 2.6 * camDuo.L / 2, 0, -1);
  check(straight.shot.spin === 0 && near(straight.shot.wz, 0) && near(Math.hypot(straight.shot.wx, straight.shot.wy), tune.tumbleRate), 'a straight stroke has no spin and tumbles');
  function curved(sign) {
    // goes up and bends toward +x (sign 1) or -x over 300 ms
    const pts = [];
    const v = 0.9 * camDuo.L / 2; // slow enough that the whole stroke stays behind the foul line
    for (let i = 0; i < 32; i++) {
      const t = i * 10;
      pts.push([startU + sign * 1.5 * v * Math.pow(t / 1000, 2), startV - v * (t / 1000), 1000 + t]);
    }
    return pts;
  }
  const r = rig(camDuo, zoneDuo);
  stroke(r.th, curved(1));
  const rl = rig(camDuo, zoneDuo);
  stroke(rl.th, curved(-1));
  const a = r.log.shot[0];
  const b = rl.log.shot[0];
  check(a && b && a.spin > 0.1 && b.spin < -0.1 && near(a.spin, -b.spin, 1e-6), 'a stroke bending right spins one way, left the other, equally');
  check(near(a.wz, a.spin * tune.spinRate) && Math.hypot(a.wx, a.wy) < tune.tumbleRate, 'spin sets the flat turn and takes away tumble');
  check(Math.abs(a.spin) <= 1 && Math.abs(b.spin) <= 1, 'spin stays within -1..1');
  const off = rig(camDuo, zoneDuo, { spinGain: 0 });
  stroke(off.th, curved(1));
  check(off.log.shot[0].spin === 0, 'spinGain 0 turns spin off');
  // the same stroke twice gives the same roll; a different stroke a different one
  const r2 = rig(camDuo, zoneDuo);
  stroke(r2.th, curved(1));
  check(r2.log.shot[0].wx === a.wx && r2.log.shot[0].wy === a.wy, 'the same stroke gives the same shot');
}
{
  // slow lift, down-stroke and stillness are set-downs
  const slow = shotFor(camDuo, zoneDuo, 0.3 * camDuo.L / 2, 0, -1);
  check(!slow.ok && slow.shot === undefined && slow.log.lift.length === 1, 'a slow lift is onLift, not a shot');
  check(slow.log.lift[0].y <= 0 && slow.log.lift[0].y >= zoneDuo.holdMinY, 'onLift says where the bag was put down');
  const down = shotFor(camDuo, zoneDuo, 3 * camDuo.L / 2, 0, 1);
  check(!down.ok && down.log.lift.length === 1 && !down.shot, 'a stroke down the picture is a set-down');
  const r = rig(camDuo, zoneDuo);
  r.th.down(startU, startV, 1000);
  r.th.move(startU, startV - 4, 1010);
  const ok = r.th.up(1400);
  check(!ok && r.log.lift.length === 1 && !r.th.held, 'a finger that stopped before lifting is a set-down');
  const r2 = rig(camDuo, zoneDuo);
  r2.th.down(startU, startV, 1000);
  r2.th.move(startU, startV, 1500);
  for (let i = 0; i < 10; i++) r2.th.move(startU, startV - i * 40, 1500 + i * 8);
  const ok2 = r2.th.up(1500 + 72);
  check(ok2 && r2.log.shot.length === 1, 'a held bag then a sudden flick still throws (resting finger)');
  const r3 = rig(camDuo, zoneDuo);
  r3.th.down(startU, startV, 1000);
  check(!r3.th.up(1000) && r3.log.lift.length === 1, 'a tap lifts without a throw');
}
{
  // holds clamp to the zone, and report in order
  const r = rig(camDuo, zoneDuo);
  check(r.th.down(startU, startV, 1000) && r.th.held && r.log.hold.length === 1, 'down starts a hold and reports it');
  const h0 = r.log.hold[0];
  check(near(h0.z, geo.handZ) && Math.abs(h0.x) < 0.05 && h0.y >= zoneDuo.holdMinY - 1e-9 && h0.y <= geo.holdMaxY + 1e-9, 'the hold is at hand height under the finger');
  const farV = project(camDuo, 0, -0.1, geo.handZ).v; // nearer the line the picture is wider than the zone
  // The picture's own edge may come before holdMaxX (the board pushed out to duoFrontFrac 0.16 made
  // the near iPad's picture a little narrower at the line: about 0.41 m a side), so the bag stops at
  // whichever is nearer.
  const edgeX = Math.abs(unproject(camDuo, 2, farV, geo.handZ).x);
  const reach = Math.min(geo.holdMaxX, edgeX);
  r.th.move(camDuo.W - 2, farV, 1010);
  check(near(r.log.hold[r.log.hold.length - 1].x, reach), 'carried far right: clamped to holdMaxX (or the picture\'s edge)');
  r.th.move(2, farV, 1020);
  check(near(r.log.hold[r.log.hold.length - 1].x, -reach), 'carried far left: clamped to -holdMaxX (or the picture\'s edge)');
  r.th.move(startU, camDuo.L - 1, 1030);
  check(near(r.log.hold[r.log.hold.length - 1].y, zoneDuo.holdMinY, 1e-6) || r.log.hold[r.log.hold.length - 1].y >= zoneDuo.holdMinY, 'carried back: not behind holdMinY');
  const lowest = Math.min(...r.log.hold.map((h) => h.y));
  check(lowest >= zoneDuo.holdMinY - 1e-9, 'no hold is ever behind holdMinY');
  check(r.log.foul.length === 0, 'no foul while behind the line');
  r.th.cancel();
  check(!r.th.held && r.log.cancel === 1, 'cancel drops the hold and says so');
  r.th.cancel();
  check(r.log.cancel === 1, 'cancel with nothing held says nothing');
  r.th.enabled = false;
  check(!r.th.down(startU, startV, 2000) && !r.th.held, 'disabled: no hold');
  r.th.enabled = true;
  r.th.down(startU, startV, 3000);
  r.th.enabled = false;
  check(!r.th.held && r.log.cancel === 1, 'disabling drops a hold silently');
}
{
  // the foul line
  const lineV = project(camDuo, 0, 0, geo.handZ).v;
  const r = rig(camDuo, zoneDuo);
  r.th.down(startU, startV, 1000);
  r.th.move(startU, lineV + 6, 1600);
  check(r.log.foul.length === 0 && r.th.held, 'just short of the line is fine');
  // a slow carry: a pixel every frame (about 60 px/s), so the samples say "barely moving"
  for (let i = 1; i <= 14 && r.th.held; i++) r.th.move(startU, lineV + 6 - i, 1600 + i * 16);
  check(r.log.foul.length === 1 && !r.th.held && r.log.shot.length === 0, 'carried slowly over the line: onFoul, the hold ends, no shot');
  {
    // a flick still on the glass as it crosses the line is a throw let go at the line, not a foul
    const q = rig(camDuo, zoneDuo);
    const pts = [];
    for (let i = 0; i < 26; i++) pts.push([startU, startV - i * 40, 1000 + i * 8]); // 5000 px/s (long enough to cross the line, which is nearer the seam than it was)
    q.th.down(...pts[0]);
    for (let i = 1; i < pts.length && q.th.held; i++) q.th.move(...pts[i]);
    check(q.log.foul.length === 0 && q.log.shot.length === 1 && !q.th.held, 'a fast flick across the line is a throw, not a foul');
    check(q.log.shot[0].y <= geo.holdMaxY, 'it leaves from inside the hold zone');
  }
  check(r.log.foul[0].y > -0.2 && r.log.foul[0].y <= geo.holdMaxY && Math.abs(r.log.foul[0].x) < geo.holdMaxX + 1e-9, 'the foul is reported at the line');
  check(!r.th.up(1030) && r.log.shot.length === 0 && r.log.lift.length === 0, 'lifting after a foul does nothing');
  const off = rig(camDuo, zoneDuo, { foulOn: 0 });
  const pts = [];
  for (let i = 0; i < 20; i++) pts.push([startU, startV - i * 80, 1000 + i * 8]);
  off.th.down(...pts[0]);
  for (let i = 1; i < pts.length; i++) off.th.move(...pts[i]);
  check(off.log.foul.length === 0 && off.log.shot.length === 1 && !off.th.held, 'foulOn 0: crossing the line releases the bag as a throw');
  check(off.log.shot[0].y <= geo.holdMaxY, 'the released bag leaves from inside the hold zone');
}
{
  // one iPad
  const duoBig = makeCamera({ W: 820, H: 1180, G: 0 }, tune, 'duo'); // an iPad of the same size as the solo screen
  const pxs = tune.powerSpeed * 1180;
  const both = (cam, zone) => {
    const r = rig(cam, zone);
    stroke(r.th, flickPts(cam, cam.cx, cam.L - 120, 0, -1, pxs));
    return r.log.shot[0];
  };
  const two = both(duoBig, handZone(duoBig));
  const one = both(camSolo, zoneSolo);
  check(near(hdist(two), tune.powerRange, 1e-6), 'two iPads: powerSpeed screen heights per second is powerRange');
  check(near(hdist(one) / hdist(two), tune.soloFlick, 1e-6), 'one iPad: the same px/s throws soloFlick as far as a screen of the same size would in two');
  const slowPx = 1.2 * 1180;
  const rs = rig(camSolo, zoneSolo);
  stroke(rs.th, flickPts(camSolo, camSolo.cx, camSolo.L - 120, 0, -1, slowPx));
  const rd = rig(duoBig, handZone(duoBig));
  stroke(rd.th, flickPts(duoBig, duoBig.cx, duoBig.L - 120, 0, -1, slowPx));
  check(near(hdist(rs.log.shot[0]) / hdist(rd.log.shot[0]), tune.soloFlick, 1e-6), 'the same ratio holds at another speed');
  const k = rig(camSolo, zoneSolo, { soloFlick: 1 });
  stroke(k.th, flickPts(camSolo, camSolo.cx, camSolo.L - 120, 0, -1, pxs));
  check(near(hdist(k.log.shot[0]), tune.powerRange, 1e-6), 'soloFlick 1: one iPad throws as far as two');
  // a flick just above the minimum is a throw on both, just below a lift
  const rmin = rig(camSolo, zoneSolo);
  stroke(rmin.th, flickPts(camSolo, camSolo.cx, camSolo.L - 120, 0, -1, tune.minShotSpeed * 1180 * 1.1));
  const rlow = rig(camSolo, zoneSolo);
  stroke(rlow.th, flickPts(camSolo, camSolo.cx, camSolo.L - 120, 0, -1, tune.minShotSpeed * 1180 * 0.9));
  check(rmin.log.shot.length === 1 && rlow.log.shot.length === 0 && rlow.log.lift.length === 1, 'minShotSpeed is in screen heights per second on one iPad too');
  // the solo thrower takes its mode from the camera, the option is the fallback
  const r = createThrow({ cam: camSolo, geo, zone: zoneSolo, tuning: tune, solo: false, onShot: () => {} });
  check(r.enabled === true && r.held === false, 'createThrow starts idle and enabled');
  const sw = rig(camDuo, zoneDuo);
  sw.th.setCamera(camSolo, geo, zoneSolo, tune);
  stroke(sw.th, flickPts(camSolo, camSolo.cx, camSolo.L - 120, 0, -1, pxs));
  check(near(hdist(sw.log.shot[0]), tune.powerRange * tune.soloFlick, 1e-6), 'setCamera switches a thrower to one iPad');
  const sw2 = rig(camSolo, zoneSolo);
  sw2.th.setCamera(camDuo, geo, zoneDuo, { ...tune, powerRange: 2 });
  stroke(sw2.th, flickPts(camDuo, camDuo.cx, camDuo.L - 260, 0, -1, tune.powerSpeed * camDuo.L / 2));
  check(near(hdist(sw2.log.shot[0]), 2, 1e-6), 'setCamera takes the new tuning too');
}

// ---- tall screens: a phone uses the height (CONTRACT 38.2) ------------------------------
{
  const REF = 820 / 1180;
  // the reference shape and anything wider: the same world and the same camera as before
  const w0 = soloWorld(1180);
  const w1 = soloWorld(1180, 820);
  const w2 = soloWorld(1180, 1600); // wider than the reference: still the reference picture
  check(w0.W === w1.W && w0.W === w2.W && w0.H === w1.H && w1.G === 0, 'soloWorld: 820 x 1180 and wider give the reference picture');
  check(tallness(REF, tune) === 0 && tallness(0.9, tune) === 0 && tallness(0.9) === 0, 'tallness: 0 at 820 : 1180 and wider (no jump at the reference)');
  check(tallness(tune.soloTallAspect, tune) === 1 && tallness(0.3, tune) === 1, 'tallness: 1 at a phone and narrower');
  let mono = true;
  let prevT = -1;
  for (let a = REF; a >= 0.4; a -= 0.005) {
    const k = tallness(a, tune);
    if (k < prevT - 1e-12) mono = false;
    prevT = k;
  }
  check(mono, 'tallness: grows steadily as the screen gets taller');
  const base = makeCamera(soloWorld(1180), tune, 'solo');
  const edit = { ...tune, soloTallPitchDeg: 20, soloTallDist: 4, soloTallFoulFrac: 0.9, soloTallFrontFrac: 0.3 };
  const base2 = makeCamera(soloWorld(1180), edit, 'solo');
  check(base.tall === 0 && base.F === base2.F && base.ey === base2.ey && base.ez === base2.ez && base.pitch === base2.pitch, 'the reference solo camera does not depend on the tall numbers at all');
  check(near(project(base, 0, 0, 0).v, 0.8 * 1180, 1e-6) && near(project(base, 0, 0.55, 0.1).v, 0.5 * 1180, 1e-6), 'the reference solo camera still pins the foul line at 0.8 and the board at 0.5');
  // two iPads: not touched by any of it
  const d1 = makeCamera(cfgDuo, tune, 'duo');
  const d2 = makeCamera(cfgDuo, edit, 'duo');
  check(d1.tall === 0 && d1.F === d2.F && d1.ey === d2.ey && d1.ez === d2.ez, 'the two-iPad camera ignores the tall numbers');
  const dn = makeCamera({ W: 390, H: 422, G: 0 }, edit, 'duo'); // a narrow screen's duo picture
  const dn2 = makeCamera({ W: 390, H: 422, G: 0 }, tune, 'duo');
  check(dn.F === dn2.F && dn.tall === 0, 'a narrow two-iPad picture is still the two-iPad camera');
  // aspect interpolation: the board's width as a fraction of the picture's grows smoothly
  const frac = (a) => {
    const c = makeCamera(soloWorld(1000, 1000 * a), tune, 'solo');
    const l = project(c, -0.305, 0.55, 0.1);
    const r = project(c, 0.305, 0.55, 0.1);
    return (r.u - l.u) / c.W;
  };
  const f0 = frac(REF);
  let smooth = true;
  let prevF = f0;
  for (let a = REF - 0.01; a >= 0.4; a -= 0.01) {
    const f = frac(a);
    if (f < prevF - 1e-9 || f - prevF > 0.04) smooth = false;
    prevF = f;
  }
  check(smooth && near(frac(REF - 1e-4), f0, 5e-3), 'camera by aspect: no jump at the reference shape, and no jumps after');
  // the phones
  const dist12 = [];
  for (const [w, h] of [[375, 812], [390, 844], [430, 932], [375, 667], [360, 800], [412, 915]]) {
    const cfg = soloWorld(h, w);
    check(near(cfg.W, w, 1e-9) && near(2 * cfg.H, h, 1e-9), `phone ${w}x${h}: the picture is the screen's own shape`);
    const cam = makeCamera(cfg, tune, 'solo');
    const top = unproject(cam, cam.cx, 0, 0);
    const corner = unproject(cam, 0, 0, 0);
    check(top.ok && top.y <= 12, `phone ${w}x${h}: the top edge sees ground ${top.y.toFixed(1)} m past the line (at most 12)`);
    dist12.push(top.y);
    const line = project(cam, 0, 0, 0).v;
    const front = project(cam, 0, 0.55, 0.1).v;
    const hole = project(cam, geo.holeX, geo.holeY, geo.holeZ);
    check(line > 0.7 * h && line < 0.9 * h, `phone ${w}x${h}: the foul line is low, ${(line / h).toFixed(2)} of the height`);
    check(hole.v > 0.08 * h && hole.u > 0.25 * w && hole.u < 0.75 * w && front < 0.65 * h, `phone ${w}x${h}: the hole is on the screen, high, and not hidden`);
    check(line - front > 0.22 * h, `phone ${w}x${h}: a long run of grass between the line and the board`);
    const wB = project(cam, 0.305, 0.55, 0.1).u - project(cam, -0.305, 0.55, 0.1).u;
    check(wB > 0.5 * w && wB < 0.8 * w, `phone ${w}x${h}: the board is ${((100 * wB) / w).toFixed(0)}% of the width (readable, and room at the sides)`);
    const zone = handZone(cam);
    const rv = project(cam, 0, zone.rackY, 0).v;
    check(rv > line + 0.03 * h && rv < h - 0.02 * h, `phone ${w}x${h}: the bags' row is under the line and on the screen`);
    const edge = unproject(cam, cam.cx, cam.L, geo.handZ);
    check(edge.ok && zone.holdMinY >= edge.y - 1e-9, `phone ${w}x${h}: a held bag may be carried to the bottom edge, not off it`);
    check(corner.ok && Math.abs(corner.x) < 3, `phone ${w}x${h}: widest half-width at the top edge ${Math.abs(corner.x).toFixed(2)} m`);
  }
  check(dist12.every((d) => d > 2), 'a phone sees a good run of the yard (more than 2 m)');
  // every camera keeps its top edge on ground within 12 m
  for (const [name, cam] of [['reference solo', base], ['duo thrower', d1], ['duo far', makeCamera(cfgDuo, tune, 'duo')]]) {
    const top = unproject(cam, cam.cx, 0, 0);
    check(top.ok && top.y <= 12, `${name}: the top edge is ground at most 12 m past the line (${top.y.toFixed(1)})`);
  }
  // the flick on a phone
  const phoneCam = makeCamera(soloWorld(812, 375), tune, 'solo');
  const phoneZone = handZone(phoneCam);
  const flickAt = (cam, zone, tu, u, v, dist, ms) => {
    let shot = null;
    let foul = false;
    const th = createThrow({ cam, geo, zone, tuning: tu, solo: true, onShot: (x) => (shot = x), onFoul: () => (foul = true) });
    th.down(u, v, 1000);
    th.move(u, v, 1150);
    for (let t = 8; t <= ms && th.held; t += 8) th.move(u, v - dist * Math.pow(t / ms, 1.7), 1150 + t);
    if (th.held) th.up(1150 + ms + 4);
    return { shot, foul };
  };
  let comfy = true;
  let any = true;
  for (const d of [200, 260, 330, 400]) {
    for (const ms of [100, 130, 160]) {
      const r = flickAt(phoneCam, phoneZone, tune, 187, 760, d, ms);
      if (r.foul || !r.shot) any = false;
      else {
        const range = hdist(r.shot);
        if (range < 0.7 || range > 1.75) comfy = false;
      }
    }
  }
  check(any, 'phone: thumb flicks of 200 to 400 px in 100 to 160 ms are all throws (none a foul or a set-down)');
  check(comfy, 'phone: and every one lands on the board (a range of 0.7 to 1.75 m), none an air ball or over the top');
  const firm = flickAt(phoneCam, phoneZone, tune, 187, 760, 330, 100);
  check(firm.shot && hdist(firm.shot) > 1.15 && hdist(firm.shot) < 1.75, `phone: a firm flick reaches the hole band (range ${firm.shot ? hdist(firm.shot).toFixed(2) : "none"} m, the hole takes 1.15 to 1.7)`);
  const slowish = flickAt(phoneCam, phoneZone, tune, 187, 760, 150, 160);
  check(slowish.shot && hdist(slowish.shot) < hdist(firm.shot), 'phone: a gentler flick goes shorter than a firm one');
  // the reference iPad's flick is the old one, whatever the tall flick numbers are
  const refA = flickAt(base, handZone(base), tune, 410, 1130, 300, 130);
  const refB = flickAt(base, handZone(base), { ...tune, soloTallSpeed: 3, soloTallCurve: 0.3 }, 410, 1130, 300, 130);
  check(refA.shot && refB.shot && hdist(refA.shot) === hdist(refB.shot), 'the reference iPad flick does not depend on the tall flick numbers');
  // the computer throws in world units: its launch does not know about screens
  const bt = launch({ x: 0, y: -0.2, range: 1.45, aim: 0, spin: 0, roll: 0.5 }, geo, { ...tune, soloTallSpeed: 3, soloTallCurve: 0.3 });
  check(near(hdist(bt), 1.45, 1e-9), 'launch (the computer) ignores the tall flick numbers');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
