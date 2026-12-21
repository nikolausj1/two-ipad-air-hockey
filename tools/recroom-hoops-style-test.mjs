// Headless test for the views of hoops (CONTRACT-scenes.md section 7, CONTRACT-hoops.md section 43): Classic
// and 3D, on one iPad and on two. Plain node, no DOM.
//   - the names, the label and the toast line; an old stored or received style 2 (One view) is refused
//   - the view through the link (host decides, guest asks, `cfg` carries it), shown at once
//   - Classic: the one-iPad camera on both seats, the third score unit (THEM) on two iPads
//   - 3D: a lower, closer first-person camera on the same machine; the tray, the rim, the score and the
//     clock are on screen on every iPad size; its sliders move only it; a flick does the same in both
//   - Flat and One view are gone from play.js, view.js, camera.js and machine.js
// Run: node tools/recroom-hoops-style-test.mjs      (exit 1 on a failure)
import { readFileSync } from 'node:fs';
import { createHoopsTable } from '../public/recroom/games/hoops/table.js';
import { STYLES, STYLE_LABEL, STYLE_DEFAULT, styleLine, TUNING, TUNING_META, machineGeometry, sanitizeTuning, LOOKS } from '../public/recroom/games/hoops/tuning.js';
import * as CAMERA from '../public/recroom/games/hoops/camera.js';
import { ledLayout } from '../public/recroom/games/hoops/machine.js';
import { createThrow, perfectSpeed } from '../public/recroom/games/hoops/throw.js';

const { viewCamera, soloCamera, makeCamera, soloWorld, project } = CAMERA;
let failures = 0;
let checks = 0;
function check(cond, msg, detail) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + msg + (!cond && detail !== undefined ? '  -> ' + detail : ''));
  if (!cond) failures++;
}
const J = (v) => JSON.stringify(v);
const geo = machineGeometry();
const read = (p) => readFileSync(new URL('../public/recroom/games/hoops/' + p, import.meta.url), 'utf8');

// ---------------------------------------------------------------------------------------------
console.log('\nnames, default, lines');
check(J(STYLES) === J(['Close up', 'First person']) && STYLE_LABEL === 'View' && STYLE_DEFAULT === 0, 'STYLES is Close up, First person; the label is View; the default is Close up');
check(J(LOOKS) === J(['Classic', 'Retro', 'Cosmic']), 'the three scenes stay: Classic, Retro, Cosmic');
check(styleLine(0) === 'View: Close up' && styleLine(1) === 'View: First person' && styleLine(2) === '' && styleLine(-1) === '' && styleLine(0.5) === '', 'styleLine: "View: <name>", "" for no view (an old 2 included)');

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

