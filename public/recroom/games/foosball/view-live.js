// Foosball, the view: everything that moves, drawn each frame over the kept picture and lit by the same lamps.
// The rods with their men, bumpers and handles; the ball; the handles in the pads' wells; the numbers.
//
// Shadows on the playfield and its boards. Each lamp is a square, so its shadows are soft, and sharp only where a
// foot nearly touches. A few points are taken on each lamp; from each one the men, rods and ball are thrown flat on
// to the playfield, into one channel of a small picture (createShadows). The playfield is then darkened by the
// share of the lamp that a place has lost. The men, rods and ball shade each other through an ordinary shadow map
// from the first lamp.

import { TABLE, MAN } from './table.js';
import { NOISE, TONE } from './view-trace.js';
import { NEON_GLSL } from './scene-cosmic.js';
import { OX } from './view-layout.js';

const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
const f = (v) => Number(v).toFixed(6);
export const NLAMP = 3;
export const MEN = 22;
export const MAX_BEAD = 40;
const HW = TABLE.W / 2, WALL = TABLE.WALL_H, ROD_Z = TABLE.ROD_Z;

const HEAD = (look) => `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DShadow;
#define NL ${NLAMP}
#define LOOK ${look}
uniform vec3 uEye;
uniform float uExposure, uFL, uPad, uSgn;      // uFL: the goal line. uPad 1: a handle in its well, no playfield round it
uniform vec3 uLP[NL], uLN[NL], uLI[NL], uLU[NL], uLV[NL], uLe[NL];
uniform float uLR[NL];
uniform vec3 uAmbUp, uAmbDn, uEnvHi, uEnvLo, uTubes, uFieldL, uWallL; // the last two: the playfield's and the boards' own light, for mirrors
const float HW = ${f(HW)}, WALL = ${f(WALL)}, ROD_Z = ${f(ROD_Z)};
`;

const RODS_GLSL = `
uniform vec4 uRod[8];   // y, slide, angle, 1 or -1: which way his men kick
uniform vec4 uRodK[8];  // the plain end, the handle's start, the bumpers' place, the team
uniform vec2 uMan[${MEN}]; // his place along the rod, and which rod
vec3 turnIn(vec3 q, float a) { float c = cos(a), s = sin(a); return vec3(q.x, q.y * c - q.z * s, q.z * c + q.y * s); }
vec3 manAt(vec3 q, int i, out vec4 r) { r = uRod[int(uMan[i].y)]; q = turnIn(q, r.z); return vec3(uMan[i].x + r.y + q.x * r.w, r.x + q.y * r.w, ROD_Z + q.z); }
vec3 rodAt(vec3 q, float anc, int i, out vec4 r) {
  r = uRod[i]; vec4 k = uRodK[i]; int a = int(anc + 0.5);
  if (a >= 5) return vec3((a == 5 ? -HW : HW) + q.x, r.x + q.y, ROD_Z + q.z);
  q.x += a == 1 ? -k.x : a == 2 ? k.y : a == 3 ? k.z : a == 4 ? -k.z : 0.0;
  q = turnIn(q, r.z); return vec3(r.y + q.x * r.w, r.x + q.y * r.w, ROD_Z + q.z);
}
`;

const LIT = (look) => `
#ifndef MIR
#define MIR 0
#endif
${NOISE.replace(/float vnoise[\s\S]*$/, '')}
uniform sampler2D uNoi; // the same noise out of a table: hash12 of whole numbers (noiseTable)
float vnoise(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); return texture(uNoi, (i + f + 0.5) / 256.0).r; }
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.1; a *= 0.5; } return s / 0.875; } // a man is small: two octaves fewer
${TONE}
#if LOOK == 2
#define NEON_OY (uFL + ${f(TABLE.END)})
${NEON_GLSL}
#endif
uniform mat4 uSM; uniform sampler2DShadow uSh;
// how much of the first lamp a place sees
float keySeen(vec3 P, vec3 N) {
#if MIR
  return 0.8; // a faint mirror image: nobody sees shadows in it
#endif
  if (uPad > 0.5) return 1.0;
  vec4 q = uSM * vec4(P + N * 0.0016, 1.0); q.xyz = q.xyz / q.w * 0.5 + 0.5; q.z -= 0.00035;
  if (max(abs(q.x - 0.5), abs(q.y - 0.5)) > 0.495) return 1.0;
  float a = 6.2831853 * fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))), s = 0.0; vec2 e = vec2(cos(a), sin(a)) * 0.0022;
  s = texture(uSh, q.xyz + vec3(e, 0.0)) + texture(uSh, q.xyz + vec3(-0.5 * e.x - 0.866 * e.y, 0.866 * e.x - 0.5 * e.y, 0.0) * 0.8) + texture(uSh, q.xyz + vec3(-0.5 * e.x + 0.866 * e.y, -0.866 * e.x - 0.5 * e.y, 0.0) * 0.55); return s / 3.0;
}
vec2 t2(vec3 P, vec3 R) { return vec2(P.z / max(-R.z, 0.02)); }
// What a mirror at P sees in direction R: the playfield and the boards round it, or the dark room and its lamps.
vec3 envAt(vec3 P, vec3 R, float rough) {
  // what is low first: where the mirror sees only that, the room above need not be worked out
  float sf = 0.03 + rough * 0.6, k; vec3 low;
  if (uPad > 0.5) { k = smoothstep(-sf, sf, R.z - 0.10); low = uWallL * (0.5 + 0.5 * R.z + 0.3); }
  else if (abs(P.x) < HW + 0.004 && abs(P.y) < uFL) {
    // the nearest board in the way, and how high the mirror looks on it
    vec2 d = (vec2(HW, uFL) - P.xy * sign(R.xy)) / max(abs(R.xy), vec2(1e-3)); float t = min(d.x, d.y), z = P.z + R.z * t;
    k = smoothstep(WALL - 0.004 - sf * 0.15, WALL + 0.004 + sf * 0.15, z);
    if (k < 1.0) {
      vec3 down = uFieldL * (0.20 + 0.75 * smoothstep(0.02, 0.30, length(R.xy * t2(P, R)))); // near by it lies in the mirror's own shade
      vec3 wall = uWallL * mix(0.6, 1.25, clamp(z / WALL, 0.0, 1.0));
      low = mix(down, wall, smoothstep(-0.012 - sf * 0.1, 0.012 + sf * 0.1, z));
    }
  } else { k = smoothstep(-sf, sf, R.z); low = uEnvLo * 0.7; }
  if (k <= 0.0) return low;
  vec3 up = mix(uEnvLo, uEnvHi, smoothstep(0.0, 0.9, R.z));
  if (R.z > 0.1) {
    up *= 1.0 + 0.5 * sin(R.x * 7.0 + 1.0) * sin(R.y * 5.0) * smoothstep(0.1, 0.6, R.z);
    vec2 b = (vec2(R.y) - vec2(0.42, -0.30)) / (vec2(0.075, 0.045) + rough * 0.35); up += uTubes * dot(exp(-b * b), vec2(1.0, 0.55) / (1.0 + rough * 5.0)) * smoothstep(0.1, 0.5, R.z); // the room's rows of ceiling lights, run across the table
  }
#if !MIR
  for (int i = 0; i < NL; i++) {
    float dn = dot(R, uLN[i]); if (dn > -1e-3) continue;
    float t = dot(uLP[i] - P, uLN[i]) / dn; vec3 q = P + R * t - uLP[i];
    float u = dot(q, uLU[i]) / dot(uLU[i], uLU[i]), v = dot(q, uLV[i]) / dot(uLV[i], uLV[i]), m = max(abs(u), abs(v)), w = 0.25 + rough * t / uLR[i] * 2.0;
    float g = 1.0 - smoothstep(1.0 - min(w, 0.9), 1.0 + w, m);
    up += min(uLe[i], vec3(16.0)) * g / (1.0 + w * w * 1.2);
  }
#endif
#if LOOK == 2
  up += neonRound(P, R) * 0.07;
#endif
  return mix(low, up, k);
}
// alb: linear. seen: how much of each lamp reaches here past the things round it. ao: of the room's light.
vec3 lit(vec3 P, vec3 N, vec3 V, vec3 alb, float rough, float f0, float metal, float wrap, vec3 seen, float ao) {
  vec3 c = vec3(0.0), F0 = mix(vec3(f0), alb, metal), dif = alb * (1.0 - metal); float nv = max(dot(N, V), 0.04);
  for (int i = 0; i < NL; i++) {
    vec3 L = uLP[i] - P; float d2 = dot(L, L); L /= sqrt(d2);
    float cl = max(-dot(uLN[i], L), 0.0), nl = dot(N, L); vec3 E = uLI[i] * cl / d2 * seen[i];
    float w = wrap + uLR[i] / sqrt(d2) * 0.5;
    c += dif * E * max((nl + w) / ((1.0 + w) * (1.0 + w)), 0.0);
    if (rough > 0.12 && MIR == 0) {
      vec3 H = normalize(L + V); float nh = max(dot(N, H), 0.0), a = clamp(rough * rough + uLR[i] / sqrt(d2) * 0.35, 0.02, 1.0), a2 = a * a, k = nh * nh * (a2 - 1.0) + 1.0;
      c += E * (F0 + (1.0 - F0) * pow(1.0 - max(dot(V, H), 0.0), 5.0)) * a2 / (k * k) * max(nl, 0.0) / (4.0 * mix(nl * nv + nv, 1.0, 0.5) + 0.05);
    }
  }
  float low = uPad > 0.5 ? 1.0 : mix(0.55, 1.0, smoothstep(0.0, 0.11, P.z)); // down between the boards less of the room reaches
  c += dif * mix(uAmbDn, uAmbUp * low, N.z * 0.5 + 0.5) * ao;
  vec3 Fe = F0 + (max(vec3(1.0 - rough), F0) - F0) * pow(1.0 - nv, 5.0);
  c += envAt(P, reflect(-V, N), rough) * Fe * mix(ao, 1.0, 0.4) * mix(1.0, 0.55, clamp(rough * (1.0 - metal) * 1.6, 0.0, 1.0));
#if LOOK == 2 && !MIR
  c += dif * neonRound(P, N) * 0.05 * ao;
#endif
  return c;
}
`;

