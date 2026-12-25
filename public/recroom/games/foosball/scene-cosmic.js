// Foosball scene 2, Cosmic: the deep space of Air Hockey's, Pop-A-Shot's and Ping Pong's Cosmic. A black glass
// playfield with light for its lines, neon let into the cabinet's edge, on a black glass deck that the nebula shines
// through. The nebula and the galaxy are the other games' own (hoops/cosmic.js makeCosmicTextures).

import { TABLE } from './table.js';
import { primList, makeLamps, TABLE_GLSL, paintLabels } from './view-trace.js';
import { tableParts, boardParts, endBoards, SKIRT } from './scene-parts.js';

const { W, RAIL, WALL_H, H } = TABLE;

// The cabinet's neon on anything near it: four tubes round its top, magenta along one side of the world and cyan
// along the other, so that on two devices each side keeps its colour across the seam. (NEON_OY and uSgn: see who includes it.)
export const NEON_GLSL = `
const vec3 C_CYAN = vec3(0.045, 0.62, 1.0);
const vec3 C_MAG = vec3(1.0, 0.05, 0.60);
const vec3 C_VIO = vec3(0.34, 0.15, 1.0);
const vec3 C_HOST = vec3(1.0, 0.035, 0.16);
const vec3 C_GUEST = vec3(0.02, 0.26, 1.0);
vec3 sideCol(float x) { return mix(C_MAG, C_CYAN, smoothstep(-0.36, 0.36, x * uSgn)); }
vec3 tubeAt(vec3 P, vec3 N, vec3 a, vec3 b, vec3 c) {
  vec3 d = b - a; float k = clamp(dot(P - a, d) / dot(d, d), 0.0, 1.0); vec3 q = a + d * k - P; float l2 = dot(q, q) + 3e-4, l = sqrt(l2);
  return c * (max(dot(N, q / l), 0.0) * 0.8 + 0.2) / (l * (1.0 + 4.0 * l));
}
vec3 neonRound(vec3 P, vec3 N) {
  const float X = ${(W / 2 + RAIL / 2).toFixed(4)}, Z = ${(WALL_H + 0.001).toFixed(4)}; float Y = NEON_OY - 0.016;
  vec3 e = tubeAt(P, N, vec3(-X, -Y, Z), vec3(-X, Y, Z), sideCol(-1.0)) + tubeAt(P, N, vec3(X, -Y, Z), vec3(X, Y, Z), sideCol(1.0)); vec3 m = sideCol(P.x);
  return e + (tubeAt(P, N, vec3(-X, -Y, Z), vec3(X, -Y, Z), m) + tubeAt(P, N, vec3(-X, Y, Z), vec3(X, Y, Z), m)) * 0.8;
}
`;

/** How strongly the sky moves, all of it: 1 as shipped, 0 stands still, 2 double. */
export const COSMIC_MOTION = 1;

const SKY_P = `vec2 skyP(vec3 d) { // the sky is a plane seen from below: straight ahead (or straight down) is its middle
  if (uAbove > 0.5) return vec2(d.x, d.y) * uSgn / (1.0 - min(d.z, 0.9)) * 2.7 + vec2(-0.12, 0.05);
  return vec2(d.x, d.z) / (1.0 + max(d.y, -0.95)) + vec2(0.04, 0.36);
}
// a place in the sky on the galaxy's disc, tilted as it is
vec2 galP(vec2 p) {
  vec2 q;
  if (uAbove > 1.5) { q = p - vec2(-0.12, 0.05); q = (q * (q.y > 0.0 ? 1.0 : -1.0) - vec2(-0.143, 0.575)) / 0.075; } // two devices: one past each end of the table, under the handle board
  else q = uAbove > 0.5 ? (p - vec2(0.157, 0.32)) / 0.115 : (p - vec2(-0.080, 0.132)) / 0.052;
  return vec2(q.x * 0.9 + q.y * 0.43, (q.y * 0.9 - q.x * 0.43) / 0.62);
}
vec3 glassRay(vec3 d) { return normalize(vec3(d.xy, -abs(d.z) * 1.6)); } // through the playfield's thick glass
`;

