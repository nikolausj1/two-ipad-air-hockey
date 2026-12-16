// Mini model: a cornhole board and bags, taken from the real-time 3D game (games/cornhole).
// The board's mesh is the game's own `boardGeometry`, split by its material id into parts; the
// bags are the game's own bag mesher (`createBagMesher`, `poseBag`) and cloth (`paintCloth`).
// The deck is painted by the game's `paintDeck` (look 0, Sunset stripe). One red bag plays the
// loop: it tumbles in, lands flat, slides up the deck and drops through the hole. The bag is a
// dynamic part so it can sag in the air and cup into the hole.
//
// The game is z up, y forward; the model is Y up, +Z toward the thrower: model = (x, z, 12 - y).

import { mat4, transformGeometry, mergeGeometry, rng, canvas2d } from '../../../../gl/kit.js';
import { yardGeometry, TUNING, BAG_STYLES } from '../../../../games/cornhole/tuning.js';
import { boardGeometry, deckFrame, paintDeck, frameFinish } from '../../../../games/cornhole/board.js';
import { createBagMesher, poseBag, paintCloth } from '../../../../games/cornhole/bagmesh.js';
import { SCHEMES } from '../../../../games/cornhole/theme.js';

const HAS_DOM = typeof document !== 'undefined';
const YC = 1.15; // game y that becomes model z = 0 (the board's middle)

const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

// ---------------------------------------------------------------------------------------------
// geometry helpers

/** Split a geometry (with `extra`) into one geometry per key chosen for each triangle. */
function splitBy(g, keyOf) {
  const nv = g.position.length / 3;
  const groups = new Map();
  for (let i = 0; i < g.index.length; i += 3) {
    const a = g.index[i], b = g.index[i + 1], c = g.index[i + 2];
    const key = keyOf(a, b, c);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(a, b, c);
  }
  const out = {};
  for (const [key, tris] of groups) {
    const remap = new Int32Array(nv).fill(-1);
    const verts = [];
    const index = new Uint32Array(tris.length);
    for (let k = 0; k < tris.length; k++) {
      const v = tris[k];
      if (remap[v] < 0) { remap[v] = verts.length; verts.push(v); }
      index[k] = remap[v];
    }
    const n = verts.length;
    const p = { position: new Float32Array(n * 3), normal: new Float32Array(n * 3), uv: new Float32Array(n * 2), index, src: verts };
    for (let k = 0; k < n; k++) {
      const v = verts[k];
      p.position.set(g.position.subarray(v * 3, v * 3 + 3), k * 3);
      p.normal.set(g.normal.subarray(v * 3, v * 3 + 3), k * 3);
      p.uv.set(g.uv.subarray(v * 2, v * 2 + 2), k * 2);
    }
    out[key] = p;
  }
  return out;
}