// ---------------------------------------------------------------------------------------------
const VS_DEPTH = `#version 300 es
layout(location = 0) in vec3 aP; uniform mat4 uVP; void main() { gl_Position = uVP * vec4(aP, 1.0); }`;
const FS_DEPTH = `#version 300 es
precision mediump float; out vec4 o; void main() { o = vec4(0.0); }`;

// The men. uMir: their reflection in the playfield.
const VS_MAN = (h) => `${h}
layout(location = 0) in vec3 aP; layout(location = 1) in vec3 aN; layout(location = 3) in vec2 aM;
${RODS_GLSL}
uniform mat4 uVP; uniform float uMir;
out vec3 vP, vN, vO, vMi, vSeen; flat out ivec2 vM; flat out vec4 vR;
float hides(vec3 p, vec3 d, vec3 c, vec3 r) { vec3 q = (c - p) / r, e = normalize(d / r); float t = dot(q, e); return t < 0.05 ? 0.0 : 1.0 - smoothstep(0.72, 1.18, length(q - e * t)); }
void main() {
  vec4 r; vec3 P = manAt(aP, gl_InstanceID, r); vec3 n = turnIn(aN, r.z);
  vP = P; vN = vec3(n.xy * r.w, n.z); vO = aP; vR = r; vM = ivec2(int(aM.x + 0.5), int(uRodK[int(uMan[gl_InstanceID].y)].w + 0.5) + 2 * gl_InstanceID);
  vMi = uMir > 0.5 ? vec3(P.xy, -P.z) : P; gl_Position = uVP * vec4(vMi, 1.0);
  // his own body keeps the lamps off his legs, his head off his shoulders: soft enough to work out at the corners only
  float ca = cos(vR.z), sa = sin(vR.z); int part = vM.x; vec3 q = aP * 1000.0;
  for (int i = 0; i < NL; i++) {
    vec3 L = normalize(uLP[i] - vP); vec2 l = vec2(L.y * vR.w, L.z); vec3 d = vec3(L.x * vR.w, l.x * ca + l.y * sa, -l.x * sa + l.y * ca), p = q + vec3(vN.x * vR.w, 0.0, 0.0);
    vSeen[i] = (1.0 - 0.9 * (part <= 11 ? hides(p, d, vec3(0.0, 0.0, 4.0), vec3(12.5, 11.0, 22.0)) : 0.0)) * (1.0 - 0.85 * (part == 13 || part == 15 ? hides(p, d, vec3(0.0, 0.3, 37.5), vec3(9.0, 9.7, 10.4)) : 0.0));
  }
}`;
const FS_MAN = (h, look, mir) => `${h}
#define MIR ${mir ? 1 : 0}
in vec3 vP, vN, vO, vMi, vSeen; flat in ivec2 vM; flat in vec4 vR; out vec4 o;
uniform vec3 uTeam[2]; uniform float uMir, uMirK, uRough, uF0;
${LIT(look)}
#if LOOK == 1
// a block numeral, w half its width: how far outside its strokes e is, mm
float bar(vec2 e, vec2 c, vec2 h) { vec2 d = abs(e - c) - h; return max(d.x, d.y); }
float numeral(vec2 e, int n, float w) {
  const int SEG[10] = int[10](63, 6, 91, 79, 102, 109, 125, 7, 127, 111); int m = SEG[n]; const float T = 0.62; float d = 9.0;
  if (n == 1) return bar(e, vec2(0.0), vec2(T * 1.1, 4.0 + T));
  if ((m & 1) != 0) d = min(d, bar(e, vec2(0.0, 4.0), vec2(w + T, T))); if ((m & 8) != 0) d = min(d, bar(e, vec2(0.0, -4.0), vec2(w + T, T))); if ((m & 64) != 0) d = min(d, bar(e, vec2(0.0), vec2(w + T, T)));
  if ((m & 2) != 0) d = min(d, bar(e, vec2(w, 2.0), vec2(T, 2.0))); if ((m & 4) != 0) d = min(d, bar(e, vec2(w, -2.0), vec2(T, 2.0))); if ((m & 16) != 0) d = min(d, bar(e, vec2(-w, -2.0), vec2(T, 2.0))); if ((m & 32) != 0) d = min(d, bar(e, vec2(-w, 2.0), vec2(T, 2.0)));
  return d;
}
#endif
void main() {
  vec3 N = normalize(vN), V = normalize(uEye - vP); float fade = 1.0;
#if MIR
  {
    float t = uEye.z / (uEye.z - vMi.z); vec2 q = mix(uEye.xy, vMi.xy, t);
    if (abs(q.x) > HW - 0.002 || abs(q.y) > uFL - 0.002) discard;
    V = normalize(vec3(uEye.xy, -uEye.z) - vP);
    float c = uEye.z / length(uEye - vec3(q, 0.0)); fade = uMirK * (0.05 + 0.95 * pow(1.0 - c, 5.0)) * exp(-vP.z * 14.0) * 2.0;
  }
#endif
  if (dot(N, V) < 0.0) N = normalize(N - 1.02 * dot(N, V) * V);
  int part = vM.x, team = vM.y & 1, who = vM.y >> 1; vec3 q = vO * 1000.0, T = uTeam[team], alb = T, em = vec3(0.0);
  float rough = uRough, f0 = uF0, metal = 0.0, wrap = 0.12, seed = float(who) * 7.31;
#if LOOK == 0
  // moulded in one colour: the least unevenness in the skin of the plastic, and rubbed paler where the ball meets it
  float g = fbm(vec2(q.x + q.z * 0.6, q.z - q.y * 0.7) * 0.10 + seed); rough += 0.10 * (g - 0.5);
  alb *= 0.93 + 0.14 * g;
  if (part == 10) { float s = smoothstep(0.52, 0.80, fbm(vec2(q.x * 0.5 + q.y * 0.3, q.z * 0.35) + seed)) * smoothstep(-52.0, -64.0, q.z); alb = mix(alb, alb * 1.25 + 0.035, 0.45 * s); rough += 0.16 * s; }
#elif LOOK == 1
  // painted by hand, once, a long time ago
  float g = fbm(vec2(q.x + q.y * 0.8, q.z) * 0.16 + seed), fine = fbm(vec2(q.x * 0.9 + q.y, q.z * 0.9 - q.y * 0.4) * 0.55 + seed * 1.7);
  float wob = (g - 0.5) * 3.0; vec3 skin = vec3(0.50, 0.27, 0.15), white = vec3(0.60, 0.55, 0.44), black = vec3(0.022, 0.018, 0.016);
  float z = q.z + wob * 0.5; bool front = q.y > 0.0;
  if (part == 14) {
    float hair = hash12(vec2(seed, 3.0)); vec3 hc = hair < 0.4 ? vec3(0.035, 0.018, 0.010) : hair < 0.75 ? vec3(0.13, 0.055, 0.018) : vec3(0.30, 0.17, 0.05);
    float line = q.y > 0.0 ? 42.0 + abs(q.x) * -0.35 + wob * 0.4 : 33.5 + wob * 0.6; alb = mix(skin, hc, smoothstep(line - 0.35, line + 0.35, q.z + min(q.y, 0.0) * -0.2 + (abs(q.x) > 7.2 ? 4.0 : 0.0)));
    if (front && q.z < 43.0) {
      vec2 e = vec2(abs(q.x) - 3.2, q.z - 38.2); float d = length(e * vec2(1.0, 1.15));
      alb = mix(alb, white, smoothstep(1.55, 1.2, d)); alb = mix(alb, black, smoothstep(0.95, 0.65, length(e - vec2(0.0, 0.1))));
      alb = mix(alb, hc * 0.8, smoothstep(0.55, 0.3, abs(e.y - 2.5 + abs(e.x) * 0.25)) * smoothstep(1.9, 1.5, abs(e.x)));
      alb = mix(alb, vec3(0.34, 0.05, 0.035), smoothstep(0.65, 0.35, abs(q.z - 32.6 - q.x * q.x * 0.06)) * smoothstep(3.0, 2.4, abs(q.x)));
      alb = mix(alb, vec3(0.50, 0.16, 0.10), 0.35 * exp(-dot(vec2(abs(q.x) - 5.2, q.z - 34.6), vec2(abs(q.x) - 5.2, q.z - 34.6)) * 0.22));
    }
    if (q.z < 27.6 + wob * 0.2) alb = skin * 0.9;
  } else if (part == 13) {
    alb = T; if (z > 22.8) alb = white;
    if (!front && q.z > 4.0 && q.z < 18.0 && abs(q.x) < 6.0) { // the number on his back
      int n = who - (who > 10 ? 11 : 0) + 1; vec2 e = vec2(q.x * vR.w, q.z - 11.0);
      float s = n > 9 ? min(numeral(e + vec2(2.7, 0.0), 1, 1.35), numeral(e - vec2(2.4, 0.0), n - 10, 1.35)) : numeral(e, n, 2.2);
      alb = mix(alb, white, smoothstep(0.30, -0.10, s)); }
  } else if (part == 15) { alb = z > 8.0 ? T : skin; if (abs(z - 8.0) < 0.8) alb = white; }
  else if (part == 12) { alb = white; if (abs(q.x) > 10.2) alb = T; }
  else if (part == 11) { alb = z > -27.0 ? skin : T; if (z < -28.5 && z > -31.5) alb = white; }
  else if (part == 10) { alb = z < -55.0 ? black : T; if (z < -67.6) alb = vec3(0.20, 0.17, 0.13); }
  alb *= 0.80 + 0.36 * g; rough = 0.38 + 0.25 * fine;
  // chips down to the grey cast metal: at the feet most of all, on the shoulders and the nose
  float edge = part == 10 ? 0.115 : part == 13 && q.z > 15.0 ? 0.05 : part == 14 && q.y > 7.0 ? 0.05 : part == 15 ? 0.04 : 0.0;
  float ch = smoothstep(0.665 - edge, 0.68 - edge, fine * 0.75 + g * 0.25 + 0.02);
  if (part != 16) { alb = mix(alb, vec3(0.30, 0.28, 0.25) * (0.7 + 0.5 * g), ch); metal = 0.35 * ch; rough = mix(rough, 0.5, ch); }
  alb *= 1.0 - 0.30 * smoothstep(0.55, 0.8, fbm(vec2(q.x * 0.3 + q.y * 0.2, q.z * 0.12) + seed * 3.0)); // grime
#else
  // cast in a plastic that glows under the black light: brightest at the edges, where the light runs out of it
  float rim = pow(1.0 - max(dot(N, V), 0.0), 1.7);
  alb = T * 0.35; rough = 0.22; f0 = 0.05;
  em = T * (0.42 + 0.95 * rim) + mix(T, vec3(1.0), 0.45) * rim * rim * 0.85;
  if (part == 10) em += mix(T, vec3(1.0), 0.35) * 0.55 * smoothstep(-52.0, -66.0, q.z);
  if (part == 14) em *= 1.18; if (part == 12) em *= 0.62;
#endif
  if (part == 16) { alb = vec3(0.50, 0.49, 0.47); metal = 1.0; rough = 0.35; em = vec3(0.0); }
  vec3 seen = vSeen; float ao = 1.0;
  seen.x = min(seen.x + 0.1, 1.0) * keySeen(vP, N);
  ao = part <= 11 ? mix(0.62, 0.86, smoothstep(-20.0, -60.0, q.z)) : part == 13 ? (0.72 + 0.28 * smoothstep(26.0, 17.0, q.z)) * (1.0 - 0.6 * smoothstep(6.6, 9.4, abs(q.x)) * smoothstep(17.0, 11.0, q.z)) : part == 14 ? 0.8 + 0.2 * smoothstep(26.0, 32.0, q.z) : 0.85;
  vec3 c = lit(vP, N, V, alb, rough, f0, metal, wrap, seen, ao) + em;
  o = vec4(enc(tone(c)) * fade, fade);
}`;

