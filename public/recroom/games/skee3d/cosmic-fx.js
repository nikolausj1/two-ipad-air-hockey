// Skee Ball in 3D, Cosmic only: the light the balls leave behind. A short trail behind a rolling ball (fire behind
// the sun), a ring of light where one drops in a pocket, a larger burst for a 100, the largest for the sun, and the
// sun's own light going out in the pocket it fell in. No DOM, no clock of its own: it runs under plain node.
//
//   const fx = createFx();
//   fx.watch(nowS, balls);                       once a frame: the scene's balls [{ p, wood }]
//   fx.drop(nowS, { at, ring, value, wood });    a ball dropped: at [x, y, z] in the machine's frame
//   fx.trails                                    [{ wood, n, p: Float32Array xyz, t: Float32Array }] newest first
//   fx.each(nowS, put)                           put(effect, 0..1)
//   fx.ember(nowS, out)                          the sun's light left in a pocket: out [x, y, z, strength]
//   fx.clear();

import { ballKind, SUN } from './cosmic-balls.js';

export const TRAIL_N = 40; // points a trail keeps
export const TRAIL_S = { moon: 0.34, sun: 0.62 }; // s it lasts
export const LIFE = { ring: 0.8, burst: 1.25, nova: 1.9 }; // s
const MIN_V = 0.35; // m/s: a ball carried slowly in the hand leaves nothing
const JUMP = 0.35; // m between frames: put somewhere else, not rolled there

export function createFx() {
  const trails = [];
  for (let i = 0; i < 3; i++) trails.push({ wood: -1, n: 0, p: new Float32Array(TRAIL_N * 3), t: new Float32Array(TRAIL_N), last: [0, 0, 0], seen: -1 });
  let live = [];
  let last = -1;
  const ember = { x: 0, y: 0, z: 0, t0: -99 };

  function slot(wood) {
    let free = null;
    for (const s of trails) {
      if (s.wood === wood) return s;
      if (!free || s.seen < free.seen) free = s;
    }
    free.wood = wood;
    free.n = 0;
    free.seen = -1;
    return free;
  }

  function push(s, p, t) {
    const n = Math.min(s.n, TRAIL_N - 1);
    s.p.copyWithin(3, 0, n * 3);
    s.t.copyWithin(1, 0, n);
    s.p[0] = p[0]; s.p[1] = p[1]; s.p[2] = p[2];
    s.t[0] = t;
    s.n = n + 1;
  }

  return {
    trails,
    watch(t, balls) {
      if (t === last) return;
      const dt = t - last;
      const fresh = last < 0 || dt > 0.4 || dt < 0; // back from a hidden page or a new game: nothing just moved
      last = t;
      for (const b of balls) {
        if (!b || !b.p) continue;
        const wood = b.wood | 0;
        const s = slot(wood);
        const d = Math.hypot(b.p[0] - s.last[0], b.p[1] - s.last[1], b.p[2] - s.last[2]);
        if (s.seen < 0 || fresh || t - s.seen > 0.2 || d > JUMP) s.n = 0;
        else if (d / dt > MIN_V) push(s, b.p, t);
        s.last[0] = b.p[0]; s.last[1] = b.p[1]; s.last[2] = b.p[2];
        s.seen = t;
      }
      for (const s of trails) {
        const keep = ballKind(s.wood) === SUN ? TRAIL_S.sun : TRAIL_S.moon;
        while (s.n && t - s.t[s.n - 1] > keep) s.n--;
      }
      live = live.filter((f) => t - f.t0 < LIFE[f.kind]);
    },
    drop(t, { at, ring, value, wood }) {
      const sun = ballKind(wood) === SUN;
      const kind = sun ? 'nova' : value >= 100 ? 'burst' : 'ring';
      live.push({ kind, at: [at[0], at[1], at[2]], ring, value, wood, t0: t, seed: ((Math.abs(Math.round(at[0] * 991 + at[1] * 577)) + (wood | 0) * 37) % 97) / 97 });
      if (live.length > 6) live.shift();
      if (sun) { ember.x = at[0]; ember.y = at[1]; ember.z = at[2]; ember.t0 = t; }
    },
    each(t, put) {
      for (const f of live) {
        const e = (t - f.t0) / LIFE[f.kind];
        if (e >= 0 && e < 1) put(f, e);
      }
    },
    ember(t, out) {
      const e = t - ember.t0;
      out[0] = ember.x; out[1] = ember.y; out[2] = ember.z;
      out[3] = e < 0 || e > 2.4 ? 0 : Math.min(1, e * 12) * 1.9 * Math.exp(-e * 2.1) * (1 - smooth(1.6, 2.4, e));
      return out;
    },
    get busy() { return live.length > 0; },
    clear() {
      live = [];
      last = -1;
      ember.t0 = -99;
      for (const s of trails) { s.n = 0; s.wood = -1; s.seen = -1; }
    },
  };
}

function smooth(a, b, v) {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
