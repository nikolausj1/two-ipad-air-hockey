// Headless test for skee3d's rules and its flick (games/skee3d/rules.js, throw.js), the flick run through the real sim.
// Run: node tools/recroom-skee3d-rules-test.mjs   (prints "N/N checks passed" last, exit 1 on a failure)
// See docs/rec-room/CONTRACT-skee3d.md sections 0 and 5.
import { TUNING, geometry } from '../public/recroom/games/skee3d/tuning.js';
import * as C from '../public/recroom/games/skee3d/camera.js';
import { createSim, DT } from '../public/recroom/games/skee3d/sim.js';
import { createThrow, THROW, bendSpin } from '../public/recroom/games/skee3d/throw.js';
import { createGame, readBest, saveBest, forgetMemBest, BEST_KEY, MIN_TICKETS } from '../public/recroom/games/skee3d/rules.js';

let checks = 0;
let failures = 0;
function check(cond, msg) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL ' + msg);
  } else console.log('ok   ' + msg);
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a, b, e = 1e-9) => Math.abs(a - b) <= e;

// ================================================================================================
// rules
// ================================================================================================
const play9 = (values) => {
  const g = createGame();
  const out = [];
  for (const v of values) {
    g.onRoll();
    out.push(g.onDrop(v));
  }
  return { g, out };
};

{
  const g = createGame();
  check(g.balls === 9 && g.left === 9 && g.score === 0 && g.run === 0 && g.bestRun === 0 && g.hot === false && g.over === false && g.canRoll === true, 'a new game: nine balls, 0 points, no run, not hot, not over');
  check(g.onRoll() === true && g.left === 8 && g.played === 1, 'onRoll() takes a ball: 8 left');
  g.onBack();
  check(g.left === 9 && g.played === 0, 'onBack(): a ball that came back is not played, 9 left again');
  g.onBack();
  check(g.left === 9, 'onBack() with nothing played changes nothing');
  for (let i = 0; i < 9; i++) g.onRoll();
  check(g.left === 0 && g.canRoll === false && g.onRoll() === false && g.left === 0, 'after nine rolls there is no tenth: onRoll() is false');
  check(g.over === false, 'the game is not over until the ninth ball has dropped');
  for (let i = 0; i < 9; i++) g.onDrop(10);
  check(g.over === true && g.score === 90, 'over when every ball has dropped');
}

