// Cornhole harness: the real runner (games/cornhole/play.js) without the lobby, for the builder and
// the lead to play and test with a mouse. It builds the options main.js's startRunner builds, with a
// real ticket booth and the real audio.
//
//   cornhole.html?mode=solo                 one player, eight rounds (the high score)
//   cornhole.html?mode=bot&level=hard       against the computer (easy | medium | hard)
//   cornhole.html?mode=pass                 two people, one iPad
//   cornhole.html?mode=duo&delay=60         two "iPads" in one page, joined by a fake link
//        &layout=side|stack &turn=0|1 &w=820&h=1180&gap=100&scale=0.5
//   &wind=1      the breeze on          &bare=1     no harness buttons (screenshots)
//   &go=1       skip the bag chooser (both seats ready), for screenshots
//   &switch=N&at=ms[&who=guest]  choose scene N after `at` ms (a guest asks the host), to see a live change
//   &style=0|1  the view: Classic, Far (the host's in a duo page; the guest takes it)
//   &look=0|1|2 the scene: Backyard, Beach, Cosmic (the host's in a duo page; the guest takes it). Cosmic has its own
//        bag set in the bag chooser. Without &wind the breeze follows the runner's default (on outdoors, off in Cosmic).
//   (the art page, cornhole-art.html, has the fixed pictures: &cosmic=1 &frame=tape&x=0.7&dist=0.45 &frame=wind &scene=styles)
//
// In duo the page holds two iframes, each a whole "iPad" (cornhole.html?role=host|guest&...), and
// passes their messages through after `delay` ms (as JSON, like the real link). `layout=stack`
// puts them top edge to top edge, the far one turned round as on a real table.
// window.__h (each iPad) and window.__duo (the page) are for scripts driving it.

import { createPlay } from '../games/cornhole/play.js';
import { createAudio } from '../audio.js';
import { createBooth } from '../tickets/booth.js';

const qs = new URLSearchParams(location.search);
const role = qs.get('role'); // 'host' | 'guest' inside a duo page
const modeQ = qs.get('mode') || 'solo';
const levelQ = ['easy', 'medium', 'hard'].includes(qs.get('level')) ? qs.get('level') : 'medium';
const windQ = qs.has('wind') ? qs.get('wind') === '1' : undefined; // absent: the runner's own default (on outdoors, off in Cosmic)
// the scene (CONTRACT-scenes.md): &look=0|1|2, or the old &place=yard|beach|arcade
const lookQ = qs.has('look') ? Number(qs.get('look')) : qs.has('place') ? { yard: 0, beach: 1, arcade: 2 }[qs.get('place')] : undefined;
// the view (CONTRACT-scenes 7): &style=0 Classic, &style=1 Far (the host's in a duo page; the guest takes it)
const styleQ = qs.has('style') ? Number(qs.get('style')) : undefined;
if (qs.get('bare') === '1') document.body.classList.add('bare');

if (modeQ === 'duo' && !role) duoPage();
else devicePage();

// ---------------------------------------------------------------------------------------------
// One "iPad": a runner, as main.js starts it.

