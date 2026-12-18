// Bowling in true 3D, dev page. No sim needed: every demo is a hand-written frame.
// URL: ?demo=rack|hand|roll|strike|down|sweep|return  &look=0|1|2  &mode=solo|host|guest  &w=820 &h=1180 &gap=83
//      &dpr=<n> &ui=0 &t=<ms> (freeze the clock) &angle=<rad> &calib=1 &scale=<k>
//      &mag=<n>&at=<x>,<y> (CSS-magnify about that lane point)  &cam_<key>=<n> (override a VIEW3D number, e.g. cam_foulW=0.5)
//      &sim=1 (the real 3D sim drives the view; buttons throw down the middle and into the pocket)
//      &color=<0..5> (ball colour) &err=1 (print errors to the page)
// See docs/rec-room/CONTRACT-bowling3d.md.

import { TUNING, sanitizeTuning, bowlingGeometry3d, LANE3D } from '../games/bowling/tuning.js';
import { cyclePlan, returnPlan } from '../games/bowling/cycle.js';
import { createView3d } from '../games/bowling/view3d.js';
import { VIEW3D } from '../games/bowling/camera3d.js';
import { PIN, BALL } from '../games/bowling/sim.js';
import { createSim, DT } from '../games/bowling/sim3d.js';

const $ = (id) => document.getElementById(id);
const qs = new URLSearchParams(location.search);
if (qs.get('ui') === '0') document.body.classList.add('ui0');
const num = (k, d) => (qs.has(k) && Number.isFinite(Number(qs.get(k))) ? Number(qs.get(k)) : d);
const MODE = qs.get('mode') || 'solo';
const LOOK = Math.max(0, Math.min(2, num('look', 0)));
const DEMO = qs.get('demo') || 'rack';
const COLOR = num('color', 3);
for (const k of ['duo', 'solo']) for (const n of Object.keys(VIEW3D[k] || {})) if (qs.has(`cam_${n}`)) VIEW3D[k][n] = Number(qs.get(`cam_${n}`));
if (qs.has('cam_dprCap')) VIEW3D.dprCap = Number(qs.get('cam_dprCap'));

const demos = ['rack', 'hand', 'roll', 'strike', 'down', 'sweep', 'return'];
$('links').innerHTML = demos.map((d) => `<a href="?demo=${d}&look=${LOOK}&mode=${MODE}">${d}</a>`).join('') +
  [0, 1, 2].map((l) => `<a href="?demo=${DEMO}&look=${l}&mode=${MODE}">look ${l}</a>`).join('');

const W = num('w', 820);
const H = num('h', 1180);
const GAP = num('gap', MODE === 'solo' ? 0 : 83);
const cssW = W;
const cssH = MODE === 'solo' ? H : 2 * H + GAP;
const cfg = MODE === 'solo' ? { W: (H * 820) / 1180, H, G: 0 } : { W, H, G: GAP };
// Two iPads: this page shows the host's screen (the bottom) or the guest's (the top, turned).
const tuning = sanitizeTuning({ ...TUNING, look: LOOK });
const K3 = num('k', LANE3D.k); // the long lane's stretch (tuning.js LANE3D)
const geo = bowlingGeometry3d(cfg, tuning, K3);
const stage = $('stage');
const DUO = qs.get('duo') === '1' && MODE !== 'solo';
const showH = MODE === 'solo' ? cssH : H; // a screen is W by H in two-iPad modes
const kScale = Number(qs.get('scale')) || Math.min(1, (innerHeight - 10) / (DUO ? 2 * H + GAP : showH), (innerWidth - (qs.get('ui') === '0' ? 0 : 240)) / cssW);
if (qs.get('ui') !== '0' || qs.has('scale')) stage.style.transform = `scale(${kScale})`;
function log(m) {
  $('stat').textContent += m + '\n';
}
window.addEventListener('error', (e) => log('ERR ' + e.message));

