// The lighting bake for Air Hockey's photoreal tables. A painter draws flat maps with 2D canvas code
// (base colour, height, material); bakeLit() lights them once on the GPU like a real object under
// real lamps and hands back a plain 2D canvas, which the game then blits every frame.
//
//   const lit = bakeLit({ width, height, albedo, heightMap, heightPx: 60, material,
//                         lights: [...], ambient: {...}, eye: [x, y, z] });
//   if (!lit) { /* no WebGL2, or it failed: draw the flat picture instead */ }
//
// `opts.height` is the output height when it is a number and the height map when it is a canvas (an
// object cannot hold both). `heightMap` always means the map, and a size left out is the albedo's.
// Every option is in docs/rec-room/CONTRACT-airhockey-bake.md.
//
// Passes: (1) decode the height map to 16 bits and take the 8-bit terraces out of it, (2) one shadow
// pass per shadow-casting light, (3) shading, straight to the GL canvas, (4) drawImage to 2D.
// Needs plain WebGL2: every render target is RGBA8. Standalone, no imports.

const MAX_LIGHTS = 8;
const TYPES = { point: 0, tube: 1, rect: 2 };
const TUBE_N = 6;   // samples along a tube  (keep in step with the GLSL)
const RECT_N = 4;   // samples per side of a rect

// ---------------------------------------------------------------------------------------------
// Shaders

const VS = `#version 300 es
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
#define PI 3.14159265
`;

// Decode the painter's height map to 16 bits in RG.
const FS_DECODE = `${HEAD}
uniform sampler2D uSrc;
uniform vec2 uSize;
uniform bool u16;
out vec4 o;
void main() {
  vec4 c = texture(uSrc, gl_FragCoord.xy / uSize);
  float h = u16 ? (c.r * 65280.0 + c.g * 255.0) / 65535.0 : c.r;
  float v = floor(clamp(h, 0.0, 1.0) * 65535.0 + 0.5);
  float hi = floor(v / 256.0);
  o = vec4(hi / 255.0, (v - hi * 256.0) / 255.0, 0.0, 1.0);
}`;

// Take the terraces out of an 8-bit height map. Neighbours are used in opposite pairs, and a pair
// counts only when its average is within about one 8-bit level of the centre. On any even slope the
// average equals the centre, so slopes and domes get a wide filter; at a crease, a step or the rim
// of a hole it does not, so those stay sharp.
const FS_SMOOTH = `${HEAD}
uniform sampler2D uSrc;
uniform ivec2 uDir;
uniform ivec2 uMax;
uniform float uTol;
out vec4 o;
float H(ivec2 p) {
  vec2 c = texelFetch(uSrc, clamp(p, ivec2(0), uMax), 0).rg;
  return (c.r * 65280.0 + c.g * 255.0) / 257.0;   // in 8-bit levels
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float h = H(p);
  float a = 0.5 * (H(p + uDir) + H(p - uDir));
  float b = 0.5 * (H(p + 2 * uDir) + H(p - 2 * uDir));
  float wa = 0.533 * (1.0 - smoothstep(0.7 * uTol, 1.6 * uTol, abs(a - h)));
  float wb = 0.133 * (1.0 - smoothstep(0.7 * uTol, 1.6 * uTol, abs(b - h))) * step(0.001, wa);
  float r = (0.4 * h + wa * a + wb * b) / (0.4 + wa + wb);
  float v = floor(clamp(r * 257.0, 0.0, 65535.0) + 0.5);
  float hi = floor(v / 256.0);
  o = vec4(hi / 255.0, (v - hi * 256.0) / 255.0, 0.0, 1.0);
}`;

