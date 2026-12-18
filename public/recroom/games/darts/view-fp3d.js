// Darts, first person: the darts and the hand as real 3D, in WebGL2 (CONTRACT-darts.md section 14).
//
// The 2D view draws the room, the board, the ring and the labels as always. This draws what has depth
// and moves: the dart held in the hand (and the hand), the dart in the air, the darts standing in the
// board with their shadows on it, the darts being pulled. It renders into one shared offscreen WebGL2
// canvas, through a camera built from the 2D context's own transform (fpscene.js `clipMatrix`), and
// copies only the rectangle that holds something into the 2D canvas, at the right moment of the 2D
// drawing (so the label and the ring still lie over the darts in the board).
//
// A dart is one body of revolution (point, barrel, shaft: dartart.js's own profiles) and four flight
// vanes, two-sided, cut out of a painted texture (the same shapes the 2D art draws). Lighting: one lamp
// above the board per scene, a painted room reflected in the metal, knurled grip rings worked into the
// barrel's shading. The hand is a set of tapered capsules in a pinch grip.

import { createKit, latheGeometry, mergeGeometry, transformGeometry } from '../../gl/kit.js';
import { DART_STYLES, FLIGHT_SHAPES, FLIGHT_EXTRA, dartProfile, TIP_LEN } from './dartart.js';
import { clipMatrix, FP } from './fpscene.js';

const TAU = Math.PI * 2;

// ------------------------------------------------------------------ the scenes' light

/** Per look: the lamp's colour, its direction (toward it), ambient, the room's colours the metal shows, skin. */
const LIGHT = [
  // Pub: a warm lamp over the cabinet, dark wood round about
  {
    lamp: [1.0, 0.86, 0.64], lampAt: [0.15, -1.35, 1.55], dir: [0.18, -1.0, 0.62], amb: [0.2, 0.15, 0.11], up: [0.95, 0.78, 0.52], mid: [0.32, 0.2, 0.11], low: [0.1, 0.06, 0.03],
    skin: [0.7, 0.48, 0.37], shadow: 0.5, glow: 0,
  },
  // Arcade: white strip lights, a blue-black room with coloured trim
  {
    lamp: [0.95, 0.96, 1.0], lampAt: [0.0, -1.4, 1.7], dir: [0.1, -1.0, 0.75], amb: [0.16, 0.17, 0.26], up: [0.9, 0.92, 1.0], mid: [0.12, 0.16, 0.34], low: [0.03, 0.03, 0.07],
    skin: [0.66, 0.48, 0.4], shadow: 0.42, glow: 0.25,
  },
  // Cosmic: black light; the darts' paint glows
  {
    lamp: [0.5, 0.34, 1.0], lampAt: [0.0, -1.5, 1.6], dir: [0.0, -1.0, 0.7], amb: [0.07, 0.05, 0.14], up: [0.55, 0.35, 1.0], mid: [0.12, 0.06, 0.25], low: [0.02, 0.01, 0.05],
    skin: [0.42, 0.3, 0.46], shadow: 0.26, glow: 1,
  },
];

function hexLin(h) {
  const n = parseInt(String(h).slice(1), 16);
  const f = (v) => Math.pow(((v & 255) / 255), 2.2);
  return [f(n >> 16), f(n >> 8), f(n)];
}

const KIND = { brass: 0, tungsten: 1, plastic: 2, neon: 3, steel: 0, soft: 2, cane: 4, dark: 5, plasticshaft: 2, neonshaft: 3 };

// ------------------------------------------------------------------ shaders

const VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec2 aUV;
layout(location=3) in float aPart;
uniform mat4 uClip;
uniform mat4 uModel;
uniform float uShadowZ;   // >= 0: flatten onto the wall at this z along the light (a shadow)
uniform vec3 uLightDir;
out vec3 vW;
out vec3 vN;
out vec3 vL;
out vec2 vUV;
flat out int vPart;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  if (uShadowZ >= 0.0) {
    w.xyz -= uLightDir * ((w.z - uShadowZ) / uLightDir.z);
    w.z = uShadowZ;
  }
  vW = w.xyz;
  vN = mat3(uModel) * aNrm;
  vL = aPos;
  vUV = aUV;
  vPart = int(aPart + 0.5);
  gl_Position = uClip * w;
}`;

const FS = `#version 300 es
precision highp float;
in vec3 vW;
in vec3 vN;
in vec3 vL;
in vec2 vUV;
flat in int vPart;
uniform vec3 uEye;
uniform vec3 uLightDir;
uniform vec3 uLampPos;
uniform vec3 uLamp, uAmb, uEnvUp, uEnvMid, uEnvLow;
uniform vec3 uPoint, uBarrel, uRing, uShaft, uGlowC, uSkin;
uniform int uPointKind, uBarrelKind, uShaftKind;
uniform vec4 uGrip;      // barrel s0, s1, grip g0, g1 (shares of the length)
uniform float uKnurl;    // ring spacing (share of the length)
uniform float uGlow;     // how much the paint glows (Cosmic)
uniform float uAlpha;
uniform float uShadowA;  // > 0: this is the shadow pass
uniform sampler2D uFlight;
out vec4 o;

