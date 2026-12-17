// Rec Room miniatures: the renderer and the page-facing API (see docs/rec-room/CONTRACT-minis.md).
//
//   import { createMinis, GAMES, LIGHTS } from './minis/core.js';
//   const minis = createMinis({ maxDpr: 2, motion: 'auto' });      // null without WebGL2
//   minis.register('sample', () => model);                          // a model from the page itself
//   await minis.load();                                             // or load(['alley', 'hoops'])
//   const v = minis.view(canvas, { game: 'alley', mode: 'float' }); // v.set / pause / resume / redraw / dispose
//   const s = minis.stage(canvas, { items, extras, camera, light });// s.camera / item / pick / project / onFrame
//   minis.ready(id) minis.model(id) minis.status(id) minis.stats minis.pause() minis.resume() minis.dispose()
//
// status(id) is 'idle', 'loading', 'ready', 'missing' (no models/<id>.js) or 'error' (see minis.error(id)).
// Views and stages take a canvas with a 2D context (core owns it). One hidden WebGL2 canvas does all the
// drawing; each frame a view is rendered there and copied into the page canvas with premultiplied alpha.
// Views look from the model's frame and keep their light fixed relative to the camera (the model turns);
// a stage takes world-space lights where a camera at +Z looking toward -Z is the "camera-relative" frame.
// With `drag` on, touch-action is pan-y: a finger turns the model sideways and the page still scrolls;
// the small vertical tilt works with a mouse. Dynamic parts of one model shared by several stage items
// show the last item's shape.
//
// Sections: light presets, procedural environments, GLSL, the per-model records, the renderer
// (shadow fit, passes), views, stages, the frame loop, the public object.

import { createKit, mat4 } from '../../../gl/kit.js';

export const GAMES = ['shuffleboard', 'darts', 'bowling', 'cornhole', 'alley', 'hoops'];

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wrapPi = (a) => a - TAU * Math.round(a / TAU);
const lin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

// ---------------------------------------------------------------------------------------------
// Light presets. Directions point toward the light, in camera-relative space for views (x right,
// y up, z toward the viewer); colours are linear. `shadow` is how dark the floor shadow gets, `soft` the tangent of the light's size (a bigger light, a softer shadow).

export const LIGHTS = {
  studio: { key: { dir: [-0.5, 0.85, 0.45], color: [2.1, 2.05, 1.95] }, rim: { dir: [0.75, 0.35, -0.6], color: [1.1, 1.2, 1.4] }, sky: [0.26, 0.28, 0.32], ground: [0.16, 0.155, 0.15], env: 'studio', envGain: 1, shadow: 0.34, soft: 0.1 },
  warm: { key: { dir: [-0.35, 0.9, 0.45], color: [2.6, 1.75, 0.95] }, rim: { dir: [0.75, 0.3, -0.6], color: [0.9, 0.55, 0.3] }, sky: [0.22, 0.16, 0.12], ground: [0.16, 0.1, 0.07], env: 'warm', envGain: 1, shadow: 0.5 },
  arcade: { key: { dir: [-0.4, 0.7, 0.6], color: [0.55, 0.5, 0.75] }, rim: { dir: [0.85, 0.25, -0.5], color: [2.2, 0.35, 1.7] }, sky: [0.05, 0.07, 0.17], ground: [0.12, 0.02, 0.1], env: 'arcade', envGain: 1, shadow: 0.55, soft: 0.14 },
  dusk: { key: { dir: [-0.85, 0.28, 0.45], color: [3.0, 1.55, 0.75] }, rim: { dir: [0.5, 0.55, -0.65], color: [0.35, 0.55, 1.1] }, sky: [0.14, 0.2, 0.38], ground: [0.12, 0.08, 0.09], env: 'dusk', envGain: 1, shadow: 0.5, soft: 0.05 },
};

const unit = (d) => { const l = Math.hypot(d[0], d[1], d[2]) || 1; return new Float32Array([d[0] / l, d[1] / l, d[2] / l]); };
const lightCache = new WeakMap();

function resolveLight(l) {
  if (typeof l === 'string') l = LIGHTS[l] || LIGHTS.studio;
  let r = lightCache.get(l);
  if (!r) {
    const b = LIGHTS.studio;
    r = {
      keyDir: unit((l.key || b.key).dir), keyCol: new Float32Array((l.key || b.key).color),
      rimDir: unit((l.rim || b.rim).dir), rimCol: new Float32Array((l.rim || b.rim).color),
      sky: new Float32Array(l.sky || b.sky), ground: new Float32Array(l.ground || b.ground),
      env: l.env || 'studio', envGain: l.envGain == null ? 1 : l.envGain, shadow: l.shadow == null ? 0.45 : l.shadow, soft: l.soft == null ? 0.1 : l.soft,
    };
    lightCache.set(l, r);
  }
  return r;
}

// ---------------------------------------------------------------------------------------------
// Procedural environments: radiance (linear, HDR) on an equirectangular grid, az 0 = straight ahead
// (-Z), +az toward +X. Softboxes are rectangles or discs with a feathered edge. The grid and its blurred
// mip chain are built in JS and uploaded as half floats; roughness picks the mip.

const ENV_W = 512;
const ENV_H = 256;
const rect = (az, el, hw, hh, col, f = 6) => ({ k: 0, az: az * DEG, el: el * DEG, hw: hw * DEG, hh: hh * DEG, f: f * DEG, col });
const disc = (az, el, r, col, f = 8) => ({ k: 1, az: az * DEG, el: el * DEG, r: r * DEG, f: f * DEG, col });

const ENV_DEFS = {
  studio: {
    zenith: [0.1, 0.105, 0.12], horizon: [0.3, 0.31, 0.33], ground: [0.42, 0.42, 0.43],
    lights: [rect(-132, 52, 24, 20, [8, 7.8, 7.4]), rect(-78, 10, 5, 32, [3.6, 3.6, 3.7]), rect(96, 14, 5, 32, [3.2, 3.3, 3.5]),
      rect(0, 24, 42, 6, [4.6, 4.6, 4.6], 5), disc(10, 84, 22, [2.6, 2.6, 2.7]), rect(150, 8, 30, 12, [1.1, 1.1, 1.15], 14)],
  },
  warm: {
    zenith: [0.04, 0.025, 0.018], horizon: [0.2, 0.11, 0.065], ground: [0.16, 0.09, 0.05],
    lights: [disc(-100, 58, 9, [12, 6.2, 2.2]), disc(35, 62, 9, [12, 6.2, 2.2]), disc(165, 56, 9, [12, 6.2, 2.2]),
      rect(85, 12, 12, 16, [0.9, 1.2, 1.7], 10), rect(0, 20, 50, 6, [2.2, 1.2, 0.5], 8), rect(-150, 8, 25, 10, [1.2, 0.7, 0.35], 12)],
  },
  arcade: {
    zenith: [0.012, 0.01, 0.03], horizon: [0.03, 0.025, 0.07], ground: [0.16, 0.025, 0.13],
    lights: [rect(-70, 14, 4, 40, [7, 0.6, 4.6], 4), rect(82, 10, 4, 40, [0.3, 3.6, 6.4], 4), rect(0, 12, 60, 3, [2.2, 0.5, 3.2], 4),
      disc(-150, 50, 18, [0.9, 0.2, 1.4], 14), rect(165, 20, 12, 18, [0.2, 1.6, 2.4], 8)],
  },
  dusk: {
    zenith: [0.06, 0.1, 0.26], horizon: [0.95, 0.42, 0.22], ground: [0.1, 0.07, 0.08],
    lights: [disc(-58, 9, 5.5, [60, 26, 8], 4), disc(-58, 12, 26, [3.2, 1.3, 0.4], 22), rect(0, 4, 90, 7, [1.6, 0.7, 0.35], 8), rect(70, 36, 30, 14, [0.5, 0.7, 1.4], 20)],
  },
};

