// The ticket strip on a result card: a printer slot on the card's bottom edge, and the tickets
// (old buff paper prize tickets, drawn in CSS) feeding down out of it short side first, hanging
// over the game and swaying a little when the last one is out. Tear it off (tap, pull, or
// Enter/Space) and let go: the strip folds up at its perforations like a concertina (3D, the
// tickets alternately folding toward and away from you) and ends as a pleated block (a small
// canvas drawn with fanfold.js's paintPile, seen slightly from above), and then tells the card
// where the block is (onFolded, with a canvas copy of it) so the corner stack can catch it. DOM
// and CSS (and two small canvases); the styles are added to the page once, the first time a strip
// is made. Nothing is stored. The ticket's paper colours come from fanfold.js (PAPERS).
//
// Floor mode (Skee Ball's machine front): strip.setFloor(px) makes the strip hang at most px from
// the slot; the tickets after that topple onto a floor pile under the slot (a canvas inside
// strip.el, centred on the slot, its base px below it), and a tear takes both together.
//
//   const strip = createTicketStrip({ title: 'REC ROOM', paper: 'buff' });
//   card.classList.add('alley-over-card');
//   card.append(strip.label, strip.receipt, strip.el);
//   strip.print(7, { lines: ['6 for 187 points'], onTicket, onTear, onFold, onFolded: ({ rect, count, clone }) => {} });
//   strip.setFloor(300);  strip.setFloor(null);   // floor mode on / off
//   strip.collect();  strip.clear();  strip.dispose();
//   strip.count  strip.torn  strip.printed  strip.folded
//
// The pure parts (timing plan, wording, ticket lettering) are exported so they can be tested
// under node. This module touches `document` only inside functions.

import { paintPile, pileBox, paperOf } from './fanfold.js';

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
const BLOCK_SIZE = 250; // px, the long side of one ticket as drawn in the folded block
const BLOCK_PAD = 6; // px of canvas margin around a drawn pile (pileBox includes its shadow)
const FLOOR_PAD_X = 6;
const FLOOR_PAD_Y = 6;
const FLOOR_SIZE = 160; // px, the long side of one ticket in the floor pile
const FLOOR_LOOSE = 3; // the newest this many floor tickets loop loosely
const DROP_MS = 230; // a ticket toppling onto the floor pile
const SIDE_HALF = 320; // px each way from the slot that a side-on floor (bunch, slump) may spread
const ARCH_MS = 420; // a newly landed ticket arches up and settles over this long
const FLOP_MS = 380; // a new loop of the slump flops over this long
const STYLES = ['pile', 'bunch', 'slump'];
const HOLE_R = 4.8; // px, radius of the punched hole on every perforation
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
const INK = '#1d1a16'; // the default ink; a paper brings its own (var --rr-ink)
const RED = '#b3302a';
const SLAB = "'Rockwell', 'American Typewriter', 'Courier New', serif";
const GROT = "'Avenir Next Condensed', 'Helvetica Neue', Arial, sans-serif";
const DECO = "'Futura-CondensedExtraBold', 'Futura', 'Avenir Next Condensed', 'Arial Narrow', sans-serif";

// The perforation notches, as a mask. Front sheets have them along the bottom edge; the back of
// a sheet, which is drawn upside down, along its top edge (the same physical edge).
const NOTCH_BOTTOM = `radial-gradient(circle at 0 calc(100% - 4.5px), transparent 4px, #000 4.5px), radial-gradient(circle at 100% calc(100% - 4.5px), transparent 4px, #000 4.5px)`;
const NOTCH_TOP = `radial-gradient(circle at 0 4.5px, transparent 4px, #000 4.5px), radial-gradient(circle at 100% 4.5px, transparent 4px, #000 4.5px)`;
// The punched hole on the perforation, centred across the ticket: half of it is cut from this
// sheet's top edge, half from its bottom edge (the next sheet's top is the other half of the one
// below). A mask, so the background shows through.
const HOLES = `radial-gradient(circle at 50% 0, transparent ${HOLE_R}px, #000 ${HOLE_R + 0.6}px), radial-gradient(circle at 50% 100%, transparent ${HOLE_R}px, #000 ${HOLE_R + 0.6}px)`;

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
  -webkit-mask-image: ${NOTCH_BOTTOM}, ${HOLES}; mask-image: ${NOTCH_BOTTOM}, ${HOLES}; -webkit-mask-composite: source-in; mask-composite: intersect; }
