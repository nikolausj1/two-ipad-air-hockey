// Shuffleboard first-person 3D: the real sim, lane, flick and tuning driving games/shuffleboard/view3d.js.
// URL: ?mode=host|guest|solo  &view=2|1 (2, the default: First person, the long table; 1: the old short table, no longer offered in the game) &w=820 &h=1180 &gap=83  &lift=0..1  &angle=<rad>  &demo=zones|fall|gutter|pack|sum|hand|held|none
//      &calib=1  &ui=0  &scale=<k>  &duo=1 (two iframes head to toe)  &chan=<name>  &fall=<s>  &hold=1
//      &fix=<s> (hold falling demo pucks at this fall time)  &mag=<n>&at=<x>,<y> (CSS-magnify the canvas n times about that
//      lane point, which is moved to the middle of the window: a close-up of real pixels, e.g. ?demo=zones&dpr=2&ui=0&mag=3&at=410,300)
// Host and guest frames share state over a BroadcastChannel (no network): the host runs the sim.
// See docs/rec-room/CONTRACT-shuffle3d.md.

import { TUNING, sanitizeTuning, laneGeometry } from '../tuning.js';
import { createSim, DT, ST } from '../games/shuffleboard/sim.js';
import { createLane } from '../lane.js';
import { createFlick, bindFlickPointer } from '../flick.js';
import { createView3d } from '../games/shuffleboard/view3d.js';
import { VIEW3D } from '../games/shuffleboard/camera3d.js';

const $ = (id) => document.getElementById(id);
const qs = new URLSearchParams(location.search);
if (qs.get('ui') === '0') document.body.classList.add('ui0');
const num = (k, d) => (qs.has(k) && Number.isFinite(Number(qs.get(k))) ? Number(qs.get(k)) : d);
const MODE = qs.get('mode') || 'solo';
const cfg = { W: num('w', 820), H: num('h', 1180), G: num('gap', MODE === 'solo' ? 0 : 83) };
const CHAN = qs.get('chan') || 's3d';
const tuning = sanitizeTuning({ ...TUNING, view3d: num('view', 2) === 1 ? 1 : 2, scene: num('scene', 0) }); // view=2 (default): the long table; view=1: the old short table
const stage = $('stage');

// VIEW3D sliders (any frame; the duo page forwards them by reloading nothing: it just posts them)
const SL = [
  ['nearV', 0.8, 1.0, 0.005], ['foulV', 0.6, 0.98, 0.005], ['taper', 0.3, 0.9, 0.01],
  ['nearWidth', 0.5, 1.1, 0.01], ['overheadF', 1, 3, 0.05], ['liftRamp', 0.05, 0.5, 0.01],
];
for (const k of Object.keys(VIEW3D)) if (qs.has('v_' + k)) VIEW3D[k] = Number(qs.get('v_' + k));

if (qs.get('duo') === '1' && MODE !== 'guest') {
  buildDuo();
} else {
  buildFrame();
}

// ------------------------------------------------------------------------------------------------

function buildDuo() {
  const k = Number(qs.get('scale')) || Math.min(1, (innerHeight - 10) / (2 * cfg.H + 100));
  stage.style.transform = `scale(${k})`;
  const chan = 'duo-' + Math.random().toString(36).slice(2, 7);
  const pass = new URLSearchParams(qs);
  pass.delete('duo');
  pass.delete('scale');
  pass.set('ui', '0');
  pass.set('chan', chan);
  pass.set('gap', String(cfg.G));
  for (const m of ['guest', 'host']) {
    const f = document.createElement('iframe');
    f.className = m === 'guest' ? 'top' : '';
    f.style.width = cfg.W + 'px';
    f.style.height = cfg.H + 'px';
    f.style.top = (m === 'guest' ? 0 : cfg.H + cfg.G) + 'px';
    pass.set('mode', m);
    f.src = 'shuffle3d.html?' + pass;
    stage.append(f);
  }
  $('stat').textContent = 'Two iPads: top is the guest (turned half a turn), bottom the host.';
  const bc = new BroadcastChannel(chan);
  // the bar's buttons act on the host frame
  for (const id of ['spin', 'demoZones', 'demoFall', 'demoGutter', 'demoPack', 'demoSum', 'clear', 'calib']) $(id).onclick = () => bc.postMessage({ cmd: id });
  $('lift').oninput = (e) => bc.postMessage({ cmd: 'lift', v: Number(e.target.value) });
  $('duo').onclick = () => { const u = new URLSearchParams(qs); u.delete('duo'); location.search = u.toString(); };
}

