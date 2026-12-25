// Cornhole: the 3D view. A backyard at dusk in hand-written WebGL2: an evening lawn, a painted
// plywood board with a real hole, soft cloth bags of corn from the sim's particles, one soft
// shadow map from the low sun behind the thrower, a cool sky fill and the warm pools of the
// string lights. See docs/rec-room/CONTRACT-cornhole.md section 9.2.
//
//   const view = createView({ canvas, tuning, look });
//   view.resize(cw, ch, dpr);  view.setScene(geo, cam, zone);  view.setLook(i);
//   view.draw(model, now);     view.pick(model, sx, sy);       view.dispose();
//
// The view keeps no game state: everything it draws comes in `model` each frame. Nothing is
// allocated per frame. When nothing has changed since the last frame it does not draw (the canvas
// keeps the last picture).

import { createKit, mat4 } from '../../gl/kit.js';
import { rng, canvas2d } from '../../gl/kit.js';
import { pictureMatrix, screenMatrix, mul4, project, unproject, scaleAt, handZone } from './camera.js';
import { BAG_STYLES, LOOKS, LOOK_PLACE, bagStyles } from './tuning.js';
import { createBagMesher, poseBag, paintCloth } from './bagmesh.js';
import { boardGeometry, paintDeck, paintGlow, frameFinish, frameGlow, deckFrame, BOARD_GLSL, ROUND_OVER } from './board.js';
import { createProps } from './props.js';
import { GRASS, SCHEMES, UV_BAG, lin, PLACE_LIGHT, placeId } from './theme.js';
import { createArcade } from './arcade.js';
import { createBeach } from './beach.js';
import { createBackdrop } from './backdrop.js';

const MAX_BAGS = 24; // sim bags (8) + rack (4) + the other pile (4) + held + dropped, with room
const MAX_LIGHTS = 8;
const GRASS_TILE = 0.3; // metres per repeat of the painted lawn

// ---------------------------------------------------------------------------------------------
// GLSL

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;
precision highp sampler2DArray;
`;

const NOISE = `
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s / 0.9375; }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

// The yard's light. Shared with props.js through u.glsl.
const LIGHTING = `
uniform vec3 uKEye;
uniform vec3 uKDir;
uniform vec3 uKCol;
uniform vec3 uKSky;
uniform vec3 uKGround;
uniform vec3 uKFillDir;
uniform vec3 uKFillCol;
uniform float uKExposure;
uniform vec3 uEnvZenith;
uniform vec3 uEnvHorizon;
uniform vec3 uEnvSun;
uniform mat4 uShVP;
uniform sampler2DShadow uShMap;
uniform float uShTexel;   // one texel, in the map's 0..1
uniform float uShSoft;    // the blur radius, texels
uniform vec4 uLPos[${MAX_LIGHTS}];
uniform vec3 uLCol[${MAX_LIGHTS}];
uniform int uLNum;
uniform vec4 uBlob[${MAX_BAGS}]; // bags: centre xyz, radius
uniform int uBlNum;
uniform vec4 uKPool;      // the key as a pool of light: centre x, y, radius (0: everywhere), level outside

float keyPool(vec3 P) {
  if (uKPool.z <= 0.0) return 1.0;
  return mix(uKPool.w, 1.0, 1.0 - smoothstep(uKPool.z * 0.45, uKPool.z, length(P.xy - uKPool.xy)));
}

const vec2 VOGEL[12] = vec2[12](
  vec2(0.204, 0.0), vec2(-0.262, 0.239), vec2(0.04, -0.454), vec2(0.306, 0.406),
  vec2(-0.577, -0.1), vec2(0.553, -0.37), vec2(-0.248, 0.654), vec2(-0.293, -0.645),
  vec2(0.719, 0.277), vec2(-0.753, 0.336), vec2(0.354, -0.759), vec2(0.092, 0.861));

// The lit fraction of the key light at P (soft: rotated Vogel taps through the hardware compare).
float keyShadow(vec3 P, vec3 N) {
  float ndl = dot(N, uKDir);
  vec3 q = P + N * (0.0015 + 0.004 * (1.0 - clamp(ndl, 0.0, 1.0)));
  vec4 lc = uShVP * vec4(q, 1.0);
  vec3 sc = lc.xyz * 0.5 + 0.5;
  if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0) return keyPool(P);
  float a = ign(gl_FragCoord.xy) * 6.2831853;
  mat2 rot = mat2(cos(a), sin(a), -sin(a), cos(a));
  float r = uShSoft * uShTexel;
  float s = 0.0;
  for (int i = 0; i < 12; i++) s += texture(uShMap, vec3(sc.xy + rot * VOGEL[i] * r, sc.z - 0.0004));
  return s / 12.0 * keyPool(P);
}

// The bags' own darkness on what they lie on and fly over: a tight contact shadow, and a soft
// patch of sky taken away straight under a bag in the air, wider and fainter the higher it is.
float contact(vec3 P, vec3 N) {
  float occ = 0.0;
  for (int i = 0; i < ${MAX_BAGS}; i++) {
    if (i >= uBlNum) break;
    vec4 b = uBlob[i];
    vec3 d = b.xyz - P;
    float h = max(dot(d, N), 0.0);
    vec3 dd = d; dd.z *= 1.9;
    float l2 = dot(dd, dd);
    occ += clamp(dot(N, d) * inversesqrt(l2), 0.0, 1.0) * min(1.0, b.w * b.w / l2) * 1.25;
    vec3 side = d - N * dot(d, N);
    float sig = 0.06 + 0.3 * h;
    occ += exp(-dot(side, side) / (sig * sig)) * 0.42 / (1.0 + 4.0 * h);
  }
  return clamp(1.0 - occ, 0.0, 1.0);
}

vec3 envSky(vec3 r) {
  float up = clamp(r.z, 0.0, 1.0);
  vec3 c = mix(uEnvHorizon, uEnvZenith, pow(up, 0.55));
  vec2 sd = normalize(uKDir.xy);
  float toward = max(dot(normalize(r.xy + vec2(1e-4)), sd), 0.0);
  c += uEnvSun * pow(toward, 5.0) * pow(1.0 - up, 4.0);
  return r.z < 0.0 ? uKGround * 0.7 : c;
}

vec3 bulbs(vec3 P, vec3 N, vec3 V, vec3 albedo, float gloss, float specK) {
  vec3 sum = vec3(0.0);
  float sp = mix(16.0, 400.0, gloss);
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    if (i >= uLNum) break;
    vec3 d = uLPos[i].xyz - P;
    float l2 = dot(d, d);
    vec3 L = d * inversesqrt(l2);
    float ndl = max(dot(N, L), 0.0);
    vec3 H = normalize(L + V);
    float s = pow(max(dot(N, H), 0.0), sp) * specK * (sp + 8.0) / 400.0;
    sum += uLCol[i] / (l2 + 0.04) * (albedo * ndl + s * ndl);
  }
  return sum;
}

// Everything but the emissive: key (with its shadow sh), sky and fill (with ao), the bulbs, a
// highlight and the sky in a gloss.
vec3 shade(vec3 P, vec3 N, vec3 albedo, float gloss, float specK, float ao, float sh) {
  vec3 V = normalize(uKEye - P);
  vec3 L = uKDir;
  float ndl = max(dot(N, L), 0.0);
  vec3 col = albedo * uKCol * ndl * sh;
  vec3 hemi = mix(uKGround, uKSky, N.z * 0.5 + 0.5);
  col += albedo * (hemi + uKFillCol * max(dot(N, uKFillDir), 0.0)) * ao;
  vec3 H = normalize(L + V);
  float sp = mix(10.0, 140.0, gloss);
  col += uKCol * sh * ndl * pow(max(dot(N, H), 0.0), sp) * specK * (sp + 8.0) / 60.0;
  float nv = max(dot(N, V), 0.0);
  float fres = 0.04 + 0.96 * pow(1.0 - nv, 5.0);
  col += envSky(reflect(-V, N)) * fres * specK * mix(0.25, 1.0, gloss) * ao;
  col += bulbs(P, N, V, albedo, gloss, specK) * (0.25 + 0.75 * ao);
  return col;
}

vec4 finish(vec3 c) {
  c *= uKExposure;
  vec3 t = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
  // a touch of grain so the dark lawn does not band
  t += (ign(gl_FragCoord.xy + 7.0) - 0.5) / 255.0;
  return vec4(pow(clamp(t, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}

// A normal bumped by a height field h (any units: k scales it), from screen derivatives, faded
// where h changes faster than a pixel can show.
vec3 bumpN(vec3 N, vec3 P, float h, float k) {
  vec3 dpx = dFdx(P), dpy = dFdy(P);
  vec3 r1 = cross(dpy, N), r2 = cross(N, dpx);
  float det = dot(dpx, r1);
  vec3 g = (r1 * dFdx(h) + r2 * dFdy(h)) / (abs(det) < 1e-12 ? 1e-12 : det);
  return normalize(N - k * (g - N * dot(N, g)));
}
`;

const GLSL = NOISE + LIGHTING;

