// Headless test for shuffleboard's long table (tuning view3d 2) and for views 0 and 1 staying as they were.
// Run: node tools/recroom-shuffle-long-test.mjs   See docs/rec-room/CONTRACT-shuffle3d.md section 7.

import { laneGeometry, TUNING, sanitizeTuning, playTuning, migrateTuning, LONG, VIEWS } from '../public/recroom/tuning.js';
import { createSim, ST } from '../public/recroom/games/shuffleboard/sim.js';
import { makeCamera3d, project, pictureToLane, worldSizes, pictureLength, liftOf } from '../public/recroom/games/shuffleboard/camera3d.js';
import { chooseShot } from '../public/recroom/games/shuffleboard/bot.js';
import { createLane } from '../public/recroom/lane.js';
import { createFlick } from '../public/recroom/flick.js';
import { createTable } from '../public/recroom/table.js';
import { PUCKS_EACH } from '../public/recroom/games/shuffleboard/rules.js';

let fails = 0;
let checks = 0;
function check(name, ok, detail = '') {
  checks++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${ok ? '' : detail !== '' ? '  -> ' + detail : ''}`);
  if (!ok) fails++;
}
const deg = (r) => (r * 180) / Math.PI;
const PX_PER_MM = 132 / 25.4; // as main.js
const long = (extra) => sanitizeTuning({ ...TUNING, ...extra, view3d: 2 });

// ---------------------------------------------------------------------------
// 1. Views 0 and 1 are what they were: values captured from the code before the long table (2026-12-17),
// friction 900 and drag 1.8, compared to the last bit.

const BASE = {"0 820x1180g0":{"geo":{"W":820,"H":1180,"G":0,"L":2360,"r":45.1,"x0":94.3,"x1":725.7,"y0":100.30000000000001,"y1":2324.6,"nearFoulY":1675.6,"farFoulY":1121,"zone3Y":312.70000000000005,"zone2Y":525.1,"homeX":410,"homeY":2234.4,"holdMinX":139.4,"holdMaxX":680.6,"holdMaxY":2279.5},"cams":[[1042.2621567958308,1.137855152277148,1872.1626907477043,1237.149555268214,1180],[1302.8276959947884,1.3543257395360224,1526.0813453738522,1400.27139523098,1180],[1563.3932351937462,1.5707963267948966,1180,1563.3932351937462,1180]],"path":[[[440.982118452087,2213.120766871449,2.4108512311761308],[390,1334.4,4.799926]],[[475.4267134264987,1466.8212090925317,2.792720355060959],[390,1334.4,4.799926]],[[1,0,482.4621999033882,1314.3856687599268,0,0,0,0,2.8707190964898888,0],[2,1,390,1334.4,0,0,0,0,4.799926,0]]],"shot":[410,2234.4,57.964201114175566,-5999.720000082437]},"0 820x1180g83":{"geo":{"W":820,"H":1180,"G":83,"L":2443,"r":45.1,"x0":94.3,"x1":725.7,"y0":100.30000000000001,"y1":2407.6,"nearFoulY":1758.6,"farFoulY":1121,"zone3Y":312.70000000000005,"zone2Y":525.1,"homeX":410,"homeY":2317.4,"holdMinX":139.4,"holdMaxX":680.6,"holdMaxY":2362.5},"cams":[[1004.3189949000756,1.1704617863339644,1871.7183992313953,1203.199242002466,1221.5],[1255.3987436250945,1.3706290565644306,1546.6091996156977,1354.8388671762896,1221.5],[1506.4784923501134,1.5707963267948966,1221.5,1506.4784923501134,1221.5]],"path":[[[440.982118452087,2296.120766871449,2.4108512311761308],[390,1417.4,4.799926]],[[475.4267134264987,1549.8212090925322,2.792720355060959],[390,1417.4,4.799926]],[[1,0,482.4621999033882,1397.3856687599273,0,0,0,0,2.8707190964898888,0],[2,1,390,1417.4,0,0,0,0,4.799926,0]]],"shot":[410,2317.4,57.96420111417557,-5999.720000082437]},"0 390x422g0":{"geo":{"W":390,"H":422,"G":0,"L":844,"r":17.4075,"x0":44.85,"x1":345.15,"y0":35.870000000000005,"y1":831.34,"nearFoulY":599.24,"farFoulY":400.9,"zone3Y":111.83,"zone2Y":187.79,"homeX":195,"homeY":796.5250000000001,"holdMinX":62.2575,"holdMaxX":327.74249999999995,"holdMaxY":813.9325},"cams":[[372.7412120066467,1.1378551522771456,669.5361487250283,442.4382307823634,422],[465.9265150083084,1.354325739536021,545.7680743625142,500.7750243961667,422],[559.1118180099701,1.5707963267948966,422,559.1118180099701,422]],"path":[[[225.98662236696757,775.1481820490361,2.4283020023543753],[175,-103.52570789930546,4.799926]],[[260.49988100259696,27.360911610400734,3.4196350092660315],[175,-104.3227302673392,4.799926]],[[264.78310849805763,-65.44235079124772,3.5426632297302185],[175,-104.34426615274434,4.799926]],[[264.8994147305571,-67.96231916206622,3.546003922894063]],[]],"shot":[170.6295,796.5250000000001,124.96299936337068,-2916.5759569799266]},"0 1024x1366g40":{"geo":{"W":1024,"H":1366,"G":40,"L":2772,"r":56.32,"x0":117.76,"x1":906.24,"y0":116.11000000000001,"y1":2731.02,"nearFoulY":1979.72,"farFoulY":1297.7,"zone3Y":361.99,"zone2Y":607.87,"homeX":512,"homeY":2618.38,"holdMinX":174.08,"holdMaxX":849.92,"holdMaxY":2674.7},"cams":[[1189.255160039071,1.1514071640624246,2167.208024778692,1417.2016955219717,1386],[1486.5689500488388,1.3611017454286607,1776.604012389346,1600.5422177902892,1386],[1783.8827400586065,1.5707963267948966,1386,1783.8827400586065,1386]],"path":[[[542.982118452087,2597.100766871449,2.408682091371511],[492,1718.38,4.799926]],[[577.4267134264983,1850.801209092533,2.71447572573241],[492,1718.38,4.799926]],[[1,0,617.3851831956306,1733.4564350897333,0,0,0,0,2.599656316817363,0],[2,1,467.51946241073614,1700.0670608708133,0,0,0,0,4.674203100101118,0]]],"shot":[512,2618.38,57.964201114175566,-5999.720000082437]},"1 820x1180g0":{"geo":{"W":820,"H":1180,"G":0,"L":2360,"r":45.1,"x0":94.3,"x1":725.7,"y0":100.30000000000001,"y1":2324.6,"nearFoulY":1675.6,"farFoulY":1121,"zone3Y":312.70000000000005,"zone2Y":525.1,"homeX":410,"homeY":2234.4,"holdMinX":139.4,"holdMaxX":680.6,"holdMaxY":2279.5},"cams":[[1042.2621567958308,1.137855152277148,1872.1626907477043,1237.149555268214,1180],[1302.8276959947884,1.3543257395360224,1526.0813453738522,1400.27139523098,1180],[1563.3932351937462,1.5707963267948966,1180,1563.3932351937462,1180]],"path":[[[440.982118452087,2213.120766871449,2.4108512311761308],[390,1334.4,4.799926]],[[475.4267134264987,1466.8212090925317,2.792720355060959],[390,1334.4,4.799926]],[[1,0,482.4621999033882,1314.3856687599268,0,0,0,0,2.8707190964898888,0],[2,1,390,1334.4,0,0,0,0,4.799926,0]]],"shot":[410,2234.4,57.964201114175566,-5999.720000082437]},"1 820x1180g83":{"geo":{"W":820,"H":1180,"G":83,"L":2443,"r":45.1,"x0":94.3,"x1":725.7,"y0":100.30000000000001,"y1":2407.6,"nearFoulY":1758.6,"farFoulY":1121,"zone3Y":312.70000000000005,"zone2Y":525.1,"homeX":410,"homeY":2317.4,"holdMinX":139.4,"holdMaxX":680.6,"holdMaxY":2362.5},"cams":[[1004.3189949000756,1.1704617863339644,1871.7183992313953,1203.199242002466,1221.5],[1255.3987436250945,1.3706290565644306,1546.6091996156977,1354.8388671762896,1221.5],[1506.4784923501134,1.5707963267948966,1221.5,1506.4784923501134,1221.5]],"path":[[[440.982118452087,2296.120766871449,2.4108512311761308],[390,1417.4,4.799926]],[[475.4267134264987,1549.8212090925322,2.792720355060959],[390,1417.4,4.799926]],[[1,0,482.4621999033882,1397.3856687599273,0,0,0,0,2.8707190964898888,0],[2,1,390,1417.4,0,0,0,0,4.799926,0]]],"shot":[410,2317.4,57.96420111417557,-5999.720000082437]},"1 390x422g0":{"geo":{"W":390,"H":422,"G":0,"L":844,"r":17.4075,"x0":44.85,"x1":345.15,"y0":35.870000000000005,"y1":831.34,"nearFoulY":599.24,"farFoulY":400.9,"zone3Y":111.83,"zone2Y":187.79,"homeX":195,"homeY":796.5250000000001,"holdMinX":62.2575,"holdMaxX":327.74249999999995,"holdMaxY":813.9325},"cams":[[372.7412120066467,1.1378551522771456,669.5361487250283,442.4382307823634,422],[465.9265150083084,1.354325739536021,545.7680743625142,500.7750243961667,422],[559.1118180099701,1.5707963267948966,422,559.1118180099701,422]],"path":[[[225.98662236696757,775.1481820490361,2.4283020023543753],[175,-103.52570789930546,4.799926]],[[260.49988100259696,27.360911610400734,3.4196350092660315],[175,-104.3227302673392,4.799926]],[[264.78310849805763,-65.44235079124772,3.5426632297302185],[175,-104.34426615274434,4.799926]],[[264.8994147305571,-67.96231916206622,3.546003922894063]],[]],"shot":[170.6295,796.5250000000001,124.96299936337068,-2916.5759569799266]},"1 1024x1366g40":{"geo":{"W":1024,"H":1366,"G":40,"L":2772,"r":56.32,"x0":117.76,"x1":906.24,"y0":116.11000000000001,"y1":2731.02,"nearFoulY":1979.72,"farFoulY":1297.7,"zone3Y":361.99,"zone2Y":607.87,"homeX":512,"homeY":2618.38,"holdMinX":174.08,"holdMaxX":849.92,"holdMaxY":2674.7},"cams":[[1189.255160039071,1.1514071640624246,2167.208024778692,1417.2016955219717,1386],[1486.5689500488388,1.3611017454286607,1776.604012389346,1600.5422177902892,1386],[1783.8827400586065,1.5707963267948966,1386,1783.8827400586065,1386]],"path":[[[542.982118452087,2597.100766871449,2.408682091371511],[492,1718.38,4.799926]],[[577.4267134264983,1850.801209092533,2.71447572573241],[492,1718.38,4.799926]],[[1,0,617.3851831956306,1733.4564350897333,0,0,0,0,2.599656316817363,0],[2,1,467.51946241073614,1700.0670608708133,0,0,0,0,4.674203100101118,0]]],"shot":[512,2618.38,57.964201114175566,-5999.720000082437]}};
{
  const cfgs = [{ W: 820, H: 1180, G: 0 }, { W: 820, H: 1180, G: 83 }, { W: 390, H: 422, G: 0 }, { W: 1024, H: 1366, G: 40 }];
  const rnd = () => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); };
  for (const v of [0, 1]) for (const cfg of cfgs) {
    const t = sanitizeTuning({ ...TUNING, friction: 900, drag: 1.8, view3d: v });
    const key = `${v} ${cfg.W}x${cfg.H}g${cfg.G}`;
    const b = BASE[key];
    const geo = laneGeometry(cfg, t);
    check(`view ${v} ${key}: geometry unchanged`, JSON.stringify(geo) === JSON.stringify(b.geo));
    const cams = [0, 0.5, 1].map((l) => { const c = makeCamera3d(geo, l); return [c.F, c.pitch, c.ey, c.ez, c.cy]; });
    check(`view ${v} ${key}: camera unchanged at lifts 0, 0.5, 1`, JSON.stringify(cams) === JSON.stringify(b.cams));
    const sim = createSim(cfg, t);
    sim.shoot({ owner: 0, x: geo.homeX + 30, y: geo.homeY, vx: 120, vy: -2600 });
    sim.shoot({ owner: 1, x: geo.homeX - 20, y: geo.homeY - 900, vx: 0, vy: -10 });
    const path = [];
    for (let i = 0; i < 2000 && sim.moving; i++) { sim.step(); if (i % 60 === 0) path.push(sim.getState().pucks.map((p) => [p[2], p[3], p[8]])); }
    path.push(sim.getState().pucks);
    check(`view ${v} ${key}: a shot's path unchanged`, JSON.stringify(path) === JSON.stringify(b.path));
    const shot = chooseShot({ cfg, tuning: t, pucks: [[1, 1, geo.homeX, geo.zone3Y - 50, 0, 0, 0, 0]], seat: 0, match: { scores: [3, 5], left: [3, 3], target: 15 }, level: 'hard', random: rnd() });
    check(`view ${v} ${key}: the computer's shot unchanged`, JSON.stringify([shot.x, shot.y, shot.vx, shot.vy]) === JSON.stringify(b.shot));
  }
  const t1 = sanitizeTuning({ ...TUNING, view3d: 1 });
  check('views 0 and 1 play with the tuning itself', playTuning(t1) === t1 && playTuning(sanitizeTuning(TUNING)).friction === TUNING.friction);
}

