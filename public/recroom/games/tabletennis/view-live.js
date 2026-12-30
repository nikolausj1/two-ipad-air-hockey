// Ping Pong, the view: everything that moves, drawn each frame over the kept picture. The ball, the two
// paddles, their shadows and reflections, the net (so it can shake, and so the ball can pass behind it), the
// marks a bounce leaves and the numbers on the score boards. Lit by the same lamps as the kept picture.

import { COURT } from './court.js';
import { canvas2d } from '../../gl/kit.js';
import { NOISE, TONE, NET, MAX_LAMP } from './view-trace.js';
import { NEON_GLSL } from './scene-cosmic.js';
import { ABOVE_EYE } from './view-layout.js';

const f = (v) => Number(v).toFixed(6);
const HX = COURT.W / 2, HY = COURT.L / 2;

const HEAD = (look, nl) => `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
#define NL ${nl}
#define LOOK ${look}
uniform vec3 uEye;
uniform float uExposure, uAbove;
uniform vec3 uLP[NL], uLN[NL], uLI[NL];
uniform float uLR[NL];
uniform vec3 uAmbUp, uAmbDn, uAmbFl, uEnvHi, uEnvLo;
`;

const LIT = `
${NOISE}
${TONE}
#if LOOK == 2
${NEON_GLSL}
#endif
float overTable(vec3 P) { vec2 e = vec2(${f(HX)}, ${f(HY)}) - abs(P.xy); return P.z < -0.01 ? 0.0 : smoothstep(-0.12, 0.08, min(e.x, e.y)); }
vec3 envAt(vec3 R) { return mix(uEnvLo, uEnvHi, smoothstep(-0.3, 0.7, R.z)); }
// alb linear; wrap: light that gets round (a ball lets some through)
vec3 lit(vec3 P, vec3 N, vec3 V, vec3 alb, float rough, float f0, float wrap) {
  float ov = overTable(P);
  float under = P.z < 0.0 && max(abs(P.x) - ${f(HX)}, abs(P.y) - ${f(HY)}) < 0.0 ? 0.25 : 1.0;
  vec3 c = vec3(0.0); float nv = max(dot(N, V), 0.04);
  for (int i = 0; i < NL; i++) {
    vec3 L = uLP[i] - P; float d2 = dot(L, L); L /= sqrt(d2);
    float cl = max(-dot(uLN[i], L), 0.0), nl = dot(N, L);
    vec3 E = uLI[i] * cl / d2;
    float w = wrap + uLR[i] / sqrt(d2) * 0.5;
    c += alb * E * max((nl + w) / ((1.0 + w) * (1.0 + w)), 0.0);
    vec3 H = normalize(L + V); float nh = max(dot(N, H), 0.0);
    float a = clamp(rough * rough + uLR[i] / sqrt(d2) * 0.35, 0.02, 1.0), a2 = a * a, k = nh * nh * (a2 - 1.0) + 1.0;
    float F = f0 + (1.0 - f0) * pow(1.0 - max(dot(V, H), 0.0), 5.0);
    c += E * F * a2 / (k * k) * max(nl, 0.0) / (4.0 * mix(nl * nv + nv, 1.0, 0.5) + 0.05);
  }
  c *= under;
  float h = max(P.z, 0.0);
  vec3 dn = mix(uAmbFl, uAmbDn / (1.0 + h * h * 6.0) + uAmbFl * 0.3, ov);
  c += alb * mix(dn, uAmbUp, N.z * 0.5 + 0.5);
  float Fe = f0 + (max(1.0 - rough, f0) - f0) * pow(1.0 - nv, 5.0);
  c += envAt(reflect(-V, N)) * Fe;
#if LOOK == 2
  c += alb * neonRound(P, N) * 0.085 + neonRound(P, reflect(-V, N)) * Fe * 0.10;
#endif
  return c;
}
`;

// Above draws a thing straight over its place on the table and a little larger the higher it is (a camera over
// each thing), so a finger and its paddle never part. The fixed picture has one camera over the net: give it
// the point it shows in the same place.
const WARP = `
uniform mat4 uVP; uniform vec2 uWarp; // 1 / lay.ky, lay.eyeY (view-layout.js)
vec4 place(vec3 P, vec3 C) {
  if (uAbove > 0.5) {
    float k = C.z < 0.0 ? ${f(ABOVE_EYE)} / (${f(ABOVE_EYE)} - C.z) : 1.0;
    float s = C.z < 0.0 ? k : 1.0 / (1.0 - min(C.z, 1.1) / 1.9);
    vec2 e = vec2(0.0, uWarp.y), d = (P.xy - C.xy) * s; d.y *= uWarp.x; // a table drawn longer than it is keeps round things round
    P.xy = e + ((C.xy - e) * k + d) * (${f(ABOVE_EYE)} - P.z) / ${f(ABOVE_EYE)};
  }
  return uVP * vec4(P, 1.0);
}
`;

