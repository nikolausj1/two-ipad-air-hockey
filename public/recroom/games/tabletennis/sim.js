// Ping Pong: the match. The ball, the net, the rules, who judges what. Pure: no DOM, no dice.
// See docs/rec-room/CONTRACT-tabletennis.md section 4; the flight and the stroke are in shot.js.
//
// Time runs in fixed steps of DT (1/240 s) whatever the caller's frame; what is left over waits in
// state.acc. Between two samples a paddle moves in a straight line over the steps of that call.
//
// Two devices: each resolves strikes only for its local sides, and only the receiver's device
// (`need`) calls the point. Everybody flies the ball. Messages carry n, the strike they belong to:
// a 'hit' must be newer than the state, a 'point' must belong to the latest strike and come once.

import { COURT, endOf, halfOf, other } from './court.js';
import { TUNING as T } from './tuning.js';
import { DT, advance, bounce, clamp, len2, onTable, reach, strike } from './shot.js';

const R = COURT.BALL_R;
const FLOOR = -COURT.H + R;
const SIDES = ['host', 'guest'];

export function createMatch({ target = 11, first = 'host' } = {}) {
  const paddle = (end) => ({ x: 0, y: end * 1.6, z: T.restZ, vx: 0, vy: 0 });
  const s = {
    t: 0,
    phase: 'serve',
    score: [0, 0],
    target,
    first,
    server: first,
    ball: { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, live: false },
    last: null,
    need: null,
    bounces: 0,
    paddles: { host: paddle(1), guest: paddle(-1) },
    point: null,
    winner: null,
    n: 0,
    rally: 0,
    // The sim's own bookkeeping.
    acc: 0, // time not yet stepped
    since: 0, // seconds in this phase, or since the last strike
    aim: { host: null, guest: null }, // the newest sample of each paddle
    serve: false, // this flight is a serve
    own: 0, // bounces on the striker's own half in this flight
    netted: false, // the net stopped it
    out: null, // 'long' or 'wide', once it has dropped past the table's edge
    swing: null, // a serve being struck: { t, vx, vy } at its fastest
    pn: 0, // the strike the last point belonged to
  };
  hold(s);
  return s;
}

/** The held ball's height: a higher toss farther back, and lower as a hard stroke comes. */
function handZ(s, p, end) {
  const up = T.handZ + T.handUp * Math.max(0, p.y * end - T.serveLine);
  if (!s.swing) return up;
  const hard = clamp((-end * s.swing.vy - T.handDropPace[0]) / (T.handDropPace[1] - T.handDropPace[0]), 0, 1);
  return up - T.handDrop * hard * Math.min(1, s.swing.t / 0.03);
}

/** The ball in the server's free hand, beside the paddle. */
function hold(s) {
  const end = endOf(s.server);
  const p = s.paddles[s.server];
  const b = s.ball;
  b.x = p.x + end * T.handX;
  b.y = p.y - end * T.handY;
  b.z = handZ(s, p, end);
  b.vx = b.vy = b.vz = b.wx = b.wy = b.wz = 0;
  b.live = false;
}

/** Who serves after `score`: two points each, then one each from target - 1 all. */
export function serverAt(score, target, first) {
  const total = score[0] + score[1];
  const deuce = 2 * (target - 1);
  const turn = total < deuce ? Math.floor(total / 2) : target - 1 + total - deuce;
  return turn % 2 ? other(first) : first;
}

const winnerOf = (score, target) =>
  Math.max(score[0], score[1]) >= target && Math.abs(score[0] - score[1]) >= 2 ? (score[0] > score[1] ? 'host' : 'guest') : null;

function toServe(s, ev) {
  s.phase = 'serve';
  s.since = 0;
  s.point = null;
  s.last = null;
  s.need = null;
  s.bounces = 0;
  s.rally = 0;
  s.swing = null;
  hold(s);
  ev.push({ k: 'serve', server: s.server });
}

function setPoint(s, score, to, why, ev) {
  s.score = [score[0], score[1]];
  s.point = { to, why };
  s.server = serverAt(s.score, s.target, s.first);
  s.pn = s.n;
  s.since = 0;
  s.winner = winnerOf(s.score, s.target);
  s.phase = s.winner ? 'over' : 'point';
  ev.push({ k: 'point', to, why, score: [score[0], score[1]], server: s.server, n: s.n });
  if (s.winner) ev.push({ k: 'over', winner: s.winner, score: [score[0], score[1]] });
}

