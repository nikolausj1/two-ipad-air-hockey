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
uniform vec3 uRef;       // the light a level floor in the open gets: what the classic paint was painted under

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

// For the room, which wears the classic view's own paint: exposure, then a soft shoulder above 0.75
// (highlights roll off instead of clipping); below it the colours come through as painted.
vec3 toneFlat(vec3 x) {
  x = max(x * uExp, vec3(0.0));
  vec3 hi = 0.75 + 0.25 * (1.0 - exp(-(x - 0.75) / 0.25));
  x = mix(x, hi, step(vec3(0.75), x));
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
uniform sampler2D uFloor;    // the hall's floor as the classic view paints it (one lane's tile, mirrored across)
uniform vec4 uFloorMap;      // its rows: y0, y1, rows a px before y1 / all rows, after y1 / all rows
uniform vec4 uFloorX;        // its columns: the tile's left edge, 1 / the tile's width
uniform sampler2D uCush;     // the pit's cushion (repeat across)
uniform sampler2D uPanel;    // the scoreboard
uniform vec4 uPal0;          // the look's colours: gutter lip (rgb)
uniform vec4 uPal1;          // gutter floor
uniform vec4 uPal2;          // kickback top
uniform vec4 uPal3;          // kickback stripe (rgb), glow
uniform vec4 uPal4;          // inlay glow colour (rgb), strength
uniform vec4 uLaneBox;       // x0, x1, foulY, deckY0
uniform vec4 uSz;            // gutter depth, pit depth

vec3 floorAlb(vec3 P) {
  float y = P.y;
  float v = y < uFloorMap.y ? (y - uFloorMap.x) * uFloorMap.z : (uFloorMap.y - uFloorMap.x) * uFloorMap.z + (y - uFloorMap.y) * uFloorMap.w;
  vec3 c = texture(uFloor, vec2((P.x - uFloorX.x) * uFloorX.y, v)).rgb;
  return pow(c, vec3(2.2));
}

// the hall is lit over our lane and darker toward its sides
float hall(vec3 P) {
  float cx = 0.5 * (uLaneBox.x + uLaneBox.y);
  float w = uLaneBox.y - uLaneBox.x;
  return 1.0 - 0.45 * smoothstep(0.9 * w, 3.2 * w, abs(P.x - cx));
}

vec3 lighting(vec3 P, vec3 N, vec3 V, vec3 alb, float sh, float ao, float shin, float specK) {
  float kd = max(dot(N, uKDir), 0.0);
  float fd = max(dot(N, uFDir), 0.0);
  vec3 amb = mix(uGrd, uSky, N.z * 0.5 + 0.5) * ao;
  vec3 col = alb * (uKCol * kd * sh * (0.4 + 0.6 * ao) + uFCol * fd * ao + amb) / uRef;
  vec3 H = normalize(uKDir + V);
  col += uKCol * pow(max(dot(N, H), 0.0), shin) * specK * sh * kd / uRef;
  return col;
}

void main() {
  vec3 P = vW;
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - P);
  if (dot(N, V) < 0.0) N = -N; // every surface of the room is seen from its lit side
  int mat = int(vEx.x + 0.5);
  vec3 col = vec3(0.0);
  if (mat == 0) {
    // our lane: the classic boards under a coat of oil that is thick at the foul line and dry at the pins
    vec3 alb = floorAlb(P);
    float oil = oilAt(P.y);
    float streak = vnoise(vec2(P.x * 0.55, P.y * 0.018));
    oil *= 0.82 + 0.3 * streak;
    float sh = shadowAt(P, N);
    float ao = contact(P);
    vec3 R = reflect(-V, N);
    float cosT = max(V.z, 0.0);
    float kr = oil * (0.015 + 0.16 * pow(1.0 - cosT, 3.0));
    col = lighting(P, N, V, alb, sh, ao, 140.0, 0.45 * oil);
    vec3 H = normalize(uKDir + V);
    col += uKCol * pow(max(dot(N, H), 0.0), 18.0) * 0.035 * oil * sh;
    col += envMap(P, R, 4.0 + 2.0 * (1.0 - oil)) * kr * (0.45 + 0.55 * sh);
    col += uPal4.rgb * uPal4.a * 0.0;
  } else if (mat == 1 || mat == 6 || mat == 13) {
    // the classic floor: approaches, capping, the neighbours' lanes, the return's covers, dry lacquer
    vec3 alb = floorAlb(P);
    float sh = shadowAt(P, N);
    float ao = contact(P);
    col = lighting(P, N, V, alb, sh, ao, 50.0, 0.14) * hall(P);
    vec3 R = reflect(-V, N);
    col += envMap(P, R, 3.5) * 0.04 * ao * hall(P);
  } else if (mat == 2) {
    // a gutter: the classic gutter's paint on a real channel; the curve takes the deck lamps' light
    vec3 alb = floorAlb(P);
    float d = clamp(-P.z / uSz.x, 0.0, 1.0);
    vec3 SD = normalize(vec3(-0.25, 0.55, 0.8));
    float sd = max(dot(N, SD), 0.0);
    float kd = max(dot(N, uKDir), 0.0);
    float sh = shadowAt(P, N);
    float ao = contact(P);
    vec3 H = normalize(SD + V);
    float hl = pow(max(dot(N, H), 0.0), 40.0);
    col = alb * (0.32 + 0.55 * sd + 0.55 * kd * sh) * (1.0 - 0.35 * d) * ao * hall(P);
    col += vec3(0.6) * hl * 0.22 * (1.0 - uGlowK.x * 0.6) * hall(P);
    vec3 R = reflect(-V, N);
    col += envMap(P, R, 2.0) * 0.06 * (1.0 - d);
  } else if (mat == 3) {
    // the pit: dark, felt-like, deeper toward the back
    vec3 alb = vEx.yzw * (0.8 + 0.4 * vnoise(P.xy * 0.09));
    float sh = shadowAt(P, N);
    float ao = contact(P);
    float belt = 0.75 + 0.25 * step(0.35, fract(P.y / 6.0));
    col = lighting(P, N, V, alb * belt, sh, ao * 0.7, 20.0, 0.05);
    col *= mix(0.35, 1.0, smoothstep(-uSz.y, 0.0, P.z));
  } else if (mat == 4) {
    // the pit's cushion: quilted, stitched, in the dark under the masking units
    vec3 alb = texture(uCush, vec2(vUV.x, vUV.y)).rgb;
    float sh = shadowAt(P, N);
    col = lighting(P, N, V, alb, sh, 0.9, 30.0, 0.18) * 0.7 * hall(P);
    vec3 R = reflect(-V, N);
    col += envMap(P, R, 3.0) * 0.03;
  } else if (mat == 5) {
    // a kickback: a painted plate with a stripe, its top lighter
    float topK = smoothstep(0.7, 0.9, N.z);
    vec3 alb = mix(vEx.yzw, uPal2.rgb, topK);
    float stripe = smoothstep(0.38, 0.42, vUV.y) * (1.0 - smoothstep(0.58, 0.62, vUV.y)) * (1.0 - topK);
    float stripeT = topK * smoothstep(0.36, 0.4, fract(P.x / 1000.0 + 0.0)) * 0.0;
    alb = mix(alb, uPal3.rgb, stripe + stripeT);
    float sh = shadowAt(P, N);
    float ao = contact(P);
    col = lighting(P, N, V, alb, sh, ao * 0.95, 70.0, 0.4) * hall(P);
    vec3 R = reflect(-V, N);
    col += envMap(P, R, 2.0) * 0.07;
    col += uPal3.rgb * uPal3.a * stripe * 0.5;
  } else if (mat == 7) {
    // the masking units' wall
    col = texture(uWallTex, vUV).rgb * uGlowK.y;
  } else if (mat == 8) {
    // a flat painted or plastic part
    float sh = shadowAt(P, N);
    float ao = contact(P);
    col = lighting(P, N, V, vEx.yzw, sh, ao, 60.0, 0.3) * hall(P);
    vec3 R = reflect(-V, N);
    col += envMap(P, R, 2.5) * 0.08 * ao;
  } else if (mat == 9) {
    // chrome and bright metal
    float sh = shadowAt(P, N);
    vec3 R = reflect(-V, N);
    float f = fres(max(dot(N, V), 0.0), 0.5);
    col = lighting(P, N, V, vEx.yzw * 0.2, sh, 0.9, 90.0, 0.9);
    col += envMap(P, R, 1.0) * vEx.yzw * (0.5 + 0.5 * f) + vEx.yzw * 0.12;
  } else if (mat == 10) {
    // a light: its own colour
    col = vEx.yzw;
  } else if (mat == 11) {
    // the scoreboard screen: its own light
    vec4 t = texture(uPanel, vUV);
    o = vec4(t.rgb, 1.0);
    return;
  } else {
    // 12: glossy enamel (the ball return's shell)
    float sh = shadowAt(P, N);
    float ao = contact(P);
    vec3 R = reflect(-V, N);
    float f = fres(max(dot(N, V), 0.0), 0.05);
    col = lighting(P, N, V, vEx.yzw, sh, ao, 120.0, 0.8);
    col += envMap(P, R, 1.5) * (0.12 + 0.5 * f);
  }
  o = vec4(toneFlat(col), 1.0);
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
  // the hollow of the neck and the turn under the head take less of the room's light
  float neck = smoothstep(0.5, 0.6, h) * (1.0 - smoothstep(0.64, 0.72, h));
  col *= 1.0 - 0.22 * neck * (1.0 - max(N.z, 0.0));
  // the shadow side turns to the look's pin shade, as on the classic pins (violet under the blacklight)
  float lit = clamp(dot(N, normalize(vec3(uKDir.x * 0.4 - 0.45, 0.5, 0.3))) * 0.5 + 0.5, 0.0, 1.0);
  col *= mix(mix(uShade, vec3(1.0), 0.35), vec3(1.0), smoothstep(0.05, 0.8, lit));
  vec3 Hs = normalize(SD + V);
  col += stud * pow(max(dot(N, Hs), 0.0), 150.0) * 1.5 * studA * (1.0 - stripe * 0.5);
  // the lacquer's long highlight down the belly: the lamp bar seen in a curved surface
  vec2 nh = normalize(N.xy + vec2(1e-4));
  vec2 hh = normalize(Hs.xy + vec2(1e-4));
  float belly = pow(max(dot(nh, hh), 0.0), 60.0) * smoothstep(0.08, 0.2, h) * (1.0 - smoothstep(0.5, 0.6, h));
  col += stud * belly * 0.25 * (1.0 - stripe);
  // a rim of light from the masking units behind the deck
  float rimL = pow(1.0 - max(dot(N, V), 0.0), 3.0) * smoothstep(-0.2, 0.4, -N.y);
  col += uLampCol / max(max(uLampCol.r, uLampCol.g), uLampCol.b) * rimL * 0.18;
  vec3 H = normalize(uKDir + V);
  col += uKCol * pow(max(dot(N, H), 0.0), 85.0) * 0.5 * sh;
  float f = fres(max(dot(N, V), 0.0), 0.05);
  vec3 R = reflect(-V, N);
  col += envMap(P, R, 1.6) * (0.03 + 0.22 * f) * (1.0 - stripe * 0.4);
  col += uGlow.rgb * uGlow.a * (alb * 0.2 + stripe * 1.2 * uStripe) + uShade * (0.3 * uGlow.a);
  col *= 1.0 - uDim * 0.8;
  if (uMirror > 0.5) {
    // the reflection in the oiled lane: where the ray from the eye to this point meets the lane
    vec3 Q = uEye + (vWm - uEye) * (uEye.z / (uEye.z - vWm.z));
    float inLane = smoothstep(uLaneBox.x - 4.0, uLaneBox.x + 6.0, Q.x) * (1.0 - smoothstep(uLaneBox.y - 6.0, uLaneBox.y + 4.0, Q.x))
      * (1.0 - smoothstep(uLaneBox.z - 6.0, uLaneBox.z + 2.0, Q.y)) * smoothstep(uLaneBox.w - 6.0, uLaneBox.w + 6.0, Q.y);
    float oil = oilAt(Q.y);
    float cosT = max((uEye - Q).z / length(uEye - Q), 0.0);
    float kr = oil * (0.12 + 0.4 * pow(1.0 - cosT, 2.5));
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
uniform sampler2D uBallTex;  // the classic view's six balls, a lat/long map each, stacked
uniform float uBallRow;      // which of them

const vec3 HOLE_A = normalize(vec3(0.20, 0.36, 1.0));
const vec3 HOLE_B = normalize(vec3(-0.20, 0.36, 1.0));
const vec3 HOLE_C = normalize(vec3(0.0, -0.46, 1.0));

float holeAng(vec3 d, vec3 c) { return acos(clamp(dot(d, c), -1.0, 1.0)); }

void main() {
  vec3 P = vW;
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - P);
  vec3 d = normalize(vL);
  // the surface: the classic view's own painting of this ball (its swirl and its finger holes)
  float lon = atan(d.x, d.z) / 6.2831853 + 0.5;
  float lat = clamp(asin(clamp(d.y, -1.0, 1.0)) / 3.1415927 + 0.5, 0.004, 0.996);
  vec3 alb = texture(uBallTex, vec2(lon, (uBallRow + lat) / 6.0)).rgb;
  // the holes are in the painting; they take no highlight
  float hole = 0.0;
  float rim = 0.0;
  vec3 NN = N;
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
    float kr = oil * (0.12 + 0.4 * pow(1.0 - cosT, 2.5));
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
