// Headless test for the styles of hoops on two iPads (CONTRACT-scenes.md section 7, CONTRACT-hoops.md
// section 42): Own hoop, Flat, One view. Plain node, no DOM.
//   - the style names and the toast lines; style switching through the link (host decides, guest asks,
//     `cfg` carries it); what counts as "a game is under way"
//   - Own hoop: the one-iPad camera on both seats, the third score unit
//   - One view: one camera for the whole strip, the same on both iPads; the machine runs straight across
//     the seam for several gaps; the pins hold on several screens; the tray and the hoop are inside their
//     screens; a flick goes the same way as in Flat
// Run: node tools/recroom-hoops-style-test.mjs      (exit 1 on a failure)
import { readFileSync } from 'node:fs';
import { createHoopsTable } from '../public/recroom/games/hoops/table.js';
import { STYLES, STYLE_LABEL, STYLE_DEFAULT, styleLine, TUNING, MACHINE, machineGeometry, floorZ, sanitizeTuning, LOOKS } from '../public/recroom/games/hoops/tuning.js';
import { oneCamera, duoCameras, soloCamera, makeCamera, soloWorld, project, unproject, pictureMatrix, referenceShot } from '../public/recroom/games/hoops/camera.js';
import { warpY, visualGeometry, visualFloorZ } from '../public/recroom/games/hoops/bridge.js';
import { ledLayout } from '../public/recroom/games/hoops/machine.js';
import { createThrow } from '../public/recroom/games/hoops/throw.js';
import { createLane } from '../public/recroom/lane.js';

let failures = 0;
let checks = 0;
function check(cond, msg, detail) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + msg + (!cond && detail !== undefined ? '  -> ' + detail : ''));
  if (!cond) failures++;
}
const J = (v) => JSON.stringify(v);
const geo = machineGeometry();
const near0 = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

// ---------------------------------------------------------------------------------------------
console.log('\nnames, default, lines');
check(J(STYLES) === J(['Own hoop', 'Flat', 'One view']) && STYLE_LABEL === 'Style' && STYLE_DEFAULT === 1, 'STYLES is Own hoop, Flat, One view; the label is Style; the default is Flat');
check(J(LOOKS) === J(['Classic', 'Retro', 'Cosmic']), 'the third scene is called Cosmic');
check(styleLine(2, true) === 'Style: One view, from the next game.' && styleLine(0, false) === 'Style: Own hoop' && styleLine(1, false) === 'Style: Flat' && styleLine(3, false) === '' && styleLine(-1, true) === '' && styleLine(1.5, true) === '', 'styleLine: "Style: <name>, from the next game." during a game, "Style: <name>" between, "" for no style');

// ---------------------------------------------------------------------------------------------
// A host table and a guest table on an instant link, built the way main.js builds them

function world(o = {}) {
  const w = { t: 0, q: [], ev: { host: [], guest: [] }, sent: [], guest: null, pending: { state: null } };
  const cfg = { W: 820, H: 1180, G: 83 };
  const tuning = sanitizeTuning({ ...TUNING });
  function make(role, cfgMsg) {
    return createHoopsTable({
      mode: role,
      cfg: cfgMsg ? { W: cfgMsg.W, H: cfgMsg.H, G: cfgMsg.G } : { ...cfg },
      tuning: cfgMsg ? sanitizeTuning(cfgMsg.tuning) : JSON.parse(J(tuning)),
      look: cfgMsg ? cfgMsg.look : 0,
      style: cfgMsg ? cfgMsg.style : o.style,
      now: () => w.t,
      on: (type, data) => w.ev[role].push([type, data]),
      send: (msg) => {
        const copy = JSON.parse(J(msg));
        w.sent.push({ from: role, msg: copy });
        w.q.push({ to: role === 'host' ? 'guest' : 'host', msg: copy });
        return true;
      },
      rtt: () => 20,
      peerPresent: () => true,
    });
  }
  w.host = make('host');
  w.host.sync();
  w.pump = () => {
    let guard = 0;
    while (w.q.length && guard++ < 10000) {
      const { to, msg } = w.q.shift();
      if (to === 'host') w.host.onMessage(msg);
      else if (w.guest) w.guest.onMessage(msg);
      else if (msg.t === 'state') w.pending.state = msg;
      else if (msg.t === 'cfg') {
        w.guest = make('guest', msg);
        if (w.pending.state) w.guest.applyState(w.pending.state);
      }
    }
  };
  w.advance = (ms) => {
    for (let i = 0; i < ms; i += 8) {
      w.t += 8;
      w.host.tick(w.t);
      if (w.guest) w.guest.tick(w.t);
      w.pump();
    }
  };
  w.pump();
  w.advance(400);
  return w;
}
const msgsOf = (w, from, t) => w.sent.filter((m) => m.from === from && m.msg.t === t);
const evs = (w, role, type) => w.ev[role].filter((e) => e[0] === type);

