// Headless test for Ping Pong's flight, bounce, net, determinism and the two-device split.
// Run: node tools/recroom-tabletennis-sim-test.mjs   (exit 1 on a failure)
import { COURT } from '../public/recroom/games/tabletennis/court.js';
import { TUNING as T } from '../public/recroom/games/tabletennis/tuning.js';
import { DT, advance, bounce } from '../public/recroom/games/tabletennis/shot.js';
import { createMatch, step, applyRemote } from '../public/recroom/games/tabletennis/sim.js';
import { createBot } from '../public/recroom/games/tabletennis/bot.js';

let checks = 0;
let failed = 0;
function check(ok, msg) {
  checks++;
  if (ok) return;
  failed++;
  console.log("FAIL " + msg);
}

const R = COURT.BALL_R;
const still = (o) => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, live: true, ...o });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- the ball against real numbers ----------------------------------------------
{
  const b = still({ y: -0.7, z: 0.3 + R });
  let top = 0;
  let hit = false;
  for (let i = 0; i < 240; i++) {
    advance(b);
    if (b.z < R) {
      if (hit) break;
      bounce(b, R, T.bounce);
      hit = true;
    }
    if (hit) top = Math.max(top, b.z - R);
  }
  check(top > 0.23 && top < 0.26, `a 30 cm drop rebounds 23 to 26 cm (${(top * 100).toFixed(1)})`);

  const f = still({ z: 60 });
  for (let i = 0; i < 240 * 5; i++) advance(f);
  check(-f.vz > 8 && -f.vz < 10, `a falling ball settles at 8 to 10 m/s (${(-f.vz).toFixed(2)})`);

  const spun = (w) => {
    const q = still({ y: 1.4, z: 0.3, vy: -6, vz: 1, ...w });
    for (let i = 0; i < 72; i++) advance(q);
    return q;
  };
  check(spun({ wx: 150 }).z < spun({}).z - 0.05, 'topspin dips');
  check(spun({ wx: -150 }).z > spun({}).z + 0.05, 'backspin floats');
  check(Math.abs(spun({ wz: -150 }).x) > 0.08, 'side spin curves');

  const off = (w) => {
    const q = still({ z: R, vy: -5, vz: -2.5, ...w });
    bounce(q, R, T.bounce);
    return q;
  };
  check(-off({}).vy < 4.7 && -off({}).vy > 3.5, `a plain ball loses some pace on the bounce (${(-off({}).vy).toFixed(2)} of 5)`);
  check(-off({ wx: 400 }).vy > 5, 'heavy topspin gains pace');
  check(-off({ wx: -200 }).vy < -off({}).vy + 1e-9, 'backspin does not');
  check(off({ wy: -120 }).vx < -0.1 && off({ wy: 120 }).vx > 0.1, 'sideways roll kicks to its side');
}

// ---- the net --------------------------------------------------------------------
{
  const shoot = (z, x = 0) => {
    const s = createMatch();
    applyRemote(s, { k: 'hit', side: 'host', n: 1, serve: false, ball: still({ x, y: 0.3, z, vy: -6, vz: 0.245 }) });
    return { s, ev: step(s, 0.1, {}, { local: [] }) };
  };
  const low = shoot(0.08);
  check(low.ev[0]?.k === 'net' && !low.ev[0].over && low.s.ball.y > 0 && low.s.ball.vy >= 0, 'a low ball is stopped on its own side');
  const tape = shoot(COURT.NET_H + 0.01);
  check(tape.ev[0]?.k === 'net' && tape.ev[0].over && tape.s.ball.y < 0 && tape.s.ball.vy > -3.5, 'a ball on the tape rolls over, slower');
  check(shoot(0.3).ev.length === 0, 'a high ball touches nothing');
  check(shoot(0.08, 1.1).ev.length === 0, 'round the post is free');
}

