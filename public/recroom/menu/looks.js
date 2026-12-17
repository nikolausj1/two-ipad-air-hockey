// Rec Room: the games menu's looks (docs/rec-room/CONTRACT-menu.md).
//
// The "choose a game" screen can be drawn several ways. Today's cards (index.html, lobby.js) are
// one look; the others are modules in this folder that take over the whole screen while the games
// screen is up. A segmented control at the foot of the screen switches between them and the
// choice is remembered on this device. This file owns the control, the full-screen layer, the
// shared miniatures kit and the loading of a look; the lobby tells it what to show.
//
//   const looks = createMenuLooks({ onPick, onBack, onLook });
//   looks.update(state);        // every time anything on the games screen changes
//   looks.setVisible(true);     // the games screen is up (false: any other screen)
//   looks.release();            // a game is starting: free the kit and its WebGL context
//
// A look is `export function mount(root, ctx) -> { update(state), pause(), resume(), dispose() }`.

const KEY = 'recRoom.menuLook.v1';
const KIT = '../dev/concepts-2/minis/core.js'; // the miniatures kit still lives with the concept pages (CONTRACT-menu 6)

/** The looks, in the order of the switch. `file` is the module; cards have none (they are the lobby's own markup). */
export const LOOKS = [
  { id: 'cards', label: 'Cards', name: 'Cards' },
  { id: 'room', label: 'Room', name: 'The Room', file: './room.js' },
  { id: 'showroom6', label: 'All six', name: 'Showroom, all six', file: './showroom6.js' },
  { id: 'showroom', label: 'Showroom', name: 'Showroom', file: './showroom.js' },
  { id: 'attract', label: 'Attract', name: 'Attract Mode', file: './attract.js' },
];

/** An accent colour per game, taken from each game's own art (the concept pages' values). */
export const ACCENTS = {
  shuffleboard: '#c9a24a',
  darts: '#16723f',
  bowling: '#2fb5b0',
  cornhole: '#2f62d6',
  alley: '#b78916',
  hoops: '#d8261c',
};

const CSS = `
:root { --look-switch-h: calc(50px + env(safe-area-inset-bottom, 0px)); }
.look-layer { position: fixed; z-index: 30; left: 0; right: 0; top: 0; bottom: var(--look-switch-h); overflow: hidden; background: #101114; }
.look-layer.hidden, .look-switch.hidden { display: none; }
.look-layer .ml-root { position: absolute; inset: 0; overflow: hidden; }
.look-layer .ml-wait { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 24px; text-align: center;
  color: #cfcabd; font: 600 17px/1.3 system-ui, -apple-system, "Helvetica Neue", sans-serif; background: #101114; }
.look-layer .ml-wait.hidden { display: none; }
.look-switch { position: fixed; z-index: 31; left: 0; right: 0; bottom: 0; height: var(--look-switch-h); box-sizing: border-box;
  padding: 3px max(6px, env(safe-area-inset-right, 0px)) calc(3px + env(safe-area-inset-bottom, 0px)) max(6px, env(safe-area-inset-left, 0px));
  display: flex; align-items: stretch; justify-content: center; gap: 0; background: #0b0c0e; border-top: 1px solid #2c2e35;
  font: 600 13px/1 system-ui, -apple-system, "Helvetica Neue", sans-serif; -webkit-user-select: none; user-select: none; touch-action: manipulation; }
.look-switch .ls-seg { display: flex; flex: 1 1 auto; max-width: 620px; border: 1px solid #3a3d46; border-radius: 10px; overflow: hidden; }
.look-switch button { flex: 1 1 auto; min-width: 0; min-height: 44px; margin: 0; padding: 0 6px; border: 0; border-left: 1px solid #3a3d46; background: #17181c; color: #b9b5aa;
  font: inherit; letter-spacing: .01em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; -webkit-tap-highlight-color: transparent; }
.look-switch button:first-child { border-left: 0; }
.look-switch button[aria-pressed="true"] { background: #e9e6df; color: #15161a; }
.look-switch button:disabled { opacity: .4; cursor: default; }
.look-switch button:focus-visible { outline: 3px solid #f2c94c; outline-offset: -3px; }
body.look-switch-on #lobby { bottom: var(--look-switch-h); }
body.look-switch-on .rr-stack.is-bottom-left, body.look-switch-on .rr-stack.is-bottom-right { bottom: calc(var(--look-switch-h) + 10px); }
@media (max-width: 380px) { .look-switch { font-size: 12px; } }
`;

function safeStore() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * @param {object} o
 * @param {(id: string) => void} o.onPick   a game was chosen in a look (the same thing as a tap on its card)
 * @param {() => void} o.onBack             the look's Back (or Leave table) was pressed
 * @param {(on: boolean) => void} [o.onLook] a full-screen look came up or went away (the lead hides the ticket stacks under it)
 * @param {Storage|null} [o.storage]
 * @param {string} [o.kit]                  the miniatures kit's URL (tests)
 * @param {(id: string) => Promise<object>} [o.load] how a look's module is loaded (tests)
 */
