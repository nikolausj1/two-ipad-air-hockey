// Bowling in true 3D: the shaders and the three scenes' light. Strings and plain data only (no GL,
// no DOM). See docs/rec-room/CONTRACT-bowling3d.md section 3.
//
// One lit "world" program draws everything static (a material number rides in the vertex `extra`),
// one draws the pins, one the balls, one a depth-only shadow map, one flat additive decals.
// Light: a key lamp over the far end of the lane (shadow map, soft), a weak fill from the approach,
// a hemisphere of ambient; the oiled front of the lane, the balls and the pins reflect the far wall
// (the masking unit's own painting) and the ceiling's lamp bars (envMap).

export const MAX_CAP = 12; // pins and balls that darken the floor under them

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;
`;

const NOISE = `
float h21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float h31(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vnoise(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y); }
float vnoise3(vec3 p) { vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s / 0.9375; }
float fbm3(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * vnoise3(p); p = p * 2.03 + 7.1; a *= 0.5; } return s / 0.9375; }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

// What every lit fragment shader shares: the lamp, the shadow, the contact darkening, the room in a
// reflection, the oil, the tone map.
const LIGHT = `
uniform vec3 uEye;
uniform float uTime;
uniform int uLook;
uniform vec3 uKDir;      // unit, toward the key lamp
uniform vec3 uKCol;
uniform vec3 uFDir;      // unit, toward the fill
uniform vec3 uFCol;
uniform vec3 uSky;
uniform vec3 uGrd;
uniform float uExp;
uniform mat4 uShVP;
uniform sampler2DShadow uShMap;
uniform float uShTexel;
uniform float uShSoft;
uniform vec4 uCapA[${MAX_CAP}];   // x, y, z, radius of one end
uniform vec4 uCapB[${MAX_CAP}];   // x, y, z, weight of the other end
uniform int uNCap;
uniform vec4 uWall;      // the far wall: y, top z, x0, x1
uniform float uWallZ0;   // the wall texture's bottom z
uniform sampler2D uWallTex;
uniform vec3 uLampCol;   // ceiling lamp bars
uniform vec4 uLamp;      // ceiling z, bar period (y), bar half width, bar x half range
uniform vec4 uOil;       // y where the oil is full (near the foul line), y where it is thinnest, dry level, strength
uniform vec4 uGlowK;     // x: blacklight (1 in the cosmic scene), y: wall brightness in reflections

const vec2 VOGEL[8] = vec2[8](
  vec2(0.250, 0.0), vec2(-0.319, 0.291), vec2(0.049, -0.553), vec2(0.373, 0.495),
  vec2(-0.703, -0.122), vec2(0.674, -0.451), vec2(-0.302, 0.797), vec2(-0.357, -0.786));

float shadowAt(vec3 P, vec3 N) {
  float ndl = clamp(dot(N, uKDir), 0.0, 1.0);
  vec3 q = P + N * (0.4 + 1.6 * (1.0 - ndl));
  vec4 lc = uShVP * vec4(q, 1.0);
  vec3 sc = lc.xyz * 0.5 + 0.5;
  if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0) return 1.0;
  float a = ign(gl_FragCoord.xy) * 6.2831853;
  mat2 rot = mat2(cos(a), sin(a), -sin(a), cos(a));
  float r = uShSoft * uShTexel;
  float s = 0.0;
  for (int i = 0; i < 8; i++) s += texture(uShMap, vec3(sc.xy + rot * VOGEL[i] * r, sc.z - 0.0007));
  return s / 8.0;
}

// How much of the room's light the pins and balls take from a point on the floor (a tight dark
// patch right under and beside each one, stronger the nearer the floor it hangs).
float contact(vec3 P) {
  float occ = 0.0;
  for (int i = 0; i < ${MAX_CAP}; i++) {
    if (i >= uNCap) break;
    vec4 a = uCapA[i];
    vec4 b = uCapB[i];
    vec3 ab = b.xyz - a.xyz;
    float rr = a.w;
    vec3 ap = P - a.xyz;
    float t = clamp(dot(ap, ab) / max(dot(ab, ab), 1e-4), 0.0, 1.0);
    vec3 s = a.xyz + ab * t;
    vec3 d = P - s;
    float h = max(s.z - P.z, 0.0);
    d.z = h * 0.6;
    float dist = length(d);
    float k = clamp(1.0 - (dist - rr * 0.9) / (rr * 2.6 + 0.3 * h), 0.0, 1.0);
    occ += k * k * b.w * exp(-h / (rr * 3.0 + 1.0));
  }
  return clamp(1.0 - occ * 0.55, 0.15, 1.0);
}

float oilAt(float y) {
  float t = smoothstep(uOil.y, uOil.x, y);   // y falls toward the pins: full oil at y >= x, none at y <= y
  return mix(uOil.z, 1.0, t) * uOil.w;
}

// The room as a mirror sees it: the far wall (the masking unit's own painting, blurred by 'blur'),
// then the ceiling's lamp bars, then a dim dark room.
vec3 envMap(vec3 P, vec3 R, float blur) {
  vec3 c = vec3(0.012, 0.010, 0.012);
  if (R.y < -0.02) {
    float t = (uWall.x - P.y) / R.y;
    vec3 H = P + R * t;
    if (H.z < uWall.y && H.x > uWall.z && H.x < uWall.w && H.z > uWallZ0) {
      vec2 uv = vec2((H.x - uWall.z) / (uWall.w - uWall.z), 1.0 - (H.z - uWallZ0) / (uWall.y - uWallZ0));
      return textureLod(uWallTex, uv, blur).rgb * uGlowK.y;
    }
  }
  if (R.z > 0.04) {
    float t = (uLamp.x - P.z) / R.z;
    vec2 H = P.xy + R.xy * t;
    float per = uLamp.y;
    float f = abs(fract(H.y / per) - 0.5) * per;      // distance from the middle of a bar
    float e = uLamp.z + blur * 0.02 * t;
    float bar = exp(-(f * f) / (e * e)) * (1.0 - smoothstep(uLamp.w * 0.8, uLamp.w * 1.2, abs(H.x - uEye.x)));
    c += uLampCol * bar * (uLamp.z / e);
    c += uSky * 0.35 * (1.0 - R.z);
  }
  return c;
}

vec3 tone(vec3 x) {
  x *= uExp;
  x = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  return pow(clamp(x, 0.0, 1.0), vec3(1.0 / 2.2));
}

float fres(float c, float f0) { return f0 + (1.0 - f0) * pow(1.0 - clamp(c, 0.0, 1.0), 5.0); }
`;

