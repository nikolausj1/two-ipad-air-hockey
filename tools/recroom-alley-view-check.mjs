// Node check for the alley view (CONTRACT-alley section 6). No browser: a stub
// document, canvas and 2D context that accept every call, plus a few checks
// that the ball really is a turning sphere. Run: node tools/recroom-alley-view-check.mjs

let failed = 0;
function check(name, ok, extra) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`);
  if (!ok) failed++;
}

// ---- stub canvas

const calls = { drawImage: 0, putImageData: 0, createImageData: 0, canvases: 0, setTransform: 0 };
const allCanvases = []; // every canvas the view made, to check the size limits
function makeCtx(canvas) {
  const target = {
    canvas,
    getTransform: () => canvas.__matrix || ({ a: canvas.__scale || 1, b: 0, c: 0, d: canvas.__scale || 1, e: 0, f: 0 }),
    createImageData: (w, h) => { calls.createImageData++; return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; },
    getImageData: (x, y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: (img) => { calls.putImageData++; calls.lastPut = img; },
    drawImage: () => { calls.drawImage++; },
    setTransform: () => { calls.setTransform++; },
    measureText: (t) => ({ width: String(t).length * 10 }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
  };
  return new Proxy(target, {
    get(t, k) {
      if (k in t) return t[k];
      return () => undefined; // any method
    },
    set(t, k, v) { t[k] = v; return true; },
  });
}
globalThis.document = {
  createElement(tag) {
    calls.canvases++;
    const cv = { tag, width: 300, height: 150, getContext() { return (this.__ctx ||= makeCtx(this)); } };
    allCanvases.push(cv);
    return cv;
  },
};
globalThis.performance ||= { now: () => Date.now() };

const { alleyGeometry, TUNING } = await import('../public/recroom/games/alley/tuning.js');
const { createView, __test } = await import('../public/recroom/games/alley/view.js');
const { PALETTE, FONT, WOODS } = await import('../public/recroom/games/alley/theme.js');

// ---- theme

for (const k of ['railYellow', 'railYellowDark', 'cork', 'corkDark', 'cream', 'creamDark', 'ink', 'board', 'boardDark', 'rope', 'glass', 'segment', 'segmentOff', 'aluminium', 'steel', 'lampCream', 'lampGold']) {
  if (typeof PALETTE[k] !== 'string') check(`PALETTE.${k}`, false);
}
check('theme shape', Object.keys(FONT).join() === 'marquee,plate,numeral' && WOODS.length === 9);

// ---- the view over many frames

const ST = { LANE: 1, AIR: 2, BOARD: 3, DROP: 4 };
const geos = [{ W: 820, H: 1180, G: 0 }, { W: 820, H: 1180, G: 83 }].map((cfg) => alleyGeometry(cfg, TUNING));
let ok = true;
let msg = '';
try {
  for (const geo of geos) {
    const view = createView({ geo, tuning: TUNING });
    for (const scale of [1, 2]) {
      const cv = { width: 1640, height: 2360, __scale: scale, getContext() { return (this.__ctx ||= makeCtx(this)); } };
      const ctx = cv.getContext('2d');
      view.drawBackdrop(ctx, cv.width, cv.height);
      const hole = geo.rings[0].hole;
      for (let f = 0; f < 40; f++) {
        const t = f * 16.7;
        const balls = [
          { id: 1, x: geo.W / 2 + 4 * f, y: geo.y1 - 40 * f, z: 0, vx: 0, vy: 0, vz: 0, st: ST.LANE, t: 0, air: 0, hole: null },
          { id: 2, x: geo.W / 2 - 3 * f, y: geo.lipY - 10 - 6 * f, z: geo.rampH + 20 * f - 0.5 * f * f, vx: 0, vy: 0, vz: 0, st: ST.AIR, t: 0.1, air: 0.1, hole: null },
          { id: 3, x: geo.rings[2].cx - 60, y: geo.rings[2].cy + 20 + f, z: 30, vx: 0, vy: 0, vz: 0, st: ST.BOARD, t: 0, air: 1, hole: null },
          { id: 4, x: hole.x, y: hole.y, z: 0, vx: 0, vy: 0, vz: 0, st: ST.DROP, t: f * 0.01, air: 1, hole: 'r10' },
          { id: 5, x: geo.W / 2, y: (geo.troughY + geo.boardY1) / 2, z: 0, vx: 0, vy: 0, vz: 0, st: ST.DROP, t: f * 0.01, air: 1, hole: 'trough' },
          { id: 6, x: geo.W / 2 + 100, y: geo.nearFoulY, z: 0, vx: 0, vy: 0, vz: 0, st: ST.LANE, t: 0, air: 0, hole: null },
        ];
        view.draw(ctx, {
          balls,
          hand: f % 3 === 0 ? null : { id: 7, x: geo.homeX + f, y: geo.homeY, },
          waiting: Math.max(0, 8 - (f >> 3)),
          firstId: f % 3 === 0 ? 7 : 8,
          score: [0, 7, 30, 120, 999, 450][f % 6],
          played: f % 10,
          lamps: { open: f % 2 === 0, winner: f % 5 < 3 },
          nowMs: t,
        });
      }
    }
    view.setGeo(geo, TUNING);
    view.dispose();
    view.dispose();
    // After dispose it must be able to draw again.
    const cv2 = { width: 820, height: 1180, __scale: 1, getContext() { return (this.__ctx ||= makeCtx(this)); } };
    view.draw(cv2.getContext('2d'), { balls: [], hand: null, waiting: 0, firstId: 1, score: 0, played: 0, lamps: { open: false, winner: false }, nowMs: 0 });
    view.dispose();
  }
} catch (e) {
  ok = false;
  msg = e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : String(e);
}
check('createView / drawBackdrop / draw / dispose run without throwing', ok, msg);
check('draw never reset the transform', calls.setTransform === 0);

// ---- M2: toBeat, the seam target, rotation, and the canvas size limits

const emptyFrame = (extra) => ({ balls: [], hand: null, waiting: 0, firstId: 1, score: 12, played: 3, lamps: { open: false, winner: false }, nowMs: 0, ...extra });
function imagesFor(view, frame, cvOpts) {
  const cv = { width: 1640, height: 2360, __scale: 2, getContext() { return (this.__ctx ||= makeCtx(this)); }, ...cvOpts };
  const ctx = cv.getContext('2d');
  view.draw(ctx, frame); // first draw bakes
  const before = calls.drawImage;
  view.draw(ctx, frame);
  return calls.drawImage - before;
}
{
  const geo = alleyGeometry({ W: 820, H: 1180, G: 83 }, TUNING);
  const view = createView({ geo, tuning: TUNING });
  const none = imagesFor(view, emptyFrame({}));
  const nul = imagesFor(view, emptyFrame({ toBeat: null }));
  const undef = imagesFor(view, emptyFrame({ toBeat: undefined }));
  const nan = imagesFor(view, emptyFrame({ toBeat: Number.NaN }));
  const t345 = imagesFor(view, emptyFrame({ toBeat: 345 }));
  const t7 = imagesFor(view, emptyFrame({ toBeat: 7 }));
  const t0 = imagesFor(view, emptyFrame({ toBeat: 0 }));
  check('toBeat null / undefined / NaN draw nothing extra', none === nul && none === undef && none === nan, `${none} images`);
  check('toBeat 345 draws the window and three digits', t345 - none === 4, `+${t345 - none}`);
  check('toBeat 7 and 0 draw the window and one lit digit (leading zeros unlit)', t7 - none === 2 && t0 - none === 2, `+${t7 - none}, +${t0 - none}`);
  view.dispose();
}

// The seam target has the shuffleboard's signature and draws the same ring and cross.
function spy() {
  const log = [];
  const ctx = new Proxy({}, {
    get: (t, k) => (k in t ? t[k] : (...a) => { log.push([k, ...a.map((v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v))]); }),
    set: (t, k, v) => { log.push([`set ${String(k)}`, v]); t[k] = v; return true; },
  });
  return { ctx, log };
}
{
  const geo = geos[1];
  const view = createView({ geo, tuning: TUNING });
  check('view.drawSeamTarget is a function of (ctx, cfg)', typeof view.drawSeamTarget === 'function' && view.drawSeamTarget.length === 2);
  const cfg = { W: 820, H: 1180, G: 83 };
  const a = spy();
  view.drawSeamTarget(a.ctx, cfg);
  const arc = a.log.find((e) => e[0] === 'arc');
  check('seam target ring is centred on the seam, radius 0.32 W', !!arc && arc[1] === 410 && arc[2] === 1221.5 && Math.abs(arc[3] - 262.4) < 1e-6, JSON.stringify(arc));
  check('seam target has a cross (four strokes of the diagonals) and balances save / restore', a.log.filter((e) => e[0] === 'lineTo').length === 4 && a.log.filter((e) => e[0] === 'save').length === a.log.filter((e) => e[0] === 'restore').length);
  try {
    const shuf = await import('../public/recroom/games/shuffleboard/view.js');
    const sv = shuf.createView({ geo: {}, tuning: {} });
    const b = spy();
    sv.drawSeamTarget(b.ctx, cfg);
    check('seam target draws exactly what the shuffleboard\'s does', JSON.stringify(a.log) === JSON.stringify(b.log));
  } catch (e) {
    console.log(`skip shuffleboard seam comparison: ${e && e.message}`);
  }
  view.dispose();
}

// Two iPads at device pixel ratio 2: the machine is about 1640 x 4800 px, so it has to come in bands.
{
  const geo = geos[1];
  const view = createView({ geo, tuning: TUNING });
  const before = allCanvases.length;
  const cv = { width: 1640, height: 2360, __scale: 2, getContext() { return (this.__ctx ||= makeCtx(this)); } };
  const ctx = cv.getContext('2d');
  let msg2 = '';
  try {
    view.draw(ctx, emptyFrame({ toBeat: 120, balls: [{ id: 1, x: 410, y: 600, z: 0, st: ST.LANE, t: 0, air: 0, hole: null }] }));
  } catch (e) { msg2 = String(e && e.stack); }
  const made = allCanvases.slice(before);
  let side = 0;
  let area = 0;
  for (const c of made) { side = Math.max(side, c.width, c.height); area = Math.max(area, c.width * c.height); }
  const inf = view.info();
  check('dpr 2 two-iPad draw does not throw', msg2 === '', msg2);
  check('no canvas over 4096 px a side or 16 million px', side <= 4096 && area <= 16e6, `largest side ${side}, largest area ${area}`);
  check('the machine came in two or more bands at full pixel scale', inf.tilesPx.length >= 2 && inf.machinePx[0] === 1640 && inf.machinePx[1] >= 4800, `bands ${JSON.stringify(inf.tilesPx)}, machine ${inf.machinePx}`);
  const rows = inf.tilesPx.reduce((n, t) => n + t[1], 0);
  check('bands overlap, so there is no join to show', rows > inf.machinePx[1] && inf.tilesPx.every((t) => t[0] === 1640), `${rows} rows for ${inf.machinePx[1]}`);
  console.log(`     largest canvas at dpr 2 two-iPad size: ${side} px a side, ${(area / 1e6).toFixed(2)} Mpx; machine ${inf.machinePx.join(' x ')} px in ${inf.tilesPx.length} bands`);
  view.dispose();
}

// A turning lane: any rotation draws, a flipped one too, and bands off screen are skipped.
{
  const geo = geos[1];
  const view = createView({ geo, tuning: TUNING });
  const mk = (m) => ({ width: 1640, height: 2360, __matrix: m, getContext() { return (this.__ctx ||= makeCtx(this)); } });
  const rot = (deg, ty) => { const a = (deg * Math.PI) / 180; return { a: 2 * Math.cos(a), b: 2 * Math.sin(a), c: -2 * Math.sin(a), d: 2 * Math.cos(a), e: 820, f: ty }; };
  let ok2 = true;
  let msg3 = '';
  try {
    for (const deg of [0, 17, 90, 180, 233, 359]) view.draw(mk(rot(deg, 1000)).getContext('2d'), emptyFrame({ toBeat: 5 }));
  } catch (e) { ok2 = false; msg3 = String(e && e.stack); }
  check('lane drawn at 0, 17, 90, 180, 233 and 359 degrees', ok2, msg3);
  // The far screen shows only the far half, so the other band need not be blitted; a screen over the join needs both.
  const count = (m) => imagesFor(view, emptyFrame({}), { __matrix: m, __scale: undefined });
  const far = count({ a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 });
  const over = count({ a: 2, b: 0, c: 0, d: 2, e: 0, f: -1200 });
  check('a band wholly off screen is not blitted, one on screen is', far + 1 === over, `${far} images vs ${over} over the join`);
  view.dispose();
}

// ---- the real sim's balls, if package A's file is there

try {
  const simMod = await import('../public/recroom/games/alley/sim.js');
  const geo = geos[0];
  const sim = simMod.createSim({ W: 820, H: 1180, G: 0 }, TUNING);
  const view = createView({ geo, tuning: TUNING });
  const cv = { width: 820, height: 1180, __scale: 1, getContext() { return (this.__ctx ||= makeCtx(this)); } };
  const ctx = cv.getContext('2d');
  const states = new Set();
  let draws = 0;
  for (const sp of [1500, 1900, 2300, 2800]) {
    sim.shoot({ x: geo.W / 2, y: geo.nearFoulY, vx: 30, vy: -sp });
    for (let i = 0; i < 1500 && sim.moving; i++) {
      sim.step();
      if (i % 2 === 0) {
        for (const b of sim.balls) states.add(b.st);
        view.draw(ctx, { balls: sim.balls, hand: null, waiting: 3, firstId: sim.nextId, score: 20, played: 4, lamps: { open: true, winner: false }, nowMs: i * 8.33 });
        draws++;
      }
    }
  }
  check('drew real sim balls through a full roll', draws > 50, `${draws} frames, states seen: ${[...states].sort().join(',')}`);
  // A ball drawn by the view shows grain: more than one wood colour. (A ball whose orientation
  // matrix is broken reads a single texel, so green / red is the same in every pixel.)
  {
    const d = calls.lastPut && calls.lastPut.data;
    let lo = 9;
    let hi = 0;
    if (d) {
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] === 255 && d[i] > 60) {
          const q = d[i + 1] / d[i];
          if (q < lo) lo = q;
          if (q > hi) hi = q;
        }
      }
    }
    check('a ball drawn by the view shows wood grain', hi - lo > 0.1, `green/red from ${lo.toFixed(3)} to ${hi.toFixed(3)}`);
  }
} catch (e) {
  console.log(`skip sim check: ${e && e.message}`);
}

// ---- the ball is a sphere that turns

const { bakeWood, bakeSphere, rasterBall, TEX } = __test;
const tex = WOODS.map(bakeWood);
check('nine wood textures baked', tex.length === 9 && tex.every((t) => t.length === 6 * TEX * TEX));
const distinct = new Set(tex.map((t) => t[1234] + ':' + t[40000] + ':' + t[3 * TEX * TEX + 77])).size;
check('the nine woods differ', distinct === 9, `${distinct} distinct samples`);

const sph = bakeSphere(40);
const eye = [1, 0, 0, 0, 1, 0, 0, 0, 1];
function rot(m, ax, ay, az, a) {
  const c = Math.cos(a); const s = Math.sin(a); const t = 1 - c;
  const R = [t * ax * ax + c, t * ax * ay - s * az, t * ax * az + s * ay, t * ax * ay + s * az, t * ay * ay + c, t * ay * az - s * ax, t * ax * az - s * ay, t * ay * az + s * ax, t * az * az + c];
  const o = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = R[i * 3] * m[j] + R[i * 3 + 1] * m[3 + j] + R[i * 3 + 2] * m[6 + j];
  return o;
}
function img(m) {
  const out = new Uint32Array(sph.D * sph.D);
  rasterBall(sph, tex[1], m, out);
  return out;
}
const a = img(eye);
const b = img(rot(eye, 0, 1, 0, 0.5)); // a quarter turn about the screen's vertical axis
let diff = 0;
let n = 0;
for (let i = 0; i < a.length; i++) if (a[i] !== 0) { n++; if (a[i] !== b[i]) diff++; }
check('turning the orientation changes the ball image', diff > n * 0.8, `${diff}/${n} pixels`);
check('same orientation gives the same image', img(eye).every((v, i) => v === a[i]));
// Rolling right: grain at the centre of the ball should move right. Track a feature.
const c1 = img(rot(eye, 0, 1, 0, 0.12));
// Pixels of image a shifted right by ~ r*0.12 px should match c1 near the centre better than unshifted.
function score(shift) {
  let e = 0;
  const D = sph.D;
  const cy = D >> 1;
  for (let dy = -6; dy <= 6; dy++) {
    for (let x = D / 2 - 14; x < D / 2 + 14; x++) {
      const i0 = (cy + dy) * D + (x - shift);
      const i1 = (cy + dy) * D + x;
      e += Math.abs((a[i0] & 255) - (c1[i1] & 255));
    }
  }
  return e;
}
check('rolling right moves the grain to the right', score(5) < score(0) && score(5) < score(-5), `error 0:${score(0)} +5:${score(5)} -5:${score(-5)}`);

// ---- cost

const t0 = performance.now();
const out = new Uint32Array(sph.D * sph.D);
let m = eye;
for (let i = 0; i < 90; i++) { m = rot(m, 0.3, 0.9, 0.1, 0.05); rasterBall(sph, tex[i % 9], m, out); }
const per = (performance.now() - t0) / 90;
check('raster cost of one 40px ball', per < 1.5, `${per.toFixed(3)} ms; nine balls about ${(per * 9).toFixed(2)} ms`);

// ---- banned words

import { readFileSync } from 'node:fs';
const bad = ['view.js', 'theme.js'].some((f) => new RegExp(['sk', 'ee'].join(''), 'i').test(readFileSync(new URL(`../public/recroom/games/alley/${f}`, import.meta.url), 'utf8')));
check('no banned brand words', !bad);

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
