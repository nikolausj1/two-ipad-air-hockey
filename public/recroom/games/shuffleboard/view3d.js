// Shuffleboard, first-person 3D view, "Walnut Bar", in hand-written WebGL2. See
// docs/rec-room/CONTRACT-shuffle3d.md.
//
//   const v = createView3d({ canvas, geo, tuning });
//   v.resize(cssW, cssH, dpr);  v.draw(frame);  v.screenToLane(sx, sy, out);  v.dispose();
//
// The table top is the 2D view's own baked painting (butcher-block walnut, lines, numerals, lacquer),
// so both views are the same table. 3D adds what only 3D can: raised rails, felt sunk below the board,
// a lacquer that reflects the lamps and the pucks, pucks with height (brass body, resin cap), blob
// shadows. No shadow map. It redraws only when something it shows has changed.

import { createKit, latheGeometry, mat4 } from '../../gl/kit.js';
import { createLane } from '../../lane.js';
import { ST, FALL_S } from './sim.js';
import { PALETTE, PUCK, FONT, INK } from './theme.js';
import { bakeTable, pkVeins, pkInlay, createView } from './view.js';
import {
  VIEW3D, worldSizes, liftOf, makeCamera3d, project, pictureToLane, alongRay, pictureMatrix3d, screenMatrix, mul4,
} from './camera3d.js';

const TAU = Math.PI * 2;
const TIP_S = 0.26;
const ROCK_S = 0.2;
const FADE_S = 0.22;
const GHOST_MS = 500;

// ------------------------------------------------------------------ shaders

const VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec2 aUV;
uniform mat4 uVP;
uniform mat4 uModel;
out vec3 vW;
out vec3 vN;
out vec3 vL;
out vec2 vUV;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vW = w.xyz;
  vN = mat3(uModel) * aNrm;
  vL = aPos;
  vUV = aUV;
  gl_Position = uVP * w;
}`;

// Lamps (two pendant bars), the falloff and the tone map, shared by the shaders.
const COMMON = `#version 300 es
precision highp float;
in vec3 vW;
in vec3 vN;
in vec3 vL;
in vec2 vUV;
uniform vec3 uEye;
uniform vec3 uL0;
uniform vec3 uL1;
uniform vec2 uBarX;
uniform float uLampR;
uniform float uExp;
out vec4 o;
const vec3 LAMP = vec3(1.0, 0.80, 0.58);
vec3 lampPt(vec3 lp, vec3 P) { return vec3(clamp(P.x, uBarX.x, uBarX.y), lp.y, lp.z); }
float att(vec3 d) { return 1.0 / (1.0 + dot(d, d) / (uLampR * uLampR)); }
vec3 tone(vec3 x) {
  x *= uExp;
  x = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  return pow(clamp(x, 0.0, 1.0), vec3(1.0 / 2.2));
}
float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
// diffuse and specular from both lamps: x = diffuse, y = tight gloss, z = broad sheen
vec3 lamps(vec3 P, vec3 N, vec3 V, float gloss) {
  vec3 r = vec3(0.0);
  for (int i = 0; i < 2; i++) {
    vec3 lp = lampPt(i == 0 ? uL0 : uL1, P);
    vec3 d = lp - P;
    float a = att(d);
    vec3 L = normalize(d);
    vec3 H = normalize(L + V);
    float nh = max(dot(N, H), 0.0);
    r.x += max(dot(N, L), 0.0) * a;
    r.y += pow(nh, gloss) * a;
    r.z += pow(nh, gloss * 0.12) * a;
  }
  return r;
}`;

const FS_WORLD = `${COMMON}
uniform sampler2D uTab;
uniform vec4 uMap; // uv = xy * uMap.zw + uMap.xy
uniform int uMode; // 0 board, 1 felt, 2 rail top, 3 board wall, 4 rail wall, 5 floor
uniform vec4 uBox; // table outline incl. rail, for the floor's shade
uniform float uSize;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - vW);
  vec2 uv = vW.xy * uMap.zw + uMap.xy;
  vec3 col;
  if (uMode == 5) {
    vec2 p = vW.xy;
    float pw = uSize * 0.22;
    float row = floor(p.x / pw);
    float h = hash(row + 3.0);
    vec3 base = mix(vec3(0.020, 0.010, 0.005), vec3(0.040, 0.021, 0.010), h);
    float g = sin(p.y * 0.05 + h * 40.0) * 0.5 + 0.5;
    base *= 0.8 + 0.4 * g * hash(floor(p.y / (pw * 3.0)) + row);
    float fx = fract(p.x / pw);
    base *= smoothstep(0.0, 0.015, fx) * smoothstep(1.0, 0.985, fx);
    vec2 dd = vec2(max(max(uBox.x - p.x, p.x - uBox.z), 0.0), max(max(uBox.y - p.y, p.y - uBox.w), 0.0));
    float dist = length(dd);
    float shade = 1.0 - 0.9 * exp(-dist / (0.07 * uSize));
    vec3 c = vec3(0.5, 0.3, 0.16);
    float pool = att(vec3(p - vec2(uSize * 0.5, uBox.w * 0.5), 1500.0)) * 1.6;
    col = base * shade * (0.35 + 3.0 * pool) * (c * 2.0);
    o = vec4(tone(col), 1.0);
    return;
  }
  vec3 alb;
  float gloss = 150.0;
  float ks = 0.0;
  float amb = 0.5;
  if (uMode == 0) { alb = texture(uTab, uv).rgb; ks = 1.2; gloss = 200.0; }
  else if (uMode == 1) { alb = texture(uTab, uv).rgb; ks = 0.03; gloss = 20.0; amb = 0.55; }
  else if (uMode == 2) { alb = texture(uTab, uv).rgb; ks = 0.55; gloss = 90.0; }
  else if (uMode == 3) { alb = vec3(0.05, 0.022, 0.010) * (1.0 + 2.2 * smoothstep(-6.0, 0.0, vW.z)); ks = 0.4; gloss = 60.0; }
  else { alb = vec3(0.07, 0.032, 0.014) * (1.0 + 0.8 * smoothstep(0.0, uSize * 0.05, vW.z)); ks = 0.4; gloss = 60.0; }
  vec3 l = lamps(vW, N, V, gloss);
  float fr = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  col = alb * (amb * 0.8 + l.x * 0.55) + LAMP * (l.y * ks + l.z * ks * 0.03) * (0.35 + fr) + vec3(0.03, 0.02, 0.014) * fr;
  o = vec4(tone(col), 1.0);
}`;

const FS_PUCK = `${COMMON}
uniform sampler2D uCap;
uniform int uMat; // 0 brass, 1 resin cap
uniform float uDim;
uniform float uAlpha;
uniform float uMirror;
uniform float uCapR;
uniform float uPh;
uniform vec4 uBoard; // x0 y0 x1 y1
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - vW);
  vec3 R = reflect(-V, N);
  float alpha = uAlpha;
  if (uMirror > 0.5) {
    float k = uEye.z / (uEye.z - vW.z);
    vec2 q = uEye.xy + (vW.xy - uEye.xy) * k;
    float m = smoothstep(uBoard.x, uBoard.x + 8.0, q.x) * smoothstep(uBoard.z, uBoard.z - 8.0, q.x)
            * smoothstep(uBoard.y, uBoard.y + 8.0, q.y) * smoothstep(uBoard.w, uBoard.w - 8.0, q.y);
    float fade = 1.0 - smoothstep(0.0, uPh * 2.4, -vW.z);
    float fr = 0.07 + 0.3 * pow(1.0 - max(V.z, 0.0), 3.0);
    alpha *= m * fade * fr * 1.6;
    if (alpha < 0.002) discard;
  }
  vec3 col;
  if (uMat == 0) {
    vec3 base = vec3(0.58, 0.36, 0.07);
    float up = smoothstep(-0.3, 0.9, R.z);
    vec3 env = mix(vec3(0.18, 0.10, 0.05), vec3(0.55, 0.40, 0.25), up);
    vec3 hot = vec3(0.0);
    for (int i = 0; i < 2; i++) {
      vec3 lp = lampPt(i == 0 ? uL0 : uL1, vW);
      vec3 L = normalize(lp - vW);
      hot += LAMP * pow(max(dot(R, L), 0.0), 26.0) * att(lp - vW) * 4.0;
    }
    float ring = 0.85 + 0.15 * sin(length(vL.xy) * 1.1);
    col = base * (env * ring + 0.35 * lamps(vW, N, V, 30.0).x) + base * hot;
  } else {
    vec2 uv = vL.xy / (2.0 * uCapR) + 0.5;
    vec3 alb = texture(uCap, uv).rgb;
    vec3 l = lamps(vW, N, V, 260.0);
    float fr = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
    col = alb * (0.45 + 0.7 * l.x) + LAMP * (l.y * 1.6 + l.z * 0.22) + vec3(0.12, 0.08, 0.05) * fr;
  }
  col *= uDim;
  o = vec4(tone(col) * alpha, alpha);
}`;

const FS_DECAL = `#version 300 es
precision highp float;
in vec2 vUV;
uniform sampler2D uTex;
uniform vec4 uColor;
out vec4 o;
void main() {
  vec4 t = texture(uTex, vUV);
  float a = t.a * uColor.a;
  o = vec4(t.rgb * uColor.rgb * a, a);
}`;

const VS_FULL = `#version 300 es
out vec2 vUV;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUV = vec2(p.x, 1.0 - p.y);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

// ------------------------------------------------------------------ small helpers

