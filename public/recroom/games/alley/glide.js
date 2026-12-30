// Skee Ball's ending as one camera move (CONTRACT 39.1): at game over a WebGL2 canvas takes over from the
// 2D picture and the camera glides, in about 1.4 s, from straight above the lane down to the machine's front,
// where the tickets come out. Play again glides back up and hands the screen to the 2D canvas.
//
//   const scene = createGlideScene({ canvas, lane, geo: () => sim.geo, bake: () => view.machineBake(), size: () => ({ w, h, dpr }), front });
//   scene.show();        // grabs the 2D canvas as a texture, draws the same picture in 3D, glides down
//   scene.onArrive = () => { ... };           // the camera is at the front (print the tickets)
//   scene.hide();        // glides back up (play.js draws one fresh 2D frame first: `afterDraw`)
//   scene.dispose();
//
// How the first frame is the picture, and why the machine looks solid while the camera moves, is in relief.js:
// the machine is a relief model (lane bed, ramp, board, ring walls, rails, hood) and every surface is textured by
// looking its position up in the game's last frame through the play camera (projective texturing), so from the
// play camera it is that frame exactly. What the play camera could not see (what a wall hid, faces turned away)
// falls back to a painted colour; the cabinet's front, the floor, the wall are painted textures (frontart.js).
// The lens goes from orthographic to a pinhole as the camera moves, so nothing pops.
//
// No draw calls once the camera has settled and nothing is changing: a frame is drawn only on a change.
// This module touches `document` only inside functions, so it imports under node.

import { createKit, mat4 } from '../../gl/kit.js';
import { paintRoom, paintWorn } from './cabinet.js';
import { makeRng } from './view.js';
import {
  K, CA, SA, LEAN, MAT, MAT_INFO, laneWorld, machineDims, buildRelief, mesher, playState, frontState, between, clipMatrix, depthRange, project,
} from './relief.js';
import {
  FACE, ATLAS_W, ATLAS_H, faceUV, paintFaceAtlas, paintWindow, WINDOW_W, WINDOW_H, paintPlateTex, PLATE_W, PLATE_H,
  paintLeaveTex, LEAVE_W, LEAVE_H, paintPlayTex, PLAY_W, PLAY_H, paintWallTex, paintCarpetTile, paintWornDecal, paintShadowDecal,
} from './frontart.js';

export const GLIDE_MS = 1400;

/** Does this browser give a WebGL2 context? (A throwaway one, let go at once.) */
export function glSupported() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (!gl) return false;
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------- shaders

const VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNor;
layout(location = 2) in vec2 aUV;
layout(location = 3) in float aMat;
uniform mat4 uVP;
uniform vec3 uOff;
uniform vec3 uEye;
uniform vec3 uFwd;
out vec3 vPos;
out vec3 vNor;
out vec2 vUV;
flat out float vMat;
out float vD;
void main() {
  vec3 p = aPos + uOff;
  vPos = p;
  vNor = aNor;
  vUV = aUV;
  vMat = aMat;
  vD = dot(uFwd, p - uEye);
  gl_Position = uVP * vec4(p, 1.0);
}`;

const VS_DEPTH = `#version 300 es
layout(location = 0) in vec3 aPos;
uniform mat4 uVP;
void main() { gl_Position = uVP * vec4(aPos, 1.0); }`;
const FS_DEPTH = `#version 300 es
precision mediump float;
out vec4 o;
void main() { o = vec4(0.0); }`;

const PIC = `
uniform sampler2D uPicA;
uniform sampler2D uPicB;
uniform sampler2D uBakeTex;
uniform vec4 uPX;
uniform vec4 uPY;
uniform vec2 uScr;
uniform vec2 uLane;
uniform float uMix;
uniform float uBake;
const float CA = ${CA.toFixed(6)};
const float SA = ${SA.toFixed(6)};
// The play picture at a world position, seen through the play camera: the game's last frame where the screen had
// it, the machine's own baked picture where this screen did not (two iPads: the other half of the machine).
vec3 pic(vec3 p) {
  vec2 s = vec2(dot(uPX, vec4(p, 1.0)), dot(uPY, vec4(p, 1.0)));
  vec2 uv = s / uScr;
  vec3 c = mix(texture(uPicA, uv).rgb, texture(uPicB, uv).rgb, uMix);
  if (uBake > 0.5) {
    vec2 lane = vec2(p.x, CA * p.y - SA * p.z) / uLane;
    vec3 bk = texture(uBakeTex, clamp(lane, 0.0, 1.0)).rgb;
    float edge = min(min(s.x, uScr.x - s.x), min(s.y, uScr.y - s.y));
    c = mix(bk, c, smoothstep(0.0, 6.0, edge));
  }
  return c;
}`;

const FS_RELIEF = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
in vec3 vPos;
in vec3 vNor;
flat in float vMat;
in float vD;
uniform sampler2DShadow uVis;
uniform mat4 uSh;
uniform vec3 uView0;
uniform vec3 uFb[8];
uniform float uProj[8];
uniform float uVisOn;
uniform float uExact;
uniform float uBias;
uniform float uFog;
uniform vec2 uFogR;
uniform vec3 uFogC;
${PIC}
out vec4 o;
void main() {
  vec3 N = normalize(vNor);
  int m = int(vMat + 0.5);
  float proj = uProj[m];
  float facing = dot(N, uView0);
  vec3 sc = (uSh * vec4(vPos, 1.0)).xyz;
  float vis = texture(uVis, vec3(sc.xy, sc.z - uBias));
  float w = proj * smoothstep(0.03, 0.16, facing) * mix(1.0, vis, uVisOn);
  w = max(w, proj * uExact);
  vec3 lamp = normalize(vec3(-0.3, 0.55, 0.78));
  vec3 fb = uFb[m] * (0.42 + 0.7 * max(dot(N, lamp), 0.0));
  vec3 col = mix(fb, pic(vPos), w);
  float k = smoothstep(uFogR.x, uFogR.y, vD);
  col = mix(col, uFogC, uFog * k * 0.85);
  o = vec4(col, 1.0);
}`;