{
  const { g, out } = play9([50, 40, 40, 10, 100, 100, 100, 100, 20]);
  check(eq(out[0], { value: 50, score: 50, run: 1, hot: false, bonus: 0 }), 'onDrop(50): { value, score, run: 1, hot: false, bonus: 0 }');
  check(out[1].run === 2 && out[1].hot === false && out[1].bonus === 0, 'a second ball of 40 or better: run 2, not yet hot');
  check(out[2].run === 3 && out[2].hot === true && out[2].bonus === 3 && out[2].score === 130, 'the third: run 3, hot, 3 bonus tickets');
  check(out[3].run === 0 && out[3].hot === false && out[3].bonus === 0, 'a 10 ends the run: 0, not hot, no bonus');
  check(out[4].run === 1 && out[5].run === 2 && out[6].run === 3 && out[6].bonus === 3 && out[7].run === 4 && out[7].bonus === 2, 'a new run counts from one again; its third pays 3 and its fourth 2');
  check(out[8].run === 0 && g.run === 0 && g.hot === false, 'a 20 after a run ends it');
  check(g.bestRun === 4 && g.hotRuns === 2 && g.hotTickets === 3 + 3 + 2, `bestRun 4, two hot runs, 8 hot tickets (${g.bestRun}, ${g.hotRuns}, ${g.hotTickets})`);
  const p = g.payout();
  const pts = 50 + 40 + 40 + 10 + 400 + 20;
  check(pts === 560 && g.score === 560, 'the score is the plain sum of the rings (560)');
  check(p.total === 18 + 8 && p.lines.length === 2 && p.lines[0].text === '18 for 560 points' && p.lines[0].n === 18 && p.lines[1].text === '8 for hot hands' && p.lines[1].n === 8, `payout: ${p.lines.map((l) => l.text).join(' + ')} = ${p.total}`);
}
{
  const { g } = play9([40, 40, 30, 40, 40, 40, 40, 40, 10]);
  check(g.bestRun === 5 && g.hotRuns === 1 && g.hotTickets === 3 + 2 + 2, 'a 30 breaks a run of two; the next five make one run of five: 3 + 2 + 2 tickets');
  const p = g.payout();
  check(p.lines[1].text === '7 for a hot hand', `one hot run reads "${p.lines[1].text}"`);
}
{
  const { g } = play9([100, 100, 100, 100, 100, 100, 100, 100, 100]);
  const p = g.payout();
  check(g.score === 900 && g.bestRun === 9 && g.hotTickets === 3 + 6 * 2, 'nine 100s: 900 points, a run of nine, 3 + 12 = 15 hot tickets');
  check(p.total === 30 + 15 && p.lines[0].text === '30 for 900 points' && p.lines[1].text === '15 for a hot hand', `payout ${p.total}: ${p.lines.map((l) => l.text).join(' + ')}`);
}
{
  const { g } = play9([50, 50, 50, 50, 40, 40, 40, 40, 40]);
  const p = g.payout();
  check(g.score === 400 && p.lines[0].text === '13 for 400 points' && p.lines[0].n === 13, `400 points is "13 for 400 points" (one ticket for every 30)`);
  check(p.total === 13 + 15 && p.lines[1].text === '15 for a hot hand', `and nine balls of 40 or better pay ${p.lines[1].n} for the hot hand: ${p.total} in all`);
}
{
  const { g } = play9([10, 10, 20, 10, 20, 10, 10, 10, 10]);
  const p = g.payout();
  check(g.score === 110 && p.total === 3 && p.lines.length === 1 && p.lines[0].text === '3 for 110 points' && g.hotTickets === 0, 'a low game: 110 points, 3 tickets, no hot hand line');
  const q = play9([0, 0, 0, 0, 0, 0, 0, 0, 0]).g.payout();
  check(q.total === MIN_TICKETS && q.lines.length === 1 && q.lines[0].text === `${MIN_TICKETS} for playing`, `a game that earns nothing still pays ${MIN_TICKETS}: "${q.lines[0].text}" (as tickets/payout.js)`);
  const q1 = play9([10, 0, 10, 0, 10, 0, 10, 0, 0]).g.payout();
  check(q1.total === MIN_TICKETS && q1.lines.map((l) => l.text).join('|') === '1 for 40 points|1 for playing', `40 points is a ticket and the game tops it up to ${MIN_TICKETS}: ${q1.lines.map((l) => l.text).join(' + ')}`);
  const odd = createGame();
  odd.onRoll();
  const r1 = odd.onDrop(NaN);
  check(r1.value === 0 && r1.run === 0 && r1.score === 0, 'a NaN ring value counts as 0');
}
{
  const { g } = play9([40, 40, 40, 10]);
  const st = JSON.parse(JSON.stringify(g.getState()));
  const h = createGame();
  h.setState(st);
  check(h.score === g.score && h.left === g.left && h.run === g.run && h.bestRun === g.bestRun && h.hotTickets === g.hotTickets && eq(h.getState(), g.getState()), 'getState() and setState() carry the whole game (a JSON round trip)');
  h.onRoll();
  h.onDrop(50);
  check(h.run === 1, 'and the restored game plays on');
  g.reset();
  check(g.score === 0 && g.left === 9 && g.run === 0 && g.bestRun === 0 && g.hotTickets === 0, 'reset() starts again');
}
{
  const mem = {};
  const fake = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => void (mem[k] = String(v)) };
  forgetMemBest();
  check(BEST_KEY === 'recRoom.skee3d.best', 'the best lives at recRoom.skee3d.best');
  check(readBest(fake) === 0, 'no best saved: 0');
  check(saveBest(240, fake) === true && mem[BEST_KEY] === '240' && readBest(fake) === 240, 'saveBest(240): a new best, saved');
  check(saveBest(200, fake) === false && readBest(fake) === 240, 'a lower score is not saved');
  check(saveBest(240, fake) === false, 'an equal score is not a new best');
  check(saveBest(310, fake) === true && readBest(fake) === 310, 'a higher one is');
  mem[BEST_KEY] = 'junk';
  forgetMemBest();
  check(readBest(fake) === 0, 'a junk value reads as 0');
  mem[BEST_KEY] = '99999';
  check(readBest(fake) === 1000, 'and a silly one is held to 1000, the most nine balls can score (Cosmic: the sun pays double)');
  const broken = {
    getItem() {
      throw new Error('no storage');
    },
    setItem() {
      throw new Error('no storage');
    },
  };
  forgetMemBest();
  check(readBest(broken) === 0 && saveBest(120, broken) === true && readBest(broken) === 120, 'storage that throws is survived: the best lasts for the page view');
  forgetMemBest();
  check(readBest(null) === 0 && saveBest(70, null) === true && readBest(null) === 70, 'storage that is missing (null) the same');
  forgetMemBest();
  check(readBest() === 0 && saveBest(50) === true && readBest() === 50, 'called with no storage argument under node (no localStorage at all): works from memory');
  forgetMemBest();
}

