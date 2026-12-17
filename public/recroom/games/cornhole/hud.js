// Cornhole HUD: the DOM over the yard. A chalk scoreboard strip, the turn banner, the big calls,
// the round's count, one line of help, the bag chooser and the seam target. No game logic: the
// runner (play.js) says what to show and where. Every piece is upright for the person who reads
// it; `turned` turns a piece 180 degrees for a reader at the top edge (pass and play).
// See docs/rec-room/CONTRACT-cornhole.md section 13.
//
// The styles live in one <style> element this module adds and removes (the shared style.css and
// hud.css are not this game's to edit). The colours and fonts are theme.js's HUD: chalk on slate
// in a dusky yard, apart from the walnut bar, the arcade and the alley.

import { HUD, CLOTH, css } from './theme.js';
import { bagStyles } from './tuning.js';

const CSS = `
.chh { position: fixed; z-index: 4; pointer-events: none; box-sizing: border-box; font-family: ${HUD.font}; color: ${HUD.chalk}; -webkit-user-select: none; user-select: none; }
.chh-board { left: 50%; top: calc(env(safe-area-inset-top, 0px) + 8px); display: flex; align-items: stretch; gap: 4px; padding: 5px 8px 6px; border-radius: 10px;
  background: linear-gradient(180deg, #27332f, ${HUD.slate}); border: 3px solid ${HUD.slateEdge}; box-shadow: inset 0 0 0 1px rgba(0,0,0,0.5), 0 4px 12px ${HUD.shadow}; }
.chh-board.turned { top: auto; bottom: calc(env(safe-area-inset-bottom, 0px) + 8px); }
.chh-board.side { left: calc(env(safe-area-inset-left, 0px) + 6px); top: calc(env(safe-area-inset-top, 0px) + 8px); bottom: auto; right: auto; width: 66px; flex-direction: column; align-items: stretch; gap: 0; padding: 5px 3px 6px; border-width: 2px; border-radius: 9px; }
.chh-board.side.turned { left: auto; top: auto; right: calc(env(safe-area-inset-right, 0px) + 6px); bottom: calc(env(safe-area-inset-bottom, 0px) + 8px); }
.chh-board.side.bottom { top: auto; bottom: calc(env(safe-area-inset-bottom, 0px) + 8px); }
.chh-board.side .chh-cell { flex: none; }
.chh-board.side .chh-mid { border-left: 0; border-right: 0; border-top: 1px dashed rgba(241,237,224,0.25); border-bottom: 1px dashed rgba(241,237,224,0.25); padding: 4px 0 5px; margin: 4px 0; flex: none; }
.chh-board.side .chh-name { font-size: 10px; letter-spacing: 0.04em; justify-content: center; gap: 3px; }
.chh-board.side .chh-cell.on .chh-name::before { content: none; }
.chh-board.side .chh-cell.on { background: rgba(243,215,122,0.1); border-radius: 6px; }
.chh-board.side .chh-score { font-size: 26px; }
.chh-board.side .chh-pips { gap: 2px; margin-top: 2px; }
.chh-board.side .chh-pip { width: 8px; height: 8px; }
.chh-board.side .chh-small { font-size: 9px; letter-spacing: 0.03em; }
.chh-board.side .chh-val { font-size: 17px; }
.chh-board.side .chh-wind { font-size: 10px; line-height: 1.1; white-space: normal; }
.chh-cell { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; align-items: center; justify-content: flex-start; text-align: center; line-height: 1.05; white-space: nowrap; }
.chh-mid { flex: 1.15 1 0; border-left: 1px dashed rgba(241,237,224,0.25); border-right: 1px dashed rgba(241,237,224,0.25); padding: 0 4px; justify-content: center; gap: 2px; }
.chh-name { font-size: 12px; letter-spacing: 0.06em; text-transform: uppercase; color: ${HUD.chalkDim}; display: flex; align-items: center; gap: 5px; max-width: 100%; overflow: hidden; }
.chh-name span { overflow: hidden; text-overflow: ellipsis; }
.chh-cell.on .chh-name { color: ${HUD.chalkYellow}; }
.chh-cell.on .chh-name::before { content: '\\25B8'; font-size: 11px; }
.chh-score { font-family: ${HUD.numFont}; font-size: 28px; font-variant-numeric: tabular-nums lining-nums; margin-top: 1px; }
.chh-pips { display: flex; gap: 3px; height: 9px; margin-top: 3px; }
.chh-pip { width: 9px; height: 9px; border-radius: 2px; box-sizing: border-box; border: 1px solid rgba(241,237,224,0.55); }
.chh-pip.out { background: transparent !important; border-color: rgba(241,237,224,0.25); }
.chh-small { font-size: 11px; letter-spacing: 0.05em; text-transform: uppercase; color: ${HUD.chalkDim}; }
.chh-val { font-family: ${HUD.numFont}; font-size: 16px; font-variant-numeric: tabular-nums lining-nums; }
.chh-wind { font-size: 12px; color: ${HUD.duskText}; }
.chh-wind b { font-weight: normal; display: inline-block; color: ${HUD.glow}; }
.chh-sw { display: inline-block; width: 12px; height: 12px; border-radius: 3px; flex: 0 0 auto; box-shadow: inset 0 0 0 1px rgba(0,0,0,0.35); }

.chh-mid-pos { left: 50%; top: 50%; }
.chh-banner { padding: 8px 18px 9px; border-radius: 999px; background: rgba(42, 36, 64, 0.82); border: 1px solid rgba(255,191,107,0.55);
  color: ${HUD.duskText}; font-size: 24px; white-space: nowrap; box-shadow: 0 6px 16px ${HUD.shadow}; opacity: 0; transition: opacity 180ms ease-out; }
.chh-banner.show { opacity: 1; }
.chh-call { font-size: min(64px, 15vw); line-height: 1; white-space: nowrap; color: #fff2d6; letter-spacing: 0.01em;
  text-shadow: 0 0 18px rgba(255,170,70,0.85), 0 0 4px rgba(255,190,110,0.9), 0 3px 0 #6b3a12, 0 6px 14px rgba(0,0,0,0.6); opacity: 0; }
.chh-call.foul { color: #ffd9cf; text-shadow: 0 0 16px rgba(240,80,50,0.85), 0 3px 0 #5a160c, 0 6px 14px rgba(0,0,0,0.6); }
.chh-call.wash { color: ${HUD.chalkBlue}; text-shadow: 0 0 14px rgba(120,170,230,0.7), 0 3px 0 #1d2d48, 0 6px 14px rgba(0,0,0,0.6); }
.chh-call.go { animation: chh-call 1700ms cubic-bezier(0.2, 0.8, 0.3, 1) forwards; }
@keyframes chh-call { 0% { opacity: 0; transform: var(--chh-at) scale(0.55); } 12% { opacity: 1; transform: var(--chh-at) scale(1.08); }
  22% { transform: var(--chh-at) scale(1); } 78% { opacity: 1; } 100% { opacity: 0; transform: var(--chh-at) scale(1.02); } }
.chh-count { padding: 12px 18px 14px; border-radius: 12px; min-width: 250px; max-width: 92vw; background: linear-gradient(180deg, #27332f, ${HUD.slate});
  border: 3px solid ${HUD.slateEdge}; box-shadow: inset 0 0 0 1px rgba(0,0,0,0.5), 0 8px 22px ${HUD.shadow}; text-align: center; opacity: 0; transition: opacity 220ms ease-out; }
.chh-count.show { opacity: 0.96; }
.chh-count-title { font-size: 14px; letter-spacing: 0.08em; text-transform: uppercase; color: ${HUD.chalkDim}; }
.chh-count-row { display: flex; align-items: center; gap: 8px; justify-content: space-between; font-size: 18px; margin-top: 6px; }
.chh-count-row .who { display: flex; align-items: center; gap: 6px; min-width: 0; }
.chh-count-row .sum { font-family: ${HUD.numFont}; font-variant-numeric: tabular-nums lining-nums; color: ${HUD.chalkDim}; font-size: 15px; white-space: nowrap; }
.chh-count-row .raw { font-family: ${HUD.numFont}; font-size: 22px; min-width: 1.6em; text-align: right; }
.chh-count-verdict { margin-top: 8px; font-size: 26px; color: ${HUD.chalkYellow}; }
.chh-hint { padding: 9px 14px; border-radius: 10px; background: rgba(31, 42, 39, 0.92); border: 1px solid ${HUD.slateEdge}; font-size: 17px; line-height: 1.3;
  text-align: center; width: min(330px, 86vw); box-shadow: 0 4px 12px ${HUD.shadow}; }

.chh-choose { z-index: 5; pointer-events: auto; left: 50%; top: 50%; width: min(400px, 92vw); padding: 16px 16px 14px; border-radius: 14px;
  background: linear-gradient(180deg, #27332f, ${HUD.slate} 45%); border: 3px solid ${HUD.slateEdge}; box-shadow: inset 0 0 0 1px rgba(0,0,0,0.5), 0 12px 30px rgba(0,0,0,0.6); }
.chh-choose h2 { margin: 0 0 4px; font-size: 26px; font-weight: normal; text-align: center; color: ${HUD.chalk}; }
.chh-choose p { margin: 0 0 10px; font-size: 15px; text-align: center; color: ${HUD.chalkDim}; min-height: 1.2em; }
.chh-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.chh-style { display: flex; flex-direction: column; align-items: center; gap: 5px; padding: 8px 4px 7px; border-radius: 10px; min-height: 92px;
  border: 2px solid rgba(241,237,224,0.18); background: rgba(0,0,0,0.18); color: ${HUD.chalk}; font: 14px/1.15 ${HUD.font}; touch-action: manipulation; cursor: pointer; }
.chh-style .bag { width: 46px; height: 46px; border-radius: 9px; box-shadow: inset 0 -4px 6px rgba(0,0,0,0.35), inset 0 3px 4px rgba(255,255,255,0.18), 0 2px 4px rgba(0,0,0,0.5);
  display: flex; align-items: center; justify-content: center; font-size: 22px; line-height: 1; overflow: hidden; }
.chh-style.sel { border-color: ${HUD.chalkYellow}; background: rgba(243, 215, 122, 0.12); }
.chh-style.taken { opacity: 0.35; cursor: default; }
.chh-style:disabled { cursor: default; }
.chh-ready { margin-top: 12px; width: 100%; min-height: 54px; border-radius: 10px; border: 2px solid ${HUD.chalkYellow}; background: linear-gradient(180deg, #6b4a2c, #4a311b);
  color: ${HUD.chalk}; font: 22px/1 ${HUD.font}; touch-action: manipulation; cursor: pointer; }
.chh-ready:disabled { opacity: 0.45; cursor: default; }
.chh-seam { z-index: 4; }
`;

