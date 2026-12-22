// A stand-in for the iOS app's native link bridge (docs/rec-room/CONTRACT-ios.md, sections 3.1
// to 3.3), so two browser tabs of one origin, or two fake windows in Node, can play each other.
//
//   installFakeNativeLink();   // in a page, before the game makes its transport
//
// Test controls on window.__fakeLink:
//   drop()     cut the link; the page hears peer up:false, and the guest reconnects by itself
//   deny()     the next host / join / watch answers error 'denied'
//   denyWatch(ms)  the next watch on:true answers error 'denied' a little later (as the real
//                  link does, even with a table already open)
//   mute(on)   swallow every frame in and out, with the link still "up"
//   ops        the last ops the page posted
//   destroy()  stop all timers (Node)

const CHANNEL = 'recroom-native-link-fake';

const DEFAULTS = {
  joinTimeout: 8000,
  replaceAfter: 3500, // a guest silent this long may be replaced; a dropped link holds its seat as long
  fullAfter: 12000, // a reconnecting guest gives up after this long of 'full'
  denyWatchAfter: 1000,
  advertEvery: 1000,
  advertTtl: 5000, // a tab that died without saying goodbye drops out of the list
  findEvery: 250,
  reconnect: [500, 1000, 2000, 3000],
};

// The sentences LocalLink.swift sends.
const TEXT = {
  'no-table': 'No table with that code was found nearby.',
  full: 'That table is full.',
  version: 'The two devices have different versions of Rec Room. Update both.',
  denied: 'Rec Room needs Local Network access. Turn it on in Settings.',
};

/** An in-memory BroadcastChannel: every channel() hears the others, later, as a copy. */
export function createMemoryChannels() {
  const all = new Set();
  return function channel() {
    const ch = {
      onmessage: null,
      postMessage(data) {
        const copy = structuredClone(data);
        setTimeout(() => {
          for (const other of all) {
            if (other !== ch && other.onmessage) other.onmessage({ data: structuredClone(copy) });
          }
        }, 0);
      },
      close() {
        all.delete(ch);
      },
    };
    all.add(ch);
    return ch;
  };
}

