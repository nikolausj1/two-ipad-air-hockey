// Skee Ball in 3D, Cosmic only: the shaders of cosmic-view.js. Colours are worked out as they are shown (no tone
// mapping): neon is brighter than white and `tone` turns the overflow white, as the eye does.

import { MAT } from './machine.js';
import { LABEL_ROWS } from './front.js';
import { COSMIC, HUNDRED_HALO } from './theme.js';
import { SUN, MOON_GLSL, SUN_GLSL } from './cosmic-balls.js';

export const PALETTE = [COSMIC.cyan, COSMIC.mag, COSMIC.vio, COSMIC.lime, COSMIC.amber, COSMIC.white];
const g3 = (c) => `vec3(${c.map((v) => (v / 255).toFixed(4)).join(', ')})`;
const NOISE = MOON_GLSL.slice(0, MOON_GLSL.indexOf('const vec4 CRATER'));

const HEAD = `#version 300 es
precision highp float;
precision highp int;
`;

const COMMON = `
uniform vec3 uEye;
uniform vec4 uSun;     // the sun on the machine: its middle, its strength (0: none)
uniform vec4 uNeon;    // the neon's level, clock, the marquee's phase and level
uniform vec4 uRail;    // the two tubes along the rails: |x|, z, their far end, the lip's z
const vec3 CYAN = ${g3(COSMIC.cyan)}, MAG = ${g3(COSMIC.mag)}, VIO = ${g3(COSMIC.vio)}, AMBER = ${g3(COSMIC.amber)}, WHITE = ${g3(COSMIC.white)}, SUNC = vec3(1.0, 0.56, 0.17);
vec3 tone(vec3 c) {
  float m = max(max(c.r, c.g), c.b);
  return m > 1.0 ? mix(c / m, vec3(1.0), clamp((m - 1.0) * 0.55, 0.0, 1.0)) : c;
}
// what black gloss mirrors: the sky, as slow bands of violet, magenta and blue
vec3 env(vec3 r) {
  float a = sin(r.x * 3.1 + r.y * 1.7 + 0.6) * 0.5 + 0.5, b = sin(r.y * 2.3 - r.x * 2.6 + r.z * 3.0) * 0.5 + 0.5;
  vec3 c = mix(vec3(0.05, 0.04, 0.17), vec3(0.34, 0.12, 0.5), a * a) + vec3(0.02, 0.2, 0.34) * b * b;
  return c * smoothstep(-0.7, 0.8, r.z + 0.25);
}
// the sun: wide warm light on what is near, and its own glare on the gloss
vec3 sunOn(vec3 P, vec3 N, vec3 R, float matte, float gloss) {
  if (uSun.w <= 0.0) return vec3(0.0);
  vec3 d = uSun.xyz - P;
  float l2 = dot(d, d);
  vec3 L = d * inversesqrt(l2 + 1e-6);
  float near = 1.0 / (1.0 + l2 * 13.0) + 0.14 / (1.0 + l2 * 2.0);
  float dif = clamp(dot(N, L) * 0.75 + 0.25, 0.0, 1.0);
  float sp = max(dot(R, L), 0.0);
  float glare = pow(sp, 14.0) * 0.5 + pow(sp, 90.0) * 1.2;
  return uSun.w * near * (SUNC * dif * matte + vec3(1.0, 0.7, 0.34) * glare * gloss);
}
// one straight tube seen in the gloss: how near the mirrored ray from P along R passes it
float tubeIn(vec3 P, vec3 R, vec3 A, vec3 D, float w) {
  vec3 r = P - A;
  float a = dot(D, D), b = dot(R, D), c = dot(R, r), e = dot(D, r);
  float s = clamp((e - b * c) / max(a - b * b, 1e-5), 0.0, 1.0);
  float t = max(s * b - c, 0.0);
  float q = length(r + R * t - D * s) / (w + t * 0.05);
  return exp(-q * q) + 0.18 * exp(-q * 0.8);
}
vec3 railsIn(vec3 P, vec3 R) {
  vec3 D = vec3(0.0, uRail.z, 0.0);
  return MAG * tubeIn(P, R, vec3(-uRail.x, 0.0, uRail.y), D, 0.008) + CYAN * tubeIn(P, R, vec3(uRail.x, 0.0, uRail.y), D, 0.008);
}
// and their light on what is beside them
vec3 railsOn(vec3 P) {
  float z = P.z - uRail.y - (P.y > uRail.z ? 0.03 : 0.0), past = max(P.y - uRail.z, 0.0);
  float a = P.x + uRail.x, b = P.x - uRail.x;
  z *= z; past *= past;
  return MAG * 0.0011 / (a * a + z + past + 0.0011) + CYAN * 0.0011 / (b * b + z + past + 0.0011);
}
`;

const BOARDLIB = `
uniform vec3 uBO;
uniform vec3 uBU;
uniform vec3 uBV;
uniform vec3 uBN;
uniform vec4 uRing[7];   // centre u, v, radius, number row
uniform vec4 uHole[7];
uniform vec3 uRC[7];     // each ring's neon
uniform float uGlow[7];  // its flash, 0 at rest
vec3 boardCoords(vec3 L) { vec3 d = L - uBO; return vec3(dot(d, uBU), dot(d, uBV), dot(d, uBN)); }
`;

