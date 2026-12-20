// Rec Room scoreboard: duo bar or two solo cards, the message, the round
// summary line and the match-over card. See docs/rec-room/CONTRACT.md sections 15 and 22.
// On two iPads the bar sits at each iPad's own outer edge, the player's end (the menu button stays in the
// upper right corner of each iPad; CONTRACT-shuffle3d.md section 7).
//
//   const hud = createHud();
//   hud.update(model)   // every frame; the DOM is built once and only changed fields are written
//   hud.hide()          // back in the lobby
//   hud.onAgain / hud.onOptions / hud.onLeave = fn   // the buttons of the match-over card
//   hud.overFront   // a full-screen layer over the card for the 3D paper strips (CONTRACT 36.3)
//   hud.overCard, hud.overTix   // the match-over card and its tickets row: main.js hangs the
//                               // ticket strips from the card (CONTRACT.md section 32)
//
// Every rule lives in hud.css (loaded by index.html).

import { PUCK } from './games/shuffleboard/theme.js';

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

/** One puck dot: a disc in the seat's resin colour with the puck's brass rim and thin brass ring. */
function makeDot(seat) {
  const p = PUCK[seat] || PUCK[0];
  const svg = svgEl('svg', { viewBox: '-6 -6 12 12', width: '14', height: '14', class: 'hud-dot' });
  svg.style.setProperty('--c', p.fill);
  svg.append(svgEl('circle', { class: 'body', r: '5' }));
  svg.append(svgEl('circle', { class: 'mark', r: '2.7', fill: 'none' }));
  return svg;
}

