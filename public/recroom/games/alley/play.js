// Alley roller runner: this device's table (sim, match, turn flow, the link to
// the other iPad), the flick, the view and a small DOM HUD, run from main.js.
// One iPad or two. See docs/rec-room/CONTRACT-alley.md sections 8, 15 and 24.

import { createFlick, bindFlickPointer } from '../../flick.js';
import { TUNING, TUNING_META, REF_W, REF_H, sanitizeTuning } from './tuning.js';
import { createAlleyTable } from './table.js';
import { createArcade } from './arcade.js';
import { createAlleySounds } from './sounds.js';
import { createFront } from './front.js';
import { createCabinetScene } from './cabinet.js';
import { createFront3d } from './front3d.js';
import { createGlideScene, glSupported } from './glide.js';
import { ST } from './sim.js';
import { createView } from './view.js';
import { NAME, TICKET_TITLE } from './name.js';
import { LOOKS } from './theme.js';
import { BALLS } from './rules.js';
import { payout } from '../../tickets/payout.js';

const TUNING_KEY = 'recRoom.alley.tuning.v1';
const BEST_KEY = 'recRoom.alley.best.v1'; // one iPad: the best score rolled on this device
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

function loadBest() {
  try {
    const v = Number(localStorage.getItem(BEST_KEY));
    return Number.isFinite(v) && v > 0 ? Math.min(900, Math.floor(v)) : 0;
  } catch {
    return 0;
  }
}

function saveBest(v) {
  try {
    if (v > 0) localStorage.setItem(BEST_KEY, String(v));
    else localStorage.removeItem(BEST_KEY);
  } catch {
    /* private mode: the best lasts for this page view */
  }
}

