// Air Hockey, full screen without the lobby: starts the real runner (games/airhockey/play.js) with
// the options main.js's startRunner builds: the shell's canvas, the real audio object and the real
// tickets booth. A stand-in Menu button (the shell's #btn-menu) toggles "a menu is open" so the
// pause can be tried. For checking the runner by itself.
// URL options:
//   ?play=bot|pass       one device: against the computer (default) or two people on one screen
//   &bot=easy|medium|hard|impossible   the computer's level (default medium)
//   &target=5|7|11 &comeback=0|1 &mode=classic|...   the match options (`o.ah`; on two iPads the host's
//                        game mode is &gmode=); &twist=<id> with mode random
//   &look=0|1|2          the scene: Arcade, Retro, Cosmic (one device or the host; a guest takes the host's)
//   &mallet=0..4         one mallet style on every table (0: the scenes' own sprites); default: each table's own
//   &diag=1              the standalone's diagnostics panel   &status=1  a status line
//   Two iPads (see dev/airhockey-duo.html, which puts two of these head to toe):
//   ?mode=host|guest     the other iPad is another page of this browser (a BroadcastChannel)
//       &chan=<name>     the channel (default airhockey-duo)   &lat=<ms>  a delay added each way (default 0)
//       &gap=<px>        the host's seam gap in world px (default 83, which is 16 mm)
//   The guest is built the way main.js builds one: it asks (`sync`), the host answers with `cfg`,
//   and the guest's runner is made from the `cfg` (W, H, G and `ah`).
//   A frame of the duo page is told to cut or restore the link by postMessage ({ t: 'dev-link', up }).
// Console: __ah.play (the runner), __ah.setLook(i), __ah.setMallet(n), __ah.restartRunner(), __ah.block(on), __ah.link (two iPads),
//   __ah.drag(side, path, ms) moves a mallet with real pointer events (see below).

import { createPlay } from '../games/airhockey/play.js';
import { setMalletStyle, MALLET_STYLES } from '../games/airhockey/scenes/index.js';
import { createAudio } from '../audio.js';
import { createBooth } from '../tickets/booth.js';

const qs = new URLSearchParams(location.search);
const MODE = qs.get('mode') === 'host' || qs.get('mode') === 'guest' ? qs.get('mode') : 'solo';
const DUO = MODE !== 'solo';
const PLAY = qs.get('play') === 'pass' ? 'pass' : 'bot';
const canvas = document.getElementById('lane');
const ctx = canvas.getContext('2d');
const toastEl = document.getElementById('toast');
const menuBtn = document.getElementById('btn-menu');
const audio = createAudio();
const booth = createBooth({ audio });
if (qs.get('status') === '1') document.body.classList.add('dev-status');

for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
  document.addEventListener(
    type,
    () => {
      audio.unlock();
      if (type !== 'pointerdown' && play && play.prime) play.prime();
    },
    { capture: true, passive: true },
  );
}

// The game mode: ?mode=<mode> on one device; on two iPads ?mode= names the device's part, so the
// host takes ?gmode=<mode> (the guest takes the host's from its `cfg`).
const AH = { target: Number(qs.get('target')) || 7, comeback: qs.get('comeback') !== '0', mode: qs.get('gmode') || 'classic' };
if (!DUO && qs.has('mode')) AH.mode = qs.get('mode');
if (qs.has('twist')) AH.twist = qs.get('twist');

if (qs.has('mallet')) setMalletStyle(Number(qs.get('mallet')));

let cw = 0, ch = 0, dpr = 1;
function measure() {
  cw = Math.max(1, Math.round(window.innerWidth));
  ch = Math.max(1, Math.round(window.innerHeight));
  dpr = Math.min(3, window.devicePixelRatio || 1);
  canvas.width = Math.round(cw * dpr);
  canvas.height = Math.round(ch * dpr);
  canvas.style.width = `${cw}px`;
  canvas.style.height = `${ch}px`;
}

let toastTimer = 0;
function toast(text, ms = 2600) {
  clearTimeout(toastTimer);
  toastEl.textContent = text || '';
  if (text && ms > 0) toastTimer = setTimeout(() => toast(''), ms);
}

let play = null;
let raf = 0;
let timer = 0;
let guestCfg = null;
let blocked = false;
let left = 0; // onLeave calls (the tests read it)

