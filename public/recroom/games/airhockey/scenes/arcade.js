// Air Hockey scene "Arcade": a current coin-op table in a dim arcade, seen from straight above.
// The table is painted as flat maps and lit once on the GPU (bake.js), a step a frame while a plain
// stand-in shows; the pieces are lit sprites whose shadows, lean and glints follow the same lamps.
// See docs/rec-room/CONTRACT-airhockey-scenes.md (the hooks) and CONTRACT-airhockey-bake.md.
//   arcade-table.js   geometry, lamps, maps, carpet, stand-in
//   arcade-pieces.js  puck, mallets, goal slots, spilled light
//   arcade-led.js     scores, messages

import { bakeWarm, bakeReady, bakeSupported } from './bake.js';
import {
  geom, mk, free, paintArt, paintWear, paintFrame, paintHeight, paintMaterial, paintHairlines, paintPlayWear, paintInk, holes, noiseFor, bakeTable,
  paintCarpet, finish, paintStandIn, ringPath, toTable, LED, room,
} from './arcade-table.js';
import { createPieces, pieceSteps, emptyPieces, flatPieces, freePieces } from './arcade-pieces.js';
import { createLed } from './arcade-led.js';
import { createMallets, malletStyle } from './mallet3d.js';

const FADE_MS = 380;
const BED = 0.16;          // the playfield's height, in rail heights (arcade-table.js)
const STROBE_MS = 180;     // half a beat: under three flashes a second, which is the safe limit for red light
const GAP_WAIT_MS = 1100;   // the seam-gap slider: light the table again once it rests

// Finished pictures outlive the view (it is rebuilt on rematches, scene changes and slider steps).
let done = null;            // { key, shape, bg, strips, pieces } or { key, flat: true }
let standIn = null;         // { key, cv, pieces }
let job = null;             // { key, steps, i, out, ... }

function dropJob() {
  if (!job) return;
  for (const c of job.tmp) free(c);
  if (job.out) { free(job.out.bg); freePieces(job.out.pieces); freeStrips(job.out.strips); }
  job = null;
}
function freeStrips(s) {
  if (s) for (const k in s) for (const p in s[k]) free(s[k][p].cv);
}
function dropDone() {
  if (done && !done.flat) { free(done.bg); freeStrips(done.strips); freePieces(done.pieces); }
  done = null;
}

// The overlays that make the rails breathe and flash: strips along the edges, one set in each colour,
// at half size. They are paint of the strip's colour with its light as the alpha (what a tube at the
// strip's height throws on a floor), not light to add: adding to a white bed only makes it whiter,
// while a lamp that takes over an exposure turns the bed its own colour.
function railStrips(g) {
  const q = 0.5, reach = 0.14 * g.w, wide = reach + g.fw, out = { host: {}, guest: {} };
  const top = g.solo ? g.ry - g.fw : 0, bottom = g.ry + g.rh + g.fw;
  const boxes = {
    l: [g.rx - g.fw, top, wide, bottom - top],
    r: [g.rx + g.w - reach, top, wide, bottom - top],
    b: [g.rx + reach, bottom - wide, g.w - 2 * reach, wide],
  };
  if (g.solo) boxes.t = [boxes.b[0], top, boxes.b[2], wide];
  const z = g.hpx * 0.75;
  for (const side of ['host', 'guest']) for (const k in boxes) {
    const [x, y, w, h] = boxes[k];
    const cv = mk(w * g.dpr * q, h * g.dpr * q), o = cv.getContext('2d');
    o.setTransform(cv.width / w, 0, 0, cv.height / h, 0, 0);
    o.translate(-x, -y);
    o.save();
    o.beginPath(); o.rect(g.rx, g.solo ? g.ry : 0, g.w, g.solo ? g.rh : g.ry + g.rh); o.clip();
    const throwLight = (x0, y0, dx, dy) => {
      const l = o.createLinearGradient(x0, y0, x0 + dx * reach, y0 + dy * reach);
      for (let i = 0; i <= 20; i++) {
        const t = i / 20, d = t * reach, v = (z * z) / (d * d + z * z);
        l.addColorStop(t, `rgba(${LED[side].rgb},${(0.95 * Math.pow(v, 0.62) * (1 - t) * (1 - t * t)).toFixed(4)})`);
      }
      o.fillStyle = l;
      o.fillRect(x, y, w, h);
    };
    if (k === 'l') throwLight(g.rx, 0, 1, 0);
    if (k === 'r') throwLight(g.rx + g.w, 0, -1, 0);
    throwLight(0, g.ry + g.rh, 0, -1);
    if (g.solo) throwLight(0, g.ry, 0, 1);
    o.restore();
    o.translate(g.cx, g.cy);
    o.scale(g.s, g.s);
    ringPath(o, g);
    o.fillStyle = LED[side].core;
    o.fill('evenodd');
    out[side][k] = { cv, x, y, w, h };
    if (k !== 'l' && k !== 'r') continue;
    // the same strip for this player's half alone; the two colours run into each other at the middle
    const hf = mk(cv.width, cv.height), p = hf.getContext('2d');
    p.drawImage(cv, 0, 0);
    if (g.solo) {
      const y0 = ((g.cy - y) / h) * hf.height, e = (0.07 * g.w * hf.height) / h * (side === 'host' ? 1 : -1), m = p.createLinearGradient(0, y0 - e, 0, y0 + e);
      m.addColorStop(0, 'rgba(0,0,0,0)'); m.addColorStop(0.5, 'rgba(0,0,0,0.5)'); m.addColorStop(1, '#000');
      p.globalCompositeOperation = 'destination-in';
      p.fillStyle = m; p.fillRect(0, 0, hf.width, hf.height);
    }
    out[side][k + 'Half'] = { cv: hf, x, y, w, h };
  }
  return out;
}