/** The judge's call; on any other device nothing happens. */
function call(s, local, to, why, ev) {
  if (s.phase !== 'rally' || !local.includes(s.need)) return;
  const score = [s.score[0] + (to === 'host' ? 1 : 0), s.score[1] + (to === 'guest' ? 1 : 0)];
  setPoint(s, score, to, why, ev);
}

function setFlight(s, side, serve) {
  s.phase = 'rally';
  s.last = side;
  s.need = other(side);
  s.bounces = 0;
  s.own = 0;
  s.serve = serve;
  s.netted = false;
  s.out = null;
  s.swing = null;
  s.point = null;
  s.since = 0;
  s.rally = serve ? 1 : s.rally + 1;
}

function hit(s, side, v, off, serve, ev) {
  s.ball = strike(s.ball, side, v, off, serve);
  setFlight(s, side, serve);
  s.n++;
  const b = s.ball;
  const speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
  // score, server: so a hit alone brings the other device up to date if the point before it was lost.
  // t: the moment of the strike on this device's clock, so the sender can add the time since.
  ev.push({ k: 'hit', side, n: s.n, ball: { ...b }, speed, serve, score: [s.score[0], s.score[1]], server: s.server, t: s.t });
}

function movePaddles(s, left) {
  for (const side of SIDES) {
    const p = s.paddles[side];
    const a = s.aim[side];
    if (a) {
      const end = endOf(side);
      let x = clamp(a.x, -COURT.REACH_X, COURT.REACH_X);
      let y = end * clamp(end * a.y, COURT.REACH_NEAR, COURT.REACH_FAR);
      if (s.phase === 'serve' && s.server === side) {
        x = clamp(x, -T.serveX, T.serveX);
        y = end * Math.max(end * y, T.serveLine);
      }
      const dx = x - p.x;
      const dy = y - p.y;
      const jump = len2(dx, dy) > left * DT * Math.max(T.jumpV, 2 * len2(a.vx, a.vy));
      const k = jump ? 1 : 1 / left;
      p.x += dx * k;
      p.y += dy * k;
      p.vx = a.vx;
      p.vy = a.vy;
    }
    const b = s.ball;
    const coming = s.phase === 'rally' && s.need === side && b.y * endOf(side) > -0.6;
    const want = coming ? clamp(b.z, -0.4, 0.7) : s.phase === 'serve' && s.server === side ? s.ball.z : T.restZ;
    p.z += (want - p.z) * Math.min(1, T.zEase * (coming ? 2 : 1) * DT);
  }
}

/** The server's stroke: it goes off at its fastest, or serveSwing after it began. */
function trySwing(s, local, ev) {
  if (!local.includes(s.server) || s.since < T.serveReady) return;
  const p = s.paddles[s.server];
  const f = -endOf(s.server) * p.vy;
  const w = s.swing;
  if (!w) {
    if (f >= T.serveMin && f >= T.serveStraight * Math.abs(p.vx)) s.swing = { t: 0, vx: p.vx, vy: p.vy };
    return;
  }
  w.t += DT;
  const best = -endOf(s.server) * w.vy;
  if (f > best) {
    w.vx = p.vx;
    w.vy = p.vy;
  }
  if (f < 0.6 * T.serveMin && w.t < T.serveHold && best < 2 * T.serveMin) s.swing = null; // a twitch
  else if (w.t >= T.serveSwing || f < 0.9 * best) hit(s, s.server, { vx: w.vx, vy: w.vy }, { x: 0, y: 0 }, true, ev);
}

function tryStrike(s, local, was, ev) {
  const side = s.need;
  const b = s.ball;
  if (s.bounces !== 1 || !local.includes(side) || b.z < T.lowest || b.y * endOf(side) <= 0) return;
  const p = s.paddles[side];
  const ox = b.x - p.x;
  const oy = b.y - p.y;
  const d = len2(ox, oy);
  if (d > reach()) return;
  // Let the ball come onto the blade: struck near its middle, or at the nearest it will get.
  const before = len2(was.bx - was.px, was.by - was.py);
  if (d > T.meet && d < before) return;
  hit(s, side, p, { x: ox, y: -endOf(side) * oy }, false, ev);
}

