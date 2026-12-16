// Mini model: a bar shuffleboard table and its pucks. New geometry from gl/kit.js primitives (the
// game itself is drawn in 2D) with the game's "Walnut Bar" look: a lacquered butcher-block playfield
// (honey maple here, as the brief asks), cream scoring lines and the numerals 1, 2, 3 at the far end,
// a brass inlaid near foul line, a green felt gutter, a dark walnut cradle with brass trim, turned
// legs on brass feet, and pucks with a chrome body and a domed resin cap (ivory or obsidian,
// games/shuffleboard/theme.js PUCK).
//
// Model space: Y up, metres, +Z toward the player, the far (scoring) end toward -Z.
// The loop: an ivory puck glides in from the near end, slows by friction, clicks an obsidian puck
// that sits just short of the 3 line, and both settle; then both shrink and pop back at their starts.

import { mat4, boxGeometry, roundedBoxGeometry, latheGeometry, tubeGeometry, mergeGeometry, transformGeometry, rng, canvas2d } from '../../../../gl/kit.js';
import { PALETTE, PUCK } from '../../../../games/shuffleboard/theme.js';

const HAS_DOM = typeof document !== 'undefined';

// ---- dimensions (metres)
const OUT_W = 0.56, OUT_L = 2.7; // the cradle
const PLAY_W = 0.4, PLAY_L = 2.4; // the maple playfield
const Y_TOP = 0.8; // the lacquer
const Y_FELT = 0.78;
const Y_RAIL = 0.83; // top of the cradle
const Y_CAB = 0.6; // the cradle's bottom
const SIDE_T = 0.045, CAP_T = 0.07;
const LEG_X = 0.245, LEG_Z = 1.315;
const PUCK_R = 0.029, PUCK_H = 0.0254;
const Z_FAR = -PLAY_L / 2; // the far end of the playfield
// scoring lines, distances from the far end of the playfield (the game's 3 | 2 | 1 zones, scaled)
const D3 = 0.224, D2 = 0.448, D_FOUL = 1.07, D_NEAR = 1.72;

const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

const T = (x, y, z) => mat4.translate(x, y, z);
const at = (g, x, y, z) => transformGeometry(g, T(x, y, z));
/** A lathe (axis +z) turned to stand on +Y. */
const upright = (g) => transformGeometry(g, mat4.fromBasis(0, 0, 0, [1, 0, 0], [0, 0, -1], [0, 1, 0]));

function scaleUV(g, k) {
  for (let i = 0; i < g.uv.length; i++) g.uv[i] *= k;
  return g;
}

/** A box's faces except the ones looking up. */
function noTop(g) {
  const keep = [];
  for (let i = 0; i < g.index.length; i += 3) {
    const a = g.index[i];
    if (g.normal[a * 3 + 1] > 0.9) continue;
    keep.push(g.index[i], g.index[i + 1], g.index[i + 2]);
  }
  return { position: g.position, normal: g.normal, uv: g.uv, index: new Uint32Array(keep) };
}

/** A flat quad facing +Y over x0..x1, z0..z1 at height y; uv across (0..1) and along (v0..v1). */
function topQuad(x0, x1, z0, z1, y, v0, v1) {
  const pos = new Float32Array([x0, y, z0, x0, y, z1, x1, y, z0, x1, y, z1]);
  const nrm = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
  const uv = new Float32Array([0, v0, 0, v1, 1, v0, 1, v1]);
  return { position: pos, normal: nrm, uv, index: new Uint32Array([0, 1, 2, 2, 1, 3]) };
}

// ---------------------------------------------------------------------------------------------
// textures (browser only)

const hexRgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

