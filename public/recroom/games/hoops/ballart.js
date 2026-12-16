// Hoops: the ball. An orange mini basketball: pebbled rubber, eight panels parted by black seams
// sunk into grooves, scuffed and a little dirty. Its surface is worked out in the shader from the
// ball's own (object-space) direction, so the seams turn with the ball and its spin reads, and it
// stays sharp however close the camera comes. See docs/rec-room/CONTRACT-hoops.md section 7.
//
//   ballGeometry(r)  a smooth UV sphere (object space; the view turns it with the ball's quaternion)
//   BALL_GLSL        `vec3 ballSurface(vec3 n, float px, out float h, out float seam, out float gloss)`
//                    n: the unit direction from the ball's centre in its own frame; px: about how
//                    much of n one screen pixel covers (fades the pebbles before they shimmer).
//                    Returns the albedo (linear); h is a height for bump mapping (0..1).

import { latheGeometry } from '../../gl/kit.js';
import { MATS, lin } from './theme.js';

/** A UV sphere of radius r about the origin (normals out). */
export function ballGeometry(r, seg = 40, rings = 22) {
  const prof = [];
  for (let i = 0; i <= rings; i++) {
    const t = -Math.PI / 2 + (i / rings) * Math.PI;
    prof.push([Math.max(1e-6, r * Math.cos(t)), r * Math.sin(t)]);
  }
  return latheGeometry(prof, seg);
}

const f3 = (c) => lin(c).map((v) => v.toFixed(4)).join(', ');

export const BALL_GLSL = `
float bHash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
vec3 bHash33(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
float bNoise3(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(bHash13(i), bHash13(i + vec3(1,0,0)), f.x), mix(bHash13(i + vec3(0,1,0)), bHash13(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(bHash13(i + vec3(0,0,1)), bHash13(i + vec3(1,0,1)), f.x), mix(bHash13(i + vec3(0,1,1)), bHash13(i + vec3(1,1,1)), f.x), f.y), f.z);
}
// the pebbles: distance to the nearest of a jittered lattice of points (a cell's middle is a dome)
float bPebble(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  float d = 8.0;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 o = vec3(float(x), float(y), float(z));
    vec3 r = o + 0.15 + 0.7 * bHash33(i + o) - f;
    d = min(d, dot(r, r));
  }
  return sqrt(d);
}
// the four seams: two great circles crossing at the poles (+-z), and a curved seam round each of +x and -x
float bSeams(vec3 n) {
  float a = abs(n.x);
  float b = abs(n.y);
  float q = n.y * n.y + n.z * n.z + 1e-4;
  float c = abs(a - (0.66 - 0.3 * (n.z * n.z - n.y * n.y) / q));
  return min(min(a, b), c * 0.85);
}
vec3 ballSurface(vec3 n, float px, out float h, out float seam, out float gloss) {
  float sd = bSeams(n);
  float w = 0.03; // the seam's half width (about 2.7 mm on a 7 in ball)
  seam = 1.0 - smoothstep(w - px, w + px, sd);
  float groove = smoothstep(w * 0.6, w * 2.6, sd); // the rubber dips into the seam
  float peb = bPebble(n * 26.0);
  float fade = 1.0 - smoothstep(0.009, 0.02, px);
  float pebH = (1.0 - smoothstep(0.25, 0.7, peb)) * fade;
  h = mix(0.0, 0.35 + 0.65 * pebH, groove) * (1.0 - seam);
  vec3 orange = vec3(${f3(MATS.ball)});
  // the rubber: a slow mottle, darker in the grooves, the tops of the pebbles a touch lighter
  float mott = bNoise3(n * 4.0 + 3.1) * 0.6 + bNoise3(n * 11.0) * 0.4;
  vec3 col = orange * (0.82 + 0.3 * mott);
  col *= mix(0.72, 1.0, groove);
  col *= mix(0.95, 0.9 + 0.16 * pebH, fade);
  // scuffs and grime: patches of dull brown-grey rubbed into it
  float scuff = smoothstep(0.62, 0.8, bNoise3(n * 6.0 + 11.0)) * (0.55 + 0.45 * bNoise3(n * 40.0));
  col = mix(col, col * vec3(0.6, 0.55, 0.52), scuff * 0.7);
  col = mix(col, vec3(${f3(MATS.seam)}), seam);
  gloss = mix(0.28 - 0.18 * scuff, 0.2, seam);
  return col;
}
`;
