// Ping Pong, full screen without the lobby: starts the real runner (games/tabletennis/play.js) with the
// options main.js's startRunner builds: the shell's canvas, the real audio object and the real tickets booth.
// A stand-in Menu button toggles "a menu is open".
// URL options:
//   ?play=bot|pass       one device: against the computer (default) or two people on one screen
//   &bot=easy|medium|hard|impossible (default medium)   &target=7|11|21 (default 11)
//   &look=0|1|2          Arcade, Retro, Cosmic   &view=0|1  Above, Behind (default: the one kept on this device)
//   &debugview=1         the plain 2D stand-in (tt-debugview.js) in place of the real view
//   &status=1            a status line
//   &force=1             __tt.force({ ready, failed }) says what the view reports (null: the truth); &force=dark or
//                        &force=failed starts that way
//   Two devices (dev/tabletennis-duo.html puts two of these head to toe):
//   ?mode=host|guest     the other one is another page of this browser (a BroadcastChannel)
//       &chan=<name>     &lat=<ms> a delay added each way   &gap=<px> the host's seam (default 83, 16 mm)
//   The guest is built the way main.js builds one: it asks (`sync`), the host answers with `cfg`. The duo
//   page cuts and restores the link by postMessage ({ t: 'dev-link', up }).
// Console: __tt.play, __tt.setLook(i), __tt.setView(i), __tt.block(on), __tt.link, __tt.errors(),
//   __tt.drag(path, ms, { side })      one finger through world points [x, y], with real pointer events
//   __tt.robot({ side, miss, pace })   a scripted person: serves and returns with real pointer events until the
//                                      match is over; resolves with the score. `miss`: how often it lets one go
//   __tt.hide(on)                      the page hidden, or back, as the browser would say it
//   __tt.loseContext() / .giveContext()   the real view's WebGL context
//   __tt.times() / .trace(on)          frame times; what was drawn, frame by frame

import { createPlay } from '../games/tabletennis/play.js';
import { COURT, endOf } from '../games/tabletennis/court.js';
import { DT, advance, bounce, onTable } from '../games/tabletennis/shot.js';
import { TUNING } from '../games/tabletennis/tuning.js';
import { createAudio } from '../audio.js';
import { createBooth } from '../tickets/booth.js';

const qs = new URLSearchParams(location.search);
const MODE = qs.get('mode') === 'host' || qs.get('mode') === 'guest' ? qs.get('mode') : 'solo';
const DUO = MODE !== 'solo';
const PLAY = qs.get('play') === 'pass' ? 'pass' : 'bot';
const canvas = document.getElementById('lane');
const ctx = canvas.getContext('2d');
const toastEl = document.getElementById('toast');
const audio = createAudio();
const booth = createBooth({ audio });
const debugView = qs.get('debugview') === '1' ? (await import('./tt-debugview.js')).createView : undefined;
const forced = { ready: qs.get('force') === 'dark' ? false : null, failed: qs.get('force') === 'failed' ? 'forced' : null };
/** The view, with `ready` and `failed` as __tt.force says. */
async function forcible() {
  const make = debugView || (await import('../games/tabletennis/view.js')).createView;
  return (stage, o) => new Proxy(make(stage, o), {
    get: (v, k) => (k in forced && forced[k] !== null ? forced[k] : v[k]),
  });
}
const viewMaker = qs.has('force') ? await forcible() : debugView;
let glExt = null; // of the last context lost
const hidden = { on: false };
function hide(on) {
  if (!Object.getOwnPropertyDescriptor(document, 'visibilityState')) Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden.on ? 'hidden' : 'visible') });
  hidden.on = !!on;
  document.dispatchEvent(new Event('visibilitychange'));
}
if (qs.get('status') === '1') document.body.classList.add('dev-status');

for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
  document.addEventListener(type, () => {
    audio.unlock();
    if (type !== 'pointerdown' && play) play.prime();
  }, { capture: true, passive: true });
}

const TT = { target: Number(qs.get('target')) || 11, level: qs.get('bot') || 'medium' };
const GAP = qs.has('gap') ? Number(qs.get('gap')) : 83;
const int = (k) => (qs.has(k) ? Number(qs.get(k)) : undefined);

let cw = 0;
let ch = 0;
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
let toastTimer = 0;
function toast(text, ms = 2600) {
  clearTimeout(toastTimer);
  toastEl.textContent = text || '';
  if (text && ms > 0) toastTimer = setTimeout(() => toast(''), ms);
}

