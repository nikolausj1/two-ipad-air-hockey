// Cornhole's style page: the yard, the board and the bags in the real view (games/cornhole/view.js)
// in three framings, three paint schemes, every bag style, a bag on the lip, a pile, a bag in the
// air with its shadow, and a slow replay of a throw through the real sim (sim.js) when it loads.
// URL: ?frame=all|pair|near|far|solo|tall|tallfar|close &scene=show|styles|lip|pile|air|replay &look=0..2
//      &place=yard|arcade|beach &angle=0|90|180 (the table's turn) &wind=-0.5..0.5 (m/s^2)
//      &range=m &aim=x (the replayed throw) &t=seconds &dpr=1|2 &shot=1 (no controls, for screenshots) &foul=1 &w=&h= (the tall frame's CSS px)
//      &style=1 the Far view &clock=seconds (the scenery's own clock in a still; the sky moves by it) &bag=0..5 (scene=one: that style alone on the deck)
//      &reduced=1 reduced motion
// 'tall' is a phone held upright with the game's own camera (camera.js: the picture takes the
// screen's shape). 'tallfar' is the same screen with the camera pitched until its top edge meets
// the ground 11.5 m past the foul line, the most any camera may see (CONTRACT.md 38.4), so the far
// scenery of each place can be judged; its numbers are this page's own, not the game's.
// See docs/rec-room/CONTRACT-cornhole.md section 9.2.

import { createView } from '../games/cornhole/view.js';
import { poseBag } from '../games/cornhole/bagmesh.js';
import { deckFrame } from '../games/cornhole/board.js';
import { makeCamera, soloWorld, handZone, unproject } from '../games/cornhole/camera.js';
import { TUNING, yardGeometry, REF_W, REF_H, BAG_STYLES, WORLD } from '../games/cornhole/tuning.js';
import { createLane } from '../lane.js';
import { LIGHT, PLACES } from '../games/cornhole/theme.js';
import { WIND_SPOT } from '../games/cornhole/placekit.js';
void PLACES;

const $ = (id) => document.getElementById(id);
const qs = new URLSearchParams(location.search);
// &cosmic=1 is the Cosmic scene: its paint and its bags (look 2) in its room (place arcade)
if (qs.get('cosmic') === '1') { qs.set('look', '2'); qs.set('place', 'arcade'); }
const shot = qs.get('shot') === '1';
if (shot) document.body.classList.add('shot');
for (const k of ['frame', 'scene', 'look', 't', 'dpr', 'place', 'angle', 'wind']) if (qs.has(k)) $(k).value = qs.get(k);
$('windOut').value = (+$('wind').value).toFixed(2);
if (qs.get('foul') === '1') $('foul').checked = true;
$('tOut').value = (+$('t').value).toFixed(2);

// light overrides for judging: ?light=key:1.2,sky:0.8,exposure:1.1 (multipliers)
if (qs.get('light')) {
  for (const part of qs.get('light').split(',')) {
    const [k, v] = part.split(':');
    const m = { key: 'keyCol', sky: 'skyCol', fill: 'fillCol', ground: 'groundCol', env: 'envHorizon' }[k];
    if (m) LIGHT[m] = LIGHT[m].map((c) => c * +v);
    else if (k === 'exposure') LIGHT.exposure = +v;
  }
}

const tuning = { ...TUNING, view: qs.get('style') === '1' ? 1 : 0 };
const geo = yardGeometry(tuning);
const F = deckFrame(geo);
const R = geo.bagR;
const SH = geo.shift; // the Far view: the board stands this much further off

// ---------------------------------------------------------------------------------------------
// Fake bags: the sim's data shape ({ id, owner, st, p }) in poses made here.