function devicePage() {
  const canvas = document.getElementById('lane');
  const ctx = canvas.getContext('2d');
  const toastEl = document.getElementById('h-toast');
  let toastTimer = 0;
  const toast = (text, ms = 2600) => {
    clearTimeout(toastTimer);
    toastEl.textContent = text || '';
    if (text) toastTimer = setTimeout(() => (toastEl.textContent = ''), ms);
  };
  const audio = createAudio();
  for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
    document.addEventListener(type, () => audio.unlock(), { capture: true, passive: true });
  }
  const booth = createBooth({ audio });
  const mode = role === 'host' ? 'host' : role === 'guest' ? 'guest' : 'solo';
  const bot = mode === 'solo' && modeQ === 'bot' ? levelQ : null;
  const pass = mode === 'solo' && modeQ === 'pass';
  const kind = mode !== 'solo' ? 'duo' : bot ? 'bot' : pass ? 'pass' : 'one';
  const gap = Number(qs.get('gap')) || 100;

  let cw = 1;
  let ch = 1;
  let dpr = 1;
  function measure() {
    cw = Math.max(1, Math.round(window.innerWidth));
    ch = Math.max(1, Math.round(window.innerHeight));
    dpr = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    canvas.style.width = `${cw}px`;
    canvas.style.height = `${ch}px`;
  }

  let play = null;
  let raf = 0;
  let timer = 0;
  let lastState = null; // guest: a `state` that came before the runner
  let cfgMsg = null;
  const log = [];
  const send = (msg) => {
    if (mode === 'solo') return false;
    window.parent.postMessage({ rr: 'link', from: role, msg: JSON.stringify(msg) }, '*');
    return true;
  };

  function start(cfgFromHost) {
    if (play) play.dispose();
    play = null;
    measure();
    booth.setPlayers(kind);
    booth.show(true);
    play = createPlay({
      tickets: booth,
      canvas,
      ctx,
      cw,
      ch,
      dpr,
      onLeave: () => toast('Change game (the harness stays here)'),
      mode,
      cfg: mode === 'guest' ? { W: cfgFromHost.W, H: cfgFromHost.H, G: cfgFromHost.G } : mode === 'host' ? { W: cw, H: ch, G: gap } : undefined,
      tuning: mode === 'guest' ? cfgFromHost.tuning : undefined,
      send,
      rtt: () => (mode === 'solo' ? null : 2 * (Number(window.parent.__duoDelay) || 0)),
      peerPresent: () => mode !== 'solo',
      onNotice: (text) => toast(text),
      audio,
      bot,
      pass,
      wind: mode === 'guest' ? !!cfgFromHost.wind : windQ,
      look: mode === 'guest' ? cfgFromHost.look : lookQ,
      style: mode === 'guest' ? cfgFromHost.style : styleQ,
    });
    window.__h.play = play;
    if (qs.get('go') === '1' && mode !== 'guest') {
      // skip the bag chooser: every seat that has not said ready does (on two iPads the guest says its own)
      for (const seat of mode === 'host' ? [0] : [0, 1]) play.table.setReady(seat);
    }
    if (qs.has('switch') && (!qs.get('who') || qs.get('who') === role)) {
      setTimeout(() => play && play.setLook(Number(qs.get('switch'))), Number(qs.get('at')) || 2000);
    }
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(frame);
    clearInterval(timer);
    timer = setInterval(() => {
      const now = performance.now();
      if (play && now - play.lastTick > 200) play.backgroundTick(now);
    }, 250);
    if (mode === 'guest' && qs.get('go') === '1') play.table.setReady(1);
    if (mode === 'host') play.sync();
    if (mode === 'guest' && lastState) play.applyState(lastState);
    lastState = null;
  }

  function stop() {
    cancelAnimationFrame(raf);
    clearInterval(timer);
    if (play) play.dispose();
    play = null;
    window.__h.play = null;
  }

  function frame(now) {
    if (!play) return;
    raf = requestAnimationFrame(frame);
    play.frame(now, false);
  }

  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || d.rr !== 'link') return;
    let msg;
    try {
      msg = JSON.parse(d.msg);
    } catch {
      return;
    }
    log.push(msg.t);
    if (log.length > 400) log.splice(0, 200);
    if (mode === 'guest' && msg.t === 'cfg' && (!play || !cfgMsg)) {
      cfgMsg = msg;
      start(msg);
      return;
    }
    if (!play) {
      if (msg.t === 'state') lastState = msg;
      return;
    }
    play.onMessage(msg);
  });

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const w0 = cw;
      const h0 = ch;
      measure();
      if (!play || (cw === w0 && ch === h0)) return;
      play.resize(cw, ch, dpr, mode === 'host' ? { W: cw, H: ch, G: gap } : null);
    }, 150);
  });

  const $ = (id) => document.getElementById(id);
  $('h-restart').addEventListener('click', () => play && play.restart());
  $('h-dispose').addEventListener('click', stop);
  $('h-start').addEventListener('click', () => {
    if (mode === 'guest') {
      if (cfgMsg) start(cfgMsg);
      send({ t: 'sync' });
    } else start();
  });
  if (lookQ >= 0 && lookQ <= 2) $('h-look').value = String(lookQ); // show the scene the page was opened in
  $('h-look').addEventListener('change', () => play && toast(`Scene: ${play.setLook(Number($('h-look').value))}`));
  let calib = false;
  $('h-calib').addEventListener('click', () => {
    calib = !calib;
    if (play) play.setCalib(calib);
  });

  window.__h = { play: null, start, stop, booth, audio, log, mode, toast };
  if (mode === 'guest') {
    // the host's `cfg` starts this one; ask for it (the page passes it on once the host is up)
    window.parent.postMessage({ rr: 'hello', from: role }, '*');
    send({ t: 'sync' });
  } else {
    if (mode === 'host') window.parent.postMessage({ rr: 'hello', from: role }, '*');
    start();
  }
}

