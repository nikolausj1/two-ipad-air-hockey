// Foosball: the words over the picture. The score and each goal are in the picture itself (view.js). Here are the
// serve, a hint for the two handles that is gone once both have been used, what the match is waiting for, and the
// ring that lines two screens up. Nothing here takes a touch.
//
//   const hud = createHud({ kind: 'duo' | 'bot' | 'pass', me: 'host' | 'guest' });
//   hud.place(view, 0 | 1);                 // after a resize, a new view or scene
//   hud.update(match, { wait, sub, cover, quiet, hint });    // every frame; the DOM is touched only when a word changes
//   hud.ring({ x, y, r } | null);  hud.dispose();
//
// Where the words are: never on the playfield while the ball is on it, nor on a pad or a number. Above: in the strip
// under a player's pads, which is narrow, so there are one or two short lines, facing that player. Behind: over the
// table's far end, against the room. Only what the match stands still for is said in the middle of the table.
//
// wordsFor() is plain JavaScript: what a player reads is worked out from the match alone, so it is right after a
// rejoin too.

import { endOf } from './table.js';

const SERVE_S = 0.9; // the serve's words stay this long into play

/**
 * What the player on `side` reads now: { big, small }, or null. `hint`: 1 or 2 handles still to be tried, 'back' when
 * the ball lies at rest behind this player's men, or 0. `short`: words that fit between the names of the two pads.
 */
export function wordsFor(s, side, kind, hint = 0, short = false) {
  const serve = s.phase === 'serve' || (s.phase === 'play' && s.since < SERVE_S);
  if (serve) {
    const [a, b] = side === 'host' ? s.score : [s.score[1], s.score[0]];
    const start = a + b === 0;
    const big = s.server === side ? 'Your ball' : kind === 'bot' ? 'The computer’s ball' : 'Their ball';
    const small = start ? `First to ${s.target}` : a === s.target - 1 && b === a ? 'The next goal wins' : a === s.target - 1 ? 'One more goal wins it' : b === s.target - 1 ? 'They need one more' : '';
    return { big, small };
  }
  if (s.phase === 'play' && hint === 'back') return { big: 'Pull back slowly', small: short ? 'Ball behind your men' : 'The ball is behind your men' };
  if (s.phase === 'play' && hint) {
    if (short) return { big: 'Slide to move', small: 'Flick to kick' };
    return hint === 1 ? { big: 'Slide to move, flick to kick', small: 'One finger works all the men' } : { big: 'Slide to move, flick to kick', small: 'One thumb on each handle' };
  }
  return null;
}

const CSS_ID = 'foosball-hud-styles';
const CSS = `
.fb-hud { position: fixed; inset: 0; z-index: 3; pointer-events: none; overflow: hidden; -webkit-user-select: none; user-select: none;
  font-family: "Avenir Next Condensed", "Avenir Next", "Helvetica Neue", system-ui, sans-serif; text-align: center; color: #fff; }
.fb-say { position: absolute; width: 0; height: 0; opacity: 0; transition: opacity 0.16s ease-out; }
.fb-say.on { opacity: 1; }
.fb-say > div { position: absolute; left: 0; top: 0; width: max-content; max-width: var(--fb-w); transform: translate(-50%, -50%);
  padding: 0.22em 0.8em 0.26em; border-radius: 0.6em; background: rgba(9, 11, 17, 0.8); font-size: var(--fb-f); }
.fb-big { font-weight: 700; font-size: 1em; line-height: 1.12; letter-spacing: 0.01em; }
.fb-small { font-weight: 600; font-size: 0.72em; line-height: 1.15; color: #d5d9e4; }
.fb-small:empty { display: none; }
.fb-say.wait > div { font-size: var(--fb-g); padding: 0.4em 0.9em 0.46em; }
.fb-cover { position: absolute; inset: 0; background: #0b0c10; display: flex; align-items: center; justify-content: center; font-weight: 600; font-size: 24px; color: #cfd2da; transition: opacity 0.35s; }
.fb-cover.off { opacity: 0; }
.fb-ring { position: absolute; left: 0; top: 0; width: 100%; height: 100%; }
@media (prefers-reduced-motion: reduce) { .fb-say, .fb-cover { transition: none; } }
`;

