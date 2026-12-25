// Headless test for Foosball on two devices (games/foosball/link.js): a host and a guest play each other on a
// fake clock over a fake link with delay, jitter, drops, doubles and reordering. Every message goes through JSON.
// Two computer players (bot.js), or scripted fingers through hands.js, are the hands.
// Run: node tools/recroom-foosball-duo-test.mjs [--many]        See docs/rec-room/CONTRACT-foosball.md sections 7 and 12.
import { createLink, createSolo, pack, unpack } from '../public/recroom/games/foosball/link.js';
import { createBot } from '../public/recroom/games/foosball/bot.js';
import { behindOf, createHands } from '../public/recroom/games/foosball/hands.js';
import { rodY } from '../public/recroom/games/foosball/table.js';

const MANY = process.argv.includes('--many'); // twice as many matches (some minutes)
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

/** A computer player as a pair of hands: it looks 60 times a second, whatever the match's beat is. */
function botHands(side, level, seed) {
  const bot = createBot({ side, level, seed });
  let n = 0;
  let want = null;
  return (state) => {
    if (n++ % 4 === 0 || !want) want = bot.update(state, 1 / 60).map((w) => ({ ...w }));
    return want;
  };
}

const CARD_MS = 2300; // play.js's OVER_MS
/** Two devices. `net`: { lat, jitter, drop, dup } (ms, ms, share, share); `net.fifo` keeps the order. */
function world({ net = {}, target = 5, levels = ['medium', 'medium'], hands, seed = 1, frame = 1000 / 60, loading = false, gap = 0.08, skew = 7e6 } = {}) {
  const N = { lat: 0, jitter: 0, drop: 0, dup: 0, fifo: false, ...net };
  const rnd = dice(seed);
  const w = { now: 1000, up: true, wire: [], bytes: { host: 0, guest: 0 }, msgs: { host: 0, guest: 0 }, most: 0, net: N };
  let stampN = 0;
  const stamp = () => 1e12 + 1e4 * ++stampN;
  let order = 0;
  const lastAt = { host: 0, guest: 0 };
  const post = (from) => (msg) => {
    if (!w.up) return false;
    const to = from === 'host' ? 'guest' : 'host';
    const text = JSON.stringify(msg);
    w.bytes[from] += text.length;
    w.most = Math.max(w.most, text.length);
    w.msgs[from]++;
    const copies = rnd() < N.drop ? 0 : rnd() < N.dup ? 2 : 1;
    for (let i = 0; i < copies; i++) {
      let at = w.now + N.lat + rnd() * N.jitter;
      if (N.fifo) at = lastAt[to] = Math.max(at, lastAt[to]);
      w.wire.push({ to, text, at, i: order++ });
    }
    return true;
  };
  const device = (side, i, phase) => {
    // The two devices' clocks have nothing to do with each other.
    const d = { side, evs: [], goals: [], cards: 0, paid: 0, next: w.now + phase, asleep: false, news: 0, skew: side === 'guest' ? skew : 0 };
    d.t = () => w.now + d.skew;
    d.make = () => {
      const h = hands ? hands[i](d) : botHands(side, levels[i], seed * 7 + i + 1);
      d.link = createLink({ side, target, gap: side === 'host' ? gap : 0, send: post(side), stamp, hands: h, seed: seed * 31 });
      d.link.setReady(true);
      d.overAt = 0;
      d.card = false;
    };
    d.make();
    if (loading && side === 'guest') d.link.setReady(false);
    d.frame = () => {
      for (const ev of d.link.frame(d.t())) {
        d.evs.push({ ...ev, at: w.now });
        if (ev.k === 'goal') d.goals.push(`${ev.score.join('-')}:${ev.to}:${ev.own ? 'own' : ''}:${ev.rod}`);
        if (ev.k === 'new') (d.news++, (d.goals = []));
      }
      d.shown = d.link.draw();
      // The result card, as play.js has it: some time after the last goal, and paid but for a page loaded again.
      if (d.link.sure.phase !== 'over') (d.overAt = 0), (d.card = false);
      else if (!d.overAt) d.overAt = w.now;
      if (d.overAt && !d.card && w.now - d.overAt > CARD_MS) {
        d.card = true;
        d.cards++;
        if (!d.link.cold) d.paid++;
        d.link.setCard(d.t());
      }
    };
    return d;
  };
  w.host = device('host', 0, 0);
  w.guest = device('guest', 1, 7.3); // the two screens never tick together
  w.host.link.peer(true, w.host.t());
  w.guest.link.peer(true, w.guest.t());
  w.hop = () => {
    const devs = [w.host, w.guest].filter((d) => !d.asleep);
    const m = w.wire.length ? w.wire.reduce((a, b) => (b.at < a.at || (b.at === a.at && b.i < a.i) ? b : a)) : null;
    const d = devs.reduce((a, b) => (b.next < a.next ? b : a));
    if (m && m.at <= d.next) {
      w.wire.splice(w.wire.indexOf(m), 1);
      w.now = Math.max(w.now, m.at);
      if (w.up && !(w[m.to].asleep && w[m.to].gone)) w[m.to].link.receive(JSON.parse(m.text), w[m.to].t());
      return;
    }
    w.now = Math.max(w.now, d.next);
    d.next = w.now + frame * (0.9 + 0.2 * rnd());
    d.frame();
    if (w.watch) w.watch(d);
  };
  w.run = (until, maxS = 1500) => {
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
    w.host.link.peer(false, w.host.t());
    w.guest.link.peer(false, w.guest.t());
  };
  w.mend = () => {
    w.up = true;
    w.host.link.peer(true, w.host.t());
    w.guest.link.peer(true, w.guest.t());
  };
  /** The guest's page is loaded again. */
  w.reload = () => {
    w.guest.link.peer(false);
    w.host.link.peer(false, w.host.t());
    w.guest.skew += 12345;
    w.guest.make();
    w.host.link.peer(true, w.host.t());
    w.guest.link.peer(true, w.guest.t());
  };
  w.over = () => w.host.link.sure.phase === 'over' && w.guest.link.sure.phase === 'over';
  w.same = () => JSON.stringify([w.host.link.sure.score, w.host.link.sure.winner]) === JSON.stringify([w.guest.link.sure.score, w.guest.link.sure.winner]);
  w.goals = () => w.host.goals.length && JSON.stringify(w.host.goals) === JSON.stringify(w.guest.goals);
  return w;
}
const total = (w) => w.host.link.sure.score[0] + w.host.link.sure.score[1];

