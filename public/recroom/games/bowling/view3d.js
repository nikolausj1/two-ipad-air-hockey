// Bowling in true 3D, first person, in hand-written WebGL2. See docs/rec-room/CONTRACT-bowling3d.md
// section 3.
//
//   const v = createView3d({ canvas, geo, tuning });
//   v.resize(cssW, cssH, dpr);  v.draw(frame);  v.screenToLane(sx, sy, out);  v.dispose();
//
// One camera behind the foul line (camera3d.js) looks down a real lane: boards of maple and pine
// baked on the GPU, an oiled front that mirrors the pins, the balls and the far wall's lights, gutters
// that are real channels, a pit, kickbacks, the masking unit with its scoreboard. The pins are lathes
// of the regulation outline posed by the sim's quaternions; the balls are spheres that roll with
// theirs. One soft shadow map from a lamp over the far end, a dark patch under every pin and ball,
// pins shading each other. It redraws only when something it shows has changed.

import { createKit, mat4, planeGeometry } from '../../gl/kit.js';
import { createLane } from '../../lane.js';
import { createScorer } from './scorer.js';
import { PIN, BALL } from './sim.js';
import * as TUN from './tuning.js';
import { cyclePlan } from './cycle.js';
import {
  VIEW3D, worldSizes, pictureOf, makeCamera3d, project, pictureToLane, pictureMatrix3d, screenMatrix, mul4,
} from './camera3d.js';
import {
  MAX_CAP, SCENE, WORLD_VS, WORLD_FS, PIN_VS, PIN_FS, BALL_FS, DEPTH_VS, DEPTH_FS, DECAL_VS, DECAL_FS,
  GLOW_VS, GLOW_FS, FULL_VS, FULL_FS, WOOD_FS,
} from './scene3d.js';
import {
  LOOK, lin, extent, buildWorld, buildLaneTop, buildBar, buildTable, buildGutterLights, paintWall, paintCushion,
  paintNumbers, paintGlow, paintRing, paintChevron, woodParams, ballColors,
} from './lane3d.js';
import { pinGeometry, sphereGeometry, poseMatrix, quatMul, quatAxis, quatNorm, pinAxis } from './pinmesh3d.js';

const TAU = Math.PI * 2;
const SHADOW_SIZE = 2048;
const HOME_MS = 320; // a ball let go of goes back to its place on the rack
const HALO_MS = 33;
const GUTTER_LIGHTS = 22;
const SCORE_W = 2048; // the scoreboard's texture
let SCORE_H = 704; // a tall board on two iPads, a wide strip on one (where the picture has little room above the pins)
const SCORE_FPS_MS = 66;
const CALL_ASPECT = 0.5;
const SEAM_INK = '#1a0f08';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
const ease = (t) => {
  const u = clamp(t, 0, 1);
  return u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u);
};

// A ball at rest shows its weight toward the camera and its holes away: the turn that takes its +z
// (the holes) to (0, -0.5, -0.866) and its -z (the weight) to (0, 0.5, 0.866).
const REST_Q = [0.2588190451, 0.9659258263, 0, 0];
// A ball held up shows its finger holes to the bowler: the pole with the holes turns toward the eye.
const HAND_Q = [0.9486832981, -0.3162277660, 0, 0];

/**
 * @param {{canvas: HTMLCanvasElement, geo: object, tuning: object, scorer?: object}} opts
 */
