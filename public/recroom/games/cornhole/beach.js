// Cornhole on the beach (view.setPlace('beach')). Late afternoon: a low golden sun over the sea
// ahead and to the right throws long shadows back toward the thrower. Dry sand with wind ripples
// and footprints, a line of seaweed and shells where the last high tide stopped, then damp and
// wet sand, the swash rolling up the beach and sliding back, and the sea beyond with its breakers.
// A tilted umbrella over a striped towel, a cooler, a bucket and spade by a sandcastle, a beach
// ball, driftwood, a couple of gulls on the wet sand, and a small beach flag for the breeze. A bag
// landing on the sand kicks up a little puff of it.
//
// The camera looks down from about head height, so what shows is the sand, the low things on it
// and, from a phone held upright, the sea. Everything is real geometry or real surface in metres;
// the sand and the sea go out past 14 m and to both sides. The surf moves on its own, so the beach
// asks for a new picture about 20 times a second (none with reduced motion). The interface is
// placekit.js's.

import { roundedBoxGeometry, latheGeometry, cylinderGeometry, tubeGeometry, mergeGeometry, rng } from '../../gl/kit.js';
import { tag, at, place, along, sheet, indexCount, throttle, chain, rotX, scaleXYZ, WIND_SPOT } from './placekit.js';

// ---- where things stand (metres: x right, y forward from the foul line, z up) ----------------
// Board: x -0.305..0.305, y 0.55..1.75.
const SHORE = 3.0; // the swash's lowest line: beyond it the sea is always in
const WRACK = 2.14; // the last high tide's line of seaweed and shells
const PERIOD = 7.4; // seconds from one wave's swash to the next
const FLAG = { x: WIND_SPOT.x, y: WIND_SPOT.y, h: 0.28, hoist: 0.06, L: 0.16, H: 0.115 };
const UMB = { x: -1.55, y: 2.0, tilt: [0.3, 0.22, 1], len: 1.38, r: 0.95 };
// The Far view's low camera would see the umbrella over the board and the flight: there it stands
// out at the left edge, leaning away, so it frames the beach (before the Far shift, as the rest).
const UMB_FAR = { x: -1.3, y: 3.1, tilt: [-0.34, 0.1, 1], len: 1.38, r: 0.95 };
const TOWEL = { x: -0.92, y: 1.32, yaw: 0.1, w: 0.68, l: 1.4 };
const COOLER = { x: 0.95, y: 2.25, yaw: -0.35 };
const CASTLE = { x: 0.7, y: 2.72 };
const BUCKET = { x: 0.45, y: 2.6 };
const BALL = { x: -0.58, y: 2.55, r: 0.13 };
const GULLS = [[1.75, 3.55, 2.3], [-2.3, 4.7, 0.6], [-1.15, 3.2, 1.2], [2.9, 6.2, 2.9]];
const DRIFT = [[[1.05, 1.0], [1.3, 1.45], [1.42, 1.9]], [[-1.75, 2.45], [-1.45, 2.75]]];

const box = (x, y, hx, hy, top) => [x - hx, x + hx, y - hy, y + hy, top];
/**
 * The Far view's keep-outs (keepout.js): where a bag may not come to rest, as boxes round what stands
 * on the sand, [x0, x1, y0, y1, top] in metres before the Far shift. The towel is flat: a bag may lie on it.
 */
export const FAR_KEEP_OUT = [
  box(COOLER.x, COOLER.y, 0.3, 0.24, 0.4), // the cooler, turned
  box(CASTLE.x + 0.05, CASTLE.y + 0.07, 0.25, 0.2, 0.15), // the sandcastle and its moat's rim
  box(BUCKET.x, BUCKET.y, 0.11, 0.11, 0.17),
  box(BALL.x, BALL.y, BALL.r, BALL.r, 2 * BALL.r),
  box(FLAG.x, FLAG.y, 0.03, 0.03, FLAG.h),
  box(UMB_FAR.x, UMB_FAR.y, 0.04, 0.04, 0.5), // the umbrella's pole, where it goes into the sand
  ...GULLS.map(([x, y]) => box(x, y, 0.12, 0.12, 0.22)),
  ...DRIFT.flatMap((pts) => pts.slice(1).map((q, i) => {
    const p = pts[i];
    return [Math.min(p[0], q[0]) - 0.06, Math.max(p[0], q[0]) + 0.06, Math.min(p[1], q[1]) - 0.06, Math.max(p[1], q[1]) + 0.06, 0.1];
  })),
];
const MAX_PUFF = 48; // sand grains in the air at once

// ---------------------------------------------------------------------------------------------
// Geometry. extra = [material, mode, a, b]: mode 0 static, 1 the flag's pennant (a = s, b = t)
const M = {
  TOWEL: 0, CANOPY: 1, POLE: 2, COOLER: 3, LID: 4, DARK: 5, BUCKET: 6, SPADE: 7, SAND: 8, DRIFT: 9,
  CLOTH: 10, STICK: 11, GULL: 12, WING: 13, TIP: 14, BEAK: 15, LEG: 16, EYE: 17, BALL: 18, SOLE: 19, STRAP: 20,
};

function umbrellaParts(UMB) {
  const parts = [];
  const d = UMB.tilt, l = Math.hypot(d[0], d[1], d[2]);
  const D = [d[0] / l, d[1] / l, d[2] / l];
  const base = [UMB.x, UMB.y, -0.2]; // pushed well into the sand
  const top = [base[0] + D[0] * (UMB.len + 0.2), base[1] + D[1] * (UMB.len + 0.2), base[2] + D[2] * (UMB.len + 0.2)];
  parts.push(tag(tubeGeometry([base, top], 0.016, 10), M.POLE));
  // the joint halfway up, and the cap on top
  const mid = [base[0] + D[0] * 0.95, base[1] + D[1] * 0.95, base[2] + D[2] * 0.95];
  parts.push(place(tag(cylinderGeometry(0.022, 0.07, 10), M.DARK), along(mid, D)));
  // the canopy: eight panels, a shallow cone, the scalloped edge sagging between the ribs
  const R0 = UMB.r;
  const g = sheet(64, 10, (a, b) => {
    const ang = a * Math.PI * 2;
    const r = b * R0;
    const between = Math.abs(Math.sin(ang * 4)); // 0 on a rib
    const z = -0.06 * b - 0.2 * b * b - 0.035 * b * b * between;
    const rr = r * (1 - 0.03 * between * b);
    return [Math.cos(ang) * rr, Math.sin(ang) * rr, z];
  }, 1, 1, [0, 0, 1]);
  parts.push(place(tag(g, M.CANOPY), along(top, D)));
  // ribs under it
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    const path = [];
    for (let i = 0; i <= 6; i++) {
      const b = i / 6;
      path.push([Math.cos(a) * b * R0 * 0.98, Math.sin(a) * b * R0 * 0.98, -0.06 * b - 0.2 * b * b - 0.008]);
    }
    parts.push(place(tag(tubeGeometry(path, 0.004, 4), M.DARK), along(top, D)));
  }
  parts.push(place(tag(cylinderGeometry(0.03, 0.03, 10), M.POLE), along(top, D)));
  return parts;
}

