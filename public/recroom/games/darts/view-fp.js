// Darts view, style 1: the thrower's end in first person.
// See docs/rec-room/CONTRACT-darts.md "As built: bounce-outs, Cosmic and the first-person view".
//
// You stand at the throw line and look at the board on the wall. One picture, one vanishing point:
// the point on the wall at the board's centre (`g.bx, g.by`, eye height). The far iPad is drawn as it
// always is (the wall with the board, upright). This file draws the thrower's iPad as perspective:
//   - the wall under the board, rising to the seam, with its skirting where the floor begins;
//   - the floor, a flat texture laid in perspective one row at a time (row y of the picture is at
//     depth d = (L - vy) / (y - vy), 1 at the bottom edge): boards, carpet or glowing tape all run
//     toward the vanishing point;
//   - the throw line near the bottom, painted into the same floor texture, so its ends lie on the
//     floor's own lines;
//   - the lamp's pool of light on the floor;
//   - a plate for the aim mat (a touch surface, so it stays a flat square: the finger maps to the
//     board exactly as in the classic view), the dart stand and the three chips;
//   - live: the held dart seen from behind, and the flight, a real perspective path from the
//     held dart to where the throw lands, the same moment as the classic flight.
// Nothing here changes where a dart lands or what it scores.
//
// The view hands in what it owns (`env`); everything baked goes into the thrower's layer of the view.

import { fpCamera, makeDart, heldPose, stuckPose, shelfPose, flightPose, pullPose } from './fpscene.js';
import { createFp3d } from './view-fp3d.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Where the wall ends and the floor begins, as a share of the screen's height below the seam, by look. */
const FOOT = [0.2, 0.06, 0.14];
/** The throw line's distance from the bottom edge, share of H. */
const OCHE_UP = 0.075;
/** How squashed the floor is at the bottom row: a world px of depth is this many rows there (under 1: a floor seen at a slant). */
const NEAR_SQUASH = 0.9;
/** The held dart's depth as a share of the wall's: the dart starts this much nearer than the board. */
const HELD_Z = 0.6;
/** The held dart, from behind: its pitch (more is more end on) and its length as a share of the classic held dart. */
const HELD_PITCH = 1.1;
const HELD_LEN = 1.18;
/** The highest point of the flight's arc, wall px. */
const ARC = 80;
/** Most source pixels for the floor texture (about 24 MB). */
const SRC_MAX_PX = 6e6;

/**
 * @param {object} env what the view lends: `g()`, `th()`, `look()`, `tiles()`, `bs()`, `art`, `pose`,
 *   `style`, `setStyle(set)`, `leanOf(seed)`, `handLen()`, `stuckLen()` and its drawing helpers.
 */
