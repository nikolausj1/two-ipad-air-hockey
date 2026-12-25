// Foosball, the view: the still part of the picture, ray traced once and kept. (Ping Pong's tracer,
// games/tabletennis/view-trace.js, with the net taken out and this table's lines and handle board put in.)
//
// Neither camera ever moves, so the room, the cabinet, the playfield, their soft shadows, bounce light and
// reflections are worked out once per layout (one ray path a pixel, many times over, each time a little to the
// side) and averaged. After that a frame is one texture read a pixel. The scene is a short list of boxes and
// rods (scene-*.js and scene-parts.js), so a ray costs little.
//
// The average is kept in a half-float target where the device can draw to one. Where it cannot, an 8-bit
// target takes a shorter average: a little more grain, the same picture.

import { TABLE } from './table.js';
import { canvas2d, rng } from '../../gl/kit.js';

export const MAX_PRIM = 64;
export const MAX_LAMP = 3;
const f = (v) => Number(v).toFixed(6);

export const NOISE = `
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float vnoise(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.1; a *= 0.5; } return s / 0.96875; }
`;

export const TONE = `
vec3 tone(vec3 c) { c *= uExposure; return clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0); }
vec3 enc(vec3 c) { return mix(1.055 * pow(max(c, 1e-5), vec3(1.0 / 2.4)) - 0.055, c * 12.92, step(c, vec3(0.0031308))); }
`;

// The tracer's smooth noise reads a small table of random numbers: far less code for the device to compile
// (the scenes ask for noise in dozens of places) and quicker to run.
const TEX_NOISE = `float vnoise(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); return textureLod(uNoi, (i + f + 0.5) / 256.0, 0.0).r; }
float fbm(vec2 p) { return textureLod(uFbm, mat2(0.8, 0.6, -0.6, 0.8) * p / 32.0, 0.0).r; }
`;
// Five octaves of it summed, 32 cells across, tiling.
const FS_FBM = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; in vec2 vUV; out vec4 o; uniform sampler2D uNoi;
float n(vec2 p, float per, float k) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); vec2 a = mod(i, per), b = mod(i + 1.0, per);
  #define T(x, y) texelFetch(uNoi, ivec2(mod(vec2(x, y) + k * vec2(37.0, 91.0), 256.0)), 0)[int(k) & 3]
  return mix(mix(T(a.x, a.y), T(b.x, a.y), f.x), mix(T(a.x, b.y), T(b.x, b.y), f.x), f.y); }
void main() { float s = 0.0, a = 0.5, per = 32.0; for (int i = 0; i < 5; i++) { s += a * n(vUV * per, per, float(i)); per *= 2.0; a *= 0.5; } o = vec4(s / 0.96875); }`;
function noiseTable(kit) {
  const d = new Uint8Array(256 * 256 * 4), r = rng(7219);
  for (let i = 0; i < d.length; i++) d[i] = Math.floor(r() * 256);
  return kit.texture({ width: 256, height: 256, data: d }, { mipmap: false, repeat: true });
}

const VS = `#version 300 es
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

