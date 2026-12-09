// Dev page for the bowling view: the three looks on hand-made fake states.
// Options (URL): look=0|1|2|all, scene=<name>, t=<ms>, screen=far|near, mode=two|solo,
// zoom=deck|ball|rack|1, dpr=1|2, shot=1 (no controls), play=1, w=<css width of one canvas>.
import { bowlingGeometry, TUNING } from '../games/bowling/tuning.js';
import { cyclePlan, returnPlan } from '../games/bowling/cycle.js';
import { createView } from '../games/bowling/view.js';

const PIN = { GONE: 0, UP: 1, DOWN: 2 };
const BALL = { LANE: 1, GUTTER: 2, PIT: 3 };
const $ = (id) => document.getElementById(id);
const qs = new URLSearchParams(location.search);
const SCENES = ['full', 'mid', 'hit', 'spare', 'rackcycle', 'return', 'gutter', 'pit', 'foul', 'call', 'wobble'];

const state = {
  look: qs.get('look') || 'all',
  scene: SCENES.includes(qs.get('scene')) ? qs.get('scene') : 'full',
  t: Number(qs.get('t') || 0),
  screen: qs.get('screen') || 'far',
  mode: qs.get('mode') || 'two',
  zoom: qs.get('zoom') || '',
  dpr: Number(qs.get('dpr') || 2),
  play: qs.get('play') === '1',
  w: Number(qs.get('w') || 0),
};
if (qs.get('shot') === '1') document.body.classList.add('shot');

// package S may not have delivered scorer.js yet: a stand-in is passed to the view then
let standIn = null;
try {
  await import('../games/bowling/scorer.js');
  $('note').textContent = 'real scorer.js found';
} catch (e) {
  $('note').textContent = 'scorer.js not found: stand-in scorer';
  standIn = {
    draw(ctx, r, m) {
      ctx.save();
      const look = m && m.look | 0;
      ctx.fillStyle = ['#efe6cc', '#101010', '#05030a'][look];
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.fillStyle = ['#444', '#7cff7c', '#38f0ff'][look];
      ctx.font = `${r.h * 0.3}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('SCORER STAND-IN', r.x + r.w / 2, r.y + r.h / 2);
      ctx.restore();
    },
    drawCall(ctx, r, c) {
      ctx.save();
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 6;
      ctx.font = `bold ${r.h * 0.5}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeText(c.kind.toUpperCase(), r.x + r.w / 2, r.y + r.h / 2);
      ctx.fillText(c.kind.toUpperCase(), r.x + r.w / 2, r.y + r.h / 2);
      ctx.restore();
    },
    dispose() {},
  };
}

const sel = $('scene');
for (const s of SCENES) sel.add(new Option(s, s));
sel.value = state.scene;
$('look').value = state.look;
$('mode').value = state.mode;
$('screen').value = state.screen;
$('dpr').value = String(state.dpr);
$('t').value = state.t;
$('tOut').textContent = state.t;
$('play').checked = state.play;

const looks = state.look === 'all' ? [0, 1, 2] : [Number(state.look)];
let cfg = null;
let geo = null;
const rigs = [];

function build() {
  const st = $('stages');
  st.innerHTML = '';
  rigs.length = 0;
  cfg = state.mode === 'solo' ? { W: 820, H: 1180, G: 0 } : { W: 820, H: 1180, G: 83 };
  for (const lk of looks) {
    const tuning = { ...TUNING, look: lk };
    // any tuning key can be tried from the URL, e.g. &viewTilt=0.85&deckFrac=0.22
    for (const key of Object.keys(TUNING)) if (key !== 'look' && qs.has(key) && Number.isFinite(Number(qs.get(key)))) tuning[key] = Number(qs.get(key));
    geo = bowlingGeometry(cfg, tuning);
    const view = createView({ geo, tuning, scorer: standIn || undefined });
    // a still picture builds every pin sprite at once; bench=1 keeps the game's per-frame budget
    if (qs.get('bench') !== '1') view.dev.budget(0);
    const cv = document.createElement('canvas');
    cv.width = Math.round(820 * state.dpr);
    cv.height = Math.round(1180 * state.dpr);
    const css = state.w || (looks.length === 1 ? 820 : 410);
    cv.style.width = `${css}px`;
    cv.style.height = `${(css * 1180) / 820}px`;
    const wrap = document.createElement('div');
    wrap.className = 'stage';
    wrap.appendChild(cv);
    st.appendChild(wrap);
    rigs.push({ view, tuning, geo, cv, look: lk });
  }
}

