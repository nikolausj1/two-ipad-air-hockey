// Headless test for the cornhole sim: determinism, the board and the hole, bag on bag, the grass,
// no tunnelling, rest, the slide table, spin against scatter, timing.
// Run: node tools/recroom-cornhole-test.mjs          (all checks, exit 1 on a failure)
// See docs/rec-room/CONTRACT-cornhole.md section 4.4.
import { readFileSync, existsSync } from 'node:fs';
import { TUNING, sanitizeTuning, yardGeometry, deckZ } from '../public/recroom/games/cornhole/tuning.js';
import { createSim, DT, ST, N, FRAME_W, FRAME_D } from '../public/recroom/games/cornhole/sim.js';

const throwUrl = new URL('../public/recroom/games/cornhole/throw.js', import.meta.url);
const launch = existsSync(throwUrl) ? (await import(throwUrl.href)).launch : null;

const tune = sanitizeTuning(TUNING);
const GEO = yardGeometry(tune);
const r = GEO.bagR;

let failures = 0;
let checks = 0;
function check(cond, msg) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) failures++;
}

// A small deterministic generator (no Math.random anywhere).
function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ---- shots ------------------------------------------------------------------
// A throw by the formula of contract section 6, used when throw.js is not there.
function launchByHand(t, geo, tn) {
  const g = tn.gravity;
  const phi = (tn.loftDeg * Math.PI) / 180;
  const R = Math.min(tn.maxRange, Math.max(0.2, t.range));
  const n = Math.sqrt(t.aim * t.aim + 1);
  const dx = t.aim / n;
  const dy = 1 / n;
  const v = Math.sqrt((g * R * R) / (2 * Math.cos(phi) ** 2 * (R * Math.tan(phi) - (0.2 - geo.handZ))));
  const tumble = (1 - Math.abs(t.spin)) * tn.tumbleRate;
  const tip = (t.roll - 0.5) * 1.8;
  const ax = -dy * Math.cos(tip) - dx * Math.sin(tip);
  const ay = dx * Math.cos(tip) - dy * Math.sin(tip);
  return { x: t.x, y: t.y, z: geo.handZ, vx: v * Math.cos(phi) * dx, vy: v * Math.cos(phi) * dy, vz: v * Math.sin(phi), wx: ax * tumble, wy: ay * tumble, wz: t.spin * tn.spinRate, c: dx, s: dy, spin: t.spin };
}
function shotFor(t, tn = tune) {
  const geo = yardGeometry(tn);
  const full = { x: 0, y: -0.2, range: 1.4, aim: 0, spin: 0, roll: 0.5, ...t };
  return launch ? launch(full, geo, tn) : launchByHand(full, geo, tn);
}
/** A bag let go flat and still at (x, y), `up` metres above whatever is under it. */
function dropShot(geo, x, y, up = 0.02, extra = {}) {
  const onDeck = x >= geo.boardX0 && x <= geo.boardX1 && y >= geo.boardY0 && y <= geo.boardY1;
  const z = (onDeck ? deckZ(geo, y) : 0) + r + up + 0.02; // a level bag over a tilted deck: its low edge is lower
  return { x, y, z, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, c: 0, s: 1, ...extra };
}