// ---------------------------------------------------------------------------
// 2. Tuning: the new defaults, the migration, the names, the range

{
  check('defaults: friction 1000 and drag 1.2', TUNING.friction === 1000 && TUNING.drag === 1.2);
  const old = migrateTuning({ friction: 900, drag: 1.8, view3d: 1, puckRFrac: 0.06 });
  check('a saved tuning on the old defaults takes the new ones and keeps the rest', old.friction === 1000 && old.drag === 1.2 && old.view3d === 2 && old.puckRFrac === 0.06);
  const own = migrateTuning({ friction: 900, drag: 2 });
  check('a saved tuning of the person\'s own is kept', own.friction === 900 && own.drag === 2);
  check('only friction 900 alone is the person\'s own too', migrateTuning({ friction: 900, drag: 1.2 }).friction === 900);
  check('migrateTuning survives null and junk', migrateTuning(null) === null && migrateTuning(5) === 5);
  check('view3d ranges 0 to 2', sanitizeTuning({ view3d: 2 }).view3d === 2 && sanitizeTuning({ view3d: 3 }).view3d === 2);
  check('the views are named Overhead, First person (the long table)', VIEWS.join('|') === 'Overhead|First person');
  check('a stored or received view 1 is the long table (2); 0 and 2 stay', migrateTuning({ view3d: 1 }).view3d === 2 && migrateTuning({ view3d: 0 }).view3d === 0 && migrateTuning({ view3d: 2 }).view3d === 2);
  const p = playTuning(long());
  check('long table play tuning: speeds k / b, friction k / b^2, drag / b',
    Math.abs(p.maxSpeed - (TUNING.maxSpeed * LONG.k) / LONG.b) < 1e-9 && Math.abs(p.friction - (TUNING.friction * LONG.k) / LONG.b ** 2) < 1e-9 && Math.abs(p.drag - TUNING.drag / LONG.b) < 1e-12);
}

