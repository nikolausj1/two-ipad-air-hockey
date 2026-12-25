// Headless test for Cornhole's Far view (CONTRACT-cornhole "As built: the Far view"): the board
// stands farther down the yard, the picture fits the numbers we promised at three iPad sizes, the
// same flick plays about as it does in Classic, the breeze pushes about as far across the board,
// two iPads agree on the view and either may change it, an old saved tuning still loads as
// Classic, and Classic's own numbers are untouched. The computer's rates in Far are checked by
// `node tools/recroom-cornhole-bot-test.mjs --far` (slow, so not run here).
// Run: node tools/recroom-cornhole-far-test.mjs   (exit 1 on a failure)
import { TUNING, WORLD, FAR, sanitizeTuning, yardGeometry, farShift, isFar } from '../public/recroom/games/cornhole/tuning.js';
import { makeCamera, handZone, project, soloWorld } from '../public/recroom/games/cornhole/camera.js';
import { createThrow, launch } from '../public/recroom/games/cornhole/throw.js';
import { createSim } from '../public/recroom/games/cornhole/sim.js';
import { createCornholeTable } from '../public/recroom/games/cornhole/table.js';
import { keepOutFor } from '../public/recroom/games/cornhole/keepout.js';

let failures = 0;
let checks = 0;
function check(name, cond, detail) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && detail !== undefined ? '  -> ' + detail : ''));
  if (!cond) failures++;
}
const f2 = (v) => v.toFixed(2);
const f1 = (v) => v.toFixed(1);
const J = (v) => JSON.stringify(v);

const CLASSIC = sanitizeTuning(TUNING);
const FARV = sanitizeTuning({ ...TUNING, view: 1 });

// ---- the tuning: the view is carried, old saves load as Classic ------------------------------
{
  const old = { ...TUNING };
  delete old.view;
  check('an old saved tuning (no view) loads as Classic', sanitizeTuning(old).view === 0);
  check('a strange view loads as Classic', sanitizeTuning({ ...TUNING, view: 7 }).view === 0 && sanitizeTuning({ ...TUNING, view: -1 }).view === 0);
  check('view 1 is kept', FARV.view === 1 && isFar(FARV) && !isFar(CLASSIC));
  check('Classic has no shift', farShift(CLASSIC) === 0 && yardGeometry(CLASSIC).shift === 0);
}

// ---- the yard: the board moved back, nothing else -------------------------------------------
{
  const c = yardGeometry(CLASSIC), f = yardGeometry(FARV);
  const S = FAR.boardFrontY - WORLD.boardFrontY;
  check(`Classic's board front is still ${WORLD.boardFrontY} m`, c.boardY0 === WORLD.boardFrontY, c.boardY0);
  check(`Far's board front is ${FAR.boardFrontY} m (${f2(S)} m farther)`, Math.abs(f.boardY0 - FAR.boardFrontY) < 1e-9, f.boardY0);
  check('the whole board and its hole moved by the same amount', Math.abs(f.boardY1 - c.boardY1 - S) < 1e-9 && Math.abs(f.holeY - c.holeY - S) < 1e-9 && Math.abs(f.holeZ - c.holeZ) < 1e-9);
  check('the board itself is the same size and slope', f.boardZ0 === c.boardZ0 && f.boardZ1 === c.boardZ1 && f.holeR === c.holeR && f.boardX1 === c.boardX1);
}

