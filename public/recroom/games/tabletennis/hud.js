// Ping Pong: the words over the scene. The score is in the scene (view.js); here are who serves, how each
// point ended, game point and deuce, the winner, waiting for the other device, and the ring that lines two
// screens up. Everything lies over the table on the player's own half, faces that player, and is gone
// while the ball is in play. Nothing here takes a touch.
//
//   const hud = createHud({ kind: 'duo' | 'bot' | 'pass', me: 'host' | 'guest' });
//   hud.place(view, 0 | 1);                    // after a resize, a new view or scene
//   hud.setLook(i);
//   hud.update(state, { wait, sub, cover });    // every frame; the DOM is touched only when a word changes
//   hud.ring({ x, y, r } | null);  hud.dispose();
//
// wordsFor() is plain JavaScript: what a player reads is worked out from the match alone, so it is right
// after a rejoin too.

import { endOf } from './court.js';

const THEY = { bot: 'The computer', duo: 'They', pass: 'They' };

/** How a point ended, for the player on `side`: plain words, no table tennis terms. */
function reason(s, side, kind) {
  const { to, why } = s.point;
  const lost = side !== to; // this player's fault, or their miss
  const they = THEY[kind];
  const serve = s.serve && s.rally <= 1;
  switch (why) {
    case 'net':
      return lost ? 'You hit the net' : `${they} hit the net`;
    case 'long':
      return lost ? 'You hit it too far' : `${they} hit it too far`;
    case 'wide':
      return lost ? 'You hit it off the side' : `${they} hit it off the side`;
    case 'own-half':
      if (serve) return lost ? 'Your serve did not go over' : 'The serve did not go over';
      return lost ? 'It bounced on your own side' : 'It bounced on their own side';
    case 'double':
      return lost ? 'It bounced twice on your side' : 'It bounced twice';
    default:
      if (serve) return lost ? 'The serve got past you' : 'Your serve got past them';
      return lost ? 'You missed the ball' : `${they} missed the ball`;
  }
}

/** Game point and deuce: { line, hot }, or null. */
function stake(s, side) {
  const [a, b] = side === 'host' ? s.score : [s.score[1], s.score[0]];
  const t = s.target;
  if (a === b && a >= t - 1) return { line: 'Deuce: win by two', hot: true };
  if (a >= t - 1 && a > b) return { line: 'Game point for you', hot: true };
  if (b >= t - 1 && b > a) return { line: 'Game point for them', hot: true };
  return null;
}

/** What the player on `side` reads now: { big, small, tone: 'good' | 'bad' | 'plain' }, or null. */
export function wordsFor(s, side, kind) {
  const they = THEY[kind];
  if (s.phase === 'over') return { big: s.winner === side ? 'You win!' : kind === 'bot' ? 'The computer wins' : 'They win', small: s.point ? reason(s, side, kind) : '', tone: s.winner === side ? 'good' : 'bad' };
  if (s.phase === 'point') {
    if (!s.point) return null;
    const won = s.point.to === side;
    return { big: won ? 'Your point' : kind === 'bot' ? 'The computer’s point' : 'Their point', small: reason(s, side, kind), tone: won ? 'good' : 'bad' };
  }
  if (s.phase === 'serve') {
    const at = stake(s, side);
    const mine = s.server === side;
    const early = s.score[0] + s.score[1] < 4;
    return { big: mine ? 'Your serve' : kind === 'bot' ? 'The computer serves' : `${they} serve`, small: at ? at.line : mine && early ? 'Swipe towards the net' : '', tone: at ? 'hot' : 'plain' };
  }
  return null;
}

const CSS_ID = 'tabletennis-hud-styles';
const CSS = `
.tt-hud { position: fixed; inset: 0; z-index: 3; pointer-events: none; overflow: hidden; -webkit-user-select: none; user-select: none;
  font-family: "Avenir Next Condensed", "Avenir Next", "Helvetica Neue", system-ui, sans-serif; text-align: center; color: #fff; }
.tt-say { position: absolute; width: 0; height: 0; opacity: 0; transition: opacity 0.16s ease-out; }
.tt-say.on { opacity: 1; }
.tt-say > div { position: absolute; left: 0; top: 0; width: max-content; max-width: var(--tt-w); transform: translate(-50%, -50%); }
.tt-big { font-weight: 800; font-size: var(--tt-f); line-height: 1.02; letter-spacing: 0.01em; text-wrap: balance; text-shadow: 0 2px 3px rgba(0,0,0,0.55), 0 0 26px rgba(0,0,0,0.6); }
.tt-small { font-weight: 600; font-size: calc(var(--tt-f) * 0.5); line-height: 1.15; margin-top: 0.3em; text-wrap: balance; text-shadow: 0 1px 3px rgba(0,0,0,0.8), 0 0 16px rgba(0,0,0,0.7); }
.tt-small:empty { display: none; }
.tt-say.good .tt-big { color: var(--tt-good); }
.tt-say.hot .tt-small { color: var(--tt-good); }
.tt-cover { position: absolute; inset: 0; background: #0b0c10; display: flex; align-items: center; justify-content: center; font-weight: 600; font-size: 24px; color: #cfd2da; transition: opacity 0.35s; }
.tt-cover.off { opacity: 0; }
.tt-ring { position: absolute; left: 0; top: 0; width: 100%; height: 100%; }
@media (prefers-reduced-motion: reduce) { .tt-say, .tt-cover { transition: none; } }
`;
const GOOD = ['#ffd65a', '#ffd48a', '#8ff5ff'];

