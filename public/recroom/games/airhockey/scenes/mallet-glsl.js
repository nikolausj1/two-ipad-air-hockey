// Air Hockey, the 3D mallets: the shaders (mallet3d.js runs them, mallet-shapes.js makes their textures).
// Space: the mallet's radius is 1, its foot stands at the origin, z is up from the table. A pixel is a
// point of the table plane, and shows what the eye sees through that point.
//   SHADOW   what the mallet does to the table's light, as a layer to lay over the table
//   BODY     the mallet itself, opaque or (with CLEAR defined) cast acrylic that bends what is behind it
// Colours are linear until display(), which is the table bake's own tone curve and exposure.

export const VS = `#version 300 es
uniform vec4 uRect;   // the piece of the table plane drawn: x, y of its corner, width, height
out vec2 vP;
void main() {
  vec2 q = vec2(gl_VertexID == 1 ? 2.0 : 0.0, gl_VertexID == 2 ? 2.0 : 0.0);
  vP = uRect.xy + vec2(q.x, 1.0 - q.y) * uRect.zw;
  gl_Position = vec4(q * 2.0 - 1.0, 0.0, 1.0);
}`;

const COMMON = `
precision highp float;
precision highp sampler2D;
in vec2 vP;
out vec4 o;
uniform sampler2D uField;   // distance, normal (r, z), place along the outline
uniform sampler2D uStrip;   // by place along the outline (mallet-shapes.js, buildStrip)
uniform sampler2D uTab;     // the finished table
uniform vec4 uTabM;
uniform float uTabLod;      // texels to a radius, as a mip level
uniform vec4 uF;            // the field's range: 1/r1, z0, 1/(z1-z0), r1
uniform vec3 uEye;
uniform float uTop;
uniform float uSide;
uniform int uNS;
uniform vec4 uSd[6];        // light samples: direction, angular size
uniform vec4 uSc[6];        // what each brings to a surface facing it; w: 1 when it is its lamp's middle
uniform int uNT;
uniform vec4 uTa[6];        // LED tubes: one end, radius
uniform vec4 uTb[6];        // the other end, range
uniform vec3 uTc[6];
uniform vec3 uAmb;
uniform float uExp;
uniform vec3 uAbsorb;
uniform vec3 uTint;
const float PI = 3.14159265;

vec3 toSrgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 1e-6), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
vec3 display(vec3 x) {
  x = max(x * uExp, 0.0);
  const float s = 0.62;
  return toSrgb(mix(x, s + (1.0 - s) * (1.0 - exp(-(x - s) / (1.0 - s))), step(s, x)));
}
vec3 tabRad(vec2 p, float lod) {   // light leaving the table at p, back from the finished picture
  vec3 y = min(textureLod(uTab, p * uTabM.xy + uTabM.zw, max(0.0, uTabLod + lod)).rgb, 0.97);
  const float s = 0.62;
  return mix(y, s - (1.0 - s) * log(1.0 - (max(y, s) - s) / (1.0 - s)), step(s, y)) / uExp;
}
vec4 field(vec3 p) { return textureLod(uField, vec2(length(p.xy) * uF.x, (p.z - uF.y) * uF.z), 0.0); }
float map(vec3 p) {
  float r = length(p.xy);
  return textureLod(uField, vec2(r * uF.x, (p.z - uF.y) * uF.z), 0.0).r + max(0.0, r - uF.w);
}
vec4 strip(float s, float row) { return textureLod(uStrip, vec2(s, (row + 0.5) / 6.0), 0.0); }
float tableOpen(float r) { return r > 3.0 ? 1.0 : mix(1.0, strip(r / 3.0, 5.0).g, smoothstep(2.6, 1.4, r)); }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }

// Light from a lamp of angular size w that gets past the mallet: 0..1, a true soft edge.
float shadow(vec3 p, vec3 l, float w) {
  float res = 1.0, t = 0.015;
  float tm = l.z > 0.01 ? (uTop - p.z) / l.z : 4.0;
  for (int i = 0; i < SHADOW_STEPS; i++) {
    if (t > tm) break;
    float h = map(p + l * t);
    res = min(res, h / (w * t));
    if (res < -1.0) break;
    t += clamp(abs(h) * 0.9, 0.02, 0.4);
  }
  res = clamp(res, -1.0, 1.0);
  return 0.25 * (1.0 + res) * (1.0 + res) * (2.0 - res);
}
// Acrylic: how much plastic the light crosses on its way to p.
float thick(vec3 p, vec3 l) {
  float tm = min(uTop / max(l.z, 0.2), 3.2), dt = tm / 20.0, s = 0.0;
  for (int i = 0; i < 20; i++) s += smoothstep(0.8 * dt, -0.8 * dt, map(p + l * (float(i) + 0.5) * dt));
  return s * dt;
}
float dye(float t) { return 0.2 * (1.0 - exp(-t / 0.05)) + 0.5 * t; }   // thin plastic keeps its colour, thick does not go black
float win(float range, float d) { float k = d / range; k *= k; k = clamp(1.0 - k * k, 0.0, 1.0); return k * k; }
// An LED tube's light on a surface facing n, and the way to its nearest part.
vec3 tube(int i, vec3 P, vec3 n, out vec3 l) {
  vec3 a = uTa[i].xyz - P, ab = uTb[i].xyz - uTa[i].xyz;
  float len = length(ab); vec3 u = ab / len;
  float t0 = -dot(a, u), hp = max(length(a + u * t0), uTa[i].w * 0.7);
  float th0 = atan(-t0 / hp), th1 = atan((len - t0) / hp);
  float m = 0.5 * (th0 + th1);
  l = a + u * (t0 + hp * tan(m));
  float d = length(l); l /= d;
  float w = 2.0 * uTa[i].w / (PI * hp) * 0.5 * (sin(th1) - sin(th0) + th1 - th0) * 0.8;
  return uTc[i] * w * max(0.0, dot(n, l) * 0.85 + 0.15) * win(uTb[i].w, d);
}
`;

