// Air Hockey's result card: who won, the score, the tickets, Play again and Change game. It stands
// in for the standalone game's own game-over sheet (public/index.html #over), in Rec Room's card style
// (style.css `.overlay .card`), with the paper strips hanging from slots in the card's bottom edge as
// cornhole's and bowling's cards have them (CONTRACT.md 32.8, 36.3). See docs/rec-room/CONTRACT-airhockey.md.
//
//   const card = createResult({ tickets, kind: 'duo' | 'bot' | 'pass', onAgain, onLeave });
//   card.show({ sc: [host, guest], winner: 'host' | 'guest', me: 'host' | 'guest' });   // prints the tickets
//   card.hide();      // clears the strips
//   card.dispose();
//
// Seat 0 is the host's side of the rink (the bottom one on a single screen), seat 1 the guest's.

import { payout } from '../../tickets/payout.js';
import { waitForTickets } from '../../ticketlock.js';
import { PAPER_OF } from '../../tickets/fanfold.js';

// High on the screen (clear of the notch and the home bar), so the paper strips hang a good way
// below the card before they reach the floor (CONTRACT 40), as cornhole's card sits.
const CARD_TOP = 'calc(env(safe-area-inset-top, 0px) + 2.5vh)';

/**
 * @param {object} o
 * @param {object|null} o.tickets the booth (tickets/booth.js), or null for no tickets
 * @param {'duo'|'bot'|'pass'} o.kind two iPads, against the computer, or two people on one screen
 * @param {() => void} o.onAgain
 * @param {() => void} o.onLeave
 */
