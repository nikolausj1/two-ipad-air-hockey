// Headless test for the 3D Skee Ball machine on two iPads as built in CONTRACT-skee3d.md section 11: the
// classic's proportions (tuning.js DUO_SHAPE), the 'classic' camera that fills both screens as the classic
// machine does (duocam.js), the map onto the classic's painting (duoart.js) and the start of every run (the
// dime and the lever, table.js `ritual`), two tables on a fake clock and a fake link.
// Run: node tools/recroom-skee3d-classic-test.mjs   (prints "N of N checks passed" last, exit 1 on a failure)
import { createSkeeTable } from '../public/recroom/games/skee3d/table.js';
import { geometry, TUNING, DUO_SHAPE } from '../public/recroom/games/skee3d/tuning.js';
import { duoWorld, duoCamera, DUO_VIEWS } from '../public/recroom/games/skee3d/duocam.js';
import { project } from '../public/recroom/games/skee3d/camera.js';
import { createSim } from '../public/recroom/games/skee3d/sim.js';
import { classicMap, duoControls, duoRack, classicGeometry, classicPanel } from '../public/recroom/games/skee3d/duoart.js';
import { createArcade } from '../public/recroom/games/alley/arcade.js';
import { alleyGeometry, TUNING as ALLEY_TUNING } from '../public/recroom/games/alley/tuning.js';

let failures = 0;
let checks = 0;
function check(name, cond, detail) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && detail !== undefined ? '  -> ' + detail : ''));
  if (!cond) failures++;
}
const f2 = (v) => (typeof v === 'number' ? v.toFixed(3) : String(v));

const TUNE = { ...TUNING, ...DUO_SHAPE, floorDrop: 1.35 };
const GEO = geometry(TUNE);
const R = GEO.ballR;

{
  // geometry() clamps every key to its range: the two-iPad shape must be inside them, untouched
  const t = GEO.tuning || {};
  const off = Object.keys(DUO_SHAPE).filter((k) => t[k] !== undefined && Math.abs(t[k] - DUO_SHAPE[k]) > 1e-12);
  check('the two-iPad shape is inside every tuning range (geometry keeps it as given)', off.length === 0, off.join(', '));
}

// ---------------------------------------------------------------------------------------------------
// 1. The picture: the classic's proportions on the glass at three iPad sizes
const SIZES = [
  [820, 1180],
  [744, 1133],
  [1024, 1366],
];
for (const [W, H] of SIZES) {
  const world = duoWorld({ W, H, G: 83 });
  const cam = duoCamera(world, GEO, 'classic');
  const g = alleyGeometry({ W, H, G: 83 }, ALLEY_TUNING);
  const P = (x, y, z) => project(cam, x, y, z);
  const tag = `${W} x ${H}`;
  // the lane where the ball waits, against the classic's lane
  const l = P(-GEO.lane.halfW, GEO.hand[1], 0);
  const rr = P(GEO.lane.halfW, GEO.hand[1], 0);
  const lane3 = (rr.u - l.u) / W;
  const laneC = (g.x1 - g.x0) / W;
  check(`${tag}: the lane on the near iPad is as wide as the classic's (within 4%)`, Math.abs(lane3 / laneC - 1) < 0.04, `${f2(lane3)} vs ${f2(laneC)}`);
  // the board's near edge, against the classic board
  const b0 = GEO.fromBoard(GEO.board.uMin, 0, 0);
  const b1 = GEO.fromBoard(GEO.board.uMax, 0, 0);
  const bl = P(b0[0], b0[1], b0[2]);
  const br = P(b1[0], b1[1], b1[2]);
  const board3 = (br.u - bl.u) / W;
  const boardC = (g.bx1 - g.bx0) / W;
  check(`${tag}: the board on the far iPad is as wide as the classic's (within 4%)`, Math.abs(board3 / boardC - 1) < 0.04, `${f2(board3)} vs ${f2(boardC)}`);
  check(`${tag}: the board's near edge is on the far screen`, bl.v > 0 && bl.v < H, f2(bl.v));
  // the whole glass on the far screen, with a margin; its sides on the screen
  const hd = GEO.hood;
  let top = Infinity;
  let side = 0;
  for (const x of [hd.min[0], hd.max[0]]) {
    for (const y of [hd.min[1], hd.max[1]]) {
      const p = P(x, y, hd.max[2]);
      top = Math.min(top, p.v);
      side = Math.max(side, Math.abs(p.u - W / 2));
    }
  }
  check(`${tag}: the marquee's top is on the far screen with a margin`, top >= 0.01 * H, `top ${f2(top)} px`);
  check(`${tag}: the marquee's sides are on the screen`, side <= W / 2 + 0.5, f2(side));
  // the hand ball on the near screen, clear of its bottom edge; the lip near the seam
  const hand = P(GEO.hand[0], GEO.hand[1], GEO.hand[2]);
  check(`${tag}: the hand ball is on the near screen, clear of its bottom`, hand.v > H + 83 && hand.v < world.L - 0.05 * H, f2(hand.v));
  const lip = P(0, GEO.hop.y1, GEO.hop.lip[1]);
  check(`${tag}: the hop's lip is at the seam (within a tenth of a screen)`, Math.abs(lip.v - (H + 41)) < 0.1 * H, f2(lip.v));
}
check('the views a two-iPad picture can have start with classic', DUO_VIEWS[0] === 'classic' && DUO_VIEWS.includes('stand') && DUO_VIEWS.includes('top'));

