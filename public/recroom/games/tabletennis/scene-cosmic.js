// Ping Pong scene 2, Cosmic: the same deep space as Air Hockey's Cosmic table and Pop-A-Shot's machine. A
// black glass table with neon for its lines and its rim, on a black glass deck that the nebula shines through.
// The nebula and the galaxy are the other games' own (hoops/cosmic.js makeCosmicTextures).

import { COURT } from './court.js';
import { primList, makeLamps, TABLE_GLSL } from './view-trace.js';
import { netPosts, boardPlaces } from './scene-parts.js';

const { W, L, H } = COURT;

// The rim's light on anything near it: four tubes round the table, magenta to the left, cyan to the right.
export const NEON_GLSL = `
const vec3 C_CYAN = vec3(0.045, 0.62, 1.0);
const vec3 C_MAG = vec3(1.0, 0.05, 0.60);
const vec3 C_VIO = vec3(0.34, 0.15, 1.0);
vec3 tubeAt(vec3 P, vec3 N, vec3 a, vec3 b, vec3 c) {
  vec3 d = b - a; float k = clamp(dot(P - a, d) / dot(d, d), 0.0, 1.0); vec3 q = a + d * k - P; float l2 = dot(q, q) + 4e-4, l = sqrt(l2);
  return c * (max(dot(N, q / l), 0.0) * 0.8 + 0.2) / (l * (1.0 + 2.2 * l));
}
vec3 neonRound(vec3 P, vec3 N) {
  const float X = ${(W / 2 + 0.004).toFixed(4)}, Y = ${(L / 2 + 0.004).toFixed(4)}, Z = -0.02;
  vec3 e = tubeAt(P, N, vec3(-X, -Y, Z), vec3(-X, Y, Z), C_MAG) + tubeAt(P, N, vec3(X, -Y, Z), vec3(X, Y, Z), C_CYAN);
  e += (tubeAt(P, N, vec3(-X, -Y, Z), vec3(X, -Y, Z), mix(C_MAG, C_CYAN, smoothstep(-X, X, P.x))) + tubeAt(P, N, vec3(-X, Y, Z), vec3(X, Y, Z), mix(C_MAG, C_CYAN, smoothstep(-X, X, P.x)))) * 0.8;
  return e;
}
`;

/** How strongly the sky moves, all of it: 1 as shipped, 0 stands still, 2 double. */
export const COSMIC_MOTION = 1;

const SKY_P = `vec2 skyP(vec3 d) { // the sky is a plane seen from below: straight ahead (or straight down) is its middle
  if (uAbove > 0.5) return vec2(d.x, d.y) * uSgn / (1.0 - min(d.z, 0.9)) * 2.7 + vec2(-0.12, 0.05);
  return vec2(d.x, d.z) / (1.0 + max(d.y, -0.95)) + vec2(0.04, 0.0);
}
// a place in the sky on the galaxy's disc, tilted as it is
vec2 galP(vec2 p) {
  vec2 q;
  if (uAbove > 1.5) { q = p - vec2(-0.12, 0.05); q = (q * (q.y > 0.0 ? 1.0 : -1.0) - vec2(-0.143, 0.575)) / 0.075; } // two devices: one past each end of the table
  else q = uAbove > 0.5 ? (p - vec2(0.157, 0.32)) / 0.115 : (p - vec2(-0.105, -0.085)) / 0.062;
  return vec2(q.x * 0.9 + q.y * 0.43, (q.y * 0.9 - q.x * 0.43) / 0.62);
}
vec3 glassRay(vec3 d) { return normalize(vec3(d.xy, -abs(d.z) * 1.6)); } // through the table's thick glass
`;

