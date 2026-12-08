// The ticket strip on the result card: a slot with a perforated pink paper strip feeding
// down out of it, and a count that climbs under it. DOM and CSS only; the styles are added to the
// page once, the first time a strip is made. Nothing is stored.
//
//   const strip = createTicketStrip();
//   card.append(strip.el);
//   strip.print(7, { onTicket: () => sounds.ticket() });
//   strip.clear();  strip.dispose();
//
// The pure parts (timing plan, wording, ticket lettering) are exported so they can be tested
// under node. This module touches `document` only inside functions.

import { NAME } from './name.js';

export const PRINT_BUDGET_MS = 2500; // every ticket is out within about this long
const TRAVEL_MS = 240; // the last ticket's slide out of the slot
const MAX_GAP_MS = 260; // a few tickets come out at a relaxed pace
const IN_VIEW = 3; // tickets visible at once; older ones run off the end
const STYLE_ID = 'alley-ticket-styles';

// Our own wording, one line per ticket in turn.
const LINES = ['ONE TICKET', 'GOOD FOR ONE SMILE', 'ADMIT ONE ROLL', 'WELL ROLLED', 'KEEP THIS SLIP', 'LUCKY SPOT'];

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

// The lettering of ticket number `n` (1 is the first): a title, a line of our own, a serial.
export function ticketText(n) {
  const k = Math.max(1, whole(n));
  return { title: NAME.toUpperCase(), line: LINES[(k - 1) % LINES.length], serial: 'No. ' + String(k).padStart(4, '0') };
}

const TICKET_W = 150; // px, the widest a ticket gets
const TICKET_H = 42; // px, one ticket with its perforation
const CSS = `
.alley-ticket-strip { display: flex; flex-direction: column; align-items: center; gap: 5px; max-width: 100%; padding: 8px 10px 7px; box-sizing: border-box; background: var(--slate, #1d2a26); border: 2px solid var(--brass-dark, #8a6a26); border-radius: 10px; color: var(--chalk, #f1efe6); }
.alley-ticket-slot { position: relative; z-index: 1; flex: none; width: ${TICKET_W + 14}px; max-width: 100%; height: 9px; box-sizing: border-box; border-radius: 4px; background: #0b100e; box-shadow: inset 0 0 0 2px var(--brass-dark, #8a6a26), inset 0 3px 5px #000; }
.alley-ticket-feed { position: relative; flex: none; width: ${TICKET_W}px; max-width: 100%; height: ${TICKET_H * IN_VIEW}px; margin-top: -5px; overflow: hidden; display: flex; flex-direction: column; align-items: stretch; }
.alley-ticket { flex: none; box-sizing: border-box; width: 100%; height: ${TICKET_H}px; padding: 5px 11px 4px; margin: 0; color: #6e1f22; font: 700 8.5px/1.2 var(--serif, Georgia, serif); letter-spacing: 0.03em; text-align: left; display: grid; grid-template-columns: 1fr auto; grid-template-rows: 1fr 1fr; align-items: center; column-gap: 6px; overflow: hidden; border-bottom: 2px dashed rgba(110, 31, 34, 0.5); background-color: #e0a09a; background-image: radial-gradient(circle at 0 0, var(--slate, #1d2a26) 3.5px, transparent 4px), radial-gradient(circle at 100% 0, var(--slate, #1d2a26) 3.5px, transparent 4px), radial-gradient(circle at 0 100%, var(--slate, #1d2a26) 3.5px, transparent 4px), radial-gradient(circle at 100% 100%, var(--slate, #1d2a26) 3.5px, transparent 4px), linear-gradient(180deg, rgba(255, 255, 255, 0.16), rgba(120, 40, 40, 0.1)); }
.alley-ticket b { grid-column: 1; grid-row: 1; font-size: 10px; letter-spacing: 0.07em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.alley-ticket span { grid-column: 1 / 3; grid-row: 2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.alley-ticket i { grid-column: 2; grid-row: 1; font-style: normal; font-weight: 400; color: rgba(110, 31, 34, 0.85); font-size: 8px; white-space: nowrap; }
.alley-ticket.alley-ticket-new { animation: alley-ticket-in 160ms ease-out; }
@keyframes alley-ticket-in { from { margin-top: -${TICKET_H}px; } to { margin-top: 0; } }
.alley-ticket-count { min-height: 1.1em; text-align: center; font: 700 19px/1.1 var(--serif, Georgia, serif); color: var(--chalk, #f1efe6); }
@media (prefers-reduced-motion: reduce) { .alley-ticket.alley-ticket-new { animation: none; } }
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

export function createTicketStrip() {
  addStylesOnce();
  const el = document.createElement('div');
  el.className = 'alley-ticket-strip';
  const slot = document.createElement('div');
  slot.className = 'alley-ticket-slot';
  const feed = document.createElement('div');
  feed.className = 'alley-ticket-feed';
  const countEl = document.createElement('div');
  countEl.className = 'alley-ticket-count';
  el.append(slot, feed, countEl);

  let timers = [];
  let serial = 0;
  let gone = false;

  function stopTimers() {
    for (const id of timers) clearTimeout(id);
    timers = [];
  }

  function addTicket(animate) {
    serial++;
    const txt = ticketText(serial);
    const t = document.createElement('div');
    t.className = 'alley-ticket' + (animate ? ' alley-ticket-new' : '');
    const title = document.createElement('b');
    title.textContent = txt.title;
    const line = document.createElement('span');
    line.textContent = txt.line;
    const sn = document.createElement('i');
    sn.textContent = txt.serial;
    t.append(title, line, sn);
    feed.insertBefore(t, feed.firstChild); // newest at the slot, older ones pushed down
    while (feed.childNodes.length > IN_VIEW + 1) feed.removeChild(feed.lastChild);
  }

  function clear() {
    stopTimers();
    serial = 0;
    feed.textContent = '';
    countEl.textContent = '';
    el.removeAttribute('aria-label');
  }

  function print(count, opts) {
    if (gone) return;
    clear();
    const n = whole(count);
    const onTicket = opts && typeof opts.onTicket === 'function' ? opts.onTicket : null;
    const fire = () => {
      try {
        if (onTicket) onTicket();
      } catch {
        /* a sound problem must not stop the printing */
      }
    };
    el.setAttribute('aria-label', countWording(n));
    countEl.textContent = n === 0 ? countWording(0) : ''; // climbs from the first ticket
    const plan = printPlan(n);
    if (reducedMotion()) {
      // Still strip, the whole count at once; the callbacks still run on the plan's clock.
      const shown = Math.min(n, IN_VIEW);
      for (let i = 0; i < shown; i++) addTicket(false);
      serial = n;
      countEl.textContent = countWording(n);
      plan.times.forEach((ms) => timers.push(setTimeout(fire, ms)));
      return;
    }
    plan.times.forEach((ms, i) => {
      timers.push(
        setTimeout(() => {
          addTicket(true);
          countEl.textContent = countWording(i + 1);
          fire();
        }, ms),
      );
    });
  }

  function dispose() {
    gone = true;
    stopTimers();
    if (el.parentNode) el.parentNode.removeChild(el);
  }

  return { el, print, clear, dispose };
}
