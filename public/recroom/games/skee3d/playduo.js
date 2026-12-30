// Skee Ball in 3D on two iPads: the runner. `createPlay` (play.js) hands over to `createDuoPlay` when the
// shell asks for a 'host' or a 'guest'. One machine stands across both iPads: the host's iPad shows the
// near half (the ball return, the near lane), the guest's the far half turned half a turn (the hop, the
// board and its rings), as one picture through one camera (duocam.js). The table turns to face whoever
// rolls next, on both iPads together, at the classic table's timing. The turn flow, the match and the
// messages are table.js (CONTRACT-skee3d.md section 10); this file is the picture, the sounds, the
// lights, the readout and the tickets, driven by the table's events.
//
// What is the same as one iPad: the machine, the lights and the marquee, the sounds, the hot hand
// (three 40s in a row pay tickets, as rules.js), the flick (throw.js), the game-over front with the
// result and the tickets (front.js, ../hoops/result.js). What is not on two iPads: the ball camera and
// the replay of a 100 (the picture is one across two screens and a camera that leaves it would tear it),
// and the tuning panel (the host's tuning only decides the ball's physics, and each roller runs its own
// ball, so both iPads carry the same shipped tuning).
//
// Since section 11 the machine is the classic's: its proportions (tuning.js DUO_SHAPE), its painting as
// the textures (duoart.js), the 'classic' view that fills the two screens as the classic does, and the
// start of every run: the dime in the slot, the lever, nine balls rolling down the chute, the ball in the
// hand rolling under the finger (the classic's own games/alley/arcade.js under the finger).

import { TUNING_META, sanitizeTuning, geometry, DUO_SHAPE } from './tuning.js';
import { project, soloWorld, unprojectToPlane } from './camera.js';
import { duoControls, duoRack } from './duoart.js';
import { createArcade } from '../alley/arcade.js';
import { loadPlan } from '../alley/load.js';
import { duoWorld, duoCamera, deviceCamera, blendDuo, copyDuo, DUO_VIEWS } from './duocam.js';
import { createThrow } from './throw.js';
import { createView } from './view.js';
import { createLights } from './lights.js';
import { pocketValue } from '../alley/rules.js';
import { createGame as createStreak } from './rules.js';
import { frontPose, slotPoint, buttonFace, faceRect, displayText, ease, FRONT, PAPER_SCALE } from './front.js';
import { createSkeeHud } from './hud.js';
import { createSkeeTable } from './table.js';
import { createAlleySounds } from '../alley/sounds.js';
import { NAME, TICKET_TITLE } from '../alley/name.js';
import { createFrontResult } from '../hoops/result.js';
import { payout } from '../../tickets/payout.js';
import { LOOKS, cleanLook } from './theme.js';

export const DUO_TUNING_KEY = 'recRoom.skee3d.tuning';
const VIEW_BLEND_S = 0.5;
const HAND_S = 0.3; // a ball's way from the rack to the hand
const COUNT_STEP_S = 0.05;
const DIP_MS = 220; // the picture dips to black at the game's end, and back up on the front
const MAX_FRAME_S = 0.1;
const PRINT_DELAY_MS = 650;
const KNOB_BACK = 1.6; // lever knob radii: the knob's centre is about this high, seen from about 42 degrees
const READOUT_ROW = 1700; // the classic's row (820 x 1180, its lane px) where its readout is printed on the left rail

function loadJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

/**
 * @param {object} o what main.js's startRunner builds for a classic two-iPad runner
 * @param {'host'|'guest'} o.mode
 * @param {{W:number,H:number,G:number}} o.cfg the world: the host's screen size and the gap (a guest gets the host's)
 */
