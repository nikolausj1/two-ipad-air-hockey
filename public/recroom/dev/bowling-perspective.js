// Dev page: perspective mockups for the bowling far screen (the second iPad).
// The near screen stays the flat drawing; on the far screen the lane recedes toward a vanishing point
// that starts at the seam. Four columns: Flat (today) and three concepts, all fed by the same sim.
// Options (URL): look=0|1|2, concept=all|flat|a|b|c, t=<ms> (freeze the demo there), shot=1 (no controls),
// w=<css px width of one screen>, play=0, pins=pitched|true|old (the pin renderer and its camera model),
// closeup=1 (a row of one pin in eight poses; rows=2 to wrap), bench=1 (pin drawing times in a corner),
// hero=<number> (pins drawn that much larger than true scale about their base, default 1.1; the ball is not),
// forcemoving=1 (draw every pin with the cheap moving drawing, to judge it).
import { bowlingGeometry, TUNING } from '../games/bowling/tuning.js';
import { createSim, PIN, BALL, DT, DROP_S } from '../games/bowling/sim.js';
import { createView } from '../games/bowling/view.js';
import { createScorer } from '../games/bowling/scorer.js';
import { LOOK } from '../games/bowling/theme.js';
import { createPin3d, pinView } from '../games/bowling/pin3d.js';

const $ = (id) => document.getElementById(id);
const qs = new URLSearchParams(location.search);
const CFG = { W: 820, H: 1180, G: 83 };
const GAP_BORDER = 3; // css px of each bezel
const QUAL = 2; // device pixels per css pixel: always 2, so a headless dpr 1 still shows the real thing
const BALL_COLOR = 1;
const NEAR_TILT = 0.55; // how high a ball is drawn off the ground on the near screen, as the game has it
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

// The three concepts are the lead's numbers: sB is the scale at the back row of pins, k0 how much the lane is
// stretched at the seam, scoreFrac the scoreboard's height over H (null: as the game has it, geo.maskY).
const CONCEPTS = [
  { key: 'flat', title: 'Flat (today)', what: 'Both iPads drawn straight down, as the game draws them now. The pins are the only thing with height.', persp: false },
  { key: 'a', title: 'A  Gentle taper', what: 'High camera. The lane narrows a little toward the pins, which stay near the top and nearly as big. The smallest step.', persp: true, sB: 0.8, k0: 1.25, scoreFrac: null },
  { key: 'b', title: 'B  Into the second iPad', what: 'Lower camera. The lane clearly dives into the second iPad; the pins sit well down the screen under a wall and a taller scoreboard.', persp: true, sB: 0.62, k0: 1.3, scoreFrac: 0.17 },
  { key: 'c', title: "C  Bowler's eye", what: 'Lowest camera, like standing at the foul line. Strong convergence, small pins, and the scoreboard is the show.', persp: true, sB: 0.46, k0: 1.35, scoreFrac: 0.26 },
];

const state = {
  look: clamp(Number(qs.get('look') || 0) | 0, 0, 2),
  concept: ['all', 'flat', 'a', 'b', 'c'].includes(qs.get('concept')) ? qs.get('concept') : 'all',
  frozenAt: qs.has('t') ? Number(qs.get('t')) : null,
  play: !qs.has('t') && qs.get('play') !== '0',
  w: Number(qs.get('w') || 0),
  pins: ['pitched', 'true', 'old'].includes(qs.get('pins')) ? qs.get('pins') : 'pitched',
  closeup: qs.get('closeup') === '1',
  rows: qs.get('rows') === '2' ? 2 : 1,
  bench: qs.get('bench') === '1',
  hero: qs.has('hero') ? Number(qs.get('hero')) || 1 : 1.1,
  forceMoving: qs.get('forcemoving') === '1',
};
if (qs.get('shot') === '1') document.body.classList.add('shot');

// ------------------------------------------------------------------ the demo (the real sim, one shared clock)

const SIM_TUNING = { ...TUNING, deckDepth: 1 };
const VIEW_TUNING = { ...TUNING, deckDepth: 1, viewTilt: 0.55, perspTaper: 1, nearLean: 0 };
const WAIT_MS = 600;
const HOLD_MS = 1500;
// A shot found by sweeping the sim: a little right of centre, a touch of hook, into the pocket. Strike.
const SHOT = { dx: -30, dy: 20, v: 1700, spin: 0.2 };

function makeDemo() {
  const sim = createSim(CFG, SIM_TUNING);
  const geo = sim.geo;
  sim.rack();
  const D = { sim, geo, phase: 'wait', clock: 0, hold: 0, acc: 0, nowMs: 0 };
  const rel = { x: geo.cx + SHOT.dx, y: geo.foulY + SHOT.dy };
  D.rel = rel;
  /** Where the ball waits on the approach: still, then walks up to the release point. */
  D.waitPos = () => {
    const p = ease((D.clock - 300) / 300);
    return { x: lerp(geo.homeX, rel.x, p), y: lerp(geo.homeY, rel.y, p) };
  };
  function once() {
    D.nowMs += DT * 1000;
    if (D.phase === 'wait') {
      D.clock += DT * 1000;
      if (D.clock >= WAIT_MS) {
        sim.shoot({ x: rel.x, y: rel.y, vx: 0, vy: -SHOT.v, spin: SHOT.spin });
        D.phase = 'run';
      }
    } else if (D.phase === 'run') {
      sim.step();
      if (!sim.moving) {
        D.phase = 'hold';
        D.hold = 0;
      }
    } else {
      D.hold += DT * 1000;
      if (D.hold >= HOLD_MS) {
        sim.rack();
        D.phase = 'wait';
        D.clock = 0;
      }
    }
  }
  /** Advance by real milliseconds, in the sim's fixed steps. */
  D.advance = (ms) => {
    D.acc += ms;
    const step = DT * 1000;
    while (D.acc >= step) {
      D.acc -= step;
      once();
    }
  };
  return D;
}

// ------------------------------------------------------------------ the scorer model: a plausible mid-game

