// Bowling runner: this device's table (sim, match, turn flow, the link to the other iPad), the
// throw, the view, the sound and a small DOM HUD, run from main.js. One iPad or two.
// See docs/rec-room/CONTRACT-bowling.md section 14. The result card prints tickets from the booth (CONTRACT section 32).

import { waitForTickets } from '../../ticketlock.js';
import { bindFlickPointer } from '../../flick.js';
import { TUNING, TUNING_META, REF_W, REF_H, LOOKS, BALL_COLORS, LANE3D, isOneIpad, sanitizeTuning, nearScale, ballSpec, bowlingGeometry } from './tuning.js';
import { returnPlan, CALL_MS } from './cycle.js';
import { createBowlingTable } from './table.js';
import { createThrow } from './throw.js';
import { createBowlingSounds } from './sounds.js';
import { createView } from './view.js';
import { createView3d } from './view3d.js';
import { chooseShot } from './bot.js';
import { BALL } from './sim.js';
import { payout } from '../../tickets/payout.js';

const TUNING_KEY = 'recRoom.bowling.tuning.v1';
const BEST_KEY = 'recRoom.bowling.best.v1'; // one iPad, one player: the best game on this device, per length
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
const BOT_CARRY_MS = 500; // the computer's ball travels from its place on the rack to its starting spot
const PLACED_HINT_MS = 3500; // a ball set down this long without a flick gets a line of help
// The lane's styles (CONTRACT-scenes section 7): the classic lane, and the 3D lane (sim3d.js and
// view3d.js, real pins, docs/rec-room/CONTRACT-bowling3d.md). Changing it starts a fresh game.
const STYLES = ['Overhead', 'First person'];
const NO_3D = 'First person cannot run on this iPad.';

/** Can this device draw the 3D lane? A throwaway WebGL2 context, let go at once. */
function canRun3d() {
  try {
    if (typeof document === 'undefined') return false;
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return false;
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return true;
  } catch {
    return false;
  }
}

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

/**
 * The world on one iPad: as tall as the screen and always the reference shape, so the game is
 * the same lane on any window (a browser tab, landscape). The lane view fits and centres it.
 */