const sheet = (marks) => marks.map((m, i) => ({ marks: m, cum: i < 4 ? [9, 28, 37, 56][i] : null }));
function scorerModel(look, now, call) {
  return {
    look, nowMs: now, frames: 10, players: 2,
    sheets: [sheet([['X'], ['7', '/'], ['9', '-'], ['X'], ['3'], [], [], [], [], []]), sheet([['8', '/'], ['X'], ['-', '5'], ['4', '/'], [], [], [], [], [], []])],
    names: ['You', 'Pat'], scores: [56, 48], turn: 0, frame: 5, ball: 1, call,
  };
}

function pinsFull(geo) {
  return geo.pins.map((p) => ({ id: p.id, x: p.x, y: p.y, lx: 0, ly: 0, st: PIN.UP, off: 0 }));
}

function makeModel(rig, now) {
  const g = rig.geo;
  const t = state.t;
  const m = {
    nowMs: now, ball: null, ballColor: 1, hand: null, pins: pinsFull(g), cycle: null, ret: null,
    rack: { colors: [0, 1, 2, 3, 4, 5], away: -1, pick: 1 }, canRoll: false, foulT: -1,
    scorer: scorerModel(rig.look, now, null), call: null, callFlip: false,
  };
  switch (state.scene) {
    case 'full':
      m.hand = { x: g.homeX + 30, y: g.homeY };
      m.rack.away = 1;
      m.canRoll = true;
      break;
    case 'mid':
      m.ball = { x: g.cx - 60 + t * 0.03, y: qs.has('by') ? Number(qs.get('by')) : g.foulY - 0.62 * (g.foulY - g.headY), vx: 40, vy: -1800, spin: 0.55, st: BALL.LANE, t: 0, side: 0 };
      m.rack.away = 1;
      break;
    case 'wobble':
      m.pins = pinsFull(g);
      m.pins[2].lx = 0.1; m.pins[2].ly = -0.09;
      m.pins[4].lx = -0.12; m.pins[4].ly = 0.05;
      m.pins[6].lx = 0.05; m.pins[6].ly = -0.15;
      m.rack.away = 1;
      break;
    case 'hit': {
      const P = m.pins;
      const set = (i, dx, dy, lx, ly, st) => { P[i].x += dx; P[i].y += dy; P[i].lx = lx; P[i].ly = ly; P[i].st = st; };
      set(0, 6, -26, 0.82, -0.57, PIN.DOWN);
      set(1, -18, -34, -0.25, -0.62, PIN.UP);
      set(2, 40, -48, 0.97, -0.24, PIN.DOWN);
      set(3, -30, -12, 0.08, -0.12, PIN.UP);
      set(4, 8, -40, -0.35, -0.93, PIN.DOWN);
      set(5, 36, -20, 0.52, -0.58, PIN.UP);
      set(7, -52, -14, -0.99, 0.12, PIN.DOWN);
      set(8, 16, -30, 0.28, -0.3, PIN.UP);
      m.ball = { x: g.cx + 6, y: g.headY + 36, vx: 0, vy: -1700, spin: 0.2, st: BALL.LANE, t: 0, side: 0 };
      m.rack.away = 1;
      break;
    }
    case 'spare': {
      const plan = cyclePlan('spare');
      const tt = Math.min(plan.total, t);
      const standing = [6, 9, 3, 2];
      m.cycle = { kind: 'spare', t: tt, plan };
      m.pins = pinsFull(g).map((p, i) => {
        if (standing.includes(i)) return p;
        if (tt >= plan.clearAt) return { ...p, st: PIN.GONE };
        const a = (i * 2.3) % 6.28;
        return { ...p, x: p.x + ((i * 37) % 70) - 35, y: p.y - 30 - ((i * 23) % 60), lx: Math.cos(a), ly: Math.sin(a) * 0.8, st: PIN.DOWN };
      });
      m.rack.away = 1;
      break;
    }
    case 'rackcycle': {
      const plan = cyclePlan('rack');
      const tt = Math.min(plan.total, t);
      const standing = [6, 9];
      m.cycle = { kind: 'rack', t: tt, plan };
      m.pins = pinsFull(g).map((p, i) => {
        if (tt >= plan.downAt) return p;
        if (standing.includes(i)) return tt >= plan.clearAt ? p : p;
        if (tt >= plan.clearAt) return { ...p, st: PIN.GONE };
        const a = (i * 2.3) % 6.28;
        return { ...p, x: p.x + ((i * 37) % 70) - 35, y: p.y - 30 - ((i * 23) % 60), lx: Math.cos(a), ly: Math.sin(a) * 0.8, st: PIN.DOWN };
      });
      m.rack.away = 1;
      break;
    }
    case 'return': {
      const plan = returnPlan();
      // rt=<ms> puts the ball's trip at that time (900 to 2300 it is under the lane: the glow travels the track)
      m.ret = { t: qs.has('rt') ? Number(qs.get('rt')) : Math.min(plan.total, 1800 + t * 0.55), plan, color: 1 };
      m.rack.away = 1;
      break;
    }
    case 'gutter': {
      m.ball = { x: (g.gx0 + g.x0) / 2, y: qs.has('by') ? Number(qs.get('by')) : g.foulY - 0.4 * (g.foulY - g.headY) - t * 0.1, vx: 0, vy: -1500, spin: 0, st: BALL.GUTTER, t: 0.2, side: -1 };
      m.rack.away = 1;
      break;
    }
    case 'pit':
      m.ball = { x: g.cx + 10, y: g.deckY0 - 26, vx: 0, vy: -1200, spin: 0, st: BALL.PIT, t: Math.min(0.3, t / 3000 * 0.3), side: 0 };
      m.rack.away = 1;
      break;
    case 'foul':
      m.hand = { x: g.cx + 40, y: g.foulY + 18 };
      m.foulT = t % 1200;
      m.rack.away = 1;
      break;
    case 'call':
      m.call = { kind: 'strike', t: t % 2200 };
      m.scorer.call = m.call;
      m.rack.away = 1;
      m.canRoll = true;
      break;
    default:
  }
  return m;
}