// ---------------------------------------------------------------------------------------------
// The page that holds two iPads and the link between them.

function duoPage() {
  document.body.classList.add('duo');
  document.getElementById('lane').remove();
  document.getElementById('h-bar').remove();
  const W = Number(qs.get('w')) || 820;
  const H = Number(qs.get('h')) || 1180;
  const layout = qs.get('layout') === 'stack' ? 'stack' : 'side';
  const turn = qs.has('turn') ? qs.get('turn') === '1' : layout === 'stack';
  window.__duoDelay = Number(qs.get('delay')) || 40;
  const fit = layout === 'stack' ? (window.innerHeight - 16) / (2 * H) : (window.innerWidth - 40) / (2 * W);
  const scale = Number(qs.get('scale')) || Math.min(1, fit);

  const wrap = document.createElement('div');
  wrap.id = 'h-duo';
  if (layout === 'stack') wrap.classList.add('stack');
  document.body.append(wrap);
  const pass = new URLSearchParams(location.search);
  pass.delete('mode');
  const frames = {};
  const ready = { host: false, guest: false };
  const queue = { host: [], guest: [] };
  // stack: the far iPad (the guest) above, turned round; the host below
  const order = layout === 'stack' ? ['guest', 'host'] : ['host', 'guest'];
  for (const r of order) {
    const box = document.createElement('div');
    box.className = 'h-ipad';
    box.style.width = `${W * scale}px`;
    box.style.height = `${H * scale}px`;
    const f = document.createElement('iframe');
    const q = new URLSearchParams(pass);
    q.set('role', r);
    q.set('mode', 'duo');
    f.src = `cornhole.html?${q}`;
    f.width = String(W);
    f.height = String(H);
    f.style.width = `${W}px`;
    f.style.height = `${H}px`;
    const rot = r === 'guest' && turn;
    f.style.transform = rot ? `translate(${W * scale}px, ${H * scale}px) scale(${scale}) rotate(180deg)` : `scale(${scale})`;
    if (rot) f.style.transformOrigin = '0 0';
    box.append(f);
    const cap = document.createElement('div');
    cap.className = 'cap';
    cap.textContent = r === 'host' ? 'host (seat 0)' : `guest (seat 1)${rot ? ', turned' : ''}`;
    box.append(cap);
    wrap.append(box);
    frames[r] = f;
  }
  const bar = document.createElement('div');
  bar.id = 'h-duo-bar';
  bar.innerHTML = 'delay <input id="h-delay" type="number" min="0" max="2000" step="10" style="width:5em"> ms';
  document.body.append(bar);
  const delayIn = document.getElementById('h-delay');
  delayIn.value = String(window.__duoDelay);
  delayIn.addEventListener('change', () => (window.__duoDelay = Math.max(0, Number(delayIn.value) || 0)));

  const stats = { sent: { host: 0, guest: 0 }, dropped: 0 };
  let dropNext = null; // a test can drop the next message of a kind
  function deliver(to, data) {
    const w = frames[to].contentWindow;
    if (!ready[to] || !w) {
      queue[to].push(data);
      return;
    }
    w.postMessage(data, '*');
  }
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || !d.from) return;
    if (d.rr === 'hello') {
      ready[d.from] = true;
      const q = queue[d.from].splice(0);
      for (const m of q) frames[d.from].contentWindow.postMessage(m, '*');
      return;
    }
    if (d.rr !== 'link') return;
    const to = d.from === 'host' ? 'guest' : 'host';
    stats.sent[d.from]++;
    if (dropNext && d.msg.includes(`"t":"${dropNext}"`)) {
      dropNext = null;
      stats.dropped++;
      return;
    }
    setTimeout(() => deliver(to, { rr: 'link', msg: d.msg }), window.__duoDelay);
  });

  /** Page px of a point (x, y) in an iPad's own CSS px (its iframe may be scaled and turned). */
  function toPage(r, x, y) {
    const rect = frames[r].parentNode.getBoundingClientRect();
    const rot = r === 'guest' && turn;
    const px = rot ? W - x : x;
    const py = rot ? H - y : y;
    return { x: rect.left + px * scale, y: rect.top + py * scale };
  }

  window.__duo = {
    frames,
    get host() {
      return frames.host.contentWindow.__h;
    },
    get guest() {
      return frames.guest.contentWindow.__h;
    },
    toPage,
    scale,
    stats,
    setDelay(ms) {
      window.__duoDelay = ms;
      delayIn.value = String(ms);
    },
    drop(t) {
      dropNext = t;
    },
  };
}
