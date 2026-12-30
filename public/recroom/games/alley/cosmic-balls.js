// Skee Ball's Cosmic balls (Overhead view): eight moons and the sun, shaded on the GPU. Loaded only when the scene
// is Cosmic. Each moon's skin (colour and height) is painted once into a small map; a frame looks it up through the
// ball's own turn, so craters and cracks roll with the ball, and lights it by its bumps. The sun is worked out
// afresh each frame: its surface boils, and what rolls with the ball (spots, bright country) turns with it.
//
//   const balls = createBalls(kit);                 // kit: gl/kit.js
//   balls.size(rpx)  -> { w, h }                    // the sheet's size in px for balls of radius rpx
//   balls.draw(list, rpx, y0, t)                    // the sheet, its lower left corner at (0, y0) of the canvas
//   list: [{ kind 0..8, m (3x3, object to world, by rows), warm: [x, y, z, strength], cell }]; cell is set here
//   to { x, y, s, half }: a square of s px in the sheet (from its top left), the ball's centre in its middle, `half`
//   ball radii from the middle to the edge.

export const MOONS = 8;
export const SUN = 8; // the kind number of the last ball
const MAP_W = 640; // a moon's map, px: about one to a screen px round the largest ball
const MAP_H = 320;
const MOON_HALF = 1.3; // a moon's cell reaches this many radii: room for its glow
const SUN_HALF = 3.2; // the sun's: room for the corona and the flares
const COLS = 4;
const ROWS = 3;

/** Each kind's glow, 0 to 255: its rim, its trail. In the order of the balls. */
export const BALL_RGB = [
  [190, 205, 235], // 1 grey, cratered
  [255, 226, 84], // 2 sulphur yellow, volcanic
  [150, 226, 255], // 3 white ice, cracked
  [255, 158, 62], // 4 orange, hazy
  [255, 104, 74], // 5 rust red
  [96, 160, 255], // 6 blue-white, dark seas
  [120, 255, 178], // 7 pale green, the great scar
  [186, 120, 255], // 8 violet, bright rays
  [255, 168, 56], // 9 the sun
];

const NOISE = `
float sq(float x) { return x * x; }
float h13(vec3 p) {
  uvec3 q = uvec3(ivec3(floor(p)) + 1024);
  uint h = q.x * 374761393u + q.y * 668265263u + q.z * 2147483647u + q.z * 974634241u;
  h = (h ^ (h >> 13)) * 1274126177u;
  return float((h ^ (h >> 16)) & 65535u) / 65535.0;
}
float n3(vec3 p) {
  vec3 i = floor(p), f = p - i;
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(mix(h13(i), h13(i + vec3(1, 0, 0)), f.x), mix(h13(i + vec3(0, 1, 0)), h13(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(h13(i + vec3(0, 0, 1)), h13(i + vec3(1, 0, 1)), f.x), mix(h13(i + vec3(0, 1, 1)), h13(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
const mat3 RT = mat3(0.0, 0.8, 0.6, -0.8, 0.36, -0.48, -0.6, -0.48, 0.64);
float fb(vec3 p, int n) { float a = 0.5, v = 0.0, w = 0.0; for (int i = 0; i < n; i++) { v += a * n3(p); w += a; p = RT * p * 2.03 + 11.7; a *= 0.5; } return v / w; }
float ridge(vec3 p, int n) { float a = 0.5, v = 0.0, w = 0.0; for (int i = 0; i < n; i++) { float k = 1.0 - abs(n3(p) * 2.0 - 1.0); v += a * k * k; w += a; p = RT * p * 2.1 + 5.3; a *= 0.5; } return v / w; }
`;

