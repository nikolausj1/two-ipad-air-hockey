// Pop-A-Shot: how the ball really flies, and how hard it is to score, through the finger.
// Run: node tools/recroom-hoops-shots-test.mjs                 (checks, exit 1 on a failure)
//      node tools/recroom-hoops-shots-test.mjs --root <dir>    (measure another copy of the game: <dir>/public/recroom/games/hoops)
//      node tools/recroom-hoops-shots-test.mjs --with '{"rimBounce":0.6}'   (other tuning on top)
// See docs/rec-room/CONTRACT-hoops.md section 43.
//
// A flick is a finger speed (screen heights per second) and a finger angle (degrees off straight up the
// screen). throw.js turns it into a shot exactly as it does for a finger (the same power curve, the same
// aim gain); the sim flies it. Every shot is sorted: in clean, in off the rim, in off the board, a miss
// off the rim, a miss off the board, an air ball or a ball short on the ramp.

import { pathToFileURL, fileURLToPath } from 'node:url';

const args = process.argv;
const rootAt = args.indexOf('--root');
const ROOT = rootAt > 0 ? args[rootAt + 1] : fileURLToPath(new URL('..', import.meta.url));
const withAt = args.indexOf('--with');
const WITH = withAt > 0 ? JSON.parse(args[withAt + 1]) : {};
const base = pathToFileURL(`${ROOT.replace(/\/$/, '')}/public/recroom/games/hoops/`).href;
const T = await import(base + 'tuning.js');
const S = await import(base + 'sim.js');
const TH = await import(base + 'throw.js');
const tune = T.sanitizeTuning({ ...T.TUNING, ...WITH });
const geo = T.machineGeometry();
const CHECKS = rootAt < 0;

let checks = 0;
let failures = 0;
function check(cond, msg) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}

/** The shot a flick makes (throw.js release, without the finger's samples). */
function flick(x, y, speedK, angDeg) {
  const sp = speedK * tune.powerSpeed;
  const power = Math.min(1.9, Math.max(0.4, Math.pow(sp / tune.powerSpeed, tune.powerCurve)));
  const a = (angDeg * Math.PI) / 180;
  const aim = Math.max(-0.6, Math.min(0.6, tune.aimGain * Math.tan(a)));
  return TH.launch({ x, y, power, aim }, geo, tune);
}

function readySim() {
  const sim = S.createSim(tune);
  sim.openGate();
  for (let i = 0; i < 480; i++) sim.step();
  return sim;
}

/** Fly one shot; what happened to it. */
function fly(sim, shot) {
  const id = sim.grabbable()[0];
  sim.grab(id);
  sim.shoot(id, shot);
  const out = { result: null, swish: false, bank: false, rim: 0, board: 0, first: null, apexZ: 0, atRimS: 0 };
  const b = sim.balls.find((q) => q.id === id);
  let prevZ = b.z;
  for (let n = 0; n < 5 * 120; n++) {
    const evs = sim.step();
    if (b.z > out.apexZ) out.apexZ = b.z;
    if (!out.atRimS && prevZ >= geo.rimZ && b.z < geo.rimZ && b.vz < 0) out.atRimS = n / 120;
    prevZ = b.z;
    for (const e of evs) {
      if (e.id !== id) continue;
      if (!out.first && (e.type === 'rim' || e.type === 'board' || (e.type === 'bounce' && e.on !== 'ball'))) out.first = e.type === 'bounce' ? e.on : e.type;
      if (e.type === 'rim') out.rim++;
      if (e.type === 'board') out.board++;
      if ((e.type === 'score' || e.type === 'miss') && !out.result) {
        out.result = e.type;
        out.swish = !!e.swish;
        out.bank = !!e.bank;
      }
    }
    if (out.result) break;
  }
  return out;
}

function kind(r) {
  if (r.result === 'score') return r.swish ? 'clean' : r.bank ? 'inBoard' : 'inRim';
  if (r.rim > 0 || r.first === 'rim') return 'outRim';
  if (r.board > 0 || r.first === 'board') return 'outBoard';
  return 'outAir';
}

const HANDS = [[0, 0.12], [0.15, 0.16], [-0.2, 0.1]];
const SPEEDS = [];
for (let k = 0.7; k <= 1.3001; k += 0.05) SPEEDS.push(Math.round(k * 100) / 100);
const ANGS = [-12, -9, -6, -3, 0, 3, 6, 9, 12];