const COMMON = `
uniform sampler2D uH;
uniform sampler2D uBump;
uniform vec2 uSize;
uniform ivec2 uMax;
uniform float uHpx;
uniform float uBumpPx;
uniform float uNormalK;
uniform vec3 uOrigin;
uniform int uType[${MAX_LIGHTS}];
uniform vec4 uA[${MAX_LIGHTS}];     // point: pos, radius. tube: a, radius. rect: centre, -
uniform vec4 uB[${MAX_LIGHTS}];     // tube: b, -. rect: halfW, halfH, cos, sin
uniform vec4 uCol[${MAX_LIGHTS}];   // radiance rgb, range (0 = none)

float hAt(ivec2 p) {
  vec2 c = texelFetch(uH, clamp(p, ivec2(0), uMax), 0).rg;
  return (c.r * 65280.0 + c.g * 255.0) / 65535.0 * uHpx;
}
float hLod(vec2 p, float lod) {
  vec2 c = textureLod(uH, p / uSize, lod).rg;
  return (c.r * 65280.0 + c.g * 255.0) / 65535.0 * uHpx;
}
float bAt(ivec2 p) { return texelFetch(uBump, clamp(p, ivec2(0), uMax), 0).r * uBumpPx; }

vec3 normalAt(ivec2 p) {
  // Scharr: even in every direction, and it keeps 1 px detail
  float a = hAt(p + ivec2(-1, -1)), b = hAt(p + ivec2(0, -1)), c = hAt(p + ivec2(1, -1));
  float d = hAt(p + ivec2(-1, 0)), f = hAt(p + ivec2(1, 0));
  float g = hAt(p + ivec2(-1, 1)), h = hAt(p + ivec2(0, 1)), i = hAt(p + ivec2(1, 1));
  vec2 s = vec2(3.0 * (c - a) + 10.0 * (f - d) + 3.0 * (i - g),
                3.0 * (g - a) + 10.0 * (h - b) + 3.0 * (i - c)) / 32.0 * uNormalK;
  if (uBumpPx > 0.0) {
    s += vec2(bAt(p + ivec2(1, 0)) - bAt(p - ivec2(1, 0)),
              bAt(p + ivec2(0, 1)) - bAt(p - ivec2(0, 1))) * 0.5;
  }
  return normalize(vec3(-s, 1.0));
}

int lightCount(int type) { return type == 0 ? 4 : type == 1 ? ${TUBE_N} : ${RECT_N * RECT_N}; }

// Sample i of a lamp seen from P: the vector to it, its share of the light a matte surface with
// normal n gets (for radiance 1), and the size of the patch of lamp it stands for.
void lightSample(int type, vec4 A, vec4 B, vec3 P, vec3 n, int i, out vec3 L, out float w, out float size) {
  if (type == 0) {
    vec2 off = vec2(i == 0 || i == 3 ? -0.5 : 0.5, i < 2 ? -0.5 : 0.5);
    L = A.xyz - P;
    float d2 = max(dot(L, L), A.w * A.w);
    w = 0.25 * A.w * A.w / d2 * max(0.0, dot(n, L) / sqrt(d2));
    L.xy += off * A.w;
    size = A.w * 0.75;
  } else if (type == 1) {
    vec3 a = A.xyz - P, ab = B.xyz - A.xyz;
    float len = max(length(ab), 1e-3);
    vec3 u = ab / len;
    float t0 = -dot(a, u);
    float hp = max(length(a + u * t0), A.w * 0.7);
    float th0 = atan(-t0 / hp), th1 = atan((len - t0) / hp);
    float dth = (th1 - th0) / float(${TUBE_N});
    float th = th0 + dth * (float(i) + 0.5);
    L = a + u * (t0 + hp * tan(th));
    float d = max(length(L), 1e-3);
    w = 2.0 * A.w / (PI * hp) * dth * cos(th) * max(0.0, dot(n, L) / d);
    vec2 e = L.xy / max(length(L.xy), 1e-3);
    float along = 0.5 * dth * d / max(cos(th), 0.2) * abs(dot(u.xy, e)) * abs(L.z) / d;
    size = sqrt(A.w * A.w + along * along);
  } else {
    vec2 g = (vec2(float(i % ${RECT_N}), float(i / ${RECT_N})) + 0.5) / float(${RECT_N}) * 2.0 - 1.0;
    vec2 q = g * B.xy;
    L = A.xyz + vec3(q.x * B.z - q.y * B.w, q.x * B.w + q.y * B.z, 0.0) - P;
    float d2 = max(dot(L, L), 1.0), d = sqrt(d2);
    float area = 4.0 * B.x * B.y / float(${RECT_N * RECT_N});
    w = area / (PI * d2) * max(0.0, dot(n, L) / d) * max(0.0, L.z / d);
    vec2 e = L.xy / max(length(L.xy), 1e-3);
    vec2 r = vec2(e.x * B.z + e.y * B.w, -e.x * B.w + e.y * B.z);
    size = (abs(r.x) * B.x + abs(r.y) * B.y) / float(${RECT_N}) * max(L.z, 0.0) / d * 1.25 + 0.5;
  }
}
float window(float range, float d) {
  if (range <= 0.0) return 1.0;
  float k = d / range; k *= k; k = clamp(1.0 - k * k, 0.0, 1.0);
  return k * k;
}
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
`;

// Shadow of one light, written to one channel (colorMask). For each patch of the lamp it walks the
// height field towards it and measures how far the horizon rises over the patch, as an angle against
// the patch's angular size: that is a true penumbra (tight at the foot of a rail, wide far from it)
// with no noise.
const FS_SHADOW = `${HEAD}${COMMON}
uniform int uI;
uniform int uSteps;
uniform float uSoft;
uniform float uBias;
out vec4 o;
void main() {
  ivec2 ip = ivec2(gl_FragCoord.xy);
  vec2 p = gl_FragCoord.xy;
  float h0 = hAt(ip);
  vec3 P = vec3(p, h0) + uOrigin;
  vec3 n = normalAt(ip);
  vec4 A = uA[uI], B = uB[uI];
  int type = uType[uI], count = lightCount(type);
  float sum = 0.0, lit = 0.0;
  for (int i = 0; i < 16; i++) {
    if (i >= count) break;
    vec3 L; float w, size;
    lightSample(type, A, B, P, n, i, L, w, size);
    if (w <= 0.0) continue;
    sum += w;
    float D = length(L.xy), len = max(length(L), 1e-3);
    float ang = max(size * uSoft / len, 0.002);
    vec2 e = L.xy / max(D, 1e-3);
    float se = L.z / len, ce = D / len;
    // past smax even the lowest visible edge of the patch is above everything on the table
    float low = se * sqrt(max(0.0, 1.0 - ang * ang)) - ce * min(ang, 1.0);
    float top = uHpx - h0;
    float smax = low > 0.02 ? min(D, top / low * min(1.0, ce + ang)) : D;
    smax = min(smax, 24.0 * uHpx);
    if (smax < 0.6 || top < uBias) { lit += w; continue; }
    int N = clamp(int(smax * 0.8) + 3, 4, uSteps);
    float occ = 0.0;
    for (int k = 0; k < 64; k++) {
      if (k >= N) break;
      float f = (float(k) + 0.6) / float(N);
      float s = 0.4 + smax * f * f;
      float lod = max(0.0, log2(2.0 * smax * f / float(N)) - 0.3);
      vec2 q = p + e * s;
      if (q.x < 0.0 || q.y < 0.0 || q.x > uSize.x || q.y > uSize.y) break;
      float bz = hLod(q, lod) - h0 - uBias;
      float bl = sqrt(s * s + bz * bz);
      float sinPhi = (bz * ce - s * se) / bl;
      float wd = ang + 0.3 / bl;
      occ = max(occ, smoothstep(-wd, wd, sinPhi));
      if (occ > 0.995) break;
    }
    lit += w * (1.0 - occ);
  }
  float v = sum > 0.0 ? lit / sum : 1.0;
  // square root + dither: 8 bits are then plenty, also in deep shade
  o = vec4(floor(sqrt(v) * 255.0 + hash(p + float(uI) * 17.0)) / 255.0);
}`;