function hex(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

/** A mesh from quads [p0, p1, p2, p3, nx, ny, nz]; uv is (x, y) of the point. */
function quadMesh(kit, quads) {
  const pos = new Float32Array(quads.length * 12);
  const nor = new Float32Array(quads.length * 12);
  const uv = new Float32Array(quads.length * 8);
  const idx = new Uint16Array(quads.length * 6);
  quads.forEach((q, i) => {
    for (let k = 0; k < 4; k++) {
      pos.set(q[k], i * 12 + k * 3);
      nor.set([q[4], q[5], q[6]], i * 12 + k * 3);
      uv.set([q[k][0], q[k][1]], i * 8 + k * 2);
    }
    idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
  });
  return kit.mesh({ position: pos, normal: nor, uv, index: idx });
}

/** Model matrix: centre (x, y, z), turn `spin` about z, tilt `tilt` about the horizontal axis (ax, ay), scale k. */
function puckModel(m, x, y, z, spin, ax, ay, tilt, k, midZ) {
  const cs = Math.cos(spin);
  const sn = Math.sin(spin);
  // Rodrigues rotation about (ax, ay, 0)
  const c = Math.cos(tilt);
  const s = Math.sin(tilt);
  const t = 1 - c;
  const R = [
    c + ax * ax * t, ax * ay * t, -ay * s,
    ax * ay * t, c + ay * ay * t, ax * s,
    ay * s, -ax * s, c,
  ]; // column-major 3x3
  // total = R * Rz(spin)
  const Z = [cs, sn, 0, -sn, cs, 0, 0, 0, 1];
  const T = new Array(9);
  for (let col = 0; col < 3; col++) {
    for (let row = 0; row < 3; row++) {
      T[col * 3 + row] = R[row] * Z[col * 3] + R[3 + row] * Z[col * 3 + 1] + R[6 + row] * Z[col * 3 + 2];
    }
  }
  // rotate about the puck's mid height: p' = centre + T * (p - (0,0,midZ))
  m[0] = T[0] * k; m[1] = T[1] * k; m[2] = T[2] * k; m[3] = 0;
  m[4] = T[3] * k; m[5] = T[4] * k; m[6] = T[5] * k; m[7] = 0;
  m[8] = T[6] * k; m[9] = T[7] * k; m[10] = T[8] * k; m[11] = 0;
  m[12] = x - (T[6] * midZ) * k;
  m[13] = y - (T[7] * midZ) * k;
  m[14] = z + midZ * k * 0 + midZ - (T[8] * midZ) * k;
  m[15] = 1;
  return m;
}

/** A flat model on the table: origin (x, y, z), axes a (right) and b (up) in the plane, scaled. */
function flatModel(m, x, y, z, ax, ay, bx, by, sx, sy) {
  m.fill(0);
  m[0] = ax * sx; m[1] = ay * sx;
  m[4] = bx * sy; m[5] = by * sy;
  m[10] = 1;
  m[12] = x; m[13] = y; m[14] = z; m[15] = 1;
  return m;
}

const MIRROR = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1]);

// ------------------------------------------------------------------ the view

/**
 * @param {{ canvas: HTMLCanvasElement, geo: object, tuning: object }} opts
 */
