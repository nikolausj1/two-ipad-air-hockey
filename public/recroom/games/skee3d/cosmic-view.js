// Skee Ball in 3D, Cosmic: the same machine, floating in deep space (CONTRACT-scenes section 9). view.js loads this
// file the first time the scene is Cosmic and then hands it each frame; it uses the machine's own geometry
// (machine.js), so every ring, rail and button is where Classic has it. Black gloss and smoked glass with neon along
// the edges, the sky under and round it, eight moons and a sun for the balls (cosmic-balls.js), and the light the
// balls leave behind (cosmic-fx.js). No arcade, no neighbours, no shadow map: what lights the machine is its neon
// and the sun.
//
//   const cosmic = createCosmic({ kit, geo, duo, machine, ball, board, net, halo, knob, dime, duoOpts });
//   cosmic.setDisplay(text)              the front's result window
//   cosmic.setRoom({ W, H, G, guest })   two iPads: where this screen is in the whole picture
//   cosmic.drop(ringId, value, wood)     a ball dropped
//   cosmic.draw(cam, scene, f)           f = { cw, ch, bw, bh, st, now }; scene.sunHand: the numbers are the sun's
//   cosmic.clear();  cosmic.dispose();
//
// The order: the sky; what the glass mirrors; the glass (it writes depth, so the cabinet under it stays hidden and
// the sky shows through); the solid parts; the balls; then light only, added.

import { mat4, mergeGeometry } from '../../gl/kit.js';
import { SUN_TIMES } from '../alley/rules.js';
import { pictureMatrix } from './camera.js';
import { MAT, NUM_ROWS, hoodLayout } from './machine.js';
import { classicMap, duoArtMaps, duoRack } from './duoart.js';
import { FRONT, dispenserFace, paintLabels } from './front.js';
import { COSMIC, RING_NEON, HUNDRED_HALO } from './theme.js';
import { createSky, skyDome, skyPlane, skyClock, stillSky } from './cosmic-sky.js';
import { MOONS, SUN, ballKind } from './cosmic-balls.js';
import { createFx, TRAIL_N, TRAIL_S } from './cosmic-fx.js';
import { paintNeonNumbers, paintNeonFace, paintNeonGlass, paintNeonRails, paintNeonDisplay } from './cosmic-art.js';
import { PALETTE, VS, FS_LANE, FS_BOARD, FS_MACH, VS_BALL, FS_BALL, VS_FACE, FS_CORONA, FS_FX, VS_TUBE, FS_TUBE, VS_STRIP, FS_STRIP, FS_TRAIL, FS_HALO, FS_NET } from './cosmic-glsl.js';

const [CY, MG, VI, , AM, WH] = [0, 1, 2, 3, 4, 5]; // PALETTE's places
const NUM_FLARE_S = 0.9; // the numbers' flare as they change
const col = (c) => c.map((v) => v / 255);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// ---------------------------------------------------------------------------------------------
// Geometry

/** A tube of radius r along a run of points, and the strip of light that goes with it. */
function neonRun(tubes, strips, pts, r, ci, glowW) {
  const n = pts.length;
  const SEG = 7;
  const tan = pts.map((p, i) => unit(sub(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)])));
  const pos = [], nrm = [], idx = [];
  const sp = [], sn = [], su = [], si = [];
  for (let i = 0; i < n; i++) {
    const t = tan[i];
    const a = unit(cross(t, Math.abs(t[2]) > 0.8 ? [0, 1, 0] : [0, 0, 1]));
    const b = cross(t, a);
    for (let k = 0; k < SEG; k++) {
      const w = (k / SEG) * Math.PI * 2;
      const m = [0, 1, 2].map((j) => a[j] * Math.cos(w) + b[j] * Math.sin(w));
      nrm.push(...m);
      pos.push(pts[i][0] + m[0] * r, pts[i][1] + m[1] * r, pts[i][2] + m[2] * r);
    }
    for (const s of [-1, 1]) { sp.push(...pts[i]); sn.push(...t); su.push(s, 0); }
    if (!i) continue;
    for (let k = 0; k < SEG; k++) {
      const q = (i - 1) * SEG + k, s = (i - 1) * SEG + ((k + 1) % SEG);
      idx.push(q, s, q + SEG, q + SEG, s, s + SEG);
    }
    const q = i * 2;
    si.push(q - 2, q - 1, q, q, q - 1, q + 1);
  }
  const f = (a) => new Float32Array(a);
  tubes.push({ position: f(pos), normal: f(nrm), uv: new Float32Array((pos.length / 3) * 2), index: new Uint32Array(idx), ex: [ci, 1] });
  strips.push({ position: f(sp), normal: f(sn), uv: f(su), index: new Uint32Array(si), ex: [ci, glowW] });
}