console.log('\nHands on the wire');
{
  const want = [{ s: 0.12345, a: -1.2345 }, { s: -0.189, a: 1.35 }, { s: 0, a: 0 }, { s: 0.00004, a: 0.0004 }];
  const back = unpack(pack(want));
  check('they come back to a tenth of a millimetre and a thousandth of a radian', back.every((w, i) => Math.abs(w.s - want[i].s) <= 5.1e-5 && Math.abs(w.a - want[i].a) <= 5.1e-4) && JSON.stringify(pack(back)) === JSON.stringify(pack(want)));
}

console.log('\nWhole matches over good and bad links');
for (const [name, net] of [
  ['no delay', {}],
  ['5 ms each way, a good Wi-Fi', { lat: 4, jitter: 3 }],
  ['40 ms each way', { lat: 40, jitter: 8, fifo: true }],
  ['120 ms each way', { lat: 120, jitter: 10 }],
  ['a wild link: 30 to 130 ms, 20% lost, 20% doubled, any order', { lat: 30, jitter: 100, drop: 0.2, dup: 0.2 }],
  ['half of everything lost', { lat: 20, jitter: 40, drop: 0.5, dup: 0.1 }],
]) {
  const N = MANY ? 6 : 3;
  let ended = 0;
  let same = 0;
  let goals = 0;
  let once = 0;
  let jumps = 0;
  let kb = 0;
  for (let k = 1; k <= N; k++) {
    const w = world({ net, seed: k, levels: k % 2 ? ['medium', 'hard'] : ['hard', 'medium'] });
    const t0 = w.now;
    ended += w.run(w.over) ? 1 : 0;
    w.run(null, 1);
    same += w.same() && w.goals() ? 1 : 0;
    goals += total(w);
    once += w.guest.evs.filter((e) => e.k === 'over').length === 1 && w.host.evs.filter((e) => e.k === 'over').length === 1 ? 1 : 0;
    jumps += w.guest.link.stats.jumps;
    kb = Math.max(kb, w.bytes.host / (w.now - t0));
  }
  check(`${name}: ${N} matches end on both, the same score at every goal`, ended === N && same === N && once === N, `${goals} goals; the ball was put, not slid, ${jumps} times; up to ${kb.toFixed(0)} kB/s from the host`);
}

