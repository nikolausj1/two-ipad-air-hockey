// Bowling runner: this device's table (sim, match, turn flow, the link to the other iPad), the
// throw, the view, the sound and a small DOM HUD, run from main.js. One iPad or two.
// See docs/rec-room/CONTRACT-bowling.md section 14.

import { bindFlickPointer } from '../../flick.js';
import { TUNING, TUNING_META, REF_W, REF_H, LOOKS, BALL_COLORS, sanitizeTuning, nearScale } from './tuning.js';
import { returnPlan, CALL_MS } from './cycle.js';
import { createBowlingTable } from './table.js';
import { createThrow } from './throw.js';
import { createBowlingSounds } from './sounds.js';
import { createView } from './view.js';
import { chooseShot } from './bot.js';
import { BALL } from './sim.js';

const TUNING_KEY = 'recRoom.bowling.tuning.v1';
const BEST_KEY = 'recRoom.bowling.best.v1'; // one iPad, one player: the best game on this device, per length
const BALL_KEY = 'recRoom.bowling.ball.v1'; // the ball colour this device's player last chose
const OVER_CARD_MS = 500; // pause between the last pins being cleared and the result card
const TUNE_REST_MS = 250; // a slider must rest this long before the lane is rebuilt
const HINT_MS = 4200;
const FOUL_LAMP_MS = 1300;
const CRASH_GAP_MS = 400; // ball-on-pin contacts closer together than this are one crash
// One iPad shows the lane at half size, so a finger covers lane distance twice as fast as it
// does on two iPads. As in the alley game: the ball leaves a little slower than the finger.
// A guess until it is tried on a real iPad; the Flick gain slider multiplies it.
const ONE_IPAD_FLICK = 0.7;
const BOT_THINK_MIN_MS = 900; // the computer waits a moment before it moves, like a person
const BOT_THINK_MAX_MS = 1700;
const BOT_WIND_MS = 800; // carrying the ball across, drawing back and swinging through

function loadJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

function saveJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode: it lasts for this page view */
  }
}

/** The tuning saved on this device (the host's, or the only iPad's). */
export function loadBowlingTuning() {
  return sanitizeTuning(loadJson(TUNING_KEY));
}

function loadBest() {
  const src = loadJson(BEST_KEY);
  const out = {};
  for (const n of [5, 10]) {
    const v = src && Number(src[n]);
    out[n] = Number.isFinite(v) && v > 0 ? Math.min(n * 30, Math.floor(v)) : 0;
  }
  return out;
}

function loadColor() {
  const v = Math.floor(Number(loadJson(BALL_KEY)));
  return Number.isFinite(v) && v >= 0 && v < BALL_COLORS ? v : 0;
}

/**
 * The world on one iPad: as tall as the screen and always the reference shape, so the game is
 * the same lane on any window (a browser tab, landscape). The lane view fits and centres it.
 */
function worldFor(h) {
  return { W: (h * REF_W) / REF_H, H: h, G: 0 };
}

