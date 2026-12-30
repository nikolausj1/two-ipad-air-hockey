// Ping Pong, the view: Cosmic's effects, which are light and nothing else. The ball's tail, star sparks off a
// hit and a bounce, the glow of the table's rim on a point, shooting stars and a burst at the end of a match.
//
//   const fx = createFx({ sgn, eye })     what is going on (no GL: it outlives a lost context)
//   fx.event(ev, now)                     a sim event, world axes
//   fx.step(state, axis, dt, now)         once a frame: the ball's tail grows, a bounce's sparks take its new course
//   fx.rim(now) -> { k, col } | null      the point's pulse, 0..1
//   fx.lift(now) -> 0..1                  how far the sky is lifted
//   fx.busy(now)                          something here still moves
//   const g = createFxGL(kit, head)       its programs and buffer
//   g.fill(fx, view, now, R); g.draw(vp, above, near)     near: what is this side of the net
//
// Every spark is worked out from its birth and the time, from numbers drawn from the event itself, so two
// devices seen from above make the same burst and it meets at the seam. Everything is added light (no alpha):
// it can never cover the ball or a paddle, which are drawn after it.

import { COURT } from './court.js';
import { ABOVE_EYE } from './view-layout.js';

const HX = COURT.W / 2, HY = COURT.L / 2;
const PINK = [1.0, 0.16, 0.62], CYAN = [0.10, 0.72, 1.0], WHITE = [1, 1, 1], VIOLET = [0.42, 0.30, 1.0];
const SIDE = { host: [1.0, 0.14, 0.34], guest: [0.10, 0.50, 1.0] }; // the score's colours
export const SMASH = 8.5; // m/s off the paddle: a really hard hit
const TAIL_S = 0.25, TAIL_M = 0.95; // the tail is no older and no longer than this
const PULSE = 1.15, WIN = 1.95; // s
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
const soft = (t, up, T) => (t <= 0 || t >= T ? 0 : t < up ? 0.5 - 0.5 * Math.cos((Math.PI * t) / up) : 0.5 + 0.5 * Math.cos((Math.PI * (t - up)) / (T - up)));
function dice(seed) { let s = (seed * 2654435761) >>> 0 || 1; return () => { s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0; return ((s ^ (s >>> 13)) >>> 0) / 4294967296; }; }