let measureCtx = null;
/** Make the text of `node` (already shown) fit its width: the stylesheet's size, or smaller when the line is long. */
function fitLine(node, text) {
  node.style.fontSize = '';
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  const cs = getComputedStyle(node);
  const base = parseFloat(cs.fontSize);
  const room = node.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 24;
  if (!(base > 0) || !(room > 0)) return;
  measureCtx.font = `${cs.fontWeight} ${base}px ${cs.fontFamily}`;
  const w = measureCtx.measureText(text).width;
  if (w > room) node.style.fontSize = `${Math.floor((base * room) / w)}px`;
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

  const c = { score: undefined, name: '', hammer: null, turn: null, dotsKey: '', left: -1 };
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
    set(seat, label, scoreVal, left, n, hammer, turn) {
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
      if (c.turn !== turn) {
        c.turn = turn;
        root.classList.toggle('turn', turn);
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
  const hud = { onAgain: null, onOptions: null, onLeave: null, update, hide };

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

  // one-iPad message pill
  const banner = el('div', 'hud-banner hidden');

  // summary line (solo draws it twice)
  const sumA = el('div', 'hud-summary hidden');
  sumA.id = 'hud-summary';
  const sumB = el('div', 'hud-summary flip hidden');
  sumB.id = 'hud-summary-flip';

  // match over
  const over = el('div', 'hud-over hidden');
  over.setAttribute('role', 'dialog');
  over.setAttribute('aria-modal', 'true');
  over.setAttribute('aria-label', 'Match over');
  over.id = 'hud-over';
  const overCard = el('div', 'hud-over-card');
  const overTitle = el('div', 'hud-over-title');
  const overScore = el('div', 'hud-over-score');
  const overNote = el('div', 'hud-over-note hidden');
  const overTix = el('div', 'hud-over-tix');
  function button(cls, text, id, key) {
    const b = el('button', cls, text);
    b.id = id;
    b.type = 'button';
    b.addEventListener('click', () => {
      if (typeof hud[key] === 'function') hud[key]();
    });
    return b;
  }
  const again = button('btn primary hud-again', 'Play again', 'hud-again', 'onAgain');
  const options = button('btn hud-options hidden', 'Change options', 'hud-options', 'onOptions');
  const leave = button('btn quiet hud-leave', 'Change game', 'hud-leave', 'onLeave');
  overCard.append(overTitle, overScore, overTix, again, options, leave, overNote);
  // the strips' layer: above the dim and the card, under the corner stacks (CONTRACT 36.3). It takes no touches.
  const overFront = el('div', 'hud-over-front');
  over.append(overCard, overFront);

  hud.overCard = overCard;
  hud.overTix = overTix;
  hud.overFront = overFront;
  root.append(bar, cards[0].card, cards[1].card, banner, sumA, sumB, over);
  document.body.append(root);

  // --- change detection ---------------------------------------------------------
  // Last rendered values; every write below is guarded by a compare.
  const c = {
    shown: false,
    mode: '',
    roundKey: '',
    msg: undefined,
    flip: undefined,
    twoSided: undefined,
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

  function labelOf(m, seat, me) {
    if (m.labels && m.labels[seat] != null) return String(m.labels[seat]);
    if (m.mode === 'solo') return 'Player ' + (seat + 1);
    return seat === me ? 'You' : 'Them';
  }

  function update(m) {
    if (!m) return;
    if (!c.shown) {
      c.shown = true;
      root.classList.remove('hidden');
      c.msg = undefined;
      c.flip = undefined;
    }
    const solo = m.mode === 'solo';
    const two = solo && m.twoSided !== false; // a player at each end
    const modeKey = solo ? 'solo' : 'duo';
    if (c.mode !== modeKey) {
      c.mode = modeKey;
      root.classList.toggle('solo', solo);
      root.classList.toggle('duo', !solo);
      c.layoutDirty = true;
    }
    if (c.twoSided !== two) {
      c.twoSided = two;
      root.classList.toggle('one-sided', solo && !two);
      c.layoutDirty = true;
    }
    const n = m.pucksEach;
    const me = m.seat === 1 ? 1 : 0;
    const l0 = labelOf(m, 0, me);
    const l1 = labelOf(m, 1, me);
    const labels = [l0, l1];

    // players
    if (solo) {
      show(bar, false);
      show(cards[0].card, true);
      show(cards[1].card, two);
      for (let i = 0; i < (two ? 2 : 1); i++) {
        const rows = cards[i].rows;
        const other = 1 - i;
        rows[0].set(i, labels[i], m.scores[i], m.left[i], n, m.hammer === i, m.turn === i);
        rows[1].set(other, labels[other], m.scores[other], m.left[other], n, m.hammer === other, m.turn === other);
      }
    } else {
      show(bar, true);
      show(cards[0].card, false);
      show(cards[1].card, false);
      const you = me;
      const them = 1 - me;
      barL.set(you, labels[you], m.scores[you], m.left[you], n, m.hammer === you, m.turn === you);
      barR.set(them, labels[them], m.scores[them], m.left[them], n, m.hammer === them, m.turn === them);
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

    // message: bar centre in duo, the .hud-banner pill in solo
    const msg = m.message || '';
    if (c.msg !== msg) {
      c.msg = msg;
      barMsg.textContent = msg;
      banner.textContent = msg;
    }
    show(banner, solo && !!msg);
    // flip: the shooter sits at the top edge, so the empty half is the top one
    const flip = two && !!m.flip;
    if (c.flip !== flip) {
      c.flip = flip;
      root.classList.toggle('flip', flip);
    }

    // round summary; one-sided shows only the upright line
    const sum = typeof m.summaryText === 'string' ? m.summaryText : '';
    const sumKey = (solo ? (two ? 's2' : 's1') : 'd') + window.innerWidth + '·' + sum;
    if (c.sum !== sumKey) {
      c.sum = sumKey;
      sumA.textContent = sum;
      sumB.textContent = sum;
      show(sumA, !!sum);
      show(sumB, !!sum && two);
      // A long line (Difference reads both sides' totals) shrinks to fit the screen's width.
      if (sum) {
        fitLine(sumA, sum);
        if (two) fitLine(sumB, sum);
      }
    }

    // match over
    const o = m.over;
    const overKey = o ? [o.title, o.score, o.canOptions ? 1 : 0, o.note || ''].join('|') : '';
    if (c.over !== overKey) {
      c.over = overKey;
      if (o) {
        overTitle.textContent = o.title || '';
        overScore.textContent = o.score || '';
        overNote.textContent = o.note || '';
        show(options, !!o.canOptions);
        show(overNote, !!o.note);
      }
      show(over, !!o);
    }
  }

  function hide() {
    c.shown = false;
    c.mode = '';
    root.classList.add('hidden');
    c.msg = undefined;
    c.flip = undefined;
    c.sum = '';
    c.over = '';
    vis.clear();
    for (const n of [bar, cards[0].card, cards[1].card, banner, sumA, sumB, over]) n.classList.add('hidden');
  }

  return hud;
}