// ------------------------------------------------------------------ the world

export const WORLD_VS = `${HEAD}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNrm;
layout(location = 2) in vec2 aUV;
layout(location = 3) in vec4 aEx;
uniform mat4 uVP;
uniform mat4 uModel;
out vec3 vW;
out vec3 vN;
out vec2 vUV;
out vec4 vEx;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vW = w.xyz;
  vN = mat3(uModel) * aNrm;
  vUV = aUV;
  vEx = aEx;
  gl_Position = uVP * w;
}`;

export const WORLD_FS = `${HEAD}
in vec3 vW;
in vec3 vN;
in vec2 vUV;
in vec4 vEx;
out vec4 o;
${NOISE}
${LIGHT}
uniform sampler2D uLane;     // the lane's boards, arrows, dots (rgb) and the glow of its inlay (a)
uniform sampler2D uFloor;    // the approach's boards (repeat)
uniform sampler2D uCush;     // the pit's cushion (repeat across)
uniform sampler2D uPanel;    // the scoreboard
uniform vec4 uPal0;          // the look's colours: gutter lip (rgb), flash amount (a)
uniform vec4 uPal1;          // gutter floor
uniform vec4 uPal2;          // kickback top
uniform vec4 uPal3;          // kickback stripe
uniform vec4 uPal4;          // inlay glow colour (rgb), strength
uniform vec4 uFloorK;        // floor texture scale: u per px across, v per px along
uniform vec4 uLaneBox;       // x0, x1, foulY, deckY0
uniform vec4 uSz;            // gutter depth, pit depth

vec3 lighting(vec3 P, vec3 N, vec3 V, vec3 alb, float sh, float ao, float shin, float specK) {
  float kd = max(dot(N, uKDir), 0.0);
  float fd = max(dot(N, uFDir), 0.0);
  vec3 amb = mix(uGrd, uSky, N.z * 0.5 + 0.5) * ao;
  vec3 col = alb * (uKCol * kd * sh * (0.4 + 0.6 * ao) + uFCol * fd * ao + amb);
  vec3 H = normalize(uKDir + V);
  col += uKCol * pow(max(dot(N, H), 0.0), shin) * specK * sh * kd;
  return col;
}

void main() {
  vec3 P = vW;
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - P);
  int mat = int(vEx.x + 0.5);
  vec3 col = vec3(0.0);
  if (mat == 0) {
    // the lane: oiled maple and pine
    vec4 t = texture(uLane, vUV);
    vec3 alb = t.rgb;
    float oil = oilAt(P.y);
    float streak = vnoise(vec2(P.x * 0.55, P.y * 0.018));
    oil *= 0.82 + 0.3 * streak;
    float sh = shadowAt(P, N);
    float ao = contact(P);
    vec3 R = reflect(-V, N);
    float cosT = max(V.z, 0.0);
    float kr = oil * (0.05 + 0.6 * pow(1.0 - cosT, 3.0));
    float pool = mix(0.80, 1.06, smoothstep(uLaneBox.z, uLaneBox.w + 500.0, P.y));
    col = lighting(P, N, V, alb * pool, sh, ao, 140.0, 0.5 * oil);
    // the finish's broad sheen under the key
    vec3 H = normalize(uKDir + V);
    col += uKCol * pow(max(dot(N, H), 0.0), 18.0) * 0.04 * oil * sh;
    col += envMap(P, R, 2.0 + 3.0 * (1.0 - oil)) * kr * (0.45 + 0.55 * sh);
    col += uPal4.rgb * t.a * uPal4.a * (0.6 + 0.4 * sin(uTime * 2.0 + P.y * 0.01));
  } else if (mat == 1) {
    // the approach: pine boards, dry
    vec3 alb = texture(uFloor, P.xy * uFloorK.xy + vec2(0.0, 0.0)).rgb;
    float sh = shadowAt(P, N);
    float ao = contact(P);
    col = lighting(P, N, V, alb, sh, ao, 40.0, 0.12);
    vec3 R = reflect(-V, N);
    col += envMap(P, R, 4.0) * 0.035 * ao;
  } else if (mat == 2) {
    // a gutter: one dark moulded material, smooth shading across the curve, a soft highlight along it
    float d = clamp(-P.z / uSz.x, 0.0, 1.0);
    vec3 alb = uPal1.rgb;
    vec3 SD = normalize(vec3(-0.25, 0.55, 0.8));
    float sd = max(dot(N, SD), 0.0);
    float kd = max(dot(N, uKDir), 0.0);
    vec3 H = normalize(SD + V);
    float hl = pow(max(dot(N, H), 0.0), 26.0);
    col = alb * (0.3 + 1.1 * sd + 0.35 * kd) * (1.0 - 0.3 * d) + vec3(0.5) * hl * 0.32 * (1.0 - uGlowK.x * 0.6);
    col += uPal4.rgb * uPal4.a * 0.15 * smoothstep(0.0, 0.1, vUV.y) * (1.0 - smoothstep(0.1, 0.25, vUV.y)) * uGlowK.x;
  } else if (mat == 3) {
    // the pit: dark, felt-like
    vec3 alb = vEx.yzw * (0.8 + 0.4 * vnoise(P.xy * 0.09));
    float sh = shadowAt(P, N);
    float ao = contact(P);
    col = lighting(P, N, V, alb, sh, ao * 0.8, 20.0, 0.05);
  } else if (mat == 4) {
    // the pit's cushion: quilted, stitched
    vec3 alb = texture(uCush, vec2(vUV.x, vUV.y)).rgb;
    float sh = shadowAt(P, N);
    col = lighting(P, N, V, alb, sh, 0.9, 30.0, 0.18);
    vec3 R = reflect(-V, N);
    col += envMap(P, R, 3.0) * 0.04;
  } else if (mat == 5) {
    // a kickback: a painted plate with a stripe, its top lighter
    float topK = smoothstep(0.7, 0.9, N.z);
    vec3 alb = mix(vEx.yzw, uPal2.rgb, topK);
    float stripe = smoothstep(0.38, 0.42, vUV.y) * (1.0 - smoothstep(0.58, 0.62, vUV.y)) * (1.0 - topK);
    alb = mix(alb, uPal3.rgb, stripe);
    float sh = shadowAt(P, N);
    col = lighting(P, N, V, alb, sh, 0.95, 70.0, 0.4);
    vec3 R = reflect(-V, N);
    col += envMap(P, R, 2.0) * 0.07;
    col += uPal3.rgb * uPal3.a * stripe * 0.5;
  } else if (mat == 6) {
    // capping and the neighbour's wood
    vec3 alb = texture(uFloor, P.xy * uFloorK.xy).rgb * vEx.yzw;
    float sh = shadowAt(P, N);
    col = lighting(P, N, V, alb, sh, 0.95, 50.0, 0.18);
    vec3 R = reflect(-V, N);
    col += envMap(P, R, 3.0) * 0.05;
  } else if (mat == 7) {
    // the masking unit's wall
    col = texture(uWallTex, vUV).rgb * uGlowK.y;
  } else if (mat == 8) {
    // a flat painted or plastic part
    float sh = shadowAt(P, N);
    float ao = contact(P);
    col = lighting(P, N, V, vEx.yzw, sh, ao, 60.0, 0.3);
    vec3 R = reflect(-V, N);
    col += envMap(P, R, 2.5) * 0.08 * ao;
  } else if (mat == 9) {
    // chrome and bright metal
    float sh = shadowAt(P, N);
    vec3 R = reflect(-V, N);
    float f = fres(max(dot(N, V), 0.0), 0.5);
    col = lighting(P, N, V, vEx.yzw * 0.2, sh, 0.9, 90.0, 0.9);
    col += envMap(P, R, 1.0) * vEx.yzw * (0.5 + 0.5 * f);
  } else if (mat == 10) {
    // a light: its own colour
    col = vEx.yzw;
  } else if (mat == 11) {
    // the scoreboard screen: its own light
    vec4 t = texture(uPanel, vUV);
    col = pow(t.rgb, vec3(1.5)) * 1.6;
  } else {
    // 12: glossy enamel (the ball return's shell)
    float sh = shadowAt(P, N);
    vec3 R = reflect(-V, N);
    float f = fres(max(dot(N, V), 0.0), 0.05);
    col = lighting(P, N, V, vEx.yzw, sh, 0.95, 120.0, 0.8);
    col += envMap(P, R, 1.5) * (0.12 + 0.5 * f);
  }
  o = vec4(tone(col), 1.0);
}`;

