// Skee Ball in 3D, Cosmic only: eight moons and a sun in place of the nine woods, by ball number. Loaded only when
// the scene is Cosmic. Every surface is worked out in the shader from the ball's own direction (as ballart.js does
// the woods), so it turns with the roll and stays sharp however close the camera comes.
//
//   MOONS       what each ball is and the colour of its glow and of its trail (0..255)
//   SUN         the last ball's number
//   MOON_GLSL   `vec3 moonSurface(vec3 n, float px, int kind, out float h, out vec3 emit)`: colour on the screen,
//               a height for bumps (0..1), light of its own
//   SUN_GLSL    `vec3 sunSurface(vec3 n, float nv, float t)` and `vec3 corona(vec2 q, float t)`
//               (q: from the ball's middle, in ball radii)

export const MOONS = [
  { name: 'grey moon', glow: [196, 206, 228] },
  { name: 'sulphur moon', glow: [255, 224, 88] },
  { name: 'ice moon', glow: [190, 240, 255] },
  { name: 'orange moon', glow: [255, 160, 64] },
  { name: 'rust moon', glow: [255, 104, 84] },
  { name: 'blue-white moon', glow: [104, 164, 255] },
  { name: 'green moon', glow: [136, 255, 184] },
  { name: 'violet moon', glow: [196, 126, 255] },
  { name: 'sun', glow: [255, 150, 48] },
];
export const SUN = 8;

/** The ball (0..8) a wood number means. */
export const ballKind = (wood) => (((wood | 0) % 9) + 9) % 9;

// The craters: where (a direction) and how wide. One list; each moon turns it its own way and takes as many as it wants.
const CRATERS = (() => {
  const out = [];
  let s = 4177;
  const r = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let tries = 0; out.length < 26 && tries < 4000; tries++) {
    const z = r() * 2 - 1;
    const a = r() * Math.PI * 2;
    const k = Math.sqrt(1 - z * z);
    const i = out.length;
    const R = i < 3 ? 0.44 - i * 0.05 : i < 10 ? 0.2 + 0.1 * r() : 0.09 + 0.08 * r();
    const c = [k * Math.cos(a), k * Math.sin(a), z, R];
    if (out.some((q) => Math.hypot(q[0] - c[0], q[1] - c[1], q[2] - c[2]) < (q[3] + R) * 0.9)) continue;
    out.push(c);
  }
  return out;
})();

const v4 = (c) => `vec4(${c.map((v) => v.toFixed(4)).join(', ')})`;

