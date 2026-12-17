// Headless test for the darts board (board.js) and geometry (tuning.js).
// Run: node tools/recroom-darts-board-test.mjs   (exit 1 on a failure)
import { TUNING, TUNING_META, LOOKS, SETS, THROW_MODES, sanitizeTuning, setSpec, dartsGeometry, REF_W, REF_H } from '../public/recroom/games/darts/tuning.js';
import { NUMBERS, hitAt, wireDist, resolveLanding, targetPoint, parseTarget, missHit, bounceHit } from '../public/recroom/games/darts/board.js';
import * as CYCLE from '../public/recroom/games/darts/cycle.js';

let failures = 0;
let checks = 0;
function check(cond, msg) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

// ---- tuning ------------------------------------------------------------------

check(LOOKS.length === 3 && SETS.length === 3 && THROW_MODES.join() === 'aim,flick', 'three looks, three sets, two throws');
check(JSON.stringify(sanitizeTuning(null)) === JSON.stringify(TUNING), 'sanitizeTuning(null) is the defaults');
check(TUNING.bounceOuts === 0 && sanitizeTuning({}).bounceOuts === 0 && sanitizeTuning({ look: 1, bounce: 0.3 }).bounceOuts === 0 && sanitizeTuning({ bounceOuts: 1 }).bounceOuts === 1 && sanitizeTuning({ bounceOuts: 5 }).bounceOuts === 1, 'bounceOuts is off by default and for a tuning saved before it existed');
check(sanitizeTuning({ look: 7, bounce: -3, nonsense: 1 }).look === 2 && sanitizeTuning({ bounce: -3 }).bounce === 0 && !('nonsense' in sanitizeTuning({ nonsense: 1 })), 'sanitizeTuning clamps and drops unknown keys');
check(TUNING_META.every((m) => m.key in TUNING && m.min <= TUNING[m.key] && TUNING[m.key] <= m.max && m.step > 0 && m.label), 'every slider has a key, a label and a range that holds its default');
check(setSpec(1).sway === 1 && setSpec(1).speed === 1 && setSpec(99).grams === 22, 'the medium set is exactly 1, 1 and is the fallback');
check(setSpec(0).sway > 1 && setSpec(2).sway < 1 && setSpec(0).speed < 1 && setSpec(2).speed > 1, 'light darts sway more and want less; heavy the other way');
check(Object.values(CYCLE).every((v) => Number.isFinite(v) && v > 0), 'every timing is a positive number');

// ---- geometry ----------------------------------------------------------------

const cfg = { W: REF_W, H: REF_H, G: 30 };
const geo = dartsGeometry(cfg, TUNING);
const r = geo.rings;
check(geo.L === 2 * REF_H + 30 && geo.s === 1, 'L = 2H + G and s is 1 at the reference height');
check(r.bull < r.outer && r.outer < r.t0 && r.t0 < r.t1 && r.t1 < r.d0 && r.d0 < r.d1 && r.d1 === geo.Rd && geo.Rd < geo.R, 'rings are in order inside the number ring');
check(geo.by - geo.R >= geo.scorer.h && geo.by + geo.R <= cfg.H, 'the board sits between the scoreboard and the seam');
check(geo.bx - geo.R >= 0 && geo.bx + geo.R <= cfg.W, 'and inside the screen sideways');
check(geo.ocheY > cfg.H + cfg.G && geo.pad.cy - geo.pad.half > geo.ocheY && geo.pad.cy + geo.pad.half < geo.L, 'the oche is on the thrower\'s screen and the mat is behind it');
check(near(geo.aimGain * geo.pad.half, TUNING.aimReach * geo.Rd), 'the mat\'s edge aims aimReach face radii out');
check(geo.nearFoulY === geo.ocheY && geo.holdMinX < geo.holdMaxX && geo.holdMaxY < geo.L && geo.homeY > geo.ocheY, 'flick.js fields are sane');
check(geo.chips.length === 3 && geo.chips.every((c) => c.x - c.r >= 0 && c.y > geo.ocheY && c.y < geo.L), 'three chips on the thrower\'s screen');
check(geo.holder.x < cfg.W && geo.holder.y > geo.ocheY && geo.holder.y + 2 * geo.holder.step < geo.L, 'the holder is on the thrower\'s screen');
{
  // The watcher's strip must not sit on the board.
  const hw = 65;
  const hh = 75;
  let clear = true;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    if (Math.hypot(geo.hudFar.x + sx * hw - geo.bx, geo.hudFar.y + sy * hh - geo.by) < geo.R) clear = false;
  }
  check(clear && geo.hudFar.x + hw <= cfg.W && geo.hudFar.y - hh >= geo.scorer.h, 'the watcher\'s strip is clear of the board, the scoreboard and the edge');
  check(geo.hudNear.y > cfg.H + cfg.G && geo.hudNear.y + 35 < geo.ocheY && geo.hudNear.x - 150 >= 0, 'the thrower\'s strip is between the seam and the oche');
}
{
  const small = dartsGeometry({ W: 410, H: 590, G: 0 }, TUNING);
  check(near(small.Rd * 2, geo.Rd, 1e-6) && near(small.rings.t0 * 2, r.t0, 1e-6) && small.s === 0.5, 'half the world is half the board');
  const wide = dartsGeometry({ W: 1400, H: 900, G: 0 }, TUNING);
  check(wide.by - wide.R >= wide.scorer.h && wide.by + wide.R <= 900, 'a wide short screen still fits the board');
  const fat = dartsGeometry(cfg, sanitizeTuning({ ...TUNING, ringFat: 1, bullFat: 1 }));
  check(near((fat.rings.t1 - fat.rings.t0) * 2, r.t1 - r.t0, 1e-6) && fat.rings.bull < r.bull, 'ringFat and bullFat widen the beds');
}