let nextId = 1;
function bag(owner, p) {
  return { id: nextId++, owner, st: 3, p };
}
function deckPoint(x, s, n) {
  return [F.o[0] + x * F.ex[0] + s * F.es[0] + n * F.en[0], F.o[1] + x * F.ex[1] + s * F.es[1] + n * F.en[1], F.o[2] + x * F.ex[2] + s * F.es[2] + n * F.en[2]];
}
/** A bag lying on the deck at (x, s) (s: up the slope from the front edge), turned by yaw. `lift(x, s)` raises particles (n). */
function onDeck(x, s, yaw, seed = 1, lift = null) {
  const p = new Float64Array(48);
  const n = geo.bagN, sp = geo.bagSide / n;
  const c = Math.cos(yaw), sn = Math.sin(yaw);
  let h = seed * 2654435761;
  const rnd = () => ((h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0) / 4294967296 - 0.5);
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) {
    const u = (k - 1.5) * sp + rnd() * 0.003, v = (r - 1.5) * sp + rnd() * 0.003;
    const px = x + u * c - v * sn, ps = s + u * sn + v * c;
    const nn = R + rnd() * 0.002 + (lift ? lift(px, ps) : 0);
    const w = deckPoint(px, ps, nn);
    p.set(w, (r * n + k) * 3);
  }
  return p;
}
/** Hanging on the hole's lip: the particles over the hole sag into it. */
function onLip(dx, ds, yaw, seed) {
  return onDeck(dx, F.sh + ds, yaw, seed, (px, ps) => {
    const r = Math.hypot(px, ps - F.sh);
    const over = geo.holeR + 0.014 - r;
    if (over <= 0) return 0;
    return -over * 1.25 - over * over * 6;
  });
}
/** Lying across another bag on the deck centred at (ax, as). */
function onBag(x, s, yaw, seed, ax, as) {
  return onDeck(x, s, yaw, seed, (px, ps) => {
    const d = Math.hypot(px - ax, ps - as);
    const t = Math.max(0, Math.min(1, (0.085 - d) / 0.05));
    return t * t * (3 - 2 * t) * 2 * R * 0.86;
  });
}
function onGrass(x, y, yaw, seed) {
  return poseBag(new Float64Array(48), geo, x, y, R, yaw, 0, 0, seed);
}
function inAir(x, y, z, yaw, tilt, seed) {
  return poseBag(new Float64Array(48), geo, x, y, z, yaw, tilt, 0.006, seed);
}

// ---------------------------------------------------------------------------------------------
// Scenes

let sim = null, simMod = null, throwMod = null, simState0 = null, simShot = null, simAt = -1, simNote = '';

async function loadSim() {
  try {
    simMod = await import('../games/cornhole/sim.js');
    try { throwMod = await import('../games/cornhole/throw.js'); } catch (e) { throwMod = null; }
    simNote = 'replay: the real sim.js' + (throwMod ? ' and throw.js launch()' : ' (a hand-made shot)');
  } catch (e) {
    simMod = null;
    simNote = 'replay: sim.js did not load (' + e.message + '); a canned arc instead';
  }
}

function makeShot(t) {
  if (throwMod && throwMod.launch) return throwMod.launch(t, geo, tuning);
  // the contract's closed form, by hand
  const g = tuning.gravity, phi = (tuning.loftDeg * Math.PI) / 180, Rr = t.range;
  const v = Math.sqrt((g * Rr * Rr) / (2 * Math.cos(phi) ** 2 * (Rr * Math.tan(phi) - (0.2 - geo.handZ))));
  const d = Math.hypot(t.aim, 1);
  return { x: t.x, y: t.y, z: geo.handZ, vx: (v * Math.cos(phi) * t.aim) / d, vy: (v * Math.cos(phi)) / d, vz: v * Math.sin(phi), wx: 0, wy: 0, wz: t.spin * tuning.spinRate, c: t.aim / d, s: 1 / d };
}

function setupReplay() {
  if (!simMod) return;
  sim = simMod.createSim(tuning);
  // one blue bag already on the board, then the red throw replays
  const first = makeShot({ x: 0.06, y: -0.2, range: 1.18, aim: 0.05, spin: 0.7, roll: 0.2 });
  sim.throwBag({ ...first, owner: 1 });
  for (let i = 0; i < 1400 && sim.moving; i++) sim.step();
  simState0 = sim.getState();
  // &range= &aim= move the replayed throw (a short one lands on the ground: the beach's sand puff)
  simShot = makeShot({ x: -0.04, y: -0.25, range: +(qs.get('range') || 1.42), aim: +(qs.get('aim') || 0), spin: 0.55, roll: 0.4 });
  simAt = -1;
}