export const MOON_GLSL = `
float mHash(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float mNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(mHash(i), mHash(i + vec3(1,0,0)), f.x), mix(mHash(i + vec3(0,1,0)), mHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(mHash(i + vec3(0,0,1)), mHash(i + vec3(1,0,1)), f.x), mix(mHash(i + vec3(0,1,1)), mHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float mFbm(vec3 p) { return mNoise(p) * 0.5 + mNoise(p * 2.03 + 7.1) * 0.27 + mNoise(p * 4.11 + 3.7) * 0.15 + mNoise(p * 8.3 + 1.9) * 0.08; }
const vec4 CRATER[${CRATERS.length}] = vec4[${CRATERS.length}](${CRATERS.map(v4).join(', ')});
// x: the floors (0..1), y: the raised rims, z: the pale dust thrown round them
vec3 craters(vec3 n, int from, int to) {
  vec3 o = vec3(0.0);
  for (int i = from; i < to; i++) {
    vec4 c = CRATER[i];
    float d = length(n - c.xyz) / c.w;
    if (d > 1.9) continue;
    o.x = max(o.x, 1.0 - smoothstep(0.66, 0.9, d));
    o.y = max(o.y, exp(-pow((d - 0.96) / 0.13, 2.0)));
    o.z = max(o.z, smoothstep(1.9, 0.95, d) * step(0.9, d));
  }
  return o;
}
// the bright streaks a great crater throws: about the direction c
float rays(vec3 n, vec3 c, float R, float many, float seed) {
  float d = length(n - c);
  vec3 t = normalize(cross(c, vec3(0.31, 0.92, 0.23))), b = cross(c, t);
  float a = atan(dot(n, b), dot(n, t));
  float w = mNoise(vec3(cos(a), sin(a), seed) * many);
  float s = smoothstep(0.56, 0.74, w) * smoothstep(R * 0.8, R * 1.1, d);
  return s * smoothstep(1.35, R, d) * (0.6 + 0.4 * mNoise(n * 14.0));
}
vec3 moonSurface(vec3 n, float px, int kind, out float h, out vec3 emit) {
  emit = vec3(0.0);
  float fine = (mNoise(n * 21.0) - 0.5) * (1.0 - smoothstep(0.02, 0.07, px));
  float big = mFbm(n * 1.7 + float(kind) * 5.3);
  vec3 c;
  if (kind == 0) {
    // grey, cratered, with dark plains
    vec3 k = craters(n, 0, 26);
    float mare = smoothstep(0.46, 0.6, big);
    c = mix(vec3(0.74, 0.75, 0.79), vec3(0.36, 0.38, 0.44), mare * 0.9);
    c = mix(c, vec3(0.92, 0.93, 0.96), k.z * 0.4);
    c = mix(c, vec3(0.24, 0.25, 0.3), k.x * 0.85);
    c = mix(c, vec3(1.0), k.y * 0.6);
    h = 0.5 - k.x * 0.4 + k.y * 0.5 + fine * 0.3;
  } else if (kind == 1) {
    // sulphur yellow: burnt patches, black vents in red rings that glow
    vec3 k = craters(n, 0, 12);
    c = mix(vec3(1.0, 0.92, 0.24), vec3(0.96, 0.74, 0.1), smoothstep(0.42, 0.66, big));
    c = mix(c, vec3(1.0, 0.98, 0.72), smoothstep(0.55, 0.7, mFbm(n * 2.6 + 11.0)));
    c = mix(c, vec3(0.62, 0.36, 0.04), clamp(k.y * 0.8 + k.z * 0.3, 0.0, 1.0));
    c = mix(c, vec3(0.13, 0.05, 0.03), k.x);
    emit = vec3(1.0, 0.3, 0.04) * k.x * smoothstep(0.52, 0.72, mNoise(n * 9.0)) * 0.95;
    h = 0.5 - k.x * 0.35 + k.y * 0.4 + fine * 0.2;
  } else if (kind == 2) {
    // white ice, cracked all over
    vec3 w = n + (vec3(mNoise(n * 3.0), mNoise(n * 3.0 + 9.0), mNoise(n * 3.0 + 18.0)) - 0.5) * 0.5;
    float a = abs(mNoise(w * 2.3 + 4.0) - 0.5), b = abs(mNoise(w * 4.6 + 13.0) - 0.5);
    float wd = 0.012 + px * 0.5;
    float ck = max(1.0 - smoothstep(wd, wd + 0.03, a), (1.0 - smoothstep(wd, wd + 0.035, b)) * 0.65);
    c = mix(vec3(0.95, 0.985, 1.0), vec3(0.7, 0.87, 0.97), smoothstep(0.4, 0.65, big));
    c = mix(c, vec3(0.1, 0.42, 0.62), ck * 0.95);
    emit = vec3(0.05, 0.35, 0.45) * ck * 0.5;
    h = 0.6 - ck * 0.22 + fine * 0.15;
  } else if (kind == 3) {
    // orange, deep in haze: soft dark dune seas under it
    float dune = smoothstep(0.43, 0.58, mFbm(vec3(n.x * 1.5, n.y * 1.5, n.z * 2.4) + 21.0));
    c = mix(vec3(1.0, 0.5, 0.12), vec3(0.45, 0.16, 0.05), dune * 0.92);
    c = mix(c, vec3(1.0, 0.84, 0.5), smoothstep(0.56, 0.7, mFbm(n * 2.2 + 31.0)) * 0.8);
    h = 0.5;
  } else if (kind == 4) {
    // rust red, with frost at one pole and dark basins
    vec3 k = craters(n.yzx, 1, 18);
    c = mix(vec3(0.82, 0.27, 0.15), vec3(0.4, 0.09, 0.07), smoothstep(0.42, 0.6, big));
    c = mix(c, vec3(0.98, 0.52, 0.34), k.z * 0.45 + k.y * 0.45);
    c = mix(c, vec3(0.24, 0.05, 0.05), k.x * 0.85);
    float cap = smoothstep(0.76, 0.8, n.x + (mNoise(n * 7.0) - 0.5) * 0.16);
    c = mix(c, vec3(1.0, 0.94, 0.9), cap);
    h = 0.5 - k.x * 0.4 + k.y * 0.5 + fine * 0.3 + cap * 0.2;
  } else if (kind == 5) {
    // blue-white, with dark seas
    vec3 k = craters(n.zxy, 8, 26);
    float sea = smoothstep(0.47, 0.51, mFbm(n * 1.9 + 40.0));
    c = mix(vec3(0.8, 0.91, 1.0), vec3(0.6, 0.76, 0.98), smoothstep(0.4, 0.62, big));
    c = mix(c, vec3(1.0), k.y * 0.5 * (1.0 - sea));
    c = mix(c, vec3(0.42, 0.58, 0.86), k.x * 0.7);
    c = mix(c, vec3(0.035, 0.11, 0.36) * (0.8 + 0.5 * mNoise(n * 6.0)), sea);
    h = 0.6 - sea * 0.35 - k.x * 0.2 * (1.0 - sea) + fine * 0.15;
  } else if (kind == 6) {
    // pale green, split by a great scar
    vec3 k = craters(n.xzy, 6, 24);
    c = mix(vec3(0.7, 0.98, 0.8), vec3(0.38, 0.72, 0.54), smoothstep(0.42, 0.62, big));
    c = mix(c, vec3(0.9, 1.0, 0.94), k.y * 0.5);
    c = mix(c, vec3(0.24, 0.5, 0.38), k.x * 0.7);
    float at = dot(n, normalize(vec3(0.45, 0.2, 0.87))) + (mFbm(n * 3.4 + 3.0) - 0.5) * 0.34;
    float along = smoothstep(-0.75, -0.3, dot(n, normalize(vec3(0.7, -0.6, -0.22))));
    float wd = 0.085 * along;
    float scar = (1.0 - smoothstep(wd * 0.6, wd + 0.015, abs(at))) * step(0.01, along);
    float lip = exp(-pow((abs(at) - wd - 0.035) / 0.03, 2.0)) * along;
    c = mix(c, vec3(0.94, 1.0, 0.95), lip * 0.7);
    c = mix(c, vec3(0.02, 0.15, 0.11), scar);
    emit = vec3(0.05, 0.55, 0.32) * scar * smoothstep(0.03, 0.0, abs(at)) * 0.7;
    h = 0.55 - scar * 0.5 + lip * 0.4 - k.x * 0.25 + fine * 0.25;
  } else {
    // violet, with two young craters and the bright rays they threw
    vec3 k = craters(-n.yxz, 5, 22);
    c = mix(vec3(0.54, 0.31, 0.86), vec3(0.27, 0.12, 0.52), smoothstep(0.4, 0.62, big));
    c = mix(c, vec3(0.2, 0.08, 0.4), k.x * 0.7);
    c = mix(c, vec3(0.74, 0.56, 1.0), k.y * 0.5);
    const vec3 A = vec3(0.48, 0.6, 0.64), B = vec3(-0.62, -0.42, -0.66);
    float ry = max(rays(n, A, 0.2, 4.2, 1.7), rays(n, B, 0.16, 4.6, 6.1));
    float core = max(1.0 - smoothstep(0.13, 0.21, length(n - A)), 1.0 - smoothstep(0.1, 0.17, length(n - B)));
    c = mix(c, vec3(0.98, 0.9, 1.0), clamp(ry * 0.95 + core, 0.0, 1.0));
    emit = vec3(0.42, 0.22, 0.6) * (ry * 0.35 + core * 0.5);
    h = 0.5 - k.x * 0.3 + k.y * 0.3 + core * 0.2 + fine * 0.2;
  }
  return c * (1.0 + fine * 0.22);
}
`;

