// Ping Pong: how the ball flies, how it bounces, and what a stroke does to it. Pure: no DOM, no
// dice, only + - * / and Math.sqrt (and abs, min, max), so every device gets the same answer.
// See docs/rec-room/CONTRACT-tabletennis.md section 4.
//
// The stroke. The player gives a direction and a pace, not a racket angle, so the stroke is solved
// backwards: pace and direction choose where the ball should land, how fast it goes and how it
// spins; then the launch that does that is found by flying the very same ball the sim flies. If the
// flight would clip the net or the player's own table, the ball goes slower and higher until it does
// not. Errors come only from the stroke: too much pace aims past the end line, too steep and fast
// past the side line, the blade's edge pushes the ball out, and a hard swing at a ball already
// behind the blade loses its lift.
//
// Spin axes: v' = magnus * (w x v). For the host (playing towards -y) topspin is +wx; a stroke to
// +x brushes the back of the ball that way, so the ball leaves to +x and bends back towards -x.

import { COURT, endOf } from './court.js';
import { TUNING as T } from './tuning.js';

export const DT = 1 / 240; // the one step the ball ever takes
const R = COURT.BALL_R;
const HX = COURT.W / 2;
const HY = COURT.L / 2;
const K = 2 / 3; // hollow ball: I = K m r^2
const SLIP = 1 / (1 + 1 / K); // the share of the slip an impulse must take to stop it

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const ramp = (v, a, b) => clamp((v - a) / (b - a), 0, 1);
const mix = (a, b, t) => a + (b - a) * t;
const soft = (v, lim) => v / Math.sqrt(1 + (v / lim) * (v / lim)); // v near 0, never past lim
export const len2 = (x, y) => Math.sqrt(x * x + y * y);
export const onTable = (x, y) => Math.abs(x) <= HX && Math.abs(y) <= HY;
export const reach = () => COURT.PADDLE_R + R + T.assist;

/** Fly the ball one DT: gravity, drag, spin's curve. No contacts. */
export function advance(b) {
  const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
  const d = T.drag * sp;
  const ax = T.magnus * (b.wy * b.vz - b.wz * b.vy) - d * b.vx;
  const ay = T.magnus * (b.wz * b.vx - b.wx * b.vz) - d * b.vy;
  const az = T.magnus * (b.wx * b.vy - b.wy * b.vx) - d * b.vz - T.gravity;
  b.x += (b.vx + 0.5 * ax * DT) * DT;
  b.y += (b.vy + 0.5 * ay * DT) * DT;
  b.z += (b.vz + 0.5 * az * DT) * DT;
  b.vx += ax * DT;
  b.vy += ay * DT;
  b.vz += az * DT;
  const k = 1 - T.spinKeep * DT;
  b.wx *= k;
  b.wy *= k;
  b.wz *= k;
}

/** Bounce off a level surface whose top puts the ball's centre at `level`. Returns the landing speed. */
export function bounce(b, level, keep) {
  const vn = -b.vz;
  const e = vn < T.restV ? 0 : keep;
  // The slip of the ball's lowest point over the surface, and the friction that works against it.
  const sx = b.vx - b.wy * R;
  const sy = b.vy + b.wx * R;
  const s = len2(sx, sy);
  if (s > 1e-9) {
    const j = Math.min(T.grip * (1 + e) * vn, s * SLIP) / s;
    const dx = -j * sx;
    const dy = -j * sy;
    b.vx += dx;
    b.vy += dy;
    b.wx += dy / (K * R);
    b.wy -= dx / (K * R);
  }
  b.vz = e * vn;
  b.z = e === 0 ? level : level + (level - b.z) * e;
  return vn;
}

/** What the solver has cost so far: flights tried and DT steps flown. For the tests; nothing reads it. */
export const work = { flights: 0, steps: 0 };

/** Fly a copy to its landing at table height (the table taken as endless). `hops` bounces first. */
function fly(b0, end, hops) {
  const b = { ...b0 };
  work.flights++;
  const r = { x: 0, y: 0, t: 0, net: 9, own: 9, hops: [], ok: false, vy: 0, vz: 0 };
  for (let i = 1; i <= 720; i++) {
    work.steps++;
    const x = b.x;
    const y = b.y;
    const z = b.z;
    advance(b);
    if (y * end > 0 && b.y * end <= 0) r.net = z + ((b.z - z) * y) / (y - b.y) - COURT.NET_H - R;
    if (z >= R && b.z < R && b.vz < 0) {
      const f = (z - R) / (z - b.z);
      const lx = x + (b.x - x) * f;
      const ly = y + (b.y - y) * f;
      if (r.hops.length < hops) {
        r.hops.push({ x: lx, y: ly });
        bounce(b, R, T.bounce);
        continue;
      }
      r.x = lx;
      r.y = ly;
      r.t = (i - 1 + f) * DT;
      r.vy = b.vy;
      r.vz = b.vz;
      r.ok = true;
      return r;
    }
    if (!hops && b.y * end > 0 && onTable(b.x, b.y)) r.own = Math.min(r.own, b.z - R);
    if (b.z < -COURT.H) break;
  }
  return r;
}