function bounds3(arr, b) {
  for (let i = 0; i < arr.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = arr[i + k];
      if (v < b.min[k]) b.min[k] = v;
      if (v > b.max[k]) b.max[k] = v;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// textures (browser only)

function paintDeckMap(geo) {
  const W = 520, H = 1024;
  const paint = paintDeck(geo, 0, W, H);
  const F = deckFrame(geo);
  const kx = W / F.w, ks = H / F.len;
  const R = rng(77);
  // the chips, worn out of the paint where bags slide in and along the edges
  const pc = canvas2d(W, H);
  const pctx = pc.getContext('2d');
  pctx.drawImage(paint, 0, 0);
  pctx.globalCompositeOperation = 'destination-out';
  const hx = W / 2, hy = F.sh * ks, hr = geo.holeR * kx;
  for (let i = 0; i < 200; i++) {
    const a = R() * Math.PI * 2;
    const rr = hr + R() * R() * 0.05 * kx;
    const front = Math.sin(a) < 0.2 ? 1 : 0.3; // more toward the front (smaller s)
    if (R() > front) continue;
    pctx.globalAlpha = 0.5 + R() * 0.5;
    pctx.beginPath();
    pctx.arc(hx + Math.cos(a) * rr, hy + Math.sin(a) * rr, (0.0012 + R() * 0.0035) * kx, 0, Math.PI * 2);
    pctx.fill();
  }
  for (let i = 0; i < 300; i++) {
    const side = Math.floor(R() * 4);
    const along = R();
    const off = R() * R() * 0.012;
    let x, y;
    if (side === 0) { x = along * W; y = off * ks; }
    else if (side === 1) { x = along * W; y = H - off * ks * 0.5; }
    else if (side === 2) { x = off * kx; y = along * H; }
    else { x = W - off * kx; y = along * H; }
    pctx.globalAlpha = 0.5 + R() * 0.5;
    pctx.beginPath();
    pctx.arc(x, y, (0.001 + R() * 0.003) * kx, 0, Math.PI * 2);
    pctx.fill();
  }
  pctx.globalAlpha = 1;
  // the plywood under the paint
  const cv = canvas2d(W, H);
  const ctx = cv.getContext('2d');
  ctx.fillStyle = 'rgb(186, 150, 105)';
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 90; i++) {
    const x = R() * W;
    ctx.strokeStyle = `rgba(${110 + R() * 30 | 0}, ${75 + R() * 20 | 0}, ${40 + R() * 20 | 0}, ${0.1 + R() * 0.18})`;
    ctx.lineWidth = 0.6 + R() * 1.5;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.bezierCurveTo(x + (R() - 0.5) * 20, H * 0.3, x + (R() - 0.5) * 20, H * 0.7, x + (R() - 0.5) * 12, H);
    ctx.stroke();
  }
  ctx.drawImage(pc, 0, 0);
  // wear in the landing zone: the paint scuffed thin and dull
  const g = ctx.createRadialGradient(W / 2, 0.55 * ks, 0, W / 2, 0.55 * ks, 0.3 * ks);
  g.addColorStop(0, 'rgba(210, 190, 160, 0.10)');
  g.addColorStop(1, 'rgba(210, 190, 160, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  return cv;
}

function paintPlyEdge() {
  const cv = canvas2d(128, 64);
  const ctx = cv.getContext('2d');
  const R = rng(5);
  for (let k = 0; k < 5; k++) {
    ctx.fillStyle = k % 2 ? 'rgb(176, 138, 92)' : 'rgb(208, 175, 128)';
    ctx.fillRect(0, (k * 64) / 5, 128, 64 / 5 + 1);
    ctx.fillStyle = 'rgba(70, 48, 28, 0.55)';
    ctx.fillRect(0, (k * 64) / 5, 128, 1.5);
    for (let i = 0; i < 40; i++) {
      ctx.fillStyle = `rgba(90, 60, 30, ${0.05 + R() * 0.1})`;
      ctx.fillRect(R() * 128, (k * 64) / 5 + R() * 11, 3 + R() * 14, 1);
    }
  }
  return cv;
}

function paintPaintedPine() {
  const cv = canvas2d(512, 128);
  const ctx = cv.getContext('2d');
  const R = rng(31);
  ctx.fillStyle = 'rgb(236, 236, 236)';
  ctx.fillRect(0, 0, 512, 128);
  for (let i = 0; i < 140; i++) {
    ctx.strokeStyle = `rgba(${R() < 0.5 ? '0,0,0' : '255,255,255'}, ${0.03 + R() * 0.07})`;
    ctx.lineWidth = 0.5 + R() * 1.6;
    const y = R() * 128;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(170, y + (R() - 0.5) * 6, 340, y + (R() - 0.5) * 6, 512, y + (R() - 0.5) * 3);
    ctx.stroke();
  }
  return cv;
}

// ---------------------------------------------------------------------------------------------

export function build(opts = {}) {
  const textures = HAS_DOM && !opts.noTextures;
  const geo = yardGeometry(TUNING);
  const F = deckFrame(geo);
  const bagR = geo.bagR;
  const alpha = Math.atan2(geo.tz, geo.ty); // the deck's slope
  const holeS = F.sh;

  // ---- the board: the game's mesh, split by material id, in model space
  const raw = boardGeometry(geo);
  const bb = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] };
  bounds3(raw.position, bb);
  const DY = -bb.min[2]; // stand it on the floor
  const G2M = new Float32Array([1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, DY, YC, 1]);
  const toModel = (x, y, z, o) => { o[0] = x; o[1] = z + DY; o[2] = YC - y; return o; };
  const board = transformGeometry(raw, G2M);
  const dn = [0, geo.nz, -geo.ny]; // the deck's normal, in model space
  const ex = board.extra;
  const es = board.extraSize;
  const split = splitBy(board, (a, b) => {
    const m = Math.round(ex[a * es]);
    if (m !== 1) return String(m);
    const nx = board.normal[a * 3], ny = board.normal[a * 3 + 1], nz = board.normal[a * 3 + 2];
    return nx * dn[0] + ny * dn[1] + nz * dn[2] < -0.9 ? '1u' : '1e';
  });
  // texture coordinates the shared materials can use
  if (split['0']) {
    const u = split['0'].uv;
    for (let k = 0; k < u.length; k += 2) { u[k] = u[k] / F.w + 0.5; u[k + 1] = u[k + 1] / F.len; }
  }
  if (split['1e']) {
    const u = split['1e'].uv;
    for (let k = 0; k < u.length; k += 2) u[k] = u[k] / 0.3;
  }
  if (split['2']) {
    const p = split['2'];
    for (let k = 0; k < p.src.length; k++) {
      const s = p.src[k];
      p.uv[k * 2] = board.uv[s * 2] * 0.9;
      p.uv[k * 2 + 1] = (ex[s * es + 1] + 0.6 * ex[s * es + 2]) * 12;
    }
  }

  // ---- bags
  const cloth = {
    red: textures ? paintCloth(BAG_STYLES[0], 1, 512) : null,
    blue: textures ? paintCloth(BAG_STYLES[1], 2, 512) : null,
  };
  const stat = createBagMesher(geo, { maxBags: 4, seg: 14 });
  const dyn = createBagMesher(geo, { maxBags: 1, seg: 14 });
  const n = geo.bagN;
  const P0 = new Float64Array(n * n * 3);
  const P1 = new Float64Array(n * n * 3);

  /** A bag flat in local space, then mapped to game space by `fn(px, py, pz, out)`. */
  function placeBag(slot, yaw, droop, seed, fn) {
    poseBag(P0, geo, 0, 0, 0, yaw, 0, droop, seed);
    const o = [0, 0, 0];
    for (let k = 0; k < n * n; k++) {
      fn(P0[k * 3], P0[k * 3 + 1], P0[k * 3 + 2], o);
      P1[k * 3] = o[0]; P1[k * 3 + 1] = o[1]; P1[k * 3 + 2] = o[2];
    }
    stat.build(slot, P1);
  }
  const onDeck = (x, s, h, px, py, pz, o) => {
    const X = x + px, S = s + py, N = h + pz;
    o[0] = X;
    o[1] = F.o[1] + S * F.es[1] + N * F.en[1];
    o[2] = F.o[2] + S * F.es[2] + N * F.en[2];
  };
  const hw = F.w / 2;
  // 0: a blue bag lying on the deck, left of the lane
  placeBag(0, 0.55, 0.004, 3, (px, py, pz, o) => onDeck(-0.165, 0.66, bagR * 0.98, px, py, pz, o));
  // 1: a red bag hanging half over the right-hand edge, the corn pulling its far half down
  placeBag(1, -0.18, 0.003, 7, (px, py, pz, o) => {
    const edge = hw, rho = 0.014, r0 = bagR * 0.98;
    const X = 0.328 + px; // the bag's middle is a little past the edge
    const u = X - edge;
    let x = X, h = r0;
    if (u > 0) {
      const rr = rho + r0;
      const a = Math.min(u / rr, Math.PI / 2);
      x = edge + rr * Math.sin(a);
      h = -rho + rr * Math.cos(a);
      if (u / rr > Math.PI / 2) h -= (u - rr * Math.PI / 2) * 1.0;
    }
    onDeck(0, 0.46, 0, 0, py, 0, o);
    o[0] = x;
    // h is the height above the deck plane: along the deck's normal
    o[1] += h * F.en[1];
    o[2] += h * F.en[2];
  });
  // 2: a blue bag on the grass beside the front of the board
  placeBag(2, 0.9, 0.006, 11, (px, py, pz, o) => { o[0] = -0.5 + px; o[1] = 0.72 + py; o[2] = bagR * 0.97 + pz; });
  // 3: another red bag on the grass in front, a little skewed
  placeBag(3, -0.35, 0.005, 13, (px, py, pz, o) => { o[0] = 0.42 + px; o[1] = 0.62 + py; o[2] = bagR * 0.97 + pz; });

  const sliceBag = (mesher, slot, buildFull) => {
    const V = mesher.V, I = mesher.I;
    const g = {
      position: mesher.positions.slice(slot * V * 3, (slot + 1) * V * 3),
      normal: mesher.normals.slice(slot * V * 3, (slot + 1) * V * 3),
      uv: mesher.uvs.slice(slot * V * 2, (slot + 1) * V * 2),
      index: mesher.indices.slice(slot * I, (slot + 1) * I),
    };
    for (let k = 0; k < g.index.length; k++) g.index[k] -= slot * V;
    return buildFull ? transformGeometry(g, G2M) : g;
  };
  const bagBlue = mergeGeometry([sliceBag(stat, 0, true), sliceBag(stat, 2, true)]);
  const bagRedStatic = mergeGeometry([sliceBag(stat, 1, true), sliceBag(stat, 3, true)]);

  // the thrown bag, red, local and flat (z up), moved by a node
  dyn.build(0, (poseBag(P0, geo, 0, 0, 0, 0, 0, 0.01, 21), P0));
  const dynGeom = {
    position: dyn.positions.slice(0, dyn.V * 3),
    normal: dyn.normals.slice(0, dyn.V * 3),
    uv: dyn.uvs.slice(0, dyn.V * 2),
    index: dyn.indices.slice(0, dyn.I),
  };

  // ---- materials
  const frameCol = frameFinish(0).slice(0, 3);
  const materials = {
    deck: { color: [1, 1, 1], map: textures ? paintDeckMap(geo) : null, rough: 0.42, coat: 0.45 },
    plyEdge: { color: [1, 1, 1], map: textures ? paintPlyEdge() : null, repeat: true, rough: 0.85 },
    plyBare: { color: [0.55, 0.42, 0.28], rough: 0.9 },
    hole: { color: [0.5, 0.37, 0.24], rough: 0.8 },
    frame: { color: frameCol, map: textures ? paintPaintedPine() : null, repeat: true, rough: 0.5, coat: 0.15 },
    steel: { color: [0.62, 0.62, 0.64], rough: 0.4, metal: 1 },
    clothRed: { color: [1, 1, 1], map: cloth.red, rough: 0.95 },
    clothBlue: { color: [1, 1, 1], map: cloth.blue, rough: 0.95 },
  };
  const parts = [];
  const add = (geometry, material, extra) => parts.push({ geometry, material, ...extra });
  const clean = (g) => ({ position: g.position, normal: g.normal, uv: g.uv, index: g.index });
  if (split['0']) add(clean(split['0']), 'deck');
  if (split['1e']) add(clean(split['1e']), 'plyEdge');
  if (split['1u']) add(clean(split['1u']), 'plyBare');
  if (split['3']) add(clean(split['3']), 'hole');
  if (split['2']) add(clean(split['2']), 'frame');
  if (split['4']) add(clean(split['4']), 'steel');
  add(bagBlue, 'clothBlue');
  add(bagRedStatic, 'clothRed');
  const dynPart = { geometry: dynGeom, material: 'clothRed', node: 'bag', dynamic: true };
  parts.push(dynPart);

  // ---- the loop
  const LOOP = 3.8;
  const G = 7; // m/s^2, the fall through the hole
  const aP = [0, 0, 0];
  // the start (in the air, in front of the board) and the landing point on the deck, in model space
  const start = toModel(0.06, 0.3, 0.46, [0, 0, 0]);
  const sL = 0.25, xL = 0.035;
  const deckPt = (x, s, h, o) => toModel(x, F.o[1] + s * F.es[1] + h * F.en[1], F.o[2] + s * F.es[2] + h * F.en[2], o);
  const sE = holeS - 0.075; // where it comes to a stop at the lip
  const hOn = bagR * 0.97;
  const Rm = new Float32Array(16);

  // state of the thrown bag at loop time t: model position, yaw, tilt, droop, squash, scale
  const st = { x: 0, y: 0, z: 0, yaw: 0, tilt: 0, droop: 0, sy: 1, sxz: 1, k: 0 };
  function state(t) {
    st.sy = 1; st.sxz = 1; st.droop = 0;
    const k = ss(0, 0.28, t) * (1 + 0.1 * Math.sin(Math.PI * ss(0, 0.28, t)));
    const fadeOut = 1 - ss(3.3, 3.55, t);
    st.k = Math.max(0, k * fadeOut);
    const tFl = 1.15;
    deckPt(xL, sL, hOn, aP);
    if (t < tFl) {
      const u = t / tFl;
      const e = u;
      st.x = lerp(start[0], aP[0], e);
      st.z = lerp(start[2], aP[2], e);
      st.y = lerp(start[1], aP[1], e) + 4 * 0.2 * u * (1 - u);
      st.yaw = 0.9 * (1 - u) * (1 - u);
      st.tilt = alpha - 2 * Math.PI * (1 - ss(0, 1, u * 0.96 + 0.04 * u * u));
      st.droop = 0.014 + 0.007 * Math.sin(t * 13) * (1 - u);
    } else if (t < 2.4) {
      const tau = (t - tFl) / (2.4 - tFl);
      const e = 1 - (1 - tau) * (1 - tau);
      const s = lerp(sL, sE, e);
      const x = xL * (1 - ss(0, 1, tau));
      deckPt(x, s, hOn, aP);
      st.x = aP[0]; st.y = aP[1]; st.z = aP[2];
      st.yaw = -0.14 * ss(0, 1, tau);
      st.tilt = alpha;
      const lt = t - tFl;
      if (lt < 0.2) {
        const q = lt / 0.2;
        const sq = Math.sin(Math.PI * q) * (1 - q * 0.3);
        st.sy = 1 - 0.2 * sq;
        st.sxz = 1 + 0.07 * sq;
        st.droop = 0.014 * (1 - q) + 0.002;
      }
    } else {
      const u = (t - 2.4) / 0.6;
      const tip = ss(0.1, 0.75, u);
      const s = sE + 0.06 * ss(0, 0.8, u);
      deckPt(0, s, hOn, aP);
      const ft = Math.max(0, t - 2.4 - 0.27);
      const drop = 0.5 * G * ft * ft;
      st.x = aP[0]; st.z = aP[2] + 0.0;
      st.y = Math.max(aP[1] - drop, bagR + 0.001);
      st.yaw = -0.14 + 0.1 * tip;
      const flat = ss(0.1, 0.3, ft); // below the deck it flops flat on the grass
      st.tilt = lerp(alpha - 0.95 * tip, 0, flat);
      st.droop = -0.04 * tip * (1 - flat) + 0.004 * flat;
      const sq = ss(0.3, 0.7, u);
      st.sxz = 1 - 0.22 * sq * (1 - flat);
    }
    if (st.k <= 0.0001) {
      // hidden: always the same place, so the wrap is exact
      st.x = start[0]; st.y = start[1]; st.z = start[2];
    }
  }

  function writeNode(m) {
    const k = st.k;
    const c = Math.cos(st.yaw), s = Math.sin(st.yaw), cb = Math.cos(st.tilt), sb = Math.sin(st.tilt);
    // R = Rx(tilt) * Ry(yaw)
    const r00 = c, r01 = 0, r02 = s;
    const r10 = sb * s, r11 = cb, r12 = -sb * c;
    const r20 = -cb * s, r21 = sb, r22 = cb * c;
    const sx = st.sxz * k, sy = st.sy * k, sz = st.sxz * k;
    m[0] = r00 * sx; m[1] = r10 * sx; m[2] = r20 * sx; m[3] = 0;
    m[4] = -r02 * sz; m[5] = -r12 * sz; m[6] = -r22 * sz; m[7] = 0;
    m[8] = r01 * sy; m[9] = r11 * sy; m[10] = r21 * sy; m[11] = 0;
    m[12] = st.x; m[13] = st.y; m[14] = st.z; m[15] = 1;
  }

  function pose(t, out) {
    t = ((t % LOOP) + LOOP) % LOOP;
    state(t);
    const m = out.node('bag');
    writeNode(m);
    poseBag(P0, geo, 0, 0, 0, 0, 0, st.droop, 21);
    dyn.build(0, P0);
    dynGeom.position.set(dyn.positions);
    dynGeom.normal.set(dyn.normals);
    out.touch(dynPart);
  }

  // ---- bounds: everything, over the whole loop
  const B = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] };
  for (const p of parts) if (!p.dynamic) bounds3(p.geometry.position, B);
  {
    const fake = { node: () => Rm, touch() {}, glow() {} };
    const q = [0, 0, 0];
    for (let i = 0; i <= 80; i++) {
      pose((i / 80) * LOOP * 0.9999, fake);
      if (st.k < 0.05) continue;
      const pos = dynGeom.position;
      for (let v = 0; v < pos.length; v += 3) {
        mat4.transformPoint(Rm, pos[v], pos[v + 1], pos[v + 2], q);
        for (let k = 0; k < 3; k++) { if (q[k] < B.min[k]) B.min[k] = q[k]; if (q[k] > B.max[k]) B.max[k] = q[k]; }
      }
    }
  }
  for (let k = 0; k < 3; k++) { if (start[k] < B.min[k]) B.min[k] = start[k]; if (start[k] > B.max[k]) B.max[k] = start[k]; }
  const pad = 0.003;
  for (let k = 0; k < 3; k++) { B.min[k] -= pad; B.max[k] += pad; }
  B.min[1] = Math.min(B.min[1], 0);

  return {
    id: 'cornhole',
    bounds: B,
    frames: {
      whole: { target: [0, 0.12, 0.05], radius: 0.78, yaw: 0.62, pitch: 0.58 },
      play: { target: [0, 0.2, -0.05], radius: 0.74, yaw: 0.3, pitch: 0.5 },
    },
    materials,
    parts,
    loop: LOOP,
    rest: 2.33,
    pose,
  };
}
