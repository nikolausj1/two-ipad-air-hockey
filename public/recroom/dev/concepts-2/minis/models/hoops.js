// The miniature of the arcade basketball cabinet (the red machine of games/hoops), for the games page.
// Not a new machine: the game's own `buildMachine(geo)` mesh is built, split by its material ids into
// parts with one standard material each, and moved from the game's frame (z up, y toward the
// backboard) into the kit's model space (Y up, the shooter's end toward +Z, the floor at y = 0,
// centred). The arcade room is left out. The textures are the game's own painters (backboard, the
// back wall's sign and marquee) plus planks, studs, a pebbled orange ball, the LED panel and a net.
//
// The loop: a ball is lifted from the tray, thrown from the front rail, drops through the rim (the
// net kicks and the score reads 02), and rolls back down the ramp to the tray. The throw and the
// roll are recorded once, at build time, from the game's own physics (games/hoops/sim.js), all four
// balls together, so they move as in the game.
//
// See docs/rec-room/CONTRACT-minis.md section 2.

import { transformGeometry, mergeGeometry, latheGeometry, canvas2d, rng } from '../../../../gl/kit.js';
import { machineGeometry, TUNING } from '../../../../games/hoops/tuning.js';
import { createSim } from '../../../../games/hoops/sim.js';
import { launch } from '../../../../games/hoops/throw.js';
import { buildMachine, paintBoard, paintSign, ledLayout, MAT, CAB } from '../../../../games/hoops/machine.js';
import { TEAMS, lin } from '../../../../games/hoops/theme.js';
import { NAME } from '../../../../games/hoops/name.js';

const CY = 0.45; // half the machine's depth, game y (the rail at -0.04, the back at 0.94)
const FLOOR = CAB.floorZ;
const TEAM = TEAMS[0];
const POP = 0.3;
const LIFT = 0.55;
const BLEND = 0.55;
const SHOT = { x: 0, y: 0.15, power: 1, aim: 0 };
const ZERO = 1e-6;

const hasDoc = () => typeof document !== 'undefined';
const cv = (w, h) => canvas2d(w, h);
const M = new Float32Array([1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, -FLOOR, CY, 1]);

function split(g, keyOf) {
  const es = g.extraSize || 2;
  const nv = g.position.length / 3;
  const groups = new Map();
  for (let i = 0; i < g.index.length; i += 3) {
    const a = g.index[i], b = g.index[i + 1], c = g.index[i + 2];
    const key = keyOf(g.extra[a * es], g.extra[a * es + 1], a, b, c);
    if (!key) continue;
    let G = groups.get(key);
    if (!G) { G = { remap: new Int32Array(nv).fill(-1), verts: [], idx: [] }; groups.set(key, G); }
    for (const v of [a, b, c]) {
      if (G.remap[v] < 0) { G.remap[v] = G.verts.length; G.verts.push(v); }
      G.idx.push(G.remap[v]);
    }
  }
  const out = {};
  for (const [key, G] of groups) {
    const n = G.verts.length;
    const o = { position: new Float32Array(n * 3), normal: new Float32Array(n * 3), uv: new Float32Array(n * 2), index: new Uint32Array(G.idx) };
    for (let k = 0; k < n; k++) {
      const v = G.verts[k];
      o.position.set(g.position.subarray(v * 3, v * 3 + 3), k * 3);
      o.normal.set(g.normal.subarray(v * 3, v * 3 + 3), k * 3);
      o.uv.set(g.uv.subarray(v * 2, v * 2 + 2), k * 2);
    }
    out[key] = o;
  }
  return out;
}

function bare(g) { return { position: g.position, normal: g.normal, uv: g.uv, index: g.index }; }

// ---------------------------------------------------------------------------------------------
// Textures (browser only)

/** Black rubber with round studs, tiling every 4 studs (0.088 m). */
function studTile() {
  const c = cv(128, 128);
  const x = c.getContext('2d');
  x.fillStyle = '#0d0d0e';
  x.fillRect(0, 0, 128, 128);
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
    const px = (i + 0.5 * (j % 2) + 0.25) * 32 + 4, py = j * 32 + 16;
    for (const dx of [-128, 0, 128]) {
      const g = x.createRadialGradient(px + dx - 3, py - 3, 1, px + dx, py, 12);
      g.addColorStop(0, '#34353a');
      g.addColorStop(1, '#161618');
      x.fillStyle = g;
      x.beginPath(); x.arc(px + dx, py, 11, 0, 7); x.fill();
    }
  }
  return c;
}