const sheet = (marks) => marks.map((m, i) => ({ marks: m, cum: i < 4 ? [9, 28, 37, 56][i] : null }));
function scorerModel(look, now) {
  return {
    look, nowMs: now, frames: 10, players: 2,
    sheets: [sheet([['X'], ['7', '/'], ['9', '-'], ['X'], ['3'], [], [], [], [], []]), sheet([['8', '/'], ['X'], ['-', '5'], ['4', '/'], [], [], [], [], [], []])],
    names: ['You', 'Pat'], scores: [56, 48], turn: 0, frame: 5, ball: 1, call: null,
  };
}

// ------------------------------------------------------------------ the projection

/**
 * Lane point to far-screen point. t = H - y is the distance beyond the seam. s(t) = 1 / (1 + t / D) is the
 * scale, Y(t) = Yh + (H - Yh) s(t) the row, X = cx + (x - cx) s the column. D comes from sB (the scale at
 * the back row of pins), and the horizon from k0 (how stretched the lane is right at the seam), so that
 * Y(0) = H and s(0) = 1: the lane meets the near screen exactly.
 */
function makeProj(geo, c) {
  const { H, cx } = geo;
  const tB = H - geo.backY;
  const D = (tB * c.sB) / (1 - c.sB);
  const Yh = H - c.k0 * D;
  const dH = H - Yh;
  const s = (t) => 1 / (1 + t / D);
  return {
    D, Yh, s, tB,
    Y: (t) => Yh + dH * s(t),
    /** the point for lane (x, y); below the seam the lane is flat, as on the near screen */
    at(x, y, out) {
      if (y >= H) {
        out.X = x; out.Y = y; out.s = 1; out.dk = 1; out.t = 0;
        return out;
      }
      const t = H - y;
      const sc = s(t);
      out.X = cx + (x - cx) * sc;
      out.Y = Yh + dH * sc;
      out.s = sc;
      out.dk = c.k0 * sc; // dY/dy over s: ground distance along the lane is foreshortened, heights are not
      out.t = t;
      return out;
    },
    /** distance beyond the seam for a screen row */
    tAtRow(Y) {
      const sc = (Y - Yh) / dH;
      return D * (1 / sc - 1);
    },
  };
}

// ------------------------------------------------------------------ canvas helpers

