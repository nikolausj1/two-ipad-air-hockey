// Hoops: the 3D view. A 1990s arcade hoop machine in hand-written WebGL2 (gl/kit.js), seen from
// where the shooter stands: a warm spot over the playfield in a dark arcade, the wooden ramp and
// the rubber tray, the white backboard with its printed square, a steel rim with chipped orange
// paint, a white nylon net that swings when a ball goes through (net.js), black netting on the
// cage sides, LED digits for the score and the clock on the panel over the board, a chase of
// bulbs round the board in the hot seconds, the rim glowing on a streak, the gate bar. Machines
// of the other colour stand on either side, and the carpet glows under the blacklight.
// See docs/rec-room/CONTRACT-hoops.md section 7.
//
//   const view = createView({ canvas, tuning, side });
//   view.resize(cw, ch, dpr);  view.setScene(geo, cam);  view.draw(model, now);
//   view.pick(model, sx, sy) -> ball id or -1;  view.dispose();
//   view.setSide(0 | 1);  view.setOrbit({ eye, target, fovDeg } | null);  view.invalidate();
//   view.setLook(0 | 1 | 2);  the scene (tuning.js LOOKS: Classic, Retro, Blacklight; CONTRACT-hoops.md section 41)
//
// The view keeps no game state: everything it draws comes in `model` each frame (the net's swing
// and, when the runner does not keep them, the balls' turned orientations are the view's own
// cosmetic state). Nothing is allocated per frame. When nothing has changed since the last frame
// and nothing is animating it does not draw (the canvas keeps the last picture).

import { createKit, mat4 } from '../../gl/kit.js';
import { pictureMatrix, screenMatrix, mul4, project, unproject, scaleAt } from './camera.js';
import { buildMachine, paintBoard, paintSign, gateBar, machinePitch, MAT, SIMFIX, CAB } from './machine.js';
import { visualGeometry, visualFloorZ, warpY } from './bridge.js';
import { FRONT, LABEL_ROWS, dispenserFace, paintFrontWear, paintSteel, paintLabels, paintDisplay, displayBits, displayText } from './front.js';
import { canvas2d } from '../../gl/kit.js';
import { ballGeometry, ballGlsl } from './ballart.js';
import { createNet } from './net.js';
import { SCENES, lin } from './theme.js';
import { LOOKS } from './tuning.js';

const MAX_BALLS = 8;
const MAX_LIGHTS = 4;
const ST_HELD = 2;
const ST_LOST = 3;
const NB_KEY = 0.16; // the idle machines either side are lit less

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
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s / 0.9375; }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

const LIGHTING = `
uniform vec3 uEye;
uniform vec3 uKDir;
uniform vec3 uKCol;
uniform vec4 uKCone;      // the spot's pool: centre and radius (machine frame)
uniform float uMachineX;  // this machine's offset along x (the neighbours)
uniform float uKeyK;      // the spot's strength over this machine
uniform vec3 uSky;
uniform vec3 uGround;
uniform vec3 uEnvTop;
uniform vec3 uEnvHorizon;
uniform vec3 uEnvSpot;
uniform vec3 uNeonA;
uniform vec3 uNeonB;
uniform float uExposure;
uniform mat4 uShVP;
uniform sampler2DShadow uShMap;
uniform float uShTexel;
uniform float uShSoft;
uniform float uShOn;
uniform float uShStr;      // how dark the shadow is (1: fully; two iPads use less)
uniform vec4 uLPos[${MAX_LIGHTS}];
uniform vec3 uLCol[${MAX_LIGHTS}];
uniform vec4 uBall[${MAX_BALLS}];  // the balls: centre, radius (0: none)
uniform int uBallN;

const vec2 VOGEL[8] = vec2[8](
  vec2(0.25, 0.0), vec2(-0.33, 0.3), vec2(0.06, -0.55), vec2(0.42, 0.5),
  vec2(-0.72, -0.12), vec2(0.7, -0.45), vec2(-0.3, 0.86), vec2(-0.34, -0.9));

float keyShadow(vec3 P, vec3 N) {
  if (uShOn < 0.5) return 1.0;
  float ndl = dot(N, uKDir);
  vec3 q = P + N * (0.0012 + 0.003 * (1.0 - clamp(ndl, 0.0, 1.0)));
  vec4 lc = uShVP * vec4(q, 1.0);
  vec3 sc = lc.xyz * 0.5 + 0.5;
  if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0) return 1.0;
  float a = ign(gl_FragCoord.xy) * 6.2831853;
  mat2 rot = mat2(cos(a), sin(a), -sin(a), cos(a));
  float r = uShSoft * uShTexel;
  float s = 0.0;
  for (int i = 0; i < 8; i++) s += texture(uShMap, vec3(sc.xy + rot * VOGEL[i] * r, sc.z - 0.0003));
  return mix(1.0, s / 8.0, uShStr);
}

// The balls' own darkness on what is near them: the sky a sphere hides from a surface point.
float ballOcc(vec3 P, vec3 N, int self) {
  float occ = 0.0;
  for (int i = 0; i < ${MAX_BALLS}; i++) {
    if (i >= uBallN) break;
    if (i == self) continue;
    vec4 b = uBall[i];
    vec3 d = b.xyz - P;
    float l2 = dot(d, d);
    float l = sqrt(l2);
    occ += b.w * b.w / l2 * clamp(dot(N, d / l) * 0.8 + 0.2, 0.0, 1.0);
  }
  return clamp(1.0 - occ, 0.0, 1.0);
}

// The warm spot over the machine: full inside its pool, falling off outside.
float spot(vec3 P) {
  vec3 c = uKCone.xyz + vec3(uMachineX, 0.0, 0.0);
  vec3 d = P - c;
  vec3 perp = d - uKDir * dot(d, uKDir);
  return 1.0 - smoothstep(uKCone.w * 0.55, uKCone.w * 1.25, length(perp));
}

vec3 env(vec3 r) {
  float up = r.z;
  vec3 c = mix(uEnvHorizon, uEnvTop, smoothstep(-0.05, 0.7, up));
  c += uEnvSpot * pow(max(dot(r, uKDir), 0.0), 220.0) * 6.0;
  c += uEnvSpot * 0.04 * pow(max(dot(r, uKDir), 0.0), 8.0);
  float az = atan(r.y, r.x);
  float band = exp(-pow((up - 0.12) * 16.0, 2.0)) * smoothstep(0.1, 0.9, 0.5 + 0.5 * sin(az * 5.0 + 1.0));
  c += mix(uNeonA, uNeonB, 0.5 + 0.5 * sin(az * 2.0)) * band * 0.5;
  return up < -0.08 ? uGround * 1.5 : c;
}

vec3 points(vec3 P, vec3 N, vec3 V, vec3 albedo, float gloss, float specK) {
  vec3 sum = vec3(0.0);
  float sp = mix(16.0, 300.0, gloss);
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    vec3 d = uLPos[i].xyz - P;
    float l2 = dot(d, d);
    vec3 L = d * inversesqrt(l2);
    float ndl = max(dot(N, L), 0.0);
    vec3 H = normalize(L + V);
    // a negative w: a broad glow, no highlight of its own
    float s = uLPos[i].w < 0.0 ? 0.0 : pow(max(dot(N, H), 0.0), sp) * specK * (sp + 8.0) / 300.0;
    sum += uLCol[i] / (l2 + abs(uLPos[i].w)) * (albedo * ndl + s * ndl);
  }
  return sum;
}

vec3 shade(vec3 P, vec3 N, vec3 albedo, float gloss, float specK, float ao, float sh) {
  vec3 V = normalize(uEye - P);
  vec3 L = uKDir;
  float k = spot(P) * sh * uKeyK;
  float ndl = max(dot(N, L), 0.0);
  vec3 col = albedo * uKCol * ndl * k;
  vec3 hemi = mix(uGround, uSky, N.z * 0.5 + 0.5);
  col += albedo * hemi * ao;
  vec3 H = normalize(L + V);
  float sp = mix(10.0, 500.0, gloss * gloss);
  col += uKCol * k * ndl * pow(max(dot(N, H), 0.0), sp) * specK * (sp + 8.0) / 80.0;
  float nv = max(dot(N, V), 0.0);
  float fres = 0.04 + 0.96 * pow(1.0 - nv, 5.0);
  col += env(reflect(-V, N)) * fres * specK * mix(0.2, 1.0, gloss) * ao;
  col += points(P, N, V, albedo, gloss, specK);
  return col;
}

vec4 finish(vec3 c) {
  c *= uExposure;
  vec3 t = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
#if LOOK == 1
  t = mix(vec3(dot(t, vec3(0.3, 0.59, 0.11))), t, 0.78); // old colour: a little washed out
#endif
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

const GLSL = NOISE + LIGHTING;

const VS_DEPTH = `${HEAD}
layout(location=0) in vec3 aPos;
layout(location=3) in vec2 aEx;
uniform mat4 uVP;
uniform mat4 uModel;
flat out float vNo;
void main() {
  // the cage's tubes cast no shadow (from the ceiling spot they would stripe the whole playfield)
  vNo = (aEx.x > ${MAT.STEEL - 0.5} && aEx.x < ${MAT.STEEL + 0.5} && aEx.y > 1.5) ? 1.0 : 0.0;
  gl_Position = uVP * uModel * vec4(aPos, 1.0);
}
`;
const FS_DEPTH = `${HEAD}
flat in float vNo;
out vec4 o;
void main() { if (vNo > 0.5) discard; o = vec4(1.0); }
`;

// --- the cabinet, the gate bar and the room: one shader, a material per vertex ---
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

const fsMach = (look) => {
  const MATS = SCENES[look].mats;
  return `${HEAD}
#define LOOK ${look}
${GLSL}
uniform vec3 uFluor;       // a blacklight machine's neon (its team colour, linear)
uniform vec3 uDispTint;    // what the result's dot display is multiplied by (the scenes tint it)
uniform float uGlowK;      // how much of the neon shows (the idle machines either side show less)
uniform sampler2D uBoardTex;
uniform sampler2D uPanelTex;
uniform sampler2D uMarqTex;
uniform vec3 uPaint;
uniform vec3 uVinyl;
uniform vec3 uStripe;
uniform vec3 uLed;
uniform vec3 uLedOff;
uniform vec3 uLedOther;
uniform float uGhostOther; // 1: the other score's unlit segments show faintly (one iPad); 0: only its lit digits
uniform float uDig[8];     // score x3, other x3, clock x2: 0..9, 10 blank, 11 dash
uniform float uDp;         // the clock's decimal point after its first digit
uniform vec4 uLedScore;    // left x, centre z, digit height, brightness
uniform vec4 uLedOther4;
uniform vec4 uLedClock;
uniform float uTime;
uniform float uChase;      // 0 steady, 1 chasing (hot), 0.35 the slow attract chase
uniform float uBulbs;      // the bulbs' brightness
uniform float uLit;        // the rim glowing
uniform vec3 uRimGlow;
uniform vec3 uBulbCol;
uniform float uGateS;      // the gate's slot, metres up the ramp
uniform float uRampLen;
uniform float uAoStart;    // the ramp's darkening starts here (path length); a quarter short of uRampLen on one iPad
uniform float uPitch;      // the machines' spacing, for the carpet's pools
uniform float uRimY;
uniform vec3 uInk[4];
uniform vec3 uCarpet;
uniform vec3 uWood;
uniform vec3 uWoodDark;
uniform sampler2D uFrontTex;  // the front's wear masks (front.js): R paint left, G grime, B pale marks
uniform sampler2D uSteelTex;  // brushed, scratched steel (grey, tiles)
uniform sampler2D uLabelTex;  // the buttons' printed caps
uniform sampler2D uDispTex;   // the dot display
uniform vec4 uFrontRect;      // the face: x0, x1, z0, z1
uniform vec4 uBtnPlay;        // the caps: x0, x1, z0, z1
uniform vec4 uBtnChange;
uniform vec4 uBtnDisp;        // the dispenser's printed face
uniform vec4 uDoorRect;       // the coin door: x0, x1, z0, z1
uniform vec2 uBtnGlow;        // PLAY AGAIN's light, CHANGE GAME's (a press)
uniform float uDispK;         // the display's brightness (0: off)
in vec3 vPos; in vec3 vLoc; in vec3 vN; in vec2 vUV; flat in vec2 vEx;
out vec4 fragColor;

const int SEGS[12] = int[12](63, 6, 91, 79, 102, 109, 125, 7, 127, 111, 0, 64);
const vec2 SA[7] = vec2[7](vec2(0.13, 0.94), vec2(0.49, 0.55), vec2(0.49, 0.11), vec2(0.13, 0.06), vec2(0.07, 0.11), vec2(0.07, 0.55), vec2(0.13, 0.5));
const vec2 SB[7] = vec2[7](vec2(0.43, 0.94), vec2(0.49, 0.89), vec2(0.49, 0.45), vec2(0.43, 0.06), vec2(0.07, 0.45), vec2(0.07, 0.89), vec2(0.43, 0.5));

float segD(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }

// One group of digits: x across the panel (metres), z up. g = (left x, centre z, height, brightness).
// Returns (lit glow, unlit segment mask).
vec2 digits(vec2 xz, vec4 g, int first, int n, float dp) {
  float h = g.z;
  float pitch = 0.7 * h;
  vec2 q = vec2(xz.x - g.x, xz.y - (g.y - h * 0.5)) / h;
  float cell = floor(q.x / 0.7);
  if (cell < 0.0 || cell >= float(n) || q.y < -0.4 || q.y > 1.4) return vec2(0.0);
  int ci = int(cell);
  vec2 p = vec2(q.x - cell * 0.7, q.y);
  p.x -= (p.y - 0.5) * 0.09; // the digits lean a little
  int code = int(uDig[first + ci] + 0.5);
  int m = SEGS[clamp(code, 0, 11)];
  float dl = 9.0, da = 9.0;
  for (int s = 0; s < 7; s++) {
    float d = segD(p, SA[s], SB[s]);
    da = min(da, d);
    if (((m >> s) & 1) == 1) dl = min(dl, d);
  }
  // the decimal point after the first cell
  if (dp > 0.5 && ci == 0) { float d = length(p - vec2(0.6, 0.06)); dl = min(dl, d); da = min(da, d); }
  float w = 0.052;
  float aa = fwidth(p.x) * 1.5;
  float core = 1.0 - smoothstep(w - aa, w + aa, dl);
  // the LEDs in each segment, as dots where they are big enough to see
  vec2 gd = p / 0.075;
  float dots = 1.0 - smoothstep(0.3, 0.46, length(fract(gd) - 0.5));
  float dotFade = smoothstep(0.03, 0.012, fwidth(gd.x) * 0.075);
  core *= mix(1.0, 0.45 + 0.75 * dots, dotFade);
  float halo = exp(-max(dl - w, 0.0) * 22.0) * 0.22 + exp(-max(dl - w, 0.0) * 6.0) * 0.06;
  float unlit = 1.0 - smoothstep(w - aa, w + aa, da);
  return vec2((core + halo) * g.w, unlit);
}

