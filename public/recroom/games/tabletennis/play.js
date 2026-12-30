// Ping Pong in Rec Room: the runner. It takes the fingers, runs the match (sim.js), draws it (view.js),
// makes the sounds, says the words, prints the tickets and keeps two devices in step (link.js).
// See docs/rec-room/CONTRACT-tabletennis.md section 6.
//
// Three ways to play:
//   duo   two devices (`o.mode` 'host' | 'guest'): each decides for its own side, see link.js
//   bot   one device against the computer (`o.mode` 'solo'): the host's end is the person
//   pass  one device, two people (`o.mode` 'solo', `o.pass`): each half of the screen is one player's,
//         always seen from above
//
// Messages beside link.js's:
//   cfg   host -> guest  { game: 'tabletennis', W, H, G, tt: { target }, look, cal }  main.js builds the
//                        guest from the first; later ones carry a new scene, seam gap or `cal` (the seam is
//                        being lined up: the match waits and both screens draw the ring)
//   look  guest -> host  a scene, please (the next `cfg` carries it)
//   sync  guest -> host  (main.js forwards it) `cfg` and the whole match again
//
// A menu open on one device pauses the game there when it is played on that device alone. On two devices
// the game goes on, as in Air Hockey: one device cannot stop the other's ball.
//
// The match waits, on both devices, while one of them has no picture (`view.ready`), and after a page was
// hidden until its player touches the screen. A device that cannot draw at all leaves the game.

import { COURT, endOf, other } from './court.js';
import { createBot } from './bot.js';
import { createHud } from './hud.js';
import { createLink } from './link.js';
import { createResult } from './result.js';
import { strike } from './shot.js';
import { createMatch, step } from './sim.js';
import { createSounds } from './sounds.js';
import { createView } from './view.js';
import { NAME } from './name.js';

export const LOOKS = ['Arcade', 'Retro', 'Cosmic'];
export const VIEWS = ['Above', 'Behind'];
const VIEW_KEY = 'recRoom.tabletennis.view'; // this device's own view
const LEVELS = ['easy', 'medium', 'hard', 'impossible'];
const TARGETS = [7, 11, 21];

// ---- the finger ----
// The paddle is where the finger is, exactly. The stroke is measured by the finger's own speed over the
// glass, not by the table's metres: a metre of table is 220 px on a phone and 460 on an iPad, and the same
// flick has to be the same stroke on both.
const PX_PER_MPS = [700, 480]; // CSS px a second that make a stroke of 1 m/s on an iPad, Above and Behind (where
// the table lies away from the eye and the finger has less room). A relaxed swipe is 800 to 1500.
const SMALL = 0.75; // a phone's strokes are shorter: this share of it at most is taken off for a small screen
const FAST = 3; // m/s: from here a faster finger adds less ...
const FAST_GAIN = 0.6; // ... this share, so a wild slap is long now and then and not always
const WINDOW_MS = 45; // the speed is measured over the last samples this long
const KEEP_MS = 160; // and the path is kept this long, for a long frame
const REST_MS = 50; // no sample for this long: the finger rests
const LIFT_PX = 34; // a finger holds the handle: the blade's middle is this far ahead of it (a mouse: 0)
const CHASE = 11.5; // m/s: the paddle sweeps along its path up to this (sim.js calls more a new touch)

const STILL = { vx: 0, vy: 0 };
const SLICE_MS = 17; // a longer frame than this and a half is played in slices

const OVER_MS = 1500; // from the last point to the card
const DIM_MS = 3000; // the menu button fades after this long without a touch
const DARK_MS = 20000; // no picture for this long: this device cannot run the game
const ASLEEP_MS = 1500; // a gap this long between two frames of a rally: the device was asleep
const TAKE_PX = 12; // a second touch takes a free paddle over once it moves this far
const SMOOTH_MS = 90; // Behind: a ball corrected by the other device slides there in this time

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const pick = (list, v, d) => (list.includes(v) ? v : d);
const isLook = (v) => Number.isInteger(v) && v >= 0 && v < LOOKS.length;

const CSS_ID = 'tabletennis-play-styles';
const CSS = `
.tt-stage { position: fixed; inset: 0; z-index: 1; overflow: hidden; background: #0b0c10; touch-action: none; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; -webkit-tap-highlight-color: transparent; }
body.rr-tt #btn-menu { color: #fff; background: rgba(14, 18, 28, 0.58); border: 1px solid rgba(255, 255, 255, 0.22); box-shadow: none; opacity: 1; transition: opacity 0.6s ease; }
body.rr-tt.rr-tt-dim #btn-menu { opacity: 0.45; }
`;

