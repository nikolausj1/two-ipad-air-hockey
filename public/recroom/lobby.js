// Rec Room lobby: three entries (Host a table, Join a table, One iPad), the
// pairing flow, and the transport that the game then uses.
//
//   const lobby = createLobby({ appId, settingsKey, handlers, onStart });
//   lobby.show(message?)  lobby.settings  lobby.saveSettings()
//
// Copied and simplified from public/main.js (Air Hockey): P2P only, no server
// probing, no connection-type choice, no resume across reloads.

import { createTransport } from '../transport.js';

const DEFAULT_GAP_MM = 16;
const TARGETS = [11, 15, 21];
const DEFAULT_TARGET = 15;
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** Clamp loaded settings: `{ gap, target }`: gap in mm, 0 to 60; target 11, 15 or 21. */
function sanitize(s) {
  const src = s && typeof s === 'object' ? s : {};
  let gap = Math.round(Number(src.gap));
  if (!Number.isFinite(gap)) gap = DEFAULT_GAP_MM;
  let target = Math.round(Number(src.target));
  if (!TARGETS.includes(target)) target = DEFAULT_TARGET;
  return { gap: Math.max(0, Math.min(60, gap)), target };
}

/**
 * Build the lobby and wire it to the elements in index.html.
 * @param {{appId: string, settingsKey: string,
 *          handlers: {onMessage?: Function, onPeer?: Function, onState?: Function},
 *          onStart: (session: {mode: 'host'|'guest'|'solo', transport: object|null, code: string|null, gapMm: number, target: number}) => void}} opts
 * @returns {{show: (message?: string) => void, settings: {gap: number, target: number}, saveSettings: () => void}}
 */