function startRunner() {
  if (play) play.dispose();
  play = null;
  measure();
  booth.setPlayers(DUO ? 'duo' : PLAY);
  booth.setPlaying(true);
  booth.show(true);
  play = createPlay({
    tickets: booth,
    canvas,
    ctx,
    cw,
    ch,
    dpr,
    onLeave: () => {
      left++;
      toast('Change game (the lobby would show the games here).');
    },
    mode: MODE,
    cfg: DUO ? (MODE === 'guest' ? { W: guestCfg.W, H: guestCfg.H, G: guestCfg.G } : { W: cw, H: ch, G: qs.has('gap') ? Number(qs.get('gap')) : 83 }) : undefined,
    send: DUO ? link.send : () => false,
    rtt: DUO ? () => link.rtt : () => null,
    peerPresent: DUO ? () => link.present : () => false,
    onNotice: (t) => toast(t),
    audio,
    bot: DUO || PLAY === 'pass' ? null : qs.get('bot') || 'medium',
    pass: !DUO && PLAY === 'pass',
    ah: MODE === 'guest' ? guestCfg.ah : AH,
    look: MODE === 'guest' ? guestCfg.look : qs.has('look') ? Number(qs.get('look')) : undefined,
    diag: qs.get('diag') === '1',
  });
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(frame);
  clearInterval(timer);
  timer = setInterval(backgroundTick, 250);
  window.__ah.play = play;
  if (MODE === 'host') play.sync();
}

const statusEl = document.getElementById('dev-status');
let frames = 0, fpsT = 0, fps = 0;
function frame(now) {
  if (!play) return;
  raf = requestAnimationFrame(frame);
  play.frame(now, blocked);
  frames++;
  if (now - fpsT > 1000) {
    fps = Math.round((frames * 1000) / (now - fpsT || 1));
    frames = 0;
    fpsT = now;
    if (document.body.classList.contains('dev-status')) {
      const s = play.snapshot;
      statusEl.textContent = `${MODE} ${play.phase}  ${s ? s.sc.join(' - ') : ''}  ${fps} fps${DUO ? `  sent ${link.sent} got ${link.got}` : ''}`;
    }
  }
}

function backgroundTick() {
  if (!play) return;
  const now = performance.now();
  if (now - play.lastTick > 200) play.backgroundTick(now);
}

// The shell's Menu button: here it only stands for "a menu is open" (the game's `blocked`).
menuBtn.addEventListener('click', () => {
  blocked = !blocked;
  toast(blocked ? 'Menu open (tap the button again to close it)' : '', blocked ? 0 : 1);
});

let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const w0 = cw, h0 = ch;
    measure();
    if (play && (cw !== w0 || ch !== h0)) play.resize(cw, ch, dpr, MODE === 'host' ? { W: cw, H: ch, G: Number(qs.get('gap')) || 83 } : null);
  }, 150);
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && play) play.resync();
});

// ---------------------------------------------------------------------------------------------
// Two iPads: the link (as dev/hoops.js): another page of this browser on the same BroadcastChannel.
// It stands in for main.js's transport: `send`, `rtt`, `peerPresent`, the peer's 'joined' / 'left' /
// 'rejoined', the `sync` a new guest sends, and the `tix` messages the booth's lock uses.

const CHAN = qs.get('chan') || 'airhockey-duo';
const LAT = Math.max(0, Number(qs.get('lat')) || 0);
const BOOT = Math.random().toString(36).slice(2);
const HEARD_MS = 1500;
const link = {
  up: true,
  present: false,
  rtt: 4 + 2 * LAT,
  sent: 0,
  got: 0,
  snaps: 0, // `s` messages received
  inputs: 0, // `input` messages received
  seen: false,
  log: [],
  send(msg) {
    if (!DUO || !link.up) return false;
    link.sent++;
    const pkt = { from: MODE, boot: BOOT, msg };
    if (LAT > 0) setTimeout(() => link.up && chan.postMessage(pkt), LAT);
    else chan.postMessage(pkt);
    return true;
  },
};
const chan = DUO ? new BroadcastChannel(CHAN) : null;
const note = (what) => {
  link.log.push({ t: Math.round(performance.now()), what });
  if (link.log.length > 200) link.log.shift();
};
let peerBoot = null;
let lastHeard = 0;

function sendTix() {
  if (!DUO || !booth.wallet) return;
  link.send({ t: 'tix', n: booth.wallet.session('me'), out: !!booth.out });
}
if (DUO && typeof booth.onMine === 'function') booth.onMine(() => sendTix());

