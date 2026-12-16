// The booth: one per page. It joins the wallet (the counts), the corner stacks (what you see of
// them), the strips on the result cards (where tickets come from) and the sounds, so a game only
// says `booth.strip('me').print(n, { lines })`.
//
//   const booth = createBooth({ audio });
//   booth.setPlayers('pass');                   // which stacks exist: off | one | duo | bot | pass
//   booth.setPlaying(true);                     // in a game: a stack shows only while one of its strips is out
//   const strip = booth.strip(booth.whoOf(seat, me));
//   strip.print(total, { lines });              // credits the wallet now; the stack counts it when the bundle lands
//   strip.clear();                              // card hides: anything not torn off is settled
//   booth.strip(who, { title, paper, kind: 'paper' })   // kind 'paper': the strip in real 3D paper (paper/strip3d.js); default is the DOM strip
//   booth.strip(who, { title, paper })          // `paper` ('buff' | 'pink' | 'orange' | 'green'): the stack keeps tonight's runs of each
//
// The number a stack shows is the session count less what is still pending on a strip. Touches
// `document` only inside functions, and works (without stacks) when there is none.

import { createWallet } from './wallet.js';
import { createTicketStrip } from './strip.js';
import { createPaperStrip } from './paper/strip3d.js';
import { createStack } from './stack.js';
import { createTicketSounds } from './sounds.js';

const BOT_TEAR_MS = 1200; // the computer tears its strip this long after it is fully printed
export const RUNS_KEY = 'recRoom.tickets.runs.v1'; // sessionStorage: { me: [{ paper, n }], p2: [...], bot: [...] }
const WHO = ['me', 'p2', 'bot'];

function sessionStore() {
  try {
    return globalThis.sessionStorage || null;
  } catch {
    return null;
  }
}

// Runs of tonight's tickets for each stack, oldest first, adjacent runs of one paper merged.
function cleanRuns(list) {
  const out = [];
  for (const r of Array.isArray(list) ? list : []) {
    const n = Math.floor(Number(r && r.n));
    if (!(n > 0)) continue;
    const paper = r && typeof r.paper === 'string' ? r.paper : 'buff';
    const last = out[out.length - 1];
    if (last && last.paper === paper) last.n += n;
    else out.push({ paper, n });
  }
  return out;
}

function whole(n) {
  const x = Math.floor(Number(n));
  return Number.isFinite(x) && x > 0 ? x : 0;
}

function fmt(n) {
  try {
    return Number(n).toLocaleString('en-US');
  } catch {
    return String(n);
  }
}

// Which stacks each kind has: who -> { corner, flipped, name }.
const LAYOUTS = {
  off: { me: { corner: 'bottom-right' } },
  one: { me: { corner: 'bottom-right' } },
  duo: { me: { corner: 'bottom-right' } },
  bot: { me: { corner: 'bottom-right' }, bot: { corner: 'top-left', name: 'Computer' } },
  pass: { me: { corner: 'bottom-right', name: 'Player 1' }, p2: { corner: 'top-left', flipped: true, name: 'Player 2' } },
};

