// Foosball's result card: who won, the score, the tickets, Play again and Change game. The same card as Air
// Hockey's and Ping Pong's (games/tabletennis/result.js) in this game's words; the ticket rates are
// tickets/payout.js's.
//
//   const card = createResult({ tickets, kind: 'duo' | 'bot' | 'pass', onAgain, onLeave });
//   card.show({ score: [host, guest], winner: 'host' | 'guest', me: 'host' | 'guest' });   // prints the tickets
//   card.show({ ..., pay: false });   // a match paid before (this page was loaded again): the card alone
//   card.wait(on, 'why');   // Play again has to wait for the other device; Change game does not
//   card.hide();      // clears the strips
//   card.dispose();
//
// Seat 0 is the host's end of the table (the bottom one on a single screen), seat 1 the guest's.

import { waitForTickets } from '../../ticketlock.js';
import { PAPER_OF } from '../../tickets/fanfold.js';
import { payout } from '../../tickets/payout.js';

const CARD_TOP = 'calc(env(safe-area-inset-top, 0px) + 2.5vh)';

/**
 * @param {object} o
 * @param {object|null} o.tickets the booth (tickets/booth.js), or null for no tickets
 * @param {'duo'|'bot'|'pass'} o.kind two devices, against the computer, or two people on one screen
 * @param {() => void} o.onAgain
 * @param {() => void} o.onLeave
 */
