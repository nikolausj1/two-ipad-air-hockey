// Shuffleboard's Cosmic scene in the first-person view: what view3d.js draws in place of the Walnut Bar's
// room, table and lamps. Loaded only when the scene is Cosmic. A glass board over open space, lit by its own
// tubes, on a dark floor with a neon grid. The paint on the glass is the overhead view's (cosmic-table.js),
// the sky is the same sky (cosmic-sky.js), drawn first and seen through the glass and past the floor.
//
// Colours here are the screen's own (no light sums, no tone map): the scene is all lamps and dark glass.

import { COSMIC } from './theme.js';
import { createSky, skyMap } from './cosmic-sky.js';
import { createFx } from './cosmic-fx.js';
import { FX_RGB, GLASS, paintCap, paintLight, paintNeon, paintTag } from './cosmic-table.js';

const MAX_TRAIL = 8 * 25 * 6; // vertices: eight trails of twenty-five pieces
const f3 = (c) => `vec3(${c.map((v) => (v / 255).toFixed(4)).join(', ')})`;

const HEAD = `#version 300 es
precision highp float;
in vec3 vW;
in vec3 vN;
in vec3 vL;
in vec2 vUV;
uniform vec3 uEye;
uniform int uNPk;
uniform vec4 uPk[12];   // x, y, base z, radius
uniform vec2 uPkH[12];  // height, opacity
uniform int uSelf;
uniform vec4 uBoard;    // x0 y0 x1 y1
uniform float uGd;
uniform vec2 uWL;       // the lane's width and length
out vec4 o;
const vec3 CYAN = ${f3(COSMIC.cyan)};
const vec3 MAG = ${f3(COSMIC.mag)};
const vec3 VIO = ${f3(COSMIC.vio)};
// the tubes' colour round the table: magenta on one side, cyan on the other
vec3 side(float x) {
  float t = x / uWL.x;
  return t < 0.5 ? mix(MAG, VIO, smoothstep(0.2, 0.5, t)) : mix(VIO, CYAN, smoothstep(0.5, 0.8, t));
}
// how dark the pucks make the place they stand on
float foot(vec3 P) {
  float k = 1.0;
  for (int i = 0; i < 12; i++) {
    if (i >= uNPk) break;
    if (i == uSelf) continue;
    vec4 q = uPk[i];
    if (abs(q.z - P.z) > q.w) continue;
    float d = max(length(q.xy - P.xy) / q.w - 1.0, 0.0);
    k *= 1.0 - uPkH[i].y * 0.75 * exp(-d * 4.0);
  }
  return k;
}
`;

