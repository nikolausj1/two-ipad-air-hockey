// The stack of tickets in a corner of the iPad: a pile of fanfold paper tickets, a rubber-banded
// brick beside it for every 100, a brass tag with the count. The pile and the bricks are a small lit
// 3D scene (paper/stack3d.js, CONTRACT 37) in the paper colour of each run; where WebGL2 is missing
// they are painted on a 2D canvas by fanfold.js, as before. A block the strip folded flies in an arc
// down into it and its pleats drop onto the pile. Tap the brass tag for a small sheet of numbers (the
// art lets touches through to the game under it). The
// styles are added once. Touches `document` only inside functions.
//
//   const stack = createStack({ who: 'me', name: 'Player 1', corner: 'bottom-left', flipped: false });
//   document.body.append(stack.el);
//   stack.set(57);  stack.arrive(rect, 64, () => {});  stack.setThem(21);
//   stack.setSheet({ lines: ['Tonight 34', 'This iPad, all time 1,280'] });
//   stack.setRuns([{ paper: 'buff', n: 20 }, { paper: 'pink', n: 14 }]);   // tonight's tickets, oldest first
//   stack.three   // the 3D scene (paper/stack3d.js) or null where WebGL2 is missing: for the dev page and tests

const STYLE_ID = 'rr-stack-styles';
const FLIGHT_MS = 420; // a bundle's flight into the stack
const LAND_MS = 380; // the bounce on landing
const SHEET_MS = 4000; // the tap sheet closes by itself after this
const MAX_LAYERS = 8; // kept for pileLayers()
const MAX_BRICKS = 5; // bricks drawn; past that "×N" on the last
const SCALE = 1.45; // the corner art, bigger than its 190 x 120 drawing frame so the folds read (2026-12-16)
const BASE_W = 190; // the drawing frame of the 2D fallback, in its own px
const BASE_H = 120;
const ART_W = Math.round(BASE_W * SCALE); // CSS px, the canvas
const ART_H = Math.round(BASE_H * SCALE);
const PILE_SIZE = 38; // px, one ticket's long side in the pile
const PILE_X = 40; // where the pile's base middle is on the canvas
const PILE_Y = 88;
const BRICK_SIZE = 25;
const PILE_LAND_W = Math.round(64 * SCALE); // px, how wide a flying block is when it lands
const CORNERS = ['bottom-left', 'bottom-right', 'top-left', 'top-right'];

// Layers of the pile for `rem` (0 to 99) tickets: none for none, one up to eight.
export function pileLayers(rem) {
  const r = Math.max(0, Math.min(99, Math.floor(Number(rem)) || 0));
  if (r === 0) return 0;
  return Math.min(MAX_LAYERS, 1 + Math.floor(r / 13));
}

// Bricks drawn for `n` tickets, and the number the "×" label reads (0 when no label).
export function brickPlan(n) {
  const hundreds = Math.floor(Math.max(0, Math.floor(Number(n)) || 0) / 100);
  return { drawn: Math.min(MAX_BRICKS, hundreds), times: hundreds > MAX_BRICKS ? hundreds : 0 };
}

import { paintPile, paintBrick, paperOf } from './fanfold.js';
import { createStack3D } from './paper/stack3d.js';

