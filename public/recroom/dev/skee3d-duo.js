// Skee Ball in 3D on two iPads, without the lobby: two browser tabs of this page, one `?mode=host`, one
// `?mode=guest`, joined by a BroadcastChannel standing in for the link (the real one is WebRTC through
// main.js). Each tab is one iPad; the host tab is the near screen, the guest tab the far one. The runner
// is the real one (games/skee3d/playduo.js) with the options main.js's startRunner gives a two-iPad runner.
// URL options:
//   ?mode=host|guest      which iPad this tab is (default host)
//   ?room=<name>          pairs the two tabs (default "a")
//   ?gap=<px>             the gap between the screens in CSS px, host only (default 83, about 16 mm)
//   ?bare=1               no dev buttons    ?status=1   a status line
//   ?lat=<ms>             this tab delays what it sends by this long (a slow link)
//   ?seed=<n>             the sim's seed
//   ?look=0|1             the scene, host only (Classic or Cosmic); the guest is told by the host's cfg, as in the app
// Console: window.__h = { play, table, roll(speed, aim, spin, x), shot('seam'|'seamfar'|'hop'|'drop', speed, aim) stands both tabs still with the ball there, unfreeze(), ... }
// Rolling: tap the buttons, or flick the ball with a finger when it is this tab's turn.
// See docs/rec-room/CONTRACT-skee3d.md section 10.

import { createPlay } from '../games/skee3d/play.js';
import { project } from '../games/skee3d/camera.js';
import { createAudio } from '../audio.js';
import { createBooth } from '../tickets/booth.js';

const qs = new URLSearchParams(location.search);
const mode = qs.get('mode') === 'guest' ? 'guest' : 'host';
const room = qs.get('room') || 'a';
const lat = Math.max(0, Number(qs.get('lat')) || 0);
const canvas = document.getElementById('lane');
const ctx = canvas.getContext('2d');
const toastEl = document.getElementById('toast');
const bar = document.getElementById('dev-bar');
const audio = createAudio();
const booth = createBooth({ audio });
if (qs.get('bare') === '1') document.body.classList.add('bare');
if (qs.get('status') === '1') document.body.classList.add('dev-status');
for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
  document.addEventListener(type, () => audio.unlock(), { capture: true, passive: true });
}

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

// ---- the fake link -------------------------------------------------------------------------------
const bc = new BroadcastChannel(`skee3d-duo-${room}`);
const sentLog = [];
function post(payload) {
  const go = () => bc.postMessage(payload);
  if (lat > 0) setTimeout(go, lat);
  else go();
}
function send(msg) {
  sentLog.push(msg.t);
  if (sentLog.length > 400) sentLog.shift();
  post({ from: mode, msg });
  return true;
}
let peer = false;
let play = null;
let startedCfg = null;

bc.onmessage = (ev) => {
  const d = ev.data;
  if (!d || d.from === mode) return;
  if (d.dev) {
    if (d.dev === 'freeze' && play) play.pause(true);
    if (d.dev === 'unfreeze' && play) play.pause(false);
    if (d.dev === 'settle' && play && play.paused) for (let i = 0; i < 40; i++) play.stepPaused(16);
    return;
  }
  const msg = d.msg;
  if (!msg) return;
  peer = true; // anything from the other tab says it is there
  if (msg.t === 'hello') {
    peer = true;
    if (mode === 'host') {
      if (!play) startRunner({ W: cw, H: ch, G: gapPx() });
      play.onPeer('joined');
      play.sync();
    }
    return;
  }
  if (mode === 'guest' && msg.t === 'cfg' && !play) startRunner({ W: msg.W, H: msg.H, G: msg.G }, msg.look);
  if (play) play.onMessage(msg);
};

const gapPx = () => (qs.has('gap') ? Number(qs.get('gap')) : 83);

let raf = 0;
let timer = 0;
let frames = 0, fpsT = 0, fps = 0;
const frameTimes = [];
let lastFrameAt = 0;
const statusEl = document.getElementById('dev-status');

function startRunner(cfg, look = Number(qs.get('look')) || 0) {
  if (play) play.dispose();
  measure();
  startedCfg = cfg;
  booth.setPlayers('two');
  booth.show(true);
  play = createPlay({
    tickets: booth,
    canvas,
    ctx,
    cw,
    ch,
    dpr,
    onLeave: () => toast('Leave (the lobby would show the games here).'),
    mode,
    cfg,
    look,
    send,
    rtt: () => (lat ? 2 * lat : 10),
    peerPresent: () => peer,
    onNotice: (t) => toast(t),
    audio,
    seed: qs.has('seed') ? Number(qs.get('seed')) : undefined,
  });
  h.play = play;
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(frame);
  clearInterval(timer);
  timer = setInterval(() => {
    const now = performance.now();
    if (play && now - play.lastTick > 200) play.backgroundTick(now);
  }, 250);
}

