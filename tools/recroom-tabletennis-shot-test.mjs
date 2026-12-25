// Headless test for Ping Pong's stroke: what a player can count on, over a grid of strokes.
// Run: node tools/recroom-tabletennis-shot-test.mjs   (exit 1 on a failure)
import { COURT } from '../public/recroom/games/tabletennis/court.js';
import { TUNING as T } from '../public/recroom/games/tabletennis/tuning.js';
import { DT, advance, bounce, onTable, strike, reach, work } from '../public/recroom/games/tabletennis/shot.js';
import { createMatch, step, applyRemote } from '../public/recroom/games/tabletennis/sim.js';

let checks = 0;
let failed = 0;
function check(ok, msg) {
  checks++;
  if (ok) return;
  failed++;
  console.log("FAIL " + msg);
}

const R = COURT.BALL_R;
const at = (x, y, z, vy = 4) => ({ x, y, z, vx: 0, vy, vz: 0, wx: 0, wy: 0, wz: 0, live: true });
/** Fly the host's stroke: where it lands first (and next), the gap over the net, the time to 1.6 m past it. */
function fly(b0, hops = 0) {
  const b = { ...b0 };
  const r = { net: null, own: [], x: 0, y: 0, t: 0, ok: false, arrive: null, xa: 0 };
  for (let i = 1; i < 900; i++) {
    const { z, y } = b;
    advance(b);
    if (y > 0 && b.y <= 0) r.net = b.z - COURT.NET_H - R;
    if (z >= R && b.z < R) {
      const on = onTable(b.x, b.y);
      if (r.ok) break;
      if (r.own.length < hops && on && b.y > 0) r.own.push(b.y);
      else {
        Object.assign(r, { x: b.x, y: b.y, t: i * DT, ok: on && b.y < 0 && r.net > 0 && r.own.length === hops });
        if (!r.ok) break;
      }
      bounce(b, R, T.bounce);
    }
    if (r.ok && r.arrive === null && b.y < -1.6) {
      r.arrive = i * DT;
      r.xa = b.x;
    }
    if (b.z < -0.7) break;
  }
  return r;
}
const hit = (b, across, pace, off) => strike(b, 'host', { vx: across, vy: -pace }, off);
const speed = (b) => Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);

// ---- every relaxed stroke goes in -----------------------------------------------
{
  let n = 0;
  let bad = 0;
  let first = '';
  const took = [];
  let dear = 0; // the most flight steps one stroke cost
  for (const x of [-1.1, -0.75, -0.4, 0, 0.4, 0.75, 1.1])
    for (const y of [0.26, 0.5, 0.9, 1.3, 1.4, 1.6, 1.9, 2.15])
      for (const z of [-0.4, -0.2, 0.025, 0.08, 0.2, 0.35, 0.55]) {
        if (z < R && y <= COURT.L / 2 && Math.abs(x) <= COURT.W / 2) continue;
        for (const pace of [-1, 0, 0.3, 0.8, 1.4, 2, 2.5])
          for (const turn of [-0.6, -0.25, 0, 0.25, 0.6])
            for (const ox of [-0.6, 0, 0.6]) {
              for (const vy of [2, 7]) {
                n++;
                const t0 = performance.now();
                work.steps = 0;
                const b = hit(at(x, y, z, vy), turn * Math.abs(pace), pace, { x: ox * reach(), y: 0.03 });
                took.push(performance.now() - t0);
                dear = Math.max(dear, work.steps);
                const r = fly(b);
                if (!r.ok) {
                  bad++;
                  if (!first) first = JSON.stringify({ x, y, z, pace, turn, ox, vy, r });
                }
              }
            }
      }
  check(n > 20000 && bad === 0, `a relaxed stroke (up to 2.5 m/s, up to 31 degrees off straight) always lands: ${bad} of ${n} did not ${first}`);
  const slow = took.sort((a, b) => a - b)[Math.floor(took.length * 0.999)];
check(dear < 130000, `a stroke is solved in a bounded number of flight steps (at most ${dear})`);
  console.log(`info solving a stroke: at most ${dear} flight steps; median ${took[took.length >> 1].toFixed(2)} ms, 999 of 1000 within ${slow.toFixed(2)} ms`);
  let side = 0;
  for (const x of [-0.5, 0, 0.5]) for (const vx of [-4, -2, 2, 4]) for (const f of [-0.5, 0, 0.5]) if (!fly(hit(at(x, 1.6, 0.2), vx, f)).ok) side++;
  check(side === 0, `a paddle still running sideways after the ball returns it too (${side} did not)`);
}