function setPresent(on) {
  if (on === link.present) return;
  link.present = on;
  const ev = on ? (link.seen ? 'rejoined' : 'joined') : 'left';
  if (on) link.seen = true;
  else if (typeof booth.setThemOut === 'function') booth.setThemOut(null);
  note('peer ' + ev);
  if (on) sendTix();
  if (!on) toast('The other iPad dropped off. Waiting for it to come back…', 0);
  else toast(ev === 'rejoined' ? 'The other iPad is back.' : '');
  if (play) play.onPeer(ev);
}

function onLinkMessage(msg) {
  if (msg.t === 's') link.snaps++;
  if (msg.t === 'input') link.inputs++;
  switch (msg.t) {
    case 'tix':
      if (Number.isFinite(Number(msg.n)) && typeof booth.setThem === 'function') booth.setThem(Math.max(0, Math.floor(Number(msg.n))));
      if (typeof booth.setThemOut === 'function') booth.setThemOut(msg.out === true);
      return;
    case 'sync':
      if (MODE === 'host' && play) play.onMessage(msg);
      return;
    case 'cfg':
      if (MODE === 'guest' && !play) {
        guestCfg = msg;
        startRunner();
        return;
      }
      break;
    default:
  }
  if (play) play.onMessage(msg);
}

if (DUO) {
  chan.onmessage = (ev) => {
    const d = ev.data;
    if (!d || d.from === MODE || !link.up) return;
    if (peerBoot !== null && d.boot !== peerBoot) setPresent(false);
    peerBoot = d.boot;
    lastHeard = performance.now();
    if (d.ctl === 'bye') {
      setPresent(false);
      return;
    }
    setPresent(true);
    if (d.msg) {
      link.got++;
      onLinkMessage(d.msg);
    }
  };
  setInterval(() => {
    if (link.up) chan.postMessage({ from: MODE, boot: BOOT, ctl: 'hb' });
    if (link.present && performance.now() - lastHeard > HEARD_MS) setPresent(false);
    if (MODE === 'guest' && !play && link.present && link.up) link.send({ t: 'sync' });
  }, 300);
  chan.postMessage({ from: MODE, boot: BOOT, ctl: 'hb' });
  addEventListener('pagehide', () => chan.postMessage({ from: MODE, boot: BOOT, ctl: 'bye' }));
  addEventListener('message', (ev) => {
    const d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.t === 'dev-link') {
      link.up = !!d.up;
      note(link.up ? 'link restored' : 'link cut');
      if (!link.up) setPresent(false);
      else chan.postMessage({ from: MODE, boot: BOOT, ctl: 'hb' });
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Driving a mallet with real pointer events on the rink canvas (no iPad here).

let pidNext = 100;
/**
 * Press at the first point of `path` (world coordinates [x, y]) and move through the rest over
 * `ms`, then lift. `side` is only a label for the log. Resolves when lifted.
 */
function drag(path, ms = 400, { lift = true, pid } = {}) {
  const el = play.canvasRink;
  const id = pid || pidNext++;
  const fire = (type, wx, wy) => {
    const [x, y] = play.view.worldToScreen(wx, wy);
    el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, bubbles: true, cancelable: true, buttons: type === 'pointerup' ? 0 : 1 }));
  };
  fire('pointerdown', path[0][0], path[0][1]);
  const steps = Math.max(1, path.length - 1);
  return new Promise((resolve) => {
    let i = 1;
    const step = () => {
      if (i <= steps) {
        fire('pointermove', path[i][0], path[i][1]);
        i++;
        setTimeout(step, ms / steps);
      } else {
        if (lift) fire('pointerup', path[steps][0], path[steps][1]);
        resolve(id);
      }
    };
    setTimeout(step, ms / steps);
  });
}

/**
 * A scripted player for `side` ('host' | 'guest'): one finger held down on the rink, moved every
 * 16 ms with pointermove events toward a spot behind the puck and then through it at the far goal.
 * Runs until the match is over or `maxMs`; resolves with the score. `stop()` on the result ends it.
 */
