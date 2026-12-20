// Cornhole: the far end of each scene, for the Far view only. The Classic camera looks steeply down
// and never sees past a few metres behind the board; the Far camera is low and sees down the yard to
// the horizon, so each place needs an end. view.js draws this after the place's own props.
//
//   Backyard: a cedar privacy fence across the yard with posts and a cap rail, a hedge of shrubs
//             along its foot, a row of trees beyond it, and the dusk sky above them.
//   Beach:    the sky over the sea, with a few clouds lit by the low sun ahead (the sea itself is the
//             beach's own ground, which goes out to the horizon in the Far view).
//   Cosmic:   nothing: the arcade's own back wall closes the room.
//
// Everything is real geometry in metres, built once from the kit's builders and seeded so it is the
// same on every iPad; the wood, the leaves and the sky are shaded with the view's own light (u.glsl),
// so the far end is lit by the same dusk or afternoon sun as the board. Nothing here casts into the
// shadow map (it is outside the key light's box) and nothing collides with bags.
//
//   createBackdrop(kit, geo, placeId, glsl) -> null (Classic, or a place with no far end), or
//     { draw(u), dispose() }      u: view.js propsU (bindLighting, viewProj)

import { boxGeometry, latheGeometry, cylinderGeometry, mergeGeometry, transformGeometry, mat4, rng, fbm2 } from '../../gl/kit.js';

const SKY_R = 300; // the sky's dome, metres (the Far picture's far plane is 400)
const MAT = { SKY: 0, FENCE: 1, POST: 2, HEDGE: 3, TREE: 4, TRUNK: 5 };

// ---------------------------------------------------------------------------------------------
// Geometry

function tag(g, mat, a = 0, b = 0) {
  const nv = g.position.length / 3;
  g.extra = new Float32Array(nv * 4);
  g.extraSize = 4;
  for (let v = 0; v < nv; v++) {
    g.extra[v * 4] = mat; g.extra[v * 4 + 1] = a; g.extra[v * 4 + 2] = b; g.extra[v * 4 + 3] = 0;
  }
  return g;
}

/** The sky: a dome round the yard, from a little under the horizon to the zenith. */
function skyDome(cy) {
  const prof = [];
  for (let i = 0; i <= 16; i++) {
    const a = -0.12 + (i / 16) * (Math.PI / 2 + 0.12);
    prof.push([Math.max(0.001, SKY_R * Math.cos(a)), SKY_R * Math.sin(a)]);
  }
  return tag(transformGeometry(latheGeometry(prof, 48), mat4.translate(0, cy, 0)), MAT.SKY);
}

/** A lumpy ball of leaves: a sphere pushed in and out by seeded noise, squashed to (rx, ry, rz). */
function leafBall(x, y, z, rx, ry, rz, seed) {
  const prof = [];
  const n = 10;
  for (let i = 0; i <= n; i++) {
    const a = -Math.PI / 2 + (i / n) * Math.PI;
    prof.push([Math.max(0.0005, Math.cos(a)), Math.sin(a)]);
  }
  const g = latheGeometry(prof, 16);
  const nv = g.position.length / 3;
  for (let v = 0; v < nv; v++) {
    const px = g.position[v * 3], py = g.position[v * 3 + 1], pz = g.position[v * 3 + 2];
    const k = 0.82 + 0.36 * fbm2(px * 1.7 + seed * 3.1, py * 1.7 + pz * 1.3, seed, 3);
    g.position[v * 3] = x + px * rx * k;
    g.position[v * 3 + 1] = y + py * ry * k;
    g.position[v * 3 + 2] = z + pz * rz * k;
    // normals from the ellipsoid (the lumps are lit by the shader's noise)
    let nx = px / rx, ny = py / ry, nz = pz / rz;
    const l = Math.hypot(nx, ny, nz) || 1;
    g.normal[v * 3] = nx / l; g.normal[v * 3 + 1] = ny / l; g.normal[v * 3 + 2] = nz / l;
  }
  return g;
}