// ------------------------------------------------------------------ the pins

export const PIN_VS = `${HEAD}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNrm;
layout(location = 2) in vec2 aUV;
uniform mat4 uVP;
uniform mat4 uModel;
uniform float uMirror;
out vec3 vW;
out vec3 vWm;
out vec3 vN;
out vec3 vL;
out vec2 vUV;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vW = w.xyz;
  vec4 wm = w;
  if (uMirror > 0.5) wm.z = -w.z;
  vWm = wm.xyz;
  vN = mat3(uModel) * aNrm;
  vL = aPos;
  vUV = aUV;
  gl_Position = uVP * wm;
}`;

export const PIN_FS = `${HEAD}
in vec3 vW;
in vec3 vWm;
in vec3 vN;
in vec3 vL;
in vec2 vUV;
out vec4 o;
${NOISE}
${LIGHT}
uniform vec3 uBody;
uniform vec3 uShade;
uniform vec3 uStripe;
uniform vec3 uWarm;
uniform vec4 uGlow;     // rgb of the blacklight glow, strength
uniform float uPh;
uniform float uSeed;
uniform float uDim;     // 0..1 darkening (a pin in the pit)
uniform float uMirror;
uniform vec4 uLaneBox;  // x0, x1, foulY, deckY0 (where a reflection shows)
uniform float uAlpha;

void main() {
  vec3 P = vW;
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - P);
  if (!gl_FrontFacing && uMirror < 0.5) N = -N;
  float h = clamp(vL.z / uPh, 0.0, 1.0);
  float ang = atan(vL.y, vL.x);
  // the paint: white plastic, the two red neck stripes, a little wear
  float s1 = smoothstep(0.694, 0.699, h) - smoothstep(0.719, 0.724, h);
  float s2 = smoothstep(0.738, 0.743, h) - smoothstep(0.763, 0.768, h);
  float stripe = clamp(s1 + s2, 0.0, 1.0);
  vec3 alb = mix(uBody, uWarm, smoothstep(0.55, 0.0, abs(h - 0.12)) * 0.25);
  alb = mix(alb, uStripe, stripe);
  float n1 = fbm(vec2(ang * 2.4 + uSeed * 7.0, h * 9.0 + uSeed));
  float scuff = smoothstep(0.58, 0.86, n1) * smoothstep(0.06, 0.2, h) * (1.0 - smoothstep(0.34, 0.5, h));
  alb = mix(alb, uShade, scuff * 0.22);
  float n2 = fbm(vec2(ang * 5.0 + uSeed * 3.0, h * 30.0));
  alb = mix(alb, uShade * 0.55, smoothstep(0.7, 0.9, n2) * 0.08 * (1.0 - stripe));
  alb = mix(alb, uShade * 0.45, (1.0 - smoothstep(0.0, 0.05, h)) * 0.7);   // the foot, scuffed dark
  float sh = shadowAt(P, N);
  float kd = max(dot(N, uKDir), 0.0);
  float wrap = max((dot(N, uKDir) + 0.25) / 1.25, 0.0);
  // the deck's lamps: hard from above and in front
  vec3 SD = normalize(vec3(-0.25, 0.55, 0.8));
  float sw = clamp((dot(N, SD) + 0.3) / 1.3, 0.0, 1.0);
  vec3 stud = uFCol / max(max(uFCol.r, uFCol.g), uFCol.b);
  float studA = mix(2.7, 0.5, uGlowK.x);
  alb *= mix(0.5, 1.0, smoothstep(0.0, 0.09, h));                       // dirt and shadow where the foot meets the deck
  vec3 amb = mix(uGrd, uSky, N.z * 0.5 + 0.5) * (0.5 + 0.5 * smoothstep(0.0, 0.2, h));
  vec3 col = alb * (uKCol * mix(kd, wrap, 0.35) * sh * 0.8 + stud * studA * (0.15 + 1.0 * sw) + amb);
  vec3 Hs = normalize(SD + V);
  col += stud * pow(max(dot(N, Hs), 0.0), 150.0) * 1.5 * studA * (1.0 - stripe * 0.5);
  vec3 H = normalize(uKDir + V);
  col += uKCol * pow(max(dot(N, H), 0.0), 85.0) * 0.5 * sh;
  float f = fres(max(dot(N, V), 0.0), 0.05);
  vec3 R = reflect(-V, N);
  col += envMap(P, R, 1.6) * (0.03 + 0.22 * f) * (1.0 - stripe * 0.4);
  col += uGlow.rgb * uGlow.a * (alb * 0.9 + stripe * 1.2 * uStripe);
  col *= 1.0 - uDim * 0.8;
  if (uMirror > 0.5) {
    // the reflection in the oiled lane: where the ray from the eye to this point meets the lane
    vec3 Q = uEye + (vWm - uEye) * (uEye.z / (uEye.z - vWm.z));
    float inLane = smoothstep(uLaneBox.x - 4.0, uLaneBox.x + 6.0, Q.x) * (1.0 - smoothstep(uLaneBox.y - 6.0, uLaneBox.y + 4.0, Q.x))
      * (1.0 - smoothstep(uLaneBox.z - 6.0, uLaneBox.z + 2.0, Q.y)) * smoothstep(uLaneBox.w - 6.0, uLaneBox.w + 6.0, Q.y);
    float oil = oilAt(Q.y);
    float cosT = max((uEye - Q).z / length(uEye - Q), 0.0);
    float kr = oil * (0.38 + 1.1 * pow(1.0 - cosT, 2.5));
    float fade = 1.0 - 0.7 * smoothstep(0.0, 1.0, vW.z / uPh);
    float a = clamp(kr * inLane * fade * uAlpha, 0.0, 1.0);
    o = vec4(tone(col) * a, a);
  } else {
    o = vec4(tone(col), 1.0);
  }
}`;