console.log('\nWhat each screen shows at 40 ms each way');
{
  const w = world({ net: { lat: 40, jitter: 6, fifo: true }, levels: ['hard', 'hard'], seed: 4 });
  const track = { host: [], guest: [] };
  let worst = 0;
  let prev = null;
  let frames = 0;
  let over = 0;
  w.watch = (d) => {
    const { ball, phase } = d.shown;
    track[d.side].push([w.now, ball.live ? ball.x : null, ball.y, Math.hypot(ball.vx, ball.vy)]);
    if (d.side !== 'guest') return;
    if (prev && prev.live && ball.live && phase === 'play') {
      // Farther than the ball can go in the time between: a jump the eye would see.
      const step = Math.hypot(ball.x - prev.x, ball.y - prev.y);
      const can = (Math.max(prev.v, Math.hypot(ball.vx, ball.vy)) * (w.now - prev.t)) / 1000;
      frames++;
      if (step > can + 0.03) over++;
      worst = Math.max(worst, step - can);
    }
    prev = { live: ball.live && phase === 'play', x: ball.x, y: ball.y, v: Math.hypot(ball.vx, ball.vy), t: w.now };
  };
  w.run(w.over, 200);
  check('the ball never leaps on the guest’s screen', over / frames < 0.005 && worst < 0.2, `${over} of ${frames} frames moved it 3 cm more than it could roll, the worst ${(worst * 100).toFixed(1)} cm`);
  let far = [];
  let j = 0;
  for (const [t, x, y] of track.guest) {
    while (j < track.host.length - 1 && track.host[j + 1][0] <= t) j++;
    const a = track.host[j];
    const b = track.host[j + 1];
    if (!b || x === null || a[1] === null || b[1] === null) continue;
    const k = (t - a[0]) / (b[0] - a[0]);
    far.push(Math.hypot(a[1] + (b[1] - a[1]) * k - x, a[2] + (b[2] - a[2]) * k - y));
  }
  far.sort((a, b) => a - b);
  const at = (q) => far[Math.floor(far.length * q)] * 100;
  check('at one moment the ball is at one place on both', at(0.5) < 0.5 && at(0.9) < 6, `apart by ${at(0.5).toFixed(2)} cm half the time, under ${at(0.9).toFixed(1)} cm nine times in ten, ${at(0.99).toFixed(1)} at the 99th`);
  check('the guest’s clock found the right moment', Math.abs(w.guest.link.stats.trip - 83) < 12, `a round trip of ${w.guest.link.stats.trip.toFixed(0)} ms`);
}

