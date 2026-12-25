// Shuffleboard, first-person 3D view, "Walnut Bar", in hand-written WebGL2. See
// docs/rec-room/CONTRACT-shuffle3d.md.
//
//   const v = createView3d({ canvas, geo, tuning });
//   v.resize(cssW, cssH, dpr);  v.draw(frame);  v.screenToLane(sx, sy, out);  v.dispose();
//
// The table top is the 2D view's own baked painting (butcher-block walnut, lines, numerals), without
// its painted lamp glows: here the two lamp bars are real light. Every surface is lit by six points
// (three along each bar) with analytic soft shadows of the pucks (an upright cylinder against each
// ray, no shadow map) and ambient occlusion from them. The lacquer, the brass and the resin reflect
// the two bars (room) and the brass wall reflects the wood round it (below). It redraws only when
// something it shows has changed.
//
// The Cosmic scene (the tuning's `scene` 1) has its own room, table, pucks and lights in cosmic-3d.js, loaded
// the first time it is asked for: `C` below, null in Classic. The geometry, the camera, the poses and the
// falls into the gutter are the same in both. Its sky moves, so it redraws about 30 times a second at rest.

import { createKit, latheGeometry, mat4 } from '../../gl/kit.js';
import { createLane } from '../../lane.js';
import { ST, FALL_S, DT } from './sim.js';
import { PALETTE, PUCK, FONT } from './theme.js';
import { bakeTable, pkVeins, pkInlay, createView } from './view.js';
import {
  VIEW3D, worldSizes, liftOf, makeCamera3d, project, pictureToLane, pictureMatrix3d, screenMatrix, mul4,
} from './camera3d.js';

let cosmicMod = null; // cosmic-3d.js, once loaded
let cosmicBroken = false; // it would not load or build here: Classic

const TAU = Math.PI * 2;
const GHOST_MS = 500;
const MAX_PK = 12; // pucks that cast shadows (the shaders' array size)
const HALO_MS = 33; // the waiting puck's halo breathes at about 30 redraws a second
// the fall into the gutter (seconds): tip over the edge, drop, rock
const OUT_S = 0.12; // the eased outward travel
const DROP_S = 0.13;
const ROCK_S = 0.28;
const TIP_MAX = 0.55; // rad
const SOFT = 0.15; // penumbra slope of the shadows
// Where the two lamp bars hang along the table, as fractions of its length. One is just past the far
// end and one past the middle, both beyond the pucks as the shooter sees them: every puck's shadow
// then falls toward the shooter, in front of the puck, where it can be seen. (A lamp straight over
// the scoring zone hides each shadow under its own puck.) Their reflections land clear of the numerals.
const LAMP_Y = [-0.04, 0.62];
// The long table (view3d 2): one bar just past the far end, one past the far foul line (beyond the waiting
// puck as the shooter sees it). Their images in the lacquer land in the 1 zone (about 0.35 H in from the far iPad's outer edge)
// and between the seam and the near foul line, clear of the numerals and lines (CONTRACT-shuffle3d.md section 7). The lamps' reach grows
// with the table, so its middle is not left in the dark.
const LAMP_Y_LONG = [0, 0.6];
const LAMP_R_LONG = 1.9; // the lamps' reach, times the short table's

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

// Lamps (two pendant bars), the falloff, the shadows, the room in a reflection and the tone map,
// shared by the world and puck shaders.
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
uniform int uNPk;
uniform vec4 uPk[12];   // x, y, base z, radius
uniform vec2 uPkH[12];  // height, opacity
uniform int uSelf;      // index of the puck being drawn, -1 for the table
uniform float uSoft;    // penumbra slope
uniform float uBarT;    // half the width of a lamp bar's lit face
uniform float uLampI;   // how bright the lamp's face is
uniform sampler2D uTab;
uniform vec4 uMap;      // uv = xy * uMap.zw + uMap.xy
uniform vec4 uBoard;    // x0 y0 x1 y1
uniform float uGd;      // gutter depth
out vec4 o;
const vec3 LAMP = vec3(1.0, 0.80, 0.58);
const vec3 FACE = vec3(1.0, 0.84, 0.60); // a lamp bar's lit face, seen in a reflection
const float AMB = 0.17;
const float DW = 1.15;  // weight of the direct light
vec3 lampPt(vec3 lp, vec3 P) { return vec3(clamp(P.x, uBarX.x, uBarX.y), lp.y, lp.z); }
float att(vec3 d) { return 1.0 / (1.0 + dot(d, d) / (uLampR * uLampR)); }
vec3 tone(vec3 x) {
  x *= uExp;
  x = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  return pow(clamp(x, 0.0, 1.0), vec3(1.0 / 2.2));
}
float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
}

// six lamp points, three along each bar
vec3 lampPt6(int j) {
  vec3 c = j < 3 ? uL0 : uL1;
  float k = float(j < 3 ? j : j - 3);
  return vec3(mix(uBarX.x, uBarX.y, (k + 0.5) / 3.0), c.y, c.z);
}