// The rods, their bumpers, bearings and handles; and the handles in the pads.
const VS_ROD = (h) => `${h}
layout(location = 0) in vec3 aP; layout(location = 1) in vec3 aN; layout(location = 3) in vec2 aM;
${RODS_GLSL}
uniform mat4 uVP; uniform float uMir; uniform vec4 uHC, uHK; // a pad's handle: middle of its base and size; angle, facing, the rod's length, team
out vec3 vP, vN, vO, vMi; flat out ivec2 vM; flat out vec4 vR;
void main() {
  vec4 r; vec3 P, n; int part = int(aM.x + 0.5);
  if (uPad > 0.5) {
    vec3 q = aP; r = vec4(uHC.y, 0.0, uHK.x, uHK.y);
    if (part == 2) { q.x -= uHK.z; n = aN; } else { if (aM.y > 0.5) q.x -= uHK.z; q = turnIn(q, uHK.x); n = turnIn(aN, uHK.x); }
    P = vec3(uHC.xy, uHC.z) + vec3(q.xy * uHK.y, q.z) * uHC.w; vM = ivec2(part, int(uHK.w + 0.5));
  } else { P = rodAt(aP, aM.y, gl_InstanceID, r); n = aM.y > 4.5 ? aN : turnIn(aN, r.z); vM = ivec2(part, int(uRodK[gl_InstanceID].w + 0.5) + 2 * gl_InstanceID); if (aM.y > 4.5) r.w = 1.0; }
  vP = P; vN = vec3(n.xy * r.w, n.z); vO = aP + vec3(aM.y * 0.37, 0.0, 0.0); vR = r;
  vMi = uMir > 0.5 ? vec3(P.xy, -P.z) : P; gl_Position = uVP * vec4(vMi, 1.0);
}`;
const FS_ROD = (h, look, mir) => `${h}
#define MIR ${mir ? 1 : 0}
in vec3 vP, vN, vO, vMi; flat in ivec2 vM; flat in vec4 vR; out vec4 o;
uniform vec3 uTeam[2]; uniform float uMir, uMirK, uHeld;
${LIT(look)}
void main() {
  vec3 N = normalize(vN), V = normalize(uEye - vP); float fade = 1.0;
#if MIR
  {
    float t = uEye.z / (uEye.z - vMi.z); vec2 q = mix(uEye.xy, vMi.xy, t);
    if (abs(q.x) > HW - 0.002 || abs(q.y) > uFL - 0.002 || abs(vP.x) > HW) discard;
    V = normalize(vec3(uEye.xy, -uEye.z) - vP);
    float c = uEye.z / length(uEye - vec3(q, 0.0)); fade = uMirK * (0.05 + 0.95 * pow(1.0 - c, 5.0)) * 0.7;
  }
#endif
  if (dot(N, V) < 0.0) N = normalize(N - 1.02 * dot(N, V) * V);
  int part = vM.x; vec3 T = uTeam[vM.y & 1], alb, em = vec3(0.0); float rough, f0 = 0.045, metal = 0.0, th = atan(vO.z, vO.y), seed = float(vM.y >> 1) * 3.7;
  float ax = uPad > 0.5 ? vO.x : (vP.x - vR.y) * vR.w; // along the rod, from its middle
  if (part == 0) {
    float sc = vnoise(vec2(ax * 1500.0, th * 2.0 + seed)), dull = fbm(vec2(ax * 22.0 + seed * 9.0, th * 1.3 + 4.0));
#if LOOK == 1
    alb = vec3(0.56, 0.535, 0.49) * (0.82 + 0.25 * dull); rough = 0.20 + 0.22 * dull + 0.10 * sc; metal = 1.0;
    float rust = smoothstep(0.60, 0.78, fbm(vec2(ax * 60.0 + seed * 5.0, th * 3.0))) * 0.7; alb = mix(alb, vec3(0.20, 0.10, 0.045), rust * 0.6); rough += 0.2 * rust;
    N = normalize(N + vec3((sc - 0.5) * 0.10, 0.0, 0.0));
#elif LOOK == 2
    alb = vec3(0.42, 0.43, 0.52); rough = 0.10; metal = 1.0;
#else
    alb = vec3(0.70, 0.71, 0.73) * (0.95 + 0.07 * dull); rough = 0.055 + 0.05 * dull; metal = 1.0; N = normalize(N + vec3((sc - 0.5) * 0.010, 0.0, 0.0));
#endif
  } else if (part == 1) { alb = vec3(0.020, 0.020, 0.021); rough = 0.55;
#if LOOK == 1
    alb = vec3(0.045, 0.036, 0.028) * (0.7 + 0.6 * fbm(vec2(vO.x * 300.0, th * 3.0))); rough = 0.7;
#elif LOOK == 2
    em = T * 0.55 * smoothstep(0.0128, 0.0118, length(vO.yz));
#endif
  } else if (part == 2) {
#if LOOK == 1
    alb = vec3(0.40, 0.33, 0.22) * (0.7 + 0.5 * vnoise(vec2(th * 6.0, seed))); metal = 1.0; rough = 0.42;
#elif LOOK == 2
    alb = vec3(0.05, 0.05, 0.08); rough = 0.25;
#else
    alb = vec3(0.028); rough = 0.38; if (length(vO.yz) > 0.0172) { alb = vec3(0.5); metal = 1.0; rough = 0.28; }
#endif
  } else if (part == 5) {
#if LOOK == 1
    alb = vec3(0.52, 0.36, 0.13) * (0.8 + 0.3 * vnoise(vec2(th * 9.0, seed))); metal = 1.0; rough = 0.34;
#elif LOOK == 2
    alb = T * 0.2; em = T * 1.5; rough = 0.3;
#else
    alb = T * 0.9; rough = 0.35;
#endif
  } else {
    float x = vO.x - (uPad > 0.5 ? 0.0 : 0.74); vec2 yz = vO.yz; float top = abs(th - 1.5708);
#if LOOK == 1
    // turned from one piece, varnished, the varnish gone where hands have been
    float g = fbm(vec2(x * 26.0 + seed, th * 2.4 + 5.0)), g2 = vnoise(vec2(x * 90.0, th * 30.0 + seed));
    alb = mix(vec3(0.185, 0.078, 0.028), vec3(0.42, 0.215, 0.092), clamp(0.3 + 0.9 * (g - 0.3) + 0.3 * g2, 0.0, 1.0));
    float worn = smoothstep(0.045, 0.075, x) * smoothstep(0.35, 0.62, fbm(vec2(x * 40.0, th * 1.7 + 11.0 + seed))); alb = mix(alb, vec3(0.50, 0.32, 0.18), 0.45 * worn); rough = 0.26 + 0.26 * worn;
    float band = smoothstep(0.0032, 0.0026, abs(x - 0.0255)); alb = mix(alb, T * (0.8 + 0.4 * g2), band * (0.92 - 0.5 * smoothstep(0.55, 0.7, g2 * 0.5 + g * 0.5)));
    alb = mix(alb, T, 0.85 * smoothstep(0.30, 0.24, top) * smoothstep(0.036, 0.039, x) * smoothstep(0.082, 0.079, x) * (1.0 - 0.6 * smoothstep(0.5, 0.75, g2))); // a painted stripe: which way up it is
    alb *= 1.0 - 0.5 * smoothstep(0.0009, 0.0003, min(abs(x - 0.0195), abs(x - 0.0315)));
#elif LOOK == 2
    alb = vec3(0.014, 0.014, 0.03); rough = 0.14; f0 = 0.055;
    float ring = min(min(abs(x - 0.020), abs(x - 0.058)), abs(x - 0.096)), k = exp(-ring * ring * 1.1e6), s = smoothstep(0.17, 0.10, top) * smoothstep(0.024, 0.026, x) * smoothstep(0.092, 0.090, x);
    em = T * (k * 1.5 + s * 1.7 + 0.35 * exp(-ring * 240.0) + 0.30 * exp(-max(top - 0.12, 0.0) * 4.5) * smoothstep(0.02, 0.03, x) * smoothstep(0.096, 0.086, x)) + vec3(0.6) * (k * k + s * smoothstep(0.08, 0.02, top) * 0.8);
    em *= 0.75 + 0.8 * uHeld;
#else
    alb = vec3(0.021, 0.021, 0.022) * (0.85 + 0.3 * vnoise(vec2(x * 700.0, th * 40.0))); rough = 0.52; // rubber, pressed in eight flats
    float seg = 6.2831853 / 8.0, k = (fract(th / seg + 0.5) - 0.5) * seg; if (x > 0.008 && x < 0.1035) { vec2 rd = normalize(yz), tn = vec2(-rd.y, rd.x); vec2 l = tn * -sin(k) * 0.85; N = normalize(N + vec3(0.0, (l.x * cos(vR.z) - l.y * sin(vR.z)) * vR.w, l.y * cos(vR.z) + l.x * sin(vR.z)) * 0.8); }
    float dust = smoothstep(0.55, 0.8, fbm(vec2(x * 60.0, th * 2.0 + seed))); alb += 0.012 * dust; rough += 0.08 * dust;
    float st = smoothstep(0.30, 0.25, top) * smoothstep(0.0205, 0.0215, x) * smoothstep(0.0895, 0.0885, x); alb = mix(alb, T * 1.1, st); rough = mix(rough, 0.4, st); // an inlay in the player's colour: which way up it is
#endif
  }
  float hl = uPad > 0.5 ? uHeld : 0.0; vec3 seen = vec3(1.0); float ao = 1.0;
  if (uPad > 0.5) { ao = 0.72 + 0.28 * smoothstep(-0.8, 0.6, N.z); }
  else { seen.x = part == 2 ? 1.0 : keySeen(vP, N); if (abs(vP.x) < HW) ao = 0.9; }
  vec3 c = lit(vP, N, V, alb, rough, f0, metal, 0.06, seen, ao) + em;
#if LOOK != 2
  if (part >= 3) c = c * (1.0 + 0.35 * hl) + (T * 0.10 + 0.012) * hl * pow(1.0 - max(dot(N, V), 0.0), 1.6);
#endif
  o = vec4(enc(tone(c)) * fade, fade);
}`;

