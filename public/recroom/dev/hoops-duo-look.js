// Hoops on two iPads: the look. Two canvases head to toe (the top one turned half a turn by CSS), each a
// real createView drawing drawDuo for one device (seat 0's below, seat 1's above), both fed by the same
// two real sims (one per machine) driven by a scripted shooter: makes, rim-outs and misses, balls rolling
// home, a gate that opens at the start. No link and no table: only the picture is judged here.
// Sliders for the ten duo* tuning keys and the solved bridge length. See CONTRACT-hoops.md sections 14 to 17, 24.
//
// URL: ?still=<seconds> runs the script to that moment and freezes (repeatable screenshots)
//      &only=0|1 shows one device 1:1, upright as its player sees it   &ui=0 hides the controls
//      &dpr=1|2  &gap=<px>  &scale=<k> (stage scale; default fits the window)  &side=1 (swap the colours)
//      &<duo key>=<number> any of the ten duo* keys   &speed=<k>
//      &style=0|1|2   the style (tuning.js STYLES): 0 Own hoop (each device shows its own whole machine, the one-iPad
//                     picture), 1 Flat (default), 2 One view (one camera for the strip: the duoOne* keys)
//      &flip=1        with &only: the device is turned half a turn (seat 1's far window then reads upright, as the other player sees it)
//      &look=0|1|2    the scene (Classic, Retro, Cosmic)
//      &state=tray|seam|seam2|rim   a fixed state instead of the script, for both machines: balls waiting in the tray, a ball
//                     leaving the near screen (seam), a ball just come onto the far one (seam2), a ball at the rim
// Headless Chrome with the real GPU (use-angle=metal) draws it; swiftshader works too, slowly.

import { createView } from '../games/hoops/view.js';
import { createSim, DT } from '../games/hoops/sim.js';
import { launch } from '../games/hoops/throw.js';
import { duoCameras, oneCamera, makeCamera, soloWorld, project } from '../games/hoops/camera.js';
import { warpY } from '../games/hoops/bridge.js';
import { TUNING, TUNING_META, machineGeometry, REF_W, REF_H } from '../games/hoops/tuning.js';
import { createLane } from '../lane.js';

const $ = (id) => document.getElementById(id);
const qs = new URLSearchParams(location.search);
if (qs.get('ui') === '0') document.body.classList.add('ui0');
const only = qs.has('only') ? (qs.get('only') === '1' ? 1 : 0) : -1;
const geo = machineGeometry();
const W = REF_W, H = REF_H; // the host screen, CSS px
const tuning = { ...TUNING };
for (const m of TUNING_META) if (m.group === 'Two iPads' && qs.has(m.key) && Number.isFinite(+qs.get(m.key))) tuning[m.key] = +qs.get(m.key);
let G = qs.has('gap') ? +qs.get('gap') : 83;
let style = qs.has('style') ? +qs.get('style') : 1;
const look = qs.has('look') ? +qs.get('look') : 0;
const stateName = qs.get('state') || '';
let dpr = qs.has('dpr') ? +qs.get('dpr') : 2;
let speed = qs.has('speed') ? +qs.get('speed') : 1;
const still = qs.has('still') ? +qs.get('still') : null;
$('dpr').value = String(dpr);
$('speed').value = String(speed);
$('gap').value = String(G);

// ---------------------------------------------------------------------------------------------
// The two machines and the scripted shooter

const SHOTS = [ // [power, aim]: relative to the perfect shot; picked in turn
  [1.0, 0], [1.01, 0.012], [0.985, -0.01], [1.045, 0], [1.0, 0.0], [0.93, 0], [0.995, 0.004], [1.07, 0.02],
  [1.0, -0.006], [0.965, 0.01], [1.0, 0.0], [1.12, -0.01],
];

function makeMachine(side, seed, offset) {
  return {
    side, sim: createSim(tuning), score: 0, streak: 0, flash: 0, gate01: 0, held: null, rnd: seed,
    shot: side * 5, nextAt: 1.2 + offset, openAt: 0.35 + 0.2 * side, made: 0, shots: 0,
  };
}
let machines;
const lcg = (m) => ((m.rnd = (m.rnd * 16807) % 2147483647) - 1) / 2147483646;
let simT = 0; // script seconds
let simAcc = 0;
let paused = false;

function reset() {
  machines = [makeMachine(0, 11, 0), makeMachine(1, 29, 0.7)];
  for (const m of machines) m.sim.reset();
  simT = 0; simAcc = 0;
  for (const v of views) v && v.resetMotion();
}

