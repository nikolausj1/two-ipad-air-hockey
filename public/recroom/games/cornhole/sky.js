// Cornhole, the Cosmic scene's sky: what is past the edge of the carpet, seen through the glass floor
// (arcade.js) and over it. The same universe as the other Cosmic scenes: the nebula and the spiral
// are Pop-A-Shot's textures (games/hoops/cosmic.js, from Air Hockey's painters).
//
// The game's camera never moves in the room, so a sky at infinity is simply a picture fixed to the
// game's picture, and that is how it is placed: q = picture widths from the middle of the picture's top edge
// (x right, y up, so what shows has y < 0). Near and Far show very different slices of floor and sky; each gets a
// composition of its own (layout()).
//
// Cost: the two textures are made once. A frame is one quad with two reads of the nebula (its
// clouds are carried by a flow and cross-fade, nothing is worked out from noise), one small quad with two
// reads of the galaxy, a mesh of star quads and one quad for a shooting star. Only the part of the
// picture above the carpet's edge is drawn at all.
//
//   COSMIC_MOTION          how much the sky moves: the one number to dial (1 as shipped, 0 still, 2 double)
//   createSky(kit)         { layout(spec), flying(timeS), draw(viewProj, eye, timeS, still), dispose() }

import { makeCosmicTextures } from '../hoops/cosmic.js';
import { rng } from '../../gl/kit.js';

export const COSMIC_MOTION = 1;

const TAU = Math.PI * 2;
const FLOW_FOR = 9; // s a piece of cloud is carried before it has faded into the next reading
const FLOW_BY = 0.15; // how far, in picture widths (about 14 CSS px a second on an iPad)
const BREATH = 0.15, BREATH_S = 10; // the clouds' brightness, up and down, and one breath
const TURN_S = 50; // s a turn of the galaxy
const CORE_S = 7; // s from one glow of its core to the next
const TWINKLE = 0.2; // the share of the stars that twinkle
const SHOOT_EVERY = 6, SHOOT_FOR = 1.0; // the shooting stars: one in each `every`, at a random moment
const BIG_EVERY = 30, BIG_FOR = 2.4; // the big slow ones
const NSTARS = 1500;

