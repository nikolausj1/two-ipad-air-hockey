// The scene contract of Skee Ball's Overhead view (docs/rec-room/CONTRACT-scenes.md sections 9.2 and 9.6), under
// plain node: who decides the scene, what carries it, and the sun's double pay. The pictures are checked by eye with
// public/recroom/dev/alley-cosmic.html.
//   node tools/recroom-alley-cosmic-test.mjs

import { readFileSync, readdirSync } from 'node:fs';
import { createAlleyTable } from '../public/recroom/games/alley/table.js';
import { createSim } from '../public/recroom/games/alley/sim.js';
import { createMatch, pocketValue, SUN_TIMES } from '../public/recroom/games/alley/rules.js';
import { LOOKS, COSMIC_MOTION } from '../public/recroom/games/alley/theme.js';
import { sanitizeTuning } from '../public/recroom/games/alley/tuning.js';

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) pass++;
  else fail++;
  if (!ok) console.log(`FAIL ${name} ${detail}`);
}

const cfg = { W: 820, H: 1180, G: 83 };
const tuning = sanitizeTuning(null);

function rig(mode, look, extra = {}) {
  const r = { now: 0, sent: [], events: [] };
  r.table = createAlleyTable({
    mode, cfg, tuning, look, view: { w: 820, h: 1180 }, now: () => r.now, rtt: () => 20, peerPresent: () => true,
    random: () => 0, // the host rolls first
    send: (m) => (r.sent.push(JSON.parse(JSON.stringify(m))), true),
    on: (type, data) => r.events.push({ type, ...data }),
    ...extra,
  });
  return r;
}
function step(rs, ms) {
  for (let t = 0; t < ms; t += 1000 / 60) {
    for (const r of rs) {
      r.now += 1000 / 60;
      r.table.tick(r.now);
    }
    if (rs.length === 2) pump(rs);
  }
}
function pump([h, g]) {
  for (let n = 0; n < 20 && (h.sent.length || g.sent.length); n++) {
    for (const m of h.sent.splice(0)) g.table.onMessage(m);
    for (const m of g.sent.splice(0)) h.table.onMessage(m);
  }
}

// A roll that drops in each pocket, found with the game's own sim.
const probe = createSim(cfg, tuning);
const shots = {};
{
  const g = probe.geo;
  for (let v = 1200; v < 3400; v += 40) for (let x = -520; x <= 520; x += 40) {
    if (shots[100] && shots[50] && shots[20]) break;
    const s = createSim(cfg, tuning);
    const shot = { x: g.homeX, y: g.nearFoulY + g.r, vx: x * g.s, vy: -v * g.s };
    s.shoot(shot);
    for (let i = 0; i < 1200 && s.moving; i++) for (const e of s.step()) if (e.type === 'score' && !shots[e.value]) shots[e.value] = shot;
  }
}
// Out of the way of the ball that follows it.
const soft = { x: shots[100] && shots[100].vx < 0 ? probe.geo.x1 - 1.2 * probe.geo.r : probe.geo.x0 + 1.2 * probe.geo.r, y: probe.geo.nearFoulY + probe.geo.r, vx: 0, vy: -700 * probe.geo.s };
check('the probe finds a 100', !!shots[100], Object.keys(shots).join());

const prep = (r) => {
  r.table.coin();
  r.table.rack(9);
};
const roll = (r, shot, rs) => {
  const b = r.table.roll(shot);
  step(rs || [r], 6000);
  return b;
};

// --- names and defaults
check('two looks, Classic first', LOOKS.length === 2 && LOOKS[0] === 'Classic' && LOOKS[1] === 'Cosmic');
check('the sky moves as shipped', COSMIC_MOTION === 1);
for (const v of [undefined, null, 0, 2, -1, '1', 'Cosmic', NaN]) check(`look ${v} is Classic`, rig('solo', v).table.look === 0);
check('look 1 is Cosmic', rig('solo', 1).table.look === 1);