function frame(now) {
  if (!play) return;
  raf = requestAnimationFrame(frame);
  if (lastFrameAt) frameTimes.push(now - lastFrameAt);
  if (frameTimes.length > 4000) frameTimes.splice(0, frameTimes.length - 4000);
  lastFrameAt = now;
  play.frame(now, false);
  frames++;
  if (now - fpsT > 1000) {
    fps = Math.round((frames * 1000) / (now - fpsT || 1));
    frames = 0;
    fpsT = now;
    if (document.body.classList.contains('dev-status')) {
      const m = play.match;
      statusEl.textContent = `${mode} ${play.stage} turn ${m.turn} scores ${m.scores.join('-')} left ${m.game.left} ${fps} fps`;
    }
  }
}

let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const w0 = cw, h0 = ch;
    measure();
    if (play && (cw !== w0 || ch !== h0)) play.resize(cw, ch, dpr, mode === 'host' ? { W: cw, H: ch, G: gapPx() } : null);
  }, 150);
});

// ---- fixed states: both tabs stand still when the ball gets to a place ---------------------------
const pt = { u: 0, v: 0, d: 0 };
/** The ball's row in the whole picture (the guest's screen is rows 0 to H, the gap H to H+G, the host's the rest). */
function seamRow(bp) {
  project(play.baseCam, bp.p[0], bp.p[1], bp.p[2], pt);
  return pt.v;
}
function reached(where, bp) {
  const w = play.world;
  const geo = play.geo;
  if (where === 'hand') return true;
  if (where === 'seam') return seamRow(bp) <= w.H + w.G + 40; // just inside the near screen's top edge
  if (where === 'seamfar') return seamRow(bp) <= w.H - 40; // just inside the far screen's bottom edge
  if (where === 'hop') return bp.p[1] >= geo.hop.y0 + 0.05;
  if (where === 'drop') return bp.st === 'board' || bp.st === 'drop' || bp.p[1] > geo.board.origin[1] + 0.35; // on the board, on its way to a ring
  return false;
}
/** Both tabs frozen, a ball rolled by this tab (it must be this tab's turn), and the clock stepped to `where`. */
function shot(where, speed = 3.3, aimDeg = 0) {
  if (!play) return false;
  post({ from: mode, dev: 'freeze' });
  play.pause(true);
  if (!play.testRoll({ speed, aimDeg })) return false;
  for (let i = 0; i < 1500; i++) {
    play.stepPaused(8);
    const bp = play.table.ballPose();
    if (bp && bp.live && reached(where, bp)) break;
  }
  post({ from: mode, dev: 'settle' }); // the other tab runs its display up to what it has heard
  return true;
}

const h = {
  play: null,
  booth,
  audio,
  get table() {
    return play && play.table;
  },
  roll(speed, aimDeg = 0, spin = 0, x = 0) {
    return play && play.testRoll({ speed, aimDeg, spin, x });
  },
  shot,
  unfreeze() {
    if (play) play.pause(false);
    post({ from: mode, dev: 'unfreeze' });
  },
  timing(reset = true) {
    const a = frameTimes.slice().sort((x, y) => x - y);
    const n = a.length;
    const out = n ? { n, median: +a[n >> 1].toFixed(2), p95: +a[Math.floor(n * 0.95)].toFixed(2), worst: +a[n - 1].toFixed(2) } : { n: 0 };
    if (reset) frameTimes.length = 0;
    return out;
  },
  sent: sentLog,
  get errors() {
    return window.__skErrors;
  },
  stop() {
    cancelAnimationFrame(raf);
    clearInterval(timer);
    if (play) play.dispose();
    play = null;
    h.play = null;
  },
};
window.__h = h;

function btn(label, fn) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    fn();
  });
  bar.append(b);
}
btn('Roll a 40', () => play && play.testRoll({ speed: 3.3, aimDeg: 0 }));
btn('Roll a 100', () => play && play.testRoll({ speed: 4.6, aimDeg: 4.6 }));
btn('Roll soft', () => play && play.testRoll({ speed: 1.8, aimDeg: 0 }));
btn('View', () => play && play.cycleView());
btn('Scene', () => play && toast(play.setLook(play.look ? 0 : 1)));
btn('New game', () => play && play.restart());
btn('Seam on/off', () => play && mode === 'host' && play.setCalib(!play.calibOn));
btn('Unfreeze', () => h.unfreeze());

// the guest says hello until the host answers with its cfg; the host starts when it hears the guest
measure();
if (mode === 'host') {
  startRunner({ W: cw, H: ch, G: gapPx() });
  send({ t: 'hello' });
  setInterval(() => !peer && send({ t: 'hello' }), 1000);
} else {
  const hi = setInterval(() => {
    if (play) clearInterval(hi);
    else send({ t: 'hello' });
  }, 700);
  send({ t: 'hello' });
}
document.title = `Skee Ball 3D, ${mode}`;
