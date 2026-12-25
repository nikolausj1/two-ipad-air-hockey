// Cornhole's Cosmic scene (view.setPlace('arcade')): the Rec Room's arcade with the house lights off,
// at the edge of space. A loud 90s confetti carpet that fluoresces under the UV, the foul line a used
// strip of glowing tape, and just behind the board the carpet ends at a lit strip: from there the
// floor is glass and what is under it and past it is the sky (sky.js: the nebula, a galaxy, stars and
// shooting stars, moving). Nothing stands behind the board. A few cabinets, dim, are far off to the
// left and right.
//
// Where a bag stops: the glass is floor. It is the ground plane of the sim as the carpet is, with
// nothing on it within reach, so an overthrown bag lands on it, slides a little and lies there in plain
// view, with its reflection under it (view.js drawMirror), on both iPads alike.
//
// The breeze: at WIND_SPOT, where the yard and the beach have their flags, a few chevrons of light lie in
// the glass and run the way it blows, more of them and brighter as it blows harder. (Lights in the floor and
// not a thing standing on it: the space behind the board is kept clear.)
//
// Every name and pattern here is invented. The interface is placekit.js's, and two more things
// view.js looks at: `edgeY`, where the carpet ends (metres; the sky shows past it), and `setSeen(bool)`.

import { roundedBoxGeometry, boxGeometry, latheGeometry, cylinderGeometry, mergeGeometry, rng, canvas2d } from '../../gl/kit.js';
import { tag, at, place, along, quad, throttle, chain, rotX, WIND_SPOT } from './placekit.js';
import { createSky, COSMIC_MOTION } from './sky.js';
import { project } from './camera.js';

// ---- where things stand (metres: x right, y forward from the foul line, z up) ----------------
// Board: x -0.305..0.305, y 0.55..1.75.
const EDGE_Y = 1.86; // the carpet ends here, 11 cm behind the board; glass from there on
// The cabinets: [x, y, yaw], fronts turned in toward the board. Outside the board's outline widened by its
// own width on each side in every picture, and past where any bag comes to rest (about 2 m behind the board).
const CABS = [[-2.45, 4.9, 0.3], [-3.2, 4.55, 0.42], [-3.9, 4.1, 0.55], [2.45, 4.9, -0.3], [3.2, 4.55, -0.42], [3.9, 4.1, -0.55]];
// The moving sky's pictures a second when nothing else moves. A picture of this scene is a heavy one: at 30 a
// second frames came late in the app's own browser, at 15 half as many (the Mac app, 2026-12-24). The clouds and
// the galaxy are slow enough for 15; a shooting star is not, so while one flies it is 30.
const IDLE_FPS = 15, STAR_FPS = 30;
const TILE = 1.2; // metres per repeat of the carpet
const UV_FLOOR = 0.24; // how brightly the carpet's confetti glows (the colour added, times its own)
const UV_ROOM = 0.2; // how brightly the cabinets' laminate glows by itself
const CAB_LEVEL = 0.2; // the cabinets' own lights: far off and dim

const NAMES = ['STAR HOPPER', 'TURBO SNAIL', 'MOON MUNCH', 'ROBO RODEO', 'COMET CATCH', 'PIXEL PANIC', 'DINO DASH', 'SPACE BOWL', 'GALAXY GOLF', 'ZAP ZONE', 'BLOCK BOP'];
const NAME_ROWS = NAMES.length;

// ---------------------------------------------------------------------------------------------
// Paint, once, on 2D canvases (seeded: the same every time)

/** The carpet: 90s confetti on a near-black ground. sRGB. Tiles in both directions. */
function paintCarpet(S = 1024) {
  const cv = canvas2d(S, S);
  const ctx = cv.getContext('2d');
  const R = rng(1990);
  ctx.fillStyle = 'rgb(16, 13, 34)';
  ctx.fillRect(0, 0, S, S);
  // a mottle in the pile so the ground is not flat
  for (let i = 0; i < 9000; i++) {
    const x = R() * S, y = R() * S, r = 1 + R() * 3;
    ctx.fillStyle = R() < 0.5 ? 'rgba(40, 30, 72, 0.45)' : 'rgba(6, 5, 14, 0.5)';
    ctx.fillRect(x, y, r, r);
  }
  const pxm = S / TILE;
  const cols = ['#ff2e9a', '#1fe0cf', '#ffe03a', '#8a5cff', '#ff7a1c', '#46e06a', '#3aa0ff'];
  const wrap = (x, y, reach, fn) => {
    for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) {
      if (dx && Math.abs(x + dx - S / 2) > S / 2 + reach) continue;
      if (dy && Math.abs(y + dy - S / 2) > S / 2 + reach) continue;
      ctx.save(); ctx.translate(x + dx, y + dy); fn(); ctx.restore();
    }
  };
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const N = 190;
  for (let k = 0; k < N; k++) {
    const x = R() * S, y = R() * S, a = R() * Math.PI * 2;
    const col = cols[(R() * cols.length) | 0];
    const size = (0.035 + R() * 0.05) * pxm;
    const lw = (0.006 + R() * 0.004) * pxm;
    const kind = (R() * 8) | 0;
    wrap(x, y, size * 1.6, () => {
      ctx.rotate(a);
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineWidth = lw;
      ctx.beginPath();
      if (kind === 0) { // a squiggle
        ctx.moveTo(-size, 0);
        for (let i = 1; i <= 12; i++) { const t = i / 12; ctx.lineTo(-size + 2 * size * t, Math.sin(t * Math.PI * 3) * size * 0.28); }
        ctx.stroke();
      } else if (kind === 1) { // a triangle, outlined
        for (let i = 0; i < 3; i++) { const b = (i / 3) * Math.PI * 2; ctx[i ? 'lineTo' : 'moveTo'](Math.cos(b) * size * 0.7, Math.sin(b) * size * 0.7); }
        ctx.closePath(); ctx.stroke();
      } else if (kind === 2) { // a ring
        ctx.arc(0, 0, size * 0.42, 0, Math.PI * 2); ctx.stroke();
      } else if (kind === 3) { // a zigzag
        ctx.moveTo(-size, -size * 0.15);
        for (let i = 1; i <= 6; i++) ctx.lineTo(-size + (2 * size * i) / 6, (i % 2 ? 1 : -1) * size * 0.18);
        ctx.stroke();
      } else if (kind === 4) { // a spray of dots
        for (let i = 0; i < 5; i++) { ctx.moveTo(0, 0); ctx.arc((R() - 0.5) * size, (R() - 0.5) * size, lw * 0.9, 0, Math.PI * 2); }
        ctx.fill();
      } else if (kind === 5) { // a bolt
        const s = size * 0.8;
        ctx.moveTo(-s * 0.2, -s); ctx.lineTo(s * 0.25, -s * 0.15); ctx.lineTo(-s * 0.1, -s * 0.05); ctx.lineTo(s * 0.25, s);
        ctx.lineTo(-s * 0.25, s * 0.1); ctx.lineTo(s * 0.1, 0.0); ctx.closePath(); ctx.fill();
      } else if (kind === 6) { // a half moon arc
        ctx.arc(0, 0, size * 0.55, 0, Math.PI); ctx.stroke();
      } else { // a little filled square, tilted
        const s = size * 0.28;
        ctx.fillRect(-s, -s, 2 * s, 2 * s);
      }
    });
  }
  // the pile again over the shapes: they are tufted in, not printed on
  const img = ctx.getImageData(0, 0, S, S);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const k = 0.86 + R() * 0.24;
    d[i] = Math.min(255, d[i] * k); d[i + 1] = Math.min(255, d[i + 1] * k); d[i + 2] = Math.min(255, d[i + 2] * k);
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