// ---------------------------------------------------------------------------------------------
const VS_DEPTH = `#version 300 es
layout(location = 0) in vec3 aP; uniform mat4 uVP; void main() { gl_Position = uVP * vec4(aP, 1.0); }`;
const FS_DEPTH = `#version 300 es
precision mediump float; out vec4 o; void main() { o = vec4(0.0); }`;

const VS_PAD = (h) => `${h}
layout(location = 0) in vec3 aP; layout(location = 1) in vec3 aN; layout(location = 3) in float aM;
uniform mat3 uRot; uniform vec3 uC; uniform float uMir;
out vec3 vP, vN, vO, vMi; flat out int vM;
${WARP}
void main() {
  vec3 P = uC + uRot * aP; vP = P; vN = uRot * aN; vO = aP; vM = int(aM + 0.5);
  if (uMir > 0.5) { vMi = vec3(P.xy, -P.z); gl_Position = uVP * vec4(vMi, 1.0); } else { vMi = P; gl_Position = place(P, uC); }
}`;
const FS_PAD = (h) => `${h}
in vec3 vP, vN, vO, vMi; flat in int vM; out vec4 o;
uniform vec3 uTeam; uniform float uMir, uMirK;
${LIT}
void main() {
  vec3 N = normalize(vN), V = uAbove > 0.5 ? vec3(0.0, 0.0, 1.0) : normalize(uEye - vP);
  float fade = 1.0;
  if (uMir > 0.5) {
    float t = uEye.z / (uEye.z - vMi.z); vec2 q = mix(uEye.xy, vMi.xy, t);
    if (vP.z < 0.0 || abs(q.x) > ${f(HX - 0.003)} || abs(q.y) > ${f(HY - 0.003)}) discard;
    V = normalize(vec3(uEye.xy, -uEye.z) - vP);
    float c = uEye.z / length(uEye - vec3(q, 0.0));
    fade = uMirK * (0.05 + 0.95 * pow(1.0 - c, 5.0)) * (uMirK > 0.9 ? 1.6 : exp(-vP.z * 9.0) * 1.5);
  }
  vec3 alb = uTeam, em = vec3(0.0); float rough = 0.42, f0 = 0.045;
  vec2 q = vO.xy;
  if (vM == 0) { // the rubber: smooth, a trace of the pimples under it, dust where the ball meets it
    float px = length(fwidth(q));
    vec2 hx = q / 0.0021; hx.x += 0.5 * mod(floor(hx.y), 2.0);
    float pm = smoothstep(0.42, 0.2, length(fract(hx) - 0.5)) * smoothstep(0.0016, 0.0005, px);
    float d = fbm(q * 60.0);
    alb = uTeam * (0.92 + 0.14 * d - 0.05 * pm);
    alb = mix(alb, vec3(dot(alb, vec3(0.4))) + 0.05, 0.12 * smoothstep(0.075, 0.01, length(q - vec2(0.0, 0.008))) * d);
    rough = 0.30 + 0.12 * d;
    // the maker's strip above the handle
    alb = mix(alb, vec3(0.62), 0.6 * smoothstep(0.0009 + px, 0.0009, abs(q.y + 0.0515)) * smoothstep(0.030 + px, 0.030, abs(q.x)));
#if LOOK == 2
    float r = length(q / vec2(0.0755, 0.079)); em = uTeam * 1.1 * smoothstep(0.93, 0.98, r) * step(-0.052, q.y) + uTeam * 0.10;
#endif
  } else if (vM == 1) { alb = uTeam * 0.8; rough = 0.6;
#if LOOK == 2
    em = uTeam * 1.6;
#endif
  } else if (vM == 2) { alb = vec3(0.58, 0.45, 0.24); rough = 0.8; } // sponge
  else if (vM == 3) { // the ply
    float p = fract(vO.z / 0.0012); alb = mix(vec3(0.42, 0.26, 0.12), vec3(0.60, 0.42, 0.22), smoothstep(0.3, 0.6, p)); rough = 0.55;
  } else { // bare wood: blade foot and handle
    float g = fbm(vec2(q.x * 520.0, q.y * 28.0)), g2 = fbm(vec2(q.x * 2400.0, q.y * 90.0));
    alb = mix(vec3(0.34, 0.185, 0.075), vec3(0.56, 0.36, 0.175), g * 0.7 + g2 * 0.4);
    rough = 0.44;
    if (vM == 5) {
      float s = abs(q.x); vec3 dk = vec3(0.10, 0.038, 0.016) * (0.7 + 0.7 * g2);
      alb = mix(alb, dk, smoothstep(0.0040, 0.0044, s) - smoothstep(0.0072, 0.0076, s));
      alb = mix(alb, uTeam * 0.8, smoothstep(0.0013, 0.0009, s));
      alb *= 0.86 + 0.14 * smoothstep(-0.172, -0.15, q.y);
      // the badge
      vec2 b = (q - vec2(0.0, -0.092)) / vec2(0.0062, 0.0075); float r = length(b);
      if (r < 1.0 && vO.z != 0.0) { alb = mix(vec3(0.72, 0.60, 0.30), vec3(0.05), smoothstep(0.72, 0.78, r) - smoothstep(0.92, 0.98, r)); rough = 0.25; f0 = 0.3; }
    }
  }
  vec3 c = lit(vP, N, V, alb, rough, f0, 0.0) + em;
  c = enc(tone(c));
  o = vec4(c * fade, fade);
}`;