/** Find vx and vz so the ball lands at (tx, ty) when it leaves with forward speed `flat`. */
function land(b, end, flat, tx, ty) {
  const g = T.gravity + T.magnus * Math.abs(b.wx) * flat;
  const time = Math.abs(ty - b.y) / flat;
  b.vy = -end * flat;
  b.vx = (tx - b.x) / time;
  b.vz = 0.5 * g * time - (b.z - R) / time;
  let r = null;
  for (let i = 0; i < 14; i++) {
    r = fly(b, end, 0);
    if (!r.ok) {
      b.vz += 0.8; // it never came up to the table's height: more lift
      continue;
    }
    const ex = tx - r.x;
    const ey = (r.y - ty) * end; // metres short
    if (i === 13 || (Math.abs(ex) < 0.002 && Math.abs(ey) < 0.002)) break;
    b.vx += ex / r.t;
    b.vz += clamp((ey * -r.vz) / (r.t * Math.max(0.6, Math.abs(r.vy))), -1.5, 1.5);
  }
  return r;
}

// How steeply a serve may leave the hand, as shares of its speed, from driven down to tossed up,
// and the speeds it is tried at, as shares of the one asked for. Both lists are fixed, so the cost
// of a serve is bounded and the same on every device.
const SERVE_LIFTS = [-0.75, -0.6, -0.48, -0.38, -0.29, -0.21, -0.13, -0.05, 0.04, 0.14, 0.26, 0.4];
const SERVE_TRIES = [1, 0.93, 1.08, 0.86, 1.18, 0.78];

/**
 * The serve: a ball of the given speed that bounces on the server's own half, clears the net and
 * lands at (tx, ty). At one speed only the lift is free: a coarse look at a dozen lifts, then a
 * secant from the best. Sets b's velocity; returns how far off the result is, or 9 for no fair serve.
 */
function landServe(b, end, speed, tx, ty, hard) {
  const want = Math.abs(ty);
  const gap = mix(T.serveNetSoft, T.serveNet, hard);
  const time = (Math.abs(b.y) + want) * 1.12;
  const go = (vz, vx) => {
    const flat = Math.sqrt(speed * speed - vz * vz);
    b.vz = vz;
    b.vy = -end * flat;
    b.vx = vx === null ? ((tx - b.x) * flat) / time : vx;
    const r = fly(b, end, 1);
    const past = -r.y * end;
    const h = r.hops[0];
    const fair = r.ok && past > 0.1 && past < Math.max(want + 0.02, HY - 0.05) && r.net >= gap && h.y * end > 0.05 && h.y * end < HY - 0.05;
    // A gentle serve wants room over the net, a hard one none to spare.
    const taste = fair ? mix(Math.max(0, T.serveHigh - r.net), 0.4 * r.net, hard) : 0;
    return { vz, vx: b.vx, past, r, fair, cost: Math.abs(past - want) + taste };
  };
  let at = -1;
  const look = SERVE_LIFTS.map((k) => go(k * speed, null));
  look.forEach((c, i) => {
    if (c.fair && (at < 0 || c.cost < look[at].cost)) at = i;
  });
  if (at < 0) return 9;
  let now = look[at];
  const near = [look[at - 1], look[at + 1]].filter((c) => c && c.r.ok && c.r.hops.length);
  let last = near.find((c) => (c.past - want) * (now.past - want) < 0) || near[0] || { vz: now.vz - 0.3, past: now.past + 0.1 };
  let best = null;
  for (let i = 0; i < 7; i++) {
    // The first go only puts the aim right; the lift moves from then on.
    const slope = (now.past - last.past) / (now.vz - last.vz || 1e-6);
    const dz = i === 0 || Math.abs(slope) < 0.05 ? 0 : clamp((want - now.past) / slope, -0.6, 0.6);
    const next = go(clamp(now.vz + dz, -0.85 * speed, 0.6 * speed), now.r.ok ? now.vx + (tx - now.r.x) / now.r.t : null);
    const off = Math.abs(next.r.x - tx);
    if (next.fair && onTable(Math.abs(next.r.hops[0].x) + 0.03, 0) && (!best || next.cost + off < best.cost)) best = { cost: next.cost + off, vx: b.vx, vy: b.vy, vz: b.vz };
    if (next.fair && Math.abs(next.past - want) + off < 0.02) break;
    if (Math.abs(next.vz - now.vz) > 1e-6) last = now;
    now = next;
  }
  if (!best) return 9;
  b.vx = best.vx;
  b.vy = best.vy;
  b.vz = best.vz;
  return best.cost;
}

