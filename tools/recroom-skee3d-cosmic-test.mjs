// Headless test for the 3D Skee Ball machine's scenes (docs/rec-room/CONTRACT-scenes.md section 9): the names, one
// scene for two iPads, the sun's double, the light effects, and that Classic loads nothing of Cosmic.
// Run: node tools/recroom-skee3d-cosmic-test.mjs   (prints "N of N checks passed" last, exit 1 on a failure)
import { readFileSync, readdirSync } from 'node:fs';
import { createSkeeTable } from '../public/recroom/games/skee3d/table.js';
import { geometry } from '../public/recroom/games/skee3d/tuning.js';
import { LOOKS, COSMIC_MOTION, cleanLook, RING_NEON } from '../public/recroom/games/skee3d/theme.js';
import { createGame, readBest, saveBest, forgetMemBest } from '../public/recroom/games/skee3d/rules.js';
import { pocketValue } from '../public/recroom/games/alley/rules.js';
import { createFx, LIFE, TRAIL_N } from '../public/recroom/games/skee3d/cosmic-fx.js';
import { MOONS, SUN, ballKind } from '../public/recroom/games/skee3d/cosmic-balls.js';

let failures = 0;
let checks = 0;
function check(name, cond, detail) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && detail !== undefined ? '  -> ' + JSON.stringify(detail) : ''));
  if (!cond) failures++;
}

const GEO = geometry();
const FORTY = { pos: [0, 0.45, GEO.ballR], vel: [0, 3.3, 0], spin: [0, 0, 0] };

/** A host and a guest, 30 ms apart, on a fake clock. */
function world(look) {
  const w = { t: 1000, q: [], sent: [], ev: { host: [], guest: [] } };
  const make = (role, lk) => createSkeeTable({
    mode: role, cfg: { W: 820, H: 1180, G: 83 }, geo: GEO, tuning: GEO.tuning, seed: 5, random: () => 0.1, look: lk,
    now: () => w.t,
    on: (type, data) => w.ev[role].push([type, data]),
    send: (m) => { const msg = JSON.parse(JSON.stringify(m)); w.sent.push({ from: role, msg }); w.q.push({ at: w.t + 30, to: role === 'host' ? 'guest' : 'host', msg }); return true; },
    rtt: () => 60, peerPresent: () => true,
  });
  w.host = make('host', look);
  w.guest = make('guest', 0);
  w.host.onPeer('joined');
  w.step = (ms) => {
    for (const end = w.t + ms; w.t < end;) {
      w.t += 16;
      const due = w.q.filter((m) => m.at <= w.t);
      w.q = w.q.filter((m) => m.at > w.t);
      for (const m of due) w[m.to].onMessage(m.msg);
      w.host.tick(w.t);
      w.guest.tick(w.t);
    }
  };
  w.step(400);
  return w;
}
/** Roll until ball `n` of the innings has dropped. */
function rollTo(w, n) {
  for (let i = 0; i < 4000 && w.host.match.game.dropped < n && w.host.phase !== 'over'; i++) {
    const p = w.host.match.turn === 0 ? w.host : w.guest;
    if (p.canRoll()) p.roll(FORTY);
    w.step(48);
  }
  w.step(200);
}

// ---- names ----
check('two scenes, Classic first', LOOKS.join() === 'Classic,Cosmic' && COSMIC_MOTION === 1, LOOKS);
check('anything but 1 is Classic', [undefined, null, 0, 2, -1, '1', NaN, true].every((v) => cleanLook(v) === 0) && cleanLook(1) === 1);
check('every ring has its neon', GEO.rings.every((q) => RING_NEON[q.value]));
check('eight moons and a sun, by ball id', MOONS.length === 9 && SUN === 8 && ballKind(8) === 8 && ballKind(17) === 8 && ballKind(0) === 0);