/** Puts the fake bridge on `win`, talking to the other fakes over `channel`. */
export function createFakeNativeLink(channel, win, options = {}) {
  const cfg = { ...DEFAULTS, ...options };
  const me = Math.random().toString(36).slice(2);
  const ops = [];
  const tables = new Map(); // host id -> {code, since, info, seen}
  let sess = null; // the live session
  let info = null; // announced fields
  let watching = false;
  let lastList = '[]';
  let denyNext = false;
  let denyWatchNext = null; // ms to wait, when the next watch is to be refused
  let denyWatchTimer = null;
  let muted = false;
  let destroyed = false;
  let connSeq = 0;

  const net = (m) => {
    if (!destroyed) channel.postMessage({ ...m, from: me });
  };

  /** One event to the page, never inside postMessage, and never for a session that has ended. */
  function emit(ev, s) {
    const copy = structuredClone(ev);
    setTimeout(() => {
      if (destroyed || (s && sess !== s)) return;
      if (typeof win.__recroomLink === 'function') win.__recroomLink(copy);
    }, 0);
  }
  const say = (s, ev) => emit({ ...ev, sid: s.sid }, s);

  // --- adverts ------------------------------------------------------------------
  function advertise(to) {
    if (sess && sess.role === 'host') net({ k: 'adv', to, code: sess.code, since: sess.since, info });
  }

  function emitNearby() {
    const now = Date.now();
    const byCode = new Map();
    for (const [id, t] of tables) {
      if (now - t.seen > cfg.advertTtl) {
        tables.delete(id);
        continue;
      }
      const prev = byCode.get(t.code);
      if (!prev || t.since > prev.since) byCode.set(t.code, { ...t.info, code: t.code, since: t.since });
    }
    if (sess && sess.role === 'host') byCode.delete(sess.code);
    const list = [...byCode.values()].sort((a, b) => b.since - a.since);
    const sig = JSON.stringify(list);
    if (!watching || sig === lastList) return;
    lastList = sig;
    emit({ ev: 'nearby', list });
  }

  const beat = setInterval(() => {
    advertise();
    if (watching) emitNearby();
  }, cfg.advertEvery);

  // --- sessions -----------------------------------------------------------------
  function end() {
    const s = sess;
    if (!s) return;
    sess = null;
    clearTimeout(s.deadline);
    clearTimeout(s.retry);
    clearInterval(s.find);
    if (s.conn) net({ k: 'bye', to: s.conn.peer, conn: s.conn.id });
    if (s.role === 'host') net({ k: 'gone' });
  }

  function refuse(op, code) {
    emit({ ev: 'error', sid: op.sid, during: op.op, code, m: TEXT[code] }, sess);
  }

  /** The guest looks for its code and knocks on the newest table that carries it. */
  function search(s) {
    clearInterval(s.find);
    const knock = () => {
      if (sess !== s || s.conn || s.over) return;
      net({ k: 'find', code: s.code });
      let best = null;
      for (const [id, t] of tables) {
        if (t.code === s.code && Date.now() - t.seen <= cfg.advertTtl && (!best || t.since > best.since)) best = { id, since: t.since };
      }
      if (best) {
        s.asked = `${me}:${++connSeq}`;
        net({ k: 'hello', to: best.id, v: s.v, code: s.code, conn: s.asked });
      }
    };
    s.find = setInterval(knock, cfg.findEvery);
    knock();
  }

  function reconnect(s) {
    clearTimeout(s.retry);
    const wait = cfg.reconnect[Math.min(s.tries, cfg.reconnect.length - 1)];
    s.tries++;
    s.retry = setTimeout(() => {
      if (sess !== s || s.conn || s.over) return;
      search(s);
      // Give this attempt one wait's length, then back off again.
      s.retry = setTimeout(() => {
        clearInterval(s.find);
        reconnect(s);
      }, Math.max(wait, cfg.findEvery * 2));
    }, wait);
  }

  /** A refused guest gives up: the error, then 'closed', and no more knocking. */
  function giveUp(s, code) {
    s.over = true;
    clearTimeout(s.deadline);
    clearTimeout(s.retry);
    clearInterval(s.find);
    say(s, { ev: 'error', during: 'join', code, m: TEXT[code] });
    say(s, { ev: 'state', s: 'closed' });
  }

  /** The link is gone. `quiet`: tell the page nothing but peer up:false (the drop() control). */
  function linkLost(s, quiet) {
    if (!s.conn) return;
    // A dropped link is not noticed at once: on the host it goes on holding the seat.
    if (quiet && s.role === 'host') s.ghost = { heard: s.conn.heard };
    s.conn = null;
    say(s, { ev: 'peer', up: false });
    if (s.role !== 'guest') return;
    if (!quiet) say(s, { ev: 'state', s: 'reconnecting' });
    s.tries = 0;
    s.fullSince = null;
    reconnect(s);
  }

  // --- ops from the page --------------------------------------------------------
  function handle(op) {
    if (destroyed || !op) return;
    ops.push(op);
    if (ops.length > 500) ops.shift();
    switch (op.op) {
      case 'host':
      case 'join': {
        end();
        const s = (sess = {
          role: op.op === 'host' ? 'host' : 'guest',
          sid: op.sid,
          code: op.code,
          v: cfg.version ?? op.v, // `version`: pretend to be another release
          since: Date.now(),
          conn: null,
          tries: 0,
          joined: false,
        });
        if (denyNext) {
          denyNext = false;
          refuse(op, 'denied');
          return;
        }
        say(s, { ev: 'state', s: 'connecting' });
        if (s.role === 'host') {
          say(s, { ev: 'hosted', code: s.code });
          say(s, { ev: 'state', s: 'open' });
          advertise();
        } else {
          s.deadline = setTimeout(() => {
            if (sess !== s || s.joined) return;
            clearInterval(s.find);
            say(s, { ev: 'error', during: 'join', code: 'no-table', m: TEXT['no-table'] });
            say(s, { ev: 'state', s: 'closed' });
          }, cfg.joinTimeout);
          search(s);
        }
        return;
      }
      case 'leave':
        end(); // the announced fields stay until `announce` null, as in the app
        return;
      case 'send':
        if (sess && sess.conn && !muted && typeof op.d === 'string') net({ k: 'data', to: sess.conn.peer, conn: sess.conn.id, d: op.d });
        return;
      case 'announce':
        info = op.info ? { ...op.info } : null;
        advertise();
        return;
      case 'watch':
        if (op.on && denyNext) {
          denyNext = false;
          emit({ ev: 'error', during: 'watch', code: 'denied', m: TEXT.denied });
          return;
        }
        watching = !!op.on;
        clearTimeout(denyWatchTimer);
        if (watching && denyWatchNext !== null) {
          denyWatchTimer = setTimeout(() => emit({ ev: 'error', during: 'watch', code: 'denied', m: TEXT.denied }), denyWatchNext);
          denyWatchNext = null;
        }
        if (watching) {
          lastList = '[]';
          net({ k: 'query' });
          emitNearby();
        } else {
          lastList = '[]';
          emit({ ev: 'nearby', list: [] });
        }
        return;
      default:
    }
  }

  // --- the "network" ------------------------------------------------------------
  channel.onmessage = (e) => {
    const m = e && e.data;
    if (destroyed || !m || (m.to && m.to !== me)) return;
    const s = sess;
    const onConn = () => !!(s && s.conn && s.conn.peer === m.from && s.conn.id === m.conn);
    switch (m.k) {
      case 'adv':
        tables.set(m.from, { code: m.code, since: m.since, info: m.info, seen: Date.now() });
        emitNearby();
        return;
      case 'gone':
        tables.delete(m.from);
        emitNearby();
        return;
      case 'query':
        advertise(m.from);
        return;
      case 'find':
        if (s && s.role === 'host' && s.code === m.code) advertise(m.from);
        return;
      case 'hello': {
        if (!s || s.role !== 'host' || muted) return;
        const no = (why) => net({ k: 'no', to: m.from, conn: m.conn, why });
        if (m.v !== s.v) return no('version');
        if (m.code !== s.code) return no('code');
        if (s.conn) {
          if (s.conn.peer !== m.from && Date.now() - s.conn.heard <= cfg.replaceAfter) return no('full');
          net({ k: 'bye', to: s.conn.peer, conn: s.conn.id });
          s.conn = null;
          say(s, { ev: 'peer', up: false });
        } else if (s.ghost && Date.now() - s.ghost.heard <= cfg.replaceAfter) {
          return no('full');
        }
        s.ghost = null;
        s.conn = { id: m.conn, peer: m.from, heard: Date.now() };
        net({ k: 'welcome', to: m.from, conn: m.conn });
        say(s, { ev: 'peer', up: true });
        return;
      }
      case 'welcome':
        // Only the latest knock counts; an answer to an earlier one is let go.
        if (!s || s.role !== 'guest' || s.conn || m.conn !== s.asked) return;
        s.conn = { id: m.conn, peer: m.from, heard: Date.now() };
        clearTimeout(s.deadline);
        clearTimeout(s.retry);
        clearInterval(s.find);
        if (!s.joined) {
          s.joined = true;
          say(s, { ev: 'joined', code: s.code });
        }
        say(s, { ev: 'peer', up: true });
        say(s, { ev: 'state', s: 'open' });
        return;
      case 'no': {
        if (!s || s.role !== 'guest' || s.conn || s.over || m.conn !== s.asked) return;
        if (m.why !== 'full' && m.why !== 'version') return;
        // While reconnecting, 'full' may be our own dead link still holding the seat.
        if (m.why === 'full' && s.joined) {
          s.fullSince ??= Date.now();
          if (Date.now() - s.fullSince <= cfg.fullAfter) return;
        }
        giveUp(s, m.why);
        return;
      }
      case 'data':
        if (!onConn() || muted || m.d[0] === '~') return;
        s.conn.heard = Date.now();
        say(s, { ev: 'msg', d: m.d });
        return;
      case 'bye':
        if (onConn()) linkLost(s, false);
        return;
      case 'cut':
        if (onConn()) linkLost(s, true);
        return;
      default:
    }
  };

  /** A closing tab looks like the link dropping. */
  function onPageHide() {
    if (!sess) return;
    if (sess.conn) net({ k: 'bye', to: sess.conn.peer, conn: sess.conn.id });
    if (sess.role === 'host') net({ k: 'gone' });
    linkLost(sess, false);
  }
  if (typeof win.addEventListener === 'function') win.addEventListener('pagehide', onPageHide);

  const controls = {
    ops,
    drop() {
      if (!sess || !sess.conn) return;
      net({ k: 'cut', to: sess.conn.peer, conn: sess.conn.id });
      linkLost(sess, true);
    },
    deny() {
      denyNext = true;
    },
    denyWatch(ms = cfg.denyWatchAfter) {
      denyWatchNext = ms;
    },
    mute(on) {
      muted = !!on;
    },
    destroy() {
      onPageHide();
      end();
      destroyed = true;
      clearInterval(beat);
      clearTimeout(denyWatchTimer);
      if (typeof win.removeEventListener === 'function') win.removeEventListener('pagehide', onPageHide);
      channel.close();
    },
  };

  const webkit = { messageHandlers: { recroomLink: { postMessage: (op) => handle(structuredClone(op)) } } };
  // Safari has a `webkit` of its own that plain assignment may not replace.
  Object.defineProperty(win, 'webkit', { value: webkit, configurable: true, writable: true });
  win.RecRoomNative = { platform: 'ios', app: '1.0', build: '1', idiom: 'pad', model: 'fake', link: true };
  win.__fakeLink = controls;
  return controls;
}

/** In a page: the fake between tabs of the same origin. */
export function installFakeNativeLink(options = {}) {
  if (window.__fakeLink) return window.__fakeLink;
  return createFakeNativeLink(new BroadcastChannel(CHANNEL), window, options);
}