function moveBall(s, local, ev) {
  const b = s.ball;
  const y0 = b.y;
  const z0 = b.z;
  const x0 = b.x;
  advance(b);

  // The net.
  if ((y0 > 0 && b.y <= 0) || (y0 < 0 && b.y >= 0)) {
    const f = y0 / (y0 - b.y);
    const x = x0 + (b.x - x0) * f;
    const z = z0 + (b.z - z0) * f;
    // Under the table is not over the net: it may fly on, but the fault is the net's.
    if (z < 0 && !s.bounces) s.netted = true;
    if (z < COURT.NET_H + R && z > -R && Math.abs(x) <= COURT.W / 2 + COURT.NET_OVER) {
      const speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
      const over = z >= COURT.NET_H - T.netTape;
      if (over) {
        b.vy *= T.netOverKeep;
        b.vx *= T.netOverKeep;
        b.vz = T.netOverUp * Math.min(1, speed / 3);
        b.z = COURT.NET_H + R;
      } else {
        b.vy *= -T.netStop;
        b.vx *= 0.3;
        b.vz *= 0.3;
        b.y = (y0 > 0 ? 1 : -1) * R;
        s.netted = true;
      }
      b.wx *= 0.3;
      b.wy *= 0.3;
      b.wz *= 0.3;
      ev.push({ k: 'net', x, z, speed, over });
    }
  }

  // The table, only from above.
  if (z0 >= R && b.z < R) {
    if (onTable(b.x, b.y)) {
      const speed = bounce(b, R, T.bounce);
      if (speed >= T.restV) {
        const half = halfOf(b.y) || s.need;
        ev.push({ k: 'bounce', half, x: b.x, y: b.y, speed });
        if (s.phase === 'rally') landed(s, half, local, ev);
      }
    } else if (!s.out) s.out = Math.abs(b.y) - COURT.L / 2 > Math.max(0, Math.abs(b.x) - COURT.W / 2) ? 'long' : 'wide';
  }

  // The floor.
  if (b.z < FLOOR) {
    const speed = bounce(b, FLOOR, T.floorBounce);
    if (speed > 0.3) ev.push({ k: 'floor', x: b.x, y: b.y, speed });
    if (s.bounces) call(s, local, s.last, 'miss', ev);
    else call(s, local, s.need, s.netted ? 'net' : s.out || 'long', ev);
  }
}

/** A bounce on the table during a rally. */
function landed(s, half, local, ev) {
  if (half === s.need) {
    if (s.bounces) call(s, local, s.last, 'double', ev);
    else if (s.netted) call(s, local, s.need, 'net', ev); // it came up from under the net
    else if (s.serve && !s.own) call(s, local, s.need, 'own-half', ev); // a serve must touch the server's half first
    s.bounces++;
  } else if (s.bounces) call(s, local, s.last, 'miss', ev); // it spun back over the net untouched
  else {
    s.own++;
    if (s.netted) call(s, local, s.need, 'net', ev);
    else if (!s.serve || s.own > 1) call(s, local, s.need, 'own-half', ev);
  }
}

/** Play `dt` seconds on. Returns what happened, in order. */
export function step(s, dt, input = {}, opts = {}) {
  const local = opts.local || SIDES;
  const ev = [];
  for (const side of SIDES) {
    const i = input && input[side];
    if (i) s.aim[side] = { x: i.x, y: i.y, vx: i.vx || 0, vy: i.vy || 0 };
  }
  s.acc += Math.max(0, dt);
  const count = Math.floor(s.acc / DT + 1e-6);
  s.acc = Math.max(0, s.acc - count * DT);
  for (let left = count; left > 0; left--) {
    s.t += DT;
    s.since += DT;
    const side = s.need || s.server;
    const p = s.paddles[side];
    const was = { bx: s.ball.x, by: s.ball.y, px: p.x, py: p.y };
    movePaddles(s, left);
    if (s.phase === 'serve') {
      hold(s);
      trySwing(s, local, ev);
      continue;
    }
    if (s.ball.live) moveBall(s, local, ev);
    if (s.phase === 'rally') {
      tryStrike(s, local, was, ev);
      if (s.since > T.flightMax) call(s, local, s.bounces ? s.last : s.need, s.bounces ? 'miss' : 'long', ev);
    } else if (s.phase === 'point' && s.since >= T.pointPause) toServe(s, ev);
  }
  return ev;
}

/** Take over a 'hit' or a 'point' the other device decided. Old and repeated ones do nothing. */
export function applyRemote(s, msg) {
  const ev = [];
  if (!msg || s.phase === 'over') return ev;
  if (msg.k === 'hit' && msg.n > s.n) {
    s.ball = { ...msg.ball };
    s.n = msg.n;
    if (msg.score) s.score = [msg.score[0], msg.score[1]];
    if (msg.server) s.server = msg.server;
    setFlight(s, msg.side, !!msg.serve);
    s.acc = 0;
    ev.push(msg);
  } else if (msg.k === 'point' && msg.n >= s.n && msg.n > s.pn) {
    s.n = msg.n;
    setPoint(s, msg.score, msg.to, msg.why, ev);
    s.acc = 0;
  }
  return ev;
}
