// Foosball in Rec Room: the runner. It takes the fingers (hands.js), runs the match (sim.js, through link.js),
// draws it (view.js), makes the sounds, says the words, prints the tickets and keeps two devices in step.
// See docs/rec-room/CONTRACT-foosball.md sections 6, 7 and 12.
//
// Three ways to play:
//   duo   two devices (`o.mode` 'host' | 'guest'): the host runs the match, see link.js
//   bot   one device against the computer (`o.mode` 'solo'): the person is the host's side
//   pass  one device, two people (`o.mode` 'solo', `o.pass`): each has the pads at their own end, seen from above
//
// Messages beside link.js's:
//   cfg   host -> guest  { game: 'foosball', W, H, G, gap, fb: { target }, look, cal }  main.js builds the guest from
//                        the first; later ones carry a new scene, seam or `cal` (the seam is being lined up: the
//                        match waits and both screens draw the ring)
//   look  guest -> host  a scene, please (the next `cfg` carries it)
//   sync  guest -> host  (main.js forwards it) `cfg` and the match again
//
// A menu open on one device pauses the game there when it is played on that device alone. On two devices the game
// goes on, as in Air Hockey: one device cannot stop the other's ball.
//
// The match waits, on both devices, while one of them has no picture (`view.ready`), and after a page was hidden
// until its player touches the screen. A device that cannot draw at all leaves the game.

import { RODS, endOf, rodY } from './table.js';
import { createBot } from './bot.js';
import { HANDS, HANDS_META, behindOf, cleanHands, createHands, longestOf } from './hands.js';
import { createHud } from './hud.js';
import { createLink, createSolo } from './link.js';
import { NAME } from './name.js';
import { createResult } from './result.js';
import { createSounds } from './sounds.js';
import { createView, duoScale } from './view.js';

export const LOOKS = ['Arcade', 'Retro', 'Cosmic'];
export const VIEWS = ['Above', 'Behind'];
const KEYS = { view: 'recRoom.foosball.view', handles: 'recRoom.foosball.handles', tuning: 'recRoom.foosball.tuning', hint: 'recRoom.foosball.hint', paid: 'recRoom.foosball.paid' }; // this device's own
const LEVELS = ['easy', 'medium', 'hard', 'impossible'];
const TARGETS = [5, 7, 10];
const NAMES = ['def', 'off'];

const SMALL = [0.88, 1.1]; // a phone's strokes are a little shorter, a big iPad's a little longer
const BOT_BEATS = 4; // the computer looks and moves 60 times a second
const OVER_MS = 2300; // from the last goal to the card: the goal is announced first
const DIM_MS = 3000; // the menu button fades after this long without a touch
const DARK_MS = 20000; // no picture for this long: this device cannot run the game
const ASLEEP_MS = 1500; // a gap this long between two frames of play: the device was asleep
const LAIN_MS = 3500; // a ball at rest behind a man this long: how to free it is said
const PATIENCE_MS = 500; // a wait for the other device shorter than this is not worth a word

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const pick = (list, v, d) => (list.includes(v) ? v : d);
const isLook = (v) => Number.isInteger(v) && v >= 0 && v < LOOKS.length;

const CSS_ID = 'foosball-play-styles';
const CSS = `
.fb-stage { position: fixed; inset: 0; z-index: 1; overflow: hidden; background: #0b0c10; touch-action: none; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; -webkit-tap-highlight-color: transparent; }
body.rr-fb #btn-menu { color: #fff; background: rgba(14, 18, 28, 0.58); border: 1px solid rgba(255, 255, 255, 0.22); box-shadow: none; opacity: 1; transition: opacity 0.6s ease; }
body.rr-fb.rr-fb-dim #btn-menu { opacity: 0.45; }
`;