// ---------------------------------------------------------------------------------------------
// The ball: a square facing the eye, a sphere worked out in it (after Ping Pong's ball).
const VS_BALL = (h) => `${h}
uniform mat4 uVP; uniform vec3 uC, uR3, uU3, uT3; uniform float uRad, uMir; uniform vec2 uMot; out vec2 vQ;
void main() { vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0; vQ = c * (vec2(2.1) + abs(uMot)); gl_Position = uVP * vec4(uC + (uR3 * vQ.x + uU3 * vQ.y) * uRad, 1.0); }`;
const FS_BALL = (h, look) => `${h}
in vec2 vQ; out vec4 o;
uniform mat4 uVP; uniform vec3 uC, uR3, uU3, uT3, uCol, uInk; uniform float uRad, uMir, uMirK, uShade; uniform vec2 uMot; uniform mat3 uSpin; uniform vec4 uAx;
${LIT(look)}
const float TAU = 6.2831853;
// The markings at a place on the ball (its own frame): x the ink, y a seam. fine: the smallest thing to show, in ball radii.
vec2 marks(vec3 b, float fine) {
#if LOOK == 2
  float h = dot(b, vec3(0.766, 0.643, 0.0)), sw = max(0.09, fine); return vec2(smoothstep(-fine, fine, h), exp(-h * h / (sw * sw)) * 0.09 / sw);
#elif LOOK == 0
  vec3 a = abs(b); const float A = 0.525731, B = 0.850651; // the twelve dark patches of a football
  float d = max(max(a.y * A + a.z * B, a.x * A + a.y * B), a.z * A + a.x * B); float w = 0.012 + 0.10 * fine; return vec2(smoothstep(0.932 - w, 0.932 + w, d), 0.0);
#else
  vec3 q = b * 5.0; float n = vnoise(q.xy + q.z * 1.7) * 0.5 + vnoise(q.yz * 1.3 + q.x * 1.1 + 7.0) * 0.5, m = vnoise(q.xz * 3.1 + q.y * 2.0 + 3.0); float k = smoothstep(0.02, 0.6, fine);
  float ink = mix(smoothstep(0.60, 0.70, n) * 0.85 + smoothstep(0.70, 0.80, m) * 0.6, 0.18, k); float h = b.x * 0.8 + b.y * 0.6; // cork, and the faded band painted round it
  float w = 0.13; return vec2(min(ink, 1.0), smoothstep(w + fine * 0.5, w - fine * 0.5 - 0.02, abs(h)) * (0.55 + 0.45 * smoothstep(0.35, 0.6, m)));
#endif
}
// ... smeared round the axis it rolls on (uAx.xyz) over uAx.w radians, as an eye that holds a few frames has it.
vec2 smeared(vec3 N, int n, float fine) {
  vec3 b = N * uSpin; float sg = uAx.w; if (sg < 0.02) return marks(b, fine);
  vec3 a = uAx.xyz * uSpin, al = a * dot(a, b), u = b - al, v = cross(a, b);
  float reach = min(2.4 * sg, 0.5 * TAU), dt = 2.0 * reach / float(n), wsum = 0.0; vec2 m = vec2(0.0);
  float j = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))), fn = max(fine, dt * 0.7), k = -0.5 / (sg * sg);
  for (int i = 0; i < n; i++) { float t = -reach + (float(i) + j) * dt, w = exp(k * t * t) + exp(k * (t - TAU) * (t - TAU)) + exp(k * (t + TAU) * (t + TAU)); m += w * marks(al + u * cos(t) + v * sin(t), fn); wsum += w; }
  return m / wsum;
}
vec3 shade(vec2 q, int taps, float fine) {
  vec3 n = vec3(q, sqrt(max(1.0 - dot(q, q), 0.0))), N = normalize(uR3 * n.x + uU3 * n.y + uT3 * n.z), V = uT3, C = uC;
  if (uMir > 0.5) { N.z = -N.z; V.z = -V.z; C.z = -C.z; }
  vec2 mk = smeared(N, taps, fine); float rough = 0.30, f0 = 0.045;
#if LOOK == 2
  vec3 tint = mix(vec3(1.0, 0.80, 0.10), vec3(0.45, 1.0, 0.25), mk.x), alb = mix(tint * 0.45, vec3(0.8), min(mk.y, 1.0));
#elif LOOK == 1
  vec3 alb = mix(uCol, uInk, mk.x); alb = mix(alb, vec3(0.42, 0.10, 0.045), 0.62 * mk.y); rough = 0.72; f0 = 0.03;
#else
  vec3 alb = mix(uCol, uInk, mk.x);
#endif
  vec3 P = C + N * uRad; float low = smoothstep(0.3, -0.9, N.z);
  vec3 c = lit(P, N, V, alb, rough, f0, 0.0, 0.16, vec3(keySeen(P, N), uShade, uShade), (1.0 - 0.6 * low) * mix(0.75, 1.0, uShade));
#if LOOK == 2
  c += tint * (0.85 + 0.6 * pow(1.0 - n.z, 1.5)) + vec3(1.0, 1.0, 0.92) * (mk.y * 0.9 + 0.10);
#endif
  return c;
}
void main() {
  float aa = max(length(fwidth(vQ)) * 0.75, 1e-3), fine = fwidth(vQ.x), ml = length(uMot), r0 = length(vQ), m0 = 1.0 - smoothstep(1.0 - aa, 1.0 + aa * 0.4, r0), a = 0.0; vec3 c = vec3(0.0);
  vec3 c0 = m0 > 0.0 ? enc(tone(shade(vQ / max(1.0, r0 * 1.002), 36, fine))) : vec3(0.0);
  if (ml > 0.35) { // a shutter's worth of travel behind it
    for (int i = 0; i < 6; i++) { vec2 q = vQ + uMot * (float(i) + 0.5) / 6.0; float r = length(q), m = 1.0 - smoothstep(1.0 - aa * 2.0, 1.0 + aa * 2.0, r); if (m > 0.0) { c += m * enc(tone(shade(q / max(1.0, r * 1.002), 6, max(fine, 0.4)))); a += m; } }
    if (a > 0.0) { c /= a; a = min(a / 6.0, 1.0) * 0.55; }
  }
  vec3 col = mix(c * a, c0, m0); a = mix(a, 1.0, m0); // premultiplied
#if LOOK == 2
  col += vec3(1.0, 0.85, 0.30) * exp(-max(r0 - 0.9, 0.0) * 4.0) * smoothstep(2.1, 1.3, r0) * 0.38 * (1.0 - m0);
#endif
  vec3 M = uC + (uR3 * vQ.x + uU3 * vQ.y) * uRad;
  if (uMir > 0.5) {
    float t = uEye.z / (uEye.z - M.z); vec2 q = mix(uEye.xy, M.xy, t); if (abs(q.x) > HW - 0.002 || abs(q.y) > uFL - 0.002) discard;
    float cs = uEye.z / length(uEye - vec3(q, 0.0)), k = uMirK * (0.05 + 0.95 * pow(1.0 - cs, 5.0)) * 1.6; col *= k; a *= k;
  }
  if (a < 0.002 && dot(col, col) < 1e-5) discard;
  if (r0 < 1.0 && uMir < 0.5) M += uT3 * sqrt(1.0 - r0 * r0) * uRad;
  vec4 w = uVP * vec4(M, 1.0); gl_FragDepth = gl_DepthRange.near + gl_DepthRange.diff * (w.z / w.w * 0.5 + 0.5);
  o = vec4(col, a);
}`;

