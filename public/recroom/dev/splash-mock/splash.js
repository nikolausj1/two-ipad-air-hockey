// Splash options for Rec Room's app (design mock): the page around them. The real Home screen is in an
// iframe; the splash is drawn over it and lands on the band it measures there.
//   ?o=A..E  the option    &auto=0  wait for Replay    &slow=1  quarter speed    &at=900  freeze at 900 ms
//   &m=alley the machine C starts with    &bar=0  no controls    &fade=1  the reduced-motion version
// window.__splash: { load, last } holds the 3D's load time and the last play's frame count.
import { createMinis, GAMES } from '../concepts-2/minis/core.js';
import { build as buildAirHockey } from '../../menu/airhockey-mini.js';
import { build as buildAlley } from '../concepts-2/minis/models/alley.js';
import { NAME as SKEE } from '../../games/alley/name.js';
import { NAME as POP } from '../../games/hoops/name.js';
import { lockup, lockupIn, openSize, drawEdge, span, smooth } from './parts.js';
import A from './a.js';
import B from './b.js';
import C from './c.js';
import D from './d.js';
import E from './e.js';

const OPTS = { A, B, C, D, E };
const NAMES = { shuffleboard: 'Shuffleboard', darts: 'Darts', bowling: 'Bowling', cornhole: 'Cornhole', alley: SKEE, hoops: POP, airhockey: 'Air Hockey' };
const TURN = ['alley', 'hoops', 'airhockey', 'bowling', 'darts', 'shuffleboard', 'cornhole'];    // the order C goes through
const q = new URLSearchParams(location.search), $ = (s) => document.querySelector(s);
const frame = $('#home'), strip = $('#strip');
const el = { splash: $('#splash'), curtain: $('#curtain'), inner: $('#inner'), glows: $('#glows'), shade: $('#shade'), word: $('#word'), bars: [...document.querySelectorAll('.bar')] };
const still = matchMedia('(prefers-reduced-motion: reduce)');
const plain = () => q.get('fade') === '1' || still.matches;
const info = (window.__splash = { load: null, last: null });
const store = { get: () => { try { return +localStorage.getItem('recroom-splash-turn') || 0; } catch { return 0; } }, set: (v) => { try { localStorage.setItem('recroom-splash-turn', v); } catch { /* fine */ } } };

let opt = OPTS[(q.get('o') || 'A').toUpperCase()] || A;
let slow = q.get('slow') === '1', turn = store.get(), minis = null, stages = {}, ctx = null, run = null, raf = 0;

if (TURN.includes(q.get('m'))) turn = TURN.indexOf(q.get('m'));

const nextFrame = () => new Promise((r) => requestAnimationFrame(r));
el.word.style.opacity = 0;
for (const b of el.bars) b.style.opacity = 0;

// ------------------------------------------------------------------------------ Home, and where its band is
async function homeReady() {
  const ok = () => { try { const d = frame.contentDocument, l = d && d.querySelector('#lobby.st-start'); return d.readyState === 'complete' && l && !l.classList.contains('hidden') && d.querySelector('.st-band .st-stripes i').getBoundingClientRect().width > 0; } catch { return false; } };
  while (!ok()) await new Promise((r) => setTimeout(r, 40));
  await frame.contentDocument.fonts.ready;
  await nextFrame(); await nextFrame();
}
function measure() {
  const d = frame.contentDocument, view = frame.contentWindow, dpr = devicePixelRatio || 1;
  const snap = (v) => Math.round(v * dpr) / dpr;        // boxes are painted on whole device pixels
  const word = d.querySelector('.st-band .st-wordmark'), w = word.getBoundingClientRect(), fs = parseFloat(view.getComputedStyle(word).fontSize);
  const bars = [...d.querySelectorAll('.st-band .st-stripes i')].map((i) => { const r = i.getBoundingClientRect(), y = snap(r.top); return { x: r.left, y, w: r.width, h: snap(r.bottom) - y }; });
  const last = d.querySelector('.st-band .st-stripes'), line = parseFloat(view.getComputedStyle(last).fontSize) * 0.045;    // the dark line under the stripes
  return { word: { x: w.left, y: w.top }, wordW: w.width - fs * 0.075, fs, bars, edge: snap(last.getBoundingClientRect().bottom + line) };
}

// ------------------------------------------------------------------------------ the 3D
async function load3d() {
  const t0 = performance.now();
  minis = createMinis({ maxDpr: 2, motion: 'always' });
  if (!minis) return;
  minis.register('airhockey', () => buildAirHockey());
  minis.register('alley', () => aboveFloor(buildAlley()));
  await minis.load([...GAMES, 'airhockey']);
  info.load = Math.round(performance.now() - t0);
}
// The Skee Ball model has a step that sits below its floor. A room's floor hides it; here there is none.
function aboveFloor(m) {
  let z = -1e9;
  for (const p of m.parts) {
    if (p.node === 'ball0' || p.node === 'ball1') continue;
    const g = p.geometry, y = (i) => g.position[i * 3 + 1], keep = [];
    for (let i = 0; i < g.index.length; i += 3) {
      const t = [g.index[i], g.index[i + 1], g.index[i + 2]];
      if (t.every((v) => y(v) < -0.02)) continue;
      keep.push(...t);
      for (const v of t) z = Math.max(z, g.position[v * 3 + 2]);
    }
    if (keep.length < g.index.length) p.geometry = { ...g, index: new g.index.constructor(keep) };
  }
  m.bounds.min[1] = 0; m.bounds.max[2] = z + 0.002;
  return m;
}
const ids = [...GAMES, 'airhockey'];

