// Hoops' style page: the machine in the real view (games/hoops/view.js) with the real sim
// (sim.js) and the real shot (throw.js launch()) running: open the gate, let it shoot by itself
// (perfect shots with a little random error, so makes, rim-outs and bank shots all show), switch
// on the hot seconds and the lit rim, red or blue, the one-iPad camera at 820 x 1180 or a free
// orbit camera for inspecting. Click a ball in the tray to shoot it.
// URL: ?frame=solo|half|orbit &side=0|1 &scene=play|gate|tray|air|net|hot|lit|orbit|close
//      &look=0|1|2 (the scene: Classic, Retro, Blacklight)
//      &shot=1 (no controls, a fixed scene, for screenshots) &dpr=1|2 &yaw &pitch &dist (orbit, degrees / metres)
// See docs/rec-room/CONTRACT-hoops.md section 7.
//
// Headless screenshots (CONTRACT-cornhole.md section 12): Chrome --headless=new with
// --use-angle=swiftshader --enable-unsafe-swiftshader draws WebGL2.

import { createView } from '../games/hoops/view.js';
import { createSim, DT, ST } from '../games/hoops/sim.js';
import { launch } from '../games/hoops/throw.js';
import { makeCamera, soloWorld } from '../games/hoops/camera.js';
import { TUNING, machineGeometry, REF_W, REF_H } from '../games/hoops/tuning.js';
import { createLane } from '../lane.js';

const $ = (id) => document.getElementById(id);
const qs = new URLSearchParams(location.search);
const shot = qs.get('shot') === '1';
if (shot) document.body.classList.add('shot');
for (const k of ['frame', 'side', 'dpr', 'look']) if (qs.has(k)) $(k).value = qs.get(k);
const scene = qs.get('scene') || 'play';
if (scene === 'orbit' || scene === 'close') $('frame').value = 'orbit';
if (qs.get('nb') === '0') $('nb').checked = false;

// ?churn=N: a check that swapping the scene frees what the old one held. WebGL object creation is counted
// (live programs, textures, buffers, vertex arrays); the scene is swapped N times and the counts must come back.
const live = { program: 0, texture: 0, buffer: 0, vertexArray: 0 };
if (qs.has('churn')) {
  const P = WebGL2RenderingContext.prototype;
  for (const k of Object.keys(live)) {
    const make = P['create' + k[0].toUpperCase() + k.slice(1)], del = P['delete' + k[0].toUpperCase() + k.slice(1)];
    P['create' + k[0].toUpperCase() + k.slice(1)] = function (...a) { live[k]++; return make.apply(this, a); };
    P['delete' + k[0].toUpperCase() + k.slice(1)] = function (o) { if (o) live[k]--; return del.apply(this, arguments); };
  }
}

const tuning = { ...TUNING };
const geo = machineGeometry();
const sim = createSim(tuning);
const cv = $('cv');
let view = null, lane = null, cam = null;
let cw = REF_W, ch = REF_H;

// ---------------------------------------------------------------------------------------------
// The little game the page plays: a clock, a score, a streak, the gate, an auto-shooter.

const game = {
  score: 0, streak: 0, other: 0, timeLeft: 40, gate01: 0, flash: 0, phase: 'play',
  held: null, // { id, x0, y0, z0, x, y, z, t, dur, shot }
  timeS: 0,
};
let rnd = 1;
const random = () => { rnd = (rnd * 16807) % 2147483647; return (rnd - 1) / 2147483646; };
const gauss = () => { let s = 0; for (let i = 0; i < 4; i++) s += random(); return (s - 2) * 1.73; };

function makeModel() {
  const hotBox = $('hot').checked, litBox = $('lit').checked;
  return {
    lane,
    balls: sim.balls,
    spinAngles: null,
    held: game.held ? { id: game.held.id, x: game.held.x, y: game.held.y, z: game.held.z } : null,
    side: +$('side').value,
    score: game.score,
    timeLeftS: hotBox && game.timeLeft > 9.9 ? 7.4 : game.timeLeft,
    hot: hotBox || (game.timeLeft < 10 && game.timeLeft > 0),
    lit: litBox || game.streak >= tuning.streakAt,
    phase: game.phase,
    countdown: 0,
    gate01: game.gate01,
    gate: sim.gate,
    netKick: [],
    flashScore01: game.flash,
    otherScore: game.other,
    timeS: game.timeS,
    reducedMotion: false,
    grabbable: sim.grabbable(),
  };
}

