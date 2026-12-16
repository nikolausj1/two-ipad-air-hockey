// The folded stack of tickets in a corner of the iPad: a low pile of folded buff tickets, a
// rubber-banded brick beside it for every 100, a brass tag with the count. A bundle that the strip
// folded flies in an arc down into it and lands with a little bounce. Tap the stack for a small
// sheet of numbers. DOM and CSS only; the styles are added once. Touches `document` only inside
// functions.
//
//   const stack = createStack({ who: 'me', name: 'Player 1', corner: 'bottom-left', flipped: false });
//   document.body.append(stack.el);
//   stack.set(57);  stack.arrive(rect, 64, () => {});  stack.setThem(21);
//   stack.setSheet({ lines: ['Tonight 34', 'This iPad, all time 1,280'] });

const STYLE_ID = 'rr-stack-styles';
const FLIGHT_MS = 420; // a bundle's flight into the stack
const LAND_MS = 380; // the bounce on landing
const SHEET_MS = 4000; // the tap sheet closes by itself after this
const MAX_LAYERS = 8; // folded tickets drawn in the pile
const MAX_BRICKS = 5; // bricks drawn; past that "×N" on the last
const PILE_W = 56; // px, the top folded ticket
const PILE_H = 15; // px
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

const PAPER = '#e4d6a2';
const PAPER_DARK = '#c4ae6e';