/** Maple planks running up the ramp, six across, under varnish; v runs up the slope. */
function plankMap(len) {
  const w = 512, h = 1024;
  const c = cv(w, h);
  const x = c.getContext('2d');
  const R = rng(41);
  const pw = w / 6;
  for (let p = 0; p < 6; p++) {
    const tone = 0.85 + R() * 0.3;
    const g = x.createLinearGradient(p * pw, 0, (p + 1) * pw, 0);
    g.addColorStop(0, `rgb(${158 * tone | 0},${106 * tone | 0},${60 * tone | 0})`);
    g.addColorStop(0.5, `rgb(${176 * tone | 0},${122 * tone | 0},${72 * tone | 0})`);
    g.addColorStop(1, `rgb(${150 * tone | 0},${100 * tone | 0},${56 * tone | 0})`);
    x.fillStyle = g;
    x.fillRect(p * pw, 0, pw, h);
    for (let i = 0; i < 26; i++) {
      const gx = p * pw + R() * pw;
      x.strokeStyle = `rgba(${R() < 0.5 ? '70,38,14' : '210,160,100'},${0.1 + R() * 0.16})`;
      x.lineWidth = 0.7 + R() * 1.6;
      x.beginPath();
      x.moveTo(gx, 0);
      for (let y = 0; y <= h; y += 64) x.lineTo(gx + (R() - 0.5) * 5, y);
      x.stroke();
    }
    x.fillStyle = 'rgba(30,16,6,0.7)';
    x.fillRect(p * pw, 0, 2, h);
  }
  // rubber marks and the worn lanes the balls come back down
  for (let i = 0; i < 40; i++) {
    x.fillStyle = `rgba(20,12,8,${0.05 + R() * 0.12})`;
    x.fillRect(R() * w, R() * h * 0.7, 1 + R() * 14, 1 + R() * 2);
  }
  void len;
  return c;
}

/** The game's masks painted into colours: R the paint, G white ink, B the stripe. */
function signMap(geo, kind, team) {
  const src = paintSign(geo, kind);
  const w = 1024, h = Math.round((w * src.height) / src.width);
  const c = cv(w, h);
  const x = c.getContext('2d');
  x.drawImage(src, 0, 0, w, h);
  const id = x.getImageData(0, 0, w, h);
  const d = id.data;
  const paint = team.paint.map((v) => v * 255), stripe = team.stripe.map((v) => v * 255), white = [220, 217, 204];
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
    for (let k = 0; k < 3; k++) {
      let v = 5 + (paint[k] - 5) * r;
      v += (white[k] - v) * g;
      v += (stripe[k] - v) * b;
      d[i + k] = v;
    }
    d[i + 3] = 255;
  }
  x.putImageData(id, 0, 0);
  return c;
}

/** A pebbled orange rubber ball: eight panels parted by black seams. 256 x 128. */
function ballMap() {
  const w = 256, h = 128;
  const c = cv(w, h);
  const x = c.getContext('2d');
  const R = rng(77);
  x.fillStyle = '#c8501a';
  x.fillRect(0, 0, w, h);
  for (let i = 0; i < 1400; i++) {
    x.fillStyle = R() < 0.5 ? 'rgba(90,30,6,0.14)' : 'rgba(255,170,100,0.12)';
    x.fillRect(R() * w, R() * h, 1.4, 1.4);
  }
  for (let i = 0; i < 18; i++) {
    const gx = R() * w, gy = R() * h, r = 5 + R() * 14;
    const g = x.createRadialGradient(gx, gy, 0, gx, gy, r);
    g.addColorStop(0, 'rgba(60,24,8,0.12)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g;
    x.fillRect(gx - r, gy - r, 2 * r, 2 * r);
  }
  x.strokeStyle = '#0b0705';
  x.lineWidth = 3.4;
  x.lineCap = 'round';
  const line = (pts) => { x.beginPath(); pts.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]))); x.stroke(); };
  line([[0, h / 2], [w, h / 2]]);
  for (const u of [0, 0.5, 1]) line([[u * w, 0], [u * w, h]]);
  // the two side seams: a pair of bowed curves in the panels between
  for (const u0 of [0.25, 0.75]) {
    const pts = [];
    for (let i = 0; i <= 24; i++) {
      const v = i / 24;
      pts.push([(u0 + 0.12 * Math.sin(v * Math.PI) * (u0 < 0.5 ? 1 : -1) - 0.06 * (u0 < 0.5 ? 1 : -1)) * w, v * h]);
    }
    line(pts);
  }
  return c;
}