console.log('\nthe style travels through the link');
{
  const w = world({ style: 2 });
  const cfgs = msgsOf(w, 'host', 'cfg');
  check(cfgs.length >= 1 && cfgs.every((m) => m.msg.style === 2), 'the host\'s cfg message carries style', J(cfgs.map((m) => m.msg.style)));
  check(w.host.style === 2 && w.guest && w.guest.style === 2, 'the guest is built in the host\'s style (its table starts with cfg.style)');
  const d = world({});
  check(d.host.style === STYLE_DEFAULT && d.guest.style === STYLE_DEFAULT && msgsOf(d, 'host', 'cfg').every((m) => m.msg.style === 1), 'with no style given both start on Flat');
  const bad = world({ style: 9 });
  check(bad.host.style === 1, 'a style out of range falls back to Flat');

  // a guest asks, the host decides and tells both
  const before = msgsOf(w, 'host', 'cfg').length;
  const sent = w.guest.askStyle(0);
  w.pump();
  check(sent === true && msgsOf(w, 'guest', 'style').length === 1 && msgsOf(w, 'guest', 'style')[0].msg.style === 0, 'askStyle(0) on the guest sends { t: "style", style: 0 }', J(msgsOf(w, 'guest', 'style')));
  check(w.host.style === 0, 'the host takes it');
  check(msgsOf(w, 'host', 'cfg').length === before + 1 && msgsOf(w, 'host', 'cfg').slice(-1)[0].msg.style === 0, 'the host answers with one cfg that carries the new style');
  check(w.guest.style === 0 && w.host.style === w.guest.style, 'both tables end on the same style');
  check(evs(w, 'host', 'style').length === 1 && evs(w, 'guest', 'style').length === 1 && evs(w, 'guest', 'style')[0][1].style === 0, "both tables fired 'style' once");
  check(w.guest.askStyle(7) === false && w.guest.askStyle(-1) === false && w.guest.setStyle(1) === false && w.host.askStyle(1) === false && w.host.setStyle(3) === false, 'a bad style is refused on both sides; a guest cannot set it and a host does not ask');
  w.host.onMessage({ t: 'style', style: 9 });
  w.pump();
  check(w.host.style === 0, 'a forged style from the guest is ignored');
  const n = msgsOf(w, 'host', 'cfg').length;
  const ok = w.host.setStyle(2);
  w.pump();
  check(ok && w.host.style === 2 && w.guest.style === 2 && msgsOf(w, 'host', 'cfg').length === n + 1, 'the host sets it itself: applied at once, one cfg to the guest');
  const l = world({});
  l.guest.askLook(2);
  l.pump();
  check(l.host.look === 2 && l.guest.look === 2 && l.host.style === 1, 'the scene row still works beside the style row, and one does not move the other');

  // the guest that joins late takes the host's style from the cfg it is built from
  const late = world({ style: 0 });
  late.host.setStyle(2);
  late.pump();
  late.guest = null;
  late.pending.state = null;
  late.host.sync();
  late.pump();
  check(late.guest && late.guest.style === 2, 'a guest that joins later is built in the style the host has now');
}

