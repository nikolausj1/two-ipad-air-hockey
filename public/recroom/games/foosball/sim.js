// Foosball: the match. The ball, the rods and their men, the walls, the rules. Pure: no DOM, no dice
// but the seeded ones kept in the state. See docs/rec-room/CONTRACT-foosball.md section 4.
//
// Time runs in fixed steps of DT whatever the caller's frame; what is left over waits in state.acc.
// Inside a step the rods near the ball and the ball itself move in hops of at most HOP, which is a
// small part of a foot's thickness, so nothing can jump through anything.
//
// The rule that keeps squeezes calm: at the start of a hop the ball touches nothing deeper than a
// hair, and at its end the same is true. The ball is pushed out of the men and the walls; if there is
// nowhere to push it, the rod that pressed on it gives way (it stays where it was), and if even that
// is not enough the ball stays too. So nothing ever has to spring apart.
//
// Numbers in the state are rounded each step. That keeps the state short to send, and a copy that
// went through JSON is the same state to the last bit. Sines are worked out here, because engines
// may differ in the last bit of theirs.

import { TABLE, MAN, RODS, SIDES, endOf, other, rodY, goalY } from './table.js';
import { TUNING as T } from './tuning.js';

export const DT = 1 / 480;
const HOP = 0.003; // m: the farthest ball and foot move against each other in one hop
const HAIR = 2e-5; // m: an overlap this small is a touch

const R = TABLE.BALL_R;
const WALL_X = TABLE.W / 2 - R; // the ball's centre against a side wall
const POST_X = TABLE.GOAL_W / 2;
const HALF = MAN.W / 2;
// A man from the side is a rounded bar: a line from the axis down to BAR, as thick as the foot.
const FOOT = MAN.T / 2;
const BAR = MAN.LEG - FOOT;
const DROP = TABLE.ROD_Z - R; // the ball's centre below the rods' axes

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const len2 = (x, y) => Math.sqrt(x * x + y * y);
const r4 = (v) => Math.round(v * 1e4) / 1e4 + 0; // + 0: no minus zero, which JSON would lose
const r6 = (v) => Math.round(v * 1e6) / 1e6 + 0;

/** Sine and cosine for |a| < 1.6, the same on every engine. */
export function sin(a) {
  const q = a * a;
  return a * (1 - (q / 6) * (1 - (q / 20) * (1 - (q / 42) * (1 - (q / 72) * (1 - (q / 110) * (1 - q / 156))))));
}
export function cos(a) {
  const q = a * a;
  return 1 - (q / 2) * (1 - (q / 12) * (1 - (q / 30) * (1 - (q / 56) * (1 - (q / 90) * (1 - (q / 132) * (1 - q / 182))))));
}

// The bar's round toe would still brush a ball right under it a little past A_CLEAR. The real toe is
// cut away there; this makes heights count a little more as the foot nears that angle, so that it is
// clear exactly from A_CLEAR on.
const CUT = (R + FOOT) / (DROP - BAR * cos(MAN.A_CLEAR)) - 1;
const cutAt = (a) => {
  const f = clamp((Math.abs(a) - 0.6) / (MAN.A_CLEAR - 0.6), 0, 1);
  return 1 + CUT * f * f;
};

// ---- where a man meets the ball ----------------------------------------------------
// Worked out in the man's own frame: X across from his middle, F forward (towards the goal he shoots
// at), Z up from the axis. The answer is left in `c` so that no hop makes garbage.
const c = { deep: 0, nx: 0, nf: 0, nz: 0, f: 0, z: 0 };

/** True when a ball at (X, F) overlaps a man at the angle whose sine and cosine are given. */
function meets(X, F, sa, ca, cut) {
  const dx = Math.abs(X) - HALF;
  if (dx >= R) return false;
  const u = clamp(F * sa + DROP * ca, 0, BAR);
  const ef = F - u * sa;
  const ez = (u * ca - DROP) * cut;
  const d = Math.sqrt(ef * ef + ez * ez) || 1e-9;
  const q = d - FOOT;
  if (q >= R) return false;
  const sx = X < 0 ? -1 : 1;
  let dist;
  if (dx > 0 && q > 0) {
    dist = len2(dx, q);
    c.nx = (sx * dx) / dist;
    c.nf = (ef / d) * (q / dist);
    c.nz = (ez / d) * (q / dist);
  } else if (dx > q) {
    dist = dx;
    c.nx = sx;
    c.nf = c.nz = 0;
  } else {
    dist = q;
    c.nx = 0;
    c.nf = ef / d;
    c.nz = ez / d;
  }
  if (dist >= R) return false;
  c.deep = R - dist;
  c.f = u * sa + (FOOT * ef) / d;
  c.z = -u * ca + (FOOT * ez) / d;
  return true;
}