function buildFrame() {
  const canvas = document.createElement('canvas');
  const guest = MODE === 'guest';
  const role = MODE;
  const vw = cfg.W;
  const vh = role === 'solo' ? num('vh', cfg.H) : cfg.H; // solo: one screen of this height (picture letterboxed)
  const soloCfg = role === 'solo' ? { W: num('sw', cfg.W), H: vh / 2, G: 0 } : cfg;
  const useCfg = role === 'solo' && qs.has('phone') ? { W: 390, H: 422, G: 0 } : soloCfg;
  const sw = role === 'solo' && qs.has('phone') ? 390 : vw;
  const sh = role === 'solo' && qs.has('phone') ? 844 : vh;
  canvas.style.width = sw + 'px';
  canvas.style.height = sh + 'px';
  if (!qs.has('ui') || qs.get('ui') !== '0') {
    const k = Number(qs.get('scale')) || Math.min(1, (innerHeight - 10) / sh);
    stage.style.transform = `scale(${k})`;
  }
  stage.append(canvas);
  const geo = laneGeometry(useCfg, tuning);
  const sim = createSim(useCfg, tuning);
  const lane = createLane(useCfg); // only for startSpin (the angle's clock)
  const view = createView3d({ canvas, geo, tuning });
  view.resize(sw, sh, Math.min(2, num('dpr', devicePixelRatio || 1)));
  const bc = new BroadcastChannel(CHAN);

  const state = {
    angle: num('angle', 0), hand: null, summary: null, calib: qs.get('calib') === '1', liftOverride: qs.has('lift') ? num('lift', 0) : undefined,
    counted: [], upright: 0, upright2: undefined, ghosts: [], round: 1, shots: 0, handSpin: 0.6,
  };
  if (qs.get('hold') === '1' || qs.get('demo') === 'held') state.hand = { owner: 0, x: geo.W * 0.4, y: geo.nearFoulY + geo.r * 3, held: true };
  else state.hand = { owner: 0, x: geo.homeX, y: geo.homeY, held: false };
  lane.setAngle(state.angle);

  const flick = createFlick({
    geo, tuning,
    onHold: (x, y) => { state.hand = { owner: 0, x, y, held: true }; },
    onShot: (s) => { state.shots += 1; sim.shoot({ owner: 0, x: s.x, y: s.y, vx: s.vx, vy: s.vy }); state.hand = null; setTimeout(() => (state.hand = { owner: 1, x: geo.homeX, y: geo.homeY, held: false }), 900); },
    onCancel: () => { state.hand = { owner: 0, x: geo.homeX, y: geo.homeY, held: false }; },
  });
  if (!guest) bindFlickPointer(canvas, view, flick);

  const FIX = qs.has('fix') ? num('fix', 0.07) : null;
  function put(owner, x, y, st = ST.REST, fallS = 0, a = undefined, fix = false) {
    const p = sim.shoot({ owner, x, y, vx: 0, vy: 0 });
    p.st = st;
    p.fallS = fallS;
    if (typeof a === 'number') p.a = a;
    if (fix && FIX !== null) { p.fix = FIX; p.fallS = FIX; }
    state.shots += 1;
    return p;
  }
  function demo(name) {
    sim.clear();
    state.summary = null;
    state.round += 1; // a new round forgets the pucks lying in the gutters
    state.shots = 0;
    const { x0, x1, y0, zone3Y, zone2Y, farFoulY, r, W } = geo;
    const mid = W / 2;
    if (name === 'zones') {
      put(0, mid - r * 2.2, y0 + r * 0.5, ST.REST, 0, 0.4); // hanger (4)
      put(1, mid + r * 2.4, (y0 + zone3Y) / 2 + r, ST.REST, 0, 2.1); // 3
      put(0, mid - r * 2.6, (zone3Y + zone2Y) / 2 + r * 0.5, ST.REST, 0, 4.0); // 2
      put(1, mid + r * 2.6, (zone2Y + farFoulY) / 2 - r * 3, ST.REST, 0, 5.3); // 1
      put(0, mid, farFoulY - r * 1.5, ST.REST, 0, 1.2);
      put(1, mid - r * 3.3, zone2Y + r * 5, ST.REST, 0, 3.3);
    } else if (name === 'pack') {
      // five close together in the 2 zone: two touching, one nearly, two a little apart
      const yc = (zone3Y + zone2Y) / 2;
      put(0, mid - r, yc, ST.REST, 0, 0.7);
      put(1, mid + r, yc, ST.REST, 0, 2.6); // touches the first
      put(0, mid + r * 0.2, yc + r * 2.05, ST.REST, 0, 5.0);
      put(1, mid - r * 3.25, yc - r * 0.4, ST.REST, 0, 1.9);
      put(1, mid + r * 3.3, yc + r * 0.3, ST.REST, 0, 3.7);
    } else if (name === 'gutter') {
      // pucks lying in the gutters (they stay after the sim lets them go), one a little overlapped
      // (it stops short of the first), and one mid fall
      const gl = x0 - r * 1.02;
      const gr = x1 + r * 1.02;
      put(0, gl, zone3Y, ST.FALLING, 1.0, 0.5);
      put(1, gl, zone3Y + r * 1.3, ST.FALLING, 1.05, 2.2);
      put(0, gr, (zone2Y + farFoulY) / 2, ST.FALLING, 1.0, 3.9);
      put(1, mid + r * 2, y0 - r * 1.02, ST.FALLING, 1.0, 1.4);
      put(0, mid - r * 2, (y0 + zone3Y) / 2, ST.REST, 0, 4.4);
      put(1, x1 + r * 0.3, zone2Y + r * 4, ST.FALLING, num('fall', 0.07), 0.9, true);
    } else if (name === 'fall') {
      put(0, mid, y0 + (zone3Y - y0) * 0.5, ST.REST, 0, 1.0);
      put(1, x0 - r * 0.2, (zone3Y + zone2Y) / 2, ST.FALLING, num('fall', 0.12), 2.0, true);
      put(0, x1 + r * 0.5, zone2Y, ST.FALLING, num('fall', 0.5), 3.0, true);
    } else if (name === 'sum') {
      const a = put(0, mid - r * 2.2, (y0 + zone3Y) / 2);
      const b = put(0, mid + r * 2.2, (zone3Y + zone2Y) / 2);
      put(1, mid, (zone2Y + farFoulY) / 2);
      put(1, mid - r * 3, zone2Y + r * 5);
      state.summary = { counted: [{ id: a.id, value: 3 }, { id: b.id, value: 2 }], cutY: zone2Y + r * 2 };
      state.upright = -(state.angle + (guest ? Math.PI : 0));
      if (MODE === 'solo' && qs.get('pass') === '1') state.upright2 = state.upright + Math.PI;
    } else if (name === 'hand') {
      state.hand = { owner: 0, x: geo.homeX, y: geo.homeY, held: false };
    }
  }
  const D = qs.get('demo');
  if (D && D !== 'none') demo(D);

  function spin() {
    const from = state.angle % (2 * Math.PI) === 0 ? 0 : state.angle;
    lane.startSpin(from, from + Math.PI, performance.now(), tuning.spinMs);
  }
  function command(c, v) {
    if (c === 'spin') spin();
    else if (c === 'demoZones') demo('zones');
    else if (c === 'demoFall') demo('fall');
    else if (c === 'demoGutter') demo('gutter');
    else if (c === 'demoPack') demo('pack');
    else if (c === 'demoSum') demo('sum');
    else if (c === 'clear') { sim.clear(); state.summary = null; state.round += 1; state.shots = 0; }
    else if (c === 'calib') state.calib = !state.calib;
    else if (c === 'lift') state.liftOverride = v < 0 ? null : v;
  }
  if (!qs.has('chan') || MODE !== 'guest') {
    for (const id of ['spin', 'demoZones', 'demoFall', 'demoGutter', 'demoPack', 'demoSum', 'clear', 'calib']) $(id).onclick = () => command(id);
    $('lift').oninput = (e) => { const v = Number(e.target.value); $('liftv').textContent = v < 0 ? 'auto' : v.toFixed(2); command('lift', v); };
    $('duo').onclick = () => { const u = new URLSearchParams(qs); u.set('duo', '1'); u.set('mode', 'host'); location.search = u.toString(); };
    const sl = $('sl');
    for (const [k, lo, hi, st] of SL) {
      const l = document.createElement('label');
      const i = document.createElement('input');
      i.type = 'range'; i.min = lo; i.max = hi; i.step = st; i.value = VIEW3D[k];
      l.textContent = k + ' ';
      const s = document.createElement('span'); s.textContent = VIEW3D[k]; l.append(s);
      i.oninput = () => { VIEW3D[k] = Number(i.value); s.textContent = i.value; view.invalidate(); };
      sl.append(l, i);
    }
  }
  bc.onmessage = (e) => {
    const m = e.data;
    if (m.cmd) { if (!guest) command(m.cmd, m.v); return; }
    if (guest && m.s) { Object.assign(state, m.s); sim.pucks.length = 0; for (const p of m.pucks) sim.pucks.push(p); }
  };

  // ?mag=<n>&at=<x>,<y>: magnify the canvas n times about a lane point, and put that point mid window
  function applyMag() {
    const n = num('mag', 1);
    if (n === 1 || !qs.has('at')) return;
    const [ax, ay] = qs.get('at').split(',').map(Number);
    if (!Number.isFinite(ax) || !Number.isFinite(ay)) return;
    const at = view.laneToScreen(ax, ay, { x: 0, y: 0 });
    const k = (Number(stage.style.transform.replace(/.*scale\(([^)]*)\).*/, '$1')) || 1) * n;
    const w = $('wrap');
    stage.style.transform = `translate(${w.clientWidth / 2 - at.x * k}px, ${w.clientHeight / 2 - at.y * k}px) scale(${k})`;
  }

  let acc = 0;
  let last = performance.now();
  let frames = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    if (!guest) {
      acc += Math.min(0.05, (now - last) / 1000);
      while (acc >= DT) {
        sim.step();
        acc -= DT;
        for (const p of sim.pucks) if (p.fix !== undefined && p.st === ST.FALLING) p.fallS = p.fix; // demo pucks held mid fall
      }
      if (lane.spinning) { lane.tickSpin(now); state.angle = lane.angle; }
    }
    last = now;
    if (MODE === 'host' || (MODE === 'solo' && qs.get('chan'))) {
      bc.postMessage({ s: { angle: state.angle, hand: state.hand, summary: state.summary, calib: state.calib, liftOverride: state.liftOverride, upright: state.upright, upright2: state.upright2, round: state.round, shots: state.shots, handSpin: state.handSpin }, pucks: sim.pucks });
    }
    const drew = view.draw({
      pucks: sim.pucks, hand: state.hand, turn: 0, phase: 'aim', nowMs: now, upright: state.upright, upright2: state.upright2,
      summary: state.summary, ghosts: state.ghosts, round: state.round, shots: state.shots, tick: sim.tick, handSpin: state.handSpin, angle: state.angle, mode: role, cfg: useCfg, view: { w: sw, h: sh },
      calibOn: state.calib, liftOverride: state.liftOverride,
    });
    frames++;
    if (frames === 2) applyMag();
    if (frames === 3) window.__ready = true;
    if (drew) {
      const i = view.info();
      $('stat').textContent = `lift ${i.lift.toFixed(2)}  pitch ${i.pitchDeg.toFixed(1)}\ndraws ${i.draws}  build ${i.lastBuildMs.toFixed(0)} ms  ${i.w}x${i.h}`;
    }
  }
  requestAnimationFrame(frame);
  window.__view = view;
  window.__state = state;
}