const STAMP = 0.60; // the ball's stamp: half its square, in ball radii
const VS_BALL = (h) => `${h}
uniform vec3 uC, uR3, uU3, uT3; uniform float uRad, uMir; uniform vec2 uMot;
out vec2 vQ;
${WARP}
void main() {
  vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  vec2 ext = vec2(2.1) + abs(uMot);
  vQ = c * ext;
  vec3 P = uC + (uR3 * vQ.x + uU3 * vQ.y) * uRad;
  if (uMir > 0.5) gl_Position = uVP * vec4(P, 1.0); else gl_Position = place(P, uC);
}`;
const FS_BALL = (h) => `${h}
in vec2 vQ; out vec4 o;
uniform vec3 uC, uR3, uU3, uT3, uCol, uInk, uGlow; uniform float uRad, uMir, uMirK; uniform vec2 uMot; uniform mat3 uSpin; uniform vec4 uAx; uniform sampler2D uPrint;
${LIT}
const float TAU = 6.2831853;
// The markings at a place on the ball (its own frame): x the ink, y the seam. fine: the smallest thing to show, in ball radii.
vec2 marks(vec3 b, float fine) {
#if LOOK == 2
  float h = dot(b, vec3(0.766, 0.643, 0.0)), sw = max(0.075, fine); // two halves, and the bright line where they meet
  return vec2(smoothstep(-fine, fine, h), exp(-h * h / (sw * sw)) * 0.075 / sw);
#endif
  float ink = 0.0;
  if (abs(b.z) > 0.6) { vec2 t = b.xy * vec2(sign(b.z), -1.0) / ${f(STAMP)}; if (max(abs(t.x), abs(t.y)) < 1.0) ink = textureLod(uPrint, t * 0.5 + 0.5, log2(max(1.0, fine * ${f(128 / STAMP)}))).r; }
  if (abs(b.y) > 0.6 && abs(b.x) < 0.40) { // the maker's three stripes, a quarter turn from each stamp and running round the ball
    float d = abs(b.x) > 0.12 ? abs(abs(b.x) - 0.24) : abs(b.x), e = 0.5 * fine;
    ink = max(ink, (1.0 - smoothstep(0.062 - e, 0.062 + e, d)) * (1.0 - smoothstep(0.52 - e, 0.52 + e, abs(b.z) + abs(b.x) * 0.4)));
  }
  if (abs(b.x) > 0.8) ink = max(ink, 0.42 * (1.0 - smoothstep(0.17 - 0.5 * fine, 0.30 + 0.5 * fine, length(b.yz)))); // and a round one in the middle of each side
  float w = max(0.024, fine * 0.7); return vec2(ink, exp(-b.y * b.y / (w * w)) * 0.024 / w);
}
// ... smeared round the spin's axis (uAx.xyz) as an eye that holds on to a few frames has it: a bell curve of
// uAx.w radians, wrapped round the ball, so a fast ball has an even band and nothing hops from frame to frame.
vec2 smeared(vec3 N, int n, float fine) {
  vec3 b = N * uSpin; float sg = uAx.w;
  if (sg < 0.01) return marks(b, fine);
  vec3 a = uAx.xyz * uSpin, al = a * dot(a, b), u = b - al, v = cross(a, b);
  float reach = min(2.6 * sg, 0.5 * TAU), dt = 2.0 * reach / float(n), wsum = 0.0; vec2 m = vec2(0.0);
  float j = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
  float fn = max(fine, dt * 0.7), k = -0.5 / (sg * sg);
  for (int i = 0; i < n; i++) {
    float t = -reach + (float(i) + j) * dt;
    float w = exp(k * t * t) + exp(k * (t - TAU) * (t - TAU)) + exp(k * (t + TAU) * (t + TAU));
    m += w * marks(al + u * cos(t) + v * sin(t), fn); wsum += w;
  }
  m /= wsum;
#if LOOK != 2
  m.x = 1.0 - pow(max(1.0 - m.x, 0.0), 1.0 + 1.5 * smoothstep(0.0, 2.0, sg)); // a band is fainter than the print it comes from: a little more ink than is true, so it can be read
#endif
  return m;
}
vec3 shade(vec2 q, int taps, float fine) {
  vec3 n = vec3(q, sqrt(max(1.0 - dot(q, q), 0.0)));
  vec3 N = normalize(uR3 * n.x + uU3 * n.y + uT3 * n.z); vec3 V = uT3; vec3 C = uC;
  if (uMir > 0.5) { N.z = -N.z; V.z = -V.z; C.z = -C.z; }
  vec2 mk = smeared(N, taps, fine);
#if LOOK == 2
  vec3 tint = mix(vec3(1.0, 0.055, 0.42), vec3(0.03, 0.58, 1.0), mk.x), alb = mix(tint * 0.55, vec3(0.8), min(mk.y, 1.0));
#else
  vec3 alb = mix(uCol * (1.0 - 0.13 * mk.y), uInk, 0.95 * mk.x);
#endif
  vec3 c = lit(C + N * uRad, N, V, alb, 0.40, 0.045, 0.22);
  // its underside, near the table, is in its own shade
  c *= 1.0 - 0.45 * overTable(C) * smoothstep(0.1, 0.0, C.z - uRad) * smoothstep(0.0, -0.9, N.z);
#if LOOK == 2
  c += (tint * 0.62 + 0.05) * (0.75 + 0.5 * pow(1.0 - n.z, 1.5)) + vec3(1.0, 0.97, 1.0) * mk.y * 1.1;
#else
  c += uGlow;
#endif
  return c;
}
void main() {
  float aa = max(length(fwidth(vQ)) * 0.75, 1e-3);
  vec3 c = vec3(0.0); float a = 0.0;
  float ml = length(uMot), fine = fwidth(vQ.x);
  float r0 = length(vQ);
  float m0 = 1.0 - smoothstep(1.0 - aa, 1.0 + aa * 0.4, r0);
  vec3 c0 = m0 > 0.0 ? enc(tone(shade(vQ / max(1.0, r0 * 1.002), 48, fine))) : vec3(0.0);
  if (ml > 0.35) { // a shutter's worth of travel behind it
    for (int i = 0; i < 6; i++) {
      vec2 q = vQ + uMot * (float(i) + 0.5) / 6.0; float r = length(q), m = 1.0 - smoothstep(1.0 - aa * 2.0, 1.0 + aa * 2.0, r);
      if (m > 0.0) { c += m * enc(tone(shade(q / max(1.0, r * 1.002), 8, fine))); a += m; }
    }
    if (a > 0.0) { c /= a; a = min(a / 6.0, 1.0) * 0.62; }
  }
  vec3 col = mix(c * a, c0, m0); a = mix(a, 1.0, m0); // premultiplied
#if LOOK == 2
  float g = exp(-max(r0 - 0.9, 0.0) * 4.2) * smoothstep(2.1, 1.3, r0) * 0.34 * (1.0 - m0);
  col += vec3(0.45, 0.75, 1.0) * g; 
#endif
  if (uMir > 0.5) {
    vec3 M = uC + (uR3 * vQ.x + uU3 * vQ.y) * uRad; float t = uEye.z / (uEye.z - M.z); vec2 q = mix(uEye.xy, M.xy, t);
    if (abs(q.x) > ${f(HX - 0.003)} || abs(q.y) > ${f(HY - 0.003)}) discard;
    float cs = uEye.z / length(uEye - vec3(q, 0.0));
    float k = uMirK * (0.05 + 0.95 * pow(1.0 - cs, 5.0)) * (uMirK > 0.9 ? 1.6 : exp(uC.z * 9.0) * 1.5);
    col *= k; a *= k;
  }
  if (a < 0.002 && dot(col, col) < 1e-5) discard;
  o = vec4(col, a);
}`;