// ---- the picture: two iPads at three sizes, one iPad, and a phone ----------------------------
function fractions(cfg, tune, kind) {
  const cam = makeCamera(cfg, tune, kind);
  const geo = yardGeometry(tune);
  const H = kind === 'duo' ? cfg.H : cam.L;
  const fl = project(cam, geo.boardX0, geo.boardY0, geo.boardZ0), fr = project(cam, geo.boardX1, geo.boardY0, geo.boardZ0);
  const bl = project(cam, geo.boardX0, geo.boardY1, geo.boardZ1), br = project(cam, geo.boardX1, geo.boardY1, geo.boardZ1);
  const foul = project(cam, 0, 0, 0);
  return {
    cam,
    frontW: (fr.u - fl.u) / cfg.W,
    backW: (br.u - bl.u) / cfg.W,
    // duo: the front edge from the seam up the far iPad, the line down the near iPad from the seam
    front: kind === 'duo' ? (cfg.H - fr.v) / cfg.H : fr.v / H,
    foul: kind === 'duo' ? (foul.v - cfg.H - cfg.G) / cfg.H : foul.v / H,
    zone: handZone(cam),
  };
}
for (const [W, H] of [[744, 1133], [820, 1180], [1024, 1366]]) {
  const cfg = { W, H, G: 60 };
  const p = fractions(cfg, FARV, 'duo');
  const c = fractions(cfg, CLASSIC, 'duo');
  console.log(`info ${W}x${H} two iPads: Far board front ${f2(p.frontW)} of the width (Classic ${f2(c.frontW)}), back ${f2(p.backW)}, front ${f2(p.front)} up the far iPad; the line ${f2(p.foul)} down the near iPad (Classic ${f2(c.foul)})`);
  check(`${W}x${H}: the board's front edge is a third of the far iPad (0.30 to 0.40)`, p.frontW >= 0.3 && p.frontW <= 0.4, f2(p.frontW));
  check(`${W}x${H}: the board is clearly smaller than in Classic`, p.frontW < c.frontW * 0.75, `${f2(p.frontW)} vs ${f2(c.frontW)}`);
  check(`${W}x${H}: the board narrows to the back (real depth)`, p.backW < p.frontW * 0.92, `${f2(p.backW)} vs ${f2(p.frontW)}`);
  check(`${W}x${H}: the foul line sits about the middle of the near iPad (0.45 to 0.55)`, p.foul >= 0.45 && p.foul <= 0.55, f2(p.foul));
  check(`${W}x${H}: the bags wait below the line`, p.zone.rackY < 0 && p.zone.holdMinY < 0);
  check(`${W}x${H}: the camera is lower than Classic's`, p.cam.ez < c.cam.ez, `${f2(p.cam.ez)} vs ${f2(c.cam.ez)}`);
}
for (const [name, w, h] of [['one iPad 820x1180', 820, 1180], ['one iPad 1024x1366', 1024, 1366], ['a phone 390x844', 390, 844]]) {
  const cfg = soloWorld(h, w);
  const p = fractions(cfg, FARV, 'solo');
  const c = fractions(cfg, CLASSIC, 'solo');
  console.log(`info ${name}: Far board front ${f2(p.frontW)} of the width (Classic ${f2(c.frontW)}) at ${f2(p.front)} down; the line ${f2(p.foul)} down`);
  check(`${name}: the board is smaller than Classic's but still plain to see (0.15 to 0.4 of the width)`, p.frontW > 0.15 && p.frontW < 0.4 && p.frontW < c.frontW, f2(p.frontW));
  check(`${name}: the line is in the lower part with room for the bags (0.75 to 0.88 down)`, p.foul >= 0.75 && p.foul <= 0.88, f2(p.foul));
  check(`${name}: the board is in the upper half`, p.front > 0.2 && p.front < 0.5, f2(p.front));
}