console.log('\nwhen a style shows: a game is "under way"');
{
  const w = world({});
  check(w.host.underWay === false && w.guest.underWay === false, 'before the coin: not under way, so a style change shows at once');
  w.host.coin();
  w.guest.coin();
  w.advance(1500);
  const going = w.host.phase === 'round' || w.host.own.stage !== 'attract';
  check(going && w.host.underWay === true && w.guest.underWay === true, 'once the coin is in, a game is under way: a change waits for the next', J([w.host.phase, w.host.own.stage]));
  check(styleLine(2, w.host.underWay) === 'Style: One view, from the next game.', '...and the line says so');
  // run to the end of the round and the result
  w.advance(120000);
  const over = w.host.phase === 'over' && w.guest.phase === 'over';
  check(over && w.host.underWay === false && w.guest.underWay === false, 'on the result nothing is under way again: a change shows at once', J([w.host.phase, w.guest.phase]));
  check(styleLine(1, w.host.underWay) === 'Style: Flat', '...and the line is the plain one');
  w.host.again();
  w.pump();
  w.advance(200);
  check(w.host.phase === 'attract' && w.host.underWay === false && w.guest.phase === 'attract', 'after Play again both are before the coin');
}

// ---------------------------------------------------------------------------------------------
console.log('\nOwn hoop');
{
  let same = true;
  let seamFree = true;
  let tall = true;
  for (const [w, h] of [[820, 1180], [834, 1194], [744, 1133], [768, 1024], [1024, 1366], [390, 844]]) {
    const a = soloCamera(w, h, TUNING);
    const b = makeCamera(soloWorld(h, w), TUNING, 'solo');
    if (J(a.cam) !== J(b)) same = false;
    // the gap and the seat change nothing: the camera is built from this iPad's own screen
    const again = soloCamera(w, h, sanitizeTuning({ ...TUNING, duoOnePitchDeg: 50, duoFarDist: 6 }));
    if (J(again.cam) !== J(a.cam)) seamFree = false;
    if (a.cam.kind !== 'solo' || !(a.cam.L === 2 * a.cfg.H)) tall = false;
  }
  check(same, 'Own hoop uses the one-iPad camera (makeCamera of the screen\'s own world) on every screen, for both seats');
  check(seamFree && tall, '...and no two-iPad key (gap, far camera, one-view camera) moves it');

  // a flick on that camera is the one-iPad throw: createThrow with the solo camera, no aim correction
  const cam = soloCamera(820, 1180, TUNING).cam;
  check(cam.aimK === undefined, 'the solo camera has no aim correction (throw.js treats it as 1)');

  const src = readFileSync(new URL('../public/recroom/games/hoops/play.js', import.meta.url), 'utf8');
  check(/if \(duo && !soloShown && !ownHoop\) layoutDuo\(\);\s*else layoutSolo\(\);/.test(src), 'play.js lays out the two machines only when Own hoop is off (else the one-iPad scene)');
  check(/if \(duo && !ownHoop && sx < viewW \/ 2\) return false;/.test(src) && /if \(duo && !ownHoop\) \{\s*pickPart\.cam = cam;/.test(src), 'the touch map is the one-iPad one in Own hoop: any point of the screen, view.pick');
  check(/if \(duo && !soloShown && !ownHoop\) return drawDuo\(now\);/.test(src), 'the draw is the one-iPad draw in Own hoop');

  // the third score unit: the one-iPad layout without it is exactly today's
  const plain = ledLayout({ ...geo, ledAside: true });
  const three = ledLayout({ ...geo, ledAside: true, ledOther: true });
  check(plain.units.length === 2 && plain.other.x === 5, 'the one-iPad score units are as before: two, and the other readout off to the side');
  check(three.units.length === 3 && three.units[2].name === 'THEM' && three.other.x < 0.2 && three.other.x > -0.2 && three.other.h === three.score.h, 'Own hoop adds a third unit, THEM, between the two, with the other score in it');
  check(three.units[2].x0 >= three.units[0].x1 && three.units[2].x1 <= three.units[1].x0, '...and it fits between them without touching');
  check(J(three.score) === J(plain.score) && J(three.clock) === J(plain.clock), '...the score and the clock stay where they were');
}

// ---------------------------------------------------------------------------------------------
console.log('\nOne view: one camera for the strip');
const SCREENS = [[820, 1180], [834, 1194], [744, 1133], [768, 1024], [810, 1080], [834, 1112], [1024, 1366], [1032, 1376]];
const GAPS = [0, 40, 83, 160, 312];
const fillK = TUNING.duoOneFill;
let badPin = '', badBoard = '', badTray = '', badHoop = '', badLine = '', badMono = '', badInto = '', badSame = '', badCross = '', badFill = '', badFinite = '';
const rows = [];
for (const [w, h] of SCREENS) {
  for (const G of GAPS) {
    const S = { W: w / 2, H: h, G };
    const SW = w / 2, L = 2 * h + G;
    const tag = `${w}x${h} G${G}`;
    const o = oneCamera(S, TUNING);
    const cam = o.cam;
    const len = o.len;
    if (!(len > 0.5 && len < 14) || !Number.isFinite(cam.F) || !(cam.F > 0) || !Number.isFinite(cam.ey) || !Number.isFinite(cam.ez)) badFinite += tag + ' ';
    // a second device computes the same camera from the host's cfg and tuning, through JSON
    const o2 = oneCamera({ W: S.W, H: S.H, G: S.G }, sanitizeTuning(JSON.parse(J(TUNING))));
    if (J(o) !== J(o2)) badSame += tag + ' ';
    const vg = visualGeometry(geo, len);
    const P = (x, y, z) => project(cam, x, warpY(geo, len, y, z), z, { u: 0, v: 0, d: 0 });
    // the pins
    const rail = project(cam, 0, 0, 0, { u: 0, v: 0, d: 0 });
    const railL = project(cam, -(MACHINE.halfW + 0.03), 0, 0, { u: 0, v: 0, d: 0 });
    const railR = project(cam, MACHINE.halfW + 0.03, 0, 0, { u: 0, v: 0, d: 0 });
    const rimP = project(cam, 0, vg.rimY, vg.rimZ, { u: 0, v: 0, d: 0 });
    const vR = h + G + TUNING.duoOneRailFrac * h;
    const vM = h - TUNING.duoOneRimFrac * h;
    if (!near0(rail.v, vR, 1e-6) || !near0(railR.u - railL.u, fillK * SW, 1e-6)) badPin += `${tag} rail ${rail.v.toFixed(2)}/${vR.toFixed(2)} w ${(railR.u - railL.u).toFixed(2)} `;
    if (!near0(rimP.v, vM, 1e-6)) badPin += `${tag} rim ${rimP.v.toFixed(2)}/${vM.toFixed(2)} `;
    // the backboard's width is the target (the bridge was solved for it) and it is at least 0.55 of the strip
    const bl = project(cam, -MACHINE.boardHalfW, vg.backY, (MACHINE.boardZ0 + MACHINE.boardZ1) / 2, { u: 0, v: 0, d: 0 });
    const br = project(cam, MACHINE.boardHalfW, vg.backY, (MACHINE.boardZ0 + MACHINE.boardZ1) / 2, { u: 0, v: 0, d: 0 });
    const bw = (br.u - bl.u) / SW;
    if (!(bw >= 0.55) || Math.abs(bw - TUNING.duoOneBoardFill) > 0.004) badBoard += `${tag} ${bw.toFixed(3)} `;
    rows.push([tag, len, bw]);
    // the tray and the near screen: the rail, the tray's corners, a ball held anywhere in the hold box
    const nearTop = h + G;
    const inNear = (p, pad = 0) => p.d > 0 && p.v >= nearTop + pad && p.v <= L && p.u >= 0 && p.u <= SW;
    const trayPts = [[-geo.halfW, 0, 0], [geo.halfW, 0, 0], [-geo.halfW, geo.trayLen, 0], [geo.halfW, geo.trayLen, 0], [0, 0, geo.railZ]];
    for (const q of trayPts) if (!inNear(project(cam, q[0], q[1], q[2], { u: 0, v: 0, d: 0 }))) badTray += `${tag} tray ${q} `;
    for (const x of [-(geo.halfW - geo.ballR), 0, geo.halfW - geo.ballR]) {
      for (const y of [geo.ballR, geo.holdMaxY]) {
        const c = project(cam, x, y, geo.handZ, { u: 0, v: 0, d: 0 });
        const r = (cam.F * geo.ballR) / c.d;
        if (!(c.d > 0 && c.v - r >= nearTop && c.v + r <= L && c.u - r >= 0 && c.u + r <= SW)) badTray += `${tag} hold ${x},${y} `;
      }
    }
    // the hoop and the far screen: the rim's ring, the net's bottom, the backboard's corners, the LED panel
    const led = ledLayout(vg);
    const inFar = (p) => p.d > 0 && p.v >= 0.02 * h && p.v <= h - 0.04 * h && p.u >= 0 && p.u <= SW;
    const hoopPts = [];
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      hoopPts.push([Math.cos(a) * vg.rimR, vg.rimY + Math.sin(a) * vg.rimR, vg.rimZ]);
    }
    hoopPts.push([0, vg.rimY, vg.netZ]);
    for (const x of [-MACHINE.boardHalfW, MACHINE.boardHalfW]) for (const z of [MACHINE.boardZ0, MACHINE.boardZ1]) hoopPts.push([x, vg.backY, z]);
    for (const x of [-geo.halfW, geo.halfW]) for (const z of [led.z0, led.z1]) hoopPts.push([x, vg.backY, z]);
    for (const q of hoopPts) if (!inFar(project(cam, q[0], q[1], q[2], { u: 0, v: 0, d: 0 }))) badHoop += `${tag} ${q.map((n) => n.toFixed(2))} `;
    // a ball at the rim is whole on the far screen
    const rb = project(cam, 0, vg.rimY, vg.rimZ, { u: 0, v: 0, d: 0 });
    const rr = (cam.F * geo.ballR) / rb.d;
    if (!(rb.v - rr > 0 && rb.v + rr < h && rb.u - rr > 0 && rb.u + rr < SW)) badHoop += `${tag} ball at the rim `;
    // the machine runs straight across the seam: the ramp's two edges are straight lines in the picture, and v only ever falls
    // as y grows, whatever the gap; the visual floor is the three pieces
    for (const sx of [-1, 1]) {
      const edge = (y) => project(cam, sx * geo.halfW, y, visualFloorZ(vg, y), { u: 0, v: 0, d: 0 });
      const yA = vg.bridge.y0 + 0.2, yB = vg.bridge.y1 + len - 0.2; // the long flat piece, which the seam lies on
      const A = edge(yA), B = edge(yB);
      let worst = 0;
      let prev = Infinity;
      let seamSeen = false;
      for (let i = 0; i <= 400; i++) {
        const y = yA + ((yB - yA) * i) / 400;
        const p = edge(y);
        const t = (p.v - A.v) / (B.v - A.v);
        worst = Math.max(worst, Math.abs(A.u + t * (B.u - A.u) - p.u));
        if (!(p.v < prev)) badMono += `${tag} y${y.toFixed(2)} `;
        prev = p.v;
        if (p.v < h + G && p.v > h) seamSeen = true;
      }
      if (worst > 1e-6 * Math.max(1, SW)) badLine += `${tag} edge ${sx} off by ${worst} `;
      if (!(A.v > h + G && B.v < h)) badInto += `${tag} the flat piece does not span the seam (${A.v.toFixed(0)} .. ${B.v.toFixed(0)}) `;
      void seamSeen;
    }
    // the cabinet's width where the near screen ends and where the far one starts: one taper, no step
    const halfAt = (v) => {
      const o2 = { x: 0, y: 0, z: 0, ok: false };
      let z = 0.1;
      for (let i = 0; i < 8; i++) { unproject(cam, cam.cx + 100, v, z, o2); z = visualFloorZ(vg, o2.y); }
      return o2;
    };
    {
      const a = halfAt(h + G), b = halfAt(h);
      const wA = project(cam, geo.halfW, a.y, visualFloorZ(vg, a.y), { u: 0, v: 0, d: 0 }).u - SW / 2;
      const wB = project(cam, geo.halfW, b.y, visualFloorZ(vg, b.y), { u: 0, v: 0, d: 0 }).u - SW / 2;
      // the taper over the gap is the taper over the same distance elsewhere on the bridge (same slope within a pixel)
      const c0 = halfAt(h + G + 300), c1 = halfAt(h + G + 300 - (G + 1));
      const wC0 = project(cam, geo.halfW, c0.y, visualFloorZ(vg, c0.y), { u: 0, v: 0, d: 0 }).u - SW / 2;
      const wC1 = project(cam, geo.halfW, c1.y, visualFloorZ(vg, c1.y), { u: 0, v: 0, d: 0 }).u - SW / 2;
      const slopeSeam = (wA - wB) / Math.max(1, G);
      const slopeElse = (wC0 - wC1) / (G + 1);
      if (G > 0 && Math.abs(slopeSeam - slopeElse) > 0.01) badFill += `${tag} taper ${slopeSeam.toFixed(4)} vs ${slopeElse.toFixed(4)} `;
      if (wA - wB < -1 || wA - wB > 20 + 0.1 * G) badFill += `${tag} width step ${(wA - wB).toFixed(2)} `;
    }
    // the shot: crosses the seam about half way through its flight, never first on the far screen
    const shot = referenceShot(geo, TUNING);
    let tOut = -1, tIn = -1, tRim = -1, tMid = -1;
    for (let i = 1; i <= 360; i++) {
      const t = i / 120;
      const y = shot.y + shot.vy * t;
      const z = shot.z + shot.vz * t - 0.5 * shot.g * t * t;
      const p = project(cam, 0, warpY(geo, len, y, z), z, { u: 0, v: 0, d: 0 });
      if (tOut < 0 && p.v < h + G) tOut = i;
      if (tMid < 0 && p.v < h + G / 2) tMid = i;
      if (tIn < 0 && p.d > 0 && p.v < h) tIn = i;
      if (tRim < 0 && z < geo.rimZ && vg.rimY - len > 0 && y >= geo.rimY - 0.02) tRim = i;
      if (tRim >= 0) break;
    }
    const frac = tMid / tRim;
    if (!(tOut > 0 && tIn >= tOut && tIn - tOut <= 2 + Math.ceil(G / 40) && frac > 0.3 && frac < 0.6)) badCross += `${tag} out ${tOut} in ${tIn} mid ${tMid} rim ${tRim} `;
  }
}
check(badFinite === '', 'oneCamera is finite on every screen and gap (bridge 0.5 to 14 m)', badFinite);
check(badSame === '', 'the same camera, bridge and numbers come out on the host and on the guest (the guest computes from the host\'s cfg and tuning, through JSON)', badSame);
check(badPin === '', 'the pins hold on 8 screens x 5 gaps: the rail\'s foot at its row and filling its share of the strip, the rim at its row (1e-6 px)', badPin.slice(0, 300));
check(badBoard === '', 'the backboard is the target share of the strip (0.58, never under 0.55) on every screen and gap', badBoard.slice(0, 300));
check(badTray === '', 'the rail, the tray and a ball held anywhere in the hold box are whole inside the near screen', badTray.slice(0, 300));
check(badHoop === '', 'the rim, the net, the backboard, the LED panel and a ball at the rim are inside the far screen', badHoop.slice(0, 300));
check(badLine === '' && badInto === '' && badMono === '', 'the machine runs straight across the seam: the ramp\'s edges are straight lines, the flat piece spans the seam, and the picture never turns back, for gaps 0 to 312 px', (badLine + badInto + badMono).slice(0, 300));
check(badFill === '', 'the cabinet tapers evenly through the gap: no step in its width where the screens meet', badFill.slice(0, 300));
check(badCross === '', 'the reference shot crosses the seam about half way through its flight (0.3 to 0.6) and is never first on the far screen', badCross.slice(0, 300));
{
  const r = rows.filter((x) => x[0].startsWith('820x1180'));
  console.log('     (820x1180: ' + r.map((x) => `${x[0].split(' ')[1]} bridge ${x[1].toFixed(2)} m board ${x[2].toFixed(3)}`).join('; ') + ')');
}