/** One half of the playfield's top, painted in pixels; `d0` is the distance from the far end it starts at. */
function paintTop(d0, seed) {
  const W = 512, H = 1024, len = 1.2;
  const kx = W / PLAY_W, ky = H / len;
  const cv = canvas2d(W, H);
  const c = cv.getContext('2d');
  const sr = rng(11); // strips: the same for both halves so they line up
  const nStrips = 8;
  const widths = [];
  let tot = 0;
  for (let i = 0; i < nStrips; i++) { const w = 0.85 + sr() * 0.3; widths.push(w); tot += w; }
  const tints = [];
  for (let i = 0; i < nStrips; i++) {
    const k = 0.93 + sr() * 0.13;
    tints.push([208 * k, (146 + (sr() - 0.5) * 14) * k, (70 + (sr() - 0.5) * 14) * k]);
  }
  const R = rng(seed);
  let xa = 0;
  const seams = [];
  for (let i = 0; i < nStrips; i++) {
    const xb = i === nStrips - 1 ? W : xa + (W * widths[i]) / tot;
    const w = xb - xa;
    const [r, g, b] = tints[i];
    c.save();
    c.beginPath();
    c.rect(xa, 0, w, H);
    c.clip();
    c.fillStyle = `rgb(${r | 0}, ${g | 0}, ${b | 0})`;
    c.fillRect(xa, 0, w, H);
    // slow tone drifts along the strip
    for (let k = 0; k < 6; k++) {
      const cy = 170 + R() * (H - 340);
      const grad = c.createLinearGradient(0, cy - 160, 0, cy + 160);
      const dark = R() < 0.55;
      grad.addColorStop(0, dark ? 'rgba(120,70,25,0)' : 'rgba(255,225,160,0)');
      grad.addColorStop(0.5, dark ? `rgba(120,70,25,${0.06 + R() * 0.1})` : `rgba(255,215,140,${0.03 + R() * 0.05})`);
      grad.addColorStop(1, dark ? 'rgba(120,70,25,0)' : 'rgba(255,225,160,0)');
      c.fillStyle = grad;
      c.fillRect(xa, cy - 160, w, 320);
    }
    // grain: long fine lines along the strip, flowing together
    const flowP = R() * 6.28;
    for (let n = 0; n < w * 1.6; n++) {
      const x = xa + R() * w;
      const y1 = -40 + R() * H;
      const ln = 180 + R() * 900;
      const dark = R() < 0.7;
      const a = dark ? 0.07 + R() * 0.2 : 0.03 + R() * 0.07;
      c.strokeStyle = dark ? `rgba(120,66,22,${a})` : `rgba(255,222,160,${a})`;
      c.lineWidth = 0.5 + R() * 1.3;
      c.beginPath();
      const p2 = R() * 6.28;
      for (let y = y1; y <= y1 + ln; y += 24) {
        const xx = x + 2.2 * Math.sin(y * 0.006 + flowP + x * 0.03) + 0.8 * Math.sin(y * 0.02 + p2);
        if (y === y1) c.moveTo(xx, y); else c.lineTo(xx, y);
      }
      c.stroke();
    }
    // pores
    c.fillStyle = 'rgba(120,72,30,0.22)';
    for (let n = 0; n < w * 5; n++) c.fillRect(xa + R() * w, R() * H, 0.9, 1.5 + R() * 5);
    c.restore();
    if (i > 0) seams.push(xa);
    xa = xb;
  }
  // glue seams
  for (const sx of seams) {
    c.fillStyle = 'rgba(70,38,12,0.55)';
    c.fillRect(sx - 0.7, 0, 1.4, H);
    c.fillStyle = 'rgba(255,236,190,0.18)';
    c.fillRect(sx + 0.7, 0, 1, H);
  }

  // paint on the wood (under the lacquer): drawn on a layer and worn a little
  const rowOf = (d) => (d - d0) * ky;
  const layer = canvas2d(W, H);
  const l = layer.getContext('2d');
  const cream = (d, thick) => {
    const y = rowOf(d);
    if (y < -20 || y > H + 20) return;
    const th = thick * ky;
    for (let x = 0; x < W; x += 6) {
      l.fillStyle = `rgba(243, 230, 200, ${0.82 + R() * 0.14})`;
      l.fillRect(x, y - th / 2 + (R() - 0.5) * 0.7, 6.4, th + (R() - 0.5) * 0.6);
    }
  };
  cream(D3, 0.011);
  cream(D2, 0.011);
  cream(D_FOUL - 0.011, 0.006);
  cream(D_FOUL + 0.011, 0.006);
  const numeral = (txt, d) => {
    const y = rowOf(d);
    if (y < -60 || y > H + 60) return;
    l.save();
    l.translate(W / 2, y);
    l.scale(1, ky / kx);
    l.font = `bold ${Math.round(0.215 * kx)}px Baskerville, "Baskerville Old Face", Georgia, serif`;
    l.textAlign = 'center';
    l.textBaseline = 'middle';
    l.fillStyle = 'rgba(243, 230, 200, 0.88)';
    l.fillText(txt, 0, 0.012 * kx);
    l.restore();
  };
  numeral('3', D3 / 2);
  numeral('2', (D3 + D2) / 2);
  numeral('1', (D2 + D_FOUL) / 2);
  // wear: specks out of the paint
  l.globalCompositeOperation = 'destination-out';
  for (let n = 0; n < 1500; n++) {
    l.fillStyle = `rgba(0,0,0,${0.25 + R() * 0.6})`;
    const s = R() < 0.06 ? 2 + R() * 3 : 0.5 + R() * 1.4;
    l.fillRect(R() * W, R() * H, s, s * (0.6 + R()));
  }
  l.globalCompositeOperation = 'source-over';
  c.drawImage(layer, 0, 0);

  // the near foul line: a brass bar inlaid in the wood
  const yb = rowOf(D_NEAR);
  if (yb > -20 && yb < H + 20) {
    const th = 0.014 * ky;
    c.fillStyle = 'rgba(30,12,2,0.75)';
    c.fillRect(0, yb - th / 2 - 1.6, W, th + 3.2);
    const g = c.createLinearGradient(0, yb - th / 2, 0, yb + th / 2);
    g.addColorStop(0, PALETTE.brassDark);
    g.addColorStop(0.25, PALETTE.brassLight);
    g.addColorStop(0.6, PALETTE.brass);
    g.addColorStop(1, PALETTE.brassDark);
    c.fillStyle = g;
    c.fillRect(0, yb - th / 2, W, th);
    c.lineWidth = 0.5;
    for (let n = 0; n < 160; n++) {
      c.strokeStyle = R() < 0.5 ? 'rgba(255,240,190,0.25)' : 'rgba(80,50,10,0.3)';
      const sx = R() * W, sy = yb - th / 2 + R() * th;
      c.beginPath(); c.moveTo(sx, sy); c.lineTo(sx + 4 + R() * 22, sy); c.stroke();
    }
  }
  // darker toward the sides, and toward the end of the lane
  const sides = c.createLinearGradient(0, 0, W, 0);
  sides.addColorStop(0, 'rgba(60,25,4,0.26)');
  sides.addColorStop(0.1, 'rgba(60,25,4,0)');
  sides.addColorStop(0.9, 'rgba(60,25,4,0)');
  sides.addColorStop(1, 'rgba(60,25,4,0.26)');
  c.fillStyle = sides;
  c.fillRect(0, 0, W, H);
  const endY = d0 < 0.5 ? [0, 0.12] : [0.88, 1];
  const eg = c.createLinearGradient(0, d0 < 0.5 ? 0 : H, 0, d0 < 0.5 ? H * 0.1 : H * 0.9);
  eg.addColorStop(0, 'rgba(60,25,4,0.3)');
  eg.addColorStop(1, 'rgba(60,25,4,0)');
  c.fillStyle = eg;
  c.fillRect(0, endY[0] * H, W, (endY[1] - endY[0]) * H);
  return cv;
}