const FS_PAINT = `#version 300 es
precision highp float;
in vec3 vPos;
in vec3 vNor;
in vec2 vUV;
flat in float vMat;
in float vD;
uniform sampler2D uTex;
uniform vec3 uPal[8];
uniform float uLight;
uniform float uAlpha;
uniform float uFog;
uniform vec2 uFogR;
uniform vec3 uFogC;
out vec4 o;
void main() {
  vec4 t = vec4(0.0, 0.0, 0.0, 1.0);
  vec3 col;
  if (vMat < -0.5) { t = texture(uTex, vUV); col = t.rgb; } else col = uPal[int(vMat + 0.5)];
  vec3 N = normalize(vNor);
  vec3 lamp = normalize(vec3(-0.3, 0.55, 0.78));
  float l = uLight > 0.5 ? 0.6 + 0.5 * max(dot(N, lamp), 0.0) : 1.0;
  col *= l;
  float k = smoothstep(uFogR.x, uFogR.y, vD);
  col = mix(col, uFogC, uFog * k * 0.85);
  o = vec4(col, t.a * uAlpha);
}`;

/** The paper's width as a share of the slot opening's drawn width: a smaller strip means shorter tickets, so more of them hang before the floor (CONTRACT.md section 40). */
export const PAPER_SCALE = 0.75;

const FS_FLOOR = `#version 300 es
precision highp float;
in vec3 vPos;
in float vD;
uniform sampler2D uTex;
uniform float uTile;
uniform vec3 uPool; // x, y of the light's centre, and its radius
uniform float uFirst;
uniform float uFog;
uniform vec2 uFogR;
uniform vec3 uFogC;
uniform float uMachineW;
uniform float uMachineL;
${PIC}
out vec4 o;
void main() {
  vec3 c = texture(uTex, vPos.xy / uTile).rgb;
  float r = length(vPos.xy - uPool.xy) / uPool.z;
  float pool = 1.0 / (1.0 + r * r * r);
  c *= mix(0.1, 1.15, pool);
  // The first frames: the picture's own carpet where the machine is not (so the swap cannot be seen).
  vec3 pc = pic(vPos);
  vec2 s = vec2(dot(uPX, vec4(vPos, 1.0)), dot(uPY, vec4(vPos, 1.0)));
  float edge = min(min(s.x, uScr.x - s.x), min(s.y, uScr.y - s.y));
  float yl = CA * vPos.y - SA * vPos.z;
  float outside = (vPos.x < 0.0 || vPos.x > uMachineW || yl > uMachineL) ? 1.0 : 0.0;
  c = mix(c, pc, uFirst * outside * smoothstep(0.0, 6.0, edge));
  float k = smoothstep(uFogR.x, uFogR.y, vD);
  c = mix(c, uFogC, uFog * k * 0.6);
  o = vec4(c, 1.0);
}`;

// ---------------------------------------------------------------------------- the cabinet's geometry

const FOG = [0.025, 0.015, 0.03];

const PAL = [
  [0.85, 0.66, 0.09], // 0 yellow enamel
  [0.42, 0.44, 0.46], // 1 dark steel
  [0.35, 0.1, 0.11], // 2 dark red
  [0.03, 0.03, 0.035], // 3 black
  [0.72, 0.75, 0.78], // 4 steel
  [0.56, 0.18, 0.2], // 5 red enamel
  [0.23, 0.13, 0.07], // 6 wood
  [0.5, 0.5, 0.5],
];

function pushMesh(kit, g) {
  return kit.mesh({ position: g.position, normal: g.normal, uv: g.uv, extra: g.extra, extraSize: 1, index: g.index });
}

/** A slab standing out of the face from the plane Y = yb by d: the front shows the atlas, its sides a palette colour. */
function slab(m, W, yb, x0, x1, z0, z1, d, sideMat) {
  const yf = yb + d;
  const uv = (X, Z) => faceUV(X, Z, W);
  m.quad([x0, yf, z1], [x1, yf, z1], [x1, yf, z0], [x0, yf, z0], [0, 1, 0], -1, [uv(x0, z1), uv(x1, z1), uv(x1, z0), uv(x0, z0)]);
  m.quad([x0, yb, z1], [x1, yb, z1], [x1, yf, z1], [x0, yf, z1], [0, 0, 1], sideMat);
  m.quad([x0, yf, z0], [x1, yf, z0], [x1, yb, z0], [x0, yb, z0], [0, 0, -1], sideMat);
  m.quad([x0, yb, z1], [x0, yf, z1], [x0, yf, z0], [x0, yb, z0], [-1, 0, 0], sideMat);
  m.quad([x1, yf, z1], [x1, yb, z1], [x1, yb, z0], [x1, yf, z0], [1, 0, 0], sideMat);
}