const SEGS = [63, 6, 91, 79, 102, 109, 125, 7, 127, 111, 0];
function sevenSeg(x, code, cx, top, dh, color) {
  const SA = [[0.1, 0.95], [0.5, 0.92], [0.5, 0.47], [0.1, 0.05], [0.05, 0.47], [0.05, 0.92], [0.1, 0.5]];
  const SB = [[0.46, 0.95], [0.5, 0.53], [0.5, 0.08], [0.46, 0.05], [0.05, 0.08], [0.05, 0.53], [0.46, 0.5]];
  const dw = dh * 0.55;
  const P = (p) => [cx + ((p[0] + (p[1] - 0.5) * 0.09) / 0.55 - 0.5) * dw, top + (1 - p[1]) * dh];
  x.strokeStyle = color;
  x.lineWidth = 0.11 * dh;
  x.lineCap = 'round';
  for (let s = 0; s < 7; s++) {
    if (!((code >> s) & 1)) continue;
    const a = P(SA[s]), b = P(SB[s]);
    x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]); x.stroke();
  }
}

/** The LED panel's smoked glass: ghost segments, the clock and the small score lit; and the mask that lights them. */
function ledMaps(geo, led) {
  const W = geo.halfW;
  const w = 1024, pxm = w / (2 * W), h = Math.round((led.z1 - led.z0) * pxm);
  const mk = () => { const c = cv(w, h); return [c, c.getContext('2d')]; };
  const [col, cx] = mk();
  const [em, ex] = mk();
  cx.fillStyle = '#060607';
  cx.fillRect(0, 0, w, h);
  ex.fillStyle = '#000';
  ex.fillRect(0, 0, w, h);
  const X = (x) => (x + W) * pxm, Y = (z) => (led.z1 - z) * pxm;
  const ghost = 'rgba(70,10,8,0.9)', lit = '#ff3a1c';
  const row = (cell, digits, dh, zc) => {
    const cw = dh * (0.56 / 1);
    digits.forEach((d, i) => {
      const cxm = X(cell.x + (i + 0.5) * cw);
      sevenSeg(cx, 127, cxm, Y(zc + dh / 2) , dh * pxm, ghost);
      if (d >= 0) {
        sevenSeg(cx, SEGS[d], cxm, Y(zc + dh / 2), dh * pxm, lit);
        sevenSeg(ex, SEGS[d], cxm, Y(zc + dh / 2), dh * pxm, '#ffffff');
      }
    });
  };
  row(led.score, [-1, -1, -1], led.h, led.zc);
  row(led.clock, [2, 4], led.h, led.zc);
  row(led.other, [0, 0, 0], led.h * 0.48, led.other.zc);
  // a smoked sheen
  const g = cx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, 'rgba(255,255,255,0.05)');
  g.addColorStop(0.5, 'rgba(255,255,255,0)');
  g.addColorStop(1, 'rgba(255,255,255,0.03)');
  cx.fillStyle = g;
  cx.fillRect(0, 0, w, h);
  return { color: col, emissive: em };
}

/** Two rows of lit score digits (blank, 0, 0) and (blank, 0, 2), three cells wide, on transparency. */
function scoreMap(led) {
  const cw = 128, ch = Math.round((cw * led.h) / (0.56 * led.h)); // a cell is 0.56 h wide and h tall: 128 x 229
  const c = cv(cw * 3, ch * 2);
  const x = c.getContext('2d');
  [[-1, 0, 0], [-1, 0, 2]].forEach((row, ri) => row.forEach((d, i) => {
    if (d >= 0) sevenSeg(x, SEGS[d], cw * (i + 0.5), ri * ch, ch, '#ff3a1c');
  }));
  return { canvas: c, ch };
}

function displayMap() {
  const c = cv(512, 128);
  const x = c.getContext('2d');
  x.fillStyle = '#0a0705';
  x.fillRect(0, 0, 512, 128);
  x.fillStyle = '#ffb347';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  let size = 62;
  x.font = `800 ${size}px 'Avenir Next Condensed', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif`;
  const m = x.measureText(NAME.toUpperCase()).width;
  if (m > 460) { size *= 460 / m; x.font = x.font.replace(/\d+(\.\d+)?px/, `${size.toFixed(1)}px`); }
  x.shadowColor = 'rgba(255,150,40,0.9)';
  x.shadowBlur = 10;
  x.fillText(NAME.toUpperCase(), 256, 66);
  return c;
}

function cordTile() {
  const c = cv(256, 256);
  const x = c.getContext('2d');
  x.strokeStyle = 'rgba(20,20,22,1)';
  x.lineWidth = 4;
  for (let i = 0; i < 8; i++) {
    const p = i * 32 + 16;
    x.beginPath(); x.moveTo(p, 0); x.lineTo(p, 256); x.stroke();
    x.beginPath(); x.moveTo(0, p); x.lineTo(256, p); x.stroke();
  }
  return c;
}