/** How far in front of the rod's line (F, metres) the ball's centre is when it touches a man at `a`. Null: he is clear. */
export function frontOf(a) {
  if (Math.abs(a) >= MAN.A_CLEAR) return null;
  const sa = sin(a), ca = cos(a), cut = cutAt(a);
  let lo = BAR * sa, hi = 0.1;
  for (let i = 0; i < 30; i++) {
    const m = (lo + hi) / 2;
    if (meets(0, m, sa, ca, cut)) lo = m;
    else hi = m;
  }
  return hi;
}
/** The farthest from the rod's line that a foot can touch the ball's centre, either way. */
export const REACH = (() => {
  let best = 0;
  for (let a = 0; a < MAN.A_CLEAR; a += 0.01) best = Math.max(best, frontOf(a));
  return best;
})();

// The wings: the end of the table where the goalie cannot reach out and the defenders cannot reach back.
const WING_X = RODS[0].travel + HALF + R - T.deadEdge;
const WING_Y = TABLE.L / 2 - RODS[1].u - REACH + 0.01;

/** Whether any man of either side could touch a ball lying at (x, y). */
export function canReach(x, y, gap = 0) {
  for (const side of SIDES) {
    for (let i = 0; i < RODS.length; i++) {
      if (Math.abs(y - rodY(side, i, gap)) > REACH - T.deadEdge) continue;
      const wide = RODS[i].travel + HALF + R - T.deadEdge;
      for (const m of RODS[i].men) if (Math.abs(x - m) < wide) return true;
    }
  }
  return false;
}

// ---- the match ----------------------------------------------------------------------

export function createMatch({ target = 5, first = 'host', gap = 0, seed = 1 } = {}) {
  const four = (f) => [f(), f(), f(), f()];
  const s = {
    t: 0,
    gap: r6(gap),
    phase: 'serve',
    score: [0, 0],
    target,
    server: first,
    ball: { x: 0, y: 0, vx: 0, vy: 0, spin: 0, live: false },
    rods: { host: four(() => ({ s: 0, a: 0, vs: 0, va: 0 })), guest: four(() => ({ s: 0, a: 0, vs: 0, va: 0 })) },
    want: { host: four(() => ({ s: 0, a: 0 })), guest: four(() => ({ s: 0, a: 0 })) },
    last: null,
    goal: null,
    winner: null,
    n: 0,
    // The sim's own bookkeeping.
    acc: 0, // time not yet stepped
    tick: 0, // steps so far
    since: 0, // s in this phase
    still: 0, // s the ball has lain out of reach
    lain: 0, // s it has lain still, wherever it is
    wall: 1, // the side wall the next ball comes from (+1: +x)
    rnd: seed >>> 0 || 1,
    kick: null, // the last man who sent the ball on its way: { side, rod, man, t }
    hit: null, // a touch being felt: { side, rod, man, x, y, dv, kick, from, seen, told }
    quiet: [0, 0, 0], // the ticks until which a man's touch, a wall's knock are not told again; that knock's speed
  };
  place(s);
  return s;
}

