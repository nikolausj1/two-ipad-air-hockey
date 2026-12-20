// Headless test for shuffleboard's two scoring rules (public/recroom/games/shuffleboard/rules.js):
// Difference (the default) and Table rules (the original), and how the match keeps the rule.
// Run: node tools/recroom-shuffle-rules-test.mjs
import { scoreRound, puckValue, createMatch, RULES, DEFAULT_RULE, RULE_NAMES, cleanRule } from '../public/recroom/games/shuffleboard/rules.js';
import { ST } from '../public/recroom/games/shuffleboard/sim.js';
import { sanitizeTuning, laneGeometry } from '../public/recroom/tuning.js';

let failures = 0;
let checks = 0;
function check(name, cond, detail) {
  checks++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && detail !== undefined ? '  -> ' + detail : ''));
  if (!cond) failures++;
}
const J = (v) => JSON.stringify(v);

const CFG = { W: 820, H: 1180, G: 83 };
const geos = [
  laneGeometry(CFG, sanitizeTuning(null)),
  laneGeometry(CFG, sanitizeTuning({ view3d: 2 })),
];

// ---- the old function, kept as the reference for Table rules (copied from before Difference existed)
const LEVEL_PX = 0.5;
function oldScoreRound(geo, pucks) {
  const live = [];
  for (const p of pucks) {
    const value = puckValue(geo, p);
    if (value > 0) live.push({ id: p.id, owner: p.owner, y: p.y, value });
  }
  const none = { winner: null, points: 0, counted: [], cutY: null };
  if (!live.length) return none;
  const deepest = [Infinity, Infinity];
  for (const p of live) if (p.y < deepest[p.owner]) deepest[p.owner] = p.y;
  let winner;
  let cutY = null;
  if (deepest[0] === Infinity) winner = 1;
  else if (deepest[1] === Infinity) winner = 0;
  else {
    if (Math.abs(deepest[0] - deepest[1]) < LEVEL_PX) return none;
    winner = deepest[0] < deepest[1] ? 0 : 1;
    cutY = deepest[1 - winner];
  }
  const counted = live
    .filter((p) => p.owner === winner && (cutY === null || p.y < cutY - LEVEL_PX))
    .sort((a, b) => a.y - b.y)
    .map((p) => ({ id: p.id, value: p.value }));
  let points = 0;
  for (const c of counted) points += c.value;
  return { winner, points, counted, cutY };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

for (const [gi, geo] of geos.entries()) {
  const tag = gi === 0 ? 'overhead table' : 'long table';
  const r = geo.r;
  // A puck whose value is `v` (1..4), `k` px further down the zone's range (0 = just inside it).
  const yFor = { 4: geo.y0 - 2, 3: geo.zone3Y - r - 6, 2: geo.zone2Y - r - 6, 1: geo.farFoulY - r - 2 };
  let nextId = 1;
  const at = (owner, v, dy = 0) => ({ id: nextId++, owner, x: geo.homeX, y: yFor[v] + dy, st: ST.REST });
  const D = (pucks) => scoreRound(geo, pucks, 'difference');
  const T = (pucks) => scoreRound(geo, pucks, 'table');

  check(`${tag}: the values are what the test thinks`, [4, 3, 2, 1].every((v) => puckValue(geo, at(0, v)) === v));

  // The owner's example: my 2 against their 3: they get 1.
  let res = D([at(0, 2), at(1, 3)]);
  check(`${tag}: 2 against 3 gives the second player 1`, res.winner === 1 && res.points === 1 && J(res.totals) === '[2,3]', J(res));
  res = D([at(0, 3), at(1, 2)]);
  check(`${tag}: 3 against 2 gives the first player 1`, res.winner === 0 && res.points === 1 && J(res.totals) === '[3,2]', J(res));
  check(`${tag}: the same boards under Table rules score the deeper puck alone`, (() => {
    const t = T([at(0, 2), at(1, 3)]);
    return t.winner === 1 && t.points === 3;
  })());

  // Equal totals: no score, however the pucks lie.
  res = D([at(0, 3), at(1, 3)]);
  check(`${tag}: equal totals score nothing (3 against 3)`, res.winner === null && res.points === 0 && J(res.totals) === '[3,3]', J(res));
  res = D([at(0, 3), at(0, 1), at(1, 2), at(1, 2)]);
  check(`${tag}: equal totals score nothing (3+1 against 2+2)`, res.winner === null && res.points === 0 && res.counted.length === 4, J(res));
  check(`${tag}: ...and the pucks still count, so the board can show them`, res.counted.map((c) => c.value).join() === '3,2,2,1' || res.counted.length === 4);

  // One side with nothing.
  res = D([at(1, 2), at(1, 1)]);
  check(`${tag}: one side with nothing: the other gets their whole total`, res.winner === 1 && res.points === 3 && J(res.totals) === '[0,3]', J(res));
  res = D([at(0, 1)]);
  check(`${tag}: a lone 1`, res.winner === 0 && res.points === 1);
  res = D([]);
  check(`${tag}: an empty table scores nothing and counts nothing`, res.winner === null && res.points === 0 && res.counted.length === 0 && J(res.totals) === '[0,0]');

  // Hangers.
  res = D([at(0, 4), at(1, 3), at(1, 3)]);
  check(`${tag}: a hanger is worth 4: 4 against 3+3 gives the second player 2`, res.winner === 1 && res.points === 2 && J(res.totals) === '[4,6]', J(res));
  res = D([at(0, 4), at(1, 4)]);
  check(`${tag}: a hanger each: no score, both counted with their owner`, res.winner === null && res.counted.length === 2 && res.counted.every((c) => c.value === 4) && J(res.counted.map((c) => c.owner).sort()) === '[0,1]', J(res));
  res = D([at(0, 4), at(0, 4), at(1, 1)]);
  check(`${tag}: two hangers against a 1: 7`, res.winner === 0 && res.points === 7, J(res));

  // Pucks worth 0 and fallen pucks are ignored.
  const shortPuck = { id: 90, owner: 0, x: geo.homeX, y: geo.farFoulY + 5, st: ST.REST };
  const fallen = { id: 91, owner: 0, x: geo.homeX, y: yFor[3], st: ST.FALLING };
  res = D([shortPuck, fallen, at(1, 1)]);
  check(`${tag}: a puck short of the line and a fallen puck are ignored`, res.winner === 1 && res.points === 1 && J(res.totals) === '[0,1]' && res.counted.length === 1, J(res));
  res = D([shortPuck, fallen]);
  check(`${tag}: only worthless pucks: no score, nothing counted`, res.winner === null && res.counted.length === 0);

  // No cut line, the counted rows say who owns them, and order is deepest first.
  res = D([at(0, 1), at(1, 3), at(0, 2)]);
  check(`${tag}: no cut line under Difference`, res.cutY === null);
  check(`${tag}: counted lists every puck, deepest first, with owner and value`, J(res.counted.map((c) => [c.owner, c.value])) === '[[1,3],[0,2],[0,1]]', J(res.counted));
  check(`${tag}: the result says which rule made it`, res.rule === 'difference' && T([at(0, 1)]).rule === 'table');
  const dflt = [at(0, 2), at(1, 3)];
  check(`${tag}: the default rule is Difference`, J(scoreRound(geo, dflt)) === J(D(dflt)) && DEFAULT_RULE === 'difference');

  // The input is not changed.
  const pk = [at(0, 3), at(1, 2)];
  const before = J(pk);
  D(pk);
  T(pk);
  check(`${tag}: scoring does not modify the pucks`, J(pk) === before);

  // Table rules gives exactly what the old function gave, on a spread of boards.
  const rnd = mulberry32(12345 + gi);
  let same = 0;
  let bad = null;
  let sides = 0;
  const N = 4000;
  for (let i = 0; i < N; i++) {
    const n = Math.floor(rnd() * 9);
    const pucks = [];
    for (let k = 0; k < n; k++) {
      const roll = rnd();
      let y;
      if (roll < 0.1) y = geo.y0 - 5 + rnd() * 10; // hangers, edge
      else if (roll < 0.15) y = geo.farFoulY + rnd() * 40; // short
      else if (roll < 0.25 && pucks.length) y = pucks[Math.floor(rnd() * pucks.length)].y + (rnd() - 0.5) * 1.2; // near-level
      else y = geo.y0 + rnd() * (geo.farFoulY - geo.y0);
      pucks.push({ id: k + 1, owner: rnd() < 0.5 ? 0 : 1, x: geo.x0 + rnd() * (geo.x1 - geo.x0), y, st: rnd() < 0.06 ? ST.FALLING : ST.REST });
    }
    const a = oldScoreRound(geo, pucks);
    const b = T(pucks);
    if (b.owner !== undefined) sides++;
    const eq = a.winner === b.winner && a.points === b.points && a.cutY === b.cutY && J(a.counted) === J(b.counted.map((c) => ({ id: c.id, value: c.value })));
    if (eq) same++;
    else if (!bad) bad = J({ pucks, a, b });
  }
  check(`${tag}: Table rules matches the old function on ${N} random boards`, same === N && sides === 0, bad || undefined);

  // Difference against a plain sum on the same boards.
  let okSum = 0;
  for (let i = 0; i < N; i++) {
    const n = Math.floor(rnd() * 9);
    const pucks = [];
    for (let k = 0; k < n; k++) pucks.push({ id: k + 1, owner: rnd() < 0.5 ? 0 : 1, x: geo.homeX, y: geo.y0 - 4 + rnd() * (geo.farFoulY + 30 - geo.y0), st: rnd() < 0.05 ? ST.FALLING : ST.REST });
    const t = [0, 0];
    for (const p of pucks) t[p.owner] += puckValue(geo, p);
    const d = D(pucks);
    const w = t[0] === t[1] ? null : t[0] > t[1] ? 0 : 1;
    if (d.winner === w && d.points === Math.abs(t[0] - t[1]) && J(d.totals) === J(t)) okSum++;
  }
  check(`${tag}: Difference is the difference of the two sums on ${N} random boards`, okSum === N, okSum);
}

// ---- the match keeps the rule
{
  const m = createMatch({ target: 11, firstSeat: 0 });
  check('match: Difference unless told otherwise', m.rule === 'difference' && m.getState().rule === 'difference');
  check('match: it can start under Table rules', createMatch({ rule: 'table' }).rule === 'table');
  check('match: nonsense becomes the default', createMatch({ rule: 'nope' }).rule === 'difference');
  m.rule = 'table';
  m.scores = [3, 4];
  m.onShot(m.nextSeat());
  const s = JSON.parse(J(m.getState()));
  const m2 = createMatch();
  m2.setState(s);
  check('match: getState and setState carry the rule', m2.rule === 'table' && J(m2.getState()) === J(s));
  m.reset({ firstSeat: 1, target: 15 });
  check('match: a new match keeps the rule', m.rule === 'table' && m.scores.join() === '0,0');
  m.reset({ rule: 'difference' });
  check('match: reset can change it', m.rule === 'difference');
  const old = JSON.parse(J(s));
  delete old.rule;
  m2.setState(old);
  check('match: a state with no rule is a game scored by the table', m2.rule === 'table');
  check('match: cleanRule and the names', cleanRule('x') === 'difference' && cleanRule('x', 'table') === 'table' && RULES.length === 2 && RULE_NAMES.difference === 'Difference' && RULE_NAMES.table === 'Table rules');
  // Scores and the end of the match follow the points given, whatever the rule.
  const g = createMatch({ target: 11 });
  g.endRound({ winner: 1, points: 1 });
  g.endRound({ winner: 0, points: 3 });
  check('match: points add up round by round', g.scores.join() === '3,1' && !g.over);
  const r = g.endRound({ winner: 0, points: 8 });
  check('match: first to the target wins', g.over && g.winner === 0 && r.nextFirst === 0);
}

console.log(failures ? `${failures} of ${checks} checks FAILED` : `All ${checks} checks passed`);
process.exit(failures ? 1 : 0);