// ---------------------------------------------------------------------------------------------
// Shadows: thrown flat from one point of one lamp ...
// (four points in one go, each into its own channel; the instances run through the points first) ...
const VS_THROW = (what) => `#version 300 es
precision highp float; precision highp int;
layout(location = 0) in vec3 aP; layout(location = 3) in vec2 aM;
const float HW = ${f(HW)}, ROD_Z = ${f(ROD_Z)};
${RODS_GLSL}
uniform int uFirst; // the first of them drawn
uniform vec3 uS[4]; uniform vec4 uBox; uniform vec4 uBall; flat out vec4 vC;
void main() {
  int k = gl_InstanceID & 3, i = (gl_InstanceID >> 2) + uFirst; vec3 S = uS[k]; vC = vec4(k == 0, k == 1, k == 2, k == 3);
  vec4 r; vec3 P = ${what === 'man' ? 'manAt(aP, i, r)' : what === 'rod' ? 'rodAt(aP, aM.y, i, r)' : 'uBall.xyz'};
${what === 'ball' ? `  vec3 d = normalize(P - S), u = normalize(vec3(d.z, 0.0, -d.x)), v = cross(d, u); float t = 6.2831853 * float(gl_VertexID) / 16.0; if (gl_VertexID > 0) P += (u * cos(t) + v * sin(t)) * uBall.w;` : ''}
  vec2 q = S.xy + (P.xy - S.xy) * S.z / (S.z - P.z); gl_Position = vec4((q - uBox.xy) * uBox.zw - 1.0, 0.0, 1.0);
}`;
const FS_ONE = `#version 300 es
precision mediump float; flat in vec4 vC; out vec4 o; void main() { o = vC; }`;
// ... or drawn from the first lamp, for the men, rods and ball themselves
const VS_MAP = (what) => `#version 300 es
precision highp float; precision highp int;
layout(location = 0) in vec3 aP; layout(location = 3) in vec2 aM;
const float HW = ${f(HW)}, ROD_Z = ${f(ROD_Z)};
${RODS_GLSL}
uniform int uFirst; // the first of them drawn
uniform mat4 uSM;
void main() { vec4 r; gl_Position = uSM * vec4(${what === 'man' ? 'manAt(aP, gl_InstanceID + uFirst, r)' : 'rodAt(aP, aM.y, gl_InstanceID + uFirst, r)'}, 1.0); }`;