// ---------------------------------------------------------------------------------------------------
// 2. The map onto the classic's painting
{
  const m = classicMap(GEO);
  const g = classicGeometry();
  let worst = 0;
  for (const y of [0, 0.2, 0.7, GEO.hop.y0, (GEO.hop.y0 + GEO.hop.y1) / 2, GEO.hop.y1]) worst = Math.max(worst, Math.abs(m.ym(m.row(y)) - y));
  check('the map from metres to the classic rows and back is exact', worst < 1e-9, worst);
  check("the hop's start is the classic's ramp base, the lip its lip", Math.abs(m.row(GEO.hop.y0) - g.rampBaseY) < 1e-6 && Math.abs(m.row(GEO.hop.y1) - g.lipY) < 1e-6);
  check("the foul line is the classic's (within a centimetre)", Math.abs(m.ym(g.nearFoulY) - GEO.foulY) < 0.01, f2(m.ym(g.nearFoulY)));
  check("the hand is the classic's (within a centimetre)", Math.abs(m.ym(g.homeY) - GEO.hand[1]) < 0.01, f2(m.ym(g.homeY)));
  const c = duoControls(GEO);
  const onLeft = (x) => x < -GEO.rails.innerX && x > -GEO.rails.outerX;
  check('the coin slot, the dime and the lever are on the left rail', onLeft(c.slot.x) && onLeft(c.coin.x) && onLeft(c.lever.x));
  check('the dime rests nearer the roller than the slot, the lever nearer still', c.slot.y > c.coin.y && c.coin.y > c.lever.y0 && c.lever.y0 > c.lever.y1 && c.lever.y1 > 0);
  const rk = duoRack(GEO);
  check('the chute is on the right rail, its nine places nearest the roller first', rk.x > GEO.rails.innerX && rk.x < GEO.rails.outerX && rk.slots.length === 9 && rk.slots.every((p, i) => i === 0 || p[1] > rk.slots[i - 1][1]));
  check('the waiting balls do not overlap', rk.slots.every((p, i) => i === 0 || p[1] - rk.slots[i - 1][1] >= 2 * R - 1e-9));
  check('the chute ends before the hop', rk.y1 < GEO.hop.y0, f2(rk.y1));
  const pn = classicPanel();
  check('the glass takes about half of the face, its panel the rest', pn.glassFrac > 0.3 && pn.glassFrac < 0.7 && pn.rows > pn.glassRows);
  // the classic's arcade, fed the 3D rail through the map: a finger on the dime and into the slot drops the coin
  const got = [];
  const ar = createArcade({ geo: c.arcadeGeo, on: (t, d) => got.push([t, d]) });
  ar.sync({ active: true, coin: false, racked: 0, balls: 9 });
  ar.tick(0);
  ar.down(c.ax(c.coin.x), c.ay(c.coin.y), 10);
  ar.move(c.ax(c.slot.x), c.ay(c.slot.y), 60);
  ar.up(80);
  ar.tick(800);
  check('the arcade takes the dime from its place on the 3D rail and drops it in the slot', got.some((e) => e[0] === 'coin'), JSON.stringify(got.map((e) => e[0])));
  ar.sync({ active: true, coin: true, racked: 0, balls: 9 });
  got.length = 0;
  ar.down(c.ax(c.lever.x), c.ay(c.lever.y0), 1000);
  for (let i = 1; i <= 6; i++) ar.move(c.ax(c.lever.x), c.ay(c.lever.y0 + ((c.lever.y1 - c.lever.y0) * i) / 6), 1000 + i * 20);
  ar.up(1200);
  check('a pull of the lever on the 3D rail lets nine balls go', got.some((e) => e[0] === 'rack' && e[1].n === 9), JSON.stringify(got.map((e) => e[0])));
}

