// A miniature of the darts game for the "choose a game" page: the Pub look. A regulation bristle
// board (451 mm across, sisal, black and cream, red and green) with a raised nickel wire spider and
// wire numerals, in a worn oak cabinet with its two doors folded open (a chalk scoreboard on the
// inside of each) and a brass picture lamp over it. Three brass darts fly in, stick near the treble
// 20 with a shudder, and are pulled. See docs/rec-room/CONTRACT-minis.md.
//
// Model space: Y up, metres, +Z toward the thrower. The board's face looks toward +Z.

import {
  latheGeometry, cylinderGeometry, boxGeometry, transformGeometry, mergeGeometry, tubeGeometry, mat4,
  canvas2d, rng,
} from '../../../../gl/kit.js';
import { LOOK } from '../../../../games/darts/theme.js';
import { NUMBERS } from '../../../../games/darts/board.js';
import { DART_STYLES } from '../../../../games/darts/dartart.js';

const TAU = Math.PI * 2;
const L0 = LOOK[0];
const hasDoc = typeof document !== 'undefined';

// ------------------------------------------------------------------ dimensions (m)
const MM = 0.001;
const BOARD_R = 0.2255; // the whole board, 451 mm across
const R_FACE = 0.170; // outside of the double ring
const R_D0 = 0.162; // inside of the double ring
const R_T1 = 0.107, R_T0 = 0.099;
const R_OUTER = 0.0159, R_BULL = 0.00635;
const BOARD_CY = 0.455;
const Z_FACE = -0.02; // the board's face
const BOARD_T = 0.04;
const Z_BACK = -0.06; // the cabinet's back panel (front face)
const CAB_HW = 0.315; // outside half width of the body
const CAB_IN = 0.29; // inside half width
const CAB_Y0 = 0.05, CAB_Y1 = 0.87;
const Z_FRONT = 0.09;
const DOOR_W = 0.30, DOOR_T = 0.022;
const DOOR_ANGLE = 125 * Math.PI / 180;
const DART_LEN = 0.152;

// ------------------------------------------------------------------ geometry helpers
function shift(g, x, y, z) { return transformGeometry(g, mat4.translate(x, y, z)); }
function box(sx, sy, sz, cx, cy, cz) { return shift(boxGeometry(sx, sy, sz), cx, cy, cz); }
function rotY(a) { return mat4.rotateY(a); }

function remapUV(g, fn) {
  const n = g.position.length / 3;
  for (let i = 0; i < n; i++) {
    const uv = fn(g.position[i * 3], g.position[i * 3 + 1], g.position[i * 3 + 2], g.normal[i * 3], g.normal[i * 3 + 1], g.normal[i * 3 + 2]);
    g.uv[i * 2] = uv[0];
    g.uv[i * 2 + 1] = uv[1];
  }
  return g;
}

function scaleUV(g, k) {
  for (let i = 0; i < g.uv.length; i++) g.uv[i] *= k;
  return g;
}

/** A quad in the xy plane facing +z, x0..x1, y0..y1, uv over 0..1 (v 0 at the top). */
function quad(x0, y0, x1, y1, z, uv) {
  const u = uv || [0, 0, 1, 1];
  return {
    position: new Float32Array([x0, y0, z, x1, y0, z, x0, y1, z, x1, y1, z]),
    normal: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uv: new Float32Array([u[0], u[3], u[2], u[3], u[0], u[1], u[2], u[1]]),
    index: new Uint32Array([0, 1, 2, 2, 1, 3]),
  };
}

function boundsOf(geoms, b) {
  for (const g of geoms) {
    const p = g.position;
    for (let i = 0; i < p.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        if (p[i + k] < b.min[k]) b.min[k] = p[i + k];
        if (p[i + k] > b.max[k]) b.max[k] = p[i + k];
      }
    }
  }
  return b;
}

// ------------------------------------------------------------------ painting
function paint(w, h, fn) {
  const c = canvas2d(w, h);
  fn(c.getContext('2d'), w, h);
  return c;
}
function hexRgb(h) {
  const s = h.replace('#', '');
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}
function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/** Oak with the grain along x: long wandering streaks, rings, a few pores. */
function paintOak(w, h, pal, seed) {
  const r = rng(seed);
  const cb = hexRgb(pal.base), cd = hexRgb(pal.dark), cl = hexRgb(pal.light);
  return paint(w, h, (c) => {
    c.fillStyle = css(cb);
    c.fillRect(0, 0, w, h);
    // broad bands of tone across the grain
    for (let y = 0; y < h; y += 6) {
      const t = r();
      c.fillStyle = t > 0.5 ? css(cl, (t - 0.5) * 0.22) : css(cd, (0.5 - t) * 0.3);
      c.fillRect(0, y, w, 6);
    }
    // streaks along the grain, tiled in x
    for (let i = 0; i < 1400; i++) {
      const y = r() * h;
      const len = 60 + r() * 360;
      const x0 = r() * w;
      const dark = r() > 0.42;
      c.strokeStyle = dark ? css(cd, 0.12 + r() * 0.26) : css(cl, 0.1 + r() * 0.2);
      c.lineWidth = 0.5 + r() * 1.3;
      for (const off of [0, -w, w]) {
        c.beginPath();
        c.moveTo(x0 + off, y);
        c.bezierCurveTo(x0 + off + len * 0.3, y + (r() - 0.5) * 3, x0 + off + len * 0.6, y + (r() - 0.5) * 3, x0 + off + len, y);
        c.stroke();
      }
    }
    // pores
    c.fillStyle = css(cd, 0.35);
    for (let i = 0; i < 2600; i++) c.fillRect(r() * w, r() * h, 1 + r() * 5, 0.8);
    // ring figure: long nested ovals
    for (let k = 0; k < 4; k++) {
      const cy = r() * h;
      for (let j = 0; j < 5; j++) {
        c.strokeStyle = css(cd, 0.10);
        c.lineWidth = 1;
        c.beginPath();
        c.ellipse(r() * w, cy, 120 + j * 22 + r() * 90, 8 + j * 5, 0, 0, TAU);
        c.stroke();
      }
    }
    // a veil of age
    c.fillStyle = 'rgba(40,20,4,0.10)';
    c.fillRect(0, 0, w, h);
  });
}