// ---- the flick: the same finger plays about the same ------------------------------------------
function sweep(tune) {
  const geo = yardGeometry(tune);
  const cam = makeCamera({ W: 820, H: 1180, G: 60 }, tune, 'duo');
  const zone = handZone(cam);
  const sim = createSim(tune);
  const start = project(cam, 0, zone.rackY, geo.handZ);
  const foulV = project(cam, 0, 0, geo.handZ).v;
  const c = { hole: 0, board: 0, ground: 0, n: 0 };
  const slipX = {}; // first landing x by slip, at the middle speed
  for (let sp = 1.5; sp <= 3.01; sp += 0.05) {
    for (const slip of [-0.08, -0.04, 0, 0.04, 0.08]) {
      for (const curl of [0, 0.5, 1]) {
        let shot = null;
        const th = createThrow({ cam, geo, zone, tuning: tune, onShot: (s) => (shot = s) });
        const pxs = (sp * cam.L) / 2;
        th.down(start.u, start.v, 1000);
        let u = start.u, v = start.v, t = 1000;
        for (let i = 1; i <= 14 && th.held; i++) {
          t += 8;
          const k = i > 9 ? 0.25 * curl : 0;
          v -= pxs * 0.008;
          u += (slip + k) * pxs * 0.008;
          if (v < foulV + 10) break;
          th.move(u, v, t);
        }
        if (th.held) th.up(t + 2);
        if (!shot) continue;
        sim.clear();
        const b = sim.throwBag({ ...shot, owner: 0 });
        let n = 0, first = null;
        while (sim.moving && n++ < 5000) {
          const ev = sim.step();
          if (!first && ev.some((e) => e.type === 'land' || e.type === 'hole' || e.type === 'off')) first = sim.centre(b.id);
        }
        const r = sim.results()[0].result;
        c[r === 'hole' ? 'hole' : r === 'board' ? 'board' : 'ground']++;
        c.n++;
        if (curl === 0 && Math.abs(sp - 2.2) < 0.01 && first) slipX[slip] = first.x;
      }
    }
  }
  return { c, slipX };
}
{
  const a = sweep(CLASSIC), b = sweep(FARV);
  const pc = (r, k) => (100 * r.c[k]) / r.c.n;
  console.log(`info flick sweep (${a.c.n} flicks): Classic hole ${f1(pc(a, 'hole'))}%  board ${f1(pc(a, 'board'))}%  ground ${f1(pc(a, 'ground'))}%`);
  console.log(`info flick sweep (${b.c.n} flicks): Far     hole ${f1(pc(b, 'hole'))}%  board ${f1(pc(b, 'board'))}%  ground ${f1(pc(b, 'ground'))}%`);
  for (const k of ['hole', 'board', 'ground']) {
    check(`the same flicks: ${k} in Far within 4 points of Classic`, Math.abs(pc(a, k) - pc(b, k)) <= 4, `${f1(pc(b, k))} vs ${f1(pc(a, k))}`);
  }
  const share = (r) => (r.slipX[0.04] - r.slipX[-0.04]) / 2 / 0.61;
  console.log(`info a slip of 0.04 moves the landing ${f1(100 * share(a))}% of the board's width in Classic, ${f1(100 * share(b))}% in Far`);
  check('the same slip misses by about the same share of the board (within a quarter)', Math.abs(share(b) / share(a) - 1) <= 0.25, `${f2(share(b))} vs ${f2(share(a))}`);
}

// ---- the foul: a slow carry over the line is called where the line is painted ---------------------
for (const [name, tune] of [['Classic', CLASSIC], ['Far', FARV]]) {
  const geo = yardGeometry(tune);
  const cam = makeCamera({ W: 820, H: 1180, G: 60 }, tune, 'duo');
  const zone = handZone(cam);
  let fouledAt = null, shot = null;
  const th = createThrow({ cam, geo, zone, tuning: tune, onShot: (s) => (shot = s), onFoul: () => {} });
  const start = project(cam, 0, zone.rackY, geo.handZ);
  const line = project(cam, 0, 0, 0).v, handLine = project(cam, 0, 0, geo.handZ).v;
  th.down(start.u, start.v, 1000);
  let v = start.v, t = 1000;
  while (th.held && v > handLine - 40) { v -= 6; t += 30; th.move(start.u, v, t); if (!th.held) fouledAt = v; }
  const ok = !shot && fouledAt !== null && (name === 'Far' ? Math.abs(fouledAt - line) <= 8 : Math.abs(fouledAt - handLine) <= 8);
  console.log(`info ${name}: a slow carry is a foul at ${fouledAt === null ? 'nowhere' : f1(fouledAt)} px (the painted line ${f1(line)}, the hand's line ${f1(handLine)})`);
  check(`${name}: carrying the bag slowly over the line is a foul, where the player ${name === 'Far' ? 'sees the line' : 'always met it'}`, ok);
}

// ---- the breeze: a full throw drifts about the same share of the board --------------------------
{
  const drift = (tune) => {
    const geo = yardGeometry(tune);
    const mid = (geo.boardY0 + geo.boardY1) / 2;
    const out = [];
    for (const w of [0, tune.windMax]) {
      const sim = createSim(tune);
      sim.setWind(w);
      const b = sim.throwBag({ ...launch({ x: 0, y: -0.2, range: mid + 0.2, aim: 0, spin: 1, roll: 0.5 }, geo, tune), owner: 0 });
      let n = 0, land = null;
      while (sim.moving && n++ < 3000) {
        const ev = sim.step();
        if (!land && ev.some((e) => ['land', 'hole', 'off'].includes(e.type))) land = { ...sim.centre(b.id), t: n };
      }
      out.push(land);
    }
    return { cm: (out[1].x - out[0].x) * 100, s: out[0].t };
  };
  const a = drift(CLASSIC), b = drift(FARV);
  console.log(`info the strongest breeze moves a throw ${f1(a.cm)} cm in Classic, ${f1(b.cm)} cm in Far (flights of ${a.s} and ${b.s} steps)`);
  check('the breeze moves a Far throw about as far across the board (within 30%)', Math.abs(b.cm / a.cm - 1) <= 0.3, `${f1(b.cm)} vs ${f1(a.cm)}`);
  check('a Far throw flies longer (a real arc across the seam)', b.s > a.s * 1.3);
}