let play = null;
let raf = 0;
let guestCfg = null;
let lastState = null;
let blocked = false;
let left = 0; // onLeave calls

function startRunner() {
  if (play) play.dispose();
  play = null;
  measure();
  booth.setPlayers(DUO ? 'duo' : PLAY);
  booth.setPlaying(true);
  booth.show(true);
  const guest = MODE === 'guest';
  play = createPlay({
    tickets: booth, canvas, ctx, cw, ch, dpr, audio,
    onLeave: () => {
      left++;
      toast('Change game (the lobby would show the games here).');
    },
    onNotice: (t) => toast(t),
    mode: MODE,
    cfg: guest ? { W: guestCfg.W, H: guestCfg.H, G: guestCfg.G } : DUO ? { W: cw, H: ch, G: GAP } : undefined,
    send: DUO ? link.send : () => false,
    rtt: () => (DUO ? link.rtt : null),
    peerPresent: () => DUO && link.present,
    bot: DUO || PLAY === 'pass' ? null : TT.level,
    pass: !DUO && PLAY === 'pass',
    tt: guest ? guestCfg.tt : TT,
    look: guest ? guestCfg.look : int('look'),
    view: int('view'),
    createView: viewMaker,
  });
  window.__tt.play = play;
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(frame);
  if (MODE === 'host') play.sync();
  if (lastState) play.applyState(lastState);
  lastState = null;
}

// ---- frames ----
const statusEl = document.getElementById('dev-status');
let gaps = [];
let work = [];
let lastAt = 0;
let trace = null;
let sayAt = 0;
function frame(now) {
  if (!play) return;
  raf = requestAnimationFrame(frame);
  if (hidden.on) return; // a hidden page has no frames
  if (lastAt) gaps.push(now - lastAt);
  lastAt = now;
  const a = performance.now();
  play.frame(now, blocked);
  work.push(performance.now() - a);
  if (gaps.length > 20000) gaps = gaps.slice(-10000);
  if (work.length > 20000) work = work.slice(-10000);
  if (trace) {
    const b = play.shown.ball;
    const s = play.match;
    trace.push({ t: performance.timeOrigin + a, n: s.n, phase: s.phase, x: b.x, y: b.y, z: b.z, vy: b.vy });
  }
  if (now - sayAt > 400 && document.body.classList.contains('dev-status')) {
    sayAt = now;
    statusEl.textContent = `${MODE} ${play.phase} ${play.match.score.join(' - ')}  rally ${play.match.rally}${DUO ? `  sent ${link.sent} got ${link.got}${play.held ? '  held' : ''}` : ''}`;
  }
}
/** Milliseconds between frames and of work in one, since the last call. */
function times() {
  const sum = (list) => {
    const v = list.slice().sort((p, q) => p - q);
    const at = (k) => +(v[Math.min(v.length - 1, Math.floor(v.length * k))] || 0).toFixed(1);
    return { n: v.length, mid: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) };
  };
  const r = { gap: sum(gaps), work: sum(work), over20: gaps.filter((g) => g > 20).length };
  gaps = [];
  work = [];
  return r;
}

document.getElementById('btn-menu').addEventListener('click', () => {
  blocked = !blocked;
  toast(blocked ? 'Menu open (tap the button again to close it)' : '', blocked ? 0 : 1);
});
let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const was = [cw, ch, dpr].join();
    measure();
    if (play && [cw, ch, dpr].join() !== was) play.resize(cw, ch, dpr, MODE === 'host' ? { W: cw, H: ch, G: GAP } : null);
  }, 150);
});
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && play && play.resync());

// ---- two devices: the link, as dev/airhockey.js has it (stands in for main.js's transport) ----
const CHAN = qs.get('chan') || 'tabletennis-duo';
const LAT = Math.max(0, Number(qs.get('lat')) || 0);
const BOOT = Math.random().toString(36).slice(2);
const HEARD_MS = 1500;
const link = {
  up: true, present: false, rtt: 2 * LAT, sent: 0, got: 0, seen: false, log: [], kinds: {},
  send(msg) {
    if (!DUO || !link.up) return false;
    link.sent++;
    link.kinds[msg.t] = (link.kinds[msg.t] || 0) + 1;
    const pkt = { from: MODE, boot: BOOT, msg: JSON.parse(JSON.stringify(msg)) };
    if (LAT > 0) setTimeout(() => link.up && chan.postMessage(pkt), LAT);
    else chan.postMessage(pkt);
    return true;
  },
};
const chan = DUO ? new BroadcastChannel(CHAN) : null;
let peerBoot = null;
let lastHeard = 0;
const sendTix = () => DUO && link.send({ t: 'tix', n: booth.wallet.session('me'), out: !!booth.out });
if (DUO) booth.onMine(sendTix);

