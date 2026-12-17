// Rec Room menu look `attract`: Attract Mode, closer (concepts-3/attract.html, the dark wall, one tap).
// Six live windows, every game playing itself; the lit one walks round the six like an arcade's idle
// screen. A tap on a window picks that game. See docs/rec-room/CONTRACT-menu.md.

const CSS = `
.ml-attract {
  --amber: #ffb824; --amber-dim: #d9a03a;
  --hud: ui-monospace, Menlo, "Courier New", monospace;
  --cond: "Avenir Next Condensed", "Futura Condensed", "Futura", "Helvetica Neue", system-ui, sans-serif;
  --body: "Avenir Next", "Helvetica Neue", system-ui, sans-serif;
  display: flex; flex-direction: column; background: #000; color: #fff; font-family: var(--body);
  padding: env(safe-area-inset-top) env(safe-area-inset-right) 0 env(safe-area-inset-left);
  -webkit-tap-highlight-color: transparent; -webkit-text-size-adjust: 100%;
}
.ml-attract *, .ml-attract *::before, .ml-attract *::after { box-sizing: border-box; }
.ml-attract [hidden] { display: none !important; }
.ml-attract .ml-head { flex: none; padding: 6px 12px 6px; display: grid; gap: 3px; background: #000; }
.ml-attract .ml-row1 { display: flex; align-items: center; gap: 10px; min-height: 44px; }
.ml-attract .ml-back { appearance: none; background: none; border: 0; color: #fff; font: 600 14px var(--body);
  min-width: 44px; min-height: 44px; margin-left: -8px; padding: 0 8px; display: flex; align-items: center; gap: 4px; cursor: pointer; border-radius: 8px; }
.ml-attract .ml-back svg { width: 9px; height: 15px; }
.ml-attract .ml-back:focus-visible, .ml-attract .ml-hit:focus-visible { outline: 3px solid #fff; outline-offset: -3px; }
.ml-attract .ml-brand { display: flex; flex-direction: column; margin-left: auto; text-align: right; line-height: 1; }
.ml-attract .ml-brand b { font: 900 24px/0.9 var(--cond); letter-spacing: 0.08em; text-transform: uppercase;
  background: linear-gradient(180deg, #fff 30%, #ffd978 100%); -webkit-background-clip: text; background-clip: text; color: transparent;
  text-shadow: 0 0 18px rgba(255,184,36,.35); }
.ml-attract .ml-brand span { font: 500 9.5px/1 var(--hud); letter-spacing: 0.1em; color: var(--amber-dim); margin-top: 4px; text-transform: uppercase; }
.ml-attract .ml-row2 { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; padding-bottom: 2px; min-width: 0; }
.ml-attract .ml-label { font: 600 10px/1 var(--hud); letter-spacing: 0.16em; text-transform: uppercase; color: var(--amber); display: flex; align-items: center; gap: 6px; white-space: nowrap; }
.ml-attract .ml-label::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--amber); box-shadow: 0 0 8px var(--amber); animation: ml-attract-pulse 1.4s ease-in-out infinite; }
.ml-attract h1 { margin: 0; font: 800 17px/1 var(--cond); letter-spacing: 0.05em; text-transform: uppercase; color: #fff; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ml-attract .ml-status { font: 600 10.5px/1.2 var(--hud); letter-spacing: .08em; text-transform: uppercase; color: var(--amber); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-shadow: 0 0 6px rgba(255,184,36,.4); }

.ml-attract .ml-wall { flex: 1 1 auto; min-height: 0; display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: repeat(3, minmax(0, 1fr));
  gap: 3px; background: #000; padding: 0 3px 3px; }
.ml-attract .ml-win { --a: #888; position: relative; overflow: hidden; min-width: 0; min-height: 0; margin: 0; text-align: left; color: #fff;
  background: #05060a; border-radius: 6px; font: inherit; container-type: size; isolation: isolate;
  box-shadow: inset 0 0 0 1px rgba(255,255,255,.07), inset 0 1px 0 rgba(255,255,255,.16);
  transition: transform .12s ease, box-shadow .25s ease; -webkit-user-select: none; user-select: none; }
.ml-attract .ml-win:has(.ml-hit:focus-visible) { outline: 3px solid #fff; outline-offset: -3px; z-index: 3; }
.ml-attract .ml-hit { position: absolute; inset: 0; z-index: 6; width: 100%; height: 100%; appearance: none; background: none; border: 0; padding: 0; margin: 0; cursor: pointer;
  border-radius: inherit; -webkit-tap-highlight-color: transparent; touch-action: none; color: inherit; }
.ml-attract .ml-hit:focus-visible { outline: 3px solid #fff; outline-offset: -3px; }
.ml-attract .ml-glow { position: absolute; inset: 0; z-index: 0; opacity: .5; transition: opacity .35s ease;
  background:
    radial-gradient(ellipse 90% 62% at 50% 62%, color-mix(in srgb, var(--a) 70%, #fff 22%) 0%, color-mix(in srgb, var(--a) 55%, transparent) 40%, transparent 78%),
    linear-gradient(180deg, #05060a 0%, color-mix(in srgb, var(--a) 14%, #05060a) 100%); }
.ml-attract .ml-win.on .ml-glow { opacity: 1; }
.ml-attract .ml-win canvas { position: absolute; left: 0; top: 0; width: 100%; height: calc(100% - 50px); z-index: 1;
  -webkit-mask-image: linear-gradient(180deg, #000 82%, transparent); mask-image: linear-gradient(180deg, #000 82%, transparent); opacity: 0; transition: opacity .6s ease; display: block; }
.ml-attract .ml-win.live canvas { opacity: 1; }
.ml-attract .ml-nosig { position: absolute; z-index: 1; left: 0; right: 0; top: 0; height: calc(100% - 40px); display: flex; align-items: center; justify-content: center;
  font: 700 10px/1 var(--hud); letter-spacing: .24em; color: color-mix(in srgb, var(--a) 70%, #fff); opacity: .75; text-transform: uppercase; }
.ml-attract .ml-win.live .ml-nosig, .ml-attract.ml-nogl .ml-nosig, .ml-attract .ml-win.off .ml-nosig { display: none; }
.ml-attract .ml-dim { position: absolute; inset: 0; z-index: 2; background: #000; opacity: .16; transition: opacity .3s ease; pointer-events: none; }
.ml-attract .ml-win.on .ml-dim { opacity: 0; }
.ml-attract .ml-win.off .ml-dim { opacity: .62; }
.ml-attract .ml-win.off .ml-hit { cursor: not-allowed; }
.ml-attract .ml-glass { position: absolute; inset: 0; z-index: 3; pointer-events: none;
  background:
    radial-gradient(ellipse 120% 100% at 50% 45%, transparent 55%, rgba(0,0,0,.55) 100%),
    linear-gradient(180deg, rgba(0,0,0,.0) 52%, rgba(0,0,0,.62) 100%),
    linear-gradient(115deg, rgba(255,255,255,.07) 0%, rgba(255,255,255,0) 28%),
    repeating-linear-gradient(180deg, rgba(0,0,0,.09) 0 1px, transparent 1px 3px); }
.ml-attract .ml-win.on { box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--a) 55%, #fff), inset 0 0 0 3px rgba(0,0,0,.5), inset 0 0 30px color-mix(in srgb, var(--a) 70%, transparent); z-index: 2; }

.ml-attract .ml-tag { position: absolute; z-index: 4; top: 7px; left: 8px; display: flex; align-items: center; gap: 5px; max-width: 60%;
  font: 700 9.5px/1 var(--hud); letter-spacing: .12em; text-transform: uppercase; color: var(--amber-dim); }
.ml-attract .ml-tag span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ml-attract .ml-tag i { flex: none; width: 6px; height: 6px; border-radius: 50%; background: currentColor; opacity: .55; }
.ml-attract .ml-win.on .ml-tag { color: #fff; background: color-mix(in srgb, var(--a) 70%, #000); padding: 3px 6px 3px 5px; margin: -3px 0 0 -3px; border-radius: 3px; }
.ml-attract .ml-win.on .ml-tag i { background: #fff; opacity: 1; animation: ml-attract-pulse 1.1s ease-in-out infinite; box-shadow: 0 0 6px #fff; }
.ml-attract .ml-win.off .ml-tag { color: rgba(217,160,58,.7); max-width: 88%; align-items: flex-start; }
.ml-attract .ml-win.off .ml-tag i { margin-top: 1px; }
.ml-attract .ml-win.off .ml-tag span { white-space: normal; line-height: 1.25; }
.ml-attract .ml-read { position: absolute; z-index: 4; top: 7px; right: 8px; font: 600 9.5px/1 var(--hud); letter-spacing: .08em; color: var(--amber);
  font-variant-numeric: tabular-nums; text-shadow: 0 0 6px rgba(255,184,36,.5);
  background: rgba(6,6,10,.62); padding: 3px 5px; margin: -3px -5px 0 0; border-radius: 3px; }
.ml-attract .ml-win:not(.on) .ml-read { color: var(--amber-dim); text-shadow: none; }
.ml-attract .ml-win.off .ml-read { display: none; }
.ml-attract .ml-foot { position: absolute; z-index: 7; left: 9px; right: 8px; bottom: 7px; display: flex; flex-direction: column; gap: 5px; pointer-events: none; }
.ml-attract .ml-copy { position: static; }
.ml-attract .ml-copy b { display: block; font: 900 clamp(20px, 13.4cqw, 54px)/.95 var(--cond); letter-spacing: .015em; text-transform: uppercase; color: #fff; white-space: nowrap; text-shadow: 0 2px 10px rgba(0,0,0,.8); }
.ml-attract .ml-copy small { display: block; margin-top: 3px; font: 500 clamp(10.5px, 5.6cqw, 17px)/1.15 var(--body); color: rgba(255,255,255,.86); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-shadow: 0 1px 6px rgba(0,0,0,.9); }
.ml-attract .ml-win:not(.on) .ml-copy small { color: rgba(255,255,255,.78); }
.ml-attract .ml-win.off .ml-copy b, .ml-attract .ml-win.off .ml-copy small { opacity: .6; }

.ml-attract .ml-flash, .ml-attract .ml-sweep { position: absolute; inset: 0; z-index: 3; pointer-events: none; opacity: 0; }
.ml-attract .ml-flash { background: #fff; mix-blend-mode: screen; }
.ml-attract .ml-sweep { background: linear-gradient(100deg, transparent 35%, rgba(255,255,255,.55) 50%, transparent 65%); transform: translateX(-100%); }
.ml-attract .ml-win.snap .ml-flash { animation: ml-attract-flash .38s ease-out; }
.ml-attract .ml-win.snap .ml-sweep { animation: ml-attract-sweep .6s ease-out; }
.ml-attract .ml-win.press { transform: scale(.975); box-shadow: inset 0 0 0 2px #fff, inset 0 0 40px color-mix(in srgb, var(--a) 80%, transparent); }
.ml-attract .ml-win.press .ml-glow { opacity: 1; }
.ml-attract .ml-win.press .ml-dim { opacity: 0; }
@keyframes ml-attract-flash { 0% { opacity: .85; } 100% { opacity: 0; } }
@keyframes ml-attract-sweep { 0% { opacity: 1; transform: translateX(-100%); } 100% { opacity: 0; transform: translateX(100%); } }
@keyframes ml-attract-pulse { 0%,100% { opacity: 1; } 50% { opacity: .25; } }

@container (min-width: 520px) {
  .ml-attract .ml-win canvas { left: 34%; width: 66%; height: 100%; -webkit-mask-image: none; mask-image: none; }
  .ml-attract .ml-foot { right: auto; width: 31%; top: 34px; bottom: 10px; justify-content: flex-end; }
  .ml-attract .ml-copy b { font-size: clamp(20px, 7cqw, 40px); white-space: normal; }
  .ml-attract .ml-copy small { white-space: normal; }
  .ml-attract .ml-nosig { left: 34%; height: 100%; }
}
.ml-attract.ml-nogl .ml-win canvas { display: none; }
.ml-attract.ml-nogl .ml-win .ml-glow { opacity: .7; }
.ml-attract.ml-nogl .ml-win.on .ml-glow { opacity: 1; }
.ml-attract.ml-nogl .ml-foot { bottom: auto; top: 50%; transform: translateY(-50%); }
.ml-attract.ml-nogl .ml-win .ml-dim { opacity: .25; }
.ml-attract.ml-nogl .ml-win.on .ml-dim { opacity: 0; }

.ml-attract .ml-footer { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 4px 12px 5px; min-height: 28px; font: 500 9.5px/1.2 var(--hud); letter-spacing: .06em; color: #c6bfae; background: #000; }
.ml-attract .ml-tix { display: flex; align-items: baseline; gap: 6px; text-transform: uppercase; white-space: nowrap; color: #e8e0cc; margin-left: auto; }
.ml-attract .ml-tix b { font: 800 16px/1 var(--cond); color: var(--amber); letter-spacing: .06em; text-shadow: 0 0 8px rgba(255,184,36,.45); }
.ml-attract .ml-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

@media (min-width: 640px) {
  .ml-attract .ml-head { padding: 12px 22px 10px; gap: 6px; }
  .ml-attract .ml-row1 { min-height: 48px; }
  .ml-attract .ml-back { font-size: 17px; }
  .ml-attract .ml-brand b { font-size: 40px; }
  .ml-attract .ml-brand span { font-size: 12px; margin-top: 6px; }
  .ml-attract .ml-label { font-size: 13px; }
  .ml-attract h1 { font-size: 28px; }
  .ml-attract .ml-status { font-size: 13px; }
  .ml-attract .ml-wall { gap: 5px; padding: 0 5px 5px; }
  .ml-attract .ml-win { border-radius: 8px; }
  .ml-attract .ml-win canvas { height: calc(100% - 80px); }
  .ml-attract .ml-tag, .ml-attract .ml-read { font-size: 12px; top: 12px; }
  .ml-attract .ml-tag { left: 14px; } .ml-attract .ml-read { right: 14px; }
  .ml-attract .ml-foot { left: 16px; right: 14px; bottom: 12px; }
  .ml-attract .ml-footer { font-size: 12px; padding: 6px 22px 8px; }
  .ml-attract .ml-tix b { font-size: 24px; }
}
@media (min-width: 640px) and (max-height: 820px) {
  .ml-attract .ml-head { padding: 6px 22px 4px; gap: 3px; }
  .ml-attract .ml-row1 { min-height: 44px; }
  .ml-attract .ml-brand b { font-size: 30px; }
  .ml-attract .ml-brand span { margin-top: 3px; }
  .ml-attract h1 { font-size: 22px; }
}
@media (prefers-reduced-motion: reduce) {
  .ml-attract .ml-label::before, .ml-attract .ml-win.on .ml-tag i { animation: none; }
  .ml-attract .ml-win.snap .ml-flash, .ml-attract .ml-win.snap .ml-sweep { animation: none; }
  .ml-attract .ml-win, .ml-attract .ml-glow, .ml-attract .ml-dim { transition: none; }
}
`;