const CSS = `
.rr-stack { position: fixed; z-index: 30; pointer-events: none; display: block; width: 0; height: 0; }
.rr-stack.is-bottom-left { left: max(12px, var(--safe-l, 0px)); bottom: max(10px, var(--safe-b, 0px)); }
.rr-stack.is-top-left { left: max(12px, var(--safe-l, 0px)); top: max(10px, var(--safe-t, 0px)); }
.rr-stack.is-top-right { right: max(12px, var(--safe-r, 0px)); top: max(10px, var(--safe-t, 0px)); }
.rr-stack.is-bottom-right { right: max(12px, var(--safe-r, 0px)); bottom: max(10px, var(--safe-b, 0px)); }
.rr-stack[hidden] { display: none; }
.rr-stack-box { position: absolute; width: ${ART_W}px; display: flex; flex-direction: column; align-items: flex-start; gap: 3px; }
.rr-stack.is-bottom-left .rr-stack-box { left: 0; bottom: 0; }
.rr-stack.is-top-left .rr-stack-box { left: 0; top: 0; }
.rr-stack.is-top-right .rr-stack-box { right: 0; top: 0; align-items: flex-start; }
.rr-stack.is-bottom-right .rr-stack-box { right: 0; bottom: 0; align-items: flex-end; }
.rr-stack.is-bottom-right .rr-stack-hit { align-items: flex-end; }
.rr-stack.is-flipped .rr-stack-box { -webkit-transform: rotate(180deg); transform: rotate(180deg); }
.rr-stack-hit { position: relative; display: flex; flex-direction: column; align-items: flex-start; gap: 3px; min-width: 44px; min-height: 44px; margin: 0; padding: 0; border: 0; background: none; font: inherit; color: inherit; pointer-events: none; cursor: pointer; touch-action: manipulation; -webkit-tap-highlight-color: transparent; -webkit-user-select: none; user-select: none; }
.rr-stack-hit:focus-visible { outline: 2px solid var(--brass-light, #e6c877); outline-offset: 3px; border-radius: 6px; }
.rr-stack-art { position: relative; width: ${ART_W}px; height: ${ART_H}px; }
.rr-stack-canvas { position: absolute; left: 0; top: 0; width: ${ART_W}px; height: ${ART_H}px; display: block; transform-origin: ${Math.round(PILE_X * SCALE)}px ${Math.round(PILE_Y * SCALE)}px; }
.rr-stack-canvas.is-land { animation: rr-stack-land ${LAND_MS}ms ease-out; }
.rr-stack-canvas.is-hop { animation: rr-stack-hop 260ms ease-out; }
@keyframes rr-stack-land { 0% { transform: translateY(0) scale(1.05, 0.9); } 28% { transform: translateY(-9px) scale(0.98, 1.04); } 55% { transform: translateY(0) scale(1.03, 0.96); } 75% { transform: translateY(-3px); } 100% { transform: translateY(0); } }
@keyframes rr-stack-hop { 0% { transform: translateY(0); } 40% { transform: translateY(-5px); } 100% { transform: translateY(0); } }
.rr-stack-times { position: absolute; z-index: 10; box-sizing: border-box; padding: 1px 4px 2px; border-radius: 4px; border: 1px solid var(--brass, #c9a24a); background: var(--slate, #1d2a26); font: 700 11px/1 var(--serif, Georgia, serif); color: var(--chalk, #f1efe6); font-variant-numeric: tabular-nums; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.6); }
.rr-stack-times:empty { display: none; }
/* Only the brass tag takes the tap. The art's frame is far bigger than the pile drawn in it (276 x 174
   px), and as part of the button it swallowed every touch under it: most of the bottom of a phone's
   screen, where the bags and the balls wait (2026-12-16). Its ::before pads the tag to a 44 px target. */
.rr-stack-tag { position: relative; pointer-events: auto; cursor: pointer; }
.rr-stack-tag::before { content: ''; position: absolute; left: -4px; right: -4px; top: 50%; height: 44px; margin-top: -22px; }
.rr-stack-tag { display: inline-flex; align-items: baseline; gap: 6px; box-sizing: border-box; min-height: 22px; padding: 1px 9px 2px; border-radius: 6px; border: 1.5px solid var(--brass, #c9a24a); background: var(--slate, #1d2a26); box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.5), 0 1px 3px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.07); font-family: var(--serif, Georgia, serif); }
.rr-stack-name { font-size: 11px; line-height: 18px; letter-spacing: 0.04em; color: var(--dim, #b9a98a); }
.rr-stack-name:empty { display: none; }
.rr-stack-count { font-size: 17px; line-height: 20px; font-weight: 700; color: var(--chalk, #f1efe6); font-variant-numeric: tabular-nums; font-feature-settings: 'tnum'; letter-spacing: 0.02em; }
.rr-stack-count.is-tick { animation: rr-stack-tick 260ms ease-out; }
@keyframes rr-stack-tick { 0% { transform: scale(1); color: var(--brass-light, #e6c877); } 35% { transform: scale(1.3); color: var(--brass-light, #e6c877); } 100% { transform: scale(1); } }
.rr-stack-them { margin: 0 0 0 2px; font: 12px/1.2 var(--serif, Georgia, serif); color: var(--dim, #b9a98a); letter-spacing: 0.03em; font-variant-numeric: tabular-nums; }
.rr-stack-them[hidden] { display: none; }
.rr-stack-sheet { position: absolute; z-index: 3; box-sizing: border-box; padding: 8px 12px 9px; border-radius: 8px; border: 1.5px solid var(--brass, #c9a24a); background: var(--slate, #1d2a26); box-shadow: 0 6px 18px rgba(0, 0, 0, 0.6), inset 0 0 0 1px rgba(0, 0, 0, 0.5); color: var(--chalk, #f1efe6); font: 15px/1.35 var(--serif, Georgia, serif); white-space: nowrap; pointer-events: none; opacity: 0; -webkit-transform: translateY(4px); transform: translateY(4px); transition: opacity 140ms ease-out, transform 140ms ease-out; visibility: hidden; }
.rr-stack-sheet.is-open { opacity: 1; -webkit-transform: none; transform: none; visibility: visible; }
.rr-stack.is-bottom-left .rr-stack-sheet, .rr-stack.is-top-left .rr-stack-sheet { left: ${ART_W + 8}px; }
.rr-stack.is-bottom-left .rr-stack-sheet { bottom: 0; }
.rr-stack.is-top-left .rr-stack-sheet { top: 0; }
.rr-stack.is-top-right .rr-stack-sheet { right: ${ART_W + 8}px; top: 0; }
.rr-stack.is-bottom-right .rr-stack-sheet { right: ${ART_W + 8}px; bottom: 0; }
.rr-stack-sheet p { margin: 0; font-variant-numeric: tabular-nums; }
.rr-stack-sheet p + p { margin-top: 2px; }
.rr-stack-flyer { position: fixed; z-index: 50; left: 0; top: 0; pointer-events: none; margin: 0; padding: 0; }
.rr-stack-fx, .rr-stack-fy { position: absolute; left: 0; top: 0; width: 100%; height: 100%; transition-property: transform; transition-duration: ${FLIGHT_MS}ms; }
.rr-stack-fx { transition-timing-function: cubic-bezier(0.35, 0.1, 0.55, 1); }
.rr-stack-fy { transition-timing-function: cubic-bezier(0.45, 0, 0.7, 1); }
.rr-stack-arc { position: absolute; left: 0; top: 0; width: 100%; height: 100%; animation: rr-stack-arc ${FLIGHT_MS}ms linear forwards; }
@keyframes rr-stack-arc { 0% { transform: translateY(0); animation-timing-function: cubic-bezier(0.2, 0.6, 0.4, 1); } 38% { transform: translateY(-56px); animation-timing-function: cubic-bezier(0.6, 0, 0.8, 0.4); } 100% { transform: translateY(0); } }
.rr-stack-fz { position: absolute; left: 0; top: 0; width: 100%; height: 100%; transform-origin: 50% 50%; transition: transform ${FLIGHT_MS}ms cubic-bezier(0.5, 0, 0.5, 1); }
.rr-stack-fz > * { -webkit-transform-origin: 0 0; transform-origin: 0 0; }
.rr-stack-fz > canvas { display: block; }
@media (prefers-reduced-motion: reduce) {
  .rr-stack-sheet { transition: none; }
  .rr-stack-canvas.is-land, .rr-stack-canvas.is-hop, .rr-stack-count.is-tick { animation: none; }
}
`;