function mk(w, h) {
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(w));
  cv.height = Math.max(1, Math.round(h));
  return cv;
}
function rr(c, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}
function rngOf(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shadeHex(h, k) {
  const n = parseInt(h.slice(1), 16);
  const r = clamp(Math.round(((n >> 16) & 255) * k), 0, 255);
  const g = clamp(Math.round(((n >> 8) & 255) * k), 0, 255);
  const b = clamp(Math.round((n & 255) * k), 0, 255);
  return `rgb(${r},${g},${b})`;
}

// ------------------------------------------------------------------ the flat floor source

/**
 * The far screen drawn once with the game's own view: no pins, no ball. Then widened sideways: the wedges
 * left and right of the narrowed floor must show more of the hall, so the outer strips are mirrored out to
 * three screens wide. Rows above maskY (the scorer strip) are dropped.
 */
function buildFloorSource(geo, look) {
  const tuning = { ...VIEW_TUNING, look };
  const view = createView({ geo, tuning });
  const far = mk(geo.W * 2, geo.H * 2);
  const fc = far.getContext('2d');
  fc.setTransform(2, 0, 0, 2, 0, 0);
  view.draw(fc, emptyModel(look, 0));
  view.dispose();
  const rows = Math.round((geo.H - geo.maskY) * 2);
  const sy = Math.round(geo.maskY * 2);
  const W2 = geo.W * 2;
  const wide = mk(W2 * 3, rows);
  const wc = wide.getContext('2d');
  wc.imageSmoothingEnabled = true;
  wc.drawImage(far, 0, sy, W2, rows, W2, 0, W2, rows);
  // The hall: lanes in mirrored pairs. The game draws a capping 28 wide to our left and the ball return's track
  // cover (centred on ret.trackX) to our right, and what it shows beyond them is already the mirror image of our
  // own gutter. So the whole picture is symmetric about the capping's centre (xmL) and the cover's (xmR), and the
  // hall is that segment [xmL, xmR] repeated, every second copy flipped. Neighbouring lanes, with their own pits.
  const xmL = geo.gx0 - 14 * (geo.W / 820);
  const xmR = geo.ret.trackX;
  const Lp = xmR - xmL;
  for (let j = -3; j <= 4; j++) {
    const x0w = (xmL + j * Lp + geo.W) * 2; // destination in wide pixels (wide x = lane x + W)
    if (x0w > wide.width || x0w + Lp * 2 < 0) continue;
    wc.save();
    if (j % 2 !== 0) {
      wc.translate(x0w + Lp * 2, 0);
      wc.scale(-1, 1);
      wc.drawImage(far, xmL * 2, sy, Lp * 2 + 1, rows, 0, 0, Lp * 2 + 1, rows);
    } else wc.drawImage(far, xmL * 2, sy, Lp * 2 + 1, rows, x0w, 0, Lp * 2 + 1, rows);
    wc.restore();
  }
  return { cv: wide, maskY: geo.maskY, pitch: Lp };
}

function emptyModel(look, now) {
  return {
    nowMs: now, ball: null, ballColor: BALL_COLOR, hand: null, pins: [], cycle: null, ret: null,
    rack: { colors: [0, 1, 2, 3, 4, 5], away: BALL_COLOR, pick: BALL_COLOR }, canRoll: false, foulT: -1,
    scorer: null, call: null, callFlip: false,
  };
}

// ------------------------------------------------------------------ the far wall: masking units

/** Faint starburst, the atomic-age kind. */
function starburst(c, x, y, r, col, dot) {
  c.save();
  c.strokeStyle = col;
  c.fillStyle = col;
  c.lineWidth = Math.max(1, r * 0.09);
  c.lineCap = 'round';
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    const long = k % 2 === 0;
    const r0 = r * 0.18;
    const r1 = r * (long ? 1 : 0.62);
    c.beginPath();
    c.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0);
    c.lineTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1);
    c.stroke();
    c.beginPath();
    c.arc(x + Math.cos(a) * r1, y + Math.sin(a) * r1, r * (long ? 0.1 : 0.07), 0, Math.PI * 2);
    c.fill();
  }
  c.beginPath();
  c.arc(x, y, r * 0.15, 0, Math.PI * 2);
  c.fill();
  if (dot) {
    c.fillStyle = dot;
    c.beginPath();
    c.arc(x, y, r * 0.07, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

/** One masking unit in the look's style over x0..x1, y0..y1 (its dark pit opening is the bottom part). */
function drawUnit(c, look, x0, y0, x1, y1, seed) {
  const th = LOOK[look];
  const m = th.mask;
  const w = x1 - x0;
  const h = y1 - y0;
  const open = clamp(h * 0.3, 6, 90); // the pit opening under the panel
  const py1 = y1 - open;
  const pw = h * 0.5;
  const lw = Math.max(1, Math.min(w, h) * 0.018);
  c.save();
  if (look === 0) {
    // cream enamel, chrome edge, teal stripes, a few starbursts
    const gr = c.createLinearGradient(0, y0, 0, py1);
    gr.addColorStop(0, m.body);
    gr.addColorStop(1, shadeHex(m.body, 0.84));
    c.fillStyle = gr;
    rr(c, x0, y0, w, py1 - y0 + 2, Math.min(w, h) * 0.04);
    c.fill();
    const bh = (py1 - y0);
    c.fillStyle = m.accent;
    c.fillRect(x0, y0 + bh * 0.12, w, bh * 0.07);
    c.fillStyle = m.accentDark;
    c.fillRect(x0, y0 + bh * 0.2, w, bh * 0.015);
    c.fillStyle = m.accent;
    c.fillRect(x0, y0 + bh * 0.82, w, bh * 0.06);
    const sr = Math.min(w * 0.09, bh * 0.22);
    starburst(c, x0 + w * 0.2, y0 + bh * 0.5, sr * 0.9, m.accentDark, '#fff');
    starburst(c, x0 + w * 0.5, y0 + bh * 0.5, sr * 1.25, '#c8261f', '#fff');
    starburst(c, x0 + w * 0.8, y0 + bh * 0.5, sr * 0.9, m.accentDark, '#fff');
    c.strokeStyle = m.trim;
    c.lineWidth = lw * 2;
    rr(c, x0 + lw, y0 + lw, w - 2 * lw, py1 - y0 - lw, Math.min(w, h) * 0.04);
    c.stroke();
    c.strokeStyle = m.trimDark;
    c.lineWidth = lw * 0.6;
    rr(c, x0 + lw * 2.2, y0 + lw * 2.2, w - 4.4 * lw, py1 - y0 - 3 * lw, Math.min(w, h) * 0.03);
    c.stroke();
  } else if (look === 1) {
    // wood grain with orange and brown stripes
    const gr = c.createLinearGradient(0, y0, 0, py1);
    gr.addColorStop(0, shadeHex(m.body, 1.25));
    gr.addColorStop(1, shadeHex(m.body, 0.85));
    c.fillStyle = gr;
    rr(c, x0, y0, w, py1 - y0 + 2, Math.min(w, h) * 0.03);
    c.fill();
    c.save();
    rr(c, x0, y0, w, py1 - y0 + 2, Math.min(w, h) * 0.03);
    c.clip();
    const rnd = rngOf(seed * 77 + 5);
    const bh = py1 - y0;
    for (let i = 0; i < 70; i++) {
      const y = y0 + rnd() * bh;
      const len = w * (0.25 + rnd() * 0.7);
      const x = x0 + rnd() * (w - len * 0.4);
      c.strokeStyle = rnd() > 0.5 ? 'rgba(20,8,0,0.30)' : 'rgba(255,210,150,0.14)';
      c.lineWidth = Math.max(0.6, bh * 0.006 * (0.5 + rnd()));
      c.beginPath();
      c.moveTo(x, y);
      c.bezierCurveTo(x + len * 0.3, y + (rnd() - 0.5) * bh * 0.03, x + len * 0.6, y + (rnd() - 0.5) * bh * 0.03, x + len, y);
      c.stroke();
    }
    // stripes: orange, gold, brown
    const stripe = (fy, fh, col) => {
      c.fillStyle = col;
      c.fillRect(x0, y0 + bh * fy, w, bh * fh);
    };
    stripe(0.58, 0.1, m.trim);
    stripe(0.69, 0.07, m.accent);
    stripe(0.77, 0.12, m.trimDark);
    stripe(0.12, 0.05, m.trimDark);
    stripe(0.18, 0.05, m.trim);
    c.restore();
    c.strokeStyle = m.bezel;
    c.lineWidth = lw * 2.2;
    rr(c, x0 + lw, y0 + lw, w - 2 * lw, py1 - y0 - lw, Math.min(w, h) * 0.03);
    c.stroke();
  } else {
    // black light: near-black with neon outlines
    c.fillStyle = m.body;
    rr(c, x0, y0, w, py1 - y0 + 2, Math.min(w, h) * 0.03);
    c.fill();
    const bh = py1 - y0;
    const neon = (col, wd, inset, fy0, fy1) => {
      c.save();
      c.shadowColor = col;
      c.shadowBlur = Math.max(4, w * 0.04);
      c.strokeStyle = col;
      c.lineWidth = wd;
      rr(c, x0 + inset, y0 + bh * fy0 + inset, w - 2 * inset, bh * (fy1 - fy0) - 2 * inset, Math.min(w, h) * 0.03);
      c.stroke();
      c.restore();
    };
    neon('#ff3fd0', lw * 1.3, lw * 2.5, 0, 1);
    neon('#38f0ff', lw * 1.0, lw * 7, 0, 1);
    // a neon chevron pair and a ring in the middle
    c.save();
    c.shadowBlur = Math.max(4, w * 0.04);
    c.lineWidth = lw * 1.1;
    c.lineJoin = 'round';
    c.strokeStyle = c.shadowColor = '#a6ff3a';
    for (let i = 0; i < 3; i++) {
      const cy = y0 + bh * (0.3 + i * 0.14);
      c.beginPath();
      c.moveTo(x0 + w * 0.36, cy + bh * 0.05);
      c.lineTo(x0 + w * 0.5, cy - bh * 0.03);
      c.lineTo(x0 + w * 0.64, cy + bh * 0.05);
      c.stroke();
    }
    c.restore();
  }
  // the pit opening: a dark hole under the panel with a cushion lip at its foot
  const pit = th.pit;
  const gp = c.createLinearGradient(0, py1, 0, y1);
  gp.addColorStop(0, pit.deep);
  gp.addColorStop(0.7, pit.floor);
  gp.addColorStop(1, pit.cushion);
  c.fillStyle = gp;
  c.fillRect(x0 + w * 0.03, py1, w * 0.94, open);
  c.fillStyle = 'rgba(0,0,0,0.5)';
  c.fillRect(x0 + w * 0.03, py1, w * 0.94, Math.max(2, open * 0.18));
  void pw;
  c.restore();
}

// ------------------------------------------------------------------ one column

function pct(v) { return `${Math.round(v * 100)}%`; }

/**
 * @param {object} cc the concept
 * @param {object} S shared per look: { geo, look, demo, floorSrc, viewP }
 * @param {number} cssW css width of one screen
 */
function makeColumn(cc, S, cssW) {
  const { geo } = S;
  const W = geo.W;
  const H = geo.H;
  const G = geo.G;
  const look = S.look;
  const th = LOOK[look];
  const m = (cssW * QUAL) / W; // device px per world px
  const col = document.createElement('div');
  col.className = 'col';
  col.style.width = `${cssW + 2 * GAP_BORDER}px`;
  col.innerHTML = `<h2></h2><p class="what"></p>`;
  col.querySelector('h2').textContent = cc.title;
  col.querySelector('.what').textContent = cc.what;
  const pads = document.createElement('div');
  pads.className = 'pads';
  const mkPad = () => {
    const pad = document.createElement('div');
    pad.className = 'pad';
    const cv = mk(cssW * QUAL, (cssW * QUAL * H) / W);
    cv.style.width = `${cssW}px`;
    cv.style.height = `${(cssW * H) / W}px`;
    pad.appendChild(cv);
    return { pad, cv, ctx: cv.getContext('2d') };
  };
  const far = mkPad();
  const near = mkPad();
  const gap = document.createElement('div');
  gap.className = 'gap';
  gap.style.height = `${Math.max(2, (G * cssW) / W - 2 * GAP_BORDER)}px`;
  pads.append(far.pad, gap, near.pad);
  col.appendChild(pads);
  const nums = document.createElement('p');
  nums.className = 'nums';
  col.appendChild(nums);

  const sc = [geo.homeX]; // (keeps the linter quiet about unused geo fields)
  void sc;

  // ---------------- flat column: the game's own drawing
  if (!cc.persp) {
    const view = createView({ geo, tuning: { ...VIEW_TUNING, look } });
    const model = emptyModel(look, 0);
    model.scorer = scorerModel(look, 0);
    nums.textContent = 'lane at pins 100% of seam · pins 100% of today';
    const orient = { st: null };
    return {
      el: col,
      draw(D) {
        const sim = D.sim;
        model.nowMs = D.nowMs;
        model.scorer.nowMs = D.nowMs;
        model.pins = sim.pins;
        model.ball = sim.ball;
        model.rack.away = BALL_COLOR;
        for (const [pad, off] of [[far, 0], [near, H + G]]) {
          const c = pad.ctx;
          c.setTransform(1, 0, 0, 1, 0, 0);
          c.fillStyle = '#000';
          c.fillRect(0, 0, pad.cv.width, pad.cv.height);
          c.setTransform(m, 0, 0, m, 0, -off * m);
          view.draw(c, model);
          if (!sim.ball && D.phase === 'wait' && off > 0) drawWaitBall(c, view, D, orient);
        }
      },
      dispose() { view.dispose(); },
    };
  }

  // ---------------- perspective columns
  const P = makeProj(geo, cc);
  const scoreH = (cc.scoreFrac === null ? geo.maskY / H : cc.scoreFrac) * H;
  const sM = P.s(H - geo.maskY); // the scale at the far end of the pit, where the masking unit stands
  const yTop = P.Y(H - geo.maskY); // the floor's top edge
  const sHead = P.s(H - geo.headY);
  nums.innerHTML = `lane at pins <b>${pct(cc.sB)}</b> of seam · pins <b>${pct(sHead)}</b> (head) to <b>${pct(cc.sB)}</b> (back row) of today<br>back row <b>${pct(P.Y(P.tB) / H)}</b> down the far screen · scoreboard <b>${pct(scoreH / H)}</b> of H`;

  const staticCv = mk(W * m, H * m);
  const scorer = createScorer();
  const viewP = S.viewP;
  const pt = { X: 0, Y: 0, s: 1, dk: 1, t: 0 };
  const orient = { st: null };

  function bakeStatic() {
    const c = staticCv.getContext('2d');
    c.setTransform(m, 0, 0, m, 0, 0);
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    // the hall's far wall
    const wall = c.createLinearGradient(0, 0, 0, yTop);
    wall.addColorStop(0, shadeHex(th.mask.bezel, 0.8));
    wall.addColorStop(1, th.room.a);
    c.fillStyle = '#000';
    c.fillRect(0, 0, W, H);
    c.fillStyle = wall;
    c.fillRect(0, 0, W, yTop + 2);
    // masking units: this lane's, then its neighbours' to either side, dimmer
    const unitW = (geo.gx1 - geo.gx0) * sM;
    const pitch = S.floorSrc.pitch * sM; // the lanes' pitch, scaled to the far end of the pit
    const uy0 = scoreH + Math.min(8, (yTop - scoreH) * 0.1);
    const uy1 = yTop + 1;
    for (let i = -4; i <= 4; i++) {
      // our lane's unit is centred on the lane; the pairs mirror about xmL and xmR, so the neighbours sit at +-pitch
      const cx = geo.cx + i * pitch;
      if (cx + unitW / 2 < 0 || cx - unitW / 2 > W) continue;
      drawUnit(c, look, cx - unitW / 2, uy0, cx + unitW / 2, uy1, i + 9);
      if (i !== 0) {
        c.fillStyle = `rgba(0,0,0,${Math.min(0.8, 0.38 + 0.12 * (Math.abs(i) - 1))})`;
        c.fillRect(cx - unitW / 2, uy0, unitW, uy1 - uy0);
      }
    }
    // the floor: every row of the flat source, taken at the row that now stands there, scaled about cx
    c.setTransform(1, 0, 0, 1, 0, 0);
    const src = S.floorSrc.cv;
    const cw = staticCv.width;
    const ch = staticCv.height;
    const rowTop = Math.max(0, Math.floor(yTop * m));
    for (let r = rowTop; r < ch; r++) {
      const Ya = (r) / m;
      const Yb = (r + 1) / m;
      const ta = Math.max(0, P.tAtRow(Math.max(Ya, P.Yh + 1e-6)));
      const tb = Math.max(0, P.tAtRow(Math.min(Yb, H)));
      const tm = (ta + tb) / 2;
      const s = P.s(tm);
      const ya = H - ta; // source rows, in lane y
      const yb = H - tb;
      const half = geo.cx / s; // source half-width that covers the whole screen width
      const sx = (geo.cx - half + W) * 2;
      const sw = 2 * half * 2;
      const sy = (ya - geo.maskY) * 2;
      const sh = Math.max(1, (yb - ya) * 2);
      if (sy + sh > src.height) continue;
      c.drawImage(src, clamp(sx, 0, src.width - 2), clamp(sy, 0, src.height - 1), Math.min(sw, src.width - sx), Math.min(sh, src.height - sy), 0, r, cw, 1);
    }
    c.setTransform(m, 0, 0, m, 0, 0);
    // a dark lip where the pit meets the unit, and the unit's shadow on the scoreboard's underside
    const lip = c.createLinearGradient(0, yTop - 6, 0, yTop + 14);
    lip.addColorStop(0, 'rgba(0,0,0,0.0)');
    lip.addColorStop(0.35, 'rgba(0,0,0,0.35)');
    lip.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = lip;
    c.fillRect(0, yTop - 6, W, 20);
    // the floor dims toward the back: the farther, the darker
    const dark = c.createLinearGradient(0, yTop, 0, H);
    dark.addColorStop(0, th.dark ? 'rgba(0,0,10,0.28)' : 'rgba(10,4,0,0.30)');
    dark.addColorStop(0.55, 'rgba(0,0,0,0)');
    c.fillStyle = dark;
    c.fillRect(0, yTop, W, H - yTop);
    // under the scoreboard
    const under = c.createLinearGradient(0, scoreH, 0, scoreH + 14);
    under.addColorStop(0, 'rgba(0,0,0,0.55)');
    under.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = under;
    c.fillRect(0, scoreH, W, 14);
  }
  bakeStatic();

  const items = [];
  const scoreModel = scorerModel(look, 0);

  function shadowPin(c, x, y, e) {
    // the game's: a streak toward the lower right and a dark contact at the base
    const sc = e.sc;
    const phs = geo.ph * sc;
    const sx = 0.34;
    const sy = 0.2;
    const hh = e.h;
    const tipX = x + e.lx * phs + hh * phs * sx;
    const tipY = y + e.dk * (e.ly * phs + hh * phs * sy);
    const fade = e.shadowA;
    for (let i = 1; i <= 6; i++) {
      const t = i / 6;
      const r = geo.pr * sc * lerp(0.95, 0.6, t);
      viewP.dev.shade(c, lerp(x, tipX, t), lerp(y, tipY, t), r * 1.1, r * 0.95 * e.dk, 0.15 * fade);
    }
    viewP.dev.shade(c, x, y + e.dk * 0.5, geo.pbr * 1.5 * sc, geo.pbr * 1.2 * sc * e.dk, 0.5 * fade);
  }

  function heightK(t) {
    return NEAR_TILT + (1 - NEAR_TILT) * clamp(t / (H * 0.45), 0, 1);
  }

  function drawFar(D) {
    const sim = D.sim;
    const c = far.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(staticCv, 0, 0);
    c.setTransform(m, 0, 0, m, 0, 0);
    viewP.dev.prepare(c);
    items.length = 0;
    // pins
    for (const p of sim.pins) {
      if (p.st === PIN.GONE) continue;
      const lx = p.lx;
      const ly = p.ly;
      const flat = p.st === PIN.DOWN || lx * lx + ly * ly > 0.7;
      let y = p.y;
      let kk = 1;
      let dim = 0;
      let alpha = 1;
      let shadowA = 1;
      if (p.off > 0) {
        const pr = clamp(p.off / DROP_S, 0, 1);
        kk = 1 - 0.4 * pr;
        dim = pr * 0.85;
        alpha = 1 - pr * pr;
        y -= pr * geo.pr * 0.8;
        shadowA = 0;
      }
      // in motion, as the sim itself judges rest: a pin that slides, swings or spins faster than its stop speed
      const thr = SIM_TUNING.stopSpeed * geo.s;
      const moving = p.off > 0 || p.vx * p.vx + p.vy * p.vy > thr * thr
        || (p.st === PIN.DOWN ? Math.abs(p.w) * geo.ph * 0.5 > thr : Math.hypot(p.lvx, p.lvy) * geo.ph > thr);
      // sorted by the lane y of the middle of the body, so a lying pin is ordered by where its body is
      items.push({ kind: 0, key: y + 0.45 * geo.ph * ly, p, lx, ly, y, kk, dim, alpha, shadowA, moving: moving || state.forceMoving });
    }
    const b = sim.ball;
    if (b) items.push({ kind: 1, key: b.st === BALL.PIT ? b.y - 30000 : b.y, b });
    items.sort((a, z) => a.key - z.key);
    let pinMs = 0;
    // shadows first
    for (const e of items) {
      if (e.kind === 0 && e.alpha > 0.05 && e.shadowA > 0) {
        P.at(e.p.x, e.y, pt);
        e.sc = pt.s * e.kk * state.hero;
        e.dk = pt.dk;
        e.h = Math.sqrt(Math.max(0, 1 - e.lx * e.lx - e.ly * e.ly));
        if (state.pins === 'old') shadowPin(c, pt.X, pt.Y, e);
        else {
          const v = pinView(state.pins, cc.k0, pt.s);
          const t0 = performance.now();
          S.pin3.shadow(c, pt.X, pt.Y, { ax: e.lx, ad: -e.ly, az: e.h }, e.sc, v.e, v.kz, e.shadowA, th.pin, e.moving);
          pinMs += performance.now() - t0;
        }
      } else if (e.kind === 1) {
        P.at(e.b.x, e.b.y, pt);
        const r = geo.r * pt.s;
        const a = e.b.st === BALL.GUTTER ? 0.8 : e.b.st === BALL.PIT ? (1 - clamp(e.b.t / DROP_S, 0, 1)) * 0.5 : 1;
        viewP.dev.shade(c, pt.X + r * 0.22, pt.Y + pt.dk * r * 0.1, r * 1.05, r * 0.92 * pt.dk, 0.5 * a);
        viewP.dev.shade(c, pt.X, pt.Y, r * 0.62, r * 0.5 * pt.dk, 0.55 * a);
      }
    }
    // bodies
    for (const e of items) {
      if (e.kind === 0) {
        if (e.alpha <= 0.01) continue;
        P.at(e.p.x, e.y, pt);
        const sc = pt.s * e.kk * state.hero;
        const h = Math.sqrt(Math.max(0, 1 - e.lx * e.lx - e.ly * e.ly));
        const phs = geo.ph * sc;
        if (state.pins === 'old') {
          const ax = e.lx * phs;
          const ay = e.ly * phs * pt.dk - h * phs;
          viewP.dev.drawPinAxis(c, pt.X, pt.Y, ax, ay, sc, e.dim, e.alpha);
        } else {
          const v = pinView(state.pins, cc.k0, pt.s);
          const t0 = performance.now();
          S.pin3.draw(c, pt.X, pt.Y, { ax: e.lx, ad: -e.ly, az: h }, sc, v.e, v.kz, th.pin, e.alpha, e.dim, e.moving);
          pinMs += performance.now() - t0;
        }
      } else {
        drawPerspBall(c, e.b, D);
      }
    }
    benchAdd(pinMs);
    // the scoreboard: the real scorer, overhead, full width, not warped
    scoreModel.nowMs = D.nowMs;
    scorer.draw(c, { x: 0, y: 0, w: W, h: scoreH }, scoreModel);
    c.strokeStyle = th.mask.bezel;
    c.lineWidth = 3;
    c.strokeRect(1.5, 1.5, W - 3, scoreH - 1.5);
  }

  function drawPerspBall(c, b, D) {
    if (!orient.st) orient.st = viewP.dev.newOrient(b.x, b.y);
    viewP.dev.rollOrient(orient.st, b.x, b.y, b.spin || 0);
    P.at(b.x, b.y, pt);
    const r = geo.r;
    const sc = pt.s;
    const ht = b.y >= H ? NEAR_TILT : heightK(pt.t);
    let cy = pt.Y - r * sc * ht;
    let k = sc;
    let dim = 0;
    let alpha = 1;
    if (b.st === BALL.GUTTER) {
      cy = pt.Y - r * sc * ht * 0.45;
      dim = 0.38;
      k *= 0.96;
    } else if (b.st === BALL.PIT) {
      const pr = clamp(b.t / DROP_S, 0, 1);
      cy = pt.Y - r * sc * ht * (0.5 - 0.4 * pr) + 0.35 * r * sc;
      k *= 0.86 - 0.3 * pr;
      dim = 0.5 + 0.45 * pr;
      alpha = 1 - pr * pr;
    }
    c.save();
    if (alpha < 1) c.globalAlpha = alpha;
    viewP.dev.drawBall(c, orient.st, BALL_COLOR, pt.X, cy, k);
    if (dim > 0.01) {
      c.globalAlpha = dim * alpha;
      c.fillStyle = '#05030a';
      c.beginPath();
      c.arc(pt.X, cy, r * k * 0.99, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
  }

  function drawNear(D) {
    const sim = D.sim;
    const c = near.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#000';
    c.fillRect(0, 0, near.cv.width, near.cv.height);
    c.setTransform(m, 0, 0, m, 0, -(H + G) * m);
    const model = S.nearModel;
    model.nowMs = D.nowMs;
    viewP.draw(c, model);
    const b = sim.ball;
    if (b) {
      if (b.y > H + G - 3 * geo.r) drawFlatBall(c, viewP, b, orient, BALL_COLOR);
    } else {
      orient.st = null;
      if (D.phase === 'wait') drawWaitBall(c, viewP, D, orient);
    }
  }

  return {
    el: col,
    draw(D) {
      drawFar(D);
      drawNear(D);
      if (!sim_is_ball(D)) orient.st = null;
    },
    dispose() { scorer.dispose(); },
  };
}

function sim_is_ball(D) { return !!D.sim.ball; }

/** The ball as the game draws it on the flat screens: centre r * 0.55 above its ground point, a soft shadow. */
function drawFlatBall(c, view, b, orient, ci) {
  const geo = S_GEO;
  const r = geo.r;
  if (!orient.st) orient.st = view.dev.newOrient(b.x, b.y);
  view.dev.rollOrient(orient.st, b.x, b.y, b.spin || 0);
  let cy = b.y - r * NEAR_TILT;
  let k = 1;
  let dim = 0;
  let alpha = 1;
  view.dev.shade(c, b.x + r * 0.22, b.y + r * 0.1, r * 1.05, r * 0.92, b.st === BALL.GUTTER ? 0.4 : 0.5);
  view.dev.shade(c, b.x, b.y, r * 0.62, r * 0.5, 0.55);
  if (b.st === BALL.GUTTER) {
    cy = b.y - r * NEAR_TILT * 0.45;
    dim = 0.38;
    k = 0.96;
  }
  c.save();
  view.dev.drawBall(c, orient.st, ci, b.x, cy, k);
  if (dim > 0.01) {
    c.globalAlpha = dim;
    c.fillStyle = '#05030a';
    c.beginPath();
    c.arc(b.x, cy, r * k * 0.99, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

/** The ball waiting on the approach, on the near screen. */
function drawWaitBall(c, view, D) {
  const geo = D.geo;
  const p = D.waitPos();
  const r = geo.r;
  view.dev.shade(c, p.x, p.y, r * 0.95, r * 0.8, 0.55);
  view.dev.drawRestBall(c, BALL_COLOR, 1, p.x, p.y - r * NEAR_TILT, 1);
}
let S_GEO = null;

// ------------------------------------------------------------------ bench

const benchState = { sum: 0, n: 0, last: 0, cols: 0 };
/** One column's pin drawing time this frame; the readout is the mean of a frame's columns, averaged over frames. */
function benchAdd(ms) {
  benchState.sum += ms;
  benchState.cols++;
}
function benchEndFrame() {
  if (!state.bench || !benchState.cols) return;
  benchState.n++;
  benchState.last = benchState.sum / benchState.cols;
  benchState.avg = (benchState.avg || benchState.last) * 0.9 + benchState.last * 0.1;
  benchState.sum = 0;
  benchState.cols = 0;
  benchShow();
}
const benchLines = {};
function benchShow() {
  let el = $('bench');
  if (!el) {
    el = document.createElement('pre');
    el.id = 'bench';
    el.style.cssText = 'position:fixed;right:6px;bottom:6px;margin:0;padding:6px 8px;background:rgba(0,0,0,.78);color:#9f9;font:12px/1.35 ui-monospace,monospace;z-index:9;pointer-events:none';
    document.body.appendChild(el);
  }
  const L = Object.entries(benchLines).map(([k, v]) => `${k}: ${v}`);
  L.unshift(`demo, pins per column per frame: ${(benchState.avg || 0).toFixed(2)} ms`);
  el.textContent = L.join('\n');
}

/** Synthetic: 10 standing pins, 10 tumbling pins with fresh poses every frame (cold), and the same poses repeated (warm). */
function runBench() {
  const geo = demo.geo;
  const look = state.look;
  const cv = mk(820 * 2, 1180 * 2);
  const c = cv.getContext('2d');
  c.setTransform(2, 0, 0, 2, 0, 0);
  c.imageSmoothingQuality = 'high';
  const pin = createPin3d({ ph: geo.ph, pr: geo.pr });
  const pal = LOOK[look].pin;
  const cc = CONCEPTS[2];
  const s = 0.7;
  const v = pinView(state.pins === 'true' ? 'true' : 'pitched', cc.k0, s);
  const rnd = rngOf(7);
  const spots = [];
  for (let i = 0; i < 10; i++) spots.push({ x: 200 + (i % 4) * 140, y: 500 + Math.floor(i / 4) * 120 });
  const rndAxis = () => {
    const th = rnd() * 1.55;
    const ph = rnd() * TAU;
    return { ax: Math.sin(th) * Math.cos(ph), ad: Math.sin(th) * Math.sin(ph), az: Math.cos(th) };
  };
  const run = (name, frames, axisFor, shadow, mov = false) => {
    const t0 = performance.now();
    for (let f = 0; f < frames; f++) {
      c.clearRect(0, 0, 820, 1180);
      for (let i = 0; i < 10; i++) {
        const a = axisFor(f, i);
        if (shadow) pin.shadow(c, spots[i].x, spots[i].y, a, s, v.e, v.kz, 1, pal, mov);
        pin.draw(c, spots[i].x, spots[i].y, a, s, v.e, v.kz, pal, 1, 0, mov);
      }
    }
    const ms = (performance.now() - t0) / frames;
    benchLines[name] = `${ms.toFixed(2)} ms per frame (10 pins, body${shadow ? '+shadow' : ''}${mov ? ', moving' : ''})`;
    return ms;
  };
  const stand = { ax: 0, ad: 0, az: 1 };
  run('warm-up', 3, () => stand, true);
  const r = {};
  r.standing = run('standing (cached)', 120, () => stand, true);
  const cold = [];
  for (let f = 0; f < 60; f++) for (let i = 0; i < 10; i++) cold[f * 10 + i] = rndAxis();
  r.coldFirst = run('tumbling, new poses (cold)', 60, (f, i) => cold[f * 10 + i], true, true);
  r.warm = run('tumbling, poses seen before (warm)', 60, (f, i) => cold[f * 10 + i], true, true);
  const c2 = [];
  for (let f = 0; f < 60; f++) for (let i = 0; i < 10; i++) c2[f * 10 + i] = rndAxis();
  r.cold = run('tumbling, new poses again (cold)', 60, (f, i) => c2[f * 10 + i], true, true);
  r.restColdFull = run('(reference) new poses at full quality, cached', 30, (f, i) => c2[f * 10 + i], true, false);
  r.restWarmFull = run('(reference) same poses again, cached', 30, (f, i) => c2[f * 10 + i], true, false);
  const c3 = [];
  for (let f = 0; f < 60; f++) for (let i = 0; i < 10; i++) c3[f * 10 + i] = rndAxis();
  r.bodyOnlyMoving = run('tumbling, body only (no shadow)', 60, (f, i) => c3[f * 10 + i], false, true);
  r.cache = `${pin.size} sprites, ${(pin.pixels / 1e6).toFixed(1)} Mpx, hits ${pin.stats.hits}, misses ${pin.stats.misses}`;
  benchLines.cache = r.cache;
  benchShow();
  window.persp.benchResult = r;
}

// ------------------------------------------------------------------ the close-up strip

const POSES = [
  { name: 'standing', a: [0, 0, 1] },
  { name: 'rocking 10 deg left', a: [-Math.sin(Math.PI / 18), 0, Math.cos(Math.PI / 18)] },
  { name: 'falling toward camera 45 deg', a: [0, -Math.SQRT1_2, Math.SQRT1_2] },
  { name: 'lying toward camera', a: [0, -1, 0] },
  { name: 'lying away', a: [0, 1, 0] },
  { name: 'lying sideways', a: [1, 0, 0] },
  { name: 'lying diagonal', a: [Math.SQRT1_2, Math.SQRT1_2, 0] },
  { name: 'lying diagonal, other way', a: [-Math.SQRT1_2, Math.SQRT1_2, 0] },
];

function buildCloseup() {
  const geo = demo.geo;
  const look = state.look;
  const th = LOOK[look];
  const key = state.concept === 'all' || state.concept === 'flat' ? 'b' : state.concept;
  const cc = CONCEPTS.find((x) => x.key === key);
  const P = makeProj(geo, cc);
  const s0 = P.s(geo.H - geo.headY);
  const scale = 3 * s0; // three times the pin's size at the head pin's row
  const cell = Math.ceil(geo.ph * scale * 1.18);
  const cellH = Math.ceil(geo.ph * scale * 1.12);
  const per = state.rows === 2 ? 4 : 8;
  const viewP = createView({ geo, tuning: { ...VIEW_TUNING, look } });
  const pin = shared.pin3;
  const host = $('cols');
  host.innerHTML = '';
  host.style.cssText = 'display:grid;gap:8px;padding:8px;justify-content:center;grid-template-columns:repeat(' + per + ',' + cell + 'px)';
  const v = state.pins === 'old' ? { e: cc.k0 * s0, kz: 1 } : pinView(state.pins, cc.k0, s0);
  const deck = th.deck;
  for (const pose of POSES) {
    const box = document.createElement('div');
    box.style.cssText = 'display:flex;flex-direction:column;color:#d9cfb6';
    const cv = mk(cell * QUAL, cellH * QUAL);
    cv.style.cssText = `width:${cell}px;height:${cellH}px;display:block;border-radius:10px`;
    const c = cv.getContext('2d');
    c.setTransform(QUAL, 0, 0, QUAL, 0, 0);
    c.imageSmoothingQuality = 'high';
    const g = c.createLinearGradient(0, 0, 0, cellH);
    g.addColorStop(0, deck.light);
    g.addColorStop(1, deck.base);
    c.fillStyle = g;
    c.fillRect(0, 0, cell, cellH);
    // the boards, running away from the camera
    c.strokeStyle = th.seam;
    c.lineWidth = 1;
    for (let x = cell * 0.08; x < cell; x += cell / 8) {
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x, cellH);
      c.stroke();
    }
    const [ax, ad, az] = pose.a;
    const L = geo.ph * scale;
    const hx = ax * L;
    const hy = -v.e * ad * L - v.kz * az * L;
    const bx = cell / 2 - hx / 2;
    const by = cellH * 0.5 - hy / 2;
    const axis = { ax, ad, az };
    if (state.pins === 'old') {
      viewP.dev.prepare(c);
      viewP.dev.drawPinAxis(c, bx, by, ax * L, -ad * L * v.e + -az * L, scale, 0, 1);
    } else {
      pin.shadow(c, bx, by, axis, scale, v.e, v.kz, 1, th.pin, state.forceMoving);
      pin.draw(c, bx, by, axis, scale, v.e, v.kz, th.pin, 1, 0, state.forceMoving);
    }
    const lab = document.createElement('div');
    lab.textContent = pose.name;
    lab.style.cssText = 'font:13px system-ui;margin:3px 2px 0';
    box.append(cv, lab);
    host.appendChild(box);
  }
  const note = document.createElement('div');
  note.style.cssText = 'grid-column:1/-1;color:#b9a98a;font:13px system-ui';
  note.textContent = `${cc.title} · look ${look} · pins=${state.pins} · e ${v.e.toFixed(3)} kz ${v.kz.toFixed(3)} · 3x pin size (${(geo.ph * scale).toFixed(0)} css px tall)`;
  host.appendChild(note);
  viewP.dispose();
}

// ------------------------------------------------------------------ the page

let columns = [];
let demo = null;
let shared = null;

function pageWidth(n) {
  if (state.w) return state.w;
  if (n === 1) return 560;
  const byWidth = Math.floor((innerWidth - 24 - (n - 1) * 14) / n) - 2 * GAP_BORDER;
  const byHeight = Math.floor((innerHeight - (document.body.classList.contains('shot') ? 150 : 190)) / 2.98);
  return Math.max(200, Math.min(byWidth, byHeight, 460));
}

function build() {
  for (const c of columns) c.dispose();
  columns = [];
  $('cols').innerHTML = '';
  demo = demo || makeDemo();
  const geo = demo.geo;
  S_GEO = geo;
  const look = state.look;
  const list = state.concept === 'all' ? CONCEPTS : CONCEPTS.filter((c) => c.key === state.concept);
  const cssW = pageWidth(list.length);
  const m = (cssW * QUAL) / geo.W;
  void m;
  const viewP = createView({ geo, tuning: { ...VIEW_TUNING, look } });
  shared = {
    geo, look, demo, viewP,
    pin3: createPin3d({ ph: geo.ph, pr: geo.pr }),
    floorSrc: list.some((c) => c.persp) ? buildFloorSource(geo, look) : null,
    nearModel: emptyModel(look, 0),
  };
  if (state.closeup) {
    buildCloseup();
    return;
  }
  $('cols').style.cssText = '';
  for (const cc of list) {
    const col = makeColumn(cc, shared, cssW);
    columns.push(col);
    $('cols').appendChild(col.el);
  }
}

let last = 0;
let firstPaint = true;
function frame(now) {
  if (state.play) {
    const dt = last ? Math.min(100, now - last) : 16;
    demo.advance(dt);
  }
  last = now;
  for (const c of columns) c.draw(demo);
  benchEndFrame();
  if (firstPaint) {
    firstPaint = false;
    document.title = 'ready';
  }
  requestAnimationFrame(frame);
}

$('look').value = String(state.look);
$('concept').value = state.concept;
$('play').checked = state.play;
$('pins').value = state.pins;
$('pins').addEventListener('change', () => { state.pins = $('pins').value; });
$('large').checked = state.concept !== 'all';
$('look').addEventListener('change', () => { state.look = Number($('look').value); build(); });
$('concept').addEventListener('change', () => { state.concept = $('concept').value; $('large').checked = state.concept !== 'all'; build(); });
$('large').addEventListener('change', () => {
  state.concept = $('large').checked ? (state.concept === 'all' ? 'b' : state.concept) : 'all';
  $('concept').value = state.concept;
  build();
});
$('play').addEventListener('change', () => { state.play = $('play').checked; });

build();
if (state.frozenAt !== null) {
  // jump the demo to t deterministically before the first paint
  demo.advance(state.frozenAt + 1);
}
window.persp = { state, get demo() { return demo; }, CONCEPTS, runBench };
if (state.bench) setTimeout(runBench, 400);
requestAnimationFrame(frame);
