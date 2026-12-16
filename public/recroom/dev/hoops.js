// Hoops, full screen without the lobby: starts the real runner (games/hoops/play.js) with the
// options main.js's startRunner builds: the shell's canvas, the real audio object and the real
// tickets booth (one iPad, alone). For checking before the game is on the picker.
// URL options:
//   ?auto=1        a robot drops the coin and shoots through the real input path (pointer events
//                  on the machine's canvas: down on a ball, a flick up, up); &err=0.06 its scatter
//   ?skipcoin=1    the coin goes in by itself
//   ?status=1      a status line (stage, tick, score, fps)
//   ?<tuning key>=<number>  any key of TUNING laid over the saved tuning, not saved (?roundS=10)
// Console: __hp.play (the runner), __hp.restartRunner() (dispose and start again), __hp.robot(on).
// See docs/rec-room/CONTRACT-hoops.md section 9.

import { createPlay } from '../games/hoops/play.js';
import { TUNING } from '../games/hoops/tuning.js';
import { createAudio } from '../audio.js';
import { createBooth } from '../tickets/booth.js';

const qs = new URLSearchParams(location.search);
const canvas = document.getElementById('lane');
const ctx = canvas.getContext('2d');
const toastEl = document.getElementById('toast');
const audio = createAudio();
const booth = createBooth({ audio });
if (qs.get('status') === '1') document.body.classList.add('dev-status');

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
let blocked = false; // ?block: the shell's "a menu is open"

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
    onLeave: () => toast('Change game (the lobby would show the games here).'),
    mode: 'solo',
    send: () => false,
    rtt: () => null,
    peerPresent: () => false,
    onNotice: (t) => toast(t),
    audio,
    bot: null,
    pass: false,
    tuningOverrides: overrides,
  });
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(frame);
  clearInterval(timer);
  timer = setInterval(backgroundTick, 250);
  window.__hp.play = play;
  if (qs.get('skipcoin') === '1') play.coin();
}

let frames = 0, fpsT = 0, fps = 0;
const statusEl = document.getElementById('dev-status');
function frame(now) {
  if (!play) return;
  raf = requestAnimationFrame(frame);
  play.frame(now, blocked);
  if (robotOn) robotTick(now);
  frames++;
  if (now - fpsT > 1000) {
    fps = Math.round((frames * 1000) / (now - fpsT || 1));
    frames = 0;
    fpsT = now;
    if (document.body.classList.contains('dev-status')) {
      const g = play.game;
      statusEl.textContent = `${play.stage}  tick ${play.sim.tick}  score ${g.score}  ${g.baskets}/${g.shots}  ${fps} fps`;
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
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && play) play.resync();
});

// ---------------------------------------------------------------------------------------------
// The robot: real pointer events on the machine's canvas.

let robotOn = qs.get('auto') === '1';
const robotErr = Number(qs.get('err') || 0.05);
let robot = null; // { pid, t0, x, y, vx, vy, n }
let robotNext = 0;
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const gauss = () => {
  let s = 0;
  for (let i = 0; i < 4; i++) s += rnd();
  return (s - 2) * 1.73;
};

function send(type, x, y, pid) {
  const el = play.canvasGL;
  el.dispatchEvent(new PointerEvent(type, { pointerId: pid, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, bubbles: true, cancelable: true, buttons: type === 'pointerup' ? 0 : 1 }));
}

function robotTick(now) {
  if (play.stage === 'attract' && !play.overShown && now > robotNext) {
    play.hud.insertCoin();
    robotNext = now + 1000;
    return;
  }
  if (play.overShown && now > robotNext) {
    robotNext = now + 4000;
    setTimeout(() => play && play.overShown && play.restart(), 2500);
    return;
  }
  if (robot) {
    const dt = now - robot.t0;
    const x = robot.x + (robot.vx * dt) / 1000;
    const y = robot.y + (robot.vy * dt) / 1000;
    if (dt >= 110) {
      send('pointermove', x, y, robot.pid);
      send('pointerup', x, y, robot.pid);
      robot = null;
      robotNext = now + 250 + rnd() * 400;
    } else if (dt > 0) send('pointermove', x, y, robot.pid);
    return;
  }
  if (now < robotNext || play.stage !== 'play') return;
  const ids = play.sim.grabbable();
  if (!ids.length) return;
  const pick = ids[Math.min(ids.length - 1, (rnd() * ids.length) | 0)];
  const b = play.sim.balls.find((q) => q.id === pick);
  const p = play.toScreen(b.x, b.y, b.z);
  const t = play.tuning;
  const L = play.lane.L * play.lane.scale; // the picture's height on screen
  const fs = (play.cam && play.cam.flickScale) || 1; // a tall screen wants a faster flick (38.2)
  const speed = ((t.powerSpeed * L * fs) / t.flickGain) * (1 + gauss() * robotErr);
  const ang = gauss() * robotErr * 0.5; // radians off straight up
  robot = { pid: 40 + ((rnd() * 1000) | 0), t0: now, x: p.x, y: p.y, vx: Math.sin(ang) * speed, vy: -Math.cos(ang) * speed };
  send('pointerdown', p.x, p.y, robot.pid);
  robot.t0 = now + 1; // the first move a frame later
}

window.__hp = {
  play: null,
  booth,
  audio,
  restartRunner: startRunner,
  robot(on) {
    robotOn = !!on;
  },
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
startRunner();
document.title = 'Hoops';