// ---- Classic loads nothing of it ----
{
  const dir = new URL('../public/recroom/games/skee3d/', import.meta.url);
  const bad = readdirSync(dir).filter((f) => f.endsWith('.js') && !f.startsWith('cosmic')).filter((f) => /^\s*(import|export)[^;]*from\s+'\.\/cosmic/m.test(readFileSync(new URL(f, dir), 'utf8')));
  check('no Classic module imports a Cosmic one', bad.length === 0, bad);
  check('view.js brings it in on demand', /import\('\.\/cosmic-view\.js'\)/.test(readFileSync(new URL('view.js', dir), 'utf8')));
}

// ---- one iPad: the sun's double ----
{
  const run = (look, last) => {
    const g = createGame();
    for (let n = 1; n <= 9; n++) { g.onRoll(); const v = n === 9 ? last : 40; g.onDrop(v, pocketValue(v, n, g.balls, look)); }
    return g;
  };
  check('Cosmic: the ninth ball in the 100 pays 200', run(1, 100).score === 8 * 40 + 200, run(1, 100).score);
  check('Classic: the ninth ball in the 100 pays 100', run(0, 100).score === 8 * 40 + 100, run(0, 100).score);
  check('Cosmic: the ninth ball in the 10 pays 20', run(1, 10).score === 8 * 40 + 20);
  check('a 20 the sun is paid 40 for is no part of a hot hand', run(1, 20).run === 0 && run(1, 40).run === 9);
  const g = createGame();
  for (let n = 1; n <= 9; n++) { g.onRoll(); g.onDrop(100, pocketValue(100, n, 9, 1)); }
  check('nine 100s in Cosmic are 1000', g.score === 1000);
  const m = new Map();
  const store = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  forgetMemBest();
  check('and that best is kept whole', saveBest(1000, store) && readBest(store) === 1000);
  forgetMemBest();
}

// ---- two iPads: one scene ----
{
  const w = world(0);
  check('both start in Classic', w.host.look === 0 && w.guest.look === 0);
  rollTo(w, 2);
  const before = JSON.stringify(w.host.match.getState());
  w.guest.setLook(1);
  check('a guest asks, and does not decide', w.guest.look === 0 && w.sent.some((s) => s.from === 'guest' && s.msg.t === 'look' && s.msg.look === 1));
  w.step(200);
  check('the host applies it and tells both', w.host.look === 1 && w.guest.look === 1);
  check('each runner hears of it once', ['host', 'guest'].every((r) => w.ev[r].filter((e) => e[0] === 'look').length === 1));
  check('nothing in the match changed', JSON.stringify(w.host.match.getState()) === before);
  check('cfg and state carry the scene', w.sent.some((s) => s.msg.t === 'cfg' && s.msg.look === 1) && w.sent.some((s) => s.msg.t === 'state' && s.msg.look === 1));
  w.host.setLook(0);
  w.step(200);
  check('the host changes it back, mid-game', w.host.look === 0 && w.guest.look === 0);
  w.host.onMessage({ t: 'look', look: 7 });
  w.guest.setLook(5);
  w.step(100);
  check('an unknown scene is ignored', w.host.look === 0 && w.guest.look === 0);
}
for (const look of [1, 0]) {
  const name = LOOKS[look];
  const w = world(look);
  check(`${name}: a guest that joins has the host's scene`, w.guest.look === look);
  rollTo(w, 8);
  const eight = w.host.match.scores.slice();
  const first = w.host.match.turn;
  rollTo(w, 9);
  const drops = (r) => w.ev[r].filter((e) => e[0] === 'drop').map((e) => e[1]);
  const nine = drops('host')[8];
  const gain = w.host.match.scores[first] - eight[first];
  check(`${name}: the ninth ball adds ${look ? 'twice its pocket' : 'its pocket'}`, nine && gain === nine.value * (look ? 2 : 1) && nine.pays === gain, { gain, nine });
  check(`${name}: the eight before it added theirs`, eight[first] === drops('host').slice(0, 8).reduce((a, d) => a + d.value, 0) && drops('host').slice(0, 8).every((d) => d.pays === d.value));
  check(`${name}: both iPads show the same number and total`, drops('guest')[8] && drops('guest')[8].pays === gain && w.guest.match.scores[first] === w.host.match.scores[first], drops('guest')[8]);
  // the other seat's nine, so that the guest rolls (or watches) too
  w.step(4000);
  const second = w.host.match.turn;
  rollTo(w, 9);
  w.step(400);
  const g9 = drops('guest').slice(9, 18), h9 = drops('host').slice(9, 18);
  check(`${name}: the other seat's ninth too, whoever rolls`, second !== first && h9.length === 9 && g9.length === 9 && g9[8].pays === h9[8].pays && h9[8].pays === h9[8].value * (look ? 2 : 1), { second, n: [g9.length, h9.length] });
}

// ---- the light the balls leave ----
{
  const fx = createFx();
  const b = { p: [0, 0, 0.04], wood: 0 };
  let t = 10;
  for (let i = 0; i < 90; i++) { t += 1 / 60; b.p = [0, i * 0.05, 0.04]; fx.watch(t, [b]); }
  const tr = fx.trails.find((s) => s.wood === 0);
  check('a rolling ball has a trail, newest point first, never too long', tr.n > 5 && tr.n <= TRAIL_N && tr.p[1] > tr.p[4]);
  for (let i = 0; i < 60; i++) { t += 1 / 60; fx.watch(t, [b]); }
  check('a ball that lies still has none', tr.n === 0);
  b.p = [0, 0.2, 0.04];
  fx.watch((t += 1 / 60), [b]);
  check('a ball put back in the hand draws no line', tr.n === 0);
  const seen = [];
  fx.drop(t, { at: [0, 3, 0.2], ring: 2, value: 40, wood: 1 });
  fx.drop(t, { at: [0, 3, 0.2], ring: 5, value: 100, wood: 2 });
  const out = [0, 0, 0, 0];
  check('only the sun leaves its light in a pocket', fx.ember(t + 0.2, out)[3] === 0);
  fx.drop(t, { at: [0, 3, 0.2], ring: 0, value: 10, wood: 8 });
  fx.each(t + 0.1, (f) => seen.push(f.kind));
  check('a ring, a burst for a 100, the largest for the sun', seen.join() === 'ring,burst,nova' && LIFE.nova > LIFE.burst && LIFE.burst > LIFE.ring, seen);
  check('its light glows and goes out', fx.ember(t + 0.2, out)[3] > 0.5 && fx.ember(t + 3, out)[3] === 0);
  fx.clear();
  check('a new game starts clean', !fx.busy && fx.trails.every((s) => s.n === 0));
}

console.log(`${checks - failures} of ${checks} checks passed`);
if (failures) process.exit(1);