// ================================================================================================
// the flick
// ================================================================================================
const geo = geometry();
const r = geo.ballR;
const SIZES = [
  { name: 'phone 390x844', w: 390, h: 844 },
  { name: 'iPad 820x1180', w: 820, h: 1180 },
  { name: 'iPad wide 1180x820', w: 1180, h: 820 },
];
const VIEWS = ['stand', 'top', 'ball'];

const rig = (size, view) => {
  const world = C.soloWorld(size.h, size.w);
  const cam = C.viewCamera(view === 'ball' ? 'stand' : view, world, geo); // the ball view throws from the stand camera
  const th = createThrow({ world, geo, tuning: TUNING });
  th.setView(view, cam, world);
  const hand = C.project(cam, geo.hand[0], geo.hand[1], geo.hand[2], {});
  return { world, cam, th, hand: { x: hand.u, y: hand.v } };
};

/** A straight flick from the hand: `pxPerS` up the screen for `ms`, events every 8 ms. Returns the launch (or null; th.reason). */
const flick = (R, pxPerS, { ms = 120, dx = 0, startX = R.hand.x, startY = R.hand.y, turn = 0 } = {}) => {
  const { th } = R;
  if (!th.down(startX, startY, 0)) return null;
  let x = startX;
  let y = startY;
  const n = Math.round(ms / 8);
  const step = (pxPerS * 8) / 1000;
  for (let i = 1; i <= n; i++) {
    const ang = turn * (i / n);
    x += Math.sin(ang) * step + dx * 8 / 1000 * pxPerS * 0;
    y -= Math.cos(ang) * step;
    th.move(x, y, 8 * i);
  }
  return th.up(x, y, ms);
};

const simulate = (launch) => {
  const sim = createSim({ seed: 3 });
  if (!launch) return null;
  sim.roll(launch);
  let k = 0;
  while (sim.live && k++ < 3000) sim.step(DT);
  return sim.result;
};
const word = (res) => (!res ? '-' : res.t === 'back' ? 'back' : String(res.value));

