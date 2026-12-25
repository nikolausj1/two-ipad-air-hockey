// Headless test for Ping Pong on two devices (games/tabletennis/link.js): a host and a guest play each
// other on a fake clock over a fake link with delay, jitter, drops, doubles and reordering. Every message
// goes through JSON. Two computer players (bot.js) are the fingers.
// Run: node tools/recroom-tabletennis-duo-test.mjs
// See docs/rec-room/CONTRACT-tabletennis.md section 6.
import { readFileSync } from 'node:fs';
import { createLink, keyOf } from '../public/recroom/games/tabletennis/link.js';
import { createBot } from '../public/recroom/games/tabletennis/bot.js';
import { createMatch, step } from '../public/recroom/games/tabletennis/sim.js';
import { wordsFor } from '../public/recroom/games/tabletennis/hud.js';
import { createFinger, createHands } from '../public/recroom/games/tabletennis/play.js';

let failures = 0;
let checks = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) failures++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (detail !== undefined ? `  (${detail})` : ''));
}
function dice(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Two devices. `net`: { lat, jitter, drop, dup } (ms, ms, share, share); `net.fifo` keeps the order. */
function world({ net = {}, target = 7, levels = ['medium', 'medium'], seed = 1, frame = 1000 / 60, loading = false } = {}) {
  const N = { lat: 0, jitter: 0, drop: 0, dup: 0, fifo: false, ...net };
  const rnd = dice(seed);
  const w = { now: 1000, up: true, wire: [], sent: {}, bytes: 0, net: N };
  let stampN = 0;
  const stamp = () => 1e12 + ++stampN;
  let order = 0;
  const post = (to) => (msg) => {
    if (!w.up) return false;
    const text = JSON.stringify(msg);
    w.sent[msg.t] = (w.sent[msg.t] || 0) + 1;
    w.bytes += text.length;
    const copies = rnd() < N.drop ? 0 : rnd() < N.dup ? 2 : 1;
    for (let i = 0; i < copies; i++) w.wire.push({ to, text, at: w.now + N.lat + rnd() * N.jitter, i: order++ });
    return true;
  };
  const device = (side, i, phase) => {
    const d = { side, points: [], evs: [], next: w.now + phase, last: w.now, asleep: false, news: 0 };
    d.make = () => {
      d.link = createLink({ side, target, send: post(side === 'host' ? 'guest' : 'host'), rtt: () => 2 * N.lat + (rnd() + rnd()) * N.jitter, stamp });
      d.link.setReady(!(loading && side === 'guest'));
      d.bot = createBot({ side, level: levels[i], seed: seed * 7 + i + 1 });
    };
    d.make();
    d.take = (evs) => {
      for (const ev of evs) {
        d.evs.push({ ...ev, at: w.now });
        if (ev.k === 'point') d.points.push(`${ev.n}:${ev.score.join('-')}:${ev.why}`);
        if (ev.k === 'new') d.news++;
      }
    };
    return d;
  };
  w.host = device('host', 0, 0);
  w.guest = device('guest', 1, 7.3); // the two screens never tick together
  w.host.link.peer(true, w.now);
  w.guest.link.peer(true, w.now);

  w.hop = () => {
    const devs = [w.host, w.guest].filter((d) => !d.asleep);
    const m = w.wire.length ? w.wire.reduce((a, b) => (b.at < a.at || (b.at === a.at && b.i < a.i) ? b : a)) : null;
    const d = devs.reduce((a, b) => (b.next < a.next ? b : a));
    if (m && m.at <= d.next) {
      w.wire.splice(w.wire.indexOf(m), 1);
      w.now = Math.max(w.now, m.at);
      if (w.up) w[m.to].take(w[m.to].link.receive(JSON.parse(m.text), w.now));
      return;
    }
    w.now = d.next;
    const dt = Math.min(0.1, (d.next - d.last) / 1000);
    d.last = d.next;
    d.next += frame * (0.9 + 0.2 * rnd());
    const sample = d.link.held ? null : d.bot.update(d.link.state, dt);
    d.take(d.link.frame(w.now, dt, sample));
    if (w.watch) w.watch(d);
  };
  w.run = (until, maxS = 1200) => {
    const end = w.now + maxS * 1000;
    while (w.now < end) {
      if (until && until()) return true;
      w.hop();
    }
    return !until;
  };
  w.cut = () => {
    w.up = false;
    w.wire.length = 0;
    w.host.link.peer(false, w.now);
    w.guest.link.peer(false, w.now);
  };
  w.mend = () => {
    w.up = true;
    w.host.link.peer(true, w.now);
    w.guest.link.peer(true, w.now);
  };
  w.over = () => w.host.link.state.phase === 'over' && w.guest.link.state.phase === 'over';
  w.same = () => JSON.stringify(w.host.link.state.score) === JSON.stringify(w.guest.link.state.score) && w.host.link.state.winner === w.guest.link.state.winner;
  return w;
}
const s1 = (w) => w.host.link.state.score.join('-');

console.log('\nWhole matches over good and bad links');
for (const [name, net] of [
  ['no delay', {}],
  ['40 ms each way', { lat: 40, jitter: 8, fifo: true }],
  ['150 ms each way', { lat: 150, jitter: 10 }],
  ['a wild link: 30 to 130 ms, 20% lost, 20% doubled, any order', { lat: 30, jitter: 100, drop: 0.2, dup: 0.2 }],
  ['half of everything lost', { lat: 20, jitter: 40, drop: 0.5, dup: 0.1 }],
]) {
  let ok = 0;
  let same = 0;
  let points = 0;
  let every = 0;
  const N = 6;
  let late = 0;
  let resent = 0;
  for (let k = 1; k <= N; k++) {
    const w = world({ net, seed: k, levels: k % 2 ? ['medium', 'hard'] : ['easy', 'medium'] });
    ok += w.run(w.over) ? 1 : 0;
    same += w.same() ? 1 : 0;
    // Each point as each device was told it: a lost 'point' may arrive inside the next 'hit' instead.
    const h = new Set(w.host.points);
    const g = new Set(w.guest.points);
    points += h.size;
    every += [...h].filter((p) => g.has(p)).length;
    late += w.host.link.stats.late + w.guest.link.stats.late;
    resent += w.host.link.stats.resent + w.guest.link.stats.resent;
  }
  check(`${name}: ${N} matches end, both with the same score and winner`, ok === N && same === N, `${ok}, ${same}; ${points} points, ${every} told alike, ${resent} sent again, ${late} too late to catch up`);
  if (!net.drop) check(`${name}: every point is told alike on both`, every === points && points > 0, `${every} of ${points}`);
}

console.log('\nThe ball is in the same place at the same moment');
for (const [lat, jitter, most] of [[0, 0, 0.02], [40, 0, 0.02], [150, 0, 0.02], [40, 60, 0.08]]) {
  const w = world({ net: { lat, jitter }, seed: 11, levels: ['hard', 'hard'], target: 11 });
  const seen = { host: [], guest: [] };
  w.watch = (d) => {
    const s = d.link.state;
    if (s.phase !== 'rally') return;
    const lead = s.acc - d.link.debt;
    seen[d.side].push({ t: w.now, n: s.n, y: s.ball.y + s.ball.vy * lead, x: s.ball.x + s.ball.vx * lead, z: s.ball.z, vy: s.ball.vy });
  };
  w.run(w.over);
  // At each crossing of the net on the striker's screen: where the other one has the ball then.
  const errs = [];
  for (const side of ['host', 'guest']) {
    const a = seen[side];
    const b = seen[side === 'host' ? 'guest' : 'host'];
    for (let i = 1; i < a.length; i++) {
      if (a[i].n !== a[i - 1].n || a[i - 1].y * a[i].y > 0) continue;
      const j = b.findIndex((q) => q.t >= a[i].t);
      if (j < 1 || b[j].n !== a[i].n || b[j - 1].n !== a[i].n) continue;
      const f = (a[i].t - b[j - 1].t) / (b[j].t - b[j - 1].t);
      errs.push(Math.hypot(b[j - 1].y + (b[j].y - b[j - 1].y) * f - a[i].y, b[j - 1].x + (b[j].x - b[j - 1].x) * f - a[i].x));
    }
  }
  errs.sort((p, q) => p - q);
  const mid = errs[errs.length >> 1];
  const p95 = errs[Math.floor(errs.length * 0.95)];
  check(`${lat}${jitter ? ` to ${lat + jitter}` : ''} ms each way: the ball crosses the net within ${most * 100} cm on both screens`, errs.length > 20 && p95 < most, `${errs.length} crossings, middle ${(mid * 1000).toFixed(1)} mm, 95% ${(p95 * 1000).toFixed(1)} mm`);
}

console.log('\nA lost link and a rejoin');
{
  let ok = 0;
  let kept = 0;
  let lets = 0;
  const N = 20;
  for (let k = 1; k <= N; k++) {
    const w = world({ net: { lat: 30, jitter: 20 }, seed: 40 + k, levels: ['hard', 'medium'], target: 7 });
    w.run(() => w.host.link.state.phase === 'rally' && w.host.link.state.rally >= 1 + (k % 4) && w.host.link.state.score[0] + w.host.link.state.score[1] >= 2);
    w.run(null, 0.05 * (k % 7));
    const said = w.host.link.state.score[0] + w.host.link.state.score[1];
    w.cut();
    const t = [w.host.link.state.t, w.guest.link.state.t];
    w.run(null, 5);
    if (w.host.link.state.t === t[0] && w.guest.link.state.t === t[1]) kept++;
    w.mend();
    w.run(null, 1);
    lets += w.host.link.stats.lets;
    const now = w.host.link.state.score[0] + w.host.link.state.score[1];
    ok += now - said <= 1 && now >= said && w.run(w.over) && w.same() ? 1 : 0;
  }
  check('while the link is down nothing moves on either device', kept === N, `${kept} of ${N}`);
  check('after it the score stands and the match goes on to its end', ok === N, `${ok} of ${N}, ${lets} points played again`);
}
{
  // Only the host saw the drop.
  const w = world({ net: { lat: 20 }, seed: 5 });
  w.run(() => w.host.link.state.phase === 'rally' && w.host.link.state.n > 4);
  w.host.link.peer(false, w.now);
  w.run(null, 2);
  w.host.link.peer(true, w.now);
  check('a drop only the host saw: the match goes on', w.run(w.over) && w.same(), s1(w));
}
{
  const w = world({ net: { lat: 20 }, seed: 6 });
  w.run(() => w.host.link.state.phase === 'rally' && w.host.link.state.n > 4);
  w.guest.link.peer(false, w.now);
  w.run(null, 2);
  w.guest.link.peer(true, w.now);
  check('a drop only the guest saw: the match goes on', w.run(w.over) && w.same(), s1(w));
}
{
  // The guest's page is loaded again in mid-rally.
  const w = world({ net: { lat: 20, jitter: 30, drop: 0.1 }, seed: 8, target: 11 });
  w.run(() => w.host.link.state.phase === 'rally' && w.host.link.state.score[0] + w.host.link.state.score[1] >= 5);
  const before = s1(w);
  w.guest.make();
  w.guest.link.peer(true, w.now);
  w.run(() => !w.guest.link.held, 5);
  const after = w.guest.link.state.score.join('-');
  check('a guest loaded again takes the host’s score', after === before && w.host.link.stats.lets === 1, `${before}, ${after}`);
  check('and the match goes on to its end', w.run(w.over) && w.same(), s1(w));
}

console.log('\nA guest that comes late, a new match');
{
  const w = world({ net: { lat: 30, drop: 0.2 }, seed: 9, levels: ['hard', 'hard'], loading: true });
  w.run(null, 6);
  check('the host waits for a guest that is still loading', w.host.link.held && w.host.link.state.t === 0, `t ${w.host.link.state.t}`);
  w.guest.link.setReady(true);
  check('and starts when it is there', w.run(() => !w.host.link.held && !w.guest.link.held, 5));
  w.run(w.over);
  w.guest.link.again(w.now);
  w.host.link.again(w.now);
  w.run(null, 3);
  check('both ask for a new match: one begins, on both', w.host.link.ep === w.guest.link.ep && w.host.news === 0 && w.guest.news === 2 && !w.over(), `guest saw ${w.guest.news} begin`);
  check('the other player serves first in it', w.host.link.state.first === 'guest' && w.guest.link.state.first === 'guest');
  check('and it is played to its end', w.run(w.over) && w.same(), s1(w));
  w.guest.link.again(w.now);
  check('the guest alone asks (one message in five lost): it begins', w.run(() => w.host.link.ep === w.guest.link.ep && w.host.link.state.score.join() === '0,0' && w.guest.link.state.score.join() === '0,0', 8));
}
{
  // The host stops the game for the seam, then lets it go on.
  const w = world({ net: { lat: 20 }, seed: 12 });
  w.run(() => w.host.link.state.n > 3);
  w.host.link.setStopped(true);
  w.guest.link.setStopped(true);
  w.run(null, 3);
  w.host.link.setStopped(false);
  w.guest.link.setStopped(false);
  check('held for the seam and let go: the match goes on', w.run(w.over) && w.same(), s1(w));
}
{
  // One device sleeps (its page is hidden) for three seconds, again and again.
  const w = world({ net: { lat: 25 }, seed: 13, levels: ['hard', 'medium'] });
  for (let i = 0; i < 6 && !w.over(); i++) {
    w.run(() => w.over(), 7);
    const d = i % 2 ? w.host : w.guest;
    d.asleep = true;
    w.run(null, 3);
    d.asleep = false;
    d.next = d.last = w.now;
  }
  check('a sleeping page does not leave the match stuck', w.run(w.over) && w.same(), s1(w));
}

console.log('\nBad messages');
{
  const w = world({ seed: 14 });
  w.run(() => w.host.link.state.phase === 'rally');
  const before = JSON.stringify(w.host.link.state);
  const ep = w.host.link.ep;
  const n = w.host.link.state.n + 1;
  const ball = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0 };
  for (const m of [null, {}, { t: 'ttev' }, { t: 'ttev', ep, at: 1, ev: { k: 'hit' } }, { t: 'ttev', ep, at: 1, ev: { k: 'hit', n, side: 'host', t: 1, ball, score: [0, 0], server: 'host' } },
    { t: 'ttev', ep, at: 1, ev: { k: 'hit', n, side: 'guest', t: 1, ball: { ...ball, x: null }, score: [0, 0], server: 'host' } }, { t: 'ttev', ep: 1, at: 1, ev: { k: 'point', n, to: 'guest', why: 'net', score: [0, 1], server: 'host' } },
    { t: 'state', ep: ep + 9, sq: 1, st: { ...w.guest.link.state } }, { t: 'input', x: NaN }, { t: 'ttagain', ep: ep - 1 }]) w.host.link.receive(m, w.now);
  check('nonsense, a wrong side’s hit and another match’s point change nothing', JSON.stringify(w.host.link.state) === before && keyOf(w.host.link.state) > 0);
  const t0 = w.now;
  w.sent = {};
  w.bytes = 0;
  w.run(null, 20);
  const secs = (w.now - t0) / 1000;
  console.log(`info messages a second, both ways: ${Object.entries(w.sent).map(([k, v]) => `${k} ${(v / secs).toFixed(1)}`).join(', ')}; ${(w.bytes / secs / 1000).toFixed(1)} kB a second`);
}

