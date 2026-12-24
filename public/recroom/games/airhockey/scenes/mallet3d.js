// Air Hockey, the 3D mallets for Arcade and Retro: true solids, drawn live in a small WebGL2 canvas and
// laid into the view's 2D canvas from the scenes' mallet hooks. Styles 1 to 4 are defined in
// mallet-shapes.js. Each table has its own (TABLE_STYLE). Style 0 is the scenes' own sprites, which is
// also what is drawn whenever this file cannot (no WebGL2, a lost context, shaders still compiling or refused).
//
// The lamps, the ceiling, the exposure and the table's picture all come from the scene that lit the
// table (bakeLit's own description of the room), so a mallet stands in the same light as its table.

import { MALLET_STYLES, FIELD, STRIP, buildStyle, lin } from './mallet-shapes.js';
import { VS, FS_SHADOW, FS_BODY } from './mallet-glsl.js';
import { rng, fbmCanvas } from './paint.js';

export { MALLET_STYLES };
/** The style each table plays with (the owner's picks, 2026-12-23): Tournament on Arcade, Clear on Retro. */
const TABLE_STYLE = { arcade: 2, retro: 3 };
let forced = -1;             // the dev pages may put one style on every table; -1: each table's own
/** The style `table` ('arcade' | 'retro') draws: 0 is the scene's own sprites, 1 to 4 the solids. */
export const malletStyle = (table) => (forced >= 0 ? forced : TABLE_STYLE[table] || 0);
/** For the dev pages: style n (0 to 4) on every table. Anything else gives each table its own again. */
export function setMalletStyle(n) {
  forced = Number.isInteger(n) && n >= 0 && n < MALLET_STYLES.length ? n : -1;
  return forced;
}

const EYE = 2.8;            // the eye's height over the table, in the distance from its middle to a corner: a longer
                            // table (two iPads) is seen from higher up, so a mallet leans no more at its ends
let detailR = 0;             // the lab's own number of pixels, when it asks for one
const BODY_R = 180;        // most body pixels to a radius (it is drawn at twice the screen's and shrunk)
const SHADOW_R = 64;
const BG = { arcade: { spec: 1, dust: '#8d8a84' }, retro: { spec: 1, dust: '#9b8a6b' } };

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
let said = false;
function say(m) { if (!said && typeof console !== 'undefined') { said = true; console.warn('mallet3d: ' + m); } }

// ---------------------------------------------------------------------------------------------
// The GPU side, shared by every view

let G = null, dead = false;
function gpu() {
  if (G && !G.gl.isContextLost()) return G;
  if (dead || typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = 1200; cv.height = 1000;
  let gl = null;
  try {
    // preserveDrawingBuffer: a mallet that has not moved is drawn again from last frame's pixels
    gl = cv.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true });
  } catch { gl = null; }
  if (!gl) { dead = true; say('no WebGL2, keeping the sprites'); return null; }
  const g = { cv, gl, par: gl.getExtension('KHR_parallel_shader_compile'), progs: {}, styles: new Map(), slots: new Map(), rowH: 0, det: null, gen: 0, draws: 0, px: 0 };
  cv.addEventListener('webglcontextlost', () => { if (G === g) { G = null; say('the context was lost, back to the sprites'); if (++losses > 2) dead = true; } });
  gl.bindVertexArray(gl.createVertexArray());
  gl.disable(gl.BLEND);
  G = g;
  return g;
}
let losses = 0;