console.log('\nA kick by the guest, 40 ms from the host, through real hands');
{
  const run = (who) => {
    const mk = (side) => (d) => {
      const h = createHands({ sides: [side] });
      d.hands = h;
      return (s, t) => {
        h.advance(t, { [side]: { rods: s.rods[side], behind: behindOf(s, side) } });
        return h.want(side);
      };
    };
    const w = world({ net: { lat: 40, jitter: 4, fifo: true }, hands: [mk('host'), mk('guest')], gap: 0, seed: 9 });
    const kicker = w[who];
    // Wait for a ball that lies at the midfield rod of the kicker's side: the serve is rolled to it.
    w.run(() => w.host.link.sure.phase === 'play' && w.guest.link.sure.phase === 'play', 20);
    const s = w.host.link.sure;
    const fwd = who === 'host' ? -1 : 1;
    // Both of the host's copies: the match, and its picture of this moment.
    for (const c of [s, w.host.link.state]) Object.assign(c.ball, { x: 0.12, y: rodY(who, 2) + fwd * 0.034, vx: 0, vy: 0 });
    // The other player lifts the men that stand right in the way: a ball that comes straight back shows nothing.
    const wall = w[who === 'host' ? 'guest' : 'host'];
    wall.hands.down(2, wall.side, 'off', wall.t(), 100, 900, { full: 90, fx: 1, up: -1 });
    for (let i = 1; i <= 20; i++) wall.hands.move(2, wall.t() + i * 10, 100, 900 + i * 4);
    w.run(null, 0.35);
    kicker.hands.down(1, who, 'off', kicker.t(), 100, 900, { full: 90, fx: 1, up: -1 });
    const t0 = w.now + 30;
    const at = { x: s.ball.x, y: s.ball.y };
    const { ball } = kicker.link.sure;
    if (Math.hypot(ball.x - at.x, ball.y - at.y) > 0.002) console.log('     (the two devices have the ball in different places)');
    let i = 0;
    const seen = { host: null, guest: null };
    w.watch = (d) => {
      while (i <= 8 && t0 + i * 8 <= w.now) (kicker.hands.move(1, kicker.t() - (w.now - (t0 + i * 8)), 100, 900 - i * 8), i++);
      const b = d.shown.ball;
      if (seen[d.side] === null && Math.hypot(b.x - at.x, b.y - at.y) > 0.02) seen[d.side] = w.now - t0;
    };
    const from = [w.host.evs.length, w.guest.evs.length];
    w.run(null, 0.25);
    const kicks = [w.host.evs.slice(from[0]), w.guest.evs.slice(from[1])].map((l) => l.filter((e) => e.k === 'man' && e.side === who && e.rod === 2));
    return { seen, kicks };
  };
  const g = run('guest');
  check('the ball is off on the guest’s own screen at once', g.seen.guest !== null && g.seen.guest < 75, `${g.seen.guest && g.seen.guest.toFixed(0)} ms after the finger set out`);
  check('and on the host’s a moment later', g.seen.host !== null && g.seen.host < g.seen.guest + 75, `${g.seen.host && g.seen.host.toFixed(0)} ms`);
  check('each screen sounds the kick once', g.kicks[0].length === 1 && g.kicks[1].length === 1, g.kicks.map((l) => l.length).join(', '));
  check('and as the same kick', g.kicks[0][0] && g.kicks[1][0] && Math.abs(g.kicks[0][0].speed - g.kicks[1][0].speed) < 0.05, g.kicks.map((l) => l[0] && l[0].speed).join(', '));
  const h = run('host');
  check('the host’s own kick the same way', h.seen.host !== null && h.seen.host < 75 && h.kicks[0].length === 1 && h.kicks[1].length === 1, `${h.seen.host && h.seen.host.toFixed(0)} and ${h.seen.guest && h.seen.guest.toFixed(0)} ms`);
}