// ---------------------------------------------------------------------------
// 3. The long table's geometry and camera, on several screens and gaps

const SCREENS = [{ W: 820, H: 1180 }, { W: 1024, H: 1366 }, { W: 744, H: 1133 }, { W: 834, H: 1194 }, { W: 390, H: 422 }];
const GAPS_MM = [0, 10, 16, 30, 45, 60];
const P = { u: 0, v: 0, d: 0 };
let angles = [];
for (const s of SCREENS) {
  for (const mm of GAPS_MM) {
    const cfg = { W: s.W, H: s.H, G: Math.round(mm * PX_PER_MM) };
    const tag = `${s.W}x${s.H} gap ${mm} mm`;
    const g = laneGeometry(cfg, long());
    const g1 = laneGeometry(cfg, sanitizeTuning({ ...TUNING, view3d: 1 }));
    const H = cfg.H;
    const PL = 2 * H + cfg.G;
    const ok = [];
    // the world
    ok.push(['the board is k times as long, as wide, the same puck', Math.abs((g.y1 - g.y0) - LONG.k * (g1.y1 - g1.y0)) < 1e-6 && g.x0 === g1.x0 && g.x1 === g1.x1 && g.r === g1.r]);
    ok.push(['the end gutters are as deep as before', Math.abs(g.y0 - g1.y0) < 1e-9 && Math.abs(g.L - g.y1 - (g1.L - g1.y1)) < 1e-9]);
    ok.push(['the 3 and 2 zones keep their share of the board', Math.abs((g.zone3Y - g.y0) / (g.y1 - g.y0) - (g1.zone3Y - g1.y0) / (g1.y1 - g1.y0)) < 1e-9 && Math.abs((g.zone2Y - g.y0) / (g.y1 - g.y0) - (g1.zone2Y - g1.y0) / (g1.y1 - g1.y0)) < 1e-9]);
    ok.push(['lines in order: far end, 3, 2, far foul, near foul, home, near end', g.y0 < g.zone3Y && g.zone3Y < g.zone2Y && g.zone2Y + 4 * g.r < g.farFoulY && g.farFoulY < g.nearFoulY && g.nearFoulY < g.homeY && g.homeY < g.y1]);
    ok.push(['the picture is still 2H + G', pictureLength(g) === PL]);
    // the camera and its pins
    const cam = makeCamera3d(g, 0);
    const pv = (y, z = 0) => project(cam, cfg.W / 2, y, z, P).v;
    ok.push(['pin: near end at nearV of the picture', Math.abs(pv(g.y1) - LONG.nearV * PL) < 1e-6]);
    ok.push(['pin: far end at farV of H', Math.abs(pv(g.y0) - LONG.farV * H) < 1e-6]);
    const wn = project(cam, g.x1, g.y1, 0, P).u - project(cam, g.x0, g.y1, 0, P).u;
    const wf = project(cam, g.x1, g.y0, 0, P).u - project(cam, g.x0, g.y0, 0, P).u;
    ok.push(['pin: near end nearWidth of W, taper', Math.abs(wn - LONG.nearWidth * cfg.W) < 1e-6 && Math.abs(wf / wn - LONG.taper) < 1e-9]);
    ok.push(['the camera is not clamped (its map is the one the lines were placed with)', cam.pitch > Math.asin(0.2) + 1e-6 && cam.pitch < Math.asin(0.985) - 1e-6]);
    // the lines where they should land in the picture
    ok.push(['far foul line at foulV of H on the far iPad', Math.abs(pv(g.farFoulY) - LONG.foulV * H) < 1e-6]);
    ok.push(['near foul line LONG.nearFoul * nearFoulFrac of H past the seam', Math.abs(pv(g.nearFoulY) - (H + cfg.G + LONG.nearFoul * TUNING.nearFoulFrac * H)) < 1e-6]);
    const rPx = (g.r * cam.F) / project(cam, cfg.W / 2, g.farFoulY, 0, P).d;
    ok.push(['a puck just past the far foul line is wholly on the far iPad', pv(g.farFoulY) + rPx < H]);
    let clear = true;
    let worst = Infinity;
    for (const y of [g.y0, g.zone3Y, g.zone2Y, g.farFoulY, g.nearFoulY]) {
      const v = pv(y);
      const d = Math.min(Math.abs(v - H), Math.abs(v - (H + cfg.G)));
      worst = Math.min(worst, d);
      if ((v >= H - 24 && v <= H + cfg.G + 24)) clear = false;
    }
    ok.push([`no line in the gap or within 24 px of a seam edge (nearest ${worst.toFixed(0)} px)`, clear]);
    // the eye: behind the near end, above the waiting puck, which is seen from 30 to 42 degrees
    const ph = worldSizes(g).puckH;
    const ang = deg(Math.atan2(cam.ez - ph, cam.ey - g.homeY));
    angles.push(ang);
    ok.push([`the eye is behind the near end and above the puck; the waiting puck is seen from ${ang.toFixed(1)} degrees`, cam.ey > g.y1 && cam.ez > ph * 10 && ang >= 30 && ang <= 42]);
    // nothing that matters is clipped: the board, the waiting puck, the far rail
    const rw = worldSizes(g).railW;
    let inPic = true;
    for (const [x, y, z] of [[g.x0, g.y0, 0], [g.x1, g.y0, 0], [g.x0, g.y1, 0], [g.x1, g.y1, 0], [g.homeX - g.r, g.homeY + g.r, 0], [g.homeX + g.r, g.homeY - g.r, ph], [cfg.W / 2, -rw, worldSizes(g).railH]]) {
      const q = project(cam, x, y, z, P);
      if (!(q.d > 0 && q.u >= 0 && q.u <= cfg.W && q.v >= 0 && q.v <= PL)) inPic = false;
    }
    ok.push(['the board, the waiting puck and the far rail are in the picture', inPic]);
    ok.push(['the waiting puck is on the near iPad, clear of its outer strip (the scoreboard)', pv(g.homeY + g.r) < PL - 0.06 * H && pv(g.homeY - g.r, ph) > H + cfg.G]);
    // round trips at every lift, and the whole table in front of the camera
    let rt = 0;
    let front = true;
    for (const lift of [0, 0.1, 0.25, 0.5, 0.75, 1]) {
      const c = makeCamera3d(g, lift);
      for (const [x, y] of [[0, 0], [cfg.W, 0], [0, g.L], [cfg.W, g.L]]) if (!(project(c, x, y, 0, P).d > 0)) front = false;
      for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) {
        const x = g.x0 + ((g.x1 - g.x0) * i) / 6;
        const y = g.y0 + ((g.y1 - g.y0) * j) / 6;
        for (const z of [0, worldSizes(g).touchZ]) {
          const q = project(c, x, y, z, P);
          const b = pictureToLane(c, q.u, q.v, { x: 0, y: 0, ok: false }, z);
          rt = Math.max(rt, Math.hypot(b.x - x, b.y - y));
        }
      }
    }
    ok.push([`round trips at every lift (worst ${rt.toExponential(1)} px) and the table in front of the camera`, rt < 1e-3 && front]);
    // overhead, the whole long table fits the picture
    const c1 = makeCamera3d(g, 1);
    const a = project(c1, -rw, -rw, worldSizes(g).railH, { u: 0, v: 0, d: 0 });
    const b = project(c1, cfg.W + rw, g.L + rw, worldSizes(g).railH, { u: 0, v: 0, d: 0 });
    ok.push(['lifted overhead (the turn), the whole long table is in the picture', a.v >= 0 && b.v <= PL && a.u >= 0 && b.u <= cfg.W]);
    // screen <-> lane through the picture, exact inverses on each iPad (the held puck stays under the finger)
    let inv = 0;
    for (const mode of ['host', 'guest', 'solo']) {
      const lane = createLane(mode === 'solo' ? { W: cfg.W, H, G: 0 } : cfg);
      const gg = mode === 'solo' ? laneGeometry({ W: cfg.W, H, G: 0 }, long()) : g;
      const cc = makeCamera3d(gg, 0);
      lane.setView(mode, cfg.W, H);
      for (const ang of [0, Math.PI]) {
        lane.setAngle(ang);
        for (const [x, y] of [[gg.homeX, gg.homeY], [gg.x0 + 30, gg.nearFoulY + 50], [gg.x1 - 20, gg.y1 - 60]]) {
          const z = worldSizes(gg).touchZ;
          const q = project(cc, x, y, z, { u: 0, v: 0, d: 0 });
          const s2 = lane.laneToScreen(q.u, q.v, { x: 0, y: 0 });
          const back = lane.screenToLane(s2.x, s2.y, { x: 0, y: 0 });
          const w = pictureToLane(cc, back.x, back.y, { x: 0, y: 0, ok: false }, z);
          inv = Math.max(inv, Math.hypot(w.x - x, w.y - y));
        }
      }
    }
    ok.push([`screen to lane and back on host, guest and one iPad (worst ${inv.toExponential(1)} px)`, inv < 1e-6]);
    const bad = ok.filter((o) => !o[1]);
    if (bad.length) for (const o of bad) check(`${tag}: ${o[0]}`, false);
    else check(`${tag}: ${ok.length} checks (pins, lines, eye, clipping, round trips)`, true);
  }
}
console.log(`INFO  the waiting puck is seen from ${Math.min(...angles).toFixed(1)} to ${Math.max(...angles).toFixed(1)} degrees`);
check('the turn: lift 0 at rest, 1 half way', liftOf(0) === 0 && liftOf(Math.PI) === 0 && liftOf(Math.PI / 2) === 1);