function fsTrace(scene, nl) {
  return `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
#define NL ${nl}
out vec4 outC;
uniform vec2 uRes;
uniform int uS;            // which sample this is
uniform vec3 uEye, uC0, uCx, uCy;
uniform vec4 uA[${MAX_PRIM}], uB[${MAX_PRIM}], uC[${MAX_PRIM}];
uniform ivec2 uGrp[4];
uniform vec3 uGlo[4], uGhi[4];
uniform vec3 uLP[NL], uLU[NL], uLV[NL], uLN[NL], uLe[NL]; // the lamps: middle, half sides, facing, light
uniform float uExposure, uSgn, uAbove, uLens, uFocus, uVig, uSkyOut;
uniform vec4 uTab;         // the goal line, the cabinet's end, half the seam's gap, 1 on two devices
uniform vec4 uWell[4], uLab[4]; // the wells of the handle board and their labels: middle and half size, metres (0: none)
uniform vec4 uPlate[2];     // the handle boards themselves
uniform vec2 uLabK[4];     // a label: which (0 defense, 1 offense), and 1 or -1: which way up
uniform float uStrip;      // the pads' own picture (Behind): only the boards, on nothing
uniform sampler2D uAtlas, uNeb, uGal;
const float FLOOR = ${f(-TABLE.H)};
const float PI = 3.14159265;
uniform ivec4 uLoops; // bounces, lamps, groups that cast shadows, groups: counts the compiler cannot see, or it unrolls the lot and takes seconds
uniform sampler2D uNoi, uFbm;
${NOISE.replace(/float vnoise[\s\S]*$/, TEX_NOISE)}
${TONE}
struct M { vec3 alb; vec3 emit; vec3 n; float rough; float f0; float metal; };
struct Hit { float t; vec3 n; vec3 lp; vec3 h; float mat; float tag; };

uint pcg(uint v) { uint s = v * 747796405u + 2891336453u; uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; return (w >> 22u) ^ w; }
uint gSeed; int gDim;
// Each pixel starts somewhere of its own in an even sequence, so the average settles fast.
const float ALF[16] = float[16](0.754877666, 0.569840296, 0.414213562, 0.732050808, 0.236067977, 0.645751311, 0.316624790, 0.605551275,
  0.123105626, 0.358898944, 0.795831523, 0.385164807, 0.567764363, 0.082762530, 0.403124237, 0.557438524);
float gCov = 1.0; float gSky = 0.0; bool gEye = false; // Cosmic: how much of the sky the eye sees here, put in live by view-sky.js; is this what the eye sees first
float rnd() { gSeed = pcg(gSeed); float a = float(gSeed >> 8) / 16777216.0; float v = fract(a + float(uS) * ALF[gDim & 15]); gDim++; return v; }

bool slab(vec3 ro, vec3 ird, vec3 lo, vec3 hi, float tm) {
  vec3 a = (lo - ro) * ird, b = (hi - ro) * ird; vec3 n = min(a, b), x = max(a, b);
  float t0 = max(max(n.x, n.y), n.z), t1 = min(min(x.x, x.y), x.z);
  return t1 > max(t0, 0.0) && t0 < tm;
}
// One box or rod. Returns t or -1.
float prim(int i, vec3 ro, vec3 rd, out vec3 n, out vec3 lp) {
  vec4 a = uA[i], b = uB[i], c = uC[i];
  if (c.z < 0.5) {
    vec3 o = ro - a.xyz, d = rd;
    if (c.y != 0.0) { o.yz = vec2(c.x * o.y + c.y * o.z, -c.y * o.y + c.x * o.z); d.yz = vec2(c.x * d.y + c.y * d.z, -c.y * d.y + c.x * d.z); }
    vec3 m = 1.0 / d, k = abs(m) * b.xyz, q = -m * o;
    vec3 t1 = q - k, t2 = q + k;
    float tn = max(max(t1.x, t1.y), t1.z), tf = min(min(t2.x, t2.y), t2.z);
    if (tn > tf || tn < 1e-4) return -1.0;
    lp = o + d * tn;
    // a rounded edge: the normal of a box with its corners eased by b.w
    vec3 e = max(abs(lp) - (b.xyz - b.w), 0.0);
    n = normalize(sign(lp) * e + 1e-7);
    if (c.y != 0.0) n.yz = vec2(c.x * n.y - c.y * n.z, c.y * n.y + c.x * n.z);
    return tn;
  }
  // a rod from a to b, round ends
  vec3 ba = b.xyz - a.xyz, oa = ro - a.xyz;
  float baba = dot(ba, ba), bard = dot(ba, rd), baoa = dot(ba, oa), rdoa = dot(rd, oa), oaoa = dot(oa, oa), r = b.w;
  float A = baba - bard * bard, B = baba * rdoa - baoa * bard, C = baba * oaoa - baoa * baoa - r * r * baba;
  float h = B * B - A * C;
  if (h < 0.0) return -1.0;
  float t = (-B - sqrt(h)) / A, y = baoa + t * bard;
  if (y <= 0.0 || y >= baba) {
    vec3 oc = y <= 0.0 ? oa : ro - b.xyz;
    B = dot(rd, oc); C = dot(oc, oc) - r * r; h = B * B - C;
    if (h < 0.0) return -1.0;
    t = -B - sqrt(h);
  }
  if (t < 1e-4) return -1.0;
  vec3 p = oa + rd * t;
  float k = clamp(dot(p, ba) / baba, 0.0, 1.0);
  n = (p - ba * k) / r; lp = vec3(k * sqrt(baba), atan(n.y, n.x), 0.0);
  return t;
}
bool blocked(vec3 ro, vec3 rd, float tm) {
  vec3 n, lp, ird = 1.0 / rd;
  for (int g = 0; g < uLoops.z; g++) {
    if (!slab(ro, ird, uGlo[g], uGhi[g], tm)) continue;
    for (int i = uGrp[g].x; i < uGrp[g].y; i++) { if (uC[i].w < -0.5) continue; float t = prim(i, ro, rd, n, lp); if (t > 0.0 && t < tm) return true; }
  }
  return false;
}
Hit trace(vec3 ro, vec3 rd) {
  Hit h; h.t = 1e9; h.mat = -1.0; h.tag = 0.0; h.h = vec3(1.0);
  if (rd.z < 0.0 && ro.z > FLOOR + 1e-4) { float t = (FLOOR - ro.z) / rd.z; h.t = t; h.mat = 0.0; h.n = vec3(0, 0, 1); h.lp = ro + rd * t; }
  vec3 n, lp, ird = 1.0 / rd;
  for (int g = 0; g < uLoops.w; g++) {
    if (!slab(ro, ird, uGlo[g], uGhi[g], h.t)) continue;
    for (int i = uGrp[g].x; i < uGrp[g].y; i++) {
      float t = prim(i, ro, rd, n, lp);
      if (t > 0.0 && t < h.t) { h.t = t; h.n = n; h.lp = lp; h.h = uB[i].xyz; h.mat = uA[i].w; h.tag = uC[i].w; }
    }
  }
  return h;
}
float lampHit(vec3 ro, vec3 rd, float tm, out vec3 e) {
  e = vec3(0.0);
  for (int i = 0; i < uLoops.y; i++) {
    float dn = dot(rd, uLN[i]);
    if (dn > -1e-3) continue;
    float t = dot(uLP[i] - ro, uLN[i]) / dn;
    if (t < 1e-3 || t > tm) continue;
    vec3 q = ro + rd * t - uLP[i];
    float u = dot(q, uLU[i]) / dot(uLU[i], uLU[i]), v = dot(q, uLV[i]) / dot(uLV[i], uLV[i]);
    if (max(abs(u), abs(v)) < 1.0) { e = uLe[i]; return t; }
  }
  return -1.0;
}
void basis(vec3 n, out vec3 a, out vec3 b) { float s = n.z >= 0.0 ? 1.0 : -1.0; float k = -1.0 / (s + n.z); float q = n.x * n.y * k;
  a = vec3(1.0 + s * n.x * n.x * k, s * q, -s * n.x); b = vec3(q, s + n.y * n.y * k, -n.y); }

${scene.glsl}

vec3 fres(vec3 f0, float c, float r) { return f0 + (max(vec3(1.0 - r), f0) - f0) * pow(clamp(1.0 - c, 0.0, 1.0), 5.0); }

vec3 lamp(int i, vec3 P, vec3 V, M m, vec3 f0, bool spec) {
  vec3 q = uLP[i] + uLU[i] * (rnd() * 2.0 - 1.0) + uLV[i] * (rnd() * 2.0 - 1.0);
  vec3 L = q - P; float d2 = dot(L, L), d = sqrt(d2); L /= d;
  float nl = dot(m.n, L), cl = -dot(uLN[i], L);
  if (nl <= 0.0 || cl <= 0.0) return vec3(0.0);
  if (blocked(P + m.n * 6e-4, L, d - 0.05)) return vec3(0.0);
  float area = 4.0 * length(uLU[i]) * length(uLV[i]);
  vec3 E = uLe[i] * (area * cl * nl / d2);
  vec3 o = m.alb * (1.0 - m.metal) / PI;
  if (spec) {
    vec3 H = normalize(L + V); float nh = max(dot(m.n, H), 0.0), nv = max(dot(m.n, V), 0.05), a = m.rough * m.rough, a2 = a * a;
    float k = nh * nh * (a2 - 1.0) + 1.0, D = a2 / (PI * k * k), g = 0.5 / mix(2.0 * nl * nv, nl + nv, a);
    o += D * g * fres(f0, dot(V, H), 0.0);
  }
  return o * E;
}

vec3 path(vec3 ro, vec3 rd) {
  vec3 thr = vec3(1.0), L = vec3(0.0);
  bool sees = false; // the camera does not see the lamps themselves; a clear reflection does
  for (int b = 0; b < uLoops.x; b++) {
    Hit h = trace(ro, rd);
    vec3 le;
#ifndef NO_LAMPS
    if (sees && lampHit(ro, rd, h.t, le) > 0.0) { L += thr * min(le, vec3(14.0)); break; }
#endif
    gEye = b == 0;
    if (gEye && uStrip > 0.5 && h.mat < 0.5) { gCov = 0.0; break; }
    if (h.mat < 0.0 && gEye && uSkyOut > 0.5) { gSky = 1.0; break; }
    if (h.mat < 0.0) { L += thr * sky(rd, b == 0); break; }
    vec3 P = ro + rd * h.t, V = -rd;
    M m; m.alb = vec3(0.5); m.emit = vec3(0.0); m.n = h.n; m.rough = 0.6; m.f0 = 0.04; m.metal = 0.0;
    material(h, P, V, m);
    if (dot(m.n, V) < 0.0) m.n = normalize(m.n - 1.02 * dot(m.n, V) * V);
    L += thr * m.emit;
    vec3 f0 = mix(vec3(m.f0), m.alb, m.metal);
    bool rough = m.rough > 0.24;
    // what the camera sees asks the key and one of the two corner lamps; what light comes by way of, one of the three
    int pick = 1 + min(int(rnd() * float(uLoops.y - 1)), uLoops.y - 2);
    bool one = b > 0, key = rnd() < 0.5;
    for (int k = one ? 1 : 0; k < 2; k++) {
      int i = one ? (key ? 0 : pick) : (k == 0 ? 0 : pick);
      float w = (one ? 2.0 : 1.0) * (i == 0 ? 1.0 : float(uLoops.y - 1));
      L += thr * min(lamp(i, P, V, m, f0, rough && !one) * w, vec3(one ? 6.0 : 1e3));
    }
    if (b == uLoops.x - 1) { L += thr * m.alb * AMBIENT * 1.5; break; }
    vec3 F = fres(f0, dot(m.n, V), m.rough);
    float lf = dot(F, vec3(0.333)), ld = dot(m.alb, vec3(0.333)) * (1.0 - m.metal);
    float ps = clamp(lf / (lf + ld + 1e-4), 0.08, 0.95);
    vec3 tu, tv; basis(m.n, tu, tv);
    float r0 = rnd(), r1 = rnd() * 2.0 * PI, r2 = rnd();
    if (r0 < ps) {
      float a = m.rough * m.rough, c = sqrt((1.0 - r2) / (1.0 + (a * a - 1.0) * r2)), s = sqrt(max(0.0, 1.0 - c * c));
      vec3 H = normalize(tu * cos(r1) * s + tv * sin(r1) * s + m.n * c);
      rd = reflect(rd, H);
      if (dot(rd, m.n) <= 0.0) break;
      thr *= F / ps; sees = !rough;
    } else {
      float s = sqrt(r2);
      rd = normalize(tu * cos(r1) * s + tv * sin(r1) * s + m.n * sqrt(1.0 - r2));
      thr *= m.alb * (1.0 - m.metal) * (1.0 - F) / (1.0 - ps); sees = false;
    }
    ro = P + h.n * 6e-4;
  }
  return L;
}

void main() {
  uvec2 px = uvec2(gl_FragCoord.xy);
  gSeed = pcg(px.x + pcg(px.y + 7919u)); gDim = 0;
  // a soft tent over the pixel: edges as a lens draws them
  vec2 j = vec2(rnd(), rnd()); j = mix(j, vec2(rnd(), rnd()), 0.32) * 1.15 - 0.075;
  vec2 uv = (floor(gl_FragCoord.xy) + j) / uRes * 2.0 - 1.0;
  vec3 d = uC0 + uv.x * uCx + uv.y * uCy + vec3(1.3e-6, 2.1e-6, 1.7e-6);
  vec3 ro = uEye;
  if (uLens > 0.0) {
    vec3 fp = d * uFocus; float a = rnd() * 2.0 * PI, r = sqrt(rnd()) * uLens;
    vec3 o = normalize(uCx) * cos(a) * r + normalize(uCy) * sin(a) * r;
    ro += o; d = fp - o;
  }
  vec3 c = path(ro, normalize(d));
  if (!(c.r + c.g + c.b < 1e6)) c = vec3(0.0);
  float v = dot(uv, uv);
  c *= 1.0 - uVig * v * v * 0.5; gSky *= 1.0 - uVig * v * v * 0.5;
  c = tone(c);
#ifdef DITHER
  c += (hash22(gl_FragCoord.xy + float(uS) * 3.7).x - 0.5) / 160.0;
#endif
  outC = uStrip > 0.5 ? vec4(c * gCov, gCov) : vec4(c, gSky);
}`;
}