// A shadow: a patch of the table or the floor, darkened by the share of one lamp that something hides.
const VS_SH = (h) => `${h}
uniform mat4 uVP; uniform vec4 uRect; uniform float uZ; out vec3 vP;
void main() { vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1); vP = vec3(mix(uRect.xy, uRect.zw, c), uZ); gl_Position = uVP * vec4(vP, 1.0); }`;
const FS_SH = (h) => `${h}
in vec3 vP; out vec4 o;
uniform int uLamp, uKind; uniform vec3 uC; uniform mat3 uRot; uniform float uRad, uZ; uniform vec3 uAmb; uniform vec3 uLU[NL], uLV[NL];
vec3 card(int i, vec3 P) { vec3 L = uLP[i] - P; float d2 = dot(L, L); L /= sqrt(d2); return uLI[i] * max(-dot(uLN[i], L), 0.0) * max(L.z, 0.0) / d2; }
float paddleSd(vec2 q) {
  float b = (length(q / vec2(0.0755, 0.079)) - 1.0) * 0.077;
  vec2 h = abs(q - vec2(0.0, -0.12)) - vec2(0.013, 0.05); return min(b, max(h.x, h.y));
}
void main() {
  if (uZ > -0.1) { if (abs(vP.x) > ${f(HX)} || abs(vP.y) > ${f(HY)}) discard; }
  vec3 tot = uAmb; for (int i = 0; i < NL; i++) tot += card(i, vP);
  float occ = 0.0; vec3 share;
  if (uLamp < 0) { // the sky the ball hides: the dark right under it
    vec3 d = uC - vP; float l2 = dot(d, d); occ = clamp(uRad * uRad / l2 * d.z / sqrt(l2), 0.0, 1.0); occ = occ * 0.75;
    share = vec3(0.8);
  } else {
    // The lamp is picked by a loop, not by uLP[uLamp]: with the arrays indexed by the uniform here, an A14
    // iPad on iPadOS 18.1.1 lost its GPU on the first serve (a page fault; the context did not come back).
    share = vec3(0.0); vec3 lP = uLP[0], lU = uLU[0], lV = uLV[0]; float lR = uLR[0];
    for (int i = 0; i < NL; i++) if (i == uLamp) { share = card(i, vP) / tot; lP = uLP[i]; lU = uLU[i]; lV = uLV[i]; lR = uLR[i]; }
    for (int a = -1; a <= 1; a++) for (int b = -1; b <= 1; b++) {
      vec3 S = lP + (lU * float(a) + lV * float(b)) * 0.667;
      vec3 rd = S - vP; float D = length(rd); rd /= D;
      if (uZ < -0.1) { vec2 q = vP.xy + rd.xy * (-uZ / rd.z); if (abs(q.x) < ${f(HX)} && abs(q.y) < ${f(HY)}) continue; }
      if (uKind == 0) {
        vec3 oc = uC - vP; float t = dot(oc, rd); if (t < 0.0) continue;
        float d = length(oc - rd * t), w = 0.0012 + lR * 0.42 * t / D;
        occ += 1.0 - smoothstep(uRad - w, uRad + w, d);
      } else {
        float dn = dot(rd, uRot[2]); if (abs(dn) < 1e-3) continue;
        float t = dot(uC - vP, uRot[2]) / dn; if (t < 0.0) continue;
        vec3 q = vP + rd * t - uC; float d = paddleSd(vec2(dot(q, uRot[0]), dot(q, uRot[1])));
        float w = 0.0025 + lR * 0.42 * t / D;
        occ += 1.0 - smoothstep(-w, w, d);
      }
    }
    occ /= 9.0;
  }
  if (occ < 0.004) discard;
  o = vec4(pow(max(1.0 - share * occ, 0.0), vec3(0.62)), 1.0);
}`;