// ---------------------------------------------------------------------------
// 4. A shot is the same shot: the sim

{
  const cfg = { W: 820, H: 1180, G: 83 };
  let worst = 0;
  let tRatio = 0;
  for (const v of [700, 1500, 2500, 3500, 3900]) { // all stop on the board (a falling puck is not scaled)
    const res = [];
    for (const view of [1, 2]) {
      const t = sanitizeTuning({ ...TUNING, view3d: view });
      const sim = createSim(cfg, t);
      const g = sim.geo;
      const s = view === 2 ? LONG.k / LONG.b : 1;
      const p = sim.shoot({ owner: 0, x: g.homeX, y: g.homeY, vx: 0, vy: -v * s });
      let n = 0;
      while (sim.moving && n < 6000) { sim.step(); n++; }
      res.push({ share: (g.homeY - p.y) / (g.y1 - g.y0), n, st: p.st });
    }
    console.log(`INFO  ${v} px/s: share ${res[0].share.toFixed(4)} / ${res[1].share.toFixed(4)}, ${res[0].n} / ${res[1].n} steps, st ${res[0].st} ${res[1].st}`);
    worst = Math.max(worst, Math.abs(res[0].share - res[1].share));
    tRatio = Math.max(tRatio, Math.abs(res[1].n / res[0].n - LONG.b));
  }
  check(`shots at five speeds stop at the same share of the table (worst ${(worst * 100).toFixed(2)} points)`, worst < 0.005);
  check(`and take b times as long (worst ${tRatio.toFixed(3)} off)`, tRatio < 0.03);
}