function start(g, name, fs) {
  const gl = g.gl, sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const p = gl.createProgram(), v = sh(gl.VERTEX_SHADER, VS), f = sh(gl.FRAGMENT_SHADER, fs);
  gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
  return (g.progs[name] = { p, v, f, u: null, t: performance.now() });
}
// The two programs of a style, or null while they compile.
function programs(g, clear) {
  const gl = g.gl, k = clear ? 'Clear' : '';
  const out = [];
  for (const n of ['shadow', 'body']) {
    const src = n === 'shadow' ? FS_SHADOW : FS_BODY;
    const e = g.progs[n + k] || start(g, n + k, clear ? src.replace('#version 300 es', '#version 300 es\n#define CLEAR') : src);
    out.push(e);
  }
  for (const e of out) {
    if (e.u) continue;
    if (g.par && !gl.getProgramParameter(e.p, g.par.COMPLETION_STATUS_KHR)) return null;
    if (!gl.getProgramParameter(e.p, gl.LINK_STATUS)) {
      say('a shader was refused, keeping the sprites: ' + (gl.getShaderInfoLog(e.f) || gl.getProgramInfoLog(e.p)));
      dead = true;
      return null;
    }
    e.u = {};
    const n = gl.getProgramParameter(e.p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const nm = gl.getActiveUniform(e.p, i).name; e.u[nm.replace('[0]', '')] = gl.getUniformLocation(e.p, nm); }
    gl.deleteShader(e.v); gl.deleteShader(e.f);
    gl.useProgram(e.p);
    ['uField', 'uStrip', 'uTab', 'uEnv', 'uDet'].forEach((s, i) => { if (e.u[s]) gl.uniform1i(e.u[s], i); });
  }
  return out;
}

function texture(gl, wrap, min) {
  const t = gl.createTexture();
  gl.activeTexture(gl.TEXTURE7);
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return t;
}
function picture(gl, cv) {
  const t = texture(gl, gl.CLAMP_TO_EDGE, gl.LINEAR_MIPMAP_LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, cv);
  gl.generateMipmap(gl.TEXTURE_2D);
  return t;
}
function floats(gl, w, h, data) {
  const t = texture(gl, gl.CLAMP_TO_EDGE, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.FLOAT, data);
  return t;
}
function styleTex(g, table, n) {
  const e = buildStyle(table, n);
  let t = g.styles.get(e.key);
  if (!t) { t = { e, field: floats(g.gl, FIELD.w, FIELD.h, e.field), strip: floats(g.gl, STRIP.w, STRIP.rows, e.strip) }; g.styles.set(e.key, t); }
  return t;
}

// Hand scratches, blotches and scuffs, one picture for every mallet. rg: which way a scratch's walls
// lean, so it shows only when a lamp stands across it. b: blotches. a: scuffs.
function detail(g) {
  if (g.det) return g.det;
  const N = 512, mk = (f) => { const c = document.createElement('canvas'); c.width = c.height = N; const k = c.getContext('2d', { willReadFrequently: true }); k.fillStyle = f; k.fillRect(0, 0, N, N); k.lineCap = 'round'; return k; };
  const r = rng(77), n = mk('rgb(128,128,128)'), s = mk('#000');
  for (let i = 0; i < 620; i++) {   // arcs of all sizes: cloths and sleeves go round
    const a = r() * 6.283, R = 60 + r() * r() * 900, x = r() * N, y = r() * N, l = (20 + r() * r() * 260) / R, k = 40 + 87 * r() * r();
    n.strokeStyle = `rgb(${128 + Math.cos(a) * k},${128 + Math.sin(a) * k},128)`; n.globalAlpha = 0.35 + 0.65 * r(); n.lineWidth = 0.7 + r() * r() * 1.3;
    n.beginPath(); n.arc(x - Math.cos(a) * R, y - Math.sin(a) * R, R, a - l / 2, a + l / 2); n.stroke();
  }
  for (let i = 0; i < 150; i++) {   // where it met rails, pucks and the floor
    const x = r() * N, y = r() * N, a = r() * 6.283, l = 3 + r() * r() * 60, m = 1 + (r() * 4 | 0);
    s.strokeStyle = '#fff';
    for (let j = 0; j < m; j++) { s.globalAlpha = 0.12 + 0.6 * r() * r(); s.lineWidth = 0.6 + r() * r() * 3; const q = (r() - 0.5) * 7; s.beginPath(); s.moveTo(x - Math.sin(a) * q, y + Math.cos(a) * q); s.lineTo(x - Math.sin(a) * q + Math.cos(a) * l * (0.5 + r()), y + Math.cos(a) * q + Math.sin(a) * l * (0.5 + r())); s.stroke(); }
  }
  s.fillStyle = '#fff';
  for (let i = 0; i < 420; i++) { s.globalAlpha = 0.2 + 0.7 * r(); s.beginPath(); s.arc(r() * N, r() * N, 0.5 + r() * r() * 1.8, 0, 7); s.fill(); }
  const f = fbmCanvas(N, N, { seed: 5, scale: 90, octaves: 6, gain: 0.62, contrast: 1.7, tile: true });
  const A = n.getImageData(0, 0, N, N).data, B = f.getContext('2d').getImageData(0, 0, N, N).data, C = s.getImageData(0, 0, N, N).data;
  const d = new Uint8Array(N * N * 4);
  for (let i = 0; i < d.length; i += 4) { d[i] = A[i]; d[i + 1] = A[i + 1]; d[i + 2] = B[i]; d[i + 3] = C[i]; }
  f.width = n.canvas.width = s.canvas.width = 0;
  const gl = g.gl;
  g.det = texture(gl, gl.MIRRORED_REPEAT, gl.LINEAR_MIPMAP_LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, d);
  gl.generateMipmap(gl.TEXTURE_2D);
  return g.det;
}