const FS_SHADE = `${HEAD}${COMMON}
uniform sampler2D uAlbedo;
uniform sampler2D uMat;
uniform sampler2D uEnv;
uniform sampler2D uAniso;
uniform sampler2D uSh0;
uniform sampler2D uSh1;
uniform sampler2D uOver;
uniform int uCount;
uniform float uSpecK[${MAX_LIGHTS}];
uniform float uShK[${MAX_LIGHTS}];   // shadow strength; 0 = casts none
uniform vec3 uEye;
uniform vec3 uAmb;
uniform float uAoR;
uniform float uAoK;
uniform float uBounce;
uniform vec4 uEnvRect;
uniform vec4 uEnvZ;          // z, gain, texels per px, 1 when there is one
uniform float uEmis;
uniform float uExposure;
uniform float uSat;
uniform float uF0;
uniform float uReflect;
uniform float uFlipH;        // framebuffer height to flip against
uniform int uTone;           // 0 none, 1 aces, 2 filmic
uniform bool uLightsOnly;
uniform bool uHasOver;
uniform bool uHasAniso;
uniform bool uAlpha;
uniform bool uDither;
out vec4 o;

vec3 toLin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toSrgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 1e-6), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }

vec3 tone(vec3 x) {
  if (uTone == 1) return clamp(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  if (uTone == 2) {
    const float s = 0.62;
    return mix(x, s + (1.0 - s) * (1.0 - exp(-(x - s) / (1.0 - s))), step(s, x));
  }
  return clamp(x, 0.0, 1.0);
}
vec3 untone(vec3 y) {
  if (uTone == 1) {
    y = min(y, 0.995);
    vec3 a = 2.43 * y - 2.51, b = 0.59 * y - 0.03, c = 0.14 * y;
    return max(vec3(0.0), (-b - sqrt(max(vec3(0.0), b * b - 4.0 * a * c))) / (2.0 * a));
  }
  if (uTone == 2) {
    const float s = 0.62;
    y = min(y, 0.995);
    return mix(y, s - (1.0 - s) * log(1.0 - (max(y, s) - s) / (1.0 - s)), step(s, y));
  }
  return y;
}
vec3 display(vec3 c) {
  c = tone(max(c * uExposure, 0.0));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return toSrgb(clamp(mix(vec3(l), c, uSat), 0.0, 1.0));
}

float erfA(float x) {   // good to 0.001
  float s = sign(x); x = abs(x);
  float t = 1.0 + x * (0.278393 + x * (0.230389 + x * (0.000972 + x * 0.078108)));
  t *= t;
  return s * (1.0 - 1.0 / (t * t));
}
float boxBlur1(float u, float hw, float sg) {
  float k = 0.70711 / max(sg, 1e-3);
  return 0.5 * (erfA((u + hw) * k) - erfA((u - hw) * k));
}
vec3 envBrdf(vec3 f0, float r, float nv) {
  vec4 q = r * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float a = min(q.x * q.x, exp2(-9.28 * nv)) * q.x + q.y;
  vec2 ab = vec2(-1.04, 1.04) * a + q.zw;
  return f0 * ab.x + ab.y;
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uFlipH - gl_FragCoord.y);
  ivec2 ip = ivec2(p);
  vec2 uv = p / uSize;
  vec4 alb = texture(uAlbedo, uv);
  float alpha = uAlpha ? alb.a : 1.0;
  if (alpha <= 0.0) { o = vec4(0.0); return; }
  vec3 base = toLin(alb.rgb);
  vec3 mat = texture(uMat, uv).rgb;
  float rough = clamp(mat.r, 0.045, 1.0), metal = mat.g, emis = mat.b;
  float h0 = hAt(ip);
  vec3 P = vec3(p, h0) + uOrigin;
  vec3 n = normalAt(ip);
  vec3 V = normalize(uEye - P);
  // a normal that turns a lot within one pixel is a rougher surface seen from here (no sparkles)
  vec3 nx = dFdx(n), ny = dFdy(n);
  float al2 = rough * rough; al2 *= al2;
  al2 = min(1.0, al2 + min(0.5 * (dot(nx, nx) + dot(ny, ny)), 0.12));
  float al = sqrt(al2);
  rough = sqrt(al);
  float nv = max(dot(n, V), 0.05);
  vec3 R = reflect(-V, n);
  vec3 f0 = mix(vec3(uF0), base, metal);
  vec3 dif = base * (1.0 - metal);
  vec3 Fe = envBrdf(f0, rough, nv);

  // brushed metal: the lobe is long across the brushing and short along it
  float aT = al, aB = al;
  vec2 T2 = vec2(1.0, 0.0);
  if (uHasAniso) {
    vec4 an = texture(uAniso, uv);
    float k = an.r * an.a, ang = an.g * PI;
    T2 = vec2(cos(ang), sin(ang));
    aT = max(0.002, al * (1.0 - 0.75 * k));
    aB = min(1.0, al * (1.0 + 1.6 * k));
  }
  vec3 T = normalize(vec3(T2, 0.0) - n * dot(n.xy, T2));
  vec3 Bt = cross(n, T);

  // what the mirror direction meets on the table itself (a rail reflected in the playfield)
  float rocc = 0.0;
  vec3 hitAlb = vec3(0.0); float hitEm = 0.0;
  float rl = length(R.xy);
  if (rl > 0.01 && uReflect > 0.0) {
    float reach = min(4.0 * uHpx, R.z > 0.05 ? (uHpx - h0) / R.z * rl + 1.0 : 1e4);
    vec2 e = R.xy / rl; float sl = R.z / rl;
    if (reach > 1.0) {
      for (int i = 0; i < 14; i++) {
        float f = (float(i) + 0.7) / 14.0;
        float s = 0.8 + reach * f * f;
        vec2 q = p + e * s;
        if (q.x < 0.0 || q.y < 0.0 || q.x > uSize.x || q.y > uSize.y) break;
        float lod = max(0.0, log2(reach * f / 7.0));
        float d = hLod(q, lod) - (h0 + s * sl) - 0.35;
        float wd = 0.35 + s * al * 1.2;
        float k = smoothstep(-wd, wd, d);
        if (k > rocc) {
          float l2 = max(lod, log2(1.0 + s * al * 1.5));
          hitAlb = mix(hitAlb, toLin(textureLod(uAlbedo, q / uSize, l2).rgb), (k - rocc) / k);
          hitEm = mix(hitEm, textureLod(uMat, q / uSize, l2).b, (k - rocc) / k);
          rocc = k;
        }
        if (rocc > 0.98) break;
      }
    }
    rocc *= uReflect;
  }

  // ambient occlusion, from the horizon in 12 directions
  float open = 1.0;
  vec3 bleed = vec3(0.0);
  if (uAoK > 0.0) {
    open = 0.0;
    for (int d = 0; d < 12; d++) {
      float th = (float(d) + 0.5) * PI / 6.0;
      vec2 e = vec2(cos(th), sin(th));
      float best = 0.0; vec2 at = p;  float lodAt = 0.0;
      for (int i = 0; i < 4; i++) {
        float f = float(i + 1) / 4.0;
        float r = max(uAoR * f * f, float(i + 1) * 1.1);
        float lod = max(0.0, log2(r * 0.35));
        vec2 q = p + e * r;
        float dh = max(0.0, hLod(q, lod) - h0 - 0.04);
        float s2 = dh * dh / (dh * dh + r * r) * (1.0 - 0.6 * f * f);
        if (s2 > best) { best = s2; at = q; lodAt = lod; }
      }
      open += 1.0 - best;
      if (uBounce > 0.0 && best > 0.03) bleed += toLin(textureLod(uAlbedo, at / uSize, lodAt + 1.0).rgb) * best;
    }
    open = pow(open / 12.0, uAoK);
    bleed *= uBounce / 12.0;
  }

  // the lamps
  vec4 s0 = texelFetch(uSh0, ip, 0), s1 = texelFetch(uSh1, ip, 0);
  vec3 dl = vec3(0.0), sp = vec3(0.0), around = vec3(0.0);
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    if (i >= uCount) break;
    int type = uType[i];
    vec4 A = uA[i], B = uB[i];
    float sh = i < 4 ? s0[i] : s1[i - 4];
    sh = mix(1.0, sh * sh, uShK[i]);
    int cnt = type == 0 ? 1 : lightCount(type);
    float E = 0.0, Ef = 0.0;
    vec3 mean = vec3(0.0);
    for (int k = 0; k < 16; k++) {
      if (k >= cnt) break;
      vec3 L; float w, size;
      if (type == 0) {
        L = A.xyz - P;
        float d2 = max(dot(L, L), A.w * A.w);
        w = A.w * A.w / d2 * max(0.0, dot(n, L) / sqrt(d2));
      } else lightSample(type, A, B, P, n, k, L, w, size);
      E += w; mean += L * w;
    }
    float dist = length(mean / max(E, 1e-6));
    float win = E > 0.0 ? window(uCol[i].w, dist) : 0.0;
    vec3 col = uCol[i].rgb * win;
    dl += col * E * sh;
    around += col * E;
    if (uSpecK[i] <= 0.0) continue;
    // a mirror sees the lamp unless something stands in the mirror direction; a rough surface
    // gathers from all round, so there the ordinary shadow is right
    float seen = mix(1.0 - rocc, sh, smoothstep(0.25, 0.6, rough));
    if (type == 2) {
      if (R.z < 0.03) continue;
      float t = (A.z - P.z) / R.z;
      if (t <= 0.0) continue;
      vec2 q = P.xy + R.xy * t - A.xy;
      q = vec2(q.x * B.z + q.y * B.w, -q.x * B.w + q.y * B.z);
      vec2 tr = vec2(T2.x * B.z + T2.y * B.w, -T2.x * B.w + T2.y * B.z);
      vec2 s2 = 2.0 * (aT * aT * tr * tr + aB * aB * tr.yx * tr.yx);
      vec2 sg = sqrt(s2 + 1e-6) * t / sqrt(R.z);
      float f1 = boxBlur1(q.x, B.x, sg.x) * boxBlur1(q.y, B.y, sg.y);
      float f2 = boxBlur1(q.x, B.x, sg.x * 2.8) * boxBlur1(q.y, B.y, sg.y * 2.8);
      sp += uCol[i].rgb * window(uCol[i].w, t) * (0.72 * f1 + 0.28 * f2) * seen * uSpecK[i] * Fe
          * smoothstep(0.03, 0.15, R.z);
    } else if (E > 0.0) {
      vec3 L = A.xyz - P;
      float lenK = 1.0;
      if (type == 1) {
        vec3 ab = B.xyz - A.xyz;
        float RdL = dot(R, ab), LdL = dot(L, ab);
        float t = clamp((dot(R, L) * RdL - LdL) / max(dot(ab, ab) - RdL * RdL, 1e-3), 0.0, 1.0);
        L += ab * t;
        float half1 = min(0.5 * length(ab) / length(L), 1.5);
        lenK = al / min(1.0, al + 0.5 * half1);
      }
      vec3 c2r = dot(L, R) * R - L;
      L += c2r * clamp(A.w / max(length(c2r), 1e-3), 0.0, 1.0);
      float d = max(length(L), A.w);
      vec3 l = L / d;
      float wide = min(1.0, al + 0.5 * A.w / d) / al;
      float nl = dot(n, l);
      if (nl <= 0.0) continue;
      vec3 H = normalize(l + V);
      float nh = dot(n, H), th = dot(T, H), bh = dot(Bt, H), vh = max(dot(V, H), 0.0);
      float q = th * th / (aT * aT) + bh * bh / (aB * aB) + nh * nh;
      float D = 1.0 / (PI * aT * aB * q * q);
      D *= type == 1 ? lenK / wide : 1.0 / (wide * wide);
      float vis = 0.5 / mix(2.0 * nl * nv, nl + nv, al);
      vec3 F = f0 + (1.0 - f0) * exp2((-5.55473 * vh - 6.98316) * vh);
      sp += col * PI * E * D * vis * F * seen * uSpecK[i];
    }
  }

  vec3 c;
  vec3 amb = uLightsOnly ? vec3(0.0) : uAmb;
  // many-bounce occlusion: a pale crevice stays paler than a black one
  vec3 op = vec3(open);
  vec3 ma = 2.0404 * dif - 0.3324, mb = -4.7951 * dif + 0.6417, mc = 2.7552 * dif + 0.6903;
  op = max(op, ((op * ma + mb) * op + mc) * op);
  c = dif * (dl + amb * op + bleed * (amb + 0.5 * around));
  // the ceiling and walls, mirrored
  vec3 sky = amb * mix(0.3, 1.25, smoothstep(0.0, 1.0, R.z));
  if (!uLightsOnly && uEnvZ.w > 0.0 && R.z > 0.02) {
    float t = (uEnvZ.x - P.z) / R.z;
    vec2 q = (P.xy + R.xy * t - uEnvRect.xy) / (uEnvRect.zw - uEnvRect.xy);
    float lod = log2(max(1.0, 2.2 * al * t * uEnvZ.z));
    vec3 e = toLin(textureLod(uEnv, q, lod).rgb) * uEnvZ.y;
    vec2 m = smoothstep(vec2(-0.12), vec2(0.0), q) * smoothstep(vec2(1.12), vec2(1.0), q);
    sky = mix(sky, e, m.x * m.y);
  }
  float so = clamp(pow(nv + open, exp2(-16.0 * al - 1.0)) - 1.0 + open, 0.0, 1.0);
  vec3 hit = hitAlb * (amb * 0.8 + 0.55 * around);
  if (!uLightsOnly) hit += hitAlb * hitEm * uEmis;
  c += Fe * (sky * so * (1.0 - rocc) + hit * rocc) + sp;
  if (!uLightsOnly) c += base * emis * uEmis;

  vec3 d;
  if (uHasOver) {
    // the exact step from the picture underneath to that picture with these lamps on
    vec3 under = texture(uOver, uv).rgb;
    d = max(vec3(0.0), display(untone(toLin(under)) / uExposure + c) - display(untone(toLin(under)) / uExposure));
  } else d = display(c);
  if (uDither) d = floor(d * 255.0 + vec3(hash(p), hash(p + 71.3), hash(p + 143.7))) / 255.0;
  o = vec4(d * alpha, alpha);
}`;