function towelParts() {
  const R = rng(88);
  const bumps = Array.from({ length: 6 }, () => [R(), R(), 0.02 + R() * 0.05]);
  const g = sheet(18, 36, (a, b) => {
    let z = 0.004;
    for (const [bx, by, r] of bumps) { const d = Math.hypot((a - bx) * TOWEL.w, (b - by) * TOWEL.l); z += 0.012 * Math.exp(-(d * d) / (r * r)); }
    // the far corner flipped over by the breeze
    const fl = Math.max(0, (a - 0.78) / 0.22) * Math.max(0, (b - 0.86) / 0.14);
    return [(a - 0.5) * TOWEL.w - fl * 0.06, (b - 0.5) * TOWEL.l - fl * 0.05, z + fl * 0.04];
  }, TOWEL.w, TOWEL.l, [0, 0, 1]);
  const parts = [place(tag(g, M.TOWEL), at(TOWEL.x, TOWEL.y, 0, TOWEL.yaw))];
  // a pair of flip-flops kicked off at its foot
  for (const [dx, dy, yaw] of [[-0.12, -0.83, 0.3], [0.04, -0.9, -0.2]]) {
    const sole = roundedBoxGeometry(0.1, 0.27, 0.018, 0.009, 2);
    const m = chain(at(TOWEL.x + dx, TOWEL.y + dy, 0.009, TOWEL.yaw + yaw), scaleXYZ(1, 1, 1));
    parts.push(place(tag(sole, M.SOLE), m));
    // the thong: two straps from the toe post to the sides
    for (const s of [-1, 1]) parts.push(place(tag(tubeGeometry([[0, 0.07, 0.01], [s * 0.025, 0.03, 0.04], [s * 0.048, -0.03, 0.012]], 0.006, 5), M.STRAP), m));
  }
  return parts;
}

function coolerParts() {
  const parts = [];
  const sx = 0.5, sy = 0.32, sz = 0.3;
  parts.push(place(tag(roundedBoxGeometry(sx, sy, sz, 0.035, 3), M.COOLER), at(0, 0, 0.012 + sz / 2)));
  parts.push(place(tag(roundedBoxGeometry(sx - 0.02, sy - 0.02, 0.014, 0.005, 1), M.DARK), at(0, 0, 0.012 + sz + 0.001)));
  parts.push(place(tag(roundedBoxGeometry(0.52, 0.34, 0.06, 0.03, 3), M.LID), at(0, 0, 0.012 + sz + 0.006 + 0.03)));
  // a carrying handle across the lid
  const path = [];
  for (let k = 0; k <= 10; k++) { const a = (k / 10) * Math.PI; path.push([-0.17 * Math.cos(a), 0, 0.012 + sz + 0.07 + 0.035 * Math.sin(a)]); }
  parts.push(tag(tubeGeometry(path, 0.011, 8), M.DARK));
  return parts.map((g) => place(g, at(COOLER.x, COOLER.y, 0, COOLER.yaw)));
}

function bucketParts() {
  const parts = [];
  const prof = [[0, 0.002], [0.075, 0.002], [0.078, 0.008], [0.095, 0.15], [0.104, 0.155], [0.104, 0.165], [0.092, 0.165], [0.085, 0.012], [0, 0.012]];
  parts.push(place(tag(latheGeometry(prof, 28), M.BUCKET), at(BUCKET.x, BUCKET.y, 0)));
  const hp = [];
  for (let k = 0; k <= 12; k++) { const a = (k / 12) * Math.PI; hp.push([BUCKET.x + Math.cos(a) * 0.1, BUCKET.y + 0.02 * Math.sin(a), 0.14 + Math.sin(a) * 0.09 * 0.4]); }
  parts.push(tag(tubeGeometry(hp, 0.004, 5), M.BUCKET));
  // the spade leaning on the bucket
  const D = [0.55, -0.3, 0.78];
  const foot = [BUCKET.x - 0.16, BUCKET.y + 0.08, 0.0];
  parts.push(place(tag(roundedBoxGeometry(0.075, 0.1, 0.01, 0.004, 1), M.SPADE), chain(along([foot[0] + D[0] * 0.05, foot[1] + D[1] * 0.05, 0.04], D), rotX(Math.PI / 2))));
  parts.push(place(tag(cylinderGeometry(0.009, 0.2, 8), M.SPADE), along([foot[0] + D[0] * 0.08, foot[1] + D[1] * 0.08, 0.07], D)));
  return parts;
}

function castleParts() {
  const parts = [];
  const tower = (x, y, s) => {
    const prof = [[0, 0], [0.085 * s, 0], [0.072 * s, 0.13 * s], [0, 0.13 * s]];
    parts.push(place(tag(latheGeometry(prof, 18), M.SAND), at(x, y, 0)));
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + 0.4;
      parts.push(place(tag(roundedBoxGeometry(0.035 * s, 0.035 * s, 0.03 * s, 0.006, 1), M.SAND), at(x + Math.cos(a) * 0.056 * s, y + Math.sin(a) * 0.056 * s, 0.14 * s, a)));
    }
  };
  tower(CASTLE.x, CASTLE.y, 1);
  tower(CASTLE.x + 0.2, CASTLE.y + 0.06, 0.75);
  tower(CASTLE.x - 0.12, CASTLE.y + 0.15, 0.7);
  parts.push(place(tag(roundedBoxGeometry(0.2, 0.05, 0.07, 0.015, 2), M.SAND), at(CASTLE.x + 0.1, CASTLE.y + 0.03, 0.035, 0.29)));
  // the moat's spoil heaped round it
  parts.push(place(tag(latheGeometry([[0, 0.01], [0.2, 0.012], [0.26, 0.0]], 24), M.SAND), chain(at(CASTLE.x + 0.04, CASTLE.y + 0.06, 0), scaleXYZ(1.15, 1, 1))));
  return parts;
}

function driftParts() {
  const parts = [];
  for (const pts of DRIFT) {
    const path = [];
    for (let i = 0; i < pts.length - 1; i++) {
      for (let k = 0; k < 6; k++) {
        const t = k / 6;
        path.push([pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t, 0.04 + 0.01 * Math.sin((i + t) * 3)]);
      }
    }
    const e = pts[pts.length - 1];
    path.push([e[0], e[1], 0.035]);
    parts.push(tag(tubeGeometry(path, 0.045, 10), M.DRIFT));
    // a stub of a branch
    const m = path[Math.floor(path.length / 2)];
    parts.push(tag(tubeGeometry([m, [m[0] + 0.12, m[1] - 0.06, m[2] + 0.05], [m[0] + 0.2, m[1] - 0.07, m[2] + 0.04]], 0.016, 6), M.DRIFT));
  }
  return parts;
}

function ballParts() {
  const prof = [];
  for (let k = 0; k <= 16; k++) { const a = -Math.PI / 2 + (k / 16) * Math.PI; prof.push([Math.cos(a) * BALL.r, Math.sin(a) * BALL.r]); }
  prof[0][0] = 0; prof[16][0] = 0;
  return [place(tag(latheGeometry(prof, 30), M.BALL), chain(at(BALL.x, BALL.y, BALL.r * 0.96), rotX(0.5)))];
}

