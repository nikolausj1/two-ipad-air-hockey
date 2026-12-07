// Alley roller on one iPad: the sim, the rules, the flick, the view and a
// small DOM HUD, run from main.js. See docs/rec-room/CONTRACT-alley.md
// section 8. Two-iPad play (M2) is not here yet.

import { createLane } from '../../lane.js';
import { createFlick, bindFlickPointer } from '../../flick.js';
import { TUNING, TUNING_META, REF_W, REF_H, sanitizeTuning } from './tuning.js';
import { createSim, DT } from './sim.js';
import { createGame } from './rules.js';
import { createView } from './view.js';
import { NAME } from './name.js';

const TUNING_KEY = 'recRoom.alley.tuning.v1';
const MAX_CATCH_UP_S = 0.1; // a frame never simulates more than this
const COUNT_STEP_MS = 55; // the score display climbs ten points every this long
const OVER_CARD_MS = 900; // pause between the last ball dropping and the card
const TUNE_REST_MS = 250; // a slider must rest this long before the machine is rebuilt
const HINT_MS = 3200;
// One iPad shows the lane at half size, so a finger covers lane distance twice
// as fast as it does on two iPads. This brings the two closer together: the
// ball leaves a little slower than the finger. A guess until it is tried on a
// real iPad; the Flick gain slider multiplies it.
const ONE_IPAD_FLICK = 0.7;

/**
 * The machine's world on one iPad: as tall as the screen and always the reference
 * shape, so the game is the same machine on any window (a browser tab, landscape).
 * The lane view fits and centres it.
 */
function worldFor(h) {
  return { W: (h * REF_W) / REF_H, H: h, G: 0 };
}

function loadTuning() {
  try {
    return sanitizeTuning(JSON.parse(localStorage.getItem(TUNING_KEY)));
  } catch {
    return sanitizeTuning(null);
  }
}

function saveTuning(t) {
  try {
    localStorage.setItem(TUNING_KEY, JSON.stringify(t));
  } catch {
    /* private mode: tuning lasts for this page view */
  }
}

/**
 * @param {{ canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, cw: number, ch: number, dpr: number,
 *           onLeave: () => void }} opts
 */