// --- the pay
check('pocketValue doubles the ninth in Cosmic only', SUN_TIMES === 2 && pocketValue(100, 9, 9, 1) === 200 && pocketValue(100, 9, 9, 0) === 100
  && pocketValue(100, 8, 9, 1) === 100 && pocketValue(100, 1, 1, 1) === 100);
for (const [look, want] of [[1, 200], [0, 100]]) {
  const r = rig('solo', look);
  prep(r);
  let eight = 0;
  for (let i = 0; i < 8; i++) {
    roll(r, shots[100]);
    eight = r.table.match.scores[0];
    check(`look ${look}: ball ${i + 1} pays once`, eight === (i + 1) * 100, String(eight));
    check(`look ${look}: the pockets' numbers before ball ${i + 2}`, r.table.sunUp === (look === 1 && i === 7));
  }
  r.table.roll(shots[100]);
  check(`look ${look}: while ball 9 rolls`, r.table.sunUp === (look === 1));
  step([r], 6000);
  check(`look ${look}: the ninth ball in the 100 pays ${want}`, r.table.match.scores[0] === 800 + want, String(r.table.match.scores[0]));
  check(`look ${look}: the pockets go back`, r.table.sunUp === false);
  const last = r.events.filter((e) => e.type === 'score').pop();
  check(`look ${look}: the event keeps the pocket and says the pay`, last.value === 100 && last.pays === want);
}
// The scene in force as it drops.
{
  const r = rig('solo', 0);
  prep(r);
  for (let i = 0; i < 8; i++) roll(r, shots[20] || shots[100]);
  const before = r.table.match.scores[0];
  r.table.roll(shots[100]);
  const ball = JSON.stringify(r.table.sim.getState());
  const m = JSON.stringify(r.table.match.getState());
  r.table.setLook(1);
  check('setLook moves nothing and starts nothing again', JSON.stringify(r.table.sim.getState()) === ball && JSON.stringify(r.table.match.getState()) === m && r.table.epoch === 0);
  step([r], 6000);
  check('the scene at the drop decides', r.table.match.scores[0] === before + 200);
}
// A ball that comes back keeps its number: there is one sun.
{
  const r = rig('solo', 1);
  prep(r);
  for (let i = 0; i < 7; i++) roll(r, shots[100]);
  r.table.roll(soft); // ball 8, too soft
  step([r], 100);
  check('ball 9 is next while 8 rolls', r.table.nextNth === 9);
  check('its numbers wait for the moon', r.table.sunUp === false);
  r.table.holdSun(true);
  check('picking the sun up shows them', r.table.sunUp === true);
  r.table.holdSun(false);
  r.table.roll(shots[100]); // ball 9, the sun
  step([r], 9000);
  const back = r.events.some((e) => e.type === 'back');
  check('the soft ball came back', back);
  check('it is still number 8', r.table.nextNth === 8 && r.table.order().join() === '8', r.table.order().join());
  check('the sun paid double', r.table.match.scores[0] === 900, String(r.table.match.scores[0]));
  roll(r, shots[100]);
  check('and the moon once', r.table.match.scores[0] === 1000, String(r.table.match.scores[0]));
}
{
  const m = createMatch({ players: 2 });
  check('a tie-break has one ball', m.game.balls === 9);
}