const CSS = `
.rr-stack { position: fixed; z-index: 30; pointer-events: none; display: block; width: 0; height: 0; }
.rr-stack.is-bottom-left { left: max(12px, var(--safe-l, 0px)); bottom: max(10px, var(--safe-b, 0px)); }
.rr-stack.is-top-left { left: max(12px, var(--safe-l, 0px)); top: max(10px, var(--safe-t, 0px)); }
.rr-stack.is-top-right { right: max(12px, var(--safe-r, 0px)); top: max(10px, var(--safe-t, 0px)); }
.rr-stack.is-bottom-right { right: max(12px, var(--safe-r, 0px)); bottom: max(10px, var(--safe-b, 0px)); }
.rr-stack[hidden] { display: none; }
.rr-stack-box { position: absolute; width: 132px; display: flex; flex-direction: column; align-items: flex-start; gap: 3px; }
.rr-stack.is-bottom-left .rr-stack-box { left: 0; bottom: 0; }
.rr-stack.is-top-left .rr-stack-box { left: 0; top: 0; }
.rr-stack.is-top-right .rr-stack-box { right: 0; top: 0; align-items: flex-start; }
.rr-stack.is-bottom-right .rr-stack-box { right: 0; bottom: 0; align-items: flex-end; }
.rr-stack.is-bottom-right .rr-stack-hit { align-items: flex-end; }
.rr-stack.is-flipped .rr-stack-box { -webkit-transform: rotate(180deg); transform: rotate(180deg); }
.rr-stack-hit { position: relative; display: flex; flex-direction: column; align-items: flex-start; gap: 3px; min-width: 44px; min-height: 44px; margin: 0; padding: 0; border: 0; background: none; font: inherit; color: inherit; pointer-events: auto; cursor: pointer; touch-action: manipulation; -webkit-tap-highlight-color: transparent; -webkit-user-select: none; user-select: none; }
.rr-stack-hit:focus-visible { outline: 2px solid var(--brass-light, #e6c877); outline-offset: 3px; border-radius: 6px; }
.rr-stack-art { position: relative; width: 132px; height: 52px; }
.rr-stack-pile { position: absolute; left: 0; bottom: 0; width: ${PILE_W + 6}px; height: 50px; }
.rr-stack-pile.is-land { animation: rr-stack-land ${LAND_MS}ms ease-out; }
.rr-stack-pile.is-hop { animation: rr-stack-hop 260ms ease-out; }
@keyframes rr-stack-land { 0% { transform: translateY(0) scale(1.06, 0.88); } 28% { transform: translateY(-9px) scale(0.98, 1.05); } 55% { transform: translateY(0) scale(1.03, 0.95); } 75% { transform: translateY(-3px); } 100% { transform: translateY(0); } }
@keyframes rr-stack-hop { 0% { transform: translateY(0); } 40% { transform: translateY(-5px); } 100% { transform: translateY(0); } }
.rr-stack-empty { position: absolute; left: 0; bottom: 0; width: ${PILE_W + 4}px; height: ${PILE_H + 8}px; box-sizing: border-box; border: 1.5px dashed rgba(241, 239, 230, 0.35); border-radius: 5px; background: rgba(0, 0, 0, 0.18); }
.rr-stack-fold { position: absolute; left: 3px; width: ${PILE_W}px; height: ${PILE_H}px; box-sizing: border-box; border-radius: 3px 3px 2px 2px; background: linear-gradient(180deg, #efe3b6 0%, ${PAPER} 45%, ${PAPER_DARK} 100%); border: 1px solid #8a7440; box-shadow: 0 1px 1px rgba(0, 0, 0, 0.5); }
.rr-stack-fold::before { content: ''; position: absolute; left: 3px; right: 3px; top: 3px; height: 1px; background: rgba(29, 26, 22, 0.28); box-shadow: 0 3px 0 rgba(29, 26, 22, 0.18), 0 6px 0 rgba(29, 26, 22, 0.12); }
.rr-stack-fold::after { content: ''; position: absolute; right: -1px; top: -1px; bottom: -1px; width: 7px; border-radius: 0 3px 2px 0; background: repeating-linear-gradient(180deg, rgba(120, 90, 40, 0.38) 0 1px, rgba(0, 0, 0, 0) 1px 3px); }
.rr-stack-bricks { position: absolute; left: ${PILE_W + 12}px; bottom: 0; width: 70px; height: 50px; }
.rr-stack-brick { position: absolute; width: 21px; height: 22px; box-sizing: border-box; border-radius: 2px; border: 1px solid #8a7440; background: linear-gradient(180deg, #efe3b6, ${PAPER_DARK}); box-shadow: 0 1px 1px rgba(0, 0, 0, 0.5); }
.rr-stack-brick::before { content: ''; position: absolute; inset: 2px 2px auto 2px; height: 1px; background: rgba(29, 26, 22, 0.25); box-shadow: 0 3px 0 rgba(29, 26, 22, 0.16), 0 6px 0 rgba(29, 26, 22, 0.12); }
.rr-stack-brick::after { content: ''; position: absolute; left: 6px; right: 6px; top: -1px; bottom: -1px; border-left: 1px solid #7e1f1a; border-right: 1px solid #7e1f1a; background: linear-gradient(90deg, #cf3a30, #b32d24 55%, #8f221b); box-shadow: 0 0 1px rgba(0, 0, 0, 0.5); }
.rr-stack-times { position: absolute; z-index: 10; box-sizing: border-box; padding: 1px 4px 2px; border-radius: 4px; border: 1px solid var(--brass, #c9a24a); background: var(--slate, #1d2a26); font: 700 11px/1 var(--serif, Georgia, serif); color: var(--chalk, #f1efe6); font-variant-numeric: tabular-nums; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.6); }
.rr-stack-times:empty { display: none; }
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
.rr-stack.is-bottom-left .rr-stack-sheet, .rr-stack.is-top-left .rr-stack-sheet { left: 140px; }
.rr-stack.is-bottom-left .rr-stack-sheet { bottom: 0; }
.rr-stack.is-top-left .rr-stack-sheet { top: 0; }
.rr-stack.is-top-right .rr-stack-sheet { right: 140px; top: 0; }
.rr-stack.is-bottom-right .rr-stack-sheet { right: 140px; bottom: 0; }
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
.rr-stack-gen { position: absolute; left: 0; top: 0; width: 100%; height: 100%; box-sizing: border-box; border-radius: 3px; background: linear-gradient(180deg, #efe3b6, ${PAPER_DARK}); border: 1px solid #8a7440; box-shadow: 1.2px 1.7px 0 #c9b676, 2.4px 3.4px 0 #e1d3a0; }
@media (prefers-reduced-motion: reduce) {
  .rr-stack-sheet { transition: none; }
  .rr-stack-pile.is-land, .rr-stack-pile.is-hop, .rr-stack-count.is-tick { animation: none; }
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

export function createStack({ who = 'me', name = '', corner = 'bottom-left', flipped = false } = {}) {
  addStylesOnce();
  const cor = CORNERS.includes(corner) ? corner : 'bottom-left';
  const root = el('div', 'rr-stack is-' + cor + (flipped ? ' is-flipped' : ''));
  root.dataset.who = String(who);
  const box = el('div', 'rr-stack-box');
  const hit = el('button', 'rr-stack-hit');
  hit.type = 'button';
  const art = el('div', 'rr-stack-art');
  const pile = el('div', 'rr-stack-pile');
  const bricks = el('div', 'rr-stack-bricks');
  const times = el('div', 'rr-stack-times');
  art.append(pile, bricks, times);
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

  function draw() {
    const rem = shown % 100;
    const layers = pileLayers(rem);
    pile.textContent = '';
    if (shown === 0) {
      pile.append(el('div', 'rr-stack-empty'));
    } else if (layers === 0) {
      // an exact hundred: the pile is all bricks; keep a single loose ticket to show where it lands
      pile.append(el('div', 'rr-stack-empty'));
    }
    for (let i = 0; i < layers; i++) {
      const f = el('div', 'rr-stack-fold');
      // a deterministic little wobble so the pile looks tossed, not machined
      const wob = ((i * 37 + 11) % 7) - 3;
      f.style.bottom = 1 + i * 3 + 'px';
      f.style.transform = 'translateX(' + wob * 0.7 + 'px) rotate(' + ((((i * 53 + 5) % 9) - 4) * 0.45).toFixed(2) + 'deg)';
      pile.append(f);
    }
    bricks.textContent = '';
    const plan = brickPlan(shown);
    for (let i = 0; i < plan.drawn; i++) {
      const b = el('div', 'rr-stack-brick');
      const row = i < 3 ? 0 : 1;
      const col = i < 3 ? i : i - 3 + 0.5;
      b.style.left = col * 22 + 'px';
      b.style.bottom = row * 21 + 'px';
      b.style.transform = 'rotate(' + ((((i * 29 + 3) % 5) - 2) * 0.8).toFixed(1) + 'deg)';
      b.style.zIndex = String(row * 3 + i);
      bricks.append(b);
    }
    times.textContent = plan.times ? '×' + plan.times : '';
    times.style.left = PILE_W + 12 + 46 + 'px';
    times.style.bottom = '-4px';
    countEl.textContent = String(shown);
    hit.setAttribute('aria-label', (name ? name + ': ' : '') + shown + (shown === 1 ? ' ticket' : ' tickets'));
  }

  function set(n, { bump = false } = {}) {
    if (gone) return;
    const was = shown;
    shown = whole(n);
    draw();
    if (bump && shown !== was && !reducedMotion()) {
      restart(pile, 'is-hop');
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
    set(n, { bump: false });
    if (!reducedMotion()) restart(pile, 'is-land');
    restart(countEl, 'is-tick');
    try {
      if (onLand) onLand();
    } catch {
      /* ignore */
    }
  }

  // A bundle flies from `rect` (client px) into the stack, lands, then the count shows `n`.
  // `opts.clone` (an element from the strip's onFolded) is flown in place of a plain folded ticket.
  function arrive(rect, n, onLand, opts) {
    if (gone) return;
    const ok = rect && Number.isFinite(rect.left) && Number.isFinite(rect.top) && rect.width > 0 && rect.height > 0;
    const art0 = pile.getBoundingClientRect();
    if (!ok || reducedMotion() || art0.width === 0 || root.hidden) {
      land(n, onLand);
      return;
    }
    // Where it lands: the middle of the pile's top ticket, a quarter turn if the bundle is upright.
    const layers = pileLayers(n % 100);
    const targetX = art0.left + (PILE_W + 6) / 2 * (art0.width / (pile.offsetWidth || art0.width));
    const targetY = art0.bottom - (layers * 3 + PILE_H / 2 + 2);
    const sx = rect.left + rect.width / 2;
    const sy = rect.top + rect.height / 2;
    const portrait = rect.height > rect.width;
    const long = Math.max(rect.width, rect.height);
    const k = PILE_W / long;
    const fl = el('div', 'rr-stack-flyer');
    fl.style.left = rect.left + 'px';
    fl.style.top = rect.top + 'px';
    fl.style.width = rect.width + 'px';
    fl.style.height = rect.height + 'px';
    const fx = el('div', 'rr-stack-fx');
    const fy = el('div', 'rr-stack-fy');
    const arc = el('div', 'rr-stack-arc');
    const fz = el('div', 'rr-stack-fz');
    const clone = opts && opts.clone && opts.clone.nodeType === 1 ? opts.clone : null;
    if (clone) {
      // the strip's copy is TW x TH (84 x 200) at its own size: scale it to the rect
      const w = Number(clone.style.width.replace('px', '')) || 84;
      clone.style.transformOrigin = '0 0';
      clone.style.transform = 'scale(' + rect.width / w + ')';
      fz.append(clone);
    } else {
      fz.append(el('div', 'rr-stack-gen'));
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
    // A turn as it goes: upright bundles end lying down; flipped stacks are the other way up.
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
  }

  function dispose() {
    gone = true;
    closeSheet();
    for (const id of timers) clearTimeout(id);
    timers = [];
    for (const f of flyers.slice()) dropFlyer(f);
    if (root.parentNode) root.parentNode.removeChild(root);
  }

  draw();

  return { el: root, who, set, arrive, setThem, setSheet, show, dispose, get shown() { return shown; } };
}
