// Skee Ball in 3D: the view. The whole machine as real lit geometry in hand-written WebGL2
// (gl/kit.js): the red-corked lane and its hop, the yellow rails, the tilted target board with its
// seven rings (walls, lit trims, holes with a dark throat), the net cage, the hood with its sign,
// pink score digits and chasing bulbs, the ball return with the waiting balls, the cabinet down to
// the floor and its worn front, the arcade carpet and the dark room with its neon cabinets round it.
// A warm key light with a shadow map (the ball's shadow on the lane and the board reads its
// height), the lamps' own glow, a soft vignette, ACES tone mapping and gamma as games/hoops/view.js.
// See docs/rec-room/CONTRACT-skee3d.md sections 6 and 8.
//
//   const view = createView({ canvas, geo, tuning, look });
//   view.resize(cssW, cssH, dpr);              the SCREEN's size: the picture (cam.W x cam.L) is centred in it
//   view.setLights(lights);                    a lights.js object; draw reads its `state`
//   view.setDisplay(displayText({...}));       what the front's result window says
//   view.draw(cam, scene);                     scene = { balls: [{ p, q, wood? }], waiting, score, ballsLeft, time,
//                                                         front?: 0..1 (the glide to the front), locked? }
//   view.stats                                 { calls, tris } of the last frame
//   view.dispose();
//
// `cam` is a camera.js camera ({ W, L, F, cx, cy, ex, ey, ez, f, u, r }): the picture is as tall as the
// screen and centred; on a screen wider than the picture the room goes on at the sides. Nothing is
// allocated per frame. `look` = { shadow: 2048 (shadow map size), dprMax: 2, pixels: 3e6 (backing
// store cap), neighbours: true, vignette: 0.45, weather: 1 }.

import { createKit, mat4, canvas2d } from '../../gl/kit.js';
import { pictureMatrix } from './camera.js';
import { geometry } from './tuning.js';
import { MAT, buildMachine, buildProps, paintLane, paintBoard, paintNumbers, paintFace, paintCarpet, hoodLayout, CAB } from './machine.js';
import { paintDuoArt, paintDuoNumbers, duoArtMaps, duoRack, duoControls } from './duoart.js';
import { FRONT, dispenserFace, paintFrontWear, paintSteel, paintLabels, paintDisplay, displayText, LABEL_ROWS } from './front.js';
import { ballGeometry, BALL_GLSL, WOOD_COUNT } from './ballart.js';
import { LIGHT, PAL, NEON, lin, hex } from './theme.js';

export const MAX_BALLS = 4; // balls that occlude and are lit by the others (more are drawn)
const MAX_LIGHTS = 6;
const NOISE_SIZE = 512;
const NB_KEY = 0.2;
const NB_DIM = 0.55; // and their whole picture is dimmed to this, so a neighbour is never brighter than ours // the neighbours' machines are lit less

// ---------------------------------------------------------------------------------------------
// GLSL

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;
`;

const NOISE = `
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y); }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

const LIGHTING = `
uniform vec3 uEye;
uniform vec3 uKDir;
uniform vec3 uKCol;
uniform vec4 uPool;       // the spot's pool: centre and radius (machine frame)
uniform float uMachineX;  // this machine's offset along x (the neighbours)
uniform float uKeyK;      // the spot's strength over this machine
uniform float uDim;       // the room dimmed for the last ball
uniform vec3 uSky;
uniform vec3 uGround;
uniform vec3 uEnvTop;
uniform vec3 uEnvHorizon;
uniform vec3 uEnvSpot;
uniform vec3 uNeonA;
uniform vec3 uNeonB;
uniform float uExposure;
uniform vec3 uFog;
uniform float uFogK;
uniform float uNbK;       // 1, or less for a neighbouring machine
uniform vec3 uRes;        // the backing store's size, and the vignette
uniform mat4 uShVP;
uniform sampler2DShadow uShMap;
uniform float uShTexel;
uniform float uShSoft;
uniform float uShOn;
uniform vec4 uLPos[${MAX_LIGHTS}];
uniform vec3 uLCol[${MAX_LIGHTS}];
uniform vec4 uBall[${MAX_BALLS}];  // the balls: centre, radius (0: none)
uniform int uBallN;
uniform vec4 uNeonP[6];   // the room's neon: position, 1
uniform vec3 uNeonC[6];
uniform float uTime;

const vec2 VOGEL[8] = vec2[8](
  vec2(0.25, 0.0), vec2(-0.33, 0.3), vec2(0.06, -0.55), vec2(0.42, 0.5),
  vec2(-0.72, -0.12), vec2(0.7, -0.45), vec2(-0.3, 0.86), vec2(-0.34, -0.9));

float keyShadow(vec3 P, vec3 N) {
  if (uShOn < 0.5) return 1.0;
  float ndl = dot(N, uKDir);
  vec3 q = P + N * (0.0016 + 0.004 * (1.0 - clamp(ndl, 0.0, 1.0)));
  vec4 lc = uShVP * vec4(q, 1.0);
  vec3 sc = lc.xyz * 0.5 + 0.5;
  if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0) return 1.0;
  float a = ign(gl_FragCoord.xy) * 6.2831853;
  mat2 rot = mat2(cos(a), sin(a), -sin(a), cos(a));
  float r = uShSoft * uShTexel;
  float s = 0.0;
  for (int i = 0; i < 8; i++) s += texture(uShMap, vec3(sc.xy + rot * VOGEL[i] * r, sc.z - 0.0004));
  return s / 8.0;
}

// The balls' own darkness on what is near them: the sky a sphere hides from a surface point.
float ballOcc(vec3 P, vec3 N, int self) {
  float occ = 0.0;
  for (int i = 0; i < ${MAX_BALLS}; i++) {
    if (i >= uBallN) break;
    if (i == self) continue;
    vec4 b = uBall[i];
    vec3 d = b.xyz - P;
    float l2 = max(dot(d, d), b.w * b.w);
    float l = sqrt(l2);
    occ += b.w * b.w / l2 * clamp(dot(N, d / l) * 0.8 + 0.2, 0.0, 1.0);
  }
  return clamp(1.0 - occ, 0.0, 1.0);
}

// The warm spot over the machine: full inside its pool, falling off outside. It tightens on the
// board when the room dims for the last ball.
float spot(vec3 P) {
  vec3 c = mix(uPool.xyz, vec3(0.0, 3.0, 0.3), uDim * 0.8) + vec3(uMachineX, 0.0, 0.0);
  vec3 d = P - c;
  vec3 perp = d - uKDir * dot(d, uKDir);
  float r = uPool.w * (1.0 - 0.5 * uDim);
  return 1.0 - smoothstep(r * 0.55, r * 1.25, length(perp));
}

vec3 env(vec3 r) {
  float up = r.z;
  vec3 c = mix(uEnvHorizon, uEnvTop, smoothstep(-0.05, 0.7, up));
  c += uEnvSpot * pow(max(dot(r, uKDir), 0.0), 160.0) * 4.0;
  c += uEnvSpot * 0.04 * pow(max(dot(r, uKDir), 0.0), 8.0);
  float az = atan(r.y, r.x);
  float band = exp(-pow((up - 0.12) * 12.0, 2.0)) * smoothstep(0.1, 0.9, 0.5 + 0.5 * sin(az * 5.0 + 1.0));
  c += mix(uNeonA, uNeonB, 0.5 + 0.5 * sin(az * 2.0)) * band * 0.45;
  return up < -0.08 ? uGround * 1.5 : c;
}

vec3 points(vec3 P, vec3 N, vec3 V, vec3 albedo, float gloss, float specK) {
  vec3 sum = vec3(0.0);
  float sp = mix(16.0, 300.0, gloss);
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    vec3 d = uLPos[i].xyz + vec3(uMachineX, 0.0, 0.0) - P;
    float l2 = dot(d, d);
    vec3 L = d * inversesqrt(l2);
    float ndl = max(dot(N, L), 0.0);
    vec3 H = normalize(L + V);
    float s = pow(max(dot(N, H), 0.0), sp) * specK * (sp + 8.0) / 300.0;
    sum += uLCol[i] / (l2 + abs(uLPos[i].w)) * (albedo * ndl + s * ndl);
  }
  return sum;
}

vec3 shade(vec3 P, vec3 N, vec3 albedo, float gloss, float specK, float ao, float sh) {
  vec3 V = normalize(uEye - P);
  vec3 L = uKDir;
  float k = spot(P) * sh * uKeyK;
  float ndl = max(dot(N, L), 0.0);
  float kd = 1.0 - 0.9 * uDim;
  vec3 col = albedo * uKCol * ndl * k * kd;
  vec3 hemi = mix(uGround, uSky, N.z * 0.5 + 0.5) * (1.0 - 0.6 * uDim);
  col += albedo * hemi * ao;
  vec3 H = normalize(L + V);
  float sp = mix(10.0, 500.0, gloss * gloss);
  col += uKCol * k * kd * ndl * pow(max(dot(N, H), 0.0), sp) * specK * (sp + 8.0) / 80.0;
  float nv = max(dot(N, V), 0.0);
  float fres = 0.04 + 0.96 * pow(1.0 - nv, 5.0);
  col += env(reflect(-V, N)) * fres * specK * mix(0.2, 1.0, gloss) * ao;
  col += points(P, N, V, albedo, gloss, specK);
  // the room dimmed for the last ball: a small warm pool travels with the ball, so it is never lost
  if (uDim > 0.001 && uBallN > 0) {
    vec3 d = uBall[0].xyz + vec3(0.0, -0.05, 0.3) - P;
    float l2 = dot(d, d);
    col += albedo * vec3(1.6, 1.25, 0.85) * uDim * 0.5 * max(dot(N, d * inversesqrt(l2)), 0.0) / (l2 + 0.12);
  }
  return col;
}

// the room's neon, on the floor and the walls
vec3 neonLight(vec3 P, vec3 N) {
  vec3 s = vec3(0.0);
  for (int i = 0; i < 6; i++) {
    vec3 d = uNeonP[i].xyz - P;
    float l2 = dot(d, d);
    s += uNeonC[i] * max(dot(N, d * inversesqrt(l2)), 0.0) / (l2 + 0.6);
  }
  return s;
}

vec4 finish(vec3 c, float dist) {
  float fog = 1.0 - exp(-dist * uFogK);
  c = mix(c, uFog, fog);
  c *= uExposure * uNbK;
  vec3 t = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
  vec2 q = gl_FragCoord.xy / uRes.xy - 0.5;
  t *= 1.0 - uRes.z * dot(q, q) * 1.7;
  t += (ign(gl_FragCoord.xy + 7.0) - 0.5) / 255.0;
  return vec4(pow(clamp(t, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}

vec3 bumpN(vec3 N, vec3 P, float h, float k) {
  vec3 dpx = dFdx(P), dpy = dFdy(P);
  vec3 r1 = cross(dpy, N), r2 = cross(N, dpx);
  float det = dot(dpx, r1);
  vec3 g = (r1 * dFdx(h) + r2 * dFdy(h)) / (abs(det) < 1e-12 ? 1e-12 : det);
  return normalize(N - k * (g - N * dot(N, g)));
}
`;

// the board's frame and the rings, used by the walls, the throats and the board
const BOARDLIB = `
uniform vec3 uBO;
uniform vec3 uBU;
uniform vec3 uBV;
uniform vec3 uBN;
uniform vec4 uRing[7];   // centre u, v, radius, number row
uniform vec4 uHole[7];   // hole centre u, v, radius
uniform float uGlow[7];
uniform float uDuo;      // the two-iPad machine: the classic's look for the rings (no glow at rest, numbers inside the cups)
uniform vec3 uGlowCol;
uniform vec3 uHundredCol;
uniform sampler2D uNoise;
vec3 boardCoords(vec3 L) { vec3 d = L - uBO; return vec3(dot(d, uBU), dot(d, uBV), dot(d, uBN)); }
vec3 glowColor(int i) { return i >= 5 ? uHundredCol : uGlowCol; }
vec4 tx(vec2 p) { return texture(uNoise, p); }
`;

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

