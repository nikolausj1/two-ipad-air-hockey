// Darts runner: this device's table (match, turn flow, the link to the other iPad), the throw,
// the view, the sound and a small DOM HUD, run from main.js. One iPad or two.
// See docs/rec-room/CONTRACT-darts.md section 12. The result card prints tickets from the booth (CONTRACT section 32).

import { waitForTickets } from '../../ticketlock.js';
import { bindFlickPointer } from '../../flick.js';
import { TUNING, TUNING_META, REF_W, REF_H, LOOKS, STYLES, STYLE_LABEL, SETS, THROW_MODES, sanitizeTuning, setSpec } from './tuning.js';
import { CALL_MS, INTRO_MS, LABEL_MS } from './cycle.js';
import { targetPoint, parseTarget } from './board.js';
import { createDartsTable } from './table.js';
import { createDartThrow } from './throw.js';
import { createDartsSounds } from './sounds.js';
import { createView } from './view.js';
import { canWebGL2 } from './view-fp3d.js';
import { chooseThrow } from './bot.js';
import { payout } from '../../tickets/payout.js';

const TUNING_KEY = 'recRoom.darts.tuning.v1';
const THROW_KEY = 'recRoom.darts.throw.v1'; // this device's way of throwing: 'aim' or 'flick'
const STYLE_KEY = 'recRoom.darts.style.v1'; // the view last used on this iPad (the host's, or the only iPad's)
const BEST_KEY = 'recRoom.darts.best.v1'; // one iPad, one player: the best result on this device, per game
const OVER_CARD_MS = 1400; // pause between the winning dart and the result card (the call is read first)
const TUNE_REST_MS = 250; // a slider must rest this long before the table is rebuilt
const HINT_MS = 5200;
/** What the floor says after a bust, by the rules' `why`: double out's rules are the usual surprise. */
const BUST_WHY = {
  over: 'that scored more than was left.',
  one: '1 left can never be finished on a double.',
  double: 'the last dart has to be a double (or the bull).',
};
// One iPad shows the table at half size, so a finger covers lane distance twice as fast as it
// does on two iPads. As in the other games: the dart leaves a little slower than the finger.
// A guess until it is tried on a real iPad; the Flick gain slider multiplies it.
const ONE_IPAD_FLICK = 0.7;
const BOT_FIRST_MIN_MS = 900; // the computer waits a moment before its first dart, like a person
const BOT_FIRST_MAX_MS = 1500;
const BOT_NEXT_MIN_MS = 450; // and a shorter one between darts
const BOT_NEXT_MAX_MS = 800;
const BOT_WIND_MS = 520; // the dart from the holder to the release point, a draw back and the throw
const FX_MS = 2500; // a burst or a 180's shower is over by then (cosmic.js has their own times)
const SCORE_SOUND_MS = 650; // chalk on the slate or the digits counting, per dart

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
export function loadDartsTuning() {
  return sanitizeTuning(loadJson(TUNING_KEY));
}

/** This device's way of throwing: the one it chose, or pure flick if it never chose (the owner, 2026-12-22). */
function loadThrowMode() {
  const v = loadJson(THROW_KEY);
  return THROW_MODES.includes(v) ? v : 'flick';
}

/**
 * The world on one iPad: as tall as the screen and always the reference shape, so the game is
 * the same table on any window (a browser tab, landscape). The lane view fits and centres it.
 */