/** Follows a finger on the coin or the lever. The rail and the lane do not overlap, so the flick never sees these. */
function bindArcadePointer(canvas, lane, arcade) {
  let active = null;
  const pt = { x: 0, y: 0 };
  const toLane = (e) => {
    const r = canvas.getBoundingClientRect();
    return lane.screenToLane(e.clientX - r.left, e.clientY - r.top, pt);
  };
  const onDown = (e) => {
    if (active !== null) return;
    const p = toLane(e);
    if (!arcade.down(p.x, p.y, e.timeStamp)) return;
    e.preventDefault();
    active = e.pointerId;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic or already-released pointer */
    }
  };
  const onMove = (e) => {
    if (e.pointerId !== active) return;
    const p = toLane(e);
    arcade.move(p.x, p.y, e.timeStamp);
  };
  const onUp = (e) => {
    if (e.pointerId !== active) return;
    active = null;
    const p = toLane(e);
    arcade.move(p.x, p.y, e.timeStamp);
    arcade.up(e.timeStamp);
  };
  const onCancel = (e) => {
    if (e.pointerId !== active) return;
    active = null;
    arcade.cancel();
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('lostpointercapture', onCancel);
  return function unbind() {
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onCancel);
    canvas.removeEventListener('lostpointercapture', onCancel);
    if (active !== null) arcade.cancel();
    active = null;
  };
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
 * @param {number} [o.look] the scene: 0 Classic, 1 Cosmic (a guest passes the host's)
 * @param {(text: string) => void} [o.onNotice] one line for the shell's toast
 * @param {object} [o.audio] the shell's audio object (this game plays into `audio.output`)
 * @param {object} [o.tickets] the ticket booth (tickets/booth.js); without it the card prints nothing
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
  let helpKey = ''; // which line of help is due: 'coin', 'lever', 'roll', 'tie' or none
  let view = null;
  let flick = null;
  let arcade = null;
  let best = solo ? loadBest() : 0;
  let newBest = false; // this game beat the saved best
  const sfx = createAlleySounds(o.audio || { output: null });
  const spot = { x: 0, y: 0 };
  // The facts the tickets are paid for, counted as the balls score (both iPads run the sim, so both
  // see every score event) and cleared when a new match starts. Per seat: the 100s and the last ball.
  const hundreds = [0, 0];
  const lastBall = [0, 0];

  const table = createAlleyTable({
    mode,
    cfg: solo ? worldFor(viewH) : o.cfg,
    tuning: authority ? saved : o.tuning,
    view: { w: viewW, h: viewH },
    send: o.send,
    rtt: o.rtt,
    peerPresent: o.peerPresent,
    look: o.look,
    on: onEvent,
  });
  const { sim, match, lane } = table;
  const me = table.localSeat();
  view = createView({ geo: sim.geo, tuning: table.tuning });

  // --- the scene (CONTRACT-scenes section 9) ---
  // Cosmic's modules load the first time the scene is Cosmic; until they are here the machine is drawn as Classic.
  let cosmic = null; // what the view draws with now, or null
  let cosmicMod = null;
  let cosmicBad = false; // it could not load or start on this device
  let loading = false;
  const room = { lane, cfg: null, w: 0, h: 0, solo };

  function cosmicFailed(err) {
    console.error('alley: Cosmic unavailable', err);
    cosmicBad = true;
    // The host (or the only device) takes the scene back for both; a guest keeps the host's rules and its own look.
    if (authority) table.setLook(0);
    if (o.onNotice) o.onNotice('Cosmic could not load, so this stays Classic.');
    applyLook();
  }

  function applyLook() {
    if (disposed) return;
    const want = table.look === 1 && !cosmicBad;
    if (want && !cosmic) {
      if (!cosmicMod) {
        if (loading) return;
        loading = true;
        import('./cosmic.js').then(
          (mod) => {
            loading = false;
            cosmicMod = mod;
            applyLook();
          },
          (err) => {
            loading = false;
            if (!disposed) cosmicFailed(err);
          },
        );
        return;
      }
      try {
        cosmic = cosmicMod.createCosmic();
      } catch (err) {
        cosmicFailed(err);
        return;
      }
      view.setScene(cosmic);
    } else if (!want && cosmic) {
      view.setScene(null);
      cosmic.dispose();
      cosmic = null;
    } else return;
    paintHud();
    boardKey = '';
    if (scene && typeof scene.reskin === 'function') {
      if (cosmic) drawRoom(); // the front's wall is a picture of the sky, so there must be one
      scene.reskin();
    }
  }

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
  // A touch on the coin and lever plates never picks up a ball: a hand going back to the lever by
  // habit after the ninth ball is not a roll.
  const onPlates = (x, y) => {
    const g = sim.geo;
    return !!g.slot && x < g.x0 && y > g.slot.y - 2 * g.r;
  };
  const laneFlick = {
    down: (x, y, t) => (onPlates(x, y) ? false : flick.down(x, y, t)),
    move: (x, y, t) => flick.move(x, y, t),
    up: (t) => flick.up(t),
    cancel: () => flick.cancel(),
    get held() {
      return flick.held;
    },
  };
  const unbind = bindFlickPointer(canvas, lane, laneFlick);

  // The coin and the lever. `arcade` follows the finger and says when the dime is in and when
  // each ball is let go; the table decides whether that counts and tells the other iPad.
  arcade = createArcade({
    geo: sim.geo,
    on: (type, data) => {
      if (type === 'coin') table.coin();
      else if (type === 'rack') table.rack(data.n);
      else if (type === 'coinPick') sfx.coinPick();
      else if (type === 'ratchet') sfx.ratchet(data && data.step);
      else if (type === 'leverBack') sfx.leverBack();
    },
  });
  const unbindArcade = bindArcadePointer(canvas, lane, arcade);

  // --- DOM: one line of help beside the lane, the readout, the game-over card ---
  const hint = document.createElement('div');
  hint.setAttribute('aria-live', 'polite');
  hint.style.cssText =
    'position:fixed;z-index:4;pointer-events:none;box-sizing:border-box;padding:10px 12px;border-radius:10px;' +
    'background:var(--slate);border:1px solid var(--brass-dark);color:var(--chalk);font-family:var(--serif);' +
    'font-size:17px;line-height:1.3;text-align:center;display:none;transform:translateY(-50%);opacity:0.94;';
  document.body.append(hint);

  /**
   * The line of help sits over the lane between the ramp and the foul line, on the roller's
   * screen. The rails are full now (coin, lever, chute), and while the help is up either no ball
   * is on the lane yet or it is a short note.
   */
  function placeHint() {
    const g = sim.geo;
    const k = lane.scale;
    lane.laneToScreen(g.W / 2, g.rampBaseY + 0.42 * (g.nearFoulY - g.rampBaseY), spot);
    const w = Math.max(120, Math.min(300, (g.x1 - g.x0) * k - 24));
    hint.style.width = `${w}px`;
    hint.style.left = `${Math.round(spot.x - w / 2)}px`;
    hint.style.top = `${Math.round(spot.y)}px`;
  }

  /** One line over the approach. `ms` 0 keeps it until replaced. */
  function setHint(text, ms = 0) {
    clearTimeout(hintTimer);
    if (text) placeHint(); // the table may have turned since it was last placed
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

  /** The readouts in the scene's own dress: slate and brass, or smoked glass and cyan. */
  function paintHud() {
    for (const el of [hint, board]) {
      el.style.background = cosmic ? 'rgba(5,5,20,0.86)' : 'var(--slate)';
      el.style.border = cosmic ? '1px solid rgba(64,236,255,0.75)' : '1px solid var(--brass-dark)';
      el.style.boxShadow = cosmic ? '0 0 14px rgba(64,236,255,0.35)' : '';
      el.style.color = cosmic ? '#f0faff' : 'var(--chalk)';
      el.style.fontFamily = cosmic ? '"Avenir Next", "Helvetica Neue", sans-serif' : 'var(--serif)';
    }
    for (const c of Object.values(cells)) c.label.style.color = cosmic ? 'rgba(150,190,220,0.95)' : 'var(--dim)';
    cells.ball.value.style.color = cosmic ? '#ff7ade' : '';
  }

  /** This screen shows the lane half (the roller's end) when the table faces this seat. */
  const showsLane = () => table.facing === me;

  function updateBoard() {
    if (solo) return;
    if (scene.busy) {
      if (board.style.display !== 'none') board.style.display = 'none';
      boardKey = '';
      return;
    }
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
    const lit = cosmic ? '#40ecff' : 'var(--brass-light)';
    const off = cosmic ? '#f0faff' : 'var(--chalk)';
    cells.you.value.style.color = rolling === me ? lit : off;
    cells.them.value.style.color = rolling === 1 - me ? lit : off;
  }

  // The result is the front of the machine (CONTRACT 33.5): the lane tips back and the lower front of the
  // cabinet stands on the carpet with the lit window, the red play button and the ticket dispenser, whose
  // strip hangs to the floor. cabinet.js builds the scene; front.js is the panel in it.
  // One strip, for the seat that rolls on this iPad (the other iPad prints its own).
  const mySeat = solo ? 0 : me;
  const tickets = o.tickets || null;
  const strip = tickets ? tickets.strip(tickets.whoOf(mySeat, mySeat) || 'me', { title: TICKET_TITLE, paper: 'buff', kind: 'paper' }) : null;
  const frontOpts = {
    strip: strip || undefined,
    onAgain: () => restart(),
    onLeave: () => onLeave && onLeave(),
    onTear: () => sfx.tear(),
    onButton: () => sfx.button(),
  };
  /** The machine's rectangle on this screen (the lane's whole world through its map), clipped to the screen. */
  function machineRect() {
    const g = sim.geo;
    const a = lane.laneToScreen(0, 0, { x: 0, y: 0 });
    const b = lane.laneToScreen(g.W, g.L, { x: 0, y: 0 });
    return {
      left: Math.max(0, Math.min(a.x, b.x)),
      right: Math.min(viewW, Math.max(a.x, b.x)),
      top: Math.max(0, Math.min(a.y, b.y)),
      bottom: Math.min(viewH, Math.max(a.y, b.y)),
    };
  }
  // The result (CONTRACT 39.1): where WebGL2 is there, the camera glides from above the lane down to the 3D front
  // of the machine (glide.js, front3d.js); where it is not, or the 3D fails, the lane tips back as it always did
  // (cabinet.js, front.js; CONTRACT 33.5). Both are driven the same way: setResult, show/hide, print, busy.
  const viewInfo = () => ({ w: viewW, h: viewH, dpr: pixelRatio });
  let front = null;
  let scene = null;
  let glMode = false;
  let lastResult = null;
  let lock = { locked: false, why: null }; // CONTRACT 39.3: another player's tickets are still out
  function applyLock() {
    if (front && typeof front.setLocked === 'function') front.setLocked(lock.locked, lock.why);
    else if (front && front.againBtn) front.againBtn.disabled = lock.locked;
  }
  function makeCss() {
    glMode = false;
    front = createFront(frontOpts);
    scene = createCabinetScene({ canvas, front, machine: machineRect, view: viewInfo });
    applyLock();
  }
  function makeGl() {
    glMode = true;
    front = createFront3d(frontOpts);
    scene = createGlideScene({ canvas, lane, geo: () => sim.geo, bake: () => view.machineBake(), size: viewInfo, front, skin: () => (cosmic ? cosmic.frontSkin : null) });
    scene.onArrive = () => startPrint();
    scene.onFail = () => {
      // The 3D could not start: the front the lane always had, now.
      const wasOver = overShown;
      front.dispose();
      scene.dispose();
      makeCss();
      if (lastResult) front.setResult(lastResult);
      if (wasOver) {
        scene.show();
        printAt(650);
      }
    };
    applyLock();
  }
  let noGl = false;
  try {
    noGl = new URLSearchParams(location.search).get('gl') === '0';
  } catch {
    /* not in a page */
  }
  if (!noGl && glSupported()) {
    try {
      makeGl();
    } catch (err) {
      console.error('alley: 3D front unavailable', err);
      makeCss();
    }
  } else makeCss();
  let warmTimer = 0;
  if (glMode) warmTimer = setTimeout(() => !disposed && !overShown && scene.warm && scene.warm(), 1500);
  let offLock = null;
  if (tickets && typeof tickets.onLock === 'function') {
    lock = { locked: !!tickets.locked, why: null };
    offLock = tickets.onLock((locked, why) => {
      lock = { locked: !!locked, why: why || null };
      applyLock();
    });
  }
  let printTimer = 0;

  function showOver() {
    overShown = true;
    const mine = match.scores[solo ? 0 : me] || 0;
    if (solo) {
      newBest = mine > best;
      if (newBest) {
        best = mine;
        saveBest(best);
      }
      lastResult = { headline: `${NAME} ${mine}`.toUpperCase(), sub: newBest ? 'A new high score on this iPad.' : verdict(mine) };
      front.setResult(lastResult);
      if (newBest) sfx.bell('best');
    } else {
      const won = match.winner === me;
      lastResult = { headline: won ? 'YOU WIN' : 'YOU LOSE', sub: `${mine} – ${match.scores[1 - me]}` };
      front.setResult(lastResult);
      // The winner's iPad rings and the other one does not, so the two are never a beat apart.
      if (won) sfx.bell('winner');
      else sfx.lose();
    }
    // The lane tips back; the readouts over it are put away while the front shows.
    setHint('');
    boardKey = '';
    if (board.style.display !== 'none') board.style.display = 'none';
    scene.show();
    printDue = null;
    if (strip) {
      const seat = solo ? 0 : me;
      const won = solo ? null : match.winner === me;
      const result = payout('alley', {
        score: mine,
        hundreds: hundreds[seat],
        lastBall: lastBall[seat],
        won,
        ticketPoints: table.tuning.ticketPoints,
      });
      printDue = result;
      // The tickets start once the front is up: the glide's arrival (glMode: scene.onArrive), or a beat after
      // the tip (the CSS front), or at once with reduced motion.
      if (!glMode) printAt(650);
      else if (scene.state === 'up') startPrint();
    }
  }

  let printDue = null;
  function startPrint() {
    if (disposed || !overShown || !printDue) return;
    const result = printDue;
    printDue = null;
    front.print(result.total, { lines: result.lines, onTicket: () => sfx.ticket() });
  }
  function printAt(ms) {
    clearTimeout(printTimer);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) startPrint();
    else printTimer = setTimeout(startPrint, ms);
  }

  function hideOver() {
    overAt = 0;
    overShown = false;
    newBest = false;
    clearTimeout(printTimer);
    printDue = null;
    front.clear();
    scene.hide();
    boardKey = '';
  }

  function verdict(score) {
    if (score >= 450) return 'That is a machine-breaking game.';
    if (score >= 300) return 'A very good game.';
    if (score >= 200) return 'A solid game.';
    return 'Nine balls rolled.';
  }

  /** Which line of help this device's roller is due: coin, lever, then the first roll. */
  function helpDue() {
    if (table.canPrep()) return match.prep.coin ? 'lever' : 'coin';
    if (!table.canRoll() || match.game.played > 0) return ''; // mid-run the roller knows what to do
    return match.stage === 'tie' ? 'tie' : 'roll';
  }

  const HELP = {
    coin: 'Drop the dime in the slot.',
    lever: 'Pull the lever. Nine balls come down.',
    tie: 'A tie. One ball each.',
    roll: solo ? 'Touch the lane and flick a ball toward the rings.' : 'Your nine balls. Touch the lane and flick.',
  };

  // --- sound: each iPad plays what happens on its own screen (section 24) ---
  /** Is this place on the lane drawn on this screen? */
  function here(y) {
    if (solo) return true;
    lane.laneToScreen(sim.geo.W / 2, y, spot);
    return spot.y >= 0 && spot.y <= viewH;
  }
  /** The score glass is at the far end: on the watcher's iPad, or on the only one. */
  const glassHere = () => solo || !showsLane();
  /** The coin, lever and chute are at the roller's end. */
  const railHere = () => solo || showsLane();
  const ballOf = (id) => {
    const list = sim.balls;
    for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  };
  /** Where that ball is: 0 where it is let go (the foul line) to 1 at the ramp's foot (more on the ramp). */
  let laneFar = 0;
  /** How fast the fastest ball rolling on this screen is going, 0 to 1: the rolling sound. Sets `laneFar`. */
  const laneRoll = () => {
    const list = sim.balls;
    let top = 0;
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      const board = b.st === ST.BOARD;
      if ((b.st !== ST.LANE && !board) || !here(b.y)) continue;
      const v = Math.hypot(b.vx, b.vy) * (board ? 0.06 : 1); // up on the target board it is faint, and dull
      if (v > top) {
        top = v;
        laneFar = board ? 1 : (sim.geo.nearFoulY - b.y) / (sim.geo.nearFoulY - sim.geo.rampBaseY);
      }
    }
    return Math.min(1, top / (table.tuning.maxSpeed * sim.geo.s));
  };
  const ballY = (id) => {
    const list = sim.balls;
    for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i].y;
    return NaN;
  };
  const loud = (speed, full) => Math.max(0.12, Math.min(1, speed / (full * sim.geo.s)));

  // Ring hits, for the view and the sound (CONTRACT section 26): the live ones, oldest first.
  const hits = [];
  const HIT_MS = 700;
  const MAX_HITS = 8;
  let clockMs = 0; // the time of the frame being stepped

  function ringHit(data) {
    const g = sim.geo;
    let ring = null;
    let lo = Infinity;
    let hi = 0;
    for (let i = 0; i < g.rings.length; i++) {
      const k = g.rings[i];
      if (k.id === data.ring) ring = k;
      if (k.R < lo) lo = k.R;
      if (k.R > hi) hi = k.R;
    }
    // A cup rings high and the big ring low.
    if (here(g.boardY1)) sfx.clack(loud(data.speed, 900), ring && hi > lo ? (ring.R - lo) / (hi - lo) : undefined);
    const power = Math.min(1, data.speed / (1200 * g.s));
    if (!ring || !(power >= 0.12)) return;
    const list = sim.balls;
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (b.id !== data.id) continue;
      if (hits.length >= MAX_HITS) hits.shift();
      hits.push({ ring: ring.id, x: b.x, y: b.y, power, t0: clockMs });
      return;
    }
  }

  function rumbles() {
    const list = sim.balls;
    const top = table.tuning.maxSpeed * sim.geo.s;
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (b.st !== 1 && b.st !== 3) continue; // rolling on the lane or on the board
      if (!here(b.y)) continue;
      const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      sfx.rumble(b.id, Math.min(1, (sp / top) * (b.st === 1 ? 1 : 0.5)));
    }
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
        if (arcade) arcade.setGeo(sim.geo);
        hits.length = 0;
        placeHint();
        boardKey = '';
        break;
      case 'look':
        if (authority) cosmicBad = false; // asked for again: try again
        applyLook();
        break;
      case 'cancelInput':
        // The coin and the lever are left alone: a state that arrives while the lever is held
        // keeps this roller's prep, and `arcade.sync` lets go by itself when it no longer applies.
        if (flick.held) flick.cancel();
        hand = null;
        break;
      case 'notice':
        if (o.onNotice) o.onNotice(data.text);
        break;
      case 'back':
        if (data.seat === me) setHint('Too soft. That ball is back in the rack.', HINT_MS);
        if (railHere()) sfx.back();
        break;
      case 'restart':
        hundreds[0] = hundreds[1] = 0;
        lastBall[0] = lastBall[1] = 0;
        hideOver();
        shownSeat = -1;
        helpKey = ''; // so the first line of help shows again
        hits.length = 0;
        sfx.quiet();
        break;
      // What the roller did with the coin and the lever, here or on the other iPad.
      case 'coin':
        if (data.local) sfx.coin();
        break;
      case 'rack':
        // One pull lets them all down (CONTRACT-alley 31): the roll and the knocks are one sound.
        if (data.local) sfx.ballsLoad(data.n);
        break;
      // What the balls did. Each is heard where it is seen.
      case 'launch':
        if (here(sim.geo.lipY)) sfx.thump(loud(data.speed, 2600));
        break;
      case 'land':
        if (here(data.y)) sfx.land(loud(data.speed, 900));
        break;
      case 'lip':
        ringHit(data);
        break;
      case 'net':
        if (here(sim.geo.boardY0)) sfx.net(loud(data.speed, 900));
        break;
      case 'hit':
        if (here(ballY(data.a))) sfx.knock(loud(data.speed, 1400));
        break;
      case 'rail':
        if (here(ballY(data.id))) sfx.rail(loud(data.speed, 700));
        break;
      case 'score':
        if (here(sim.geo.boardY1)) {
          if (data.hole === 'trough') sfx.gutter();
          else sfx.drop(data.value);
        }
        if (data.value >= 100 && glassHere()) sfx.bell('hundred');
        if (data.seat === 0 || data.seat === 1) {
          if (data.value >= 100) hundreds[data.seat] += 1;
          lastBall[data.seat] = data.value || 0;
        }
        break;
      case 'spin':
        // The table itself turning is the room's sound, the same for every game.
        if (o.audio && o.audio.spin) o.audio.spin(data.durMs, data.delayMs);
        break;
      case 'roll': {
        // The ball is put down on the lane (CONTRACT-alley 32.3). Its rolling is heard every frame.
        const b = ballOf(data.id);
        if (b && here(b.y)) sfx.set(loud(Math.hypot(b.vx, b.vy), 2600));
        break;
      }
      default:
      // gone, ready, inning, tie, turn, over: nothing to hear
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
        if (glassHere()) sfx.tick();
      }
    } else {
      shown = target; // also when the host's state corrects a total downward
      countAt = 0;
    }
    return seat;
  }

  const frameModel = {
    balls: null, hand: null, waiting: 0, firstId: 1, score: 0, played: 0, toBeat: null, best: null,
    coin: null, lever: 0, lamps: { open: false, ready: false, winner: false }, hits, nowMs: 0,
  };

  function drawRoom() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (cosmic) {
      room.cfg = table.cfg;
      room.w = viewW;
      room.h = viewH;
      view.drawBackdrop(ctx, canvas.width, canvas.height, room);
    } else view.drawBackdrop(ctx, canvas.width, canvas.height);
  }

  function draw(now, seat) {
    drawRoom();
    lane.applyLaneTransform(ctx, pixelRatio);
    const m = frameModel;
    const run = match.game;
    m.balls = sim.balls;
    m.hand = hand;
    // The chute holds what the lever has let down and the roller has not yet rolled.
    m.waiting = match.stage === 'over' ? 0 : Math.max(0, match.prep.racked - run.played - (hand ? 1 : 0));
    m.firstId = sim.nextId + (hand ? 1 : 0);
    m.score = shown;
    m.played = run.played;
    m.toBeat = solo ? null : overShown ? match.scores[1 - seat] : match.toBeat;
    m.best = solo ? best : null;
    m.coin = match.stage === 'over' ? null : arcade.coin;
    m.lever = arcade.lever;
    m.lamps.open = match.stage !== 'over' && match.prep.coin && !match.inningDone;
    m.lamps.ready = table.phase === 'roll' && match.canRoll;
    m.lamps.winner = overShown && (solo ? newBest : true);
    while (hits.length && !(now - hits[0].t0 <= HIT_MS)) hits.shift();
    m.nowMs = now;
    if (cosmic) {
      m.total = run.balls;
      m.order = table.order();
      m.nthOf = table.nthOf;
      m.sunUp = table.sunUp;
    }
    view.draw(ctx, m);
    if (table.calibOn) {
      // A ring and a cross centred on the seam. They line up when the gap is right.
      lane.applyRoomTransform(ctx, pixelRatio);
      view.drawSeamTarget(ctx, table.cfg);
    }
  }

  function step(now) {
    clockMs = now;
    table.tick(now);
    if (table.look === 1) table.holdSun(!!hand && match.game.balls === BALLS && table.nextNth === BALLS);
    const seat = countUp(now);
    if (table.phase === 'over') {
      if (!overShown) {
        if (!overAt) overAt = now + OVER_CARD_MS;
        else if (now >= overAt && shown === (match.scores[seat] || 0) && !sim.moving) showOver();
      }
    } else if (overShown || overAt) {
      hideOver(); // a new match started from the other iPad
    }
    // Walk this device's roller through coin, lever and the first roll: each line once, as it falls due.
    const due = scene.busy ? helpKey : helpDue(); // no line of help over the tipped lane
    if (due !== helpKey) {
      if (due) setHint(HELP[due], due === 'roll' && !solo ? HINT_MS * 2 : 0);
      else if (helpKey === 'coin' || helpKey === 'lever') setHint(''); // the other notes time out by themselves
      helpKey = due;
    }
    rumbles();
    // The hint belongs to the roller's screen.
    if (!solo && hint.style.display !== 'none' && !showsLane()) setHint('');
    updateBoard();
    return seat;
  }

  placeHint();
  applyLook();

  return {
    table,
    sim,
    match,
    lane,
    flick,
    arcade,
    sfx,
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

    /** The scene (CONTRACT-scenes sections 2 and 9). */
    looks: LOOKS,
    lookLabel: 'Scene',
    /** The one on this screen. */
    get look() {
      return cosmicBad ? 0 : table.look;
    },
    /**
     * Change it, at any time: nothing on the table moves or starts again. A guest asks the host. Returns the
     * scene's name, or '' where there is no such scene.
     */
    setLook(i) {
      const n = Number(i);
      if (!LOOKS[n]) return '';
      if (cosmicBad) cosmicBad = false;
      table.setLook(n);
      if (!authority) applyLook();
      return LOOKS[n];
    },
    get calibOn() {
      return table.calibOn;
    },
    get lastTick() {
      return table.lastTick;
    },

    /** One animation frame. `blocked`: a menu or sheet is open, so the finger does nothing. */
    frame(now, blocked) {
      if (disposed) return;
      const stop = blocked || overShown || scene.busy; // the lane is tipped back while the front shows
      if (stop && flick.held) flick.cancel();
      if (stop && arcade.held) arcade.cancel();
      flick.enabled = !stop && table.canRoll();
      arcade.sync({ active: !stop && table.canPrep(), coin: match.prep.coin, racked: match.prep.racked, balls: match.game.balls });
      arcade.tick(now);
      const seat = step(now);
      const speed = laneRoll(); // also sets laneFar
      sfx.rolling(blocked ? 0 : speed, laneFar);
      if (scene.wantsDraw !== false) {
        draw(now, seat);
        if (typeof scene.afterDraw === 'function') scene.afterDraw();
      }
    },

    /** Keeps the game deciding while the tab is hidden and frames have stopped. */
    backgroundTick(now) {
      if (disposed) return;
      sfx.rolling(0); // no frames, so nothing keeps the roll in step: it is not heard
      table.tick(now);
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
      scene.relayout();
    },

    restart,

    /** The result's scene and front, for tests and the console. */
    get scene() {
      return scene;
    },
    get front() {
      return front;
    },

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

    /** One iPad: forget the saved best score. */
    clearBest() {
      best = 0;
      newBest = false;
      saveBest(0);
    },
    get best() {
      return best;
    },

    /** For the console and for tests: the coin and the lever without a finger. */
    prep() {
      table.coin();
      return table.rack(match.game.balls);
    },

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
      unbindArcade();
      sfx.quiet();
      clearTimeout(printTimer);
      if (offLock) offLock();
      clearTimeout(warmTimer);
      scene.dispose();
      front.dispose();
      if (strip) strip.dispose();
      view.dispose();
      if (cosmic) cosmic.dispose();
      cosmic = null;
      hint.remove();
      board.remove();
    },
  };
}
