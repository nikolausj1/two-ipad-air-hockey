// The unlock: three games are free, one purchase opens the rest.
//
// Only the app sells anything. In a browser there is no store, so nothing is locked. In the app the
// native side (ios/Sources/App/StoreBridge.swift) says whether this Apple Account owns the unlock;
// main.js adds whether the paired device does, because one purchase covers both while they play together.
//
//   isLocked(game)            may this game not be started here, now?
//   owned()                   does this device own the unlock?
//   setPeerOwned(bool)        the paired device said whether it does
//   onUnlockChange(fn)        fn({ owned: bool }) when either answer changes; `owned` says this device's did
//   openUnlock({ locked, other })   show the sheet; `locked` are the locked games' names, `other` is "the other iPad"

/** The games anyone may play. Every other game needs the unlock. */
export const FREE = ['airhockey', 'hoops', 'alley'];

const native = typeof window !== 'undefined' ? window.RecRoomNative : null;
const door = () => {
  try {
    return window.webkit.messageHandlers.recroomStore;
  } catch {
    return null;
  }
};
/** True where there is a store to buy from (the app). */
export const hasStore = !!(native && native.store && door());

const st = { owned: !hasStore, peer: false, price: '' };
const listeners = new Set();
let sheet = null; // the open sheet's parts

function post(op) {
  try {
    door().postMessage({ op });
    return true;
  } catch {
    return false;
  }
}

function changed(what) {
  for (const fn of listeners) {
    try {
      fn(what);
    } catch {
      /* one listener's trouble is not the others' */
    }
  }
}

export function owned() {
  return st.owned;
}

export function isLocked(game) {
  return hasStore && !FREE.includes(game) && !st.owned && !st.peer;
}

export function setPeerOwned(on) {
  on = on === true;
  if (st.peer === on) return;
  st.peer = on;
  if (on && sheet) closeSheet();
  changed({ owned: false });
}

export function onUnlockChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

if (hasStore) {
  window.__recroomStore = (ev) => {
    if (!ev || typeof ev !== 'object') return;
    if (ev.type === 'state') {
      if (typeof ev.price === 'string') st.price = ev.price;
      const was = st.owned;
      st.owned = ev.owned === true;
      if (sheet) paintSheet();
      if (was !== st.owned) {
        if (st.owned && sheet) closeSheet();
        changed({ owned: true });
      }
    } else if (ev.type === 'done' && sheet) {
      sheet.busy = false;
      sheet.note = ev.ok ? '' : NOTES[ev.code] || NOTES.failed;
      paintSheet();
    }
  };
  post('status');
}

const NOTES = {
  cancelled: '',
  pending: 'Waiting for approval. The games open as soon as it is given.',
  none: 'No earlier purchase was found for this Apple Account.',
  unavailable: 'The store cannot be reached right now. Check the internet connection and try again.',
  blocked: 'Purchases are turned off on this device.',
  failed: 'That did not go through. Nothing was charged.',
};