const FS_WORLD = `${HEAD}
uniform int uMode;   // 0 the glass, 1 the gutters, 2 the rail's top, 3 the glass's side, 4 the rail's walls, 5 the floor, 6 the tube's glow
uniform sampler2D uPaint;
uniform vec4 uZ;     // zone 2's line, the far foul line, the near one, the rail's width
uniform float uRh;
float lines(vec2 p, float w) { // a grid of lines w wide (in cells), even as it runs away
  vec2 fw = max(fwidth(p), 1e-5), d = abs(fract(p - 0.5) - 0.5);
  vec2 a = (1.0 - smoothstep(vec2(w), vec2(w) + fw * 1.4, d)) * min(vec2(1.0), (w * 2.0 + fw * 0.4) / fw);
  return max(a.x, a.y);
}
void main() {
  vec3 P = vW, N = normalize(vN), V = normalize(uEye - P);
  if (uMode == 0) {
    vec2 uv = (P.xy - uBoard.xy) / (uBoard.zw - uBoard.xy);
    float score = 1.0 - smoothstep(uZ.x, uZ.z, P.y);
    float a = mix(${GLASS.run.toFixed(3)}, ${GLASS.score.toFixed(3)}, score);
    vec3 c = ${f3(COSMIC.glass)} * a;
    // light from the rails' tubes along both sides, and round the two ends
    float dl = P.x - uBoard.x, dr = uBoard.z - P.x, w = uBoard.z - uBoard.x;
    c += MAG * (0.2 * exp(-dl / (0.05 * w)) + 0.05 * exp(-dl / (0.2 * w)));
    c += CYAN * (0.2 * exp(-dr / (0.05 * w)) + 0.05 * exp(-dr / (0.2 * w)));
    // the cut edge of the glass
    float e = min(min(dl, dr), min(P.y - uBoard.y, uBoard.w - P.y));
    float fw = max(fwidth(e), 0.4);
    vec4 t = texture(uPaint, uv);
    float ft = foot(P);
    a = 1.0 - (1.0 - a) * ft;
    c = c * ft * (1.0 - t.a) + t.rgb * t.a;
    a = 1.0 - (1.0 - a) * (1.0 - t.a);
    c += mix(side(P.x), vec3(1.0), 0.35) * (1.0 - smoothstep(1.2, 1.8 + fw, e));
    o = vec4(c, a);
    return;
  }
  if (uMode == 5) {
    vec2 q = max(max(-uZ.w - P.xy, P.xy - uWL - uZ.w), 0.0);
    float d = length(q);
    // open space under the table, and wherever the eye looks through the glass
    vec2 e = uEye.xy + (P.xy - uEye.xy) * (uEye.z / (uEye.z - P.z));
    if (d <= 0.0 || (e.x > 0.0 && e.x < uWL.x && e.y > 0.0 && e.y < uWL.y)) discard;
    float W = uWL.x;
    float g = lines(P.xy / (W * 0.42), 0.008), far = exp(-d / (W * 2.6));
    vec3 c = mix(VIO, side(P.x), 0.45) * g * (0.2 + 0.75 * far);
    c += side(P.x) * 0.16 * exp(-d / (W * 0.33)); // the tubes' light on it
    o = vec4(c, 0.42 + 0.3 * far);
    return;
  }
  if (uMode == 6) {
    float d = abs(max(max(-P.x, P.x - uWL.x), max(-P.y, P.y - uWL.y)) - uZ.w * 0.5) / uZ.w;
    o = vec4(side(P.x) * (0.55 * exp(-d * 3.4) + 0.16 * exp(-d * 1.3)) * (1.0 - smoothstep(1.6, 2.4, d)), 0.0);
    return;
  }
  vec3 c;
  if (uMode == 1) {
    vec2 b = max(max(uBoard.xy - P.xy, P.xy - uBoard.zw), 0.0);
    float db = length(b) / uBoard.x;
    float dr = min(min(P.x, uWL.x - P.x), min(P.y, uWL.y - P.y)) / uBoard.x;
    c = vec3(0.028, 0.02, 0.085);
    c += VIO * 0.4 * lines(vec2(P.x, P.y - uWL.y * 0.5) / (uBoard.x * 0.25), 0.03) * (0.35 + 0.65 * smoothstep(0.0, 0.3, db));
    c += side(P.x) * (0.4 * exp(-dr * 3.2) + 0.1 * exp(-dr * 1.2));
    c *= (0.45 + 0.55 * smoothstep(0.0, 0.25, db)) * foot(P);
  } else if (uMode == 2) {
    float d = max(max(-P.x, P.x - uWL.x), max(-P.y, P.y - uWL.y)) / uZ.w; // 0 inside, 1 outside
    float t = abs(d - 0.5), fw = max(fwidth(d), 0.004);
    c = vec3(0.04, 0.034, 0.09) + vec3(0.16, 0.14, 0.27) * (1.0 - abs(N.z)) + vec3(0.05, 0.05, 0.1) * pow(1.0 - max(dot(N, V), 0.0), 3.0);
    vec3 s = side(P.x);
    c += s * (0.5 * exp(-t * 9.0) + 0.25 * exp(-t * 3.0));
    c = mix(c, s, 1.0 - smoothstep(0.085, 0.085 + fw, t));
    c = mix(c, mix(s, vec3(1.0), 0.88), 1.0 - smoothstep(0.034, 0.034 + fw, t));
  } else if (uMode == 3) {
    if (dot(N, V) < 0.0) discard; // not from inside, through the glass
    c = vec3(0.03, 0.025, 0.09) + side(P.x) * (0.75 * exp(P.z / (uGd * 0.16)) + 0.12 * exp(P.z / uGd));
  } else {
    if (dot(N, V) < 0.0) discard;
    float down = uRh - P.z;
    c = vec3(0.022, 0.018, 0.055) + side(P.x) * (0.34 * exp(-down / (uGd * 0.8)) + 0.05 * exp(-down / (uGd * 6.0)));
  }
  o = vec4(c, 1.0);
}`;