{
  console.log('the flick: finger speed (x the comfortable flick) -> launch speed -> where the real sim puts it');
  const mults = [0.3, 0.5, 0.7, 0.85, 1, 1.15, 1.3, 1.6];
  const comfyMap = {};
  let allForty = true;
  let allSame = true;
  let monotone = true;
  let pickups = true;
  for (const size of SIZES) {
    for (const view of VIEWS) {
      const R = rig(size, view);
      let row = `${size.name.padEnd(20)} ${view.padEnd(5)} comfy ${R.th.comfy.toFixed(0).padStart(5)} px/s |`;
      let prevSpeed = 0;
      const rings = [];
      for (const m of mults) {
        const l = flick(R, R.th.comfy * m);
        if (!l) pickups = false;
        const sp = l ? Math.hypot(l.vel[0], l.vel[1]) : 0;
        const res = simulate(l);
        rings.push(word(res));
        row += ` ${m.toFixed(2)}x ${sp.toFixed(2)}m/s=${word(res)}`;
        if (sp < prevSpeed - 1e-9) monotone = false;
        prevSpeed = sp;
        if (m === 1) {
          comfyMap[size.name + view] = sp;
          if (word(res) !== '40') allForty = false;
          if (!near(sp, THROW.speed40, 1e-6)) allSame = false;
        }
      }
      console.log(row);
    }
  }
  check(pickups, 'a finger at the hand ball picks it up in every size and view');
  check(allSame, `the comfortable flick leaves at ${THROW.speed40} m/s on every screen size and in every view (stand, top, ball)`);
  check(allForty, "and played through the real sim it drops in the 40 on all nine (3 sizes x 3 views)");
  check(monotone, 'a harder flick is always a faster launch');

  // the literal flicks the contract names
  const phone = rig(SIZES[0], 'stand');
  const lp = flick(phone, (250 / 120) * 1000);
  const ipad = rig(SIZES[1], 'stand');
  const li = flick(ipad, (380 / 120) * 1000);
  const sp = (l) => Math.hypot(l.vel[0], l.vel[1]);
  check(near(sp(lp), THROW.speed40, 0.05) && near(sp(li), THROW.speed40, 0.05), `250 px in 120 ms on the phone (${sp(lp).toFixed(2)} m/s) and 380 px in 120 ms on the iPad (${sp(li).toFixed(2)} m/s) both find the 40`);
  check(word(simulate(lp)) === '40' && word(simulate(li)) === '40', 'and both drop in the 40');
  const ipadTop = rig(SIZES[1], 'top');
  const hardL = flick(ipadTop, ipadTop.th.comfy * 6, { ms: 56 });
  check(near(sp(hardL), TUNING.maxSpeed, 1e-9), `a violent flick is held to the top speed (${sp(hardL).toFixed(2)} m/s)`);
  // the 10, 20, 30 are a gentler flick each: the bands in finger terms
  const wide = (m) => word(simulate(flick(rig(SIZES[1], 'stand'), rig(SIZES[1], 'stand').th.comfy * m)));
  const seq = [0.5, 0.65, 0.8, 1, 1.2].map(wide);
  console.log('0.5x, 0.65x, 0.8x, 1x, 1.2x of the comfortable flick on the iPad (stand): ' + seq.join(', '));
  check(eq(seq, ['10', '20', '30', '40', '50']), 'gentler flicks find the 10, 20 and 30, a harder one the 50: ' + seq.join(' '));
  const band = (lo, hi, want) => {
    let n = 0;
    let tot = 0;
    for (let m = lo; m <= hi + 1e-9; m += 0.01) {
      tot++;
      if (wide(m) === want) n++;
    }
    return n / tot;
  };
  const f40 = band(0.9, 1.1, '40');
  console.log(`of finger speeds from 0.90x to 1.10x the comfortable flick, ${(f40 * 100).toFixed(0)}% find the 40`);
  check(f40 > 0.5, 'the 40 needs touch but is not a knife edge: over half of the flicks within 10% of comfortable find it');
}