export const VS = `${HEAD}
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec2 aUV;
layout(location=3) in vec2 aEx;
uniform mat4 uVP;
uniform mat4 uModel;
out vec3 vPos; out vec3 vLoc; out vec3 vN; out vec2 vUV; flat out vec2 vEx;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vPos = w.xyz; vLoc = aPos; vN = mat3(uModel) * aNrm; vUV = aUV; vEx = aEx;
  gl_Position = uVP * w;
}`;

// ---- the runway: smoked glass over the sky -------------------------------------------------------
export const FS_LANE = `${HEAD}${COMMON}
uniform vec4 uChev;   // the arrows: half width, drop, thickness, the foul line's y
uniform vec4 uChevY;  // their points' y; the lane's half width
uniform vec2 uHopY;   // where the hop starts, the lip
uniform vec4 uBallP[2]; // the balls near the glass: middle, 1 (0: none)
uniform vec3 uBallC[2];
in vec3 vPos; in vec3 vN;
out vec4 o;
float segD(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)); }
void main() {
  vec3 N = normalize(vN), V = normalize(uEye - vPos), R = reflect(-V, N);
  float nv = max(dot(N, V), 0.0), fres = 0.06 + 0.94 * pow(1.0 - nv, 5.0);
  float hop = smoothstep(uHopY.x - 0.02, uHopY.y, vPos.y);
  vec3 c = vec3(0.016, 0.014, 0.062) + vec3(0.035, 0.03, 0.12) * hop;
  float a = 0.66 + 0.18 * hop;
  c += env(R) * fres * 0.7;
  // the rails' tubes, mirrored; on the hop the glass turns up and they spread
  c += railsIn(vPos, R) * (0.42 - 0.2 * hop) * uNeon.x;
  float edge = uChevY.w - abs(vPos.x);
  c += (vPos.x < 0.0 ? MAG : CYAN) * (0.34 * exp(-edge * 60.0) + 0.1 * exp(-edge * 14.0)) * uNeon.x;
  // three arrows of light and the foul line
  float d = 9.0;
  for (int i = 0; i < 3; i++) {
    float y = uChevY[i];
    d = min(d, segD(vec2(abs(vPos.x), vPos.y), vec2(0.0, y), vec2(uChev.x, y - uChev.y)));
  }
  float aa = max(fwidth(vPos.x), fwidth(vPos.y)) + 1e-4;
  float line = 1.0 - smoothstep(uChev.z * 0.42 - aa, uChev.z * 0.42 + aa, d);
  float k = (vPos.y - uChevY.x) / max(uChevY.z - uChevY.x, 1e-3);
  float run = 0.72 + 0.28 * sin(uNeon.y * 3.1 - k * 2.2);
  vec3 ch = mix(CYAN, VIO, clamp(k, 0.0, 1.0));
  c += (mix(ch, WHITE, 0.55) * line + ch * (0.5 * exp(-max(d - uChev.z * 0.42, 0.0) / (uChev.z * 0.8)) + 0.12 * exp(-d / (uChev.z * 3.5)))) * run * uNeon.x;
  float f = abs(vPos.y - uChev.w), fa = fwidth(vPos.y) + 1e-4;
  c += (WHITE * (1.0 - smoothstep(0.0028 - fa, 0.0028 + fa, f)) + CYAN * (0.55 * exp(-f * 130.0) + 0.1 * exp(-f * 26.0))) * uNeon.x;
  // the lip's light on the hop
  c += vec3(0.52, 0.74, 1.0) * 0.4 * exp(-(uHopY.y - vPos.y) * 34.0) * uNeon.x;
  // a ball's own glow on the glass
  for (int i = 0; i < 2; i++) {
    vec3 q = uBallP[i].xyz - vPos;
    c += uBallC[i] * uBallP[i].w * 0.2 / (1.0 + dot(q, q) * 420.0);
  }
  c += sunOn(vPos, N, R, 0.95, 0.85);
  o = vec4(tone(c), a);
}`;

// ---- the board: dark glass, the rings' light on it ------------------------------------------------
export const FS_BOARD = `${HEAD}${COMMON}${BOARDLIB}
uniform vec2 uBoardSize;
in vec3 vPos; in vec3 vLoc; in vec3 vN;
out vec4 o;
void main() {
  vec3 bp = boardCoords(vLoc);
  vec3 c = vec3(0.022, 0.018, 0.075);
  for (int i = 0; i < 7; i++) {
    float hd = length(bp.xy - uHole[i].xy) - uHole[i].z;
    if (hd < 0.0) discard;
    vec2 rd = bp.xy - uRing[i].xy;
    float g = (1.0 + 2.2 * uGlow[i]) * uNeon.x;
    float dw = i == 0 && rd.y > 0.0 ? abs(abs(rd.x) - uRing[i].z) : abs(length(rd) - uRing[i].z);
    c += uRC[i] * (0.34 * exp(-dw * 62.0) + 0.095 * exp(-dw * 15.0)) * g;
    c += uRC[i] * (0.5 * exp(-hd * 170.0) + 0.1 * exp(-hd * 40.0)) * g * 0.7;
  }
  vec3 N = normalize(vN), V = normalize(uEye - vPos), R = reflect(-V, N);
  c += env(R) * (0.05 + 0.8 * pow(1.0 - max(dot(N, V), 0.0), 5.0)) * 0.8;
  float e = uBoardSize.x - abs(bp.x);
  c += (bp.x < 0.0 ? MAG : CYAN) * (0.2 * exp(-e * 46.0) + 0.05 * exp(-e * 10.0)) * uNeon.x;
  c += sunOn(vPos, N, R, 0.8, 0.7);
  o = vec4(tone(c), 0.8);
}`;