// ---- the watchdog: nothing inside the deck or under the grass, ever ----------
// Independent of the sim's own code: the distance from a particle's centre to the solid slab
// (with its round hole). A particle overlapping the solid by more than SINK is a failure.
const SINK = 0.004; // m: soft bags pressed by others may dent a contact by a few mm, never more
const watch = { worstSink: 0, worstGrass: 0, insideSlab: 0, nan: 0, where: '' };
function deckDistance(geo, x, y, z) {
  const len = Math.sqrt((geo.boardY1 - geo.boardY0) ** 2 + (geo.boardZ1 - geo.boardZ0) ** 2);
  const s = (y - geo.boardY0) * geo.ty + (z - geo.boardZ0) * geo.tz;
  const h = (y - geo.boardY0) * geo.ny + (z - geo.boardZ0) * geo.nz;
  const hs = (geo.holeY - geo.boardY0) * geo.ty + (geo.holeZ - geo.boardZ0) * geo.tz;
  const ex = x - geo.holeX;
  const es = s - hs;
  const d = Math.sqrt(ex * ex + es * es);
  const inRect = x >= geo.boardX0 && x <= geo.boardX1 && s >= 0 && s <= len;
  const T = geo.boardThick;
  if (inRect && d >= geo.holeR) {
    if (h >= 0) return h;
    if (h <= -T) return -T - h;
    return -Math.min(-h, h + T); // inside: negative
  }
  let cx, cs;
  if (inRect) {
    cx = geo.holeX + (ex * geo.holeR) / d;
    cs = hs + (es * geo.holeR) / d;
  } else {
    cx = Math.min(geo.boardX1, Math.max(geo.boardX0, x));
    cs = Math.min(len, Math.max(0, s));
  }
  const ch = Math.min(0, Math.max(-T, h));
  return Math.sqrt((x - cx) ** 2 + (s - cs) ** 2 + (h - ch) ** 2);
}
function boxDistance(x, s, h, x0, x1, s0, s1, h0, h1) {
  const dx = Math.max(x0 - x, 0, x - x1);
  const ds = Math.max(s0 - s, 0, s - s1);
  const dh = Math.max(h0 - h, 0, h - h1);
  if (dx === 0 && ds === 0 && dh === 0) return -Math.min(x - x0, x1 - x, s - s0, s1 - s, h - h0, h1 - h);
  return Math.sqrt(dx * dx + ds * ds + dh * dh);
}
/** Distance from a point to the board: the deck with its hole, and the 2x4 frame under it (negative inside). */
function solidDistance(geo, x, y, z) {
  const len = Math.sqrt((geo.boardY1 - geo.boardY0) ** 2 + (geo.boardZ1 - geo.boardZ0) ** 2);
  const s = (y - geo.boardY0) * geo.ty + (z - geo.boardZ0) * geo.tz;
  const h = (y - geo.boardY0) * geo.ny + (z - geo.boardZ0) * geo.nz;
  const T = geo.boardThick;
  const X0 = geo.boardX0;
  const X1 = geo.boardX1;
  const W = FRAME_W;
  const h0 = -T - FRAME_D;
  return Math.min(
    deckDistance(geo, x, y, z),
    boxDistance(x, s, h, X0 + W, X1 - W, 0, W, h0, -T),
    boxDistance(x, s, h, X0 + W, X1 - W, len - W, len, h0, -T),
    boxDistance(x, s, h, X0, X0 + W, 0, len, h0, -T),
    boxDistance(x, s, h, X1 - W, X1, 0, len, h0, -T),
  );
}
function inspect(sim, label) {
  const geo = sim.geo;
  for (const b of sim.bags) {
    for (let k = 0; k < 3 * N; k += 3) {
      const x = b.p[k];
      const y = b.p[k + 1];
      const z = b.p[k + 2];
      if (!Number.isFinite(x + y + z + b.q[k] + b.q[k + 1] + b.q[k + 2])) {
        watch.nan++;
        watch.where = label;
        continue;
      }
      const dd = solidDistance(geo, x, y, z);
      if (dd < 0) {
        watch.insideSlab++;
        watch.where = label;
      }
      const sink = r - dd;
      if (sink > watch.worstSink) watch.worstSink = sink;
      if (sink > SINK) watch.where = label + ' (deck)';
      const g = r - z;
      if (g > watch.worstGrass) watch.worstGrass = g;
      if (g > SINK) watch.where = label + ' (grass)';
    }
  }
}

/** Step until nothing moves (or maxS); collect events; watch every step. */
function run(sim, label, maxS = 12, each = null) {
  const out = { ev: [], steps: 0, restAt: -1, types: {} };
  while (sim.moving && out.steps < maxS / DT) {
    const evs = sim.step();
    out.steps++;
    for (const e of evs) {
      out.ev.push({ ...e, step: out.steps });
      out.types[e.type] = (out.types[e.type] || 0) + 1;
      if (e.type === 'rest') out.restAt = out.steps * DT;
    }
    inspect(sim, label);
    if (each) each(sim, out.steps);
  }
  return out;
}
function throwAndRun(sim, shot, owner, label, maxS) {
  const b = sim.throwBag({ ...shot, owner });
  let landC = null;
  const out = run(sim, label, maxS, (s) => {
    if (!landC && b.st !== ST.AIR) landC = s.centre(b.id);
  });
  out.landC = landC;
  out.bag = b;
  out.c = sim.centre(b.id);
  out.res = sim.result(b.id);
  return out;
}
const fmt = (v, n = 3) => (v >= 0 ? ' ' : '') + v.toFixed(n);