const VS_NET = (h) => `${h}
layout(location = 0) in vec3 aP; layout(location = 1) in vec3 aN; layout(location = 3) in float aM;
uniform mat4 uVP; uniform vec4 uShake; out vec3 vP, vN; out vec2 vQ; flat out int vM;
void main() {
  vec3 P = aP; float e = 1.0 - pow(P.x / ${f(NET.halfX)}, 2.0);
  P.z -= 0.0035 * e * P.z / ${f(NET.h)};
  float d = P.x - uShake.x;
  P.y += uShake.y * exp(-d * d / 0.05) * sqrt(max(e, 0.0)) * sin(3.14159 * clamp(P.z / ${f(NET.h)} * 0.62 + 0.08, 0.0, 1.0));
  P.y += uShake.z * sin(d * 9.0) * e * P.z;
  vP = P; vN = aN; vQ = aP.xz; vM = int(aM + 0.5); gl_Position = uVP * vec4(P, 1.0);
}`;
const FS_NET = (h) => `${h}
in vec3 vP, vN; in vec2 vQ; flat in int vM; out vec4 o; uniform vec3 uThread, uTape; uniform vec2 uShim;
${LIT}
float line(float x, float w) { float c = ${f(NET.cell)}, fw = max(fwidth(x), 1e-6), d = abs(fract(x / c) - 0.5) * c; d = c * 0.5 - d;
  return fw > c ? w / c : clamp((w * 0.5 + fw * 0.5 - d) / fw, 0.0, 1.0) * min(1.0, w / fw + 0.35); }
void main() {
  vec3 V = uAbove > 0.5 ? vec3(0, 0, 1) : normalize(uEye - vP);
  bool tape = vM == 1 || vQ.y > ${f(NET.h - NET.tape)};
  float a = 1.0; vec3 c;
  if (tape) {
    vec3 N = vM == 1 ? normalize(vN) : normalize(vec3(0.0, -0.8, 0.45 * (vQ.y - ${f(NET.h - NET.tape / 2)}) / ${f(NET.tape / 2)} + 0.25));
    float wv = 0.94 + 0.06 * vnoise(vQ * 1400.0);
    float st = 1.0 - 0.25 * smoothstep(0.0009, 0.0003, abs(vQ.y - ${f(NET.h - NET.tape + 0.0022)})) * step(0.45, fract(vQ.x * 260.0));
    c = lit(vP, N, V, uTape * wv * st, 0.75, 0.03, 0.55);
#if LOOK == 2
    c += vec3(0.10, 0.62, 1.0) * 0.55 + vec3(0.7, 0.9, 1.0) * 0.6 * smoothstep(0.004, 0.0015, abs(vQ.y - ${f(NET.h - NET.tape / 2)}));
#endif
    float e = ${f(NET.halfX)} - abs(vQ.x); if (e < 0.0) discard;
  } else {
    float ex = ${f(NET.halfX - 0.012)} - abs(vQ.x);
    a = 1.0 - (1.0 - line(vQ.x, 0.0017)) * (1.0 - line(vQ.y, 0.0015));
    a = max(a, smoothstep(0.0, fwidth(vQ.x), -ex)); // the side sleeves
    a = max(a, smoothstep(${f(NET.bottom + 0.004)}, ${f(NET.bottom + 0.002)}, vQ.y) * step(${f(NET.bottom)}, vQ.y));
    if (vQ.y < ${f(NET.bottom)}) discard;
    vec3 al = ex < 0.0 ? uTape * 0.8 : uThread;
    c = 0.5 * (lit(vP, vec3(0.0, -0.86, 0.5), V, al, 0.8, 0.03, 0.6) + lit(vP, vec3(0.0, 0.86, 0.5), V, al, 0.8, 0.03, 0.6));
#if LOOK == 2
    c += C_VIO * 0.30 * (0.5 + vQ.y / ${f(NET.h)});
#endif
  }
#if LOOK == 2
  if (uShim.y >= 0.0) { // a touch of the ball runs out along the net both ways
    float d = abs(vQ.x - uShim.x), w = uShim.y * 2.6, k = exp(-pow((d - w) * 9.0, 2.0)) + 0.55 * exp(-pow((d - w + 0.20) * 11.0, 2.0)) + 0.7 * exp(-d * d * 60.0 - uShim.y * 9.0);
    k *= exp(-uShim.y * 2.2) * smoothstep(0.75, 0.5, uShim.y);
    c += mix(vec3(0.10, 0.62, 1.0), vec3(1.0, 0.25, 0.75), smoothstep(0.0, 0.8, d)) * k * (tape ? 2.0 : 1.6) + vec3(tape ? k * k * 0.8 : 0.0); if (!tape) a = max(a, k * 0.28);
  }
#endif
  o = vec4(enc(tone(c)) * a, a);
}`;