export function createResult(o) {
  const kind = o.kind === 'bot' || o.kind === 'pass' ? o.kind : 'duo';
  const pass = kind === 'pass';
  const over = document.createElement('div');
  over.className = 'overlay hidden';
  // Darker than the shared backdrop: the copied view still draws the standalone game's own "tap to
  // play again" on the rink, which must not read through (a tap on the rink no longer restarts).
  over.style.background = 'rgba(5, 7, 10, 0.93)';
  over.setAttribute('role', 'dialog');
  over.setAttribute('aria-modal', 'true');
  over.setAttribute('aria-label', 'Game over');
  const card = document.createElement('div');
  card.className = 'card';
  const title = document.createElement('h2');
  title.className = 'card-title';
  const score = document.createElement('p');
  score.className = 'card-text';
  score.style.cssText = 'font-size:34px;font-variant-numeric:tabular-nums lining-nums;margin:0;';
  const note = document.createElement('p');
  note.className = 'note';
  note.style.cssText = 'margin:0;text-align:center;';
  const btnAgain = document.createElement('button');
  btnAgain.type = 'button';
  btnAgain.className = 'btn primary';
  btnAgain.textContent = 'Play again';
  btnAgain.addEventListener('click', () => o.onAgain && o.onAgain());
  const btnLeave = document.createElement('button');
  btnLeave.type = 'button';
  btnLeave.className = 'btn';
  btnLeave.textContent = 'Change game'; // main.js keeps the link to the other iPad and shows the games
  btnLeave.addEventListener('click', () => o.onLeave && o.onLeave());

  // A strip per player whose tickets print on this device: one on two iPads, two on one screen
  // (the computer's own, or Player 2's).
  const tix = document.createElement('div');
  tix.style.cssText = 'display:flex;gap:12px;width:100%;';
  const printing = []; // { seat, strip, hole, paper }
  const narrow = typeof window !== 'undefined' && window.innerWidth < 500;
  const HOLE_W = narrow ? 54 : 68;
  const layer = document.createElement('div');
  layer.style.cssText = 'position:fixed;inset:0;z-index:22;pointer-events:none;';
  const booth = o.tickets || null;
  if (booth && typeof booth.strip === 'function') {
    const seats = [];
    for (let seat = 0; seat < (kind === 'duo' ? 1 : 2); seat++) {
      const who = kind === 'duo' ? 'me' : booth.whoOf(seat, 0);
      if (who) seats.push({ seat, who });
    }
    seats.forEach(({ seat, who }, i) => {
      const strip = booth.strip(who, { paper: PAPER_OF.airhockey || 'lilac', kind: 'paper' });
      const entry = { seat, strip, hole: null, paper: typeof strip.layout === 'function' };
      printing.push(entry);
      const col = document.createElement('div');
      col.style.cssText = 'flex:1 1 0;min-width:0;text-align:center;';
      if (seats.length > 1) {
        const head = document.createElement('div');
        head.textContent = pass ? `Player ${seat + 1}` : who === 'bot' ? 'Computer' : 'You';
        head.style.cssText = 'font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:var(--dim);';
        col.append(head);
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
      const hole = document.createElement('div');
      hole.style.cssText =
        `position:absolute;left:${seats.length === 1 ? 50 : i === 0 ? 30 : 70}%;bottom:-8px;width:${HOLE_W}px;height:14px;margin-left:${-HOLE_W / 2}px;` +
        'box-sizing:border-box;padding:3px;border-radius:5px;pointer-events:none;' +
        'background:linear-gradient(180deg,#e2dccb,#8f8873 48%,#4b4639);' +
        'box-shadow:0 2px 4px rgba(0,0,0,0.6),inset 0 1px 0 rgba(255,255,255,0.55),inset 0 -1px 0 rgba(0,0,0,0.5);';
      const dark = document.createElement('div');
      dark.style.cssText = 'width:100%;height:100%;border-radius:2px;background:#050403;box-shadow:inset 0 2px 3px #000;';
      hole.append(dark);
      entry.hole = hole;
      if (entry.paper) layer.append(strip.el);
      else {
        const mount = document.createElement('div');
        mount.style.cssText = 'position:absolute;left:50%;top:50%;width:0;height:0;';
        mount.append(strip.el);
        hole.append(mount);
      }
      card.append(hole);
    });
  }
  card.append(title, score, note, tix, btnAgain, btnLeave);
  // No new game while another player's tickets are still on a strip (CONTRACT 39.3).
  const tixWait = waitForTickets(booth, [btnAgain, btnLeave], { before: btnAgain, pass });
  card.style.position = 'relative';
  card.style.overflow = 'visible';
  card.style.maxHeight = 'none';
  if (narrow) {
    card.style.gap = '8px';
    card.style.padding = '16px 14px';
  }
  if (printing.length) {
    over.style.alignItems = 'flex-start';
    over.style.paddingTop = CARD_TOP;
  }
  over.append(card);
  document.body.append(over, layer);

  let shown = false;

  /** Place each paper strip at its slot, from the slot's real position on screen (CONTRACT 36.3). */
  function layoutTickets() {
    if (!shown) return;
    const vw = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1);
    const vh = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1);
    const dpr = window.devicePixelRatio || 1;
    for (const p of printing) {
      if (!p.paper || !p.hole) continue;
      const r = p.hole.getBoundingClientRect();
      if (!r.width) continue;
      const sx = r.left + r.width / 2;
      const sy = r.top + r.height / 2;
      const x0 = Math.max(0, sx - 190);
      const x1 = Math.min(vw, sx + 190);
      const box = { x: x0, y: Math.max(0, sy - 8), w: x1 - x0, h: vh - Math.max(0, sy - 8) };
      p.strip.layout({ vw, vh, dpr, slot: { x: sx, y: sy, w: r.width - 6 }, floorPx: vh, floor: 'edge', box, flipped: false, faceShadow: 0.5 });
    }
  }
  let watch = null;
  if (printing.some((p) => p.paper) && typeof ResizeObserver === 'function') {
    watch = new ResizeObserver(() => layoutTickets());
    watch.observe(over);
    watch.observe(card);
  }

  /** The tickets of `seat` for a match that ended `sc` (host, guest) with `winner` the winning side. */
  function ticketsFor(seat, sc, winner) {
    const goals = sc[seat] | 0;
    const against = sc[1 - seat] | 0;
    const won = winner === (seat === 0 ? 'host' : 'guest');
    return payout('airhockey', { goals, against, won });
  }

  return {
    get shown() {
      return shown;
    },
    get againBtn() {
      return btnAgain;
    },
    get leaveBtn() {
      return btnLeave;
    },
    strips: printing.map((p) => p.strip),

    /**
     * Show the card and print the tickets. `sc` is [host, guest], `winner` 'host' | 'guest',
     * `me` the side this device plays ('host' on one screen).
     */
    show({ sc, winner, me }) {
      if (shown) return;
      shown = true;
      const s = [Number(sc && sc[0]) || 0, Number(sc && sc[1]) || 0];
      const mine = me === 'guest' ? 1 : 0;
      const w = winner === 'host' ? 0 : winner === 'guest' ? 1 : null;
      if (w === null) title.textContent = 'Game over';
      else if (pass) title.textContent = `Player ${w + 1} wins`;
      else if (kind === 'bot') title.textContent = w === 0 ? 'You win' : 'The computer wins';
      else title.textContent = w === mine ? 'You win' : 'You lose';
      // Pass and play: Player 1's goals first, as the scores read on the rink; else this player's first.
      score.textContent = `${s[mine]} - ${s[1 - mine]}`;
      const total = s[0] + s[1];
      note.textContent = `${total} ${total === 1 ? 'goal' : 'goals'} in the match`;
      over.classList.remove('hidden');
      layoutTickets();
      for (const p of printing) {
        const seat = kind === 'duo' ? mine : p.seat;
        const pay = ticketsFor(seat, s, winner);
        p.strip.print(pay.total, { lines: pay.lines });
      }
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
