// Foosball, the view: Cosmic's effects, which are light and nothing else. A comet's tail behind a hard shot, star
// sparks off a kick and a post, and when a goal goes in a burst out of its mouth, a wave of light over the
// playfield and the cabinet's neon in the scorer's colour. (The manner is Ping Pong's, games/tabletennis/view-fx.js.)
//
//   const fx = createFx({ sgn })          what is going on (no GL: it outlives a lost context)
//   fx.event(ev, now, gap)                a sim event, world axes
//   fx.step(state, dt, now)               once a frame: the tail grows
//   fx.rim(now) -> { k, col } | null      the neon's pulse
//   fx.wave(now) -> { x, y, r, k, col } | null
//   fx.lift(now) -> 0..1                  how far the sky is lifted
//   const g = createFxGL(kit, lay)        its programs and buffer
//   g.fill(fx, lay, now, R); g.draw(vp); g.over(vp, fx, now, lay)
//
// Every spark is worked out from its birth and the time, from numbers drawn from the event itself, so two devices
// make the same burst and it meets at the seam. Everything is added light: it can never cover the ball or a man.

import { TABLE, goalY, other } from './table.js';

const HW = TABLE.W / 2;
const PINK = [1.0, 0.16, 0.62], CYAN = [0.10, 0.72, 1.0], WHITE = [1, 1, 1], VIOLET = [0.42, 0.30, 1.0], GOLD = [1.0, 0.72, 0.18];
const SIDE = { host: [1.0, 0.08, 0.24], guest: [0.06, 0.36, 1.0] };
export const HARD = 3.2; // m/s: from here a shot draws a tail
const TAIL_S = 0.20, TAIL_M = 0.62; // it is no older and no longer than this
const PULSE = 1.5, WIN = 2.4; // s
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k), scale = (a, k) => a.map((v) => v * k);
const soft = (t, up, T) => (t <= 0 || t >= T ? 0 : t < up ? 0.5 - 0.5 * Math.cos((Math.PI * t) / up) : 0.5 + 0.5 * Math.cos((Math.PI * (t - up)) / (T - up)));
function dice(seed) { let s = (seed * 2654435761) >>> 0 || 1; return () => { s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0; return ((s ^ (s >>> 13)) >>> 0) / 4294967296; }; }