// ---------------------------------------------------------------------------
// 5. A shot is the same shot: the finger. The same movement on the screen, through the first-person
// camera and through the long table's, sends the puck to about the same share of the table and the same
// place across it.

{
  const cfg = { W: 820, H: 1180, G: 83 };
  const run = (view, path) => {
    const t = sanitizeTuning({ ...TUNING, view3d: view });
    const g = laneGeometry(cfg, t);
    const cam = makeCamera3d(g, 0);
    const lane = createLane(cfg);
    lane.setView('host', cfg.W, cfg.H);
    const z = worldSizes(g).touchZ;
    const toLane = (sx, sy) => { const pic = lane.screenToLane(sx, sy, { x: 0, y: 0 }); return pictureToLane(cam, pic.x, pic.y, { x: 0, y: 0, ok: false }, z); };
    let shot = null;
    const fl = createFlick({ geo: g, tuning: t, onShot: (s) => { shot = s; } });
    // start on the waiting puck
    const home = project(cam, g.homeX, g.homeY, z, { u: 0, v: 0, d: 0 });
    const hs = lane.laneToScreen(home.u, home.v, { x: 0, y: 0 });
    let tm = 1000;
    let p = toLane(hs.x, hs.y);
    fl.down(p.x, p.y, tm);
    for (const [dx, dy] of path) {
      tm += 16;
      p = toLane(hs.x + dx, hs.y + dy);
      fl.move(p.x, p.y, tm);
      if (!fl.held) break;
    }
    if (fl.held) fl.up(tm + 8);
    if (!shot) return null;
    const sim = createSim(cfg, t);
    const pk = sim.shoot({ owner: 0, ...shot });
    let n = 0;
    while (sim.moving && n++ < 6000) sim.step();
    if (process.env.DBG) console.log('   view', view, 'release y share', ((g.y1 - shot.y) / (g.y1 - g.y0)).toFixed(3), 'v', shot.vy.toFixed(0), 'v / (k/b)', (view === 2 ? shot.vy * LONG.b / LONG.k : shot.vy).toFixed(0), 'nearFoul share', ((g.y1 - g.nearFoulY) / (g.y1 - g.y0)).toFixed(3));
    return { share: (shot.y - pk.y) / (g.y1 - g.y0), home: (g.homeY - pk.y) / (g.y1 - g.y0), x: pk.x, off: pk.st === ST.FALLING || !sim.pucks.length };
  };
  let worstS = 0;
  let worstX = 0;
  let n = 0;
  for (const speed of [9, 12, 15, 18]) {
    for (const side of [0, 0.6, -1.2]) {
      // a flick that speeds up toward the release, as a finger does
      const path = [];
      let y = 0;
      let x = 0;
      for (let i = 1; i <= 40; i++) { const k = Math.min(1, i / 8); y -= speed * k; x += side * k; path.push([x, y]); }
      const a = run(1, path);
      const b = run(2, path);
      if (!a || !b || a.off || b.off) continue;
      n++;
      console.log(`INFO  flick ${speed} px a frame, ${side} across: travels ${a.share.toFixed(3)} / ${b.share.toFixed(3)} of the table from the release (${a.home.toFixed(3)} / ${b.home.toFixed(3)} from home), stops at x ${a.x.toFixed(0)} / ${b.x.toFixed(0)}`);
      worstS = Math.max(worstS, Math.abs(a.share - b.share));
      worstX = Math.max(worstX, Math.abs(a.x - b.x));
    }
  }
  console.log(`INFO  the same finger movement, first person against the long table: worst ${(worstS * 100).toFixed(1)} points of the table along, ${worstX.toFixed(0)} px across (${n} flicks)`);
  check('the same finger movement sends the puck about the same share of the table from where it is let go (within 2 points)', n >= 6 && worstS < 0.02, `${n} ${worstS}`);
  check('...and to about the same place across it (within a puck)', worstX < 2 * 45, worstX);
}