const FS_RESOLVE = `#version 300 es
precision highp float;
uniform sampler2D uT; uniform float uExposure, uStrip; out vec4 o;
${NOISE}
${TONE}
void main() {
  vec4 t = texelFetch(uT, ivec2(gl_FragCoord.xy), 0); if (uStrip > 0.5) t.rgb /= max(t.a, 0.004); vec3 c = enc(t.rgb);
  o = vec4(c + (hash12(gl_FragCoord.xy) + hash12(gl_FragCoord.xy + 71.3) - 1.0) / 255.0, t.a);
}`;

const FS_BLIT = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uT; uniform float uLin; out vec4 o;
uniform float uStrip;
void main() { vec4 t = texelFetch(uT, ivec2(gl_FragCoord.xy), 0); vec3 c = t.rgb;
  if (uStrip > 0.5) { if (t.a < 0.004) discard; if (uLin > 0.5) c /= t.a; }
  if (uLin > 0.5) c = mix(1.055 * pow(max(c, 1e-5), vec3(1.0 / 2.4)) - 0.055, c * 12.92, step(c, vec3(0.0031308)));
  o = uStrip > 0.5 ? vec4(c * t.a, t.a) : vec4(c, 1.0); }`;

/** A program whose compiling does not hold the page up where the browser can do it aside. */
function slowProgram(gl, vs, fs) {
  const par = gl.getExtension('KHR_parallel_shader_compile');
  const p = gl.createProgram(), sh = [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].map(([t, src]) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); return s; });
  gl.linkProgram(p);
  let u = null, ask = performance.now() + 60;
  return {
    p,
    ready() {
      if (u) return true;
      if (par) {
        const now = performance.now();
        if (now < ask) return false;
        ask = now + 120;
        if (!gl.getProgramParameter(p, par.COMPLETION_STATUS_KHR)) return false;
      }
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { if (gl.isContextLost()) return false; throw new Error('trace: ' + sh.map((s) => gl.getShaderInfoLog(s)).join('\n') + gl.getProgramInfoLog(p)); }
      sh.forEach((s) => gl.deleteShader(s));
      u = {};
      for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const k = gl.getActiveUniform(p, i).name; u[k.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, k); }
      return true;
    },
    get u() { return u; },
  };
}

export function createTracer(kit) {
  const gl = kit.gl;
  const half = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  const vao = gl.createVertexArray();
  const progs = {}; // by scene: the shader's source is per scene
  const pResolve = kit.program(VS, FS_RESOLVE), pBlit = kit.program(VS, FS_BLIT);
  const noise = noiseTable(kit);
  const fbmTab = kit.bake(FS_FBM, 1024, 1024, { mipmap: false, repeat: true }, (p) => kit.bindTexture(p.u.uNoi, 0, noise));
  let atlas = null, atlasFor = '';

  function target(w, h, hf, sure) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, hf ? gl.RGBA16F : gl.RGBA8, w, h);
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const ok = sure || gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fbo, w, h, ok, half: hf };
  }
  const drop = (t) => { if (t && !kit.lost) { gl.deleteFramebuffer(t.fbo); gl.deleteTexture(t.tex); } return null; };
  function tri() { gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLES, 0, 3); }

  /**
   * A picture being made: { busy, n (samples so far), work(units, sky), blit(), dispose() }. `spp` samples a
   * pixel; a unit of work is one sample of a twelfth of it.
   */
  function start(scene, lay, prims, lamps, W, H, spp) {
    let acc = target(W, H, half), done = null, band = 0;
    const fences = [];
    if (!acc.ok) { drop(acc); acc = target(W, H, false); }
    if (!acc.ok && !gl.isContextLost()) { drop(acc); throw new Error('no render target'); }
    const goal = acc.half ? spp : Math.min(spp, 28); // 8 bits cannot hold a longer average
    const key = scene.id + (acc.half ? '' : 'd');
    if (!progs[key]) {
      let src = fsTrace(scene, lamps.length);
      if (!acc.half) src = src.replace('#define NL', '#define DITHER 1\n#define NL');
      progs[key] = slowProgram(gl, VS, src);
    }
    const p = progs[key], BANDS = 12;
    /** Keep an 8-bit copy and free the large one. (8 bits can always be drawn to: asking would wait for the whole queue.) */
    function resolve() {
      pic.busy = false;
      done = target(W, H, false, true);
      gl.bindFramebuffer(gl.FRAMEBUFFER, done.fbo);
      gl.viewport(0, 0, W, H);
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
      pResolve.use();
      kit.bindTexture(pResolve.u.uT, 0, acc.tex);
      gl.uniform1f(pResolve.u.uStrip, lay.strip ? 1 : 0);
      tri();
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      acc = drop(acc);
    }
    const unfence = () => { if (!kit.lost) for (const q of fences) gl.deleteSync(q); fences.length = 0; };
    const pic = {
      busy: true, n: 0,
      able: () => p.ready(),
      get finished() { return pic.n >= goal; },
      /** No more work on it: from here it only stands in for the next one, in the least memory. */
      freeze() { if (acc) { resolve(); unfence(); } },
      /** Pieces of work handed over that the GPU has not said it is done with. */
      queued() {
        while (fences.length && gl.getSyncParameter(fences[0], gl.SYNC_STATUS) === gl.SIGNALED) gl.deleteSync(fences.shift());
        return fences.length;
      },
      /** What a unit costs this GPU, ms: some work, waited for. Once a picture, before it shows (about 30 ms). */
      measure(sky) {
        if (!p.ready()) return 0;
        const wait = () => {
          gl.bindFramebuffer(gl.FRAMEBUFFER, acc.fbo);
          if (acc.half) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, new Float32Array(4)); else gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        };
        pic.work(2, sky); wait(); // the first draw also readies the shader: not counted
        const t = performance.now();
        pic.work(BANDS, sky); wait(); // every strip once: they do not cost the same
        return Math.max(0.02, (performance.now() - t) / BANDS);
      },
      work(units, sky) {
        if (!pic.busy || !p.ready()) return false;
        if (atlasFor !== scene.id) {
          if (atlas) atlas.dispose();
          const c = canvas2d(2048, 1024);
          scene.paintAtlas(c.getContext('2d'), 2048, 1024);
          atlas = kit.texture(c, { mipmap: true, srgb: true, aniso: 8 });
          c.width = 0;
          atlasFor = scene.id;
        }
        const u = p.u;
        gl.bindFramebuffer(gl.FRAMEBUFFER, acc.fbo);
        gl.viewport(0, 0, W, H);
        gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
        gl.useProgram(p.p);
        gl.uniform2f(u.uRes, W, H);
        gl.uniform3fv(u.uEye, lay.eye); gl.uniform3fv(u.uC0, lay.c0); gl.uniform3fv(u.uCx, lay.cx); gl.uniform3fv(u.uCy, lay.cy);
        gl.uniform4fv(u.uA, prims.a); gl.uniform4fv(u.uB, prims.b); gl.uniform4fv(u.uC, prims.c);
        gl.uniform2iv(u.uGrp, prims.grp); gl.uniform3fv(u.uGlo, prims.lo); gl.uniform3fv(u.uGhi, prims.hi);
        for (const [k, q] of [['uLP', 'p'], ['uLU', 'u'], ['uLV', 'v'], ['uLN', 'n'], ['uLe', 'le']]) gl.uniform3fv(u[k], lamps.flat(q));
        gl.uniform4i(u.uLoops, 2, lamps.length, 3, 4);
        gl.uniform1f(u.uExposure, scene.exposure);
        if (u.uSkyOut) gl.uniform1f(u.uSkyOut, scene.sky && !lay.strip ? 1 : 0);
        if (u.uSgn) gl.uniform1f(u.uSgn, lay.sgn);
        if (u.uStrip) gl.uniform1f(u.uStrip, lay.strip ? 1 : 0);
        if (u.uTab) gl.uniform4f(u.uTab, lay.FL, lay.OY, lay.gap / 2, lay.duo ? 1 : 0);
        if (u.uPlate) gl.uniform4fv(u.uPlate, prims.plates);
        if (u.uWell) gl.uniform4fv(u.uWell, prims.wells); if (u.uLab) gl.uniform4fv(u.uLab, prims.labels); if (u.uLabK) gl.uniform2fv(u.uLabK, prims.labelK);
        if (u.uAbove) gl.uniform1f(u.uAbove, lay.view === 0 ? (lay.duo ? 2 : 1) : 0);
        gl.uniform1f(u.uVig, lay.strip || (lay.view === 0 && lay.duo) ? 0 : scene.vignette); // dark corners would show at the seam
        gl.uniform1f(u.uLens, lay.view === 0 ? 0 : 0.0045);
        gl.uniform1f(u.uFocus, lay.pitch ? lay.eye[2] / (Math.sin(lay.pitch) + 1e-3) : 1); // sharp over the table, a little soft in the room behind
        if (u.uAtlas) kit.bindTexture(u.uAtlas, 0, atlas);
        if (u.uNoi) kit.bindTexture(u.uNoi, 3, noise);
        if (u.uFbm) kit.bindTexture(u.uFbm, 4, fbmTab);
        if (sky) { kit.bindTexture(u.uNeb, 1, sky.nebTex); kit.bindTexture(u.uGal, 2, sky.galTex); }
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
        gl.enable(gl.SCISSOR_TEST);
        for (let k = 0; k < units && pic.busy; k++) {
          const y0 = Math.floor((H * band) / BANDS), y1 = Math.floor((H * (band + 1)) / BANDS);
          gl.scissor(0, y0, W, y1 - y0);
          gl.uniform1i(u.uS, pic.n);
          gl.blendColor(0, 0, 0, 1 / (pic.n + 1));
          tri();
          if (++band === BANDS) { band = 0; if (++pic.n >= goal) pic.busy = false; }
        }
        gl.disable(gl.SCISSOR_TEST);
        gl.disable(gl.BLEND);
        if (!pic.busy) resolve();
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.depthMask(true);
        fences.push(gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0));
        gl.flush();
        return true;
      },
      /** Put the picture on the canvas (colour only). */
      blit(over) {
        const t = done || acc;
        if (!t) return;
        if (over) { over(t, t === acc); return; } // Cosmic: with its sky (view-sky.js)
        gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.disable(gl.BLEND);
        pBlit.use();
        kit.bindTexture(pBlit.u.uT, 0, t.tex);
        gl.uniform1f(pBlit.u.uLin, t === acc ? 1 : 0); gl.uniform1f(pBlit.u.uStrip, lay.strip ? 1 : 0);
        if (lay.strip) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); }
        tri();
        gl.disable(gl.BLEND);
        gl.depthMask(true);
      },
      dispose() { pic.busy = false; acc = drop(acc); done = drop(done); unfence(); },
    };
    return pic;
  }

  return {
    start,
    /** Nothing is being made: the scene's prints are painted again when they are next wanted. */
    rest() { if (atlas) atlas.dispose(); atlas = null; atlasFor = ''; },
    dispose() { if (kit.lost) return; gl.deleteVertexArray(vao); for (const k in progs) gl.deleteProgram(progs[k].p); },
  };
}

// ---------------------------------------------------------------------------------------------
// Scene lists

/**
 * Collects boxes and rods in groups: 0 the table and the handle board, 1 the undercarriage, 2 what stands in the room,
 * 3 its walls, behind everything (they are seen, but no ray looking for a lamp is tried against them).
 */
export function primList() {
  const g = [[], [], [], []];
  const o = {
    g, plates: [], wells: [], labels: [], // see uWell and uLab above
    /** c middle, h half sizes, mat, bevel, tilt about x (radians), tag (-1: casts no shadow) */
    box(grp, c, h, mat, bevel = 0.003, tilt = 0, tag = 0) { g[grp].push({ a: [...c, mat], b: [...h, Math.max(bevel, 1e-4)], c: [Math.cos(tilt), Math.sin(tilt), 0, tag] }); return o; },
    rod(grp, p, q, r, mat, tag = 0) { g[grp].push({ a: [...p, mat], b: [...q, r], c: [1, 0, 1, tag] }); return o; },
    done() {
      const all = g.flat();
      if (all.length > MAX_PRIM) throw new Error('too many pieces: ' + all.length);
      const r = { a: new Float32Array(MAX_PRIM * 4), b: new Float32Array(MAX_PRIM * 4), c: new Float32Array(MAX_PRIM * 4), plates: new Float32Array(8), wells: new Float32Array(16), labels: new Float32Array(16), labelK: new Float32Array(8), grp: new Int32Array(8), lo: new Float32Array(12), hi: new Float32Array(12), all };
      o.plates.slice(0, 2).forEach((q, i) => { r.plates.set(q, i * 4); }); o.wells.slice(0, 4).forEach((q, i) => { r.wells.set(q, i * 4); }); o.labels.slice(0, 4).forEach((q, i) => { r.labels.set(q.at, i * 4); r.labelK.set([q.which, q.dir], i * 2); });
      all.forEach((p, i) => { r.a.set(p.a, i * 4); r.b.set(p.b, i * 4); r.c.set(p.c, i * 4); });
      let at = 0;
      g.forEach((list, k) => {
        r.grp[k * 2] = at; at += list.length; r.grp[k * 2 + 1] = at;
        const lo = [1e3, 1e3, 1e3], hi = [-1e3, -1e3, -1e3];
        for (const p of list) for (let i = 0; i < 3; i++) {
          const rad = p.c[2] ? p.b[3] : p.c[1] && i ? Math.hypot(p.b[1], p.b[2]) : p.b[i];
          const q = p.c[2] ? [p.a[i], p.b[i]] : [p.a[i], p.a[i]];
          lo[i] = Math.min(lo[i], Math.min(...q) - rad - 1e-3); hi[i] = Math.max(hi[i], Math.max(...q) + rad + 1e-3);
        }
        r.lo.set(lo, k * 3); r.hi.set(hi, k * 3);
      });
      return r;
    },
  };
  return o;
}

/**
 * Lamps from plain words: { p, half: [a, b], aim, e: [r, g, b] }, where e is how brightly the lamp alone
 * lights a white card in the middle of the table (1: as white as the card gets before the exposure).
 */
export function makeLamps(list) {
  const out = list.map((l) => {
    const aim = l.aim || [0, 0, 0];
    let n = [aim[0] - l.p[0], aim[1] - l.p[1], aim[2] - l.p[2]];
    const d = Math.hypot(...n); n = n.map((v) => v / d);
    let u = Math.abs(n[2]) > 0.99 ? [1, 0, 0] : [-n[1], n[0], 0];
    const ul = Math.hypot(...u); u = u.map((v) => v / ul);
    const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
    const area = 4 * l.half[0] * l.half[1];
    const D = Math.hypot(...l.p), cosT = l.p[2] / D, cosL = Math.max(0.05, -(n[0] * l.p[0] + n[1] * l.p[1] + n[2] * l.p[2]) / D);
    const le = l.e.map((c) => (Math.PI * c * D * D) / (area * cosT * cosL));
    return { p: l.p, n, u: u.map((c) => c * l.half[0]), v: v.map((c) => c * l.half[1]), le, i: le.map((c) => (c * area) / Math.PI), r: Math.sqrt(area / Math.PI) };
  });
  const cache = {};
  out.flat = (k) => cache[k] || (cache[k] = new Float32Array([].concat(...out.map((l) => l[k]))));
  return out;
}

// GLSL the three scenes share: the marks on the playfield. Everything is measured from the halfway line as if the
// strip under the seam were not there, so each half has its half of the middle circle.
export const TABLE_GLSL = `
const float HW = ${f(TABLE.W / 2)}, HL = ${f(TABLE.L / 2)}, WALL = ${f(TABLE.WALL_H)}, RAMP = ${f(TABLE.CORNER)};
vec2 fold(vec2 p) { return vec2(abs(p.x), max(abs(p.y) - uTab.z, 0.0)); }
float boxLine(vec2 q, float hw, float dep) { vec2 s = vec2(q.x - hw, HL - dep - q.y); return abs(length(max(s, 0.0)) + min(max(s.x, s.y), 0.0)); }
// how far a place is from the nearest line's middle (a spot counts as one)
float lineDist(vec2 p) {
  vec2 q = fold(p);
  float d = min(q.y, abs(length(q) - 0.098));
  d = min(d, max(length(q) - 0.0055, 0.0));
  d = min(d, min(boxLine(q, 0.185, 0.150), boxLine(q, 0.128, 0.062)));
  vec2 c = q - vec2(0.0, HL - 0.108); d = min(d, max(length(c) - 0.0035, 0.0));
  if (q.y < HL - 0.148) d = min(d, abs(length(c) - 0.075));
  return d;
}
float lineMask(vec2 p, float w, float soft) { return 1.0 - smoothstep(w - soft, w + soft, lineDist(p)); }
// the corner's ramp: how far inside its edge a place is (metres, negative outside)
float ramp(vec2 p) { return (RAMP - (HW - abs(p.x)) - (uTab.x - abs(p.y))) * 0.7071; }
// which side of the cabinet's boards a ray met: 0 the top, 1 the inside over the playfield, 2 the outside
int boardSide(vec3 P, vec3 n) {
  if (n.z > 0.5) return 0;
  bool in_ = P.z > -0.02 && abs(P.x) < HW + 0.002 && abs(P.y) < uTab.x + 0.002;
  return in_ ? 1 : 2;
}
// a label's print on the handle board: the atlas's two strips (right half, from the top: defense, offense)
float labelInk(vec2 p) {
  for (int i = 0; i < 4; i++) { if (uLab[i].z <= 0.0) continue;
    vec2 q = (p - uLab[i].xy) * uLabK[i].y / uLab[i].zw; if (max(abs(q.x), abs(q.y)) > 1.0) continue;
    return textureLod(uAtlas, vec2(0.75 + q.x * 0.25, 0.0625 + uLabK[i].x * 0.125 - q.y * 0.0625), 0.0).r; }
  return 0.0;
}
// how far inside the edge of its board a place is
float plateIn(vec2 p) { float b = -1e3; for (int i = 0; i < 2; i++) { if (uPlate[i].z <= 0.0) continue; vec2 q = uPlate[i].zw - abs(p - uPlate[i].xy); b = max(b, min(q.x, q.y)); } return b; }
// distance outside the nearest well's opening (metres), and the well's number in y
vec2 wellDist(vec2 p) { float b = 1e3, k = 0.0; for (int i = 0; i < 4; i++) { if (uWell[i].z <= 0.0) continue; vec2 q = abs(p - uWell[i].xy) - uWell[i].zw; float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0); if (d < b) { b = d; k = float(i); } } return vec2(b, k); }
`;
/** Paint the two labels where labelInk looks for them. */
export function paintLabels(c, w, h, font) {
  c.save(); c.fillStyle = '#000'; c.fillRect(w / 2, 0, w / 2, h / 4); c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = font(h / 8 * 0.74);
  if ('letterSpacing' in c) c.letterSpacing = Math.round(h / 8 * 0.14) + 'px';
  ['DEFENSE', 'OFFENSE'].forEach((t, i) => c.fillText(t, w * 0.75, h / 16 + i * h / 8 + h / 160, w * 0.48));
  c.restore();
}
