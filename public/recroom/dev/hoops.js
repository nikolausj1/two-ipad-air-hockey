// Hoops, full screen without the lobby: starts the real runner (games/hoops/play.js) with the
// options main.js's startRunner builds: the shell's canvas, the real audio object and the real
// tickets booth (one iPad, alone). For checking before the game is on the picker.
// URL options:
//   ?auto=1        a robot drops the coin and shoots through the real input path (pointer events
//                  on the machine's canvas: down on a ball, a flick up, up); &err=0.06 its scatter
//   ?skipcoin=1    the coin goes in by itself
//   &again=1 (guest) / &norestart=1   whether the robots press Play again at the result (two iPads)
//   ?look=0|1|2    the scene: Classic, Retro, Cosmic (a guest takes the host's). __hp.play.setLook(i) changes it live.
//   ?style=0|1|2   two iPads: Own hoop, Flat (the default), One view (a guest takes the host's). __hp.play.setStyle(i) changes it live.
//   ?ff=<s>        run the game forward this many seconds before the first picture (screenshots); &ffdraw=<s> plays on with frames
//   ?status=1      a status line (stage, tick, score, fps)
//   ?<tuning key>=<number>  any key of TUNING laid over the saved tuning, not saved (?roundS=10)
//   Two iPads (see dev/hoops-duo.html, which puts two of these head to toe):
//   ?mode=host|guest&link=bc   the other iPad is another page of this browser (a BroadcastChannel)
//       &chan=<name>   the channel (default hoops-duo)   &lat=<ms>  a delay added each way (default 0)
//       &gap=<px>      the host's seam gap (default 83)
//   The guest is built the way main.js builds one: it asks (`sync`), the host answers with `cfg` and
//   `state`, and the guest's runner is made from the `cfg`, then given the `state` (applyState).
//   A frame of the duo page is told to cut or restore the link by postMessage ({ t: 'dev-link', up }).
// Console: __hp.play (the runner), __hp.restartRunner() (dispose and start again), __hp.robot(on);
//   __h (two iPads): play, table, link, shoot(n), robot, cut(on), counts and the log of what happened.
// See docs/rec-room/CONTRACT-hoops.md sections 9, 20 and 24.

import { createPlay } from '../games/hoops/play.js';
import { TUNING } from '../games/hoops/tuning.js';
import { launch } from '../games/hoops/throw.js';
import { createAudio } from '../audio.js';
import { createBooth } from '../tickets/booth.js';

const qs = new URLSearchParams(location.search);
const MODE = qs.get('mode') === 'host' || qs.get('mode') === 'guest' ? qs.get('mode') : 'solo';
const DUO = MODE !== 'solo';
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
let guestCfg = null; // two iPads, a guest: the host's `cfg` message the runner is built from
let timer = 0;
let blocked = false; // ?block: the shell's "a menu is open"