function addStylesOnce() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = CSS;
  document.head.append(s);
}

function reducedMotion() {
  try {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function el(tag, cls) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
}

function whole(n) {
  const x = Math.floor(Number(n));
  return Number.isFinite(x) && x > 0 ? x : 0;
}

function restart(node, cls) {
  node.classList.remove(cls);
  void node.offsetWidth;
  node.classList.add(cls);
}


function dprNow() {
  try {
    const d = typeof window !== 'undefined' ? Number(window.devicePixelRatio) : 1;
    return Math.min(3, Math.max(1, Number.isFinite(d) && d > 0 ? d : 1));
  } catch {
    return 1;
  }
}

// `runs` (oldest first) fitted to `total` tickets: padded with buff at the front when short,
// trimmed from the newest end when long (tickets still on their way are not shown yet).
export function fitRuns(runs, total) {
  const out = [];
  let sum = 0;
  for (const r of Array.isArray(runs) ? runs : []) {
    const n = whole(r && r.n);
    if (n > 0) {
      out.push({ paper: typeof r.paper === 'string' ? r.paper : 'buff', n });
      sum += n;
    }
  }
  const t = whole(total);
  if (sum < t) out.unshift({ paper: 'buff', n: t - sum });
  let over = sum - t;
  while (over > 0 && out.length) {
    const last = out[out.length - 1];
    const cut = Math.min(last.n, over);
    last.n -= cut;
    over -= cut;
    if (last.n === 0) out.pop();
  }
  return out;
}

// The newest `take` tickets of `runs`, as runs.
export function lastRuns(runs, take) {
  const out = [];
  let need = whole(take);
  for (let i = runs.length - 1; i >= 0 && need > 0; i--) {
    const n = Math.min(runs[i].n, need);
    out.unshift({ paper: runs[i].paper, n });
    need -= n;
  }
  return out;
}

// The paper most of tickets [from, from + 100) are, in `runs` (oldest first).
export function paperOfBlock(runs, from) {
  const tally = {};
  let at = 0;
  for (const r of runs) {
    const lo = Math.max(at, from);
    const hi = Math.min(at + r.n, from + 100);
    if (hi > lo) tally[r.paper] = (tally[r.paper] || 0) + (hi - lo);
    at += r.n;
  }
  let best = 'buff';
  let most = 0;
  for (const k of Object.keys(tally)) {
    if (tally[k] > most) {
      most = tally[k];
      best = k;
    }
  }
  return best;
}

export function createStack({ who = 'me', name = '', corner = 'bottom-left', flipped = false } = {}) {
  addStylesOnce();
  const cor = CORNERS.includes(corner) ? corner : 'bottom-left';
  const root = el('div', 'rr-stack is-' + cor + (flipped ? ' is-flipped' : ''));
  root.dataset.who = String(who);
  const box = el('div', 'rr-stack-box');
  const hit = el('button', 'rr-stack-hit');
  hit.type = 'button';
  const art = el('div', 'rr-stack-art');
  const pile = el('canvas', 'rr-stack-canvas'); // the 2D pile and bricks (fanfold.js), or just the empty outline when the 3D scene shows them
  pile.setAttribute('aria-hidden', 'true');
  const pile3 = el('canvas', 'rr-stack-canvas'); // the 3D scene (paper/stack3d.js), made when the stack is first shown
  pile3.setAttribute('aria-hidden', 'true');
  pile3.hidden = true;
  const times = el('div', 'rr-stack-times');
  art.append(pile, pile3, times);
  const tag = el('div', 'rr-stack-tag');
  const nameEl = el('span', 'rr-stack-name');
  nameEl.textContent = name || '';
  const countEl = el('span', 'rr-stack-count');
  tag.append(nameEl, countEl);
  hit.append(art, tag);
  const themEl = el('p', 'rr-stack-them');
  themEl.hidden = true;
  const sheet = el('div', 'rr-stack-sheet');
  sheet.setAttribute('role', 'status');
  box.append(hit, themEl, sheet);
  root.append(box);

  let shown = 0;
  let lines = [];
  let sheetTimer = 0;
  let closeListener = null;
  let flyers = [];
  let timers = [];
  let gone = false;

  function later(fn, ms) {
    const id = setTimeout(() => {
      timers = timers.filter((t) => t !== id);
      fn();
    }, ms);
    timers.push(id);
    return id;
  }

  let runs = [];
  let drawn = ''; // what the canvas shows now: redraw only when it changes
  let seed = 1;
  for (let i = 0; i < String(who).length; i++) seed = (seed * 31 + String(who).charCodeAt(i)) % 9973;

  // The 3D scene, made the first time the stack is on screen. s3 stays null where WebGL2 is missing
  // (then the 2D painting below shows the pile, exactly as it always did).
  let s3 = null;
  let s3tried = false;
  let s3dpr = 0;
  let s3count = 0;
  function ensure3d(wanted) {
    // only once there is something to draw (the empty spot is just an outline), on screen, and only once
    if (s3tried || gone || root.hidden || !root.isConnected || !(wanted || shown > 0)) return;
    s3tried = true;
    try {
      const t = createStack3D(pile3, { seed, flipped });
      if (t && t.ok) {
        s3 = t;
        pile3.hidden = false;
      }
    } catch {
      s3 = null;
    }
  }

  // The empty spot where tickets will land: a dashed outline (2D, under the 3D scene).
  function paintOutline(ctx, dpr) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, ART_W, ART_H);
    const rem = shown % 100;
    if (!(shown === 0 || rem === 0)) return;
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(241, 239, 230, 0.35)';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
    ctx.beginPath();
    if (s3) {
      // the pile's footprint, seen from the 3D camera
      const pts = [[-0.034, -0.0155], [0.034, -0.0155], [0.034, 0.0155], [-0.034, 0.0155]].map(([x, z]) => s3.project([-0.043 + x, 0, 0.001 + z]));
      pts.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
      ctx.closePath();
    } else {
      ctx.scale(SCALE, SCALE);
      ctx.ellipse(PILE_X + 6, PILE_Y - 6, 34, 10, 0, 0, Math.PI * 2);
    }
    if (shown === 0) ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // mode: undefined paints what is there; 'land' lets the new pleats drop (from `before` tickets to `shown`);
  // 'hop' gives the pile a small hop.
  function paint(mode, before = 0) {
    ensure3d(mode === 'land');
    const dpr = dprNow();
    const key = shown + '|' + dpr + '|' + JSON.stringify(runs);
    if (key === drawn && !mode) return;
    drawn = key;
    if (pile.width !== Math.round(ART_W * dpr)) {
      pile.width = Math.round(ART_W * dpr);
      pile.height = Math.round(ART_H * dpr);
    }
    const ctx = pile.getContext('2d');
    if (!ctx) return;
    if (s3) {
      if (s3dpr !== dpr) {
        s3dpr = dpr;
        s3.resize(ART_W, ART_H, dpr);
        s3count = -1;
      }
      const fit = fitRuns(runs, shown);
      if (mode === 'land' && !reducedMotion()) {
        if (s3count !== before) s3.set({ count: before, runs: fitRuns(runs, before) });
        s3.land(shown, fit);
      } else if (s3count !== shown || mode !== 'hop') {
        s3.set({ count: shown, runs: fit });
      }
      if (mode === 'hop' && !reducedMotion()) s3.hop();
      s3count = shown;
      paintOutline(ctx, dpr);
      return;
    }
    ctx.setTransform(dpr * SCALE, 0, 0, dpr * SCALE, 0, 0);
    ctx.clearRect(0, 0, BASE_W, BASE_H);
    const rem = shown % 100;
    const fit = fitRuns(runs, shown);
    const plan = brickPlan(shown);
    // the bricks: three on the floor, two on top, newest hundreds
    const hundreds = Math.floor(shown / 100);
    const rowY = PILE_Y + 4;
    for (let i = 0; i < plan.drawn; i++) {
      const row = i < 3 ? 0 : 1;
      const col = i < 3 ? i : i - 3 + 0.5;
      const bx = 101 + col * 23 + (((i * 29 + 3) % 5) - 2) * 0.5;
      const by = rowY - row * 7 + (((i * 17 + 1) % 3) - 1) * 0.4;
      const block = hundreds - plan.drawn + i;
      paintBrick(ctx, { x: bx, y: by, size: BRICK_SIZE, paper: paperOfBlock(fit, block * 100), angle: (((i * 41 + 7) % 7) - 3) * 0.012, seed: seed + i * 13 + 1 });
    }
    if (shown === 0 || rem === 0) {
      // an empty spot: a faint outline where tickets will land
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(241, 239, 230, 0.35)';
      ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
      ctx.beginPath();
      ctx.ellipse(PILE_X + 6, PILE_Y - 6, 34, 10, 0, 0, Math.PI * 2);
      if (shown === 0) ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    if (rem > 0) {
      paintPile(ctx, {
        x: PILE_X,
        y: PILE_Y,
        size: PILE_SIZE,
        runs: lastRuns(fit, rem),
        loose: Math.min(2, Math.floor(rem / 4)),
        packed: Math.min(1, 0.35 + rem * 0.007),
        seed: seed + 5,
      });
    }
  }

  function draw(mode, before) {
    paint(mode, before);
    const plan = brickPlan(shown);
    times.textContent = plan.times ? '×' + plan.times : '';
    times.style.left = ART_W - 30 + 'px';
    times.style.bottom = '-4px';
    countEl.textContent = String(shown);
    hit.setAttribute('aria-label', (name ? name + ': ' : '') + shown + (shown === 1 ? ' ticket' : ' tickets'));
  }

  function setRuns(r) {
    if (gone) return;
    runs = Array.isArray(r) ? r.map((x) => ({ paper: x && x.paper, n: x && x.n })) : [];
    draw();
  }

  function set(n, { bump = false } = {}) {
    if (gone) return;
    const was = shown;
    shown = whole(n);
    draw();
    if (bump && shown !== was && !reducedMotion()) {
      if (s3) paint('hop');
      else restart(pile, 'is-hop');
      restart(countEl, 'is-tick');
    }
  }

  function setThem(n) {
    if (n === null || n === undefined || !Number.isFinite(Number(n))) {
      themEl.hidden = true;
      themEl.textContent = '';
      return;
    }
    themEl.hidden = false;
    themEl.textContent = 'Them ' + whole(n);
  }

  function closeSheet() {
    clearTimeout(sheetTimer);
    sheetTimer = 0;
    sheet.classList.remove('is-open');
    if (closeListener) {
      document.removeEventListener('pointerdown', closeListener, true);
      closeListener = null;
    }
  }

  function fillSheet() {
    sheet.textContent = '';
    for (const l of lines) {
      const p = el('p');
      p.textContent = String(l);
      sheet.append(p);
    }
  }

  function setSheet(o) {
    lines = o && Array.isArray(o.lines) ? o.lines.slice() : [];
    fillSheet();
  }

  function openSheet() {
    if (gone || lines.length === 0) return;
    fillSheet();
    sheet.classList.add('is-open');
    clearTimeout(sheetTimer);
    sheetTimer = setTimeout(closeSheet, SHEET_MS);
    if (!closeListener) {
      closeListener = (e) => {
        // the very tap that opened it must not close it at once
        if (e.target && hit.contains(e.target)) return;
        closeSheet();
      };
      document.addEventListener('pointerdown', closeListener, true);
    }
  }

  hit.addEventListener('click', () => {
    if (sheet.classList.contains('is-open')) closeSheet();
    else openSheet();
  });

  function dropFlyer(f) {
    flyers = flyers.filter((x) => x !== f);
    if (f.parentNode) f.parentNode.removeChild(f);
  }

  function land(n, onLand) {
    if (gone) return;
    const was = shown;
    shown = whole(n);
    draw('land', was);
    if (!s3 && !reducedMotion()) restart(pile, 'is-land');
    restart(countEl, 'is-tick');
    try {
      if (onLand) onLand();
    } catch {
      /* ignore */
    }
  }

  // A bundle flies from `rect` (client px) into the stack, lands, then the count shows `n`.
  // `opts.clone` (a canvas of the pleated block, or an element, from the strip's onFolded) is flown
  // in place of a block the stack draws itself.
  function arrive(rect, n, onLand, opts) {
    if (gone) return;
    const ok = rect && Number.isFinite(rect.left) && Number.isFinite(rect.top) && rect.width > 0 && rect.height > 0;
    ensure3d(true);
    const art0 = (s3 ? pile3 : pile).getBoundingClientRect();
    if (!ok || reducedMotion() || art0.width === 0 || root.hidden) {
      land(n, onLand);
      return;
    }
    // Where it lands: on the pile (the canvas may be turned half way round when flipped).
    const sc = art0.width / ART_W;
    // the 3D pile: the spot above its top where the new pleats are let go
    const lp = s3 ? s3.landPoint() : null;
    const lx = lp ? lp.x : PILE_X * SCALE;
    const ly = lp ? lp.y : (PILE_Y - 14) * SCALE;
    const targetX = flipped ? art0.right - lx * sc : art0.left + lx * sc;
    const targetY = flipped ? art0.bottom - ly * sc : art0.top + ly * sc;
    const clone = opts && opts.clone && opts.clone.nodeType === 1 ? opts.clone : null;
    const isCanvas = !!clone && clone.tagName === 'CANVAS';
    let fw = rect.width;
    let fh = rect.height;
    let sx = rect.left + rect.width / 2;
    let sy = rect.top + rect.height / 2;
    let portrait = false;
    if (!clone) {
      // nothing to fly: a small pleated block in the newest paper
      fw = 76;
      fh = 54;
    } else if (!isCanvas) {
      portrait = rect.height > rect.width;
    }
    const long = Math.max(fw, fh);
    const k = Math.min(1, PILE_LAND_W / long);
    const fl = el('div', 'rr-stack-flyer');
    fl.style.left = sx - fw / 2 + 'px';
    fl.style.top = sy - fh / 2 + 'px';
    fl.style.width = fw + 'px';
    fl.style.height = fh + 'px';
    const fx = el('div', 'rr-stack-fx');
    const fy = el('div', 'rr-stack-fy');
    const arc = el('div', 'rr-stack-arc');
    const fz = el('div', 'rr-stack-fz');
    if (clone && isCanvas) {
      // the strip's canvas is sized in CSS px and its rect carries a transparent margin: fly it at its
      // own size, scaled to the rect
      const w = parseFloat(clone.style.width) || rect.width;
      const h = parseFloat(clone.style.height) || rect.height;
      clone.style.position = 'absolute';
      clone.style.left = '0';
      clone.style.top = '0';
      clone.style.width = w + 'px';
      clone.style.height = h + 'px';
      clone.style.transformOrigin = '0 0';
      clone.style.transform = 'scale(' + rect.width / w + ')';
      fz.append(clone);
    } else if (clone) {
      // an element copy: the strip's own size, scaled to the rect
      const w = Number(clone.style.width.replace('px', '')) || 84;
      clone.style.transformOrigin = '0 0';
      clone.style.transform = 'scale(' + rect.width / w + ')';
      fz.append(clone);
    } else {
      const c = el('canvas');
      const dpr = dprNow();
      c.width = Math.round(fw * dpr);
      c.height = Math.round(fh * dpr);
      c.style.width = fw + 'px';
      c.style.height = fh + 'px';
      const cx = c.getContext('2d');
      if (cx) {
        cx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const fit = fitRuns(runs, shown + 8);
        paintPile(cx, { x: fw * 0.38, y: fh * 0.72, size: 30, runs: lastRuns(fit, 8), loose: 0, packed: 0.9, seed: seed + 9 });
      }
      fz.append(c);
    }
    arc.append(fz);
    fy.append(arc);
    fx.append(fy);
    fl.append(fx);
    document.body.append(fl);
    flyers.push(fl);
    void fl.offsetWidth;
    fx.style.transform = 'translateX(' + (targetX - sx) + 'px)';
    fy.style.transform = 'translateY(' + (targetY - sy) + 'px)';
    // A turn as it goes: upright element bundles end lying down; flipped stacks are the other way up.
    const turn = (portrait ? -90 : 0) + (flipped ? 180 : 0);
    fz.style.transform = 'rotate(' + turn + 'deg) scale(' + k.toFixed(3) + ')';
    later(() => {
      dropFlyer(fl);
      land(n, onLand);
    }, FLIGHT_MS);
  }

  function show(on) {
    root.hidden = !on;
    if (!on) closeSheet();
    else if (!s3tried && shown > 0) {
      ensure3d();
      if (s3) {
        drawn = '';
        draw();
      }
    }
  }

  function dispose() {
    gone = true;
    if (s3) s3.dispose();
    closeSheet();
    for (const id of timers) clearTimeout(id);
    timers = [];
    for (const f of flyers.slice()) dropFlyer(f);
    if (root.parentNode) root.parentNode.removeChild(root);
  }

  draw();

  return { el: root, who, set, setRuns, arrive, setThem, setSheet, show, dispose, get shown() { return shown; }, get three() { return s3; } };
}
