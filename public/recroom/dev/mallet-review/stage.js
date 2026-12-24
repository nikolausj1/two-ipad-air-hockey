// The live stage of the mallet review board (index.html beside this file): one table's mallets, both
// colours, each at its real size and in a close-up, drawn by the game's own code. Adapted from the
// mallet lab (dev/ah-mallets.js). The real view draws the table once with no mallets, and the scene's
// own mallet hook then draws each mallet over a piece of it.
//
// Address: scene=arcade|retro, styles=1,2,3,4,0 (0 is today's sprites), move=1 (they glide),
//   td=2|3 (the table's pixels per point; 2 keeps a phone's memory low).
// The board talks to it with messages: { t: 'stage-set', styles, move } in;
//   { t: 'stage-ready' | 'stage-size' | 'stage-fail' } out.
// Console and tests: __stage.ready, __stage.set({ styles, move }), __stage.picture(n) (a JPEG data URL).

import { createSim } from './proto/recroom/games/airhockey/core/sim.js';
import { createView } from './proto/recroom/games/airhockey/core/view.js';
import { skinFor, LOOK_IDS, MALLET_STYLES, setMalletStyle } from './proto/recroom/games/airhockey/scenes/index.js';
import { malletDetail, malletStats } from './proto/recroom/games/airhockey/scenes/mallet3d.js';

const qs = new URLSearchParams(location.search);
const scene = qs.get('scene') === 'retro' ? 'retro' : 'arcade';
const listOf = (v) => String(v || '').split(',').filter((s) => s !== '').map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < MALLET_STYLES.length);
let styles = listOf(qs.get('styles'));
if (!styles.length) styles = [1, 2, 3, 4, 0];
let move = qs.get('move') === '1';
const ZOOM = 3;
const AT = [[0.3, 0.8], [0.66, 0.24]];   // where each stands when still: one on each half
const $ = (id) => document.getElementById(id);
const tell = (m) => { try { parent.postMessage(m, '*'); } catch { /* no board: the stage on its own */ } };

// The table, as an iPad held upright shows it (820 x 1180). The view lays itself out for the window,
// so the window is given that shape here; the real numbers are kept for this page's own layout.
const realDpr = window.devicePixelRatio || 1;
const width = () => document.documentElement.clientWidth || 320;
const TW = 820, TH = 1180, TD = Number(qs.get('td')) === 2 ? 2 : 3;
const fake = (o, k, v) => { try { Object.defineProperty(o, k, { value: v, configurable: true }); } catch { /* a browser that will not have it: the table is then laid out for the window */ } };
fake(window, 'innerWidth', TW); fake(window, 'innerHeight', TH); fake(window, 'devicePixelRatio', TD);
const H = Math.round(TH / 2), W = Math.round(Math.min(TW, TH * 0.6));
const cfg = { W, H, G: 0, puckR: Math.round(W * 0.035), malletR: Math.round(W * 0.055), goalW: Math.round(W * 0.36), target: 7, mode: 'classic', comeback: true, players: 'bot', botLevel: 'medium' };
const snap = createSim(cfg, {}).snapshot();
snap.ph = 'play'; snap.rd = [1, 1]; snap.sc = [3, 2]; snap.ev = null;
snap.p = [W / 2, H, 0, 0];
snap.m = [0, -9999, 0, -9999];   // off the table: the view skips them
const skin = skinFor(LOOK_IDS.indexOf(scene));
let api = null;
const wrap = skin.resize;
skin.resize = function (a) { api = a; return wrap.call(this, a); };
const rink = document.createElement('canvas');
// The view listens for the window changing size, and would lay the table out again and wipe its
// picture. The table here never changes size (the window was given its shape above), so the view is
// not told: this listener is added first and stops the event. The page's own layout follows the
// frame's width (relayout, below).
let seenW = width();
addEventListener('resize', (e) => { e.stopImmediatePropagation(); relayout(); }, true);
const view = createView(rink, 'solo', cfg, skin);

const D = Math.min(3, Math.max(2, realDpr)), SMALL = 118, GAP = 6;
let cells = [];

// One cell per style: a strip with both mallets at real size, then a close-up of each. A wide cell
// puts the two close-ups side by side.
function layout() {
  const grid = $('grid');
  grid.textContent = '';
  grid.classList.toggle('one', styles.length === 1);
  cells = styles.map((n) => {
    const f = document.createElement('figure'), cap = document.createElement('figcaption'), cv = document.createElement('canvas');
    if (n) { const b = document.createElement('b'); b.textContent = String(n); cap.append(b); }
    cap.append(document.createTextNode(n ? MALLET_STYLES[n] : "Today's"));
    f.append(cap, cv);
    grid.append(f);
    return { n, f, cv, c: cv.getContext('2d') };
  });
  for (const q of cells) {
    const cw = Math.max(200, Math.round(q.f.clientWidth));
    const row = cw >= 500;
    const pw = row ? Math.floor((cw - GAP) / 2) : cw, ph = Math.min(pw, 300);
    q.cw = cw; q.row = row; q.pw = pw; q.ph = ph;
    q.h = SMALL + GAP + (row ? ph : 2 * ph + GAP);
    q.cv.width = cw * D; q.cv.height = q.h * D;
    q.cv.style.aspectRatio = `${cw} / ${q.h}`;
  }
  tell({ t: 'stage-size', h: Math.ceil(document.body.getBoundingClientRect().height) });
}