let hudLook = 0; // the scene in use: Cosmic has its own bag set (tuning.js bagStyles)

/** The cloth of a bag style as a CSS background (and an optional glyph for the star). */
export function swatchStyle(i, look = hudLook) {
  const set = bagStyles(look);
  const s = set[i] || set[0];
  if (s.cosmic) {
    const c = CLOTH[s.colour] || CLOTH.uvOrange;
    const base = css(c.base), alt = css(c.alt), acc = css(c.acc);
    const glyphs = { planet: '🪐', galaxy: '🌀', comet: '☄', stars: '✦', moon: '☾', grid: '' };
    const bg = s.pattern === 'grid'
      ? `repeating-linear-gradient(0deg, ${alt} 0 8%, transparent 8% 33%), repeating-linear-gradient(90deg, ${alt} 0 8%, transparent 8% 33%), ${base}`
      : s.pattern === 'galaxy'
        ? `radial-gradient(circle at 50% 50%, ${acc} 0 14%, ${alt} 15% 55%, ${base} 60%)`
        : base;
    return { bg, glyph: glyphs[s.pattern] || '', ink: s.pattern === 'planet' ? alt : acc };
  }
  const c = CLOTH[s.colour] || CLOTH.red;
  const base = css(c.base);
  const alt = css(c.alt);
  const altA = css(c.alt, 0.55);
  switch (s.pattern) {
    case 'stripe':
      return { bg: `repeating-linear-gradient(90deg, ${base} 0 22%, ${alt} 22% 34%)`, glyph: '', ink: alt };
    case 'check':
      return {
        bg: `repeating-linear-gradient(0deg, ${altA} 0 25%, transparent 25% 50%), repeating-linear-gradient(90deg, ${altA} 0 25%, transparent 25% 50%), ${base}`,
        glyph: '',
        ink: alt,
      };
    case 'star':
      return { bg: base, glyph: '★', ink: alt };
    case 'ticking':
      return { bg: `repeating-linear-gradient(90deg, ${base} 0 14%, ${alt} 14% 18%, ${base} 18% 24%, ${alt} 24% 26%)`, glyph: '', ink: alt };
    default:
      return { bg: base, glyph: '', ink: alt };
  }
}