// One screen: a canvas and its view. `role` is solo, host (the lower iPad) or guest (the upper one).
function makeScreen(role, top) {
  const canvas = document.createElement('canvas');
  canvas.style.width = cssW + 'px';
  canvas.style.height = showH + 'px';
  canvas.style.top = top + 'px';
  if (role === 'guest' && DUO) canvas.style.transform = 'rotate(180deg)'; // the guest's iPad lies the other way up
  stage.append(canvas);
  const view = createView3d({ canvas, geo, tuning });
  view.resize(cssW, showH, Math.min(2, num('dpr', devicePixelRatio || 1)));
  return { role, canvas, view };
}
let screens;
try {
  screens = DUO ? [makeScreen('guest', 0), makeScreen('host', H + GAP)] : [makeScreen(MODE, 0)];
} catch (e) {
  log('createView3d failed: ' + e.message);
  console.error(e);
  throw e;
}
const view = screens[screens.length - 1].view;
const canvas = screens[screens.length - 1].canvas;
window.__view = view;
window.__views = screens.map((x) => x.view);
window.__geo = geo;

// ------------------------------------------------------------------ pins by hand

const qMul = (a, b) => [
  a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
  a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
  a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
  a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
];
const qAxis = (x, y, z, a) => {
  const l = Math.hypot(x, y, z) || 1;
  const s = Math.sin(a / 2) / l;
  return [Math.cos(a / 2), x * s, y * s, z * s];
};

/** A pin tilted by `tilt` (rad) toward direction `dir` (rad, lane plane), spun `spin` about its own axis. */
function pinAt(id, x, y, tilt, dir, spin, lift) {
  const spinQ = qAxis(0, 0, 1, spin);
  // tilt about the horizontal axis perpendicular to dir: the axis then leans toward dir
  const tiltQ = qAxis(-Math.sin(dir), Math.cos(dir), 0, tilt);
  const q = qMul(tiltQ, spinQ);
  const lying = Math.min(1, tilt / 1.4);
  const z = geo.pr * 1.0 * Math.sin(Math.min(tilt, Math.PI / 2)) + (lift || 0) + lying * 0;
  return { id, st: tilt > 0.2 ? PIN.DOWN : PIN.UP, x, y, z, qw: q[0], qx: q[1], qy: q[2], qz: q[3] };
}
const stand = () => geo.pins.map((p) => ({ id: p.id, st: PIN.UP, x: p.x, y: p.y, z: 0, qw: 1, qx: 0, qy: 0, qz: 0 }));

// A frozen strike: pins in the air, hand-written. [id, dx, dy, lift, tilt, dir, spin]
function strikePins() {
  const P = geo.pins;
  const u = geo.pr;
  const spec = [
    [0, -0.5, -2.4, 0.2, 1.5, -1.8, 0.4], // head pin thrown back
    [1, -3, -6, 1.8, 1.0, 2.4, 1.3],
    [2, 4, -5, 2.4, 1.2, -0.6, 2.2],
    [3, -6, -2, 0.3, 1.57, 3.1, 0.2],
    [4, 0, -9, 3.6, 0.8, -1.57, 2.8],
    [5, 6, -3, 0.2, 1.57, 0.2, 1.1],
    [6, -7, -9, 2.0, 1.4, 2.2, 0.5],
    [7, -2, -10, 4.2, 0.6, 1.2, 1.6],
    [8, 3, -11, 3.3, 0.9, -2.2, 2.9],
    [9, 8, -8, 1.2, 1.35, 0.6, 0.9],
  ];
  return spec.map(([i, dx, dy, lift, tilt, dir, spin]) => pinAt(P[i].id, P[i].x + dx * u, P[i].y + dy * u, tilt, dir, spin, lift * u));
}
function downPins() {
  const P = geo.pins;
  const u = geo.pr;
  const pins = stand();
  const lay = (i, dx, dy, dir, spin) => (pins[i] = pinAt(P[i].id, P[i].x + dx * u, P[i].y + dy * u, 1.55, dir, spin, 0));
  lay(0, 0, -2, -1.57, 0.4);
  lay(1, -2, -4, 2.8, 1.0);
  lay(2, 3, -3, 0.3, 2.0);
  lay(4, 1, -6, -2.0, 0.2);
  lay(7, -3, -5, 1.2, 1.6);
  // one still rocking
  pins[5] = pinAt(P[5].id, P[5].x, P[5].y, 0.45, 0.8, 0.5, 0);
  pins[5].st = PIN.UP;
  return pins;
}

