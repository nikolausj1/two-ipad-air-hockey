// The mallet lab: the 3D mallet styles side by side on the real table, both colours, each at its real
// size and in a close-up three times that. The real view draws the table once (no mallets), and the
// scene's own mallet hook then draws each mallet over a piece of it.
//
// URL options (all optional):
//   scene=arcade|retro     the table. Default arcade.
//   styles=1,2,3,4         which styles, in which order; 0 is today's sprites. Default 1,2,3,4.
//   move=1                 the mallets glide slowly, so the highlights and the lean can be judged
//   at=play|middle|corner|rail   where they stand. Default play (each on its own half).
//   shot=1                 no notes, for a picture.   zoom=<n>  the close-up's magnification (3)
// The real-size pictures are drawn exactly as the game draws them on a 2x screen. The close-ups give
// the mallet more pixels than the game would, so they show the model, not the game's sharpness.
// Console: __lab.time() measures the GPU time again; __lab.ready is true once the table is finished.

import { createSim } from '../games/airhockey/core/sim.js';
import { createView } from '../games/airhockey/core/view.js';
import { skinFor, LOOK_IDS, MALLET_STYLES, setMalletStyle } from '../games/airhockey/scenes/index.js';
import { malletDetail, malletStats } from '../games/airhockey/scenes/mallet3d.js';

const qs = new URLSearchParams(location.search);
const scene = qs.get('scene') === 'retro' ? 'retro' : 'arcade';
const styles = (qs.get('styles') || '1,2,3,4').split(',').map(Number).filter((n) => n >= 0 && n < MALLET_STYLES.length);
const move = qs.get('move') === '1', shot = qs.get('shot') === '1', ZOOM = Number(qs.get('zoom')) || 3;
const AT = {
  play: [[0.3, 0.8], [0.66, 0.24]], middle: [[0.5, 0.57], [0.5, 0.43]],
  corner: [[0.1, 0.945], [0.9, 0.055]], rail: [[0.056, 0.7], [0.944, 0.3]],
}[qs.get('at')] || [[0.3, 0.8], [0.66, 0.24]];
const $ = (id) => document.getElementById(id);
const OTHER = scene === 'arcade' ? 'retro' : 'arcade';
$('title').textContent = `Mallets on the ${scene === 'arcade' ? 'Arcade' : 'Retro'} table`;
$('sub').innerHTML = `Top: real size. Below: ${ZOOM} times closer. ` + (shot ? '' : `<a href="?scene=${OTHER}${move ? '&move=1' : ''}">${OTHER === 'arcade' ? 'Arcade' : 'Retro'} table</a> &nbsp; <a href="?scene=${scene}${move ? '' : '&move=1'}">${move ? 'Hold still' : 'Make them move'}</a>`);

// The table, as an iPad held upright shows it (820 x 1180), painted at 3x, the most the view takes.
const TW = 820, TH = 1180, TD = 3, realDpr = window.devicePixelRatio || 1;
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
const view = createView(rink, 'solo', cfg, skin);
// (these stay: the view lays itself out again whenever they change)

const D = Math.max(2, realDpr), CELL = 290, SMALL = 118;
const cells = styles.map((n) => {
  const f = document.createElement('figure'), cap = document.createElement('figcaption'), cv = document.createElement('canvas');
  cap.innerHTML = `<b>${n}</b>${MALLET_STYLES[n]}`;
  cv.width = CELL * D; cv.height = (SMALL + 2 * CELL + 12) * D;
  f.append(cap, cv);
  return { n, f, c: cv.getContext('2d') };
});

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
  const a = spot(0, now), b = spot(1, now), half = CELL / 2;
  for (const q of cells) {
    setMalletStyle(q.n);
    malletDetail(2 * cfg.malletR * api.scale * 2);   // the game's own pixels on a 2x screen
    pane(q.c, 'host', 0, 0, half - 1, SMALL, a[0], a[1], 1);
    pane(q.c, 'guest', half + 1, 0, half - 1, SMALL, b[0], b[1], 1);
    malletDetail(cfg.malletR * api.scale * ZOOM * D * 2);
    pane(q.c, 'host', 0, SMALL + 6, CELL, CELL, a[0], a[1], ZOOM);
    pane(q.c, 'guest', 0, SMALL + CELL + 12, CELL, CELL, b[0], b[1], ZOOM);
  }
}

// GPU time of one mallet at the game's size, by style, where the browser lets a page measure it.
async function time() {
  const s = malletStats(); if (!s) return '';
  const gl = s.gl, ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'), out = [];
  const c = document.createElement('canvas').getContext('2d'); c.canvas.width = c.canvas.height = 500;
  const R = cfg.malletR * api.scale, N = 40;
  for (const n of styles) if (n) {
    setMalletStyle(n); malletDetail(4 * R);
    const before = malletStats().px;
    malletHook(c, 'host', api.sxw(W * 0.3), api.syw(H * 1.6), R);
    const px0 = malletStats().px - before;
    const q = ext && gl.createQuery();
    if (ext) gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
    const t0 = performance.now();
    for (let i = 1; i <= N; i++) malletHook(c, 'host', api.sxw(W * 0.3) + i * 0.4, api.syw(H * 1.6), R);
    const cpu = (performance.now() - t0) / N;
    let gpu = '';
    if (ext) {
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      for (let i = 0; i < 100 && !gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE); i++) await new Promise((r) => setTimeout(r, 20));
      gpu = gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE) && !gl.getParameter(ext.GPU_DISJOINT_EXT) ? `, GPU ${(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6 / N).toFixed(3)} ms` : ', GPU time not available';
    } else gpu = ', no GPU timer in this browser';
    out.push(`${n} ${MALLET_STYLES[n]}: ${Math.round(px0 / 1000)}k pixels${gpu}, ${cpu.toFixed(2)} ms of JavaScript`);
  }
  return 'One mallet, drawn again, at the game\'s size on a 2x iPad:\n' + out.join('\n');
}

const lab = (window.__lab = { ready: false, time, view, skin, cells, draw });
const t0 = performance.now();
let settled = 0;
(function wait() {
  const now = performance.now();
  view.render(snap, 0, now, null, null);
  const info = scene === 'arcade' ? skin.info : null, lit = info ? info.cur === info.done : now - t0 > 2600;
  setMalletStyle(styles.find((n) => n) || 0);
  if (lit && styles.some((n) => n)) malletHook(document.createElement('canvas').getContext('2d'), 'host', 100, 100, 30);   // starts the shaders
  if (lit && !settled) settled = now;
  if (settled && now - settled > 1400) {
    setMalletStyle(0);
    view.render(snap, 0, now, null, null);
    $('loading').remove();
    for (const q of cells) $('grid').append(q.f);
    draw(now);
    (function loop() {   // styles whose shaders came later, then motion if asked for
      if (move) { draw(performance.now()); requestAnimationFrame(loop); } else { let k = 0; const iv = setInterval(() => { draw(0); if (++k > 6) { clearInterval(iv); lab.ready = true; if (!shot) time().then((t) => { $('note').textContent = t + (window.__errors[0] ? '\n' + window.__errors[0] : ''); draw(0); }); } }, 250); }
    })();
    return;
  }
  setTimeout(wait, 30);
})();