export function createView3d({ canvas, geo, tuning }) {
  let g = geo;
  let tu = tuning;
  let sz = worldSizes(g);
  const lane = createLane({ W: g.W, H: g.H, G: g.G });
  const seamHelper = createView({ geo: g, tuning: tu });

  let cssW = canvas.clientWidth || 820;
  let cssH = canvas.clientHeight || 1180;
  let dpr = 1;
  let dirty = true;
  let lastSig = -1;
  let mode = 'host';
  let angle = 0;
  let liftOverride = null;
  let kit = null;
  let res = null; // GL resources
  let draws = 0;
  let lastBuildMs = 0;
  let lost = false;

  const cam = makeCamera3d(g, 0);
  const tmpP = { u: 0, v: 0, d: 0 };
  const tmpL = { x: 0, y: 0 };
  const tmpQ = { x: 0, y: 0, ok: false };
  const tmpR = { x: 0, y: 0 };
  const VP = new Float32Array(16);
  const PM = new Float32Array(16);
  const SM = new Float32Array(16);
  const MD = new Float32Array(16);
  const MD2 = new Float32Array(16);
  const IDENT = mat4.create();

  function curLift() {
    return liftOverride != null ? liftOverride : liftOf(angle, VIEW3D);
  }

  function setPose(a, m, w, h) {
    angle = a;
    mode = m;
    if (w) cssW = w;
    if (h) cssH = h;
    lane.setConfig({ W: g.W, H: g.H, G: g.G });
    lane.setAngle(angle);
    lane.setView(mode, cssW, cssH);
    makeCamera3d(g, curLift(), VIEW3D, cam);
  }

  // ---- building the GL resources

  function disposeRes() {
    if (kit) kit.dispose();
    kit = null;
    res = null;
  }

  function build() {
    const t0 = performance.now();
    disposeRes();
    kit = createKit(canvas, {
      onLost() { lost = true; },
      onRestored() { lost = false; build(); dirty = true; },
    });
    const gl = kit.gl;
    const r = g.r;
    const W = g.W;
    const L = g.L;
    const rw = sz.railW;
    const gd = sz.gutterD;
    const rh = sz.railH;
    res = {};

    // programs
    res.world = kit.program(VS, FS_WORLD);
    res.puck = kit.program(VS, FS_PUCK);
    res.decal = kit.program(VS, FS_DECAL);
    res.full = kit.program(VS_FULL, FS_DECAL);

    // the table, baked by the 2D view and used as the colour of every surface
    const want = Math.min(1.5, 4000 / (L + rw * 3.2));
    const tb = bakeTable(g, want);
    res.tab = kit.texture(tb.canvas, { mipmap: true, srgb: true, aniso: 8 });
    const wl = W + tb.margin * 2;
    const hl = L + tb.margin * 2;
    res.map = [tb.margin / wl, tb.margin / hl, 1 / wl, 1 / hl];
    tb.canvas.width = tb.canvas.height = 0;

    // static geometry
    const x0 = g.x0, x1 = g.x1, y0 = g.y0, y1 = g.y1;
    const Q = (a, b, c, d, n) => [a, b, c, d, n[0], n[1], n[2]];
    res.board = quadMesh(kit, [Q([x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0], [0, 0, 1])]);
    const fz = -gd;
    res.felt = quadMesh(kit, [
      Q([0, 0, fz], [x0, 0, fz], [x0, L, fz], [0, L, fz], [0, 0, 1]),
      Q([x1, 0, fz], [W, 0, fz], [W, L, fz], [x1, L, fz], [0, 0, 1]),
      Q([x0, 0, fz], [x1, 0, fz], [x1, y0, fz], [x0, y0, fz], [0, 0, 1]),
      Q([x0, y1, fz], [x1, y1, fz], [x1, L, fz], [x0, L, fz], [0, 0, 1]),
    ]);
    res.railTop = quadMesh(kit, [
      Q([-rw, -rw, rh], [W + rw, -rw, rh], [W + rw, 0, rh], [-rw, 0, rh], [0, 0, 1]),
      Q([-rw, L, rh], [W + rw, L, rh], [W + rw, L + rw, rh], [-rw, L + rw, rh], [0, 0, 1]),
      Q([-rw, 0, rh], [0, 0, rh], [0, L, rh], [-rw, L, rh], [0, 0, 1]),
      Q([W, 0, rh], [W + rw, 0, rh], [W + rw, L, rh], [W, L, rh], [0, 0, 1]),
    ]);
    res.boardWall = quadMesh(kit, [
      Q([x0, y0, fz], [x0, y1, fz], [x0, y1, 0], [x0, y0, 0], [-1, 0, 0]),
      Q([x1, y0, fz], [x1, y1, fz], [x1, y1, 0], [x1, y0, 0], [1, 0, 0]),
      Q([x0, y0, fz], [x1, y0, fz], [x1, y0, 0], [x0, y0, 0], [0, -1, 0]),
      Q([x0, y1, fz], [x1, y1, fz], [x1, y1, 0], [x0, y1, 0], [0, 1, 0]),
    ]);
    res.railWall = quadMesh(kit, [
      Q([0, 0, fz], [0, L, fz], [0, L, rh], [0, 0, rh], [1, 0, 0]),
      Q([W, 0, fz], [W, L, fz], [W, L, rh], [W, 0, rh], [-1, 0, 0]),
      Q([0, 0, fz], [W, 0, fz], [W, 0, rh], [0, 0, rh], [0, 1, 0]),
      Q([0, L, fz], [W, L, fz], [W, L, rh], [0, L, rh], [0, -1, 0]),
      // the rail's outer face, down to the floor
      Q([-rw, -rw, sz.floorZ], [-rw, L + rw, sz.floorZ], [-rw, L + rw, rh], [-rw, -rw, rh], [-1, 0, 0]),
      Q([W + rw, -rw, sz.floorZ], [W + rw, L + rw, sz.floorZ], [W + rw, L + rw, rh], [W + rw, -rw, rh], [1, 0, 0]),
      Q([-rw, -rw, sz.floorZ], [W + rw, -rw, sz.floorZ], [W + rw, -rw, rh], [-rw, -rw, rh], [0, -1, 0]),
      Q([-rw, L + rw, sz.floorZ], [W + rw, L + rw, sz.floorZ], [W + rw, L + rw, rh], [-rw, L + rw, rh], [0, 1, 0]),
    ]);
    const fe = W * 40;
    res.floor = quadMesh(kit, [Q([-fe, -fe, sz.floorZ], [fe, -fe, sz.floorZ], [fe, fe, sz.floorZ], [-fe, fe, sz.floorZ], [0, 0, 1])]);

    // a unit quad for decals, centred, uv (0,0) at its top-left (+y is up)
    res.unit = kit.mesh({
      position: new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]),
      normal: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
      uv: new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]),
      index: new Uint16Array([0, 1, 2, 0, 2, 3]),
    });

    // the puck: a brass body and a domed resin cap, one mesh each, in lane px
    const ph = sz.puckH;
    const capR = r * 0.8;
    const body = latheGeometry([
      [r * 0.93, 0], [r * 0.99, ph * 0.08], [r, ph * 0.2], [r, ph * 0.74], [r * 0.975, ph * 0.9],
      [r * 0.93, ph * 0.98], [capR * 1.04, ph], [capR, ph * 0.97],
    ], 44);
    res.brass = kit.mesh(body);
    const prof = [];
    for (let k = 0; k <= 9; k++) {
      const q = 1 - k / 9;
      prof.push([capR * q, ph * 0.97 + sz.domeH * (1 - q * q) * 1.0 + (k === 0 ? 0 : 0.0)]);
    }
    res.cap = kit.mesh(latheGeometry(prof, 44));
    res.capR = capR;

    // resin cap textures: flat colour, veins and the brass inlay (the lamp is real light here)
    res.capTex = [0, 1].map((seat) => {
      const look = PUCK[seat];
      const S = 256;
      const c = canvasOf(S, S);
      const x = c.getContext('2d');
      x.translate(S / 2, S / 2);
      const R = S * 0.485;
      x.fillStyle = look.fill;
      x.fillRect(-S / 2, -S / 2, S, S);
      pkVeins(x, R, look);
      pkInlay(x, R * 0.74, R * 0.69);
      return kit.texture(c, { mipmap: true, srgb: true, aniso: 4 });
    });

    // decals: blob shadow, highlight ring
    {
      const c = canvasOf(128, 128);
      const x = c.getContext('2d');
      const gr = x.createRadialGradient(64, 64, 4, 64, 64, 62);
      gr.addColorStop(0, 'rgba(0,0,0,1)');
      gr.addColorStop(0.55, 'rgba(0,0,0,0.55)');
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = gr;
      x.fillRect(0, 0, 128, 128);
      res.blob = kit.texture(c, { mipmap: true });
    }
    {
      const c = canvasOf(256, 256);
      const x = c.getContext('2d');
      x.translate(128, 128);
      x.strokeStyle = 'rgba(0,0,0,0.5)';
      x.lineWidth = 22;
      x.beginPath(); x.arc(0, 0, 100, 0, TAU); x.stroke();
      x.strokeStyle = PALETTE.brass;
      x.lineWidth = 15;
      x.beginPath(); x.arc(0, 0, 100, 0, TAU); x.stroke();
      x.strokeStyle = PALETTE.brassLight;
      x.lineWidth = 4;
      x.beginPath(); x.arc(0, 0, 102, Math.PI * 1.05, Math.PI * 1.65); x.stroke();
      res.ring = kit.texture(c, { mipmap: true });
    }
    res.tags = new Map();
    res.overlay = null;
    lastBuildMs = performance.now() - t0;
    dirty = true;
  }

  function tagTexture(value) {
    const key = String(value);
    let t = res.tags.get(key);
    if (t) return t;
    const w = 180;
    const h = 160;
    const c = canvasOf(w, h);
    const x = c.getContext('2d');
    const rr = (px, py, pw, ph2, q) => {
      x.beginPath();
      x.moveTo(px + q, py);
      x.arcTo(px + pw, py, px + pw, py + ph2, q);
      x.arcTo(px + pw, py + ph2, px, py + ph2, q);
      x.arcTo(px, py + ph2, px, py, q);
      x.arcTo(px, py, px + pw, py, q);
      x.closePath();
    };
    x.fillStyle = PALETTE.slate;
    rr(4, 4, w - 8, h - 8, 16);
    x.fill();
    x.strokeStyle = PALETTE.brassDark;
    x.lineWidth = 6;
    x.stroke();
    x.strokeStyle = PALETTE.slateLight;
    x.lineWidth = 3;
    x.beginPath(); x.moveTo(22, 16); x.lineTo(w - 22, 16); x.stroke();
    x.fillStyle = PALETTE.chalk;
    x.font = `110px ${FONT.chalk}`;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText(key, w / 2, h / 2 + 4);
    t = kit.texture(c, { mipmap: true });
    res.tags.set(key, t);
    return t;
  }

  // ---- labels (placement as the 2D view's)

  const placed = [];
  function placeLabel(p, upright, side, pucks) {
    const r = g.r;
    const ux = Math.sin(upright);
    const uy = -Math.cos(upright);
    const vx = Math.cos(upright);
    const vy = Math.sin(upright);
    const d = 0.7071;
    const order = side
      ? [0, 1, -d, d, d, d, -1, 0, 1, 0, 0, -1, -d, -d, d, -d]
      : [1, 0, d, d, d, -d, 0, 1, 0, -1, -1, 0, -d, d, -d, -d];
    let bx = p.x;
    let by = p.y;
    let bestBad = Infinity;
    for (let i = 0; i < order.length; i += 2) {
      const lx = p.x + (ux * order[i] + vx * order[i + 1]) * r * 2;
      const ly = p.y + (uy * order[i] + vy * order[i + 1]) * r * 2;
      let bad = 0;
      if (lx < r * 0.9 || lx > g.W - r * 0.9 || ly < g.y0 + r * 0.6 || ly > g.y1 - r * 0.6) bad += 4;
      for (let k = 0; k < pucks.length; k++) {
        const q = pucks[k];
        if (q === p || q.st === ST.FALLING) continue;
        const ex = q.x - lx;
        const ey = q.y - ly;
        if (ex * ex + ey * ey < r * r * 3.2) bad += 1;
      }
      for (let k = 0; k < placed.length; k += 2) {
        const ex = placed[k] - lx;
        const ey = placed[k + 1] - ly;
        if (ex * ex + ey * ey < r * r * 3.2) bad += 2;
      }
      if (bad < bestBad) {
        bestBad = bad;
        bx = lx;
        by = ly;
        if (bad === 0) break;
      }
    }
    placed.push(bx, by);
    return { x: bx, y: by };
  }

  // ---- drawing

  function setCommon(p) {
    const gl = kit.gl;
    const u = p.u;
    gl.uniformMatrix4fv(u.uVP, false, VP);
    gl.uniform3f(u.uEye, cam.ex, cam.ey, cam.ez);
    gl.uniform3f(u.uL0, g.W / 2, g.L * 0.26, sz.lampH);
    gl.uniform3f(u.uL1, g.W / 2, g.L * 0.74, sz.lampH);
    gl.uniform2f(u.uBarX, g.W * 0.2, g.W * 0.8);
    gl.uniform1f(u.uLampR, g.W * 1.0);
    gl.uniform1f(u.uExp, 1.25);
  }

  function drawPuckAt(model, seat, opt) {
    const gl = kit.gl;
    const p = res.puck;
    const u = p.u;
    gl.uniformMatrix4fv(u.uModel, false, model);
    gl.uniform1f(u.uDim, opt.dim);
    gl.uniform1f(u.uAlpha, opt.alpha);
    gl.uniform1f(u.uMirror, opt.mirror ? 1 : 0);
    gl.uniform1i(u.uMat, 0);
    res.brass.draw();
    gl.uniform1i(u.uMat, 1);
    kit.bindTexture(u.uCap, 0, res.capTex[seat]);
    res.cap.draw();
  }

  function decal(tex, x, y, z, ax, ay, bx, by, sx, sy, a, rgb) {
    const gl = kit.gl;
    const u = res.decal.u;
    flatModel(MD, x, y, z, ax, ay, bx, by, sx, sy);
    gl.uniformMatrix4fv(u.uModel, false, MD);
    gl.uniform4f(u.uColor, rgb ? rgb[0] : 1, rgb ? rgb[1] : 1, rgb ? rgb[2] : 1, a);
    kit.bindTexture(u.uTex, 0, tex);
    res.unit.draw();
  }

  /** Where a fallen puck is, as the 2D view works it out: x, y, drop 0..1, tilt, alpha. */
  function fallPose(p) {
    const t = Math.max(0, p.fallS);
    let ax = 0;
    let ay = 0;
    let edge;
    let rest;
    if (p.x < g.x0) { ax = -1; edge = g.x0; rest = g.x0 / 2; }
    else if (p.x > g.x1) { ax = 1; edge = g.x1; rest = (g.x1 + g.W) / 2; }
    else if (p.y < g.y0) { ay = -1; edge = g.y0; rest = g.y0 / 2; }
    else { ay = 1; edge = g.y1; rest = (g.y1 + g.L) / 2; }
    const u = Math.min(1, t / TIP_S);
    const drop = 1 - (1 - u) * (1 - u);
    const across = edge + (rest - edge) * drop;
    const x = ax ? across : Math.min(g.W - g.r, Math.max(g.r, p.x));
    const y = ay ? across : Math.min(g.L - g.r, Math.max(g.r, p.y));
    let tilt = 0.8 * Math.sin(Math.PI * u);
    if (u >= 1 && t < TIP_S + ROCK_S) {
      const v = (t - TIP_S) / ROCK_S;
      tilt = 0.12 * Math.sin(Math.PI * v) * (1 - v);
    }
    const left = FALL_S - t;
    const alpha = left >= FADE_S ? 1 : Math.max(0, left / FADE_S);
    return { x, y, drop, tilt, ax, ay, alpha };
  }

  function spinOf(id) {
    return ((id * 2654435761) % 6283) / 1000;
  }

  function drawScene(frame) {
    const gl = kit.gl;
    const W = g.W;
    const pucks = frame.pucks || [];
    const sum = frame.summary || null;
    const counted = sum && sum.counted ? sum.counted : [];
    const nowMs = frame.nowMs || 0;
    const upright = frame.upright || 0;
    const both = typeof frame.upright2 === 'number';
    const ph = sz.puckH;
    const isCounted = (id) => {
      for (let i = 0; i < counted.length; i++) if (counted[i].id === id) return counted[i];
      return null;
    };

    // camera -> clip
    pictureMatrix3d(cam, PM);
    screenMatrix(lane, cssW, cssH, SM);
    mul4(SM, PM, VP);

    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0.012, 0.007, 0.004, 1);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);

    // ---- the room and the table
    const w = res.world;
    w.use();
    setCommon(w);
    gl.uniformMatrix4fv(w.u.uModel, false, IDENT);
    gl.uniform4f(w.u.uMap, res.map[0], res.map[1], res.map[2], res.map[3]);
    gl.uniform4f(w.u.uBox, -sz.railW, -sz.railW, W + sz.railW, g.L + sz.railW);
    gl.uniform1f(w.u.uSize, W);
    kit.bindTexture(w.u.uTab, 0, res.tab);
    const mode = (m, mesh) => { gl.uniform1i(w.u.uMode, m); mesh.draw(); };
    mode(5, res.floor);
    mode(1, res.felt);
    mode(2, res.railTop);
    mode(3, res.boardWall);
    mode(4, res.railWall);
    gl.depthMask(false); // the board's top leaves no depth, so the pucks' reflections can show through it
    mode(0, res.board);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    // ---- what to draw: poses
    const list = []; // { p, x, y, z, spin, ax, ay, tilt, k, alpha, dim, seat, lifted }
    const ghosts = frame.ghosts;
    if (ghosts) {
      for (const gh of ghosts) {
        const f = Math.min(1, Math.max(0, gh.ageMs / GHOST_MS));
        if (f >= 1) continue;
        list.push({ x: gh.x, y: gh.y, z: 0, spin: 0, ax: 0, ay: 1, tilt: 0, k: 1 - f, alpha: 1 - f, dim: 1, seat: gh.owner === 0 ? 0 : 1 });
      }
    }
    const summaryOn = counted.length > 0;
    for (const p of pucks) {
      if (p.st === ST.FALLING) {
        const f = fallPose(p);
        if (f.alpha <= 0) continue;
        list.push({
          x: f.x, y: f.y, z: -sz.gutterD * f.drop, spin: spinOf(p.id), ax: f.ay ? 1 : 0, ay: f.ax ? 1 : 0,
          tilt: f.ax ? f.ax * f.tilt : -f.ay * f.tilt, k: 1, alpha: f.alpha, dim: 1 - 0.3 * f.drop, seat: p.owner === 0 ? 0 : 1,
        });
      } else {
        list.push({
          x: p.x, y: p.y, z: 0, spin: spinOf(p.id), ax: 0, ay: 1, tilt: 0, k: 1, alpha: 1,
          dim: summaryOn && !isCounted(p.id) ? 0.45 : 1, seat: p.owner === 0 ? 0 : 1,
        });
      }
    }
    const h = frame.hand;
    if (h) {
      const seat = h.owner === 0 ? 0 : 1;
      if (h.held) {
        // The finger touches the plane of a resting puck's top. The lifted puck sits on that ray, so
        // its top stays exactly under the finger, and it looks bigger because it is nearer.
        const zTop = sz.liftZ + ph;
        alongRay(cam, h.x, h.y, sz.touchZ, zTop, tmpR);
        list.push({ x: tmpR.x, y: tmpR.y, z: sz.liftZ, spin: 0.6, ax: 0, ay: 1, tilt: 0, k: 1, alpha: 1, dim: 1, seat, lifted: true });
      } else {
        const pulse = Math.sin(nowMs / 260);
        list.push({ x: h.x, y: h.y, z: 0, spin: 0.6, ax: 0, ay: 1, tilt: 0, k: 1 + 0.045 * pulse, alpha: 0.88 + 0.12 * pulse, dim: 1, seat });
      }
    }

    // ---- reflections of the pucks in the lacquer
    const pk = res.puck;
    pk.use();
    setCommon(pk);
    gl.uniform1f(pk.u.uCapR, res.capR);
    gl.uniform1f(pk.u.uPh, ph);
    gl.uniform4f(pk.u.uBoard, g.x0, g.y0, g.x1, g.y1);
    for (const it of list) {
      if (it.z < -1) continue;
      puckModel(MD2, it.x, it.y, it.z, it.spin, it.ax, it.ay, it.tilt, it.k, ph / 2);
      mul4(MIRROR, MD2, MD);
      drawPuckAt(MD, it.seat, { dim: it.dim, alpha: it.alpha, mirror: true });
    }

    // ---- shadows: two soft lamps, so two soft shadows leaning away from each, and a tight one at the foot
    const dc = res.decal;
    dc.use();
    gl.uniformMatrix4fv(dc.u.uVP, false, VP);
    const lamps = [g.L * 0.26, g.L * 0.74];
    for (const it of list) {
      const hgt = Math.max(0, it.z) + 0.0;
      const zz = it.z < 0 ? it.z + 0.2 : 0.2;
      const rr = g.r * it.k;
      for (const ly of lamps) {
        let dx = it.x - g.W / 2;
        let dy = it.y - ly;
        const dl = Math.hypot(dx, dy) || 1;
        const off = ((ph + hgt) * 0.55 * Math.min(1, dl / (g.W * 0.8)));
        dx = (dx / dl) * off;
        dy = (dy / dl) * off;
        const sxs = rr * 2.5;
        decal(res.blob, it.x + dx, it.y + dy, zz, 1, 0, 0, 1, sxs, sxs, 0.3 * it.alpha);
      }
      decal(res.blob, it.x + 1.5, it.y + 2.5, zz + 0.05, 1, 0, 0, 1, rr * 2.15, rr * 2.15, 0.55 * it.alpha);
    }

    // ---- highlight rings round the counted pucks
    if (summaryOn) {
      const pulse = 0.5 + 0.5 * Math.sin(nowMs / 320);
      for (const p of pucks) {
        if (p.st === ST.FALLING || !isCounted(p.id)) continue;
        const s2 = g.r * (3.07 + 0.08 * pulse);
        decal(res.ring, p.x, p.y, 0.4, 1, 0, 0, 1, s2, s2, 0.8 + 0.2 * pulse);
      }
    }

    // ---- the pucks
    pk.use();
    for (const it of list) {
      puckModel(MD, it.x, it.y, it.z, it.spin, it.ax, it.ay, it.tilt, it.k, ph / 2);
      drawPuckAt(MD, it.seat, { dim: it.dim, alpha: it.alpha, mirror: false });
    }

    // ---- value tags on the counted pucks, flat on the board, turned to read upright
    if (summaryOn) {
      dc.use();
      placed.length = 0;
      const tag = (p, value, up, side) => {
        const at = placeLabel(p, up, side, pucks);
        const ux = Math.sin(up);
        const uy = -Math.cos(up);
        const vx = Math.cos(up);
        const vy = Math.sin(up);
        decal(tagTexture(value), at.x, at.y, ph + 0.6, vx, vy, ux, uy, g.r * 1.8, g.r * 1.6, 1);
      };
      for (const p of pucks) {
        if (p.st === ST.FALLING) continue;
        const c = isCounted(p.id);
        if (!c) continue;
        tag(p, c.value, upright, both);
        if (both) tag(p, c.value, frame.upright2, true);
      }
    }

    gl.disable(gl.BLEND);
    gl.depthMask(true);
  }

  function drawOverlay() {
    const gl = kit.gl;
    const c = canvasOf(canvas.width, canvas.height);
    const x = c.getContext('2d');
    lane.applyRoomTransform(x, canvas.width / cssW);
    seamHelper.drawSeamTarget(x, { W: g.W, H: g.H, G: g.G });
    if (!res.overlay) res.overlay = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, res.overlay);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const f = res.full;
    f.use();
    gl.uniform4f(f.u.uColor, 1, 1, 1, 1);
    kit.bindTexture(f.u.uTex, 0, res.overlay);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.deleteVertexArray(vao);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    c.width = c.height = 0;
  }

  function signature(frame) {
    let s = 2166136261;
    const mix = (v) => { s = Math.imul(s ^ Math.round(v * 16), 16777619) >>> 0; };
    mix(cssW); mix(cssH); mix(canvas.width); mix(angle * 100); mix(curLift() * 100);
    mix(mode === 'host' ? 1 : mode === 'guest' ? 2 : 3);
    mix(frame.calibOn ? 1 : 0); mix(frame.upright || 0); mix(frame.upright2 === undefined ? 9 : frame.upright2);
    const pucks = frame.pucks || [];
    for (const p of pucks) { mix(p.id); mix(p.x); mix(p.y); mix(p.st); mix(p.fallS || 0); mix(p.owner); }
    const h = frame.hand;
    if (h) { mix(h.x); mix(h.y); mix(h.held ? 1 : 0); mix(h.owner); } else mix(-1);
    const counted = frame.summary && frame.summary.counted ? frame.summary.counted : [];
    for (const c of counted) { mix(c.id); mix(c.value); }
    if (frame.ghosts) for (const gh of frame.ghosts) { mix(gh.x); mix(gh.y); mix(gh.ageMs); }
    const anim = counted.length > 0 || (h && !h.held);
    if (anim) mix(Math.floor((frame.nowMs || 0) / 16));
    return s;
  }

  build();

  const view = {
    /** New geometry and tuning (rebuilds the baked table and the puck meshes). */
    setGeo(geo2, tuning2) {
      g = geo2;
      tu = tuning2;
      sz = worldSizes(g);
      lane.setConfig({ W: g.W, H: g.H, G: g.G });
      if (!lost) build();
      dirty = true;
    },

    /** The canvas's CSS size and the device pixel ratio (capped). */
    resize(w, h, ratio) {
      cssW = w;
      cssH = h;
      dpr = Math.min(VIEW3D.dprCap, ratio || 1);
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      lane.setView(mode, cssW, cssH);
      dirty = true;
    },

    /** Set the pose without drawing (draw does this itself from its frame). */
    setPose,

    /** Dev only: force the lift (null to follow the angle). */
    setLift(l) {
      liftOverride = l == null ? null : l;
      makeCamera3d(g, curLift(), VIEW3D, cam);
      dirty = true;
    },

    invalidate() { dirty = true; },

    /** @returns {boolean} true when it drew */
    draw(frame) {
      if (lost || !res) return false;
      if (frame.liftOverride !== undefined) liftOverride = frame.liftOverride;
      const v = frame.view || { w: cssW, h: cssH };
      setPose(frame.angle || 0, frame.mode || 'host', v.w, v.h);
      const sig = signature(frame);
      if (!dirty && sig === lastSig) return false;
      lastSig = sig;
      dirty = false;
      drawScene(frame);
      if (frame.calibOn) drawOverlay();
      draws += 1;
      return true;
    },

    /** This screen's CSS px to lane coordinates, on the plane of a resting puck's top. Same signature as lane.screenToLane. */
    screenToLane(sx, sy, out) {
      const o = out || { x: 0, y: 0 };
      lane.screenToLane(sx, sy, tmpL);
      pictureToLane(cam, tmpL.x, tmpL.y, tmpQ, sz.touchZ);
      o.x = tmpQ.x;
      o.y = tmpQ.y;
      return o;
    },

    /** Lane point (at height z, default the board's top) to this screen's CSS px. */
    laneToScreen(x, y, out, z = 0) {
      project(cam, x, y, z, tmpP);
      return lane.laneToScreen(tmpP.u, tmpP.v, out || { x: 0, y: 0 });
    },

    /** The camera as it stands now (read only). */
    get camera() { return cam; },
    get lift() { return cam.lift; },

    info() {
      return { draws, lastBuildMs, lift: cam.lift, pitchDeg: (cam.pitch * 180) / Math.PI, w: canvas.width, h: canvas.height };
    },

    /** Free every GL object. */
    dispose() {
      if (kit && res && res.overlay) kit.gl.deleteTexture(res.overlay);
      disposeRes();
    },
  };
  return view;
}