export function createView3d(opts) {
  const canvas = opts.canvas;
  let g = opts.geo;
  let tn = opts.tuning || {};
  const givenScorer = opts.scorer || null;
  const scorer = givenScorer || createScorer();
  let look = clamp(Math.round(tn.look || 0), 0, 2);
  let sz = worldSizes(g);
  let cssW = canvas.clientWidth || 820;
  let cssH = canvas.clientHeight || 1180;
  let dpr = 1;
  let mode = 'solo';
  let angle = 0;
  let pic = pictureOf(g, 'solo', cssW, cssH);
  const cam = makeCamera3d(g, pic);
  const lane = createLane({ W: pic.W, H: pic.L / 2, G: 0 });
  lane.setView('solo', cssW, cssH);
  let lost = false;
  let res = null;
  let dirty = true;
  let lastSig = 0;
  let draws = 0;
  let lastBuildMs = 0;
  const tmpP = { u: 0, v: 0, d: 0 };
  const tmpL = { x: 0, y: 0 };
  const tmpQ = { x: 0, y: 0, ok: false };

  const kit = createKit(canvas, {
    onLost() {
      lost = true;
      res = null;
    },
    onRestored() {
      lost = false;
      build();
      dirty = true;
    },
  });
  const gl = kit.gl;

  // ------------------------------------------------------------------ matrices and scratch
  const PM = new Float32Array(16);
  const SM = new Float32Array(16);
  const VP = new Float32Array(16);
  const LV = new Float32Array(16);
  const LP = new Float32Array(16);
  const LVP = new Float32Array(16);
  const IDENT = mat4.identity(new Float32Array(16));
  const MD = new Float32Array(16);
  const MD2 = new Float32Array(16);
  const pinM = new Float32Array(10 * 16);
  const pinDim = new Float32Array(10);
  const pinId = new Float32Array(10);
  const pinOn = new Uint8Array(10);
  const ballM = new Float32Array(8 * 16);
  const ballInfo = []; // { ci, num, holes, mirror, r }
  for (let i = 0; i < 8; i++) ballInfo.push({ ci: 0, num: 1, holes: 1, mirror: 0, r: 1 });
  let nBalls = 0;
  const capA = new Float32Array(MAX_CAP * 4);
  const capB = new Float32Array(MAX_CAP * 4);
  let nCap = 0;
  const ax3 = [0, 0, 0];
  const qTmp = [1, 0, 0, 0];
  const qTmp2 = [1, 0, 0, 0];
  const eye = new Float32Array(3);
  const glowVal = new Float32Array(GUTTER_LIGHTS * 2 * 4 * 4);

  // the cycle's state (what computeCycle gives)
  const cs = { on: false, rack: false, t: 0, p: null, barVis: false, barY: 0, barH: 0, z: 1, hold: false, tableA: 0 };

  // balls on the rack, in the hand, on their way home
  const rackY = new Float32Array(6).fill(NaN);
  const rackQ = [];
  for (let i = 0; i < 6; i++) rackQ.push([REST_Q[0], REST_Q[1], REST_Q[2], REST_Q[3]]);
  const homing = new Array(6).fill(null);
  let handBall = null; // the last drawn position of a ball in a hand
  let handBallFrame = -9;
  let frameNo = 0;
  let rackNow = 0;
  let retQ = [REST_Q[0], REST_Q[1], REST_Q[2], REST_Q[3]];
  let retLast = null;

  // ------------------------------------------------------------------ resources

  function disposeRes() {
    if (!res) return;
    const kill = (o) => o && o.dispose && o.dispose();
    for (const k of Object.keys(res)) {
      const v = res[k];
      if (v && typeof v.dispose === 'function') kill(v);
    }
    if (res.panelTex) gl.deleteTexture(res.panelTex);
    if (res.overlay) gl.deleteTexture(res.overlay);
    res = null;
  }

  function uniformsOf(p, names) {
    return names.map((n) => p.u[n]);
  }

  function build() {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    disposeRes();
    sz = worldSizes(g);
    const th = LOOK[look];
    const sc = SCENE[look];
    const r = {};
    r.world = kit.program(WORLD_VS, WORLD_FS);
    r.pin = kit.program(PIN_VS, PIN_FS);
    r.ball = kit.program(PIN_VS, BALL_FS);
    r.depth = kit.program(DEPTH_VS, DEPTH_FS);
    r.decal = kit.program(DECAL_VS, DECAL_FS);
    r.glow = kit.program(GLOW_VS, GLOW_FS);
    r.full = kit.program(FULL_VS, FULL_FS);
    r.shadow = kit.shadowTarget(SHADOW_SIZE);
    // meshes that do not depend on the look
    const pg = pinGeometry(g.pinH3 || g.ph, 44);
    r.pinMesh = kit.mesh({ position: pg.position, normal: pg.normal, uv: pg.uv, index: pg.index });
    const sg = sphereGeometry(g.r, 56, 30);
    r.ballMesh = kit.mesh({ position: sg.position, normal: sg.normal, uv: sg.uv, index: sg.index });
    const ug = planeGeometry(1, 1, 1, 1);
    r.unit = kit.mesh({ position: ug.position, normal: ug.normal, uv: ug.uv, index: ug.index });
    const bar = buildBar(g, sz, look);
    r.barMesh = kit.mesh({ position: bar.position, normal: bar.normal, uv: bar.uv, extra: bar.extra, extraSize: 4, index: bar.index });
    const tab = buildTable(g, sz, look);
    r.tableMesh = kit.mesh({ position: tab.position, normal: tab.normal, uv: tab.uv, extra: tab.extra, extraSize: 4, index: tab.index });
    const lt = buildLaneTop(g);
    r.laneMesh = kit.mesh({ position: lt.position, normal: lt.normal, uv: lt.uv, extra: lt.extra, extraSize: 4, index: lt.index });
    if (look === 2) {
      const gl2 = buildGutterLights(g, GUTTER_LIGHTS);
      r.glowMesh = kit.mesh({ position: gl2.position, normal: gl2.normal, uv: gl2.uv, extra: gl2.extra, extraSize: 4, index: gl2.index, dynamic: ['extra'] });
      r.glowN = GUTTER_LIGHTS * 2 * 4;
    }
    res = r;
    buildScene();
    // textures
    const wp = woodParams(look);
    const laneLen = g.foulY - g.deckY0;
    const bakeWood = (w, h, mode2, size, boards, plank, repeat) =>
      kit.bake(WOOD_FS, w, h, { mipmap: true, repeat, aniso: 8 }, (p) => {
        const U = p.u;
        const set3 = (n, c) => gl.uniform3f(U[n], c[0], c[1], c[2]);
        gl.uniform1i(U.uMode, mode2);
        set3('uBase', wp.maple[0]);
        set3('uDark', wp.maple[1]);
        set3('uLight', wp.maple[2]);
        set3('uBase2', mode2 === 0 ? wp.pine[0] : wp.pine[0]);
        set3('uDark2', wp.pine[1]);
        set3('uLight2', wp.pine[2]);
        if (mode2 === 1) {
          set3('uBase', wp.pine[0]);
          set3('uDark', wp.pine[1]);
          set3('uLight', wp.pine[2]);
        }
        set3('uInk', wp.ink);
        gl.uniform1f(U.uBoards, boards);
        gl.uniform2f(U.uSize, size[0], size[1]);
        gl.uniform1f(U.uPlank, plank);
        gl.uniform1f(U.uFibre, wp.wood.fibre + 0.12);
        gl.uniform1f(U.uRing, wp.wood.ring + 0.05);
        gl.uniform1f(U.uKnot, wp.wood.knot);
        gl.uniform1f(U.uSeed, look * 3.7 + 1.3);
        gl.uniform2f(U.uPineV, 0.24, 0.8);
        const dotsD = g.foulY - g.dotsY;
        const arrowsD = g.foulY - g.arrowsY;
        gl.uniform4f(U.uMarks, dotsD, arrowsD, 0.075 * (g.foulY - g.headY) / 3, 0.07 * (g.foulY - g.headY));
        gl.uniform1f(U.uGlowInk, look === 2 ? 1 : 0);
      });
    r.laneTex = bakeWood(1024, 4096, 0, [g.lw, laneLen], 39, 650, false);
    const tileW = (16 * g.lw) / 39;
    r.floorTex = bakeWood(1024, 1024, 1, [tileW, 480], 16, 230, true);
    r.floorK = [1 / tileW, 1 / 480];
    r.cushTex = kit.texture(paintCushion(look), { mipmap: true, repeat: true, srgb: true });
    r.numTex = kit.texture(paintNumbers(), { mipmap: true });
    r.glowTex = kit.texture(paintGlow(), { mipmap: true });
    r.ringTex = kit.texture(paintRing(), { mipmap: true });
    r.chevTex = kit.texture(paintChevron(), { mipmap: true });
    // the scoreboard texture (a plain GL texture we refill)
    r.panelTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, r.panelTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(16));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    r.panelCv = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    if (r.panelCv) {
      r.panelCv.width = SCORE_W;
      r.panelCv.height = SCORE_H;
    }
    r.panelKey = '';
    r.panelAt = -1e9;
    void th;
    void sc;
    lastBuildMs = (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
  }

  /** What depends on the camera: the wall's painting and the world mesh (the scoreboard hangs from the camera). */
  function buildScene() {
    if (!res) return;
    const r = res;
    if (r.worldMesh) r.worldMesh.dispose();
    if (r.wallTex) r.wallTex.dispose();
    const { XL, XR } = extent(g);
    // the scoreboard: flat on the wall, as wide as the picture allows and as tall as fits between the
    // top of the picture and the back row's pin tops (found by projecting, so it is the same on both iPads)
    const wallY = g.maskY + 3;
    const vOf = (z) => project(cam, g.cx, wallY, z, tmpP).v;
    const backTop = project(cam, g.cx, g.pins[g.pins.length - 1].y, g.ph, tmpP).v;
    const vBottomWant = backTop - 0.012 * pic.L;
    let zLo = 0;
    let zHi = sz.wallTop;
    for (let it = 0; it < 40; it++) {
      const zm = (zLo + zHi) / 2;
      if (vOf(zm) > vBottomWant) zLo = zm;
      else zHi = zm;
    }
    const z0 = zLo;
    const wantH = pic.solo ? 384 : 704;
    if (wantH !== SCORE_H) {
      SCORE_H = wantH;
      if (r.panelCv) r.panelCv.height = wantH;
    }
    let wP = Math.min(0.97 * (XR - XL), (0.96 * pic.W * project(cam, g.cx, wallY, z0, tmpP).d) / cam.F);
    let hP = (wP * SCORE_H) / SCORE_W;
    for (let it = 0; it < 30 && vOf(z0 + hP) < 0.01 * pic.L; it++) {
      wP *= 0.95;
      hP = (wP * SCORE_H) / SCORE_W;
    }
    const panel = {
      cx: g.cx,
      cy: wallY,
      cz: z0 + hP / 2,
      w: wP,
      h: hP,
      right: [1, 0, 0],
      up: [0, 0, 1],
      n: [0, -1, 0],
    };
    r.panel = panel;
    const wd = buildWorld(g, sz, look, panel);
    r.worldMesh = kit.mesh({ position: wd.position, normal: wd.normal, uv: wd.uv, extra: wd.extra, extraSize: 4, index: wd.index });
    const wall = paintWall(g, sz, look, panel);
    r.wallTex = kit.texture(wall, { mipmap: true, srgb: true, aniso: 4 });
    r.panelKey = '';
  }

  // ------------------------------------------------------------------ the scoreboard

  function paintPanel(frame, nowMs) {
    const r = res;
    if (!r.panelCv) return;
    const m = frame.scorer;
    const key = m ? `${m.look}|${m.frames}|${m.players}|${m.turn}|${m.frame}|${m.ball}|${m.scores[0]}|${m.scores[1]}|${m.sheets.length}|${m.call ? m.call.kind : ''}|${sheetKey(m)}` : 'none';
    const anim = look > 0 ? Math.floor(nowMs / SCORE_FPS_MS) : 0;
    if (key === r.panelKey && anim === r.panelAnim) return;
    r.panelKey = key;
    r.panelAnim = anim;
    const c = r.panelCv.getContext('2d');
    const th = LOOK[look];
    const M = th.mask;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, SCORE_W, SCORE_H);
    // the bezel
    const pad = 26;
    c.fillStyle = M.bezel;
    c.fillRect(0, 0, SCORE_W, SCORE_H);
    c.fillStyle = look === 2 ? M.accent : M.trim;
    c.fillRect(6, 6, SCORE_W - 12, 6);
    c.fillRect(6, SCORE_H - 12, SCORE_W - 12, 6);
    const k = (SCORE_W - pad * 2) / g.W;
    const hh = (SCORE_H - pad * 2) / k;
    c.save();
    c.translate(pad, pad);
    c.scale(k, k);
    c.fillStyle = M.body;
    c.fillRect(0, 0, g.W, hh);
    if (m) {
      c.save();
      scorer.draw(c, { x: 0, y: 0, w: g.W, h: hh }, m);
      c.restore();
    }
    c.restore();
    gl.bindTexture(gl.TEXTURE_2D, r.panelTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, r.panelCv);
  }

  function sheetKey(m) {
    let s = '';
    for (let i = 0; i < m.sheets.length; i++) {
      const sh = m.sheets[i];
      for (let j = 0; j < sh.length; j++) s += `${sh[j].marks.join('')}${sh[j].cum == null ? '' : sh[j].cum},`;
      s += ';';
    }
    return s;
  }

  // ------------------------------------------------------------------ the pinsetter's cycle

  function computeCycle(cyc) {
    if (!cyc || !cyc.plan) {
      cs.on = false;
      return;
    }
    const p = cyc.plan;
    const t = cyc.t;
    if (!(t >= 0) || t > p.total + 40) {
      cs.on = false;
      return;
    }
    cs.on = true;
    cs.t = t;
    cs.p = p;
    cs.rack = p.kind === 'rack';
    const endY = g.deckY0 - 0.3 * g.pr;
    let y = g.sweepY;
    let hgt = 0;
    let vis = true;
    if (t < p.guardAt) vis = false;
    else if (t < p.liftAt) hgt = 1 - ease((t - p.guardAt) / (p.liftAt - p.guardAt));
    else if (t < p.backAt) y = g.sweepY;
    else if (t < p.clearAt) y = lerp(g.sweepY, endY, ease((t - p.backAt) / (p.clearAt - p.backAt)));
    else if (t < p.fwdAt) y = endY;
    else if (t < p.setAt) y = lerp(endY, g.sweepY, ease((t - p.fwdAt) / (p.setAt - p.fwdAt)));
    else if (t < p.upAt) y = g.sweepY;
    else {
      hgt = ease((t - p.upAt) / (p.total - p.upAt));
      if (t >= p.total) vis = false;
    }
    cs.barVis = vis;
    cs.barY = y;
    cs.barH = hgt;
    let z = 1;
    let hold = false;
    if (!cs.rack) {
      const mid = (p.liftAt + p.liftedAt) / 2;
      if (t < p.liftAt) z = 1;
      else if (t < mid) z = 1 - ease((t - p.liftAt) / (mid - p.liftAt));
      else if (t < p.liftedAt) {
        z = ease((t - mid) / (p.liftedAt - mid));
        hold = true;
      } else if (t < p.setAt) {
        z = 1;
        hold = true;
      } else if (t < p.downAt) {
        z = 1 - ease((t - p.setAt) / (p.downAt - p.setAt));
        hold = true;
      } else if (t < p.upAt) z = ease((t - p.downAt) / (p.upAt - p.downAt));
      else z = 1;
    } else if (t < p.setAt) z = 1;
    else if (t < p.downAt) {
      z = 1 - ease((t - p.setAt) / (p.downAt - p.setAt));
      hold = true;
    } else if (t < p.upAt) z = ease((t - p.downAt) / (p.upAt - p.downAt));
    cs.z = z;
    cs.hold = hold;
    cs.tableA = hold ? 1 : 1 - smooth(0.6, 1, z);
  }

  // ------------------------------------------------------------------ what is drawn this frame

  /** The pins, as model matrices, in the cycle's state. */
  function gatherPins(frame) {
    const pins = frame.pins || [];
    const t = cs.on ? cs.t : 0;
    const p = cs.on ? cs.p : null;
    const showVirtual = cs.on && cs.rack && t >= p.setAt && t < p.downAt + 60;
    pinOn.fill(0);
    nCap = 0;
    const ph = g.ph;
    let k = 0;
    const addCap = (x, y, z, rr, axx, axy, axz, w) => {
      if (nCap >= MAX_CAP) return;
      const o = nCap * 4;
      capA[o] = x + axx * ph * 0.06;
      capA[o + 1] = y + axy * ph * 0.06;
      capA[o + 2] = z + axz * ph * 0.06;
      capA[o + 3] = rr;
      capB[o] = x + axx * ph * 0.62;
      capB[o + 1] = y + axy * ph * 0.62;
      capB[o + 2] = z + axz * ph * 0.62;
      capB[o + 3] = w;
      nCap++;
    };
    for (let i = 0; i < pins.length && k < 10; i++) {
      const pin = pins[i];
      if (pin.st === PIN.GONE) continue;
      if (showVirtual) continue;
      let x = pin.x;
      let y = pin.y;
      let z = pin.z || 0;
      const qw = pin.qw === undefined ? 1 : pin.qw;
      const qx = pin.qx || 0;
      const qy = pin.qy || 0;
      const qz = pin.qz || 0;
      pinAxis(pin, ax3);
      const flat = pin.st === PIN.DOWN || ax3[2] < 0.7;
      let dim = 0;
      let lift = 0;
      if (cs.on) {
        if (cs.rack && t >= p.clearAt && t < p.downAt + 60) continue; // swept away
        const held = !cs.rack && pin.st === PIN.UP && cs.hold;
        if (held) lift = cs.z * sz.tableH;
        else if (cs.barVis && t >= p.backAt && t < p.clearAt) {
          if (!cs.rack && flat && t >= p.clearAt) continue;
          // dead wood in the bar's way is carried to the pit ahead of it
          const barFar = cs.barY - 0.07 * ph;
          const yMax = Math.max(y, y + ax3[1] * ph) + 0.9 * g.pr;
          const dy = Math.min(0, barFar - yMax);
          if (dy < 0) {
            y += dy;
            const over = clamp((g.deckY0 - (Math.min(y, y + ax3[1] * ph) - g.pr)) / (ph * 0.6), 0, 1);
            z -= over * sz.pitD * 0.85;
            dim = over * 0.8;
          }
        }
        if (!cs.rack && flat && t >= p.clearAt && pin.st === PIN.DOWN) continue;
      }
      if (z < -3) dim = Math.max(dim, clamp(-z / sz.pitD, 0, 1) * 0.8);
      poseMatrix(qw, qx, qy, qz, x, y, z + lift, 1, MD);
      pinM.set(MD, k * 16);
      pinDim[k] = dim;
      pinId[k] = pin.id;
      pinOn[k] = 1;
      if (z > -sz.pitD * 0.4) addCap(x, y, z + lift, g.pr * 0.85, ax3[0], ax3[1], ax3[2], 1);
      k++;
    }
    if (showVirtual) {
      // ten new pins come down from the table onto their spots
      const zz = t < p.downAt ? cs.z * sz.tableH : 0;
      for (let i = 0; i < g.pins.length && k < 10; i++) {
        const sp = g.pins[i];
        poseMatrix(1, 0, 0, 0, sp.x, sp.y, zz, 1, MD);
        pinM.set(MD, k * 16);
        pinDim[k] = 0;
        pinId[k] = sp.id;
        pinOn[k] = 1;
        addCap(sp.x, sp.y, zz, g.pr * 0.85, 0, 0, 1, 1);
        k++;
      }
    }
    return k;
  }

  function addBall(ci, x, y, z, q, num, holes, mirror, rr) {
    if (nBalls >= 8) return;
    const b = ballInfo[nBalls];
    b.ci = ci;
    b.num = num;
    b.holes = holes;
    b.mirror = mirror;
    b.r = rr;
    poseMatrix(q[0], q[1], q[2], q[3], x, y, z, rr / g.r, MD);
    ballM.set(MD, nBalls * 16);
    nBalls++;
  }

  const weightIdx = (ci) => {
    const lb = TUN.BALLS[((ci | 0) % 6 + 6) % 6].lb;
    return lb === 8 ? 0 : lb === 12 ? 1 : 2;
  };

  /** Roll a quaternion for a ball that moved (dx, dy) along the floor. */
  function rollQ(q, dx, dy, rr) {
    const d = Math.hypot(dx, dy);
    if (d < 1e-6) return;
    quatAxis(-dy / d, dx / d, 0, d / rr, qTmp);
    quatMul(qTmp, q, qTmp2);
    q[0] = qTmp2[0];
    q[1] = qTmp2[1];
    q[2] = qTmp2[2];
    q[3] = qTmp2[3];
    quatNorm(q);
  }

  function gatherBalls(frame, nowMs) {
    nBalls = 0;
    const r = g.r;
    const rack = frame.rack || { colors: [0, 1, 2, 3, 4, 5], out: [], pick: -1 };
    const colors = rack.colors || [0, 1, 2, 3, 4, 5];
    const out = rack.out || [];
    const isOut = (ci) => out.indexOf(ci) >= 0;
    const ci0 = frame.ballColor | 0;
    // the ball on the lane
    const b = frame.ball;
    if (b) {
      const q = b.qw === undefined ? REST_Q : [b.qw, b.qx, b.qy, b.qz];
      const rr = b.r || r;
      addBall(ci0, b.x, b.y, b.z === undefined ? rr : b.z, q, weightIdx(ci0), 1, 1, rr);
      if (nCap < MAX_CAP) {
        const o = nCap * 4;
        const z = b.z === undefined ? rr : b.z;
        capA[o] = b.x;
        capA[o + 1] = b.y;
        capA[o + 2] = z;
        capA[o + 3] = rr;
        capB[o] = b.x;
        capB[o + 1] = b.y;
        capB[o + 2] = z;
        capB[o + 3] = 1;
        nCap++;
      }
    }
    // a ball in a hand, or set down on the approach
    const held = !b ? frame.hand || frame.placed : null;
    if (held) {
      const inHand = !!frame.hand;
      const z = inHand ? sz.handZ : r;
      addBall(ci0, held.x, held.y, z, HAND_Q, weightIdx(ci0), 1, 0, r);
      handBall = { ci: ci0, x: held.x, y: held.y, z };
      handBallFrame = frameNo;
      if (nCap < MAX_CAP) {
        const o = nCap * 4;
        capA[o] = held.x;
        capA[o + 1] = held.y;
        capA[o + 2] = z;
        capA[o + 3] = r;
        capB[o] = held.x;
        capB[o + 1] = held.y;
        capB[o + 2] = z;
        capB[o + 3] = 1;
        nCap++;
      }
    } else if (handBall && handBallFrame === frameNo - 1) {
      // let go of without a throw: it goes back to its place
      if (!isOut(handBall.ci) && !b) homing[handBall.ci] = { x: handBall.x, y: handBall.y, z: handBall.z, t0: nowMs };
      handBall = null;
    } else if (handBall && handBallFrame < frameNo - 1) handBall = null;
    for (let i = 0; i < out.length; i++) homing[out[i]] = null;
    // the ball coming home out of the hood
    const ret = frame.ret;
    let retShown = -1;
    if (ret && ret.plan && ret.t >= ret.plan.showAt) {
      let slot = g.rackSlots.length - 1;
      for (let i = 0; i < g.rackSlots.length; i++) if (colors[i] === ret.color) slot = i;
      const target = g.rackSlots[slot];
      const p = clamp((ret.t - ret.plan.showAt) / (ret.plan.total - ret.plan.showAt), 0, 1);
      const q = 1 - Math.pow(1 - p, 2.2);
      const yStart = g.ret.y0 - 0.9 * r;
      const y = lerp(yStart, target.y, q);
      if (!retLast) {
        retQ = [REST_Q[0], REST_Q[1], REST_Q[2], REST_Q[3]];
      } else rollQ(retQ, 0, y - retLast.y, r);
      retLast = { y };
      const cq = p >= 1 ? rackQ[slot] : retQ;
      addBall(ret.color, target.x, y, sz.rackZ, cq, weightIdx(ret.color), 1, 0, r);
      retShown = ret.color;
    } else retLast = null;
    // the rack: a queue, each ball easing along to its place
    const dt = rackNow ? Math.min(0.1, Math.max(0, (nowMs - rackNow) / 1000)) : 0;
    rackNow = nowMs;
    for (let i = 0; i < g.rackSlots.length; i++) {
      const slot = g.rackSlots[i];
      const ci = colors[i];
      const empty = isOut(ci) || ci === retShown;
      let ry = rackY[ci];
      const gap = slot.y - ry;
      if (empty || !(ry === ry) || dt === 0 || Math.abs(gap) > 2.5 * g.ret.step) ry = slot.y;
      else {
        const step = clamp(gap, -7 * r * dt, 7 * r * dt);
        ry += step;
        rollQ(rackQ[ci], 0, step, r);
      }
      rackY[ci] = ry;
      if (empty) continue;
      const hm = homing[ci];
      if (hm) {
        const p = (nowMs - hm.t0) / HOME_MS;
        if (p >= 1 || p < 0) homing[ci] = null;
        else {
          const q = 1 - Math.pow(1 - p, 3);
          addBall(ci, lerp(hm.x, slot.x, q), lerp(hm.y, slot.y, q), lerp(hm.z, sz.rackZ, q) + Math.sin(q * Math.PI) * 0.9 * r, rackQ[ci], weightIdx(ci), 1, 0, r);
          continue;
        }
      }
      addBall(ci, slot.x, ry, sz.rackZ, rackQ[ci], weightIdx(ci), 1, 0, r);
    }
  }

  // ------------------------------------------------------------------ drawing

  function setCommon(p, nowMs) {
    const u = p.u;
    const sc = SCENE[look];
    gl.uniformMatrix4fv(u.uVP, false, VP);
    gl.uniform3f(u.uEye, cam.ex, cam.ey, cam.ez);
    gl.uniform1f(u.uTime, nowMs / 1000);
    gl.uniform1i(u.uLook, look);
    gl.uniform3f(u.uKDir, sc.kDir[0], sc.kDir[1], sc.kDir[2]);
    gl.uniform3f(u.uKCol, sc.kCol[0], sc.kCol[1], sc.kCol[2]);
    gl.uniform3f(u.uFDir, sc.fDir[0], sc.fDir[1], sc.fDir[2]);
    gl.uniform3f(u.uFCol, sc.fCol[0], sc.fCol[1], sc.fCol[2]);
    gl.uniform3f(u.uSky, sc.sky[0], sc.sky[1], sc.sky[2]);
    gl.uniform3f(u.uGrd, sc.grd[0], sc.grd[1], sc.grd[2]);
    gl.uniform1f(u.uExp, sc.exp);
    gl.uniformMatrix4fv(u.uShVP, false, LVP);
    gl.uniform1i(u.uShMap, 0);
    gl.uniform1f(u.uShTexel, 1 / SHADOW_SIZE);
    gl.uniform1f(u.uShSoft, sc.shSoft);
    gl.uniform4fv(u.uCapA, capA);
    gl.uniform4fv(u.uCapB, capB);
    gl.uniform1i(u.uNCap, nCap);
    const { XL, XR } = extent(g);
    gl.uniform4f(u.uWall, g.maskY - 2, sz.wallTop, XL, XR);
    gl.uniform1f(u.uWallZ0, -sz.pitD);
    gl.uniform1i(u.uWallTex, 1);
    gl.uniform3f(u.uLampCol, sc.lamp[0], sc.lamp[1], sc.lamp[2]);
    gl.uniform4f(u.uLamp, sc.lampBar[0], sc.lampBar[1], sc.lampBar[2], sc.lampBar[3]);
    const len = g.foulY - g.deckY0;
    gl.uniform4f(u.uOil, g.foulY - sc.oil[0] * len, g.foulY - sc.oil[1] * len, sc.oil[2], sc.oil[3]);
    gl.uniform4f(u.uGlowK, sc.glow[0], sc.glow[1], 0, 0);
    gl.uniform4f(u.uLaneBox, g.x0, g.x1, g.foulY, g.deckY0);
  }

  const col4 = (hex, a = 1) => {
    const c = lin(hex);
    return [c[0], c[1], c[2], a];
  };

  function fitShadow() {
    const sc = SCENE[look];
    const c = [g.cx, (g.maskY + g.L) / 2, 0];
    const e = [c[0] + sc.kDir[0] * 3000, c[1] + sc.kDir[1] * 3000, c[2] + sc.kDir[2] * 3000];
    mat4.lookAt(e, c, [0, 1, 0], LV);
    let x0 = 1e9;
    let x1 = -1e9;
    let y0 = 1e9;
    let y1 = -1e9;
    let z0 = 1e9;
    let z1 = -1e9;
    const p = [0, 0, 0];
    for (const X of [g.gx0 - 40, g.W + 20]) {
      for (const Y of [g.maskY - 20, g.L + 10]) {
        for (const Z of [-sz.pitD, 3.2 * g.ph]) {
          mat4.transformPoint(LV, X, Y, Z, p);
          x0 = Math.min(x0, p[0]);
          x1 = Math.max(x1, p[0]);
          y0 = Math.min(y0, p[1]);
          y1 = Math.max(y1, p[1]);
          z0 = Math.min(z0, p[2]);
          z1 = Math.max(z1, p[2]);
        }
      }
    }
    mat4.ortho(x0, x1, y0, y1, -z1 - 20, -z0 + 20, LP);
    mat4.mul(LP, LV, LVP);
  }

  function drawCasters(k, bar, tableM, tableA) {
    const p = res.depth;
    gl.uniformMatrix4fv(p.u.uVP, false, LVP);
    for (let i = 0; i < 10; i++) {
      if (!pinOn[i]) continue;
      gl.uniformMatrix4fv(p.u.uModel, false, pinM.subarray(i * 16, i * 16 + 16));
      res.pinMesh.draw();
    }
    for (let i = 0; i < nBalls; i++) {
      gl.uniformMatrix4fv(p.u.uModel, false, ballM.subarray(i * 16, i * 16 + 16));
      res.ballMesh.draw();
    }
    if (bar) {
      gl.uniformMatrix4fv(p.u.uModel, false, bar);
      res.barMesh.draw();
    }
    if (tableM && tableA > 0.3) {
      gl.uniformMatrix4fv(p.u.uModel, false, tableM);
      res.tableMesh.draw();
    }
    void k;
  }

  const barModel = new Float32Array(16);
  const tableModel = new Float32Array(16);

  function bb(x, y, z, sx, sy, out) {
    // a billboard: a unit quad facing the camera, sx wide and sy tall, centred at (x, y, z)
    const o = out || MD2;
    return mat4.fromBasis(x, y, z, [sx, 0, 0], [0, cam.u[1] * sy, cam.u[2] * sy], [0, -cam.f[1], -cam.f[2]], o);
  }
  function flat(x, y, z, sx, sy, out) {
    return mat4.fromBasis(x, y, z, [sx, 0, 0], [0, sy, 0], [0, 0, 1], out || MD2);
  }

  function drawDecal(tex, model, rgb, a) {
    const u = res.decal.u;
    gl.uniformMatrix4fv(u.uModel, false, model);
    gl.uniform4f(u.uColor, rgb[0], rgb[1], rgb[2], a);
    kit.bindTexture(u.uTex, 7, tex);
    res.unit.draw();
  }

  function drawScene(frame) {
    const nowMs = frame.nowMs || 0;
    frameNo++;
    const sc = SCENE[look];
    const th = LOOK[look];
    computeCycle(frame.cycle);
    gatherPins(frame);
    gatherBalls(frame, nowMs);
    paintPanel(frame, nowMs);
    pictureMatrix3d(cam, PM);
    screenMatrix(lane, cssW, cssH, SM);
    mul4(SM, PM, VP);
    fitShadow();

    // the sweep bar and the table
    let bar = null;
    let barA = 0;
    if (cs.on && cs.barVis) {
      mat4.translate(0, cs.barY, cs.barH * sz.sweepUp + 0.04 * g.ph, barModel);
      bar = barModel;
      barA = 1 - smooth(0.55, 1, cs.barH);
    }
    let tableM = null;
    if (cs.on && cs.tableA > 0.01) {
      mat4.translate(0, 0, cs.z * sz.tableH, tableModel);
      tableM = tableModel;
    }

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);

    // ---- the key lamp's shadow map
    res.shadow.begin();
    gl.colorMask(false, false, false, false);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(2.0, 4.0);
    res.depth.use();
    drawCasters(0, barA > 0.4 ? bar : null, tableM, cs.tableA);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.colorMask(true, true, true, true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    // ---- the picture
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(sc.clear[0], sc.clear[1], sc.clear[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    kit.bindTexture(null, 0, { tex: res.shadow.tex });
    kit.bindTexture(null, 1, res.wallTex);
    kit.bindTexture(null, 2, res.laneTex);
    kit.bindTexture(null, 3, res.floorTex);
    kit.bindTexture(null, 4, res.cushTex);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, res.panelTex);
    kit.bindTexture(null, 6, res.numTex);

    // the room
    const w = res.world;
    w.use();
    setCommon(w, nowMs);
    const U = w.u;
    gl.uniformMatrix4fv(U.uModel, false, IDENT);
    gl.uniform1i(U.uLane, 2);
    gl.uniform1i(U.uFloor, 3);
    gl.uniform1i(U.uCush, 4);
    gl.uniform1i(U.uPanel, 5);
    gl.uniform4f(U.uFloorK, res.floorK[0], res.floorK[1], 0, 0);
    const c0 = lin(th.gutterLip);
    gl.uniform4f(U.uPal0, c0[0], c0[1], c0[2], 0);
    const c1 = lin(th.gutterFloor);
    gl.uniform4f(U.uPal1, c1[0], c1[1], c1[2], 0);
    const c2 = lin(th.kick.top);
    gl.uniform4f(U.uPal2, c2[0], c2[1], c2[2], 0);
    const c3 = lin(th.kick.stripe);
    gl.uniform4f(U.uPal3, c3[0], c3[1], c3[2], look === 2 ? 1.2 : 0);
    const c4 = lin(th.inlay);
    gl.uniform4f(U.uPal4, c4[0], c4[1], c4[2], look === 2 ? 1.1 : 0);
    gl.uniform4f(U.uSz, sz.gutterD, sz.pitD, 0, 0);
    res.worldMesh.draw();
    // the lane's top leaves no depth, so the pins' reflections can show in it
    gl.depthMask(false);
    res.laneMesh.draw();
    gl.depthMask(true);

    // ---- light on the floor: the foul line's flare, the gutters' running lights, the hints
    gl.enable(gl.BLEND);
    gl.depthMask(false);
    const dc = res.decal;
    dc.use();
    gl.uniformMatrix4fv(dc.u.uVP, false, VP);
    gl.blendFunc(gl.ONE, gl.ONE);
    const ft = frame.foulT;
    if (typeof ft === 'number' && ft >= 0 && ft < 1200) {
      const flash = Math.floor(ft / 110) % 2 === 0 ? 1 : 0.35;
      const fade = 1 - smooth(900, 1200, ft);
      const red = look === 2 ? [1, 0.12, 0.25] : look === 1 ? [1, 0.4, 0.08] : [1, 0.18, 0.1];
      drawDecal(res.glowTex, flat(g.cx, g.foulY, 0.7, g.gx1 - g.gx0 + 60, 54, MD2), red, flash * fade * 0.9);
      for (const lx of [g.gx0 - 24, g.gx1 + 24]) {
        drawDecal(res.glowTex, flat(lx, g.foulY, 0.7, 80, 80, MD2), red, flash * fade);
        drawDecal(res.glowTex, bb(lx, g.foulY - 4, 10, 90, 90, MD2), red, flash * fade);
      }
    }
    // the hint at the ball set down: a ring and three chevrons rising
    if (frame.canRoll && !frame.ball && !frame.hand && frame.placed) {
      const pl = frame.placed;
      const pulse = (nowMs % 1500) / 1500;
      const ac = lin(th.mask.accent);
      drawDecal(res.ringTex, flat(pl.x, pl.y, 0.8, g.r * (2.4 + 1.2 * pulse), g.r * (2.4 + 1.2 * pulse), MD2), ac, (1 - pulse) * 0.9);
      for (let i = 0; i < 3; i++) {
        const ph2 = (pulse + i / 3) % 1;
        drawDecal(res.chevTex, bb(pl.x, pl.y, g.r * 3.1 + ph2 * g.r * 2.6, g.r * 1.1, g.r * 1.1, MD2), ac, Math.sin(ph2 * Math.PI) * 0.9);
      }
    }
    if (frame.pickHint && !frame.ball && !frame.hand && !frame.placed) {
      const rack = frame.rack || {};
      const pick = rack.pick;
      const colors = rack.colors || [];
      const pulse = 0.65 + 0.35 * Math.sin(nowMs / 260);
      const ac = lin(th.mask.accent);
      for (let i = 0; i < colors.length; i++) {
        if (colors[i] !== pick) continue;
        const s = g.rackSlots[i];
        if (rack.out && rack.out.indexOf(pick) >= 0) continue;
        drawDecal(res.ringTex, flat(s.x, s.y, sz.rackBase + 0.4, g.r * 1.6, g.r * 1.6, MD2), ac, 0.5 + 0.5 * pulse);
        drawDecal(res.ringTex, bb(s.x, s.y, sz.rackZ + g.r * 0.3, g.r * 2.6 * (1 + 0.08 * pulse), g.r * 2.6 * (1 + 0.08 * pulse), MD2), ac, 0.35 * pulse);
      }
    }
    // under the lane the returning ball is a bump of light along the track's cover
    if (frame.ret && frame.ret.plan) {
      const rp = frame.ret.plan;
      const rt = frame.ret.t;
      if (rt >= rp.underAt && rt < rp.showAt) {
        const p = (rt - rp.underAt) / (rp.showAt - rp.underAt);
        const yl = lerp(g.deckY0 + 10, g.ret.y0 - 1.6 * g.r, p);
        const gc = look === 2 ? [0.22, 0.94, 1] : [1, 0.95, 0.8];
        drawDecal(res.glowTex, flat(g.ret.trackX, yl, 0.5 * g.r + 0.6, g.r * 2.1, g.r * 3.4, MD2), gc, look === 2 ? 0.45 : 0.14);
      }
    }
    if (res.glowMesh) {
      const gm = res.glowMesh;
      const xLc = lin(th.neon.cyan);
      const xRc = lin(th.neon.magenta);
      for (let kk = 0; kk < GUTTER_LIGHTS; kk++) {
        const phs = (((kk * 0.11 - nowMs * 0.00075) % 1) + 1) % 1;
        const bright = phs < 0.22 ? 1 - phs / 0.22 : 0;
        for (let side = 0; side < 2; side++) {
          const c = side ? xRc : xLc;
          const idx = (kk * 2 + side) * 4;
          for (let v = 0; v < 4; v++) {
            const o = (idx + v) * 4;
            glowVal[o] = bright * 1.6;
            glowVal[o + 1] = c[0];
            glowVal[o + 2] = c[1];
            glowVal[o + 3] = c[2];
          }
        }
      }
      gm.update('extra', glowVal);
      const gp = res.glow;
      gp.use();
      gl.uniformMatrix4fv(gp.u.uVP, false, VP);
      kit.bindTexture(gp.u.uTex, 7, res.glowTex);
      gm.draw();
    }

    // ---- the reflections of the pins and the ball in the oiled lane
    const lowLane = true;
    if (lowLane) {
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      gl.frontFace(gl.CW);
      drawPins(nowMs, true);
      drawBalls(nowMs, true);
      gl.frontFace(gl.CCW);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.DEPTH_TEST);
    }

    // ---- the pins and the balls
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    drawPins(nowMs, false);
    drawBalls(nowMs, false);

    // ---- the sweep bar and the table
    const bp = res.world;
    bp.use();
    setCommon(bp, nowMs);
    gl.uniform1i(bp.u.uLane, 2);
    gl.uniform1i(bp.u.uFloor, 3);
    gl.uniform1i(bp.u.uCush, 4);
    gl.uniform1i(bp.u.uPanel, 5);
    gl.uniform4f(bp.u.uPal4, 0, 0, 0, 0);
    gl.uniform4f(bp.u.uPal3, 0, 0, 0, 0);
    gl.uniform4f(bp.u.uSz, sz.gutterD, sz.pitD, 0, 0);
    if (bar) {
      fadedDraw(res.barMesh, bar, barA);
    }
    if (tableM) fadedDraw(res.tableMesh, tableM, cs.tableA);
    gl.disable(gl.BLEND);
    gl.depthMask(true);

    // ---- the scoreboard's mirror image is the wall; the seam target
    if (frame.calibOn) drawOverlay();
    void sc;
  }

  function fadedDraw(mesh, model, a) {
    gl.uniformMatrix4fv(res.world.u.uModel, false, model);
    if (a >= 0.98) {
      gl.disable(gl.BLEND);
      mesh.draw();
      return;
    }
    gl.enable(gl.BLEND);
    gl.blendColor(0, 0, 0, a);
    gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
    mesh.draw();
    gl.disable(gl.BLEND);
  }

  function drawPins(nowMs, mirror) {
    const th = LOOK[look];
    const sc = SCENE[look];
    const p = res.pin;
    p.use();
    setCommon(p, nowMs);
    const u = p.u;
    const P = th.pin;
    const body = lin(P.body);
    const shade = lin(P.shade);
    const stripe = lin(P.stripe);
    const warm = lin(P.warm);
    gl.uniform3f(u.uBody, body[0], body[1], body[2]);
    gl.uniform3f(u.uShade, shade[0], shade[1], shade[2]);
    gl.uniform3f(u.uStripe, stripe[0], stripe[1], stripe[2]);
    gl.uniform3f(u.uWarm, warm[0], warm[1], warm[2]);
    gl.uniform4f(u.uGlow, sc.pinGlow[0], sc.pinGlow[1], sc.pinGlow[2], sc.pinGlow[3]);
    gl.uniform1f(u.uPh, g.pinH3 || g.ph);
    gl.uniform1f(u.uMirror, mirror ? 1 : 0);
    gl.uniform1f(u.uAlpha, 1);
    for (let i = 0; i < 10; i++) {
      if (!pinOn[i]) continue;
      if (mirror && pinM[i * 16 + 14] < -3) continue;
      gl.uniformMatrix4fv(u.uModel, false, pinM.subarray(i * 16, i * 16 + 16));
      gl.uniform1f(u.uSeed, (pinId[i] * 0.37) % 1);
      gl.uniform1f(u.uDim, pinDim[i]);
      res.pinMesh.draw();
    }
  }

  function drawBalls(nowMs, mirror) {
    const th = LOOK[look];
    const sc = SCENE[look];
    const p = res.ball;
    p.use();
    setCommon(p, nowMs);
    const u = p.u;
    gl.uniform4f(u.uBallK, sc.ball[0], sc.ball[1], sc.ball[2], sc.ball[3]);
    gl.uniform4f(u.uGlow, sc.pinGlow[0] * 0.0 + (look === 2 ? 0.5 : 0), look === 2 ? 0.3 : 0, look === 2 ? 0.9 : 0, look === 2 ? 0.35 : 0);
    gl.uniform1f(u.uMirror, mirror ? 1 : 0);
    gl.uniform1f(u.uAlpha, 1);
    kit.bindTexture(u.uNumTex, 6, res.numTex);
    void th;
    for (let i = 0; i < nBalls; i++) {
      const b = ballInfo[i];
      if (mirror && !b.mirror) continue;
      const c = ballColors(look, b.ci);
      gl.uniform3f(u.uBase, c.base[0], c.base[1], c.base[2]);
      gl.uniform3f(u.uDark, c.dark[0], c.dark[1], c.dark[2]);
      gl.uniform3f(u.uLight, c.light[0], c.light[1], c.light[2]);
      gl.uniform3f(u.uSwirl, c.swirl[0], c.swirl[1], c.swirl[2]);
      gl.uniform1f(u.uSeed, (b.ci * 0.173) % 1);
      gl.uniform1f(u.uNum, b.num);
      gl.uniform1f(u.uHoles, b.holes);
      gl.uniform1f(u.uRadius, b.r);
      gl.uniformMatrix4fv(u.uModel, false, ballM.subarray(i * 16, i * 16 + 16));
      res.ballMesh.draw();
    }
  }

  // ------------------------------------------------------------------ the seam target

  function drawOverlay() {
    const c = document.createElement('canvas');
    c.width = canvas.width;
    c.height = canvas.height;
    const x = c.getContext('2d');
    lane.applyRoomTransform(x, canvas.width / cssW);
    const cfg = lane.cfg;
    const cx = cfg.W / 2;
    const cy = (2 * cfg.H + cfg.G) / 2;
    const rr = cfg.W * 0.32;
    const d = rr * 1.3;
    const lw = Math.max(3, cfg.W * 0.008);
    const trace = () => {
      x.beginPath();
      x.arc(cx, cy, rr, 0, TAU);
      x.moveTo(cx - d, cy - d);
      x.lineTo(cx + d, cy + d);
      x.moveTo(cx + d, cy - d);
      x.lineTo(cx - d, cy + d);
    };
    x.lineCap = 'butt';
    x.strokeStyle = SEAM_INK;
    x.lineWidth = lw + 5;
    trace();
    x.stroke();
    x.strokeStyle = '#fff6dc';
    x.lineWidth = lw;
    trace();
    x.stroke();
    if (!res.overlay) res.overlay = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, res.overlay);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const f = res.full;
    f.use();
    kit.bindTexture(f.u.uTex, 7, res.overlay);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.deleteVertexArray(vao);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    c.width = c.height = 0;
  }

  // ------------------------------------------------------------------ the pose, the signature

  function setPose(ang, md, w, h) {
    const m = md === 'host' || md === 'guest' ? md : 'solo';
    const changed = m !== mode || w !== cssW || h !== cssH;
    if (changed) {
      mode = m;
      cssW = w;
      cssH = h;
      rebuildCamera();
    }
    if (ang !== angle) {
      angle = ang;
      lane.setAngle(ang);
    }
  }

  function rebuildCamera() {
    pic = pictureOf(g, mode, cssW, cssH);
    if (mode === 'solo') lane.setConfig({ W: pic.W, H: pic.L / 2, G: 0 });
    else lane.setConfig({ W: g.W, H: g.H, G: g.G });
    lane.setView(mode, cssW, cssH);
    makeCamera3d(g, pic, null, cam);
    if (res) buildScene();
    dirty = true;
  }

  function signature(frame) {
    let s = 2166136261;
    const mix = (v) => {
      s = Math.imul(s ^ Math.round(v * 16), 16777619) >>> 0;
    };
    mix(cssW);
    mix(cssH);
    mix(canvas.width);
    mix(angle * 100);
    mix(mode === 'host' ? 1 : mode === 'guest' ? 2 : 3);
    mix(look);
    mix(frame.calibOn ? 1 : 0);
    const pins = frame.pins || [];
    for (let i = 0; i < pins.length; i++) {
      const p = pins[i];
      mix(p.id);
      mix(p.st);
      mix(p.x);
      mix(p.y);
      mix(p.z || 0);
      mix((p.qw === undefined ? 1 : p.qw) * 64);
      mix((p.qx || 0) * 64);
      mix((p.qy || 0) * 64);
      mix((p.qz || 0) * 64);
    }
    const b = frame.ball;
    if (b) {
      mix(b.x);
      mix(b.y);
      mix(b.z || 0);
      mix((b.qw || 0) * 64);
      mix((b.qx || 0) * 64);
      mix((b.qy || 0) * 64);
      mix((b.qz || 0) * 64);
      mix(frame.ballColor | 0);
    } else mix(-1);
    const h = frame.hand;
    if (h) {
      mix(h.x);
      mix(h.y);
      mix(frame.ballColor | 0);
    } else mix(-2);
    const pl = frame.placed;
    if (pl) {
      mix(pl.x);
      mix(pl.y);
      mix(frame.ballColor | 0);
    } else mix(-3);
    const cy = frame.cycle;
    if (cy && cy.plan) mix(Math.floor(cy.t / 8) + 1);
    const rt = frame.ret;
    if (rt && rt.plan) mix(Math.floor(rt.t / 8) + 1);
    const rk = frame.rack;
    if (rk) {
      for (let i = 0; i < 6; i++) mix((rk.colors || [])[i]);
      mix((rk.out || []).length);
      for (const o of rk.out || []) mix(o);
      mix(rk.pick);
    }
    mix(frame.canRoll ? 1 : 0);
    mix(frame.pickHint ? 1 : 0);
    const ft = frame.foulT;
    mix(typeof ft === 'number' && ft >= 0 && ft < 1200 ? Math.floor(ft / 16) + 1 : 0);
    const now = frame.nowMs || 0;
    // idle animation: the hints and the cosmic gutter's running lights, at about 30 a second; the
    // scoreboard's own animation (the later looks)
    if (frame.canRoll || frame.pickHint || look === 2) mix(Math.floor(now / HALO_MS));
    if (look > 0) mix(Math.floor(now / SCORE_FPS_MS));
    const m = frame.scorer;
    if (m) {
      mix(m.scores[0]);
      mix(m.scores[1]);
      mix(m.turn);
      mix(m.frame);
      mix(m.ball);
      mix(m.call ? 1 : 0);
      mix(m.sheets.length ? m.sheets[0].length : 0);
      let t = 0;
      for (let i = 0; i < m.sheets.length; i++) for (let j = 0; j < m.sheets[i].length; j++) t += (m.sheets[i][j].cum || 0) + m.sheets[i][j].marks.length * 3;
      mix(t);
    }
    return s;
  }

  build();
  rebuildCamera();

  // ------------------------------------------------------------------ the public view

  const view = {
    /** New geometry and tuning (also when only the look changed): rebuilds everything that depends on it. */
    setGeo(geo2, tuning2) {
      g = geo2;
      tn = tuning2 || tn;
      look = clamp(Math.round(tn.look || 0), 0, 2);
      homing.fill(null);
      rackY.fill(NaN);
      if (!lost) {
        rebuildCamera();
        build();
        buildScene();
      }
      dirty = true;
    },

    /** Change the scene (0 Fifties, 1 Seventies, 2 Cosmic) until the next setGeo. */
    setLook(i) {
      const v = clamp(Math.round(i) || 0, 0, 2);
      if (v === look) return look;
      look = v;
      if (!lost) {
        build();
        buildScene();
      }
      dirty = true;
      return look;
    },

    /** The canvas's CSS size and the device pixel ratio (capped). */
    resize(w, h, ratio) {
      cssW = w;
      cssH = h;
      dpr = Math.min(VIEW3D.dprCap, ratio || 1);
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      rebuildCamera();
      dirty = true;
    },

    /** Set the pose without drawing (draw does this itself from its frame). */
    setPose,

    invalidate() {
      dirty = true;
    },

    /** @returns {boolean} true when it drew */
    draw(frame) {
      if (lost || !res) return false;
      const v = frame.view || { w: cssW, h: cssH };
      setPose(frame.angle || 0, frame.mode || 'solo', v.w, v.h);
      const sig = signature(frame);
      if (!dirty && sig === lastSig) return false;
      lastSig = sig;
      dirty = false;
      drawScene(frame);
      draws += 1;
      return true;
    },

    /**
     * This screen's CSS px to lane coordinates, on the horizontal plane at height `z` (default `handZ`,
     * the centre of a ball carried in the hand). The exact inverse of laneToScreen at that height.
     */
    screenToLane(sx, sy, out, z) {
      const o = out || { x: 0, y: 0 };
      lane.screenToLane(sx, sy, tmpL);
      pictureToLane(cam, tmpL.x, tmpL.y, tmpQ, z === undefined ? sz.handZ : z);
      o.x = tmpQ.x;
      o.y = tmpQ.y;
      return o;
    },

    /** Lane point (at height z, default the lane's surface) to this screen's CSS px. */
    laneToScreen(x, y, out, z = 0) {
      project(cam, x, y, z, tmpP);
      return lane.laneToScreen(tmpP.u, tmpP.v, out || { x: 0, y: 0 });
    },

    /** The strike, spare... call in screen space, on the shell's own 2D canvas (as the classic view's). */
    drawCallAt(ctx, cx, cy, width, turned, call) {
      const w2 = Math.max(1, Number(width) || 0);
      const h2 = w2 * CALL_ASPECT;
      if (!scorer || !call || typeof scorer.drawCall !== 'function' || !(cx === cx) || !(cy === cy)) return h2;
      ctx.save();
      ctx.translate(cx, cy);
      if (turned) ctx.rotate(Math.PI);
      const rect = { x: -w2 / 1.84, y: -w2 / 3.8, w: w2 / 0.92, h: w2 / 1.9 };
      scorer.drawCall(ctx, rect, { kind: call.kind, t: call.t, look, nowMs: call.nowMs || call.t || 0 });
      ctx.restore();
      return h2;
    },

    /** No-ops, so a swap from the classic view needs no branch: the room and the seam target are drawn by draw(). */
    drawBackdrop() {},
    drawSeamTarget() {},
    warm() {},

    get camera() {
      return cam;
    },
    get handZ() {
      return sz.handZ;
    },
    get rackZ() {
      return sz.rackZ;
    },
    get laneZ() {
      return g.r;
    },
    /** The lane's width on this screen at the foul line, CSS px. */
    get laneScreenW() {
      project(cam, g.x0, g.foulY, 0, tmpP);
      const a = tmpP.u;
      project(cam, g.x1, g.foulY, 0, tmpP);
      return Math.abs(tmpP.u - a) * lane.scale;
    },
    get look() {
      return look;
    },

    info() {
      return {
        draws,
        lastBuildMs,
        look,
        mode,
        w: canvas.width,
        h: canvas.height,
        pitchDeg: (cam.pitch * 180) / Math.PI,
        eye: [cam.ex, cam.ey, cam.ez],
        F: cam.F,
      };
    },

    /** Free every GL object. */
    dispose() {
      disposeRes();
      kit.dispose();
      if (!givenScorer && scorer && typeof scorer.dispose === 'function') scorer.dispose();
    },
  };
  void cyclePlan;
  void BALL;
  void eye;
  void uniformsOf;
  return view;
}
