// Dev page for the bowling scorer (package S).
// Gallery: all three looks at full and half size, a sample game, buttons for every call.
// One look for a screenshot: ?look=N&call=kind&t=ms&half=1 (t fixed; without t the call loops).
// Other options: sample=mid|end, frames=5|10, players=1|2, turn=0|1, dpr=1|2|3, bg=0.

import { createScorer, CALL_KINDS } from '../games/bowling/scorer.js';
import { CALL_MS } from '../games/bowling/cycle.js';
import { LOOKS } from '../games/bowling/tuning.js';

const q = new URLSearchParams(location.search);
const qNum = (k, d) => (q.has(k) && q.get(k) !== '' ? Number(q.get(k)) : d);
const FULL = { w: 820, h: 142 };
const dpr = qNum('dpr', 2);
const sample = q.get('sample') || 'mid';
const frames = qNum('frames', 10) === 5 ? 5 : 10;
const players = qNum('players', 2) === 1 ? 1 : 2;

// ---- a sample game, scored by hand here so this page needs nothing else

const SAMPLES = {
  mid: {
    a: [[10], [7, 3], [9, 0], [10], [10], [10], ['F', 6], [8]],
    b: [[9, 1], [10], [8, 1], [0, 0], [7, 2], [10], [6, 4]],
    turn: 0, frame: 8, ball: 2,
  },
  end: {
    a: [[10], [7, 3], [9, 0], [10], [10], [10], ['F', 6], [8, 1], [10], [7, 2]],
    b: [[9, 1], [10], [8, 1], [0, 0], [7, 2], [10], [6, 4], [10], [10], [10, 10, 9]],
    turn: 1, frame: 10, ball: 3,
  },
};

const val = (v) => (v === 'F' ? 0 : v);

function makeSheet(list, nFrames) {
  const sheet = [];
  const flat = [];
  const start = [];
  for (let f = 0; f < nFrames; f++) {
    start.push(flat.length);
    const fr = list[f] || [];
    for (const v of fr) flat.push(val(v));
  }
  let run = 0;
  for (let f = 0; f < nFrames; f++) {
    const fr = list[f] || [];
    const last = f === nFrames - 1;
    const marks = [];
    let standing = 10;
    for (let i = 0; i < fr.length; i++) {
      const v = fr[i];
      const n = val(v);
      if (v === 'F') marks.push('F');
      else if (n === standing && standing === 10) marks.push('X');
      else if (n === standing) marks.push('/');
      else marks.push(n === 0 ? '-' : String(n));
      standing -= n;
      if (standing === 0) standing = 10;
    }
    let cum = null;
    const s = start[f];
    if (!last) {
      if (fr[0] === 10) {
        if (flat.length >= s + 3) { run += 10 + flat[s + 1] + flat[s + 2]; cum = run; }
      } else if (fr.length === 2) {
        if (val(fr[0]) + val(fr[1]) === 10) {
          if (flat.length >= s + 3) { run += 10 + flat[s + 2]; cum = run; }
        } else { run += val(fr[0]) + val(fr[1]); cum = run; }
      }
    } else {
      const sum = fr.reduce((a, b) => a + val(b), 0);
      const done = fr.length === 3 || (fr.length === 2 && val(fr[0]) + val(fr[1]) < 10 && fr[0] !== 10);
      if (done) { run += sum; cum = run; }
    }
    sheet.push({ marks, cum });
  }
  return sheet;
}

function buildModel(look, nowMs, call) {
  const S = SAMPLES[sample] || SAMPLES.mid;
  const cut = (arr) => (frames === 5 ? arr.slice(0, 5) : arr);
  const a = makeSheet(cut(S.a), frames);
  const b = makeSheet(cut(S.b), frames);
  const last = (sh) => { let v = 0; for (const f of sh) if (f.cum !== null) v = f.cum; return v; };
  const turn = q.has('turn') ? qNum('turn', 0) : S.turn;
  return {
    look, nowMs, frames, players,
    sheets: players === 2 ? [a, b] : [a],
    names: ['ALEX', 'SAM'],
    scores: [last(a), last(b)],
    turn,
    frame: frames === 5 ? Math.min(frames, 5) : S.frame,
    ball: S.ball,
    call,
  };
}

// ---- canvases

function mkCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w * dpr;
  c.height = h * dpr;
  c.style.width = `${w}px`;
  c.style.height = `${h}px`;
  return c;
}

const STAGE_BG = [
  ['#e2bb7a', '#c99a55'], // maple
  ['#c4802a', '#8c5412'], // amber wood
  ['#0c0820', '#04020c'], // black light
];

