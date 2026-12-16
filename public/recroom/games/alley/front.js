// The result panel of the alley game: the lower front of a roller machine, drawn in CSS. A painted
// brick-red cabinet with a yellow trim, a black glass window that shows the result in glowing
// letters, a black door (speaker grille, small lock, the ticket dispenser at its foot) between two
// brushed steel blocks with barrel locks: LEAVE on the left, the lit PLAY AGAIN button on the right.
// The ticket strip (tickets/strip.js, handed in by the runner from the booth; a bare page gets its
// own from tickets.js) hangs from the dispenser, out of the panel and over the game.
// Arrangement and materials follow the owner's reference photo; none of its lettering is copied.
// DOM and CSS only; the styles are added to the page once. This module touches `document` only
// inside functions, so it imports under node.
//
//   const front = createFront({ onAgain, onLeave, onTear, onButton, strip });
//   overlay.append(front.el);
//   front.setResult({ headline: 'YOU WIN', sub: '390 – 250' });
//   front.print(7, { onTicket: () => sounds.ticket(), lines: [{ text: '7 for 210 points', n: 7 }] });
//   front.clear();  front.dispose();
//
// In the machine's scene (cabinet.js) `front.el` gets the class `is-scene` and is scaled and placed by
// the scene; `front.strip` is the strip (the scene moves its element to the dispenser slot) and
// `front.parts` the elements the scene lays wear over.

import { createTicketStrip } from './tickets.js';

const STYLE_ID = 'alley-front-styles';
const COND = "'Avenir Next Condensed', 'Futura-CondensedExtraBold', 'Helvetica Neue', 'Arial Narrow', Arial, sans-serif";

const STEEL = `repeating-linear-gradient(180deg, rgba(255, 255, 255, 0.2) 0 1px, rgba(0, 0, 0, 0.07) 1px 2px, rgba(255, 255, 255, 0.06) 2px 3px, rgba(0, 0, 0, 0.12) 3px 4px),
  linear-gradient(90deg, #8b9096, #d6dade 28%, #aeb3b9 52%, #cdd1d6 78%, #868b92)`;