const VS_MACH = `${HEAD}
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec2 aUV;
layout(location=3) in vec2 aEx;
uniform mat4 uVP;
uniform mat4 uModel;
out vec3 vPos; out vec3 vLoc; out vec3 vN; out vec2 vUV; flat out vec2 vEx;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vPos = w.xyz; vLoc = aPos; vN = mat3(uModel) * aNrm; vUV = aUV; vEx = aEx;
  gl_Position = uVP * w;
}
`;

const glsl3 = (c) => lin(c).map((v) => v.toFixed(4)).join(', ');

const FS_MACH = `${HEAD}
${NOISE}
${LIGHTING}
${BOARDLIB}
uniform sampler2D uLaneTex;
uniform sampler2D uNumTex;
uniform sampler2D uFaceTex;
uniform sampler2D uGlowTex;
uniform sampler2D uFrontTex;
uniform sampler2D uSteelTex;
uniform sampler2D uLabelTex;
uniform sampler2D uDispTex;
uniform sampler2D uCarpetTex;
uniform vec3 uYellow;
uniform vec3 uRed;
uniform vec3 uCork;
uniform vec3 uCorkDark;
uniform vec3 uCream;
uniform vec3 uInk;
uniform vec3 uDigCol;
uniform vec4 uHood;        // the sign's face: x0, z0, width, height (metres)
uniform vec4 uWinScore;    // the windows (uv): u0, v0, u1, v1
uniform vec4 uWinBalls;
uniform float uDig[4];     // score x3, balls x1: 0..9, 10 blank
uniform vec3 uMarq;        // chase phase (bulbs), level, race
uniform float uBulbN;
uniform float uHoodFlash;
uniform float uNb;         // a neighbour: idle
uniform vec4 uFrontRect;   // the face: x0, x1, z0, z1
uniform vec4 uBtnPlay;
uniform vec4 uBtnLeave;
uniform vec4 uBtnDisp;
uniform vec4 uDoorRect;
uniform vec2 uBtnGlow;     // PLAY AGAIN's light, LEAVE's
uniform float uDispK;
uniform float uLocked;
uniform float uFloorZ;
uniform vec2 uLaneP;       // the foul line's y, the hop's start y
uniform sampler2D uNearTex; // the two-iPad machine: the classic's painting of its near half (duoart.js)
uniform vec2 uNearX;        // uv.x = x * uNearX.x + uNearX.y
uniform vec4 uNearA;        // classic rows: the near end, the hop's start, the lip; the hop's start y
uniform vec4 uNearB;        // the lip's y, the texture's first row and its rows, the lane's half width
uniform float uHoleDepth;
in vec3 vPos; in vec3 vLoc; in vec3 vN; in vec2 vUV; flat in vec2 vEx;
out vec4 fragColor;

float nearRow(float y) { return y <= uNearA.w ? uNearA.x + (uNearA.y - uNearA.x) * y / uNearA.w : uNearA.y + (uNearA.z - uNearA.y) * (y - uNearA.w) / (uNearB.x - uNearA.w); }

const int SEGS[11] = int[11](63, 6, 91, 79, 102, 109, 125, 7, 127, 111, 0);
const vec2 SA[7] = vec2[7](vec2(0.1, 0.95), vec2(0.5, 0.92), vec2(0.5, 0.47), vec2(0.1, 0.05), vec2(0.05, 0.47), vec2(0.05, 0.92), vec2(0.1, 0.5));
const vec2 SB[7] = vec2[7](vec2(0.46, 0.95), vec2(0.5, 0.53), vec2(0.5, 0.08), vec2(0.46, 0.05), vec2(0.05, 0.08), vec2(0.05, 0.53), vec2(0.46, 0.5));
float segD(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }

// seven-segment digits in a window of the sign: returns (lit core + halo, unlit ghost)
vec2 digitsIn(vec2 fuv, vec4 win, int n, int first, vec2 sizeM) {
  vec2 m = (fuv - win.xy) * sizeM;                    // metres from the window's top left
  float ww = (win.z - win.x) * sizeM.x, wh = (win.w - win.y) * sizeM.y;
  if (m.x < 0.0 || m.y < 0.0 || m.x > ww || m.y > wh) return vec2(0.0);
  float dh = wh * 0.8, dw = dh * 0.55;
  float pitch = ww / float(n);
  float cell = floor(m.x / pitch);
  vec2 p;
  p.x = ((m.x - (cell + 0.5) * pitch) / dw + 0.5) * 0.55;
  p.y = 0.5 - (m.y - wh * 0.5) / dh;
  p.x -= (p.y - 0.5) * 0.09;
  int code = int(uDig[first + int(cell)] + 0.5);
  int sg = SEGS[clamp(code, 0, 10)];
  float dl = 9.0, da = 9.0;
  for (int s = 0; s < 7; s++) {
    float d = segD(p, SA[s], SB[s]);
    da = min(da, d);
    if (((sg >> s) & 1) == 1) dl = min(dl, d);
  }
  float w = 0.055;
  float aa = fwidth(p.x) * 1.4 + 0.004;
  float core = 1.0 - smoothstep(w - aa, w + aa, dl);
  float halo = exp(-max(dl - w, 0.0) * 18.0) * 0.28 + exp(-max(dl - w, 0.0) * 5.0) * 0.05;
  float ghost = 1.0 - smoothstep(w - aa, w + aa, da);
  return vec2(core + halo, ghost);
}

vec2 triUV(vec3 L, vec3 N) { vec3 a = abs(N); return a.z > 0.6 ? L.xy : (a.x > 0.6 ? L.yz : L.xz); }

void main() {
  int mat = int(vEx.x + 0.5);
  float param = vEx.y;
  vec3 N0 = normalize(vN);
  vec3 Vv = normalize(uEye - vPos);
  vec3 N = N0;
  vec3 albedo = vec3(0.5);
  float gloss = 0.2, specK = 0.1, ao = 1.0, h = 0.0, bk = 0.0;
  vec3 emit = vec3(0.0);
  vec3 L = vLoc;
  float dist = length(uEye - vPos);

  if (mat == ${MAT.CLASSIC}) {
    // the classic machine's own painting (cork, chevrons, foul line, rails, plates, chute), lit for real
    vec2 nuv = vec2(L.x * uNearX.x + uNearX.y, (nearRow(L.y) - uNearB.y) / uNearB.z);
    albedo = texture(uNearTex, nuv).rgb;
    float f1 = tx(L.xy * 38.0).g, f3 = tx(L.xy * 110.0).a;
    bool rail = abs(L.x) > uNearB.w + 0.002;
    if (rail) {
      // enamel: glossy, a fine orange peel
      albedo *= 0.96 + 0.08 * f1;
      gloss = 0.6; specK = 0.3;
      h = f3 * 0.3; bk = 0.00015;
    } else {
      // cork: matte, a little grain to catch the light
      albedo *= 0.92 + 0.16 * f1;
      gloss = 0.15; specK = 0.06;
      h = f1 * 0.6 + f3 * 0.4; bk = 0.0003;
    }
  } else if (mat == ${MAT.LANE}) {
    // the runway's carpet: deep red wool, painted wear (dark patches, chevrons, the foul line) from the
    // lane texture, the pile's grain from the mipmapped noise so nothing shimmers at a grazing angle
    vec3 base = texture(uLaneTex, vUV).rgb;
    float f1 = tx(L.xy * 38.0).g;
    float f2 = tx(L.xy * 8.0).r;
    float f3 = tx(L.xy * 110.0).a;
    float lie = tx(vec2(L.x * 70.0, L.y * 9.0)).b;
    albedo = base * (0.8 + 0.3 * f1) * (0.9 + 0.2 * f2) * (0.94 + 0.12 * f3) * (0.92 + 0.16 * lie);
    // the pale paint: three chevrons before the hop and the foul line, crisp at any distance, worn through to the red
    {
      vec2 p = L.xy;
      float yc = uLaneP.y - 0.36;
      float dc = 9.0;
      for (int k = 0; k < 3; k++) {
        float y0 = yc + float(k) * 0.1;
        vec2 a = vec2(-0.16, y0 - 0.075), b = vec2(0.0, y0), c = vec2(0.16, y0 - 0.075);
        dc = min(dc, min(segD(p, a, b), segD(p, b, c)));
      }
      float aaw = max(fwidth(p.x), fwidth(p.y)) * 0.8 + 1e-4;
      float chevC = 1.0 - smoothstep(0.015 - aaw, 0.015 + aaw, dc);
      float foul = 1.0 - smoothstep(0.0075 - aaw, 0.0075 + aaw, abs(p.y - uLaneP.x));
      float worn = tx(p * 26.0).g * 0.7 + tx(p * 95.0).a * 0.35 + tx(p * 6.0).r * 0.3;
      float paintK = chevC * smoothstep(0.34, 0.62, worn + 0.14) * 0.72 + foul * smoothstep(0.3, 0.55, worn + 0.18) * (0.78 - 0.4 * smoothstep(0.1, 0.0, abs(p.x)));
      albedo = mix(albedo, vec3(0.6, 0.4, 0.33) * (0.85 + 0.3 * f1), paintK);
    }
    gloss = 0.2; specK = 0.1;
    h = f1 * 0.6 + lie * 0.4; bk = 0.0004;
  } else if (mat == ${MAT.YELLOW} || mat == ${MAT.RED}) {
    // enamel on wood and steel: chipped to the primer at the edges, rubbed to bare metal at the corners,
    // grimy low down, a little dust everywhere
    vec2 q = triUV(L, N0);
    float edge = 1.0 - max(max(abs(N0.x), abs(N0.y)), abs(N0.z));
    float n1 = tx(q * 7.0).r, n2 = tx(q * 29.0).g, n3 = tx(q * 130.0).a, n4 = tx(q * 2.2).b;
    float st = texture(uSteelTex, q * 3.1).r;
    // enamel on steel: a warm paint, patchy where it has faded and been wiped, always a little dirty
    vec3 base = (mat == ${MAT.YELLOW} ? uYellow : uRed) * (0.78 + 0.36 * n4) * (0.9 + 0.2 * n2);
    float chipN = n1 * 0.5 + n2 * 0.5;
    float chip = smoothstep(0.72 - edge * 1.3, 0.78 - edge * 1.3, chipN);
    float bare = chip * smoothstep(0.84 - edge * 1.4, 0.9 - edge * 1.4, chipN + n3 * 0.15);
    // hairline scratches that cut to the metal, and pale scuffs
    float scr = smoothstep(0.8, 0.96, st) * smoothstep(0.35, 0.6, n1);
    vec3 primer = vec3(0.07, 0.05, 0.034);
    albedo = mix(base, primer, chip * 0.92);
    albedo = mix(albedo, vec3(0.34, 0.33, 0.31) * (0.6 + 0.6 * n3), max(bare, scr * 0.7));
    float grime = smoothstep(0.1, -0.5, L.z) * 0.5 * (0.5 + n1);
    if (L.y > 0.0 && L.y < 2.8 && abs(N0.x) > 0.7 && L.z < 0.12) grime = max(grime, 0.5 * smoothstep(0.1, 0.0, L.z) + 0.3 * n1 * step(L.z, 0.11)); // rubber marks on the rail's flank
    // dirt that gathers where the lane meets the rails, and streaks of old grease on the tops
    float rail = abs(abs(L.x) - 0.325);
    if (abs(N0.z) > 0.6 && L.y < 2.7) grime = max(grime, 0.28 * smoothstep(0.03, 0.0, rail - 0.03) * (0.4 + n1));
    grime = max(grime, 0.2 * smoothstep(0.55, 0.85, n4 * 0.6 + n1 * 0.5));
    albedo = mix(albedo, vec3(0.04, 0.032, 0.024), grime * (1.0 - bare * 0.6));
    albedo = mix(albedo, albedo * vec3(0.8, 0.72, 0.55), 0.35 * n4 * (1.0 - chip));
    gloss = mix(0.62, 0.2, max(chip, grime));
    specK = mix(0.42, 0.08, max(chip, grime)); specK = mix(specK, 0.7, max(bare, scr * 0.5));
    h = chip * 0.5 + st * 0.2; bk = 0.0003;
    if (param > 0.5 && param < 1.5 && abs(N0.z) > 0.6 && L.z > 0.09) {
      // a worn steel nosing along the rail's inner edge
      float nose = 1.0 - smoothstep(0.0035, 0.0048, abs(L.x) - 0.26);
      nose *= step(0.26, abs(L.x));
      albedo = mix(albedo, vec3(0.36, 0.36, 0.35) * (0.7 + 0.6 * st), nose);
      gloss = mix(gloss, 0.8, nose); specK = mix(specK, 0.9, nose);
      // the rail's rivets
      vec2 rc = vec2(abs(L.x) - 0.29, mod(L.y + 0.0225, 0.045) - 0.0225);
      float d = length(rc);
      float rv = 1.0 - smoothstep(0.0048, 0.0058, d);
      albedo = mix(albedo, vec3(0.3, 0.29, 0.27) * (0.7 + 0.5 * n3), rv);
      gloss = mix(gloss, 0.6, rv); specK = mix(specK, 0.7, rv);
      h = rv * 0.8; bk = 0.0006;
    }
  } else if (mat == ${MAT.RING}) {
    // cream enamel on the ring walls: grimy at the foot, chipped on the rim, the numbers inked on
    vec3 bp = boardCoords(L);
    vec2 q = triUV(L, N0);
    float n1 = tx(q * 9.0).r, n2 = tx(q * 40.0).g, n3 = tx(q * 140.0).a;
    vec3 cream = uCream * (0.9 + 0.16 * n2);
    float hh = bp.z;
    float rim = smoothstep(0.052, 0.067, hh);
    float chip = smoothstep(0.64, 0.74, n1 * 0.6 + n2 * 0.4) * (0.35 + 0.65 * rim);
    float dirt = smoothstep(0.03, 0.0, hh) * (0.55 + 0.4 * n1);
    albedo = mix(cream, vec3(0.1, 0.085, 0.07), chip * 0.85);
    albedo = mix(albedo, vec3(0.19, 0.15, 0.1), dirt * 0.6);
    albedo = mix(albedo, vec3(0.45, 0.38, 0.26), 0.12 * n1);
    float mask = 0.0;
    int ri = int(param + 0.5);
    if (ri < 7) {
      vec4 rg = uRing[ri];
      vec2 rd = bp.xy - rg.xy;
      float ang = atan(rd.y, rd.x);
      vec3 nb = vec3(dot(N0, uBU), dot(N0, uBV), dot(N0, uBN));
      float rdl = length(rd) + 1e-5;
      float radial = dot(nb.xy, rd / rdl);
      float numW = (uDuo > 0.5 && uDuo < 1.5) ? (rg.w > 4.5 ? 0.085 : 0.062) : (rg.w > 4.5 ? 0.125 : 0.11);
      float hs = numW / (2.0 * rg.z);
      float hn = (uDuo > 0.5 && uDuo < 1.5) ? (hh - 0.004) / 0.05 : (hh - 0.006) / 0.057;
      float row = rg.w;
      float t = -1.0;
      if (radial > 0.75 && abs(nb.z) < 0.6) t = (ang + 1.5707963) / (2.0 * hs) + 0.5;           // near side, outside
      else if (radial < -0.75 && ri >= 2 && ri < 5 && abs(nb.z) < 0.6) t = 0.5 - (ang - 1.5707963) / (2.0 * hs); // far wall inside: seen from the lane
      if (t > 0.0 && t < 1.0 && hn > 0.0 && hn < 1.0) mask = texture(uNumTex, vec2(t, (row + 1.0 - hn) / 6.0)).r;
      mask *= 0.96 * (1.0 - 0.3 * smoothstep(0.6, 0.85, n2));
      if (uDuo > 0.5 && uDuo < 1.5) mask = 0.0; // the two-iPad machine prints each number on its cup's floor, where the camera can read it (the low 'Standing' view, uDuo 2, cannot see a floor: the walls carry them)
      float g = uGlow[ri];
      emit = glowColor(ri) * max(g - 0.1, 0.0) * 1.5 * smoothstep(0.02, 0.068, hh);
    }
    albedo = mix(albedo, uInk, mask);
    gloss = mix(0.5, 0.25, max(dirt, chip)); specK = 0.35 * (1.0 - mask * 0.5);
    h = n2 * 0.4 + n3 * 0.2; bk = 0.0006;
  } else if (mat == ${MAT.TRIM}) {
    // the cap of a ring wall: dulled aluminium with a lamp under it
    int ri = int(param + 0.5);
    float n2 = tx(L.xy * 60.0).g;
    albedo = vec3(0.48, 0.49, 0.5) * (0.7 + 0.5 * n2);
    gloss = 0.7; specK = 0.8;
    float g = uGlow[ri];
    if (uDuo > 0.5) g = max(g - 0.1, 0.0); // the classic's rings do not glow at rest
    emit = glowColor(ri) * g * 2.6;
    // a lit trim also shows in its own surface: the milky cap
    albedo = mix(albedo, glowColor(ri) * 0.7, clamp(g * 0.5, 0.0, 0.8));
  } else if (mat == ${MAT.THROAT}) {
    // a hole's throat: dark, a lamp's spill high on its wall
    int ri = int(param + 0.5);
    vec3 bp = boardCoords(L);
    float dep = clamp(-bp.z, 0.0, 0.3);
    float g = uGlow[ri];
    if (uDuo > 0.5) {
      // the classic's cup: shallow. The wall is the board's paint just inside the rim, going dark toward the bottom;
      // the bottom is lit and carries the ring's number in the classic's lettering
      float t = clamp(dep / uHoleDepth, 0.0, 1.0);
      vec3 wc0 = vec3(0.44, 0.48, 0.38), wc1 = vec3(0.13, 0.16, 0.12);
      albedo = mix(wc0, wc1, pow(t, 0.7));
      float floorK = smoothstep(0.9, 0.98, t) * smoothstep(0.6, 0.9, abs(dot(N0, uBN)));
      vec2 rd = bp.xy - uHole[ri].xy;
      float R = uHole[ri].z;
      // the near wall hides the near part of the floor: the part in view is a lens, as long along the view as the cup is
      // wide less what the wall hides (the wall's height and the depth, over the view's rise); the number sits in the lens
      vec3 ev = boardCoords(uEye) - bp;
      vec2 hid = ev.xy * (0.068 + uHoleDepth) / max(ev.z, 0.05);
      float nh = min(min(R < 0.06 ? 1.4 * R : 1.7 * R, 0.115) * 1.14 / 1.73, 0.92 * max(2.0 * R - length(hid), 0.02));
      float nw = nh * 1.73;
      vec2 st = (bp.xy - (uHole[ri].xy - 0.5 * hid)) / vec2(nw, nh) + 0.5;
      float mask = 0.0;
      if (st.x > 0.03 && st.x < 0.97 && st.y > 0.06 && st.y < 0.94) mask = texture(uNumTex, vec2(st.x, (uRing[ri].w + 1.0 - st.y) / 6.0)).r;
      vec3 fl = vec3(0.34, 0.38, 0.30) * (0.8 + 0.3 * tx(L.xy * 30.0).g);
      fl *= 1.0 - 0.45 * smoothstep(R * 0.55, R * 1.0, length(rd));
      albedo = mix(albedo, mix(fl, uInk, mask * 0.95), floorK);
      gloss = 0.3; specK = 0.1;
      float gg = max(g - 0.1, 0.0);
      emit = glowColor(ri) * gg * (1.9 * exp(-dep * 26.0) + 0.1 * exp(-dep * 6.0)) * (1.0 - 0.8 * mask * floorK); // the number stays dark in the flash
      emit += albedo * mix(0.5, 0.75, floorK); // lit from the room: the cup is shallow, its bottom is in the light, not black
      ao = mix(1.0, 0.55, t * (1.0 - floorK * 0.6));
    } else {
    // a shallow cup, as the classic paints it: the board's paint just inside the rim, dark green-grey going
    // down, black at the floor
    float t = pow(clamp(dep / uHoleDepth, 0.0, 1.0), 0.8);
    vec3 c0 = vec3(0.41, 0.44, 0.33), c1 = vec3(0.09, 0.12, 0.09), c2 = vec3(0.012, 0.016, 0.015), c3 = vec3(0.0);
    vec3 hc = t < 0.3 ? mix(c0, c1, t / 0.3) : t < 0.75 ? mix(c1, c2, (t - 0.3) / 0.45) : mix(c2, c3, (t - 0.75) / 0.25);
    albedo = hc * (0.7 + 0.6 * tx(L.xy * 40.0).g);
    gloss = 0.3; specK = 0.1;
    emit = glowColor(ri) * g * (1.9 * exp(-dep * 26.0) + 0.1 * exp(-dep * 6.0));
    ao = mix(1.0, 0.25, t);
    }
  } else if (mat == ${MAT.STEEL}) {
    vec2 q = triUV(L, N0);
    float st = texture(uSteelTex, q * 2.4).r;
    albedo = vec3(0.55, 0.56, 0.6) * (0.55 + 0.65 * st * st * 2.0);
    gloss = 0.86; specK = 1.0;
    if (param > 2.5) { albedo = vec3(0.16, 0.155, 0.145) * (0.6 + 0.6 * vnoise(L.xz * 900.0)); gloss = 0.45; specK = 0.35; }
    else if (param > 1.5) { albedo = vec3(0.022, 0.022, 0.026) * (0.7 + 0.6 * st); gloss = 0.5; specK = 0.35; }
    else if (param > 0.5) { albedo *= 0.32; gloss = 0.78; specK = 0.6; }
    h = st; bk = 0.00015;
  } else if (mat == ${MAT.FRONT}) {
    // the front's enamel, worn by the masks: thin where hands go, chipped to primer and metal at the
    // edges and at shoe height, grime in the corners and under every ledge, pale scratches and scuffs
    vec2 fuv = vec2((L.x - uFrontRect.x) / (uFrontRect.y - uFrontRect.x), (uFrontRect.w - L.z) / (uFrontRect.w - uFrontRect.z));
    vec3 wm = texture(uFrontTex, fuv).rgb;
    float keep = wm.r, grime = wm.g, marks = wm.b;
    vec3 enamel = uRed * (0.9 + 0.14 * vnoise(L.xz * 40.0)) * (0.88 + 0.16 * tx(L.xz * 5.0).r);
    vec3 primer = vec3(0.13, 0.12, 0.11) * (0.8 + 0.4 * vnoise(L.xz * 300.0));
    vec3 metal = vec3(0.4, 0.4, 0.42) * (0.75 + 0.4 * vnoise(L.xz * 500.0));
    float bare = smoothstep(0.22, 0.06, keep);
    albedo = mix(enamel, enamel * 0.62 + primer * 0.3, smoothstep(0.9, 0.55, keep));
    albedo = mix(albedo, primer, smoothstep(0.5, 0.38, keep));
    albedo = mix(albedo, metal, bare);
    float dust = (0.12 + 0.2 * smoothstep(-0.3, -0.75, L.z)) * (0.6 + 0.8 * tx(L.xz * 9.0).g);
    albedo = mix(albedo, vec3(0.16, 0.12, 0.1), dust * (1.0 - bare));
    albedo = mix(albedo, vec3(0.022, 0.018, 0.015), grime * 0.88);
    albedo = mix(albedo, vec3(0.6, 0.56, 0.5), marks * 0.5);
    gloss = mix(0.72, 0.25, max(max(grime, dust * 1.2), smoothstep(0.95, 0.45, keep)));
    gloss = mix(gloss, 0.62, bare);
    specK = mix(0.5, 0.06, grime) * (1.0 - marks * 0.5);
    specK = mix(specK, 0.55, bare);
    h = keep * 0.7 + marks * 0.15 - grime * 0.1; bk = 0.0003;
  } else if (mat == ${MAT.WORN}) {
    // steel that has been kicked and keyed: brushed grain, scratches, dull where hands and rags went
    float st = texture(uSteelTex, vec2(L.x, L.z) * 2.4 + vec2(0.0, L.y * 4.0)).r;
    vec2 fuv = vec2((L.x - uFrontRect.x) / (uFrontRect.y - uFrontRect.x), (uFrontRect.w - L.z) / (uFrontRect.w - uFrontRect.z));
    vec3 wm = texture(uFrontTex, fuv).rgb;
    float kick = param > 0.5 && param < 1.5 ? 1.0 : 0.0;
    albedo = vec3(0.2, 0.205, 0.22) * (0.25 + 2.4 * st * st);
    if (param > 1.5 && param < 2.5) {
      vec4 dr = uDoorRect;
      vec2 duv = vec2((L.x - dr.x) / (dr.y - dr.x), (L.z - dr.z) / (dr.w - dr.z));
      float e = min(min(duv.x, 1.0 - duv.x), min(duv.y, 1.0 - duv.y));
      float through = smoothstep(0.7, 0.8, tx(L.xz * 8.0).g * 0.8 + (1.0 - smoothstep(0.0, 0.05, e)) * 0.45 + wm.b * 0.6);
      albedo = mix(vec3(0.018, 0.018, 0.02) * (0.8 + 0.4 * st), albedo, through);
    }
    albedo = mix(albedo, vec3(0.02, 0.018, 0.016), wm.g * (0.55 + 0.35 * kick));
    albedo = mix(albedo, vec3(0.7), wm.b * 0.45 * kick);
    gloss = mix(0.74, 0.3, wm.g) * (0.7 + 0.3 * st);
    specK = mix(0.9, 0.18, wm.g);
    if (kick > 0.5) { gloss *= 0.75; specK *= 0.55; }
    h = st; bk = 0.00012;
  } else if (mat == ${MAT.HOOD}) {
    // the sign: lettering and glass painted on, lit from behind; the score and the balls left in
    // seven-segment pink, drawn in the scene
    vec2 fuv = vec2((L.x - uHood.x) / uHood.z, 1.0 - (L.z - uHood.y) / uHood.w);
    vec3 face = texture(uFaceTex, fuv).rgb;
    float glow = texture(uGlowTex, fuv).r;
    albedo = face;
    gloss = 0.88; specK = 0.55;
    float lamp = (0.85 + 0.15 * uMarq.y) * (1.0 + uHoodFlash * 0.8);
    emit = face * glow * 1.15 * lamp;
    vec2 sizeM = uHood.zw;
    vec2 a = digitsIn(fuv, uWinScore, 3, 0, sizeM);
    vec2 b = digitsIn(fuv, uWinBalls, 1, 3, sizeM);
    float lit = max(a.x, b.x);
    float ghost = max(a.y, b.y);
    albedo = mix(albedo, vec3(0.06, 0.012, 0.03), ghost * 0.9);
    emit += uDigCol * lit * (1.0 + uHoodFlash * 0.9);
    float sc = tx(fuv * vec2(6.0, 3.0)).g;
    gloss = mix(gloss, 0.6, smoothstep(0.55, 0.9, sc));
  } else if (mat == ${MAT.BULB}) {
    float p = param * uBulbN;
    float d = mod(p - uMarq.x, 6.0) / 6.0;
    float pulse = smoothstep(0.5, 0.36, d);
    if (uMarq.z > 0.5) pulse = mix(pulse, step(0.5, fract(uTime * 14.0 + p * 0.07)), 0.55);
    float on = (0.1 + 0.9 * pulse) * uMarq.y;
    if (uNb > 0.5) on = (0.1 + 0.9 * smoothstep(0.5, 0.36, mod(p - uTime * 2.0, 6.0) / 6.0)) * 0.5;
    albedo = vec3(0.7, 0.62, 0.45);
    gloss = 0.92; specK = 0.7;
    emit = vec3(${glsl3(LIGHT.bulbCol.map((v) => Math.pow(v, 1 / 2.2)))}) * on * 1.4 * (1.0 + uHoodFlash * 0.5);
  } else if (mat == ${MAT.DISPLAY}) {
    // the result window: amber neon behind scratched, hazy glass
    vec3 dt = texture(uDispTex, vec2(vUV.x, 1.0 - vUV.y)).rgb;
    albedo = vec3(0.01);
    emit = dt * uDispK;
    float sc = texture(uSteelTex, vUV * vec2(1.3, 0.45) + 0.37).r;
    emit += vec3(0.012, 0.006, 0.002) * uDispK * (0.2 + 0.5 * tx(vUV * vec2(7.0, 2.5)).g);
    gloss = 0.93 - abs(sc - 0.55) * 0.9; specK = 0.4;
  } else if (mat == ${MAT.BUTTON}) {
    // a push button's deep plastic cap, its label printed on the face, grubby at the edges
    int which = int(param + 0.5); // 1 play, 2 leave, 3 the dispenser's face
    vec4 br = which == 1 ? uBtnPlay : which == 2 ? uBtnLeave : uBtnDisp;
    vec2 buv = clamp(vec2((L.x - br.x) / (br.y - br.x), (br.w - L.z) / (br.w - br.z)), 0.0, 1.0);
    float face = step(0.8, -N0.y);
    float lab = face * texture(uLabelTex, vec2(buv.x, (buv.y + float(which == 1 ? 0 : which == 2 ? 1 : 2)) / ${LABEL_ROWS.toFixed(1)})).r;
    vec3 plastic = which == 1 ? vec3(0.62, 0.3, 0.04) : which == 2 ? vec3(0.4, 0.4, 0.38) : vec3(0.03, 0.03, 0.032);
    plastic *= 0.86 + 0.2 * vnoise(L.xz * 300.0);
    float edge = min(min(buv.x, 1.0 - buv.x), min(buv.y, 1.0 - buv.y));
    float dirt = (1.0 - smoothstep(0.0, 0.14, edge)) * 0.55 + smoothstep(0.62, 0.9, tx(L.xz * 11.0).g) * 0.25;
    vec3 ink = which == 3 ? vec3(0.62, 0.6, 0.55) : which == 2 ? vec3(0.02) : vec3(0.025);
    float worn = which == 3 ? smoothstep(0.45, 0.75, tx(L.xz * 25.0).a) : 0.0;
    albedo = mix(plastic, ink, lab * 0.93 * (1.0 - worn));
    albedo = mix(albedo, vec3(0.05, 0.04, 0.03), dirt * (which == 1 ? 0.45 : 0.7));
    gloss = 0.72 - dirt * 0.3; specK = 0.45;
    if (which == 1) {
      float mid = 1.0 - smoothstep(0.1, 0.75, length((buv - 0.5) * vec2(1.0, 1.6)));
      float on = uBtnGlow.x * (1.0 - uLocked);
      emit = vec3(1.0, 0.46, 0.05) * on * (0.45 + 0.75 * mid) * (1.0 - lab * 0.92) * (1.0 - dirt * 0.6) * (0.7 + 0.3 * face);
      albedo *= mix(1.0, 0.45, uLocked);
    } else if (which == 2) {
      emit = vec3(0.9, 0.88, 0.8) * uBtnGlow.y * 0.3 * (1.0 - lab * 0.9);
      albedo *= mix(1.0, 0.5, uLocked);
    }
  } else if (mat == ${MAT.CARPET}) {
    // arcade carpet: dark pile, neon confetti, worn paler where people stand in front of the machine
    if (dot(N0, Vv) < 0.0) N0 = -N0;
    vec3 c = texture(uCarpetTex, L.xy / 2.0).rgb;
    float pile = tx(L.xy * 150.0).a;
    albedo = c * c * (0.35 + 0.5 * pile) * 0.55;
    vec2 wd = (L.xy - vec2(0.0, -0.75)) / vec2(0.9, 0.55);
    float walk = exp(-dot(wd, wd));
    albedo = mix(albedo, vec3(0.05, 0.04, 0.045) * (0.7 + 0.6 * pile), walk * 0.55);
    gloss = 0.05; specK = 0.02;
    emit = albedo * 0.0;
    vec3 nl = neonLight(vPos, vec3(0.0, 0.0, 1.0));
    float sh = uShOn > 0.5 ? keyShadow(vPos, vec3(0.0, 0.0, 1.0)) : 1.0;
    vec3 col = shade(vPos, vec3(0.0, 0.0, 1.0), albedo, gloss, specK, 1.0, sh) + albedo * nl * 0.7;
    fragColor = finish(col, dist);
    return;
  } else if (mat == ${MAT.WALL}) {
    if (dot(N0, Vv) < 0.0) N0 = -N0;
    N = N0;
    float zr = vPos.z - uFloorZ;
    float along = abs(N0.x) > 0.5 ? L.y : L.x;
    if (param > 7.5) {
      // the low ceiling: dark tiles, a row of tube lights, haze
      if (uEye.z > uFloorZ + 3.0) discard;
      vec2 tq = L.xy / 0.6;
      vec2 tf = abs(fract(tq) - 0.5);
      float seam = smoothstep(0.47, 0.5, max(tf.x, tf.y));
      albedo = vec3(0.05, 0.04, 0.055) * (0.8 + 0.4 * tx(L.xy * 3.0).g) * (1.0 - 0.6 * seam);
      float lx = abs(fract(L.x / 1.8 + 0.5) - 0.5), ly = abs(fract(L.y / 1.4) - 0.5);
      float tube = (1.0 - smoothstep(0.012, 0.02, lx)) * (1.0 - smoothstep(0.3, 0.34, ly));
      emit = vec3(1.0, 0.82, 0.55) * tube * 0.22 + vec3(0.18, 0.06, 0.2) * 0.06;
      vec3 col = albedo * (uSky * 3.0 + neonLight(vPos, N0) * 1.2) + emit;
      fragColor = finish(col, dist);
      return;
    }
    // the dado below, a plum wall above, a stripe at the rail between; neon strips glow into the wall round them
    float dado = 1.0 - smoothstep(0.98, 1.0, zr);
    float groove = smoothstep(0.012, 0.0, abs(fract(along / 0.7) - 0.5) - 0.48 + 0.0);
    vec3 wallC = mix(vec3(0.075, 0.045, 0.1), vec3(0.11, 0.05, 0.075), dado);
    wallC *= 0.75 + 0.5 * tx(vec2(along, zr) * 1.3).g;
    wallC *= 1.0 - 0.5 * dado * groove;
    float rail = smoothstep(0.03, 0.0, abs(zr - 1.02));
    wallC = mix(wallC, vec3(0.5, 0.36, 0.1), rail * 0.5);
    albedo = wallC;
    gloss = 0.1; specK = 0.04;
    if (param > 0.5) { int ci = int(param - 0.5); emit = (ci == 0 ? vec3(1.0, 0.1, 0.55) : ci == 1 ? vec3(0.1, 0.7, 1.0) : ci == 2 ? vec3(1.0, 0.65, 0.12) : ci == 3 ? vec3(0.5, 0.25, 1.0) : vec3(0.2, 1.0, 0.5)) * 2.6; }
    vec3 glw = vec3(1.0, 0.1, 0.55) * exp(-abs(zr - 2.28) * 5.0) * 0.3 + vec3(0.1, 0.7, 1.0) * exp(-abs(zr - 0.58) * 6.0) * 0.28;
    vec3 col = (albedo * (uSky * 4.0 + neonLight(vPos, N0) * 1.4 + glw * 2.4) + emit + glw * 0.18) * (1.0 - 0.45 * uDim);
    fragColor = finish(col, dist);
    return;
  } else if (mat == ${MAT.NEON}) {
    int ci = int(param + 0.5);
    vec3 nc = ci == 0 ? vec3(1.0, 0.1, 0.55) : ci == 1 ? vec3(0.1, 0.7, 1.0) : ci == 2 ? vec3(1.0, 0.65, 0.12) : ci == 3 ? vec3(0.5, 0.25, 1.0) : vec3(0.2, 1.0, 0.5);
    float scan = 0.75 + 0.25 * sin(L.z * 500.0);
    float flick = 0.7 + 0.3 * sin(uTime * 1.7 + L.x * 6.0 + float(ci) * 2.0) * sin(uTime * 0.7 + L.z * 4.0);
    albedo = vec3(0.01);
    emit = nc * scan * flick * 1.1;
    gloss = 0.9; specK = 0.4;
  } else if (mat == ${MAT.PLASTIC}) {
    if (param < 1.5) { albedo = vec3(0.62, 0.03, 0.02); gloss = 0.9; specK = 0.8; }
    else { albedo = vec3(0.03, 0.022, 0.05) * (0.8 + 0.4 * tx(L.xz * 3.0).g); gloss = 0.4; specK = 0.2; }
  } else if (mat == ${MAT.WOOD}) {
    // the ball return's stained wood, rubbed pale where the balls roll
    float gr = tx(vec2(L.x * 60.0, L.y * 2.5)).g;
    float rings = sin(L.x * 400.0 + gr * 6.0) * 0.5 + 0.5;
    albedo = vec3(0.16, 0.07, 0.035) * (0.6 + 0.7 * gr) * (0.85 + 0.2 * rings);
    float roll = smoothstep(0.04, 0.0, abs(L.x - 0.47)) * 0.5 + tx(vec2(L.x * 9.0, L.y * 4.0)).r * 0.2;
    albedo = mix(albedo, vec3(0.34, 0.2, 0.1), roll * 0.5);
    gloss = 0.5; specK = 0.4;
    h = gr; bk = 0.0005;
  } else if (mat == ${MAT.LAMP}) {
    albedo = vec3(0.8, 0.8, 0.75);
    emit = vec3(${glsl3(LIGHT.hoodLamp.map((v) => Math.pow(v, 1 / 2.2)))}) * (0.95 + 0.05 * sin(uTime * 100.0)) * 1.3;
    gloss = 0.8; specK = 0.5;
  } else {
    // DARK: housings, the cabinet's insides
    albedo = vec3(0.022, 0.02, 0.024) * (0.85 + 0.3 * vnoise(L.xz * 200.0 + L.y * 80.0));
    gloss = 0.35; specK = 0.2;
    if (param > 0.5) { albedo = vec3(0.003); gloss = 0.1; specK = 0.02; }
  }
  if (bk > 0.0) N = bumpN(N, vPos, h, bk);
  float sh = keyShadow(vPos, N0);
  ao *= ballOcc(vPos, N0, -1);
  vec3 col = shade(vPos, N, albedo, gloss, specK, ao, sh) + emit;
  fragColor = finish(col, dist);
}
`;