export function createPlay({ canvas, ctx, cw, ch, dpr, onLeave }) {
  let tuning = loadTuning();
  let cfg = worldFor(ch);
  let viewW = cw;
  let viewH = ch;
  let pixelRatio = dpr;

  const lane = createLane(cfg);
  lane.setView('solo', viewW, viewH);
  const sim = createSim(cfg, tuning);
  const game = createGame();
  let view = createView({ geo: sim.geo, tuning });

  /** flick.js compares finger speed with the caps, so the caps scale with the screen too. */
  function flickTuning() {
    const s = sim.geo.s;
    return { ...tuning, flickGain: tuning.flickGain * s * ONE_IPAD_FLICK, maxSpeed: tuning.maxSpeed * s, minShotSpeed: tuning.minShotSpeed * s };
  }

  let hand = null; // { id, x, y } while a ball is under the finger
  const flick = createFlick({
    geo: sim.geo,
    tuning: flickTuning(),
    onHold: (x, y) => {
      if (!hand) hand = { id: sim.nextId, x, y };
      hand.id = sim.nextId;
      hand.x = x;
      hand.y = y;
    },
    onShot: (shot) => {
      hand = null;
      if (!game.onRoll()) return;
      sim.shoot(shot);
      rolled = true;
      setHint('');
    },
    onCancel: () => {
      hand = null;
    },
  });
  const unbind = bindFlickPointer(canvas, lane, flick);

  let lastMs = 0;
  let acc = 0;
  let shown = 0; // the score on the glass, climbing toward game.score
  let countAt = 0;
  let overAt = 0; // when the game-over card is due, or 0
  let overShown = false;
  let rolled = false;
  let tuneTimer = 0;
  let disposed = false;

  // --- DOM: one line of help beside the lane, and the game-over card ---------
  const hint = document.createElement('div');
  hint.setAttribute('aria-live', 'polite');
  hint.style.cssText =
    'position:fixed;z-index:4;pointer-events:none;box-sizing:border-box;padding:10px 12px;border-radius:10px;' +
    'background:var(--slate);border:1px solid var(--brass-dark);color:var(--chalk);font-family:var(--serif);' +
    'font-size:17px;line-height:1.3;text-align:center;opacity:0;transition:opacity .25s;';
  document.body.append(hint);
  let hintTimer = 0;

  function placeHint() {
    const k = lane.scale;
    const laneW = cfg.W * k;
    const margin = Math.max(0, (viewW - laneW) / 2);
    const w = Math.max(96, Math.min(190, margin - 16));
    hint.style.width = `${w}px`;
    hint.style.left = `${Math.max(8, (margin - w) / 2)}px`;
    hint.style.top = `${Math.round(viewH * 0.78)}px`;
  }

  /** One line beside the approach. `ms` 0 keeps it until replaced. */
  function setHint(text, ms = 0) {
    clearTimeout(hintTimer);
    hint.textContent = text || '';
    // Hidden outright when empty: a fade that never runs (a page in the background) would leave an empty box.
    hint.style.display = text ? 'block' : 'none';
    hint.style.opacity = text ? '1' : '0';
    if (text && ms > 0) hintTimer = setTimeout(() => setHint(''), ms);
  }

  const over = document.createElement('div');
  over.className = 'overlay hidden';
  over.setAttribute('role', 'dialog');
  over.setAttribute('aria-modal', 'true');
  over.setAttribute('aria-label', 'Game over');
  const card = document.createElement('div');
  card.className = 'card';
  const overTitle = document.createElement('h2');
  overTitle.className = 'card-title';
  const overText = document.createElement('p');
  overText.className = 'card-text';
  const againBtn = document.createElement('button');
  againBtn.type = 'button';
  againBtn.className = 'btn primary';
  againBtn.textContent = 'Play again';
  const leaveBtn = document.createElement('button');
  leaveBtn.type = 'button';
  leaveBtn.className = 'btn quiet';
  leaveBtn.textContent = 'Leave';
  card.append(overTitle, overText, againBtn, leaveBtn);
  over.append(card);
  document.body.append(over);
  againBtn.addEventListener('click', () => restart());
  leaveBtn.addEventListener('click', () => onLeave && onLeave());

  function showOver() {
    overShown = true;
    overTitle.textContent = `${NAME}: ${game.score}`;
    overText.textContent = verdict(game.score);
    over.classList.remove('hidden');
  }

  function verdict(score) {
    if (score >= 450) return 'That is a machine-breaking game.';
    if (score >= 300) return 'A very good game.';
    if (score >= 200) return 'A solid game.';
    return 'Nine balls rolled.';
  }

  function rebuild() {
    sim.setConfig(cfg, tuning);
    lane.setConfig(cfg);
    lane.setView('solo', viewW, viewH);
    view.setGeo(sim.geo, tuning);
    flick.setGeo(sim.geo, flickTuning());
    placeHint();
  }

  function restart() {
    if (flick.held) flick.cancel();
    hand = null;
    sim.clear();
    game.reset();
    shown = 0;
    overAt = 0;
    overShown = false;
    rolled = false;
    over.classList.add('hidden');
    setHint('Touch the lane and flick a ball toward the rings.');
  }

  function onEvent(ev, now) {
    switch (ev.type) {
      case 'score':
        game.onScore(ev.value);
        if (!countAt) countAt = now;
        break;
      case 'back':
        game.onBack();
        setHint('Too soft. That ball is back in the rack.', HINT_MS);
        break;
      default:
      // rail, launch, land, lip, net, hit, gone: sound arrives in M3
    }
  }

  function step(now) {
    // A clock that jumps back (a test driving frames by hand) simulates nothing rather than running backwards.
    const dt = lastMs ? Math.max(0, Math.min(MAX_CATCH_UP_S, (now - lastMs) / 1000)) : 0;
    if (now > lastMs) lastMs = now;
    acc += dt;
    while (acc >= DT) {
      acc -= DT;
      if (!sim.moving) continue;
      const events = sim.step();
      for (let i = 0; i < events.length; i++) onEvent(events[i], now);
    }

    // The glass counts up in tens, like a relay display.
    if (shown < game.score) {
      if (now >= countAt) {
        shown = Math.min(game.score, shown + 10);
        countAt = now + COUNT_STEP_MS;
      }
    } else {
      shown = game.score;
      countAt = 0;
    }

    if (game.over && !overShown) {
      if (!overAt) overAt = now + OVER_CARD_MS;
      else if (now >= overAt && shown === game.score && !sim.moving) showOver();
    }
  }

  const frameModel = { balls: null, hand: null, waiting: 0, firstId: 1, score: 0, played: 0, lamps: { open: false, winner: false }, nowMs: 0 };

  function draw(now) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    view.drawBackdrop(ctx, canvas.width, canvas.height);
    lane.applyLaneTransform(ctx, pixelRatio);
    const m = frameModel;
    m.balls = sim.balls;
    m.hand = hand;
    m.waiting = Math.max(0, game.left - (hand ? 1 : 0));
    m.firstId = sim.nextId + (hand ? 1 : 0);
    m.score = shown;
    m.played = game.played;
    m.lamps.open = game.canRoll;
    m.lamps.winner = false; // the saved best score arrives in M3
    m.nowMs = now;
    view.draw(ctx, m);
  }

  setHint('Touch the lane and flick a ball toward the rings.');
  placeHint();

  return {
    sim,
    game,
    lane,
    flick,
    get tuning() {
      return tuning;
    },
    tuningMeta: TUNING_META,

    /** One animation frame. `blocked`: a menu or sheet is open, so the finger does nothing. */
    frame(now, blocked) {
      if (disposed) return;
      const stop = blocked || overShown;
      if (stop && flick.held) flick.cancel();
      flick.enabled = !stop && game.canRoll;
      step(now);
      draw(now);
    },

    resize(w, h, ratio) {
      viewW = w;
      viewH = h;
      pixelRatio = ratio;
      const q = h / cfg.H;
      cfg = worldFor(h);
      if (q !== 1) {
        // The world keeps its shape, so everything in play scales with it and carries on.
        if (flick.held) flick.cancel();
        hand = null;
        for (const b of sim.balls) {
          b.x *= q;
          b.y *= q;
          b.z *= q;
          b.vx *= q;
          b.vy *= q;
          b.vz *= q;
        }
      }
      rebuild();
    },

    restart,

    /** A slider moved. Saved at once; the machine is rebuilt once the slider rests. */
    setTuning(next) {
      tuning = sanitizeTuning(next);
      saveTuning(tuning);
      clearTimeout(tuneTimer);
      tuneTimer = setTimeout(() => {
        if (!disposed) rebuild();
      }, TUNE_REST_MS);
    },

    resetTuning() {
      this.setTuning({ ...TUNING });
    },

    /** A game worth a second tap before it is thrown away. */
    get underWay() {
      return game.played > 0 && !game.over;
    },

    /** For the console and for tests: roll a ball without a finger. */
    roll(shot) {
      if (!game.onRoll()) return null;
      rolled = true;
      setHint('');
      return sim.shoot(shot);
    },

    dispose() {
      disposed = true;
      clearTimeout(tuneTimer);
      clearTimeout(hintTimer);
      unbind();
      view.dispose();
      hint.remove();
      over.remove();
    },
  };
}