export function createFx({ sgn }) {
  let tail = []; // { x, y, z, age, s (metres travelled), side, top }, newest first
  let far = 0, rim = null, sky = null, bounce = null, wave = null, count = 1, last = null;
  const sparks = []; // { t, T, p, v, g, size, len, col, star }
  const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const calm = () => !!(mq && mq.matches);

  function burst(n, now, p, dir, { fast, spread, up, life, size, cols, g = 2.2, seed }) {
    const r = dice(seed);
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2, z = r() * 2 - 1, q = Math.sqrt(1 - z * z), k = 0.35 + 0.65 * r();
      const v = [dir[0] + Math.cos(a) * q * spread * sgn, dir[1] + Math.sin(a) * q * spread * sgn, // the dice are thrown in world axes: one burst for both devices
        dir[2] + z * spread * 0.8 + up].map((c) => c * k * fast);
      sparks.push({ t: now, T: life * (0.55 + 0.45 * r()), p, v, g, size: size * (0.6 + 0.7 * r()), col: mix(cols[i % cols.length], WHITE, 0.25 * r()), star: i % 3 === 0 });
    }
    if (sparks.length > 160) sparks.splice(0, sparks.length - 160);
  }

  return {
    calm, sgn,
    event(ev, now) {
      const X = (ev.x || 0) * sgn, Y = (ev.y || 0) * sgn;
      if (ev.k === 'hit' && ev.ball) {
        const b = ev.ball, v = [b.vx * sgn, b.vy * sgn, b.vz], l = Math.hypot(...v) || 1, pace = clamp(((ev.speed || l) - 3.5) / 6, 0, 1);
        if (calm()) return;
        const p = [b.x * sgn, b.y * sgn, b.z], d = v.map((c) => (c / l) * 0.75), c = SIDE[ev.side] || CYAN;
        burst(Math.round(7 + 15 * pace), now, p, d, { fast: 1.1 + 2.1 * pace, spread: 0.75, up: 0.12, life: 0.24 + 0.16 * pace, size: 0.0075 + 0.004 * pace, cols: [c, WHITE, VIOLET], seed: (ev.n || 1) * 31 + (ev.side === 'host' ? 7 : 3) + Math.round(b.vy * 3) });
        if ((ev.speed || 0) >= SMASH) {
          sparks.push({ t: now, T: 0.30, p, v: [0, 0, 0], g: 0, size: 0.21, col: mix(c, WHITE, 0.35), flare: true });
          return { ring: { x: p[0], y: p[1], r: 1.15, T: 620, col: mix(c, CYAN, 0.35) } };
        }
      } else if (ev.k === 'bounce') bounce = { t: now, x: X, y: Y, speed: ev.speed || 2 };
      else if (ev.k === 'net') { if (!calm()) wave = { t: now, x: X }; }
      else if (ev.k === 'point') rim = { t: now, col: SIDE[ev.to] || CYAN, T: PULSE, k: calm() ? 0.45 : 1 };
      else if (ev.k === 'over') {
        const col = SIDE[ev.winner] || CYAN;
        rim = { t: now, col, T: calm() ? PULSE : WIN, k: calm() ? 0.45 : 1.25 };
        if (calm()) return;
        sky = { t: now };
        burst(96, now, [0, 0, 0.42], [0, 0, 0.2], { fast: 2.7, spread: 1.0, up: 0.3, life: 1.6, size: 0.019, cols: [col, WHITE, PINK, CYAN], g: 1.7, seed: 77 });
      }
      if (ev.k === 'point' && !calm()) sky = { t: now };
      count++;
      return undefined;
    },

    /** dt: seconds of the match's clock while the ball is live, of the wall's when it is not. axis: view.js. */
    step(state, w, dt, now) {
      const b = state.ball, on = !!(b && b.live) && !calm();
      const d = dt > 0 && dt < 0.2 ? dt : dt >= 0.2 ? 1 : 0;
      for (const q of tail) q.age += d;
      if (on) {
        const x = b.x * sgn, y = b.y * sgn, z = b.z, hop = last ? Math.hypot(x - last[0], y - last[1], z - last[2]) : 0;
        if (!last || hop > 0.7) { tail = []; }
        if (!last || hop > 1e-4) {
          far += hop > 0.7 ? 0 : hop;
          // spin that rolls the ball along its way (top), and across it (side: which way it will curve)
          const vx = b.vx * sgn, vy = b.vy * sgn, h = Math.hypot(vx, vy) || 1;
          const top = (-vy * w[0] + vx * w[1]) / h, side = w[2];
          // w x v, level, to the right of the way it goes: how it curves
          tail.unshift({ x, y, z, age: 0, s: far, rx: vy / h, ry: -vx / h, side: clamp(-side / 130, -1, 1), top: clamp((top - 60) / 140, 0, 1), v: Math.hypot(vx, vy, b.vz) });
        }
        last = [x, y, z];
      } else last = null;
      while (tail.length && (tail[tail.length - 1].age > TAIL_S || tail.length > 60)) tail.pop();
      if (bounce && b) {
        const q = bounce, v = [b.vx * sgn, b.vy * sgn], h = Math.hypot(...v) || 1, spin = Math.hypot(...w);
        bounce = null;
        if (!calm()) burst(Math.round(3 + clamp(spin / 22, 0, 9)), q.t, [q.x, q.y, 0.012], [(v[0] / h) * 0.9, (v[1] / h) * 0.9, 0.15], { fast: 0.7 + clamp(spin / 200, 0, 1) * 0.9, spread: 0.42, up: 0.45, life: 0.32, size: 0.0065, cols: [CYAN, WHITE, PINK], g: 4, seed: Math.round(q.x * sgn * 40) + Math.round(q.y * sgn * 40) * 97 + 5000 });
      }
      for (let i = sparks.length - 1; i >= 0; i--) if (now - sparks[i].t > sparks[i].T * 1000) sparks.splice(i, 1);
      if (wave && now - wave.t > 700) wave = null;
      if (rim && now - rim.t > rim.T * 1000) rim = null;
      if (sky && now - sky.t > (rim ? rim.T : PULSE) * 1000) sky = null;
    },
    rim(now) { if (!rim) return null; const t = (now - rim.t) / 1000; return { k: soft(t, 0.22, rim.T) * rim.k, col: rim.col }; },
    lift(now) { return sky ? soft((now - sky.t) / 1000, 0.3, PULSE) : 0; },
    /** Moving by the wall clock. (The tail moves by the match's, and stands still with it.) */
    busy() { return sparks.length > 0 || !!rim || !!sky || !!bounce || !!wave; },
    get trailing() { return tail.length > 1; },
    get tail() { return tail; }, get wave() { return wave; }, get sparks() { return sparks; },
    /** Shooting stars: only after the last point. */
    stars(now) { return rim && rim.T === WIN ? (now - rim.t) / 1000 : -1; },
  };
}

