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
const RUBBER_UV = [0.95, 0.4, 0.04]; // a fluorescent orange
const CHANNEL = [0.018, 0.014, 0.012];

/**
 * The ball's surface shader for scene `look` (0 Classic, 1 Retro, 2 Blacklight). Classic is the code
 * that always was; the other two add to it under `#if LOOK`, so Classic's compiled shader is unchanged.
 */
export function ballGlsl(look = 0) {
  const rubber = look === 1 ? RUBBER_RETRO : look === 2 ? RUBBER_UV : RUBBER;
  return `
float bSeed = 0.0;
float bSpecK = 0.1;
vec3 bGlow = vec3(0.0);   // the ball's own light (the blacklight scene): the caller adds it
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
#if LOOK == 2
  // a fluorescent ball: it lights itself. The body glows orange, the channels glow lime and bleed a little
  // into the skin round them, so the ball reads in flight and the spin shows in the seams
  float bleed = 1.0 - smoothstep(w * 0.9, w * 2.6, sd);
  bGlow = col * (0.55 + 0.2 * pebH) + vec3(0.42, 1.0, 0.1) * (seam * 1.5 + bleed * 0.55);
  col = mix(col, vec3(0.03, 0.06, 0.01), seam);
  bSpecK *= 0.5;
#endif
  return col;
}
`;
}

export const BALL_GLSL = ballGlsl(0);