// ---- beds --------------------------------------------------------------------

check(NUMBERS.length === 20 && NUMBERS.slice().sort((a, b) => a - b).every((n, i) => n === i + 1) && NUMBERS[0] === 20 && NUMBERS[1] === 1 && NUMBERS[19] === 5, 'the numbers are the board\'s, 20 at the top, 1 to its right');
const at = (ring, n) => {
  const p = targetPoint(geo, ring, n);
  return hitAt(geo, p.x, p.y);
};
check(hitAt(geo, geo.bx, geo.by).label === 'BULL' && hitAt(geo, geo.bx, geo.by).score === 50, 'the centre is the bull, 50');
check(at('outer', 25).label === '25' && at('outer', 25).score === 25 && at('outer', 25).mult === 1, 'the 25 ring');
{
  let ok = true;
  for (const n of NUMBERS) {
    const t = at('treble', n);
    const d = at('double', n);
    const s = at('single', n);
    const i = at('inner', n);
    if (t.label !== `T${n}` || t.score !== 3 * n || t.mult !== 3 || t.ring !== 'treble') ok = false;
    if (d.label !== `D${n}` || d.score !== 2 * n || d.mult !== 2 || d.ring !== 'double') ok = false;
    if (s.label !== String(n) || s.score !== n || s.ring !== 'single') ok = false;
    if (i.label !== String(n) || i.ring !== 'single') ok = false;
  }
  check(ok, 'targetPoint lands in its own bed for every treble, double and single');
}
{
  const top = targetPoint(geo, 'treble', 20);
  const right = targetPoint(geo, 'treble', 6);
  const bottom = targetPoint(geo, 'treble', 3);
  const left = targetPoint(geo, 'treble', 11);
  check(near(top.x, geo.bx) && top.y < geo.by, 'the 20 is straight up the board (toward -y)');
  check(right.x > geo.bx && near(right.y, geo.by, 1e-6), 'the 6 is to the right (+x)');
  check(near(bottom.x, geo.bx, 1e-6) && bottom.y > geo.by, 'the 3 is at the bottom');
  check(left.x < geo.bx && near(left.y, geo.by, 1e-6), 'the 11 is to the left');
  const one = targetPoint(geo, 'double', 1);
  check(one.x > geo.bx && one.y < geo.by, 'the 1 is up and to the right of the 20');
}
check(hitAt(geo, geo.bx, geo.by - geo.Rd - 3).ring === 'miss' && hitAt(geo, geo.bx, geo.by - geo.Rd - 3).score === 0, 'the number ring is a miss');
check(hitAt(geo, NaN, 5).ring === 'miss', 'a NaN is a miss, not a throw');
check(missHit().score === 0 && bounceHit().ring === 'bounce' && bounceHit().label === 'OUT' && missHit() !== missHit(), 'miss and bounce hits are fresh objects worth nothing');

// ---- targets -----------------------------------------------------------------

check(JSON.stringify(parseTarget('T20')) === '{"ring":"treble","n":20}' && parseTarget('d16').ring === 'double' && parseTarget('5').ring === 'single' && parseTarget('S5').n === 5, 'parseTarget reads T20, D16, 5, S5');
check(parseTarget('BULL').ring === 'bull' && parseTarget('25').ring === 'outer' && parseTarget('T21') === null && parseTarget('') === null && parseTarget(null) === null, 'and BULL, 25, and refuses nonsense');

// ---- wires and landings --------------------------------------------------------