function saved(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function save(key, v) {
  try {
    if (v === null) localStorage.removeItem(key);
    else localStorage.setItem(key, v);
  } catch {
    /* private browsing: kept for this game only */
  }
}
function savedTuning() {
  try {
    return cleanHands(JSON.parse(saved(KEYS.tuning)));
  } catch {
    return { ...HANDS };
  }
}

/** In place of a view that could not be made: no picture, ever. */
const noView = (why) => ({
  ready: false,
  failed: why,
  layout: null,
  ...Object.fromEntries(['resize', 'draw', 'event', 'setView', 'setLook', 'setGap', 'setHeld', 'destroy'].map((k) => [k, () => {}])),
  handleAt: () => null,
  toWorld: () => null,
  toScreen: () => ({ x: 0, y: 0 }),
  rodScale: () => 1,
  padReach: () => 0,
  padRects: () => [],
  scoreRects: () => [],
});

/**
 * @param {object} o the options main.js's startRunner builds: canvas, mode, cfg, send, rtt, peerPresent,
 *   onNotice, onLeave, audio, tickets, pass, look; and this game's own `fb: { target, level }` and `view`
 */
export function createPlay(o) {
  const mode = o.mode === 'host' || o.mode === 'guest' ? o.mode : 'solo';
  const duo = mode !== 'solo';
  const kind = duo ? 'duo' : o.pass ? 'pass' : 'bot';
  const me = mode === 'guest' ? 'guest' : 'host';
  const mine = kind === 'pass' ? ['host', 'guest'] : [me];
  const fb = o.fb && typeof o.fb === 'object' ? o.fb : {};
  const target = pick(TARGETS, Number(fb.target), 5);
  const level = pick(LEVELS, fb.level, pick(LEVELS, o.bot, 'medium'));
  const send = duo && typeof o.send === 'function' ? o.send : () => false;
  const notice = (text) => typeof o.onNotice === 'function' && o.onNotice(text);

  const world = { W: 0, H: 0, G: 0, ...(o.cfg || {}) }; // two devices: the host's screen and the seam, CSS px
  /** The seam in metres of table: the host's px, at the host's scale. */
  const gapOf = () => (duo && world.W > 0 && world.H > 0 ? Math.max(0, world.G || 0) / duoScale(world.W, world.H) : 0);
  let look = isLook(o.look) ? o.look : 0;
  let viewI = kind === 'pass' ? 0 : pick([0, 1], o.view, pick([0, 1], o.style, pick([0, 1], saved(KEYS.view) === null ? null : Number(saved(KEYS.view)), duo ? 0 : 1)));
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
  let hurry = false; // the card is wanted now, not after the last goal has been announced
  let cardWaitAt = 0; // since when Play again waits for the other device
  let waitAt = 0; // since when the other device keeps this one waiting

  if (!document.getElementById(CSS_ID)) {
    const st = document.createElement('style');
    st.id = CSS_ID;
    st.textContent = CSS;
    document.head.append(st);
  }
  document.body.classList.add('rr-fb');
  const stage = document.createElement('div');
  stage.className = 'fb-stage';
  if (o.canvas && o.canvas.parentNode) o.canvas.after(stage);
  else document.body.prepend(stage);

  let viewGap = gapOf(); // what the picture is drawn with, metres
  let view;
  try {
    view = (o.createView || createView)(stage, { role: duo ? me : 'solo', pov: me, view: shownView(), look, gapPx: duo ? world.G : 0, gap: viewGap, pads: kind === 'pass' ? 'both' : 'near' });
  } catch (err) {
    console.error(err);
    view = noView(String((err && err.message) || err)); // no WebGL2 here: the first frame leaves the game
  }
  const sounds = createSounds(o.audio);
  const hud = createHud({ kind, me });
  const result = createResult({ tickets: o.tickets || null, kind, onAgain: () => restart(), onLeave: () => typeof o.onLeave === 'function' && o.onLeave() });

  // ---- the hands ----
  let tuning = savedTuning();
  const hands = createHands({
    sides: mine,
    handles: saved(KEYS.handles) === '1' ? 1 : 2,
    tuning,
    small: () => clamp(Math.min(window.innerWidth, window.innerHeight) / 820, ...SMALL),
  });
  /** What the hands must know of the match: where the men are, and whether the ball is behind them. */
  const around = (s) => Object.fromEntries(mine.map((side) => [side, { rods: s.rods[side], behind: behindOf(s, side) }]));

  // ---- the match ----
  let bot = null;
  let botWant = null;
  let botIn = 0;
  const newBot = () => {
    bot = kind === 'bot' ? createBot({ side: 'guest', level, seed: (Math.random() * 2 ** 32) >>> 0 }) : null;
    botWant = null;
    botIn = 0;
  };
  newBot();
  const seedOf = () => (Math.random() * 2 ** 32) >>> 0;
  function soloHands(s, t) {
    hands.advance(t, around(s));
    const input = {};
    for (const side of mine) input[side] = hands.want(side);
    if (bot) {
      if (botIn-- <= 0) {
        botIn = BOT_BEATS - 1;
        botWant = bot.update(s, BOT_BEATS / 240);
      }
      input.guest = botWant;
    }
    return input;
  }
  function duoHands(s, t) {
    hands.advance(t, around(s));
    return hands.want(me);
  }
  const link = duo ? createLink({ side: me, target, gap: gapOf(), send, rtt: typeof o.rtt === 'function' ? o.rtt : undefined, hands: duoHands, seed: seedOf() }) : null;
  const solo = duo ? null : createSolo({ target, hands: soloHands, seed: seedOf() });
  const game = link || solo;
  /** The match that counts: score, phase, winner. */
  const match = () => game.sure;
  if (duo) {
    link.setStopped(cal);
    link.setAway(away);
    link.peer(typeof o.peerPresent === 'function' ? !!o.peerPresent() : false, performance.now());
  }

  /** The seam is lined up from above, whatever this device's view is. */
  function shownView() {
    return cal ? 0 : viewI;
  }
  /** The view on the screen: a new one is worked out while the old one, and its maps, stay. */
  const seenView = () => (view.layout ? view.layout.view : shownView());

  // ---- fingers ----
  const evTime = (e, now) => (Number.isFinite(e.timeStamp) && Math.abs(e.timeStamp - now) < 1000 ? Math.min(e.timeStamp, now) : now);
  const found = Object.fromEntries(mine.map((side) => [side, { def: false, off: false }])); // the handles each player has tried
  let hinting = saved(KEYS.hint) !== '1';

  /** Is a touch on this player's pads (and not on the table itself)? */
  function onPad(side, py) {
    const pads = view.padRects().filter((p) => p.side === side);
    if (!pads.length) return false;
    const { plate } = pads[0];
    const more = seenView() === 1 ? Math.min(40, plate.h * 0.3) : 0; // Behind, a pad answers a little above its board too
    return side === me ? py > plate.y - more : py < plate.y + plate.h + more;
  }
  /** How a finger that lands there works its handle. */
  function mapOf(side, handle, px, py) {
    const right = view.toScreen(0.1, 0, 0).x > view.toScreen(-0.1, 0, 0).x;
    const pad = onPad(side, py);
    const i = longestOf(handle, hands.handles);
    const full = pad ? view.padReach(side) : view.rodScale(side, i) * RODS[i].travel;
    return { full: Math.max(8, full), gain: pad, fx: right ? 1 : -1, up: side === me ? -1 : 1 };
  }

  function onDown(e) {
    wakeMenuBtn();
    if (menuOpen || disposed || overShown || !up) return;
    e.preventDefault();
    setAway(false);
    lost.delete(e.pointerId);
    down.add(e.pointerId);
    try {
      stage.setPointerCapture(e.pointerId);
    } catch {
      /* a made-up pointer (tests) */
    }
    grab(e);
  }
  /** The finger takes the handle it is on. */
  function grab(e) {
    const at = view.handleAt(e.clientX, e.clientY);
    if (!at) return;
    const side = mine.includes(at.side) ? at.side : me;
    hands.down(e.pointerId, side, at.handle, evTime(e, performance.now()), e.clientX, e.clientY, mapOf(side, at.handle, e.clientX, e.clientY));
    if (hands.handles === 1) found[side].def = found[side].off = true;
    else found[side][at.handle] = true;
    if (hinting && mine.every((s) => found[s].def && found[s].off)) {
      hinting = false;
      save(KEYS.hint, '1');
    }
  }
  function onMove(e) {
    const now = performance.now();
    if (lost.has(e.pointerId)) {
      if (menuOpen || away || overShown || !up) return;
      lost.delete(e.pointerId);
      return grab(e);
    }
    const all = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    for (const c of all.length ? all : [e]) hands.move(e.pointerId, evTime(c, now), c.clientX, c.clientY);
  }
  function onUp(e) {
    down.delete(e.pointerId);
    lost.delete(e.pointerId);
    hands.up(e.pointerId);
  }
  // A menu, a new scene or a turned device lets every handle go. A thumb that stays on the glass takes its handle
  // again when it next moves: on two devices the scene may change in the middle of the other player's stroke.
  const down = new Set();
  const lost = new Set();
  function letGo() {
    for (const id of down) lost.add(id);
    hands.clear();
  }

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

  /** Is there a picture on the screen? Asked before anything may move the match. */
  function seePicture() {
    const now = !!view.ready && !view.failed;
    if (now === up) return;
    up = now;
    if (!up) letGo();
    if (duo) link.setReady(up);
  }
  /** This device cannot show the game: out, as the card's Change game does (two devices: both to the room). */
  function quit() {
    if (quitting) return;
    if (view.failed) console.error('foosball view:', view.failed);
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
    document.body.classList.remove('rr-fb-dim');
    clearTimeout(dimTimer);
    dimTimer = setTimeout(() => !disposed && !menuOpen && document.body.classList.add('rr-fb-dim'), DIM_MS);
  }
  wakeMenuBtn();

  // ---- what happened ----
  const near = (y) => (kind === 'pass' || y * endOf(me) > 0 ? 1 : 0.6); // the far end sounds farther away
  function tell(evs) {
    const now = performance.now();
    for (const ev of evs) {
      if (ev.k !== 'new') view.event(ev, now);
      switch (ev.k) {
        case 'man':
          if (ev.kick) sounds.kick(ev.speed, near(ev.y));
          else sounds.man(ev.speed, near(ev.y));
          break;
        case 'wall':
          sounds.wall(ev.speed, near(ev.y));
          break;
        case 'post':
          sounds.post(ev.speed, near(ev.y));
          break;
        case 'stop':
          sounds.stop(ev.speed, kind === 'pass' || ev.side === me ? 1 : 0.5);
          break;
        case 'serve':
          sounds.serve();
          break;
        case 'goal':
          sounds.goal(ev.speed);
          if (match().phase !== 'over') sounds.chime(kind === 'pass' ? 'any' : ev.to === me ? 'won' : 'lost', look);
          break;
        case 'over':
          sounds.match(kind === 'pass' || ev.winner === me ? 'won' : 'lost', look);
          break;
        case 'new':
          overAt = 0;
          break;
        default:
      }
    }
  }

  // A ball at rest behind a man cannot be kicked: a player who does not know what to do is told.
  let lain = 0; // since when it lies there
  function liesBehind(now) {
    const { ball, phase, gap } = match();
    const rest = phase === 'play' && ball.live && Math.hypot(ball.vx, ball.vy) < 0.03;
    if (!rest) lain = 0;
    else if (!lain) lain = now;
    if (!lain || now - lain < LAIN_MS) return null;
    for (const side of mine) {
      if (RODS.some((_, i) => Math.abs((ball.y - rodY(side, i, gap)) * endOf(side) - 0.035) < 0.025)) return side;
    }
    return null;
  }

  // ---- a frame ----
  let shown = null; // what the view was last given
  function frameBody(now) {
    const gap = lastFrame ? now - lastFrame : 0;
    lastFrame = now;
    seePicture();
    dark = up ? 0 : dark + clamp(gap, 0, 1000);
    if (view.failed || dark > DARK_MS) quit();
    if (up && gap > ASLEEP_MS && match().phase === 'play') setAway(true);
    else if (away && match().phase === 'over' && document.visibilityState !== 'hidden') setAway(false); // only the card is waiting
    if (duo) {
      tell(link.frame(now));
      if (link.held) hands.advance(now); // the fingers go on, the match does not
      if (link.gap !== viewGap) {
        viewGap = link.gap;
        view.setGap(world.G, viewGap);
      }
    } else {
      const held = menuOpen || !up || away;
      tell(solo.frame(now, held));
      if (held) hands.advance(now);
    }
    for (const side of mine) for (const name of NAMES) view.setHeld(side, name, hands.held(side, name));
    shown = game.draw();
    view.draw(shown, now);
    settle();
    syncOver(now);

    // The other device keeps the match waiting: said after a moment, so that a hiccup is not.
    const peer = duo && !away && (link.why === 'peer' || (mode === 'guest' && link.why === 'stop' && up && !cal));
    if (!peer) waitAt = 0;
    else if (!waitAt) waitAt = now;
    const wait = away ? 'Paused' : waitAt && now - waitAt > PATIENCE_MS ? 'Waiting for the other player' : duo && link.why === 'ready' ? 'Get ready' : '';
    const hint = {};
    for (const side of mine) hint[side] = !hinting || (found[side].def && found[side].off) ? 0 : hands.handles;
    const back = liesBehind(now);
    if (back) hint[back] = 'back';
    hud.update(match(), { cover: !up, quiet: overShown || cal, wait, sub: away ? 'Touch the screen to play on' : '', hint });
  }

  /** The card, a moment after the last goal; gone when another match begins. */
  function syncOver(now) {
    const s = match();
    if (s.phase !== 'over') {
      overAt = 0;
      hurry = false;
    } else if (!overAt) overAt = now;
    const want = !!overAt && (hurry || now - overAt > OVER_MS);
    if (want === overShown) {
      if (duo && overShown) holdAgain(now);
      return;
    }
    overShown = want;
    if (want) {
      letGo();
      // A guest's page that is loaded again finds the match still over: it was paid if its card had been up. The host
      // says so, and this device remembers it too, for a card that went up while the link was down.
      const paid = mode === 'guest' && (link.cold || saved(KEYS.paid) === String(link.ep));
      result.show({ score: s.score, winner: s.winner, me, pay: !paid });
      if (mode === 'guest') save(KEYS.paid, String(link.ep));
      if (duo) {
        link.setCard(now);
        cardWaitAt = 0;
        holdAgain(now);
      }
    } else {
      result.hide();
      if (duo) result.wait(false);
    }
  }
  /** The host's Play again waits until the guest has had its card, and while it is not there. Change game does not. */
  function holdAgain(now) {
    const on = !link.canAgain;
    if (!on) cardWaitAt = 0;
    else if (!cardWaitAt) cardWaitAt = now;
    result.wait(on, on && now - cardWaitAt > PATIENCE_MS ? 'Waiting for the other player' : '');
  }

  /** Play again and the menu's New game. A guest asks the host; a host whose guest has not had its card waits. */
  function restart() {
    if (match().phase === 'over' && !overShown) {
      // The match has just been won: its card and tickets first. The card has the button for another one.
      hurry = true;
      syncOver(performance.now());
      return;
    }
    if (duo) {
      if (!link.again(performance.now())) return void notice('Waiting for the other iPad…');
      if (mode === 'guest' && link.why === 'peer') notice('Waiting for the other iPad…');
      return;
    }
    newBot();
    tell(solo.again(seedOf()));
  }

  function sendCfg() {
    return mode === 'host' && send({ t: 'cfg', game: 'foosball', W: world.W, H: world.H, G: world.G, gap: gapOf(), fb: { target }, look, cal: cal ? 1 : 0 });
  }

  /** The view, the scene or the seam is to change. What hangs on the picture follows in settle(). */
  function redraw() {
    view.setView(shownView());
    view.setLook(look);
    laid = null;
  }
  /** Once a new picture is on the screen: the words, the ring and the fingers go by its maps. */
  let laid = null;
  function settle() {
    if (!view.layout || view.layout === laid) return;
    laid = view.layout;
    letGo(); // a finger's hold was measured on the old picture
    hud.place(view, seenView());
    placeRing();
  }
  /** The ring's middle is the middle of the seam, wherever the match's own strip of table ends. */
  function placeRing() {
    hud.ring(cal && seenView() === 0 ? { x: window.innerWidth / 2, y: -(world.G || 0) / 2, r: 0.31 * Math.min(world.W || 700, 700) } : null);
  }
  function setGap(G) {
    if (!duo || !Number.isFinite(G) || G < 0 || G === world.G) return;
    world.G = G;
    if (mode === 'host') link.setGap(gapOf());
    placeRing();
  }
  function setCal(on) {
    if (cal === !!on) return;
    cal = !!on;
    link.setStopped(cal);
    placeRing();
  }
  if (cal) redraw();
  let greeted = false; // host: the guest there now has been sent the newest `cfg`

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
    hands,
    /** The match that counts (sim.js's state), the one on this screen, and what was last drawn of it. */
    get match() {
      return match();
    },
    get live() {
      return game.state;
    },
    get shown() {
      return shown;
    },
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
    fb: { target, level },

    // The Tuning panel: how the fingers feel, on this device alone. Kept on it.
    tuningMeta: HANDS_META,
    get tuning() {
      return { ...tuning };
    },
    setTuning(t) {
      tuning = cleanHands(t);
      hands.setTuning(tuning);
      save(KEYS.tuning, JSON.stringify(tuning));
    },
    resetTuning() {
      tuning = { ...HANDS };
      hands.setTuning(tuning);
      save(KEYS.tuning, null);
    },

    // The menu's Handles row: this device's own, kept on it. Two people on one device share it.
    handleNames: ['One', 'Two'],
    get handles() {
      return hands.handles;
    },
    /** 1 or 2, at any time. Returns the line to say, or ''. */
    setHandles(n) {
      if (disposed || (n !== 1 && n !== 2)) return '';
      hands.setHandles(n);
      save(KEYS.handles, String(n));
      return `Handles: ${n === 1 ? 'One' : 'Two'}`;
    },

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
      save(KEYS.view, String(i));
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
        if (menuOpen) document.body.classList.remove('rr-fb-dim');
        else wakeMenuBtn();
      }
      frameBody(lastTick);
    },
    /** A hidden page plays nothing (as Air Hockey); on two devices the match waits on both. */
    backgroundTick() {},

    resize(w, h, dpr, cfg) {
      if (disposed) return;
      view.resize();
      if (mode === 'host' && cfg) {
        world.W = cfg.W;
        world.H = cfg.H;
        link.setGap(gapOf());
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
        if (mode === 'host' && msg.t === 'input' && !greeted) {
          greeted = true;
          sendCfg(); // it may have been loading still when the scene or the seam changed
        }
        link.receive(msg, performance.now());
      }
    },
    onPeer(ev) {
      if (disposed || !duo) return;
      greeted = false;
      if (ev === 'left') return link.peer(false, performance.now());
      if (ev !== 'joined' && ev !== 'rejoined') return;
      link.peer(true, performance.now());
      sendCfg();
    },
    /** Host: the first `cfg`, which builds the guest's runner. The match follows by itself. */
    sync() {
      sendCfg();
    },
    /** The page is visible again: a guest asks where the host is. */
    resync() {
      if (mode === 'guest') send({ t: 'sync' });
    },
    /** Foosball sends no `state`: every `s` holds the whole match. */
    applyState() {},
    prime() {
      sounds.warm();
    },

    debug: () => ({ mode, kind, look, view: viewI, cal, up, away, handles: hands.handles, failed: view.failed || null, world, gap: viewGap, link: link && { ep: link.ep, held: link.held, why: link.why, clock: link.clock, stats: link.stats } }),

    dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(dimTimer);
      clearTimeout(quitting);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('recroomactive', onFront);
      for (const [type, fn] of listeners) stage.removeEventListener(type, fn);
      sounds.dispose();
      result.dispose();
      hud.dispose();
      view.destroy();
      stage.remove();
      document.body.classList.remove('rr-fb', 'rr-fb-dim');
    },
  };
  return play;
}