function pickUp(id, aimX) {
  if (!sim.grab(id)) return false;
  const b = sim.balls.find((o) => o.id === id);
  const err = +$('err').value;
  const x = Math.max(-0.2, Math.min(0.2, aimX));
  const y = 0.15 + random() * 0.05;
  const t = { x, y, power: 1 + gauss() * err * 0.6, aim: gauss() * err * 0.5 };
  game.held = { id, x0: b.x, y0: b.y, z0: b.z, x: b.x, y: b.y, z: b.z, tx: x, ty: y, t: 0, dur: 0.28, shot: launch(t, geo, tuning) };
  return true;
}

function stepGame(dtS) {
  game.timeS += dtS;
  game.flash = Math.max(0, game.flash - dtS * 2.5);
  if (game.gate01 < 1 && sim.gateOpen) game.gate01 = Math.min(1, game.gate01 + dtS * 4);
  if ($('auto').checked) {
    game.timeLeft -= dtS;
    if (game.timeLeft <= 0) { game.timeLeft = 40; game.score = 0; game.streak = 0; game.other = Math.round(random() * 30); }
    if (!sim.gateOpen) { sim.openGate(); }
    if (!game.held) {
      const ids = sim.grabbable();
      if (ids.length && random() < dtS * 3) pickUp(ids[(random() * ids.length) | 0], (random() - 0.5) * 0.3);
    }
  }
  const h = game.held;
  if (h) {
    h.t += dtS;
    const u = Math.min(1, h.t / h.dur);
    const e = u * u * (3 - 2 * u);
    h.x = h.x0 + (h.tx - h.x0) * e;
    h.y = h.y0 + (h.ty - h.y0) * e;
    h.z = h.z0 + (geo.handZ - h.z0) * e;
    if (u >= 1) {
      sim.shoot(h.id, h.shot);
      game.held = null;
    }
  }
}

function onEvents(evs) {
  for (const e of evs) {
    if (e.type === 'score') {
      const hot = game.timeLeft < 10;
      game.score += (hot ? tuning.hotBasket : tuning.basket) + (game.streak >= tuning.streakAt ? tuning.streakBonus : 0);
      game.streak += 1;
      game.flash = 1;
      log(`score ${e.swish ? 'swish' : e.bank ? 'bank' : 'off the rim'}`);
    } else if (e.type === 'miss') {
      game.streak = 0;
    }
  }
}

let simAcc = 0;
function advance(dtS) {
  stepGame(dtS);
  simAcc += dtS;
  while (simAcc >= DT) { onEvents(sim.step()); simAcc -= DT; }
}

const logs = [];
function log(s) { logs.push(s); if (logs.length > 6) logs.shift(); }

// ---------------------------------------------------------------------------------------------
// The stage

let orbitYaw = +(qs.get('yaw') || 62), orbitPitch = +(qs.get('pitch') || 14), orbitDist = +(qs.get('dist') || 2.4);
let orbitT = [0, 0.42, 0.55];
if (scene === 'close') { orbitYaw = -8; orbitPitch = 18; orbitDist = 0.7; orbitT = [0, geo.rimY - 0.05, geo.rimZ + 0.02]; }
if (qs.get('tgt')) orbitT = qs.get('tgt').split(',').map(Number);

function orbit() {
  const yr = (orbitYaw * Math.PI) / 180, pr = (orbitPitch * Math.PI) / 180;
  return {
    eye: [orbitT[0] + Math.sin(yr) * Math.cos(pr) * orbitDist, orbitT[1] - Math.cos(yr) * Math.cos(pr) * orbitDist, orbitT[2] + Math.sin(pr) * orbitDist],
    target: orbitT,
    fovDeg: 40,
  };
}

function rebuild() {
  if (view) view.dispose();
  const frame = $('frame').value;
  const dpr = shot ? +(qs.get('dpr') || 1) : +$('dpr').value;
  const k = frame === 'half' ? 0.5 : 1;
  cw = REF_W * k; ch = REF_H * k;
  const cfg = soloWorld(REF_H);
  lane = createLane(cfg);
  lane.setView('solo', cw, ch);
  cam = makeCamera(cfg, tuning, 'solo');
  view = createView({ canvas: cv, tuning, side: +$('side').value, look: +$('look').value });
  view.resize(cw, ch, dpr);
  view.setScene(geo, cam);
  view.setOrbit(frame === 'orbit' ? orbit() : null);
  view.setNeighbours($('nb').checked);
}

let lastDraw = performance.now();
function drawNow(now) {
  const m = makeModel();
  view.draw(m, now);
  lastDraw = now;
}

