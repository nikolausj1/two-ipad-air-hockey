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
//   booth.strip(who, { title, paper })          // `paper` ('buff' | 'pink' | 'orange' | 'green'): the colour of the strip
//
// The corner stacks are a count only (CONTRACT 39.2): the number a stack shows is the session count
// less what is still pending on a strip. A strip's paper falls and lies on the floor; the number goes up
// once, with the landing sound, when it has landed (the strip's `onFolded`, now "landed").
//
// No new game until the other player has their tickets (CONTRACT 39.3):
//   booth.out                      // true while a strip of 'me' on this device has tickets printing, or printed and not torn
//   booth.setThemOut(true|false|null) // two iPads: what the other iPad said about its strip (null: gone, forget it)
//   booth.locked                   // a result's Play again and Leave are locked (boolean)
//   const off = booth.onLock((locked, why) => {});   // on every change; why: 'them' | 'strips' | null; off() unsubscribes
//   booth.onMine(fn) also calls fn when `out` changes.
// Locked while: one: never; bot: the computer's strip is not torn ('strips'); pass: either strip is not torn
// ('strips'); duo: the other iPad says so ('them'), and from this device's own print() until the other iPad's
// first word, at most LOCK_HOLD_MS ('them'). A strip of no tickets locks nothing; "torn" is the rip (onTear),
// not the landing. clear()/dispose() of a strip, setPlayers and resetSession let go of what they held.
// `createBooth({ setTimer, clearTimer })` replace setTimeout/clearTimeout (tests).
//
// Touches `document` only inside functions, and works (without stacks) when there is none.

import { createWallet } from './wallet.js';
import { createTicketStrip } from './strip.js';
import { createPaperStrip } from './paper/strip3d.js';
import { createStack } from './stack.js';
import { createTicketSounds } from './sounds.js';

const BOT_TEAR_MS = 1200; // the computer tears its strip this long after it is fully printed
export const LOCK_HOLD_MS = 3000; // two iPads: after this device's own print, locked this long at most until the other iPad speaks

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

