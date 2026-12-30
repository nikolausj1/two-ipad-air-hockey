// Skee Ball in 3D, full screen without the lobby: starts the real runner (games/skee3d/play.js) with the
// options main.js's startRunner builds: the shell's canvas, the real audio object and the real tickets
// booth (one iPad, alone). For checking before the 3D machine is behind the switch.
// URL options:
//   ?bare=1       no dev buttons (what a player sees)
//   ?status=1     a status line (stage, score, view, fps)
//   ?view=stand|top|ball   the view to start in (saved like the player's choice)
//   ?seed=<n>     the sim's seed
//   ?look=0|1     the scene: Classic or Cosmic (the buttons change it mid-game)
//   ?<tuning key>=<number>  any key of TUNING laid over the saved tuning, not saved
// Console: window.__h = { play, restart(), dispose(), roll(speed, aimDeg, spin, x), views, ... };
// play.testRoll({ speed, aimDeg, spin }) rolls a ball without a finger.
// See docs/rec-room/CONTRACT-skee3d.md section 7.

import { createPlay, VIEW_KEY } from '../games/skee3d/play.js';
import { TUNING } from '../games/skee3d/tuning.js';
import { createAudio } from '../audio.js';
import { createBooth } from '../tickets/booth.js';

const qs = new URLSearchParams(location.search);
const canvas = document.getElementById('lane');
const ctx = canvas.getContext('2d');
const toastEl = document.getElementById('toast');
const bar = document.getElementById('dev-bar');
const audio = createAudio();
const booth = createBooth({ audio });
if (qs.get('bare') === '1') document.body.classList.add('bare');
if (qs.get('status') === '1') document.body.classList.add('dev-status');
if (['stand', 'top', 'ball'].includes(qs.get('view'))) {
  try {
    localStorage.setItem(VIEW_KEY, JSON.stringify(qs.get('view')));
  } catch {
    /* private mode */
  }
}

// iOS starts audio only inside a touch (as main.js does).
for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
  document.addEventListener(type, () => audio.unlock(), { capture: true, passive: true });
}

const overrides = {};
for (const k of Object.keys(TUNING)) {
  if (!qs.has(k)) continue;
  const v = Number(qs.get(k));
  if (Number.isFinite(v)) overrides[k] = v;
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

let play = null;
let raf = 0;
let timer = 0;
let blocked = false;
let frames = 0, fpsT = 0, fps = 0;
const slow = []; // frames over 40 ms, with what was going on
const frameTimes = []; // wall ms between frames, for the checks
let lastFrameAt = 0;
const statusEl = document.getElementById('dev-status');

function startRunner() {
  if (play) play.dispose();
  play = null;
  measure();
  booth.setPlayers('one');
  booth.show(true);
  play = createPlay({
    tickets: booth,
    canvas,
    ctx,
    cw,
    ch,
    dpr,
    onLeave: () => toast('Leave (the lobby would show the games here).'),
    mode: 'solo',
    send: () => false,
    rtt: () => null,
    peerPresent: () => false,
    onNotice: (t) => toast(t),
    audio,
    bot: null,
    look: Number(qs.get('look')) || 0,
    pass: false,
    tuningOverrides: overrides,
    seed: qs.has('seed') ? Number(qs.get('seed')) : undefined,
  });
  h.play = play;
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(frame);
  clearInterval(timer);
  timer = setInterval(backgroundTick, 250);
  lastFrameAt = 0;
}

function frame(now) {
  if (!play) return;
  raf = requestAnimationFrame(frame);
  if (lastFrameAt) {
    frameTimes.push(now - lastFrameAt);
    if (now - lastFrameAt > 40 && slow.length < 200) slow.push({ at: Math.round(now), ms: Math.round(now - lastFrameAt), stage: play.stage, glide: +play.glide.toFixed(2) });
  }
  if (frameTimes.length > 4000) frameTimes.splice(0, frameTimes.length - 4000);
  lastFrameAt = now;
  play.frame(now, blocked);
  frames++;
  if (now - fpsT > 1000) {
    fps = Math.round((frames * 1000) / (now - fpsT || 1));
    frames = 0;
    fpsT = now;
    if (document.body.classList.contains('dev-status')) {
      const g = play.game;
      statusEl.textContent = `${play.stage}  view ${play.viewKind}  score ${g.score}  left ${g.left}  run ${g.run}  ${fps} fps`;
    }
  }
}

function backgroundTick() {
  if (!play) return;
  const now = performance.now();
  if (now - play.lastTick > 200) play.backgroundTick(now);
}

let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const w0 = cw, h0 = ch;
    measure();
    if (play && (cw !== w0 || ch !== h0)) play.resize(cw, ch, dpr);
  }, 150);
});

// the canned launches (straight rolls from the hand; tools/recroom-skee3d-test.mjs proves them)
const CANNED = { 40: { speed: 3.3, aimDeg: 0 }, 100: { speed: 4.6, aimDeg: 4.6 }, '100l': { speed: 4.6, aimDeg: -4.6 }, 10: { speed: 3.0, aimDeg: 3 }, soft: { speed: 1.8, aimDeg: 0 } };

const h = {
  play: null,
  booth,
  audio,
  restartRunner: startRunner,
  roll(speed, aimDeg = 0, spin = 0, x = 0) {
    return play && play.testRoll({ speed, aimDeg, spin, x });
  },
  canned: CANNED,
  block(on) {
    blocked = !!on;
  },
  /** Frame-time numbers since the last call: { n, median, p95, worst } in ms. */
  timing(reset = true) {
    const a = frameTimes.slice().sort((x, y) => x - y);
    const n = a.length;
    const out = n ? { n, median: +a[n >> 1].toFixed(2), p95: +a[Math.floor(n * 0.95)].toFixed(2), worst: +a[n - 1].toFixed(2) } : { n: 0 };
    if (reset) frameTimes.length = 0;
    return out;
  },
  slow,
  stop() {
    cancelAnimationFrame(raf);
    clearInterval(timer);
    if (play) play.dispose();
    play = null;
    h.play = null;
  },
  get errors() {
    return window.__skErrors;
  },
};
window.__h = h;

// ---- the buttons -----------------------------------------------------------------------------
function btn(label, fn) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    fn();
  });
  bar.append(b);
  return b;
}
btn('New game', () => (play ? play.restart() : startRunner()));
btn('Dispose', () => h.stop());
btn('Start', () => !play && startRunner());
for (const v of ['stand', 'top', 'ball']) btn(v, () => play && play.setViewKind(v));
btn('Scene', () => play && toast(play.setLook(play.look ? 0 : 1)));
btn('Roll a 40', () => play && play.testRoll(CANNED[40]));
btn('Roll a 100', () => play && play.testRoll(CANNED[100]));
btn('Roll soft', () => play && play.testRoll(CANNED.soft));
btn('Skip replay', () => play && play.skipReplay());

startRunner();
document.title = 'Skee Ball 3D';