export function createHud({ kind, me }) {
  if (!document.getElementById(CSS_ID)) {
    const st = document.createElement('style');
    st.id = CSS_ID;
    st.textContent = CSS;
    document.head.append(st);
  }
  const root = document.createElement('div');
  root.className = 'tt-hud';
  const div = (cls, into) => {
    const e = document.createElement('div');
    if (cls) e.className = cls;
    into.append(e);
    return e;
  };
  const cover = div('tt-cover', root);
  cover.textContent = 'Setting up the table…';
  const blocks = (kind === 'pass' ? ['host', 'guest'] : [me]).map((side) => {
    const el = div('tt-say', root);
    const box = div('', el);
    const b = { side, el, big: div('tt-big', box), small: div('tt-small', box), sig: '' };
    if (side === me) el.setAttribute('aria-live', 'polite');
    return b;
  });
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'tt-ring');
  svg.style.display = 'none';
  root.append(svg);
  document.body.append(root);

  function say(b, w) {
    const sig = w ? `${w.big}|${w.small}|${w.tone}` : '';
    if (sig === b.sig) return;
    b.sig = sig;
    if (!w) return b.el.classList.remove('on'); // the words stay while they fade
    b.big.textContent = w.big;
    b.small.textContent = w.small || '';
    b.el.className = `tt-say on ${w.tone}`;
  }

  return {
    el: root,
    blocks,
    place(view, viewI) {
      const W = window.innerWidth;
      const H = window.innerHeight;
      const off = viewI === 1 ? 0.4 : 0.68; // m from the net: clear of the server's ball and paddle
      for (const b of blocks) {
        const at = view.toScreen(0, endOf(b.side) * off, 0);
        const edge = Math.abs(view.toScreen(0.7, endOf(b.side) * off, 0).x - at.x) * 2;
        b.el.style.left = `${at.x}px`;
        b.el.style.top = `${Math.min(H - 60, Math.max(60, at.y))}px`;
        b.el.style.transform = b.side !== me ? 'rotate(180deg)' : '';
        b.el.style.setProperty('--tt-w', `${Math.round(Math.min(W - 24, Math.max(edge, 240)))}px`);
        b.el.style.setProperty('--tt-f', `${Math.round(Math.min(72, Math.max(26, edge * (viewI === 1 ? 0.15 : 0.115))))}px`);
      }
    },
    setLook(i) {
      root.style.setProperty('--tt-good', GOOD[i] || GOOD[0]);
    },
    /** `wait`: a line in place of the match's words (or ''), `sub` a smaller one below it; `cover`: the picture is not there yet. */
    update(s, { wait = '', sub = '', cover: covered = false, quiet = false } = {}) {
      cover.classList.toggle('off', !covered);
      for (const b of blocks) say(b, covered || quiet ? null : wait ? { big: wait, small: sub, tone: 'plain' } : wordsFor(s, b.side, kind));
    },
    /** The ring across the seam: half on each screen, round when the gap is right. */
    ring(c) {
      svg.style.display = c ? '' : 'none';
      if (!c) return;
      const mark = (col, w) => `<g fill="none" stroke="${col}" stroke-width="${w}"><circle cx="${c.x}" cy="${c.y}" r="${c.r}"/><path d="M${c.x - c.r * 1.4} ${c.y - c.r * 1.4}L${c.x + c.r * 1.4} ${c.y + c.r * 1.4}M${c.x + c.r * 1.4} ${c.y - c.r * 1.4}L${c.x - c.r * 1.4} ${c.y + c.r * 1.4}"/></g>`;
      svg.innerHTML = mark('rgba(0,0,0,0.7)', 9) + mark('#fff', 4);
    },
    words: () => blocks.map((b) => (b.sig ? { side: b.side, big: b.big.textContent, small: b.small.textContent } : null)),
    dispose() {
      root.remove();
    },
  };
}