/** Marquees (one row per name, each its own colours). sRGB. */
function paintNames() {
  const W = 512, RH = 128;
  const cv = canvas2d(W, RH * NAME_ROWS);
  const ctx = cv.getContext('2d');
  const R = rng(77);
  const pal = [['#1a0b3a', '#ff4fb0', '#ffe066'], ['#062a35', '#2de0d0', '#ffffff'], ['#2a0a0a', '#ff8a1e', '#ffe9a8'], ['#0a2a12', '#5cff7a', '#e8ffe0'], ['#14143a', '#7a8cff', '#ffd23a']];
  for (let i = 0; i < NAME_ROWS; i++) {
    const y = i * RH;
    const p = pal[i % pal.length];
    const g = ctx.createLinearGradient(0, y, 0, y + RH);
    g.addColorStop(0, p[0]); g.addColorStop(1, '#000');
    ctx.fillStyle = g;
    ctx.fillRect(0, y, W, RH);
    // stars and streaks behind the name
    for (let k = 0; k < 40; k++) { ctx.fillStyle = `rgba(255,255,255,${0.2 + R() * 0.5})`; ctx.fillRect(R() * W, y + R() * RH, 2, 2); }
    const name = NAMES[i];
    ctx.font = `bold 58px "Arial Black", Impact, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 10;
    ctx.strokeStyle = p[1];
    ctx.strokeText(name, W / 2, y + RH / 2 + 4, W - 30);
    ctx.fillStyle = p[2];
    ctx.fillText(name, W / 2, y + RH / 2 + 4, W - 30);
  }
  return cv;
}

// ---------------------------------------------------------------------------------------------
// Geometry. extra = [material, 0, a, b]
const M = {
  BODY: 0, // cabinet laminate (a = colour index)
  BLACK: 1, // black plastic, kick plates, bezels
  PANEL: 2, // control panel art (a = colour index)
  BUTTON: 3, // lit buttons (a = colour index)
  CHROME: 4,
  COIN: 5, // the coin slots' red glow
  SCREEN: 6, // a game's attract screen (a = game)
  NAME: 7, // a marquee (a = atlas row)
  NEON: 8, // a neon tube (a = colour index)
};

/** One upright cabinet in its own frame: front at y = 0 facing -y, centred on x, standing on z = 0. */
function cabinetParts(i) {
  const parts = [];
  const W = 0.66, D = 0.78;
  const col = i % 6;
  const back = D;
  // the body: two side panels, the back, a top; the front is built up in pieces below
  for (const s of [-1, 1]) {
    parts.push(place(tag(boxGeometry(0.02, D, 1.86), M.BODY, 0, col), at(s * (W / 2 - 0.01), back / 2, 0.93)));
    // the T-moulding round the side panel's front edge: a lit-looking coloured strip
    parts.push(place(tag(boxGeometry(0.026, 0.012, 1.86), M.NEON, 0, (col + 2) % 6), at(s * (W / 2 - 0.01), 0.004, 0.93)));
  }
  parts.push(place(tag(boxGeometry(W - 0.04, 0.02, 1.86), M.BLACK), at(0, back - 0.01, 0.93)));
  parts.push(place(tag(boxGeometry(W - 0.04, D, 0.02), M.BLACK), at(0, back / 2, 1.85)));
  // the lower front: a kick plate with a neon strip, the coin door, the front panel in the colour
  parts.push(place(tag(boxGeometry(W - 0.04, 0.02, 0.1), M.BLACK), at(0, 0.02, 0.05)));
  parts.push(place(tag(cylinderGeometry(0.008, W - 0.08, 8), M.NEON, 0, col), chain(at(-(W - 0.08) / 2, 0.006, 0.075), along([0, 0, 0], [1, 0, 0]))));
  parts.push(place(tag(boxGeometry(W - 0.04, 0.02, 0.74), M.BODY, 0, col), at(0, 0.01, 0.1 + 0.37)));
  // coin door: a steel plate with two lit slots and a return button, a little proud of the front
  const doorZ = 0.42;
  parts.push(place(tag(roundedBoxGeometry(0.26, 0.016, 0.3, 0.006, 1), M.CHROME), at(0, -0.004, doorZ)));
  for (const s of [-1, 1]) {
    parts.push(place(tag(roundedBoxGeometry(0.05, 0.012, 0.07, 0.004, 1), M.COIN), at(s * 0.06, -0.012, doorZ + 0.06)));
    parts.push(place(tag(cylinderGeometry(0.012, 0.01, 10), M.BLACK), chain(at(s * 0.06, -0.012, doorZ - 0.05), rotX(Math.PI / 2))));
  }
  // the control panel: a slab sloping toward the player, sticking out over the front
  const panelZ = 0.88;
  const tilt = 0.22;
  const pm = chain(at(0, -0.06, panelZ), rotX(tilt));
  parts.push(place(tag(boxGeometry(W - 0.03, 0.3, 0.04), M.PANEL, 0, col), pm));
  parts.push(place(tag(boxGeometry(W - 0.03, 0.02, 0.07), M.BLACK), chain(at(0, -0.21, panelZ - 0.01), rotX(tilt))));
  // a stick and six buttons on it
  const onPanel = (x, y, h) => chain(pm, at(x, y, 0.02 + h));
  parts.push(place(tag(cylinderGeometry(0.028, 0.008, 12), M.BLACK), onPanel(-0.17, 0.0, 0)));
  parts.push(place(tag(cylinderGeometry(0.006, 0.07, 8), M.CHROME), onPanel(-0.17, 0.0, 0)));
  parts.push(place(tag(latheGeometry([[0, -0.019], [0.013, -0.015], [0.019, 0], [0.013, 0.015], [0, 0.019]], 12), M.BUTTON, 0, (col + 1) % 6), onPanel(-0.17, 0.0, 0.085)));
  for (let k = 0; k < 6; k++) {
    const bx = 0.0 + (k % 3) * 0.07, by = (k < 3 ? 0.04 : -0.035) + (k % 3) * 0.01;
    parts.push(place(tag(cylinderGeometry(0.016, 0.012, 12), M.BUTTON, 0, (col + k) % 6), onPanel(bx, by, 0)));
  }
  // the monitor bezel leaning back, and the screen in it
  const sm = chain(at(0, 0.16, 1.28), rotX(-0.32));
  parts.push(place(tag(boxGeometry(W - 0.04, 0.04, 0.5), M.BLACK), chain(sm, at(0, 0.03, 0))));
  parts.push(place(tag(quad(0.5, 0.38, '-y'), M.SCREEN, 0, i), chain(sm, at(0, 0.008, 0))));
  // the marquee up top, lit from behind
  parts.push(place(tag(boxGeometry(W - 0.04, 0.16, 0.2), M.BLACK), at(0, 0.1, 1.72)));
  const mq = place(tag(quad(W - 0.08, 0.17, '-y'), M.NAME, 0, i % NAMES.length), at(0, 0.018, 1.72));
  parts.push(mq);
  return parts;
}

/**
 * The Far view's keep-outs (keepout.js): where a bag may not come to rest, as boxes round what stands on
 * the floor, [x0, x1, y0, y1, top] in metres before the Far shift. Only the cabinets, out of a bag's reach:
 * behind the board the floor is open.
 */
export const FAR_KEEP_OUT = CABS.map(([x, y]) => [x - 0.6, x + 0.6, y - 0.3, y + 1.0, 1.9]);

/** The dark under the cabinets and their light on the glass in front of them. */
function fxGeometry() {
  const quads = [];
  for (const [x, y, a] of CABS) quads.push({ x: x + Math.sin(a) * -0.39, y: y + Math.cos(a) * 0.39, z: 0.002, e: [0.5, 0.55, a, 0.85], c: [0, 0, 0] });
  CABS.forEach(([x, y, a], i) => quads.push({ x: x + Math.sin(a) * 0.3, y: y - Math.cos(a) * 0.3, z: 0.003, e: [0.45, 0.4, a, 0.12], c: GLOW[i % 6] }));
  const nq = quads.length;
  const position = new Float32Array(nq * 12), uv = new Float32Array(nq * 8), extra = new Float32Array(nq * 16), normal = new Float32Array(nq * 12), index = new Uint32Array(nq * 6);
  quads.forEach((q, i) => {
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach((c, k) => {
      const v = i * 4 + k;
      position.set([q.x, q.y, q.z], v * 3);
      uv.set(c, v * 2);
      extra.set(q.e, v * 4);
      normal.set(q.c, v * 3); // the light's colour rides in the normal
    });
    index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3], i * 6);
  });
  return { position, uv, extra, normal, extraSize: 4, index, nPatch: CABS.length, nq };
}

// the cabinets' colours (sRGB): body laminate; their lights
const CAB = [[0.55, 0.1, 0.32], [0.08, 0.3, 0.45], [0.62, 0.36, 0.06], [0.12, 0.38, 0.16], [0.2, 0.16, 0.5], [0.58, 0.12, 0.1], [0.3, 0.12, 0.42]];
const GLOW = [[1.0, 0.22, 0.65], [0.15, 0.95, 0.9], [1.0, 0.75, 0.15], [0.3, 1.0, 0.45], [0.45, 0.45, 1.0], [1.0, 0.35, 0.15], [0.75, 0.3, 1.0]];

// ---------------------------------------------------------------------------------------------
// Shaders

const VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec2 aUV;
layout(location=3) in vec4 aEx;
uniform mat4 uVP;
uniform vec3 uOff; // the Far view: the room beyond the line stands this much further off, as the board does
out vec3 vPos; out vec3 vN; out vec2 vUV; out vec4 vEx;
void main() {
  vPos = aPos + uOff; vN = aNrm; vUV = aUV; vEx = aEx;
  gl_Position = uVP * vec4(vPos, 1.0);
}`;

const glslPal = (name, list) => `const vec3 ${name}[${list.length}] = vec3[${list.length}](${list.map((c) => `vec3(${c.map((v) => Math.pow(v, 2.2).toFixed(4)).join(', ')})`).join(', ')});`;

const FS = (glsl) => `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;
precision highp sampler2DArray;
${glsl}
uniform sampler2D uNames;
uniform float uTime;
uniform float uUV;     // how much the laminate fluoresces under the blacklights
uniform float uLevel;  // the cabinets' own lights
${glslPal('CAB', CAB)}
${glslPal('GLOW', GLOW)}
in vec3 vPos; in vec3 vN; in vec2 vUV; in vec4 vEx;
out vec4 o;
vec3 S(vec3 c) { return pow(c, vec3(2.2)); }

// a game's attract screen: a few invented looks, all cheap
vec3 screen(vec2 uv, int g) {
  vec3 c = vec3(0.0);
  float t = uTime;
  int k = g % 4;
  if (k == 0) {
    // stars falling past a little ship
    vec2 q = uv * vec2(18.0, 14.0) + vec2(0.0, t * 2.0);
    float st = step(0.93, hash12(floor(q))) * (1.0 - smoothstep(0.1, 0.3, length(fract(q) - 0.5)));
    c = vec3(0.02, 0.0, 0.08) + vec3(st);
    float ship = 1.0 - smoothstep(0.04, 0.05, length((uv - vec2(0.5 + 0.2 * sin(t), 0.2)) * vec2(1.0, 1.6)));
    c += vec3(0.2, 1.0, 0.6) * ship;
  } else if (k == 1) {
    // a maze of blue walls and dots
    vec2 q = uv * vec2(14.0, 11.0);
    vec2 f = fract(q) - 0.5;
    float wall = step(0.5, hash12(floor(q) + 3.0));
    c = mix(vec3(0.0), vec3(0.1, 0.2, 1.0), wall * (1.0 - smoothstep(0.35, 0.42, max(abs(f.x), abs(f.y)))) * 0.8);
    c += vec3(1.0, 0.9, 0.5) * (1.0 - wall) * (1.0 - smoothstep(0.06, 0.1, length(f)));
  } else if (k == 2) {
    // a road racing away
    float x = abs(uv.x - 0.5 - 0.1 * sin(uv.y * 3.0 + t));
    float road = 1.0 - smoothstep(0.18 * (1.2 - uv.y), 0.2 * (1.2 - uv.y), x);
    float stripe = step(0.5, fract(uv.y * 8.0 - t * 3.0)) * (1.0 - smoothstep(0.004, 0.01, x));
    c = mix(vec3(0.1, 0.5, 0.15), vec3(0.25), road) + vec3(1.0) * stripe * road;
    c = mix(c, vec3(1.0, 0.4, 0.6), smoothstep(0.75, 0.8, uv.y));
  } else {
    // falling blocks
    vec2 q = uv * vec2(10.0, 14.0);
    float filled = step(0.45, hash12(floor(q) + vec2(0.0, floor(t)))) * step(uv.y, 0.55 + 0.1 * sin(floor(q.x)));
    int ci = int(hash12(floor(q) * 1.7) * 6.99);
    vec2 f = fract(q) - 0.5;
    c = GLOW[ci] * filled * (1.0 - smoothstep(0.38, 0.47, max(abs(f.x), abs(f.y))));
  }
  // scanlines, and the glass's curve darkening the corners
  c *= 0.8 + 0.2 * sin(uv.y * 380.0);
  vec2 e = uv - 0.5;
  c *= 1.0 - 1.6 * dot(e * e, vec2(1.0));
  return c;
}

void main() {
  int m = int(vEx.x + 0.5);
  vec3 N = normalize(vN);
  vec3 V = normalize(uKEye - vPos);
  vec3 alb = vec3(0.3);
  float gloss = 0.3, spec = 0.3;
  vec3 emis = vec3(0.0);
  int ci = int(vEx.z + 0.5);
  float low = 1.0 - smoothstep(0.0, 0.12, vPos.z);
  if (m == ${M.BODY}) {
    // laminate in the cabinet's colour, with a faint printed speckle
    vec3 c = CAB[ci % 7];
    float sp = vnoise(vPos.xz * 140.0 + vPos.y * 60.0);
    alb = c * (0.85 + 0.25 * sp);
    gloss = 0.45; spec = 0.3;
  } else if (m == ${M.BLACK}) {
    alb = S(vec3(0.05, 0.05, 0.06)) * (0.85 + 0.3 * vnoise(vPos.xy * 200.0 + vPos.z * 50.0));
    gloss = 0.5; spec = 0.35;
  } else if (m == ${M.PANEL}) {
    // the control panel's art: a bold diagonal in the cabinet's colours
    vec3 a = CAB[ci % 7], b = GLOW[ci % 7] * 0.6;
    float d = fract((vPos.x * 3.0 + vPos.y * 2.0));
    alb = mix(a, b, step(0.5, d)) * 0.9;
    gloss = 0.7; spec = 0.5;
  } else if (m == ${M.BUTTON}) {
    vec3 g = GLOW[ci % 7];
    alb = g * 0.4;
    emis = g * 1.4;
    gloss = 0.8; spec = 0.8;
  } else if (m == ${M.CHROME}) {
    alb = S(vec3(0.55, 0.56, 0.6));
    gloss = 0.85; spec = 1.0;
  } else if (m == ${M.COIN}) {
    alb = vec3(0.1, 0.0, 0.0);
    float slot = 1.0 - smoothstep(0.004, 0.007, abs(vUV.x - (vUV.x > 0.0 ? 0.025 : 0.0)) );
    emis = vec3(1.6, 0.12, 0.05) * (0.7 + 0.3 * slot);
    gloss = 0.6; spec = 0.5;
  } else if (m == ${M.SCREEN}) {
    alb = vec3(0.0);
    emis = screen(vUV, ci) * 1.6;
    gloss = 0.9; spec = 1.0;
  } else if (m == ${M.NAME}) {
    float row = vEx.z;
    vec3 c = texture(uNames, vec2(vUV.x, (row + 1.0 - vUV.y) / ${NAME_ROWS}.0)).rgb;
    alb = c * 0.2;
    emis = c * 1.5;
    gloss = 0.7; spec = 0.6;
  } else {
    vec3 g = GLOW[ci % 7]; // a neon tube
    alb = g * 0.2;
    emis = g * 3.2;
    gloss = 0.7; spec = 0.5;
  }
  alb *= 1.0 - 0.25 * low * float(m != ${M.NEON});
  // the blacklight: pale and bright colours glow by themselves
  float uvk = (m == ${M.BODY} || m == ${M.PANEL}) ? 1.0 : 0.0;
  float sh = keyShadow(vPos, N);
  float ao = contact(vPos, N) * (0.7 + 0.3 * smoothstep(0.0, 0.2, vPos.z));
  emis *= uLevel;
  // dyes glow only where the UV tubes reach: the far room and anything in shadow glows less
  emis += alb * uvk * uUV * (0.35 + 0.65 * clamp(sh, 0.0, 1.0));
  vec3 col = shade(vPos, N, alb, gloss, spec, ao, sh) + emis;
  o = finish(col);
}`;

// --- the floor ---
const VS_FLOOR = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
uniform mat4 uVP;
out vec3 vPos;
void main() { vPos = aPos; gl_Position = uVP * vec4(aPos, 1.0); }`;

// `edge`: where the carpet ends and the glass begins (y, metres). Drawn over the sky: o.a is how much of what is
// behind shows through (0 on the carpet).
const FS_FLOOR = (glsl, edge) => `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;
precision highp sampler2DArray;
${glsl}
uniform sampler2D uCarpet;
uniform float uUV;       // how much the confetti glows under the blacklights
in vec3 vPos;
out vec4 o;
uniform vec2 uBreeze;    // the breeze, -1..1 (right is plus), and how far its lights have run (metres)
const float EDGE = ${edge.toFixed(4)};
const float SPOT_Y = ${(edge - EDGE_Y + WIND_SPOT.y + 0.08).toFixed(4)};

// ---- the foul line: a used strip of gaffer tape, 4.9 cm wide, down on the carpet for months ----
// It runs a little crooked, its edges are nibbled and worn, shoes have crossed it, grime has got
// into the weave, the right-hand end has lifted and curled, a wrinkle or two cross it, and a
// shorter piece is laid over a tear on the left. Its height field is tapeH (for the light), its
// colour and how much of it still glows are tape(). Everything is metres on the floor.
const float TAPE_HW = 0.0245;
float tapeYc(float x) { return 0.0055 * sin(x * 2.1 + 0.5) + 0.0155 * x + 0.0022 * sin(x * 8.0 + 1.0); }
float tapeEndR(float y) { return 0.79 + 0.012 * vnoise(vec2(y * 170.0, 2.0)) + 0.016 * clamp(y / TAPE_HW, -1.0, 1.0); }
float tapeEndL(float y) { return -0.805 - 0.01 * vnoise(vec2(y * 150.0, 9.0)) + 0.012 * clamp(y / TAPE_HW, -1.0, 1.0); }
float tapeSeg(vec2 p, vec2 a, vec2 b, float w) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) / w;
}
// a crease across the tape: x0 where it crosses the middle, tilt (dx per dy), how far it runs
float tapeCrease(vec2 q, float x0, float tilt, float len) {
  float d = (q.x - x0 - tilt * q.y);
  float ridge = exp(-pow(d / 0.0021, 2.0)) - 0.55 * exp(-pow((d - 0.0036) / 0.0026, 2.0));
  return ridge * (1.0 - smoothstep(len * 0.55, len, abs(q.y + 0.004)));
}
// the patch: a second short piece over a tear, a hair crooked against the main strip
vec3 tapePatchBox(vec2 q) {
  float cx = -0.325, hl = 0.078, hw = 0.0262;
  float yp = q.y - 0.0026 - (q.x - cx) * 0.045;
  float ex = hl + 0.007 * vnoise(vec2(yp * 130.0, 4.0)) - 0.004 * clamp(yp / hw, -1.0, 1.0);
  float inx = 1.0 - smoothstep(ex - 0.0007, ex, abs(q.x - cx));
  float iny = 1.0 - smoothstep(hw - 0.0007, hw, abs(yp));
  return vec3(inx * iny, yp, q.x - cx);
}
float tapeH(vec2 q) {
  float h = 0.0;
  h += 0.0014 * tapeCrease(q, -0.585, 0.55, 0.026);
  h += 0.0012 * tapeCrease(q, 0.135, -0.4, 0.02);
  h += 0.0016 * tapeCrease(q, 0.43, 0.9, 0.024);
  h += 0.0009 * tapeCrease(q, 0.265, 1.4, 0.014);
  h += 0.0006 * tapePatchBox(q).x; // the patch stands a little proud of the strip
  // the lifted end: the strip rises and curls
  float xr = tapeEndR(q.y);
  float t = (q.x - 0.655) / (xr - 0.655);
  h += 0.006 * smoothstep(0.0, 0.22, t) * (1.0 - smoothstep(0.9, 1.0, t)) - 0.0 * t;
  return h;
}
// out: cover (0..1, how much of the pixel is tape), col (linear), glow (0..1 how much it fluoresces),
// lift (0..1 curled underside), rough (0 shiny .. 1 matte), halo (the dark adhesive ring round it)
void tapeLine(vec2 p, float soda, float fwp, out float cover, out vec3 col, out float glow, out float under, out float shade2, out float patchK) {
  vec2 q = vec2(p.x, p.y - tapeYc(p.x));
  // the edges: nibbled and worn, a nick here and there, each side its own
  float nA = 0.0018 * vnoise(vec2(p.x * 110.0, 1.0)) + 0.0036 * smoothstep(0.66, 0.84, vnoise(vec2(p.x * 38.0, 5.0))) * (0.4 + vnoise(vec2(p.x * 520.0, 3.0)));
  float nB = 0.0018 * vnoise(vec2(p.x * 100.0, 11.0)) + 0.0042 * smoothstep(0.64, 0.84, vnoise(vec2(p.x * 31.0, 17.0))) * (0.4 + vnoise(vec2(p.x * 470.0, 7.0)));
  float hwTop = TAPE_HW - nA, hwBot = TAPE_HW - nB;
  float aa = 0.00035;
  float across = q.y > 0.0 ? (hwTop - q.y) : (hwBot + q.y);
  float body = smoothstep(-aa, aa, across);
  float xr = tapeEndR(q.y), xl = tapeEndL(q.y);
  float ends = smoothstep(-aa * 2.0, aa * 2.0, xr - p.x) * smoothstep(-aa * 2.0, aa * 2.0, p.x - xl);
  // a worn bite out of the strip next to the patch (the tear it covers)
  float bite = 1.0 - smoothstep(0.0, 0.0013, tapeSeg(q, vec2(-0.405, 0.0236), vec2(-0.397, 0.0176), 0.0042) * 0.0042 - 0.0004);
  cover = body * ends * (1.0 - bite);
  vec3 pb = tapePatchBox(q);
  patchK = pb.x;
  cover = max(cover, pb.x);
  // ---- dirt, from the whole strip to the weave
  float wear = exp(-pow(p.x / 0.55, 2.0));
  float g0 = fbm(vec2(p.x * 11.0, p.y * 38.0) + 3.0);
  float g1 = fbm(vec2(p.x * 40.0, p.y * 120.0) + 8.0);
  float dirt = 0.06 + 0.8 * smoothstep(0.4, 0.68, g0) + 0.2 * g1 + 0.12 * wear;
  float edgeD = 1.0 - smoothstep(0.0, 0.004, across);          // the rim catches dust
  dirt += 0.22 * edgeD * (0.4 + g1);
  // the right end sits on the carpet and is much dirtier; the left end is frayed
  dirt += 0.3 * smoothstep(0.62, 0.78, p.x);
  dirt += 0.16 * smoothstep(-0.7, -0.8, p.x);
  dirt = clamp(dirt, 0.0, 1.0);
  // shoe marks: a heel or a sole dragged across, dark rubber, sharp on one edge
  float shoe = 0.0;
  shoe = max(shoe, (1.0 - smoothstep(0.55, 1.0, tapeSeg(q, vec2(-0.52, -0.03), vec2(-0.455, 0.032), 0.0125))) * (0.55 + 0.45 * vnoise(p * vec2(260.0, 90.0))));
  shoe = max(shoe, 0.8 * (1.0 - smoothstep(0.5, 1.0, tapeSeg(q, vec2(-0.045, 0.03), vec2(0.07, -0.024), 0.009))) * (0.5 + 0.5 * vnoise(p * vec2(180.0, 120.0))));
  shoe = max(shoe, 0.65 * (1.0 - smoothstep(0.5, 1.0, tapeSeg(q, vec2(0.30, -0.026), vec2(0.372, 0.02), 0.0165))) * (0.5 + 0.5 * vnoise(p * vec2(140.0, 70.0))));
  shoe = max(shoe, 0.6 * (1.0 - smoothstep(0.5, 1.0, tapeSeg(q, vec2(0.545, 0.03), vec2(0.58, -0.018), 0.011))));
  // scuffs: fine scratches that took the top layer off
  float sc = 0.0;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    vec2 d = normalize(vec2(1.0, 0.35 + fi * 0.55 - 0.9));
    float line = abs(fract(dot(q, vec2(-d.y, d.x)) * (140.0 + fi * 37.0) + fi * 0.31) - 0.5);
    float msk = smoothstep(0.62, 0.85, vnoise(p * vec2(14.0 + fi * 5.0, 40.0) + fi * 13.0));
    sc = max(sc, (1.0 - smoothstep(0.0, 0.035, line)) * msk * (0.4 + 0.6 * vnoise(p * vec2(300.0, 300.0))));
  }
  // soda and a sticky spill: the strip is brown there
  float stain = smoothstep(0.0, 1.0, soda) * 0.9;
  // ---- colour: new gaffer cloth, yellowed and greyed by dirt, black where a heel went over
  vec3 clean = pow(vec3(0.9, 0.9, 0.85), vec3(2.2));
  vec3 aged = pow(vec3(0.36, 0.32, 0.23), vec3(2.2));
  vec3 black = pow(vec3(0.1, 0.095, 0.09), vec3(2.2));
  vec3 brown = pow(vec3(0.34, 0.24, 0.13), vec3(2.2));
  col = mix(clean, aged, dirt * 0.85);
  col = mix(col, brown, stain * 0.55);
  col = mix(col, black, clamp(shoe * 0.85 + sc * 0.2, 0.0, 0.95));
  // the weave, with the grime settled in its low threads (fades before it can shimmer)
  float wvA = 1.0 - smoothstep(0.35, 1.1, fwp * 1400.0); // fwp: the pixel's size on the floor, from main
  float wv = sin(p.x * 6800.0) * sin(p.y * 6300.0);
  col *= 1.0 - wvA * (0.1 + 0.3 * dirt) * (0.5 - 0.5 * wv);
  col *= 0.94 + 0.12 * vnoise(p * vec2(900.0, 700.0)) * wvA + 0.06 * (1.0 - wvA);
  // grit: dark flecks of dirt and rubber pressed into the cloth, and a thin dark rim where the edge picked up dust
  float fleck = smoothstep(0.3, 0.5, vnoise(p * 330.0 + 7.0) * vnoise(mat2(0.8, 0.6, -0.6, 0.8) * p * 470.0)) * (0.25 + 0.75 * dirt);
  col *= 1.0 - 0.5 * fleck;
  col *= 1.0 - 0.4 * (1.0 - smoothstep(0.0, 0.0017, across));
  // a crease takes the dirt: dark in the fold
  float cr = tapeH(q);
  col *= 1.0 - clamp(abs(cr) * 90.0, 0.0, 0.3);
  // the patch: whiter and cleaner, with its own faint dirt; a thin dark line at its edge
  vec3 pcol = mix(clean, aged, 0.2 + 0.5 * g1 * g1 + 0.25 * smoothstep(0.55, 0.8, g0)) * (1.0 - 0.28 * (1.0 - smoothstep(0.0, 0.0018, 0.0262 - abs(pb.y))));
  pcol = mix(pcol, black, 0.55 * max(shoe, 0.0) * 0.3);
  col = mix(col, pcol, pb.x);
  // ---- the lifted end: the strip rises from x = 0.655 and curls over; the glue side shows
  float t = clamp((p.x - 0.655) / max(xr - 0.655, 0.01), 0.0, 1.0);
  float rise = smoothstep(0.0, 0.2, t);
  under = smoothstep(0.24, 0.285, t) * ends * body;
  vec3 glue = pow(vec3(0.66, 0.58, 0.4), vec3(2.2));
  float fib = smoothstep(0.2, 0.42, vnoise(p * 600.0 + 3.0) * vnoise(mat2(0.6, -0.8, 0.8, 0.6) * p * 380.0));
  glue = mix(glue, pow(vec3(0.17, 0.14, 0.2), vec3(2.2)), fib * 0.8); // carpet fibres stuck to it
  glue *= (0.62 + 0.5 * vnoise(p * vec2(160.0, 140.0))) * (1.3 - 0.75 * smoothstep(0.24, 1.0, t)); // it curls away from the light
  col = mix(col, col * 1.25, rise * (1.0 - under));  // the rising cloth catches more light
  col = mix(col, glue, under);
  // the rolled edge where it turns over is a bright thin line
  float ridge = exp(-pow((t - 0.22) / 0.028, 2.0)) * ends * body * step(0.0001, t);
  col += ridge * 0.4;
  // how much of it glows: the clean cloth does, the dirty bits and the rubber do not, the glue little
  float cleanK = (1.0 - dirt) * (1.0 - shoe) * (1.0 - 0.8 * sc) * (1.0 - stain) * (1.0 - 0.7 * fleck);
  glow = clamp(0.08 + 1.0 * pow(cleanK, 1.5), 0.0, 1.0) * (1.0 - 0.88 * under);
  glow = mix(glow, 0.75 * (1.0 - 0.6 * g1), pb.x);
  // shade2 is a multiplier on the carpet around it: the lifted end throws a shadow, the ring of glue
  float ring = smoothstep(-0.0035, 0.0, across) * (1.0 - body) * (0.5 + 0.5 * g1); // adhesive and dust round the rim
  shade2 = (1.0 - 0.5 * rise * (1.0 - body) * smoothstep(0.0, 0.007, hwTop + 0.004 - abs(q.y)) * ends) * (1.0 - 0.4 * ring);
}
// The glass: slabs 0.9 m across with a hairline seam between them that catches the UV. It thins out into
// nothing a few metres on, so there is no horizon: only space.
// The breeze's lights: chevrons 5 cm apart, pointing and running downwind.
float breeze(vec2 p, float aa) {
  float k = abs(uBreeze.x);
  vec2 q = p - vec2(${WIND_SPOT.x.toFixed(3)}, SPOT_Y);
  if (k < 0.04 || abs(q.x) > 0.15 || abs(q.y) > 0.05) return 0.0;
  float x = q.x * sign(uBreeze.x);
  float f = abs(fract((x + abs(q.y) * 0.8 - uBreeze.y) / 0.05) - 0.5) * 0.05; // 0.025 on a chevron's middle line
  float line = smoothstep(0.0115 - aa, 0.0115 + aa, f);
  float reach = 0.05 + 0.08 * k; // half as long in a light air
  return line * (1.0 - smoothstep(0.034 - aa, 0.034 + aa, abs(q.y))) * (1.0 - smoothstep(reach * 0.6, reach, abs(x))) * (0.35 + 0.65 * k);
}
vec4 glass(vec2 p, vec2 aa) {
  float y = p.y - EDGE;
  vec2 d = abs(fract(vec2(p.x / 0.9 + 0.5, y / 0.9) + 0.5) - 0.5) * 0.9;
  vec2 ln = (1.0 - smoothstep(vec2(0.0), 0.0022 + aa, d)) * min(vec2(1.0), 0.0045 / aa);
  float near = exp(-y * y * 0.11) * smoothstep(5.2, 3.4, abs(p.x));
  vec3 c = vec3(0.14, 0.09, 0.5) * max(ln.x, ln.y * exp(-y * 0.6)) * near * 0.4;
  // the light strip along the carpet's edge, seen again in the glass
  c += vec3(0.1, 0.05, 0.42) * exp(-y * 11.0) * 0.4;
  c += vec3(0.12, 0.5, 0.75) * breeze(p, max(aa.x, aa.y)) * 0.8;
  float occ = contact(vPos, vec3(0.0, 0.0, 1.0));
  return vec4(c, mix(1.0, 0.86, near) * (0.4 + 0.6 * occ));
}
void main() {
  vec2 p = vPos.xy;
  vec2 aa = max(fwidth(p), vec2(1e-5));
  if (p.y > EDGE + 0.012) {
    vec4 g = glass(p, aa);
    g.rgb += holeGlowAt(p).r * vec3(0.12, 0.5, 1.0);
    float hole = 1.0 - 0.96 * underBoard(vPos); // seen through the board's hole: dark
    o = vec4(pow(g.rgb / (1.0 + g.rgb), vec3(1.0 / 2.2)) * hole, g.a * hole);
    return;
  }
  vec3 c = texture(uCarpet, p / ${TILE.toFixed(2)}).rgb;
  // the pile: a fine speckle that fades out before it can shimmer
  float fw = length(fwidth(p)) * 500.0;
  float fib = (vnoise(p * 500.0) - 0.5) * (1.0 - smoothstep(0.4, 1.2, fw));
  float bright = max(c.r, max(c.g, c.b));
  float conf = smoothstep(0.03, 0.2, bright);
  vec3 alb = c * (0.62 + 0.35 * fib);
  // the worn patch: the thrower's spot behind the line
  float wearT = exp(-pow((p.x) / 0.5, 2.0) - pow((p.y + 0.35) / 0.4, 2.0));
  float wear = clamp(wearT * 0.8, 0.0, 1.0) * (0.6 + 0.4 * fbm(p * 5.0));
  alb = mix(alb, vec3(dot(alb, vec3(0.3, 0.5, 0.2))) * 1.05 + 0.004, wear * 0.4);
  conf *= 1.0 - 0.45 * wear;
  conf *= mix(1.0, 0.5, smoothstep(0.15, max(EDGE - 1.7, 0.5), p.y)); // quieter from the line to the board, which is the bright thing
  conf *= 0.55 + 0.65 * fbm(p * 2.3 + 5.0); // years of sun, dust and spills: the dye has faded unevenly
  // old soda stains
  float st = smoothstep(0.62, 0.72, fbm(p * 1.7 + 11.0));
  alb *= 1.0 - 0.3 * st;
  // the foul line: a used strip of gaffer tape (tapeLine, above)
  float tape = 0.0, tGlow = 0.0, tUnder = 0.0, tShade = 1.0, tPatch = 0.0;
  vec3 tapeC = vec3(0.0);
  vec3 N = vec3(0.0, 0.0, 1.0);
  if (abs(p.y) < 0.06 && abs(p.x) < 0.95) {
    tapeLine(p, st, fw / 500.0, tape, tapeC, tGlow, tUnder, tShade, tPatch);
    alb *= mix(1.0, tShade, 1.0 - tape);
    alb = mix(alb, tapeC, tape);
    // the height of the creases, the patch's edge and the curl, as a slope for the light
    vec2 qq = vec2(p.x, p.y - tapeYc(p.x));
    float e = 0.0006, h0 = tapeH(qq);
    float hx = tapeH(qq + vec2(e, 0.0)), hy = tapeH(qq + vec2(0.0, e));
    N = normalize(vec3(-(hx - h0) / e * 0.9, -(hy - h0) / e * 0.9, 1.0));
  }
  float under = underBoard(vPos);
  float sh = keyShadow(vPos, vec3(0.0, 0.0, 1.0));
  float ao = contact(vPos, N) * mix(1.0, 0.08, under);
  float tShiny = tape * (1.0 - tUnder) * (0.25 + 0.75 * tGlow);
  vec3 col = shade(vPos, N, alb, 0.04 + 0.3 * tShiny, 0.05 + 0.3 * tShiny, ao, sh * mix(1.0, 0.1, under));
  // the blacklight: the confetti fluoresces, and the clean parts of the tape glow (the line a
  // thrower must see); the grimy bits, the shoe marks and the glue side do not
  float flick = 0.75 + 0.5 * vnoise(p * vec2(50.0, 380.0));
  vec3 tapeUV = mix(vec3(0.05, 0.62, 1.0), vec3(0.1, 0.85, 0.8), tPatch);
  // the confetti dye glows where the UV tube reaches it: a bag's or the board's shadow, and the dim far edge of the room, are darker
  float uvX = 0.2 + 0.8 * clamp(sh, 0.0, 1.0);
  vec3 cDye = mix(vec3(dot(c, vec3(0.3, 0.5, 0.2))), c, 0.85);
  col += cDye * conf * uUV * uvX * (1.0 - under) * (1.0 - tape);
  col += tapeUV * tape * tGlow * 0.85 * flick * (1.0 - under) * (0.4 + 0.6 * uvX);
  col += vec3(1.6, 0.12, 0.06) * uFoul * tape * (1.0 - 0.7 * tUnder) * 0.9;
  col += holeGlowAt(p).r * vec3(0.12, 0.5, 1.0);
  // the strip of light the carpet ends at, and its spill on the pile
  float ey = EDGE - p.y;
  col += vec3(0.31, 0.14, 1.0) * (0.10 * exp(-ey * 14.0) + 0.8 * smoothstep(0.004, -0.001, abs(ey) - 0.008)) * (1.0 - under);
  o = vec4(finish(col).rgb, 0.0);
}`;

// --- the cabinets' dark patches (multiplied) and coloured spill (added) ---
const VS_FX = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec2 aUV;
layout(location=3) in vec4 aEx;
uniform mat4 uVP;
uniform vec3 uOff;
out vec2 vC; out float vA; out vec3 vCol;
void main() {
  float cs = cos(aEx.z), sn = sin(aEx.z);
  vec2 q = aUV * aEx.xy;
  vec3 p = aPos + vec3(q.x * cs - q.y * sn, q.x * sn + q.y * cs, 0.0) + uOff;
  vC = aUV; vA = aEx.w; vCol = aNrm;
  gl_Position = uVP * vec4(p, 1.0);
}`;
const FS_FX = `#version 300 es
precision highp float;
uniform float uAdd;
in vec2 vC; in float vA; in vec3 vCol;
out vec4 o;
void main() {
  float r2 = dot(vC, vC);
  if (r2 >= 1.0) discard;
  float a = (1.0 - r2);
  if (uAdd > 0.5) o = vec4(vCol * a * a * vA, 1.0);
  else o = vec4(0.0, 0.0, 0.0, a * a * vA);
}`;
// ---------------------------------------------------------------------------------------------