function frame(now) {
  if (state.play) {
    state.t = (now * 0.5) % 3000;
    $('t').value = Math.round(state.t);
    $('tOut').textContent = Math.round(state.t);
  }
  for (const rig of rigs) {
    const ctx = rig.cv.getContext('2d');
    const dpr = state.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    rig.view.drawBackdrop(ctx, rig.cv.width, rig.cv.height);
    const g = rig.geo;
    const model = makeModel(rig, now);
    if (state.mode === 'solo') {
      const k = Math.min(820 / g.W, 1180 / g.L);
      ctx.setTransform(k * dpr, 0, 0, k * dpr, ((820 - g.W * k) / 2) * dpr, ((1180 - g.L * k) / 2) * dpr);
    } else {
      const off = state.screen === 'near' ? g.H + g.G : 0;
      let z = 1;
      let cx = 410;
      let cy = 590;
      if (state.zoom === 'deck') { z = 2.3; cx = g.cx; cy = g.headY - 1.4 * g.rowGap; }
      else if (state.zoom === 'ball') { z = 2.2; cx = g.homeX; cy = g.homeY - off; }
      else if (state.zoom === 'rack') { z = 2.2; cx = g.rackSlots[3].x; cy = g.rackSlots[3].y - off; }
      ctx.setTransform(dpr * z, 0, 0, dpr * z, (410 - cx * z) * dpr, (590 - cy * z - off * z) * dpr);
      if (state.zoom === 'deck') ctx.setTransform(dpr * z, 0, 0, dpr * z, (410 - cx * z) * dpr, (590 - cy * z) * dpr);
    }
    rig.view.draw(ctx, model);
  }
  requestAnimationFrame(frame);
}

for (const id of ['scene', 'look', 'mode', 'screen', 'dpr']) {
  $(id).addEventListener('change', () => {
    state[id] = id === 'dpr' ? Number($(id).value) : $(id).value;
    if (id === 'look') { looks.length = 0; (state.look === 'all' ? [0, 1, 2] : [Number(state.look)]).forEach((v) => looks.push(v)); }
    build();
  });
}
$('t').addEventListener('input', () => { state.t = Number($('t').value); $('tOut').textContent = state.t; });
$('play').addEventListener('change', () => { state.play = $('play').checked; });
$('bench').addEventListener('click', () => { $('out').textContent = JSON.stringify(window.art.bench()); });

window.art = {
  state,
  ready: false,
  bench() {
    const rig = rigs[0];
    const ctx = rig.cv.getContext('2d');
    const k = state.dpr;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    const model = makeModel(rig, 0);
    const tf = performance.now();
    rig.view.draw(ctx, model);
    ctx.getImageData(0, 0, 1, 1); // force the queued drawing to finish, so the time is the real one
    const firstMs = performance.now() - tf;
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) { model.nowMs = i * 16; rig.view.draw(ctx, model); }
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
  // bench=1: time 200 draws of this scene, put the numbers in the page title (for a headless run)
}));