function savedView() {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    return v === '1' ? 1 : v === '0' ? 0 : undefined;
  } catch {
    return undefined;
  }
}

/** The first strokes of a page are slow until the browser has compiled the solver: do some now. */
let warmed = false;
function warmUp() {
  if (warmed) return;
  warmed = true;
  const ball = { x: 0.1, y: 1.6, z: 0.2, vx: 0, vy: 4, vz: 0, wx: 0, wy: 0, wz: 0, live: true };
  for (let i = 0; i < 24; i++) strike(ball, 'host', { vx: 0.2 * (i % 5) - 0.4, vy: -0.15 * i }, { x: 0, y: 0 }, i % 4 === 0);
}

/**
 * One finger on one side's paddle. World positions come through `view.toWorld`. The path of the last moments
 * is kept with its times, so a long frame can play a quick stroke slice by slice instead of losing it.
 */
export function createFinger(side, toWorld, pxPerMps, lengthways = () => 1) {
  const end = endOf(side);
  let id = null;
  let path = []; // { t, px, py, x, y, first }: the newest last
  let liftedAt = Infinity;
  let jumped = true; // the paddle has jumped to the newest touch
  const add = (t, px, py, first) => {
    const w = toWorld(px, py);
    if (!w) return;
    const last = path[path.length - 1];
    if (last && t <= last.t) t = last.t + 0.01;
    path.push({ t, px, py, x: clamp(w.x, -COURT.REACH_X, COURT.REACH_X), y: end * clamp(end * w.y, COURT.REACH_NEAR, COURT.REACH_FAR), first });
    while (path.length > 2 && path[1].t < t - KEEP_MS) path.shift();
  };
  /** The last point of the path at `t` (the newest one for `t` left out). */
  const upTo = (t) => {
    let i = path.length - 1;
    while (i > 0 && path[i].t > t) i--;
    return i;
  };
  /** The stroke at `t`, m/s: zero once the finger rests or lifts (a flick is still seen by the one frame after it). */
  function velocity(t, i) {
    const b = path[i];
    if (t > liftedAt + SLICE_MS || t - b.t > REST_MS || b.first) return STILL;
    let j = i;
    while (j > 0 && !path[j].first && path[j - 1].t >= b.t - WINDOW_MS) j--;
    if (j === i) j--;
    if (j < 0) return STILL;
    const a = path[j];
    // A finger that has just stopped sends nothing more: the time since counts once it is longer than a frame.
    const ms = Math.max(8, b.t - a.t + Math.max(0, t - b.t - 20));
    // The stroke points where the finger went on the glass: a table drawn longer than it is (two devices, Above)
    // has fewer metres under a px along it than across it.
    const dx = b.x - a.x, dy = (b.y - a.y) * lengthways();
    const m = Math.hypot(dx, dy);
    if (m < 1e-5) return STILL;
    let v = ((Math.hypot(b.px - a.px, b.py - a.py) / ms) * 1000) / pxPerMps();
    if (v > FAST) v = FAST + (v - FAST) * FAST_GAIN;
    return { vx: (v * dx) / m, vy: (v * dy) / m };
  }
  return {
    get id() {
      return id;
    },
    down(pid, t, px, py) {
      id = pid;
      liftedAt = Infinity;
      jumped = false;
      add(t, px, py, true);
    },
    move: (t, px, py) => add(t, px, py, false),
    up(t = -Infinity) {
      id = null;
      liftedAt = t;
    },
    /** The view changed under the finger: hold on where it is, but the old path means nothing now. */
    forget() {
      path = path.slice(-1);
      if (path[0]) path[0].first = true;
    },
    /** The paddle sample at `t` for `steps` sim steps, or null while this side was never touched. */
    sample(t, paddle, steps) {
      if (!path.length) return null;
      const i = upTo(t);
      const b = path[i];
      const v = velocity(t, i);
      if (!jumped) {
        jumped = i === path.length - 1 || !path.slice(i + 1).some((p) => p.first);
        return { x: b.x, y: b.y, ...v };
      }
      const dx = b.x - paddle.x;
      const dy = b.y - paddle.y;
      const d = Math.hypot(dx, dy);
      const most = (CHASE * steps) / 240;
      const k = d > most && steps > 0 ? most / d : 1;
      return { x: paddle.x + dx * k, y: paddle.y + dy * k, ...v };
    },
    /** Where the paddle is held, for drawing while the match stands still. */
    get at() {
      const b = path[path.length - 1];
      return b && { x: b.x, y: b.y };
    },
  };
}

