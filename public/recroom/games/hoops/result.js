// Hoops: the DOM over the machine's front at the result (CONTRACT.md 38.3, worker H).
// The front itself is 3D (machine.js, front.js, view.js): the display reads the result and the two
// push buttons are on the machine. Here are only what the DOM must do: two real <button>s laid
// exactly over the 3D caps (transparent, named, so touch, keyboard and VoiceOver work), the
// layer the ticket paper draws in, and the result as text for a screen reader. Not a modal, no dim.
//
//   const r = createFrontResult({ strip, onAgain, onLeave, onPress });
//   r.show(summaryText); r.place({ play: rect, change: rect });   // screen CSS px, again on every move
//   r.arm(true);   // the buttons take touches (once the camera has arrived)
//   r.setLocked(true);  // two iPads: the other player's tickets are still on their strip (the runner dims the lit caps)
//   r.hide(); r.dispose();

const STYLE_ID = 'hoops-front-styles';

const CSS = `
.hp-front { position: fixed; inset: 0; z-index: 5; pointer-events: none; }
.hp-front[hidden] { display: none; }
.hp-front-paper { position: absolute; inset: 0; pointer-events: none; }
.hp-fbtn { position: absolute; margin: 0; padding: 0; border: 0; border-radius: 10px; background: transparent;
  color: transparent; font-size: 1px; cursor: pointer; pointer-events: none; touch-action: manipulation;
  -webkit-tap-highlight-color: transparent; -webkit-user-select: none; user-select: none; }
.hp-front.armed .hp-fbtn { pointer-events: auto; }
.hp-front.locked .hp-fbtn { cursor: default; }
.hp-front .rr-tixwait { position: absolute; transform: translate(-50%, -50%); margin: 0; box-sizing: border-box; max-width: 92%;
  padding: 7px 14px; border-radius: 10px; background: rgba(10, 8, 14, 0.82); border: 1px solid rgba(230, 200, 119, 0.5);
  pointer-events: none; z-index: 2; }
.hp-fbtn:focus { outline: none; }
.hp-fbtn:focus-visible { outline: 3px solid #ffd06a; outline-offset: 4px; }
.hp-sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden;
  clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; border: 0; }
`;

/**
 * @param {{ strip?: object|null, onAgain: () => void, onLeave: () => void, onPress?: (which: 'play'|'change') => void }} o
 */
export function createFrontResult({ strip = null, onAgain, onLeave, onPress }) {
  let style = document.getElementById(STYLE_ID);
  let ownStyle = false;
  if (!style) {
    style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    document.head.append(style);
    ownStyle = true;
  }
  const root = document.createElement('div');
  root.className = 'hp-front';
  root.hidden = true;
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Game over');
  const paper = document.createElement('div');
  paper.className = 'hp-front-paper';
  const said = document.createElement('p');
  said.className = 'hp-sr';
  said.setAttribute('aria-live', 'polite');
  const tix = document.createElement('div');
  tix.className = 'hp-sr';
  if (strip) {
    if (strip.el) paper.append(strip.el);
    // the booth keeps these up to date ("7 tickets", the receipt): read aloud, drawn on the display by the runner
    if (strip.label) tix.append(strip.label);
    if (strip.receipt) tix.append(strip.receipt);
  }
  const mk = (name, which, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'hp-fbtn';
    b.textContent = name;
    b.setAttribute('aria-label', name);
    b.addEventListener('pointerdown', () => {
      if (!b.disabled && onPress) onPress(which);
    });
    b.addEventListener('click', () => fn && fn());
    return b;
  };
  const again = mk('Play again', 'play', onAgain);
  const leave = mk('Change game', 'change', onLeave);
  root.append(paper, said, tix, again, leave);
  document.body.append(root);

  let locked = false;
  let lineEl = null; // the ticket lock's line (tickets/ticketlock.js puts it in just before Play again)
  const findLine = () => lineEl || (lineEl = root.querySelector('.rr-tixwait'));

  const put = (b, r) => {
    if (!r) return;
    const pad = 6; // a little more than the cap: thumbs land on the bezel too
    b.style.left = `${Math.round(r.x - pad)}px`;
    b.style.top = `${Math.round(r.y - pad)}px`;
    b.style.width = `${Math.round(r.w + 2 * pad)}px`;
    b.style.height = `${Math.round(r.h + 2 * pad)}px`;
  };

  return {
    el: root,
    paperEl: paper,
    againBtn: again,
    leaveBtn: leave,
    get shown() {
      return !root.hidden;
    },
    get armed() {
      return root.classList.contains('armed');
    },
    show(summary) {
      said.textContent = summary || '';
      root.hidden = false;
    },
    hide() {
      root.hidden = true;
      root.classList.remove('armed');
      said.textContent = '';
    },
    /** The buttons take touches (and the keyboard) only once the camera has arrived. */
    arm(on, focus = false) {
      root.classList.toggle('armed', !!on);
      again.tabIndex = on ? 0 : -1;
      leave.tabIndex = on ? 0 : -1;
      if (on && focus) {
        try {
          again.focus({ preventScroll: true });
        } catch {
          /* old browser */
        }
      }
    },
    /** Lay the buttons over the caps: { play, change } rects in screen CSS px ({ x, y, w, h }); `line` ({ x, y }) is where the ticket lock's line sits. */
    place(rects) {
      put(again, rects.play);
      put(leave, rects.change);
      const l = findLine();
      if (l && rects.line) {
        l.style.left = `${Math.round(rects.line.x)}px`;
        l.style.top = `${Math.round(rects.line.y)}px`;
      }
    },
    /** Two iPads: the other player's tickets are still on their strip. The runner dims the lit caps while it is so. */
    setLocked(on) {
      locked = !!on;
      root.classList.toggle('locked', locked);
    },
    get locked() {
      return locked;
    },
    dispose() {
      root.remove();
      if (ownStyle) style.remove();
    },
  };
}