{
  // the dead zone and the bend
  const R = rig(SIZES[1], 'top');
  const spinOf = (turn, ms = 160) => {
    const l = flick(R, R.th.comfy, { ms, turn });
    return l ? l.spin[2] : null;
  };
  const straight = flick(R, R.th.comfy);
  check(straight.spin[0] === 0 && straight.spin[1] === 0 && straight.spin[2] === 0, 'a straight flick has exactly zero spin');
  check(spinOf(0.05) === 0 && spinOf(-0.05) === 0 && spinOf(0.15) === 0, 'a path turning only 3 to 9 degrees is in the dead zone: spin exactly 0');
  const right = spinOf(0.7);
  const left = spinOf(-0.7);
  check(right < -1 && left > 1 && near(right, -left, 1e-6), `a path curving right gives clockwise spin (${right.toFixed(1)}), curving left the mirror (${left.toFixed(1)})`);
  const mid = spinOf(0.35);
  check(Math.abs(mid) > 0 && Math.abs(mid) < Math.abs(right) + 1e-9, `a gentler bend gives less spin (${mid.toFixed(1)})`);
  // a hard bend, straight from the samples: a quarter circle of 200 px, 16 points over 128 ms
  const arc = (sign) => Array.from({ length: 17 }, (_, i) => {
    const a = (sign * (Math.PI / 2) * i) / 16;
    return { t: 8 * i, sx: 400 + 127 * (1 - Math.cos(a)) * sign, sy: 900 - 127 * Math.sin(Math.abs(a)) };
  });
  check(near(bendSpin(arc(1), 128, 1180), -THROW.maxSpin, 1e-9) && near(bendSpin(arc(-1), 128, 1180), THROW.maxSpin, 1e-9), `and a hard bend is capped at +-${THROW.maxSpin} rad/s (a quarter circle: ${bendSpin(arc(1), 128, 1180).toFixed(1)})`);
  check(bendSpin(arc(1).map((s) => ({ ...s, sx: 400 + (s.sx - 400) * 0.1, sy: 900 - (900 - s.sy) * 0.1 })), 128, 1180) === 0, 'a bend drawn small (a twitch under a tenth of the screen) gives no spin');
  check(bendSpin([], 0) === 0, 'bendSpin of no samples is 0');
  // through the sim: the bent flick curves the ball the way it bent, a straight one stays on the line
  const xAt = (l) => {
    const sim = createSim({ seed: 2 });
    sim.roll(l);
    let k = 0;
    while (sim.live && sim.ball.p[1] < 2.2 && k++ < 3000) sim.step(DT);
    return sim.ball.p[0];
  };
  const sR = flick(R, R.th.comfy, { ms: 160, turn: 0.7 });
  const sL = flick(R, R.th.comfy, { ms: 160, turn: -0.7 });
  const sS = flick(R, R.th.comfy, { ms: 160, turn: 0 });
  check(xAt(sR) - xAt(sS) > 0.05 && xAt(sL) - xAt(sS) < -0.05, `through the sim: a flick bent right curves right (${(xAt(sR) - xAt(sS)).toFixed(2)} m), bent left curves left (${(xAt(sL) - xAt(sS)).toFixed(2)} m)`);
  // the same in the stand view
  const R2 = rig(SIZES[0], 'stand');
  const st0 = flick(R2, R2.th.comfy, { ms: 160, turn: 0 });
  const st1 = flick(R2, R2.th.comfy, { ms: 160, turn: 0.7 });
  const st2 = flick(R2, R2.th.comfy, { ms: 160, turn: -0.7 });
  check(st0.spin[2] === 0 && st1.spin[2] < -1 && st2.spin[2] > 1, 'in the stand view on a phone: straight is 0, bent right is clockwise, bent left anticlockwise');
}

{
  // aim: where the finger starts and which way it goes
  const R = rig(SIZES[1], 'top');
  const l0 = flick(R, R.th.comfy);
  check(near(l0.vel[0], 0, 0.01) && l0.vel[1] > 3 && l0.pos[0] === 0 && near(l0.pos[1], geo.foulY - r, 1e-6) && l0.pos[2] === r, `a straight flick from the hand goes straight up the lane from x 0, the ball released at the line (y ${l0.pos[1].toFixed(2)})`);
  const hx = R.hand.x;
  const lr = flick(R, R.th.comfy, { startX: hx + 200 });
  const ll = flick(R, R.th.comfy, { startX: hx - 200 });
  check(lr === null && ll === null, 'a finger 200 px from the ball does not pick it up (a touch that misses is not a throw)');
  // sideways drag then flick
  const th = R.th;
  th.down(hx, R.hand.y, 0);
  th.move(hx + 18, R.hand.y - 6, 16);
  const heldNow = th.held;
  check(th.holding && heldNow && heldNow[0] > 0 && heldNow[2] === r, 'while held the ball follows the finger on the lane: right of centre when the finger is');
  th.move(hx + 600, R.hand.y, 32);
  check(th.held[0] === geo.lane.halfW - r, `and is held between the rails: x stops at ${(geo.lane.halfW - r).toFixed(2)}`);
  th.move(hx - 600, R.hand.y, 48);
  check(th.held[0] === -(geo.lane.halfW - r), 'on both sides');
  th.move(hx, R.hand.y - 900, 64);
  check(near(th.held[1], geo.foulY - r, 1e-9) && th.overLine === true, 'dragged up the lane the ball stops at the foul line (wholly behind it) and the finger is over it');
  th.move(hx, R.hand.y + 900, 80);
  check(th.held[1] === r && th.overLine === false, 'dragged back it stops at the near end');
  th.cancel();
  check(!th.holding && th.held === null, 'cancel() lets go');
  // an angled flick
  const la = flick(R, R.th.comfy, { turn: 0.0 });
  const aimed = (() => {
    th.down(hx, R.hand.y, 0);
    for (let i = 1; i <= 15; i++) th.move(hx + 3 * 8 * 0.3 * i, R.hand.y - 8 * 0.3 * 2.5 * i * 2, 8 * i);
    return th.up(hx + 3 * 8 * 0.3 * 15, R.hand.y - 8 * 0.3 * 2.5 * 15 * 2, 120);
  })();
  check(aimed && aimed.vel[0] > 0.3 && aimed.vel[0] < aimed.vel[1], `a flick leaning right goes right (vx ${aimed.vel[0].toFixed(2)}, vy ${aimed.vel[1].toFixed(2)})`);
}

