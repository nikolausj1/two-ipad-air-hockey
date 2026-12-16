// Skee Ball's result when the front is 3D (glide.js; CONTRACT 39.1): the model of what the front says, and the DOM
// it needs. The words, the ticket plate and the buttons are painted in the 3D machine; here are only what the DOM
// must do: two real <button>s laid exactly over the 3D caps (transparent, named, so touch, keyboard and VoiceOver
// work, as games/hoops/result.js does), the layer the ticket paper draws in, and the result as text for a screen
// reader. Not a modal, no dim. Same calls as front.js (the CSS front the fallback uses), so play.js does not care.
//
//   const front = createFront3d({ onAgain, onLeave, onTear, onButton, strip });
//   front.setResult({ headline, sub });  front.print(7, { lines, onTicket });  front.clear();  front.dispose();
//   front.state                     what the 3D front paints: { headline, sub, receipt, note, count, tear, locked }
//   front.onChange(fn) -> off       the state changed (the paper's count and receipt change by themselves)
//   front.setLocked(locked, why)    CONTRACT 39.3: both buttons off, and a line says why
//   front.place({ play, leave })    screen rects of the caps; front.arm(on)  the buttons take touches

const STYLE_ID = 'alley-gl-front-styles';
const CSS = `
.agf { position: fixed; inset: 0; z-index: 5; pointer-events: none; }
.agf[hidden] { display: none; }
.agf-paper { position: absolute; inset: 0; pointer-events: none; }
.agf-btn { position: absolute; margin: 0; padding: 0; border: 0; border-radius: 10px; background: transparent; color: transparent; font-size: 1px;
  cursor: pointer; pointer-events: none; touch-action: manipulation; -webkit-tap-highlight-color: transparent; -webkit-user-select: none; user-select: none; }
.agf.armed .agf-btn:not(:disabled) { pointer-events: auto; }
.agf-btn:disabled { cursor: default; }
.agf-btn:focus { outline: none; }
.agf-btn:focus-visible { outline: 3px solid #ffe27a; outline-offset: 4px; }
.agf-sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; border: 0; }
`;

/** The line that says why the buttons are off (CONTRACT 39.3). */
export function lockText(why) {
  if (why === 'them') return 'Waiting for the other player to take their tickets';
  if (why === 'strips') return 'The computer is taking its tickets';
  if (why === 'both') return 'Tear off both strips to go on';
  return '';
}