// The insides of the boards, darkened (multiplied); and the playfield, whose darkening is made in a picture of its
// own (createShadows), since most of it stays as it was from frame to frame.
const VS_SHADE = (h) => `${h}
uniform mat4 uVP; uniform vec3 uO, uA, uB; out vec3 vP;
void main() { vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1); vP = uO + uA * c.x + uB * c.y; gl_Position = uVP * vec4(vP, 1.0); }`;
const FS_SHADE = (h, flat) => `${h}
#define FLAT ${flat ? 1 : 0}
in vec3 vP; out vec4 o; uniform vec4 uBox; uniform vec3 uNf, uShAmb; uniform vec2 uTexel; uniform sampler2D uT; uniform float uDeep;
// how much of a lamp's four points is lost at c, a place in quarter k of the picture; r spreads the looks at it
vec4 look(vec2 c, vec2 k) { return texture(uT, (clamp(c, uTexel * 0.5, 1.0 - uTexel * 0.5) + k) * 0.5); }
float lost(vec2 k, vec2 c, mat2 r) {
#if FLAT
  // no speckle in the kept picture: always the same places
  vec4 s = look(c + uTexel * vec2(1.3, 0.4), k) + look(c + uTexel * vec2(0.4, -1.3), k) + look(c + uTexel * vec2(-1.3, -0.4), k) + look(c + uTexel * vec2(-0.4, 1.3), k); return dot(s, vec4(1.0 / 16.0));
#else
  vec4 s = look(c + r * vec2(1.25, 0.4), k) + look(c + r * vec2(-1.25, -0.4), k) + look(c + r * vec2(-0.4, 1.25), k) + look(c + r * vec2(0.4, -1.25), k); return dot(s, vec4(1.0 / 16.0));
#endif
}
void main() {
  float a = 6.2831853 * fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))); mat2 r = mat2(cos(a) * uTexel.x, sin(a) * uTexel.y, -sin(a) * uTexel.x, cos(a) * uTexel.y);
  vec3 tot = uShAmb, k = vec3(0.0);
  for (int i = 0; i < NL; i++) {
    vec3 L = uLP[i] - vP; float d2 = dot(L, L), d = sqrt(d2); L /= d; vec3 E = uLI[i] * max(-dot(uLN[i], L), 0.0) * max(dot(uNf, L), 0.0) / d2;
    // the board between this place and the lamp has its shadow in the kept picture already
    float t = (WALL - vP.z) / L.z, pen = uLR[i] * t / d + 1e-4; vec2 e = abs(vP.xy + L.xy * t) - vec2(HW, uFL);
    E *= 1.0 - smoothstep(-pen, pen, max(e.x, e.y));
    tot += E;
    vec2 q = vP.xy + (vP.xy - uLP[i].xy) * vP.z / (uLP[i].z - vP.z), c = (q - uBox.xy) * uBox.zw * 0.5;
    if (max(abs(c.x - 0.5), abs(c.y - 0.5)) > 0.5) continue;
    float g = i == 0 ? 0.5 * (lost(vec2(0.0), c, r) + lost(vec2(1.0, 0.0), c, r)) : lost(vec2(float(i - 1), 1.0), c, r);
    k += E * g;
  }
  o = vec4(pow(max(1.0 - uDeep * k / tot, 0.0), vec3(0.62)), 1.0);
}`;
const FS_LAID = (h) => `${h}
in vec3 vP; out vec4 o; uniform sampler2D uT; uniform vec4 uKept; // a place on the playfield to that picture
void main() { o = vec4(texture(uT, vP.xy * uKept.zw + uKept.xy).rgb, 1.0); }`;
// The room's light that a foot or the ball keeps off the place right under it.
const VS_FOOT = (h) => `${h}
${RODS_GLSL}
uniform mat4 uVP; uniform vec4 uBall; uniform float uGrow; out vec2 vQ; flat out vec4 vK;
void main() {
  vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0; vec3 C; vec2 e; vK = vec4(0.0); int i = gl_InstanceID;
  if (uBall.w > 0.0) { C = vec3(uBall.xy, 0.0); e = vec2(uBall.w * 3.2 * uGrow); vK = vec4(1.0, 0.0, 0.0, 2.0); }
  else { vec4 r; vec3 toe = manAt(vec3(0.0, 0.0, ${f(-MAN.LEG)}), i, r); C = vec3(toe.xy, 0.0); e = vec2(0.034, 0.030) * uGrow; vK = vec4(exp(-(toe.z - ${f(ROD_Z - MAN.LEG)}) / 0.016), 0.0, 0.0, uRodK[int(uMan[i].y)].w); }
  vQ = c; gl_Position = uVP * vec4(C.xy + c * e, 0.0002, 1.0);
}`;
const FS_FOOT = (h) => `${h}
in vec2 vQ; flat in vec4 vK; out vec4 o; uniform vec3 uTeam[2]; uniform float uGrow;
void main() {
  if (uGrow > 1.01) { // Cosmic: his light on the glass
    float r = length(vQ); if (r > 1.0) discard; float q = exp(-r * r * 4.5) - 0.011; vec3 c = vK.w > 1.5 ? vec3(1.0, 0.8, 0.2) : uTeam[int(vK.w + 0.5)]; o = vec4(c * q * (vK.w > 1.5 ? 0.55 : 0.16 + 0.42 * vK.x), 0.0); return;
  }
  float k; if (vK.w > 1.5) { float r = length(vQ) * 3.2; k = 0.80 / pow(1.0 + r * r * 0.9, 1.6) * smoothstep(3.2, 1.4, r); }
  else { vec2 q = max(abs(vQ * vec2(0.034, 0.030)) - vec2(0.0105, 0.006), 0.0); k = 0.62 * exp(-dot(q, q) * 9000.0) * vK.x * smoothstep(1.0, 0.7, max(abs(vQ.x), abs(vQ.y))); }
  o = vec4(vec3(1.0 - k), 1.0);
}`;