const FS_PUCK = `${HEAD}
uniform sampler2D uCap;
uniform int uMat;   // 0 the body, 1 the cap
uniform int uSeat;
uniform float uDim;
uniform float uAlpha;
uniform float uMirror;
uniform float uCapR;
uniform float uPh;
void main() {
  vec3 N = normalize(vN), P = vW, E = uEye;
  float alpha = uAlpha;
  if (uMirror > 0.5) {
    // the puck's image in the glass, strongest where it stands
    vec2 q = uEye.xy + (vW.xy - uEye.xy) * (uEye.z / (uEye.z - vW.z));
    vec4 b = smoothstep(vec4(0.0), vec4(8.0), vec4(q - uBoard.xy, uBoard.zw - q));
    float fade = 1.0 - smoothstep(0.0, uPh * 0.95, -vW.z);
    alpha *= b.x * b.y * b.z * b.w * fade * 0.42;
    if (alpha < 0.002) discard;
    P = vec3(vW.xy, -vW.z); N = vec3(N.xy, -N.z); E = vec3(uEye.xy, -uEye.z);
  }
  vec3 V = normalize(E - P), R = reflect(-V, N);
  float NV = max(dot(N, V), 0.0);
  float rr = length(vL.xy) / uCapR * 0.815, h = vL.z / uPh;
  vec3 glow = uSeat == 0 ? CYAN : MAG;
  // the tubes along both rails, and a pale light overhead
  float l = smoothstep(0.1, 0.9, -N.x) , r = smoothstep(0.1, 0.9, N.x);
  vec3 lit = MAG * l * 0.5 + CYAN * r * 0.5 + vec3(0.8, 0.86, 1.0) * (0.3 + 0.7 * max(N.z, 0.0));
  float sp = pow(max(dot(R, normalize(vec3(-0.25, -0.45, 0.86))), 0.0), 60.0);
  vec3 c;
  if (uMat == 0) {
    float top = smoothstep(0.55, 0.9, h);
    float band = smoothstep(0.40, 0.43, h) * (1.0 - smoothstep(0.52, 0.56, h)) * step(0.9, rr); // the groove is lit
    if (uSeat == 0) {
      c = vec3(0.70, 0.88, 0.96) * lit * mix(0.62, 1.0, top) + vec3(0.6) * sp;
      c = mix(c, vec3(0.08, 0.36, 0.48), smoothstep(0.86, 0.835, rr) * step(0.9, h)); // the seam round the cap
      c = mix(c, mix(CYAN, vec3(1.0), 0.45), band);
    } else {
      c = vec3(0.10, 0.045, 0.17) * lit + vec3(0.3, 0.2, 0.4) * pow(1.0 - NV, 3.0) + vec3(0.35) * sp;
      float rim = smoothstep(0.855, 0.885, rr) * smoothstep(0.72, 0.86, h);
      c = mix(c, mix(MAG, vec3(1.0), 0.28 + 0.4 * exp(-pow((rr - 0.94) / 0.025, 2.0))), rim);
      c = mix(c, MAG, band);
    }
    if (h < 0.4) c += glow * 0.18 * (1.0 - h / 0.4);
  } else {
    vec3 t = texture(uCap, vL.xy / (2.0 * uCapR) + 0.5).rgb;
    c = t * (0.86 + 0.2 * max(N.z, 0.0)) + (MAG * l + CYAN * r) * 0.12 + vec3(1.0) * sp * (uSeat == 0 ? 0.5 : 0.28);
  }
  c *= uDim * mix(0.8, 1.0, smoothstep(-uGd, 0.0, P.z));
  o = vec4(min(c, vec3(1.0)) * alpha, alpha);
}`;

const FS_TRAIL = `#version 300 es
precision mediump float;
in vec3 vN;
in vec2 vUV; // across -1..1, age 0..1
out vec4 o;
void main() {
  float f = (1.0 - vUV.y) * (1.0 - vUV.y);
  o = vec4(vN * f * (0.4 * exp(-vUV.x * vUV.x * 14.0) + 0.24 * exp(-vUV.x * vUV.x * 3.0)) * smoothstep(1.0, 0.8, abs(vUV.x)), 0.0);
}`;

const canvasOf = (w, h) => {
  const c = document.createElement('canvas');
  c.width = Math.ceil(w);
  c.height = Math.ceil(h);
  return c;
};

/**
 * Build the scene's GL things on view3d.js's kit. `VS` is its vertex shader, `quadMesh` its mesh maker,
 * `ring(o0, z0, o1, z1)` the quads of a ring round the lane.
 */