function worldFor(h) {
  return { W: (h * REF_W) / REF_H, H: h, G: 0 };
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Where the result card sits: high on the screen (clear of the notch and the home bar), so the paper strip hangs a good way below it before it reaches the floor (CONTRACT 40). */
const CARD_TOP = 'calc(env(safe-area-inset-top, 0px) + 2.5vh)';
const CARD_BOTTOM = 'calc(env(safe-area-inset-bottom, 0px) + 2.5vh)';

/** What a best is filed under: a 501 double out is not a 301 straight out. */
function bestKey(match) {
  const o = match.opts || {};
  if (match.game === 'x01') return `x01-${o.start}-${o.out}`;
  return String(match.game);
}
/** Count-up keeps the highest total; the others the fewest darts. */
const higherIsBetter = (game) => game === 'countup';

/** A game's name as the card and the notices word it. */
function gameTitle(match) {
  const o = match.opts || {};
  if (match.game === 'x01') return `${o.start}${o.out === 'straight' ? ', straight out' : ', double out'}`;
  if (match.game === 'cricket') return o.points === false ? 'Cricket, no points' : 'Cricket';
  if (match.game === 'clock') return 'Round the Clock';
  return 'Count-Up';
}

/** What the caller says for a visit's total. */
function spoken(total) {
  if (total === 180) return 'One hundred and eighty!';
  if (!(total > 0)) return 'No score';
  return String(total);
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
 * @param {{game: string, opts: object}} [o.darts] which game (the authority's choice; a guest takes the host's)
 * @param {null|'easy'|'medium'|'hard'} [o.bot] one iPad: the computer is the other player
 * @param {boolean} [o.pass] one iPad: two people, a player at each end
 * @param {{W:number,H:number,G:number}} [o.cfg] two iPads: the world (the host's screen and gap)
 * @param {object} [o.tuning] guest: the host's tuning
 * @param {number} [o.style] the view to start in (0 Classic, 1 First person); wins over the saved one. A guest passes the host's `cfg.style`
 * @param {number} [o.look] the scene to start in (an index into LOOKS); wins over the saved one. A guest takes the host's from its tuning
 * @param {(msg: object) => boolean} [o.send]
 * @param {() => number|null} [o.rtt]
 * @param {() => boolean} [o.peerPresent]
 * @param {(text: string) => void} [o.onNotice] one line for the shell's toast
 * @param {object} [o.tickets] the ticket booth (tickets/booth.js); without it the card prints nothing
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
  const want = o.darts && typeof o.darts === 'object' ? o.darts : {};
  let viewW = o.cw;
  let viewH = o.ch;
  let pixelRatio = o.dpr;
  let saved = authority ? loadDartsTuning() : null; // what the sliders show and store
  // The scene picked before the game is there from the first frame, so the match opens with that scene's own sound
  // (the pub's doors, the arcade's coin), here and on a guest.
  if (authority && Number.isInteger(o.look) && o.look !== saved.look && LOOKS[o.look]) {
    saved = sanitizeTuning({ ...saved, look: o.look });
    saveJson(TUNING_KEY, saved);
  }
  let throwMode = loadThrowMode();
  const askedStyle = Number.isInteger(o.style) && o.style >= 0 && o.style < STYLES.length ? o.style : authority && STYLES[loadJson(STYLE_KEY)] ? loadJson(STYLE_KEY) : 0;
  // First person draws its darts in WebGL2. A device without it plays the classic view and says so
  // (the host or the only iPad stays in Classic; a guest shows Classic while the host plays first person).
  const fpOk = canWebGL2();
  const NO_FP = 'First person needs WebGL2, which this iPad does not have: the overhead view is shown.';
  let fpToldNo = false;
  const startStyle = askedStyle === 1 && !fpOk && authority ? 0 : askedStyle;

  let hand = null; // { x, y, set }: the dart held under a finger (or the computer's, held)
  let call = null; // { kind, text, t0, spots } while a call is up
  let hitFx = null; // { x, y, ring, big, seed, t0 } Cosmic: the burst where a scoring dart landed
  let maxAt = 0; // Cosmic: when a 180 was thrown, or 0
  let label = null; // { x, y, text, t0 } the last dart's score beside it
  let intro = null; // { t0 } while the match opens
  let introDue = true; // an intro starts at the next frame (the clock is the frame's)
  let warmDue = true; // the view bakes ahead (the mat's markings, the doors) in the next frame drawn
  let changedAt = 0; // when the scorer's numbers last changed
  let scoreSoundAt = 0; // the scorer's own sound is due (chalk, digits), or 0
  let pullSound = null; // { at, n } the darts coming out are due to be heard
  let overAt = 0; // when the result card is due, or 0
  let overShown = false;
  let tuneTimer = 0;
  let hintTimer = 0;
  let disposed = false;
  let stripKey = '';
  let helpKey = '';
  let sumKey = '';
  const thrown = [false, false]; // by seat: has thrown a dart this match
  let blockedNow = false; // a menu or sheet is up: the finger does nothing
  let botPlan = null; // { thinkUntil, th, t0 }
  let bustLine = ''; // the floor's line after a bust, while it may still be up
  let aimSent = false; // this device is streaming its aim ring
  let view = null;
  let thrower = null;
  let clockMs = 0;
  const best = alone ? loadJson(BEST_KEY) || {} : null;
  let newBest = false;
  const sfx = createDartsSounds(o.audio || { output: null });
  const spot = { x: 0, y: 0 };

  const table = createDartsTable({
    mode,
    cfg: solo ? worldFor(viewH) : o.cfg,
    tuning: authority ? saved : o.tuning,
    style: startStyle,
    view: { w: viewW, h: viewH },
    players,
    game: want.game,
    opts: want.opts,
    botSeat: bot ? BOT_SEAT : null,
    turns: !solo || pass,
    send: o.send,
    rtt: o.rtt,
    peerPresent: o.peerPresent,
    on: onEvent,
  });
  const { match, lane } = table;
  const me = table.localSeat();
  // What the tickets are paid for, counted once per finished visit as the 'result' events arrive
  // (both iPads get them; a guest that rejoined mid-match may have missed some) and cleared on a
  // new match. `counted` is the last dart number seen, so a visit is never counted twice.
  const facts = [freshFacts(), freshFacts()];
  let counted = 0;
  function freshFacts() {
    return { visits: 0, bulls: 0, doubleBulls: 0, tons: 0, maxes: 0 };
  }
  function countVisit(res) {
    if (!res || !res.visitEnd || !(res.n > counted)) return;
    counted = res.n;
    const lv = match.lastVisit;
    if (!lv || lv.seat !== res.seat || !facts[lv.seat]) return;
    const f = facts[lv.seat];
    f.visits += 1;
    for (const h of lv.hits || []) {
      if (h.ring === 'outer') f.bulls += 1; // the 25 ring
      else if (h.ring === 'bull') f.doubleBulls += 1; // the 50
    }
    if (!lv.bust && (match.game === 'x01' || match.game === 'countup')) {
      if (lv.total === 180) f.maxes += 1;
      else if (lv.total >= 100 && lv.total < 180) f.tons += 1;
    }
  }

  const geo = () => table.geo;
  view = createView({ geo: geo(), tuning: table.tuning });
  /** The view this iPad shows: first person only where it can be drawn. */
  const fpShown = () => table.style === 1 && fpOk;
  function tellNoFp() {
    if (fpToldNo || fpOk || (table.style !== 1 && askedStyle !== 1)) return;
    fpToldNo = true;
    if (o.onNotice) o.onNotice(NO_FP);
  }

  /** The seat a finger on this device throws for right now. */
  const fingerSeat = () => (solo ? match.turn : me);
  const look = () => table.tuning.look | 0;
  const isBotTurn = () => !!bot && match.turn === BOT_SEAT;
  const introOn = () => introDue || intro !== null;
  /** The table faces this seat: this screen is the thrower's end (two iPads). */
  const showsThrower = () => solo || table.facing === me;

  /** Is this place on the table drawn on this screen? */
  function here(y) {
    if (solo) return true;
    lane.laneToScreen(geo().cx, y, spot);
    return spot.y >= 0 && spot.y <= viewH;
  }
  const boardHere = () => here(geo().by);
  const matHere = () => here(geo().pad.cy);

  /**
   * May a dart be taken on this screen now? This thrower's turn, the table facing them and not
   * turning, the board empty of the last visit, the match's opening over. Never the computer's turn.
   */
  function takeContext() {
    if (disposed || overShown || match.over || table.calibOn || isBotTurn() || introOn()) return false;
    if (table.phase !== 'throw') return false;
    if (match.turn !== fingerSeat()) return false;
    if (table.turns && (table.facing !== match.turn || table.turnPending)) return false;
    return true;
  }
  const canTake = () => !blockedNow && takeContext();

  function dropHand() {
    hand = null;
  }

  thrower = createDartThrow({
    geo: geo(),
    tuning: table.tuning,
    mode: throwMode,
    set: table.sets[fingerSeat()] | 0,
    gain: solo ? ONE_IPAD_FLICK : 1,
    onHold: (x, y) => {
      if (!hand) hand = { x, y, set: table.sets[fingerSeat()] | 0 };
      hand.x = x;
      hand.y = y;
    },
    onThrow: (th) => {
      dropHand();
      const seat = fingerSeat();
      const was = hint.textContent;
      setHint('');
      if (!table.throwDart({ ...th, set: table.sets[seat] | 0 }, seat)) setHint(was);
    },
    // Let go too slowly to be a throw: the dart goes back in the holder.
    onLift: () => {
      dropHand();
      if (!thrown[fingerSeat()]) setHint('Flick toward the board to throw.', HINT_MS);
    },
    onCancel: () => dropHand(),
  });

  /** Which house-set chip a touch is on, or -1. */
  function chipAt(x, y) {
    const chips = geo().chips;
    for (let i = 0; i < chips.length; i++) {
      const c = chips[i];
      const reach = 1.2 * c.r;
      if ((x - c.x) * (x - c.x) + (y - c.y) * (y - c.y) <= reach * reach) return i;
    }
    return -1;
  }

  const laneThrow = {
    // One gesture: a finger on the floor behind the oche takes the next dart; a flick throws it.
    // A touch on one of the three chips chooses this thrower's house darts instead.
    down: (x, y, t) => {
      if (!canTake() || table.flight) return false;
      const seat = fingerSeat();
      const chip = chipAt(x, y);
      if (chip >= 0) {
        if (chip !== (table.sets[seat] | 0) && table.setDarts(chip, seat)) {
          if (matHere()) sfx.take();
          if (o.onNotice) o.onNotice(`${SETS[chip].name} darts, ${SETS[chip].grams} g`);
        }
        return false;
      }
      thrower.setGeo(geo(), table.tuning);
      thrower.setMode(throwMode);
      thrower.setSet(table.sets[seat] | 0);
      if (!thrower.down(x, y, t)) return false;
      if (!hand) hand = { x, y, set: table.sets[seat] | 0 };
      if (matHere()) sfx.take();
      return true;
    },
    move: (x, y, t) => thrower.move(x, y, t),
    up: (t) => thrower.up(t),
    cancel: () => thrower.cancel(),
    get held() {
      return thrower.held;
    },
  };
  const unbind = bindFlickPointer(canvas, lane, laneThrow);

  // --- DOM: one line of help, the two score strips, the result card ---------------------------
  const hint = document.createElement('div');
  hint.setAttribute('aria-live', 'polite');
  hint.style.cssText =
    'position:fixed;z-index:4;pointer-events:none;box-sizing:border-box;padding:10px 12px;border-radius:10px;' +
    'background:var(--slate);border:1px solid var(--brass-dark);color:var(--chalk);font-family:var(--serif);' +
    'font-size:17px;line-height:1.3;text-align:center;display:none;transform:translate(-50%,-100%);opacity:0.94;';
  document.body.append(hint);

  /** Pass and play: the second player sits at the top edge, so what is for the thrower is turned to them. */
  const throwerTurned = () => pass && table.facing === 1;

  /**
   * The help stands on the top edge of the mat, on the thrower's screen and turned to face them:
   * it grows away from the mat, so it never reaches the score strip further up the floor.
   */
  function placeHint() {
    const g = geo();
    const k = lane.scale;
    lane.laneToScreen(g.cx, g.pad.cy - g.pad.half + 0.012 * g.H, spot);
    const w = Math.max(170, Math.min(360, 0.8 * g.W * k));
    hint.style.width = `${w}px`;
    hint.style.left = `${Math.round(spot.x)}px`;
    hint.style.top = `${Math.round(spot.y)}px`;
    hint.style.transform = throwerTurned() ? 'translate(-50%,0) rotate(180deg)' : 'translate(-50%,-100%)';
  }

  /** One line over the floor. `ms` 0 keeps it until replaced. */
  function setHint(text, ms = 0) {
    clearTimeout(hintTimer);
    if (text) placeHint();
    hint.textContent = text || '';
    hint.style.display = text ? 'block' : 'none';
    if (text && ms > 0) hintTimer = setTimeout(() => setHint(''), ms);
  }

  /**
   * A score strip: three cells (a name over a number, twice, and the darts in hand). The
   * thrower's lies along the floor in front of the oche; the watcher's stands in the corner
   * beside the board, the right way up for whoever sits at that end.
   */
  function makeStrip(row) {
    const el = document.createElement('div');
    el.style.cssText =
      'position:fixed;z-index:4;pointer-events:none;box-sizing:border-box;border-radius:8px;display:none;' +
      'background:var(--slate);border:1px solid var(--brass-dark);color:var(--chalk);font-family:var(--serif);' +
      `text-align:center;line-height:1.1;white-space:nowrap;${row ? 'display:none;flex-direction:row;align-items:center;justify-content:space-around;padding:5px 6px;' : 'padding:6px 2px;'}`;
    const cells = {};
    for (const key of ['a', 'b', 'c']) {
      const lab = document.createElement('div');
      lab.style.cssText = 'letter-spacing:0.08em;text-transform:uppercase;color:var(--dim);';
      const value = document.createElement('div');
      value.style.cssText = 'font-variant-numeric:tabular-nums lining-nums;';
      const cell = document.createElement('div');
      cell.style.cssText = row ? 'flex:1 1 0;min-width:0;' : '';
      cell.append(lab, value);
      el.append(cell);
      cells[key] = { cell, label: lab, value };
    }
    document.body.append(el);
    return { el, cells, row };
  }
  const stripNear = makeStrip(true);
  const stripFar = makeStrip(false);

  /** Each seat's name as this screen words it. */
  function names() {
    if (alone) return ['You'];
    if (bot) return ['You', 'Computer'];
    if (pass) return ['Player 1', 'Player 2'];
    return me === 0 ? ['You', 'Them'] : ['Them', 'You'];
  }
  /**
   * The names on the scoreboard. It hangs at the far end and reads for the thrower, who with two
   * iPads sits at the other one: "You" there is the seat the table faces, whichever device draws it.
   */
  function scorerNames() {
    if (solo) return names();
    return table.facing === 0 ? ['You', 'Them'] : ['Them', 'You'];
  }
  const shortNames = () => (pass ? ['P1', 'P2'] : bot ? ['You', 'Comp.'] : names());

  /** The seat whose visit is up: the one who just threw while the darts are read and pulled, else the one on turn. */
  const shownSeat = () => ((table.phase === 'pull' || table.phase === 'spin') && table.last ? table.last.seat : match.turn);

  /** The one number that says how a seat stands, as a short string. */
  function headline(seat) {
    const s = match.scores[seat];
    if (match.game === 'clock') {
      const sum = sums()[seat];
      const next = sum ? sum.next : 0;
      return next === 0 ? 'Done' : next === 25 ? 'Bull' : String(next);
    }
    if (match.game === 'cricket' && (alone || (match.opts && match.opts.points === false))) {
      const sum = sums()[seat];
      return `${sum ? sum.closed : 0}/7`;
    }
    return String(s);
  }
  /** What that number is called on the strip. */
  function headWord() {
    if (match.game === 'clock') return 'Next';
    if (match.game === 'cricket' && (alone || (match.opts && match.opts.points === false))) return 'Closed';
    if (match.game === 'x01') return 'Left';
    return 'Score';
  }

  /** The summaries, rebuilt only when the match has moved. */
  const sumList = [];
  function sums() {
    const key = `${table.epoch}|${match.count}|${match.over}|${match.turn}|${match.game}|${match.leg}`;
    if (key !== sumKey || sumList.length !== players) {
      sumKey = key;
      sumList.length = 0;
      for (let seat = 0; seat < players; seat++) sumList.push(match.summary(seat));
    }
    return sumList;
  }

  function bestText() {
    const v = best ? best[bestKey(match)] : 0;
    return v > 0 ? String(v) : '–';
  }

  function fillStrip(strip, w, small) {
    const c = strip.cells;
    let first = true;
    for (const cell of Object.values(c)) {
      cell.label.style.marginTop = first || strip.row ? '0' : '5px';
      cell.label.style.fontSize = small ? '9px' : '11px';
      cell.value.style.fontSize = small ? '16px' : '22px';
      first = false;
    }
    const nm = shortNames();
    c.a.label.textContent = alone ? headWord() : nm[0];
    c.a.value.textContent = headline(0);
    c.b.label.textContent = alone ? 'Best' : nm[1];
    c.b.value.textContent = alone ? bestText() : headline(1);
    const on = match.over ? -1 : shownSeat();
    c.a.value.style.color = on === 0 ? 'var(--brass-light)' : 'var(--chalk)';
    c.b.value.style.color = !alone && on === 1 ? 'var(--brass-light)' : 'var(--chalk)';
    // The darts still to throw this visit, as pips.
    const left = match.over || table.phase !== 'throw' && table.phase !== 'fly' ? 0 : match.dartsLeft - (table.flight ? 1 : 0);
    c.c.label.textContent = 'Darts';
    c.c.value.textContent = '●'.repeat(clamp(left, 0, 3)) + '○'.repeat(3 - clamp(left, 0, 3));
    c.c.value.style.letterSpacing = '0.12em';
    c.c.value.style.fontSize = small ? '11px' : '14px';
    strip.el.style.width = `${w}px`;
  }

  function updateStrips() {
    const g = geo();
    const k = lane.scale;
    const key = [
      table.spinning, !!call, viewW, viewH, k, g.W, g.H, table.facing, match.scores[0], match.scores[1], match.turn, match.over,
      match.dartsLeft, table.phase, !!table.flight, match.count, table.epoch, match.game, alone ? bestText() : '',
      fpShown() ? `${hint.style.display}${hint.textContent.length}${hint.style.top}${hint.style.width}` : '',
    ].join('|');
    if (key === stripKey) return;
    stripKey = key;
    // The thrower's strip, on the floor in front of the oche.
    lane.laneToScreen(g.hudNear.x, g.hudNear.y, spot);
    // A call is read off the same stretch of floor: the strip steps aside for it.
    const nearOn = !table.spinning && !call && spot.y >= 0 && spot.y <= viewH;
    stripNear.el.style.display = nearOn ? 'flex' : 'none';
    if (nearOn) {
      const w = Math.max(150, Math.min(300, 0.36 * g.base * k));
      fillStrip(stripNear, w, w < 220);
      stripNear.el.style.left = `${Math.round(spot.x)}px`;
      stripNear.el.style.top = `${Math.round(spot.y)}px`;
      stripNear.el.style.transform = `translate(-50%,-50%)${throwerTurned() ? ' rotate(180deg)' : ''}`;
      // First person: the help stands near the strip on a narrow screen. Never touch it: slide the strip off it, at least 8 px clear.
      if (fpShown() && hint.style.display !== 'none') {
        const hr = hint.getBoundingClientRect(), sr = stripNear.el.getBoundingClientRect();
        const GAP = 8;
        if (sr.right + GAP > hr.left && sr.left - GAP < hr.right && sr.bottom + GAP > hr.top && sr.top - GAP < hr.bottom) {
          const dy = sr.top + sr.height / 2 < hr.top + hr.height / 2 ? hr.top - GAP - sr.bottom : hr.bottom + GAP - sr.top;
          stripNear.el.style.top = `${Math.round(spot.y + dy)}px`;
        }
      }
    }
    // The watcher's, in the corner beside the board. Nobody sits there against the computer or alone.
    lane.laneToScreen(g.hudFar.x, g.hudFar.y, spot);
    const farOn = !table.spinning && (pass || !solo) && spot.y >= 0 && spot.y <= viewH;
    stripFar.el.style.display = farOn ? 'block' : 'none';
    if (farOn) {
      const w = Math.max(44, Math.min(120, 0.15 * g.base * k));
      fillStrip(stripFar, w, w < 76);
      stripFar.el.style.left = `${Math.round(spot.x)}px`;
      stripFar.el.style.top = `${Math.round(spot.y)}px`;
      // Pass and play: the watcher sits opposite the thrower.
      stripFar.el.style.transform = `translate(-50%,-50%)${pass && table.facing === 0 ? ' rotate(180deg)' : ''}`;
    }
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
  const btnAgain = document.createElement('button');
  btnAgain.type = 'button';
  btnAgain.className = 'btn primary';
  btnAgain.textContent = 'Play again';
  btnAgain.addEventListener('click', () => restart());
  const btnLeave = document.createElement('button');
  btnLeave.type = 'button';
  btnLeave.className = 'btn';
  btnLeave.textContent = 'Change game'; // main.js keeps the link to the other iPad and shows the games
  btnLeave.addEventListener('click', () => onLeave && onLeave());
  // The tickets: a strip per seat that prints on this iPad (CONTRACT section 32.8), hanging from the
  // card's bottom edge: one centred, two at 30% and 70% with seat 0 on the left. Each strip's label
  // and receipt sit on the card, under a heading when there are two. The card sits in the upper part
  // of the screen so a few tickets show below it.
  const overTickets = document.createElement('div');
  overTickets.style.cssText = 'display:flex;gap:12px;width:100%;';
  const printing = []; // { seat, strip, hole, paper }
  const HOLE_W = (typeof window !== 'undefined' && window.innerWidth < 500) ? 54 : 68; // a phone's smaller paper hangs further before the floor (CONTRACT 40); // the dispenser bezel's width; the opening is 6 px less (CONTRACT 36.3)
  // The paper strips' layer: above the dim and the card (.overlay is z-index 20), under the corner stacks (30).
  const tixLayer = document.createElement('div');
  tixLayer.style.cssText = 'position:fixed;inset:0;z-index:22;pointer-events:none;';
  let cardTurned = false;
  let overWatch = null;
  if (o.tickets) {
    const seats = [];
    for (let seat = 0; seat < players; seat++) {
      const who = o.tickets.whoOf(seat, solo ? 0 : me);
      if (who) seats.push({ seat, who });
    }
    seats.forEach(({ seat, who }, i) => {
      const strip = o.tickets.strip(who, { paper: 'orange', kind: 'paper' }); // darts' ticket stock (CONTRACT 33.5a)
      const entry = { seat, strip, hole: null, paper: typeof strip.layout === 'function' };
      printing.push(entry);
      const col = document.createElement('div');
      col.style.cssText = 'flex:1 1 0;min-width:0;text-align:center;';
      if (seats.length > 1) {
        const head = document.createElement('div');
        head.textContent = pass ? `Player ${seat + 1}` : who === 'bot' ? 'Computer' : 'You';
        head.style.cssText = 'font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:var(--dim);';
        col.append(head);
      }
      strip.label.style.cssText += ';margin:2px 0 0;';
      strip.receipt.style.cssText += ';margin:2px 0 0;font-size:12px;color:#cfc3a6;';
      col.append(strip.label, strip.receipt);
      overTickets.append(col);
      // The dispenser slot: a dark opening in a metal bezel on the card's bottom edge (its top edge as
      // seen when the card is turned). The paper strip comes out of it; the DOM strip hangs from a
      // 0x0 mount in its middle.
      const hole = document.createElement('div');
      hole.style.cssText =
        `position:absolute;left:${seats.length === 1 ? 50 : i === 0 ? 30 : 70}%;bottom:-8px;width:${HOLE_W}px;height:14px;margin-left:${-HOLE_W / 2}px;` +
        'box-sizing:border-box;padding:3px;border-radius:5px;pointer-events:none;' +
        'background:linear-gradient(180deg,#e2dccb,#8f8873 48%,#4b4639);' +
        'box-shadow:0 2px 4px rgba(0,0,0,0.6),inset 0 1px 0 rgba(255,255,255,0.55),inset 0 -1px 0 rgba(0,0,0,0.5);';
      const dark = document.createElement('div');
      dark.style.cssText = 'width:100%;height:100%;border-radius:2px;background:#050403;box-shadow:inset 0 2px 3px #000;';
      hole.append(dark);
      entry.hole = hole;
      if (entry.paper) tixLayer.append(strip.el);
      else {
        const mount = document.createElement('div');
        mount.style.cssText = 'position:absolute;left:50%;top:50%;width:0;height:0;';
        mount.append(strip.el);
        hole.append(mount);
      }
      card.append(hole);
    });
  }
  card.append(overTitle, overScore, overNote, overTickets, btnAgain, btnLeave);
  // no new game while another player's tickets are still on a strip (CONTRACT 39.3)
  const tixWait = waitForTickets(o.tickets, [btnAgain, btnLeave], { before: btnAgain, pass });
  card.style.position = 'relative';
  card.style.overflow = 'visible';
  card.style.maxHeight = 'none';
  if (typeof window !== 'undefined' && window.innerWidth < 500) {
    // a phone: a snugger card, so its slot sits higher and the strip hangs further
    card.style.gap = '8px';
    card.style.padding = '16px 14px';
  }
  if (printing.length) {
    over.style.alignItems = 'flex-start';
    over.style.paddingTop = CARD_TOP;
  }
  over.append(card);
  document.body.append(over, tixLayer);

  /** Place each paper strip at its slot, from the slot's real position on screen (CONTRACT 36.3). */
  function layoutTickets() {
    if (!overShown) return;
    const vw = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1);
    const vh = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1);
    const dpr = window.devicePixelRatio || 1;
    for (const p of printing) {
      if (!p.paper || !p.hole) continue;
      const r = p.hole.getBoundingClientRect();
      if (!r.width) continue;
      const sx = r.left + r.width / 2;
      const sy = r.top + r.height / 2;
      const x0 = Math.max(0, sx - 190);
      const x1 = Math.min(vw, sx + 190);
      // The region the paper can reach: from the slot to the floor, a pile's width either side.
      const box = cardTurned
        ? { x: x0, y: 0, w: x1 - x0, h: Math.min(vh, sy + 8) }
        : { x: x0, y: Math.max(0, sy - 8), w: x1 - x0, h: vh - Math.max(0, sy - 8) };
      p.strip.layout({ vw, vh, dpr, slot: { x: sx, y: sy, w: r.width - 6 }, floorPx: cardTurned ? 0 : vh, floor: 'edge', box, flipped: cardTurned, faceShadow: 0.5 });
    }
  }
  if (printing.some((p) => p.paper) && typeof ResizeObserver === 'function') {
    overWatch = new ResizeObserver(() => layoutTickets());
    overWatch.observe(over);
    overWatch.observe(card);
  }

  /** The two-player score line of the card, for the game played. */
  function scoreLine(mine) {
    const other = 1 - mine;
    if (match.game === 'x01' && match.opts && match.opts.legs > 1) return `${match.legs[mine]} – ${match.legs[other]} legs`;
    if (match.game === 'x01') return `${match.thrown[match.winner == null ? mine : match.winner]} darts`;
    if (match.game === 'clock') return `${match.scores[mine]} – ${match.scores[other]} of 21`;
    if (match.game === 'cricket' && match.opts && match.opts.points === false) return `${sums()[mine].closed} – ${sums()[other].closed} closed`;
    return `${match.scores[mine]} – ${match.scores[other]}`;
  }

  function showOver() {
    overShown = true;
    // Pass and play: the card faces the player who finished.
    const turnedCard = throwerTurned();
    card.style.transform = turnedCard ? 'rotate(180deg)' : '';
    cardTurned = turnedCard;
    // The strips hang from the card's own bottom edge: turned, that edge faces the top of the
    // screen, so the card moves down the screen and its tickets hang toward the player who finished.
    if (printing.length) {
      over.style.alignItems = turnedCard ? 'flex-end' : 'flex-start';
      over.style.paddingTop = turnedCard ? '' : CARD_TOP;
      over.style.paddingBottom = turnedCard ? CARD_BOTTOM : '';
    }
    if (alone) {
      const key = bestKey(match);
      const high = higherIsBetter(match.game);
      const got = high ? match.scores[0] : match.thrown[0];
      const old = Number(best[key]) || 0;
      newBest = got > 0 && (old <= 0 || (high ? got > old : got < old));
      if (newBest) {
        best[key] = got;
        saveJson(BEST_KEY, best);
        stripKey = '';
      }
      overTitle.textContent = gameTitle(match);
      overScore.textContent = high ? String(got) : `${got} darts`;
      // No best yet and nothing to keep (every dart missed): the line stays empty.
      const kept = Number(best[key]) > 0 ? best[key] : 0;
      overNote.textContent = newBest
        ? 'A new best on this iPad.'
        : kept ? `Best on this iPad: ${high ? kept : `${kept} darts`}.` : '';
      sfx.win(look());
    } else {
      const w = match.winner;
      if (w == null) overTitle.textContent = 'A tie';
      else if (pass) overTitle.textContent = `Player ${w + 1} wins`;
      else if (bot) overTitle.textContent = w === 0 ? 'You win' : 'The computer wins';
      else overTitle.textContent = w === me ? 'You win' : 'You lose';
      const mine = solo ? 0 : me;
      overScore.textContent = scoreLine(mine);
      overNote.textContent = gameTitle(match);
      // Pass and play has a winner at the table either way.
      if (w == null || pass || w === mine) sfx.win(look());
      else sfx.lose(look());
    }
    over.classList.remove('hidden');
    layoutTickets();
    for (const { seat, strip } of printing) {
      const f = facts[seat];
      const w = match.winner;
      // The checkout is the winner's last visit in an 01 game.
      const lv = match.lastVisit;
      const checkout = match.game === 'x01' && w === seat && lv && lv.seat === seat && !lv.bust ? lv.total || 0 : 0;
      const won = alone || w == null ? null : w === seat;
      const result = payout('darts', { ...f, checkout, won });
      strip.print(result.total, { lines: result.lines });
    }
  }

  function hideOver() {
    overAt = 0;
    overShown = false;
    newBest = false;
    for (const { strip } of printing) strip.clear();
    over.classList.add('hidden');
  }

  // --- help -----------------------------------------------------------------------------------
  /** Which line of help is due on this screen, or ''. */
  function helpDue() {
    if (overShown || !showsThrower() || introOn()) return '';
    if (bot && match.turn === BOT_SEAT) return table.phase === 'throw' || table.phase === 'fly' ? 'bot' : '';
    if (!takeContext() || hand) return '';
    // Each person's first dart of the match; after that the mat says enough.
    if (!thrown[fingerSeat()]) return `first-${throwMode}-${pass ? match.turn : ''}`;
    return '';
  }

  function helpText(key) {
    if (key === 'bot') return 'The computer is throwing.';
    if (key.startsWith('first')) {
      const [, how, who] = key.split('-');
      const lead = who !== '' ? `Player ${Number(who) + 1}: ` : '';
      if (fpShown()) {
        return how === 'flick'
          ? `${lead}Put a finger on the dart and flick toward the board. A harder flick lands higher.`
          : `${lead}Rest a finger on the dart and move it to aim: the ring on the board follows. Then flick toward the board.`;
      }
      return how === 'flick'
        ? `${lead}Touch the floor behind the line and flick toward the board. A harder flick lands higher.`
        : `${lead}Rest a finger on the mat to aim: the ring on the board follows it. Then flick toward the board.`;
    }
    return '';
  }

  /** A new match on this table. On two iPads either player may ask; the host starts it. */
  function restart() {
    if (thrower.held) thrower.cancel();
    dropHand();
    botPlan = null;
    if (o.mode === 'guest' && o.peerPresent && !o.peerPresent() && o.onNotice) o.onNotice('Waiting for the other iPad…');
    table.again();
  }

  /** The start of a match: the look's own opening, on whichever screen has the board. */
  function startIntro(now) {
    intro = { t0: now };
    introDue = false;
    if (sfx.warm) sfx.warm(); // bake the sounds before the first dart needs them
    if (!boardHere()) return;
    const l = look();
    if (l === 0) sfx.doors();
    else if (l === 1) sfx.coin();
    else sfx.power();
  }

  /** What the table reports: CONTRACT-darts section 5. */
  function onEvent(type, data) {
    if (!view || !thrower) return; // the table's own start-up, before the rest exists
    switch (type) {
      case 'cfg':
        view.setGeo(geo(), table.tuning);
        warmDue = true;
        if (thrower.held) thrower.cancel();
        thrower.setGeo(geo(), table.tuning);
        dropHand();
        placeHint();
        stripKey = '';
        break;
      case 'cancelInput':
        if (thrower.held) thrower.cancel();
        dropHand();
        botPlan = null;
        break;
      case 'look':
        // A guest asked for a room theme (the table checked it): applied as the host's own choice.
        if (authority) applyLook(data.look);
        break;
      case 'bounceOuts':
        // A guest asked for bounce-outs on or off: applied as the host's own choice.
        if (authority) applyBounceOuts(data.on);
        break;
      case 'style':
        // The host's choice reached a guest, or a guest asked the host: only the picture changes, at once.
        if (authority) applyStyle(data.style);
        break;
      case 'notice':
        if (o.onNotice) o.onNotice(data.text);
        break;
      case 'adopt':
        sumKey = '';
        stripKey = '';
        break;
      case 'restart':
        facts[0] = freshFacts();
        facts[1] = freshFacts();
        counted = 0;
        hideOver();
        helpKey = '';
        setHint(''); // the last match's line does not stand over the new one's opening
        thrown[0] = thrown[1] = false;
        dropHand();
        call = null;
        label = null;
        hitFx = null;
        maxAt = 0;
        botPlan = null;
        pullSound = null;
        scoreSoundAt = 0;
        sumKey = '';
        stripKey = '';
        changedAt = clockMs;
        sfx.quiet();
        introDue = true;
        break;
      case 'throw':
        thrown[data.seat] = true;
        if (data.seat === fingerSeat() || solo) dropHand();
        if (data.flight && here(data.flight.y0)) sfx.whoosh(0.7);
        stripKey = '';
        break;
      case 'land': {
        const d = data.dart;
        if (!d) break;
        label = { x: d.x, y: d.y, text: d.hit ? d.hit.label : '', t0: clockMs };
        if (!boardHere()) break;
        if (d.hit && d.hit.score > 0) hitFx = { x: d.x, y: d.y, ring: d.hit.ring, big: d.hit.label === 'T20' || d.hit.ring === 'bull', seed: d.seed | 0, t0: clockMs };
        if (d.bounce) {
          sfx.wire();
          sfx.floor();
        } else if (d.off || !d.hit || d.hit.ring === 'miss') {
          sfx.wall(0.8);
        } else {
          sfx.thud(0.85, look());
          sfx.blip(d.hit.score, look());
        }
        break;
      }
      case 'result': {
        countVisit(data);
        changedAt = clockMs;
        if (data.bust) hitFx = null; // nothing festive for a bust (the dart landed a moment ago, in this same frame)
        else if (data.visitEnd && data.visitTotal === 180 && boardHere()) maxAt = clockMs;
        sumKey = '';
        stripKey = '';
        if (boardHere()) scoreSoundAt = clockMs + 160; // after the dart itself is heard
        if (data.call) {
          call = { kind: data.call.kind, text: data.call.text, t0: clockMs, spots: placeCalls() };
          stripKey = '';
          // The thrower's iPad makes the call, so two iPads are never a beat apart.
          if (showsThrower()) sfx.call(data.call.kind, look());
        }
        if (showsThrower()) announce(data);
        if (data.bust && showsThrower()) {
          const why = BUST_WHY[data.why];
          if (why) {
            bustLine = `Bust: ${why} Back to ${match.summary(data.seat).left}.`;
            setHint(bustLine, HINT_MS);
          }
        }
        break;
      }
      case 'pull':
        if (boardHere()) pullSound = { at: clockMs + Math.max(0, data.delayMs || 0), n: table.darts.length };
        break;
      case 'spin':
        // The table itself turning is the room's sound, the same for every game.
        if (o.audio && o.audio.spin) o.audio.spin(data.durMs, data.delayMs);
        stripKey = '';
        break;
      case 'turn':
        stripKey = '';
        sumKey = '';
        // The bust line was read over the pull; it would stand over the next thrower's board.
        if (bustLine && hint.textContent === bustLine) setHint('');
        bustLine = '';
        break;
      case 'set':
        stripKey = '';
        break;
      default:
      // pulled, over, calib: nothing to do here
    }
  }

  /** The caller: the visit's total in x01 and count-up, and the end of a leg or a match in any game. */
  function announce(res) {
    const kind = res.call ? res.call.kind : '';
    if (kind === 'win') return sfx.say(match.game === 'x01' ? 'Game shot!' : 'Winner!');
    if (kind === 'tie') return sfx.say('A tie');
    if (kind === 'leg') return sfx.say('Game shot, and the leg!');
    if (kind === 'bust') return sfx.say('Bust');
    if (!res.visitEnd) return undefined;
    if (match.game === 'x01' || match.game === 'countup') return sfx.say(spoken(res.visitTotal));
    return undefined;
  }

  // --- the computer -----------------------------------------------------------------------------
  function planBotThrow() {
    const g = geo();
    try {
      const th = chooseThrow({ geo: g, tuning: table.tuning, match, seat: BOT_SEAT, level: bot, random: Math.random });
      if (th && [th.x0, th.y0, th.x, th.y].every((n) => Number.isFinite(n))) {
        return {
          x0: th.x0, y0: th.y0, x: th.x, y: th.y,
          speed: Number.isFinite(th.speed) ? th.speed : table.tuning.sweetSpeed * g.s,
          dur: Number.isFinite(th.dur) && th.dur > 0 ? th.dur : table.tuning.flightMs,
          seed: Number.isInteger(th.seed) ? th.seed : Math.floor(Math.random() * 2147483647),
          mode: 'bot',
        };
      }
    } catch (err) {
      console.error(err);
    }
    return { x0: g.homeX, y0: g.homeY, x: g.bx, y: g.by, speed: table.tuning.sweetSpeed * g.s, dur: table.tuning.flightMs, seed: 1, mode: 'bot' };
  }

  /** The computer takes its turn like a person: it waits, takes a dart, draws back and lets go. */
  function botTick(now, blocked) {
    if (!bot) return;
    const reset = () => {
      if (botPlan && botPlan.th) dropHand();
      botPlan = null;
    };
    if (match.turn !== BOT_SEAT || !table.canThrow(BOT_SEAT) || blocked || introOn()) return reset();
    if (!botPlan) {
      const first = match.dartsLeft === 3;
      const lo = first ? BOT_FIRST_MIN_MS : BOT_NEXT_MIN_MS;
      const hi = first ? BOT_FIRST_MAX_MS : BOT_NEXT_MAX_MS;
      botPlan = { thinkUntil: now + lo + Math.random() * (hi - lo), th: null, t0: 0 };
      return;
    }
    if (!botPlan.th) {
      if (now < botPlan.thinkUntil) return;
      botPlan.th = planBotThrow();
      botPlan.t0 = now;
      if (matHere()) sfx.take();
      return;
    }
    const g = geo();
    const th = botPlan.th;
    const u = (now - botPlan.t0) / BOT_WIND_MS;
    const set = table.sets[BOT_SEAT] | 0;
    if (u >= 1) {
      botPlan = null;
      dropHand();
      table.throwDart({ ...th, set }, BOT_SEAT);
      return;
    }
    // From the holder to the release point, drawn back a little, then forward.
    const a = Math.min(1, u / 0.45);
    const across = a * a * (3 - 2 * a);
    const swing = u > 0.45 ? (u - 0.45) / 0.55 : 0;
    const back = Math.sin(swing * Math.PI) * 0.06 * g.H * (1 - swing);
    if (!hand) hand = { x: g.holder.x, y: g.holder.y, set };
    hand.set = set;
    hand.x = g.holder.x + (th.x0 - g.holder.x) * across;
    hand.y = Math.min(g.holdMaxY, g.holder.y + (th.y0 - g.holder.y) * across + back);
  }

  // --- drawing ----------------------------------------------------------------------------------
  const scorerModel = {
    look: 0, nowMs: 0, game: 'x01', opts: {}, players, names: [], turn: 0, dart: 1, visit: [], sums: [],
    legs: [0, 0], over: false, winner: null, lastVisit: null, changedAt: 0,
  };
  const callModel = { kind: '', text: '', t: 0, look: 0, nowMs: 0 };
  const flightModel = { x0: 0, y0: 0, x: 0, y: 0, t: 0, dur: 1, set: 1, seed: 0 };
  const pullModel = { t: 0, dur: 1 };
  const introModel = { t: 0, dur: INTRO_MS };
  const labelModel = { x: 0, y: 0, text: '', t: 0 };
  const aimModel = { x: 0, y: 0 };
  const hitModel = { x: 0, y: 0, ring: '', big: false, seed: 0, t: 0 };
  const showerModel = { t: 0 };
  const roomModel = { x: 0, y: 0, k: 1 };
  const holderModel = { left: 0, set: 1 };
  const chipsModel = { pick: 1, on: false };
  const frameModel = {
    nowMs: 0, darts: null, flight: null, hand: null, aim: null, mat: '', holder: holderModel, chips: chipsModel,
    pull: null, intro: null, canThrow: false, mine: true, label: null, scorer: scorerModel,
    hit: null, shower: null, room: null, // Cosmic only: the last dart's burst, the 180, the room on this canvas
  };

  function fillScorer(now) {
    const m = scorerModel;
    const reading = (table.phase === 'pull' || table.phase === 'spin') && match.lastVisit;
    const hits = reading ? match.lastVisit.hits : match.visit;
    m.look = look();
    m.nowMs = now;
    m.game = match.game;
    m.opts = match.opts;
    m.names = scorerNames();
    m.turn = shownSeat();
    m.dart = match.dart;
    m.visit.length = 0;
    for (const h of hits || []) m.visit.push(h.label);
    m.sums = sums();
    m.legs = match.legs;
    m.over = match.over;
    m.winner = match.winner;
    m.lastVisit = match.lastVisit;
    m.changedAt = changedAt;
  }

  /**
   * Where a call's panels go, settled when the call is made and kept in screen space (they do not
   * move while the table turns). The board is never covered: the darts that earned the call are
   * in it. The thrower's panel lies on the floor between the far screen and the mat. The
   * watcher's covers the scoreboard, which is upside down to them anyway; nobody sits there
   * against the computer or alone. Two iPads: each device draws the one on its screen, upright.
   * Pass and play: whichever is read from the top edge is turned.
   */
  function placeCalls() {
    const g = geo();
    const k = lane.scale * pixelRatio; // lane px to canvas px
    const spots = [];
    const add = (y, h, turned) => {
      lane.laneToScreen(g.cx, y, spot);
      if (spot.y < 0 || spot.y > viewH) return;
      spots.push({ x: spot.x * pixelRatio, y: spot.y * pixelRatio, w: 2 * h * k, turned });
    };
    const edge = g.H + g.G; // where the thrower's screen begins
    const matTop = g.pad.cy - g.pad.half;
    add((edge + matTop) / 2, 0.9 * (matTop - edge), pass && table.facing === 1);
    if (pass || !solo) add(g.scorer.y + g.scorer.h / 2, 0.92 * g.scorer.h, pass && table.facing === 0);
    return spots;
  }

  function drawCalls() {
    if (!call.spots) call.spots = placeCalls();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (const sp of call.spots) view.drawCallAt(ctx, sp.x, sp.y, sp.w, sp.turned, callModel);
  }

  function draw(now) {
    const m = frameModel;
    const g = geo();
    if (call && now - call.t0 > CALL_MS) {
      call = null;
      stripKey = '';
    }
    if (label && now - label.t0 > LABEL_MS) label = null;
    if (intro && now - intro.t0 > INTRO_MS) intro = null;
    m.nowMs = now;
    m.darts = table.darts;
    const f = table.flight;
    if (f) {
      flightModel.x0 = f.x0;
      flightModel.y0 = f.y0;
      flightModel.x = f.x;
      flightModel.y = f.y;
      flightModel.t = Math.max(0, now - f.t0);
      flightModel.dur = f.dur;
      flightModel.set = f.set | 0;
      flightModel.seed = Number.isFinite(f.seed) ? f.seed : 0; // the lean it will keep in the board
      m.flight = flightModel;
    } else {
      m.flight = null;
    }
    m.hand = hand;
    // whether the dart held or in the air is the person's at this screen, not the computer's: first person
    // brings a dart up only for them (the classic view draws the computer's held dart as before)
    m.mine = !isBotTurn();
    // The ring: this device's own aim while its finger is down, else the other device's.
    let aim = null;
    if (thrower.held && throwMode === 'aim') aim = thrower.aimAt(now);
    if (aim) {
      aimModel.x = aim.x;
      aimModel.y = aim.y;
      m.aim = aimModel;
    } else if (table.remoteAim) {
      aimModel.x = table.remoteAim.x;
      aimModel.y = table.remoteAim.y;
      m.aim = aimModel;
    } else {
      m.aim = null;
    }
    const throwing = !match.over && !isBotTurn() && !introOn() && (table.phase === 'throw' || table.phase === 'fly');
    m.mat = throwing ? throwMode : '';
    const seat = match.turn;
    const inPlay = !match.over && (table.phase === 'throw' || table.phase === 'fly');
    holderModel.left = inPlay ? clamp(match.dartsLeft - (f ? 1 : 0) - (hand ? 1 : 0), 0, 3) : 0;
    holderModel.set = table.sets[seat] | 0;
    chipsModel.pick = table.sets[seat] | 0;
    chipsModel.on = canTake() && !hand && !f;
    const p = table.pull;
    if (p && now >= p.t0) {
      pullModel.t = now - p.t0;
      pullModel.dur = p.dur;
      m.pull = pullModel;
    } else {
      m.pull = null;
    }
    if (intro) {
      introModel.t = now - intro.t0;
      m.intro = introModel;
    } else {
      m.intro = null;
    }
    m.canThrow = canTake() && !hand && !f && showsThrower();
    if (label) {
      labelModel.x = label.x;
      labelModel.y = label.y;
      labelModel.text = label.text;
      labelModel.t = now - label.t0;
      m.label = labelModel;
    } else {
      m.label = null;
    }
    m.hit = m.shower = m.room = null;
    if (look() === 2) {
      if (hitFx && now - hitFx.t0 < FX_MS) m.hit = Object.assign(hitModel, hitFx, { t: now - hitFx.t0 });
      if (maxAt && now - maxAt < FX_MS) {
        showerModel.t = now - maxAt;
        m.shower = showerModel;
      }
      // the sky stays with the room while the table turns
      lane.roomToScreen(0, 0, spot);
      roomModel.x = spot.x * pixelRatio;
      roomModel.y = spot.y * pixelRatio;
      lane.roomToScreen(1, 0, spot);
      roomModel.k = spot.x * pixelRatio - roomModel.x;
      m.room = roomModel;
    }
    fillScorer(now);

    view.setFirstPerson(fpShown()); // the view: only the picture differs
    if (!fpOk && !fpToldNo) tellNoFp();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    view.drawBackdrop(ctx, canvas.width, canvas.height);
    lane.applyLaneTransform(ctx, pixelRatio);
    if (warmDue) {
      // In the frame that is slow anyway (the first, or one after a new look or size), not mid-throw.
      warmDue = false;
      if (view.warm) view.warm(ctx);
    }
    view.draw(ctx, m);
    if (call) {
      callModel.kind = call.kind;
      callModel.text = call.text;
      callModel.t = now - call.t0;
      callModel.look = look();
      callModel.nowMs = now;
      drawCalls();
    }
    if (table.calibOn) {
      // A ring and a cross centred on the seam. They line up when the gap is right.
      lane.applyRoomTransform(ctx, pixelRatio);
      view.drawSeamTarget(ctx, table.cfg);
    }
    // `g` is read once a frame: a `cfg` mid-frame never mixes two geometries in one drawing.
    void g;
  }

  /** This device's aim ring goes to the other iPad while the finger is down (the table spaces the messages). */
  function streamAim(now) {
    if (solo) return;
    const a = thrower.held && throwMode === 'aim' ? thrower.aimAt(now) : null;
    if (a) {
      table.aim(a.x, a.y);
      aimSent = true;
    } else if (aimSent) {
      table.aim(null, null);
      aimSent = false;
    }
  }

  function step(now) {
    clockMs = now;
    if (introDue) startIntro(now);
    table.tick(now);
    streamAim(now);
    if (scoreSoundAt && now >= scoreSoundAt) {
      scoreSoundAt = 0;
      if (look() === 0) sfx.chalk(SCORE_SOUND_MS);
      else if (look() === 1) sfx.tick(SCORE_SOUND_MS);
    }
    if (pullSound && now >= pullSound.at) {
      if (pullSound.n > 0) sfx.pull(pullSound.n);
      pullSound = null;
    }
    if (table.phase === 'over') {
      if (!overShown) {
        if (!overAt) overAt = now + OVER_CARD_MS;
        else if (now >= overAt && !table.flight) showOver();
      }
    } else if (overShown || overAt) {
      hideOver(); // a new match started from the other iPad
    }
    // Watchdog: a held dart belongs to a thrower's turn at a table facing them.
    if (hand && !botPlan && !takeContext()) {
      if (thrower.held) thrower.cancel();
      dropHand();
    }
    const due = helpDue();
    if (due !== helpKey) {
      const text = helpText(due);
      if (text) {
        setHint(text, due === 'bot' ? 0 : HINT_MS * 2);
      } else if (helpKey && hint.textContent === helpText(helpKey)) {
        setHint(''); // the line that was up has done its work
      }
      helpKey = due;
    }
    updateStrips();
  }

  /** Authority: take a room theme as a tuning change (saved, applied when the table is idle, sent to the guest). */
  function applyLook(v) {
    saved = sanitizeTuning({ ...saved, look: v });
    saveJson(TUNING_KEY, saved);
    clearTimeout(tuneTimer);
    table.requestCfg(null, saved);
  }

  /** Authority: bounce-outs on or off is a tuning change (saved, applied when the table is idle, sent to the guest). */
  function applyBounceOuts(on) {
    saved = sanitizeTuning({ ...saved, bounceOuts: on ? 1 : 0 });
    saveJson(TUNING_KEY, saved);
    clearTimeout(tuneTimer);
    table.requestCfg(null, saved);
  }

  /** Authority: the view is only a picture, so it is used at once; the table tells the other iPad. */
  function applyStyle(v) {
    if (!table.setStyle(v)) return;
    saveJson(STYLE_KEY, v);
  }

  placeHint();

  return {
    table,
    match,
    lane,
    flick: thrower,
    sfx,
    mode,
    game: 'darts',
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
    /** The look in use, 0..2, the names of the three and what the menu calls the row. */
    get look() {
      return look();
    },
    looks: LOOKS,
    lookLabel: 'Scene',
    /** The views (Classic, First person), the row's label and the one in use. Only the picture differs. */
    styles: STYLES,
    styleLabel: STYLE_LABEL,
    get style() {
      return table.style === 1 && !fpOk ? 0 : table.style;
    },
    /**
     * Bounce-outs (a dart on a wire may fall out): off unless turned on. One setting for both iPads, decided
     * by the host. This is the value the host has chosen; the table takes it when it is idle (between darts).
     */
    get bounceOuts() {
      return !!(authority && saved ? saved.bounceOuts : table.tuning.bounceOuts);
    },
    /** This device's way of throwing, and the two there are. */
    get throwMode() {
      return throwMode;
    },
    throwModes: THROW_MODES,

    /** Whether first person is offered a dart to show at the last frame: the person's own, never the computer's. For checks. */
    get offered() {
      return !!frameModel.canThrow || (frameModel.mine !== false && !!(frameModel.hand || frameModel.flight));
    },

    /** One animation frame. `blocked`: a menu or sheet is open, so the finger does nothing. */
    frame(now, blocked) {
      if (disposed) return;
      const stop = blocked || overShown;
      blockedNow = stop;
      clockMs = now;
      // A hold that is no longer allowed is dropped by `cancel` (the dart goes back), never by
      // switching the thrower off under the finger, which would lose it without a word.
      const may = !stop && takeContext();
      if (!may && thrower.held) thrower.cancel();
      thrower.enabled = may;
      botTick(now, stop || document.hidden);
      step(now);
      draw(now);
    },

    /** Keeps the game deciding while the tab is hidden and frames have stopped. */
    backgroundTick(now) {
      if (disposed) return;
      clockMs = now;
      if (introDue) {
        // Nobody saw it: the match opens without its opening.
        introDue = false;
        intro = null;
      }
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
      dropHand();
      table.setView(w, h);
      if (solo) table.requestCfg(worldFor(h), saved);
      else if (authority && cfg) table.requestCfg(cfg, saved);
      placeHint();
      stripKey = '';
      layoutTickets();
      warmDue = true; // the pixel scale may have changed even if the world did not
      if (call) call.spots = null; // the panels are placed again for the new screen
    },

    restart,

    /** A slider moved. Saved at once; the table is rebuilt once the slider rests. */
    setTuning(next) {
      if (!authority) return;
      saved = sanitizeTuning(next);
      saveJson(TUNING_KEY, saved);
      clearTimeout(tuneTimer);
      tuneTimer = setTimeout(() => {
        if (!disposed) table.requestCfg(null, saved);
      }, TUNE_REST_MS);
    },

    /** The sliders go back to the defaults; the look and the bounce-outs switch stay, they are menu rows. */
    resetTuning() {
      this.setTuning({ ...TUNING, look: saved ? saved.look : 0, bounceOuts: saved ? saved.bounceOuts : 0 });
    },

    /**
     * Choose a room theme (0..2). The host (or the only iPad) applies it as it applies any tuning
     * change; a guest asks the host, which tells both tables. Returns the name, or '' if refused.
     */
    setLook(i) {
      const v = Number(i);
      if (!Number.isInteger(v) || v < 0 || v >= LOOKS.length) return '';
      if (authority) {
        applyLook(v);
      } else if (!table.askLook(v)) {
        return '';
      }
      return LOOKS[v];
    },

    /**
     * Turn bounce-outs on or off. The host (or the only iPad) applies it as a tuning change; a guest asks the
     * host, which tells both tables. Returns the line for the toast: `Bounce-outs: on` or `Bounce-outs: off`.
     */
    setBounceOuts(on) {
      const v = !!on;
      if (authority) applyBounceOuts(v);
      else if (!table.askBounceOuts(v)) return '';
      return `Bounce-outs: ${v ? 'on' : 'off'}`;
    },

    /**
     * Choose the view (0 Classic, 1 First person). Applied at once, since only the picture changes; on two iPads
     * the host decides (a guest asks) and both follow. Returns `View: First person` / `View: Classic`, or '' when
     * `i` is no view or the guest could not ask.
     */
    setStyle(i) {
      const v = Number(i);
      if (!Number.isInteger(v) || v < 0 || v >= STYLES.length) return '';
      if (v === 1 && !fpOk) {
        fpToldNo = true;
        return NO_FP;
      }
      if (authority) applyStyle(v);
      else if (!table.askStyle(v)) return '';
      return `${STYLE_LABEL}: ${STYLES[v]}`;
    },

    /**
     * Choose this device's way of throwing: 'aim' (hold to aim, then flick) or 'flick'. It is the
     * device's own and is kept on it. Returns the mode now in use.
     */
    setThrowMode(next) {
      if (!THROW_MODES.includes(next)) return throwMode;
      if (thrower.held) thrower.cancel();
      dropHand();
      throwMode = next;
      saveJson(THROW_KEY, throwMode);
      thrower.setMode(throwMode);
      helpKey = '';
      thrown[0] = thrown[1] = false; // the new way gets its line of help
      return throwMode;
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

    /**
     * The shell calls this inside every touch that iOS counts as one (not pointerdown): the sounds
     * bake once sound is unlocked.
     */
    prime() {
      if (disposed) return;
      if (sfx.warm) sfx.warm();
    },

    /** One iPad, one player: forget the saved bests. */
    clearBest() {
      if (!best) return;
      for (const k of Object.keys(best)) delete best[k];
      newBest = false;
      saveJson(BEST_KEY, best);
      stripKey = '';
    },
    get best() {
      return best ? Number(best[bestKey(match)]) || 0 : 0;
    },

    /**
     * For the console and for tests: throw a dart without a finger, at a bed by its label
     * ('T20', 'D16', '5', '25', 'BULL', 'MISS') or at a point `{ x, y }` in lane coordinates.
     */
    throwAt(target, seed = 1) {
      const g = geo();
      const seat = solo ? match.turn : me;
      let p = null;
      if (target && typeof target === 'object') p = target;
      else if (String(target).toUpperCase() === 'MISS') p = { x: g.bx, y: g.by - (g.Rd + g.R) / 2 };
      else {
        const t = parseTarget(target);
        if (t) p = targetPoint(g, t.ring, t.n);
      }
      if (!p) return null;
      const set = table.sets[seat] | 0;
      const th = {
        x0: g.homeX, y0: g.homeY, x: p.x, y: p.y,
        speed: table.tuning.sweetSpeed * g.s * setSpec(set, table.tuning).speed,
        dur: table.tuning.flightMs, mode: 'test', seed, set,
      };
      const was = hint.textContent;
      setHint('');
      const ok = table.throwDart(th, seat);
      if (!ok) setHint(was);
      else dropHand();
      return ok;
    },

    dispose() {
      disposed = true;
      clearTimeout(tuneTimer);
      clearTimeout(hintTimer);
      unbind();
      if (!solo && aimSent) table.aim(null, null);
      sfx.quiet();
      if (overWatch) overWatch.disconnect();
      tixWait.dispose();
      for (const { strip } of printing) strip.dispose();
      tixLayer.remove();
      view.dispose();
      hint.remove();
      stripNear.el.remove();
      stripFar.el.remove();
      over.remove();
    },
  };
}