// the same world point lands on the same room point whichever device computes it
{
  let bad = '';
  for (const [w, h] of [[820, 1180], [744, 1133]]) {
    for (const G of [0, 83, 312]) {
      const cfg = { W: w, H: h, G };
      const S = { W: w / 2, H: h, G };
      const L = 2 * h + G;
      // device A: the host (seat 0); device B: the guest (seat 1). Each builds its lanes as play.js does.
      const dev = (seat) => {
        const near = createLane(S);
        near.setView('host', w / 2, h);
        const far = createLane(S);
        far.setView('guest', w / 2, h);
        const room = createLane(cfg);
        room.setView(seat === 0 ? 'host' : 'guest', w, h);
        return { near, far, room, cam: oneCamera(S, JSON.parse(J(TUNING))).cam };
      };
      const A = dev(0), B = dev(1);
      for (const machine of [0, 1]) {
        // machine `machine`'s strip frame -> room (CONTRACT-hoops.md section 13)
        const toRoom = (u, v) => (machine === 0 ? { x: u + w / 2, y: v } : { x: w / 2 - u, y: L - v });
        for (const [x, y, z] of [[0, 0.1, 0.09], [0.2, 0.3, 0.3], [-0.2, 1.2, 0.5], [0, 2, 0.5]]) {
          for (const d of [A, B]) {
            const owner = d === A ? 0 : 1;
            const p = project(d.cam, x, warpY(geo, oneCamera(S, TUNING).len, y, z), z, { u: 0, v: 0, d: 0 });
            // this device draws machine `machine` through its near lane when it owns it, else through its far lane, in the half of the screen it is shown on
            const lane = machine === owner ? d.near : d.far;
            const s = lane.laneToScreen(p.u, p.v, { x: 0, y: 0 });
            const sx = s.x + (machine === owner ? w / 2 : 0);
            const want = toRoom(p.u, p.v);
            const r = d.room.roomToScreen(want.x, want.y, { x: 0, y: 0 }); // where the table's point is on this iPad
            // only points inside the window this device shows are drawn there
            const shown = machine === owner ? p.v >= h + G && p.v <= L : p.v >= 0 && p.v <= h;
            if (!shown) continue;
            if (Math.abs(r.x - sx) > 1e-6 || Math.abs(r.y - s.y) > 1e-6) bad += `${w}x${h} G${G} m${machine} dev${owner} (${x},${y},${z}) drawn at ${sx.toFixed(2)},${s.y.toFixed(2)} but the table's point is at ${r.x.toFixed(2)},${r.y.toFixed(2)} `;
          }
        }
      }
    }
  }
  check(bad === '', 'a point of the machine lands on the same spot of the table whichever iPad draws it (the owner\'s near window and the other\'s far window), for both machines', bad.slice(0, 300));
}

