// Hoops, the Cosmic scene (theme.js SCENES[2]): deep space round the machine, neon tubes with real
// falloff, and what a mirror or a glass ball sees of them. The same universe as Air Hockey's Cosmic
// table (games/airhockey/scenes/cosmic-sky.js: its galaxy is used as it is, its nebula's recipe is
// ported to a shader here). See docs/rec-room/CONTRACT-hoops.md section 45.
//
// What it costs: two textures, painted once when the scene is chosen (the nebula on the GPU by
// `kit.bake`, the galaxy on a canvas), and no render pass. A sky pixel is one or two texture reads
// and three star cells. Nothing here is noise worked out per frame.
//
//   makeCosmicTextures(kit)  { nebTex, galTex }: dispose both when the scene is left
//   createCosmicState()      the small moving things: a slow drift, the shooting star, the warm hot
//                            seconds; `step(model, tS, eye)` fills `u`, which setCosmic() hands to a program
//   COSMIC_GLSL              the shader side, put in front of view.js's lighting under `#if LOOK == 2`

import { paintGalaxy } from '../airhockey/scenes/cosmic-sky.js';
import { canvas2d } from '../../gl/kit.js';
import { MACHINE } from './tuning.js';

const NEB = 1536; // the nebula's texture, px square (12.6 MB with its mipmaps)
const GAL = 512; // the galaxy's (1.4 MB)

const f = (v) => Number(v).toFixed(5);

/** The Cosmic colours (linear), Air Hockey's: cyan, magenta, violet, the lime that glows under UV. */
export const NEON = { cyan: [0.045, 0.72, 1.0], mag: [1.0, 0.04, 0.55], vio: [0.31, 0.14, 1.0], lime: [0.72, 1.0, 0.07] };
const v3 = (c) => `vec3(${c.map(f).join(', ')})`;