// The Far view's change of thrower: a dip through dark over the whole picture (see heldTurn).
const VS_DIM = `#version 300 es
layout(location=0) in vec3 aPos;
void main() { gl_Position = vec4(aPos.xy, 0.0, 1.0); }`;
const FS_DIM = `#version 300 es
precision mediump float;
uniform float uA;
out vec4 o;
void main() { o = vec4(0.0, 0.0, 0.0, uA); }`;

/**
 * The Far view's turn. The low camera sees far beyond the yard, so the Classic turn (the whole
 * picture swinging round its middle) shows sand, sky or ceiling on its way. In Far the picture is
 * held at the nearer of the two resting angles instead, and a dip through dark hides the moment it
 * changes: the old picture darkens, the new one is there when it lightens. The table's own angle,
 * its timing and the link are untouched (only what is drawn changes), so both iPads still agree.
 * @returns {{odd: boolean, dim: number}|null} null when the table is at rest (draw as usual)
 */
function heldTurn(lane) {
  const a = lane.angle;
  const k = Math.round(a / Math.PI);
  const f = Math.abs(a - k * Math.PI) / (Math.PI / 2); // 0 at rest, 1 half way round
  if (f < 1e-6) return null;
  const t = Math.min(1, Math.max(0, (f - 0.1) / 0.55));
  return { odd: (((k % 2) + 2) % 2) === 1, dim: t * t * (3 - 2 * t) };
}

/** A lane that maps the picture as if the table rested at 0 (odd false) or pi (odd true). */
function heldLane(lane, odd, out) {
  const a = lane.angle, c = Math.cos(a), s = Math.sin(a);
  const W = lane.cfg.W, L = lane.L, cx = W / 2, cy = L / 2;
  out.cfg = lane.cfg;
  out.L = L;
  out.laneToScreen = (x, y, o) => {
    // where the held picture puts this lane point in the room, then back to a lane point at the
    // table's real angle, which the lane maps to this screen
    const dx = (odd ? W - x : x) - cx, dy = (odd ? L - y : y) - cy;
    return lane.laneToScreen(cx + c * dx + s * dy, cy - s * dx + c * dy, o);
  };
  return out;
}
const heldL = {};

const VS_DEPTH = `${HEAD}
layout(location=0) in vec3 aPos;
uniform mat4 uVP;
uniform mat4 uModel;
void main() { gl_Position = uVP * uModel * vec4(aPos, 1.0); }
`;
const FS_DEPTH = `${HEAD}
out vec4 o;
void main() { o = vec4(1.0); }
`;

// --- the lawn ---
const VS_GROUND = `${HEAD}
layout(location=0) in vec3 aPos;
uniform mat4 uVP;
out vec3 vPos;
void main() { vPos = aPos; gl_Position = uVP * vec4(aPos, 1.0); }
`;
// The lawn's slow fields (its patches and the worn earth) never change: baked once over the
// area the cameras see, then fetched. Outside it the fields fall back to the edge values.
const FIELD_RECT = [-1.6, -1.4, 3.2, 5.2]; // x0, y0, width, length (metres)
const FIELD_RECT_FAR = [-7, -1.4, 14, 22]; // the Far view sees much more of the lawn
const FS_FIELD = `${HEAD}
${NOISE}
uniform vec4 uRect;
uniform float uShift; // the Far view: the board's worn patch stands this much further down the yard
in vec2 vUV;
out vec4 o;
float ellipse(vec2 p, vec2 c, vec2 r) { vec2 q = (p - c) / r; return dot(q, q); }
void main() {
  vec2 p = uRect.xy + vUV * uRect.zw;
  float big = fbm(p * 0.55);
  float mid = fbm(p * 2.4 + 9.0);
  float small = vnoise(p * 11.0 + 2.0);
  float w1 = ellipse(p, vec2(-0.04, -0.3), vec2(0.3, 0.2));
  float w2 = ellipse(p, vec2(0.02, 0.36 + uShift), vec2(0.22, 0.12));
  float wn = fbm(p * 9.0) - 0.5;
  float wear = max(smoothstep(1.3, 0.1, w1 + wn * 1.2) * 0.42, smoothstep(1.2, 0.1, w2 + wn * 1.2) * 0.36);
  o = vec4(big, mid, small, wear);
}
`;
const FS_GROUND = `${HEAD}
${GLSL}
uniform sampler2D uGrass;
uniform sampler2D uField;
uniform vec4 uFieldRect;
uniform vec4 uBoard;   // x0 y0 x1 y1, the board's footprint
uniform vec3 uHoleG;   // the hole's centre on the grass (x, y) and its radius
uniform vec4 uDeckN;   // the deck's normal (0, ny, nz) as (ny, nz), the hole centre's height
uniform float uFoul;   // the foul line lit, 0..1
uniform float uHoleGlow;
uniform vec3 uGrassBase;
uniform vec3 uDry;
uniform vec3 uLush;
uniform vec3 uSoil;
uniform vec3 uChalk;
uniform vec3 uFoulGlow;
uniform vec3 uLeaf[4];
in vec3 vPos;
out vec4 fragColor;

float ellipse(vec2 p, vec2 c, vec2 r) { vec2 q = (p - c) / r; return dot(q, q); }

void main() {
  vec2 p = vPos.xy;
  // the painted lawn twice, at two scales and angles, blended by a slow noise so it never repeats
  vec2 uvA = p / ${GRASS_TILE.toFixed(3)};
  vec2 uvB = mat2(0.8, -0.6, 0.6, 0.8) * p / ${(GRASS_TILE * 1.23).toFixed(3)} + vec2(0.37, 0.11);
  float m = smoothstep(0.3, 0.7, vnoise(p * 2.7 + 4.0));
  vec3 gA = texture(uGrass, uvA).rgb;
  vec3 gB = texture(uGrass, uvB).rgb;
  vec3 g = mix(gA, gB, m);
  float h = dot(g, vec3(0.3, 0.6, 0.1)) / 0.2; // blade height ~ brightness
  // the lawn's own patches: dry straw, deep clumps, a mottle at hand and at yard scale
  vec4 fld = texture(uField, (p - uFieldRect.xy) / uFieldRect.zw);
  float big = fld.r, mid = fld.g, small = fld.b;
  vec3 tint = vec3(1.0);
  tint = mix(tint, uDry / uGrassBase, smoothstep(0.58, 0.85, big) * 0.3 + smoothstep(0.66, 0.88, mid) * 0.15);
  tint = mix(tint, uLush / uGrassBase, smoothstep(0.5, 0.25, mid) * 0.45);
  tint *= 0.8 + 0.4 * small;
  vec3 albedo = g * tint;
  // worn earth: where the thrower stands, and in front of the board where short bags land
  float wear = fld.a;
  float bare = smoothstep(h - 0.12, h + 0.12, wear * 0.9) * 0.85;
  if (bare > 0.0) {
    vec3 soil = uSoil * (0.75 + 0.5 * vnoise(p * 60.0)) * (0.85 + 0.3 * small);
    albedo = mix(albedo, soil, bare);
  }
  albedo = mix(albedo, albedo * vec3(1.05, 0.98, 0.8), wear * 0.4); // trampled grass yellows
  // fallen leaves, one or none per 40 cm cell
  float leaf = 0.0;
  vec3 leafCol = vec3(0.0);
  {
    vec2 cell = floor(p / 0.4);
    float r0 = hash12(cell + 0.5);
    if (r0 < 0.3) {
      vec2 c = (cell + 0.18 + 0.64 * vec2(hash12(cell + 3.1), hash12(cell + 7.7))) * 0.4;
      float ang = hash12(cell + 11.3) * 6.2832;
      float len = 0.035 + 0.025 * hash12(cell + 2.2);
      vec2 d = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * (p - c);
      float t = d.x / len + 0.5;
      float wdt = len * 0.32 * sin(clamp(t, 0.0, 1.0) * 3.14159) * (1.0 + 0.25 * sin(t * 9.0));
      float inside = step(0.0, t) * step(t, 1.0) * (1.0 - smoothstep(wdt - 0.0012, wdt, abs(d.y)));
      float stem = step(-0.18, t) * step(t, 0.0) * (1.0 - smoothstep(0.0006, 0.0011, abs(d.y)));
      leaf = max(inside, stem);
      int li = int(hash12(cell + 5.5) * 3.99);
      leafCol = uLeaf[li] * (0.85 + 0.3 * vnoise(d * 300.0));
      leafCol *= 1.0 - 0.35 * (1.0 - smoothstep(0.0, 0.0012, abs(d.y))) * inside; // the midrib
      leafCol *= 0.8 + 0.4 * smoothstep(0.0, wdt + 0.001, abs(d.y)); // curled up at the edges
    }
  }
  albedo = mix(albedo, leafCol, leaf);
  // the foul line: chalk sprayed across at y = 0, ragged, settling on the blade tips
  float lineY = 0.004 * (vnoise(vec2(p.x * 6.0, 1.0)) - 0.5);
  float lineW = 0.021 + 0.006 * (vnoise(vec2(p.x * 40.0, 3.0)) - 0.5);
  float ends = smoothstep(0.82, 0.74, abs(p.x) + 0.03 * vnoise(vec2(p.y * 50.0, 9.0)));
  float ld = abs(p.y - lineY);
  float chalkM = (1.0 - smoothstep(lineW - 0.006, lineW + 0.004, ld + (vnoise(p * 180.0) - 0.5) * 0.012)) * ends;
  float spray = (1.0 - smoothstep(0.0, 0.05, ld)) * ends * step(0.94, hash12(floor(p * 900.0))) * 0.6;
  float onTips = smoothstep(0.25, 0.8, h + 0.25 * (vnoise(p * 500.0) - 0.5));
  float chalk = clamp(chalkM * (0.35 + 0.65 * onTips) + spray, 0.0, 1.0);
  albedo = mix(albedo, uChalk * (0.88 + 0.12 * h), chalk * 0.92);
  // the ground under the board: hardly any sky gets in
  vec2 bq = max(vec2(uBoard.x - p.x, p.x - uBoard.z), 0.0);
  float inX = smoothstep(-0.03, 0.04, min(p.x - uBoard.x, uBoard.z - p.x));
  float inY = smoothstep(-0.02, 0.04, min(p.y - uBoard.y, uBoard.w - p.y));
  float under = inX * inY;
  // ground seen down through the hole: the inside of the board, dark whatever the sun does
  {
    vec3 C = vec3(uHoleG.xy, uDeckN.z);
    vec3 n = vec3(0.0, uDeckN.xy);
    vec3 d = vPos - uKEye;
    float t = dot(C - uKEye, n) / dot(d, n);
    vec3 Q = uKEye + d * t;
    float seen = (t > 0.0 && t < 1.0) ? 1.0 - smoothstep(uHoleG.z - 0.004, uHoleG.z + 0.002, length(Q - C)) : 0.0;
    under = max(under, seen);
  }
  // the lawn's surface: blade height bumps the normal; dense grass hides some sky
  vec3 N = bumpN(vec3(0.0, 0.0, 1.0), vPos, h * (1.0 - leaf) * (1.0 - bare * 0.7), 0.0016);
  float sh = keyShadow(vPos, vec3(0.0, 0.0, 1.0));
  float ao = contact(vPos, vec3(0.0, 0.0, 1.0)) * mix(1.0, 0.08, under) * (0.72 + 0.28 * clamp(h, 0.0, 1.0));
  vec3 lin = albedo;
  vec3 col = shade(vPos, N, lin, 0.15 + 0.25 * leaf, 0.12 + chalk * 0.1, ao, sh * mix(1.0, 0.1, under));
  // the foul line lit up
  col += uFoulGlow * uFoul * (chalk * 0.9 + (1.0 - smoothstep(0.0, 0.09, ld)) * ends * 0.12);
  // a warm glow round where a bag fell through
  float hd = length(p - uHoleG.xy);
  col += vec3(1.0, 0.55, 0.2) * uHoleGlow * (1.0 - smoothstep(0.0, uHoleG.z * 2.2, hd)) * 0.5;
  fragColor = finish(col);
}
`;