function startJob(g, delayUntil) {
  dropJob();
  const W = Math.round(g.SW * g.dpr), H = Math.round(g.SH * g.dpr), M = g.M * g.dpr;
  const out = { key: g.key, shape: g.shape, bg: null, strips: null, pieces: emptyPieces() };
  const j = { key: g.key, i: 0, out, tmp: [], delayUntil, ms: 0, log: [] };
  const map = () => { const c = mk(W, H + M); j.tmp.push(c); return c; };
  let n1, n2, alb, hgt, mtl, bmp, raw;
  const must = (v) => { if (!v) throw new Error('no bake'); return v; };
  j.steps = [
    () => { n1 = noiseFor(g, 7, 14); j.tmp.push(n1); },
    () => { n2 = noiseFor(g, 23, 25); j.tmp.push(n2); },
    () => { alb = map(); const c = alb.getContext('2d'); c.fillStyle = '#0c0b14'; c.fillRect(0, 0, W, H + M); paintArt(c, g); },
    () => { paintWear(alb.getContext('2d'), g, n2); },
    () => { paintFrame(alb.getContext('2d'), g, false); },
    () => { hgt = map(); paintHeight(hgt.getContext('2d'), g); },
    () => { mtl = map(); paintMaterial(mtl.getContext('2d'), g, n1); },
    () => { paintHairlines(mtl.getContext('2d'), g); },
    () => { paintPlayWear(mtl.getContext('2d'), g); },
    () => { bmp = map(); paintInk(bmp.getContext('2d'), mtl.getContext('2d'), g); },
    () => { holes(g, alb.getContext('2d'), 'alb'); },
    () => { holes(g, hgt.getContext('2d'), 'lip'); },
    () => { holes(g, hgt.getContext('2d'), 'bore'); },
    () => { holes(g, mtl.getContext('2d'), 'mat'); },
    'gpu',
    () => { raw = must(bakeTable(g, { albedo: alb, heightMap: hgt, material: mtl, bump: bmp })); j.tmp.push(raw); },
    () => { free(alb); free(hgt); free(mtl); free(bmp); out.strips = railStrips(g); },
    ...pieceSteps(g, out.pieces).map((f) => () => must(f())),
    () => { paintCarpet(raw.getContext('2d'), g); },
    (api) => {
      out.bg = mk(W, H);
      out.bg.getContext('2d').drawImage(raw, 0, -M);
      free(raw);
      finish(out.bg.getContext('2d'), g, api);
    },
  ];
  job = j;
}