// ---- everything solid -------------------------------------------------------------------------------
export const FS_MACH = `${HEAD}${COMMON}${BOARDLIB}
uniform sampler2D uNumTex;
uniform sampler2D uFaceTex;
uniform sampler2D uNearTex;
uniform sampler2D uLabelTex;
uniform sampler2D uDispTex;
uniform float uDuo;        // 0 one iPad, 1 two (numbers on the cups' floors), 2 two, the low view (its small far cups and wide rings: on the walls)
uniform vec3 uNumK;        // the numbers: 1 the sun's (doubled), the flare as they change, how gold
uniform vec4 uHood;        // the sign's face: x0, z0, width, height
uniform vec4 uWinScore;
uniform vec4 uWinBalls;
uniform float uDig[5];     // the score's digits (uDigN of them) and, last, the balls
uniform int uDigN;
uniform float uHoodFlash;
uniform vec2 uNearX;
uniform vec4 uNearA;
uniform vec4 uNearB;
uniform float uHoleDepth;
uniform float uBulbN;
uniform vec4 uBtnPlay;
uniform vec4 uBtnLeave;
uniform vec4 uBtnDisp;
uniform vec4 uFrontK;      // PLAY AGAIN's light, the window's, locked, the front's own light
in vec3 vPos; in vec3 vLoc; in vec3 vN; in vec2 vUV; flat in vec2 vEx;
out vec4 o;
float nearRow(float y) { return y <= uNearA.w ? uNearA.x + (uNearA.y - uNearA.x) * y / uNearA.w : uNearA.y + (uNearA.z - uNearA.y) * (y - uNearA.w) / (uNearB.x - uNearA.w); }
const int SEGS[11] = int[11](63, 6, 91, 79, 102, 109, 125, 7, 127, 111, 0);
const vec2 SA[7] = vec2[7](vec2(0.1, 0.95), vec2(0.5, 0.92), vec2(0.5, 0.47), vec2(0.1, 0.05), vec2(0.05, 0.47), vec2(0.05, 0.92), vec2(0.1, 0.5));
const vec2 SB[7] = vec2[7](vec2(0.46, 0.95), vec2(0.5, 0.53), vec2(0.5, 0.08), vec2(0.46, 0.05), vec2(0.05, 0.08), vec2(0.05, 0.53), vec2(0.46, 0.5));
float segD(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)); }
// seven-segment digits in a window of the sign (as view.js): x the tube, y its glow, z the unlit ghost
vec3 digitsIn(vec2 fuv, vec4 win, int n, int first, vec2 sizeM) {
  vec2 m = (fuv - win.xy) * sizeM;
  float ww = (win.z - win.x) * sizeM.x, wh = (win.w - win.y) * sizeM.y, aa = fwidth(m.x);
  if (m.x < 0.0 || m.y < 0.0 || m.x > ww || m.y > wh) return vec3(0.0);
  float pitch = ww / float(n), dh = min(wh * 0.8, pitch * 1.6), dw = dh * 0.55, cell = floor(m.x / pitch);
  vec2 p = vec2(((m.x - (cell + 0.5) * pitch) / dw + 0.5) * 0.55, 0.5 - (m.y - wh * 0.5) / dh);
  p.x -= (p.y - 0.5) * 0.09;
  aa = aa / dw * 0.66 + 0.004; // measured before the cells cut it up
  int sg = SEGS[clamp(int(uDig[first + int(cell)] + 0.5), 0, 10)];
  float dl = 9.0, da = 9.0;
  for (int s = 0; s < 7; s++) {
    float d = segD(p, SA[s], SB[s]);
    da = min(da, d);
    if (((sg >> s) & 1) == 1) dl = min(dl, d);
  }
  const float w = 0.05;
  return vec3(1.0 - smoothstep(w - aa, w + aa, dl), exp(-max(dl - w, 0.0) * 15.0) * 0.6 + exp(-max(dl - w, 0.0) * 4.5) * 0.12, 1.0 - smoothstep(w - aa, w + aa, da));
}
// a pocket's number; for the sun the doubled one, in the sun's gold
// (gx, gy: how fast uv runs on the screen, so its square's edge picks no wrong mip)
vec3 number(vec2 uv, vec2 gx, vec2 gy, vec3 rc, float row, float flash) {
  const vec2 half1 = vec2(0.5, 1.0 / 6.0);
  vec2 t = textureGrad(uNumTex, vec2((uv.x + uNumK.x) * 0.5, uv.y), gx * half1, gy * half1).rg;
  vec3 hot = mix(row > 4.5 ? WHITE : rc, vec3(1.0, 0.74, 0.2), uNumK.z), halo = mix(row > 4.5 ? MAG : rc, vec3(1.0, 0.42, 0.06), uNumK.z);
  flash += uNumK.y * 1.6;
  vec2 q = abs(vec2(uv.x, fract(uv.y * 6.0)) - 0.5);
  t.y *= smoothstep(0.5, 0.34, max(q.x, q.y)); // no edge to the glow's square
  return mix(hot, vec3(1.0), 0.5 - 0.14 * uNumK.z) * t.x * (1.05 + flash) + halo * t.y * (0.55 + 0.2 * uNumK.z + 0.6 * flash);
}
void main() {
  int mat = int(vEx.x + 0.5);
  float param = vEx.y;
  vec3 L = vLoc, N = normalize(vN), V = normalize(uEye - vPos);
  if (dot(N, V) < 0.0) N = -N;
  vec3 R = reflect(-V, N);
  float nv = max(dot(N, V), 0.0), fres = 0.05 + 0.95 * pow(1.0 - nv, 5.0);
  float lift = N.z * 0.5 + 0.5;
  // black gloss: near black, a breath of violet from above, the sky in it at a glancing eye
  vec3 base = mix(vec3(0.016, 0.012, 0.045), vec3(0.055, 0.044, 0.135), lift);
  float gloss = 1.0, matte = 0.62, railK = 1.0;
  vec3 e = vec3(0.0), bp = boardCoords(L), bx = dFdx(bp), by = dFdy(bp);

  if (mat == ${MAT.CLASSIC}) {
    e = texture(uNearTex, vec2(L.x * uNearX.x + uNearX.y, (nearRow(L.y) - uNearB.y) / uNearB.z)).rgb * uNeon.x;
    if (L.z < 0.02) { base *= 0.3; gloss = 0.4; railK = 0.0; }
  } else if (mat == ${MAT.RED} || mat == ${MAT.FRONT}) {
    base = vec3(0.022, 0.014, 0.062) + vec3(0.03, 0.02, 0.09) * smoothstep(-1.3, 0.0, L.z);
    if (mat == ${MAT.FRONT}) base += (MAG * exp(-(L.x + 0.62) * 7.0) + CYAN * exp((L.x - 0.62) * 7.0)) * 0.12 * uNeon.x;
  } else if (mat == ${MAT.RING}) {
    float hh = bp.z;
    int ri = int(param + 0.5);
    if (ri < 7) {
      vec4 rg = uRing[ri];
      vec3 rc = uRC[ri];
      float g = uGlow[ri];
      vec2 rd = bp.xy - rg.xy;
      float up = clamp(hh / 0.068, 0.0, 1.0);
      base = vec3(0.012, 0.009, 0.04);
      gloss = 0.7;
      e = rc * (0.05 + 0.07 * up + 0.5 * pow(up, 7.0) + 0.08 * exp(-hh * 90.0)) * (1.0 + 2.4 * g) * uNeon.x;
      if (uDuo < 0.5 || (uDuo > 1.5 && (ri < 2 || ri > 4))) {
        float ang = atan(rd.y, rd.x), radial = dot(normalize(vec2(dot(vN, uBU), dot(vN, uBV)) + 1e-6), rd / (length(rd) + 1e-5)), nz = abs(dot(N, uBN));
        float hs = (rg.w > 4.5 ? 0.125 : 0.11) / (2.0 * rg.z), hn = (hh - 0.004) / 0.057, t = -1.0;
        if (radial > 0.75 && nz < 0.6) t = (ang + 1.5707963) / (2.0 * hs) + 0.5;
        else if (radial < -0.75 && ri >= 2 && ri < 5 && nz < 0.6) t = 0.5 - (ang - 1.5707963) / (2.0 * hs);
        if (t > 0.0 && t < 1.0 && hn > 0.0 && hn < 1.0) {
          vec2 tg = vec2(-rd.y, rd.x) / (dot(rd, rd) * 2.0 * hs);
          e += number(vec2(t, (rg.w + 1.0 - hn) / 6.0), vec2(dot(bx.xy, tg), bx.z / 0.057), vec2(dot(by.xy, tg), by.z / 0.057), rc, rg.w, g) * uNeon.x;
        }
      }
    } else {
      // the board's side walls, lit from the tube along their top
      vec3 wc = abs(L.x) < uRail.x ? VIO : L.x < 0.0 ? MAG : CYAN;
      e = wc * (0.03 + 0.2 * exp(-max(0.12 - hh, 0.0) * 34.0)) * uNeon.x;
    }
  } else if (mat == ${MAT.TRIM}) {
    int ri = int(param + 0.5);
    float g = uGlow[ri];
    base = vec3(0.0); gloss = 0.0; matte = 0.0;
    e = mix(uRC[ri], ri > 4 ? WHITE : vec3(1.0), (ri > 4 ? 0.8 : 0.34) + (ri > 4 ? 0.2 : 0.45) * nv + 0.3 * g) * (0.98 + 1.1 * g) * uNeon.x;
  } else if (mat == ${MAT.THROAT}) {
    int ri = int(param + 0.5);
    vec3 rc = uRC[ri];
    float dep = clamp(-bp.z, 0.0, 0.3), t = clamp(dep / uHoleDepth, 0.0, 1.0), g = uGlow[ri];
    base = vec3(0.004, 0.003, 0.016);
    gloss = 0.3; matte = 1.1; railK = 0.0;
    e = rc * (0.75 * exp(-dep * 60.0) + 0.2 * exp(-dep * 14.0)) * uNeon.x + rc * g * (1.6 * exp(-dep * 16.0) + 0.25);
    if (uDuo > 0.5) {
      bool here = uDuo < 1.5 || (ri > 1 && ri < 5);
      float floorK = smoothstep(0.9, 0.98, t) * smoothstep(0.6, 0.9, abs(dot(N, uBN)));
      float Rh = uHole[ri].z;
      // the number sits in the part of the floor the near wall leaves in view (view.js)
      vec3 ev = boardCoords(uEye) - bp;
      vec2 hid = ev.xy * (0.068 + uHoleDepth) / max(ev.z, 0.05);
      float nh = min(min(Rh < 0.06 ? 1.4 * Rh : 1.7 * Rh, 0.115) * 1.14 / 1.73, 0.92 * max(2.0 * Rh - length(hid), 0.02)) * 1.12;
      vec2 st = (bp.xy - (uHole[ri].xy - 0.5 * hid)) / vec2(nh * 1.73, nh) + 0.5;
      e += rc * floorK * 0.07 * uNeon.x;
      if (here && st.x > 0.03 && st.x < 0.97 && st.y > 0.02 && st.y < 0.98) e += number(vec2(st.x, (uRing[ri].w + 1.0 - st.y) / 6.0), bx.xy / vec2(nh * 1.73, nh), by.xy / vec2(nh * 1.73, nh), rc, uRing[ri].w, g) * floorK * uNeon.x;
    }
  } else if (mat == ${MAT.STEEL}) {
    if (param < 0.5) { base = vec3(0.07, 0.066, 0.13); fres = max(fres, 0.35); }
    else if (param < 1.5) base = vec3(0.018, 0.015, 0.045);
    else if (param < 2.5) base = vec3(0.012, 0.01, 0.03);
    else { base = vec3(0.13, 0.12, 0.24); fres = max(fres, 0.3); }
  } else if (mat == ${MAT.WORN}) {
    base = vec3(0.036, 0.029, 0.094); fres = max(fres, 0.1);
  } else if (mat == ${MAT.HOOD}) {
    vec2 fuv = vec2((L.x - uHood.x) / uHood.z, 1.0 - (L.z - uHood.y) / uHood.w);
    base = vec3(0.0);
    gloss = 0.35; matte = 0.3; railK = 0.0;
    e = texture(uFaceTex, fuv).rgb * (0.6 + 0.4 * uNeon.x) * (1.0 + 0.45 * uHoodFlash);
    vec3 a = digitsIn(fuv, uWinScore, uDigN, 0, uHood.zw), b = digitsIn(fuv, uWinBalls, 1, 4, uHood.zw);
    float k = 1.0 + 0.6 * uHoodFlash;
    e += (mix(CYAN, vec3(1.0), 0.4) * a.x + CYAN * a.y + CYAN * 0.05 * a.z) * k + (mix(MAG, vec3(1.0), 0.4) * b.x + MAG * b.y + MAG * 0.05 * b.z) * k;
  } else if (mat == ${MAT.BULB}) {
    float p = param * uBulbN, d = mod(p - uNeon.z, 6.0) / 6.0;
    float on = 0.22 + 0.9 * smoothstep(0.5, 0.36, d) * uNeon.w;
    base = vec3(0.0); matte = 0.1; gloss = 0.2; railK = 0.0;
    vec3 bc = mod(floor(p + 0.5), 2.0) < 0.5 ? CYAN : MAG;
    e = mix(bc, vec3(1.0), 0.55 * nv * min(on, 1.0)) * on * 1.15;
  } else if (mat == ${MAT.DISPLAY}) {
    base = vec3(0.0); matte = 0.2; gloss = 0.4;
    e = texture(uDispTex, vec2(vUV.x, 1.0 - vUV.y)).rgb * uFrontK.y;
  } else if (mat == ${MAT.BUTTON}) {
    int which = int(param + 0.5);
    vec4 br = which == 1 ? uBtnPlay : which == 2 ? uBtnLeave : uBtnDisp;
    vec2 buv = clamp(vec2((L.x - br.x) / (br.y - br.x), (br.w - L.z) / (br.w - br.z)), 0.0, 1.0);
    float lab = step(0.8, abs(N.y)) * texture(uLabelTex, vec2(buv.x, (buv.y + float(which - 1)) / ${LABEL_ROWS.toFixed(1)})).r;
    float mid = 1.0 - smoothstep(0.1, 0.8, length((buv - 0.5) * vec2(1.0, 1.6))), lk = 1.0 - 0.6 * uFrontK.z;
    base = vec3(0.03, 0.022, 0.085);
    matte = 0.3;
    if (which == 1) e = mix(CYAN * (0.42 + 0.5 * mid) * min(uFrontK.x, 1.7), vec3(0.01, 0.02, 0.07), lab * 0.94) * lk;
    else if (which == 2) e = (VIO * (0.12 + 0.1 * mid) + mix(VIO, vec3(1.0), 0.6) * lab) * lk;
    else e = mix(MAG, vec3(1.0), 0.45) * lab * 0.95;
  } else if (mat == ${MAT.PLASTIC}) {
    e = MAG * (0.42 + 0.4 * pow(1.0 - nv, 2.0)) + vec3(1.0, 0.8, 0.95) * pow(max(dot(R, normalize(vec3(-0.35, -0.3, 0.9))), 0.0), 30.0) * 0.9;
    base = vec3(0.0);
  } else if (mat == ${MAT.LAMP}) {
    base = vec3(0.0); gloss = 0.0;
    e = mix(VIO, vec3(1.0), 0.45) * 0.95 * uNeon.x;
  } else {
    // the trough's bed, and what is dark in Classic too
    base = mat == ${MAT.WOOD} ? vec3(0.02, 0.015, 0.06) : vec3(0.008, 0.006, 0.022);
    if (mat == ${MAT.WOOD}) { e = VIO * 0.07 * uNeon.x; matte = 1.0; }
    gloss = mat == ${MAT.WOOD} ? 0.8 : 0.3; railK = 0.4;
  }
  vec3 c = base * (0.75 + 0.5 * uFrontK.w) + env(R) * fres * gloss + e;
  if (railK > 0.0) c += railsOn(vPos) * railK * (0.3 + 0.7 * lift) * 0.8 * uNeon.x;
  c += sunOn(vPos, N, R, matte, gloss * 0.8);
  o = vec4(tone(c), 1.0);
}`;

