// Dev page for the darts view: the three looks on hand-made fake states.
// Cosmic's effects: scene=hit (an ordinary dart), hitbig (a treble 20), hitbull, max (a 180), each at t ms after the
// dart landed; skyt=<s> pins the sky's clock; guest=1 draws the far screen as the guest's iPad has it, turned half round.
// Options (URL): look=0|1|2|all, scene=<name>, t=<ms>, screen=far|near|both, half=1 (one iPad: the whole
// table at half size) or mode=two|solo, dpr=1|2, shot=1 (no controls), play=1, w=<css width of a canvas>,
// zoom=board|mat|holder|lamp|shelf (a 2.2x close view), set=0|1|2 (the thrower's house darts), now=<ms> (freeze the clock),
// style=0|1 (0 the classic top-down view, 1 first person: the thrower's iPad in perspective; scene=empty shows a held dart,
// scene=flight with t=0..520 a dart in the air, scene=full a held dart with three in the board; with WebGL2 the darts and
// the hand are 3D: scene=rest is the dart held ready before a finger touches, scene=pull with t=0..2400 the darts carried
// back to the thrower; hx=, hy= move the finger in scene=empty and scene=full, lane px).
import { dartsGeometry, TUNING } from '../games/darts/tuning.js';
import { targetPoint } from '../games/darts/board.js';
import { INTRO_MS, PULL_MS, LABEL_MS } from '../games/darts/cycle.js';
import { createView } from '../games/darts/view.js';

const $ = (id) => document.getElementById(id);
const qs = new URLSearchParams(location.search);
const SCENES = ['empty', 'flickmat', 'three', 'flight', 'bounce', 'pull', 'intro', 'label', 'full', 'rest', 'hit', 'hitbig', 'hitbull', 'max'];
if (qs.has('skyt')) window.__skyT = Number(qs.get('skyt'));

const state = {
  look: qs.get('look') || 'all',
  scene: SCENES.includes(qs.get('scene')) ? qs.get('scene') : 'empty',
  t: Number(qs.get('t') || 0),
  screen: qs.get('screen') || (qs.get('look') ? 'both' : 'both'),
  mode: qs.get('half') === '1' ? 'solo' : qs.get('mode') || 'two',
  zoom: qs.get('zoom') || '',
  dpr: Number(qs.get('dpr') || 2),
  play: qs.get('play') === '1',
  w: Number(qs.get('w') || 0),
  set: Number(qs.get('set') || 1),
  style: qs.get('style') === '1' ? 1 : 0,
};
if (qs.get('shot') === '1') document.body.classList.add('shot');

$('note').textContent = 'real dartart.js and scorer.js are imported';
const sel = $('scene');
for (const s of SCENES) sel.add(new Option(s, s));
sel.value = state.scene;
$('look').value = state.look;
$('mode').value = state.mode;
$('style').value = String(state.style);
$('screen').value = state.screen;
$('dpr').value = String(state.dpr);
$('t').value = state.t;
$('tOut').textContent = state.t;
$('play').checked = state.play;

const looks = state.look === 'all' ? [0, 1, 2] : [Number(state.look)];
const rigs = [];

function build() {
  const st = $('stages');
  st.innerHTML = '';
  rigs.length = 0;
  const cfg = state.mode === 'solo' ? { W: 820, H: 1180, G: 0 } : { W: 820, H: 1180, G: 83 };
  const screens = state.mode === 'solo' ? ['solo'] : state.screen === 'both' ? ['far', 'near'] : [state.screen];
  for (const lk of looks) {
    const tuning = { ...TUNING, look: lk };
    for (const key of Object.keys(TUNING)) if (key !== 'look' && qs.has(key) && Number.isFinite(Number(qs.get(key)))) tuning[key] = Number(qs.get(key));
    const geo = dartsGeometry(cfg, tuning);
    const view = createView({ geo, tuning });
    view.setFirstPerson(state.style === 1);
    for (const screen of screens) {
      const cv = document.createElement('canvas');
      cv.width = Math.round(820 * state.dpr);
      cv.height = Math.round(1180 * state.dpr);
      const cssW = state.w || (looks.length === 1 && screens.length <= 2 ? 820 : looks.length === 1 ? 410 : 300);
      cv.style.width = `${cssW}px`;
      cv.style.height = `${(cssW * 1180) / 820}px`;
      const wrap = document.createElement('div');
      wrap.className = 'stage';
      wrap.appendChild(cv);
      st.appendChild(wrap);
      rigs.push({ view, tuning, geo, cv, look: lk, screen });
    }
  }
}