function paintEnv(def) {
  const base = new Float32Array(ENV_W * ENV_H * 4);
  const Ls = def.lights.map((l) => ({ ...l, c: Math.cos(l.el), s: Math.sin(l.el), d: [Math.cos(l.el) * Math.sin(l.az), Math.sin(l.el), -Math.cos(l.el) * Math.cos(l.az)] }));
  for (let y = 0; y < ENV_H; y++) {
    const el = (0.5 - (y + 0.5) / ENV_H) * Math.PI;
    const sy = Math.sin(el), cy = Math.cos(el);
    for (let x = 0; x < ENV_W; x++) {
      const az = ((x + 0.5) / ENV_W - 0.5) * TAU;
      let r, g, b;
      if (sy >= 0) {
        const t = Math.pow(sy, 0.6);
        r = mix(def.horizon[0], def.zenith[0], t); g = mix(def.horizon[1], def.zenith[1], t); b = mix(def.horizon[2], def.zenith[2], t);
      } else {
        const t = Math.min(1, -sy * 2.5);
        r = mix(def.horizon[0], def.ground[0], t); g = mix(def.horizon[1], def.ground[1], t); b = mix(def.horizon[2], def.ground[2], t);
      }
      const dx = cy * Math.sin(az), dz = -cy * Math.cos(az);
      for (const l of Ls) {
        let m;
        if (l.k === 0) {
          const ex = Math.abs(wrapPi(az - l.az)) * l.c, ey = Math.abs(el - l.el);
          m = (1 - smooth(l.hw - l.f, l.hw, ex)) * (1 - smooth(l.hh - l.f, l.hh, ey));
        } else {
          const dp = dx * l.d[0] + sy * l.d[1] + dz * l.d[2];
          m = dp > Math.cos(l.r + 0.1) ? 1 - smooth(l.r - l.f, l.r, Math.acos(Math.min(1, dp))) : 0;
        }
        if (m > 0) { r += l.col[0] * m; g += l.col[1] * m; b += l.col[2] * m; }
      }
      const i = (y * ENV_W + x) * 4;
      base[i] = r; base[i + 1] = g; base[i + 2] = b; base[i + 3] = 1;
    }
  }
  // the mip chain: halve, then a [1 2 1] blur each way, so each level is smoother than a plain box
  const levels = [{ w: ENV_W, h: ENV_H, data: base }];
  for (let w = ENV_W, h = ENV_H; w > 1 || h > 1;) {
    const src = levels[levels.length - 1];
    const w2 = Math.max(1, w >> 1), h2 = Math.max(1, h >> 1);
    const dst = new Float32Array(w2 * h2 * 4);
    for (let y = 0; y < h2; y++) {
      for (let x = 0; x < w2; x++) {
        for (let c = 0; c < 3; c++) {
          const x0 = Math.min(w - 1, x * 2), x1 = Math.min(w - 1, x * 2 + 1), y0 = Math.min(h - 1, y * 2), y1 = Math.min(h - 1, y * 2 + 1);
          dst[(y * w2 + x) * 4 + c] = (src.data[(y0 * w + x0) * 4 + c] + src.data[(y0 * w + x1) * 4 + c] + src.data[(y1 * w + x0) * 4 + c] + src.data[(y1 * w + x1) * 4 + c]) / 4;
        }
        dst[(y * w2 + x) * 4 + 3] = 1;
      }
    }
    blur121(dst, w2, h2);
    levels.push({ w: w2, h: h2, data: dst });
    w = w2; h = h2;
  }
  return levels;
}

function blur121(a, w, h) {
  const t = new Float32Array(a.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
    t[(y * w + x) * 4 + c] = (a[(y * w + ((x + w - 1) % w)) * 4 + c] + 2 * a[(y * w + x) * 4 + c] + a[(y * w + ((x + 1) % w)) * 4 + c]) / 4;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
    a[(y * w + x) * 4 + c] = (t[(Math.max(0, y - 1) * w + x) * 4 + c] + 2 * t[(y * w + x) * 4 + c] + t[(Math.min(h - 1, y + 1) * w + x) * 4 + c]) / 4;
  }
}

// ---------------------------------------------------------------------------------------------
// GLSL

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DShadow;
`;

const IGN = `float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }`;

const SHADOW = `
uniform sampler2DShadow uSh;
uniform mat4 uShVP;
uniform vec4 uShInfo;   // 1 / size, soft radius (texels), texel (metres), on
float shadowAt(vec3 P, vec3 N, vec3 L, float rad) {
  if (uShInfo.w < 0.5) return 1.0;
  float ndl = clamp(dot(N, L), 0.0, 1.0);
  vec3 q = P + N * uShInfo.z * (1.5 + 3.0 * (1.0 - ndl));
  vec3 sc = (uShVP * vec4(q, 1.0)).xyz * 0.5 + 0.5;
  if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0) return 1.0;
  float a = ign(gl_FragCoord.xy) * 6.2831853;
  float r = rad * uShInfo.x;
  float s = 0.0;
  for (int i = 0; i < 12; i++) {
    float fi = float(i);
    float rr = sqrt((fi + 0.5) / 12.0);
    float th = fi * 2.3999632 + a;
    s += texture(uSh, vec3(sc.xy + vec2(cos(th), sin(th)) * rr * r, sc.z - 0.0006));
  }
  return s / 12.0;
}`;

const VS_DEPTH = `${HEAD}
layout(location = 0) in vec3 aPos;
layout(location = 2) in vec2 aUV;
uniform mat4 uVP;
uniform mat4 uModel;
out vec2 vUV;
void main() { vUV = aUV; gl_Position = uVP * uModel * vec4(aPos, 1.0); }`;

const FS_DEPTH = `${HEAD}
${IGN}
in vec2 vUV;
uniform sampler2D uMap;
uniform vec2 uCut;   // mode (1 cutout, 2 blend), opacity
out vec4 o;
void main() {
  if (uCut.x > 0.5) {
    float a = texture(uMap, vUV).a;
    if (uCut.x < 1.5) { if (a < 0.5) discard; }
    else if (ign(gl_FragCoord.xy) > a * uCut.y) discard;
  }
  o = vec4(1.0);
}`;

const VS_MAIN = `${HEAD}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNrm;
layout(location = 2) in vec2 aUV;
uniform mat4 uVP;
uniform mat4 uModel;
uniform mat3 uNM;
out vec3 vP;
out vec3 vN;
out vec2 vUV;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vP = w.xyz;
  vN = uNM * aNrm;
  vUV = aUV;
  gl_Position = uVP * w;
}`;

const FS_MAIN = `${HEAD}
${IGN}
${SHADOW}
in vec3 vP;
in vec3 vN;
in vec2 vUV;
uniform sampler2D uMap;
uniform sampler2D uEm;
uniform sampler2D uEnv;
uniform vec3 uEye;
uniform vec3 uKDir, uKCol, uRDir, uRCol, uSky, uGround;
uniform float uEnvGain, uEnvLods, uExposure, uShSoft;
uniform mat3 uEnvRot;
uniform vec3 uColor;
uniform vec4 uPBR;     // rough, metal, coat, opacity
uniform vec3 uEmis;
uniform float uMode;   // 0 solid, 1 cutout, 2 blend
out vec4 fragColor;

vec3 envAt(vec3 d, float lod) {
  d = uEnvRot * d;
  vec2 uv = vec2(atan(d.x, -d.z) * 0.15915494 + 0.5, acos(clamp(d.y, -1.0, 1.0)) * 0.31830989);
  return textureLod(uEnv, uv, lod).rgb * uEnvGain;
}
float roughLod(float r) { return uEnvLods * pow(r, 0.8); }

vec3 envBRDF(vec3 f0, float rough, float nv) {
  const vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022);
  const vec4 c1 = vec4(1.0, 0.0425, 1.04, -0.04);
  vec4 r = rough * c0 + c1;
  float a004 = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  vec2 ab = vec2(-1.04, 1.04) * a004 + r.zw;
  return f0 * ab.x + ab.y;
}

// GGX with a Kelemen visibility, times n.l (the light colour is applied by the caller)
vec3 specGGX(vec3 L, vec3 N, vec3 V, vec3 f0, float rough) {
  vec3 H = normalize(L + V);
  float nh = max(dot(N, H), 0.0), lh = max(dot(L, H), 0.0), nl = max(dot(N, L), 0.0);
  float a = rough * rough, a2 = a * a;
  float d = nh * nh * (a2 - 1.0) + 1.0;
  float D = a2 / (3.14159265 * d * d);
  vec3 F = f0 + (1.0 - f0) * pow(1.0 - lh, 5.0);
  return D * F * (0.25 / max(lh * lh, 0.04)) * nl;
}

vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
vec3 toSrgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }

