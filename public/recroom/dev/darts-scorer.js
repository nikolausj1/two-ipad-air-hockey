// Dev page for the darts scorer (package S).
// Gallery: all three looks at full and half size on a sample match of the chosen game, buttons for
// every call, and a button that replays the last change (chalk written, digits ticking).
// One look for a screenshot: ?look=N&game=x01|cricket|clock|countup&players=1|2&half=1
//   &call=kind&t=ms (the call at t; the board is still)  &callonly=1 (leave the board out)  &age=ms (ms since the numbers changed;
//   under 1000 shows the change under way)  &dpr=1|2|3&over=1.
// Sample summaries have exactly the shape of CONTRACT-darts.md section 3 (made by hand here).

import { createScorer } from '../games/darts/scorer.js';
import { CALL_MS } from '../games/darts/cycle.js';
import { LOOKS } from '../games/darts/tuning.js';

const q = new URLSearchParams(location.search);
const qNum = (k, d) => (q.has(k) && q.get(k) !== '' ? Number(q.get(k)) : d);
const FULL = { w: 820, h: 295 };
const dpr = qNum('dpr', 2);
const players = qNum('players', 2) === 1 ? 1 : 2;
const GAMES = ['x01', 'cricket', 'clock', 'countup'];
const KINDS = [
  ['180', '180'], ['win', 'GAME SHOT'], ['ton', '140'], ['leg', 'LEG'], ['closed', '20 CLOSED'],
  ['bull', 'BULLSEYE'], ['bust', 'BUST'], ['bounce', 'BOUNCE OUT'], ['tie', 'A TIE'],
];

// ---- sample matches; stage 0 is just before the last dart, stage 1 is after it

function sample(game, stage) {
  const after = stage === 1;
  const one = players === 1;
  const base = {
    game, players, names: one ? ['You'] : ['You', 'Them'], turn: 0, over: q.get('over') === '1', winner: q.get('over') === '1' ? 0 : null,
    legs: [1, 0], lastVisit: null, opts: {},
  };
  if (game === 'x01') {
    const rows0 = [
      { scored: 60, left: 441 }, { scored: 100, left: 341 }, { scored: 81, left: 260 }, { scored: 0, left: 260, bust: true }, { scored: 119, left: 141 },
    ];
    const rows1 = [
      { scored: 45, left: 456 }, { scored: 85, left: 371 }, { scored: 26, left: 345 }, { scored: 100, left: 245 }, { scored: 13, left: 232 },
    ];
    if (one) rows0.unshift({ scored: 41, left: 460 }, { scored: 140, left: 320 });
    base.opts = { start: 501, out: 'double', legs: 3 };
    base.visit = after ? ['T20', 'S5'] : ['T20'];
    base.sums = [
      { game, seat: 0, score: after ? 116 : 136, left: after ? 116 : 136, start: 501, legs: 1, thrown: one ? 27 : 18, rows: rows0, avg: 46.3, hint: after ? 'T20 D18' : 'T20 T20 D8' },
      { game, seat: 1, score: 232, left: 232, start: 501, legs: 0, thrown: 15, rows: rows1, avg: 42.1, hint: '' },
    ];
    if (one) { base.opts.legs = 1; base.sums = [base.sums[0]]; }
  } else if (game === 'cricket') {
    const marks0 = { 20: 3, 19: 3, 18: 2, 17: 1, 16: 0, 15: 0, 25: after ? 2 : 1 };
    const marks1 = { 20: 3, 19: 1, 18: 3, 17: 0, 16: 0, 15: 3, 25: 0 };
    base.opts = { points: true };
    base.visit = after ? ['T19', 'D25'] : ['T19'];
    base.sums = [
      { game, seat: 0, score: after ? 60 : 40, legs: 0, thrown: 21, points: after ? 60 : 40, marks: marks0, closed: 2 },
      { game, seat: 1, score: 20, legs: 0, thrown: 18, points: 20, marks: marks1, closed: 3 },
    ];
    if (one) { base.sums = [{ ...base.sums[0], points: 0, closed: 2 }]; base.opts = { points: true }; }
  } else if (game === 'clock') {
    base.visit = after ? ['S9', 'S9'] : ['S9'];
    base.sums = [
      { game, seat: 0, score: after ? 9 : 8, legs: 0, thrown: 24, next: after ? 10 : 9, done: after ? 9 : 8 },
      { game, seat: 1, score: 5, legs: 0, thrown: 24, next: 6, done: 5 },
    ];
    if (one) base.sums = [base.sums[0]];
  } else {
    base.opts = { rounds: 8 };
    base.visit = after ? ['T20', 'S5'] : ['T20'];
    base.sums = [
      { game, seat: 0, score: after ? 296 : 231, legs: 0, thrown: 12, total: after ? 296 : 231, rounds: [45, 100, 26, 60], round: 5, roundsMax: 8 },
      { game, seat: 1, score: 301, legs: 0, thrown: 12, total: 301, rounds: [60, 81, 140, 20], round: 5, roundsMax: 8 },
    ];
    if (one) base.sums = [base.sums[0]];
  }
  base.dart = base.visit.length + 1;
  return base;
}