// ---------------------------------------------------------------------------------------------
// The one shared context

let S = null;          // { canvas, gl, progs, maxTex }
let unsupported = false;
let idle = 0;
let warned = false;

function warn(msg) {
  if (!warned && typeof console !== 'undefined') { warned = true; console.warn('[bake] ' + msg); }
}

function context() {
  if (S && !S.lost && !S.gl.isContextLost()) return S;
  S = null;
  if (unsupported || typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 4;
  let gl = null;
  try {
    gl = canvas.getContext('webgl2', {
      alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false,
      preserveDrawingBuffer: false, powerPreference: 'high-performance',
    });
  } catch (e) { gl = null; }
  if (!gl) { unsupported = !('WebGL2RenderingContext' in globalThis); return null; }
  if (gl.isContextLost()) return null;
  const st = { canvas, gl, progs: {}, maxTex: gl.getParameter(gl.MAX_TEXTURE_SIZE), lost: false,
    parallel: gl.getExtension('KHR_parallel_shader_compile') };   // asked for before there is work to wait on
  canvas.addEventListener('webglcontextlost', () => { st.lost = true; if (S === st) S = null; });
  gl.bindVertexArray(gl.createVertexArray());
  S = st;
  return S;
}

const SOURCES = { decode: FS_DECODE, smooth: FS_SMOOTH, shadow: FS_SHADOW, shade: FS_SHADE };

function startProgram(st, name) {
  if (st.progs[name]) return;
  const gl = st.gl;
  const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const v = mk(gl.VERTEX_SHADER, VS), f = mk(gl.FRAGMENT_SHADER, SOURCES[name]);
  const p = gl.createProgram();
  gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
  st.progs[name] = { p, v, f, ready: false, u: {} };
}

function program(st, name) {
  startProgram(st, name);
  const e = st.progs[name], gl = st.gl;
  if (!e.ready) {
    if (!gl.getProgramParameter(e.p, gl.LINK_STATUS)) {
      const log = gl.getShaderInfoLog(e.f) || gl.getProgramInfoLog(e.p);
      delete st.progs[name];
      throw new Error(name + ' shader: ' + log);
    }
    const n = gl.getProgramParameter(e.p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const nm = gl.getActiveUniform(e.p, i).name;
      e.u[nm.replace('[0]', '')] = gl.getUniformLocation(e.p, nm);
    }
    gl.deleteShader(e.v); gl.deleteShader(e.f);
    e.ready = true;
  }
  gl.useProgram(e.p);
  return e.u;
}

/** True when a WebGL2 context can be made. Cheap after the first call. */
export function bakeSupported() {
  try { return !!context(); } catch (e) { return false; }
}

/**
 * Get ready early (when Air Hockey's setup screen opens): compiles the shaders in the background,
 * then runs one 8 px bake so the first real one is quick. Returns at once; safe to
 * call again. A bake asked for sooner still works, it just waits for the compiler.
 */
export function bakeWarm() {
  try {
    const st = context();
    if (!st) return false;
    if (st.warm) return true;
    st.warm = true;
    for (const k in SOURCES) startProgram(st, k);
    st.gl.flush();
    // Safari compiles on a background thread only when asked through this extension; the plain
    // status question waits until the shader is done.
    const ext = st.parallel;
    let tries = 0;
    const poll = () => {
      if (S !== st || st.baked) return;
      const done = ext && Object.values(st.progs).every((e) => e.ready || st.gl.getProgramParameter(e.p, ext.COMPLETION_STATUS_KHR));
      if (!done && ++tries < 50) { setTimeout(poll, 100); return; }
      const c = document.createElement('canvas');
      c.width = c.height = 8;
      const g = c.getContext('2d');
      g.fillRect(0, 0, 4, 8);
      bakeLit({ albedo: c, heightMap: c, lights: [{ type: 'point', pos: [20, 4, 20], radius: 4 }] });
    };
    setTimeout(poll, 0);
    return true;
  } catch (e) { return false; }
}

/**
 * True when a bake asked for now will not wait for the shader compiler: the shaders have been
 * compiled and used once (bakeWarm() has finished its work, or a bake has run). Never waits itself.
 * It is false while warming is under way, before bakeWarm() was called, and where there is no WebGL2
 * (bakeSupported() tells those apart), so a caller can paint a stand-in now and bake a little later.
 */
export function bakeReady() {
  return !!(S && !S.lost && S.baked);
}

/** Give the GPU memory back now (it also happens by itself a few seconds after the last bake). */
export function bakeRelease() {
  clearTimeout(idle);
  if (S) S.canvas.width = S.canvas.height = 4;
}

// ---------------------------------------------------------------------------------------------
// Lamps: from the painter's units to radiance

const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);

