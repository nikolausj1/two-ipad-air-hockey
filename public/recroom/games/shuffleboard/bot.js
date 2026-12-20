// Rec Room shuffleboard bot: picks one shot for a seat, at three levels.
// Pure and deterministic for a given `random`: no DOM, no clock, no Math.random
// unless `random` is missing. Every distance and speed comes from running the real sim
// on a scratch copy, so retuning friction, drag, puck size or zone depth cannot break it.
import { laneGeometry, sanitizeTuning, playTuning, LONG } from '../../tuning.js';
import { createSim, ST } from './sim.js';
import { puckValue, scoreRound, cleanRule } from './rules.js';

/** Bot levels, weakest first. */
export const LEVELS = ['easy', 'medium', 'hard'];

// Release error per level: sv is the relative speed error (1 sigma), sa the direction error
// in radians (1 sigma). This is most of what makes a level. Medium is meant to miss about
// as much as a practised person, hard clearly less; a guess until tried on real iPads.
const ERR = {
  easy: { sv: 0.26, sa: 0.12 },
  medium: { sv: 0.12, sa: 0.055 },
  hard: { sv: 0.06, sa: 0.025 },
};

const MAX_STEPS = 1500; // scratch sim: 12.5 s of table time at most per shot
const MAX_ANGLE = 0.6; // radians off straight ahead

// ---------------------------------------------------------------------------
// Small helpers

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Roughly normal, from two uniforms, cut at 2.5 sigma. Always consumes two randoms. */
function gauss(random) {
  const u = Math.max(random(), 1e-12);
  const v = random();
  return clamp(Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v), -2.5, 2.5);
}

