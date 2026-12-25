// Foosball, full screen without the lobby: starts the real runner (games/foosball/play.js) with the options
// main.js's startRunner builds: the shell's canvas, the real audio object and the real tickets booth.
// A stand-in Menu button toggles "a menu is open".
// URL options:
//   ?play=bot|pass       one device: against the computer (default) or two people on one screen
//   &level=easy|medium|hard|impossible (default medium)   &target=5|7|10 (default 5)
//   &scene=arcade|retro|cosmic (or &look=0|1|2)   &view=0|1 (Above, Behind)   &handles=1|2
//   &mode=host|guest     two devices over a BroadcastChannel (dev/foosball-duo.html frames both)
//   &lat=<ms>            a delay added each way   &gap=<px> the seam   &chan=<name>   &status=1 a line of numbers
//   &hint=1              the first-time hint again
// Console (window.__fb): play, drag([[x, y, ms]..]) a finger's way over the glass in CSS px, thumb(side) one held
// by script, robot({ side }) a scripted person with two thumbs, times(), hide(on), loseContext(), giveContext().

import { createPlay } from '../games/foosball/play.js';
import { RODS, HANDLES, endOf, rodY } from '../games/foosball/table.js';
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
let glExt = null; // of the last context lost
const hidden = { on: false };
function hide(on) {
  if (!Object.getOwnPropertyDescriptor(document, 'visibilityState')) Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden.on ? 'hidden' : 'visible') });
  hidden.on = !!on;
  document.dispatchEvent(new Event('visibilitychange'));
}
if (qs.get('status') === '1') document.body.classList.add('dev-status');
if (qs.get('hint') === '1') localStorage.removeItem('recRoom.foosball.hint');

for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
  document.addEventListener(type, () => {
    audio.unlock();
    if (type !== 'pointerdown' && play) play.prime();
  }, { capture: true, passive: true });
}

const FB = { target: Number(qs.get('target')) || 5, level: qs.get('level') || 'medium' };
const GAP = qs.has('gap') ? Number(qs.get('gap')) : 83;
const int = (k) => (qs.has(k) ? Number(qs.get(k)) : undefined);
const SCENES = ['arcade', 'retro', 'cosmic'];
const LOOK = SCENES.includes(qs.get('scene')) ? SCENES.indexOf(qs.get('scene')) : int('look');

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
    bot: DUO || PLAY === 'pass' ? null : FB.level,
    pass: !DUO && PLAY === 'pass',
    fb: guest ? guestCfg.fb : FB,
    look: guest ? guestCfg.look : LOOK,
    view: int('view') ?? (DUO || PLAY === 'pass' ? 0 : 1),
  });
  if (qs.has('handles')) play.setHandles(Number(qs.get('handles')));
  window.__fb.play = play;
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(frame);
  if (MODE === 'host') play.sync();
}

// ---- frames ----
const statusEl = document.getElementById('dev-status');
let gaps = [];
let work = [];
let lastAt = 0;
let trace = null;
let sayAt = 0;
let goals = []; // the score at each goal, as this device tells it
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
  const score = play.match.score.join('-');
  if (score !== goals[goals.length - 1]) goals.push(score);
  if (trace) {
    const { ball, rods, phase } = play.shown;
    trace.push({ t: performance.timeOrigin + a, phase, live: ball.live, x: ball.x, y: ball.y, v: Math.hypot(ball.vx, ball.vy), rods: JSON.parse(JSON.stringify(rods)) });
  }
  if (now - sayAt > 400 && document.body.classList.contains('dev-status')) {
    sayAt = now;
    statusEl.textContent = `${MODE} ${play.phase} ${play.match.score.join(' - ')}${DUO ? `  sent ${link.sent} got ${link.got}${play.held ? `  held (${play.link.why})` : ''}` : ''}`;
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
const CHAN = qs.get('chan') || 'foosball-duo';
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
  }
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