/** The light a white matte patch facing the lamp gets at distance d from its middle, for radiance 1. */
function unitLight(l, d) {
  if (l.type === 'tube') {
    const len = Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1], l.b[2] - l.a[2]);
    const hp = Math.max(d, l.radius * 0.7), t = Math.atan(len / 2 / hp);
    let s = 0;
    for (let i = 0; i < TUBE_N; i++) {
      const th = -t + (2 * t * (i + 0.5)) / TUBE_N;
      s += ((2 * l.radius) / (Math.PI * hp)) * ((2 * t) / TUBE_N) * Math.cos(th) * Math.cos(th);
    }
    return s;
  }
  if (l.type === 'rect') {
    let s = 0;
    for (let i = 0; i < RECT_N; i++) for (let j = 0; j < RECT_N; j++) {
      const x = ((i + 0.5) / RECT_N * 2 - 1) * l.halfW, y = ((j + 0.5) / RECT_N * 2 - 1) * l.halfH;
      const d2 = x * x + y * y + d * d;
      s += ((4 * l.halfW * l.halfH) / (RECT_N * RECT_N) / (Math.PI * d2)) * (d * d / d2);
    }
    return s;
  }
  return (l.radius * l.radius) / Math.max(d * d, l.radius * l.radius);
}

function packLights(list, ss, shadowStrength) {
  const px = (v) => v.map((x) => x * ss);
  const n = Math.min(MAX_LIGHTS, list.length);
  const L = {
    n, type: new Int32Array(MAX_LIGHTS), a: new Float32Array(MAX_LIGHTS * 4), b: new Float32Array(MAX_LIGHTS * 4),
    col: new Float32Array(MAX_LIGHTS * 4), spec: new Float32Array(MAX_LIGHTS), sh: new Float32Array(MAX_LIGHTS),
  };
  for (let i = 0; i < n; i++) {
    const s = list[i], type = s.type in TYPES ? s.type : 'point';
    const l = { type, a: s.a && px(s.a), b: s.b && px(s.b), halfW: num(s.halfW, 100) * ss, halfH: num(s.halfH, 100) * ss, radius: Math.max(0.5, num(s.radius, type === 'tube' ? 6 : 40)) * ss };
    let z;
    if (type === 'tube') {
      L.a.set([...l.a, l.radius], i * 4);
      L.b.set([...l.b, 0], i * 4);
      z = (l.a[2] + l.b[2]) / 2;
    } else {
      L.a.set([...px(s.pos), l.radius], i * 4);
      if (type === 'rect') L.b.set([l.halfW, l.halfH, Math.cos(num(s.rot, 0)), Math.sin(num(s.rot, 0))], i * 4);
      z = s.pos[2] * ss;
    }
    const k = num(s.intensity, 1) / Math.max(1e-9, unitLight(l, Math.max(1, num(s.refDist, z / ss) * ss)));
    const c = s.color || [1, 1, 1];
    L.type[i] = TYPES[type];
    L.col.set([c[0] * k, c[1] * k, c[2] * k, num(s.range, 0) * ss], i * 4);
    L.spec[i] = num(s.specular, 1);
    L.sh[i] = s.shadow === false ? 0 : shadowStrength;
  }
  return L;
}

