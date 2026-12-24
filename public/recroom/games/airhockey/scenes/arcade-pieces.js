// Arcade scene, the moving pieces: puck, mallets and goal slots as baked sprites, and what changes
// every frame as a piece moves under fixed lamps: its shadows, the lean of the knob, the glints.
// The numbers come from the same lamps the table was lit with (arcade-table.js, lamps()).

import { bakeLit } from './bake.js';
import { rng, scratches, softDisc } from './paint.js';
import { mk, free, mat, room, lamps } from './arcade-table.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const grey = (v) => { const q = Math.round(clamp(v, 0, 1) * 255); return `rgb(${q},${q},${q})`; };

export const TINT = {
  host: { body: '#ee4a06', deep: '#8f2502', edge: '#ff8a2e', knob: '#e64204' },
  guest: { body: '#0a6ae0', deep: '#053684', edge: '#42a8ff', knob: '#075fd2' },
};
const KNOB = 0.43;          // knob radius over mallet radius
const KNOB_H = 0.92;        // height of the knob's top over the table, in mallet radii

// ---------------------------------------------------------------------------------------------
// Round things

// Paints a turned profile (height by radius) at twice the size, with colour and gloss by radius too.
function turned(R, dpr, prof, colour, material, extra) {
  const r2 = R * dpr * 2, D = 4 * Math.ceil(r2 / 2 + 2 * dpr), k = D / 2;
  const alb = mk(D, D), hgt = mk(D, D), mtl = mk(D, D);
  const a = alb.getContext('2d'), h = hgt.getContext('2d'), m = mtl.getContext('2d');
  h.fillStyle = '#000'; h.fillRect(0, 0, D, D);
  m.fillStyle = material(1); m.fillRect(0, 0, D, D);
  a.fillStyle = colour(1); a.beginPath(); a.arc(k, k, r2, 0, TAU); a.fill();
  const n = Math.ceil(r2);
  for (let i = 0; i < n; i++) {
    const t = 1 - i / n, r = t * r2;
    h.fillStyle = grey(prof(t)); h.beginPath(); h.arc(k, k, r + 0.6, 0, TAU); h.fill();
    if (i % 2 === 0) {
      a.fillStyle = colour(t); a.beginPath(); a.arc(k, k, r, 0, TAU); a.fill();
      m.fillStyle = material(t); m.beginPath(); m.arc(k, k, r, 0, TAU); m.fill();
    }
  }
  if (extra) extra(a, h, m, k, r2);
  return { albedo: alb, heightMap: hgt, material: mtl };
}
function bakeRound(g, maps, heightPx, at, z) {
  const d = g.dpr, n = maps.albedo.width / 4;
  const x = d * (g.cx + g.s * at[0]), y = d * (g.cy + g.M + g.s * at[1]);
  const out = bakeLit({
    ...room(g, { sprite: true, gain: 9 }), ...maps, heightPx: heightPx * d, alpha: true, supersample: 2,
    origin: [x - n, y - n, z * d], ao: { radius: heightPx * d * 1.1, strength: 1.5, bounce: 0.7 }, emissiveGain: 1, exposure: 1.2,
  });
  if (out) out.cs = out.width / d;
  return out;
}
function mixRgb(a, b, t) {
  const p = (s) => { const n = parseInt(s.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  const A = p(a), B = p(b);
  return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',')})`;
}

const round = (t) => Math.sqrt(Math.max(0, 1 - t * t));
// Mallet, from the rim inwards: felt, a bevel up to the flange, the dish, the fillet of the stem.
const FELT = 0.965;
const baseProf = (t) => {
  if (t > FELT) return 0.1 + 0.05 * round((t - FELT) / (1 - FELT));
  if (t > 0.86) return 0.3 + 0.5 * round(Math.pow((t - 0.86) / (FELT - 0.86), 1.25));
  if (t > 0.74) return 0.8;
  if (t > 0.5) return 0.36 + 0.44 * smooth(0.5, 0.74, t);
  return 0.36 + 0.64 * Math.pow(smooth(0.47, 0.3, t), 1.4);
};
const knobProf = (t) => 0.04 + 0.96 * Math.pow(Math.max(0, 1 - Math.pow(t, 2.7)), 0.62);
const puckProf = (t) => {
  if (t > 0.84) return 0.25 + 0.75 * round(Math.pow((t - 0.84) / 0.16, 1.3));
  if (t > 0.76) return 1;
  if (t > 0.69) return 0.74 + 0.26 * smooth(0.69, 0.76, t);
  return 0.66 + 0.08 * (t / 0.69) * (t / 0.69);
};

function scuffs(a, m, k, r2, d, seed, pale, n, rough) {
  const r = rng(seed);
  a.save(); a.globalCompositeOperation = 'source-atop'; a.lineCap = 'round'; a.strokeStyle = pale;
  for (let i = 0; i < n; i++) {
    const th = r() * TAU, q = r2 * Math.sqrt(r()) * 0.97, x = k + Math.cos(th) * q, y = k + Math.sin(th) * q, l = (2 + 26 * r() * r()) * d, an = r() * TAU;
    a.globalAlpha = 0.05 + 0.24 * r() * r(); a.lineWidth = (0.4 + 0.7 * r()) * d;
    a.beginPath(); a.moveTo(x, y); a.quadraticCurveTo(x + Math.cos(an) * l * 0.5 + 2 * d, y + Math.sin(an) * l * 0.5, x + Math.cos(an) * l, y + Math.sin(an) * l); a.stroke();
  }
  a.restore();
  m.globalCompositeOperation = 'lighter';
  scratches(m, [k - r2, k - r2, 2 * r2, 2 * r2], { seed: seed + 1, count: 160, length: r2 * 0.7, width: d, color: '#f00', alpha: rough, arcs: 0.8 });
}

const MAPS = {
  base(g, side) {
    const c = TINT[side];
    return { z: g.hpx * 0.16, h: g.malletR * 0.36, maps: turned(g.malletR, g.dpr, baseProf,
      (t) => {
        if (t > FELT) return '#8f9196';
        if (t > 0.8) return mixRgb(c.body, c.edge, smooth(0.8, FELT, t) * 0.8);     // thin at the flange: light gets through
        return mixRgb(c.deep, c.body, 0.35 + 0.65 * smooth(0.36, 0.74, t));
      },
      (t) => (t > FELT ? mat(1) : mat(0.17, 0, 0.03 + 0.16 * smooth(0.82, 0.95, t))),
      (a, h, m, k, r) => scuffs(a, m, k, r * FELT, g.dpr, side === 'host' ? 41 : 42, c.edge, 70, 0.22)) };
  },
  knob(g, side) {
    const c = TINT[side];
    return { z: g.malletR * (KNOB_H - 0.4), h: g.malletR * 0.4, maps: turned(g.malletR * KNOB, g.dpr, knobProf,
      (t) => mixRgb(c.knob, c.edge, 0.1 + 0.3 * smooth(0.85, 1, t)),
      () => mat(0.17, 0, 0.03),
      (a, h, m, k, r) => scuffs(a, m, k, r, g.dpr, side === 'host' ? 43 : 44, c.edge, 26, 0.25)) };
  },
  puck(g) {
    return { z: g.hpx * 0.16, h: g.puckR * 0.36, maps: turned(g.puckR, g.dpr, puckProf,
      (t) => (t > 0.84 ? '#dc1420' : t > 0.69 ? '#cf101b' : '#c40e19'),
      (t) => mat(t > 0.7 ? 0.17 : 0.22, 0, 0.03),
      (a, h, m, k, r) => scuffs(a, m, k, r, g.dpr, 47, '#ff9a96', 30, 0.13)) };
  },
};

// A piece is lit at a few spots of the table and drawn as the blend of the spots round it, so the
// lamps slide through its bevels, and the nearer rail colours its side, as it moves.
function spotSteps(g, kind, side, xs, ys, put) {
  const set = { nx: xs.length, ny: ys.length, x0: xs[0], y0: ys[0], dx: xs[1] - xs[0] || 1, dy: ys[1] - ys[0] || 1, img: [], cs: 0 };
  let M = null;
  const all = [];
  ys.forEach((y) => xs.forEach((x) => all.push([x, y])));
  return all.map((at, i) => () => {
    if (!M) { M = MAPS[kind](g, side); put(set); }
    const cv = bakeRound(g, M.maps, M.h, at, M.z);
    if (i === all.length - 1 || !cv) { free(M.maps.albedo); free(M.maps.heightMap); free(M.maps.material); }
    if (cv) { set.img.push(cv); set.cs = cv.cs; }
    return !!cv;
  });
}
const single = (cv) => ({ nx: 1, ny: 1, x0: 0, y0: 0, dx: 1, dy: 1, img: [cv], cs: cv.cs });

// Without the bake: the same turned shapes from gradients.
function flatRound(R, dpr, stops, rim) {
  const n = 2 * Math.ceil(R + 2), cv = mk(n * dpr, n * dpr), c = cv.getContext('2d');
  cv.cs = cv.width / dpr;
  c.setTransform(dpr, 0, 0, dpr, cv.width / 2, cv.height / 2);
  const g = c.createRadialGradient(0, 0, 0, 0, 0, R);
  for (const [t, col] of stops) g.addColorStop(t, col);
  c.fillStyle = g; c.beginPath(); c.arc(0, 0, R, 0, TAU); c.fill();
  const l = c.createLinearGradient(-R * 0.8, -R * 0.8, R * 0.8, R * 0.8);
  l.addColorStop(0, `rgba(255,255,255,${rim})`); l.addColorStop(0.45, 'rgba(255,255,255,0)'); l.addColorStop(1, 'rgba(0,0,0,0.45)');
  c.strokeStyle = l; c.lineWidth = R * 0.09;
  c.beginPath(); c.arc(0, 0, R * 0.945, 0, TAU); c.stroke();
  return cv;
}

// ---------------------------------------------------------------------------------------------
// Goal slot: a chute cut through the rail, in three slices (post, a middle that stretches, post)

export const SLOT = 0.8;   // how far into the frame it goes
function slotSize(g) {
  const post = Math.ceil(g.fw * 0.62), mid = 40, h = g.fw * SLOT + 2;
  return { post, mid, w: 2 * post + mid, h };
}
function bakeSlot(g, side) {
  const { fw, dpr } = g, z = slotSize(g);
  const W = Math.round(z.w * dpr), H = Math.round(z.h * dpr);
  const top = (side === 'host' ? 1 : -1) * g.s < 0;       // at the top of this screen: painted upside down
  const alb = mk(W, H), hgt = mk(W, H), mtl = mk(W, H), all = [alb, hgt, mtl].map((c) => c.getContext('2d'));
  const [a, h, m] = all;
  for (const c of all) c.setTransform(dpr, 0, 0, top ? -dpr : dpr, 0, top ? H : 0);   // y: 2 px of bed, then outwards
  a.fillStyle = '#060607'; a.fillRect(0, 0, z.w, z.h);
  h.fillStyle = grey(0.02); h.fillRect(0, 0, z.w, z.h);
  m.fillStyle = mat(0.4); m.fillRect(0, 0, z.w, z.h);
  // a ramp of black plastic down from the bed
  for (let i = 0; i < 24; i++) { h.fillStyle = grey(0.16 * (1 - i / 24)); h.fillRect(0, 2 + (fw * 0.3 * i) / 24, z.w, fw * 0.02 + 0.3); }
  a.fillStyle = '#17181b'; a.fillRect(0, 2, z.w, fw * 0.3);
  // aluminium lip
  a.fillStyle = '#c9ccd2'; a.fillRect(0, 0, z.w, 2.6); m.fillStyle = mat(0.3, 1); m.fillRect(0, 0, z.w, 2.6);
  h.fillStyle = grey(0.17); h.fillRect(0, 0, z.w, 2.6);
  // the LED bar on the back wall
  const y0 = 2 + fw * 0.5, bh = fw * 0.17;
  a.fillStyle = '#3a0705'; a.fillRect(0, y0 - fw * 0.05, z.w, bh + fw * 0.1);
  a.fillStyle = '#ff2415'; a.fillRect(0, y0, z.w, bh);
  a.fillStyle = '#ff8a6a'; a.fillRect(0, y0 + bh * 0.3, z.w, bh * 0.4);
  m.fillStyle = mat(0.4, 0, 1); m.fillRect(0, y0, z.w, bh);
  // the far edge: the cap's cut end
  h.fillStyle = grey(0.7); h.fillRect(0, z.h - fw * 0.06, z.w, fw * 0.08);
  // posts: turned aluminium jaws, rounded where a puck may hit them
  for (const s of [0, 1]) {
    for (let i = 0; i <= 8; i++) {
      const t = i / 8, e = t * fw * 0.14;
      h.fillStyle = grey(0.55 + 0.42 * Math.sqrt(1 - (1 - t) * (1 - t)));
      const x = s ? z.w - z.post + e : -4;
      h.beginPath(); rr(h, x, 0.6 + e, z.post + 4 - e, z.h + 6, fw * 0.24); h.fill();
    }
    const x = s ? z.w - z.post : -4;
    a.fillStyle = '#cfd2d7'; a.beginPath(); rr(a, x, 0.6, z.post + 4, z.h + 6, fw * 0.24); a.fill();
    m.fillStyle = mat(0.28, 1); m.beginPath(); rr(m, x, 0.6, z.post + 4, z.h + 6, fw * 0.24); m.fill();
    const bx = s ? z.w - z.post * 0.46 : z.post * 0.46, by = 2 + fw * 0.42, r = fw * 0.13;
    a.fillStyle = '#0c0c0e'; a.beginPath(); a.arc(bx, by, r, 0, TAU); a.fill();
    h.fillStyle = grey(0.7); h.beginPath(); h.arc(bx, by, r, 0, TAU); h.fill();
    m.fillStyle = mat(0.5); m.beginPath(); m.arc(bx, by, r, 0, TAU); m.fill();
  }
  let out = null;
  const sy = side === 'host' ? 1 : -1, px = dpr * g.cx - W / 2;
  const edge = dpr * (g.cy + g.M + g.s * sy * g.hl);
  const R = room(g, { sprite: true, gain: 5 });
  const red = {
    type: 'tube', a: [px, edge + (top ? -1 : 1) * fw * 0.45 * dpr, fw * 0.55 * dpr], b: [px + W, edge + (top ? -1 : 1) * fw * 0.45 * dpr, fw * 0.55 * dpr],
    radius: 1.5 * dpr, refDist: fw * 0.6 * dpr, range: fw * 3 * dpr, color: [1, 0.07, 0.03], intensity: 0.8, shadow: false,
  };
  out = bakeLit({
    ...R, lights: [red, ...R.lights].slice(0, 8), albedo: alb, heightMap: hgt, material: mtl, heightPx: g.hpx * dpr, emissiveGain: 1.25,
    origin: [px, top ? edge - (H - 2 * dpr) : edge - 2 * dpr, 0],
  });
  if (!out) out = flatSlot(alb);
  else free(alb);
  free(hgt); free(mtl);
  out.post = z.post; out.mid = z.mid; out.w = z.w; out.h = z.h; out.top = top;
  return out;
}
const flatSlot = (alb) => alb;
function rr(c, x, y, w, h, r) {
  c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.arcTo(x + w, y, x + w, y + r, r); c.lineTo(x + w, y + h); c.lineTo(x, y + h); c.lineTo(x, y + r); c.arcTo(x, y, x + r, y, r); c.closePath();
}

// ---------------------------------------------------------------------------------------------
// Light that a short tube throws on the bed in front of it: half an oval, brightest at the wall.
// Worked out per pixel (a tube at height z over a flat floor), so it falls off as light does.

function spill(rgb, aspect) {
  const h = 72, w = Math.round(h * aspect), cv = mk(w, h), c = cv.getContext('2d'), im = c.createImageData(w, h);
  const col = rgb.split(',').map(Number), z = 0.16, L = (aspect / 2) * 0.62;
  let max = 0;
  const v = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const py = (y + 0.5) / h, px = ((x + 0.5) / w - 0.5) * aspect;
    let s = 0;
    for (let i = 0; i < 9; i++) { const tx = ((i + 0.5) / 9 - 0.5) * 2 * L; s += Math.pow((px - tx) ** 2 + py * py + z * z, -1.5); }
    const edge = (1 - smooth(0.55, 1, py)) * (1 - smooth(0.7, 1, Math.abs(px) / (aspect / 2)));
    v[y * w + x] = s * edge;
    max = Math.max(max, s * edge);
  }
  for (let i = 0; i < w * h; i++) {
    const a = Math.pow(v[i] / max, 0.62), hot = Math.pow(a, 5) * 0.4;
    for (let q = 0; q < 3; q++) im.data[i * 4 + q] = col[q] + (255 - col[q]) * hot;
    im.data[i * 4 + 3] = 255 * a * 0.9;
  }
  c.putImageData(im, 0, 0);
  return cv;
}

const STEM = {};
for (const s in TINT) STEM[s] = [0, 1, 2, 3, 4, 5, 6].map((i) => mixRgb(TINT[s].deep, TINT[s].body, 0.75 - i * 0.12));

let common = null;
function shared() {
  if (common) return common;
  common = {
    hard: softDisc(56, 5), soft: softDisc(48, 16), wide: softDisc(38, 26),
    softHost: softDisc(50, 13, '#5a1d06'), softGuest: softDisc(50, 13, '#06254f'),
    thruHost: softDisc(34, 30, '#ff8a3a'), thruGuest: softDisc(34, 30, '#3fa2ff'),
    smear: softDisc(34, 30, '#d8101c'), smearHot: softDisc(26, 24, '#ff5a3a'),
    spillRed: spill('255,40,22', 2.6), spillHost: spill('255,128,44', 2.6), spillGuest: spill('56,156,255', 2.6), spillGold: spill('255,196,60', 2.6), spillMagenta: spill('255,60,210', 2.6),
  };
  return common;
}

/** Sprites for a layout, as a list of steps (one a frame), into `out`. */
export function pieceSteps(g, out) {
  const own = g.role === 'guest' ? 'guest' : 'host', steps = [], xs = [-0.42 * g.w, 0, 0.42 * g.w];
  const at = (f) => g.gap / 2 + g.half * f;
  const py = g.solo ? [-0.87, -0.29, 0.29, 0.87].map((f) => f * g.hl) : [0.1, 0.5, 0.9].map((f) => at(f) * g.s);
  steps.push(...spotSteps(g, 'puck', '', xs, py, (s) => { out.puck = s; }));
  for (const side of ['host', 'guest']) {
    const mine = g.solo || side === own, q = side === 'host' ? 1 : -1;
    const ys = mine ? [q * at(0.25), q * at(0.88)] : [g.s * at(0.5)];
    for (const kind of ['base', 'knob']) steps.push(...spotSteps(g, kind, side, mine ? xs : [0], ys, (s) => { out[kind][side] = s; }));
    if (mine) steps.push(() => { out.slot[side] = bakeSlot(g, side); return true; });
  }
  return steps;
}
export const emptyPieces = () => ({ puck: null, base: {}, knob: {}, slot: {} });

export function flatPieces(g) {
  const p = emptyPieces();
  p.puck = single(flatRound(g.puckR, g.dpr, [[0, '#d3202a'], [0.7, '#c4141f'], [0.72, '#7d0a11'], [0.78, '#e2323b'], [0.9, '#d61a25'], [1, '#8f0c14']], 0.4));
  for (const side of ['host', 'guest']) {
    const c = TINT[side];
    p.base[side] = single(flatRound(g.malletR, g.dpr, [[0, c.deep], [0.42, c.deep], [0.74, c.body], [0.9, c.edge], [0.96, c.body], [0.965, '#84868b'], [1, '#6c6e73']], 0.35));
    p.knob[side] = single(flatRound(g.malletR * KNOB, g.dpr, [[0, c.edge], [0.5, c.knob], [1, c.deep]], 0.25));
    p.slot[side] = flatSlotFor(g, side);
  }
  return p;
}
function flatSlotFor(g, side) {
  const { fw, dpr } = g, z = slotSize(g), top = (side === 'host' ? 1 : -1) * g.s < 0;
  const cv = mk(z.w * dpr, z.h * dpr), c = cv.getContext('2d');
  c.setTransform(dpr, 0, 0, top ? -dpr : dpr, 0, top ? cv.height : 0);
  c.fillStyle = '#070708'; c.fillRect(0, 0, z.w, z.h);
  c.fillStyle = '#8e939b'; c.fillRect(0, 0, z.w, 2.4);
  c.fillStyle = 'rgba(255,40,20,0.25)'; c.fillRect(0, 2 + fw * 0.36, z.w, fw * 0.44);
  c.fillStyle = '#ff2a18'; c.fillRect(0, 2 + fw * 0.5, z.w, fw * 0.17);
  c.fillStyle = '#ff9a80'; c.fillRect(0, 2 + fw * 0.55, z.w, fw * 0.07);
  for (const s of [0, 1]) {
    const x = s ? z.w - z.post : 0, q = c.createLinearGradient(x, 0, x + z.post, z.h);
    q.addColorStop(0, '#c2c8d0'); q.addColorStop(1, '#5d626b');
    c.fillStyle = q; c.beginPath(); rr(c, x, 0.6, z.post, z.h, fw * 0.22); c.fill();
  }
  cv.post = z.post; cv.mid = z.mid; cv.w = z.w; cv.h = z.h; cv.top = top;
  return cv;
}
export function freePieces(p) {
  if (!p) return;
  if (p.puck) p.puck.img.forEach(free);
  for (const k of ['base', 'knob']) for (const s in p[k]) p[k][s].img.forEach(free);
  for (const s in p.slot) free(p.slot[s]);
}

// ---------------------------------------------------------------------------------------------
// Every frame

/**
 * The drawing side for one layout. All positions are table space; `g.s` turns directions to screen.
 * Nothing here allocates.
 */
export function createPieces() {
  const S = shared();
  let g = null, L = null;
  const o = { x: 0, y: 0 };

  function use(geo) { g = geo; L = lamps(geo); }

  // The blend of the lit spots round (tx, ty).
  function lit(ctx, set, x, y, n, tx, ty) {
    const a0 = ctx.globalAlpha, fx = clamp((tx - set.x0) / set.dx, 0, set.nx - 1), fy = clamp((ty - set.y0) / set.dy, 0, set.ny - 1);
    const ix = Math.min(fx | 0, Math.max(0, set.nx - 2)), iy = Math.min(fy | 0, Math.max(0, set.ny - 2)), u = fx - ix, v = fy - iy;
    let sum = 0;
    for (let q = 0; q < 4; q++) {
      const w = (q & 1 ? u : 1 - u) * (q & 2 ? v : 1 - v);
      if (w < 0.01) continue;
      sum += w;
      ctx.globalAlpha = a0 * (w / sum);
      ctx.drawImage(set.img[(iy + (q >> 1)) * set.nx + ix + (q & 1)], x - n / 2, y - n / 2, n, n);
    }
    ctx.globalAlpha = a0;
  }

  const disc = (ctx, cv, x, y, r, solid) => { const n = (r * 64) / solid; ctx.drawImage(cv, x - n, y - n, 2 * n, 2 * n); };
  // Screen offset of the shadow a point `h` px over the bed throws, from a lamp.
  function cast(lamp, tx, ty, h) {
    const f = (h / (lamp.z - h)) * g.s;
    o.x = (tx - lamp.x) * f;
    o.y = (ty - lamp.y) * f;
  }
  // How strongly a ceiling lamp lights this spot, 0..1.
  function keyLight(k, tx, ty) {
    const dx = tx - k.x, dy = ty - k.y, d2 = dx * dx + dy * dy + k.z * k.z;
    return Math.min(1, (k.z * k.z * k.z) / (d2 * Math.sqrt(d2)) * k.power * 1.55);
  }

  function puckShadow(ctx, sx, sy, r, tx, ty) {
    const a0 = ctx.globalAlpha, h = r * 0.34;
    ctx.globalAlpha = a0 * 0.17;
    cast(L.bar, tx, ty, h);
    disc(ctx, S.wide, sx + o.x, sy + o.y, r * 1.12, 38);
    for (let i = 0; i < L.keys.length; i++) {
      const k = L.keys[i], e = keyLight(k, tx, ty);
      if (e < 0.03) continue;
      cast(k, tx, ty, h);
      ctx.globalAlpha = a0 * Math.min(0.62, e * 1.05);
      disc(ctx, S.soft, sx + o.x, sy + o.y, r * 1.0, 50);
    }
    // afloat on a hair of air: the line of shade under its edge is thin and crisp
    ctx.globalAlpha = a0 * 0.75;
    disc(ctx, S.hard, sx, sy, r * 1.04, 57);
    ctx.globalAlpha = a0;
  }

  function puck(ctx, set, sx, sy, r, k, tx, ty) { lit(ctx, set, sx, sy, set.cs * k, tx, ty); }

  function mallet(ctx, P, side, sx, sy, R, k, tx, ty) {
    const host = side === 'host';
    // shadows: tinted, because the plastic lets some light through; the knob's falls further out
    ctx.globalAlpha = 0.2;
    cast(L.bar, tx, ty, R * 0.3);
    disc(ctx, S.wide, sx + o.x, sy + o.y, R * 1.14, 38);
    for (let i = 0; i < L.keys.length; i++) {
      const lamp = L.keys[i], e = keyLight(lamp, tx, ty);
      if (e < 0.03) continue;
      cast(lamp, tx, ty, R * 0.26);
      ctx.globalAlpha = Math.min(0.7, e * 1.15);
      disc(ctx, host ? S.softHost : S.softGuest, sx + o.x, sy + o.y, R * 0.99, 52);
      ctx.globalAlpha = Math.min(0.34, e * 0.55);
      cast(lamp, tx, ty, R * 0.56);
      disc(ctx, S.soft, sx + o.x, sy + o.y, R * KNOB, 50);
      cast(lamp, tx, ty, R * 0.7);
      disc(ctx, S.soft, sx + o.x, sy + o.y, R * KNOB * 0.98, 50);
      cast(lamp, tx, ty, R * KNOB_H * 0.9);
      disc(ctx, S.soft, sx + o.x, sy + o.y, R * KNOB * 0.96, 50);
    }
    ctx.globalAlpha = 0.72;
    disc(ctx, S.hard, sx, sy, R * 1.03, 57);
    ctx.globalAlpha = 1;
    const b = P.base[side], kn = P.knob[side], kr = R * KNOB;
    lit(ctx, b, sx, sy, b.cs * k, tx, ty);

    // the knob leans away from the eye over the middle of the table
    const f0 = (KNOB_H * R) / (L.eye.z - R * KNOB_H);
    let lx = tx * g.s * f0, ly = ty * g.s * f0;
    const len = Math.hypot(lx, ly), lim = R * 0.4;
    if (len > lim) { lx *= lim / len; ly *= lim / len; }
    // its shade in the dish, and the stem that carries it
    cast(L.keys[0], tx, ty, R * 0.34);
    ctx.globalAlpha = 0.62;
    disc(ctx, S.soft, sx + lx * 0.3 + clamp(o.x, -R * 0.16, R * 0.16), sy + ly * 0.3 + clamp(o.y, -R * 0.16, R * 0.16), kr * 1.12, 50);
    ctx.globalAlpha = 1;
    const ST = STEM[side];
    for (let i = 0; i < ST.length; i++) {
      const f = 0.34 + (0.5 * i) / ST.length;
      ctx.fillStyle = ST[i];
      ctx.beginPath(); ctx.arc(sx + lx * f, sy + ly * f, R * (0.31 - 0.04 * f), 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 0.45;
    disc(ctx, S.soft, sx + lx * 0.8, sy + ly * 0.8, kr * 0.98, 50);
    ctx.globalAlpha = 1;
    lit(ctx, kn, sx + lx, sy + ly, kn.cs * k * 1.03, tx, ty);
  }

  // The smear a fast puck leaves on the eye: its own colour, densest at the puck.
  function trail(ctx, T, m, k, rk, r) {
    const step = r * 0.42;
    let acc = step;
    for (let j = 0; j < m - 1; j++) {
      const ax = T.x[j], ay = T.y[j], bx = T.x[j + 1], by = T.y[j + 1], d = Math.hypot(bx - ax, by - ay) || 1;
      while (acc <= d) {
        const t = acc / d, f = clamp((T.f[j] + (T.f[j + 1] - T.f[j]) * t) / (T.f[m - 1] || 1), 0, 1), q = 1 - f;
        const n = r * (0.62 + 0.42 * q) * 1.9;
        ctx.globalAlpha = Math.min(1, (0.07 + 0.2 * k) * q * q * (1 + rk));
        const x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
        ctx.drawImage(rk > 0.05 ? S.smearHot : S.smear, x - n, y - n, 2 * n, 2 * n);
        acc += step;
      }
      acc -= d;
    }
  }

  function slot(ctx, P, side, cx, edge, width, top, u, level) {
    const s = P.slot[side];
    if (!s) return;
    const sw = s.width / s.w, h = s.h, x0 = cx - width / 2, y = top ? edge - h + 2 : edge - 2;
    // the mouth is the space between the posts
    ctx.drawImage(s, s.post * sw, 0, s.mid * sw, s.height, x0 - 1, y, width + 2, h);
    ctx.drawImage(s, 0, 0, s.post * sw, s.height, x0 - s.post, y, s.post, h);
    ctx.drawImage(s, (s.post + s.mid) * sw, 0, s.post * sw, s.height, x0 + width, y, s.post, h);
    if (level > 0.01) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.min(1, level);
      ctx.fillStyle = 'rgb(255,70,40)';
      const by = g.fw * 0.42, bh = g.fw * 0.3;
      ctx.fillRect(x0, top ? edge - by - bh : edge + by, width, bh);
      ctx.fillStyle = 'rgba(255,40,20,0.35)';
      ctx.fillRect(x0, top ? edge - g.fw * SLOT : edge, width, g.fw * SLOT);
    }
  }
  /** Light from a wall into the rink, centred on (x, edge). dir: the way in, as an angle. */
  function glow(ctx, kind, x, y, ang, width, depth, alpha) {
    if (alpha <= 0.01) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.drawImage(S[kind], -width / 2, 0, width, depth);
    ctx.restore();
  }

  /** One still picture of a mallet with everything on it, for the modes that stamp copies about. */
  function malletStamp(api, P, side, r) {
    return api.makeSprite(r * 4.2, (c, cx, cy) => mallet(c, P, side, cx, cy, r, r / g.malletR, 0, 0));
  }
  function puckStamp(api, P, r) {
    return api.makeSprite(P.puck.cs + 2, (c, cx, cy) => puck(c, P.puck, cx, cy, r, 1, 0, 0));
  }
  function shadowStamp(api, r) {
    return api.makeSprite(r * 3.6, (c, cx, cy) => { c.globalAlpha = 0.6; disc(c, S.soft, cx, cy, r * 1.04, 50); });
  }
  return { use, puckShadow, puck, mallet, trail, slot, glow, malletStamp, puckStamp, shadowStamp };
}