// --- two devices
function pair(hostLook, guestLook = hostLook) {
  const h = rig('host', hostLook);
  const g = rig('guest', guestLook);
  h.table.sync();
  pump([h, g]);
  return [h, g];
}
{
  const h = rig('host', 1);
  h.table.sync();
  check('the cfg carries the scene', h.sent.find((m) => m.t === 'cfg').look === 1);
}
{
  const [h, g] = pair(1, 0);
  check('a guest starts in the scene of the cfg', g.table.look === 1);
  const rs = [h, g];
  g.table.setLook(0);
  check('a guest only asks', g.table.look === 1 && g.sent.length === 1 && g.sent[0].t === 'look' && g.sent[0].look === 0);
  pump(rs);
  check('the host does it for both', h.table.look === 0 && g.table.look === 0);
  h.sent.length = 0;
  h.table.onMessage({ t: 'look', look: 0 });
  check('the host always answers', h.sent.some((m) => m.t === 'look' && m.look === 0));
  h.sent.length = 0;
  h.table.onMessage({ t: 'look', look: 7 });
  check('an unknown scene is Classic', h.table.look === 0);
  h.table.setLook(1);
  pump(rs);
  check('the host tells the guest', g.table.look === 1);
  // Mid-roll, a guest hears of the scene at once though its cfg waits for an empty table.
  prep(h);
  h.table.roll(shots[100]);
  step(rs, 300);
  h.table.setLook(0);
  pump(rs);
  check('at once, with a ball rolling', g.table.look === 0 && g.table.sim.moving);
}
// A whole game, both seats, then a tie: both devices agree all the way.
{
  const rs = pair(1);
  const [h, g] = rs;
  for (const seat of [0, 1]) {
    const r = seat ? g : h;
    prep(r);
    pump(rs);
    for (let i = 0; i < 9; i++) {
      check(`seat ${seat} ball ${i + 1}: same numbers on both`, h.table.sunUp === g.table.sunUp && h.table.sunUp === (i === 8));
      if (i === 8) {
        r.table.holdSun(true);
        pump(rs);
        check('the hand is known to the other device', g.table.sunUp && h.table.sunUp);
      }
      r.table.roll(shots[100]);
      pump(rs);
      step(rs, i === 8 ? 3000 : 6000);
    }
    check(`seat ${seat}: a perfect game is 1000 on both`, h.table.match.scores[seat] === 1000 && g.table.match.scores[seat] === 1000, `${h.table.match.scores} ${g.table.match.scores}`);
    step(rs, 6000);
  }
  check('level: a tie-break', h.table.match.stage === 'tie' && g.table.match.stage === 'tie');
  check('no doubled numbers for a tie ball', !h.table.sunUp && !g.table.sunUp);
  const r = h.table.match.turn === 0 ? h : g;
  const seat = h.table.match.turn;
  r.table.roll(shots[100]);
  pump(rs);
  step(rs, 3000);
  check('a tie ball pays once', h.table.match.scores[seat] === 1100 && g.table.match.scores[seat] === 1100, String(h.table.match.scores));
}
// A guest that joins late learns which ball is which.
{
  const rs = pair(1);
  prep(rs[0]);
  pump(rs);
  for (let i = 0; i < 8; i++) {
    rs[0].table.roll(shots[100]);
    pump(rs);
    step(rs, 6000);
  }
  rs[0].table.roll(shots[100]);
  rs[0].sent.length = 0;
  step([rs[0]], 200);
  const late = rig('guest', 0);
  rs[0].sent.length = 0;
  rs[0].table.sync();
  const two = [rs[0], late];
  pump(two);
  check('a late guest sees the sun rolling', late.table.look === 1 && late.table.sunUp);
  step(two, 5000);
  check('and pays it double', late.table.match.scores[0] === 1000, String(late.table.match.scores));
}

// --- the files
const dir = new URL('../public/recroom/games/alley/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
const src = (f) => readFileSync(new URL(f, dir), 'utf8');
const cosmic = files.filter((f) => f.startsWith('cosmic'));
check('the Cosmic modules are here', cosmic.length === 6, cosmic.join());
for (const f of files) {
  const from = [...src(f).matchAll(/^(?:import|export)[^;]*?from '([^']+)'/gm)].map((m) => m[1]);
  check(`${f}: nothing from another game`, from.every((p) => !/^\.\.\/(?!\.\.)/.test(p) && !p.includes('/games/')), from.join());
  if (!f.startsWith('cosmic')) check(`${f}: loads no Cosmic module ahead of time`, !from.some((p) => p.includes('cosmic')), from.join());
}
check('Cosmic loads on demand', /import\('\.\/cosmic\.js'\)/.test(src('play.js')));

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