void main() {
  int mat = int(vEx.x + 0.5);
  float param = vEx.y;
  vec3 N0 = normalize(vN);
  vec3 N = N0;
  vec3 albedo = vec3(0.5);
  float gloss = 0.2, specK = 0.1, ao = 1.0, h = 0.0, bk = 0.0;
  vec3 emit = vec3(0.0);
  vec3 L = vLoc;
  if (mat == ${MAT.TRAY}) {
    // black rubber mat with round studs; rubbed grey where the balls sit
    vec2 p = vUV / 0.022;
    vec2 f = fract(vec2(p.x + 0.5 * mod(floor(p.y), 2.0), p.y)) - 0.5;
    float stud = 1.0 - smoothstep(0.24, 0.32, length(f));
    albedo = vec3(${lin(MATS.rubber).map((v) => v.toFixed(4)).join(', ')}) * (0.8 + 0.4 * vnoise(vUV * 40.0));
    float rub = fbm(vUV * 6.0) * smoothstep(0.02, 0.1, L.y);
    albedo = mix(albedo, vec3(0.06, 0.058, 0.055), rub * 0.6 * stud);
    gloss = 0.35; specK = 0.12;
    h = stud; bk = 0.0006;
#if LOOK == 1
    // years of balls: worn grey where they rest, a skin of dust, cigarette grime
    albedo = mix(albedo, vec3(0.075, 0.07, 0.06), 0.5 * fbm(vUV * 9.0 + 2.0));
    albedo += vec3(0.02, 0.018, 0.014) * smoothstep(0.6, 0.9, fbm(vUV * 28.0));
    gloss *= 0.7;
#endif
#if LOOK == 2
    emit = vec3(0.3, 0.09, 0.8) * stud * 0.5; // the studs glow
#endif
  } else if (mat == ${MAT.RAMP}) {
    // maple planks running up the ramp under worn varnish, the gate's slot across them
    float x = vUV.x, s = vUV.y;
    float pw = 0.1133;
    float plank = floor(x / pw);
    float u = fract(x / pw);
    float seed = hash12(vec2(plank, 3.0));
    float grain = fbm(vec2(x * 90.0 + seed * 40.0, s * 3.0 + seed * 9.0));
    float rings = sin((x * 140.0 + grain * 6.0 + seed * 20.0)) * 0.5 + 0.5;
    vec3 wood = mix(uWoodDark, uWood, 0.55 + 0.45 * rings * grain);
    wood *= 0.85 + 0.3 * seed;
    float joint = 1.0 - smoothstep(0.0, 0.012, min(u, 1.0 - u));
    // worn lanes where the balls roll back down, rubber marks along them
    float lane = smoothstep(0.3, 0.0, abs(fract(x * 3.1 + 0.2) - 0.5)) * 0.5 + 0.5;
    float wear = lane * smoothstep(0.0, 0.5, s) * fbm(vec2(x * 8.0, s * 2.0));
    wood = mix(wood, wood * vec3(1.12, 1.08, 1.0), wear * 0.5);
    float mark = smoothstep(0.72, 0.9, fbm(vec2(x * 60.0, s * 4.0) + 5.0)) * smoothstep(0.2, 0.7, vnoise(vec2(x * 9.0, s * 1.5)));
    wood = mix(wood, vec3(0.05, 0.04, 0.035), mark * 0.55);
    albedo = wood * (1.0 - joint * 0.75);
    gloss = 0.62 - 0.35 * wear; specK = 0.35 - 0.2 * wear;
    // the gate's slot
    float gs = abs(s - uGateS);
    float slot = 1.0 - smoothstep(0.008, 0.011, gs);
    albedo = mix(albedo, vec3(0.008), slot);
    albedo = mix(albedo, vec3(0.3, 0.3, 0.32), (1.0 - smoothstep(0.011, 0.014, gs)) * (1.0 - slot)); // its steel lip
    if (param > 0.5) {
      // the bridge (two iPads): chevrons painted along it, pointing up the machine, between two guide lines
      float ax = abs(x - 0.34); // x runs 0..0.68 across the ramp: the machine's half width is 0.34
      float cs = fract((s + ax * 0.95) / 0.3);
      float aa = fwidth(s) / 0.3 * 1.2 + 0.002;
      float chev = smoothstep(0.0, aa, cs) * (1.0 - smoothstep(0.2, 0.2 + aa, cs)) * (1.0 - smoothstep(0.27, 0.3, ax));
      float guide = (1.0 - smoothstep(0.012, 0.012 + fwidth(x) * 1.5, abs(ax - 0.305)));
      float worn = 0.7 + 0.3 * fbm(vec2(x * 30.0, s * 6.0) + 3.0);
      // the machine's own enamel, a little worn into the varnish; cream guide lines
      albedo = mix(albedo, mix(uPaint * 0.8, vec3(0.8, 0.72, 0.55), 0.06) * worn, chev * 0.85);
      albedo = mix(albedo, vec3(0.62, 0.55, 0.42) * worn, guide * 0.8);
      gloss = mix(gloss, 0.55, max(chev, guide));
#if LOOK == 2
      emit += uFluor * (chev * 0.85 + guide * 0.9);
#endif
    }
    // darker up under the board, where the light falls off
    ao = mix(1.0, 0.6, smoothstep(uAoStart, uRampLen, s));
    h = grain * 0.3 - joint; bk = 0.0004;
#if LOOK == 1
    {
      // an old ramp: grime along the walls and up under the board, pale scuffs where balls land,
      // the varnish gone dull and bare along the busy lanes
      float axr = abs(x - 0.34);
      float rimG = smoothstep(0.22, 0.335, axr) * 0.55 + smoothstep(uAoStart * 0.6, uRampLen, s) * 0.3;
      albedo = mix(albedo, vec3(0.045, 0.03, 0.018), rimG * (0.4 + 0.6 * fbm(vec2(x * 22.0, s * 6.0) + 1.0)));
      float scuf = smoothstep(0.74, 0.9, fbm(vec2(x * 40.0, s * 10.0) + 9.0)) * smoothstep(0.1, 0.4, s);
      albedo = mix(albedo, vec3(0.66, 0.52, 0.34), scuf * 0.4);
      float bareV = smoothstep(0.7, 0.85, fbm(vec2(x * 16.0, s * 3.0) + 4.0)) * lane;
      albedo = mix(albedo, vec3(0.68, 0.5, 0.3), bareV * 0.3);
      // a century of ball rubber: dark streaks along the lanes, the whole ramp gone a dingy amber
      float streak = smoothstep(0.55, 0.85, fbm(vec2(x * 70.0, s * 2.0) + 7.0)) * smoothstep(0.1, 0.6, s);
      albedo = mix(albedo, vec3(0.03, 0.02, 0.012), streak * 0.5);
      albedo *= vec3(0.8, 0.7, 0.54);
      gloss *= 0.55; specK *= 0.6;
    }
#endif
#if LOOK == 2
    {
      // fluorescent lane marks: a line along each wall, two lane lines, and a tick across every quarter metre
      float axr = abs(x - 0.34);
      float aaw = fwidth(x) * 1.5 + 0.0015;
      float edgeL = 1.0 - smoothstep(0.005, 0.005 + aaw, abs(axr - 0.3));
      float laneL = 1.0 - smoothstep(0.0035, 0.0035 + aaw, abs(axr - 0.115));
      float ds = abs(fract(s / 0.25 + 0.5) - 0.5) * 0.25;
      float tick = (1.0 - smoothstep(0.003, 0.003 + fwidth(s) * 1.5 + 0.0005, ds)) * step(axr, 0.2) * step(0.5, fract(axr / 0.03));
      emit += uFluor * (edgeL * 0.9 + laneL * 0.7 + tick * 0.3);
    }
#endif
  } else if (mat == ${MAT.PAINT}) {
    // the cabinet's enamel: glossy, a little flake, kicked and chipped low down
    albedo = uPaint * (0.92 + 0.12 * vnoise(L.yz * 30.0 + L.x));
    float chip = smoothstep(0.78, 0.84, fbm(vec2(L.x + L.y, L.z) * 40.0)) * smoothstep(-0.5, -0.85, L.z);
    albedo = mix(albedo, vec3(0.02), chip);
    gloss = mix(0.82, 0.2, chip); specK = mix(0.55, 0.05, chip);
    // the pinstripe along the side panels
    float st = abs(L.z - (-0.06)) ;
    if (abs(N0.x) > 0.9 && L.y > -0.05) albedo = mix(albedo, uStripe, 1.0 - smoothstep(0.004, 0.006, st));
#if LOOK == 1
    {
      // wood-grain laminate, scuffed pale low down where shoes go, a painted band in the team's faded colour
      vec2 gp = vec2(L.y + L.x * 0.6, L.z);
      float gr = fbm(vec2(gp.x * 4.0, gp.y * 55.0));
      float ring = sin(gp.y * 160.0 + gr * 9.0 + L.x * 30.0) * 0.5 + 0.5;
      vec3 wd = mix(vec3(0.065, 0.028, 0.011), vec3(0.2, 0.1, 0.04), 0.3 + 0.5 * gr + 0.25 * ring);
      float kick = smoothstep(-0.55, -0.9, L.z);
      wd = mix(wd, vec3(0.3, 0.2, 0.12), kick * fbm(L.yz * 25.0) * 0.8);
      wd = mix(wd, vec3(0.025, 0.018, 0.012), smoothstep(0.7, 0.8, fbm(L.yz * 60.0 + 3.0)) * 0.5);
      float band = 1.0 - smoothstep(0.018, 0.021, abs(L.z + 0.06));
      if (abs(N0.x) > 0.9 && L.y > -0.05) wd = mix(wd, uPaint * (0.8 + 0.3 * fbm(L.yz * 30.0)), band);
      albedo = wd;
      gloss = 0.35; specK = 0.25;
    }
#endif
#if LOOK == 2
    {
      // black enamel with two neon lines along the sides
      albedo = uPaint * (0.9 + 0.2 * vnoise(L.yz * 30.0));
      gloss = 0.75; specK = 0.5;
      float aaP = 0.0012 + fwidth(L.z);
      float l1 = 1.0 - smoothstep(0.0035, 0.0035 + aaP, abs(L.z + 0.06));
      float l2 = 1.0 - smoothstep(0.0018, 0.0018 + aaP, abs(L.z + 0.095));
      float sideK = abs(N0.x) > 0.9 ? 1.0 : 0.3;
      emit = uFluor * (l1 * 1.6 + l2 * 0.8) * sideK * step(-0.05, L.y);
    }
#endif
  } else if (mat == ${MAT.BOARD}) {
    albedo = texture(uBoardTex, vec2(vUV.x, 1.0 - vUV.y)).rgb;
    gloss = 0.9; specK = 0.55;
#if LOOK == 1
    gloss = 0.5; specK = 0.28;
#endif
#if LOOK == 2
    // the board's print is its own light (paintBoardUV): only the ink shows
    emit = max(albedo - vec3(0.004, 0.002, 0.012), vec3(0.0)) * 1.7;
    albedo *= 0.3; specK = 0.7;
#endif
  } else if (mat == ${MAT.DARK}) {
    albedo = vec3(0.025, 0.025, 0.03) * (0.85 + 0.3 * vnoise(vPos.xz * 300.0));
    gloss = 0.35; specK = 0.2;
    if (param > 0.5) { albedo = vec3(0.003); gloss = 0.1; specK = 0.02; } // a hole: the slot, the keyway
  } else if (mat == ${MAT.STEEL}) {
    albedo = vec3(0.55, 0.56, 0.6) * (0.9 + 0.15 * vnoise(vec2(L.x + L.y, L.z) * 200.0));
    gloss = 0.88; specK = 1.0;
    if (param > 2.5) { albedo = vec3(0.16, 0.155, 0.145) * (0.6 + 0.6 * vnoise(L.xz * 900.0)); gloss = 0.45; specK = 0.35; } // a zinc screw, dulled
    else if (param > 1.5) { albedo = vec3(0.022, 0.022, 0.026); gloss = 0.55; specK = 0.35; } // black powder coat
    else if (param > 0.5) { albedo *= 0.35; gloss = 0.8; specK = 0.6; }
#if LOOK == 1
    {
      // dull steel, never chrome: duller, and rust in the pits
      float rust = smoothstep(0.58, 0.78, fbm(vec2(L.x + L.y, L.z) * 60.0 + 3.0));
      albedo = mix(albedo * 0.72, vec3(0.2, 0.085, 0.035), rust * 0.65);
      gloss = mix(gloss * 0.6, 0.25, rust); specK *= mix(0.6, 0.15, rust);
    }
#endif
#if LOOK == 2
    albedo *= 0.5;
    if (param > 1.5 && param < 2.5) emit = uFluor * 0.25 + vec3(0.1, 0.04, 0.3) * 0.3; // the cage's tubes glow
#endif
  } else if (mat == ${MAT.RIM}) {
    // orange paint over steel, chipped where the balls hit (the tube's top and front)
    vec3 paint = vec3(${lin(MATS.rimPaint).map((v) => v.toFixed(4)).join(', ')});
    float bare;
    if (param > 0.5) {
      // the bracket and its plate: a few knocks
      bare = smoothstep(0.74, 0.78, fbm(vPos.xz * 70.0 + vPos.y * 50.0));
      paint *= 0.88 + 0.16 * vnoise(vPos.xz * 120.0);
    } else {
      float ang = atan(L.y - uRimY, L.x);
      float chips = fbm(vec2(ang * 26.0, L.z * 420.0 + N0.y * 3.0));
      float hitZone = smoothstep(-0.2, 0.9, N0.z) * 0.22 + smoothstep(0.0, -0.9, N0.y) * 0.12;
#if LOOK == 1
      bare = smoothstep(0.64 - hitZone * 0.7, 0.68 - hitZone * 0.7, chips);
#else
      bare = smoothstep(0.76 - hitZone * 0.6, 0.79 - hitZone * 0.6, chips);
#endif
      paint *= 0.9 + 0.2 * vnoise(vec2(ang * 40.0, L.z * 600.0));
    }
    albedo = mix(paint, vec3(0.16, 0.15, 0.15), bare);
    gloss = mix(0.6, 0.75, bare); specK = mix(0.35, 0.7, bare);
    emit = uRimGlow * uLit * (0.75 + 0.25 * sin(uTime * 7.0)) * (1.0 - bare * 0.5);
#if LOOK == 1
    {
      // the paint chipped more, rust where it is bare
      float rustR = smoothstep(0.6, 0.75, fbm(vPos.xz * 90.0 + vPos.y * 40.0)) * 0.5;
      albedo = mix(paint * 0.85, vec3(0.2, 0.09, 0.04), clamp(bare + rustR, 0.0, 1.0));
      gloss *= 0.7;
    }
#endif
#if LOOK == 2
    emit += paint * (1.0 - bare) * 0.95; // fluorescent orange
#endif
  } else if (mat == ${MAT.LED}) {
    if (param > 0.5) {
      // the coin slot's lamp
      albedo = vec3(0.02); emit = vec3(1.4, 0.25, 0.08); gloss = 0.5;
    } else {
      // the smoked face: black glass, the digits behind it
      albedo = vec3(0.012, 0.012, 0.014);
      gloss = 0.95; specK = 0.45;
      vec2 xz = vUV;
      vec2 a = digits(xz, uLedScore, 0, 3, 0.0);
      vec2 b = digits(xz, uLedOther4, 3, 3, 0.0);
      vec2 c = digits(xz, uLedClock, 6, 2, uDp);
      emit = uLed * (a.x + c.x) + uLedOther * b.x;
      albedo = mix(albedo, uLedOff, max(max(a.y, b.y * uGhostOther), c.y) * 0.8);
    }
  } else if (mat == ${MAT.VINYL}) {
    // padded vinyl: soft wrinkles, a stitched seam along the front
    float wr = fbm(vec2(L.x * 22.0, L.z * 60.0 + L.y * 60.0));
    albedo = uVinyl * (0.85 + 0.25 * wr);
    gloss = 0.55; specK = 0.32;
    h = wr; bk = 0.0008;
    float seam = (1.0 - smoothstep(0.0008, 0.0016, abs(L.z - 0.035))) * step(L.y, -0.036) * step(0.5, fract(L.x * 160.0));
    albedo = mix(albedo, uVinyl * 1.6, seam);
#if LOOK == 1
    {
      // cracked, a strip of silver tape over a split
      float cr = fbm(vec2(L.x * 40.0, L.z * 90.0 + L.y * 90.0));
      albedo = mix(albedo, albedo * 0.35, (1.0 - smoothstep(0.0, 0.035, abs(cr - 0.5))) * 0.75);
      albedo = mix(albedo, albedo * 0.7 + vec3(0.05), smoothstep(0.62, 0.8, fbm(L.xz * 14.0)) * 0.5);
      float tp = step(abs(L.x - 0.18), 0.04) * step(abs(L.z - 0.04), 0.014) * smoothstep(0.25, 0.4, vnoise(L.xz * 30.0 + 2.0) + 0.3);
      albedo = mix(albedo, vec3(0.2, 0.19, 0.17) * (0.7 + 0.5 * vnoise(L.xz * 220.0)), tp);
      gloss = mix(0.35, 0.5, tp);
    }
#endif
#if LOOK == 2
    emit = uFluor * (0.3 + 0.35 * seam);
#endif
  } else if (mat == ${MAT.CARPET}) {
    // 1990s arcade carpet: dark ground, neon shapes that glow under the blacklight
    vec2 p = vUV;
    albedo = uCarpet * (0.7 + 0.6 * vnoise(p * 300.0));
    vec3 ink = vec3(0.0);
    float inked = 0.0;
    for (int k = 0; k < 2; k++) {
      vec2 cs = vec2(0.21 + 0.07 * float(k));
      vec2 cell = floor(p / cs + float(k) * 0.37);
      vec2 f = fract(p / cs + float(k) * 0.37) - 0.5;
      float r0 = hash12(cell + float(k) * 7.1);
      int ci = int(hash12(cell + 2.3 + float(k)) * 3.99);
      vec2 o = (vec2(hash12(cell + 5.1), hash12(cell + 9.7)) - 0.5) * 0.4;
      vec2 d = f - o;
      float m = 0.0;
      if (r0 < 0.33) m = 1.0 - smoothstep(0.015, 0.035, abs(length(d) - 0.12)); // a ring
      else if (r0 < 0.62) { float ang = r0 * 40.0; vec2 e = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * d; m = (1.0 - smoothstep(0.02, 0.04, abs(e.y - 0.05 * sin(e.x * 30.0)))) * step(abs(e.x), 0.2); } // a squiggle
      else if (r0 < 0.8) { m = 1.0 - smoothstep(0.03, 0.05, max(abs(d.x) * 0.87 + d.y * 0.5, -d.y) - 0.05); } // a triangle
      vec3 c = uInk[ci];
      ink = mix(ink, c, m);
      inked = max(inked, m);
    }
    albedo = mix(albedo, ink * 0.35, inked);
    emit = ink * inked * 0.05;
    gloss = 0.05; specK = 0.02;
#if LOOK == 1
    {
      // worn lino tiles, brick and cream, grout black with grime, a path scuffed in front of the machine, stains
      vec2 cp = p / 0.3;
      vec2 ci = floor(cp);
      vec2 cf = fract(cp);
      float chk = mod(ci.x + ci.y, 2.0);
      albedo = mix(vec3(0.09, 0.028, 0.02), vec3(0.3, 0.25, 0.17), chk) * (0.75 + 0.5 * vnoise(p * 90.0));
      float grout = 1.0 - smoothstep(0.012, 0.03, min(min(cf.x, 1.0 - cf.x), min(cf.y, 1.0 - cf.y)));
      albedo = mix(albedo, vec3(0.03, 0.025, 0.02), grout * 0.7);
      float traffic = exp(-pow(vPos.x / 0.8, 2.0)) * smoothstep(0.4, -1.4, vPos.y);
      albedo = mix(albedo, vec3(0.3, 0.26, 0.2), traffic * (0.2 + 0.5 * fbm(p * 14.0)) * chk);
      albedo = mix(albedo, vec3(0.025, 0.018, 0.012), smoothstep(0.62, 0.8, fbm(p * 2.6 + 4.0)) * 0.6);
      emit = vec3(0.0);
    }
#endif
#if LOOK == 2
    emit = ink * inked * 0.8;
    emit += uInk[2] * step(0.992, hash12(floor(p * 55.0))) * 0.35; // a few specks glow too
#endif
    // the pools of light in front of each machine
    ao = 1.0;
  } else if (mat == ${MAT.BULB}) {
    float on;
    if (uChase > 0.9) on = step(0.5, fract(param * 7.0 - uTime * 2.2));
    else if (uChase > 0.2) on = 0.35 + 0.65 * step(0.75, fract(param * 3.0 - uTime * 0.6));
    else on = 1.0;
#if LOOK == 1
    on *= (1.0 - step(0.8, hash12(vec2(floor(param * 83.0), 5.0)))) * (0.7 + 0.3 * hash12(vec2(floor(param * 83.0), 9.0))); // a few are blown, the rest tired
#endif
    albedo = vec3(0.6, 0.55, 0.45);
    gloss = 0.9; specK = 0.6;
    emit = uBulbCol * uBulbs * on;
  } else if (mat == ${MAT.PANEL} || mat == ${MAT.MARQUEE}) {
    vec2 tuv = vec2(vUV.x, 1.0 - vUV.y);
    vec4 t = mat == ${MAT.PANEL} ? texture(uPanelTex, tuv) : texture(uMarqTex, tuv);
    vec3 base = mix(vec3(0.02), uPaint, t.r);
    base = mix(base, vec3(0.86, 0.85, 0.8), t.g);
    base = mix(base, uStripe, t.b);
    albedo = base;
    gloss = 0.6; specK = 0.3;
    if (mat == ${MAT.MARQUEE}) { emit = base * 0.9 * uBulbs; gloss = 0.85; specK = 0.4; }
#if LOOK == 1
    {
      // faded paint over bare primer, yellowed cream letters, years of smoke
      vec3 b1 = mix(vec3(0.05, 0.035, 0.025), uPaint, t.r);
      b1 = mix(b1, vec3(0.74, 0.62, 0.4), t.g);
      b1 = mix(b1, uStripe, t.b);
      b1 *= 0.82 + 0.22 * fbm(vUV * vec2(9.0, 4.0) + 2.0);
      b1 = mix(b1, vec3(0.1, 0.075, 0.04), smoothstep(0.55, 0.9, fbm(vUV * vec2(14.0, 6.0) + 9.0)) * 0.4);
      albedo = b1; gloss = 0.35; specK = 0.15;
      emit = vec3(0.0);
      if (mat == ${MAT.MARQUEE}) emit = b1 * 0.55 * uBulbs; // a tired tube behind the sign
    }
#endif
#if LOOK == 2
    {
      // the panel is black; its stripe and its lettering are fluorescent
      albedo = mix(vec3(0.006, 0.004, 0.014), uPaint, t.r);
      gloss = 0.7; specK = 0.4;
      emit = (uFluor * t.b * 1.4 + vec3(0.8, 0.7, 1.3) * t.g * 0.8) * (mat == ${MAT.MARQUEE} ? 1.1 : 0.9);
    }
#endif
  } else if (mat == ${MAT.FRONT}) {
    // the front's enamel, worn by the masks: thin where hands go, chipped to primer and metal at the
    // edges and at shoe height, grime in the corners and under every ledge, pale scratches and scuffs
    vec2 fuv = vec2((L.x - uFrontRect.x) / (uFrontRect.y - uFrontRect.x), (uFrontRect.w - L.z) / (uFrontRect.w - uFrontRect.z));
    vec3 wm = texture(uFrontTex, fuv).rgb;
    float keep = wm.r, grime = wm.g, marks = wm.b;
    vec3 enamel = uPaint * (0.9 + 0.14 * vnoise(L.xz * 40.0)) * (0.88 + 0.16 * fbm(L.xz * 5.0 + 3.0));
    vec3 primer = vec3(0.13, 0.12, 0.11) * (0.8 + 0.4 * vnoise(L.xz * 300.0));
    vec3 metal = vec3(0.4, 0.4, 0.42) * (0.75 + 0.4 * vnoise(L.xz * 500.0));
    float bare = smoothstep(0.22, 0.06, keep);
    albedo = mix(enamel, enamel * 0.62 + primer * 0.3, smoothstep(0.9, 0.55, keep));
    albedo = mix(albedo, primer, smoothstep(0.5, 0.38, keep));
    albedo = mix(albedo, metal, bare);
    // years of dust and hand grease dull the red, most of all low down
    float dust = (0.12 + 0.2 * smoothstep(-0.3, -0.85, L.z)) * (0.6 + 0.8 * fbm(L.xz * 9.0 + 11.0));
    albedo = mix(albedo, vec3(0.16, 0.12, 0.1), dust * (1.0 - bare));
    albedo = mix(albedo, vec3(0.022, 0.018, 0.015), grime * 0.88);
    albedo = mix(albedo, vec3(0.6, 0.56, 0.5), marks * 0.5);
    gloss = mix(0.72, 0.25, max(max(grime, dust * 1.2), smoothstep(0.95, 0.45, keep)));
    gloss = mix(gloss, 0.62, bare);
    specK = mix(0.5, 0.06, grime) * (1.0 - marks * 0.5);
    specK = mix(specK, 0.55, bare);
    h = keep * 0.7 + marks * 0.15 - grime * 0.1; bk = 0.0003;
#if LOOK == 1
    albedo = mix(albedo, vec3(0.34, 0.27, 0.16), 0.1 + 0.1 * fbm(L.xz * 7.0)); // smoke on the paint
#endif
#if LOOK == 2
    {
      // black enamel, a neon border and a neon line under the panel
      float e = min(min(fuv.x, 1.0 - fuv.x), min(fuv.y, 1.0 - fuv.y));
      float aaF = fwidth(fuv.x) * 1.5 + 0.002;
      float l1 = 1.0 - smoothstep(0.012, 0.012 + aaF, abs(e - 0.035));
      float l2 = 1.0 - smoothstep(0.008, 0.008 + aaF, abs(fuv.y - 0.54));
      emit = uFluor * (l1 * 1.5 + l2) * (1.0 - grime * 0.8);
    }
#endif
  } else if (mat == ${MAT.WORN}) {
    // steel that has been kicked and keyed: brushed grain, scratches, dull where hands and rags went
    float st = texture(uSteelTex, vec2(L.x, L.z) * 2.4 + vec2(0.0, L.y * 4.0)).r;
    vec2 fuv = vec2((L.x - uFrontRect.x) / (uFrontRect.y - uFrontRect.x), (uFrontRect.w - L.z) / (uFrontRect.w - uFrontRect.z));
    vec3 wm = texture(uFrontTex, fuv).rgb;
    float kick = param > 0.5 && param < 1.5 ? 1.0 : 0.0;
    albedo = vec3(0.2, 0.205, 0.22) * (0.25 + 2.4 * st * st);
    if (param > 1.5) {
      // black enamel over the steel (the coin door), worn through to silver at its edges and by keys
      vec4 dr = uDoorRect;
      vec2 duv = vec2((L.x - dr.x) / (dr.y - dr.x), (L.z - dr.z) / (dr.w - dr.z));
      float e = min(min(duv.x, 1.0 - duv.x), min(duv.y, 1.0 - duv.y));
      float through = smoothstep(0.7, 0.8, fbm(L.xz * 140.0) * 0.8 + (1.0 - smoothstep(0.0, 0.05, e)) * 0.45 + wm.b * 0.6);
      albedo = mix(vec3(0.018, 0.018, 0.02) * (0.8 + 0.4 * st), albedo, through);
    }
    albedo = mix(albedo, vec3(0.02, 0.018, 0.016), wm.g * (0.55 + 0.35 * kick));
    albedo = mix(albedo, vec3(0.7), wm.b * 0.45 * kick);
    gloss = mix(0.74, 0.3, wm.g) * (0.7 + 0.3 * st);
    specK = mix(0.9, 0.18, wm.g);
    if (kick > 0.5) { gloss *= 0.75; specK *= 0.55; }
    h = st; bk = 0.00012;
  } else if (mat == ${MAT.DISPLAY}) {
    // the dot display behind a scratched, hazy glass
    vec3 dt = texture(uDispTex, vec2(vUV.x, 1.0 - vUV.y)).rgb;
    albedo = vec3(0.008) + dt * 0.03 * step(0.001, uDispK); // a machine switched off shows black glass
    emit = dt * uDispK;
    float sc = texture(uSteelTex, vUV * vec2(1.3, 0.45) + 0.37).r;
    emit += vec3(0.012, 0.006, 0.002) * uDispK * (0.2 + 0.5 * fbm(vUV * vec2(7.0, 2.5)));
#if LOOK != 0
    emit *= uDispTint;
#endif
    gloss = 0.93 - abs(sc - 0.55) * 0.9; specK = 0.35;
  } else if (mat == ${MAT.BUTTON}) {
    // a push button's deep plastic cap, its label printed on the face, grubby at the edges
    int which = int(param + 0.5); // 1 play, 2 change, 3 the dispenser's face
    vec4 br = which == 1 ? uBtnPlay : which == 2 ? uBtnChange : uBtnDisp;
    vec2 buv = clamp(vec2((L.x - br.x) / (br.y - br.x), (br.w - L.z) / (br.w - br.z)), 0.0, 1.0);
    float face = step(0.8, -N0.y);
    float lab = face * texture(uLabelTex, vec2(buv.x, (buv.y + float(which - 1)) / ${LABEL_ROWS.toFixed(1)})).r;
    vec3 plastic = which == 1 ? vec3(0.62, 0.3, 0.04) : which == 2 ? vec3(0.7, 0.68, 0.62) : vec3(0.03, 0.03, 0.032);
    plastic *= 0.86 + 0.2 * vnoise(L.xz * 300.0);
    float edge = min(min(buv.x, 1.0 - buv.x), min(buv.y, 1.0 - buv.y));
    float dirt = (1.0 - smoothstep(0.0, 0.14, edge)) * 0.55 + smoothstep(0.62, 0.9, fbm(L.xz * 60.0)) * 0.25;
    vec3 ink = which == 3 ? vec3(0.62, 0.6, 0.55) : vec3(0.025);
    float worn = which == 3 ? smoothstep(0.45, 0.75, fbm(L.xz * 160.0)) : 0.0; // the print rubbed off in places
    albedo = mix(plastic, ink, lab * 0.93 * (1.0 - worn));
    albedo = mix(albedo, vec3(0.05, 0.04, 0.03), dirt * (which == 1 ? 0.45 : 0.7));
    gloss = 0.72 - dirt * 0.3; specK = 0.45;
    if (which == 1) {
      // lit from inside: brightest in the middle, the print dark over it
      float mid = 1.0 - smoothstep(0.1, 0.75, length((buv - 0.5) * vec2(1.0, 1.6)));
      emit = vec3(1.0, 0.46, 0.05) * uBtnGlow.x * (0.45 + 0.75 * mid) * (1.0 - lab * 0.92) * (1.0 - dirt * 0.6) * (0.7 + 0.3 * face);
    } else if (which == 2) {
      emit = vec3(0.9, 0.88, 0.8) * uBtnGlow.y * 0.3 * (1.0 - lab * 0.9);
    }
  } else {
    // the arcade's walls: dark paint, neon tubes
    albedo = vec3(0.025, 0.02, 0.035) * (0.8 + 0.4 * vnoise(vUV * 3.0));
    gloss = 0.1; specK = 0.05;
    if (param > 2.5) {
      // the arcade's back wall behind the long cabinet (two iPads): a dim blacklit glow, panel lines, a cyan tube
      float hz = smoothstep(-0.9, 1.3, vPos.z);
      emit = mix(vec3(0.01, 0.007, 0.025), vec3(0.04, 0.016, 0.06), hz);
      emit *= 0.8 + 0.2 * smoothstep(0.45, 0.5, abs(fract(vPos.x / 0.9) - 0.5));
    } else if (param > 1.5) emit = uNeonB * 2.5; else if (param > 0.5) emit = uNeonA * 2.5;
#if LOOK == 1
    if (param < 0.5) {
      // a bar's wall: dark vertical boards up to the chair rail, nicotine plaster above it
      float wh = vUV.y;
      if (wh < 1.5) {
        float bf = fract(vUV.x / 0.14);
        float gv = 1.0 - smoothstep(0.0, 0.06, min(bf, 1.0 - bf));
        albedo = mix(vec3(0.07, 0.035, 0.016) * (0.6 + 0.8 * fbm(vec2(vUV.x * 8.0, wh * 1.5))), vec3(0.01), gv * 0.8);
      } else {
        albedo = vec3(0.2, 0.15, 0.08) * (0.7 + 0.4 * fbm(vUV * 2.0));
        albedo = mix(albedo, vec3(0.03, 0.02, 0.012), 1.0 - smoothstep(0.0, 0.05, abs(wh - 1.5)));
      }
      emit += albedo * 0.22;
    }
    if (param > 2.5) emit = vec3(0.045, 0.026, 0.01) * (0.6 + 0.4 * smoothstep(-0.9, 1.3, vPos.z));
#endif
#if LOOK == 2
    if (param < 0.5 || param > 2.5) {
      // splatters of fluorescent paint on black walls
      vec2 q = vUV * 1.6;
      vec2 cid = floor(q);
      vec2 f = fract(q) - 0.5;
      vec2 off = (vec2(hash12(cid + 3.1), hash12(cid + 7.7)) - 0.5) * 0.5;
      float rad = 0.04 + 0.1 * hash12(cid + 1.9);
      float sp = step(0.45, hash12(cid)) * (1.0 - smoothstep(rad * 0.7, rad, length(f - off)));
      emit += uInk[int(hash12(cid + 5.5) * 3.99)] * sp * 0.5 + vec3(0.015, 0.006, 0.04);
    }
#endif
  }
  if (bk > 0.0) N = bumpN(N, vPos, h, bk);
  float sh = keyShadow(vPos, N0);
  ao *= ballOcc(vPos, N0, -1);
#if LOOK == 2
  emit *= uGlowK;
#endif
  vec3 col = shade(vPos, N, albedo, gloss, specK, ao, sh) + emit;
  if (mat == ${MAT.CARPET}) {
    // the floor is lit by the room's spots, not the machine's
    float pool = 0.0;
    for (int k = -1; k <= 1; k++) { vec2 d = (vPos.xy - vec2(float(k) * uPitch, -0.55)) / vec2(0.45, 0.6); pool += exp(-dot(d, d)); }
    col = albedo * (uSky * 2.0 + uKCol * 0.05 * pool) + emit;
  }
  fragColor = finish(col);
}
`;
};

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
const fsBall = (look) => `${HEAD}
#define LOOK ${look}
${GLSL}
${ballGlsl(look)}
uniform int uSelf;
uniform int uBSeed;
in vec3 vPos; in vec3 vN; in vec3 vObj;
out vec4 fragColor;
void main() {
  vec3 n = normalize(vObj);
  float px = length(fwidth(n));
  float h, seam, gloss;
  bSeed = float(uBSeed);
  vec3 albedo = ballSurface(n, px, h, seam, gloss);
  vec3 N0 = normalize(vN);
  vec3 N = bumpN(N0, vPos, h, 0.0009);
  float sh = keyShadow(vPos, N0);
  float ao = ballOcc(vPos, N0, uSelf) * mix(0.55, 1.0, smoothstep(-0.9, 0.3, N0.z));
  vec3 col = shade(vPos, N, albedo, gloss, bSpecK, ao, sh);
#if LOOK == 2
  col += bGlow;
#endif
  // rubber: a soft sheen at the rim of the silhouette
  vec3 V = normalize(uEye - vPos);
  col += albedo * pow(1.0 - max(dot(N0, V), 0.0), 3.0) * uKCol * 0.04 * spot(vPos);
  fragColor = finish(col);
}
`;

// --- the white net: camera-facing strips rounded in the shader ---
const VS_NET = `${HEAD}
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec2 aUV;
uniform mat4 uVP;
uniform vec3 uOff;  // the net is simulated in true metres and drawn moved (two iPads: the bridge's length along y)
out vec3 vPos; out vec3 vSide; out vec2 vUV;
void main() { vPos = aPos + uOff; vSide = aNrm; vUV = aUV; gl_Position = uVP * vec4(vPos, 1.0); }
`;
const fsNet = (look) => `${HEAD}
#define LOOK ${look}
${GLSL}
uniform vec3 uNetCol;
uniform vec3 uNetGlow;
in vec3 vPos; in vec3 vSide; in vec2 vUV;
out vec4 fragColor;
void main() {
#if LOOK == 1
  // a net that has seen a lot of games: some cords snapped, their ends hanging short (the cord's id is the whole part of uv.x)
  float segId = floor(vUV.x);
  float along = fract(vUV.x);
  if (hash12(vec2(segId, 3.7)) > 0.93 && along > 0.35 + 0.4 * hash12(vec2(segId, 1.3))) discard;
#endif
  vec3 S = normalize(vSide);
  vec3 V = normalize(uEye - vPos);
  vec3 F = normalize(V - S * dot(V, S));
  float s = clamp(vUV.y, -1.0, 1.0);
  vec3 N = normalize(F * sqrt(max(1.0 - s * s, 0.0)) + S * s);
  vec3 albedo = uNetCol * (0.85 + 0.15 * vnoise(vPos.xy * 900.0 + vPos.z * 300.0));
  float sh = keyShadow(vPos, N);
  float ao = ballOcc(vPos, N, -1);
  vec3 col = shade(vPos, N, albedo, 0.25, 0.15, ao, sh);
  // nylon lets light through: a soft glow from the spot behind it
  col += albedo * uKCol * spot(vPos) * sh * 0.12;
#if LOOK == 1
  col *= 0.78 + 0.3 * vnoise(vPos.xz * 60.0 + vPos.y * 20.0); // grey and grubby
#endif
#if LOOK == 2
  col += uNetGlow * (0.8 + 0.2 * vnoise(vPos.xy * 300.0 + vPos.z * 100.0)); // white nylon glows under UV
#endif
  fragColor = finish(col);
}
`;

// --- the cage's black netting: a diamond mesh, drawn see-through ---
const VS_CAGE = `${HEAD}
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec2 aUV;
uniform mat4 uVP;
uniform mat4 uModel;
out vec3 vPos; out vec3 vN; out vec2 vUV;
void main() { vec4 w = uModel * vec4(aPos, 1.0); vPos = w.xyz; vN = aNrm; vUV = aUV; gl_Position = uVP * w; }
`;
const fsCage = (look) => `${HEAD}
#define LOOK ${look}
${GLSL}
uniform vec3 uCageCol;
uniform vec3 uCageEmit;
in vec3 vPos; in vec3 vN; in vec2 vUV;
out vec4 fragColor;
void main() {
  vec2 q = mat2(0.7071, -0.7071, 0.7071, 0.7071) * vUV / 0.045;
  vec2 f = abs(fract(q) - 0.5);
  float d = 0.5 - max(f.x, f.y); // distance to the nearest strand, in cells
  float w = 0.035;
  float aa = max(fwidth(q.x), fwidth(q.y));
  float cov = 1.0 - smoothstep(w - aa * 0.7, w + aa * 0.7, d);
  cov = mix(cov, 4.2 * w, smoothstep(0.15, 0.6, aa)); // too fine to see: a veil
  // the knots
  vec2 kf = fract(q) - 0.5;
  float knot = 1.0 - smoothstep(0.06 - aa, 0.06 + aa, min(length(kf - vec2(0.5)), length(kf + vec2(0.5))));
  cov = max(cov, knot * (1.0 - smoothstep(0.3, 0.6, aa)));
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - vPos);
  if (dot(N, V) < 0.0) N = -N;
  float sh = keyShadow(vPos, N);
  vec3 col = shade(vPos, N, uCageCol, 0.2, 0.06, 1.0, sh);
