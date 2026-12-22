// Headless test for the app's two-device transport (public/recroom/native-transport.js) against
// the fake native bridge (public/recroom/dev/native-link-fake.js), over an in-memory channel.
// Run: node tools/recroom-native-transport-test.mjs
import { createNativeTransport, nativeLinkAvailable, LINK_VERSION } from '../public/recroom/native-transport.js';
import { createFakeNativeLink, createMemoryChannels } from '../public/recroom/dev/native-link-fake.js';

let failures = 0;
let checks = 0;
function check(name, cond, detail) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && detail !== undefined ? '  -> ' + detail : ''));
  if (!cond) failures++;
}
const J = (v) => JSON.stringify(v);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Waits until `cond` is true, or gives up after `ms`. */
async function until(cond, ms = 2000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) return false;
    await sleep(5);
  }
  return true;
}
/** The error a promise rejects with, or null. */
const rejection = (p) => p.then(() => null, (e) => e);

// Nothing hangs the run for good.
setTimeout(() => {
  console.log('FAIL the test timed out');
  process.exit(1);
}, 60000).unref();

// ---------------------------------------------------------------------------
// Harness: a "device" is a fake window with the fake bridge, and a transport on it.

const FAKE = { joinTimeout: 250, replaceAfter: 150, advertEvery: 40, advertTtl: 200, fullAfter: 500, findEvery: 20, reconnect: [30, 60, 90] };
const TIMING = { ping: 60, stale: 200, tick: 20, hostTimeout: 500, joinTimeout: 1000 };

let channel = createMemoryChannels();
const windows = [];

function makeWindow(fakeOpts) {
  const listeners = {};
  const win = {
    addEventListener: (n, fn) => (listeners[n] ||= []).push(fn),
    removeEventListener: (n, fn) => (listeners[n] = (listeners[n] || []).filter((f) => f !== fn)),
    fire: (n) => (listeners[n] || []).forEach((f) => f()),
  };
  createFakeNativeLink(channel(), win, { ...FAKE, ...fakeOpts });
  windows.push(win);
  return win;
}

/** A transport on `win`, with everything it says recorded. */
function makeTransport(win, extra = {}) {
  globalThis.window = win;
  const log = { peer: [], state: [], msg: [], near: [] };
  const t = createNativeTransport({
    onMessage: (m) => log.msg.push(m),
    onPeer: (ev) => log.peer.push(ev),
    onState: (s) => log.state.push(s),
    onNearby: (l) => log.near.push(l),
    _timing: TIMING,
    ...extra,
  });
  delete globalThis.window;
  return { t, log, win, fake: win.__fakeLink };
}
const device = (fakeOpts, extra) => makeTransport(makeWindow(fakeOpts), extra);
const lastNear = (d) => d.log.near.at(-1) || [];
const ops = (d, op) => d.fake.ops.filter((o) => o.op === op);

async function pair(fakeOpts) {
  const h = device(fakeOpts);
  const g = device(fakeOpts);
  const code = await h.t.host();
  await g.t.join(code);
  await until(() => h.t.peerPresent && g.t.peerPresent);
  return { h, g, code };
}

function cleanup() {
  for (const w of windows) w.__fakeLink.destroy();
  windows.length = 0;
  channel = createMemoryChannels();
}

// ---------------------------------------------------------------------------