// One light per window, so the six do not look alike (linear colours).
const LIGHTS = {
  shuffleboard: { key: { dir: [-0.35, 0.8, 0.5], color: [3.0, 1.8, 0.8] }, rim: { dir: [0.8, 0.3, -0.6], color: [1.8, 0.9, 0.35] }, sky: [0.1, 0.07, 0.04], ground: [0.08, 0.05, 0.03], env: 'warm', envGain: 0.85, shadow: 0.55 },
  darts: { key: { dir: [-0.3, 0.8, 0.6], color: [1.5, 2.2, 1.5] }, rim: { dir: [0.85, 0.25, -0.5], color: [0.25, 1.9, 0.9] }, sky: [0.03, 0.09, 0.06], ground: [0.02, 0.07, 0.05], env: 'arcade', envGain: 0.6, shadow: 0.55 },
  bowling: { key: { dir: [-0.4, 0.75, 0.55], color: [1.0, 1.7, 2.6] }, rim: { dir: [0.8, 0.3, -0.6], color: [0.3, 1.1, 2.4] }, sky: [0.04, 0.09, 0.2], ground: [0.03, 0.06, 0.12], env: 'studio', envGain: 0.65, shadow: 0.55 },
  cornhole: { key: { dir: [-0.85, 0.28, 0.45], color: [3.0, 1.55, 0.75] }, rim: { dir: [0.5, 0.55, -0.65], color: [0.35, 0.65, 1.4] }, sky: [0.14, 0.2, 0.38], ground: [0.12, 0.08, 0.09], env: 'dusk', envGain: 0.9, shadow: 0.5 },
  alley: { key: { dir: [-0.4, 0.7, 0.6], color: [0.7, 0.6, 0.95] }, rim: { dir: [0.85, 0.25, -0.5], color: [2.4, 0.4, 1.9] }, sky: [0.05, 0.07, 0.17], ground: [0.12, 0.02, 0.1], env: 'arcade', envGain: 1, shadow: 0.55 },
  hoops: { key: { dir: [-0.4, 0.75, 0.55], color: [2.6, 1.3, 0.8] }, rim: { dir: [0.85, 0.25, -0.5], color: [2.4, 0.3, 0.5] }, sky: [0.1, 0.04, 0.08], ground: [0.1, 0.02, 0.04], env: 'arcade', envGain: 0.8, shadow: 0.55 },
};
// Framing per game and per window shape: p = tall phone window, s = near-square iPad window, w = wide (iPad landscape).
const FRAME = {
  shuffleboard: { p: { zoom: 1.05, yaw: -0.75, pitch: 0.25 }, s: { zoom: 1.0, yaw: -0.1, pitch: 0.2 }, w: { zoom: 1.6, yaw: -0.5, pitch: 0.2 } },
  darts: { p: { zoom: 0.85 }, s: { zoom: 0.85 }, w: { zoom: 1.25 } },
  bowling: { p: { zoom: 1.0 }, s: { zoom: 1.05 }, w: { zoom: 1.3 } },
  cornhole: { p: { zoom: 1.3, yaw: -0.4, pitch: 0.2 }, s: { zoom: 1.35, yaw: -0.1, pitch: 0.1 }, w: { zoom: 1.6, yaw: 0.2, pitch: 0.2 } },
  alley: { p: { zoom: 0.85 }, s: { zoom: 0.85 }, w: { zoom: 1.3 } },
  hoops: { p: { zoom: 1.05, yaw: -0.25, pitch: 0.03 }, s: { zoom: 1.3, yaw: -0.1, pitch: 0.08 }, w: { zoom: 1.5, yaw: -0.2 } },
};
const READ = {
  shuffleboard: ['SCORE', 3, 24], darts: ['SCORE', 60, 501], alley: ['SCORE', 40, 400],
  bowling: ['PINS', 10, 300], cornhole: ['PTS', 3, 21], hoops: ['SCORE', 2, 60],
};
const STANDBY = 0.4;
const CYCLE_MS = 4500;
const MOVE_MAX = 8;
const pad = (n, w) => String(n).padStart(w, '0');