export function createBooth({ audio, wallet = createWallet() } = {}) {
  const sounds = createTicketSounds(audio);
  const stacks = {}; // who -> stack
  const pending = { me: 0, p2: 0, bot: 0 }; // credited, not yet landed in the stack
  const runs = { me: [], p2: [], bot: [] }; // tonight's tickets by paper, per stack (kept in sessionStorage)
  const store = sessionStore();
  try {
    const saved = store && store.getItem(RUNS_KEY);
    const obj = saved ? JSON.parse(saved) : null;
    if (obj && typeof obj === 'object') for (const w of WHO) runs[w] = cleanRuns(obj[w]);
  } catch {
    /* no memory of earlier runs: the stack shows buff */
  }
  function saveRuns() {
    try {
      if (store) store.setItem(RUNS_KEY, JSON.stringify(runs));
    } catch {
      /* full or blocked: they live in memory */
    }
  }
  // The runs never hold more than the wallet's session count (it may have been reset elsewhere):
  // the oldest go first.
  function syncRuns(who) {
    let extra = runs[who].reduce((a, r) => a + r.n, 0) - wallet.session(who);
    if (extra <= 0) return;
    const out = runs[who].map((r) => ({ ...r }));
    while (extra > 0 && out.length) {
      const cut = Math.min(out[0].n, extra);
      out[0].n -= cut;
      extra -= cut;
      if (out[0].n === 0) out.shift();
    }
    runs[who] = out;
    saveRuns();
  }
  function addRun(who, paper, n) {
    if (!runs[who] || !(n > 0)) return;
    runs[who] = cleanRuns([...runs[who], { paper, n }]);
    saveRuns();
  }
  const strips = new Set();
  const mineListeners = new Set();
  let kind = 'off';
  let visible = true;
  let playing = false; // in a game: a stack shows only while one of its strips is out (CONTRACT 38.1)
  const out = { me: 0, p2: 0, bot: 0 }; // strips with tickets printed and not yet cleared
  let them = null;
  let gone = false;

  const hasDom = () => typeof document !== 'undefined' && !!document.body;

  function shownFor(who) {
    return Math.max(0, wallet.session(who) - (pending[who] || 0));
  }

  function sheetFor(who) {
    const lines = ['Tonight ' + fmt(shownFor(who))];
    if (who === 'me') {
      lines.push('This iPad, all time ' + fmt(Math.max(0, wallet.lifetime - (pending.me || 0))));
      if (kind === 'duo' && them !== null) lines.push('Them tonight ' + fmt(them));
    }
    return { lines };
  }

  function refresh(who, bump) {
    const s = stacks[who];
    if (!s) return;
    syncRuns(who);
    if (s.setRuns) s.setRuns(runs[who]);
    s.set(shownFor(who), { bump: !!bump });
    s.setSheet(sheetFor(who));
  }

  function refreshAll() {
    for (const who of Object.keys(stacks)) refresh(who, false);
    if (stacks.me) stacks.me.setThem(kind === 'duo' ? them : null);
  }

  const offChange = wallet.onChange((e) => {
    if (gone) return;
    if (e && e.who) refresh(e.who, false);
    else refreshAll();
    if (e && (e.who === 'me' || !e.who)) {
      for (const fn of [...mineListeners]) {
        try {
          fn(wallet.session('me'));
        } catch {
          /* a listener's trouble is its own */
        }
      }
    }
  });

  function setPlayers(k) {
    if (gone) return;
    kind = LAYOUTS[k] ? k : 'off';
    if (!hasDom()) return;
    const want = LAYOUTS[kind];
    for (const who of Object.keys(stacks)) {
      const w = want[who];
      const s = stacks[who];
      const cur = s.config;
      if (!w || cur.corner !== w.corner || !!cur.flipped !== !!w.flipped || (cur.name || '') !== (w.name || '')) {
        s.dispose();
        delete stacks[who];
      }
    }
    for (const who of Object.keys(want)) {
      if (stacks[who]) continue;
      const w = want[who];
      const s = createStack({ who, name: w.name || '', corner: w.corner, flipped: !!w.flipped });
      s.config = { corner: w.corner, flipped: !!w.flipped, name: w.name || '' };
      s.show(shownNow(who));
      document.body.append(s.el);
      stacks[who] = s;
    }
    refreshAll();
  }

  // During play nobody looks at the pile, and it sits on the game: it shows when tickets are being
  // given (a strip is out) and in the lobby's lists.
  const shownNow = (who) => visible && (!playing || out[who] > 0);
  function applyShown() {
    for (const who of Object.keys(stacks)) stacks[who].show(shownNow(who));
  }

  function show(on) {
    visible = !!on;
    applyShown();
  }

  /** A game is on (true) or the lobby is up (false). */
  function setPlaying(on) {
    playing = !!on;
    applyShown();
  }

  function whoOf(seat, me) {
    if (seat === me) return 'me';
    if (kind === 'bot') return 'bot';
    if (kind === 'pass') return 'p2';
    return null;
  }

  function setThem(n) {
    them = n === null || n === undefined || !Number.isFinite(Number(n)) ? null : whole(n);
    if (stacks.me) {
      stacks.me.setThem(kind === 'duo' ? them : null);
      stacks.me.setSheet(sheetFor('me'));
    }
  }

  function resetSession() {
    for (const s of strips) s.forget();
    pending.me = pending.p2 = pending.bot = 0;
    for (const w of WHO) runs[w] = [];
    saveRuns();
    wallet.resetSession();
    refreshAll();
  }

  function onMine(fn) {
    if (typeof fn !== 'function') return () => {};
    mineListeners.add(fn);
    return () => mineListeners.delete(fn);
  }

  // A strip for `who`, wired to this booth.
  function strip(who, { title, paper, kind: stripKind, seed } = {}) {
    const opts = {};
    if (seed !== undefined) opts.seed = seed;
    if (title !== undefined) opts.title = title;
    if (paper !== undefined) opts.paper = paper;
    const paperName = typeof paper === 'string' ? paper : 'buff';
    const inner = stripKind === 'paper' ? createPaperStrip(opts) : createTicketStrip(opts); // 'paper': real 3D paper (CONTRACT 35)
    let mine = 0; // tickets credited by the current print and not yet landed
    let botTimer = 0;
    let dead = false;
    let gen = 0; // one per print: a bundle still in the air from an earlier print must not unpend this one
    let isOut = false; // this strip has tickets out: its stack shows during play

    function setOut(on) {
      if (isOut === !!on || out[who] === undefined) return;
      isOut = !!on;
      out[who] = Math.max(0, out[who] + (isOut ? 1 : -1));
      applyShown();
    }

    function unpend() {
      if (!mine) return 0;
      const k = mine;
      mine = 0;
      pending[who] = Math.max(0, (pending[who] || 0) - k);
      return k;
    }

    // Everything credited but not landed shows at once (card hidden, or the strip disposed).
    function settle() {
      gen += 1;
      clearTimeout(botTimer);
      botTimer = 0;
      if (unpend()) refresh(who, true);
    }

    function print(count, opts) {
      if (dead) return;
      const o = opts || {};
      settle();
      const n = whole(count);
      setOut(n > 0);
      if (n > 0 && (who === 'me' || who === 'p2' || who === 'bot')) {
        mine = n;
        pending[who] = (pending[who] || 0) + n;
        addRun(who, paperName, n); // before the wallet's change event, so the stack redraws with it
        wallet.add(who, n); // its change event shows (session - pending): the number does not jump
      }
      inner.print(count, {
        ...o,
        onTicket: o.onTicket || (() => sounds.ticket()),
        onTear: (c) => {
          try {
            (o.onTear || (() => sounds.tear()))(c);
          } catch {
            /* ignore */
          }
        },
        onFold: () => {
          try {
            sounds.fold();
          } catch {
            /* ignore */
          }
          if (typeof o.onFold === 'function') {
            try {
              o.onFold();
            } catch {
              /* ignore */
            }
          }
        },
        onPrinted: () => {
          if (typeof o.onPrinted === 'function') {
            try {
              o.onPrinted();
            } catch {
              /* ignore */
            }
          }
          if (who === 'bot' && !dead) {
            clearTimeout(botTimer);
            botTimer = setTimeout(() => inner.collect(), BOT_TEAR_MS);
          }
        },
        onFolded: ({ rect, count: c, clone }) => {
          const k = mine;
          const g = gen;
          const s = stacks[who];
          const after = Math.max(0, wallet.session(who) - ((pending[who] || 0) - k)); // what it shows once this lands
          const done = () => {
            if (g === gen) unpend(); // settled meanwhile: its tickets already show
            refresh(who, false);
          };
          if (typeof o.onFolded === 'function') {
            try {
              o.onFolded({ rect, count: c, clone });
            } catch {
              /* ignore */
            }
          }
          if (!s || !k) {
            done();
            return;
          }
          if (!rect) {
            unpend();
            s.set(after, { bump: true });
            s.setSheet(sheetFor(who));
            try {
              sounds.land(Math.min(1, c / 60));
            } catch {
              /* ignore */
            }
            return;
          }
          s.arrive(
            rect,
            after,
            () => {
              try {
                sounds.land(Math.min(1, c / 60));
              } catch {
                /* ignore */
              }
              done();
            },
            { clone },
          );
        },
      });
    }

    const wrapped = {
      el: inner.el,
      label: inner.label,
      receipt: inner.receipt,
      print,
      collect: () => inner.collect(),
      setFloor: (px, opts) => inner.setFloor(px, opts), // Skee Ball's machine front (CONTRACT 33.4, 33.6)
      layout: (o) => (inner.layout ? inner.layout(o) : undefined), // paper strips only (CONTRACT 35.3)
      inner, // the strip underneath (the paper strip's `sim` and `_tick` are for the dev page and tests)
      clear() {
        settle();
        setOut(false);
        inner.clear();
      },
      dispose() {
        dead = true;
        settle();
        setOut(false);
        strips.delete(wrapped);
        inner.dispose();
      },
      // internal: the booth's session was reset; nothing here is pending any more
      forget() {
        clearTimeout(botTimer);
        mine = 0;
      },
      get count() {
        return inner.count;
      },
      get torn() {
        return inner.torn;
      },
      get printed() {
        return inner.printed;
      },
      get folded() {
        return inner.folded;
      },
    };
    strips.add(wrapped);
    return wrapped;
  }

  function dispose() {
    gone = true;
    offChange();
    for (const s of [...strips]) s.dispose();
    for (const who of Object.keys(stacks)) stacks[who].dispose();
    mineListeners.clear();
  }

  setPlayers('off');

  return { wallet, setPlayers, show, setPlaying, whoOf, setThem, resetSession, strip, onMine, dispose };
}
