// Node check for the bowling view (CONTRACT-bowling section 9). No browser: a stub document, canvas
// and 2D context that accept every call but reject a NaN or infinite number (or "NaN" in a colour),
// so every draw call of every look, scene and geometry is checked. Also checks the theme, caching,
// size limits, the seam target and that the ball really turns as it rolls.
// Run: node tools/recroom-bowling-view-check.mjs

let failed = 0;
function check(name, ok, extra) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`);
  if (!ok) failed++;
}

// ---- stub canvas

const calls = { drawImage: 0, putImageData: 0, setTransform: 0, canvases: 0, bad: [], total: 0 };
const allCanvases = [];
function bad(what, v) {
  if (calls.bad.length < 8) calls.bad.push(`${what}: ${String(v)}`);
}
function checkArg(method, a) {
  for (const v of a) {
    if (typeof v === 'number' && !Number.isFinite(v)) bad(method, v);
    else if (typeof v === 'string' && v.includes('NaN')) bad(method, v);
    else if (v && typeof v === 'object' && !(v instanceof Uint8ClampedArray) && v.canvas === undefined && v.data === undefined && v.getContext === undefined && v.addColorStop === undefined && typeof v !== 'function') {
      // a gradient or pattern or image: fine
    }
  }
}
function makeCtx(canvas) {
  const target = {
    canvas,
    getTransform: () => canvas.__matrix || ({ a: canvas.__scale || 1, b: 0, c: 0, d: canvas.__scale || 1, e: 0, f: 0 }),
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    getImageData: (x, y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: (img) => {
      calls.putImageData++;
      calls.lastPut = img;
    },
    drawImage: (...a) => {
      calls.drawImage++;
      checkArg('drawImage', a);
      if (calls.rec) calls.rec.push(a);
    },
    setTransform: (...a) => {
      calls.setTransform++;
      checkArg('setTransform', a);
    },
    measureText: (t) => ({ width: String(t).length * 10 }),
    createLinearGradient: (...a) => {
      checkArg('createLinearGradient', a);
      return { addColorStop: (o, col) => { if (!(o >= 0 && o <= 1)) bad('stop offset', o); checkArg('addColorStop', [col]); } };
    },
    createRadialGradient: (...a) => {
      checkArg('createRadialGradient', a);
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
    const cv = { tag, width: 300, height: 150, getContext() { return (this.__ctx ||= makeCtx(this)); } };
    allCanvases.push(cv);
    return cv;
  },
};
globalThis.performance ||= { now: () => Date.now() };

const { bowlingGeometry, TUNING, LOOKS, BALL_COLORS } = await import('../public/recroom/games/bowling/tuning.js');
const { cyclePlan, returnPlan } = await import('../public/recroom/games/bowling/cycle.js');
const { createView } = await import('../public/recroom/games/bowling/view.js');
const { LOOK, BALLS, FONT } = await import('../public/recroom/games/bowling/theme.js');

// ---- theme

const COLOR = /^#[0-9a-f]{6}$/i;
function allColours(o, path, out) {
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === 'string' && v.startsWith('#')) out.push([`${path}.${k}`, v]);
    else if (v && typeof v === 'object') allColours(v, `${path}.${k}`, out);
  }
  return out;
}
{
  let ok = LOOK.length === 3 && BALLS.length === 3;
  const cols = allColours(LOOK, 'LOOK', []).concat(allColours(BALLS, 'BALLS', []));
  const badCol = cols.filter(([, v]) => !COLOR.test(v));
  check('theme: three looks named as the tuning names them', ok && LOOK.every((l, i) => l.name === LOOKS[i]));
  check('theme: six balls per look, each with base, dark, light, swirl', BALLS.every((l) => l.length === BALL_COLORS && l.every((b) => ['base', 'dark', 'light', 'swirl'].every((k) => COLOR.test(b[k])))));
  check('theme: every colour is a #rrggbb string', badCol.length === 0, badCol.map((c) => c[0]).slice(0, 3).join(', '));
  check('theme: fonts are stacks from system fonts', Object.values(FONT).every((f) => typeof f === 'string' && !/\.woff|url\(/.test(f)));
  // the looks are distinct: lane colour and pin stripe colour all differ
  check('theme: the three looks have different lanes, pins and balls', new Set(LOOK.map((l) => l.lane.base)).size === 3 && new Set(LOOK.map((l) => l.pin.stripe)).size === 3 && new Set(BALLS.map((b) => b[0].base)).size === 3);
}

// ---- fake states

const PIN = { GONE: 0, UP: 1, DOWN: 2 };
const BALLS_ST = { LANE: 1, GUTTER: 2, PIT: 3 };
const cfgs = [{ W: 820, H: 1180, G: 0 }, { W: 820, H: 1180, G: 83 }, { W: 700, H: 900, G: 40 }];

const pinsFull = (geo) => geo.pins.map((p) => ({ id: p.id, x: p.x, y: p.y, lx: 0, ly: 0, st: PIN.UP, off: 0 }));
const stubScorer = { draws: 0, calls: 0, draw() { this.draws++; }, drawCall() { this.calls++; }, dispose() { this.disposed = true; } };

function scenes(geo, look) {
  const out = [];
  const base = () => ({
    nowMs: 1000, ball: null, ballColor: 1, hand: null, pins: pinsFull(geo), cycle: null, ret: null,
    rack: { colors: [0, 1, 2, 3, 4, 5], away: -1, pick: 1 }, canRoll: false, foulT: -1,
    scorer: { look }, call: null, callFlip: false,
  });
  const m = base();
  m.hand = { x: geo.homeX, y: geo.homeY };
  m.canRoll = true;
  out.push(['hand', m]);
  const w = base();
  w.canRoll = true;
  out.push(['waiting', w]);
  for (let f = 0; f < 6; f++) {
    const b = base();
    b.ball = { x: geo.cx + 5 * f, y: geo.foulY - f * 0.12 * (geo.foulY - geo.headY), vx: 3, vy: -1500, spin: f / 6 - 0.4, st: BALLS_ST.LANE, t: 0, side: 0 };
    b.nowMs = 1000 + f * 16;
    out.push(['roll', b]);
  }
  const h = base();
  h.pins = pinsFull(geo).map((p, i) => ({ ...p, x: p.x + (i % 3) * 7, y: p.y - i * 4, lx: Math.cos(i) * (i / 10), ly: Math.sin(i) * (i / 12), st: i % 3 === 0 ? PIN.DOWN : PIN.UP }));
  h.pins[3].lx = 0.99; h.pins[3].ly = 0.05; h.pins[3].st = PIN.DOWN;
  h.pins[5].off = 0.1;
  h.ball = { x: geo.cx, y: geo.headY + 30, vx: 0, vy: -1500, spin: 0.3, st: BALLS_ST.LANE, t: 0, side: 0 };
  out.push(['hit', h]);
  const gt = base();
  gt.ball = { x: (geo.gx0 + geo.x0) / 2, y: geo.foulY - 300, vx: 0, vy: -1500, spin: 0, st: BALLS_ST.GUTTER, t: 0.2, side: -1 };
  out.push(['gutter', gt]);
  for (const t of [0, 0.1, 0.29]) {
    const pt = base();
    pt.ball = { x: geo.cx, y: geo.deckY0 + 4, vx: 0, vy: -900, spin: 0, st: BALLS_ST.PIT, t, side: 0 };
    out.push(['pit', pt]);
  }
  for (const kind of ['spare', 'rack']) {
    const plan = cyclePlan(kind);
    for (let t = 0; t <= plan.total + 50; t += 70) {
      const c = base();
      c.cycle = { kind, t, plan };
      c.pins = pinsFull(geo).map((p, i) => {
        if (t >= plan.downAt && kind === 'rack') return p;
        if (i % 4 === 0) return p;
        if (t >= plan.clearAt) return { ...p, st: PIN.GONE };
        return { ...p, y: p.y - 30, lx: 0.7, ly: -0.7, st: PIN.DOWN };
      });
      out.push([`${kind} ${t}`, c]);
    }
  }
  const pl = returnPlan();
  for (let t = 0; t <= pl.total + 100; t += 150) {
    const r = base();
    r.ret = { t, plan: pl, color: 2 };
    r.rack.away = 2;
    out.push([`return ${t}`, r]);
  }
  for (const ft of [0, 150, 700, 1199]) {
    const f = base();
    f.foulT = ft;
    f.hand = { x: geo.cx, y: geo.foulY + 10 };
    out.push(['foul', f]);
  }
  for (const flip of [false, true]) {
    const c = base();
    c.call = { kind: 'strike', t: 300 };
    c.callFlip = flip;
    out.push(['call', c]);
  }
  // the new model (contract 17.2/17.3): out, hand, placed, pickHint, callOverlay
  const nb = () => ({ ...base(), rack: { colors: [3, 1, 0, 5, 2, 4], out: [], pick: 3 } });
  const pk = nb();
  pk.pickHint = true;
  pk.placed = null;
  out.push(['pick hint', pk]);
  const hd = nb();
  hd.rack.out = [1];
  hd.hand = { x: geo.homeX + 40, y: geo.homeY + 30 };
  hd.placed = null;
  out.push(['new hand', hd]);
  const pl2 = nb();
  pl2.rack.out = [1];
  pl2.placed = { x: geo.homeX - 50, y: geo.homeY + 20 };
  pl2.canRoll = true;
  out.push(['placed', pl2]);
  const back = nb(); // the ball that was set down is on the rack again: it eases home
  back.rack.out = [];
  back.placed = null;
  back.nowMs = 1000 + 100;
  out.push(['homing', back]);
  const lane = nb(); // thrown: out, on the lane
  lane.rack.out = [1];
  lane.ball = { x: geo.cx, y: geo.foulY - 200, vx: 0, vy: -1500, spin: 0, st: BALLS_ST.LANE, t: 0, side: 0 };
  out.push(['thrown, out', lane]);
  const ov = nb();
  ov.call = { kind: 'spare', t: 500 };
  ov.callOverlay = true;
  out.push(['call overlay', ov]);
  const mid = base(); // a mixed one: old fields with a pick hint
  mid.rack.away = 2;
  mid.pickHint = true;
  out.push(['old fields, pick hint', mid]);
  const nul = base();
  nul.rack = undefined;
  nul.scorer = undefined;
  nul.hand = null;
  out.push(['no rack, no scorer', nul]);
  return out;
}

// ---- the view over every look, geometry, scale and scene

let ok = true;
let msg = '';
let drawn = 0;
try {
  for (const look of [0, 1, 2]) {
    // the flat far screen at three deck depths, and the far screen in perspective (the deck depth is ignored
    // there) at the default taper and stretch, a strong one and a mild one
    for (const cfg of cfgs) for (const [perspTaper, deckDepth, perspStretch, nearLean] of [[1, TUNING.deckDepth, 1.3, 0.12], [1, 1, 1.3, 0], [1, 0.4, 1.3, 0.12], [TUNING.perspTaper, TUNING.deckDepth, TUNING.perspStretch, 0], [TUNING.perspTaper, TUNING.deckDepth, TUNING.perspStretch, 0.12], [0.45, 1, 1.6, 0.25], [0.85, 0.62, 1, 0.12]]) {
      const tuning = { ...TUNING, look, deckDepth, perspTaper, perspStretch, nearLean };
      const geo = bowlingGeometry(cfg, tuning);
      const view = createView({ geo, tuning, scorer: stubScorer });
      for (const scale of [0.5, 1, 2]) {
        const cv = { width: Math.round(cfg.W * scale), height: Math.round(cfg.H * scale), __scale: scale, getContext() { return (this.__ctx ||= makeCtx(this)); } };
        const ctx = cv.getContext('2d');
        view.drawBackdrop(ctx, cv.width, cv.height);
        for (const [name, model] of scenes(geo, look)) {
          view.draw(ctx, model);
          drawn++;
          void name;
        }
      }
      view.setGeo(geo, tuning);
      view.dispose();
      view.dispose();
      // after dispose it must be able to draw again
      const cv2 = { width: 820, height: 1180, __scale: 1, getContext() { return (this.__ctx ||= makeCtx(this)); } };
      view.draw(cv2.getContext('2d'), scenes(geo, look)[0][1]);
      view.dispose();
    }
  }
} catch (e) {
  ok = false;
  msg = e && e.stack ? e.stack.split('\n').slice(0, 5).join(' | ') : String(e);
}
check(`createView / drawBackdrop / draw / setGeo / dispose run without throwing (${drawn} frames: 3 looks x 3 geometries x 7 drawings, flat and in perspective, near lean 0 to 0.25, x 3 scales)`, ok, msg);
// ---- the weights, the overlay and the call for each reader
{
  const tuning = { ...TUNING, look: 0 };
  const geo = bowlingGeometry({ W: 820, H: 1180, G: 83 }, tuning);
  const view = createView({ geo, tuning, scorer: stubScorer });
  const cv = { width: 820, height: 1180, __scale: 1, getContext() { return (this.__ctx ||= makeCtx(this)); } };
  const ctx = cv.getContext('2d');
  const sc = scenes(geo, 0);
  const model = (n) => sc.find((e) => e[0] === n)[1];
  stubScorer.calls = 0;
  view.draw(ctx, model('call overlay'));
  check('callOverlay true: the view does not draw the call in the lane', stubScorer.calls === 0);
  view.draw(ctx, model('call'));
  check('no callOverlay: the in-lane call is drawn as before', stubScorer.calls > 0);
  let heights = [];
  const before = calls.bad.length;
  for (const look of [0, 1, 2]) {
    const t2 = { ...TUNING, look };
    const g2 = bowlingGeometry({ W: 820, H: 1180, G: 83 }, t2);
    const v2 = createView({ geo: g2, tuning: t2, scorer: stubScorer });
    for (const width of [300, 640, 1100, 1600]) {
      for (const turned of [false, true]) {
        stubScorer.calls = 0;
        const h = v2.drawCallAt(ctx, 500, 400, width, turned, { kind: 'strike', t: 700 });
        heights.push(h);
        if (stubScorer.calls !== 1 || !(h > 0)) heights.push(NaN);
      }
    }
  }
  check('drawCallAt draws one panel and returns a height, both ways up, 300 to 1600 wide', heights.every((h) => h > 0) && calls.bad.length === before, heights.slice(0, 4).join(','));
  // with the real scorer the transform stays balanced and the panel is drawn turned about its centre
  let turnedOk = true;
  {
    const recT = [];
    const rctx = new Proxy(ctx, {
      get(t, k) {
        if (k === 'rotate') return (a) => { recT.push(a); };
        const v = t[k];
        return typeof v === 'function' ? v.bind(t) : v;
      },
      set(t, k, v) { t[k] = v; return true; },
    });
    const v3 = createView({ geo, tuning, scorer: stubScorer });
    v3.drawCallAt(rctx, 300, 300, 400, true, { kind: 'gutter', t: 100 });
    turnedOk = recT.some((a) => Math.abs(a - Math.PI) < 1e-9);
    recT.length = 0;
    v3.drawCallAt(rctx, 300, 300, 400, false, { kind: 'gutter', t: 100 });
    turnedOk = turnedOk && recT.length === 0;
  }
  check('drawCallAt turned rotates half a turn, upright does not', turnedOk);
  // weights: a baked rest ball carries its number (the sprite is drawn with text), a rolling one does not
  const w0 = calls.total;
  const v4 = createView({ geo, tuning, scorer: stubScorer });
  const cv4 = { width: 820, height: 1180, __scale: 1, getContext() { return (this.__ctx ||= makeCtx(this)); } };
  const c4 = cv4.getContext('2d');
  v4.dev.prepare(c4);
  v4.dev.drawRestBall(c4, 4, 0, 100, 100, 1);
  check('a resting ball is baked with its weight text (once per sprite)', calls.total > w0 + 3, `${calls.total - w0} calls`);
  // a ball put back eases home over about 250 ms: halfway it is drawn between where it was and its place
  {
    const spots = (m, now) => {
      calls.rec = [];
      view.draw(ctx, { ...m, nowMs: now });
      const r = calls.rec;
      calls.rec = null;
      return r.filter((a) => a.length === 5 && a[3] === a[4]).map((a) => [a[1], a[2]]);
    };
    const mp = model('placed');
    const mb = model('homing');
    spots(mp, 2000);
    const early = spots(mb, 2010).length;
    const late = spots(mb, 2400).length;
    check('a ball put back is drawn the same number of times (no flicker) while it eases and after', early === late, `${early} / ${late}`);
  }
  // the same sprite twice is a cache hit: no new canvas
  const cn = calls.canvases;
  v4.dev.drawRestBall(c4, 4, 0, 100, 100, 1);
  check('a resting ball is baked once (cached per ball, pose and size)', calls.canvases === cn);
}

check('no NaN or infinite number reached the canvas', calls.bad.length === 0, calls.bad.join('; '));
check('the scorer was drawn and its calls were made', stubScorer.draws > 0 && stubScorer.calls > 0);
check('a given scorer is not disposed by the view', !stubScorer.disposed);

// ---- the transform is never reset by draw

{
  const geo = bowlingGeometry(cfgs[1], { ...TUNING, look: 0 });
  const view = createView({ geo, tuning: { ...TUNING, look: 0 }, scorer: stubScorer });
  const cv = { width: 1640, height: 2360, __scale: 2, getContext() { return (this.__ctx ||= makeCtx(this)); } };
  const ctx = cv.getContext('2d');
  const before = calls.setTransform;
  view.draw(ctx, scenes(geo, 0)[0][1]);
  const bakeSets = calls.setTransform - before; // baking sets the transforms of the offscreen bands only
  const saved = [];
  const origSave = ctx.save;
  void origSave;
  // draw twice: the second draw makes no offscreen band and so sets no transform at all
  const b2 = calls.setTransform;
  view.draw(ctx, scenes(geo, 0)[0][1]);
  check('a drawn frame does not reset the transform (no setTransform once baked)', calls.setTransform === b2, `${bakeSets} while baking`);
  void saved;
  view.dispose();
}

// ---- caching: the second frame bakes nothing new; the look changes the bake

{
  const geo = bowlingGeometry(cfgs[1], { ...TUNING, look: 0 });
  const view = createView({ geo, tuning: { ...TUNING, look: 0 }, scorer: stubScorer });
  const cv = { width: 1640, height: 2360, __scale: 2, getContext() { return (this.__ctx ||= makeCtx(this)); } };
  const ctx = cv.getContext('2d');
  const model = scenes(geo, 0)[0][1];
  view.draw(ctx, model);
  const made = calls.canvases;
  const b1 = view.info().builds;
  view.draw(ctx, model);
  view.draw(ctx, { ...model, nowMs: 2000 });
  check('second and third frames make no new canvas and bake no band', calls.canvases === made && view.info().builds === b1, `${b1} bakes`);
  view.setGeo(geo, { ...TUNING, look: 0 });
  view.draw(ctx, model);
  check('setGeo with nothing changed keeps the cache', view.info().builds === b1);
  view.setGeo(geo, { ...TUNING, look: 1 });
  view.draw(ctx, model);
  check('setGeo with a new look bakes again', view.info().builds > b1 && view.info().look === 1);
  view.dispose();
}

// ---- size limits at the pixel scale of a two-iPad draw at dpr 2 (and 3)

for (const scale of [2, 3]) {
  const geo = bowlingGeometry(cfgs[1], { ...TUNING, look: 1 });
  const view = createView({ geo, tuning: { ...TUNING, look: 1 }, scorer: stubScorer });
  const before = allCanvases.length;
  const cv = { width: 820 * scale, height: 1180 * scale, __scale: scale, getContext() { return (this.__ctx ||= makeCtx(this)); } };
  view.warm(cv.getContext('2d'));
  view.draw(cv.getContext('2d'), scenes(geo, 1)[0][1]);
  const made = allCanvases.slice(before);
  let side = 0;
  let area = 0;
  let total = 0;
  for (const c of made) {
    side = Math.max(side, c.width, c.height);
    area = Math.max(area, c.width * c.height);
    total += c.width * c.height;
  }
  check(`dpr ${scale} two-iPad draw: no canvas over 4096 px a side or 16 million px`, side <= 4096 && area <= 16e6, `largest side ${side}, largest area ${(area / 1e6).toFixed(1)} Mpx`);
  console.log(`     dpr ${scale}: bake scale ${view.info().bakeScale}, ${made.length} canvases, ${(total / 1e6).toFixed(1)} Mpx all together, bands ${JSON.stringify(view.info().bands)}`);
  view.dispose();
}

// ---- only the bands in view are baked

{
  const geo = bowlingGeometry(cfgs[1], { ...TUNING, look: 0 });
  const view = createView({ geo, tuning: { ...TUNING, look: 0 }, scorer: stubScorer });
  // the far screen: lane y 0..1180 shown on a 820 x 1180 css canvas at pixel scale 2; the lane is 2443 long
  const cv = { width: 1640, height: 2360, __matrix: { a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 }, getContext() { return (this.__ctx ||= makeCtx(this)); } };
  view.draw(cv.getContext('2d'), scenes(geo, 0)[0][1]);
  const info = view.info();
  // (the far screen in perspective is one baked layer of its own, and then no flat band is wanted at all)
  const baked = info.bands.filter(Boolean).length + (info.persp ? 1 : 0);
  const all = Math.ceil(geo.L / Math.floor(3400 / info.bakeScale));
  check('a frame shows only the bands in view (the far screen of two bakes fewer than all)', baked >= 1 && baked < all + (info.persp ? 1 : 0), `${baked} of ${all}`);
  check('in perspective the far screen is the layer and no flat band is baked for it', !!info.persp && info.bands.filter(Boolean).length === 0, JSON.stringify(info.persp));
  view.dispose();
}

// ---- the bowler's screen leans: one baked layer, warm() bakes what the screen it is given needs

{
  const mkCv = (offY) => ({ width: 1640, height: 2360, __matrix: { a: 2, b: 0, c: 0, d: 2, e: 0, f: -2 * offY }, getContext() { return (this.__ctx ||= makeCtx(this)); } });
  for (const lean of [0, 0.12]) {
    const tuning = { ...TUNING, look: 0, nearLean: lean };
    const geo = bowlingGeometry(cfgs[1], tuning);
    const nearView = createView({ geo, tuning, scorer: stubScorer });
    const nearCv = mkCv(geo.H + geo.G);
    nearView.draw(nearCv.getContext('2d'), scenes(geo, 0)[0][1]);
    const ni = nearView.info();
    if (lean > 0) check('a leaning bowler\'s screen is one baked layer and no flat band', !!ni.near && !ni.persp && ni.bands.filter(Boolean).length === 0, JSON.stringify(ni.near));
    else check('without lean the bowler\'s screen is flat bands, as it always was', !ni.near && ni.bands.filter(Boolean).length >= 1);
    nearView.dispose();
    const w1 = createView({ geo, tuning, scorer: stubScorer });
    w1.warm(mkCv(geo.H + geo.G).getContext('2d'));
    const wn = w1.info();
    check(`warm() on the bowler's screen bakes it (lean ${lean})`, lean > 0 ? !!wn.near && !wn.persp : !wn.near && !wn.persp && wn.bands.filter(Boolean).length >= 1);
    w1.dispose();
    const w2 = createView({ geo, tuning, scorer: stubScorer });
    w2.warm(mkCv(0).getContext('2d'));
    const wf = w2.info();
    check(`warm() on the far screen bakes the perspective layer, not the near floor (lean ${lean})`, !!wf.persp && !wf.near);
    w2.dispose();
  }
}