/** What the scorer and the bell call a result, or null for a plain count. */
function callFor(res) {
  if (!res) return null;
  if (res.foul) return 'foul';
  if (res.mark === 'strike') return res.streak === 3 ? 'turkey' : res.streak === 2 ? 'double' : 'strike';
  if (res.mark === 'spare') return 'spare';
  if (res.gutter) return 'gutter';
  return null;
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
 * @param {number} [o.frames] 5 or 10 (the authority's choice)
 * @param {null|'easy'|'medium'|'hard'} [o.bot] one iPad: the computer is the other player
 * @param {boolean} [o.pass] one iPad: two people, a player at each end
 * @param {{W:number,H:number,G:number}} [o.cfg] two iPads: the world (the host's screen and gap)
 * @param {object} [o.tuning] guest: the host's tuning
 * @param {(msg: object) => boolean} [o.send]
 * @param {() => number|null} [o.rtt]
 * @param {() => boolean} [o.peerPresent]
 * @param {(text: string) => void} [o.onNotice] one line for the shell's toast
 * @param {object} [o.audio] the shell's audio object (this game plays into `audio.output`)
 */
export function createPlay(o) {
  const { canvas, ctx, onLeave } = o;
  const mode = o.mode === 'host' || o.mode === 'guest' ? o.mode : 'solo';
  const solo = mode === 'solo';
  const authority = mode !== 'guest';
  const bot = solo && o.bot ? o.bot : null;
  const pass = solo && !bot && !!o.pass;
  const players = !solo || bot || pass ? 2 : 1;
  const alone = players === 1;
  const BOT_SEAT = 1;
  let viewW = o.cw;
  let viewH = o.ch;
  let pixelRatio = o.dpr;
  let saved = authority ? loadBowlingTuning() : null; // what the sliders show and store

  let hand = null; // { x, y } while a ball is under a finger (or the computer's hand)
  let thrownColor = 0; // the colour of the ball out on the lane or on its way home
  let ret = null; // { t0, plan, color } while the ball comes home
  let call = null; // { kind, t0 } while a strike, spare... is called
  let foulAt = -1e9;
  let lastCrashAt = -1e9;
  let overAt = 0; // when the result card is due, or 0
  let overShown = false;
  let tuneTimer = 0;
  let hintTimer = 0;
  let disposed = false;
  let boardKey = '';
  let helpKey = '';
  const rolled = [false, false]; // by seat: has thrown a ball this match
  let rackTold = false; // the line about choosing a ball has been shown
  let myColor = loadColor();
  let colorSent = authority; // a guest sends its colour once it has the host's state
  let botPlan = null; // { thinkUntil, shot, t0 }
  let sheetKey = '';
  let view = null;
  let thrower = null;
  let clockMs = 0;
  const best = alone ? loadBest() : null;
  let newBest = false;
  const sfx = createBowlingSounds(o.audio || { output: null });
  const spot = { x: 0, y: 0 };

  const table = createBowlingTable({
    mode,
    cfg: solo ? worldFor(viewH) : o.cfg,
    tuning: authority ? saved : o.tuning,
    view: { w: viewW, h: viewH },
    players,
    frames: o.frames === 5 ? 5 : 10,
    botSeat: bot ? BOT_SEAT : null,
    turns: !solo || pass,
    send: o.send,
    rtt: o.rtt,
    peerPresent: o.peerPresent,
    on: onEvent,
  });
  const { sim, match, lane } = table;
  const me = table.localSeat();
  view = createView({ geo: sim.geo, tuning: table.tuning });

  // Each player's ball. The computer takes one a few along the rack from the person's.
  if (authority) {
    table.setBall(myColor, 0);
    if (bot) table.setBall((myColor + 3) % BALL_COLORS, BOT_SEAT);
    else if (pass) table.setBall((myColor + 1) % BALL_COLORS, 1);
  }

  /** The seat a finger on this device throws for right now. */
  const fingerSeat = () => (solo ? match.turn : me);
  /** May a finger on this device throw now? Never on the computer's turn. */
  const fingerCanRoll = () => table.canRoll(fingerSeat()) && !(bot && match.turn === BOT_SEAT);
  const look = () => table.tuning.look | 0;

  /** flick.js compares finger speed with the caps, so the caps scale with the screen too. */
  function throwTuning() {
    const t = table.tuning;
    const s = sim.geo.s;
    return { ...t, flickGain: t.flickGain * s * (solo ? ONE_IPAD_FLICK : 1), maxSpeed: t.maxSpeed * s, minShotSpeed: t.minShotSpeed * s };
  }

  thrower = createThrow({
    geo: sim.geo,
    tuning: throwTuning(),
    onHold: (x, y) => {
      if (!hand) hand = { x, y };
      hand.x = x;
      hand.y = y;
    },
    onShot: (shot) => {
      hand = null;
      // The help goes before the throw, not after: a foul puts its own line up during `roll`.
      const was = hint.textContent;
      setHint('');
      if (!table.roll(shot, fingerSeat())) setHint(was);
    },
    onCancel: () => {
      hand = null;
    },
  });

  /** Which rack slot a touch is on, or -1. */
  function slotAt(x, y) {
    const g = sim.geo;
    const reach = 1.15 * g.r;
    for (let i = 0; i < g.rackSlots.length; i++) {
      const s = g.rackSlots[i];
      const dx = x - s.x;
      const dy = y - s.y;
      if (dx * dx + dy * dy <= reach * reach) return i;
    }
    return -1;
  }

  // A touch beside the approach (the rack, the seats) never picks the ball up.
  const onApproach = (x) => {
    const g = sim.geo;
    return x >= g.x0 - g.gw && x <= g.x1 + 0.4 * g.gw;
  };
  // The bowler's screen is drawn leaning toward the bowler (tuning.js, nearScale), wider than the
  // lane is played. A touch is turned back to the lane as played, so the ball in the hand sits
  // under the finger and the ball goes where the finger sent it on the glass.
  const trueX = (x, y) => {
    const g = sim.geo;
    return g.cx + (x - g.cx) / nearScale(g, table.tuning, y);
  };
  const laneThrow = {
    down: (x, y, t) => {
      const tx = trueX(x, y);
      return onApproach(tx) ? thrower.down(tx, y, t) : false;
    },
    move: (x, y, t) => thrower.move(trueX(x, y), y, t),
    up: (t) => thrower.up(t),
    cancel: () => thrower.cancel(),
    get held() {
      return thrower.held;
    },
  };
  const unbind = bindFlickPointer(canvas, lane, laneThrow);

  // Choosing a ball: a tap on the rack, on this bowler's own turn, before the throw.
  function onRackDown(e) {
    if (disposed || overShown || !fingerCanRoll() || thrower.held) return;
    const r = canvas.getBoundingClientRect();
    const p = lane.screenToLane(e.clientX - r.left, e.clientY - r.top, spot);
    const slot = slotAt(trueX(p.x, p.y), p.y);
    if (slot < 0) return;
    const i = rackModel.colors[slot];
    const seat = fingerSeat();
    if (match.colors[seat] === i) return;
    table.setBall(i, seat);
    // The choice is remembered for this device's own player (pass and play: the first player).
    if (seat === (solo ? 0 : me)) {
      myColor = i;
      saveJson(BALL_KEY, i);
    }
    rackTold = true;
  }
  canvas.addEventListener('pointerdown', onRackDown);

  // --- DOM: one line of help over the lane, the totals, the result card ----------------------
  const hint = document.createElement('div');
  hint.setAttribute('aria-live', 'polite');
  hint.style.cssText =
    'position:fixed;z-index:4;pointer-events:none;box-sizing:border-box;padding:10px 12px;border-radius:10px;' +
    'background:var(--slate);border:1px solid var(--brass-dark);color:var(--chalk);font-family:var(--serif);' +
    'font-size:17px;line-height:1.3;text-align:center;display:none;transform:translate(-50%,-50%);opacity:0.94;';
  document.body.append(hint);

  /** The table faces this seat: this screen is the bowler's end (two iPads). */
  const showsLane = () => solo || table.facing === me;

  /** The help sits on the lane just beyond the foul line, on the bowler's screen, turned to face them. */
  function placeHint() {
    const g = sim.geo;
    const k = lane.scale;
    lane.laneToScreen(g.cx, g.foulY - 0.13 * g.H, spot);
    const w = Math.max(150, Math.min(330, (g.gx1 - g.gx0) * k - 16));
    hint.style.width = `${w}px`;
    hint.style.left = `${Math.round(spot.x)}px`;
    hint.style.top = `${Math.round(spot.y)}px`;
    // Pass and play: the second player sits at the top edge.
    const turned = pass && table.facing === 1;
    hint.style.transform = `translate(-50%,-50%)${turned ? ' rotate(180deg)' : ''}`;
  }

  /** One line over the lane. `ms` 0 keeps it until replaced. */
  function setHint(text, ms = 0) {
    clearTimeout(hintTimer);
    if (text) placeHint();
    hint.textContent = text || '';
    hint.style.display = text ? 'block' : 'none';
    if (text && ms > 0) hintTimer = setTimeout(() => setHint(''), ms);
  }

  // Totals and the frame number, the right way up on each screen. The scorer itself is on the
  // masking unit at the far end and reads for the bowler.
  const board = document.createElement('div');
  board.style.cssText =
    'position:fixed;z-index:4;pointer-events:none;box-sizing:border-box;padding:6px 2px;border-radius:8px;' +
    'background:var(--slate);border:1px solid var(--brass-dark);color:var(--chalk);font-family:var(--serif);' +
    'text-align:center;line-height:1.1;display:none;white-space:nowrap;';
  const cells = {};
  for (const key of ['a', 'b', 'frame']) {
    const label = document.createElement('div');
    label.style.cssText = 'letter-spacing:0.08em;text-transform:uppercase;color:var(--dim);';
    const value = document.createElement('div');
    value.style.cssText = 'font-variant-numeric:tabular-nums lining-nums;';
    const cell = document.createElement('div');
    cell.append(label, value);
    board.append(cell);
    cells[key] = { cell, label, value };
  }
  document.body.append(board);

  /** Each seat's name as this screen words it. */
  function names() {
    if (alone) return ['You'];
    if (bot) return ['You', 'Computer'];
    if (pass) return ['Player 1', 'Player 2'];
    return me === 0 ? ['You', 'Them'] : ['Them', 'You'];
  }
  /**
   * The names on the scorer. It stands at the far end and reads for the bowler, who with two iPads
   * sits at the other one: "You" there is the seat the table faces, whichever device draws it.
   */
  function scorerNames() {
    if (solo) return names();
    return table.facing === 0 ? ['You', 'Them'] : ['Them', 'You'];
  }
  const shortNames = () => (pass ? ['P1', 'P2'] : bot ? ['You', 'Comp.'] : names());

  /** The seat whose sheet is up: the one who just bowled while the machine works, else the one on turn. */
  const shownSeat = () => (table.phase === 'cycle' && table.last ? table.last.seat : match.turn);

  function updateBoard() {
    const g = sim.geo;
    const k = lane.scale;
    const near = showsLane();
    const turned = pass && table.facing === 1;
    const frameText = match.over ? '–' : `${Math.min(match.frames, table.phase === 'cycle' && table.last ? table.last.frame : match.frame)}/${match.frames}`;
    const key = [near, turned, table.spinning, viewW, viewH, k, g.x0, g.foulY, match.scores[0], match.scores[1], match.turn, match.over, frameText, alone ? best[match.frames] : 0].join('|');
    if (key === boardKey) return;
    boardKey = key;
    // The bowler's screen: the strip left of the approach. The watcher's: the strip beside the
    // lane on their left, which is the lane's right.
    let stripW;
    if (near) {
      lane.laneToScreen(g.x0 / 2, g.foulY + 0.52 * g.approach, spot);
      stripW = g.x0 * k;
    } else {
      lane.laneToScreen(g.gx1 + (g.W - g.gx1) / 2, 0.62 * g.H, spot);
      stripW = (g.W - g.gx1) * k;
    }
    const w = Math.max(44, Math.min(120, stripW - 12));
    const small = w < 76;
    board.style.width = `${w}px`;
    board.style.left = `${Math.round(spot.x)}px`;
    board.style.top = `${Math.round(spot.y)}px`;
    board.style.transform = `translate(-50%,-50%)${turned ? ' rotate(180deg)' : ''}`;
    board.style.display = table.spinning ? 'none' : 'block';
    let first = true;
    for (const c of Object.values(cells)) {
      c.label.style.marginTop = first ? '0' : '5px';
      c.label.style.fontSize = small ? '9px' : '11px';
      c.value.style.fontSize = small ? '16px' : '22px';
      first = false;
    }
    const nm = shortNames();
    cells.a.label.textContent = alone ? 'Score' : nm[0];
    cells.a.value.textContent = String(match.scores[0]);
    cells.b.label.textContent = alone ? 'Best' : nm[1];
    cells.b.value.textContent = alone ? String(best[match.frames] || 0) : String(match.scores[1]);
    cells.frame.label.textContent = 'Frame';
    cells.frame.value.textContent = frameText;
    const on = match.over ? -1 : match.turn;
    cells.a.value.style.color = on === 0 ? 'var(--brass-light)' : 'var(--chalk)';
    cells.b.value.style.color = !alone && on === 1 ? 'var(--brass-light)' : 'var(--chalk)';
  }

  // The result card.
  const over = document.createElement('div');
  over.className = 'overlay hidden';
  over.setAttribute('role', 'dialog');
  over.setAttribute('aria-modal', 'true');
  over.setAttribute('aria-label', 'Game over');
  const card = document.createElement('div');
  card.className = 'card';
  const overTitle = document.createElement('h2');
  overTitle.className = 'card-title';
  const overScore = document.createElement('p');
  overScore.className = 'card-text';
  overScore.style.cssText = 'font-size:34px;font-variant-numeric:tabular-nums lining-nums;margin:0;';
  const overNote = document.createElement('p');
  overNote.className = 'note';
  const overSheets = document.createElement('div');
  overSheets.style.cssText = 'display:flex;flex-direction:column;gap:8px;width:100%;';
  const btnAgain = document.createElement('button');
  btnAgain.type = 'button';
  btnAgain.className = 'btn primary';
  btnAgain.textContent = 'Bowl again';
  btnAgain.addEventListener('click', () => restart());
  const btnLeave = document.createElement('button');
  btnLeave.type = 'button';
  btnLeave.className = 'btn';
  btnLeave.textContent = solo ? 'Leave game' : 'Leave table';
  btnLeave.addEventListener('click', () => onLeave && onLeave());
  card.append(overTitle, overScore, overNote, overSheets, btnAgain, btnLeave);
  over.append(card);
  document.body.append(over);

  /** One player's finished sheet as a row of boxes: the marks above, the running total below. */
  function sheetRow(name, sheet) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:stretch;gap:3px;width:100%;';
    const who = document.createElement('div');
    who.textContent = name;
    who.style.cssText = 'flex:0 0 5.4em;align-self:center;text-align:left;font-size:13px;color:var(--dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
    row.append(who);
    for (const f of sheet) {
      const box = document.createElement('div');
      box.style.cssText =
        'flex:1 1 0;min-width:0;border:1px solid var(--brass-dark);border-radius:4px;padding:2px 0;text-align:center;' +
        'font-variant-numeric:tabular-nums lining-nums;line-height:1.15;';
      const marks = document.createElement('div');
      marks.textContent = f.marks.join(' ') || ' ';
      marks.style.cssText = 'font-size:11px;color:var(--brass-light);letter-spacing:0.02em;';
      const cum = document.createElement('div');
      cum.textContent = f.cum == null ? ' ' : String(f.cum);
      cum.style.cssText = 'font-size:14px;';
      box.append(marks, cum);
      row.append(box);
    }
    return row;
  }

  function verdict(score, max) {
    const share = score / max;
    if (share >= 1) return 'A perfect game.';
    if (share >= 0.73) return 'That is a league bowler’s game.';
    if (share >= 0.55) return 'A very good game.';
    if (share >= 0.4) return 'A solid game.';
    return 'Every frame bowled.';
  }

  function showOver() {
    overShown = true;
    // Pass and play: the card faces the bowler who finished, as the help and the totals do.
    card.style.transform = pass && table.facing === 1 ? 'rotate(180deg)' : '';
    const nm = names();
    const s = match.scores;
    if (alone) {
      const n = match.frames;
      newBest = s[0] > best[n];
      if (newBest) {
        best[n] = s[0];
        saveJson(BEST_KEY, best);
        boardKey = '';
      }
      overTitle.textContent = 'Game over';
      overScore.textContent = String(s[0]);
      overNote.textContent = newBest ? `A new high score on this iPad for ${n} frames.` : `${verdict(s[0], match.max)} Best on this iPad: ${best[n]}.`;
      sfx.win();
    } else {
      const w = match.winner;
      if (w == null) overTitle.textContent = 'A tie';
      else if (pass) overTitle.textContent = `Player ${w + 1} wins`;
      else if (bot) overTitle.textContent = w === 0 ? 'You win' : 'The computer wins';
      else overTitle.textContent = w === me ? 'You win' : 'You lose';
      const mine = solo ? 0 : me;
      overScore.textContent = `${s[mine]} – ${s[1 - mine]}`;
      overNote.textContent = '';
      // Pass and play has a winner at the table either way.
      if (w == null || pass || w === mine) sfx.win();
      else sfx.lose();
    }
    overSheets.textContent = '';
    for (let seat = 0; seat < players; seat++) overSheets.append(sheetRow(nm[seat], match.sheet(seat)));
    over.classList.remove('hidden');
  }

  function hideOver() {
    overAt = 0;
    overShown = false;
    newBest = false;
    over.classList.add('hidden');
  }

  // --- help -----------------------------------------------------------------------------------
  /** Which line of help is due on this screen, or ''. */
  function helpDue() {
    if (overShown || table.phase !== 'roll' || !showsLane()) return '';
    if (bot && match.turn === BOT_SEAT) return 'bot';
    if (!fingerCanRoll()) return '';
    const mine = !rolled[fingerSeat()]; // each person's first ball
    if (mine) return pass ? `first${match.turn}` : 'first';
    if (!rackTold && match.ball === 1) return 'rack';
    return pass && match.ball === 1 ? `turn${match.turn}` : '';
  }

  function helpText(key) {
    if (key === 'bot') return 'The computer is bowling.';
    if (key === 'rack') return 'Tap a ball on the rack to bowl with that one.';
    if (key.startsWith('first')) {
      const who = pass ? `Player ${Number(key.slice(5)) + 1}: t` : 'T';
      return `${who}ouch the approach and flick. Curl your finger as you let go to hook the ball.`;
    }
    if (key.startsWith('turn')) return `Player ${Number(key.slice(4)) + 1}: your frame.`;
    return '';
  }

  // --- sound: each iPad plays what happens on its own screen ------------------------------------
  /** Is this place on the lane drawn on this screen? */
  function here(y) {
    if (solo) return true;
    lane.laneToScreen(sim.geo.cx, y, spot);
    return spot.y >= 0 && spot.y <= viewH;
  }
  const loud = (speed, full) => Math.max(0.1, Math.min(1, speed / (full * sim.geo.s)));
  const deckHere = () => here(sim.geo.headY);
  const rackHere = () => here(sim.geo.ret.y1);

  /** A new match on this table. On two iPads either player may ask; the host starts it. */
  function restart() {
    if (thrower.held) thrower.cancel();
    hand = null;
    botPlan = null;
    if (o.mode === 'guest' && o.peerPresent && !o.peerPresent() && o.onNotice) o.onNotice('Waiting for the other iPad…');
    table.again();
  }

  /** What the table reports: CONTRACT-bowling section 7. */
  function onEvent(type, data) {
    if (!view || !thrower) return; // the table's own start-up, before the rest exists
    switch (type) {
      case 'cfg':
        view.setGeo(sim.geo, table.tuning);
        thrower.setGeo(sim.geo, throwTuning());
        placeHint();
        boardKey = '';
        sheetKey = '';
        break;
      case 'cancelInput':
        if (thrower.held) thrower.cancel();
        hand = null;
        botPlan = null;
        break;
      case 'notice':
        if (o.onNotice) o.onNotice(data.text);
        break;
      case 'adopt':
        // A guest tells the host its ball once it knows which match it is in.
        if (!colorSent) {
          colorSent = true;
          // Two balls of one colour would be hard to tell apart on the rack: the guest takes the
          // next one along for this game (its saved choice is kept for next time).
          const mine = myColor === match.colors[1 - me] ? (myColor + 1) % BALL_COLORS : myColor;
          if (match.colors[me] !== mine) table.setBall(mine, me);
        }
        sheetKey = '';
        boardKey = '';
        break;
      case 'restart':
        hideOver();
        helpKey = '';
        rolled[0] = rolled[1] = false;
        for (let i = 0; i < BALL_COLORS; i++) rackModel.colors[i] = i;
        call = null;
        ret = null;
        botPlan = null;
        foulAt = -1e9;
        sheetKey = '';
        sfx.quiet();
        break;
      case 'ball':
        if (data && (solo || data.seat === me)) sfx.pick();
        break;
      case 'roll':
        thrownColor = match.colors[data.seat] | 0;
        rolled[data.seat] = true;
        // The rack is a queue: the balls behind the thrown one roll down a place toward the
        // bowler, and the thrown one comes home to the place by the hood.
        {
          const at = rackModel.colors.indexOf(thrownColor);
          if (at >= 0) {
            rackModel.colors.splice(at, 1);
            rackModel.colors.push(thrownColor);
          }
        }
        lastCrashAt = -1e9;
        if (sim.ball && here(sim.ball.y)) sfx.release(loud(Math.hypot(sim.ball.vx, sim.ball.vy), 2600));
        break;
      case 'foul':
        foulAt = clockMs;
        if (here(sim.geo.foulY)) sfx.buzzer();
        if (data.seat === fingerSeat() || solo) setHint('Foul: your finger crossed the line. That ball scores nothing.', HINT_MS);
        break;
      case 'hit':
        if (!deckHere()) break;
        // The first contact is the crash; the ball's later knocks through the rack are part of it.
        if (clockMs - lastCrashAt > CRASH_GAP_MS) sfx.hit(loud(data.speed, 2200));
        else sfx.clack(loud(data.speed, 2200) * 0.8);
        lastCrashAt = clockMs;
        break;
      case 'clack':
        if (deckHere()) sfx.clack(loud(data.speed, 1500));
        break;
      case 'wall':
        if (deckHere()) sfx.wall(loud(data.speed, 1500));
        break;
      case 'fall':
        if (deckHere()) sfx.fall();
        break;
      case 'gutter':
        if (sim.ball && here(sim.ball.y)) sfx.gutter();
        break;
      case 'pit':
        if (deckHere()) sfx.pit(loud(data.speed, 2200));
        startReturn();
        break;
      case 'gone':
        // A ball that died on the lane comes home too.
        if (!ret) startReturn();
        break;
      case 'result': {
        const kind = callFor(data);
        if (kind) {
          call = { kind, t0: clockMs };
          // The bowler's iPad makes the call, so two iPads are never a beat apart.
          if (showsLane()) sfx.call(kind, look());
        }
        sheetKey = '';
        break;
      }
      case 'cycle':
        if (deckHere()) sfx.cycle(data.plan);
        break;
      case 'spin':
        // The table itself turning is the room's sound, the same for every game.
        if (o.audio && o.audio.spin) o.audio.spin(data.durMs, data.delayMs);
        boardKey = '';
        break;
      case 'turn':
        boardKey = '';
        sheetKey = '';
        break;
      default:
      // cleared, set, off, rest, over, calib: nothing to do here
    }
  }

  function startReturn() {
    const plan = returnPlan();
    ret = { t0: clockMs, plan, color: thrownColor };
    if (rackHere()) sfx.returnBall(plan);
  }

  // --- the computer -----------------------------------------------------------------------------
  function planBotShot() {
    const g = sim.geo;
    try {
      const up = sim.standing();
      const standing = [];
      for (const p of sim.pins) if (up.includes(p.id)) standing.push({ id: p.id, x: p.x, y: p.y });
      const s = chooseShot({ geo: g, tuning: table.tuning, standing, level: bot, random: Math.random });
      if (s && [s.x, s.y, s.vx, s.vy].every((n) => Number.isFinite(n)) && s.vy < 0) return { ...s, spin: Number.isFinite(s.spin) ? s.spin : 0, foul: false };
    } catch (err) {
      console.error(err);
    }
    return { x: g.cx, y: g.foulY + 0.5 * g.r, vx: 0, vy: -0.6 * table.tuning.maxSpeed * g.s, spin: 0, foul: false };
  }

  /** The computer takes its turn like a person: it waits, carries the ball across, swings and lets go. */
  function botTick(now, blocked) {
    if (!bot) return;
    if (match.turn !== BOT_SEAT || !table.canRoll(BOT_SEAT)) {
      if (botPlan && botPlan.shot) hand = null;
      botPlan = null;
      return;
    }
    if (blocked) {
      if (botPlan && botPlan.shot) hand = null;
      botPlan = null;
      return;
    }
    if (!botPlan) {
      botPlan = { thinkUntil: now + BOT_THINK_MIN_MS + Math.random() * (BOT_THINK_MAX_MS - BOT_THINK_MIN_MS), shot: null, t0: 0 };
      return;
    }
    if (!botPlan.shot) {
      if (now < botPlan.thinkUntil) return;
      botPlan.shot = planBotShot();
      botPlan.t0 = now;
      return;
    }
    const g = sim.geo;
    const shot = botPlan.shot;
    const u = (now - botPlan.t0) / BOT_WIND_MS;
    if (u >= 1) {
      botPlan = null;
      hand = null;
      table.roll(shot, BOT_SEAT);
      return;
    }
    // Across to the line of the shot, back, then forward to the release point.
    const a = Math.min(1, u / 0.4);
    const across = a * a * (3 - 2 * a);
    const swing = u > 0.4 ? (u - 0.4) / 0.6 : 0;
    const back = Math.sin(swing * Math.PI) * 1.6 * g.r * (1 - swing);
    const y = g.homeY + (shot.y - g.homeY) * swing * swing + back;
    if (!hand) hand = { x: g.homeX, y: g.homeY };
    hand.x = g.homeX + (shot.x - g.homeX) * across;
    hand.y = Math.min(g.holdMaxY, y);
  }

  // --- drawing ----------------------------------------------------------------------------------
  const scorerModel = { look: 0, nowMs: 0, frames: 10, players, sheets: [], names: [], scores: [0, 0], turn: 0, frame: 1, ball: 1, call: null, max: 300 };
  const callModel = { kind: '', t: 0 };
  const cycleModel = { kind: '', t: 0, plan: null };
  const retModel = { t: 0, plan: null, color: 0 };
  const rackModel = { colors: [], away: -1, pick: 0 };
  for (let i = 0; i < BALL_COLORS; i++) rackModel.colors.push(i);
  const frameModel = {
    nowMs: 0, ball: null, ballColor: 0, hand: null, pins: null, cycle: null, ret: null, rack: rackModel,
    canRoll: false, foulT: -1, scorer: scorerModel, call: null, callFlip: false,
  };

  function fillScorer(now) {
    const m = scorerModel;
    const key = `${table.epoch}|${match.count}|${match.over}|${match.frames}`;
    if (key !== sheetKey) {
      sheetKey = key;
      m.sheets.length = 0;
      for (let seat = 0; seat < players; seat++) m.sheets.push(match.sheet(seat));
    }
    const cyc = table.phase === 'cycle' && table.last;
    m.look = look();
    m.nowMs = now;
    m.frames = match.frames;
    m.names = scorerNames();
    m.scores[0] = match.scores[0];
    m.scores[1] = match.scores[1];
    m.turn = shownSeat();
    m.frame = cyc ? table.last.frame : match.frame;
    m.ball = cyc ? table.last.ball : match.ball;
    m.max = match.max;
    m.call = frameModel.call;
  }

  function draw(now) {
    const m = frameModel;
    if (call && now - call.t0 > CALL_MS) call = null;
    if (ret && now - ret.t0 > ret.plan.total) ret = null;
    m.nowMs = now;
    m.ball = sim.ball;
    m.hand = hand;
    m.pins = sim.pins;
    const turnColor = match.colors[match.turn] | 0;
    m.ballColor = sim.ball ? thrownColor : turnColor;
    if (table.cycle) {
      cycleModel.kind = table.cycle.kind;
      cycleModel.plan = table.cycle.plan;
      cycleModel.t = now - table.cycle.t0;
      m.cycle = cycleModel;
    } else {
      m.cycle = null;
    }
    if (ret) {
      retModel.t = now - ret.t0;
      retModel.plan = ret.plan;
      retModel.color = ret.color;
      m.ret = retModel;
    } else {
      m.ret = null;
    }
    m.canRoll = !overShown && fingerCanRoll() && !hand;
    rackModel.pick = turnColor;
    // The bowler's ball is off the rack while it is out on the lane, on its way home, in the hand,
    // or waiting on the approach for a touch (the view draws it there while `canRoll`).
    rackModel.away = sim.ball || ret ? thrownColor : hand || m.canRoll ? turnColor : -1;
    m.foulT = now - foulAt <= FOUL_LAMP_MS ? now - foulAt : -1;
    if (call) {
      callModel.kind = call.kind;
      callModel.t = now - call.t0;
      m.call = callModel;
    } else {
      m.call = null;
    }
    m.callFlip = !solo && !showsLane();
    fillScorer(now);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    view.drawBackdrop(ctx, canvas.width, canvas.height);
    lane.applyLaneTransform(ctx, pixelRatio);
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
    if (table.phase === 'over') {
      if (!overShown) {
        if (!overAt) overAt = now + OVER_CARD_MS;
        else if (now >= overAt && !sim.moving) showOver();
      }
    } else if (overShown || overAt) {
      hideOver(); // a new match started from the other iPad
    }
    const due = helpDue();
    if (due !== helpKey) {
      const text = helpText(due);
      if (text) {
        setHint(text, due === 'bot' ? 0 : HINT_MS * (due.startsWith('first') ? 2 : 1));
        if (due === 'rack') rackTold = true;
      } else if (helpKey === 'bot') {
        setHint('');
      }
      helpKey = due;
    }
    updateBoard();
  }

  /** How loud the roll is on this screen, 0 to 1. */
  function rollLevel() {
    const b = sim.ball;
    if (!b || b.st !== BALL.LANE || !here(b.y)) return 0;
    return Math.min(1, Math.hypot(b.vx, b.vy) / (table.tuning.maxSpeed * sim.geo.s));
  }

  placeHint();
  if (authority && o.onNotice) o.onNotice(`Look: ${LOOKS[look()]}. Three looks to compare: Menu, then Look.`);

  return {
    table,
    sim,
    match,
    lane,
    flick: thrower,
    sfx,
    mode,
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
    /** The look in use, by name. */
    get lookName() {
      return LOOKS[look()] || LOOKS[0];
    },

    /** One animation frame. `blocked`: a menu or sheet is open, so the finger does nothing. */
    frame(now, blocked) {
      if (disposed) return;
      const stop = blocked || overShown;
      if (stop && thrower.held) thrower.cancel();
      thrower.enabled = !stop && fingerCanRoll();
      botTick(now, stop || document.hidden);
      step(now);
      sfx.rolling(blocked ? 0 : rollLevel());
      draw(now);
    },

    /** Keeps the game deciding while the tab is hidden and frames have stopped. */
    backgroundTick(now) {
      if (disposed) return;
      sfx.rolling(0);
      clockMs = now;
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
      if (thrower.held) thrower.cancel();
      hand = null;
      table.setView(w, h);
      if (solo) table.requestCfg(worldFor(h), saved);
      else if (authority && cfg) table.requestCfg(cfg, saved);
      placeHint();
      boardKey = '';
    },

    restart,

    /** A slider moved. Saved at once; the lane is rebuilt once the slider rests. */
    setTuning(next) {
      if (!authority) return;
      saved = sanitizeTuning(next);
      saveJson(TUNING_KEY, saved);
      clearTimeout(tuneTimer);
      tuneTimer = setTimeout(() => {
        if (!disposed) table.requestCfg(null, saved);
      }, TUNE_REST_MS);
    },

    /** The sliders go back to the defaults; the look stays, it is not a slider. */
    resetTuning() {
      this.setTuning({ ...TUNING, look: saved ? saved.look : 0 });
    },

    /** The next of the three looks (the host's, or the only iPad's). Returns its name, or '' on a guest. */
    cycleLook() {
      if (!authority) return '';
      saved = sanitizeTuning({ ...saved, look: (saved.look + 1) % LOOKS.length });
      saveJson(TUNING_KEY, saved);
      clearTimeout(tuneTimer);
      table.requestCfg(null, saved);
      return LOOKS[saved.look];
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
      return !match.over && match.count > 0;
    },

    onMessage: (msg) => table.onMessage(msg),
    onPeer: (ev) => table.onPeer(ev),
    sync: () => table.sync(),
    resync: () => table.resync(),
    applyState: (msg) => table.applyState(msg),

    /** One iPad, one player: forget the saved best scores. */
    clearBest() {
      if (!best) return;
      best[5] = 0;
      best[10] = 0;
      newBest = false;
      saveJson(BEST_KEY, best);
      boardKey = '';
    },
    get best() {
      return best ? best[match.frames] || 0 : 0;
    },

    /** For the console and for tests: throw a ball without a finger. */
    roll(shot) {
      const g = sim.geo;
      const s = { x: g.cx, y: g.foulY, vx: 0, vy: -0.6 * table.tuning.maxSpeed * g.s, spin: 0, foul: false, ...shot };
      const was = hint.textContent;
      setHint('');
      const b = table.roll(s, solo ? match.turn : me);
      if (!b) setHint(was);
      return b;
    },

    dispose() {
      disposed = true;
      clearTimeout(tuneTimer);
      clearTimeout(hintTimer);
      unbind();
      canvas.removeEventListener('pointerdown', onRackDown);
      sfx.quiet();
      view.dispose();
      hint.remove();
      board.remove();
      over.remove();
    },
  };
}
