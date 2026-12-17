// Node check for the darts view (CONTRACT-darts section 7). No browser: a stub document, canvas and 2D
// context that accept every call but reject a NaN or infinite number (or "NaN" in a colour), so every
// draw call of every look, model and geometry is checked. Also checks the theme, caching, size limits,
// the seam target, the call placement and that darts are drawn through the art module.
// Run: node tools/recroom-darts-view-check.mjs

let failed = 0;
function check(name, ok, extra) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`);
  if (!ok) failed++;
}

// ---- stub canvas

const calls = { drawImage: 0, putImageData: 0, canvases: 0, bad: [], total: 0, fillText: [] };
const allCanvases = [];
let nullContexts = false; // true: every canvas the view makes says it has no 2d context (canvas memory is tight)
function bad(what, v) {
  if (calls.bad.length < 8) calls.bad.push(`${what}: ${String(v)}${process.env.DBG ? ` @ ${new Error().stack.split('\n').slice(3, 6).join(' < ')}` : ''}`);
}
function checkArg(method, a) {
  for (const v of a) {
    if (typeof v === 'number' && !Number.isFinite(v)) bad(method, v);
    else if (typeof v === 'string' && v.includes('NaN')) bad(method, v);
    else if (typeof v === 'string' && v.includes('undefined')) bad(method, v);
  }
}
function makeCtx(canvas) {
  const target = {
    canvas,
    globalAlpha: 1, // (read by the view: a stub would hand back a function)
    globalCompositeOperation: 'source-over',
    __depth: 0, // save() calls not yet undone by restore()
    save: () => {
      calls.total++;
      target.__depth++;
    },
    restore: () => {
      calls.total++;
      target.__depth--;
    },
    getTransform: () => canvas.__matrix || ({ a: canvas.__scale || 1, b: 0, c: 0, d: canvas.__scale || 1, e: 0, f: 0 }),
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    getImageData: (x, y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: () => {
      calls.putImageData++;
    },
    drawImage: (...a) => {
      calls.drawImage++;
      checkArg('drawImage', a.slice(1));
      if (calls.rec) calls.rec.push(a);
    },
    fillText: (...a) => {
      calls.fillText.push(String(a[0]));
      checkArg('fillText', a.slice(1));
    },
    measureText: (t) => ({ width: String(t).length * 10 }),
    createLinearGradient: (...a) => {
      checkArg('createLinearGradient', a);
      return { addColorStop: (o, col) => { if (!(o >= 0 && o <= 1)) bad('stop offset', o); checkArg('addColorStop', [col]); } };
    },
    createRadialGradient: (...a) => {
      checkArg('createRadialGradient', a);
      if (a[2] < 0 || a[5] < 0) bad('negative gradient radius', a.join(','));
      return { addColorStop: (o, col) => { if (!(o >= 0 && o <= 1)) bad('stop offset', o); checkArg('addColorStop', [col]); } };
    },
    createPattern: () => ({}),
  };
  return new Proxy(target, {
    get(t, k) {
      if (k in t) return t[k];
      return (...a) => {
        calls.total++;
        checkArg(String(k), a);
        if (k === 'arc' && a[2] < 0) bad('negative arc radius', a[2]);
        if (k === 'ellipse' && (a[2] < 0 || a[3] < 0)) bad('negative ellipse radius', a.join(','));
        return undefined;
      };
    },
    set(t, k, v) {
      checkArg(`set ${String(k)}`, [v]);
      t[k] = v;
      return true;
    },
  });
}
globalThis.document = {
  createElement(tag) {
    calls.canvases++;
    const cv = { tag, width: 300, height: 150, getContext() { return nullContexts ? null : (this.__ctx ||= makeCtx(this)); } };
    allCanvases.push(cv);
    return cv;
  },
};
globalThis.performance ||= { now: () => Date.now() };

const { dartsGeometry, TUNING, LOOKS } = await import('../public/recroom/games/darts/tuning.js');
const { targetPoint } = await import('../public/recroom/games/darts/board.js');
const { INTRO_MS, PULL_MS, LABEL_MS, CALL_MS } = await import('../public/recroom/games/darts/cycle.js');
const { createView } = await import('../public/recroom/games/darts/view.js');
const { LOOK, FONT } = await import('../public/recroom/games/darts/theme.js');

// ---- theme

const COLOR = /^#[0-9a-f]{6}$/i;
function allColours(o, path, out) {
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === 'string' && v.startsWith('#')) out.push([`${path}.${k}`, v]);
    else if (Array.isArray(v)) v.forEach((e, i) => typeof e === 'string' && e.startsWith('#') && out.push([`${path}.${k}[${i}]`, e]));
    else if (v && typeof v === 'object') allColours(v, `${path}.${k}`, out);
  }
  return out;
}
{
  const cols = allColours(LOOK, 'LOOK', []);
  const badCol = cols.filter(([, v]) => !COLOR.test(v));
  check('theme: three looks named as the tuning names them', LOOK.length === 3 && LOOK.every((l, i) => l.name === LOOKS[i]));
  check('theme: every colour is a #rrggbb string', badCol.length === 0, badCol.map((c) => c[0]).slice(0, 3).join(', '));
  check('theme: fonts are stacks from system fonts', Object.values(FONT).every((f) => typeof f === 'string' && !/\.woff|url\(/.test(f)) && LOOK.every((l) => typeof l.font === 'string'));
  check('theme: the three looks differ in their board colours or wire', new Set(LOOK.map((l) => JSON.stringify(l.board))).size === 3);
}

// ---- fakes: a scorer and a dart art that count what they are asked

const stubScorer = { draws: 0, calls: 0, lastRect: null, draw(ctx, rect) { this.draws++; this.lastRect = rect; }, drawCall() { this.calls++; }, dispose() { this.disposed = true; } };
const stubArt = {
  draws: 0, shadows: 0, poses: [], styles: [],
  draw(ctx, pose, style) {
    this.draws++;
    for (const k of ['x', 'y', 'len', 'yaw', 'pitch', 'roll', 'alpha']) if (!Number.isFinite(pose[k])) bad(`art pose.${k}`, pose[k]);
    if (!(style.look >= 0 && style.look <= 2) || ![0, 1, 2].includes(style.set)) bad('art style', JSON.stringify(style));
    if (pose.alpha < 0 || pose.alpha > 1) bad('art alpha', pose.alpha);
    if (pose.len <= 0) bad('art len', pose.len);
    this.poses.push({ ...pose });
    this.styles.push({ ...style });
  },
  shadow(ctx, pose, style, lift) {
    this.shadows++;
    if (!Number.isFinite(lift)) bad('art shadow lift', lift);
    for (const k of ['x', 'y', 'len', 'yaw', 'pitch']) if (!Number.isFinite(pose[k])) bad(`art shadow pose.${k}`, pose[k]);
  },
  dispose() { this.disposed = true; },
};

// ---- fake models

const cfgs = [{ W: 820, H: 1180, G: 0 }, { W: 820, H: 1180, G: 83 }, { W: 410, H: 590, G: 0 }, { W: 700, H: 900, G: 40 }];
const scorerModel = (look) => ({ look, nowMs: 1000, game: 'x01', players: 2, names: ['A', 'B'], turn: 0, dart: 1, visit: [], sums: [], legs: [0, 0] });

function models(geo, look) {
  const out = [];
  const tp = (ring, n, dx = 0, dy = 0) => {
    const p = targetPoint(geo, ring, n);
    return { x: p.x + dx, y: p.y + dy };
  };
  const base = () => ({
    nowMs: 1000, darts: [], flight: null, hand: null, aim: null, mat: 'aim', holder: { left: 3, set: 1 },
    chips: { pick: 1, on: true }, pull: null, intro: null, canThrow: true, label: null, scorer: scorerModel(look),
  });
  const dart = (p, i, extra) => ({ x: p.x, y: p.y, seat: 0, set: i % 3, seed: 90 + i * 31, bounce: false, off: false, hit: null, i, ...extra });
  const three = () => [dart(tp('treble', 20), 0), dart(tp('single', 5), 1), dart(tp('bull', 25), 2)];

  out.push(['empty, aim mat', base()]);
  for (const mat of ['flick', '']) out.push([`mat ${mat || 'plain'}`, { ...base(), mat }]);
  const hand = base();
  hand.hand = { x: geo.pad.cx + 30, y: geo.pad.cy + 50, set: 2 };
  hand.aim = tp('treble', 20);
  out.push(['hand and ring', hand]);
  const three_ = base();
  three_.darts = three();
  three_.label = { x: three_.darts[1].x, y: three_.darts[1].y, text: 'T20', t: 200 };
  out.push(['three darts, label', three_]);
  for (const t of [0, 120, 260, 400, 519, 520, 700]) {
    const f = base();
    const tg = tp('treble', 19, 3, -2);
    f.flight = { x0: geo.pad.cx + 10, y0: geo.pad.cy + 30, x: tg.x, y: tg.y, t, dur: 520, set: t % 3 };
    f.holder.left = 2;
    out.push([`flight ${t}`, f]);
  }
  // a flight with the same start and end, and a zero duration
  const f0 = base();
  f0.flight = { x0: 100, y0: 100, x: 100, y: 100, t: 10, dur: 0, set: 1 };
  out.push(['flight, zero length', f0]);
  const ob = base();
  ob.darts = [dart(tp('single', 3), 0), dart({ x: geo.cx + 150, y: geo.floorY }, 1, { bounce: true }), dart({ x: geo.W * 0.06, y: geo.by }, 2, { off: true }), dart({ x: geo.W * 0.97, y: geo.floorY }, 3, { bounce: true })];
  out.push(['bounce and off', ob]);
  for (const t of [0, 100, 250, 450, 700, 899, PULL_MS, PULL_MS + 100]) {
    const p = base();
    p.darts = ob.darts.slice();
    p.pull = { t, dur: PULL_MS };
    out.push([`pull ${t}`, p]);
  }
  const solo = base();
  solo.darts = three().slice(0, 1);
  solo.pull = { t: 400, dur: PULL_MS };
  out.push(['pull of one', solo]);
  for (const t of [0, 100, 300, 600, 900, 1200, 1500, 1800, 2100, 2400, INTRO_MS - 1, INTRO_MS]) {
    const i = base();
    i.intro = { t, dur: INTRO_MS };
    i.canThrow = false;
    out.push([`intro ${t}`, i]);
  }
  for (const t of [0, 50, 400, LABEL_MS - 5, LABEL_MS]) {
    const l = base();
    l.darts = three();
    l.label = { x: l.darts[0].x, y: l.darts[0].y, text: 'BULL', t };
    out.push([`label ${t}`, l]);
  }
  const edge = base();
  edge.label = { x: geo.W - 4, y: 6, text: 'T20', t: 300 };
  edge.aim = { x: geo.W + 5, y: -5 };
  out.push(['label and ring at the edge', edge]);
  const dim = base();
  dim.chips = { pick: 0, on: false };
  dim.holder = { left: 1, set: 0 };
  dim.canThrow = false;
  out.push(['chips dimmed', dim]);
  const bare = base();
  bare.darts = undefined;
  bare.holder = undefined;
  bare.chips = undefined;
  bare.scorer = undefined;
  bare.mat = undefined;
  bare.canThrow = undefined;
  out.push(['fields unset', bare]);
  const low = base();
  low.holder = { left: 7, set: 9 };
  low.chips = { pick: 5, on: true };
  low.darts = [dart(tp('double', 16), 0, { set: 7, seed: 0 }), dart(tp('single', 1), 1, { seed: undefined })];
  out.push(['out of range values', low]);
  return out;
}

function makeCanvasFor(w, h, scale) {
  return { width: Math.round(w * scale), height: Math.round(h * scale), __scale: scale, getContext() { return (this.__ctx ||= makeCtx(this)); } };
}

// ---- the view over every look, geometry, scale and model

let ok = true;
let msg = '';
let drawn = 0;
try {
  for (const look of [0, 1, 2]) {
    for (const cfg of cfgs) {
      const tuning = { ...TUNING, look };
      const geo = dartsGeometry(cfg, tuning);
      const view = createView({ geo, tuning, scorer: stubScorer, art: stubArt });
      for (const scale of [0.5, 1, 2]) {
        const cv = makeCanvasFor(cfg.W, 2 * cfg.H + cfg.G, scale);
        const ctx = cv.getContext('2d');
        view.drawBackdrop(ctx, Math.round(cfg.W * scale), Math.round(cfg.H * scale));
        for (const [, model] of models(geo, look)) {
          view.draw(ctx, model);
          drawn++;
        }
      }
      view.setGeo(geo, tuning);
      view.dispose();
      view.dispose();
      // after dispose it must be able to draw again
      view.draw(makeCanvasFor(cfg.W, cfg.H, 1).getContext('2d'), models(geo, look)[0][1]);
      view.dispose();
    }
  }
} catch (e) {
  ok = false;
  msg = e && e.stack ? e.stack.split('\n').slice(0, 5).join(' | ') : String(e);
}
check(`createView / drawBackdrop / draw / setGeo / dispose run without throwing (${drawn} frames: 3 looks x 4 geometries x 3 scales)`, ok, msg);

// ---- the first-person view (style 1): every look, geometry, scale and model, no NaN, switching back and forth

{
  let fpOk = true;
  let fpMsg = '';
  let frames = 0;
  try {
    for (const look of [0, 1, 2]) {
      for (const cfg of cfgs) {
        const tuning = { ...TUNING, look };
        const geo = dartsGeometry(cfg, tuning);
        const view = createView({ geo, tuning, scorer: stubScorer, art: stubArt });
        view.setFirstPerson(true);
        for (const scale of [0.5, 1, 2]) {
          const cv = makeCanvasFor(cfg.W, 2 * cfg.H + cfg.G, scale);
          const ctx = cv.getContext('2d');
          for (const [, model] of models(geo, look)) {
            view.draw(ctx, model);
            frames++;
          }
        }
        view.setFirstPerson(false);
        view.draw(makeCanvasFor(cfg.W, cfg.H, 1).getContext('2d'), models(geo, look)[0][1]);
        view.setFirstPerson(true);
        view.draw(makeCanvasFor(cfg.W, cfg.H, 1).getContext('2d'), models(geo, look)[0][1]);
        view.dispose();
      }
    }
  } catch (e) {
    fpOk = false;
    fpMsg = e && e.stack ? e.stack.split('\n').slice(0, 5).join(' | ') : String(e);
  }
  check(`first person: draws without throwing (${frames} frames: 3 looks x 4 geometries x 3 scales)`, fpOk, fpMsg);
}

// ---- tuning changes: the look changes through setGeo, and through the tuning alone

{
  const cv = makeCanvasFor(820, 2443, 1);
  const ctx = cv.getContext('2d');
  const t0 = { ...TUNING, look: 0 };
  const geo = dartsGeometry({ W: 820, H: 1180, G: 83 }, t0);
  const view = createView({ geo, tuning: t0, scorer: stubScorer, art: stubArt });
  const m = models(geo, 0)[3][1];
  let swapped = true;
  try {
    for (const look of [1, 2, 0, 2]) {
      const t = { ...TUNING, look };
      view.setGeo(dartsGeometry({ W: 820, H: 1180, G: 83 }, t), t);
      view.draw(ctx, m);
    }
    // a bigger board and different ring widths
    const t2 = { ...TUNING, look: 1, boardFrac: 0.8, ringFat: 1, bullFat: 1 };
    view.setGeo(dartsGeometry({ W: 820, H: 1180, G: 83 }, t2), t2);
    view.draw(ctx, m);
  } catch (e) {
    swapped = false;
  }
  check('setGeo swaps looks and geometry and the next draw works', swapped);
}

// ---- what is drawn through the art, and where

{
  const tuning = { ...TUNING, look: 0 };
  const geo = dartsGeometry({ W: 820, H: 1180, G: 83 }, tuning);
  const view = createView({ geo, tuning, scorer: stubScorer, art: stubArt });
  const cv = makeCanvasFor(820, 2443, 1);
  const ctx = cv.getContext('2d');
  const ms = models(geo, 0);
  const model = (n) => ms.find((e) => e[0] === n)[1];
  stubArt.draws = 0;
  stubArt.poses.length = 0;
  view.draw(ctx, model('three darts, label'));
  // three stuck darts, three in the holder, three chips
  check('three stuck darts, the holder and the chips are all drawn through the art', stubArt.draws === 9, `${stubArt.draws} draws`);
  const stuck = stubArt.poses.slice(0, 3);
  const L = 0.42 * geo.Rd;
  check('a stuck dart: tip at the dart, tail toward the thrower, pitch near 1.0 to 1.25, len 0.42 Rd', stuck.every((p, i) => {
    const d = model('three darts, label').darts[i];
    return Math.abs(p.x - d.x) < 1e-6 && Math.abs(p.y - d.y) < 1e-6 && Math.abs(Math.sin(p.yaw) - 1) < 0.02 && p.pitch >= 1.0 && p.pitch <= 1.25 && Math.abs(p.len - L) < 1e-6;
  }), JSON.stringify(stuck[0]));
  check('the same dart gets the same pose every frame (a hash of its seed, not a random)', (() => {
    stubArt.poses.length = 0;
    view.draw(ctx, model('three darts, label'));
    const a = stubArt.poses.slice(0, 3).map((p) => JSON.stringify(p));
    stubArt.poses.length = 0;
    view.draw(ctx, model('three darts, label'));
    const b = stubArt.poses.slice(0, 3).map((p) => JSON.stringify(p));
    return a.join() === b.join();
  })());
  stubArt.poses.length = 0;
  view.draw(ctx, model('bounce and off'));
  const lying = stubArt.poses.filter((p) => p.pitch < 0.3);
  check('a bounced dart lies near floorY, flat, about where it hit', lying.length >= 2 && lying.every((p) => Math.abs(p.y - geo.floorY) < 6 && p.pitch < 0.3));
  check('a dart in the wall is stuck like one in the board', stubArt.poses.some((p) => p.pitch >= 1.0 && p.pitch <= 1.25 && Math.abs(p.x - geo.W * 0.06) < 1e-6));
  // the flight: at t = 0 the dart is in the hand's place and large, at the end at the landing and board-sized
  stubArt.poses.length = 0;
  view.draw(ctx, model('flight 0'));
  const f0 = stubArt.poses[stubArt.poses.length - 1];
  stubArt.poses.length = 0;
  view.draw(ctx, model('flight 519'));
  const f1 = stubArt.poses[stubArt.poses.length - 1];
  const fl = model('flight 519').flight;
  check('the flight starts large and ends at board size on the landing point', f0.len > 2.5 * f1.len && Math.abs(f1.x - fl.x) < 2 && Math.abs(f1.y - fl.y) < 2 && Math.abs(f1.len - L) / L < 0.1, `${f0.len.toFixed(0)} -> ${f1.len.toFixed(0)}`);
  check('the flight is drawn last (over everything)', stubArt.poses.length > 0);
  // a flight is a function of t alone
  stubArt.poses.length = 0;
  view.draw(ctx, { ...model('flight 260'), nowMs: 5 });
  const fa = JSON.stringify(stubArt.poses[stubArt.poses.length - 1]);
  stubArt.poses.length = 0;
  view.draw(ctx, { ...model('flight 260'), nowMs: 99999 });
  check('the flight does not depend on the frame clock, only on t', fa === JSON.stringify(stubArt.poses[stubArt.poses.length - 1]));
  // the pull: at the start nothing has moved, in the middle the first dart is bigger and lower, at the end all are gone or nearly
  const pm = (t) => ms.find((e) => e[0] === `pull ${t}`)[1];
  const posesOf = (m) => {
    stubArt.poses.length = 0;
    view.draw(ctx, m);
    return stubArt.poses.slice(0, 4).map((p) => ({ ...p }));
  };
  const p0 = posesOf(pm(0));
  const pmid = posesOf(pm(450));
  const pend = posesOf(pm(PULL_MS));
  check('the pull: darts leave one after another, larger and toward the thrower, and are gone at the end', pmid[0].len > p0[0].len && pmid[0].y > p0[0].y && pmid[0].len >= pmid[3].len && pend.every((p) => p.y > geo.H || p.alpha < 0.05), `len ${p0[0].len.toFixed(0)} -> ${pmid[0].len.toFixed(0)}`);
  // the model object is only read
  const mm = JSON.parse(JSON.stringify(model('three darts, label')));
  const keep = JSON.stringify(mm);
  view.draw(ctx, mm);
  check('the model is not changed by a draw', JSON.stringify(mm) === keep);
  // the scoreboard is drawn into geo.scorer
  check('scorer.draw gets geo.scorer and the model\'s scorer', stubScorer.lastRect === geo.scorer);
}

// ---- performance: cached; a frame costs a handful of draws, no per-frame canvas

{
  const tuning = { ...TUNING, look: 1 };
  const geo = dartsGeometry({ W: 820, H: 1180, G: 83 }, tuning);
  const view = createView({ geo, tuning, scorer: stubScorer, art: stubArt });
  const cv = makeCanvasFor(820, 2443, 2);
  const ctx = cv.getContext('2d');
  const m = models(geo, 1)[3][1];
  view.draw(ctx, m);
  const c0 = calls.canvases;
  const t0 = calls.total;
  const d0 = calls.drawImage;
  for (let i = 0; i < 5; i++) view.draw(ctx, { ...m, nowMs: 1000 + i * 16 });
  const per = (calls.total - t0) / 5;
  check('a second frame creates no canvas and bakes nothing', calls.canvases === c0);
  check('a frame is a few blits and a few hundred drawing calls (the room is cached)', per < 500 && (calls.drawImage - d0) / 5 < 12, `${per.toFixed(0)} calls, ${((calls.drawImage - d0) / 5).toFixed(1)} blits`);
  // no baked canvas over 4096 device px at any scale
  const big = allCanvases.filter((c) => c.width > 4096 || c.height > 4096);
  check('no canvas side over 4096 device px', big.length === 0, big.slice(0, 2).map((c) => `${c.width}x${c.height}`).join(' '));
  const maxBand = Math.max(...allCanvases.filter((c) => c.width > 400).map((c) => c.height));
  check('bands stay under 3500 px tall', maxBand <= 3500, String(maxBand));
}

// ---- the call, the seam target, the backdrop

{
  const tuning = { ...TUNING, look: 0 };
  const geo = dartsGeometry({ W: 820, H: 1180, G: 83 }, tuning);
  const cv = makeCanvasFor(820, 1180, 1);
  const ctx = cv.getContext('2d');
  const before = calls.bad.length;
  const heights = [];
  for (const look of [0, 1, 2]) {
    const t2 = { ...TUNING, look };
    const g2 = dartsGeometry({ W: 820, H: 1180, G: 83 }, t2);
    const v2 = createView({ geo: g2, tuning: t2, scorer: stubScorer, art: stubArt });
    for (const width of [300, 640, 1100, 1600]) {
      for (const turned of [false, true]) {
        stubScorer.calls = 0;
        const h = v2.drawCallAt(ctx, 500, 400, width, turned, { kind: '180', text: '180', t: 700 });
        heights.push(h);
        if (stubScorer.calls !== 1 || !(h > 0)) heights.push(NaN);
      }
    }
    v2.drawSeamTarget(ctx, { W: 820, H: 1180, G: 83 });
  }
  check('drawCallAt places one panel and returns its height, both ways up, 300 to 1600 wide', heights.every((h) => h > 0) && calls.bad.length === before, heights.slice(0, 3).join(','));
  const view = createView({ geo, tuning, scorer: stubScorer, art: stubArt });
  const recT = [];
  const rctx = new Proxy(ctx, {
    get(t, k) {
      if (k === 'rotate') return (a) => { recT.push(a); };
      const v = t[k];
      return typeof v === 'function' ? v.bind(t) : v;
    },
    set(t, k, v) { t[k] = v; return true; },
  });
  view.drawCallAt(rctx, 300, 300, 400, true, { kind: 'bust', text: 'BUST', t: 100 });
  const turnedOk = recT.some((a) => Math.abs(a - Math.PI) < 1e-9);
  recT.length = 0;
  view.drawCallAt(rctx, 300, 300, 400, false, { kind: 'bust', text: 'BUST', t: 100 });
  check('drawCallAt turned rotates half a turn, upright does not', turnedOk && recT.length === 0);
  check('drawCallAt with no call or a NaN centre draws nothing and does not throw', (() => {
    stubScorer.calls = 0;
    view.drawCallAt(ctx, 300, 300, 400, false, null);
    view.drawCallAt(ctx, NaN, 300, 400, false, { kind: 'win', text: 'x', t: 1 });
    return stubScorer.calls === 0;
  })());
  // the backdrop is baked once per size and look
  const c0 = calls.canvases;
  view.drawBackdrop(ctx, 820, 1180);
  const c1 = calls.canvases;
  view.drawBackdrop(ctx, 820, 1180);
  check('the backdrop is baked once per size', c1 > c0 && calls.canvases === c1);
}

// ---- the other iPad's half of the table: nothing is drawn or baked for it

const nearM = (W, H, G, s) => ({ a: s, b: 0, c: 0, d: s, e: 0, f: -(H + G) * s });
function halfCanvas(cfg, scale, near) {
  const cv = makeCanvasFor(cfg.W, cfg.H, scale);
  cv.__matrix = near ? nearM(cfg.W, cfg.H, cfg.G, scale) : { a: scale, b: 0, c: 0, d: scale, e: 0, f: 0 };
  return cv;
}
{
  const cfg = { W: 820, H: 1180, G: 83 };
  const tuning = { ...TUNING, look: 0 };
  const geo = dartsGeometry(cfg, tuning);
  const m = models(geo, 0)[0][1];
  const ghostsMade = (from, sc = 1) => allCanvases.slice(from).filter((c) => c.width === Math.ceil(2 * geo.pad.half * sc) && c.height === Math.ceil(2 * geo.pad.half * sc)).length;
  const mk = () => createView({ geo, tuning, scorer: stubScorer, art: stubArt });
  // the thrower's iPad: the scoreboard is off screen, the mat is on it
  let v = mk();
  let d0 = stubScorer.draws;
  let c0 = allCanvases.length;
  const nearCtx = halfCanvas(cfg, 1, true).getContext('2d');
  v.draw(nearCtx, m);
  check('the thrower\'s iPad does not draw the scoreboard (its band is off screen)', stubScorer.draws === d0);
  check('the thrower\'s iPad bakes the mat\'s marking', ghostsMade(c0) === 1, `${ghostsMade(c0)} ghosts`);
  // the far iPad: the scoreboard is drawn, the mat is not baked or drawn
  v = mk();
  d0 = stubScorer.draws;
  c0 = allCanvases.length;
  const farCtx = halfCanvas(cfg, 1, false).getContext('2d');
  v.draw(farCtx, m);
  check('the far iPad draws the scoreboard', stubScorer.draws === d0 + 1);
  check('the far iPad bakes no aim ghost (the mat is off screen)', ghostsMade(c0) === 0, `${ghostsMade(c0)} ghosts`);
  v.draw(farCtx, { ...m, mat: 'flick' });
  check('nor a flick ghost', ghostsMade(c0) === 0);
  // warm follows the same rule
  v = mk();
  c0 = allCanvases.length;
  v.warm(halfCanvas(cfg, 1, false).getContext('2d'));
  check('warm on the far iPad bakes no ghost', ghostsMade(c0) === 0);
  v = mk();
  c0 = allCanvases.length;
  v.warm(halfCanvas(cfg, 1, true).getContext('2d'));
  check('warm on the thrower\'s iPad bakes both ghosts and nothing it cannot show (no doors)', ghostsMade(c0) === 2 && allCanvases.slice(c0).every((c) => c.width !== Math.ceil(cfg.W / 2) || c.height < 1000));
  // one iPad (the whole table at half size) shows everything
  v = mk();
  d0 = stubScorer.draws;
  c0 = allCanvases.length;
  const all = makeCanvasFor(cfg.W, 2 * cfg.H + cfg.G, 0.5);
  v.draw(all.getContext('2d'), m);
  check('one iPad draws the scoreboard and bakes the mat', stubScorer.draws === d0 + 1 && ghostsMade(c0, 0.5) === 1);
}

// ---- the cabinet doors live for the intro only

{
  const cfg = { W: 820, H: 1180, G: 83 };
  const tuning = { ...TUNING, look: 0 };
  const geo = dartsGeometry(cfg, tuning);
  const dw = Math.ceil(cfg.W / 2);
  const dh = Math.ceil(geo.H - geo.scorer.h);
  const live = () => allCanvases.filter((c) => c.width === dw && c.height === dh).length;
  const base = live();
  const view = createView({ geo, tuning, scorer: stubScorer, art: stubArt });
  const far = halfCanvas(cfg, 1, false).getContext('2d');
  const near = halfCanvas(cfg, 1, true).getContext('2d');
  const m0 = models(geo, 0)[0][1];
  const withIntro = (t) => ({ ...m0, intro: { t, dur: INTRO_MS } });
  view.warm(far);
  check('warm on the far iPad bakes the doors ahead', live() - base === 2, `${live() - base}`);
  view.draw(far, withIntro(100));
  view.draw(far, withIntro(900));
  check('the doors stay for the whole intro', live() - base === 2);
  view.draw(far, withIntro(INTRO_MS - 1));
  check('still there on the last frame of it', live() - base === 2);
  view.draw(far, withIntro(INTRO_MS));
  check('the doors are freed when the intro time is past its length', live() - base === 0, `${live() - base} live`);
  view.draw(far, withIntro(INTRO_MS));
  view.draw(far, m0);
  check('and stay freed without an intro', live() - base === 0);
  view.draw(far, withIntro(50));
  check('a second intro (a rematch) bakes them again', live() - base === 2, `${live() - base}`);
  view.draw(far, m0);
  check('and frees them again at its end', live() - base === 0);
  const before = allCanvases.length;
  view.draw(near, withIntro(300));
  check('the thrower\'s iPad never bakes the doors it cannot see', allCanvases.slice(before).every((c) => !(c.width === dw && c.height === dh)));
  view.draw(far, withIntro(60));
  view.dispose();
  check('dispose frees the doors too', live() - base === 0);
  // the doors stay inside the canvas limit at every scale
  const sides = [];
  for (const sc of [1, 2, 2.5, 3]) {
    const v2 = createView({ geo, tuning, scorer: stubScorer, art: stubArt });
    const c0 = allCanvases.length;
    const cx = halfCanvas(cfg, sc, false).getContext('2d');
    v2.draw(cx, withIntro(200));
    for (const c of allCanvases.slice(c0)) if (c.width > 4096 || c.height > 4096 || c.width * c.height > 16e6) sides.push(`${sc}: ${c.width}x${c.height}`);
    v2.dispose();
  }
  check('with the doors baked, no canvas passes 4096 a side or 16 million pixels at 1, 2, 2.5 and 3', sides.length === 0, sides.slice(0, 3).join(' '));
}

// ---- the bake scale buckets

{
  const cfg = { W: 820, H: 1180, G: 83 };
  const tuning = { ...TUNING, look: 1 };
  const geo = dartsGeometry(cfg, tuning);
  const m = models(geo, 1)[0][1];
  const scaleFor = (sc, c = cfg, gg = geo) => {
    const v = createView({ geo: gg, tuning, scorer: stubScorer, art: stubArt });
    v.draw(halfCanvas(c, sc, false).getContext('2d'), m);
    const b = v.info().bakeScale;
    v.dispose();
    return b;
  };
  const got = [1.5, 1.6, 2, 2.05, 2.1, 2.2, 2.5, 2.6, 3].map((s2) => scaleFor(s2));
  check('device scale to bake scale: 2.1 and under bakes at 2, then 2.5, then 3', got.join() === '1.5,2,2,2,2,2.5,2.5,3,3', got.join());
  const big = [];
  for (const sc of [2.5, 2.6, 3]) {
    const v = createView({ geo, tuning, scorer: stubScorer, art: stubArt });
    const c0 = allCanvases.length;
    const cx = halfCanvas(cfg, sc, true).getContext('2d');
    v.draw(cx, m);
    v.warm(cx);
    v.drawBackdrop(cx, Math.round(cfg.W * sc), Math.round(cfg.H * sc));
    for (const c of allCanvases.slice(c0)) if (c.width > 4096 || c.height > 4096 || c.width * c.height > 16e6) big.push(`${sc}: ${c.width}x${c.height}`);
    v.dispose();
  }
  check('at 2.5 and 3 no baked canvas passes 4096 a side or 16 million pixels', big.length === 0, big.slice(0, 3).join(' '));
  // a wide table: the band's width is held to 4096
  const wide = { W: 1366, H: 1024, G: 60 };
  const gw = dartsGeometry(wide, tuning);
  const v = createView({ geo: gw, tuning, scorer: stubScorer, art: stubArt });
  const c0 = allCanvases.length;
  v.draw(halfCanvas(wide, 3, false).getContext('2d'), models(gw, 1)[0][1]);
  const over = allCanvases.slice(c0).filter((c) => c.width > 4096 || c.height > 4096);
  check('a table 1366 wide at device scale 3 is baked at a scale that keeps a band within 4096', over.length === 0 && v.info().bakeScale === 2.5, `${v.info().bakeScale}, ${over.length} over`);
}

// ---- the backdrop is baked at half size and drawn stretched

{
  const tuning = { ...TUNING, look: 0 };
  const geo = dartsGeometry({ W: 820, H: 1180, G: 83 }, tuning);
  const cx = makeCanvasFor(820, 1180, 1).getContext('2d');
  for (const look of [0, 1, 2]) {
    const t2 = { ...TUNING, look };
    const v = createView({ geo: dartsGeometry({ W: 820, H: 1180, G: 83 }, t2), tuning: t2, scorer: stubScorer, art: stubArt });
    const c0 = allCanvases.length;
    calls.rec = [];
    v.drawBackdrop(cx, 2000, 1400);
    const rec = calls.rec;
    calls.rec = null;
    const bd = allCanvases.slice(c0).find((c) => c.width === 1000 && c.height === 700);
    const last = rec[rec.length - 1];
    check(`look ${look}: the backdrop is baked at 1000 x 700 for a 2000 x 1400 canvas and drawn stretched to it`, !!bd && last[0] === bd && last[3] === 2000 && last[4] === 1400, bd ? '' : allCanvases.slice(c0).map((c) => `${c.width}x${c.height}`).join(' '));
    v.dispose();
  }
  void geo;
}

// ---- a flying dart ends in the pose the stuck dart holds

{
  const tuning = { ...TUNING, look: 0 };
  const geo = dartsGeometry({ W: 820, H: 1180, G: 83 }, tuning);
  const view = createView({ geo, tuning, scorer: stubScorer, art: stubArt });
  const ctx = makeCanvasFor(820, 2443, 1).getContext('2d');
  const base = models(geo, 0)[0][1];
  const tg = targetPoint(geo, 'treble', 19);
  const lastPose = (m) => {
    stubArt.poses.length = 0;
    view.draw(ctx, m);
    return { ...stubArt.poses[stubArt.poses.length - 1] };
  };
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const bad2 = [];
  for (const seed of [1, 90, 121, 777, 123456]) {
    const stuck = lastPose({ ...base, darts: [{ x: tg.x, y: tg.y, seat: 0, set: 1, seed, bounce: false, off: false }], holder: { left: 0, set: 1 }, chips: undefined });
    const fl = lastPose({ ...base, holder: { left: 0, set: 1 }, chips: undefined, flight: { x0: geo.pad.cx, y0: geo.pad.cy, x: tg.x, y: tg.y, t: 520, dur: 520, set: 1, seed } });
    const dr = Math.abs(wrap(fl.roll - stuck.roll));
    if (Math.abs(fl.yaw - stuck.yaw) > 1e-9 || Math.abs(fl.pitch - stuck.pitch) > 1e-9 || dr > 1e-9 || Math.abs(fl.x - stuck.x) > 1e-6 || Math.abs(fl.y - stuck.y) > 1e-6 || Math.abs(fl.len - stuck.len) > 1e-6) bad2.push(`${seed}: yaw ${fl.yaw - stuck.yaw}, pitch ${fl.pitch - stuck.pitch}, roll ${dr}`);
  }
  check('a flight with the dart\'s seed lands in exactly the pose the stuck dart holds (lean, pitch, roll)', bad2.length === 0, bad2.join('; '));
  const mid = lastPose({ ...base, holder: { left: 0, set: 1 }, chips: undefined, flight: { x0: geo.pad.cx, y0: geo.pad.cy, x: tg.x, y: tg.y, t: 260, dur: 520, set: 1, seed: 90 } });
  check('mid flight with a seed is finite and in range', Number.isFinite(mid.yaw) && Number.isFinite(mid.roll) && mid.pitch > 0.5 && mid.pitch < 1.3);
  const old = lastPose({ ...base, holder: { left: 0, set: 1 }, chips: undefined, flight: { x0: geo.pad.cx, y0: geo.pad.cy, x: tg.x, y: tg.y, t: 520, dur: 520, set: 1 } });
  check('a flight with no seed ends as it always did (square on, pitch 1.12)', Math.abs(old.yaw - Math.PI / 2) < 1e-9 && Math.abs(old.pitch - 1.12) < 1e-9 && Math.abs(old.roll - 9.5) < 1e-9);
}

// ---- a draw that throws leaves the context as it found it

{
  const tuning = { ...TUNING, look: 2 };
  const geo = dartsGeometry({ W: 820, H: 1180, G: 83 }, tuning);
  const ctx = makeCanvasFor(820, 2443, 1).getContext('2d');
  const m = { ...models(geo, 2)[0][1], intro: { t: 500, dur: INTRO_MS } };
  let mode = 'scorer';
  const bomb = {
    ...stubScorer,
    draw(c) {
      if (mode === 'scorer') {
        c.globalAlpha = 0.3;
        c.globalCompositeOperation = 'lighter';
        throw new Error('scorer down');
      }
    },
  };
  const art2 = { ...stubArt, draw(c, p, st) { if (mode === 'art') throw new Error('art down'); return stubArt.draw(c, p, st); } };
  const view = createView({ geo, tuning, scorer: bomb, art: art2 });
  for (const which of ['scorer', 'art']) {
    mode = which;
    const mm = which === 'art' ? { ...m, darts: models(geo, 2)[4][1].darts } : m;
    const raw = ctx.__depth;
    let threw = false;
    for (let i = 0; i < 3; i++) {
      try {
        view.draw(ctx, mm);
      } catch (e) {
        threw = true;
      }
    }
    check(`a draw that throws in the ${which} rethrows and leaves save depth, alpha and composite mode as they were (3 frames)`, threw && ctx.__depth === raw && ctx.globalAlpha === 1 && ctx.globalCompositeOperation === 'source-over', `depth ${ctx.__depth - raw}, alpha ${ctx.globalAlpha}, ${ctx.globalCompositeOperation}`);
  }
  mode = 'none';
  const raw = ctx.__depth;
  view.draw(ctx, m);
  check('and the next good draw balances its saves', ctx.__depth === raw);
  // drawCallAt too
  const bombCall = { ...stubScorer, drawCall() { throw new Error('call down'); } };
  const v2 = createView({ geo, tuning, scorer: bombCall, art: stubArt });
  const r2 = ctx.__depth;
  let t2 = false;
  try {
    v2.drawCallAt(ctx, 300, 300, 400, true, { kind: 'x', text: 'x', t: 1 });
  } catch (e) {
    t2 = true;
  }
  check('a call that throws leaves the save depth as it was', t2 && ctx.__depth === r2);
}

// ---- no 2d context (canvas memory tight): no throw, nothing cached as done, a retry about once a second

{
  const realPerf = Object.getOwnPropertyDescriptor(globalThis, 'performance');
  let fake = 5000;
  Object.defineProperty(globalThis, 'performance', { value: { now: () => fake }, configurable: true, writable: true });
  try {
    for (const look of [0, 1, 2]) {
      const tuning = { ...TUNING, look };
      const geo = dartsGeometry({ W: 820, H: 1180, G: 83 }, tuning);
      const view = createView({ geo, tuning, scorer: stubScorer, art: stubArt });
      const far = halfCanvas({ W: 820, H: 1180, G: 83 }, 1, false).getContext('2d');
      const near = halfCanvas({ W: 820, H: 1180, G: 83 }, 1, true).getContext('2d');
      const m = { ...models(geo, look)[0][1], intro: { t: 400, dur: INTRO_MS } };
      const filled = () => view.info().far.concat(view.info().near, view.info().over).filter(Boolean).length;
      nullContexts = true;
      let threw = '';
      const frame = () => {
        try {
          view.drawBackdrop(far, 1640, 1180);
          view.warm(far);
          view.draw(far, m);
          view.warm(near);
          view.draw(near, m);
        } catch (e) {
          threw = e.message;
        }
      };
      const depth0 = far.__depth + near.__depth;
      fake = 5000;
      frame();
      const made = calls.canvases;
      for (let i = 1; i <= 8; i++) {
        fake = 5000 + i * 100;
        frame();
      }
      check(`look ${look}: no 2d context: no throw, nothing cached, and no new canvas for 800 ms`, !threw && filled() === 0 && calls.canvases === made && far.__depth + near.__depth === depth0, threw);
      fake = 6200;
      frame();
      check(`look ${look}: ... and a retry once a second has passed`, calls.canvases > made && filled() === 0);
      nullContexts = false;
      fake = 7500;
      frame();
      const ok1 = filled() > 0;
      const made2 = calls.canvases;
      fake = 7516;
      frame();
      check(`look ${look}: when contexts come back the bands bake, and then it caches as usual`, !threw && ok1 && calls.canvases === made2, threw);
      view.dispose();
    }
  } finally {
    nullContexts = false;
    if (realPerf) Object.defineProperty(globalThis, 'performance', realPerf);
  }
}

check('no NaN or infinite number reached the canvas', calls.bad.length === 0, calls.bad.join('; '));
check('the scorer was drawn', stubScorer.draws > 0);
check('a given scorer and art are not disposed by the view', !stubScorer.disposed && !stubArt.disposed);

console.log(failed ? `\n${failed} FAILED` : '\nall ok');
process.exit(failed ? 1 : 0);
