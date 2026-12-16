// The ticket strip on a result card: a printer slot on the card's bottom edge, and the tickets
// (old buff paper prize tickets, drawn in CSS) feeding down out of it short side first, hanging
// over the game and swaying a little when the last one is out. Tear it off (tap, pull, or
// Enter/Space) and let go: the strip folds up at its perforations like a concertina (3D, the
// tickets alternately folding toward and away from you) into the top ticket, a bundle, and then
// tells the card where the bundle is (onFolded) so the corner stack can catch it. DOM and CSS
// only; the styles are added to the page once, the first time a strip is made. Nothing is
// stored. (The old fall off the screen is gone.)
//
//   const strip = createTicketStrip({ title: 'REC ROOM' });
//   card.classList.add('alley-over-card');
//   card.append(strip.label, strip.receipt, strip.el);
//   strip.print(7, { lines: ['6 for 187 points'], onTicket, onTear, onFold, onFolded: ({ rect, count }) => {} });
//   strip.collect();  strip.clear();  strip.dispose();
//   strip.count  strip.torn  strip.printed  strip.folded
//
// The pure parts (timing plan, wording, ticket lettering) are exported so they can be tested
// under node. This module touches `document` only inside functions.

export const HOUSE_TITLE = 'REC ROOM';
export const PRINT_BUDGET_MS = 2500; // every ticket is out within about this long
export const FOLD_MS = 450; // a torn strip folds up in about this long
const FOLD_ONE_MS = 280; // one fold's own swing
const FOLD_SINGLE_MS = 180; // a lone ticket has nothing to fold: a small squeeze
const FOLD_REDUCED_MS = 150; // reduced motion: the bundle shows this long
const TEAR_PX = 36; // dragged this far (client px) from where the finger went down, it tears
const TAP_PX = 10; // a tap moves less than this ...
const TAP_MS = 250; // ... and lifts within this long
const MAX_SWING = 25; // degrees the strip may swing to follow the finger
const TRAVEL_MS = 240; // the last ticket's slide out of the slot
const MAX_GAP_MS = 260; // a few tickets come out at a relaxed pace
const MAX_TICKETS = 30; // the most ticket elements built
const MAX_EDGES = 8; // the most layered lines on a bundle's edges
const LAYER_Z = 0.4; // px, the depth between folded layers (no z-fighting)
const STYLE_ID = 'rr-ticket-styles';

function whole(n) {
  const x = Math.floor(Number(n));
  return Number.isFinite(x) && x > 0 ? x : 0;
}

// When each ticket leaves the printer (ms from the start), and when the strip is still again.
export function printPlan(count) {
  const n = whole(count);
  if (n === 0) return { times: [], total: 0 };
  const gap = n === 1 ? 0 : Math.min(MAX_GAP_MS, (PRINT_BUDGET_MS - TRAVEL_MS) / (n - 1));
  const times = [];
  for (let i = 0; i < n; i++) times.push(Math.round(i * gap));
  return { times, total: times[n - 1] + TRAVEL_MS };
}

// How the fold is timed for `count` tickets (the ones built, at most MAX_TICKETS): each fold
// swings for `swing` ms, the tip folds first and each one nearer the top follows `stagger` ms
// later; `total` is when the last has settled. One ticket has nothing to fold.
export function foldPlan(count) {
  const m = Math.min(whole(count), MAX_TICKETS);
  if (m <= 1) return { folds: 0, swing: 0, stagger: 0, total: m === 1 ? FOLD_SINGLE_MS : 0 };
  const swing = FOLD_ONE_MS;
  const stagger = Math.min(55, (FOLD_MS - swing) / (m - 1));
  return { folds: m - 1, swing, stagger, total: Math.round(swing + stagger * (m - 2)) };
}

// The label once the strip has been torn off: "13 tickets, torn off".
export function tornWording(count) {
  return countWording(count) + ', torn off';
}

// "No tickets this time", "1 ticket", "7 tickets".
export function countWording(count) {
  const n = whole(count);
  if (n === 0) return 'No tickets this time';
  return n === 1 ? '1 ticket' : n + ' tickets';
}