function el(tag, cls, parent) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (parent) parent.append(e);
  return e;
}

/** A small square of a style's cloth. */
function swatch(i, size = 12) {
  const s = el('span', 'chh-sw');
  const sw = swatchStyle(i);
  s.style.background = sw.bg;
  s.style.width = `${size}px`;
  s.style.height = `${size}px`;
  return s;
}

/**
 * @returns the HUD. Everything is hidden until the runner shows it.
 */
export function createCornholeHud() {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  const nodes = [];
  const add = (e) => {
    document.body.append(e);
    nodes.push(e);
    return e;
  };

  // --- the scoreboard strip -------------------------------------------------------------------
  const board = add(el('div', 'chh chh-board'));
  board.style.display = 'none';
  const seatCell = () => {
    const cell = el('div', 'chh-cell', board);
    const name = el('div', 'chh-name', cell);
    const sw = el('span', 'chh-sw', name);
    const label = el('span', '', name);
    const score = el('div', 'chh-score', cell);
    const pips = el('div', 'chh-pips', cell);
    const pip = [];
    for (let i = 0; i < 4; i++) pip.push(el('span', 'chh-pip', pips));
    return { cell, sw, label, score, pips, pip };
  };
  const cellA = seatCell();
  const mid = el('div', 'chh-cell chh-mid', board);
  const midTop = el('div', 'chh-small', mid);
  const midVal = el('div', 'chh-val', mid);
  const midSub = el('div', 'chh-small', mid);
  const midWind = el('div', 'chh-wind', mid);
  const cellB = seatCell();
  board.append(cellB.cell); // after the middle

  function fillSeat(c, d) {
    c.label.textContent = d.name;
    c.score.textContent = d.score;
    c.cell.classList.toggle('on', !!d.on);
    if (d.style != null) {
      c.sw.style.display = '';
      c.sw.style.background = swatchStyle(d.style).bg;
    } else {
      c.sw.style.display = 'none';
    }
    const pipBg = d.style != null ? css((CLOTH[(bagStyles(hudLook)[d.style] || bagStyles(hudLook)[0]).colour] || CLOTH.red).base) : '';
    c.pips.style.display = d.pips == null ? 'none' : 'flex';
    for (let i = 0; i < 4; i++) {
      const p = c.pip[i];
      p.classList.toggle('out', d.pips == null || i >= d.pips);
      p.style.background = pipBg;
    }
  }

  /**
   * @param {{ a, b, midTop, midTopSide, midVal, midSub, wind, width, turned, side, bottom }} d a and b: { name, score, on, style, pips }
   */
  function setBoard(d) {
    if (!d) {
      board.style.display = 'none';
      return;
    }
    board.style.display = 'flex';
    board.classList.toggle('side', !!d.side);
    board.classList.toggle('turned', !!d.turned);
    board.classList.toggle('bottom', !!d.side && !!d.bottom);
    if (d.side) {
      // a tall screen (a phone): a slim column at the left edge (at the right and upside down
      // at the bottom for the far reader), out of the board's and the bags' way. Two iPads
      // (`bottom`): the same column in the bottom left corner, the edge nearest the player and
      // the far side of the screen from the seam, upright for them.
      board.style.width = '';
      board.style.transform = d.turned ? 'rotate(180deg)' : '';
      board.style.marginTop = !d.turned && !d.bottom && d.inset ? `${d.inset}px` : '';
      board.style.marginBottom = (d.turned || d.bottom) && d.inset ? `${d.inset}px` : '';
    } else {
      board.style.width = `${d.width}px`;
      board.style.transform = `translateX(-50%)${d.turned ? ' rotate(180deg)' : ''}`;
      // pushed in from its edge (clear of a ticket stack's name in that corner)
      board.style.marginTop = !d.turned && d.inset ? `${d.inset}px` : '';
      board.style.marginBottom = d.turned && d.inset ? `${d.inset}px` : '';
    }
    midTop.textContent = d.side && d.midTopSide ? d.midTopSide : d.midTop || '';
    fillSeat(cellA, d.a);
    fillSeat(cellB, d.b);
    midVal.textContent = d.midVal || '';
    midSub.textContent = d.midSub || '';
    midSub.style.display = d.midSub ? '' : 'none';
    if (d.wind) {
      midWind.style.display = '';
      midWind.textContent = '';
      const arrow = el('b', '', null);
      arrow.textContent = d.wind.dir < 0 ? '←' : '→';
      if (d.side) midWind.append(arrow, ` ${d.wind.word}`);
      else midWind.append(`Breeze `, arrow, ` ${d.wind.word}`);
    } else {
      midWind.style.display = 'none';
    }
  }

  // --- a pop-up at a screen point: the turn banner, the calls, the count, the help ------------
  /** Place `e` centred on (x, y) CSS px, turned or not. */
  function put(e, x, y, turned) {
    const at = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -50%)${turned ? ' rotate(180deg)' : ''}`;
    e.style.left = '0px';
    e.style.top = '0px';
    e.style.setProperty('--chh-at', at);
    e.style.transform = at;
  }

  const banners = [add(el('div', 'chh chh-banner')), add(el('div', 'chh chh-banner'))];
  let bannerTimer = 0;
  /** spots: [{ x, y, turned }] (one or two readers). */
  function banner(text, spots, ms = 1300) {
    clearTimeout(bannerTimer);
    banners.forEach((b, i) => {
      const s = spots && spots[i];
      if (!text || !s) {
        b.classList.remove('show');
        return;
      }
      b.textContent = text;
      put(b, s.x, s.y, s.turned);
      b.classList.add('show');
    });
    if (text && ms > 0) bannerTimer = setTimeout(() => banners.forEach((b) => b.classList.remove('show')), ms);
  }

  const calls = [add(el('div', 'chh chh-call')), add(el('div', 'chh chh-call'))];
  /** A big word for each reader. `kind`: '' | 'foul' | 'wash'. */
  function call(text, spots, kind = '') {
    calls.forEach((c, i) => {
      const s = spots && spots[i];
      c.classList.remove('go');
      if (!text || !s) return;
      c.className = `chh chh-call${kind ? ` ${kind}` : ''}`;
      c.textContent = text;
      put(c, s.x, s.y, s.turned);
      void c.offsetWidth; // restart the animation
      c.classList.add('go');
    });
  }

  const counts = [add(el('div', 'chh chh-count')), add(el('div', 'chh chh-count'))];
  /**
   * The round's count. `d`: { title, rows: [{ name, style, sum, raw }], verdict } or null.
   */
  function count(d, spots) {
    counts.forEach((c, i) => {
      const s = spots && spots[i];
      if (!d || !s) {
        c.classList.remove('show');
        return;
      }
      c.textContent = '';
      el('div', 'chh-count-title', c).textContent = d.title;
      for (const r of d.rows) {
        const row = el('div', 'chh-count-row', c);
        const who = el('div', 'who', row);
        if (r.style != null) who.append(swatch(r.style, 14));
        who.append(r.name);
        el('div', 'sum', row).textContent = r.sum;
        el('div', 'raw', row).textContent = r.raw;
      }
      if (d.verdict) el('div', 'chh-count-verdict', c).textContent = d.verdict;
      put(c, s.x, s.y, s.turned);
      c.classList.add('show');
    });
  }

  const hintEl = add(el('div', 'chh chh-hint'));
  hintEl.setAttribute('aria-live', 'polite');
  hintEl.style.display = 'none';
  function hint(text, spot) {
    hintEl.textContent = text || '';
    hintEl.style.display = text && spot ? 'block' : 'none';
    if (text && spot) put(hintEl, spot.x, spot.y, spot.turned);
  }

  // --- the bag chooser --------------------------------------------------------------------------
  const chooser = add(el('div', 'chh chh-choose'));
  chooser.style.display = 'none';
  chooser.setAttribute('role', 'dialog');
  chooser.setAttribute('aria-label', 'Pick your bags');
  const cTitle = el('h2', '', chooser);
  const cNote = el('p', '', chooser);
  const grid = el('div', 'chh-grid', chooser);
  const btns = bagStyles(0).map((_, i) => {
    const b = el('button', 'chh-style', grid);
    b.type = 'button';
    el('span', 'bag', b);
    el('span', '', b);
    b.addEventListener('click', () => chooserPick && chooserPick(i));
    return b;
  });
  // the buttons show the bags of the scene in use (the cosmic set has its own names and cloth)
  function paintButtons() {
    const set = bagStyles(hudLook);
    btns.forEach((b, i) => {
      const bag = b.firstChild;
      const sw = swatchStyle(i);
      bag.style.background = sw.bg;
      bag.style.color = sw.ink;
      bag.textContent = sw.glyph;
      b.lastChild.textContent = (set[i] || set[0]).name;
    });
  }
  paintButtons();
  const ready = el('button', 'chh-ready', chooser);
  ready.type = 'button';
  ready.textContent = 'Ready';
  ready.addEventListener('click', () => chooserReady && chooserReady());
  let chooserPick = null;
  let chooserReady = null;

  /**
   * d: { title, note, sel, taken, done, turned, onPick, onReady } or null to hide.
   * `done`: this player is ready (the grid and the button are off, the note says why).
   */
  function choose(d) {
    if (!d) {
      chooser.style.display = 'none';
      return;
    }
    chooser.style.display = 'block';
    chooser.style.transform = `translate(-50%, -50%)${d.turned ? ' rotate(180deg)' : ''}`;
    cTitle.textContent = d.title;
    cNote.textContent = d.note || '';
    chooserPick = d.onPick;
    chooserReady = d.onReady;
    btns.forEach((b, i) => {
      const taken = i === d.taken;
      b.classList.toggle('sel', i === d.sel);
      b.classList.toggle('taken', taken);
      b.disabled = !!d.done || taken;
      b.setAttribute('aria-pressed', i === d.sel ? 'true' : 'false');
    });
    ready.disabled = !!d.done;
    ready.textContent = d.done ? 'Ready' : 'Ready';
    ready.style.visibility = d.done ? 'hidden' : 'visible';
  }

  // --- the seam target (the host lines the iPads up) ---------------------------------------------
  const seam = add(document.createElementNS('http://www.w3.org/2000/svg', 'svg'));
  seam.setAttribute('class', 'chh chh-seam');
  seam.style.display = 'none';
  seam.innerHTML =
    '<g fill="none" stroke-linecap="butt"><g stroke="rgba(20,16,10,0.85)" stroke-width="8"><circle cx="0" cy="0" r="1"/><path d="M-1.3-1.3L1.3 1.3M1.3-1.3L-1.3 1.3"/></g>' +
    '<g stroke="#fff6dc" stroke-width="3.5"><circle cx="0" cy="0" r="1"/><path d="M-1.3-1.3L1.3 1.3M1.3-1.3L-1.3 1.3"/></g></g>';
  /** The ring of radius r (CSS px) centred at (x, y), or null to hide it. */
  function seamTarget(x, y, r) {
    if (x == null) {
      seam.style.display = 'none';
      return;
    }
    const s = 1.5 * r;
    seam.style.display = 'block';
    seam.setAttribute('width', String(Math.ceil(2 * s)));
    seam.setAttribute('height', String(Math.ceil(2 * s)));
    seam.setAttribute('viewBox', '-1.5 -1.5 3 3');
    seam.style.left = `${Math.round(x - s)}px`;
    seam.style.top = `${Math.round(y - s)}px`;
    for (const g of seam.querySelectorAll('g g')) g.setAttribute('stroke-width', g.getAttribute('stroke') === '#fff6dc' ? String(3.5 / r) : String(8 / r));
  }

  return {
    setBoard,
    banner,
    call,
    count,
    hint,
    choose,
    seamTarget,
    /** The scene in use (0..2): the bag choices and swatches follow it. */
    setLook(i) {
      const n = Number(i) | 0;
      if (n === hudLook) return;
      hudLook = n;
      paintButtons();
    },
    /** The board's own height, for placing things under it. */
    get boardEl() {
      return board;
    },
    dispose() {
      clearTimeout(bannerTimer);
      chooserPick = null;
      chooserReady = null;
      for (const n of nodes) n.remove();
      style.remove();
    },
  };
}