// ---- a Far bag far down the yard is not frozen before it stops ----------------------------------
{
  const geo = yardGeometry(FARV);
  const sim = createSim(FARV);
  const b = sim.throwBag({ ...launch({ x: 0, y: -0.2, range: geo.boardY1 + 0.8, aim: 0, spin: 1, roll: 0.5 }, geo, FARV), owner: 0 });
  let n = 0;
  while (sim.moving && n++ < 5000) sim.step();
  const c = sim.centre(b.id);
  check('a long Far throw lands past the board and lies on the grass', sim.results()[0].result === 'ground' && c.y > geo.boardY1, f2(c.y));
}

// ---- the keep-outs: no bag rests where a thing is drawn, in any scene --------------------------------
{
  const geo = yardGeometry(FARV);
  check('Classic has no keep-outs', keepOutFor(0, yardGeometry(CLASSIC)).length === 0 && keepOutFor(2, yardGeometry(CLASSIC)).length === 0);
  const maxR = FARV.maxRange + farShift(FARV);
  let reachY = -9, reachX = 0;
  for (const [look, name] of [[0, 'Backyard'], [1, 'Beach'], [2, 'Cosmic']]) {
    const boxes = keepOutFor(look, geo);
    const sim = createSim(FARV);
    let n = 0, inside = 0, worst = '';
    for (const wind of [-FARV.windMax, 0, FARV.windMax]) {
      for (const x of [-geo.holdMaxX, 0, geo.holdMaxX]) {
        for (let aim = -0.7; aim <= 0.701; aim += 0.14) {
          for (let range = 1; range <= maxR + 0.01; range += 0.4) {
            sim.clear();
            sim.setWind(wind);
            sim.setKeepOut(boxes);
            const b = sim.throwBag({ ...launch({ x, y: -0.2, range, aim, spin: 1, roll: 0.5 }, geo, FARV), owner: 0 });
            let k = 0;
            while (sim.moving && k++ < 5000) sim.step();
            n++;
            const P = b.p;
            for (let q = 0; q < P.length; q += 3) {
              for (const bx of boxes) {
                if (P[q] > bx[0] + 0.005 && P[q] < bx[1] - 0.005 && P[q + 1] > bx[2] + 0.005 && P[q + 1] < bx[3] - 0.005 && P[q + 2] < bx[4] - 0.005) {
                  inside++;
                  worst = `aim ${f2(aim)} range ${f2(range)} wind ${f2(wind)} box ${bx.map(f2).join(',')}`;
                  q = P.length;
                  break;
                }
              }
            }
            if (look === 0) {
              const c = sim.centre(b.id);
              if (c.y > reachY) reachY = c.y;
              if (Math.abs(c.x) > reachX) reachX = Math.abs(c.x);
            }
          }
        }
      }
    }
    check(`${name}: ${n} hard, wide and long throws, with and without the strongest breeze: no bag rests inside a thing`, inside === 0, `${inside} inside, e.g. ${worst}`);
  }
  console.log(`info Far reach (Backyard): bags come to rest up to ${f2(reachY)} m past the line (the board's back is at ${f2(geo.boardY1)}) and ${f2(reachX)} m to the side`);
}