export function createFx({ sgn }) {
  let tail = [], rim = null, sky = null, wave = null, last = null, far = 0, kicker = null; // tail: { x, y, age, s, v }, newest first
  const sparks = []; // { t, T, p, v, g, size, col, star, flare }
  const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null, calm = () => !!(mq && mq.matches);

  function burst(n, now, p, dir, { fast, spread, up, life, size, cols, g = 2.2, seed }) {
    const r = dice(seed);
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2, z = r() * 2 - 1, q = Math.sqrt(1 - z * z), k = 0.3 + 0.7 * r();
      const v = [dir[0] + Math.cos(a) * q * spread * sgn, dir[1] + Math.sin(a) * q * spread * sgn, dir[2] + Math.abs(z) * spread * 0.7 + up].map((c) => c * k * fast); // thrown in world axes: one burst for both devices
      sparks.push({ t: now, T: life * (0.5 + 0.5 * r()), p, v, g, size: size * (0.6 + 0.7 * r()), col: mix(cols[i % cols.length], WHITE, 0.25 * r()), star: i % 3 === 0 });
    }
    if (sparks.length > 190) sparks.splice(0, sparks.length - 190);
  }
  return {
    calm,
    event(ev, now, gap) {
      const X = (ev.x || 0) * sgn, Y = (ev.y || 0) * sgn, seed = Math.round((ev.x || 0) * 400) + Math.round((ev.y || 0) * 400) * 97 + 5000;
      if (ev.k === 'man') {
        kicker = ev.side; const pace = clamp(((ev.speed || 0) - 1.2) / 6, 0, 1); if (calm() || !ev.kick || pace <= 0) return;
        burst(Math.round(4 + 13 * pace), now, [X, Y, 0.02], [0, (ev.side === 'host' ? -1 : 1) * sgn * 0.7, 0.1], { fast: 0.35 + 0.9 * pace, spread: 0.7, up: 0.25, life: 0.20 + 0.18 * pace, size: 0.0030 + 0.0022 * pace, cols: [SIDE[ev.side] || CYAN, WHITE, GOLD], seed });
        if (ev.speed > 5) sparks.push({ t: now, T: 0.26, p: [X, Y, 0.022], v: [0, 0, 0], g: 0, size: 0.085, col: mix(SIDE[ev.side] || CYAN, WHITE, 0.35), flare: true });
      } else if (ev.k === 'post' || (ev.k === 'wall' && ev.speed > 3)) { if (!calm()) burst(ev.k === 'post' ? 14 : 6, now, [X, Y, 0.02], [0, 0, 0.2], { fast: 0.7, spread: 0.9, up: 0.2, life: 0.3, size: 0.0034, cols: [CYAN, WHITE, PINK], seed }); }
      else if (ev.k === 'goal') {
        const col = SIDE[ev.to] || CYAN, y = goalY(other(ev.to), gap) * sgn, x = X;
        rim = { t: now, col, T: PULSE, k: calm() ? 0.45 : 1 }; if (calm()) return;
        sky = { t: now, T: PULSE }; wave = { t: now, x, y, col };
        burst(110, now, [x, y, 0.035], [0, -Math.sign(y) * 0.95, 0.25], { fast: 1.7, spread: 0.85, up: 0.35, life: 1.0, size: 0.0085, cols: [col, WHITE, GOLD, col, VIOLET], g: 1.5, seed: seed + 77 });
        sparks.push({ t: now, T: 0.5, p: [x, y - Math.sign(y) * 0.03, 0.05], v: [0, 0, 0], g: 0, size: 0.26, col: mix(col, WHITE, 0.4), flare: true });
      } else if (ev.k === 'over') {
        const col = SIDE[ev.winner] || CYAN; rim = { t: now, col, T: calm() ? PULSE : WIN, k: calm() ? 0.45 : 1.25 }; if (calm()) return; sky = { t: now, T: WIN };
        burst(80, now, [0, 0, 0.16], [0, 0, 0.3], { fast: 1.6, spread: 1.0, up: 0.3, life: 1.6, size: 0.010, cols: [col, WHITE, PINK, CYAN], g: 0.9, seed: 77 });
      }
    },
    step(state, dt, now) {
      const b = state.ball, on = !!(b && b.live) && !calm(), d = dt >= 0.2 ? 1 : Math.max(0, dt);
      for (const q of tail) q.age += d;
      if (on) {
        const x = b.x * sgn, y = b.y * sgn, hop = last ? Math.hypot(x - last[0], y - last[1]) : 0, v = Math.hypot(b.vx, b.vy);
        if (!last || hop > 0.4) tail = [];
        if (!last || hop > 1e-4) { far += hop > 0.4 ? 0 : hop; tail.unshift({ x, y, age: 0, s: far, v }); }
        last = [x, y];
      } else { last = null; }
      while (tail.length && (tail[tail.length - 1].age > TAIL_S || tail.length > 40)) tail.pop();
      for (let i = sparks.length - 1; i >= 0; i--) if (now - sparks[i].t > sparks[i].T * 1000) sparks.splice(i, 1);
      if (rim && now - rim.t > rim.T * 1000) rim = null;
      if (sky && now - sky.t > sky.T * 1000) sky = null;
      if (wave && now - wave.t > 1100) wave = null;
    },
    rim(now) { if (!rim) return null; const t = (now - rim.t) / 1000; return { k: soft(t, 0.12, rim.T) * rim.k, col: rim.col }; },
    wave(now) { if (!wave) return null; const t = (now - wave.t) / 1100; return { x: wave.x, y: wave.y, r: 0.04 + 1.5 * t, k: (1 - t) ** 1.4, col: wave.col }; },
    lift(now) { return sky ? soft((now - sky.t) / 1000, 0.3, sky.T) : 0; },
    busy() { return sparks.length > 0 || !!rim || !!sky || !!wave; },
    get trailing() { return tail.length > 1 && tail[0].v > HARD * 0.8; },
    get tail() { return tail; }, get sparks() { return sparks; }, get heat() { return SIDE[kicker] || VIOLET; },
  };
}

// ---------------------------------------------------------------------------------------------