/** A gull standing, facing +x, feet at the origin, about 0.25 m tall. */
function gullParts() {
  const parts = [];
  const body = latheGeometry([[0, -0.11], [0.03, -0.1], [0.05, -0.06], [0.055, -0.01], [0.05, 0.04], [0.03, 0.08], [0, 0.1]], 14);
  parts.push(place(tag(body, M.GULL), chain(at(0, 0, 0.13), along([0, 0, 0], [1, 0, 0.25]))));
  parts.push(place(tag(latheGeometry([[0, -0.032], [0.026, -0.022], [0.032, 0], [0.026, 0.022], [0, 0.032]], 12), M.GULL), at(0.1, 0, 0.2)));
  parts.push(place(tag(latheGeometry([[0.008, 0], [0.006, 0.025], [0.0, 0.05]], 8), M.BEAK), along([0.125, 0, 0.198], [1, 0, -0.15])));
  for (const s of [-1, 1]) {
    parts.push(place(tag(latheGeometry([[0, 0], [0.004, 0.002], [0.004, 0.006], [0, 0.008]], 6), M.EYE), along([0.118, s * 0.022, 0.21], [0, s, 0])));
    // the folded wing along the side, the black tip past the tail
    const w = latheGeometry([[0, -0.09], [0.02, -0.07], [0.028, 0], [0.02, 0.06], [0, 0.1]], 10);
    parts.push(place(tag(w, M.WING), chain(at(-0.02, s * 0.038, 0.15), along([0, 0, 0], [-1, 0, 0.22]), scaleXYZ(1, 0.55, 1))));
    parts.push(place(tag(latheGeometry([[0, 0], [0.012, 0.01], [0.01, 0.05], [0, 0.07]], 8), M.TIP), along([-0.1, s * 0.03, 0.125], [-1, 0, 0.18])));
    parts.push(tag(tubeGeometry([[0.0, s * 0.02, 0.0], [0.005, s * 0.02, 0.09]], 0.0035, 5), M.LEG));
    parts.push(place(tag(roundedBoxGeometry(0.04, 0.03, 0.004, 0.0015, 1), M.LEG), at(0.012, s * 0.02, 0.002)));
  }
  return parts;
}

function flagParts() {
  const parts = [];
  parts.push(tag(tubeGeometry([[FLAG.x, FLAG.y, -0.1], [FLAG.x, FLAG.y, FLAG.h]], 0.006, 8), M.STICK));
  parts.push(place(tag(latheGeometry([[0, -0.01], [0.006, -0.008], [0.0095, -0.002], [0.0095, 0.004], [0.006, 0.0085], [0, 0.0105]], 12), M.STICK), at(FLAG.x, FLAG.y, FLAG.h + 0.008)));
  const nx = 14, ny = 4;
  const g = sheet(nx, ny, () => [FLAG.x, FLAG.y - 0.008, FLAG.h - FLAG.hoist], 1, 1, [0, 1, 0]);
  g.extra = new Float32Array((nx + 1) * (ny + 1) * 4);
  g.extraSize = 4;
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) g.extra.set([M.CLOTH, 1, i / nx, j / ny - 0.5], (j * (nx + 1) + i) * 4);
  parts.push(g);
  return parts;
}

/** Soft dark patches on the sand under things (multiplied). */
function patchGeometry(UMB) {
  const quads = [];
  const patch = (x, y, rx, ry, yaw, a) => quads.push([x, y, rx, ry, yaw, a]);
  patch(COOLER.x, COOLER.y, 0.32, 0.22, COOLER.yaw, 0.45);
  patch(BUCKET.x, BUCKET.y, 0.12, 0.12, 0, 0.4);
  patch(BALL.x, BALL.y, 0.12, 0.12, 0, 0.55);
  patch(CASTLE.x + 0.05, CASTLE.y + 0.05, 0.22, 0.17, 0, 0.3);
  patch(FLAG.x, FLAG.y, 0.02, 0.02, 0, 0.5);
  patch(UMB.x, UMB.y, 0.05, 0.05, 0, 0.5);
  for (const g of GULLS) patch(g[0], g[1], 0.07, 0.05, g[2], 0.35);
  const nq = quads.length;
  const position = new Float32Array(nq * 12), uv = new Float32Array(nq * 8), extra = new Float32Array(nq * 16), index = new Uint32Array(nq * 6);
  quads.forEach((q, i) => {
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach((c, k) => {
      const v = i * 4 + k;
      position.set([q[0], q[1], 0.003], v * 3);
      uv.set(c, v * 2);
      extra.set([q[2], q[3], q[4], q[5]], v * 4);
    });
    index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3], i * 6);
  });
  return { position, uv, extra, extraSize: 4, index };
}

// ---------------------------------------------------------------------------------------------
// Shaders

const GLSL_FLAG = `
uniform float uTime;
uniform float uWindS;
const vec3 FO = vec3(${FLAG.x}, ${FLAG.y - 0.008}, ${FLAG.h - FLAG.hoist});
const float FL = ${FLAG.L};
const float FH = ${FLAG.H};
// as the yard's pennant (props.js): hangs with no breeze, streams downwind with one
vec3 flagPos(float s, float t) {
  float k = min(1.0, abs(uWindS) * 1.6);
  float dx = mix(-1.0, uWindS >= 0.0 ? 1.0 : -1.0, smoothstep(0.0, 0.3, abs(uWindS)));
  float phi = mix(1.2, 0.1, k);
  float fl = FL * (1.0 - 0.3 * (1.0 - k));
  float cx = fl * s * cos(phi);
  float cz = -fl * s * sin(phi) - FL * 0.12 * s * s * (1.0 - k) * (1.0 - k);
  float rip = sin(s * 9.0 - uTime * (5.0 + 9.0 * k) + t * 2.5) * s;
  float y = rip * FL * (0.03 + 0.11 * k) + sin(s * 13.0 + t * 5.0 + 1.0) * 0.011 * (1.0 - k) * s;
  float width = FH * (1.0 - 0.35 * s);
  return FO + vec3(dx * cx, y, cz + rip * 0.014 * k + t * width);
}`;

const VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec2 aUV;
layout(location=3) in vec4 aEx;
uniform mat4 uVP;
uniform vec3 uOff; // the Far view: everything on the beach stands this much further down it, as the board does
${GLSL_FLAG}
out vec3 vPos; out vec3 vN; out vec2 vUV; out vec4 vEx;
void main() {
  vec3 P = aPos, N = aNrm;
  if (int(aEx.y + 0.5) == 1) {
    float s = aEx.z, t = aEx.w;
    P = flagPos(s, t);
    float sn = clamp(s, 0.03, 0.9);
    N = normalize(cross(flagPos(sn + 0.02, t) - flagPos(sn - 0.02, t), flagPos(sn, t + 0.05) - flagPos(sn, t - 0.05)));
  }
  P += uOff;
  vPos = P; vN = N; vUV = aUV; vEx = aEx;
  gl_Position = uVP * vec4(P, 1.0);
}`;

const FS_DEPTH = `#version 300 es
precision highp float;
out vec4 o;
void main() { o = vec4(1.0); }`;

const FS = (glsl) => `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;
precision highp sampler2DArray;
${glsl}
in vec3 vPos; in vec3 vN; in vec2 vUV; in vec4 vEx;
out vec4 o;
vec3 S(vec3 c) { return pow(c, vec3(2.2)); }
void main() {
  int m = int(vEx.x + 0.5);
  vec3 N = normalize(vN);
  vec3 V = normalize(uKEye - vPos);
  bool twoSided = m == ${M.TOWEL} || m == ${M.CANOPY} || m == ${M.CLOTH};
  bool back = dot(N, V) < 0.0;
  if (twoSided && back) N = -N;
  vec3 alb = vec3(0.5);
  float gloss = 0.3, spec = 0.3;
  vec3 emis = vec3(0.0);
  float low = 1.0 - smoothstep(0.0, 0.05, vPos.z);
  if (m == ${M.TOWEL}) {
    // terry towel: bold stripes across, a fringe at the ends, the loops' fuzz
    float v = vUV.y / ${TOWEL.l.toFixed(3)};
    float band = fract(v * 7.0);
    int bi = int(mod(floor(v * 7.0), 4.0));
    vec3 c = bi == 0 ? S(vec3(0.1, 0.55, 0.6)) : bi == 1 ? S(vec3(0.95, 0.9, 0.78)) : bi == 2 ? S(vec3(0.95, 0.42, 0.3)) : S(vec3(0.95, 0.9, 0.78));
    c = mix(c, S(vec3(0.98, 0.78, 0.2)), (1.0 - smoothstep(0.02, 0.035, abs(band - 0.5) - 0.42)) * float(bi == 1 || bi == 3));
    float fuzz = vnoise(vUV * 700.0) * 0.5 + vnoise(vUV * 240.0) * 0.5;
    alb = c * (0.8 + 0.3 * fuzz);
    alb *= 1.0 - 0.15 * smoothstep(0.96, 1.0, abs(v - 0.5) * 2.0);
    gloss = 0.02; spec = 0.04;
  } else if (m == ${M.CANOPY}) {
    // eight panels, turquoise and white; the sun glows through from above
    float panel = step(0.0, sin(vUV.x * 6.2832 * 4.0));
    alb = mix(S(vec3(0.95, 0.93, 0.86)), S(vec3(0.05, 0.6, 0.66)), panel);
    if (back) { emis = alb * uKCol * 0.07; alb *= 0.6; }
    gloss = 0.15; spec = 0.12;
  } else if (m == ${M.POLE}) {
    alb = S(vec3(0.9, 0.9, 0.88));
    gloss = 0.6; spec = 0.5;
  } else if (m == ${M.COOLER}) {
    alb = S(vec3(0.22, 0.5, 0.78)) * (0.9 + 0.15 * vnoise(vPos.xz * 60.0));
    if (abs(N.z) < 0.5) { float zz = vPos.z / 0.05; N = bumpN(N, vPos, 0.0012 * smoothstep(0.0, 0.5, abs(fract(zz) - 0.5) * 2.0), 1.0); }
    gloss = 0.55; spec = 0.5;
  } else if (m == ${M.LID}) {
    alb = S(vec3(0.9, 0.9, 0.86));
    gloss = 0.55; spec = 0.45;
  } else if (m == ${M.DARK}) {
    alb = S(vec3(0.12, 0.13, 0.15));
    gloss = 0.4; spec = 0.4;
  } else if (m == ${M.BUCKET}) {
    alb = S(vec3(0.85, 0.12, 0.1));
    gloss = 0.75; spec = 0.6;
  } else if (m == ${M.SPADE}) {
    alb = S(vec3(0.98, 0.78, 0.1));
    gloss = 0.7; spec = 0.55;
  } else if (m == ${M.SAND}) {
    // packed damp sand: darker than the beach, grainy, a little crumbled
    alb = S(vec3(0.66, 0.53, 0.38)) * (0.8 + 0.3 * vnoise(vPos.xy * 300.0 + vPos.z * 250.0));
    N = bumpN(N, vPos, vnoise(vPos.xz * 180.0 + vPos.y * 90.0), 0.0012);
    gloss = 0.1; spec = 0.1;
  } else if (m == ${M.DRIFT}) {
    // bleached driftwood: silver grey, deep cracks along the grain
    float gr = vnoise(vec2(vUV.x * 14.0, vUV.y * 40.0));
    float crack = smoothstep(0.08, 0.0, abs(vnoise(vec2(vUV.x * 4.0, vUV.y * 9.0)) - 0.5));
    alb = S(vec3(0.62, 0.58, 0.52)) * (0.75 + 0.35 * gr) * (1.0 - 0.5 * crack);
    gloss = 0.08; spec = 0.08;
  } else if (m == ${M.CLOTH}) {
    // a beach flag: yellow over red
    float t = vEx.w;
    alb = t > 0.0 ? S(vec3(0.98, 0.82, 0.12)) : S(vec3(0.85, 0.12, 0.08));
    alb *= 0.9 + 0.1 * sin(vPos.x * 900.0) * sin(vPos.z * 900.0 + vPos.y * 300.0);
    emis = alb * 0.06;
    gloss = 0.1; spec = 0.12;
  } else if (m == ${M.STICK}) {
    alb = S(vec3(0.55, 0.4, 0.25)) * (0.8 + 0.3 * vnoise(vec2(vPos.z * 40.0, vPos.x * 200.0)));
    gloss = 0.2; spec = 0.15;
  } else if (m == ${M.GULL}) {
    alb = S(vec3(0.93, 0.93, 0.9));
    gloss = 0.1; spec = 0.1;
  } else if (m == ${M.WING}) {
    alb = S(vec3(0.62, 0.64, 0.68));
    gloss = 0.12; spec = 0.12;
  } else if (m == ${M.TIP} || m == ${M.EYE}) {
    alb = S(vec3(0.06, 0.06, 0.07));
    gloss = 0.4; spec = 0.4;
  } else if (m == ${M.BEAK}) {
    alb = S(vec3(0.95, 0.78, 0.2));
    gloss = 0.5; spec = 0.4;
  } else if (m == ${M.LEG}) {
    alb = S(vec3(0.85, 0.6, 0.5));
    gloss = 0.3; spec = 0.2;
  } else if (m == ${M.BALL}) {
    // six gores round a white cap
    int gi = int(floor(vUV.x * 6.0));
    vec3 c = gi == 0 ? S(vec3(0.9, 0.15, 0.12)) : gi == 1 ? S(vec3(0.97, 0.97, 0.94)) : gi == 2 ? S(vec3(0.12, 0.4, 0.85)) : gi == 3 ? S(vec3(0.97, 0.85, 0.15)) : gi == 4 ? S(vec3(0.97, 0.97, 0.94)) : S(vec3(0.15, 0.7, 0.35));
    float cap = smoothstep(0.03, 0.05, min(vUV.y, ${(Math.PI * BALL.r).toFixed(4)} - vUV.y));
    alb = mix(S(vec3(0.97, 0.97, 0.94)), c, cap);
    gloss = 0.85; spec = 0.7;
  } else if (m == ${M.SOLE}) {
    alb = S(vec3(0.95, 0.45, 0.38));
    gloss = 0.2; spec = 0.15;
  } else {
    alb = S(vec3(0.1, 0.16, 0.36));
    gloss = 0.4; spec = 0.3;
  }
  // a dusting of sand low on everything
  alb = mix(alb, S(vec3(0.82, 0.7, 0.52)), 0.35 * low * float(m != ${M.SAND}));
  float sh = keyShadow(vPos, N);
  float ao = contact(vPos, N) * (0.75 + 0.25 * smoothstep(0.0, 0.15, vPos.z));
  vec3 col = shade(vPos, N, alb, gloss, spec, ao, sh) + emis;
  o = finish(col);
}`;

// --- the sand and the sea, one sheet ---
const VS_GROUND = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
uniform mat4 uVP;
out vec3 vPos;
void main() { vPos = aPos; gl_Position = uVP * vec4(aPos, 1.0); }`;