// The other places' floors (arcade.js, beach.js) share the board's part of the lawn: its footprint,
// the dark under it, the ground seen down through the hole and the hole's glow. Put after the
// lighting GLSL (u.glsl); u.bindGround(program, model) sets the uniforms.
export const GROUND_KIT = `
uniform vec4 uBoard;   // x0 y0 x1 y1, the board's footprint
uniform vec3 uHoleG;   // the hole's centre on the ground (x, y) and its radius
uniform vec4 uDeckN;   // the deck's normal (0, ny, nz) as (ny, nz), the hole centre's height
uniform float uFoul;   // the foul line lit, 0..1
uniform float uHoleGlow;
// 1 under the board (hardly any light gets in) and where the eye sees the ground through the hole
float underBoard(vec3 P) {
  vec2 p = P.xy;
  float inX = smoothstep(-0.03, 0.04, min(p.x - uBoard.x, uBoard.z - p.x));
  float inY = smoothstep(-0.02, 0.04, min(p.y - uBoard.y, uBoard.w - p.y));
  float under = inX * inY;
  vec3 C = vec3(uHoleG.xy, uDeckN.z);
  vec3 n = vec3(0.0, uDeckN.xy);
  vec3 d = P - uKEye;
  float t = dot(C - uKEye, n) / dot(d, n);
  vec3 Q = uKEye + d * t;
  float seen = (t > 0.0 && t < 1.0) ? 1.0 - smoothstep(uHoleG.z - 0.004, uHoleG.z + 0.002, length(Q - C)) : 0.0;
  return max(under, seen);
}
vec3 holeGlowAt(vec2 p) {
  float hd = length(p - uHoleG.xy);
  return vec3(1.0, 0.55, 0.2) * uHoleGlow * (1.0 - smoothstep(0.0, uHoleG.z * 2.2, hd)) * 0.5;
}
`;