async function main() {
  check('import with no window does not throw, and the link is not available', typeof window === 'undefined' && nativeLinkAvailable() === false);
  check('LINK_VERSION is 1', LINK_VERSION === 1);
  globalThis.window = {};
  check('a plain browser window has no native link', nativeLinkAvailable() === false);
  globalThis.window = makeWindow();
  check('with the bridge installed the link is available', nativeLinkAvailable() === true);
  delete globalThis.window;
  cleanup();

  // --- host, nearby, join, messages -----------------------------------------
  {
    const h = device();
    const g = device();
    check('the object has the shape of createTransport()', h.t.kind === 'native' && ['host', 'join', 'leave', 'close', 'send', 'watchNearby', 'announce'].every((k) => typeof h.t[k] === 'function') && h.t.state === 'closed' && h.t.code === null && h.t.rtt === null && h.t.peerPresent === false && h.t.reason === '');

    const code = await h.t.host();
    check('host resolves with a 4-letter code', /^[ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/.test(code) && h.t.code === code, code);
    check('the host is open', h.t.state === 'open' && J(h.log.state) === J(['connecting', 'open']), J(h.log.state));
    check('send returns false before a peer', h.t.send({ t: 'x' }) === false);

    h.t.announce({ code, mode: 'recroom', players: 'duo', looking: true });
    h.t.watchNearby(true);
    g.t.watchNearby(true);
    await until(() => lastNear(g).length);
    const e = lastNear(g)[0] || {};
    check('nearby lists the announced table', lastNear(g).length === 1 && e.code === code && typeof e.since === 'number' && e.since > 0 && e.mode === 'recroom' && e.players === 'duo' && e.looking === true, J(lastNear(g)));
    await sleep(100);
    check('own table is never listed', h.log.near.every((l) => l.every((x) => x.code !== code)), J(h.log.near));
    h.t.announce(null);
    await until(() => !(lastNear(g)[0] || {}).looking);
    check('clearing the announce takes `looking` off the entry', lastNear(g).length === 1 && lastNear(g)[0].looking === undefined, J(lastNear(g)));
    h.t.leave();
    await until(() => !lastNear(g).length);
    check('the list empties when the table goes', lastNear(g).length === 0);

    const c2 = await h.t.host(' abcd ');
    check('host(code) normalises the code', c2 === 'ABCD', c2);
    h.t.announce({ code: c2, mode: 'recroom', players: 'duo', looking: true });
    await until(() => lastNear(g).length);
    g.t.watchNearby(false);
    await until(() => !lastNear(g).length);
    check('watching stopped: onNearby([])', Array.isArray(g.log.near.at(-1)) && lastNear(g).length === 0);

    h.log.state.length = 0;
    await g.t.join('abcd');
    check('at once after join resolves the guest has its peer', g.t.peerPresent === true && g.t.code === 'ABCD' && g.t.state === 'open');
    await until(() => h.t.peerPresent);
    await sleep(30);
    check("onPeer('joined') once on both sides", J(h.log.peer) === J(['joined']) && J(g.log.peer) === J(['joined']), J([h.log.peer, g.log.peer]));

    const tricky = { t: 'say', text: 'He said "hi"\n\tand left \\ 🎯🛼 \u2028 </script>', n: 1.5, list: [true, null] };
    check('send returns true with a peer', h.t.send(tricky) === true);
    for (let i = 0; i < 20; i++) g.t.send({ t: 'n', i });
    h.t.send({ t: '_secret' });
    h.t.send({ t: 's', x: 1 });
    g.t.send({ t: 'input', x: 2 });
    await until(() => g.log.msg.length >= 2 && h.log.msg.length >= 21);
    await sleep(30);
    check('messages arrive host to guest, exactly and in order', J(g.log.msg) === J([tricky, { t: 's', x: 1 }]), J(g.log.msg));
    check('messages arrive guest to host, in order', J(h.log.msg.map((m) => m.i ?? m.x)) === J([...Array(20).keys(), 2]), J(h.log.msg));
    const sends = [...ops(h, 'send'), ...ops(g, 'send')].map((o) => [JSON.parse(o.d).t, o.drop]);
    check("only 's' and 'input' are sent with drop", sends.every(([t, d]) => d === (t === 's' || t === 'input')), J(sends.filter(([t]) => t[0] !== '_')));
    check('send without a string t returns false', h.t.send({}) === false && h.t.send(null) === false && h.t.send({ t: 3 }) === false);
    const loop = { t: 'loop' };
    loop.self = loop;
    check('send of an unserialisable message returns false', h.t.send(loop) === false);

    await until(() => h.t.rtt !== null && g.t.rtt !== null);
    check('rtt is a number after a heartbeat round', typeof h.t.rtt === 'number' && typeof g.t.rtt === 'number' && h.t.rtt >= 0, J([h.t.rtt, g.t.rtt]));

    g.log.peer.length = 0;
    h.log.peer.length = 0;
    const guestStates = g.log.state.length;
    g.t.leave();
    await until(() => h.log.peer.length);
    await sleep(30);
    check("leave() on the guest: the host hears 'left', the guest's onPeer nothing", J(h.log.peer) === J(['left']) && g.log.peer.length === 0, J([h.log.peer, g.log.peer]));
    check('leave() closes the guest', g.t.state === 'closed' && g.t.code === null && g.t.peerPresent === false && g.t.rtt === null && J(g.log.state.slice(guestStates)) === J(['closed']));
    check('send returns false after the peer left', h.t.send({ t: 'x' }) === false && g.t.send({ t: 'x' }) === false);
    g.t.leave();
    check('leave() twice says nothing twice', g.log.state.length === guestStates + 1);

    // The same guest comes back after leaving: a new session starts at 'joined'.
    await sleep(30);
    await g.t.join('ABCD');
    await until(() => h.t.peerPresent);
    check("a guest joining again: 'joined' for it, 'rejoined' for the host", J(g.log.peer) === J(['joined']) && J(h.log.peer) === J(['left', 'rejoined']), J([g.log.peer, h.log.peer]));
    cleanup();
  }

  // --- errors ----------------------------------------------------------------
  {
    const g = device();
    let e = await rejection(g.t.join(''));
    check('an empty code rejects at once with no-table', e && e.code === 'no-table' && ops(g, 'join').length === 0);
    const t0 = Date.now();
    e = await rejection(g.t.join('ZZZZ'));
    check("a wrong code rejects with 'no-table' after the join window", e instanceof Error && e.code === 'no-table' && Date.now() - t0 >= 200, e && `${e.code} ${e.message}`);
    check('the failed join leaves it closed with a reason', g.t.state === 'closed' && g.t.reasonCode === 'no-table' && g.t.reason === e.message && g.t.code === null && g.log.peer.length === 0);
    cleanup();
  }
  {
    const h = device();
    const g = device({ version: 2 });
    const code = await h.t.host();
    const e = await rejection(g.t.join(code));
    check("a version mismatch rejects with 'version'", e && e.code === 'version', e && `${e.code} ${e.message}`);
    cleanup();
  }
  {
    const { h, g, code } = await pair();
    const third = device();
    await sleep(300); // longer than replaceAfter: the live guest's heartbeat must keep its seat
    const e = await rejection(third.t.join(code));
    check("a third device rejects with 'full'", e && e.code === 'full', e && `${e.code} ${e.message}`);
    check('and the first two are left alone', h.t.peerPresent && g.t.peerPresent && J(h.log.peer) === J(['joined']) && J(g.log.peer) === J(['joined']));

    g.fake.mute(true); // a guest gone silent gives up its seat
    await sleep(250);
    await third.t.join(code);
    check('a guest silent for too long is replaced', third.t.peerPresent === true);
    cleanup();
  }
  {
    const d = device();
    d.fake.deny();
    let e = await rejection(d.t.host());
    check("deny(): host rejects with 'denied'", e && e.code === 'denied' && d.t.state === 'closed' && d.t.reason === e.message, e && e.code);
    d.fake.deny();
    e = await rejection(d.t.join('ABCD'));
    check("deny(): join rejects with 'denied'", e && e.code === 'denied', e && e.code);
    d.fake.deny();
    d.t.watchNearby(true);
    await until(() => d.t.reason);
    check('deny(): watch leaves a reason and an empty list', d.t.reasonCode === 'denied' && d.t.reason !== '' && J(d.log.near.at(-1)) === '[]', d.t.reason);
    cleanup();
  }

  {
    const h = device({ denyWatchAfter: 40 });
    await h.t.host();
    h.fake.denyWatch();
    h.t.watchNearby(true);
    check('denyWatch(): the table is still open at first', h.t.state === 'open');
    await until(() => h.t.state === 'closed');
    check('denyWatch(): a refusal after hosted ends the session', h.t.state === 'closed' && h.t.code === null && h.t.reason === 'Rec Room needs Local Network access. Turn it on in Settings.' && h.t.reasonCode === 'denied', J([h.t.state, h.t.reasonCode, h.t.reason]));
    cleanup();
  }

  // --- refusals while reconnecting --------------------------------------------
  {
    const { h, g, code } = await pair();
    const t0 = Date.now();
    g.fake.drop();
    await until(() => h.log.peer.includes('left'));
    await sleep(70);
    check('a dropped link still holds its seat for a while', !h.t.peerPresent && !g.t.peerPresent);
    await until(() => g.log.peer.includes('rejoined'));
    check("then the guest is 'rejoined'", g.log.peer.at(-1) === 'rejoined' && g.t.state === 'open' && Date.now() - t0 >= 100, J([g.log.peer, Date.now() - t0]));
    cleanup();
  }
  {
    const { h, g, code } = await pair();
    const third = device();
    g.fake.mute(true);
    await sleep(250);
    const t0 = Date.now();
    await third.t.join(code); // takes the silent guest's seat
    g.fake.mute(false);
    await until(() => g.t.state === 'reconnecting');
    await sleep(200);
    check("'full' while reconnecting is not the end at once", g.t.state === 'reconnecting', g.t.state);
    await until(() => g.t.state === 'closed');
    check("'full' for long enough ends the session", g.t.state === 'closed' && g.t.reasonCode === 'full' && Date.now() - t0 >= 500, J([g.t.state, g.t.reasonCode]));
    check('the new pair is left alone', h.t.peerPresent && third.t.peerPresent);
    cleanup();
  }
  {
    const { h, g, code } = await pair();
    h.t.leave();
    await until(() => g.t.state === 'reconnecting');
    const newer = device({ version: 2 });
    await newer.t.host(code);
    await until(() => g.t.state === 'closed', 400);
    check("'version' while reconnecting ends the session at once", g.t.state === 'closed' && g.t.reasonCode === 'version', J([g.t.state, g.t.reasonCode]));
    cleanup();
  }

  // --- the announce outlives leave ----------------------------------------------
  {
    const h = device();
    const g = device();
    const code = await h.t.host();
    h.t.announce({ code, looking: true });
    h.t.leave();
    await h.t.host(code);
    g.t.watchNearby(true);
    await until(() => lastNear(g).length);
    check('leave() does not clear the announced fields', (lastNear(g)[0] || {}).looking === true, J(lastNear(g)));
    cleanup();
  }

  // --- drops and silence ------------------------------------------------------
  for (const side of ['guest', 'host']) {
    const { h, g } = await pair();
    (side === 'guest' ? g : h).fake.drop();
    await until(() => h.log.peer.length >= 3 && g.log.peer.length >= 3);
    const want = J(['joined', 'left', 'rejoined']);
    check(`drop() on the ${side}: 'left' then 'rejoined' on both sides by itself`, J(h.log.peer) === want && J(g.log.peer) === want, J([h.log.peer, g.log.peer]));
    h.t.send({ t: 'after' });
    await until(() => g.log.msg.length);
    check('messages flow again after the drop', g.log.msg.some((m) => m.t === 'after'));
    cleanup();
  }
  {
    const { h, g } = await pair();
    g.fake.mute(true);
    await until(() => h.log.peer.includes('left') && g.log.peer.includes('left'), 1500);
    check("silence alone gives 'left' on both sides", J(h.log.peer) === J(['joined', 'left']) && J(g.log.peer) === J(['joined', 'left']) && h.t.peerPresent === false && h.t.rtt === null, J([h.log.peer, g.log.peer]));
    g.fake.mute(false);
    await until(() => h.t.peerPresent && g.t.peerPresent);
    check("traffic brings both back as 'rejoined'", h.log.peer.at(-1) === 'rejoined' && g.log.peer.at(-1) === 'rejoined', J([h.log.peer, g.log.peer]));
    cleanup();
  }
  {
    const { h, g, code } = await pair();
    h.t.leave();
    await until(() => g.t.state === 'reconnecting');
    check("the host leaving: the guest hears 'left' and is reconnecting", g.log.peer.at(-1) === 'left' && g.t.state === 'reconnecting');
    await h.t.host(code);
    await until(() => g.t.peerPresent && g.t.state === 'open');
    check('the same table opened again takes the guest back', g.log.peer.at(-1) === 'rejoined' && g.t.state === 'open', J(g.log.peer));
    cleanup();
  }
  {
    const { h, g } = await pair();
    g.win.fire('pagehide');
    await until(() => h.log.peer.includes('left'));
    check('a closing tab looks like the link dropping', h.log.peer.at(-1) === 'left');
    cleanup();
  }

  // --- cancel, close, take-over ------------------------------------------------
  {
    const g = device();
    const p = rejection(g.t.join('ZZZZ'));
    g.t.leave();
    const e = await p;
    check('a pending join cancelled by leave() rejects with Cancelled', e && e.code === 'cancelled' && g.t.state === 'closed');
    const p1 = rejection(g.t.join('ZZZZ'));
    const code = await g.t.host();
    check('a new host() cancels a pending join()', (await p1)?.code === 'cancelled' && /^[A-Z]{4}$/.test(code));
    const p2 = rejection(g.t.host());
    const p3 = rejection(g.t.join('ZZZZ'));
    check('a new join() cancels a pending host()', (await p2)?.code === 'cancelled');
    await sleep(350);
    check('and the join() runs to its own end', (await p3)?.code === 'no-table');
    g.t.close();
    check('after close(), host() rejects', (await rejection(g.t.host()))?.message === 'Transport closed');
    check('after close(), join() rejects', (await rejection(g.t.join('ABCD')))?.message === 'Transport closed');
    const n = g.fake.ops.length;
    g.t.close();
    g.t.leave();
    g.t.watchNearby(true);
    g.t.announce({ code: 'ABCD' });
    check('a closed transport posts nothing', g.fake.ops.length === n && g.t.send({ t: 'x' }) === false);
    cleanup();
  }
  {
    const h = device();
    const g = device();
    const code = await h.t.host();
    h.t.watchNearby(true);
    const second = makeTransport(h.win);
    const n = J([h.log.peer, h.log.state, h.log.near, h.log.msg]);
    check('a second transport takes the bridge and ends the first session', h.t.state === 'closed' && h.t.code === null && ops(h, 'leave').length >= 2);
    check('the first one can no longer host', (await rejection(h.t.host()))?.message === 'Transport closed');
    await second.t.host(code);
    await g.t.join(code);
    await until(() => second.t.peerPresent);
    h.t.leave();
    h.t.close();
    g.t.send({ t: 'who' });
    await until(() => second.log.msg.length);
    check('the first gets no more events', J([h.log.peer, h.log.state, h.log.near, h.log.msg]) === n);
    check("closing the first does not touch the second's session", second.t.peerPresent && second.log.msg.length === 1 && second.t.state === 'open');
    cleanup();
  }

  // --- callbacks that throw, a bridge that fails --------------------------------
  {
    const bad = () => {
      throw new Error('boom');
    };
    const h = device({}, { onMessage: bad, onPeer: bad, onState: bad, onNearby: bad });
    const g = device();
    g.t.watchNearby(true);
    const code = await h.t.host();
    h.t.watchNearby(true);
    await g.t.join(code);
    await until(() => h.t.peerPresent);
    g.t.send({ t: 'a' });
    h.t.send({ t: 'b' });
    await until(() => g.log.msg.length);
    await until(() => h.t.rtt !== null);
    g.t.leave();
    await until(() => !h.t.peerPresent);
    h.t.leave();
    check('callbacks that throw break nothing', g.log.msg.length === 1 && h.t.state === 'closed');
    cleanup();
  }
  {
    const h = device();
    const g = device();
    const code = await h.t.host();
    await g.t.join(code);
    h.win.webkit.messageHandlers.recroomLink.postMessage = () => {
      throw new Error('bridge gone');
    };
    await until(() => h.t.peerPresent);
    check('a bridge that throws makes send() return false', h.t.send({ t: 'x' }) === false);
    check('and host() reject', (await rejection(h.t.host()))?.code === 'failed');
    cleanup();
  }
  {
    const win = { webkit: { messageHandlers: { recroomLink: { postMessage() {} } } }, RecRoomNative: {} };
    const d = makeTransport(Object.assign(win, { __fakeLink: {} }), { _timing: { ...TIMING, hostTimeout: 50 } });
    const e = await rejection(d.t.host());
    check('a silent bridge: host() gives up with a readable message', e && e.code === 'failed' && e.message !== '' && d.t.reason === e.message && d.t.state === 'closed');
    // Events of a dead sid are ignored.
    const p = rejection(d.t.join('ABCD'));
    const sid = win.__recroomLinkHub.sid;
    win.__recroomLink({ ev: 'joined', sid: sid - 1, code: 'ABCD' });
    win.__recroomLink({ ev: 'peer', sid: sid - 1, up: true });
    win.__recroomLink({ ev: 'error', sid: sid - 1, during: 'host', code: 'failed', m: 'old' });
    win.__recroomLink(null);
    check('events of another sid are ignored', d.t.peerPresent === false && d.t.state === 'connecting');
    d.t.leave();
    await p;
  }
}

await main();
cleanup();
console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