function setPresent(on) {
  if (on === link.present) return;
  link.present = on;
  const ev = on ? (link.seen ? 'rejoined' : 'joined') : 'left';
  if (on) link.seen = true;
  else booth.setThemOut(null);
  link.log.push({ t: Math.round(performance.now()), ev });
  if (on) sendTix();
  toast(on ? (ev === 'rejoined' ? 'The other iPad is back.' : '') : 'The other iPad dropped off. Waiting for it to come back…', on ? 2600 : 0);
  if (play) play.onPeer(ev);
}
function onLinkMessage(msg) {
  if (msg.t === 'tix') {
    booth.setThem(Math.max(0, Math.floor(Number(msg.n) || 0)));
    booth.setThemOut(msg.out === true);
  } else if (play) play.onMessage(msg);
  else if (MODE === 'guest' && msg.t === 'cfg') {
    guestCfg = msg;
    startRunner();
  } else if (MODE === 'guest' && msg.t === 'state') lastState = msg;
}
if (DUO) {
  chan.onmessage = (ev) => {
    const d = ev.data;
    if (!d || d.from === MODE || !link.up) return;
    if (peerBoot !== null && d.boot !== peerBoot) setPresent(false);
    peerBoot = d.boot;
    lastHeard = performance.now();
    if (d.ctl === 'bye') return setPresent(false);
    setPresent(true);
    if (d.msg) {
      link.got++;
      onLinkMessage(d.msg);
    }
  };
  const beat = () => chan.postMessage({ from: MODE, boot: BOOT, ctl: 'hb' });
  setInterval(() => {
    if (link.up) beat();
    if (link.present && performance.now() - lastHeard > HEARD_MS) setPresent(false);
    if (MODE === 'guest' && !play && link.present) link.send({ t: 'sync' });
  }, 300);
  addEventListener('pagehide', () => chan.postMessage({ from: MODE, boot: BOOT, ctl: 'bye' }));
  addEventListener('message', (ev) => {
    const d = ev.data;
    if (!d || d.t !== 'dev-link') return;
    link.up = !!d.up;
    if (link.up) beat();
    else setPresent(false);
  });
}