// ------------------------------------------------------------------ the balls

export const BALL_FS = `${HEAD}
in vec3 vW;
in vec3 vWm;
in vec3 vN;
in vec3 vL;
in vec2 vUV;
out vec4 o;
${NOISE}
${LIGHT}
uniform vec3 uBase;
uniform vec3 uDark;
uniform vec3 uLight;
uniform vec3 uSwirl;
uniform vec4 uBallK;    // ambient, key weight, gloss, rim
uniform vec4 uGlow;     // blacklight glow rgb, strength
uniform float uSeed;
uniform float uNum;     // the weight printed on it: 0 (8 lb), 1 (12), 2 (16), -1 none
uniform float uHoles;   // 1: the finger holes show
uniform sampler2D uNumTex;
uniform float uMirror;
uniform vec4 uLaneBox;
uniform float uAlpha;
uniform float uRadius;

const vec3 HOLE_A = normalize(vec3(0.20, 0.36, 1.0));
const vec3 HOLE_B = normalize(vec3(-0.20, 0.36, 1.0));
const vec3 HOLE_C = normalize(vec3(0.0, -0.46, 1.0));

float holeAng(vec3 d, vec3 c) { return acos(clamp(dot(d, c), -1.0, 1.0)); }

void main() {
  vec3 P = vW;
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - P);
  vec3 d = normalize(vL);
  // the swirl: soft bands of the second colour, wound once round the ball
  float wv = sin((d.y * 2.3 + 1.5 * sin(d.x * 2.7 + uSeed * 6.0) + 0.9 * sin(d.z * 3.1 + uSeed * 4.0)) * 3.2 + uSeed * 10.0);
  float m = smoothstep(-0.2, 0.4, wv);
  vec3 alb = mix(uBase, uSwirl, m * 0.8);
  alb = mix(alb, uDark, smoothstep(0.2, 1.0, 1.0 - fbm3(d * 1.4 + vec3(uSeed))) * 0.18);
  // the finger holes, with a bevel round each
  float hole = 0.0;
  float rim = 0.0;
  vec3 NN = N;
  if (uHoles > 0.5) {
    float aA = holeAng(d, HOLE_A);
    float aB = holeAng(d, HOLE_B);
    float aC = holeAng(d, HOLE_C);
    float rf = 0.16;
    float rt = 0.18;
    hole = max(1.0 - smoothstep(rf * 0.93, rf, aA), max(1.0 - smoothstep(rf * 0.93, rf, aB), 1.0 - smoothstep(rt * 0.93, rt, aC)));
    rim = max(smoothstep(rf * 1.35, rf, aA) * smoothstep(rf * 0.9, rf, aA), max(smoothstep(rf * 1.35, rf, aB) * smoothstep(rf * 0.9, rf, aB), smoothstep(rt * 1.35, rt, aC) * smoothstep(rt * 0.9, rt, aC)));
  }
  // the weight, printed on the opposite pole
  float numA = 0.0;
  if (uNum > -0.5) {
    vec2 tp = d.xy / max(-d.z, 0.2) / 0.30;
    if (d.z < -0.25 && abs(tp.x) < 1.0 && abs(tp.y) < 1.0) {
      vec2 tuv = vec2(tp.x * 0.5 + 0.5, 0.5 - tp.y * 0.5);
      tuv = vec2((tuv.x + uNum) / 3.0, tuv.y);
      numA = texture(uNumTex, tuv).a;
    }
  }
  alb = mix(alb, vec3(0.96, 0.96, 0.9), numA * 0.9);
  float sh = shadowAt(P, N);
  float kd = max(dot(N, uKDir), 0.0);
  float fd = max(dot(N, uFDir), 0.0);
  vec3 amb = mix(uGrd, uSky, N.z * 0.5 + 0.5) * uBallK.x * 2.0;
  vec3 col = alb * (uKCol * kd * sh * uBallK.y + uFCol * fd + amb);
  vec3 H = normalize(uKDir + V);
  col += uKCol * pow(max(dot(N, H), 0.0), 110.0) * 1.6 * sh * (1.0 - numA);
  float f = fres(max(dot(N, V), 0.0), 0.06);
  vec3 R = reflect(-V, N);
  col += envMap(P, R, 0.8) * (0.06 + 0.6 * f) * uBallK.z * (1.0 - numA * 0.8);
  col += uLight * pow(1.0 - max(dot(N, V), 0.0), 3.0) * uBallK.w;
  col += uGlow.rgb * uGlow.a * alb * 0.8;
  col = mix(col, uBase * 0.03, hole);
  col = mix(col, col * 1.25 + 0.02, rim * 0.5);
  if (uMirror > 0.5) {
    vec3 Q = uEye + (vWm - uEye) * (uEye.z / (uEye.z - vWm.z));
    float inLane = smoothstep(uLaneBox.x - 4.0, uLaneBox.x + 6.0, Q.x) * (1.0 - smoothstep(uLaneBox.y - 6.0, uLaneBox.y + 4.0, Q.x))
      * (1.0 - smoothstep(uLaneBox.z - 6.0, uLaneBox.z + 2.0, Q.y)) * smoothstep(uLaneBox.w - 6.0, uLaneBox.w + 6.0, Q.y);
    float oil = oilAt(Q.y);
    float cosT = max((uEye - Q).z / length(uEye - Q), 0.0);
    float kr = oil * (0.38 + 1.1 * pow(1.0 - cosT, 2.5));
    float fade = 1.0 - 0.8 * smoothstep(0.0, 1.0, vW.z / (uRadius * 4.0));
    float a = clamp(kr * inLane * fade * uAlpha, 0.0, 1.0);
    o = vec4(tone(col) * a, a);
  } else {
    o = vec4(tone(col), 1.0);
  }
}`;