/**
 * The touches of each side's player. The first one down holds the paddle; the others do nothing while it does
 * (a palm resting on the glass must not take the paddle away). Once it lifts, the next new touch holds it, or
 * one of the others as soon as it moves: from where it is, as a new touch.
 * @param {Record<string, ReturnType<typeof createFinger>>} fingers by side
 */
export function createHands(fingers) {
  const on = new Map(); // pointer id -> { side, px, py }: where it is; for one that waits, where it last was idle
  const take = (id, h, t, px, py) => {
    on.set(id, { side: h.side, px, py });
    fingers[h.side].down(id, t, px, py);
  };
  return {
    down(id, side, t, px, py) {
      if (fingers[side].id === null) take(id, { side }, t, px, py);
      else on.set(id, { side, px, py });
    },
    move(id, t, px, py) {
      const h = on.get(id);
      if (!h) return;
      const f = fingers[h.side];
      if (f.id === id) f.move(t, px, py);
      else if (f.id === null && Math.hypot(px - h.px, py - h.py) >= TAKE_PX) take(id, h, t, px, py);
      else if (f.id !== null) Object.assign(h, { px, py });
    },
    up(id, t) {
      const h = on.get(id);
      on.delete(id);
      if (h && fingers[h.side].id === id) fingers[h.side].up(t);
    },
    /** All let go: a finger still on the glass has to be put down anew. */
    clear() {
      on.clear();
      for (const f of Object.values(fingers)) f.up();
    },
  };
}

/** In place of a view that could not be made: no picture, ever. */
const noView = (why) => ({
  ready: false,
  failed: why,
  layout: null,
  ...Object.fromEntries(['resize', 'draw', 'event', 'setView', 'setLook', 'setGap', 'destroy'].map((k) => [k, () => {}])),
  toWorld: () => null,
  toScreen: () => ({ x: 0, y: 0 }),
  boardRects: () => [],
});

/**
 * @param {object} o the options main.js's startRunner builds: canvas, mode, cfg, send, rtt, peerPresent,
 *   onNotice, onLeave, audio, tickets, pass, look; and this game's own `tt: { target, level }` and `view`
 */