function stepMachine(m, dtS) {
  const sim = m.sim;
  m.flash = Math.max(0, m.flash - dtS * 2.5);
  if (!sim.gateOpen && simT >= m.openAt) sim.openGate();
  if (sim.gateOpen && m.gate01 < 1) m.gate01 = Math.min(1, m.gate01 + dtS * 4);
  if (!m.held && sim.gateOpen && simT >= m.nextAt) {
    const ids = sim.grabbable();
    if (ids.length) {
      const id = ids[(lcg(m) * ids.length) | 0];
      if (sim.grab(id)) {
        const b = sim.balls.find((o) => o.id === id);
        const [power, aim] = SHOTS[m.shot++ % SHOTS.length];
        const x = (lcg(m) - 0.5) * 0.32;
        const y = 0.12 + lcg(m) * 0.06;
        m.held = { id, x0: b.x, y0: b.y, z0: b.z, x: b.x, y: b.y, z: b.z, tx: x, ty: y, t: 0, dur: 0.3, shot: launch({ x, y, power, aim }, geo, tuning) };
        m.shots++;
      }
    }
    m.nextAt = simT + 1.15 + lcg(m) * 0.5;
  }
  const h = m.held;
  if (h) {
    h.t += dtS;
    const u = Math.min(1, h.t / h.dur);
    const e = u * u * (3 - 2 * u);
    h.x = h.x0 + (h.tx - h.x0) * e;
    h.y = h.y0 + (h.ty - h.y0) * e;
    h.z = h.z0 + (geo.handZ - h.z0) * e;
    if (u >= 1) { sim.shoot(h.id, h.shot); m.held = null; }
  }
}

function onEvents(m, evs) {
  for (const e of evs) {
    if (e.type === 'score') {
      const hot = timeLeft() < 10;
      m.score += (hot ? tuning.hotBasket : tuning.basket) + (m.streak >= tuning.streakAt ? tuning.streakBonus : 0);
      m.streak += 1; m.flash = 1; m.made++;
    } else if (e.type === 'miss') m.streak = 0;
  }
}
const timeLeft = () => Math.max(0, tuning.roundS - (simT % tuning.roundS));

function advance(dtS) {
  simAcc += dtS;
  while (simAcc >= DT) {
    simT += DT;
    for (const m of machines) { stepMachine(m, DT); onEvents(m, m.sim.step()); }
    simAcc -= DT;
  }
}

// ---------------------------------------------------------------------------------------------
// The two devices

const S = () => ({ W: W / 2, H, G });
let cams = null;
const lanes = {}; // near (host role) and far (guest role): the same on both devices
const devs = []; // { seat, canvas, view, el }
const views = [];

function makeModel(m, other) {
  const left = timeLeft();
  return {
    lane: null,
    balls: m.sim.balls,
    spinAngles: null,
    held: m.held ? { id: m.held.id, x: m.held.x, y: m.held.y, z: m.held.z } : null,
    side: m.side,
    score: m.score,
    timeLeftS: left,
    hot: left < 10 && left > 0,
    lit: m.streak >= tuning.streakAt,
    phase: 'play',
    countdown: 0,
    gate01: m.gate01,
    gate: m.sim.gate,
    netKick: [],
    flashScore01: m.flash,
    otherScore: other.score,
    timeS: simT,
    reducedMotion: false,
    grabbable: m.sim.grabbable(),
  };
}
const models = [null, null];
function refreshModels() {
  models[0] = makeModel(machines[0], machines[1]);
  models[1] = makeModel(machines[1], machines[0]);
  const swap = qs.get('side') === '1';
  if (swap) { models[0].side = 1; models[1].side = 0; }
}

// Own hoop: the one-iPad picture of a machine (the game's solo scene), upright for the device's own player
let soloLane = null, soloCam = null;
function soloSetup() {
  const cfg = soloWorld(H, W);
  soloLane = createLane(cfg);
  soloLane.setView('solo', W, H);
  soloCam = makeCamera(cfg, tuning, 'solo');
}

function partsFor(seat) {
  const rectNear = { x: W / 2, y: 0, w: W / 2, h: H };
  const rectFar = { x: 0, y: 0, w: W / 2, h: H };
  const mine = models[seat], theirs = models[1 - seat];
  mine.lane = lanes.near;
  theirs.lane = lanes.far;
  return [
    { model: mine, cam: cams.near, rect: rectNear, zone: 'near' },
    { model: theirs, cam: cams.far, rect: rectFar, zone: 'far' },
  ];
}

