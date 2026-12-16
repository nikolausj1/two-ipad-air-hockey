// Ticket wallet: session and lifetime counts. Storage injected, never throws.
// See docs/rec-room/CONTRACT.md section 32.3.

export const LIFETIME_KEY = 'recRoom.tickets.v1'; // localStorage: { lifetime }
export const SESSION_KEY = 'recRoom.tickets.session.v1'; // sessionStorage: { me, p2, bot }

const WHO = ['me', 'p2', 'bot'];

function safeGlobal(name) {
  try {
    return globalThis[name] || null;
  } catch {
    return null;
  }
}
function readJson(store, key) {
  try {
    const raw = store && store.getItem(key);
    const v = raw ? JSON.parse(raw) : null;
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
function writeJson(store, key, value) {
  try {
    if (store) store.setItem(key, JSON.stringify(value));
  } catch {
    /* full, blocked or missing: counts live in memory */
  }
}
const count = (x) => {
  const n = Number(x);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};

export function createWallet({ local, session } = {}) {
  const lo = local === undefined ? safeGlobal('localStorage') : local;
  const se = session === undefined ? safeGlobal('sessionStorage') : session;
  const storedSession = readJson(se, SESSION_KEY);
  const counts = { me: count(storedSession.me), p2: count(storedSession.p2), bot: count(storedSession.bot) };
  let lifetime = count(readJson(lo, LIFETIME_KEY).lifetime);
  const listeners = new Set();

  const emit = (who) => {
    for (const fn of [...listeners]) {
      try {
        fn({ who, session: who && counts[who] !== undefined ? counts[who] : 0, lifetime });
      } catch {
        /* a listener's trouble is its own */
      }
    }
  };

  return {
    add(who, n) {
      const k = Number(n);
      if (!WHO.includes(who) || !Number.isInteger(k) || k <= 0) return;
      counts[who] += k;
      writeJson(se, SESSION_KEY, counts);
      if (who !== 'bot') {
        lifetime += k;
        writeJson(lo, LIFETIME_KEY, { lifetime });
      }
      emit(who);
    },
    session(who) {
      return WHO.includes(who) ? counts[who] : 0;
    },
    get lifetime() {
      return lifetime;
    },
    resetSession() {
      for (const w of WHO) counts[w] = 0;
      writeJson(se, SESSION_KEY, counts);
      emit(null);
    },
    onChange(fn) {
      if (typeof fn !== 'function') return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
