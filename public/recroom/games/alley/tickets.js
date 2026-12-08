// The ticket strip on the result card: a printer slot on the card's bottom edge, and the
// tickets (old buff paper prize tickets, drawn in CSS) feeding down out of it short side first,
// hanging over the game and swaying a little when the last one is out. DOM and CSS only; the
// styles are added to the page once, the first time a strip is made. Nothing is stored.
//
//   const strip = createTicketStrip();
//   card.classList.add('alley-over-card');
//   card.append(strip.label, ..., strip.el);
//   strip.print(7, { onTicket: () => sounds.ticket() });
//   strip.clear();  strip.dispose();
//
// The pure parts (timing plan, wording, ticket lettering) are exported so they can be tested
// under node. This module touches `document` only inside functions.

import { TICKET_TITLE } from './name.js';

export const PRINT_BUDGET_MS = 2500; // every ticket is out within about this long
const TRAVEL_MS = 240; // the last ticket's slide out of the slot
const MAX_GAP_MS = 260; // a few tickets come out at a relaxed pace
const MAX_TICKETS = 30; // the most ticket elements built
const STYLE_ID = 'alley-ticket-styles';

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

// "No tickets this time", "1 ticket", "7 tickets".
export function countWording(count) {
  const n = whole(count);
  if (n === 0) return 'No tickets this time';
  return n === 1 ? '1 ticket' : n + ' tickets';
}