// ---------------------------------------------------------------------------------------------
// The net: a diamond mesh of cords hanging from the rim's hooks (the shape net.js simulates), as
// flat ribbons, one static piece the pose squeezes and swings.

function netGeometry(geo, hooks) {
  const NC = hooks.length, NR = 7;
  const hookZ = hooks[0][2];
  const len = geo.rimZ - geo.netLen - hookZ;
  const a0 = Math.atan2(hooks[0][1] - geo.rimY, hooks[0][0]);
  const knot = (k, c) => {
    if (k === 0) { const h = hooks[((c % NC) + NC) % NC]; return [h[0], h[1], h[2]]; }
    const t = k / (NR - 1);
    const rr = geo.rimR * (1 - 0.4 * Math.pow(t, 1.15) + 0.04 * Math.sin(t * Math.PI));
    const a = a0 + ((c + 0.5 * (k % 2)) / NC) * Math.PI * 2;
    return [Math.cos(a) * rr, geo.rimY + Math.sin(a) * rr, hookZ + len * t];
  };
  const pos = [], nrm = [], uv = [], idx = [];
  const hw = 0.0017;
  const cord = (A, B) => {
    const d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
    const mid = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2 - geo.rimY, 0];
    const rl = Math.hypot(mid[0], mid[1]) || 1;
    const rad = [mid[0] / rl, mid[1] / rl, 0];
    // side = d x radial (horizontal, along the ring)
    let s = [d[1] * rad[2] - d[2] * rad[1], d[2] * rad[0] - d[0] * rad[2], d[0] * rad[1] - d[1] * rad[0]];
    const sl = Math.hypot(s[0], s[1], s[2]) || 1;
    s = [(s[0] / sl) * hw, (s[1] / sl) * hw, (s[2] / sl) * hw];
    const base = pos.length / 3;
    for (const [P, sg] of [[A, -1], [A, 1], [B, -1], [B, 1]]) {
      pos.push(P[0] + s[0] * sg, P[1] + s[1] * sg, P[2] + s[2] * sg);
      nrm.push(rad[0], rad[1], 0);
      uv.push(0, 0);
    }
    idx.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
  };
  for (let k = 0; k < NR - 1; k++) {
    for (let c = 0; c < NC; c++) {
      const odd = k % 2;
      const cs = odd ? [c, c + 1] : [c - 1, c];
      for (const c2 of cs) cord(knot(k, c), knot(k + 1, c2));
    }
  }
  for (let c = 0; c < NC; c++) cord(knot(NR - 1, c), knot(NR - 1, c + 1));
  return { position: new Float32Array(pos), normal: new Float32Array(nrm), uv: new Float32Array(uv), index: new Uint32Array(idx) };
}

// ---------------------------------------------------------------------------------------------
// The recorded shot: all four balls, from the sim

function quatStep(q, wx, wy, wz, dt) {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const h = 0.5 * dt;
  q[0] = x + h * (wx * w + wy * z - wz * y);
  q[1] = y + h * (wy * w + wz * x - wx * z);
  q[2] = z + h * (wz * w + wx * y - wy * x);
  q[3] = w + h * (-wx * x - wy * y - wz * z);
  const n = 1 / Math.hypot(q[0], q[1], q[2], q[3]);
  q[0] *= n; q[1] *= n; q[2] *= n; q[3] *= n;
}

function recordShot() {
  const sim = createSim(TUNING);
  sim.reset();
  sim.openGate();
  for (let i = 0; i < 120 * 5; i++) sim.step();
  const geo = sim.geo;
  const nb = sim.balls.length;
  const start = sim.balls.map((b) => [b.x, b.y, b.z]);
  sim.grab(0);
  sim.shoot(0, launch(SHOT, geo, TUNING));
  const stride = 2; // 60 samples a second
  const P = sim.balls.map(() => []), Q = sim.balls.map(() => []);
  const q = sim.balls.map(() => [0, 0, 0, 1]);
  let scoreT = -1, endT = -1, calm = 0;
  const maxTicks = 120 * 3.4;
  for (let t = 0; t <= maxTicks; t++) {
    if (t % stride === 0) {
      sim.balls.forEach((b, i) => { P[i].push(b.x, b.y, b.z); Q[i].push(q[i][0], q[i][1], q[i][2], q[i][3]); });
    }
    const b0 = sim.balls[0];
    if (scoreT < 0 && t > 20 && b0.z < geo.rimZ && Math.abs(b0.x) < geo.rimR && Math.abs(b0.y - geo.rimY) < geo.rimR) scoreT = t / 120;
    if (t > 200 && endT < 0) {
      const sp = Math.hypot(b0.vx, b0.vy, b0.vz);
      calm = sp < 0.04 ? calm + 1 : 0;
      if (calm > 12) endT = t / 120;
    }
    if (endT >= 0 && t / 120 > endT + 0.05) break;
    sim.step();
    sim.balls.forEach((b, i) => quatStep(q[i], b.wx, b.wy, b.wz, 1 / 120));
  }
  const n = P[0].length / 3;
  return {
    nb, n, dt: stride / 120, start, dur: (n - 1) * (stride / 120),
    p: P.map((a) => new Float32Array(a)), q: Q.map((a) => new Float32Array(a)),
    scoreT: scoreT < 0 ? 1 : scoreT, geo,
  };
}