console.log('\nEach touch is heard once');
{
  const w = world({ net: { lat: 40, jitter: 10 }, levels: ['hard', 'hard'], seed: 11 });
  w.run(w.over, 120);
  const twice = (l) => {
    let n = 0;
    const c = l.filter((e) => ['man', 'wall', 'post', 'stop'].includes(e.k));
    c.forEach((e, i) => c.slice(i + 1, i + 12).forEach((f) => (n += f.at - e.at < 60 && f.k === e.k && f.side === e.side && f.rod === e.rod && f.man === e.man && (f.x === undefined || Math.hypot(f.x - e.x, f.y - e.y) < 0.05) ? 1 : 0)));
    return [n, c.length];
  };
  const [h, hn] = twice(w.host.evs);
  const [g, gn] = twice(w.guest.evs);
  check('no touch twice on either device', h === 0 && g === 0, `${h} of ${hn} on the host, ${g} of ${gn} on the guest`);
  check('and both hear about as many', Math.abs(hn - gn) / hn < 0.15, `${hn} and ${gn}`);
}

console.log('\nA guest that comes late, a link that is cut, a page loaded again');
{
  const w = world({ net: { lat: 20, jitter: 10 }, loading: true, seed: 5, levels: ['hard', 'hard'] });
  w.guest.link.peer(false);
  w.run(null, 6);
  check('the host waits for a guest that is still loading', w.host.link.held && w.host.link.why === 'peer' && w.host.link.sure.n === 0);
  w.guest.link.peer(true, w.guest.t());
  w.run(null, 1);
  check('... and while it has no picture', w.host.link.held && w.host.link.sure.n === 0);
  w.guest.link.setReady(true);
  w.run(null, 3);
  check('then the match begins on both', !w.host.link.held && !w.guest.link.held && w.host.link.sure.n > 0 && w.guest.link.sure.n > 0);
  check('on the host’s table', w.guest.link.sure.gap === 0.08 && w.guest.link.gap === 0.08);
  w.run(() => total(w) >= 2);
  w.run(() => w.host.link.sure.phase === 'play', 20);
  w.run(null, 0.8);
  const score = JSON.stringify(w.host.link.sure.score);
  w.cut();
  w.run(null, 0.1);
  const t = w.host.link.sure.t;
  const shot = { ...w.guest.shown.ball };
  w.run(null, 20);
  check('a cut link freezes the match on both, the score kept', w.host.link.held && w.guest.link.held && w.host.link.sure.t === t && JSON.stringify(w.host.link.sure.score) === score && Math.hypot(w.guest.shown.ball.x - shot.x, w.guest.shown.ball.y - shot.y) < 1e-4);
  w.mend();
  w.run(null, 0.5);
  check('back again: a moment to get ready first', w.host.link.why === 'ready' && w.guest.link.why === 'ready');
  w.run(null, 1.2);
  check('then it goes on', !w.host.link.held && !w.guest.link.held && w.host.link.sure.t > t);
  w.run(() => total(w) >= 4);
  w.reload();
  w.run(null, 4);
  check('a guest whose page was loaded again takes the match up where it was', !w.guest.link.held && total(w) >= 4 && w.same() && w.guest.link.ep === w.host.link.ep && !w.guest.link.cold);
  w.run(w.over);
  w.run(null, 1);
  check('and it ends the same on both', w.over() && w.same(), w.host.link.sure.score.join('-'));
  w.run(null, 3);
  w.reload();
  w.run(null, 2);
  check('one loaded again after the end knows that its tickets were paid', w.guest.link.sure.phase === 'over' && w.guest.link.cold);
  const ep = w.host.link.ep;
  const news = w.guest.news;
  w.guest.link.again(w.guest.t());
  w.run(null, 3);
  check('Play again from the guest: another match, once, on both', w.host.link.ep > ep && w.guest.link.ep === w.host.link.ep && w.guest.news === news + 1 && total(w) === 0 && !w.guest.link.cold, `${w.guest.news - news} beginning`);
  check('the other side is served first this time', w.host.link.sure.server === 'guest' || w.host.link.sure.n > 1);
  w.run(w.over);
  w.run(null, 3);
  w.host.link.again(w.host.t());
  w.run(null, 3);
  check('and from the host', total(w) <= 1 && w.same() && !w.guest.link.held);
}
{
  const w = world({ net: { lat: 30, jitter: 60, drop: 0.3 }, seed: 6, levels: ['hard', 'medium'] });
  const rnd = dice(77);
  let cuts = 0;
  while (!w.over() && cuts < 400) {
    w.run(w.over, 1 + rnd() * 6);
    if (w.over()) break;
    w.cut();
    w.run(null, rnd() * 3);
    w.mend();
    cuts++;
  }
  w.run(null, 2);
  check('a bad link cut again and again: the match still ends the same on both', w.over() && w.same() && w.host.goals.length === total(w), `${cuts} cuts, ${w.host.link.sure.score.join('-')}; the guest was told of ${w.guest.goals.length} of ${w.host.goals.length} goals`);
}
{
  const w = world({ net: { lat: 20 }, seed: 8, levels: ['hard', 'hard'] });
  w.run(null, 5);
  w.guest.asleep = w.guest.gone = true;
  w.run(null, 3);
  const t = w.host.link.sure.t;
  w.run(null, 5);
  check('a guest whose page says nothing more stops the match', w.host.link.held && w.host.link.sure.t === t);
  w.guest.asleep = w.guest.gone = false;
  w.run(null, 3);
  check('and it goes on when the guest is back', !w.host.link.held && w.host.link.sure.t > t);
  w.guest.link.setAway(true, w.guest.t());
  w.run(null, 0.2);
  check('a player who is away stops it at once, on both', w.host.link.held && w.guest.link.held);
  w.guest.link.setAway(false, w.guest.t());
  w.host.link.setStopped(true);
  w.run(null, 1);
  check('so does lining up the seam', w.host.link.why === 'stop' && w.guest.link.why === 'stop');
  w.host.link.setGap(0.12);
  check('a new seam waits for the next match', w.host.link.sure.gap === 0.08);
  w.host.link.setStopped(false);
  w.host.link.again(w.host.t());
  w.run(null, 2);
  check('and is there then, on both', w.host.link.sure.gap === 0.12 && w.guest.link.sure.gap === 0.12);
}
{
  const w = world({ net: { lat: 10 }, seed: 3 });
  w.host.link.setStopped(true);
  w.run(null, 1);
  w.host.link.setGap(0.05);
  w.run(null, 0.5);
  check('before the first serve it counts at once', w.host.link.sure.gap === 0.05 && w.guest.link.sure.gap === 0.05);
}