// --- the board: the same lighting, the holes cut out ---
const FS_BOARD = `${HEAD}
${NOISE}
${LIGHTING}
${BOARDLIB}
uniform sampler2D uBoardTex;
uniform vec4 uBoardMap;   // uv.x = u * x + y, uv.y = v * z + w
uniform vec2 uBoardSize;  // half width, length
in vec3 vPos; in vec3 vLoc; in vec3 vN; in vec2 vUV; flat in vec2 vEx;
out vec4 fragColor;
void main() {
  vec3 bp = boardCoords(vLoc);
  for (int i = 0; i < 7; i++) if (length(bp.xy - uHole[i].xy) < uHole[i].z) discard;
  vec2 uv = vec2(bp.x * uBoardMap.x + uBoardMap.y, bp.y * uBoardMap.z + uBoardMap.w);
  vec3 albedo = texture(uBoardTex, uv).rgb;
  float n1 = tx(bp.xy * 14.0).r, n2 = tx(bp.xy * 90.0).g, n3 = tx(bp.xy * 420.0).a;
  albedo *= 0.9 + 0.14 * n2 + 0.05 * n3;
  vec3 N0 = normalize(vN);
  float gloss = 0.4 + 0.2 * (n1 - 0.5), specK = 0.16;
  float ao = 1.0;
  vec3 emit = vec3(0.0);
  // darker at each wall's foot, and the trims' light spilled onto the board
  for (int i = 0; i < 7; i++) {
    vec4 rg = uRing[i];
    vec2 rd = bp.xy - rg.xy;
    if (i == 0 && rd.y > 0.0) continue; // the horseshoe's arms are the board's side walls
    float dw = abs(length(rd) - rg.z);
    ao *= 1.0 - 0.45 * exp(-dw * 85.0);
    emit += glowColor(i) * max(uGlow[i] - 0.1, 0.0) * exp(-dw * 16.0) * 1.1;
  }
  float dwL = min(uBoardSize.x - abs(bp.x), uBoardSize.y - bp.y);
  ao *= 1.0 - 0.4 * exp(-dwL * 80.0);
  vec3 N = bumpN(N0, vPos, n2 * 0.5 + n3 * 0.2, 0.0006);
  float sh = keyShadow(vPos, N0);
  ao *= ballOcc(vPos, N0, -1);
  vec3 col = shade(vPos, N, albedo, gloss, specK, ao, sh) + emit * (0.35 + albedo * 0.65);
  fragColor = finish(col, length(uEye - vPos));
}
`;