export function createResult(o) {
  const kind = o.kind;
  const pass = kind === 'pass';
  const mk = (tag, cls, css, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (css) e.style.cssText = css;
    if (text) e.textContent = text;
    return e;
  };
  const button = (cls, text, fn) => {
    const b = mk('button', cls, '', text);
    b.type = 'button';
    b.addEventListener('click', () => fn && fn());
    return b;
  };
  const over = mk('div', 'overlay hidden');
  over.setAttribute('role', 'dialog');
  over.setAttribute('aria-modal', 'true');
  over.setAttribute('aria-label', 'Game over');
  const card = mk('div', 'card');
  const title = mk('h2', 'card-title');
  const score = mk('p', 'card-text', 'font-size:34px;font-variant-numeric:tabular-nums lining-nums;margin:0;');
  const note = mk('p', 'note', 'margin:0;text-align:center;');
  const btnAgain = button('btn primary', 'Play again', o.onAgain);
  const btnLeave = button('btn', 'Change game', o.onLeave); // main.js keeps the link and shows the games

  // A strip for each player whose tickets print on this device: one on two devices, two on one screen.
  const tix = mk('div', '', 'display:flex;gap:12px;width:100%;');
  const printing = []; // { seat, strip, hole, paper }
  const narrow = window.innerWidth < 500;
  const HOLE_W = narrow ? 54 : 68;
  const layer = mk('div', '', 'position:fixed;inset:0;z-index:22;pointer-events:none;');
  const booth = o.tickets || null;
  if (booth && typeof booth.strip === 'function') {
    const seats = [];
    for (let seat = 0; seat < (kind === 'duo' ? 1 : 2); seat++) {
      const who = kind === 'duo' ? 'me' : booth.whoOf(seat, 0);
      if (who) seats.push({ seat, who });
    }
    seats.forEach(({ seat, who }, i) => {
      const strip = booth.strip(who, { paper: PAPER_OF.foosball || 'red', kind: 'paper' });
      const entry = { seat, strip, hole: null, paper: typeof strip.layout === 'function' };
      printing.push(entry);
      const col = mk('div', '', 'flex:1 1 0;min-width:0;text-align:center;');
      if (seats.length > 1) {
        col.append(mk('div', '', 'font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:var(--dim);', pass ? `Player ${seat + 1}` : who === 'bot' ? 'Computer' : 'You'));
      }
      if (strip.label) {
        strip.label.style.cssText += ';margin:2px 0 0;';
        col.append(strip.label);
      }
      if (strip.receipt) {
        strip.receipt.style.cssText += ';margin:2px 0 0;font-size:12px;color:#cfc3a6;';
        col.append(strip.receipt);
      }
      tix.append(col);
      const hole = mk('div', '',
        `position:absolute;left:${seats.length === 1 ? 50 : i === 0 ? 30 : 70}%;bottom:-8px;width:${HOLE_W}px;height:14px;margin-left:${-HOLE_W / 2}px;` +
        'box-sizing:border-box;padding:3px;border-radius:5px;pointer-events:none;background:linear-gradient(180deg,#e2dccb,#8f8873 48%,#4b4639);' +
        'box-shadow:0 2px 4px rgba(0,0,0,0.6),inset 0 1px 0 rgba(255,255,255,0.55),inset 0 -1px 0 rgba(0,0,0,0.5);');
      hole.append(mk('div', '', 'width:100%;height:100%;border-radius:2px;background:#050403;box-shadow:inset 0 2px 3px #000;'));
      entry.hole = hole;
      if (entry.paper) layer.append(strip.el);
      else {
        const mount = mk('div', '', 'position:absolute;left:50%;top:50%;width:0;height:0;');
        mount.append(strip.el);
        hole.append(mount);
      }
      card.append(hole);
    });
  }
  card.append(title, score, note, tix, btnAgain, btnLeave);
  // No new match while another player's tickets are still on a strip (CONTRACT 39.3).
  const tixWait = waitForTickets(booth, [btnAgain, btnLeave], { before: btnAgain, pass });
  const waitEl = mk('p', 'rr-tixwait');
  waitEl.setAttribute('aria-live', 'polite');
  btnAgain.before(waitEl);
  let waiting = false;
  card.style.cssText += ';position:relative;overflow:visible;max-height:none;' + (narrow ? 'gap:8px;padding:16px 14px;' : '');
  if (printing.length) {
    // High on the screen, so the paper hangs a good way before it reaches the floor (CONTRACT 40).
    over.style.alignItems = 'flex-start';
    over.style.paddingTop = CARD_TOP;
  }
  over.append(card);
  document.body.append(over, layer);

  let shown = false;

  /** Place each paper strip at its slot, from the slot's real position on screen (CONTRACT 36.3). */
  function layoutTickets() {
    if (!shown) return;
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    for (const p of printing) {
      if (!p.paper) continue;
      const r = p.hole.getBoundingClientRect();
      if (!r.width) continue;
      const sx = r.left + r.width / 2;
      const sy = r.top + r.height / 2;
      const x0 = Math.max(0, sx - 190);
      const y0 = Math.max(0, sy - 8);
      const box = { x: x0, y: y0, w: Math.min(vw, sx + 190) - x0, h: vh - y0 };
      p.strip.layout({ vw, vh, dpr: window.devicePixelRatio || 1, slot: { x: sx, y: sy, w: r.width - 6 }, floorPx: vh, floor: 'edge', box, flipped: false, faceShadow: 0.5 });
    }
  }
  let watch = null;
  if (printing.some((p) => p.paper) && typeof ResizeObserver === 'function') {
    watch = new ResizeObserver(() => layoutTickets());
    watch.observe(over);
    watch.observe(card);
  }

  return {
    get shown() {
      return shown;
    },
    againBtn: btnAgain,
    leaveBtn: btnLeave,
    strips: printing.map((p) => p.strip),

    /** Show the card and print the tickets. `me`: the side this device plays ('host' on one screen). */
    show({ score: sc, winner, me, pay: owed = true }) {
      if (shown) return;
      shown = true;
      const mine = me === 'guest' ? 1 : 0;
      const w = winner === 'guest' ? 1 : 0;
      if (pass) title.textContent = `Player ${w + 1} wins`;
      else if (kind === 'bot') title.textContent = w === 0 ? 'You win' : 'The computer wins';
      else title.textContent = w === mine ? 'You win' : 'You lose';
      score.textContent = `${sc[mine]} - ${sc[1 - mine]}`;
      note.textContent = pass ? 'Player 1 is red, Player 2 is blue' : `First to ${sc[w]}`;
      over.classList.remove('hidden');
      layoutTickets();
      if (!owed) return;
      for (const p of printing) {
        const seat = kind === 'duo' ? mine : p.seat;
        const pay = payout('foosball', { goals: sc[seat], against: sc[1 - seat], won: w === seat });
        p.strip.print(pay.total, { lines: pay.lines });
      }
    },

    /** Every frame. `on`: Play again waits; `why`: the line that says so, unless the tickets' own is there. */
    wait(on, why = '') {
      const text = on && !(tixWait.el && tixWait.el.textContent) ? why : '';
      if (waitEl.textContent !== text) waitEl.textContent = text;
      if (on ? !btnAgain.disabled : waiting) {
        btnAgain.disabled = on || !!(booth && booth.locked);
        if (btnAgain.disabled) btnAgain.setAttribute('aria-disabled', 'true');
        else btnAgain.removeAttribute('aria-disabled');
      }
      waiting = on;
    },

    hide() {
      if (!shown) return;
      shown = false;
      for (const p of printing) p.strip.clear();
      over.classList.add('hidden');
    },

    dispose() {
      shown = false;
      if (watch) watch.disconnect();
      tixWait.dispose();
      for (const p of printing) {
        try {
          p.strip.dispose();
        } catch {
          /* already gone */
        }
      }
      over.remove();
      layer.remove();
    },
  };
}