// ---- the balls ---------------------------------------------------------------------------------------
export const VS_BALL = `${HEAD}
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
uniform mat4 uVP;
uniform mat4 uModel;
uniform float uFlip; // -1: mirrored in the glass
out vec3 vPos; out vec3 vN; out vec3 vObj;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vPos = w.xyz; vN = mat3(uModel) * aNrm; vObj = aNrm;
  w.z *= uFlip;
  gl_Position = uVP * w;
}`;
export const FS_BALL = `${HEAD}${COMMON}${MOON_GLSL}${SUN_GLSL}
uniform int uKind;
uniform vec3 uGlowC;
uniform float uFade;
uniform float uFlip;
uniform float uBoil;
in vec3 vPos; in vec3 vN; in vec3 vObj;
out vec4 o;
void main() {
  vec3 n = normalize(vObj), N = normalize(vN), eye = vec3(uEye.xy, uEye.z * uFlip), V = normalize(eye - vPos);
  float nv = clamp(dot(N, V), 0.0, 1.0);
  if (uKind == ${SUN}) { o = vec4(min(sunSurface(n, nv, uBoil), 1.0) * uFade, 1.0); return; }
  float px = length(fwidth(n)), h;
  vec3 emit;
  vec3 alb = moonSurface(n, px, uKind, h, emit);
  // the height as slope
  vec3 dx = dFdx(vPos), dy = dFdy(vPos), r1 = cross(dy, N), r2 = cross(N, dx);
  float det = dot(dx, r1);
  vec3 gr = (r1 * dFdx(h) + r2 * dFdy(h)) / (abs(det) < 1e-12 ? 1e-12 : det);
  vec3 B = normalize(N - 0.0032 * (gr - N * dot(N, gr)));
  float day = smoothstep(-0.18, 0.75, dot(B, normalize(vec3(-0.5, -0.42, 0.76))));
  vec3 c = alb * (vec3(0.17, 0.15, 0.27) + vec3(1.02, 1.0, 0.97) * day);
  c += alb * (MAG * max(-B.x, 0.0) + CYAN * max(B.x, 0.0)) * 0.2 * (1.0 - day * 0.6);
  c += emit * (1.0 - 0.45 * day);
  if (uKind == 3) c = mix(c, vec3(1.0, 0.66, 0.26) * (0.35 + 0.8 * day), 0.2 + 0.5 * pow(1.0 - nv, 1.4)); // thick air
  c += uGlowC * pow(1.0 - nv, 2.6) * (0.42 + 0.4 * day);
  if (uSun.w > 0.0) {
    vec3 d = uSun.xyz - vPos;
    float l2 = dot(d, d);
    c += alb * SUNC * 2.0 * uSun.w * max(dot(B, d * inversesqrt(l2)) + 0.12, 0.0) / (1.0 + l2 * 60.0);
  }
  o = vec4(tone(c) * uFade, 1.0);
}`;