const VS_BOARD = (h) => `${h}
uniform mat4 uVP; uniform vec3 uC, uRt, uUp; out vec2 vT; out vec3 vP;
void main() { vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1); vT = vec2(c.x, 1.0 - c.y); vec2 q = c * 2.0 - 1.0; vP = uC + uRt * q.x + uUp * q.y; gl_Position = uVP * vec4(vP, 1.0); }`;
const FS_BOARD = (h) => `${h}
in vec2 vT; in vec3 vP; out vec4 o; uniform sampler2D uTex; uniform vec3 uNb;
${LIT}
void main() {
  vec4 t = texture(uTex, vT);
#if LOOK == 1
  vec3 V = uAbove > 0.5 ? vec3(0, 0, 1) : normalize(uEye - vP);
  vec3 c = lit(vP, uNb, V, t.rgb, 0.5, 0.04, 0.2) + t.rgb * vec3(0.16, 0.10, 0.05) * (1.0 - uAbove);
  o = vec4(enc(tone(c)) * t.a, t.a);
#elif LOOK == 0
  o = vec4(enc(tone(t.rgb * 1.7)) * t.a, t.a);
#else
  o = vec4(t.rgb, t.a * 0.0); // neon on nothing: light added
#endif
}`;

const VS_MARK = (h) => `${h}
uniform mat4 uVP; uniform vec4 uM; out vec2 vQ;
void main() { vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0; vQ = c; gl_Position = uVP * vec4(uM.xy + c * uM.z, 0.0, 1.0); }`;
const FS_MARK = (h) => `${h}
in vec2 vQ; out vec4 o; uniform vec4 uM; uniform vec3 uCol;
void main() { float r = length(vQ), k = uM.w;
#if LOOK == 2
  { vec2 e = abs(uM.xy + vQ * uM.z); if (e.x > ${f(HX)} || e.y > ${f(HY)}) discard; } // light on the glass stays on the glass
  if (k < 0.0 && uAbove > 0.5) { // the same from above: a neon ring that opens and thins as the ball rises, soft light inside it
    vec2 p = uM.xy + vQ * uM.z; if (r > 1.0 || abs(p.x) > ${f(HX)} || abs(p.y) > ${f(HY)}) discard;
    float d = abs(r - 0.5) * uM.z, w = 0.0022 + 0.05 * (0.5 * uM.z - 0.03), q = d / w, f = 1.0 - smoothstep(0.7, 1.0, r);
    float line = exp(-q * q), halo = 0.30 * exp(-d / (0.010 + 1.5 * w)), fill = (0.5 + 0.5 * -k) * exp(-r * r * 5.0);
    o = vec4((uCol * (halo + 0.55 * fill) * f + (uCol * 0.75 + vec3(0.05, 0.22, 0.25)) * line) * -k * 1.25, 0.0); return;
  }
  if (k < 0.0) { if (r > 1.0) discard; float q = exp(-r * r * 4.0) - 0.018; o = vec4(uCol * q * -k, 0.0); return; } // the ball's own light on the glass
  if (uM.z > 0.5) { // a smash: one clean wave, thinning as it goes
    float d = abs(r - 0.06 - 0.86 * k) * uM.z; o = vec4((uCol * (exp(-d * d * 1600.0) * 0.75 + exp(-d * 16.0) * 0.22) + vec3(0.25) * exp(-d * d * 9000.0)) * pow(1.0 - k, 1.4) * smoothstep(1.0, 0.9, r), 0.0); return;
  }
  float g = exp(-pow((r - 0.75 * k - 0.1) * 9.0, 2.0)) * (1.0 - k) * 0.8 + exp(-r * r * 9.0) * (1.0 - k) * (1.0 - k) * 0.5; if (r > 1.0) discard;
  o = vec4(uCol * g, 0.0);
#else
  float a = exp(-pow((r - 0.45 - 0.35 * k) * 5.0, 2.0)) * (1.0 - k) * (1.0 - k) * 0.20; if (r > 1.0) discard;
  o = vec4(uCol * a, a);
#endif
}`;