/** Every tube of neon on the machine, apart from the rings (their caps are the machine's own). */
function buildNeon(geo, duo, duoOpts) {
  const T = [], S = [];
  const run = (pts, r, ci, glow) => neonRun(T, S, pts, r, ci, glow);
  const seg = (a, b, ...o) => run([a, b], ...o);
  const loop = (p, ...o) => p.forEach((a, i) => seg(a, p[(i + 1) % p.length], ...o));
  const rect = (x0, x1, z0, z1, y, ...o) => loop([[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], ...o); // upright
  const flat = (x0, x1, y0, y1, z, ...o) => loop([[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]], ...o); // lying
  const { hop, rails, walls, board } = geo;
  const rx = rails.innerX + (duo ? 0.0075 : 0.012);
  const rr = duo ? 0.0052 : 0.006;
  const rz = rails.top + rr * 0.7;
  const ys = [0.004, hop.y0 * 0.5, hop.y0];
  for (let i = 1; i <= 12; i++) ys.push(hop.y0 + ((hop.y1 - hop.y0) * i) / 12);
  const wt = walls.uMax + walls.t * 0.5;
  const top = board.length + walls.t * 0.5;
  for (const s of [-1, 1]) {
    const ci = s < 0 ? MG : CY;
    run(ys.map((y) => [s * rx, y, rz + geo.hopZ(y).z]), rr, ci, duo ? 0.034 : 0.05);
    // on up the board's side walls
    seg(geo.fromBoard(s * wt, 0, walls.h + 0.004), geo.fromBoard(s * wt, top, walls.h + 0.004), 0.0048, ci, 0.034);
  }
  seg(geo.fromBoard(-wt, top, walls.h + 0.004), geo.fromBoard(wt, top, walls.h + 0.004), 0.0042, VI, 0.03);
  // the lip: a line of light
  seg([-geo.lane.halfW, hop.y1 - 0.004, hop.lip[1] + 0.005], [geo.lane.halfW, hop.y1 - 0.004, hop.lip[1] + 0.005], 0.0055, WH, 0.045);
  const F = FRONT;
  const fy = F.y;
  if (!duo) {
    const dz = 0.045; // the wings' top (machine.js CAB.deckZ)
    for (const s of [-1, 1]) seg([s * (F.x1 - 0.004), fy, dz + 0.001], [s * (F.x1 - 0.004), hop.y1, dz + 0.001], 0.0038, VI, 0.03);
    flat(-0.585, -0.355, 0.1, 0.4, dz + 0.005, 0.0026, AM, 0.018);
    flat(-0.585, -0.355, 0.5, 0.86, dz + 0.005, 0.0026, MG, 0.018);
    const a = geo.rack[0], b = geo.rack[geo.rack.length - 1], r = geo.ballR + 0.009;
    flat(a[0] - r, a[0] + r, a[1] - r, b[1] + r, dz + 0.005, 0.0028, VI, 0.02);
    const h = geo.hood;
    rect(h.min[0] - 0.003, h.max[0] + 0.003, h.min[2] - 0.003, h.max[2] + 0.003, h.min[1] + 0.006, 0.004, VI, 0.034);
  } else {
    const k = duoRack(geo);
    const x0 = k.x - k.halfW + 0.004, x1 = k.x + k.halfW, z = rails.top + 0.002;
    flat(x0, x1, k.y0, k.y1, z, 0.0026, VI, 0.018);
    for (const s of [-1, 1]) seg([s * (rails.outerX - 0.002), 0, z], [s * (rails.outerX - 0.002), hop.y0, z], 0.0026, VI, 0.02);
    const HL = hoodLayout(geo, duoOpts);
    const y = HL.y - 0.003, zm = HL.z1 - (HL.z1 - HL.z0) * 0.47;
    for (const s of [-1, 1]) seg([s * (HL.x1 - 0.003), y, HL.z0], [s * (HL.x1 - 0.003), y, HL.z1], 0.0032, VI, 0.024);
    for (const zz of [HL.z1, zm]) seg([HL.x0, y, zz], [HL.x1, y, zz], 0.0032, VI, 0.024);
  }
  // the front
  const hw = F.x1;
  seg([-hw, fy - 0.022, 0.012], [hw, fy - 0.022, 0.012], 0.0045, CY, 0.04);
  seg([-hw + 0.004, fy - 0.003, F.z0 + 0.1], [-hw + 0.004, fy - 0.003, F.z1 - 0.02], 0.0045, MG, 0.045);
  seg([hw - 0.004, fy - 0.003, F.z0 + 0.1], [hw - 0.004, fy - 0.003, F.z1 - 0.02], 0.0045, CY, 0.045);
  seg([-hw + 0.004, fy - 0.009, F.kick.z1], [hw - 0.004, fy - 0.009, F.kick.z1], 0.004, VI, 0.04);
  const w = F.window;
  rect(w.x0 - 0.007, w.x1 + 0.007, w.z0 - 0.007, w.z1 + 0.007, fy - 0.012, 0.0034, CY, 0.026);
  const bz = (F.bar.z0 + F.bar.z1) / 2;
  seg([F.x0 + 0.014, fy - 0.006, bz], [F.x1 - 0.014, fy - 0.006, bz], 0.0036, MG, 0.03);
  for (const [b, ci] of [[F.leave, VI], [F.disp, MG], [F.play, CY], [F.door, VI]]) rect(b.x0, b.x1, b.z0, b.z1, fy - (b.d || 0.004), 0.003, ci, 0.024);
  const join = (list) => mergeGeometry(list, list.map((q) => q.ex));
  return { tubes: join(T), strips: join(S), rail: [rx, rz, hop.y0] };
}

/** The machine's solid mesh cut in two by what is glass, less what the cups would hide behind. */
function split(geo, solid) {
  const { position: P, normal: N, extra: E, index: I } = solid;
  const glass = [], rest = [];
  const B = geo.board;
  const hw = geo.lane.halfW + 1e-4;
  for (let i = 0; i < I.length; i += 3) {
    const t = [I[i], I[i + 1], I[i + 2]];
    const m = Math.round(E[t[0] * 2]);
    if (m === MAT.LANE || (m === MAT.CLASSIC && t.every((v) => Math.abs(P[v * 3]) <= hw && P[v * 3 + 2] >= -1e-6))) {
      glass.push(...t);
      continue;
    }
    // the top of the body right under the board: Classic's cups are black, these are lit to the bottom
    if (m === MAT.DARK && Math.abs(N[t[0] * 3 + 1] * B.n[1] + N[t[0] * 3 + 2] * B.n[2]) > 0.99 && t.every((v) => P[v * 3 + 1] > B.origin[1] - 0.01)) continue;
    rest.push(...t);
  }
  return { index: new Uint32Array(glass.concat(rest)), nGlass: glass.length, nRest: rest.length };
}

// ---------------------------------------------------------------------------------------------

export function createCosmic({ kit, geo, duo, machine, ball, board, net, halo, knob, dime, duoOpts, sc = 2 }) {
  const gl = kit.gl;
  const made = [];
  const own = (x) => { made.push(x); return x; };
  const prog = (v, f) => own(kit.program(v, f));
  const sky = own(createSky(kit));
  const pLane = prog(VS, FS_LANE);
  const pBoard = prog(VS, FS_BOARD);
  const pMach = prog(VS, FS_MACH);
  const pBall = prog(VS_BALL, FS_BALL);
  const pCorona = prog(VS_FACE, FS_CORONA);
  const pFx = prog(VS_FACE, FS_FX);
  const pTube = prog(VS_TUBE, FS_TUBE);
  const pStrip = prog(VS_STRIP, FS_STRIP);
  const pTrail = prog(VS_STRIP, FS_TRAIL);
  const pHalo = prog(VS, FS_HALO);
  const pNet = net ? prog(VS, FS_NET) : null;

  const S = machine.solid;
  const cut = split(geo, S);
  const neon = buildNeon(geo, duo, duoOpts);
  const mk = (g, index) => own(kit.mesh({ position: g.position, normal: g.normal, uv: g.uv, extra: g.extra, extraSize: g.extraSize, index: index || g.index }));
  const solid = mk(S, cut.index);
  const tubes = mk(neon.tubes);
  const strips = mk(neon.strips);
  const TV = (TRAIL_N + 1) * 2;
  const tb = { position: new Float32Array(TV * 3), normal: new Float32Array(TV * 3), uv: new Float32Array(TV * 2), extra: new Float32Array(TV * 2) };
  const trail = own(kit.mesh({ ...tb, extraSize: 2, dynamic: true }));
  const vao = gl.createVertexArray();

  const tex = (cv, aniso = 8) => own(kit.texture(cv, { mipmap: true, aniso }));
  const numTex = tex(paintNeonNumbers(SUN_TIMES));
  const faceTex = tex(duo ? paintNeonGlass(geo, sc) : paintNeonFace(geo));
  const nearTex = duo ? tex(paintNeonRails(geo, sc), 16) : numTex;
  const labelTex = tex(paintLabels());
  const dispCv = document.createElement('canvas');
  let dispTex = null;

  const maps = duo ? duoArtMaps(geo) : null;
  const HL = hoodLayout(geo, duoOpts);
  const ringU = new Float32Array(28);
  const holeU = new Float32Array(28);
  const ringC = new Float32Array(21);
  geo.rings.forEach((q, i) => {
    ringU.set([q.c[0], q.c[1], q.R, NUM_ROWS.indexOf(q.value)], i * 4);
    holeU.set([q.hole.c[0], q.hole.c[1], q.hole.R, 0], i * 4);
    ringC.set(col(q.value === 100 ? HUNDRED_HALO : RING_NEON[q.value]), i * 3);
  });
  const pal = new Float32Array(PALETTE.flatMap(col));
  // the runway's arrows and its foul line, where Classic paints them
  let chev;
  let chevY;
  if (duo) {
    const m = classicMap(geo);
    const g = m.g;
    const len = g.rampBaseY - g.lipY;
    const d = Math.min(len * 0.1, 0.8 * g.r);
    const at = (i) => g.lipY + len * (0.28 + 0.24 * i);
    chev = [((g.x1 - g.x0) * 0.2) / m.k, m.ym(at(0) - d) - m.ym(at(0) + d), 0.0075, m.ym(g.nearFoulY)];
    chevY = [m.ym(at(2) - d), m.ym(at(1) - d), m.ym(at(0) - d), geo.lane.halfW];
  } else {
    chev = [0.16, 0.075, 0.015, geo.foulY];
    chevY = [geo.hop.y0 - 0.36, geo.hop.y0 - 0.26, geo.hop.y0 - 0.16, geo.lane.halfW];
  }

  const fx = createFx();
  const VP = new Float32Array(16);
  const ident = mat4.create();
  const ballM = new Float32Array(16);
  const flash = new Float32Array(7);
  const eye = [0, 0, 0];
  const sun = new Float32Array(4);
  const ember = [0, 0, 0, 0];
  const ballP = new Float32Array(8);
  const ballC = new Float32Array(6);
  const dig = new Float32Array(5);
  const stats = { calls: 0, tris: 0 };
  let room = null;
  let at = null;
  let fnow = 0;
  let sunNum = null; // the numbers are the sun's; null before the first frame
  let sunNumT = -99; // when they last changed

  // every ball of the frame, with what it is: 0..8, the sun last
  const list = [];
  const pool = [];
  const waitQ = [];
  for (let i = 0; i < 12; i++) {
    const a = i * 2.399, b = i * 1.131 + 0.4, s = Math.sin(a / 2);
    const x = unit([Math.sin(b), Math.cos(b) * 0.6, Math.cos(b * 1.7)]);
    waitQ.push([x[0] * s, x[1] * s, x[2] * s, Math.cos(a / 2)]);
  }
  function gather(scene) {
    list.length = 0;
    const put = (p, q, wood, rack) => {
      const b = pool[list.length] || (pool[list.length] = {});
      b.p = p; b.q = q; b.kind = ballKind(wood); b.rack = rack;
      list.push(b);
    };
    const balls = scene.balls || [];
    for (let i = 0; i < balls.length; i++) if (balls[i] && balls[i].p) put(balls[i].p, balls[i].q, balls[i].wood != null ? balls[i].wood : i, false);
    if (scene.rack) {
      for (let i = 0; i < (scene.rackN | 0); i++) put(scene.rack[i].p, scene.rack[i].q, scene.rack[i].wood, true);
      return;
    }
    // the last balls of the nine wait: the sun is always the one furthest up the trough
    const n = Math.max(0, Math.min(geo.rack.length, scene.waiting | 0));
    for (let i = 0; i < n; i++) put(geo.rack[i], waitQ[9 - n + i], 9 - n + i, true);
  }

  function matrix(q, p, out) {
    const [x, y, z, w] = q || [0, 0, 0, 1];
    out[0] = 1 - 2 * (y * y + z * z); out[1] = 2 * (x * y + w * z); out[2] = 2 * (x * z - w * y); out[3] = 0;
    out[4] = 2 * (x * y - w * z); out[5] = 1 - 2 * (x * x + z * z); out[6] = 2 * (y * z + w * x); out[7] = 0;
    out[8] = 2 * (x * z + w * y); out[9] = 2 * (y * z - w * x); out[10] = 1 - 2 * (x * x + y * y); out[11] = 0;
    out[12] = p[0]; out[13] = p[1]; out[14] = p[2]; out[15] = 1;
    return out;
  }

  // A score of a thousand (nine 100s, the sun's doubled) has a fourth digit.
  function digits(score, left) {
    const v = Math.max(0, Math.min(9999, Math.round(score || 0)));
    const n = v > 999 ? 4 : 3;
    for (let i = 0; i < n; i++) {
      const p = 10 ** (n - 1 - i);
      dig[i] = v >= p || p === 1 ? Math.floor(v / p) % 10 : 10;
    }
    dig[4] = Math.max(0, Math.min(9, Math.round(left == null ? 9 : left)));
    return n;
  }

  const F = { neon: 1, clock: 0, phase: 0, level: 0 };
  function common(p) {
    const u = p.u;
    p.use();
    gl.uniformMatrix4fv(u.uVP, false, VP);
    if (u.uModel) gl.uniformMatrix4fv(u.uModel, false, ident);
    if (u.uEye) gl.uniform3fv(u.uEye, eye);
    if (u.uSun) gl.uniform4fv(u.uSun, sun);
    if (u.uNeon) gl.uniform4f(u.uNeon, F.neon, F.clock, F.phase, F.level);
    if (u.uRail) gl.uniform4f(u.uRail, neon.rail[0], neon.rail[1], neon.rail[2], geo.hop.lip[1]);
    if (u.uPal) gl.uniform3fv(u.uPal, pal);
    if (u.uBO) {
      const B = geo.board;
      gl.uniform3fv(u.uBO, B.origin); gl.uniform3fv(u.uBU, B.u); gl.uniform3fv(u.uBV, B.v); gl.uniform3fv(u.uBN, B.n);
    }
    if (u.uRing) gl.uniform4fv(u.uRing, ringU);
    if (u.uHole) gl.uniform4fv(u.uHole, holeU);
    if (u.uRC) gl.uniform3fv(u.uRC, ringC);
    if (u.uGlow) gl.uniform1fv(u.uGlow, flash);
    return u;
  }
  const dc = (m, n, off) => { m.draw(gl.TRIANGLES, n, off); stats.calls++; stats.tris += (n == null ? m.count : n) / 3; };

  function drawBall(u, b, flip, fade) {
    gl.uniformMatrix4fv(u.uModel, false, matrix(b.q, b.p, ballM));
    gl.uniform1f(u.uFlip, flip);
    gl.uniform1f(u.uFade, fade);
    gl.uniform1i(u.uKind, b.kind);
    gl.uniform3fv(u.uGlowC, col(MOONS[b.kind].glow));
    dc(ball);
  }

  function quad(u, c, half, x, y, bias) {
    gl.uniform4f(u.uC, c[0], c[1], c[2], half);
    gl.uniform4f(u.uBx, x[0], x[1], x[2], bias);
    gl.uniform4f(u.uBy, y[0], y[1], y[2], 0);
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    stats.calls++;
  }

  function drawTrail(u, s) {
    const n = s.n;
    if (n < 2) return;
    const kind = ballKind(s.wood);
    const isSun = kind === SUN;
    const keep = isSun ? TRAIL_S.sun : TRAIL_S.moon;
    const half = geo.ballR * (isSun ? 1.7 : 1.15);
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1) * 3, b = Math.min(n - 1, i + 1) * 3;
      const t = unit([s.p[a] - s.p[b], s.p[a + 1] - s.p[b + 1], s.p[a + 2] - s.p[b + 2]]);
      const age = Math.min(1, Math.max((fnow - s.t[i]) / keep, (i / (n - 1)) ** 4)); // its far end always thins out
      for (let k = 0; k < 2; k++) {
        const v = i * 2 + k;
        for (let j = 0; j < 3; j++) { tb.position[v * 3 + j] = s.p[i * 3 + j]; tb.normal[v * 3 + j] = t[j]; }
        tb.uv[v * 2] = k ? 1 : -1; tb.uv[v * 2 + 1] = age;
        tb.extra[v * 2] = 0; tb.extra[v * 2 + 1] = half;
      }
    }
    for (const name of ['position', 'normal', 'uv', 'extra']) trail.update(name, tb[name], n * 2);
    gl.uniform3fv(u.uCol, col(MOONS[kind].glow));
    gl.uniform3f(u.uP, isSun ? 1 : 0, F.clock, isSun ? 1 : 0.85);
    trail.draw(gl.TRIANGLE_STRIP, n * 2);
    stats.calls++;
  }

  const add = (on) => {
    if (on) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); } else gl.disable(gl.BLEND);
    gl.depthMask(!on);
  };

  function draw(cam, scene, f) {
    stats.calls = 0;
    stats.tris = 0;
    const { cw, ch, bw, bh, st } = f;
    fnow = f.now;
    const front = cam.kind === 'front';
    const still = stillSky();
    // the clock of what moves by itself, kept short so the shaders stay exact
    F.clock = still ? 7 : skyClock() % 3600;
    const dim = st ? st.dim : 0;
    F.neon = 1 - 0.42 * dim; // for the last ball the neon goes down and the sun has the machine
    F.phase = st ? st.marquee.phase : 0;
    F.level = st ? st.marquee.level : 0.55;
    for (let i = 0; i < 7; i++) flash[i] = Math.max(0, (st && st.glow[i] != null ? st.glow[i] : 0.1) - 0.1);
    const mine = !!scene.sunHand;
    if (sunNum !== mine) { if (sunNum !== null) sunNumT = fnow; sunNum = mine; }
    const since = fnow - sunNumT;
    const flare = since >= 0 && since < NUM_FLARE_S ? (1 - since / NUM_FLARE_S) ** 2 : 0;
    gather(scene);
    fx.watch(fnow, scene.balls || []);

    pictureMatrix(cam, 0.03, 60, VP);
    const sx = (cam.W * (ch / cam.L)) / cw;
    VP[0] *= sx; VP[4] *= sx; VP[8] *= sx; VP[12] *= sx;
    eye[0] = cam.ex; eye[1] = cam.ey; eye[2] = cam.ez;

    // the sun: the ball itself, or for a moment the pocket it fell in
    sun.fill(0);
    let sunBall = null;
    for (const b of list) if (b.kind === SUN) sunBall = b;
    fx.ember(fnow, ember);
    const flick = still ? 1 : 1 + 0.05 * Math.sin(F.clock * 9.1) + 0.04 * Math.sin(F.clock * 14.7 + 1);
    if (sunBall) { sun.set(sunBall.p); sun[3] = (sunBall.rack ? 0.5 : 1.15) * flick; } else if (ember[3] > 0) { sun.set(ember); sun[3] *= flick; }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, bw, bh);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    gl.depthMask(true);
    gl.clearColor(0.0157, 0.0078, 0.047, 1); // theme.js COSMIC.bg
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // ---- the sky ----
    at = duo && !front && room ? skyPlane(room, cw, ch, at) : skyDome(cam, cw, ch, VP, at);
    at.px = bw / cw;
    at.dim = 1 - 0.3 * dim;
    sky.draw(at);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // ---- what the glass mirrors: the balls over the flat of the runway ----
    let nb = 0;
    ballP.fill(0);
    ballC.fill(0);
    let u;
    const over = (b) => !b.rack && b.p[1] >= 0 && b.p[1] < geo.hop.y0 && b.p[2] > 0 && Math.abs(b.p[0]) < geo.lane.halfW;
    const mirror = front ? [] : list.filter(over);
    for (const b of list) {
      if (b.rack || nb > 1) continue;
      ballP.set([b.p[0], b.p[1], b.p[2], 1], nb * 4);
      if (b.kind !== SUN) ballC.set(col(MOONS[b.kind].glow), nb * 3);
      nb++;
    }
    if (mirror.length) {
      u = common(pBall);
      gl.uniform1f(u.uBoil, F.clock);
      for (const b of mirror) drawBall(u, b, -1, 0.9 * Math.max(0, 1 - b.p[2] * 2.5));
      if (mirror.includes(sunBall)) {
        add(true);
        u = common(pCorona);
        gl.uniform4f(u.uP, 3.4, F.clock, 0.9, 1);
        quad(u, [sunBall.p[0], sunBall.p[1], -sunBall.p[2]], geo.ballR * 3.4, cam.r, cam.u, geo.ballR * 1.5);
        add(false);
      }
      gl.clear(gl.DEPTH_BUFFER_BIT); // only its colour is kept: it must not hide the machine
    }

    // ---- the glass ----
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    u = common(pLane);
    gl.uniform4fv(u.uChev, chev);
    gl.uniform4fv(u.uChevY, chevY);
    gl.uniform2f(u.uHopY, geo.hop.y0, geo.hop.y1);
    gl.uniform4fv(u.uBallP, ballP);
    gl.uniform3fv(u.uBallC, ballC);
    dc(solid, cut.nGlass, 0);
    u = common(pBoard);
    gl.uniform2f(u.uBoardSize, geo.board.width / 2, geo.board.length);
    dc(board);
    gl.disable(gl.BLEND);

    // ---- the solid parts ----
    u = common(pMach);
    const bt = kit.bindTexture;
    bt(u.uNumTex, 0, numTex);
    bt(u.uFaceTex, 1, faceTex);
    bt(u.uNearTex, 2, nearTex);
    bt(u.uLabelTex, 3, labelTex);
    bt(u.uDispTex, 4, dispTex || numTex);
    gl.uniform1f(u.uDuo, duo ? (cam.kind === 'duo' ? 2 : 1) : 0);
    gl.uniform3f(u.uNumK, mine ? 1 : 0, flare, mine ? 1 : 0);
    gl.uniform4f(u.uHood, HL.x0, HL.z0, HL.W, HL.H);
    if (maps) {
      gl.uniform4fv(u.uWinScore, maps.score);
      gl.uniform4fv(u.uWinBalls, maps.played);
      gl.uniform2fv(u.uNearX, maps.nearX);
      gl.uniform4fv(u.uNearA, maps.nearA);
      gl.uniform4f(u.uNearB, maps.nearB[0], maps.nearB[1], maps.nearB[2], geo.lane.halfW);
    } else {
      gl.uniform4f(u.uWinScore, HL.score.u0, HL.score.v0, HL.score.u1, HL.score.v1);
      gl.uniform4f(u.uWinBalls, HL.balls.u0, HL.balls.v0, HL.balls.u1, HL.balls.v1);
    }
    gl.uniform1i(u.uDigN, digits(scene.score, scene.ballsLeft));
    gl.uniform1fv(u.uDig, dig);
    gl.uniform1f(u.uHoodFlash, st ? st.hood : 0);
    gl.uniform1f(u.uHoleDepth, geo.holeDepth || 0.13);
    gl.uniform1f(u.uBulbN, machine.nBulbs);
    const pc = FRONT.playCap, lc = FRONT.leaveCap, df = dispenserFace();
    gl.uniform4f(u.uBtnPlay, pc.x0, pc.x1, pc.z0, pc.z1);
    gl.uniform4f(u.uBtnLeave, lc.x0, lc.x1, lc.z0, lc.z1);
    gl.uniform4f(u.uBtnDisp, df.x0, df.x1, df.z0, df.z1);
    const lock = scene.locked ? 1 : 0;
    gl.uniform4f(u.uFrontK, scene.btnGlow != null ? scene.btnGlow : 1, lock ? 0.5 : Math.min(1.1, 0.7 + 0.2 * (scene.dispK != null ? scene.dispK : 1)), lock, Math.max(0, Math.min(1, scene.front || 0)));
    dc(solid, cut.nRest, cut.nGlass);
    const pr = scene.props;
    if (pr) {
      for (const [q, m] of [[pr.knob, knob], [pr.dime, dime]]) {
        if (!q) continue;
        gl.uniformMatrix4fv(u.uModel, false, mat4.translate(q[0], q[1], q[2], ballM));
        dc(m);
      }
    }

    // ---- the balls, the tubes ----
    if (list.length) {
      u = common(pBall);
      gl.uniform1f(u.uBoil, F.clock);
      for (const b of list) drawBall(u, b, 1, 1);
    }
    u = common(pTube);
    gl.uniform1f(u.uK, F.neon);
    dc(tubes);

    // ---- light only ----
    add(true);
    u = common(pStrip);
    gl.uniform1f(u.uK, F.neon);
    gl.uniform1f(u.uBias, 0.02);
    dc(strips);
    common(pHalo);
    dc(halo);
    if (pNet) { common(pNet); dc(net); }
    if (fx.trails.some((s) => s.n > 1)) {
      u = common(pTrail);
      gl.uniform1f(u.uBias, 0.01);
      for (const s of fx.trails) drawTrail(u, s);
    }
    if (sunBall) {
      u = common(pCorona);
      const k = sunBall.rack ? 3.2 : 4.3;
      gl.uniform4f(u.uP, k, F.clock, (sunBall.rack ? 0.72 : 1) * flick, 0);
      quad(u, sunBall.p, geo.ballR * k, cam.r, cam.u, geo.ballR * 3);
    }
    if (fx.busy) {
      u = common(pFx);
      const B = geo.board;
      fx.each(fnow, (e, age) => {
        const nova = e.kind === 'nova';
        const big = e.kind === 'burst';
        gl.uniform3fv(u.uA, nova ? [1, 0.62, 0.2] : big ? col(COSMIC.mag) : col(RING_NEON[e.value] || COSMIC.vio));
        gl.uniform3fv(u.uB, nova ? [1, 0.9, 0.55] : big ? col(COSMIC.white) : col(MOONS[ballKind(e.wood)].glow));
        // the ring lies on the board, over the rings' tops
        gl.uniform3f(u.uP, 0, Math.min(1, nova ? age * 1.5 : age), e.seed);
        quad(u, [0, 1, 2].map((i) => e.at[i] + B.n[i] * 0.05), nova ? 0.32 : big ? 0.24 : 0.19, B.u, B.v, 0.12);
        if (!nova && !big) return;
        gl.uniform3f(u.uP, nova ? 2 : 1, age, e.seed);
        quad(u, [e.at[0], e.at[1], e.at[2] + 0.05], nova ? 0.56 : 0.34, cam.r, cam.u, 0.45);
      });
    }
    add(false);
    gl.bindVertexArray(null);
  }

  return {
    draw,
    stats,
    fx,
    setRoom(r) { room = r; },
    setDisplay(text) {
      paintNeonDisplay(dispCv, text);
      if (dispTex) dispTex.dispose();
      dispTex = kit.texture(dispCv, { mipmap: true, aniso: 8 });
    },
    drop(id, value, wood) {
      const i = geo.rings.findIndex((q) => q.id === id);
      if (i < 0) return;
      const h = geo.rings[i].hole;
      fx.drop(fnow, { at: geo.fromBoard(h.c[0], h.c[1], 0.02, [0, 0, 0]), ring: i, value: geo.rings[i].value, wood });
    },
    clear() { fx.clear(); },
    dispose() {
      for (const x of made) x.dispose();
      if (dispTex) dispTex.dispose();
      gl.deleteVertexArray(vao);
    },
  };
}