// ---- light only: squares -------------------------------------------------------------------------------
export const VS_FACE = `${HEAD}
uniform mat4 uVP;
uniform vec3 uEye;
uniform vec4 uC;    // the middle, half the square's side
uniform vec4 uBx;   // the square's own axes; .w: nearer the eye by this for the depth test
uniform vec4 uBy;
out vec2 vQ;
void main() {
  vec2 q = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  vQ = q;
  vec3 P = uC.xyz + (uBx.xyz * q.x + uBy.xyz * q.y) * uC.w;
  gl_Position = uVP * vec4(P, 1.0);
  vec4 b = uVP * vec4(P + normalize(uEye - P) * uBx.w, 1.0);
  gl_Position.z = b.z / b.w * gl_Position.w;
}`;
export const FS_CORONA = `${HEAD}${NOISE}${SUN_GLSL}
uniform vec4 uP;   // half side in radii, clock, strength, 1: plain (its picture in the glass)
in vec2 vQ;
out vec4 o;
void main() {
  vec2 q = vQ * uP.x;
  float d = length(q);
  if (d > uP.x) discard;
  vec3 c;
  if (uP.w > 0.5) { float e = max(d - 1.0, 0.0); c = vec3(1.0, 0.45, 0.12) * (0.55 * exp(-e * 2.4) + 0.2 * exp(-e * 0.8)) * smoothstep(0.8, 1.0, d); }
  else c = corona(q, uP.y);
  o = vec4(c * uP.z * smoothstep(uP.x, uP.x * 0.72, d), 0.0);
}`;
// a drop's light: a ring that opens on the board, and for a 100 and for the sun a burst that faces the eye
export const FS_FX = `${HEAD}
uniform vec3 uP;   // kind (0 ring, 1 burst, 2 the sun's), age 0..1, seed
uniform vec3 uA;
uniform vec3 uB;
in vec2 vQ;
out vec4 o;
float h1(float n) { return fract(sin(n * 127.1 + uP.z * 31.7) * 43758.5453); }
void main() {
  float d = length(vQ), e = uP.y, a = atan(vQ.y, vQ.x);
  if (d > 1.0) discard;
  vec3 c = vec3(0.0);
  float open = 1.0 - pow(1.0 - e, 3.0), fade = (1.0 - e) * (1.0 - e) * smoothstep(-0.05, 0.12, e);
  if (uP.x < 0.5) {
    float r = 0.3 + 0.62 * open, w = (d - r) / (0.035 + 0.05 * e);
    c = mix(uA, vec3(1.0), 0.45) * exp(-w * w) * fade * 1.5 + uA * exp(-abs(d - r) * 9.0) * fade * 0.55;
    c += uA * exp(-d * d * 16.0) * pow(1.0 - e, 5.0) * 1.4;
  } else {
    bool nova = uP.x > 1.5;
    float r = 0.1 + 0.82 * open, w = (d - r) / (0.02 + 0.05 * e);
    c = mix(uA, vec3(1.0), 0.5) * exp(-w * w) * fade * 1.3;
    float r2 = 0.05 + 0.55 * open, w2 = (d - r2) / (0.03 + 0.05 * e);
    c += uB * exp(-w2 * w2) * fade * 0.9;
    // streamers, each its own length
    float n = nova ? 46.0 : 30.0, k = (a / 6.2831853 + 0.5) * n, id = floor(k), f = abs(fract(k) - 0.5) * 2.0;
    float len = (0.35 + 0.65 * h1(id)) * max(open, 0.02), wd = 0.5 * (1.0 - smoothstep(0.0, len, d));
    float st = (1.0 - smoothstep(0.0, max(wd, 0.02), f)) * (1.0 - smoothstep(len * 0.3, len, d)) * smoothstep(0.02, 0.1, d);
    c += mix(uA, uB, h1(id + 9.0)) * st * fade * (nova ? 1.5 : 1.15);
    // sparks thrown out ahead of them
    for (int i = 0; i < (nova ? 26 : 16); i++) {
      float s = float(i), t = h1(s + 3.0) * 6.2831853, sp = 0.45 + 0.52 * h1(s + 17.0);
      vec2 q = vQ - vec2(cos(t), sin(t)) * sp * open;
      c += mix(vec3(1.0), h1(s) > 0.5 ? uA : uB, 0.45) * exp(-dot(q, q) * 5200.0) * (1.0 - e) * (0.6 + 0.4 * sin(e * 40.0 + s));
    }
    c += (nova ? vec3(1.0, 0.8, 0.5) : vec3(1.0, 0.9, 1.0)) * exp(-d * d * (nova ? 10.0 : 22.0)) * pow(1.0 - e, 5.0) * (nova ? 1.25 : 1.1);
  }
  o = vec4(c * (1.0 - smoothstep(0.86, 1.0, d)), 0.0);
}`;