// ---- 1. determinism ------------------------------------------------------------
const EIGHT = [];
{
  const rnd = lcg(7);
  for (let i = 0; i < 8; i++) {
    EIGHT.push(shotFor({ x: (rnd() - 0.5) * 0.4, y: -0.1 - rnd() * 0.3, range: 1.0 + rnd() * 1.0, aim: (rnd() - 0.5) * 0.3, spin: rnd() * 2 - 1, roll: rnd() }));
  }
}
{
  const a = createSim(tune);
  const b = createSim(tune);
  a.setWind(0.4);
  b.setWind(0.4);
  let same = true;
  let compared = 0;
  for (let i = 0; i < 8; i++) {
    a.throwBag({ ...EIGHT[i], owner: i & 1 });
    b.throwBag({ ...EIGHT[i], owner: i & 1 });
    let n = 0;
    while ((a.moving || b.moving) && n < 12 / DT) {
      a.step();
      b.step();
      n++;
      inspect(a, 'determinism');
      if (n % 30 === 0) {
        compared++;
        if (JSON.stringify(a.getState()) !== JSON.stringify(b.getState())) same = false;
      }
    }
  }
  const end = JSON.stringify(a.getState()) === JSON.stringify(b.getState());
  check(same && end && compared > 20, `two sims fed the same eight throws stay identical (${compared} comparisons and the end)`);
  const res = a.results();
  check(res.length === 8 && res.every((x) => ['hole', 'board', 'ground'].includes(x.result)), `eight results: ${res.map((x) => x.result).join(' ')}`);
}

// ---- 2. setState(getState()) mid-flight ------------------------------------------
{
  let ok = true;
  for (const at of [20, 75, 140]) {
    const a = createSim(tune);
    a.throwBag({ ...shotFor({ range: 1.2, spin: 0.6 }), owner: 0 });
    run(a, 'state');
    a.throwBag({ ...shotFor({ range: 1.5, spin: -0.2, roll: 0.3 }), owner: 1 });
    for (let i = 0; i < at; i++) a.step();
    const b = createSim(tune);
    b.setState(JSON.parse(JSON.stringify(a.getState())));
    if (JSON.stringify(b.getState()) !== JSON.stringify(a.getState())) ok = false;
    let n = 0;
    while ((a.moving || b.moving) && n < 12 / DT) {
      a.step();
      b.step();
      n++;
      if (n % 10 === 0 && JSON.stringify(a.getState()) !== JSON.stringify(b.getState())) ok = false;
    }
    if (JSON.stringify(a.getState()) !== JSON.stringify(b.getState())) ok = false;
  }
  check(ok, 'setState(getState()) in flight, at landing and sliding carries on bit for bit');
}

// ---- 3. the deck ------------------------------------------------------------------
{
  const sim = createSim(tune);
  const g = sim.geo;
  const y = g.boardY0 + 0.45;
  const out = throwAndRun(sim, dropShot(g, 0.05, y), 0, 'drop mid-deck');
  const moved = Math.sqrt((out.c.x - 0.05) ** 2 + (out.c.y - y) ** 2);
  check(out.res === 'board' && moved < 0.04 && out.restAt > 0, `a bag dropped flat mid-deck rests there and is 'board' (moved ${(moved * 100).toFixed(1)} cm, rest at ${out.restAt.toFixed(2)} s)`);
  const land = out.ev.find((e) => e.type === 'land');
  check(!!land && land.on === 'board', `its first contact is a 'land' on the board`);
  check(out.bag.touched && !out.bag.ground && out.bag.st === ST.REST, 'touched, not on the grass, REST');
  // Positions at rest are rounded to 1e-5 m.
  const p = out.bag.p;
  let rounded = true;
  for (let k = 0; k < 3 * N; k++) if (Math.abs(p[k] * 1e5 - Math.round(p[k] * 1e5)) > 1e-6) rounded = false;
  check(rounded && out.types.rest === 1, "at rest: positions rounded to 1e-5 m, one 'rest' event");
  // The state of a resting bag carries no velocities.
  const st = sim.getState();
  check(st.bags[0][6] === 0 && typeof st.tick === 'number' && st.nextId === 2, 'the state: a resting bag has 0 for its velocities');
}