// `sh`: the Far view's shift (geo.shift): the tide line, the shore and the surf stand that much further
// down the beach, as the board does; the thrower's own marks stay at the line.
const FS_GROUND = (glsl, sh = 0) => `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;
precision highp sampler2DArray;
${glsl}
uniform float uTime;
uniform vec4 uSwash;   // the water's edge now (y), how far up this wave came (y), the backwash 0..1, the wave's number
uniform float uPhase;  // waves since the start (time / period)
in vec3 vPos;
out vec4 o;

vec3 S(vec3 c) { return pow(c, vec3(2.2)); }

// a footprint in its own frame (x across, y forward, metres): 1 in the hollow, 0 outside
float foot(vec2 q, float soft) {
  float heel = length((q - vec2(0.0, -0.075)) / vec2(0.034, 0.042));
  float ball = length((q - vec2(0.006, 0.042)) / vec2(0.043, 0.052));
  float toe = length((q - vec2(0.0, 0.105)) / vec2(0.04, 0.018));
  float d = min(min(heel, ball), toe);
  return 1.0 - smoothstep(0.75 - soft, 1.05 + soft, d);
}

// one trail of steps from o along dir, n steps; returns the depth (m, negative) and the rim
float trail(vec2 p, vec2 o, vec2 dir, float n, float seed, float soft) {
  vec2 side = vec2(-dir.y, dir.x);
  float s = dot(p - o, dir);
  float k = floor(s / 0.34 + 0.5);
  if (k < 0.0 || k > n) return 0.0;
  float lr = mod(k, 2.0) < 0.5 ? -1.0 : 1.0;
  vec2 c = o + dir * (k * 0.34) + side * lr * (0.085 + 0.02 * (hash12(vec2(k, seed)) - 0.5));
  float yaw = (hash12(vec2(seed, k)) - 0.5) * 0.4 + lr * 0.12;
  vec2 d = p - c;
  vec2 fwd = vec2(cos(yaw) * dir.x - sin(yaw) * dir.y, sin(yaw) * dir.x + cos(yaw) * dir.y);
  vec2 q = vec2(dot(d, vec2(-fwd.y, fwd.x)) * lr, dot(d, fwd));
  if (abs(q.y) > 0.16 || abs(q.x) > 0.08) return 0.0;
  float f = foot(q, soft);
  float r = length(q / vec2(0.06, 0.14));
  float rim = smoothstep(0.75, 1.0, r) * (1.0 - smoothstep(1.0, 1.35, r));
  return -0.006 * f + 0.001 * rim;
}

float edgeY(float x) {
  return uSwash.x + 0.1 * (vnoise(vec2(x * 1.3, uSwash.w * 7.3)) - 0.5) + 0.03 * sin(x * 3.1 + uSwash.w * 2.0);
}
float reachY(float x) {
  return uSwash.y + 0.1 * (vnoise(vec2(x * 1.3, uSwash.w * 7.3)) - 0.5) + 0.03 * sin(x * 3.1 + uSwash.w * 2.0);
}

void main() {
  vec2 p = vPos.xy;
  vec3 V = normalize(uKEye - vPos);
  float fw = length(fwidth(p));
  float ey = edgeY(p.x);
  float ry = reachY(p.x);
  // ---- the sand ----
  // where it is wet: dry up the beach, damp past the tide line, wet where the swash runs
  float damp = smoothstep(${(WRACK + sh - 0.05).toFixed(3)}, ${(WRACK + sh + 0.35).toFixed(3)}, p.y + 0.06 * (vnoise(p * 3.0) - 0.5));
  float wet = smoothstep(${(SHORE + sh - 0.75).toFixed(3)}, ${(SHORE + sh - 0.45).toFixed(3)}, p.y + 0.05 * (vnoise(p * 4.0) - 0.5));
  // the sheen left as the water slides back, drying into the sand
  float sheen = step(ey, p.y) * 0.0 + (1.0 - step(ey, p.y)) * smoothstep(ry - 0.03, ry + 0.02, p.y) * (1.0 - 0.6 * uSwash.z);
  vec3 dry = S(vec3(0.86, 0.75, 0.58));
  vec3 dampC = S(vec3(0.7, 0.58, 0.42));
  vec3 wetC = S(vec3(0.5, 0.4, 0.29));
  float big = fbm(p * 0.7);
  float mid = vnoise(p * 6.0);
  vec3 alb = mix(dry, dampC, damp);
  alb = mix(alb, wetC, max(wet, sheen * 0.7));
  alb *= 0.9 + 0.16 * big + 0.06 * (mid - 0.5);
  // grains: a fine speckle of darker and paler ones, fading before it shimmers
  float gfade = 1.0 - smoothstep(0.004, 0.012, fw);
  float gr = hash12(floor(p * 1200.0));
  alb *= 1.0 + gfade * (0.12 * (gr - 0.5) + 0.25 * step(0.985, gr) * -1.0);
  // the height: wind ripples on the dry sand, footprints, the line drawn for the foul
  float h = 0.0;
  {
    vec2 rd = normalize(vec2(0.3, 1.0));
    float ph = dot(p, rd) / 0.08 + fbm(p * 1.3 + 4.0) * 5.0;
    float r = pow(0.5 + 0.5 * sin(ph * 6.2832), 1.6);
    float amp = 0.0035 * smoothstep(0.3, 0.6, fbm(p * 0.45 + 2.0)) * (1.0 - damp);
    amp *= 1.0 - smoothstep(0.15, 0.6, fwidth(ph));
    // trampled behind the line and in front of the board
    float tramp = exp(-pow(p.x / 0.6, 2.0) - pow((p.y + 0.3) / 0.45, 2.0)) + 0.7 * exp(-pow(p.x / 0.35, 2.0) - pow((p.y - ${(0.35 + sh).toFixed(2)}) / 0.25, 2.0));
    amp *= 1.0 - clamp(tramp, 0.0, 1.0);
    h += amp * r;
    float soft = mix(0.35, 0.05, damp);
    float fp = 0.0;
    fp += trail(p, vec2(-1.7, -3.2), normalize(vec2(0.12, 1.0)), 19.0, 1.0, soft);
    fp += trail(p, vec2(2.6, 3.3), normalize(vec2(-0.18, -1.0)), 22.0, 2.0, soft);
    fp += trail(p, vec2(-5.0, 2.55), normalize(vec2(1.0, 0.04)), 30.0, 3.0, 0.05);
    fp += trail(p, vec2(0.75, -2.5), normalize(vec2(0.25, 1.0)), 6.0, 4.0, soft);
    // the thrower's own prints, many, overlapping
    vec2 cell = floor(p / 0.16);
    for (int j = 0; j < 4; j++) {
      vec2 cc = cell + vec2(float(j % 2), float(j / 2)) - 0.5;
      vec2 c = (cc + vec2(hash12(cc + 1.3), hash12(cc + 7.1))) * 0.16;
      float inZone = exp(-pow(c.x / 0.45, 2.0) - pow((c.y + 0.35) / 0.32, 2.0));
      if (hash12(cc + 4.4) > inZone * 0.6) continue;
      float a = (hash12(cc + 9.9) - 0.5) * 1.2;
      vec2 d = p - c;
      vec2 q = vec2(cos(a) * d.x - sin(a) * d.y, sin(a) * d.x + cos(a) * d.y);
      fp += -0.005 * foot(q, 0.25);
    }
    h += fp;
    // the line, scratched across with a heel
    float ends = smoothstep(0.85, 0.75, abs(p.x) + 0.04 * vnoise(vec2(p.y * 40.0, 5.0)));
    float ly = p.y - 0.006 * sin(p.x * 4.0) - 0.004 * (vnoise(vec2(p.x * 12.0, 1.0)) - 0.5);
    float groove = exp(-pow(ly / 0.011, 2.0)) * ends;
    float lips = exp(-pow((abs(ly) - 0.024) / 0.009, 2.0)) * ends;
    h += -0.006 * groove + 0.0022 * lips;
    alb *= 1.0 - 0.18 * groove;
    // the swash smooths everything it covers
    h *= 1.0 - max(wet, sheen) * 0.85;
  }
  // the tide line: seaweed and broken shells; shells scattered over the dry sand
  {
    float wy = ${(WRACK + sh).toFixed(3)} + 0.08 * sin(p.x * 1.3) + 0.05 * vnoise(vec2(p.x * 2.0, 3.0));
    float band = exp(-pow((p.y - wy) / 0.07, 2.0));
    float weed = smoothstep(0.55, 0.62, fbm(p * 22.0)) * band;
    weed *= 1.0 - smoothstep(0.004, 0.02, fw);
    alb = mix(alb, S(vec3(0.22, 0.2, 0.1)) * (0.7 + 0.5 * vnoise(p * 90.0)), weed * 0.9);
    h += weed * 0.003;
    vec2 cell = floor(p / 0.22);
    float hs = hash12(cell + 0.7);
    float dens = 0.05 + 0.4 * band;
    if (hs < dens) {
      vec2 c = (cell + 0.2 + 0.6 * vec2(hash12(cell + 3.3), hash12(cell + 5.5))) * 0.22;
      float a = hash12(cell + 8.8) * 6.2832;
      vec2 d = p - c;
      vec2 q = vec2(cos(a) * d.x - sin(a) * d.y, sin(a) * d.x + cos(a) * d.y);
      float sz = 0.009 + 0.008 * hash12(cell + 2.2);
      // a scallop: a fan with ribs
      float rr = length(q) / sz;
      float ang = atan(q.y, q.x);
      float fan = (1.0 - smoothstep(0.85, 1.0, rr)) * step(-0.2, q.y / sz + 0.3) * step(abs(ang - 1.57), 1.2);
      float ribs = 0.85 + 0.15 * sin(ang * 18.0);
      vec3 sc = mix(S(vec3(0.95, 0.88, 0.82)), S(vec3(0.92, 0.66, 0.6)), hash12(cell + 1.1));
      alb = mix(alb, sc * ribs, fan * (1.0 - smoothstep(0.004, 0.015, fw)));
      h += fan * 0.0025;
    }
  }
  vec3 N = bumpN(vec3(0.0, 0.0, 1.0), vPos, h, 1.0);
  float under = underBoard(vPos);
  float sh = keyShadow(vPos, vec3(0.0, 0.0, 1.0));
  float ao = contact(vPos, vec3(0.0, 0.0, 1.0)) * mix(1.0, 0.1, under);
  float wetAll = max(wet, sheen);
  vec3 col = shade(vPos, N, alb, 0.05 + 0.55 * wetAll, 0.04 + 0.55 * wetAll, ao, sh * mix(1.0, 0.15, under));
  col += vec3(1.6, 0.12, 0.06) * uFoul * (exp(-pow((p.y - 0.006 * sin(p.x * 4.0)) / 0.014, 2.0)) * smoothstep(0.85, 0.75, abs(p.x))) * 0.6;
  col += holeGlowAt(p);

  // ---- the water: the swash's thin sheet, then the sea ----
  if (p.y > ey) {
    float dist = p.y - ey;
    float depth = dist * 0.05 + 0.004;
    float deep = 1.0 - exp(-depth * 9.0);
    // the surface: small waves running in, bigger out at sea
    float t = uTime;
    vec2 q = p;
    float a1 = 0.6 * smoothstep(0.0, 3.0, dist) + 0.15;
    vec2 g = vec2(0.0);
    g += vec2(0.0, 1.0) * cos(q.y * 3.1 + t * 1.9 + 0.6 * sin(q.x * 0.7)) * 0.05 * a1;
    g += vec2(0.35, 0.94) * cos(dot(q, vec2(0.35, 0.94)) * 7.3 + t * 2.7) * 0.03 * a1;
    g += vec2(-0.5, 0.86) * cos(dot(q, vec2(-0.5, 0.86)) * 13.0 + t * 3.6) * 0.02;
    g += (vec2(vnoise(q * 5.0 + vec2(0.0, t * 0.8)), vnoise(q * 5.0 + vec2(9.0, t * 0.8))) - 0.5) * 0.05;
    g += vec2(0.2, 0.98) * cos(dot(q, vec2(0.2, 0.98)) * 23.0 + t * 4.4 + 2.0 * vnoise(q * 2.0)) * 0.012;
    g /= 1.0 + 0.08 * dist; // far off the small waves blur into a sheen
    vec3 Nw = normalize(vec3(-g, 1.0));
    vec3 R = reflect(-V, Nw);
    R.z = max(R.z, 0.04); // a wave never shows the sand behind it in its face
    R = normalize(R);
    float nv = max(dot(Nw, V), 0.0);
    float fres = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
    vec3 sky = envSky(R);
    float glint = pow(max(dot(R, uKDir), 0.0), 900.0) * 60.0 + pow(max(dot(R, uKDir), 0.0), 60.0) * 0.6;
    vec3 shallow = S(vec3(0.32, 0.62, 0.56));
    vec3 deepC = S(vec3(0.05, 0.22, 0.28));
    vec3 body = mix(shallow, deepC, deep) * (uKSky * 1.6 + uKCol * 0.25 * max(uKDir.z, 0.0));
    // the sand seen through the thin sheet
    float clear = exp(-depth * 40.0);
    vec3 below = col * mix(vec3(1.0), vec3(0.75, 0.9, 0.88), 1.0 - clear);
    vec3 wcol = mix(body, below, clear);
    wcol = mix(wcol, sky, fres) + uKCol * glint * sh;
    // foam: a bubbly band at the leading edge, lace in the sheet behind it
    float bub = vnoise(p * vec2(40.0, 55.0) + vec2(0.0, uSwash.w * 3.0));
    float lead = (1.0 - smoothstep(0.0, 0.05 + 0.04 * bub, dist)) * smoothstep(0.25, 0.55, bub + 0.25);
    float lace = 1.0 - smoothstep(0.0, 0.035, abs(vnoise(p * vec2(14.0, 20.0) + vec2(uSwash.w * 1.7, t * 0.05)) - 0.5));
    lace *= smoothstep(0.03, 0.15, dist) * (1.0 - smoothstep(0.3, 1.1, dist)) * (0.35 + 0.3 * (1.0 - uSwash.z));
    lace *= 1.0 - smoothstep(0.01, 0.03, fw);
    // the breakers: a wave breaking out at sea every period, its whitewater rolling in to the shore
    float br = 0.0;
    for (int k = 0; k < 2; k++) {
      float f = fract(uPhase + float(k) * 0.5);
      float by = ${(SHORE + sh).toFixed(2)} + 0.3 + (1.0 - f) * 6.5 + 0.25 * sin(p.x * 0.5 + float(k) * 2.0);
      float on = smoothstep(6.6, 5.6, by - ${(SHORE + sh).toFixed(2)}) * (1.0 - smoothstep(0.85, 1.0, f));
      float crest = exp(-pow((p.y - by) / 0.12, 2.0));
      float trailF = smoothstep(by, by + 0.15, p.y) * (1.0 - smoothstep(by + 0.2, by + 1.6, p.y));
      float n = vnoise(p * vec2(2.2, 12.0) + vec2(float(k) * 5.0, f * 3.0)) * 0.6 + vnoise(p * vec2(9.0, 30.0) + float(k)) * 0.4;
      br = max(br, on * (crest * smoothstep(0.2, 0.5, n + 0.2) + trailF * smoothstep(0.55, 0.7, n) * 0.7));
      // the swell's dark face before it breaks
      wcol *= 1.0 - 0.18 * exp(-pow((p.y - by + 0.2) / 0.3, 2.0)) * smoothstep(7.5, 6.0, by - ${(SHORE + sh).toFixed(2)});
    }
    float foam = max(max(lead, lace * 0.55), br);
    vec3 foamC = vec3(0.92, 0.92, 0.9) * (uKSky * 1.6 + uKCol * sh * max(uKDir.z, 0.0) * 1.1);
    wcol = mix(wcol, foamC, foam);
    // the sheet's thin edge blends into the sand
    float sheet = smoothstep(0.0, 0.012, dist);
    col = mix(col, wcol, sheet);
  }
  o = finish(col);
}`;