// ---------------------------------------------------------------------------------------------
// The paddle: two rubbers on a plywood blade, a flared handle. Its frame: x to its right, y to the tip,
// z out of the face that meets the ball; the middle of the blade at the origin.

const BA = 0.0755, BB = 0.079;
function ellipsePts(vCut, n) { // round the blade from one side of the cut, over the tip, to the other
  const a1 = Math.PI / 2 + Math.acos(Math.max(-1, Math.min(1, -vCut / BB))) - Math.PI / 2; // from the foot
  const pts = [];
  for (let i = 0; i <= n; i++) { const t = -Math.PI / 2 + a1 + ((Math.PI * 2 - 2 * a1) * i) / n; pts.push([BA * Math.cos(t), BB * Math.sin(t)]); }
  return pts;
}
export function buildPaddle() {
  const pos = [], nor = [], mt = [], idx = [];
  const vert = (p, n, m) => { pos.push(...p); const l = Math.hypot(...n) || 1; nor.push(n[0] / l, n[1] / l, n[2] / l); mt.push(m); return mt.length - 1; };
  function slab(outline, z0, z1, bevel, mFace, mEdge, lower) {
    const n = outline.length, c = outline.reduce((a, p) => [a[0] + p[0] / n, a[1] + p[1] / n], [0, 0]);
    const nrm = outline.map((p, i) => { const a = outline[(i + n - 1) % n], b = outline[(i + 1) % n]; const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[1] - a[1]) / l, -(b[0] - a[0]) / l]; });
    const s = Math.sign(z1 - z0);
    // the face, eased at its edge
    const mid = vert([c[0], c[1], z1], [0, 0, s], mFace);
    const r1 = outline.map((p, i) => vert([p[0] - nrm[i][0] * bevel, p[1] - nrm[i][1] * bevel, z1], [0, 0, s], mFace));
    const r2 = outline.map((p, i) => vert([p[0], p[1], z1 - s * bevel], [nrm[i][0], nrm[i][1], s * 0.4], mFace));
    const zl = lower == null ? z0 : lower;
    const r3 = outline.map((p, i) => vert([p[0], p[1], z1 - s * bevel], [nrm[i][0], nrm[i][1], 0], mEdge));
    const r4 = outline.map((p, i) => vert([p[0], p[1], zl], [nrm[i][0], nrm[i][1], 0], mEdge));
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; idx.push(mid, r1[i], r1[j], r1[i], r2[i], r1[j], r1[j], r2[i], r2[j], r3[i], r4[i], r3[j], r3[j], r4[i], r4[j]); }
  }
  // the wooden blade: the round and its shoulders down to the handle
  const wood = ellipsePts(-0.058, 56), end = wood[0], shoulder = [];
  for (let i = 1; i <= 7; i++) { const t = i / 7; shoulder.push([end[0] + (0.0145 - end[0]) * (1 - (1 - t) ** 2.2), end[1] + (-0.09 - end[1]) * t]); }
  // counter-clockwise: right foot, round over the tip, left foot, then along the bottom
  const right = shoulder.slice().reverse(), left = shoulder.map((p) => [-p[0], p[1]]);
  const outline = [...right, ...wood, ...left];
  slab(outline, 0, 0.003, 0.0005, 4, 3); slab(outline, 0, -0.003, 0.0005, 4, 3);
  const rub = ellipsePts(-0.056, 60).map((p) => [p[0] * 0.992, p[1] * 0.992]);
  for (const s of [1, -1]) { slab(rub, s * 0.003, s * 0.0050, 0.0001, 2, 2); slab(rub, s * 0.0050, s * 0.0070, 0.0006, 0, 1); }
  // the handle
  const R = 26, secs = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16, v = -0.069 - t * 0.103;
    const w = 0.0136 - 0.0016 * Math.sin(Math.min(1, t * 1.6) * Math.PI) + 0.0036 * t * t, d = 0.0062 + 0.0054 * Math.min(1, t * 5) + 0.0008 * t;
    secs.push([v, w, d]);
  }
  secs.push([-0.1738, secs[16][1] - 0.0012, secs[16][2] - 0.0012]);
  let prev = null;
  secs.forEach(([v, w, d], k) => {
    const ring = [];
    for (let i = 0; i <= R; i++) {
      const a = (i / R) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), e = 0.62;
      const x = w * Math.sign(c) * Math.abs(c) ** e, z = d * Math.sign(s) * Math.abs(s) ** e;
      ring.push(vert([x, v, z], [Math.sign(c) * Math.abs(c) ** (2 - e) / w, k === 17 ? -60 : 0, Math.sign(s) * Math.abs(s) ** (2 - e) / d], 5));
    }
    if (prev) for (let i = 0; i < R; i++) idx.push(prev[i], ring[i], prev[i + 1], prev[i + 1], ring[i], ring[i + 1]);
    prev = ring;
  });
  const c = vert([0, -0.174, 0], [0, -1, 0], 5), cap = secs[17], rim = [];
  for (let i = 0; i <= R; i++) { const a = (i / R) * Math.PI * 2, q = Math.cos(a), s = Math.sin(a), e = 0.62; rim.push(vert([cap[1] * Math.sign(q) * Math.abs(q) ** e, cap[0], cap[2] * Math.sign(s) * Math.abs(s) ** e], [0, -1, 0], 5)); }
  for (let i = 0; i < R; i++) idx.push(c, rim[i], rim[i + 1]);
  return { position: new Float32Array(pos), normal: new Float32Array(nor), extra: new Float32Array(mt), extraSize: 1, index: new Uint16Array(idx) };
}