// --- the board ---
const VS_BOARD = `${HEAD}
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec2 aUV;
layout(location=3) in vec4 aEx;
uniform mat4 uVP;
out vec3 vPos; out vec3 vN; out vec2 vUV; out vec4 vEx;
void main() { vPos = aPos; vN = aNrm; vUV = aUV; vEx = aEx; gl_Position = uVP * vec4(aPos, 1.0); }
`;
const FS_BOARD = `${HEAD}
${GLSL}
${BOARD_GLSL}
uniform sampler2D uDeck;
uniform sampler2D uGlow;  // the deck's fluorescent paint (blacklight): rgb glow, a halo; black elsewhere
uniform float uGlowK;     // the paint's glow, a slow shimmer about 1 (blacklight)
uniform float uSpace;     // 1: the whole board is painted as a piece of space (its frame, its cut edges and the hole too)
uniform vec3 uEdgeGlow;   // the frame's arrises glow in this colour (linear; 0 outside the blacklight scene)
uniform vec4 uDeckDim;   // width, length along the slope, hole centre along the slope, hole radius
uniform vec4 uFrameFin;  // frame colour (linear) and 1 painted / 0 stained
uniform float uClear;    // 1: the deck is bare wood under a clear coat
uniform float uHoleGlow;
in vec3 vPos; in vec3 vN; in vec2 vUV; in vec4 vEx;
out vec4 fragColor;

// Where the paint chips off: round the hole's lip (most at the front, where bags slide in) and
// along the edges.
float deckChip(vec2 xs) {
  float W = uDeckDim.x, Ln = uDeckDim.y;
  vec2 dh = vec2(xs.x, xs.y - uDeckDim.z);
  float rh = length(dh);
  float lip = 1.0 - smoothstep(uDeckDim.w + 0.004, uDeckDim.w + 0.045, rh);
  float front = 0.55 + 0.45 * smoothstep(0.02, -0.07, dh.y);
  float w = lip * front * 0.95;
  float ex = min(xs.x + W * 0.5, W * 0.5 - xs.x);
  w += (1.0 - smoothstep(0.0, 0.008, ex)) * 0.5;
  w += (1.0 - smoothstep(0.0, 0.018, xs.y)) * 0.7;
  w += (1.0 - smoothstep(0.0, 0.007, Ln - xs.y)) * 0.4;
  return w + 0.04;
}
// Where bags land and slide: the paint is scuffed thin and dull, not chipped.
float deckScuff(vec2 xs) {
  vec2 lz = (xs - vec2(0.0, 0.55)) / vec2(0.2, 0.34);
  vec2 dh = vec2(xs.x, xs.y - uDeckDim.z) / vec2(0.16, 0.2);
  return 0.75 * exp(-dot(lz, lz)) + 0.5 * exp(-dot(dh, dh));
}

void main() {
  int mat = int(vEx.x + 0.5);
  vec3 N = normalize(vN);
  vec3 albedo;
  float gloss = 0.1, specK = 0.1, ao = 1.0;
  vec3 emit = vec3(0.0);
  float h = 0.0, bk = 0.0;
  if (mat == 0) {
    // the deck: paint over ply, worn through where bags land and slide and round the hole
    vec2 xs = vUV;
    vec2 tuv = vec2(xs.x / uDeckDim.x + 0.5, xs.y / uDeckDim.y);
    vec4 paint = texture(uDeck, tuv);
    float g = plyFigure(xs);
    vec3 wood = plyColour(g, vnoise(xs * 3.0));
    float chipW = deckChip(xs);
    float scuff = deckScuff(xs) * (0.6 + 0.8 * vnoise(vec2(xs.x * 40.0, xs.y * 6.0)));
    float wear = max(chipW, scuff * 0.5);
    float chips = fbm(xs * 90.0 + 3.0) * 0.7 + vnoise(xs * 380.0) * 0.3;
    float cover = paint.a * smoothstep(-0.02, 0.02, chips - chipW * 0.72);
    // where the paint is scuffed thin the grain shows through it
    float thin = smoothstep(0.1, 0.8, scuff) * 0.25;
    float gp = plyUnderPaint(xs);
    vec3 pc = paint.rgb * (0.95 + 0.07 * (1.0 - gp));
    pc = mix(pc, pc * wood / vec3(0.68, 0.52, 0.33), thin);
    // bare wood that has been out in the yard: greyer, dirtier
    vec3 bareWood = mix(wood, wood * vec3(0.78, 0.76, 0.74), 0.4 * (1.0 - uClear));
    bareWood *= 1.0 - 0.3 * smoothstep(0.3, 1.0, wear) * vnoise(xs * 90.0);
    albedo = mix(bareWood, pc, cover);
    gloss = mix(mix(0.08, 0.62, uClear), 0.55 - 0.35 * smoothstep(0.1, 0.7, scuff), cover);
    specK = mix(mix(0.06, 0.5, uClear), 0.55, cover);
    // dirt in the landing zone
    albedo *= 1.0 - 0.07 * smoothstep(0.15, 0.6, scuff) * fbm(xs * 25.0);
    h = mix(g, gp * 0.22, cover) + cover * 1.6;
    bk = 0.00055;
    // under UV the neon paint glows on its own; where it has chipped or scuffed thin it glows less
    vec4 gl = texture(uGlow, tuv);
    emit = gl.rgb * gl.a * (0.7 * cover * (1.0 - 0.45 * smoothstep(0.2, 0.9, scuff)) + 0.12) * uGlowK;
    if (uSpace > 0.5) albedo = mix(vec3(0.02, 0.012, 0.05), pc, cover); // chipped to its dark primer, not to bare wood
  } else if (mat == 1) {
    // raw ply: the cut edges and the underside
    albedo = plyEdge(vUV.x, vUV.y) * 0.85;
    gloss = 0.05; specK = 0.05;
    if (N.z < -0.5) { albedo = plyColour(plyFigure(vUV), 0.4) * 0.6; ao = 0.3; } // underside
    if (uSpace > 0.5) {
      // painted: the cut edge a line of neon under the deck's border, the underside the frame's dark violet
      bool side = N.z > -0.5;
      albedo = uFrameFin.rgb * (side ? 1.0 : 0.6);
      emit = side ? uEdgeGlow * 0.75 * uGlowK : vec3(0.0);
    }
  } else if (mat == 2) {
    // the frame and legs: pine 2x4s, painted or stained
    float g = pineFigure(vUV.x, vEx.yz, vEx.w);
    vec3 wood = pineColour(g);
    if (uFrameFin.w > 0.5) {
      // paint, worn at the arrises (where the rounded edge is: the normal leans off the face)
      float arris = 1.0 - smoothstep(0.82, 0.97, max(max(abs(N.x), abs(N.y)), abs(N.z)));
      float worn = smoothstep(0.35, 0.75, arris + 0.4 * (vnoise(vec2(vUV.x * 80.0, vEx.w * 50.0)) - 0.5));
      vec3 pc = uFrameFin.rgb * (0.93 + 0.1 * (1.0 - g));
      albedo = mix(pc, wood * 0.8, worn * 0.8);
      emit = uEdgeGlow * smoothstep(0.55, 0.93, arris) * (1.0 - worn * 0.5) * 0.95;
      gloss = mix(0.42, 0.1, worn); specK = mix(0.45, 0.08, worn);
      h = g * 0.3;
    } else {
      albedo = wood * uFrameFin.rgb / vec3(0.6, 0.45, 0.28) * 0.95;
      gloss = 0.3; specK = 0.2;
      h = g;
    }
    bk = 0.0003;
    if (uSpace > 0.5) {
      // the deck's paint carried on down the rails, dimmer; the legs plain dark violet with a glowing edge
      float ar = 1.0 - smoothstep(0.82, 0.97, max(max(abs(N.x), abs(N.y)), abs(N.z)));
      bool sideRail = abs(vEx.w - 0.13) < 0.01 || abs(vEx.w - 0.71) < 0.01, endRail = abs(vEx.w - 0.37) < 0.01 || abs(vEx.w - 0.53) < 0.01;
      vec2 q = sideRail ? vec2(vEx.w < 0.4 ? 0.84 - 0.6 * (0.0445 - vEx.y) : 0.16 + 0.6 * (0.0445 - vEx.y), clamp(vUV.x / uDeckDim.y + 0.5, 0.07, 0.93))
        : vec2(clamp(vUV.x / uDeckDim.x + 0.5, 0.14, 0.86), vEx.w < 0.45 ? 0.06 + 0.8 * (0.0445 - vEx.z) : 0.94);
      vec3 pt = sideRail || endRail ? texture(uGlow, q).rgb : vec3(0.0);
      albedo = uFrameFin.rgb + pt * 0.3;
      // only what faces out is painted: the inside, seen through the hole, stays dark
      float outw = sideRail ? step(0.0, vEx.w < 0.4 ? N.x : -N.x) : endRail ? step(0.0, vEx.w < 0.45 ? -N.y : N.y) : 0.4;
      albedo *= 0.15 + 0.85 * outw;
      emit = (pt * 0.4 + uEdgeGlow * smoothstep(0.55, 0.93, ar) * 0.8) * uGlowK * outw;
      gloss = 0.42; specK = 0.45; h = 0.0;
    }
    // the legs and rails meet the grass: damp and darker at the foot
    albedo *= mix(0.55, 1.0, smoothstep(0.0, 0.05, vPos.z));
  } else if (mat == 3) {
    // the hole: sanded round-over then the ply layers going down into the dark
    float depth = vUV.y;
    float r01 = smoothstep(${(ROUND_OVER * 0.9).toFixed(4)}, ${(ROUND_OVER * 1.6).toFixed(4)}, depth);
    vec3 top = plyColour(plyFigure(vec2(vUV.x * 0.6, depth * 4.0)), 0.6) * 0.95;
    vec3 wall = plyEdge(vUV.x * 0.6, clamp((depth - ${(ROUND_OVER * 1.57).toFixed(4)}) / 0.012, 0.0, 1.0));
    albedo = mix(top, wall, r01);
    // smudged dark by thousands of bags
    albedo *= 0.72 + 0.28 * vnoise(vec2(vUV.x * 60.0, depth * 300.0));
    ao = mix(1.0, 0.25, smoothstep(0.0, 0.02, depth));
    gloss = 0.12; specK = 0.1;
    emit = vec3(1.0, 0.5, 0.18) * uHoleGlow * 0.5 * smoothstep(0.004, 0.018, depth);
    if (uSpace > 0.5) {
      // the rim catches the ring's light, then nothing: the dark heart of the galaxy
      albedo = vec3(0.012, 0.008, 0.03);
      emit = uEdgeGlow * 0.5 * (1.0 - smoothstep(0.002, 0.011, depth)) + vec3(0.1, 0.62, 1.0) * uHoleGlow * 0.8 * smoothstep(0.004, 0.018, depth);
    }
  } else {
    // steel: a galvanised bolt head
    albedo = vec3(0.45, 0.45, 0.46) * (0.8 + 0.3 * vnoise(vPos.xy * 900.0));
    gloss = 0.6; specK = 0.8;
  }
  if (bk > 0.0) N = bumpN(N, vPos, h, bk);
  float sh = keyShadow(vPos, normalize(vN));
  ao *= contact(vPos, normalize(vN));
  // fluorescent paint needs the UV tube's light: a bag's shadow on the deck, and the dim far edge of the room, dim it
  vec3 col = shade(vPos, N, albedo, gloss, specK, ao, sh) + emit * (mat == 3 ? 1.0 : 0.4 + 0.6 * clamp(sh, 0.0, 1.0));
  fragColor = finish(col);
}
`;