// ---- two iPads: the view comes from the host, either one may change it ----------------------------
{
  const CFG = { W: 820, H: 1180, G: 60 };
  let t = 0;
  const q = [];
  const ev = { host: [], guest: [] };
  const make = (role, tuning) =>
    createCornholeTable({
      mode: role,
      cfg: { ...CFG },
      tuning,
      view: { w: CFG.W, h: CFG.H },
      players: 2,
      turns: true,
      wind: false,
      random: () => 0.5,
      now: () => t,
      on: (type, data) => ev[role].push([type, data]),
      send: (msg) => (q.push({ to: role === 'host' ? 'guest' : 'host', msg: JSON.parse(J(msg)) }), true),
      rtt: role === 'host' ? () => 80 : undefined,
      peerPresent: role === 'guest' ? () => true : undefined,
    });
  const w = { host: make('host', FARV), guest: make('guest', CLASSIC) };
  const run = (ms) => {
    const end = t + ms;
    while (t < end) {
      t += 16;
      while (q.length) { const m = q.shift(); w[m.to].onMessage(m.msg); }
      w.host.tick(t);
      w.guest.tick(t);
    }
  };
  w.host.onPeer('joined');
  run(500);
  check('the host sends its view in the set-up message', q.length === 0 && w.host.yardView === 1);
  check('the guest takes the view from the host', w.guest.yardView === 1 && w.guest.sim.geo.boardY0 === FAR.boardFrontY, w.guest.yardView);
  // the guest asks for Classic: the host decides, both follow
  ev.host.length = 0;
  w.guest.setYardView(0);
  run(100);
  const asked = ev.host.find((e) => e[0] === 'view');
  check('the guest asks the host with a style message, and the host hears it', !!asked && asked[1].view === 0 && asked[1].asked === true);
  w.host.setYardView(asked ? asked[1].view : 0);
  run(500);
  check('both iPads are back in Classic', w.host.yardView === 0 && w.guest.yardView === 0 && w.guest.sim.geo.boardY0 === WORLD.boardFrontY);
  // the host changes it during a game: a new game starts on both
  w.host.setReady();
  w.guest.setReady();
  run(3000);
  const inGame = w.host.phase;
  w.host.throwBag(launch({ x: 0, y: -0.2, aim: 0, spin: 1, roll: 0.3, range: 1.2 }, w.host.sim.geo, w.host.tuning));
  run(4000);
  const thrownBefore = w.host.match.thrown;
  const epochBefore = w.host.epoch;
  w.host.setYardView(1);
  run(1500);
  check(`a change in a game (${inGame}, ${thrownBefore} thrown) starts a new game in the new view on both`,
    w.host.yardView === 1 && w.guest.yardView === 1 && w.host.epoch > epochBefore && w.guest.epoch === w.host.epoch &&
    w.host.match.thrown === 0 && w.guest.match.thrown === 0 && w.host.sim.bags.length === 0 && w.guest.sim.bags.length === 0,
    `${w.host.phase}/${w.guest.phase} thrown ${w.host.match.thrown} epoch ${epochBefore}->${w.host.epoch}/${w.guest.epoch}`);
  check('the two iPads still agree on the board', J(w.host.sim.geo) === J(w.guest.sim.geo));
  // Cosmic in Far: a long bag lies on the open glass past the board, short of the cabinets, in the same place on both iPads
  w.host.setLook(2);
  run(300);
  for (let k = 0; k < 30 && !w.host.canThrow() && !w.guest.canThrow(); k++) run(500);
  const g = w.host.sim.geo;
  const thrower = w.host.canThrow() ? w.host : w.guest;
  console.log(`info the long Cosmic bag is thrown by the ${thrower === w.host ? 'host' : 'guest'} (phase ${w.host.phase})`);
  thrower.throwBag(launch({ x: 0, y: -0.2, aim: 0.05, spin: 1, roll: 0.3, range: FARV.maxRange + farShift(FARV) }, g, w.host.tuning));
  run(8000);
  const hb = w.host.sim.bags[w.host.sim.bags.length - 1], gb = w.guest.sim.bags[w.guest.sim.bags.length - 1];
  const hc = hb && w.host.sim.centre(hb.id), gc = gb && w.guest.sim.centre(gb.id);
  const cabY = Math.min(...keepOutFor(2, g).map((b) => b[2])); // the nearest cabinet's front
  console.log(`info a long bag in Cosmic rests at y ${hc ? f2(hc.y) : '-'} (the board's back at ${f2(g.boardY1)}, the nearest cabinet's front at ${f2(cabY)})`);
  check('a long bag in Cosmic rests on the open glass past the board and short of the cabinets, the same on both iPads', !!hc && !!gc && hc.y > g.boardY1 && hc.y < cabY && hc.z < 0.06 && J(w.host.sim.getState()) === J(w.guest.sim.getState()));
  check('style messages that pick a bag colour are left alone', w.host.setYardView(1) === true && w.host.yardView === 1);
}

console.log(failures ? `\n${failures} of ${checks} failed` : `\n${checks} of ${checks} ok`);
process.exit(failures ? 1 : 0);