/** A button cap with a bevelled front: its own texture (0..1) on the front. */
function cap(m, yb, x0, x1, z0, z1, d, bevel) {
  const yf = yb + d;
  const b = bevel;
  const front = [[x0 + b, z1 - b], [x1 - b, z1 - b], [x1 - b, z0 + b], [x0 + b, z0 + b]];
  const tx = (X) => (X - x0) / (x1 - x0);
  const tz = (Z) => (z1 - Z) / (z1 - z0);
  m.quad([front[0][0], yf, front[0][1]], [front[1][0], yf, front[1][1]], [front[2][0], yf, front[2][1]], [front[3][0], yf, front[3][1]], [0, 1, 0], -1,
    front.map(([X, Z]) => [tx(X), tz(Z)]));
  // the bevel: four slanted strips, painted from the same texture's edge
  const outer = [[x0, z1], [x1, z1], [x1, z0], [x0, z0]];
  for (let i = 0; i < 4; i++) {
    const a = outer[i];
    const c = outer[(i + 1) % 4];
    const fa = front[i];
    const fc = front[(i + 1) % 4];
    const n = [(a[0] + c[0]) / 2 - (x0 + x1) / 2, 0.8, (a[1] + c[1]) / 2 - (z0 + z1) / 2];
    const l = Math.hypot(n[0], n[1], n[2]);
    m.quad([a[0], yb, a[1]], [c[0], yb, c[1]], [fc[0], yf, fc[1]], [fa[0], yf, fa[1]], [n[0] / l, n[1] / l, n[2] / l], 3);
  }
}

/** A flat quad of its own texture in the plane Y = y: (x0, z1) is its top left. */
function overlay(m, y, x0, x1, z0, z1) {
  m.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [0, 1, 0], -1, [[0, 0], [1, 0], [1, 1], [0, 1]]);
}

/** The cabinet's front in the metric world: groups of one texture each. */
export function buildCabinet(g) {
  const D = machineDims(g);
  const W = g.W;
  const Y = g.L * K; // the face's plane: the machine's near end
  const z = (f) => -f * W; // a face fraction (down from the lane) to a world height
  const out = {};
  const m = mesher();
  const uv = (X, Z) => faceUV(X, Z, W);
  // the face, in three pieces: the lane's width reaches the lane's level, the rails' ends a little above
  const piece = (x0, x1, z0, z1) =>
    m.quad([x0, Y, z1], [x1, Y, z1], [x1, Y, z0], [x0, Y, z0], [0, 1, 0], -1, [uv(x0, z1), uv(x1, z1), uv(x1, z0), uv(x0, z0)]);
  piece(0, g.x0, -D.hc, D.hr);
  piece(g.x0, g.x1, -D.hc, 0);
  piece(g.x1, W, -D.hc, D.hr);
  // the lip across the top, standing out; and the corner posts
  slab(m, W, Y, 0, W, z(FACE.lip.y1), 0, D.lipD, 0);
  slab(m, W, Y, 0, FACE.post * W, z(FACE.kick.y0), z(FACE.lip.y1), 0.012 * W, 0);
  slab(m, W, Y, W - FACE.post * W, W, z(FACE.kick.y0), z(FACE.lip.y1), 0.012 * W, 0);
  // the panel board, the steel blocks, the door, the dispenser's mouth, the kick plate
  const P = FACE.panel;
  slab(m, W, Y, P.x0 * W, P.x1 * W, z(P.y1), z(P.y0), P.d * W, 2);
  const pd = P.d * W;
  for (const key of ['left', 'right']) {
    const b = FACE[key];
    slab(m, W, Y + pd, b.x0 * W, b.x1 * W, z(b.y1), z(b.y0), b.d * W, 1);
  }
  slab(m, W, Y + pd, FACE.door.x0 * W, FACE.door.x1 * W, z(FACE.door.y1), z(FACE.door.y0), FACE.door.d * W, 3);
  const bz = FACE.bezel;
  slab(m, W, Y + pd + FACE.door.d * W, bz.x0 * W, bz.x1 * W, z(bz.y1), z(bz.y0), (bz.d - FACE.door.d) * W, 3);
  slab(m, W, Y, 0, W, z(FACE.kick.y1), z(FACE.kick.y0), FACE.kick.d * W, 1);
  return { raw: { face: m.build() }, dims: D, Y };
}

function dynamicQuads(g) {
  const D = machineDims(g);
  const W = g.W;
  const Y = g.L * K;
  const z = (f) => -f * W;
  const pd = FACE.panel.d * W;
  const o = {};
  let m = mesher();
  const w = FACE.window;
  overlay(m, Y + pd + w.d * W, w.x0 * W, w.x1 * W, z(w.y1), z(w.y0));
  o.window = m.build();
  m = mesher();
  const p = FACE.plate;
  overlay(m, Y + pd + FACE.door.d * W + 0.001 * W, p.x0 * W, p.x1 * W, z(p.y1), z(p.y0));
  o.plate = m.build();
  m = mesher();
  const l = FACE.leave;
  cap(m, Y + pd + FACE.left.d * W, l.x0 * W, l.x1 * W, z(l.y1), z(l.y0), (l.d - FACE.left.d) * W, 0.006 * W);
  o.leave = m.build();
  m = mesher();
  const pl = FACE.play;
  cap(m, Y + pd + FACE.right.d * W, pl.x0 * W, pl.x1 * W, z(pl.y1), z(pl.y0), (pl.d - FACE.right.d) * W, 0.007 * W);
  o.play = m.build();
  return { raw: o, dims: D };
}

// ---------------------------------------------------------------------------- the scene