export const FS_SHADOW = `#version 300 es
#define SHADOW_STEPS 18
${COMMON}
void main() {
  vec3 p = vec3(vP, 0.0);
  float r = length(vP);
  vec3 L0 = max(tabRad(vP, -5.0), 1e-4), T = display(L0);
  vec3 den = uAmb * 1.35, num = den * tableOpen(r), sum = vec3(0.0);
#ifndef CLEAR
  if (r < 0.9) { o = vec4(0.0, 0.0, 0.0, 0.9); return; }
#endif
  for (int i = 0; i < uNS; i++) {
    vec3 l = uSd[i].xyz, E = uSc[i].rgb * l.z;
    den += E; sum += E;
#ifdef CLEAR
    float h0 = thick(p, l);
    vec3 k = exp(-uAbsorb * dye(h0) * 1.25) * mix(1.0, 0.8, smoothstep(0.0, 0.06, h0));
    if (uSc[i].w > 0.5) {
      // the shape is a lens: where the plastic bulges the light gathers, at its edges it is thrown away
      const float e = 0.11;
      float a = thick(p + vec3(e, 0, 0), l), b = thick(p - vec3(e, 0, 0), l), c = thick(p + vec3(0, e, 0), l), d = thick(p - vec3(0, e, 0), l);
      float lap = (a + b + c + d - 4.0 * h0) / (e * e), g = length(vec2(a - b, c - d)) / (2.0 * e);
      k *= clamp(1.0 - 0.034 * lap, 0.45, 2.6) * exp(-0.2 * g);
    }
    num += E * k;
#else
    num += E * shadow(p, l, uSd[i].w);
#endif
  }
  for (int i = 0; i < uNT; i++) {
    vec3 l; vec3 E = tube(i, p, vec3(0, 0, 1), l);
    if (E.r + E.g + E.b < 0.004) continue;
    den += E;
#ifdef CLEAR
    num += E * mix(vec3(1.0), uTint, 0.5 * (1.0 - shadow(p, l, 0.35)));
#else
    num += E * shadow(p, l, 0.35);
#endif
  }
  // the crack under the foot, and the plastic's colour thrown back onto a pale table
  float crack = exp(-max(r - 1.0, 0.0) / 0.028);
  num *= 1.0 - 0.55 * crack;
  num += uTint * sum * 0.16 * (1.0 - tableOpen(r)) * smoothstep(0.0, 0.12, r - 1.0);
  vec3 ratio = mix(vec3(1.0), num / den, smoothstep(3.6, 3.0, r));
  vec3 T2 = display(L0 * ratio), q = min(T2 / max(T, 1e-3), 1.0);
  float a = 1.0 - min(q.r, min(q.g, q.b));
  float dz = (hash(gl_FragCoord.xy) - 0.5) / 255.0;
  a = clamp(a + dz, 0.0, 1.0);
  o = vec4(clamp(T2 - T * (1.0 - a), 0.0, a > 0.0 ? 1.0 : 0.0), a);
  o.rgb = min(o.rgb, 1.0);
}`;