{
  // The slope: with the default friction a bag set down on it stays; on a slick board, or with
  // the slope's pull turned up, it slides down and off the front.
  const stay = createSim(tune);
  const g = stay.geo;
  const y = g.boardY0 + 0.7;
  const a = throwAndRun(stay, dropShot(g, 0, y), 0, 'slope stay');
  const slick = createSim({ ...tune, boardFriction: 0.1 });
  const b = throwAndRun(slick, dropShot(g, 0, y), 0, 'slope slick');
  const pull = createSim({ ...tune, slopePull: 3 });
  const c = throwAndRun(pull, dropShot(g, 0, y), 0, 'slope pull');
  check(Math.abs(a.c.y - y) < 0.01 && b.c.y < g.boardY0 && c.c.y < g.boardY0 && b.res === 'ground' && c.res === 'ground', `the slope: a bag set down stays (${fmt(a.c.y - y)} m); slick board ${fmt(b.c.y - y)} m; slopePull 3 ${fmt(c.c.y - y)} m`);
}

// ---- 4. the hole -------------------------------------------------------------------
{
  // Dropped flat and centred over the hole: the bag must crumple and funnel in, not bridge.
  const sim = createSim(tune);
  const g = sim.geo;
  const out = throwAndRun(sim, { ...dropShot(g, 0, g.holeY, 0.01) }, 1, 'centred drop');
  const hole = out.ev.find((e) => e.type === 'hole');
  check(out.res === 'hole' && !!hole && hole.airmail === true && hole.owner === 1 && out.bag.airmail, `dropped flat over the hole: it goes in and is airmail (result ${out.res})`);
  check(out.c.z < 0.05 && Math.abs(out.c.y - g.holeY) < 0.12, `it ends on the grass under the board (z ${out.c.z.toFixed(3)})`);
  const ok = out.types.rest === 1 && !sim.moving;
  check(ok, 'and everything rests');
  // Rotated 45 degrees (corners toward the lip) and a smaller board hole: still in.
  const s2 = createSim(tune);
  const o2 = throwAndRun(s2, { ...dropShot(g, 0, g.holeY, 0.01), c: Math.SQRT1_2, s: Math.SQRT1_2 }, 0, 'centred drop 45');
  const s3 = createSim({ ...tune, holeR: 0.085 });
  const o3 = throwAndRun(s3, { ...dropShot(s3.geo, 0, s3.geo.holeY, 0.01) }, 0, 'centred drop small hole');
  check(o2.res === 'hole' && o3.res === 'hole', `centred and turned 45 degrees: ${o2.res}; centred over a 0.085 m hole: ${o3.res}`);
}
{
  // Landed short of the hole with forward speed: it slides in, not airmail.
  const sim = createSim(tune);
  const g = sim.geo;
  const y = g.holeY - 0.3;
  const out = throwAndRun(sim, dropShot(g, 0, y, 0.005, { vy: 1.25 }), 0, 'slide in');
  check(out.res === 'hole' && out.bag.touched && !out.bag.airmail, `landed 30 cm short with forward speed it slides in, not airmail (result ${out.res}, airmail ${out.bag.airmail})`);
}
{
  // A bag resting just below the hole is pushed in by a second bag.
  const sim = createSim(tune);
  const g = sim.geo;
  const yA = g.holeY - g.holeR - 0.06;
  const A = throwAndRun(sim, dropShot(g, 0, yA), 0, 'below hole');
  const before = A.res;
  const out = throwAndRun(sim, dropShot(g, 0, yA - 0.3, 0.005, { vy: 1.6 }), 1, 'push in');
  const rA = sim.result(A.bag.id);
  const ev = out.ev.find((e) => e.type === 'hole' && e.id === A.bag.id);
  check(before === 'board' && rA === 'hole' && !!ev && !ev.airmail, `a bag resting just below the hole (${before}) is pushed in by a second bag (${rA}, the pusher: ${out.res})`);
  check((out.types.scuff || 0) >= 1, "the push makes a 'scuff'");
}
{
  // Hanging on the lip: centre one hole radius from the hole's centre, on the front side.
  const sim = createSim(tune);
  const g = sim.geo;
  const yA = g.holeY - g.holeR * g.ty;
  const A = throwAndRun(sim, dropShot(g, 0, yA, 0.005), 0, 'hanger');
  const sag = A.bag.p[2] - Math.min(...Array.from({ length: N }, (_, i) => A.bag.p[3 * i + 2]));
  check(A.res === 'board' && A.bag.st === ST.REST, `a bag half over the hole (front lip) comes to rest hanging and is 'board' (centre ${fmt(A.c.y - g.holeY)} m from the hole's centre)`);
  let minH = Infinity;
  for (let k = 0; k < 3 * N; k += 3) minH = Math.min(minH, A.bag.p[k + 2] - deckZ(g, A.bag.p[k + 1]));
  check(minH < 0, `it sags into the hole over the lip (lowest particle centre ${(-minH * 100).toFixed(1)} cm below the deck's top; ${((r - minH) * 100).toFixed(1)} cm lower than lying flat)`);
  // A nudge from a second bag sends it in.
  const out = throwAndRun(sim, dropShot(g, 0, yA - 0.32, 0.005, { vy: 1.2 }), 1, 'knock hanger');
  check(sim.result(A.bag.id) === 'hole', `a later bag knocks it in (${sim.result(A.bag.id)}; the second bag: ${out.res})`);
  // On the back lip a bag just past one radius hangs too.
  const s2 = createSim(tune);
  const yB = g.holeY + 1.1 * g.holeR * g.ty;
  const B = throwAndRun(s2, dropShot(g, 0, yB, 0.005), 0, 'back hanger');
  check(B.res === 'board', `a bag 1.1 radii behind the hole's centre hangs on the back lip (${B.res})`);
  // Sideways: a bag one radius to the side of the hole's centre.
  const s3 = createSim(tune);
  const C = throwAndRun(s3, dropShot(g, g.holeR, g.holeY, 0.005), 0, 'side hanger');
  check(C.res === 'board', `a bag one radius to the side of the hole hangs on the lip (${C.res})`);
}