export function createHud({ kind, me }) {
  if (!document.getElementById(CSS_ID)) {
    const st = document.createElement('style');
    st.id = CSS_ID;
    st.textContent = CSS;
    document.head.append(st);
  }
  const root = document.createElement('div');
  root.className = 'fb-hud';
  const div = (cls, into) => {
    const e = document.createElement('div');
    if (cls) e.className = cls;
    into.append(e);
    return e;
  };
  const cover = div('fb-cover', root);
  cover.textContent = 'Setting up the table…';
  const block = (side, cls) => {
    const el = div(`fb-say ${cls}`, root);
    const box = div('', el);
    if (side === me) el.setAttribute('aria-live', 'polite');
    return { side, cls, el, big: div('fb-big', box), small: div('fb-small', box), sig: '' };
  };
  const sides = kind === 'pass' ? ['host', 'guest'] : [me];
  const says = sides.map((side) => block(side, ''));
  const waits = sides.map((side) => block(side, 'wait'));
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'fb-ring');
  svg.style.display = 'none';
  root.append(svg);
  document.body.append(root);

  let short = false;
  function say(b, w) {
    const sig = w ? `${w.big}|${w.small}` : '';
    if (sig === b.sig) return;
    b.sig = sig;
    b.el.classList.toggle('on', !!w);
    if (!w) return; // the words stay while they fade
    b.big.textContent = w.big;
    b.small.textContent = w.small || '';
  }
  function put(b, x, y, w, f, g) {
    b.el.style.left = `${Math.round(x)}px`;
    b.el.style.top = `${Math.round(y)}px`;
    b.el.style.transform = b.side !== me ? 'rotate(180deg)' : '';
    b.el.style.setProperty('--fb-w', `${Math.round(w)}px`);
    b.el.style.setProperty('--fb-f', `${Math.round(f)}px`);
    b.el.style.setProperty('--fb-g', `${Math.round(g)}px`);
  }

  return {
    el: root,
    place(view, viewI) {
      const W = window.innerWidth;
      const H = window.innerHeight;
      const small = Math.min(W, H) < 600;
      const g = small ? 24 : 38;
      const pads = view.padRects();
      short = viewI !== 1;
      for (const b of says) {
        const own = pads.filter((p) => p.side === b.side);
        if (viewI === 1 || !own.length) {
          // Behind: over the far end of the table, clear of its numbers.
          const far = view.scoreRects().filter((r) => !r.near);
          const top = Math.min(H * 0.4, ...far.map((r) => r.y), view.toScreen(0, -endOf(me) * 0.62, 0.13).y);
          const f = clampF(Math.min(top * 0.16, small ? 24 : 34), 15);
          put(b, W / 2, top - f * 1.7, W - 24, f, g);
          continue;
        }
        const far = b.side !== me;
        const edge = far ? Math.min(...own.map((p) => p.y)) : Math.max(...own.map((p) => p.y + p.h)); // the wells' outer edge
        const room = far ? edge : H - edge;
        // Two lines and their padding are 2.4 letters high.
        const f = clampF(Math.min((room - 8) / 2.42, small ? 16 : 28), 11);
        const deep = Math.max(room - 6 - f * 1.21, room / 2); // against the screen's edge, off the pads' names where there is room
        put(b, W / 2, far ? edge - Math.min(deep, room / 2 + 40) : edge + Math.min(deep, room / 2 + 40), W - 16, f, g);
      }
      for (const b of waits) {
        const y = kind === 'bot' || viewI === 1 ? 0 : endOf(b.side) * 0.33;
        put(b, W / 2, view.toScreen(0, y, 0).y, Math.min(W - 24, 640), 20, g);
      }
    },
    /**
     * `wait`: what the match stands still for (or ''), `sub` a smaller line below it; `cover`: there is no picture yet;
     * `quiet`: say nothing (the card is up); `hint`: by side, how many handles its player has not found yet.
     */
    update(s, { wait = '', sub = '', cover: covered = false, quiet = false, hint = null } = {}) {
      cover.classList.toggle('off', !covered);
      const none = covered || quiet;
      for (const b of says) say(b, none || wait ? null : wordsFor(s, b.side, kind, hint ? hint[b.side] : 0, short));
      for (const b of waits) say(b, none || !wait ? null : { big: wait, small: sub });
    },
    /** The ring across the seam: half on each screen, round when the gap is right. */
    ring(c) {
      svg.style.display = c ? '' : 'none';
      if (!c) return;
      const mark = (col, w) => `<g fill="none" stroke="${col}" stroke-width="${w}"><circle cx="${c.x}" cy="${c.y}" r="${c.r}"/><path d="M${c.x - c.r * 1.4} ${c.y - c.r * 1.4}L${c.x + c.r * 1.4} ${c.y + c.r * 1.4}M${c.x + c.r * 1.4} ${c.y - c.r * 1.4}L${c.x - c.r * 1.4} ${c.y + c.r * 1.4}"/></g>`;
      svg.innerHTML = mark('rgba(0,0,0,0.7)', 9) + mark('#fff', 4);
    },
    words: () => [...says, ...waits].map((b) => (b.sig ? { side: b.side, big: b.big.textContent, small: b.small.textContent, rect: b.el.firstElementChild.getBoundingClientRect().toJSON() } : null)).filter(Boolean),
    dispose() {
      root.remove();
    },
  };
}
const clampF = (v, least) => Math.max(least, v);