const spot = (i, now) => {
  const [fx, fy] = AT[i];
  let x = fx * W, y = fy * 2 * H;
  if (move) {   // round its own half, slowly
    const t = now / 5200 + i * 2.4, m = cfg.malletR * 1.05;
    x = W / 2 + (W / 2 - m) * Math.sin(t);
    y = (i ? 0.5 * H : 1.5 * H) + (H / 2 - m) * Math.sin(t * 0.77 + 0.6);
  }
  return [api.sxw(x), api.syw(y)];
};
// One window onto the table: w x h CSS px at (x, y) of the cell, centred on (sx, sy), z times life size.
function pane(c, side, x, y, w, h, sx, sy, z) {
  c.save();
  c.setTransform(D, 0, 0, D, 0, 0);
  c.beginPath(); c.rect(x, y, w, h); c.clip();
  c.translate(x + w / 2, y + h / 2); c.scale(z, z); c.translate(-sx, -sy);
  c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
  const hw = w / 2 / z + 1, hh = h / 2 / z + 1, x0 = Math.max(0, sx - hw), y0 = Math.max(0, sy - hh), x1 = Math.min(TW, sx + hw), y1 = Math.min(TH, sy + hh);
  c.fillStyle = '#08080b'; c.fillRect(sx - hw, sy - hh, 2 * hw, 2 * hh);
  c.drawImage(rink, x0 * TD, y0 * TD, (x1 - x0) * TD, (y1 - y0) * TD, x0, y0, x1 - x0, y1 - y0);
  malletHook(c, side, sx, sy, cfg.malletR * api.scale);
  c.restore();
}
// The scene's hook with another canvas under it.
function malletHook(c, side, sx, sy, R) { skin.mallet(Object.create(api, { ctx: { value: c } }), side, sx, sy, R, 1, 0, 0, 0); }

function draw(now) {
  if (!api || !cells.length) return;
  const a = spot(0, now), b = spot(1, now), R = cfg.malletR * api.scale;
  for (const q of cells) {
    const half = q.cw / 2;
    // the close-up is as near as the pane allows, three times life size at most
    const z = Math.max(1.2, Math.min(ZOOM, (Math.min(q.pw, q.ph) * 0.86) / (2 * R)));
    q.c.setTransform(1, 0, 0, 1, 0, 0);
    q.c.clearRect(0, 0, q.cv.width, q.cv.height);
    setMalletStyle(q.n);
    malletDetail(2 * R * 2);   // the game's own pixels on a 2x screen
    pane(q.c, 'host', 0, 0, half - 1, SMALL, a[0], a[1], 1);
    pane(q.c, 'guest', half + 1, 0, half - 1, SMALL, b[0], b[1], 1);
    malletDetail(R * z * D * 2);
    const y = SMALL + GAP;
    pane(q.c, 'host', 0, y, q.pw, q.ph, a[0], a[1], z);
    if (q.row) pane(q.c, 'guest', q.pw + GAP, y, q.pw, q.ph, b[0], b[1], z);
    else pane(q.c, 'guest', 0, y + q.ph + GAP, q.pw, q.ph, b[0], b[1], z);
  }
}

// Still: drawn a few times, since a style's shaders can finish a moment later. Gliding: every frame.
let run = 0;
function show() {
  const mine = ++run;
  layout();
  if (move) {
    (function loop() { if (mine !== run) return; draw(performance.now()); requestAnimationFrame(loop); })();
    return;
  }
  for (const ms of [0, 150, 400, 800, 1400, 2200, 3200]) setTimeout(() => { if (mine === run) draw(0); }, ms);
}

function set(o) {
  if (o && o.styles != null) { const s = Array.isArray(o.styles) ? o.styles.filter((n) => Number.isInteger(n) && n >= 0 && n < MALLET_STYLES.length) : listOf(o.styles); if (s.length) styles = s; }
  if (o && o.move != null) move = !!o.move;
  if (stage.ready) show();
}

const stage = (window.__stage = {
  ready: false, set, scene,
  /** The cell of style n as a JPEG data URL (for the board's still pictures). */
  picture(n) { const q = cells.find((x) => x.n === n); return q ? q.cv.toDataURL('image/jpeg', 0.9) : ''; },
});
addEventListener('message', (e) => { const m = e.data; if (m && m.t === 'stage-set') set(m); });
function relayout() {
  if (!window.__stage || !window.__stage.ready || width() === seenW) return;
  seenW = width();
  show();
}

// Wait for the table to be finished (Arcade says so; Retro is given time), then start the shaders,
// then show. A browser with no WebGL2 would draw today's mallets for every style, so that is told.
const t0 = performance.now();
let settled = 0;
(function wait() {
  const now = performance.now();
  view.render(snap, 0, now, null, null);
  const info = scene === 'arcade' ? skin.info : null, lit = info ? info.cur === info.done : now - t0 > 2600;
  setMalletStyle(1);
  if (lit) malletHook(document.createElement('canvas').getContext('2d'), 'host', 100, 100, 30);   // starts the shaders
  if (lit && !settled) settled = now;
  if (settled && now - settled > 1400) {
    setMalletStyle(0);
    view.render(snap, 0, now, null, null);
    $('loading').remove();
    stage.ready = true;
    show();
    setTimeout(() => {
      const s = malletStats();
      if (!s || !s.draws) tell({ t: 'stage-fail', why: 'no-3d' });
      else tell({ t: 'stage-ready', scene });
      tell({ t: 'stage-size', h: Math.ceil(document.body.getBoundingClientRect().height) });
    }, 2600);
    return;
  }
  setTimeout(wait, 30);
})();