function stageBg(ctx, look, w, h) {
  const g = ctx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, STAGE_BG[look][0]);
  g.addColorStop(1, STAGE_BG[look][1]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = look === 2 ? 'rgba(80,60,160,0.35)' : 'rgba(80,40,0,0.25)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x < w; x += 27) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, h); }
  ctx.stroke();
}

const scorer = createScorer();

function drawSheet(cv, look, rect, nowMs, call) {
  const ctx = cv.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  scorer.draw(ctx, rect, buildModel(look, nowMs, call));
}

function drawStage(cv, look, w, h, nowMs, call) {
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (q.get('bg') === '0') { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h); } else stageBg(ctx, look, w, h);
  scorer.drawCall(ctx, { x: 0, y: 0, w, h }, call ? { kind: call.kind, t: call.t, look, nowMs } : null);
}

// ---- the views

const root = document.getElementById('root');
const bar = document.getElementById('bar');
const tickers = [];

function single() {
  document.body.classList.add('single');
  bar.style.display = 'none';
  const look = qNum('look', 0);
  const half = q.get('half') === '1';
  const sc = half ? 0.5 : 1;
  const rect = { x: 0, y: 0, w: FULL.w * sc, h: FULL.h * sc };
  const kind = q.get('call');
  const cvS = mkCanvas(rect.w, rect.h);
  root.appendChild(cvS);
  let cvT = null;
  const stageW = rect.w;
  const stageH = kind ? (half ? 210 : 420) : 0;
  if (kind) { cvT = mkCanvas(stageW, stageH); root.appendChild(cvT); }
  const fixed = q.has('t');
  const t0 = performance.now();
  const frame = (now) => {
    const t = fixed ? qNum('t', 0) : (now - t0) % (CALL_MS + 500);
    const call = kind ? { kind, t } : null;
    const nowMs = fixed ? (q.has('now') ? qNum('now', 0) : 1500 + t) : now;
    drawSheet(cvS, look, rect, nowMs, call);
    if (cvT) drawStage(cvT, look, stageW, stageH, nowMs, call);
    if (!fixed) requestAnimationFrame(frame);
  };
  frame(performance.now());
  document.title = 'ready';
}

function gallery() {
  const playing = [null, null, null];
  for (let look = 0; look < 3; look++) {
    const sec = document.createElement('div');
    sec.className = 'sec';
    sec.innerHTML = `<h2>Look ${look}: ${LOOKS[look]}</h2>`;
    const cvFull = mkCanvas(FULL.w, FULL.h);
    const cvHalf = mkCanvas(FULL.w / 2, FULL.h / 2);
    const cvCall = mkCanvas(410, 210);
    const r1 = document.createElement('div');
    r1.className = 'row';
    const cap1 = document.createElement('div');
    cap1.className = 'cap';
    cap1.textContent = 'full size 820 x 142, and one iPad 410 x 71';
    sec.appendChild(cap1);
    r1.appendChild(cvFull);
    r1.appendChild(cvHalf);
    sec.appendChild(r1);
    const r2 = document.createElement('div');
    r2.className = 'row';
    r2.appendChild(cvCall);
    const btns = document.createElement('div');
    for (const k of CALL_KINDS) {
      const b = document.createElement('button');
      b.textContent = k;
      b.addEventListener('click', () => { playing[look] = { kind: k, start: performance.now() }; });
      btns.appendChild(b);
    }
    const all = document.createElement('button');
    all.textContent = 'all in turn';
    all.addEventListener('click', () => { playing[look] = { kind: CALL_KINDS[0], start: performance.now(), seq: true }; });
    btns.appendChild(all);
    r2.appendChild(btns);
    sec.appendChild(r2);
    root.appendChild(sec);
    tickers.push((now) => {
      let p = playing[look];
      let call = null;
      if (p) {
        let t = now - p.start;
        if (t >= CALL_MS + 300 && p.seq) {
          const i = CALL_KINDS.indexOf(p.kind) + 1;
          if (i < CALL_KINDS.length) { p = playing[look] = { kind: CALL_KINDS[i], start: now, seq: true }; t = 0; }
        }
        if (t < CALL_MS) call = { kind: p.kind, t };
        else if (!p.seq) playing[look] = null;
      }
      drawSheet(cvFull, look, { x: 0, y: 0, w: FULL.w, h: FULL.h }, now, call);
      drawSheet(cvHalf, look, { x: 0, y: 0, w: FULL.w / 2, h: FULL.h / 2 }, now, call);
      drawStage(cvCall, look, 410, 210, now, call);
    });
  }
  const loop = (now) => { for (const f of tickers) f(now); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
}

if (q.has('look')) single();
else {
  bar.textContent = 'Scorer check: sample game in progress; press a call button to play it. URL options: ?look=N&call=kind&t=ms&half=1&sample=mid|end&frames=5|10&players=1|2';
  gallery();
}
