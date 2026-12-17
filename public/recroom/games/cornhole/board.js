// Cornhole: the board. Its meshes (the plywood deck with a real hole, the 2x4 frame, the folding
// legs, the carriage bolts) and the deck's paint, painted once on a 2D canvas, seeded, the same
// every time. The wood itself (the ply's face veneer, the pine's growth rings, the ply layers in
// the cut edges) is drawn in the shader (BOARD_GLSL), so it stays sharp however close you look.
// See docs/rec-room/CONTRACT-cornhole.md section 9.2.
//
// Every vertex carries `extra` = [material, a, b, seed]:
//   0 deck top (paint over ply)   uv = (x, s): metres across and up the slope from the front edge
//   1 raw ply (cut edges, the underside)   uv = (along, depth 0..1 through the ply)
//   2 lumber (frame, legs)         uv.x = metres along the grain; a, b = across it (local metres)
//   3 the hole (round-over and wall)   uv = (round 0..1, metres down the profile)
//   4 steel (bolt heads)

import { mat4, roundedBoxGeometry, latheGeometry, transformGeometry, mergeGeometry, rng, canvas2d } from '../../gl/kit.js';
import { SCHEMES, css } from './theme.js';

export const LUMBER_W = 0.038; // a 2x4 is 1.5 x 3.5 in
export const LUMBER_H = 0.089;
export const ROUND_OVER = 0.006; // the hole's sanded round-over

/** The deck's local frame: origin at the front top edge's middle; x across, s up the slope, n out of the top. */
export function deckFrame(geo) {
  return {
    o: [0, geo.boardY0, geo.boardZ0],
    ex: [1, 0, 0],
    es: [0, geo.ty, geo.tz],
    en: [0, geo.ny, geo.nz],
    len: (geo.boardY1 - geo.boardY0) / geo.ty, // along the slope
    w: geo.boardX1 - geo.boardX0,
    sh: (geo.holeY - geo.boardY0) / geo.ty, // the hole's centre, along the slope
  };
}

function setExtra(g, mat, a = 0, b = 0, seed = 0) {
  const nv = g.position.length / 3;
  g.extra = new Float32Array(nv * 4);
  g.extraSize = 4;
  for (let v = 0; v < nv; v++) {
    g.extra[v * 4] = mat;
    g.extra[v * 4 + 1] = a;
    g.extra[v * 4 + 2] = b;
    g.extra[v * 4 + 3] = seed;
  }
  return g;
}

/**
 * A deck face (the top at n = 0, or the underside at n = -t) with the hole cut out, in deck-local
 * coordinates (x, s, n). Around the hole the mesh is rings from the hole's circle out to the
 * rectangle that bounds it (corners exact); in front of that, a plain grid.
 */