export function createPlay(o) {
  const mode = o.mode === 'host' || o.mode === 'guest' ? o.mode : 'solo';
  const duo = mode !== 'solo';
  const kind = duo ? 'duo' : o.pass ? 'pass' : 'bot';
  const me = mode === 'guest' ? 'guest' : 'host';
  const mine = kind === 'pass' ? ['host', 'guest'] : [me];
  const tt = o.tt && typeof o.tt === 'object' ? o.tt : {};
  const target = pick(TARGETS, Number(tt.target), 11);
  const level = pick(LEVELS, tt.level, pick(LEVELS, o.bot, 'medium'));
  const send = duo && typeof o.send === 'function' ? o.send : () => false;
  const notice = (text) => typeof o.onNotice === 'function' && o.onNotice(text);
  const rtt = () => (typeof o.rtt === 'function' ? o.rtt() : null);

  const world = { W: 0, H: 0, G: 0, ...(o.cfg || {}) }; // two devices: the host's screen and the seam, CSS px
  let look = isLook(o.look) ? o.look : 0;
  let viewI = kind === 'pass' ? 0 : pick([0, 1], o.view, pick([0, 1], o.style, savedView() ?? 0));
  let cal = !!(o.cfg && o.cfg.cal); // the seam is being lined up

  let disposed = false;
  let menuOpen = false;
  let lastFrame = 0;
  let lastTick = 0;
  let up = false; // the picture is there
  let dark = 0; // ms of frames without one
  let quitting = 0;
  let away = document.visibilityState === 'hidden'; // the page was hidden, and its player has not touched it since
  let overAt = 0;
  let overShown = false;
  let slide = null; // Behind: { x, y, z, t0 } a correction still being smoothed out

  if (!document.getElementById(CSS_ID)) {
    const st = document.createElement('style');
    st.id = CSS_ID;
    st.textContent = CSS;
    document.head.append(st);
  }
  document.body.classList.add('rr-tt');
  const stage = document.createElement('div');
  stage.className = 'tt-stage';
  if (o.canvas && o.canvas.parentNode) o.canvas.after(stage);
  else document.body.prepend(stage);

  let view;
  try {
    view = (o.createView || createView)(stage, { role: duo ? me : 'solo', pov: me, view: shownView(), look, gapPx: duo ? world.G : 0, floor: kind === 'bot' ? 'near' : 'both' });
  } catch (err) {
    console.error(err);
    view = noView(String((err && err.message) || err)); // no WebGL2 here: the first frame leaves the game
  }
  warmUp();
  const sounds = createSounds(o.audio);
  const hud = createHud({ kind, me });
  hud.setLook(look);
  const result = createResult({ tickets: o.tickets || null, kind, onAgain: () => restart(), onLeave: () => typeof o.onLeave === 'function' && o.onLeave() });

  // ---- the match ----
  const link = duo ? createLink({ side: me, target, send, rtt }) : null;
  let local = duo ? null : createMatch({ target });
  let bot = null;
  const newBot = () => {
    bot = kind === 'bot' ? createBot({ side: 'guest', level, seed: (Math.random() * 2 ** 32) >>> 0 }) : null;
  };
  newBot();
  const match = () => (duo ? link.state : local);
  if (duo) {
    link.setStopped(cal);
    link.peer(typeof o.peerPresent === 'function' ? !!o.peerPresent() : false, performance.now());
  }

  /** The seam is lined up from above, whatever this device's view is. */
  function shownView() {
    return cal ? 0 : viewI;
  }

  /** The view on the screen: a new one is worked out while the old one, and its maps, stay. */
  const seenView = () => (view.layout ? view.layout.view : shownView());

  // ---- fingers ----
  const pxPerMps = () => PX_PER_MPS[seenView()] * clamp(Math.min(window.innerWidth, window.innerHeight) / 820, SMALL, 1.15);
  const lift = {}; // pointer id -> px the paddle is ahead of the finger, up the screen
  const fingers = {};
  for (const side of mine) fingers[side] = createFinger(side, (px, py) => view.toWorld(px, py), pxPerMps, () => (view.layout && view.layout.ky) || 1);
  const hands = createHands(fingers);
  const evTime = (e, now) => (Number.isFinite(e.timeStamp) && Math.abs(e.timeStamp - now) < 1000 ? e.timeStamp : now);

  function onDown(e) {
    wakeMenuBtn();
    if (menuOpen || disposed || overShown) return;
    e.preventDefault();
    setAway(false);
    const side = kind === 'pass' && e.clientY <= stage.clientHeight / 2 ? 'guest' : me;
    try {
      stage.setPointerCapture(e.pointerId);
    } catch {
      /* a made-up pointer (tests) */
    }
    lift[e.pointerId] = (e.pointerType === 'mouse' ? 0 : LIFT_PX) * (side === me ? 1 : -1);
    hands.down(e.pointerId, side, evTime(e, performance.now()), e.clientX, e.clientY - lift[e.pointerId]);
  }
  function onMove(e) {
    if (!(e.pointerId in lift)) return;
    const now = performance.now();
    const all = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    for (const c of all.length ? all : [e]) hands.move(e.pointerId, evTime(c, now), c.clientX, c.clientY - lift[e.pointerId]);
  }
  function onUp(e) {
    hands.up(e.pointerId, evTime(e, performance.now()));
    delete lift[e.pointerId];
  }
  const letGo = () => hands.clear();

  // ---- no picture, nobody there ----
  function setAway(on) {
    if (away === on) return;
    away = on;
    if (on) letGo();
    if (duo) link.setAway(on, performance.now());
  }
  const onHide = () => document.visibilityState === 'hidden' && setAway(true);
  /** The app is in front again (ios/ sends this): it may have been covered without the page being hidden. */
  const onFront = () => up && !overShown && setAway(true);
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('recroomactive', onFront);
  if (duo) link.setAway(away);

  /** Is there a picture on the screen? Asked before anything may move the match. */
  function seePicture() {
    const now = !!view.ready && !view.failed;
    if (now === up) return;
    up = now;
    if (duo) link.setReady(up, performance.now());
  }
  /** This device cannot show the game: out, as the card's Change game does (two devices: both to the room). */
  function quit() {
    if (quitting) return;
    if (view.failed) console.error('tabletennis view:', view.failed);
    quitting = setTimeout(() => {
      if (disposed) return;
      if (typeof o.onLeave === 'function') o.onLeave();
      notice(`${NAME} cannot run on this device.`); // after it: leaving clears the last notice
    }, 0);
  }
  const noMenu = (e) => e.preventDefault();
  const listeners = [['pointerdown', onDown], ['pointermove', onMove], ['pointerup', onUp], ['pointercancel', onUp], ['lostpointercapture', onUp], ['contextmenu', noMenu]];
  for (const [type, fn] of listeners) stage.addEventListener(type, fn);

  let dimTimer = 0;
  function wakeMenuBtn() {
    document.body.classList.remove('rr-tt-dim');
    clearTimeout(dimTimer);
    dimTimer = setTimeout(() => !disposed && !menuOpen && document.body.classList.add('rr-tt-dim'), DIM_MS);
  }
  wakeMenuBtn();

  // ---- what happened ----
  const near = (side) => (kind === 'pass' || side === me ? 1 : 0.5); // the far end sounds farther away
  function tell(evs) {
    for (const ev of evs) {
      view.event(ev, performance.now());
      switch (ev.k) {
        case 'hit':
          sounds.paddle(ev.speed, near(ev.side));
          break;
        case 'bounce':
          sounds.table(ev.speed, near(ev.half));
          break;
        case 'net':
          sounds.net(ev.speed);
          break;
        case 'floor':
          sounds.floor(ev.speed, near(ev.y * endOf(me) > 0 ? me : other(me)) * 0.8);
          break;
        case 'point':
          if (!match().winner) sounds.point(kind === 'pass' ? 'any' : ev.to === me ? 'won' : 'lost');
          break;
        case 'over':
          sounds.match(kind === 'pass' || ev.winner === me ? 'won' : 'lost');
          break;
        case 'new':
          overAt = 0;
          break;
        default:
      }
    }
  }

  /** What the other device said, played out here. Behind, the ball slides to its new place. */
  function receive(msg) {
    const now = performance.now();
    seePicture();
    const s = match();
    const was = s.ball.live && s.phase === 'rally' ? { ...shown.ball } : null;
    const evs = link.receive(msg, now);
    if (was && seenView() === 1 && evs.some((e) => e.k === 'hit' && e.side !== me)) {
      const b = match().ball;
      const d = { x: was.x - b.x, y: was.y - b.y, z: was.z - b.z, t0: now };
      slide = Math.hypot(d.x, d.y, d.z) < 0.6 ? d : null;
    }
    tell(evs);
  }

  // ---- a frame ----
  const shown = { ball: {}, paddles: { host: {}, guest: {} } }; // what the view is given: the match, drawn at this very moment
  function compose(now, still) {
    const s = match();
    const keep = { ball: shown.ball, paddles: shown.paddles };
    Object.assign(shown, s, keep);
    Object.assign(shown.ball, s.ball);
    const lead = still ? 0 : s.acc - (duo ? link.debt : 0);
    if (s.ball.live && s.phase !== 'serve') {
      shown.ball.x += s.ball.vx * lead;
      shown.ball.y += s.ball.vy * lead;
      shown.ball.z += s.ball.vz * lead;
    }
    if (slide) {
      const k = 1 - (now - slide.t0) / SMOOTH_MS;
      if (k <= 0 || !s.ball.live) slide = null;
      else {
        shown.ball.x += slide.x * k * k;
        shown.ball.y += slide.y * k * k;
        shown.ball.z += slide.z * k * k;
      }
    }
    for (const side of ['host', 'guest']) {
      Object.assign(shown.paddles[side], s.paddles[side]);
      // While the match stands still the paddle still follows its finger.
      if (still && !menuOpen && fingers[side] && fingers[side].at) Object.assign(shown.paddles[side], fingers[side].at);
    }
  }

  function frameBody(now) {
    const gap = lastFrame ? now - lastFrame : 0;
    const ms = clamp(gap, 0, 100);
    lastFrame = now;
    seePicture();
    dark = up ? 0 : dark + clamp(gap, 0, 1000);
    if (view.failed || dark > DARK_MS) quit();
    if (up && gap > ASLEEP_MS && match().phase === 'rally') setAway(true);
    else if (away && match().phase === 'over' && document.visibilityState !== 'hidden') setAway(false); // only the card is waiting
    const still = duo ? link.held : menuOpen || !up || away;
    const slices = Math.max(1, Math.round(ms / SLICE_MS));
    for (let i = slices - 1; i >= 0; i--) {
      const t = now - (ms * i) / slices;
      const dt = ms / slices / 1000;
      const s = match();
      const steps = Math.floor((s.acc + dt) * 240 + 1e-6);
      const at = (side) => fingers[side].sample(t, s.paddles[side], steps);
      if (duo) tell(link.frame(t, dt, at(me)));
      else if (!still) {
        const input = {};
        for (const side of mine) {
          const p = at(side);
          if (p) input[side] = p;
        }
        if (bot) input.guest = bot.update(s, dt);
        tell(step(s, dt, input));
      }
    }
    compose(now, still);
    view.draw(shown, now);
    settle();
    syncOver(now);
    const wait = away ? 'Paused' : duo && link.why === 'peer' ? 'Waiting for the other player' : '';
    hud.update(match(), { cover: !up, quiet: overShown || cal, wait, sub: away ? 'Touch the screen to play on' : '' });
  }

  /** The card, a moment after the last point; gone when another match begins. */
  function syncOver(now) {
    const s = match();
    if (s.phase !== 'over') overAt = 0;
    else if (!overAt) overAt = now;
    const want = !!overAt && now - overAt > OVER_MS;
    if (want === overShown) return;
    overShown = want;
    if (want) {
      letGo();
      result.show({ score: s.score, winner: s.winner, me, pay: !(duo && link.cold) });
    } else result.hide();
  }

  /** Play again and the menu's New game. A guest asks the host. */
  function restart() {
    if (duo) {
      tell(link.again(performance.now()));
      if (mode === 'guest' && link.why === 'peer') notice('Waiting for the other iPad…');
      return;
    }
    local = createMatch({ target, first: other(local.first) });
    newBot();
    overAt = 0;
  }

  function sendCfg() {
    return mode === 'host' && send({ t: 'cfg', game: 'tabletennis', W: world.W, H: world.H, G: world.G, tt: { target }, look, cal: cal ? 1 : 0 });
  }

  /** The view, the scene or the seam is to change. What hangs on the picture follows in settle(). */
  function redraw() {
    view.setView(shownView());
    view.setLook(look);
    hud.setLook(look);
    laid = null;
  }
  /** Once a new picture is on the screen: the words, the ring and the fingers go by its maps. */
  let laid = null;
  function settle() {
    if (!view.layout || view.layout === laid) return;
    laid = view.layout;
    slide = null;
    for (const s of mine) fingers[s].forget();
    hud.place(view, seenView());
    hud.ring(cal && seenView() === 0 ? { ...(view.seam ? view.seam() : view.toScreen(0, 0, 0)), r: 0.31 * Math.min(world.W || 700, 700) } : null);
  }
  function setGap(G) {
    if (!duo || !Number.isFinite(G) || G < 0 || G === world.G) return;
    world.G = G;
    if (view.setGap) view.setGap(G);
  }
  function setCal(on) {
    if (cal === !!on) return;
    cal = !!on;
    link.setStopped(cal);
  }
  if (cal) redraw();

  const play = {
    mode,
    kind,
    side: me,
    stage,
    view,
    link,
    hud,
    result,
    sounds,
    /** The match (sim.js's state) and what was last drawn of it. */
    get match() {
      return match();
    },
    shown,
    get phase() {
      return match().phase;
    },
    get overShown() {
      return overShown;
    },
    get held() {
      return duo ? link.held : !up || menuOpen || away;
    },
    get away() {
      return away;
    },
    get up() {
      return up;
    },
    get lastTick() {
      return lastTick;
    },
    /** Px a finger of `pointerType` is behind the paddle, down its player's screen (dev pages). */
    liftOf: (pointerType) => (pointerType === 'mouse' ? 0 : LIFT_PX),
    /** CSS px a second of finger for a stroke of 1 m/s on this screen now (dev pages). */
    get pxPerMps() {
      return pxPerMps();
    },
    tt: { target, level },

    tuningMeta: [], // nothing to tune in the menu: the numbers are in tuning.js
    get tuning() {
      return {};
    },
    setTuning() {},
    resetTuning() {},

    // The menu's Scene row: one scene for both devices, the host's.
    looks: LOOKS,
    lookLabel: 'Scene',
    get look() {
      return look;
    },
    /** A scene, at any time. A guest asks the host. Returns its name, or '' when there is none. */
    setLook(i) {
      if (!isLook(i) || disposed) return '';
      if (mode === 'guest') return send({ t: 'look', look: i }) ? LOOKS[i] : '';
      if (i !== look) {
        look = i;
        redraw();
        sendCfg();
      }
      return LOOKS[i];
    },

    // The menu's View row: this device's own view, kept on it. Two people on one device have no choice.
    styles: kind === 'pass' ? null : VIEWS,
    styleLabel: 'View',
    get style() {
      return viewI;
    },
    /** A view, at any time; nothing restarts. Returns the line to say, or ''. */
    setStyle(i) {
      if (kind === 'pass' || disposed || (i !== 0 && i !== 1)) return '';
      viewI = i;
      try {
        localStorage.setItem(VIEW_KEY, String(i));
      } catch {
        /* private browsing: kept for this game only */
      }
      redraw();
      return `View: ${VIEWS[i]}`;
    },

    /** One animation frame. `blocked`: a menu or sheet is open. */
    frame(now, blocked) {
      if (disposed) return;
      lastTick = performance.now();
      if (!!blocked !== menuOpen) {
        menuOpen = !!blocked;
        letGo();
        if (menuOpen) document.body.classList.remove('rr-tt-dim');
        else wakeMenuBtn();
      }
      frameBody(lastTick);
    },
    /** A hidden page plays nothing (as Air Hockey); on two devices the match waits at this side's turn. */
    backgroundTick() {},

    resize(w, h, dpr, cfg) {
      if (disposed) return;
      view.resize();
      if (mode === 'host' && cfg) {
        world.W = cfg.W;
        world.H = cfg.H;
        sendCfg();
      }
      redraw();
    },
    restart,
    get underWay() {
      const s = match();
      return s.phase === 'over' ? !overShown : s.n > 0;
    },

    /** Host: the shell's seam gap changed (its calibration bar). */
    requestCfg(c) {
      if (mode !== 'host' || !c) return;
      setGap(Number(c.G));
      redraw();
      sendCfg();
    },
    /** Host: the shell's calibration bar opened or closed. The match waits while it is open. */
    setCalib(on) {
      if (mode !== 'host' || cal === !!on) return;
      setCal(on);
      redraw();
      sendCfg();
    },

    onMessage(msg) {
      if (disposed || !duo || !msg) return;
      if (msg.t === 'cfg') {
        if (mode !== 'guest') return;
        if (isLook(msg.look)) look = msg.look;
        setGap(Number(msg.G));
        setCal(msg.cal);
        redraw();
      } else if (msg.t === 'look') {
        if (mode === 'host') play.setLook(msg.look);
      } else if (msg.t === 'sync') {
        if (mode === 'host') {
          sendCfg();
          link.tell(performance.now());
        }
      } else {
        if (msg.t === 'tthi' && cal) sendCfg(); // a guest that was still loading when the seam bar opened
        receive(msg);
      }
    },
    onPeer(ev) {
      if (disposed || !duo) return;
      if (ev === 'left') return link.peer(false, performance.now());
      if (ev !== 'joined' && ev !== 'rejoined') return;
      link.peer(true, performance.now());
      sendCfg();
    },
    /** Host: the first `cfg`, which builds the guest's runner. The match follows once it says hello. */
    sync() {
      sendCfg();
    },
    /** The page is visible again: a guest asks where the host is. */
    resync() {
      if (mode === 'guest') send({ t: 'sync' });
    },
    /** A `state` that came while this game was still loading. */
    applyState(msg) {
      if (mode === 'guest' && msg) receive(msg);
    },
    prime() {
      sounds.warm();
    },

    debug: () => ({ mode, kind, look, view: viewI, cal, up, away, failed: view.failed || null, world, link: link && { ep: link.ep, held: link.held, why: link.why, pending: link.pending, stats: link.stats } }),

    dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(dimTimer);
      clearTimeout(quitting);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('recroomactive', onFront);
      for (const [type, fn] of listeners) stage.removeEventListener(type, fn);
      result.dispose();
      hud.dispose();
      view.destroy();
      stage.remove();
      document.body.classList.remove('rr-tt', 'rr-tt-dim');
    },
  };
  return play;
}