// ------------------------------------------------------------------ shadow map, decals, overlay

export const DEPTH_VS = `${HEAD}
layout(location = 0) in vec3 aPos;
uniform mat4 uVP;
uniform mat4 uModel;
void main() { gl_Position = uVP * (uModel * vec4(aPos, 1.0)); }`;

export const DEPTH_FS = `${HEAD}
out vec4 o;
void main() { o = vec4(1.0); }`;

export const DECAL_VS = `${HEAD}
layout(location = 0) in vec3 aPos;
layout(location = 2) in vec2 aUV;
uniform mat4 uVP;
uniform mat4 uModel;
out vec2 vUV;
void main() { vUV = aUV; gl_Position = uVP * (uModel * vec4(aPos, 1.0)); }`;

export const DECAL_FS = `${HEAD}
in vec2 vUV;
uniform sampler2D uTex;
uniform vec4 uColor;
out vec4 o;
void main() { vec4 t = texture(uTex, vUV); o = vec4(t.rgb * uColor.rgb, t.a) * uColor.a; }`;

// Dynamic glows (the gutter's running lights): quads whose brightness rides in `extra`.
export const GLOW_VS = `${HEAD}
layout(location = 0) in vec3 aPos;
layout(location = 2) in vec2 aUV;
layout(location = 3) in vec4 aEx;
uniform mat4 uVP;
out vec2 vUV;
out vec4 vEx;
void main() { vUV = aUV; vEx = aEx; gl_Position = uVP * vec4(aPos, 1.0); }`;

