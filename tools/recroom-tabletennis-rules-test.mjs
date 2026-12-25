// Headless test for Ping Pong's rules: every fault, the serve, whose serve it is, deuce, the end.
// Run: node tools/recroom-tabletennis-rules-test.mjs   (exit 1 on a failure)
import { COURT } from '../public/recroom/games/tabletennis/court.js';
import { TUNING as T } from '../public/recroom/games/tabletennis/tuning.js';
import { createMatch, step, applyRemote, serverAt } from '../public/recroom/games/tabletennis/sim.js';

let checks = 0;
let failed = 0;
function check(ok, msg) {
  checks++;
  if (ok) return;
  failed++;
  console.log("FAIL " + msg);
}

const still = (o) => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, live: true, ...o });
const far = { x: 1.1, y: -2.1, vx: 0, vy: 0 };
/** Launch a ball as the host's strike and play until something is decided. */
function flight(ball, { serve = false, guest = far, local, secs = 4 } = {}) {
  const s = createMatch();
  applyRemote(s, { k: 'hit', side: 'host', n: 1, serve, ball: still(ball) });
  const ev = [];
  for (let i = 0; i < secs * 60 && !ev.some((e) => e.k === 'point' || (e.k === 'hit' && e.side === 'guest')); i++) ev.push(...step(s, 1 / 60, { guest }, { local }));
  return { s, ev, point: ev.find((e) => e.k === 'point'), hit: ev.find((e) => e.k === 'hit') };
}
const good = { y: 1.5, z: 0.25, vy: -5, vz: 1.9 };

// ---- faults ---------------------------------------------------------------------
const cases = [
  ['into the net', { y: 1, z: 0.15, vy: -6, vz: 0.3 }, {}, 'guest', 'net'],
  ['under the table and the net', { y: 1.5, z: -0.44, vy: -9, vz: 0.6 }, {}, 'guest', 'net'],
  ['under the table, outside the net', { x: 1.1, y: 1.5, z: -0.44, vy: -9, vz: 0.6 }, {}, 'guest', 'net'],
  ['up from under the net, onto the table', { x: 0.8, y: 0.3, z: -0.2, vx: -0.6, vy: -4, vz: 2.6 }, {}, 'guest', 'net'],
  ['past the end line', { y: 1.5, z: 0.25, vy: -8, vz: 2.5 }, {}, 'guest', 'long'],
  ['past the side line', { y: 1.5, z: 0.25, vx: 2.4, vy: -5, vz: 1.9 }, {}, 'guest', 'wide'],
  ["the striker's own half", { y: 1.4, z: 0.25, vy: -4, vz: -1 }, {}, 'guest', 'own-half'],
  ['a good ball nobody meets', good, {}, 'host', 'miss'],
  ['a short ball left to bounce twice', { y: 0.4, z: 0.3, vy: -1.6, vz: 1.6 }, {}, 'host', 'double'],
  ['a serve twice on its own half', { y: 1.4, z: 0.25, vy: -1.2, vz: 0 }, { serve: true }, 'guest', 'own-half'],
  ['a serve straight over', good, { serve: true }, 'guest', 'own-half'],
];
for (const [name, ball, o, to, why] of cases) {
  const r = flight(ball, o);
  check(r.point?.to === to && r.point?.why === why, `${name}: ${why}, to the ${to} (got ${r.point?.why}, ${r.point?.to})`);
  check(r.ev.filter((e) => e.k === 'point').length === 1 && r.s.score[0] + r.s.score[1] === 1, `${name}: one point`);
  const f = flight(ball, { ...o, local: ['host'], secs: 5 });
  check(!f.point && f.s.phase === 'rally', `${name}: the striker's device waits for the judge`);
  check(f.ev.some((e) => e.k === 'bounce' || e.k === 'floor' || e.k === 'net'), `${name}: but still shows the flight`);
}

// ---- when a ball may be met -----------------------------------------------------
{
  const r = flight(good, { guest: { x: 0, y: -0.3, vx: 0, vy: 0 } });
  check(!r.hit && r.point?.why === 'miss', 'no volley: a paddle before the bounce does not touch the ball');
  const q = flight(good, { guest: { x: 0, y: -1.6, vx: 0, vy: 0 } });
  check(q.hit?.side === 'guest' && q.hit.n === 2 && q.ev.findIndex((e) => e.k === 'bounce') < q.ev.indexOf(q.hit), 'after one bounce a still paddle returns it');
  check(q.s.need === 'host' && q.s.last === 'guest' && q.s.rally === 2 && q.s.bounces === 0, 'and the host is next');
  const w = flight(good, { guest: { x: 0, y: -1.6, vx: 0, vy: 0 }, local: ['host'] });
  check(!w.hit, 'a side that is not local never strikes');
}