check(wireDist(geo, geo.bx, geo.by) === r.bull && near(wireDist(geo, geo.bx, geo.by - r.t0), 0), 'wireDist: the bull wire from the centre; zero on the treble wire');
{
  // A point on the spoke between the 20 and the 1, in the fat single.
  const a = Math.PI / 20;
  const rad = (r.t1 + r.d0) / 2;
  const sx = geo.bx + rad * Math.sin(a);
  const sy = geo.by - rad * Math.cos(a);
  check(wireDist(geo, sx, sy) < 1e-6, 'wireDist: zero on a spoke');
  const mid = targetPoint(geo, 'single', 20);
  check(wireDist(geo, mid.x, mid.y) > geo.wireW * 5, 'and far from one in the middle of a bed');
  check(wireDist(geo, geo.bx, geo.by - geo.R) === Infinity, 'the number ring has no wires');

  const never = sanitizeTuning({ ...TUNING, bounce: 0 });
  const always = sanitizeTuning({ ...TUNING, bounceOuts: 1, bounce: 1 });
  const offTuning = sanitizeTuning({ ...TUNING, bounceOuts: 0, bounce: 1 });
  check(!resolveLanding(geo, offTuning, sx, sy, 7).bounce, 'bounceOuts 0: nothing falls out even with bounce 1');
  const out = resolveLanding(geo, always, sx, sy, 7);
  check(out.bounce && out.hit.ring === 'bounce' && out.hit.score === 0 && !out.off, 'bounce 1: a dart on a wire falls out and scores nothing');
  const kept = resolveLanding(geo, never, sx, sy, 7);
  check(!kept.bounce && kept.hit.ring === 'single' && (kept.hit.n === 20 || kept.hit.n === 1) && wireDist(geo, kept.x, kept.y) >= geo.wireW, 'bounce 0: it is pushed off the spoke into one of the two beds');
  const onT = resolveLanding(geo, never, geo.bx + 3, geo.by - r.t0 - 0.2, 1);
  check(!onT.bounce && onT.hit.n === 20 && wireDist(geo, onT.x, onT.y) >= geo.wireW, 'a dart on the treble wire is pushed clear of it');
  const onD = resolveLanding(geo, never, geo.bx + 3, geo.by - r.d1 + 0.3, 1);
  check(onD.hit.label === 'D20', 'a dart just inside the outer wire is pushed into the double');
  const past = resolveLanding(geo, never, geo.bx + 3, geo.by - r.d1 - 0.3, 1);
  check(past.hit.ring === 'miss' && !past.off && !past.bounce, 'a dart just outside it is in the number ring');
  // The same seed gives the same answer; over many seeds the share that fall out is `bounce`.
  const BOUNCY = { ...TUNING, bounceOuts: 1 };
  let outs = 0;
  let same = true;
  for (let seed = 1; seed <= 2000; seed++) {
    const a1 = resolveLanding(geo, BOUNCY, sx, sy, seed);
    const a2 = resolveLanding(geo, BOUNCY, sx, sy, seed);
    if (JSON.stringify(a1) !== JSON.stringify(a2)) same = false;
    if (a1.bounce) outs++;
  }
  check(same, 'resolveLanding is the same for the same seed');
  check(Math.abs(outs / 2000 - TUNING.bounce) < 0.04, `on a wire about ${TUNING.bounce} of darts fall out (got ${(outs / 2000).toFixed(3)})`);
}
{
  const clean = targetPoint(geo, 'treble', 19);
  const res = resolveLanding(geo, TUNING, clean.x, clean.y, 5);
  check(res.x === clean.x && res.y === clean.y && res.hit.label === 'T19' && !res.bounce && !res.off, 'a dart in the middle of a bed stays where it was thrown');
  const wall = resolveLanding(geo, TUNING, 5, 5, 5);
  check(wall.off && wall.hit.ring === 'miss' && wall.x >= geo.wall.x0 && wall.y >= geo.wall.y0, 'a wild dart is clamped into the wall and is off the board');
  const nan = resolveLanding(geo, TUNING, NaN, NaN, 5);
  check(Number.isFinite(nan.x) && Number.isFinite(nan.y), 'a NaN throw still lands somewhere');
}
{
  // How often does a dart thrown anywhere on the face fall out? It should be rare.
  let outs = 0;
  let n = 0;
  let wires = 0;
  let seed = 12345;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  while (n < 40000) {
    const x = geo.bx + (rnd() * 2 - 1) * geo.Rd;
    const y = geo.by + (rnd() * 2 - 1) * geo.Rd;
    if (Math.hypot(x - geo.bx, y - geo.by) > geo.Rd) continue;
    n++;
    if (wireDist(geo, x, y) < geo.wireW) wires++;
    if (resolveLanding(geo, { ...TUNING, bounceOuts: 1 }, x, y, n).bounce) outs++;
  }
  const share = outs / n;
  console.log(`     (a dart anywhere on the face: ${(100 * wires / n).toFixed(1)}% touch a wire, ${(100 * share).toFixed(2)}% fall out)`);
  check(share > 0.003 && share < 0.04, 'bounce-outs are rare but real: between 0.3% and 4% of darts on the face');
}

console.log(`\n${checks - failures}/${checks} passed`);
if (failures) process.exit(1);