/** The backyard's far end: the fence `fy` metres down the yard, the hedge at its foot, trees beyond. */
function yardParts(fy) {
  const R = rng(4711);
  const parts = [];
  const X = 16; // the fence runs this far to either side
  const H = 1.8;
  // the fence face: one slab per bay between posts; the boards are drawn on it by the shader
  const bay = 2.44;
  for (let x = -X; x < X - 1e-6; x += bay) {
    parts.push(tag(transformGeometry(boxGeometry(bay, 0.02, H), mat4.translate(x + bay / 2, fy, H / 2)), MAT.FENCE));
  }
  // posts, a hair proud of the face, and the cap rail along the top
  for (let x = -X; x <= X + 1e-6; x += bay) {
    parts.push(tag(transformGeometry(boxGeometry(0.09, 0.09, H + 0.06), mat4.translate(x, fy - 0.03, (H + 0.06) / 2)), MAT.POST, 1));
  }
  parts.push(tag(transformGeometry(boxGeometry(2 * X, 0.12, 0.04), mat4.translate(0, fy - 0.02, H + 0.08)), MAT.POST, 2));
  // the hedge: shrubs along the foot of the fence, a gap here and there
  let x = -X + 0.3;
  while (x < X) {
    const w = 0.55 + R() * 0.75;
    if (R() < 0.8) {
      const h = 0.45 + R() * 0.7;
      parts.push(tag(leafBall(x + w / 2, fy - 0.35 - R() * 0.2, h * 0.55, w * 0.62, 0.45 + R() * 0.15, h * 0.62, (R() * 97) | 0), MAT.HEDGE, R()));
    }
    x += w * (0.75 + R() * 0.35);
  }
  // trees beyond the fence: a trunk each and a crown of a few lumpy balls; one nearer the middle is taller
  const trees = [];
  for (let i = 0; i < 15; i++) {
    const tx = -15 + i * 2.15 + (R() - 0.5) * 1.2;
    trees.push([tx, fy + 2.5 + R() * 6, 3.2 + R() * 3.2]);
  }
  trees.push([-1.4, fy + 4.2, 7.4], [2.6, fy + 7.5, 8.2]);
  for (const [tx, ty, th] of trees) {
    const r = 0.13 + th * 0.018;
    parts.push(tag(transformGeometry(cylinderGeometry(r, th * 0.7, 8), mat4.translate(tx, ty, 0)), MAT.TRUNK));
    const crown = 0.55 * th;
    const nb = 3 + ((R() * 3) | 0);
    for (let k = 0; k < nb; k++) {
      const a = R() * Math.PI * 2;
      const d = crown * (0.25 + 0.3 * R());
      const s = crown * (0.42 + 0.25 * R());
      parts.push(tag(leafBall(tx + Math.cos(a) * d, ty + Math.sin(a) * d * 0.6, th * (0.62 + 0.28 * R()), s, s * 0.9, s * 0.85, (R() * 97) | 0), MAT.TREE, R()));
    }
  }
  return parts;
}

// ---------------------------------------------------------------------------------------------
// Shaders

const VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec2 aUV;
layout(location=3) in vec4 aEx;
uniform mat4 uVP;
out vec3 vPos; out vec3 vN; out vec4 vEx;
void main() { vPos = aPos; vN = aNrm; vEx = aEx; gl_Position = uVP * vec4(aPos, 1.0); }`;

const FS = (glsl, place) => `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;
precision highp sampler2DArray;
${glsl}
in vec3 vPos; in vec3 vN; in vec4 vEx;
out vec4 o;
vec3 S(vec3 c) { return pow(c, vec3(2.2)); }

// The sky in a direction: the place's own sky (envSky), with a few soft clouds.
vec3 skyAt(vec3 d) {
  vec3 r = vec3(d.xy, max(d.z, 0.0));
  vec3 c = envSky(r);
  float up = max(d.z, 0.0);
  vec2 cp = d.xy / (up + 0.06) * ${place === 'beach' ? '0.22' : '0.3'} + vec2(4.0, 1.5);
  float n = fbm(cp * vec2(1.0, ${place === 'beach' ? '1.6' : '3.0'}));
  float cl = smoothstep(${place === 'beach' ? '0.56, 0.78' : '0.6, 0.82'}, n) * smoothstep(0.01, 0.1, up) * (1.0 - smoothstep(0.35, 0.7, up));
  vec2 sd = normalize(uKDir.xy);
  float toward = max(dot(normalize(d.xy + vec2(1e-4)), sd), 0.0);
  vec3 lit = mix(uEnvHorizon * 1.25, uEnvSun * 0.55 + uEnvHorizon * 0.8, pow(toward, 3.0));
  vec3 cc = mix(lit, uEnvZenith * 1.4, smoothstep(0.65, 0.95, n) * 0.5);
  return mix(c, cc, cl * ${place === 'beach' ? '0.7' : '0.55'});
}