// pictureMatrix agrees with project for the one camera (principal point at the strip's centre)
{
  const S = { W: 410, H: 1180, G: 83 };
  const { cam } = oneCamera(S, TUNING);
  const m = new Float32Array(16);
  pictureMatrix(cam, 0.05, 40, m);
  let worst = 0;
  const p = { u: 0, v: 0, d: 0 };
  for (const [x, y, z] of [[0, 0, 0], [0.2, 1.5, 0.3], [-0.3, 3.5, 0.7], [0.1, 4.4, 1.0]]) {
    const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    const cx = (m[0] * x + m[4] * y + m[8] * z + m[12]) / cw;
    const cyy = (m[1] * x + m[5] * y + m[9] * z + m[13]) / cw;
    project(cam, x, y, z, p);
    const u = ((cx + 1) / 2) * cam.W;
    const v = ((1 - cyy) / 2) * cam.L;
    worst = Math.max(worst, Math.abs(u - p.u), Math.abs(v - p.v));
  }
  check(worst < 1e-3, 'pictureMatrix puts a point where project does (1e-3 px)', String(worst));
}

// ---------------------------------------------------------------------------------------------
console.log('\ntouch: the same flick, the same shot');
{
  // A flick through the flat view's near camera and through the one camera: the finger starts on the hand's own spot and
  // moves (vx, vy) px a second for 80 ms. Where the shot is when it crosses the rim's plane, and its power, are compared.
  const S = { W: 410, H: 1180, G: 83 };
  const flat = duoCameras(S, TUNING).near;
  const one = oneCamera(S, TUNING).cam;
  const shotThrough = (cam, vx, vy) => {
    let shot = null;
    const t = createThrow({ cam, geo, tuning: TUNING, onShot: (s) => { shot = s; } });
    const hand = project(cam, 0.05, 0.1, geo.handZ, { u: 0, v: 0, d: 0 });
    let u = hand.u, v = hand.v, tm = 0;
    t.down(u, v, tm);
    for (let i = 0; i < 10; i++) { tm += 8; u += vx * 0.008; v += vy * 0.008; t.move(u, v, tm); }
    t.up(tm);
    return shot;
  };
  const atRim = (s) => {
    const t = (geo.rimY - s.y) / s.vy;
    return { x: s.x + s.vx * t, z: s.z + s.vz * t - 0.5 * TUNING.gravity * t * t };
  };
  let bad = '';
  let worstX = 0;
  for (const [vx, vy] of [[0, -2700], [200, -2700], [-300, -2700], [500, -2700], [-500, -2700], [0, -3500], [0, -2200], [150, -3000]]) {
    const a = shotThrough(flat, vx, vy);
    const b = shotThrough(one, vx, vy);
    if (!a || !b) { bad += `no shot ${vx},${vy} `; continue; }
    const ra = atRim(a), rb = atRim(b);
    worstX = Math.max(worstX, Math.abs(ra.x - rb.x));
    if (Math.abs(ra.x - rb.x) > 0.015 || Math.abs(ra.z - rb.z) > 0.01) bad += `[${vx},${vy}] x ${ra.x.toFixed(3)} vs ${rb.x.toFixed(3)} z ${ra.z.toFixed(3)} vs ${rb.z.toFixed(3)} `;
  }
  check(bad === '', `the same flick reaches the rim's plane at the same place (within 1.5 cm across, 1 cm up; worst ${(worstX * 100).toFixed(1)} cm) through the one camera and the flat near camera`, bad);
  check(one.flickScale === flat.flickScale && one.L === flat.L, 'the power feel is measured the same way: screen heights a second (same L and flickScale)');
  check(Number.isFinite(one.aimK) && one.aimK > 0.8 && one.aimK < 1.1 && flat.aimK === undefined, `the one camera carries an aim correction (${one.aimK.toFixed(3)}); the others have none`);
}