function replayTo(tS) {
  const steps = Math.round(tS / simMod.DT);
  if (steps < simAt || simAt < 0) {
    sim.setState(simState0);
    sim.throwBag({ ...simShot, owner: 0 });
    simAt = 0;
  }
  while (simAt < steps) { sim.step(); simAt++; }
  return sim.bags;
}

/** A canned arc when there is no sim: the bag flies, lands mid-board and slides a little. */
function cannedTo(tS) {
  const T = 0.95;
  const x0 = -0.03, y0 = -0.25, z0 = geo.handZ;
  const y1 = 1.18;
  const tt = Math.min(tS, T);
  const y = y0 + (y1 - y0) * (tt / T);
  const z1 = geo.boardZ0 + geo.slope * (y1 - geo.boardY0) + R;
  const z = z0 + (z1 - z0) * (tt / T) + 0.9 * (tt / T) * (1 - tt / T);
  if (tS < T) return [bag(0, inAir(x0, y, z, 1.57 + tS * 2.5, Math.min(0.15, tS * 0.2) + Math.atan(geo.slope) * (tt / T), 3))];
  const slide = Math.min(0.2, (tS - T) * 0.5);
  return [bag(0, onDeck(x0, (y1 - geo.boardY0) / geo.ty + slide - 0.2 * Math.max(0, slide - 0.15), 1.57 + T * 2.5, 3))];
}

const zone = { rackY: WORLD.rackY, holdMinY: WORLD.holdMinY };
// The rack's y is set per framing in drawAll (dy: each bag's offset from the zone's rackY).
function rackRow(owner, n) {
  const out = [];
  const gap = 0.165;
  for (let i = 0; i < n; i++) out.push({ owner, x: (i - (n - 1) / 2) * gap, y: zone.rackY, dy: i % 2 ? 0.012 : -0.008, yaw: 1.57 + (i - 1.5) * 0.06, lift: 0 });
  return out;
}

