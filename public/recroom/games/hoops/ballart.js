// Hoops: the ball. A composite-rubber mini basketball: a deep brown-orange, fine dense pebbling (felt as a
// bump, hardly as colour), eight panels parted by black channels sunk into the skin, and a matte, broad,
// low highlight. Each of the eight balls sits at its own turn and carries its own scuffs and dust. Its surface is worked out in the shader from the
// ball's own (object-space) direction, so the seams turn with the ball and its spin reads, and it
// stays sharp however close the camera comes. See docs/rec-room/CONTRACT-hoops.md section 7.
//
//   ballGeometry(r)  a smooth UV sphere (object space; the view turns it with the ball's quaternion)
//   BALL_GLSL        `vec3 ballSurface(vec3 n, float px, out float h, out float seam, out float gloss)`
//                    n: the unit direction from the ball's centre in its own frame; px: about how
//                    much of n one screen pixel covers (fades the pebbles before they shimmer).
//                    Returns the albedo (linear); h is a height for bump mapping (0..1).
//   bSeed, bSpecK    globals: the caller sets bSeed (the ball's slot, 0..7) before ballSurface; ballSurface sets
//                    bSpecK (how strong the highlight is) for the caller's shade().

import { latheGeometry } from '../../gl/kit.js';
import { MATS, lin } from './theme.js';

/** A UV sphere of radius r about the origin (normals out). */
export function ballGeometry(r, seg = 40, rings = 22) {
  const prof = [];
  for (let i = 0; i <= rings; i++) {
    const t = -Math.PI / 2 + (i / rings) * Math.PI;
    prof.push([Math.max(1e-6, r * Math.cos(t)), r * Math.sin(t)]);
  }
  const g = latheGeometry(prof, seg);
  // A sphere's normal is its position. The lathe's own normals fan out at the two poles (forty of them
  // at one point), which pinched the seams and the pebbles there: the pattern is drawn from the normal.
  for (let i = 0; i < g.position.length; i += 3) {
    const x = g.position[i], y = g.position[i + 1], z = g.position[i + 2];
    const l = Math.hypot(x, y, z) || 1;
    g.normal[i] = x / l; g.normal[i + 1] = y / l; g.normal[i + 2] = z / l;
  }
  return g;
}

const f3 = (c) => lin(c).map((v) => v.toFixed(4)).join(', ');

// The rubber's own colour (sRGB): lit by the machine's key light and tone-mapped it lands near #bf5d2a.
const RUBBER = [0.56, 0.235, 0.085];
const RUBBER_RETRO = [0.5, 0.25, 0.1]; // an old ball, faded to a tired brown-orange
// The bonus ball's panels: a three-point contest's money ball, and the same ball fifty years on.
const MONEY = [[0.6, 0.06, 0.055], [0.72, 0.72, 0.72], [0.045, 0.11, 0.38]];
const MONEY_RETRO = [[0.5, 0.17, 0.13], [0.66, 0.6, 0.45], [0.2, 0.29, 0.4]];
const CHANNEL = [0.018, 0.014, 0.012];

/**
 * The ball's surface shader for scene `look` (0 Classic, 1 Retro, 2 Cosmic). Classic is the code
 * that always was; Retro adds to it under `#if LOOK`. The bonus ball has its own panel colours in both.
 * Cosmic uses the seams and pebbles from here and COSMIC_BALL_GLSL below for the rest.
 */