function deckFace(F, n, innerR, down) {
  const w = F.w, len = F.len, sh = F.sh;
  const rb = len - sh; // the box round the hole reaches the back edge
  const s0 = sh - rb;
  const pos = [], nrm = [], uv = [], idx = [];
  const nz = down ? -1 : 1;
  const push = (x, s) => {
    pos.push(x, s, n);
    nrm.push(0, 0, nz);
    uv.push(x, s);
    return pos.length / 3 - 1;
  };
  const quad = (a, b, c, d) => {
    // a b along x, c d the next row: keep the face's winding outward
    if (!down) idx.push(a, b, c, c, b, d);
    else idx.push(a, c, b, c, d, b);
  };
  // the front grid
  const nx = 6, ns = 6;
  const base = pos.length / 3;
  for (let j = 0; j <= ns; j++) for (let i = 0; i <= nx; i++) push(-w / 2 + (w * i) / nx, (s0 * j) / ns);
  for (let j = 0; j < ns; j++) for (let i = 0; i < nx; i++) {
    const a = base + j * (nx + 1) + i;
    quad(a, a + 1, a + nx + 1, a + nx + 2);
  }
  // the rings: walk the bounding rectangle anticlockwise, the same number of steps per side
  const per = 18;
  const corners = [[w / 2, s0], [w / 2, len], [-w / 2, len], [-w / 2, s0]];
  const outer = [];
  for (let c = 0; c < 4; c++) {
    const p = corners[c], q = corners[(c + 1) % 4];
    for (let k = 0; k < per; k++) outer.push([p[0] + ((q[0] - p[0]) * k) / per, p[1] + ((q[1] - p[1]) * k) / per]);
  }
  const NR = 7;
  const rbase = pos.length / 3;
  const m = outer.length;
  for (let k = 0; k < m; k++) {
    const [ox, os] = outer[k];
    const dx = ox, ds = os - sh;
    const l = Math.hypot(dx, ds);
    const ix = (dx / l) * innerR, is = sh + (ds / l) * innerR;
    for (let r = 0; r <= NR; r++) {
      const t = Math.pow(r / NR, 1.6);
      push(ix + (ox - ix) * t, is + (os - is) * t);
    }
  }
  for (let k = 0; k < m; k++) {
    const k2 = (k + 1) % m;
    for (let r = 0; r < NR; r++) {
      const a = rbase + k * (NR + 1) + r, b = rbase + k2 * (NR + 1) + r;
      // a -> b runs anticlockwise round the hole; outward is +r
      if (!down) idx.push(a, a + 1, b, a + 1, b + 1, b);
      else idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  return { position: new Float32Array(pos), normal: new Float32Array(nrm), uv: new Float32Array(uv), index: new Uint32Array(idx) };
}

/** A flat quad in deck-local coordinates from four corners, normal given, uv given per corner. */
function quadGeom(p, nrm, uvs) {
  const g = { position: new Float32Array(12), normal: new Float32Array(12), uv: new Float32Array(8), index: null };
  for (let k = 0; k < 4; k++) {
    g.position.set(p[k], k * 3);
    g.normal.set(nrm, k * 3);
    g.uv.set(uvs[k], k * 2);
  }
  // orient so the winding faces the normal
  const e1 = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
  const e2 = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
  const c = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  const out = c[0] * nrm[0] + c[1] * nrm[1] + c[2] * nrm[2] > 0;
  g.index = new Uint32Array(out ? [0, 1, 2, 2, 1, 3] : [0, 2, 1, 1, 2, 3]);
  return g;
}

/**
 * A piece of lumber: a rounded box `sx` by `sy` by `sz` whose grain runs along local axis `axis`
 * (0 x, 1 y, 2 z). uv.x becomes metres along the grain and extra's a, b the two cross directions,
 * so the shader can cut growth rings through it as a saw would.
 */
function lumber(sx, sy, sz, axis, seed) {
  const g = roundedBoxGeometry(sx, sy, sz, 0.003, 2);
  const nv = g.position.length / 3;
  setExtra(g, 2, 0, 0, seed);
  const c1 = (axis + 1) % 3, c2 = (axis + 2) % 3;
  for (let v = 0; v < nv; v++) {
    g.uv[v * 2] = g.position[v * 3 + axis];
    g.uv[v * 2 + 1] = 0;
    g.extra[v * 4 + 1] = g.position[v * 3 + c1];
    g.extra[v * 4 + 2] = g.position[v * 3 + c2];
  }
  return g;
}

/**
 * The whole board as one geometry in world metres, with `extra` = [material, a, b, seed].
 * @param {object} geo yardGeometry(tuning)
 */
export function boardGeometry(geo) {
  const F = deckFrame(geo);
  const T = geo.boardThick;
  const deckM = mat4.fromBasis(F.o[0], F.o[1], F.o[2], F.ex, F.es, F.en);
  const parts = [];
  const add = (g, m) => parts.push(transformGeometry(g, m || deckM));

  // the deck: top (painted), underside (raw), both with the hole
  add(setExtra(deckFace(F, 0, geo.holeR + ROUND_OVER, false), 0));
  add(setExtra(deckFace(F, -T, geo.holeR, true), 1));
  // the cut edges of the deck: front, back, the two sides (uv: along, depth through the ply)
  const hw = F.w / 2, len = F.len;
  const edge = (a, b, nrm, alongLen) => {
    const g = quadGeom([[a[0], a[1], 0], [b[0], b[1], 0], [a[0], a[1], -T], [b[0], b[1], -T]], nrm, [[0, 0], [alongLen, 0], [0, 1], [alongLen, 1]]);
    return setExtra(g, 1);
  };
  add(edge([-hw, 0], [hw, 0], [0, -1, 0], F.w));
  add(edge([hw, len], [-hw, len], [0, 1, 0], F.w));
  add(edge([hw, 0], [hw, len], [1, 0, 0], len));
  add(edge([-hw, len], [-hw, 0], [-1, 0, 0], len));

  // the hole: a sanded round-over down into a straight wall through the ply (inward-facing lathe)
  {
    const prof = [];
    const R = geo.holeR, r = ROUND_OVER;
    for (let k = 0; k <= 5; k++) {
      const a = (k / 5) * (Math.PI / 2);
      prof.push([R + r - r * Math.sin(a), -r + r * Math.cos(a)]);
    }
    prof.push([R, -T * 0.55], [R, -T]);
    const g = setExtra(latheGeometry(prof, 64), 3);
    // latheGeometry's normals face away from the axis for a profile walked upward; ours walks
    // down and in, so they already face into the hole and up
    const hm = mat4.fromBasis(0, geo.holeY, geo.holeZ, F.ex, F.es, F.en);
    parts.push(transformGeometry(g, hm));
  }

  // the frame: 2x4s on edge under the deck, flush with its outer edges
  const fz = -T - LUMBER_H / 2;
  add(lumber(LUMBER_W, len, LUMBER_H, 1, 0.13), mat4.mul(deckM, mat4.translate(hw - LUMBER_W / 2, len / 2, fz)));
  add(lumber(LUMBER_W, len, LUMBER_H, 1, 0.71), mat4.mul(deckM, mat4.translate(-hw + LUMBER_W / 2, len / 2, fz)));
  add(lumber(F.w - 2 * LUMBER_W, LUMBER_W, LUMBER_H, 0, 0.37), mat4.mul(deckM, mat4.translate(0, LUMBER_W / 2, fz)));
  add(lumber(F.w - 2 * LUMBER_W, LUMBER_W, LUMBER_H, 0, 0.53), mat4.mul(deckM, mat4.translate(0, len - LUMBER_W / 2, fz)));

  // the legs: folded down at the back, inside the side rails, on a carriage bolt each
  for (const side of [-1, 1]) {
    const lx = side * (hw - LUMBER_W - LUMBER_W / 2 - 0.002);
    const ps = len - 0.075; // the pivot, along the slope
    const pn = -T - LUMBER_H * 0.5;
    const P = [lx, F.o[1] + ps * F.es[1] + pn * F.en[1], F.o[2] + ps * F.es[2] + pn * F.en[2]];
    const B = [lx, P[1] + 0.035, 0]; // the foot, a little behind the pivot
    let ax = [0, P[1] - B[1], P[2] - B[2]];
    const L = Math.hypot(ax[1], ax[2]);
    ax = [0, ax[1] / L, ax[2] / L];
    const across = [0, ax[2], -ax[1]]; // in the y-z plane, square to the leg
    const legLen = L + 0.045;
    const c = [lx, B[1] + ax[1] * (legLen / 2), B[2] + ax[2] * (legLen / 2)];
    const m = mat4.fromBasis(c[0], c[1], c[2], [1, 0, 0], across, ax);
    add(lumber(LUMBER_W, LUMBER_H, legLen, 2, side > 0 ? 0.29 : 0.83), m);
    // the bolt head on the outside of the side rail
    const head = setExtra(latheGeometry([[0.011, 0], [0.011, 0.002], [0.009, 0.0045], [0.005, 0.006], [0, 0.0065]], 16), 4);
    const bx = side * (hw + 0.0002);
    const hm = mat4.fromBasis(bx, P[1], P[2], [0, 1, 0], [0, 0, 1], [side, 0, 0]);
    parts.push(transformGeometry(head, hm));
  }
  return mergeGeometry(parts);
}

/**
 * The blacklight board's neon shapes: three diagonal bands, a pinstripe border and a ring round the
 * hole. `k` dims the colours (the paint seen by violet light); `halo` adds the soft bloom a glow map has.
 */
function neonShapes(ctx, scheme, F, kx, ks, holeX, holeY, hr, k, halo) {
  const w = ctx.canvas.width, h = ctx.canvas.height;
  const col = (c, a = 1) => `rgba(${Math.round(c[0] * 255 * k)}, ${Math.round(c[1] * 255 * k)}, ${Math.round(c[2] * 255 * k)}, ${a})`;
  const glow = (c, px) => {
    if (!halo) return;
    ctx.shadowColor = col(c, 0.9);
    ctx.shadowBlur = px;
  };
  const bw = 0.05 * kx, gap = 0.016 * kx;
  ctx.save();
  ctx.translate(F.w * 0.5 * kx, 0.46 * ks);
  ctx.rotate(0.46);
  scheme.bands.forEach((c, i) => {
    ctx.fillStyle = col(c);
    glow(c, 0.012 * kx);
    ctx.fillRect(-w, -1.5 * bw - gap + i * (bw + gap), 2 * w, bw);
  });
  ctx.restore();
  // a pinstripe border in the last colour, a thinner one inside it in the first
  const b2 = scheme.bands[2], b0 = scheme.bands[0];
  ctx.lineJoin = 'round';
  ctx.strokeStyle = col(b2);
  ctx.lineWidth = 0.009 * kx;
  glow(b2, 0.014 * kx);
  const m = 0.024 * kx;
  ctx.strokeRect(m, m, w - 2 * m, h - 2 * m);
  ctx.strokeStyle = col(b0, 0.8);
  ctx.lineWidth = 0.004 * kx;
  glow(b0, 0.008 * kx);
  const m2 = 0.044 * kx;
  ctx.strokeRect(m2, m2, w - 2 * m2, h - 2 * m2);
  // the ring round the hole
  ctx.strokeStyle = col(scheme.ring);
  ctx.lineWidth = 0.02 * kx;
  glow(scheme.ring, 0.026 * kx);
  ctx.beginPath();
  ctx.arc(holeX, holeY, hr + 0.014 * kx, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = col(b0, 0.9);
  ctx.lineWidth = 0.005 * kx;
  glow(b0, 0.012 * kx);
  ctx.beginPath();
  ctx.arc(holeX, holeY, hr + 0.04 * kx, 0, Math.PI * 2);
  ctx.stroke();
  ctx.shadowBlur = 0;
}

/**
 * The deck's glow map for scheme `look`: RGBA, the colours that fluoresce under UV and their halo,
 * transparent elsewhere; null for a scheme that does not glow. Same layout as paintDeck's canvas.
 */
export function paintGlow(geo, look, w = 768, h = 1536) {
  const scheme = SCHEMES[look] || SCHEMES[0];
  if (!scheme.glow) return null;
  const F = deckFrame(geo);
  const cv = canvas2d(w, h);
  const ctx = cv.getContext('2d');
  const kx = w / F.w, ks = h / F.len;
  ctx.clearRect(0, 0, w, h);
  neonShapes(ctx, scheme, F, kx, ks, (F.w / 2) * kx, F.sh * ks, geo.holeR * kx, 1, true);
  return cv;
}

// ---------------------------------------------------------------------------------------------
// The deck's paint, on a canvas: RGB the paint (sRGB), A where there is paint (255) or bare wood
// (0). Wear, chips and the grain showing through are the shader's (BOARD_GLSL), from the deck's
// own coordinates, so the canvas only has to be as sharp as the paint's edges.

/** Paint the deck for scheme `look` (0..2: Sunset stripe, Lake house, Blacklight). Returns a canvas `w` by `h` (x across, row 0 = front edge). */
export function paintDeck(geo, look, w = 1024, h = 2048) {
  const scheme = SCHEMES[look] || SCHEMES[0];
  const F = deckFrame(geo);
  const cv = canvas2d(w, h);
  const ctx = cv.getContext('2d');
  const R = rng(4242 + look * 97);
  const kx = w / F.w, ks = h / F.len; // px per metre
  // deck coordinates (x from the left edge, s from the front) to canvas px
  const X = (x) => (x + F.w / 2) * kx;
  const Y = (s) => s * ks;
  ctx.clearRect(0, 0, w, h);
  if (!scheme.clear) {
    ctx.fillStyle = css(scheme.deck);
    ctx.fillRect(0, 0, w, h);
  }
  const holeX = X(0), holeY = Y(F.sh);
  const hr = geo.holeR * kx;
  // a painted shape: the paint's edge wanders a hair where the tape lifted
  const band = (fn, col) => {
    ctx.fillStyle = css(col);
    ctx.beginPath();
    fn();
    ctx.fill();
  };
  if (look === 0) {
    // Sunset stripe: three bands from the lower left up across to the right, a pinstripe border,
    // and a cream ring round the hole
    const bw = 0.052 * kx, gap = 0.014 * kx;
    const ang = -0.42; // radians from across the board
    const cx = X(0), cy = Y(0.5);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    scheme.bands.forEach((c, i) => {
      ctx.fillStyle = css(c);
      const y0 = -1.5 * bw - gap + i * (bw + gap);
      ctx.fillRect(-w, y0, 2 * w, bw);
    });
    ctx.restore();
    ctx.strokeStyle = css(scheme.ring);
    ctx.lineWidth = 0.008 * kx;
    const m = 0.028 * kx;
    ctx.strokeRect(m, m, w - 2 * m, h - 2 * m);
    band(() => { ctx.arc(holeX, holeY, hr + 0.03 * kx, 0, Math.PI * 2); ctx.arc(holeX, holeY, hr, 0, Math.PI * 2, true); }, scheme.ring);
  } else if (look === 1) {
    // Lake house: a white border, a navy stripe inside it, a navy ring round the hole
    const bwid = 0.032 * kx;
    ctx.fillStyle = css(scheme.bands[0]);
    ctx.fillRect(0, 0, w, bwid);
    ctx.fillRect(0, h - bwid, w, bwid);
    ctx.fillRect(0, 0, bwid, h);
    ctx.fillRect(w - bwid, 0, bwid, h);
    ctx.strokeStyle = css(scheme.bands[1]);
    ctx.lineWidth = 0.012 * kx;
    const m = bwid + 0.022 * kx;
    ctx.strokeRect(m, m, w - 2 * m, h - 2 * m);
    band(() => { ctx.arc(holeX, holeY, hr + 0.024 * kx, 0, Math.PI * 2); ctx.arc(holeX, holeY, hr, 0, Math.PI * 2, true); }, scheme.ring);
    ctx.strokeStyle = css(scheme.bands[0]);
    ctx.lineWidth = 0.004 * kx;
    ctx.beginPath();
    ctx.arc(holeX, holeY, hr + 0.032 * kx, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    // Blacklight: near-black violet, the neon shapes drawn in a paint colour here (what the
    // violet light shows) and again, glowing, in paintGlow
    neonShapes(ctx, scheme, F, kx, ks, holeX, holeY, hr, 0.62, false);
  }
  // Bag scuffs: faint grey-brown streaks up the board from where bags land, toward the hole.
  // Drawn only over paint (source-atop keeps the bare wood bare).
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  for (let k = 0; k < 140; k++) {
    const sx = (R() - 0.5) * 0.36;
    const s0 = 0.28 + R() * 0.5;
    const ln = 0.05 + R() * 0.22;
    const drift = (R() - 0.5) * 0.06;
    const a = 0.012 + R() * 0.03;
    ctx.strokeStyle = `rgba(${60 + R() * 30 | 0}, ${50 + R() * 20 | 0}, ${40 + R() * 15 | 0}, ${a})`;
    ctx.lineWidth = (0.004 + R() * 0.03) * kx;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(X(sx), Y(s0));
    ctx.quadraticCurveTo(X(sx + drift * 0.5), Y(s0 + ln * 0.5), X(sx + drift), Y(s0 + ln));
    ctx.stroke();
  }
  // a few darker smudges where bags hit hardest
  for (let k = 0; k < 26; k++) {
    const x = (R() - 0.5) * 0.4, s = 0.35 + R() * 0.45;
    const r = (0.02 + R() * 0.05) * kx;
    const g = ctx.createRadialGradient(X(x), Y(s), 0, X(x), Y(s), r);
    g.addColorStop(0, `rgba(55, 45, 35, ${0.05 + R() * 0.06})`);
    g.addColorStop(1, 'rgba(55, 45, 35, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(X(x) - r, Y(s) - r, 2 * r, 2 * r);
  }
  ctx.restore();
  return cv;
}

/** The frame's colour and whether it is painted, for the shader: [r, g, b, painted 0|1] (sRGB). */
export function frameFinish(look) {
  const f = (SCHEMES[look] || SCHEMES[0]).frame;
  return f.paint ? [...f.paint, 1] : [...f.stain, 0];
}

/** The colour (linear) the frame's edges glow in under UV, or [0, 0, 0] for a scheme whose frame does not. */
export function frameGlow(look) {
  const e = (SCHEMES[look] || SCHEMES[0]).frame.edge;
  return e ? e.map((v) => Math.pow(v, 2.2)) : [0, 0, 0];
}

// ---------------------------------------------------------------------------------------------
// The board's materials, for the view's fragment shader. Needs the view's noise helpers
// (hash12, vnoise, fbm) above it. Each returns albedo (linear), and writes gloss (0..1) and a
// bump height to perturb the normal with.

export const BOARD_GLSL = `
// The ply's face veneer (rotary-cut birch): fine, low-contrast late-wood lines that wander along
// the length, a broad blotchy figure, and the fibres.
float plyFigure(vec2 p) {
  vec2 q = vec2(p.x, p.y * 0.12);
  float w = fbm(q * vec2(9.0, 5.0)) * 1.8 + fbm(q * vec2(30.0, 12.0) + 3.1) * 0.35;
  float b = p.x * 34.0 + w * 2.2 + sin(p.y * 2.3 + p.x * 5.0) * 0.35;
  float r = fract(b);
  float late = smoothstep(0.7, 0.88, r) * (1.0 - smoothstep(0.9, 1.0, r));
  float fibre = vnoise(vec2(p.x * 1400.0, p.y * 20.0)) * 0.6 + vnoise(vec2(p.x * 420.0, p.y * 7.0)) * 0.4;
  float blotch = fbm(p * vec2(6.0, 2.0) + 7.0);
  return clamp(late * 0.42 + (fibre - 0.5) * 0.3 + (blotch - 0.5) * 0.4 + 0.25, 0.0, 1.0);
}
// The same figure without the fibres: what still shows through a coat of paint.
float plyUnderPaint(vec2 p) {
  vec2 q = vec2(p.x, p.y * 0.12);
  float w = fbm(q * vec2(9.0, 5.0)) * 1.8;
  float r = fract(p.x * 34.0 + w * 2.2 + sin(p.y * 2.3 + p.x * 5.0) * 0.35);
  return smoothstep(0.7, 0.88, r) * (1.0 - smoothstep(0.9, 1.0, r));
}
vec3 plyColour(float g, float seed) {
  vec3 early = vec3(0.84, 0.71, 0.53);
  vec3 late = vec3(0.68, 0.52, 0.34);
  return pow(mix(early, late, g) * (0.96 + 0.05 * seed), vec3(2.2)) * 0.82;
}
// Pine lumber: growth rings cut through by the saw. along: metres along the grain; c: across.
float pineFigure(float along, vec2 c, float seed) {
  vec2 pith = vec2(-0.05 - seed * 0.07, 0.03 + seed * 0.05);
  vec2 d = c - pith;
  float r = length(d);
  r += 0.0035 * (vnoise(vec2(along * 5.0, seed * 13.0)) - 0.5) + 0.0012 * (vnoise(vec2(along * 24.0, r * 300.0)) - 0.5);
  float ring = fract(r * 150.0);
  float late = smoothstep(0.55, 0.8, ring) * (1.0 - smoothstep(0.92, 1.0, ring));
  float fibre = vnoise(vec2(along * 60.0, (c.x + c.y) * 1400.0));
  return clamp(late * 0.8 + (fibre - 0.5) * 0.25 + 0.08, 0.0, 1.0);
}
vec3 pineColour(float g) {
  return pow(mix(vec3(0.8, 0.66, 0.46), vec3(0.6, 0.42, 0.22), g), vec3(2.2));
}
// The plies seen in a cut edge: thin veneers with darker glue lines between, end grain every
// other ply.
vec3 plyEdge(float along, float depth) {
  float k = depth * 5.0;
  float ply = floor(k);
  float f = fract(k);
  float glue = 1.0 - smoothstep(0.0, 0.08, f) * smoothstep(1.0, 0.92, f);
  float endGrain = mod(ply, 2.0);
  float n = vnoise(vec2(along * (endGrain > 0.5 ? 260.0 : 60.0), depth * (endGrain > 0.5 ? 30.0 : 200.0) + ply * 7.0));
  vec3 c = mix(vec3(0.82, 0.69, 0.5), vec3(0.7, 0.55, 0.36), endGrain) * (0.9 + 0.16 * n);
  return pow(mix(c, vec3(0.42, 0.31, 0.2), glue * 0.6), vec3(2.2));
}
`;