console.log('\nA device that cannot play for a while (no picture, or its player is away)');
{
  let still = 0;
  let own = 0;
  let ended = 0;
  let runs = 0;
  for (const side of ['host', 'guest']) {
    for (const how of ['setReady', 'setAway']) {
      for (let k = 1; k <= 5; k++) {
        runs++;
        const w = world({ net: { lat: 40, jitter: 30, drop: 0.2 }, seed: 200 + runs });
        w.run(() => w.host.link.state.phase === 'rally' && w.host.link.state.n > 3 * k);
        const d = w[side];
        d.link[how](how === 'setAway', w.now);
        const t = d.link.state.t;
        w.run(null, 2);
        const both = [w.host.link.state.t, w.guest.link.state.t, s1(w)].join();
        w.run(null, 4);
        if (w.host.link.held && w.guest.link.held && [w.host.link.state.t, w.guest.link.state.t, s1(w)].join() === both) still++;
        if (d.link.state.t === t || d.link.state.phase !== 'rally') own++; // (only a point already on its way may still come)
        d.link[how](how !== 'setAway', w.now);
        if (w.run(w.over) && w.same()) ended++;
      }
    }
  }
  check('both devices stand still and no point is called', still === runs, `${still} of ${runs}`);
  check('its own ball stops at once', own === runs, `${own} of ${runs}`);
  check('then the match goes on to its end', ended === runs, `${ended} of ${runs}`);
}
{
  // It goes away, the link drops and returns, and a drop only one side saw.
  let ok = 0;
  for (let k = 0; k < 6; k++) {
    const w = world({ net: { lat: 30, drop: 0.1 }, seed: 240 + k });
    w.run(() => w.host.link.state.phase === 'rally' && w.host.link.state.n > 4);
    const d = w[k % 2 ? 'host' : 'guest'];
    const o = w[k % 2 ? 'guest' : 'host'];
    d.link.setAway(true, w.now);
    w.run(null, 1);
    if (k < 2) (w.cut(), w.run(null, 2), w.mend());
    else {
      const one = k < 4 ? o : d;
      one.link.peer(false, w.now);
      w.run(null, 1);
      one.link.peer(true, w.now);
    }
    w.run(null, 3);
    const held = w.host.link.held && w.guest.link.held;
    d.link.setAway(false, w.now);
    if (held && w.run(w.over) && w.same()) ok++;
  }
  check('a drop meanwhile does not wake the other device, nor leave it asleep', ok === 6, `${ok} of 6`);
}