// ---- 5. bag on bag: off the side; on top of another ----------------------------------
{
  const sim = createSim(tune);
  const g = sim.geo;
  const x0 = g.boardX1 - 0.12;
  const y0 = g.boardY0 + 0.4;
  const A = throwAndRun(sim, dropShot(g, x0, y0), 0, 'side target');
  const before = A.res;
  // A hard bag from the left, sliding across the deck.
  const out = throwAndRun(sim, dropShot(g, x0 - 0.35, y0, 0.005, { vx: 3.0 }), 1, 'knock off side');
  const off = out.ev.find((e) => e.type === 'off' && e.id === A.bag.id);
  check(before === 'board' && sim.result(A.bag.id) === 'ground' && !!off, `a hard bag knocks an earlier one off the side ('off' event: ${!!off}; it is now ${sim.result(A.bag.id)})`);
}
{
  // A bag landing on another rests on it and counts 'board'.
  const sim = createSim(tune);
  const g = sim.geo;
  const y0 = g.boardY0 + 0.5;
  throwAndRun(sim, dropShot(g, 0, y0), 0, 'base');
  const out = throwAndRun(sim, { ...dropShot(g, 0.03, y0 + 0.02, 0.08) }, 1, 'stack');
  let onDeck = 0;
  for (let k = 0; k < 3 * N; k += 3) if (out.bag.p[k + 2] - deckZ(g, out.bag.p[k + 1]) < r + 0.003) onDeck++;
  const landBag = out.ev.find((e) => e.type === 'land' && e.on === 'bag');
  check(out.res === 'board' && out.bag.st === ST.REST && !!landBag, `a bag dropped onto another lands on it, rests and is 'board' (${onDeck} of its particles on the deck itself)`);
}