.rr-ticket-sheet::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 9px; background-image: radial-gradient(circle at 50% 50%, rgba(40, 28, 12, 0.6) 1.5px, rgba(40, 28, 12, 0) 2.1px); background-size: 7px 9px; }
.rr-ticket-sheet.is-back { -webkit-transform: rotateX(180deg); transform: rotateX(180deg); -webkit-mask-image: ${NOTCH_TOP}, ${HOLES}; mask-image: ${NOTCH_TOP}, ${HOLES};
  background-color: var(--rr-face-dark, #dccd9a);
  background-image: radial-gradient(ellipse 60px 40px at 30% 30%, rgba(255, 244, 205, 0.4), transparent 70%), radial-gradient(ellipse 60px 60px at 70% 75%, rgba(170, 135, 70, 0.25), transparent 70%), repeating-linear-gradient(90deg, rgba(120, 90, 40, 0.05) 0 2px, rgba(0, 0, 0, 0) 2px 6px); }
.rr-ticket-sheet.is-back::after { top: 0; bottom: auto; }
/* the folded block and the floor pile are canvases (fanfold.js's paintPile) */
.rr-ticket-block, .rr-ticket-floor { position: absolute; pointer-events: none; }
.rr-ticket-block { left: 0; top: 0; opacity: 0; transition: opacity 200ms ease-out; }
.rr-ticket-floor { z-index: 0; transform-origin: 50% 50%; }
.rr-ticket-cell { position: absolute; left: 0; width: ${TW}px; height: ${TH}px; transform-origin: 50% 0; }
.rr-ticket-node.is-single { animation: rr-ticket-squeeze ${FOLD_SINGLE_MS}ms ease-in-out; }
@keyframes rr-ticket-squeeze { 0% { transform: scale(1); } 45% { transform: scale(0.93, 0.97); } 100% { transform: scale(1); } }
.rr-ticket-face { position: absolute; left: 0; top: 0; width: 200px; height: ${TW}px; box-sizing: border-box; transform-origin: 0 0; transform: translateX(${TW}px) rotate(90deg); color: var(--rr-ink, ${INK}); text-transform: uppercase; text-shadow: 0 0 0.5px rgba(29, 26, 22, 0.55);
  background-color: var(--rr-face, #e9dcae);
  background-image: radial-gradient(ellipse 60px 30px at 20% 25%, rgba(255, 246, 205, 0.5), transparent 70%), radial-gradient(ellipse 70px 34px at 75% 70%, rgba(200, 165, 90, 0.28), transparent 70%), radial-gradient(ellipse 40px 24px at 55% 15%, rgba(190, 150, 80, 0.18), transparent 70%), radial-gradient(ellipse 50px 26px at 10% 85%, rgba(170, 135, 70, 0.2), transparent 70%), linear-gradient(100deg, rgba(150, 110, 40, 0.1), rgba(255, 245, 210, 0.12) 50%, rgba(150, 110, 40, 0.14)); }
.rr-ticket-frame { position: absolute; left: 6px; top: 3px; right: 9px; bottom: 3px; box-sizing: border-box; border: 1px solid var(--rr-ink, ${INK}); display: grid; grid-template-columns: 14px 1fr 14px; }
.rr-ticket-stub { position: relative; overflow: hidden; }
.rr-ticket-stub.is-left { border-right: 1px solid var(--rr-ink, ${INK}); }
.rr-ticket-stub.is-right { border-left: 1px solid var(--rr-ink, ${INK}); }
.rr-ticket-stub span { position: absolute; left: 50%; top: 50%; white-space: nowrap; line-height: 1; }
.rr-ticket-stub.is-left span { font: 800 8.5px/1 ${GROT}; letter-spacing: 0.1em; transform: translate(-50%, -50%) rotate(-90deg); }
.rr-ticket-stub.is-right span { font: 700 9.5px/1 ${SLAB}; letter-spacing: 0.1em; color: var(--rr-serial, ${RED}); text-shadow: none; transform: translate(-50%, -50%) rotate(-90deg); }
.rr-ticket-body { display: grid; grid-template-rows: 24px 16px 15px 1fr; min-width: 0; }
.rr-ticket-title { display: flex; align-items: center; justify-content: center; margin: 0; padding-left: 0.18em; font: 900 22px/24px ${DECO}; letter-spacing: 0.18em; white-space: nowrap; color: var(--rr-ink, ${INK}); }
@supports ((-webkit-background-clip: text) or (background-clip: text)) {
  .rr-ticket-title { background-image: repeating-linear-gradient(180deg, var(--rr-ink, ${INK}) 0 2.4px, rgba(29, 26, 22, 0) 2.4px 3.2px); -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent; text-shadow: none; }
}
.rr-ticket-place { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; font-family: ${GROT}; font-weight: 800; white-space: nowrap; }
.rr-ticket-place b { display: block; font-weight: 800; font-size: 8px; line-height: 9px; letter-spacing: 0.03em; }
.rr-ticket-place i { display: block; font-style: normal; font-weight: 700; font-size: 7px; line-height: 8px; letter-spacing: 0.05em; }
.rr-ticket-band { display: flex; align-items: center; justify-content: center; box-sizing: border-box; border-top: 1px solid var(--rr-ink, ${INK}); border-bottom: 1px solid var(--rr-ink, ${INK}); font: 900 10.5px/1 ${SLAB}; letter-spacing: 0.04em; white-space: nowrap; }
.rr-ticket-worth { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; font: 800 8px/10px ${GROT}; letter-spacing: 0.03em; white-space: nowrap; }
.rr-ticket-count { margin: 0; min-height: 1.1em; text-align: center; font: 700 19px/1.1 var(--serif, Georgia, serif); color: var(--chalk, #f1efe6); }
.rr-ticket-receipt { margin: 0; min-height: 1.2em; text-align: center; font: 15px/1.25 var(--serif, Georgia, serif); color: var(--cream, #f3e6c8); }
.rr-ticket-receipt:empty { display: none; }
@media (prefers-reduced-motion: reduce) {
  .rr-ticket-strip { transition: none; }
  .rr-ticket-sway.rr-ticket-hang { animation: none; }
  .rr-ticket-node.is-single { animation: none; }
  .rr-ticket-block { transition: none; }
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

// The colour of the serial on a paper (a PAPERS entry from fanfold.js): its accent, a red on the
// buff and green papers and a dark red on the pink and orange ones, where plain red would not read.
export function serialInk(pal) {
  return (pal && pal.accent) || RED;
}

function dpr() {
  try {
    return Math.min(3, Math.max(1, Number(window.devicePixelRatio) || 1));
  } catch {
    return 1;
  }
}

// A canvas of `w` by `h` CSS px, backed at the device pixel ratio, its context scaled to CSS px.
function makeCanvas(w, h) {
  const d = dpr();
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w * d));
  c.height = Math.max(1, Math.ceil(h * d));
  c.style.width = w + 'px';
  c.style.height = h + 'px';
  const ctx = c.getContext('2d');
  if (ctx) ctx.setTransform(d, 0, 0, d, 0, 0);
  return { c, ctx, d, w, h };
}

export function createTicketStrip({ title = HOUSE_TITLE, paper = 'buff' } = {}) {
  addStylesOnce();
  const pal = paperOf(paper);
  const el = div('rr-ticket-printer');
  for (const [k, v] of [
    ['--rr-face', pal.face],
    ['--rr-face-dark', pal.faceDark],
    ['--rr-edge', pal.edge],
    ['--rr-ink', pal.ink],
    ['--rr-serial', serialInk(pal)],
  ]) {
    if (v) el.style.setProperty(k, v);
  }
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
  let built = 0; // how many are in `nodes` (or hang in floor mode)
  let blockCv = null; // the folded block's canvas (in `sway`)
  // Floor mode
  let floorPx = null; // set by setFloor: slot to floor, px
  let floorOn = false; // this print is in floor mode
  let floorAt = 0; // the floor depth this print uses
  let floorH = 0; // tickets that may hang
  let floorTotal = 0; // tickets that end on the floor in this print
  let floorLaid = 0; // tickets laid on the floor so far
  let floorCv = null; // { c, ctx, d, w, h, bx, by }
  let floorStyle = 'pile'; // set by setFloor: 'pile' | 'bunch' | 'slump'
  let floorStyleUsed = 'pile'; // this print's
  let laidAt = []; // side-on styles: when each floor ticket landed (ms), oldest first
  let raf = 0;
  let clipBottom = 0;
  let lastClip = '';
  let floorSeed = 1;
  let seedCounter = 0;
  let chain = []; // floor mode, the hanging tickets, newest first: { k, cell }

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

  function dropCanvases() {
    if (raf) {
      try {
        cancelAnimationFrame(raf);
      } catch {
        /* ignore */
      }
      raf = 0;
    }
    if (blockCv && blockCv.c.parentNode) blockCv.c.parentNode.removeChild(blockCv.c);
    blockCv = null;
    if (floorCv && floorCv.c.parentNode) floorCv.c.parentNode.removeChild(floorCv.c);
    floorCv = null;
  }

  // Empties everything, the floor pile too. (The floor setting itself stays.)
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
    chain = [];
    floorOn = false;
    floorTotal = 0;
    floorLaid = 0;
    lastOpts = null;
    dropCanvases();
    setGrab(false);
    chute.classList.remove('rr-ticket-loose');
    chute.style.clipPath = '';
    chute.style.webkitClipPath = '';
    lastClip = '';
    laidAt = [];
    sway.classList.remove('rr-ticket-hang');
    sway.style.transition = '';
    sway.style.transform = '';
    sway.style.opacity = '';
    strip.textContent = '';
    strip.style.transform = '';
    strip.style.transition = '';
    strip.style.height = '';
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
    if (floorOn && floorStyleUsed !== 'pile') clipChute(true);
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
    chain = [];
    dropCanvases();
    sway.style.transition = '';
    sway.style.opacity = '0';
  }

  // The block is done: tell the card where it lies, then take it off the page (the stack flies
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

  // ---- the pleated block ------------------------------------------------------------------

  // Draws the block of `n` tickets on a canvas of its own, in `sway`, over the top ticket. The
  // canvas is sized in `sway` units (the chute scales them by SCALE) so it shows at its CSS px size.
  function makeBlock(n) {
    try {
      const spec = { size: BLOCK_SIZE, runs: [{ paper, n }], loose: 0, packed: 1 };
      const box = pileBox(spec);
      const w = Math.ceil(box.right - box.left) + BLOCK_PAD * 2;
      const h = Math.ceil(box.bottom - box.top) + BLOCK_PAD * 2;
      const cv = makeCanvas(w, h);
      if (!cv.ctx) return null;
      paintPile(cv.ctx, { ...spec, x: BLOCK_PAD - box.left, y: BLOCK_PAD - box.top, seed: 11 });
      cv.c.className = 'rr-ticket-block';
      cv.c.style.width = w / SCALE + 'px';
      cv.c.style.height = h / SCALE + 'px';
      cv.c.style.left = TW / 2 - w / SCALE / 2 + 'px';
      cv.c.style.top = TH / 2 - h / SCALE / 2 + 'px';
      sway.append(cv.c);
      blockCv = cv;
      return cv;
    } catch {
      return null;
    }
  }

  // A fresh canvas copy of the block the receiver may keep (CSS size = its size on screen).
  function blockClone() {
    try {
      if (!blockCv) return null;
      const c = document.createElement('canvas');
      c.width = blockCv.c.width;
      c.height = blockCv.c.height;
      c.style.width = blockCv.w + 'px';
      c.style.height = blockCv.h + 'px';
      c.className = 'rr-ticket-clone';
      const ctx = c.getContext('2d');
      if (ctx) ctx.drawImage(blockCv.c, 0, 0);
      return c;
    } catch {
      return null;
    }
  }

  function blockRect() {
    const r = (blockCv ? blockCv.c : nodes[0]).getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height, right: r.right, bottom: r.bottom, x: r.left, y: r.top };
  }

  // ---- building tickets -------------------------------------------------------------------

  // A nest: the first of `ks` (the newest ticket, nearest the slot) is the root; each later one
  // hangs from the perforation of the one above, so they can fold about it.
  function buildNest(ks) {
    nodes = [];
    let parent = null;
    for (const k of ks) {
      const node = div('rr-ticket-node');
      node.append(buildFront(k, title));
      node.append(div('rr-ticket-sheet is-back'));
      if (parent) parent.append(node);
      else strip.append(node);
      nodes.push(node);
      parent = node;
    }
  }

  // Floor mode: the flat hanging tickets become the nest, in the very same pose.
  function toNest() {
    if (!floorOn || nodes.length) return;
    const ks = chain.map((c) => c.k);
    chain = [];
    strip.textContent = '';
    strip.style.height = '';
    strip.style.transition = 'none';
    strip.style.transform = 'translateY(0px)';
    buildNest(ks);
    void strip.offsetHeight;
    strip.style.transition = '';
  }

  // ---- the floor pile ---------------------------------------------------------------------

  function floorSpec(n) {
    return { size: FLOOR_SIZE, runs: [{ paper, n }], loose: Math.min(FLOOR_LOOSE, n), packed: 0.45 };
  }

  // A canvas for the pile this print will end with, centred under the slot, its base on the floor.
  // Side-on styles: nothing may draw below the floor, so the chute is clipped there (and above
  // the slot until the strip is torn).
  function clipChute(released) {
    clipBottom = floorAt;
    clipChuteAt(clipBottom, released);
  }

  function clipChuteAt(y, released) {
    const rel = released === undefined ? isTorn : released;
    const b = -(Math.max(1, y) / SCALE - 1);
    const v = 'inset(' + (rel ? '-9000px' : '0') + ' -60px ' + b.toFixed(1) + 'px -60px)';
    if (v === lastClip) return;
    lastClip = v;
    chute.style.clipPath = v;
    chute.style.webkitClipPath = v;
  }

  // The canvas of a side-on floor: SIDE_HALF each way from the slot, its bottom exactly on the floor.
  function ensureSide() {
    if (floorCv && floorCv.c.parentNode) floorCv.c.parentNode.removeChild(floorCv.c);
    floorCv = null;
    const want = floorStyleUsed === 'bunch' ? 0.4 * floorAt + 100 : 250;
    const h = Math.max(60, Math.min(Math.ceil(floorAt), Math.ceil(want)));
    const cv = makeCanvas(SIDE_HALF * 2, h);
    if (!cv.ctx) return;
    cv.bx = SIDE_HALF;
    cv.by = h;
    cv.c.className = 'rr-ticket-floor';
    cv.c.style.zIndex = '1'; // over the hanging strip: the strip feeds into it
    floorCv = cv;
    el.insertBefore(cv.c, slot);
    placeFloor();
  }

  function ensureFloor(finalCount) {
    if (floorStyleUsed !== 'pile') {
      ensureSide();
      return;
    }
    if (floorCv && floorCv.c.parentNode) floorCv.c.parentNode.removeChild(floorCv.c);
    floorCv = null;
    if (finalCount <= 0) return;
    const box = pileBox(floorSpec(finalCount));
    const w = Math.ceil(box.right - box.left) + FLOOR_PAD_X * 2;
    const h = Math.ceil(box.bottom - box.top) + FLOOR_PAD_Y * 2;
    const cv = makeCanvas(w, h);
    if (!cv.ctx) return;
    cv.bx = FLOOR_PAD_X - box.left;
    cv.by = FLOOR_PAD_Y - box.top;
    cv.c.className = 'rr-ticket-floor';
    floorCv = cv;
    el.insertBefore(cv.c, el.firstChild);
    placeFloor();
  }

  // The pile's base sits `floorAt` px below the slot, its middle straight under it.
  function placeFloor() {
    if (!floorCv) return;
    floorCv.c.style.left = -floorCv.bx + 'px';
    floorCv.c.style.top = floorAt - floorCv.by + 'px';
  }

  function drawFloor() {
    if (!floorCv) return;
    const { ctx, w, h } = floorCv;
    ctx.clearRect(0, 0, w, h);
    if (floorLaid <= 0) return;
    if (floorStyleUsed !== 'pile') {
      try {
        drawSide(ctx, floorCv, performance.now());
      } catch {
        /* a drawing problem must not stop the printing */
      }
      kick();
      return;
    }
    try {
      paintPile(ctx, { ...floorSpec(floorLaid), x: floorCv.bx, y: floorCv.by, seed: floorSeed });
    } catch {
      /* a drawing problem must not stop the printing */
    }
  }

  // ---- floors seen from the front: bunch and slump ------------------------------------------
  // Everything here is drawn at the hanging ticket's own size (TW * SCALE wide, TH * SCALE long).

  const WT = TW * SCALE; // a ticket's width on screen
  const ease = (t) => {
    const x = Math.max(0, Math.min(1, t));
    return x * x * (3 - 2 * x);
  };
  const hr = (i, k) => {
    const x = Math.sin(i * 127.1 + k * 311.7 + floorSeed * 17.3) * 43758.5453;
    return x - Math.floor(x);
  };
  const rgb3 = (hex) => {
    const str = String(hex || '');
    const m = /^#([0-9a-f]{6})/i.exec(str);
    if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
    const q = /rgb\((\d+),(\d+),(\d+)\)/.exec(str);
    return q ? [+q[1], +q[2], +q[3]] : [200, 190, 150];
  };
  // hex `a` mixed toward hex `b` by t (0..1), as an rgb() string
  const mix = (a, b, t) => {
    const x = rgb3(a);
    const y = rgb3(b);
    return 'rgb(' + x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(',') + ')';
  };
  const darker = (hex, f) => 'rgb(' + rgb3(hex).map((v) => Math.round(v * f)).join(',') + ')';

  // The hole punched on a perforation, with the scalloped notch at each end of the crease.
  function crease(ctx, x0, x1, y, ym) {
    ctx.fillStyle = darker(pal.ink, 0.9);
    ctx.beginPath();
    ctx.arc(ym, y, 2.7, 0, 6.3);
    ctx.fill();
    ctx.fillStyle = darker(pal.edge, 0.55);
    for (const x of [x0, x1]) {
      ctx.beginPath();
      ctx.arc(x, y, 2.3, 0, 6.3);
      ctx.fill();
    }
  }

  // One squashed ticket seen from the front: a band `h` tall, `bulge` px of paper arching at the
  // top, tipped up toward us (`lit`, with its print) or turned away (shaded, blank back).
  function pleat(ctx, lx, yb, h, lit, i, bulge) {
    const jx = (hr(i, 11) - 0.5) * 8;
    const tz = (hr(i, 12) - 0.5) * 3.4;
    const l = lx + jx - WT / 2;
    const r = lx + jx + WT / 2;
    const yt = yb - h;
    ctx.beginPath();
    ctx.moveTo(l, yb + tz);
    ctx.quadraticCurveTo(lx + jx, yb + tz * 0.5 + 2.2, r, yb - tz);
    ctx.lineTo(r, yt - tz);
    ctx.quadraticCurveTo(lx + jx, yt - tz * 0.5 - 2 - bulge, l, yt + tz);
    ctx.closePath();
    const g = ctx.createLinearGradient(0, yt - bulge, 0, yb + 2);
    if (lit) {
      g.addColorStop(0, mix(pal.face, '#ffffff', 0.28));
      g.addColorStop(1, pal.face);
    } else {
      g.addColorStop(0, darker(pal.faceDark, 0.92));
      g.addColorStop(1, pal.faceDark);
    }
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = darker(pal.edge, 0.62);
    ctx.stroke();
    if (lit && h > 6) {
      // squashed print: letters become short strokes, now and then the red serial
      ctx.fillStyle = darker(pal.ink, 1);
      ctx.globalAlpha = 0.78;
      const sh = Math.max(1.6, h * 0.5);
      let x = l + 12;
      while (x < r - 14) {
        const w = 1 + hr(i, 20 + x) * 2.2;
        ctx.fillRect(x, yb - h / 2 - sh / 2, w, sh);
        x += w + 1.6 + hr(i, 40 + x) * 3.4;
      }
      ctx.globalAlpha = 1;
      if (hr(i, 13) < 0.45) {
        ctx.fillStyle = serialInk(pal);
        ctx.fillRect(r - 30, yb - h / 2 - sh * 0.35, 14, sh * 0.7);
      }
    }
    crease(ctx, l + 1, r - 1, yt - tz * 0.3 - bulge * 0.5, lx + jx);
  }

  function drawBunch(ctx, cv, now) {
    const cx = cv.bx;
    const fy = cv.by;
    const n = floorLaid;
    const maxH = 0.4 * floorAt;
    let K = Math.max(4, Math.min(25, Math.floor(maxH / 12)));
    if (Math.ceil(Math.max(floorTotal, n) / K) > 5) K = Math.ceil(Math.max(floorTotal, n) / 5);
    const nc = Math.ceil(n / K);
    const newestFirst = (nc - 1) * K;
    const tShift = now - (laidAt[newestFirst] ?? -1e9);
    const shift = ease(tShift / 420);
    const dist = (r) => (r === 0 ? 0 : 100 + 90 * Math.floor((r - 1) / 2));
    const leanOf = (r) => (r === 0 ? 0.02 : r === 1 ? 0.1 : 0.15);
    let topY = fy;
    for (let r = nc - 1; r >= 0; r--) {
      const ci = nc - 1 - r;
      const from = Math.max(0, ci * K);
      const to = Math.min(n, (ci + 1) * K);
      const side = ci % 2 === 0 ? 1 : -1;
      const d = r === 0 ? 0 : dist(r - 1) + (dist(r) - dist(r - 1)) * shift;
      const ln = r === 0 ? leanOf(0) : leanOf(r - 1) + (leanOf(r) - leanOf(r - 1)) * shift;
      const x0 = cx + side * d;
      const lean = side * ln + (hr(ci, 9) - 0.5) * 0.05;
      // heights of this column's pleats, scaled to fit the column
      const hs = [];
      let sum = 0;
      for (let i = from; i < to; i++) {
        const age = ease((now - (laidAt[i] ?? -1e9)) / 250);
        const base = 8 + hr(i, 1) * 8;
        hs.push(base);
        sum += base;
      }
      const sc = Math.min(1, maxH / Math.max(1, sum));
      ctx.save();
      const piv = x0 + side * (WT / 2);
      ctx.translate(piv, fy);
      ctx.rotate(lean);
      // a soft shadow on the floor under the column
      const sg = ctx.createRadialGradient(-side * WT / 2, 0, 4, -side * WT / 2, 0, WT * 0.75);
      sg.addColorStop(0, 'rgba(0,0,0,0.38)');
      sg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.save();
      ctx.scale(1, 0.14);
      ctx.fillStyle = sg;
      ctx.fillRect(-WT * 1.4, -WT, WT * 2.8, WT * 1.2);
      ctx.restore();
      let y = 0;
      for (let i = from; i < to; i++) {
        const k = i - from;
        const a = ease((now - (laidAt[i] ?? -1e9)) / 250); // 0 just landed .. 1 settled
        const squash = i === n - 1 ? 1 + (1 - a) * 3 : 1;
        const h = hs[k] * sc * squash;
        pleat(ctx, -side * (WT / 2) + (hr(i, 14) - 0.5) * 6 * (1 + k * 0.06) + (i === n - 1 ? (1 - a) * 7 * side : 0), y, Math.max(3.5, h), k % 2 === 0, i, i === n - 1 ? (1 - a) * 9 : 0);
        y -= Math.max(3.5, hs[k] * sc * (i === n - 1 ? 1 + (1 - a) * 1.2 : 1));
      }
      if (r === 0) topY = fy + y * Math.cos(lean) - 3;
      ctx.restore();
    }
    cv.topY = topY;
  }

  function drawSlump(ctx, cv, now) {
    const cx = cv.bx;
    const fy = cv.by;
    const n = floorLaid;
    const f = 0.38; // the floor, seen a little from above, squashes depth
    const hw = WT / 2;
    const G = Math.ceil(n / 3);
    const hm = new Float32Array(Math.ceil(cv.w / 10) + 2);
    const scr = (gx, gz, lift) => [cx + gx, fy - gz * f - lift];
    let start = null; // the newest loop's first point and heading
    const NS = 26;
    const band = (P, lifts, taus, nrm, dark, tk, gi, p) => {
      // P: ground samples [gx, gz]; lifts: height of each; taus: tilt about the centre line
      {
        // the loop's shadow on what is under it
        ctx.fillStyle = 'rgba(20,10,0,0.28)';
        ctx.beginPath();
        for (let j = 0; j < P.length; j++) {
          const a = scr(P[j][0] + nrm[j][0] * hw, P[j][1] + nrm[j][1] * hw, lifts[j] - 3);
          if (j) ctx.lineTo(a[0], a[1] + 3);
          else ctx.moveTo(a[0], a[1] + 3);
        }
        for (let j = P.length - 1; j >= 0; j--) {
          const a = scr(P[j][0] - nrm[j][0] * hw, P[j][1] - nrm[j][1] * hw, lifts[j] - 3);
          ctx.lineTo(a[0], a[1] + 3);
        }
        ctx.closePath();
        ctx.fill();
      }
      for (let j = 1; j < P.length; j++) {
        const q = [P[j - 1], P[j]];
        const e1 = [];
        const e2 = [];
        for (let m = 0; m < 2; m++) {
          const jj = j - 1 + m;
          const nr = nrm[jj];
          const t = taus[jj];
          const ex = Math.sin(t) * hw * 0.5;
          e1.push(scr(q[m][0] + nr[0] * hw * Math.cos(t), q[m][1] + nr[1] * hw * Math.cos(t), lifts[jj] + ex));
          e2.push(scr(q[m][0] - nr[0] * hw * Math.cos(t), q[m][1] - nr[1] * hw * Math.cos(t), lifts[jj] - ex));
        }
        const tm = (taus[j - 1] + taus[j]) / 2;
        const s = Math.max(0, Math.min(1, 0.5 + 0.7 * Math.sin(tm)));
        const occl = 0.8 + 0.2 * Math.min(1, lifts[j] / 30);
        const col = mix(darker(pal.faceDark, 0.82 * occl), mix(pal.face, '#ffffff', 0.12), s);
        ctx.fillStyle = col;
        ctx.strokeStyle = col;
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(e1[0][0], e1[0][1]);
        ctx.lineTo(e1[1][0], e1[1][1]);
        ctx.lineTo(e2[1][0], e2[1][1]);
        ctx.lineTo(e2[0][0], e2[0][1]);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        // edges, darker where the paper turns edge-on
        ctx.strokeStyle = darker(pal.edge, 0.5 + 0.25 * s);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(e1[0][0], e1[0][1]);
        ctx.lineTo(e1[1][0], e1[1][1]);
        ctx.moveTo(e2[0][0], e2[0][1]);
        ctx.lineTo(e2[1][0], e2[1][1]);
        ctx.stroke();
        // print: a dark title line along the middle, a red serial now and then
        const mid = [scr(q[0][0], q[0][1], lifts[j - 1]), scr(q[1][0], q[1][1], lifts[j])];
        const u = j / (P.length - 1);
        const uu = (u * tk) % 1;
        const inTitle = uu > 0.07 && uu < 0.43 || uu > 0.57 && uu < 0.93;
        if (inTitle) {
          ctx.strokeStyle = darker(pal.ink, 1);
          ctx.globalAlpha = 0.72;
          ctx.lineWidth = 2.6 * (0.5 + 0.5 * s);
          ctx.beginPath();
          ctx.moveTo(mid[0][0], mid[0][1]);
          ctx.lineTo(mid[1][0], mid[1][1]);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        let serial = false;
        for (let q2 = 1; q2 <= tk; q2++) if (j === Math.round(((q2 - 0.53) / tk) * (P.length - 1))) serial = true;
        if (serial) {
          ctx.strokeStyle = serialInk(pal);
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          const a1 = scr(q[0][0] + nrm[j][0] * hw * 0.5, q[0][1] + nrm[j][1] * hw * 0.5, lifts[j]);
          ctx.moveTo(a1[0], a1[1]);
          ctx.lineTo(a1[0] + 5, a1[1]);
          ctx.stroke();
        }
      }
    };
    const perf = (P, lifts, nrm, jj) => {
      const nr = nrm[jj];
      const a = scr(P[jj][0] + nr[0] * hw, P[jj][1] + nr[1] * hw, lifts[jj]);
      const b = scr(P[jj][0] - nr[0] * hw, P[jj][1] - nr[1] * hw, lifts[jj]);
      const c = scr(P[jj][0], P[jj][1], lifts[jj]);
      ctx.strokeStyle = darker(pal.edge, 0.6);
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2.5]);
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = darker(pal.ink, 0.9);
      ctx.beginPath();
      ctx.ellipse(c[0], c[1], 3, 2.2, 0, 0, 6.3);
      ctx.fill();
    };
    const spaceW = SIDE_HALF - hw - 8;
    for (let gi = 0; gi < G; gi++) {
      const tk = Math.min(3, n - gi * 3);
      const lastTicket = Math.min(n - 1, gi * 3 + 2);
      const p = ease((now - (laidAt[lastTicket] ?? -1e9)) / FLOP_MS);
      const rr = 96 + hr(gi, 1) * 30;
      const ax = rr * 1.15;
      const az = rr * 0.92;
      const phi = (hr(gi, 3) - 0.5) * 1.3;
      const sd = hr(gi, 4) < 0.5 ? -1 : 1;
      const CX = sd * (55 + hr(gi, 5) * Math.max(10, spaceW - ax - 65));
      const CZ = az + hw * 0.95 + hr(gi, 6) * 30;
      const dirn = hr(gi, 7) < 0.5 ? 1 : -1;
      const span = Math.PI * (0.55 + 0.45 * tk);
      const a0 = hr(gi, 8) * 6.28;
      const lo = Math.max(0, Math.floor((CX + cx - ax) / 10));
      const hi = Math.min(hm.length - 1, Math.ceil((CX + cx + ax) / 10));
      let base = 0;
      for (let b = lo; b <= hi; b++) base = Math.max(base, hm[b]);
      base = Math.min(base, 34);
      for (let b = lo; b <= hi; b++) hm[b] = base + 5;
      const P = [];
      const lifts = [];
      const taus = [];
      const k2 = 1 + hr(gi, 9) * 1.2;
      const ph = hr(gi, 10) * 6.28;
      for (let j = 0; j <= NS; j++) {
        const t = j / NS;
        const an = a0 + dirn * span * t;
        const ex = Math.cos(an) * ax;
        const ez = Math.sin(an) * az;
        P.push([CX + ex * Math.cos(phi) - ez * Math.sin(phi), CZ + ex * Math.sin(phi) + ez * Math.cos(phi)]);
        const tau = 0.6 * Math.sin(6.283 * k2 * t + ph);
        taus.push(tau * (0.45 + 0.55 * p));
        lifts.push(base + Math.max(0, Math.sin(Math.PI * t)) * 6 * (0.5 + hr(gi, 11)) + (1 - p) * 38 * Math.sin(Math.PI * Math.min(1, t * 1.4)));
      }
      const nrm = P.map((pt, j) => {
        const a = P[Math.max(0, j - 1)];
        const b = P[Math.min(NS, j + 1)];
        const tx = b[0] - a[0];
        const tz = b[1] - a[1];
        const l = Math.hypot(tx, tz) || 1;
        return [-tz / l, tx / l];
      });
      band(P, lifts, taus, nrm, null, tk, gi, p);
      for (let q2 = 1; q2 <= tk; q2++) perf(P, lifts, nrm, Math.min(NS, Math.round((NS * q2) / tk)));
      if (gi === G - 1) {
        const t0 = [P[1][0] - P[0][0], P[1][1] - P[0][1]];
        start = { x: P[0][0], z: P[0][1], lift: lifts[0], tx: t0[0], tz: t0[1] };
      }
    }
    // the end of the strip slides off sideways: a short tongue of paper from under the strip to the newest loop
    if (start) {
      const B = [0, hw + 6];
      const c = [start.x * 0.5, hw + 6 + (start.z - hw - 6) * 0.1];
      const P = [];
      const nrm = [];
      const lifts = [];
      const taus = [];
      const M = 14;
      for (let j = 0; j <= M; j++) {
        const t = j / M;
        const u = 1 - t;
        P.push([u * u * B[0] + 2 * u * t * c[0] + t * t * start.x, u * u * B[1] + 2 * u * t * c[1] + t * t * start.z]);
        lifts.push(start.lift * t);
        taus.push(0.35 * Math.sin(3.1 * t) + 0.2);
      }
      for (let j = 0; j <= M; j++) {
        const a = P[Math.max(0, j - 1)];
        const b = P[Math.min(M, j + 1)];
        const tx = b[0] - a[0];
        const tz = b[1] - a[1];
        const l = Math.hypot(tx, tz) || 1;
        nrm.push([-tz / l, tx / l]);
      }
      band(P, lifts, taus, nrm, null, 1, 99, 1);
    }
  }

  function drawSide(ctx, cv, now) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, cv.w, cv.by); // never below the floor
    ctx.clip();
    if (floorStyleUsed === 'bunch') {
      drawBunch(ctx, cv, now);
      // the strip ends in the top of the newest column
      const y = floorAt - cv.h + (cv.topY ?? cv.by) + 4;
      clipChuteAt(y);
    } else {
      drawSlump(ctx, cv, now);
    }
    ctx.restore();
  }

  // Redraw every frame while anything is still settling.
  function kick() {
    if (raf || floorStyleUsed === 'pile' || !floorCv || typeof requestAnimationFrame !== 'function') return;
    const frame = () => {
      raf = 0;
      if (!floorCv || floorStyleUsed === 'pile') return;
      const now = performance.now();
      const busy = laidAt.some((t) => now - t < 470);
      floorCv.ctx.clearRect(0, 0, floorCv.w, floorCv.h);
      try {
        if (floorLaid > 0) drawSide(floorCv.ctx, floorCv, now);
      } catch {
        /* ignore */
      }
      if (busy) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
  }

  // Floor mode: ticket `k` comes out of the slot (animated or not); the oldest hanging one, when
  // there are too many, topples onto the pile.
  function arriveFloor(k, animate) {
    const cell = div('rr-ticket-cell');
    cell.append(buildFront(k, title));
    chain.unshift({ k, cell });
    strip.append(cell);
    let dropped = null;
    if (chain.length > floorH) dropped = chain.pop();
    chain.forEach((c, j) => (c.cell.style.top = j * TH + 'px'));
    strip.style.height = chain.length * TH + 'px';
    if (!animate) {
      strip.style.transition = 'none';
      strip.style.transform = 'translateY(0px)';
      if (dropped) {
        dropped.cell.remove();
        floorLaid++;
        laidAt.push(-1e9);
        drawFloor();
      }
      return;
    }
    // the chain, shifted down a ticket, in the pose the old chain had; then it slides out
    strip.style.transition = 'none';
    strip.style.transform = 'translateY(' + -TH + 'px)';
    if (dropped) dropped.cell.style.top = floorH * TH + 'px';
    void strip.offsetHeight;
    strip.style.transition = '';
    strip.style.transform = 'translateY(0px)';
    if (dropped) {
      const d = dropped.cell;
      d.style.transition = 'transform ' + DROP_MS + 'ms cubic-bezier(0.45, 0, 0.9, 0.6), opacity 90ms linear ' + (DROP_MS - 90) + 'ms';
      void d.offsetHeight;
      d.style.transform = 'rotateX(84deg)';
      d.style.opacity = '0';
      timers.push(
        setTimeout(() => {
          d.remove();
          floorLaid++;
          laidAt.push(performance.now());
          drawFloor();
        }, DROP_MS),
      );
    }
  }

  // Floor mode: everything out at once, as `collect` needs.
  function settleFloor() {
    for (const c of Array.from(strip.children)) c.remove();
    chain = [];
    const first = Math.max(1, total - floorH + 1);
    for (let k = total; k >= first; k--) {
      const cell = div('rr-ticket-cell');
      cell.append(buildFront(k, title));
      cell.style.top = chain.length * TH + 'px';
      chain.push({ k, cell });
      strip.append(cell);
    }
    strip.style.height = chain.length * TH + 'px';
    strip.style.transition = 'none';
    strip.style.transform = 'translateY(0px)';
    floorLaid = floorTotal;
    laidAt = new Array(floorTotal).fill(-1e9);
    drawFloor();
  }

  // ---- the fold ---------------------------------------------------------------------------

  // Let go of a torn strip: fold it up into the block. Callable once.
  function foldUp() {
    if (folding || isFolded) return;
    folding = true;
    setGrab(false);
    sway.classList.remove('rr-ticket-hang');
    drag = null;
    const opts = lastOpts;
    const sgn = hangSign();
    toNest();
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
    const block = makeBlock(total);
    const settle = (ms) =>
      timers.push(
        setTimeout(() => {
          const rect = onScreen() || block ? blockRect() : null;
          finishFold(rect, block ? blockClone() : null);
        }, ms),
      );
    // The floor pile gathers up toward the block as the hanging part folds, and is gone as the
    // block shows.
    const gather = (ms) => {
      if (!floorCv || !blockCv) return;
      const a = floorCv.c.getBoundingClientRect();
      const b = blockCv.c.getBoundingClientRect();
      const dx = ((b.left + b.width / 2 - (a.left + a.width / 2)) * sgn).toFixed(1);
      const dy = ((b.top + b.height / 2 - (a.top + a.height / 2)) * sgn).toFixed(1);
      floorCv.c.style.transition = 'transform ' + ms + 'ms cubic-bezier(0.5, 0, 0.3, 1), opacity 120ms linear ' + Math.max(0, ms - 120) + 'ms';
      void floorCv.c.offsetHeight;
      floorCv.c.style.transform = 'translate(' + dx + 'px, ' + dy + 'px) scale(0.5)';
      floorCv.c.style.opacity = '0';
    };
    if (reducedMotion()) {
      for (let j = 1; j < m; j++) nodes[j].style.display = 'none';
      root.style.opacity = '0';
      if (floorCv) floorCv.c.style.display = 'none';
      if (blockCv) {
        blockCv.c.style.transition = 'none';
        blockCv.c.style.opacity = '1';
      }
      settle(FOLD_REDUCED_MS);
      return;
    }
    // At the end of the swing the top ticket tips back and the block shows in its place.
    const plan = foldPlan(m);
    const turn = Math.max(0, plan.total - 40);
    const BLEND = 220;
    gather(turn + BLEND);
    timers.push(
      setTimeout(() => {
        if (nodes[1] && nodes[1].parentNode) nodes[1].parentNode.removeChild(nodes[1]);
        root.style.transition = 'opacity ' + BLEND + 'ms ease-in, transform ' + BLEND + 'ms ease-in';
        root.style.transformOrigin = '50% 85%';
        root.style.transform = 'rotateX(55deg)';
        root.style.opacity = '0';
        if (blockCv) blockCv.c.style.opacity = '1';
      }, turn),
    );
    settle(turn + BLEND + 30);
    if (m === 1) {
      root.classList.add('is-single');
      return;
    }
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
  }

  function print(count, opts) {
    if (gone) return;
    clear();
    const n = whole(count);
    total = n;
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
    const plan = printPlan(n);
    const hang = () => {
      sway.classList.add('rr-ticket-hang');
      ready();
    };
    const calm = reducedMotion();
    if (floorPx) {
      // Floor mode: at most floorPx hangs; the rest topples onto the pile on the floor.
      floorOn = true;
      floorStyleUsed = floorStyle;
      laidAt = [];
      floorAt = floorPx;
      floorH = Math.max(1, floorStyleUsed === 'pile' ? Math.floor(floorPx / (TH * SCALE)) : Math.ceil(floorPx / (TH * SCALE)));
      floorTotal = Math.max(0, n - floorH);
      floorLaid = 0;
      floorSeed = 3 + 7 * ++seedCounter;
      built = Math.min(n, floorH);
      if (floorStyleUsed !== 'pile') clipChute(false);
      if (floorStyleUsed === 'slump') clipChuteAt(floorAt - 14, false);
      ensureFloor(floorTotal);
      if (calm) {
        settleFloor();
        label.textContent = countWording(n);
        plan.times.forEach((ms) => timers.push(setTimeout(fire, ms)));
        ready();
        return;
      }
      plan.times.forEach((ms, i) => {
        timers.push(
          setTimeout(() => {
            arriveFloor(i + 1, true);
            label.textContent = countWording(i + 1);
            fire();
          }, ms),
        );
      });
      timers.push(setTimeout(hang, plan.total + 120));
      return;
    }
    const m = Math.min(n, MAX_TICKETS); // ticket elements built
    buildNest(Array.from({ length: m }, (_, i) => m - i)); // serial 1 ends at the bottom
    built = m;
    const offset = (shown) => 'translateY(' + -(m - shown) * TH + 'px)';
    strip.style.transform = offset(0); // wholly above the slot
    void strip.offsetHeight; // settle that position so the first slide animates
    if (calm) {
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
      if (floorOn) settleFloor();
      else {
        strip.style.transition = 'none';
        strip.style.transform = 'translateY(0px)';
      }
      label.textContent = countWording(total);
      isPrinted = true;
    }
    sway.classList.remove('rr-ticket-hang');
    tear(lastOpts, null);
    foldUp();
    return true;
  }

  // Floor mode on (`px` from the slot down to the floor, client px) or off (null). Takes effect
  // with the next print(); a pile already there is re-laid at the new depth.
  function setFloor(px, opts) {
    floorStyle = opts && STYLES.includes(opts.style) ? opts.style : 'pile';
    const v = Number(px);
    floorPx = px != null && Number.isFinite(v) && v > 0 ? v : null;
    if (floorOn && floorPx) {
      floorAt = floorPx;
      placeFloor();
      if (floorStyleUsed !== 'pile') clipChute(isTorn);
    }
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
    setFloor,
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