console.log('\nThe tickets of a finished match');
{
  const w = world({ net: { lat: 30 }, seed: 260 });
  w.run(w.over);
  w.run(null, 1);
  check('a match played to its end is paid on both', !w.host.link.cold && !w.guest.link.cold);
  w.cut();
  w.run(null, 2);
  w.mend();
  w.run(null, 2);
  check('the link drops and returns on the card: no new match, nothing else changes', w.over() && w.guest.news === 1 && !w.guest.link.cold, `guest saw ${w.guest.news} begin`);
  w.guest.make();
  w.guest.link.peer(true, w.now);
  w.run(null, 2);
  check('a guest loaded again on the card gets the match as already paid', w.over() && w.same() && w.guest.link.cold);
  w.host.link.again(w.now);
  w.run(null, 1);
  check('and the next match is paid again', !w.guest.link.cold && w.run(w.over) && !w.guest.link.cold && w.same());
  w.host.make();
  w.guest.link.peer(false, w.now);
  w.guest.link.peer(true, w.now);
  w.host.link.peer(true, w.now);
  w.run(null, 2);
  check('a host loaded again on the card begins a new match', !w.host.link.cold && !w.guest.link.cold && !w.over() && w.host.link.ep === w.guest.link.ep);
}
{
  // The last point is called while the guest is cut off: it was in that match, so it is paid.
  const w = world({ net: { lat: 60 }, seed: 262, target: 7 });
  w.run(() => w.host.link.state.phase === 'over' || w.guest.link.state.phase === 'over');
  const late = w.guest.link.state.phase === 'over' ? w.host : w.guest;
  const early = late.link.state.phase !== 'over';
  w.cut();
  w.run(null, 2);
  w.mend();
  check('the last point heard only after a drop is paid too', early && w.run(w.over, 10) && !w.host.link.cold && !w.guest.link.cold);
}