// ---- noise in a resting finger ----------------------------------------------------
{
  const calm = fly(hit(at(0.2, 1.6, 0.25), 0, 0));
  let most = 0;
  for (const vx of [-0.12, 0, 0.12]) for (const f of [-0.12, 0, 0.12]) {
    const r = fly(hit(at(0.2, 1.6, 0.25), vx, f));
    most = Math.max(most, Math.abs(r.x - calm.x), Math.abs(r.y - calm.y));
  }
  check(calm.ok && most < 0.12, `a resting finger's shake moves the block less than 12 cm (${(most * 100).toFixed(1)})`);
}

// ---- direction and pace -------------------------------------------------------------
{
  let up = true;
  let prev = null;
  for (let vx = -1.6; vx <= 1.61; vx += 0.2) {
    const r = fly(hit(at(0, 1.6, 0.25), vx, 1.6));
    if (prev !== null && r.x <= prev) up = false;
    prev = r.x;
  }
  check(up, 'the farther the stroke turns, the farther over it lands');
  check(fly(hit(at(0, 1.6, 0.25), 0.8, 1.6)).x > 0.3 && fly(hit(at(0, 1.6, 0.25), -0.8, 1.6)).x < -0.3, 'a stroke 27 degrees off straight goes well to that side');
  const rows = [0, 1, 2, 3, 4].map((p) => ({ b: hit(at(0, 1.6, 0.25), 0, p), p })).map(({ b, p }) => ({ p, v: speed(b), wx: b.wx, ...fly(b) }));
  const grows = (f) => rows.every((r, i) => !i || f(r) > f(rows[i - 1]));
  check(rows.every((r) => r.ok) && grows((r) => r.v), 'more pace: faster');
  check(grows((r) => -r.y), 'more pace: deeper');
  check(grows((r) => -r.net), 'more pace: flatter over the net');
  check(grows((r) => r.wx), 'more pace: more topspin');
  const longAt = (z) => {
    for (let p = 2; p < 9; p += 0.05) if (!fly(hit(at(0, 1.6, z), 0, p)).ok) return p;
    return 9;
  };
  check(longAt(0.25) > 4 && longAt(0.25) < 5.5, `past ${longAt(0.25).toFixed(2)} m/s a stroke at a normal ball goes long`);
  check(longAt(0.4) > longAt(0.25) && longAt(0.03) < longAt(0.25), 'a high ball may be hit harder, a low one less');
  check([5.6, 6, 7, 9].every((p) => !fly(hit(at(0, 1.6, 0.25), 0, p)).ok), 'and every harder stroke does');
  check(!fly(hit(at(0.3, 1.6, 0.25), 3.6, 3)).ok, 'a hard stroke at 50 degrees goes wide');
  const block = speed(hit(at(0, 1.6, 0.25, 9), 0, 0));
  check(block > rows[0].v && block < rows[2].v, 'a hard ball comes back off a still paddle a little faster');
}

// ---- spin ---------------------------------------------------------------------------
{
  const b = hit(at(0, 1.6, 0.25), 2.2, 1.5);
  const q = { ...b };
  const path = [];
  let kick = 0;
  for (let i = 0; i < 300; i++) {
    const z = q.z;
    advance(q);
    path.push([q.x, q.y]);
    if (z >= R && q.z < R) {
      const vx = q.vx;
      bounce(q, R, T.bounce);
      kick = q.vx - vx;
      break;
    }
  }
  const [ex, ey] = path.at(-1);
  const bow = Math.max(...path.map(([x, y]) => x - (ex * (1.6 - y)) / (1.6 - ey)));
  check(bow > 0.06, `side spin bows the flight by more than 6 cm (${(bow * 100).toFixed(1)})`);
  check(kick < -0.25, `and kicks off the table the way it bends (${kick.toFixed(2)} m/s)`);
  const plain = hit(at(0, 1.6, 0.25), 0, 1.5);
  check(plain.wz === 0 && Math.abs(plain.vx) < 1e-6, 'a straight stroke has no side spin');
}