// ---- 6. the grass -----------------------------------------------------------------
{
  const sim = createSim(tune);
  const out = throwAndRun(sim, shotFor({ range: 0.45, spin: 0.5 }), 0, 'grass throw');
  const land = out.ev.find((e) => e.type === 'land');
  check(out.res === 'ground' && !!land && land.on === 'grass' && out.bag.ground, `a short throw onto the grass is 'ground' (first contact '${land && land.on}')`);
  check(Math.abs(out.c.y - land.y) < 0.15, `it stops almost where it lands (${((out.c.y - land.y) * 100).toFixed(1)} cm on)`);
}
{
  // Hanging off the front edge, touching the grass: 'ground'. Bags let go just in front of the
  // board in a few ways; some come to rest leaning on it, near end on the grass and far end up
  // on the deck's front edge. Every one of those must count 0.
  let leaning = 0;
  let wrong = 0;
  let sim = null;
  const g = GEO;
  for (const dy of [-0.08, -0.06, -0.04]) {
    for (const z of [0.2, 0.3]) {
      for (const vy of [0, 0.3]) {
        for (const wx of [0, 5, -5]) {
          const s1 = createSim(tune);
          const out = throwAndRun(s1, { x: 0, y: g.boardY0 + dy, z, vx: 0, vy, vz: 0, wx, wy: 0, wz: 0, c: 0, s: 1 }, 0, 'front hang');
          let onEdge = false;
          for (let k = 0; k < 3 * N; k += 3) if (Math.abs(out.bag.p[k + 1] - g.boardY0) < r && out.bag.p[k + 2] > g.boardZ0 + 0.5 * r) onEdge = true;
          if (onEdge && out.bag.ground) {
            leaning++;
            if (out.res !== 'ground') wrong++;
            if (!sim) sim = s1;
          }
        }
      }
    }
  }
  check(leaning > 0 && wrong === 0, `a bag at rest up on the front edge and touching the grass is 'ground' (${leaning} of 36 drops in front of the board ended so, ${wrong} counted otherwise)`);
  // The same pose lifted off the grass (its low particles moved up into the air in a saved
  // state) is 'board': it is the grass that makes it count 0.
  if (sim) {
    const st = sim.getState();
    const p = st.bags[0][5];
    for (let k = 0; k < 3 * N; k += 3) if (p[k + 2] < g.boardZ0) p[k + 2] = 0.06;
    const s2 = createSim(tune);
    s2.setState(st);
    check(s2.result(1) === 'board', "the same pose lifted off the grass is 'board' (the rule, not the physics)");
  }
}
{
  // A bag dropped flat in front of the board stays in front of it: the 2x4 frame under the
  // deck's front edge stops a bag on the grass from sliding under the board.
  const sim = createSim(tune);
  const g = sim.geo;
  const out = throwAndRun(sim, { x: 0, y: g.boardY0 - 0.2, z: r + 0.01, vx: 0, vy: 2.2, vz: 0, wx: 0, wy: 0, wz: 0, c: 0, s: 1 }, 0, 'into the frame');
  let under = false;
  for (let k = 0; k < 3 * N; k += 3) if (out.bag.p[k + 1] > g.boardY0 + 0.01 && out.bag.p[k + 2] < g.boardZ0) under = true;
  check(out.res === 'ground' && !under, 'a bag sliding along the grass into the board stops at its frame, not under it');
}