/**
 * @param {object} kit gl/kit.js kit
 * @param {object} geo yardGeometry(tuning)
 * @param {{ glsl: string }} o the view's lighting GLSL (with GROUND_KIT)
 */
export function createArcade(kit, geo, o) {
  const gl = kit.gl;
  const off = geo && geo.shift ? geo.shift : 0; // the Far view: the room beyond the line moves down with the board
  const edgeY = EDGE_Y + off;

  // ---- the lights: the sky's spill on the end of the room, and the cabinets' (the key and the room come from theme.js) ----
  const lights = [
    { x: -1.3, y: 2.5 + off, z: 0.9, r: 0.02, g: 0.2, b: 0.3 },
    { x: 1.3, y: 2.5 + off, z: 0.9, r: 0.26, g: 0.02, b: 0.18 },
  ];
  for (const k of [0, 3]) {
    const [x, y, a] = CABS[k], g = GLOW[k];
    lights.push({ x: x + Math.sin(a) * 0.5, y: y - Math.cos(a) * 0.5 + off, z: 1.1, r: g[0] * 0.12, g: g[1] * 0.12, b: g[2] * 0.12 });
  }

  const parts = [];
  CABS.forEach(([x, y, a], i) => { for (const g of cabinetParts(i)) parts.push(place(g, at(x, y, 0, a))); });
  const merged = mergeGeometry(parts);
  const mesh = kit.mesh({ position: merged.position, normal: merged.normal, uv: merged.uv, extra: merged.extra, extraSize: 4, index: merged.index });

  // the floor: one great sheet, carpet to the edge and glass past it
  const floor = kit.mesh({ position: new Float32Array([-30, -16, 0, 30, -16, 0, -30, 24, 0, 30, 24, 0]), index: new Uint16Array([0, 1, 2, 2, 1, 3]) });
  const fxg = fxGeometry();
  const fx = kit.mesh({ position: fxg.position, normal: fxg.normal, uv: fxg.uv, extra: fxg.extra, extraSize: 4, index: fxg.index });

  const carpet = kit.texture(paintCarpet(1024), { mipmap: true, repeat: true, srgb: true, aniso: 16 });
  const names = kit.texture(paintNames(), { mipmap: true, repeat: false, srgb: true, aniso: 4 });
  const pColour = kit.program(VS, FS(o.glsl));
  const pFloor = kit.program(VS_FLOOR, FS_FLOOR(o.glsl, edgeY));
  const pFx = kit.program(VS_FX, FS_FX);
  const sky = createSky(kit);

  let time = 0, still = false, seen = true, wind = 0, ran = 0;
  const tick = throttle(IDLE_FPS), tickStar = throttle(STAR_FPS);
  const P = { u: 0, v: 0, d: 0 };

  return {
    clear: [0.012, 0.008, 0.02],
    shadowBox: [-1.6, 1.6, -1.2, 2.4, 1.2],
    lights,
    edgeY,
    casters: false, // nothing here casts into the key light's map
    /** Does this iPad's part of the picture show anything past the carpet? If not, nothing here moves. */
    setSeen(v) { seen = v; },
    update(model, timeS) {
      const was = still, blew = wind;
      still = !!model.reducedMotion;
      const dt = Math.min(0.1, Math.max(0, timeS - time));
      time = timeS;
      wind = Math.max(-1, Math.min(1, (model.wind || 0) / 0.5));
      if (still || !(COSMIC_MOTION > 0)) ran = 0;
      else ran = (ran + dt * Math.abs(wind) * 0.09) % 0.05;
      if (still !== was || (seen && wind !== blew)) return true;
      if (still || !seen || !(COSMIC_MOTION > 0)) return false;
      if (typeof document !== 'undefined' && document.hidden) return false;
      return (sky.flying(timeS) ? tickStar : tick).due(timeS);
    },
    /** The glow of the board's paint, a slow shimmer (1: as painted). */
    get glow() { return still ? 1 : 1 + 0.07 * Math.min(1, COSMIC_MOTION) * Math.sin(time * 0.75); },
    drawGround(u, model) {
      const cam = u.cam || pictureOf(u, gl);
      project(cam, 0, edgeY, 0, P);
      const low = -P.v / cam.W;
      project(cam, geo.boardX1, geo.boardY1, geo.boardZ1, P);
      sky.layout(cam, low, (P.u - cam.cx) / cam.W, -P.v / cam.W);
      if (seen) {
        sky.draw(u.viewProj, u.eye, time, still);
        if (u.drawMirror) u.drawMirror(edgeY);
      }
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.SRC_ALPHA);
      const p = pFloor;
      p.use();
      u.bindLighting(p);
      u.bindGround(p, model);
      gl.uniformMatrix4fv(p.u.uVP, false, u.viewProj);
      kit.bindTexture(p.u.uCarpet, 0, carpet);
      gl.uniform1f(p.u.uUV, UV_FLOOR);
      gl.uniform2f(p.u.uBreeze, wind, ran);
      floor.draw();
      gl.disable(gl.BLEND);
    },
    draw(pass, u) {
      if (pass === 'shadow' || !seen) return;
      const p = pColour;
      p.use();
      u.bindLighting(p);
      gl.uniformMatrix4fv(p.u.uVP, false, u.viewProj);
      gl.uniform3f(p.u.uOff, 0, off, 0);
      gl.uniform1f(p.u.uTime, still ? 0 : time);
      gl.uniform1f(p.u.uUV, UV_ROOM);
      gl.uniform1f(p.u.uLevel, CAB_LEVEL);
      kit.bindTexture(p.u.uNames, 0, names);
      mesh.draw();

      gl.enable(gl.BLEND);
      gl.depthMask(false);
      pFx.use();
      gl.uniformMatrix4fv(pFx.u.uVP, false, u.viewProj);
      gl.uniform3f(pFx.u.uOff, 0, off, 0);
      gl.uniform1f(pFx.u.uAdd, 0);
      gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
      fx.draw(gl.TRIANGLES, fxg.nPatch * 6, 0);
      gl.uniform1f(pFx.u.uAdd, 1);
      gl.blendFunc(gl.ONE, gl.ONE);
      fx.draw(gl.TRIANGLES, (fxg.nq - fxg.nPatch) * 6, fxg.nPatch * 6);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(null);
    },
    dispose() {
      sky.dispose();
      for (const x of [mesh, floor, fx, carpet, names, pColour, pFloor, pFx]) x.dispose();
    },
  };
}

/** The camera read back from the matrix, for a page that draws through its own copy of the view (upright, one screen). */
function pictureOf(u, gl) {
  const m = u.viewProj, W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
  const f = [0, m[7], m[11]], up = [0, -m[11], m[7]];
  const F = (m[0] * W) / 2, cy = ((1 - (m[5] * f[1] + m[9] * f[2])) * H) / 2;
  return { W, L: H, F, cx: W / 2, cy, f, u: up, ex: u.eye[0], ey: u.eye[1], ez: u.eye[2] };
}