// ---- where on the blade, and how late --------------------------------------------------
{
  const mid = fly(hit(at(0.3, 1.6, 0.25), 0.9, 2, { x: 0, y: 0.03 }));
  const rim = fly(hit(at(0.3, 1.6, 0.25), 0.9, 2, { x: 0.95 * reach(), y: 0.03 }));
  check(rim.x > mid.x + 0.1, 'the edge pushes the ball out');
  check(speed(hit(at(0, 1.6, 0.25), 0, 2, { x: 0.95 * reach(), y: 0 })) < speed(hit(at(0, 1.6, 0.25), 0, 2, { x: 0, y: 0 })), 'and takes pace off');
  check(fly(hit(at(0.3, 1.6, 0.25), 0, 3.6, { x: 0, y: -0.9 * reach() })).ok === false, 'a hard swing at a ball behind the blade fails');
  check(fly(hit(at(0.3, 1.6, 0.25), 0, 1.5, { x: 0, y: -0.9 * reach() })).ok, 'a calm one does not');
}

// ---- the same from both ends ------------------------------------------------------------
{
  const a = strike(at(0.3, 1.6, 0.2, 4), 'host', { vx: 0.7, vy: -2 }, { x: 0.02, y: 0.03 });
  const b = strike(at(-0.3, -1.6, 0.2, -4), 'guest', { vx: -0.7, vy: 2 }, { x: -0.02, y: 0.03 });
  const near = (u, v) => Math.abs(u + v) < 1e-9;
  check(near(a.vx, b.vx) && near(a.vy, b.vy) && Math.abs(a.vz - b.vz) < 1e-9 && near(a.wx, b.wx) && near(a.wy, b.wy) && Math.abs(a.wz - b.wz) < 1e-9, 'the guest\'s stroke is the host\'s turned round');
}