// ---- fingers by script ----
let pid = 100;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function pointer(type = 'touch') {
  const id = pid++;
  const fire = (kind, x, y) => play.stage.dispatchEvent(new PointerEvent(kind, { pointerId: id, pointerType: type, isPrimary: true, clientX: x, clientY: y, bubbles: true, cancelable: true, buttons: kind === 'pointerup' ? 0 : 1 }));
  return { down: (x, y) => fire('pointerdown', x, y), move: (x, y) => fire('pointermove', x, y), up: (x, y) => fire('pointerup', x, y) };
}

/** A finger's way over the glass: points [x, y, ms to get there from the last one]. */
async function drag(points, { lift = true } = {}) {
  const f = pointer();
  let [x, y] = points[0];
  f.down(x, y);
  for (const [x1, y1, ms] of points.slice(1)) {
    const t0 = performance.now();
    const x0 = x;
    const y0 = y;
    for (;;) {
      await sleep(6);
      const k = Math.min(1, (performance.now() - t0) / ms);
      x = x0 + (x1 - x0) * k;
      y = y0 + (y1 - y0) * k;
      f.move(x, y);
      if (k >= 1) break;
    }
  }
  if (lift) f.up(x, y);
  return f;
}

/** The middle of a handle's pad, or with `field` of the part of the table that takes it. */
function spot(side, handle, field = false) {
  if (field) {
    const y = handle === 'def' ? rodY(side, 1, play.match.gap) : rodY(side, 2, play.match.gap);
    return play.view.toScreen(0, y, 0);
  }
  const p = play.view.padRects().find((q) => q.side === side && q.handle === handle);
  return { x: p.x + p.w / 2, y: p.y + p.h / 2 };
}

/** One thumb on a handle, moved by script: `to(f, kick)` slides towards the fraction f of the way (world x). */
function thumb(side, handle, { field = false } = {}) {
  const at = spot(side, handle, field);
  const f = pointer();
  let { x, y } = at;
  const own = side === play.side;
  const right = play.view.toScreen(0.1, 0, 0).x > play.view.toScreen(-0.1, 0, 0).x ? 1 : -1;
  const long = HANDLES[handle].reduce((b, i) => (RODS[i].travel > RODS[b].travel ? i : b));
  const full = field ? play.view.rodScale(side, long) * RODS[long].travel : play.view.padReach(side);
  const up = own ? -1 : 1;
  let busy = false;
  f.down(x, y);
  return {
    get busy() {
      return busy;
    },
    /** Move towards where the rods want to be, no faster than a hand. */
    slide(f0, dt, most = 900) {
      const want = play.hands.want(side)[long].s / RODS[long].travel;
      const dx = (f0 - want) * full * right;
      if (Math.abs(dx) < 0.5) return;
      x += Math.max(-most * dt, Math.min(most * dt, dx));
      f.move(x, y);
    },
    async flick(speed = 1300, px = 60) {
      busy = true;
      for (const [d, v] of [[px, speed], [-px, 500]]) {
        const y0 = y;
        const t0 = performance.now();
        for (;;) {
          await sleep(6);
          const k = Math.min(1, ((performance.now() - t0) / 1000) * (v / Math.abs(d)));
          y = y0 + d * k * up;
          f.move(x, y);
          if (k >= 1) break;
        }
        await sleep(40);
      }
      f.up(x, y);
      ({ x, y } = spot(side, handle, field));
      f.down(x, y);
      busy = false;
    },
    /** Slowly back and forward again: it frees a ball that lies behind the men. */
    async pull(speed = 300, px = 60) {
      busy = true;
      for (const [d, v] of [[-px, speed], [px, speed]]) {
        const y0 = y;
        const t0 = performance.now();
        for (let k = 0; k < 1; ) {
          await sleep(6);
          k = Math.min(1, ((performance.now() - t0) / 1000) * (v / px));
          y = y0 + d * k * up;
          f.move(x, y);
        }
      }
      busy = false;
    },
    up: () => f.up(x, y),
  };
}