export function createLobby({ appId, settingsKey, handlers, onStart }) {
  const $ = (id) => document.getElementById(id);
  const h = handlers || {};

  // --- settings ---------------------------------------------------------------
  let loaded = null;
  try {
    loaded = JSON.parse(localStorage.getItem(settingsKey));
  } catch {
    loaded = null;
  }
  const settings = sanitize(loaded);
  function saveSettings() {
    const clean = sanitize(settings);
    settings.gap = clean.gap;
    settings.target = clean.target;
    try {
      localStorage.setItem(settingsKey, JSON.stringify(settings));
    } catch {
      /* private mode */
    }
  }

  // --- state ------------------------------------------------------------------
  let tr = null; // current transport, or null
  let gen = 0; // bumped on every teardown; callbacks from older transports are ignored
  let screen = 'menu';
  let active = null; // { role: 'host'|'guest', code, ready, peer } while pairing
  let attempt = 0; // bumped to cancel a host()/join() still in flight
  let watching = false;
  let nearby = [];
  let announceKey = '';

  const callSafe = (fn, arg) => {
    if (typeof fn !== 'function') return;
    try {
      fn(arg);
    } catch (err) {
      console.error(err);
    }
  };

  // --- transport --------------------------------------------------------------
  function ensureTransport() {
    if (tr) return tr;
    const my = ++gen;
    const live = () => my === gen;
    tr = createTransport({
      kind: 'p2p',
      appId,
      // Everything goes to the lead's handlers, before and after onStart.
      onMessage: (m) => live() && callSafe(h.onMessage, m),
      onPeer: (ev) => {
        if (!live()) return;
        callSafe(h.onPeer, ev);
        lobbyPeer(ev);
      },
      onState: (st) => {
        if (!live()) return;
        callSafe(h.onState, st);
        lobbyState(st);
      },
      onNearby: (list) => live() && setNearby(list),
    });
    return tr;
  }

  /** Tear the transport down quietly. Safe to call with none or one already left. */
  function closeTransport() {
    gen++;
    const t = tr;
    tr = null;
    watching = false;
    announceKey = '';
    if (t) {
      try {
        t.announce(null);
      } catch {
        /* ignore */
      }
      try {
        t.watchNearby(false);
      } catch {
        /* ignore */
      }
      try {
        t.leave();
      } catch {
        /* ignore */
      }
      try {
        t.close();
      } catch {
        /* ignore */
      }
    }
    setNearby([]);
  }

  // --- screens ----------------------------------------------------------------
  function showScreen(name) {
    screen = name;
    for (const s of ['menu', 'join', 'wait']) $('screen-' + s).classList.toggle('hidden', s !== name);
    syncNearby();
  }
  function setMessage(text) {
    const el = $('lobby-message');
    el.textContent = text || '';
    el.classList.toggle('hidden', !text);
  }
  function clearJoinError() {
    const el = $('join-error');
    el.classList.add('hidden');
    el.textContent = '';
    $('code-input').classList.remove('invalid');
  }
  function showJoinError(text, code) {
    const el = $('join-error');
    el.textContent = text;
    el.classList.remove('hidden');
    const input = $('code-input');
    if (typeof code === 'string') input.value = code;
    input.classList.add('invalid');
  }

  // --- nearby tables ------------------------------------------------------------
  function syncNearby() {
    const want = screen === 'join' && !active && !$('lobby').classList.contains('hidden');
    if (!want) {
      if (watching) {
        watching = false;
        if (tr) {
          try {
            tr.watchNearby(false);
          } catch {
            /* ignore */
          }
        }
        setNearby([]);
      }
      return;
    }
    if (watching) return;
    watching = true;
    try {
      ensureTransport().watchNearby(true);
    } catch {
      /* no nearby support: the list stays empty */
    }
  }

  function setNearby(list) {
    const seen = new Set();
    nearby = [];
    for (const e of Array.isArray(list) ? list : []) {
      const code = e && typeof e.code === 'string' ? e.code.trim().toUpperCase() : '';
      if (!/^[A-Z]{4}$/.test(code) || seen.has(code)) continue;
      seen.add(code);
      nearby.push({ code, since: Number(e.since) || 0 });
    }
    nearby.sort((a, b) => b.since - a.since);
    const ul = $('nearby-list');
    ul.textContent = '';
    for (const e of nearby) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn';
      btn.setAttribute('aria-label', 'Join table ' + e.code);
      const code = document.createElement('span');
      code.className = 'nearby-code';
      code.textContent = e.code;
      const go = document.createElement('span');
      go.textContent = 'Join';
      btn.append(code, go);
      btn.addEventListener('click', () => {
        clearJoinError();
        startJoining(e.code);
      });
      li.append(btn);
      ul.append(li);
    }
    $('nearby-empty').classList.toggle('hidden', nearby.length > 0);
  }

  // --- join link and QR ---------------------------------------------------------
  // The link is this very page (query and hash dropped), so it also works from a
  // sub-path such as https://user.github.io/two-ipad-air-hockey/recroom/.
  function joinBase() {
    const u = new URL(location.href);
    u.search = '';
    u.hash = '';
    return u.href;
  }
  function renderQr(code) {
    const base = joinBase();
    const url = code ? `${base}?join=${code}` : '';
    $('wait-url').textContent = url;
    $('wait-local').classList.toggle('hidden', !(code && LOCAL_HOSTS.includes(location.hostname)));
    const box = $('wait-qr');
    box.innerHTML = '';
    if (code && typeof qrcode === 'function') {
      try {
        const qr = qrcode(0, 'M');
        qr.addData(url);
        qr.make();
        box.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
      } catch {
        box.innerHTML = '';
      }
    }
  }

  function renderWait() {
    if (!active) return;
    const host = active.role === 'host';
    const state = tr ? tr.state : 'connecting';
    $('wait-code').textContent = host ? active.code || '' : '';
    $('wait-share').classList.toggle('hidden', !(host && active.code));
    if (host) {
      $('wait-title').textContent = 'Waiting for the other iPad';
      if (!active.code) $('wait-text').textContent = 'Opening a table… Direct play needs an internet connection.';
      else if (state === 'reconnecting') $('wait-text').textContent = 'Reconnecting…';
      else $('wait-text').textContent = 'Lay the iPads flat, top edge against top edge, in portrait.';
    } else {
      $('wait-title').textContent = active.code ? 'Joining table ' + active.code : 'Looking for a table…';
      $('wait-text').textContent = state === 'reconnecting' ? 'Reconnecting…' : 'Connecting…';
    }
  }

  // --- pairing ------------------------------------------------------------------
  function hideLobby() {
    $('lobby').classList.add('hidden');
  }

  function finish(session) {
    hideLobby();
    syncNearby();
    callSafe(onStart, session);
  }

  function startSolo() {
    cancelPairing();
    finish({ mode: 'solo', transport: null, code: null, gapMm: settings.gap, target: settings.target });
  }

  /** Host: start once both the table is open and a guest has joined. */
  function maybeStartHost() {
    if (!active || active.role !== 'host' || active.started) return;
    if (!active.code || !active.peer) return;
    active.started = true;
    const t = tr;
    try {
      t.announce(null);
    } catch {
      /* ignore */
    }
    announceKey = '';
    const code = active.code;
    active = null;
    finish({ mode: 'host', transport: t, code, gapMm: settings.gap, target: settings.target });
  }

  function syncAnnounce() {
    if (!tr) return;
    const want = !!(active && active.role === 'host' && active.code && !active.peer);
    const key = want ? active.code : '';
    if (key === announceKey) return;
    announceKey = key;
    try {
      tr.announce(want ? { code: active.code, mode: 'shuffleboard', players: 'duo' } : null);
    } catch {
      /* ignore */
    }
  }

  function lobbyPeer(ev) {
    if (!active) return;
    if (ev === 'joined' || ev === 'rejoined') active.peer = true;
    else if (ev === 'left') active.peer = false;
    if (active.role === 'host') {
      maybeStartHost();
      syncAnnounce();
    }
  }

  function lobbyState(st) {
    if (!active) return;
    // While host() / join() is pending, a 'closed' just precedes its rejection,
    // which carries the message; the catch below handles it.
    if (st === 'closed' && !active.connecting) {
      pairingFailed(new Error((tr && tr.reason) || 'The table was closed.'));
      return;
    }
    renderWait();
  }

  function cancelPairing() {
    attempt++;
    active = null;
    closeTransport();
  }

  async function startHosting() {
    cancelPairing();
    setMessage('');
    const my = ++attempt;
    active = { role: 'host', code: '', peer: false, connecting: true, started: false };
    showScreen('wait');
    renderQr('');
    renderWait();
    const t = ensureTransport();
    try {
      const res = await t.host();
      if (my !== attempt || t !== tr || !active) return;
      active.connecting = false;
      active.code = typeof res === 'string' && /^[A-Za-z]{4}$/.test(res) ? res.toUpperCase() : t.code;
      if (t.peerPresent) active.peer = true;
      renderQr(active.code);
      renderWait();
      syncAnnounce();
      maybeStartHost();
    } catch (err) {
      if (my !== attempt || t !== tr) return;
      pairingFailed(err);
    }
  }

  async function startJoining(rawCode) {
    const code = String(rawCode || '').trim().toUpperCase();
    cancelPairing();
    setMessage('');
    const my = ++attempt;
    active = { role: 'guest', code, peer: false, connecting: true, started: false };
    showScreen('wait');
    renderQr('');
    renderWait();
    const t = ensureTransport();
    try {
      await t.join(code);
      if (my !== attempt || t !== tr || !active) return;
      active = null;
      finish({ mode: 'guest', transport: t, code, gapMm: settings.gap, target: settings.target });
    } catch (err) {
      if (my !== attempt || t !== tr) return;
      pairingFailed(err);
    }
  }

  function pairingFailed(err) {
    const m = String((err && err.message) || err || '');
    const role = active ? active.role : 'host';
    const tried = active ? active.code : '';
    cancelPairing();
    if (role === 'guest') {
      let text;
      if (/no table|not found|no longer/i.test(m)) text = tried ? `No table with code ${tried}. Check the code on the host iPad.` : 'No table found.';
      else if (/full/i.test(m)) text = 'That table already has two iPads.';
      else text = 'Could not connect. Check your internet connection and try again.';
      showScreen('join');
      showJoinError(text, tried);
      return;
    }
    showScreen('menu');
    setMessage('Could not open a table. Check your internet connection and try again.');
  }

  // --- public show --------------------------------------------------------------
  function show(message) {
    // The lead has already called transport.leave(); make sure nothing stays open.
    cancelPairing();
    clearJoinError();
    $('code-input').value = '';
    $('lobby').classList.remove('hidden');
    setMessage(message || '');
    showScreen('menu');
  }

  // --- wiring -------------------------------------------------------------------
  function renderTarget() {
    for (const b of document.querySelectorAll('#target-choice .seg-btn')) {
      const on = Number(b.dataset.target) === settings.target;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }
  for (const b of document.querySelectorAll('#target-choice .seg-btn')) {
    b.addEventListener('click', () => {
      settings.target = Number(b.dataset.target);
      saveSettings();
      renderTarget();
    });
  }
  renderTarget();

  $('btn-host').addEventListener('click', startHosting);
  $('btn-solo').addEventListener('click', startSolo);
  $('btn-join').addEventListener('click', () => {
    setMessage('');
    clearJoinError();
    showScreen('join');
  });
  $('btn-join-back').addEventListener('click', () => {
    cancelPairing();
    clearJoinError();
    showScreen('menu');
  });
  $('btn-wait-cancel').addEventListener('click', () => {
    const wasGuest = active && active.role === 'guest';
    cancelPairing();
    showScreen(wasGuest ? 'join' : 'menu');
  });

  function submitCode() {
    const code = $('code-input').value.trim().toUpperCase();
    clearJoinError();
    if (!/^[A-Z]{4}$/.test(code)) return showJoinError('Type the 4-letter code shown on the host iPad.');
    $('code-input').blur();
    startJoining(code);
  }
  $('btn-join-code').addEventListener('click', submitCode);
  $('code-input').addEventListener('input', (e) => {
    e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    clearJoinError();
    if (e.target.value.length === 4) submitCode();
  });
  $('code-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitCode();
  });

  // ?join=CODE in the URL: join straight away, and drop it so a reload does not repeat it.
  let urlCode = '';
  try {
    urlCode = (new URLSearchParams(location.search).get('join') || '').trim().toUpperCase();
  } catch {
    urlCode = '';
  }
  if (/^[A-Z]{4}$/.test(urlCode)) {
    try {
      const u = new URL(location.href);
      u.searchParams.delete('join');
      history.replaceState(null, '', u.pathname + u.search + u.hash);
    } catch {
      /* ignore */
    }
    startJoining(urlCode);
  } else {
    showScreen('menu');
  }

  return { show, settings, saveSettings };
}