// --- the effects: dark patches (multiplied), and the puffs of sand (blended) ---
const VS_PATCH = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=2) in vec2 aUV;
layout(location=3) in vec4 aEx;
uniform mat4 uVP;
uniform vec3 uOff;
out vec2 vC; out float vA;
void main() {
  float cs = cos(aEx.z), sn = sin(aEx.z);
  vec2 q = aUV * aEx.xy;
  vec3 p = aPos + vec3(q.x * cs - q.y * sn, q.x * sn + q.y * cs, 0.0) + uOff;
  vC = aUV; vA = aEx.w;
  gl_Position = uVP * vec4(p, 1.0);
}`;
const FS_PATCH = `#version 300 es
precision highp float;
in vec2 vC; in float vA;
out vec4 o;
void main() {
  float r2 = dot(vC, vC);
  if (r2 >= 1.0) discard;
  float a = 1.0 - r2;
  o = vec4(0.0, 0.0, 0.0, a * a * vA);
}`;
const VS_PUFF = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=2) in vec2 aUV;
layout(location=3) in vec2 aEx;   // size (m), alpha
uniform mat4 uVP;
uniform vec3 uEye;
out vec2 vC; out float vA;
void main() {
  vec3 te = normalize(uEye - aPos);
  vec3 r = normalize(cross(vec3(0.0, 0.0, 1.0), te));
  vec3 u = cross(te, r);
  vec3 p = aPos + (r * aUV.x + u * aUV.y) * aEx.x;
  vC = aUV; vA = aEx.y;
  gl_Position = uVP * vec4(p, 1.0);
}`;
const FS_PUFF = `#version 300 es
precision highp float;
uniform vec3 uCol;
in vec2 vC; in float vA;
out vec4 o;
void main() {
  float r2 = dot(vC, vC);
  if (r2 >= 1.0) discard;
  float a = (1.0 - r2);
  o = vec4(uCol, a * vA);
}`;