// The sky as the eye sees it, moving (view-sky.js draws it: uT0 its clock, uK how strongly it moves). Lengths are of
// the sky plane: from Above 1 is about 1200 CSS px on an iPad, from Behind 2500, so there all is half the size.
// Every rate goes a whole number of times into its two-hour round.
const SKY_COMMON = `
${SKY_P}
uniform float uFL;
// whether the eye sees the playfield in direction d
bool onTable(vec3 eye, vec3 d) { vec2 P = eye.xy - d.xy * eye.z / d.z; return d.z < -0.01 && abs(P.x) < ${(TABLE.W / 2).toFixed(4)} && abs(P.y) < uFL; }
uniform float uT0, uK;
const float RATE = 6.2831853 / 7200.0;
`;
const SKY_CLOUDS = `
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
`;
const SKY_REST = `
${SKY_COMMON}
vec3 sky(vec3 d, vec4 t) {
  vec2 p = skyP(d); vec3 c = t.rgb * t.rgb;
  vec2 q = galP(p); float r2 = dot(q, q), e = 1.0 - smoothstep(0.86, 0.97, r2);
  if (e > 0.0) { // its core goes round a little faster than its arms
    vec2 a = vec2(uTurn.x * q.x - uTurn.y * q.y, uTurn.y * q.x + uTurn.x * q.y), b = vec2(uTurn.z * q.x - uTurn.w * q.y, uTurn.w * q.x + uTurn.z * q.y);
    c += mix(textureLod(uGal, 0.5 + 0.5 * b, 0.0).rgb, textureLod(uGal, 0.5 + 0.5 * a, 0.0).rgb, smoothstep(0.03, 0.16, r2)) * e * 1.1;
    c += vec3(1.0, 0.72, 0.80) * exp(-r2 * 26.0) * 0.45 * uK * (0.5 + 0.5 * sin(uT0 * RATE * 1030.0));
  }
  return c;
}
vec3 skySeen(vec3 eye, vec3 d, vec4 clouds) {
  if (!onTable(eye, d)) return sky(d, clouds);
  vec3 c = sky(glassRay(d), clouds);
  c *= 0.80 / (1.0 + 2.6 * dot(c, vec3(0.3, 0.5, 0.2))); // its bright knots held down: the ball rolls over them
  return c;
}
`;

// One star to a cell of a grid in the sky plane, most of them faint; w is how wide a small one is there. The three
// grids: cells a unit, how many have a star, how bright, how wide, and how fast they drift: the near ones faster.
const SKY_STARS = `
${SKY_COMMON}
vec3 skyDir(vec2 p) { // skyP backwards
  if (uAbove > 0.5) { vec2 u = (p - vec2(-0.12, 0.05)) * uSgn / 2.7; return vec3(2.0 * u, dot(u, u) - 1.0) / (1.0 + dot(u, u)); }
  vec2 u = p - vec2(0.04, 0.36); return vec3(2.0 * u.x, 1.0 - dot(u, u), 2.0 * u.y) / (1.0 + dot(u, u));
}`;
const STARS = [{ den: 30, share: 0.40, amp: 1.5, w: 1, go: 0.0026, off: 0 }, { den: 70, share: 0.34, amp: 0.6, w: 1, go: 0.0009, off: 3.1 }, { den: 7, share: 0.30, amp: 2.6, w: 1.3, go: 0.0052, off: 7.7 }];