export function createDuoPlay(o) {
  const { canvas, ctx, onLeave } = o;
  const mode = o.mode === 'guest' ? 'guest' : 'host';
  const authority = mode === 'host';
  const me = authority ? 0 : 1;
  let viewW = o.cw;
  let viewH = o.ch;
  let pixelRatio = o.dpr;
  let disposed = false;
  const saved = sanitizeTuning(loadJson(DUO_TUNING_KEY));
  const tune = { ...saved, ...DUO_SHAPE, floorDrop: -FRONT.z0 };
  const geo = geometry(tune);
  const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const sfx = createAlleySounds(o.audio || { output: null });
  const r = geo.ballR;

  try {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  } catch {
    /* no 2D context: nothing to clear */
  }
  const glCanvas = document.createElement('canvas');
  glCanvas.className = 'skee3d-gl';
  glCanvas.setAttribute('aria-label', 'The Skee Ball machine, across both iPads');
  glCanvas.style.cssText = 'position:fixed;left:0;top:0;z-index:0;display:block;touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;';
  if (canvas && canvas.parentNode) canvas.after(glCanvas);
  else document.body.prepend(glCanvas);

  let look = cleanLook(o.look); // the scene this iPad shows (theme.js LOOKS); the host's word, by the table
  let view;
  try {
    // no vignette: it would darken the two screens' edges at the seam and break the one picture
    view = createView({ canvas: glCanvas, geo, tuning: tune, look: { vignette: 0, duo: true }, scene: look, onSceneFail });
  } catch (err) {
    glCanvas.remove();
    throw err;
  }
  const lights = createLights({ geo });
  view.setLights(lights);
  /** Cosmic could not be loaded or built here: this iPad stays Classic, and if it is the host, so do both. */
  function onSceneFail() {
    if (disposed) return;
    if (o.onNotice) o.onNotice('Cosmic did not load. The scene stays Classic.');
    if (authority && ready) table.setLook(0);
    showLook(0);
  }

  // --- the table (the match, the messages, the ball) -------------------------------------------------
  const streaks = [createStreak(), createStreak()]; // per seat: the hot hand, counted as the balls drop
  const hundreds = [0, 0];
  const lastBall = [0, 0];
  const dropSeen = new Set();
  let table = null;
  let ready = false; // the table, the cameras and the scene exist
  const table0 = createSkeeTable({
    mode,
    cfg: { W: o.cfg.W, H: o.cfg.H, G: o.cfg.G },
    geo,
    tuning: tune,
    seed: o.seed != null ? o.seed : (Date.now() ^ 0x5bd1e995) >>> 0,
    send: o.send,
    rtt: o.rtt,
    peerPresent: o.peerPresent,
    on: onEvent,
    ritual: true,
    view: 'classic',
    look,
  });
  table = table0;
  const match = table.match;

  // --- cameras -------------------------------------------------------------------------------------
  let world = duoWorld(table.cfg);
  let bases = null; // { classic, stand, top }
  let viewKind = table.view;
  let blend = null; // { from, t } a change of view
  const baseNow = duoCamera(world, geo, 'classic');
  const baseFrom = duoCamera(world, geo, 'classic');
  const drawn = deviceCamera(baseNow, world, viewW, viewH, 0, null);
  const restCam = deviceCamera(baseNow, world, viewW, viewH, 0, null); // the roller's camera at rest (no turn)
  const pictureScale = () => viewW / world.W;

  // The flick: the picture's px are the host's screen px (the picture is W wide); a flick of the same
  // size in screen px as on one iPad, so its comfortable speed is read against one screen's height.
  const th = createThrow({ world: { L: viewH, tall: 0 }, geo, tuning: tune });
  const sp = { u: 0, v: 0, d: 0 };
  /** A machine point to this screen's CSS px through the camera in use. */
  function toScreen(x, y, z, out = { x: 0, y: 0, d: 0 }) {
    project(drawn, x, y, z, sp);
    const k = pictureScale();
    out.x = sp.u * k;
    out.y = sp.v * k;
    out.d = sp.d;
    return out;
  }
  const onScreen = (x, y, z, m = 0) => {
    const p = toScreen(x, y, z, tmpS);
    return p.d > 0 && p.x > -m && p.x < viewW + m && p.y > -m && p.y < viewH + m;
  };
  const tmpS = { x: 0, y: 0, d: 0 };
  const tmpA = { x: 0, y: 0, d: 0 };

  function refit() {
    world = duoWorld(table.cfg);
    view.setRoom(world, me === 1);
    bases = {};
    for (const v of DUO_VIEWS) bases[v] = duoCamera(world, geo, v);
    viewKind = table.view;
    blend = null;
    copyDuo(bases[viewKind], baseNow);
    layoutCameras();
  }

  function layoutCameras() {
    view.resize(viewW, viewH, pixelRatio);
    deviceCamera(baseNow, world, viewW, viewH, 0, restCam);
    th.setView(viewKind, restCam, { L: viewH, tall: 0 });
    placeHud();
  }

  // --- the DOM: the hud (pops, notices, the hot hand, the view button), the readout, the seam target ----
  const hud = createSkeeHud({ onView: () => cycleView(), reducedMotion });
  hud.setLook(look);
  hud.showPlate(false);
  hud.showView(true);
  hud.setView(viewKind);
  hud.layer.querySelector('.sk-view-tag').classList.remove('on');

  const board = document.createElement('div');
  board.style.cssText =
    'position:fixed;z-index:4;pointer-events:none;box-sizing:border-box;padding:6px 10px;border-radius:8px;' +
    'background:var(--slate,#1b1712);border:1px solid var(--brass-dark,#7a5f2c);color:var(--chalk,#f4efe6);font-family:var(--serif,Georgia,serif);' +
    'text-align:center;line-height:1.1;display:none;gap:6px;flex-direction:column;align-items:center;justify-content:center;white-space:nowrap;';
  const cells = {};
  for (const key of ['you', 'them', 'ball']) {
    const label = document.createElement('div');
    label.style.cssText = 'letter-spacing:0.08em;text-transform:uppercase;color:var(--dim,#bba98a);font-size:10px;';
    const value = document.createElement('div');
    value.style.cssText = 'font-variant-numeric:tabular-nums;font-size:17px;';
    const cell = document.createElement('div');
    cell.append(label, value);
    board.append(cell);
    cells[key] = { cell, label, value };
  }
  cells.you.label.textContent = 'You';
  cells.them.label.textContent = 'Them';
  cells.ball.label.textContent = 'Ball';
  document.body.append(board);
  let boardKey = '';

  const hint = document.createElement('div');
  hint.setAttribute('aria-live', 'polite');
  hint.style.cssText =
    'position:fixed;z-index:4;pointer-events:none;box-sizing:border-box;padding:8px 12px;border-radius:10px;left:50%;transform:translate(-50%,-50%);' +
    'background:var(--slate,#1b1712);border:1px solid var(--brass-dark,#7a5f2c);color:var(--chalk,#f4efe6);font-family:var(--serif,Georgia,serif);' +
    'font-size:17px;line-height:1.3;text-align:center;display:none;opacity:0.94;max-width:min(86vw,380px);';
  document.body.append(hint);
  let hintTimer = 0;
  /** The boxes of words in the scene's colours. */
  function dressHint() {
    hint.style.background = look ? 'rgba(7,5,26,0.86)' : 'var(--slate,#1b1712)';
    hint.style.borderColor = look ? 'rgba(64,236,255,0.6)' : 'var(--brass-dark,#7a5f2c)';
    hint.style.color = look ? '#eafaff' : 'var(--chalk,#f4efe6)';
  }
  if (look) dressHint();
  function showLook(i) {
    look = i;
    hud.setLook(i);
    dressHint();
    boardKey = '';
    view.setScene(i);
  }
  function setHint(text, ms = 0) {
    clearTimeout(hintTimer);
    hint.textContent = text || '';
    hint.style.display = text ? 'block' : 'none';
    if (text) {
      const p = toScreen(0, (geo.foulY + geo.hop.y0) / 2, 0, tmpA);
      hint.style.top = `${Math.round(Math.max(60, Math.min(viewH - 110, p.y)))}px`;
      if (ms > 0) hintTimer = setTimeout(() => setHint(''), ms);
    }
  }

  // the seam target, for lining the two iPads up (CONTRACT-skee3d section 10.6): a ring across the seam edge
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const target = document.createElementNS(SVG_NS, 'svg');
  target.setAttribute('aria-hidden', 'true');
  target.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;z-index:4;pointer-events:none;display:none;';
  const tLine = document.createElementNS(SVG_NS, 'line');
  const tRing = document.createElementNS(SVG_NS, 'circle');
  const tCross = document.createElementNS(SVG_NS, 'path');
  for (const el of [tLine, tRing, tCross]) {
    el.setAttribute('fill', 'none');
    el.setAttribute('stroke', '#ffd06a');
    el.setAttribute('stroke-width', '3');
  }
  target.append(tLine, tRing, tCross);
  document.body.append(target);
  function placeTarget() {
    // the seam edge is the top edge of both screens (the host's screen sits under the gap, the guest's turned over it)
    const x = viewW / 2;
    tLine.setAttribute('x1', '0');
    tLine.setAttribute('x2', String(viewW));
    tLine.setAttribute('y1', '1.5');
    tLine.setAttribute('y2', '1.5');
    tRing.setAttribute('cx', String(x));
    tRing.setAttribute('cy', '0');
    tRing.setAttribute('r', '38');
    tCross.setAttribute('d', `M${x - 16} 0 H${x + 16} M${x} 0 V30`);
  }

  function placeHud() {
    placeTarget();
    boardKey = '';
  }

  // the dip to black at the game's end and on the new game
  const dip = document.createElement('div');
  dip.style.cssText = `position:fixed;inset:0;z-index:3;background:#000;opacity:0;pointer-events:none;transition:opacity ${DIP_MS}ms linear;`;
  document.body.append(dip);

  // --- the front, the result and the tickets (one iPad's, on each) -------------------------------------
  let soloW = null;
  let frontAt = null;
  let overShown = false;
  let frontUp = false; // the camera is on the machine's front, on this iPad
  let overTimers = [];
  let printDue = null;
  const strip = o.tickets ? o.tickets.strip(o.tickets.whoOf(me, me) || 'me', { title: TICKET_TITLE, paper: 'buff', kind: 'paper' }) : null;
  let press = 0;
  let pressWhich = '';
  const result = createFrontResult({
    strip,
    onAgain: () => {
      table.again();
    },
    onLeave: () => onLeave && onLeave(),
    onPress: (which) => {
      press = 1;
      pressWhich = which;
    },
  });
  result.leaveBtn.textContent = 'Leave';
  result.leaveBtn.setAttribute('aria-label', 'Leave');
  let locked = false;
  let offLock = null;
  if (o.tickets && typeof o.tickets.onLock === 'function') {
    locked = !!o.tickets.locked;
    offLock = o.tickets.onLock((l) => {
      locked = !!l;
      applyLock();
    });
  }
  function applyLock() {
    result.againBtn.disabled = locked;
    result.leaveBtn.disabled = locked;
  }
  applyLock();

  function placeFront() {
    if (!overShown || !frontAt) return;
    result.place({ play: faceRect(drawn, buttonFace('play'), viewW, viewH), change: faceRect(drawn, buttonFace('leave'), viewW, viewH) });
    layoutStrip();
  }
  function layoutStrip() {
    if (!(strip && typeof strip.layout === 'function' && frontAt)) return;
    const front = (x, y, z, out) => {
      project(frontAt, x, y, z, sp);
      const k = viewH / frontAt.L;
      out.x = (viewW - frontAt.W * k) / 2 + sp.u * k;
      out.y = sp.v * k;
      return out;
    };
    const sl = slotPoint();
    const mid = front(0, sl.y, sl.z, { x: 0, y: 0 });
    const l = front(-sl.w / 2, sl.y, sl.z, { x: 0, y: 0 });
    const rr = front(sl.w / 2, sl.y, sl.z, { x: 0, y: 0 });
    const floor = front(0, FRONT.y, FRONT.z0, { x: 0, y: 0 });
    const half = Math.min(viewW / 2, Math.max(150, (rr.x - l.x) * 4.5));
    const x0 = Math.max(0, mid.x - half);
    const y0 = Math.max(0, mid.y - 12);
    strip.layout({
      vw: viewW,
      vh: viewH,
      dpr: pixelRatio,
      slot: { x: mid.x, y: mid.y, w: (rr.x - l.x) * PAPER_SCALE },
      floorPx: floor.y,
      floor: 'carpet',
      box: { x: x0, y: y0, w: Math.min(viewW - x0, 2 * half), h: viewH - y0 },
    });
  }

  const later = (ms, fn) => {
    const id = setTimeout(() => {
      overTimers = overTimers.filter((t) => t !== id);
      if (!disposed) fn();
    }, ms);
    overTimers.push(id);
  };
  const clearLater = () => {
    for (const t of overTimers) clearTimeout(t);
    overTimers = [];
  };

  function showOver() {
    if (overShown || disposed) return;
    overShown = true;
    cancelHold();
    setHint('');
    hud.clear();
    hud.showView(false);
    board.style.display = 'none';
    boardKey = '';
    lights.dimRoom(false);
    const mine = match.scores[me] || 0;
    const theirs = match.scores[1 - me] || 0;
    const won = match.winner === me;
    if (won) sfx.bell('winner');
    else sfx.lose();
    const hot = streaks[me].hotTickets;
    const pay = payout('alley', { score: mine, hundreds: hundreds[me], lastBall: lastBall[me], won, ticketPoints: undefined });
    const lines = pay.lines.slice();
    let total = pay.total;
    if (hot > 0) {
      lines.push({ text: `${hot} for ${streaks[me].hotRuns > 1 ? 'hot hands' : 'a hot hand'}`, n: hot });
      total += hot;
    }
    const sub = `${mine} to ${theirs}`;
    const headline = won ? 'YOU WIN' : 'YOU LOSE';
    const tx = [`${total} ${total === 1 ? 'ticket' : 'tickets'}`, lines.map((l) => l.text).join(' + ')];
    printDue = strip ? { total, lines } : null;
    // the picture dips to black, then this iPad's own front (as one iPad: the machine seen from the front)
    dip.style.opacity = '1';
    const t0 = reducedMotion ? 0 : DIP_MS;
    later(t0, () => {
      frontUp = true;
      soloW = soloWorld(viewH, viewW);
      frontAt = frontPose(soloW, geo);
      view.setDisplay(displayText({ headline, sub, lines: tx }));
      result.show(`${NAME}: ${headline}. ${sub}. ${total} tickets: ${lines.map((l) => l.text).join(', ')}.`);
      result.arm(false);
      placeFront();
      dip.style.opacity = '0';
      later(reducedMotion ? 0 : DIP_MS, () => {
        result.arm(true, false);
        if (strip && printDue) {
          const due = printDue;
          printDue = null;
          later(PRINT_DELAY_MS - DIP_MS > 0 ? PRINT_DELAY_MS - DIP_MS : 0, () => strip.print(due.total, { lines: due.lines }));
        }
      });
    });
  }

  function hideOver() {
    overShown = false;
    frontUp = false;
    printDue = null;
    clearLater();
    if (strip) strip.clear();
    result.hide();
    view.setDisplay(null);
  }

  // --- events from the table ---------------------------------------------------------------------------
  const lv = (v, full) => Math.max(0.05, Math.min(1, v / full));
  const here = (p, m = 40) => !p || onScreen(p[0], p[1], p[2], m);
  let shownScore = 0;
  let countAcc = 0;
  let hotCalled = false;

  function pop(text, x, y, kind) {
    hud.pop(text, x, y, kind);
  }

  function onDropEvent(e) {
    if (dropSeen.has(e.n)) return;
    dropSeen.add(e.n);
    const seat = e.seat === 1 ? 1 : 0;
    const res = streaks[seat].onDrop(e.value);
    if (e.value >= 100) hundreds[seat] += 1;
    lastBall[seat] = e.value || 0; // the pocket's own number: tickets/payout.js asks whether it was a 100
    const pays = e.pays == null ? e.value : e.pays; // Cosmic's sun is paid double
    lights.ring(e.ring);
    view.drop(e.ring, e.value, liveBall);
    const rg = geo.rings.find((q) => q.id === e.ring) || geo.rings[0];
    const w = geo.fromBoard(rg.c[0], rg.c[1], 0.03, [0, 0, 0]);
    const visible = here(w, 20);
    if (visible) {
      sfx.drop(e.value);
      const p = toScreen(w[0], w[1], w[2], tmpA);
      pop(`+${pays}`, p.x, p.y - 8, pays >= 100 ? 'big' : '');
    }
    if (e.value >= 100) {
      if (!reducedMotion) lights.show100();
      else lights.ring('c100l');
      if (visible) sfx.bell('hundred');
    } else if (e.value >= 50 && visible) sfx.bell('fifty');
    if (res.bonus > 0) {
      later(200, () => {
        if (res.bonus === 3) {
          const p = toScreen(0, 1.45, 0, tmpA);
          if (p.y > 40 && p.y < viewH - 40) hud.hot('HOT HAND', `+${res.bonus} tickets`, p.x, p.y);
          lights.marquee('race', 2.2);
          if (visible) sfx.bell('fifty');
          hotCalled = true;
        } else {
          const p = toScreen(0, 1.25, 0, tmpA);
          if (p.y > 40 && p.y < viewH - 40) pop(`+${res.bonus} tickets`, p.x, p.y, 'small');
          if (visible) sfx.ratchet();
        }
      });
    }
    hud.announce(`${pays} points${seat === me ? '' : ' for them'}.`);
    if (match.game.left === 1) lights.dimRoom(true);
  }

  function onEvent(type, data) {
    if (!ready) return; // the table's own start-up, before the rest exists
    switch (type) {
      case 'cfg':
        refit();
        break;
      case 'view': {
        if (data && DUO_VIEWS.includes(data.view) && bases && data.view !== viewKind) {
          if (!reducedMotion) {
            copyDuo(baseNow, baseFrom);
            blend = { t: 0 };
          } else blend = null;
          viewKind = data.view;
          if (reducedMotion) copyDuo(bases[viewKind], baseNow);
          hud.setView(viewKind);
          deviceCamera(bases[viewKind], world, viewW, viewH, 0, restCam);
          th.setView(viewKind, restCam, { L: viewH, tall: 0 });
        }
        break;
      }
      case 'look':
        showLook(data.look);
        break;
      case 'cancelInput':
        cancelHold();
        arcade.cancel();
        break;
      // what the roller did with the coin and the lever, here or on the other iPad
      case 'coin':
        if (data.local) sfx.coin();
        break;
      case 'rack':
        startLoad(data.n);
        if (data.local) sfx.ballsLoad(Math.max(0, data.n - loadFrom));
        break;
      case 'notice':
        if (o.onNotice) o.onNotice(data.text);
        break;
      case 'calib':
        target.style.display = table.calibOn ? 'block' : 'none';
        if (table.calibOn) cancelHold();
        break;
      case 'restart':
        hundreds[0] = hundreds[1] = 0;
        lastBall[0] = lastBall[1] = 0;
        streaks[0].reset();
        streaks[1].reset();
        dropSeen.clear();
        shownScore = 0;
        countAcc = 0;
        hotCalled = false;
        view.clearFx();
        lights.reset();
        lights.dimRoom(false);
        hud.clear();
        sfx.quiet();
        load = null;
        helpKey = '';
        if (overShown) {
          // the new game: down from the front, back to the picture across both iPads
          dip.style.opacity = '1';
          clearLater();
          if (strip) strip.clear();
          result.hide();
          later(reducedMotion ? 0 : DIP_MS, () => {
            hideOver();
            hud.showView(true);
            dip.style.opacity = '0';
            boardKey = '';
          });
        }
        break;
      case 'roll':
        if (data.local) sfx.set(lv(Math.hypot(data.launch.vel[0], data.launch.vel[1]), 6));
        else sfx.set(0.6);
        break;
      case 'rail':
        if (here(data.p)) sfx.rail(lv(data.speed, 3));
        break;
      case 'hop':
        if (here(data.p)) sfx.thump(lv(data.speed, 5));
        break;
      case 'land':
        if (here(data.p)) sfx.land(lv(data.speed, 4));
        break;
      case 'rim':
        if (here(data.p)) sfx.clack(lv(data.speed, 3), 0.5);
        break;
      case 'wall':
        if (here(data.p)) sfx.knock(lv(data.speed, 3));
        break;
      case 'net':
        if (here(data.p)) sfx.net(lv(data.speed, 4));
        break;
      case 'drop':
        onDropEvent(data);
        break;
      case 'back':
        if (data.gutter) sfx.gutter();
        else sfx.back();
        if (data.seat === me) say(data.gutter ? 'Into the gutter. Roll it again.' : 'Short. Roll it again.');
        break;
      case 'spin':
        if (o.audio && o.audio.spin) o.audio.spin(data.durMs, data.delayMs);
        cancelHold();
        break;
      case 'tie':
        if (o.onNotice) o.onNotice('Tied. One ball each to break it.');
        break;
      case 'over':
        showOver();
        break;
      case 'turn':
        shownScore = Math.min(shownScore, match.game.score);
        lights.dimRoom(match.game.left === 1);
        th.setView(viewKind, restCam, { L: viewH, tall: 0 });
        break;
      default:
    }
  }

  function say(text, warn = false) {
    const p = toScreen(0, (geo.foulY + geo.hop.y0) / 2, 0, tmpA);
    hud.notice(text, Math.max(60, Math.min(viewH - 110, p.y)), warn);
  }

  // --- the view ------------------------------------------------------------------------------------
  function cycleView() {
    if (disposed || overShown) return;
    const i = DUO_VIEWS.indexOf(table.view);
    sfx.button();
    table.setView(DUO_VIEWS[(i + 1) % DUO_VIEWS.length]);
  }

  // --- input (the roller's flick) ---------------------------------------------------------------------
  let pointerId = null;
  let blockedNow = false;
  const pic = { x: 0, y: 0 };
  function toPicture(e, out) {
    const rc = glCanvas.getBoundingClientRect();
    const k = pictureScale();
    out.x = (e.clientX - rc.left) / k;
    out.y = (e.clientY - rc.top) / k;
    return out;
  }
  let handShown = false;
  let handAnim = 1;
  let ballWas = false;
  const canPick = () => handShown && table.canRoll() && !blockedNow && !overShown && !table.spinning && !disposed && (!blend || blend.t >= 0.8) && handAnim >= 1;

  function cancelHold() {
    pointerId = null;
    th.cancel();
    hud.foul(false);
  }

  // --- the coin and the lever (the classic's arcade.js, fed the classic's own px through duoart.js's map) ---
  const ctl = duoControls(geo);
  const rackAt = duoRack(geo);
  const arcade = createArcade({
    geo: ctl.arcadeGeo,
    on: (type, data) => {
      if (type === 'coin') table.coin();
      else if (type === 'rack') table.rack(data.n);
      else if (type === 'coinPick') sfx.coinPick();
      else if (type === 'ratchet') sfx.ratchet(data && data.step);
      else if (type === 'leverBack') sfx.leverBack();
    },
  });
  let arcadeId = null;
  const plane = { x: 0, y: 0, z: 0, ok: false };
  /** A finger's place on the rails' top, in the classic's px (the arcade's frame), into `pic`. False off the machine. */
  function toArcade(e) {
    toPicture(e, pic);
    unprojectToPlane(drawn, pic.x, pic.y, geo.rails.top, plane);
    if (!plane.ok) return false;
    pic.x = ctl.ax(plane.x);
    pic.y = ctl.ay(plane.y);
    return true;
  }
  const canPrepHere = () => table.canPrep() && !blockedNow && !overShown && !table.spinning && !disposed;

  const onDown = (e) => {
    e.preventDefault();
    if (pointerId != null || arcadeId != null) return;
    if (canPrepHere()) {
      if (toArcade(e) && arcade.down(pic.x, pic.y, e.timeStamp)) {
        arcadeId = e.pointerId;
        try {
          glCanvas.setPointerCapture(e.pointerId);
        } catch {
          /* synthetic */
        }
      }
      return;
    }
    if (!canPick()) return;
    toPicture(e, pic);
    if (!th.down(pic.x, pic.y, e.timeStamp)) return;
    pointerId = e.pointerId;
    try {
      glCanvas.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic */
    }
  };
  const onMove = (e) => {
    if (e.pointerId === arcadeId) {
      e.preventDefault();
      if (toArcade(e)) arcade.move(pic.x, pic.y, e.timeStamp);
      return;
    }
    if (e.pointerId !== pointerId) return;
    e.preventDefault();
    const co = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
    const list = co && co.length ? co : [e];
    for (const c of list) {
      toPicture(c, pic);
      th.move(pic.x, pic.y, c.timeStamp || e.timeStamp);
    }
  };
  const onUp = (e) => {
    if (e.pointerId === arcadeId) {
      e.preventDefault();
      arcadeId = null;
      if (toArcade(e)) arcade.move(pic.x, pic.y, e.timeStamp);
      arcade.up(e.timeStamp);
      return;
    }
    if (e.pointerId !== pointerId) return;
    e.preventDefault();
    pointerId = null;
    toPicture(e, pic);
    const launch = th.up(pic.x, pic.y, e.timeStamp);
    hud.foul(false);
    try {
      glCanvas.releasePointerCapture(e.pointerId);
    } catch {
      /* released */
    }
    if (launch) {
      if (!table.roll(launch)) say('Roll it again.');
      return;
    }
    const why = th.reason;
    if (why === 'foul') {
      sfx.knock(0.4);
      say('Foul. Let go before the line.', true);
    } else if (why === 'direction') say('Roll it up the lane.');
    else if (why === 'slow') say('Flick it up the lane.');
  };
  const onCancel = (e) => {
    if (e.pointerId === arcadeId) {
      arcadeId = null;
      arcade.cancel();
      return;
    }
    if (e.pointerId !== pointerId) return;
    cancelHold();
  };
  glCanvas.addEventListener('pointerdown', onDown);
  glCanvas.addEventListener('pointermove', onMove);
  glCanvas.addEventListener('pointerup', onUp);
  glCanvas.addEventListener('pointercancel', onCancel);
  glCanvas.addEventListener('lostpointercapture', onCancel);
  const noMenu = (e) => e.preventDefault();
  glCanvas.addEventListener('contextmenu', noMenu);

  // --- drawing -------------------------------------------------------------------------------------
  const handQ = [0.13, 0.52, -0.2, 0.82]; // the ball in the hand's turn: it rolls as it moves
  const sceneBalls = [];
  const ball3 = [{ p: [0, 0, 0], q: [0, 0, 0, 1], wood: 0 }, { p: [0, 0, 0], q: [0, 0, 0, 1], wood: 0 }];
  // the balls in the chute: each its own turn, rolled as it comes down
  const rackBalls = [];
  for (let k = 0; k < 9; k++) {
    const a = 0.7 * k + 0.3;
    rackBalls.push({ p: [0, 0, 0], q: [Math.sin(a) * 0.5, Math.cos(a * 1.7) * 0.5, 0.3, 0.6], q0: [0, 0, 0, 1], wood: 0 });
    normQ(rackBalls[k].q);
    for (let i = 0; i < 4; i++) rackBalls[k].q0[i] = rackBalls[k].q[i];
  }
  const props = { knob: [0, 0, 0], dime: [0, 0, 0] };
  const sceneProps = { knob: props.knob, dime: null };
  const scene = { balls: sceneBalls, waiting: 0, rack: rackBalls, rackN: 0, props: sceneProps, score: 0, ballsLeft: 9, time: 0, front: 0, locked: false, dispK: 0.55, btnGlow: 0.3 };
  let load = null; // the lever's balls coming down: { t0, from, n, plan } (games/alley/load.js)
  let loadFrom = 0;
  let shift = null; // the chute's balls stepping down one place after one went to the hand: { t0 }
  let chuteWas = 0;
  let rackedSeen = 0; // the balls let down that the picture has shown coming
  const lastHand = [NaN, NaN];
  let liveN = -1; // the table's number of the ball in play
  let liveBall = 0; // and which of the run's nine it is (Cosmic: the moon, or the sun)
  const SHIFT_MS = 220;

  function startLoad(n) {
    const now = frameNow || performance.now();
    const from = Math.min(rackedSeen, n);
    loadFrom = from;
    if (n <= from) return;
    load = { t0: now, from, n, plan: loadPlan(n - from) };
  }

  /** Turn `q` as a ball of radius r rolled by (dx, dy) on the flat: about the axis z x d, by |d| / r. */
  function rollQ(q, dx, dy) {
    const d = Math.hypot(dx, dy);
    if (!(d > 1e-7)) return;
    const a = d / r / 2;
    const sn = Math.sin(a) / d;
    const ax = -dy * sn, ay = dx * sn, aw = Math.cos(a);
    const x = q[0], y = q[1], z = q[2], w = q[3];
    q[0] = aw * x + ax * w + ay * z;
    q[1] = aw * y + ay * w - ax * z;
    q[2] = aw * z + ax * y - ay * x;
    q[3] = aw * w - ax * x - ay * y;
    normQ(q);
  }

  /** The chute: how many balls lie in it, where, each turned by how far it has rolled. */
  function buildRack(now, handBall) {
    const g = match.game;
    const racked = Math.min(match.prep.racked, g.balls);
    const n = Math.max(0, Math.min(9, racked - g.played - (handBall ? 1 : 0)));
    if (n < chuteWas && !load && !reducedMotion) shift = { t0: now };
    chuteWas = n;
    if (load && now - load.t0 >= load.plan.total) load = null;
    if (shift && now - shift.t0 >= SHIFT_MS) shift = null;
    const sl = rackAt.slots;
    const run = rackAt.top[1] - sl[0][1];
    let m = 0;
    for (let k = 0; k < n; k++) {
      const b = rackBalls[m];
      const home = sl[k];
      let y = home[1];
      const idx = k + g.played + (handBall ? 1 : 0); // the ball's place in the run
      if (load && !reducedMotion && idx >= load.from && idx < load.n) {
        const dt = now - load.t0 - load.plan.arrive[idx - load.from];
        if (dt < 0) {
          y = home[1] + (-dt / load.plan.roll) * run;
          if (y > rackAt.top[1]) continue; // not in sight yet
        } else if (dt < 90) y -= 0.14 * r * Math.sin((dt / 90) * Math.PI);
      } else if (shift && k + 1 < sl.length) {
        const e = ease(Math.min(1, (now - shift.t0) / SHIFT_MS));
        y = home[1] + (1 - e) * (sl[k + 1][1] - home[1]);
      }
      b.p[0] = home[0];
      b.p[1] = y;
      b.p[2] = home[2];
      // a ball's turn is its home turn, rolled by how far it is from home
      for (let i = 0; i < 4; i++) b.q[i] = b.q0[i];
      rollQ(b.q, 0, y - home[1]);
      b.wood = idx % 9;
      m++;
    }
    scene.rackN = m;
    rackedSeen = racked;
  }

  function normQ(q) {
    const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    for (let i = 0; i < 4; i++) q[i] /= l;
  }

  /** The lever's knob and the dime, where the arcade has them. */
  function buildProps() {
    const lev = arcade.lever;
    props.knob[0] = ctl.lever.x;
    // the knob stands above the rail: set back by its height so it is drawn where the classic draws it
    props.knob[1] = ctl.lever.y0 + lev * (ctl.lever.y1 - ctl.lever.y0) - KNOB_BACK * ctl.lever.r;
    props.knob[2] = geo.rails.top;
    const c = arcade.coin;
    if (c && c.drop < 1) {
      props.dime[0] = ctl.xm(c.x);
      props.dime[1] = ctl.ym(c.y);
      props.dime[2] = geo.rails.top + 0.0012 - c.drop * 0.03;
      sceneProps.dime = props.dime;
    } else sceneProps.dime = null;
  }

  // the line of help: the coin, the lever, then the first roll (the classic's words)
  let helpKey = '';
  const HELP = {
    coin: 'Drop the dime in the slot.',
    lever: 'Pull the lever. Nine balls come down.',
    tie: 'A tie. One ball each.',
    roll: 'Your nine balls. Touch the lane and flick.',
  };
  function updateHelp() {
    let k = '';
    if (!overShown && !table.calibOn) {
      if (table.canPrep()) k = match.prep.coin ? 'lever' : 'coin';
      else if (table.canRoll() && match.game.played === 0 && match.stage === 'tie') k = 'tie';
      else if (table.canRoll() && match.game.played === 0 && handShown && !th.holding) k = 'roll';
    }
    if (k === helpKey) return;
    helpKey = k;
    setHint(k ? HELP[k] : '', k === 'roll' ? 6400 : 0); // the classic keeps the first roll's line up for 2 x 3.2 s
  }
  let overSince = 0;
  let rollLevel = 0;
  let rollFar = 0; // 0 where the ball is let go (the foul line) to 1 at the ramp's foot

  function buildScene(now) {
    sceneBalls.length = 0;
    let k = 0;
    const bp = table.ballPose();
    const out = !!(bp && bp.live) || !!table.track || table.driving;
    if (bp && bp.live) {
      const b = ball3[k++];
      b.p[0] = bp.p[0];
      b.p[1] = bp.p[1];
      b.p[2] = bp.p[2];
      for (let i = 0; i < 4; i++) b.q[i] = bp.q[i];
      if (bp.n !== liveN) {
        liveN = bp.n;
        liveBall = Math.min(8, match.game.dropped); // as many have dropped before it (the guest hears of a roll late)
      }
      // a ball that came back is rolled again under a new number: in Cosmic it stays the moon it was
      b.wood = look ? liveBall : (bp.n - 1 + 9) % 9;
      sceneBalls.push(b);
    }
    if (ballWas && !out) handAnim = reducedMotion ? 1 : 0;
    ballWas = out;
    const g = match.game;
    // from the moment the sun is next until it has dropped, the numbers are what they pay it
    scene.sunHand = match.ready && g.played >= g.balls - 1 && pocketValue(1, g.dropped + 1, g.balls, look) > 1;
    const handWas = handShown;
    handShown = table.phase === 'roll' && !out && match.canRoll && match.stage !== 'over' && !table.waiting;
    // the lever's first ball reaches the stop before one comes out to the hand
    if (handShown && load && !reducedMotion && now - load.t0 < load.plan.arrive[0] + 120) handShown = false;
    if (handShown && !handWas && !out) handAnim = reducedMotion ? 1 : 0;
    if (handShown) {
      const b = ball3[Math.min(k, ball3.length - 1)];
      if (th.held) {
        b.p[0] = th.held[0];
        b.p[1] = th.held[1];
        b.p[2] = th.held[2];
      } else if (handAnim < 1) {
        // out of the chute and across to the hand, rolling
        const e = ease(handAnim);
        const rk = rackAt.slots[0];
        b.p[0] = rk[0] + (geo.hand[0] - rk[0]) * e;
        b.p[1] = rk[1] + (geo.hand[1] - rk[1]) * e;
        b.p[2] = rk[2] + (geo.hand[2] - rk[2]) * e + 0.06 * Math.sin(Math.PI * e);
      } else {
        b.p[0] = geo.hand[0];
        b.p[1] = geo.hand[1];
        b.p[2] = geo.hand[2];
      }
      // the ball turns as it goes: under the finger, or on its way from the chute
      if (lastHand[0] === lastHand[0]) rollQ(handQ, b.p[0] - lastHand[0], b.p[1] - lastHand[1]);
      lastHand[0] = b.p[0];
      lastHand[1] = b.p[1];
      for (let i = 0; i < 4; i++) b.q[i] = handQ[i];
      b.wood = g.played % 9;
      sceneBalls.push(b);
    } else lastHand[0] = NaN;
    scene.waiting = 0;
    buildRack(now, handShown);
    buildProps();
    scene.score = shownScore;
    scene.ballsLeft = g.played; // the classic glass's window is BALLS PLAYED
    scene.time = now / 1000;
    scene.front = frontUp ? 1 : 0;
    scene.locked = locked && overShown;
    scene.dispK = overShown ? 2.4 : 0.55;
    scene.btnGlow = (overShown ? 1.1 : 0.25) + (pressWhich === 'play' ? press * 1.5 : 0);
    return scene;
  }

  function updateBoard() {
    if (overShown) return;
    const g = match.game;
    const side = table.facing === me; // this iPad has the lane half
    const ballText = match.stage === 'over' ? '-' : String(Math.min(g.balls, g.played + (match.canRoll ? 1 : 0)));
    const key = [look, side, viewW, viewH, viewKind, match.scores[0], match.scores[1], match.turn, match.stage, ballText].join('|');
    if (key === boardKey) return;
    boardKey = key;
    cells.you.value.textContent = String(match.scores[me]);
    cells.them.value.textContent = String(match.scores[1 - me]);
    cells.ball.value.textContent = ballText;
    board.style.display = 'flex';
    board.style.bottom = '';
    // the view button: on the lane's iPad in the top left corner (the classic's lever plate is at the bottom left, the
    // menu at the top right); on the board's iPad in the corner that is the far top left of the picture, clear of the
    // readout and of every ring's number
    hud.placeView(side ? { left: 8, top: 8 } : { right: 8, bottom: 10 });
    if (side) {
      // the lane's iPad: printed on the left rail between the NINE BALLS plate and the coin plate, as the classic's
      const p = toScreen(-(geo.rails.innerX + geo.rails.outerX) / 2, ctl.ym(READOUT_ROW), geo.rails.top, tmpA);
      board.style.left = `${Math.round(p.x)}px`;
      board.style.top = `${Math.round(p.y)}px`;
      board.style.transform = 'translate(-50%, 0)';
      board.style.background = 'none';
      board.style.border = '0';
      board.style.padding = '0';
      board.style.color = look ? '#40ecff' : '#2a1c0c';
      for (const key in cells) cells[key].label.style.color = look ? '#ff9ee6' : '#4a3518';
    } else {
      // the board's iPad: in a corner by the board's near edge
      board.style.left = '8px';
      board.style.top = '8px';
      board.style.transform = '';
      board.style.background = look ? 'rgba(7,5,26,0.8)' : 'var(--slate,#1b1712)';
      board.style.border = look ? '1px solid rgba(64,236,255,0.6)' : '1px solid var(--brass-dark,#7a5f2c)';
      board.style.padding = '6px 10px';
      board.style.color = look ? '#eafaff' : 'var(--chalk,#f4efe6)';
      for (const key in cells) cells[key].label.style.color = look ? '#ff9ee6' : 'var(--dim,#bba98a)';
    }
  }

  function updateCamera(dt) {
    if (blend) {
      blend.t += dt / VIEW_BLEND_S;
      if (blend.t >= 1) {
        blend = null;
        copyDuo(bases[viewKind], baseNow);
      } else blendDuo(baseFrom, bases[viewKind], ease(blend.t), baseNow);
    }
    const beta = table.angle + (authority ? 0 : Math.PI);
    if (frontUp && frontAt) {
      copyCamera(frontAt, drawn);
    } else deviceCamera(baseNow, world, viewW, viewH, beta, drawn);
  }

  /** A camera's numbers copied into `out` (its arrays stay its own). */
  function copyCamera(a, out) {
    out.kind = a.kind;
    out.W = a.W;
    out.L = a.L;
    out.F = a.F;
    out.cx = a.cx;
    out.cy = a.cy;
    out.ex = a.ex;
    out.ey = a.ey;
    out.ez = a.ez;
    out.pitch = a.pitch;
    out.tall = a.tall;
    out.rig = a.rig;
    for (let i = 0; i < 3; i++) {
      out.f[i] = a.f[i];
      out.u[i] = a.u[i];
      out.r[i] = a.r[i];
    }
    return out;
  }

  let frameNow = 0;
  let lastTick = performance.now();

  let paused = false; // dev only: the table's clock stands still (the picture still draws), and moves by `stepPaused`
  let pausedAt = 0;
  function advance(dt, now) {
    if (paused) {
      table.tick(pausedAt);
      return;
    }
    table.tick(now);
    if (handAnim < 1) handAnim = Math.min(1, handAnim + dt / HAND_S);
    // the hood counts the run's score up ten at a time
    const g = match.game;
    if (shownScore > g.score) shownScore = g.score;
    if (shownScore < g.score) {
      countAcc += dt;
      while (countAcc >= COUNT_STEP_S && shownScore < g.score) {
        countAcc -= COUNT_STEP_S;
        shownScore = Math.min(g.score, shownScore + 10);
        sfx.tick();
      }
    }
    const bp = table.ballPose();
    rollLevel = bp && bp.live && bp.st === 'lane' && here(bp.p, 0) ? Math.min(1, Math.hypot(bp.v[0], bp.v[1]) / 4.5) : 0;
    rollFar = bp ? (bp.p[1] - geo.foulY) / (geo.lane.y1 - geo.foulY) : 0;
  }

  function foulLine() {
    const a = toScreen(-geo.lane.halfW, geo.foulY, 0, { x: 0, y: 0, d: 0 });
    const b = toScreen(geo.lane.halfW, geo.foulY, 0, { x: 0, y: 0, d: 0 });
    hud.foul(true, a.x, a.y, b.x, b.y);
  }

  const play = {
    mode,
    get sim() {
      return table.sim;
    },
    get table() {
      return table;
    },
    get match() {
      return match;
    },
    get rules() {
      return streaks[me];
    },
    get lane() {
      return null;
    },
    get cam() {
      return drawn;
    },
    get world() {
      return world;
    },
    /** The whole picture's camera for the view in use (the table facing the host). */
    get baseCam() {
      return bases[viewKind];
    },
    geo,
    view,
    hud,
    lights,
    sfx,
    throw: th,
    result,
    canvasGL: glCanvas,
    /** The 3D machine's two-iPad runner (the shell's `cfg.style`). */
    style: 1,
    get stage() {
      if (overShown) return frontUp ? 'result' : 'over';
      if (table.driving) return 'rolling';
      return handShown ? 'ready' : 'waiting';
    },
    get overShown() {
      return overShown;
    },
    get handReady() {
      return handShown;
    },
    get canPick() {
      return canPick();
    },
    get viewKind() {
      return table.view;
    },
    get game() {
      const g = match.game;
      return { score: g.score, left: g.left, run: streaks[match.turn].run, over: g.over, played: g.played };
    },
    get tuning() {
      return saved;
    },
    tuningMeta: TUNING_META,
    get calibOn() {
      return table.calibOn;
    },
    get lastTick() {
      return lastTick;
    },

    /** The scenes (CONTRACT-scenes section 9): one for both iPads. */
    looks: LOOKS,
    lookLabel: 'Scene',
    get look() {
      return look;
    },
    /** Another scene, at any time. The host changes both iPads; a guest asks the host. Returns its name, '' for no such scene. */
    setLook(i) {
      if (disposed || !LOOKS[i]) return '';
      const v = cleanLook(i);
      if (v === table.look && v !== look) showLook(v); // it had not loaded: try again
      else table.setLook(v);
      return LOOKS[v];
    },

    frame(now, blocked) {
      if (disposed) return;
      lastTick = now;
      if (!!blocked !== blockedNow) {
        blockedNow = !!blocked;
        if (blockedNow) cancelHold();
      }
      const dt = frameNow ? Math.min(MAX_FRAME_S, Math.max(0, (now - frameNow) / 1000)) : 0;
      frameNow = now;
      if (blockedNow) {
        sfx.rolling(0);
      } else {
        advance(dt, now);
        if (!paused) lights.step(dt);
        if (press > 0) press = Math.max(0, press - dt / 0.26);
        sfx.rolling(rollLevel, rollFar);
        updateCamera(dt);
        if (overShown && frontUp) placeFront();
      }
      if (th.holding && th.overLine) {
        if (!overSince) overSince = now;
        if (now - overSince > 180) foulLine();
      } else {
        overSince = 0;
        hud.foul(false);
      }
      arcade.sync({ active: canPrepHere(), coin: match.prep.coin, racked: match.prep.racked, balls: match.game.balls });
      arcade.tick(now);
      updateHelp();
      const sc = buildScene(now);
      updateBoard();
      view.draw(drawn, sc);
    },

    /** Keeps the table going (the roller's ball, the host's turn, the messages) while the tab is hidden. */
    backgroundTick(now) {
      if (disposed) return;
      sfx.rolling(0);
      frameNow = now;
      lastTick = now;
      if (!paused) table.tick(now);
      else table.tick(pausedAt);
    },

    resize(w, h, ratio, cfg) {
      viewW = w;
      viewH = h;
      pixelRatio = ratio;
      cancelHold();
      layoutCameras();
      // the world is the host's screen: when it changes (or the gap), the host says so to both
      if (authority && cfg && (cfg.W !== table.cfg.W || cfg.H !== table.cfg.H || cfg.G !== table.cfg.G)) table.requestCfg(cfg);
      if (overShown && frontUp) {
        soloW = soloWorld(viewH, viewW);
        frontAt = frontPose(soloW, geo);
        placeFront();
      }
    },

    restart() {
      table.again();
    },
    setTuning() {},
    resetTuning() {},
    /** Host: a new world (this screen's size or the gap changed). */
    requestCfg(cfg) {
      table.requestCfg(cfg || { W: viewW, H: viewH, G: table.cfg.G });
    },
    setCalib(on) {
      table.setCalib(on);
      target.style.display = table.calibOn ? 'block' : 'none';
    },
    prime() {},

    get underWay() {
      return !overShown && (match.game.played > 0 || match.stage !== 'main' || match.scores[0] + match.scores[1] > 0 || table.driving);
    },

    onMessage(msg) {
      if (!disposed) table.onMessage(msg);
    },
    onPeer(ev) {
      if (!disposed) table.onPeer(ev);
    },
    sync() {
      table.sync();
    },
    resync() {
      table.resync();
    },
    applyState(msg) {
      table.applyState(msg);
    },
    /** The shell's `cfg` message (the guest's first, and every change): the picture is refitted. */
    applyCfg(msg) {
      table.onMessage(msg);
    },
    cfgMessage() {
      return { t: 'cfg', game: 'alley', style: 1, W: table.cfg.W, H: table.cfg.H, G: table.cfg.G, view: table.view, look: table.look };
    },

    /** Dev and tests: freeze the table (the picture still draws and the camera still follows the table's angle). */
    pause(on) {
      if (on && !paused) pausedAt = table.lastTick;
      paused = !!on;
    },
    /** Dev and tests: move the paused table's clock on by `ms` and run it. */
    stepPaused(ms) {
      if (!paused) return;
      pausedAt += ms;
      table.tick(pausedAt);
    },
    get paused() {
      return paused;
    },

    clearBest() {},
    get best() {
      return 0;
    },

    cycleView,
    setViewKind: (v) => table.setView(v),
    toScreen: (x, y, z) => toScreen(x, y, z),
    /** For tests: roll a ball without a finger. */
    testRoll({ speed = 3.3, aimDeg = 0, spin = 0, x = 0, y = 0.45 } = {}) {
      // the coin and the lever first, if the run has not had them
      if (table.canPrep()) {
        table.coin();
        table.rack(match.game.balls);
      }
      const a = (aimDeg * Math.PI) / 180;
      return table.roll({ pos: [x, y, r], vel: [Math.sin(a) * speed, Math.cos(a) * speed, 0], spin: [0, 0, spin] });
    },
    get hotCalled() {
      return hotCalled;
    },
    streaks,
    arcade,
    controls: ctl,
    rackAt,
    /** For tests and the dev page: a machine point on the rails' top as this screen's CSS px. */
    railScreen: (x, y) => toScreen(x, y, geo.rails.top, { x: 0, y: 0, d: 0 }),
    handScreen: () => toScreen(geo.hand[0], geo.hand[1], geo.hand[2], { x: 0, y: 0, d: 0 }),
    get comfy() {
      return th.comfy;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      clearLater();
      clearTimeout(hintTimer);
      cancelHold();
      glCanvas.removeEventListener('pointerdown', onDown);
      glCanvas.removeEventListener('pointermove', onMove);
      glCanvas.removeEventListener('pointerup', onUp);
      glCanvas.removeEventListener('pointercancel', onCancel);
      glCanvas.removeEventListener('lostpointercapture', onCancel);
      glCanvas.removeEventListener('contextmenu', noMenu);
      if (offLock) offLock();
      sfx.rolling(0);
      sfx.quiet();
      if (strip) strip.dispose();
      result.dispose();
      hud.dispose();
      board.remove();
      hint.remove();
      target.remove();
      dip.remove();
      view.dispose();
      try {
        const gl = glCanvas.getContext('webgl2');
        const lose = gl && gl.getExtension('WEBGL_lose_context');
        if (lose) lose.loseContext();
      } catch {
        /* already gone */
      }
      glCanvas.width = 1;
      glCanvas.height = 1;
      glCanvas.remove();
    },
  };

  refit();
  ready = true;
  hud.setBalls(match.game.left);
  return play;
}