// ---- neon tubes, and the light round them -------------------------------------------------------------
export const VS_TUBE = `${HEAD}
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=3) in vec2 aEx;  // colour, brightness
uniform mat4 uVP;
uniform vec3 uEye;
uniform vec3 uPal[${PALETTE.length}];
out vec3 vC; out vec3 vN; out vec3 vV;
void main() {
  vC = uPal[int(aEx.x + 0.5)] * aEx.y;
  vN = aNrm; vV = uEye - aPos;
  gl_Position = uVP * vec4(aPos, 1.0);
}`;
export const FS_TUBE = `${HEAD}
uniform float uK;
in vec3 vC; in vec3 vN; in vec3 vV;
out vec4 o;
void main() {
  float nv = abs(dot(normalize(vN), normalize(vV)));
  o = vec4(mix(vC, vec3(1.0), 0.72 * smoothstep(0.35, 0.95, nv)) * mix(0.35, 1.0, uK), 1.0);
}`;
// A strip that faces the eye. aNrm: the way it runs; aUV: side -1..1, age 0..1; aEx: colour, half width.
export const VS_STRIP = `${HEAD}
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec2 aUV;
layout(location=3) in vec2 aEx;
uniform mat4 uVP;
uniform vec3 uEye;
uniform vec3 uPal[${PALETTE.length}];
uniform float uBias;
out vec3 vC; out vec2 vS; out vec3 vW;
void main() {
  vec3 V = normalize(uEye - aPos), s = cross(aNrm, V);
  vec3 P = aPos + s * inversesqrt(max(dot(s, s), 1e-6)) * aUV.x * aEx.y;
  vC = uPal[int(aEx.x + 0.5)]; vS = aUV; vW = aPos;
  gl_Position = uVP * vec4(P, 1.0);
  vec4 b = uVP * vec4(P + V * uBias, 1.0);
  gl_Position.z = b.z / b.w * gl_Position.w;
}`;
export const FS_STRIP = `${HEAD}
uniform float uK;
in vec3 vC; in vec2 vS;
out vec4 o;
void main() {
  float x = abs(vS.x), k = 1.0 - x;
  o = vec4(vC * (0.42 * exp(-x * x * 26.0) + 0.26 * k * k * k) * uK, 0.0);
}`;
export const FS_TRAIL = `${HEAD}${NOISE}
uniform vec3 uCol;
uniform vec3 uP;   // 1: fire, the clock, strength
in vec2 vS; in vec3 vW;
out vec4 o;
void main() {
  float x = abs(vS.x), age = vS.y;
  if (uP.x < 0.5) {
    float q = x / (1.0 - 0.75 * age), a = (1.0 - age) * (1.0 - age);
    o = vec4((uCol * (0.6 * exp(-q * q * 3.2) + 0.55 * exp(-q * q * 26.0)) + vec3(0.35) * exp(-q * q * 60.0)) * a * uP.z * (1.0 - smoothstep(0.75, 1.0, x)), 0.0);
    return;
  }
  // fire: it streams back from the ball, breaks into tongues and reddens
  float y = vW.y + vW.z, T = uP.y;
  float n1 = mNoise(vec3(vS.x * 2.4 + 3.0, y * 12.0 + T * 4.0, T * 1.7)), n2 = mNoise(vec3(vS.x * 5.5, y * 27.0 + T * 9.0, T * 3.1));
  float n = n1 * 0.62 + n2 * 0.38, w = mix(0.8, 0.3, age);
  float body = 1.0 - smoothstep(0.1, 1.0, abs(vS.x + (n1 - 0.5) * 1.1 * age) / w);
  float heat = body * (1.35 - age * 0.75) * (0.4 + 1.1 * n) - age * 0.34;
  vec3 c = vec3(0.92, 0.13, 0.01) * smoothstep(0.03, 0.42, heat) + vec3(0.2, 0.42, 0.04) * smoothstep(0.26, 0.72, heat) + vec3(0.0, 0.34, 0.42) * smoothstep(0.66, 1.1, heat);
  o = vec4(c * (1.0 - smoothstep(0.75, 1.0, x)) * (1.0 - age * age) * uP.z, 0.0);
}`;
// the rings' bloom, on the machine's own halo sheets
export const FS_HALO = `${HEAD}
uniform vec4 uRing[7];
uniform vec3 uRC[7];
uniform float uGlow[7];
uniform vec4 uNeon;
in vec2 vUV; flat in vec2 vEx;
out vec4 o;
void main() {
  int i = int(vEx.x + 0.5);
  float R = uRing[i].z - 0.0024, r = length(vUV), d = abs(r - R);
  if (i == 0 && vUV.y > 0.0) d = length(vec2(abs(vUV.x) - R, vUV.y * 2.2));
  float edge = 1.0 - smoothstep(0.6, 1.0, max(abs(vUV.x), abs(vUV.y)) / vEx.y);
  float g = uGlow[i];
  float k = 0.34 * exp(-d * d * 9000.0) + 0.17 * exp(-d * 58.0) + g * (0.5 * exp(-d * 34.0) + 0.16 * exp(-d * 11.0)) + (r < R && i != 0 ? g * 0.22 : 0.0);
  o = vec4((i > 4 ? mix(uRC[i], ${g3(HUNDRED_HALO)}, 0.75) : uRC[i]) * k * edge * uNeon.x, 0.0);
}`;
export const FS_NET = `${HEAD}
uniform vec3 uEye;
in vec3 vPos; in vec3 vN; in vec2 vUV;
out vec4 o;
void main() {
  vec2 q = mat2(0.7071, -0.7071, 0.7071, 0.7071) * vUV / 0.05, f = abs(fract(q + 0.5) - 0.5);
  float d = min(f.x, f.y), aa = max(fwidth(q.x), fwidth(q.y));
  float cov = mix(1.0 - smoothstep(0.024 - aa * 0.7, 0.024 + aa * 0.7, d), 0.06, smoothstep(0.2, 0.6, aa));
  float ndv = abs(dot(normalize(vN), normalize(uEye - vPos)));
  cov *= mix(0.1, 1.0, smoothstep(0.12, 0.6, 1.0 - ndv)) * mix(0.5, 1.0, smoothstep(0.02, 0.2, ndv));
  o = vec4(vec3(0.11, 0.11, 0.275) * cov, 0.0);
}`;