console.log('\nThe end of a match: both see the card, both are paid, once');
{
  /** A match up to the moment the host has the last goal, which is never told: the link goes down with it. */
  const cutAtTheEnd = (seed) => {
    const w = world({ net: { lat: 40, jitter: 5 }, seed, target: 2, levels: ['easy', 'hard'] });
    w.run(() => w.host.link.sure.phase === 'over', 900);
    w.cut();
    return w;
  };
  const w = cutAtTheEnd(3);
  check('the link goes down with the last goal: the guest has not heard of it', w.host.link.sure.phase === 'over' && w.guest.link.sure.phase !== 'over', `${w.host.link.sure.score.join('-')} and ${w.guest.link.sure.score.join('-')}`);
  w.run(null, 4);
  const ep = w.host.link.ep;
  check('the host has its card, and Play again does nothing', w.host.card && !w.host.link.canAgain && w.host.link.again(w.host.t()) === false && w.host.link.ep === ep);
  w.mend();
  w.run(null, 1);
  check('back again, and still not until the guest has its card', w.guest.link.sure.phase === 'over' && !w.guest.card && !w.host.link.canAgain && !w.host.link.again(w.host.t()));
  w.run(null, 2.5);
  check('the guest has its card too, both are paid once', w.guest.card && w.host.paid === 1 && w.guest.paid === 1);
  check('and now Play again goes', w.host.link.canAgain && w.host.link.again(w.host.t()) === true);
  w.run(null, 1);
  check('on both, and nobody is paid again', w.guest.link.ep === w.host.link.ep && w.host.link.ep > ep && w.host.paid === 1 && w.guest.paid === 1 && w.guest.cards === 1);

  // The guest's page is loaded again: before its card was up it is still owed, after it no more.
  const v = cutAtTheEnd(4);
  v.mend();
  v.run(null, 1);
  v.reload();
  v.run(null, 5);
  check('a guest loaded again before its card was up is paid', v.guest.cards === 1 && v.guest.paid === 1 && !v.guest.link.cold);
  v.reload();
  v.run(null, 5);
  check('one loaded again after it is not paid twice', v.guest.cards === 2 && v.guest.paid === 1 && v.guest.link.cold);
  check('and Play again still goes', v.host.link.canAgain);
}
{
  // The guest asks for a new game in the middle of play, and the match ends by itself before the host hears of it.
  const w = world({ net: { lat: 60 }, seed: 5, target: 2, levels: ['hard', 'easy'] });
  w.run(() => total(w) >= 1);
  const ep = w.host.link.ep;
  w.run(() => w.host.link.sure.phase === 'over', 900);
  w.guest.link.again(w.guest.t()); // to the guest it is still on
  const early = w.guest.link.sure.phase;
  w.run(null, 6);
  check('a new game asked for as the last goal goes in: the card comes, not the new game', early !== 'over' && w.host.link.ep === ep && w.host.card && w.guest.card && w.host.paid === 1 && w.guest.paid === 1);
  w.guest.link.again(w.guest.t());
  w.run(null, 1);
  check('asked for from the card it comes', w.host.link.ep > ep && w.guest.link.ep === w.host.link.ep);
}