function ballQ(a, b) {
  return qMul(qAxis(1, 0, 0, a), qAxis(0, 0, 1, b));
}

// ------------------------------------------------------------------ the frame

const scorer = {
  look: LOOK, nowMs: 0, frames: 10, players: 2,
  sheets: [
    [{ marks: ['X'], cum: 20 }, { marks: [7, '/'], cum: 38 }, { marks: [8, 1], cum: 47 }, { marks: ['X'], cum: null }, { marks: [9] }],
    [{ marks: [9, '/'], cum: 15 }, { marks: [5, 4], cum: 24 }, { marks: ['X'], cum: null }],
  ],
  names: ['Ana', 'Ben'], scores: [47, 24], turn: 0, frame: 4, ball: 2, call: null, max: 300,
};

// ------------------------------------------------------------------ ?sim=1: the real sim
const SIM = qs.get('sim') === '1';
let sim = null;
let simLast = 0;
let simAcc = 0;
if (SIM) {
  sim = createSim(cfg, tuning);
  sim.rack();
  const bar = document.createElement('div');
  bar.style.cssText = 'position:fixed;right:8px;top:8px;z-index:5;display:flex;gap:6px';
  const btn = (label, fn) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.id = 'b_' + label.split(' ')[0].toLowerCase();
    b.style.cssText = 'padding:10px 12px;border-radius:8px;border:1px solid #5a4630;background:#2a2016;color:#f3e6c8;font:inherit';
    b.onclick = fn;
    bar.append(b);
  };
  const throwAt = (tx, speed, spin) => {
    if (sim.ball) return;
    const x0 = geo.cx + (tx > geo.cx ? -0.12 : 0) * geo.lw;
    const y0 = geo.foulY - 4;
    const dx = tx - x0;
    const dy = geo.headY - y0;
    const l = Math.hypot(dx, dy);
    const sp = speed * geo.s;
    sim.shoot({ x: x0, y: y0, vx: (dx / l) * sp, vy: (dy / l) * sp, spin, ball: COLOR });
  };
  btn('Throw middle', () => throwAt(geo.cx, 2300, 0));
  btn('Throw pocket', () => throwAt(geo.cx + 0.42 * geo.sp, 2300, 0));
  btn('Rack again', () => {
    sim.clear();
    sim.rack();
  });
  document.body.append(bar);
  window.__sim = sim;
  window.__throw = throwAt;
}

const rack = { colors: [0, 1, 2, 3, 4, 5], out: [], pick: COLOR };
const plan = cyclePlan(qs.get('kind') === 'rack' ? 'rack' : 'spare');
const rplan = returnPlan();
const T0 = performance.now();