// ---- the serve ------------------------------------------------------------------
{
  const s = createMatch();
  const at = (vy, vx = 0) => ({ host: { x: 0.1, y: 1.6, vx, vy } });
  step(s, 0.5, at(0));
  check(!s.ball.live && Math.abs(s.ball.x - s.paddles.host.x) < 0.2 && s.ball.y < s.paddles.host.y, 'the ball rests beside the paddle');
  check(step(s, 0.5, at(-T.serveMin * 0.8)).length === 0, 'too slow a push does not serve');
  check(step(s, 0.5, at(3)).length === 0, 'nor does a pull back');
  const ev = [];
  for (const v of [-1, -2, -3, -2.5, -1, 0, 0, 0]) ev.push(...step(s, 1 / 60, at(v)));
  const hit = ev.find((e) => e.k === 'hit');
  check(hit?.serve && hit.side === 'host' && hit.n === 1 && s.phase === 'rally' && s.ball.live, 'a forward stroke serves');
  const slow = createMatch();
  step(slow, 0.5, at(0));
  const gentle = [1, 1, 1, 1, 1, 1, 1].flatMap(() => step(slow, 1 / 60, at(-1))).find((e) => e.k === 'hit');
  check(gentle && hit.speed > gentle.speed + 0.3, `the serve is read at the stroke's fastest (${hit.speed.toFixed(1)} against ${gentle?.speed.toFixed(1)} m/s)`);
  while (s.phase === 'rally') ev.push(...step(s, 1 / 60, { guest: far }));
  const halves = ev.filter((e) => e.k === 'bounce').map((e) => e.half);
  check(halves[0] === 'host' && halves[1] === 'guest', 'it bounces on the server\'s half, then the other');
  // What must never serve: a finger that rests, trembles, drifts across, twitches, or is put down anew.
  const idle = (name, frame) => {
    const q = createMatch();
    let hits = 0;
    for (let i = 0; i < 300; i++) hits += step(q, 1 / 60, { host: frame(i) }).filter((e) => e.k === 'hit').length;
    check(hits === 0 && q.phase === 'serve', `no serve from ${name}`);
  };
  idle('a resting finger', () => ({ x: 0.1, y: 1.7, vx: 0, vy: 0 }));
  idle('a trembling one', (i) => ({ x: 0.1, y: 1.7, vx: i % 2 ? 0.2 : -0.2, vy: i % 3 ? -0.25 : 0.25 }));
  idle('a finger drifting across', (i) => ({ x: Math.sin(i / 30) * 0.5, y: 1.7, vx: Math.cos(i / 30), vy: -0.3 }));
  idle('a quick move across, a little forward', (i) => ({ x: Math.sin(i / 10) * 0.5, y: 1.7, vx: Math.cos(i / 10) * 3 + (i % 63 === 16 ? 3 : 0), vy: Math.abs(Math.cos(i / 10)) * -1.2 }));
  idle('a paddle only moved forward', (i) => ({ x: 0.1, y: 2.1 - Math.min(0.7, i / 120), vx: 0, vy: i < 84 ? -0.5 : 0 }));
  idle('a single twitch of the reading', (i) => ({ x: 0.1, y: 1.7, vx: 0, vy: i % 40 === 30 ? -0.8 : 0 }));
  idle('a finger lifted and put down elsewhere', (i) => ({ x: i % 60 < 30 ? -0.4 : 0.4, y: i % 60 < 30 ? 2.1 : 1.4, vx: 0, vy: 0 }));
  {
    const q = createMatch();
    step(q, 0.5, at(0));
    let e = null;
    for (let i = 0; i < 20 && !e; i++) e = step(q, 1 / 60, at(-0.7 * Math.min(1, (i + 1) / 4))).find((v) => v.k === 'hit');
    check(e?.serve, 'a calm push at 0.7 m/s serves');
  }
  const early = createMatch();
  check(step(early, T.serveReady * 0.8, at(-3)).length === 0, 'a stroke left over from the last point does not serve');
  const guest = createMatch({ first: 'guest' });
  step(guest, 0.5, { guest: { x: 0, y: -1.6, vx: 0, vy: 0 } });
  const g = step(guest, 0.2, { guest: { x: 0, y: -1.5, vx: 0, vy: 2 }, host: { x: 0, y: 1.6, vx: 0, vy: -3 } });
  check(g[0]?.side === 'guest' && g[0].ball.vy > 0, 'the guest serves the other way, and only the server serves');
}