/** The net: a sheet that can bend, and the tape's thickness along its top. */
export function buildNet() {
  const pos = [], nor = [], mt = [], idx = [], NX = 60, NZ = 5, X = NET.halfX;
  for (let j = 0; j <= NZ; j++) for (let i = 0; i <= NX; i++) { pos.push(-X + (2 * X * i) / NX, 0, (NET.h * j) / NZ); nor.push(0, -1, 0); mt.push(0); }
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { const a = j * (NX + 1) + i; idx.push(a, a + 1, a + NX + 1, a + NX + 1, a + 1, a + NX + 2); }
  const b = mt.length, D = 0.0058;
  const prof = [[-D, NET.h - 0.006, -1, 0.2], [-D * 0.75, NET.h - 0.0012, -0.7, 0.7], [0, NET.h + 0.0006, 0, 1], [D * 0.75, NET.h - 0.0012, 0.7, 0.7], [D, NET.h - 0.006, 1, 0.2]];
  for (let i = 0; i <= NX; i++) for (const [y, z, ny, nz] of prof) { pos.push(-X + (2 * X * i) / NX, y, z); nor.push(0, ny, nz); mt.push(1); }
  for (let i = 0; i < NX; i++) for (let k = 0; k < 4; k++) { const a = b + i * 5 + k; idx.push(a, a + 5, a + 1, a + 1, a + 5, a + 6); }
  return { position: new Float32Array(pos), normal: new Float32Array(nor), extra: new Float32Array(mt), extraSize: 1, index: new Uint16Array(idx) };
}

export function paintPrint() { // the ball's stamp, as a mask
  const c = canvas2d(256, 256), g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, 256, 256); g.fillStyle = '#fff'; g.textAlign = 'center';
  // the lockup's words with its three stripes under them, solid enough to leave a band when the ball spins
  g.font = '900 88px "Avenir Next", Futura, Arial, sans-serif'; g.fillText('REC', 128, 82, 200); g.fillText('ROOM', 128, 154, 236);
  for (let i = 0; i < 3; i++) g.fillRect(12 + i * 12, 172 + i * 24, 232 - i * 24, 16);
  return c;
}

export function createPrograms(kit, look, nl) {
  const h = HEAD(look, Math.min(nl, MAX_LAMP));
  return {
    depth: kit.program(VS_DEPTH, FS_DEPTH), pad: kit.program(VS_PAD(h), FS_PAD(h)), ball: kit.program(VS_BALL(h), FS_BALL(h)),
    sh: kit.program(VS_SH(h), FS_SH(h)), net: kit.program(VS_NET(h), FS_NET(h)), board: kit.program(VS_BOARD(h), FS_BOARD(h)), mark: kit.program(VS_MARK(h), FS_MARK(h)),
  };
}