export function createBooth({ audio, wallet = createWallet(), setTimer = null, clearTimer = null } = {}) {
  const sounds = createTicketSounds(audio);
  const stacks = {}; // who -> stack
  const pending = { me: 0, p2: 0, bot: 0 }; // credited, not yet landed (the stack does not show them yet)
  const setT = (fn, ms) => (setTimer || ((f, m) => setTimeout(f, m)))(fn, ms);
  const clearT = (id) => (clearTimer || ((i) => clearTimeout(i)))(id);
  const strips = new Set();
  const mineListeners = new Set();
  const lockListeners = new Set();
  const live = { me: 0, p2: 0, bot: 0 }; // strips with tickets printing or printed and not yet torn (CONTRACT 39.3)
  let themOut = false; // the other iPad said its strip is not torn
  let holdTimer = 0; // this device printed: locked until the other iPad speaks, or LOCK_HOLD_MS
  let holding = false;
  let lastOut = false;
  let lastLocked = false;
  let lastWhy = null;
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
    if (e && (e.who === 'me' || !e.who)) tellMine();
  });

  function tellMine() {
    for (const fn of [...mineListeners]) {
      try {
        fn(wallet.session('me'));
      } catch {
        /* a listener's trouble is its own */
      }
    }
  }

  // ---- the lock (CONTRACT 39.3): no new game until the other player has their tickets
  function lockState() {
    if (kind === 'bot') return live.bot > 0 ? 'strips' : null;
    if (kind === 'pass') return live.me > 0 || live.p2 > 0 ? 'strips' : null;
    if (kind === 'duo') return themOut || holding ? 'them' : null;
    return null;
  }

  // Tell the listeners what changed: the lock, and `out` (which the other iPad is told about).
  function recompute() {
    if (gone) return;
    const o = live.me > 0;
    const why = lockState();
    const lk = why !== null;
    const outChanged = o !== lastOut;
    const lockChanged = lk !== lastLocked || why !== lastWhy;
    lastOut = o;
    lastLocked = lk;
    lastWhy = why;
    if (outChanged) tellMine();
    if (lockChanged) {
      for (const fn of [...lockListeners]) {
        try {
          fn(lk, why);
        } catch {
          /* a listener's trouble is its own */
        }
      }
    }
  }

  function endHold() {
    holding = false;
    if (holdTimer) clearT(holdTimer);
    holdTimer = 0;
  }

  function startHold() {
    if (kind !== 'duo') return;
    endHold();
    holding = true;
    holdTimer = setT(() => {
      holdTimer = 0;
      holding = false;
      recompute();
    }, LOCK_HOLD_MS);
  }

  /** What the other iPad said about its strip: true or false; null when it is gone. Its first word after this device's own print ends the hold. */
  function setThemOut(on) {
    if (gone) return;
    themOut = on === true;
    endHold();
    recompute();
  }

  function onLock(fn) {
    if (typeof fn !== 'function') return () => {};
    lockListeners.add(fn);
    return () => lockListeners.delete(fn);
  }

  function setPlayers(k) {
    if (gone) return;
    kind = LAYOUTS[k] ? k : 'off';
    themOut = false;
    endHold();
    recompute();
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
    endHold();
    themOut = false;
    wallet.resetSession();
    refreshAll();
    recompute();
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
    const inner = stripKind === 'paper' ? createPaperStrip(opts) : createTicketStrip(opts); // 'paper': real 3D paper (CONTRACT 35)
    let mine = 0; // tickets credited by the current print and not yet landed
    let botTimer = 0;
    let dead = false;
    let gen = 0; // one per print: a bundle still in the air from an earlier print must not unpend this one
    let isLive = false; // tickets printing or printed and not torn (the lock)
    let isOut = false; // this strip has tickets out: its stack shows during play

    function setOut(on) {
      if (isOut === !!on || out[who] === undefined) return;
      isOut = !!on;
      out[who] = Math.max(0, out[who] + (isOut ? 1 : -1));
      applyShown();
    }

    function setLive(on) {
      if (isLive === !!on || live[who] === undefined) return;
      isLive = !!on;
      live[who] = Math.max(0, live[who] + (isLive ? 1 : -1));
      recompute();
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
      setLive(n > 0);
      if (n > 0 && who === 'me') {
        startHold();
        recompute();
      }
      if (n > 0 && (who === 'me' || who === 'p2' || who === 'bot')) {
        mine = n;
        pending[who] = (pending[who] || 0) + n;
        wallet.add(who, n); // its change event shows (session - pending): the number does not jump
      }
      inner.print(count, {
        ...o,
        onTicket: o.onTicket || (() => sounds.ticket()),
        onTear: (c) => {
          setLive(false);
          try {
            (o.onTear || (() => sounds.tear()))(c);
          } catch {
            /* ignore */
          }
        },
        onFold: () => {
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
        // The paper has landed and lies on the floor: now the number goes up, once, with the landing sound.
        onFolded: ({ count: c } = {}) => {
          const k = mine;
          const s = stacks[who];
          if (typeof o.onFolded === 'function') {
            try {
              o.onFolded({ count: c });
            } catch {
              /* ignore */
            }
          }
          if (!k) {
            refresh(who, false);
            return;
          }
          unpend();
          refresh(who, true);
          if (s) {
            try {
              sounds.land(Math.min(1, c / 60));
            } catch {
              /* ignore */
            }
          }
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
        setLive(false);
        inner.clear();
      },
      dispose() {
        dead = true;
        settle();
        setOut(false);
        setLive(false);
        strips.delete(wrapped);
        inner.dispose();
      },
      // internal: the booth's session was reset; nothing here is pending any more
      forget() {
        clearTimeout(botTimer);
        mine = 0;
        setLive(false);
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
    lockListeners.clear();
    endHold();
  }

  setPlayers('off');

  return {
    wallet,
    setPlayers,
    show,
    setPlaying,
    whoOf,
    setThem,
    resetSession,
    strip,
    onMine,
    setThemOut,
    onLock,
    get out() { return live.me > 0; },
    get locked() { return lockState() !== null; },
    get lockWhy() { return lockState(); },
    dispose,
  };
}