function buildModel(scene, tS) {
  nextId = 1;
  const m = { bags: [], styles: [0, 1], rack: [], rackOther: 0, held: null, dropped: null, wind: +$('wind').value, foulFlash: $('foul').checked ? 1 : 0, holeGlow: 0, timeS: qs.has('clock') ? +qs.get('clock') : tS, reducedMotion: qs.get('reduced') === '1' };
  if (scene === 'show') {
    m.styles = [0, 1];
    m.bags.push(bag(1, onDeck(0.09, 0.36, 1.35, 11)));
    m.bags.push(bag(0, onDeck(-0.12, 0.6, 1.9, 12)));
    m.bags.push(bag(1, onLip(0.035, -geo.holeR - 0.03, 1.5, 13)));
    m.bags.push(bag(0, poseBag(new Float64Array(48), geo, 0.02, geo.holeY + 0.02, R, 0.7, 0, 0, 14)));
    m.bags.push(bag(1, onGrass(0.26, 0.3 + SH, 0.4, 15)));
    m.bags.push(bag(0, inAir(-0.02, 0.62 + SH, 0.62, 1.2, 0.35, 16)));
    m.rack = rackRow(0, 1);
    m.rack[0].x = -0.12;
    m.held = { owner: 0, x: 0.1, y: -0.22, z: geo.handZ, yaw: 1.62, tilt: 0.08 };
    m.rackOther = 2;
    m.holeGlow = 0;
  } else if (scene === 'styles') {
    m.styles = BAG_STYLES.map((_, i) => i);
    const spots = [[-0.15, 0.22], [0.15, 0.22], [-0.15, 0.45], [0.15, 0.45], [-0.15, 0.68], [0.15, 0.68]];
    spots.forEach(([x, s], i) => m.bags.push(bag(i, onDeck(x, s, 1.57 + (i - 2.5) * 0.12, 20 + i))));
    m.rack = rackRow(0, 4);
    m.rack.forEach((r, i) => { r.owner = i % 6; });
  } else if (scene === 'one') {
    // one style, twice: flat in the galaxy's bright arms below the hole, and beside the hole
    m.styles = [+(qs.get('bag') || 0), 0];
    m.bags.push(bag(0, onDeck(-0.1, 0.32, 1.45, 61)));
    m.bags.push(bag(0, onDeck(0.09, 0.66, 1.9, 62)));
    m.bags.push(bag(0, onDeck(-0.18, F.sh + 0.03, 1.2, 63)));
  } else if (scene === 'empty') {
    // the board alone
  } else if (scene === 'lip') {
    m.styles = [2, 3];
    m.bags.push(bag(0, onLip(-0.02, -geo.holeR - 0.035, 1.45, 31)));
    m.bags.push(bag(1, onLip(geo.holeR + 0.03, 0.02, 0.2, 32)));
    m.bags.push(bag(1, onDeck(0.07, 0.4, 1.8, 33)));
  } else if (scene === 'pile') {
    m.styles = [4, 5];
    const ax = -0.05, as = 0.55;
    m.bags.push(bag(0, onDeck(ax, as, 1.5, 41)));
    m.bags.push(bag(1, onBag(ax + 0.06, as + 0.07, 0.9, 42, ax, as)));
    m.bags.push(bag(0, onDeck(0.12, 0.85, 2.3, 43)));
    m.rack = rackRow(0, 3);
    m.rackOther = 4;
  } else if (scene === 'air') {
    m.styles = [0, 1];
    const z = 0.12 + tS * 0.22;
    m.bags.push(bag(0, inAir(0.02, 0.35 + SH + tS * 0.12, z, 1.4 + tS, 0.3, 51)));
    m.bags.push(bag(1, inAir(-0.1, 1.15 + SH, 0.26 + tS * 0.1, 0.5, -0.4, 52)));
    m.bags.push(bag(1, onDeck(0.1, 0.5, 1.2, 53)));
    m.rack = rackRow(0, 3);
  } else if (scene === 'replay') {
    m.styles = [0, 1];
    m.bags = simMod ? replayTo(tS) : cannedTo(tS);
    m.rack = rackRow(0, 3);
    m.rackOther = 3;
  }
  return m;
}

// ---------------------------------------------------------------------------------------------
// Stages: a canvas, a view, a lane and a camera each.

const stagesEl = $('stages');
let stages = [];

function closeCam() {
  // a camera of the same shape as camera.js's, close over the hole's front lip
  const pitch = (52 * Math.PI) / 180;
  const c = Math.cos(pitch), s = Math.sin(pitch);
  const T = [0.0, geo.holeY - 0.17, geo.holeZ - 0.02];
  const dist = 0.62;
  return { kind: 'solo', W: REF_W, L: REF_H, F: 1500, cx: REF_W / 2, cy: REF_H / 2, pitch, ex: T[0], ey: T[1] - c * dist, ez: T[2] + s * dist, f: [0, c, -s], u: [0, s, c] };
}

/** A tall phone's camera: the solo camera's shape, pitched so the top edge meets the ground at `far` m. */
function tallCam(cfg, far = 11.5) {
  let best = null;
  for (let deg = 18; deg <= 60; deg += 0.25) {
    const t = { ...tuning, soloPitchDeg: deg, soloFoulFrac: 0.86, soloFrontFrac: 0.62, soloDist: 1.7, soloTallPitchDeg: deg, soloTallFoulFrac: 0.86, soloTallFrontFrac: 0.62, soloTallDist: 1.7 };
    const c = makeCamera(cfg, t, 'solo');
    const top = unproject(c, c.cx, 0, 0);
    if (top.ok && top.y <= far) { best = c; break; }
  }
  return best || makeCamera(cfg, tuning, 'solo');
}