// --- the balls ---
const VS_BALL = `${HEAD}
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
uniform mat4 uVP;
uniform mat4 uModel;
out vec3 vPos; out vec3 vN; out vec3 vObj;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vPos = w.xyz; vN = mat3(uModel) * aNrm; vObj = aNrm;
  gl_Position = uVP * w;
}
`;
const FS_BALL = `${HEAD}
${NOISE}
${LIGHTING}
${BALL_GLSL}
uniform int uSelf;
uniform int uWood;
in vec3 vPos; in vec3 vN; in vec3 vObj;
out vec4 fragColor;
void main() {
  vec3 n = normalize(vObj);
  float px = length(fwidth(n));
  float h, gloss;
  vec3 albedo = ballSurface(n, px, uWood, h, gloss);
  vec3 N0 = normalize(vN);
  vec3 N = bumpN(N0, vPos, h, 0.0009);
  float sh = keyShadow(vPos, N0);
  float ao = ballOcc(vPos, N0, uSelf) * mix(0.5, 1.0, smoothstep(-0.9, 0.3, N0.z));
  vec3 col = shade(vPos, N, albedo, gloss, 0.4, ao, sh);
  fragColor = finish(col, length(uEye - vPos));
}
`;

// --- the net: a diamond lattice of cord, alpha-tested (alpha to coverage on a multisampled canvas) ---
const VS_NET = `${HEAD}
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec2 aUV;
uniform mat4 uVP;
uniform mat4 uModel;
out vec3 vPos; out vec3 vN; out vec2 vUV;
void main() { vec4 w = uModel * vec4(aPos, 1.0); vPos = w.xyz; vN = mat3(uModel) * aNrm; vUV = aUV; gl_Position = uVP * w; }
`;
const FS_NET = `${HEAD}
${NOISE}
${LIGHTING}
in vec3 vPos; in vec3 vN; in vec2 vUV;
out vec4 fragColor;
void main() {
  vec2 q = mat2(0.7071, -0.7071, 0.7071, 0.7071) * vUV / 0.05;
  vec2 f = abs(fract(q + 0.5) - 0.5);
  float d = min(f.x, f.y);
  float w = 0.03;
  float aa = max(fwidth(q.x), fwidth(q.y));
  float cov = 1.0 - smoothstep(w - aa * 0.7, w + aa * 0.7, d);
  cov = mix(cov, 2.0 * w * 1.3, smoothstep(0.2, 0.6, aa)); // too fine to see: a veil
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - vPos);
  float ndv = abs(dot(N, V));
  if (dot(N, V) < 0.0) N = -N;
  // seen head on (from above) the cage's top is nearly invisible; at an angle, and along the sides, it reads as a net
  cov *= mix(0.1, 1.0, smoothstep(0.12, 0.6, 1.0 - ndv)) * mix(0.5, 1.0, smoothstep(0.02, 0.2, ndv));
  vec3 albedo = vec3(0.06, 0.065, 0.075);
  float sh = keyShadow(vPos, N);
  vec3 col = shade(vPos, N, albedo, 0.5, 0.5, 1.0, sh);
  vec4 c = finish(col, length(uEye - vPos));
  fragColor = vec4(c.rgb, cov * 0.9);
}
`;