const base0 = readySim();
const S0 = base0.getState();
const sim = S.createSim(tune);
const count = { clean: 0, inRim: 0, inBoard: 0, outRim: 0, outBoard: 0, outAir: 0 };
const bySpeed = SPEEDS.map(() => ({ n: 0, made: 0 }));
const byAng = ANGS.map(() => ({ n: 0, made: 0 }));
let n = 0;
for (const [x, y] of HANDS) {
  SPEEDS.forEach((k, i) => {
    ANGS.forEach((a, j) => {
      sim.setState(S0);
      const r = fly(sim, flick(x, y, k, a));
      const c = kind(r);
      count[c]++;
      n++;
      bySpeed[i].n++;
      byAng[j].n++;
      if (r.result === 'score') {
        bySpeed[i].made++;
        byAng[j].made++;
      }
    });
  });
}
const pct = (v) => `${((100 * v) / n).toFixed(0)}%`;
console.log(`\nshots through the finger (${ROOT}), ${n} flicks: finger speed ${SPEEDS[0]}..${SPEEDS[SPEEDS.length - 1]} of the perfect flick, angle ${ANGS[0]}..${ANGS[ANGS.length - 1]} deg, from ${HANDS.length} places in the tray`);
console.log(`  gravity ${tune.gravity}, loft ${tune.loftDeg}, power curve ${tune.powerCurve}, aim gain ${tune.aimGain}, rim ${tune.rimBounce}, board ${tune.boardBounce}`);
console.log(`  in clean ${pct(count.clean)}, in off the rim ${pct(count.inRim)}, in off the board ${pct(count.inBoard)}; missed off the rim ${pct(count.outRim)}, off the board ${pct(count.outBoard)}, air ball or short ${pct(count.outAir)}; made ${pct(count.clean + count.inRim + count.inBoard)}`);
console.log('  made by finger speed: ' + SPEEDS.map((k, i) => `${k}:${Math.round((100 * bySpeed[i].made) / bySpeed[i].n)}%`).join(' '));
console.log('  made by finger angle: ' + ANGS.map((a, j) => `${a}:${Math.round((100 * byAng[j].made) / byAng[j].n)}%`).join(' '));

// The perfect shot from the middle of the tray: its angle, its time in the air, its height.
sim.setState(S0);
const shot = flick(0, 0.12, 1, 0);
const sp = Math.hypot(shot.vx, shot.vy, shot.vz);
const launchDeg = (Math.atan2(shot.vz, Math.hypot(shot.vx, shot.vy)) * 180) / Math.PI;
const pr = fly(sim, shot);
console.log(`  the perfect shot: ${sp.toFixed(2)} m/s at ${launchDeg.toFixed(1)} deg, ${pr.atRimS.toFixed(2)} s to the rim, top of the arc ${(pr.apexZ - geo.handZ).toFixed(2)} m over the hand, ${pr.result}${pr.swish ? ' (swish)' : ''}`);

if (CHECKS) {
  const made = (count.clean + count.inRim + count.inBoard) / n;
  check(tune.gravity > 9.7 && tune.gravity < 9.9, `real gravity (${tune.gravity} m/s^2)`);
  check(launchDeg >= 50 && launchDeg <= 60, `a real shot leaves at 50 to 60 degrees (${launchDeg.toFixed(1)})`);
  check(pr.atRimS > 0.4 && pr.atRimS < 0.95, `and is in the air well under a second (${pr.atRimS.toFixed(2)} s to the rim)`);
  check(pr.result === 'score' && pr.swish, 'the perfect flick swishes');
  check(made > 0.18 && made < 0.38, `about as hard as before: this spread of flicks goes in 18 to 38% of the time (${(made * 100).toFixed(0)}%; the squeezed machine of 2026-12-16 made 23%)`);
  check(count.inRim > 0 && count.inBoard > 0, 'some go in off the rim and some off the board');
  check(count.outRim > 0 && count.outAir > 0, 'misses come off the rim, and some fall short or fly over');
  const mid = bySpeed[SPEEDS.indexOf(1)].made / bySpeed[SPEEDS.indexOf(1)].n;
  check(mid > 0.6, `a flick at the right speed goes in most of the time whatever the small aim (${(mid * 100).toFixed(0)}%)`);
  check(bySpeed[0].made === 0 && bySpeed[bySpeed.length - 1].made / bySpeed[bySpeed.length - 1].n < 0.2, 'far too soft never scores, far too hard hardly ever');
  console.log(`\n${checks - failures} of ${checks} checks passed${failures ? `, ${failures} FAILED` : ''}`);
  process.exit(failures ? 1 : 0);
}