/**
 * A scripted person with two thumbs: follows the ball with the rod of each handle that is nearest to it, and
 * flicks when it lies in front of a man. `skill` 0 to 1: how fast, and how sure of its aim.
 */
function robot({ side = play.side, field = false, skill = 0.8, maxMs = 900000 } = {}) {
  const p = play;
  const fwd = -endOf(side);
  let hands = null;
  let held = true;
  const t0 = performance.now();
  let last = t0;
  let timer = 0;
  let layout = null;
  let stuck = 0;
  const grab = () => {
    if (hands) for (const h of Object.values(hands)) h.up();
    hands = { def: thumb(side, 'def', { field }), off: thumb(side, 'off', { field }) };
    layout = p.view.layout;
  };
  const done = new Promise((res) => {
    timer = setInterval(() => {
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (play !== p || p.match.phase === 'over' || now - t0 > maxMs) {
        clearInterval(timer);
        if (play === p && hands) for (const h of Object.values(hands)) h.up();
        return res([...p.match.score]);
      }
      if (p.away) {
        const f = pointer(); // a touch to play on
        f.down(cw / 2, ch / 2);
        f.up(cw / 2, ch / 2);
        held = true;
        return;
      }
      if (p.held || !p.up) return void (held = true);
      if (held || layout !== p.view.layout) {
        if (hands && Object.values(hands).some((h) => h.busy)) return;
        held = false;
        grab();
      }
      const s = p.live;
      const b = s.ball;
      const lies = Math.hypot(b.vx, b.vy) < 0.05; // then it may have to be pulled back
      for (const name of ['def', 'off']) {
        const h = hands[name];
        if (h.busy || !b.live) continue;
        // The rod of this handle that has the ball in front of it, or else the nearer one.
        const i = HANDLES[name].map((r) => ({ r, d: (b.y - rodY(side, r, s.gap)) * fwd })).sort((q, w) => (lies ? 0 : (q.d < -0.03) - (w.d < -0.03)) || Math.abs(q.d) - Math.abs(w.d))[0].r;
        const d = (b.y - rodY(side, i, s.gap)) * fwd;
        const rod = RODS[i];
        const ahead = b.x + b.vx * 0.05;
        let best = null;
        for (const m of rod.men) {
          const to = Math.max(-1, Math.min(1, (ahead - m) / rod.travel));
          const miss = Math.abs(m + to * rod.travel - ahead) + Math.abs(to * rod.travel - s.rods[side][i].s) * 0.3;
          if (!best || miss < best.miss) best = { to, miss, m };
        }
        h.slide(best.to, dt, 500 + 900 * skill);
        const off = Math.abs(best.m + s.rods[side][i].s - b.x);
        if (d > 0.005 && d < 0.05 && off < 0.014 + 0.01 * (1 - skill) && Math.abs(b.vy) < 1.5) h.flick(900 + 700 * Math.random());
        else if (d > -0.06 && d < 0.05 && Math.hypot(b.vx, b.vy) < 0.05 && ++stuck > 90) {
          stuck = 0;
          if (d < 0) h.pull();
          else h.flick(1000);
        }
      }
    }, 8);
  });
  done.stop = () => {
    clearInterval(timer);
    if (hands) for (const h of Object.values(hands)) h.up();
  };
  return done;
}

window.__fb = {
  mode: MODE, play: null, booth, audio, link, drag, thumb, robot, spot, times, sleep, hide, pointer,
  loseContext() {
    glExt = play.view.canvas.getContext('webgl2').getExtension('WEBGL_lose_context');
    glExt.loseContext();
  },
  giveContext: () => glExt.restoreContext(),
  get left() {
    return left;
  },
  get goals() {
    return goals;
  },
  trace(on) {
    const was = trace;
    trace = on ? [] : null;
    return was;
  },
  errors: () => window.__fbErrors,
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
document.title = MODE === 'solo' ? `Foosball (${PLAY})` : `Foosball (${MODE})`;