// ---- determinism ----------------------------------------------------------------
function botRun(seconds, dt = 1 / 60, seed = 4) {
  const s = createMatch();
  const h = createBot({ side: 'host', level: 'hard', seed });
  const g = createBot({ side: 'guest', level: 'hard', seed: seed + 1 });
  const inputs = [];
  const ev = [];
  const mid = [];
  for (let i = 0; i < seconds / dt; i++) {
    if (i % 97 === 50) mid.push([i, JSON.stringify(s)]);
    const input = { host: h.update(s, dt), guest: g.update(s, dt) };
    inputs.push(input);
    ev.push(...step(s, dt, input));
  }
  return { s, inputs, ev, mid };
}
{
  const a = botRun(40);
  const b = createMatch();
  const ev = a.inputs.flatMap((i) => step(b, 1 / 60, i));
  check(same(a.s, b) && same(a.ev, ev), 'the same inputs give the same match, to the last bit');
  check(a.ev.filter((e) => e.k === 'hit').length > 20, 'and a match was really played');
  let ok = 0;
  for (const [i, json] of a.mid) {
    const c = JSON.parse(json);
    for (const input of a.inputs.slice(i)) step(c, 1 / 60, input);
    if (same(c, a.s)) ok++;
  }
  check(ok === a.mid.length, `play goes on the same from a JSON copy (${ok} of ${a.mid.length} moments)`);
}

// ---- the caller's frame time does not matter -------------------------------------
{
  // The host serves with a steady push; the guest sweeps a steady line through the ball.
  const run = (dt, frame = () => dt) => {
    const s = createMatch();
    const out = [];
    let t = 0;
    for (let i = 0; t < 4; i++) {
      const d = frame(i);
      t += d;
      // Each sample is where the hand is at the end of the frame.
      const host = t < 0.8 ? { x: 0, y: 1.6, vx: 0, vy: 0 } : { x: 0, y: Math.max(1.3, 1.6 - 1.5 * (t - 0.8)), vx: 0, vy: -1.5 };
      const guest = { x: -0.4 + 0.2 * Math.min(t, 2.5), y: -1.6, vx: 0.2, vy: 1.4 };
      for (const e of step(s, d, { host, guest })) out.push([e.k, +(e.x ?? e.ball?.x ?? 0).toFixed(2), +(e.y ?? e.ball?.y ?? 0).toFixed(2)].join(' '));
    }
    return out;
  };
  const at60 = run(1 / 60);
  check(at60.filter((e) => e.startsWith('hit')).length >= 2, 'the steady rally has a serve and a return');
  // The hand itself is sampled at other moments, so allow 4 cm.
  const close = (a, b) => a.length === b.length && a.every((e, i) => {
    const [k, x, y] = e.split(' ');
    const [k2, x2, y2] = b[i].split(' ');
    return k === k2 && Math.abs(x - x2) < 0.04 && Math.abs(y - y2) < 0.04;
  });
  check(close(at60, run(1 / 120)), 'the same rally at 120 frames a second');
  check(close(at60, run(1 / 30)), 'the same at 30');
  const s1 = createMatch();
  const s2 = createMatch();
  const ball = still({ x: 0.1, y: 1.5, z: 0.25, vx: -0.2, vy: -5, vz: 1.6 });
  for (const s of [s1, s2]) applyRemote(s, { k: 'hit', side: 'host', n: 1, serve: false, ball });
  for (let i = 0; i < 60; i++) step(s1, 1 / 60, {}, { local: ['guest'] });
  let left = 1;
  for (let i = 0; left > 1e-9; i++) {
    const d = Math.min(left, [0.003, 0.021, 0.0166, 0.05][i % 4]);
    left -= d;
    step(s2, d, {}, { local: ['guest'] });
  }
  check(same(s1.ball, s2.ball) && s1.phase === s2.phase, 'uneven frames fly the very same path');
}