// --- the bags ---
const VS_BAG = `${HEAD}
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec2 aUV;
layout(location=3) in vec2 aEx;
uniform mat4 uVP;
out vec3 vPos; out vec3 vN; out vec2 vUV; out vec2 vEx;
void main() { vPos = aPos; vN = aNrm; vUV = aUV; vEx = aEx; gl_Position = uVP * vec4(aPos, 1.0); }
`;
const FS_BAG = `${HEAD}
${GLSL}
uniform sampler2DArray uCloth;
uniform float uLayer;
uniform float uFade;
uniform float uSeed;
uniform vec4 uUVBag;   // blacklight: saturation, brightness base, gain, glow (all 0: off)
in vec3 vPos; in vec3 vN; in vec2 vUV; in vec2 vEx;
out vec4 fragColor;
void main() {
  if (uFade < 0.999 && hash12(gl_FragCoord.xy * 0.37 + uSeed) > uFade) discard;
  float side = vEx.x;
  vec3 albedo = texture(uCloth, vec3(vUV, uLayer)).rgb;
  vec3 N0 = normalize(vN);
  vec3 N = N0;
  float relief = 0.5;
  float edge = min(min(vUV.x, 1.0 - vUV.x), min(vUV.y, 1.0 - vUV.y));
  if (side > 1.5) {
    // the welt: the cloth rolled over the seam, a little darker
    albedo *= 0.78;
  } else {
    // corn under the cloth: soft lumps, and the cloth drawn into small creases near the seam
    vec2 q = vUV + uSeed * 0.37;
    float lumps = vnoise(q * 13.0) * 0.55 + vnoise(q * 29.0) * 0.3 + vnoise(q * 61.0) * 0.15;
    // the cloth gathers into small creases square to the seam where it is sewn in
    vec2 e4 = vec2(min(vUV.x, 1.0 - vUV.x), min(vUV.y, 1.0 - vUV.y));
    float ca = (vnoise(vec2(vUV.y * 48.0 + uSeed, e4.x * 9.0)) - 0.5) * (1.0 - smoothstep(0.0, 0.16, e4.x));
    float cb = (vnoise(vec2(vUV.x * 48.0 - uSeed, e4.y * 9.0)) - 0.5) * (1.0 - smoothstep(0.0, 0.16, e4.y));
    float crease = ca + cb;
    relief = lumps;
    N = bumpN(N0, vPos, lumps * 1.3 + crease * 1.4, 0.0024);
    albedo *= 1.0 - 0.18 * max(-crease, 0.0); // dirt sits in the folds
    albedo *= mix(0.84, 1.0, smoothstep(0.0, 0.06, edge));
  }
  // the camera never sees the inside: turn a back-facing normal round
  vec3 V = normalize(uKEye - vPos);
  if (dot(N0, V) < -0.2) { N = -N; N0 = -N0; }
  float sh = keyShadow(vPos, N0);
  // cloth: light wraps a little round the curve, and a soft sheen at grazing angles
  float ndl = dot(N, uKDir);
  float wrap = max((ndl + 0.25) / 1.25, 0.0);
  float ao = mix(0.55, 1.0, smoothstep(0.0, 0.12, edge)) * (side > 1.5 ? 0.7 : 1.0);
  vec3 col = shade(vPos, N, albedo, 0.0, 0.015, ao, sh);
  col += albedo * uKCol * sh * (wrap - max(ndl, 0.0)) * 0.6;
  float nv = max(dot(N, V), 0.0);
  // fibres catch a little light at grazing angles (velvety, not shiny)
  col += albedo * pow(1.0 - nv, 2.5) * (uKSky * 0.9 + uKCol * sh * 0.15);
  if (uUVBag.w > 0.0) {
    // blacklight: the cloth fluoresces. Its hue is pushed to full colour and lifted in
    // brightness (a dark pattern colour stays darker than a light one, so the pattern reads),
    // and it glows on its own, a little less in the folds
    vec3 s = pow(max(albedo, vec3(0.0005)), vec3(1.0 / 2.2));
    float m = max(max(s.r, s.g), s.b);
    vec3 fl = pow(s / m, vec3(uUVBag.x)) * (uUVBag.y + uUVBag.z * pow(m, 0.7));
    // (the dye only glows where the UV tube reaches it: a bag in another's shadow, or one on the carpet in the dark, is dimmer)
    col = col * 0.75 + pow(fl, vec3(2.2)) * uUVBag.w * (0.45 + 0.55 * ao) * (0.65 + 0.7 * relief) * (0.5 + 0.5 * clamp(sh, 0.0, 1.0));
  }
  fragColor = finish(col);
}
`;

// ---------------------------------------------------------------------------------------------
// The lawn painted once: a tile of blades seen from a little above, tileable, dark between the
// blades and lighter at the tips, most of them leaning away from the thrower.

function paintGrass(size = 1024, seed = 7) {
  const cv = canvas2d(size, size);
  const ctx = cv.getContext('2d');
  const R = rng(seed);
  // thatch and soil down between the blades
  ctx.fillStyle = 'rgb(26, 34, 14)';
  ctx.fillRect(0, 0, size, size);
  const pxm = size / GRASS_TILE; // px per metre
  for (let i = 0; i < 900; i++) {
    const x = R() * size, y = R() * size, r = (0.002 + R() * 0.006) * pxm;
    ctx.fillStyle = R() < 0.5 ? 'rgba(48, 40, 22, 0.5)' : 'rgba(16, 26, 10, 0.6)';
    ctx.fillRect(x - r / 2, y - r / 2, r, r * 0.6);
  }
  const blade = (x, y, ang, len, wid, col) => {
    const c = Math.cos(ang), s = Math.sin(ang);
    const bend = (R() - 0.5) * 0.5;
    const tx = x + c * len, ty = y + s * len;
    const mx = x + c * len * 0.55 - s * len * bend * 0.3, my = y + s * len * 0.55 + c * len * bend * 0.3;
    const nx = -s * wid / 2, ny = c * wid / 2;
    ctx.fillStyle = col;
    for (let ox = -size; ox <= size; ox += size) {
      if (ox && (x + len < size && x - len > 0)) continue;
      for (let oy = -size; oy <= size; oy += size) {
        if (oy && (y + len < size && y - len > 0)) continue;
        ctx.beginPath();
        ctx.moveTo(x + nx + ox, y + ny + oy);
        ctx.quadraticCurveTo(mx + nx * 0.7 + ox, my + ny * 0.7 + oy, tx + ox, ty + oy);
        ctx.quadraticCurveTo(mx - nx * 0.7 + ox, my - ny * 0.7 + oy, x - nx + ox, y - ny + oy);
        ctx.closePath();
        ctx.fill();
      }
    }
  };
  // layers from deep and dark to high and lit; each later layer sits on top
  const layers = [
    { n: 9000, l: [0.004, 0.012], w: [0.0012, 0.0024], c: [[16, 30, 10], [22, 38, 12], [28, 40, 14]] },
    { n: 11000, l: [0.005, 0.013], w: [0.0012, 0.0022], c: [[34, 58, 18], [40, 66, 20], [46, 70, 22], [50, 64, 24]] },
    { n: 9000, l: [0.005, 0.012], w: [0.0011, 0.002], c: [[52, 84, 26], [58, 92, 28], [64, 94, 30], [70, 90, 32]] },
    { n: 3200, l: [0.004, 0.009], w: [0.001, 0.0018], c: [[74, 104, 34], [82, 112, 38], [90, 110, 42]] },
  ];
  for (const L of layers) {
    for (let i = 0; i < L.n; i++) {
      const x = R() * size, y = R() * size;
      // leaning away from the thrower (+y on the texture is +y in the yard), with spread
      const ang = Math.PI / 2 + (R() + R() + R() - 1.5) * 1.1;
      const len = (L.l[0] + R() * (L.l[1] - L.l[0])) * pxm;
      const wid = (L.w[0] + R() * (L.w[1] - L.w[0])) * pxm;
      const base = L.c[(R() * L.c.length) | 0];
      const v = 0.85 + R() * 0.3;
      // now and then a dead blade
      const dead = R() < 0.025;
      const col = dead ? `rgb(${(84 * v) | 0}, ${(74 * v) | 0}, ${(44 * v) | 0})` : `rgb(${(base[0] * v) | 0}, ${(base[1] * v) | 0}, ${(base[2] * v) | 0})`;
      blade(x, y, ang, len, wid, col);
    }
  }
  return cv;
}

// ---------------------------------------------------------------------------------------------

// The key light's box for the yard's shadow map: from behind the thrower to past the board, up to
// the lights (x0, x1, y0, y1, z1). The other places bring their own.
const YARD_BOX = [-1.5, 1.5, -1.2, 3.4, 2.4];
const YARD_CLEAR = [0.05, 0.06, 0.04];

/**
 * @param {{ canvas: HTMLCanvasElement, tuning?: object, look?: number, shadowSize?: number, place?: string }} o
 *   look: the scene (LOOKS index): the board's paint and, unless `place` says otherwise (the
 *   harness pictures do), the place it is played in (tuning.js LOOK_PLACE)
 */