export const GLOW_FS = `${HEAD}
in vec2 vUV;
in vec4 vEx;
uniform sampler2D uTex;
out vec4 o;
void main() { float a = texture(uTex, vUV).a * vEx.x; o = vec4(vEx.yzw * a, a); }`;

export const FULL_VS = `${HEAD}
out vec2 vUV;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUV = vec2(p.x, 1.0 - p.y);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export const FULL_FS = `${HEAD}
in vec2 vUV;
uniform sampler2D uTex;
out vec4 o;
void main() { o = texture(uTex, vUV); }`;

// ------------------------------------------------------------------ the baked lane (kit.bake)

// Boards of maple and pine for the lane (mode 0: with the arrows and dots; v runs from the foul line
// to the deck's back edge) or for the approach and the neighbours (mode 1: boards only, repeating).
// Lengths here are world px; u across the lane, v along it.
export const WOOD_FS = `${HEAD}
in vec2 vUV;
out vec4 o;
${NOISE}
uniform int uMode;
uniform vec3 uBase;
uniform vec3 uDark;
uniform vec3 uLight;
uniform vec3 uBase2;     // the pine (the lane's middle)
uniform vec3 uDark2;
uniform vec3 uLight2;
uniform vec3 uInk;
uniform float uBoards;   // boards across the texture
uniform vec2 uSize;      // the texture's size in world px (across, along)
uniform float uPlank;    // a plank's length, px
uniform float uFibre;
uniform float uRing;
uniform float uKnot;
uniform float uSeed;
uniform vec2 uPineV;     // lane: where the pine starts and ends, in v
uniform vec4 uMarks;     // lane: distance from the foul line of the dots, of the centre arrow, the arrows' step, the arrows' length (px)
uniform float uGlowInk;  // 1: the inlay glows (the cosmic lane)