void main() {
  int m = int(vEx.x + 0.5);
  vec3 P = vPos;
  if (m == ${MAT.SKY}) {
    o = finish(skyAt(normalize(P - uKEye)));
    return;
  }
  vec3 N = normalize(vN);
  vec3 V = normalize(uKEye - P);
  if (dot(N, V) < 0.0 && m != ${MAT.FENCE}) N = -N;
  vec3 alb;
  float gloss = 0.08, spec = 0.04, ao = 1.0;
  if (m == ${MAT.FENCE} || m == ${MAT.POST}) {
    // weathered cedar: boards 14 cm wide on the slab, each its own shade, the grain running up it
    float bx = P.x / 0.14;
    float id = floor(bx);
    float f = fract(bx);
    float fw = max(fwidth(bx), 1e-4);
    float gap = m == ${MAT.FENCE} ? (1.0 - smoothstep(0.0, 0.05 + fw, f) * smoothstep(1.0, 0.95 - fw, f)) : 0.0;
    float hb = hash12(vec2(id, 3.0 + vEx.y * 11.0));
    alb = mix(S(vec3(0.38, 0.29, 0.21)), S(vec3(0.52, 0.42, 0.32)), hb);
    alb = mix(alb, S(vec3(0.46, 0.44, 0.41)), 0.3 * hash12(vec2(id, 9.0))); // some gone grey
    float grain = vnoise(vec2(P.x * 90.0 + id * 7.0, P.z * 3.0)) * 0.6 + vnoise(vec2(P.x * 300.0, P.z * 12.0)) * 0.4;
    alb *= 0.82 + 0.3 * grain;
    if (m == ${MAT.POST}) alb *= vEx.y > 1.5 ? 0.85 : 0.72;
    alb *= 1.0 - 0.55 * gap;
    alb *= 0.75 + 0.25 * smoothstep(0.0, 0.35, P.z); // splashed dark at the foot
    ao = (0.55 + 0.45 * smoothstep(0.0, 0.6, P.z)) * (1.0 - 0.5 * gap);
  } else if (m == ${MAT.TRUNK}) {
    alb = S(vec3(0.24, 0.19, 0.15)) * (0.8 + 0.35 * vnoise(vec2(atan(N.y, N.x) * 4.0, P.z * 6.0)));
    ao = 0.7;
  } else {
    // leaves: clumps of light and dark, deeper and darker toward the middle and the bottom
    bool tree = m == ${MAT.TREE};
    float n1 = fbm(P.xz * (tree ? 2.2 : 4.0) + P.y * 1.3 + vEx.y * 10.0);
    float n2 = vnoise(P.xz * (tree ? 14.0 : 22.0) + P.y * 9.0);
    vec3 a0 = tree ? S(vec3(0.16, 0.24, 0.11)) : S(vec3(0.18, 0.28, 0.12));
    vec3 a1 = tree ? S(vec3(0.3, 0.38, 0.16)) : S(vec3(0.33, 0.42, 0.17));
    alb = mix(a0, a1, smoothstep(0.3, 0.75, n1)) * (0.75 + 0.45 * n2);
    alb = mix(alb, alb * vec3(1.15, 0.95, 0.7), 0.35 * vEx.y);
    N = normalize(N + vec3(n2 - 0.5, n1 - 0.5, 0.0) * 0.9);
    ao = (0.45 + 0.55 * smoothstep(-0.6, 0.7, vN.z)) * (0.7 + 0.3 * n2);
    if (!tree) ao *= 0.6 + 0.4 * smoothstep(0.0, 0.7, P.z);
  }
  float sh = keyShadow(P, N);
  vec3 col = shade(P, N, alb, gloss, spec, ao, sh);
  if (m == ${MAT.TREE} || m == ${MAT.HEDGE}) col += alb * uKCol * 0.12 * max(dot(-N, uKDir), 0.0); // light through the leaves
  // distance: a little of the sky's haze on what is far off
  float dist = length(P - uKEye);
  col = mix(col, envSky(vec3(-V.xy, 0.05)), clamp((dist - 8.0) / 60.0, 0.0, 0.35));
  o = finish(col);
}`;

/**
 * @param {object} kit gl/kit.js kit
 * @param {object} geo yardGeometry(tuning): `shift` > 0 is the Far view
 * @param {string} placeId 'yard' | 'beach' | 'arcade'
 * @param {string} glsl the view's lighting GLSL
 */
export function createBackdrop(kit, geo, placeId, glsl) {
  if (!geo || !(geo.shift > 0) || (placeId !== 'yard' && placeId !== 'beach')) return null;
  const gl = kit.gl;
  const parts = [skyDome(geo.boardY1)];
  if (placeId === 'yard') parts.push(...yardParts(geo.boardY1 + 5.3));
  const g = mergeGeometry(parts);
  const mesh = kit.mesh({ position: g.position, normal: g.normal, uv: g.uv, extra: g.extra, extraSize: 4, index: g.index });
  const prog = kit.program(VS, FS(glsl, placeId));
  return {
    draw(u) {
      prog.use();
      u.bindLighting(prog);
      gl.uniformMatrix4fv(prog.u.uVP, false, u.viewProj);
      mesh.draw();
      gl.bindVertexArray(null);
    },
    dispose() {
      mesh.dispose();
      prog.dispose();
    },
  };
}