console.log('\nthe view travels through the link');
{
  const w = world({ style: 1 });
  const cfgs = msgsOf(w, 'host', 'cfg');
  check(cfgs.length >= 1 && cfgs.every((m) => m.msg.style === 1), 'the host\'s cfg message carries the view', J(cfgs.map((m) => m.msg.style)));
  check(w.host.style === 1 && w.guest && w.guest.style === 1, 'the guest is built in the host\'s view');
  const d = world({});
  check(d.host.style === 0 && d.guest.style === 0 && msgsOf(d, 'host', 'cfg').every((m) => m.msg.style === 0), 'with no view given both start on Classic');
  for (const old of [2, 9, -1, 1.5]) {
    const bad = world({ style: old });
    check(bad.host.style === 0 && bad.guest.style === 0, `an old or bad stored view (${old}) opens Classic`);
  }
  // a cfg from an older host that still says One view (2): the guest stays where it is
  const g0 = w.guest.style;
  w.guest.onMessage({ ...msgsOf(w, 'host', 'cfg').slice(-1)[0].msg, style: 2 });
  check(w.guest.style === g0, 'a received style 2 (One view, gone) is refused; the guest keeps its view');

  // a guest asks, the host decides and tells both
  const before = msgsOf(w, 'host', 'cfg').length;
  const sent = w.guest.askStyle(0);
  w.pump();
  check(sent === true && msgsOf(w, 'guest', 'style').slice(-1)[0].msg.style === 0, 'askStyle(0) on the guest sends { t: "style", style: 0 }');
  check(w.host.style === 0 && w.guest.style === 0, 'the host takes it and both end on Classic');
  check(msgsOf(w, 'host', 'cfg').length === before + 1 && msgsOf(w, 'host', 'cfg').slice(-1)[0].msg.style === 0, 'the host answers with one cfg that carries the new view');
  check(w.guest.askStyle(2) === false && w.guest.askStyle(-1) === false && w.guest.setStyle(1) === false && w.host.askStyle(1) === false && w.host.setStyle(2) === false, 'a bad view (2 included) is refused on both sides; a guest cannot set it and a host does not ask');
  w.host.onMessage({ t: 'style', style: 2 });
  w.pump();
  check(w.host.style === 0, 'a guest asking for 2 (an older build) is ignored');
  const n = msgsOf(w, 'host', 'cfg').length;
  const ok = w.host.setStyle(1);
  w.pump();
  check(ok && w.host.style === 1 && w.guest.style === 1 && msgsOf(w, 'host', 'cfg').length === n + 1, 'the host sets it itself: one cfg to the guest');
  const l = world({});
  l.guest.askLook(2);
  l.pump();
  check(l.host.look === 2 && l.guest.look === 2 && l.host.style === 0, 'the scene row still works beside the view row, and one does not move the other');
  // mid-round: the table takes it at once (play.js shows it at once: the camera only, the game is not touched)
  const r = world({});
  r.host.coin();
  r.guest.coin();
  r.advance(3000);
  const sc = [r.host.own.round.score, r.guest.own.round.score, r.host.own.stage];
  r.guest.askStyle(1);
  r.pump();
  check(r.host.style === 1 && r.guest.style === 1 && J([r.host.own.round.score, r.guest.own.round.score, r.host.own.stage]) === J(sc), 'mid-round, a change of view reaches both at once and the game goes on untouched', J([sc, r.host.own.stage]));
}