/** A camera looking down at ground point (x, y), `dist` m away along the line of sight, as the solo camera's shape. */
function spotCam(x, y, z, dist, pitchDeg) {
  const pitch = (pitchDeg * Math.PI) / 180;
  const c = Math.cos(pitch), s = Math.sin(pitch);
  return { kind: 'solo', W: REF_W, L: REF_H, F: 1500, cx: REF_W / 2, cy: REF_H / 2, pitch, ex: x, ey: y - c * dist, ez: z + s * dist, f: [0, c, -s], u: [0, s, c] };
}

function makeStage(kind, w, h, dpr, parent, cap) {
  const wrap = document.createElement('div');
  wrap.className = 'stage' + (kind === 'far' ? ' far' : '');
  const cv = document.createElement('canvas');
  wrap.appendChild(cv);
  if (cap) { const c = document.createElement('div'); c.className = 'cap'; c.textContent = cap; wrap.appendChild(c); }
  parent.appendChild(wrap);
  let cfg, camKind, role;
  if (kind === 'near' || kind === 'far') { cfg = { W: REF_W, H: REF_H, G: 100 }; camKind = 'duo'; role = kind === 'near' ? 'host' : 'guest'; }
  else if (kind === 'tall' || kind === 'tallfar') { cfg = { W: w, H: h / 2, G: 0 }; camKind = 'solo'; role = 'solo'; }
  else { cfg = soloWorld(REF_H); camKind = 'solo'; role = 'solo'; }
  const lane = createLane(cfg);
  lane.setView(role, w, h);
  if (kind === 'near' || kind === 'far') lane.setAngle((+$('angle').value * Math.PI) / 180);
  const cam = kind === 'close' ? closeCam() : kind === 'tape' ? spotCam(+(qs.get('x') || 0.0), 0, 0, +(qs.get('dist') || 0.55), +(qs.get('pitch') || 62)) : kind === 'wind' ? spotCam(WIND_SPOT.x, WIND_SPOT.y, 0.1, +(qs.get('dist') || 0.9), +(qs.get('pitch') || 50)) : kind === 'tallfar' ? tallCam(cfg) : makeCamera(cfg, tuning, camKind);
  const z = kind === 'close' || kind === 'tape' || kind === 'wind' ? zone : handZone(cam);
  const view = createView({ canvas: cv, tuning, look: +$('look').value, place: $('place').value });
  view.resize(w, h, dpr);
  view.setScene(geo, cam, z);
  return { kind, view, lane, cam, zone: z, canvas: cv, el: wrap };
}

function rebuild() {
  for (const s of stages) s.view.dispose();
  stages = [];
  stagesEl.textContent = '';
  const frame = $('frame').value;
  const dpr = shot ? +(qs.get('dpr') || 1) : +$('dpr').value;
  const full = shot || frame !== 'all';
  const w = full ? REF_W : REF_W / 2, h = full ? REF_H : REF_H / 2;
  if (frame === 'all') {
    stages.push(makeStage('near', w, h, dpr, stagesEl, "the thrower's iPad"));
    stages.push(makeStage('far', w, h, dpr, stagesEl, 'the far iPad'));
    stages.push(makeStage('solo', w, h, dpr, stagesEl, 'one iPad'));
  } else if (frame === 'pair') {
    // the far iPad turned to face the thrower, the seam's gap, the thrower's iPad
    const k = shot ? 1 : 0.5;
    const col = document.createElement('div');
    col.className = 'pair';
    col.style.gap = 100 * k + 'px';
    stagesEl.appendChild(col);
    stages.push(makeStage('far', REF_W * k, REF_H * k, dpr, col, ''));
    stages.push(makeStage('near', REF_W * k, REF_H * k, dpr, col, ''));
    stages[0].el.classList.add('far');
  } else if (frame === 'tall' || frame === 'tallfar') {
    stages.push(makeStage(frame, +(qs.get('w') || 390), +(qs.get('h') || 844), dpr, stagesEl, ''));
  } else {
    stages.push(makeStage(frame, w, h, dpr, stagesEl, ''));
  }
  for (const s of stages) s.view.setLook(+$('look').value);
  for (const s of stages) if (s.view.setPlace) s.view.setPlace($('place').value);
}