// ---------------------------------------------------------------------------------------------
// Fixed scenes for screenshots: the real sim run forward by ticks.

function stepTicks(n, drawEvery = 0, t0 = 0) {
  let now = t0;
  for (let i = 0; i < n; i++) {
    onEvents(sim.step());
    game.timeS += DT;
    now += DT * 1000;
    if (drawEvery && (n - i) <= drawEvery) view.draw(makeModel(), now);
  }
  return now;
}

function settleTray() {
  sim.openGate();
  game.gate01 = 1;
  stepTicks(600);
}

/** Shoot ball `id` from (x, y) with power p and aim a; returns the ball. */
function fire(id, x, y, p, a) {
  sim.grab(id);
  sim.shoot(id, launch({ x, y, power: p, aim: a }, geo, tuning));
  return sim.balls.find((o) => o.id === id);
}

function runScene() {
  game.timeLeft = 23.4;
  game.score = 18;
  game.other = 14;
  if (scene === 'gate') { drawNow(performance.now()); return; }
  if (scene === 'auto') {
    // twenty seconds of the auto-shooter, then the picture
    $('auto').checked = true;
    game.timeLeft = 40; game.score = 0;
    let now = performance.now();
    const secs = +(qs.get('secs') || 20);
    for (let i = 0; i < secs * 60; i++) { advance(1 / 60); now += 1000 / 60; if (i > secs * 60 - 30) view.draw(makeModel(), now); }
    $('auto').checked = false;
    return;
  }
  settleTray();
  const ids = sim.grabbable();
  if (scene === 'tray' || scene === 'orbit') {
    if (scene === 'orbit' && ids.length) {
      const b = fire(ids[0], 0.04, 0.16, 1.0, 0);
      let k = 0;
      while (k++ < 400 && !(b.vz < 0 && b.z < geo.rimZ + 0.25)) stepTicks(1);
    }
    drawNow(performance.now());
    return;
  }
  if (scene === 'hot' || scene === 'lit') {
    $('hot').checked = scene === 'hot';
    $('lit').checked = scene === 'lit';
    game.score = scene === 'hot' ? 37 : 24;
    game.timeLeft = scene === 'hot' ? 6.8 : 21.2;
    game.streak = scene === 'lit' ? 4 : 0;
    // one ball held up, one on its way
    if (ids.length > 1) {
      const b = fire(ids[1], -0.08, 0.17, 1.0, 0.01);
      let k = 0;
      while (k++ < 400 && !(b.vz < 0 && b.z < geo.rimZ + 0.18)) stepTicks(1);
      sim.grab(ids[0]);
      const b0 = sim.balls.find((o) => o.id === ids[0]);
      game.held = { id: ids[0], x: 0.12, y: 0.16, z: geo.handZ, x0: b0.x, y0: b0.y, z0: b0.z, tx: 0.12, ty: 0.16, t: 1, dur: 1, shot: null };
    }
    let now = performance.now();
    for (let i = 0; i < 3; i++) { now += 16; drawNow(now); }
    return;
  }
  if (scene === 'air' && ids.length) {
    const b = fire(ids[0], 0.05, 0.15, 1.0, 0);
    let k = 0;
    while (k++ < 400 && !(b.vz <= 0)) stepTicks(1);
    stepTicks(6);
    drawNow(performance.now());
    return;
  }
  if (scene === 'net' && ids.length) {
    const b = fire(ids[0], -0.04, 0.16, 1.0, 0);
    let k = 0;
    const inNet = () => b.z < geo.rimZ - 0.11 && Math.hypot(b.x, b.y - geo.rimY) < geo.rimR;
    // run to a few ticks short of the net, then draw every tick so the net swings with it
    while (k++ < 600 && !(b.vz < 0 && b.z < geo.rimZ + 0.12)) stepTicks(1);
    let now = performance.now();
    let j = 0;
    while (j++ < 60 && !inNet()) now = stepTicks(1, 1, now);
    log(`net: ${inNet() ? 'in the net' : 'missed the net'} z ${b.z.toFixed(3)}`);
    return;
  }
  drawNow(performance.now());
}

// ---------------------------------------------------------------------------------------------
// Live

let frames = 0, fpsT = performance.now(), last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000) * ($('slow').checked ? 0.25 : 1);
  last = now;
  advance(dt);
  drawNow(now);
  frames++;
  if (now - fpsT > 1000) {
    $('fps').textContent = `${Math.round((frames * 1000) / (now - fpsT))} fps`;
    frames = 0;
    fpsT = now;
    $('out').textContent = `score ${game.score}  streak ${game.streak}  time ${game.timeLeft.toFixed(1)}\n` + logs.join('\n');
  }
  requestAnimationFrame(loop);
}