// ---------------------------------------------------------------------------------------------

/**
 * @param {{ noTextures?: boolean }} [opts]
 */
export function build(opts = {}) {
  const T = !opts.noTextures && hasDoc();
  const geo = machineGeometry();
  const machine = buildMachine(geo);
  const led = ledLayout(geo);
  const r = geo.ballR;
  const W = geo.halfW;
  const yBack = geo.backY;

  // bulbs in chase order
  const ks = machine.bulbs.map((b) => b.k).sort((a, b) => a - b);
  let dmin = 1;
  for (let i = 1; i < ks.length; i++) dmin = Math.min(dmin, ks[i] - ks[i - 1]);
  const loopN = Math.round(1 / dmin);

  const g0 = split(machine.cabinet, (mat, p) => {
    switch (mat) {
      case MAT.TRAY: return 'tray';
      case MAT.RAMP: return 'ramp';
      case MAT.PAINT: return 'paint';
      case MAT.FRONT: return 'paint';
      case MAT.BOARD: return 'board';
      case MAT.DARK: return 'dark';
      case MAT.STEEL: return p > 2.5 ? 'steelDark' : p > 1.5 ? 'steelBlack' : 'steel';
      case MAT.RIM: return 'rim';
      case MAT.LED: return p > 0.5 ? 'ledLamp' : 'led';
      case MAT.VINYL: return 'vinyl';
      case MAT.BULB: return ['bulbA', 'bulbB', 'bulbC'][Math.round(p * loopN) % 3];
      case MAT.PANEL: return 'panel';
      case MAT.MARQUEE: return 'marquee';
      case MAT.WORN: return 'worn';
      case MAT.DISPLAY: return 'display';
      case MAT.BUTTON: return p > 2.5 ? 'steelBlack' : p > 1.5 ? 'btnChange' : 'btnPlay';
      default: return null;
    }
  });

  // uv rewrites for the painted pieces
  const flipV = (g) => { for (let v = 0; v < g.uv.length / 2; v++) g.uv[v * 2 + 1] = 1 - g.uv[v * 2 + 1]; };
  flipV(g0.board); flipV(g0.panel); flipV(g0.marquee); flipV(g0.display);
  for (let v = 0; v < g0.tray.uv.length / 2; v++) { g0.tray.uv[v * 2] /= 0.088; g0.tray.uv[v * 2 + 1] /= 0.088; }
  {
    const rampLen = Math.hypot(geo.rampEndY - geo.trayLen, geo.rampTopZ);
    const g = g0.ramp;
    for (let v = 0; v < g.uv.length / 2; v++) { g.uv[v * 2] = (g.uv[v * 2] + W) / (2 * W); g.uv[v * 2 + 1] = 1 - g.uv[v * 2 + 1] / rampLen; }
  }
  {
    const g = g0.led;
    for (let v = 0; v < g.uv.length / 2; v++) { g.uv[v * 2] = (g.uv[v * 2] + W) / (2 * W); g.uv[v * 2 + 1] = 1 - (g.uv[v * 2 + 1] - led.z0) / (led.z1 - led.z0); }
  }

  // the cage's side netting (the roof is left out: it would hide the throw)
  {
    const n = machine.netting;
    const o = { position: n.position.slice(0, 48), normal: n.normal.slice(0, 48), uv: new Float32Array(32), index: new Uint32Array(24) };
    for (let q = 0; q < 4; q++) o.index.set([q * 4, q * 4 + 1, q * 4 + 2, q * 4 + 2, q * 4 + 1, q * 4 + 3], q * 6);
    for (let v = 0; v < 16; v++) { o.uv[v * 2] = n.uv[v * 2] * 5; o.uv[v * 2 + 1] = n.uv[v * 2 + 1] * 5; }
    g0.cage = o;
  }

  // the score digits laid over the LED panel (two states) and the net
  const wy = yBack - 0.0012;
  const cw = 0.56 * led.h;
  const x0 = led.score.x, x1 = led.score.x + 3 * cw;
  const zA = led.zc - led.h / 2, zB = led.zc + led.h / 2;
  for (let s = 0; s < 2; s++) {
    g0['score' + s] = {
      position: new Float32Array([x0, wy, zA, x1, wy, zA, x0, wy, zB, x1, wy, zB]),
      normal: new Float32Array([0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]),
      uv: new Float32Array([0, (s + 1) / 2, 1, (s + 1) / 2, 0, s / 2, 1, s / 2]),
      index: new Uint32Array([0, 1, 2, 2, 1, 3]),
    };
  }
  g0.net = netGeometry(geo, machine.hooks);

  // ---- the balls ----
  const ballG = (() => {
    const prof = [];
    for (let i = 0; i <= 16; i++) { const t = -Math.PI / 2 + (i / 16) * Math.PI; prof.push([Math.max(1e-5, r * Math.cos(t)), r * Math.sin(t)]); }
    const g = latheGeometry(prof, 32);
    for (let v = 0; v < g.position.length / 3; v++) g.uv[v * 2 + 1] = 0.5 - Math.asin(Math.max(-1, Math.min(1, g.position[v * 3 + 2] / r))) / Math.PI;
    return bare(g);
  })();

  // ---- materials ----
  const paint = TEAM.paint, vinyl = TEAM.vinyl;
  const materials = {
    tray: { color: [1, 1, 1], map: T ? studTile() : null, repeat: true, rough: 0.55 },
    ramp: { color: [1, 1, 1], map: T ? plankMap() : null, rough: 0.35, coat: 0.5 },
    paint: { color: paint.slice(), rough: 0.3, coat: 0.7 },
    board: { color: [1, 1, 1], map: T ? paintBoard(geo) : null, rough: 0.2, coat: 0.6 },
    dark: { color: [0.03, 0.03, 0.035], rough: 0.6, twoSided: true },
    steel: { color: [0.78, 0.79, 0.82], metal: 1, rough: 0.28 },
    steelDark: { color: [0.32, 0.32, 0.35], metal: 1, rough: 0.45 },
    steelBlack: { color: [0.03, 0.03, 0.035], rough: 0.5 },
    rim: { color: [0.95, 0.34, 0.06], rough: 0.35, coat: 0.5 },
    led: { color: [1, 1, 1], map: null, rough: 0.12, emissive: [2.4, 2.4, 2.4], emissiveMap: null },
    ledLamp: { color: [0.05, 0.02, 0.02], rough: 0.4, emissive: [1.4, 0.25, 0.08] },
    scoreDigits: { color: [1, 0.2, 0.1], map: null, cutout: true, rough: 0.4, emissive: lin(TEAM.led).map((v) => v * 4), emissiveMap: null, shadow: false },
    vinyl: { color: vinyl.slice(), rough: 0.5, coat: 0.2 },
    bulbA: { color: [0.8, 0.7, 0.5], rough: 0.15, emissive: [3.2, 2.2, 0.9] },
    bulbB: { color: [0.8, 0.7, 0.5], rough: 0.15, emissive: [3.2, 2.2, 0.9] },
    bulbC: { color: [0.8, 0.7, 0.5], rough: 0.15, emissive: [3.2, 2.2, 0.9] },
    panel: { color: [1, 1, 1], map: T ? signMap(geo, 'panel', TEAM) : null, rough: 0.4, coat: 0.5 },
    marquee: { color: [1, 1, 1], map: null, rough: 0.3, coat: 0.5, emissive: [0.32, 0.32, 0.32], emissiveMap: null },
    worn: { color: [0.58, 0.59, 0.62], metal: 1, rough: 0.4 },
    display: { color: [0.02, 0.02, 0.022], map: null, rough: 0.12, emissive: [1.1, 1.1, 1.1], emissiveMap: null },
    btnPlay: { color: [0.78, 0.38, 0.05], rough: 0.3, coat: 0.4, emissive: [0.8, 0.28, 0.02] },
    btnChange: { color: [0.45, 0.45, 0.43], rough: 0.35, coat: 0.3 },
    cage: { color: [0.1, 0.1, 0.11], map: T ? cordTile() : null, repeat: true, blend: true, opacity: 0.2, twoSided: true, rough: 0.9, shadow: false },
    net: { color: [0.92, 0.92, 0.88], rough: 0.9, twoSided: true },
    ball: { color: [1, 1, 1], map: T ? ballMap() : null, rough: 0.6, coat: 0.1 },
  };
  if (T) {
    const lm = ledMaps(geo, led);
    materials.led.map = lm.color;
    materials.led.emissiveMap = lm.emissive;
    const sm = scoreMap(led);
    materials.scoreDigits.map = sm.canvas;
    materials.scoreDigits.emissiveMap = sm.canvas;
    const mq = signMap(geo, 'marquee', TEAM);
    materials.marquee.map = mq;
    materials.marquee.emissiveMap = mq;
    const dp = displayMap();
    materials.display.map = dp;
    materials.display.emissiveMap = dp;
  }

  // ---- the recorded shot ----
  const rec = recordShot();
  const TH = POP + LIFT; // the throw begins here
  const tEnd = TH + rec.dur;
  const loop = Math.ceil((tEnd + BLEND + 0.1) * 20) / 20;
  const scoreAt = TH + rec.scoreT;
  const rest = scoreAt + 0.08;

  // ---- the parts ----
  const parts = [];
  const matOf = { score0: 'scoreDigits', score1: 'scoreDigits' };
  const nodeOf = { score0: 'score0', score1: 'score1', net: 'net' };
  for (const key of Object.keys(g0)) {
    const mat = matOf[key] || key;
    if (!materials[mat]) throw new Error('hoops: no material ' + mat);
    parts.push({ geometry: transformGeometry(bare(g0[key]), M), material: mat, node: nodeOf[key], dynamic: false });
  }
  for (let i = 0; i < rec.nb; i++) parts.push({ geometry: ballG, material: 'ball', node: 'ball' + i, dynamic: false });

  // ---- bounds and frames ----
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) {
    if (p.node && p.node.startsWith('ball')) continue;
    const a = p.geometry.position;
    for (let i = 0; i < a.length; i += 3) for (let k = 0; k < 3; k++) { if (a[i + k] < mn[k]) mn[k] = a[i + k]; if (a[i + k] > mx[k]) mx[k] = a[i + k]; }
  }
  const bounds = { min: mn.map((v) => v - 0.002), max: mx.map((v) => v + 0.002) };
  for (let b = 0; b < rec.nb; b++) {
    for (let i = 0; i < rec.n; i++) {
      const e = [rec.p[b][i * 3], rec.p[b][i * 3 + 2] - FLOOR, CY - rec.p[b][i * 3 + 1]];
      for (let k = 0; k < 3; k++) { bounds.min[k] = Math.min(bounds.min[k], e[k] - r); bounds.max[k] = Math.max(bounds.max[k], e[k] + r); }
    }
  }
  const half = Math.hypot(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]) / 2;
  const mid = bounds.min.map((v, k) => (v + bounds.max[k]) / 2);
  const frames = {
    whole: { target: [mid[0], mid[1] - 0.05, mid[2]], radius: half * 0.98, yaw: 0.55, pitch: 0.3 },
    play: { target: [0, geo.rimZ - FLOOR - 0.22, CY - 0.45], radius: 0.95, yaw: 0.4, pitch: 0.3 },
  };

  // ---- pose ----
  const rimC = [0, geo.rimZ - FLOOR, CY - geo.rimY]; // the rim's centre, model space
  const chase = 24 / loop;
  const sm = (a) => (a <= 0 ? 0 : a >= 1 ? 1 : a * a * (3 - 2 * a));

  function setBall(m, b, t) {
    const p = rec.p[b], q = rec.q[b];
    let px, py, pz, qx, qy, qz, qw, s = 1;
    const tau = t - TH;
    if (b === 0 && tau < 0) {
      // popped at its resting place, then carried up to the hand
      const a = Math.min(1, t / POP);
      s = a * a * (3 - 2 * a);
      const k = sm((t - POP) / LIFT);
      const hand = [SHOT.x, SHOT.y, geo.handZ];
      const st = rec.start[0];
      px = st[0] + (hand[0] - st[0]) * k;
      py = st[1] + (hand[1] - st[1]) * k;
      pz = st[2] + (hand[2] - st[2]) * k + 0.1 * Math.sin(k * Math.PI);
      qx = qy = qz = 0; qw = 1;
    } else {
      const fi = Math.min(Math.max(tau, 0), rec.dur) / rec.dt;
      const i0 = Math.min(Math.floor(fi), rec.n - 1), i1 = Math.min(i0 + 1, rec.n - 1), f = fi - i0;
      px = p[i0 * 3] + (p[i1 * 3] - p[i0 * 3]) * f;
      py = p[i0 * 3 + 1] + (p[i1 * 3 + 1] - p[i0 * 3 + 1]) * f;
      pz = p[i0 * 3 + 2] + (p[i1 * 3 + 2] - p[i0 * 3 + 2]) * f;
      qx = q[i0 * 4]; qy = q[i0 * 4 + 1]; qz = q[i0 * 4 + 2]; qw = q[i0 * 4 + 3];
      const dot = qx * q[i1 * 4] + qy * q[i1 * 4 + 1] + qz * q[i1 * 4 + 2] + qw * q[i1 * 4 + 3];
      const sg = dot < 0 ? -1 : 1;
      qx += (sg * q[i1 * 4] - qx) * f; qy += (sg * q[i1 * 4 + 1] - qy) * f; qz += (sg * q[i1 * 4 + 2] - qz) * f; qw += (sg * q[i1 * 4 + 3] - qw) * f;
      const nl = 1 / Math.hypot(qx, qy, qz, qw);
      qx *= nl; qy *= nl; qz *= nl; qw *= nl;
      // the end: every ball eases back to where it began (the shot ball shrinks away and pops again)
      const e = sm((t - tEnd) / BLEND);
      if (e > 0) {
        if (b === 0) s = 1 - e;
        else {
          const st = rec.start[b];
          px += (st[0] - px) * e; py += (st[1] - py) * e; pz += (st[2] - pz) * e;
        }
      }
    }
    if (s < 0.001) { m.fill(0); m[0] = m[5] = m[10] = ZERO; m[15] = 1; return; }
    const xx = qx * qx, yy = qy * qy, zz = qz * qz, xy = qx * qy, xz = qx * qz, yz = qy * qz, wx = qw * qx, wy = qw * qy, wz = qw * qz;
    const r0x = 1 - 2 * (yy + zz), r0y = 2 * (xy + wz), r0z = 2 * (xz - wy);
    const r1x = 2 * (xy - wz), r1y = 1 - 2 * (xx + zz), r1z = 2 * (yz + wx);
    const r2x = 2 * (xz + wy), r2y = 2 * (yz - wx), r2z = 1 - 2 * (xx + yy);
    m[0] = r0x * s; m[1] = r0z * s; m[2] = -r0y * s; m[3] = 0;
    m[4] = r1x * s; m[5] = r1z * s; m[6] = -r1y * s; m[7] = 0;
    m[8] = r2x * s; m[9] = r2z * s; m[10] = -r2y * s; m[11] = 0;
    m[12] = px; m[13] = pz - FLOOR; m[14] = CY - py; m[15] = 1;
  }

  const show = (m, on) => { m.fill(0); const v = on ? 1 : ZERO; m[0] = m[5] = m[10] = v; m[15] = 1; };

  function pose(t, out) {
    t = ((t % loop) + loop) % loop;
    for (let b = 0; b < rec.nb; b++) setBall(out.node('ball' + b), b, t);
    // the net: kicked as the ball goes through, then it swings and settles
    const a = t - scoreAt + 0.08;
    let sx = 1, sy = 1;
    if (a > 0) {
      const env = a < 0.28 ? a / 0.28 : Math.exp(-(a - 0.28) * 3.2);
      const wob = Math.sin(a * 26) * Math.exp(-a * 3.5);
      sx = 1 + 0.2 * env + 0.05 * wob;
      sy = 1 - 0.07 * env + 0.03 * wob;
    }
    const n = out.node('net');
    n.fill(0);
    n[0] = sx; n[5] = sy; n[10] = sx; n[15] = 1;
    n[12] = rimC[0] * (1 - sx); n[13] = rimC[1] * (1 - sy); n[14] = rimC[2] * (1 - sx);
    // the score: 00 until the basket, then 02, blinking
    const after = t - scoreAt;
    const lit = t < tEnd + 0.1;
    show(out.node('score0'), after < 0 || !lit);
    show(out.node('score1'), after >= 0 && lit);
    const blink = after >= 0 && after < 1.0 ? (Math.floor(after * 7) % 2 ? 0.25 : 1.6) : 1;
    out.glow('scoreDigits', blink);
    const step = Math.floor(t * chase) % 3;
    out.glow('bulbA', step === 0 ? 1 : 0.18);
    out.glow('bulbB', step === 1 ? 1 : 0.18);
    out.glow('bulbC', step === 2 ? 1 : 0.18);
  }

  return { id: 'hoops', bounds, frames, materials, parts, loop, rest, pose };
}