export function ballGlsl(look = 0) {
  const rubber = look === 1 ? RUBBER_RETRO : RUBBER;
  return `
uniform int uBonus;       // 1: this is the bonus ball (tuning.js BONUS_BALL)
float bSeed = 0.0;
float bSpecK = 0.1;
float bHash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
vec3 bHash33(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
float bHash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float bNoise3(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(bHash13(i), bHash13(i + vec3(1,0,0)), f.x), mix(bHash13(i + vec3(0,1,0)), bHash13(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(bHash13(i + vec3(0,0,1)), bHash13(i + vec3(1,0,1)), f.x), mix(bHash13(i + vec3(0,1,1)), bHash13(i + vec3(1,1,1)), f.x), f.y), f.z);
}
// the pebbles: a jittered lattice (points within a quarter cell of the cell's middle, so eight cells are enough);
// returns the distance to the nearest point, in cells
float bPebble(vec3 p) {
  vec3 b = floor(p - 0.75) + 1.0;
  float d = 4.0;
  for (int k = 0; k < 8; k++) {
    vec3 o = vec3(float(k & 1), float((k >> 1) & 1), float((k >> 2) & 1));
    vec3 c = b + o;
    vec3 r = c + 0.5 * (bHash33(c + bSeed * 7.31) - 0.5) - p;
    d = min(d, dot(r, r));
  }
  return sqrt(d);
}
// each ball sits at its own turn: a fixed small rotation by its seed
vec3 bTurn(vec3 n) {
  float a = (bHash11(bSeed * 1.7 + 0.3) - 0.5) * 1.5;   // about +-43 degrees
  float b = (bHash11(bSeed * 2.9 + 1.1) - 0.5) * 1.1;
  float c = (bHash11(bSeed * 4.3 + 2.7) - 0.5) * 1.5;
  float ca = cos(a), sa = sin(a), cb = cos(b), sb = sin(b), cc = cos(c), sc = sin(c);
  n = vec3(ca * n.x - sa * n.y, sa * n.x + ca * n.y, n.z);
  n = vec3(n.x, cb * n.y - sb * n.z, sb * n.y + cb * n.z);
  n = vec3(cc * n.x + sc * n.z, n.y, -sc * n.x + cc * n.z);
  return n;
}
// how far (about, in radii) the nearest seam is: two great circles crossing at the poles (+-z), and a curved
// seam round each of +x and -x, an oval a little longer across y than across z, whose ends turn in towards the
// meridian at the top and bottom: eight panels
float bSeams(vec3 n) {
  float a = abs(n.x);
  float b = abs(n.y);
  float q = n.y * n.y + n.z * n.z + 1e-4;
  float ang = atan(sqrt(q), a);                       // how far round from the +-x axis
  float rho = 0.95 + 0.18 * (n.y * n.y - n.z * n.z) / q;
  float c = abs(ang - rho) * 0.9;
  // a smooth minimum, so where two seams meet the channels join in a rounded fillet and not a notch
  float m = min(min(a, b), c);
  float e = exp(-(a - m) / 0.016) + exp(-(b - m) / 0.016) + exp(-(c - m) / 0.016);
  return m - 0.016 * log(e);
}
vec3 ballSurface(vec3 n0, float px, out float h, out float seam, out float gloss) {
  vec3 n = bTurn(n0);
  float sd = bSeams(n);
  float w = 0.030;                                     // the channel's half width: 3% of the diameter across
  seam = 1.0 - smoothstep(w * 0.85 - px, w * 0.85 + px, sd);
  // the channel is sunk: the skin dips towards it over a soft shoulder
  float shoulder = smoothstep(0.0, w * 2.6, sd);
  float groove = shoulder * shoulder * (3.0 - 2.0 * shoulder);
  // fine pebbles, felt as a bump; they fade out as they get down to a pixel or two
  float peb = bPebble(n * 30.0);
  float fade = 1.0 - smoothstep(0.011, 0.024, px);
  float pebH = (1.0 - smoothstep(0.05, 0.7, peb)) * fade;
  float coarse = bNoise3(n * 7.0 + bSeed * 3.7);        // a slow swell in the skin
  h = (0.5 * groove + 0.4 * pebH * groove + 0.06 * coarse * groove) * (1.0 - 0.6 * seam);

  vec3 rub = vec3(${f3(rubber)});
  if (uBonus == 1) {
    // the money ball: the same rubber in red, white and blue, no two panels that touch alike
    float px4 = n.x > 0.0 ? 0.0 : 1.0, py4 = n.y > 0.0 ? 0.0 : 1.0;
    float q4 = n.y * n.y + n.z * n.z + 1e-4;
    bool cap = atan(sqrt(q4), abs(n.x)) < 0.95 + 0.18 * (n.y * n.y - n.z * n.z) / q4; // inside the oval seam
    float k4 = cap ? (px4 < 0.5 ? (py4 < 0.5 ? 2.0 : 0.0) : (py4 < 0.5 ? 0.0 : 1.0)) : (px4 == py4 ? px4 * 2.0 : 1.0);
    rub = k4 < 0.5 ? vec3(${f3(look === 1 ? MONEY_RETRO[0] : MONEY[0])}) : k4 < 1.5 ? vec3(${f3(look === 1 ? MONEY_RETRO[1] : MONEY[1])}) : vec3(${f3(look === 1 ? MONEY_RETRO[2] : MONEY[2])});
  }
  // the colour is nearly flat: a slow mottle, the pebble tops a touch lighter, the dips a touch darker
  float mott = bNoise3(n * 3.0 + 3.1 + bSeed) * 0.65 + bNoise3(n * 9.0 + bSeed * 5.0) * 0.35;
  vec3 col = rub * (0.94 + 0.12 * mott);
  col *= mix(0.94, 1.03, pebH);
  // dirt gathers along the channels, a little wider than the channel itself
  float dirt = 1.0 - smoothstep(w, w * 5.0, sd);
  col *= 1.0 - 0.28 * dirt * (0.6 + 0.4 * bNoise3(n * 22.0 + bSeed));
  // wear: pale dust (more on some balls than others) and a few dull scuffs, in patches
  float dustK = 0.25 + 0.5 * bHash11(bSeed * 3.3 + 0.9);
  float dust = smoothstep(0.5, 0.95, bNoise3(n * 5.0 + 17.0 + bSeed * 9.0) * 0.6 + bNoise3(n * 17.0 + bSeed) * 0.4) * dustK;
  col = mix(col, vec3(0.5, 0.33, 0.22), dust * 0.14);
  float sc = bNoise3(n * vec3(5.0, 16.0, 5.0) + bSeed * 13.0 + 5.0) * bNoise3(n * 3.0 + bSeed * 6.0);
  float scuff = smoothstep(0.2, 0.34, sc) * (0.4 + 0.6 * bHash11(bSeed + 4.0));
  col = mix(col, col * vec3(0.62, 0.56, 0.52), scuff * 0.55);
#if LOOK == 1
  // years in a bar: patches the sun and hands have faded, pale scuffed rubber, grime packed in the channels
  float tired = smoothstep(0.3, 0.8, bNoise3(n * 3.0 + bSeed * 4.1));
  col = mix(col, vec3(0.34, 0.25, 0.17), tired * 0.3);
  float rubbed = smoothstep(0.58, 0.78, bNoise3(n * vec3(22.0, 7.0, 22.0) + bSeed * 7.0) * 0.6 + bNoise3(n * 40.0 + bSeed) * 0.4);
  col = mix(col, vec3(0.5, 0.4, 0.3), rubbed * 0.18);
  col *= 1.0 - 0.3 * (1.0 - smoothstep(w, w * 7.0, sd));
  dust += 0.25 * tired;
#endif
  col = mix(col, vec3(${f3(CHANNEL)}), seam);
  // rubber is matte: a broad, low highlight, a little more where it is dusty
  gloss = mix(0.22 + 0.1 * pebH - 0.08 * dust, 0.12, seam);
  // no glint in the channel or on its walls: the bump's steep sides there would catch the lamp as a pale streak
  bSpecK = (0.1 + 0.04 * pebH) * (1.0 - 0.4 * dust) * groove * groove * (1.0 - seam);
#if LOOK == 1
  gloss *= 0.8;
  bSpecK *= 0.7;
#endif
  return col;
}
`;
}