export function createMenuLooks({ onPick, onBack, onLook, storage, kit = KIT, load } = {}) {
  const store = storage === undefined ? safeStore() : storage;
  const doc = document;

  const style = doc.createElement('style');
  style.textContent = CSS;
  doc.head.appendChild(style);

  const layer = doc.createElement('div');
  layer.className = 'look-layer hidden';
  layer.id = 'menu-look';
  const rootHolder = doc.createElement('div');
  const wait = doc.createElement('div');
  wait.className = 'ml-wait hidden';
  wait.setAttribute('role', 'status');
  layer.append(rootHolder, wait);

  const bar = doc.createElement('div');
  bar.className = 'look-switch hidden';
  bar.id = 'look-switch';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Menu design');
  const seg = doc.createElement('div');
  seg.className = 'ls-seg';
  bar.appendChild(seg);
  const buttons = {};
  for (const l of LOOKS) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.textContent = l.label;
    b.dataset.look = l.id;
    b.setAttribute('aria-label', 'Menu design: ' + l.name);
    b.addEventListener('click', () => setLook(l.id));
    seg.appendChild(b);
    buttons[l.id] = b;
  }
  doc.body.append(layer, bar);

  let look = 'cards';
  try {
    const saved = store && store.getItem(KEY);
    if (saved && LOOKS.some((l) => l.id === saved)) look = saved;
  } catch {
    /* no storage: cards */
  }
  let visible = false;
  let state = null;
  let minis = null; // the shared kit instance, made on first need
  let kitFailed = ''; // why the looks cannot run here (no WebGL2, or the kit did not load)
  let cur = null; // { id, api, root } the mounted look
  let token = 0; // guards the async mount against a newer choice
  let shown = false; // a full-screen look is up

  const ctx = {
    get minis() {
      return minis;
    },
    pick(id) {
      if (typeof onPick === 'function') onPick(id);
    },
    back() {
      if (typeof onBack === 'function') onBack();
    },
    reduced: () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches),
  };

  function paintBar() {
    for (const l of LOOKS) {
      const b = buttons[l.id];
      b.setAttribute('aria-pressed', l.id === look ? 'true' : 'false');
      b.disabled = !!kitFailed && l.id !== 'cards';
      b.title = b.disabled ? kitFailed : '';
    }
    bar.classList.toggle('hidden', !visible);
    doc.body.classList.toggle('look-switch-on', visible);
  }

  function setShown(on) {
    if (on === shown) return;
    shown = on;
    layer.classList.toggle('hidden', !on);
    doc.body.classList.toggle('look-layer-on', on);
    if (typeof onLook === 'function') {
      try {
        onLook(on);
      } catch {
        /* the lead's listener must not stop the menu */
      }
    }
  }

  function unmount() {
    if (!cur) return;
    try {
      cur.api.dispose();
    } catch (err) {
      console.error(err);
    }
    cur.root.remove();
    cur = null;
  }

  function fail(why) {
    kitFailed = why;
    token++;
    unmount();
    look = 'cards';
    wait.classList.add('hidden');
    setShown(false);
    paintBar();
  }

  async function ensureKit() {
    if (minis) return minis;
    const mod = await import(kit);
    const m = mod.createMinis({ maxDpr: 2, motion: 'auto' });
    if (!m) throw new Error('This device cannot draw the 3D designs (no WebGL2).');
    await m.load();
    minis = m;
    return m;
  }

  async function mountLook(id) {
    const my = ++token;
    const def = LOOKS.find((l) => l.id === id);
    wait.textContent = 'Setting up ' + def.name + '…';
    wait.classList.remove('hidden');
    try {
      const [mod] = await Promise.all([load ? load(id) : import(def.file), ensureKit()]);
      if (my !== token) return;
      unmount();
      const root = doc.createElement('div');
      root.className = 'ml-root ml-' + id;
      rootHolder.appendChild(root);
      const api = mod.mount(root, ctx);
      cur = { id, api, root };
      if (state) api.update(state);
      wait.classList.add('hidden');
    } catch (err) {
      if (my !== token) return;
      console.error(err);
      fail(err && /WebGL2/.test(err.message) ? err.message : 'This design could not be loaded.');
    }
  }

  /** Bring what is on screen in line with `look`, `visible` and `state`. */
  function apply() {
    paintBar();
    const full = visible && look !== 'cards' && !kitFailed;
    if (!full) {
      token++; // a mount still loading is dropped
      wait.classList.add('hidden');
      if (cur && look === 'cards') unmount(); // back to the cards: the look's views go, the kit stays for a quick return
      else if (cur) cur.api.pause();
      setShown(false);
      return;
    }
    setShown(true);
    if (cur && cur.id === look) {
      cur.api.resume();
      if (state) cur.api.update(state);
    } else {
      mountLook(look);
    }
  }

  function setLook(id) {
    if (!LOOKS.some((l) => l.id === id) || id === look) return;
    if (kitFailed && id !== 'cards') return;
    look = id;
    try {
      if (store) store.setItem(KEY, id);
    } catch {
      /* not saved: fine */
    }
    apply();
  }

  return {
    /** The games screen's content changed (see CONTRACT-menu 2 for `state`). */
    update(s) {
      state = s;
      if (cur && shown) {
        try {
          cur.api.update(s);
        } catch (err) {
          console.error(err);
        }
      }
    },
    /** The games screen came up or went away. */
    setVisible(on) {
      on = !!on;
      if (on === visible) return;
      visible = on;
      apply();
    },
    /** A game is starting: drop the look and the kit (its WebGL context and textures) until the menu is back. */
    release() {
      token++;
      visible = false;
      unmount();
      if (minis) {
        try {
          minis.dispose();
        } catch (err) {
          console.error(err);
        }
        minis = null;
      }
      wait.classList.add('hidden');
      setShown(false);
      paintBar();
    },
    setLook,
    get look() {
      return look;
    },
    /** A full-screen look is up right now. */
    get active() {
      return shown;
    },
    get failed() {
      return kitFailed;
    },
    get mounted() {
      return cur ? cur.id : null;
    },
    get minis() {
      return minis;
    },
    get api() {
      return cur ? cur.api : null;
    },
  };
}
