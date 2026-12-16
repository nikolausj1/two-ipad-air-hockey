// The miniature of the roll-and-drop machine (the machine of games/skee3d), for the games
// page. Not a new machine: the game's own `buildMachine(geo)` mesh is built, split by its material
// ids into parts with one standard material each, and moved from the game's frame (z up, y up the
// lane) into the kit's model space (Y up, the player's end toward +Z, the floor at y = 0, centred).
// The room, the carpet and the neighbours are left out. The textures are the game's own painters
// (lane, board, hood sign) scaled to the budget, plus a numeral atlas for the ring walls, a wooden
// ball, and the lit digits.
//
// The loop: a wooden ball waits in the hand, rolls up the runway and off the hop, lands on the
// board and drops in the 40 ring; its ring light flashes and the score reads 040; a second ball
// does the same in the 50 (090). Both paths are recorded once, at build time, from the game's own
// ball physics (games/skee3d/sim.js), so the ball moves as it does in the game.
//
// See docs/rec-room/CONTRACT-minis.md section 2.

import { transformGeometry, mergeGeometry, latheGeometry, canvas2d, rng } from '../../../../gl/kit.js';
import { geometry } from '../../../../games/skee3d/tuning.js';
import { createSim } from '../../../../games/skee3d/sim.js';
import { buildMachine, hoodLayout, paintLane, paintBoard, paintFace, MAT } from '../../../../games/skee3d/machine.js';
import { PAL, FONT, WOODS, hex } from '../../../../games/skee3d/theme.js';
import { NAME } from '../../../../games/alley/name.js';

// ---------------------------------------------------------------------------------------------
// Frame change: the game's (x right, y up the lane, z up, floor at floorZ) into model space
// (x right, Y up, +Z toward the player, floor at 0, centred along the machine).

const CY = 1.925; // half the machine's length, game y (front face -0.05, back 3.9)
const AUTO_LAUNCH = [3.35, 3.78]; // the roll speeds (m/s) the game's physics drops in the 40 and in the 50
const TS = 0.75; // the recorded path is played at this fraction of real time
const HOLD = 0.7; // a ball waits in the hand this long (pop in, then settle)
const POP = 0.28;

function frameMatrix(floorZ) {
  return new Float32Array([1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, -floorZ, CY, 1]);
}

const hasDoc = () => typeof document !== 'undefined';

// ---------------------------------------------------------------------------------------------
// Splitting the game's merged mesh by material id

/** Group a merged geometry's triangles by `keyOf(material, param)`; null drops them. Keeps `extra`. */
function split(g, keyOf, keepVertex) {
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
    const o = { position: new Float32Array(n * 3), normal: new Float32Array(n * 3), uv: new Float32Array(n * 2), param: new Float32Array(n), index: new Uint32Array(G.idx) };
    for (let k = 0; k < n; k++) {
      const v = G.verts[k];
      o.position.set(g.position.subarray(v * 3, v * 3 + 3), k * 3);
      o.normal.set(g.normal.subarray(v * 3, v * 3 + 3), k * 3);
      o.uv.set(g.uv.subarray(v * 2, v * 2 + 2), k * 2);
      o.param[k] = g.extra[v * es + 1];
    }
    out[key] = o;
  }
  void keepVertex;
  return out;
}

/** Per vertex: 1 when it belongs to a zinc sphere chosen to stay (every third one, in mesh order). */
function zincKeepers(g) {
  const es = g.extraSize || 2;
  const nv = g.position.length / 3;
  const par = new Int32Array(nv);
  for (let i = 0; i < nv; i++) par[i] = i;
  const find = (v) => { while (par[v] !== v) { par[v] = par[par[v]]; v = par[v]; } return v; };
  const isZ = (v) => g.extra[v * es] === MAT.STEEL && g.extra[v * es + 1] > 2.5;
  for (let i = 0; i < g.index.length; i += 3) {
    const a = g.index[i], b = g.index[i + 1], c = g.index[i + 2];
    if (!isZ(a)) continue;
    par[find(b)] = find(a);
    par[find(c)] = find(a);
  }
  const ids = new Map();
  const keep = new Uint8Array(nv);
  for (let v = 0; v < nv; v++) {
    if (!isZ(v)) continue;
    const root = find(v);
    if (!ids.has(root)) ids.set(root, ids.size);
    keep[v] = ids.get(root) % 3 === 0 ? 1 : 0;
  }
  return keep;
}

function plain(g, M) {
  const o = transformGeometry({ position: g.position, normal: g.normal, uv: g.uv, index: g.index }, M);
  return o;
}

// ---------------------------------------------------------------------------------------------
// Painted textures (browser only)

function cv(w, h) { return canvas2d(w, h); }

