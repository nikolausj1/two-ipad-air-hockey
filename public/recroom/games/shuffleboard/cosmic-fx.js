// Shuffleboard, Cosmic only: the light the pucks leave behind. A trail behind a sliding puck, a ring where
// two knock, a star burst for one that comes to rest in the 3, a fizzle for one that drops in the gutter.
//
// It only watches the frames the view is given (the pucks' places and states); the physics and the turns
// never hear of it. Everything it makes lies under the pucks. Both views draw what it lists:
//
//   const fx = createFx();
//   fx.watch(geo, frame);          // once a frame
//   fx.each(nowMs, put);           // put(kind, x, y, size, turn, alpha, seat): kind 'ring' | 'burst' | 'spark' | 'glow'
//   fx.trails(nowMs, put);         // put(pts, n, seat): pts [x, y, age 0..1, ...], newest first
//   fx.live(nowMs)                 // whether anything is still to be drawn

import { ST } from './sim.js';
import { puckValue } from './rules.js';

const TAU = Math.PI * 2;
const TRAIL_MS = 380;
const TRAIL_N = 26;
const LIFE = { knock: 520, three: 950, fizz: 620 };
const MIN_KNOCK = 60; // lane px a second

export function createFx() {
  const seen = new Map(); // id -> { x, y, vx, vy, st, owner, tr: [x, y, t, ...] }
  let fx = []; // { kind, x, y, t0, seat, k, seed }
  let tails = []; // trails of pucks that are gone or stopped: they fade where they are
  let last = -1;
  let r = 45;

  function add(kind, x, y, t0, seat, k) {
    fx.push({ kind, x, y, t0, seat, k, seed: (Math.abs(Math.round(x * 13 + y * 7)) % 997) / 997 });
    if (fx.length > 16) fx.shift();
  }

  function knock(x, y, t, seat, speed) {
    // one ring for one meeting, however many frames the two stay close
    for (const f of fx) if (f.kind === 'knock' && t - f.t0 < 120 && Math.hypot(f.x - x, f.y - y) < r) return;
    add('knock', x, y, t, seat, Math.min(1, 0.35 + speed / 1800));
  }

  return {
    watch(geo, frame) {
      const t = frame.nowMs || 0;
      if (t === last) return;
      const fresh = last < 0 || t - last > 400 || t < last; // back from another view or a hidden page: nothing just happened
      last = t;
      r = geo.r;
      const pucks = frame.pucks || [];
      const alive = new Set();
      for (const p of pucks) {
        alive.add(p.id);
        let s = seen.get(p.id);
        const v = Math.hypot(p.vx || 0, p.vy || 0);
        if (!s) {
          s = { x: p.x, y: p.y, vx: p.vx || 0, vy: p.vy || 0, st: p.st, owner: p.owner, tr: [] };
          seen.set(p.id, s);
        } else if (!fresh) {
          if (s.st === ST.REST && p.st === ST.MOVING && v > MIN_KNOCK) {
            // struck: it leaves along the line between the two, so they met one radius back from where it lay
            knock(s.x - (p.vx / v) * r, s.y - (p.vy / v) * r, t, p.owner, v);
          } else if (s.st === ST.MOVING && p.st === ST.MOVING && v > MIN_KNOCK) {
            const u = Math.hypot(s.vx, s.vy);
            const turned = u > MIN_KNOCK && (s.vx * p.vx + s.vy * p.vy) / (u * v) < 0.985;
            if (turned) {
              for (const q of pucks) {
                if (q === p || q.st !== ST.MOVING) continue;
                if (Math.hypot(q.x - p.x, q.y - p.y) < r * 3.2) knock((p.x + q.x) / 2, (p.y + q.y) / 2, t, p.owner, v);
              }
            }
          }
          if (s.st !== ST.REST && p.st === ST.REST && puckValue(geo, p) >= 3) add('three', p.x, p.y, t, p.owner, 1);
          if (s.st !== ST.FALLING && p.st === ST.FALLING) add('fizz', p.x, p.y, t, p.owner, 1);
        }
        const tr = s.tr;
        const jump = Math.hypot(p.x - s.x, p.y - s.y) > r * 9; // put somewhere else: no trail across the table
        if (jump) tr.length = 0;
        if (p.st === ST.MOVING && v > 20) {
          tr.unshift(p.x, p.y, t);
          if (tr.length > TRAIL_N * 3) tr.length = TRAIL_N * 3;
        }
        while (tr.length && t - tr[tr.length - 1] > TRAIL_MS) tr.length -= 3;
        s.x = p.x; s.y = p.y; s.vx = p.vx || 0; s.vy = p.vy || 0; s.st = p.st; s.owner = p.owner;
      }
      for (const [id, s] of seen) {
        if (alive.has(id)) continue;
        if (s.tr.length > 6) tails.push(s);
        seen.delete(id);
      }
      tails = tails.filter((s) => s.tr.length > 6 && t - s.tr[2] < TRAIL_MS);
      fx = fx.filter((f) => t - f.t0 < LIFE[f.kind]);
    },

    live(t) {
      if (fx.length || tails.length) return true;
      for (const s of seen.values()) if (s.tr.length > 6 && t - s.tr[2] < TRAIL_MS) return true;
      return false;
    },

    trails(t, put) {
      const one = (s) => {
        const n = s.tr.length / 3;
        if (n < 2) return;
        const pts = [];
        for (let i = 0; i < n; i++) pts.push(s.tr[i * 3], s.tr[i * 3 + 1], Math.min(1, Math.max(0, (t - s.tr[i * 3 + 2]) / TRAIL_MS)));
        put(pts, n, s.owner === 0 ? 0 : 1);
      };
      for (const s of seen.values()) one(s);
      for (const s of tails) one(s);
    },

    each(t, put) {
      for (const f of fx) {
        const e = (t - f.t0) / LIFE[f.kind];
        if (e < 0 || e >= 1) continue;
        const out = 1 - (1 - e) * (1 - e) * (1 - e);
        const seat = f.seat === 0 ? 0 : 1;
        if (f.kind === 'knock') {
          put('ring', f.x, f.y, r * (1 + 5.2 * out * f.k), 0, (1 - e) * (1 - e) * f.k, 2);
          put('glow', f.x, f.y, r * 3.6 * f.k, 0, Math.max(0, 1 - e * 2.6) * 0.8, 2);
        } else if (f.kind === 'three') {
          const a = (1 - e) * (1 - e);
          put('burst', f.x, f.y, r * (2.4 + 5 * out), f.seed * TAU + e * 0.5, a, 3);
          put('ring', f.x, f.y, r * (2 + 4.6 * out), 0, a * 0.7, seat);
          for (let i = 0; i < 10; i++) {
            const g = f.seed * TAU + (i / 10) * TAU;
            const d = r * (1.1 + (1.9 + 1.5 * ((i * 0.37 + f.seed) % 1)) * out);
            put('spark', f.x + Math.cos(g) * d, f.y + Math.sin(g) * d, r * 0.75 * (1 - e * 0.6), g, a, i % 2 ? 3 : seat);
          }
        } else {
          // the fizzle: a few sparks that spit and go out, and a stutter of light
          const flick = Math.sin(e * 46 + f.seed * 20) > -0.25 ? 1 : 0.25;
          put('glow', f.x, f.y, r * 4.2, 0, (1 - e) * 0.55 * flick, seat);
          for (let i = 0; i < 9; i++) {
            const h = (i * 0.618 + f.seed) % 1;
            const g = h * TAU;
            const d = r * (0.9 + (0.5 + 1.1 * ((i * 0.29 + f.seed) % 1)) * out);
            put('spark', f.x + Math.cos(g) * d, f.y + Math.sin(g) * d, r * (0.3 + 0.35 * h) * (1 - e), g, (1 - e) * (Math.sin(e * 60 + i * 2.4) > -0.2 ? 0.9 : 0.15), seat);
          }
        }
      }
    },

    clear() { seen.clear(); fx = []; tails = []; last = -1; },
  };
}
