// Ping Pong: the computer player. It has a hand, not a cheat: it looks at the ball now and then, a
// moment late and a little wrong, moves a paddle whose speed and push are limited, and swings
// through where it thinks the ball will be. Its misses come from being late or mis-aimed. The dice
// (a small seeded generator in the bot itself) only choose what it means to do and how it misreads
// a ball; nothing is rolled at contact. The levels are TUNING.bot.

import { COURT, endOf, other } from './court.js';
import { TUNING } from './tuning.js';
import { DT, advance, aimX, bounce, clamp, len2, onTable, paceLimit } from './shot.js';

const SWING_MOST = 6; // m/s: the fastest any level swings
const HOME = 1.65; // m from the net: where it waits
const R = COURT.BALL_R;

/** Where and when the ball can be met: past its bounce, at `plane` or at the top if it dies sooner. */
function meetAt(ball, bounces, end, plane) {
  const b = { ...ball };
  let hops = bounces;
  let first = null; // the top of the hop
  let at = null;
  for (let i = 1; i < 480; i++) {
    const z0 = b.z;
    advance(b);
    if (z0 >= R && b.z < R && onTable(b.x, b.y)) {
      bounce(b, R, TUNING.bounce);
      if (b.y * end > 0 && ++hops > 1) break;
    }
    if (hops !== 1 || b.y * end < COURT.REACH_NEAR + 0.05) continue;
    if (!first || b.z > first.z) first = { t: i * DT, x: b.x, y: b.y, z: b.z };
    if (b.y * end >= plane) {
      at = { t: i * DT, x: b.x, y: b.y, z: b.z };
      break;
    }
    if (b.z < TUNING.lowest) break;
  }
  return at || first;
}