// The sky as the eye sees it, moving (view-sky.js draws it: uT0 its clock, uK how strongly it moves). Lengths are of
// the sky plane: from Above 1 is about 1200 CSS px on an iPad, from Behind 2500, so there all is half the size.
// Every rate goes a whole number of times into its two-hour round.
const SKY_COMMON = `
${SKY_P}
// whether the eye sees the table's top in direction d
bool onTable(vec3 eye, vec3 d) { vec2 P = eye.xy - d.xy * eye.z / d.z; return d.z < -0.01 && abs(P.x) < ${(W / 2 - 0.004).toFixed(4)} && abs(P.y) < ${(L / 2 - 0.004).toFixed(4)}; }
uniform float uT0, uK;
const float RATE = 6.2831853 / 7200.0;
`;
// The sky alone, for view-sky.js's small picture of it: its clouds, the galaxy in them, and what the table's glass
// does to both. The stars are drawn apart, sharp.
const SKY_HALF = `
${SKY_COMMON}
// Smoke in slow motion. A slow whirling flow carries the clouds along; a picture carried far would be torn, so two
// are carried, each let go and taken up again while the other shows. Each place does so at a time of its own.
vec2 flow(vec2 p) {
  float a = uT0 * RATE * 171.0, b = uT0 * RATE * 113.0;
  return vec2(0.55, -0.35) + vec2(sin(p.y * 5.3 + p.x * 1.9 + a) + 0.55 * sin(p.y * 12.1 - p.x * 6.3 - b), sin(p.x * 4.9 - p.y * 2.3 - b) + 0.55 * cos(p.x * 11.3 + p.y * 7.1 + a));
}
vec4 clouds(vec2 p, float lod) {
  float z = uAbove > 0.5 ? 1.0 : 2.0; vec2 s = p * z, v = flow(s) * (0.14 * uK / z);
  float h = uT0 / 12.0 + 0.22 * sin(s.x * 3.1 + s.y * 4.3), i = fract(h), j = fract(h + 0.5);
  vec2 a = p - v * (i - 0.5), b = p - v * (j - 0.5);
  vec4 A = textureLod(uNeb, 0.5 + a * (0.52 / (length(a) + 0.3)), lod), B = textureLod(uNeb, 0.5 + b * (0.52 / (length(b) + 0.3)), lod);
  vec4 t = mix(A, B, abs(1.0 - 2.0 * i));
  t.rgb *= t.rgb * 0.95 * (1.0 + 0.16 * uK * sin(uT0 * RATE * 720.0 + s.x * 2.0 - s.y * 1.5)); // its breath, 10 s
  return t;
}
vec3 sky(vec3 d, vec4 t) {
  vec2 p = skyP(d); vec3 c = t.rgb;
  vec2 q = galP(p); float r2 = dot(q, q), e = 1.0 - smoothstep(0.86, 0.97, r2);
  if (e > 0.0) { // its core goes round a little faster than its arms
    vec2 a = vec2(uTurn.x * q.x - uTurn.y * q.y, uTurn.y * q.x + uTurn.x * q.y), b = vec2(uTurn.z * q.x - uTurn.w * q.y, uTurn.w * q.x + uTurn.z * q.y);
    c += mix(textureLod(uGal, 0.5 + 0.5 * b, 0.0).rgb, textureLod(uGal, 0.5 + 0.5 * a, 0.0).rgb, smoothstep(0.03, 0.16, r2)) * e * 1.1;
    c += vec3(1.0, 0.72, 0.80) * exp(-r2 * 26.0) * 0.45 * uK * (0.5 + 0.5 * sin(uT0 * RATE * 1030.0));
  }
  return c;
}
// What the eye sees of it in direction d, and in a how much starlight its clouds let through there.
vec4 skySeen(vec3 eye, vec3 d) {
  bool on = onTable(eye, d); vec3 r = on ? glassRay(d) : d;
  vec4 t = clouds(skyP(r), on ? 2.0 : 0.0);
  vec3 c = sky(r, t);
  if (on && uAbove > 0.5) c *= 0.62 / (1.0 + 3.36 * dot(c, vec3(0.3, 0.5, 0.2))); // its bright knots held down: the ball flies over them
  return vec4(c, t.a);
}
`;

// One star to a cell of a grid in the sky plane, most of them faint; w is how wide a small one is there. The three
// grids: cells a unit, how many have a star, how bright, how wide, and how fast they drift: the near ones faster.
const SKY_STARS = `
${SKY_COMMON}
vec3 skyDir(vec2 p) { // skyP backwards
  if (uAbove > 0.5) { vec2 u = (p - vec2(-0.12, 0.05)) * uSgn / 2.7; return vec3(2.0 * u, dot(u, u) - 1.0) / (1.0 + dot(u, u)); }
  vec2 u = p - vec2(0.04, 0.0); return vec3(2.0 * u.x, 1.0 - dot(u, u), 2.0 * u.y) / (1.0 + dot(u, u));
}`;
const STARS = [{ den: 30, share: 0.40, amp: 1.5, w: 1, go: 0.0026, off: 0 }, { den: 70, share: 0.34, amp: 0.6, w: 1, go: 0.0009, off: 3.1 }, { den: 7, share: 0.30, amp: 2.6, w: 1.3, go: 0.0052, off: 7.7 }];