/** The cabinet's back: tongue and groove boards, smoke-yellowed, old dart holes round the board. */
function paintBack(w, h) {
  const pal = L0.oakBack;
  const r = rng(7);
  const cb = hexRgb(pal.base), cd = hexRgb(pal.dark), cl = hexRgb(pal.light);
  return paint(w, h, (c) => {
    const n = 9;
    const bw = w / n;
    for (let i = 0; i < n; i++) {
      const x = i * bw;
      const t = r();
      c.fillStyle = css(mix(cb, t > 0.5 ? cl : cd, Math.abs(t - 0.5) * 0.8));
      c.fillRect(x, 0, bw + 1, h);
      for (let k = 0; k < 120; k++) {
        const gx = x + r() * bw;
        c.strokeStyle = r() > 0.5 ? css(cd, 0.18 + r() * 0.2) : css(cl, 0.1 + r() * 0.12);
        c.lineWidth = 0.5 + r();
        c.beginPath();
        let yy = r() * 60;
        c.moveTo(gx, yy);
        while (yy < h) { yy += 30 + r() * 90; c.lineTo(gx + (r() - 0.5) * 3, Math.min(yy, h)); }
        c.stroke();
      }
      c.fillStyle = 'rgba(0,0,0,0.6)';
      c.fillRect(x - 0.7, 0, 1.6, h);
      c.fillStyle = 'rgba(255,214,160,0.11)';
      c.fillRect(x + 1, 0, 1.2, h);
    }
    // old dart holes (the board hides the middle)
    for (let i = 0; i < 90; i++) {
      const x = r() * w, y = Math.pow(r(), 1.3) * h;
      c.fillStyle = 'rgba(255,214,160,0.15)';
      c.beginPath(); c.arc(x - 0.4, y - 1.2, 2.6, 0, TAU); c.fill();
      c.fillStyle = 'rgba(6,3,1,0.92)';
      c.beginPath(); c.arc(x, y, 1.6 + r() * 0.8, 0, TAU); c.fill();
    }
    // smoke and dark corners
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(120,80,10,0.26)');
    g.addColorStop(0.5, 'rgba(60,34,6,0.08)');
    g.addColorStop(1, 'rgba(0,0,0,0.3)');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
  });
}