function layout() {
  const stage = $('stage');
  const total = only >= 0 ? H : 2 * H + G;
  let k = qs.has('scale') ? +qs.get('scale') : only >= 0 ? 1 : Math.min(1, (innerHeight - 16) / total, (innerWidth - (document.body.classList.contains('ui0') ? 0 : 306)) / W);
  stage.style.width = W + 'px';
  stage.style.height = total + 'px';
  stage.style.transform = `scale(${k})`;
  $('stageWrap').style.height = total * k + 16 + 'px';
  for (const d of devs) {
    d.el.style.top = (only >= 0 ? 0 : d.seat === 1 ? 0 : H + G) + 'px';
    d.el.style.display = only >= 0 && d.seat !== only ? 'none' : '';
    d.el.classList.toggle('top', (only < 0 && d.seat === 1) || qs.get('flip') === '1');
  }
}

function buildDevices() {
  const stage = $('stage');
  stage.textContent = '';
  devs.length = 0;
  views.length = 0;
  const s = S();
  lanes.near = createLane(s); lanes.near.setView('host', W / 2, H);
  lanes.far = createLane(s); lanes.far.setView('guest', W / 2, H);
  cams = camsFor(s);
  $('len').textContent = cams.len.toFixed(2);
  soloSetup();
  for (let seat = 0; seat < 2; seat++) {
    const el = document.createElement('div');
    el.className = 'dev';
    const canvas = document.createElement('canvas');
    el.appendChild(canvas);
    const tag = document.createElement('div');
    tag.className = 'tag';
    tag.textContent = seat === 0 ? 'seat 0 (host) iPad' : 'seat 1 (guest) iPad, turned';
    el.appendChild(tag);
    stage.appendChild(el);
    const view = createView({ canvas, tuning, side: seat, look });
    view.resize(W, H, dpr);
    setStyleOn(view);
    devs.push({ seat, canvas, view, el });
    views.push(view);
  }
  layout();
}

function camsFor(s) {
  if (style === 2) {
    const o = oneCamera(s, tuning);
    return { near: o.cam, far: o.cam, len: o.len, one: o.cam };
  }
  return duoCameras(s, tuning);
}
function setStyleOn(view) {
  if (style === 0) {
    view.setOtherUnit(true);
    view.setSolo();
    view.setScene(geo, soloCam);
  } else {
    view.setOtherUnit(false);
    view.setDuo({ geo, len: cams.len, near: cams.near, far: cams.far, H, G });
  }
}
function applyCameras() {
  const s = S();
  cams = camsFor(s);
  $('len').textContent = cams.len.toFixed(2);
  soloSetup();
  for (const d of devs) setStyleOn(d.view);
}

function drawAll(now) {
  refreshModels();
  for (const d of devs) {
    if (only >= 0 && d.seat !== only) continue;
    if (style === 0) {
      const m = models[d.seat];
      m.lane = soloLane;
      m.front01 = 0; m.dispK = 0.55; m.btnGlow = 0; m.btnPress = 0;
      d.view.draw(m, now);
    } else d.view.drawDuo(partsFor(d.seat), now);
  }
}

// ---------------------------------------------------------------------------------------------
// Controls

function buildSliders() {
  const box = $('sliders');
  for (const m of TUNING_META) {
    if (m.group !== 'Two iPads') continue;
    const row = document.createElement('div');
    row.className = 'row';
    const lab = document.createElement('label');
    lab.textContent = m.label.replace('Two iPads: ', '') + '  (' + m.key + ')';
    const inp = document.createElement('input');
    inp.type = 'range'; inp.min = m.min; inp.max = m.max; inp.step = m.step; inp.value = tuning[m.key];
    const out = document.createElement('output');
    out.textContent = tuning[m.key];
    let timer = 0;
    inp.addEventListener('input', () => {
      tuning[m.key] = +inp.value;
      out.textContent = inp.value;
      clearTimeout(timer);
      timer = setTimeout(applyCameras, 120);
    });
    inp.dataset.key = m.key;
    row.append(lab, inp, out);
    box.appendChild(row);
  }
}
buildSliders();
$('gapv').textContent = G;
$('gap').addEventListener('input', () => { G = +$('gap').value; $('gapv').textContent = G; clearTimeout(gapT); gapT = setTimeout(() => { lanes.near.setConfig({ W: W / 2, H, G }); lanes.far.setConfig({ W: W / 2, H, G }); applyCameras(); layout(); }, 80); });
let gapT = 0;
$('style').value = String(style);
$('style').addEventListener('change', () => { style = +$('style').value; applyCameras(); layout(); });
$('pause').addEventListener('click', () => { paused = !paused; $('pause').textContent = paused ? 'Play' : 'Pause'; });
$('restart').addEventListener('click', reset);
$('reset').addEventListener('click', () => {
  for (const m of TUNING_META) if (m.group === 'Two iPads') tuning[m.key] = TUNING[m.key];
  for (const inp of document.querySelectorAll('#sliders input')) { inp.value = tuning[inp.dataset.key]; inp.nextSibling.textContent = inp.value; }
  applyCameras();
});
$('dpr').addEventListener('change', () => { dpr = +$('dpr').value; for (const d of devs) d.view.resize(W, H, dpr); });
$('speed').addEventListener('change', () => { speed = +$('speed').value; });
addEventListener('resize', layout);