{
  // the foul and the put-down
  const R = rig(SIZES[1], 'stand');
  const th = R.th;
  const hx = R.hand.x;
  const hy = R.hand.y;
  const farY = C.project(R.cam, 0, geo.foulY + 0.3, 0, {}).v;
  // a slow carry over the line, then lift
  th.down(hx, hy, 0);
  let t = 0;
  const n = 60;
  for (let i = 1; i <= n; i++) {
    t = i * 20;
    th.move(hx, hy + (farY - hy) * (i / n), t);
  }
  check(th.overLine === true && th.held[1] <= geo.foulY - r + 1e-9, 'carried slowly up the lane the finger is over the line and the ball is held at it');
  const f = th.up(hx, farY, t + 30);
  check(f === null && th.reason === 'foul', `lifted there at a walking pace: no throw, reason '${th.reason}'`);
  check(!th.holding && th.held === null, 'and the ball is let go (back to the hand)');
  // a put-down behind the line
  th.down(hx, hy, 0);
  th.move(hx, hy - 20, 100);
  th.move(hx, hy - 24, 200);
  const slow = th.up(hx, hy - 24, 300);
  check(slow === null && th.reason === 'slow', `a slow lift behind the line is a put-down: reason '${th.reason}'`);
  // a finger that rests before the lift
  th.down(hx, hy, 0);
  for (let i = 1; i <= 10; i++) th.move(hx, hy - 8 * i, 8 * i);
  const rest = th.up(hx, hy - 80, 80 + 200);
  check(rest === null && th.reason === 'slow', 'a flick that stops dead before the lift (the finger rested 200 ms) is not a throw');
  // a fast flick that ends beyond the line is a throw, released at the line
  const fast = flick(R, R.th.comfy * 1.3);
  check(fast !== null && th.reason === null && near(fast.pos[1], geo.foulY - r, 1e-9), 'a fast flick that runs past the line is a throw, the ball released at the line: no foul');
  // a down flick and a sideways flick
  th.down(hx, hy, 0);
  for (let i = 1; i <= 15; i++) th.move(hx, hy + 8 * 2.5 * i * 1.0, 8 * i);
  const back = th.up(hx, hy + 8 * 2.5 * 15, 120);
  check(back === null && (th.reason === 'direction' || th.reason === 'slow'), `a flick toward the player is no throw ('${th.reason}')`);
  th.down(hx, hy, 0);
  for (let i = 1; i <= 15; i++) th.move(hx + 8 * 2.5 * i * 1.4, hy - 8 * 2.5 * 0.1 * i, 8 * i);
  const side = th.up(hx + 8 * 2.5 * 15 * 1.4, hy - 8 * 2.5 * 0.1 * 15, 120);
  check(side === null && th.reason === 'direction', `a flick across the lane is no throw ('${th.reason}')`);
  // disabled and cancel
  th.enabled = false;
  check(th.down(hx, hy, 0) === false, 'a disabled throw takes no touch');
  th.enabled = true;
  th.down(hx, hy, 0);
  th.setView('top', C.viewCamera('top', R.world, geo), R.world);
  check(!th.holding, 'changing the view lets go of the ball');
  check(th.up(hx, hy, 10) === null, 'up() with nothing held is null');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