// The lettering of ticket number `n` (1 is the first). The serial is six digits, running on.
export function ticketText(n, title = HOUSE_TITLE) {
  const k = Math.max(1, whole(n));
  return {
    title,
    place: ['NIKOLAUS AMUSEMENT PARK', 'SEATTLE, WA'],
    band: 'ONE POINT',
    worth: ['THIS TICKET WORTH', 'ONE POINT IN MERCHANDISE'],
    stub: 'ONE POINT',
    serial: String(104200 + k).padStart(6, '0'),
  };
}

// Geometry. A ticket is designed in landscape (200 x 84, as the old paper ticket) and shown
// turned a quarter turn clockwise in a portrait wrapper (84 wide x 200 tall). The landscape
// face sits at the wrapper's top-left with transform-origin 0 0; rotate(90deg) about that corner
// maps a face point (x, y) to (-y, x), so the face would fill x in [-84, 0], y in [0, 200];
// translateX(84px), applied after the rotation, moves it into [0, 84]. The face's left edge
// (the ONE POINT stub) lands on the wrapper's top, the face's top edge on its right side, and
// the right stub (serial) across the bottom, where the perforation is.
const TW = 84; // px, ticket width as it hangs
const TH = 200; // px, ticket height as it hangs, perforation included
const SCALE = 1.25; // the whole strip is shown this much larger (105 by 250 px a ticket): the small type has to be read
const SLOT_W = Math.round(TW * SCALE) + 20; // px, the slot the strip comes out of
const INK = '#1d1a16';
const RED = '#b3302a';
const SLAB = "'Rockwell', 'American Typewriter', 'Courier New', serif";
const GROT = "'Avenir Next Condensed', 'Helvetica Neue', Arial, sans-serif";
const DECO = "'Futura-CondensedExtraBold', 'Futura', 'Avenir Next Condensed', 'Arial Narrow', sans-serif";

// The perforation notches, as a mask. Front sheets have them along the bottom edge; the back of
// a sheet, which is drawn upside down, along its top edge (the same physical edge).
const NOTCH_BOTTOM = `radial-gradient(circle at 0 calc(100% - 4.5px), transparent 4px, #000 4.5px), radial-gradient(circle at 100% calc(100% - 4.5px), transparent 4px, #000 4.5px)`;
const NOTCH_TOP = `radial-gradient(circle at 0 4.5px, transparent 4px, #000 4.5px), radial-gradient(circle at 100% 4.5px, transparent 4px, #000 4.5px)`;