// Every vertex shader places a point of the picture (q) on the far sky: out along the camera's own axes.
const HEAD = `#version 300 es
precision highp float;
precision highp int;
uniform mat4 uVP;
uniform vec3 uEye;
uniform vec3 uFw;     // the camera's forward (0, y, z)
uniform vec3 uMap;    // tan of the angle per picture width, tan at the picture's top edge, CSS px per picture width
vec4 far(vec2 q) {
  vec3 up = vec3(0.0, -uFw.z, uFw.y);
  return uVP * vec4(uEye + 20.0 * (uFw + vec3(1.0, 0.0, 0.0) * q.x * uMap.x + up * (uMap.y + q.y * uMap.x)), 1.0);
}
`;
const VS_NEB = `${HEAD}
layout(location=0) in vec3 aPos;
uniform float uLow;   // the lowest place that shows
out vec2 vQ;
void main() { vQ = vec2(aPos.x * 3.0, mix(uLow, 2.5, aPos.y * 0.5 + 0.5)); gl_Position = far(vQ); }`;
const FS_NEB = `#version 300 es
precision highp float;
uniform sampler2D uNeb;   // square roots of the light; alpha: starlight let through
uniform vec4 uFlow;       // where in the carry 0..1, how far, the breath's depth, the middle of the sky's y
uniform vec4 uWave;       // the swirls' phases, the breath's
uniform vec4 uCalm;       // the board's back edge: half width, y; how calm the sky is behind it; the sky's level
in vec2 vQ;
out vec4 o;
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec4 neb(vec2 q) { return texture(uNeb, vec2(0.6, 0.4) + mat2(0.955, 0.296, -0.296, 0.955) * q * 0.4); }
void main() {
  vec2 q = vec2(vQ.x, vQ.y - uFlow.w);
  // Smoke: three swirls carry the picture along. Before it is pulled out of shape it has faded into a second
  // reading that set off half a carry later; the two change over at a different moment in each part of the sky.
  vec4 w = cos(vec4(dot(q, vec2(6.1, 2.6)), dot(q, vec2(-3.0, 7.4)), dot(q, vec2(9.0, -10.5)), dot(q, vec2(2.4, 1.5))) + uWave);
  vec2 v = vec2(-0.39, 0.92) * w.x + vec2(-0.93, -0.36) * w.y + vec2(0.75, 0.67) * w.z * 0.5 + vec2(0.45, 0.12);
  float a = fract(uFlow.x + dot(q, vec2(0.8, 0.5))), b = fract(a + 0.5);
  vec4 t = mix(neb(q - v * uFlow.y * (b - 0.5)), neb(q - v * uFlow.y * (a - 0.5)), 1.0 - abs(2.0 * a - 1.0));
  vec3 c = t.rgb * (1.0 + uFlow.z * w.w);
  // calmer straight behind the board, so its outline and a bag coming down on it stay clear
  vec2 d = vec2(max(abs(vQ.x) - uCalm.x, 0.0), max(vQ.y - uCalm.y, 0.0));
  c *= uCalm.w * (1.0 - uCalm.z * exp(-dot(d, d) * 90.0));
  // a soft ceiling: the board is the brightest thing in the room
  float top = max(c.r, max(c.g, c.b));
  c *= 1.0 - 0.62 * max(top - 0.34, 0.0) / max(top, 0.01);
  o = vec4(c + vec3(0.012, 0.008, 0.03) + (ign(gl_FragCoord.xy) - 0.5) / 255.0, 1.0);
}`;
const VS_GAL = `${HEAD}
layout(location=0) in vec3 aPos;
uniform vec4 uAt;     // the middle, the radius, how flat it lies
uniform vec2 uTilt;
out vec2 vP;
void main() {
  vP = aPos.xy;
  vec2 p = aPos.xy * uAt.z * vec2(1.0, uAt.w);
  gl_Position = far(uAt.xy + vec2(uTilt.x * p.x - uTilt.y * p.y, uTilt.y * p.x + uTilt.x * p.y));
}`;
const FS_GAL = `#version 300 es
precision highp float;
uniform sampler2D uGal;
uniform vec4 uTurn;   // the angle, the inner part's lead 0..1, the core's glow -1..1, the level
in vec2 vP;
out vec4 o;
void main() {
  float r2 = dot(vP, vP), e = 1.0 - smoothstep(0.8, 0.97, r2);
  if (e <= 0.0) discard;
  // the inner part runs ahead: wound up a little, and faded into a second reading before it shows
  float k = max(1.0 - r2 * 1.8, 0.0), lead = 0.6 * k * k, f2 = fract(uTurn.y + 0.5);
  vec2 an = uTurn.x + lead * (vec2(uTurn.y, f2) - 0.5), c = cos(an), s = sin(an);
  vec3 t = mix(texture(uGal, 0.5 + 0.5 * vec2(c.y * vP.x - s.y * vP.y, s.y * vP.x + c.y * vP.y)).rgb,
    texture(uGal, 0.5 + 0.5 * vec2(c.x * vP.x - s.x * vP.y, s.x * vP.x + c.x * vP.y)).rgb, 1.0 - abs(2.0 * uTurn.y - 1.0));
  t = sqrt(t) * (1.0 + uTurn.z * (0.08 + 0.35 * exp(-r2 * 14.0))) + vec3(1.0, 0.8, 0.95) * exp(-r2 * 70.0) * (0.24 + 0.2 * uTurn.z);
  o = vec4(t * e * uTurn.w, 1.0);
}`;
const VS_STAR = `${HEAD}
layout(location=0) in vec3 aPos;  // the star's place, its brightness
layout(location=2) in vec2 aUV;   // the corner
layout(location=3) in vec4 aEx;   // tint, twinkle's pace (0: steady), its phase, spikes
uniform sampler2D uNeb;
uniform vec2 uTw;                 // time, how deep
out vec2 vC; out vec3 vCol; out float vSp;
void main() {
  float r = (aEx.w > 0.5 ? 9.0 : 1.5 + 1.3 * aPos.z) / uMap.z;
  float tw = 1.0;
  if (aEx.y > 0.0) { float q = 0.5 + 0.5 * sin(uTw.x * aEx.y + aEx.z); tw = mix(1.0, 0.12 + 1.75 * q * q, uTw.y); }
  vec3 c = aEx.x < 0.4 ? vec3(0.72, 0.83, 1.0) : aEx.x < 0.65 ? vec3(1.0) : aEx.x < 0.82 ? vec3(1.0, 0.88, 0.72) : vec3(1.0, 0.76, 0.92);
  vCol = c * tw * (0.16 + 0.84 * aPos.z);
  vC = aUV * (aEx.w > 0.5 ? 9.0 : 1.5 + 1.3 * aPos.z); vSp = aEx.w;
  gl_Position = far(aPos.xy + aUV * r);
}`;
const FS_STAR = `#version 300 es
precision highp float;
in vec2 vC; in vec3 vCol; in float vSp;
out vec4 o;
void main() {
  float s = exp(-dot(vC, vC) * (vSp > 0.5 ? 0.7 : 1.1));
  if (vSp > 0.5) {
    s += 0.55 * exp(-abs(vC.x) * 0.5 - vC.y * vC.y * 2.2) + 0.55 * exp(-abs(vC.y) * 0.5 - vC.x * vC.x * 2.2) + 0.14 * exp(-dot(vC, vC) / 14.0);
    s *= smoothstep(9.0, 6.0, max(abs(vC.x), abs(vC.y)));
  }
  o = vec4(vCol * s, 1.0);
}`;
const VS_SHOOT = `${HEAD}
layout(location=0) in vec3 aPos;
uniform vec4 uS;      // the head, the tail's vector
uniform vec3 uK;      // the tail's light, the head's, the width (CSS px)
out vec2 vL;          // CSS px along (0 the head, + down the tail) and across
out vec2 vQ;
void main() {
  float len = length(uS.zw) * uMap.z;
  vec2 d = uS.zw / max(length(uS.zw), 1e-6);
  vL = vec2(mix(-16.0, len + 4.0, aPos.x * 0.5 + 0.5), aPos.y * 16.0);
  vec2 q = uS.xy + (d * vL.x + vec2(-d.y, d.x) * vL.y) / uMap.z;
  vQ = q;
  gl_Position = far(q);
}`;
const FS_SHOOT = `#version 300 es
precision highp float;
uniform vec4 uS;
uniform vec3 uK;
uniform vec3 uMap;
uniform vec4 uCalm;
in vec2 vL; in vec2 vQ;
out vec4 o;
void main() {
  float len = length(uS.zw) * uMap.z;
  float l = clamp(vL.x / max(len, 1.0), 0.0, 1.0), k = 1.0 - l;
  float d = length(vec2(vL.x < 0.0 ? vL.x : max(vL.x - len, 0.0), vL.y)) / (uK.z * (0.35 + 0.65 * k));
  vec3 c = mix(vec3(0.45, 0.62, 1.0), vec3(0.9, 0.97, 1.0), k) * (exp(-d * d) + 0.2 * exp(-d * 0.8)) * k * uK.x;
  float h = dot(vL, vL) / (uK.z * uK.z);
  c += vec3(1.0, 0.97, 0.9) * (exp(-h / 3.0) + 0.35 * exp(-h / 22.0)) * uK.y;
  // out before it reaches the board's outline
  vec2 b = vec2(max(abs(vQ.x) - uCalm.x, 0.0), max(vQ.y - uCalm.y, 0.0));
  o = vec4(c * smoothstep(0.012, 0.05, length(b)) * (1.0 - smoothstep(12.0, 16.0, abs(vL.y))), 1.0);
}`;