function scorerModel(look, now) {
  const sum = (score) => ({ game: 'x01', seat: 0, score, left: score, start: 501, rows: [{ scored: 60, left: 441, bust: false }, { scored: 100, left: 341, bust: false }], avg: 53.3, hint: '', legs: 0, thrown: 6 });
  return {
    look, nowMs: now, game: 'x01', opts: { start: 501, out: 'double', legs: 1 }, players: 2,
    names: ['You', 'Pat'], turn: 0, dart: 2, visit: ['T20'], sums: [sum(321), sum(401)], legs: [0, 0],
    over: false, winner: null, lastVisit: null, changedAt: now - 2000,
  };
}

function makeModel(rig, now) {
  const g = rig.geo;
  const t = state.t;
  const sd = state.set;
  const tp = (ring, n, dx = 0, dy = 0) => {
    const p = targetPoint(g, ring, n);
    return { x: p.x + dx, y: p.y + dy };
  };
  const m = {
    nowMs: now, darts: [], flight: null, hand: null, aim: null, mat: 'aim', holder: { left: 3, set: sd },
    chips: { pick: sd, on: true }, pull: null, intro: null, canThrow: true, label: null, scorer: scorerModel(rig.look, now),
  };
  const stuck = (p, i, extra) => ({ x: p.x, y: p.y, seat: 0, set: sd, seed: 1000 + i * 77, bounce: false, off: false, hit: null, i, ...extra });
  const three = () => [stuck(tp('treble', 20, 4, -3), 0), stuck(tp('treble', 20, -9, 11), 1), stuck(tp('single', 5), 2)];
  switch (state.scene) {
    case 'empty': {
      const a = tp('treble', 20);
      m.aim = a;
      m.hand = { x: qs.has('hx') ? Number(qs.get('hx')) : g.pad.cx + 40, y: qs.has('hy') ? Number(qs.get('hy')) : g.pad.cy + 70, set: sd };
      m.holder.left = 2;
      break;
    }
    case 'rest':
      m.holder.left = 2;
      break;
    case 'flickmat':
      m.mat = 'flick';
      m.holder.left = 3;
      break;
    case 'three':
      m.darts = three();
      m.holder.left = 0;
      m.mat = '';
      m.canThrow = false;
      m.chips.on = false;
      m.label = { x: m.darts[2].x, y: m.darts[2].y, text: '5', t: 300 };
      break;
    case 'flight': {
      const target = tp('treble', 20, 6, 4);
      m.flight = { x0: g.pad.cx + 20, y0: g.pad.cy + 40, x: target.x, y: target.y, t: Math.min(520, t), dur: 520, set: sd };
      m.holder.left = 2;
      m.mat = '';
      break;
    }
    case 'bounce': {
      const a = three().slice(0, 2);
      a.push(stuck({ x: g.cx + 150, y: g.floorY }, 5, { bounce: true }));
      a.push(stuck({ x: g.W * 0.12, y: g.by - g.R * 0.7 }, 6, { off: true }));
      m.darts = a;
      m.holder.left = 0;
      m.label = { x: g.cx + 150, y: g.floorY, text: 'OUT', t: 200 };
      break;
    }
    case 'pull':
      m.darts = three();
      m.darts.push(stuck({ x: g.cx - 160, y: g.floorY }, 5, { bounce: true }));
      m.pull = { t: Math.min(PULL_MS, t * 0.5), dur: PULL_MS };
      m.holder.left = 0;
      m.mat = '';
      m.canThrow = false;
      break;
    case 'intro':
      m.intro = { t: Math.min(INTRO_MS, t), dur: INTRO_MS };
      m.canThrow = false;
      m.mat = '';
      break;
    case 'label':
      m.darts = three();
      m.label = { x: m.darts[0].x, y: m.darts[0].y, text: 'T20', t: Math.min(LABEL_MS, t * 0.4) };
      m.holder.left = 0;
      break;
    case 'hit':
    case 'hitbig':
    case 'hitbull':
    case 'max': {
      const at = { hit: ['single', 5, '5'], hitbig: ['treble', 20, 'T20'], hitbull: ['bull', 25, 'BULL'], max: ['treble', 20, 'T20'] }[state.scene];
      const p = tp(at[0], at[1], 3, -2);
      m.darts = state.scene === 'max' ? [stuck(tp('treble', 20, -22, 6), 0), stuck(tp('treble', 20, 25, 4), 1), stuck(p, 2)] : [stuck(p, 2)];
      m.hit = { x: p.x, y: p.y, ring: at[0], big: state.scene !== 'hit', seed: 1154, t };
      if (state.scene === 'max') m.shower = { t };
      m.label = { x: p.x, y: p.y, text: at[2], t: Math.min(LABEL_MS, t) };
      m.holder.left = 0;
      break;
    }
    case 'full':
      m.darts = three();
      m.aim = tp('single', 18);
      m.hand = { x: qs.has('hx') ? Number(qs.get('hx')) : g.pad.cx - 40, y: qs.has('hy') ? Number(qs.get('hy')) : g.pad.cy + 20, set: sd };
      m.holder.left = 1;
      break;
    default:
  }
  return m;
}

