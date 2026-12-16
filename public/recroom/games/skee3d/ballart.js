// Skee Ball in 3D: the ball. A turned wooden ball under old lacquer: growth rings that arch and
// stripe across it (as the classic game's nine woods), a cream painted band round it and a dark pip
// where the lathe held it, so its roll reads at a glance. The surface is worked out in the shader
// from the ball's own (object-space) direction, so the grain turns with the ball and stays sharp
// however close the camera comes. See docs/rec-room/CONTRACT-skee3d.md section 6.
//
//   ballGeometry(r)  a smooth UV sphere (object space; the view turns it with the ball's quaternion)
//   BALL_GLSL        `vec3 ballSurface(vec3 n, float px, int wood, out float h, out float gloss)`
//                    n: the unit direction from the ball's centre in its own frame; px: about how
//                    much of n one screen pixel covers (fades the finest grain before it shimmers).
//                    Returns the albedo (linear); h is a height for bump mapping (0..1).

import { latheGeometry } from '../../gl/kit.js';
import { WOODS, hex, lin } from './theme.js';

export const WOOD_COUNT = WOODS.length;

/** A UV sphere of radius r about the origin (normals out). */
export function ballGeometry(r, seg = 48, rings = 28) {
  const prof = [];
  for (let i = 0; i <= rings; i++) {
    const t = -Math.PI / 2 + (i / rings) * Math.PI;
    prof.push([Math.max(1e-6, r * Math.cos(t)), r * Math.sin(t)]);
  }
  return latheGeometry(prof, seg);
}

const v3 = (c) => `vec3(${c.map((v) => v.toFixed(4)).join(', ')})`;
const arr = (name, rows) => `const vec3 ${name}[${rows.length}] = vec3[${rows.length}](${rows.map(v3).join(', ')});`;

export const BALL_GLSL = `
float bHash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float bNoise3(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(bHash13(i), bHash13(i + vec3(1,0,0)), f.x), mix(bHash13(i + vec3(0,1,0)), bHash13(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(bHash13(i + vec3(0,0,1)), bHash13(i + vec3(1,0,1)), f.x), mix(bHash13(i + vec3(0,1,1)), bHash13(i + vec3(1,1,1)), f.x), f.y), f.z);
}
${arr('W_BASE', WOODS.map((w) => lin(hex(w.base))))}
${arr('W_DARK', WOODS.map((w) => lin(hex(w.dark))))}
${arr('W_LIGHT', WOODS.map((w) => lin(hex(w.light))))}
${arr('W_OFF', WOODS.map((w) => w.off))}
const float W_RINGS[${WOODS.length}] = float[${WOODS.length}](${WOODS.map((w) => w.rings.toFixed(2)).join(', ')});
const float W_BURL[${WOODS.length}] = float[${WOODS.length}](${WOODS.map((w) => w.burl.toFixed(2)).join(', ')});

vec3 ballSurface(vec3 n, float px, int wood, out float h, out float gloss) {
  int wi = ((wood % ${WOODS.length}) + ${WOODS.length}) % ${WOODS.length};
  float fade = 1.0 - smoothstep(0.012, 0.03, px);
  // the log's axis passes the ball off to one side: the ring distance from it makes arches and stripes
  vec3 axis = normalize(vec3(0.15, 1.0, 0.1) + 0.3 * vec3(float(wi) * 0.37 - 1.0, 0.0, 0.5));
  vec3 off = W_OFF[wi];
  vec3 p = n * 1.0 + off;
  float along = dot(p, axis);
  vec3 rad = p - axis * along;
  float burl = W_BURL[wi];
  float warp = bNoise3(n * (1.4 + burl * 0.35) + float(wi) * 7.0) * burl * 0.34 + bNoise3(n * 4.0) * 0.08;
  float ringsF = W_RINGS[wi] * 5.2;
  float rr = length(rad) * ringsF + warp * 2.0;
  float fw = fwidth(rr);
  float ring = fract(rr);
  // late wood is the dark thin line, early wood the wide pale band
  float late = smoothstep(0.5, 0.9, ring) * (1.0 - smoothstep(0.9, 1.0, ring));
  late = mix(late, 0.3, smoothstep(0.3, 0.8, fw)); // rings too fine for the pixels: their average, so nothing shimmers
  float fine = bNoise3(vec3(n.x * 22.0 + along * 4.0, n.y * 22.0, n.z * 22.0) + warp) * fade * (1.0 - smoothstep(0.3, 0.8, fw));
  vec3 col = mix(W_LIGHT[wi], W_BASE[wi], smoothstep(0.0, 0.7, ring) * 0.8 + 0.1 * fine);
  col = mix(col, W_DARK[wi], late * 0.72);
  col *= 0.88 + 0.22 * bNoise3(n * 3.0 + float(wi));
  h = late * 0.22 + fine * 0.06;
  gloss = 0.6;
  // the painted band: a great circle tilted off the lathe's axis, cream, with a dark pinstripe each edge
  vec3 bandAxis = normalize(vec3(0.34, 0.12, 0.93));
  float bd = abs(dot(n, bandAxis));
  float band = 1.0 - smoothstep(0.15 - px * 2.5, 0.15 + px * 2.5, bd);
  float edge = (1.0 - smoothstep(0.012 + px, 0.034 + px, abs(bd - 0.172))) * (1.0 - band);
  vec3 paint = pow(vec3(0.82, 0.78, 0.66), vec3(2.2)) * (0.9 + 0.2 * bNoise3(n * 40.0));
  col = mix(col, paint, band * 0.92);
  col = mix(col, vec3(0.012, 0.008, 0.006), edge * 0.85);
  // the lathe's pip at the poles of the band's axis, and a little wear on the lacquer
  float pip = smoothstep(0.9935, 0.9985, abs(n.z));
  col = mix(col, vec3(0.01), pip * 0.8);
  float scuff = smoothstep(0.64, 0.84, bNoise3(n * 7.0 + 3.0)) * (0.6 + 0.4 * bNoise3(n * 20.0) * fade);
  col = mix(col, col * vec3(0.7, 0.66, 0.6) + vec3(0.03), scuff * 0.55);
  gloss = mix(gloss, 0.35, scuff * 0.6) - band * 0.08;
  h += band * 0.2;
  return col;
}
`;
