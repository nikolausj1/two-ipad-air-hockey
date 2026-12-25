// Rec Room: the games menu (docs/rec-room/CONTRACT-menu.md).
//
// The "choose a game" screen is the Room (./room7.js): a 3D room that takes over the whole screen
// while the games screen is up. Until 2026-12-20 it was one of several looks on trial behind a switch
// at the foot of the screen; the owner chose it ("Its time to commit to the new design") and the
// switch and the other looks went. The lobby's own cards (index.html, lobby.js) stay underneath as
// what a device that cannot draw the room gets. This file owns the full-screen layer, the miniatures
// kit and the loading of the room; the lobby tells it what to show.
//
//   const looks = createMenuLooks({ onPick, onBack, onLook });
//   looks.update(state);        // every time anything on the games screen changes
//   looks.setVisible(true);     // the games screen is up (false: any other screen)
//   looks.release();            // a game is starting: free the kit and its WebGL context
//
// The room is `export function mount(root, ctx) -> { update(state), pause(), resume(), dispose() }`, and
// may also export `async function prepare(kit)`, run once the kit is loaded and before `mount` (the
// Room registers and loads its own air hockey model there). A `prepare` that fails counts as a room
// that could not load.

const OLD_KEY = 'recRoom.menuLook.v1'; // the trial's saved choice: nothing reads it now, so it is cleared
const KIT = '../dev/concepts-2/minis/core.js'; // the miniatures kit still lives with the concept pages (CONTRACT-menu 6)

/** The menu: `file` is its module, and its root's class is `ml-<id>`. */
export const LOOK = { id: 'room7', name: 'the room', file: './room7.js' };

/** An accent colour per game, taken from each game's own art (the concept pages' values). */
export const ACCENTS = {
  shuffleboard: '#c9a24a',
  darts: '#16723f',
  bowling: '#2fb5b0',
  cornhole: '#2f62d6',
  alley: '#b78916',
  hoops: '#d8261c',
  airhockey: '#39b7e6',
  tabletennis: '#f28c28',
  foosball: '#8fd12f',
};

const CSS = `
.look-layer { position: fixed; z-index: 30; inset: 0; overflow: hidden; background: #101114; }
.look-layer.hidden { display: none; }
.look-layer .ml-root { position: absolute; inset: 0; overflow: hidden; }
.look-layer .ml-wait { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 24px; text-align: center;
  color: #cfcabd; font: 600 17px/1.3 system-ui, -apple-system, "Helvetica Neue", sans-serif; background: #101114; }
.look-layer .ml-wait.hidden { display: none; }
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
 * @param {(id: string) => void} o.onPick   a game was chosen in the room (the same thing as a tap on its card)
 * @param {() => void} o.onBack             the room's Back (or Leave table) was pressed
 * @param {(on: boolean) => void} [o.onLook] the room came up or went away (the lead hides the ticket stacks under it)
 * @param {Storage|null} [o.storage]
 * @param {string} [o.kit]                  the miniatures kit's URL (tests)
 * @param {(id: string) => Promise<object>} [o.load] how the room's module is loaded (tests)
 * @param {string} [o.rug]                  handed to the room as ctx.rug (its rug style; the test page's &rug=oat)
 */
export function createMenuLooks({ onPick, onBack, onLook, storage, kit = KIT, load, rug } = {}) {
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

  doc.body.append(layer);
  try {
    if (store) store.removeItem(OLD_KEY);
  } catch {
    /* no storage: nothing to clear */
  }
  let visible = false;
  let state = null;
  let minis = null; // the kit instance, made on first need
  let kitFailed = ''; // why the room cannot run here (no WebGL2, or the kit did not load)
  let cur = null; // { api, root } the mounted room
  let token = 0; // guards the async mount against a newer choice
  let shown = false; // the room is up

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
  if (rug) ctx.rug = rug;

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
    wait.classList.add('hidden');
    setShown(false);
  }

  // One kit at a time: a second mount while the first is still loading the kit waits on the same kit
  // instead of making another. A kit still loading when release() runs is thrown away when it is done.
  let kitLoading = null;
  function ensureKit() {
    if (minis) return Promise.resolve(minis);
    if (!kitLoading) {
      const p = (async () => {
        const mod = await import(kit);
        const m = mod.createMinis({ maxDpr: 2, motion: 'auto' });
        if (!m) throw new Error('This device cannot draw the 3D room (no WebGL2).');
        await m.load();
        if (kitLoading !== p) {
          m.dispose();
          throw new Error('The kit was released while it loaded.');
        }
        minis = m;
        return m;
      })();
      kitLoading = p;
      const done = () => {
        if (kitLoading === p) kitLoading = null;
      };
      p.then(done, done);
    }
    return kitLoading;
  }

  async function mountLook() {
    const my = ++token;
    wait.textContent = 'Setting up ' + LOOK.name + '…';
    wait.classList.remove('hidden');
    try {
      const [mod, kitInstance] = await Promise.all([load ? load(LOOK.id) : import(LOOK.file), ensureKit()]);
      if (my !== token) return;
      if (typeof mod.prepare === 'function') {
        await mod.prepare(kitInstance); // the room's own extras on the kit (CONTRACT-menu 8)
        if (my !== token) return;
      }
      unmount();
      const root = doc.createElement('div');
      root.className = 'ml-root ml-' + LOOK.id;
      rootHolder.appendChild(root);
      const api = mod.mount(root, ctx);
      cur = { api, root };
      if (state) api.update(state);
      wait.classList.add('hidden');
    } catch (err) {
      if (my !== token) return;
      console.error(err);
      fail(err && /WebGL2/.test(err.message) ? err.message : 'The room could not be loaded.');
    }
  }

  /** Bring what is on screen in line with `visible` and `state`. */
  function apply() {
    const full = visible && !kitFailed;
    if (!full) {
      token++; // a mount still loading is dropped
      wait.classList.add('hidden');
      if (cur) cur.api.pause();
      setShown(false);
      return;
    }
    setShown(true);
    if (cur) {
      cur.api.resume();
      if (state) cur.api.update(state);
    } else {
      mountLook();
    }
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
    /** A game is starting: drop the room and the kit (its WebGL context and textures) until the menu is back. */
    release() {
      token++;
      visible = false;
      kitLoading = null; // a kit still loading is disposed when it is done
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
    },
    /** What draws the games screen: the room's id, or 'cards' when the room cannot run here and the lobby's own cards have the screen. */
    get look() {
      return kitFailed ? 'cards' : LOOK.id;
    },
    /** The room is up right now. */
    get active() {
      return shown;
    },
    get failed() {
      return kitFailed;
    },
    get mounted() {
      return cur ? LOOK.id : null;
    },
    get minis() {
      return minis;
    },
    get api() {
      return cur ? cur.api : null;
    },
  };
}