function paintWalnut() {
  const S = 512;
  const cv = canvas2d(S, S);
  const c = cv.getContext('2d');
  const R = rng(61);
  c.fillStyle = 'rgb(88, 52, 30)';
  c.fillRect(0, 0, S, S);
  for (let i = 0; i < 9; i++) {
    const y = R() * S;
    const g = c.createLinearGradient(0, y - 40, 0, y + 40);
    const dark = R() < 0.6;
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.5, dark ? `rgba(30,14,6,${0.1 + R() * 0.15})` : `rgba(170,110,60,${0.06 + R() * 0.08})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g;
    c.fillRect(0, y - 40, S, 80);
  }
  for (let i = 0; i < 520; i++) {
    const y = R() * S;
    const dark = R() < 0.72;
    c.strokeStyle = dark ? `rgba(26,11,4,${0.1 + R() * 0.3})` : `rgba(190,130,80,${0.05 + R() * 0.12})`;
    c.lineWidth = 0.5 + R() * 1.6;
    c.beginPath();
    const p = R() * 6.28, a = 1 + R() * 3;
    for (let x = 0; x <= S; x += 16) {
      const yy = y + a * Math.sin(x * 0.02 + p) + 0.5 * Math.sin(x * 0.09 + p * 2);
      if (x === 0) c.moveTo(x, yy); else c.lineTo(x, yy);
    }
    c.stroke();
  }
  c.fillStyle = 'rgba(14,6,2,0.3)';
  for (let i = 0; i < 2600; i++) c.fillRect(R() * S, R() * S, 2 + R() * 6, 0.8);
  return cv;
}

function paintFelt() {
  const S = 256;
  const cv = canvas2d(S, S);
  const c = cv.getContext('2d');
  const R = rng(73);
  const img = c.createImageData(S, S);
  const d = img.data;
  const base = hexRgb(PALETTE.felt);
  const blocks = new Float32Array(65 * 65);
  for (let i = 0; i < blocks.length; i++) blocks[i] = (R() - 0.5) * 0.16;
  let p = 0;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const v = 1 + (R() - 0.5) * 0.22 + blocks[(y >> 2) * 65 + (x >> 2)];
      const lift = R() < 0.012 ? 24 : 0;
      d[p] = base[0] * v + lift * 0.8;
      d[p + 1] = base[1] * v + lift;
      d[p + 2] = base[2] * v + lift * 0.5;
      d[p + 3] = 255;
      p += 4;
    }
  }
  c.putImageData(img, 0, 0);
  return cv;
}

/** A resin cap: its colour with veins; mapped planar over the cap (the cap fills the square). */
function paintCap(look) {
  const S = 128;
  const cv = canvas2d(S, S);
  const c = cv.getContext('2d');
  const R = rng(look.seed);
  c.fillStyle = look.fill;
  c.fillRect(0, 0, S, S);
  c.save();
  c.translate(S / 2, S / 2);
  c.lineCap = 'round';
  for (let i = 0; i < 7; i++) {
    const a0 = R() * 6.28, a1 = a0 + (0.8 + R() * 1.6) * (R() < 0.5 ? -1 : 1);
    const r0 = S * (0.1 + R() * 0.4), r1 = S * (0.1 + R() * 0.4);
    const col = R() < 0.6 ? look.vein : look.pale;
    const w = S * (0.006 + R() * 0.012);
    c.beginPath();
    c.moveTo(Math.cos(a0) * r0, Math.sin(a0) * r0);
    c.bezierCurveTo(Math.cos(a0 + 0.5) * S * 0.5 * R(), Math.sin(a0 + 0.5) * S * 0.5 * R(), Math.cos(a1 - 0.5) * S * 0.5 * R(), Math.sin(a1 - 0.5) * S * 0.5 * R(), Math.cos(a1) * r1, Math.sin(a1) * r1);
    for (const [m, alpha] of [[7, 0.03], [4.5, 0.04], [2.6, 0.05], [1.3, 0.05]]) {
      c.lineWidth = w * m;
      c.strokeStyle = `rgba(${col[0]}, ${col[1]}, ${col[2]}, ${alpha})`;
      c.stroke();
    }
  }
  c.restore();
  return cv;
}

// ---------------------------------------------------------------------------------------------

/** A puck's chrome body and resin cap, standing on y = 0 (local), centred on the origin. */
function puckGeometry() {
  const r = PUCK_R;
  const prof = [
    [0, 0], [r * 0.9, 0], [r * 0.975, 0.0012], [r, 0.0034],
    [r, 0.0146], [r * 0.985, 0.0171], [r * 0.93, 0.0186], [r * 0.82, 0.0188], [0, 0.0188],
  ];
  const body = upright(latheGeometry(prof, 40));
  const rc = 0.0245;
  const dome = [[rc, 0.0182], [rc, 0.0192], [rc * 0.985, 0.0206]];
  for (let i = 1; i <= 9; i++) {
    const a = (i / 9) * (Math.PI / 2);
    // a shallow dome: radius falls with the cosine, height rises with the sine
    dome.push([rc * 0.985 * (1 - Math.pow(Math.sin(a), 1.7) * 0.999), 0.0206 + (PUCK_H - 0.0206) * Math.sin(a)]);
  }
  const capL = latheGeometry(dome, 40);
  // planar uv over the cap
  for (let v = 0; v < capL.position.length / 3; v++) {
    capL.uv[v * 2] = capL.position[v * 3] / (2 * rc) + 0.5;
    capL.uv[v * 2 + 1] = capL.position[v * 3 + 1] / (2 * rc) + 0.5;
  }
  return { body, cap: upright(capL) };
}

export function build(opts = {}) {
  const textures = HAS_DOM && !opts.noTextures;
  const R = rng(5);

  // ---- the cradle (dark walnut)
  const walnut = [];
  const rb = (sx, sy, sz, r, x, y, z) => walnut.push(at(roundedBoxGeometry(sx, sy, sz, r, 2), x, y, z));
  const cabH = Y_RAIL - Y_CAB;
  const cabY = (Y_RAIL + Y_CAB) / 2;
  const sideL = OUT_L - 2 * CAP_T;
  rb(SIDE_T, cabH, sideL, 0.005, -(OUT_W / 2 - SIDE_T / 2), cabY, 0);
  rb(SIDE_T, cabH, sideL, 0.005, OUT_W / 2 - SIDE_T / 2, cabY, 0);
  rb(OUT_W, cabH, CAP_T, 0.006, 0, cabY, -(OUT_L / 2 - CAP_T / 2));
  rb(OUT_W, cabH, CAP_T, 0.006, 0, cabY, OUT_L / 2 - CAP_T / 2);
  walnut.push(at(boxGeometry(OUT_W - 2 * SIDE_T, 0.02, sideL), 0, Y_CAB + 0.012, 0)); // the floor of the cradle
  // end stretchers between the legs
  rb(2 * LEG_X, 0.032, 0.032, 0.004, 0, 0.2, -LEG_Z);
  rb(2 * LEG_X, 0.032, 0.032, 0.004, 0, 0.2, LEG_Z);

  // ---- turned legs: a square block under the cradle, then a turned shaft; brass feet
  const legProf = [
    [0, 0.03], [0.022, 0.03], [0.0225, 0.04], [0.0205, 0.046], [0.0225, 0.075], [0.025, 0.2], [0.0285, 0.34], [0.0305, 0.4],
    [0.0325, 0.425], [0.031, 0.44], [0.0255, 0.458], [0.0255, 0.466], [0.033, 0.478], [0.0335, 0.5], [0, 0.5],
  ];
  const leg = upright(latheGeometry(legProf, 28));
  const footProf = [[0, 0], [0.021, 0], [0.0255, 0.004], [0.0262, 0.026], [0.0238, 0.0305], [0, 0.0305]];
  const foot = upright(latheGeometry(footProf, 28));
  const block = roundedBoxGeometry(0.068, 0.1, 0.068, 0.004, 2);
  const brass = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      walnut.push(at(leg, sx * LEG_X, 0, sz * LEG_Z));
      brass.push(at(foot, sx * LEG_X, 0, sz * LEG_Z));
      walnut.push(at(block, sx * LEG_X, 0.55, sz * LEG_Z));
    }
  }
  // brass stretchers along the length, passing into the legs
  for (const sx of [-1, 1]) {
    brass.push(tubeGeometry([[sx * LEG_X, 0.2, -LEG_Z], [sx * LEG_X, 0.2, LEG_Z]], 0.0085, 14));
  }
  // thin brass trim along the cradle's top edge (a flat inlay ring)
  const tr = 0.0016;
  for (const sx of [-1, 1]) brass.push(at(boxGeometry(0.0034, tr, OUT_L - 0.024), sx * (OUT_W / 2 - 0.012), Y_RAIL + tr / 2 - 0.0002, 0));
  for (const sz of [-1, 1]) brass.push(at(boxGeometry(OUT_W - 0.024, tr, 0.0034), 0, Y_RAIL + tr / 2 - 0.0002, sz * (OUT_L / 2 - 0.012)));
  // brass corner caps would be fussy; a brass lip round the inside edge of the rail instead
  for (const sx of [-1, 1]) brass.push(at(boxGeometry(0.0022, 0.012, sideL), sx * (OUT_W / 2 - SIDE_T) + sx * -0.0011, Y_RAIL - 0.008, 0));

  // ---- felt gutter: the two sides and the two ends
  const felt = [];
  const gut = (OUT_W - 2 * SIDE_T - PLAY_W) / 2;
  const innerL = OUT_L - 2 * CAP_T;
  for (const sx of [-1, 1]) felt.push(scaleUV(at(boxGeometry(gut, 0.004, innerL), sx * (PLAY_W / 2 + gut / 2), Y_FELT - 0.002, 0), 6));
  const endGap = (innerL - PLAY_L) / 2;
  for (const sz of [-1, 1]) felt.push(scaleUV(at(boxGeometry(PLAY_W, 0.004, endGap), 0, Y_FELT - 0.002, sz * (PLAY_L / 2 + endGap / 2)), 6));

  // ---- the playfield: a thick maple block with its top painted
  const side = noTop(at(boxGeometry(PLAY_W, 0.06, PLAY_L), 0, Y_TOP - 0.03, 0));
  const topFar = topQuad(-PLAY_W / 2, PLAY_W / 2, Z_FAR, Z_FAR + 1.2, Y_TOP, 0, 1);
  const topNear = topQuad(-PLAY_W / 2, PLAY_W / 2, Z_FAR + 1.2, Z_FAR + PLAY_L, Y_TOP, 0, 1);

  // ---- pucks
  const pk = puckGeometry();
  const puckAt = (g, x, z, yaw) => transformGeometry(g, mat4.mul(T(x, Y_TOP, z), mat4.rotateY(yaw)));
  const statics = [
    { look: 0, x: -0.11, d: 0.1, yaw: 0.6 },
    { look: 1, x: 0.115, d: 0.17, yaw: 2.1 },
    { look: 0, x: 0.1, d: 0.42, yaw: 4.0 },
    { look: 1, x: -0.085, d: 0.585, yaw: 1.2 },
  ];
  const sb = [], sc = [[], []];
  for (const p of statics) {
    sb.push(puckAt(pk.body, p.x, Z_FAR + p.d, p.yaw));
    sc[p.look].push(puckAt(pk.cap, p.x, Z_FAR + p.d, p.yaw));
  }

  // ---- materials
  const materials = {
    topFar: { color: [1, 1, 1], map: textures ? paintTop(0, 101) : null, rough: 0.16, coat: 1 },
    topNear: { color: [1, 1, 1], map: textures ? paintTop(1.2, 202) : null, rough: 0.16, coat: 1 },
    mapleSide: { color: [0.86, 0.6, 0.32], rough: 0.4, coat: 0.7 },
    walnut: { color: [1, 1, 1], map: textures ? paintWalnut() : null, repeat: true, rough: 0.5, coat: 0.55 },
    felt: { color: [0.62, 0.68, 0.64], map: textures ? paintFelt() : null, repeat: true, rough: 1 },
    brass: { color: [0.82, 0.66, 0.3], metal: 1, rough: 0.28 },
    chrome: { color: [0.93, 0.94, 0.96], metal: 1, rough: 0.07 },
    ivory: { color: [1, 1, 1], map: textures ? paintCap(PUCK[0]) : null, rough: 0.14, coat: 1 },
    obsidian: { color: [1, 1, 1], map: textures ? paintCap(PUCK[1]) : null, rough: 0.1, coat: 1 },
  };
  const parts = [];
  const add = (geometry, material, extra) => parts.push({ geometry, material, ...extra });
  const clean = (g) => ({ position: g.position, normal: g.normal, uv: g.uv, index: g.index });
  add(clean(mergeGeometry(walnut)), 'walnut');
  add(clean(mergeGeometry(felt)), 'felt');
  add(clean(mergeGeometry(brass)), 'brass');
  add(clean(side), 'mapleSide');
  add(topFar, 'topFar');
  add(topNear, 'topNear');
  add(clean(mergeGeometry(sb)), 'chrome');
  add(clean(mergeGeometry(sc[0])), 'ivory');
  add(clean(mergeGeometry(sc[1])), 'obsidian');
  // the two moving pucks share the puck geometry (each has its own node)
  add(pk.body, 'chrome', { node: 'ivory' });
  add(pk.cap, 'ivory', { node: 'ivory' });
  add(pk.body, 'chrome', { node: 'obsidian' });
  add(pk.cap, 'obsidian', { node: 'obsidian' });

  // ---- the loop (closed form: constant deceleration, then an equal-mass collision)
  const LOOP = 3.8;
  const A = 1.0; // m/s^2, the friction of the lacquer with sand on it
  const E = 0.9; // puck to puck
  const T0 = 0.3; // the ivory starts moving
  const xi = 0.014, zi = 0.5; // ivory's start
  const xo = 0, zo = Z_FAR + 0.27; // obsidian's start, just short of the 3 line
    const dx = xi - xo;
  const dzc = Math.sqrt(4 * PUCK_R * PUCK_R - dx * dx);
  const zc = zo + dzc; // the ivory's centre at the click
  const sHit = zi - zc;
  const vi = 0.6; // the ivory's speed at the click
  const v0 = Math.sqrt(vi * vi + 2 * A * sHit);
  const tauHit = (v0 - vi) / A;
  const nx = (xo - xi) / (2 * PUCK_R), nz = (zo - zc) / (2 * PUCK_R); // from the ivory toward the obsidian
  const vn = -vi * nz; // the ivory's speed along n (its velocity is (0, -vi))
  const k2 = (1 + E) / 2;
  const ovx = k2 * vn * nx, ovz = k2 * vn * nz; // obsidian after
  const ivx = 0 - k2 * vn * nx, ivz = -vi - k2 * vn * nz; // ivory after
  const ospeed = Math.hypot(ovx, ovz), ispeed = Math.hypot(ivx, ivz);
  const dist = (v, tau) => {
    const ts = v / A;
    const t = tau > ts ? ts : tau;
    return v * t - 0.5 * A * t * t;
  };
  const st = { ix: xi, iz: zi, iyaw: 0, ox: xo, oz: zo, oyaw: 0.4, k: 0 };
  function state(t) {
    st.k = ss(0, 0.25, t) * (1 + 0.12 * Math.sin(Math.PI * ss(0, 0.25, t))) * (1 - ss(3.3, 3.55, t));
    const tau = t - T0;
    if (st.k < 0.0001 || tau < 0) {
      st.ix = xi; st.iz = zi; st.iyaw = 0; st.ox = xo; st.oz = zo; st.oyaw = 0.4;
      if (st.k < 0.0001) return;
    }
    if (tau >= 0) {
      if (tau < tauHit) {
        st.ix = xi; st.iz = zi - dist(v0, tau);
        st.iyaw = 1.6 * (tau - 0.5 * tau * tau / (v0 / A));
      } else {
        const t2 = tau - tauHit;
        const d = dist(ispeed, t2);
        st.ix = xi + (ivx / ispeed) * d; st.iz = zc + (ivz / ispeed) * d;
        st.iyaw = 1.6 * (tauHit - 0.5 * tauHit * tauHit / (v0 / A)) + 0.6 * Math.min(t2, 0.4);
        const d2 = dist(ospeed, t2);
        st.ox = xo + (ovx / ospeed) * d2; st.oz = zo + (ovz / ospeed) * d2;
        const sp = Math.min(t2, ospeed / A);
        st.oyaw = 0.4 - 5 * (sp - 0.5 * sp * sp / (ospeed / A));
      }
    }
  }
  function node(m, x, z, yaw, k) {
    const c = Math.cos(yaw) * k, s = Math.sin(yaw) * k;
    m[0] = c; m[1] = 0; m[2] = -s; m[3] = 0;
    m[4] = 0; m[5] = k; m[6] = 0; m[7] = 0;
    m[8] = s; m[9] = 0; m[10] = c; m[11] = 0;
    m[12] = x; m[13] = Y_TOP; m[14] = z; m[15] = 1;
  }
  function pose(t, out) {
    t = ((t % LOOP) + LOOP) % LOOP;
    state(t);
    node(out.node('ivory'), st.ix, st.iz, st.iyaw, st.k);
    node(out.node('obsidian'), st.ox, st.oz, st.oyaw, st.k);
  }

  // ---- bounds over everything
  const B = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] };
  for (const p of parts) {
    if (p.node) continue;
    const a = p.geometry.position;
    for (let i = 0; i < a.length; i += 3) for (let k = 0; k < 3; k++) { if (a[i + k] < B.min[k]) B.min[k] = a[i + k]; if (a[i + k] > B.max[k]) B.max[k] = a[i + k]; }
  }
  {
    // the moving pucks: the puck's own bounds at every place they go
    const pb = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] };
    for (const g of [pk.body, pk.cap]) {
      const a = g.position;
      for (let i = 0; i < a.length; i += 3) for (let k = 0; k < 3; k++) { if (a[i + k] < pb.min[k]) pb.min[k] = a[i + k]; if (a[i + k] > pb.max[k]) pb.max[k] = a[i + k]; }
    }
    const grow = (x, z, k) => {
      const m = Math.max(k, 0.0001);
      for (const [px, pz] of [[pb.min[0], pb.min[2]], [pb.max[0], pb.max[2]], [pb.min[0], pb.max[2]], [pb.max[0], pb.min[2]]]) {
        // a turning puck stays inside its own radius
        const r = Math.hypot(px, pz) * m;
        if (x - r < B.min[0]) B.min[0] = x - r; if (x + r > B.max[0]) B.max[0] = x + r;
        if (z - r < B.min[2]) B.min[2] = z - r; if (z + r > B.max[2]) B.max[2] = z + r;
      }
      if (Y_TOP + pb.max[1] * m > B.max[1]) B.max[1] = Y_TOP + pb.max[1] * m;
    };
    grow(xi, zi, 1.15); grow(xo, zo, 1.15); grow(0, 0, 0);
    for (let i = 0; i <= 200; i++) { state((i / 200) * LOOP * 0.9999); grow(st.ix, st.iz, st.k); grow(st.ox, st.oz, st.k); }
  }
  for (let k = 0; k < 3; k++) { B.min[k] -= 0.002; B.max[k] += 0.002; }
  B.min[1] = Math.min(B.min[1], 0);

  return {
    id: 'shuffleboard',
    bounds: B,
    frames: {
      whole: { target: [0, 0.42, 0], radius: 1.43, yaw: 0.95, pitch: 0.42 },
      play: { target: [0, 0.8, -0.36], radius: 0.86, yaw: 0.55, pitch: 0.4 },
    },
    materials,
    parts,
    loop: LOOP,
    rest: 2.7,
    pose,
  };
}