// ---------------------------------------------------------------------------------------------
console.log('\nFlat is the picture as shipped');
{
  // the numbers the duocam test freezes, for a quick second look here
  const d = duoCameras({ W: 410, H: 1180, G: 83 }, TUNING);
  check(Math.abs(d.len - 2.99) < 0.02 && d.near.kind === 'duoNear' && d.far.kind === 'duoFar', `Flat's cameras and bridge are as before (bridge ${d.len.toFixed(2)} m)`);
  const keys = ['duoBridge', 'duoCrossTicks', 'duoNearPitchDeg', 'duoNearDist', 'duoNearRailFrac', 'duoNearFill', 'duoFarPitchDeg', 'duoFarDist', 'duoFarRimFrac', 'duoFarBoardFill'];
  const want = [0, 2, 66, 9, 0.965, 0.95, 18, 4.5, 0.3, 0.7];
  check(keys.every((k, i) => TUNING[k] === want[i]), 'the ten two-iPad camera defaults are unchanged');
  const vg = visualGeometry(geo, d.len);
  check(vg.bridge && vg.bridge.len === d.len, 'the long cabinet is the same one in both two-machine styles (same bridge geometry)');
  void floorZ;
}

console.log(`\n${checks - failures} of ${checks} checks passed`);
process.exit(failures ? 1 : 0);