export function createView({ canvas, tuning, look = 0, shadowSize = 2048, place }) {
  let kit = null;
  let gl = null;
  let res = null; // GL resources (made again after a lost context)
  let geo = null, cam = null, zone = null;
  let lookI = Math.max(0, Math.min(LOOKS.length - 1, look | 0));
  let clothSet = BAG_STYLES; // the bag styles whose cloth is in res.cloth
  let cw = canvas.clientWidth || 820, ch = canvas.clientHeight || 1180, dpr = 1;
  let mesher = null;
  let dirty = true;
  let lastSig = NaN;

  // per-frame scratch, made once
  const picM = new Float32Array(16);
  const scrM = new Float32Array(16);
  const vpM = new Float32Array(16);
  const ident = mat4.create();
  const lightVP = new Float32Array(16);
  const lightView = new Float32Array(16);
  const lightProj = new Float32Array(16);
  const lightPos = new Float32Array(MAX_LIGHTS * 4);
  const lightCol = new Float32Array(MAX_LIGHTS * 3);
  const blobs = new Float32Array(MAX_BAGS * 4);
  const pose = new Float64Array(48);
  const slotStyle = new Float32Array(MAX_BAGS);
  const slotFade = new Float32Array(MAX_BAGS);
  const slotSeed = new Float32Array(MAX_BAGS);
  const slotKey = new Float64Array(MAX_BAGS).fill(NaN);
  const eye = [0, 0, 0];
  const tmpP = { u: 0, v: 0, d: 0 };
  const tmpL = { x: 0, y: 0 };
  let placeI = placeId(place == null ? LOOK_PLACE[lookI] : place);
  let LIGHT = PLACE_LIGHT[placeI]; // the light of the place being drawn
  const keyDir = [0, 0, 1];
  const fillDir = [0, 0, 1];
  const pool = [0, 0, 0, 1];
  function lightDirs() {
    let d = LIGHT.keyDir, l = Math.hypot(d[0], d[1], d[2]);
    keyDir[0] = d[0] / l; keyDir[1] = d[1] / l; keyDir[2] = d[2] / l;
    d = LIGHT.fillDir; l = Math.hypot(d[0], d[1], d[2]);
    fillDir[0] = d[0] / l; fillDir[1] = d[1] / l; fillDir[2] = d[2] / l;
    const p = LIGHT.pool || [0, 0, 0, 1];
    pool[0] = p[0]; pool[1] = p[1]; pool[2] = p[2]; pool[3] = p[3];
    // the Far view: the UV tubes reach from the thrower to the board where it stands
    if (LIGHT.pool && geo && geo.shift) { pool[1] += geo.shift * 0.75; pool[2] += geo.shift * 0.75; }
  }
  lightDirs();
  let shadowTexel = 1 / shadowSize;
  // where the other seat's bags wait: beside the thrower's rack, near the picture's right edge
  const pileAt = { x: 0.31, y: -0.16 };
  let used = 0; // bag slots filled this frame
  let anyChanged = false;
  let shadowUsed = -1; // how many bags are in the shadow map, where it can be kept (-1: draw it)

  function init() {
    kit = createKit(canvas, {
      antialias: true,
      onLost() { res = null; },
      onRestored() { build(); },
    });
    gl = kit.gl;
    build();
  }

  function build() {
    if (!kit || kit.lost) return;
    const k = kit;
    const r = {};
    r.pDepth = k.program(VS_DEPTH, FS_DEPTH);
    r.pBoard = k.program(VS_BOARD, FS_BOARD);
    r.pBag = k.program(VS_BAG, FS_BAG);
    r.shadow = k.shadowTarget(shadowSize);
    r.stage = null; // the place's own ground and props: made on first use (makeStage)
    r.cloth = makeCloth();
    res = r;
    if (geo) buildScene();
    dirty = true;
  }

  // The bag cloths of the scene in use (Cosmic has its own six); painted again when the scene
  // moves between the cosmic set and the others.
  function makeCloth() {
    clothSet = bagStyles(lookI);
    return kit.textureArray(clothSet.map((s, i) => paintCloth(s, i + 1, 512)), { mipmap: true, repeat: false, srgb: true });
  }

  function buildScene() {
    const r = res;
    if (!r) return;
    if (r.board) r.board.dispose();
    if (r.bags) r.bags.dispose();
    dropStage();
    const bg = boardGeometry(geo);
    r.board = kit.mesh(bg);
    makePaint();
    mesher = createBagMesher(geo, { maxBags: MAX_BAGS, seg: 14 });
    r.bags = kit.mesh({ position: mesher.positions, normal: mesher.normals, uv: mesher.uvs, extra: mesher.extras, extraSize: 2, index: mesher.indices, dynamic: ['position', 'normal'] });
    slotKey.fill(NaN);
    dirty = true;
  }

  // The deck's paint and its glow map for the scene in use. The glow map is a 1 x 1 black one when
  // the scene's paint does not glow, so the board's shader always has something to read.
  function makePaint() {
    const r = res;
    if (!r || !geo) return;
    if (r.deckTex) r.deckTex.dispose();
    if (r.glowTex) r.glowTex.dispose();
    r.deckTex = kit.texture(paintDeck(geo, lookI), { mipmap: true, repeat: false, srgb: true, aniso: 16 });
    let g = paintGlow(geo, lookI);
    if (!g) {
      g = canvas2d(1, 1);
      g.getContext('2d').clearRect(0, 0, 1, 1);
    }
    r.glowTex = kit.texture(g, { mipmap: true, repeat: false, srgb: true, aniso: 8 });
  }

  // ---- the place: its ground, props, light and ambient colour, made when first drawn ----

  function dropStage() {
    const st = res && res.stage;
    if (!st) return;
    st.props.dispose();
    if (st.backdrop) st.backdrop.dispose();
    if (st.pGround) st.pGround.dispose();
    if (st.ground) st.ground.dispose();
    if (st.grassTex) st.grassTex.dispose();
    if (st.field) st.field.dispose();
    res.stage = null;
  }

  function makeStage() {
    dropStage();
    const id = placeI;
    LIGHT = PLACE_LIGHT[id];
    lightDirs();
    const st = { id, props: null, clear: YARD_CLEAR, box: YARD_BOX };
    if (id === 'yard') {
      const k = kit;
      st.pGround = k.program(VS_GROUND, FS_GROUND);
      // a great square of lawn, far past the picture so a turning table never shows its edge
      st.ground = k.mesh({ position: geo && geo.shift ? new Float32Array([-60, -14, 0, 60, -14, 0, -60, 80, 0, 60, 80, 0]) : new Float32Array([-16, -14, 0, 16, -14, 0, -16, 18, 0, 16, 18, 0]), index: new Uint16Array([0, 1, 2, 2, 1, 3]) });
      st.grassTex = k.texture(paintGrass(1024, 7), { mipmap: true, repeat: true, srgb: true, aniso: 16 });
      st.grassLin = grassLin();
      const fr = geo && geo.shift ? FIELD_RECT_FAR : FIELD_RECT;
      st.fieldRect = fr;
      st.field = k.bake(FS_FIELD, geo && geo.shift ? 1024 : 512, geo && geo.shift ? 1536 : 832, { mipmap: true, repeat: false }, (p) => {
        gl.uniform4f(p.u.uRect, fr[0], fr[1], fr[2], fr[3]);
        gl.uniform1f(p.u.uShift, geo ? geo.shift || 0 : 0);
      });
      st.props = createProps(kit, geo);
    } else {
      const make = id === 'arcade' ? createArcade : createBeach;
      st.props = make(kit, geo, { glsl: GLSL + GROUND_KIT, light: LIGHT });
      st.clear = st.props.clear || YARD_CLEAR;
      st.box = st.props.shadowBox || YARD_BOX;
    }
    // the Far view sees down the yard to the place's far end (null in Classic and in the arcade)
    st.backdrop = createBackdrop(kit, geo, id, GLSL);
    res.stage = st;
    // the Far view: the board and what stands round it are further off, so the light's box reaches further
    const sh = geo ? geo.shift || 0 : 0;
    fitShadow(sh ? [st.box[0], st.box[1], st.box[2], st.box[3] + sh, st.box[4]] : st.box);
    lastSig = NaN;
    dirty = true;
  }

  // The key light's box (x0, x1, y0, y1, z1): for the yard, from behind the thrower to past the
  // board, up to the lights.
  function fitShadow(box) {
    shadowUsed = -1;
    const c = [0, 1.0, 0.4];
    const e = [c[0] + keyDir[0] * 10, c[1] + keyDir[1] * 10, c[2] + keyDir[2] * 10];
    mat4.lookAt(e, c, [0, 0, 1], lightView);
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
    const p = [0, 0, 0];
    for (const X of [box[0], box[1]]) for (const Y of [box[2], box[3]]) for (const Z of [0, box[4]]) {
      mat4.transformPoint(lightView, X, Y, Z, p);
      x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]);
      y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]);
      z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]);
    }
    mat4.ortho(x0, x1, y0, y1, -z1 - 0.5, -z0 + 0.5, lightProj);
    mat4.mul(lightProj, lightView, lightVP);
    // the blur radius in texels: about 7 mm of penumbra
    const texelM = Math.max(x1 - x0, y1 - y0) / shadowSize;
    shadowTexel = 1 / shadowSize;
    res.shadowSoft = Math.max(1.2, 0.007 / texelM);
  }

  // --- filling the bag slots ---

  function styleLayer(model, owner) {
    const s = model.styles ? model.styles[owner] : owner;
    return Math.max(0, Math.min(BAG_STYLES.length - 1, (s == null ? owner : s) | 0));
  }

  function keyOf(p) {
    let s = 0;
    for (let i = 0; i < p.length; i += 5) s += p[i] * (i + 1);
    return s + p[1] + p[p.length - 1] * 3.1;
  }

  function addBag(p, layer, fade, seed) {
    if (used >= MAX_BAGS) return;
    const k = used++;
    const key = keyOf(p) + layer * 1000 + seed * 7;
    if (slotKey[k] !== key) {
      mesher.build(k, p);
      slotKey[k] = key;
      anyChanged = true;
    }
    slotStyle[k] = layer;
    slotFade[k] = fade;
    slotSeed[k] = seed;
    // the contact blob: the middle of the bag
    let x = 0, y = 0, z = 0;
    const n = p.length / 3;
    for (let i = 0; i < n; i++) { x += p[i * 3]; y += p[i * 3 + 1]; z += p[i * 3 + 2]; }
    blobs[k * 4] = x / n;
    blobs[k * 4 + 1] = y / n;
    blobs[k * 4 + 2] = z / n;
    blobs[k * 4 + 3] = fade > 0.5 ? 0.082 : 0;
  }

  function fillBags(model) {
    used = 0;
    anyChanged = false;
    const R = geo.bagR;
    const bags = model.bags || [];
    for (let i = 0; i < bags.length; i++) {
      const b = bags[i];
      addBag(b.p, styleLayer(model, b.owner), 1, (b.id % 17) + 1);
    }
    const rack = model.rack || [];
    for (let i = 0; i < rack.length; i++) {
      const r = rack[i];
      const lift = r.lift || 0;
      poseBag(pose, geo, r.x, r.y, R + lift * 0.03, r.yaw || 0, 0, lift * 0.012, 40 + i);
      addBag(pose, styleLayer(model, r.owner), 1, 40 + i);
    }
    if (model.held) {
      const h = model.held;
      poseBag(pose, geo, h.x, h.y, h.z, h.yaw || 0, h.tilt || 0, 0.018, 50);
      addBag(pose, styleLayer(model, h.owner), 1, 50);
    }
    const nOther = model.rackOther | 0;
    if (nOther > 0) {
      const thrower = rack.length ? rack[0].owner : model.held ? model.held.owner : 0;
      const owner = model.rackOtherOwner != null ? model.rackOtherOwner : 1 - thrower;
      const at = model.pileAt || pileAt;
      for (let i = 0; i < nOther; i++) {
        // a neat pile: each bag on the one below, turned a little, draping over it
        const yaw = 0.9 + ((i * 7) % 5) * 0.09 - 0.18;
        poseBag(pose, geo, at.x + (i % 2 ? 0.006 : -0.004), at.y + i * 0.004, R + i * 2 * R * 0.78, yaw, 0, i ? 0.009 : 0, 60 + i);
        addBag(pose, styleLayer(model, owner), 1, 60 + i);
      }
    }
    if (model.dropped) {
      const d = model.dropped;
      const t = Math.max(0, Math.min(1, d.t01 || 0));
      const fall = Math.min(1, t * 2.2);
      const z = geo.handZ + (R - geo.handZ) * fall * fall;
      poseBag(pose, geo, d.x, d.y, z, 0.3, 0, fall < 1 ? 0.03 : 0.004, 70);
      addBag(pose, styleLayer(model, d.owner), 1 - Math.max(0, (t - 0.55) / 0.45), 70);
    }
  }

  function signature(model) {
    let s = 0;
    for (let k = 0; k < used; k++) s += slotKey[k] * (k + 1) + slotFade[k] * 13 + slotStyle[k] * 101;
    s += used * 1e5 + (model.foulFlash || 0) * 977 + (model.holeGlow || 0) * 1931;
    s += model.lane ? model.lane.angle * 3331 + model.lane.L * 0.13 + model.lane.cfg.W * 0.7 : 0;
    return s;
  }

  // --- drawing ---

  function setLighting(p) {
    const u = p.u;
    gl.uniform3f(u.uKEye, eye[0], eye[1], eye[2]);
    gl.uniform3f(u.uKDir, keyDir[0], keyDir[1], keyDir[2]);
    gl.uniform3fv(u.uKCol, LIGHT.keyCol);
    gl.uniform3fv(u.uKSky, LIGHT.skyCol);
    gl.uniform3fv(u.uKGround, LIGHT.groundCol);
    gl.uniform3f(u.uKFillDir, fillDir[0], fillDir[1], fillDir[2]);
    gl.uniform3fv(u.uKFillCol, LIGHT.fillCol);
    gl.uniform1f(u.uKExposure, LIGHT.exposure);
    gl.uniform3fv(u.uEnvZenith, LIGHT.envZenith);
    gl.uniform3fv(u.uEnvHorizon, LIGHT.envHorizon);
    gl.uniform3fv(u.uEnvSun, LIGHT.envSun);
    gl.uniformMatrix4fv(u.uShVP, false, lightVP);
    gl.uniform1f(u.uShTexel, shadowTexel);
    gl.uniform1f(u.uShSoft, res.shadowSoft);
    kit.bindTexture(u.uShMap, 7, res.shadow.tex);
    gl.uniform4fv(u.uLPos, lightPos);
    gl.uniform3fv(u.uLCol, lightCol);
    gl.uniform1i(u.uLNum, res.nLights);
    gl.uniform4fv(u.uBlob, blobs);
    gl.uniform1i(u.uBlNum, used);
    gl.uniform4f(u.uKPool, pool[0], pool[1], pool[2], pool[3]);
  }

  // The board's part of another place's floor (GROUND_KIT).
  function bindGround(p, model) {
    const u = p.u;
    gl.uniform4f(u.uBoard, geo.boardX0, geo.boardY0, geo.boardX1, geo.boardY1);
    gl.uniform3f(u.uHoleG, geo.holeX, geo.holeY, geo.holeR);
    gl.uniform4f(u.uDeckN, geo.ny, geo.nz, geo.holeZ, 0);
    gl.uniform1f(u.uFoul, model.foulFlash || 0);
    gl.uniform1f(u.uHoleGlow, model.holeGlow || 0);
  }

  const propsU = {
    viewProj: null,
    eye,
    glsl: GLSL,
    depth: null,
    timeS: 0,
    wind: 0,
    cam: null,
    drawMirror: null,
    bindLighting: (p) => setLighting(p),
    bindGround: (p, model) => bindGround(p, model),
    geo: null,
  };

  // The bags seen again in a glass floor (arcade.js): upside down under it, those that are over it
  // (centre past y0), before the floor is drawn over them.
  const mirM = new Float32Array(16);
  propsU.drawMirror = (y0) => {
    let any = false;
    for (let k = 0; k < used; k++) if (blobs[k * 4 + 1] > y0) any = true;
    if (!any) return;
    mirM.set(vpM);
    for (let i = 8; i < 12; i++) mirM[i] = -vpM[i];
    drawBags(mirM, y0, 0.3);
  };

  /** The bags (those past y0), `level` of their brightness. */
  function drawBags(vp, y0, level) {
    const p = res.pBag;
    p.use();
    setLighting(p);
    if (level < 1) gl.uniform1f(p.u.uKExposure, LIGHT.exposure * level);
    gl.uniformMatrix4fv(p.u.uVP, false, vp);
    kit.bindTexture(p.u.uCloth, 0, res.cloth.tex, gl.TEXTURE_2D_ARRAY);
    if (SCHEMES[lookI].glow) gl.uniform4f(p.u.uUVBag, UV_BAG.sat, UV_BAG.base, UV_BAG.gain, UV_BAG.k);
    else gl.uniform4f(p.u.uUVBag, 0, 0, 0, 0);
    for (let k = 0; k < used; k++) {
      if (slotFade[k] <= 0 || blobs[k * 4 + 1] <= y0) continue;
      gl.uniform1f(p.u.uLayer, slotStyle[k]);
      gl.uniform1f(p.u.uFade, slotFade[k]);
      gl.uniform1f(p.u.uSeed, slotSeed[k]);
      res.bags.draw(gl.TRIANGLES, mesher.I, k * mesher.I);
    }
  }

  // Does this screen show any of the picture above the picture line of ground point y (the far side of it)?
  function seesPast(y, lane) {
    if (lane.angle % Math.PI !== 0) return true; // the table is turning
    const v = project(cam, 0, y, 0, tmpP).v;
    for (let i = 0; i < 4; i++) {
      lane.screenToLane(i & 1 ? cw : 0, i & 2 ? ch : 0, tmpL);
      if (tmpL.y < v) return true;
    }
    return false;
  }

  /**
   * One frame.
   * @param {object} model see the contract, section 9.2
   * @param {number} now ms (unused but for the record)
   */
  function draw(model, now) {
    if (!res || !geo || !cam || !model || !model.lane || kit.lost) return;
    fillBags(model);
    const r = res;
    if (!r.stage || r.stage.id !== placeI) makeStage();
    const st = r.stage;
    const props = st.props;
    if (props.setSeen) props.setSeen(seesPast(props.edgeY, model.lane));
    const moving = props.update ? props.update(model, model.timeS || 0) : false;
    const sig = signature(model) + cw * 0.001 + ch * 0.0007 + canvas.width * 1e-6;
    if (!dirty && !moving && sig === lastSig) return;
    lastSig = sig;
    dirty = false;
    if (anyChanged) {
      r.bags.update('position', mesher.positions, used * mesher.V);
      r.bags.update('normal', mesher.normals, used * mesher.V);
    }
    // the bulbs
    const L = props.lights || [];
    r.nLights = Math.min(MAX_LIGHTS, L.length);
    for (let i = 0; i < r.nLights; i++) {
      lightPos[i * 4] = L[i].x; lightPos[i * 4 + 1] = L[i].y; lightPos[i * 4 + 2] = L[i].z; lightPos[i * 4 + 3] = 1;
      lightCol[i * 3] = L[i].r; lightCol[i * 3 + 1] = L[i].g; lightCol[i * 3 + 2] = L[i].b;
    }
    propsU.timeS = model.timeS || 0;
    propsU.wind = model.wind || 0;

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);

    // ---- the key light's shadow map (kept when only the scenery moved and none of it casts) ----
    if (props.casters !== false || anyChanged || used !== shadowUsed) {
    shadowUsed = props.casters === false ? used : -1;
    r.shadow.begin();
    gl.colorMask(false, false, false, false);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(2.0, 4.0);
    r.pDepth.use();
    gl.uniformMatrix4fv(r.pDepth.u.uVP, false, lightVP);
    gl.uniformMatrix4fv(r.pDepth.u.uModel, false, ident);
    r.board.draw();
    if (used) r.bags.draw(gl.TRIANGLES, used * mesher.I, 0);
    propsU.viewProj = lightVP;
    propsU.depth = r.pDepth;
    props.draw('shadow', propsU, model);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.colorMask(true, true, true, true);
    }

    // ---- the picture ----
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(st.clear[0], st.clear[1], st.clear[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    pictureMatrix(cam, 0.05, geo.shift ? 400 : 40, picM); // the Far view sees to the horizon
    const turn = cam.far ? heldTurn(model.lane) : null;
    screenMatrix(turn ? heldLane(model.lane, turn.odd, heldL) : model.lane, cw, ch, scrM);
    mul4(scrM, picM, vpM);
    eye[0] = cam.ex; eye[1] = cam.ey; eye[2] = cam.ez;

    propsU.geo = geo;
    propsU.cam = cam;
    if (st.id !== 'yard') {
      // the place's own floor
      propsU.viewProj = vpM;
      props.drawGround(propsU, model);
    } else {
    // the lawn
    const g = st.pGround;
    g.use();
    setLighting(g);
    gl.uniformMatrix4fv(g.u.uVP, false, vpM);
    kit.bindTexture(g.u.uGrass, 0, st.grassTex);
    kit.bindTexture(g.u.uField, 1, st.field);
    const fr = st.fieldRect;
    gl.uniform4f(g.u.uFieldRect, fr[0], fr[1], fr[2], fr[3]);
    gl.uniform4f(g.u.uBoard, geo.boardX0, geo.boardY0, geo.boardX1, geo.boardY1);
    gl.uniform3f(g.u.uHoleG, geo.holeX, geo.holeY, geo.holeR);
    gl.uniform4f(g.u.uDeckN, geo.ny, geo.nz, geo.holeZ, 0);
    gl.uniform1f(g.u.uFoul, model.foulFlash || 0);
    gl.uniform1f(g.u.uHoleGlow, model.holeGlow || 0);
    gl.uniform3fv(g.u.uGrassBase, st.grassLin.base);
    gl.uniform3fv(g.u.uDry, st.grassLin.dry);
    gl.uniform3fv(g.u.uLush, st.grassLin.lush);
    gl.uniform3fv(g.u.uSoil, st.grassLin.soil);
    gl.uniform3fv(g.u.uChalk, st.grassLin.chalk);
    gl.uniform3fv(g.u.uFoulGlow, GRASS.foulGlow);
    gl.uniform3fv(g.u.uLeaf, st.grassLin.leaves);
    st.ground.draw();
    }

    // the board
    const b = r.pBoard;
    b.use();
    setLighting(b);
    gl.uniformMatrix4fv(b.u.uVP, false, vpM);
    kit.bindTexture(b.u.uDeck, 0, r.deckTex);
    kit.bindTexture(b.u.uGlow, 1, r.glowTex);
    gl.uniform3fv(b.u.uEdgeGlow, frameGlow(lookI));
    gl.uniform1f(b.u.uSpace, SCHEMES[lookI].glow ? 1 : 0);
    gl.uniform1f(b.u.uGlowK, props.glow == null ? 1 : props.glow);
    const F = deckFrame(geo);
    gl.uniform4f(b.u.uDeckDim, F.w, F.len, F.sh, geo.holeR);
    const ff = frameFinish(lookI);
    gl.uniform4f(b.u.uFrameFin, Math.pow(ff[0], 2.2), Math.pow(ff[1], 2.2), Math.pow(ff[2], 2.2), ff[3]);
    gl.uniform1f(b.u.uClear, SCHEMES[lookI].clear ? 1 : 0);
    gl.uniform1f(b.u.uHoleGlow, model.holeGlow || 0);
    r.board.draw();

    // the bags
    if (used) drawBags(vpM, -1e9, 1);

    propsU.viewProj = vpM;
    props.draw('colour', propsU, model);
    if (st.backdrop) st.backdrop.draw(propsU);
    if (turn && turn.dim > 0) {
      if (!r.pDim) {
        r.pDim = kit.program(VS_DIM, FS_DIM);
        r.dimQuad = kit.mesh({ position: new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), index: new Uint16Array([0, 1, 2, 2, 1, 3]) });
      }
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      r.pDim.use();
      gl.uniform1f(r.pDim.u.uA, turn.dim);
      r.dimQuad.draw();
      gl.disable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
    }
    gl.bindVertexArray(null);
  }

  init();
  // linear colours the lawn shader wants, made once
  function grassLin() {
    const l = (c) => new Float32Array(lin(c));
    const leaves = new Float32Array(12);
    GRASS.leaves.forEach((c, i) => leaves.set(lin(c), i * 3));
    return { base: l(GRASS.base), dry: l(GRASS.dry), lush: l(GRASS.lush), soil: l(GRASS.soil), chalk: l(GRASS.chalk), leaves };
  }

  const view = {
    /** CSS px and the device pixel ratio (the backing store is capped at 2x). */
    resize(w, h, ratio) {
      cw = w; ch = h; dpr = Math.min(2, ratio || 1);
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      canvas.style.width = w + 'px';
      canvas.style.height = h + 'px';
      dirty = true;
    },
    /** The yard and the camera (again after a tuning or size change). */
    setScene(g, c, z) {
      // a new hole, or a board that stands somewhere else (the Far view): the board and the place are built again
      const hole = !geo || geo.holeR !== g.holeR || geo.boardY0 !== g.boardY0;
      geo = g; cam = c; zone = z || handZone(c);
      {
        // halfway from the rack to the foul line, its outer edge just inside the picture's right side
        const y = zone.rackY * 0.5;
        const v = project(cam, 0, y, 0, tmpP).v;
        const edge = unproject(cam, cam.W, v, 0);
        pileAt.y = y;
        pileAt.x = edge.ok ? Math.max(0.2, edge.x - geo.bagSide * 0.62) : 0.31;
      }
      if (res && (hole || !res.board)) buildScene();
      dirty = true;
    },
    /** The scene (LOOKS index): the board's paint, and the place, light and ambience that go with it. */
    setLook(i) {
      const n = Math.max(0, Math.min(LOOKS.length - 1, i | 0));
      if (n === lookI) return;
      lookI = n;
      if (res && geo) makePaint();
      if (res && res.cloth && bagStyles(n) !== clothSet) {
        res.cloth.dispose();
        res.cloth = makeCloth();
      }
      // the scene is the place too: the old place's scenery is freed when the new one is first drawn
      placeI = placeId(LOOK_PLACE[n]);
      dirty = true;
    },
    get look() { return lookI; },
    /** Where the other seat's waiting bags are piled (model.pileAt overrides it). */
    get pileAt() { return pileAt; },
    /**
     * Where the game is played: 'yard' | 'arcade' | 'beach' (unknown names are the yard). Cheap to
     * call at any time: the place's meshes and textures are made on the next draw, and the last
     * place's are freed.
     */
    setPlace(name) {
      const id = placeId(name);
      if (id === placeI) return;
      placeI = id;
      dirty = true;
    },
    get place() { return placeI; },
    draw,
    /**
     * Which waiting bag is under screen px (sx, sy) (CSS px on this canvas)?
     * @returns {{ kind: 'rack', index: number } | null}
     */
    pick(model, sx, sy) {
      if (!cam || !model || !model.lane || !model.rack || !geo) return null;
      model.lane.screenToLane(sx, sy, tmpL);
      let best = -1, bd = Infinity;
      for (let i = 0; i < model.rack.length; i++) {
        const r = model.rack[i];
        project(cam, r.x, r.y, geo.bagR, tmpP);
        const rad = scaleAt(cam, r.x, r.y, geo.bagR) * geo.bagSide * 0.62;
        const d = Math.hypot(tmpP.u - tmpL.x, tmpP.v - tmpL.y);
        if (d < rad && d < bd) { bd = d; best = i; }
      }
      return best < 0 ? null : { kind: 'rack', index: best };
    },
    /** Draw on the next call even if nothing changed. */
    invalidate() { dirty = true; },
    get kit() { return kit; },
    dispose() {
      if (res) dropStage();
      if (kit) kit.dispose();
      res = null;
      kit = null;
    },
  };
  return view;
}
