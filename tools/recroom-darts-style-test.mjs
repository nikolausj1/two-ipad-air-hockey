// Darts: the views (styles), bounce-outs off by default, the scene named Cosmic.
// CONTRACT-scenes section 7 and CONTRACT-darts "As built: bounce-outs, Cosmic and the first-person view".
// No browser: a stub DOM for the runner (play.js), a recording 2D context for the view.
// Run: node tools/recroom-darts-style-test.mjs

import { createHash } from 'node:crypto';

let failed = 0;
let total = 0;
function check(name, ok, extra) {
  total++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`);
  if (!ok) failed++;
}

// ---- a stub DOM, enough for the runner to be built and ticked

const mkEl = () =>
  new Proxy(function () {}, {
    get(t, k) {
      if (k === Symbol.toPrimitive) return () => '';
      if (k === 'style') return t.__style || (t.__style = {});
      if (k === 'children' || k === 'childNodes') return [];
      if (k === 'textContent') return t.__tc || '';
      if (k === 'getBoundingClientRect') return () => ({ left: 0, top: 0, width: 820, height: 1180, right: 820, bottom: 1180 });
      if (k === 'classList') return { add() {}, remove() {}, toggle() {}, contains: () => false };
      if (k === 'width') return 820;
      if (k === 'height') return 1180;
      return () => mkEl();
    },
    set(t, k, v) {
      if (k === 'textContent') t.__tc = v;
      return true;
    },
    apply() {
      return mkEl();
    },
  });
const store = new Map();
let currentRec = null; // while set, the canvases the view makes record their calls too
globalThis.document = { createElement: (tag) => (currentRec && tag === 'canvas' ? { width: 300, height: 150, getContext() { return (this.__c ||= currentRec.mk(this)); } } : mkEl()), body: mkEl(), hidden: false, documentElement: mkEl(), addEventListener() {}, removeEventListener() {} };
globalThis.window = globalThis;
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
globalThis.MutationObserver = class { observe() {} disconnect() {} };
globalThis.performance ||= { now: () => Date.now() };

const { createPlay } = await import('../public/recroom/games/darts/play.js');
const { TUNING, TUNING_META, LOOKS, STYLES, STYLE_LABEL, sanitizeTuning, dartsGeometry, bounceChance } = await import('../public/recroom/games/darts/tuning.js');
const { resolveLanding, wireDist } = await import('../public/recroom/games/darts/board.js');
const { createView } = await import('../public/recroom/games/darts/view.js');
const { createDartsTable } = await import('../public/recroom/games/darts/table.js');
const { createMatch } = await import('../public/recroom/games/darts/rules.js');

const TUNING_KEY = 'recRoom.darts.tuning.v1';
const STYLE_KEY = 'recRoom.darts.style.v1';
const CFG = { W: 820, H: 1180, G: 83 };

function solo(extra) {
  return createPlay({ canvas: mkEl(), ctx: mkEl(), cw: 820, ch: 1180, dpr: 1, onLeave() {}, mode: 'solo', ...extra });
}

/** A host and a guest runner joined by a link that delivers at once, when `pump()` is called. */
function pair(extra = {}) {
  const q = { toGuest: [], toHost: [] };
  const w = { q, host: null, guest: null, notices: [] };
  const hostTuning = sanitizeTuning(JSON.parse(store.get(TUNING_KEY) || 'null'));
  w.host = createPlay({
    canvas: mkEl(), ctx: mkEl(), cw: 820, ch: 1180, dpr: 1, onLeave() {}, mode: 'host', cfg: CFG,
    send: (m) => (q.toGuest.push(JSON.parse(JSON.stringify(m))), true), peerPresent: () => true, rtt: () => 20, ...extra,
  });
  w.guest = createPlay({
    canvas: mkEl(), ctx: mkEl(), cw: 820, ch: 1180, dpr: 1, onLeave() {}, mode: 'guest', cfg: CFG, tuning: hostTuning,
    send: (m) => (q.toHost.push(JSON.parse(JSON.stringify(m))), true), peerPresent: () => true, onNotice: (t) => w.notices.push(t),
  });
  w.pump = () => {
    for (let i = 0; i < 20 && (q.toGuest.length || q.toHost.length); i++) {
      while (q.toGuest.length) w.guest.onMessage(q.toGuest.shift());
      while (q.toHost.length) w.host.onMessage(q.toHost.shift());
    }
  };
  w.tick = (ms) => {
    w.t = (w.t || 0) + ms;
    w.host.backgroundTick(w.t);
    w.guest.backgroundTick(w.t);
    w.pump();
  };
  w.host.onPeer('joined');
  w.pump();
  return w;
}

// ---- tuning: bounce-outs off by default, the scene's name, the styles

{
  check('bounceOuts: the default is 0 (off)', TUNING.bounceOuts === 0);
  check('bounceOuts: a tuning saved before it existed comes out off', sanitizeTuning({ look: 1, bounce: 0.5, sweetSpeed: 1900 }).bounceOuts === 0 && sanitizeTuning(null).bounceOuts === 0 && sanitizeTuning({ bounceOuts: 'yes' }).bounceOuts === 0);
  check('bounceOuts: 1 stays 1, other numbers are held to 0 or 1', sanitizeTuning({ bounceOuts: 1 }).bounceOuts === 1 && sanitizeTuning({ bounceOuts: 7 }).bounceOuts === 1 && sanitizeTuning({ bounceOuts: -2 }).bounceOuts === 0 && sanitizeTuning({ bounceOuts: 0.6 }).bounceOuts === 1);
  const meta = TUNING_META.find((m) => m.key === 'bounceOuts');
  check('bounceOuts: has a label and a 0..1 range beside the others', !!meta && meta.min === 0 && meta.max === 1 && meta.step === 1 && /ounce/.test(meta.label));
  check('bounceChance: 0 when off, `bounce` when on', bounceChance({ bounceOuts: 0, bounce: 0.9 }) === 0 && bounceChance({ bounceOuts: 1, bounce: 0.4 }) === 0.4 && bounceChance({ bounce: 0.9 }) === 0 && bounceChance(TUNING) === 0);
  check('the third scene is named Cosmic and the other two are as they were', JSON.stringify(LOOKS) === JSON.stringify(['Pub', 'Arcade', 'Cosmic']));
  check('the styles are Overhead and First person, the row is View', JSON.stringify(STYLES) === JSON.stringify(['Overhead', 'First person']) && STYLE_LABEL === 'View');
  const geo = dartsGeometry(CFG, TUNING);
  // a point on the 20's spoke, where a dart is on a wire
  const a = -Math.PI / 2 + Math.PI / 20;
  const rad = (geo.rings.t0 + geo.rings.t1) / 2;
  const sx = geo.bx + rad * Math.cos(a);
  const sy = geo.by + rad * Math.sin(a);
  check('setup: that point is on a wire', wireDist(geo, sx, sy) < geo.wireW);
  const sure = sanitizeTuning({ ...TUNING, bounce: 1 });
  let offOuts = 0;
  let onOuts = 0;
  for (let seed = 1; seed <= 400; seed++) {
    if (resolveLanding(geo, sure, sx, sy, seed).bounce) offOuts++;
    if (resolveLanding(geo, sanitizeTuning({ ...TUNING, bounce: 1, bounceOuts: 1 }), sx, sy, seed).bounce) onOuts++;
  }
  check('bounce-outs off: no dart ever falls out, even with the chance at 1', offOuts === 0);
  check('bounce-outs on: the chance is used again', onOuts === 400);
}

// ---- the table: the view is one for both iPads, the host decides

{
  const t = (extra) => createDartsTable({ mode: 'solo', cfg: { W: 820, H: 1180, G: 0 }, tuning: TUNING, view: { w: 820, h: 1180 }, players: 1, turns: false, ...extra });
  check('table: the view starts at 0 (Classic)', t().style === 0);
  check('table: o.style 1 starts in First person; out of range or odd values give Classic', t({ style: 1 }).style === 1 && t({ style: 2 }).style === 0 && t({ style: -1 }).style === 0 && t({ style: 'x' }).style === 0 && t({ style: 0.5 }).style === 0);
  const sent = { host: [], guest: [] };
  const ev = { host: [], guest: [] };
  const mk = (mode) =>
    createDartsTable({
      mode, cfg: CFG, tuning: TUNING, view: { w: 820, h: 1180 }, players: 2, turns: true,
      send: (m) => (sent[mode].push(JSON.parse(JSON.stringify(m))), true), peerPresent: () => true, rtt: () => 10,
      on: (type, data) => ev[mode].push([type, data]),
    });
  const host = mk('host');
  const guest = mk('guest');
  host.onPeer('joined');
  const cfg0 = sent.host.find((m) => m.t === 'cfg');
  check('the cfg message carries the style (0 at first)', !!cfg0 && cfg0.style === 0);
  check('host: setStyle(1) takes effect at once and sends a cfg with style 1, the same world and tuning', host.setStyle(1) === true && host.style === 1 && (() => {
    const m = sent.host[sent.host.length - 1];
    return m.t === 'cfg' && m.style === 1 && m.era === host.era && m.W === CFG.W;
  })());
  const eras = guest.era;
  guest.onMessage(sent.host[sent.host.length - 1]);
  check('guest: takes the host\'s style from the cfg at once, without a new board or era', guest.style === 1 && guest.era === eras && ev.guest.some((e) => e[0] === 'style'));
  check('guest: a repeated cfg does not repeat the event', (() => {
    const n = ev.guest.filter((e) => e[0] === 'style').length;
    guest.onMessage(sent.host[sent.host.length - 1]);
    return ev.guest.filter((e) => e[0] === 'style').length === n;
  })());
  check('guest: askStyle sends { t: style }; the guest never sets its own', guest.askStyle(0) === true && sent.guest[sent.guest.length - 1].t === 'style' && sent.guest[sent.guest.length - 1].style === 0 && guest.setStyle(0) === false && guest.style === 1);
  host.onMessage(sent.guest[sent.guest.length - 1]);
  check('host: a guest\'s ask is a `style` event for the runner to apply', ev.host.some((e) => e[0] === 'style' && e[1].style === 0));
  host.onMessage({ t: 'style', style: 9 });
  host.onMessage({ t: 'style', style: 'x' });
  check('host: a bad style from a guest is ignored', ev.host.filter((e) => e[0] === 'style').length === 1);
  check('askStyle: only a guest, only a real style', host.askStyle(1) === false && guest.askStyle(5) === false && guest.askStyle(-1) === false);
  guest.onMessage({ t: 'cfg', W: CFG.W, H: CFG.H, G: CFG.G, tuning: TUNING, era: guest.era, style: 7 });
  check('guest: a cfg with a bad style leaves the view alone', guest.style === 1);
  guest.onMessage({ t: 'cfg', W: CFG.W, H: CFG.H, G: CFG.G, tuning: TUNING, era: guest.era });
  check('guest: a cfg from an older host (no style) leaves the view alone', guest.style === 1);
  check('bounce: a guest asks the host with { t: bounce, on }', guest.askBounceOuts(true) === true && sent.guest[sent.guest.length - 1].t === 'bounce' && sent.guest[sent.guest.length - 1].on === 1 && host.askBounceOuts(true) === false);
  host.onMessage(sent.guest[sent.guest.length - 1]);
  check('bounce: the host gets a `bounceOuts` event with on: true', ev.host.some((e) => e[0] === 'bounceOuts' && e[1].on === true));
  host.onMessage({ t: 'bounce', on: 5 });
  check('bounce: anything but 0 or 1 is ignored', ev.host.filter((e) => e[0] === 'bounceOuts').length === 1);
}

// ---- the runner: members, lines, saving

{
  store.clear();
  const p = solo();
  check('runner: styles, styleLabel, style default', JSON.stringify(p.styles) === JSON.stringify(['Overhead', 'First person']) && p.styleLabel === 'View' && p.style === 0);
  check('runner: setStyle(1) returns "View: First person" and applies at once', p.setStyle(1) === 'View: First person' && p.style === 1);
  check('runner: setStyle(0) returns "View: Overhead"', p.setStyle(0) === 'View: Overhead' && p.style === 0);
  check('runner: setStyle of a non-style returns "" and changes nothing', p.setStyle(2) === '' && p.setStyle(-1) === '' && p.setStyle(0.5) === '' && p.setStyle('x') === '' && p.setStyle(undefined) === '' && p.style === 0);
  p.setStyle(1);
  p.dispose();
  check('runner: the view is kept on this iPad', store.get(STYLE_KEY) === '1' && solo().style === 1);
  check('runner: o.style wins over the saved one', solo({ style: 0 }).style === 0 && solo({ style: 1 }).style === 1);
  check('runner: an o.style out of range falls back to the saved one', solo({ style: 5 }).style === 1);
  store.set(STYLE_KEY, '9');
  check('runner: a saved style out of range is Classic', solo().style === 0);
  store.clear();

  // no hand (the owner's verdict of 2026-12-19): the dart is drawn alone, and there is no switch for a hand
  const h = solo({ style: 1 });
  const NAMES = ['hand', `set${'Hand'}`];
  check('no hand: play has no hand getter and no hand switch, in First person', NAMES.every((k) => !(k in h) && h[k] === undefined));
  h.setStyle(0);
  check('no hand: nor in the Classic view', NAMES.every((k) => !(k in h)));
  h.dispose();
  check('no hand: nothing is saved about one', ![...store.keys()].some((k) => /hand/i.test(k)));
  // the held dart is offered to the view on the person's turn, not on the computer's
  {
    globalThis.Path2D ||= class { moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} closePath() {} arc() {} arcTo() {} rect() {} ellipse() {} addPath() {} };
    const gp = solo({ style: 1, bot: 'easy' });
    let t = 0;
    const run = (n) => { for (let i = 0; i < n; i++) gp.frame((t += 50)); };
    run(80);
    check('held dart: against the computer, on the person\'s turn a dart is offered to the view', gp.match.turn === 0 && gp.offered === true);
    let offeredOnBot = false;
    let botTurns = 0;
    let dartsThrown = 0;
    for (let k = 0; k < 4000 && dartsThrown < 3 + 3; k++) {
      run(1);
      if (gp.match.turn === 0 && gp.table.phase === 'throw' && gp.table.canThrow() && dartsThrown < 3) {
        if (gp.throwAt('T20', 10 + dartsThrown)) dartsThrown++;
      }
      if (gp.match.turn === 1) {
        botTurns++;
        if (gp.offered) offeredOnBot = true;
      }
    }
    check('held dart: the person threw three, then the computer\'s visit ran', dartsThrown === 3 && botTurns > 0, `${dartsThrown} darts, ${botTurns} frames`);
    check('held dart: during the computer\'s visit no dart is offered to the view', !offeredOnBot);
    gp.dispose();
  }
  // no module in games/darts/ exports a name with "hand" in it
  {
    const { readdirSync } = await import('node:fs');
    const dir = new URL('../public/recroom/games/darts/', import.meta.url);
    const found = [];
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.js'))) {
      const mod = await import(new URL(f, dir).href);
      for (const k of Object.keys(mod)) if (/hand/i.test(k)) found.push(`${f}:${k}`);
    }
    check('no module in games/darts/ exports a name with "hand" in it', found.length === 0, found.join(' '));
    const fpv = await import('../public/recroom/games/darts/view-fp.js');
    check('view-fp.js offers no hand drawing', !Object.keys(fpv).some((k) => /hand/i.test(k)));
  }
  store.clear();

  const q = solo();
  check('bounce-outs: off by default', q.bounceOuts === false && q.table.tuning.bounceOuts === 0);
  check('bounce-outs: setBounceOuts(true) returns the line and the value follows', q.setBounceOuts(true) === 'Bounce-outs: on' && q.bounceOuts === true);
  q.backgroundTick(100);
  check('bounce-outs: the table takes it between darts and it is saved', q.table.tuning.bounceOuts === 1 && JSON.parse(store.get(TUNING_KEY)).bounceOuts === 1);
  check('bounce-outs: setBounceOuts(false) returns the other line', q.setBounceOuts(false) === 'Bounce-outs: off' && q.bounceOuts === false);
  q.backgroundTick(200);
  check('bounce-outs: and the table follows', q.table.tuning.bounceOuts === 0);
  q.setBounceOuts(true);
  q.resetTuning();
  q.backgroundTick(300);
  check('bounce-outs: resetTuning (the sliders) keeps the switch', q.bounceOuts === true);
  q.dispose();
  store.clear();
  store.set(TUNING_KEY, JSON.stringify({ look: 2, sweetSpeed: 1700, bounce: 0.15 })); // saved before today
  const old = solo();
  check('bounce-outs: a tuning saved before today has them off, and keeps its other values', old.bounceOuts === false && old.table.tuning.look === 2 && old.table.tuning.sweetSpeed === 1700);
  old.dispose();
  store.clear();
}

// ---- two iPads: the host decides

{
  store.clear();
  const w = pair();
  check('duo: the guest starts in the host\'s view and bounce-outs', w.guest.style === 0 && w.guest.bounceOuts === false && w.host.bounceOuts === false);
  check('duo: the guest asks and gets the line', w.guest.setStyle(1) === 'View: First person');
  check('duo: the guest\'s own view has not moved until the host answers', w.guest.style === 0);
  w.tick(40);
  check('duo: the host applied it and both follow', w.host.style === 1 && w.guest.style === 1);
  check('duo: the host\'s own change reaches the guest', w.host.setStyle(0) === 'View: Overhead' && (w.tick(40), w.guest.style === 0 && w.host.style === 0));
  check('duo: a guest\'s setStyle of a non-style asks nothing', w.guest.setStyle(3) === '' && w.q.toHost.length === 0);
  w.host.setStyle(1);
  w.tick(40);
  w.host.setStyle(0);
  w.tick(40);
  check('duo: a guest asks for bounce-outs and gets the line', w.guest.setBounceOuts(true) === 'Bounce-outs: on');
  w.tick(40);
  w.tick(40);
  check('duo: the host has them on, and the guest\'s table has the same tuning', w.host.bounceOuts === true && w.host.table.tuning.bounceOuts === 1 && w.guest.table.tuning.bounceOuts === 1 && w.guest.bounceOuts === true);
  check('duo: the host turns them off, the guest follows', w.host.setBounceOuts(false) === 'Bounce-outs: off' && (w.tick(40), w.tick(40), w.guest.table.tuning.bounceOuts === 0 && w.guest.bounceOuts === false));
  // a joining guest built from the host's cfg takes its view
  w.host.setStyle(1);
  w.tick(40);
  const cfgMsg = { t: 'cfg', game: 'darts', W: CFG.W, H: CFG.H, G: CFG.G, tuning: w.host.table.tuning, era: w.host.table.era, style: w.host.style };
  const late = createPlay({ canvas: mkEl(), ctx: mkEl(), cw: 820, ch: 1180, dpr: 1, onLeave() {}, mode: 'guest', cfg: CFG, tuning: w.host.table.tuning, style: cfgMsg.style, send: () => true });
  check('duo: a guest built with the host\'s cfg.style starts in it', late.style === 1);
  for (const x of [w.host, w.guest, late]) x.dispose();
  store.clear();
}

// ---- the same throw gives the same hit in both views

{
  store.clear();
  const results = [];
  for (const style of [0, 1]) {
    const p = solo({ style });
    const row = [];
    for (let i = 0; i < 3; i++) {
      p.throwAt(['T20', 'BULL', 'D16'][i], 11 + i);
      for (let t = 0; t < 2000 && p.table.flight; t += 16) p.backgroundTick(1000 * (i + 1) + t);
      const d = p.table.darts[p.table.darts.length - 1];
      row.push(d ? `${d.x.toFixed(3)},${d.y.toFixed(3)},${d.hit && d.hit.label}` : 'none');
    }
    results.push({ row, left: p.match.summary(0).left, style: p.style });
    p.dispose();
    store.clear();
  }
  check('same throws, same landing, same hit and same score in both views', results[0].row.join('|') === results[1].row.join('|') && results[0].left === results[1].left && !results[0].row.includes('none'), results.map((r) => r.row.join(' ')).join('  vs  '));
  check('and the views were really different ones', results[0].style === 0 && results[1].style === 1);
  // the throw itself: the same finger, the same landing in both views (the thrower never reads the view)
  const a = solo({ style: 0 });
  const b = solo({ style: 1 });
  const th = { x0: 410, y0: 1900, x: 400, y: 600, speed: 1900, dur: 520, mode: 'test', seed: 5, set: 1 };
  a.table.throwDart({ ...th }, 0);
  b.table.throwDart({ ...th }, 0);
  check('table.throwDart: the same flight in both views', JSON.stringify(a.table.flight) === JSON.stringify(b.table.flight) && !!a.table.flight);
  a.dispose();
  b.dispose();
  store.clear();
}

// ---- the picture: a recording context

function recorder() {
  const log = [];
  const rec = (m, a) => log.push(`${m}(${a.map((v) => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : typeof v === 'string' ? v : typeof v)).join(',')})`);
  const bad = [];
  const mk = (canvas) => {
    const t = {
      canvas, globalAlpha: 1, globalCompositeOperation: 'source-over',
      getTransform: () => ({ a: canvas.__scale || 1, b: 0, c: 0, d: canvas.__scale || 1, e: 0, f: 0 }),
      measureText: (s) => ({ width: String(s).length * 10 }),
      createLinearGradient: (...a) => (rec('lin', a), { addColorStop: (o, c) => rec('stop', [o, c]) }),
      createRadialGradient: (...a) => (rec('rad', a), { addColorStop: (o, c) => rec('stop', [o, c]) }),
      createPattern: () => ({}),
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      getImageData: (x, y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    };
    return new Proxy(t, {
      get(o, k) {
        if (k in o) return o[k];
        return (...a) => {
          for (const v of a) {
            if (typeof v === 'number' && !Number.isFinite(v)) bad.push(`${String(k)} ${v}`);
            if (typeof v === 'string' && /NaN|undefined/.test(v)) bad.push(`${String(k)} ${v}`);
          }
          rec(String(k), a.map((v) => (v && typeof v === 'object' && v.width ? `canvas${v.width}x${v.height}` : v)));
        };
      },
      set(o, k, v) {
        if (typeof v === 'string' && /NaN|undefined/.test(v)) bad.push(`set ${String(k)} ${v}`);
        o[k] = v;
        rec(`set.${String(k)}`, [typeof v === 'string' || typeof v === 'number' ? v : 'obj']);
        return true;
      },
    });
  };
  return { log, bad, mk };
}

const stubScorer = { draw() {}, drawCall() {}, dispose() {} };
const poseLog = [];
const stubArt = {
  draw(ctx, pose, style) {
    poseLog.push({ ...pose, look: style.look, set: style.set, kind: 'draw' });
  },
  shadow() {},
  dispose() {},
};

/** Draw a fixed set of frames of a view and return what the context was told, as one hash and the line count. */
function recordFrames(look, cfg, firstPerson) {
  const r = recorder();
  currentRec = r;
  const tuning = { ...TUNING, look };
  const geo = dartsGeometry(cfg, tuning);
  const view = createView({ geo, tuning, scorer: stubScorer, art: stubArt });
  if (firstPerson !== undefined) view.setFirstPerson(firstPerson);
  const cv = { width: cfg.W, height: 2 * cfg.H + cfg.G, __scale: 1, getContext() { return (this.__c ||= r.mk(this)); } };
  const ctx = cv.getContext('2d');
  const models = [
    { nowMs: 500, darts: [], flight: null, hand: { x: geo.pad.cx + 30, y: geo.pad.cy + 50, set: 1 }, aim: null, mat: 'aim', holder: { left: 2, set: 1 }, chips: { pick: 1, on: true }, canThrow: true },
    { nowMs: 900, darts: [{ x: geo.bx + 10, y: geo.by - 90, seat: 0, set: 1, seed: 7, bounce: false, off: false, i: 0 }], flight: { x0: geo.pad.cx, y0: geo.pad.cy, x: geo.bx + 5, y: geo.by - 60, t: 260, dur: 520, set: 1, seed: 4 }, hand: null, aim: null, mat: '', holder: { left: 1, set: 1 }, chips: { pick: 1, on: false }, canThrow: false },
  ];
  poseLog.length = 0;
  for (const m of models) view.draw(ctx, m);
  const hash = createHash('sha1').update(r.log.join('\n')).digest('hex');
  currentRec = null;
  const out = { hash, lines: r.log.length, bad: r.bad, poses: poseLog.slice(), view, geo };
  return out;
}

{
  // The classic view is what it was: this hash was taken from the view as it stood before the first-person
  // view was added (HEAD of 2026-12-17), over the same fixed frames.
  const BASELINE = { 0: '5a4a61d6a08f9a20778549ffc38f6e90d4ddf215', 1: '53036bd1c2421f3ba933b5cfd6e836dd045718b2', 2: '925ffaf2128cd1eaf25f26d025d324fba574f45f' };
  let allSame = true;
  const hashes = {};
  for (const look of [0, 1, 2]) {
    const a = recordFrames(look, CFG, undefined);
    const b = recordFrames(look, CFG, false);
    const c = recordFrames(look, CFG, true);
    hashes[look] = a.hash;
    if (a.hash !== b.hash) allSame = false;
    check(`view look ${look}: classic draws the same with the switch never touched or set to false`, a.hash === b.hash && a.lines === b.lines, `${a.lines} calls`);
    check(`view look ${look}: first person draws something else`, c.hash !== a.hash && c.lines > 100);
    check(`view look ${look}: no NaN or undefined in anything first person draws`, c.bad.length === 0 && a.bad.length === 0, c.bad.slice(0, 3).join('; '));
    // switching on and off again is classic again
    const r = recorder();
    currentRec = r;
    const tuning = { ...TUNING, look };
    const geo = dartsGeometry(CFG, tuning);
    const view = createView({ geo, tuning, scorer: stubScorer, art: stubArt });
    const cv = { width: 820, height: 2443, __scale: 1, getContext() { return (this.__c ||= r.mk(this)); } };
    view.setFirstPerson(true);
    view.draw(cv.getContext('2d'), { nowMs: 1, darts: [], mat: 'aim', holder: { left: 3, set: 1 }, chips: { pick: 1, on: true } });
    view.setFirstPerson(false);
    view.draw(cv.getContext('2d'), { nowMs: 1, darts: [], mat: 'aim', holder: { left: 3, set: 1 }, chips: { pick: 1, on: true } }); // bakes the classic layer
    r.log.length = 0;
    view.draw(cv.getContext('2d'), { nowMs: 1, darts: [], mat: 'aim', holder: { left: 3, set: 1 }, chips: { pick: 1, on: true } });
    const back = createHash('sha1').update(r.log.join('\n')).digest('hex');
    const fresh = recorder();
    currentRec = fresh;
    const v2 = createView({ geo, tuning, scorer: stubScorer, art: stubArt });
    const cv2 = { width: 820, height: 2443, __scale: 1, getContext() { return (this.__c ||= fresh.mk(this)); } };
    v2.draw(cv2.getContext('2d'), { nowMs: 1, darts: [], mat: 'aim', holder: { left: 3, set: 1 }, chips: { pick: 1, on: true } });
    fresh.log.length = 0;
    v2.draw(cv2.getContext('2d'), { nowMs: 1, darts: [], mat: 'aim', holder: { left: 3, set: 1 }, chips: { pick: 1, on: true } });
    const never = createHash('sha1').update(fresh.log.join('\n')).digest('hex');
    currentRec = null;
    check(`view look ${look}: first person on and off again draws exactly like a view that never had it`, back === never);
  }
  check('classic is the same in every look-by-look recording above', allSame);
  console.log(`info classic hashes ${JSON.stringify(hashes)}`);
  check('classic is call for call what it was before the first-person view existed (hash of every drawing call, baked layers included)', JSON.stringify(hashes) === JSON.stringify(BASELINE), JSON.stringify(hashes));
}

// ---- one vanishing point: floor lines, the line's ends and the flight agree with it

{
  const near = (a, b, e) => Math.abs(a - b) <= e;
  for (const look of [0, 1, 2]) {
    for (const cfg of [CFG, { W: 820, H: 1180, G: 0 }, { W: 700, H: 900, G: 40 }]) {
      const tuning = { ...TUNING, look };
      const geo = dartsGeometry(cfg, tuning);
      const view = createView({ geo, tuning, scorer: stubScorer, art: stubArt });
      const vp = view.vanishing();
      check(`vanishing point (look ${look}, G ${cfg.G}, W ${cfg.W}): at the board's centre, on the wall`, near(vp.x, geo.bx, 1e-6) && near(vp.y, geo.by, 1e-6));
      // the flight, drawn through the stub art: positions of the dart over the flight
      const r = recorder();
      const cv = { width: cfg.W, height: 2 * cfg.H + cfg.G, __scale: 1, getContext() { return (this.__c ||= r.mk(this)); } };
      view.setFirstPerson(true);
      const tg = { x: geo.bx + 40, y: geo.by - 120 };
      const x0 = geo.pad.cx + 25;
      const y0 = geo.pad.cy + 60;
      const pts = [];
      for (const t of [0, 100, 200, 300, 400, 520]) {
        poseLog.length = 0;
        view.draw(cv.getContext('2d'), { nowMs: 1, darts: [], mat: '', holder: { left: 0, set: 1 }, flight: { x0, y0, x: tg.x, y: tg.y, t, dur: 520, set: 1, seed: 3 } });
        const d = poseLog.filter((p) => p.kind === 'draw').pop();
        pts.push(d);
      }
      const first = pts[0];
      const last = pts[pts.length - 1];
      check(`flight (look ${look}, G ${cfg.G}): it lands exactly where the throw lands, the size of a dart in the board`, near(last.x, tg.x, 1e-6) && near(last.y, tg.y, 1e-6) && near(last.len, 0.42 * geo.Rd, 1e-6));
      check(`flight (look ${look}, G ${cfg.G}): it starts in the hand`, first.y > geo.pad.cy - geo.pad.half && first.len > 1.5 * last.len);
      let shrinks = true;
      let rises = true;
      for (let i = 1; i < pts.length; i++) {
        if (!(pts[i].len < pts[i - 1].len)) shrinks = false;
        if (!(pts[i].y < pts[i - 1].y)) rises = false;
      }
      check(`flight (look ${look}, G ${cfg.G}): it shrinks and climbs the picture toward the wall all the way`, shrinks && rises);
      // each point is on the straight picture line from the hand to the target, plus the arc: never further than the arc from it
      let worst = 0;
      for (const p of pts) {
        const dx = tg.x - first.x;
        const dy = tg.y - first.y;
        const u = ((p.x - first.x) * dx + (p.y - first.y) * dy) / (dx * dx + dy * dy);
        const lx = first.x + u * dx;
        const ly = first.y + u * dy;
        worst = Math.max(worst, Math.hypot(p.x - lx, p.y - ly));
      }
      check(`flight (look ${look}, G ${cfg.G}): the path is the picture's straight line plus a slight arc (${worst.toFixed(0)} px at most)`, worst < 0.22 * geo.H);
      // the dart's axis points at the vanishing point while it is in the hand
      poseLog.length = 0;
      view.draw(cv.getContext('2d'), { nowMs: 1, darts: [], mat: 'aim', holder: { left: 0, set: 1 }, hand: { x: geo.pad.cx - 120, y: geo.pad.cy + 80, set: 1 } });
      const h = poseLog.pop();
      // the tail is drawn away from the tip along `yaw`, so the tip lies toward the vanishing point
      const tailAngle = Math.atan2(h.y - vp.y, h.x - vp.x);
      let dyaw = h.yaw - tailAngle;
      while (dyaw > Math.PI) dyaw -= 2 * Math.PI;
      while (dyaw < -Math.PI) dyaw += 2 * Math.PI;
      check(`held dart (look ${look}, G ${cfg.G}): its axis points at the vanishing point`, Math.abs(dyaw) < 0.06, `${dyaw.toFixed(3)}`);
      check(`held dart (look ${look}, G ${cfg.G}): seen from behind, end on more than side on, tip above the finger`, h.pitch > 0.9 && h.y < geo.pad.cy + 80);
      view.dispose();
    }
  }
}