float tri(float x) { return abs(fract(x) - 0.5) * 2.0; }
float cover(float d) { return clamp(0.5 - d, 0.0, 1.0); }

void main() {
  vec2 uv = vUV;
  float bi = floor(uv.x * uBoards);
  float bu = fract(uv.x * uBoards);
  float along = uv.y * uSize.y;
  float bw = uSize.x / uBoards;
  // each board is cut from its own planks, with their own butt joints
  float jr = h21(vec2(bi, 3.7 + uSeed));
  float pk = along / uPlank + jr * 9.0;
  float seg = floor(pk);
  float sr = h21(vec2(bi * 1.7, seg + uSeed * 1.9));
  float tone1 = (h21(vec2(bi, uSeed)) - 0.5) * 0.42 + (sr - 0.5) * 0.3;
  bool pine = uMode == 0 && uv.y > uPineV.x && uv.y < uPineV.y;
  vec3 b = pine ? uBase2 : uBase;
  vec3 d = pine ? uDark2 : uDark;
  vec3 l = pine ? uLight2 : uLight;
  float fib = vnoise(vec2((bu + bi * 3.1) * 22.0, along * 0.018 + sr * 40.0));
  float fib2 = vnoise(vec2((bu + bi * 3.1) * 80.0, along * 0.05 + sr * 13.0));
  float ring = tri((bu * 2.0 - 1.0) * (1.0 + sr * 2.5) + fbm(vec2(along * 0.01 + sr * 9.0, bi)) * 2.2 * (0.4 + uRing));
  vec3 c = mix(b, l, clamp(0.5 + tone1, 0.0, 1.0) * 0.6);
  c = mix(c, d, clamp((fib - 0.38) * 1.3 * uFibre + ring * 0.2 * uRing, 0.0, 1.0));
  c *= 0.94 + 0.12 * fib2 * uFibre;
  if (uKnot > 0.01) {
    float kn = h21(vec2(bi * 5.1 + uSeed, seg * 1.37));
    vec2 kc = vec2(0.5, 0.2 + 0.6 * fract(sr * 7.0));
    float kd2 = length(vec2((bu - kc.x) * bw, (fract(pk) - kc.y) * uPlank) / (bw * 0.8));
    float knot = (1.0 - smoothstep(0.35, 1.0, kd2)) * step(0.8, kn) * uKnot;
    c = mix(c, d * 0.5, knot);
  }
  float edge = min(bu, 1.0 - bu) * bw;
  c = mix(c, d * 0.4, (1.0 - smoothstep(0.0, 0.9, edge)) * 0.55);
  float butt = (1.0 - smoothstep(0.0, 1.3, abs(fract(pk) * uPlank))) * 0.4 + (1.0 - smoothstep(0.0, 1.3, abs((1.0 - fract(pk)) * uPlank))) * 0.4;
  c = mix(c, d * 0.45, clamp(butt, 0.0, 1.0) * 0.55);
  float glow = 0.0;
  if (uMode == 0) {
    float px = (uv.x - 0.5) * uSize.x;
    float ink = 0.0;
    for (int k = 0; k < 7; k++) {
      float bx = ((5.0 * float(k + 1) - 0.5) / uBoards - 0.5) * uSize.x;
      // the dot
      float dd = length(vec2(px - bx, along - uMarks.x));
      ink = max(ink, cover(dd - bw * 0.62));
      // the arrow: a narrow triangle pointing at the pins (along grows toward the pins)
      float step3 = 3.0 - abs(float(k) - 3.0);
      float ay = uMarks.y - step3 * uMarks.z;
      float al = uMarks.w;
      float t = (along - (ay - al * 0.5)) / al;      // 0 at the base, 1 at the tip
      float hw = bw * 1.1 * (1.0 - t);
      float inA = cover((abs(px - bx) - hw)) * step(0.0, t) * step(t, 1.0);
      ink = max(ink, inA);
    }
    c = mix(c, uInk * (1.0 - 0.0), ink * 0.92);
    glow = ink * uGlowInk;
  }
  o = vec4(c, glow);
}`;


/**
 * The light of the three scenes (colours are linear). `k` is where the key lamp is, as a direction
 * from the lane toward it: over the far end and a little beyond, so every shadow falls toward the
 * bowler, where it can be seen.
 */
export const SCENE = [
  {
    name: 'Fifties',
    clear: [0.012, 0.016, 0.018],
    kDir: [0.12, -0.2, 0.97], kCol: [0.78, 0.72, 0.62],
    fDir: [-0.2, 0.75, 0.63], fCol: [0.3, 0.31, 0.33],
    sky: [0.22, 0.23, 0.25], grd: [0.11, 0.09, 0.07],
    exp: 0.95,
    lamp: [5.5, 5.2, 4.6], lampBar: [1800, 560, 26, 560],
    oil: [0.55, 0.78, 0.55, 1.0],
    glow: [0, 0.9],
    ball: [0.3, 0.9, 0.7, 0.0],
    pinGlow: [0, 0, 0, 0],
    shSoft: 3.2,
  },
  {
    name: 'Seventies',
    clear: [0.02, 0.012, 0.008],
    kDir: [0.12, -0.2, 0.97], kCol: [0.78, 0.6, 0.38],
    fDir: [-0.2, 0.75, 0.63], fCol: [0.3, 0.22, 0.13],
    sky: [0.2, 0.14, 0.09], grd: [0.11, 0.06, 0.035],
    exp: 0.98,
    lamp: [5, 3.4, 1.9], lampBar: [1800, 640, 30, 560],
    oil: [0.55, 0.78, 0.55, 1.0],
    glow: [0, 0.85],
    ball: [0.28, 0.9, 0.6, 0.0],
    pinGlow: [0, 0, 0, 0],
    shSoft: 3.2,
  },
  {
    name: 'Cosmic',
    clear: [0.004, 0.002, 0.012],
    kDir: [0.12, -0.2, 0.97], kCol: [0.5, 0.3, 1.5],
    fDir: [-0.2, 0.75, 0.63], fCol: [0.1, 0.08, 0.26],
    sky: [0.06, 0.04, 0.16], grd: [0.025, 0.018, 0.06],
    exp: 1.25,
    lamp: [1.3, 0.8, 3.2], lampBar: [1800, 520, 20, 560],
    oil: [0.55, 0.78, 0.6, 1.1],
    glow: [1, 1.0],
    ball: [0.34, 0.65, 0.6, 0.55],
    pinGlow: [0.75, 0.6, 1.0, 1.1],
    shSoft: 3.2,
  },
];