void main() {
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uEye - vP);
  float nv = clamp(dot(N, V), 0.001, 1.0);
  vec4 tx = texture(uMap, vUV);
  vec3 albedo = uColor * tx.rgb;
  float alpha = uMode > 1.5 ? tx.a * uPBR.w : uMode > 0.5 ? smoothstep(0.15, 0.5, tx.a) : 1.0;
  if (uMode > 0.5 && alpha < 0.03) discard;
  float rough = clamp(uPBR.x, 0.04, 1.0);
  float metal = uPBR.y;
  float coat = uPBR.z;
  vec3 f0 = mix(vec3(0.04), albedo, metal);
  vec3 diff = albedo * (1.0 - metal);

  float ndl = max(dot(N, uKDir), 0.0);
  float sh = ndl > 0.0 ? shadowAt(vP, N, uKDir, uShSoft) : 0.0;
  vec3 amb = mix(uGround, uSky, N.y * 0.5 + 0.5) + envAt(N, uEnvLods - 2.5) * 0.3;
  vec3 body = diff * (uKCol * ndl * sh + uRCol * max(dot(N, uRDir), 0.0) * 0.7 + amb);

  vec3 refl = specGGX(uKDir, N, V, f0, max(rough, 0.25)) * uKCol * sh * 0.5;
  refl += specGGX(uRDir, N, V, f0, max(rough, 0.25)) * uRCol * 0.5;
  vec3 R = reflect(-V, N);
  refl += envAt(R, roughLod(rough)) * envBRDF(f0, rough, nv);
  if (coat > 0.0) {
    float fc = 0.04 + 0.96 * pow(1.0 - nv, 5.0);
    vec3 cs = envAt(R, roughLod(0.07)) * fc + specGGX(uKDir, N, V, vec3(0.04), 0.22) * uKCol * sh;
    body *= 1.0 - coat * fc;
    refl *= 1.0 - coat * fc;
    refl += cs * coat;
  }
  vec3 em = uEmis * (max(max(texture(uEm, vUV).r, texture(uEm, vUV).g), texture(uEm, vUV).b));
  if (uMode > 0.5 && uMode < 1.5) refl *= alpha;
  vec3 lit = (body + em) * alpha + refl;
  float aOut = uMode > 1.5 ? clamp(alpha + dot(refl, vec3(0.3, 0.5, 0.2)), 0.0, 1.0) : alpha;
  vec3 c = toSrgb(aces(lit * uExposure));
  c += (ign(gl_FragCoord.xy + 7.0) - 0.5) / 255.0;
  fragColor = vec4(c, aOut);
}`;

const VS_FLOOR = `${HEAD}
uniform mat4 uVP;
uniform vec3 uBox;   // centre x, centre z, half size
out vec3 vP;
void main() {
  vec2 q = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  vP = vec3(uBox.x + q.x * uBox.z, 0.0, uBox.y + q.y * uBox.z);
  gl_Position = uVP * vec4(vP, 1.0);
}`;

const FS_FLOOR = `${HEAD}
${IGN}
${SHADOW}
in vec3 vP;
uniform sampler2D uShD;   // the key's depth, read raw to find the blockers
uniform sampler2D uTop;   // the lowest surface above each point of the floor, seen from above
uniform mat4 uTopVP;
uniform vec4 uTopInfo;    // top y, height range, half extent (m), object radius (m)
uniform vec3 uKDir;
uniform vec3 uPen;        // light size (tan), depth range (m), blocker search radius (texels)
uniform vec3 uFloor;      // shadow darkness, contact darkness, halo darkness
uniform vec3 uFade;       // centre x, z, fade radius
out vec4 o;

// a shadow whose blur grows with the distance to what blocks the light
float softShadow(vec3 P) {
  vec3 q = P + vec3(0.0, 1.0, 0.0) * uShInfo.z * 1.5;
  vec3 sc = (uShVP * vec4(q, 1.0)).xyz * 0.5 + 0.5;
  if (uShInfo.w < 0.5 || sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0) return 1.0;
  float a = ign(gl_FragCoord.xy) * 6.2831853;
  float sum = 0.0, n = 0.0;
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    float rr = sqrt((fi + 0.5) / 8.0);
    float th = fi * 2.3999632 + a;
    float d = texture(uShD, sc.xy + vec2(cos(th), sin(th)) * rr * uPen.z * uShInfo.x).r;
    if (d < sc.z - 0.0008) { sum += d; n += 1.0; }
  }
  if (n < 0.5) return 1.0;
  float pen = (sc.z - sum / n) * uPen.y * uPen.x;
  return shadowAt(P, vec3(0.0, 1.0, 0.0), uKDir, clamp(pen / uShInfo.z, 1.5, uPen.z));
}

float topAt(vec2 uv) {
  float d = texture(uTop, uv).r;
  return d < 0.0001 ? 1000.0 : uTopInfo.x - d * uTopInfo.y;
}

