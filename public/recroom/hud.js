// Rec Room scoreboard: duo bar or two solo cards, the message, the round
// summary line and the match-over card. See docs/rec-room/CONTRACT.md section 15.
//
//   const hud = createHud();
//   hud.update(model)   // every frame; the DOM is built once and only changed fields are written
//   hud.hide()          // back in the lobby
//   hud.onAgain = fn    // "Play again" was pressed

import { PUCK, INK } from './games/shuffleboard/theme.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const BUMP_MS = 700;
const CARD_MAX_W = 190;
const CARD_GAP = 12;
const TIGHT_MARGIN = 110;

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

function svgEl(tag, attrs) {
  const e = document.createElementNS(SVG_NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
}

/** One puck dot: filled disc in the seat colour with its marking in INK. */
function makeDot(seat) {
  const p = PUCK[seat] || PUCK[0];
  const svg = svgEl('svg', { viewBox: '-6 -6 12 12', width: '14', height: '14', class: 'hud-dot' });
  svg.style.setProperty('--c', p.fill);
  svg.append(svgEl('circle', { class: 'body', r: '5' }));
  if (p.mark === 'cross') {
    svg.append(svgEl('path', { class: 'mark', d: 'M-2.4 -2.4L2.4 2.4M2.4 -2.4L-2.4 2.4', stroke: INK, 'stroke-width': '1.6', 'stroke-linecap': 'round', fill: 'none' }));
  } else {
    svg.append(svgEl('circle', { class: 'mark', r: '2.4', stroke: INK, 'stroke-width': '1.6', fill: 'none' }));
  }
  return svg;
}

/** One player's line: score, name, "last shot" tag, puck dots. Writes only what changed. */
function makeRow() {
  const root = el('div', 'hud-row');
  const score = el('div', 'hud-score', '0');
  const meta = el('div', 'hud-meta');
  const nameLine = el('div', 'hud-nameline');
  const name = el('span', 'hud-name');
  const tag = el('span', 'hud-tag hidden', 'last shot');
  const dots = el('div', 'hud-dots');
  nameLine.append(name, tag);
  meta.append(nameLine, dots);
  root.append(score, meta);

  const c = { score: undefined, name: '', hammer: null, dotsKey: '', left: -1 };
  let dotEls = [];
  let bumpTimer = 0;

  function bump() {
    clearTimeout(bumpTimer);
    score.classList.remove('bump');
    void score.offsetWidth; // restart the animation
    score.classList.add('bump');
    bumpTimer = setTimeout(() => score.classList.remove('bump'), BUMP_MS);
  }

  return {
    root,
    set(seat, label, scoreVal, left, n, hammer) {
      if (c.name !== label) {
        c.name = label;
        name.textContent = label;
      }
      if (c.score !== scoreVal) {
        const up = c.score !== undefined && scoreVal > c.score; // not on a reset to 0
        c.score = scoreVal;
        score.textContent = String(scoreVal);
        if (up) bump();
      }
      if (c.hammer !== hammer) {
        c.hammer = hammer;
        tag.classList.toggle('hidden', !hammer);
      }
      const key = seat + ':' + n;
      if (c.dotsKey !== key) {
        c.dotsKey = key;
        c.left = -1;
        dots.textContent = '';
        dotEls = [];
        for (let i = 0; i < n; i++) {
          const d = makeDot(seat);
          dotEls.push(d);
          dots.append(d);
        }
      }
      if (c.left !== left) {
        c.left = left;
        // Filled dots first, then outlines: `left` pucks are still to shoot.
        for (let i = 0; i < dotEls.length; i++) dotEls[i].classList.toggle('used', i >= left);
      }
    },
  };
}

export function createHud() {
  const hud = { onAgain: null, update, hide };
  const banner = document.getElementById('banner');

  // --- build the DOM once -------------------------------------------------------
  const root = el('div', 'hud hidden');
  root.id = 'hud';

  // duo bar
  const bar = el('div', 'hud-bar hidden');
  bar.id = 'hud-bar';
  const barL = makeRow();
  const barR = makeRow();
  barR.root.classList.add('right');
  const barMid = el('div', 'hud-mid');
  const barMsg = el('div', 'hud-msg');
  const barRound = el('div', 'hud-round');
  barMid.append(barMsg, barRound);
  bar.append(barL.root, barMid, barR.root);

  // solo cards
  const cards = [0, 1].map((i) => {
    const card = el('div', 'hud-card hidden' + (i === 1 ? ' top' : ''));
    card.id = 'hud-card-' + i;
    const rows = [makeRow(), makeRow()];
    const round = el('div', 'hud-round');
    card.append(rows[0].root, rows[1].root, round);
    return { card, rows, round };
  });

  // summary line (solo draws it twice)
  const sumA = el('div', 'hud-summary hidden');
  sumA.id = 'hud-summary';
  const sumB = el('div', 'hud-summary flip hidden');
  sumB.id = 'hud-summary-flip';

  // match over
  const over = el('div', 'hud-over hidden');
  over.id = 'hud-over';
  const overCard = el('div', 'hud-over-card');
  const overTitle = el('div', 'hud-over-title');
  const overScore = el('div', 'hud-over-score');
  const again = el('button', 'btn primary hud-again', 'Play again');
  again.id = 'hud-again';
  again.type = 'button';
  again.addEventListener('click', () => {
    if (typeof hud.onAgain === 'function') hud.onAgain();
  });
  overCard.append(overTitle, overScore, again);
  over.append(overCard);

  root.append(bar, cards[0].card, cards[1].card, sumA, sumB, over);
  document.body.append(root);

  // --- change detection ---------------------------------------------------------
  // Last rendered values; every write below is guarded by a compare.
  const c = {
    shown: false,
    mode: '',
    roundKey: '',
    msg: undefined,
    bannerHidden: undefined,
    flip: undefined,
    sum: '',
    over: '',
    lr: { x: NaN, y: NaN, w: NaN, h: NaN },
    layoutDirty: true,
  };
  window.addEventListener('resize', () => {
    c.layoutDirty = true;
  });

  // Boolean visibility cache for the plain elements.
  const vis = new Map();
  function show(node, on) {
    if (vis.get(node) !== on) {
      vis.set(node, on);
      node.classList.toggle('hidden', !on);
    }
  }

  function layoutCards(lr) {
    const vw = window.innerWidth;
    const leftMargin = lr.x;
    const rightMargin = vw - (lr.x + lr.w);
    const l = cards[0].card;
    const r = cards[1].card;
    const wl = Math.max(56, Math.min(CARD_MAX_W, leftMargin - CARD_GAP - 4));
    const wr = Math.max(56, Math.min(CARD_MAX_W, rightMargin - CARD_GAP - 4));
    l.style.width = wl + 'px';
    l.style.left = Math.max(0, lr.x - CARD_GAP - wl) + 'px';
    r.style.width = wr + 'px';
    r.style.left = lr.x + lr.w + CARD_GAP + 'px';
    l.classList.toggle('tight', leftMargin < TIGHT_MARGIN);
    r.classList.toggle('tight', rightMargin < TIGHT_MARGIN);
  }

  function summaryText(m) {
    const s = m.summary;
    if (!s) return '';
    if (s.winner === null || s.winner === undefined || !s.points) return 'No score';
    const who = m.mode === 'solo' ? 'Player ' + (s.winner + 1) : s.winner === m.seat ? 'You' : 'Them';
    return '+' + s.points + ' ' + who;
  }

  function overTexts(m) {
    const o = m.over;
    if (!o) return null;
    if (m.mode === 'solo') {
      return { title: 'Player ' + (o.winner + 1) + ' wins', score: m.scores[0] + ' – ' + m.scores[1] };
    }
    const me = m.seat;
    return { title: o.winner === me ? 'You win' : 'You lose', score: m.scores[me] + ' – ' + m.scores[1 - me] };
  }

  function update(m) {
    if (!m) return;
    if (!c.shown) {
      c.shown = true;
      root.classList.remove('hidden');
      c.msg = undefined;
      c.bannerHidden = undefined;
      c.flip = undefined;
    }
    const solo = m.mode === 'solo';
    const modeKey = solo ? 'solo' : 'duo';
    if (c.mode !== modeKey) {
      c.mode = modeKey;
      root.classList.toggle('solo', solo);
      root.classList.toggle('duo', !solo);
      c.layoutDirty = true;
    }
    const n = m.pucksEach;

    // players
    if (solo) {
      show(bar, false);
      show(cards[0].card, true);
      show(cards[1].card, true);
      for (let i = 0; i < 2; i++) {
        const rows = cards[i].rows;
        const other = 1 - i;
        rows[0].set(i, 'Player ' + (i + 1), m.scores[i], m.left[i], n, m.hammer === i);
        rows[1].set(other, 'Player ' + (other + 1), m.scores[other], m.left[other], n, m.hammer === other);
      }
    } else {
      show(bar, true);
      show(cards[0].card, false);
      show(cards[1].card, false);
      const me = m.seat === 1 ? 1 : 0;
      barL.set(me, 'You', m.scores[me], m.left[me], n, m.hammer === me);
      barR.set(1 - me, 'Them', m.scores[1 - me], m.left[1 - me], n, m.hammer === 1 - me);
    }

    // round and target, once
    const roundKey = m.round + '·' + m.target;
    if (c.roundKey !== roundKey) {
      c.roundKey = roundKey;
      const t = 'Round ' + m.round + ' · first to ' + m.target;
      barRound.textContent = t;
      cards[0].round.textContent = t;
      cards[1].round.textContent = t;
    }

    // cards follow the lane
    if (solo) {
      const lr = m.laneRect;
      if (lr && (c.layoutDirty || lr.x !== c.lr.x || lr.y !== c.lr.y || lr.w !== c.lr.w || lr.h !== c.lr.h)) {
        c.lr = { x: lr.x, y: lr.y, w: lr.w, h: lr.h };
        c.layoutDirty = false;
        layoutCards(lr);
      }
    }

    // message: bar centre in duo, #banner pill in solo
    const msg = m.message || '';
    if (c.msg !== msg) {
      c.msg = msg;
      barMsg.textContent = msg;
      if (banner) banner.textContent = msg;
    }
    if (banner) {
      const bh = !solo || !msg;
      if (c.bannerHidden !== bh) {
        c.bannerHidden = bh;
        banner.classList.toggle('hidden', bh);
      }
    }
    // flip: the table faces Player 2, so the empty (shooter's) half is the top one
    const flip = solo && !!m.flip;
    if (c.flip !== flip) {
      c.flip = flip;
      root.classList.toggle('flip', flip);
      if (banner) banner.classList.toggle('flip', flip);
    }

    // round summary
    const sum = summaryText(m);
    const sumKey = (solo ? 's' : 'd') + sum;
    if (c.sum !== sumKey) {
      c.sum = sumKey;
      sumA.textContent = sum;
      sumB.textContent = sum;
      show(sumA, !!sum);
      show(sumB, !!sum && solo);
    }

    // match over
    const ot = overTexts(m);
    const overKey = ot ? ot.title + '|' + ot.score : '';
    if (c.over !== overKey) {
      c.over = overKey;
      if (ot) {
        overTitle.textContent = ot.title;
        overScore.textContent = ot.score;
      }
      show(over, !!ot);
    }
  }

  function hide() {
    c.shown = false;
    root.classList.add('hidden');
    if (banner) {
      banner.classList.add('hidden');
      c.bannerHidden = true;
    }
    c.msg = undefined;
    c.flip = undefined;
    c.sum = '';
    c.over = '';
    vis.clear();
    for (const n of [bar, cards[0].card, cards[1].card, sumA, sumB, over]) n.classList.add('hidden');
  }

  return hud;
}
