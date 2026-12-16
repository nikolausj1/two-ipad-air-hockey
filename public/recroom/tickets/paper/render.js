// WebGL2 drawing of the paper simulation (sim.js), hand-written, no library.
// See docs/rec-room/CONTRACT.md section 34.3.
//
//   const r = createPaperRenderer(canvas, sim, { paper: 'buff' });
//   r.resize(cssW, cssH, dpr);
//   r.render({ eye: [x,y,z], target: [x,y,z], fov: 30, floor: 'carpet' | 'edge' });
//   const ray = r.pickRay(clientX, clientY);   // { o, d } in world space, for sim.grab
//   r.setPaper('pink');  r.dispose();
//
// One draw call for the paper (positions and normals streamed each frame, the render mesh of
// sim.fillMesh), two sided: the printed face one way, plain stock with faint show-through the
// other; each ticket's own serial is laid out in the shader from a digit strip. A key light with
// a real shadow map (soft PCF; the pleats shadow each other, the floor and the cabinet) and a
// second map from straight above that gives the pile its occlusion. Paper is lit as a thin
// diffuse sheet with a little sheen and light that comes through it.

import { paintTicketAtlas, paintDigits, SERIAL_BOX } from './texture.js';

// ----- small matrix helpers (column-major, like GL) -----
function mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
  return o;
}
function perspective(fovy, aspect, n, f) {
  const t = 1 / Math.tan(fovy / 2);
  const o = new Float32Array(16);
  o[0] = t / aspect; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = (2 * f * n) / (n - f);
  return o;
}
function ortho(l, r, b, t, n, f) {
  const o = new Float32Array(16);
  o[0] = 2 / (r - l); o[5] = 2 / (t - b); o[10] = -2 / (f - n);
  o[12] = -(r + l) / (r - l); o[13] = -(t + b) / (t - b); o[14] = -(f + n) / (f - n); o[15] = 1;
  return o;
}
function sub3(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function cross3(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function dot3(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function norm3(a) { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
function lookAt(eye, target, up) {
  const f = norm3(sub3(target, eye));
  const s = norm3(cross3(f, up));
  const u = cross3(s, f);
  const o = new Float32Array(16);
  o[0] = s[0]; o[4] = s[1]; o[8] = s[2];
  o[1] = u[0]; o[5] = u[1]; o[9] = u[2];
  o[2] = -f[0]; o[6] = -f[1]; o[10] = -f[2];
  o[12] = -dot3(s, eye); o[13] = -dot3(u, eye); o[14] = dot3(f, eye); o[15] = 1;
  return o;
}
function invert(m) {
  const inv = new Float32Array(16);
  const a = m;
  inv[0] = a[5] * a[10] * a[15] - a[5] * a[11] * a[14] - a[9] * a[6] * a[15] + a[9] * a[7] * a[14] + a[13] * a[6] * a[11] - a[13] * a[7] * a[10];
  inv[4] = -a[4] * a[10] * a[15] + a[4] * a[11] * a[14] + a[8] * a[6] * a[15] - a[8] * a[7] * a[14] - a[12] * a[6] * a[11] + a[12] * a[7] * a[10];
  inv[8] = a[4] * a[9] * a[15] - a[4] * a[11] * a[13] - a[8] * a[5] * a[15] + a[8] * a[7] * a[13] + a[12] * a[5] * a[11] - a[12] * a[7] * a[9];
  inv[12] = -a[4] * a[9] * a[14] + a[4] * a[10] * a[13] + a[8] * a[5] * a[14] - a[8] * a[6] * a[13] - a[12] * a[5] * a[10] + a[12] * a[6] * a[9];
  inv[1] = -a[1] * a[10] * a[15] + a[1] * a[11] * a[14] + a[9] * a[2] * a[15] - a[9] * a[3] * a[14] - a[13] * a[2] * a[11] + a[13] * a[3] * a[10];
  inv[5] = a[0] * a[10] * a[15] - a[0] * a[11] * a[14] - a[8] * a[2] * a[15] + a[8] * a[3] * a[14] + a[12] * a[2] * a[11] - a[12] * a[3] * a[10];
  inv[9] = -a[0] * a[9] * a[15] + a[0] * a[11] * a[13] + a[8] * a[1] * a[15] - a[8] * a[3] * a[13] - a[12] * a[1] * a[11] + a[12] * a[3] * a[9];
  inv[13] = a[0] * a[9] * a[14] - a[0] * a[10] * a[13] - a[8] * a[1] * a[14] + a[8] * a[2] * a[13] + a[12] * a[1] * a[10] - a[12] * a[2] * a[9];
  inv[2] = a[1] * a[6] * a[15] - a[1] * a[7] * a[14] - a[5] * a[2] * a[15] + a[5] * a[3] * a[14] + a[13] * a[2] * a[7] - a[13] * a[3] * a[6];
  inv[6] = -a[0] * a[6] * a[15] + a[0] * a[7] * a[14] + a[4] * a[2] * a[15] - a[4] * a[3] * a[14] - a[12] * a[2] * a[7] + a[12] * a[3] * a[6];
  inv[10] = a[0] * a[5] * a[15] - a[0] * a[7] * a[13] - a[4] * a[1] * a[15] + a[4] * a[3] * a[13] + a[12] * a[1] * a[7] - a[12] * a[3] * a[5];
  inv[14] = -a[0] * a[5] * a[14] + a[0] * a[6] * a[13] + a[4] * a[1] * a[14] - a[4] * a[2] * a[13] - a[12] * a[1] * a[6] + a[12] * a[2] * a[5];
  inv[3] = -a[1] * a[6] * a[11] + a[1] * a[7] * a[10] + a[5] * a[2] * a[11] - a[5] * a[3] * a[10] - a[9] * a[2] * a[7] + a[9] * a[3] * a[6];
  inv[7] = a[0] * a[6] * a[11] - a[0] * a[7] * a[10] - a[4] * a[2] * a[11] + a[4] * a[3] * a[10] + a[8] * a[2] * a[7] - a[8] * a[3] * a[6];
  inv[11] = -a[0] * a[5] * a[11] + a[0] * a[7] * a[9] + a[4] * a[1] * a[11] - a[4] * a[3] * a[9] - a[8] * a[1] * a[7] + a[8] * a[3] * a[5];
  inv[15] = a[0] * a[5] * a[10] - a[0] * a[6] * a[9] - a[4] * a[1] * a[10] + a[4] * a[2] * a[9] + a[8] * a[1] * a[6] - a[8] * a[2] * a[5];
  let det = a[0] * inv[0] + a[1] * inv[4] + a[2] * inv[8] + a[3] * inv[12];
  det = det ? 1 / det : 0;
  for (let i = 0; i < 16; i++) inv[i] *= det;
  return inv;
}

// ----- GLSL -----
const GLSL_COMMON = `
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y); }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec3 toLin(vec3 c) { return pow(c, vec3(2.2)); }
`;

const LIGHTING = `
precision highp sampler2DShadow;
uniform sampler2DShadow uShadowKey;
uniform sampler2DShadow uShadowSky;
uniform mat4 uLightKey;
uniform mat4 uLightSky;
uniform vec3 uKeyDir;      // toward the key light
uniform vec3 uKeyCol;
uniform vec3 uFillDir;
uniform vec3 uFillCol;
uniform vec3 uSkyCol;
uniform vec3 uGroundCol;
uniform vec2 uShadowRange; // key range, sky range (world metres across the depth)
uniform vec2 uShadowTexel; // key texel, sky texel (world metres)
uniform vec2 uShadowSize;
uniform float uSoft;       // key shadow softness (world metres)
uniform float uAoRadius;   // occlusion radius (world metres)

const vec2 VOGEL[16] = vec2[16](
  vec2(0.176777, 0.0), vec2(-0.225772, 0.206785), vec2(0.0346, -0.393), vec2(0.265, 0.352),
  vec2(-0.5, -0.0865), vec2(0.4786, -0.3207), vec2(-0.2147, 0.5666), vec2(-0.2538, -0.5588),
  vec2(0.6228, 0.2397), vec2(-0.6525, 0.2912), vec2(0.3064, -0.6573), vec2(0.0794, 0.7455),
  vec2(-0.7266, -0.3925), vec2(0.8, -0.1573), vec2(-0.1944, -0.8203), vec2(0.4637, 0.7283));

float keySpot(vec3 p) { return mix(0.5, 1.0, smoothstep(0.7, 0.06, length(p - vec3(0.0, -0.1, 0.12)))); }

float shadowAt(sampler2DShadow tex, mat4 lm, vec3 pos, vec3 nrm, vec3 ldir, float range, float texel, float size, float radius, float bias, int taps) {
  float ndl = clamp(dot(nrm, ldir), 0.0, 1.0);
  vec3 p = pos + nrm * (0.00045 + 0.0007 * (1.0 - ndl));
  vec4 lc = lm * vec4(p, 1.0);
  vec3 sc = lc.xyz * 0.5 + 0.5;
  if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0) return 1.0;
  float ref = sc.z - bias / range;
  float ang = ign(gl_FragCoord.xy) * 6.2831853;
  float cs = cos(ang), sn = sin(ang);
  float rt = radius / texel / size;
  float sum = 0.0;
  for (int i = 0; i < taps; i++) {
    vec2 o = VOGEL[i];
    o = vec2(o.x * cs - o.y * sn, o.x * sn + o.y * cs) * rt * 2.0;
    sum += texture(tex, vec3(sc.xy + o, ref));
  }
  return sum / float(taps);
}
`;

const VS_DEPTH = `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec3 aPos;
uniform mat4 uVP;
void main() { gl_Position = uVP * vec4(aPos, 1.0); }
`;
const FS_DEPTH = `#version 300 es
precision highp float;
precision highp int;
out vec4 o;
void main() { o = vec4(1.0); }
`;

const VS_PAPER = `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=3) in float aPaper; // which paper colour this ticket is (0 when the sim does not say)
uniform mat4 uVP;
uniform int uV; uniform int uC; uniform float uR;
out vec3 vPos; out vec3 vN; out vec2 vUV; flat out int vTicket; flat out int vPaper;
void main() {
  int id = gl_VertexID;
  int k = id / uV;
  int loc = id - k * uV;
  int lr = loc / uC;
  int c = loc - lr * uC;
  vUV = vec2(float(c) / float(uC - 1), 1.0 - float(lr) / uR);
  vTicket = k;
  vPaper = int(aPaper + 0.5);
  vPos = aPos; vN = aNrm;
  gl_Position = uVP * vec4(aPos, 1.0);
}
`;

const FS_PAPER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;
${GLSL_COMMON}
${LIGHTING}
uniform sampler2DArray uTex;
uniform sampler2D uDigits;
uniform vec3 uEye;
uniform vec3 uSerialCol[8];
uniform vec4 uSerialBox; // u0 v0 u1 v1
uniform float uFloorY;
uniform float uA2C;
in vec3 vPos; in vec3 vN; in vec2 vUV; flat in int vTicket; flat in int vPaper;
out vec4 fragColor;
void main() {
  bool front = gl_FrontFacing;
  vec2 uv = vUV;
  vec4 face = texture(uTex, vec3(uv, float(vPaper * 2)));
  vec4 back = texture(uTex, vec3(uv, float(vPaper * 2 + 1)));
  float alpha = face.a;
  if (alpha < (uA2C > 0.5 ? 0.02 : 0.5)) discard;
  vec3 albedo;
  if (front) {
    albedo = toLin(face.rgb);
    // this ticket's own serial: six digits, red, left to right along the bottom stub
    if (uv.x > uSerialBox.x && uv.x < uSerialBox.z && uv.y > uSerialBox.y && uv.y < uSerialBox.w) {
      float t = (uv.x - uSerialBox.x) / (uSerialBox.z - uSerialBox.x) * 6.0;
      float di = floor(t);
      float n = float(104200 + vTicket + 1);
      float dig = floor(mod(floor(n / pow(10.0, 5.0 - di) + 0.001), 10.0));
      vec2 cell = vec2(fract(t), (uv.y - uSerialBox.y) / (uSerialBox.w - uSerialBox.y));
      float g = texture(uDigits, vec2((dig + cell.x) / 10.0, cell.y)).a;
      albedo = mix(albedo, toLin(uSerialCol[vPaper]), g * 0.92);
    }
  } else {
    // the back: plain stock, the print faintly showing through from the other side
    vec3 b = toLin(back.rgb);
    vec3 f = toLin(face.rgb);
    albedo = mix(b, b * (f / max(vec3(0.001), toLin(vec3(0.82, 0.75, 0.55)))), 0.16);
  }
  vec3 N = normalize(vN);
  if (!front) N = -N;
  // paper tooth: a fine fibre bump (long strands along the web, a pulpy lump across it), bump-mapped
  // from screen derivatives, faded out where it would shimmer
  {
    vec2 q = uv * vec2(84.0, 200.0);
    float h = vnoise(q * vec2(0.9, 0.35)) * 0.5 + vnoise(q * vec2(2.8, 0.9)) * 0.32 + vnoise(q * vec2(8.0, 2.6)) * 0.18;
    float fw = fwidth(h);
    float fade = 1.0 - smoothstep(0.12, 0.4, fw);
    vec3 dpx = dFdx(vPos), dpy = dFdy(vPos);
    vec3 r1 = cross(dpy, N), r2 = cross(N, dpx);
    float det = dot(dpx, r1);
    vec3 grad = (r1 * dFdx(h) + r2 * dFdy(h)) / (abs(det) < 1e-14 ? 1e-14 : det);
    float k = 0.00021 * fade;
    N = normalize(N - k * (grad - N * dot(N, grad)));
  }
  vec3 V = normalize(uEye - vPos);
  float nv = dot(N, V);
  if (nv < 0.0) N = normalize(N - V * (nv - 0.001));
  vec3 L = normalize(uKeyDir);
  float ndl = dot(N, L);
  vec3 NL = ndl >= 0.0 ? N : -N;
  float sh = shadowAt(uShadowKey, uLightKey, vPos, NL, L, uShadowRange.x, uShadowTexel.x, uShadowSize.x, uSoft, 0.0004, 12);
  float ao = shadowAt(uShadowSky, uLightSky, vPos, vec3(0.0, 1.0, 0.0) * sign(dot(N, vec3(0.0, 1.0, 0.0)) + 0.001), vec3(0.0, 1.0, 0.0), uShadowRange.y, uShadowTexel.y, uShadowSize.y, uAoRadius, 0.0012, 8);
  float h = vPos.y - uFloorY;
  float contact = mix(0.62, 1.0, smoothstep(0.0, 0.010, h));
  float skyVis = mix(0.2, 1.0, ao) * contact;
  // key: diffuse, plus the warm light that comes through the sheet when lit from behind
  float lit = max(ndl, 0.0);
  float thru = max(-ndl, 0.0);
  vec3 glow = vec3(1.0, 0.72, 0.4) * (0.55 + 0.9 * albedo.r);
  vec3 keyCol = uKeyCol * keySpot(vPos) * sh * (lit + thru * 0.62 * glow);
  float fl = max(dot(N, normalize(uFillDir)), 0.0);
  vec3 amb = mix(uGroundCol, uSkyCol, N.y * 0.5 + 0.5) * skyVis * vec3(1.14, 1.0, 0.8);
  vec3 col = albedo * (keyCol + uFillCol * fl * mix(0.5, 1.0, ao) + amb);
  // a gentle sheen at grazing angles on the printed side
  float gr = pow(1.0 - clamp(nv, 0.0, 1.0), 4.0);
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 38.0) * 0.045 * (front ? 1.0 : 0.6);
  col += uKeyCol * sh * (spec + gr * 0.03 * max(ndl, 0.0));
  // an almost-invisible fibre sparkle so flat areas are not plastic
  col *= 0.985 + 0.03 * hash12(floor(vPos.xz * 2400.0) + floor(vPos.y * 2400.0));
  // tone map (ACES-ish) and back to sRGB
  col *= 1.0;
  vec3 x = col;
  vec3 t = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  fragColor = vec4(pow(clamp(t, 0.0, 1.0), vec3(1.0 / 2.2)), uA2C > 0.5 ? alpha : 1.0);
}
`;

const VS_EDGE = `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec2 aInfo; // along the edge (m, offset per edge), across the thickness 0..1
layout(location=3) in float aPaper;
uniform mat4 uVP;
out vec3 vPos; out vec3 vN; out vec2 vInfo; flat out int vPaper;
void main() { vPos = aPos; vN = aNrm; vInfo = aInfo; vPaper = int(aPaper + 0.5); gl_Position = uVP * vec4(aPos, 1.0); }
`;

const FS_EDGE = `#version 300 es
precision highp float;
precision highp int;
${GLSL_COMMON}
${LIGHTING}
uniform vec3 uEye;
uniform vec3 uEdgeCol[8];
uniform float uFloorY;
in vec3 vPos; in vec3 vN; in vec2 vInfo; flat in int vPaper;
out vec4 fragColor;
void main() {
  vec3 N = normalize(vN);
  if (dot(N, uEye - vPos) < 0.0) N = -N;
  // the cut edge: compressed fibre, a little lighter and rougher than the face, banded with the stack
  float fib = vnoise(vec2(vInfo.x * 5200.0, vInfo.y * 3.0)) * 0.55 + vnoise(vec2(vInfo.x * 1300.0, vInfo.y * 7.0)) * 0.45;
  vec3 albedo = toLin(mix(uEdgeCol[vPaper], vec3(dot(uEdgeCol[vPaper], vec3(0.33))), 0.4)) * (0.74 + 0.3 * fib);
  albedo *= 1.0 - 0.28 * smoothstep(0.35, 0.5, abs(vInfo.y - 0.5));
  vec3 L = normalize(uKeyDir);
  float ndl = max(dot(N, L), 0.0);
  float sh = shadowAt(uShadowKey, uLightKey, vPos, N, L, uShadowRange.x, uShadowTexel.x, uShadowSize.x, uSoft, 0.0004, 6);
  float ao = shadowAt(uShadowSky, uLightSky, vPos, vec3(0.0, 1.0, 0.0), vec3(0.0, 1.0, 0.0), uShadowRange.y, uShadowTexel.y, uShadowSize.y, uAoRadius, 0.0012, 4);
  float contact = mix(0.62, 1.0, smoothstep(0.0, 0.010, vPos.y - uFloorY));
  vec3 amb = mix(uGroundCol, uSkyCol, N.y * 0.5 + 0.5) * mix(0.2, 1.0, ao) * contact * vec3(1.14, 1.0, 0.8);
  float fl = max(dot(N, normalize(uFillDir)), 0.0);
  vec3 col = albedo * (uKeyCol * keySpot(vPos) * sh * ndl + uFillCol * fl * mix(0.5, 1.0, ao) + amb);
  vec3 x = col;
  vec3 t = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  fragColor = vec4(pow(clamp(t, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}
`;

const VS_ENV = `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec2 aQ;
uniform mat4 uVP;
uniform int uMode;            // 0 wall (the cabinet face), 1 floor
uniform vec4 uExtent;         // x0 x1 a0 a1 (wall: y; floor: z)
uniform float uPlane;         // wall: z; floor: y
out vec3 vPos;
void main() {
  vec3 p;
  float a = mix(uExtent.z, uExtent.w, aQ.y);
  float x = mix(uExtent.x, uExtent.y, aQ.x);
  if (uMode == 0) p = vec3(x, a, uPlane); else p = vec3(x, uPlane, a);
  vPos = p;
  gl_Position = uVP * vec4(p, 1.0);
}
`;

const FS_ENV = `#version 300 es
precision highp float;
precision highp int;
${GLSL_COMMON}
${LIGHTING}
uniform int uMode;
uniform vec3 uEye;
uniform vec3 uSlot; // x y z of the slot
uniform float uSlotW;
uniform float uFloorY;
uniform int uCarpet; // 1: carpet floor; 0: bottom edge (a dark metal shelf)
uniform int uCatcher; // 1: no colour of its own, only the paper's shadow as black with alpha
uniform float uFaceShadow; // 0..1: how much shadow the face catcher takes (CONTRACT 36.2: about 0.5 over a game's card)
in vec3 vPos;
out vec4 fragColor;

float box(vec2 p, vec2 c, vec2 h, float r) { vec2 d = abs(p - c) - h + r; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r; }

void main() {
  vec3 N = uMode == 0 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
  if (uCatcher == 1) {
    vec3 Lc = normalize(uKeyDir);
    float shc = shadowAt(uShadowKey, uLightKey, vPos, N, Lc, uShadowRange.x, uShadowTexel.x, uShadowSize.x, uSoft, 0.0006, 12);
    float aoc = shadowAt(uShadowSky, uLightSky, vPos, N, vec3(0.0, 1.0, 0.0), uShadowRange.y, uShadowTexel.y, uShadowSize.y, uAoRadius, 0.0014, 8);
    float a = (1.0 - shc) * 0.5 + (1.0 - aoc) * 0.42;
    a *= uMode == 1 ? 1.0 : 0.85 * uFaceShadow;
    fragColor = vec4(0.0, 0.0, 0.0, clamp(a, 0.0, 0.8));
    return;
  }
  vec3 V = normalize(uEye - vPos);
  vec3 L = normalize(uKeyDir);
  vec3 albedo; float rough = 1.0; float specK = 0.0; float specP = 20.0;
  if (uMode == 0) {
    // the cabinet's red enamel, a little scuffed
    vec2 p = vPos.xy;
    float n1 = vnoise(p * 90.0), n2 = vnoise(p * 380.0), n3 = vnoise(p * 28.0);
    vec3 red = vec3(0.60, 0.07, 0.055) * (0.93 + 0.1 * n3) * (0.97 + 0.05 * n1);
    red = mix(red, vec3(0.34, 0.035, 0.03), smoothstep(0.7, 0.95, n2) * 0.12);
    albedo = red; specK = 0.35; specP = 60.0;
    // yellow rail above the slot
    float ry = vPos.y - (uSlot.y + 0.092);
    if (abs(ry) < 0.0045) { albedo = vec3(0.86, 0.62, 0.07) * (0.9 + 0.15 * n1); specK = 0.3; }
    // the slot plate: brushed steel, a dark opening
    float d = box(p, uSlot.xy + vec2(0.0, 0.0), vec2(uSlotW * 0.5 + 0.012, 0.011), 0.005);
    if (d < 0.0) { albedo = vec3(0.42, 0.42, 0.40) * (0.85 + 0.25 * vnoise(vec2(p.x * 600.0, p.y * 20.0))); specK = 0.6; specP = 30.0; }
    if (d > -0.0012 && d < 0.0) albedo *= 0.55;
    float d2 = box(p, uSlot.xy, vec2(uSlotW * 0.5, 0.0035), 0.0025);
    if (d2 < 0.0) { albedo = vec3(0.015); specK = 0.0; }
    // a kick plate at the foot
    float kh = vPos.y - uFloorY;
    if (kh < 0.03) { albedo = vec3(0.16, 0.16, 0.16) * (0.8 + 0.3 * n1); specK = 0.4; if (kh > 0.0285) albedo = vec3(0.6, 0.44, 0.1); }
    // screws
    vec2 sc = vec2(abs(p.x - uSlot.x) - (uSlotW * 0.5 + 0.0085), p.y - uSlot.y);
    if (length(sc) < 0.0022) albedo = vec3(0.55);
  } else {
    if (uCarpet == 1) {
      vec2 xz = vPos.xz;
      float fwp = fwidth(xz.x) + fwidth(xz.y);
      float aa = max(fwp, 0.00025);
      // dark ground, then layers of irregular confetti (bars, triangles, rings, flecks), then slow squiggles
      vec3 col = vec3(0.030, 0.024, 0.055) * (0.8 + 0.4 * vnoise(xz * 7.0));
      for (int L2 = 0; L2 < 3; L2++) {
        float sc = L2 == 0 ? 62.0 : (L2 == 1 ? 95.0 : 150.0);
        vec2 q = xz * sc + vec2(float(L2) * 17.3, float(L2) * 5.9);
        vec2 cell = floor(q);
        vec2 f = fract(q) - 0.5;
        float h1 = hash12(cell + float(L2) * 31.0), h2 = hash12(cell + 7.7), h3 = hash12(cell + 13.1), h4 = hash12(cell + 3.3);
        float ang = h2 * 6.2832;
        vec2 o = (vec2(h3, h4) - 0.5) * 0.45;
        vec2 r = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * (f - o);
        float d;
        float kind = fract(h1 * 7.31);
        if (kind < 0.35) d = max(abs(r.x) - 0.28, abs(r.y) - 0.055);                       // bar
        else if (kind < 0.6) d = max(abs(r.x) * 0.866 + r.y * 0.5, -r.y) - 0.2;              // triangle
        else if (kind < 0.8) d = abs(length(r) - 0.17) - 0.04;                               // ring
        else d = length(r) - 0.07;                                                          // fleck
        float m = (1.0 - smoothstep(0.0, aa * sc * 1.2 + 0.02, d)) * step(h1, 0.62);
        float ci = fract(h1 * 13.7 + float(L2) * 0.31);
        vec3 c = ci < 0.3 ? vec3(0.06, 0.44, 0.50) : (ci < 0.55 ? vec3(0.52, 0.12, 0.38) : (ci < 0.78 ? vec3(0.46, 0.36, 0.10) : vec3(0.26, 0.16, 0.56)));
        col = mix(col, c * (0.2 + 0.1 * float(L2)), m * (L2 == 2 ? 0.7 : 0.85));
      }
      {
        vec2 w = xz * 9.0;
        w.y += sin(w.x * 1.7 + vnoise(w * 0.6) * 4.0) * 0.8;
        float sq = abs(fract(w.y * 0.8 + vnoise(w * 0.35) * 1.5) - 0.5);
        float m = (1.0 - smoothstep(0.02, 0.02 + aa * 20.0 + 0.03, sq)) * smoothstep(0.35, 0.65, vnoise(w * 0.5 + 3.0));
        col = mix(col, vec3(0.5, 0.1, 0.3) * 0.28, m * 0.5);
      }
      // cut pile: fine, high-frequency, tufts catching the light unevenly
      float pf = 1.0 - smoothstep(0.0006, 0.0020, fwp);
      float tuft = vnoise(xz * 1900.0) * 0.5 + vnoise(xz * 800.0) * 0.5;
      float pile = mix(0.5, tuft, pf);
      albedo = col * (0.62 + 0.8 * pile) * (0.88 + 0.24 * vnoise(xz * 14.0));
      // worn flatter and lighter where people stand
      float wear = smoothstep(0.30, 0.02, length((xz - vec2(uSlot.x, 0.13)) * vec2(0.8, 1.15)));
      albedo = mix(albedo, albedo * 1.55 + vec3(0.02, 0.018, 0.016), wear * 0.55);
      specK = 0.16 + 0.22 * wear; specP = 14.0;
    } else {
      albedo = vec3(0.1, 0.1, 0.11) * (0.8 + 0.4 * vnoise(vPos.xz * 220.0));
      specK = 0.3; specP = 25.0;
    }
  }
  float sh = shadowAt(uShadowKey, uLightKey, vPos, N, L, uShadowRange.x, uShadowTexel.x, uShadowSize.x, uSoft, 0.0006, 10);
  float ao = shadowAt(uShadowSky, uLightSky, vPos, N, vec3(0.0, 1.0, 0.0), uShadowRange.y, uShadowTexel.y, uShadowSize.y, uAoRadius, 0.0014, 6);
  float ndl = max(dot(N, L), 0.0);
  vec3 lin = toLin(albedo);
  vec3 amb = mix(uGroundCol, uSkyCol, N.y * 0.5 + 0.5) * mix(0.3, 1.0, ao);
  float fl = max(dot(N, normalize(uFillDir)), 0.0);
  vec3 col = lin * (uKeyCol * keySpot(vPos) * sh * ndl + uFillCol * fl * mix(0.5, 1.0, ao) + amb);
  vec3 H = normalize(L + V);
  col += uKeyCol * sh * pow(max(dot(N, H), 0.0), specP) * specK * 0.5;
  vec3 x = col;
  vec3 t = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  fragColor = vec4(pow(clamp(t, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}
`;

const VS_PROP = `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=4) in vec4 aCol; // rgb albedo (sRGB), a = gloss 0..1
uniform mat4 uVP;
out vec3 vPos; out vec3 vN; out vec4 vCol;
void main() { vPos = aPos; vN = aNrm; vCol = aCol; gl_Position = uVP * vec4(aPos, 1.0); }
`;

// Small solid things in the scene (a rubber band round a brick): lit by the same key light, shadow maps and sky as the paper.
const FS_PROP = `#version 300 es
precision highp float;
precision highp int;
${GLSL_COMMON}
${LIGHTING}
uniform vec3 uEye;
uniform float uFloorY;
in vec3 vPos; in vec3 vN; in vec4 vCol;
out vec4 fragColor;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - vPos);
  if (dot(N, V) < 0.0) N = -N;
  float n1 = vnoise(vPos.xz * 900.0 + vPos.y * 700.0);
  vec3 albedo = toLin(vCol.rgb) * (0.9 + 0.2 * n1);
  vec3 L = normalize(uKeyDir);
  float ndl = max(dot(N, L), 0.0);
  float sh = shadowAt(uShadowKey, uLightKey, vPos, N, L, uShadowRange.x, uShadowTexel.x, uShadowSize.x, uSoft, 0.0004, 8);
  float ao = shadowAt(uShadowSky, uLightSky, vPos, vec3(0.0, 1.0, 0.0), vec3(0.0, 1.0, 0.0), uShadowRange.y, uShadowTexel.y, uShadowSize.y, uAoRadius, 0.0012, 4);
  float contact = mix(0.62, 1.0, smoothstep(0.0, 0.010, vPos.y - uFloorY));
  vec3 amb = mix(uGroundCol, uSkyCol, N.y * 0.5 + 0.5) * mix(0.25, 1.0, ao) * contact * vec3(1.14, 1.0, 0.8);
  float fl = max(dot(N, normalize(uFillDir)), 0.0);
  vec3 col = albedo * (uKeyCol * keySpot(vPos) * sh * ndl + uFillCol * fl * mix(0.5, 1.0, ao) + amb);
  vec3 H = normalize(L + V);
  float g = vCol.a;
  col += uKeyCol * sh * pow(max(dot(N, H), 0.0), mix(12.0, 46.0, g)) * g * 0.22;
  vec3 x = col;
  vec3 t = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  fragColor = vec4(pow(clamp(t, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}
`;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error('shader: ' + log);
  }
  return s;
}
function program(gl, vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(p, i);
    u[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, info.name);
  }
  return { p, u };
}

// A camera fitted to the screen, pure (no DOM, no GL).
//   fitCamera({ vw, vh, slot: { x, y, w }, floorPx, elevationDeg = 20, ticketW = 0.025, fov = 30 })
//     vw, vh    the layer in CSS px;  slot  the dispenser slot's centre and width in CSS px
//     floorPx   screen y (CSS px) where the cabinet face meets the floor (vh for a floor at the bottom edge)
// Returns { eye, target, fov, shift, near, far, floorY, faceZ, slot, floor: 'carpet', pxPerM }.
//   Pass the result to renderer.render(cam). The sim must be built (or setFloor'd) with
//   floorY = result.floorY, faceZ = result.faceZ (0) and slot { x: 0, y: 0, z: 0 } (its default); the slot
//   centre is the world origin and the cabinet face is the plane z = 0. A ticket of width ticketW (the sim's
//   ticket.w) at the slot projects to 0.9 * slot.w px, the slot centre to (slot.x, slot.y), and the point
//   (0, floorY, 0) to y = floorPx. The camera looks along the elevation with a lens shift (cam.shift, NDC)
//   so the slot sits off-centre without tilting. pxPerM is the screen scale at the slot.
//   roll: 0 | 180 (default 0). 180 rolls the camera half a turn about its view axis (returned as cam.up = [0,-1,0]),
//   so paper that hangs down in the sim hangs UP the screen, for a card turned toward a player across the table.
//   Everything above still holds in screen px: the slot at (slot.x, slot.y), the ticket 0.9 * slot.w wide, the
//   face/floor line at floorPx (near 0 for a rolled camera at the top); the floor then lies on the slot's far side
//   (floorPx < slot.y). The sim is unchanged: same floorY, faceZ and slot. render() and pickRay() honour it.
export function fitCamera({ vw, vh, slot, floorPx, elevationDeg = 20, ticketW = 0.025, fov = 30, roll = 0 }) {
  const e = elevationDeg * Math.PI / 180;
  const f = (vh / 2) / Math.tan((fov * Math.PI / 180) / 2); // focal length in px
  const d0 = (f * ticketW) / (0.9 * slot.w); // distance from the eye to the slot along the view axis
  const eye = [0, Math.sin(e) * d0, Math.cos(e) * d0];
  const flip = roll === 180 ? -1 : 1;
  const a = flip * (slot.y - floorPx) / f;
  const floorY = (a * d0) / (Math.cos(e) + a * Math.sin(e));
  const shift = [(slot.x - vw / 2) / (vw / 2), -(slot.y - vh / 2) / (vh / 2)];
  return { eye, target: [0, 0, 0], up: flip < 0 ? [0, -1, 0] : [0, 1, 0], roll: flip < 0 ? 180 : 0, fov, shift, near: d0 * 0.05, far: d0 * 6 + 2, floorY, faceZ: 0, slot: { x: 0, y: 0, z: 0 }, floor: 'carpet', pxPerM: f / d0 };
}

export function createPaperRenderer(canvas, sim, opts = {}) {
  const transparent = !!opts.transparent;
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: transparent, premultipliedAlpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: !!opts.preserve });
  if (!gl) throw new Error('WebGL2 is not available');
  const { C, R, V } = sim.dims;
  const KEY_SIZE = opts.keyShadow || 2048;
  const SKY_SIZE = opts.skyShadow || 1024;
  const P = {
    depth: program(gl, VS_DEPTH, FS_DEPTH),
    paper: program(gl, VS_PAPER, FS_PAPER),
    env: program(gl, VS_ENV, FS_ENV),
    edge: program(gl, VS_EDGE, FS_EDGE),
    prop: program(gl, VS_PROP, FS_PROP),
  };

  // ----- paper mesh buffers -----
  const maxSlots = (sim.params.maxTickets + 1) * V;
  const posArr = new Float32Array(maxSlots * 3);
  const nrmArr = new Float32Array(maxSlots * 3);
  const vaoPaper = gl.createVertexArray();
  const posBuf = gl.createBuffer();
  const nrmBuf = gl.createBuffer();
  const idxBuf = gl.createBuffer();
  const paperBuf = gl.createBuffer();
  const paperArr = new Float32Array(maxSlots); // per render vertex: which paper colour its ticket is (sim.paperOf, optional)
  let paperVersion = -1;
  gl.bindVertexArray(vaoPaper);
  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.bufferData(gl.ARRAY_BUFFER, posArr.byteLength, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, nrmBuf);
  gl.bufferData(gl.ARRAY_BUFFER, nrmArr.byteLength, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, paperBuf);
  gl.bufferData(gl.ARRAY_BUFFER, paperArr.byteLength, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, sim.triSlot.byteLength, gl.DYNAMIC_DRAW);
  gl.bindVertexArray(null);
  let uploadedVersion = -1;
  let idxCount = 0;

  // ----- cut-edge walls: the boundary of the mesh, given thickness -----
  const HALF_T = opts.halfThickness != null ? opts.halfThickness : 0.00021;
  const maxEdges = (sim.params.maxTickets + 1) * (2 * (C - 1) + 2 * R) + 64;
  const edgeVerts = new Float32Array(maxEdges * 4 * 9);
  const edgeA = new Int32Array(maxEdges), edgeB = new Int32Array(maxEdges), edgeC = new Int32Array(maxEdges);
  const edgeOff = new Float32Array(maxEdges);
  let edgeCount = 0, edgeVersion = -1;
  const vaoEdge = gl.createVertexArray();
  const edgeBuf = gl.createBuffer();
  const edgeIdxBuf = gl.createBuffer();
  gl.bindVertexArray(vaoEdge);
  gl.bindBuffer(gl.ARRAY_BUFFER, edgeBuf);
  gl.bufferData(gl.ARRAY_BUFFER, edgeVerts.byteLength, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 36, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 36, 12);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 36, 24);
  gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 36, 32);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, edgeIdxBuf);
  {
    const ib = new Uint32Array(maxEdges * 6);
    for (let e = 0; e < maxEdges; e++) { const b = e * 4; ib.set([b, b + 1, b + 2, b + 2, b + 1, b + 3], e * 6); }
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ib, gl.STATIC_DRAW);
  }
  gl.bindVertexArray(null);
  // edges used by exactly one triangle, once per topology change
  function findBoundary() {
    const tri = sim.triSlot, nt = sim.triangles;
    const seen = new Map();
    for (let t = 0; t < nt; t++) {
      for (let k = 0; k < 3; k++) {
        const a = tri[t * 3 + k], b = tri[t * 3 + (k + 1) % 3], c = tri[t * 3 + (k + 2) % 3];
        const key = a < b ? a * 1048576 + b : b * 1048576 + a;
        const prev = seen.get(key);
        if (prev) prev.n++; else seen.set(key, { a, b, c, n: 1 });
      }
    }
    let n = 0;
    for (const e of seen.values()) {
      if (e.n !== 1 || n >= maxEdges) continue;
      edgeA[n] = e.a; edgeB[n] = e.b; edgeC[n] = e.c;
      edgeOff[n] = ((e.a * 7919 + e.b * 104729) % 1000) * 0.37;
      n++;
    }
    edgeCount = n;
    edgeVersion = sim.version;
  }
  function buildEdges() {
    if (edgeVersion !== sim.version) findBoundary();
    let o = 0;
    for (let e = 0; e < edgeCount; e++) {
      const a = edgeA[e] * 3, b = edgeB[e] * 3, c = edgeC[e] * 3;
      const ax = posArr[a], ay = posArr[a + 1], az = posArr[a + 2];
      const bx = posArr[b], by = posArr[b + 1], bz = posArr[b + 2];
      const dx = bx - ax, dy = by - ay, dz = bz - az;
      const len = Math.hypot(dx, dy, dz) || 1e-6;
      const dn = [dx / len, dy / len, dz / len];
      const off = edgeOff[e];
      // wall normal: in the paper's plane, perpendicular to the edge, away from the third corner
      const mx = nrmArr[a] + nrmArr[b], my = nrmArr[a + 1] + nrmArr[b + 1], mz = nrmArr[a + 2] + nrmArr[b + 2];
      let wn = cross3(dn, [mx, my, mz]);
      wn = norm3(wn);
      const toC = (posArr[c] - ax) * wn[0] + (posArr[c + 1] - ay) * wn[1] + (posArr[c + 2] - az) * wn[2];
      if (toC > 0) wn = [-wn[0], -wn[1], -wn[2]];
      for (let v = 0; v < 4; v++) {
        const useB = v >= 2, top = (v & 1) === 0;
        const i = useB ? b : a;
        const sgn = top ? 1 : -1;
        edgeVerts[o++] = posArr[i] + nrmArr[i] * HALF_T * sgn;
        edgeVerts[o++] = posArr[i + 1] + nrmArr[i + 1] * HALF_T * sgn;
        edgeVerts[o++] = posArr[i + 2] + nrmArr[i + 2] * HALF_T * sgn;
        edgeVerts[o++] = wn[0]; edgeVerts[o++] = wn[1]; edgeVerts[o++] = wn[2];
        edgeVerts[o++] = off + (useB ? len : 0);
        edgeVerts[o++] = top ? 0 : 1;
        edgeVerts[o++] = paperArr[edgeA[e]];
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, edgeBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, edgeVerts, 0, o);
  }

  // depth-only VAO reuses the same buffers (attribute 0)
  // env quad
  const vaoQuad = gl.createVertexArray();
  const quadBuf = gl.createBuffer();
  gl.bindVertexArray(vaoQuad);
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  // ----- props: extra solid meshes (setProps), interleaved pos(3) nrm(3) col(4) -----
  const vaoProp = gl.createVertexArray();
  const propBuf = gl.createBuffer();
  const propIdx = gl.createBuffer();
  let propCount = 0;
  gl.bindVertexArray(vaoProp);
  gl.bindBuffer(gl.ARRAY_BUFFER, propBuf);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 40, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 40, 12);
  gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 40, 24);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, propIdx);
  gl.bindVertexArray(null);
  // verts: Float32Array of 10 floats per vertex (x y z nx ny nz r g b gloss); idx: Uint32Array
  function setProps(verts, idx) {
    gl.bindVertexArray(vaoProp);
    gl.bindBuffer(gl.ARRAY_BUFFER, propBuf);
    gl.bufferData(gl.ARRAY_BUFFER, verts && verts.length ? verts : new Float32Array(10), gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, propIdx);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx && idx.length ? idx : new Uint32Array(3), gl.DYNAMIC_DRAW);
    gl.bindVertexArray(null);
    propCount = idx ? idx.length : 0;
  }

  // ----- textures -----
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  let texPaper = gl.createTexture();
  const texDigits = gl.createTexture();
  const MAXP = 8; // paper colours at once (shader arrays)
  const serialCols = new Float32Array(MAXP * 3);
  const edgeCols = new Float32Array(MAXP * 3);
  for (let i = 0; i < MAXP; i++) { serialCols.set([0.7, 0.19, 0.16], i * 3); edgeCols.set([0.8, 0.72, 0.5], i * 3); }
  const atlasCache = new Map();
  let paperNames = [];
  const hex3 = (h, k) => [parseInt(h.slice(1, 3), 16) / 255 * k[0], parseInt(h.slice(3, 5), 16) / 255 * k[1], parseInt(h.slice(5, 7), 16) / 255 * k[2]];
  // One atlas per paper name, two layers each (face, back): paper i is layers 2i and 2i + 1.
  function uploadPapers(names) {
    const list = (names && names.length ? names : ['buff']).slice(0, MAXP);
    const atlases = list.map((name) => {
      let at = atlasCache.get(name);
      if (!at) {
        at = paintTicketAtlas({ paper: name, title: opts.title, scale: opts.texScale || 6, seed: opts.seed || 1 });
        atlasCache.set(name, at);
      }
      return at;
    });
    const pw = atlases[0].panelW, ph = atlases[0].panelH;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texPaper);
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, pw, ph, 2 * list.length, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const tmp = document.createElement('canvas');
    tmp.width = pw; tmp.height = ph;
    const tctx = tmp.getContext('2d');
    for (let i = 0; i < list.length; i++) {
      for (let layer = 0; layer < 2; layer++) {
        tctx.clearRect(0, 0, pw, ph);
        tctx.drawImage(atlases[i].canvas, layer * pw, 0, pw, ph, 0, 0, pw, ph);
        gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i * 2 + layer, pw, ph, 1, gl.RGBA, gl.UNSIGNED_BYTE, tmp);
      }
      edgeCols.set(hex3(atlases[i].pal.edge, [0.9, 0.88, 0.86]), i * 3);
      serialCols.set(hex3(atlases[i].serialInk, [1, 1, 1]), i * 3);
    }
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    paperNames = list;
  }
  uploadPapers(opts.papers && opts.papers.length ? opts.papers : [opts.paper || 'buff']);
  {
    const d = paintDigits({});
    gl.bindTexture(gl.TEXTURE_2D, texDigits);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, d.canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  // ----- shadow maps -----
  function makeShadow(size) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, size, size, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fbo, size };
  }
  const shKey = makeShadow(KEY_SIZE);
  const shSky = makeShadow(SKY_SIZE);

  const lightDir = norm3(opts.keyDir || [0.34, 0.86, 0.52]);
  const stats = { frame: 0, drawMs: 0 };
  let cssW = canvas.clientWidth || 768, cssH = canvas.clientHeight || 1024, dprv = 1;
  let lastVP = new Float32Array(16);
  let lastInv = new Float32Array(16);
  let lastEye = [0, 0, 1];

  function resize(w, h, dpr) {
    cssW = w; cssH = h; dprv = dpr || 1;
    canvas.width = Math.max(1, Math.round(w * dprv));
    canvas.height = Math.max(1, Math.round(h * dprv));
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
  }

  function setPaper(name) { uploadPapers([name]); }
  // Several paper colours at once: `sim.paperOf[ticket]` (optional, a Uint8Array) is an index into `names`.
  function setPapers(names) { uploadPapers(names); paperVersion = -1; }

  function uploadMesh() {
    const n = sim.fillMesh(posArr, nrmArr);
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, posArr, 0, n * 3);
    gl.bindBuffer(gl.ARRAY_BUFFER, nrmBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, nrmArr, 0, n * 3);
    if (paperVersion !== sim.version) {
      const po = sim.paperOf;
      if (po) for (let s = 0; s < n; s++) paperArr[s] = Math.min(MAXP - 1, po[(s / V) | 0] || 0);
      else paperArr.fill(0, 0, n);
      gl.bindBuffer(gl.ARRAY_BUFFER, paperBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, paperArr, 0, n);
      paperVersion = sim.version;
    }
    if (uploadedVersion !== sim.version) {
      const nt = sim.triangles;
      gl.bindVertexArray(vaoPaper);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
      gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, sim.triSlot, 0, nt * 3);
      gl.bindVertexArray(null);
      idxCount = nt * 3;
      uploadedVersion = sim.version;
    }
    return n;
  }

  // bounds of the paper that is out of the machine (for the shadow frustum)
  function paperBounds(n) {
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let i = 0; i < n; i++) {
      const x = posArr[i * 3], y = posArr[i * 3 + 1], z = posArr[i * 3 + 2];
      if (z < -0.001 && y === 0) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    if (x0 > x1) return { c: [0, -0.05, 0.05], r: 0.12 };
    const c = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
    const r = Math.max(0.09, Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + 0.03);
    return { c, r };
  }

  function lightMatrix(dir, c, r, floorBox) {
    const up = Math.abs(dir[1]) > 0.98 ? [0, 0, 1] : [0, 1, 0];
    const eye = [c[0] + dir[0] * 2, c[1] + dir[1] * 2, c[2] + dir[2] * 2];
    const view = lookAt(eye, c, up);
    const proj = ortho(-r, r, -r, r, 2 - r * 3.2, 2 + r * 3.2);
    return { vp: mul(proj, view), range: r * 6.4 };
  }

  function render(cam, ropts) {
    const paperOnly = !!(ropts && ropts.paperOnly);
    const t0 = performance.now();
    const n = uploadMesh();
    const floorY = sim.params.floorY;
    const slot = sim.params.slot;
    const bnd = paperBounds(n);
    const key = lightMatrix(lightDir, bnd.c, bnd.r);
    const sky = lightMatrix([0, 1, 0], bnd.c, bnd.r * 1.15);
    const keyTexel = (bnd.r * 2) / KEY_SIZE;
    const skyTexel = (bnd.r * 2.3) / SKY_SIZE;

    // ---- shadow passes ----
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.5, 3);
    for (const [sh, m] of [[shKey, key], [shSky, sky]]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, sh.fbo);
      gl.viewport(0, 0, sh.size, sh.size);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(P.depth.p);
      gl.uniformMatrix4fv(P.depth.u.uVP, false, m.vp);
      gl.bindVertexArray(vaoPaper);
      gl.drawElements(gl.TRIANGLES, idxCount, gl.UNSIGNED_INT, 0);
      if (propCount) {
        gl.bindVertexArray(vaoProp);
        gl.drawElements(gl.TRIANGLES, propCount, gl.UNSIGNED_INT, 0);
      }
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    // ---- camera ----
    const aspect = canvas.width / canvas.height;
    const proj = perspective((cam.fov || 30) * Math.PI / 180, aspect, cam.near || 0.02, cam.far || 6);
    if (cam.shift) { proj[8] = -cam.shift[0]; proj[9] = -cam.shift[1]; }
    const view = lookAt(cam.eye, cam.target, cam.up || [0, 1, 0]);
    const vp = mul(proj, view);
    lastVP = vp; lastInv = invert(vp); lastEye = cam.eye.slice();

    gl.viewport(0, 0, canvas.width, canvas.height);
    if (transparent) gl.clearColor(0, 0, 0, 0); else gl.clearColor(0.02, 0.02, 0.03, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const setLight = (pr) => {
      const u = pr.u;
      gl.uniformMatrix4fv(u.uLightKey, false, key.vp);
      gl.uniformMatrix4fv(u.uLightSky, false, sky.vp);
      gl.uniform3fv(u.uKeyDir, lightDir);
      const ex = opts.exposure != null ? opts.exposure : (transparent ? 0.78 : 1);
      gl.uniform3f(u.uKeyCol, 2.55 * ex * (transparent ? 1.04 : 1), 2.2 * ex, 1.7 * ex * (transparent ? 0.88 : 1));
      gl.uniform3fv(u.uFillDir, norm3([-0.7, 0.35, 0.65]));
      gl.uniform3f(u.uFillCol, 0.22 * ex, 0.28 * ex, 0.42 * ex);
      gl.uniform3f(u.uSkyCol, 0.34 * ex, 0.35 * ex, 0.42 * ex);
      gl.uniform3f(u.uGroundCol, 0.17 * ex, 0.12 * ex, 0.13 * ex);
      gl.uniform2f(u.uShadowRange, key.range, sky.range);
      gl.uniform2f(u.uShadowTexel, keyTexel, skyTexel);
      gl.uniform2f(u.uShadowSize, KEY_SIZE, SKY_SIZE);
      gl.uniform1f(u.uSoft, opts.softness != null ? opts.softness : 0.0025);
      gl.uniform1f(u.uAoRadius, opts.aoRadius != null ? opts.aoRadius : 0.014);
      gl.uniform3fv(u.uEye, cam.eye);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, shKey.tex);
      gl.uniform1i(u.uShadowKey, 2);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, shSky.tex);
      gl.uniform1i(u.uShadowSky, 3);
    };

    // ---- the cabinet face and the floor (not in a paper-only snapshot) ----
    if (!paperOnly) {
    gl.useProgram(P.env.p);
    setLight(P.env);
    gl.uniformMatrix4fv(P.env.u.uVP, false, vp);
    gl.uniform3f(P.env.u.uSlot, slot.x, slot.y, slot.z);
    gl.uniform1f(P.env.u.uSlotW, slot.w);
    gl.uniform1f(P.env.u.uFloorY, floorY);
    gl.uniform1i(P.env.u.uCarpet, cam.floor === 'edge' ? 0 : 1);
    gl.uniform1i(P.env.u.uCatcher, transparent ? 1 : 0);
    {
      const fs = cam.faceShadow != null ? +cam.faceShadow : opts.faceShadow != null ? +opts.faceShadow : 1;
      gl.uniform1f(P.env.u.uFaceShadow, Math.max(0, Math.min(1, Number.isFinite(fs) ? fs : 1)));
    }
    gl.bindVertexArray(vaoQuad);
    gl.uniform1i(P.env.u.uMode, 0);
    gl.uniform4f(P.env.u.uExtent, transparent ? -1.5 : -0.7, transparent ? 1.5 : 0.7, floorY, transparent ? 1.5 : 0.45);
    gl.uniform1f(P.env.u.uPlane, sim.params.faceZ);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.uniform1i(P.env.u.uMode, 1);
    gl.uniform4f(P.env.u.uExtent, transparent ? -1.5 : -0.7, transparent ? 1.5 : 0.7, sim.params.faceZ, transparent ? 3 : 1.5);
    gl.uniform1f(P.env.u.uPlane, floorY);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    // ---- the paper ----
    gl.useProgram(P.paper.p);
    setLight(P.paper);
    const u = P.paper.u;
    gl.uniformMatrix4fv(u.uVP, false, vp);
    gl.uniform1i(u.uV, V);
    gl.uniform1i(u.uC, C);
    gl.uniform1f(u.uR, R);
    gl.uniform1f(u.uFloorY, floorY);
    gl.uniform3fv(u.uSerialCol, serialCols);
    gl.uniform4f(u.uSerialBox, SERIAL_BOX.u0, SERIAL_BOX.v0, SERIAL_BOX.u1, SERIAL_BOX.v1);
    const a2c = !transparent && gl.getParameter(gl.SAMPLES) > 1;
    gl.uniform1f(u.uA2C, a2c ? 1 : 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texPaper);
    gl.uniform1i(u.uTex, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, texDigits);
    gl.uniform1i(u.uDigits, 1);
    if (a2c) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    gl.disable(gl.CULL_FACE);
    gl.bindVertexArray(vaoPaper);
    gl.drawElements(gl.TRIANGLES, idxCount, gl.UNSIGNED_INT, 0);
    if (a2c) gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    if (propCount) {
      gl.useProgram(P.prop.p);
      setLight(P.prop);
      gl.uniformMatrix4fv(P.prop.u.uVP, false, vp);
      gl.uniform1f(P.prop.u.uFloorY, floorY);
      gl.bindVertexArray(vaoProp);
      gl.drawElements(gl.TRIANGLES, propCount, gl.UNSIGNED_INT, 0);
    }
    // the cut edges
    buildEdges();
    gl.useProgram(P.edge.p);
    setLight(P.edge);
    gl.uniformMatrix4fv(P.edge.u.uVP, false, vp);
    gl.uniform3fv(P.edge.u.uEdgeCol, edgeCols);
    gl.uniform1f(P.edge.u.uFloorY, floorY);
    gl.bindVertexArray(vaoEdge);
    gl.drawElements(gl.TRIANGLES, edgeCount * 6, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(null);
    stats.frame++;
    stats.drawMs = performance.now() - t0;
  }

  // a world-space ray through a point of the page (client px)
  function pickRay(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    const nx = ((clientX - r.left) / r.width) * 2 - 1;
    const ny = 1 - ((clientY - r.top) / r.height) * 2;
    const tf = (z) => {
      const m = lastInv;
      const x = nx, y = ny, w = 1;
      const X = m[0] * x + m[4] * y + m[8] * z + m[12] * w;
      const Y = m[1] * x + m[5] * y + m[9] * z + m[13] * w;
      const Z = m[2] * x + m[6] * y + m[10] * z + m[14] * w;
      const W = m[3] * x + m[7] * y + m[11] * z + m[15] * w;
      return [X / W, Y / W, Z / W];
    };
    const a = tf(-1);
    const b = tf(1);
    return { o: lastEye.slice(), d: norm3(sub3(b, a)) };
  }

  function dispose() {
    for (const k of ['depth', 'paper', 'env', 'edge', 'prop']) gl.deleteProgram(P[k].p);
    gl.deleteBuffer(paperBuf); gl.deleteBuffer(propBuf); gl.deleteBuffer(propIdx); gl.deleteVertexArray(vaoProp);
    gl.deleteTexture(texPaper); gl.deleteTexture(texDigits);
    gl.deleteTexture(shKey.tex); gl.deleteTexture(shSky.tex);
    gl.deleteFramebuffer(shKey.fbo); gl.deleteFramebuffer(shSky.fbo);
    gl.deleteBuffer(posBuf); gl.deleteBuffer(nrmBuf); gl.deleteBuffer(idxBuf); gl.deleteBuffer(quadBuf); gl.deleteBuffer(edgeBuf); gl.deleteBuffer(edgeIdxBuf); gl.deleteVertexArray(vaoEdge);
    gl.deleteVertexArray(vaoPaper); gl.deleteVertexArray(vaoQuad);
  }

  return { resize, render, pickRay, setPaper, setPapers, setProps, dispose, stats, gl, get lastEye() { return lastEye; } };
}