/** The model at `nowMs` for a board whose numbers changed `age` ms ago. */
function model(look, game, nowMs, age) {
  const m = sample(game, 1);
  m.look = look;
  m.nowMs = nowMs;
  m.changedAt = nowMs - age;
  return m;
}

/** Draw the "before" once so the scorer has something to animate from. */
function prime(scorer, ctx, rect, look, game, nowMs) {
  const m = sample(game, 0);
  m.look = look;
  m.nowMs = nowMs - 1e6;
  m.changedAt = nowMs - 1e6;
  scorer.draw(ctx, rect, m);
}

function mkCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w * dpr;
  c.height = h * dpr;
  c.style.width = `${w}px`;
  c.style.height = `${h}px`;
  return c;
}

const STAGE_BG = [['#8a8f94', '#5f656a'], ['#2a1d12', '#140d08'], ['#0c0820', '#04020c']];

function stageBg(ctx, look, w, h) {
  const g = ctx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, STAGE_BG[look][0]);
  g.addColorStop(1, STAGE_BG[look][1]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

const root = document.getElementById('root');
const bar = document.getElementById('bar');

function single() {
  document.body.classList.add('single');
  bar.style.display = 'none';
  const look = qNum('look', 0);
  const game = GAMES.includes(q.get('game')) ? q.get('game') : 'x01';
  const half = q.get('half') === '1';
  const sc = half ? 0.5 : 1;
  const rect = { x: 0, y: 0, w: FULL.w * sc, h: FULL.h * sc };
  const scorer = createScorer();
  scorer.debug = true;
  const age = qNum('age', 5000);
  const nowMs = 100000;
  if (q.get('callonly') !== '1') {
    const cvS = mkCanvas(rect.w, rect.h);
    root.appendChild(cvS);
    const ctx = cvS.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (age < 1000) prime(scorer, ctx, rect, look, game, nowMs);
    scorer.draw(ctx, rect, model(look, game, nowMs, age));
  }
  const kind = q.get('call');
  if (kind) {
    const text = (KINDS.find((k) => k[0] === kind) || [0, kind.toUpperCase()])[1];
    const w = half ? 300 : 600;
    const cv = mkCanvas(w, w / 2);
    root.appendChild(cv);
    const c2 = cv.getContext('2d');
    c2.setTransform(dpr, 0, 0, dpr, 0, 0);
    stageBg(c2, look, w, w / 2);
    scorer.drawCall(c2, { x: 0, y: 0, w, h: w / 2 }, { kind, text: q.get('text') || text, t: qNum('t', 900), look, nowMs });
  }
  if (q.get('bench') === '1') {
    // milliseconds per draw: the board while its numbers change, then once it is still
    const c = mkCanvas(rect.w, rect.h).getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const timeIt = (a0, fresh) => {
      if (fresh) scorer.dispose();
      const ts = [];
      for (let i = 0; i < 40; i++) {
        const t0 = performance.now();
        scorer.draw(c, rect, model(look, game, nowMs + i * 16, a0 + i * 16));
        c.getImageData(0, 0, 1, 1); // wait for the drawing, not just the commands
        ts.push(performance.now() - t0);
      }
      ts.sort((x, y) => x - y);
      return `${ts[20].toFixed(2)} (first ${ts[39].toFixed(1)})`;
    };
    const moving = timeIt(0, true);
    const still = timeIt(3000, false);
    const out = document.createElement('pre');
    out.textContent = `bench look ${look} ${game}: ${moving} ms median changing, ${still} ms median still`;
    out.style.color = '#fff';
    root.appendChild(out);
  }
  document.title = 'ready';
}

function gallery() {
  const game = GAMES.includes(q.get('game')) ? q.get('game') : 'x01';
  bar.textContent = 'Darts scorer check. ';
  for (const g of GAMES) {
    const a = document.createElement('a');
    a.href = `?game=${g}&players=${players}`;
    a.textContent = g;
    a.style.color = g === game ? '#fff' : '#9cf';
    bar.appendChild(a);
  }
  const p = document.createElement('a');
  p.href = `?game=${game}&players=${players === 1 ? 2 : 1}`;
  p.textContent = players === 1 ? 'two players' : 'one player';
  p.style.color = '#fc8';
  bar.appendChild(p);
  const tickers = [];
  for (let look = 0; look < 3; look++) {
    const scorer = createScorer();
    scorer.debug = true;
    const sec = document.createElement('div');
    sec.className = 'sec';
    sec.innerHTML = `<h2>Look ${look}: ${LOOKS[look]} (${game}, ${players} player${players === 1 ? '' : 's'})</h2>`;
    const cvFull = mkCanvas(FULL.w, FULL.h);
    const cvHalf = mkCanvas(FULL.w / 2, FULL.h / 2);
    const cvCall = mkCanvas(410, 205);
    const r1 = document.createElement('div');
    r1.className = 'row';
    r1.appendChild(cvFull);
    r1.appendChild(cvHalf);
    sec.appendChild(r1);
    const r2 = document.createElement('div');
    r2.className = 'row';
    r2.appendChild(cvCall);
    const btns = document.createElement('div');
    const st = { call: null, changedAt: -1e9 };
    for (const [kind, text] of KINDS) {
      const b = document.createElement('button');
      b.textContent = kind;
      b.addEventListener('click', () => { st.call = { kind, text, start: performance.now() }; });
      btns.appendChild(b);
    }
    const rp = document.createElement('button');
    rp.textContent = 'replay the change';
    rp.addEventListener('click', () => {
      const now = performance.now();
      for (const [cv, r] of [[cvFull, { x: 0, y: 0, w: FULL.w, h: FULL.h }], [cvHalf, { x: 0, y: 0, w: FULL.w / 2, h: FULL.h / 2 }]]) {
        const c = cv.getContext('2d');
        prime(scorer, c, r, look, game, now);
      }
      st.changedAt = now;
    });
    btns.appendChild(rp);
    r2.appendChild(btns);
    sec.appendChild(r2);
    root.appendChild(sec);
    tickers.push((now) => {
      const age = now - st.changedAt;
      for (const [cv, r] of [[cvFull, { x: 0, y: 0, w: FULL.w, h: FULL.h }], [cvHalf, { x: 0, y: 0, w: FULL.w / 2, h: FULL.h / 2 }]]) {
        const c = cv.getContext('2d');
        c.setTransform(dpr, 0, 0, dpr, 0, 0);
        scorer.draw(c, r, model(look, game, now, age));
      }
      const c = cvCall.getContext('2d');
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      stageBg(c, look, 410, 205);
      if (st.call) {
        const t = now - st.call.start;
        if (t < CALL_MS) scorer.drawCall(c, { x: 0, y: 0, w: 410, h: 205 }, { kind: st.call.kind, text: st.call.text, t, look, nowMs: now });
        else st.call = null;
      }
    });
  }
  const loop = (now) => { for (const f of tickers) f(now); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
}

if (q.has('look')) single();
else gallery();