export function createBot({ side = 'guest', level = 'medium', seed = 1 } = {}) {
  const L = TUNING.bot[level] || TUNING.bot.medium;
  const end = endOf(side);
  const p = { x: 0, y: end * HOME, vx: 0, vy: 0 };
  let rnd = seed >>> 0 || 1;
  const rand = () => {
    rnd = (rnd + 0x6d2b79f5) >>> 0;
    let t = Math.imul(rnd ^ (rnd >>> 15), 1 | rnd);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const bell = () => rand() + rand() + rand() - 1.5; // about -1.5 to 1.5, mostly near 0

  let seen = -1; // the strike it is dealing with
  let wait = 0; // s until it has read it
  let look = 0; // s until the next look
  let plan = null; // { x, y, t, vx, vy }: where, when and how it means to meet the ball
  let mood = null; // the choices and misreadings for this ball
  let follow = 0; // s of follow-through left
  let serveIn = null; // s until it serves
  let serveAt = null;

  function newMood() {
    const b = bell();
    return {
      ex: b * (0.6 + 0.5 * b * b) * L.misread, // mostly close, now and then well off
      et: bell() * L.mistime,
      pace: Math.max(0.4, L.pace + bell() * L.paceVar),
      away: rand() < L.away,
      out: 0.6 + 0.4 * rand(),
      hand: rand() < 0.5 ? -1 : 1,
      aim: bell() * L.aimVar,
      rash: rand() < L.rash ? 0.3 + 0.9 * rand() : 0, // m/s over what the table will hold
    };
  }

  /** The stroke that sends a ball from (x, y) to `tx` at `pace`. */
  function strokeTo(x, y, tx, pace) {
    let lo = -1.6 * (pace + 0.5);
    let hi = -lo;
    const gap = Math.abs(y) + 1;
    for (let i = 0; i < 18; i++) {
      const m = (lo + hi) / 2;
      if (aimX(x, pace, m, gap) < tx) lo = m;
      else hi = m;
    }
    return { vx: clamp((lo + hi) / 2, -3, 3), vy: -end * pace };
  }

  function choose(s, x, y, z) {
    const opp = s.paddles[other(side)];
    const dir = mood.away && Math.abs(opp.x) > 0.05 ? (opp.x > 0 ? -1 : 1) : mood.hand;
    const tx = clamp(dir * mood.out * L.reachX + mood.aim, -0.72, 0.72);
    const lim = paceLimit(z);
    return strokeTo(x, y, tx, mood.rash && s.phase === 'rally' ? lim + mood.rash : Math.min(mood.pace, lim));
  }

  /** Slow down in time for the edge of the reach. */
  function brake(at, v, a, lo, hi, can, dt) {
    const room = (v > 0 ? hi - at : at - lo) - Math.abs(v) * dt * 2;
    return Math.abs(v) > 0.01 && v * v > 1.6 * can * room ? (v > 0 ? -can : can) : a;
  }

  /** Push the hand by (ax, ay) for dt, within what it can do. */
  function push(ax, ay, dt) {
    const swinging = follow > 0 || (plan && plan.t > -0.05 && plan.t < L.swing);
    const can = L.accel * (swinging ? TUNING.botFlick : 1);
    const a = len2(ax, ay);
    const k = a > can ? can / a : 1;
    ax = brake(p.x, p.vx, ax * k, -COURT.REACH_X, COURT.REACH_X, can, dt);
    ay = brake(p.y * end, p.vy * end, ay * k * end, COURT.REACH_NEAR, COURT.REACH_FAR, can, dt) * end;
    p.vx += ax * dt;
    p.vy += ay * dt;
    const v = len2(p.vx, p.vy);
    const most = swinging ? SWING_MOST : L.speed;
    if (v > most) {
      const to = Math.max(most, v - 2 * can * dt); // after a swing it slows, it does not stop dead
      p.vx *= to / v;
      p.vy *= to / v;
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    const x = clamp(p.x, -COURT.REACH_X, COURT.REACH_X);
    const y = end * clamp(p.y * end, COURT.REACH_NEAR, COURT.REACH_FAR);
    if (x !== p.x) p.vx = 0;
    if (y !== p.y) p.vy = 0;
    p.x = x;
    p.y = y;
  }

  /** Be at (x, y) moving at (vx, vy) in `t` seconds. */
  function reachFor(x, y, vx, vy, t, dt) {
    const q = Math.max(t, 0.03);
    push((6 * (x - p.x)) / (q * q) - (4 * p.vx + 2 * vx) / q, (6 * (y - p.y)) / (q * q) - (4 * p.vy + 2 * vy) / q, dt);
  }

  const drift = (x, y, dt) => push(50 * (x - p.x) - 13 * p.vx, 50 * (y - p.y) - 13 * p.vy, dt);

  function serving(s, dt) {
    if (serveIn === null) {
      serveIn = 0.7 + rand() * 0.6;
      mood = newMood();
      serveAt = { x: bell() * 0.3, v: null };
      plan = null;
    }
    serveIn -= dt;
    if (serveIn > 0) return drift(serveAt.x, end * 1.75, dt);
    if (!serveAt.v) {
      serveAt.v = choose(s, p.x, p.y, 0.1);
      serveAt.v.vy = -end * Math.max(1.3, Math.abs(serveAt.v.vy));
    }
    follow = 0.05;
    push((serveAt.v.vx - p.vx) / 0.05, (serveAt.v.vy - p.vy) / 0.05, dt);
  }

  function rallying(s, dt) {
    if (seen !== s.n) {
      seen = s.n;
      wait = L.react;
      look = 0;
      plan = null;
      mood = newMood();
    }
    wait -= dt;
    look -= dt;
    if (plan) plan.t -= dt;
    if (wait <= 0 && look <= 0 && (!plan || plan.t > 0.06)) {
      look = L.look;
      const m = meetAt(s.ball, s.bounces, end, L.plane);
      if (m) {
        const off = Math.max(L.settle, Math.min(1.4, m.t / 0.6));
        const v = plan || choose(s, m.x, m.y, m.z);
        plan = { x: clamp(m.x + mood.ex * off, -0.98, 0.98), y: m.y, t: m.t + mood.et * off, vx: v.vx, vy: v.vy };
      }
    }
    if (!plan) return drift(0, end * HOME, dt);
    if (plan.t < -0.12) return drift(plan.x, plan.y, dt); // it swung and missed
    const back = L.swing / 2;
    if (plan.t > L.swing) reachFor(plan.x - plan.vx * back, plan.y - plan.vy * back, 0, 0, plan.t - L.swing, dt);
    else if (plan.t > 0.02) reachFor(plan.x, plan.y, plan.vx, plan.vy, plan.t, dt);
    else push(0, 0, dt);
  }

  return {
    side,
    level,
    /** A paddle sample for the sim, `dt` seconds on. */
    update(s, dt) {
      if (!(dt > 0)) return { ...p };
      if (s.phase === 'serve' && s.server === side) serving(s, dt);
      else {
        if (serveIn !== null || (s.phase === 'rally' && s.last === side && seen !== s.n)) {
          serveIn = null;
          seen = s.n;
          plan = null;
          follow = 0.08;
        }
        if (s.phase === 'rally' && s.need === side) rallying(s, dt);
        else if ((follow -= dt) > 0) push(0, 0, dt);
        else drift(0, end * HOME, dt);
      }
      return { x: p.x, y: p.y, vx: p.vx, vy: p.vy };
    },
  };
}