// ---- two devices ----------------------------------------------------------------
/** Two copies of the match, one side each, their messages delayed. `mangle` may repeat or hold them. */
function duo(delay, seed, target, levels, mangle = null) {
  const F = 1 / 60;
  const sides = ['host', 'guest'];
  const dev = sides.map((side, i) => ({
    side,
    s: createMatch({ target }),
    bot: createBot({ side, level: levels[i], seed: seed + i * 31 }),
    calls: [],
    hits: 0,
    wrong: 0,
    twice: 0,
  }));
  const mail = [];
  let now = 0;
  const take = (d, evs, own) => {
    for (const e of evs) {
      if (e.k === 'point') d.calls.push(`${e.n} ${e.to} ${e.why} ${e.score} ${e.server}`);
      if (!own) continue;
      if (e.k === 'point' && d.s.need !== d.side) d.wrong++;
      if (e.k === 'hit' && e.side !== d.side) d.wrong++;
      if (e.k === 'hit') d.hits++;
      if (e.k === 'hit' || e.k === 'point') {
        const m = { to: 1 - sides.indexOf(d.side), sent: now, at: now + delay, e: JSON.parse(JSON.stringify(e)) };
        mail.push(m);
        if (mangle) mangle(m, mail);
      }
    }
  };
  let quiet = 0;
  while (now < 1500 && quiet < 60) {
    now += F;
    for (const d of dev) take(d, step(d.s, F, { [d.side]: d.bot.update(d.s, F) }, { local: [d.side] }), true);
    for (let i = 0; i < mail.length; ) {
      const m = mail[i];
      if (m.at > now + 1e-9) {
        i++;
        continue;
      }
      mail.splice(i, 1);
      const d = dev[m.to];
      const got = applyRemote(d.s, m.e);
      if (!got.length) {
        d.twice++;
        continue;
      }
      take(d, got, false);
      take(d, step(d.s, now - m.sent, {}, { local: [d.side] }), true);
    }
    if (dev.every((d) => d.s.phase === 'over')) quiet++;
  }
  return { dev, now };
}
const tally = (r) => r.dev.map((d) => [d.s.score, d.s.server, d.s.phase, d.s.winner, d.s.n]);
const lv = ['easy', 'medium', 'hard'];
for (const delay of [0, 0.03, 0.12]) {
  let played = 0;
  let hits = 0;
  let equal = 0;
  let wrong = 0;
  let done = 0;
  const N = 9;
  for (let k = 0; k < N; k++) {
    const r = duo(delay, 10 + k * 7, 11, [lv[k % 3], lv[(k + 1 + Math.floor(k / 3)) % 3]]);
    const [a, b] = tally(r);
    if (same(a, b) && same(r.dev[0].calls, r.dev[1].calls)) equal++;
    if (a[2] === 'over') done++;
    wrong += r.dev[0].wrong + r.dev[1].wrong;
    played += a[0][0] + a[0][1];
    hits += r.dev[0].hits + r.dev[1].hits;
  }
  const ms = delay * 1000;
  check(done === N, `${ms} ms: every match ends on both devices (${done} of ${N})`);
  check(equal === N, `${ms} ms: both hold the same points, score, server and phase (${equal} of ${N})`);
  check(wrong === 0, `${ms} ms: no device calls a point or a strike that is not its own (${wrong})`);
  check(played > 100 && hits > 500, `${ms} ms: enough was played (${played} points, ${hits} strikes)`);
}
{
  // Every message twice, the copy much later; so some points come again after the next serve.
  let k = 0;
  const r = duo(0.03, 77, 11, ['medium', 'medium'], (m, mail) => {
    mail.push({ ...m, at: m.at + 0.35 + (k++ % 3) * 0.9 });
  });
  const [a, b] = tally(r);
  check(same(a, b) && a[2] === 'over' && same(r.dev[0].calls, r.dev[1].calls), 'repeated messages change nothing');
  check(r.dev[0].twice + r.dev[1].twice > 40, 'and there were many of them');
}
{
  const s = createMatch();
  const ball = still({ y: 1.4, z: 0.3, vy: -5, vz: 2 });
  const m5 = { k: 'hit', side: 'host', n: 5, serve: false, ball };
  check(applyRemote(s, m5).length === 1 && s.n === 5 && s.need === 'guest', "a remote hit is taken over");
  const before = JSON.stringify(s);
  check(!applyRemote(s, m5).length && !applyRemote(s, { ...m5, n: 4 }).length, 'a repeated or older hit is ignored');
  check(!applyRemote(s, { k: 'point', n: 4, to: 'host', why: 'net', score: [1, 0], server: 'host' }).length && JSON.stringify(s) === before, 'an older point is ignored');
  const p5 = { k: 'point', n: 5, to: 'host', why: 'miss', score: [1, 0], server: 'host' };
  check(applyRemote(s, p5).length === 1 && s.score[0] === 1 && s.phase === 'point', 'the point of this strike counts');
  check(!applyRemote(s, p5).length, 'once');
  step(s, T.pointPause + 0.1);
  check(s.phase === 'serve' && !applyRemote(s, p5).length && s.phase === 'serve', 'and not again after the next serve phase has begun');
  applyRemote(s, { k: 'hit', side: 'guest', n: 9, serve: true, ball, score: [2, 1], server: 'guest' });
  check(same(s.score, [2, 1]) && s.server === 'guest' && s.rally === 1, 'a hit alone brings score and server up to date');
}

console.log(`${checks - failed} of ${checks} checks passed`);
if (failed) process.exit(1);
