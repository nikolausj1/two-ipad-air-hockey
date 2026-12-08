// Alley roller runner: this device's table (sim, match, turn flow, the link to
// the other iPad), the flick, the view and a small DOM HUD, run from main.js.
// One iPad or two. See docs/rec-room/CONTRACT-alley.md sections 8 and 15.

import { createFlick, bindFlickPointer } from '../../flick.js';
import { TUNING, TUNING_META, REF_W, REF_H, sanitizeTuning } from './tuning.js';
import { createAlleyTable } from './table.js';
import { createView } from './view.js';
import { NAME } from './name.js';

const TUNING_KEY = 'recRoom.alley.tuning.v1';
const COUNT_STEP_MS = 55; // the score display climbs ten points every this long
const OVER_CARD_MS = 300; // pause between the result (after the table's own hold) and the card
const TUNE_REST_MS = 250; // a slider must rest this long before the machine is rebuilt
const HINT_MS = 3200;
// One iPad shows the lane at half size, so a finger covers lane distance twice
// as fast as it does on two iPads. This brings the two closer together: the
// ball leaves a little slower than the finger. A guess until it is tried on a
// real iPad; the Flick gain slider multiplies it.
const ONE_IPAD_FLICK = 0.7;

/** The tuning saved on this device (the host's, or the only iPad's). */
export function loadAlleyTuning() {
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
 * The machine's world on one iPad: as tall as the screen and always the reference
 * shape, so the game is the same machine on any window (a browser tab, landscape).
 * The lane view fits and centres it.
 */
function worldFor(h) {
  return { W: (h * REF_W) / REF_H, H: h, G: 0 };
}

/**
 * @param {object} o
 * @param {HTMLCanvasElement} o.canvas
 * @param {CanvasRenderingContext2D} o.ctx
 * @param {number} o.cw canvas size, CSS px
 * @param {number} o.ch
 * @param {number} o.dpr
 * @param {() => void} o.onLeave
 * @param {'solo'|'host'|'guest'} [o.mode]
 * @param {{W:number,H:number,G:number}} [o.cfg] two iPads: the world (the host's screen and gap)
 * @param {object} [o.tuning] guest: the host's tuning
 * @param {(msg: object) => boolean} [o.send]
 * @param {() => number|null} [o.rtt]
 * @param {() => boolean} [o.peerPresent]
 * @param {(text: string) => void} [o.onNotice] one line for the shell's toast
 */
export function createPlay(o) {
  const { canvas, ctx, onLeave } = o;
  const mode = o.mode === 'host' || o.mode === 'guest' ? o.mode : 'solo';
  const solo = mode === 'solo';
  const authority = mode !== 'guest';
  let viewW = o.cw;
  let viewH = o.ch;
  let pixelRatio = o.dpr;
  let saved = authority ? loadAlleyTuning() : null; // what the sliders show and store

  let hand = null; // { id, x, y } while a ball is under this device's finger
  let shown = 0; // the score on the glass, climbing toward the roller's total
  let shownSeat = -1;
  let countAt = 0;
  let overAt = 0; // when the game-over card is due, or 0
  let overShown = false;
  let tuneTimer = 0;
  let hintTimer = 0;
  let disposed = false;
  let boardKey = '';
  let couldRoll = false;
  let view = null;
  let flick = null;

  const table = createAlleyTable({
    mode,
    cfg: solo ? worldFor(viewH) : o.cfg,
    tuning: authority ? saved : o.tuning,
    view: { w: viewW, h: viewH },
    send: o.send,
    rtt: o.rtt,
    peerPresent: o.peerPresent,
    on: onEvent,
  });
  const { sim, match, lane } = table;
  const me = table.localSeat();
  view = createView({ geo: sim.geo, tuning: table.tuning });

  /** flick.js compares finger speed with the caps, so the caps scale with the screen too. */
  function flickTuning() {
    const t = table.tuning;
    const s = sim.geo.s;
    return { ...t, flickGain: t.flickGain * s * (solo ? ONE_IPAD_FLICK : 1), maxSpeed: t.maxSpeed * s, minShotSpeed: t.minShotSpeed * s };
  }

  flick = createFlick({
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
      if (table.roll(shot)) setHint('');
    },
    onCancel: () => {
      hand = null;
    },
  });
  const unbind = bindFlickPointer(canvas, lane, flick);

  // --- DOM: one line of help beside the lane, the readout, the game-over card ---
  const hint = document.createElement('div');
  hint.setAttribute('aria-live', 'polite');
  hint.style.cssText =
    'position:fixed;z-index:4;pointer-events:none;box-sizing:border-box;padding:10px 12px;border-radius:10px;' +
    'background:var(--slate);border:1px solid var(--brass-dark);color:var(--chalk);font-family:var(--serif);' +
    'font-size:17px;line-height:1.3;text-align:center;display:none;';
  document.body.append(hint);

  function placeHint() {
    const k = lane.scale;
    const margin = Math.max(0, (viewW - table.cfg.W * k) / 2);
    // One iPad: in the empty margin. Two: on the left rail of the roller's screen.
    const room = solo ? margin - 16 : sim.geo.x0 * k - 14;
    const w = Math.max(88, Math.min(190, room));
    hint.style.width = `${w}px`;
    hint.style.left = `${Math.max(6, solo ? (margin - w) / 2 : (sim.geo.x0 * k - w) / 2)}px`;
    hint.style.top = `${Math.round(viewH * 0.78)}px`;
  }

  /** One line beside the approach. `ms` 0 keeps it until replaced. */
  function setHint(text, ms = 0) {
    clearTimeout(hintTimer);
    hint.textContent = text || '';
    // Hidden outright when empty: a fade that never runs (a page in the background) would leave an empty box.
    hint.style.display = text ? 'block' : 'none';
    if (text && ms > 0) hintTimer = setTimeout(() => setHint(''), ms);
  }

  // Two iPads: both scores and the ball number, the right way up on each
  // screen (T3). The score glass itself reads for the roller.
  const board = document.createElement('div');
  board.style.cssText =
    'position:fixed;z-index:4;pointer-events:none;box-sizing:border-box;padding:6px 2px;border-radius:8px;' +
    'background:var(--slate);border:1px solid var(--brass-dark);color:var(--chalk);font-family:var(--serif);' +
    'text-align:center;line-height:1.1;display:none;align-items:baseline;justify-content:center;white-space:nowrap;';
  const cells = {};
  for (const key of ['you', 'them', 'ball']) {
    const label = document.createElement('div');
    label.style.cssText = 'letter-spacing:0.08em;text-transform:uppercase;color:var(--dim);';
    const value = document.createElement('div');
    value.style.cssText = 'font-variant-numeric:tabular-nums;';
    const cell = document.createElement('div');
    cell.style.cssText = 'align-items:baseline;';
    cell.append(label, value);
    board.append(cell);
    cells[key] = { cell, label, value };
  }
  cells.you.label.textContent = 'You';
  cells.them.label.textContent = 'Them';
  if (!solo) document.body.append(board);

  /** This screen shows the lane half (the roller's end) when the table faces this seat. */
  const showsLane = () => table.facing === me;

  function updateBoard() {
    if (solo) return;
    const g = sim.geo;
    const k = lane.scale;
    const run = match.game;
    const ballText = match.stage === 'over' ? '–' : String(Math.min(run.balls, run.played + (match.canRoll ? 1 : 0)));
    const key = [showsLane(), table.spinning, viewW, viewH, k, g.x0, g.H, g.troughY, match.scores[0], match.scores[1], match.turn, match.stage, ballText].join('|');
    if (key === boardKey) return;
    boardKey = key;
    // On the roller's screen it is a small panel on the left rail. The watcher's screen is all board and
    // glass, so there it is one row in the dark band of the ball return along the seam edge, the one
    // place wide enough to read where no ball is ever in play.
    const side = showsLane();
    let small = false;
    if (side) {
      const strip = g.x0 * k;
      const w = Math.max(40, Math.min(104, strip - 14));
      small = w < 60;
      board.style.width = `${w}px`;
      board.style.left = `${Math.max(2, (strip - w) / 2)}px`;
      board.style.top = `${Math.round(viewH * 0.42)}px`;
      board.style.transform = 'translateY(-50%)';
      board.style.padding = '6px 2px';
      board.style.gap = '0';
    } else {
      const band = Math.max(34, (g.H - g.troughY) * k);
      board.style.width = 'auto';
      board.style.left = `${Math.round(viewW / 2)}px`;
      board.style.top = `${Math.round(band / 2)}px`;
      board.style.transform = 'translate(-50%,-50%)';
      board.style.padding = '3px 16px';
      board.style.gap = '24px';
    }
    board.style.display = table.spinning ? 'none' : side ? 'block' : 'flex';
    let first = true;
    for (const c of Object.values(cells)) {
      c.cell.style.display = side ? 'block' : 'flex';
      c.cell.style.gap = side ? '0' : '7px';
      c.label.style.marginTop = side && !first ? '5px' : '0';
      c.label.style.fontSize = side ? (small ? '9px' : '11px') : '12px';
      c.value.style.fontSize = side ? (small ? '15px' : '20px') : '23px';
      first = false;
    }
    cells.you.value.textContent = String(match.scores[me]);
    cells.them.value.textContent = String(match.scores[1 - me]);
    cells.ball.label.textContent = match.stage === 'tie' ? 'Tie ball' : 'Ball';
    cells.ball.value.textContent = ballText;
    const rolling = match.stage === 'over' ? -1 : match.turn;
    cells.you.value.style.color = rolling === me ? 'var(--brass-light)' : 'var(--chalk)';
    cells.them.value.style.color = rolling === 1 - me ? 'var(--brass-light)' : 'var(--chalk)';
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
    if (solo) {
      overTitle.textContent = `${NAME}: ${match.scores[0]}`;
      overText.textContent = verdict(match.scores[0]);
    } else {
      overTitle.textContent = match.winner === me ? 'You win' : 'You lose';
      overText.textContent = `${match.scores[me]} – ${match.scores[1 - me]}`;
    }
    over.classList.remove('hidden');
  }

  function hideOver() {
    overAt = 0;
    overShown = false;
    over.classList.add('hidden');
  }

  function verdict(score) {
    if (score >= 450) return 'That is a machine-breaking game.';
    if (score >= 300) return 'A very good game.';
    if (score >= 200) return 'A solid game.';
    return 'Nine balls rolled.';
  }

  /** The line a roller sees when their run starts. */
  function turnHint() {
    if (!table.canRoll()) return '';
    if (match.game.played > 0) return ''; // a ball came back mid-run: the roller knows what to do
    if (match.stage === 'tie') return 'A tie. One ball each.';
    if (solo) return 'Touch the lane and flick a ball toward the rings.';
    return 'Your nine balls. Touch the lane and flick.';
  }

  /** A new match on this table. On two iPads either player may ask; the host starts it. */
  function restart() {
    if (flick.held) flick.cancel();
    hand = null;
    // A guest can only ask the host; with the link down, say so rather than sit there.
    if (o.mode === 'guest' && o.peerPresent && !o.peerPresent() && o.onNotice) o.onNotice('Waiting for the other iPad…');
    table.again();
  }

  /** What the table reports: CONTRACT-alley section 11. */
  function onEvent(type, data) {
    if (!view || !flick) return; // the table's own start-up, before the rest exists
    switch (type) {
      case 'cfg':
        // New geometry or tuning (a guest gets its tuning from the host).
        view.setGeo(sim.geo, table.tuning);
        flick.setGeo(sim.geo, flickTuning());
        placeHint();
        boardKey = '';
        break;
      case 'cancelInput':
        if (flick.held) flick.cancel();
        hand = null;
        break;
      case 'notice':
        if (o.onNotice) o.onNotice(data.text);
        break;
      case 'back':
        if (data.seat === me) setHint('Too soft. That ball is back in the rack.', HINT_MS);
        break;
      case 'restart':
        hideOver();
        shownSeat = -1;
        couldRoll = false; // so the first line of help shows again
        break;
      default:
      // roll, score, launch, land, lip, net, hit, rail, gone, inning, tie, spin, over: sound arrives in M3
    }
  }

  /** The glass counts up in tens, like a relay display. Returns the seat it is showing. */
  function countUp(now) {
    // Once the result is up the glass shows the winner's total; until then, the roller's.
    const seat = overShown && match.winner != null ? match.winner : match.turn;
    const target = match.scores[seat] || 0;
    if (seat !== shownSeat) {
      shownSeat = seat;
      shown = target;
      countAt = 0;
    }
    if (shown < target) {
      if (!countAt) countAt = now;
      if (now >= countAt) {
        shown = Math.min(target, shown + 10);
        countAt = now + COUNT_STEP_MS;
      }
    } else {
      shown = target; // also when the host's state corrects a total downward
      countAt = 0;
    }
    return seat;
  }

  const frameModel = { balls: null, hand: null, waiting: 0, firstId: 1, score: 0, played: 0, toBeat: null, lamps: { open: false, winner: false }, nowMs: 0 };

  function draw(now, seat) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    view.drawBackdrop(ctx, canvas.width, canvas.height);
    lane.applyLaneTransform(ctx, pixelRatio);
    const m = frameModel;
    const run = match.game;
    m.balls = sim.balls;
    m.hand = hand;
    m.waiting = match.stage === 'over' ? 0 : Math.max(0, run.left - (hand ? 1 : 0));
    m.firstId = sim.nextId + (hand ? 1 : 0);
    m.score = shown;
    m.played = run.played;
    m.toBeat = solo ? null : overShown ? match.scores[1 - seat] : match.toBeat;
    m.lamps.open = table.phase === 'roll' && match.canRoll;
    m.lamps.winner = !solo && overShown; // one iPad: the saved best score arrives in M3
    m.nowMs = now;
    view.draw(ctx, m);
    if (table.calibOn) {
      // A ring and a cross centred on the seam. They line up when the gap is right.
      lane.applyRoomTransform(ctx, pixelRatio);
      view.drawSeamTarget(ctx, table.cfg);
    }
  }

  function step(now) {
    table.tick(now);
    const seat = countUp(now);
    if (table.phase === 'over') {
      if (!overShown) {
        if (!overAt) overAt = now + OVER_CARD_MS;
        else if (now >= overAt && shown === (match.scores[seat] || 0) && !sim.moving) showOver();
      }
    } else if (overShown || overAt) {
      hideOver(); // a new match started from the other iPad
    }
    // A run opens for this device (a turn, a new match, the host's first state): say so once.
    const can = table.canRoll();
    if (can && !couldRoll) {
      const text = turnHint();
      if (text) setHint(text, solo ? 0 : HINT_MS * 2);
    }
    couldRoll = can;
    // The hint belongs to the roller's screen.
    if (!solo && hint.style.display !== 'none' && !showsLane()) setHint('');
    updateBoard();
    return seat;
  }

  placeHint();

  return {
    table,
    sim,
    match,
    lane,
    flick,
    mode,
    /** The current run of balls (played, left, score), for the console and for tests. */
    get game() {
      return match.game;
    },
    /** What the tuning panel shows: this device's saved values (not on a guest). */
    get tuning() {
      return saved || table.tuning;
    },
    tuningMeta: TUNING_META,
    get calibOn() {
      return table.calibOn;
    },
    get lastTick() {
      return table.lastTick;
    },

    /** One animation frame. `blocked`: a menu or sheet is open, so the finger does nothing. */
    frame(now, blocked) {
      if (disposed) return;
      const stop = blocked || overShown;
      if (stop && flick.held) flick.cancel();
      flick.enabled = !stop && table.canRoll();
      const seat = step(now);
      draw(now, seat);
    },

    /** Keeps the game deciding while the tab is hidden and frames have stopped. */
    backgroundTick(now) {
      if (!disposed) table.tick(now);
    },

    /**
     * This screen changed size. `cfg`: the host's new world (its screen and the gap).
     * One iPad keeps its world in the reference shape. A guest only changes its view.
     */
    resize(w, h, ratio, cfg) {
      viewW = w;
      viewH = h;
      pixelRatio = ratio;
      if (flick.held) flick.cancel();
      hand = null;
      table.setView(w, h);
      // The new world is taken up once no ball is moving; until then the old one is drawn to fit.
      if (solo) table.requestCfg(worldFor(h), saved);
      else if (authority && cfg) table.requestCfg(cfg, saved);
      placeHint();
      boardKey = '';
    },

    restart,

    /** A slider moved. Saved at once; the machine is rebuilt once the slider rests. */
    setTuning(next) {
      if (!authority) return;
      saved = sanitizeTuning(next);
      saveTuning(saved);
      clearTimeout(tuneTimer);
      tuneTimer = setTimeout(() => {
        if (!disposed) table.requestCfg(table.cfg, saved);
      }, TUNE_REST_MS);
    },

    resetTuning() {
      this.setTuning({ ...TUNING });
    },

    /** Host: a new world (the gap changed). */
    requestCfg(cfg) {
      if (authority) table.requestCfg(cfg, saved);
    },

    /** Host: show or hide the seam target on both screens. */
    setCalib(on) {
      table.setCalib(on);
    },

    /** A game worth a second tap before it is thrown away. */
    get underWay() {
      if (match.stage === 'over') return false;
      return match.game.played > 0 || match.scores[0] + match.scores[1] > 0;
    },

    onMessage: (msg) => table.onMessage(msg),
    onPeer: (ev) => table.onPeer(ev),
    sync: () => table.sync(),
    resync: () => table.resync(),
    applyState: (msg) => table.applyState(msg),

    /** For the console and for tests: roll a ball without a finger. */
    roll(shot) {
      const b = table.roll(shot);
      if (b) setHint('');
      return b;
    },

    dispose() {
      disposed = true;
      clearTimeout(tuneTimer);
      clearTimeout(hintTimer);
      unbind();
      view.dispose();
      hint.remove();
      board.remove();
      over.remove();
    },
  };
}