// ---------------------------------------------------------------------------
// 6. Changing the view between the long table and the others starts the round again, on both iPads

{
  const CFG = { W: 820, H: 1180, G: 83 };
  const w = { t: 0, q: [], ev: { host: [], guest: [] } };
  const make = (role, tuning) => createTable({
    mode: role, cfg: { ...CFG }, tuning, view: { w: 820, h: 1180 }, now: () => w.t,
    random: () => 0.3, on: (type, data) => w.ev[role].push([type, data]),
    send: (msg) => { w.q.push({ to: role === 'host' ? 'guest' : 'host', msg: JSON.parse(JSON.stringify(msg)), at: w.t + 30 }); return true; },
    rtt: () => 60, peerPresent: () => true,
  });
  const base = sanitizeTuning({ ...TUNING, view3d: 0, spinMs: 300, summaryMs: 1000 });
  w.host = make('host', base);
  w.guest = make('guest', base);
  w.host.onPeer('joined');
  const step = (ms) => {
    const end = w.t + ms;
    while (w.t < end) {
      w.t += 1000 / 60;
      w.q.sort((a, b) => a.at - b.at);
      while (w.q.length && w.q[0].at <= w.t) { const m = w.q.shift(); w[m.to].onMessage(m.msg); }
      w.host.tick(w.t);
      w.guest.tick(w.t);
    }
  };
  step(500);
  const fireFor = (seat, vy) => {
    const tb = seat === 0 ? w.host : w.guest;
    const g = tb.sim.geo;
    return tb.fire({ x: g.homeX, y: g.homeY, vx: 0, vy });
  };
  // two shots, so there are pucks on the table and the round is under way
  for (let i = 0; i < 2; i++) {
    const seat = w.host.turns.turn;
    fireFor(seat, -2900);
    step(6000);
  }
  const before = { scores: [...w.host.match.scores], first: w.host.match.first, round: w.host.match.round, left: [...w.host.match.left], pucks: w.host.sim.pucks.length };
  check('round under way before the change (a shot each, pucks on the table)', before.left[0] + before.left[1] === 2 * PUCKS_EACH - 2 && before.pucks > 0, JSON.stringify(before));
  // a table given the old short first-person view (1) plays the long table (2)
  {
    const t1 = make('host', { ...base, view3d: 1 });
    check('a table built with the old view 1 is the long table', t1.tuning.view3d === 2 && t1.sim.geo.long === true);
  }
  // overhead to the long table: the round starts again, on both
  w.ev.host.length = 0;
  w.ev.guest.length = 0;
  w.host.requestCfg({ ...CFG }, { ...base, view3d: 2 });
  step(1500);
  const h = w.host;
  const gst = w.guest;
  const note = (role) => w.ev[role].some((e) => e[0] === 'notice' && e[1].text === 'The table changed length, so this round starts again.');
  check('to the long table: no pucks on either table', h.sim.pucks.length === 0 && gst.sim.pucks.length === 0);
  check('...every puck back in hand, scores, round and who shoots first kept', h.match.left.join() === `${PUCKS_EACH},${PUCKS_EACH}` && h.match.scores.join() === before.scores.join() && h.match.round === before.round && h.match.first === before.first);
  check('...the first shooter of the round is up, facing the table', h.turns.phase === 'aim' && h.turns.turn === before.first && gst.turns.turn === before.first);
  check('...the guest agrees with the host', JSON.stringify(gst.match.getState()) === JSON.stringify(h.match.getState()) && gst.tuning.view3d === 2 && gst.sim.geo.long === true);
  check('...and both say so in one line', note('host') && note('guest'));
  // a shot on the long table works on both
  const seat = h.turns.turn;
  fireFor(seat, (-2900 * LONG.k) / LONG.b);
  step(8000);
  check('a shot on the long table settles the same on both iPads', JSON.stringify(h.sim.getState().pucks) === JSON.stringify(gst.sim.getState().pucks) && h.sim.pucks.length === 1);
}

console.log(fails ? `${fails} of ${checks} checks FAILED` : `All ${checks} checks passed`);
process.exit(fails ? 1 : 0);