export const FS_BODY = `#version 300 es
#define SHADOW_STEPS 14
${COMMON}
uniform sampler2D uEnv;     // the ceiling
uniform sampler2D uDet;     // scratches as a normal (rg), blotches (b), scuffs (a)
uniform vec4 uEnvM;
uniform vec3 uEnvK;         // ceiling height, gain, texels to a radius
uniform int uNL;
uniform vec4 uLa[4];        // lamps as a mirror sees them: middle, radius
uniform vec4 uLb[4];        // a flat one's half sizes and its turn; x 0 for a round one
uniform vec3 uLc[4];
uniform vec4 uW1;           // line, scuff, dust, wear
uniform vec4 uW2;           // scratch, thin, lathe, outline length
uniform vec3 uDust;
uniform float uCloud;

float erfA(float x) { float s = sign(x); x = abs(x); float t = 1.0 + x * (0.278393 + x * (0.230389 + x * (0.000972 + x * 0.078108))); t *= t; return s * (1.0 - 1.0 / (t * t)); }
float bb(float u, float hw, float sg) { float k = 0.70711 / max(sg, 1e-3); return 0.5 * (erfA((u + hw) * k) - erfA((u - hw) * k)); }
float disc(float th, float a, float s) {   // a round lamp of angular radius a in a mirror that blurs by s
  float e = s + 0.006;
  return a * a / (a * a + 1.6 * s * s) * (1.0 - smoothstep(a - e, a + 1.7 * e, th));
}
vec3 lampsSeen(vec3 P, vec3 R, float al) {
  vec3 c = vec3(0.0);
  for (int i = 0; i < uNL; i++) {
    vec4 A = uLa[i], B = uLb[i];
    if (B.x > 0.0) {
      if (R.z < 0.03) continue;
      float t = (A.z - P.z) / R.z;
      vec2 q = P.xy + R.xy * t - A.xy; q = vec2(q.x * B.z + q.y * B.w, -q.x * B.w + q.y * B.z);
      float s = al * t / sqrt(R.z);
      c += uLc[i] * (0.78 * bb(q.x, B.x, s) * bb(q.y, B.y, s) + 0.22 * bb(q.x, B.x, s * 3.0) * bb(q.y, B.y, s * 3.0));
    } else {
      vec3 L = A.xyz - P; float d = length(L), th = sqrt(max(0.0, 2.0 - 2.0 * dot(R, L) / d)), a = A.w / d;
      c += uLc[i] * (0.78 * disc(th, a, al) + 0.22 * disc(th, a, al * 3.0));
    }
  }
  for (int i = 0; i < uNT; i++) {
    vec3 L = uTa[i].xyz - P, ab = uTb[i].xyz - uTa[i].xyz;
    float RdL = dot(R, ab), LdL = dot(L, ab), t = clamp((dot(R, L) * RdL - LdL) / max(dot(ab, ab) - RdL * RdL, 1e-3), 0.0, 1.0);
    L += ab * t;
    float d = max(length(L), uTa[i].w), th = sqrt(max(0.0, 2.0 - 2.0 * dot(R, L) / d)), a = min(uTa[i].w * 1.6 / d, 0.5);
    float e = al + 0.012;
    c += uTc[i] * a / (a + al) * (1.0 - smoothstep(a - e, a + 1.7 * e, th)) * 3.2;
  }
  return c;
}
vec3 sky(vec3 P, vec3 R, float al) {
  float up = smoothstep(-0.05, 0.6, R.z);
  vec3 c = uAmb * mix(0.22, 0.75, up);
  if (R.z > 0.03) {
    float t = (uEnvK.x - P.z) / R.z;
    vec2 q = (P.xy + R.xy * t) * uEnvM.xy + uEnvM.zw;
    vec3 e = textureLod(uEnv, q, log2(max(1.0, 2.2 * al * t * uEnvK.z))).rgb * uEnvK.y;
    vec2 m = smoothstep(vec2(-0.12), vec2(0.0), q) * smoothstep(vec2(1.12), vec2(1.0), q);
    c = mix(c, e, m.x * m.y);
  }
  return c + lampsSeen(P, R, al);
}
vec3 lit(vec3 P, vec3 n, vec4 g) {   // light on a surface, without cast shadows
  vec3 d = uAmb * g.r + tabRad(P.xy + n.xy * 0.7, -1.5) * g.g * 0.85;
  for (int i = 0; i < uNS; i++) d += uSc[i].rgb * max(0.0, dot(n, uSd[i].xyz));
  return d;
}
// What the mirror ray meets: the mallet itself, the table, or the room.
vec3 mirror(vec3 P, vec3 R, float al) {
  float t = 0.03, vis = 1.0; vec3 hit = vec3(0.0);
  float w = al + 0.02;
  for (int i = 0; i < 14; i++) {
    vec3 q = P + R * t;
    if (q.z > uTop || t > 3.0) break;
    if (q.z <= 0.0) { q = P + R * (P.z / max(-R.z, 1e-3)); return mix(hit, 0.62 * tabRad(q.xy, -4.0 + log2(1.0 + 40.0 * al * t)) * tableOpen(max(1.0, length(q.xy))), vis); }
    vec4 f = field(q);
    float d = f.r + max(0.0, length(q.xy) - uF.w), k = clamp(d / (w * t) * 0.5 + 0.5, 0.0, 1.0);
    if (k < vis) {
      vec3 n = vec3(f.g * normalize(q.xy + 1e-5), f.b);
      vec4 g = strip(f.a, 4.0);
      hit = mix(hit, strip(f.a, uSide * 2.0).rgb * lit(q, n, g) * (0.35 + 0.65 * g.r), 1.0 - k);
      vis = k;
    }
    if (d < 0.004) break;
    t += max(d, 0.02);
  }
  if (vis < 0.02) return hit;
  return mix(hit, sky(P, R, al), vis);
}
vec3 envBrdf(vec3 f0, float r, float nv) {
  vec4 q = r * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float a = min(q.x * q.x, exp2(-9.28 * nv)) * q.x + q.y;
  vec2 ab = vec2(-1.04, 1.04) * a + q.zw;
  return f0 * ab.x + ab.y;
}
vec2 detUv(vec3 p) { vec2 q = p.xy + p.z * vec2(0.31, 0.17); if (uSide > 0.5) q = vec2(-q.y, q.x); return q * 0.42 + 0.5; }

#ifdef CLEAR
vec3 clearBody(vec3 p, vec3 rd, vec3 n, vec4 f) {
  const float N = 1.49;
  vec3 thr = vec3(1.0), acc = vec3(0.0);
  bool in_ = false;
  int turns = 0;
  vec3 sum = uAmb; for (int i = 0; i < uNS; i++) sum += uSc[i].rgb * 0.75;
  vec3 glow = uTint * sum;
  for (int seg = 0; seg < 7; seg++) {
    vec4 det = texture(uDet, detUv(p));
    vec2 b = (det.rg * 2.0 - 1.0) * 0.16 * uW2.x + (texture(uDet, detUv(p) * 0.7 + 0.2).b - 0.5) * 0.05 * uCloud;
    b *= n.z * n.z * (seg == 0 ? 1.0 : 0.3);   // a scratch on a steep wall would scatter its whole picture
    float felt = strip(f.a, uSide * 2.0 + 1.0).r;
    n = normalize(n + vec3(b, 0.0) - n * dot(n.xy, b));
    float frost = clamp(det.a * uW1.y + uW1.w * strip(f.a, 4.0).a * smoothstep(0.35, 0.6, det.b), 0.0, 1.0);
    if (!in_) {
      if (felt > 1.5) { vec4 g = strip(f.a, 4.0); return acc + thr * strip(f.a, uSide * 2.0).rgb * lit(p, vec3(n.xy * 0.3, 0.9), vec4(0.6, 0.4, 0, 0)) * (0.7 + 0.5 * det.b); }
      float c = clamp(dot(-rd, n), 0.0, 1.0), F = 0.04 + 0.96 * pow(1.0 - c, 5.0);
      vec3 R = reflect(rd, n);
      acc += thr * F * (seg == 0 ? mirror(p + n * 0.006, R, 0.006 + 0.05 * uCloud) : sky(p, R, 0.02));
      acc += thr * frost * 0.42 * mix(uTint, vec3(1.0), 0.45) * lit(p, n, strip(f.a, 4.0)) * 0.6;
      thr *= (1.0 - F) * (1.0 - 0.45 * frost);
      rd = refract(rd, n, 1.0 / N);
      in_ = true;
    } else {
      vec3 q = refract(rd, -n, N);
      if (dot(q, q) < 0.5) { if (++turns > 2) return acc + thr * glow * 0.85; rd = reflect(rd, n); }
      else {
        float c = clamp(dot(q, n), 0.0, 1.0), F = 0.04 + 0.96 * pow(1.0 - c, 5.0);
        acc += thr * F * glow * 0.35;
        thr *= 1.0 - F; rd = q; in_ = false;
      }
    }
    float sg = in_ ? -1.0 : 1.0, len = 0.0, t = 0.012;
    bool hit = false;
    for (int i = 0; i < 22; i++) {
      vec3 q = p + rd * t;
      if (!in_ && q.z <= 0.0) {
        q = p + rd * (p.z / max(-rd.z, 1e-3));
        float r = length(q.xy);
        vec3 shade = exp(-uAbsorb * dye(thick(vec3(q.xy, 0.0), uSd[min(1, uNS - 1)].xyz)) * 0.3);
        return acc + thr * tabRad(q.xy, -9.0 + 5.0 * uCloud) * shade * mix(0.8, 1.0, smoothstep(0.9, 0.5, r)) * mix(tableOpen(r), 1.0, step(r, 1.0));
      }
      if (!in_ && q.z > uTop && rd.z > 0.0) return acc + thr * (sky(q, rd, 0.12) + (seg > 0 ? 0.5 : 0.0) * glow);
      f = field(q);
      float d = sg * (f.r + max(0.0, length(q.xy) - uF.w));
      if (d < 0.0025) { hit = true; p = q; break; }
      t += max(d, 0.004);
    }
    if (!hit) { if (in_) p += rd * t; else return acc + thr * (sky(p, rd, 0.12) + 0.5 * glow); }
    if (in_) {
      vec3 k = exp(-uAbsorb * dye(t));
      float m = 1.0 - exp(-uCloud * t);
      acc += thr * glow * 0.55 * m;
      thr *= k * (1.0 - m);
    }
    n = normalize(vec3(f.g * normalize(p.xy + 1e-5), f.b));
  }
  return acc + thr * glow * 0.85;   // light that has bounced about inside: the edges glow with it
}
#endif

void main() {
  vec3 rd = normalize(vec3(vP, 0.0) - uEye);
  vec3 p = uEye + rd * ((uTop + 0.01 - uEye.z) / rd.z);
  vec4 f; bool hit = true;
  for (int i = 0; i < 40; i++) {
    f = field(p);
    float d = f.r + max(0.0, length(p.xy) - uF.w);
    if (d < 0.0015) break;
    p += rd * max(d, 0.0015);
    if (p.z < 0.0) { hit = false; break; }   // out of steps is a hit: a ray that skims an edge
  }
  if (!hit) { o = vec4(0.0); return; }
  vec3 er = normalize(vec3(p.xy, 0.0) + vec3(1e-5, 0, 0));
  vec3 n = normalize(er * f.g + vec3(0, 0, f.b));
#ifdef CLEAR
  vec3 col = clearBody(p, rd, n, f);
#else
  float s = f.a, r = length(p.xy), px = fwidth(vP.x);
  vec4 A = strip(s, uSide * 2.0), g = strip(s, 4.0);
  vec4 B = texelFetch(uStrip, ivec2(int(s * 1024.0), int(uSide * 2.0) + 1), 0);
  float kind = B.r, metal = B.g, rough = A.a;
  vec3 alb = A.rgb, tang = er * n.z - vec3(0, 0, f.g);
  vec2 uv = detUv(p);
  vec4 det = texture(uDet, uv), fine = texture(uDet, uv * 3.3 + 0.17);
  float ang = atan(p.y, p.x);
  float ring = texture(uDet, vec2(s * uW2.w * 1.9, ang * 0.05 + 0.3)).b - 0.5;
  bool plas = kind < 0.5, isMetal = kind > 0.5 && kind < 1.5, felt = kind > 1.5 && kind < 2.5, wood = kind > 2.5 && kind < 3.5;
  float clean = 1.0;
  if (felt) {
    float z = texture(uDet, vec2(ang * 1.9, p.z * 2.0 + r * 2.0)).b, y = texture(uDet, vec2(ang * 7.0, r * 3.0)).b;
    alb *= 0.62 + 0.8 * z * y + 0.25 * (fine.b - 0.5);
    n = normalize(n + er * (y - 0.5) * 0.9 + vec3(-er.y, er.x, 0) * (z - 0.5) * 0.9);
  } else if (wood) {
    // the handle was turned from a plank: the grain runs across it, along x
    vec3 q = p; float th = uSide > 0.5 ? 0.9 : -0.35; q.xy = mat2(cos(th), sin(th), -sin(th), cos(th)) * q.xy;
    float wob = texture(uDet, vec2(q.x * 0.1 + 0.4, q.y * 0.16 + q.z * 0.1)).b - 0.5;
    float rr = length(vec2(q.y - 0.3 + wob * 0.1 + q.x * q.x * 0.12, (q.z - 0.2) * 0.75 + q.x * 0.05)) * 21.0;
    float fr = fract(rr), late = smoothstep(0.2, 0.86, fr) * (1.0 - smoothstep(0.86, 1.0, fr)) * (0.55 + 0.45 * sin(floor(rr) * 2.4));
    float pore = smoothstep(0.55, 0.75, texture(uDet, vec2(q.x * 0.3, q.y * 3.1 + q.z)).b);
    alb *= mix(vec3(1.5, 1.42, 1.3), vec3(0.5, 0.38, 0.3), late * 0.95);
    alb *= 1.0 - 0.3 * pore; alb *= 0.9 + 0.35 * wob;
    alb *= mix(1.0, 0.8, smoothstep(0.5, 0.9, det.b) * 0.7);
  }
  if (!felt) {
    vec2 b = (det.rg * 2.0 - 1.0) * (isMetal ? 0.06 : 0.2) * uW2.x;
    n += vec3(b, 0.0) - n * dot(n.xy, b);
    n += tang * ring * (isMetal ? 0.12 : 0.035 + 0.05 * uW2.z);
    if (plas) {
      float fade = smoothstep(0.5, 0.2, px / 0.03);
      n += tang * sin(s * uW2.w * 209.0) * 0.045 * uW2.z * fade;
      if (uW1.x > 0.0) {   // where the two halves of the mould met, and the gate the plastic came in by
        float c = p.x * 0.94 + p.y * 0.34, k = smoothstep(0.02, 0.004, abs(c)) * step(0.02, abs(c) + 0.02);
        n.xy += vec2(0.94, 0.34) * clamp(c / 0.006, -1.0, 1.0) * k * 0.42 * uW1.x * step(0.075, r);
        float gt = r - 0.062; if (p.z > uTop * 0.9) n += er * smoothstep(0.014, 0.0, abs(gt)) * -0.4 * uW1.x;
      }
    }
    n = normalize(n);
    float wear = uW1.w * g.a * smoothstep(0.36, 0.62, det.b * 0.6 + fine.b * 0.4 + 0.08), sc = det.a * uW1.y;
    float dust = uW1.z * smoothstep(0.3, 0.95, n.z) * smoothstep(0.75, 0.3, g.r) * (0.3 + 0.9 * fine.b);
    if (!isMetal) {
      alb = mix(alb, alb * 1.25 + 0.055, clamp(sc + wear * 0.75, 0.0, 1.0) * 0.6);
      alb = mix(alb, uDust, clamp(dust, 0.0, 0.7) * 0.62);
      alb *= 0.93 + 0.14 * det.b;
    } else { alb *= 1.0 - 0.35 * uW1.w * smoothstep(0.45, 0.75, det.b); rough += 0.12 * uW1.w * det.b; }
    rough = clamp(rough + 0.3 * sc + 0.28 * wear + 0.5 * dust + (det.b - 0.5) * 0.1 * (0.4 + uW1.w), 0.06, 1.0);
    clean = 1.0 - 0.7 * clamp(dust, 0.0, 1.0);
  }

  vec3 V = -rd;
  float nv = max(dot(n, V), 0.05), al = rough * rough;
  vec3 dN = fwidth(n); al = min(1.0, sqrt(al * al + min(0.5 * dot(dN, dN), 0.06)));   // what a pixel spans, a mirror blurs
  // diffuse
  vec3 P = p + vec3(er * f.g + vec3(0, 0, f.b)) * 0.014;
  vec3 D = uAmb * g.r + tabRad(p.xy + n.xy * 0.7, -1.5) * g.g * 0.8, all = vec3(0.0);
  float sh = 1.0;
  for (int i = 0; i < uNS; i++) {
    vec3 l = uSd[i].xyz; float nl = dot(n, l);
    all += uSc[i].rgb;
    if (uSc[i].w > 0.5) sh = nl > -0.1 ? shadow(P, l, max(uSd[i].w * uSc[i].w, 0.05)) : 0.0;
    D += uSc[i].rgb * max(0.0, nl * 0.94 + 0.06) * sh;
  }
  for (int i = 0; i < uNT; i++) { vec3 l; D += tube(i, p, n, l) * (0.35 + 0.65 * smoothstep(-0.2, 0.4, dot(vec3(er.xy, 0.0), l))); }
  vec3 dif = alb * (1.0 - metal) * D / (1.0 - alb * clamp(1.0 - g.r - g.g, 0.0, 1.0) * 0.75);
  if (plas) dif += pow(alb, vec3(0.75)) * exp(-g.b / 0.05) * uW2.y * 0.3 * (all * 0.7 + uAmb);
  // mirrored
  vec3 f0 = mix(vec3(0.043), alb, metal), Fe = envBrdf(f0, rough, nv);
  vec3 R = reflect(rd, n), m;
  if (felt) m = uAmb * 0.3;
  else if (isMetal) {   // spun: every groove smears the lamps across it
    m = mirror(P, R, al * 0.6) * 0.3;
    for (int i = 0; i < 6; i++) {
      float k = (float(i) - 2.5) / 2.5, w = exp(-k * k * 1.6);
      vec3 q = reflect(rd, normalize(n + tang * k * 0.3));
      m += (sky(P, q, al * 0.5)) * w * 0.7 / 3.4;
    }
  } else m = mirror(P, R, al);
  vec3 col = dif * (1.0 - Fe) + Fe * m * clean;
#endif
  col = display(col);
  o = vec4(clamp(col + (hash(gl_FragCoord.xy) - 0.5) / 255.0, 0.0, 1.0), 1.0);
}`;