/** A cheap box of one flat 4-corner quad: floor and wall. */
function flatQuad(p0, p1, p2, p3, n) {
  const m = mesher();
  m.quad(p0, p1, p2, p3, n, -1, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  return m.build();
}

/**
 * @param {object} o
 * @param {HTMLCanvasElement} o.canvas the game's 2D canvas: its last frame is the first frame of the glide
 * @param {object} o.lane the table's lane (lane.js): laneToScreen
 * @param {() => object} o.geo the lane's geometry (tuning.js alleyGeometry)
 * @param {() => ({tiles: object[], scale: number}|null)} [o.bake] the view's baked machine, for the part this screen did not show
 * @param {() => {w: number, h: number, dpr: number}} o.size the screen
 * @param {() => (object|null)} [o.skin] the scene's own front (cosmic-front.js), or null for Classic's
 * @param {object} o.front front3d.js: the words, the buttons, the paper's layer
 */
export function createGlideScene(o) {
  const { canvas: game, lane, front } = o;
  const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const glc = document.createElement('canvas');
  glc.className = 'alley-glide';
  glc.setAttribute('aria-hidden', 'true');
  glc.style.cssText = 'position:fixed;left:0;top:0;z-index:3;display:none;pointer-events:none;';
  document.body.append(glc);

  let kit = null;
  let gl = null;
  let dead = false;
  let lost = false;
  let state = 'down'; // down | forward | up | back
  let glide = 0; // 0 the play camera .. 1 the front
  let target = 0;
  let pendingBack = false; // hide() was called: waiting for the 2D frame of the new game
  let redraw = false; // the screen changed size: the 2D canvas is redrawn once, to be the picture again
  let raf = 0;
  let lastT = 0;
  let dirty = false;
  let drawn = 0; // frames drawn, for tests
  let arrivedFired = false;
  let mix = 0; // dissolve from the old picture (A) to the new (B), on the way back
  let press = { which: '', v: 0, to: 0 };

  // ---- GL resources
  const R = { progs: {}, tex: {}, mesh: {}, size: '', key: '' };
  let worldKey = '';
  let geoNow = null;
  let skin = null; // what the textures in use were painted from: the scene's front, or null for Classic
  let cam = null; // { st0, st1, vw, vh, dpr, W..., uPX, uPY, uSh, near, far, rects }
  const pics = { a: null, b: null, w: 0, h: 0 };

  function initGL() {
    kit = createKit(glc, {
      alpha: false,
      antialias: true,
      onLost: () => {
        lost = true;
      },
      onRestored: () => {
        lost = false;
        R.progs = {};
        R.tex = {};
        R.mesh = {};
        pics.a = pics.b = null;
        worldKey = '';
        R.size = '';
        try {
          buildStatic();
          layout();
          if (state !== 'down') {
            capture('a');
            capture('b');
            dirty = true;
            wake();
          }
        } catch (e) {
          console.error(e);
        }
      },
    });
    gl = kit.gl;
    R.progs.relief = kit.program(VS, FS_RELIEF);
    R.progs.paint = kit.program(VS, FS_PAINT);
    R.progs.floor = kit.program(VS, FS_FLOOR);
    R.progs.depth = kit.program(VS_DEPTH, FS_DEPTH);
    buildStatic();
  }

  /** The textures that do not depend on the machine's size: painted once. */
  function buildStatic() {
    skin = o.skin ? o.skin() : null;
    const mk = (w, h) => {
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      return cv;
    };
    const atlas = mk(ATLAS_W, ATLAS_H);
    if (skin) skin.atlas(atlas);
    else paintFaceAtlas(atlas);
    R.tex.atlas = kit.texture(atlas, { mipmap: true, aniso: 8 });
    R.cv = { window: mk(WINDOW_W, WINDOW_H), plate: mk(PLATE_W, PLATE_H), leave: [mk(LEAVE_W, LEAVE_H), mk(LEAVE_W, LEAVE_H)], play: [mk(PLAY_W, PLAY_H), mk(PLAY_W, PLAY_H)] };
    R.tex.window = kit.texture(R.cv.window, { mipmap: true, aniso: 4 });
    R.tex.plate = kit.texture(R.cv.plate, { mipmap: true, aniso: 4 });
    R.tex.leave = [0, 1].map((i) => kit.texture((skin ? skin.leave : paintLeaveTex)(R.cv.leave[i], i === 1), { mipmap: true, aniso: 4 }));
    R.tex.play = [0, 1].map((i) => kit.texture((skin ? skin.play : paintPlayTex)(R.cv.play[i], i === 0), { mipmap: true, aniso: 4 }));
    R.tex.carpet = kit.texture((skin ? skin.floor : paintCarpetTile)(1024), { mipmap: true, repeat: true, aniso: 8 });
    const wall = mk(1600, 1000);
    if (skin) skin.wall(wall);
    else paintWallTex(wall, paintRoom);
    R.tex.wall = kit.texture(wall, { mipmap: true });
    R.tex.worn = kit.texture(paintWornDecal(mk(512, 256), paintWorn), { mipmap: true });
    R.tex.shadow = kit.texture(paintShadowDecal(mk(256, 128)), { mipmap: true });
    R.tex.blank = kit.texture({ width: 1, height: 1, data: new Uint8Array([8, 6, 10, 255]) }, { mipmap: false });
    R.vis = kit.shadowTarget(2048);
    R.textDirty = true;
  }

  /** The meshes that follow the machine's size (its width W): relief, cabinet, floor, wall. */
  function buildWorld(g) {
    const key = [g.W, g.L, g.r, g.rampH, g.troughY].join('|');
    if (key === worldKey) return;
    worldKey = key;
    for (const k of Object.keys(R.mesh)) R.mesh[k].dispose();
    R.mesh = {};
    const relief = buildRelief(g);
    R.mesh.relief = pushMesh(kit, relief);
    const cab = buildCabinet(g);
    R.mesh.face = pushMesh(kit, cab.raw.face);
    const dyn = dynamicQuads(g);
    for (const k of Object.keys(dyn.raw)) R.mesh[k] = pushMesh(kit, dyn.raw[k]);
    R.raw = { relief, face: cab.raw.face };
    const D = machineDims(g);
    const W = g.W;
    const Yn = g.L * K;
    let yHood = Infinity;
    for (let i = 1; i < relief.position.length; i += 3) if (relief.position[i] < yHood) yHood = relief.position[i];
    const zf = -D.hc;
    R.floorTile = 2.1 * W;
    R.pool = [W / 2, Yn + 0.4 * W, 2.8 * W];
    R.mesh.floor = pushMesh(kit, flatQuad([-6 * W, yHood - W, zf], [7 * W, yHood - W, zf], [7 * W, Yn + 2.6 * W, zf], [-6 * W, Yn + 2.6 * W, zf], [0, 0, 1]));
    const wy = yHood - 0.5 * W;
    R.mesh.wall = pushMesh(kit, flatQuad([-4 * W, wy, zf], [5 * W, wy, zf], [5 * W, wy, 5.2 * W], [-4 * W, wy, 5.2 * W], [0, 1, 0]));
    R.mesh.shadow = pushMesh(kit, flatQuad([-0.1 * W, Yn - 0.3 * W, zf + 0.4], [1.1 * W, Yn - 0.3 * W, zf + 0.4], [1.1 * W, Yn + 0.55 * W, zf + 0.4], [-0.1 * W, Yn + 0.55 * W, zf + 0.4], [0, 0, 1]));
    R.mesh.worn = pushMesh(kit, flatQuad([0.12 * W, Yn + 0.5 * W, zf + 0.6], [0.88 * W, Yn + 0.5 * W, zf + 0.6], [0.88 * W, Yn + 1.15 * W, zf + 0.6], [0.12 * W, Yn + 1.15 * W, zf + 0.6], [0, 0, 1]));
    R.hoodY = yHood;
    R.depthDirty = true;
  }

  // ---- the picture of the game, as textures
  function ensurePics(w, h) {
    if (pics.a && pics.w === w && pics.h === h) return;
    if (pics.a) pics.a.dispose();
    if (pics.b) pics.b.dispose();
    const blank = document.createElement('canvas');
    blank.width = w;
    blank.height = h;
    pics.a = kit.texture(blank, { mipmap: true, aniso: 8 });
    pics.b = kit.texture(blank, { mipmap: true, aniso: 8 });
    pics.w = w;
    pics.h = h;
  }

  function capture(which) {
    ensurePics(game.width, game.height);
    const t = which === 'a' ? pics.a : pics.b;
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, game);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  function uploadCanvas(tex, cv) {
    gl.bindTexture(gl.TEXTURE_2D, tex.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, cv);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  /** The machine's own baked picture as one texture, for the part of it this screen did not show (two iPads). */
  function buildBake(g) {
    const b = o.bake ? o.bake() : null;
    if (!b || !b.tiles || !b.tiles.length) return null;
    const sc = Math.min(1, 1024 / g.W, 4096 / g.L) * 1;
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(g.W * sc));
    cv.height = Math.max(1, Math.round(g.L * sc));
    const c = cv.getContext('2d');
    if (b.bg) {
      c.fillStyle = b.bg; // Cosmic's machine is part clear
      c.fillRect(0, 0, cv.width, cv.height);
    }
    for (const t of b.tiles) c.drawImage(t.canvas, 0, t.y0 * sc, cv.width, t.h * sc);
    return kit.texture(cv, { mipmap: true, aniso: 4 });
  }

  // ---- layout: the play camera for this screen, the front's, and where things stand on the screen at the end
  function layout() {
    const sz = o.size();
    const g = o.geo();
    geoNow = g;
    const vw = Math.max(1, Math.round(sz.w));
    const vh = Math.max(1, Math.round(sz.h));
    buildWorld(g);
    const dpr = game.width / vw;
    glc.width = game.width;
    glc.height = game.height;
    glc.style.width = `${vw}px`;
    glc.style.height = `${vh}px`;
    // the lane's map to the screen
    const a0 = lane.laneToScreen(0, 0, { x: 0, y: 0 });
    const ax = lane.laneToScreen(1, 0, { x: 0, y: 0 });
    const ay = lane.laneToScreen(0, 1, { x: 0, y: 0 });
    const map = { a: ax.x - a0.x, c: ax.y - a0.y, ox: a0.x, oy: a0.y };
    const D = machineDims(g);
    const st1 = frontState(g, vw, vh);
    const st0 = playState(map, vw, vh, st1.D);
    // does this screen show all of the machine? (if not, the rest of its top comes from the view's own bake)
    const corners = [[0, 0], [g.W, 0], [0, g.L], [g.W, g.L]].map(([x, y]) => lane.laneToScreen(x, y, { x: 0, y: 0 }));
    const whole = corners.every((p) => p.x > -2 && p.x < vw + 2 && p.y > -2 && p.y < vh + 2);
    if (R.bakeTex) {
      R.bakeTex.dispose();
      R.bakeTex = null;
    }
    if (!whole) R.bakeTex = buildBake(g);
    // the depth range along every camera of the glide
    let lo = Infinity;
    let hi = -Infinity;
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const r = depthRange(between(st0, st1, t, {}), g, R.hoodY);
      lo = Math.min(lo, r.lo);
      hi = Math.max(hi, r.hi);
    }
    const near = Math.max(0.02 * st1.D, lo - 20);
    const far = hi + 20;
    // the play camera's picture matrix (b = 0, so w = 1): screen px = uPX . (p, 1), and the visibility map
    const M0 = clipMatrix({ ...st0, b: 0 }, vw, vh, near, far);
    const row = (r) => [M0[r], M0[4 + r], M0[8 + r], M0[12 + r]];
    const r0 = row(0);
    const r1 = row(1);
    const r2 = row(2);
    const r3 = row(3);
    const uPX = r0.map((v, i) => (vw / 2) * (v + r3[i]));
    const uPY = r1.map((v, i) => (vh / 2) * (r3[i] - v));
    const uSh = new Float32Array(16);
    const sh = [r0, r1, r2].map((rw) => rw.map((v, i) => 0.5 * v + 0.5 * r3[i]));
    for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) uSh[c * 4 + r] = sh[r][c];
    uSh[15] = 1;
    cam = { vw, vh, dpr, st0, st1, near, far, M0, uPX, uPY, uSh, g, D, map, whole };
    placeFront();
    R.depthDirty = true;
  }

  /** The front's elements on the screen at the end of the glide: the buttons, and where the paper comes out. */
  function placeFront() {
    if (!cam) return;
    const { vw, vh, st1, g, D } = cam;
    const W = g.W;
    const Y = g.L * K;
    const pd = FACE.panel.d * W;
    const P = (x, y, zf) => project(st1, vw, vh, [x * W, y, -zf * W], [0, 0]);
    const rect = (f, d) => {
      const a = P(f.x0, Y + pd + d * W, f.y0);
      const b = P(f.x1, Y + pd + d * W, f.y1);
      return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) };
    };
    cam.rects = { play: rect(FACE.play, FACE.play.d), leave: rect(FACE.leave, FACE.leave.d) };
    if (front.place) front.place(cam.rects);
    // the paper: the dispenser's slot at the end, and the floor in front of the machine
    const sp = FACE.slot;
    const sy = Y + pd + FACE.door.d * W + (FACE.bezel.d - FACE.door.d) * W;
    const mid = P(sp.x, sy, sp.y);
    const l = P(sp.x - sp.w / 2, sy, sp.y);
    const r = P(sp.x + sp.w / 2, sy, sp.y);
    const floor = project(st1, vw, vh, [W / 2, Y + 0.12 * W, -D.hc], [0, 0]);
    const strip = front.strip;
    if (strip && typeof strip.layout === 'function') {
      const half = Math.min(vw / 2, Math.max(150, (r[0] - l[0]) * 4.5));
      const x0 = Math.max(0, mid[0] - half);
      const y0 = Math.max(0, mid[1] - 12);
      strip.layout({
        vw, vh, dpr: cam.dpr,
        slot: { x: mid[0], y: mid[1], w: (r[0] - l[0]) * PAPER_SCALE },
        floorPx: floor[1], floor: 'carpet',
        box: { x: x0, y: y0, w: Math.min(vw - x0, 2 * half), h: vh - y0 },
      });
    }
  }

  // ---- drawing
  const cur = {};
  const tmp = new Float32Array(16);
  const pool = { fogR: [0, 1] };

  function drawMesh(prog, mesh, tex, extra = {}) {
    if (tex) kit.bindTexture(prog.u.uTex, 0, tex);
    if (prog.u.uOff) gl.uniform3f(prog.u.uOff, extra.off ? extra.off[0] : 0, extra.off ? extra.off[1] : 0, extra.off ? extra.off[2] : 0);
    mesh.draw();
  }

  function uploadDirty() {
    if (!R.textDirty) return;
    R.textDirty = false;
    const s = front.state || {};
    (skin ? skin.window : paintWindow)(R.cv.window, { headline: s.headline, sub: s.sub, receipt: s.receipt, note: s.note });
    uploadCanvas(R.tex.window, R.cv.window);
    (skin ? skin.plate : paintPlateTex)(R.cv.plate, s.count, s.tear);
    uploadCanvas(R.tex.plate, R.cv.plate);
  }

  function renderDepth() {
    if (!R.depthDirty || !cam) return;
    R.depthDirty = false;
    const p = R.progs.depth;
    R.vis.begin();
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.colorMask(false, false, false, false);
    p.use();
    gl.uniformMatrix4fv(p.u.uVP, false, cam.M0);
    R.mesh.relief.draw();
    R.mesh.face.draw();
    gl.colorMask(true, true, true, true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  function render() {
    if (!cam || lost || dead) return;
    uploadDirty();
    renderDepth();
    const { vw, vh, st0, st1, g, D } = cam;
    const t = glide;
    const e = t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
    const st = between(st0, st1, t, cur);
    clipMatrix(st, vw, vh, cam.near, cam.far, tmp);
    const B0 = [0, -Math.cos(st.beta), -Math.sin(st.beta)];
    const eye = [st.T[0] - B0[0] * st.D, st.T[1] - B0[1] * st.D, st.T[2] - B0[2] * st.D];
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, glc.width, glc.height);
    const fogC = skin ? skin.fog : FOG;
    gl.clearColor(fogC[0], fogC[1], fogC[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    const fog = st.b;
    const fogR = [st1.D * 1.7, st1.D * 1.7 + g.L * K * 0.9];
    const common = (p) => {
      p.use();
      gl.uniformMatrix4fv(p.u.uVP, false, tmp);
      gl.uniform3f(p.u.uEye, eye[0], eye[1], eye[2]);
      gl.uniform3f(p.u.uFwd, B0[0], B0[1], B0[2]);
      gl.uniform3f(p.u.uOff, 0, 0, 0);
      if (p.u.uFog) gl.uniform1f(p.u.uFog, fog);
      if (p.u.uFogC) gl.uniform3f(p.u.uFogC, fogC[0], fogC[1], fogC[2]);
      if (p.u.uFogR) gl.uniform2f(p.u.uFogR, fogR[0], fogR[1]);
    };
    const picUniforms = (p) => {
      kit.bindTexture(p.u.uPicA, 1, pics.a);
      kit.bindTexture(p.u.uPicB, 2, pics.b);
      kit.bindTexture(p.u.uBakeTex, 3, R.bakeTex || R.tex.blank);
      gl.uniform4fv(p.u.uPX, cam.uPX);
      gl.uniform4fv(p.u.uPY, cam.uPY);
      gl.uniform2f(p.u.uScr, vw, vh);
      gl.uniform2f(p.u.uLane, g.W, g.L);
      gl.uniform1f(p.u.uMix, mix);
      gl.uniform1f(p.u.uBake, R.bakeTex ? 1 : 0);
    };
    // the relief: the picture, seen through the play camera
    {
      const p = R.progs.relief;
      common(p);
      picUniforms(p);
      kit.bindTexture(p.u.uVis, 4, R.vis, gl.TEXTURE_2D);
      gl.uniformMatrix4fv(p.u.uSh, false, cam.uSh);
      gl.uniform3f(p.u.uView0, 0, SA, CA);
      gl.uniform3fv(p.u.uFb, (skin ? skin.fb.flat() : MAT_INFO.flatMap((m) => m.fb)).concat(new Array(24 - MAT_INFO.length * 3).fill(0)));
      gl.uniform1fv(p.u.uProj, MAT_INFO.map((m) => m.proj).concat(new Array(8 - MAT_INFO.length).fill(0)));
      gl.uniform1f(p.u.uVisOn, Math.min(1, Math.max(0, (e - 0.02) / 0.06)));
      gl.uniform1f(p.u.uExact, 1 - Math.min(1, e / 0.04));
      gl.uniform1f(p.u.uBias, 3.5 / (cam.far - cam.near));
      R.mesh.relief.draw();
    }
    // the floor
    {
      const p = R.progs.floor;
      common(p);
      picUniforms(p);
      kit.bindTexture(p.u.uTex, 0, R.tex.carpet);
      gl.uniform1f(p.u.uTile, R.floorTile);
      gl.uniform3f(p.u.uPool, R.pool[0], R.pool[1], R.pool[2]);
      gl.uniform1f(p.u.uFirst, 1 - Math.min(1, Math.max(0, e / 0.5)));
      gl.uniform1f(p.u.uMachineW, g.W);
      gl.uniform1f(p.u.uMachineL, g.L);
      R.mesh.floor.draw();
    }
    // painted things
    const p = R.progs.paint;
    common(p);
    gl.uniform3fv(p.u.uPal, (skin ? skin.pal : PAL).flat());
    gl.uniform1f(p.u.uAlpha, 1);
    gl.uniform1f(p.u.uLight, 1);
    kit.bindTexture(p.u.uTex, 0, R.tex.wall);
    R.mesh.wall.draw();
    kit.bindTexture(p.u.uTex, 0, R.tex.atlas);
    R.mesh.face.draw();
    // the words and the lamps are lit by themselves
    gl.uniform1f(p.u.uLight, 0);
    kit.bindTexture(p.u.uTex, 0, R.tex.window);
    R.mesh.window.draw();
    kit.bindTexture(p.u.uTex, 0, R.tex.plate);
    R.mesh.plate.draw();
    gl.uniform1f(p.u.uLight, 1);
    const locked = !!(front.state && front.state.locked);
    kit.bindTexture(p.u.uTex, 0, R.tex.leave[locked ? 1 : 0]);
    gl.uniform3f(p.u.uOff, 0, press.which === 'leave' ? 0.012 * -g.W * press.v : 0, 0);
    R.mesh.leave.draw();
    kit.bindTexture(p.u.uTex, 0, R.tex.play[locked ? 1 : 0]);
    gl.uniform3f(p.u.uOff, 0, press.which === 'play' ? 0.016 * -g.W * press.v : 0, 0);
    R.mesh.play.draw();
    gl.uniform3f(p.u.uOff, 0, 0, 0);
    // decals on the floor
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    if (!skin) {
      kit.bindTexture(p.u.uTex, 0, R.tex.worn);
      R.mesh.worn.draw();
    }
    kit.bindTexture(p.u.uTex, 0, R.tex.shadow);
    R.mesh.shadow.draw();
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    drawn++;
  }

  // ---- the loop: runs while the glide moves or something is changing, then stops
  function wake() {
    if (!raf && !dead) raf = requestAnimationFrame(loop);
  }

  function setGlide(t) {
    glide = Math.max(0, Math.min(1, t));
    mix = state === 'back' ? Math.min(1, Math.max(0, (1 - glide) / 0.4)) : 0;
    if (state === 'forward') mix = 0;
  }

  function loop(now) {
    raf = 0;
    if (dead || state === 'down') return;
    const dt = lastT ? Math.min(64, now - lastT) : 16;
    lastT = now;
    let moving = false;
    if (glide !== target) {
      const step = reduced() ? 1 : dt / GLIDE_MS;
      setGlide(target > glide ? Math.min(target, glide + step) : Math.max(target, glide - step));
      moving = true;
    }
    if (press.v !== press.to) {
      press.v = press.to > press.v ? Math.min(press.to, press.v + dt / 70) : Math.max(press.to, press.v - dt / 120);
      moving = true;
    }
    render();
    dirty = false;
    if (glide === target) {
      if (target === 1 && state === 'forward') {
        state = 'up';
        arrive();
      } else if (target === 0 && state === 'back') {
        finishDown();
        return;
      }
    }
    if (moving) wake();
    else lastT = 0;
  }

  function arrive() {
    if (arrivedFired) return;
    arrivedFired = true;
    placeFront();
    if (front.arm) front.arm(true);
    if (typeof scene.onArrive === 'function') scene.onArrive();
  }

  function finishDown() {
    state = 'down';
    glide = 0;
    target = 0;
    mix = 0;
    lastT = 0;
    glc.style.display = 'none';
    if (front.hide) front.hide();
  }

  function seekTo(t) {
    setGlide(t);
    target = glide;
    render();
  }

  // ---- the front's words follow the front model
  const unsub = front.onChange
    ? front.onChange(() => {
        R.textDirty = true;
        dirty = true;
        if (state !== 'down') wake();
      })
    : null;

  const scene = {
    onArrive: null,
    kind: 'gl',
    get busy() {
      return state !== 'down';
    },
    get state() {
      return state;
    },
    /** play.js draws the 2D canvas every frame unless the 3D has it covered; on the way back it draws once for the new game. */
    get wantsDraw() {
      return state === 'down' || pendingBack || redraw;
    },
    get glide() {
      return glide;
    },
    get frames() {
      return drawn;
    },
    get camera() {
      return cam;
    },
    seek: seekTo,

    /** Build the GL side ahead of time (play.js calls it once the game is under way), so the glide's first frame is not a hitch. */
    warm() {
      if (dead || kit) return;
      try {
        initGL();
        layout();
      } catch (err) {
        console.error('alley glide:', err);
        dead = true;
        if (typeof scene.onFail === 'function') scene.onFail(err);
      }
    },

    /** The game is over: take its last frame, draw it in 3D, glide down to the front. */
    show() {
      if (dead) return;
      if (state === 'up' || state === 'forward') return;
      try {
        if (!kit) initGL();
        pendingBack = false;
        if (state === 'back') {
          // already on its way up: turn round
          target = 1;
          state = 'forward';
          arrivedFired = false;
          wake();
          return;
        }
        layout();
        capture('a');
        capture('b');
        mix = 0;
        glide = 0;
        target = 1;
        arrivedFired = false;
        R.textDirty = true;
        state = 'forward';
        if (front.show) front.show();
        placeFront();
        render(); // the first frame is the picture, drawn before the canvas is shown
        glc.style.display = 'block';
        if (reduced()) {
          setGlide(1);
          state = 'up';
          render();
          arrive();
          return;
        }
        lastT = 0;
        wake();
      } catch (err) {
        console.error('alley glide:', err);
        dead = true;
        glc.style.display = 'none';
        state = 'down';
        if (typeof scene.onFail === 'function') scene.onFail(err);
      }
    },

    /** A new game: glide back up once play.js has drawn the new picture (`afterDraw`). */
    hide() {
      if (state === 'down' || dead) return;
      pendingBack = true;
      if (front.arm) front.arm(false);
    },

    /** play.js calls this after it has drawn the 2D canvas: if a glide back is waiting for the new picture, take it and go. */
    afterDraw() {
      if (redraw && state !== 'down' && !dead) {
        redraw = false;
        try {
          if (state !== 'back') capture('a');
          capture('b');
          dirty = true;
          wake();
        } catch (err) {
          console.error('alley glide:', err);
        }
      }
      if (!pendingBack || state === 'down' || dead) return;
      pendingBack = false;
      try {
        capture('b');
        mix = 0;
        state = 'back';
        target = 0;
        if (front.arm) front.arm(false);
        if (reduced()) {
          setGlide(0);
          mix = 1;
          render();
          finishDown();
          return;
        }
        lastT = 0;
        wake();
      } catch (err) {
        console.error('alley glide:', err);
        finishDown();
      }
    },

    /** The scene changed: the front is painted again in the new one, at once where it is showing. */
    reskin() {
      if (dead || lost || !kit || skin === (o.skin ? o.skin() : null)) return;
      for (const t of Object.values(R.tex).flat()) t.dispose();
      R.tex = {};
      if (R.vis && R.vis.dispose) R.vis.dispose();
      R.depthDirty = true;
      buildStatic();
      scene.relayout();
    },

    /** The screen changed size or turned: lay everything out again where it stands. */
    relayout() {
      if (state === 'down' || dead || !kit) return;
      layout();
      redraw = true; // the picture is taken again from the next 2D frame
      dirty = true;
      wake();
    },

    /** A push on the 3D button: it goes in and comes back. */
    press(which, down) {
      if (state === 'down') return;
      press = { which, v: press.which === which ? press.v : 0, to: down ? 1 : 0 };
      dirty = true;
      wake();
    },

    /** Something about the front changed (locked, words): draw once more. */
    refresh() {
      R.textDirty = true;
      dirty = true;
      if (state !== 'down') wake();
    },

    get glCanvas() {
      return glc;
    },

    dispose() {
      dead = true;
      cancelAnimationFrame(raf);
      raf = 0;
      if (unsub) unsub();
      if (kit) kit.dispose();
      kit = null;
      glc.remove();
    },
  };
  return scene;
}