function startRunner() {
  if (play) play.dispose();
  play = null;
  measure();
  booth.setPlayers(DUO ? 'duo' : 'one');
  if (DUO) booth.setPlaying(true);
  booth.show(true);
  play = createPlay({
    tickets: booth,
    canvas,
    ctx,
    cw,
    ch,
    dpr,
    onLeave: () => toast('Change game (the lobby would show the games here).'),
    mode: MODE,
    cfg: DUO ? (MODE === 'guest' ? { W: guestCfg.W, H: guestCfg.H, G: guestCfg.G } : { W: cw, H: ch, G: Number(qs.get('gap')) || 83 }) : undefined,
    tuning: MODE === 'guest' ? guestCfg.tuning : undefined,
    // the scene: a guest's is the host's `cfg.look`; otherwise ?look=0|1|2 (default: the saved one)
    look: MODE === 'guest' ? guestCfg.look : qs.has('look') ? Number(qs.get('look')) : undefined,
    // the style (two iPads): a guest's is the host's `cfg.style`; otherwise ?style=0|1|2 (default: the saved one, else Flat)
    style: DUO ? (MODE === 'guest' ? guestCfg.style : qs.has('style') ? Number(qs.get('style')) : undefined) : undefined,
    send: DUO ? link.send : () => false,
    rtt: DUO ? () => link.rtt : () => null,
    peerPresent: DUO ? () => link.present : () => false,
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
  if (DUO) window.__h.play = play;
  if (qs.get('skipcoin') === '1') play.coin();
  // ?ff=<seconds>: run the game forward without drawing (the hidden-tab path), the robot playing, so a
  // screenshot can show the end of a round (&roundS=10 &norestart=1 &ff=15 shows the front)
  const ff = Number(qs.get('ff')) || 0;
  if (ff > 0 && !DUO) {
    let t = performance.now();
    const end = t + ff * 1000;
    while (t < end) {
      t += 1000 / 60;
      play.backgroundTick(t);
      if (robotOn) robotTick(t);
    }
    // ?ffdraw=<s> then plays this many more seconds with real frames (the over card and the glide to the front need them)
    const drawEnd = t + (Number(qs.get('ffdraw')) || 0) * 1000;
    while (t < drawEnd) {
      t += 1000 / 30;
      play.frame(t, false);
      if (robotOn) robotTick(t);
    }
    tOff = t - performance.now();
    play.hud.countdown(''); // (the 3-2-1's own timer never ran)
  }
  if (MODE === 'host') play.sync(); // as main.js does for a host (nobody is there yet: it only builds the first `cfg`)
}

let frames = 0, fpsT = 0, fps = 0;
const statusEl = document.getElementById('dev-status');
let tOff = 0; // ?ff=: the page's clock runs this far ahead of the real one
function frame(now0) {
  if (!play) return;
  raf = requestAnimationFrame(frame);
  const now = now0 + tOff;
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
      document.title = statusEl.textContent + (play.overShown ? '  result' : ''); // (headless runs read it with --dump-dom)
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
// Two iPads: the link. The other iPad is another page of this browser on the same BroadcastChannel (the
// duo page puts two of these in iframes, or open two tabs). It stands in for main.js's transport:
// `send`, `rtt`, `peerPresent`, the peer's 'joined' / 'left' / 'rejoined', the `sync` a new guest sends,
// and the `tix` messages the booth's lock uses (CONTRACT.md 39.3).

const CHAN = qs.get('chan') || 'hoops-duo';
const LAT = Math.max(0, Number(qs.get('lat')) || 0);
const BOOT = Math.random().toString(36).slice(2);
const HEARD_MS = 1500; // nothing heard from the other iPad for this long: it has dropped
const link = {
  up: true, // false: cut by the duo page
  present: false,
  rtt: 4 + 2 * LAT,
  sent: 0,
  got: 0,
  dropped: 0,
  bytes: 0,
  seen: false, // the other iPad has been here before
  log: [],
  send(msg) {
    if (!DUO || !link.up) {
      link.dropped++;
      return false;
    }
    link.sent++;
    const pkt = { from: MODE, boot: BOOT, msg };
    link.bytes += JSON.stringify(msg).length;
    if (LAT > 0) setTimeout(() => chan.postMessage(pkt), LAT);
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
let lastStateMsg = null; // a guest: the `state` that came before its runner was built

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
  if (play) play.onPeer(ev);
}

/** The other iPad was reloaded (a new boot id): to this iPad it left and came back. */
function peerRestarted() {
  setPresent(false);
  if (MODE === 'guest' && play) {
    // the host's page is new: a guest is built again from its `cfg` (main.js's `game` message)
    window.__hp.stop();
    lastStateMsg = null;
    guestCfg = null;
    note('guest runner dropped: the host reloaded');
  }
}

function onLinkMessage(msg) {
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
        if (lastStateMsg) play.applyState(lastStateMsg);
        lastStateMsg = null;
        return;
      }
      break;
    case 'state':
      if (MODE === 'guest' && !play) {
        lastStateMsg = msg;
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
    if (peerBoot !== null && d.boot !== peerBoot) peerRestarted();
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
    // a guest without a runner keeps asking the host for the world (main.js: `sync`)
    if (MODE === 'guest' && !play && link.present && link.up) link.send({ t: 'sync' });
  }, 300);
  chan.postMessage({ from: MODE, boot: BOOT, ctl: 'hb' });
  addEventListener('pagehide', () => chan.postMessage({ from: MODE, boot: BOOT, ctl: 'bye' }));
  // the duo page cuts and restores the link, and drives the robots
  addEventListener('message', (ev) => {
    const d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.t === 'dev-link') {
      link.up = !!d.up;
      note(link.up ? 'link restored' : 'link cut');
      if (!link.up) setPresent(false);
      else chan.postMessage({ from: MODE, boot: BOOT, ctl: 'hb' });
    } else if (d.t === 'dev-shooting') window.__h.shooting(!!d.on);
  });
}

// ---------------------------------------------------------------------------------------------
// The robot: real pointer events on the machine's canvas.

let robotOn = qs.get('auto') === '1' || qs.get('auto') === 'hook';
let robotHook = qs.get('auto') === 'hook'; // shots through the table's own methods, not pointer events
let shootingOn = true; // the duo page's "force a tie" stops the shooters
const robotErr = Number(qs.get('err') || 0.05);
let robot = null; // { pid, t0, x, y, vx, vy, n }
let robotNext = 0;
let seed = MODE === 'guest' ? 11 : 7; // the two iPads' shooters differ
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

const HOOK_SHOTS = [[1.0, 0], [1.01, 0.012], [0.985, -0.01], [1.045, 0], [0.93, 0], [0.995, 0.004], [1.07, 0.02], [1.0, -0.006], [0.965, 0.01], [1.12, -0.01]];
let hookN = 0;
/** One shot without a finger: a ball taken and sent through the runner's table (the real machine path). */
function hookShot(power, aim) {
  const t = play.table || null;
  const ctl = t || play;
  const m = t ? t.own : null;
  if (!m || !m.canGrab) return false;
  const ids = m.sim.grabbable();
  if (!ids.length) return false;
  const id = ids[Math.min(ids.length - 1, (rnd() * ids.length) | 0)];
  const hand = { x: (rnd() - 0.5) * 0.32, y: 0.12 + rnd() * 0.06 };
  if (!ctl.grab(id)) return false;
  ctl.hold(id, hand.x, hand.y, play.sim.geo.handZ);
  const p = power != null ? [power, aim || 0] : HOOK_SHOTS[hookN++ % HOOK_SHOTS.length];
  return ctl.shoot(id, launch({ x: hand.x, y: hand.y, power: p[0], aim: p[1] }, play.sim.geo, play.tuning)) === 'shot';
}

function robotTick(now) {
  if (play.stage === 'attract' && !play.overShown && now > robotNext) {
    play.hud.insertCoin();
    robotNext = now + 1000;
    return;
  }
  if (play.overShown && now > robotNext) {
    robotNext = now + 4000;
    // two iPads: the host's robot presses Play again once the lock lets go (the guest's only with &again=1)
    if (qs.get('norestart') === '1') robotNext = now + 1500; // &norestart=1: the result stays (the tests look at it)
    else if (!DUO || ((MODE === 'host' || qs.get('again') === '1') && !play.locked)) setTimeout(() => play && play.overShown && !play.locked && play.restart(), 2500);
    else robotNext = now + 1500;
    return;
  }
  if (DUO && (!shootingOn || play.soloShown)) return;
  if (robotHook) {
    if (now >= robotNext && play.stage === 'play') {
      hookShot();
      robotNext = now + 650 + rnd() * 500;
    }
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

window.__h = {
  mode: MODE,
  play: null,
  link,
  note,
  get table() {
    return play && play.table;
  },
  shoot: (power, aim) => hookShot(power, aim),
  shooting(on) {
    shootingOn = !!on;
  },
  hook(on) {
    robotHook = !!on;
  },
  errors: () => window.__hpErrors,
  /** The tickets on this iPad's strip are torn off (the paper's own collect()). */
  tear: () => (play && play.strip && play.strip.collect ? play.strip.collect() : false),
  state() {
    if (!play) return null;
    const t = play.table;
    const g = play.game;
    return {
      mode: MODE, phase: t && t.phase, epoch: t && t.epoch, part: t && t.part, stage: play.stage, linked: t && t.linked,
      score: g.score, shots: g.shots, over: play.overShown, solo: play.soloShown, locked: play.locked, glide: play.glide,
      result: t && t.result, tick: play.sim.tick, far: t && { stage: t.far.stage, score: t.far.round.score }, errs: window.__hpErrors.length,
    };
  },
};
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
if (MODE !== 'guest') startRunner(); // a guest is built from the host's `cfg`
document.title = MODE === 'solo' ? 'Hoops' : `Hoops (${MODE})`;