const h1 = (n) => { const s = Math.sin(n * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };
const frac = (v) => v - Math.floor(v);
const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

function starMesh(kit) {
  const R = rng(20261224);
  const n = NSTARS;
  const position = new Float32Array(n * 12), uv = new Float32Array(n * 8), extra = new Float32Array(n * 16), index = new Uint32Array(n * 6);
  for (let i = 0; i < n; i++) {
    const x = (R() - 0.5) * 3.2, y = 0.8 - R() * 2.0;
    const big = i < 34; // a few with spikes, the rest from faint to clear
    const m = big ? 0.55 + 0.45 * R() : Math.pow(R(), 4);
    const pace = R() < TWINKLE ? 1.6 + 4.4 * R() : 0, ph = R() * TAU, tint = R();
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach((c, k) => {
      position.set([x, y, m], (i * 4 + k) * 3);
      uv.set(c, (i * 4 + k) * 2);
      extra.set([tint, pace, ph, big ? 1 : 0], (i * 4 + k) * 4);
    });
    index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3], i * 6);
  }
  return kit.mesh({ position, uv, extra, extraSize: 4, index });
}

export function createSky(kit) {
  const gl = kit.gl;
  const tex = makeCosmicTextures(kit);
  const quad = kit.mesh({ position: new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), index: new Uint16Array([0, 1, 2, 2, 1, 3]) });
  const stars = starMesh(kit);
  const pNeb = kit.program(VS_NEB, FS_NEB), pGal = kit.program(VS_GAL, FS_GAL), pStar = kit.program(VS_STAR, FS_STAR), pShoot = kit.program(VS_SHOOT, FS_SHOOT);
  const L = { fw: [0, 1, 0], map: [1, 0, 820], low: -1, half: 0.2, top: -0.3, gal: [-0.25, -0.15, 0.2, 0.6], tilt: -0.35 };
  const shoot = new Float32Array(4), shootK = new Float32Array(3);

  // One star at a time, each from its turn's number alone. It crosses the sky that shows above and
  // beside the board; the shader puts it out before it would reach the board's outline.
  function shooting(tm, m) {
    shootK.fill(0);
    if (m <= 0) return false;
    let k = Math.floor(tm / BIG_EVERY);
    let e = (tm - (k + 0.1 + 0.6 * h1(k + 0.17)) * BIG_EVERY) / m / BIG_FOR;
    const big = e >= 0 && e < 1;
    if (!big) {
      k = Math.floor(tm / SHOOT_EVERY);
      e = (tm - (k + 0.8 * h1(k + 0.41)) * SHOOT_EVERY) / m / SHOOT_FOR;
      if (e < 0 || e >= 1) return false;
    }
    const r = (j) => h1(k * 1.37 + j + (big ? 50.5 : 0));
    const len = (big ? 0.55 : 0.34) * (0.8 + 0.4 * r(2));
    const right = r(6) < 0.5 ? -1 : 1;
    // the middle of its path: over the board, or down the open sky beside it
    const deep = -L.top; // how much sky there is above the board
    const an = (0.1 + 0.55 * r(5)) * (deep > 0.25 ? 1 : 0.55);
    const cx = (r(3) - 0.5) * 0.7;
    const cy = -deep * (0.12 + 0.6 * r(4));
    const dx = Math.cos(an) * right, dy = -Math.sin(an);
    const go = Math.min(1, e / 0.68), s = (go - 0.5) * len;
    const tail = len * (big ? 0.5 : 0.62) * Math.min(1, go * 2.2) * (1 - 0.5 * smooth(0.66, 1, e));
    shoot[0] = cx + dx * s; shoot[1] = cy + dy * s;
    shoot[2] = -dx * tail; shoot[3] = -dy * tail;
    shootK[0] = smooth(0, 0.1, e) * (1 - smooth(0.64, 1, e)) * (big ? 1 : 0.85);
    shootK[1] = smooth(0, 0.08, e) * (1 - smooth(0.6, 0.75, e));
    shootK[2] = big ? 2.6 : 1.7;
    return true;
  }

  return {
    /**
     * Where the picture's own things are, in q. cam: camera.js's camera; low: the lowest place that
     * shows (the carpet's edge); half, top: the board's back edge.
     */
    layout(cam, low, half, top) {
      L.fw = cam.f;
      L.map = [cam.W / cam.F, cam.cy / cam.F, cam.W];
      L.low = low - 0.02;
      L.half = half;
      L.top = top;
      // the galaxy hangs to the left, clear of the board: high in the open sky when there is much of it above the board
      // (Far on two iPads, a phone), by the board's shoulder when there is little (Near)
      const deep = -top;
      if (deep > 0.4) L.gal = [-0.2, -deep * 0.48, 0.3, 0.62];
      else if (deep > 0.22) L.gal = [-0.27, -deep * 0.52, 0.2, 0.6];
      else L.gal = [-0.36, -Math.max(0.1, -low * 0.42), 0.2, 0.62];
    },
    /** Is a shooting star out at this moment? (Its flight wants more pictures a second than the clouds do.) */
    flying(timeS) { return shooting(timeS * COSMIC_MOTION, COSMIC_MOTION); },
    /** The sky, behind everything: no depth is read or written. */
    draw(viewProj, eye, timeS, still) {
      const m = still ? 0 : COSMIC_MOTION, t = still ? 40 : timeS, tm = t * m;
      const set = (p) => {
        p.use();
        gl.uniformMatrix4fv(p.u.uVP, false, viewProj);
        gl.uniform3f(p.u.uEye, eye[0], eye[1], eye[2]);
        gl.uniform3fv(p.u.uFw, L.fw);
        gl.uniform3fv(p.u.uMap, L.map);
      };
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      set(pNeb);
      kit.bindTexture(pNeb.u.uNeb, 0, tex.nebTex);
      gl.uniform1f(pNeb.u.uLow, L.low);
      gl.uniform4f(pNeb.u.uFlow, frac(tm / FLOW_FOR), m > 0 ? FLOW_BY : 0, Math.min(0.5, BREATH * m), L.top * 0.5);
      gl.uniform4f(pNeb.u.uWave, (tm * 0.11) % TAU, (tm * -0.083) % TAU, (tm * 0.137) % TAU, ((t * TAU) / BREATH_S) % TAU);
      gl.uniform4f(pNeb.u.uCalm, L.half, L.top, 0.45, 0.95);
      quad.draw();
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      set(pStar);
      gl.uniform2f(pStar.u.uTw, t % 7200, Math.min(1, m));
      stars.draw();
      set(pGal);
      kit.bindTexture(pGal.u.uGal, 0, tex.galTex);
      gl.uniform4fv(pGal.u.uAt, L.gal);
      gl.uniform2f(pGal.u.uTilt, Math.cos(L.tilt), Math.sin(L.tilt));
      gl.uniform4f(pGal.u.uTurn, (0.6 + (tm * TAU) / TURN_S) % TAU, m > 0 ? frac(tm / 12) : 0.5, Math.min(1, m) * Math.sin((t * TAU) / CORE_S), 0.82);
      quad.draw();
      if (shooting(tm, m)) {
        set(pShoot);
        gl.uniform4fv(pShoot.u.uS, shoot);
        gl.uniform3fv(pShoot.u.uK, shootK);
        gl.uniform4f(pShoot.u.uCalm, L.half, L.top, 0, 0);
        quad.draw();
      }
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.enable(gl.DEPTH_TEST);
    },
    dispose() {
      for (const x of [tex.nebTex, tex.galTex, quad, stars, pNeb, pGal, pStar, pShoot]) x.dispose();
    },
  };
}