export function createFirstPerson(env) {
  let lay = null;
  let src = null; // the floor texture: { cv, sc, w, h, key }

  /** The picture's numbers for the geometry and look in use: the vanishing point, the foot of the wall, the floor's depth. */
  function layout() {
    const g = env.g();
    const look = env.look();
    const key = [g.W, g.H, g.G, g.by, g.cx, look].map((v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)).join(',');
    if (lay && lay.key === key) return lay;
    const y0 = g.H + g.G;
    const vx = g.cx;
    const vy = g.by;
    const yb = g.L;
    const ys = y0 + FOOT[look] * g.H;
    const dmax = (yb - vy) / (ys - vy);
    const zb = (yb - vy) / NEAR_SQUASH; // depth of the nearest row, world px at the bottom row's scale
    const oy = yb - OCHE_UP * g.H; // the throw line's row
    const vOche = zb * ((yb - vy) / (oy - vy) - 1);
    lay = { key, y0, ys, yb, vx, vy, dmax, zb, oy, vOche, depth: zb * (dmax - 1) };
    return lay;
  }

  /** The vanishing point of the whole picture. */
  function vanishing() {
    const L = layout();
    return { x: L.vx, y: L.vy };
  }

  function drop() {
    if (src) env.dropCanvas(src.cv);
    src = null;
    lay = null;
  }

  // ------------------------------------------------------------ the floor, flat

  /** The floor's texture in world px: x across (centred), y from the bottom row (0) away toward the wall. */
  function floorSource() {
    const g = env.g();
    const L = layout();
    const key = `${L.key},${env.bs()}`;
    if (src && src.key === key) return src;
    if (src) env.dropCanvas(src.cv);
    src = null;
    const ww = g.W * L.dmax;
    const hh = L.depth;
    const sc = Math.min(env.bs(), 1.25, Math.sqrt(SRC_MAX_PX / (ww * hh)));
    const cv = env.makeCanvas(ww * sc, hh * sc);
    const c = env.ctx2d(cv);
    if (!c) {
      env.dropCanvas(cv);
      return null;
    }
    c.scale(cv.width / ww, cv.height / hh);
    const look = env.look();
    if (look === 0) floorPub(c, ww, hh, L);
    else if (look === 1) floorArcade(c, ww, hh, L);
    else floorCosmic(c, ww, hh, L);
    src = { cv, key, sc, w: ww, h: hh };
    return src;
  }

  function floorPub(c, ww, hh, L) {
    const T = env.tiles();
    const th = env.th();
    const rs = env.rng(13);
    c.fillStyle = '#26140a';
    c.fillRect(0, 0, ww, hh);
    const pw = 52;
    const x00 = ww / 2 - Math.ceil(ww / 2 / pw) * pw;
    const n = Math.ceil(ww / pw) + 1;
    for (let i = 0; i < n; i++) {
      const x = x00 + i * pw;
      env.fillGrain(c, T.floor, x, 0, pw, hh, rs() * 64, rs() * 256, false);
      c.fillStyle = rs() > 0.45 ? `rgba(0,0,0,${0.06 + rs() * 0.2})` : `rgba(255,214,150,${0.03 + rs() * 0.1})`;
      c.fillRect(x, 0, pw, hh);
      c.fillStyle = env.lin(c, x, 0, x + 7, 0, [[0, 'rgba(10,4,0,0.34)'], [1, 'rgba(10,4,0,0)']]);
      c.fillRect(x, 0, 7, hh);
      c.fillStyle = env.lin(c, x + pw, 0, x + pw - 6, 0, [[0, 'rgba(10,4,0,0.26)'], [1, 'rgba(10,4,0,0)']]);
      c.fillRect(x + pw - 6, 0, 6, hh);
      c.fillStyle = 'rgba(14,6,0,0.82)';
      c.fillRect(x - 0.7, 0, 1.5, hh);
      c.fillStyle = 'rgba(255,226,180,0.16)';
      c.fillRect(x + 0.8, 0, 1, hh);
      let yj = rs() * 330;
      while (yj < hh) {
        c.fillStyle = 'rgba(10,4,0,0.65)';
        c.fillRect(x, yj, pw, 1.4);
        c.fillStyle = 'rgba(255,226,180,0.1)';
        c.fillRect(x, yj + 1.4, pw, 1);
        for (const nx of [x + 8, x + pw - 8]) {
          for (const ny of [yj - 7, yj + 9]) {
            c.fillStyle = 'rgba(20,10,2,0.7)';
            c.beginPath();
            c.arc(nx, ny, 1.2, 0, TAU);
            c.fill();
          }
        }
        yj += 260 + rs() * 220;
      }
    }
    const area = (ww * hh) / (820 * 1180);
    for (let i = 0; i < 1500 * area; i++) {
      const x = rs() * ww;
      const y = rs() * hh;
      const a = Math.PI / 2 + (rs() - 0.5) * 1.3;
      const l = 4 + rs() * 30;
      c.strokeStyle = rs() > 0.45 ? `rgba(255,232,190,${0.06 + rs() * 0.18})` : `rgba(10,4,0,${0.1 + rs() * 0.25})`;
      c.lineWidth = 0.6 + rs() * 1.1;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      c.stroke();
    }
    for (let i = 0; i < 8 * area; i++) env.softPatch(c, rs() * ww, rs() * hh, 22 + rs() * 40, 14 + rs() * 30, '30,14,2', 0.12 + rs() * 0.12);
    for (let i = 0; i < 8 * area; i++) {
      c.strokeStyle = `rgba(40,18,4,${0.16 + rs() * 0.14})`;
      c.lineWidth = 1.2 + rs();
      c.beginPath();
      c.arc(rs() * ww, rs() * hh, 13 + rs() * 3, rs() * 3, rs() * 3 + 3.5 + rs() * 2);
      c.stroke();
    }
    // feet have sanded a pale path in front of the line
    env.softPatch(c, ww / 2, L.vOche + 150, 430, 380, '236,206,150', 0.3);
    brassOche(c, ww, L, th);
  }

  function brassOche(c, ww, L, th) {
    const B = th.brass;
    const g = env.g();
    const ow = g.W * 0.94;
    const ox = ww / 2 - ow / 2;
    const oy = L.vOche;
    const rs = env.rng(77);
    c.fillStyle = 'rgba(0,0,0,0.5)';
    c.fillRect(ox - 1, oy - 3, ow + 2, 16);
    c.save();
    c.shadowColor = 'rgba(0,0,0,0.55)';
    c.shadowBlur = 5;
    c.shadowOffsetY = 3;
    c.fillStyle = B.base;
    env.roundRectPath(c, ox, oy, ow, 10, 2.5);
    c.fill();
    c.restore();
    c.fillStyle = env.lin(c, 0, oy, 0, oy + 10, [[0, B.dark], [0.3, B.base], [0.75, B.base], [1, B.light]]);
    env.roundRectPath(c, ox, oy, ow, 10, 2.5);
    c.fill();
    c.fillStyle = 'rgba(255,255,255,0.5)';
    c.fillRect(ox + 3, oy + 8.6, ow - 6, 1.1);
    for (let i = 0; i < 600; i++) {
      c.fillStyle = rs() > 0.5 ? 'rgba(70,40,6,0.3)' : 'rgba(255,240,180,0.2)';
      c.fillRect(ox + rs() * ow, oy + 1 + rs() * 8, 1 + rs() * 2.5, 0.8);
    }
    for (let x = ox + 14; x < ox + ow - 8; x += 118) {
      c.fillStyle = B.dark;
      c.beginPath();
      c.arc(x, oy + 5, 2.1, 0, TAU);
      c.fill();
    }
  }

  function floorArcade(c, ww, hh, L) {
    const T = env.tiles();
    const th = env.th();
    const rs = env.rng(23);
    c.fillStyle = '#080d1a';
    c.fillRect(0, 0, ww, hh);
    env.fillSpeck(c, T.carpet, 0, 0, ww, hh, 0.5, 0, 1);
    c.fillStyle = 'rgba(4,6,16,0.34)';
    c.fillRect(0, 0, ww, hh);
    const area = (ww * hh) / (820 * 1180);
    for (let i = 0; i < 9 * area; i++) env.softPatch(c, rs() * ww, rs() * hh, 26 + rs() * 50, 16 + rs() * 30, '0,0,4', 0.2 + rs() * 0.15);
    env.softPatch(c, ww / 2, L.vOche + 160, 420, 380, '160,170,200', 0.1);
    // the line: white paint on the carpet, worn through in places
    const g = env.g();
    const ow = g.W * 0.94;
    const ox = ww / 2 - ow / 2;
    const oy = L.vOche;
    c.fillStyle = 'rgba(0,0,0,0.4)';
    c.fillRect(ox, oy + 8, ow, 3);
    c.fillStyle = th.stripeLine;
    c.fillRect(ox, oy, ow, 9);
    for (let i = 0; i < 520; i++) {
      c.fillStyle = rs() > 0.4 ? 'rgba(20,28,50,0.5)' : 'rgba(255,255,255,0.6)';
      c.fillRect(ox + rs() * ow, oy + rs() * 9, 1 + rs() * 3, 0.8 + rs() * 1.6);
    }
    c.fillStyle = 'rgba(255,255,255,0.5)';
    c.fillRect(ox, oy, ow, 1);
  }

  function floorCosmic(c, ww, hh, L) {
    const T = env.tiles();
    const th = env.th();
    const N = th.neon;
    const rs = env.rng(31);
    c.fillStyle = th.floor.base;
    c.fillRect(0, 0, ww, hh);
    env.fillSpeck(c, T.floorFleck, 0, 0, ww, hh, 0.5, 0.2, 0.9);
    const cols = [N.cyan, N.magenta, N.lime, N.orange, N.violet, N.yellow];
    const area = (ww * hh) / (820 * 1180);
    for (let i = 0; i < 90 * area; i++) {
      const x = rs() * ww;
      const y = rs() * hh;
      const col = cols[Math.floor(rs() * cols.length)];
      const s = 3 + rs() * 6;
      c.fillStyle = env.hexa(col, 0.3);
      c.strokeStyle = env.hexa(col, 0.45);
      c.lineWidth = 1.3;
      c.beginPath();
      if (i % 3 === 0) c.arc(x, y, s * 0.6, 0, TAU);
      else {
        c.moveTo(x, y - s);
        c.lineTo(x + s, y + s * 0.8);
        c.lineTo(x - s, y + s * 0.8);
        c.closePath();
      }
      if (i % 3 === 0) c.stroke();
      else c.fill();
    }
    const g = env.g();
    const cx = ww / 2;
    // tape that runs toward the wall: it shows the vanishing point better than anything
    for (const [dx, col, w] of [[-0.47 * g.W, N.lime, 1.6], [0.47 * g.W, N.lime, 1.6], [-0.27 * g.W, N.magenta, 1.2], [0.27 * g.W, N.magenta, 1.2]]) {
      env.neonLine(c, () => {
        c.beginPath();
        c.moveTo(cx + dx, 0);
        c.lineTo(cx + dx, hh);
      }, col, w);
    }
    // the throw line, a strip of light across
    const ow = g.W * 0.94;
    const oy = L.vOche;
    env.neonLine(c, () => {
      c.beginPath();
      c.moveTo(cx - ow / 2, oy + 5);
      c.lineTo(cx + ow / 2, oy + 5);
    }, N.cyan, 3);
  }

  /** Lay the floor texture in perspective, a row of device pixels at a time. */
  function blitFloor(c) {
    const g = env.g();
    const L = layout();
    const s = floorSource();
    if (!s) return;
    const bs = env.bs();
    const step = 1 / bs;
    c.save();
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    const k = s.cv.width / s.w;
    const kh = s.cv.height / s.h;
    for (let y = L.ys; y < L.yb; y += step) {
      const y2 = Math.min(L.yb, y + step);
      const dTop = (L.yb - L.vy) / (y - L.vy);
      const dBot = (L.yb - L.vy) / (y2 - L.vy);
      const dMid = (dTop + dBot) / 2;
      const sy0 = Math.max(0, L.zb * (dBot - 1) * kh);
      const sh = Math.max(0.5, Math.min(s.cv.height - sy0, L.zb * (dTop - dBot) * kh));
      const sw = g.W * dMid * k;
      const sx = Math.max(0, s.cv.width / 2 - L.vx * dMid * k);
      c.drawImage(s.cv, sx, sy0, Math.min(sw, s.cv.width - sx), sh, 0, y, g.W, y2 - y + 0.7 / bs);
    }
    c.restore();
  }

  // ------------------------------------------------------------ the wall, face on

  function wallPub(c) {
    const g = env.g();
    const L = layout();
    const T = env.tiles();
    const th = env.th();
    const { W } = g;
    const hw = L.ys - L.y0;
    const rs = env.rng(41);
    // plaster, in the shade of the cabinet and its lamp
    c.fillStyle = env.lin(c, 0, L.y0, 0, L.ys, [[0, th.wall.lo], [0.45, th.wall.base], [1, th.wall.lo]]);
    c.fillRect(0, L.y0 - 1, W, hw + 2);
    env.fillSpeck(c, T.speck, 0, L.y0, W, hw, 0.6, 0.4, 0.5);
    // the dado: boards of the cabinet's own oak, with a rail on top
    const yd = L.y0 + 0.34 * hw;
    const sk = 0.15 * hw;
    const bw = 68;
    for (let x = 0; x < W; x += bw) {
      const w = Math.min(bw, W - x);
      env.fillGrain(c, T.back, x, yd, w, L.ys - yd, rs() * 64, rs() * 256, false);
      c.fillStyle = rs() > 0.5 ? `rgba(0,0,0,${0.04 + rs() * 0.1})` : `rgba(255,190,120,${0.02 + rs() * 0.05})`;
      c.fillRect(x, yd, w, L.ys - yd);
      c.fillStyle = 'rgba(0,0,0,0.6)';
      c.fillRect(x - 0.7, yd, 1.4, L.ys - yd);
      c.fillStyle = 'rgba(255,214,160,0.11)';
      c.fillRect(x + 0.7, yd, 1, L.ys - yd);
    }
    c.fillStyle = env.lin(c, 0, yd, 0, L.ys, [[0, 'rgba(0,0,0,0.25)'], [1, 'rgba(0,0,0,0.5)']]);
    c.fillRect(0, yd, W, L.ys - yd);
    const rail = 0.1 * hw;
    env.fillGrain(c, T.oak, 0, yd - rail, W, rail, 0, 40, true);
    c.fillStyle = 'rgba(0,0,0,0.12)';
    c.fillRect(0, yd - rail, W, rail);
    c.fillStyle = 'rgba(255,230,190,0.4)';
    c.fillRect(0, yd - rail, W, 1.3);
    c.fillStyle = env.lin(c, 0, yd, 0, yd + 16, [[0, 'rgba(0,0,0,0.6)'], [1, 'rgba(0,0,0,0)']]);
    c.fillRect(0, yd, W, 16);
    // the skirting where the wall meets the floor
    env.fillGrain(c, T.oak, 0, L.ys - sk, W, sk, 0, 10, true);
    c.fillStyle = 'rgba(0,0,0,0.18)';
    c.fillRect(0, L.ys - sk, W, sk);
    c.fillStyle = env.lin(c, 0, L.ys - sk, 0, L.ys, [[0, 'rgba(255,226,180,0.45)'], [0.08, 'rgba(255,226,180,0.1)'], [1, 'rgba(0,0,0,0.5)']]);
    c.fillRect(0, L.ys - sk, W, sk);
    c.fillStyle = 'rgba(0,0,0,0.7)';
    c.fillRect(0, L.ys - sk - 1.4, W, 1.4);
    // the cabinet's shadow, and the lamp's light spilling past it
    c.fillStyle = env.lin(c, 0, L.y0, 0, L.y0 + 0.4 * hw, [[0, 'rgba(0,0,0,0.78)'], [1, 'rgba(0,0,0,0)']]);
    c.fillRect(0, L.y0, W, 0.4 * hw);
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = env.rad(c, W / 2, L.y0, 10, W / 2, L.y0, 640, [[0, `rgba(${th.lampRgb},0.1)`], [1, `rgba(${th.lampRgb},0)`]]);
    c.fillRect(0, L.y0, W, hw);
    c.restore();
  }

  function wallArcade(c) {
    const g = env.g();
    const L = layout();
    const th = env.th();
    const { W } = g;
    const hw = L.ys - L.y0;
    // the foot of the machine: its dark face, the chrome kick plate, the stripes up its sides
    c.fillStyle = env.lin(c, 0, L.y0, 0, L.ys, [[0, th.face.lo], [0.6, th.face.base], [1, th.face.hi]]);
    c.fillRect(0, L.y0 - 1, W, hw + 2);
    const kp = Math.max(10, 0.42 * hw);
    const Ch = th.chrome;
    c.fillStyle = env.lin(c, 0, L.ys - kp, 0, L.ys, [[0, Ch.light], [0.15, Ch.base], [0.7, Ch.dark], [1, '#15181c']]);
    c.fillRect(0, L.ys - kp, W, kp);
    c.fillStyle = 'rgba(255,255,255,0.7)';
    c.fillRect(0, L.ys - kp, W, 1.3);
    c.fillStyle = 'rgba(0,0,0,0.6)';
    c.fillRect(0, L.ys - kp - 1.4, W, 1.4);
    th.stripe.forEach((col, i) => {
      c.fillStyle = col;
      c.fillRect(2 + i * 4, L.y0 - 1, 3, hw + 2);
      c.fillRect(W - 5 - i * 4, L.y0 - 1, 3, hw + 2);
    });
    c.fillStyle = env.lin(c, 0, L.y0, 0, L.y0 + 0.5 * hw, [[0, 'rgba(0,0,0,0.5)'], [1, 'rgba(0,0,0,0)']]);
    c.fillRect(0, L.y0, W, 0.5 * hw);
    // its glow on the carpet
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = env.lin(c, 0, L.ys, 0, L.ys + 220, [[0, 'rgba(32,214,207,0.26)'], [1, 'rgba(32,214,207,0)']]);
    c.fillRect(0, L.ys, W, 220);
    env.softPatch(c, W * 0.2, L.ys + 20, 260, 90, '232,38,127', 0.1);
    c.restore();
  }

  function wallCosmic(c) {
    const g = env.g();
    const L = layout();
    const th = env.th();
    const N = th.neon;
    const { W } = g;
    const hw = L.ys - L.y0;
    const rs = env.rng(8);
    c.fillStyle = env.lin(c, 0, L.y0, 0, L.ys, [[0, th.wall.lo], [0.6, th.wall.hi], [1, '#1a0f36']]);
    c.fillRect(0, L.y0 - 1, W, hw + 2);
    for (let i = 0; i < 60; i++) {
      c.fillStyle = `rgba(160,120,255,${0.05 + rs() * 0.25})`;
      c.fillRect(rs() * W, L.y0 + rs() * hw * 0.8, 1 + rs() * 1.5, 1 + rs() * 1.5);
    }
    // the same thin tubes as the far wall's edges, carried down
    for (const x of [3, W - 3]) {
      env.neonLine(c, () => {
        c.beginPath();
        c.moveTo(x, L.y0);
        c.lineTo(x, L.ys);
      }, x < W / 2 ? N.cyan : N.lime, 1);
    }
    // a tube along the foot of the wall: its light lies on the wall and on the floor
    env.neonLine(c, () => {
      c.beginPath();
      c.moveTo(0, L.ys - 6);
      c.lineTo(W, L.ys - 6);
    }, N.violet, 2.4);
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = env.lin(c, 0, L.ys - 70, 0, L.ys - 6, [[0, 'rgba(154,92,255,0)'], [1, 'rgba(154,92,255,0.22)']]);
    c.fillRect(0, L.ys - 70, W, 64);
    c.fillStyle = env.lin(c, 0, L.ys, 0, L.ys + 200, [[0, 'rgba(154,92,255,0.3)'], [1, 'rgba(154,92,255,0)']]);
    c.fillRect(0, L.ys, W, 200);
    c.restore();
    c.fillStyle = env.lin(c, 0, L.y0, 0, L.y0 + 0.35 * hw, [[0, 'rgba(0,0,0,0.6)'], [1, 'rgba(0,0,0,0)']]);
    c.fillRect(0, L.y0, W, 0.35 * hw);
  }

  // ------------------------------------------------------------ the thrower's layer

  /** The aim mat is a touch surface: a flat plate on the screen, not a rug in perspective. */
  function paintPad(c) {
    const g = env.g();
    const th = env.th();
    const look = env.look();
    const p = g.pad;
    const x = p.cx - p.half;
    const y = p.cy - p.half;
    const w = 2 * p.half;
    const rr = 0.05 * w;
    c.fillStyle = look === 0 ? 'rgba(14,8,3,0.34)' : look === 1 ? 'rgba(3,5,14,0.4)' : 'rgba(1,0,6,0.4)';
    env.roundRectPath(c, x, y, w, w, rr);
    c.fill();
    const rim = th.rubber.bind;
    if (look === 2) {
      c.save();
      c.globalCompositeOperation = 'lighter';
      c.strokeStyle = env.hexa(rim, 0.2);
      c.lineWidth = 12;
      env.roundRectPath(c, x + 4, y + 4, w - 8, w - 8, rr);
      c.stroke();
      c.restore();
    }
    c.strokeStyle = rim;
    c.globalAlpha = 0.85;
    c.lineWidth = 3;
    env.roundRectPath(c, x + 4, y + 4, w - 8, w - 8, rr);
    c.stroke();
    c.globalAlpha = 1;
    c.strokeStyle = 'rgba(255,255,255,0.16)';
    c.lineWidth = 1;
    env.roundRectPath(c, x + 1, y + 1, w - 2, w - 2, rr);
    c.stroke();
  }

  /** The whole thrower's layer, in lane coordinates (the view's band painter). */
  function paintNear(c) {
    const g = env.g();
    const th = env.th();
    const look = env.look();
    const L = layout();
    const { W } = g;
    const sky = env.sky && env.sky();
    if (sky) sky.paintGlassFloor(c, env, L); // Cosmic over the moving sky: an open wall and a floor of dark glass
    else {
      if (look === 0) wallPub(c);
      else if (look === 1) wallArcade(c);
      else wallCosmic(c);
      blitFloor(c);
    }
    // where the wall meets the floor, a darkening in the corner
    c.fillStyle = env.lin(c, 0, L.ys, 0, L.ys + 26, [[0, 'rgba(0,0,0,0.5)'], [1, 'rgba(0,0,0,0)']]);
    c.fillRect(0, L.ys, W, 26);
    // the lamp's pool of light, lying on the floor in front of the board, and the dark that gathers round it
    const cy = L.ys + (L.yb - L.ys) * 0.5;
    c.save();
    c.globalCompositeOperation = 'lighter';
    if (look === 0) env.softPatch(c, g.cx, cy, 0.78 * W, 0.2 * g.H, th.lampRgb, 0.15);
    else if (look === 1) env.softPatch(c, g.cx, cy, 0.7 * W, 0.2 * g.H, '255,214,128', 0.06);
    else env.softPatch(c, g.cx, cy, 0.7 * W, 0.2 * g.H, '120,80,255', 0.07);
    c.restore();
    c.fillStyle = env.rad(c, g.cx, cy, 0.25 * W, g.cx, cy, 0.95 * W, [[0, 'rgba(0,0,0,0)'], [1, look === 0 ? 'rgba(2,1,0,0.55)' : sky ? 'rgba(0,0,6,0.25)' : 'rgba(0,0,6,0.55)']]);
    c.fillRect(0, L.ys, W, L.yb - L.ys);
    // the thrower's score strip goes on the wall or the floor near the seam: keep it calm
    env.softPatch(c, g.hudNear.x, g.hudNear.y, 190, 56, look === 0 ? '10,18,12' : '2,3,10', 0.55);
    // In 3D there is no mat: the held dart is what a finger takes hold of.
    if (!has3d()) paintPad(c);
    env.paintHolder(c);
    env.paintChips(c);
    void th;
  }

  // ------------------------------------------------------------ live: the held dart and the dart in the air

  const tip = { x: 0, y: 0, yaw: 0 };

  /** The tip of a dart held with a finger at (x, y): up the picture toward the vanishing point; the tail points away from it. */
  function heldTip(x, y, len) {
    const L = layout();
    let dx = L.vx - x;
    let dy = L.vy - y;
    const m = Math.hypot(dx, dy) || 1;
    dx /= m;
    dy /= m;
    const off = 0.3 * len * Math.cos(HELD_PITCH);
    tip.x = x + dx * off;
    tip.y = y + dy * off;
    tip.yaw = Math.atan2(-dy, -dx);
    return tip;
  }

  const heldLenFp = () => env.handLen() * HELD_LEN;

  function drawHeldDart(ctx, held) {
    if (!held) return;
    const g = env.g();
    const { pose, art, style } = env;
    const len = heldLenFp();
    env.setStyle(held.set);
    const hx = num(held.x, 0);
    const hy = num(held.y, 0);
    const t = heldTip(hx, hy, len);
    pose.len = len;
    pose.pitch = HELD_PITCH;
    pose.yaw = t.yaw;
    pose.roll = 0.4;
    pose.alpha = 1;
    pose.x = t.x;
    pose.y = t.y;
    // the finger's contact: a soft dark dimple under it
    ctx.fillStyle = env.rad(ctx, hx, hy, 2, hx, hy, 34 * g.s, [[0, 'rgba(0,0,0,0.38)'], [1, 'rgba(0,0,0,0)']]);
    ctx.beginPath();
    ctx.arc(hx, hy, 34 * g.s, 0, TAU);
    ctx.fill();
    art.shadow(ctx, pose, style, 46 * g.s);
    art.draw(ctx, pose, style);
  }

  const at = { x: 0, y: 0 };

  /**
   * The point of the dart at p (0..1) of its flight. Real perspective: the dart goes from the held dart's
   * depth to the wall's in a straight line in space plus a slight arc, and the picture is the eye's.
   * `a` is the held dart's tip, `b` where it lands.
   */
  function flightAt(p, ax, ay, bx, by) {
    const L = layout();
    const g = env.g();
    const k0 = 1 / HELD_Z;
    const X0 = (ax - L.vx) / k0;
    const Y0 = -(ay - L.vy) / k0;
    const X1 = bx - L.vx;
    const Y1 = -(by - L.vy);
    const z = lerp(HELD_Z, 1, p);
    const X = lerp(X0, X1, p);
    const Y = lerp(Y0, Y1, p) + ARC * g.s * 4 * p * (1 - p);
    at.x = L.vx + X / z;
    at.y = L.vy - Y / z;
    return z;
  }

  function drawFlight(ctx, f) {
    if (!f) return;
    const g = env.g();
    const { pose, art, style } = env;
    const dur = Math.max(1, num(f.dur, 1));
    const p = clamp(num(f.t, 0) / dur, 0, 1);
    const len0 = heldLenFp();
    const Lb = env.stuckLen();
    const t0 = heldTip(num(f.x0, 0), num(f.y0, 0), len0);
    const ax = t0.x;
    const ay = t0.y;
    const yawHeld = t0.yaw;
    const bx = num(f.x, 0);
    const by = num(f.y, 0);
    const z = flightAt(p, ax, ay, bx, by);
    const px = at.x;
    const py = at.y;
    // the way it is going on the picture, a hair ahead and behind
    flightAt(Math.min(1, p + 0.03), ax, ay, bx, by);
    const nx = at.x;
    const ny = at.y;
    flightAt(Math.max(0, p - 0.03), ax, ay, bx, by);
    const velYaw = Math.atan2(-(ny - at.y), -(nx - at.x));
    env.setStyle(f.set);
    // size follows the distance; it lands the size a dart in the board has
    pose.len = ((len0 * HELD_Z) / z) * lerp(1, Lb / (len0 * HELD_Z), smooth(0.5, 1, p));
    const seeded = f.seed != null && Number.isFinite(Number(f.seed));
    let endPitch = 1.12;
    let leanYaw = 0;
    let spin = 9.5;
    if (seeded) {
      const { h1, h2, h3 } = env.leanOf(f.seed);
      endPitch = 1.0 + h2 * 0.25;
      leanYaw = (h1 - 0.5) * 0.22;
      const rest = h3 * TAU;
      spin = rest + TAU * Math.round((9.5 - rest) / TAU);
    }
    pose.pitch = lerp(HELD_PITCH, endPitch, smooth(0, 0.95, p));
    let yaw = lerp(yawHeld, velYaw, smooth(0, 0.2, p));
    // wrap the difference so the blend takes the short way round
    let d = Math.PI / 2 + leanYaw - yaw;
    while (d > Math.PI) d -= TAU;
    while (d < -Math.PI) d += TAU;
    yaw += d * smooth(0.55, 1, p);
    pose.yaw = yaw;
    pose.roll = p * spin;
    pose.alpha = 1;
    pose.x = px;
    pose.y = py;
    if (p > 0.7) art.shadow(ctx, pose, style, (1 - p) * 140 * g.s + 4);
    art.draw(ctx, pose, style);
  }

  // ------------------------------------------------------------ live, in 3D (view-fp3d.js)

  let gl3 = null; // the renderer, made on first use in a browser
  let no3d = typeof document === 'undefined';
  function has3d() {
    if (no3d) return false;
    if (!gl3) gl3 = createFp3d();
    return gl3.ok; // false while the context is lost, or for good on a device without WebGL2
  }

  const cam = {};
  const MAX = 10;
  const list = [];
  for (let i = 0; i < MAX; i++) list.push(makeDart());
  // The held dart on the thrower's screen: where it is drawn, how far up it is (0 out of the picture, 1 in it),
  // whether there is a dart to show. It follows the finger; between darts it rests at the middle of the old mat.
  // `rel` is how long ago the dart left the fingers (ms, -1 while one is held).
  const hs = { x: 0, y: 0, up: 0, t: -1, dart: true, set: 1, ax: 0, ay: 0, rel: -1 };

  function camera() {
    return fpCamera(env.g(), cam);
  }

  /** The darts in the board, the wall and on the shelf (not while they are pulled: that is live). */
  function drawStuck3d(ctx, darts) {
    if (!has3d()) return false;
    const c = camera();
    const g = env.g();
    let n = 0;
    for (let k = 0; k < darts.length && n < MAX; k++) {
      const d = darts[k];
      const o = list[n++];
      const lean = env.leanOf(d.seed);
      if (d.bounce) shelfPose(c, d, lean, g.floorY, g.W, o);
      else stuckPose(c, d, lean, o);
      o.set = Number.isInteger(d.set) ? d.set : 1;
      o.dart = 1;
    }
    if (n) gl3.draw(ctx, c, env.look(), list, n);
    return true;
  }

  function updateHeld(m) {
    const g = env.g();
    const now = num(m.nowMs, 0);
    const dt = hs.t < 0 ? 0 : clamp(now - hs.t, 0, 100);
    hs.t = now;
    let want = 0;
    let tx = hs.x;
    let ty = hs.y;
    let tc = 90;
    // the computer's dart (held or in the air) never brings a dart up on this screen
    const mine = m.mine !== false;
    if (m.hand && mine) {
      want = 1;
      tx = num(m.hand.x, g.pad.cx);
      ty = num(m.hand.y, g.pad.cy);
      hs.dart = true;
      hs.rel = -1;
      hs.set = num(m.hand.set, 1);
      tc = 14;
    } else if (m.flight && mine) {
      // the dart has gone: its place is empty for a moment, then it drops away
      hs.dart = false;
      hs.rel = Math.max(0, num(m.flight.t, 0));
      want = hs.rel < 110 ? 1 : 0; // a short follow-through, then down and out by about 150 ms
      tx = num(m.flight.x0, hs.x) + 0.1 * (num(m.flight.x, g.bx) - num(m.flight.x0, hs.x));
      ty = num(m.flight.y0, hs.y) - 0.04 * g.H;
      tc = 60;
    } else if (m.canThrow) {
      want = 1;
      tx = g.pad.cx;
      ty = g.pad.cy;
      hs.dart = true;
      hs.rel = -1;
      hs.set = m.holder ? num(m.holder.set, 1) : 1;
    } else if (hs.rel >= 0) {
      hs.rel += dt;
    }
    const k = dt > 0 ? 1 - Math.exp(-dt / tc) : 1;
    if (want && hs.up < 0.03) {
      hs.x = tx;
      hs.y = ty;
    } else {
      hs.x += (tx - hs.x) * k;
      hs.y += (ty - hs.y) * k;
    }
    const ku = dt > 0 ? 1 - Math.exp(-dt / (want ? 95 : hs.rel >= 0 ? 45 : 150)) : 1;
    hs.up += (want - hs.up) * ku;
    if (hs.up < 0.002) hs.up = 0;
    const ax = m.aim ? num(m.aim.x, g.bx) : g.bx;
    const ay = m.aim ? num(m.aim.y, g.by) : g.by;
    hs.ax = ax;
    hs.ay = ay;
  }

  /**
   * What moves: the held dart, the dart in the air, the darts being
   * pulled. Drawn last, over the thrower's floor. False when the 3D renderer is not there (the caller draws 2D).
   */
  function drawLive3d(ctx, m) {
    if (!has3d()) return false;
    const c = camera();
    const g = env.g();
    updateHeld(m);
    let n = 0;
    const pull = m.pull && m.pull.dur > 0 ? m.pull : null;
    if (pull && m.darts && m.darts.length) {
      const darts = m.darts;
      for (let k = 0; k < darts.length && n < MAX - 2; k++) {
        const d = darts[k];
        const o = list[n];
        const lean = env.leanOf(d.seed);
        if (d.bounce) shelfPose(c, d, lean, g.floorY, g.W, o);
        else stuckPose(c, d, lean, o);
        if (!pullPose(c, k, darts.length, pull, g.pad.cx, g.pad.cy, o)) continue;
        o.set = Number.isInteger(d.set) ? d.set : 1;
        o.dart = 1;
        n++;
      }
    }
    if (m.flight) {
      const f = m.flight;
      const o = list[n++];
      const dur = Math.max(1, num(f.dur, 1));
      const seeded = f.seed != null && Number.isFinite(Number(f.seed));
      flightPose(c, f, num(f.t, 0) / dur, seeded ? env.leanOf(f.seed) : { h1: 0.5, h2: 0.4, h3: 0 }, o);
      o.set = num(f.set, 1) | 0;
      o.dart = 1;
    }
    if (hs.up > 0) {
      const o = list[n++];
      const lower = 1 - hs.up * hs.up * (3 - 2 * hs.up);
      heldPose(c, hs.x, hs.y, hs.ax, hs.ay, o, lower);
      o.set = hs.set | 0;
      o.dart = hs.dart ? 1 : 0;
    }
    if (n) gl3.draw(ctx, c, env.look(), list, n);
    return true;
  }

  function dispose3d() {
    if (gl3) gl3.dispose();
    gl3 = null;
  }

  return { layout, vanishing, paintNear, drawHeldDart, drawFlight, drop, heldTip, flightAt, at, has3d, drawStuck3d, drawLive3d, dispose3d, camera, held: hs };
}