// ---- a turned lane (the table spins) draws, and a missing getTransform is survived

{
  const geo = bowlingGeometry(cfgs[1], { ...TUNING, look: 2 });
  const view = createView({ geo, tuning: { ...TUNING, look: 2 }, scorer: stubScorer });
  // (the pin renderer of the perspective far screen needs getTransform, which every browser has: the bare context is drawn flat)
  const flatView = createView({ geo, tuning: { ...TUNING, look: 2, perspTaper: 1 }, scorer: stubScorer });
  let okT = true;
  let m2 = '';
  try {
    for (const deg of [0, 37, 90, 180, 270]) {
      const a = (deg * Math.PI) / 180;
      const cv = { width: 1640, height: 2360, __matrix: { a: 2 * Math.cos(a), b: 2 * Math.sin(a), c: -2 * Math.sin(a), d: 2 * Math.cos(a), e: 820, f: 1180 }, getContext() { return (this.__ctx ||= makeCtx(this)); } };
      view.draw(cv.getContext('2d'), scenes(geo, 2)[3][1]);
    }
    const bare = { canvas: null };
    const ctx = new Proxy(bare, { get: (t, k) => (k === 'getTransform' ? undefined : k === 'canvas' ? undefined : () => undefined), set: () => true });
    flatView.draw(ctx, scenes(geo, 2)[0][1]);
  } catch (e) {
    okT = false;
    m2 = String(e && e.stack).split('\n').slice(0, 3).join(' | ');
  }
  check('rotated and flipped lane transforms draw; a context with no getTransform too', okT, m2);
  view.dispose();
  flatView.dispose();
}