const CSS = `
.alley-front { position: relative; overflow: visible; box-sizing: border-box; width: min(400px, 100%); margin: 0 auto; padding: 0; border-radius: 12px 12px 3px 3px; color: #f2eee2; text-align: center;
  background-color: #8f2f33;
  background-image: radial-gradient(ellipse 80% 40% at 30% 0%, rgba(255, 255, 255, 0.13), transparent 70%), linear-gradient(180deg, #9a3539 0%, #8f2f33 45%, #772428 100%);
  box-shadow: inset 0 0 0 2px rgba(0, 0, 0, 0.28), inset 0 0 26px rgba(0, 0, 0, 0.5), 0 10px 26px rgba(0, 0, 0, 0.6);
  -webkit-user-select: none; user-select: none; }
.alley-front * { box-sizing: border-box; }
.alley-front-trim { height: 16px; border-radius: 12px 12px 0 0; background: linear-gradient(180deg, #ffe07a 0%, #f2c230 45%, #c99a18 100%); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.55), 0 2px 3px rgba(0, 0, 0, 0.45); }
.alley-front-rail { height: 7px; margin: 0 8px 12px; border-radius: 2px; background: linear-gradient(180deg, #ffe07a, #f2c230 50%, #b98c14); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.5); }

.alley-front-window { position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 100px; margin: 14px 12px 10px; padding: 12px 10px; border: 3px solid #141416; border-radius: 6px; overflow: hidden;
  background: radial-gradient(ellipse 90% 80% at 50% 30%, #231a13 0%, #0a0806 60%, #030303 100%);
  box-shadow: 0 0 0 2px #2a2a2e, 0 0 0 3px #000, inset 0 0 18px #000, inset 0 2px 10px rgba(255, 150, 40, 0.12); }
.alley-front-window::after { content: ''; position: absolute; inset: 0; pointer-events: none; background: linear-gradient(158deg, rgba(255, 255, 255, 0.11) 0%, rgba(255, 255, 255, 0.03) 32%, rgba(255, 255, 255, 0) 33%); }
.alley-front-headline { margin: 0; max-width: 100%; font: 800 clamp(26px, 9vw, 40px)/1.05 ${COND}; letter-spacing: 0.06em; text-transform: uppercase; text-wrap: balance; overflow-wrap: anywhere; color: #ffb64a;
  text-shadow: 0 0 3px #ffd18a, 0 0 9px rgba(255, 140, 20, 0.95), 0 0 22px rgba(255, 105, 0, 0.7), 0 0 44px rgba(255, 80, 0, 0.4); }
.alley-front-sub { margin: 8px 0 0; font: 600 12px/1.3 ${COND}; letter-spacing: 0.16em; text-transform: uppercase; color: #eadfc4; opacity: 0.88; text-shadow: 0 0 6px rgba(255, 200, 120, 0.35); }

.alley-front-lower { display: grid; grid-template-columns: minmax(108px, 0.9fr) minmax(0, 1.3fr) minmax(108px, 0.9fr); gap: 6px; align-items: stretch; margin: 0 12px; }
.alley-front-block { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 6px; border-radius: 4px 4px 2px 2px; background-color: #aeb3b9; background-image: ${STEEL};
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.75), inset 0 -2px 3px rgba(0, 0, 0, 0.38), inset 0 0 0 1px rgba(0, 0, 0, 0.3), 0 1px 3px rgba(0, 0, 0, 0.55); }
.alley-front-lock { position: relative; flex: none; width: 20px; height: 20px; border-radius: 50%;
  background: radial-gradient(circle at 50% 50%, #26262a 0 3px, #8c9197 3.5px 6px, #eceff1 6.5px 7.5px, #6c7178 8px 9.5px, #3b3e43 10px);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.6), inset 0 1px 1px rgba(255, 255, 255, 0.5); }
.alley-front-lock::after { content: ''; position: absolute; left: 50%; top: 50%; width: 2px; height: 9px; margin: -4.5px 0 0 -1px; border-radius: 1px; background: #0a0a0b; transform: rotate(24deg); box-shadow: 0 0 0 0.5px rgba(255, 255, 255, 0.25); }
.alley-front-coin { flex: none; width: 56%; height: 3px; margin-top: 2px; border-radius: 2px; background: #060606; box-shadow: 0 1px 0 rgba(255, 255, 255, 0.55), inset 0 1px 1px #000; }

.alley-front-leave { appearance: none; -webkit-appearance: none; flex: none; width: 100%; min-height: 44px; margin: 0; padding: 0 6px; border: 1px solid #000; border-radius: 5px; cursor: pointer; font: 700 12px/1 ${COND}; letter-spacing: 0.18em; text-transform: uppercase; color: #cfd0d4;
  text-shadow: 0 -1px 0 rgba(0, 0, 0, 0.9), 0 1px 0 rgba(255, 255, 255, 0.16);
  background: linear-gradient(180deg, #44444a 0%, #2a2a2e 50%, #19191c 100%); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.18), 0 2px 0 #000, 0 3px 4px rgba(0, 0, 0, 0.5); touch-action: manipulation; -webkit-tap-highlight-color: transparent; }
.alley-front-leave:active { transform: translateY(1px); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 1px 0 #000, 0 1px 2px rgba(0, 0, 0, 0.5); }
.alley-front-leave:focus-visible, .alley-front-play:focus-visible { outline: 3px solid #ffe27a; outline-offset: 3px; }

.alley-front-door { position: relative; display: flex; flex-direction: column; padding: 8px 8px 0; border: 1px solid #000; border-bottom: 0; border-radius: 4px 4px 0 0;
  background-color: #111113; background-image: linear-gradient(180deg, #1f1f23 0%, #121214 40%, #09090a 100%);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), inset 0 0 12px #000, 0 1px 3px rgba(0, 0, 0, 0.6); }
.alley-front-door::before { content: ''; position: absolute; inset: 0; pointer-events: none;
  background-image: radial-gradient(circle at 50% 50%, #9aa0a6 0 1.8px, #2d2f33 2.3px 3px, transparent 3.4px), radial-gradient(circle at 50% 50%, #9aa0a6 0 1.8px, #2d2f33 2.3px 3px, transparent 3.4px), radial-gradient(circle at 50% 50%, #9aa0a6 0 1.8px, #2d2f33 2.3px 3px, transparent 3.4px), radial-gradient(circle at 50% 50%, #9aa0a6 0 1.8px, #2d2f33 2.3px 3px, transparent 3.4px);
  background-size: 8px 8px; background-repeat: no-repeat;
  background-position: 2px 2px, calc(100% - 2px) 2px, 2px calc(100% - 24px), calc(100% - 2px) calc(100% - 24px); }
.alley-front-greet { display: flex; align-items: center; gap: 8px; margin: 4px 0 0; }
.alley-front-grille { flex: 1; height: 38px; border-radius: 3px; background-color: #050505;
  background-image: repeating-linear-gradient(180deg, #000 0 3px, #34343a 3px 4px, #0d0d0f 4px 7px);
  -webkit-mask-image: repeating-linear-gradient(90deg, #000 0 15px, transparent 15px 18px); mask-image: repeating-linear-gradient(90deg, #000 0 15px, transparent 15px 18px);
  box-shadow: inset 0 0 6px #000; }
.alley-front-dispenser { margin-top: auto; display: flex; flex-direction: column; align-items: center; }
.alley-front-plate { max-width: 100%; margin: 8px 0 3px; padding: 2px 8px; border-radius: 2px; background-color: #b9bec4; background-image: ${STEEL};
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.7), inset 0 -1px 1px rgba(0, 0, 0, 0.35), 0 1px 2px rgba(0, 0, 0, 0.7); }
.alley-front-plate .rr-ticket-count, .alley-front-plate .alley-ticket-count { margin: 0; min-height: 13px; font: 700 10.5px/13px ${COND}; letter-spacing: 0.1em; text-transform: uppercase; color: #2a2d31; text-shadow: 0 1px 0 rgba(255, 255, 255, 0.6); white-space: nowrap; }
.alley-front-window .rr-ticket-receipt { margin: 8px 0 0; font: 600 11px/1.3 ${COND}; letter-spacing: 0.1em; text-transform: uppercase; color: #eadfc4; opacity: 0.8; text-shadow: 0 0 6px rgba(255, 200, 120, 0.35); }
.alley-front-tear { margin: 0 0 3px; height: 10px; font: 700 8px/10px ${COND}; letter-spacing: 0.16em; text-transform: uppercase; color: #a9aeb5; text-shadow: 0 -1px 0 #000, 0 1px 0 rgba(255, 255, 255, 0.12); opacity: 0; transition: opacity 300ms ease; }
.alley-front-tear.is-on { opacity: 1; }
.alley-front-bezel { width: 100%; height: 16px; border: 2px solid #000; border-bottom: 0; border-radius: 5px 5px 0 0; background: linear-gradient(180deg, #38383d 0%, #1b1b1e 55%, #0b0b0c 100%); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.2), 0 -1px 2px rgba(0, 0, 0, 0.6); }

.alley-front-play { appearance: none; -webkit-appearance: none; position: relative; isolation: isolate; flex: none; display: block; width: 100%; min-width: 96px; height: 72px; min-height: 72px; margin: 0; padding: 6px; border: 1px solid #000; border-radius: 6px; cursor: pointer; touch-action: manipulation; -webkit-tap-highlight-color: transparent;
  background: linear-gradient(180deg, #2c2c31 0%, #0a0a0b 100%); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.2), 0 2px 3px rgba(0, 0, 0, 0.7); }
.alley-front-play::before { content: ''; position: absolute; inset: 0; z-index: -1; border-radius: 8px; pointer-events: none; box-shadow: 0 0 14px 5px rgba(255, 45, 30, 0.7), 0 0 30px 10px rgba(255, 30, 20, 0.35); animation: alley-front-breathe 1.8s ease-in-out infinite; }
@keyframes alley-front-breathe { 0%, 100% { opacity: 0.4; } 50% { opacity: 1; } }
.alley-front-lens { position: relative; display: block; width: 100%; height: 100%; border-radius: 3px; overflow: hidden; transform: translateY(0);
  background: radial-gradient(ellipse 62% 72% at 50% 52%, #ff9a86 0%, #ff4d3c 32%, #d4211d 62%, #6d0a08 100%);
  box-shadow: inset 0 0 0 1px rgba(255, 180, 160, 0.3), inset 0 -7px 10px rgba(70, 0, 0, 0.5), 0 2px 0 #2c0605, 0 4px 5px rgba(0, 0, 0, 0.65);
  transition: transform 60ms ease-out, box-shadow 60ms ease-out, filter 60ms ease-out; }
.alley-front-lens::before { content: ''; position: absolute; left: 5%; right: 5%; top: 0; height: 40%; border-radius: 3px 3px 55% 55% / 3px 3px 14px 14px; background: linear-gradient(180deg, rgba(255, 255, 255, 0.6) 0%, rgba(255, 255, 255, 0.14) 100%); pointer-events: none; }
.alley-front-playtext { position: absolute; left: 0; right: 0; top: 50%; display: flex; flex-direction: column; align-items: center; transform: translateY(-46%); font: 800 17px/1.02 ${COND}; letter-spacing: 0.09em; text-transform: uppercase; color: #ffe9e2; text-shadow: 0 1px 0 rgba(120, 10, 8, 0.55), 0 0 5px rgba(255, 215, 195, 0.55); pointer-events: none; }
.alley-front-play:active .alley-front-lens { transform: translateY(2px); filter: brightness(1.28) saturate(1.1); box-shadow: inset 0 0 0 1px rgba(255, 200, 180, 0.4), inset 0 -4px 7px rgba(70, 0, 0, 0.4), 0 0 0 #2c0605, 0 1px 2px rgba(0, 0, 0, 0.6); }
.alley-front-play:active::before { opacity: 1; box-shadow: 0 0 18px 8px rgba(255, 70, 50, 0.95), 0 0 38px 14px rgba(255, 40, 25, 0.5); animation: none; }
/* In the machine (cabinet.js): no card corners, no shadow, no trim of its own (the cabinet's lip is the trim),
   and the cabinet's red shows through. The scene scales it with a transform and places it. */
.alley-front.is-scene { position: absolute; left: 0; top: 0; margin: 0; max-width: none; border-radius: 0; background: none; box-shadow: none; transform-origin: 0 0; }
.alley-front.is-scene .alley-front-trim { display: none; }
.alley-front.is-scene .alley-front-rail { margin-top: 0; }
@media (prefers-reduced-motion: reduce) {
  .alley-front-play::before { animation: none; opacity: 0.85; }
  .alley-front-lens, .alley-front-tear { transition: none; }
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

function div(cls) {
  const e = document.createElement('div');
  e.className = cls;
  return e;
}

function span(cls, str) {
  const e = document.createElement('span');
  if (cls) e.className = cls;
  if (str !== undefined) e.textContent = str;
  return e;
}

export function createFront({ onAgain, onLeave, onTear, onButton, strip: given } = {}) {
  addStylesOnce();
  const ownStrip = !given;
  const strip = given || createTicketStrip();
  const el = div('alley-front alley-over-card');

  const trim = div('alley-front-trim');

  const win = div('alley-front-window');
  const headline = document.createElement('h2');
  headline.className = 'alley-front-headline';
  headline.setAttribute('aria-live', 'polite');
  const sub = document.createElement('p');
  sub.className = 'alley-front-sub';
  sub.setAttribute('aria-live', 'polite');
  win.append(headline, sub);
  if (strip.receipt) win.append(strip.receipt); // the lines of what the tickets are for

  const rail = div('alley-front-rail');
  const lower = div('alley-front-lower');

  // Left: steel block, barrel lock, thin slot, LEAVE.
  const left = div('alley-front-block is-left');
  const leaveBtn = document.createElement('button');
  leaveBtn.type = 'button';
  leaveBtn.className = 'alley-front-leave';
  leaveBtn.textContent = 'Leave';
  left.append(span('alley-front-lock'), span('alley-front-coin'), leaveBtn);

  // Middle: black door with the grille, a lock and the dispenser at its foot.
  const door = div('alley-front-door');
  const greet = div('alley-front-greet');
  greet.append(span('alley-front-grille'), span('alley-front-lock'));
  const dispenser = div('alley-front-dispenser');
  const plate = div('alley-front-plate');
  plate.append(strip.label);
  const tear = document.createElement('p');
  tear.className = 'alley-front-tear';
  tear.textContent = 'Tear off your tickets';
  dispenser.append(plate, tear, div('alley-front-bezel'));
  door.append(greet, dispenser);

  // Right: steel block, barrel lock, the lit play button.
  const right = div('alley-front-block is-right');
  const playBtn = document.createElement('button');
  playBtn.type = 'button';
  playBtn.className = 'alley-front-play';
  playBtn.setAttribute('aria-label', 'Play again');
  const lens = span('alley-front-lens');
  const lettering = span('alley-front-playtext');
  lettering.setAttribute('aria-hidden', 'true');
  lettering.append(span('', 'Play'), span('', 'again'));
  lens.append(lettering);
  playBtn.append(lens);
  right.append(span('alley-front-lock'), playBtn);

  lower.append(left, door, right);
  // The strip's slot sits on the panel's bottom edge, centred: under the door's dispenser bezel.
  el.append(trim, win, rail, lower, strip.el);

  const showTear = (on) => tear.classList.toggle('is-on', !!on);

  playBtn.addEventListener('click', () => {
    if (typeof onButton === 'function') onButton();
    if (typeof onAgain === 'function') onAgain();
  });
  leaveBtn.addEventListener('click', () => {
    if (typeof onLeave === 'function') onLeave();
  });

  function setResult(result) {
    const r = result || {};
    headline.textContent = r.headline == null ? '' : String(r.headline);
    sub.textContent = r.sub == null ? '' : String(r.sub);
  }

  function print(count, opts) {
    const o = opts || {};
    showTear(false);
    const n = Math.floor(Number(count));
    strip.print(count, {
      lines: o.lines,
      onTicket: o.onTicket,
      onPrinted: () => {
        if (n > 0 && !strip.torn) showTear(true);
      },
      onTear: (c) => {
        showTear(false);
        if (typeof onTear === 'function') onTear(c);
      },
    });
  }

  function clear() {
    strip.clear();
    showTear(false);
  }

  function dispose() {
    if (ownStrip) strip.dispose(); // a strip handed in belongs to the runner
    else strip.clear();
    if (el.parentNode) el.parentNode.removeChild(el);
  }

  // The parts a scene lays wear over (cabinet.js): measured, never changed.
  const parts = { window: win, rail, lower, left, right, door, bezel: dispenser.querySelector('.alley-front-bezel'), leave: leaveBtn, play: playBtn };
  return { el, strip, parts, setResult, print, clear, dispose };
}