// The shadow of a pad's handle on the lining of its well.
const VS_WELL = (h) => `${h}
uniform mat4 uVP; uniform vec4 uRect; uniform float uZ; out vec3 vP;
void main() { vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1); vP = vec3(mix(uRect.xy, uRect.zw, c), uZ); gl_Position = uVP * vec4(vP, 1.0); }`;
const FS_WELL = (h) => `${h}
in vec3 vP; out vec4 o; uniform vec3 uH0, uH1, uH2, uGlow; uniform vec2 uHR; uniform vec4 uRect; // the rod from uH0 to uH1, the handle from there to uH2; their radii
float cap(vec3 a, vec3 b, float r, vec3 rd, float D, float R) {
  vec3 ba = b - a, oa = vP - a; float bb = dot(ba, ba), bd = dot(ba, rd), bo = dot(ba, oa), t = clamp((bd * dot(rd, oa) - bo) / (bd * bd - bb), -1e3, 1e3); float s = clamp((bo + t * bd) / bb, 0.0, 1.0); t = dot(a + ba * s - vP, rd); if (t < 0.0) return 0.0;
  float d = length(vP + rd * t - a - ba * s), w = r * 0.10 + R * t / D * 0.9; return 1.0 - smoothstep(r - w, r + w, d);
}
void main() {
  vec3 tot = uAmbUp * 1.4 + 0.03, k = vec3(0.0);
  for (int i = 0; i < NL; i++) { vec3 L = uLP[i] - vP; float D = length(L); L /= D; vec3 E = uLI[i] * max(-dot(uLN[i], L), 0.0) * max(L.z, 0.0) / (D * D); tot += E; k += E * max(cap(uH0, uH1, uHR.x, L, D, uLR[i]), cap(uH1, uH2, uHR.y, L, D, uLR[i])); }
  vec3 q = vP - uH1, a = uH2 - uH1; float s = clamp(dot(q, a) / dot(a, a), 0.0, 1.0), d = length(vP.xy - (uH1 + a * s).xy) / uHR.y;
  vec3 m = pow(max(1.0 - k / tot, 0.0), vec3(0.62)) * (1.0 - 0.42 * exp(-d * d * 0.9));
  vec2 e = min(vP.xy - uRect.xy, uRect.zw - vP.xy); float g = exp(-min(e.x, e.y) / (uHR.y * 0.75)) + 0.22;
  o = vec4(uGlow * g, 1.0 - m.g); // light added (premultiplied), then the shadow
}`;

// ---------------------------------------------------------------------------------------------
// The numbers: LEDs under dark glass (Arcade), neon on nothing (Cosmic). uUV: which half of the picture.
const VS_BOARD = (h) => `${h}
uniform mat4 uVP; uniform vec3 uC, uRt, uUp; uniform vec2 uUV; out vec2 vT;
void main() { vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1); vT = vec2(uUV.x + c.x * uUV.y, 1.0 - c.y); vec2 q = c * 2.0 - 1.0; gl_Position = uVP * vec4(uC + uRt * q.x + uUp * q.y, 1.0); }`;
const FS_BOARD = (h) => `${h}
in vec2 vT; out vec4 o; uniform sampler2D uTex; uniform float uBoost;
${TONE}
void main() { vec4 t = texture(uTex, vT);
#if LOOK == 2
  o = vec4(t.rgb * uBoost, 0.0);
#else
  o = vec4(enc(tone(t.rgb * 1.7 * uBoost)), 0.0); // the glass's own shine stays over it
#endif
}`;
// Retro: painted wooden beads on a wire.
const VS_BEAD = (h) => `${h}
layout(location = 0) in vec3 aP; layout(location = 1) in vec3 aN;
uniform mat4 uVP; uniform vec4 uBead[${MAX_BEAD}], uBeadK[${MAX_BEAD}]; uniform vec2 uBeadR; out vec3 vP, vN, vO; flat out vec4 vK;
void main() { vec4 b = uBead[gl_InstanceID]; vK = uBeadK[gl_InstanceID]; vO = aP; vec3 q = vec3(aP.x * uBeadR.x, aP.yz * uBeadR.y); vec2 t = vec2(cos(vK.w), sin(vK.w)); q.yz = mat2(t.x, t.y, -t.y, t.x) * q.yz;
  vP = b.xyz + vec3(q.xy * b.w, q.z); vN = normalize(vec3(aN.x / uBeadR.x * uBeadR.y, aN.yz)); vN.yz = mat2(t.x, t.y, -t.y, t.x) * vN.yz; vN.xy *= b.w; gl_Position = uVP * vec4(vP, 1.0); }`;
const FS_BEAD = (h, look) => `${h}
in vec3 vP, vN, vO; flat in vec4 vK; out vec4 o; uniform vec3 uTeam[2]; uniform sampler2D uTex;
${LIT(look)}
void main() {
  vec3 N = normalize(vN), V = normalize(uEye - vP); if (dot(N, V) < 0.0) N = -N; vec3 T = uTeam[int(vK.x + 0.5)]; float n = fbm(vec2(vO.x * 3.0, atan(vO.z, vO.y) * 1.4) + vK.y * 5.1), g = vnoise(vec2(vO.x * 22.0, vO.y * 3.0) + vK.y);
  vec3 alb = mix(T * (0.8 + 0.45 * n), vec3(0.40, 0.25, 0.12) * (0.7 + 0.6 * g), smoothstep(0.62, 0.68, n + 0.10 * abs(vO.x)));
  vec2 q = vec2(vO.x / 0.42, vO.y / 0.42); if (vO.z > 0.0 && max(abs(q.x), abs(q.y)) < 1.0) { float d = texture(uTex, vec2((vK.y + q.x * 0.5 + 0.5) / 10.0, 0.5 - 0.5 * q.y)).r; alb = mix(alb, vec3(0.62, 0.55, 0.40), d * (0.95 - 0.5 * smoothstep(0.5, 0.7, g * n * 1.6))); }
  o = vec4(enc(tone(lit(vP, N, V, alb, 0.34 + 0.2 * n, 0.045, 0.0, 0.05, vec3(1.0), 0.9))), 1.0);
}`;

// A word laid over the picture: uAt middle and half size in clip space, uDir 1 or -1 (turned to the far player).
const VS_SHOW = `#version 300 es
uniform vec4 uAt; uniform float uDir; out vec2 vT;
void main() { vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1); vT = vec2(c.x, 1.0 - c.y); gl_Position = vec4(uAt.xy + (c * 2.0 - 1.0) * uAt.zw * uDir, 0.0, 1.0); }`;
const FS_SHOW = `#version 300 es
precision highp float; in vec2 vT; out vec4 o; uniform sampler2D uTex; uniform float uK, uAdd;
void main() { vec4 t = texture(uTex, vT); if (uAdd > 0.5) o = vec4(t.rgb * uK, t.a * uK * 0.72); else o = vec4(t.rgb * t.a, t.a) * uK; }`;

/** The programs of one scene. `man`, `rod` and the rest are made with it: a scene's shaders hold only its own paint. */
export function createPrograms(kit, look) {
  const h = HEAD(look), p = {
    depth: kit.program(VS_DEPTH, FS_DEPTH), man: kit.program(VS_MAN(h), FS_MAN(h, look)), rod: kit.program(VS_ROD(h), FS_ROD(h, look)), ball: kit.program(VS_BALL(h), FS_BALL(h, look)),
    shade: kit.program(VS_SHADE(h), FS_SHADE(h)), keep: kit.program(VS_SHADE(h), FS_SHADE(h, 1)), laid: kit.program(VS_SHADE(h), FS_LAID(h)), foot: kit.program(VS_FOOT(h), FS_FOOT(h)), well: kit.program(VS_WELL(h), FS_WELL(h)), show: kit.program(VS_SHOW, FS_SHOW),
    throwMan: kit.program(VS_THROW('man'), FS_ONE), throwRod: kit.program(VS_THROW('rod'), FS_ONE), throwBall: kit.program(VS_THROW('ball'), FS_ONE),
    mapMan: kit.program(VS_MAP('man'), FS_DEPTH), mapRod: kit.program(VS_MAP('rod'), FS_DEPTH),
  };
  if (look === 2) { p.manMir = kit.program(VS_MAN(h), FS_MAN(h, look, 1)); p.rodMir = kit.program(VS_ROD(h), FS_ROD(h, look, 1)); }
  if (look === 1) p.bead = kit.program(VS_BEAD(h), FS_BEAD(h, look)); else p.board = kit.program(VS_BOARD(h), FS_BOARD(h));
  return p;
}