// ---- the ball turns as it rolls, and is steady at rest

{
  const geo = bowlingGeometry(cfgs[0], { ...TUNING, look: 1 });
  const view = createView({ geo, tuning: { ...TUNING, look: 1 }, scorer: stubScorer });
  const cv = { width: 820, height: 1180, __scale: 1, getContext() { return (this.__ctx ||= makeCtx(this)); } };
  const ctx = cv.getContext('2d');
  const base = scenes(geo, 1)[0][1];
  const shot = (x, y) => {
    const model = { ...base, hand: null, canRoll: false, ball: { x, y, vx: 0, vy: -1500, spin: 0.3, st: BALLS_ST.LANE, t: 0, side: 0 } };
    view.draw(ctx, model);
    // with the rack baked and no ball in hand, the last image put on a canvas is the ball in play
    let h = 0;
    const d = calls.lastPut.data;
    for (let i = 0; i < d.length; i += 7) h = (h * 31 + d[i]) | 0;
    return h;
  };
  const a = shot(geo.cx, 900);
  const a2 = shot(geo.cx, 900);
  const b = shot(geo.cx, 780);
  const c2 = shot(geo.cx + 90, 780);
  check('a ball that has not moved is the same picture', a === a2);
  check('a ball that has rolled forward shows a different face', a2 !== b);
  check('a ball that rolled sideways shows a different face again', b !== c2);
  view.dispose();
}