function worldFor(h) {
  return { W: (h * REF_W) / REF_H, H: h, G: 0 };
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Where the result card sits: high on the screen (clear of the notch and the home bar), so the paper strip hangs a good way below it before it reaches the floor (CONTRACT 40). */
const CARD_TOP = 'calc(env(safe-area-inset-top, 0px) + 2.5vh)';
const CARD_BOTTOM = 'calc(env(safe-area-inset-bottom, 0px) + 2.5vh)';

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
 * @param {object} [o.tickets] the ticket booth (tickets/booth.js); without it the card prints nothing
 * @param {number} [o.style] the lane: 0 classic, 1 3D (CONTRACT-scenes 7.1; a guest's is the host's `cfg.style`)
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
  let carry = null; // { ball } the ball under this device's finger (it came off the rack or off the approach)
  let placed = null; // { ball, x, y, at } a ball set down on the approach, waiting for a touch
  const lastThrown = [-1, -1]; // by seat: the ball that seat threw last (rung on the rack while it must take one)
  const raw = { x: 0, y: 0 }; // the finger in lane coordinates, not clamped to the approach
  let thrownColor = 0; // the ball out on the lane or on its way home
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
  let blockedNow = false; // a menu or sheet is up: the finger does nothing
  let botPlan = null; // { thinkUntil, shot, t0, slot }
  let sheetKey = '';
  let view = null;
  let thrower = null;
  let clockMs = 0;
  const best = alone ? loadBest() : null;
  let newBest = false;
  const sfx = createBowlingSounds(o.audio || { output: null });
  const spot = { x: 0, y: 0 };
  // The 3D lane: its own WebGL canvas under the shell's 2D one (which keeps the call panel and takes
  // the touches), and its view. Null on the classic lane.
  let no3d = !canRun3d();
  let glCanvas = null;
  let v3 = null;
  let view2d = null;
  let askedClassic = false; // a guest that cannot draw the 3D lane has asked the host for the classic one
  const askedStyle = o.style === 1 ? 1 : 0;
  // A device that cannot draw it: the host or the only iPad plays the classic lane; a guest keeps
  // the host's physics (drawn by the classic view) and asks the host for the classic lane.
  const startStyle = askedStyle === 1 && no3d && mode !== 'guest' ? 0 : askedStyle;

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
    style: startStyle,
  });
  const { match, lane } = table;
  let sim = table.sim; // a new object when the lane style changes (onEvent 'cfg')
  const me = table.localSeat();
  view2d = createView({ geo: bowlingGeometry(table.cfg, table.tuning), tuning: table.tuning });
  view = view2d;

  /** Make the 3D view on its own canvas. False (and nothing left behind) when it cannot be made. */
  function make3d() {
    try {
      glCanvas = document.createElement('canvas');
      glCanvas.setAttribute('aria-hidden', 'true');
      // Under the shell's 2D canvas: that one is cleared each frame, draws the calls and takes the touches.
      glCanvas.style.cssText = 'position:fixed;left:0;top:0;display:block;pointer-events:none;';
      if (canvas && canvas.parentNode) canvas.parentNode.insertBefore(glCanvas, canvas);
      else document.body.prepend(glCanvas);
      glCanvas.style.width = `${viewW}px`;
      glCanvas.style.height = `${viewH}px`;
      v3 = createView3d({ canvas: glCanvas, geo: sim.geo, tuning: table.tuning });
      v3.resize(viewW, viewH, pixelRatio);
      return true;
    } catch (err) {
      console.error(err);
      drop3d();
      return false;
    }
  }

  /** Free the 3D view and its canvas (the context too: a page may hold only a few). */
  function drop3d() {
    if (v3) {
      try {
        v3.dispose();
      } catch {
        /* already gone */
      }
    }
    v3 = null;
    if (glCanvas) {
      try {
        const gl = glCanvas.getContext('webgl2');
        const lose = gl && gl.getExtension('WEBGL_lose_context');
        if (lose) lose.loseContext();
      } catch {
        /* already gone */
      }
      glCanvas.remove();
    }
    glCanvas = null;
  }

  /**
   * The view follows the table's style. When the 3D view cannot be made, the lane goes back to the
   * classic one (a guest asks the host for it) and the shell says so.
   */
  function syncStyleView() {
    sim = table.sim;
    const want3d = table.style === 1 && !no3d;
    if (want3d && !v3 && !make3d()) no3d = true;
    if ((!want3d || no3d) && v3) drop3d();
    const next = v3 || view2d;
    if (next !== view) {
      view = next;
      setViewGeo();
    }
    if (table.style === 1 && no3d && !askedClassic) {
      // A guest asks the host at once (and again from `step` if the link was not up); the host's
      // answer is its next `cfg`. Until then the guest shows the notice, never a wrong picture.
      const sent = table.setStyle(0);
      askedClassic = !authority && sent;
      sim = table.sim;
      if (o.onNotice && (authority || sent)) o.onNotice(authority ? `${NO_3D} This is the overhead view.` : `${NO_3D} Asking for the overhead view.`);
    }
    if (table.style === 0) askedClassic = false;
  }

  /**
   * The 3D lane is the host's and this iPad cannot draw it: the classic view cannot draw the long lane
   * either (it is not the classic geometry), so there is nothing to show but a line saying why.
   */
  const lacks3d = () => table.style === 1 && !v3;
  /** The view's geometry: the sim's, except for the guest that cannot draw the long lane (it gets none). */
  function setViewGeo() {
    if (!lacks3d()) view.setGeo(sim.geo, table.tuning);
  }
  syncStyleView();

  // Where the lane is on this screen: the classic lane's transform, or the 3D view's camera. The
  // touch goes through here too (the 3D view takes it at the height of a ball in the hand).
  const scr = {
    sx: 0,
    sy: 0,
    screenToLane(x, y, out) {
      scr.sx = x;
      scr.sy = y;
      return v3 ? v3.screenToLane(x, y, out) : lane.screenToLane(x, y, out);
    },
    laneToScreen(x, y, out) {
      return v3 ? v3.laneToScreen(x, y, out) : lane.laneToScreen(x, y, out);
    },
  };
  /** CSS px per lane px across the lane at the foul line. */
  const scrScale = () => (v3 ? v3.laneScreenW / sim.geo.lw : lane.scale);
  const rackPt = { x: 0, y: 0 };

  /** The seat a finger on this device throws for right now. */
  const fingerSeat = () => (solo ? match.turn : me);
  const look = () => table.tuning.look | 0;
  const isBotTurn = () => !!bot && match.turn === BOT_SEAT;

  /** The ball this device's player has now (in the hand, set down, or the seat's last). */
  const curBall = () => (carry ? carry.ball : placed ? placed.ball : match.colors[fingerSeat()] | 0);

  /**
   * flick.js compares finger speed with the caps, so the caps scale with the screen too. A lighter
   * ball is thrown faster: the weight's `speed` multiplies the flick gain and the caps (the sim does
   * not apply it, the finger does).
   */
  function throwTuning(ball = curBall()) {
    const t = table.tuning;
    const s = sim.geo.s;
    const k = ballSpec(ball, t).speed;
    const f3 = v3 ? fingerFactors() : null;
    return {
      ...t,
      // The 3D lane: the same ball for the same finger speed on the glass as the classic lane, at the
      // foul line, and (flickSide) the same place across the lane at the pins for the same turn of
      // the finger, though the run to the pins is `k` times as long.
      flickGain: t.flickGain * s * (solo ? ONE_IPAD_FLICK : 1) * k * (f3 ? f3.gain : 1),
      flickSide: f3 ? f3.side : 1,
      spinSide: f3 ? f3.glass : 1,
      maxSpeed: t.maxSpeed * s * k,
      minShotSpeed: t.minShotSpeed * s,
    };
  }

  /**
   * The 3D lane's flick mapping, measured on the camera where a flick lets go (`LANE3D.calib`: that far from the foul line to the hand's home):
   * `jx`, `jy` are the lane px a CSS px of finger covers across and along the lane at the height of
   * the hand. The classic lane covers `1 / lane.scale` of either. So the finger's forward speed gets
   * `1 / (lane.scale * jy)` (the same ball speed for the same finger speed), and its sideways part
   * that times `jy / jx` (a square patch of glass is a square patch of lane) over the lane's stretch `k` (so a turn of the
   * finger lands the ball at the same place across the lane as on the classic lane). `LANE3D.aimDamp`
   * 0 turns the second part off: the ball then goes where the picture's perspective says.
   */
  const fing = { a: { x: 0, y: 0 }, b: { x: 0, y: 0 }, c: { x: 0, y: 0 }, gain: 1, side: 1, glass: 1 };
  function fingerFactors() {
    const g = sim.geo;
    fing.gain = lane.scale / Math.max(1e-6, scrScale()); // the old estimate, if the camera has nothing to say
    fing.side = 1;
    fing.glass = 1;
    try {
      const z = v3.handZ;
      // Measured where a flick lets go: part of the way from the foul line to where the ball starts (the
      // camera looks from far behind, so a CSS px of glass covers more lane near the foul line than near the hand).
      const cal = isOneIpad(g) ? LANE3D.solo.calib : LANE3D.calib;
      const f = Number.isFinite(cal) ? cal : 0;
      v3.laneToScreen(g.cx, g.foulY + f * (g.homeY - g.foulY), fing.a, z);
      const sx = fing.a.x;
      const sy = fing.a.y;
      const d = 20;
      v3.screenToLane(sx, sy, fing.a, z);
      v3.screenToLane(sx + d, sy, fing.b, z);
      v3.screenToLane(sx, sy - d, fing.c, z);
      const jx = Math.hypot(fing.b.x - fing.a.x, fing.b.y - fing.a.y) / d;
      const jy = Math.hypot(fing.c.x - fing.a.x, fing.c.y - fing.a.y) / d;
      if (jx > 1e-6 && jy > 1e-6 && Number.isFinite(jx) && Number.isFinite(jy)) {
        fing.gain = 1 / (lane.scale * jy);
        const damp = Number.isFinite(LANE3D.aimDamp) ? LANE3D.aimDamp : 1;
        fing.glass = jy / jx;
        fing.side = fing.glass / (1 + (g.k - 1) * damp);
      }
    } catch {
      /* the camera is not ready: the estimate above stands */
    }
    return fing;
  }

  /** Which rack slot a touch is on, or -1. */
  function slotAt(x, y) {
    const g = sim.geo;
    if (v3) {
      // The rack stands higher than a ball in the hand: the touch is taken at the rack's height.
      v3.screenToLane(scr.sx, scr.sy, rackPt, v3.rackZ);
      x = rackPt.x;
      y = rackPt.y;
    }
    const n = g.rackSlots.length;
    for (let i = 0; i < g.rackSlots.length; i++) {
      const s = g.rackSlots[i];
      // The 3D rack's balls stand further apart and unevenly: a target reaches under half the gap to the
      // nearer neighbour, so the targets stay whole and apart.
      const reach = v3
        ? 0.49 * Math.min(i + 1 < n ? s.y - g.rackSlots[i + 1].y : 1e9, i > 0 ? g.rackSlots[i - 1].y - s.y : 1e9)
        : 1.15 * g.r;
      const dx = x - s.x;
      const dy = y - s.y;
      if (dx * dx + dy * dy <= reach * reach) return i;
    }
    return -1;
  }

  /** Is ball `i` off the rack: in a hand, set down, on the lane, or coming home? */
  const isOut = (i) =>
    (carry && carry.ball === i) || (placed && placed.ball === i) ||
    (botPlan && botPlan.shot && botPlan.shot.ball === i) || ((!!sim.ball || !!ret) && thrownColor === i);

  /** The balls on the rack right now, as indices. */
  const onRack = () => {
    const out = [];
    for (let i = 0; i < BALL_COLORS; i++) if (!isOut(i)) out.push(i);
    return out;
  };

  /**
   * May a ball be taken on this screen now (17.2)? This bowler's turn, the table facing them and
   * not turning, in the roll phase or while the pinsetter works (a flick before the roll phase only
   * sets the ball down). Never on the computer's turn.
   */
  function takeContext() {
    if (lacks3d()) return false; // nothing to throw at: the lane is not drawn here
    if (disposed || overShown || match.over || table.calibOn || isBotTurn()) return false;
    if (table.phase !== 'roll' && table.phase !== 'cycle') return false;
    if (match.turn !== fingerSeat()) return false;
    if (table.turns && (table.facing !== match.turn || table.turnPending)) return false;
    return true;
  }
  const canTake = () => !blockedNow && takeContext();

  // A ball in a hand, a ball set down: where it went and what it sounds like.
  const quietRack = () => !rackHere();

  /** Put the ball back in its place on the rack (the view eases it there from where it was drawn). */
  function backToRack(quiet) {
    const had = carry || placed;
    carry = null;
    placed = null;
    hand = null;
    if (had && !quiet && !quietRack() && sfx.rackKnock) sfx.rackKnock(0.5);
  }

  /** Set a ball down on the approach near (x, y): between the gutters, behind the foul line, on screen. */
  function setDown(ball, x, y) {
    const g = sim.geo;
    placed = {
      ball,
      x: clamp(x, g.gx0 + g.r, g.gx1 - g.r),
      y: clamp(y, g.foulY + g.r, g.holdMaxY),
      at: clockMs,
    };
    carry = null;
    hand = null;
    if (here(g.homeY) && sfx.put) sfx.put();
  }

  /** The ball in the hand follows the finger, even over the rack; on the approach it is where a throw would start. */
  function syncHand() {
    if (!carry || !hand) return;
    const g = sim.geo;
    const onAp = raw.x >= g.gx0 && raw.x <= g.gx1;
    hand.x = onAp ? clamp(raw.x, g.holdMinX, g.holdMaxX) : clamp(raw.x, g.r, g.W - g.r);
    hand.y = Math.min(raw.y, g.holdMaxY);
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
      const c = carry;
      carry = null;
      hand = null;
      if (!c) return;
      const g = sim.geo;
      const seat = fingerSeat();
      // Let go over the rack, not over the approach: it is put back.
      if (raw.x < g.gx0 || raw.x > g.gx1) {
        carry = c;
        backToRack(false);
        return;
      }
      if (!table.canRoll(seat)) {
        // The pinsetter is not done: the ball is set down and the line says why.
        setDown(c.ball, shot.x, shot.y);
        if (table.phase === 'cycle' || table.phase === 'spin') setHint('The pins are still being set.', HINT_MS);
        return;
      }
      // The help goes before the throw, not after: a foul puts its own line up during `roll`.
      const was = hint.textContent;
      setHint('');
      lastThrown[seat] = c.ball;
      if (!table.roll(shot, seat)) {
        setDown(c.ball, shot.x, shot.y);
        setHint(was);
      }
    },
    // The finger let go too slowly to throw (or ran over the line slowly): set down where it is if
    // that is on the approach, otherwise back where it came from.
    onLift: () => {
      const c = carry;
      hand = null;
      if (!c) return;
      const g = sim.geo;
      if (raw.x >= g.gx0 && raw.x <= g.gx1) setDown(c.ball, raw.x, raw.y);
      else {
        carry = c;
        backToRack(false);
      }
    },
    onCancel: () => {
      // A hold taken away (a menu, a resize, a new match): the ball goes back quietly.
      if (carry) {
        backToRack(true);
      }
      hand = null;
    },
  });

  // A touch beside the approach (the seats) never picks a ball up; the rack does, by its balls.
  const onApproach = (x) => {
    const g = sim.geo;
    return x >= g.x0 - g.gw && x <= g.x1 + 0.4 * g.gw;
  };
  // The bowler's screen is drawn leaning toward the bowler (tuning.js, nearScale), wider than the
  // lane is played. A touch is turned back to the lane as played, so the ball in the hand sits
  // under the finger and the ball goes where the finger sent it on the glass.
  const trueX = (x, y) => {
    if (v3) return x; // the 3D view's touch is already the lane as played
    const g = sim.geo;
    return g.cx + (x - g.cx) / nearScale(g, table.tuning, y);
  };
  const laneThrow = {
    // One gesture: a finger on a rack ball (or on the approach, where a ball was set down) takes the
    // ball, carries it, and a flick throws it.
    down: (x, y, t) => {
      if (!canTake()) return false;
      const tx = trueX(x, y);
      raw.x = tx;
      raw.y = y;
      const slot = slotAt(tx, y);
      let ball = -1;
      let fromRack = false;
      if (slot >= 0) {
        ball = rackModel.colors[slot];
        if (isOut(ball)) return false;
        fromRack = true;
      } else if (placed && onApproach(tx)) {
        ball = placed.ball;
      } else {
        return false;
      }
      thrower.setGeo(sim.geo, throwTuning(ball));
      if (!thrower.down(tx, y, t)) return false;
      const swapped = fromRack && placed ? placed : null;
      placed = null;
      carry = { ball };
      if (fromRack) {
        table.setBall(ball, fingerSeat());
        if (swapped && sfx.rackKnock && rackHere()) sfx.rackKnock(0.4);
        if (sfx.take && rackHere()) sfx.take(ballSpec(ball, table.tuning).lb);
      }
      syncHand();
      return true;
    },
    move: (x, y, t) => {
      const tx = trueX(x, y);
      raw.x = tx;
      raw.y = y;
      thrower.move(tx, y, t);
      syncHand();
    },
    up: (t) => thrower.up(t),
    cancel: () => thrower.cancel(),
    get held() {
      return thrower.held;
    },
  };
  const unbind = bindFlickPointer(canvas, scr, laneThrow);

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
    const k = scrScale();
    // (3D: on the approach between the foul line and the ball's home, so it hides none of the long lane)
    if (v3) v3.laneToScreen(g.cx, g.foulY + 0.45 * (g.homeY - g.foulY), spot, v3.handZ);
    else scr.laneToScreen(g.cx, g.foulY - 0.13 * g.H, spot);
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
    const k = scrScale();
    const near = showsLane();
    const turned = pass && table.facing === 1;
    const frameText = match.over ? '–' : `${Math.min(match.frames, table.phase === 'cycle' && table.last ? table.last.frame : match.frame)}/${match.frames}`;
    // The bowler's screen: the strip left of the approach. The watcher's: the strip beside the
    // lane on their left, which is the lane's right.
    let stripW = 0;
    if (v3) {
      // The 3D lane has no strip beside the lane to put the totals in. They stand in a corner of the
      // screen that the picture leaves free, upright for whoever holds this iPad: the bowler's (and the
      // only) iPad, bottom left, on the approach; the watcher's, top left, on the next lane's side (the
      // picture there runs the lane up to the seam). In pass and play the second player's screen turns,
      // so the corner goes to the top right.
      spot.x = 0;
      spot.y = 0;
    } else if (near) {
      scr.laneToScreen(g.x0 / 2, g.foulY + 0.52 * g.approach, spot);
      stripW = g.x0 * k;
    } else {
      scr.laneToScreen(g.gx1 + (g.W - g.gx1) / 2, 0.62 * g.H, spot);
      stripW = (g.W - g.gx1) * k;
    }
    // The spot is part of the key: the 3D camera turns with the table a frame after the turn does.
    const key = [near, turned, !!v3, Math.round(spot.x), Math.round(spot.y), table.spinning, viewW, viewH, k, g.x0, g.foulY, match.scores[0], match.scores[1], match.turn, match.over, frameText, alone ? best[match.frames] : 0].join('|');
    if (key === boardKey) return;
    boardKey = key;
    let w = Math.max(44, Math.min(120, stripW - 12));
    if (v3) w = Math.max(76, Math.min(104, viewW * 0.125));
    const small = w < 76;
    board.style.width = `${w}px`;
    if (v3) {
      const side = turned ? 'right' : 'left';
      const edge = 10;
      board.style.left = 'auto';
      board.style.right = 'auto';
      board.style.top = 'auto';
      board.style.bottom = 'auto';
      board.style[side] = `${edge}px`;
      // The bowler's iPad: the bottom edge. The watcher's, and the turned screen's: the top, under the menu button's row.
      if (near && !turned) board.style.bottom = 'calc(env(safe-area-inset-bottom, 0px) + 14px)';
      else board.style.top = 'calc(env(safe-area-inset-top, 0px) + 60px)';
      board.style.transform = turned ? 'rotate(180deg)' : 'none';
    } else {
      board.style.left = `${Math.round(spot.x)}px`;
      board.style.right = 'auto';
      board.style.top = `${Math.round(spot.y)}px`;
      board.style.bottom = 'auto';
      board.style.transform = `translate(-50%,-50%)${turned ? ' rotate(180deg)' : ''}`;
    }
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
  btnLeave.textContent = 'Change game'; // main.js keeps the link to the other iPad and shows the games
  btnLeave.addEventListener('click', () => onLeave && onLeave());
  // The tickets: a strip per seat that prints on this iPad (CONTRACT section 32.8), hanging from the
  // card's bottom edge: one centred, two at 30% and 70% with seat 0 on the left. Each strip's label
  // and receipt sit on the card, under a heading when there are two. The result card is in the upper
  // part of the screen so a few tickets show below it.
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
      const strip = o.tickets.strip(who, { paper: 'pink', kind: 'paper' }); // bowling's ticket stock (CONTRACT 33.5a)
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
  card.append(overTitle, overScore, overNote, overSheets, overTickets, btnAgain, btnLeave);
  // no new game while another player's tickets are still on a strip (CONTRACT 39.3)
  const tixWait = waitForTickets(o.tickets, [btnAgain, btnLeave], { before: btnAgain, pass });
  // The strips hang off the card's bottom edge, and the card sits high so a few tickets show.
  card.style.position = 'relative';
  card.style.overflow = 'visible';
  card.style.maxHeight = 'none';
  if ((typeof window !== 'undefined' && window.innerWidth < 500) || players === 2) {
    // a phone, or two sheets of frames: a snugger card, so its slot sits higher and the strip hangs further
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
    const turnedCard = pass && table.facing === 1;
    card.style.transform = turnedCard ? 'rotate(180deg)' : '';
    cardTurned = turnedCard;
    // The strips hang from the card's own bottom edge: turned, that edge faces the top of the
    // screen, so the card moves down the screen and its tickets hang toward the player who finished.
    if (printing.length) {
      over.style.alignItems = turnedCard ? 'flex-end' : 'flex-start';
      over.style.paddingTop = turnedCard ? '' : CARD_TOP;
      over.style.paddingBottom = turnedCard ? CARD_BOTTOM : '';
    }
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
    layoutTickets();
    for (const { seat, strip } of printing) {
      const won = alone || match.winner == null ? null : match.winner === seat;
      const result = payout('bowling', { score: s[seat], marks: match.sheet(seat).map((f) => f.marks), won });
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
    if (overShown || !showsLane()) return '';
    if (bot && match.turn === BOT_SEAT) return table.phase === 'roll' ? 'bot' : '';
    if (!takeContext()) return '';
    // A ball set down that has waited a few seconds: the touch is what is missing.
    if (placed && clockMs - placed.at >= PLACED_HINT_MS && table.phase === 'roll') return 'placed';
    if (carry || placed) return '';
    // The first ball of each person's game; after that the ringed ball on the rack says enough.
    if (!rolled[fingerSeat()]) return pass ? `first${match.turn}` : 'first';
    return '';
  }

  function helpText(key) {
    if (key === 'bot') return 'The computer is bowling.';
    if (key === 'placed') return 'Touch the approach and flick.';
    if (key.startsWith('first')) {
      const who = pass ? `Player ${Number(key.slice(5)) + 1}: t` : 'T';
      return `${who}ouch a ball on the rack, carry it to the approach and flick. Curl your finger as you let go to hook the ball.`;
    }
    return '';
  }

  // --- sound: each iPad plays what happens on its own screen ------------------------------------
  /** Is this place on the lane drawn on this screen? */
  function here(y) {
    if (solo) return true;
    scr.laneToScreen(sim.geo.cx, y, spot);
    return spot.y >= 0 && spot.y <= viewH;
  }
  const loud = (speed, full) => Math.max(0.1, Math.min(1, speed / (full * sim.geo.s)));
  const deckHere = () => here(sim.geo.headY);
  const rackHere = () => here(sim.geo.ret.y1);

  /**
   * Does the first contact sound like a whole rack going over, or like a few pins? A whole one: the
   * ball into the head pin or one beside it, with at least six pins up. The pin just struck counts
   * even if this step already tipped it over.
   */
  function fullCrash(pin) {
    const up = sim.standing();
    return pin <= 3 && up.length + (up.includes(pin) ? 0 : 1) >= 6;
  }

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
        syncStyleView(); // the lane style may have changed with it (a new sim)
        setViewGeo();
        thrower.setGeo(sim.geo, throwTuning());
        // The lane changed under a ball in the hand or set down: it goes back to the rack.
        if (thrower.held) thrower.cancel();
        backToRack(true);
        placeHint();
        boardKey = '';
        sheetKey = '';
        break;
      case 'cancelInput':
        if (thrower.held) thrower.cancel();
        backToRack(true);
        botPlan = null;
        break;
      case 'look':
        // A guest asked for a lane theme (the table checked it): applied as the host's own choice.
        if (authority) applyLook(data.look);
        break;
      case 'style':
        // A guest asked for the other lane (the table checked it): a fresh game on it, for both.
        if (authority && o.onNotice) o.onNotice(changeStyle(data.style, true));
        break;
      case 'notice':
        if (o.onNotice) o.onNotice(data.text);
        break;
      case 'adopt':
        sheetKey = '';
        boardKey = '';
        break;
      case 'restart':
        hideOver();
        helpKey = '';
        rolled[0] = rolled[1] = false;
        for (let i = 0; i < BALL_COLORS; i++) rackModel.colors[i] = i;
        carry = null;
        placed = null;
        hand = null;
        lastThrown[0] = lastThrown[1] = -1;
        call = null;
        ret = null;
        botPlan = null;
        foulAt = -1e9;
        sheetKey = '';
        sfx.quiet();
        break;
      case 'roll':
        thrownColor = match.colors[data.seat] | 0;
        rolled[data.seat] = true;
        lastThrown[data.seat] = thrownColor;
        if (data.seat === fingerSeat() || solo) {
          carry = null;
          placed = null;
        }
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
        if (clockMs - lastCrashAt > CRASH_GAP_MS) sfx.hit(loud(data.speed, 2200), { full: fullCrash(data.pin) });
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
    const rack = onRack();
    try {
      const up = sim.standing();
      const standing = [];
      for (const p of sim.pins) if (up.includes(p.id)) standing.push({ id: p.id, x: p.x, y: p.y });
      const s = chooseShot({ geo: g, tuning: table.tuning, standing, level: bot, random: Math.random, balls: rack, lane: table.style === 1 ? '3d' : '' });
      if (s && [s.x, s.y, s.vx, s.vy].every((n) => Number.isFinite(n)) && s.vy < 0) {
        const ball = rack.includes(s.ball) ? s.ball : rack[0];
        return { ...s, ball, spin: Number.isFinite(s.spin) ? s.spin : 0, foul: false };
      }
    } catch (err) {
      console.error(err);
    }
    const ball = rack.length ? rack[0] : 2;
    return { x: g.cx, y: g.foulY + 0.5 * g.r, vx: 0, vy: -0.6 * table.tuning.maxSpeed * g.s * ballSpec(ball, table.tuning).speed, spin: 0, foul: false, ball };
  }

  /**
   * The computer takes its turn like a person: it waits, takes a ball off the rack, carries it to its
   * starting spot, goes across, draws back and lets go.
   */
  function botTick(now, blocked) {
    if (!bot) return;
    const reset = () => {
      if (botPlan && botPlan.shot) hand = null;
      botPlan = null;
    };
    if (match.turn !== BOT_SEAT || !table.canRoll(BOT_SEAT) || blocked) return reset();
    if (!botPlan) {
      botPlan = { thinkUntil: now + BOT_THINK_MIN_MS + Math.random() * (BOT_THINK_MAX_MS - BOT_THINK_MIN_MS), shot: null, t0: 0, slot: 0 };
      return;
    }
    if (!botPlan.shot) {
      if (now < botPlan.thinkUntil) return;
      const shot = planBotShot();
      botPlan.slot = Math.max(0, rackModel.colors.indexOf(shot.ball));
      botPlan.shot = shot;
      botPlan.t0 = now;
      table.setBall(shot.ball, BOT_SEAT);
      if (sfx.take && rackHere()) sfx.take(ballSpec(shot.ball, table.tuning).lb);
      return;
    }
    const g = sim.geo;
    const shot = botPlan.shot;
    const el = now - botPlan.t0;
    if (!hand) hand = { x: g.rackSlots[botPlan.slot].x, y: g.rackSlots[botPlan.slot].y };
    if (el < BOT_CARRY_MS) {
      // Off the rack, lifted and carried to where a person would stand to start.
      const a = el / BOT_CARRY_MS;
      const e = a * a * (3 - 2 * a);
      const from = g.rackSlots[botPlan.slot];
      hand.x = from.x + (g.homeX - from.x) * e;
      hand.y = Math.min(g.holdMaxY, from.y + (g.homeY - from.y) * e);
      return;
    }
    const u = (el - BOT_CARRY_MS) / BOT_WIND_MS;
    if (u >= 1) {
      botPlan = null;
      hand = null;
      lastThrown[BOT_SEAT] = shot.ball;
      table.roll(shot, BOT_SEAT);
      return;
    }
    // Across to the line of the shot, back, then forward to the release point.
    const a = Math.min(1, u / 0.4);
    const across = a * a * (3 - 2 * a);
    const swing = u > 0.4 ? (u - 0.4) / 0.6 : 0;
    const back = Math.sin(swing * Math.PI) * 1.6 * g.r * (1 - swing);
    const y = g.homeY + (shot.y - g.homeY) * swing * swing + back;
    hand.x = g.homeX + (shot.x - g.homeX) * across;
    hand.y = Math.min(g.holdMaxY, y);
  }

  // --- drawing ----------------------------------------------------------------------------------
  const scorerModel = { look: 0, nowMs: 0, frames: 10, players, sheets: [], names: [], scores: [0, 0], turn: 0, frame: 1, ball: 1, call: null, max: 300 };
  const callModel = { kind: '', t: 0, nowMs: 0 };
  const cycleModel = { kind: '', t: 0, plan: null };
  const retModel = { t: 0, plan: null, color: 0 };
  const rackModel = { colors: [], out: [], pick: -1 };
  const viewModel = { w: 0, h: 0 };
  for (let i = 0; i < BALL_COLORS; i++) rackModel.colors.push(i);
  const frameModel = {
    nowMs: 0, ball: null, ballColor: 0, hand: null, placed: null, pins: null, cycle: null, ret: null, rack: rackModel,
    canRoll: false, pickHint: false, foulT: -1, scorer: scorerModel, call: null, callOverlay: true,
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

  /**
   * The call (strike, spare...) for each reader, in screen space: the panels do not move while the
   * table turns (17.3). Two iPads: one, upright, on each device. Pass and play: one upright in the
   * lower half and one turned in the upper. One player: one upright, near the top.
   */
  function drawCalls() {
    const cw = canvas.width;
    const ch = canvas.height;
    const g = sim.geo;
    const laneW = g.lw * scrScale() * pixelRatio;
    const w = Math.min(0.86 * cw, Math.max(300, 1.15 * laneW));
    const h = w / 2;
    // The panel drops in from above it (turned: from below), about 0.65 of its width.
    const lead = 0.3 * w;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const put = (frac, turned) => {
      const lo = turned ? h / 2 : h / 2 + lead;
      const hi = turned ? ch - h / 2 - lead : ch - h / 2;
      const cy = lo <= hi ? clamp(frac * ch, lo, hi) : ch / 2;
      view.drawCallAt(ctx, cw / 2, cy, w, turned, callModel);
    };
    if (pass) {
      put(0.38, true);
      put(0.62, false);
    } else {
      // (two iPads, 3D: the bowler's iPad shows the lane's near end, with the rack's hood low on the right, so the call rides higher)
      put(solo ? 0.34 : v3 ? 0.28 : 0.36, false);
    }
  }

  function draw(now) {
    const m = frameModel;
    if (call && now - call.t0 > CALL_MS) call = null;
    if (ret && now - ret.t0 > ret.plan.total) ret = null;
    m.nowMs = now;
    m.ball = sim.ball;
    m.hand = hand;
    m.placed = placed;
    m.pins = sim.pins;
    // The ball the view draws in a hand or set down (or rolling, while one is on the lane).
    m.ballColor = sim.ball
      ? thrownColor
      : carry ? carry.ball : placed ? placed.ball : botPlan && botPlan.shot ? botPlan.shot.ball : match.colors[match.turn] | 0;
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
    // The touch hint at the ball that was set down: it may be flicked now.
    m.canRoll = !!placed && !carry && !blockedNow && takeContext() && table.canRoll(fingerSeat());
    // The balls not on the rack: in the hand, set down, on the lane, coming home.
    const out = rackModel.out;
    out.length = 0;
    for (let i = 0; i < BALL_COLORS; i++) if (isOut(i)) out.push(i);
    // This screen's bowler must take a ball now: the view points at the rack and rings the last one thrown.
    m.pickHint = canTake() && !carry && !placed && !sim.ball && !ret && showsLane();
    rackModel.pick = lastThrown[fingerSeat()];
    m.foulT = now - foulAt <= FOUL_LAMP_MS ? now - foulAt : -1;
    if (call) {
      callModel.kind = call.kind;
      callModel.t = now - call.t0;
      m.call = callModel;
    } else {
      m.call = null;
    }
    callModel.nowMs = now;
    fillScorer(now);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (lacks3d()) {
      // The host's lane is the long 3D one and this iPad cannot draw it. The classic picture would be
      // wrong, so say so (the host has been asked for the classic lane).
      const cw = canvas.width;
      const ch = canvas.height;
      ctx.fillStyle = '#0d0b09';
      ctx.fillRect(0, 0, cw, ch);
      ctx.fillStyle = '#e8dfc8';
      ctx.font = `${Math.round(22 * pixelRatio)}px ui-serif, Georgia, serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(NO_3D, cw / 2, ch / 2);
      return;
    }
    if (v3) {
      // The 3D lane: the picture is on the WebGL canvas below; this one keeps only the calls.
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      m.angle = lane.angle;
      m.mode = mode;
      m.cfg = table.cfg;
      viewModel.w = viewW;
      viewModel.h = viewH;
      m.view = viewModel;
      m.calibOn = table.calibOn;
      v3.draw(m);
      if (call) drawCalls();
      return;
    }
    view.drawBackdrop(ctx, canvas.width, canvas.height);
    lane.applyLaneTransform(ctx, pixelRatio);
    view.draw(ctx, m);
    if (call) drawCalls();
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
    // Watchdog: a ball in a hand or set down belongs to a bowler's turn at a table facing them. When
    // the turn, the table or the match moves on, it goes back to the rack (quietly).
    if ((carry || placed) && !takeContext()) {
      if (thrower.held) thrower.cancel();
      backToRack(true);
    }
    const due = helpDue();
    if (due !== helpKey) {
      const text = helpText(due);
      if (text) {
        setHint(text, due === 'bot' ? 0 : HINT_MS * (due.startsWith('first') ? 2 : 1));
      } else if (helpKey && hint.textContent === helpText(helpKey)) {
        setHint(''); // the line that was up has done its work
      }
      helpKey = due;
    }
    // A guest that cannot draw the 3D lane keeps asking the host for the classic one until it answers.
    if (!authority && no3d && !askedClassic && table.style === 1) syncStyleView();
    updateBoard();
  }

  /** How loud the roll is on this screen, 0 to 1. */
  function rollLevel() {
    const b = sim.ball;
    if (!b || b.st !== BALL.LANE || !here(b.y)) return 0;
    return Math.min(1, Math.hypot(b.vx, b.vy) / (table.tuning.maxSpeed * sim.geo.s));
  }

  /**
   * The lane style (CONTRACT-scenes 7.1). The authority starts a fresh game on the new lane for both
   * tables; a guest asks the host. `asked`: the other iPad asked for it. Returns the line to show.
   */
  function changeStyle(i, asked) {
    if (i === 1 && no3d) return asked ? `The other iPad asked for first person. ${NO_3D}` : NO_3D;
    if (!authority) return table.setStyle(i) ? 'The other iPad is asked to change the view.' : '';
    if (i === table.style) return `View: ${STYLES[i]}.`;
    if (thrower.held) thrower.cancel();
    hand = null;
    botPlan = null;
    table.setStyle(i);
    return `View: ${STYLES[table.style]}. A new game starts.`;
  }

  /** Authority: take a lane theme as a tuning change (saved, applied when the table is idle, sent to the guest). */
  function applyLook(v) {
    saved = sanitizeTuning({ ...saved, look: v });
    saveJson(TUNING_KEY, saved);
    clearTimeout(tuneTimer);
    table.requestCfg(null, saved);
  }

  /** How far down the lane the ball is: 0 at the foul line, 1 at the pins. */
  function rollFar() {
    const g = sim.geo;
    const b = sim.ball;
    return b ? clamp((g.foulY - b.y) / (g.foulY - g.headY), 0, 1) : 0;
  }

  placeHint();
  if (o.onNotice) o.onNotice(`Scene: ${LOOKS[look()]}. To compare the three: Menu, then Scene.`);

  return {
    table,
    /** The sim in use (sim.js, or sim3d.js on the 3D lane): a new object when the lane changes. */
    get sim() {
      return sim;
    },
    /** The lane styles (CONTRACT-scenes section 7): the menu's Lane row. */
    styles: STYLES,
    styleLabel: 'View',
    get style() {
      return table.style;
    },
    /** Choose the lane (0 Classic, 1 3D). A change starts a fresh game. Returns the line to show, or ''. */
    setStyle(i) {
      const v = Number(i);
      if (!Number.isInteger(v) || v < 0 || v >= STYLES.length || disposed) return '';
      return changeStyle(v, false);
    },
    /** The 3D lane's view (view3d.js), or null on the classic lane. */
    get view3d() {
      return v3;
    },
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
    /** The look in use, 0..2, and the names of the three (the menu's "Lane theme" row). */
    get look() {
      return look();
    },
    looks: LOOKS,

    /** One animation frame. `blocked`: a menu or sheet is open, so the finger does nothing. */
    frame(now, blocked) {
      if (disposed) return;
      const stop = blocked || overShown;
      blockedNow = stop;
      clockMs = now;
      // A hold that is no longer allowed is dropped by `cancel` (the ball goes back), never by
      // switching the thrower off under the finger, which would lose it without a word.
      const may = !stop && takeContext();
      if (!may && thrower.held) thrower.cancel();
      thrower.enabled = may;
      botTick(now, stop || document.hidden);
      step(now);
      const level = blocked ? 0 : rollLevel();
      sfx.rolling(level, level > 0 ? { far: rollFar(), lb: ballSpec(thrownColor, table.tuning).lb } : undefined);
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
      if (v3 && glCanvas) {
        glCanvas.style.width = `${w}px`;
        glCanvas.style.height = `${h}px`;
        v3.resize(w, h, ratio);
      }
      if (solo) table.requestCfg(worldFor(h), saved);
      else if (authority && cfg) table.requestCfg(cfg, saved);
      placeHint();
      boardKey = '';
      layoutTickets();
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

    /**
     * Choose a lane theme (0..2). The host (or the only iPad) applies it as it applies any tuning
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

    /** For the console and for tests: throw a ball without a finger. The seat's current ball (or `shot.ball`). */
    roll(shot) {
      const g = sim.geo;
      const seat = solo ? match.turn : me;
      if (shot && Number.isInteger(shot.ball)) table.setBall(shot.ball, seat);
      const ball = match.colors[seat] | 0;
      const s = { x: g.cx, y: g.foulY, vx: 0, vy: -0.6 * table.tuning.maxSpeed * g.s * ballSpec(ball, table.tuning).speed, spin: 0, foul: false, ...shot };
      const was = hint.textContent;
      setHint('');
      const b = table.roll(s, seat);
      if (!b) setHint(was);
      else {
        lastThrown[seat] = ball;
        carry = null;
        placed = null;
        hand = null;
      }
      return b;
    },

    dispose() {
      disposed = true;
      clearTimeout(tuneTimer);
      clearTimeout(hintTimer);
      unbind();
      sfx.quiet();
      if (overWatch) overWatch.disconnect();
      tixWait.dispose();
      for (const { strip } of printing) strip.dispose();
      tixLayer.remove();
      drop3d();
      view2d.dispose();
      hint.remove();
      board.remove();
      over.remove();
    },
  };
}
