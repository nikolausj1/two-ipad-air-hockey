// The count of tickets in a corner of the iPad: a small brass tag with the number (CONTRACT 39.2).
// There is no pile and no flight: the tickets of a game are the strip that comes out for it, and it
// lies on the floor. Tap the tag for a small sheet of numbers ("Tonight 34", "This iPad, all time
// 1,280", the other iPad's number). Only the tag takes a touch (a 44 px target, padded around it);
// everything else of the stack lets touches through to the game under it. When the number goes up
// the tag gives it a small bump. The styles are added once. Touches `document` only inside functions.
//
//   const stack = createStack({ who: 'me', name: 'Player 1', corner: 'bottom-right', flipped: false });
//   document.body.append(stack.el);
//   stack.set(57, { bump: true });  stack.setThem(21);  stack.show(true);
//   stack.setSheet({ lines: ['Tonight 34', 'This iPad, all time 1,280'] });

const STYLE_ID = 'rr-stack-styles';
const SHEET_MS = 4000; // the tap sheet closes by itself after this
const CORNERS = ['bottom-left', 'bottom-right', 'top-left', 'top-right'];

const CSS = `
.rr-stack { position: fixed; z-index: 30; pointer-events: none; display: block; width: 0; height: 0; }
.rr-stack.is-bottom-left { left: max(12px, var(--safe-l, 0px)); bottom: max(10px, var(--safe-b, 0px)); }
.rr-stack.is-top-left { left: max(12px, var(--safe-l, 0px)); top: max(10px, var(--safe-t, 0px)); }
.rr-stack.is-top-right { right: max(12px, var(--safe-r, 0px)); top: max(10px, var(--safe-t, 0px)); }
.rr-stack.is-bottom-right { right: max(12px, var(--safe-r, 0px)); bottom: max(10px, var(--safe-b, 0px)); }
.rr-stack[hidden] { display: none; }
.rr-stack-box { position: absolute; display: flex; flex-direction: column; align-items: flex-start; gap: 3px; }
.rr-stack.is-bottom-left .rr-stack-box { left: 0; bottom: 0; }
.rr-stack.is-top-left .rr-stack-box { left: 0; top: 0; }
.rr-stack.is-top-right .rr-stack-box { right: 0; top: 0; align-items: flex-start; }
.rr-stack.is-bottom-right .rr-stack-box { right: 0; bottom: 0; align-items: flex-end; }
.rr-stack.is-flipped .rr-stack-box { -webkit-transform: rotate(180deg); transform: rotate(180deg); }
.rr-stack-hit { position: relative; display: flex; flex-direction: column; align-items: flex-start; gap: 3px; min-height: 22px; margin: 0; padding: 0; border: 0; background: none; font: inherit; color: inherit; pointer-events: none; cursor: pointer; touch-action: manipulation; -webkit-tap-highlight-color: transparent; -webkit-user-select: none; user-select: none; }
.rr-stack-hit:focus-visible { outline: 2px solid var(--brass-light, #e6c877); outline-offset: 3px; border-radius: 6px; }
/* Only the brass tag takes the tap; its ::before pads it to a 44 px target. Nothing else of the stack may
   take a touch meant for the game under it (2026-12-16). */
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
/* beside the tag, toward the middle of the screen (a flipped box is turned half way round: its sides swap) */
.rr-stack.is-bottom-left .rr-stack-sheet, .rr-stack.is-top-left .rr-stack-sheet { left: calc(100% + 8px); }
.rr-stack.is-top-right .rr-stack-sheet, .rr-stack.is-bottom-right .rr-stack-sheet { right: calc(100% + 8px); }
.rr-stack.is-flipped.is-bottom-left .rr-stack-sheet, .rr-stack.is-flipped.is-top-left .rr-stack-sheet { left: auto; right: calc(100% + 8px); }
.rr-stack.is-flipped.is-top-right .rr-stack-sheet, .rr-stack.is-flipped.is-bottom-right .rr-stack-sheet { right: auto; left: calc(100% + 8px); }
.rr-stack.is-bottom-left .rr-stack-sheet, .rr-stack.is-bottom-right .rr-stack-sheet { bottom: 0; }
.rr-stack.is-top-left .rr-stack-sheet, .rr-stack.is-top-right .rr-stack-sheet { top: 0; }
.rr-stack-sheet p { margin: 0; font-variant-numeric: tabular-nums; }
.rr-stack-sheet p + p { margin-top: 2px; }
@media (prefers-reduced-motion: reduce) {
  .rr-stack-sheet { transition: none; }
  .rr-stack-count.is-tick { animation: none; }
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
  const tag = el('div', 'rr-stack-tag');
  const nameEl = el('span', 'rr-stack-name');
  nameEl.textContent = name || '';
  const countEl = el('span', 'rr-stack-count');
  tag.append(nameEl, countEl);
  hit.append(tag);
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
  let gone = false;

  function draw() {
    countEl.textContent = String(shown);
    hit.setAttribute('aria-label', (name ? name + ': ' : '') + shown + (shown === 1 ? ' ticket' : ' tickets'));
  }

  function set(n, { bump = false } = {}) {
    if (gone) return;
    const was = shown;
    shown = whole(n);
    draw();
    if (bump && shown !== was && !reducedMotion()) restart(countEl, 'is-tick');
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

  function show(on) {
    root.hidden = !on;
    if (!on) closeSheet();
  }

  function dispose() {
    gone = true;
    closeSheet();
    if (root.parentNode) root.parentNode.removeChild(root);
  }

  draw();

  return { el: root, who, set, setThem, setSheet, show, dispose, get shown() { return shown; } };
}