// ---------------------------------------------------------------------------------------------
// The shadow pictures: four, of four points each, in the quarters of one texture (so the GPU makes them in one go). Eight points on the first lamp, four on each of the others.
const PTS8 = [[-0.62, -0.78], [0.22, -0.86], [0.83, -0.36], [-0.88, 0.05], [0.12, -0.14], [0.70, 0.52], [-0.40, 0.66], [0.18, 0.88]], PTS4 = [[-0.62, -0.30], [0.30, -0.66], [0.62, 0.34], [-0.28, 0.66]];

/**
 * The thrown shadows (tex) and what they make of the playfield's light (kept). Both stay from frame to frame, and
 * only the parts where something moved are made again: `patches` says which, the callers draw into them.
 */
export function createShadows(kit, lay, lamps) {
  const gl = kit.gl, X = OX + 0.03, y0 = -(lay.FL + 0.05), y1 = lay.duo && lay.view === 0 ? 0.02 : lay.FL + 0.05;
  const w = 384, h = Math.min(1024, Math.round((w * (y1 - y0)) / (2 * X) / 8) * 8);
  const top = Math.min(y1, lay.FL), kw = 448, kh = Math.min(1280, Math.round((kw * (top + lay.FL)) / (2 * HW)));
  const made = (W, H) => {
    const tex = gl.createTexture(), fbo = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, W, H);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fbo };
  };
  const thrown = made(w * 2, h * 2), kept = made(kw, kh), matrix = lampMatrix(lamps[0], y0, y1), pts = [];
  for (let i = 0; i < 16; i++) { const l = lamps[i < 8 ? 0 : i < 12 ? 1 : 2], q = i < 8 ? PTS8[i] : PTS4[i % 4]; pts.push([0, 1, 2].map((k) => l.p[k] + l.u[k] * q[0] + l.v[k] * q[1])); }
  const four = [0, 4, 8, 12].map((i) => new Float32Array(pts.slice(i, i + 4).flat()));
  // a patch [x0, y0, x1, y1] of the playfield as pixels of a picture that spans [-ax, ay, ax, by], `more` wider all round
  const cut = (p, ax, ay, by, W, H, more, ox = 0, oy = 0) => {
    const a = clamp(Math.floor(((p[0] + ax) / (2 * ax)) * W) - more, 0, W), b = clamp(Math.floor(((p[1] - ay) / (by - ay)) * H) - more, 0, H);
    gl.scissor(ox + a, oy + b, Math.max(0, clamp(Math.ceil(((p[2] + ax) / (2 * ax)) * W) + more, 0, W) - a), Math.max(0, clamp(Math.ceil(((p[3] - ay) / (by - ay)) * H) + more, 0, H) - b));
  };
  const flat = new Float32Array(16); { const s = 2 / (top + lay.FL); flat[0] = 1 / HW; flat[5] = s; flat[13] = lay.FL * s - 1; flat[15] = 1; }
  const o = {
    tex: thrown.tex, kept: kept.tex, w, h, box: [-X, y0, 1 / X, 2 / (y1 - y0)], // uBox: a place to clip space is (q - xy) * zw - 1
    flat, matrix, span: [0.5, lay.FL / (top + lay.FL), 0.5 / HW, 1 / (top + lay.FL)], y0, y1,
    /** Where on the playfield a thing between y0 and y1 at height z can throw its shadow, from any of the points: widens q [low, high]. */
    reach(q, y, z, axis = 1) { for (const p of pts) { const v = p[axis] + ((y - p[axis]) * p[2]) / (p[2] - z); if (v < q[0]) q[0] = v; if (v > q[1]) q[1] = v; } return q; },
    /** draw(points, patch): the caller's men, rods and ball, thrown from those four points. */
    fill(patches, draw) {
      gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendEquation(gl.MAX); gl.blendFunc(gl.ONE, gl.ONE); gl.clearColor(0, 0, 0, 0); gl.enable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, thrown.fbo); if (patches[0].all) gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]); // all new: nothing to fetch
      for (let i = 0; i < 4; i++) {
        const ox = (i & 1) * w, oy = (i >> 1) * h; gl.viewport(ox, oy, w, h);
        for (const p of patches) {
          cut(p.at, X, y0, y1, w, h, 1, ox, oy); gl.clear(gl.COLOR_BUFFER_BIT); draw(four[i], p);
        }
      }
      gl.disable(gl.SCISSOR_TEST); gl.blendEquation(gl.FUNC_ADD); gl.disable(gl.BLEND);
    },
    /** draw(): the playfield's own rectangle, through `flat`. */
    keep(patches, draw) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, kept.fbo); if (patches[0].all) gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]); gl.viewport(0, 0, kw, kh); gl.enable(gl.SCISSOR_TEST);
      for (const p of patches) { cut(p.at, HW, -lay.FL, top, kw, kh, 5); draw(); }
      gl.disable(gl.SCISSOR_TEST); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    },
    /** The scissor for a patch in the first lamp's own view. */
    lampCut(p, size) {
      const at = (x, y) => { const k = matrix[15] || 1; return [((matrix[0] * x + matrix[12]) / k) * 0.5 + 0.5, ((matrix[5] * y + matrix[13]) / k) * 0.5 + 0.5]; };
      const a = at(p.at[0], p.at[1]), b = at(p.at[2], p.at[3]), i = (v) => clamp(Math.floor(v * size) - 4, 0, size), j = (v) => clamp(Math.ceil(v * size) + 4, 0, size);
      gl.scissor(i(a[0]), i(a[1]), Math.max(0, j(b[0]) - i(a[0])), Math.max(0, j(b[1]) - i(a[1])));
    },
    dispose() { if (kit.lost) return; for (const q of [thrown, kept]) { gl.deleteTexture(q.tex); gl.deleteFramebuffer(q.fbo); } },
  };
  return o;
}

/** The first lamp's view of the playfield: an off-centre camera straight down, its picture just the table. */
function lampMatrix(l, y0, y1) {
  const [lx, ly, lz] = l.p, n = lz - 0.24, fa = lz + 0.02, X = HW + 0.05, k = 1 / (lz - 0.0); // at the playfield's depth the picture spans the table
  const top = lz / (lz - 0.13), x0 = Math.min((-X - lx) * k, (-X - lx) * k * top), x1 = Math.max((X - lx) * k, (X - lx) * k * top), a0 = Math.min((y0 - ly) * k, (y0 - ly) * k * top), a1 = Math.max((y1 - ly) * k, (y1 - ly) * k * top);
  // clip.x = ((x - lx) / w - mid) / half * w, with w = lz - z
  const mx = (x0 + x1) / 2, hx = (x1 - x0) / 2, my = (a0 + a1) / 2, hy = (a1 - a0) / 2, A = (fa + n) / (fa - n), B = (-2 * fa * n) / (fa - n);
  const m = new Float32Array(16), row = (r, a, b, c, d) => { m[r] = a; m[4 + r] = b; m[8 + r] = c; m[12 + r] = d; };
  row(0, 1 / hx, 0, mx / hx, (-lx - mx * lz) / hx); row(1, 0, 1 / hy, my / hy, (-ly - my * lz) / hy); row(2, 0, 0, -A, A * lz + B); row(3, 0, 0, -1, lz);
  return m;
}

/** The table the live noise reads: what hash12 gives for whole numbers, so the paint keeps the pattern it had. */
export function noiseTable(kit) {
  const d = new Uint8Array(256 * 256 * 4), fr = (v) => v - Math.floor(v);
  for (let j = 0, k = 0; j < 256; j++) for (let i = 0; i < 256; i++, k += 4) {
    const x = i > 200 ? i - 256 : i, y = j > 200 ? j - 256 : j; let a = fr(x * 0.1031), b = fr(y * 0.1031), c = a; const q = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
    a += q; b += q; c += q; d[k] = d[k + 1] = d[k + 2] = Math.round(fr((a + b) * c) * 255); d[k + 3] = 255;
  }
  return kit.texture({ width: 256, height: 256, data: d }, { mipmap: false, repeat: true });
}