// ---- the seam target is the shuffleboard's, drawn the same

function spy() {
  const log = [];
  const ctx = new Proxy({}, {
    get: (t, k) => (k in t ? t[k] : (...a) => { log.push([k, ...a.map((v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v))]); }),
    set: (t, k, v) => { log.push([`set ${String(k)}`, v]); t[k] = v; return true; },
  });
  return { ctx, log };
}
{
  const geo = bowlingGeometry(cfgs[1], { ...TUNING, look: 0 });
  const view = createView({ geo, tuning: { ...TUNING, look: 0 }, scorer: stubScorer });
  check('view.drawSeamTarget is a function of (ctx, cfg)', typeof view.drawSeamTarget === 'function' && view.drawSeamTarget.length === 2);
  const cfg = { W: 820, H: 1180, G: 83 };
  const a = spy();
  view.drawSeamTarget(a.ctx, cfg);
  const arc = a.log.find((e) => e[0] === 'arc');
  check('seam target ring is centred on the seam, radius 0.32 W', !!arc && arc[1] === 410 && arc[2] === 1221.5 && Math.abs(arc[3] - 262.4) < 1e-6, JSON.stringify(arc));
  check('seam target balances save / restore', a.log.filter((e) => e[0] === 'save').length === a.log.filter((e) => e[0] === 'restore').length);
  try {
    const shuf = await import('../public/recroom/games/shuffleboard/view.js');
    const sv = shuf.createView({ geo: {}, tuning: {} });
    const b = spy();
    sv.drawSeamTarget(b.ctx, cfg);
    check("seam target draws exactly what the shuffleboard's does", JSON.stringify(a.log) === JSON.stringify(b.log));
  } catch (e) {
    console.log(`skip shuffleboard seam comparison: ${e && e.message}`);
  }
  view.dispose();
}