void main() {
  float a = (1.0 - softShadow(vP)) * uFloor.x;
  vec2 uv = (uTopVP * vec4(vP, 1.0)).xy * 0.5 + 0.5;
  float R = uTopInfo.w;
  float per = 0.5 / uTopInfo.z;
  float ang = ign(gl_FragCoord.xy + 3.0) * 6.2831853;
  float oc = 0.0, oh = 0.0;
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    float rr = sqrt((fi + 0.5) / 8.0);
    float th = fi * 2.3999632 + ang;
    vec2 dir = vec2(cos(th), sin(th)) * rr;
    oc += 1.0 - smoothstep(0.0, 0.05 * R, topAt(uv + dir * 0.04 * R * per));
    oh += 1.0 - smoothstep(0.05 * R, 0.8 * R, topAt(uv + dir * 0.35 * R * per));
  }
  float ao = 1.0 - (1.0 - oc / 8.0 * uFloor.y) * (1.0 - oh / 8.0 * uFloor.z);
  a = 1.0 - (1.0 - a) * (1.0 - ao);
  a *= 1.0 - smoothstep(uFade.z * 0.5, uFade.z, length(vP.xz - uFade.xy));
  if (a > 0.002) a += (ign(gl_FragCoord.xy) - 0.5) / 255.0;
  o = vec4(0.0, 0.0, 0.0, clamp(a, 0.0, 1.0));
}`;

// ---------------------------------------------------------------------------------------------
// The public object

export function createMinis(opts = {}) {
  if (typeof document === 'undefined') return null;
  const maxDpr = opts.maxDpr || 2;
  const motionOpt = opts.motion || 'auto';
  const syncStats = !!opts.syncStats;   // read a pixel back so a frame's time includes the GPU (measuring only)

  const hidden = document.createElement('canvas');
  hidden.width = hidden.height = 64;
  let kit;
  try {
    kit = createKit(hidden, { alpha: true, antialias: true, onLost: () => { glReady = false; }, onRestored: restoreGL });
  } catch (e) {
    console.warn('minis: no WebGL2', e && e.message);
    return null;
  }
  const gl = kit.gl;

  const reduceMq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const motionOn = () => motionOpt === 'always' || (motionOpt === 'auto' && !(reduceMq && reduceMq.matches));

  const builders = new Map();   // id -> build function (registered by a page)
  const recs = new Map();       // id -> record (ready models)
  const state = new Map();      // id -> { status, error, promise }
  const targets = [];           // views and stages
  const stats = { fps: 0, ms: 0, views: 0, calls: 0, tris: 0 };
  let disposed = false, paused = false, glReady = false, raf = 0;

  // --- GPU resources -------------------------------------------------------------------------
  let P = null;                 // programs
  let dummy = null;             // 1x1 white
  let shadowT = null, topT = null;   // { size, target }
  let samplers = null;          // compare (PCF) and raw
  const envTex = new Map();     // env name -> { tex, lods }
  let meshes = new WeakMap();   // geometry -> kit mesh
  let texs = new WeakMap();     // canvas -> { clamp, repeat, mask }

  function initGL() {
    P = {
      main: kit.program(VS_MAIN, FS_MAIN),
      depth: kit.program(VS_DEPTH, FS_DEPTH),
      floor: kit.program(VS_FLOOR, FS_FLOOR),
    };
    gl.useProgram(P.main.p);
    gl.uniform1i(P.main.u.uMap, 0); gl.uniform1i(P.main.u.uEm, 1); gl.uniform1i(P.main.u.uSh, 2); gl.uniform1i(P.main.u.uEnv, 3);
    gl.useProgram(P.depth.p);
    gl.uniform1i(P.depth.u.uMap, 0);
    gl.useProgram(P.floor.p);
    gl.uniform1i(P.floor.u.uSh, 2); gl.uniform1i(P.floor.u.uShD, 4); gl.uniform1i(P.floor.u.uTop, 5);
    const cmp = gl.createSampler(), raw = gl.createSampler();
    gl.samplerParameteri(cmp, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.samplerParameteri(cmp, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.samplerParameteri(cmp, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.samplerParameteri(cmp, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) { gl.samplerParameteri(cmp, p, gl.CLAMP_TO_EDGE); gl.samplerParameteri(raw, p, gl.CLAMP_TO_EDGE); }
    gl.samplerParameteri(raw, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.samplerParameteri(raw, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.samplerParameteri(raw, gl.TEXTURE_COMPARE_MODE, gl.NONE);
    gl.bindSampler(2, cmp); gl.bindSampler(4, raw); gl.bindSampler(5, raw);
    samplers = [cmp, raw];
    dummy = kit.texture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) }, { mipmap: false });
    shadowT = null; topT = null;
    envTex.clear();
    meshes = new WeakMap();
    texs = new WeakMap();
    glReady = true;
  }

  function envFor(name) {
    let e = envTex.get(name);
    if (!e) {
      const levels = paintEnv(ENV_DEFS[name] || ENV_DEFS.studio);
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texStorage2D(gl.TEXTURE_2D, levels.length, gl.RGBA16F, ENV_W, ENV_H);
      levels.forEach((l, i) => gl.texSubImage2D(gl.TEXTURE_2D, i, 0, 0, l.w, l.h, gl.RGBA, gl.FLOAT, l.data));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      e = { tex, lods: levels.length - 1 };
      envTex.set(name, e);
    }
    return e;
  }

  function shadowTarget(size) {
    if (!shadowT || shadowT.size !== size) {
      if (shadowT) shadowT.target.dispose();
      shadowT = { size, target: kit.shadowTarget(size) };
    }
    return shadowT.target;
  }

  function topTarget(size) {
    if (!topT || topT.size !== size) {
      if (topT) topT.target.dispose();
      topT = { size, target: kit.shadowTarget(size) };
    }
    return topT.target;
  }

  function meshFor(part) {
    const g = part.geometry;
    let m = meshes.get(g);
    if (!m) {
      const nv = g.position.length / 3;
      m = kit.mesh({ position: g.position, normal: g.normal || new Float32Array(nv * 3), uv: g.uv || new Float32Array(nv * 2), index: g.index, dynamic: !!part.dynamic });
      meshes.set(g, m);
    }
    return m;
  }

  function texFor(canvas, repeat, mask) {
    let e = texs.get(canvas);
    if (!e) { e = {}; texs.set(canvas, e); }
    const key = mask ? 'mask' : repeat ? 'repeat' : 'clamp';
    if (!e[key]) e[key] = kit.texture(canvas, { mipmap: true, repeat: !!repeat, srgb: !mask, aniso: 8 });
    return e[key];
  }

  // --- model records -------------------------------------------------------------------------
  // A record is a model plus what the renderer needs: normalised materials, parts with their GL meshes
  // and node matrices, the draw order, and the `out` object passed to pose().

  function boundsOf(model) {
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (const p of model.parts) for (let k = 0; k < p.geometry.position.length; k += 3) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p.geometry.position[k + a]); hi[a] = Math.max(hi[a], p.geometry.position[k + a]); }
    return { min: lo, max: hi };
  }

  function makeRecord(model) {
    const rec = { model, mats: [], matIndex: {}, parts: [], nodes: new Map(), nodeList: [], solid: [], cutout: [], blend: [], dynamic: [], glow: null, tris: 0 };
    for (const [name, m] of Object.entries(model.materials || {})) {
      const c = m.color || [1, 1, 1];
      rec.matIndex[name] = rec.mats.length;
      rec.mats.push({
        name, def: m, color: [lin(c[0]), lin(c[1]), lin(c[2])], rough: m.rough == null ? 0.6 : m.rough, metal: m.metal || 0, coat: m.coat || 0,
        em: m.emissive || [0, 0, 0], cutout: !!m.cutout, blend: !!m.blend, opacity: m.opacity == null ? 1 : m.opacity, twoSided: !!m.twoSided,
        shadow: m.shadow !== false, mode: m.blend ? 2 : m.cutout ? 1 : 0, repeat: !!m.repeat, map: m.map || null, emMap: m.emissiveMap || null,
      });
    }
    rec.glow = new Float32Array(rec.mats.length).fill(1);
    if (!model.bounds) model.bounds = boundsOf(model);
    const nodeOf = (name) => {
      let n = rec.nodes.get(name);
      if (!n) { n = mat4.create(); rec.nodes.set(name, n); rec.nodeList.push(n); }
      return n;
    };
    model.parts.forEach((part, i) => {
      const mi = rec.matIndex[part.material];
      if (mi === undefined) { console.warn('minis: part with unknown material', part.material, 'in', model.id); return; }
      const g = part.geometry;
      const p = { part, mat: mi, nodeMat: part.node ? nodeOf(part.node) : null, tris: g.index.length / 3, center: [0, 0, 0], dirty: false, mesh: null };
      let lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
      for (let k = 0; k < g.position.length; k += 3) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], g.position[k + a]); hi[a] = Math.max(hi[a], g.position[k + a]); }
      p.center = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
      rec.parts.push(p);
      if (part.dynamic) rec.dynamic.push(p);
    });
    rec.parts.forEach((p, i) => (rec.mats[p.mat].blend ? rec.blend : rec.mats[p.mat].cutout ? rec.cutout : rec.solid).push(i));
    for (const list of [rec.solid, rec.cutout]) list.sort((a, b) => rec.parts[a].mat - rec.parts[b].mat || a - b);
    rec.out = {
      node: (name) => nodeOf(name),
      glow: (name, k) => { const i = rec.matIndex[name]; if (i !== undefined) rec.glow[i] *= k; },
      touch: (part) => { for (const p of rec.dynamic) if (p.part === part) p.dirty = true; },
    };
    uploadRecord(rec);
    return rec;
  }

  function uploadRecord(rec) {
    for (const p of rec.parts) p.mesh = meshFor(p.part);
    for (const m of rec.mats) {
      m.mapTex = m.map ? texFor(m.map, m.repeat, false) : dummy;
      m.emTex = m.emMap ? texFor(m.emMap, m.repeat, true) : dummy;
    }
    rec.tris = rec.parts.reduce((s, p) => s + p.tris, 0);
  }

  // An item is a model placed in a scene: its transform and the world matrices of its parts.
  function makeItem(rec) {
    const n = rec.parts.length;
    const it = { rec, G: mat4.create(), yaw: 0, scale: 1, lift: 0, world: new Float32Array(n * 16), nm: new Float32Array(n * 9), vis: new Uint8Array(n), glow: new Float32Array(rec.mats.length), worldV: [], nmV: [] };
    for (let i = 0; i < n; i++) { it.worldV.push(it.world.subarray(i * 16, i * 16 + 16)); it.nmV.push(it.nm.subarray(i * 9, i * 9 + 9)); }
    return it;
  }

  function poseItem(it, t) {
    const rec = it.rec, model = rec.model;
    for (let i = 0; i < rec.nodeList.length; i++) mat4.identity(rec.nodeList[i]);
    rec.glow.fill(1);
    if (model.pose) model.pose(t, rec.out);
    it.glow.set(rec.glow);
    for (const p of rec.dynamic) {
      if (!p.dirty) continue;
      p.mesh.update('position', p.part.geometry.position);
      if (p.part.geometry.normal) p.mesh.update('normal', p.part.geometry.normal);
      p.dirty = false;
    }
    const G = it.G;
    for (let i = 0; i < rec.parts.length; i++) {
      const p = rec.parts[i], w = it.worldV[i];
      if (p.nodeMat) mat4.mul(G, p.nodeMat, w); else w.set(G);
      const det = w[0] * (w[5] * w[10] - w[6] * w[9]) - w[4] * (w[1] * w[10] - w[2] * w[9]) + w[8] * (w[1] * w[6] - w[2] * w[5]);
      if (Math.abs(det) < 1e-12) it.vis[i] = 0;
      else { it.vis[i] = 1; mat4.normalMatrix(w, it.nmV[i]); }
    }
  }

  // --- the renderer --------------------------------------------------------------------------
  // S is the scene the next render() draws; callers fill it in place.
  const S = {
    items: [], w: 0, h: 0, vp: mat4.create(), view: mat4.create(), eye: new Float32Array(3), envRot: new Float32Array(9),
    light: null, exposure: 1, clear: new Float32Array(4), floor: false, shadowSize: 1024,
    keyDir: new Float32Array(3), rimDir: new Float32Array(3),
    lvp: mat4.create(), lview: mat4.create(), lproj: mat4.create(), shadowTexel: 0.003,
    center: [0, 0, 0], radius: 1,
    lo: [0, 0, 0], hi: [0, 0, 0], depthRange: 1, topVP: mat4.create(), topExt: 1, topY: 1, topH: 1, topSize: 512,
  };
  const pts = new Float32Array(3 * 16 * 64);
  const tmp3 = [0, 0, 0];
  const BL = { n: 0, item: new Uint8Array(512), part: new Uint16Array(512), dist: new Float32Array(512) };
  let frameCalls = 0, frameTris = 0;

  // The key light's box: every item's bounds and the shadows they throw on the floor.
  function fitShadow() {
    const L = S.keyDir;
    let n = 0;
    let lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    const items = S.items;
    for (let i = 0; i < items.length && n < 64 * 16 - 16; i++) {
      const b = items[i].rec.model.bounds;
      for (let c = 0; c < 8; c++) {
        mat4.transformPoint(items[i].G, c & 1 ? b.max[0] : b.min[0], c & 2 ? b.max[1] : b.min[1], c & 4 ? b.max[2] : b.min[2], tmp3);
        pts[n * 3] = tmp3[0]; pts[n * 3 + 1] = tmp3[1]; pts[n * 3 + 2] = tmp3[2];
        for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], tmp3[a]); hi[a] = Math.max(hi[a], tmp3[a]); }
        n++;
      }
    }
    S.lo = lo; S.hi = hi;
    S.center[0] = (lo[0] + hi[0]) / 2; S.center[1] = (lo[1] + hi[1]) / 2; S.center[2] = (lo[2] + hi[2]) / 2;
    S.radius = Math.max(0.05, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2);
    const ly = Math.max(L[1], 0.15);
    const nWorld = n;
    for (let i = 0; i < nWorld; i++) {   // their shadows on y = 0
      const y = Math.max(pts[i * 3 + 1], 0);
      pts[n * 3] = pts[i * 3] - L[0] * (y / ly); pts[n * 3 + 1] = 0; pts[n * 3 + 2] = pts[i * 3 + 2] - L[2] * (y / ly);
      n++;
    }
    const up = Math.abs(L[1]) > 0.98 ? [0, 0, 1] : [0, 1, 0];
    const d = S.radius * 4 + 1;
    mat4.lookAt([S.center[0] + L[0] * d, S.center[1] + L[1] * d, S.center[2] + L[2] * d], S.center, up, S.lview);
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let i = 0; i < n; i++) {
      mat4.transformPoint(S.lview, pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2], tmp3);
      x0 = Math.min(x0, tmp3[0]); x1 = Math.max(x1, tmp3[0]); y0 = Math.min(y0, tmp3[1]); y1 = Math.max(y1, tmp3[1]);
      z0 = Math.min(z0, tmp3[2]); z1 = Math.max(z1, tmp3[2]);
    }
    const pad = S.radius * 0.06 + 0.02;
    mat4.ortho(x0 - pad, x1 + pad, y0 - pad, y1 + pad, -z1 - 0.3, -z0 + 0.3, S.lproj);
    mat4.mul(S.lproj, S.lview, S.lvp);
    S.shadowTexel = Math.max(x1 - x0, y1 - y0) / S.shadowSize;
    S.depthRange = z1 - z0 + 0.6;
  }

  // The floor's contact map: straight down, the lowest surface above each point (depth func GREATER).
  function fitTop() {
    const cx = S.center[0], cz = S.center[2];
    const ext = Math.max(S.hi[0] - S.lo[0], S.hi[2] - S.lo[2]) / 2 + S.radius * 0.6;
    const top = S.hi[1] + 0.02, H = top + 0.02, m = S.topVP;
    m.fill(0);
    m[0] = 1 / ext; m[12] = -cx / ext; m[9] = 1 / ext; m[13] = -cz / ext; m[6] = -2 / H; m[14] = (2 * top) / H - 1; m[15] = 1;
    S.topExt = ext; S.topY = top; S.topH = H;
  }

  let curMat = null, curGlow = 1;
  function useMaterial(prog, m, glowK) {
    if (m === curMat && (prog !== P.main || glowK === curGlow)) return;
    curMat = m; curGlow = glowK;
    const u = prog.u;
    if (prog === P.main) {
      gl.uniform3f(u.uColor, m.color[0], m.color[1], m.color[2]);
      gl.uniform4f(u.uPBR, m.rough, m.metal, m.coat, m.opacity);
      gl.uniform3f(u.uEmis, m.em[0] * glowK, m.em[1] * glowK, m.em[2] * glowK);
      gl.uniform1f(u.uMode, m.mode);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, m.emTex.tex);
    } else {
      gl.uniform2f(u.uCut, m.mode, m.opacity);
    }
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, m.mapTex.tex);
    if (m.twoSided) gl.disable(gl.CULL_FACE); else gl.enable(gl.CULL_FACE);
  }

  function drawPart(prog, it, i, mainPass) {
    const p = it.rec.parts[i];
    useMaterial(prog, it.rec.mats[p.mat], it.glow[p.mat]);
    gl.uniformMatrix4fv(prog.u.uModel, false, it.worldV[i]);
    if (mainPass) { gl.uniformMatrix3fv(prog.u.uNM, false, it.nmV[i]); frameTris += p.tris; }
    p.mesh.draw();
    frameCalls++;
  }

  // Depth only, from the key light (nearest surface) or from above (lowest surface).
  function depthPass(target, vp, lowest) {
    if (lowest) { gl.clearDepth(0); gl.depthFunc(gl.GREATER); }
    target.begin();
    if (!lowest) { gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 2); }
    gl.disable(gl.CULL_FACE);
    gl.colorMask(false, false, false, false);
    P.depth.use();
    gl.uniformMatrix4fv(P.depth.u.uVP, false, vp);
    curMat = null;
    const items = S.items;
    for (let k = 0; k < items.length; k++) {
      const it = items[k], rec = it.rec;
      for (let i = 0; i < rec.parts.length; i++) {
        if (it.vis[i] && rec.mats[rec.parts[i].mat].shadow) drawPart(P.depth, it, i, false);
      }
    }
    gl.colorMask(true, true, true, true);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    if (lowest) { gl.clearDepth(1); gl.depthFunc(gl.LEQUAL); }
  }

  function render() {
    const w = S.w, h = S.h, items = S.items, light = S.light;
    if (w > hidden.width || h > hidden.height) {
      hidden.width = Math.max(hidden.width, w);
      hidden.height = Math.max(hidden.height, h);
    }
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);

    fitShadow();
    depthPass(shadowTarget(S.shadowSize), S.lvp, false);
    if (S.floor) { fitTop(); depthPass(topTarget(S.topSize), S.topVP, true); }
    const st = shadowTarget(S.shadowSize);

    // main pass
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, w, h);
    gl.clearColor(S.clear[0] * S.clear[3], S.clear[1] * S.clear[3], S.clear[2] * S.clear[3], S.clear[3]);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.SCISSOR_TEST);

    const env = envFor(light.env);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, st.tex);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, env.tex);
    const soft = 1.5;

    if (S.floor) {
      const f = P.floor, u = f.u;
      f.use();
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, st.tex);
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, topTarget(S.topSize).tex);
      gl.uniformMatrix4fv(u.uVP, false, S.vp);
      gl.uniform3f(u.uBox, S.center[0], S.center[2], S.radius * 4);
      gl.uniformMatrix4fv(u.uShVP, false, S.lvp);
      gl.uniform4f(u.uShInfo, 1 / S.shadowSize, 0, S.shadowTexel, 1);
      gl.uniformMatrix4fv(u.uTopVP, false, S.topVP);
      gl.uniform4f(u.uTopInfo, S.topY, S.topH, S.topExt, S.radius);
      gl.uniform3fv(u.uKDir, S.keyDir);
      gl.uniform3f(u.uPen, light.soft, S.depthRange, 26);
      gl.uniform3f(u.uFloor, light.shadow, 0.55, 0.24);
      gl.uniform3f(u.uFade, S.center[0], S.center[2], S.radius * 2.4);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      frameCalls++;
    }

    const m = P.main, u = m.u;
    m.use();
    gl.uniformMatrix4fv(u.uVP, false, S.vp);
    gl.uniformMatrix4fv(u.uShVP, false, S.lvp);
    gl.uniform4f(u.uShInfo, 1 / S.shadowSize, 0, S.shadowTexel, 1);
    gl.uniform1f(u.uShSoft, soft);
    gl.uniform3fv(u.uEye, S.eye);
    gl.uniform3fv(u.uKDir, S.keyDir); gl.uniform3fv(u.uKCol, light.keyCol);
    gl.uniform3fv(u.uRDir, S.rimDir); gl.uniform3fv(u.uRCol, light.rimCol);
    gl.uniform3fv(u.uSky, light.sky); gl.uniform3fv(u.uGround, light.ground);
    gl.uniform1f(u.uEnvGain, light.envGain); gl.uniform1f(u.uEnvLods, env.lods);
    gl.uniformMatrix3fv(u.uEnvRot, false, S.envRot);
    gl.uniform1f(u.uExposure, S.exposure);
    curMat = null;
    for (const list of ['solid', 'cutout']) {
      if (list === 'cutout') { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); }
      for (let k = 0; k < items.length; k++) {
        const it = items[k], ids = it.rec[list];
        for (let j = 0; j < ids.length; j++) if (it.vis[ids[j]]) drawPart(m, it, ids[j], true);
      }
    }
    gl.disable(gl.BLEND);
    // blended parts, back to front by part centre
    BL.n = 0;
    for (let k = 0; k < items.length && BL.n < 512; k++) {
      const it = items[k], ids = it.rec.blend;
      for (let j = 0; j < ids.length && BL.n < 512; j++) {
        const i = ids[j];
        if (!it.vis[i]) continue;
        const c = it.rec.parts[i].center;
        mat4.transformPoint(it.worldV[i], c[0], c[1], c[2], tmp3);
        const d = (tmp3[0] - S.eye[0]) ** 2 + (tmp3[1] - S.eye[1]) ** 2 + (tmp3[2] - S.eye[2]) ** 2;
        let q = BL.n++;
        while (q > 0 && BL.dist[q - 1] < d) { BL.dist[q] = BL.dist[q - 1]; BL.item[q] = BL.item[q - 1]; BL.part[q] = BL.part[q - 1]; q--; }
        BL.dist[q] = d; BL.item[q] = k; BL.part[q] = i;
      }
    }
    if (BL.n) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      for (let q = 0; q < BL.n; q++) drawPart(m, items[BL.item[q]], BL.part[q], true);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    gl.enable(gl.CULL_FACE);
  }

  function setLightWorld(light, view) {
    S.light = light;
    if (view) {
      for (const [src, dst] of [[light.keyDir, S.keyDir], [light.rimDir, S.rimDir]]) {
        dst[0] = view[0] * src[0] + view[1] * src[1] + view[2] * src[2];
        dst[1] = view[4] * src[0] + view[5] * src[1] + view[6] * src[2];
        dst[2] = view[8] * src[0] + view[9] * src[1] + view[10] * src[2];
      }
      const e = S.envRot;
      e[0] = view[0]; e[1] = view[1]; e[2] = view[2]; e[3] = view[4]; e[4] = view[5]; e[5] = view[6]; e[6] = view[8]; e[7] = view[9]; e[8] = view[10];
    } else {
      S.keyDir.set(light.keyDir); S.rimDir.set(light.rimDir);
      S.envRot.fill(0); S.envRot[0] = S.envRot[4] = S.envRot[8] = 1;
    }
  }

  // --- targets: sizing and the copy into the page canvas ---------------------------------------
  const io = typeof IntersectionObserver === 'function' ? new IntersectionObserver((es) => {
    for (const e of es) { const t = byCanvas.get(e.target); if (t) { t.visible = e.isIntersecting; if (t.visible) { t.dirty = true; wake(); } } }
  }, { rootMargin: '60px' }) : null;
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver((es) => {
    for (const e of es) { const t = byCanvas.get(e.target); if (t) { t.cssW = e.contentRect.width; t.cssH = e.contentRect.height; t.dirty = true; wake(); } }
  }) : null;
  const byCanvas = new WeakMap();

  function initTarget(t, canvas) {
    t.canvas = canvas;
    t.ctx = canvas.getContext('2d');
    t.cssW = canvas.clientWidth; t.cssH = canvas.clientHeight;
    t.visible = !io; t.paused = false; t.dirty = true; t.disposed = false; t.last = 0;
    byCanvas.set(canvas, t);
    if (io) io.observe(canvas);
    if (ro) ro.observe(canvas);
    targets.push(t);
    wake();
  }

  function releaseTarget(t) {
    t.disposed = true;
    if (io) io.unobserve(t.canvas);
    if (ro) ro.unobserve(t.canvas);
    byCanvas.delete(t.canvas);
    const i = targets.indexOf(t);
    if (i >= 0) targets.splice(i, 1);
  }

  // Sets S.w/S.h from the canvas's CSS box; false when it has no size or no 2D context.
  function sizeTarget(t) {
    if (!t.ctx || t.cssW < 1 || t.cssH < 1) return false;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    const w = Math.max(1, Math.round(t.cssW * dpr)), h = Math.max(1, Math.round(t.cssH * dpr));
    if (t.canvas.width !== w || t.canvas.height !== h) { t.canvas.width = w; t.canvas.height = h; }
    S.w = w; S.h = h;
    return true;
  }

  function blit(t) {
    const c = t.ctx;
    c.globalCompositeOperation = 'copy';
    c.drawImage(hidden, 0, hidden.height - S.h, S.w, S.h, 0, 0, S.w, S.h);
  }

  // --- views ---------------------------------------------------------------------------------
  const MODES = {
    float: { frame: 'whole', playing: false, spin: 0.45, sway: 0.55, bob: 0.03 }, // rocks about the best angle: most models have a plain back
    play: { frame: 'play', playing: true, spin: 0.45, sway: 0.22, bob: 0 },
    still: { frame: 'whole', playing: false, spin: 0, sway: 0, bob: 0 },
  };
  const EASE = 0.13;
  const eye = new Float32Array(3);
  const proj = mat4.create();

  function frameOf(model, name) {
    const f = model.frames && model.frames[name];
    if (f) return f;
    const b = model.bounds;
    return { target: [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2], radius: Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) / 2, yaw: 0.6, pitch: 0.35 };
  }

  function derive(v) {
    const m = MODES[v.opt.mode] || MODES.float, o = v.opt;
    const pick = (k) => (o[k] !== undefined ? o[k] : m[k]);
    const live = motionOn();
    v.game = o.game;
    v.frameName = pick('frame') === 'play' ? 1 : 0;
    v.playing = live && pick('playing');
    v.spin = live ? pick('spin') : 0;
    v.sway = live ? pick('sway') : 0;
    v.tgt.fb = v.frameName;
    v.tgt.bob = live ? pick('bob') : 0;
    v.tgt.yaw = o.yaw || 0; v.tgt.pitch = o.pitch || 0; v.tgt.zoom = o.zoom || 1;
    v.fov = (o.fov || 26) * DEG;
    v.lightSpec = o.light || 'studio';
    v.floorOn = o.floor !== 'none';
    v.exposure = o.exposure == null ? 1 : o.exposure;
    v.speed = o.speed == null ? 1 : o.speed;
    const phase = o.phase || 0;
    v.loopClock = (v.loopClock || 0) + phase - (v.phase || 0);
    v.phase = phase;
    v.at = o.at;
  }

  const turnAngle = (v, clock) => (v.sway ? v.sway * Math.sin(v.spin * clock) : v.spin * clock);

  function view(canvas, o) {
    const v = {
      opt: { ...o }, tgt: { fb: 0, bob: 0, yaw: 0, pitch: 0, zoom: 1 }, cur: null, turnOff: 0, dragYaw: 0, dragPitch: 0, dragging: false,
      item: null, itemRec: null, easing: false, kind: 'view',
    };
    derive(v);
    v.cur = { ...v.tgt };
    initTarget(v, canvas);
    v.animated = () => v.easing || v.dragging || v.turnOff !== 0 || v.dragYaw !== 0 || v.dragPitch !== 0 || v.playing || v.spin !== 0 || v.cur.bob > 1e-4 || v.tgt.bob > 1e-4;
    v.draw = (now, dt) => drawView(v, now, dt);
    v.api = {
      canvas,
      set(next, flags) {
        const clock = performance.now() / 1000 + v.phase;
        const a0 = turnAngle(v, clock);
        Object.assign(v.opt, next);
        derive(v);
        const a1 = turnAngle(v, clock);
        v.turnOff = wrapPi(v.turnOff + a0 - a1);
        if (flags && flags.snap) { Object.assign(v.cur, v.tgt); v.turnOff = 0; }
        if ('drag' in next) setDrag(v, !!next.drag);
        v.dirty = true; wake();
      },
      pause() { v.paused = true; },
      resume() { v.paused = false; v.dirty = true; wake(); },
      redraw() { v.dirty = true; wake(); },
      dispose() { if (!v.disposed) { releaseTarget(v); setDrag(v, false); } },
    };
    setDrag(v, !!v.opt.drag);
    return v.api;
  }

  function setDrag(v, on) {
    if (on === !!v.dragOn) return;
    v.dragOn = on;
    const c = v.canvas;
    if (!on) {
      for (const [k, f] of Object.entries(v.dragFns || {})) c.removeEventListener(k, f);
      c.style.touchAction = v.oldTouch || ''; c.style.cursor = '';
      return;
    }
    v.oldTouch = c.style.touchAction;
    c.style.touchAction = 'pan-y'; c.style.cursor = 'grab';
    let lx = 0, ly = 0;
    v.dragFns = {
      pointerdown: (e) => { v.dragging = true; lx = e.clientX; ly = e.clientY; try { c.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ } c.style.cursor = 'grabbing'; wake(); },
      pointermove: (e) => {
        if (!v.dragging) return;
        v.dragYaw += (e.clientX - lx) * 0.012;
        v.dragPitch = clamp(v.dragPitch + (e.clientY - ly) * 0.004, -0.3, 0.3);
        lx = e.clientX; ly = e.clientY; v.dirty = true; wake();
      },
      pointerup: () => { v.dragging = false; v.dragYaw = wrapPi(v.dragYaw); c.style.cursor = 'grab'; wake(); },
      pointercancel: () => { v.dragging = false; v.dragYaw = wrapPi(v.dragYaw); c.style.cursor = 'grab'; wake(); },
    };
    for (const [k, f] of Object.entries(v.dragFns)) c.addEventListener(k, f);
  }

  function drawView(v, now, dt) {
    const rec = recs.get(v.game);
    v.dirty = false;
    if (!rec || !glReady || !sizeTarget(v)) return false;
    if (v.itemRec !== rec) { v.item = makeItem(rec); v.itemRec = rec; }
    const model = rec.model, it = v.item;

    // easing of the options that change smoothly
    const k = 1 - Math.exp(-dt / EASE);
    let moving = false;
    for (const f of ['fb', 'bob', 'yaw', 'pitch', 'zoom']) {
      const d = v.tgt[f] - v.cur[f];
      if (Math.abs(d) < 1e-4) v.cur[f] = v.tgt[f]; else { v.cur[f] += d * k; moving = true; }
    }
    v.easing = moving;
    const k2 = 1 - Math.exp(-dt / 0.2);
    if (Math.abs(v.turnOff) < 1e-3) v.turnOff = 0; else v.turnOff -= v.turnOff * k2;
    if (!v.dragging) {
      if (Math.abs(v.dragYaw) < 1e-3) v.dragYaw = 0; else v.dragYaw -= v.dragYaw * (1 - Math.exp(-dt / 0.35));
      if (Math.abs(v.dragPitch) < 1e-3) v.dragPitch = 0; else v.dragPitch -= v.dragPitch * (1 - Math.exp(-dt / 0.35));
    }

    const clock = now + v.phase;
    const loop = model.loop || 1;
    if (v.playing) v.loopClock += dt * v.speed;
    const t = v.playing ? ((v.loopClock % loop) + loop) % loop : v.at == null ? model.rest || 0 : v.at;

    // camera
    const fa = frameOf(model, 'whole'), fb = frameOf(model, 'play'), b = v.cur.fb;
    const tx = mix(fa.target[0], fb.target[0], b), ty = mix(fa.target[1], fb.target[1], b), tz = mix(fa.target[2], fb.target[2], b);
    const radius = mix(fa.radius, fb.radius, b);
    const yaw = fa.yaw + wrapPi(fb.yaw - fa.yaw) * b + v.cur.yaw;
    const pitch = clamp(mix(fa.pitch, fb.pitch, b) + v.cur.pitch + v.dragPitch, -1.4, 1.4);
    const aspect = S.w / S.h;
    const tanV = Math.tan(v.fov / 2);
    const dist = (radius * 1.04) / Math.sin(Math.atan(Math.min(tanV, tanV * aspect))) / v.cur.zoom;
    const cp = Math.cos(pitch);
    eye[0] = tx + dist * cp * Math.sin(yaw); eye[1] = ty + dist * Math.sin(pitch); eye[2] = tz + dist * cp * Math.cos(yaw);
    mat4.lookAt(eye, [tx, ty, tz], [0, 1, 0], S.view);
    mat4.perspective(v.fov, aspect, Math.max(dist * 0.04, dist - radius * 3), dist + radius * 6, proj);
    mat4.mul(proj, S.view, S.vp);
    S.eye.set(eye);

    // the model: turned about the vertical through the target, lifted when floating
    const a = turnAngle(v, clock) + v.turnOff + v.dragYaw;
    const lift = v.cur.bob * radius * (1 + Math.sin(clock * 1.3));
    const c = Math.cos(a), s = Math.sin(a);
    const G = it.G;
    mat4.identity(G);
    G[0] = c; G[2] = -s; G[8] = s; G[10] = c;
    G[12] = tx - (c * tx + s * tz); G[13] = lift; G[14] = tz - (-s * tx + c * tz);
    it.yaw = a; it.lift = lift;
    poseItem(it, t);

    const light = resolveLight(v.lightSpec);
    setLightWorld(light, S.view);
    S.items.length = 0; S.items.push(it);
    S.exposure = v.exposure;
    S.clear.fill(0);
    S.floor = v.floorOn;
    S.shadowSize = Math.max(S.w, S.h) <= 420 ? 512 : 1024; S.topSize = 256;
    render();
    blit(v);
    return true;
  }

  // --- stages --------------------------------------------------------------------------------
  const stageProj = mat4.create();

  function stage(canvas, o = {}) {
    const g = {
      kind: 'stage', items: new Map(), extras: [], cam: { eye: [0, 1.5, 4], target: [0, 0.5, 0], fov: 35 }, from: null, glide: 0, glideT: 0,
      light: o.light || 'studio', exposure: o.exposure == null ? 1 : o.exposure, background: o.background || null, frameFns: [],
      floor: o.floor || ((o.extras && o.extras.length) ? 'none' : 'shadow'), vp: mat4.create(), anim: false,
    };
    if (o.camera) g.cam = { eye: [...o.camera.eye], target: [...o.camera.target], fov: o.camera.fov || 35 };
    for (const d of o.items || []) addStageItem(g, d);
    for (const m of o.extras || []) {
      const rec = makeRecord(m);
      const it = makeItem(rec);
      mat4.identity(it.G);
      poseItem(it, 0);
      g.extras.push(it);
    }
    initTarget(g, canvas);
    g.animated = () => g.glide > 0 || stageAnimated(g);
    g.draw = (now, dt) => drawStage(g, now, dt);

    const api = {
      canvas,
      camera(c, opt = {}) {
        const glide = opt.glide || 0;
        if (glide > 0) {
          g.from = { eye: [...g.cam.eye], target: [...g.cam.target], fov: g.cam.fov };
          g.to = { eye: [...c.eye], target: [...c.target], fov: c.fov || g.cam.fov };
          g.glide = glide; g.glideT = 0;
        } else {
          g.cam = { eye: [...c.eye], target: [...c.target], fov: c.fov || g.cam.fov };
          g.glide = 0;
        }
        g.dirty = true; wake();
      },
      item(id, patch) {
        const d = g.items.get(id);
        if (!d) return;
        Object.assign(d, patch);
        if (patch.pos) d.pos = [...patch.pos];
        g.dirty = true; wake();
      },
      set(next) { if (next.light) g.light = next.light; if (next.exposure != null) g.exposure = next.exposure; g.dirty = true; wake(); },
      onFrame(fn) { g.frameFns.push(fn); },
      redraw() { g.dirty = true; wake(); },
      pause() { g.paused = true; },
      resume() { g.paused = false; g.dirty = true; wake(); },
      dispose() { if (!g.disposed) releaseTarget(g); },
      project(p) {
        stageMatrices(g, g.cssW / Math.max(1, g.cssH));
        const m = g.vp;
        const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
        const x = (m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w, y = (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w;
        return { x: (x * 0.5 + 0.5) * g.cssW, y: (1 - (y * 0.5 + 0.5)) * g.cssH, visible: w > 0 && Math.abs(x) <= 1 && Math.abs(y) <= 1 };
      },
      pick(cx, cy) {
        const r = g.canvas.getBoundingClientRect();
        const nx = ((cx - r.left) / r.width) * 2 - 1, ny = 1 - ((cy - r.top) / r.height) * 2;
        stageMatrices(g, r.width / r.height);
        const inv = mat4.invert(g.vp);
        const p0 = mat4.transformPoint(inv, nx, ny, -1), p1 = mat4.transformPoint(inv, nx, ny, 1);
        const dir = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
        let best = null, bt = Infinity;
        for (const d of g.items.values()) {
          const rec = recs.get(d.game);
          if (!rec) continue;
          const bd = rec.model.bounds, c = Math.cos(d.yaw || 0), s = Math.sin(d.yaw || 0), sc = d.scale || 1;
          const q = [p0[0] - d.pos[0], p0[1] - d.pos[1], p0[2] - d.pos[2]];
          const lo = [(c * q[0] - s * q[2]) / sc, q[1] / sc, (s * q[0] + c * q[2]) / sc];
          const ld = [(c * dir[0] - s * dir[2]) / sc, dir[1] / sc, (s * dir[0] + c * dir[2]) / sc];
          let t0 = 0, t1 = Infinity;
          for (let a = 0; a < 3; a++) {
            if (Math.abs(ld[a]) < 1e-9) { if (lo[a] < bd.min[a] || lo[a] > bd.max[a]) t1 = -1; continue; }
            let ta = (bd.min[a] - lo[a]) / ld[a], tb = (bd.max[a] - lo[a]) / ld[a];
            if (ta > tb) { const x = ta; ta = tb; tb = x; }
            t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
          }
          if (t1 >= t0 && t0 < bt) { bt = t0; best = d.id; }
        }
        return best;
      },
    };
    g.api = api;
    return api;
  }

  function addStageItem(g, d) {
    g.items.set(d.id, { id: d.id, game: d.game, pos: d.pos ? [...d.pos] : [0, 0, 0], yaw: d.yaw || 0, scale: d.scale || 1, playing: !!d.playing, at: d.at, speed: d.speed == null ? 1 : d.speed, loopClock: d.phase || 0, item: null, itemRec: null });
  }

  function stageAnimated(g) {
    if (!motionOn()) return false;
    for (const d of g.items.values()) if (d.playing) return true;
    return false;
  }

  function stageMatrices(g, aspect) {
    const c = g.cam;
    mat4.lookAt(c.eye, c.target, [0, 1, 0], S.view);
    const dist = Math.hypot(c.eye[0] - c.target[0], c.eye[1] - c.target[1], c.eye[2] - c.target[2]);
    mat4.perspective(c.fov * DEG, aspect, Math.max(0.05, dist * 0.02), dist * 12 + 20, stageProj);
    mat4.mul(stageProj, S.view, g.vp);
  }

  function drawStage(g, now, dt) {
    g.dirty = false;
    if (!glReady || !sizeTarget(g)) return false;
    if (g.glide > 0) {
      g.glideT += dt;
      const t = smooth(0, 1, g.glideT / g.glide);
      for (const key of ['eye', 'target']) for (let i = 0; i < 3; i++) g.cam[key][i] = mix(g.from[key][i], g.to[key][i], t);
      g.cam.fov = mix(g.from.fov, g.to.fov, t);
      if (g.glideT >= g.glide) g.glide = 0;
    }
    stageMatrices(g, S.w / S.h);
    S.vp.set(g.vp);
    S.eye.set(g.cam.eye);
    S.items.length = 0;
    const live = motionOn();
    for (const d of g.items.values()) {
      const rec = recs.get(d.game);
      if (!rec) continue;
      if (d.itemRec !== rec) { d.item = makeItem(rec); d.itemRec = rec; }
      const it = d.item, model = rec.model, loop = model.loop || 1;
      setStageTransform(it.G, d.pos, d.yaw, d.scale);
      it.yaw = d.yaw; it.lift = 0;
      if (live && d.playing) d.loopClock += dt * d.speed;
      poseItem(it, live && d.playing ? ((d.loopClock % loop) + loop) % loop : d.at == null ? model.rest || 0 : d.at);
      S.items.push(it);
    }
    for (const it of g.extras) {
      if (it.rec.model.live) poseItem(it, now);      // an extra that says `live: true` is posed again on every draw
      S.items.push(it);
    }
    setLightWorld(resolveLight(g.light), null);
    S.exposure = g.exposure;
    if (g.background) { S.clear[0] = lin(g.background[0]); S.clear[1] = lin(g.background[1]); S.clear[2] = lin(g.background[2]); S.clear[3] = 1; }
    else S.clear.fill(0);
    S.floor = g.floor === 'shadow';
    S.shadowSize = 2048; S.topSize = 1024;
    render();
    blit(g);
    for (const fn of g.frameFns) fn(g.api);
    return true;
  }

  function setStageTransform(out, pos, yaw, s) {
    const c = Math.cos(yaw) * s, sn = Math.sin(yaw) * s;
    out[0] = c; out[1] = 0; out[2] = -sn; out[3] = 0;
    out[4] = 0; out[5] = s; out[6] = 0; out[7] = 0;
    out[8] = sn; out[9] = 0; out[10] = c; out[11] = 0;
    out[12] = pos[0]; out[13] = pos[1]; out[14] = pos[2]; out[15] = 1;
  }

  // --- the frame loop ------------------------------------------------------------------------
  let winStart = 0, winFrames = 0, winMs = 0;
  const syncPx = new Uint8Array(4);

  function wake() { if (!raf && !disposed) raf = requestAnimationFrame(frame); }

  function frame(ts) {
    raf = 0;
    if (disposed) return;
    const t0 = performance.now();
    const now = ts / 1000;
    let keep = false, drawn = 0;
    frameCalls = 0; frameTris = 0;
    if (!document.hidden && !paused && glReady && !kit.lost) {
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        if (t.paused || !t.visible) continue;
        if (t.dirty || t.animated()) {
          const dt = t.last ? Math.min(0.1, now - t.last) : 0.016;
          t.last = now;
          if (t.draw(now, dt)) drawn++;
        } else t.last = 0;
        if (t.dirty || t.animated()) keep = true;
      }
    }
    if (drawn) {
      if (syncStats) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, syncPx);   // forces the GPU to finish
      winFrames++; winMs += performance.now() - t0;
      stats.views = drawn; stats.calls = frameCalls; stats.tris = frameTris;
    }
    if (now - winStart >= 1) {
      stats.fps = Math.round((winFrames / Math.max(0.001, now - winStart)) * 10) / 10;
      stats.ms = winFrames ? Math.round((winMs / winFrames) * 100) / 100 : 0;
      winStart = now; winFrames = 0; winMs = 0;
      if (!drawn && !keep) stats.views = 0;
    }
    if (keep) raf = requestAnimationFrame(frame);
  }

  document.addEventListener('visibilitychange', onVisibility);
  function onVisibility() { if (!document.hidden) { for (const t of targets) t.dirty = true; wake(); } }
  if (reduceMq && reduceMq.addEventListener) reduceMq.addEventListener('change', onMotion);
  function onMotion() { for (const t of targets) { if (t.kind === 'view') derive(t); t.dirty = true; } wake(); }

  // --- loading models ------------------------------------------------------------------------
  const nextFrame = () => new Promise((res) => { let done = false; const f = () => { if (!done) { done = true; res(); } }; requestAnimationFrame(f); setTimeout(f, 60); });

  async function fetchModel(id) {
    const reg = builders.get(id);
    if (reg) return reg();
    const mod = await import(`./models/${id}.js`);
    return mod.build();
  }

  function setState(id, status, error) { state.set(id, { status, error: error || null }); }

  async function loadOne(id, pending) {
    if (recs.has(id)) return;
    setState(id, 'loading');
    let model;
    try {
      model = await pending;
    } catch (e) {
      const msg = String((e && e.message) || e);
      const missing = /fetch|Failed to load|error loading|Importing a module|404|Load failed/i.test(msg) && !builders.has(id);
      setState(id, missing ? 'missing' : 'error', msg);
      return;
    }
    await nextFrame();
    if (disposed) return;
    try {
      recs.set(id, makeRecord(model));
      setState(id, 'ready');
    } catch (e) {
      setState(id, 'error', String((e && e.message) || e));
      return;
    }
    for (const t of targets) if (t.game === id) t.dirty = true;
    for (const t of targets) if (t.kind === 'stage') t.dirty = true;
    wake();
  }

  function restoreGL() {
    gl.getExtension('EXT_texture_filter_anisotropic');   // extensions are off again after a restore
    initGL();
    for (const rec of recs.values()) uploadRecord(rec);
    for (const t of targets) {
      t.dirty = true;
      if (t.kind === 'stage') for (const it of t.extras) uploadRecord(it.rec);
    }
    wake();
  }

  initGL();

  const api = {
    stats,
    register(id, fn) { builders.set(id, fn); state.delete(id); recs.delete(id); },
    async load(ids = GAMES) {
      const pend = new Map();
      for (const id of ids) if (!recs.has(id)) pend.set(id, fetchModel(id).catch((e) => { throw e; }));
      for (const [id, p] of pend) p.catch(() => {});
      for (const id of ids) await loadOne(id, pend.get(id));
    },
    ready: (id) => recs.has(id),
    model: (id) => (recs.has(id) ? recs.get(id).model : null),
    status: (id) => (state.get(id) ? state.get(id).status : 'idle'),
    error: (id) => (state.get(id) ? state.get(id).error : null),
    view: (canvas, o) => view(canvas, o),
    stage: (canvas, o) => stage(canvas, o),
    pause() { paused = true; },
    resume() { paused = false; for (const t of targets) t.dirty = true; wake(); },
    dispose() {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      for (const t of [...targets]) releaseTarget(t);
      if (io) io.disconnect();
      if (ro) ro.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      if (reduceMq && reduceMq.removeEventListener) reduceMq.removeEventListener('change', onMotion);
      kit.dispose();
    },
  };
  return api;
}