export const SUN_GLSL = `
// the boil: slow swells carry finer ones, all of it over the ball's own surface so it also turns with the roll
vec3 sunSurface(vec3 n, float nv, float t) {
  vec3 q = n * 2.1;
  vec3 w = vec3(mNoise(q + vec3(0.0, 0.0, t * 0.33)), mNoise(q + vec3(5.2, t * 0.29, 1.3)), mNoise(q + vec3(t * 0.31, 9.7, 4.1))) - 0.5;
  vec3 p = n * 3.6 + w * 2.3;
  float a = mFbm(p + vec3(0.0, t * 0.22, 0.0));
  float gran = mNoise(n * 13.0 + w * 5.0 + vec3(t * 0.5, 0.0, -t * 0.4));
  float vein = 1.0 - abs(mNoise(p * 1.5 + vec3(t * 0.26, 3.0, 0.0)) * 2.0 - 1.0);
  // two dark spots and a bright scar ride on it: they show the roll
  float spot = max(1.0 - smoothstep(0.1, 0.3, length(n - vec3(0.62, 0.55, 0.56)) + w.x * 0.2), 1.0 - smoothstep(0.08, 0.26, length(n + vec3(0.5, -0.3, 0.81)) + w.y * 0.2));
  spot = max(spot, (1.0 - smoothstep(0.06, 0.2, length(n - vec3(-0.7, 0.65, 0.3)) + w.z * 0.2)) * 0.8);
  float heat = 0.16 + a * 0.95 + (gran - 0.5) * 0.26 + pow(vein, 5.0) * 0.42 - spot * 0.62;
  heat += (nv * nv - 0.42) * 0.52; // white-hot in the middle, redder toward the edge
  vec3 c = mix(vec3(0.62, 0.05, 0.0), vec3(1.0, 0.31, 0.02), smoothstep(0.05, 0.4, heat));
  c = mix(c, vec3(1.0, 0.66, 0.1), smoothstep(0.36, 0.64, heat));
  c = mix(c, vec3(1.0, 0.93, 0.52), smoothstep(0.62, 0.86, heat));
  c = mix(c, vec3(1.0, 1.0, 0.94), smoothstep(0.84, 1.08, heat));
  return c + vec3(1.0, 0.5, 0.12) * pow(1.0 - nv, 2.5) * 0.75; // the air that burns round its edge
}
float cNoise(float a, float k, float r, float seed) { return mNoise(vec3(cos(a) * k, sin(a) * k, r + seed)); }
// the corona and the flares: nothing inside the ball, streams out from the edge, loops that rise and fall
vec3 corona(vec2 q, float t) {
  float d = length(q), a = atan(q.y, q.x), e = d - 1.0;
  float inn = smoothstep(-0.12, 0.02, e);
  e = max(e, 0.0);
  float s1 = cNoise(a, 2.3, e * 0.7 - t * 0.42, 1.0), s2 = cNoise(a, 6.5, e * 1.3 - t * 0.8, 5.0), s3 = cNoise(a, 15.0, e * 2.0 - t * 1.1, 9.0);
  float stream = s1 * 0.55 + s2 * 0.32 + s3 * 0.13;
  float reach = 0.26 + 1.5 * pow(stream, 2.3);
  float veil = exp(-e / reach * 1.55) * (0.35 + 0.95 * stream);
  // the flares: tongues, few and long, each swelling and sinking at its own pace
  float ton = pow(smoothstep(0.52, 0.86, cNoise(a, 3.1, t * 0.23, 14.0)), 1.4);
  float edge = cNoise(a + e * 0.5 * sin(t * 0.3 + a * 2.0), 9.0, e * 1.6 - t * 1.0, 21.0);
  float flare = ton * exp(-e * 1.25) * smoothstep(0.3, 0.7, edge) * 1.25;
  float air = 0.42 * exp(-e * 2.6) + 0.13 * exp(-e * 0.85);
  float ring = exp(-e * 11.0);
  vec3 c = vec3(1.0, 0.36, 0.07) * veil * 0.9 + vec3(1.0, 0.58, 0.15) * flare + vec3(1.0, 0.42, 0.1) * air + vec3(1.0, 0.82, 0.42) * ring * 0.9;
  return c * inn * smoothstep(1.0, 0.55, d / 4.6);
}
`;