vec3 env(vec3 r) {
  float t = -r.y;
  vec3 c = t > 0.0 ? mix(uEnvMid, uEnvUp, smoothstep(0.15, 0.95, t)) : mix(uEnvMid, uEnvLow, smoothstep(0.0, 0.7, -t));
  // the lamp itself, a hot patch above and in front
  float lamp = pow(max(dot(r, normalize(uLampPos - vW)), 0.0), 60.0);
  return c + uLamp * lamp * 3.0;
}

void main() {
  vec4 ft = vec4(1.0);
  if (vPart == 3) {
    ft = texture(uFlight, vUV);
    if (ft.a < 0.5) discard;
  }
  if (uShadowA > 0.0) {
    o = vec4(0.0, 0.0, 0.0, uShadowA * uAlpha);
    return;
  }
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - vW);
  if (dot(N, V) < 0.0) N = -N;
  // the lamp hangs over the board: the darts in it are lit from above, the hand near the eye from behind
  vec3 L = normalize(uLampPos - vW);
  vec3 H = normalize(L + V);
  float ndl = dot(N, L);
  float s = vL.z; // along the dart from the tip (0) to the tail (1), in lengths
  vec3 col;
  float alpha = 1.0;
  int part = vPart;
  if (part == 3) {
    // a flight vane: painted, lit from either side, a little light through it
    vec3 base = pow(ft.rgb, vec3(2.2));
    float d = abs(ndl);
    float through = max(-ndl, 0.0) * 0.35;
    col = base * (uAmb * 1.4 + uLamp * (0.25 + 0.75 * d) + uLamp * through);
    col += uLamp * pow(max(dot(N, H), 0.0), 40.0) * 0.18;
    col = mix(col, base * 1.6 + base * uGlowC * 0.6, uGlow);
  } else if (part == 4) {
    // skin: soft wrapped light, warm where the light turns away, a dull sheen
    // the lamp is beyond the hand: its near side is in its own shade, lit by the room behind the thrower,
    // with the lamp's light round its edges and glowing through the thin parts
    float wrap = clamp((ndl + 0.3) / 1.3, 0.0, 1.0);
    float facing = max(dot(N, V), 0.0);
    float rim = pow(1.0 - facing, 2.5) * clamp(ndl + 0.6, 0.0, 1.0);
    float sss = clamp(1.0 - abs(ndl) * 2.5, 0.0, 1.0) * 0.3;
    float up = clamp(0.5 - 0.5 * N.y, 0.0, 1.0); // facing the ceiling
    float fill = 0.55 + 0.45 * facing;
    // the arm goes down out of the lamp's reach
    float arm = 1.0 - 0.7 * smoothstep(-9.0, -22.0, vL.y);
    col = uSkin * (uAmb * 2.2 * fill * mix(0.55, 1.0, up) + uLamp * wrap * 0.75);
    col += vec3(0.6, 0.12, 0.05) * sss * uLamp * 0.6;
    col += uLamp * rim * 0.55 + uGlowC * rim * uGlow * 0.4;
    col += uLamp * pow(max(dot(N, H), 0.0), 24.0) * 0.06;
    col *= arm;
  } else {
    int kind = part == 0 ? uPointKind : part == 1 ? uBarrelKind : uShaftKind;
    vec3 base = part == 0 ? uPoint : part == 1 ? uBarrel : uShaft;
    vec3 n = N;
    float groove = 0.0;
    if (part == 1 && s > uGrip.z && s < uGrip.w && (kind <= 1)) {
      // knurled rings: the surface dips between them
      float f = fract((s - uGrip.z) / uKnurl);
      groove = smoothstep(0.55, 0.8, f) * (1.0 - smoothstep(0.85, 1.0, f));
    }
    vec3 R = reflect(-V, n);
    float diff = max(ndl, 0.0);
    if (kind <= 1) {
      // metal: the room in it, tinted by the metal, a hard highlight from the lamp
      vec3 tint = base * (kind == 1 ? 0.85 : 1.0);
      float fres = 0.25 + 0.75 * pow(1.0 - max(dot(n, V), 0.0), 4.0);
      col = tint * env(R) * (0.55 + 0.45 * fres) + tint * uLamp * diff * 0.25;
      col += uLamp * pow(max(dot(n, H), 0.0), kind == 1 ? 50.0 : 90.0) * (kind == 1 ? 0.7 : 1.1);
      col *= 1.0 - groove * 0.62;
    } else if (kind == 2) {
      // moulded plastic: colour, a white gloss, bands of the second colour on the barrel
      vec3 b = base;
      if (part == 1 && s > uGrip.z && s < uGrip.w) {
        float f = fract((s - uGrip.z) / (uKnurl * 2.4));
        b = mix(b, uRing, smoothstep(0.62, 0.68, f) * (1.0 - smoothstep(0.9, 0.96, f)));
      }
      col = b * (uAmb * 1.5 + uLamp * diff * 0.95);
      col += uLamp * pow(max(dot(n, H), 0.0), 70.0) * 0.55 + env(R) * 0.06;
    } else if (kind == 3) {
      // a dark body with rings of glowing paint
      col = base * (uAmb + uLamp * diff * 0.5) + env(R) * 0.08 + uLamp * pow(max(dot(n, H), 0.0), 60.0) * 0.3;
      float f = fract((s - uGrip.z) / (uKnurl * 2.2));
      float ring = (part == 2 ? step(0.5, abs(fract(s * 18.0) - 0.5) * 2.0) * 0.6 : smoothstep(0.55, 0.62, f) * (1.0 - smoothstep(0.85, 0.92, f)));
      if (part == 1 && (s < uGrip.z || s > uGrip.w)) ring = 0.0;
      col += uGlowC * ring * (0.9 + 0.8 * uGlow);
    } else {
      // cane or a dark shaft: plain, a little sheen
      col = base * (uAmb * 1.4 + uLamp * diff * 0.9) + uLamp * pow(max(dot(n, H), 0.0), 30.0) * (kind == 5 ? 0.25 : 0.12);
    }
  }
  col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
  float a = uAlpha * alpha;
  o = vec4(col * a, a);
}`;

// ------------------------------------------------------------------ geometry

/** The round parts of a dart of `look`, `set`: one lathe each, tagged 0 point, 1 barrel, 2 shaft (z from tip 0 to tail 1). */
function bodyGeometry(look, set) {
  const spec = DART_STYLES[look][set];
  const parts = [];
  const tags = [];
  const cap = (prof) => {
    // walk upward in z, closing both ends on the axis
    const pts = [[0, prof[0][0]]];
    for (const [z, r] of prof) pts.push([r, z]);
    pts.push([0, prof[prof.length - 1][0]]);
    return pts;
  };
  const pt = dartProfile('point', spec);
  parts.push(latheGeometry(cap(pt), 16));
  tags.push(0);
  const br = dartProfile('barrel', spec);
  // more rings along the barrel so its silhouette stays round when it is near
  const brFine = [];
  for (let i = 0; i < br.length - 1; i++) {
    const [z0, r0] = br[i];
    const [z1, r1] = br[i + 1];
    const n = Math.max(1, Math.round((z1 - z0) / 0.02));
    for (let k = 0; k < n; k++) brFine.push([z0 + ((z1 - z0) * k) / n, r0 + ((r1 - r0) * k) / n]);
  }
  brFine.push(br[br.length - 1]);
  parts.push(latheGeometry(cap(brFine), 28));
  tags.push(1);
  const sh = dartProfile('shaft', spec);
  parts.push(latheGeometry(cap(sh), 14));
  tags.push(2);
  return mergeGeometry(parts, tags);
}

const VANE_S0 = 0.58;
const VANE_S1 = 1.04;
const VANE_H = 0.19;

/** Four flight vanes round the axis: quads in (radial, z), UV over the painted shape. */
function vaneGeometry() {
  const nv = 16;
  const position = new Float32Array(nv * 3);
  const normal = new Float32Array(nv * 3);
  const uv = new Float32Array(nv * 2);
  const index = new Uint32Array(24);
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    const ex = Math.cos(a);
    const ey = Math.sin(a);
    const corners = [[VANE_S0, 0], [VANE_S1, 0], [VANE_S1, VANE_H], [VANE_S0, VANE_H]];
    corners.forEach(([s, h], i) => {
      const v = k * 4 + i;
      position[v * 3] = ex * h;
      position[v * 3 + 1] = ey * h;
      position[v * 3 + 2] = s;
      // normal: z x e
      normal[v * 3] = -ey;
      normal[v * 3 + 1] = ex;
      normal[v * 3 + 2] = 0;
      uv[v * 2] = (s - VANE_S0) / (VANE_S1 - VANE_S0);
      uv[v * 2 + 1] = h / VANE_H;
    });
    index.set([k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3], k * 6);
  }
  const extra = new Float32Array(nv).fill(3);
  return { position, normal, uv, index, extra, extraSize: 1 };
}

/** A capsule from a (radius ra) to b (radius rb), as a lathe about the segment. */
function capsule(a, b, ra, rb) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const l = Math.hypot(dx, dy, dz) || 1e-6;
  const prof = [];
  const N = 5;
  for (let i = 0; i <= N; i++) {
    const t = -Math.PI / 2 + (i / N) * (Math.PI / 2);
    prof.push([ra * Math.cos(t), ra * Math.sin(t)]);
  }
  for (let i = 1; i <= N; i++) {
    const t = (i / N) * (Math.PI / 2);
    prof.push([rb * Math.cos(t), l + rb * Math.sin(t)]);
  }
  prof[0][0] = 0;
  prof[prof.length - 1][0] = 0;
  const g = latheGeometry(prof, 14);
  // +z to the segment
  const z = [dx / l, dy / l, dz / l];
  const ref = Math.abs(z[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let x = [ref[1] * z[2] - ref[2] * z[1], ref[2] * z[0] - ref[0] * z[2], ref[0] * z[1] - ref[1] * z[0]];
  const xl = Math.hypot(x[0], x[1], x[2]);
  x = [x[0] / xl, x[1] / xl, x[2] / xl];
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  const m = new Float32Array([x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, a[0], a[1], a[2], 1]);
  return transformGeometry(g, m);
}

/**
 * A right hand in a pinch grip, in centimetres in the hand's frame: x to the thrower's right, y up,
 * z forward along the dart (toward the tip); the origin is the barrel's middle, on its axis.
 */
export const HAND_BONES = [
  // index finger: its tip on the barrel's upper right, curling down beside it
  [[0.85, 0.8, 0.55], [2.0, 0.9, -0.8], 0.66, 0.74],
  [[2.0, 0.9, -0.8], [3.1, -0.9, -1.7], 0.74, 0.82],
  [[3.1, -0.9, -1.7], [3.3, -3.8, -2.2], 0.82, 0.92],
  // thumb, under the barrel on the left
  [[-1.0, -0.75, 0.25], [-1.5, -2.4, -0.6], 0.78, 0.88],
  [[-1.5, -2.4, -0.6], [-0.8, -4.6, -1.4], 0.88, 1.05],
  [[-0.8, -4.6, -1.4], [1.0, -7.0, -2.4], 1.05, 1.4],
  // middle finger, under the front of the barrel
  [[0.45, -1.25, 1.35], [1.7, -2.3, 0.9], 0.68, 0.76],
  [[1.7, -2.3, 0.9], [3.1, -3.0, -0.2], 0.76, 0.84],
  [[3.1, -3.0, -0.2], [4.6, -4.6, -1.9], 0.84, 0.92],
  // ring and little fingers, curled in
  [[2.6, -3.4, 0.6], [3.9, -3.9, -0.6], 0.68, 0.78],
  [[3.9, -3.9, -0.6], [5.5, -5.4, -2.0], 0.78, 0.86],
  [[3.4, -4.4, 0.2], [4.6, -4.9, -0.9], 0.58, 0.68],
  [[4.6, -4.9, -0.9], [6.0, -6.3, -2.2], 0.68, 0.76],
  // the palm and the back of the hand, below the dart: it reaches up from under it, the flights stand clear
  [[3.3, -3.8, -2.2], [2.8, -8.5, -3.4], 1.45, 1.95],
  [[4.6, -4.6, -1.9], [3.8, -8.8, -3.6], 1.55, 2.05],
  [[5.8, -5.8, -2.1], [4.6, -9.0, -3.6], 1.35, 1.85],
  [[1.0, -7.0, -2.4], [2.4, -9.2, -3.6], 1.5, 1.9],
  // the wrist and the arm, going down out of the picture
  [[3.4, -9.4, -3.8], [4.0, -26.0, -9.0], 2.4, 3.2],
];

function handGeometry() {
  const parts = HAND_BONES.map(([a, b, ra, rb]) => capsule(a, b, ra, rb));
  return mergeGeometry(parts, parts.map(() => 4));
}

// ------------------------------------------------------------------ flight textures

function flightCanvas(look, set) {
  if (typeof document === 'undefined') return null;
  const W = 256;
  const Hh = 112;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = Hh;
  const c = cv.getContext('2d');
  if (!c) return null;
  const spec = DART_STYLES[look][set].flight;
  const pts = FLIGHT_SHAPES[spec.shape];
  const extra = FLIGHT_EXTRA[spec.shape];
  const X = (s) => ((s - VANE_S0) / (VANE_S1 - VANE_S0)) * W;
  const Y = (h) => (h / VANE_H) * Hh;
  const path = (list) => {
    c.beginPath();
    c.moveTo(X(list[0][0]), Y(list[0][1]));
    for (let i = 1; i < list.length; i++) c.lineTo(X(list[i][0]), Y(list[i][1]));
    c.closePath();
  };
  c.clearRect(0, 0, W, Hh);
  path(pts);
  c.save();
  c.clip();
  const gr = c.createLinearGradient(0, 0, 0, Hh);
  gr.addColorStop(0, spec.base);
  gr.addColorStop(1, spec.base);
  c.fillStyle = gr;
  c.fillRect(0, 0, W, Hh);
  // a sheen across, and the darker root by the shaft
  const sh = c.createLinearGradient(0, 0, 0, Hh);
  sh.addColorStop(0, 'rgba(0,0,0,0.35)');
  sh.addColorStop(0.25, 'rgba(0,0,0,0)');
  sh.addColorStop(0.7, 'rgba(255,255,255,0.08)');
  sh.addColorStop(1, 'rgba(0,0,0,0.1)');
  c.fillStyle = sh;
  c.fillRect(0, 0, W, Hh);
  if (extra && extra.accent && extra.accent.length > 2) {
    path(extra.accent);
    c.fillStyle = spec.accent;
    c.fill();
  }
  if (spec.shape === 'feather') {
    c.strokeStyle = 'rgba(90,70,40,0.35)';
    c.lineWidth = 1.2;
    for (const [s0, h0, s1, h1] of extra.barbs) {
      c.beginPath();
      c.moveTo(X(s0), Y(h0));
      c.lineTo(X(s1), Y(h1));
      c.stroke();
    }
    // the red band of a fletched feather
    c.fillStyle = spec.accent;
    c.globalAlpha = 0.85;
    c.fillRect(X(0.8), 0, X(0.86) - X(0.8), Hh);
    c.globalAlpha = 1;
  } else {
    // a printed stripe near the trailing edge
    c.fillStyle = spec.accent;
    c.globalAlpha = 0.9;
    c.fillRect(X(0.83), 0, X(0.855) - X(0.83), Hh);
    c.globalAlpha = 1;
  }
  c.restore();
  path(pts);
  c.strokeStyle = spec.edge;
  c.lineWidth = 3;
  c.stroke();
  // the spine where it meets the shaft
  c.fillStyle = spec.edge;
  c.fillRect(0, 0, W, 4);
  return cv;
}

// ------------------------------------------------------------------ the shared renderer

let shared = null; // { canvas, kit, prog, bodies, vanes, hand, textures, w, h, lost }
let users = 0;
let broken = false;

function makeShared() {
  if (broken || typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    if (!canvas || typeof canvas.addEventListener !== 'function' || typeof canvas.getContext !== 'function') {
      broken = true; // not a browser canvas (a test's stand-in)
      return null;
    }
    canvas.width = 2;
    canvas.height = 2;
    const st = { canvas, kit: null, prog: null, bodies: {}, vanes: null, hand: null, textures: {}, w: 2, h: 2, lost: false };
    st.kit = createKit(canvas, {
      alpha: true,
      antialias: true,
      onLost: () => {
        st.lost = true;
      },
      onRestored: () => {
        st.lost = false;
        build(st);
      },
    });
    build(st);
    return st;
  } catch (err) {
    console.error(err);
    broken = true;
    return null;
  }
}

function build(st) {
  const { kit } = st;
  st.prog = kit.program(VS, FS);
  st.bodies = {};
  st.textures = {};
  st.vanes = kit.mesh(vaneGeometry());
  st.hand = kit.mesh(handGeometry());
}

function bodyOf(st, look, set) {
  const k = `${look}/${set}`;
  if (!st.bodies[k]) st.bodies[k] = st.kit.mesh(bodyGeometry(look, set));
  return st.bodies[k];
}
function flightTex(st, look, set) {
  const k = `${look}/${set}`;
  if (!st.textures[k]) {
    const cv = flightCanvas(look, set);
    st.textures[k] = cv ? st.kit.texture(cv, { mipmap: true, aniso: 4 }) : null;
  }
  return st.textures[k];
}

/** Does this device have WebGL2 at all? A throwaway context, given back at once (for choosing the view). */
export function canWebGL2() {
  if (broken) return false;
  if (shared && !shared.lost) return true;
  try {
    if (typeof document === 'undefined') return false;
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return false;
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return true;
  } catch (e) {
    return false;
  }
}

/** Can this device draw the 3D darts? (Makes the shared context the first time.) */
export function fp3dSupported() {
  if (!shared) shared = makeShared();
  return !!shared && !shared.lost;
}

// scratch
const clip = new Float32Array(16);
const model = new Float32Array(16);
const handM = new Float32Array(16);
const xf = { a: 1, b: 0, c: 0, d: 0, e: 0, f: 0 };
const box = { x0: 0, y0: 0, x1: 0, y1: 0 };
const pic = { x: 0, y: 0 };

const styleCache = {};
function setStyleUniforms(gl, u, look, set) {
  const key = look * 3 + set;
  let c = styleCache[key];
  if (!c) {
    const spec = DART_STYLES[look][set];
    c = { spec, pc: hexLin(spec.point.base), bc: hexLin(spec.barrel.base), rc: hexLin(spec.barrel.ring || spec.barrel.glow || spec.barrel.base),
      sc: hexLin(spec.shaft.base), gc: hexLin(spec.flight.glow || spec.barrel.glow || spec.flight.base) };
    styleCache[key] = c;
  }
  const { spec, pc, bc, rc, sc, gc } = c;
  gl.uniform3f(u.uPoint, pc[0], pc[1], pc[2]);
  gl.uniform3f(u.uBarrel, bc[0], bc[1], bc[2]);
  gl.uniform3f(u.uRing, rc[0], rc[1], rc[2]);
  gl.uniform3f(u.uShaft, sc[0], sc[1], sc[2]);
  gl.uniform3f(u.uGlowC, gc[0], gc[1], gc[2]);
  gl.uniform1i(u.uPointKind, KIND[spec.point.kind] ?? 0);
  gl.uniform1i(u.uBarrelKind, KIND[spec.barrel.kind] ?? 0);
  gl.uniform1i(u.uShaftKind, KIND[spec.shaft.kind] ?? 4);
  const b0 = TIP_LEN;
  const b1 = TIP_LEN + spec.barrel.len;
  const L = b1 - b0;
  gl.uniform4f(u.uGrip, b0, b1, b0 + L * 0.24, b0 + L * 0.8);
  gl.uniform1f(u.uKnurl, spec.barrel.kind === 'tungsten' ? 0.0085 : 0.011);
}

/** The model matrix of a dart: its local z along `dir` (tip to tail), turned by `roll`, scaled by `len`, at `tip`. */
function dartMatrix(d, out) {
  const [zx, zy, zz] = d.dir;
  // a side vector square to the axis and level, then turned by the roll
  let ax = -zz;
  let ay = 0;
  let az = zx;
  let al = Math.hypot(ax, az);
  if (al < 1e-4) {
    ax = 1;
    az = 0;
    al = 1;
  }
  ax /= al;
  az /= al;
  // b = z x a
  const bx = zy * az - zz * ay;
  const by = zz * ax - zx * az;
  const bz = zx * ay - zy * ax;
  const c = Math.cos(d.roll);
  const s = Math.sin(d.roll);
  const xx = ax * c + bx * s;
  const xy = ay * c + by * s;
  const xz = az * c + bz * s;
  const yx = bx * c - ax * s;
  const yy = by * c - ay * s;
  const yz = bz * c - az * s;
  const L = d.len;
  out[0] = xx * L; out[1] = xy * L; out[2] = xz * L; out[3] = 0;
  out[4] = yx * L; out[5] = yy * L; out[6] = yz * L; out[7] = 0;
  out[8] = zx * L; out[9] = zy * L; out[10] = zz * L; out[11] = 0;
  out[12] = d.tip[0]; out[13] = d.tip[1]; out[14] = d.tip[2]; out[15] = 1;
  return out;
}

/** The hand's model matrix: right, up, forward (to the tip), centimetres to world, at the barrel's middle. */
function handMatrix(d, out) {
  const fx = -d.dir[0];
  const fy = -d.dir[1];
  const fz = -d.dir[2];
  // up: the world's up (-y) made square to forward
  let ux = 0;
  let uy = -1;
  let uz = 0;
  const k = ux * fx + uy * fy + uz * fz;
  ux -= k * fx;
  uy -= k * fy;
  uz -= k * fz;
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul;
  uy /= ul;
  uz /= ul;
  // right = up x forward
  const rx = uy * fz - uz * fy;
  const ry = uz * fx - ux * fz;
  const rz = ux * fy - uy * fx;
  const sc = d.len / 16.5; // a dart is about 15 cm; the hand is drawn a touch small so the dart reads
  const grip = FP.GRIP * d.len;
  out[0] = rx * sc; out[1] = ry * sc; out[2] = rz * sc; out[3] = 0;
  out[4] = ux * sc; out[5] = uy * sc; out[6] = uz * sc; out[7] = 0;
  out[8] = fx * sc; out[9] = fy * sc; out[10] = fz * sc; out[11] = 0;
  out[12] = d.tip[0] - fx * grip;
  out[13] = d.tip[1] - fy * grip;
  out[14] = d.tip[2] - fz * grip;
  out[15] = 1;
  return out;
}

function grow(t, x, y) {
  const dx = t.a * x + t.c * y + t.e;
  const dy = t.b * x + t.d * y + t.f;
  if (dx < box.x0) box.x0 = dx;
  if (dx > box.x1) box.x1 = dx;
  if (dy < box.y0) box.y0 = dy;
  if (dy > box.y1) box.y1 = dy;
}

/** Widen `box` by the picture of a dart (and its hand), in device px. */
function boundDart(cam, t, d) {
  const pts = d.hand ? 4 : 2;
  for (let i = 0; i < pts; i++) {
    let px;
    let py;
    let pz;
    let r;
    if (i === 0) {
      px = d.tip[0]; py = d.tip[1]; pz = d.tip[2]; r = 0.05 * d.len;
    } else if (i === 1) {
      px = d.tip[0] + d.dir[0] * d.len; py = d.tip[1] + d.dir[1] * d.len; pz = d.tip[2] + d.dir[2] * d.len; r = 0.24 * d.len;
    } else if (i === 2) {
      // the hand round the grip
      px = d.tip[0] + d.dir[0] * FP.GRIP * d.len; py = d.tip[1] + d.dir[1] * FP.GRIP * d.len; pz = d.tip[2] + d.dir[2] * FP.GRIP * d.len; r = 0.75 * d.len;
    } else {
      // the arm, out of the bottom of the picture
      px = d.tip[0] + d.dir[0] * 1.4 * d.len; py = d.tip[1] + d.len * 0.9; pz = d.tip[2] + d.dir[2] * 1.2 * d.len; r = 0.6 * d.len;
    }
    const dd = Math.max(cam.near, cam.D - pz);
    const k = cam.D / dd;
    pic.x = cam.vx + (px - cam.vx) * k;
    pic.y = cam.vy + (py - cam.vy) * k;
    const rr = r * k;
    grow(t, pic.x - rr, pic.y - rr);
    grow(t, pic.x + rr, pic.y + rr);
    grow(t, pic.x - rr, pic.y + rr);
    grow(t, pic.x + rr, pic.y - rr);
  }
  if (d.shadow > 0) {
    // the shadow on the wall lies below and to the side
    grow(t, d.tip[0] - 0.4 * d.len, d.tip[1] + 0.9 * d.len);
    grow(t, d.tip[0] + 0.6 * d.len, d.tip[1] + 0.9 * d.len);
  }
}

/**
 * The 3D renderer one 2D view uses. Shares one WebGL2 context with every other.
 */
export function createFp3d() {
  users++;
  let gone = false;
  return {
    /** True when the 3D darts can be drawn on this device now. */
    get ok() {
      return !gone && fp3dSupported();
    },

    /**
     * Draw `n` darts of `list` (fpscene.js `makeDart()` objects; `on` false ones are skipped) through the eye
     * `cam` in look `look`, over what `ctx` already holds, under its current transform (lane px to device
     * px). Returns false when nothing could be drawn (no WebGL2, nothing in this canvas).
     */
    draw(ctx, cam, look, list, n) {
      if (gone || !fp3dSupported()) return false;
      const st = shared;
      const { kit } = st;
      const { gl } = kit;
      if (kit.lost) return false;
      const cw = ctx.canvas && ctx.canvas.width;
      const ch = ctx.canvas && ctx.canvas.height;
      if (!cw || !ch) return false;
      let m = null;
      try {
        m = ctx.getTransform();
      } catch (e) {
        m = null;
      }
      if (!m) return false;
      xf.a = m.a; xf.b = m.b; xf.c = m.c; xf.d = m.d; xf.e = m.e; xf.f = m.f;
      // what part of the canvas the darts can reach
      box.x0 = Infinity; box.y0 = Infinity; box.x1 = -Infinity; box.y1 = -Infinity;
      let any = false;
      for (let i = 0; i < n; i++) {
        const d = list[i];
        if (!d || !d.on || !(d.alpha > 0.005)) continue;
        any = true;
        boundDart(cam, xf, d);
      }
      if (!any) return false;
      const bx0 = Math.max(0, Math.floor(box.x0) - 4);
      const by0 = Math.max(0, Math.floor(box.y0) - 4);
      const bx1 = Math.min(cw, Math.ceil(box.x1) + 4);
      const by1 = Math.min(ch, Math.ceil(box.y1) + 4);
      if (!(bx1 > bx0 && by1 > by0)) return false;
      // the shared canvas only grows
      if (st.w < cw || st.h < ch) {
        st.w = Math.max(st.w, cw);
        st.h = Math.max(st.h, ch);
        st.canvas.width = st.w;
        st.canvas.height = st.h;
      }
      const L = LIGHT[look] || LIGHT[0];
      const ld = L.lampAt; // the shadows on the wall fall away from the lamp
      const lm = Math.hypot(ld[0], ld[1], ld[2]);
      const lx = ld[0] / lm;
      const ly = ld[1] / lm;
      const lz = ld[2] / lm;
      clipMatrix(cam, xf, cw, ch, clip);
      gl.viewport(0, 0, cw, ch);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(bx0, ch - by1, bx1 - bx0, by1 - by0);
      gl.clearColor(0, 0, 0, 0);
      gl.clearDepth(1);
      gl.depthMask(true);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const P = st.prog;
      const u = P.u;
      P.use();
      gl.uniformMatrix4fv(u.uClip, false, clip);
      gl.uniform3f(u.uEye, cam.vx, cam.vy, cam.D);
      gl.uniform3f(u.uLampPos, cam.vx + L.lampAt[0] * cam.Rd, cam.vy + L.lampAt[1] * cam.Rd, L.lampAt[2] * cam.Rd);
      gl.uniform3f(u.uLightDir, lx, ly, lz);
      if (!L.lin) L.lin = {};
      const lin = (v) => {
        const k = v.join(',');
        if (!L.lin[k]) L.lin[k] = [Math.pow(v[0], 2.2), Math.pow(v[1], 2.2), Math.pow(v[2], 2.2)];
        return L.lin[k];
      };
      const lamp = lin(L.lamp);
      gl.uniform3f(u.uLamp, lamp[0], lamp[1], lamp[2]);
      const amb = lin(L.amb);
      gl.uniform3f(u.uAmb, amb[0], amb[1], amb[2]);
      const eu = lin(L.up);
      gl.uniform3f(u.uEnvUp, eu[0], eu[1], eu[2]);
      const em = lin(L.mid);
      gl.uniform3f(u.uEnvMid, em[0], em[1], em[2]);
      const el = lin(L.low);
      gl.uniform3f(u.uEnvLow, el[0], el[1], el[2]);
      const sk = lin(L.skin);
      gl.uniform3f(u.uSkin, sk[0], sk[1], sk[2]);
      gl.uniform1f(u.uGlow, L.glow);
      gl.uniform1f(u.uShadowZ, -1);
      gl.uniform1f(u.uShadowA, 0);
      // the darts and the hands
      for (let i = 0; i < n; i++) {
        const d = list[i];
        if (!d || !d.on || !(d.alpha > 0.005)) continue;
        const set = d.set >= 0 && d.set < 3 ? d.set | 0 : 1;
        const lk = look >= 0 && look < 3 ? look | 0 : 0;
        gl.uniform1f(u.uAlpha, d.alpha);
        if (d.dart) {
          setStyleUniforms(gl, u, lk, set);
          gl.uniformMatrix4fv(u.uModel, false, dartMatrix(d, model));
          bodyOf(st, lk, set).draw();
          const tex = flightTex(st, lk, set);
          if (tex) kit.bindTexture(u.uFlight, 0, tex);
          st.vanes.draw();
        }
        if (d.hand) {
          gl.uniformMatrix4fv(u.uModel, false, handMatrix(d, handM));
          st.hand.draw();
        }
      }
      // shadows on the wall: flattened along the light, each pass darkens once (the depth test keeps a pass
      // from darkening a pixel twice), three passes a little apart for a soft edge; the darts hide their own
      const sa = L.shadow;
      gl.depthMask(true);
      gl.depthFunc(gl.LESS);
      for (let pass = 0; pass < 3; pass++) {
        const jx = (pass - 1) * 0.06;
        const jl = Math.hypot(lx + jx, ly, lz);
        gl.uniform3f(u.uLightDir, (lx + jx) / jl, ly / jl, lz / jl);
        gl.uniform1f(u.uShadowZ, 0.4 + pass * 0.4);
        for (let i = 0; i < n; i++) {
          const d = list[i];
          if (!d || !d.on || !d.dart || !(d.shadow > 0.01) || !(d.alpha > 0.005)) continue;
          gl.uniform1f(u.uShadowA, (sa / 3) * d.shadow);
          gl.uniform1f(u.uAlpha, d.alpha);
          gl.uniformMatrix4fv(u.uModel, false, dartMatrix(d, model));
          bodyOf(st, look | 0, d.set | 0).draw();
          st.vanes.draw();
        }
      }
      gl.uniform1f(u.uShadowZ, -1);
      gl.uniform1f(u.uShadowA, 0);
      gl.disable(gl.SCISSOR_TEST);
      // copy the rectangle into the 2D canvas, device px for device px
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(st.canvas, bx0, by0 + (st.h - ch), bx1 - bx0, by1 - by0, bx0, by0, bx1 - bx0, by1 - by0);
      ctx.restore();
      return true;
    },

    dispose() {
      if (gone) return;
      gone = true;
      users--;
      if (users <= 0 && shared) {
        try {
          shared.kit.dispose();
          const lose = shared.kit.gl.getExtension('WEBGL_lose_context');
          if (lose) lose.loseContext();
        } catch (e) {
          /* already gone */
        }
        shared = null;
        users = 0;
      }
    },
  };
}

export { TAU as FP3D_TAU };