export function createFront3d({ onAgain, onLeave, onTear, onButton, strip = null } = {}) {
  let style = document.getElementById(STYLE_ID);
  let ownStyle = false;
  if (!style) {
    style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    document.head.append(style);
    ownStyle = true;
  }
  const state = { headline: '', sub: '', receipt: '', note: '', count: '', tear: false, locked: false };
  const listeners = new Set();
  const emit = () => {
    for (const fn of [...listeners]) fn(state);
  };
  const root = document.createElement('div');
  root.className = 'agf';
  root.hidden = true;
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Game over');
  const paper = document.createElement('div');
  paper.className = 'agf-paper';
  const said = document.createElement('p');
  said.className = 'agf-sr';
  said.setAttribute('aria-live', 'polite');
  const lockSaid = document.createElement('p');
  lockSaid.className = 'agf-sr';
  lockSaid.setAttribute('aria-live', 'polite');
  const tix = document.createElement('div');
  tix.className = 'agf-sr';
  if (strip) {
    if (strip.el) paper.append(strip.el);
    if (strip.label) tix.append(strip.label);
    if (strip.receipt) tix.append(strip.receipt);
  }
  const mkBtn = (name, which, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'agf-btn';
    b.textContent = name;
    b.setAttribute('aria-label', name);
    b.tabIndex = -1;
    b.addEventListener('pointerdown', () => {
      if (b.disabled) return;
      if (api.pressHook) api.pressHook(which, true);
    });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => api.pressHook && api.pressHook(which, false));
    b.addEventListener('click', () => {
      if (b.disabled) return;
      fn();
    });
    return b;
  };
  const again = mkBtn('Play again', 'play', () => {
    if (typeof onButton === 'function') onButton();
    if (typeof onAgain === 'function') onAgain();
  });
  const leave = mkBtn('Leave', 'leave', () => {
    if (typeof onLeave === 'function') onLeave();
  });
  root.append(paper, said, lockSaid, tix, again, leave);
  document.body.append(root);

  // The paper keeps its own count and receipt; the front paints them.
  const read = () => {
    const count = strip && strip.label ? strip.label.textContent || '' : '';
    const receipt = strip && strip.receipt ? strip.receipt.textContent || '' : '';
    if (count !== state.count || receipt !== state.receipt) {
      state.count = count;
      state.receipt = receipt;
      emit();
    }
  };
  let mo = null;
  if (strip && typeof MutationObserver === 'function') {
    mo = new MutationObserver(read);
    for (const e of [strip.label, strip.receipt]) if (e) mo.observe(e, { childList: true, characterData: true, subtree: true });
  }

  let armed = false;
  const apply = () => {
    const off = !!state.locked;
    for (const b of [again, leave]) {
      b.disabled = off;
      b.setAttribute('aria-disabled', off ? 'true' : 'false');
      b.tabIndex = armed && !off ? 0 : -1;
    }
    root.classList.toggle('armed', armed);
  };
  apply();

  const put = (b, r) => {
    if (!r) return;
    const pad = 6;
    b.style.left = `${Math.round(r.x - pad)}px`;
    b.style.top = `${Math.round(r.y - pad)}px`;
    b.style.width = `${Math.round(r.w + 2 * pad)}px`;
    b.style.height = `${Math.round(r.h + 2 * pad)}px`;
  };

  const api = {
    kind: '3d',
    el: root,
    strip,
    state,
    againBtn: again,
    leaveBtn: leave,
    pressHook: null,
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    setResult(r) {
      const x = r || {};
      state.headline = x.headline == null ? '' : String(x.headline);
      state.sub = x.sub == null ? '' : String(x.sub);
      said.textContent = [state.headline, state.sub].filter(Boolean).join('. ');
      emit();
    },
    /** CONTRACT 39.3: while another player's tickets are out, Play again and Leave are off, and a line says why. */
    setLocked(locked, why) {
      const on = !!locked;
      const text = on ? lockText(why) : '';
      if (on === state.locked && text === state.note) return;
      state.locked = on;
      state.note = text;
      lockSaid.textContent = text;
      apply();
      emit();
    },
    print(count, opts) {
      const o = opts || {};
      state.tear = false;
      emit();
      if (!strip) return;
      const n = Math.floor(Number(count));
      strip.print(count, {
        lines: o.lines,
        onTicket: o.onTicket,
        onPrinted: () => {
          if (n > 0 && !strip.torn) {
            state.tear = true;
            emit();
          }
        },
        onTear: (c) => {
          state.tear = false;
          emit();
          if (typeof onTear === 'function') onTear(c);
        },
      });
    },
    clear() {
      if (strip) strip.clear();
      state.tear = false;
      emit();
    },
    show() {
      root.hidden = false;
    },
    hide() {
      root.hidden = true;
      armed = false;
      apply();
    },
    /** The buttons take touches and the keyboard only once the camera has arrived. */
    arm(on, focus = false) {
      armed = !!on;
      apply();
      if (!armed && (document.activeElement === again || document.activeElement === leave)) document.activeElement.blur();
      if (armed && focus && !again.disabled) {
        try {
          again.focus({ preventScroll: true });
        } catch {
          /* old browser */
        }
      }
    },
    place(rects) {
      put(again, rects.play);
      put(leave, rects.leave);
    },
    dispose() {
      if (mo) mo.disconnect();
      listeners.clear();
      if (strip) strip.clear();
      root.remove();
      if (ownStyle) style.remove();
    },
  };
  return api;
}