export function createCosmic3d({ kit, g, sz, VS, quadMesh, ring }) {
  const gl = kit.gl;
  const world = kit.program(VS, FS_WORLD);
  const puck = kit.program(VS, FS_PUCK);
  const trail = kit.program(VS, FS_TRAIL);
  const sky = createSky(kit);
  const fx = createFx();
  let sm = null;

  // the paint on the glass, with more px across than along: the table is long and seen from its end
  const bw = g.x1 - g.x0;
  const bh = g.y1 - g.y0;
  const cv = canvasOf(1024, Math.min(3584, Math.max(1024, bh * 0.8)));
  const c = cv.getContext('2d');
  c.scale(cv.width / bw, cv.height / bh);
  c.translate(-g.x0, -g.y0);
  paintNeon(c, g);
  const paint = kit.texture(cv, { mipmap: true, aniso: 16 });
  cv.width = cv.height = 0;

  const capTex = [0, 1].map((seat) => {
    const S = 256;
    const k = canvasOf(S, S);
    const x = k.getContext('2d');
    x.translate(S / 2, S / 2);
    x.fillStyle = seat === 0 ? '#8fd6ec' : '#0a0316';
    x.fillRect(-S / 2, -S / 2, S, S);
    paintCap(x, S * 0.492, seat);
    return kit.texture(k, { mipmap: true, aniso: 4 });
  });
  const lights = new Map();
  function light(kind, i) {
    const key = kind + i;
    let t = lights.get(key);
    if (!t) { t = kit.texture(paintLight(kind, FX_RGB[i]), { mipmap: true }); lights.set(key, t); }
    return t;
  }
  const rw = sz.railW;
  const halo = quadMesh(kit, ring(-rw * 1.9, sz.railH + 0.5, rw * 2.9, sz.railH + 0.5));
  const strip = kit.mesh({ position: new Float32Array(MAX_TRAIL * 3), normal: new Float32Array(MAX_TRAIL * 3), uv: new Float32Array(MAX_TRAIL * 2), dynamic: true });
  const sp = new Float32Array(MAX_TRAIL * 3);
  const sn = new Float32Array(MAX_TRAIL * 3);
  const su = new Float32Array(MAX_TRAIL * 2);

  return {
    world,
    puck,
    capTex,
    light,
    fx,

    tag(value) {
      const k = canvasOf(180, 160);
      const x = k.getContext('2d');
      x.translate(90, 80);
      paintTag(x, value, 168, 148);
      return kit.texture(k, { mipmap: true });
    },

    /** The sky over the whole picture, then the floor, the rails, the gutters and the glass. `common(program)` sets the shared uniforms. */
    room({ lane, cfg, w, h, solo, meshes, common, ident }) {
      sm = skyMap(lane, cfg, w, h, gl.drawingBufferWidth / w, solo, sm);
      sky.draw(sm.map, sm.view);
      world.use();
      common(world);
      const u = world.u;
      gl.uniformMatrix4fv(u.uModel, false, ident);
      gl.uniform2f(u.uWL, g.W, g.L);
      gl.uniform4f(u.uZ, g.zone2Y, g.farFoulY, g.nearFoulY, rw);
      gl.uniform1f(u.uRh, sz.railH);
      kit.bindTexture(u.uPaint, 1, paint);
      const mode = (m, mesh) => { gl.uniform1i(u.uMode, m); mesh.draw(); };
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      mode(5, meshes.floor);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      mode(1, meshes.felt);
      mode(2, meshes.railTop);
      mode(3, meshes.boardWall);
      mode(4, meshes.railWall);
      gl.enable(gl.BLEND);
      gl.depthMask(false); // as in Classic: the pucks' reflections show through the glass
      mode(0, meshes.board);
      gl.disable(gl.DEPTH_TEST);
      gl.blendFunc(gl.ONE, gl.ONE);
      mode(6, halo);
      gl.enable(gl.DEPTH_TEST);
    },

    /** The trails, laid on the glass (additive blending is on, depth writing off). */
    trails(nowMs, VP, ident) {
      let n = 0;
      fx.trails(nowMs, (pts, count, seat) => {
        const rgb = FX_RGB[seat];
        for (let i = 0; i + 1 < count && n + 6 <= MAX_TRAIL; i++) {
          const a = i * 3;
          const dx = pts[a] - pts[a + 3];
          const dy = pts[a + 1] - pts[a + 4];
          const d = Math.hypot(dx, dy) || 1;
          const wd = (age) => g.r * (0.35 + 0.65 * (1 - age));
          const v = (k, s) => {
            const q = wd(pts[k + 2]) * s;
            sp.set([pts[k] - (dy / d) * q, pts[k + 1] + (dx / d) * q, 0.4], n * 3);
            sn.set([rgb[0] / 255, rgb[1] / 255, rgb[2] / 255], n * 3);
            su.set([s, pts[k + 2]], n * 2);
            n++;
          };
          v(a, -1); v(a, 1); v(a + 3, 1); v(a, -1); v(a + 3, 1); v(a + 3, -1);
        }
      });
      if (!n) return;
      strip.update('position', sp, n);
      strip.update('normal', sn, n);
      strip.update('uv', su, n);
      trail.use();
      gl.uniformMatrix4fv(trail.u.uVP, false, VP);
      gl.uniformMatrix4fv(trail.u.uModel, false, ident);
      strip.draw(gl.TRIANGLES, n);
    },
  };
}