// ---- 7. throws: rest, the slide table, scatter, the fastest throw ----------------------
let worstRest = 0;
let forced = 0;
{
  console.log('\n  flat-spinning throws (spin 1), released at y = -0.20; the deck runs y 0.55..1.75, the hole at y 1.52');
  console.log('  "lands": the bag\'s centre at its first contact; "slide": from there to where it rests (bags on the board)');
  console.log('  range   lands y   rests x   rests y   slide    result   rest s');
  for (let i = 0; i <= 11; i++) {
    const range = 0.9 + i * 0.1;
    const sim = createSim(tune);
    const out = throwAndRun(sim, shotFor({ range, spin: 1 }), 0, 'table ' + range.toFixed(1));
    const ly = out.landC ? out.landC.y : NaN;
    const slide = out.res === 'board' ? fmt(out.c.y - ly) : out.res === 'hole' ? '  (in) ' : '  (off)';
    const rest = out.res === 'hole' ? '   (under)        ' : `${fmt(out.c.x)}    ${fmt(out.c.y)}`;
    console.log(`  ${range.toFixed(1)}    ${fmt(ly)}    ${rest}   ${slide}   ${out.res.padEnd(6)}   ${out.restAt.toFixed(2)}`);
    if (out.restAt > worstRest) worstRest = out.restAt;
    if (out.restAt < 0) forced++;
  }
  console.log('');
}
{
  // Spread of rest positions: twelve throws at one range, full flat spin against none.
  const spread = (spinMag) => {
    const xs = [];
    const ys = [];
    for (let i = 0; i < 12; i++) {
      const sim = createSim(tune);
      const out = throwAndRun(sim, shotFor({ range: 1.15, spin: (i & 1 ? -1 : 1) * spinMag, roll: (i + 0.5) / 12 }), 0, 'scatter');
      xs.push(out.c.x);
      ys.push(out.c.y);
      if (out.restAt > worstRest) worstRest = out.restAt;
      if (out.restAt < 0) forced++;
    }
    const sd = (a) => {
      const m = a.reduce((s, v) => s + v, 0) / a.length;
      return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length);
    };
    return Math.sqrt(sd(xs) ** 2 + sd(ys) ** 2);
  };
  const s1 = spread(1);
  const s0 = spread(0);
  check(s0 > s1 * 1.3, `a no-spin throw scatters more than a full-spin one (spread ${(s0 * 100).toFixed(1)} cm against ${(s1 * 100).toFixed(1)} cm)`);
}
{
  // A sweep of throws of every kind: everything rests within maxFlightS, never through anything.
  const rnd = lcg(42);
  let n = 0;
  const kinds = { hole: 0, board: 0, ground: 0 };
  for (let i = 0; i < 40; i++) {
    const sim = createSim(tune);
    for (let j = 0; j < 4; j++) {
      const out = throwAndRun(sim, shotFor({ x: (rnd() - 0.5) * 0.5, y: -0.05 - rnd() * 0.4, range: 0.7 + rnd() * 1.6, aim: (rnd() - 0.5) * 0.5, spin: rnd() * 2 - 1, roll: rnd() }), j & 1, 'sweep');
      n++;
      if (out.restAt > worstRest) worstRest = out.restAt;
      if (out.restAt < 0 || out.restAt > tune.maxFlightS) forced++;
    }
    for (const x of sim.results()) kinds[x.result]++;
  }
  check(forced === 0 && worstRest < tune.maxFlightS, `every throw (${n} in a sweep, plus the table and scatter sets) comes to rest by itself within maxFlightS (worst ${worstRest.toFixed(2)} s)`);
  console.log(`       (sweep results: ${kinds.hole} hole, ${kinds.board} board, ${kinds.ground} ground)`);
}
{
  // The fastest throw: maxRange, flat and tumbling, straight into the deck and the hole's wall.
  let ok = true;
  for (const spin of [0, 1]) {
    for (const aim of [-0.15, 0, 0.15]) {
      const sim = createSim(tune);
      const shot = shotFor({ range: tune.maxRange, spin, aim });
      // Aimed down at the deck as hard as the longest throw flies.
      const sp = Math.sqrt(shot.vx ** 2 + shot.vy ** 2 + shot.vz ** 2);
      const out = throwAndRun(sim, { ...shot, x: aim * 0.5, y: 0.6, z: 0.6, vx: aim * sp * 0.3, vy: sp * 0.6, vz: -sp * 0.8 }, 0, 'fastest');
      if (out.restAt < 0) ok = false;
      const sim2 = createSim(tune);
      throwAndRun(sim2, shot, 0, 'fastest arc');
    }
  }
  check(ok, 'the fastest throw, slammed into the deck, rests');
  check(watch.nan === 0, 'no NaN anywhere');
  check(watch.insideSlab === 0, `no particle centre ever inside the deck slab or its frame, every step of every scenario${watch.insideSlab ? ' (' + watch.where + ')' : ''}`);
  check(watch.worstSink < SINK && watch.worstGrass < SINK, `no particle ever sinks into the deck or the grass by more than ${SINK * 1000} mm (worst ${(watch.worstSink * 1000).toFixed(2)} mm deck, ${(watch.worstGrass * 1000).toFixed(2)} mm grass)`);
}