export const cosmic = {
  id: 'cosmic',
  exposure: 1.0,
  vignette: 0.35,
  sky: true,
  ambUp: [0.06, 0.05, 0.12], ambDn: [0.05, 0.03, 0.10], ambFloor: [0.04, 0.02, 0.08],
  envHi: [0.07, 0.06, 0.18], envLo: [0.10, 0.03, 0.13], tubes: [0.20, 0.45, 1.0],
  field: [0.03, 0.02, 0.09], wall: [0.05, 0.03, 0.10],
  gloss: 1.0,
  men: { host: [1.0, 0.030, 0.17], guest: [0.015, 0.26, 1.0], rough: 0.22, f0: 0.05 },
  ball: { col: [0.8, 0.8, 0.6], ink: [0.5, 0.4, 0.1], glow: [0, 0, 0] },
  boardSize: [0.105, 0.044],

  lamps: (lay) => makeLamps([
    { p: [lay.sgn * 0.62, 0.1 * lay.sgn, 1.55], half: [0.12, 0.12], e: [0.34, 0.36, 0.62] },
    { p: [-0.95, 1.35, 1.75], half: [0.16, 0.16], e: [0.12, 0.13, 0.24] },
    { p: [0.95, -1.35, 1.75], half: [0.16, 0.16], e: [0.12, 0.13, 0.24] },
  ]),
  build(lay) {
    const o = primList();
    if (lay.strip) { boardParts(o, lay); return { prims: o.done(), boards: [] }; }
    tableParts(o, lay, { legs: false });
    if (lay.view === 0) boardParts(o, lay);
    const X = W / 2 + RAIL / 2, Y = lay.OY - 0.016, Z = WALL_H + 0.001;
    for (const x of [-1, 1]) o.rod(0, [x * X, -Y, Z], [x * X, Y, Z], 0.0048, 20, -1);
    for (const y of [-1, 1]) o.rod(0, [-X, y * Y, Z], [X, y * Y, Z], 0.0048, 20, -1);
    for (const y of [-1, 1]) for (const x of [-1, 1]) { // blades for legs, a line of light down each
      o.box(1, [x * 0.30, y * (lay.OY - 0.15), -(SKIRT + H - 0.02) / 2], [0.022, 0.10, (H - 0.02 - SKIRT) / 2], 8, 0.008);
      o.box(1, [x * 0.30, y * (lay.OY - 0.15), -H + 0.01], [0.07, 0.15, 0.01], 8, 0.006);
      o.rod(1, [x * 0.30, y * (lay.OY - 0.045), -H + 0.05], [x * 0.30, y * (lay.OY - 0.045), -SKIRT - 0.02], 0.005, 20, -1);
    }
    return { prims: o.done(), boards: endBoards(lay, ...cosmic.boardSize, 0.215) };
  },

  glsl: `
#define NO_LAMPS 1
#define AMBIENT vec3(0.030, 0.022, 0.06)
#define NEON_OY uTab.y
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
// a tube of light seen in the glass: white-hot in the middle, its colour round it
vec3 tube(float d, float w, vec3 c) {
  d = abs(d); float q = d / w;
  float body = 1.0 - smoothstep(w * 0.8, w * 1.05, d), gas = 1.0 - smoothstep(w * 0.2, w * 0.8, d);
  float glow = 0.28 * exp(-max(q - 1.0, 0.0) * 0.55) + 0.18 / (1.0 + q * q * 0.12) * exp(-q * 0.05);
  return c * (glow + body) + (c * 0.45 + 0.5) * gas * 0.95;
}
void through(float k, vec3 d, inout M m) { if (gEye && uStrip < 0.5) gSky = k; else m.emit += sky(d, false) * k; }
vec3 ownCol(vec3 P) { return (uStrip > 0.5 ? uSgn < 0.0 : P.y * uSgn > 0.0) ? C_HOST : C_GUEST; }
void material(Hit h, vec3 P, vec3 V, inout M m) {
  int id = int(h.mat + 0.5);
  vec2 w = P.xy * uSgn;
  if (id == 1) {
    vec2 p = P.xy, q = fold(p); float g = fbm(w * 9.0);
    m.alb = vec3(0.012, 0.011, 0.034) * (0.94 + 0.12 * g); m.rough = 0.08 + 0.06 * g; m.f0 = 0.05;
    // the lines: violet in the middle, each end's own colour round its goal
    vec3 c = mix(C_VIO + vec3(0.10, 0.12, 0.0), ownCol(P) + 0.06, smoothstep(0.30, 0.44, q.y));
    m.emit = tube(lineDist(p), 0.0021, c) * 0.80;
    float r = ramp(p); m.emit += tube(r, 0.0015, sideCol(p.x)) * 0.5; if (r > 0.0) { m.emit += sideCol(p.x) * 0.02; m.n = normalize(m.n + vec3(-sign(p) * 0.10, 0.0)); }
    // a fine grid lies deep in the glass
    vec2 k = abs(fract(q / 0.05 + 0.5) - 0.5) * 0.05; m.emit += C_VIO * 0.045 * (1.0 - smoothstep(0.0003, 0.0011, min(k.x, k.y)));
    m.emit += neonRound(vec3(p, 0.004), vec3(0, 0, 1)) * 0.0058;
    through(0.42, glassRay(-V), m);
  } else if (id == 0) {
    m.alb = vec3(0.010, 0.009, 0.020); m.rough = 0.12; m.f0 = 0.05;
    // the deck: large glass plates over the drop, a thin joint between them
    vec2 q = abs(fract(w / 0.8 + 0.5) - 0.5) * 0.8; float j = 1.0 - smoothstep(0.002, 0.004, min(q.x, q.y)), g = fbm(w * 3.0);
    float thro = (uAbove > 0.5 ? 0.80 : 0.60) * (1.0 - j);
    m.emit = C_VIO * j * 0.05 + neonRound(P, h.n) * vec3(0.034, 0.030, 0.042) * (0.75 + 0.5 * g);
    m.rough = 0.10 + 0.06 * g; if (uAbove > 0.5) m.f0 = 0.006; // from straight above it would mirror the lamps, as smudges beside the table
    float far = smoothstep(1.6, 3.6, length(P.xy)); if (uAbove < 0.5) { m.emit *= 1.0 - far; thro = mix(thro, 0.85, far); m.f0 = mix(m.f0, 0.0, far); m.rough = mix(m.rough, 1.0, far); m.alb *= 1.0 - far; }
    through(thro, -V, m);
  } else if (id == 20) {
    vec3 c = sideCol(P.x); float k = max(dot(h.n, V), 0.0);
    m.alb = vec3(0.02); m.emit = c * 1.5 + (c * 0.4 + 0.6) * 1.6 * smoothstep(0.45, 0.95, k); m.rough = 0.3;
  } else if (id == 2) {
    int s = boardSide(P, h.n); float g = vnoise(w * 900.0);
    m.alb = vec3(0.022, 0.020, 0.042) * (0.8 + 0.4 * fbm(w * 8.0)); m.rough = 0.30 + 0.06 * g; m.f0 = 0.05; m.emit = neonRound(P, h.n) * 0.0042;
    if (s == 0) { vec2 a = abs(P.xy); float d = a.x > HW ? abs(a.x - HW - ${(RAIL / 2).toFixed(4)}) : a.y > uTab.x ? abs(uTab.y - 0.016 - a.y) : 1.0; m.emit += sideCol(P.x) * (0.55 * exp(-max(d - 0.0045, 0.0) * 420.0) + 0.10 * exp(-d * 70.0));
      if (a.x < 0.094 && a.y > uTab.x) { float e = P.y < 0.0 ? 1.0 : -1.0; vec2 t = vec2(P.x * e / 0.080, (abs(P.y) - uTab.x - 0.042) * -1.0 / 0.0255); float v = textureLod(uAtlas, vec2(0.75 + t.x * 0.25, 0.375 - t.y * 0.125), 0.0).r; if (max(abs(t.x), abs(t.y)) < 1.0) m.emit += (C_VIO * 0.9 + 0.25) * v; } }
    else if (s == 1) { float z = P.z; vec3 c = abs(h.n.x) > 0.5 ? sideCol(P.x) : ownCol(P);
      if (abs(h.n.y) > 0.5) { vec2 q = vec2(abs(P.x) - ${(TABLE.GOAL_W / 2).toFixed(4)}, z - ${TABLE.GOAL_H.toFixed(4)}); m.emit += tube(max(q.x, q.y) - 0.004, 0.0026, c) * 0.9; }
      m.emit += c * 0.05 * exp(-z * 40.0); }
    else { vec2 q = vec2(abs(h.n.x) > 0.5 ? P.y : P.x, P.z); m.emit += tube(q.y + 0.20, 0.0022, sideCol(P.x)) * 0.35; }
  } else if (id == 3) { m.alb = vec3(0.02); m.rough = 0.5; m.emit = ownCol(P) * 0.30; }
  else if (id == 6) {
    // the handle board: smoked glass over the same sky, light round its wells and its edge
    vec2 d = wellDist(P.xy); vec3 c = ownCol(P); float g = fbm(w * 9.0);
    m.alb = vec3(0.012, 0.011, 0.030); m.rough = 0.10 + 0.06 * g; m.f0 = 0.05;
    if (h.n.z > 0.5) {
      m.emit = tube(d.x - 0.0055, 0.0017, c) * 0.85 + (c * 0.75 + 0.30) * labelInk(P.xy) * 0.95;
      vec2 q = h.h.xy - abs(h.lp.xy); float e = 1.0; if (uStrip > 0.5) m.emit += C_VIO * 0.012;
      if (uStrip > 0.5) { m.emit += C_VIO * 0.018; m.rough = 0.8; m.f0 = 0.01; } else through(0.34, -V, m);
    } else m.emit = c * 0.015;
  } else if (id == 7) { // the wells: black, a mesh of light far down
    vec2 k = abs(fract(P.xy / 0.012 + 0.5) - 0.5) * 0.012; vec2 d = wellDist(P.xy);
    m.alb = vec3(0.012, 0.011, 0.028); m.rough = 0.7; m.f0 = 0.02; m.emit = ownCol(P) * (0.035 * (1.0 - smoothstep(0.0003, 0.0010, min(k.x, k.y))) + 0.16 * exp(d.x * 170.0) + 0.012);
  } else { m.alb = vec3(0.022, 0.020, 0.040); m.rough = 0.4; m.f0 = 0.04; m.emit = neonRound(P, h.n) * 0.006; }
}`,

  skyLive: { clouds: SKY_CLOUDS, rest: SKY_REST, stars: SKY_STARS, layers: STARS },

  /** SKY_P's skyP, for the page: a direction's place in the sky plane. */
  skyPlace: (x, y, z, lay) => (lay.view === 0 ? [((x * lay.sgn) / (1 - Math.min(z, 0.9))) * 2.7 - 0.12, ((y * lay.sgn) / (1 - Math.min(z, 0.9))) * 2.7 + 0.05] : [x / (1 + Math.max(y, -0.95)) + 0.04, z / (1 + Math.max(y, -0.95)) + 0.36]),

  paintAtlas(c, w, h) {
    c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
    const font = (px) => `600 ${px}px "Avenir Next", Avenir, Futura, "Helvetica Neue", Arial, sans-serif`;
    c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = font(150); if ('letterSpacing' in c) c.letterSpacing = '14px';
    c.fillText('REC ROOM', w * 0.75 + 7, h * 0.375, w * 0.46);
    if ('letterSpacing' in c) c.letterSpacing = '0px';
    paintLabels(c, w, h, font);
  },
};