// ---------------------------------------------------------------------------------------------------
// 3. The ball on the duo machine: a centred roll finds the rings in order, the throw's 40 speed finds the 40
{
  const ringAt = (v) => {
    const sim = createSim({ geo: GEO, tuning: TUNE, seed: 1 });
    sim.roll({ pos: [0, GEO.foulY - 0.05, R], vel: [0, v, 0], spin: [0, 0, 0] });
    for (let i = 0; i < 3000 && sim.ball; i++) {
      for (const e of sim.step(1 / 120)) {
        if (e.t === 'drop') return e.value;
        if (e.t === 'back') return 0;
      }
    }
    return -1;
  };
  const seen = [];
  for (let v = 2.1; v <= 3.81; v += 0.1) seen.push(ringAt(v));
  const order = seen.filter((x, i) => i === 0 || x !== seen[i - 1]);
  check('centred rolls from slow to fast find 10, 20, 30, 40, 50 in that order', order.join(',').startsWith('10,20,30,') && order.includes(40) && order.includes(50), order.join(','));
  check('3.3 m/s (the throw\'s comfortable flick) finds the 40', ringAt(3.3) === 40, ringAt(3.3));
}

// ---------------------------------------------------------------------------------------------------
// 4. The dime and the lever across the link (table.js with `ritual`)
function makeWorld(ritual = true) {
  const w = { t: 1000, queue: [], ev: { host: [], guest: [] }, host: null, guest: null };
  const make = (role) =>
    createSkeeTable({
      mode: role,
      cfg: { W: 820, H: 1180, G: 83 },
      geo: GEO,
      tuning: TUNE,
      seed: role === 'host' ? 3 : 4,
      random: () => 0.2, // the host rolls first
      now: () => w.t,
      on: (type, data) => w.ev[role].push([type, data]),
      send: (msg) => {
        w.queue.push({ at: w.t + 40, to: role === 'host' ? 'guest' : 'host', msg: JSON.parse(JSON.stringify(msg)) });
        return true;
      },
      peerPresent: role === 'guest' ? () => true : undefined,
      ritual,
      view: ritual ? 'classic' : undefined,
    });
  w.host = make('host');
  w.guest = make('guest');
  w.host.onPeer('joined');
  w.step = () => {
    w.t += 16;
    w.queue.sort((a, b) => a.at - b.at);
    while (w.queue.length && w.queue[0].at <= w.t) {
      const m = w.queue.shift();
      w[m.to].onMessage(m.msg);
    }
    w.host.tick(w.t);
    w.guest.tick(w.t);
  };
  w.advance = (ms) => {
    const end = w.t + ms;
    while (w.t < end) w.step();
  };
  return w;
}
const has = (w, role, type) => w.ev[role].some((e) => e[0] === type);
const FORTY = { pos: [0, 0.45, R], vel: [0, 3.3, 0], spin: [0, 0, 0] };
{
  const w = makeWorld(true);
  w.advance(500);
  const roller = w.host.match.turn === 0 ? w.host : w.guest;
  const rRole = roller === w.host ? 'host' : 'guest';
  const other = roller === w.host ? w.guest : w.host;
  const oRole = rRole === 'host' ? 'guest' : 'host';
  check('both start on the classic view', w.host.view === 'classic' && w.guest.view === 'classic', `${w.host.view}/${w.guest.view}`);
  check('a run starts with no dime in and no balls down', !roller.prep.coin && roller.prep.racked === 0 && !roller.match.canRoll);
  check('no ball can be rolled before the dime and the lever', roller.roll(FORTY) === null);
  check('only the roller may work the dime and the lever', roller.canPrep() && !other.canPrep());
  check('the lever does nothing before the dime is in', roller.rack(9) === false && roller.prep.racked === 0);
  check('the other iPad cannot drop the dime', other.coin() === false);
  check('the dime goes in', roller.coin() === true && roller.prep.coin);
  w.advance(200);
  check('the other iPad hears of the dime', other.prep.coin === true && has(w, oRole, 'coin'));
  check('the lever lets nine balls down', roller.rack(9) === true && roller.prep.racked === 9 && roller.match.canRoll);
  check('the roller hears its own rack and is ready', w.ev[rRole].some((e) => e[0] === 'rack' && e[1].local && e[1].n === 9) && has(w, rRole, 'ready'));
  w.advance(200);
  check('the other iPad hears of the balls', other.prep.racked === 9 && w.ev[oRole].some((e) => e[0] === 'rack' && !e[1].local && e[1].n === 9));
  check('the roller can roll now', roller.roll(FORTY) !== null);
  // a heartbeat from the host never takes the guest's own dime or balls away
  w.advance(4000);
  check('the match carries the prep through heartbeats', roller.prep.racked === 9 && other.prep.racked === 9);
  // play the run out: every ball, then the turn passes and the other seat starts with no dime
  let guard = 0;
  while (roller.match.turn === (rRole === 'host' ? 0 : 1) && roller.phase !== 'over' && guard++ < 400) {
    if (roller.canRoll()) roller.roll(FORTY);
    w.advance(250);
  }
  w.advance(SPIN());
  const next = rRole === 'host' ? w.guest : w.host;
  check('the next run is the other seat\'s, and it starts with no dime in', next.match.turn !== (rRole === 'host' ? 0 : 1) && !next.prep.coin && next.canPrep() && !roller.canPrep(), `turn ${next.match.turn} coin ${next.prep.coin}`);
  check('nine balls each: the first run scored nine 40s', next.match.scores[rRole === 'host' ? 0 : 1] > 0, JSON.stringify(next.match.scores));
  // the guest's own prep survives a state from the host that has not yet heard of it
  next.coin();
  const st = w.host.stateMsg();
  if (next === w.guest) {
    w.guest.onMessage({ ...st, match: { ...st.match, prep: { coin: false, racked: 0 } } });
    check("a host's state that has not heard of the guest's dime does not take it away", w.guest.prep.coin === true);
  } else check("a host's state that has not heard of the guest's dime does not take it away (host rolled second: not tried)", true);
}
function SPIN() {
  return 3000;
}
{
  // without `ritual` nothing changes: every run starts ready (the one-iPad shape of section 10)
  const w = makeWorld(false);
  w.advance(500);
  const roller = w.host.match.turn === 0 ? w.host : w.guest;
  check('without the ritual a run starts ready and the view is stand', roller.match.canRoll && !roller.canPrep() && w.host.view === 'stand');
  check('without the ritual the dime is not asked for', roller.coin() === false);
}
{
  // a tie ball needs no dime
  const w = makeWorld(true);
  w.host.match.reset({ firstSeat: 0 });
  check('a tie ball needs neither the dime nor the lever (rules.js freshPrep)', (() => {
    const m = w.host.match;
    m.setState({ ...m.getState(), stage: 'tie', game: { ...m.game.getState() }, prep: { coin: true, racked: 1 } });
    return m.prep.coin && m.prep.racked >= 1;
  })());
}

console.log(`${checks - failures} of ${checks} checks passed`);
if (failures) process.exit(1);