function rand(s) {
  s.rnd = (s.rnd + 0x6d2b79f5) >>> 0;
  let t = Math.imul(s.rnd ^ (s.rnd >>> 15), 1 | s.rnd);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** The next ball, waiting at the wall. */
function place(s) {
  const b = s.ball;
  b.x = s.wall * WALL_X;
  b.y = r6(endOf(s.server) * (s.gap / 2 + T.serveOut));
  b.vx = b.vy = b.spin = 0;
  b.live = false;
}

function toServe(s, server) {
  s.phase = 'serve';
  s.server = server;
  s.since = 0;
  s.still = s.lain = 0;
  s.goal = null;
  s.last = s.kick = s.hit = null;
  place(s);
}

function serve(s, ev) {
  const b = s.ball;
  const vary = () => 1 + T.serveVary * (2 * rand(s) - 1);
  b.vx = r4(-s.wall * T.serveAcross * vary());
  b.vy = r4(endOf(s.server) * T.serveAlong * vary());
  b.live = true;
  s.wall = -s.wall;
  s.phase = 'play';
  s.since = 0;
  s.n++;
  ev.push({ k: 'serve', to: s.server, x: b.x, y: b.y });
}

function goalIn(s, ev) {
  tell(s, ev);
  const b = s.ball;
  const to = b.y > 0 ? 'guest' : 'host';
  // Whose goal: the last man's, if he shoots that way. A defender who only got a touch to a shot has
  // not scored an own goal; one who kicked it in has.
  let who = s.last;
  if (who && who.side !== to && s.kick && s.kick.side === to && s.t - s.kick.t < T.assist) who = s.kick;
  s.score[to === 'host' ? 0 : 1]++;
  s.goal = { to, by: who ? who.side : to, own: !!who && who.side !== to, rod: who ? who.rod : null, man: who ? who.man : null };
  s.server = other(to);
  s.since = 0;
  s.still = s.lain = 0;
  s.n++;
  s.phase = 'goal';
  b.live = false;
  ev.push({ k: 'goal', ...s.goal, score: [s.score[0], s.score[1]], x: r6(b.x), speed: r4(len2(b.vx, b.vy)) });
  if (s.score[to === 'host' ? 0 : 1] >= s.target) {
    s.phase = 'over';
    s.winner = to;
    ev.push({ k: 'over', winner: to, score: [s.score[0], s.score[1]] });
  }
}

// ---- the rods -----------------------------------------------------------------------

/** The speed a hand gives one motion of a rod in this step, chasing `err` metres (or radians) away. */
function chase(v, err, most, accel) {
  // It pulls like a spring that does not overshoot, never faster than `most`, and brakes in time.
  const lim = Math.min(most, Math.sqrt(1.6 * accel * Math.abs(err)));
  const go = clamp((T.follow / 2) * err, -lim, lim);
  return v + clamp(2 * T.follow * DT * (go - v), -accel * DT, accel * DT);
}

function driveRod(rod, want, travel) {
  if (Math.abs(want.s - rod.s) < 1e-5 && Math.abs(rod.vs) < 2e-3) {
    rod.s = want.s;
    rod.vs = 0;
  } else {
    // A hand that goes for the end stop does not ease up before it: the rod runs into it.
    const v = rod.vs;
    rod.vs = chase(v, want.s - rod.s, T.maxSlide, T.slideAccel);
    if (Math.abs(want.s) >= travel && v * want.s > 0 && Math.abs(rod.vs) < Math.abs(v)) rod.vs = v;
  }
  if (Math.abs(want.a - rod.a) < 1e-5 && Math.abs(rod.va) < 1e-2) {
    rod.a = want.a;
    rod.va = 0;
  } else rod.va = chase(rod.va, want.a - rod.a, T.maxTurn, T.turnAccel);
}

function moveRod(rod, side, i, h, ev) {
  const travel = RODS[i].travel;
  const s0 = rod.s;
  rod.s += rod.vs * h;
  if (Math.abs(rod.s) >= travel && rod.vs * rod.s > 0) {
    const speed = Math.abs(rod.vs);
    rod.s = rod.s > 0 ? travel : -travel;
    rod.vs = 0;
    if (Math.abs(s0) < travel && speed >= T.stopLoud) ev.push({ k: 'stop', side, rod: i, speed: r4(speed) });
  }
  rod.a += rod.va * h;
  if (Math.abs(rod.a) >= MAN.A_MAX && rod.va * rod.a > 0) {
    rod.a = rod.a > 0 ? MAN.A_MAX : -MAN.A_MAX;
    rod.va = 0;
  }
}

// ---- the ball against the walls -------------------------------------------------------

function knock(s, k, speed, end, ev) {
  if (speed < T.loud || (s.tick < s.quiet[1] && speed < T.againLoud + s.quiet[2])) return;
  s.quiet[1] = s.tick + Math.round(T.again / DT);
  s.quiet[2] = r4(speed);
  const e = { k, x: r6(s.ball.x), y: r6(s.ball.y), speed: r4(speed) };
  if (k === 'wall') e.end = end;
  ev.push(e);
}

/** Push the ball back inside the walls. True if it had to be moved. A ball `held` by a man does not bounce. */
function walls(s, line, held, ev) {
  const b = s.ball;
  const calm = held ? Infinity : T.wallCalm;
  let moved = false;
  const past = Math.abs(b.y) - line; // how far past the goal line
  if (Math.abs(b.x) > WALL_X) {
    const side = b.x > 0 ? 1 : -1;
    b.x = side * WALL_X;
    moved = true;
    const v = b.vx * side;
    if (v > 0) {
      b.vx = v > calm ? -side * v * T.wall : 0;
      b.vy *= 1 - T.wallRub;
      if (!held) knock(s, 'wall', v, false, ev);
    }
  }
  if (past > -R) {
    const end = b.y > 0 ? 1 : -1;
    const ax = Math.abs(b.x);
    if (ax >= POST_X && past < 0) {
      b.y = end * (line - R);
      moved = true;
      const v = b.vy * end;
      if (v > 0) {
        b.vy = v > calm ? -end * v * T.endWall : 0;
        b.vx *= 1 - T.wallRub;
        if (!held) knock(s, 'wall', v, true, ev);
      }
    } else if (ax > POST_X - R) {
      // Beside a post: before the line its corner, past the line its flat inner side.
      const side = b.x > 0 ? 1 : -1;
      const px = ax - POST_X;
      const py = Math.min(past, 0);
      const d = len2(px, py) || 1e-9;
      if (d < R) {
        const nx = (side * px) / d;
        const ny = (end * py) / d;
        b.x += nx * (R - d);
        b.y += ny * (R - d);
        moved = true;
        const v = -(b.vx * nx + b.vy * ny);
        if (v > 0) {
          const e = v > calm ? T.post : 0;
          b.vx += nx * v * (1 + e);
          b.vy += ny * v * (1 + e);
          if (!held) knock(s, 'post', v, true, ev);
        }
      }
    }
  }
  return moved;
}

// ---- the ball against the men -----------------------------------------------------------

/** The felt touch is told once it is over (or has gone on a while), at the speed it ended with. */
function tell(s, ev) {
  const h = s.hit;
  if (!h) return;
  if (!h.told && h.dv >= T.loud && (s.tick >= s.quiet[0] || h.dv >= T.againLoud)) {
    s.quiet[0] = s.tick + Math.round(T.again / DT);
    ev.push({ k: 'man', side: h.side, rod: h.rod, man: h.man, x: h.x, y: h.y, speed: r4(len2(s.ball.vx, s.ball.vy)), kick: h.kick });
    h.told = true;
  }
}

function felt(s, side, i, m, dv, kick, was, ev) {
  let h = s.hit;
  if (!h || h.side !== side || h.rod !== i || h.man !== m) {
    tell(s, ev);
    h = s.hit = { side, rod: i, man: m, x: r6(s.ball.x), y: r6(s.ball.y), dv: 0, kick: false, from: s.tick, seen: 0, told: false };
  }
  h.dv = r4(h.dv + dv);
  h.seen = s.tick;
  if (kick) h.kick = true;
  const l = s.last;
  if (!l || l.side !== side || l.rod !== i || l.man !== m) s.last = { side, rod: i, man: m };
  // Who sent the ball on its way: a man who kicked it, or off whom it came back towards the goal he
  // shoots at. A defender's stab at a shot that goes in anyway does not make it his.
  const k = s.kick;
  const on = -endOf(side) * s.ball.vy > T.sent;
  if (on || (kick && !(k && k.side !== side && s.t - k.t < T.assist && was > T.shot))) s.kick = { side, rod: i, man: m, t: s.t };
}

/** The push a man gives the ball where `c` says they meet. */
function push(s, rod, side, i, m, X, held, ev) {
  const b = s.ball;
  const fwd = -endOf(side);
  // The foot is a little round across, so where the ball meets it aims the shot.
  let nx = c.nx + T.face * clamp(X / HALF, -1, 1) * Math.abs(c.nf);
  let nf = c.nf;
  let nz = c.nz;
  const n = Math.sqrt(nx * nx + nf * nf + nz * nz);
  nx /= n;
  nf /= n;
  nz /= n;
  // How the foot's surface moves there: the slide, and the turn about the axis.
  const wf = -rod.va * c.z;
  const wz = rod.va * c.f;
  const foot = rod.vs * nx + wf * nf + wz * nz;
  const vf = b.vy * fwd;
  const ball = b.vx * nx + vf * nf;
  const closing = foot - ball;
  if (closing <= 0) return;
  const soft = held ? 0 : Math.min(1, closing / T.kickSoft); // against a wall it cannot spring off
  let out;
  if (foot > 0) {
    const spring = (T.kick * nf * nf + T.sideKick * (1 - nf * nf)) * soft;
    out = foot + spring * (foot - Math.max(ball, 0)) + T.block * soft * Math.max(-ball, 0);
  } else out = foot + T.block * soft * closing; // giving way: the ball dies on the foot
  // The playfield holds the ball down, so a push from above only counts for its level part.
  const flat2 = nx * nx + nf * nf;
  const flat = Math.sqrt(flat2) || 1e-9;
  const j = (out - ball) / Math.max(flat2, T.steep * T.steep);
  const dv = j * flat;
  const tx = -nf / flat;
  const tf = nx / flat;
  const drag = held ? 0 : clamp(T.grip * (rod.vs * tx + wf * tf - (b.vx * tx + vf * tf)), -T.rub * dv, T.rub * dv);
  b.vx += j * nx + drag * tx;
  b.vy += fwd * (j * nf + drag * tf);
  const v = len2(b.vx, b.vy);
  if (v > T.maxBall) {
    b.vx *= T.maxBall / v;
    b.vy *= T.maxBall / v;
  }
  felt(s, side, i, m, dv, Math.abs(wf * nf + wz * nz) >= T.kickFrom && foot > 0, -vf, ev);
}

// The rods that could touch the ball in this step, with room for all eight (reused, never kept).
const near = Array.from({ length: 8 }, () => ({ rod: null, side: '', i: 0, y: 0, fwd: 1, s0: 0, a0: 0, sa: 0, ca: 1, cut: 1, held: false }));

const turnTo = (g) => {
  g.sa = sin(g.rod.a);
  g.ca = cos(g.rod.a);
  g.cut = cutAt(g.rod.a);
};

/** Push the ball out of every man near it. True if one was touched; the rods that press are marked.
 *  `held`: the ball has a wall at its back. */
function men(s, count, pushing, held, ev) {
  const b = s.ball;
  let any = false;
  for (let k = 0; k < count; k++) {
    const g = near[k];
    g.held = false;
    if (Math.abs(g.rod.a) >= MAN.A_CLEAR) continue;
    const at = RODS[g.i].men;
    const F = (b.y - g.y) * g.fwd;
    if (Math.abs(F) > REACH) continue;
    for (let m = 0; m < at.length; m++) {
      const X = b.x - at[m] - g.rod.s;
      if (Math.abs(X) >= HALF + R || !meets(X, (b.y - g.y) * g.fwd, g.sa, g.ca, g.cut)) continue;
      if (c.deep > HAIR) {
        any = true;
        g.held = true;
      }
      if (!pushing) continue;
      const flat = len2(c.nx, c.nf);
      const go = Math.min(HOP, (c.deep / Math.max(flat, 0.05)) * 1.0001 + 1e-9);
      const k1 = flat > 1e-6 ? go / flat : 0;
      const nx = c.nx * k1;
      const nf = c.nf * k1;
      push(s, g.rod, g.side, g.i, m, X, held, ev);
      b.x += nx;
      b.y += nf * g.fwd;
    }
  }
  return any;
}

/** The deepest overlap of the ball with any man near it. */
function deepest(s, count) {
  let deep = 0;
  for (let k = 0; k < count; k++) {
    const g = near[k];
    if (Math.abs(g.rod.a) >= MAN.A_CLEAR) continue;
    for (const m of RODS[g.i].men) {
      if (meets(s.ball.x - m - g.rod.s, (s.ball.y - g.y) * g.fwd, g.sa, g.ca, g.cut)) deep = Math.max(deep, c.deep);
    }
  }
  return deep;
}

/** One hop of the ball and the rods near it. */
function hop(s, count, h, line, ev) {
  const b = s.ball;
  const x0 = b.x;
  const y0 = b.y;
  for (let k = 0; k < count; k++) {
    const g = near[k];
    g.s0 = g.rod.s;
    g.a0 = g.rod.a;
    moveRod(g.rod, g.side, g.i, h, ev);
    turnTo(g);
  }
  b.x += b.vx * h;
  b.y += b.vy * h;
  let clear = false;
  let walled = false; // the ball met a wall in this hop
  let touched = false; // ... or a man
  for (let tries = 0; tries < 6 && !clear; tries++) {
    const man = count > 0 && men(s, count, true, walled, ev);
    touched = touched || man;
    const wall = walls(s, line, touched, ev);
    walled = walled || wall;
    clear = (!man && !wall) || !men(s, count, false, false, ev);
  }
  if (clear) return;
  // Pinned. The rods that press give way, and the ball slips out sideways from under them.
  men(s, count, false, false, ev);
  let slipX = 0;
  let slipY = 0;
  for (let k = 0; k < count; k++) {
    const g = near[k];
    if (!g.held) continue;
    g.rod.s = g.s0;
    g.rod.a = g.a0;
    g.rod.vs = g.rod.va = 0;
    turnTo(g);
    const F = (b.y - g.y) * g.fwd - BAR * g.sa;
    slipY += (F < 0 ? -1 : 1) * g.fwd;
    if (Math.abs(b.y) > line - R - 0.002) slipX += b.x < 0 ? -1 : 1; // on the end wall: along it, away from the goal
  }
  for (let tries = 0; tries < 3; tries++) {
    const man = men(s, count, true, true, ev);
    walls(s, line, true, ev);
    if (!man) break;
  }
  if (men(s, count, false, false, ev)) {
    // Not enough: everything stays as the hop found it.
    for (let k = 0; k < count; k++) {
      const g = near[k];
      g.rod.s = g.s0;
      g.rod.a = g.a0;
      g.rod.vs = g.rod.va = 0;
      turnTo(g);
    }
    // Except that the ball may still roll where it is no tighter, so that it can never be stuck for good.
    b.x = x0;
    b.y = y0;
    const tight = deepest(s, count);
    b.x = clamp(x0 + b.vx * h, -WALL_X, WALL_X);
    b.y = y0 + b.vy * h;
    if (Math.abs(b.y) > line - R || deepest(s, count) > tight) {
      b.x = x0;
      b.y = y0;
    }
    const v = len2(b.vx, b.vy);
    if (v > T.pinned) {
      b.vx *= T.pinned / v;
      b.vy *= T.pinned / v;
    }
  }
  b.vx += clamp(slipX, -1, 1) * T.press * h;
  b.vy += clamp(slipY, -1, 1) * T.press * h;
}

/** Rolling, the crown under the seam, the corner ramps. */
function rollOn(s, line) {
  const b = s.ball;
  let ax = 0;
  let ay = 0;
  if (s.gap > 0 && Math.abs(b.y) < s.gap / 2 + 1e-4) ay = (b.y > 0 || (b.y === 0 && b.vy >= 0) ? 1 : -1) * T.crown;
  if (TABLE.W / 2 - Math.abs(b.x) + line - Math.abs(b.y) < TABLE.CORNER) {
    ax -= (b.x > 0 ? 1 : -1) * T.ramp * Math.SQRT1_2;
    ay -= (b.y > 0 ? 1 : -1) * T.ramp * Math.SQRT1_2;
  }
  // Beside the goalie nobody can get at a ball. The bed rises a hair there, as at the foot of a ramp.
  if (Math.abs(b.x) > WING_X && line - Math.abs(b.y) < WING_Y) ay -= (b.y > 0 ? 1 : -1) * T.wing;
  b.vx += ax * DT;
  b.vy += ay * DT;
  const v = len2(b.vx, b.vy);
  const lose = (T.roll + T.drag * v) * DT;
  const k = v > lose ? (v - lose) / v : 0;
  b.vx *= k;
  b.vy *= k;
}

function play(s, ev) {
  const b = s.ball;
  const line = goalY('host', s.gap);
  rollOn(s, line);
  const v = len2(b.vx, b.vy);
  let count = 0;
  let foot = 0;
  for (const side of SIDES) {
    for (let i = 0; i < RODS.length; i++) {
      const rod = s.rods[side][i];
      const y = rodY(side, i, s.gap);
      if (Math.abs(b.y - y) < REACH + v * DT + 0.02) {
        const g = near[count++];
        g.rod = rod;
        g.side = side;
        g.i = i;
        g.y = y;
        g.fwd = -endOf(side);
        foot = Math.max(foot, Math.abs(rod.vs) + Math.abs(rod.va) * MAN.LEG);
      } else moveRod(rod, side, i, DT, ev);
    }
  }
  // Room for the ball to be sent off faster than it came in, in the middle of the step.
  const hops = Math.max(1, Math.ceil(((count ? Math.max(v, Math.min(T.maxBall, v + 2 * foot)) + foot : v) * DT) / HOP));
  for (let k = 0; k < hops; k++) {
    hop(s, count, DT / hops, line, ev);
    if (Math.abs(b.y) >= line + R) {
      for (let q = 0; q < count; q++) moveRod(near[q].rod, near[q].side, near[q].i, (DT * (hops - 1 - k)) / hops, ev);
      goalIn(s, ev);
      return;
    }
  }
  const h = s.hit;
  if (h) {
    if ((s.tick - h.from) * DT > 0.04) tell(s, ev);
    if (s.tick - h.seen >= 3) {
      tell(s, ev);
      s.hit = null;
    }
  }
  // Lying where nobody can get at it, or left lying for long by those who can.
  const lies = len2(b.vx, b.vy) < T.deadSpeed;
  s.still = lies && !canReach(b.x, b.y, s.gap) ? r6(s.still + DT) : 0;
  s.lain = lies ? r6(s.lain + DT) : 0;
  if (s.still >= T.deadTime || s.lain >= T.stallTime) {
    ev.push({ k: 'dead', x: r6(b.x), y: r6(b.y) });
    toServe(s, b.y > 0 ? 'host' : b.y < 0 ? 'guest' : s.server);
  }
}

/** A ball in the goal runs on to the back of the box. */
function inBox(s) {
  const b = s.ball;
  const back = goalY('host', s.gap) + TABLE.GOAL_D - R;
  b.x = clamp(b.x + b.vx * DT, R - POST_X, POST_X - R);
  b.y += b.vy * DT;
  if (Math.abs(b.y) > back) {
    b.y = b.y > 0 ? back : -back;
    b.vx = b.vy = 0;
  }
}

function tidy(s) {
  const b = s.ball;
  b.x = r6(b.x);
  b.y = r6(b.y);
  b.vx = r6(b.vx);
  b.vy = r6(b.vy);
  for (const side of SIDES) {
    for (const rod of s.rods[side]) {
      rod.s = r6(rod.s);
      rod.a = r6(rod.a);
      rod.vs = r4(rod.vs);
      rod.va = r4(rod.va);
    }
  }
}

/** Play `dt` seconds on. Returns what happened, in order. */
export function step(s, dt, input) {
  const ev = [];
  for (const side of SIDES) {
    const hands = input && input[side];
    if (!hands) continue;
    for (let i = 0; i < RODS.length; i++) {
      const h = hands[i];
      if (!h) continue;
      const w = s.want[side][i];
      if (Number.isFinite(h.s)) w.s = r6(clamp(h.s, -RODS[i].travel, RODS[i].travel));
      if (Number.isFinite(h.a)) w.a = r6(clamp(h.a, -MAN.A_MAX, MAN.A_MAX));
    }
  }
  s.acc += Math.max(0, dt) || 0;
  const count = Math.floor(s.acc / DT + 1e-6);
  s.acc = Math.max(0, Math.round((s.acc - count * DT) * 1e9) / 1e9);
  for (let k = 0; k < count; k++) {
    s.tick++;
    s.t = r6(s.tick * DT);
    s.since = r6(s.since + DT);
    for (const side of SIDES) for (let i = 0; i < RODS.length; i++) driveRod(s.rods[side][i], s.want[side][i], RODS[i].travel);
    if (s.phase === 'play') play(s, ev);
    else {
      for (const side of SIDES) for (let i = 0; i < RODS.length; i++) moveRod(s.rods[side][i], side, i, DT, ev);
      if (s.phase === 'serve') {
        if (s.since >= T.servePause) serve(s, ev);
      } else {
        inBox(s);
        if (s.phase === 'goal' && s.since >= T.goalPause) toServe(s, s.server);
      }
    }
    tidy(s);
  }
  return ev;
}