function drawAll() {
  const tS = +$('t').value;
  const model = buildModel($('scene').value, tS);
  for (const s of stages) {
    model.lane = s.lane;
    for (const r of model.rack) r.y = s.zone.rackY + (r.dy || 0);
    if (model.held) model.held.y = Math.max(model.held.y, s.zone.holdMinY + 0.05);
    s.view.draw(model, performance.now());
  }
}

// ---------------------------------------------------------------------------------------------

let playing = false, lastT = 0, frames = 0, fpsT = 0;
function loop(now) {
  if (!playing) return;
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  const t = $('t');
  let v = +t.value + dt * 0.35; // a slow replay
  if (v > +t.max) v = 0;
  t.value = v;
  $('tOut').value = v.toFixed(2);
  drawAll();
  frames++;
  if (now - fpsT > 1000) {
    $('fps').textContent = `${Math.round((frames * 1000) / (now - fpsT))} fps`;
    frames = 0;
    fpsT = now;
  }
  requestAnimationFrame(loop);
}

$('play').addEventListener('change', () => {
  playing = $('play').checked;
  if (playing) {
    if ($('scene').value !== 'replay') $('scene').value = 'replay';
    lastT = fpsT = performance.now();
    frames = 0;
    requestAnimationFrame(loop);
  }
});
for (const id of ['frame', 'dpr']) $(id).addEventListener('change', () => { rebuild(); drawAll(); });
$('look').addEventListener('change', () => { for (const s of stages) s.view.setLook(+$('look').value); drawAll(); });
$('scene').addEventListener('change', () => { $('t').value = $('scene').value === 'replay' ? 0 : 0.4; $('tOut').value = (+$('t').value).toFixed(2); drawAll(); });
$('t').addEventListener('input', () => { $('tOut').value = (+$('t').value).toFixed(2); drawAll(); });
$('foul').addEventListener('change', drawAll);
$('place').addEventListener('change', () => { for (const s of stages) if (s.view.setPlace) s.view.setPlace($('place').value); drawAll(); });
$('angle').addEventListener('change', () => { rebuild(); drawAll(); });
$('wind').addEventListener('input', () => { $('windOut').value = (+$('wind').value).toFixed(2); });
// The scenery's own motion (the breeze, the surf, the neon): keep drawing; each view draws only
// when its place asks for a new picture, as in the game.
let idleOn = true;
function idle() {
  if (!idleOn) return;
  if (!playing) drawAllAt(+$('t').value, performance.now() / 1000);
  requestAnimationFrame(idle);
}
function drawAllAt(tS, clockS) {
  const model = buildModel($('scene').value, tS);
  model.timeS = clockS;
  for (const s of stages) {
    model.lane = s.lane;
    for (const r of model.rack) r.y = s.zone.rackY + (r.dy || 0);
    if (model.held) model.held.y = Math.max(model.held.y, s.zone.holdMinY + 0.05);
    s.view.draw(model, performance.now());
  }
}
window.cornholeArt = { get stages() { return stages; }, drawAllAt, stopIdle() { idleOn = false; }, setPlace(p) { $('place').value = p; for (const s of stages) if (s.view.setPlace) s.view.setPlace(p); } };
$('bench').addEventListener('click', () => {
  const s = stages[0];
  const model = buildModel($('scene').value, +$('t').value);
  model.lane = s.lane;
  const gl = s.view.kit.gl;
  const px = new Uint8Array(4);
  const t0 = performance.now();
  for (let i = 0; i < 200; i++) { s.view.invalidate(); s.view.draw(model, t0); }
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const ms = (performance.now() - t0) / 200;
  $('out').textContent = `${ms.toFixed(2)} ms a draw (${s.kind}, ${$('place').value}, ${s.canvas.width} x ${s.canvas.height})\n${simNote}`;
});

await loadSim();
setupReplay();
rebuild();
const t0 = performance.now();
drawAll();
const tFirst = performance.now() - t0;
$('out').textContent = `${simNote}\nfirst draw ${tFirst.toFixed(0)} ms`;
document.title = 'Cornhole art check (drawn)';
if (!shot) requestAnimationFrame(idle);