/** The runway: the game's carpet painter at half height, with the pale chevrons and the foul line the game's shader draws. */
function laneMap(geo) {
  const src = paintLane(geo);
  const w = 512, h = 1024;
  const c = cv(w, h);
  const x = c.getContext('2d');
  x.drawImage(src, 0, 0, w, h);
  const hy = geo.hop.y1;
  x.save();
  x.scale(w / (2 * geo.lane.halfW), h / hy);
  x.translate(geo.lane.halfW, 0);
  x.lineCap = 'butt';
  x.lineJoin = 'miter';
  x.strokeStyle = 'rgba(190,140,118,0.62)';
  x.lineWidth = 0.03;
  const yc = geo.hop.y0 - 0.36;
  for (let k = 0; k < 3; k++) {
    const y0 = yc + k * 0.1;
    x.beginPath();
    x.moveTo(-0.16, y0 - 0.075);
    x.lineTo(0, y0);
    x.lineTo(0.16, y0 - 0.075);
    x.stroke();
  }
  x.fillStyle = 'rgba(190,140,118,0.55)';
  x.fillRect(-geo.lane.halfW, geo.foulY - 0.0075, 2 * geo.lane.halfW, 0.015);
  x.restore();
  return c;
}

/** The board: the game's painter scaled to 770 x 1020, with a hole cut (alpha 0) at every ring's hole. */
function boardMap(geo) {
  const B = geo.board;
  const src = paintBoard(geo);
  const w = 770, pxm = w / B.width, h = Math.round(B.length * pxm);
  const c = cv(w, h);
  const x = c.getContext('2d');
  x.drawImage(src, 0, 0, w, h);
  x.globalCompositeOperation = 'destination-out';
  x.fillStyle = '#000';
  for (const q of geo.rings) {
    x.beginPath();
    x.arc((q.hole.c[0] + B.width / 2) * pxm, h - q.hole.c[1] * pxm, q.hole.R * pxm, 0, Math.PI * 2);
    x.fill();
  }
  return c;
}

const ROW_H = 140;
const ATLAS_W = 256;