const CSS = `
.rr-unlock { position: fixed; inset: 0; z-index: 4000; display: flex; align-items: center; justify-content: center; padding: max(16px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) max(16px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left)); background: rgba(4, 18, 13, .78); -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); }
.rr-unlock .card { width: 100%; max-width: 440px; max-height: 100%; overflow: auto; box-sizing: border-box; padding: 26px 24px 18px; border-radius: 24px; background: linear-gradient(180deg, #fdf5df 0%, #efe2c2 100%); color: #10281f; text-align: center; box-shadow: 0 0 0 3px #c89a3c, 0 0 0 5px rgba(34, 18, 4, .6), 0 24px 60px rgba(0, 0, 0, .6); }
.rr-unlock .lock { width: 44px; height: 44px; margin: 0 auto 8px; color: #c8371f; }
.rr-unlock h2 { margin: 0 0 10px; font-size: 26px; font-weight: 900; line-height: 1.1; letter-spacing: .01em; }
.rr-unlock p { margin: 0 0 10px; font-size: 16px; font-weight: 600; line-height: 1.35; }
.rr-unlock .games { font-weight: 800; }
.rr-unlock .note { min-height: 1.35em; margin: 4px 0 10px; font-size: 14.5px; font-weight: 700; color: #8a2413; }
.rr-unlock button { appearance: none; -webkit-appearance: none; display: block; width: 100%; border: 0; font: inherit; cursor: pointer; touch-action: manipulation; }
.rr-unlock .buy { min-height: 54px; margin: 6px 0 12px; border-radius: 999px; background: #c8371f; color: #fdf5df; font-size: 20px; font-weight: 900; letter-spacing: .02em; box-shadow: 0 6px 0 #7d1f10; transition: transform .06s ease-out, box-shadow .06s ease-out; }
.rr-unlock .buy:active { transform: translateY(4px); box-shadow: 0 2px 0 #7d1f10; }
.rr-unlock .buy:disabled { opacity: .6; }
.rr-unlock .plain { min-height: 44px; background: none; color: #10281f; font-size: 16px; font-weight: 800; text-decoration: underline; text-underline-offset: 3px; }
.rr-unlock .plain:disabled { opacity: .5; }
`;

const LOCK_SVG =
  '<svg class="lock" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></svg>';

/** "A, B and C". */
function list(names) {
  if (names.length < 2) return names.join('');
  return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
}

/**
 * Show the unlock sheet.
 * @param {{locked: string[], other: string}} o  the locked games' names; what the paired device is called ("the other iPad")
 */
export function openUnlock({ locked = [], other = 'the other device' } = {}) {
  if (!hasStore || sheet) return;
  if (!document.getElementById('rr-unlock-css')) {
    const style = document.createElement('style');
    style.id = 'rr-unlock-css';
    style.textContent = CSS;
    document.head.appendChild(style);
  }
  const root = document.createElement('div');
  root.className = 'rr-unlock';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-labelledby', 'rr-unlock-title');
  root.innerHTML =
    '<div class="card">' +
    LOCK_SVG +
    '<h2 id="rr-unlock-title">Unlock every game</h2>' +
    '<p>One purchase opens <span class="games"></span>, for good.</p>' +
    '<p class="pair"></p>' +
    '<p class="note" role="status" aria-live="polite"></p>' +
    '<button class="buy" type="button"></button>' +
    '<button class="plain restore" type="button">Restore purchase</button>' +
    '<button class="plain close" type="button">Not now</button>' +
    '</div>';
  root.querySelector('.games').textContent = list(locked);
  root.querySelector('.pair').textContent = `It also opens them on ${other} whenever you play together.`;
  const q = (s) => root.querySelector(s);
  sheet = { root, busy: false, note: '', buy: q('.buy'), restore: q('.restore'), close: q('.close'), noteEl: q('.note') };
  const ask = (op) => {
    if (sheet.busy) return;
    sheet.busy = true;
    sheet.note = '';
    if (!post(op)) {
      sheet.busy = false;
      sheet.note = NOTES.unavailable;
    }
    paintSheet();
  };
  sheet.buy.addEventListener('click', () => ask('buy'));
  sheet.restore.addEventListener('click', () => ask('restore'));
  sheet.close.addEventListener('click', closeSheet);
  root.addEventListener('click', (e) => {
    if (e.target === root) closeSheet();
  });
  document.body.appendChild(root);
  paintSheet();
  sheet.buy.focus({ preventScroll: true });
  post('status'); // the price, if the store had not answered yet
}

function paintSheet() {
  if (!sheet) return;
  sheet.buy.textContent = sheet.busy ? 'One moment…' : st.price ? `Unlock for ${st.price}` : 'Unlock';
  sheet.buy.disabled = sheet.busy;
  sheet.restore.disabled = sheet.busy;
  sheet.noteEl.textContent = sheet.note;
}

function closeSheet() {
  if (!sheet) return;
  sheet.root.remove();
  sheet = null;
}