// vis[0..5]: how much of each lamp point reaches P. vis[6]: how much of the reflected ray R gets past
// the pucks. ao: how much of the room's dim light reaches P. A puck is an upright cylinder; its shadow
// is the distance from its axis to the ray's passage through its height band, against its radius, and
// the penumbra widens with how high the ray passes: tight at the foot, soft at the tip.
void occl(vec3 P, vec3 R, out float vis[7], out float ao) {
  for (int j = 0; j < 7; j++) vis[j] = 1.0;
  ao = 1.0;
  for (int i = 0; i < 12; i++) {
    if (i >= uNPk) break;
    if (i == uSelf) continue;
    vec4 pk = uPk[i];
    vec2 q = pk.xy - P.xy;
    float dd = dot(q, q);
    if (dd > 20.0 * pk.w * pk.w) continue;
    float top = pk.z + uPkH[i].x;
    float z0 = max(pk.z, P.z);
    if (top <= z0 + 0.01) continue;
    float op = uPkH[i].y;
    float gap = max(sqrt(dd) - pk.w, 0.0);
    float hh = top - P.z;
    ao *= 1.0 - op * 0.9 * (1.0 - gap / sqrt(gap * gap + hh * hh)) * (pk.w / (pk.w + gap)) * exp(-(z0 - P.z) / hh);
    for (int j = 0; j < 7; j++) {
      vec3 d = j < 6 ? lampPt6(j) - P : R;
      if (d.z <= 1e-4) continue;
      vec2 s = d.xy / d.z;
      vec2 ac = q - s * (z0 - P.z);
      vec2 ab = s * (top - z0);
      float h = clamp(dot(ac, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
      float dist = length(ac - ab * h);
      float rise = (z0 - P.z) + (top - z0) * h;
      float pen = max(0.8, (j < 6 ? uSoft : 0.05) * rise * sqrt(1.0 + dot(s, s)));
      vis[j] *= 1.0 - op * (1.0 - smoothstep(pk.w - pen, pk.w + pen, dist));
    }
  }
}

// the room seen in a reflection (R.z > 0): two lamp bars on a dark ceiling
vec3 room(vec3 P, vec3 R, float blur) {
  float t = (uL0.z - P.z) / max(R.z, 0.02);
  vec2 h = P.xy + R.xy * t;
  float e = blur * t + 5.0;
  vec3 c = vec3(0.030, 0.022, 0.016) + vec3(0.05, 0.034, 0.022) * pow(1.0 - R.z, 3.0);
  for (int i = 0; i < 2; i++) {
    float ly = i == 0 ? uL0.y : uL1.y;
    float ex = e * 2.2; // a lamp's ends fade softer than its sides
    float bx = smoothstep(uBarX.x - ex, uBarX.x + ex, h.x) * (1.0 - smoothstep(uBarX.y - ex, uBarX.y + ex, h.x));
    float dy = (h.y - ly) / (uBarT + e);
    c += FACE * uLampI * bx * exp(-dy * dy) * (uBarT / (uBarT + e));
  }
  return c;
}

// the table seen in a downward reflection (R.z <= 0): the wood (a little blurred), or dark felt
vec3 below(vec3 P, vec3 R) {
  float t = max(P.z, 0.0) / max(-R.z, 0.08);
  vec2 q = P.xy + R.xy * t;
  vec3 Pq = vec3(q, 0.0);
  float lit = 0.0;
  for (int i = 0; i < 2; i++) {
    vec3 d = lampPt(i == 0 ? uL0 : uL1, Pq) - Pq;
    lit += max(d.z / length(d), 0.0) * att(d);
  }
  bool inb = q.x > uBoard.x && q.x < uBoard.z && q.y > uBoard.y && q.y < uBoard.w;
  vec3 alb = textureLod(uTab, q * uMap.zw + uMap.xy, 2.0).rgb * (inb ? 1.0 : 0.55);
  return alb * (AMB + DW * 0.5 * lit * LAMP);
}

// diffuse light from the six lamp points
vec3 direct(vec3 P, vec3 N, float vis[7]) {
  vec3 c = vec3(0.0);
  for (int j = 0; j < 6; j++) {
    vec3 d = lampPt6(j) - P;
    c += max(dot(N, normalize(d)), 0.0) * att(d) * vis[j];
  }
  return LAMP * c / 3.0;
}

// the lamp points' gloss: x = a tight lobe, y = a broad faint one
vec2 gloss6(vec3 P, vec3 N, vec3 V, float vis[7], float pw) {
  vec2 r = vec2(0.0);
  for (int j = 0; j < 6; j++) {
    vec3 d = lampPt6(j) - P;
    vec3 H = normalize(normalize(d) + V);
    float nh = max(dot(N, H), 0.0);
    float a = att(d) * vis[j];
    r.x += pow(nh, pw) * a;
    r.y += pow(nh, pw * 0.09) * a;
  }
  return r / 3.0;
}`;

const FS_WORLD = `${COMMON}
uniform int uMode; // 0 board, 1 felt, 2 rail top, 3 board wall, 4 rail wall, 5 floor
uniform vec4 uBox; // table outline incl. rail, for the floor's shade
uniform vec4 uLane; // the lane: 0 0 W L
uniform float uSize;
void main() {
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
    o = vec4(tone(base * shade * (0.35 + 3.0 * pool) * (c * 2.0)), 1.0);
    return;
  }
  vec3 P = vW;
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - P);
  float NV = max(dot(N, V), 0.0);
  vec3 R = reflect(-V, N);
  vec2 uv = P.xy * uMap.zw + uMap.xy;
  float vis[7];
  float ao;
  occl(P, R, vis, ao);
  vec3 dir = direct(P, N, vis) * DW * mix(1.0, ao, 0.5);
  // part of the room's dim light is the lamps' own bounce, so it dims in their shadow too
  float amb = AMB * ao * (0.5 + 0.5 * (vis[0] + vis[1] + vis[2] + vis[3] + vis[4] + vis[5]) / 6.0);
  vec3 col;
  if (uMode == 0) {
    // the lacquered board: wood with a fine grain, a mirror for the two bars
    vec3 alb = texture(uTab, uv).rgb;
    float fade = 1.0 - smoothstep(0.35, 1.2, fwidth(P.x));
    float gn = vnoise(vec2(P.x * 0.9, P.y * 0.045)) * 0.6 + vnoise(vec2(P.x * 3.1, P.y * 0.14)) * 0.4;
    alb *= 1.0 + (gn - 0.5) * 0.12 * fade;
    // The finish is poured over the grain and is not dead flat: the bars' images waver a little with it.
    float wob = vnoise(vec2(P.x * 0.4, P.y * 0.03));
    vec3 Rw = normalize(R + vec3(wob - 0.5, vnoise(vec2(P.x * 0.23 + 7.0, P.y * 0.021)) - 0.5, 0.0) * 0.005);
    float F = 0.06 + 0.94 * pow(1.0 - NV, 5.0);
    vec3 refl = room(P, Rw, 0.004) + room(P, R, 0.12) * 0.45;
    col = alb * (amb + dir) * (1.0 - F) + refl * vis[6] * F;
  } else if (uMode == 1) {
    // the felt: matte, a soft sheen at grazing angles, darker toward both walls of the gutter
    vec3 alb = texture(uTab, uv).rgb;
    vec2 dd = max(max(uBoard.xy - P.xy, P.xy - uBoard.zw), 0.0);
    float db = length(dd);
    float dr = min(min(P.x - uLane.x, uLane.z - P.x), min(P.y - uLane.y, uLane.w - P.y));
    float k = 0.6 * uGd;
    float edge = (1.0 - 0.6 * exp(-db / k)) * (1.0 - 0.45 * exp(-max(dr, 0.0) / k));
    col = alb * (amb * edge + dir * (1.0 + 1.2 * pow(1.0 - NV, 3.0)) * edge);
  } else if (uMode == 2) {
    // the lacquered rail top and its chamfers
    vec3 alb = texture(uTab, uv).rgb;
    float F = 0.05 + 0.95 * pow(1.0 - NV, 5.0);
    col = alb * (amb + dir) * (1.0 - F) + room(P, R, 0.05) * vis[6] * F;
  } else if (uMode == 3) {
    // the board's side: the strips carry down, darker toward the foot, a bright finish line at the top
    vec2 sp = clamp(P.xy, uBoard.xy + 4.0, uBoard.zw - 4.0);
    vec3 alb = texture(uTab, sp * uMap.zw + uMap.xy).rgb;
    float dep = smoothstep(-uGd, 0.0, P.z);
    alb *= mix(0.3, 1.0, dep);
    col = alb * (amb * 0.8 + dir) + vec3(0.008, 0.026, 0.013) * (1.0 - dep);
    col += alb * 0.9 * smoothstep(-3.2, -0.5, P.z);
  } else {
    // the rail's walls (inside, facing the felt, and outside): the painted wood, darker toward the foot
    vec2 sp = P.xy - N.xy * 4.0;
    vec3 alb = texture(uTab, sp * uMap.zw + uMap.xy).rgb;
    alb *= mix(0.3, 1.0, smoothstep(-uGd, uSize * 0.04, P.z));
    col = alb * (amb * 0.8 + dir) + vec3(0.006, 0.02, 0.01) * smoothstep(0.0, -uGd, P.z);
  }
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
void main() {
  vec3 N = normalize(vN);
  vec3 P = vW;
  vec3 E = uEye;
  float alpha = uAlpha;
  if (uMirror > 0.5) {
    // the image of a puck in the lacquer: seen through the board at q, weighted by the board's own Fresnel
    float k = uEye.z / (uEye.z - vW.z);
    vec2 q = uEye.xy + (vW.xy - uEye.xy) * k;
    float m = smoothstep(uBoard.x, uBoard.x + 8.0, q.x) * smoothstep(uBoard.z, uBoard.z - 8.0, q.x)
            * smoothstep(uBoard.y, uBoard.y + 8.0, q.y) * smoothstep(uBoard.w, uBoard.w - 8.0, q.y);
    // Lacquer over wood blurs what it mirrors: only the puck's foot shows, strongest where it stands
    // and gone within half its height (the sharp image of the whole puck read as a ghost).
    float fade = 1.0 - smoothstep(0.0, uPh * 0.6, -vW.z);
    vec3 Vb = normalize(uEye - vec3(q, 0.0));
    float Fb = 0.06 + 0.94 * pow(1.0 - max(Vb.z, 0.0), 5.0);
    alpha *= m * fade * fade * min(1.0, Fb * 3.5);
    if (alpha < 0.002) discard;
    // shade the real point, as seen from the mirrored eye
    P = vec3(vW.xy, -vW.z);
    N = vec3(N.xy, -N.z);
    E = vec3(uEye.xy, -uEye.z);
  }
  vec3 V = normalize(E - P);
  float NV = max(dot(N, V), 0.0);
  vec3 R = reflect(-V, N);
  float vis[7];
  float ao;
  occl(P, R, vis, ao);
  vec3 col;
  if (uMat == 0) {
    // polished brass: no diffuse colour, it shows its surroundings, tinted
    vec3 F0 = vec3(0.95, 0.74, 0.36);
    vec3 spec = F0 + (1.0 - F0) * pow(1.0 - NV, 5.0);
    vec3 env = R.z > 0.0 ? room(P, R, 0.06) * vis[6] : below(P, R) + vec3(0.05, 0.036, 0.014);
    float tt = mix(vL.z * 2.2, length(vL.xy) * 1.1, smoothstep(0.5, 0.9, abs(N.z)));
    env *= 0.955 + 0.045 * sin(tt * 3.0 + 2.0 * sin(tt * 0.9));
    float foot = mix(1.0, mix(0.42, 1.0, smoothstep(0.0, 0.42 * uPh, vL.z)), 1.0 - abs(N.z));
    vec2 gl = gloss6(P, N, V, vis, 240.0);
    col = spec * (env * foot * mix(1.0, ao, 0.6) + LAMP * (gl.x * 4.0 + gl.y * 0.5));
  } else {
    // resin under a clear coat: the cap texture, lit by the six points, a lamp bar streaking the dome
    vec2 uv = vL.xy / (2.0 * uCapR) + 0.5;
    vec3 alb = texture(uCap, uv).rgb;
    vec3 dir = direct(P, N, vis) * DW * mix(1.0, ao, 0.4);
    float rr = length(vL.xy) / uCapR;
    float capAo = 1.0 - 0.45 * smoothstep(0.78, 1.0, rr);
    float F = 0.05 + 0.95 * pow(1.0 - NV, 5.0);
    vec3 env = R.z > 0.0 ? room(P, R, 0.03) * vis[6] : below(P, R);
    vec2 gl = gloss6(P, N, V, vis, 300.0);
    col = alb * (AMB * ao * capAo + dir * capAo) + LAMP * (gl.x * 2.0 + gl.y * 0.25) + env * F;
  }
  col *= uDim * mix(0.55, 1.0, smoothstep(-uGd, 0.0, P.z));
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
  const seamHelper = createView({ geo: g, tuning: { ...tu, scene: 0 } }); // only its seam target is used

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
  let C = null; // the Cosmic scene's things (cosmic-3d.js) while it is on
  let gone = false; // disposed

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
    C = null;
  }

  function build() {
    const cosmic = !!tu && tu.scene === 1 && !cosmicBroken;
    if (cosmic && !cosmicMod) {
      // Its code is on the way: what is on screen (Classic, or nothing yet) stays until it is here.
      import('./cosmic-3d.js').then(
        (m) => { cosmicMod = m; },
        (err) => { console.error(err); cosmicBroken = true; },
      ).then(() => {
        if (gone || lost || C) return;
        build();
        dirty = true;
      });
      return;
    }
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
    if (!cosmic) {
      res.world = kit.program(VS, FS_WORLD);
      res.puck = kit.program(VS, FS_PUCK);
    }
    res.decal = kit.program(VS, FS_DECAL);
    res.full = kit.program(VS_FULL, FS_DECAL);

    if (!cosmic) {
    // the table, baked by the 2D view (without its painted lamps) and used as the colour of every surface
    // At most 4000 px along the table; the long table keeps its width's detail (a finer scale across).
    const want = Math.min(1.5, 4000 / (L + rw * 3.2));
    const tb = g.long
      ? bakeTable(g, Math.min(1.5, 4000 / (W + rw * 3.2)), { flat: true, wantY: want })
      : bakeTable(g, want, { flat: true });
    res.tab = kit.texture(tb.canvas, { mipmap: true, srgb: true, aniso: 8 });
    const wl = W + tb.margin * 2;
    const hl = L + tb.margin * 2;
    res.map = [tb.margin / wl, tb.margin / hl, 1 / wl, 1 / hl];
    tb.canvas.width = tb.canvas.height = 0;
    }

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
    // The rail's top: a ring of three strips, offset o from the lane's edge (0 inside, rw outside) at
    // height z: an inner chamfer, the flat top, an outer chamfer. Each side is a trapezoid, mitred at the corners.
    const cw = rw * 0.12;
    const ringQuads = (o0, z0, o1, z1) => {
      const len = Math.hypot(o1 - o0, z1 - z0);
      const n = -(z1 - z0) / len; // the normal's part along the outward direction
      const nz = (o1 - o0) / len;
      const A = (o, z) => [-o, -o, z];
      const B = (o, z) => [W + o, -o, z];
      const C = (o, z) => [W + o, L + o, z];
      const D = (o, z) => [-o, L + o, z];
      return [
        Q(A(o0, z0), B(o0, z0), B(o1, z1), A(o1, z1), [0, -n, nz]),
        Q(B(o0, z0), C(o0, z0), C(o1, z1), B(o1, z1), [n, 0, nz]),
        Q(C(o0, z0), D(o0, z0), D(o1, z1), C(o1, z1), [0, n, nz]),
        Q(D(o0, z0), A(o0, z0), A(o1, z1), D(o1, z1), [-n, 0, nz]),
      ];
    };
    res.railTop = quadMesh(kit, [
      ...ringQuads(0, rh - cw, cw, rh),
      ...ringQuads(cw, rh, rw - cw, rh),
      ...ringQuads(rw - cw, rh, rw, rh - cw),
    ]);
    res.boardWall = quadMesh(kit, [
      Q([x0, y0, fz], [x0, y1, fz], [x0, y1, 0], [x0, y0, 0], [-1, 0, 0]),
      Q([x1, y0, fz], [x1, y1, fz], [x1, y1, 0], [x1, y0, 0], [1, 0, 0]),
      Q([x0, y0, fz], [x1, y0, fz], [x1, y0, 0], [x0, y0, 0], [0, -1, 0]),
      Q([x0, y1, fz], [x1, y1, fz], [x1, y1, 0], [x0, y1, 0], [0, 1, 0]),
    ]);
    const rt = rh - cw; // where the walls meet the chamfers
    res.railWall = quadMesh(kit, [
      Q([0, 0, fz], [0, L, fz], [0, L, rt], [0, 0, rt], [1, 0, 0]),
      Q([W, 0, fz], [W, L, fz], [W, L, rt], [W, 0, rt], [-1, 0, 0]),
      Q([0, 0, fz], [W, 0, fz], [W, 0, rt], [0, 0, rt], [0, 1, 0]),
      Q([0, L, fz], [W, L, fz], [W, L, rt], [0, L, rt], [0, -1, 0]),
      // the rail's outer face, down to the floor
      Q([-rw, -rw, sz.floorZ], [-rw, L + rw, sz.floorZ], [-rw, L + rw, rt], [-rw, -rw, rt], [-1, 0, 0]),
      Q([W + rw, -rw, sz.floorZ], [W + rw, L + rw, sz.floorZ], [W + rw, L + rw, rt], [W + rw, -rw, rt], [1, 0, 0]),
      Q([-rw, -rw, sz.floorZ], [W + rw, -rw, sz.floorZ], [W + rw, -rw, rt], [-rw, -rw, rt], [0, -1, 0]),
      Q([-rw, L + rw, sz.floorZ], [W + rw, L + rw, sz.floorZ], [W + rw, L + rw, rt], [-rw, L + rw, rt], [0, 1, 0]),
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

    // The puck: a machined brass weight and a domed resin cap, one mesh each, in lane px. latheGeometry
    // smooths between neighbouring points, so a point written twice is a crisp edge.
    const ph = sz.puckH;
    const capR = r * 0.815;
    const shoulder = [];
    for (let k = 0; k <= 4; k++) {
      const a = (k / 4) * (Math.PI / 2);
      shoulder.push([r * 0.88 + r * 0.12 * Math.cos(a), ph * 0.8 + ph * 0.2 * Math.sin(a)]);
    }
    const body = latheGeometry([
      [0, 0], [r * 0.915, 0], [r * 0.915, 0], [r * 0.985, ph * 0.07], [r * 0.985, ph * 0.07], [r, ph * 0.09],
      [r, ph * 0.44], [r, ph * 0.44], // the machined groove
      [r * 0.965, ph * 0.44], [r * 0.965, ph * 0.44], [r * 0.965, ph * 0.5], [r * 0.965, ph * 0.5], [r, ph * 0.54],
      ...shoulder, // rounded, so the lamp's highlight glides round it
      [r * 0.835, ph], [r * 0.835, ph], [r * 0.815, ph * 0.94], [r * 0.815, ph * 0.94], // the lip, then the recess
    ], 64);
    res.brass = kit.mesh(body);
    const prof = [];
    for (let k = 0; k <= 12; k++) {
      const q = 1 - k / 12;
      prof.push([capR * q, ph * 0.94 + sz.domeH * (1 - q * q)]);
    }
    res.cap = kit.mesh(latheGeometry(prof, 64));
    res.capR = capR;
    res.tags = new Map();
    res.overlay = null;
    if (cosmic) {
      try {
        C = cosmicMod.createCosmic3d({ kit, g, sz, VS, quadMesh, ring: ringQuads });
      } catch (err) {
        console.error(err);
        cosmicBroken = true;
        return build();
      }
      res.map = [0, 0, 1, 1];
      res.puck = C.puck;
      res.capTex = C.capTex;
      lastBuildMs = performance.now() - t0;
      dirty = true;
      return;
    }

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

    // decals: the waiting puck's warm halo, the highlight ring
    {
      const c = canvasOf(128, 128);
      const x = c.getContext('2d');
      const gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
      gr.addColorStop(0, 'rgba(255,196,120,0)');
      gr.addColorStop(0.3, 'rgba(255,196,120,0)');
      gr.addColorStop(0.42, 'rgba(255,196,120,1)');
      gr.addColorStop(0.7, 'rgba(255,170,90,0.35)');
      gr.addColorStop(1, 'rgba(255,150,70,0)');
      x.fillStyle = gr;
      x.fillRect(0, 0, 128, 128);
      res.halo = kit.texture(c, { mipmap: true });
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
    lastBuildMs = performance.now() - t0;
    dirty = true;
  }

  function tagTexture(value) {
    const key = String(value);
    let t = res.tags.get(key);
    if (t) return t;
    if (C) {
      t = C.tag(value);
      res.tags.set(key, t);
      return t;
    }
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

  const pkA = new Float32Array(MAX_PK * 4);
  const pkH = new Float32Array(MAX_PK * 2);

  /** Uniforms both lit programs share (the program must be in use). `n` pucks are in pkA and pkH. */
  function setCommon(p, n) {
    const gl = kit.gl;
    const u = p.u;
    gl.uniformMatrix4fv(u.uVP, false, VP);
    gl.uniform3f(u.uEye, cam.ex, cam.ey, cam.ez);
    const ly = g.long ? LAMP_Y_LONG : LAMP_Y;
    gl.uniform3f(u.uL0, g.W / 2, g.L * ly[0], sz.lampH);
    gl.uniform3f(u.uL1, g.W / 2, g.L * ly[1], sz.lampH);
    gl.uniform2f(u.uBarX, g.W * 0.2, g.W * 0.8);
    gl.uniform1f(u.uLampR, g.W * 1.3 * (g.long ? LAMP_R_LONG : 1));
    gl.uniform1f(u.uExp, 1.25);
    gl.uniform1f(u.uSoft, SOFT);
    gl.uniform1f(u.uBarT, g.W * 0.012);
    gl.uniform1f(u.uLampI, 15.0);
    gl.uniform4f(u.uMap, res.map[0], res.map[1], res.map[2], res.map[3]);
    gl.uniform4f(u.uBoard, g.x0, g.y0, g.x1, g.y1);
    gl.uniform1f(u.uGd, sz.gutterD);
    gl.uniform1i(u.uNPk, n);
    gl.uniform4fv(u.uPk, pkA);
    gl.uniform2fv(u.uPkH, pkH);
    gl.uniform1i(u.uSelf, -1);
    if (res.tab) kit.bindTexture(u.uTab, 0, res.tab);
  }

  function drawPuckAt(model, seat, opt) {
    const gl = kit.gl;
    const p = res.puck;
    const u = p.u;
    gl.uniformMatrix4fv(u.uModel, false, model);
    gl.uniform1f(u.uDim, opt.dim);
    gl.uniform1f(u.uAlpha, opt.alpha);
    gl.uniform1f(u.uMirror, opt.mirror ? 1 : 0);
    gl.uniform1i(u.uSelf, opt.self);
    if (C) gl.uniform1i(u.uSeat, seat);
    gl.uniform1i(u.uMat, 0);
    res.brass.draw();
    gl.uniform1i(u.uMat, 1);
    kit.bindTexture(u.uCap, 1, res.capTex[seat]);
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

  // ---- the fall into the gutter

  /** Which gutter a point past the board's edge is in, its edge and its width. */
  function gutterOf(x, y) {
    if (x < g.x0) return { ax: -1, ay: 0, edge: g.x0, gw: g.x0 };
    if (x > g.x1) return { ax: 1, ay: 0, edge: g.x1, gw: g.W - g.x1 };
    if (y < g.y0) return { ax: 0, ay: -1, edge: g.y0, gw: g.y0 };
    return { ax: 0, ay: 1, edge: g.y1, gw: g.L - g.y1 };
  }

  const ease = (u) => 1 - (1 - u) * (1 - u);
  const smooth01 = (u) => { const t = Math.min(1, Math.max(0, u)); return t * t * (3 - 2 * t); };

  /**
   * Where a fallen puck is, in closed form from the sim's shared state (x, y, fallS), so both iPads draw
   * the same. The centre crosses the edge, the puck pivots on the board's corner as it moves out (the
   * tilt grows with the distance), clears the wall and only then drops, lands, rocks twice and lies flat.
   * `t` is the seconds since it began falling (99: where it will lie).
   */
  function fallPose(p, t) {
    const r = g.r;
    const ph = sz.puckH;
    const s = gutterOf(p.x, p.y);
    const narrow = s.gw < r * 2.04; // the near end: narrower than a puck, it fades out as it always did
    const outSim = Math.max(0, s.ax ? (p.x - s.edge) * s.ax : (p.y - s.edge) * s.ay);
    const base = narrow ? s.gw * 0.5 : r * 1.02;
    const outMax = narrow ? s.gw * 0.5 : s.gw - r;
    const out = Math.min(outMax, Math.max(base * ease(Math.min(1, t / OUT_S)), outSim));
    const rc = Math.min(r, base); // clear of the wall once the centre is this far out
    const tc = OUT_S * (1 - Math.sqrt(1 - Math.min(rc / base, 0.9999)));
    const gd = sz.gutterD;
    const half = ph / 2;
    const tipZ = (th, oc) => -oc * Math.tan(th) + half * (1 / Math.cos(th) - 1); // underside through the corner
    const flatZ = (th) => -gd + r * Math.sin(Math.abs(th)) - half * (1 - Math.cos(th)); // lowest rim on the felt
    let th;
    let z;
    if (t < tc) {
      th = TIP_MAX * smooth01(out / rc);
      z = tipZ(th, Math.min(out, rc));
    } else {
      const th1 = TIP_MAX;
      const z1 = tipZ(th1, rc);
      const u2 = (t - tc) / DROP_S;
      if (u2 < 1) {
        th = th1 * (1 - u2) * (1 - u2);
        z = Math.max(z1 + (-gd - z1) * u2 * u2, flatZ(th));
      } else {
        const v = Math.min(1, (t - tc - DROP_S) / ROCK_S);
        th = 0.1 * (1 - v) * (1 - v) * Math.sin(3 * Math.PI * v);
        z = flatZ(th);
      }
    }
    let x;
    let y;
    if (s.ax) {
      x = s.edge + s.ax * out;
      y = Math.min(g.L - r, Math.max(r, p.y));
    } else {
      x = Math.min(g.W - r, Math.max(r, p.x));
      y = s.edge + s.ay * out;
    }
    const left = FALL_S - t;
    const alpha = !narrow || left >= 0.22 ? 1 : Math.max(0, left / 0.22);
    return {
      x, y, z, narrow, ax: s.ax, ay: s.ay, alpha,
      // the axis along the edge; the sign tips the puck outward
      aax: s.ax ? 0 : 1, aay: s.ax ? 1 : 0, tilt: s.ax ? s.ax * th : -s.ay * th,
    };
  }

  // Fallen pucks stay in the gutter. While one is falling its latest rest pose is remembered by id; when
  // the sim deletes it we go on drawing it from here, lying on the felt (and shading its neighbours).
  const mem = new Map();
  let memSeq = 0;
  let lastRound;
  let lastShots;

  /**
   * The coordinate along a gutter, stopped short of the pucks that fell before it in the same gutter (it
   * hits one and stops). "Before" is by `key`, the sim tick the fall began at (the frame's `tick` less
   * the ticks it has been falling), so two iPads that first see a pair of falls on different frames
   * still agree which gives way; pucks that began in the same tick go by id.
   */
  function stopShort(m, along, vsign) {
    const r2 = g.r * 2;
    let a = along;
    for (let pass = 0; pass < 2; pass++) {
      for (const e of mem.values()) {
        if (e === m || e.gax !== m.gax || e.gay !== m.gay) continue;
        if (e.key > m.key || (e.key === m.key && e.id > m.id)) continue;
        const ea = m.gax ? e.y : e.x;
        if (Math.abs(a - ea) < r2) a = a > ea || (a === ea && vsign < 0) ? ea + r2 : ea - r2;
      }
    }
    const hi = (m.gax ? g.L : g.W) - g.r;
    return Math.min(hi, Math.max(g.r, a));
  }

  function remember(frame) {
    if (typeof frame.round === 'number' && lastRound !== undefined && frame.round !== lastRound) mem.clear();
    if (typeof frame.round === 'number') lastRound = frame.round;
    if (typeof frame.shots === 'number' && lastShots !== undefined && frame.shots < lastShots) mem.clear();
    if (typeof frame.shots === 'number') lastShots = frame.shots;
    const pucks = frame.pucks || [];
    for (const p of pucks) {
      if (p.st !== ST.FALLING) {
        mem.delete(p.id);
        continue;
      }
      const rest = fallPose(p, 99);
      if (rest.narrow) { mem.delete(p.id); continue; }
      let m = mem.get(p.id);
      if (!m) {
        // The 0.1 keeps the count off a rounding edge: a fall begins part way through a tick.
        const key = typeof frame.tick === 'number' ? frame.tick - Math.floor(Math.max(0, p.fallS) / DT + 0.1) : memSeq++;
        m = { id: p.id, key, gax: rest.ax, gay: rest.ay, x: 0, y: 0, owner: p.owner, a: 0, vs: 0 };
        mem.set(p.id, m);
      }
      m.owner = p.owner;
      m.a = typeof p.a === 'number' ? p.a : spinOf(p.id);
      const v = m.gax ? p.vy : p.vx;
      if (v > 1e-6 || v < -1e-6) m.vs = v > 0 ? 1 : -1;
      m.x = rest.x;
      m.y = rest.y;
      if (m.gax) m.y = stopShort(m, rest.y, m.vs);
      else m.x = stopShort(m, rest.x, m.vs);
    }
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
    const r = g.r;
    const isCounted = (id) => {
      for (let i = 0; i < counted.length; i++) if (counted[i].id === id) return counted[i];
      return null;
    };

    // ---- what to draw: poses
    const list = []; // { x, y, z, spin, ax, ay, tilt, k, alpha, dim, seat, oi }
    const ghosts = frame.ghosts;
    if (ghosts) {
      for (const gh of ghosts) {
        const f = Math.min(1, Math.max(0, gh.ageMs / GHOST_MS));
        if (f >= 1) continue;
        // picked straight up off the table, fading
        list.push({ x: gh.x, y: gh.y, z: r * 1.5 * ease(f), spin: typeof gh.a === 'number' ? gh.a : 0, ax: 0, ay: 1, tilt: 0, k: 1, alpha: 1 - f, dim: 1, seat: gh.owner === 0 ? 0 : 1 });
      }
    }
    const summaryOn = counted.length > 0;
    const live = new Set();
    for (const p of pucks) {
      live.add(p.id);
      const spin = typeof p.a === 'number' ? p.a : spinOf(p.id);
      if (p.st === ST.FALLING) {
        const f = fallPose(p, Math.max(0, p.fallS));
        if (f.alpha <= 0) continue;
        let x = f.x;
        let y = f.y;
        const m = mem.get(p.id);
        if (m && !f.narrow) {
          // stop short of pucks that fell earlier, the same way the remembered pose does
          if (f.ax) y = stopShort(m, f.y, m.vs);
          else x = stopShort(m, f.x, m.vs);
        }
        list.push({ x, y, z: f.z, spin, ax: f.aax, ay: f.aay, tilt: f.tilt, k: 1, alpha: f.alpha, dim: 1, seat: p.owner === 0 ? 0 : 1 });
      } else {
        list.push({
          x: p.x, y: p.y, z: 0, spin, ax: 0, ay: 1, tilt: 0, k: 1, alpha: 1,
          dim: summaryOn && !isCounted(p.id) ? 0.45 : 1, seat: p.owner === 0 ? 0 : 1,
        });
      }
    }
    for (const m of mem.values()) {
      if (live.has(m.id)) continue;
      list.push({ x: m.x, y: m.y, z: flatGutterZ(), spin: m.a, ax: 0, ay: 1, tilt: 0, k: 1, alpha: 1, dim: 1, seat: m.owner === 0 ? 0 : 1 });
    }
    const h = frame.hand;
    let waiting = null;
    if (h) {
      const seat = h.owner === 0 ? 0 : 1;
      const spin = typeof frame.handSpin === 'number' ? frame.handSpin : 0.6;
      // A held puck stays on the board: its top is exactly under the finger (screenToLane unprojects at
      // the plane of a resting puck's top). A waiting one is solid and still, with a halo round it.
      list.push({ x: h.x, y: h.y, z: 0, spin, ax: 0, ay: 1, tilt: 0, k: 1, alpha: 1, dim: 1, seat });
      if (!h.held) waiting = h;
    }

    // the occluders: pucks on the board first, so gutter pucks are what is dropped past MAX_PK
    let n = 0;
    for (const pass of [0, 1]) {
      for (const it of list) {
        if ((it.z < -1 ? 1 : 0) !== pass) continue;
        if (n >= MAX_PK) { it.oi = -1; continue; }
        pkA[n * 4] = it.x;
        pkA[n * 4 + 1] = it.y;
        pkA[n * 4 + 2] = it.z;
        pkA[n * 4 + 3] = r * it.k;
        pkH[n * 2] = ph;
        pkH[n * 2 + 1] = it.alpha;
        it.oi = n++;
      }
    }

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
    if (C) drawCosmicRoom(frame, n, list, waiting);
    else {
    const w = res.world;
    w.use();
    setCommon(w, n);
    gl.uniformMatrix4fv(w.u.uModel, false, IDENT);
    gl.uniform4f(w.u.uBox, -sz.railW, -sz.railW, W + sz.railW, g.L + sz.railW);
    gl.uniform4f(w.u.uLane, 0, 0, W, g.L);
    gl.uniform1f(w.u.uSize, W);
    const mode = (m, mesh) => { gl.uniform1i(w.u.uMode, m); mesh.draw(); };
    mode(5, res.floor);
    mode(1, res.felt);
    mode(2, res.railTop);
    mode(3, res.boardWall);
    mode(4, res.railWall);
    gl.depthMask(false); // the board's top leaves no depth, so the pucks' reflections can show through it
    mode(0, res.board);
    }

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    // ---- the waiting puck's halo, a warm breathing light on the board (added to it)
    const dc = res.decal;
    dc.use();
    gl.uniformMatrix4fv(dc.u.uVP, false, VP);
    if (waiting && !C) {
      const br = 0.5 + 0.5 * Math.sin(nowMs / 520);
      const hs = r * (4.6 + 0.35 * br);
      gl.blendFunc(gl.ONE, gl.ONE);
      decal(res.halo, waiting.x, waiting.y, 0.3, 1, 0, 0, 1, hs, hs, 0.22 + 0.2 * br);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }

    // ---- reflections of the pucks in the lacquer (the pucks write depth from here on, so a puck's far
    // wall never paints over its near one; the decals above and below do not)
    gl.depthMask(true);
    const pk = res.puck;
    pk.use();
    setCommon(pk, n);
    gl.uniform1f(pk.u.uCapR, res.capR);
    gl.uniform1f(pk.u.uPh, ph);
    for (const it of list) {
      if (it.z < -1) continue;
      puckModel(MD2, it.x, it.y, it.z, it.spin, it.ax, it.ay, it.tilt, it.k, ph / 2);
      mul4(MIRROR, MD2, MD);
      drawPuckAt(MD, it.seat, { dim: it.dim, alpha: it.alpha, mirror: true, self: it.oi });
    }

    // ---- highlight rings round the counted pucks
    if (summaryOn) {
      gl.depthMask(false);
      dc.use();
      const pulse = 0.5 + 0.5 * Math.sin(nowMs / 320);
      for (const p of pucks) {
        if (p.st === ST.FALLING || !isCounted(p.id)) continue;
        const s2 = r * (3.07 + 0.08 * pulse);
        if (C) { decal(C.light('ring', 3), p.x, p.y, 0.4, 1, 0, 0, 1, s2 * 0.97, s2 * 0.97, 1); decal(C.light('halo', 3), p.x, p.y, 0.4, 1, 0, 0, 1, s2 * 1.5, s2 * 1.5, 0.35 + 0.25 * pulse); continue; }
        decal(res.ring, p.x, p.y, 0.4, 1, 0, 0, 1, s2, s2, 0.8 + 0.2 * pulse);
      }
    }

    // ---- the pucks
    gl.depthMask(true);
    pk.use();
    if (res.tab) kit.bindTexture(pk.u.uTab, 0, res.tab);
    for (const it of list) {
      puckModel(MD, it.x, it.y, it.z, it.spin, it.ax, it.ay, it.tilt, it.k, ph / 2);
      drawPuckAt(MD, it.seat, { dim: it.dim, alpha: it.alpha, mirror: false, self: it.oi });
    }

    // ---- value tags on the counted pucks, flat on the board, turned to read upright
    if (summaryOn) {
      gl.depthMask(false);
      dc.use();
      placed.length = 0;
      const tag = (p, value, up, side) => {
        const at = placeLabel(p, up, side, pucks);
        const ux = Math.sin(up);
        const uy = -Math.cos(up);
        const vx = Math.cos(up);
        const vy = Math.sin(up);
        decal(tagTexture(value), at.x, at.y, ph + 0.6, vx, vy, ux, uy, r * 1.8, r * 1.6, 1);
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

  /** Cosmic: the sky, the floor and the table, then the light lying on the glass and in the gutters. */
  function drawCosmicRoom(frame, n, list, waiting) {
    const gl = kit.gl;
    const nowMs = frame.nowMs || 0;
    const r = g.r;
    C.room({ lane, cfg: { W: g.W, H: g.H, G: g.G }, w: cssW, h: cssH, solo: mode === 'solo', meshes: res, common: (p) => setCommon(p, n), ident: IDENT });
    // additive from here: C.room leaves the blending so, and the depth unwritten
    C.trails(nowMs, VP, IDENT);
    const dc = res.decal;
    dc.use();
    gl.uniformMatrix4fv(dc.u.uVP, false, VP);
    for (const it of list) {
      // each puck's own light, on what it lies on
      const z = it.z < -1 ? flatGutterZ() + 0.4 : 0.3;
      decal(C.light('glow', it.seat), it.x, it.y, z, 1, 0, 0, 1, r * 4.4, r * 4.4, 0.6 * it.alpha * it.dim);
    }
    if (waiting) {
      const br = 0.5 + 0.5 * Math.sin(nowMs / 300);
      const hs = r * (4.7 + 0.5 * br);
      decal(C.light('halo', waiting.owner === 0 ? 0 : 1), waiting.x, waiting.y, 0.4, 1, 0, 0, 1, hs, hs, 0.4 + 0.5 * br);
    }
    C.fx.each(nowMs, (kind, x, y, size, turn, alpha, i) => {
      const c = Math.cos(turn);
      const s = Math.sin(turn);
      const off = x < g.x0 || x > g.x1 || y < g.y0 || y > g.y1;
      decal(C.light(kind, i), x, y, off ? 1 : 0.5, c, s, -s, c, size, size, alpha);
    });
  }

  /** Base height of a puck lying flat on the felt. */
  function flatGutterZ() {
    return -sz.gutterD;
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
    for (const p of pucks) {
      mix(p.id); mix(p.x); mix(p.y); mix(p.st); mix(p.fallS || 0); mix(p.owner);
      if (typeof p.a === 'number') mix(p.a);
    }
    for (const m of mem.values()) { mix(m.id); mix(m.x); mix(m.y); }
    // Cosmic: the sky moves on about 30 times a second, and with every frame while there is light to fade
    if (C) mix(Math.floor((frame.nowMs || 0) / (C.fx.live(frame.nowMs || 0) ? 8 : HALO_MS)));
    const h = frame.hand;
    if (h) { mix(h.x); mix(h.y); mix(h.held ? 1 : 0); mix(h.owner); mix(typeof frame.handSpin === 'number' ? frame.handSpin : 0.6); } else mix(-1);
    const counted = frame.summary && frame.summary.counted ? frame.summary.counted : [];
    for (const c of counted) { mix(c.id); mix(c.value); }
    if (frame.ghosts) for (const gh of frame.ghosts) { mix(gh.x); mix(gh.y); mix(gh.ageMs); }
    // idle animation: the summary's rings at 60 a second, the waiting puck's halo at about 30
    if (counted.length > 0) mix(Math.floor((frame.nowMs || 0) / 16));
    else if (h && !h.held) mix(Math.floor((frame.nowMs || 0) / HALO_MS));
    return s;
  }

  build();

  const view = {
    /** New geometry and tuning (rebuilds the baked table and the puck meshes). */
    setGeo(geo2, tuning2) {
      g = geo2;
      tu = tuning2;
      sz = worldSizes(g);
      mem.clear();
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
      remember(frame);
      if (C) C.fx.watch(g, frame);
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
      gone = true;
      if (kit && res && res.overlay) kit.gl.deleteTexture(res.overlay);
      disposeRes();
    },
  };
  return view;
}