export function mount(root, ctx) {
  const doc = root.ownerDocument;
  const reduce = !!(ctx.reduced && ctx.reduced());
  const minis = ctx.minis || null;

  const style = doc.createElement('style');
  style.textContent = CSS;
  root.appendChild(style);

  const el = doc.createElement('div');
  // The root itself carries the .ml-attract class (set by the host); the layout lives on it.
  root.classList.add('ml-attract');
  if (!minis) root.classList.add('ml-nogl');
  el.style.cssText = 'display:contents';
  el.innerHTML = `
    <header class="ml-head">
      <div class="ml-row1">
        <button class="ml-back" type="button"><svg viewBox="0 0 9 15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.5 1.5 1.5 7.5l6 6"/></svg><span class="ml-backl">Back</span></button>
        <div class="ml-brand"><b>Rec Room</b><span>A games room for two iPads</span></div>
      </div>
      <div class="ml-row2"><div class="ml-label">Tonight's game</div><h1 class="ml-title"></h1></div>
      <div class="ml-status" hidden></div>
    </header>
    <main class="ml-wall" aria-label="Choose tonight's game"></main>
    <footer class="ml-footer"><span class="ml-hint">Tap a screen to choose</span><div class="ml-tix" hidden><span>Tickets</span><b></b></div></footer>
    <div class="ml-sr" aria-live="polite"></div>`;
  root.appendChild(el);

  const $ = (s) => el.querySelector(s);
  const wall = $('.ml-wall');
  const backBtn = $('.ml-back');
  const backLabel = $('.ml-backl');
  const titleEl = $('.ml-title');
  const statusEl = $('.ml-status');
  const tixBox = $('.ml-tix');
  const tixNum = $('.ml-tix b');
  const liveEl = $('.ml-sr');

  const wins = new Map();
  let order = [];
  let state = null;
  let lit = null;
  let shape = 'p';
  let paused = false;
  let disposed = false;
  let cycleTimer = 0;
  let readTimer = 0;
  let last = performance.now();
  let viewsMade = false;

  const say = (t) => { liveEl.textContent = ''; setTimeout(() => { if (!disposed) liveEl.textContent = t; }, 30); };
  const avail = (id) => { const w = wins.get(id); return !!w && w.ok; };
  const firstAvail = () => order.find(avail) || null;

  backBtn.addEventListener('click', () => ctx.back());

  function measure() {
    const cw = (wall.clientWidth - 6) / 2;
    const ch = (wall.clientHeight - 3 - 6) / 3;
    if (!(cw > 0) || !(ch > 0)) return shape;
    const a = cw / ch;
    return a < 0.95 ? 'p' : a < 1.7 ? 's' : 'w';
  }
  const frameFor = (id) => (FRAME[id] && (FRAME[id][shape] || FRAME[id].p)) || {};

  function buildWindow(g, i) {
    const b = doc.createElement('div');
    b.className = 'ml-win';
    b.dataset.id = g.id;
    b.innerHTML = `<div class="ml-glow"></div><span class="ml-nosig" aria-hidden="true">No signal</span><canvas aria-hidden="true"></canvas><div class="ml-dim"></div><div class="ml-glass"></div>
      <div class="ml-flash"></div><div class="ml-sweep"></div>
      <span class="ml-tag"><i></i><span class="ml-tg"></span></span><span class="ml-read" aria-hidden="true"></span>
      <button class="ml-hit" type="button"></button>
      <div class="ml-foot"><span class="ml-copy"><b></b><small></small></span></div>`;
    const w = {
      id: g.id, i, b, ok: true, view: null, clock: i * 0.9, speed: STANDBY, loop: 4, shown: '',
      hit: b.querySelector('.ml-hit'), tg: b.querySelector('.ml-tg'), read: b.querySelector('.ml-read'),
      name: b.querySelector('.ml-copy b'), line: b.querySelector('.ml-copy small'), canvas: b.querySelector('canvas'),
      down: null,
    };
    wall.appendChild(b);
    wins.set(g.id, w);

    const clear = () => { w.down = null; b.classList.remove('press'); };
    w.hit.addEventListener('pointerdown', (e) => {
      if (!w.ok || paused) return;
      w.down = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: false };
      b.classList.add('press');
    });
    w.hit.addEventListener('pointermove', (e) => {
      const d = w.down;
      if (!d || d.id !== e.pointerId) return;
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > MOVE_MAX) { d.moved = true; b.classList.remove('press'); }
    });
    w.hit.addEventListener('pointerup', (e) => {
      const d = w.down;
      clear();
      if (!d || d.id !== e.pointerId || d.moved || !w.ok || paused) return;
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > MOVE_MAX) return;
      const r = b.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
      choose(w);
    });
    w.hit.addEventListener('pointercancel', clear);
    w.hit.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') clear(); });
    w.hit.addEventListener('lostpointercapture', () => { /* a touch ends with pointerup first */ });
    // keyboard (Enter / Space fire a click with no pointer: detail 0)
    w.hit.addEventListener('click', (e) => { if (e.detail === 0 && w.ok && !paused) choose(w); });
    return w;
  }

  function choose(w) {
    w.b.classList.remove('snap'); void w.b.offsetWidth; w.b.classList.add('snap');
    say(`${w.name.textContent}.`);
    ctx.pick(w.id);
  }

  function paint() {
    for (const w of wins.values()) {
      const on = w.id === lit && w.ok;
      w.b.classList.toggle('on', on);
      w.b.classList.toggle('off', !w.ok);
      w.tg.textContent = !w.ok ? (w.stamp || 'Not available') : on ? 'Tonight' : 'Standby';
      w.speed = on ? 1 : STANDBY;
      if (w.view && w.ok) w.view.set({ speed: w.speed });
    }
  }

  function applyAvailability(w) {
    w.hit.disabled = !w.ok;
    w.hit.setAttribute('aria-disabled', w.ok ? 'false' : 'true');
    w.hit.setAttribute('aria-label', w.ok ? `${w.name.textContent}. ${w.line.textContent}` : `${w.name.textContent}. ${w.stamp || 'Not available'}`);
    if (!w.ok) { w.down = null; w.b.classList.remove('press'); }
    if (w.view) {
      if (w.ok) w.view.set({ mode: 'play', playing: true, frame: 'play', speed: w.speed, snap: true, ...frameFor(w.id) });
      else w.view.set({ mode: 'still', frame: 'play', snap: true, speed: 0 });
    }
  }

  function makeViews() {
    if (viewsMade || !minis) return;
    viewsMade = true;
    const go = () => {
      if (disposed) return;
      shape = measure();
      for (const w of wins.values()) {
        if (w.view || !minis.ready(w.id)) continue;
        const m = minis.model(w.id);
        w.loop = (m && m.loop) || 4;
        w.view = minis.view(w.canvas, {
          game: w.id, mode: w.ok ? 'play' : 'still', light: LIGHTS[w.id] || 'studio', floor: 'shadow',
          phase: w.i * 0.9 + 0.3, speed: w.ok ? w.speed : 0, playing: w.ok,
          sway: 0.2, exposure: 1.3, ...frameFor(w.id),
        });
        if (!w.ok) w.view.set({ mode: 'still', frame: 'play', snap: true });
        if (paused) w.view.pause();
        requestAnimationFrame(() => { if (!disposed) w.b.classList.add('live'); });
      }
    };
    if (Array.from(wins.keys()).every((id) => minis.ready(id))) go();
    else minis.load().then(go).catch((e) => console.error(e));
  }

  function tick() {
    const now = performance.now();
    const dt = reduce ? 0 : Math.min(0.1, (now - last) / 1000);
    last = now;
    for (const w of wins.values()) {
      const r = READ[w.id] || ['SCORE', 1, 10];
      const [label, step, wrap] = r;
      w.clock += dt * w.speed;
      const n = Math.floor(w.clock / w.loop);
      const frac = (w.clock % w.loop) / w.loop;
      let txt;
      if (reduce) txt = `${label} ${pad(step, 3)}`;
      else if (w.id === 'darts' || w.id === 'alley') txt = `${label} ${pad(((n % Math.floor(wrap / step)) * step + (frac > 0.6 ? step : 0)), 3)}`;
      else txt = `${label} ${pad((((n % Math.floor(wrap / step)) + (frac > 0.55 ? 1 : 0)) * step) % wrap, 3)}`;
      if (txt !== w.shown) { w.read.textContent = txt; w.shown = txt; }
    }
  }

  function startTimers() {
    stopTimers();
    last = performance.now();
    tick();
    if (reduce) return;
    readTimer = setInterval(tick, 120);
    cycleTimer = setInterval(() => {
      if (paused) return;
      const ids = order.filter(avail);
      if (!ids.length) return;
      const at = ids.indexOf(lit);
      lit = ids[(at + 1) % ids.length];
      paint();
    }, CYCLE_MS);
  }
  function stopTimers() { clearInterval(cycleTimer); clearInterval(readTimer); cycleTimer = readTimer = 0; }

  function update(s) {
    if (disposed || !s) return;
    const first = !state;
    state = s;
    titleEl.textContent = s.title || '';
    backLabel.textContent = s.backLabel || 'Back';
    backBtn.setAttribute('aria-label', s.backLabel || 'Back');
    const line = [s.status, s.message].filter(Boolean).join(' · ');
    statusEl.textContent = line;
    statusEl.hidden = !line;
    if (s.tickets == null) tixBox.hidden = true;
    else { tixBox.hidden = false; tixNum.textContent = String(s.tickets); }

    const games = s.games || [];
    order = games.map((g) => g.id);
    games.forEach((g, i) => {
      const w = wins.get(g.id) || buildWindow(g, i);
      w.b.style.setProperty('--a', g.accent || '#888');
      w.name.textContent = g.name;
      w.line.textContent = g.line;
      w.stamp = g.stamp || '';
      const was = w.ok;
      w.ok = g.ok !== false;
      if (first || was !== w.ok) applyAvailability(w);
      else w.hit.setAttribute('aria-label', w.ok ? `${g.name}. ${g.line}` : `${g.name}. ${w.stamp || 'Not available'}`);
    });
    // window order follows the list
    games.forEach((g) => wall.appendChild(wins.get(g.id).b));
    if (reduce) lit = avail(s.selected) ? s.selected : firstAvail();
    else if (!lit || !avail(lit)) lit = avail(s.selected) ? s.selected : firstAvail();
    paint();
    makeViews();
    shape = measure();
    if (first) startTimers();
  }

  function applyFrames() {
    const s2 = measure();
    if (s2 === shape) return;
    shape = s2;
    for (const w of wins.values()) if (w.view && w.ok) w.view.set({ ...frameFor(w.id), snap: true });
  }
  const ro = new ResizeObserver(applyFrames);
  ro.observe(root);
  ro.observe(wall);

  return {
    update,
    pause() {
      if (disposed || paused) return;
      paused = true;
      stopTimers();
      for (const w of wins.values()) { w.down = null; w.b.classList.remove('press'); if (w.view) w.view.pause(); }
    },
    resume() {
      if (disposed || !paused) return;
      paused = false;
      for (const w of wins.values()) if (w.view) w.view.resume();
      if (state) startTimers();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      stopTimers();
      ro.disconnect();
      for (const w of wins.values()) { if (w.view) { try { w.view.dispose(); } catch (e) { console.error(e); } } }
      wins.clear();
    },
    get lit() { return lit; },
    get views() { return Array.from(wins.values()).filter((w) => w.view).length; },
    get shape() { return shape; },
  };
}