function attack(side = MODE === 'guest' ? 'guest' : 'host', { pid = 9, maxMs = 120000, primary = true } = {}) {
  const p = play;
  const c = p.cfg;
  const el = p.canvasRink;
  const fire = (type, wx, wy) => {
    const [x, y] = p.view.worldToScreen(wx, wy);
    el.dispatchEvent(new PointerEvent(type, { pointerId: pid, pointerType: 'touch', isPrimary: primary, clientX: x, clientY: y, bubbles: true, cancelable: true, buttons: type === 'pointerup' ? 0 : 1 }));
  };
  const host = side === 'host';
  const bottom = 2 * c.H + c.G;
  const goal = [c.W / 2, host ? 0 : bottom];
  let s = p.snapshot;
  const mi = host ? 0 : 2;
  let mx = s ? s.m[mi] : c.W / 2;
  let my = s ? s.m[mi + 1] : host ? bottom - 80 : 80;
  fire('pointerdown', mx, my);
  let striking = 0;
  let stuckSince = 0;
  let backUntil = 0;
  const t0 = performance.now();
  let iv = 0;
  const done = new Promise((res) => {
    iv = setInterval(() => {
      s = p.snapshot;
      if (!s && play === p) return; // no snapshot yet (a guest before the host's first one)
      if (!play || play !== p || !s || s.ph === 'over' || performance.now() - t0 > maxMs) {
        clearInterval(iv);
        if (play === p) fire('pointerup', mx, my);
        res(s && s.sc);
        return;
      }
      const R = c.malletR + c.puckR;
      const px = s.p[0];
      const py = s.p[1];
      let dx = goal[0] - px;
      let dy = goal[1] - py;
      const d = Math.hypot(dx, dy) || 1;
      dx /= d;
      dy /= d;
      const mine = host ? py > c.H + c.G : py < c.H;
      const nowA = performance.now();
      // Pinned against a rail for a while: step back and come at it again.
      if (mine && s.ph === 'play' && Math.hypot(s.p[2], s.p[3]) < 120 && nowA >= backUntil) {
        if (!stuckSince) stuckSince = nowA;
        else if (nowA - stuckSince > 1200) {
          backUntil = nowA + 600;
          stuckSince = 0;
        }
      } else stuckSince = 0;
      let tx;
      let ty;
      if (nowA < backUntil) {
        tx = c.W / 2 + (px < c.W / 2 ? 60 : -60);
        ty = host ? bottom - c.H * 0.2 : c.H * 0.2;
      } else if (!mine || s.ph !== 'play') {
        tx = c.W / 2;
        ty = host ? bottom - c.H * 0.25 : c.H * 0.25;
        striking = 0;
      } else {
        const bx = px - dx * (R + 12);
        const by = py - dy * (R + 12);
        if (striking > 0 || Math.hypot(mx - bx, my - by) < 18) {
          striking = striking > 0 ? striking - 1 : 8;
          tx = px + dx * 60;
          ty = py + dy * 60;
        } else {
          tx = bx;
          ty = by;
        }
      }
      const sx = tx - mx;
      const sy = ty - my;
      const sl = Math.hypot(sx, sy);
      const step = striking > 0 ? 34 : 22;
      if (sl > step) {
        mx += (sx / sl) * step;
        my += (sy / sl) * step;
      } else {
        mx = tx;
        my = ty;
      }
      // The finger stays over its own half (the sim clamps the mallet anyway; this keeps the chase honest).
      const r0 = c.malletR;
      mx = Math.max(r0, Math.min(c.W - r0, mx));
      my = host ? Math.max(c.H + c.G + r0, Math.min(bottom - r0, my)) : Math.max(r0, Math.min(c.H - r0, my));
      fire('pointermove', mx, my);
    }, 16);
  });
  done.stop = () => {
    clearInterval(iv);
    fire('pointerup', mx, my);
  };
  window.__ah.attacking = done;
  return done;
}

window.__ah = {
  mode: MODE,
  attack,
  play: null,
  booth,
  audio,
  link,
  note,
  drag,
  get left() {
    return left;
  },
  errors: () => window.__ahErrors,
  restartRunner: startRunner,
  setMallet: (n) => MALLET_STYLES[setMalletStyle(n)] || "each table's own",
  setLook: (i) => (play ? play.setLook(i) : ''),
  block(on) {
    blocked = !!on;
  },
  stop() {
    cancelAnimationFrame(raf);
    clearInterval(timer);
    if (play) play.dispose();
    play = null;
  },
};
if (MODE !== 'guest') startRunner();
document.title = MODE === 'solo' ? `Air Hockey (${PLAY})` : `Air Hockey (${MODE})`;