function bench(n = 120) {
  const d = devs[only >= 0 ? only : 0];
  const gl = d.view.kit.gl;
  const px = new Uint8Array(4);
  refreshModels();
  const parts = partsFor(d.seat);
  d.view.drawDuo(parts, 1000);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  let cpu = 0;
  const t0 = performance.now();
  for (let i = 0; i < n; i++) { const a = performance.now(); d.view.drawDuo(parts, 1000 + (i + 1) * 16.7); cpu += performance.now() - a; }
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const ms = (performance.now() - t0) / n;
  const msg = `one device's drawDuo at ${d.canvas.width} x ${d.canvas.height}: ${ms.toFixed(2)} ms a frame with the GPU, ${(cpu / n).toFixed(2)} ms of it on the CPU`;
  $('out').textContent = msg;
  return { ms, cpu: cpu / n, w: d.canvas.width, h: d.canvas.height };
}
$('bench').addEventListener('click', () => bench());

// ---------------------------------------------------------------------------------------------
// Fixed states (&state=): the same ball for both machines, so both seats can be looked at

function setFixedState(name) {
  reset();
  // the gate opens and the balls roll down into the tray (the one-iPad coin, three seconds on)
  for (const m of machines) { m.sim.openGate(); m.gate01 = 1; }
  for (let i = 0; i < 360; i++) for (const m of machines) m.sim.step();
  paused = true;
  if (name === 'tray') return;
  const strip = style === 2 ? cams.one : cams.near;
  const p = { u: 0, v: 0, d: 0 };
  machines.forEach((m, k) => {
    const sim = m.sim;
    const id = sim.grabbable()[0];
    sim.grab(id);
    sim.shoot(id, launch({ x: k ? -0.08 : 0.06, y: 0.12, power: 1, aim: 0 }, geo, tuning));
    const b = sim.balls.find((q) => q.id === id);
    let apex = false;
    for (let i = 0; i < 600; i++) {
      sim.step();
      if (b.vz < 0) apex = true;
      if (name === 'seam' || name === 'seam2') {
        project(strip, b.x, warpY(geo, cams.len, b.y, b.z), b.z, p);
        // seam: the ball is leaving the near screen (just short of its top edge); seam2: it has just come onto the far one
        if (p.v < (name === 'seam' ? H + G + 50 : H - 50)) break;
      } else if (apex && b.z < geo.rimZ + 0.07 && b.y > geo.rimY - 0.12) break;
    }
    m.held = null;
    m.nextAt = 1e9;
  });
  paused = true;
}

// ---------------------------------------------------------------------------------------------
// Run

buildDevices();
reset();
if (stateName) { setFixedState(stateName); for (let i = 0; i < 90; i++) drawAll(1000 + i * 17); }
window.__look = { setFixedState, tuning, machines: () => machines, bench, get cams() { return cams; }, devs, views, drawAll, advance, stepTo, state: () => ({ simT, scores: machines.map((m) => m.score), made: machines.map((m) => m.made), shots: machines.map((m) => m.shots) }) };

/** Run the script to `t` seconds, drawing the last stretch every 1/60 s so the net and the spin settle as they would. */
function stepTo(t, lead = 0.9) {
  let now = 1000;
  const total = Math.max(0, t - simT);
  const frames = Math.round(total * 60);
  for (let i = 0; i < frames; i++) {
    advance(1 / 60);
    now += 1000 / 60;
    if (i >= frames - lead * 60) drawAll(now);
  }
  return now;
}

if (still != null) {
  stepTo(still);
  $('clock').textContent = simT.toFixed(2);
  $('out').textContent = `still at ${simT.toFixed(2)} s  scores ${machines.map((m) => m.score).join(' / ')}\nbridge ${cams.len.toFixed(2)} m`;
  document.title = 'Hoops duo look (still)';
} else {
  let last = performance.now(), frames = 0, fpsT = last;
  const loop = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000) * speed;
    last = now;
    if (!paused) advance(dt);
    drawAll(now);
    frames++;
    if (now - fpsT > 1000) {
      $('fps').textContent = Math.round((frames * 1000) / (now - fpsT));
      $('clock').textContent = simT.toFixed(1);
      frames = 0; fpsT = now;
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