// ---- the serve --------------------------------------------------------------------------------
{
  let bad = 0;
  let n = 0;
  let first = '';
  let slowest = 0;
  let dear = 0;
  const pop = [];
  const lands = [];
  for (const x of [-0.55, -0.2, 0, 0.2, 0.55])
    for (const y of [1.3, 1.45, 1.6, 1.8, 2.15])
      for (const pace of [0.6, 0.75, 0.9, 1.3, 1.8, 2.5, 3.2, 4])
        for (const turn of [-0.6, -0.25, 0, 0.25, 0.6]) {
          const s = createMatch();
          const side = turn * pace;
          step(s, 0.5, { host: { x, y, vx: 0, vy: 0 } });
          const t0 = performance.now();
          work.steps = 0;
          const e = step(s, 0.15, { host: { x, y, vx: side, vy: -pace } }).find((q) => q.k === 'hit');
          slowest = Math.max(slowest, performance.now() - t0);
          dear = Math.max(dear, work.steps);
          if (turn === 0) pop.push([pace, e.speed]);
          const r = fly(e.ball, 1);
          n++;
          if (!r.ok) {
            bad++;
            if (!first) first = JSON.stringify({ x, y, pace, turn, r });
          }
          if (x === 0 && y === 1.6 && turn === 0) lands.push(-r.y);
          if (x === 0 && y === 1.6 && pace === 1.8) lands[`t${turn}`] = r.x;
        }
  check(bad === 0, `every serve up to 4 m/s bounces once each side of the net: ${bad} of ${n} did not ${first}`);
  check(lands.every((v, i) => !i || v > lands[i - 1] - 0.02) && lands.at(-1) > lands[0] + 0.3, `a harder serve lands deeper (${lands.map((v) => v.toFixed(2))})`);
  check(lands['t-0.6'] < lands['t-0.25'] && lands['t-0.25'] < lands.t0 && lands.t0 < lands['t0.25'] && lands['t0.25'] < lands['t0.6'], 'and the stroke\'s direction aims it');
  console.log(`info solving a serve: at most ${dear} flight steps, slowest ${slowest.toFixed(1)} ms`);
  check(dear < 30000, `a serve is solved in a bounded number of flight steps (at most ${dear})`);
  const range = (p) => pop.filter((q) => q[0] === p).map((q) => q[1]);
  check(Math.min(...range(0.6)) > 4.5 && Math.max(...range(0.6)) < 5.1, `the gentlest push serves at 4.5 to 5.1 m/s (${Math.min(...range(0.6)).toFixed(1)} to ${Math.max(...range(0.6)).toFixed(1)})`);
  check(Math.min(...range(4)) > 7.9 && Math.max(...range(4)) < 9.3, `a hard flick at 8 to 9 (${Math.min(...range(4)).toFixed(1)} to ${Math.max(...range(4)).toFixed(1)})`);
  for (const pace of [0.6, 1, 2, 3, 4, 4.5]) {
    const s = createMatch();
    step(s, 0.5, { host: { x: 0, y: 1.6, vx: 0, vy: 0 } });
    const e = step(s, 0.15, { host: { x: 0, y: 1.6, vx: 0, vy: -pace } }).find((q) => q.k === 'hit');
    const r = fly(e.ball, 1);
    check(r.ok, `a straight serve at ${pace} m/s is good`);
    console.log(`info serve at ${pace} m/s: ball ${e.speed.toFixed(1)} m/s, bounces ${r.own[0].toFixed(2)} m before the net and ${(-r.y).toFixed(2)} m past it, ${(r.net * 100).toFixed(0)} cm over it, ${r.t.toFixed(2)} s to the second bounce`);
  }
  const s = createMatch();
  step(s, 0.5, { host: { x: 0, y: 1.6, vx: 0, vy: 0 } });
  check(!fly(step(s, 0.15, { host: { x: 0, y: 1.6, vx: 0, vy: -6.5 } }).find((q) => q.k === 'hit').ball, 1).ok, 'a serve hit far too hard goes long');
}

// ---- contact in the sim ------------------------------------------------------------------------
{
  // A paddle flicked through the ball in frames of 1/60 s is not tunnelled.
  let met = 0;
  let clean = 0;
  for (const pace of [1, 3, 6]) for (let k = 0; k < 10; k++) {
    const s = createMatch();
    applyRemote(s, { k: 'hit', side: 'host', n: 1, serve: false, ball: { ...at(0, 1.5, 0.25), vy: -5, vz: 1.9 } });
    let y = -2.1;
    let e = null;
    for (let i = 0; i < 90 && !e; i++) {
      const go = i >= 30 + k && y < -1;
      if (go) y += pace / 60;
      e = step(s, 1 / 60, { guest: { x: 0.03, y, vx: 0, vy: go ? pace : 0 } }).find((q) => q.k === 'hit');
      if (e) {
        met++;
        const d = Math.abs(s.paddles.guest.y - e.ball.y);
        if (d < 0.2) clean++;
      }
    }
  }
  check(met === 30 && clean === 30, `a flick meets the ball on the blade (${met} met, ${clean} close, of 30)`);
}

// ---- the designer's table (information, not checks) -------------------------------------------------
for (const [name, p] of [['still', 0], ['soft', 1], ['medium', 2.2], ['hard', 3.8]]) {
  const b = hit(at(0, 1.6, 0.25), 0, p);
  const r = fly(b);
  console.log(`info ${name} (${p} m/s): ball ${speed(b).toFixed(1)} m/s, ${r.t.toFixed(2)} s to the bounce, ${r.arrive?.toFixed(2)} s to the other player, lands ${(-r.y).toFixed(2)} m past the net, ${(r.net * 100).toFixed(0)} cm over it`);
}

console.log(`${checks - failed} of ${checks} checks passed`);
if (failed) process.exit(1);