// ---- the floor's lines run to the vanishing point: every drawImage row of the floor takes the same centre

{
  for (const look of [0, 1, 2]) {
    const tuning = { ...TUNING, look };
    const geo = dartsGeometry(CFG, tuning);
    const r = recorder();
    currentRec = r;
    const view = createView({ geo, tuning, scorer: stubScorer, art: stubArt });
    view.setFirstPerson(true);
    const cv = { width: 820, height: 2443, __scale: 1, getContext() { return (this.__c ||= r.mk(this)); } };
    view.draw(cv.getContext('2d'), { nowMs: 1, darts: [], mat: '', holder: { left: 0, set: 1 }, chips: { pick: 1, on: false } });
    // rows are drawImage(src, sx, sy, sw, sh, 0, y, W, h) from the floor texture; the source's centre column maps to the vanishing
    // point's column: sx + sw * (vx / W) is the same for every row
    const rows = r.log.filter((l) => /^drawImage\(canvas\d+x\d+,[-\d.]+,[-\d.]+,[-\d.]+,[-\d.]+,0,/.test(l));
    let centres = new Set();
    let srcW = 0;
    for (const l of rows) {
      const a = l.slice(l.indexOf('(') + 1, -1).split(',');
      srcW = Number(a[0].match(/canvas(\d+)x/)[1]);
      const sx = Number(a[1]);
      const sw = Number(a[3]);
      centres.add(Math.round(sx + (sw * geo.cx) / geo.W));
    }
    check(`floor look ${look}: many rows, each centred on the same source column (the vanishing point's)`, rows.length > 400 && centres.size <= 2 && [...centres].every((c) => Math.abs(c - srcW / 2) <= 1), `${rows.length} rows, centres ${[...centres].join(',')} of ${srcW}`);
    currentRec = null;
    view.dispose();
  }
}

console.log(`\n${failed === 0 ? 'all ok' : `${failed} FAILED`} (${total} checks)`);
process.exit(failed ? 1 : 0);