/** The board: sisal, black and cream, red and green, the wires' shadows, the numerals. 1024 over 451 mm. */
function paintBoard(S) {
  const B = L0.board;
  const px = S / (2 * BOARD_R); // px per metre
  return paint(S, S, (c) => {
    const cx = S / 2, cy = S / 2;
    const rs = rng(77);
    const A0 = -Math.PI / 2, WEDGE = TAU / 20;
    c.fillStyle = B.numRing;
    c.fillRect(0, 0, S, S);
    const seg = (r0, r1, i, col) => {
      const a0 = A0 + i * WEDGE - WEDGE / 2 - 0.004;
      c.fillStyle = col;
      c.beginPath();
      c.arc(cx, cy, r1 * px, a0, a0 + WEDGE + 0.008);
      c.arc(cx, cy, r0 * px, a0 + WEDGE + 0.008, a0, true);
      c.closePath();
      c.fill();
    };
    c.fillStyle = B.green; c.beginPath(); c.arc(cx, cy, R_OUTER * px, 0, TAU); c.fill();
    c.fillStyle = B.red; c.beginPath(); c.arc(cx, cy, R_BULL * px, 0, TAU); c.fill();
    for (let i = 0; i < 20; i++) {
      const even = i % 2 === 0;
      seg(R_OUTER, R_T0, i, even ? B.black : B.cream);
      seg(R_T0, R_T1, i, even ? B.red : B.green);
      seg(R_T1, R_D0, i, even ? B.black : B.cream);
      seg(R_D0, R_FACE, i, even ? B.red : B.green);
    }
    c.save();
    c.beginPath(); c.arc(cx, cy, BOARD_R * px, 0, TAU); c.clip();
    // low mottle: dyed fibre is never even
    for (let i = 0; i < 520; i++) {
      const a = rs() * TAU, rr = Math.sqrt(rs()) * BOARD_R * px;
      const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr, s = 8 + rs() * 36;
      const g = c.createRadialGradient(x, y, 0, x, y, s);
      g.addColorStop(0, rs() > 0.45 ? 'rgba(0,0,0,0.13)' : 'rgba(255,248,225,0.06)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g;
      c.fillRect(x - s, y - s, s * 2, s * 2);
    }
    // fine gritty fibre
    for (let k = 0; k < 2; k++) {
      c.fillStyle = k ? 'rgba(255,250,232,0.13)' : 'rgba(0,0,0,0.2)';
      for (let i = 0; i < 26000; i++) {
        const x = rs() * S, y = rs() * S;
        c.fillRect(x, y, 1 + rs() * 1.6, 1 + rs() * 1.6);
      }
    }
    // radial hairs: the sisal's end grain lies along the bristles
    for (const [col, lw] of [['rgba(255,250,232,0.12)', 0.8], ['rgba(255,250,232,0.22)', 0.7], ['rgba(0,0,0,0.14)', 0.9], ['rgba(0,0,0,0.26)', 0.8]]) {
      c.strokeStyle = col; c.lineWidth = lw;
      c.beginPath();
      for (let i = 0; i < 3600; i++) {
        const a = rs() * TAU, rr = Math.sqrt(rs()) * BOARD_R * px * 0.99, len = 3 + rs() * 14;
        const cs = Math.cos(a), sn = Math.sin(a);
        c.moveTo(cx + cs * rr, cy + sn * rr);
        c.lineTo(cx + cs * (rr + len), cy + sn * (rr + len));
      }
      c.stroke();
    }
    // wear: darts go in the 20 and the bull most
    const clusters = [
      [0, -(R_T0 + R_T1) / 2, 0.016, 0.018, 1400], [0, -(R_T1 + R_D0) / 2, 0.015, 0.022, 650], [0, 0, 0.016, 0.016, 800],
      [Math.sin(WEDGE * 2) * 0.103, -Math.cos(WEDGE * 2) * 0.103, 0.011, 0.011, 400], [0, 0, 0.15, 0.15, 900],
    ];
    for (const [ox, oy, sx, sy, n] of clusters) {
      const x0 = cx + ox * px, y0 = cy + oy * px;
      for (let k = 0; k < n; k++) {
        const x = x0 + (rs() + rs() + rs() - 1.5) * 2 * sx * px, y = y0 + (rs() + rs() + rs() - 1.5) * 2 * sy * px;
        const rr = 0.8 + rs() * 1.6;
        c.fillStyle = rs() > 0.45 ? `rgba(6,4,2,${0.35 + rs() * 0.35})` : `rgba(215,190,140,${0.25 + rs() * 0.3})`;
        c.beginPath(); c.arc(x, y, rr, 0, TAU); c.fill();
      }
    }
    c.fillStyle = 'rgba(110,76,18,0.035)';
    c.fillRect(0, 0, S, S);
    c.restore();
    // the number ring is black: take the grey the fibre put in back out
    c.fillStyle = 'rgba(0,0,0,0.34)';
    c.beginPath(); c.arc(cx, cy, BOARD_R * px, 0, TAU); c.arc(cx, cy, R_FACE * px, 0, TAU, true); c.fill();
    // the wires' shadows (the wires themselves are real geometry)
    c.lineCap = 'round';
    const circles = [R_BULL, R_OUTER, R_T0, R_T1, R_D0, R_FACE];
    const spider = (ox, oy, lw, col) => {
      c.save(); c.translate(ox, oy); c.lineWidth = lw; c.strokeStyle = col;
      c.beginPath();
      for (const rr of circles) { c.moveTo(cx + rr * px, cy); c.arc(cx, cy, rr * px, 0, TAU); }
      for (let i = 0; i < 20; i++) {
        const a = A0 + i * WEDGE - WEDGE / 2;
        c.moveTo(cx + Math.cos(a) * R_OUTER * px, cy + Math.sin(a) * R_OUTER * px);
        c.lineTo(cx + Math.cos(a) * R_FACE * px, cy + Math.sin(a) * R_FACE * px);
      }
      c.stroke(); c.restore();
    };
    spider(1, 3.5, 6, 'rgba(0,0,0,0.28)');
    spider(0.6, 2.2, 4.4, 'rgba(0,0,0,0.55)');
    // the numerals: nickel wire, embossed
    const mid = (R_FACE + BOARD_R) / 2 + 0.01 * (BOARD_R - R_FACE);
    const fs = Math.round((BOARD_R - R_FACE) * px * 0.62);
    c.font = `600 ${fs}px ${L0.font}`;
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
    for (let i = 0; i < 20; i++) {
      const a = i * WEDGE;
      const x = cx + Math.sin(a) * mid * px, y = cy - Math.cos(a) * mid * px;
      let rot = a;
      if (a > Math.PI / 2 + 0.01 && a < (3 * Math.PI) / 2 - 0.01) rot += Math.PI;
      const cs = Math.cos(rot), sn = Math.sin(rot);
      const off = (dx, dy) => [dx * cs + dy * sn, -dx * sn + dy * cs];
      const txt = String(NUMBERS[i]);
      c.save(); c.translate(x, y); c.rotate(rot);
      let o = off(2.0, 4.0);
      c.fillStyle = 'rgba(0,0,0,0.38)'; c.fillText(txt, o[0] * 1.5, o[1] * 1.5);
      c.fillStyle = 'rgba(0,0,0,0.7)'; o = off(1.4, 2.8); c.fillText(txt, o[0], o[1]);
      o = off(-1.2, -1.9); c.fillStyle = '#ffffff'; c.fillText(txt, o[0], o[1]);
      c.fillStyle = B.numeral; c.fillText(txt, 0, 0);
      c.strokeStyle = B.numeralLo; c.lineWidth = 1.4; c.strokeText(txt, 0, 0);
      c.restore();
    }
    // light from above: bright top, dark foot, a crease at the rim
    c.save();
    c.beginPath(); c.arc(cx, cy, BOARD_R * px, 0, TAU); c.clip();
    let g = c.createLinearGradient(0, 0, 0, S);
    g.addColorStop(0, `rgba(${L0.lampRgb},0.14)`); g.addColorStop(0.45, `rgba(${L0.lampRgb},0)`); g.addColorStop(1, 'rgba(0,0,0,0.22)');
    c.fillStyle = g; c.fillRect(0, 0, S, S);
    g = c.createRadialGradient(cx, cy, BOARD_R * px * 0.86, cx, cy, BOARD_R * px);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.3)');
    c.fillStyle = g; c.fillRect(0, 0, S, S);
    c.restore();
  });
}