$('gate').addEventListener('click', () => { sim.openGate(); });
$('reset').addEventListener('click', () => { sim.reset(); game.gate01 = 0; game.held = null; game.score = 0; game.streak = 0; view.resetMotion(); });
for (const id of ['frame', 'dpr']) $(id).addEventListener('change', () => { rebuild(); });
$('side').addEventListener('change', () => view.invalidate());
// the scene is swapped in place (no rebuild), as the game does it in the middle of a round
$('look').addEventListener('change', () => view.setLook(+$('look').value));
$('nb').addEventListener('change', () => view.setNeighbours($('nb').checked));

// orbit: drag to turn, wheel to come closer
let drag = null;
cv.addEventListener('pointerdown', (e) => {
  if ($('frame').value === 'orbit') { drag = { x: e.clientX, y: e.clientY, yaw: orbitYaw, pitch: orbitPitch }; cv.setPointerCapture(e.pointerId); return; }
  const r = cv.getBoundingClientRect();
  const id = view.pick(makeModel(), e.clientX - r.left, e.clientY - r.top);
  if (id >= 0 && !game.held) pickUp(id, ((e.clientX - r.left) / r.width - 0.5) * 0.5);
});
cv.addEventListener('pointermove', (e) => {
  if (!drag) return;
  orbitYaw = drag.yaw - (e.clientX - drag.x) * 0.4;
  orbitPitch = Math.max(-10, Math.min(85, drag.pitch + (e.clientY - drag.y) * 0.3));
  view.setOrbit(orbit());
});
cv.addEventListener('pointerup', () => { drag = null; });
cv.addEventListener('wheel', (e) => {
  if ($('frame').value !== 'orbit') return;
  e.preventDefault();
  orbitDist = Math.max(0.3, Math.min(8, orbitDist * Math.exp(e.deltaY * 0.001)));
  view.setOrbit(orbit());
}, { passive: false });

function bench(n = 200) {
  const m = makeModel();
  const gl = view.kit.gl;
  const px = new Uint8Array(4);
  view.invalidate(); view.draw(m, performance.now());
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  let cpu = 0;
  const t0 = performance.now();
  for (let i = 0; i < n; i++) { const a = performance.now(); view.invalidate(); view.draw(m, t0 + i * 16.7); cpu += performance.now() - a; }
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const ms = (performance.now() - t0) / n;
  // the sleeping path: nothing changed, nothing drawn
  const t1 = performance.now();
  for (let i = 0; i < n; i++) view.draw(m, t0 + n * 16.7);
  const idle = (performance.now() - t1) / n;
  log(`${ms.toFixed(2)} ms a draw with the GPU (${cv.width} x ${cv.height}), ${(cpu / n).toFixed(3)} ms of it on the CPU; ${(idle * 1000).toFixed(1)} us a skipped draw`);
  $('out').textContent = logs.join('\n');
}
$('bench').addEventListener('click', () => bench());

rebuild();
const t0 = performance.now();
if (shot || scene !== 'play') runScene();
else drawNow(t0);
$('out').textContent = `first draw ${(performance.now() - t0).toFixed(0)} ms\n` + logs.join('\n');
if (qs.has('churn')) {
  const n = +qs.get('churn') || 45;
  const t1 = performance.now();
  const start = { ...live };
  const startLook = view.look;
  const times = [];
  for (let i = 1; i <= n; i++) { const a = performance.now(); view.setLook(i % 3); view.draw(makeModel(), performance.now() + i); times.push(performance.now() - a); }
  view.setLook(startLook);
  view.draw(makeModel(), performance.now());
  const same = Object.keys(live).every((k) => live[k] === start[k]);
  times.sort((a, b) => a - b);
  const msg = `churn ${n} swaps: GL objects before ${JSON.stringify(start)} after ${JSON.stringify(live)} ${same ? 'SAME' : 'LEAK'}; a swap and draw takes ${times[Math.floor(times.length / 2)].toFixed(0)} ms (median), ${times[times.length - 1].toFixed(0)} ms (worst)`;
  $('out').textContent += msg + '\n';
  document.title = msg;
}
if (qs.get('bench')) bench(+qs.get('bench'));
document.title = 'Hoops art check (drawn)';
if (!shot) {
  if (scene === 'play') { $('auto').checked = qs.get('auto') !== '0'; }
  requestAnimationFrame((t) => { last = t; loop(t); });
}