const N = 9, MAXV = 3600; // floats a corner, corners at most
const VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aP; layout(location = 1) in vec3 aK; layout(location = 2) in vec3 aQ; uniform mat4 uVP; out vec3 vK, vQ;
void main() { vK = aK; vQ = aQ; gl_Position = uVP * vec4(aP, 1.0); }`;
const FS = `#version 300 es
precision highp float;
in vec3 vK, vQ; out vec4 o;
void main() { // vQ.z 0 a soft spark or a slice of the tail, 1 a star, 2 a flare
  float d = dot(vQ.xy, vQ.xy), e = max(1.0 - d, 0.0), body = e * e, hot = exp(-d * 14.0);
  if (vQ.z > 1.5) { body = e * e * 0.55 * exp(-d * 2.0) + hot * 0.6; hot = exp(-d * 60.0); }
  else if (vQ.z > 0.5) { body = exp(-d * 9.0) + 0.7 * (exp(-abs(vQ.x) * 5.0 - vQ.y * vQ.y * 260.0) + exp(-abs(vQ.y) * 5.0 - vQ.x * vQ.x * 260.0)) * e; hot = exp(-d * 40.0); }
  float l = max(vK.r, max(vK.g, vK.b)); o = vec4(vK * body + vec3(l) * hot * 0.6, 0.0);
}`;
const VS_FLAT = `#version 300 es
precision highp float;
uniform mat4 uVP; uniform vec3 uHalf; out vec2 vP;
void main() { vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0; vP = c * uHalf.xy; gl_Position = uVP * vec4(vP, uHalf.z, 1.0); }`;
const FS_RIM = `#version 300 es
precision highp float;
in vec2 vP; out vec4 o; uniform vec3 uCol; uniform vec4 uAt;
void main() { vec2 q = abs(vP) - uAt.xy; float s = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0), d = abs(s);
  float g = exp(-d * 190.0) * 0.6 + exp(-d * 45.0) * 0.5 + exp(-d * 13.0) * 0.30; g *= smoothstep(0.24, 0.14, d); o = vec4((uCol * g + vec3(exp(-d * 330.0)) * 0.10) * uAt.w, 0.0); }`;
const FS_WAVE = `#version 300 es
precision highp float;
in vec2 vP; out vec4 o; uniform vec3 uCol; uniform vec4 uAt;
void main() { float d = length(vP - uAt.xy) - uAt.z, a = abs(d); float g = exp(-a * a * 5200.0) * 0.85 + exp(-a * 26.0) * 0.30 + (d < 0.0 ? 0.10 * exp(d * 5.0) : 0.0); o = vec4((uCol * g + vec3(0.3) * exp(-a * a * 26000.0)) * uAt.w, 0.0); }`;

export function createFxGL(kit) {
  const gl = kit.gl, prog = kit.program(VS, FS), pRim = kit.program(VS_FLAT, FS_RIM), pWave = kit.program(VS_FLAT, FS_WAVE), data = new Float32Array(MAXV * N);
  const vao = gl.createVertexArray(), buf = gl.createBuffer(), none = gl.createVertexArray();
  gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
  for (let i = 0; i < 3; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, N * 4, i * 12); }
  gl.bindVertexArray(null);
  let n = 0, eye = [0, 0, 2];
  const put = (p, k, x, y, kind) => { if (n < MAXV) { data.set([p[0], p[1], p[2], k[0], k[1], k[2], x, y, kind], n * N); n++; } };
  const quad = (c, a, b, col, kind) => { const q = (i, j) => put([0, 1, 2].map((k) => c[k] + a[k] * i + b[k] * j), col, i, j, kind); q(-1, -1); q(1, -1); q(-1, 1); q(-1, 1); q(1, -1); q(1, 1); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); }, facing = (p) => unit([0, 1, 2].map((i) => eye[i] - p[i]));

  function ribbon(pts) { // [{ p, w, col }], a flat strip turned to the eye; its ends are dark
    let was = null;
    pts.forEach((q, i) => {
      const a = pts[Math.max(0, i - 1)].p, b = pts[Math.min(pts.length - 1, i + 1)].p, x = scale(unit(cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], facing(q.p))), q.w);
      const e = { l: q.p.map((v, k) => v - x[k]), r: q.p.map((v, k) => v + x[k]), c: q.col };
      if (was) { put(was.l, was.c, -1, 0, 0); put(was.r, was.c, 1, 0, 0); put(e.l, e.c, -1, 0, 0); put(e.l, e.c, -1, 0, 0); put(was.r, was.c, 1, 0, 0); put(e.r, e.c, 1, 0, 0); }
      was = e;
    });
  }
  function tail(fx, R) {
    const t = fx.tail; if (t.length < 2) return;
    const wide = [], core = [], s0 = t[0].s;
    for (let i = 0; i < t.length; i++) for (let j = 0, SUB = i === t.length - 1 ? 1 : clamp(Math.ceil((t[i].s - t[i + 1].s) / 0.008), 1, 18); j < SUB; j++) {
      const a = t[i], b = t[Math.min(i + 1, t.length - 1)], f = j / SUB, m = (k) => a[k] + (b[k] - a[k]) * f, back = s0 - m('s'), old = Math.max(m('age') / TAIL_S, back / TAIL_M); if (old >= 1) break;
      const p = [m('x'), m('y'), R], hot = clamp((m('v') - HARD * 0.8) / 3, 0, 1), k = (1 - old) ** 1.5 * hot * Math.min(1, back / 0.012);
      wide.push({ p, w: R * (1.9 + 1.0 * old), col: scale(mix(fx.heat, VIOLET, old * 0.6), k * 0.62) });
      core.push({ p, w: R * (0.98 - 0.8 * old), col: scale(mix(mix(GOLD, WHITE, 0.45), fx.heat, Math.min(1, old * 1.8)), k * 1.0) });
    }
    if (core.length > 1) { ribbon(wide); ribbon(core); }
  }
  function sparks(list, now) {
    for (const s of list) {
      const t = (now - s.t) / 1000, f = t / s.T; if (f < 0 || f >= 1) continue;
      const drag = (1 - Math.exp(-t * 3)) / 3, p = [s.p[0] + s.v[0] * drag, s.p[1] + s.v[1] * drag, s.p[2] + s.v[2] * drag - 0.5 * s.g * t * t], T = facing(p), u = unit([-T[1], T[0], 0.0001]);
      if (p[2] < 0.004 && Math.abs(p[0]) < HW) p[2] = 0.004 + (0.004 - p[2]) * 0.4; // off the glass again
      if (s.flare) { const k = Math.sin(Math.PI * Math.sqrt(f)), z = s.size * (0.55 + 0.6 * f); quad(p, scale(u, z), scale(cross(T, u), z), scale(s.col, k * 0.8), 2); continue; }
      const v = [s.v[0], s.v[1], s.v[2] - s.g * t], k = (1 - f) ** 1.3 * Math.min(1, t / 0.02), dt = v[0] * T[0] + v[1] * T[1] + v[2] * T[2]; let a = v.map((c, i) => c - T[i] * dt); const l = Math.hypot(...a) || 1e-6; a = scale(a, 1 / l);
      if (s.star) { const z = s.size * 3.4 * (0.6 + 0.4 * k); quad(p, scale(u, z), scale(cross(T, u), z), scale(s.col, k), 1); } else quad(p, scale(a, s.size + clamp(l * Math.exp(-t * 3) * 0.016, 0, 0.03)), scale(cross(T, a), s.size * 0.8), scale(s.col, k), 0);
    }
  }
  return {
    fill(fx, lay, now, R) { n = 0; eye = lay.eye; tail(fx, R); sparks(fx.sparks, now); if (n) { gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, n * N); } },
    draw(vp) { if (!n) return; prog.use(); gl.uniformMatrix4fv(prog.u.uVP, false, vp); gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLES, 0, n); },
    /** The wave over the playfield and the neon's pulse. */
    over(vp, fx, now, lay) {
      gl.bindVertexArray(none);
      const w = fx.wave(now), r = fx.rim(now), go = (p, half, at, col) => { p.use(); gl.uniformMatrix4fv(p.u.uVP, false, vp); gl.uniform3fv(p.u.uHalf, half); gl.uniform4fv(p.u.uAt, at); gl.uniform3fv(p.u.uCol, col); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };
      if (w) go(pWave, [HW, lay.FL, 0.0006], [w.x, w.y, w.r, w.k], w.col);
      if (r && r.k > 0.002) { const X = HW + TABLE.RAIL / 2, Y = lay.OY - 0.016; go(pRim, [X + 0.24, Y + 0.24, TABLE.WALL_H + 0.0062], [X, Y, 0, r.k], r.col); }
    },
  };
}