// ---- the real scorer, when it is in the tree, draws without a throw or a NaN

{
  let real = null;
  try {
    real = await import('../public/recroom/games/bowling/scorer.js');
  } catch (e) {
    console.log('skip real scorer: scorer.js is not in the tree yet (the view was checked with a stub)');
  }
  if (real) {
    const geo = bowlingGeometry(cfgs[1], { ...TUNING, look: 0 });
    let okR = true;
    let m3 = '';
    const before = calls.bad.length;
    try {
      for (const look of [0, 1, 2]) {
        const tuning = { ...TUNING, look };
        const view = createView({ geo, tuning });
        const cv = { width: 820, height: 1180, __scale: 1, getContext() { return (this.__ctx ||= makeCtx(this)); } };
        const model = scenes(geo, look)[0][1];
        model.scorer = {
          look, nowMs: 1000, frames: 10, players: 2,
          sheets: [Array.from({ length: 10 }, (_, i) => ({ marks: i < 3 ? ['X'] : [], cum: i < 3 ? 30 * (i + 1) : null })), Array.from({ length: 10 }, () => ({ marks: [], cum: null }))],
          names: ['You', 'Pat'], scores: [90, 0], turn: 0, frame: 4, ball: 1, call: null,
        };
        view.draw(cv.getContext('2d'), model);
        for (const kind of ['strike', 'double', 'turkey', 'spare', 'gutter', 'foul', 'split']) {
          view.draw(cv.getContext('2d'), { ...model, call: { kind, t: 700 } });
        }
        view.dispose();
      }
    } catch (e) {
      okR = false;
      m3 = String(e && e.stack).split('\n').slice(0, 3).join(' | ');
    }
    check('the real scorer.js draws through the view for every look and call', okR && calls.bad.length === before, m3);
  }
}

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