// --- a lit ring's halo: a soft bloom over the rim, added to the picture (the sheet's uv is metres from the ring's centre) ---
const FS_HALO = `${HEAD}
${NOISE}
${LIGHTING}
${BOARDLIB}
in vec3 vPos; in vec3 vLoc; in vec3 vN; in vec2 vUV; flat in vec2 vEx;
out vec4 fragColor;
void main() {
  int i = int(vEx.x + 0.5);
  float S = vEx.y;
  float g = max(uGlow[i] - (uDuo > 0.5 ? 0.12 : 0.09), 0.0);
  if (g <= 0.0) discard;
  float R = uRing[i].z;
  float r = length(vUV);
  float d = r - R;
  float edge = 1.0 - smoothstep(0.62, 1.0, max(abs(vUV.x), abs(vUV.y)) / S);
  float inside = (r < R && i != 0) ? (uDuo > 0.5 ? 0.08 : 0.3) * (1.0 - 0.5 * r / R) : 0.0;
  float halo = exp(-d * d / 0.0013) * 0.75 + exp(-abs(d) * 12.0) * 0.28 + inside * exp(-d * d / 0.02);
  if (i == 0) halo *= smoothstep(0.03, -0.05, vUV.y);
  vec3 c = glowColor(i) * halo * g * edge * (0.7 + 0.8 * uDim);
  if (uDuo > 0.5) c *= 0.7; // the classic's lit ring keeps its number readable
  c = c / (1.0 + c * 0.8);
  fragColor = vec4(pow(c, vec3(1.0 / 2.2)) * 0.75, 1.0);
}
`;

const FS_NOISE = `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 o;
float hh(vec2 i, float s) { vec3 p3 = fract(vec3(i.xyx) * 0.1031 + s * 0.0713); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vn(vec2 p, float per, float s) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float a = hh(mod(i, per), s), b = hh(mod(i + vec2(1.0, 0.0), per), s), c = hh(mod(i + vec2(0.0, 1.0), per), s), d = hh(mod(i + vec2(1.0, 1.0), per), s);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fb(vec2 uv, float s) {
  float sum = 0.0, a = 0.5, per = 8.0; vec2 p = uv * per;
  for (int k = 0; k < 5; k++) { sum += a * vn(p, per, s + float(k) * 13.0); p *= 2.0; per *= 2.0; a *= 0.5; }
  return sum / 0.96875;
}
void main() {
  float r = fb(vUV, 1.0);
  float g = fb(vUV + 0.37, 7.0);
  float b = 1.0 - abs(2.0 * fb(vUV, 3.0) - 1.0);
  float a = hh(floor(vUV * 512.0), 99.0);
  o = vec4(r, g, b, a);
}
`;

// ---------------------------------------------------------------------------------------------

/**
 * A camera that looks from `eye` at `target` (picture W x L, horizontal field of view in degrees),
 * in the shape camera.js makes (for the art page and for cinematic cameras).
 */
export function lookCamera(eye, target, W, L, hfovDeg = 55, out) {
  const cam = out || { kind: 'look', W, L, F: 1, cx: W / 2, cy: L / 2, pitch: 0, ex: 0, ey: 0, ez: 0, f: [0, 1, 0], u: [0, 0, 1], r: [1, 0, 0], tall: 0, rig: null };
  let fx = target[0] - eye[0], fy = target[1] - eye[1], fz = target[2] - eye[2];
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl; fy /= fl; fz /= fl;
  let rx = fy, ry = -fx;
  const rl = Math.hypot(rx, ry);
  if (rl < 1e-6) { rx = 1; ry = 0; } else { rx /= rl; ry /= rl; }
  const u = [ry * fz, -rx * fz, rx * fy - ry * fx];
  cam.kind = 'look';
  cam.W = W; cam.L = L; cam.cx = W / 2; cam.cy = L / 2;
  cam.F = W / 2 / Math.tan((hfovDeg * Math.PI) / 360);
  cam.ex = eye[0]; cam.ey = eye[1]; cam.ez = eye[2];
  cam.f[0] = fx; cam.f[1] = fy; cam.f[2] = fz;
  cam.u[0] = u[0]; cam.u[1] = u[1]; cam.u[2] = u[2];
  cam.r[0] = fy * u[2] - fz * u[1]; cam.r[1] = fz * u[0] - fx * u[2]; cam.r[2] = fx * u[1] - fy * u[0];
  cam.pitch = Math.asin(Math.max(-1, Math.min(1, -fz)));
  cam.rig = null;
  return cam;
}