// The room for the 3D mallets: the table's own, with the light bar as wide as its diffuser looks from below.
function solidRoom(g) {
  const r = room(g), d = g.dpr;
  for (const l of r.lights) if (l.type === 'rect') l.halfW *= 1.9;
  return { room: r, bed: BED * g.hpx * d, w: g.w * d, hl: g.hl * d, map: [1 / (g.SW * d), 0, 1 / (g.SH * d), -g.M / g.SH] };
}

export function createSkin() {
  let g = null;          // this layout
  let cur = null;        // what is on screen: done or standIn
  let fade = null;       // the picture being faded out
  let fadeT = 0;
  let asked = false;     // repaint() asked for: the finished picture is the background from the next frame
  const led = createLed();
  let pieces = null;
  const kicks = [0, 1, 2, 3, 4, 5].map(() => ({ t: -1e9, x: 0, y: 0, ang: 0, side: 'host', p: 0 }));
  let kickN = 0;
  let timer = 0;
  // The 3D mallets (mallet3d.js), in this table's style; they answer false until they are ready.
  const solid = createMallets('arcade');
  let solidRev = 0;
  function tablePicture(max) {
    const src = cur.bg || cur.cv, k = Math.min(1, max / Math.max(src.width, src.height)), cv = mk(src.width * k, src.height * k), c = cv.getContext('2d');
    c.drawImage(src, 0, 0, cv.width, cv.height);
    if (cur.strips) {   // the rails' light, at its resting level
      c.setTransform(cv.width / g.SW, 0, 0, cv.height / g.SH, 0, 0);
      for (const side of ['host', 'guest']) if (g.solo || side === g.role) half(c, cur.strips[side], side, 0.42);
    }
    return { cv, own: true };
  }
  function drawSolid(ctx, slot, side, cx, cy, r, sx, sy, part) {
    if (!malletStyle('arcade') || !usable()) return false;
    solid.setTable(g.key + (cur === done ? '|lit' : '|plain'), tablePicture);
    return solid.draw(ctx, slot, side, cx, cy, r, sx * g.dpr, (sy + g.M) * g.dpr, g.dpr, part);
  }
  const solidOn = { host: false, guest: false };   // this frame's mallet is the solid one: its body comes in malletTop

  const usable = () => cur && cur.pieces;

  // The build runs off its own clock, not the frames: while a menu is open, or before the first
  // touch, frames may be few, and the stand-in must not linger.
  function pump(api) {
    clearTimeout(timer);
    const set = performance.now();
    timer = setTimeout(() => {
      // small steps share a turn; where the browser holds timers back (a hidden page) a turn does more
      const t0 = performance.now(), room = t0 - set > 200 ? 300 : 7;
      while (g && job && job.key === g.key) {
        const i = job.i;
        step(api, performance.now());
        if (!job || job.i === i || performance.now() - t0 > room) break;
      }
      if (g && job && job.key === g.key) pump(api);
    }, 12);
  }
  function step(api, now) {
    if (!job || job.key !== g.key || now < job.delayUntil) return;
    const s = job.steps[job.i];
    if (s === 'gpu') { if (bakeReady()) job.i++; else if (!bakeSupported()) fail(api); return; }
    const t = performance.now();
    try { s(api); } catch (e) { fail(api, e); return; }
    const ms = performance.now() - t;
    job.ms += ms;
    job.log.push(Math.round(ms));
    if (++job.i < job.steps.length) return;
    const j = job;
    for (const c of j.tmp) free(c);
    job = null;
    const old = cur === done;      // a new seam gap: the old picture is freed here, so nothing may draw from it again
    fade = old ? null : cur;
    fadeT = performance.now();     // from now, drawn or not: with few frames the stand-in is simply gone
    dropDone();
    done = j.out;
    if (old) cur = done;
    done.log = j.log;
    done.ms = j.ms;
    asked = true;
    api.repaint();
  }
  function fail(api, e) {
    if (e && e.message !== 'no bake' && typeof console !== 'undefined') console.warn('arcade scene:', e.stack || e.message);
    const key = g.key;
    dropJob();
    dropDone();
    done = { key, flat: true };
    if (!standIn || standIn.key !== key) makeStandIn();
    if (cur !== standIn) { cur = standIn; fade = null; api.repaint(); }
  }
  function makeStandIn() {
    if (standIn) { free(standIn.cv); freePieces(standIn.pieces); }
    standIn = { key: g.key, cv: paintStandIn(g), pieces: flatPieces(g) };
  }

  return {
    bg: '#07070d',
    blend: 'source-over',
    bokeh: false,
    malletGlow: 0,
    puckGlow: 0,
    get info() { return { cur, done, job }; },

    init() { pieces = createPieces(); },

    resize(api) {
      g = geom(api);
      pieces.use(g);
      solid.use(solidRoom(g));
      led.clear();
      fade = null;
      asked = false;
      if (done && !done.flat && done.key === g.key) { cur = done; return; }
      if (done && done.flat && done.key === g.key) {
        if (!standIn || standIn.key !== g.key) makeStandIn();
        cur = standIn;
        return;
      }
      bakeWarm();
      const near = done && !done.flat && done.shape === g.shape;   // only the seam gap moved
      if (near) cur = done;
      else {
        if (!standIn || standIn.key !== g.key) makeStandIn();
        cur = standIn;
      }
      if (!job || job.key !== g.key) startJob(g, near ? performance.now() + GAP_WAIT_MS : 0);
      pump(api);
    },

    paintBg(api, c) {
      if (asked) { asked = false; cur = done; }
      c.save();
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.drawImage(cur.bg || cur.cv, 0, 0);
      c.restore();
    },

    makePuck(api, r) { if (asked) cur = done; return pieces.puckStamp(api, cur.pieces, r); },
    makePuckShadow(api, r) { return pieces.shadowStamp(api, r); },
    makeMallet(api, side, r) {
      if (asked) cur = done;
      if (malletStyle('arcade')) {
        let ok = false;
        const sp = api.makeSprite(r * 7.4, (c, cx, cy) => { ok = drawSolid(c, 'stamp', side, cx, cy, r, g.cx, g.cy); });
        if (ok) return sp;
        free(sp);
      }
      return pieces.malletStamp(api, cur.pieces, side, r);
    },

    destroy() { clearTimeout(timer); led.clear(); solid.destroy(); fade = null; cur = null; },

    under(api, now, snap) {
      const { ctx, fx } = api;
      if (solid.rev !== solidRev) { solidRev = solid.rev; api.repaint(); }   // the still copies follow the style
      if (fade) {
        const t = (performance.now() - fadeT) / FADE_MS;
        if (fadeT && t >= 1) { fade = null; fadeT = 0; if (standIn && cur === done) { free(standIn.cv); freePieces(standIn.pieces); standIn = null; } }
        else if (fadeT && fade.cv && fade.cv.width) {
          ctx.globalAlpha = 1 - t;
          ctx.drawImage(fade.cv, 0, 0, api.screenW, api.screenH);
          ctx.globalAlpha = 1;
        }
      }
      const st = cur.strips;
      if (st) {
        // breathing, each half at its own pace
        for (let q = 0; q < 2; q++) {
          const side = q ? 'guest' : 'host';
          if (!g.solo && side !== g.role) continue;
          const lv = 0.42 + 0.1 * Math.sin(now / 1500 + q * 2.1) + 0.02 * Math.sin(now / 370 + q);
          half(ctx, st[side], side, lv);
        }
        for (let q = 0; q < 2; q++) {   // a goal: every rail in the scorer's colour
          const side = q ? 'guest' : 'host', t = (now - fx.state.goalFlash[q ? 'host' : 'guest']) / 1000;
          if (!(t >= 0 && t < 1.5)) continue;
          const a = Math.min(1, 1.3 * Math.pow(1 - t / 1.5, 1.2)) * (0.66 + 0.34 * Math.cos(t * 17));
          for (const k in st[side]) if (k.length === 1) blit(ctx, st[side][k], a);
        }
      }
      for (let i = 0; i < kicks.length; i++) {
        const k = kicks[i], t = (now - k.t) / 300;
        if (t < 0 || t >= 1) continue;
        pieces.glow(ctx, k.side === 'host' ? 'spillHost' : 'spillGuest', k.x, k.y, k.ang, g.w * 0.34, g.w * 0.13, k.p * (1 - t) * (1 - t));
      }
      this.hints(api, now, snap);
    },

    // Hints the view draws in pale light get a ground to stand on: this table is white.
    hints(api, now, snap) {
      const { ctx, u } = api;
      if (snap.ph === 'countdown') {   // the serve chevrons (view.js, drawServeHint): the same shapes, wider and dark
        const recvHost = snap.sv === 'host' || snap.sv === 'guest' ? snap.sv === 'host' : snap.p[1] > api.H + api.G / 2;
        const ph = ((now / 1000) % 1.3) / 1.3, cx = g.cx, s = 30 * u, span = api.rh * (g.solo ? 0.18 : 0.3);
        const recv = recvHost === (g.role === 'host');
        const dir = g.solo ? (recvHost ? 1 : -1) : recv ? 1 : -1, y0 = g.solo ? api.syw(api.H + api.G / 2) : api.ry + 56 * u + (recv ? 0 : span);
        ctx.strokeStyle = recvHost ? '#a03208' : '#0b3f94';
        ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(5, 12 * u);
        for (let k = 0; k < 3; k++) {
          const t = (ph + k) / 3, y = g.solo ? y0 + dir * (-span + 2 * span * t) : y0 + dir * t * span;
          ctx.globalAlpha = Math.sin(Math.PI * t) * 0.8;
          ctx.beginPath(); ctx.moveTo(cx - s, y - dir * s * 0.55); ctx.lineTo(cx, y); ctx.lineTo(cx + s, y - dir * s * 0.55); ctx.stroke();
        }
      } else if (snap.ph === 'ready') {   // "grab me": rings of the player's ink under a mallet nobody holds yet
        for (let i = 0; i < 2; i++) {
          if (snap.rd && snap.rd[i]) continue;
          if (!g.solo && (i === 1) !== (g.role === 'guest')) continue;
          const loc = i === 1 && g.role === 'guest' ? api.localM : null;
          const x = loc ? loc.x : snap.m[i * 2], y = loc ? loc.y : snap.m[i * 2 + 1], R = api.malletR * api.scale;
          for (let q = 0; q < 2; q++) {
            const t = (now / 1250 + q * 0.5) % 1, e = 1 - Math.pow(1 - t, 3);
            ctx.globalAlpha = 0.85 * (1 - t);
            ctx.strokeStyle = i ? '#1557c4' : '#d8470c';
            ctx.lineWidth = Math.max(2.5, 6 * u * (1 - t * 0.5));
            ctx.beginPath(); ctx.arc(api.sxw(x), api.syw(y), R * (1.1 + 1.15 * e), 0, 6.2832); ctx.stroke();
          }
        }
      }
    },

    goalSlot(api, G, now) {
      const f = now - api.fx.state.goalFlash[G.side], on = f >= 0 && f < 1100 && ((f / STROBE_MS) | 0) % 2 === 0;
      const lv = on ? 1 : f >= 0 && f < 1100 ? 0 : 0.1 + 0.08 * Math.sin(now / 900 + G.idx);
      pieces.slot(api.ctx, cur.pieces, G.side, api.sxw(G.x), G.top ? api.ry : api.ry + api.rh, G.w * api.scale, G.top, api.u, lv);
    },

    goalInside(api, G, now) {
      const { ctx } = api, x = api.sxw(G.x), y = G.top ? api.ry : api.ry + api.rh, w = G.w * api.scale, ang = G.top ? 0 : Math.PI;
      const f = now - api.fx.state.goalFlash[G.side], hit = f >= 0 && f < 1100;
      const on = hit && ((f / STROBE_MS) | 0) % 2 === 0;
      pieces.glow(ctx, 'spillRed', x, y, ang, w * 1.5, g.fw * 2.6, 0.34);
      if (on) pieces.glow(ctx, 'spillRed', x, y, ang, w * 2.5, w * 0.95, 0.95 * (1 - f / 1400));
      // Battle: a widened goal pulses gold, a magnet's target magenta
      const bt = api.snap && api.snap.bt;
      if (bt) {
        const wg = bt.wg ? bt.wg[G.idx] : 0, mg = bt.mg ? bt.mg[G.idx] : 0;
        if (wg > 0) pieces.glow(ctx, 'spillGold', x, y, ang, w * 1.5, g.fw * 4.5, Math.min(1, wg / 0.3) * (0.65 + 0.35 * Math.sin(now / 150)));
        if (mg > 0) pieces.glow(ctx, 'spillMagenta', x, y, ang, w * 1.5, g.fw * 4.5, Math.min(1, mg / 0.2) * (0.65 + 0.35 * Math.sin(now / 80)));
      }
    },

    puckShadow(api, sx, sy, pr) {
      pieces.puckShadow(api.ctx, sx, sy, pr, (sx - g.cx) * g.s, (sy - g.cy) * g.s);
    },
    puck(api, sx, sy, pr, k) {
      pieces.puck(api.ctx, cur.pieces.puck, sx, sy, pr, k, (sx - g.cx) * g.s, (sy - g.cy) * g.s);
    },
    mallet(api, side, sx, sy, R, k) {
      solidOn[side] = false;
      if (!usable()) return false;
      if ((solidOn[side] = drawSolid(api.ctx, side, side, sx, sy, R, sx, sy, 1))) return;   // its shadow, kept on the table
      pieces.mallet(api.ctx, cur.pieces, side, sx, sy, R, k, (sx - g.cx) * g.s, (sy - g.cy) * g.s);
    },
    // Outside the rink's clip: the solid stands over a rail where it leans or sits in a corner.
    malletTop(api, side, sx, sy, R) {
      if (solidOn[side]) drawSolid(api.ctx, side, side, sx, sy, R, sx, sy, 2);
    },
    trail(api, m, wMax, k, rkF) {
      pieces.trail(api.ctx, api.trail, m, k, rkF, api.puckR * api.scale * api.puckK);
    },

    score(api, x, y, rot, value, label, side, idx, pop, prog) {
      const s = g.spots[x > g.cx ? 1 : 0];   // where geom put that window, and its size
      led.score(api, s.x, y, rot, value, label, side, idx, pop, prog, s.k);
    },
    glowText(api, str, x, y, size, fill, alpha, weight, glow) { led.glowText(api, str, x, y, size, fill, alpha, weight, glow); },
    plainText(api, str, x, y, size, fill, alpha, weight) { led.plainText(api, str, x, y, size, fill, alpha, weight); },
    plate(api, w, h, y, alpha) { led.plate(api, w, h, y, alpha); },

    onEvent(api, e, snap, now) {
      if (e.k !== 'wall' || !(e.x >= 0)) return;
      const tx = e.x / api.W, ty = e.y;
      const toSide = Math.min(e.x, api.W - e.x), toEnd = Math.min(ty, api.bottom - ty);
      const k = kicks[(kickN = (kickN + 1) % kicks.length)];
      k.t = now;
      k.side = ty > api.bottom / 2 ? 'host' : 'guest';
      k.p = Math.min(1, 0.45 + (e.s || e.v || 0.5) * 0.6);
      const sx = api.sxw(e.x), sy = api.syw(e.y);
      if (toSide <= toEnd) {
        const left = (tx < 0.5) === (g.s > 0);
        k.x = left ? g.rx : g.rx + g.w; k.y = sy; k.ang = left ? -Math.PI / 2 : Math.PI / 2;
      } else {
        const top = g.solo && sy < g.cy;
        k.x = sx; k.y = top ? g.ry : g.ry + g.rh; k.ang = top ? 0 : Math.PI;
      }
    },
  };

  function blit(ctx, s, a) {
    if (a <= 0.01) return;
    ctx.globalAlpha = Math.min(1, a);
    ctx.drawImage(s.cv, s.x, s.y, s.w, s.h);
  }
  // One player's half of the side strips, and that player's end.
  function half(ctx, st, side, a) {
    if (a <= 0.01) return;
    ctx.globalAlpha = a;
    const e = !g.solo || side === 'host' ? st.b : st.t;
    blit(ctx, st.lHalf, a); blit(ctx, st.rHalf, a); blit(ctx, e, a);
  }
}