/** The ring walls' cream enamel with the numerals: seven rows (10 20 30 40 50 100, then plain), 256 wide. */
function numberAtlas() {
  const rows = [10, 20, 30, 40, 50, 100, 0];
  const c = cv(ATLAS_W, ROW_H * rows.length);
  const x = c.getContext('2d');
  const R = rng(5);
  rows.forEach((n, i) => {
    const y0 = i * ROW_H;
    x.fillStyle = PAL.cream;
    x.fillRect(0, y0, ATLAS_W, ROW_H);
    // mottle and grime at the foot (the bottom of the cell is the wall's foot)
    for (let k = 0; k < 40; k++) {
      const gx = R() * ATLAS_W, gy = y0 + R() * ROW_H, gr = 6 + R() * 22;
      const g = x.createRadialGradient(gx, gy, 0, gx, gy, gr);
      g.addColorStop(0, R() < 0.5 ? 'rgba(120,96,60,0.10)' : 'rgba(255,250,235,0.10)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g;
      x.fillRect(gx - gr, gy - gr, 2 * gr, 2 * gr);
    }
    const foot = x.createLinearGradient(0, y0 + ROW_H, 0, y0 + ROW_H * 0.55);
    foot.addColorStop(0, 'rgba(60,42,22,0.55)');
    foot.addColorStop(1, 'rgba(60,42,22,0)');
    x.fillStyle = foot;
    x.fillRect(0, y0 + ROW_H * 0.55, ATLAS_W, ROW_H * 0.45);
    if (n) {
      x.fillStyle = '#17130f';
      x.textAlign = 'center';
      x.textBaseline = 'middle';
      let size = n === 100 ? 118 : 128;
      x.font = `900 ${size}px 'Avenir Next Condensed', 'DIN Condensed', 'Futura', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif`;
      const m = x.measureText(String(n)).width;
      if (m > ATLAS_W * 0.92) { size *= (ATLAS_W * 0.92) / m; x.font = x.font.replace(/\d+(\.\d+)?px/, `${size.toFixed(1)}px`); }
      x.globalAlpha = 0.93;
      x.fillText(String(n), ATLAS_W / 2, y0 + ROW_H * 0.52);
      x.globalAlpha = 1;
    }
    // a few chips of dark undercoat
    for (let k = 0; k < 14; k++) {
      x.fillStyle = `rgba(25,20,14,${0.3 + R() * 0.4})`;
      x.fillRect(R() * ATLAS_W, y0 + R() * ROW_H, 1 + R() * 3, 1 + R() * 2);
    }
  });
  return c;
}

/** Worn enamel that tiles every metre (yellow rails, red sides): flecks, scuffs, chips to the primer. */
function enamelTile(base, seed, size = 384) {
  const R = rng(seed);
  const c = cv(size, size);
  const x = c.getContext('2d');
  x.fillStyle = base;
  x.fillRect(0, 0, size, size);
  const wrap = (fn) => { for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size]) { x.save(); x.translate(dx, dy); fn(); x.restore(); } };
  for (let i = 0; i < 120; i++) {
    const px = R() * size, py = R() * size, r = 10 + R() * 38;
    const dark = R() < 0.55;
    wrap(() => {
      const g = x.createRadialGradient(px, py, 0, px, py, r);
      g.addColorStop(0, dark ? `rgba(30,18,6,${0.03 + R() * 0.06})` : `rgba(255,236,190,${0.025 + R() * 0.04})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g;
      x.fillRect(px - r, py - r, 2 * r, 2 * r);
    });
  }
  for (let i = 0; i < 70; i++) {
    const px = R() * size, py = R() * size, len = 8 + R() * 50, a = R() * Math.PI;
    wrap(() => {
      x.strokeStyle = R() < 0.6 ? 'rgba(235,225,200,0.16)' : 'rgba(20,14,8,0.22)';
      x.lineWidth = 0.7 + R() * 1.2;
      x.beginPath();
      x.moveTo(px, py);
      x.lineTo(px + Math.cos(a) * len, py + Math.sin(a) * len);
      x.stroke();
    });
  }
  for (let i = 0; i < 90; i++) {
    const px = R() * size, py = R() * size;
    wrap(() => {
      x.fillStyle = R() < 0.35 ? 'rgba(22,16,10,0.75)' : 'rgba(150,152,150,0.5)';
      x.fillRect(px, py, 1 + R() * 3, 1 + R() * 2);
    });
  }
  return c;
}

/** Netting: a square cord mesh, tiling every 0.2 m (eight cells). */
function netTile() {
  const c = cv(256, 256);
  const x = c.getContext('2d');
  x.clearRect(0, 0, 256, 256);
  x.strokeStyle = 'rgba(40,42,44,1)';
  x.lineWidth = 5;
  for (let i = 0; i < 8; i++) {
    const p = i * 32 + 16;
    x.beginPath(); x.moveTo(p, 0); x.lineTo(p, 256); x.stroke();
    x.beginPath(); x.moveTo(0, p); x.lineTo(256, p); x.stroke();
  }
  return c;
}

/** A turned wooden ball under old lacquer: curving growth lines, a cream band round it. 256 x 128 (u round, v pole to pole). */
function ballMap(wood, seed) {
  const W = WOODS[wood % WOODS.length];
  const R = rng(seed);
  const w = 256, h = 128;
  const c = cv(w, h);
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, W.base);
  g.addColorStop(0.5, W.light);
  g.addColorStop(1, W.base);
  x.fillStyle = g;
  x.fillRect(0, 0, w, h);
  const k0 = 1 + Math.round(R() * 2);
  for (let i = 0; i < 16; i++) {
    const v0 = (i + R() * 0.8) * (h / 14) - 6;
    const k = k0 + (i % 2);
    const ph = R() * 6.28, amp = 4 + R() * 10 + W.burl * 2;
    x.strokeStyle = `rgba(${i % 3 === 0 ? '30,12,4' : '70,36,12'},${0.16 + R() * 0.22})`;
    x.lineWidth = 0.8 + R() * 2.4;
    x.beginPath();
    for (let u = 0; u <= w; u += 4) {
      const y = v0 + amp * Math.sin((u / w) * Math.PI * 2 * k + ph) + 0.6 * Math.sin(u * 0.31 + i);
      if (u === 0) x.moveTo(u, y); else x.lineTo(u, y);
    }
    x.stroke();
  }
  // the painted band: a great circle tilted off the poles is a sine in this map
  const tilt = 1.08, u0 = R() * w;
  const band = (lw, col) => {
    x.strokeStyle = col;
    x.lineWidth = lw;
    x.beginPath();
    for (let u = 0; u <= w; u += 2) {
      const lat = Math.atan(Math.tan(tilt) * Math.cos(((u - u0) / w) * Math.PI * 2));
      const y = h / 2 - (lat / Math.PI) * h;
      if (u === 0) x.moveTo(u, y); else x.lineTo(u, y);
    }
    x.stroke();
  };
  band(19, 'rgba(10,6,4,0.8)');
  band(14, '#d9cfb4');
  return c;
}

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
const SEGS = [63, 6, 91, 79, 102, 109, 125, 7, 127, 111, 0];

/** The sign's glass scaled to 1024 wide, the unlit ghost digits in its windows; the second canvas is what lights it. */
function faceMaps(geo, HL) {
  const [fc, gc] = paintFace(geo);
  const w = 1024, h = Math.round((w * fc.height) / fc.width);
  const col = cv(w, h);
  const cx = col.getContext('2d');
  cx.drawImage(fc, 0, 0, w, h);
  // the ghosts: an unlit 8 in each window cell
  const cells = [[HL.score, 3], [HL.balls, 1]];
  for (const [win, n] of cells) {
    const wx = win.u0 * w, ww = (win.u1 - win.u0) * w, wy = win.v0 * h, wh = (win.v1 - win.v0) * h;
    const dh = wh * 0.8, pitch = ww / n;
    for (let i = 0; i < n; i++) sevenSeg(cx, 127, wx + (i + 0.5) * pitch, wy + wh * 0.1, dh, 'rgba(60,14,44,0.9)');
  }
  const em = cv(w, h);
  const ex = em.getContext('2d');
  ex.drawImage(fc, 0, 0, w, h);
  ex.globalCompositeOperation = 'multiply';
  ex.drawImage(gc, 0, 0, w, h);
  return { color: col, emissive: em };
}

/** Four rows of lit pink digits (the score's 000, 040, 090 and the balls' 9), 3 cells of 128 x 164 each, on transparency. */
const DIG_CELL = [128, 164];
function digitsMap() {
  const c = cv(DIG_CELL[0] * 3, DIG_CELL[1] * 4);
  const x = c.getContext('2d');
  const rows = [[0, 0, 0], [0, 4, 0], [0, 9, 0], [-1, 9, -1]];
  rows.forEach((row, ri) => {
    row.forEach((d, i) => {
      if (d < 0) return;
      const dh = DIG_CELL[1] * 0.8;
      sevenSeg(x, SEGS[d], DIG_CELL[0] * (i + 0.5), ri * DIG_CELL[1] + DIG_CELL[1] * 0.1, dh, '#ff3a9c');
    });
  });
  // the score's three digits are never blank: "0" in the tens place of 000/040/090 are zeros, the
  // hundreds are blank in 040 and 090 (as the machine shows a score)
  x.clearRect(0, 1 * DIG_CELL[1], DIG_CELL[0], DIG_CELL[1]);
  x.clearRect(0, 2 * DIG_CELL[1], DIG_CELL[0], DIG_CELL[1]);
  return c;
}

/** The result window: amber neon on smoked glass. */
function displayMap() {
  const c = cv(512, 128);
  const x = c.getContext('2d');
  x.fillStyle = '#0a0705';
  x.fillRect(0, 0, 512, 128);
  x.fillStyle = '#ffb347';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  let size = 70;
  x.font = `800 ${size}px ${FONT.plate}`;
  x.letterSpacing = '6px';
  const m = x.measureText(NAME.toUpperCase()).width;
  if (m > 460) { size *= 460 / m; x.font = `800 ${size.toFixed(1)}px ${FONT.plate}`; }
  x.shadowColor = 'rgba(255,150,40,0.9)';
  x.shadowBlur = 12;
  x.fillText(NAME.toUpperCase(), 256, 66);
  x.letterSpacing = '0px';
  return c;
}

// ---------------------------------------------------------------------------------------------
// The two recorded balls

function recordPath(geo, speed, seed) {
  const sim = createSim({ geo, seed });
  sim.roll({ pos: [0, geo.hand[1]], vel: [0, speed, 0] });
  const o = { p: [0, 0, 0], q: [0, 0, 0, 1] };
  const dt = 1 / 120;
  const P = [], Q = [];
  let dropT = -1;
  for (let i = 0; i < 120 * 6; i++) {
    sim.step(dt);
    sim.drawPose(o);
    P.push(o.p[0], o.p[1], o.p[2]);
    Q.push(o.q[0], o.q[1], o.q[2], o.q[3]);
    if (dropT < 0 && geo.toBoard(o.p)[2] < 0.002) dropT = i * dt;
    if (sim.settled) break;
  }
  const n = P.length / 3;
  return { n, dt, p: new Float32Array(P), q: new Float32Array(Q), dur: (n - 1) * dt, dropT: dropT < 0 ? (n - 1) * dt : dropT };
}

// ---------------------------------------------------------------------------------------------

/**
 * @param {{ noTextures?: boolean }} [opts]
 */
export function build(opts = {}) {
  const textures = !opts.noTextures && hasDoc();
  const geo = geometry();
  const M = frameMatrix(geo.floorZ);
  const machine = buildMachine(geo);
  const HL = hoodLayout(geo);
  const r = geo.ballR;
  const hy = geo.hood.min[1];

  // ---- split the game's solid mesh ----
  const sock0 = hy - 0.01, sock1 = hy + 0.02;
  // zinc rivets and screws are many tiny spheres: find each one (a connected piece) and keep one in three
  const zinc = zincKeepers(machine.solid);
  const parts0 = split(machine.solid, (mat, p, a, b, c) => {
    const pos = machine.solid.position;
    switch (mat) {
      case MAT.LANE: return 'lane';
      case MAT.YELLOW: return 'yellow';
      case MAT.RED: return 'red';
      case MAT.FRONT: return 'front';
      case MAT.RING: return p > 6.5 ? 'ringPlain' : 'ring';
      case MAT.TRIM: return p > 2.5 && p < 3.5 ? 'trim40' : p > 3.5 && p < 4.5 ? 'trim50' : 'trim';
      case MAT.THROAT: return 'throat';
      case MAT.STEEL: {
        if (p > 0.5 && p < 1.5) {
          // the lamp sockets under the bulbs: a third of the mesh and never seen
          const ys = [pos[a * 3 + 1], pos[b * 3 + 1], pos[c * 3 + 1]];
          if (Math.min(...ys) > sock0 && Math.max(...ys) < sock1) return null;
          return 'steelDark';
        }
        if (p > 2.5) {
          // zinc rivets and screws: every third one
          return zinc[a] ? 'steelDark' : null;
        }
        return p > 1.5 ? 'steelBlack' : 'steel';
      }
      case MAT.WORN: return 'worn';
      case MAT.HOOD: return 'hood';
      case MAT.BULB: return ['bulbA', 'bulbB', 'bulbC'][Math.floor(p * machine.nBulbs + 0.5) % 3];
      case MAT.DISPLAY: return 'display';
      case MAT.BUTTON: return p > 2.5 ? 'steelBlack' : p > 1.5 ? 'btnLeave' : 'btnPlay';
      case MAT.DARK: return 'dark';
      case MAT.WOOD: return 'wood';
      case MAT.LAMP: return 'lamp';
      case MAT.PLASTIC: return p > 0.5 && p < 1.5 ? 'plasticRed' : null;
      default: return null;
    }
  });

  // ring walls: uv into the numeral atlas (the game's shader places the numeral by angle round the ring)
  const nRows = 7;
  const tb = geo.board.tilt, sth = Math.sin(tb), cth = Math.cos(tb);
  if (parts0.ring) {
    const g = parts0.ring;
    const nv = g.position.length / 3;
    const tmp = [0, 0, 0];
    for (let v = 0; v < nv; v++) {
      const ri = Math.round(g.param[v]);
      const q = geo.rings[ri];
      geo.toBoard([g.position[v * 3], g.position[v * 3 + 1], g.position[v * 3 + 2]], tmp);
      const rdx = tmp[0] - q.c[0], rdy = tmp[1] - q.c[1], hh = tmp[2];
      const ang = Math.atan2(rdy, rdx);
      const nx = g.normal[v * 3], ny = g.normal[v * 3 + 1], nz = g.normal[v * 3 + 2];
      const nbx = nx, nby = ny * cth + nz * sth, nbz = -ny * sth + nz * cth;
      const rl = Math.hypot(rdx, rdy) + 1e-5;
      const radial = (nbx * rdx + nby * rdy) / rl;
      const row = Math.min(ri, 5);
      const numW = row === 5 ? 0.125 : 0.11;
      const hs = numW / (2 * q.R);
      let t = 0;
      if (radial > 0.75 && Math.abs(nbz) < 0.6) t = (ang + Math.PI / 2) / (2 * hs) + 0.5;
      else if (radial < -0.75 && ri >= 2 && ri < 5 && Math.abs(nbz) < 0.6) t = 0.5 - (ang - Math.PI / 2) / (2 * hs);
      t = Math.min(1, Math.max(0, t));
      const hn = Math.min(1, Math.max(0, (hh - 0.006) / 0.057));
      g.uv[v * 2] = t;
      g.uv[v * 2 + 1] = (row + 1 - hn) / nRows;
    }
  }
  if (parts0.ringPlain) {
    const g = parts0.ringPlain;
    for (let v = 0; v < g.uv.length / 2; v++) { g.uv[v * 2] = 0.02; g.uv[v * 2 + 1] = 6.5 / nRows; }
  }
  for (const k of ['hood', 'display']) {
    const g = parts0[k];
    if (g) for (let v = 0; v < g.uv.length / 2; v++) g.uv[v * 2 + 1] = 1 - g.uv[v * 2 + 1];
  }

  // ---- the board: a quad with its holes cut by alpha ----
  const boardG = {
    position: machine.board.position, normal: machine.board.normal, index: machine.board.index,
    uv: new Float32Array(machine.board.uv),
  };
  for (let v = 0; v < 4; v++) boardG.uv[v * 2 + 1] = 1 - boardG.uv[v * 2 + 1];
  parts0.board = boardG;

  // ---- the cage's side netting (the ceiling is left out: it would hide the board) ----
  {
    const n = machine.net;
    const mk = (v0) => {
      const o = { position: new Float32Array(12), normal: new Float32Array(12), uv: new Float32Array(8), index: new Uint32Array([0, 1, 2, 2, 1, 3]) };
      for (let i = 0; i < 4; i++) {
        o.position.set(n.position.subarray((v0 + i) * 3, (v0 + i) * 3 + 3), i * 3);
        o.normal.set(n.normal.subarray((v0 + i) * 3, (v0 + i) * 3 + 3), i * 3);
        o.uv[i * 2] = n.uv[(v0 + i) * 2] * 5;
        o.uv[i * 2 + 1] = n.uv[(v0 + i) * 2 + 1] * 5;
      }
      return o;
    };
    parts0.netL = mk(4);
    parts0.netR = mk(8);
  }

  // ---- the lit digits and the balls' window ----
  const sc = HL.score, ba = HL.balls;
  const winQuad = (u0, u1, v0, v1, rowTile, nCellsUv) => {
    const x0 = HL.x0 + u0 * HL.W, x1 = HL.x0 + u1 * HL.W;
    const z1 = HL.z1 - v0 * HL.H, z0 = HL.z1 - v1 * HL.H;
    const y = hy + 0.004 - 0.0015;
    const pos = new Float32Array([x0, y, z0, x1, y, z0, x0, y, z1, x1, y, z1]);
    const nrm = new Float32Array([0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]);
    const ua = nCellsUv;
    const uv = new Float32Array([0, (rowTile + 1) / 4, ua, (rowTile + 1) / 4, 0, rowTile / 4, ua, rowTile / 4]);
    return { position: pos, normal: nrm, uv, index: new Uint32Array([0, 1, 2, 2, 1, 3]) };
  };
  for (let s = 0; s < 3; s++) parts0['dig' + s] = winQuad(sc.u0, sc.u1, sc.v0, sc.v1, s, 1);
  {
    // one digit's cell, centred in the balls window
    const cw = ((sc.u1 - sc.u0) / 3);
    const mid = (ba.u0 + ba.u1) / 2;
    parts0.digBalls = winQuad(mid - cw / 2, mid + cw / 2, ba.v0, ba.v1, 3, 1 / 3);
    // the "9" lives in the middle cell of row 3
    const g = parts0.digBalls;
    for (let i = 0; i < 4; i++) g.uv[i * 2] += 1 / 3;
  }

  // ---- the balls: the moving two and the ones waiting in the return ----
  const sphereG = (rad, seg, rings) => {
    const prof = [];
    for (let i = 0; i <= rings; i++) {
      const t = -Math.PI / 2 + (i / rings) * Math.PI;
      prof.push([Math.max(1e-5, rad * Math.cos(t)), rad * Math.sin(t)]);
    }
    const g = latheGeometry(prof, seg);
    for (let v = 0; v < g.position.length / 3; v++) {
      g.uv[v * 2 + 1] = 0.5 - Math.asin(Math.max(-1, Math.min(1, g.position[v * 3 + 2] / rad))) / Math.PI;
    }
    return g;
  };
  const ballG = sphereG(r, 28, 16);
  const rackSpheres = [];
  for (let i = 0; i < 7; i++) {
    const q = geo.rack[i];
    const g = sphereG(r, 18, 10);
    const T = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, q[0], q[1], q[2], 1]);
    rackSpheres.push({ g: transformGeometry(g, T), mat: ['ballA', 'ballB', 'ballC'][i % 3] });
  }

  // ---- materials ----
  const T = textures;
  const lin = (c) => c.map((v) => Math.pow(v, 2.2));
  const materials = {
    lane: { color: [1, 1, 1], map: T ? laneMap(geo) : null, rough: 0.92 },
    yellow: { color: [1, 1, 1], map: T ? enamelTile(PAL.yellow, 11) : null, repeat: true, rough: 0.4, coat: 0.3 },
    red: { color: [1, 1, 1], map: T ? enamelTile(PAL.red, 23) : null, repeat: true, rough: 0.42, coat: 0.3 },
    front: { color: [1, 1, 1], map: null, repeat: true, rough: 0.5, coat: 0.25 },
    board: { color: [1, 1, 1], map: T ? boardMap(geo) : null, cutout: true, twoSided: true, rough: 0.5, coat: 0.3 },
    ring: { color: [1, 1, 1], map: T ? numberAtlas() : null, rough: 0.5, coat: 0.15 },
    trim: { color: [0.72, 0.73, 0.75], metal: 1, rough: 0.3 },
    trim40: { color: [0.72, 0.73, 0.75], metal: 1, rough: 0.3, emissive: lin([1, 0.72, 0.38]).map((v) => v * 4) },
    trim50: { color: [0.72, 0.73, 0.75], metal: 1, rough: 0.3, emissive: lin([1, 0.72, 0.38]).map((v) => v * 4) },
    throat: { color: [0.02, 0.022, 0.027], rough: 0.7, twoSided: true },
    steel: { color: [0.78, 0.79, 0.82], metal: 1, rough: 0.32 },
    steelDark: { color: [0.32, 0.32, 0.35], metal: 1, rough: 0.45 },
    steelBlack: { color: [0.04, 0.04, 0.045], rough: 0.5 },
    worn: { color: [0.58, 0.59, 0.62], metal: 1, rough: 0.4 },
    hood: { color: [1, 1, 1], map: null, rough: 0.25, coat: 0.5, emissive: [0.6, 0.6, 0.6], emissiveMap: null },
    bulbA: { color: [0.8, 0.7, 0.5], rough: 0.15, emissive: [3.2, 2.2, 0.9] },
    bulbB: { color: [0.8, 0.7, 0.5], rough: 0.15, emissive: [3.2, 2.2, 0.9] },
    bulbC: { color: [0.8, 0.7, 0.5], rough: 0.15, emissive: [3.2, 2.2, 0.9] },
    display: { color: [0.02, 0.02, 0.022], map: null, rough: 0.12, emissive: [1.1, 1.1, 1.1], emissiveMap: null },
    btnPlay: { color: [0.78, 0.38, 0.05], rough: 0.3, coat: 0.4, emissive: [0.8, 0.28, 0.02] },
    btnLeave: { color: [0.45, 0.45, 0.43], rough: 0.35, coat: 0.3 },
    dark: { color: [0.03, 0.03, 0.035], rough: 0.6, twoSided: true },
    wood: { color: [0.32, 0.17, 0.085], rough: 0.5, coat: 0.2 },
    lamp: { color: [0.9, 0.9, 0.85], rough: 0.3, emissive: [2.4, 2.1, 1.6] },
    plasticRed: { color: [0.62, 0.03, 0.02], rough: 0.25, coat: 0.5 },
    net: { color: [0.55, 0.57, 0.6], map: T ? netTile() : null, repeat: true, blend: true, opacity: 0.55, twoSided: true, rough: 0.9, shadow: false },
    digits: { color: [1, 0.2, 0.55], map: null, cutout: true, rough: 0.4, emissive: [2.6, 0.3, 1.1], emissiveMap: null, shadow: false },
    ballA: { color: [1, 1, 1], map: T ? ballMap(0, 3) : null, rough: 0.28, coat: 0.5 },
    ballB: { color: [1, 1, 1], map: T ? ballMap(4, 9) : null, rough: 0.28, coat: 0.5 },
    ballC: { color: [1, 1, 1], map: T ? ballMap(2, 14) : null, rough: 0.28, coat: 0.5 },
  };
  if (T) {
    materials.front.map = materials.red.map;
    const fm = faceMaps(geo, HL);
    materials.hood.map = fm.color;
    materials.hood.emissiveMap = fm.emissive;
    const dm = digitsMap();
    materials.digits.map = dm;
    materials.digits.emissiveMap = dm;
    const dp = displayMap();
    materials.display.map = dp;
    materials.display.emissiveMap = dp;
  }

  // ---- the parts ----
  const matOf = { ringPlain: 'ring', board: 'board', netL: 'net', netR: 'net', dig0: 'digits', dig1: 'digits', dig2: 'digits', digBalls: 'digits' };
  const nodeOf = { dig0: 'dig0', dig1: 'dig1', dig2: 'dig2' };
  const parts = [];
  // merge ring and ringPlain (one atlas, one draw)
  if (parts0.ringPlain) {
    const merged = mergeGeometry([parts0.ring, parts0.ringPlain]);
    parts0.ring = { position: merged.position, normal: merged.normal, uv: merged.uv, index: merged.index };
    delete parts0.ringPlain;
  }
  for (const key of Object.keys(parts0)) {
    const g = parts0[key];
    const mat = matOf[key] || key;
    if (!materials[mat]) throw new Error('alley: no material ' + mat);
    parts.push({ geometry: plain(g, M), material: mat, node: nodeOf[key], dynamic: false });
  }
  // balls waiting in the return
  for (const rs of rackSpheres) parts.push({ geometry: plain({ ...rs.g }, M), material: rs.mat, dynamic: false });
  // the moving balls: built in the game's frame, the node carries the whole transform
  parts.push({ geometry: ballG, material: 'ballA', node: 'ball0', dynamic: false });
  parts.push({ geometry: ballG, material: 'ballB', node: 'ball1', dynamic: false });

  // ---- the paths ----
  const paths = AUTO_LAUNCH.map((sp, i) => recordPath(geo, sp, 5 + i));
  // the second ball is on its way while the first one's ring is still lit
  const STAG = 1.2;
  const life = (p) => HOLD + p.dur / TS + 0.32;
  const start = [0, STAG];
  const drop = paths.map((p, k) => start[k] + HOLD + p.dropT / TS);
  const loop = Math.ceil(Math.max(start[1] + life(paths[1]), drop[1] + 1.3) * 20) / 20 + 0.1;
  // the best still: the second ball just off the hop, the first ring still glowing
  let lipI = 0;
  while (lipI < paths[1].n - 1 && paths[1].p[lipI * 3 + 1] < geo.hop.y1 - 0.02) lipI++;
  const rest = start[1] + HOLD + (lipI * paths[1].dt) / TS;

  // ---- bounds ----
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) {
    if (p.node === 'ball0' || p.node === 'ball1') continue;
    const a = p.geometry.position;
    for (let i = 0; i < a.length; i += 3) for (let k = 0; k < 3; k++) { if (a[i + k] < mn[k]) mn[k] = a[i + k]; if (a[i + k] > mx[k]) mx[k] = a[i + k]; }
  }
  const bounds = { min: mn.map((v) => v - 0.002), max: mx.map((v) => v + 0.002) };
  // the moving balls stay inside it (hand, lane, hop, board); the hop's flight peaks inside the hood's height
  for (const path of paths) {
    for (let i = 0; i < path.n; i++) {
      const x = path.p[i * 3], y = path.p[i * 3 + 2] - geo.floorZ, z = CY - path.p[i * 3 + 1];
      const e = [x, y, z];
      for (let k = 0; k < 3; k++) { bounds.min[k] = Math.min(bounds.min[k], e[k] - r); bounds.max[k] = Math.max(bounds.max[k], e[k] + r); }
    }
  }

  const cx = (bounds.min[0] + bounds.max[0]) / 2, cy = (bounds.min[1] + bounds.max[1]) / 2, cz = (bounds.min[2] + bounds.max[2]) / 2;
  const half = Math.hypot(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]) / 2;
  // the board and the hop, in model space: where the ball scores
  const bc = geo.fromBoard(0, geo.board.length * 0.42, 0);
  const frames = {
    whole: { target: [cx, cy - 0.05, cz + 0.1], radius: half * 0.98, yaw: 0.62, pitch: 0.42 },
    play: { target: [0, bc[2] - geo.floorZ + 0.1, CY - bc[1] + 0.35], radius: 1.3, yaw: 0.45, pitch: 0.5 },
  };

  // ---- pose ----
  const nbulb = machine.nBulbs;
  void nbulb;
  const chase = 24 / loop; // steps a second: a whole number of cycles in a loop
  const cu = new Float32Array(3);
  void cu;
  const ZERO = 1e-6;

  function setBall(m, path, tl, k) {
    // tl: seconds since this ball's segment began
    let s = 1, idx = 0, f = 0;
    if (tl < 0) s = 0;
    else if (tl < POP) { const a = tl / POP; s = 1 - (1 - a) * (1 - a); }
    const tau = (tl - HOLD) * TS;
    if (tau > 0) {
      if (tau >= path.dur) {
        idx = path.n - 1;
        const a = (tau - path.dur) / TS / 0.3;
        s = a >= 1 ? 0 : 1 - a * a * (3 - 2 * a);
      } else {
        const fi = tau / path.dt;
        idx = Math.floor(fi);
        f = fi - idx;
      }
    }
    if (s < 0.001) { m[0] = m[1] = m[2] = m[4] = m[5] = m[6] = m[8] = m[9] = m[10] = ZERO; m[3] = m[7] = m[11] = 0; m[12] = 0; m[13] = 0; m[14] = 0; m[15] = 1; return; }
    const i1 = Math.min(idx + 1, path.n - 1);
    const P = path.p, Q = path.q;
    const px = P[idx * 3] + (P[i1 * 3] - P[idx * 3]) * f;
    const py = P[idx * 3 + 1] + (P[i1 * 3 + 1] - P[idx * 3 + 1]) * f;
    const pz = P[idx * 3 + 2] + (P[i1 * 3 + 2] - P[idx * 3 + 2]) * f;
    let qx = Q[idx * 4], qy = Q[idx * 4 + 1], qz = Q[idx * 4 + 2], qw = Q[idx * 4 + 3];
    const dot = qx * Q[i1 * 4] + qy * Q[i1 * 4 + 1] + qz * Q[i1 * 4 + 2] + qw * Q[i1 * 4 + 3];
    const sg = dot < 0 ? -1 : 1;
    qx += (sg * Q[i1 * 4] - qx) * f; qy += (sg * Q[i1 * 4 + 1] - qy) * f; qz += (sg * Q[i1 * 4 + 2] - qz) * f; qw += (sg * Q[i1 * 4 + 3] - qw) * f;
    const nl = 1 / Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw);
    qx *= nl; qy *= nl; qz *= nl; qw *= nl;
    const xx = qx * qx, yy = qy * qy, zz = qz * qz, xy = qx * qy, xz = qx * qz, yz = qy * qz, wx = qw * qx, wy = qw * qy, wz = qw * qz;
    // the rotation's columns in the game's frame, then (x, y, z) -> (x, z, -y), times the pop scale
    const r0x = 1 - 2 * (yy + zz), r0y = 2 * (xy + wz), r0z = 2 * (xz - wy);
    const r1x = 2 * (xy - wz), r1y = 1 - 2 * (xx + zz), r1z = 2 * (yz + wx);
    const r2x = 2 * (xz + wy), r2y = 2 * (yz - wx), r2z = 1 - 2 * (xx + yy);
    m[0] = r0x * s; m[1] = r0z * s; m[2] = -r0y * s; m[3] = 0;
    m[4] = r1x * s; m[5] = r1z * s; m[6] = -r1y * s; m[7] = 0;
    m[8] = r2x * s; m[9] = r2z * s; m[10] = -r2y * s; m[11] = 0;
    m[12] = px; m[13] = pz - geo.floorZ; m[14] = CY - py; m[15] = 1;
    void k;
  }

  const flash = (a) => {
    if (a < 0) return 0;
    const e = Math.max(0, 1 - a / 1.25);
    return e * e * (0.7 + 0.3 * Math.cos(a * 6.2832 * 3));
  };
  const setShow = (m, on) => {
    m.fill(0);
    const v = on ? 1 : ZERO;
    m[0] = m[5] = m[10] = v;
    m[15] = 1;
  };

  function pose(t, out) {
    t = ((t % loop) + loop) % loop;
    setBall(out.node('ball0'), paths[0], t - 0, 0);
    setBall(out.node('ball1'), paths[1], t - start[1], 1);
    // ring lights
    const f0 = flash(t - drop[0]), f1 = flash(t - drop[1]);
    out.glow('trim40', 0.1 + f0 * 1.4);
    out.glow('trim50', 0.1 + f1 * 1.4);
    // the score
    setShow(out.node('dig0'), t < drop[0]);
    setShow(out.node('dig1'), t >= drop[0] && t < drop[1]);
    setShow(out.node('dig2'), t >= drop[1]);
    out.glow('digits', 1 + 0.5 * Math.max(f0, f1));
    // the marquee chase: every third bulb lit, the lit one stepping on
    const step = Math.floor(t * chase) % 3;
    out.glow('bulbA', step === 0 ? 1 : 0.18);
    out.glow('bulbB', step === 1 ? 1 : 0.18);
    out.glow('bulbC', step === 2 ? 1 : 0.18);
  }

  return { id: 'alley', bounds, frames, materials, parts, loop, rest, pose };
}