// ---------------------------------------------------------------------------------------------
// The nebula. Air Hockey's: a river of cloud bent by two slow noises, soft cloud and thin filaments,
// teal through violet to magenta, dark dust in front, each cloud lit on the side that faces the
// galaxy. Stored as square roots (dark colours keep their steps); alpha: how much starlight gets through.
const FS_NEBULA = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUV;
out vec4 o;
vec2 gh(vec2 p) {
  uvec2 q = uvec2(ivec2(p) + 4096);
  uint h = q.x * 374761393u + q.y * 668265263u;
  h = (h ^ (h >> 13)) * 1274126177u;
  h ^= h >> 16;
  float a = float(h & 65535u) / 65536.0 * 6.2831853;
  return vec2(cos(a), sin(a));
}
float gn(vec2 p) {
  vec2 i = floor(p), f = p - i;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(gh(i), f), b = dot(gh(i + vec2(1, 0)), f - vec2(1, 0));
  float c = dot(gh(i + vec2(0, 1)), f - vec2(0, 1)), d = dot(gh(i + vec2(1, 1)), f - vec2(1, 1));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fb(vec2 p, int n) { float a = 0.5, v = 0.0; for (int i = 0; i < n; i++) { v += a * gn(p); p = mat2(1.62, 1.18, -1.18, 1.62) * p + vec2(17.3, 9.1); a *= 0.5; } return v; }
float ridge(vec2 p, int n) {
  float a = 0.5, v = 0.0, w = 1.0;
  for (int i = 0; i < n; i++) { float k = max(1.0 - abs(gn(p)) * 1.9, 0.0); k *= k * w; v += a * k; w = min(k * 1.6, 1.0); p = mat2(1.58, 1.24, -1.24, 1.58) * p + vec2(5.7, 23.9); a *= 0.52; }
  return v;
}
// density, hue, dust
vec3 cloud(vec2 p) {
  float w1 = fb(p * 1.7 + vec2(3.1, -1.7), 3), w2 = fb(p * 1.7 + vec2(-8.3, 4.4), 3);
  vec2 x = p + vec2(w1, w2) * 0.62;
  float d = p.x * 0.72 + p.y * 0.6 + 0.16 * sin(p.y * 3.0) + w1 * 0.3 - 0.05;
  float d2 = p.x * 0.5 - p.y * 0.8 + 0.62 + w2 * 0.4;
  float env = 0.24 + 0.95 * exp(-d * d / 0.085) + 0.5 * exp(-d2 * d2 / 0.06);
  float soft = 0.5 + fb(x * 2.1 + vec2(11.2, 2.9), 6) * 1.5;
  float fil = ridge(x * 1.9 + vec2(31.7, -12.4), 6);
  float fine = fb(p * 7.0 + vec2(w2, w1) * 1.6 + vec2(2.7, 51.3), 6); // the grain that holds up when the sky is looked at close
  float c = max(soft * 0.62 + fil * 0.55 - 0.27 + fine * 0.62, 0.0) * env * 1.45;
  float hue = w2 * 1.5 + fb(p * 1.1 + vec2(40.2, 7.7), 2) * 1.3 - p.x * 0.35 + 0.02;
  float dust = smoothstep(0.56, 0.98, ridge(x * 1.45 + vec2(-4.4, 19.9), 5) + 0.18 * soft) * smoothstep(0.1, 0.65, env);
  return vec3(c, hue, dust);
}
void main() {
  vec2 p = (vUV - 0.5) * 4.0;
  vec3 a = cloud(p);
  vec2 g = vec2(-0.35, 0.2) - p; // the light: the galaxy, up and to the left
  vec3 b = cloud(p + normalize(g + 1e-4) * 0.016);
  float D = a.x;
  float lit = clamp(1.0 + (D - b.x) * 5.2 + (b.z - a.z) * 0.5, 0.35, 2.4);
  float e = D * D * 1.15 * lit;
  float hz = D * 0.16 + 0.03;
  float t = smoothstep(-0.42, 0.42, a.y);
  float vv = max(1.0 - abs(t - 0.5) * 1.5, 0.0);
  vec3 c = hz * vec3(0.42, 0.16, 1.05) + e * vec3(0.02 + t * 1.02 + vv * 0.2, (1.0 - t) * 0.72 + 0.05, (1.0 - t) * 0.84 + t * 0.66 + vv * 0.62);
  c += max(e - 0.62, 0.0) * 0.55 * vec3(1.0, 0.72, 0.9);
  float tr = 1.0 - a.z * 0.86;
  c *= tr;
  c = 1.0 - exp(-c * 1.12);
  // that is the picture as the other game shows it (sRGB); keep it as the square root of the light
  c = pow(c, vec3(1.02));
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  o = vec4(c + n / 255.0, tr);
}`;

let galCanvas = null; // painted once for the page: a scene change does not paint it again

export function makeCosmicTextures(kit) {
  if (!galCanvas) {
    const g = paintGalaxy(GAL);
    galCanvas = canvas2d(GAL, GAL);
    const c = galCanvas.getContext('2d');
    c.fillStyle = '#000';
    c.fillRect(0, 0, GAL, GAL);
    c.drawImage(g, 0, 0);
    g.width = 0;
  }
  return {
    nebTex: kit.bake(FS_NEBULA, NEB, NEB, { mipmap: true, aniso: 2 }),
    galTex: kit.texture(galCanvas, { mipmap: true, srgb: true, aniso: 4 }),
  };
}

// ---------------------------------------------------------------------------------------------
// The moving things

const SHOOT_EVERY = 11; // s between shooting stars
const SHOOT_FOR = 1.1; // s one takes
const h1 = (n) => { const s = Math.sin(n * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };

export function createCosmicState() {
  const u = {
    cos: new Float32Array(4), // time, warm 0..1, the basket's flash, the tubes' breath
    drift: new Float32Array(2), // cos, sin of the sky's slow turn
    shoot: new Float32Array(4), // the head (sky plane), the tail's vector
    shootK: 0,
    g1: new Float32Array(9), // the near galaxy's frame: across, down its short side, toward it
    glow: new Float32Array(4), // the Galaxy ball: centre and strength (0: not on the machine)
  };
  let warm = 0, lastT = -1;
  return {
    u,
    /** eye: the camera; ball: { x, y, z } or null, the Galaxy ball. */
    step(model, tS, eye, ball) {
      const still = !!model.reducedMotion;
      const dt = lastT < 0 ? 1 : Math.max(0, Math.min(0.1, tS - lastT));
      lastT = tS;
      const want = model.hot ? 1 : 0;
      warm += (want - warm) * (dt >= 1 || still ? 1 : 1 - Math.exp(-dt * 1.6));
      const t = still ? 40 : tS;
      u.cos[0] = t % 7200;
      u.cos[1] = warm;
      u.cos[2] = model.flashScore01 || 0;
      u.cos[3] = 0.97 + 0.03 * Math.sin(t * 2.1);
      const a = 0.14 * Math.sin(t * 0.021);
      u.drift[0] = Math.cos(a); u.drift[1] = Math.sin(a);
      // a shooting star, turn about: behind the board, then over the machine (seen in the ramp)
      const k = Math.floor(t / SHOOT_EVERY), e = (t - k * SHOOT_EVERY) / SHOOT_FOR;
      u.shootK = 0;
      if (!still && e < 1) {
        const dir = h1(k) < 0.5 ? 1 : -1;
        const over = k % 2 === 1;
        // the sky plane's point behind the middle of the board, from this eye
        const by = MACHINE.backY - eye[1], bz = 0.95 - eye[2], bl = Math.hypot(by, bz);
        const cy = over ? 0.42 : bz / (bl + by);
        const len = over ? 0.3 : 0.11;
        const ax = dir, ay = -0.35 - 0.4 * h1(k + 0.3);
        const al = Math.hypot(ax, ay);
        const s = (e - 0.45) * len * 1.5;
        u.shoot[0] = (ax / al) * s + (h1(k + 0.6) - 0.5) * 0.03;
        u.shoot[1] = cy + (ay / al) * s + (h1(k + 0.8) - 0.5) * 0.03;
        u.shoot[2] = -(ax / al) * len * 0.45;
        u.shoot[3] = -(ay / al) * len * 0.45;
        u.shootK = Math.sin(Math.PI * e);
      }
      // the near galaxy hangs behind the board's upper left, whichever view looks at it
      let dx = -0.135 - eye[0], dy = MACHINE.backY + 0.25 - eye[1], dz = 0.93 - eye[2];
      let l = Math.hypot(dx, dy, dz) || 1;
      dx /= l; dy /= l; dz /= l;
      const roll = -0.45, cr = Math.cos(roll), sr = Math.sin(roll);
      // right and up as the eye sees them
      const rl = Math.hypot(dy, dx) || 1, rx = dy / rl, ry = -dx / rl;
      const ux = -ry * dz, uy = rx * dz, uz = -(rx * dy - ry * dx);
      const g = u.g1, up = uz < 0 ? -1 : 1;
      g[0] = rx * cr + ux * up * sr; g[1] = ry * cr + uy * up * sr; g[2] = uz * up * sr;
      g[3] = -rx * sr + ux * up * cr; g[4] = -ry * sr + uy * up * cr; g[5] = uz * up * cr;
      g[6] = dx; g[7] = dy; g[8] = dz;
      if (ball) { u.glow[0] = ball.x; u.glow[1] = ball.y; u.glow[2] = ball.z; u.glow[3] = 1; } else u.glow[3] = 0;
    },
  };
}

/** Hand the state and the two textures (units 8 and 9) to a program in use. */
export function setCosmic(kit, p, st, tex) {
  const gl = kit.gl, u = p.u, s = st.u;
  kit.bindTexture(u.uNebTex, 8, tex.nebTex);
  kit.bindTexture(u.uGalTex, 9, tex.galTex);
  gl.uniform4fv(u.uCos, s.cos);
  gl.uniform2fv(u.uDrift, s.drift);
  gl.uniform4fv(u.uShoot, s.shoot);
  gl.uniform1f(u.uShootK, s.shootK);
  gl.uniformMatrix3fv(u.uG1, false, s.g1);
  gl.uniform4fv(u.uGlowBall, s.glow);
}

// The far galaxy, high over the machine: seen in the ramp's mirror and in the balls.
const G2 = (() => {
  const el = 45 * Math.PI / 180, az = -6 * Math.PI / 180;
  const d = [Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), Math.sin(el)];
  const r = [Math.cos(az), -Math.sin(az), 0];
  const u = [r[1] * d[2] - r[2] * d[1], r[2] * d[0] - r[0] * d[2], r[0] * d[1] - r[1] * d[0]];
  const c = Math.cos(0.5), s = Math.sin(0.5);
  return [r.map((v, i) => v * c + u[i] * s), u.map((v, i) => v * c - r[i] * s), d];
})();

const M = MACHINE;
const BZ = (M.boardZ0 + M.boardZ1) / 2, BH = (M.boardZ1 - M.boardZ0) / 2;

export const COSMIC_GLSL = `
uniform sampler2D uNebTex;   // the nebula (square roots; alpha: starlight let through)
uniform sampler2D uGalTex;   // the spiral, face on, on black
uniform vec4 uCos;           // time, warm (the hot seconds), a basket's flash, the tubes' breath
uniform vec2 uDrift;
uniform vec4 uShoot;
uniform float uShootK;
uniform mat3 uG1;
uniform vec4 uGlowBall;      // the Galaxy ball: centre, strength
const vec3 C_CYAN = ${v3(NEON.cyan)};
const vec3 C_MAG = ${v3(NEON.mag)};
const vec3 C_VIO = ${v3(NEON.vio)};
const vec3 C_LIME = ${v3(NEON.lime)};
const mat3 G2 = mat3(${[...G2[0], ...G2[1], ...G2[2]].map(f).join(', ')});

// The sky is a plane seen from below it: the direction's stereographic place about straight ahead (+y),
// so stars stay round wherever they are, and one divide does it.
vec2 skyP(vec3 d) { return d.xz / (1.0 + max(d.y, -0.95)); }

vec3 warmSky(vec3 c) {
  float l = dot(c, vec3(0.4, 0.3, 0.3));
  return mix(c, vec3(1.9, 0.2, 0.03) * l + vec3(0.9, 0.75, 0.06) * l * l * 2.6, uCos.y * 0.88);
}
// The nebula: one read. The middle of the sky, where the game looks, gets most of the texture.
vec4 nebula(vec2 p) {
  p = vec2(uDrift.x * p.x - uDrift.y * p.y, uDrift.y * p.x + uDrift.x * p.y);
  vec4 t = texture(uNebTex, 0.5 + p * (0.52 / (length(p) + 0.3)));
  return vec4(warmSky(t.rgb * t.rgb), t.a);
}
vec3 galaxy(vec3 d, mat3 g, float size, float squash, float spin) {
  float k = dot(d, g[2]);
  if (k < 0.8) return vec3(0.0);
  vec2 q = vec2(dot(d, g[0]), dot(d, g[1]) / squash) / (k * size);
  float e = 1.0 - smoothstep(0.86, 0.97, dot(q, q)); // gone before its edge: the texture's level is not to be trusted there
  if (e <= 0.0) return vec3(0.0);
  float a = uCos.x * spin, c = cos(a), s = sin(a);
  q = vec2(c * q.x - s * q.y, s * q.x + c * q.y);
  return texture(uGalTex, 0.5 + 0.5 * q).rgb * e;
}
// One star to a cell, sized in pixels: sharp and round at any distance, faded out where cells get too small.
vec3 starCells(vec2 p, float px, float den, float share, float amp, bool spikes) {
  vec2 g = p * den, i = floor(g);
  float h = hash12(i + den);
  float w = px * den; // a pixel, in cells
  if (h > share || w > 0.3) return vec3(0.0);
  vec2 r = vec2(hash12(i + 11.7), hash12(i + 47.3));
  vec2 d = (g - i - 0.25 - 0.5 * r) / w;
  float m = h / share; // 0..1, most of them faint
  float mag = amp * (0.12 + pow(m, 7.0));
  float tw = 0.72 + 0.28 * sin(uCos.x * (0.7 + 2.2 * r.x) + r.y * 40.0);
  float s = exp(-dot(d, d) / (0.9 + 2.0 * m * m)) ;
  if (spikes) {
    float len = 5.0 + 13.0 * m;
    s = s * 1.6 + exp(-abs(d.x) / len * 3.0 - d.y * d.y * 1.2) * 0.5 + exp(-abs(d.y) / len * 3.0 - d.x * d.x * 1.2) * 0.5 + 0.12 * exp(-dot(d, d) / 60.0);
  }
  vec3 c = r.x < 0.4 ? vec3(0.62, 0.76, 1.0) : r.x < 0.65 ? vec3(1.0) : r.x < 0.82 ? vec3(1.0, 0.82, 0.6) : vec3(1.0, 0.66, 0.88);
  return c * s * mag * tw * smoothstep(0.3, 0.12, w);
}
vec3 stars(vec2 p, float px) {
  return starCells(p, px, 76.0, 0.42, 1.5, false) + starCells(p + 3.1, px, 170.0, 0.4, 0.5, false) + starCells(p + 7.7, px, 17.0, 0.2, 1.3, true);
}
vec3 shooting(vec2 p, float px) {
  if (uShootK <= 0.0) return vec3(0.0);
  vec2 a = p - uShoot.xy;
  float l = clamp(dot(a, uShoot.zw) / dot(uShoot.zw, uShoot.zw), 0.0, 1.0);
  float d = length(a - uShoot.zw * l) / (px * (2.2 - 1.6 * l));
  float head = exp(-dot(a, a) / (px * px * 30.0));
  return (vec3(0.6, 0.85, 1.0) * exp(-d * d) * (1.0 - l) * (1.0 - l) * 2.5 + head * 0.8) * uShootK;
}
// The whole sky in direction d. px: how much of the sky plane a pixel covers (fwidth of skyP).
vec3 sky(vec3 d, float px) {
  vec2 p = skyP(d);
  vec4 n = nebula(p);
  vec3 g = galaxy(d, uG1, 0.098, 0.6, 0.012) * 1.0 + pow(galaxy(d, G2, 0.2, 0.62, -0.01), vec3(1.3)) * 0.8;
  g = mix(g, warmSky(g), 0.55);
  return n.rgb * 0.66 + g + (stars(p, px) + shooting(p, px)) * n.a;
}
// The sky for a dull gloss: no stars.
vec3 skySoft(vec3 d) { return nebula(skyP(d)).rgb * 1.2 + (d.z < 0.0 ? 0.0 : 0.02) * C_VIO; }

// A neon tube seen side on: d the distance from its middle, w its half width, aa a pixel (metres).
// White-hot gas, coloured glass, and light falling off on whatever is behind it.
vec3 tube(float d, float w, float aa, vec3 c) {
  d = abs(d);
  float body = 1.0 - smoothstep(w - aa * 0.6, w + aa * 0.6, d);
  float gas = 1.0 - smoothstep(w * 0.25, w * 0.8 + aa * 0.4, d);
  float q = d / w;
  float glow = 0.3 * exp(-max(q - 1.0, 0.0) * 0.5) + 0.24 / (1.0 + q * q * 0.14) * exp(-q * 0.045);
  return (c * (glow + 1.1 * body) + (c * 0.5 + 0.55) * gas * 0.95) * uCos.w;
}
float sdBox2(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }

// The backboard's tubes: q = (x, z) on the board.
vec3 boardNeon(vec2 q, float aa) {
  vec2 c = q - vec2(0.0, ${f(BZ)});
  vec3 e = tube(sdBox2(c, vec2(${f(M.boardHalfW - 0.014)}, ${f(BH - 0.014)}), 0.022), 0.0048, aa, mix(C_CYAN, vec3(1.0, 0.24, 0.015), uCos.y));
  e += tube(sdBox2(c, vec2(${f(M.boardHalfW - 0.036)}, ${f(BH - 0.036)}), 0.014), 0.0019, aa, C_MAG) * 0.62;
  vec2 s = q - vec2(0.0, ${f(M.rimZ + 0.004 + 0.09)});
  e += tube(sdBox2(s, vec2(0.119, 0.084), 0.008), 0.0044, aa, C_LIME) * (0.92 + uCos.z * 0.8);
  vec2 a = abs(s - vec2(0.0, 0.012));
  e += tube(max(min(a.x, a.y), max(a.x, a.y) - 0.012), 0.0014, aa, C_LIME) * 0.4 * step(max(a.x, a.y), 0.05);
  return e;
}

// A distant tube as a ray sees it: how close the ray passes to the segment's line, as an angle.
float lineLight(vec3 P, vec3 R, vec3 A, vec3 D, float len, float w) {
  vec3 o = P - A;
  float b = dot(R, D), d = dot(R, o), e = dot(D, o), den = max(1.0 - b * b, 1e-3);
  float t = max((b * e - d) / den, 0.0);
  float s = clamp(e + t * b, 0.0, len);
  t = max(dot(A + D * s - P, R), 0.0);
  float m = length(P + R * t - (A + D * s));
  float k = m / (w + t * 0.006);
  return t < 0.02 ? 0.0 : exp(-k * k) + 0.16 / (1.0 + k * k * 0.25);
}
// The machine's own neon round a ball: the two rails along the sides, the two front posts, the board.
vec3 neonRound(vec3 P, vec3 R) {
  vec3 c = vec3(0.0);
  vec3 D = normalize(vec3(0.0, ${f(M.rampEndY)}, ${f(M.rampTopZ)}));
  c += C_MAG * lineLight(P, R, vec3(-0.35, 0.0, 0.16), D, 2.1, 0.012) * 1.7;
  c += C_CYAN * lineLight(P, R, vec3(0.35, 0.0, 0.16), D, 2.1, 0.012) * 1.7;
  c += C_MAG * lineLight(P, R, vec3(-0.35, -0.03, 0.15), vec3(0.0, 0.0, 1.0), 1.3, 0.012) * 1.5;
  c += C_CYAN * lineLight(P, R, vec3(0.35, -0.03, 0.15), vec3(0.0, 0.0, 1.0), 1.3, 0.012) * 1.5;
  if (R.y > 0.02) {
    float t = (${f(M.backY)} - P.y) / R.y;
    vec3 q = P + R * t;
    if (t > 0.0 && abs(q.x) < 0.5 && q.z > 0.4 && q.z < 1.3) c += boardNeon(q.xz, 0.004 + 0.006 * t);
  }
  return c;
}
// What a black mirror at P (the machine's own frame) sees along R: the rim, the board, the panel under it, the sky.
vec3 mirrorSees(vec3 P, vec3 R, float px, vec3 digits) {
  float ty = R.y > 0.01 ? (${f(M.backY)} - P.y) / R.y : 1e3;
  vec3 q = P + R * ty;
  vec3 c = sky(R, px);
  if (ty > 0.0 && abs(q.x) < ${f(M.halfW)} && q.z < ${f(M.wallZ)}) {
    // the wall: smoked glass, its edges soft; the board clearer
    float in1 = smoothstep(0.0, 0.05, ${f(M.halfW)} - abs(q.x)) * smoothstep(0.0, 0.3, ${f(M.wallZ)} - q.z);
    c *= 1.0 - in1 * (sdBox2(q.xz - vec2(0.0, ${f(BZ)}), vec2(${f(M.boardHalfW)}, ${f(BH)}), 0.01) < 0.0 ? 0.45 : 0.65);
    float far = mix(0.62, 0.4, smoothstep(0.3, 1.6, ty)); // a long way off, and the glass is not quite clean
    if (q.z > ${f(M.boardZ0 - 0.06)}) c += boardNeon(q.xz, 0.003 + 0.0045 * ty) * far;
    // the score and the clock, as two soft pools of their colour
    vec2 a = (vec2(abs(q.x), q.z) - vec2(0.232, 0.44)) / vec2(0.09, 0.05);
    c += digits * 0.2 * exp(-dot(a, a) * 1.6);
  }
  // the rim's ring, where the ray crosses its height
  if (R.z > 0.01) {
    float tz = (${f(M.rimZ)} - P.z) / R.z;
    if (tz < ty) {
      vec2 r = (P + R * tz).xy - vec2(0.0, ${f(M.rimY)});
      c += vec3(1.0, 0.22, 0.03) * exp(-pow((length(r) - ${f(M.rimR)}) / (0.010 + 0.004 * tz), 2.0)) * 0.42;
    }
  }
  return c;
}
`;