// A moon's map: longitude across, latitude up. rgb: colour, a: height (0.5 is level).
const FS_MOON_MAP = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUV;
out vec4 o;
uniform int uKind;
${NOISE}
// Craters of one size: x height, y fresh pale dust round the young ones, z the floors.
vec3 craters(vec3 p, float sc, float share, float sd) {
  vec3 q = p * sc + sd, b = floor(q), r = vec3(0.0);
  for (int k = -1; k <= 1; k++) for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec3 c = b + vec3(i, j, k);
    float a = h13(c + 71.0);
    if (a > share) continue;
    vec3 ctr = c + 0.5 + 0.55 * (vec3(h13(c + 13.0), h13(c + 29.0), h13(c + 47.0)) - 0.5);
    ctr = normalize(ctr - sd) * sc + sd; // onto the ball's face, so every crater is a full round one
    float R = 0.2 + 0.32 * h13(c + 5.0) * h13(c + 5.0);
    float d = length(q - ctr) / R;
    if (d > 2.4) continue;
    float bowl = -(1.0 - smoothstep(0.25, 0.96, d)), rim = exp(-(d - 1.0) * (d - 1.0) * (d < 1.0 ? 60.0 : 14.0));
    r.x += R * (bowl * 0.8 + rim * 0.55);
    float young = step(a, share * 0.3);
    r.y += young * exp(-max(d - 0.9, 0.0) * 2.2) * 0.6 + rim * 0.35;
    r.z = max(r.z, -bowl);
  }
  return r;
}
float spot(vec3 p, vec3 c, float R) { return length(p - normalize(c)) / R; }
void main() {
  float lo = (vUV.x * 2.0 - 1.0) * 3.14159265, la = (vUV.y - 0.5) * 3.14159265;
  vec3 p = vec3(cos(la) * sin(lo), sin(la), cos(la) * cos(lo));
  vec3 w = vec3(fb(p * 2.3 + 3.0, 4), fb(p * 2.3 + 19.0, 4), fb(p * 2.3 + 37.0, 4)) - 0.5;
  float big = fb(p * 1.7 + w * 1.1, 5), fine = fb(p * 11.0, 4), grit = fb(p * 34.0, 2);
  vec3 c; float h = 0.0;
  if (uKind == 0) { // grey, cratered: dark plains, bright highlands, craters of every size
    vec3 a = craters(p, 1.6, 0.6, 4.0), b = craters(p, 3.1, 0.34, 9.0), d = craters(p, 6.5, 0.22, 21.0);
    float sea = smoothstep(0.56, 0.44, big);
    c = mix(vec3(0.86, 0.86, 0.90), vec3(0.27, 0.28, 0.36), sea * 0.9) * (0.84 + 0.32 * fine);
    c += (a.y * 0.24 + b.y * 0.16 + d.y * 0.1) - 0.2 * a.z - 0.12 * b.z;
    h = a.x * 0.42 + b.x * 0.3 + d.x * 0.24 + (fine - 0.5) * 0.02;
  } else if (uKind == 1) { // sulphur yellow, volcanic: white frost, orange country, black pits in red rings
    float g = fb(p * 2.6 + w * 2.2 + 8.0, 5);
    c = mix(vec3(0.98, 0.80, 0.16), vec3(1.0, 0.96, 0.62), smoothstep(0.5, 0.68, g));
    c = mix(c, vec3(0.86, 0.42, 0.06), smoothstep(0.5, 0.33, g) * 0.9);
    c *= 0.82 + 0.36 * fine;
    for (int i = 0; i < 15; i++) {
      float s = float(i);
      vec3 at = vec3(h13(vec3(s, 3, 1)), h13(vec3(s, 7, 2)), h13(vec3(s, 11, 5))) - 0.5;
      float R = 0.1 + 0.16 * h13(vec3(s, 17, 9)), d = spot(p + w * 0.09, at, R);
      c = mix(c, vec3(0.78, 0.2, 0.03), exp(-(d - 1.35) * (d - 1.35) * 9.0) * 0.85);
      c = mix(c, vec3(0.09, 0.04, 0.03), smoothstep(1.0, 0.72, d));
      c += vec3(1.0, 0.42, 0.05) * exp(-d * d * 14.0) * 0.9; // the lava in the pit
      h += R * (exp(-(d - 1.0) * (d - 1.0) * 9.0) * 1.1 - (1.0 - smoothstep(0.3, 0.9, d)) * 1.6);
    }
    h += (g - 0.5) * 0.16;
  } else if (uKind == 2) { // white ice, cracked: long red-brown lines, blue in the hollows
    c = mix(vec3(0.95, 0.98, 1.0), vec3(0.66, 0.84, 0.97), smoothstep(0.4, 0.62, big)) * (0.9 + 0.2 * fine);
    for (int i = 0; i < 13; i++) {
      float s = float(i);
      vec3 ax = normalize(vec3(h13(vec3(s, 2, 1)), h13(vec3(s, 5, 7)), h13(vec3(s, 9, 4))) - 0.5);
      float off = (h13(vec3(s, 21, 3)) - 0.5) * 1.1, d = abs(dot(p + w * 0.16, ax) - off), wd = 0.012 + 0.018 * h13(vec3(s, 31, 8));
      float ln = exp(-d * d / (wd * wd)) * smoothstep(0.3, 0.5, n3(p * 2.1 + s * 3.7));
      c = mix(c, vec3(0.46, 0.22, 0.17), ln * 0.92);
      h += exp(-d * d / (wd * wd * 5.0)) * 0.05 - ln * 0.1;
    }
    float net = smoothstep(0.86, 0.97, ridge(p * 3.4 + w * 1.2, 3));
    c = mix(c, vec3(0.3, 0.5, 0.72), net * 0.7);
    h -= net * 0.05;
  } else if (uKind == 3) { // orange and hazy: soft dark dunes and one pale country under thick air
    float g = fb(p * 1.9 + w * 1.6 + 31.0, 4);
    c = mix(vec3(1.0, 0.62, 0.2), vec3(0.5, 0.2, 0.05), smoothstep(0.52, 0.36, g));
    c = mix(c, vec3(1.0, 0.88, 0.56), smoothstep(0.55, 0.68, g) * 0.9);
    c *= 0.92 + 0.16 * fine;
    h = (g - 0.5) * 0.1;
  } else if (uKind == 4) { // rust red: dark lowlands, a white cap at either end, canyons, dust
    vec3 a = craters(p, 2.2, 0.36, 33.0), b = craters(p, 4.6, 0.2, 12.0);
    c = mix(vec3(0.86, 0.36, 0.17), vec3(0.32, 0.12, 0.10), smoothstep(0.53, 0.4, big));
    c = mix(c, vec3(0.98, 0.62, 0.38), smoothstep(0.55, 0.72, fb(p * 3.0 + w, 4)) * 0.8) * (0.76 + 0.48 * fine);
    float cn = smoothstep(0.88, 0.98, ridge(p * 1.6 + w * 0.6 + 14.0, 3));
    c *= 1.0 - 0.6 * cn;
    float cap = smoothstep(0.84, 0.9, abs(p.y + w.x * 0.22));
    c = mix(c, vec3(1.0, 0.95, 0.93), cap);
    c += 0.12 * a.y - 0.14 * a.z;
    h = a.x * 0.42 + b.x * 0.26 - cn * 0.14 + cap * 0.02 + (fine - 0.5) * 0.02;
  } else if (uKind == 5) { // blue-white, dark seas
    float s = fb(p * 1.9 + w * 1.5 + 52.0, 6), sea = smoothstep(0.52, 0.47, s), sh = exp(-(s - 0.51) * (s - 0.51) * 2600.0);
    vec3 a = craters(p, 3.2, 0.26, 40.0);
    c = mix(vec3(0.86, 0.94, 1.0), vec3(0.05, 0.13, 0.40), sea) * (0.86 + 0.28 * fine);
    c += vec3(0.25, 0.55, 0.75) * sh * 0.6 + (1.0 - sea) * (0.08 * a.y - 0.12 * a.z);
    h = (1.0 - sea) * (0.06 + a.x * 0.5 + (fine - 0.5) * 0.06);
  } else if (uKind == 6) { // pale green with one great scar right across, and the crater that made it
    vec3 a = craters(p, 2.6, 0.3, 61.0), b = craters(p, 5.0, 0.18, 5.0);
    c = mix(vec3(0.66, 0.94, 0.72), vec3(0.36, 0.66, 0.50), smoothstep(0.4, 0.62, big)) * (0.8 + 0.4 * fine);
    vec3 ax = normalize(vec3(0.34, 0.9, 0.2));
    float d = dot(p, ax) - 0.08 + w.y * 0.26 + (n3(p * 9.0) - 0.5) * 0.05, along = smoothstep(-0.75, -0.35, dot(p, normalize(vec3(0.5, -0.3, 0.8))));
    float gash = exp(-d * d / 0.0045) * along, lip = exp(-(abs(d) - 0.13) * (abs(d) - 0.13) / 0.0016) * along;
    c = mix(c, vec3(0.03, 0.16, 0.14), gash);
    c = mix(c, vec3(0.93, 1.0, 0.9), lip * 0.75);
    float cr = spot(p, vec3(-0.55, 0.1, 0.8), 0.34);
    c = mix(c, vec3(0.12, 0.34, 0.27), smoothstep(1.0, 0.7, cr) * 0.8);
    c += 0.3 * exp(-(cr - 1.05) * (cr - 1.05) * 22.0) + 0.1 * a.y - 0.1 * a.z;
    h = a.x * 0.45 + b.x * 0.3 - gash * 0.3 + lip * 0.12 + 0.3 * exp(-(cr - 1.0) * (cr - 1.0) * 20.0) - 0.25 * (1.0 - smoothstep(0.3, 0.95, cr));
  } else { // violet, bright rays from a few young craters
    vec3 a = craters(p, 3.0, 0.3, 77.0);
    c = mix(vec3(0.47, 0.26, 0.86), vec3(0.24, 0.10, 0.50), smoothstep(0.42, 0.62, big)) * (0.78 + 0.44 * fine);
    c += 0.1 * a.y - 0.08 * a.z;
    h = a.x * 0.4;
    for (int i = 0; i < 5; i++) {
      float s = float(i);
      vec3 at = i == 0 ? vec3(0.25, 0.3, 0.9) : i == 1 ? vec3(-0.8, -0.35, 0.3) : i == 2 ? vec3(0.4, -0.5, -0.8) : i == 3 ? vec3(-0.35, 0.75, -0.5) : vec3(0.95, 0.1, -0.2);
      at = normalize(at);
      float d = acos(clamp(dot(p, at), -1.0, 1.0)), R = 0.11 + 0.05 * h13(vec3(s, 3, 3));
      vec3 u = normalize(cross(at, vec3(0.3, 0.8, 0.5))), v = cross(at, u);
      float an = atan(dot(p, v), dot(p, u));
      vec2 k = vec2(cos(an), sin(an));
      float ray = smoothstep(0.52, 0.86, n3(vec3(k * 5.5, s * 9.0 + 2.0))) + 0.7 * smoothstep(0.6, 0.86, n3(vec3(k * 12.0, s * 5.0 + 40.0)));
      ray *= exp(-d * 2.1) * smoothstep(R * 0.8, R * 1.5, d);
      c = mix(c, vec3(1.0, 0.94, 1.0), clamp(ray * 1.25 + exp(-(d / R - 1.0) * (d / R - 1.0) * 6.0) * 0.8, 0.0, 0.95));
      h += R * (0.9 * exp(-(d / R - 1.0) * (d / R - 1.0) * 12.0) - 1.2 * (1.0 - smoothstep(0.3, 0.95, d / R)));
    }
  }
  c *= 0.92 + 0.16 * grit;
  o = vec4(clamp(c, 0.0, 1.0), clamp(0.5 + h * 0.8, 0.0, 1.0));
}`;

const VS = `#version 300 es
out vec2 vC;
void main() {
  vec2 c = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
  vC = c;
  gl_Position = vec4(c, 0.0, 1.0);
}`;

const FS_MOON = `#version 300 es
precision highp float;
in vec2 vC;
out vec4 o;
uniform sampler2D uMap;
uniform mat3 uM;     // world to object
uniform vec3 uK;     // the cell's half in radii, the ball's radius in px, the map's level
uniform vec3 uGlow;
uniform float uHaze; // the hazy one: thick air
uniform vec4 uWarm;  // the way to the sun and how strong it is here
vec4 skin(vec3 n) {
  vec3 p = uM * n;
  return textureLod(uMap, vec2(atan(p.x, p.z) / 6.2831853 + 0.5, asin(clamp(p.y, -1.0, 1.0)) / 3.14159265 + 0.5), uK.z);
}
void main() {
  vec2 q = vC * uK.x;
  float r = length(q);
  // the faint glow round it, gone by the cell's edge
  float g = r > 1.0 ? exp(-(r - 1.0) * 11.0) * 0.5 * smoothstep(uK.x, 1.1, r) : 0.5;
  vec4 c = vec4(uGlow * g, g * 0.75);
  float a = clamp((1.0 - r) * uK.y + 0.5, 0.0, 1.0);
  if (a > 0.0) {
    vec3 n = vec3(q, sqrt(max(1.0 - r * r, 0.0)));
    n = normalize(n);
    vec3 t1 = normalize(cross(vec3(0.0, 1.0, 0.02), n)), t2 = cross(n, t1);
    float e = max(0.016, 1.3 / uK.y);
    vec4 s = skin(n);
    vec2 d = vec2(skin(normalize(n + t1 * e)).a, skin(normalize(n + t2 * e)).a) - vec2(skin(normalize(n - t1 * e)).a, skin(normalize(n - t2 * e)).a);
    vec3 b = normalize(n - (t1 * d.x + t2 * d.y) * mix(0.62, 0.25, uHaze) / (2.0 * e));
    vec3 L = normalize(vec3(-0.5, 0.58, 0.66));
    float lit = max(dot(b, L), 0.0), dif = mix(lit, max(dot(n, L) * 0.85 + 0.15, 0.0), 0.25);
    float fr = pow(1.0 - n.z, 2.6);
    vec3 al = s.rgb * s.rgb * 0.6 + s.rgb * 0.4;
    vec3 k = al * (vec3(1.0, 0.98, 0.95) * dif * 1.55 + vec3(0.2, 0.19, 0.34));
    k += al * vec3(0.5, 0.75, 1.0) * max(dot(b, normalize(vec3(0.75, -0.55, 0.25))), 0.0) * 0.28; // the sky's own light from below
    k += al * vec3(1.0, 0.52, 0.16) * max(dot(b, uWarm.xyz), 0.0) * uWarm.w;
    k = mix(k, uGlow * (0.45 + 0.75 * dif), uHaze * (0.24 + 0.62 * fr));
    k += uGlow * fr * (0.2 + 0.5 * dif + 0.1);
    k = k / (1.0 + 0.16 * dot(k, vec3(0.34)));
    c = mix(c, vec4(k, 1.0), a);
  }
  o = vec4(min(c.rgb, vec3(c.a)), c.a);
}`;

// The sun. Inside the disc its surface; outside it flames, loops and a streaming corona. The colour runs from deep
// red through orange and gold to white as the heat goes up.
const FS_SUN = `#version 300 es
precision highp float;
precision highp int;
in vec2 vC;
out vec4 o;
uniform mat3 uM;
uniform vec3 uK;  // the cell's half in radii, the ball's radius in px, the clock (s)
${NOISE}
vec3 fire(float h) {
  vec3 c = mix(vec3(0.24, 0.01, 0.0), vec3(0.86, 0.13, 0.0), smoothstep(0.0, 0.3, h));
  c = mix(c, vec3(1.0, 0.44, 0.02), smoothstep(0.25, 0.52, h));
  c = mix(c, vec3(1.0, 0.76, 0.2), smoothstep(0.48, 0.76, h));
  return mix(c, vec3(1.0, 0.97, 0.84), smoothstep(0.74, 1.08, h));
}
void main() {
  vec2 q = vC * uK.x;
  float r = length(q), t = uK.z;
  vec2 u = q / max(r, 1e-4);
  vec4 c = vec4(0.0);
  float edge = smoothstep(uK.x, uK.x * 0.62, r);
  if (r > 0.96) {
    float d = r - 1.0;
    // the glow, the streamers going out, the flames at the limb
    float gl = exp(-d * 4.2) * 0.95 + exp(-d * 1.45) * 0.34;
    float st = fb(vec3(u * 2.6, r * 0.55 - t * 0.42) + 4.0, 3), st2 = n3(vec3(u * 7.5, r * 0.9 - t * 0.7));
    float ray = pow(smoothstep(0.38, 0.78, st), 1.5) * (0.55 + 0.9 * st2) * exp(-d * 1.15);
    float fl = fb(vec3(u * 4.2, d * 1.6 - t * 0.9) + 40.0, 4), reach = 0.05 + 0.62 * smoothstep(0.42, 0.78, fb(vec3(u * 1.9, t * 0.24) + 70.0, 2));
    float tongue = smoothstep(0.0, 0.34, fl - 0.24 - d / reach * 0.42) * smoothstep(reach * 1.5, 0.0, d);
    // loops of fire standing on the limb: each grows, stands and lets go, then comes again somewhere else
    float loop_ = 0.0;
    for (int i = 0; i < 4; i++) {
      float s = float(i), ph = t / (6.5 + s * 1.3) + s * 0.27, turn = floor(ph), k = fract(ph);
      float an = 6.2831853 * h13(vec3(turn, s * 7.0 + 1.0, 3.0)), up = smoothstep(0.0, 0.3, k) * (1.0 - smoothstep(0.72, 1.0, k)), R = (0.17 + 0.17 * h13(vec3(turn, s, 9.0))) * (0.55 + 0.6 * k);
      vec2 dir = vec2(cos(an), sin(an)), side = vec2(-dir.y, dir.x), e = vec2(dot(q, side), dot(q, dir) - 0.98);
      e.y /= 1.0 + 0.75 * h13(vec3(turn, s, 21.0));
      float w = 0.026 + 0.03 * n3(vec3(e * 9.0, t * 1.4 + s));
      loop_ += up * exp(-sq((length(e) - R) / w)) + up * 0.28 * exp(-sq((length(e) - R) / (w * 3.6)));
    }
    float heat = gl * 0.62 + ray * 0.62 + tongue * 1.0 + loop_ * 0.85;
    float br = clamp(gl * 0.62 + ray * 0.62 + tongue * 0.95 + loop_, 0.0, 1.0) * edge;
    vec3 f = fire(clamp(0.26 + heat * 0.44 - d * 0.22, 0.0, 0.92));
    c = vec4(f * br, br);
  }
  float a = clamp((1.0 - r) * uK.y + 0.5, 0.0, 1.0);
  if (a > 0.0) {
    vec3 n = vec3(q, sqrt(max(1.0 - r * r, 0.0))), p = uM * n;
    // it boils: the noise is read at places the noise itself has pushed, and the push changes with the clock
    vec3 w = vec3(n3(p * 2.4 + vec3(0.0, t * 0.22, 0.0)), n3(p * 2.4 + vec3(17.0, 0.0, t * 0.19)), n3(p * 2.4 + vec3(t * 0.2, 31.0, 0.0))) - 0.5;
    float cell = fb(p * 5.4 + w * 2.6 + vec3(t * 0.24), 4), fil = ridge(p * 3.2 + w * 2.0 - vec3(0.0, t * 0.16, 0.0), 3);
    float land = fb(p * 1.75 + w * 0.35 + 9.0, 3);         // bright and dark country: rolls with the ball
    float sp = n3(p * 2.3 + w * 0.2 + 27.0);
    float umb = 0.55 * smoothstep(0.86, 0.93, sp), pen = 0.7 * smoothstep(0.76, 0.87, sp); // the spots
    float h = 0.50 + (cell - 0.5) * 1.25 + pow(fil, 2.2) * 0.62 + (land - 0.5) * 1.15;
    h = h - pen * 0.36 - umb * 0.5 + 0.3 * exp(-sq((sp - 0.70) * 22.0));
    float mu = n.z;
    h = h * mix(0.72, 1.0, mu) + 0.3 * pow(mu, 3.0) - 0.05;
    vec3 k = fire(clamp(h, 0.03, 1.2));
    k += vec3(1.0, 0.5, 0.12) * pow(1.0 - mu, 2.4) * 0.75; // the limb burns
    k += vec3(1.0, 0.86, 0.55) * pow(mu, 3.5) * 0.34;      // the core is white-hot
    c = mix(c, vec4(min(k, vec3(1.0)), 1.0), a);
  }
  o = vec4(min(c.rgb, vec3(c.a)), c.a);
}`;

export function createBalls(kit) {
  const gl = kit.gl;
  const maps = [];
  for (let k = 0; k < MOONS; k++) maps.push(kit.bake(FS_MOON_MAP, MAP_W, MAP_H, { mipmap: true, repeat: true, aniso: 1 }, (p) => gl.uniform1i(p.u.uKind, k)));
  const pMoon = kit.program(VS, FS_MOON);
  const pSun = kit.program(VS, FS_SUN);
  const vao = gl.createVertexArray();
  const m9 = new Float32Array(9);
  const moonCell = (rpx) => 2 * Math.ceil(MOON_HALF * rpx);
  const sunCell = (rpx) => 2 * Math.ceil(SUN_HALF * rpx);

  return {
    size(rpx) {
      return { w: sunCell(rpx) + COLS * moonCell(rpx), h: Math.max(sunCell(rpx), ROWS * moonCell(rpx)) };
    },
    draw(list, rpx, y0, t) {
      const ms = moonCell(rpx);
      const ss = sunCell(rpx);
      const { w, h } = this.size(rpx);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, y0, w, h);
      gl.viewport(0, y0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.SCISSOR_TEST);
      gl.bindVertexArray(vao);
      let moon = 0;
      let sunDone = null;
      pMoon.use();
      gl.uniform3f(pMoon.u.uK, ms / 2 / rpx, rpx, Math.max(0, Math.log2(MAP_W / (Math.PI * 2 * rpx)) - 0.35));
      for (const b of list) {
        if (b.kind === SUN) continue;
        const i = Math.min(COLS * ROWS - 1, moon++);
        const x = ss + (i % COLS) * ms;
        const y = Math.floor(i / COLS) * ms;
        b.cell = { x, y, s: ms, half: ms / 2 / rpx };
        gl.viewport(x, y0 + h - y - ms, ms, ms);
        for (let k = 0; k < 9; k++) m9[k] = b.m[k];
        gl.uniformMatrix3fv(pMoon.u.uM, false, m9);
        kit.bindTexture(pMoon.u.uMap, 0, maps[b.kind]);
        const c = BALL_RGB[b.kind];
        gl.uniform3f(pMoon.u.uGlow, c[0] / 255, c[1] / 255, c[2] / 255);
        gl.uniform1f(pMoon.u.uHaze, b.kind === 3 ? 1 : 0);
        gl.uniform4f(pMoon.u.uWarm, b.warm[0], b.warm[1], b.warm[2], b.warm[3]);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      for (const b of list) {
        if (b.kind !== SUN) continue;
        if (!sunDone) {
          pSun.use();
          gl.viewport(0, y0 + h - ss, ss, ss);
          gl.uniform3f(pSun.u.uK, ss / 2 / rpx, rpx, t);
          for (let k = 0; k < 9; k++) m9[k] = b.m[k];
          gl.uniformMatrix3fv(pSun.u.uM, false, m9);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          sunDone = { x: 0, y: 0, s: ss, half: ss / 2 / rpx };
        }
        b.cell = sunDone;
      }
      gl.bindVertexArray(null);
    },
    dispose() {
      for (const m of maps) m.dispose();
      pMoon.dispose();
      pSun.dispose();
      gl.deleteVertexArray(vao);
    },
  };
}