// ---------------------------------------------------------------------------------------------

/**
 * @param {object} kit gl/kit.js kit
 * @param {object} geo yardGeometry(tuning)
 * @param {{ glsl: string }} o the view's lighting GLSL (with GROUND_KIT)
 */
export function createBeach(kit, geo, o) {
  const gl = kit.gl;
  const off = geo && geo.shift ? geo.shift : 0; // the Far view: the beach moves down with the board

  const solid = [
    ...umbrellaParts(off ? UMB_FAR : UMB), ...coolerParts(), ...bucketParts(), ...castleParts(), ...driftParts(), ...ballParts(), ...flagParts(),
  ];
  for (const [x, y, yaw] of GULLS) for (const g of gullParts()) solid.push(place(g, at(x, y, 0, yaw)));
  const nCast = indexCount(solid);
  const flat = [...towelParts()];
  const merged = mergeGeometry([...solid, ...flat]);
  const mesh = kit.mesh({ position: merged.position, normal: merged.normal, uv: merged.uv, extra: merged.extra, extraSize: 4, index: merged.index });
  const pg = patchGeometry(off ? UMB_FAR : UMB);
  const patches = kit.mesh({ position: pg.position, uv: pg.uv, extra: pg.extra, extraSize: 4, index: pg.index });
  // the Far view sees out to the horizon: the sea goes on much further
  const ground = kit.mesh({ position: off ? new Float32Array([-300, -16, 0, 300, -16, 0, -300, 390, 0, 300, 390, 0]) : new Float32Array([-30, -16, 0, 30, -16, 0, -30, 40, 0, 30, 40, 0]), index: new Uint16Array([0, 1, 2, 2, 1, 3]) });

  // the puffs: MAX_PUFF billboards, rewritten while any is in the air
  const puffPos = new Float32Array(MAX_PUFF * 12);
  const puffEx = new Float32Array(MAX_PUFF * 8);
  const puffUV = new Float32Array(MAX_PUFF * 8);
  const puffIdx = new Uint16Array(MAX_PUFF * 6);
  for (let i = 0; i < MAX_PUFF; i++) {
    puffUV.set([-1, -1, 1, -1, -1, 1, 1, 1], i * 8);
    puffIdx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3], i * 6);
  }
  const puffMesh = kit.mesh({ position: puffPos, uv: puffUV, extra: puffEx, extraSize: 2, index: puffIdx, dynamic: ['position', 'extra'] });
  const grains = Array.from({ length: MAX_PUFF }, () => ({ live: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 1, size: 0.004, dust: false }));
  let nLive = 0;

  const pDepth = kit.program(VS, FS_DEPTH);
  const pColour = kit.program(VS, FS(o.glsl));
  const pGround = kit.program(VS_GROUND, FS_GROUND(o.glsl, off));
  const pPatch = kit.program(VS_PATCH, FS_PATCH);
  const pPuff = kit.program(VS_PUFF, FS_PUFF);

  // ---- motion: the breeze on the flag, the surf, the puffs ----
  let windS = 0, last = NaN, time = 0, drawnWind = NaN;
  const swash = new Float32Array([SHORE + off, SHORE + off - 0.5, 0, 0]);
  let phase = 0;
  const tick = throttle(20);
  const tickPuff = throttle(60);
  const seen = new Map(); // bag id -> { st, z, t } (to see a bag come down on the sand)
  const R = rng(31337);

  function waveReach(n) {
    const h = Math.sin(n * 12.9898 + 4.1) * 43758.5453;
    return 0.42 + 0.3 * (h - Math.floor(h));
  }
  function setSwash(t) {
    const w = t / PERIOD;
    const n = Math.floor(w);
    const f = w - n;
    const reach = waveReach(n);
    const up = 0.3;
    let e;
    let back = 0;
    if (f < up) { const u = f / up; e = 1 - (1 - u) * (1 - u); }
    else { const u = (f - up) / (1 - up); back = u; e = 1 - u * u * (3 - 2 * u); }
    swash[0] = SHORE + off - reach * e;
    swash[1] = SHORE + off - reach;
    swash[2] = back;
    swash[3] = n % 97;
    phase = w;
  }
  setSwash(0);

  function spawn(x, y, speed) {
    const n = Math.round(10 + 22 * speed);
    for (let k = 0, made = 0; k < MAX_PUFF && made < n; k++) {
      const g = grains[k];
      if (g.live) continue;
      made++;
      const a = R() * Math.PI * 2;
      const out = (0.25 + 0.9 * R()) * (0.4 + speed);
      g.live = true;
      g.dust = made <= 5;
      g.x = x + Math.cos(a) * 0.05;
      g.y = y + Math.sin(a) * 0.05;
      g.z = 0.01;
      g.vx = Math.cos(a) * out * (g.dust ? 0.3 : 1);
      g.vy = Math.sin(a) * out * (g.dust ? 0.3 : 1);
      g.vz = (0.5 + 1.1 * R()) * (0.35 + speed) * (g.dust ? 0.25 : 1);
      g.age = 0;
      g.life = g.dust ? 0.8 + 0.3 * R() : 0.35 + 0.35 * R();
      g.size = g.dust ? 0.06 + 0.05 * speed : 0.0025 + 0.003 * R();
    }
  }

  function watchBags(model, timeS, reduced) {
    const bags = model.bags || [];
    for (const b of bags) {
      const p = b.p;
      if (!p || p.length < 3) continue;
      let x = 0, y = 0, z = 0;
      const n = p.length / 3;
      for (let i = 0; i < n; i++) { x += p[i * 3]; y += p[i * 3 + 1]; z += p[i * 3 + 2]; }
      x /= n; y /= n; z /= n;
      const prev = seen.get(b.id);
      if (prev && prev.st === 1 && b.st !== 1 && b.st !== 4) {
        // it came down: on the sand (not the deck) if it is low and off the board
        const onBoard = x > geo.boardX0 - 0.02 && x < geo.boardX1 + 0.02 && y > geo.boardY0 - 0.02 && y < geo.boardY1 + 0.02;
        const dt = Math.max(1 / 120, timeS - prev.t);
        const vz = Math.max(0, (prev.z - z) / dt);
        if (!onBoard && z < 0.08 && !reduced) spawn(x, y, Math.min(1, vz / 4));
      }
      if (prev) { prev.st = b.st; prev.z = z; prev.t = timeS; } else seen.set(b.id, { st: b.st, z, t: timeS });
    }
    if (seen.size > 64) seen.clear();
  }

  function stepPuffs(dt) {
    nLive = 0;
    for (let i = 0; i < MAX_PUFF; i++) {
      const g = grains[i];
      if (g.live) {
        g.age += dt;
        if (g.age >= g.life) g.live = false;
        else {
          g.vz -= (g.dust ? 0.6 : 9.8) * dt;
          const drag = g.dust ? Math.exp(-dt * 3) : 1;
          g.vx *= drag; g.vy *= drag;
          g.x += g.vx * dt; g.y += g.vy * dt; g.z += g.vz * dt;
          if (g.z < 0.002) { g.z = 0.002; g.vz = 0; g.vx *= 0.5; g.vy *= 0.5; }
        }
      }
      const k = g.live ? nLive++ : -1;
      if (k < 0) continue;
      const fade = g.dust ? 0.34 * (1 - g.age / g.life) * Math.min(1, g.age * 10) : 1 - Math.pow(g.age / g.life, 3);
      const size = g.dust ? g.size * (0.6 + 1.2 * (g.age / g.life)) : g.size;
      for (let c = 0; c < 4; c++) {
        puffPos.set([g.x, g.y, g.z], k * 12 + c * 3);
        puffEx.set([size, fade], k * 8 + c * 2);
      }
    }
    if (nLive) {
      puffMesh.update('position', puffPos, nLive * 4);
      puffMesh.update('extra', puffEx, nLive * 4);
    }
  }

  const api = {
    clear: [0.8, 0.68, 0.6],
    shadowBox: [-2.6, 2.6, -1.3, 3.6, 1.7],
    lights: [],
    update(model, timeS) {
      const target = Math.max(-1, Math.min(1, (model.wind || 0) / 0.5));
      const reduced = !!model.reducedMotion;
      const dtRaw = Number.isNaN(last) ? 1 : timeS - last;
      const dt = Math.max(0, Math.min(0.1, dtRaw));
      last = timeS;
      windS += (target - windS) * (reduced || dtRaw >= 1 ? 1 : 1 - Math.exp(-dt * 2.2));
      if (Math.abs(target - windS) < 0.004) windS = target;
      time = reduced ? 0 : timeS;
      watchBags(model, timeS, reduced);
      const hadPuffs = nLive > 0;
      stepPuffs(dt);
      const changed = windS !== drawnWind;
      drawnWind = windS;
      if (nLive > 0 || hadPuffs) { if (tickPuff.due(timeS) || nLive === 0) { setSwash(time); return true; } }
      if (changed) { setSwash(time); return true; }
      if (reduced) return false;
      // the surf never stops: about 20 pictures a second is plenty for water
      if (tick.due(timeS)) { setSwash(time); return true; }
      return false;
    },
    drawGround(u, model) {
      const p = pGround;
      p.use();
      u.bindLighting(p);
      u.bindGround(p, model);
      gl.uniformMatrix4fv(p.u.uVP, false, u.viewProj);
      gl.uniform1f(p.u.uTime, time);
      gl.uniform4fv(p.u.uSwash, swash);
      gl.uniform1f(p.u.uPhase, phase);
      ground.draw();
    },
    draw(pass, u, model) {
      void model;
      if (pass === 'shadow') {
        pDepth.use();
        gl.uniformMatrix4fv(pDepth.u.uVP, false, u.viewProj);
        gl.uniform1f(pDepth.u.uTime, time);
        gl.uniform1f(pDepth.u.uWindS, windS);
        gl.uniform3f(pDepth.u.uOff, 0, off, 0);
        mesh.draw(gl.TRIANGLES, nCast, 0);
        return;
      }
      const p = pColour;
      p.use();
      u.bindLighting(p);
      gl.uniformMatrix4fv(p.u.uVP, false, u.viewProj);
      gl.uniform1f(p.u.uTime, time);
      gl.uniform1f(p.u.uWindS, windS);
      gl.uniform3f(p.u.uOff, 0, off, 0);
      mesh.draw();
      gl.enable(gl.BLEND);
      gl.depthMask(false);
      pPatch.use();
      gl.uniformMatrix4fv(pPatch.u.uVP, false, u.viewProj);
      gl.uniform3f(pPatch.u.uOff, 0, off, 0);
      gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
      patches.draw();
      if (nLive) {
        pPuff.use();
        gl.uniformMatrix4fv(pPuff.u.uVP, false, u.viewProj);
        gl.uniform3f(pPuff.u.uEye, u.eye[0], u.eye[1], u.eye[2]);
        gl.uniform3f(pPuff.u.uCol, 0.86, 0.74, 0.58);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        puffMesh.draw(gl.TRIANGLES, nLive * 6, 0);
      }
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(null);
    },
    dispose() {
      for (const x of [mesh, patches, ground, puffMesh, pDepth, pColour, pGround, pPatch, pPuff]) x.dispose();
      seen.clear();
    },
  };
  return api;
}