/** Pucks as plain { id, owner, x, y } objects; accepts getState() rows or objects. Falling pucks are dropped. */
function normPucks(pucks) {
  const out = [];
  for (const p of pucks || []) {
    if (Array.isArray(p)) {
      if (p[6] === ST.FALLING) continue;
      out.push({ id: p[0], owner: p[1], x: p[2], y: p[3] });
    } else {
      if (p.st === ST.FALLING) continue;
      out.push({ id: p.id, owner: p.owner, x: p.x, y: p.y });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Distance table: how far a lone puck slides for a given release speed, measured on the real sim.

const tableCache = new Map();

function distTable(cfg, tun) {
  const key = JSON.stringify([cfg.W, cfg.H, cfg.G, tun]);
  const play = playTuning(tun); // the sim plays with it too
  let t = tableCache.get(key);
  if (t) return t;
  // A scratch lane many times longer, so nothing ever reaches an edge.
  const big = { W: cfg.W, H: cfg.H * 8, G: cfg.G };
  const sim = createSim(big, tun);
  const g = sim.geo;
  const N = 48;
  const speeds = [];
  const dists = [];
  for (let i = 0; i <= N; i++) {
    const v = (play.maxSpeed * i) / N;
    sim.clear();
    const p = sim.shoot({ owner: 0, x: g.homeX, y: g.homeY, vx: 0, vy: -v });
    let n = 0;
    while (sim.moving && n++ < 3000) sim.step();
    speeds.push(v);
    dists.push(g.homeY - p.y);
  }
  t = { speeds, dists };
  if (tableCache.size > 16) tableCache.clear();
  tableCache.set(key, t);
  return t;
}

/** Release speed whose lone puck stops `d` px from where it started. */
function speedForDist(table, d) {
  const { speeds, dists } = table;
  const n = speeds.length;
  if (!(d > 0)) return speeds[1] * 0.5;
  if (d >= dists[n - 1]) return speeds[n - 1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (dists[mid] <= d) lo = mid;
    else hi = mid;
  }
  const span = dists[hi] - dists[lo];
  const f = span > 1e-9 ? (d - dists[lo]) / span : 0;
  return speeds[lo] + f * (speeds[hi] - speeds[lo]);
}

// ---------------------------------------------------------------------------
// Shots

/**
 * Make a release legal: x on the hold line, forward speed above the minimum with a margin,
 * total speed within the cap, finite numbers.
 */
function legalize(geo, tun, x, vx, vy) {
  const max = tun.maxSpeed;
  const lo = Math.min(tun.minShotSpeed * 1.05 + 1, max * 0.999);
  let v = Math.sqrt(vx * vx + vy * vy);
  if (!Number.isFinite(v) || v <= 0) v = lo;
  let ang = Math.atan2(vx, -vy);
  if (!Number.isFinite(ang)) ang = 0;
  ang = clamp(ang, -MAX_ANGLE, MAX_ANGLE);
  let c = Math.cos(ang);
  if (lo / c > max) {
    ang = 0;
    c = 1;
  }
  v = clamp(v, lo / c, max * (1 - 1e-9));
  return {
    x: clamp(Number.isFinite(x) ? x : geo.homeX, geo.holdMinX, geo.holdMaxX),
    y: geo.homeY,
    vx: v * Math.sin(ang),
    vy: -v * c,
  };
}

/** Intended release with an error applied: speed scaled by (1 + ds), direction turned by da radians. */
function perturb(geo, tun, s, ds, da) {
  const v = Math.sqrt(s.vx * s.vx + s.vy * s.vy) * (1 + ds);
  // The long table is LONG.k times as long and no wider: a hand's direction error there is that much
  // smaller, as the flick's sideways part is (tuning.js playTuning).
  const ang = Math.atan2(s.vx, -s.vy) + (geo.long ? da / LONG.k : da);
  return legalize(geo, tun, s.x, v * Math.sin(ang), -v * Math.cos(ang));
}

/** Straight shot from x that stops at depth y when nothing is in the way. */
function drawShot(ctx, x, y) {
  const v = speedForDist(ctx.table, ctx.geo.homeY - y);
  return { x, vx: 0, vy: -v };
}

/** Shot from x aimed at the centre of a puck, carrying on `extra` px past it. */
function knockShot(ctx, x, target, extra) {
  const { geo } = ctx;
  const xs = clamp(x, geo.holdMinX, geo.holdMaxX);
  const dx = target.x - xs;
  const dy = geo.homeY - target.y;
  const dist = Math.sqrt(dx * dx + dy * dy);
  const v = speedForDist(ctx.table, dist + extra);
  return { x: xs, vx: (v * dx) / dist, vy: -(v * dy) / dist };
}

/** True when another puck sits close to the straight line from the shot start to the target. */
function lineBlocked(ctx, xs, target, pucks) {
  const { geo } = ctx;
  const ax = xs;
  const ay = geo.homeY;
  const bx = target.x;
  const by = target.y;
  const abx = bx - ax;
  const aby = by - ay;
  const len2 = abx * abx + aby * aby;
  for (const p of pucks) {
    if (p.id === target.id) continue;
    const t = ((p.x - ax) * abx + (p.y - ay) * aby) / len2;
    if (t <= 0 || t >= 1) continue;
    const dx = ax + t * abx - p.x;
    const dy = ay + t * aby - p.y;
    if (dx * dx + dy * dy < 4 * geo.r * geo.r * 0.9) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Context: geometry, tuning, speed table, scratch sim

function makeCtx(cfg, tuning) {
  const raw = sanitizeTuning(tuning);
  const sim = createSim(cfg, raw);
  const geo = laneGeometry(cfg, raw);
  const table = distTable(cfg, raw);
  // The speed limits the shots are made legal against: the ones the sim and the flick play with.
  const tun = playTuning(raw);
  const ctx = { cfg, tun, geo, table, sim, sims: 0, hit: false };
  /** Fire `shot` for `owner` on a table of resting `pucks`; returns the settled pucks. */
  ctx.run = (pucks, shot, owner) => {
    ctx.sims++;
    sim.setState({
      tick: 0,
      nextId: 1000,
      pucks: pucks.map((p) => [p.id, p.owner, p.x, p.y, 0, 0, ST.REST, 0]),
    });
    sim.shoot({ owner, x: shot.x, y: geo.homeY, vx: shot.vx, vy: shot.vy });
    let n = 0;
    ctx.hit = false;
    while (sim.moving && n++ < MAX_STEPS) {
      const ev = sim.step();
      for (let i = 0; i < ev.length; i++) if (ev[i].type === 'hit') ctx.hit = true;
    }
    sim.settle();
    const out = [];
    for (const p of sim.pucks) if (p.st !== ST.FALLING) out.push({ id: p.id, owner: p.owner, x: p.x, y: p.y });
    return out;
  };
  return ctx;
}

function readMatch(match, seat) {
  const m = match || {};
  const opp = 1 - seat;
  const scores = m.scores || [0, 0];
  const left = m.left || [4, 4];
  return {
    target: m.target || 15,
    rule: cleanRule(m.rule, 'table'), // a match state with no rule is a game scored by the table
    me: scores[seat] || 0,
    opp: scores[opp] || 0,
    leftMe: left[seat] === undefined ? 4 : left[seat],
    leftOpp: left[opp] === undefined ? 4 : left[opp],
  };
}

// ---------------------------------------------------------------------------
// Easy and medium

function easyShot(ctx, random) {
  const { geo } = ctx;
  const span = geo.holdMaxX - geo.holdMinX;
  const x = geo.homeX + (random() - 0.5) * 0.7 * span;
  // Aim at the 1 zone, from its deep edge back. Easy only lands a 2 by pushing long.
  const y = geo.zone2Y - geo.r * 0.5 + random() * geo.r * 5;
  return { plan: 'draw', shot: drawShot(ctx, x, y) };
}

function mediumShot(ctx, pucks, seat, mm, random) {
  const { geo } = ctx;
  const opp = pucks.filter((p) => p.owner !== seat && puckValue(geo, p) > 0);
  const mine = pucks.filter((p) => p.owner === seat && puckValue(geo, p) > 0);
  opp.sort((a, b) => a.y - b.y);
  mine.sort((a, b) => a.y - b.y);
  let target = null;
  if (opp.length) {
    const deep = opp[0];
    if (puckValue(geo, deep) >= 3) target = deep;
    else if (mm.leftMe <= 2 && (!mine.length || deep.y < mine[0].y)) target = deep;
  }
  const jitter = (random() - 0.5) * geo.r; // consumed on every path
  if (target) {
    const xs = clamp(target.x + jitter, geo.holdMinX, geo.holdMaxX);
    if (!lineBlocked(ctx, xs, target, pucks)) {
      return { plan: 'knock', shot: knockShot(ctx, xs, target, geo.r * 6) };
    }
  }
  const span = geo.holdMaxX - geo.holdMinX;
  const x = geo.homeX + (random() - 0.5) * 0.5 * span;
  // Between the middle of the 2 zone and the 3 zone.
  const y = geo.zone3Y - geo.r + 0.3 * (geo.zone2Y - geo.zone3Y);
  return { plan: 'draw', shot: drawShot(ctx, x, y) };
}

// ---------------------------------------------------------------------------
// Hard

// Speed gets a second, wider pair: a puck pushed 2 sigma long falls off the end, and a
// plan that only looked 1 sigma out would aim for the hanger far too often.
const SAMPLES = [
  { ds: 0, da: 0, w: 0.3 },
  { ds: 1, da: 0, w: 0.17 },
  { ds: -1, da: 0, w: 0.17 },
  { ds: 2, da: 0, w: 0.06 },
  { ds: -2, da: 0, w: 0.06 },
  { ds: 0, da: 1, w: 0.12 },
  { ds: 0, da: -1, w: 0.12 },
];

/**
 * Worth of a table to `seat`, in points: the round as it would score now (signed), plus a
 * share of the match cliff (reaching the target) that shrinks while shots remain.
 */
function tableValue(ctx, pucks, seat, mm, remaining) {
  const res = scoreRound(ctx.geo, pucks, mm.rule);
  let d = 0;
  if (res.winner === seat) d = res.points;
  else if (res.winner !== null) d = -res.points;
  const myAfter = mm.me + (d > 0 ? d : 0);
  const oppAfter = mm.opp + (d < 0 ? -d : 0);
  let v = d;
  const w = 1 / (1 + remaining * 0.5);
  if (myAfter >= mm.target && myAfter > oppAfter) v += 25 * w;
  else if (oppAfter >= mm.target && oppAfter > myAfter) v -= 25 * w;
  // Near the target, points count a little more for whoever is closer to winning.
  v += 0.04 * d * (Math.max(myAfter, oppAfter) / mm.target);
  return v;
}

function hardCandidates(ctx, pucks, seat) {
  const { geo } = ctx;
  const r = geo.r;
  const span = geo.holdMaxX - geo.holdMinX;
  const cands = [];
  const xs = [0.15, 0.32, 0.5, 0.68, 0.85].map((f) => geo.holdMinX + f * span);
  const mine = pucks.filter((p) => p.owner === seat).sort((a, b) => a.y - b.y);
  const opp = pucks.filter((p) => p.owner !== seat).sort((a, b) => a.y - b.y);

  const depths = [
    geo.y0 + 0.6 * r,
    geo.y0 + 1.0 * r,
    geo.zone3Y - r,
    geo.zone3Y - r + 0.5 * (geo.zone2Y - geo.zone3Y),
  ];
  if (opp.length && opp[0].y - 1.3 * r > geo.y0 + r) depths.push(opp[0].y - 1.3 * r);
  for (const y of depths) {
    for (const x of xs) cands.push({ plan: 'draw', shot: drawShot(ctx, x, y) });
  }

  // Knock-offs at the deepest few opposing pucks, straight on and from either side.
  for (const t of opp.slice(0, 3)) {
    for (const dx of [0, -1.4 * r, 1.4 * r]) {
      for (const extra of [3 * r, 9 * r]) {
        const xsh = clamp(t.x + dx, geo.holdMinX, geo.holdMaxX);
        cands.push({ plan: 'knock', shot: knockShot(ctx, xsh, t, extra) });
      }
    }
  }

  // A guard just in front of my best puck.
  if (mine.length) {
    const m = mine[0];
    const gy = m.y + 3.1 * r;
    if (gy < geo.farFoulY - r) {
      cands.push({ plan: 'guard', shot: drawShot(ctx, clamp(m.x, geo.holdMinX, geo.holdMaxX), gy) });
    }
  }
  return cands;
}

/** The opposing side's likely replies on `pucks`, from `rseat`'s point of view. */
function replyCandidates(ctx, pucks, rseat) {
  const { geo } = ctx;
  const r = geo.r;
  const foe = pucks.filter((p) => p.owner !== rseat).sort((a, b) => a.y - b.y);
  const own = pucks.filter((p) => p.owner === rseat).sort((a, b) => a.y - b.y);
  const out = [];
  const beat = foe.length ? Math.max(foe[0].y - 1.3 * r, geo.y0 + 0.6 * r) : geo.y0 + 0.8 * r;
  const xs = [geo.homeX];
  if (foe.length) xs.push(clamp(foe[0].x, geo.holdMinX, geo.holdMaxX));
  for (const x of xs) {
    out.push(drawShot(ctx, x, beat));
    out.push(drawShot(ctx, x, geo.y0 + 0.8 * r));
  }
  for (const t of foe.slice(0, 2)) {
    out.push(knockShot(ctx, t.x, t, 6 * r));
    out.push(knockShot(ctx, t.x, t, 2.5 * r));
  }
  void own;
  return out;
}

/** The chosen candidate; a draw that plows into another puck is called a knock. */
function named(row) {
  return row.c.plan === 'draw' && row.hit ? { ...row.c, plan: 'knock' } : row.c;
}

function hardShot(ctx, pucks, seat, mm, errSel) {
  const { geo } = ctx;
  const opp = 1 - seat;
  const remaining = mm.leftMe - 1 + mm.leftOpp;
  const cands = hardCandidates(ctx, pucks, seat);

  // Pass 1: every candidate, no error.
  const rows = [];
  for (const c of cands) {
    const after = ctx.run(pucks, perturb(geo, ctx.tun, c.shot, 0, 0), seat);
    const v0 = tableValue(ctx, after, seat, mm, remaining);
    rows.push({ c, hit: ctx.hit, v0, vals: [v0], ws: [SAMPLES[0].w], after, score: v0 - (c.plan === 'knock' ? 0.02 : 0) });
  }
  rows.sort((a, b) => b.score - a.score);

  // Pass 2: the best few of each plan, with error samples.
  const quota = { draw: 5, knock: 4, guard: 1 };
  const top = [];
  const taken = { draw: 0, knock: 0, guard: 0 };
  for (const row of rows) {
    const k = row.c.plan;
    if (taken[k] >= quota[k]) continue;
    taken[k]++;
    top.push(row);
  }
  for (const row of top) {
    let tot = SAMPLES[0].w * row.v0;
    let wsum = SAMPLES[0].w;
    for (let i = 1; i < SAMPLES.length; i++) {
      const s = SAMPLES[i];
      const sh = perturb(geo, ctx.tun, row.c.shot, s.ds * errSel.sv, s.da * errSel.sa);
      const after = ctx.run(pucks, sh, seat);
      tot += s.w * tableValue(ctx, after, seat, mm, remaining);
      wsum += s.w;
    }
    row.mean = tot / wsum;
    row.score = row.mean - (row.c.plan === 'knock' ? 0.02 : 0);
  }
  top.sort((a, b) => b.score - a.score);

  // Pass 3: when the other side still shoots, look at its best reply to the finalists.
  if (mm.leftOpp > 0) {
    const finalists = top.slice(0, 6);
    for (const row of top) if (row.c.plan === 'guard' && !finalists.includes(row)) finalists.push(row);
    for (const row of finalists) {
      const reps = replyCandidates(ctx, row.after, opp);
      let worst = Infinity;
      for (const rp of reps) {
        const after2 = ctx.run(row.after, perturb(geo, ctx.tun, rp, 0, 0), opp);
        const v = tableValue(ctx, after2, seat, mm, Math.max(0, remaining - 1));
        if (v < worst) worst = v;
      }
      if (!Number.isFinite(worst)) worst = row.mean;
      row.score = 0.5 * row.mean + 0.5 * worst - (row.c.plan === 'knock' ? 0.02 : 0);
    }
    finalists.sort((a, b) => b.score - a.score);
    return named(finalists[0]);
  }
  return named(top[0]);
}

// ---------------------------------------------------------------------------
// Entry point

/**
 * Choose one shot for `seat`.
 * @param {object} a
 * @param {{W:number,H:number,G:number}} a.cfg
 * @param {object} a.tuning
 * @param {Array} a.pucks resting pucks, `sim.getState().pucks`, lane frame
 * @param {0|1} a.seat the seat about to shoot
 * @param {object} a.match `match.getState()`
 * @param {'easy'|'medium'|'hard'} a.level
 * @param {() => number} [a.random] uniform [0, 1); Math.random only when missing
 * @param {boolean} [a.noError] return the intended shot without release error (tests)
 * @returns {{x:number,y:number,vx:number,vy:number,plan:string}}
 */
export function chooseShot({ cfg, tuning, pucks, seat, match, level, random, noError }) {
  const rnd = typeof random === 'function' ? random : Math.random;
  const lvl = LEVELS.includes(level) ? level : 'medium';
  const ctx = makeCtx(cfg, tuning);
  const table = normPucks(pucks);
  const mm = readMatch(match, seat);
  const err = ERR[lvl];

  let plan;
  let shot;
  if (lvl === 'easy') {
    ({ plan, shot } = easyShot(ctx, rnd));
  } else if (lvl === 'medium') {
    ({ plan, shot } = mediumShot(ctx, table, seat, mm, rnd));
  } else {
    const c = hardShot(ctx, table, seat, mm, err);
    plan = c.plan;
    shot = c.shot;
  }

  // Release error: always consume four randoms so the stream does not depend on the plan.
  const zs = gauss(rnd);
  const za = gauss(rnd);
  const out = noError ? perturb(ctx.geo, ctx.tun, shot, 0, 0) : perturb(ctx.geo, ctx.tun, shot, zs * err.sv, za * err.sa);
  out.plan = plan;
  return out;
}