// The lettering of ticket number `n` (1 is the first). The serial is six digits, running on.
export function ticketText(n) {
  const k = Math.max(1, whole(n));
  return {
    title: TICKET_TITLE,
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

const CSS = `
.alley-over-card, .overlay .card.alley-over-card { position: relative; overflow: visible; }
.alley-ticket-printer { position: absolute; left: 50%; bottom: 0; width: 0; height: 0; z-index: 5; pointer-events: none; }
.alley-ticket-slot { position: absolute; left: -${SLOT_W / 2}px; top: -5px; width: ${SLOT_W}px; height: 10px; box-sizing: border-box; border-radius: 5px; background: #0a0908; border: 2px solid #b08a38; border-bottom-color: #7a5c1e; box-shadow: 0 2px 3px rgba(0, 0, 0, 0.45), inset 0 2px 3px #000; z-index: 2; }
.alley-ticket-chute { position: absolute; left: -${TW / 2}px; top: 0; width: ${TW}px; height: 1px; clip-path: inset(0 -60px -9000px -60px); z-index: 1; pointer-events: none; transform-origin: 50% 0; transform: scale(${SCALE}); }
.alley-ticket-sway { position: absolute; left: 0; top: 0; width: ${TW}px; height: 0; transform-origin: 50% 0; transform: rotate(0.5deg); filter: drop-shadow(2px 3px 3px rgba(0, 0, 0, 0.4)); }
.alley-ticket-sway.alley-ticket-hang { animation: alley-ticket-sway 3.6s ease-in-out infinite alternate; }
@keyframes alley-ticket-sway { from { transform: rotate(-1.2deg); } to { transform: rotate(1.2deg); } }
.alley-ticket-strip { position: absolute; left: 0; top: 0; width: ${TW}px; display: flex; flex-direction: column; transition: transform 170ms ease-out; will-change: transform; }
.alley-ticket { position: relative; flex: none; width: ${TW}px; height: ${TH}px; overflow: hidden; box-shadow: inset 0 1px 0 rgba(60, 40, 10, 0.25);
  -webkit-mask-image: radial-gradient(circle at 0 calc(100% - 4.5px), transparent 4px, #000 4.5px), radial-gradient(circle at 100% calc(100% - 4.5px), transparent 4px, #000 4.5px);
  mask-image: radial-gradient(circle at 0 calc(100% - 4.5px), transparent 4px, #000 4.5px), radial-gradient(circle at 100% calc(100% - 4.5px), transparent 4px, #000 4.5px);
  -webkit-mask-composite: source-in; mask-composite: intersect; }
.alley-ticket::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 9px; background-image: radial-gradient(circle at 50% 50%, rgba(40, 28, 12, 0.6) 1.5px, rgba(40, 28, 12, 0) 2.1px); background-size: 7px 9px; }
.alley-ticket-face { position: absolute; left: 0; top: 0; width: 200px; height: ${TW}px; box-sizing: border-box; transform-origin: 0 0; transform: translateX(${TW}px) rotate(90deg); color: ${INK}; text-transform: uppercase; text-shadow: 0 0 0.5px rgba(29, 26, 22, 0.55);
  background-color: #e9dcae;
  background-image: radial-gradient(ellipse 60px 30px at 20% 25%, rgba(255, 246, 205, 0.5), transparent 70%), radial-gradient(ellipse 70px 34px at 75% 70%, rgba(200, 165, 90, 0.28), transparent 70%), radial-gradient(ellipse 40px 24px at 55% 15%, rgba(190, 150, 80, 0.18), transparent 70%), radial-gradient(ellipse 50px 26px at 10% 85%, rgba(170, 135, 70, 0.2), transparent 70%), linear-gradient(100deg, rgba(150, 110, 40, 0.1), rgba(255, 245, 210, 0.12) 50%, rgba(150, 110, 40, 0.14)); }
.alley-ticket-frame { position: absolute; left: 3px; top: 3px; right: 9px; bottom: 3px; box-sizing: border-box; border: 1px solid ${INK}; display: grid; grid-template-columns: 14px 1fr 14px; }
.alley-ticket-stub { position: relative; overflow: hidden; }
.alley-ticket-stub.is-left { border-right: 1px solid ${INK}; }
.alley-ticket-stub.is-right { border-left: 1px solid ${INK}; }
.alley-ticket-stub span { position: absolute; left: 50%; top: 50%; white-space: nowrap; line-height: 1; }
.alley-ticket-stub.is-left span { font: 800 8.5px/1 ${GROT}; letter-spacing: 0.1em; transform: translate(-50%, -50%) rotate(-90deg); }
.alley-ticket-stub.is-right span { font: 700 9.5px/1 ${SLAB}; letter-spacing: 0.1em; color: ${RED}; text-shadow: none; transform: translate(-50%, -50%) rotate(-90deg); }
.alley-ticket-body { display: grid; grid-template-rows: 24px 16px 15px 1fr; min-width: 0; }
.alley-ticket-title { display: flex; align-items: center; justify-content: center; margin: 0; padding-left: 0.18em; font: 900 22px/24px ${DECO}; letter-spacing: 0.18em; white-space: nowrap; color: ${INK}; }
@supports ((-webkit-background-clip: text) or (background-clip: text)) {
  .alley-ticket-title { background-image: repeating-linear-gradient(180deg, ${INK} 0 2.4px, rgba(29, 26, 22, 0) 2.4px 3.2px); -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent; text-shadow: none; }
}
.alley-ticket-place { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; font-family: ${GROT}; font-weight: 800; white-space: nowrap; }
.alley-ticket-place b { display: block; font-weight: 800; font-size: 8px; line-height: 9px; letter-spacing: 0.03em; }
.alley-ticket-place i { display: block; font-style: normal; font-weight: 700; font-size: 7px; line-height: 8px; letter-spacing: 0.05em; }
.alley-ticket-band { display: flex; align-items: center; justify-content: center; box-sizing: border-box; border-top: 1px solid ${INK}; border-bottom: 1px solid ${INK}; font: 900 10.5px/1 ${SLAB}; letter-spacing: 0.04em; white-space: nowrap; }
.alley-ticket-worth { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; font: 800 8px/10px ${GROT}; letter-spacing: 0.03em; white-space: nowrap; }
.alley-ticket-count { margin: 0; min-height: 1.1em; text-align: center; font: 700 19px/1.1 var(--serif, Georgia, serif); color: var(--chalk, #f1efe6); }
@media (prefers-reduced-motion: reduce) {
  .alley-ticket-strip { transition: none; }
  .alley-ticket-sway.alley-ticket-hang { animation: none; }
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

function buildTicket(k) {
  const t = ticketText(k);
  const wrap = document.createElement('div');
  wrap.className = 'alley-ticket';
  const face = document.createElement('div');
  face.className = 'alley-ticket-face';
  const frame = document.createElement('div');
  frame.className = 'alley-ticket-frame';
  const left = document.createElement('div');
  left.className = 'alley-ticket-stub is-left';
  left.append(document.createElement('span'));
  left.firstChild.textContent = t.stub;
  const body = document.createElement('div');
  body.className = 'alley-ticket-body';
  const place = document.createElement('div');
  place.className = 'alley-ticket-place';
  place.append(text('b', '', t.place[0]), text('i', '', t.place[1]));
  const worth = document.createElement('div');
  worth.className = 'alley-ticket-worth';
  worth.append(text('span', '', t.worth[0]), text('span', '', t.worth[1]));
  body.append(text('p', 'alley-ticket-title', t.title), place, text('div', 'alley-ticket-band', '1 — ' + t.band + ' — 1'), worth);
  const right = document.createElement('div');
  right.className = 'alley-ticket-stub is-right';
  right.append(document.createElement('span'));
  right.firstChild.textContent = t.serial;
  frame.append(left, body, right);
  face.append(frame);
  wrap.append(face);
  return wrap;
}

export function createTicketStrip() {
  addStylesOnce();
  const el = document.createElement('div');
  el.className = 'alley-ticket-printer';
  const slot = document.createElement('div');
  slot.className = 'alley-ticket-slot';
  const chute = document.createElement('div');
  chute.className = 'alley-ticket-chute';
  const sway = document.createElement('div');
  sway.className = 'alley-ticket-sway';
  const strip = document.createElement('div');
  strip.className = 'alley-ticket-strip';
  sway.append(strip);
  chute.append(sway);
  el.append(chute, slot);
  const label = document.createElement('p');
  label.className = 'alley-ticket-count';

  let timers = [];
  let gone = false;

  function stopTimers() {
    for (const id of timers) clearTimeout(id);
    timers = [];
  }

  function clear() {
    stopTimers();
    sway.classList.remove('alley-ticket-hang');
    strip.textContent = '';
    strip.style.transform = '';
    label.textContent = '';
    el.removeAttribute('aria-label');
  }

  function print(count, opts) {
    if (gone) return;
    clear();
    const n = whole(count);
    const m = Math.min(n, MAX_TICKETS); // ticket elements built
    const onTicket = opts && typeof opts.onTicket === 'function' ? opts.onTicket : null;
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
    // Newest on top of the column, so the first one printed (serial 1) ends up at the bottom.
    for (let k = m; k >= 1; k--) strip.append(buildTicket(k));
    const offset = (shown) => 'translateY(' + -(m - shown) * TH + 'px)';
    strip.style.transform = offset(0); // wholly above the slot
    void strip.offsetHeight; // settle that position so the first slide animates
    const plan = printPlan(n);
    const hang = () => sway.classList.add('alley-ticket-hang');
    if (reducedMotion()) {
      strip.style.transform = offset(m);
      label.textContent = countWording(n);
      plan.times.forEach((ms) => timers.push(setTimeout(fire, ms)));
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

  function dispose() {
    gone = true;
    clear();
    if (el.parentNode) el.parentNode.removeChild(el);
    if (label.parentNode) label.parentNode.removeChild(label);
  }

  return { el, label, print, clear, dispose };
}