export const cosmic = {
  id: 'cosmic',
  exposure: 1.0,
  vignette: 0.35,
  sky: true,
  ambUp: [0.05, 0.045, 0.10], ambDn: [0.05, 0.03, 0.10], ambFloor: [0.04, 0.02, 0.08],
  envHi: [0.05, 0.05, 0.13], envLo: [0.10, 0.03, 0.13],
  tableGloss: 1.0,
  net: { thread: [0.10, 0.10, 0.26], tape: [0.5, 0.6, 0.8], glow: 1 },
  ball: { col: [0.55, 0.57, 0.60], ink: [0.16, 0.08, 0.6], glow: [0.20, 0.27, 0.36] },
  mark: [0.35, 0.85, 1.0],

  lamps: (lay) => makeLamps([
    { p: [lay.sgn * 1.2, 0, 2.7], half: [0.15, 0.15], e: [0.80, 0.88, 1.30] },
    { p: [-1.6, 2.2, 2.2], half: [0.2, 0.2], e: [0.22, 0.26, 0.40] },
    { p: [1.6, -2.2, 2.2], half: [0.2, 0.2], e: [0.22, 0.26, 0.40] },
  ]),
  build(lay) {
    const o = primList();
    o.box(0, [0, 0, -0.011], [W / 2 - 0.004, L / 2 - 0.004, 0.011], 1, 0.002);
    netPosts(o, 7);
    // the rim: a tube let into an alloy edge
    const X = W / 2 + 0.002, Y = L / 2 + 0.002;
    for (const x of [-1, 1]) { o.rod(0, [x * X, -Y, -0.011], [x * X, Y, -0.011], 0.0075, x < 0 ? 20 : 21, -1); }
    for (const y of [-1, 1]) { o.rod(0, [-X, y * Y, -0.011], [X, y * Y, -0.011], 0.0075, 22, -1); }
    o.box(1, [0, 0, -0.045], [W / 2 - 0.05, L / 2 - 0.05, 0.022], 2, 0.008);
    for (const y of [-1, 1]) {
      for (const x of [-1, 1]) {
        o.box(1, [x * 0.46, y * 0.92, -0.40], [0.03, 0.13, 0.34], 2, 0.01);
        o.rod(1, [x * 0.46, y * 0.92 - 0.134, -0.70], [x * 0.46, y * 0.92 - 0.134, -0.09], 0.006, x < 0 ? 20 : 21, -1);
        o.box(1, [x * 0.46, y * 0.92, -H + 0.012], [0.13, 0.22, 0.012], 2, 0.006);
      }
    }
    let boards;
    if (lay.view === 0) {
      boards = boardPlaces(lay, -H + 0.05);
    } else {
      const F = 3.2;
      boards = [{ c: [0, F, 0.36], r: [0.72, 0, 0], u: [0, 0, 0.36], near: true }];
    }
    return { prims: o.done(), boards };
  },

  glsl: `
#define NO_LAMPS 1
#define AMBIENT vec3(0.035, 0.025, 0.07)
${TABLE_GLSL}
${NEON_GLSL}
${SKY_P}
vec3 sky(vec3 d, bool cam) { // what a mirror sees of it, still and without stars; what the eye sees itself is skyLive's
  vec2 p = skyP(d);
  vec4 t = textureLod(uNeb, 0.5 + p * (0.52 / (length(p) + 0.3)), 2.0);
  vec3 c = t.rgb * t.rgb * 0.95;
  vec2 q = galP(p); float e = 1.0 - smoothstep(0.86, 0.97, dot(q, q));
  if (e > 0.0) c += textureLod(uGal, 0.5 + 0.5 * q, 0.0).rgb * e * 1.1;
  return c;
}
// a tube seen on the glass: white-hot gas, coloured light round it
vec3 tube(float d, float w, vec3 c) {
  d = abs(d); float q = d / w;
  float body = 1.0 - smoothstep(w * 0.8, w * 1.05, d), gas = 1.0 - smoothstep(w * 0.2, w * 0.8, d);
  float glow = 0.28 * exp(-max(q - 1.0, 0.0) * 0.55) + 0.18 / (1.0 + q * q * 0.12) * exp(-q * 0.05);
  return c * (glow + 1.0 * body) + (c * 0.45 + 0.5) * gas * 0.95;
}
void material(Hit h, vec3 P, vec3 V, inout M m) {
  int id = int(h.mat + 0.5);
  if (id == 1) {
    vec2 p = P.xy, w = p * uSgn;
    m.alb = vec3(0.017, 0.017, 0.044); m.rough = 0.09; m.f0 = 0.05;
    if (h.n.z > 0.5) {
      vec3 side = mix(C_MAG, C_CYAN, smoothstep(-0.7, 0.7, p.x));
      vec2 e = HT - abs(p);
      float d = length(max(0.020 - e, 0.0)) ; float bx = min(e.x, e.y);
      m.emit = tube(bx - 0.016, 0.0042, side) * 0.95;
      m.emit += tube(p.x, 0.0014, C_VIO * 0.7 + vec3(0.2)) * 0.62;
      // the smoked glass lets a little of the sky through, and holds a fine dust of light
      float thro = uAbove > 0.5 ? 0.21 : 0.16;
      if (gEye) gSky = thro; else m.emit += sky(glassRay(-V), false) * thro;
      m.emit += neonRound(vec3(p, 0.02), vec3(0, 0, 1)) * 0.0042;
      float g = fbm(w * 9.0); m.rough = 0.08 + 0.05 * g;
      m.alb *= 0.94 + 0.12 * g;
      m.alb *= 1.0 - 0.8 * (1.0 - smoothstep(0.0012, 0.0026, abs(p.y)));
    }
  } else if (id == 0) {
    vec2 w = P.xy * uSgn;
    m.alb = vec3(0.010, 0.009, 0.020); m.rough = 0.12; m.f0 = 0.05;
    // the deck: large glass plates over the drop, a thin joint between them
    vec2 q = abs(fract(w / 1.1 + 0.5) - 0.5) * 1.1; float j = 1.0 - smoothstep(0.0025, 0.005, min(q.x, q.y));
    float g = fbm(w * 3.0);
    float thro = (uAbove > 0.5 ? 0.80 : 0.55) * (1.0 - j);
    m.emit = C_VIO * j * 0.05;
    m.emit += neonRound(P, h.n) * vec3(0.024, 0.022, 0.030) * (0.75 + 0.5 * g);
    m.rough = 0.10 + 0.06 * g;
    float far = smoothstep(2.2, 5.0, length(P.xy)); if (uAbove < 0.5) { m.emit *= 1.0 - far; thro = mix(thro, 0.8, far); m.f0 = mix(m.f0, 0.0, far); m.rough = mix(m.rough, 1.0, far); m.alb *= 1.0 - far; }
    if (gEye) gSky = thro; else m.emit += sky(-V, false) * thro;
  } else if (id >= 20 && id <= 22) {
    vec3 c = id == 20 ? C_MAG : id == 21 ? C_CYAN : mix(C_MAG, C_CYAN, smoothstep(-0.7, 0.7, P.x));
    float k = max(dot(h.n, V), 0.0);
    m.alb = vec3(0.02); m.emit = c * 1.5 + (c * 0.4 + 0.6) * 1.6 * smoothstep(0.45, 0.95, k); m.rough = 0.3;
  } else if (id == 90) { bool tp = P.z > ${(COURT.NET_H - 0.016).toFixed(4)}; m.alb = vec3(0.1); m.emit = tp ? vec3(0.35, 0.75, 1.0) * 0.9 : C_VIO * 0.25; }
  else if (id == 7) { m.alb = vec3(0.16, 0.17, 0.23); m.metal = 1.0; m.rough = 0.55; m.emit = neonRound(P, h.n) * 0.01; }
  else { m.alb = vec3(0.022, 0.020, 0.040); m.rough = 0.5; m.f0 = 0.04; m.emit = neonRound(P, h.n) * 0.006 * vec3(1.0); }
}`,

  skyLive: { half: SKY_HALF, stars: SKY_STARS, layers: STARS },

  /** SKY_P's skyP, for the page: a direction's place in the sky plane. */
  skyPlace: (x, y, z, lay) => (lay.view === 0 ? [((x * lay.sgn) / (1 - Math.min(z, 0.9))) * 2.7 - 0.12, ((y * lay.sgn) / (1 - Math.min(z, 0.9))) * 2.7 + 0.05] : [x / (1 + Math.max(y, -0.95)) + 0.04, z / (1 + Math.max(y, -0.95))]),

  paintAtlas(c, w, h) { c.fillStyle = '#000'; c.fillRect(0, 0, w, h); },
};