/**
 * Cosmic's balls, a function of their own: `vec3 cosmicBall(vec3 n, float px)`, the lit colour. It uses the
 * seams and pebbles above, view.js's lighting and cosmic.js's sky. Two kinds:
 *   a galaxy basketball: indigo rubber, a nebula printed on the panels in ink that glows where the UV
 *   lamp above falls on it (so the print is shaded like the ball), thin light pipes in the channels,
 *   magenta light from the left rail and cyan from the right;
 *   the Galaxy ball (BONUS_BALL): clear glass, a spiral turning inside it in the ball's own frame.
 */
export const COSMIC_BALL_GLSL = `
// bTurn as a matrix, to turn a slope back into the ball's frame
mat3 bTurnM() { return mat3(bTurn(vec3(1.0, 0.0, 0.0)), bTurn(vec3(0.0, 1.0, 0.0)), bTurn(vec3(0.0, 0.0, 1.0))); }
// bPebble, with the way out from the nearest pebble's middle: its slope is worked out and not measured between
// pixels, so the grain is smooth down to a few pixels a pebble (Classic's comes out in little squares there)
vec4 bPebbleV(vec3 p) {
  vec3 b = floor(p - 0.75) + 1.0;
  float d = 16.0; vec3 v = vec3(0.0);
  for (int k = 0; k < 8; k++) {
    vec3 c = b + vec3(float(k & 1), float((k >> 1) & 1), float((k >> 2) & 1));
    vec3 r = p - c - 0.5 * (bHash33(c + bSeed * 7.31) - 0.5);
    float q = dot(r, r);
    if (q < d) { d = q; v = r; }
  }
  d = sqrt(d);
  return vec4(v / max(d, 1e-3), d);
}
vec3 rubberBall(vec3 n0, float px, vec3 N0, vec3 V, float sh, float ao) {
  mat3 tm = bTurnM();
  vec3 n = tm * n0;
  float sd = bSeams(n);
  float w = 0.026;
  float seam = 1.0 - smoothstep(w * 0.85 - px, w * 0.85 + px, sd);
  float sho = smoothstep(0.0, w * 2.8, sd);
  float groove = sho * sho * (3.0 - 2.0 * sho);
  vec4 peb = bPebbleV(n * 30.0);
  float fade = 1.0 - smoothstep(0.009, 0.02, px);
  float pebH = (1.0 - smoothstep(0.05, 0.7, peb.w)) * fade;
  vec3 N = bumpN(N0, vPos, 0.5 * groove, 0.001);
  float pt = clamp((peb.w - 0.05) / 0.65, 0.0, 1.0);
  vec3 tilt = mat3(uModel) * (peb.xyz * tm);            // (v * M is M's transpose times v: back out of the turn)
  N = normalize(N + (tilt - N0 * dot(tilt, N0)) * pt * (1.0 - pt) * 4.0 * 0.3 * fade * groove);

  // the print: the scene's own nebula, another piece of it on each half and on each ball (the halves meet in a channel)
  float sgn = n.x < 0.0 ? 1.0 : 0.0;
  vec2 uv = n.yz / (1.0 + abs(n.x));
  float ra = bSeed * 2.4 + sgn * 1.9 + 0.7;
  vec2 cen = 0.5 + vec2(cos(ra), sin(ra)) * (0.13 + 0.05 * sgn);
  vec3 t = texture(uNebTex, cen + uv * 0.15).rgb;
  vec3 ink = t * t;
  float lum = dot(ink, vec3(0.3, 0.4, 0.3));
  // each ball leans to a colour of its own: magenta, teal, violet
  float hk = mod(bSeed, 3.0);
  vec3 lean = hk < 0.5 ? vec3(0.45, 0.25, 1.1) : hk < 1.5 ? vec3(1.15, 0.12, 0.62) : vec3(0.06, 0.72, 0.95);
  float cloud = bNoise3(n * 2.3 + bSeed * 3.1) * 0.65 + bNoise3(n * 5.3 + bSeed) * 0.35;
  float body = smoothstep(0.38, 0.78, cloud);
  ink = ink * 1.7 + lean * (lum * 0.9 + 0.32 * body * body);
  ink /= 1.0 + 0.55 * max(ink.r, max(ink.g, ink.b));   // an ink has a brightest: no white patches
  ink = mix(ink, warmSky(ink), 0.35);                  // the balls keep their own colours in the hot seconds
  // printed stars, a fixed size on the ball
  vec2 g = uv * 14.0, gi = floor(g);
  float hs = hash12(gi + bSeed * 5.0 + sgn * 31.0);
  float ds = length(g - gi - 0.3 - 0.4 * vec2(hash12(gi + 3.3), hash12(gi + 8.8)));
  float hm = pow(hs / 0.45, 5.0);                      // a few big ones, most of them specks
  float dot1 = step(hs, 0.45) * (1.0 - smoothstep(0.022 + 0.075 * hm, 0.04 + 0.09 * hm + px * 7.0, ds)) * (0.45 + 0.55 * hm);
  vec3 rubCol = vec3(0.022, 0.014, 0.062) * (0.85 + 0.3 * pebH);
  ink *= (1.0 - 0.75 * seam) * (0.8 + 0.3 * pebH) * groove;

  // light: the UV lamp above, magenta and cyan from the rails, the sky
  float key = max(dot(N, uKDir), 0.0);
  float kw = clamp(dot(N, uKDir) * 0.7 + 0.3, 0.0, 1.0);
  float k = uKeyK * spot(vPos);
  vec3 Ns = normalize(mix(N0, N, 0.45));              // the coloured side lights are broad: they see less of the grain
  float lm = max(dot(Ns, vec3(-0.93, 0.18, 0.3)), 0.0), lc = max(dot(Ns, vec3(0.93, 0.18, 0.3)), 0.0);
  float side = mix(0.35, 1.0, clamp(uKeyK * 2.0, 0.0, 1.0));
  vec3 lit = vec3(0.95, 0.7, 1.7) * key * sh * k + (C_MAG * lm * lm * 1.5 + C_CYAN * lc * lc * 1.1) * side + vec3(0.09, 0.05, 0.2) * (N.z * 0.5 + 0.5) * ao;
  vec3 col = (rubCol * 1.6 + ink * 0.32) * lit;
  // the ink glows where the UV falls, so the glow has the ball's own light and shade
  float uvL = (0.045 + 0.95 * kw * kw * mix(0.35, 1.0, sh)) * mix(0.3, 1.0, clamp(k, 0.0, 1.0)) * (0.35 + 0.65 * ao);
  col += ink * uvL * 0.95 + vec3(0.8, 0.85, 1.0) * dot1 * (1.0 - seam) * groove * uvL * 1.1;

  // the skin's sheen: a broad highlight broken by the pebbles, the tubes smeared in it, a coloured edge
  float nv = max(dot(N, V), 0.0), nv0 = max(dot(N0, V), 0.0);
  vec3 H = normalize(uKDir + V);
  float nh = max(dot(N, H), 0.0);
  float sk = (1.0 - seam) * groove;
  col += vec3(0.9, 0.8, 1.35) * (pow(nh, 26.0) * 0.16 + pow(nh, 110.0) * 0.34) * sh * k * sk;
  float fres = pow(1.0 - nv0, 3.2);
  vec3 Rv = reflect(-V, normalize(mix(N0, N, 0.12))); // little of the grain: more breaks a thin tube into speckle
  col += neonRound(vPos - vec3(uMachineX, 0.0, 0.0), Rv) * (0.035 + 0.3 * fres) * sk * side;
  float edgeL = smoothstep(-0.15, 0.85, -Ns.x), edgeR = smoothstep(-0.15, 0.85, Ns.x);
  col += (C_MAG * edgeL * 1.15 + C_CYAN * edgeR * 0.85 + C_VIO * 0.16) * fres * (0.4 + 0.6 * ao) * side;
  col += env(Rv) * (0.03 + 0.5 * fres) * sk * ao;

  // the light pipe in the channel: a thin bright thread, its light on the channel's walls
  vec3 pc = hk < 0.5 ? vec3(0.2, 0.75, 1.0) : hk < 1.5 ? vec3(0.45, 0.4, 1.0) : vec3(1.0, 0.16, 0.62);
  float pw = max(0.0085, px * 0.7);
  float th = exp(-sd * sd / (pw * pw)) * min(1.0, 0.0085 / pw + 0.15);
  col = mix(col, vec3(0.004, 0.003, 0.01), seam * 0.75);
  col += pc * (th * 0.95 + 0.13 * exp(-sd / 0.018)) * (0.4 + 0.6 * nv0) * side + th * 0.12 * nv0;
  return col;
}

vec3 glassBall(vec3 n0, float px, vec3 N0, vec3 V, float sh, float ao) {
  mat3 m = mat3(uModel);                               // a pure turn: its transpose is its inverse
  // etched seams: a shallow frosted line that bends the light a little
  vec3 nt = bTurn(n0);
  float sd = bSeams(nt);
  float etch = 1.0 - smoothstep(0.011 - px * 0.5, 0.017 + px, sd);
  vec3 N = bumpN(N0, vPos, smoothstep(0.0, 0.05, sd), 0.0005 * smoothstep(0.15, 0.5, dot(N0, V)));
  float nv = max(dot(N, V), 0.0);
  float fres = 0.045 + 0.955 * pow(1.0 - nv, 5.0);
  vec3 T = refract(-V, N, 1.0 / 1.38);
  // everything inside is worked out in the ball's own frame, one unit to its skin
  vec3 d = normalize(T * m), p = n0;
  float chord = max(-2.0 * dot(p, d), 0.0);
  vec3 back = p + d * chord;                           // where the ray leaves
  vec3 inside = vec3(0.0);

  // what is behind it, upside down and small as a glass ball shows it, dimmed by the cloud inside
  vec3 To = normalize(m * d + (m * back) * 0.42);
  vec3 bg = nebula(skyP(To)).rgb * 0.3 * (To.z < -0.1 ? 0.5 : 1.0);
  bg += neonRound(vPos + m * (d * chord) * 0.089 - vec3(uMachineX, 0.0, 0.0), To) * 0.28;

  // thin cloud near the far wall and the near one
  vec2 cu = back.xy / (1.0 + abs(back.z));
  vec3 t1 = texture(uNebTex, vec2(0.36, 0.52) + cu * 0.12).rgb;
  inside += t1 * t1 * vec3(0.6, 0.5, 1.1) * 0.24;

  // the spiral: a disc through the middle, with a thinner sheet of it above and below for depth
  vec3 g = normalize(vec3(0.28, -0.5, 0.82));
  vec3 gx = normalize(cross(g, vec3(0.0, 0.0, 1.0))), gy = cross(g, gx);
  float dg = dot(d, g), pg = dot(p, g);
  float ang = uCos.x * 0.35, ca = cos(ang), sa = sin(ang);
  for (int i = 0; i < 3; i++) {
    float o = i == 0 ? 0.0 : i == 1 ? 0.07 : -0.07;
    float tt = (o - pg) / (abs(dg) < 0.05 ? (dg < 0.0 ? -0.05 : 0.05) : dg);
    if (tt < 0.0 || tt > chord) continue;
    vec3 q = p + d * tt;
    vec2 u = vec2(dot(q, gx), dot(q, gy));
    float r2 = dot(u, u);
    u = vec2(ca * u.x - sa * u.y, sa * u.x + ca * u.y) * (i == 0 ? 0.56 : 0.62);
    vec3 s = texture(uGalTex, 0.5 + u).rgb;
    s = i == 0 ? pow(s, vec3(1.35)) * 1.75 : s * s * 0.45;
    inside += s * (1.0 - smoothstep(0.55, 0.92, r2)) * smoothstep(0.03, 0.22, abs(dg));
  }
  // the core: how near the ray passes the middle
  float b2 = dot(p, p) - dot(p, d) * dot(p, d);
  inside += vec3(1.0, 0.86, 0.66) * (exp(-b2 / 0.004) * 1.4 + exp(-b2 / 0.018) * 0.28) + vec3(0.6, 0.1, 0.8) * exp(-b2 / 0.13) * 0.11;
  // stars at two depths: on the far wall, and on a shell half way in that the ray meets sooner
  vec2 su = back.yz / (1.0 + abs(back.x));
  inside += starCells(su + 2.0, px * 0.7, 7.5, 0.5, 1.3, false) * 1.2;
  float b1 = -dot(p, d), dq = 0.42 - b2;
  if (dq > 0.0) {
    vec3 q = p + d * (b1 - sqrt(dq));
    inside += starCells(q.xz / (0.65 + abs(q.y)) + 5.0, px * 0.8, 5.0, 0.45, 1.8, true) * 1.1;
  }
  inside = mix(inside, warmSky(inside), 0.45);
  // the seams on the far side, seen through the glass
  float sb = bSeams(bTurn(back));
  inside += vec3(0.4, 0.6, 1.0) * 0.1 * (1.0 - smoothstep(0.012, 0.03, sb));

  // the glass itself: darker where the ray runs along the skin, light gathered low on the side away from the lamp
  float skin = smoothstep(0.0, 0.42, nv);
  vec3 col = (bg * 0.8 + inside) * mix(0.12, 1.0, skin) * (1.0 - fres);
  vec3 nb = m * back;
  float ca2 = pow(max(dot(nb, -uKDir), 0.0), 16.0);
  col += (vec3(0.6, 0.35, 1.3) * ca2 * 0.22) * sh * uKeyK * (1.0 - fres);

  // what the skin reflects: the tubes, sharp, and the sky; a window of light from the lamp
  vec3 R = reflect(-V, N);
  float f2 = 0.09 + 0.91 * pow(1.0 - nv, 3.6);
  col += neonRound(vPos - vec3(uMachineX, 0.0, 0.0), R) * (0.16 + 0.84 * f2);
  col += env(R) * f2 * 0.6;
  float kd = max(dot(R, uKDir), 0.0);
  col += vec3(1.0, 0.95, 1.2) * (smoothstep(0.984, 0.994, kd) * 0.8 + pow(kd, 90.0) * 0.14) * mix(0.3, 1.0, sh);
  // a cool edge light, magenta to cyan, so it is a ball at any distance
  float rim = pow(1.0 - nv, 2.6);
  col += (C_MAG * smoothstep(-0.2, 0.9, -N0.x) + C_CYAN * smoothstep(-0.2, 0.9, N0.x) + C_VIO * 0.3) * rim * 0.7;
  // the etching: frosted, it scatters what is inside and catches the lamp
  float key = max(dot(N0, uKDir), 0.0);
  col = mix(col, col * 0.55 + vec3(0.42, 0.5, 0.75) * (0.12 + 0.5 * key * sh) + inside * 0.15, etch * 0.62);
  return col;
}

vec3 cosmicBall(vec3 n, float px) {
  vec3 N0 = normalize(vN);
  vec3 V = normalize(uEye - vPos);
  float sh = keyShadow(vPos, N0);
  float ao = ballOcc(vPos, N0, uSelf) * mix(0.5, 1.0, smoothstep(-0.9, 0.3, N0.z));
  return uBonus == 1 ? glassBall(n, px, N0, V, sh, ao) : rubberBall(n, px, N0, V, sh, ao);
}
`;

export const BALL_GLSL = ballGlsl(0);