/**
 * @param {{ canvas: HTMLCanvasElement, geo?: object, tuning?: object, look?: object }} o
 */
// The Cosmic scene is loaded the first time it is asked for (cosmic-view.js and what it brings): Classic never pays for it.
let cosmicMod = null;
let cosmicLoad = null;
function loadCosmic() {
  if (!cosmicLoad) {
    cosmicLoad = import('./cosmic-view.js').then((m) => { cosmicMod = m; });
    cosmicLoad.catch(() => { cosmicLoad = null; }); // a later choice of Cosmic tries again
  }
  return cosmicLoad;
}

/** `scene`: theme.js LOOKS, 0 Classic, 1 Cosmic. `onSceneFail()`: Cosmic could not be loaded or built; the view is back on Classic. */
export function createView({ canvas, geo: geoIn, tuning, look = {}, scene: sceneAt = 0, onSceneFail }) {
  const geo = geoIn || geometry(tuning);
  const shadowSize = look.shadow || 2048;
  const dprMax = look.dprMax || 2;
  const maxPixels = look.pixels || 3.0e6;
  const showNeighbours = look.neighbours !== false;
  const vignette = look.vignette != null ? look.vignette : 0.5;
  const duo = !!look.duo; // the two-iPad machine (CONTRACT-skee3d.md section 11)
  // with no haze the two-iPad picture is brighter than the room's: brought back to the classic painting's own values
  const DUO_EXPOSURE = 0.6;
  const duoMaps = duo ? duoArtMaps(geo) : null;
  const duoOpts = duo ? { duo: true, rack: duoRack(geo), controls: duoControls(geo) } : {};
  let kit = null;
  let gl = null;
  let res = null;
  let cw = canvas.clientWidth || 820, ch = canvas.clientHeight || 1180, bw = 1, bh = 1;
  let lights = null;
  let loadMs = 0;
  const stats = { calls: 0, tris: 0 };
  // the painted pieces, kept so a lost context can be rebuilt without painting again
  const art = { lane: null, board: null, nums: null, face: null, carpet: null, wear: null, steel: null, labels: null, near: null, disp: canvas2d(8, 8), dispKey: '', dispText: displayText(null) };
  paintDisplay(art.disp, displayText(null));

  const picM = new Float32Array(16);
  const ident = mat4.create();
  const lightVP = new Float32Array(16);
  const lightView = new Float32Array(16);
  const lightProj = new Float32Array(16);
  const nbM = [mat4.create(), mat4.create()];
  const ballM = new Float32Array(16);
  const lightPos = new Float32Array(MAX_LIGHTS * 4);
  const lightCol = new Float32Array(MAX_LIGHTS * 3);
  const ballU = new Float32Array(MAX_BALLS * 4);
  const glowArr = new Float32Array(7);
  const glowIdle = new Float32Array([0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1]);
  const dig = new Float32Array(4);
  const eye = [0, 0, 0];
  const keyDir = (() => {
    const d = LIGHT.keyDir, l = Math.hypot(d[0], d[1], d[2]);
    return [d[0] / l, d[1] / l, d[2] / l];
  })();
  let shadowTexel = 1 / shadowSize;
  let shadowSoft = 2;
  const ringU = new Float32Array(7 * 4);
  const holeU = new Float32Array(7 * 4);
  const neonP = new Float32Array(6 * 4);
  const neonC = new Float32Array(6 * 3);
  const palette = {
    yellow: lin(hex(PAL.yellow)), red: lin(hex(PAL.red)), cork: lin(hex(PAL.cork)), corkDark: lin(hex(PAL.corkDark)),
    cream: lin(hex(PAL.cream)), ink: lin([0.035, 0.03, 0.03]), dig: LIGHT.digitCol,
  };
  let hoodL = null;
  let machine = null;

  let sceneWant = 0; // the scene asked for
  let cosmic = null; // cosmic-view.js's machine, once built
  let duoRoom = null;
  let dead = false;

  function setScene(i) {
    sceneWant = i === 1 ? 1 : 0;
    if (!sceneWant || cosmic) return;
    if (cosmicMod) buildCosmic();
    else loadCosmic().then(() => { if (!dead && sceneWant && !cosmic) buildCosmic(); }, cosmicFailed);
  }

  function cosmicFailed(e) {
    if (dead || !sceneWant) return;
    if (typeof console !== 'undefined') console.warn('Skee Ball: Cosmic did not load', e);
    if (cosmic) cosmic.dispose();
    cosmic = null;
    sceneWant = 0;
    // told a moment later: it can fail while the runner is still being made
    if (onSceneFail) Promise.resolve().then(() => { if (!dead) onSceneFail(); });
  }

  function buildCosmic() {
    if (!res || kit.lost) return; // build() comes back to it
    try {
      cosmic = cosmicMod.createCosmic({ kit, geo, duo, machine, duoOpts, ball: res.ball, board: res.board, net: res.net, halo: res.halo, knob: res.knob, dime: res.dime, sc: Math.min(2, Math.max(1, dprMax)) });
      cosmic.setDisplay(art.dispText);
      cosmic.setRoom(duoRoom);
    } catch (e) {
      cosmicFailed(e);
    }
  }

  function drawCosmic(cam, scene) {
    if (!cosmic) {
      // still loading, and nothing drawn yet: dark, so Classic does not flash up first
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.clearColor(0.0157, 0.0078, 0.047, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      return;
    }
    cosmic.draw(cam, scene, { cw, ch, bw, bh, st: lights ? lights.state : null, now: scene.time != null ? scene.time : performance.now() / 1000 });
    stats.calls = cosmic.stats.calls;
    stats.tris = cosmic.stats.tris;
    framesDrawn++;
  }

  function init() {
    kit = createKit(canvas, {
      antialias: true,
      onLost() { res = null; cosmic = null; },
      onRestored() { build(); },
    });
    gl = kit.gl;
    build();
  }

  const mk = (g, extra) => kit.mesh({ position: g.position, normal: g.normal, uv: g.uv, extra: g.extra, extraSize: g.extraSize, index: g.index });

  function build() {
    if (!kit || kit.lost) return;
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const k = kit;
    const r = {};
    r.pDepth = k.program(VS_DEPTH, FS_DEPTH);
    r.pMach = k.program(VS_MACH, FS_MACH);
    r.pBoard = k.program(VS_MACH, FS_BOARD);
    r.pBall = k.program(VS_BALL, FS_BALL);
    r.pNet = k.program(VS_NET, FS_NET);
    r.pHalo = k.program(VS_MACH, FS_HALO);
    r.shadow = k.shadowTarget(shadowSize);
    machine = buildMachine(geo, duoOpts);
    hoodL = hoodLayout(geo, duoOpts);
    r.solid = mk(machine.solid);
    r.board = mk(machine.board);
    r.room = mk(machine.room);
    r.net = machine.net.position.length ? mk(machine.net) : null; // the two-iPad machine has none
    r.halo = mk(machine.halo);
    const bg = ballGeometry(geo.ballR);
    r.ball = kit.mesh({ position: bg.position, normal: bg.normal, uv: bg.uv, index: bg.index });
    r.noise = k.bake(FS_NOISE, NOISE_SIZE, NOISE_SIZE, { mipmap: true, repeat: true, aniso: 8 });
    if (duo && !art.near) {
      const da = paintDuoArt(geo, Math.min(2, Math.max(1, dprMax)));
      art.near = da.near;
      art.board = da.board;
      art.face = [da.glass, da.glow];
    }
    if (!art.lane) art.lane = duo ? canvas2d(4, 4) : paintLane(geo);
    if (!art.board) art.board = paintBoard(geo);
    if (!art.nums) art.nums = duo ? paintDuoNumbers() : paintNumbers();
    if (!art.face) art.face = paintFace(geo);
    if (!art.carpet) art.carpet = paintCarpet();
    if (!art.wear) art.wear = paintFrontWear();
    if (!art.steel) art.steel = paintSteel();
    if (!art.labels) art.labels = paintLabels();
    r.laneTex = k.texture(art.lane, { mipmap: true, srgb: true, aniso: 16 });
    r.boardTex = k.texture(art.board, { mipmap: true, srgb: true, aniso: 8 });
    r.numTex = k.texture(art.nums, { mipmap: true, srgb: false, aniso: 8 });
    r.faceTex = k.texture(art.face[0], { mipmap: true, srgb: true, aniso: 8 });
    r.glowTex = k.texture(art.face[1], { mipmap: true, srgb: false, aniso: 8 });
    r.carpetTex = k.texture(art.carpet, { mipmap: true, srgb: false, aniso: 8, repeat: true });
    r.frontTex = k.texture(art.wear, { mipmap: true, srgb: false, aniso: 8 });
    r.steelTex = k.texture(art.steel, { mipmap: true, srgb: false, aniso: 8, repeat: true });
    r.labelTex = k.texture(art.labels, { mipmap: true, srgb: false, aniso: 8 });
    r.dispTex = k.texture(art.disp, { mipmap: true, srgb: true, aniso: 8 });
    r.nearTex = art.near ? k.texture(art.near, { mipmap: true, srgb: true, aniso: 16 }) : r.laneTex;
    const pr = buildProps(geo, duoOpts.controls);
    r.knob = mk(pr.knob);
    r.dime = mk(pr.dime);
    // the neighbours either side
    mat4.translate(-CAB.pitch, 0, 0, nbM[0]);
    mat4.translate(CAB.pitch, 0, 0, nbM[1]);
    // the rings' numbers for the shader
    geo.rings.forEach((q, i) => {
      ringU[i * 4] = q.c[0]; ringU[i * 4 + 1] = q.c[1]; ringU[i * 4 + 2] = q.R; ringU[i * 4 + 3] = q.value === 100 ? 5 : [10, 20, 30, 40, 50].indexOf(q.value);
      holeU[i * 4] = q.hole.c[0]; holeU[i * 4 + 1] = q.hole.c[1]; holeU[i * 4 + 2] = q.hole.R;
    });
    // the room's neon, nearest to the machine
    const ns = machine.neon.map((n) => ({ ...n, d: Math.hypot(n.p[0], n.p[1] - 1.8) })).sort((a, b) => a.d - b.d).slice(0, 6);
    ns.forEach((n, i) => {
      neonP[i * 4] = n.p[0]; neonP[i * 4 + 1] = n.p[1]; neonP[i * 4 + 2] = n.p[2]; neonP[i * 4 + 3] = 1;
      const c = lin(NEON[n.ci % NEON.length]);
      neonC[i * 3] = c[0] * 0.55; neonC[i * 3 + 1] = c[1] * 0.55; neonC[i * 3 + 2] = c[2] * 0.55;
    });
    res = r;
    fitShadow();
    if (typeof performance !== 'undefined') loadMs = performance.now() - t0;
    if (sceneWant && cosmicMod) buildCosmic();
  }

  // The key light's box: the machine and the floor its shadow falls on.
  function fitShadow() {
    const b = machine.bounds;
    const c = [0, (b.y0 + b.y1) / 2, 0.3];
    const e = [c[0] + keyDir[0] * 12, c[1] + keyDir[1] * 12, c[2] + keyDir[2] * 12];
    mat4.lookAt(e, c, [0, 1, 0], lightView);
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
    const p = [0, 0, 0];
    const pts = [];
    for (const X of [b.x0 - 0.05, b.x1 + 0.05]) for (const Y of [b.y0, b.y1]) for (const Z of [b.z0, b.z1]) pts.push([X, Y, Z]);
    for (const X of [-1.5, 1.5]) for (const Y of [-0.8, b.y1 + 0.9]) pts.push([X, Y, geo.floorZ]);
    for (const q of pts) {
      mat4.transformPoint(lightView, q[0], q[1], q[2], p);
      x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]);
      y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]);
      z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]);
    }
    mat4.ortho(x0, x1, y0, y1, -z1 - 0.4, -z0 + 0.4, lightProj);
    mat4.mul(lightProj, lightView, lightVP);
    const texelM = Math.max(x1 - x0, y1 - y0) / shadowSize;
    shadowTexel = 1 / shadowSize;
    shadowSoft = Math.max(1.3, 0.004 / texelM);
  }

  // --- the scene's balls ---

  function ballMatrix(q, x, y, z, out) {
    const qx = q ? q[0] : 0, qy = q ? q[1] : 0, qz = q ? q[2] : 0, qw = q ? q[3] : 1;
    const xx = qx * qx, yy = qy * qy, zz = qz * qz, xy = qx * qy, xz = qx * qz, yz = qy * qz, wx = qw * qx, wy = qw * qy, wz = qw * qz;
    out[0] = 1 - 2 * (yy + zz); out[1] = 2 * (xy + wz); out[2] = 2 * (xz - wy); out[3] = 0;
    out[4] = 2 * (xy - wz); out[5] = 1 - 2 * (xx + zz); out[6] = 2 * (yz + wx); out[7] = 0;
    out[8] = 2 * (xz + wy); out[9] = 2 * (yz - wx); out[10] = 1 - 2 * (xx + yy); out[11] = 0;
    out[12] = x; out[13] = y; out[14] = z; out[15] = 1;
    return out;
  }

  // identity-ish orientations for the waiting balls, each turned its own way, once
  const waitQ = [];
  for (let i = 0; i < 12; i++) {
    const a = i * 2.399, b = i * 1.131 + 0.4;
    const s = Math.sin(a / 2), c = Math.cos(a / 2);
    const ax = [Math.sin(b), Math.cos(b) * 0.6, Math.cos(b * 1.7)];
    const al = Math.hypot(ax[0], ax[1], ax[2]);
    waitQ.push([(ax[0] / al) * s, (ax[1] / al) * s, (ax[2] / al) * s, c]);
  }

  function setDigits(scene) {
    const score = Math.max(0, Math.min(999, Math.round(scene.score || 0)));
    dig[0] = score >= 100 ? Math.floor(score / 100) : 10;
    dig[1] = score >= 10 ? Math.floor(score / 10) % 10 : 10;
    dig[2] = score % 10;
    dig[3] = Math.max(0, Math.min(9, Math.round(scene.ballsLeft == null ? 9 : scene.ballsLeft)));
  }

  // --- drawing ---

  function setLighting(p, nb) {
    const u = p.u;
    const st = lights ? lights.state : null;
    gl.uniform3f(u.uEye, eye[0], eye[1], eye[2]);
    gl.uniform3f(u.uKDir, keyDir[0], keyDir[1], keyDir[2]);
    gl.uniform3fv(u.uKCol, LIGHT.keyCol);
    gl.uniform4fv(u.uPool, LIGHT.keyPool);
    gl.uniform1f(u.uMachineX, 0);
    gl.uniform1f(u.uKeyK, 1);
    gl.uniform1f(u.uDim, st ? st.dim : 0);
    gl.uniform3fv(u.uSky, LIGHT.skyCol);
    gl.uniform3fv(u.uGround, LIGHT.groundCol);
    gl.uniform3fv(u.uEnvTop, LIGHT.envTop);
    gl.uniform3fv(u.uEnvHorizon, LIGHT.envHorizon);
    gl.uniform3fv(u.uEnvSpot, LIGHT.envSpot);
    gl.uniform3fv(u.uNeonA, LIGHT.neonA);
    gl.uniform3fv(u.uNeonB, LIGHT.neonB);
    gl.uniform1f(u.uExposure, LIGHT.exposure * (duo ? DUO_EXPOSURE : 1));
    gl.uniform1f(u.uNbK, 1);
    gl.uniform3fv(u.uFog, LIGHT.fog);
    gl.uniform1f(u.uFogK, duo ? 0 : LIGHT.fogK); // the two-iPad camera stands 16 m off: no haze between it and the machine
    gl.uniform3f(u.uRes, bw, bh, vignette);
    gl.uniformMatrix4fv(u.uShVP, false, lightVP);
    gl.uniform1f(u.uShTexel, shadowTexel);
    gl.uniform1f(u.uShSoft, shadowSoft);
    gl.uniform1f(u.uShOn, 1);
    kit.bindTexture(u.uShMap, 11, res.shadow.tex);
    gl.uniform4fv(u.uLPos, lightPos);
    gl.uniform3fv(u.uLCol, lightCol);
    gl.uniform4fv(u.uBall, ballU);
    gl.uniform1i(u.uBallN, nBallU);
    if (u.uNeonP) { gl.uniform4fv(u.uNeonP, neonP); gl.uniform3fv(u.uNeonC, neonC); }
    gl.uniform1f(u.uTime, timeS);
    if (u.uBO || u.uRing) {
      const B = geo.board;
      gl.uniform3f(u.uBO, B.origin[0], B.origin[1], B.origin[2]);
      gl.uniform3f(u.uBU, B.u[0], B.u[1], B.u[2]);
      gl.uniform3f(u.uBV, B.v[0], B.v[1], B.v[2]);
      gl.uniform3f(u.uBN, B.n[0], B.n[1], B.n[2]);
      gl.uniform4fv(u.uRing, ringU);
      gl.uniform4fv(u.uHole, holeU);
      gl.uniform1fv(u.uGlow, nb ? glowIdle : glowArr);
      gl.uniform1f(u.uDuo, duoLook);
      gl.uniform3fv(u.uGlowCol, LIGHT.glowCol);
      gl.uniform3fv(u.uHundredCol, LIGHT.hundredCol);
      kit.bindTexture(u.uNoise, 9, res.noise);
    }
  }

  function setLightPoints(scene) {
    const st = lights ? lights.state : null;
    const hd = geo.hood;
    const fr = Math.max(0, Math.min(1, scene.front || 0));
    let i = 0;
    const put = (x, y, z, soft, r, g, b) => {
      lightPos[i * 4] = x; lightPos[i * 4 + 1] = y; lightPos[i * 4 + 2] = z; lightPos[i * 4 + 3] = soft;
      lightCol[i * 3] = r; lightCol[i * 3 + 1] = g; lightCol[i * 3 + 2] = b;
      i++;
    };
    // 0: the tube under the hood, over the board
    const hl = LIGHT.hoodLamp;
    const hk = 0.2 * (1 - 0.15 * (st ? st.dim : 0));
    put(0, hd.min[1] + 0.22, hd.min[2] - 0.03, 0.12, hl[0] * hk, hl[1] * hk, hl[2] * hk);
    // 1: the sign's glow (pink with the digits, warm with the bulbs) onto the cage and the board
    const fl = st ? st.hood : 0;
    const sk = 0.08 + 0.35 * fl;
    put(0, hd.min[1] - 0.12, hd.min[2] + 0.2, 0.2, 1.0 * sk, 0.32 * sk, 0.4 * sk);
    // 2, 3: the two brightest rings
    let a = -1, b = -1;
    for (let k = 0; k < 7; k++) {
      const g = glowArr[k];
      if (a < 0 || g > glowArr[a]) { b = a; a = k; } else if (b < 0 || g > glowArr[b]) b = k;
    }
    for (const k of [a, b]) {
      const g = Math.max(0, glowArr[k] - 0.1);
      const w = machine.rings[k].holeWorld;
      const c = k >= 5 ? LIGHT.hundredCol : LIGHT.glowCol;
      const s = 0.02 * g;
      put(w[0], w[1], w[2] + 0.05, 0.004, c[0] * s, c[1] * s, c[2] * s);
    }
    // 4: the front's lamp: a warm room spot on the face; 5: the result window's amber spill
    const fk = LIGHT.hoodLamp;
    const k4 = 0.55 * fr;
    put(0.1, FRONT.y - 1.2, -0.05, 0.3, fk[0] * k4, fk[1] * k4, fk[2] * k4);
    const dk = 0.08 * fr * Math.max(0, scene.dispK == null ? 1 : scene.dispK);
    put(0, FRONT.y - 0.18, (FRONT.window.z0 + FRONT.window.z1) / 2, 0.02, 1.0 * dk, 0.45 * dk, 0.1 * dk);
  }

  let nBallU = 0;
  let timeS = 0;
  let duoLook = duo ? 1 : 0;
  let framesDrawn = 0;

  function dc(m) { m.draw(); stats.calls++; stats.tris += m.count / 3; }

  // the lever's knob and the dime (the two-iPad machine): `scene.props` = { knob: [x, y, z] | null, dime: [x, y, z, sink] | null }
  const propM = new Float32Array(16);
  function drawProps(p, scene) {
    const pr = scene && scene.props;
    if (!pr) return;
    if (pr.knob) {
      mat4.translate(pr.knob[0], pr.knob[1], pr.knob[2], propM);
      gl.uniformMatrix4fv(p.u.uModel, false, propM);
      dc(res.knob);
    }
    if (pr.dime) {
      mat4.translate(pr.dime[0], pr.dime[1], pr.dime[2], propM);
      gl.uniformMatrix4fv(p.u.uModel, false, propM);
      dc(res.dime);
    }
    gl.uniformMatrix4fv(p.u.uModel, false, ident);
  }

  function drawBallMesh(p, q, x, y, z, wood, self) {
    ballMatrix(q, x, y, z, ballM);
    gl.uniformMatrix4fv(p.u.uModel, false, ballM);
    if (p.u.uSelf) gl.uniform1i(p.u.uSelf, self);
    if (p.u.uWood) gl.uniform1i(p.u.uWood, wood);
    dc(res.ball);
  }

  function forBalls(scene, fn) {
    const balls = scene.balls || [];
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      if (!b || !b.p) continue;
      fn(b.q, b.p[0], b.p[1], b.p[2], b.wood != null ? b.wood : i, i);
    }
    if (scene.rack) {
      // the caller places the waiting balls itself (the two-iPad machine's chute)
      for (let k = 0; k < (scene.rackN | 0); k++) {
        const w = scene.rack[k];
        fn(w.q, w.p[0], w.p[1], w.p[2], w.wood, -1);
      }
      return;
    }
    const n = Math.max(0, Math.min(geo.rack.length, scene.waiting | 0));
    for (let k = 0; k < n; k++) {
      const p = geo.rack[k];
      fn(waitQ[k], p[0], p[1], p[2], 3 + k * 2, -1);
    }
  }

  /**
   * One frame.
   * @param {object} cam a camera.js camera
   * @param {{ balls?: {p:number[], q?:number[], wood?:number}[], waiting?: number, score?: number, ballsLeft?: number, time?: number, front?: number, locked?: boolean, dispK?: number }} scene
   */
  function draw(cam, scene) {
    if (!res || !cam || kit.lost) return;
    if (sceneWant && (cosmic || !framesDrawn)) { drawCosmic(cam, scene || {}); return; }
    stats.calls = 0;
    stats.tris = 0;
    scene = scene || {};
    const r = res;
    const st = lights ? lights.state : null;
    timeS = scene.time != null ? scene.time : performance.now() / 1000;
    duoLook = duo ? (cam.kind === 'stand' ? 2 : 1) : 0; // the two-iPad machine's rings: numbers on the cups' floors, or on the walls in the low view
    // the lamps
    const glow = st ? st.glow : glowIdle;
    for (let k = 0; k < 7; k++) glowArr[k] = glow[k] != null ? glow[k] : 0.1;
    setDigits(scene);
    setLightPoints(scene);
    // the balls that occlude
    nBallU = 0;
    ballU.fill(0);
    const balls = scene.balls || [];
    for (let i = 0; i < balls.length && nBallU < MAX_BALLS; i++) {
      const b = balls[i];
      if (!b || !b.p) continue;
      ballU[nBallU * 4] = b.p[0]; ballU[nBallU * 4 + 1] = b.p[1]; ballU[nBallU * 4 + 2] = b.p[2]; ballU[nBallU * 4 + 3] = geo.ballR;
      nBallU++;
    }

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);

    // ---- the key light's shadow map: the machine and the balls ----
    r.shadow.begin();
    gl.colorMask(false, false, false, false);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(2.0, 4.0);
    r.pDepth.use();
    gl.uniformMatrix4fv(r.pDepth.u.uVP, false, lightVP);
    gl.uniformMatrix4fv(r.pDepth.u.uModel, false, ident);
    dc(r.solid);
    dc(r.board);
    drawProps(r.pDepth, scene);
    gl.uniformMatrix4fv(r.pDepth.u.uModel, false, ident);
    forBalls(scene, (q, x, y, z) => drawBallMesh(r.pDepth, q, x, y, z, 0, 0));
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.colorMask(true, true, true, true);

    // ---- the picture ----
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, bw, bh);
    gl.clearColor(LIGHT.fog[0] * 0.6, LIGHT.fog[1] * 0.6, LIGHT.fog[2] * 0.6, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    // the camera's picture is as tall as the screen and centred: scale the clip x so it fits
    pictureMatrix(cam, 0.03, 60, picM);
    const k = ch / cam.L;
    const sx = (cam.W * k) / cw;
    picM[0] *= sx; picM[4] *= sx; picM[8] *= sx; picM[12] *= sx;
    eye[0] = cam.ex; eye[1] = cam.ey; eye[2] = cam.ez;

    const p = r.pMach;
    p.use();
    setLighting(p, false);
    gl.uniformMatrix4fv(p.u.uVP, false, picM);
    const bt = kit.bindTexture;
    bt(p.u.uLaneTex, 0, r.laneTex);
    bt(p.u.uNumTex, 1, r.numTex);
    bt(p.u.uFaceTex, 2, r.faceTex);
    bt(p.u.uGlowTex, 3, r.glowTex);
    bt(p.u.uFrontTex, 4, r.frontTex);
    bt(p.u.uSteelTex, 5, r.steelTex);
    bt(p.u.uLabelTex, 6, r.labelTex);
    bt(p.u.uDispTex, 7, r.dispTex);
    bt(p.u.uCarpetTex, 8, r.carpetTex);
    gl.uniform3fv(p.u.uYellow, palette.yellow);
    gl.uniform3fv(p.u.uRed, palette.red);
    gl.uniform3fv(p.u.uCork, palette.cork);
    gl.uniform3fv(p.u.uCorkDark, palette.corkDark);
    gl.uniform3fv(p.u.uCream, palette.cream);
    gl.uniform3fv(p.u.uInk, palette.ink);
    gl.uniform3fv(p.u.uDigCol, palette.dig);
    gl.uniform4f(p.u.uHood, hoodL.x0, hoodL.z0, hoodL.W, hoodL.H);
    if (duoMaps) {
      gl.uniform4fv(p.u.uWinScore, duoMaps.score);
      gl.uniform4fv(p.u.uWinBalls, duoMaps.played);
    } else {
      gl.uniform4f(p.u.uWinScore, hoodL.score.u0, hoodL.score.v0, hoodL.score.u1, hoodL.score.v1);
      gl.uniform4f(p.u.uWinBalls, hoodL.balls.u0, hoodL.balls.v0, hoodL.balls.u1, hoodL.balls.v1);
    }
    gl.uniform1fv(p.u.uDig, dig);
    gl.uniform3f(p.u.uMarq, st ? st.marquee.phase : timeS * 2, st ? st.marquee.level : 0.55, st && st.marquee.mode === 'race' ? 1 : 0);
    gl.uniform1f(p.u.uBulbN, machine.nBulbs);
    gl.uniform1f(p.u.uHoodFlash, st ? st.hood : 0);
    gl.uniform1f(p.u.uNb, 0);
    gl.uniform4f(p.u.uFrontRect, FRONT.x0, FRONT.x1, FRONT.z0, FRONT.z1);
    gl.uniform4f(p.u.uBtnPlay, FRONT.playCap.x0, FRONT.playCap.x1, FRONT.playCap.z0, FRONT.playCap.z1);
    gl.uniform4f(p.u.uBtnLeave, FRONT.leaveCap.x0, FRONT.leaveCap.x1, FRONT.leaveCap.z0, FRONT.leaveCap.z1);
    { const d = dispenserFace(); gl.uniform4f(p.u.uBtnDisp, d.x0, d.x1, d.z0, d.z1); }
    gl.uniform4f(p.u.uDoorRect, FRONT.door.x0, FRONT.door.x1, FRONT.door.z0, FRONT.door.z1);
    const locked = scene.locked ? 1 : 0;
    gl.uniform2f(p.u.uBtnGlow, scene.btnGlow != null ? scene.btnGlow : 1, 0.25);
    gl.uniform1f(p.u.uDispK, locked ? 0.35 : scene.dispK != null ? scene.dispK : 1);
    gl.uniform1f(p.u.uLocked, locked);
    gl.uniform1f(p.u.uFloorZ, geo.floorZ);
    gl.uniform2f(p.u.uLaneP, geo.foulY, geo.hop.y0);
    gl.uniform1f(p.u.uHoleDepth, geo.holeDepth || 0.13);
    bt(p.u.uNearTex, 10, r.nearTex);
    if (duoMaps) {
      gl.uniform2fv(p.u.uNearX, duoMaps.nearX);
      gl.uniform4fv(p.u.uNearA, duoMaps.nearA);
      gl.uniform4f(p.u.uNearB, duoMaps.nearB[0], duoMaps.nearB[1], duoMaps.nearB[2], geo.lane.halfW);
    }
    gl.uniformMatrix4fv(p.u.uModel, false, ident);
    dc(r.room);
    dc(r.solid);
    drawProps(p, scene);
    // the board (holes cut)
    const bp = r.pBoard;
    bp.use();
    setLighting(bp, false);
    gl.uniformMatrix4fv(bp.u.uVP, false, picM);
    bt(bp.u.uBoardTex, 0, r.boardTex);
    if (duoMaps) gl.uniform4fv(bp.u.uBoardMap, duoMaps.board);
    else gl.uniform4f(bp.u.uBoardMap, 1 / geo.board.width, 0.5, -1 / geo.board.length, 1);
    gl.uniform2f(bp.u.uBoardSize, geo.board.width / 2, geo.board.length);
    gl.uniformMatrix4fv(bp.u.uModel, false, ident);
    dc(r.board);
    // the neighbours: idle machines either side, no shadow map
    if (showNeighbours) {
      p.use();
      gl.uniform1f(p.u.uNb, 1);
      gl.uniform1f(p.u.uNbK, NB_DIM);
      gl.uniform1f(p.u.uShOn, 0);
      gl.uniform1f(p.u.uKeyK, NB_KEY);
      gl.uniform1fv(p.u.uGlow, glowIdle);
      gl.uniform1fv(p.u.uDig, NB_DIG);
      for (let n = 0; n < 2; n++) {
        gl.uniform1f(p.u.uMachineX, n ? CAB.pitch : -CAB.pitch);
        gl.uniformMatrix4fv(p.u.uModel, false, nbM[n]);
        dc(r.solid);
      }
      bp.use();
      gl.uniform1f(bp.u.uNbK, NB_DIM);
      gl.uniform1f(bp.u.uShOn, 0);
      gl.uniform1f(bp.u.uKeyK, NB_KEY);
      gl.uniform1fv(bp.u.uGlow, glowIdle);
      for (let n = 0; n < 2; n++) {
        gl.uniform1f(bp.u.uMachineX, n ? CAB.pitch : -CAB.pitch);
        gl.uniformMatrix4fv(bp.u.uModel, false, nbM[n]);
        dc(r.board);
      }
    }
    // the balls
    const bl = r.pBall;
    bl.use();
    setLighting(bl, false);
    gl.uniformMatrix4fv(bl.u.uVP, false, picM);
    forBalls(scene, (q, x, y, z, wood, self) => drawBallMesh(bl, q, x, y, z, wood, self));
    // the lit rings' halos: added to the picture, over everything but the net
    {
      const hp = r.pHalo;
      hp.use();
      setLighting(hp, false);
      gl.uniformMatrix4fv(hp.u.uVP, false, picM);
      gl.uniformMatrix4fv(hp.u.uModel, false, ident);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.depthMask(false);
      dc(r.halo);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    // the net, last: coverage as alpha, so no sorting
    if (!r.net) {
      gl.bindVertexArray(null);
      framesDrawn++;
      return;
    }
    const np = r.pNet;
    np.use();
    setLighting(np, false);
    gl.uniformMatrix4fv(np.u.uVP, false, picM);
    gl.uniformMatrix4fv(np.u.uModel, false, ident);
    gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    dc(r.net);
    if (showNeighbours) {
      gl.uniform1f(np.u.uNbK, NB_DIM);
      gl.uniform1f(np.u.uShOn, 0);
      gl.uniform1f(np.u.uKeyK, NB_KEY);
      for (let n = 0; n < 2; n++) {
        gl.uniform1f(np.u.uMachineX, n ? CAB.pitch : -CAB.pitch);
        gl.uniformMatrix4fv(np.u.uModel, false, nbM[n]);
        dc(r.net);
      }
    }
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    gl.bindVertexArray(null);
    framesDrawn++;
  }

  const NB_DIG = new Float32Array([10, 10, 0, 9]);

  init();
  setScene(sceneAt);

  const view = {
    /** The scene: 0 Classic, 1 Cosmic. While Cosmic loads the picture stays as it is. */
    setScene,
    /** The scene in the picture. */
    get look() { return sceneWant && cosmic ? 1 : 0; },
    /** A ball dropped in ring `id`: Cosmic's light in the pocket (Classic has only its lamp, lights.js). */
    drop(id, value, wood) { if (sceneWant && cosmic) cosmic.drop(id, value, wood); },
    clearFx() { if (cosmic) cosmic.clear(); },
    /** Two iPads: the whole picture's sizes (duocam.js duoWorld), and whether this is the guest's half. */
    setRoom(w, guest) {
      duoRoom = { W: w.W, H: w.H, G: w.G, guest: !!guest };
      if (cosmic) cosmic.setRoom(duoRoom);
    },
    /** The SCREEN's size in CSS px and the device pixel ratio (the backing store is capped). */
    resize(w, h, ratio) {
      cw = w; ch = h;
      let d = Math.min(dprMax, ratio || 1);
      if (w * h * d * d > maxPixels) d = Math.sqrt(maxPixels / (w * h));
      bw = Math.max(1, Math.round(w * d));
      bh = Math.max(1, Math.round(h * d));
      canvas.width = bw;
      canvas.height = bh;
      canvas.style.width = w + 'px';
      canvas.style.height = h + 'px';
    },
    /** A lights.js object; draw reads its `state` every frame. */
    setLights(l) { lights = l || null; },
    /** What the front's result window says: front.js `displayText(...)`'s result (null: the name). Painted and uploaded only when it changes. */
    setDisplay(t) {
      const text = displayText(t);
      const key = JSON.stringify(text);
      if (key === art.dispKey) return;
      art.dispKey = key;
      paintDisplay(art.disp, text);
      art.dispText = text;
      if (cosmic) cosmic.setDisplay(text);
      if (res && res.dispTex && gl && !kit.lost) {
        gl.bindTexture(gl.TEXTURE_2D, res.dispTex.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, art.disp);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.bindTexture(gl.TEXTURE_2D, null);
      }
    },
    draw,
    stats,
    get loadMs() { return loadMs; },
    get frames() { return framesDrawn; },
    get kit() { return kit; },
    get geo() { return geo; },
    get info() { return machine ? { rings: machine.rings, hood: machine.hood, bounds: machine.bounds } : null; },
    dispose() {
      dead = true;
      cosmic = null; // the kit frees what it made
      if (kit) kit.dispose();
      res = null;
      kit = null;
      gl = null;
    },
  };
  return view;
}