// ---- a finger by script ----
let pid = 100;
/** A pointer whose paddle is at a world point: the runner holds the blade a little ahead of a finger. */
function pointer(side, type = 'touch') {
  const id = pid++;
  const up = play.liftOf(type) * (side === play.side ? 1 : -1);
  const fire = (kind, x, y) => {
    // The point on the paddle plane, so that toWorld gives x, y back (Behind: 0.15 m up; Above: the table).
    const q = play.view.toScreen(x, y, play.view.layout.view === 1 ? 0.15 : 0);
    play.stage.dispatchEvent(new PointerEvent(kind, { pointerId: id, pointerType: type, isPrimary: true, clientX: q.x, clientY: q.y + up, bubbles: true, cancelable: true, buttons: kind === 'pointerup' ? 0 : 1 }));
  };
  return { down: (x, y) => fire('pointerdown', x, y), move: (x, y) => fire('pointermove', x, y), up: (x, y) => fire('pointerup', x, y) };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function drag(path, ms = 200, { side = play.side, lift = true, type } = {}) {
  const f = pointer(side, type);
  const t0 = performance.now();
  f.down(...path[0]);
  for (;;) {
    await sleep(7);
    const k = Math.min(1, (performance.now() - t0) / ms) * (path.length - 1);
    const i = Math.min(path.length - 2, Math.floor(k));
    const [a, b] = [path[i], path[i + 1]];
    f.move(a[0] + (b[0] - a[0]) * (k - i), a[1] + (b[1] - a[1]) * (k - i));
    if (k >= path.length - 1) break;
  }
  if (lift) f.up(...path[path.length - 1]);
}

/** Where and when the ball comes to `plane` metres from the net on `side`'s half after its bounce. */
function meet(s, side, plane) {
  const end = endOf(side);
  const b = { ...s.ball };
  let hops = s.bounces;
  let top = null;
  for (let i = 1; i < 480; i++) {
    const z = b.z;
    advance(b);
    if (z >= COURT.BALL_R && b.z < COURT.BALL_R && onTable(b.x, b.y)) {
      bounce(b, COURT.BALL_R, TUNING.bounce);
      if (b.y * end > 0 && ++hops > 1) break;
    }
    if (hops !== 1) continue;
    if (!top || b.z > top.z) top = { t: i * DT, x: b.x, y: b.y, z: b.z };
    if (b.y * end >= plane) return { t: i * DT, x: b.x, y: b.y };
    if (b.z < -0.3) break;
  }
  return top;
}

/**
 * A scripted person on `side`. One finger, moved every few ms: it serves, waits behind the ball and pushes
 * through it. `pace`: the stroke's speed for the sim, about, m/s; `miss`: the share of balls it lets go by.
 */
function robot({ side = play.side, miss = 0.1, pace = 1.8, maxMs = 600000 } = {}) {
  const p = play;
  const end = endOf(side);
  const f = pointer(side);
  let x = 0;
  let y = end * 1.8;
  f.down(x, y);
  const t0 = performance.now();
  let last = t0;
  let n = -1;
  let skip = false;
  let aim = 0;
  let wait = 0;
  let swing = 0;
  let timer = 0;
  let held = false;
  const go = (tx, ty, most, dt) => {
    const d = Math.hypot(tx - x, ty - y);
    const k = d > most * dt ? (most * dt) / d : 1;
    x += (tx - x) * k;
    y += (ty - y) * k;
  };
  const done = new Promise((res) => {
    timer = setInterval(() => {
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const s = p.match;
      if (play !== p || s.phase === 'over' || now - t0 > maxMs) {
        clearInterval(timer);
        if (play === p) f.up(x, y);
        return res([...s.score]);
      }
      // How fast the finger must go over the glass here for that stroke.
      const q0 = p.view.toScreen(0, y, 0.15);
      const q1 = p.view.toScreen(0, y - end * 0.1, 0.15);
      const speed = (pace * p.pxPerMps) / (Math.hypot(q1.x - q0.x, q1.y - q0.y) / 0.1);
      if (p.held) return void (held = true);
      if (held) {
        held = false; // a wait may have taken the finger off the paddle: it is put down anew
        f.up(x, y);
        f.down(x, y);
      }
      if (s.phase === 'serve' && s.server === side) {
        if (!wait) wait = now + 700;
        if (now < wait) go(aim * 0.3, end * 1.85, 3, dt);
        else {
          swing += dt;
          y -= end * speed * dt;
          x += aim * 0.3 * speed * dt;
          if (swing > 0.35) wait = swing = 0;
        }
      } else if (s.phase === 'rally' && s.need === side) {
        wait = swing = 0;
        if (n !== s.n) {
          n = s.n;
          skip = Math.random() < miss;
          aim = Math.random() * 1.2 - 0.6;
        }
        const m = !skip && meet(s, side, 1.5);
        if (m) {
          const back = 0.09 * speed;
          if (m.t > 0.1) go(m.x, m.y + end * back, 8, dt);
          else {
            y -= end * speed * dt;
            x += aim * 0.4 * speed * dt;
          }
        }
      } else {
        wait = swing = 0;
        go(0, end * 1.75, 3, dt);
      }
      f.move(x, y);
    }, 6);
  });
  done.stop = () => {
    clearInterval(timer);
    f.up(x, y);
  };
  return done;
}

window.__tt = {
  mode: MODE, play: null, booth, audio, link, drag, robot, meet, times, sleep,
  hide,
  force: (v) => Object.assign(forced, v),
  loseContext() {
    glExt = play.view.canvas.getContext('webgl2').getExtension('WEBGL_lose_context');
    glExt.loseContext();
  },
  giveContext: () => glExt.restoreContext(),
  pointer,
  get left() {
    return left;
  },
  trace(on) {
    const was = trace;
    trace = on ? [] : null;
    return was;
  },
  errors: () => window.__ttErrors,
  restartRunner: startRunner,
  setLook: (i) => play && play.setLook(i),
  setView: (i) => play && play.setStyle(i),
  block(on) {
    blocked = !!on;
  },
  stop() {
    cancelAnimationFrame(raf);
    if (play) play.dispose();
    play = null;
  },
};
if (MODE !== 'guest') startRunner();
document.title = MODE === 'solo' ? `Ping Pong (${PLAY})` : `Ping Pong (${MODE})`;