// ---------------------------------------------------------------------------------------------

const N = 12, MAXV = 7200; // floats a corner, corners at most
const VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aP; layout(location = 1) in vec3 aC; layout(location = 2) in vec3 aK; layout(location = 3) in vec3 aQ;
uniform mat4 uVP; uniform float uAbove, uEyeY; out vec3 vK, vQ;
void main() {
  vec3 P = aP; vK = aK; vQ = aQ;
  if (uAbove > 0.5) { // as a ball or a paddle is placed: straight over its spot (view-live.js WARP)
    float k = aC.z < 0.0 ? ${ABOVE_EYE.toFixed(1)} / (${ABOVE_EYE.toFixed(1)} - aC.z) : 1.0, s = aC.z < 0.0 ? k : 1.0 / (1.0 - min(aC.z, 1.1) / 1.9);
    vec2 e = vec2(0.0, uEyeY);
    P.xy = e + ((aC.xy - e) * k + (P.xy - aC.xy) * s) * (${ABOVE_EYE.toFixed(1)} - P.z) / ${ABOVE_EYE.toFixed(1)};
  }
  gl_Position = uVP * vec4(P, 1.0);
}`;
const FS = `#version 300 es
precision highp float;
in vec3 vK, vQ; out vec4 o;
void main() { // vQ.z 0 a soft spark or a slice of the tail, 1 a star, 2 a flare
  float d = dot(vQ.xy, vQ.xy), e = max(1.0 - d, 0.0);
  float body = e * e, hot = exp(-d * 14.0);
  if (vQ.z > 1.5) { body = e * e * 0.55 * exp(-d * 2.0) + hot * 0.6; hot = exp(-d * 60.0); }
  else if (vQ.z > 0.5) { body = exp(-d * 9.0) + 0.7 * (exp(-abs(vQ.x) * 5.0 - vQ.y * vQ.y * 260.0) + exp(-abs(vQ.y) * 5.0 - vQ.x * vQ.x * 260.0)) * e; hot = exp(-d * 40.0); }
  float l = max(vK.r, max(vK.g, vK.b));
  o = vec4(vK * body + vec3(l) * hot * 0.6, 0.0);
}`;
const VS_RIM = `#version 300 es
precision highp float;
uniform mat4 uVP; out vec2 vP;
void main() { vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0; vP = c * vec2(${(HX + 0.42).toFixed(3)}, ${(HY + 0.42).toFixed(3)}); gl_Position = uVP * vec4(vP, 0.0, 1.0); }`;
const FS_RIM = `#version 300 es
precision highp float;
in vec2 vP; out vec4 o; uniform vec3 uCol; uniform float uK;
void main() { vec2 q = abs(vP) - vec2(${HX.toFixed(4)}, ${HY.toFixed(4)}); float s = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0), d = abs(s + 0.006);
  float g = exp(-d * 95.0) * 0.5 + exp(-d * 22.0) * 0.42 + exp(-d * 7.0) * 0.24; g *= smoothstep(0.42, 0.25, s);
  o = vec4((uCol * g + vec3(exp(-d * 180.0)) * 0.06) * uK, 0.0); }`;

export function createFxGL(kit) {
  const gl = kit.gl, prog = kit.program(VS, FS), pRim = kit.program(VS_RIM, FS_RIM), data = new Float32Array(MAXV * N);
  const vao = gl.createVertexArray(), buf = gl.createBuffer(), none = gl.createVertexArray();
  gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
  for (let i = 0; i < 4; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, N * 4, i * 12); }
  gl.bindVertexArray(null);
  let n = 0, split = 0, eye = [0, 0, 5], above = true;
  const put = (p, c, k, x, y, kind) => { if (n >= MAXV) return; data.set([p[0], p[1], p[2], c[0], c[1], c[2], k[0], k[1], k[2], x, y, kind], n * N); n++; };
  function quad(c, a, b, col, kind) {
    const q = (i, j) => put([0, 1, 2].map((k) => c[k] + a[k] * i + b[k] * j), c, col, i, j, kind);
    q(-1, -1); q(1, -1); q(-1, 1); q(-1, 1); q(1, -1); q(1, 1);
  }
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
  const facing = (p) => (above ? [0, 0, 1] : unit([0, 1, 2].map((i) => eye[i] - p[i])));
  const scale = (a, k) => a.map((v) => v * k);

  function ribbon(pts) { // [{ p, w, col }], a flat strip turned to the eye; its ends are dark
    let was = null;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)].p, b = pts[Math.min(pts.length - 1, i + 1)].p, q = pts[i];
      const x = scale(unit(cross([b[0] - a[0], b[1] - a[1], above ? 0 : b[2] - a[2]], facing(q.p))), q.w);
      const e = { l: [q.p[0] - x[0], q.p[1] - x[1], q.p[2] - x[2]], r: [q.p[0] + x[0], q.p[1] + x[1], q.p[2] + x[2]], q };
      if (was) {
        const A = was, B = e;
        put(A.l, A.q.p, A.q.col, -1, 0, 0); put(A.r, A.q.p, A.q.col, 1, 0, 0); put(B.l, B.q.p, B.q.col, -1, 0, 0);
        put(B.l, B.q.p, B.q.col, -1, 0, 0); put(A.r, A.q.p, A.q.col, 1, 0, 0); put(B.r, B.q.p, B.q.col, 1, 0, 0);
      }
      was = e;
    }
  }

  function tail(t, R, near) {
    if (t.length < 2) return;
    const core = [], s1 = [], s2 = [], s0 = t[0].s;
    for (let i = 0; i < t.length; i++) for (let j = 0, SUB = i === t.length - 1 ? 1 : clamp(Math.ceil((t[i].s - t[i + 1].s) / 0.012), 1, 16); j < SUB; j++) {
      const a = t[i], b = t[Math.min(i + 1, t.length - 1)], f = j / SUB, m = (k) => a[k] + (b[k] - a[k]) * f;
      const back = s0 - m('s'), old = Math.max(m('age') / TAIL_S, back / TAIL_M);
      if (old >= 1) continue;
      const y = m('y'); if ((y < 0) !== near) { flush(); continue; }
      const side = m('side'), top = m('top'), fade = (1 - old) ** 1.6 * Math.min(1, back / 0.05) * clamp((m('v') - 1) / 4, 0, 1);
      // the tail swings out on the far side of the curve that is coming
      const swing = -side * 0.10 * old * old, rx = m('rx'), ry = m('ry'), p = [m('x') + rx * swing, y + ry * swing, m('z')];
      const heat = mix(mix(VIOLET, CYAN, 0.55), [1.0, 0.42, 0.22], top * 0.95);
      core.push({ p, w: R * (0.85 - 0.6 * old) * (1 + 0.35 * top), col: scale(heat, fade * (0.42 + 0.55 * top)) });
      const tw = clamp(Math.abs(side) * 1.6 - 0.15, 0, 1);
      if (tw > 0) for (const [list, ph, c] of [[s1, 0, PINK], [s2, Math.PI, CYAN]]) {
        const a2 = ph + Math.sign(side) * m('s') * (Math.PI * 2) / 0.24, r = (0.014 + 0.034 * tw) * Math.min(1, back / 0.12), u = Math.cos(a2) * r;
        const q = [p[0] + rx * u, p[1] + ry * u, p[2] + Math.sin(a2) * r];
        list.push({ p: q, w: 0.0062 + 0.002 * tw, col: scale(c, fade * tw * (0.75 + 0.35 * Math.sin(a2))) });
      }
    }
    flush();
    function flush() { for (const l of [core, s1, s2]) { if (l.length > 1) ribbon(l); l.length = 0; } }
  }

  function sparks(list, now, near) {
    for (const s of list) {
      const t = (now - s.t) / 1000, f = t / s.T;
      if (f < 0 || f >= 1) continue;
      const drag = (1 - Math.exp(-t * 3)) / 3, p = [s.p[0] + s.v[0] * drag, s.p[1] + s.v[1] * drag, s.p[2] + s.v[2] * drag - 0.5 * s.g * t * t];
      if ((p[1] < 0) !== near) continue;
      if (p[2] < 0.006 && Math.abs(p[0]) < HX && Math.abs(p[1]) < HY && s.p[2] > 0) p[2] = 0.006 + (0.006 - p[2]) * 0.4; // off the glass again
      const T = facing(p);
      if (s.flare) {
        const u = above ? [1, 0, 0] : unit([-T[1], T[0], 0]), k = Math.sin(Math.PI * Math.sqrt(f)), z = s.size * (0.55 + 0.6 * f);
        quad(p, scale(u, z), scale(cross(T, u), z), scale(s.col, k * 0.8), 2); continue;
      }
      const v = [s.v[0], s.v[1], s.v[2] - s.g * t], k = (1 - f) ** 1.3 * Math.min(1, t / 0.02);
      let a = [0, 1, 2].map((i) => v[i] - T[i] * (v[0] * T[0] + v[1] * T[1] + v[2] * T[2])); const l = Math.hypot(...a) || 1e-6; a = scale(a, 1 / l);
      if (s.star) { const u = above ? [1, 0, 0] : unit([-T[1], T[0], 0]), z = s.size * 3.4 * (0.6 + 0.4 * k); quad(p, scale(u, z), scale(cross(T, u), z), scale(s.col, k), 1); }
      else quad(p, scale(a, s.size + clamp(l * Math.exp(-t * 3) * 0.018, 0, 0.05)), scale(cross(T, a), s.size * 0.8), scale(s.col, k), 0);
    }
  }

  /** The light that runs out along the net's tape from where the ball touched it (the threads: view-live.js). */
  function shimmer(q, now) {
    if (!q) return;
    const t = (now - q.t) / 1000, k = Math.max(0, 1 - t / 0.7) ** 1.3 * Math.min(1, t / 0.03);
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) {
      const x = q.x + s * (t * 2.6 - i * 0.11), X = HX + COURT.NET_OVER;
      if (Math.abs(x) > X || (x - q.x) * s < 0) continue;
      const p = [x, 0, COURT.NET_H], T = facing(p), a = [1, 0, 0];
      quad(p, scale(a, 0.11), scale(unit(cross(T, a)), i ? 0.022 : 0.034), scale(mix(CYAN, PINK, clamp(t * 1.6, 0, 1)), k * (1 - i * 0.28)), 0);
    }
  }

  // [when, x, y, z, dx, dy, dz]: across over the table (Above), over the far side (Behind)
  const FALL = [[0.10, -1.5, 2.0], [0.42, 0.9, 2.5], [0.68, -0.4, 1.2], [0.95, 1.5, 1.7], [1.18, -1.2, 2.8]];
  function falling(t, sgn) {
    if (t < 0) return;
    FALL.forEach(([t0, x, y], i) => {
      const k = (t - t0) / 0.7; if (k <= 0 || k >= 1) return;
      const f = above ? sgn : 1, dir = (i % 2 ? -1 : 1) * f, up = (i % 2 ? -1 : 1) * f, g = Math.sin(Math.PI * k);
      const p = above ? [x * 0.6 * f + dir * 1.5 * k, up * (y * 0.75 - 1.7 * k), 0.35] : [x + dir * 1.9 * k, 3.1, 0.1 + 0.42 * y - 0.75 * k];
      const d = unit(above ? [dir * 1.5, -up * 1.7, 0] : [dir * 1.9, 0, -0.75]), pts = [];
      for (let j = 0; j <= 10; j++) { const f = j / 10; pts.push({ p: p.map((c, q) => c - d[q] * f * 0.75), w: 0.013 * (1 - 0.8 * f), col: scale(mix(WHITE, i % 2 ? PINK : CYAN, Math.min(1, f * 2)), g * (1 - f) ** 1.5) }); }
      ribbon(pts);
      const T = facing(p), u = above ? [1, 0, 0] : unit([-T[1], T[0], 0]);
      quad(p, scale(u, 0.09), scale(cross(T, u), 0.09), scale(WHITE, g * 0.9), 1);
    });
  }

  return {
    fill(fx, lay, now, R) {
      n = 0; eye = lay.eye; above = lay.view === 0;
      falling(fx.stars(now), fx.sgn); tail(fx.tail, R, false); sparks(fx.sparks, now, false); split = n;
      tail(fx.tail, R, true); shimmer(fx.wave, now); sparks(fx.sparks, now, true);
      if (n) { gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, n * N); }
    },
    draw(vp, near) {
      const a = near ? split : 0, c = near ? n - split : split;
      if (!c) return;
      prog.use(); gl.uniformMatrix4fv(prog.u.uVP, false, vp); gl.uniform1f(prog.u.uAbove, above ? 1 : 0); gl.uniform1f(prog.u.uEyeY, eye[1]);
      gl.depthMask(false); gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLES, a, c); gl.depthMask(true);
    },
    rim(vp, r) {
      pRim.use(); gl.uniformMatrix4fv(pRim.u.uVP, false, vp); gl.uniform3fv(pRim.u.uCol, r.col); gl.uniform1f(pRim.u.uK, r.k);
      gl.bindVertexArray(none); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
  };
}