console.log('\nplay.js: one way of playing, two views');
{
  const src = read('play.js');
  check(/function layoutScene\(\) \{\s*layoutSolo\(\);\s*\}/.test(src), 'layoutScene is always the one-iPad scene (no two-machine layout)');
  check(/viewCamera\(viewW, viewH, tune, styleNow\)/.test(src), 'the camera comes from viewCamera with the view in use');
  check(!/layoutDuo|drawDuo|pickDuo|ownHoop|oneView|warpY|stepDip/.test(src), 'nothing of Flat, One view or the dip is left in play.js');
  check(/function syncStyle\(\) \{\s*if \(!duo \|\| disposed \|\| table\.style === styleNow\) return;\s*applyStyle\(table\.style\);/.test(src), 'on two iPads the table\'s view shows at once (no waiting for the next game)');
  check(/styles: STYLES/.test(src) && /styleLabel: STYLE_LABEL/.test(src), 'play exposes styles and styleLabel on one iPad and two');
  check(/const STYLE_KEY = 'recRoom\.hoops\.view\.v1'/.test(src), 'the view is saved under a new key, so an old saved Flat or One view is never read');
  check(/recRoom\.hoops\.tuning\.v2/.test(src), 'the saved sliders key is v2 (the old one held the old gravity and cameras)');
  const view = read('view.js');
  check(!/setDuo|drawDuo|pickDuo|buildDuoScene|bridge\.js/.test(view), 'nothing of the two-machine picture is left in view.js');
  check(!/bridge\.js|duoCameras|oneCamera|referenceShot/.test(read('camera.js')) && !('duoCameras' in CAMERA) && !('oneCamera' in CAMERA), 'nothing of Flat or One view is left in camera.js');
  check(!/bridge\.js|BRIDGE_LAMP|SIDE_H_BRIDGE/.test(read('machine.js')), 'nothing of the long cabinet is left in machine.js');
  check(Object.keys(TUNING).every((k) => !k.startsWith('duo')), 'no two-iPad camera keys are left in the tuning');
}

// ---------------------------------------------------------------------------------------------
const SCREENS = [[820, 1180], [834, 1194], [744, 1133], [768, 1024], [810, 1080], [1024, 1366], [1032, 1376], [390, 844], [1180, 820]];
console.log('\nClassic');
{
  let same = true;
  for (const [w, h] of SCREENS) {
    const a = viewCamera(w, h, TUNING, 0);
    const b = soloCamera(w, h, TUNING);
    const c = makeCamera(soloWorld(h, w), TUNING, 'solo');
    if (J(a.cam) !== J(b.cam) || J(b.cam) !== J(c)) same = false;
  }
  check(same, 'Classic is the one-iPad camera (makeCamera of the screen\'s own world) on every screen, for both seats');
  const moved = sanitizeTuning({ ...TUNING, fpPitchDeg: 30, fpDist: 2, fpRimFrac: 0.1, fpRailFrac: 0.9 });
  check(J(viewCamera(820, 1180, moved, 0).cam) === J(viewCamera(820, 1180, TUNING, 0).cam), 'the 3D sliders do not move Classic');
  const plain = ledLayout({ ...geo, ledAside: true });
  const three = ledLayout({ ...geo, ledAside: true, ledOther: true });
  check(plain.units.length === 2, 'one iPad: two score units (score and clock)');
  check(three.units.length === 3 && three.units[2].name === 'THEM' && three.units[2].x0 >= three.units[0].x1 && three.units[2].x1 <= three.units[1].x0, 'two iPads: a third unit, THEM, between the two, not touching');
  check(J(three.score) === J(plain.score) && J(three.clock) === J(plain.clock), '...the score and the clock stay where they were');
  check(/view\.setOtherUnit\(true\)/.test(read('play.js')), 'play.js turns THEM on for two iPads, in both views');
}

console.log('\n3D: first person, lower and closer');
{
  let bad = '';
  const nums = [];
  for (const [w, h] of SCREENS) {
    const c = viewCamera(w, h, TUNING, 1);
    const cl = viewCamera(w, h, TUNING, 0);
    const cam = c.cam;
    const P = (x, y, z) => project(cam, x, y, z, { u: 0, v: 0, d: 0 });
    const Pc = (x, y, z) => project(cl.cam, x, y, z, { u: 0, v: 0, d: 0 });
    const W = cam.W;
    const H = cam.L; // the picture's height (cfg.H is half of it, the world of one iPad's half)
    const inside = (p, m = 0) => p.d > 0 && p.u >= -m && p.u <= W + m && p.v >= -m && p.v <= H + m;
    const tag = `${w}x${h}`;
    if (cam.view !== 1) bad += `${tag} not marked as the 3D view; `;
    // the eye: lower than Classic's and nearer the player's own spot (on a phone Classic already stands close)
    if (!(cam.ez < cl.cam.ez && cam.ez > 0.2 && cam.ez < 1.0 && (cam.ey > cl.cam.ey || w < 500))) bad += `${tag} eye not low and near (z ${cam.ez.toFixed(2)} y ${cam.ey.toFixed(2)} against ${cl.cam.ez.toFixed(2)}, ${cl.cam.ey.toFixed(2)}); `;
    // the rim (front, both sides, back), the bottom of the net, the hand and the score and clock line are on screen
    const rim = [P(0, geo.rimY - geo.rimR, geo.rimZ), P(-geo.rimR, geo.rimY, geo.rimZ), P(geo.rimR, geo.rimY, geo.rimZ), P(0, geo.rimY + geo.rimR, geo.rimZ)];
    if (!rim.every((p) => inside(p))) bad += `${tag} rim off screen; `;
    if (!inside(P(0, geo.rimY, geo.rimZ - geo.netLen))) bad += `${tag} net off screen; `;
    if (!inside(P(0, 0.12, geo.handZ))) bad += `${tag} hand spot off screen; `;
    const led = P(0, geo.backY, geo.boardZ1 + 0.12);
    if (!inside(led) && !inside(P(0, geo.backY - 0.05, geo.boardZ1))) bad += `${tag} board top / score off screen; `;
    // the sizes on screen, for the record (3D sees the rim from the player's own spot, so it is farther than in Classic)
    const rimPx = Math.abs(rim[2].u - rim[1].u);
    const rimPxC = Math.abs(Pc(geo.rimR, geo.rimY, geo.rimZ).u - Pc(-geo.rimR, geo.rimY, geo.rimZ).u);
    nums.push(`${tag} rim ${rimPx.toFixed(0)} px (Classic ${rimPxC.toFixed(0)}), eye ${cam.ez.toFixed(2)} m up`);
    if (!Object.values(cam).every((v) => typeof v !== 'number' || Number.isFinite(v))) bad += `${tag} a number is not finite; `;
  }
  check(bad === '', '3D on every iPad size: marked as the 3D view, eye about 0.55 m up and lower than in Classic, rim, net, hand spot, score and clock on screen', bad);
  console.log('     ' + nums.join(' | '));
  const moved = sanitizeTuning({ ...TUNING, soloPitchDeg: 60, soloDist: 4, soloRimFrac: 0.4 });
  check(J(viewCamera(820, 1180, moved, 1).cam) === J(viewCamera(820, 1180, TUNING, 1).cam), 'the Classic sliders do not move 3D');
  const fp = Object.keys(TUNING).filter((k) => k.startsWith('fp'));
  check(fp.length === 4 && fp.every((k) => TUNING_META.some((m) => m.key === k && m.group === 'First person view')), 'four 3D sliders, in their own group', J(fp));
}

console.log('\ntouch: the same flick, the same shot, in both views');
{
  const shotThrough = (cam, vx, vy) => {
    let shot = null;
    const t = createThrow({ cam, geo, tuning: TUNING, onShot: (s) => { shot = s; } });
    const hand = project(cam, 0.05, 0.12, geo.handZ, { u: 0, v: 0, d: 0 });
    let u = hand.u, v = hand.v, tm = 0;
    t.down(u, v, tm);
    for (let i = 0; i < 10; i++) { tm += 8; u += vx * 0.008; v += vy * 0.008; t.move(u, v, tm); }
    t.up(tm);
    return shot;
  };
  const a0 = viewCamera(820, 1180, TUNING, 0).cam;
  const a1 = viewCamera(820, 1180, TUNING, 1).cam;
  let bad = '';
  for (const [vx, vy] of [[0, -2700], [200, -2700], [-300, -2700], [0, -3500], [0, -2000], [150, -3000]]) {
    const a = shotThrough(a0, vx, vy);
    const b = shotThrough(a1, vx, vy);
    if (!a || !b) { bad += `no shot ${vx},${vy} `; continue; }
    // the power: the launch speed against the perfect shot from where the ball really leaves (since 2026-12-19
    // the shot leaves from the held ball's own place, whose height differs between the views: section 44)
    const sa = Math.hypot(a.vx, a.vy, a.vz) / perfectSpeed(geo, TUNING, a.x, a.y, a.z);
    const sb = Math.hypot(b.vx, b.vy, b.vz) / perfectSpeed(geo, TUNING, b.x, b.y, b.z);
    // where it crosses the rim's plane: the held ball follows the finger on the tray, so through the low camera it is
    // carried farther sideways, but the aim is toward the rim, so the shot goes to the same place
    const atRim = (q) => q.x + (q.vx / q.vy) * (geo.rimY - q.y);
    if (Math.abs(sa - sb) > sa * 0.01 || Math.abs(atRim(a) - atRim(b)) > 0.015) bad += `[${vx},${vy}] power ${sa.toFixed(3)} vs ${sb.toFixed(3)}, at the rim x ${atRim(a).toFixed(3)} vs ${atRim(b).toFixed(3)} `;
  }
  check(bad === '', 'the same finger flick gives the same power (within 1 %) and reaches the rim\'s plane at the same place (within 1.5 cm) in Classic and in 3D', bad);
  check(a1.L === a0.L && a1.flickScale === a0.flickScale, '...because both cameras measure the flick the same way (same L and flickScale)');
}

console.log(`\n${checks - failures} of ${checks} checks passed`);
process.exit(failures ? 1 : 0);