const ZOOMS = {
  board: (g) => ({ z: 2.2, cx: g.bx, cy: g.by - g.R * 0.35 }),
  lamp: (g) => ({ z: 2.2, cx: g.cx, cy: g.scorer.h + 60 }),
  shelf: (g) => ({ z: 2.2, cx: g.cx, cy: g.H - 60 }),
  mat: (g) => ({ z: 1.6, cx: g.pad.cx, cy: g.pad.cy }),
  holder: (g) => ({ z: 2.4, cx: g.W - 150, cy: g.pad.cy }),
  chips: (g) => ({ z: 2.4, cx: 120, cy: g.pad.cy }),
  oche: (g) => ({ z: 2.2, cx: g.cx, cy: g.ocheY }),
};

function frame(now) {
  if (qs.has('now')) now = Number(qs.get('now')) || 0; // a fixed clock, so two screenshots can be compared pixel for pixel
  if (state.play) {
    state.t = (now * 0.5) % 3000;
    $('t').value = Math.round(state.t);
    $('tOut').textContent = Math.round(state.t);
  }
  for (const rig of rigs) {
    const ctx = rig.cv.getContext('2d');
    const dpr = state.dpr;
    const g = rig.geo;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    rig.view.setFirstPerson(state.style === 1);
    rig.view.drawBackdrop(ctx, rig.cv.width, rig.cv.height);
    const model = makeModel(rig, now);
    if (rig.screen === 'solo') {
      const k = Math.min(820 / g.W, 1180 / g.L);
      ctx.setTransform(k * dpr, 0, 0, k * dpr, ((820 - g.W * k) / 2) * dpr, ((1180 - g.L * k) / 2) * dpr);
    } else {
      const off = rig.screen === 'near' ? g.H + g.G : 0;
      const zf = ZOOMS[state.zoom];
      if (zf) {
        const { z, cx, cy } = zf(g);
        ctx.setTransform(dpr * z, 0, 0, dpr * z, (410 - cx * z) * dpr, (590 - cy * z) * dpr);
      } else if (rig.screen === 'far' && qs.get('guest') === '1') {
        ctx.setTransform(-dpr, 0, 0, -dpr, g.W * dpr, g.H * dpr);
        model.room = { x: g.W * dpr, y: g.H * dpr, k: -dpr };
      } else ctx.setTransform(dpr, 0, 0, dpr, 0, -off * dpr);
    }
    rig.view.draw(ctx, model);
  }
  requestAnimationFrame(frame);
}

for (const id of ['scene', 'look', 'mode', 'screen', 'dpr', 'style']) {
  $(id).addEventListener('change', () => {
    state[id] = id === 'dpr' || id === 'style' ? Number($(id).value) : $(id).value;
    if (id === 'look') {
      looks.length = 0;
      (state.look === 'all' ? [0, 1, 2] : [Number(state.look)]).forEach((v) => looks.push(v));
    }
    build();
  });
}
$('t').addEventListener('input', () => {
  state.t = Number($('t').value);
  $('tOut').textContent = state.t;
});
$('play').addEventListener('change', () => {
  state.play = $('play').checked;
});
$('bench').addEventListener('click', () => {
  $('out').textContent = JSON.stringify(window.art.bench());
});

window.art = {
  state,
  ready: false,
  bench() {
    const rig = rigs[0];
    const ctx = rig.cv.getContext('2d');
    const k = state.dpr;
    ctx.setTransform(k, 0, 0, k, 0, rig.screen === 'near' ? -(rig.geo.H + rig.geo.G) * k : 0);
    rig.view.setFirstPerson(state.style === 1);
    const model = makeModel(rig, 0);
    const tf = performance.now();
    rig.view.draw(ctx, model);
    ctx.getImageData(0, 0, 1, 1);
    const firstMs = performance.now() - tf;
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) {
      model.nowMs = i * 16;
      rig.view.draw(ctx, model);
    }
    ctx.getImageData(0, 0, 1, 1);
    return { firstDrawMs: Math.round(firstMs), avgMs: (performance.now() - t0) / 200, info: rig.view.info() };
  },
};

build();
if (qs.get('bench') === '1') document.title = `bench ${JSON.stringify(window.art.bench())}`;
requestAnimationFrame(frame);
requestAnimationFrame(() => requestAnimationFrame(() => {
  window.art.ready = true;
  if (qs.get('bench') !== '1') document.title = 'ready';
}));