// ---------------------------------------------------------------------------------------------
// The bake

/**
 * Light a set of maps. Every option is in docs/rec-room/CONTRACT-airhockey-bake.md.
 * @returns {HTMLCanvasElement|null} a 2D canvas, or null on any failure (never throws)
 */
export function bakeLit(opts) {
  try {
    return run(opts);
  } catch (e) {
    warn('failed, falling back: ' + (e && e.message));
    return null;
  }
}

function run(opts) {
  const isMap = (m) => m && typeof m === 'object' && m.width > 0 && m.height > 0;
  const albedo = opts.albedo;
  if (!isMap(albedo)) throw new Error('no albedo map');
  const heightMap = isMap(opts.heightMap) ? opts.heightMap : isMap(opts.height) ? opts.height : null;
  // supersampling: work at ss times the size, scale every distance to match, shrink at the end
  const ss = Math.max(1, Math.min(4, Math.round(num(opts.supersample, 1))));
  const outW = Math.round(num(opts.width, albedo.width / ss)), outH = Math.round(num(opts.height, albedo.height / ss));
  const W = outW * ss, Hh = outH * ss;
  const st = context();
  if (!st) return null;
  const { gl, canvas } = st;
  const env = opts.env && isMap(opts.env.canvas) ? opts.env : null;
  const maps = [albedo, heightMap, opts.material, opts.bump, opts.aniso, opts.over, env && env.canvas];
  if (W < 1 || Hh < 1 || Math.max(W, Hh, ...maps.map((m) => (isMap(m) ? Math.max(m.width, m.height) : 0))) > st.maxTex) {
    throw new Error('a map is larger than this GPU takes (' + st.maxTex + ')');
  }

  st.baked = true;
  clearTimeout(idle);
  const trash = { tex: [], fbo: [] };

  const makeTex = (min, mag) => {
    const t = gl.createTexture();
    trash.tex.push(t);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mag);
    return t;
  };
  const upload = (src, mips, nearest) => {
    const f = nearest ? gl.NEAREST : gl.LINEAR;
    const t = makeTex(mips ? gl.LINEAR_MIPMAP_LINEAR : f, f);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    if (mips) gl.generateMipmap(gl.TEXTURE_2D);
    return t;
  };
  const solid = (r, g, b) => {
    const t = makeTex(gl.NEAREST, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([r, g, b, 255]));
    return t;
  };
  const target = () => {
    const t = makeTex(gl.NEAREST, gl.NEAREST);
    gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(W, Hh))) + 1, gl.RGBA8, W, Hh);
    const f = gl.createFramebuffer();
    trash.fbo.push(f);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    // asked once a context: every question to the GPU process is a wait
    if (!st.fboOk && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('render target refused');
    st.fboOk = true;
    return { t, f };
  };
  const bind = (unit, t) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); };
  // In bands: one long draw can trip an iPad's GPU watchdog, and it lets the system breathe
  const draw = (heavy) => {
    if (!heavy || W * Hh < 1000000) { gl.drawArrays(gl.TRIANGLES, 0, 3); return; }
    const band = Math.max(64, Math.ceil(1000000 / W));
    gl.enable(gl.SCISSOR_TEST);
    for (let y = 0; y < Hh; y += band) {
      gl.scissor(0, y, W, Math.min(band, Hh - y));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.flush();
    }
    gl.disable(gl.SCISSOR_TEST);
  };

  try {
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.disable(gl.BLEND);
    gl.viewport(0, 0, W, Hh);
    gl.activeTexture(gl.TEXTURE0);
    for (const k in SOURCES) startProgram(st, k);

    const heightPx = Math.max(0.01, num(opts.heightPx, 40) * ss);
    const lights = opts.lights || [];
    const shadow = opts.shadow || {};
    const L = packLights(lights, ss, Math.min(1, Math.max(0, num(shadow.strength, 1))));
    const amb = opts.ambient || {};
    const ambC = amb.color || [1, 1, 1], ambI = num(amb.intensity, opts.ambient ? 1 : 0.25);
    const ao = opts.ao || {};
    const origin = (opts.origin || [0, 0, 0]).map((v) => v * ss);
    const eye = opts.eye ? opts.eye.map((v) => v * ss) : [W / 2, Hh / 2, 2.5 * Math.max(W, Hh)];

    // 1. height
    let ht;
    if (heightMap) {
      const src = upload(heightMap, false, !!opts.height16);
      let a = target();
      let u = program(st, 'decode');
      bind(0, src);
      gl.uniform1i(u.uSrc, 0);
      gl.uniform2f(u.uSize, W, Hh);
      gl.uniform1i(u.u16, opts.height16 ? 1 : 0);
      draw();
      const tol = num(opts.smooth, opts.height16 ? 0 : 1);
      if (tol > 0) {
        let b = target();
        u = program(st, 'smooth');
        gl.uniform1i(u.uSrc, 0);
        gl.uniform2i(u.uMax, W - 1, Hh - 1);
        gl.uniform1f(u.uTol, tol);
        for (const [x, y] of [[1, 0], [0, 1], [2, 0], [0, 2], [4, 0], [0, 4], [8, 0], [0, 8], [3, 0], [0, 3], [1, 0], [0, 1]]) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, b.f);
          bind(0, a.t);
          gl.uniform2i(u.uDir, x, y);
          draw();
          const t = a; a = b; b = t;
        }
      }
      ht = a.t;
      bind(0, ht);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.generateMipmap(gl.TEXTURE_2D);
    } else ht = solid(0, 0, 0);

    const hasBump = isMap(opts.bump);
    let bump = hasBump ? opts.bump : null;
    if (bump && (bump.width !== W || bump.height !== Hh)) {   // read texel by texel, so it must fit
      const c = document.createElement('canvas');
      c.width = W; c.height = Hh;
      c.getContext('2d').drawImage(bump, 0, 0, W, Hh);
      bump = c;
    }
    const bumpT = bump ? upload(bump, false, true) : solid(128, 128, 128);

    const common = (u) => {
      bind(0, ht); bind(1, bumpT);
      gl.uniform1i(u.uH, 0); gl.uniform1i(u.uBump, 1);
      gl.uniform2f(u.uSize, W, Hh);
      gl.uniform2i(u.uMax, heightMap ? W - 1 : 0, heightMap ? Hh - 1 : 0);
      gl.uniform1f(u.uHpx, heightPx);
      gl.uniform1f(u.uBumpPx, heightMap && hasBump ? num(opts.bumpPx, 1) * ss : 0);
      gl.uniform1f(u.uNormalK, num(opts.normalStrength, 1));
      gl.uniform3f(u.uOrigin, origin[0], origin[1], origin[2] || 0);
      gl.uniform1iv(u.uType, L.type);
      gl.uniform4fv(u.uA, L.a);
      gl.uniform4fv(u.uB, L.b);
      gl.uniform4fv(u.uCol, L.col);
    };

    // 2. shadows, one light per channel
    const white = solid(255, 255, 255);
    const sh = [white, white];
    if (heightMap) {
      const steps = Math.max(4, Math.min(64, Math.round(num(shadow.steps, 24))));
      for (let i = 0; i < L.n; i++) {
        if (!L.sh[i]) continue;
        const k = i >> 2;
        let tg = sh[k];
        if (tg === white) {
          tg = sh[k] = target();
          gl.clearColor(1, 1, 1, 1);
          gl.clear(gl.COLOR_BUFFER_BIT);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, tg.f);
        const u = program(st, 'shadow');
        common(u);
        gl.uniform1i(u.uI, i);
        gl.uniform1i(u.uSteps, steps);
        gl.uniform1f(u.uSoft, num(shadow.softness, 1));
        gl.uniform1f(u.uBias, num(shadow.bias, 0.35) * ss);
        const c = i & 3;
        gl.colorMask(c === 0, c === 1, c === 2, c === 3);
        draw(true);
        gl.colorMask(true, true, true, true);
      }
    }

    // 3. shade, to the GL canvas
    if (canvas.width < W || canvas.height < Hh) {
      canvas.width = Math.max(canvas.width, W);
      canvas.height = Math.max(canvas.height, Hh);
    }
    if (gl.drawingBufferWidth < W || gl.drawingBufferHeight < Hh) throw new Error('drawing buffer too small');
    const u = program(st, 'shade');
    const albT = upload(albedo, true);
    const matT = isMap(opts.material) ? upload(opts.material, true) : solid(128, 0, 0);
    const envT = env ? upload(env.canvas, true) : white;
    const aniT = isMap(opts.aniso) ? upload(opts.aniso, false) : white;
    const ovT = isMap(opts.over) ? upload(opts.over, false) : white;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, Hh);
    common(u);
    const s0 = sh[0].t || white, s1 = sh[1].t || white;
    [albT, matT, envT, aniT, s0, s1, ovT].forEach((t, i) => bind(2 + i, t));
    gl.uniform1i(u.uAlbedo, 2); gl.uniform1i(u.uMat, 3); gl.uniform1i(u.uEnv, 4); gl.uniform1i(u.uAniso, 5);
    gl.uniform1i(u.uSh0, 6); gl.uniform1i(u.uSh1, 7); gl.uniform1i(u.uOver, 8);
    // a missing shadow target is a 1 x 1 texture, which texelFetch cannot read elsewhere
    const shk = new Float32Array(MAX_LIGHTS);
    for (let i = 0; i < L.n; i++) shk[i] = sh[i >> 2].t ? L.sh[i] : 0;
    gl.uniform1i(u.uCount, L.n);
    gl.uniform1fv(u.uSpecK, L.spec);
    gl.uniform1fv(u.uShK, shk);
    gl.uniform3f(u.uEye, eye[0], eye[1], eye[2]);
    gl.uniform3f(u.uAmb, ambC[0] * ambI, ambC[1] * ambI, ambC[2] * ambI);
    gl.uniform1f(u.uAoR, num(ao.radius, (heightPx / ss) * 1.5) * ss);
    gl.uniform1f(u.uAoK, heightMap ? num(ao.strength, 1) : 0);
    gl.uniform1f(u.uBounce, num(ao.bounce, 0.6));
    if (env) {
      const r = (env.rect || [0, 0, outW, outH]).map((v) => v * ss);
      gl.uniform4f(u.uEnvRect, r[0], r[1], r[2], r[3]);
      gl.uniform4f(u.uEnvZ, num(env.z, 1000) * ss, num(env.gain, 1), env.canvas.width / Math.max(1, Math.abs(r[2] - r[0])), 1);
    } else {
      gl.uniform4f(u.uEnvRect, 0, 0, 1, 1);
      gl.uniform4f(u.uEnvZ, 0, 0, 0, 0);
    }
    const lightsOnly = opts.mode === 'lights';
    const tone = opts.tonemap || 'filmic';
    gl.uniform1f(u.uEmis, num(opts.emissiveGain, 1));
    gl.uniform1f(u.uExposure, Math.max(1e-4, num(opts.exposure, 1)));
    gl.uniform1f(u.uSat, num(opts.saturation, 1));
    gl.uniform1f(u.uF0, num(opts.f0, 0.04));
    gl.uniform1f(u.uReflect, heightMap ? num(opts.reflect, 1) : 0);
    gl.uniform1f(u.uFlipH, Hh);
    gl.uniform1i(u.uTone, tone === 'aces' ? 1 : tone === 'filmic' ? 2 : 0);
    gl.uniform1i(u.uLightsOnly, lightsOnly ? 1 : 0);
    gl.uniform1i(u.uHasOver, lightsOnly && isMap(opts.over) ? 1 : 0);
    gl.uniform1i(u.uHasAniso, isMap(opts.aniso) ? 1 : 0);
    gl.uniform1i(u.uAlpha, opts.alpha ? 1 : 0);
    gl.uniform1i(u.uDither, opts.dither === false ? 0 : 1);
    draw(true);

    const err = gl.getError();   // cleared by reading it, so the next bake starts clean
    if (err !== gl.NO_ERROR || gl.isContextLost()) throw new Error('GL error ' + err);

    // 4. to 2D, in the same task (the drawing buffer is not preserved)
    const out = document.createElement('canvas');
    out.width = outW; out.height = outH;
    const c = out.getContext('2d');
    if (!c) throw new Error('no 2D canvas');
    c.globalCompositeOperation = 'copy';
    c.imageSmoothingEnabled = ss > 1;
    c.imageSmoothingQuality = 'high';
    c.drawImage(canvas, 0, canvas.height - Hh, W, Hh, 0, 0, outW, outH);
    c.globalCompositeOperation = 'source-over';
    return out;
  } finally {
    gl.colorMask(true, true, true, true);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    for (let i = 0; i < 9; i++) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, null); }
    trash.fbo.forEach((f) => gl.deleteFramebuffer(f));
    trash.tex.forEach((t) => gl.deleteTexture(t));
    idle = setTimeout(bakeRelease, 4000);
  }
}