/** A chalk scoreboard, two halves on one canvas: a 501 sheet (left) and cricket (right). */
function paintSlate(w, h) {
  const r = rng(21);
  const font = '"Chalkboard SE","Marker Felt","Bradley Hand","Segoe Print",cursive';
  return paint(w, h, (c) => {
    c.fillStyle = '#222b26';
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 120; i++) {
      const x = r() * w, y = r() * h, s = 20 + r() * 80;
      const g = c.createRadialGradient(x, y, 0, x, y, s);
      g.addColorStop(0, 'rgba(210,220,210,0.05)'); g.addColorStop(1, 'rgba(210,220,210,0)');
      c.fillStyle = g; c.fillRect(x - s, y - s, 2 * s, 2 * s);
    }
    const chalk = (a) => `rgba(238,238,226,${a})`;
    const half = w / 2;
    const stroke = (x0, y0, x1, y1, lw, a) => {
      c.strokeStyle = chalk(a); c.lineWidth = lw; c.lineCap = 'round';
      c.beginPath(); c.moveTo(x0 + (r() - 0.5), y0 + (r() - 0.5)); c.lineTo(x1 + (r() - 0.5), y1 + (r() - 0.5)); c.stroke();
    };
    // left: 501
    for (const x of [half * 0.1, half * 0.5, half * 0.9]) stroke(x, h * 0.12, x, h * 0.94, 3, 0.8);
    stroke(half * 0.06, h * 0.2, half * 0.94, h * 0.2, 3, 0.8);
    c.fillStyle = chalk(0.9);
    c.font = `${h * 0.052}px ${font}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('HOME', half * 0.3, h * 0.145); c.fillText('AWAY', half * 0.7, h * 0.145);
    const sc = [[501, 501], [441, 421], [380, 360], [321, 300], [260, 245], [200, 160], [140, 100], [101, 41], [60, 0]];
    c.font = `${h * 0.062}px ${font}`;
    sc.forEach(([a, b], i) => {
      const y = h * (0.255 + i * 0.075);
      c.fillStyle = chalk(0.85);
      c.fillText(String(a), half * 0.3, y + (r() - 0.5) * 2);
      c.fillText(String(b), half * 0.7, y + (r() - 0.5) * 2);
      if (i < sc.length - 1) { stroke(half * 0.14, y, half * 0.46, y, 2.4, 0.7); stroke(half * 0.54, y, half * 0.86, y, 2.4, 0.7); }
    });
    // right: cricket
    c.fillStyle = chalk(0.9);
    const ox = half;
    for (const x of [ox + half * 0.3, ox + half * 0.7]) stroke(x, h * 0.1, x, h * 0.94, 3, 0.8);
    c.font = `${h * 0.075}px ${font}`;
    ['20', '19', '18', '17', '16', '15', 'B'].forEach((t, i) => {
      const y = h * (0.17 + i * 0.115);
      c.fillStyle = chalk(0.9);
      c.fillText(t, ox + half * 0.5, y);
      stroke(ox + half * 0.08, y + h * 0.055, ox + half * 0.92, y + h * 0.055, 2, 0.55);
      const marks = [3, 3, 2, 1, 0, 0, 1][i];
      const marks2 = [2, 3, 1, 0, 1, 0, 0][i];
      for (const [m, x0] of [[marks, ox + half * 0.09], [marks2, ox + half * 0.72]]) {
        for (let k = 0; k < m; k++) {
          const xx = x0 + k * half * 0.07, yy = y - h * 0.03;
          if (k === 0) stroke(xx, yy, xx + half * 0.11, yy + h * 0.06, 3, 0.85);
          if (k === 1) stroke(xx - half * 0.04, yy + h * 0.06, xx + half * 0.07, yy, 3, 0.85);
          if (k === 2) { c.strokeStyle = chalk(0.85); c.lineWidth = 3; c.beginPath(); c.arc(xx - half * 0.02, yy + h * 0.03, h * 0.032, 0, TAU); c.stroke(); }
        }
      }
    });
    // smudges where a sleeve has been
    for (let i = 0; i < 14; i++) {
      const x = r() * w, y = r() * h;
      c.save(); c.translate(x, y); c.rotate((r() - 0.5) * 1.4); c.scale(1, 0.22);
      const g = c.createRadialGradient(0, 0, 0, 0, 0, 60 + r() * 60);
      g.addColorStop(0, 'rgba(225,225,215,0.13)'); g.addColorStop(1, 'rgba(225,225,215,0)');
      c.fillStyle = g; c.fillRect(-140, -140, 280, 280); c.restore();
    }
    // the wooden frame is the door's; here a thin dark edge
    c.strokeStyle = 'rgba(0,0,0,0.5)'; c.lineWidth = 10; c.strokeRect(0, 0, w, h);
    c.strokeStyle = 'rgba(0,0,0,0.4)'; c.lineWidth = 6; c.beginPath(); c.moveTo(half, 0); c.lineTo(half, h); c.stroke();
  });
}

/** A flight: its silhouette (axis along u, mirrored across v) in the style's colours. */
const FLIGHT_SHAPES = {
  kite: { s0: 0.65, hm: 0.14, pts: [[0.65, 0], [0.7, 0.03], [0.8, 0.1], [0.9, 0.14], [0.98, 0.135], [1.0, 0.1], [1.0, 0]] },
  wide: { s0: 0.67, hm: 0.17, pts: [[0.67, 0], [0.7, 0.045], [0.78, 0.125], [0.9, 0.17], [0.99, 0.165], [1.0, 0.12], [1.0, 0]] },
  feather: (() => {
    const pts = [[0.62, 0]];
    for (let i = 1; i < 11; i++) {
      const t = i / 11;
      pts.push([0.62 + t * 0.4, 0.165 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.8)), 0.75) * (1 + 0.05 * Math.sin(i * 5.3))]);
    }
    pts.push([1.02, 0.02], [1.02, 0]);
    return { s0: 0.62, hm: 0.17, s1: 1.02, pts };
  })(),
};

function paintFlight(style) {
  const f = style.flight;
  const shape = FLIGHT_SHAPES[f.shape];
  const S1 = shape.s1 || 1;
  const W = 128, H = 128;
  return paint(W, H, (c) => {
    const X = (s) => ((s - shape.s0) / (S1 - shape.s0)) * W;
    const Y = (h) => H / 2 + (h / shape.hm) * (H / 2 - 2);
    const sil = new Path2D();
    sil.moveTo(X(shape.pts[0][0]), Y(shape.pts[0][1]));
    for (const [s, h] of shape.pts) sil.lineTo(X(s), Y(-h));
    for (let i = shape.pts.length - 1; i >= 0; i--) sil.lineTo(X(shape.pts[i][0]), Y(shape.pts[i][1]));
    sil.closePath();
    c.fillStyle = f.base; c.fill(sil);
    c.save(); c.clip(sil);
    // the accent: the tail end (or the quill's barbs for a feather)
    c.fillStyle = f.accent;
    if (f.shape === 'feather') {
      c.strokeStyle = f.accent; c.lineWidth = 2.4; c.globalAlpha = 0.65;
      for (let i = 0; i < 9; i++) {
        const s0 = 0.64 + i * 0.037;
        c.beginPath(); c.moveTo(X(s0), H / 2); c.lineTo(X(s0 + 0.075), Y(0.15)); c.moveTo(X(s0), H / 2); c.lineTo(X(s0 + 0.075), Y(-0.15)); c.stroke();
      }
      c.globalAlpha = 1;
    } else {
      c.fillRect(X(0.9), 0, W, H);
    }
    // the shaded centre fold and a soft edge
    c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(X(shape.s0), H / 2 - 1, W, 2);
    c.restore();
    c.strokeStyle = f.edge; c.lineWidth = 2.2; c.stroke(sil);
  });
}

// ------------------------------------------------------------------ darts
/** [r, z] profile (metres) of a dart's round parts, tip at z = 0, tail toward +z. */
function dartParts(style) {
  const L = DART_LEN;
  const TIP = 0.14;
  const point = [[0.0015 * L, 0], [0.005 * L, 0.04 * L], [0.0105 * L, (TIP + 0.01) * L]];
  const R = style.barrel.r * L;
  const b0 = TIP * L, b1 = (TIP + style.barrel.len) * L;
  const Lb = b1 - b0;
  const g0 = b0 + Lb * 0.24, g1 = b0 + Lb * 0.8;
  const step = (style.barrel.kind === 'tungsten' ? 0.0085 : 0.011) * L;
  const barrel = [];
  const shape = (s) => {
    const f = (s - b0) / Lb;
    if (f < 0.1) return R * (0.55 + 0.37 * (f / 0.1));
    if (f < 0.2) return R * (0.92 + 0.08 * ((f - 0.1) / 0.1));
    if (f < 0.82) return R;
    if (f < 0.94) return R * (1 - 0.14 * ((f - 0.82) / 0.12));
    return R * (0.86 - 0.14 * ((f - 0.94) / 0.06));
  };
  let s = b0;
  const ds = step / 6;
  while (s <= b1 + 1e-9) {
    let r = shape(s);
    if (s >= g0 && s <= g1) r *= 1 - 0.06 * (0.5 + 0.5 * Math.cos(((s - g0) / step) * TAU));
    barrel.push([r, s]);
    s += ds;
  }
  const rs = style.shaft.r * L;
  const shaft = [[rs * 1.1, b1 - 0.008 * L], [rs * 1.05, b1 + 0.03 * L], [rs * 0.85, 0.92 * L]];
  return { point, barrel, shaft };
}

function flightQuads(style) {
  const shape = FLIGHT_SHAPES[style.flight.shape];
  const S1 = shape.s1 || 1;
  const z0 = shape.s0 * DART_LEN, z1 = S1 * DART_LEN, hm = shape.hm * DART_LEN;
  const make = (ang) => {
    const c = Math.cos(ang), s = Math.sin(ang);
    // radial direction (c, s, 0); normal (-s, c, 0)
    const p = [];
    for (const [z, h] of [[z0, -hm], [z1, -hm], [z0, hm], [z1, hm]]) p.push(h * c, h * s, z);
    return {
      position: new Float32Array(p),
      normal: new Float32Array([-s, c, 0, -s, c, 0, -s, c, 0, -s, c, 0]),
      uv: new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
      index: new Uint32Array([0, 1, 2, 2, 1, 3]),
    };
  };
  return mergeGeometry([make(0), make(Math.PI / 2)]);
}

function lathe(profileRZ, seg) {
  // the kit's lathe turns about +z; a profile of [r, z] needs no change
  return latheGeometry(profileRZ, seg);
}

// ------------------------------------------------------------------ the model
export function build(opts = {}) {
  const textures = hasDoc && !opts.noTextures;
  const tex = textures ? {
    board: paintBoard(1024),
    oak: paintOak(512, 512, L0.oak, 3),
    back: paintBack(512, 768),
    slate: paintSlate(512, 512),
    flights: DART_STYLES[0].map(paintFlight),
  } : { flights: [] };

  // ---- the board
  const faceDisc = lathe([[BOARD_R, 0], [0, 0]], 96);
  const face = remapUV(shift(faceDisc, 0, BOARD_CY, Z_FACE), (x, y) => [x / (2 * BOARD_R) + 0.5, 0.5 - (y - BOARD_CY) / (2 * BOARD_R)]);
  const edgeCyl = shift(cylinderGeometry(BOARD_R, BOARD_T, 64), 0, BOARD_CY, Z_FACE - BOARD_T - 0.0008);
  // wires: six circles and twenty spokes as thin tubes standing off the face
  const wireR = 0.0007;
  const zw = Z_FACE + 0.0005;
  const wires = [];
  for (const rr of [R_BULL, R_OUTER, R_T0, R_T1, R_D0, R_FACE]) {
    const n = rr < 0.02 ? 40 : 120;
    const path = [];
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * TAU;
      path.push([Math.cos(a) * rr, BOARD_CY + Math.sin(a) * rr, zw]);
    }
    wires.push(tubeGeometry(path, wireR, 5));
  }
  for (let i = 0; i < 20; i++) {
    const a = -Math.PI / 2 + i * (TAU / 20) - TAU / 40;
    const p0 = [Math.cos(a) * R_OUTER, BOARD_CY + Math.sin(a) * R_OUTER, zw];
    const p1 = [Math.cos(a) * R_FACE, BOARD_CY + Math.sin(a) * R_FACE, zw];
    wires.push(tubeGeometry([p0, [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, zw], p1], wireR, 5));
  }
  const wireGeo = mergeGeometry(wires);

  // ---- the cabinet
  const yMid = (CAB_Y0 + CAB_Y1) / 2;
  const hSide = CAB_Y1 - CAB_Y0;
  const oakBits = [
    // plinth
    box(0.74, 0.05, 0.34, 0, 0.025, 0.04),
    // sides
    box(CAB_HW - CAB_IN, hSide, Z_FRONT + 0.085, -(CAB_HW + CAB_IN) / 2, yMid, (Z_FRONT - 0.085) / 2),
    box(CAB_HW - CAB_IN, hSide, Z_FRONT + 0.085, (CAB_HW + CAB_IN) / 2, yMid, (Z_FRONT - 0.085) / 2),
    // the top rail and its cornice
    box(0.70, 0.045, 0.20, 0, CAB_Y1 + 0.0225, 0.015),
    box(0.74, 0.016, 0.22, 0, CAB_Y1 + 0.053, 0.02),
    // the shelf the darts that fall out land on
    box(2 * CAB_IN + 0.01, 0.03, Z_FRONT + 0.06, 0, CAB_Y0 + 0.015 + 0.025, (Z_FRONT - 0.06) / 2),
    box(2 * CAB_HW, 0.025, 0.04, 0, CAB_Y0 + 0.0125, Z_FRONT - 0.02),
  ];
  const oak = scaleUV(mergeGeometry(oakBits), 2);
  const backPanel = shift(quad(-CAB_IN - 0.005, CAB_Y0 + 0.055, CAB_IN + 0.005, CAB_Y1, 0, [0, 0, 1, 1]), 0, 0, Z_BACK);
  const backShell = box(2 * CAB_HW, hSide, 0.03, 0, yMid, Z_BACK - 0.015);

  // doors, built in their own frame (hinge at the origin, the door along +x or -x, inner face at z = 0), then opened
  const doorH = hSide - 0.02, doorY = yMid;
  function door(side) {
    const hx = side * DOOR_W / 2;
    const slab = box(DOOR_W, doorH, DOOR_T, hx, doorY, DOOR_T / 2);
    // inner face: the chalk panel proud of the slab by a hair, in a frame
    const pw = DOOR_W - 0.05, ph = doorH - 0.09;
    const u0 = side > 0 ? 0 : 0.5;
    const panel = shift(transformGeometry(quad(-pw / 2, -ph / 2, pw / 2, ph / 2, 0, [u0, 0, u0 + 0.5, 1]), rotY(Math.PI)), hx, doorY + 0.005, -0.0008);
    const ledge = box(pw, 0.012, 0.022, hx, doorY - ph / 2 - 0.004, -0.007);
    const frame = [
      box(DOOR_W - 0.01, 0.02, 0.008, hx, doorY - ph / 2 - 0.02, -0.004),
      box(DOOR_W - 0.01, 0.02, 0.008, hx, doorY + ph / 2 + 0.03, -0.004),
    ];
    const hinges = [-0.27, 0, 0.27].map((dy) => box(0.03, 0.06, 0.014, side * 0.012, doorY + dy, DOOR_T / 2 + 0.002));
    const handle = box(0.012, 0.07, 0.014, side * (DOOR_W - 0.02), doorY, -0.012);
    return { slab, panel, ledge, frame, hinges, handle };
  }
  // opened by DOOR_ANGLE: a door that closed spans from the hinge toward the centre; opening swings it out toward +z
  function openDoor(g, side) {
    const hz = Z_FRONT + 0.001;
    const hx = -side * (CAB_HW + 0.004);
    // closed: local +x*side points at the centre; rotating by a about y takes (1,0,0) to (cos a, 0, -sin a)
    // we want it to point outward and toward +z: for the left door (side +1) direction (cos t, 0, sin t), t = 112 deg
    const a = side > 0 ? -DOOR_ANGLE : DOOR_ANGLE;
    const m = mat4.mul(mat4.translate(hx, 0, hz), rotY(a));
    return transformGeometry(g, m);
  }
  const doors = [1, -1].map((side) => {
    const d = door(side);
    return {
      slab: openDoor(d.slab, side), panel: openDoor(d.panel, side), ledge: openDoor(d.ledge, side),
      frame: d.frame.map((f) => openDoor(f, side)), hinges: d.hinges.map((h) => openDoor(h, side)), handle: openDoor(d.handle, side),
    };
  });
  // left door is side +1 (its hinge at +x of the left side?) -- the door with side +1 hinges at x = +CAB_HW. Swap so the
  // door built for side -1 sits on the left; the textures' halves follow (u0 above)
  const doorOak = scaleUV(mergeGeometry(doors.flatMap((d) => [d.slab, ...d.frame, d.ledge, d.handle])), 2);
  const doorPanels = mergeGeometry(doors.map((d) => d.panel));
  const hingeBrass = mergeGeometry(doors.flatMap((d) => d.hinges));

  // ---- the lamp
  const lampY = CAB_Y1 + 0.061;
  const arm = tubeGeometry([[0, lampY, 0.05], [0, lampY + 0.012, 0.14], [0, lampY + 0.05, 0.2], [0, lampY + 0.075, 0.235], [0, lampY + 0.07, 0.262]], 0.0045, 10);
  const plate = box(0.07, 0.05, 0.01, 0, lampY + 0.02, 0.03);
  const sY = lampY + 0.058, sZ = 0.27, sLen = 0.22, sR = 0.026;
  // the shade: a half pipe open downward, its length across x
  const shellProfile = (r) => [[r, -sLen / 2], [r, sLen / 2]];
  const halfShell = (r) => {
    const g = latheGeometry(shellProfile(r), 20, 0, Math.PI); // the upper half (a hood open downward) with the axis on z
    return transformGeometry(g, mat4.mul(mat4.translate(0, sY, sZ), mat4.mul(rotY(Math.PI / 2), mat4.identity(new Float32Array(16)))));
  };
  const shadeOut = halfShell(sR);
  const shadeIn = halfShell(sR - 0.0016);
  const capGeo = (x) => transformGeometry(latheGeometry([[sR, 0], [sR * 0.35, 0.012], [0, 0.015]], 12, 0, Math.PI), mat4.mul(mat4.translate(x, sY, sZ), rotY(x > 0 ? Math.PI / 2 : -Math.PI / 2)));
  const caps = mergeGeometry([capGeo(sLen / 2), capGeo(-sLen / 2)]);
  const brassLamp = mergeGeometry([arm, plate, caps]);

  // ---- three darts
  const dartGeos = [];
  const dartMat = [];
  DART_STYLES[0].forEach((st, i) => {
    const p = dartParts(st);
    dartGeos.push({
      point: lathe(p.point, 12),
      barrel: lathe(p.barrel, 20),
      shaft: lathe(p.shaft, 12),
      flight: flightQuads(st),
    });
    dartMat.push(st);
  });

  // ---- materials
  const rgb = (h) => hexRgb(h).map((v) => v / 255);
  const materials = {
    board: { color: [1, 1, 1], map: tex.board || null, rough: 0.95 },
    boardEdge: { color: rgb(L0.board.rim), rough: 0.6 },
    wire: { color: [0.86, 0.87, 0.84], metal: 1, rough: 0.26 },
    oak: { color: [1, 1, 1], map: tex.oak || null, repeat: true, rough: 0.5, coat: 0.3 },
    back: { color: [1, 1, 1], map: tex.back || null, rough: 0.8 },
    backShell: { color: rgb(L0.oakBack.dark), rough: 0.85 },
    slate: { color: [1, 1, 1], map: tex.slate || null, rough: 0.92 },
    brass: { color: [0.86, 0.64, 0.27], metal: 1, rough: 0.3 },
    brassLamp: { color: [0.86, 0.64, 0.27], metal: 1, rough: 0.3, shadow: false },
    lampGlow: { color: [1, 0.9, 0.68], emissive: [3.4, 2.4, 1.3], twoSided: true, rough: 0.6, shadow: false },
    steel: { color: [0.86, 0.88, 0.9], metal: 1, rough: 0.22 },
  };
  if (!textures) {
    materials.board.color = [0.55, 0.5, 0.4];
    materials.oak.color = [0.48, 0.28, 0.12];
    materials.back.color = [0.3, 0.18, 0.09];
    materials.slate.color = [0.13, 0.17, 0.14];
  }
  DART_STYLES[0].forEach((st, i) => {
    const barrelMetal = st.barrel.kind === 'brass' || st.barrel.kind === 'tungsten';
    materials['barrel' + i] = { color: rgb(st.barrel.base), metal: barrelMetal ? 1 : 0, rough: st.barrel.kind === 'tungsten' ? 0.36 : 0.32 };
    materials['shaft' + i] = { color: rgb(st.shaft.base), rough: 0.6 };
    materials['flight' + i] = { color: textures ? [1, 1, 1] : rgb(st.flight.base), map: tex.flights[i] || null, cutout: true, twoSided: true, rough: 0.75, coat: 0, shadow: false };
  });

  const parts = [
    { geometry: face, material: 'board' },
    { geometry: edgeCyl, material: 'boardEdge' },
    { geometry: wireGeo, material: 'wire' },
    { geometry: oak, material: 'oak' },
    { geometry: backPanel, material: 'back' },
    { geometry: backShell, material: 'backShell' },
    { geometry: doorOak, material: 'oak' },
    { geometry: doorPanels, material: 'slate' },
    { geometry: hingeBrass, material: 'brass' },
    { geometry: brassLamp, material: 'brassLamp' },
    { geometry: shadeOut, material: 'brassLamp' },
    { geometry: shadeIn, material: 'lampGlow' },
  ];
  dartGeos.forEach((d, i) => {
    parts.push({ geometry: d.point, material: 'steel', node: 'dart' + i });
    parts.push({ geometry: d.barrel, material: 'barrel' + i, node: 'dart' + i });
    parts.push({ geometry: d.shaft, material: 'shaft' + i, node: 'dart' + i });
    parts.push({ geometry: d.flight, material: 'flight' + i, node: 'dart' + i });
  });

  // ---- where the darts go: near the treble 20, a little fanned
  const T20 = BOARD_CY + (R_T0 + R_T1) / 2;
  const stick = [
    { x: 0.001, y: T20 + 0.0005, pitch: 0.17, yaw: 0.02, roll: 0.3 },
    { x: -0.0105, y: T20 - 0.0035, pitch: 0.2, yaw: -0.085, roll: 0.95 },
    { x: 0.0108, y: T20 + 0.0035, pitch: 0.15, yaw: 0.1, roll: 0.62 },
  ];
  const DEPTH = 0.007; // how far the point sits in the sisal
  // tail direction of a stuck dart: toward +z, up by pitch, turned by yaw
  stick.forEach((s) => {
    const cp = Math.cos(s.pitch), sp = Math.sin(s.pitch);
    s.tail = [Math.sin(s.yaw) * cp, sp, Math.cos(s.yaw) * cp];
    const l = Math.hypot(s.tail[0], s.tail[1], s.tail[2]);
    s.tail = s.tail.map((v) => v / l);
    s.tip = [s.x, s.y, Z_FACE - DEPTH];
  });

  // ---- the loop
  const T_THROW = [0.35, 0.95, 1.55];
  const FLY = 0.42;
  const POP = 0.09;
  const T_PULL = [3.9, 4.2, 4.5];
  const PULL = 0.42;
  const loop = 5.6;
  const rest = 3.2;
  const START = [0.24, -0.16, 0.5]; // a flight starts this far (right, below, toward the thrower) from the stick point
  const ARC = [0.1, 0.11, 0.095];

  const sc = { z: [0, 0, 0], y: [0, 0, 0], x: [0, 0, 0] };
  const tmpTail = [0, 0, 0];
  function setDart(m, k, tail, px, py, pz, roll, s) {
    // local +z = tail; x' = normalise(up x tail); y' = tail x x'; then the roll about z
    let tx = tail[0], ty = tail[1], tz = tail[2];
    let xx = tz, xy = 0, xz = -tx; // up (0,1,0) x tail
    const xl = Math.sqrt(xx * xx + xy * xy + xz * xz) || 1;
    xx /= xl; xy /= xl; xz /= xl;
    const yx = ty * xz - tz * xy, yy = tz * xx - tx * xz, yz = tx * xy - ty * xx;
    const c = Math.cos(roll), sn = Math.sin(roll);
    const ax = xx * c + yx * sn, ay = xy * c + yy * sn, az = xz * c + yz * sn;
    const bx = -xx * sn + yx * c, by = -xy * sn + yy * c, bz = -xz * sn + yz * c;
    m[0] = ax * s; m[1] = ay * s; m[2] = az * s; m[3] = 0;
    m[4] = bx * s; m[5] = by * s; m[6] = bz * s; m[7] = 0;
    m[8] = tx * s; m[9] = ty * s; m[10] = tz * s; m[11] = 0;
    m[12] = px; m[13] = py; m[14] = pz; m[15] = 1;
  }
  const NAMES = ['dart0', 'dart1', 'dart2'];
  const smooth01 = (u) => u * u * (3 - 2 * u);

  function pose(t, out) {
    let tt = t % loop;
    if (tt < 0) tt += loop;
    for (let i = 0; i < 3; i++) {
      const s = stick[i];
      const m = out.node(NAMES[i]);
      const tin = tt - T_THROW[i];
      const tImp = FLY;
      const tp = tt - T_PULL[i];
      if (tin < 0 || tp >= PULL) { setDart(m, i, s.tail, s.tip[0], s.tip[1], s.tip[2], 0, 0); continue; }
      if (tp >= 0) {
        // pulled straight back along its own axis, quickening, then shrunk away at the end
        const u = tp / PULL;
        const d = 0.4 * u * u;
        const k = u > 0.78 ? 1 - smooth01((u - 0.78) / 0.22) : 1;
        setDart(m, i, s.tail, s.tip[0] + s.tail[0] * d, s.tip[1] + s.tail[1] * d, s.tip[2] + s.tail[2] * d, s.roll, k);
        continue;
      }
      if (tin < tImp) {
        // flying: x and z linear, y an arc; the dart points along its velocity (the tail up behind it)
        const u = tin / tImp;
        const sx = s.tip[0] + START[0], sy = s.tip[1] + START[1], sz = s.tip[2] + START[2];
        const x = sx + (s.tip[0] - sx) * u, z = sz + (s.tip[2] - sz) * u;
        const dy = s.tip[1] - sy;
        const y = sy + dy * u + ARC[i] * 4 * u * (1 - u);
        const vx = s.tip[0] - sx, vz = s.tip[2] - sz;
        const vy = dy + ARC[i] * 4 * (1 - 2 * u);
        const vl = Math.sqrt(vx * vx + vy * vy + vz * vz);
        tmpTail[0] = -vx / vl; tmpTail[1] = -vy / vl; tmpTail[2] = -vz / vl;
        const k = tin < POP ? smooth01(tin / POP) : 1;
        setDart(m, i, tmpTail, x, y, z, s.roll + tin * 38, k);
        continue;
      }
      // stuck: a shudder that damps out
      const ts = tin - tImp;
      const env = Math.exp(-ts * 8.5);
      const w = TAU * 13;
      tmpTail[0] = s.tail[0] + 0.1 * env * Math.sin(w * ts + i);
      tmpTail[1] = s.tail[1] + 0.07 * env * Math.cos(w * ts * 0.93 + i * 2);
      tmpTail[2] = s.tail[2];
      const l = Math.sqrt(tmpTail[0] * tmpTail[0] + tmpTail[1] * tmpTail[1] + tmpTail[2] * tmpTail[2]);
      tmpTail[0] /= l; tmpTail[1] /= l; tmpTail[2] /= l;
      setDart(m, i, tmpTail, s.tip[0], s.tip[1], s.tip[2], s.roll, 1);
    }
  }

  // ---- bounds: the static geometry and every dart at many loop times
  const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  boundsOf([face, edgeCyl, wireGeo, oak, backPanel, backShell, doorOak, doorPanels, hingeBrass, brassLamp, shadeOut, shadeIn], bounds);
  {
    const nodes = {};
    const out = { node(n) { return nodes[n] || (nodes[n] = new Float32Array(16)); }, glow() {}, touch() {} };
    const local = boundsOf(dartGeos.flatMap((d) => [d.point, d.barrel, d.shaft, d.flight]), { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
    for (let k = 0; k <= 400; k++) {
      pose((loop * k) / 400, out);
      for (let i = 0; i < 3; i++) {
        const m = nodes[NAMES[i]];
        if (m[0] === 0 && m[1] === 0 && m[2] === 0 && m[8] === 0 && m[9] === 0 && m[10] === 0) continue; // hidden
        for (let c = 0; c < 8; c++) {
          const x = c & 1 ? local.max[0] : local.min[0], y = c & 2 ? local.max[1] : local.min[1], z = c & 4 ? local.max[2] : local.min[2];
          const wx = m[0] * x + m[4] * y + m[8] * z + m[12], wy = m[1] * x + m[5] * y + m[9] * z + m[13], wz = m[2] * x + m[6] * y + m[10] * z + m[14];
          bounds.min[0] = Math.min(bounds.min[0], wx); bounds.max[0] = Math.max(bounds.max[0], wx);
          bounds.min[1] = Math.min(bounds.min[1], wy); bounds.max[1] = Math.max(bounds.max[1], wy);
          bounds.min[2] = Math.min(bounds.min[2], wz); bounds.max[2] = Math.max(bounds.max[2], wz);
        }
      }
    }
    for (let a = 0; a < 3; a++) { bounds.min[a] -= 0.005; bounds.max[a] += 0.005; }
    bounds.min[1] = Math.min(bounds.min[1], 0);
  }

  return {
    id: 'darts',
    bounds,
    frames: {
      whole: { target: [0, 0.5, 0.05], radius: 0.68, yaw: 0.5, pitch: 0.2 },
      play: { target: [0, 0.52, 0.05], radius: 0.34, yaw: 0.5, pitch: 0.1 },
    },
    materials,
    parts,
    loop,
    rest,
    pose,
  };
}