console.log('\nEverything at once');
{
  const RUNS = Number(process.argv[2]) || 24; // (any number: node tools/... 400)
  const bad = [];
  const t0 = Date.now();
  for (let seed = 1; seed <= RUNS; seed++) {
    const r = dice(seed * 991);
    const lv = () => ['easy', 'medium', 'hard'][Math.floor(r() * 3)];
    const w = world({ net: { lat: r() * 150, jitter: r() * 120, drop: r() < 0.3 ? 0 : r() * 0.35, dup: r() * 0.2 }, seed, levels: [lv(), lv()], target: 7 });
    const either = () => w[r() < 0.5 ? 'host' : 'guest'];
    const log = [];
    const last = {};
    w.watch = (d) => {
      const [a, b] = d.link.state.score;
      const l = last[d.side];
      if (l && l.link === d.link && l.ep === d.link.ep && (a < l.a || b < l.b || a + b > l.a + l.b + 1)) bad.push(`${seed}: ${d.side} ${l.a}-${l.b} to ${a}-${b} after ${log.slice(-3)}`);
      last[d.side] = { link: d.link, ep: d.link.ep, a, b };
    };
    for (let k = 0; k < 12; k++) {
      w.run(null, r() * 8);
      const q = Math.floor(r() * 8);
      const d = either();
      log.push(['cut', 'half a drop', 'half a drop, dead wire', 'sleep', 'guest again', 'play again', 'seam', 'cannot play'][q]);
      if (q === 0) {
        w.cut();
        w.run(null, r() * 4);
        w.mend();
      } else if (q === 1) {
        d.link.peer(false, w.now);
        w.run(null, r() * 3);
        d.link.peer(true, w.now);
      } else if (q === 2) {
        w.up = false;
        w.wire.length = 0;
        w.host.link.peer(false, w.now);
        w.run(null, r() * 2);
        w.guest.link.peer(false, w.now);
        w.run(null, r());
        w.up = true;
        w.guest.link.peer(true, w.now);
        w.run(null, r());
        w.host.link.peer(true, w.now);
      } else if (q === 3) {
        d.asleep = true;
        w.run(null, r() * 6);
        d.asleep = false;
        d.next = d.last = w.now;
      } else if (q === 4) {
        w.guest.make();
        if (r() < 0.5) {
          w.host.link.peer(false, w.now);
          w.run(null, r());
          w.host.link.peer(true, w.now);
        }
        w.run(null, r());
        w.guest.link.peer(true, w.now);
      } else if (q === 5) d.take(d.link.again(w.now));
      else if (q === 6) {
        w.host.link.setStopped(true);
        w.run(null, r() * 0.3);
        w.guest.link.setStopped(true);
        w.run(null, r() * 2);
        w.guest.link.setStopped(false);
        w.run(null, r() * 0.3);
        w.host.link.setStopped(false);
      } else {
        const how = r() < 0.5 ? 'setReady' : 'setAway';
        d.link[how](how === 'setAway', w.now);
        const t = d.link.state.t;
        const n = d.link.state.n;
        w.run(null, r() * 4);
        if (d.link.state.n === n && d.link.state.phase === 'rally' && d.link.state.t !== t) bad.push(`${seed}: ${d.side} played while it could not`);
        d.link[how](how !== 'setAway', w.now);
      }
    }
    w.run(null, 8);
    if (!w.run(w.over, 900)) bad.push(`${seed}: stuck after ${log}`);
    else {
      w.run(null, 5);
      if (!w.same()) bad.push(`${seed}: the scores differ after ${log}`);
      const d = either();
      const ep = w.host.link.ep;
      d.take(d.link.again(w.now));
      if (!w.run(() => w.host.link.ep > ep && w.guest.link.ep === w.host.link.ep, 20)) bad.push(`${seed}: Play again (${d.side}) did nothing`);
      else if (!w.run(w.over, 900) || (w.run(null, 3), !w.same())) bad.push(`${seed}: the second match`);
    }
  }
  check(`${RUNS} matches with loss, doubles, drops, sleep, reloads, holds and Play again mixed: no score jumps, all end the same on both`, !bad.length, bad.length ? `${bad.length}: ${bad.slice(0, 4).join('; ')}` : `${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

console.log('\nTwo touches on one paddle');
{
  const make = (sides) => {
    const f = {};
    for (const s of sides) f[s] = createFinger(s, (x, y) => ({ x: x / 400, y: y / 400 }), () => 700);
    return [f, createHands(f)];
  };
  const pad = { x: 0, y: -1 };
  const at = (f, t) => f.sample(t, pad, 1000); // (steps enough to reach the finger)
  {
    const [f, h] = make(['host']);
    h.down(1, 'host', 0, 0, -400);
    h.move(1, 10, 20, -400);
    h.down(2, 'host', 12, 200, -480); // a palm
    h.move(2, 14, 230, -480);
    h.move(1, 20, 40, -400);
    const p = at(f.host, 20);
    check('a second touch leaves the paddle with the first finger', f.host.id === 1 && Math.abs(p.x - 0.1) < 1e-6 && p.vx > 0, `x ${p.x.toFixed(3)}`);
    h.up(2, 22);
    check('and so does its lifting', f.host.id === 1);
    h.down(2, 'host', 24, 200, -480);
    h.up(1, 30);
    h.move(2, 34, 203, -480);
    check('the first finger lifts: a palm at rest does not pull the paddle away', f.host.id === null && Math.abs(at(f.host, 34).x - 0.1) < 1e-6);
    h.move(2, 40, 230, -480);
    const q = at(f.host, 40);
    check('once it moves it has the paddle, as a new touch', f.host.id === 2 && Math.abs(q.x - 0.575) < 1e-6 && q.vx === 0 && q.vy === 0, `x ${q.x.toFixed(3)}`);
    h.up(2, 50);
    h.down(3, 'host', 60, 0, -400);
    check('a new touch on a free paddle has it at once', f.host.id === 3);
    h.clear();
    h.move(3, 70, 90, -400);
    check('after all is let go a finger has to be put down anew', f.host.id === null);
  }
  {
    const [f, h] = make(['host', 'guest']);
    h.down(1, 'host', 0, 0, -400);
    h.down(2, 'guest', 1, 0, 400);
    h.down(3, 'guest', 2, 100, 400);
    h.up(1, 9);
    h.move(3, 12, 160, 400);
    check('two people: each side has its own finger', f.host.id === null && f.guest.id === 2);
  }
}

console.log('\nThe words for how a point ended');
{
  // Every `why` of sim.js: [the loser's, the winner's], in a rally and on the serve.
  const WORDS = {
    net: ['You hit the net', 'They hit the net'],
    long: ['You hit it too far', 'They hit it too far'],
    wide: ['You hit it off the side', 'They hit it off the side'],
    'own-half': ['It bounced on your own side', 'It bounced on their own side'],
    double: ['It bounced twice on your side', 'It bounced twice'],
    miss: ['You missed the ball', 'They missed the ball'],
  };
  const SERVE = { ...WORDS, 'own-half': ['Your serve did not go over', 'The serve did not go over'], miss: ['The serve got past you', 'Your serve got past them'] };
  const bad = [];
  let n = 0;
  for (const [table, serve, rally] of [[WORDS, false, 4], [SERVE, true, 1]]) {
    for (const why of Object.keys(table)) {
      for (const to of ['host', 'guest']) {
        for (const side of ['host', 'guest']) {
          for (const kind of ['duo', 'pass', 'bot']) {
            for (const phase of ['point', 'over']) {
              const won = to === side;
              const w = wordsFor({ phase, serve, rally, point: { to, why }, winner: phase === 'over' ? to : null, score: [3, 2], target: 7, server: 'host' }, side, kind);
              const want = kind === 'bot' ? table[why][won ? 1 : 0].replace(/^They /, 'The computer ') : table[why][won ? 1 : 0];
              const big = phase === 'over' ? (won ? 'You win!' : kind === 'bot' ? 'The computer wins' : 'They win') : won ? 'Your point' : kind === 'bot' ? 'The computer’s point' : 'Their point';
              n++;
              if (!w || w.small !== want || w.big !== big || w.tone !== (won ? 'good' : 'bad')) bad.push(`${why} ${won ? 'won' : 'lost'} ${kind} ${phase}: ${w && w.big}, ${w && w.small}`);
            }
          }
        }
      }
    }
  }
  check('each way, for the winner and the loser', !bad.length, bad.length ? bad.slice(0, 3).join('; ') : `${n} lines`);
  // The ways sim.js itself names, wherever it calls a point or notes how a ball went out.
  const src = readFileSync(new URL('../public/recroom/games/tabletennis/sim.js', import.meta.url), 'utf8');
  const named = new Set(src.split('\n').filter((l) => /\bcall\(s, local|\bs\.out = /.test(l)).flatMap((l) => [...l.matchAll(/'([a-z-]+)'/g)].map((m) => m[1])));
  check('sim.js names these ways and no other', [...named].sort().join() === Object.keys(WORDS).sort().join(), [...named].join(', '));
  // And matches of wild swings (the computer's place, any stroke) give no `why` that is not in the list.
  const seen = new Set();
  const r = dice(77);
  for (let k = 0; k < 12; k++) {
    const s = createMatch({ target: 21 });
    const bots = { host: createBot({ side: 'host', level: 'hard', seed: k + 1 }), guest: createBot({ side: 'guest', level: 'hard', seed: k + 50 }) };
    let v = { x: 0, y: 1 };
    for (let i = 0; i < 90 * 60 && s.phase !== 'over'; i++) {
      if (i % 25 === 0) v = { x: (r() - 0.5) * 8, y: r() * 8 - 1 };
      const input = {};
      for (const side of ['host', 'guest']) {
        const p = bots[side].update(s, 1 / 60);
        if (p) input[side] = Math.abs(p.vy) > 0.3 ? { ...p, vx: p.vx + v.x, vy: p.vy * v.y } : p;
      }
      for (const ev of step(s, 1 / 60, input)) if (ev.k === 'point') seen.add(ev.why);
    }
  }
  check('no point ends in a way without words', seen.size >= 3 && [...seen].every((y) => y in WORDS), [...seen].join(', '));
}

console.log(`\n${checks - failures} of ${checks} checks passed`);
process.exit(failures ? 1 : 0);