#if LOOK == 2
  col += uCageEmit;
#endif
  vec4 c = finish(col);
  fragColor = vec4(c.rgb, cov * 0.92);
}
`;

// ---------------------------------------------------------------------------------------------

/**
 * @param {{ canvas: HTMLCanvasElement, tuning?: object, side?: number, shadowSize?: number }} o
 */
export function createView({ canvas, tuning, side = 0, shadowSize = 2048, look: look0 = 0 }) {
  let kit = null;
  let gl = null;
  let res = null;
  // The scene (tuning.js LOOKS): Classic 0, Retro 1, Blacklight 2. What it changes: the palettes below,
  // the shaders (compiled for it: `#define LOOK`) and the painted board and signs.
  let look = Number.isInteger(look0) && look0 >= 0 && look0 < LOOKS.length ? look0 : 0;
  let LT = SCENES[look].light;
  let teams = SCENES[look].teams;
  let mats = SCENES[look].mats;
  let fx = SCENES[look].fx;
  let geo = null, cam = null;
  let sideI = side ? 1 : 0;
  let cw = canvas.clientWidth || 820, ch = canvas.clientHeight || 1180, dpr = 1;
  let dirty = true;
  let lastSig = NaN;
  let dispVersion = 0;
  let orbit = null;
  let net = null;
  let lastNow = -1;
  let neighbours = true;
  let shStr = 1; // shadow strength (1 on one iPad)
  let keyCone = LT.keyCone; // the spot's pool: the one-iPad machine's, or the long cabinet's part's
  // The front's painted pieces, kept so a lost context can be rebuilt without painting again.
  const art = { wear: null, steel: null, labels: null, disp: canvas2d(8, 8), dispKey: '' };
  paintDisplay(art.disp, displayBits(displayText(null)));

  // per-frame scratch, made once
  const picM = new Float32Array(16);
  const scrM = new Float32Array(16);
  const vpM = new Float32Array(16);
  const orbV = new Float32Array(16);
  const orbP = new Float32Array(16);
  const ident = mat4.create();
  const lightVP = new Float32Array(16);
  const lightView = new Float32Array(16);
  const lightProj = new Float32Array(16);
  const gateM = mat4.create();
  const nbM = [mat4.create(), mat4.create()];
  const ballM = new Float32Array(16);
  const lightPos = new Float32Array(MAX_LIGHTS * 4);
  const lightCol = new Float32Array(MAX_LIGHTS * 3);
  const ballU = new Float32Array(MAX_BALLS * 4);
  const nbBallU = new Float32Array(MAX_BALLS * 4);
  const quat = new Float32Array(MAX_BALLS * 4);
  for (let i = 0; i < MAX_BALLS; i++) quat[i * 4 + 3] = 1;
  const shown = []; // per drawn ball: { x, y, z, slot }
  for (let i = 0; i < MAX_BALLS; i++) shown.push({ x: 0, y: 0, z: 0, slot: 0, id: -1 });
  let nShown = 0;
  const dig = new Float32Array(8);
  const digNb = new Float32Array([10, 10, 0, 10, 10, 10, 4, 0]);
  const eye = [0, 0, 0];
  const tmpP = { u: 0, v: 0, d: 0 };
  const tmpL = { x: 0, y: 0 };
  const keyDir = (() => {
    const d = SCENES[0].light.keyDir, l = Math.hypot(d[0], d[1], d[2]); // one direction for every scene
    return [d[0] / l, d[1] / l, d[2] / l];
  })();
  let shadowTexel = 1 / shadowSize;
  let shadowSoft = 2;
  const nbBalls = []; // the idle neighbours' balls, in their own frame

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
    buildLookPrograms(r);
    r.shadow = k.shadowTarget(shadowSize);
    res = r;
    if (geo) buildScene();
    if (duo) buildDuoScene();
    dirty = true;
  }

  /** The shaders of the scene in use (Classic's are the code that always was; the others add under `#if LOOK`). */
  function buildLookPrograms(r) {
    for (const key of ['pMach', 'pBall', 'pNet', 'pCage']) {
      if (r[key]) { r[key].dispose(); r[key] = null; }
    }
    r.pMach = kit.program(VS_MACH, fsMach(look));
    r.pBall = kit.program(VS_BALL, fsBall(look));
    r.pNet = kit.program(VS_NET, fsNet(look));
    r.pCage = kit.program(VS_CAGE, fsCage(look));
  }

  /** The painted pieces that differ by scene: the backboard's print and the two signs. */
  function buildLookTextures(target, g, mg) {
    for (const key of ['boardTex', 'panelTex', 'marqTex']) {
      if (target[key]) { target[key].dispose(); target[key] = null; }
    }
    target.boardTex = kit.texture(paintBoard(g, 1024, look), { mipmap: true, srgb: true, aniso: 8 });
    target.panelTex = kit.texture(paintSign(mg, 'panel', 1024, look), { mipmap: true, srgb: false, aniso: 8 });
    target.marqTex = kit.texture(paintSign(mg, 'marquee', 1024, look), { mipmap: true, srgb: false, aniso: 8 });
  }

  function buildScene() {
    const r = res;
    if (!r) return;
    for (const key of ['cabinet', 'netting', 'gate', 'room', 'ball', 'net', 'frontTex', 'steelTex', 'labelTex', 'dispTex']) {
      if (r[key]) { r[key].dispose(); r[key] = null; }
    }
    // one iPad: the score and the clock in two units under the board (machine.js ledLayout), as the camera leaves no room above it
    const mg = geo.bridge ? geo : { ...geo, ledAside: true, ledOther: otherUnit };
    const m = buildMachine(mg);
    const mk = (g) => kit.mesh({ position: g.position, normal: g.normal, uv: g.uv, extra: g.extra, extraSize: g.extraSize, index: g.index });
    r.cabinet = mk(m.cabinet);
    r.gate = mk(m.gate);
    r.room = mk(m.room);
    r.netting = kit.mesh({ position: m.netting.position, normal: m.netting.normal, uv: m.netting.uv, index: m.netting.index });
    const bg = ballGeometry(geo.ballR);
    r.ball = kit.mesh({ position: bg.position, normal: bg.normal, uv: bg.uv, index: bg.index });
    r.led = m.led;
    buildLookTextures(r, geo, mg);
    r.mg = mg;
    if (!art.wear) art.wear = paintFrontWear();
    if (!art.steel) art.steel = paintSteel();
    if (!art.labels) art.labels = paintLabels();
    r.frontTex = kit.texture(art.wear, { mipmap: true, srgb: false, aniso: 8 });
    r.steelTex = kit.texture(art.steel, { mipmap: true, srgb: false, aniso: 8, repeat: true });
    r.labelTex = kit.texture(art.labels, { mipmap: true, srgb: false, aniso: 8 });
    r.dispTex = kit.texture(art.disp, { mipmap: true, srgb: true, aniso: 8 });
    net = createNet(geo, m.hooks);
    r.net = kit.mesh({ position: net.position, normal: net.normal, uv: net.uv, index: net.index, dynamic: ['position', 'normal'] });
    r.gb = gateBar(geo, null);
    r.rampLen = Math.hypot(geo.rampEndY - geo.trayLen, geo.rampTopZ);
    // the neighbours stand either side
    const pitch = machinePitch(geo);
    r.pitch = pitch;
    mat4.translate(-pitch, 0, 0, nbM[0]);
    mat4.translate(pitch, 0, 0, nbM[1]);
    nbBalls.length = 0;
    const R = geo.ballR;
    for (const [x, y] of [[-0.21, R + 0.004], [-0.03, R + 0.01], [0.16, R + 0.002]]) nbBalls.push([x, y, R]);
    fitShadow();
    dirty = true;
  }

  // The key light's box: the cage, the rail and the cabinet top.
  function fitShadow() {
    const c = [0, 0.45, 0.6];
    const e = [c[0] + keyDir[0] * 6, c[1] + keyDir[1] * 6, c[2] + keyDir[2] * 6];
    mat4.lookAt(e, c, [0, 1, 0], lightView);
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
    const p = [0, 0, 0];
    const W = geo.halfW + 0.06;
    for (const X of [-W, W]) for (const Y of [-0.12, geo.backY + 0.1]) for (const Z of [-0.06, geo.wallZ + 0.1]) {
      mat4.transformPoint(lightView, X, Y, Z, p);
      x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]);
      y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]);
      z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]);
    }
    mat4.ortho(x0, x1, y0, y1, -z1 - 0.3, -z0 + 0.3, lightProj);
    mat4.mul(lightProj, lightView, lightVP);
    const texelM = Math.max(x1 - x0, y1 - y0) / shadowSize;
    shadowTexel = 1 / shadowSize;
    shadowSoft = Math.max(1.2, 0.0045 / texelM);
  }

  // --- the model's balls ---

  function quatStep(i, wx, wy, wz, dt) {
    const o = i * 4;
    const x = quat[o], y = quat[o + 1], z = quat[o + 2], w = quat[o + 3];
    const h = 0.5 * dt;
    // dq = 0.5 * (w, 0) * q
    let nx = x + h * (wx * w + wy * z - wz * y);
    let ny = y + h * (wy * w + wz * x - wx * z);
    let nz = z + h * (wz * w + wx * y - wy * x);
    let nw = w - h * (wx * x + wy * y + wz * z);
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz + nw * nw) || 1;
    quat[o] = nx / l; quat[o + 1] = ny / l; quat[o + 2] = nz / l; quat[o + 3] = nw / l;
  }

  function ballMatrix(q, o, x, y, z, out) {
    const qx = q[o], qy = q[o + 1], qz = q[o + 2], qw = q[o + 3];
    const xx = qx * qx, yy = qy * qy, zz = qz * qz, xy = qx * qy, xz = qx * qz, yz = qy * qz, wx = qw * qx, wy = qw * qy, wz = qw * qz;
    out[0] = 1 - 2 * (yy + zz); out[1] = 2 * (xy + wz); out[2] = 2 * (xz - wy); out[3] = 0;
    out[4] = 2 * (xy - wz); out[5] = 1 - 2 * (xx + zz); out[6] = 2 * (yz + wx); out[7] = 0;
    out[8] = 2 * (xz + wy); out[9] = 2 * (yz - wx); out[10] = 1 - 2 * (xx + yy); out[11] = 0;
    out[12] = x; out[13] = y; out[14] = z; out[15] = 1;
    return out;
  }

  /** Which balls to draw and where; spins the view's own orientations. Returns a signature. */
  function fillBalls(model, dtS) {
    nShown = 0;
    let sig = 0;
    const balls = model.balls || [];
    const held = model.held;
    const n = Math.min(MAX_BALLS, balls.length);
    for (let i = 0; i < n; i++) {
      const b = balls[i];
      if (!b || b.st === ST_LOST) continue;
      let x = b.x, y = b.y, z = b.z;
      const isHeld = b.st === ST_HELD || (held && held.id === b.id);
      if (isHeld) {
        if (!held || held.id !== b.id) continue;
        x = held.x; y = held.y; z = held.z;
      } else if (!model.spinAngles && dtS > 0) {
        const wx = b.wx || 0, wy = b.wy || 0, wz = b.wz || 0;
        if (wx || wy || wz) quatStep(i, wx, wy, wz, dtS);
      }
      const s = shown[nShown++];
      s.x = x; s.y = y; s.z = z; s.slot = i; s.id = b.id;
      sig += (x * 1.3 + y * 2.9 + z * 4.7) * (i + 1);
    }
    const q = model.spinAngles || quat;
    for (let k = 0; k < nShown; k++) {
      const s = shown[k];
      const o = s.slot * 4;
      sig += (q[o] * 3.1 + q[o + 1] * 5.3 + q[o + 2] * 7.7) * (k + 1);
      ballU[k * 4] = s.x; ballU[k * 4 + 1] = s.y; ballU[k * 4 + 2] = s.z; ballU[k * 4 + 3] = geo.ballR;
    }
    for (let k = nShown; k < MAX_BALLS; k++) ballU[k * 4 + 3] = 0;
    return sig + nShown * 1e4;
  }

  function setDigits(model) {
    const score = Math.max(0, Math.min(999, Math.round(model.score || 0)));
    dig[0] = score >= 100 ? Math.floor(score / 100) : 10;
    dig[1] = score >= 10 ? Math.floor(score / 10) % 10 : 10;
    dig[2] = score % 10;
    const other = model.otherScore;
    if (other == null) { dig[3] = dig[4] = dig[5] = 10; }
    else {
      const o = Math.max(0, Math.min(999, Math.round(other)));
      dig[3] = o >= 100 ? Math.floor(o / 100) : 10;
      dig[4] = o >= 10 ? Math.floor(o / 10) % 10 : 10;
      dig[5] = o % 10;
    }
    let dp = 0;
    const phase = model.phase || 'play';
    const t = Math.max(0, model.timeLeftS == null ? 0 : model.timeLeftS);
    if (phase === 'countdown' && model.countdown > 0) {
      dig[6] = 10; dig[7] = Math.min(9, model.countdown | 0);
    } else if (phase === 'attract' || phase === 'coin') {
      dig[6] = 11; dig[7] = 11;
    } else if (phase === 'play' && t < 10 && t > 0) {
      const tenths = Math.min(99, Math.floor(t * 10));
      dig[6] = Math.floor(tenths / 10); dig[7] = tenths % 10; dp = 1;
    } else {
      const s = Math.min(99, Math.ceil(t - 1e-6));
      dig[6] = s >= 10 ? Math.floor(s / 10) : 10; dig[7] = s % 10;
    }
    return dp;
  }

  function signature(model, ballSig) {
    let s = ballSig;
    s += (model.score || 0) * 17 + (model.otherScore || 0) * 23 + Math.floor((model.timeLeftS || 0) * 10) * 31;
    s += (model.hot ? 1 : 0) * 41 + (model.lit ? 1 : 0) * 43 + (model.gate01 || 0) * 47 + (model.flashScore01 || 0) * 53;
    s += (model.countdown || 0) * 59 + (model.phase ? model.phase.length * 61 + model.phase.charCodeAt(0) : 0);
    s += model.held ? (model.held.x * 67 + model.held.y * 71 + model.held.z * 73) : 0;
    s += (model.front01 || 0) * 79 + (model.dispK || 0) * 83 + (model.btnGlow || 0) * 89 + (model.btnPress || 0) * 97 + dispVersion * 101;
    if (model.lane) s += model.lane.angle * 3331 + model.lane.L * 0.13 + model.lane.cfg.W * 0.7;
    if (orbit) s += orbit.eye[0] * 101 + orbit.eye[1] * 103 + orbit.eye[2] * 107 + orbit.target[0] * 109 + orbit.target[1] * 113 + orbit.target[2] * 127;
    return s + sideI * 7;
  }

  // --- drawing ---

  function setLighting(p, self) {
    const u = p.u;
    gl.uniform3f(u.uEye, eye[0], eye[1], eye[2]);
    gl.uniform3f(u.uKDir, keyDir[0], keyDir[1], keyDir[2]);
    gl.uniform3fv(u.uKCol, LT.keyCol);
    gl.uniform4fv(u.uKCone, keyCone);
    gl.uniform1f(u.uMachineX, 0);
    gl.uniform1f(u.uKeyK, 1);
    gl.uniform3fv(u.uSky, LT.skyCol);
    gl.uniform3fv(u.uGround, LT.groundCol);
    gl.uniform3fv(u.uEnvTop, LT.envTop);
    gl.uniform3fv(u.uEnvHorizon, LT.envHorizon);
    gl.uniform3fv(u.uEnvSpot, LT.envSpot);
    gl.uniform3fv(u.uNeonA, LT.envNeonA);
    gl.uniform3fv(u.uNeonB, LT.envNeonB);
    gl.uniform1f(u.uExposure, LT.exposure);
    gl.uniformMatrix4fv(u.uShVP, false, lightVP);
    gl.uniform1f(u.uShTexel, shadowTexel);
    gl.uniform1f(u.uShSoft, shadowSoft);
    gl.uniform1f(u.uShOn, 1);
    gl.uniform1f(u.uShStr, shStr);
    kit.bindTexture(u.uShMap, 7, res.shadow.tex);
    gl.uniform4fv(u.uLPos, lightPos);
    gl.uniform3fv(u.uLCol, lightCol);
    gl.uniform4fv(u.uBall, ballU);
    gl.uniform1i(u.uBallN, nShown);
  }

  function setLights(model, tS, team, g = geo, L = res.led, yOff = 0) {
    const hot = !!model.hot;
    const flash = model.flashScore01 || 0;
    // 0: the LED panel's glow on the board top; 1: the lit rim; 2: the hot wash; 3: the marquee
    const ledK = LT.ledLight * (1 + flash * 1.5) * (hot ? 1.6 : 1);
    setLight(0, 0, g.backY - 0.3, L.zc - 0.02, -0.05, team.led[0] * ledK, team.led[1] * ledK, team.led[2] * ledK);
    const lit = model.lit ? 1 : 0;
    const rk = LT.rimLight * lit * (0.8 + 0.2 * Math.sin(tS * 7));
    setLight(1, 0, g.rimY, g.rimZ + 0.01, 0.01, LT.rimGlow[0] * rk, LT.rimGlow[1] * rk, LT.rimGlow[2] * rk);
    const hk = hot ? 0.55 + 0.45 * Math.sin(tS * 9) : 0;
    setLight(2, 0, 0.45 + yOff, 1.15, -0.12, LT.hotWash[0] * hk, LT.hotWash[1] * hk, LT.hotWash[2] * hk);
    const mk = 0.03;
    setLight(3, 0, 0.3 + yOff, 1.0, -0.1, team.led[0] * mk, team.led[1] * mk, team.led[2] * mk);
    // At the machine's front (the result): a warm room spot on it, and the display's amber spill.
    const fr = Math.max(0, Math.min(1, model.front01 || 0));
    if (fr > 0 && !hot) {
      const k = LT.frontSpot * fr;
      setLight(2, 0.2, -1.1, 0.75, 0.3, LT.frontCol[0] * k, LT.frontCol[1] * k, LT.frontCol[2] * k);
      const dk = LT.dispSpill * fr * Math.max(0, model.dispK || 0);
      setLight(3, 0, FRONT.y - 0.12, (FRONT.display.z0 + FRONT.display.z1) / 2, -0.02, LT.dispCol[0] * dk, LT.dispCol[1] * dk, LT.dispCol[2] * dk);
    }
  }

  function setLight(i, x, y, z, soft, r, g, b) {
    lightPos[i * 4] = x; lightPos[i * 4 + 1] = y; lightPos[i * 4 + 2] = z; lightPos[i * 4 + 3] = soft;
    lightCol[i * 3] = r; lightCol[i * 3 + 1] = g; lightCol[i * 3 + 2] = b;
  }

  // the scene's colours as the shaders want them (linear); applyPalette() fills them for the scene in use
  let tLin, vLin, sLin, ledOffLin, carpetLin, woodLin, woodDarkLin, netLin, cageLin;
  const inkLin = new Float32Array(12);
  const ZERO3 = [0, 0, 0];
  function applyPalette() {
    const sc = SCENES[look];
    LT = sc.light; teams = sc.teams; mats = sc.mats; fx = sc.fx;
    keyCone = LT.keyCone;
    tLin = [lin(teams[0].paint), lin(teams[1].paint)];
    vLin = [lin(teams[0].vinyl), lin(teams[1].vinyl)];
    sLin = [lin(teams[0].stripe), lin(teams[1].stripe)];
    ledOffLin = [lin(teams[0].ledOff), lin(teams[1].ledOff)];
    mats.carpetInk.forEach((c, i) => inkLin.set(lin(c), i * 3));
    carpetLin = lin(mats.carpet);
    woodLin = lin(mats.wood); woodDarkLin = lin(mats.woodDark);
    netLin = lin(mats.net); cageLin = lin(mats.cage);
  }
  applyPalette();

  function machineUniforms(p, ti, model, tS, dp, neighbour, L = res.led) {
    const u = p.u;
    const team = teams[ti];
    gl.uniform3fv(u.uPaint, tLin[ti]);
    gl.uniform3fv(u.uVinyl, vLin[ti]);
    gl.uniform3fv(u.uStripe, sLin[ti]);
    gl.uniform3fv(u.uFluor, team.fluor || ZERO3);
    gl.uniform3fv(u.uDispTint, fx.dispTint);
    gl.uniform1f(u.uGlowK, neighbour ? 0.55 : 1);
    if (neighbour) {
      gl.uniform3f(u.uLed, team.led[0] * 0.8, team.led[1] * 0.8, team.led[2] * 0.8);
      gl.uniform1fv(u.uDig, digNb);
      gl.uniform1f(u.uDp, 0);
      gl.uniform1f(u.uChase, 0.35);
      gl.uniform1f(u.uBulbs, 0.55);
      gl.uniform1f(u.uLit, 0);
      gl.uniform1f(u.uDispK, 0);
      gl.uniform2f(u.uBtnGlow, 0.25, 0);
    } else {
      gl.uniform1f(u.uDispK, Math.max(0, model.dispK == null ? 0.5 : model.dispK));
      gl.uniform2f(u.uBtnGlow, Math.max(0, model.btnGlow == null ? 0.3 : model.btnGlow), Math.max(0, model.btnPress || 0));
      const flash = model.flashScore01 || 0;
      const hot = !!model.hot;
      const blink = hot && model.phase === 'play' ? 0.75 + 0.25 * (Math.sin(tS * 12) > 0 ? 1 : 0) : 1;
      const k = 1.5;
      gl.uniform3f(u.uLed, team.led[0] * k, team.led[1] * k, team.led[2] * k);
      gl.uniform1fv(u.uDig, dig);
      gl.uniform1f(u.uDp, dp);
      const attract = model.phase === 'attract' || model.phase === 'coin';
      gl.uniform1f(u.uChase, hot ? 1 : attract ? 0.35 : 0);
      gl.uniform1f(u.uBulbs, (hot ? 1.0 : 0.5) + flash * 0.8);
      gl.uniform1f(u.uLit, model.lit ? 1 : 0);
      gl.uniform4f(u.uLedScore, L.score.x, L.score.zc, L.score.h, 1 + flash * 1.2);
      gl.uniform4f(u.uLedClock, L.clock.x, L.clock.zc, L.clock.h, blink);
    }
    if (neighbour) {
      gl.uniform4f(u.uLedScore, L.score.x, L.score.zc, L.score.h, 0.8);
      gl.uniform4f(u.uLedClock, L.clock.x, L.clock.zc, L.clock.h, 0.8);
    }
    const ot = teams[1 - ti].led;
    gl.uniform3f(u.uLedOther, ot[0] * 1.2, ot[1] * 1.2, ot[2] * 1.2);
    gl.uniform4f(u.uLedOther4, L.other.x, L.other.zc, L.other.h, 1);
    gl.uniform3fv(u.uLedOff, ledOffLin[ti]);
    gl.uniform1f(u.uGhostOther, L.bigOther ? 0 : 1);
  }

  function drawBallMesh(p, k, model) {
    const s = shown[k];
    const q = model.spinAngles || quat;
    ballMatrix(q, s.slot * 4, s.x, s.y, s.z, ballM);
    gl.uniformMatrix4fv(p.u.uModel, false, ballM);
    if (p.u.uSelf) gl.uniform1i(p.u.uSelf, k);
    if (p.u.uBSeed) gl.uniform1i(p.u.uBSeed, s.slot);
    res.ball.draw();
  }

  /**
   * One frame.
   * @param {object} model see the contract, section 7
   * @param {number} now ms on the performance.now() clock
   */
  function draw(model, now) {
    if (!res || !geo || !cam || !model || kit.lost) return;
    if (!model.lane && !orbit) return;
    const r = res;
    const dtS = lastNow < 0 ? 0 : Math.max(0, Math.min(0.05, (now - lastNow) / 1000));
    lastNow = now;
    const ti = model.side != null ? (model.side ? 1 : 0) : sideI;
    const team = teams[ti];
    const tS = model.timeS != null ? model.timeS : now / 1000;
    const ballSig = fillBalls(model, dtS);
    const netAwake = !model.reducedMotion ? net.step(dtS, shown, nShown, geo.ballR) : (net.reset(), false);
    const animating = netAwake || model.hot || model.lit || (model.flashScore01 || 0) > 0 || model.phase === 'attract' || model.phase === 'coin';
    const sig = signature(model, ballSig) + cw * 0.001 + ch * 0.0007 + canvas.width * 1e-6 + ti;
    if (!dirty && !animating && sig === lastSig) return;
    lastSig = sig;
    dirty = false;
    const dp = setDigits(model);
    setLights(model, tS, team);

    // the gate bar: dropped into its slot by gate01
    const g01 = Math.max(0, Math.min(1, model.gate01 || 0));
    const gb = r.gb;
    if (model.gate && Number.isFinite(model.gate.y)) { gb.y = model.gate.y; gb.z = model.gate.z; gb.r = model.gate.r || gb.r; }
    const drop = g01 * (SIMFIX.gateH + gb.r + 0.006);
    mat4.translate(0, gb.y - geo.rampNy * drop, gb.z - geo.rampNz * drop, gateM);

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);

    // ---- the key light's shadow map: the cabinet, the gate, the balls ----
    r.shadow.begin();
    gl.colorMask(false, false, false, false);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(2.0, 4.0);
    r.pDepth.use();
    gl.uniformMatrix4fv(r.pDepth.u.uVP, false, lightVP);
    gl.uniformMatrix4fv(r.pDepth.u.uModel, false, ident);
    r.cabinet.draw();
    gl.uniformMatrix4fv(r.pDepth.u.uModel, false, gateM);
    r.gate.draw();
    for (let k = 0; k < nShown; k++) drawBallMesh(r.pDepth, k, model);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.colorMask(true, true, true, true);

    // ---- the picture ----
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0.01, 0.008, 0.015, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (orbit) {
      mat4.perspective((orbit.fovDeg || 40) * Math.PI / 180, cw / ch, 0.03, 30, orbP);
      mat4.lookAt(orbit.eye, orbit.target, [0, 0, 1], orbV);
      mat4.mul(orbP, orbV, vpM);
      eye[0] = orbit.eye[0]; eye[1] = orbit.eye[1]; eye[2] = orbit.eye[2];
    } else {
      pictureMatrix(cam, 0.05, 30, picM);
      screenMatrix(model.lane, cw, ch, scrM);
      mul4(scrM, picM, vpM);
      eye[0] = cam.ex; eye[1] = cam.ey; eye[2] = cam.ez;
    }

    // the cabinet (ours, then the idle neighbours), the room, the gate
    const p = r.pMach;
    p.use();
    setLighting(p);
    gl.uniformMatrix4fv(p.u.uVP, false, vpM);
    kit.bindTexture(p.u.uBoardTex, 0, r.boardTex);
    kit.bindTexture(p.u.uPanelTex, 1, r.panelTex);
    kit.bindTexture(p.u.uMarqTex, 2, r.marqTex);
    kit.bindTexture(p.u.uFrontTex, 3, r.frontTex);
    kit.bindTexture(p.u.uSteelTex, 4, r.steelTex);
    kit.bindTexture(p.u.uLabelTex, 5, r.labelTex);
    kit.bindTexture(p.u.uDispTex, 6, r.dispTex);
    gl.uniform4f(p.u.uFrontRect, FRONT.x0, FRONT.x1, FRONT.z0, FRONT.z1);
    gl.uniform4f(p.u.uBtnPlay, FRONT.play.x0, FRONT.play.x1, FRONT.play.z0, FRONT.play.z1);
    gl.uniform4f(p.u.uBtnChange, FRONT.change.x0, FRONT.change.x1, FRONT.change.z0, FRONT.change.z1);
    { const d = dispenserFace(); gl.uniform4f(p.u.uBtnDisp, d.x0, d.x1, d.z0, d.z1); }
    gl.uniform4f(p.u.uDoorRect, FRONT.door.x0, FRONT.door.x1, FRONT.door.z0, FRONT.door.z1);
    gl.uniform1f(p.u.uTime, tS);
    gl.uniform3fv(p.u.uRimGlow, LT.rimGlow);
    gl.uniform3fv(p.u.uBulbCol, LT.bulbCol);
    gl.uniform1f(p.u.uGateS, (geo.gateY - geo.trayLen) * r.rampLen / (geo.rampEndY - geo.trayLen));
    gl.uniform1f(p.u.uRampLen, r.rampLen);
    gl.uniform1f(p.u.uAoStart, Math.fround(Math.fround(r.rampLen) * 0.75));
    gl.uniform1f(p.u.uPitch, r.pitch);
    gl.uniform1f(p.u.uRimY, geo.rimY);
    gl.uniform3fv(p.u.uInk, inkLin);
    gl.uniform3fv(p.u.uCarpet, carpetLin);
    gl.uniform3fv(p.u.uWood, woodLin);
    gl.uniform3fv(p.u.uWoodDark, woodDarkLin);
    machineUniforms(p, ti, model, tS, dp, false);
    gl.uniformMatrix4fv(p.u.uModel, false, ident);
    r.cabinet.draw();
    gl.uniformMatrix4fv(p.u.uModel, false, gateM);
    r.gate.draw();
    gl.uniformMatrix4fv(p.u.uModel, false, ident);
    gl.uniform1f(p.u.uShOn, 0);
    r.room.draw();
    // the neighbours: no shadow map, their own spot, their own resting balls for contact shadows
    machineUniforms(p, 1 - ti, model, tS, 0, true);
    for (let n = 0; n < (neighbours ? 2 : 0); n++) {
      const off = n ? r.pitch : -r.pitch;
      gl.uniform1f(p.u.uMachineX, off);
      gl.uniform1f(p.u.uKeyK, NB_KEY);
      for (let k = 0; k < MAX_BALLS; k++) nbBallU[k * 4 + 3] = 0;
      for (let k = 0; k < nbBalls.length; k++) {
        const b = nbBalls[k];
        nbBallU[k * 4] = b[0] + off; nbBallU[k * 4 + 1] = b[1]; nbBallU[k * 4 + 2] = b[2]; nbBallU[k * 4 + 3] = geo.ballR;
      }
      gl.uniform4fv(p.u.uBall, nbBallU);
      gl.uniform1i(p.u.uBallN, nbBalls.length);
      gl.uniformMatrix4fv(p.u.uModel, false, nbM[n]);
      r.cabinet.draw();
    }

    // the balls
    const bp = r.pBall;
    bp.use();
    setLighting(bp);
    gl.uniformMatrix4fv(bp.u.uVP, false, vpM);
    for (let k = 0; k < nShown; k++) drawBallMesh(bp, k, model);
    // the neighbours' balls, still in their trays
    gl.uniform1f(bp.u.uShOn, 0);
    gl.uniform1i(bp.u.uSelf, -1);
    for (let n = 0; n < (neighbours ? 2 : 0); n++) {
      const off = n ? r.pitch : -r.pitch;
      gl.uniform1f(bp.u.uMachineX, off);
      gl.uniform1f(bp.u.uKeyK, NB_KEY);
      for (let k = 0; k < nbBalls.length; k++) {
        const b = nbBalls[k];
        mat4.translate(b[0] + off, b[1], b[2], ballM);
        gl.uniformMatrix4fv(bp.u.uModel, false, ballM);
        r.ball.draw();
      }
    }

    // the net
    const nv = net.ribbons(eye[0], eye[1], eye[2]);
    r.net.update('position', net.position, nv);
    r.net.update('normal', net.normal, nv);
    const np = r.pNet;
    np.use();
    setLighting(np);
    gl.uniformMatrix4fv(np.u.uVP, false, vpM);
    gl.uniform3fv(np.u.uNetCol, netLin);
    gl.uniform3fv(np.u.uNetGlow, fx.netGlow);
    gl.uniform3f(np.u.uOff, 0, 0, 0);
    r.net.draw(gl.TRIANGLES, (nv / 4) * 6, 0);

    // the cage's netting, see-through, last
    const cp = r.pCage;
    cp.use();
    setLighting(cp);
    gl.uniformMatrix4fv(cp.u.uVP, false, vpM);
    gl.uniform3fv(cp.u.uCageCol, cageLin);
    gl.uniform3fv(cp.u.uCageEmit, fx.cageEmit);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.uniformMatrix4fv(cp.u.uModel, false, ident);
    r.netting.draw();
    gl.uniform1f(cp.u.uShOn, 0);
    for (let n = 0; n < (neighbours ? 2 : 0); n++) {
      gl.uniform1f(cp.u.uMachineX, n ? r.pitch : -r.pitch);
      gl.uniform1f(cp.u.uKeyK, NB_KEY);
      gl.uniformMatrix4fv(cp.u.uModel, false, nbM[n]);
      r.netting.draw();
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }


  // ===========================================================================================
  // Two iPads (CONTRACT-hoops.md section 17): one canvas, two viewports. The long cabinet is built from
  // the visual geometry (bridge.js); the balls are placed through warpY; the net is simulated in true
  // metres and drawn moved. Everything below is separate from the one-iPad path above.

  let duo = null; // { tgeo, vgeo, len, near, far, box: [near, far] }
  let otherUnit = false; // one-iPad scene: a third score unit for the other player (two iPads, style Own hoop)
  let duoOn = false;
  let lastDuoDraw = -1e9;
  const mkPart = () => {
    const q = new Float32Array(MAX_BALLS * 4);
    for (let i = 0; i < MAX_BALLS; i++) q[i * 4 + 3] = 1;
    return { quat: q, ballU: new Float32Array(MAX_BALLS * 4), shown: Array.from({ length: MAX_BALLS }, () => ({ x: 0, y: 0, z: 0, yv: 0, slot: 0, id: -1 })), n: 0 };
  };
  const dparts = [mkPart(), mkPart()];
  const dMat = mat4.create();
  const dGate = mat4.create();

  function disposeDuo() {
    if (res && res.d) {
      for (const key of Object.keys(res.d)) if (res.d[key] && res.d[key].dispose) res.d[key].dispose();
      res.d = null;
    }
  }

  /** The visual y where `cam`'s screen edge `v` meets the ramp. */
  function edgeY(cam, v) {
    const o = { x: 0, y: 0, z: 0, ok: false };
    let z = 0.05;
    for (let i = 0; i < 4; i++) {
      unproject(cam, cam.cx, v, z, o);
      if (!o.ok) return null;
      z = visualFloorZ(duo.vgeo, o.y);
    }
    return o.y;
  }

  function buildDuoScene() {
    const r = res;
    if (!r || !duo) return;
    disposeDuo();
    const vg = duo.vgeo;
    const d = {};
    const m = buildMachine(vg);
    const mk = (g) => kit.mesh({ position: g.position, normal: g.normal, uv: g.uv, extra: g.extra, extraSize: g.extraSize, index: g.index });
    d.cabinet = mk(m.cabinet);
    d.gate = mk(m.gate);
    d.room = mk(m.room);
    d.netting = kit.mesh({ position: m.netting.position, normal: m.netting.normal, uv: m.netting.uv, index: m.netting.index });
    const bg = ballGeometry(vg.ballR);
    d.ball = kit.mesh({ position: bg.position, normal: bg.normal, uv: bg.uv, index: bg.index });
    d.led = m.led;
    buildLookTextures(d, vg, vg);
    if (!art.wear) art.wear = paintFrontWear();
    if (!art.steel) art.steel = paintSteel();
    if (!art.labels) art.labels = paintLabels();
    d.frontTex = kit.texture(art.wear, { mipmap: true, srgb: false, aniso: 8 });
    d.steelTex = kit.texture(art.steel, { mipmap: true, srgb: false, aniso: 8, repeat: true });
    d.labelTex = kit.texture(art.labels, { mipmap: true, srgb: false, aniso: 8 });
    d.dispTex = kit.texture(art.disp, { mipmap: true, srgb: true, aniso: 8 });
    // the net hangs in true metres: its hooks move back by the bridge's length
    const hooks = m.hooks.map((h) => [h[0], h[1] - duo.len, h[2]]);
    d.netSim = createNet(duo.tgeo, hooks);
    d.net = kit.mesh({ position: d.netSim.position, normal: d.netSim.normal, uv: d.netSim.uv, index: d.netSim.index, dynamic: ['position', 'normal'] });
    d.gb = gateBar(vg, null);
    // the ramp's path length (uv.y) at the gate, and where its darkening under the board starts
    const B = vg.bridge;
    const yEnd = B.y1 + B.len;
    const cuts = [vg.trayLen, B.y0, yEnd, vg.rampEndY];
    const lens = [];
    for (let i = 0; i < 3; i++) lens.push(Math.hypot(cuts[i + 1] - cuts[i], visualFloorZ(vg, cuts[i + 1]) - visualFloorZ(vg, cuts[i])));
    d.rampLen = lens[0] + lens[1] + lens[2];
    const sAt = (y) => {
      let s0 = 0;
      for (let i = 0; i < 3; i++) {
        if (y <= cuts[i + 1]) return s0 + ((y - cuts[i]) / (cuts[i + 1] - cuts[i])) * lens[i];
        s0 += lens[i];
      }
      return s0;
    };
    d.gateS = sAt(vg.gateY);
    d.aoStart = d.rampLen - 0.25 * Math.hypot(duo.tgeo.rampEndY - duo.tgeo.trayLen, duo.tgeo.rampTopZ);
    d.pitch = machinePitch(vg);
    r.d = d;
    fitDuo();
    dirty = true;
  }

  // The key light's box and the spot's pool for each part: the near part's visible stretch of the ramp,
  // and the far part's (CONTRACT section 17).
  function fitDuo() {
    if (!duo) return;
    const vg = duo.vgeo;
    let yNearHi = edgeY(duo.near, duo.nearTopV);
    if (yNearHi == null) yNearHi = 2.6;
    let yFarLo = edgeY(duo.far, duo.farBotV);
    if (yFarLo == null) yFarLo = vg.rimY - 1.5;
    duo.box = [
      { y0: -0.15, y1: yNearHi + 0.3, c0: -0.1, c1: yNearHi + 0.9 }, // the spot's pool also covers the balls in the air above the bridge
      { y0: yFarLo - 0.3, y1: vg.backY + 0.1, c0: yFarLo - 1.4, c1: vg.backY },
    ];
  }

  function fitShadowDuo(b) {
    const vg = duo.vgeo;
    const c = [0, (b.y0 + b.y1) / 2, 0.6];
    const e = [c[0] + keyDir[0] * 6, c[1] + keyDir[1] * 6, c[2] + keyDir[2] * 6];
    mat4.lookAt(e, c, [0, 1, 0], lightView);
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
    const p = [0, 0, 0];
    const W = vg.halfW + 0.06;
    for (const X of [-W, W]) for (const Y of [b.y0, b.y1]) for (const Z of [-0.06, vg.wallZ + 0.1]) {
      mat4.transformPoint(lightView, X, Y, Z, p);
      x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]);
      y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]);
      z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]);
    }
    mat4.ortho(x0, x1, y0, y1, -z1 - 0.3, -z0 + 0.3, lightProj);
    mat4.mul(lightProj, lightView, lightVP);
    const texelM = Math.max(x1 - x0, y1 - y0) / shadowSize;
    shadowTexel = 1 / shadowSize;
    shadowSoft = Math.max(2.4, 0.011 / texelM);
  }

  /** Which of a part's balls to draw and where (true y kept for the net, visual y for the picture). */
  function fillDuo(st, model, dtS) {
    let n = 0;
    const balls = model.balls || [];
    const held = model.held;
    const m = Math.min(MAX_BALLS, balls.length);
    const vg = duo.vgeo;
    for (let i = 0; i < m; i++) {
      const b = balls[i];
      if (!b || b.st === ST_LOST) continue;
      let x = b.x, y = b.y, z = b.z;
      const isHeld = b.st === ST_HELD || (held && held.id === b.id);
      if (isHeld) {
        if (!held || held.id !== b.id) continue;
        x = held.x; y = held.y; z = held.z;
      } else if (!model.spinAngles && dtS > 0) {
        const wx = b.wx || 0, wy = b.wy || 0, wz = b.wz || 0;
        if (wx || wy || wz) quatStepIn(st.quat, i, wx, wy, wz, dtS);
      }
      const s = st.shown[n++];
      s.x = x; s.y = y; s.z = z; s.yv = warpY(duo.tgeo, duo.len, y, z); s.slot = i; s.id = b.id;
    }
    for (let k = 0; k < n; k++) {
      const s = st.shown[k];
      st.ballU[k * 4] = s.x; st.ballU[k * 4 + 1] = s.yv; st.ballU[k * 4 + 2] = s.z; st.ballU[k * 4 + 3] = vg.ballR;
    }
    for (let k = n; k < MAX_BALLS; k++) st.ballU[k * 4 + 3] = 0;
    st.n = n;
  }

  function quatStepIn(q, i, wx, wy, wz, dt) {
    const o = i * 4;
    const x = q[o], y = q[o + 1], z = q[o + 2], w = q[o + 3];
    const h = 0.5 * dt;
    const nx = x + h * (wx * w + wy * z - wz * y);
    const ny = y + h * (wy * w + wz * x - wx * z);
    const nz = z + h * (wz * w + wx * y - wy * x);
    const nw = w - h * (wx * x + wy * y + wz * z);
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz + nw * nw) || 1;
    q[o] = nx / l; q[o + 1] = ny / l; q[o + 2] = nz / l; q[o + 3] = nw / l;
  }

  function drawBallDuo(p, st, k, model) {
    const s = st.shown[k];
    const q = model.spinAngles || st.quat;
    ballMatrix(q, s.slot * 4, s.x, s.yv, s.z, ballM);
    gl.uniformMatrix4fv(p.u.uModel, false, ballM);
    if (p.u.uSelf) gl.uniform1i(p.u.uSelf, k);
    if (p.u.uBSeed) gl.uniform1i(p.u.uBSeed, s.slot);
    res.d.ball.draw();
  }

  /** One part: shadow pass, then its viewport. */
  function drawPart(part, idx, dtS, now) {
    const r = res;
    const d = r.d;
    const model = part.model;
    const zone = part.zone === 'far' ? 1 : 0;
    const st = dparts[zone];
    const vg = duo.vgeo;
    const ti = model.side != null ? (model.side ? 1 : 0) : sideI;
    const team = teams[ti];
    const tS = model.timeS != null ? model.timeS : now / 1000;
    fillDuo(st, model, dtS);
    ballU.set(st.ballU);
    nShown = st.n;
    if (zone === 1) {
      // the far part is the one that shows the hoop: step the net with the balls' true places
      const tb = duoTrue;
      for (let k = 0; k < st.n; k++) { tb[k].x = st.shown[k].x; tb[k].y = st.shown[k].y; tb[k].z = st.shown[k].z; }
      if (!model.reducedMotion) d.netSim.step(dtS, tb, st.n, vg.ballR); else d.netSim.reset();
    }
    const dp = setDigits(model);
    setLights(model, tS, team, vg, d.led, zone === 1 ? duo.len : 0);
    // the gate bar: dropped into its slot by gate01 (the sim's gate is in true metres)
    const g01 = Math.max(0, Math.min(1, model.gate01 || 0));
    const gb = d.gb;
    if (model.gate && Number.isFinite(model.gate.y)) { gb.y = model.gate.y + duo.len; gb.z = model.gate.z; gb.r = model.gate.r || gb.r; }
    const drop = g01 * (SIMFIX.gateH + gb.r + 0.006);
    mat4.translate(0, gb.y - vg.rampNy * drop, gb.z - vg.rampNz * drop, dGate);
    // the spot's pool
    const bx = duo.box[zone];
    const half = (bx.c1 - bx.c0) / 2;
    duoCone[0] = 0; duoCone[1] = (bx.c0 + bx.c1) / 2; duoCone[2] = 0.55; duoCone[3] = Math.max(0.62, half / 0.5);
    keyCone = duoCone;

    gl.disable(gl.SCISSOR_TEST);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);

    // ---- the shadow map for this part's stretch of the cabinet ----
    shStr = 0.5;
    fitShadowDuo(bx);
    r.shadow.begin();
    gl.colorMask(false, false, false, false);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(2.0, 4.0);
    r.pDepth.use();
    gl.uniformMatrix4fv(r.pDepth.u.uVP, false, lightVP);
    gl.uniformMatrix4fv(r.pDepth.u.uModel, false, ident);
    d.cabinet.draw();
    gl.uniformMatrix4fv(r.pDepth.u.uModel, false, dGate);
    d.gate.draw();
    for (let k = 0; k < st.n; k++) drawBallDuo(r.pDepth, st, k, model);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.colorMask(true, true, true, true);

    // ---- this part's viewport ----
    const sc = canvas.width / cw, sy = canvas.height / ch;
    const rc = part.rect;
    const vx = Math.round(rc.x * sc), vw = Math.round((rc.x + rc.w) * sc) - vx;
    const vh = Math.round(rc.h * sy);
    const vy = canvas.height - Math.round((rc.y + rc.h) * sy);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(vx, vy, vw, vh);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(vx, vy, vw, vh);
    gl.clearColor(0.01, 0.008, 0.015, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const cam = part.cam;
    pictureMatrix(cam, 0.05, 40, picM);
    screenMatrix(model.lane, rc.w, rc.h, scrM);
    mul4(scrM, picM, vpM);
    eye[0] = cam.ex; eye[1] = cam.ey; eye[2] = cam.ez;

    const p = r.pMach;
    p.use();
    setLighting(p);
    gl.uniformMatrix4fv(p.u.uVP, false, vpM);
    kit.bindTexture(p.u.uBoardTex, 0, d.boardTex);
    kit.bindTexture(p.u.uPanelTex, 1, d.panelTex);
    kit.bindTexture(p.u.uMarqTex, 2, d.marqTex);
    kit.bindTexture(p.u.uFrontTex, 3, d.frontTex);
    kit.bindTexture(p.u.uSteelTex, 4, d.steelTex);
    kit.bindTexture(p.u.uLabelTex, 5, d.labelTex);
    kit.bindTexture(p.u.uDispTex, 6, d.dispTex);
    gl.uniform4f(p.u.uFrontRect, FRONT.x0, FRONT.x1, FRONT.z0, FRONT.z1);
    gl.uniform4f(p.u.uBtnPlay, FRONT.play.x0, FRONT.play.x1, FRONT.play.z0, FRONT.play.z1);
    gl.uniform4f(p.u.uBtnChange, FRONT.change.x0, FRONT.change.x1, FRONT.change.z0, FRONT.change.z1);
    { const f = dispenserFace(); gl.uniform4f(p.u.uBtnDisp, f.x0, f.x1, f.z0, f.z1); }
    gl.uniform4f(p.u.uDoorRect, FRONT.door.x0, FRONT.door.x1, FRONT.door.z0, FRONT.door.z1);
    gl.uniform1f(p.u.uTime, tS);
    gl.uniform3fv(p.u.uRimGlow, LT.rimGlow);
    gl.uniform3fv(p.u.uBulbCol, LT.bulbCol);
    gl.uniform1f(p.u.uGateS, d.gateS);
    gl.uniform1f(p.u.uRampLen, d.rampLen);
    gl.uniform1f(p.u.uAoStart, d.aoStart);
    gl.uniform1f(p.u.uPitch, d.pitch);
    gl.uniform1f(p.u.uRimY, vg.rimY);
    gl.uniform3fv(p.u.uInk, inkLin);
    gl.uniform3fv(p.u.uCarpet, carpetLin);
    gl.uniform3fv(p.u.uWood, woodLin);
    gl.uniform3fv(p.u.uWoodDark, woodDarkLin);
    // (no front on two iPads: model.dispK, btnGlow and btnPress are absent or 0)
    machineUniforms(p, ti, model, tS, dp, false, d.led);
    gl.uniform1f(p.u.uMachineX, 0);
    gl.uniform1f(p.u.uKeyK, 1);
    gl.uniformMatrix4fv(p.u.uModel, false, ident);
    d.cabinet.draw();
    gl.uniformMatrix4fv(p.u.uModel, false, dGate);
    d.gate.draw();
    gl.uniformMatrix4fv(p.u.uModel, false, ident);
    gl.uniform1f(p.u.uShOn, 0);
    d.room.draw();

    // the balls
    const bp = r.pBall;
    bp.use();
    setLighting(bp);
    gl.uniformMatrix4fv(bp.u.uVP, false, vpM);
    for (let k = 0; k < st.n; k++) drawBallDuo(bp, st, k, model);

    // the net (the far part only: the hoop is not on the near screen)
    if (zone === 1) {
      const nv = d.netSim.ribbons(eye[0], eye[1] - duo.len, eye[2]);
      d.net.update('position', d.netSim.position, nv);
      d.net.update('normal', d.netSim.normal, nv);
      const np = r.pNet;
      np.use();
      setLighting(np);
      gl.uniformMatrix4fv(np.u.uVP, false, vpM);
      gl.uniform3fv(np.u.uNetCol, netLin);
      gl.uniform3fv(np.u.uNetGlow, fx.netGlow);
      gl.uniform3f(np.u.uOff, 0, duo.len, 0);
      d.net.draw(gl.TRIANGLES, (nv / 4) * 6, 0);
    }

    // the cage's netting, see-through, last
    const cp = r.pCage;
    cp.use();
    setLighting(cp);
    gl.uniformMatrix4fv(cp.u.uVP, false, vpM);
    gl.uniform3fv(cp.u.uCageCol, cageLin);
    gl.uniform3fv(cp.u.uCageEmit, fx.cageEmit);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.uniformMatrix4fv(cp.u.uModel, false, ident);
    d.netting.draw();
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
    keyCone = LT.keyCone;
    shStr = 1;
  }

  const duoCone = new Float32Array(4);
  const duoTrue = Array.from({ length: MAX_BALLS }, () => ({ x: 0, y: 0, z: 0 }));

  function drawDuo(parts, now) {
    if (!res || !duoOn || !duo || !res.d || !parts || kit.lost) return;
    const dtS = lastNow < 0 ? 0 : Math.max(0, Math.min(0.05, (now - lastNow) / 1000));
    // the one-iPad rule: a machine waiting for a coin is drawn at 25 frames a second at most
    let idle = true;
    for (const part of parts) if (part.model && part.model.phase !== 'attract') idle = false;
    if (idle && now - lastDuoDraw < 38) return;
    lastDuoDraw = now;
    lastNow = now;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (!part || !part.model || !part.model.lane) continue;
      drawPart(part, i, dtS, now);
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.viewport(0, 0, canvas.width, canvas.height);
  }

  function pickDuo(part, sx, sy) {
    if (!duo || !part || !part.model || !part.model.lane || !part.model.balls) return -1;
    const model = part.model;
    const lx = sx - part.rect.x, ly = sy - part.rect.y;
    model.lane.screenToLane(lx, ly, tmpL);
    const g = duo.tgeo;
    let best = -1, bd = Infinity;
    for (const b of model.balls) {
      if (!b) continue;
      if (model.grabbable) { if (model.grabbable.indexOf(b.id) < 0) continue; }
      else if (b.st !== 1 || b.shot || b.y > g.trayLen + g.ballR || b.z > g.ballR + 0.06) continue;
      const yv = warpY(g, duo.len, b.y, b.z);
      project(part.cam, b.x, yv, b.z, tmpP);
      const rad = scaleAt(part.cam, b.x, yv, b.z) * g.ballR * 1.3;
      const d = Math.hypot(tmpP.u - tmpL.x, tmpP.v - tmpL.y);
      if (d < rad && d < bd) { bd = d; best = b.id; }
    }
    return best;
  }

  init();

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
    /** The machine and the camera (again after a tuning or size change). */
    setScene(g, c) {
      const fresh = !geo || !res || !res.cabinet;
      geo = g; cam = c;
      if (res && fresh) buildScene();
      dirty = true;
    },
    /**
     * Two iPads: { geo, len, near, far } with geo = the TRUE machineGeometry() and near, far, len from
     * camera.js duoCameras(). Builds the long cabinet; drawDuo / pickDuo then work. The one-iPad scene
     * (setScene) is untouched and comes back with setSolo().
     */
    setDuo(o) {
      if (duo && res && res.d && duoOn && o.len === duo.len && o.geo === duo.tgeo) {
        // only the cameras moved: the cabinet is the same
        duo.near = o.near; duo.far = o.far;
        const H = Number.isFinite(o.H) ? o.H : o.far.cy * 2;
        duo.nearTopV = H + (Number.isFinite(o.G) ? o.G : o.far.L - 2 * H);
        duo.farBotV = H;
        fitDuo();
        dirty = true;
        return;
      }
      duo = {
        tgeo: o.geo,
        vgeo: visualGeometry(o.geo, o.len),
        len: o.len,
        near: o.near,
        far: o.far,
        nearTopV: 0, // the screens' edges in picture v: the near screen's top, the far screen's bottom
        farBotV: 0,
        box: null,
      };
      // the strip's picture: near screen is v in [H + G, L], far is [0, H]; the cameras' centres sit mid-screen
      const H = Number.isFinite(o.H) ? o.H : o.far.cy * 2; // (the one-view camera's centre is the strip's: it says H and G itself)
      const G = Number.isFinite(o.G) ? o.G : o.far.L - 2 * H;
      duo.nearTopV = H + G;
      duo.farBotV = H;
      duoOn = true;
      lastDuoDraw = -1e9;
      if (res) buildDuoScene();
      dirty = true;
    },
    /** Two iPads: draw [nearPart, farPart] (each { model, cam, rect, zone }) in their viewports. */
    drawDuo,
    /** Two iPads: the grabbable ball of part.model under screen (sx, sy) (CSS px on this canvas), or -1. */
    pickDuo,
    /** Back to the scene given to setScene. */
    setSolo() { duoOn = false; dirty = true; },
    /**
     * The one-iPad scene with a third score unit for the other player (two iPads, style "Own hoop"). Off
     * (the default) the scene is exactly the one-iPad one. Rebuilds the scene when it changes.
     */
    setOtherUnit(on) {
      const v = !!on;
      if (v === otherUnit) return;
      otherUnit = v;
      if (res && geo && res.cabinet) buildScene();
      dirty = true;
    },
    get duo() { return duoOn; },
    /**
     * The scene (0 Classic, 1 Retro, 2 Blacklight): the shaders, palettes, board print and signs are
     * swapped and the old ones freed; the GL context, the cabinet's meshes, the net and the balls are
     * kept, so it can be done in the middle of a game. Returns the index in use.
     */
    setLook(i) {
      const v = Number(i);
      if (!Number.isInteger(v) || v < 0 || v >= LOOKS.length) return look;
      if (v === look) return look;
      look = v;
      applyPalette();
      if (res && kit && !kit.lost) {
        buildLookPrograms(res);
        if (geo && res.cabinet) buildLookTextures(res, geo, res.mg || geo);
        if (res.d && duo) buildLookTextures(res.d, duo.vgeo, duo.vgeo);
      }
      dirty = true;
      lastDuoDraw = -1e9;
      return look;
    },
    get look() { return look; },
    /** Red (0) or blue (1), when the model does not say (model.side wins). */
    setSide(s) { sideI = s ? 1 : 0; dirty = true; },
    get side() { return sideI; },
    /** Draw the idle machines either side (default true; the art page turns them off to inspect). */
    setNeighbours(on) { neighbours = !!on; dirty = true; },
    /** A free camera for inspecting (art page): { eye: [x,y,z], target: [x,y,z], fovDeg } or null. */
    setOrbit(o) { orbit = o ? { eye: o.eye.slice(), target: o.target.slice(), fovDeg: o.fovDeg || 40 } : null; dirty = true; },
    draw,
    /**
     * The grabbable ball under screen px (sx, sy) (CSS px on this canvas), or -1.
     * `model.grabbable` (ids, from sim.grabbable()) says which may be taken; without it, a ball
     * resting low in the tray.
     */
    pick(model, sx, sy) {
      if (!cam || !geo || !model || !model.lane || !model.balls) return -1;
      model.lane.screenToLane(sx, sy, tmpL);
      let best = -1, bd = Infinity;
      for (const b of model.balls) {
        if (!b) continue;
        if (model.grabbable) { if (model.grabbable.indexOf(b.id) < 0) continue; }
        else if (b.st !== 1 || b.shot || b.y > geo.trayLen + geo.ballR || b.z > geo.ballR + 0.06) continue;
        project(cam, b.x, b.y, b.z, tmpP);
        const rad = scaleAt(cam, b.x, b.y, b.z) * geo.ballR * 1.3;
        const d = Math.hypot(tmpP.u - tmpL.x, tmpP.v - tmpL.y);
        if (d < rad && d < bd) { bd = d; best = b.id; }
      }
      return best;
    },
    /**
     * What the front's dot display says: front.js `displayText(...)`'s result (null: the idle line).
     * Painted and uploaded only when it changes.
     */
    setDisplay(t) {
      const text = t || displayText(null);
      const key = JSON.stringify(text);
      if (key === art.dispKey) return;
      art.dispKey = key;
      paintDisplay(art.disp, displayBits(text));
      dispVersion = (dispVersion + 1) % 1000;
      if (res && res.dispTex && gl && !kit.lost) {
        gl.bindTexture(gl.TEXTURE_2D, res.dispTex.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, art.disp);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.bindTexture(gl.TEXTURE_2D, null);
      } else if (res && geo) buildScene();
      dirty = true;
    },
    /** Draw on the next call even if nothing changed. */
    invalidate() { dirty = true; },
    /** Forget the net's swing and the balls' turns (a new game). */
    resetMotion() { if (net) net.reset(); for (let i = 0; i < MAX_BALLS; i++) quat.set([0, 0, 0, 1], i * 4); dirty = true; },
    get kit() { return kit; },
    dispose() {
      if (res) res.d = null;
      if (kit) kit.dispose();
      res = null;
      kit = null;
    },
  };
  return view;
}