// ---------------------------------------------------------------------------------------------
// The lamps, as bake.js packs them: a lamp's intensity is what a pale surface right under it gets

function unit(l, d) {   // light on a facing surface at distance d for radiance 1
  if (l.type === 'tube') {
    const len = Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]), hp = Math.max(d, l.radius * 0.7), t = Math.atan(len / 2 / hp);
    return ((2 * l.radius) / (Math.PI * hp)) * (Math.sin(t) * Math.cos(t) + t) * 0.8;
  }
  if (l.type === 'rect') return (4 * l.halfW * l.halfH) / (Math.PI * d * d) * 0.8;
  return (l.radius * l.radius) / (d * d);
}

/**
 * One view's mallets on one table ('arcade' | 'retro').
 * use(o): o.room is what the scene hands bakeLit (frame px), o.bed the playfield's height in it,
 *   o.w the table's width and o.hl half its length in frame px, o.map [ax, bx, ay, by] frame px to the table picture's 0..1.
 * table(key, paint): the finished table's picture, painted only when key changes; paint(w) returns
 *   { cv, own } (own: free it after the upload). Call it before draw.
 */
export function createMallets(table) {
  const style = () => malletStyle(table);
  let room = null, eye = null, map = null, W = 1, lamps = [], tubes = [], tab = null, tabKey = '', envTex = null, owner = null, stamp = 0;
  // scratch, so that a frame allocates nothing
  const sd = new Float32Array(24), sc = new Float32Array(24), la = new Float32Array(16), lb = new Float32Array(16), lc = new Float32Array(12);
  const ta = new Float32Array(24), tb = new Float32Array(24), tc = new Float32Array(18), rect = new Float32Array(4), box = new Float32Array(4);
  let ns = 0;

  function use(o) {
    room = o.room; W = o.w; map = o.map; stamp++;
    eye = [room.eye[0], room.eye[1], EYE * Math.hypot(W / 2, o.hl)];
    lamps = []; tubes = [];
    for (const l of room.lights) {
      const c = l.color || [1, 1, 1];
      if (l.type === 'tube') {
        const k = l.intensity / unit(l, l.refDist);
        tubes.push({ a: [l.a[0], l.a[1], l.a[2] - o.bed], b: [l.b[0], l.b[1], l.b[2] - o.bed], r: l.radius * 1, range: l.range, c: c.map((v) => v * k) });
      } else {
        const q = { rect: l.type === 'rect', pos: [l.pos[0], l.pos[1], l.pos[2] - o.bed], r: l.radius, hw: l.halfW, hh: l.halfH, cos: Math.cos(l.rot || 0), sin: Math.sin(l.rot || 0) };
        const k = l.intensity / unit({ ...l }, q.pos[2]);
        q.c = c.map((v) => v * k);
        lamps.push(q);
      }
    }
  }

  function ready() {
    const n = style();
    if (!n || !room) return null;
    const g = gpu();
    if (!g) return null;
    const clear = !!buildStyle(table, n).def.clear, p = programs(g, clear);
    return p && tab && owner === g ? p : null;
  }

  function setTable(key, paint) {
    const n = style(), g = n ? gpu() : null;
    if (!g) return;
    const clear = !!buildStyle(table, n).def.clear, k = key + (clear ? '|full' : '');
    if (owner === g && k === tabKey) return;
    if (owner === g && tab) g.gl.deleteTexture(tab);
    if (owner !== g) envTex = null;
    owner = g; tabKey = k; stamp++;
    const c = paint(clear ? 2048 : 512);
    tab = picture(g.gl, c.cv);
    tab.w = c.cv.width;
    if (c.own) c.cv.width = 0;
    if (!envTex) envTex = picture(g.gl, room.env.canvas);
  }

  // The lamps seen from a mallet of radius R at (x, y), in its own units.
  function aim(x, y, R) {
    ns = 0;
    for (let i = 0; i < lamps.length && i < 4; i++) {
      const l = lamps[i], n = l.rect ? 3 : 1, k = 1 / R;
      la[i * 4] = (l.pos[0] - x) * k; la[i * 4 + 1] = (l.pos[1] - y) * k; la[i * 4 + 2] = l.pos[2] * k; la[i * 4 + 3] = (l.r || 0) * k;
      lb[i * 4] = l.rect ? l.hw * k : 0; lb[i * 4 + 1] = l.rect ? l.hh * k : 0; lb[i * 4 + 2] = l.cos; lb[i * 4 + 3] = l.sin;
      const rad = Math.min(1, 26 / Math.max(l.c[0], l.c[1], l.c[2]));   // what a mirror shows: film clips it long before this
      for (let q = 0; q < 3; q++) lc[i * 3 + q] = l.c[q] * rad * BG[table].spec;
      for (let j = 0; j < n && ns < 6; j++, ns++) {
        const f = n === 1 ? 0 : (j === 0 ? 0 : j === 1 ? -0.667 : 0.667) * l.hh;
        const dx = l.pos[0] - l.sin * f - x, dy = l.pos[1] + l.cos * f - y, dz = l.pos[2], d = Math.hypot(dx, dy, dz);
        const e = l.rect ? ((4 * l.hw * l.hh) / 3 / (Math.PI * d * d)) * (dz / d) : (l.r * l.r) / (d * d);
        sd[ns * 4] = dx / d; sd[ns * 4 + 1] = dy / d; sd[ns * 4 + 2] = dz / d;
        sd[ns * 4 + 3] = l.rect ? Math.sqrt((4 * l.hw * l.hh) / 3 / Math.PI) / d : l.r / d;
        for (let q = 0; q < 3; q++) sc[ns * 4 + q] = l.c[q] * e;
        sc[ns * 4 + 3] = j === 0 ? (l.rect ? 1.8 : 1) : 0;   // the middle sample stands for the whole lamp where one shadow has to do
      }
    }
    for (let i = 0; i < tubes.length && i < 6; i++) {
      const t = tubes[i], k = 1 / R;
      ta[i * 4] = (t.a[0] - x) * k; ta[i * 4 + 1] = (t.a[1] - y) * k; ta[i * 4 + 2] = t.a[2] * k; ta[i * 4 + 3] = t.r * k;
      tb[i * 4] = (t.b[0] - x) * k; tb[i * 4 + 1] = (t.b[1] - y) * k; tb[i * 4 + 2] = t.b[2] * k; tb[i * 4 + 3] = t.range * k;
      for (let q = 0; q < 3; q++) tc[i * 3 + q] = t.c[q];
    }
  }
  const grow = (x, y, r) => { box[0] = Math.min(box[0], x - r); box[1] = Math.min(box[1], y - r); box[2] = Math.max(box[2], x + r); box[3] = Math.max(box[3], y + r); };

  // Draw one layer of a mallet into the shared canvas at (ox, oy); returns nothing, sizes are in `out`.
  function pass(g, pr, t, s, x, y, R, res, ox, oy, body) {
    const { gl } = g, u = pr.u, e = t.e, d = e.def, gw = Math.max(1, Math.ceil((box[2] - box[0]) * res)), gh = Math.max(1, Math.ceil((box[3] - box[1]) * res));
    gl.useProgram(pr.p);
    gl.viewport(ox, g.cv.height - oy - gh, gw, gh);
    rect[0] = box[0]; rect[1] = box[1]; rect[2] = gw / res; rect[3] = gh / res;
    gl.uniform4fv(u.uRect, rect);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t.field);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, t.strip);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, tab);
    gl.uniform4f(u.uTabM, map[0] * R, map[2] * R, map[0] * x + map[1], map[2] * y + map[3]);
    gl.uniform1f(u.uTabLod, Math.log2(Math.max(1e-3, map[0] * R * tab.w)));
    gl.uniform4f(u.uF, 1 / FIELD.r1, FIELD.z0, 1 / (FIELD.z1 - FIELD.z0), FIELD.r1);
    gl.uniform3f(u.uEye, (eye[0] - x) / R, (eye[1] - y) / R, eye[2] / R);
    gl.uniform1f(u.uTop, e.top + 0.004);
    gl.uniform1f(u.uSide, s);
    gl.uniform1i(u.uNS, ns); gl.uniform4fv(u.uSd, sd); gl.uniform4fv(u.uSc, sc);
    gl.uniform1i(u.uNT, Math.min(6, tubes.length)); gl.uniform4fv(u.uTa, ta); gl.uniform4fv(u.uTb, tb); gl.uniform3fv(u.uTc, tc);
    const a = room.ambient;
    gl.uniform3f(u.uAmb, a.color[0] * a.intensity, a.color[1] * a.intensity, a.color[2] * a.intensity);
    gl.uniform1f(u.uExp, room.exposure);
    const tint = t.tint || (t.tint = d.mats.body.color.map(lin)), ab = d.absorb ? d.absorb[s] : null;
    if (ab) gl.uniform3f(u.uAbsorb, ab[0], ab[1], ab[2]);
    gl.uniform3f(u.uTint, tint[s][0], tint[s][1], tint[s][2]);
    if (body) {
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, envTex);
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, detail(g));
      gl.activeTexture(gl.TEXTURE0);
      const E = room.env, ex = E.rect[2] - E.rect[0], ey = E.rect[3] - E.rect[1];
      gl.uniform4f(u.uEnvM, R / ex, R / ey, (x - E.rect[0]) / ex, (y - E.rect[1]) / ey);
      gl.uniform3f(u.uEnvK, E.z / R, E.gain, (E.canvas.width / ex) * R);
      gl.uniform1i(u.uNL, Math.min(4, lamps.length)); gl.uniform4fv(u.uLa, la); gl.uniform4fv(u.uLb, lb); gl.uniform3fv(u.uLc, lc);
      gl.uniform4f(u.uW1, d.line, d.scuff, d.dust, d.wear);
      gl.uniform4f(u.uW2, d.scratch, d.thin, d.lathe || 0, e.length);
      const du = t.dust || (t.dust = lin(BG[table].dust));
      gl.uniform3f(u.uDust, du[0], du[1], du[2]);
      gl.uniform1f(u.uCloud, d.cloud || 0);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    g.draws++; g.px += gw * gh;
    return gw * 65536 + gh;
  }

  // A slot is a mallet's two pictures in the shared canvas: body on the left, shadow on the right.
  function render(g, ps, name, s, x, y, R) {
    let q = g.slots.get(name);
    if (!q) { q = { i: g.slots.size, stamp: -1, who: null, x: 0, y: 0, R: 0, style: 0, gen: -1, b: new Float32Array(6), s: new Float32Array(6), oy: 0 }; g.slots.set(name, q); }
    const st = style();
    if (q.who === table && q.stamp === stamp && q.owner === room && q.gen === g.gen && q.style === st && Math.abs(q.x - x) < 0.02 && Math.abs(q.y - y) < 0.02 && Math.abs(q.R - R) < 0.01) return q;
    const t = styleTex(g, table, st), e = t.e, br = detailR || Math.min(BODY_R, R * 2), sr = detailR ? detailR * 0.4 : Math.min(SHADOW_R, R * 0.75);
    // each slot has a row of its own; a bigger mallet than ever makes the rows taller and every slot stale
    const rowH = Math.ceil(Math.max(br * 3.1, sr * 7.3)) + 4, cw = Math.ceil(br * 3.1 + sr * 7.3) + 8, need = Math.max(rowH, g.rowH);
    if (need > g.rowH || g.cv.height < need * (q.i + 1) || g.cv.width < cw) {
      g.rowH = need; g.gen++;
      g.cv.width = Math.max(g.cv.width, cw); g.cv.height = Math.max(need * Math.max(2, g.slots.size), need * (q.i + 1));
    }
    q.oy = q.i * g.rowH;
    aim(x, y, R);
    const gl = g.gl;   // nothing old may be left beside the new pictures: scaling them would pull it in
    gl.enable(gl.SCISSOR_TEST); gl.scissor(0, g.cv.height - q.oy - g.rowH, g.cv.width, g.rowH); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.SCISSOR_TEST);
    const ex = (x - eye[0]) / R, ey = (y - eye[1]) / R, k = e.top / (eye[2] / R - e.top);
    box[0] = box[1] = 1e9; box[2] = box[3] = -1e9;
    grow(0, 0, 1.03); grow(ex * k * 0.45, ey * k * 0.45, 1.03 + k * 0.45); grow(ex * k, ey * k, e.topR * (1 + k) + 0.03);
    let n = pass(g, ps[1], t, s, x, y, R, br, 2, q.oy + 2, true);
    q.b[0] = 2; q.b[1] = q.oy + 2; q.b[2] = (n / 65536) | 0; q.b[3] = n % 65536; q.b[4] = box[0]; q.b[5] = box[1]; q.br = br;
    box[0] = box[1] = 1e9; box[2] = box[3] = -1e9;
    grow(0, 0, 1.8);
    for (let i = 0; i < ns; i++) { const h = e.top / Math.max(0.2, sd[i * 4 + 2]); grow(-sd[i * 4] * h, -sd[i * 4 + 1] * h, e.topR + sd[i * 4 + 3] * h * 1.3); }
    for (let i = 0; i < 4; i++) box[i] = clamp(box[i], -3.6, 3.6);
    const sx = Math.ceil(cw - sr * 7.3) - 2;
    n = pass(g, ps[0], t, s, x, y, R, sr, sx, q.oy + 2, false);
    q.s[0] = sx; q.s[1] = q.oy + 2; q.s[2] = (n / 65536) | 0; q.s[3] = n % 65536; q.s[4] = box[0]; q.s[5] = box[1]; q.sr = sr;
    q.x = x; q.y = y; q.R = R; q.style = st; q.stamp = stamp; q.owner = room; q.who = table; q.gen = g.gen;
    return q;
  }

  /**
   * Draw a mallet at (cx, cy) in ctx's own px, radius r px, as it looks standing at (x, y) in the frame
   * with d frame px to one ctx px. slot: a name whose picture is kept from frame to frame.
   * part: 0 the shadow and the body, 1 the shadow alone, 2 the body alone (the view clips the shadow
   * to the rink and lets the body stand over a rail).
   * Returns false when the caller has to draw its own.
   */
  function draw(ctx, slot, sideName, cx, cy, r, x, y, d, part = 0) {
    const ps = ready();
    if (!ps) return false;
    const g = owner, q = render(g, ps, slot, sideName === 'host' ? 0 : 1, x, y, r * d), a = q.s, b = q.b;
    if (g.gl.isContextLost()) return false;
    const smooth = ctx.imageSmoothingQuality;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    if (part !== 2) ctx.drawImage(g.cv, a[0], a[1], a[2], a[3], cx + a[4] * r, cy + a[5] * r, (a[2] / q.sr) * r, (a[3] / q.sr) * r);
    if (part !== 1) ctx.drawImage(g.cv, b[0], b[1], b[2], b[3], cx + b[4] * r, cy + b[5] * r, (b[2] / q.br) * r, (b[3] / q.br) * r);
    if (smooth) ctx.imageSmoothingQuality = smooth;
    return true;
  }

  function destroy() {
    if (owner && owner === G) { if (tab) owner.gl.deleteTexture(tab); if (envTex) owner.gl.deleteTexture(envTex); }
    tab = envTex = owner = room = null; tabKey = '';
  }

  return {
    use, setTable, draw, destroy, ready: () => !!ready(),
    /** Changes when a still copy of a mallet would look different: the style, or the renderer coming or going. */
    get rev() { const n = style(); return n * 2 + (n && ready() ? 1 : 0); },
  };
}

/** For the lab's close-ups: let a mallet have more pixels than the game would give it. */
export function malletDetail(px) { detailR = px || 0; if (G) G.gen++; }
/** For the lab: what has been drawn, and the GL objects behind it. */
export const malletStats = () => G && { gl: G.gl, canvas: G.cv, draws: G.draws, px: G.px };
