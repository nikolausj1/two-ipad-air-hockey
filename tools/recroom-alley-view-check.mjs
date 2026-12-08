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
    drawImage: (...a) => { calls.drawImage++; if (calls.rec) calls.rec.push(a); },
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
const { boardZ } = await import('../public/recroom/games/alley/tuning.js');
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

// ---- M3: the coin, the lever, the lamps, the high score window, the balls arriving in the chute

const frameM3 = (extra) => emptyFrame({ lamps: { open: true, ready: true, winner: false }, waiting: 3, firstId: 20, ...extra });
// Every drawImage one draw makes: [image, x, y, w, h] (a band blit has more numbers; none of those matter here).
function drawLog(view, ctx, frame) {
  calls.rec = [];
  view.draw(ctx, frame);
  const out = calls.rec;
  calls.rec = null;
  return out;
}
{
  const geo = alleyGeometry({ W: 820, H: 1180, G: 83 }, TUNING);
  const view = createView({ geo, tuning: TUNING });
  const cv = { width: 1640, height: 2360, __scale: 2, getContext() { return (this.__ctx ||= makeCtx(this)); } };
  const ctx = cv.getContext('2d');
  view.draw(ctx, frameM3({})); // bakes
  // All the new fields together, over a run of frames that adds a ball to the chute.
  let ok3 = true;
  let msg4 = '';
  try {
    const cn = geo.coin;
    for (let f = 0; f < 60; f++) {
      view.draw(ctx, frameM3({
        waiting: 2 + (f >= 10 ? 1 : 0),
        nowMs: f * 16.7,
        coin: [null, { x: cn.x, y: cn.y, drop: 0 }, { x: cn.x + 40, y: cn.y - 90, drop: 0 }, { x: cn.x, y: cn.y, drop: f / 59 }][f % 4],
        lever: f / 59,
        best: f % 5 === 0 ? null : f * 7,
        toBeat: f % 3 === 0 ? 120 : null,
        lamps: { open: f % 2 === 0, ready: f % 3 === 0, winner: f % 5 < 3 },
      }));
    }
    for (const d of [-1, 0, 0.001, 0.25, 0.5, 0.75, 0.999, 1, 2, Number.NaN]) view.draw(ctx, frameM3({ coin: { x: cn.x, y: cn.y, drop: d }, lever: d, nowMs: 5000 }));
    view.draw(ctx, frameM3({ coin: { x: Number.NaN, y: 1 }, lever: Number.NaN, best: Number.NaN }));
  } catch (e) { ok3 = false; msg4 = String(e && e.stack).split('\n').slice(0, 3).join(' | '); }
  check('a frame with coin, lever, best and lamps.ready draws without throwing', ok3, msg4);

  // A frame without the new fields draws what a frame with coin null, lever 0, best null and ready = open draws.
  const rects = (log) => log.map((a) => a.slice(1).map((v) => Math.round(v * 100) / 100).join(',')).join('|');
  const base = drawLog(view, ctx, emptyFrame({ lamps: { open: true, winner: false }, nowMs: 100 }));
  const same = drawLog(view, ctx, emptyFrame({ lamps: { open: true, ready: true, winner: false }, coin: null, lever: 0, best: null, nowMs: 100 }));
  check('missing coin / lever / best / ready draw as null / 0 / null / open', rects(base) === rects(same), `${base.length} images`);
  // Nothing from the lever or the dime goes over the lane; the extra images lie within the left rail.
  const withBoth = drawLog(view, ctx, emptyFrame({ lamps: { open: true, ready: true, winner: false }, coin: { x: geo.coin.x, y: geo.coin.y, drop: 0 }, lever: 0.6, nowMs: 100 }));
  const extra = withBoth.filter((a) => !base.some((b) => b[0] === a[0] && b.slice(1).join() === a.slice(1).join()));
  const onLane = extra.filter((a) => a[1] + a[3] > geo.x0 + 0.5);
  check('the lever knob and the dime at rest add images that stay on the left rail', extra.length >= 1 && onLane.length === 0, `${extra.length} moved or new, ${onLane.length} over the lane`);
  check('a dime at rest adds its shadow and its face, nothing else', drawLog(view, ctx, emptyFrame({ lamps: { open: true, ready: true, winner: false }, coin: { x: geo.coin.x, y: geo.coin.y, drop: 0 }, lever: 0, nowMs: 100 })).length === base.length + 2);

  // The dime at drop 1 is wholly below the slit, where the clip hides it.
  const gone = drawLog(view, ctx, emptyFrame({ lamps: { open: false, winner: false }, coin: { x: geo.coin.x, y: geo.coin.y, drop: 1 }, nowMs: 100 }));
  const face = gone[gone.length - 1];
  check('at drop 1 the dime lies below the slit (nothing of it shows)', face[2] >= geo.slot.y + geo.slot.h / 2 - 0.01, `top ${face[2].toFixed(1)}, slit end ${(geo.slot.y + geo.slot.h / 2).toFixed(1)}`);

  // Lamps: open lights ALLEY OPEN only, ready ROLL NOW only; a frame with no ready keeps lighting both with open.
  const lampN = (lamps) => drawLog(view, ctx, emptyFrame({ lamps: { winner: false, ...lamps }, nowMs: 100 })).length;
  const l0 = lampN({});
  check('lamps.open alone adds one lamp, lamps.ready alone adds one, both add two', lampN({ open: true, ready: false }) === l0 + 1 && lampN({ open: false, ready: true }) === l0 + 1 && lampN({ open: true, ready: true }) === l0 + 2);
  check('with no lamps.ready, lamps.open still lights both', lampN({ open: true }) === l0 + 2 && lampN({ open: false }) === l0);

  // The high score window takes the place of TO BEAT, with the same digits.
  const imgs = (extraFrame) => drawLog(view, ctx, emptyFrame({ nowMs: 100, ...extraFrame })).map((a) => a[0]);
  const none = imgs({});
  const tb = imgs({ toBeat: 345 });
  const hs = imgs({ best: 345 });
  const both = imgs({ best: 345, toBeat: 12 });
  const winTb = tb.find((im, i) => im !== none[i]);
  const winHs = hs.find((im, i) => im !== none[i]);
  check('best draws the same number of images as toBeat, in its own window', hs.length === tb.length && hs.length - none.length === 4 && winTb !== winHs);
  check('best wins over toBeat when both are given', both.length === hs.length && both.every((im, i) => im === hs[i]));
  check('best null / undefined / NaN draw nothing extra', imgs({ best: null }).length === none.length && imgs({ best: Number.NaN }).length === none.length);

  // Balls arrive one at a time: one more than the frame before (under half a second ago) rolls in from the far end.
  const ch = geo.chute;
  const ballYs = (log) => {
    const ys = log.filter((a) => Math.abs(a[1] + a[3] / 2 - ch.x) < 0.5 && a[3] > 1.5 * geo.r && a[3] < 2.2 * geo.r).map((a) => a[2] + a[4] / 2);
    return [...new Set(ys.map((y) => Math.round(y * 10) / 10))].sort((p, q) => p - q);
  };
  const place = (i) => ch.y1 - geo.r - i * ch.step;
  const arrive = createView({ geo, tuning: TUNING });
  const aframe = (waiting, nowMs) => emptyFrame({ waiting, firstId: 20, nowMs });
  arrive.draw(ctx, aframe(2, 1000));
  arrive.draw(ctx, aframe(2, 1016));
  const early = ballYs(drawLog(arrive, ctx, aframe(3, 1033)));
  const mid = ballYs(drawLog(arrive, ctx, aframe(3, 1033 + 130)));
  const late = ballYs(drawLog(arrive, ctx, aframe(3, 1033 + 400)));
  check('a ball added a frame after the last starts at the far end and rolls to its place', early.length === 3 && early[0] < place(2) - 5 && mid[0] > early[0] && mid[0] < place(2) + 1 && Math.abs(late[0] - place(2)) < 0.1, `${early[0].toFixed(0)} -> ${mid[0].toFixed(0)} -> ${late[0].toFixed(0)} (place ${place(2).toFixed(0)})`);
  check('the other balls stay where they were while it comes', Math.abs(early[1] - place(1)) < 0.1 && Math.abs(early[2] - place(0)) < 0.1);
  const jump = createView({ geo, tuning: TUNING });
  jump.draw(ctx, aframe(2, 1000));
  const j1 = ballYs(drawLog(jump, ctx, aframe(3, 2000))); // a long gap: not an arrival
  jump.draw(ctx, aframe(3, 2016));
  check('a ball added after a long gap is drawn at once', Math.abs(j1[0] - place(2)) < 0.1);
  // The lever (CONTRACT-alley 31): nine at once roll down and knock home by load.js's plan.
  const pull = createView({ geo, tuning: TUNING });
  const plan = loadPlan(9);
  pull.draw(ctx, aframe(0, 1000));
  pull.draw(ctx, aframe(0, 1016));
  const pull_l0 = ballYs(drawLog(pull, ctx, aframe(9, 1033)));
  const pull_lRoll = ballYs(drawLog(pull, ctx, aframe(9, 1033 + plan.arrive[0] - 150)));
  const pull_lFirst = ballYs(drawLog(pull, ctx, aframe(9, 1033 + plan.arrive[0] + 100)));
  const pull_lMid = ballYs(drawLog(pull, ctx, aframe(9, 1033 + plan.arrive[4] + 100)));
  const pull_lEnd = ballYs(drawLog(pull, ctx, aframe(9, 1033 + plan.total + 20)));
  const atPlace = (ys, i) => ys.some((y) => Math.abs(y - place(i)) < 0.1);
  check('nine balls let down at once are not in the chute yet', pull_l0.length === 0, `${pull_l0.length} drawn`);
  check('they roll into sight before the first knock', pull_lRoll.length >= 1 && pull_lRoll.every((y) => y < place(0) - 5), `${pull_lRoll.length} in sight`);
  check('the first is home just after its time, the rest still coming', atPlace(pull_lFirst, 0) && !atPlace(pull_lFirst, 1) && pull_lFirst.length >= 2);
  check('half way, five are home and the sixth is not', [0, 1, 2, 3, 4].every((i) => atPlace(pull_lMid, i)) && !atPlace(pull_lMid, 5));
  check('at the end of the plan all nine are in their places', pull_lEnd.length === 9 && [0, 1, 2, 3, 4, 5, 6, 7, 8].every((i) => atPlace(pull_lEnd, i)));
  const pull_lPick = ballYs(drawLog(pull, ctx, aframe(8, 1033 + plan.total + 40)));
  check('one picked up afterwards: eight, in their places', pull_lPick.length === 8 && atPlace(pull_lPick, 0) && atPlace(pull_lPick, 7));
  pull.dispose();
  const turned = createView({ geo, tuning: TUNING });
  turned.draw(ctx, aframe(2, 1000));
  turned.draw(ctx, aframe(2, 1016));
  const s0 = calls.putImageData;
  turned.draw(ctx, aframe(3, 1033));
  turned.draw(ctx, aframe(3, 1060));
  turned.draw(ctx, aframe(3, 1090));
  check('the arriving ball turns as it comes (its grain is drawn again each frame)', calls.putImageData - s0 >= 3, `${calls.putImageData - s0} rasters`);
  for (const v of [view, arrive, jump, turned]) v.dispose();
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

// ---- ring hits (CONTRACT-alley 26)

{
  const geo = alleyGeometry({ W: 820, H: 1180, G: 83 }, TUNING);
  const view = createView({ geo, tuning: TUNING });
  const cv = { width: 1640, height: 2360, __scale: 2, getContext() { return (this.__ctx ||= makeCtx(this)); } };
  const ctx = cv.getContext('2d');
  // A logging context: every method call and property set the view makes, as text.
  let log = null;
  const spy = new Proxy(ctx, {
    get(t, k) {
      const v = t[k];
      if (typeof v !== 'function') return v;
      return (...a) => { if (log) log.push(`${String(k)}(${a.map((x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : typeof x)).join(',')})`); return v.apply(t, a); };
    },
    set(t, k, v) { if (log) log.push(`${String(k)}=${typeof v === 'object' ? 'o' : v}`); t[k] = v; return true; },
  });
  const base = (extra) => emptyFrame({ nowMs: 5000, lamps: { open: true, ready: true, winner: false }, ...extra });
  const run = (extra) => { log = []; view.draw(spy, base(extra)); const out = log; log = null; return out; };
  run({}); // bakes
  const plain = run({});
  const hitAt = (ring, age, power = 1) => {
    const r = ring;
    return { ring: r.id, x: r.cx + (r.R + geo.r) * Math.cos(1), y: r.cy + (r.R + geo.r) * Math.sin(1), power, t0: 5000 - age };
  };
  let okA = true;
  let msgA = '';
  try {
    for (const r of geo.rings) for (const age of [0, 100, 300, 699]) run({ hits: [hitAt(r, age)] });
  } catch (e) { okA = false; msgA = e.message; }
  check('a frame with hits draws for every ring at ages 0, 100, 300, 699', okA, msgA);
  check('a hit draws something', run({ hits: [hitAt(geo.rings[0], 50)] }).length > plain.length);
  const same = (name, h) => check(`hits ${name} draw as no hits`, JSON.stringify(run({ hits: h })) === JSON.stringify(plain));
  const r0 = geo.rings[0];
  same('missing (undefined)', undefined);
  same('null', null);
  same('[]', []);
  same('with junk entries', [
    null, 5, {},
    { ring: r0.id, x: NaN, y: 1, power: 1, t0: 5000 },
    { ring: r0.id, x: 1, y: Infinity, power: 1, t0: 5000 },
    { ring: r0.id, x: 1, y: 1, power: NaN, t0: 5000 },
    { ring: r0.id, x: 1, y: 1, power: 1, t0: NaN },
    { ring: 'nope', x: r0.cx, y: r0.cy, power: 1, t0: 5000 },
    { ...hitAt(r0, -10) },
    { ...hitAt(r0, 701) },
    { ...hitAt(r0, 10, 0.05) },
    { ...hitAt(r0, 10, 0.119) },
  ]);
  const eight = [];
  for (let i = 0; i < 8; i++) eight.push(hitAt(geo.rings[i % geo.rings.length], 10 + 5 * i, 1));
  const n8 = run({ hits: eight }).length - plain.length;
  const BOUND = 520; // 8 hits at full power: about a dozen arcs and a shock circle each, nothing thrown
  check('8 hard hits add few draw calls', n8 > 0 && n8 < BOUND, `${n8} calls, bound ${BOUND}`);
  // No chips: a hard hit adds no filled squares at all.
  const fills = (l) => l.filter((x) => x.startsWith('fillRect(')).length;
  check('no chips are drawn for a hard hit (no fillRect added)', fills(run({ hits: eight })) === fills(plain) && fills(run({ hits: [hitAt(geo.rings[0], 50)] })) === fills(plain));
  // A hit on the horseshoe follows the arc: no stroke of it, and no shock circle, is a whole ellipse.
  const fullArcs = (l) => l.filter((x) => /^arc\(0,0,[\d.]+,(-?[\d.]+),(-?[\d.]+)\)$/.test(x) && Math.abs(Number(x.split(',')[4].replace(')', '')) - Number(x.split(',')[3])) > 6.2).length;
  const shoeHit = run({ hits: [hitAt(geo.rings[0], 50), hitAt(geo.rings[0], 150), hitAt(geo.rings[0], 250)] });
  check('a hit on r10 draws no full ellipse', shoeHit.length > plain.length && fullArcs(shoeHit) === fullArcs(plain), `${fullArcs(shoeHit)} vs ${fullArcs(plain)}`);
  check('a hit on a closed ring still draws its whole rim', fullArcs(run({ hits: [hitAt(geo.rings[1], 50)] })) > fullArcs(plain));
  const nine = [...eight, hitAt(geo.rings[0], 20)];
  check('only 8 hits are drawn', run({ hits: nine }).length === run({ hits: eight }).length);
  check('the hit draws the same twice (a pure function of the numbers)', JSON.stringify(run({ hits: eight })) === JSON.stringify(run({ hits: eight })));
  view.dispose();
}

// ---- CONTRACT-alley 27: the projection, balls behind walls

{
  const { boardScreenY, TILT, AIR_LIFT } = __test;
  for (const geo of geos) {
    const t = geo.troughY;
    check('boardScreenY is continuous at the trough and fixed below it',
      Math.abs(boardScreenY(geo, t - 1e-9) - t) < 1e-6 && boardScreenY(geo, t) === t && boardScreenY(geo, t + 50) === t + 50 && boardScreenY(geo, geo.boardY1) === geo.boardY1);
    check('boardScreenY foreshortens above the trough by TILT, in order',
      Math.abs(boardScreenY(geo, t - 100) - (t - TILT * 100)) < 1e-9 && boardScreenY(geo, geo.boardY0) > geo.boardY0 && boardScreenY(geo, 300) < boardScreenY(geo, 400));
  }
  const geo = geos[1];
  const view = createView({ geo, tuning: TUNING });
  const cv = { width: 1640, height: 2360, __scale: 2, getContext() { return (this.__ctx ||= makeCtx(this)); } };
  const ctx = cv.getContext('2d');
  const fr = (balls) => emptyFrame({ balls, nowMs: 100, lamps: { open: true, ready: true, winner: false } });
  view.draw(ctx, fr([])); // bakes
  // Machine redraws (the nine-argument drawImage) and the ball bodies, by what one frame draws.
  const redraws = (balls) => drawLog(view, ctx, fr(balls)).filter((a) => a.length === 9).length;
  const ball = (x, y, h, st = ST.AIR) => ({ id: 3, x, y, z: boardZ(geo, y) + h, vx: 0, vy: 0, vz: 0, st, t: 0, air: 0.2, hole: null });
  const c40 = geo.rings.find((r) => r.id === 'c40');
  const none = redraws([]);
  const free = redraws([ball(62, 600, 50)]);
  const behind = redraws([ball(c40.cx, c40.cy + 20, 50)]); // flying, its ground inside the 40 cup: the near wall stands in front
  const beyond = redraws([ball(c40.cx, c40.cy - c40.R - 30, 50)]); // flying, its ground beyond the 40 cup: the far wall stands in front
  const lane = redraws([ball(geo.W / 2, geo.lipY + 60, 50)]);
  // The horseshoe (section 28): its arc covers a ball inside it, not one in the lower corners; the arms cover nothing.
  const shoe = geo.rings.find((r) => r.id === 'r10');
  const arcY = (dx) => shoe.cy + Math.sqrt(shoe.R * shoe.R - dx * dx);
  const behindArc = redraws([ball(shoe.cx + 100, arcY(100) - 1.5 * geo.r, 0, ST.BOARD)]);
  const corner = redraws([ball(geo.bx0 + geo.r + 2, geo.boardY1 - 3 * geo.r, 0, ST.BOARD)]);
  const byArm = redraws([ball(geo.bx0 + geo.r, shoe.cy - 60, 0, ST.BOARD)]);
  check('a ball inside the horseshoe just behind its arc gets the arc repainted over it', behindArc > none, `${behindArc} vs ${none}`);
  check('a ball in a lower corner outside the horseshoe is not covered by it', corner === none, `${corner} vs ${none}`);
  check('a ball beside an arm (above the arc) is not covered by the horseshoe', byArm === none, `${byArm} vs ${none}`);
  check('a flying ball over open board has no wall repainted over it', free === none && lane === none, `${free} / ${lane} vs ${none}`);
  check('a flying ball whose ground is inside a ring gets that wall repainted over it', behind > none, `${behind} vs ${none}`);
  check('a flying ball whose ground is beyond a ring gets the far wall repainted over it', beyond > none, `${beyond} vs ${none}`);
  // Over the board a ball is a sphere standing on the slant: its centre is drawn one radius plus its height
  // up the screen, both by LEAN, exactly as a wall's top is, and it stays round.
  check('a wall is drawn at the height the sim gives it, and a ball rises as a wall does', Math.abs(__test.wallRise(geo) - __test.LEAN * geo.lipH) < 1e-9 && AIR_LIFT === __test.LEAN);
  const hh = 80;
  const bx = 300;
  const by = 520;
  const log = drawLog(view, ctx, fr([ball(bx, by, hh)]));
  const want = boardScreenY(geo, by) - AIR_LIFT * (geo.r + hh);
  const body = log.filter((a) => Math.abs(a[1] + a[3] / 2 - bx) < 0.01 && a[3] > 1.5 * geo.r && a[3] < 2.8 * geo.r && Math.abs(a[3] - a[4]) < 1e-6).map((a) => a[2] + a[4] / 2);
  check('a flying ball is drawn at its projected ground point lifted by LEAN x (radius + height)', body.some((y) => Math.abs(y - want) < 0.01), `want ${want.toFixed(2)}, drew ${body.map((y) => y.toFixed(1)).join(' ')}`);
  view.dispose();
}

// ---- banned words

import { readFileSync } from 'node:fs';
import { loadPlan } from '../public/recroom/games/alley/load.js';
const banned = new RegExp(['sk', 'ee'].join(''), 'i');
const bad = ['view.js', 'theme.js'].some((f) => banned.test(readFileSync(new URL(`../public/recroom/games/alley/${f}`, import.meta.url), 'utf8')))
  || banned.test(readFileSync(new URL('../public/recroom/dev/alley-art.html', import.meta.url), 'utf8'));
check('no banned brand words', !bad);

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