// ---- 8. odds and ends ---------------------------------------------------------------------
{
  // Frozen far out in the yard; frozen after maxFlightS; clear.
  const sim = createSim(tune);
  const out = throwAndRun(sim, { x: 0, y: 4.9, z: 0.4, vx: 0, vy: 3, vz: 0, wx: 0, wy: 0, wz: 0, c: 0, s: 1 }, 0, 'far');
  check(out.restAt > 0 && out.res === 'ground', 'a bag far out of the yard is frozen on the grass');
  const s2 = createSim({ ...tune, maxFlightS: 0.5 });
  const o2 = throwAndRun(s2, shotFor({ range: 1.4 }), 0, 'max flight');
  check(o2.restAt > 0 && o2.restAt <= 0.52, `a bag still moving after maxFlightS is frozen (rest at ${o2.restAt.toFixed(2)} s)`);
  sim.clear();
  check(sim.bags.length === 0 && !sim.moving, 'clear() removes every bag');
  const r1 = createSim(tune);
  r1.throwBag({ ...shotFor({ range: 1.1, spin: 1 }), owner: 1 });
  run(r1, 'results');
  const res = r1.results();
  check(res.length === 1 && res[0].owner === 1 && res[0].id === 1 && typeof res[0].airmail === 'boolean', 'results(): id, owner, result, airmail');
}
{
  const src = readFileSync(new URL('../public/recroom/games/cornhole/sim.js', import.meta.url), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const banned = code.match(/Math\.(sin|cos|tan|atan2?|asin|acos|pow|exp|log|random|hypot|cbrt|sign)\b|Date\b|performance\b|\*\*/g);
  check(!banned, `sim.js uses only + - * / and sqrt (round at rest)${banned ? ' (found ' + banned.join(', ') + ')' : ''}`);
  check(DT === 1 / 120 && N === 16 && ST.AIR === 1 && ST.LIVE === 2 && ST.REST === 3 && ST.HOLE === 4, 'DT, N and ST as in the contract');
}

// ---- 9. timing --------------------------------------------------------------------------
{
  // Worst case: eight bags all awake at once, dropped together in a heap over the hole.
  let best = Infinity;
  let steps = 0;
  for (let rep = 0; rep < 3; rep++) {
    const sim = createSim(tune);
    const g = sim.geo;
    for (let i = 0; i < 8; i++) {
      sim.throwBag({ ...dropShot(g, ((i % 4) - 1.5) * 0.09, g.holeY - 0.15 + ((i / 4) | 0) * 0.12, 0.05 + 0.05 * i), vy: 0.4, owner: i & 1 });
    }
    const t0 = process.hrtime.bigint();
    let n = 0;
    while (n < 240) {
      sim.step();
      n++;
    }
    const ms = Number(process.hrtime.bigint() - t0) / 1e6 / n;
    if (ms < best) best = ms;
    steps = n;
  }
  check(best < 2, `a step with eight awake bags takes ${best.toFixed(3)} ms (< 2; best of 3 runs of ${steps} steps)`);
}

// ---- 10. the board and the picture on two iPads (the HUD is DOM, so these read the source) ----------
{
  const hud = readFileSync(new URL('../public/recroom/games/cornhole/hud.js', import.meta.url), 'utf8');
  const play = readFileSync(new URL('../public/recroom/games/cornhole/play.js', import.meta.url), 'utf8');
  check(/\.chh-board\.side\.bottom \{[^}]*bottom: calc\(env\(safe-area-inset-bottom/.test(hud) && /\.chh-board\.side\.bottom \{[^}]*top: auto/.test(hud), 'hud: the scoreboard has a form that sits at the bottom edge');
  check(/boardData\.bottom = !solo;\s*\n\s*boardData\.side = tallScreen\(\) \|\| !solo;/.test(play), 'play: two iPads put the scoreboard at the bottom left, one device leaves it');
  check(/duoFrontFrac: 0\.16/.test(readFileSync(new URL('../public/recroom/games/cornhole/tuning.js', import.meta.url), 'utf8')), 'tuning: the board is pushed out to duoFrontFrac 0.16');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