function stageFor(c) {
  const key = opt.id + (opt.perShape ? (innerWidth > innerHeight ? 'w' : 't') : '');
  if (!stages[key]) { const s = opt.stage(c); stages[key] = { s, plan: c.plan }; }
  c.plan = stages[key].plan;
  return stages[key].s;
}

// Everything an option needs, measured afresh for each play.
function setup() {
  for (const k in stages) { stages[k].s.pause(); stages[k].s.canvas.style.visibility = 'hidden'; }
  el.glows.textContent = '';
  const c = { W: innerWidth, H: innerHeight, el, minis, ids, home: measure(), machine: TURN[turn % TURN.length] };
  el.word.style.fontSize = c.home.fs + 'px';
  ctx = c;
  if (plain() || (opt.needs3d && !minis)) { c.draw = fade(c); c.ms = 1600; return; }
  if (opt.needs3d) { c.stage = stageFor(c); c.canvas = c.stage.canvas; c.canvas.style.visibility = 'visible'; c.canvas.style.opacity = 1; }
  const v = opt.layout(c);
  c.draw = (t) => opt.draw(c, v, t);
  c.ms = opt.ms;
}
// less motion: the lockup fades in, then all of it fades to Home
function fade(c) {
  const L = lockup(c, c.W / 2, c.H * 0.485, openSize(c));
  return (t) => { lockupIn(c, L, 1000); drawEdge(c, c.H); const a = smooth(span(t, 0, 300)); el.word.style.opacity = a; for (const b of el.bars) b.style.opacity = a; el.splash.style.opacity = 1 - smooth(span(t, 1050, 540)); };
}

// ------------------------------------------------------------------------------ the one clock
function stop() { cancelAnimationFrame(raf); if (ctx && ctx.stage) ctx.stage.pause(); run = null; strip.classList.remove('playing'); }

function play() {
  stop(); setup(); paint();
  ctx.draw(0);
  run = { t: 0, last: 0, n: 0, first: 0, worst: 0, late: 0 };
  strip.classList.add('playing');
  const me = run;
  const tick = (now) => {
    if (run !== me) return;
    raf = requestAnimationFrame(tick);            // asked for first, so this runs before the kit's own frame
    if (!me.last) { me.first = me.last = now; if (ctx.stage) ctx.stage.resume(); return; }
    const dt = now - me.last; me.last = now; me.n++; me.worst = Math.max(me.worst, dt); if (dt > 25) me.late++;
    me.t += dt * (slow ? 0.25 : 1);
    ctx.draw(Math.min(me.t, ctx.ms));
    if (me.t >= ctx.ms) {
      info.last = { option: opt.id, ms: ctx.ms, frames: me.n, fps: +((me.n * 1000) / (now - me.first)).toFixed(1), worst: +me.worst.toFixed(1), late: me.late, w: innerWidth, h: innerHeight };
      stop();
    }
  };
  raf = requestAnimationFrame(tick);
}

async function freeze(t) {
  stop(); setup(); paint();
  if (ctx.stage) ctx.stage.resume();
  const c = ctx;
  for (let i = 0; i < 6 && c === ctx; i++) { c.draw(Math.min(t, c.ms)); await nextFrame(); }
  if (c === ctx && c.stage) c.stage.pause();
  info.frozen = t;
}
info.freeze = (id, t) => { opt = OPTS[id] || opt; return freeze(t); };

// ------------------------------------------------------------------------------ the controls
for (const o of Object.values(OPTS)) {
  const b = document.createElement('button');
  b.type = 'button'; b.dataset.o = o.id;
  b.addEventListener('click', () => { opt = o; play(); });
  $('#opts').appendChild(b);
}
function paint() {
  for (const b of $('#opts').children) {
    const o = OPTS[b.dataset.o], on = o === opt;
    b.setAttribute('aria-label', `${o.id}. ${o.name}`);
    b.textContent = (innerWidth < 560 && !on ? o.id : `${o.id}. ${o.name}`) + (o === C && on ? `: ${NAMES[TURN[turn % TURN.length]]} (${(turn % TURN.length) + 1} of ${TURN.length})` : '');
    b.setAttribute('aria-pressed', on);
  }
  $('#slow').setAttribute('aria-pressed', slow);
}
$('#replay').addEventListener('click', () => { if (opt === C) { turn = (turn + 1) % TURN.length; store.set(turn); } play(); });
$('#slow').addEventListener('click', () => { slow = !slow; paint(); });
$('#hide').addEventListener('click', () => { const h = strip.classList.toggle('hidden'); $('#hide').textContent = h ? 'Controls' : 'Hide'; });
if (q.get('bar') === '0') strip.style.display = 'none';
let sized = 0;
addEventListener('resize', () => { clearTimeout(sized); sized = setTimeout(() => { if (!ctx) return; if (q.has('at')) freeze(+q.get('at')); else { stop(); el.splash.style.opacity = 0; } }, 150); });

// ------------------------------------------------------------------------------ start
paint();
await Promise.all([homeReady(), load3d().catch((e) => console.warn('splash: no 3D', e))]);
// draw each 3D option once behind the flat green, so the first play does not wait for shaders
if (minis && !plain()) {
  const want = opt;
  el.splash.style.visibility = 'hidden'; document.body.style.background = '#0b2a20'; frame.style.visibility = 'hidden';
  for (const o of [B, C, D]) { opt = o; await freeze(1300); }
  opt = want; el.splash.style.visibility = ''; frame.style.visibility = '';
}
store.set((turn + 1) % TURN.length);
if (q.has('at')) await freeze(+q.get('at') || 0);
else if (q.get('auto') !== '0') play();
else { setup(); ctx.draw(ctx.ms); }
info.ready = true;