// ---- whose serve, deuce, the end ------------------------------------------------
{
  const order = (target, first) => {
    let out = '';
    for (let a = 0, b = 0; a + b < 2 * target + 4; a <= b ? a++ : b++) out += serverAt([a, b], target, first)[0];
    return out;
  };
  check(order(11, 'host') === 'hhgghhgghhgghhgghhgghghghg', `11: two each, one each from 10-10 (${order(11, 'host')})`);
  check(order(7, 'guest') === 'gghhgghhgghhghghgh', `7: the same from 6-6 (${order(7, 'guest')})`);
  check(order(21, 'host').slice(38) === 'gghghghg', `21: the same from 20-20 (${order(21, 'host').slice(38)})`);

  /** Give points to a list of winners, through the judge's own path. */
  const play = (list, target) => {
    const s = createMatch({ target });
    const log = [];
    for (const w of list) {
      if (s.phase === 'over') break;
      // The striker faults: the other side gets the point.
      const striker = w === 'h' ? 'guest' : 'host';
      const e = striker === 'host' ? 1 : -1;
      applyRemote(s, { k: 'hit', side: striker, n: s.n + 1, serve: false, ball: still({ y: 1.4 * e, z: 0.2, vy: -8 * e, vz: 3 }) });
      while (s.phase === 'rally') log.push(...step(s, 1 / 60));
      while (s.phase === 'point') log.push(...step(s, 1 / 60));
    }
    return { s, log };
  };
  const a = play('hhhhhhhhhhh', 11);
  check(a.s.phase === 'over' && a.s.winner === 'host' && a.s.score.join() === '11,0' && a.log.at(-1).k === 'over', '11-0 ends it');
  check(step(a.s, 5).length < 20 && a.s.phase === 'over', 'and it stays over');
  const b = play('hg'.repeat(10) + 'h', 11);
  check(b.s.phase === 'serve' && b.s.score.join() === '11,10', '11-10 goes on');
  const c = play('hg'.repeat(10) + 'hh', 11);
  check(c.s.winner === 'host' && c.s.score.join() === '12,10', '12-10 ends it');
  const d = play('hg'.repeat(12) + 'gg', 11);
  check(d.s.winner === 'guest' && d.s.score.join() === '12,14', '12-14 ends it');
  check(play('g'.repeat(7), 7).s.winner === 'guest', 'to 7');
  check(play('g'.repeat(20), 21).s.phase === 'serve' && play('g'.repeat(21), 21).s.winner === 'guest', 'to 21');
  check(b.log.filter((e) => e.k === 'serve').length === 21 && b.log.filter((e) => e.k === 'point').every((e, i, l) => i === 0 || e.n > l[i - 1].n), 'a serve event after every point, points numbered upwards');
  const p = createMatch();
  applyRemote(p, { k: 'hit', side: 'host', n: 1, serve: false, ball: still({ y: 1.4, z: 0.2, vy: -8, vz: 3 }) });
  while (p.phase === 'rally') step(p, 1 / 60);
  let pause = 0;
  while (p.phase === 'point') {
    step(p, 1 / 240);
    pause += 1 / 240;
  }
  check(Math.abs(pause - T.pointPause) < 0.03, 'the pause is pointPause long');
}

// ---- the paddle -----------------------------------------------------------------
{
  const s = createMatch();
  step(s, 0.1, { guest: { x: -9, y: 5, vx: 0, vy: 0 } });
  check(s.paddles.guest.x === -COURT.REACH_X && s.paddles.guest.y === -COURT.REACH_NEAR, 'a paddle stays in its reach');
  step(s, 0.1, { guest: { x: 0, y: -9, vx: 0, vy: 0 } });
  check(s.paddles.guest.y === -COURT.REACH_FAR, 'and behind it');
  const r = flight(good, { secs: 0.1 });
  let up = 0;
  for (let i = 0; i < 60; i++) {
    step(r.s, 1 / 60, { guest: far });
    up = Math.max(up, r.s.paddles.guest.z - T.restZ);
  }
  check(up > 0.08, 'its height follows a ball coming to it');
  step(r.s, 3);
  check(Math.abs(r.s.paddles.guest.z - T.restZ) < 0.01, 'and goes back');
}

console.log(`${checks - failed} of ${checks} checks passed`);
if (failed) process.exit(1);
