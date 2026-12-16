// Play again and Leave wait for the other player's tickets (CONTRACT.md 39.3). The booth knows when
// another player's tickets are still on a strip (`booth.locked`, `booth.onLock`); this locks a result's
// buttons while that is so and says why in a line above them. A booth without `onLock` locks nothing.
//
//   const wait = waitForTickets(booth, [btnAgain, btnLeave], { before: btnAgain, pass });
//   wait.dispose();
//
// Touches `document` only inside the function.

const STYLE_ID = 'rr-tixwait-styles';
const CSS = `
.rr-tixwait { margin: 0; font: italic 15px/1.3 var(--serif, Georgia, serif); text-align: center; color: var(--brass-light, #e6c877); }
.rr-tixwait:empty { display: none; }
.btn[disabled] { opacity: 0.42; cursor: default; filter: saturate(0.5); }
.btn[disabled]:active { transform: none; }
`;

/** The line for a reason: `why` is the booth's ('them' | 'strips' | null). */
export function waitLine(why, pass) {
  if (why === 'them') return 'Waiting for the other player to take their tickets';
  if (why === 'strips') return pass ? 'Tear off both strips to go on' : 'The computer is taking its tickets';
  return '';
}

/**
 * @param {object|null} booth tickets/booth.js
 * @param {HTMLButtonElement[]} buttons the buttons that start a new game or leave this one
 * @param {{ before?: Element, pass?: boolean|(() => boolean) }} [o] `before`: the line goes in just before this
 *   element; `pass`: pass and play (two strips on this device), for the wording
 * @returns {{ el: HTMLElement|null, dispose: () => void }}
 */
export function waitForTickets(booth, buttons, o = {}) {
  if (!booth || typeof booth.onLock !== 'function' || typeof document === 'undefined') return { el: null, dispose() {} };
  if (!document.getElementById(STYLE_ID)) {
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = CSS;
    document.head.append(st);
  }
  const el = document.createElement('p');
  el.className = 'rr-tixwait';
  el.setAttribute('aria-live', 'polite');
  if (o.before && o.before.parentNode) o.before.parentNode.insertBefore(el, o.before);
  const list = (buttons || []).filter(Boolean);
  const apply = (locked, why) => {
    for (const b of list) {
      b.disabled = !!locked;
      if (locked) b.setAttribute('aria-disabled', 'true');
      else b.removeAttribute('aria-disabled');
    }
    el.textContent = locked ? waitLine(why, typeof o.pass === 'function' ? !!o.pass() : !!o.pass) : '';
  };
  const off = booth.onLock(apply);
  apply(!!booth.locked, booth.locked ? booth.lockWhy || 'strips' : null);
  return {
    el,
    dispose() {
      if (typeof off === 'function') off();
      apply(false, null);
      el.remove();
    },
  };
}