function frameAt(now, role) {
  const t = qs.has('t') ? num('t', 0) : now - T0;
  const f = {
    nowMs: t, ball: null, ballColor: COLOR, hand: null, placed: null, pins: stand(), cycle: null, ret: null,
    rack: { colors: rack.colors, out: [], pick: COLOR }, canRoll: false, pickHint: false, foulT: -1, scorer, call: null,
    angle: num('angle', 0), mode: role, cfg, view: { w: cssW, h: showH }, calibOn: qs.get('calib') === '1',
  };
  const lc = geo.cx;
  if (SIM) {
    if (!simLast) simLast = now;
    simAcc += Math.min(0.1, (now - simLast) / 1000);
    simLast = now;
    while (simAcc >= DT) {
      sim.step();
      simAcc -= DT;
    }
    f.pins = sim.pins;
    f.ball = sim.ball;
    f.rack.out = [COLOR];
    if (!sim.ball && !sim.moving) f.hand = { x: lc, y: geo.homeY };
    if (sim.ball) f.hand = null;
  } else if (DEMO === 'rack') {
    f.pickHint = true;
  } else if (DEMO === 'hand') {
    f.hand = { x: lc + 0.2 * geo.lw, y: geo.homeY };
    f.rack.out = [COLOR];
  } else if (DEMO === 'roll') {
    const p = (qs.has('t') ? num('t', 0) / 2600 : (t % 2600) / 2600);
    const y = geo.foulY - p * (geo.foulY - geo.headY + 40);
    f.ball = { st: BALL.LANE, x: lc - 0.1 * geo.lw * Math.sin(p * 3), y, z: geo.r, r: geo.r };
    const q = ballQ(-(geo.foulY - y) / geo.r, 0.3);
    f.ball.qw = q[0];
    f.ball.qx = q[1];
    f.ball.qy = q[2];
    f.ball.qz = q[3];
    f.rack.out = [COLOR];
  } else if (DEMO === 'strike') {
    f.pins = strikePins();
    const y = geo.headY + 0.4 * geo.pr;
    const q = ballQ(2.2, 0.3);
    f.ball = { st: BALL.LANE, x: lc + 0.02 * geo.lw, y, z: geo.r, r: geo.r, qw: q[0], qx: q[1], qy: q[2], qz: q[3] };
    f.rack.out = [COLOR];
  } else if (DEMO === 'down') {
    f.pins = downPins();
    f.placed = { x: lc - 0.3 * geo.lw, y: geo.foulY + 0.7 * (geo.homeY - geo.foulY) };
    f.canRoll = true;
    f.rack.out = [COLOR];
  } else if (DEMO === 'sweep') {
    f.pins = downPins();
    f.cycle = { kind: plan.kind, t: qs.has('t') ? num('t', 0) : t % (plan.total + 900), plan };
    f.rack.out = [];
  } else if (DEMO === 'return') {
    f.ret = { t: qs.has('t') ? num('t', 0) : t % (rplan.total + 900), plan: rplan, color: COLOR };
    f.rack.out = [COLOR];
  } else if (DEMO === 'foul') {
    f.foulT = t % 1600;
    f.hand = { x: lc, y: geo.foulY - 4 };
  }
  scorer.nowMs = t;
  return f;
}

function loop(now) {
  try {
    for (const sc of screens) sc.view.draw(frameAt(now, sc.role));
  } catch (e) {
    log('draw failed: ' + e.message + '\n' + (e.stack || '').split('\n').slice(0, 4).join('\n'));
    console.error(e);
    return;
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

if (qs.has('mag')) {
  const k = num('mag', 2);
  const [ax, ay] = (qs.get('at') || `${geo.cx},${geo.headY}`).split(',').map(Number);
  setTimeout(() => {
    const p = view.laneToScreen(ax, ay, {});
    canvas.style.transformOrigin = `${p.x}px ${p.y}px`;
    const wr = $('wrap').getBoundingClientRect();
    const sc = Number(stage.style.transform.replace(/[^0-9.]/g, '')) || 1;
    canvas.style.transform = `translate(${wr.width / sc / 2 - p.x}px, ${wr.height / sc / 2 - p.y}px) scale(${k})`;
  }, 200);
}
setInterval(() => {
  const i = view.info();
  if (!qs.has('quiet')) $('stat').textContent = `${DEMO} look ${LOOK} ${MODE}\npitch ${i.pitchDeg.toFixed(1)}  draws ${i.draws}  build ${i.lastBuildMs.toFixed(0)} ms\n`;
}, 500);