/** Where across the table a stroke aims: from x, `gap` metres away along y. */
export function aimX(x, forward, across, gap) {
  const f = Math.max(0, forward);
  const s2 = f * f + across * across;
  const heed = s2 / (s2 + T.aimCalm * T.aimCalm);
  const slope = clamp(across / (f + T.aimSoft), -T.aimSlope, T.aimSlope);
  const u = soft(T.aimStraight * x, T.aimStraightMax) + heed * slope * gap * T.aimGain;
  const wide = Math.max(0, Math.abs(u) - T.wideFrom) * T.wideGain * ramp(f, T.widePace[0], T.widePace[1]);
  return soft(u, T.aimMax) + (u < 0 ? -wide : wide);
}

/** The pace past which a stroke starts to go deep: more for a high ball, less for a low one. */
export function paceLimit(z, edge = 0) {
  return T.paceLimit + T.paceLimitHigh * ramp(z, 0.15, 0.35) - T.paceLimitLow * (1 - ramp(z, 0, 0.15)) - T.edgeLimit * edge;
}

/**
 * The ball right after a stroke. `ball` is the ball as it is met, `side` who strikes, `v` the
 * paddle's velocity { vx, vy }, `off` where on the blade: { x: ball minus paddle across, y: how far
 * the ball is in front of the blade's middle, towards the net }. `serve`: struck out of the hand.
 */
export function strike(ball, side, v, off = { x: 0, y: 0 }, serve = false) {
  const end = endOf(side);
  let vx = v.vx;
  let f = -end * v.vy;
  const sp = len2(vx, f);
  if (sp > T.strokeMax) {
    vx *= T.strokeMax / sp;
    f *= T.strokeMax / sp;
  }
  const edge = serve ? 0 : ramp(Math.abs(off.x) / reach(), T.edgeFrom, 1);
  const late = serve ? 0 : ramp(-off.y / reach(), 0.1, 0.9);
  const pace = Math.max(-T.retreat, f) + T.flatSide * Math.abs(vx);
  const lim = paceLimit(ball.z, edge);
  const hard = clamp(pace / lim, 0, 1);

  const past = mix(serve ? T.serveDepth : T.depthBlock, T.depthLimit, hard) + T.overshoot * Math.max(0, pace - lim);
  const ty = -end * past;
  const tx = aimX(ball.x, f, vx, Math.abs(ty - ball.y)) + (off.x < 0 ? -1 : 1) * edge * T.edgePush;

  const b = { ...ball, live: true };
  const top = clamp(T.topBlock + T.topGain * pace, 0, T.topMax) * (serve ? mix(T.serveSpinSoft, T.serveSpin, hard) : 1);
  const across = Math.max(0, Math.abs(vx) - T.sideFree) * (vx < 0 ? -1 : 1);
  const ws = clamp(across * T.sideGain, -T.sideMax, T.sideMax);
  b.wx = end * top;
  b.wy = -ws * T.sideKick;
  b.wz = -end * ws;

  if (serve) {
    // As fast as asked if that can be fair, else slower. If no such serve exists (a hard slice out
    // over the side line), aim it nearer the middle.
    const speed = Math.min(T.serveSlow + T.serveGain * Math.max(0, pace), 11);
    for (const tame of [1, 0]) {
      let keep = null;
      for (const k of SERVE_TRIES) {
        const c = { ...b, wy: b.wy * tame, wz: b.wz * tame };
        const cost = landServe(c, end, speed * k, tx * tame, ty, hard);
        if (cost < 9 && (!keep || cost + 0.1 < keep.cost)) keep = { cost, c };
        if (keep && keep.cost < 0.25) break;
      }
      if (keep) return keep.c;
    }
    return { ...b, vx: 0, vy: -end * 3, vz: 0 };
  }

  const inV = Math.max(0, len2(ball.vx, ball.vy) - 4) * T.flatIn;
  let flat = (T.flatBlock + T.flatGain * pace + inV) * (1 - T.edgePace * edge);
  const gap = mix(T.safeNet, T.safeNetHard, hard);
  for (;;) {
    const r = land(b, end, flat, tx, ty);
    if ((r.ok && r.net >= gap && r.own >= 0.005) || flat <= T.flatMin) break;
    flat = Math.max(T.flatMin, flat * 0.93);
  }
  b.vz -= T.latePush * late * ramp(hard, 0.5, 1);
  return b;
}
