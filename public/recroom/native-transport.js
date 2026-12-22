// Transport for two-device play inside the iOS app (docs/rec-room/CONTRACT-ios.md, section 3).
//
// The app has no WebRTC and no internet: a native bridge finds the other device and carries
// text frames. This file puts the object createTransport() of ../transport.js hands out on top
// of that bridge, so the lobby and the games cannot tell the difference:
//
//   const t = createNativeTransport({ onMessage, onPeer, onState, onNearby });
//
// The website imports this file too, so nothing here touches `window` until it is called.

export const LINK_VERSION = 1;

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // no I, L, O: the same as transport.js

const TIMING = {
  ping: 2000, // heartbeat interval
  stale: 5000, // no traffic from the peer for this long = treat as gone
  tick: 500, // how often the two above are looked at
  hostTimeout: 10000, // no 'hosted' from the bridge
  joinTimeout: 20000, // a backstop only: the native side reports 'no-table' itself after 8 s
};

function safe(fn, ...args) {
  if (typeof fn !== 'function') return;
  try {
    fn(...args);
  } catch {
    /* a callback must never break the transport */
  }
}

function makeCode() {
  let code = '';
  const bytes = new Uint8Array(4);
  try {
    crypto.getRandomValues(bytes);
  } catch {
    for (let i = 0; i < 4; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  for (let i = 0; i < 4; i++) code += ALPHABET[bytes[i] % ALPHABET.length];
  return code;
}

function normCode(code) {
  return String(code == null ? '' : code).trim().toUpperCase();
}

function linkError(message, code) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function bridgeOf(win) {
  const h = win && win.webkit && win.webkit.messageHandlers && win.webkit.messageHandlers.recroomLink;
  return h && typeof h.postMessage === 'function' ? h : null;
}

/** True when the page runs inside the app and the bridge exists. */
export function nativeLinkAvailable() {
  try {
    return typeof window !== 'undefined' && !!window.RecRoomNative && !!bridgeOf(window);
  } catch {
    return false;
  }
}

/** Opens this app's page in the Settings app (to turn Local Network on). False outside the app. */
export function openAppSettings() {
  return typeof window !== 'undefined' && post(window, { op: 'settings' });
}

/** Posts one op. False when there is no bridge or it throws. */
function post(win, op) {
  try {
    const h = bridgeOf(win);
    if (!h) return false;
    h.postMessage(op);
    return true;
  } catch {
    return false;
  }
}

/** One per page: the session counter, and which transport object the native events go to. */
function hubOf(win) {
  let hub = win.__recroomLinkHub;
  if (hub) return hub;
  // The counter starts from the clock so that a reloaded page never reuses the sid of the
  // session the old page left running on the native side.
  hub = win.__recroomLinkHub = { sid: Date.now() % 1000000000, live: null };
  win.__recroomLink = (ev) => {
    if (!hub.live || !ev || typeof ev !== 'object') return;
    try {
      hub.live.event(ev);
    } catch {
      /* never let an error travel back over the bridge */
    }
  };
  // A reload does not reach the native side: clear whatever the old page left behind.
  post(win, { op: 'leave' });
  post(win, { op: 'announce', info: null });
  post(win, { op: 'watch', on: false });
  return hub;
}

export function createNativeTransport(opts = {}) {
  const o = opts || {};
  const timing = { ...TIMING, ...o._timing };
  const win = typeof window !== 'undefined' ? window : null;
  const hub = win ? hubOf(win) : null;

  let state = 'closed';
  let code = null;
  let rtt = null;
  let reason = '';
  let reasonCode = ''; // the `code` of the error behind `reason` ('denied', 'version', ...), for the lobby
  let present = false;
  let everPeer = false;
  let sid = null; // the live session, or null
  let pending = null; // the host() or join() still waiting
  let linkUp = null; // the bridge's last word on the peer; null before it said anything
  let lastSeen = 0;
  let lastPing = 0;
  let timer = null;
  let watching = false;
  let announced = false;
  let dead = false; // closed, or replaced by a newer transport object

  const drives = () => !dead && !!hub && hub.live === me;

  function setState(s) {
    if (state === s) return;
    state = s;
    safe(o.onState, s);
  }

  function peerUp() {
    if (present || sid === null) return;
    present = true;
    lastSeen = Date.now();
    const ev = everPeer ? 'rejoined' : 'joined';
    everPeer = true;
    safe(o.onPeer, ev);
  }

  function peerDown(silent) {
    if (!present) return;
    present = false;
    rtt = null;
    if (!silent) safe(o.onPeer, 'left');
  }

  function stopTimers() {
    clearInterval(timer);
    timer = null;
  }

  function frame(msg, drop) {
    let d;
    try {
      d = JSON.stringify(msg);
    } catch {
      return false;
    }
    return post(win, { op: 'send', d, drop });
  }

  function tick() {
    if (sid === null || !drives()) return stopTimers();
    const now = Date.now();
    if (present && now - lastSeen > timing.stale) peerDown(false);
    // Pinging goes on through a silence while the link is up: if both sides stopped when they
    // gave each other up, neither would ever hear anything again.
    if (sid !== null && (present || (linkUp === true && everPeer)) && now - lastPing >= timing.ping - 50) {
      lastPing = now;
      frame({ t: '_ping', c: performance.now() }, false);
    }
  }

  function takePending() {
    const p = pending;
    pending = null;
    if (p) clearTimeout(p.timer);
    return p;
  }

  function cancelPending() {
    const p = takePending();
    if (p) p.reject(linkError('Cancelled', 'cancelled'));
  }

  /** Forget the session. `silent`: no onPeer('left'). The caller sets the state. */
  function drop(silent) {
    sid = null;
    stopTimers();
    linkUp = null;
    everPeer = false;
    code = null;
    peerDown(silent);
    rtt = null;
  }

  /** The session failed or ended under us. */
  function fail(err) {
    const waiting = !!pending;
    const p = takePending();
    if (sid !== null) post(win, { op: 'leave' });
    reason = err.message;
    reasonCode = typeof err.code === 'string' ? err.code : '';
    drop(waiting);
    setState('closed');
    if (p) p.reject(err);
  }

  function onFrame(d) {
    let msg;
    try {
      msg = JSON.parse(d);
    } catch {
      msg = null;
    }
    // Any frame is a sign of life, unless the bridge has said the link is down.
    if (linkUp !== false) {
      lastSeen = Date.now();
      if (!present) peerUp();
    }
    if (!msg || typeof msg.t !== 'string') return;
    if (msg.t === '_ping') {
      frame({ t: '_pong', c: msg.c }, false);
    } else if (msg.t === '_pong') {
      const raw = performance.now() - msg.c;
      if (raw >= 0 && raw < 10000) rtt = rtt == null ? raw : rtt * 0.6 + raw * 0.4;
    } else if (msg.t[0] !== '_') {
      safe(o.onMessage, msg);
    }
  }

  function onError(ev) {
    const text = typeof ev.m === 'string' && ev.m ? ev.m : 'Could not connect';
    if (ev.during === 'watch') {
      reason = text;
      reasonCode = typeof ev.code === 'string' ? ev.code : '';
      if (watching) safe(o.onNearby, []);
      // Without Local Network permission nothing can be found, so an open table would look for
      // ever: end it, and the lobby says how to turn the permission on. Any other watch error
      // is not a session error, and the table, if there is one, stays open.
      if (ev.code === 'denied' && sid !== null) fail(linkError(text, 'denied'));
      return;
    }
    if (sid === null || (ev.sid != null && ev.sid !== sid)) return;
    fail(linkError(text, typeof ev.code === 'string' ? ev.code : 'failed'));
  }

  function onEvent(ev) {
    if (ev.ev === 'nearby') {
      const list = Array.isArray(ev.list) ? ev.list : [];
      if (watching || !list.length) safe(o.onNearby, list);
      return;
    }
    if (ev.ev === 'error') return onError(ev);
    if (sid === null || ev.sid !== sid) return; // an older session's event
    switch (ev.ev) {
      case 'hosted': {
        if (!pending || pending.role !== 'host') return;
        const p = takePending();
        if (typeof ev.code === 'string' && ev.code) code = ev.code;
        const got = code;
        setState('open');
        p.resolve(got);
        return;
      }
      case 'joined': {
        if (!pending || pending.role !== 'guest') return;
        const p = takePending();
        if (typeof ev.code === 'string' && ev.code) code = ev.code;
        // The handshake has passed, so the peer is there now: as with the other transports,
        // peerPresent is true and send() works when join() resolves.
        linkUp = true;
        p.resolve();
        setState('open');
        peerUp();
        return;
      }
      case 'peer':
        linkUp = !!ev.up;
        if (linkUp) {
          lastSeen = Date.now();
          peerUp();
        } else {
          peerDown(false);
        }
        return;
      case 'msg':
        if (typeof ev.d === 'string') onFrame(ev.d);
        return;
      case 'state':
        if (!['connecting', 'open', 'reconnecting', 'closed'].includes(ev.s)) return;
        if (ev.s !== 'closed') return setState(ev.s);
        // While host() or join() waits, the error that follows says why.
        if (pending) return setState('closed');
        post(win, { op: 'leave' });
        drop(false);
        setState('closed');
        return;
      default:
    }
  }

  function start(role, wanted) {
    if (dead) return Promise.reject(new Error('Transport closed'));
    return new Promise((resolve, reject) => {
      cancelPending();
      peerDown(false);
      drop(true);
      reason = '';
    reasonCode = '';
      if (!drives()) return reject(new Error('Transport closed')); // a callback closed us just now
      const mine = (sid = ++hub.sid);
      code = wanted;
      lastPing = 0;
      const what = role === 'host' ? 'Could not open a table' : 'Could not reach the table';
      pending = {
        role,
        resolve,
        reject,
        timer: setTimeout(() => fail(linkError(what, 'failed')), role === 'host' ? timing.hostTimeout : timing.joinTimeout),
      };
      setState('connecting');
      if (sid !== mine) return; // onState left or started again; that rejected this one
      stopTimers();
      timer = setInterval(tick, timing.tick);
      if (!post(win, { op: role === 'host' ? 'host' : 'join', sid: mine, code: wanted, v: LINK_VERSION })) {
        fail(linkError(what, 'failed'));
      }
    });
  }

  function leave() {
    const had = sid !== null;
    cancelPending();
    if (had && drives()) post(win, { op: 'leave' });
    drop(true);
    reason = '';
    reasonCode = '';
    if (had || state !== 'closed') setState('closed');
  }

  function watchNearby(on) {
    if (!drives()) return;
    const next = !!on;
    if (!next && !watching) return;
    watching = next;
    post(win, { op: 'watch', on: next });
  }

  function announce(info) {
    if (!drives()) return;
    let flat = null;
    if (info && typeof info === 'object' && info.code) {
      flat = {};
      for (const [k, v] of Object.entries(info)) {
        if (typeof v === 'string' || typeof v === 'boolean' || Number.isFinite(v)) flat[k] = v;
      }
    }
    if (!flat && !announced) return;
    announced = !!flat;
    post(win, { op: 'announce', info: flat });
  }

  /** Stop driving the bridge for good: closed, or a newer transport took over. */
  function retire() {
    if (dead) return;
    const had = sid !== null;
    const p = takePending();
    if (drives()) {
      if (had) post(win, { op: 'leave' });
      announce(null);
      watchNearby(false);
    }
    dead = true;
    if (hub && hub.live === me) hub.live = null;
    watching = false;
    announced = false;
    drop(true);
    state = 'closed';
    if (p) p.reject(linkError('Cancelled', 'cancelled'));
  }

  const me = { event: onEvent, retire };
  if (hub) {
    if (hub.live) hub.live.retire();
    hub.live = me;
  }

  const api = {
    kind: 'native',
    host(wanted) {
      const c = normCode(wanted) || makeCode();
      return start('host', c);
    },
    join(wanted) {
      const c = normCode(wanted);
      if (!c) return Promise.reject(linkError('No table with that code', 'no-table'));
      return start('guest', c);
    },
    leave,
    close() {
      if (dead) return;
      leave();
      retire();
    },
    send(msg) {
      if (!msg || typeof msg.t !== 'string' || sid === null || !present || !drives()) return false;
      return frame(msg, msg.t === 's' || msg.t === 'input');
    },
    watchNearby,
    announce,
  };
  Object.defineProperties(api, {
    state: { get: () => state, enumerable: true },
    code: { get: () => code, enumerable: true },
    rtt: { get: () => (rtt == null ? null : Math.round(rtt)), enumerable: true },
    peerPresent: { get: () => present, enumerable: true },
    reason: { get: () => reason, enumerable: true },
    reasonCode: { get: () => reasonCode, enumerable: true },
  });
  return api;
}