const CSS = `
.alley-over-card, .rr-ticket-card, .overlay .card.alley-over-card { position: relative; overflow: visible; }
.rr-ticket-printer { position: absolute; left: 50%; bottom: 0; width: 0; height: 0; z-index: 5; pointer-events: none; }
.rr-ticket-slot { position: absolute; left: -${SLOT_W / 2}px; top: -5px; width: ${SLOT_W}px; height: 10px; box-sizing: border-box; border-radius: 5px; background: #0a0908; border: 2px solid #b08a38; border-bottom-color: #7a5c1e; box-shadow: 0 2px 3px rgba(0, 0, 0, 0.45), inset 0 2px 3px #000; z-index: 2; }
.rr-ticket-chute { position: absolute; left: -${TW / 2}px; top: 0; width: ${TW}px; height: 1px; clip-path: inset(0 -60px -9000px -60px); z-index: 1; pointer-events: none; transform-origin: 50% 0; transform: scale(${SCALE}); }
.rr-ticket-sway { position: absolute; left: 0; top: 0; width: ${TW}px; height: 0; transform-origin: 50% 0; transform: rotate(0.5deg); filter: drop-shadow(2px 3px 3px rgba(0, 0, 0, 0.4)); }
.rr-ticket-sway.rr-ticket-hang { animation: rr-ticket-sway 3.6s ease-in-out infinite alternate; }
@keyframes rr-ticket-sway { from { transform: rotate(-1.2deg); } to { transform: rotate(1.2deg); } }
.rr-ticket-chute.rr-ticket-loose { clip-path: none; }
.rr-ticket-strip.rr-ticket-grab { pointer-events: auto; touch-action: none; cursor: grab; -webkit-user-select: none; user-select: none; -webkit-tap-highlight-color: transparent; }
.rr-ticket-strip.rr-ticket-grab.is-held { cursor: grabbing; }
.rr-ticket-strip.rr-ticket-grab:focus-visible { outline: 3px solid #f2c230; outline-offset: 3px; }
.rr-ticket-strip { position: absolute; left: 0; top: 0; width: ${TW}px; display: flex; flex-direction: column; transition: transform 170ms ease-out; will-change: transform;
  -webkit-perspective: 900px; perspective: 900px; -webkit-perspective-origin: 50% 110px; perspective-origin: 50% 110px; }
.rr-ticket-node { position: relative; flex: none; width: ${TW}px; height: ${TH}px; -webkit-transform-style: preserve-3d; transform-style: preserve-3d; -webkit-transform-origin: 50% 0; transform-origin: 50% 0; }
.rr-ticket-node > .rr-ticket-node { position: absolute; left: 0; top: ${TH}px; }
.rr-ticket-sheet { position: absolute; left: 0; top: 0; width: ${TW}px; height: ${TH}px; overflow: hidden; box-shadow: inset 0 1px 0 rgba(60, 40, 10, 0.25);
  -webkit-backface-visibility: hidden; backface-visibility: hidden;
  -webkit-mask-image: ${NOTCH_BOTTOM}; mask-image: ${NOTCH_BOTTOM}; -webkit-mask-composite: source-in; mask-composite: intersect; }
.rr-ticket-sheet::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 9px; background-image: radial-gradient(circle at 50% 50%, rgba(40, 28, 12, 0.6) 1.5px, rgba(40, 28, 12, 0) 2.1px); background-size: 7px 9px; }
.rr-ticket-sheet.is-back { -webkit-transform: rotateX(180deg); transform: rotateX(180deg); -webkit-mask-image: ${NOTCH_TOP}; mask-image: ${NOTCH_TOP};
  background-color: #dccd9a;
  background-image: radial-gradient(ellipse 60px 40px at 30% 30%, rgba(255, 244, 205, 0.4), transparent 70%), radial-gradient(ellipse 60px 60px at 70% 75%, rgba(170, 135, 70, 0.25), transparent 70%), repeating-linear-gradient(90deg, rgba(120, 90, 40, 0.05) 0 2px, rgba(0, 0, 0, 0) 2px 6px); }
.rr-ticket-sheet.is-back::after { top: 0; bottom: auto; }
.rr-ticket-edges { position: absolute; left: 0; top: 0; width: ${TW}px; height: ${TH}px; box-sizing: border-box; border-radius: 1px; background: #d8c88f; opacity: 0; transition: opacity 200ms linear; -webkit-transform: translateZ(-1px); transform: translateZ(-1px); pointer-events: none; }
.rr-ticket-node.is-bundle > .rr-ticket-edges { opacity: 1; }
.rr-ticket-node.is-single { animation: rr-ticket-squeeze ${FOLD_SINGLE_MS}ms ease-in-out; }
@keyframes rr-ticket-squeeze { 0% { transform: scale(1); } 45% { transform: scale(0.93, 0.97); } 100% { transform: scale(1); } }
.rr-ticket-face { position: absolute; left: 0; top: 0; width: 200px; height: ${TW}px; box-sizing: border-box; transform-origin: 0 0; transform: translateX(${TW}px) rotate(90deg); color: ${INK}; text-transform: uppercase; text-shadow: 0 0 0.5px rgba(29, 26, 22, 0.55);
  background-color: #e9dcae;
  background-image: radial-gradient(ellipse 60px 30px at 20% 25%, rgba(255, 246, 205, 0.5), transparent 70%), radial-gradient(ellipse 70px 34px at 75% 70%, rgba(200, 165, 90, 0.28), transparent 70%), radial-gradient(ellipse 40px 24px at 55% 15%, rgba(190, 150, 80, 0.18), transparent 70%), radial-gradient(ellipse 50px 26px at 10% 85%, rgba(170, 135, 70, 0.2), transparent 70%), linear-gradient(100deg, rgba(150, 110, 40, 0.1), rgba(255, 245, 210, 0.12) 50%, rgba(150, 110, 40, 0.14)); }
.rr-ticket-frame { position: absolute; left: 3px; top: 3px; right: 9px; bottom: 3px; box-sizing: border-box; border: 1px solid ${INK}; display: grid; grid-template-columns: 14px 1fr 14px; }
.rr-ticket-stub { position: relative; overflow: hidden; }
.rr-ticket-stub.is-left { border-right: 1px solid ${INK}; }
.rr-ticket-stub.is-right { border-left: 1px solid ${INK}; }
.rr-ticket-stub span { position: absolute; left: 50%; top: 50%; white-space: nowrap; line-height: 1; }
.rr-ticket-stub.is-left span { font: 800 8.5px/1 ${GROT}; letter-spacing: 0.1em; transform: translate(-50%, -50%) rotate(-90deg); }
.rr-ticket-stub.is-right span { font: 700 9.5px/1 ${SLAB}; letter-spacing: 0.1em; color: ${RED}; text-shadow: none; transform: translate(-50%, -50%) rotate(-90deg); }
.rr-ticket-body { display: grid; grid-template-rows: 24px 16px 15px 1fr; min-width: 0; }
.rr-ticket-title { display: flex; align-items: center; justify-content: center; margin: 0; padding-left: 0.18em; font: 900 22px/24px ${DECO}; letter-spacing: 0.18em; white-space: nowrap; color: ${INK}; }
@supports ((-webkit-background-clip: text) or (background-clip: text)) {
  .rr-ticket-title { background-image: repeating-linear-gradient(180deg, ${INK} 0 2.4px, rgba(29, 26, 22, 0) 2.4px 3.2px); -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent; text-shadow: none; }
}
.rr-ticket-place { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; font-family: ${GROT}; font-weight: 800; white-space: nowrap; }
.rr-ticket-place b { display: block; font-weight: 800; font-size: 8px; line-height: 9px; letter-spacing: 0.03em; }
.rr-ticket-place i { display: block; font-style: normal; font-weight: 700; font-size: 7px; line-height: 8px; letter-spacing: 0.05em; }
.rr-ticket-band { display: flex; align-items: center; justify-content: center; box-sizing: border-box; border-top: 1px solid ${INK}; border-bottom: 1px solid ${INK}; font: 900 10.5px/1 ${SLAB}; letter-spacing: 0.04em; white-space: nowrap; }
.rr-ticket-worth { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; font: 800 8px/10px ${GROT}; letter-spacing: 0.03em; white-space: nowrap; }
.rr-ticket-count { margin: 0; min-height: 1.1em; text-align: center; font: 700 19px/1.1 var(--serif, Georgia, serif); color: var(--chalk, #f1efe6); }
.rr-ticket-receipt { margin: 0; min-height: 1.2em; text-align: center; font: 15px/1.25 var(--serif, Georgia, serif); color: var(--cream, #f3e6c8); }
.rr-ticket-receipt:empty { display: none; }
@media (prefers-reduced-motion: reduce) {
  .rr-ticket-strip { transition: none; }
  .rr-ticket-sway.rr-ticket-hang { animation: none; }
  .rr-ticket-node.is-single { animation: none; }
  .rr-ticket-edges { transition: none; }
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

function text(tag, cls, str) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.textContent = str;
  return e;
}

function div(cls) {
  const e = document.createElement('div');
  e.className = cls;
  return e;
}

// The front of ticket `k`: the printed face on a notched sheet.
function buildFront(k, title) {
  const t = ticketText(k, title);
  const wrap = div('rr-ticket-sheet');
  const face = div('rr-ticket-face');
  const frame = div('rr-ticket-frame');
  const left = div('rr-ticket-stub is-left');
  left.append(document.createElement('span'));
  left.firstChild.textContent = t.stub;
  const body = div('rr-ticket-body');
  const place = div('rr-ticket-place');
  place.append(text('b', '', t.place[0]), text('i', '', t.place[1]));
  const worth = div('rr-ticket-worth');
  worth.append(text('span', '', t.worth[0]), text('span', '', t.worth[1]));
  body.append(text('p', 'rr-ticket-title', t.title), place, text('div', 'rr-ticket-band', '1 — ' + t.band + ' — 1'), worth);
  const right = div('rr-ticket-stub is-right');
  right.append(document.createElement('span'));
  right.firstChild.textContent = t.serial;
  frame.append(left, body, right);
  face.append(frame);
  wrap.append(face);
  return wrap;
}

// The layered lines along a bundle's bottom and sides: one box-shadow per folded layer, alternate
// layers a little to the right and to the left, each lower than the one above.
function edgeShadows(layers) {
  const out = [];
  for (let i = 1; i <= layers; i++) {
    const x = (i % 2 ? 1 : -1) * (Math.ceil(i / 2) * 1.2 + 0.2);
    out.push(x.toFixed(1) + 'px ' + (i * 1.9).toFixed(1) + 'px 0 0 ' + (i % 2 ? '#b39a58' : '#d6c68b'));
  }
  return out.join(', ');
}

export function createTicketStrip({ title = HOUSE_TITLE } = {}) {
  addStylesOnce();
  const el = div('rr-ticket-printer');
  const slot = div('rr-ticket-slot');
  const chute = div('rr-ticket-chute');
  const sway = div('rr-ticket-sway');
  const strip = div('rr-ticket-strip');
  sway.append(strip);
  chute.append(sway);
  el.append(chute, slot);
  const label = document.createElement('p');
  label.className = 'rr-ticket-count';
  const receipt = document.createElement('p');
  receipt.className = 'rr-ticket-receipt';

  let timers = [];
  let gone = false;
  let isPrinted = false; // the last ticket is out
  let isTorn = false; // onTear has fired
  let folding = false;
  let isFolded = false; // the fold is over and onFolded has been called
  let grabbable = false;
  let total = 0; // the count of the current print
  let drag = null; // { id, x0, y0, t0, tx, ty, angle, dir, fx, fy }
  let lastOpts = null;
  let nodes = []; // the ticket nodes, nodes[0] the top one (the one nearest the slot), each the next one's parent
  let built = 0; // how many are in `nodes`

  function stopTimers() {
    for (const id of timers) clearTimeout(id);
    timers = [];
  }

  function setGrab(on) {
    grabbable = on;
    strip.classList.toggle('rr-ticket-grab', on);
    if (on) {
      strip.setAttribute('role', 'button');
      strip.setAttribute('tabindex', '0');
      strip.setAttribute('aria-label', 'Tear off the tickets');
    } else {
      strip.removeAttribute('role');
      strip.removeAttribute('tabindex');
      strip.removeAttribute('aria-label');
      strip.classList.remove('is-held');
    }
  }

  function clear() {
    stopTimers();
    drag = null;
    isPrinted = false;
    isTorn = false;
    folding = false;
    isFolded = false;
    total = 0;
    nodes = [];
    built = 0;
    lastOpts = null;
    setGrab(false);
    chute.classList.remove('rr-ticket-loose');
    sway.classList.remove('rr-ticket-hang');
    sway.style.transition = '';
    sway.style.transform = '';
    sway.style.opacity = '';
    strip.textContent = '';
    strip.style.transform = '';
    strip.style.transition = '';
    label.textContent = '';
    receipt.textContent = '';
    el.removeAttribute('aria-label');
  }

  // The printer's slot, in client pixels: the point the strip swings about.
  function pivot() {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top };
  }

  // +1 when the strip hangs down the screen, -1 when a parent turns it 180° (pass and play: the
  // card faces the player at the top edge), so a finger's pull reads the same way for either.
  function hangSign() {
    try {
      const r = strip.getBoundingClientRect();
      return r.height > 0 && r.top + r.height / 2 < pivot().y ? -1 : 1;
    } catch {
      return 1;
    }
  }

  function swing(px, py, c, sgn = 1) {
    const a = (Math.atan2(-(px - c.x) * sgn, (py - c.y) * sgn) * 180) / Math.PI;
    return Math.max(-MAX_SWING, Math.min(MAX_SWING, a));
  }

  function place() {
    if (!drag) return;
    sway.style.transform = 'translate(' + drag.tx + 'px, ' + drag.ty + 'px) rotate(' + drag.angle + 'deg)';
  }

  function hangAgain() {
    drag = null;
    strip.classList.remove('is-held');
    sway.style.transition = 'transform 200ms ease-out';
    sway.style.transform = '';
    timers.push(
      setTimeout(() => {
        sway.style.transition = '';
        if (grabbable && !isTorn) sway.classList.add('rr-ticket-hang');
      }, 220),
    );
  }

  // Cut loose from the slot, once. `at` is the finger (client px) at that moment, or null.
  function tear(opts, at) {
    if (isTorn) return;
    isTorn = true;
    chute.classList.add('rr-ticket-loose');
    if (!drag) drag = { id: null, x0: 0, y0: 0, t0: 0, angle: 0, tx: 0, ty: 0, dir: 1 };
    drag.fx = at ? at.x : 0;
    drag.fy = at ? at.y : 0;
    drag.tx = 0;
    drag.ty = 0;
    try {
      if (opts && typeof opts.onTear === 'function') opts.onTear(total);
    } catch {
      /* a callback problem must not stop the fold */
    }
    label.textContent = tornWording(total);
    el.setAttribute('aria-label', tornWording(total));
  }

  // Is the top ticket really on screen (it has a size, and nothing above is display: none)?
  function onScreen() {
    const root = nodes[0];
    if (!root || el.getClientRects().length === 0) return false;
    const r = root.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function hide() {
    strip.textContent = '';
    nodes = [];
    sway.style.transition = '';
    sway.style.opacity = '0';
  }

  // The bundle is done: tell the card where it lies, then take it off the page (the stack flies
  // its own copy). `rect` is null when the strip is not on screen.
  function finishFold(rect, clone) {
    if (isFolded) return;
    isFolded = true;
    folding = false;
    const opts = lastOpts;
    const count = total;
    hide();
    try {
      if (opts && typeof opts.onFolded === 'function') opts.onFolded({ rect, count, clone: clone || null });
    } catch {
      /* ignore */
    }
  }

  // A copy of the bundle (top sheet and its edge lines) for the stack to fly.
  function bundleClone() {
    try {
      const root = nodes[0];
      if (!root) return null;
      const wrap = div('rr-ticket-clone');
      wrap.style.cssText = 'position:relative;width:' + TW + 'px;height:' + TH + 'px;-webkit-transform-style:flat;transform-style:flat;';
      for (const ch of root.children) {
        if (ch.classList.contains('rr-ticket-sheet') && !ch.classList.contains('is-back')) wrap.append(ch.cloneNode(true));
        else if (ch.classList.contains('rr-ticket-edges')) {
          const e = ch.cloneNode(true);
          e.style.opacity = '1';
          e.style.transform = 'none';
          wrap.prepend(e);
        }
      }
      return wrap;
    } catch {
      return null;
    }
  }

  // Let go of a torn strip: fold it up. Callable once.
  function foldUp() {
    if (folding || isFolded) return;
    folding = true;
    setGrab(false);
    sway.classList.remove('rr-ticket-hang');
    drag = null;
    const opts = lastOpts;
    const m = nodes.length;
    if (m === 0 || !onScreen()) {
      finishFold(null, null);
      return;
    }
    try {
      if (opts && typeof opts.onFold === 'function') opts.onFold();
    } catch {
      /* ignore */
    }
    const root = nodes[0];
    const settle = (ms) =>
      timers.push(
        setTimeout(() => {
          const rect = onScreen() ? sheetRect() : null;
          finishFold(rect, rect ? bundleClone() : null);
        }, ms),
      );
    if (reducedMotion()) {
      for (let j = 1; j < m; j++) nodes[j].style.display = 'none';
      root.classList.add('is-bundle');
      settle(FOLD_REDUCED_MS);
      return;
    }
    if (m === 1) {
      root.classList.add('is-single');
      settle(FOLD_SINGLE_MS);
      return;
    }
    const plan = foldPlan(m);
    // Node j hangs from node j-1 (j = 1 is the one under the top ticket, the last the tip). All
    // swing the same way in their own frame, which in world terms alternates toward and away from
    // the viewer; node j ends a hair behind node j-1 (z in the parent's frame, which is turned
    // over when j-1 is odd).
    for (let j = 1; j < m; j++) {
      const delay = Math.round((m - 1 - j) * plan.stagger);
      nodes[j].style.transition = 'transform ' + plan.swing + 'ms cubic-bezier(0.5, 0.05, 0.35, 1) ' + delay + 'ms';
      nodes[j].style.webkitTransition = nodes[j].style.transition;
    }
    void strip.offsetHeight; // settle the hanging pose so the folds animate from it
    for (let j = 1; j < m; j++) {
      const z = (j - 1) % 2 === 0 ? -LAYER_Z : LAYER_Z;
      nodes[j].style.transform = 'translateZ(' + z + 'px) rotateX(-180deg)';
    }
    // The edge lines fade in over the last of the fold, then the folded layers (now hidden
    // behind the top ticket) are dropped.
    timers.push(setTimeout(() => root.classList.add('is-bundle'), Math.max(0, plan.total - 120)));
    timers.push(
      setTimeout(() => {
        if (nodes[1] && nodes[1].parentNode) nodes[1].parentNode.removeChild(nodes[1]);
        settle(0);
      }, plan.total + 30),
    );
  }

  // The top ticket's client rect (the bundle's face).
  function sheetRect() {
    const root = nodes[0];
    const sheet = root && root.querySelector('.rr-ticket-sheet');
    const r = (sheet || root).getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height, right: r.right, bottom: r.bottom, x: r.left, y: r.top };
  }

  function print(count, opts) {
    if (gone) return;
    clear();
    const n = whole(count);
    total = n;
    const m = Math.min(n, MAX_TICKETS); // ticket elements built
    const onTicket = opts && typeof opts.onTicket === 'function' ? opts.onTicket : null;
    const onPrinted = opts && typeof opts.onPrinted === 'function' ? opts.onPrinted : null;
    lastOpts = opts || null;
    const lines = opts && Array.isArray(opts.lines) ? opts.lines.map((l) => (l && typeof l === 'object' ? l.text : l)).filter((l) => typeof l === 'string' && l) : [];
    receipt.textContent = lines.join(' · ');
    const ready = () => {
      isPrinted = true;
      setGrab(true);
      try {
        if (onPrinted) onPrinted();
      } catch {
        /* ignore */
      }
    };
    const fire = () => {
      try {
        if (onTicket) onTicket();
      } catch {
        /* a sound problem must not stop the printing */
      }
    };
    el.setAttribute('aria-label', countWording(n));
    if (n === 0) {
      label.textContent = countWording(0);
      return;
    }
    // A nest: ticket m (the newest, nearest the slot) is the root; each one below hangs from the
    // perforation of the one above, so they can fold about it. Serial 1 ends at the bottom.
    let parent = null;
    for (let k = m; k >= 1; k--) {
      const node = div('rr-ticket-node');
      if (!parent) node.append(div('rr-ticket-edges'));
      node.append(buildFront(k, title));
      const back = div('rr-ticket-sheet is-back');
      node.append(back);
      if (parent) parent.append(node);
      else strip.append(node);
      nodes.push(node);
      parent = node;
    }
    built = m;
    if (m > 1) nodes[0].firstChild.style.boxShadow = edgeShadows(Math.min(MAX_EDGES, m - 1));
    const offset = (shown) => 'translateY(' + -(m - shown) * TH + 'px)';
    strip.style.transform = offset(0); // wholly above the slot
    void strip.offsetHeight; // settle that position so the first slide animates
    const plan = printPlan(n);
    const hang = () => {
      sway.classList.add('rr-ticket-hang');
      ready();
    };
    if (reducedMotion()) {
      strip.style.transform = offset(m);
      label.textContent = countWording(n);
      plan.times.forEach((ms) => timers.push(setTimeout(fire, ms)));
      ready();
      return;
    }
    plan.times.forEach((ms, i) => {
      timers.push(
        setTimeout(() => {
          strip.style.transform = offset(Math.min(i + 1, m));
          label.textContent = countWording(i + 1);
          fire();
        }, ms),
      );
    });
    timers.push(setTimeout(hang, plan.total + 120));
  }

  // Whatever state the strip is in, finish it: the rest printed at once, torn off, folded, and
  // onFolded called. True if it did anything.
  function collect() {
    if (gone || folding || isFolded || total === 0 || built === 0) return false;
    stopTimers();
    if (!isPrinted) {
      strip.style.transition = 'none';
      strip.style.transform = 'translateY(0px)';
      label.textContent = countWording(total);
      isPrinted = true;
    }
    sway.classList.remove('rr-ticket-hang');
    tear(lastOpts, null);
    foldUp();
    return true;
  }

  strip.addEventListener('pointerdown', (e) => {
    if (!grabbable || isTorn || folding || drag) return;
    if (e.button !== undefined && e.button > 0) return;
    e.preventDefault();
    try {
      strip.setPointerCapture(e.pointerId);
    } catch {
      /* not capturable: moves still arrive while over the strip */
    }
    sway.classList.remove('rr-ticket-hang');
    sway.style.transition = '';
    sway.style.transform = 'rotate(0.5deg)';
    strip.classList.add('is-held');
    drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: Date.now(), angle: 0, tx: 0, ty: 0, dir: 1, fx: 0, fy: 0, sgn: hangSign() };
  });
  strip.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id || folding) return;
    if (!isTorn) {
      drag.angle = swing(e.clientX, e.clientY, pivot(), drag.sgn || 1);
      drag.dir = drag.angle < 0 ? -1 : 1;
      place();
      if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) >= TEAR_PX) tear(lastOpts, { x: e.clientX, y: e.clientY });
    } else {
      drag.tx = ((e.clientX - drag.fx) * (drag.sgn || 1)) / SCALE;
      drag.ty = ((e.clientY - drag.fy) * (drag.sgn || 1)) / SCALE;
      place();
    }
  });
  const lift = (e, cancelled) => {
    if (!drag || e.pointerId !== drag.id || folding) return;
    if (isTorn) {
      foldUp();
      return;
    }
    const tap = !cancelled && Date.now() - drag.t0 <= TAP_MS && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < TAP_PX;
    if (tap) {
      tear(lastOpts, null);
      foldUp();
    } else hangAgain();
  };
  strip.addEventListener('pointerup', (e) => lift(e, false));
  strip.addEventListener('pointercancel', (e) => lift(e, true));
  strip.addEventListener('keydown', (e) => {
    if (!grabbable || isTorn || folding) return;
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault();
      tear(lastOpts, null);
      foldUp();
    }
  });

  function dispose() {
    gone = true;
    clear();
    if (el.parentNode) el.parentNode.removeChild(el);
    if (label.parentNode) label.parentNode.removeChild(label);
    if (receipt.parentNode) receipt.parentNode.removeChild(receipt);
  }

  return {
    el,
    label,
    receipt,
    print,
    clear,
    collect,
    dispose,
    get count() {
      return total;
    },
    get torn() {
      return isTorn;
    },
    get printed() {
      return isPrinted;
    },
    get folded() {
      return isFolded;
    },
  };
}