console.log('\nFrames of all kinds');
for (const [name, frame] of [['30 a second', 1000 / 30], ['120 a second', 1000 / 120], ['a stall of 150 ms at every one', 150]]) {
  const w = world({ net: { lat: 15, jitter: 10 }, seed: 12, frame, levels: ['hard', 'medium'] });
  w.run(w.over);
  w.run(null, 1);
  check(`${name}: the match ends the same on both`, w.over() && w.same() && w.goals(), w.host.link.sure.score.join('-'));
}

console.log('\nOne device');
{
  const a = botHands('host', 'hard', 1);
  const b = botHands('guest', 'medium', 2);
  const solo = createSolo({ target: 5, hands: (s) => ({ host: a(s), guest: b(s) }) });
  let t = 0;
  let goals = 0;
  while (solo.state.phase !== 'over' && t < 1.5e6) goals += solo.frame((t += 16.7), false).filter((e) => e.k === 'goal').length;
  check('a match alone ends', solo.state.phase === 'over' && goals === solo.state.score[0] + solo.state.score[1], solo.state.score.join('-'));
  solo.again();
  check('another one serves the other side first', solo.state.phase === 'serve' && solo.state.server === 'guest' && solo.state.score.join('-') === '0-0');
  const at = solo.state.t;
  for (let i = 0; i < 60; i++) solo.frame((t += 16.7), true);
  check('held, nothing moves', solo.state.t === at);
}

{
  const w = world({ net: { lat: 40 }, seed: 2, levels: ['hard', 'hard'] });
  const t0 = performance.now();
  let frames = 0;
  w.watch = () => frames++;
  w.run(w.over, 60);
  console.log(`\nAbout ${((performance.now() - t0) / frames).toFixed(2)} ms a frame here at 40 ms each way; the longest message ${w.most} bytes; ${(w.bytes.host / w.msgs.host).toFixed(0)} from the host and ${(w.bytes.guest / w.msgs.guest).toFixed(0)} from the guest on average.`);
}
console.log(`\n${checks - failures} of ${checks} checks passed.`);
process.exit(failures ? 1 : 0);
