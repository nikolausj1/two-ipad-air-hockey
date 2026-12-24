// Air Hockey scene "Retro": an early-1970s table in a wood-panelled basement at night, seen from
// straight above. Walnut rails with an aluminium rebound strip, yellowed melamine with worn screen
// printing, one billiard lamp over the middle and a floor lamp beyond a corner.
// The interface is docs/rec-room/CONTRACT-airhockey-scenes.md, section 3.
//
//   retro-table.js   the lamps, the maps of the table, the quick stand-in picture
//   retro-pieces.js  puck, mallets, goal slot and their shadows
//   retro-type.js    the printed, embossed and carded words
//
// The table is built a step a frame (section 3.6) and kept for the module, so a rematch, a scene
// change and a seam-gap step that comes back cost nothing.

import { bakeLit, bakeWarm, bakeReady, bakeSupported } from './bake.js';
import { createMallets, malletStyle } from './mallet3d.js';
import { H_BED, frameOf, keyOf, mapSteps, modeCard, roomOf, paintStandIn, flatLight, mk, drop } from './retro-table.js';
import { flatPieces, pieceSteps, freePieces, lightRig, drawPuckShadow, drawMallet, drawSlot, blend } from './retro-pieces.js';
import { tapeSprite, plateSprite, numeralCard, inkSprite, display, spaced, SANS } from './retro-type.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const FADE_MS = 420;

// Finished tables, newest first: { key, near, cv, pieces }. near = the key without the seam gap.
const done = [];
function keep(e) {
  done.unshift(e);
  while (done.length > 2) { const o = done.pop(); if (!o.users) { drop(o.cv); freePieces(o.pieces); } else o.dead = true; }
}
const release = (e) => { if (e && --e.users === 0 && e.dead) { drop(e.cv); freePieces(e.pieces); } };

const TAPE_OF = {
  '#ffffff': 'black', '#ff7a45': 'orange', '#4fd1ff': 'blue', '#7CFF9A': 'green', '#ffd36b': 'green', '#ff7b7b': 'black',
};
const GLOW_TAPE = { 'rgb(255,122,69)': 'orange', 'rgb(79,209,255)': 'blue' };
const CARD_INK = { '#ff7a45': '#b5430f', '#4fd1ff': '#12617d', '#ffd36b': '#a5321f' };
const PLAYER_INK = ['#a03a12', '#0f566f']; // host rust, guest teal
const INK = '#26304f', INK_HOT = '#c23a1c', INK_DARK = '#f3dcae';

export function createSkin() {
  let P = null, key = '', cur = null; // cur: the finished table in use
  let stand = null, standOwn = false, fadeT = -1; // the picture shown until then
  let pieces = null, flats = null, rig = null;
  let lent = null; // a table whose pieces are borrowed while this one is built
  let queue = null, qi = 0, qOut = null, wait = 0, api0 = null;
  const words = new Map(); // tape, cards and printed words, by text then size and kind
  const plates = new Map();
  let wordN = 0;
  const pl = { on: false, w: 0, h: 0, x: 0, y: 0, dy: 0 }; // the last card drawn, for the text on it
  const scores = [null, null];
  let bandD = 0, bandT = -1;
  let glowH = 0, glowG = 0;

  // The 3D mallets (mallet3d.js), in this table's style; they answer false until they are ready.
  const solid = createMallets('retro');
  let solidRev = 0;
  function tablePicture(max) {
    const src = cur ? cur.cv : stand, k = Math.min(1, max / Math.max(src.width, src.height)), cv = mk(src.width * k, src.height * k);
    cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
    return { cv, own: true };
  }
  // cx, cy: where on `c`. x, y: where on the table, CSS px in the paint frame
  function drawSolid(c, slot, side, cx, cy, r, x, y, part) {
    if (!malletStyle('retro') || !(cur || stand)) return false;
    solid.setTable(key + (cur ? '|lit' : '|plain'), tablePicture);
    return solid.draw(c, slot, side, cx, cy, r, x * P.d, y * P.d, P.d, part);
  }
  const solidOn = { host: false, guest: false }; // this frame's mallet is the solid one: its body comes in malletTop

  // ---- building ----
  function dropQueue() {
    if (qOut) { if (qOut.free) qOut.free(); if (qOut.cv && !cur) drop(qOut.cv); }
    queue = null; qOut = null;
  }
  function plan() {
    const out = { maps: null, free: null, cv: null, pieces: flatPieces(P) }; // its own flat pieces, for any that is not baked
    qOut = out;
    qi = 0;
    const steps = mapSteps(P, out);
    const can = bakeSupported();
    if (can) steps.push(() => (bakeReady() ? undefined : 'wait'));
    steps.push(() => {
      let cv = can ? bakeLit({ ...roomOf(P), ...out.maps, width: P.w, height: P.h, ao: { radius: P.fw * 1.5, strength: 1.25, bounce: 0.6 } }) : null;
      if (!cv) { // no WebGL2: the painted table under flat light
        cv = mk(P.w, P.h);
        const c = cv.getContext('2d');
        c.drawImage(out.maps.albedo, 0, 0);
        flatLight(c, P);
      }
      out.cv = cv;
      out.free(); out.free = null;
    });
    if (can) steps.push(...pieceSteps(P, out.pieces));
    steps.push(() => {
      const e = { key, near: keyOf(P, true), cv: out.cv, pieces: out.pieces, users: 0, dead: false };
      keep(e);
      adopt(e);
      queue = null; qOut = null;
      fadeT = 0;
      api0.repaint();
    });
    queue = steps;
  }
  function adopt(e) {
    if (cur === e) return;
    e.users++;
    release(cur);
    release(lent); lent = null;
    cur = e;
    pieces = e.pieces;
  }
  function dropStand() { if (standOwn) drop(stand); stand = null; standOwn = false; }

  function work(now) {
    if (!queue) return;
    if (now < wait) return;
    const t = performance.now();
    do {
      const r = queue[qi]();
      if (r === 'wait') return;
      qi++;
    } while (queue && qi < queue.length && performance.now() - t < 7);
  }

  // ---- drawing helpers ----
  const enter = (c, api) => { if (P.turned) { c.translate(api.screenW, api.screenH); c.scale(-1, -1); } };
  const fx = (api, x) => (P.turned ? api.screenW - x : x);
  const fy = (api, y) => (P.turned ? api.screenH - y : y);

  function put(c, cv, x, y, a) { c.globalAlpha = a; c.drawImage(cv, x - cv.w / 2, y - cv.h / 2, cv.w, cv.h); }
  function word(str, size, kind, make) {
    let m = words.get(str);
    if (!m) {
      if (words.size > 40) { for (const o of words.values()) o.forEach(drop); words.clear(); wordN = 0; }
      words.set(str, (m = new Map()));
    }
    const k = Math.round(size * 2) * 16 + kind;
    let cv = m.get(k);
    if (!cv) { m.set(k, (cv = make())); wordN++; }
    return cv;
  }
  const KINDS = ['black', 'orange', 'blue', 'green', 'red'];
  function tape(api, str, x, y, size, col, a) {
    const kind = Math.max(0, KINDS.indexOf(col));
    const cv = word(str, size, kind, () => {
      const c = api.ctx; c.font = api.font(size, 900);
      return tapeSprite(str, size, col, api.dpr, c.measureText(str).width + size * 0.5);
    });
    put(api.ctx, cv, x, y, a);
  }
  // is a line of text at x, y lying on the card drawn just before it? (compared on the canvas: the
  // card and its text may be placed through different transforms)
  function onCard(api, x, y) {
    if (!pl.on) return false;
    const t = api.ctx.getTransform();
    const dx = Math.abs(t.a * x + t.c * y + t.e - pl.x), dy = Math.abs(t.b * x + t.d * y + t.f - pl.y), k = Math.abs(t.a);
    return dx < pl.w * k * 0.5 && dy < pl.h * k * 0.5;
  }

  // The mode card ("Classic, first to 7") lands on the mark in the circle. It is moved to the clear band
  // that printArt leaves: on the centre line, or on two iPads close to the seam's edge.
  function cardShift(api, h, y) {
    const pass = api.players === 'pass', m = modeCard(api.u, api.solo, pass);
    if (y !== 0 || Math.abs(h - m.h) > 0.01) return 0;
    if (!api.solo) return h / 2 + 4 - 34 * api.u;
    return (pass ? h / 2 + 1 : 0) - 28 * api.u;
  }

  // How far the Shrinking Rink's bands are drawn in, world px: eased as twists-view.js, drawShrink, does it.
  function trackBand(api, now) {
    const dt = bandT < 0 ? 0.016 : clamp((now - bandT) / 1000, 0, 0.1), snap = api.snap;
    const on = snap && snap.tw === 'shrinking' && snap.tx, to = on && snap.tx.in > 0 ? Math.min(snap.tx.in, api.W / 2) : 0;
    bandT = now;
    bandD = on ? bandD + (to - bandD) * (1 - Math.exp(-dt * 10)) : 0;
  }

  // The view's serve chevrons and "grab me" rings are neon, made for a dark table. The same shapes go
  // under them here, wider and in the players' printing inks (geometry: view.js, drawServeHint and drawMallet).
  function hints(api, now) {
    const c = api.ctx, u = api.u, snap = api.snap;
    if (!snap) return;
    if (snap.ph === 'countdown') {
      const recvHost = snap.sv === 'host' || snap.sv === 'guest' ? snap.sv === 'host' : snap.p[1] > api.H + api.G / 2;
      const ph = ((now / 1000) % 1.3) / 1.3, cx = api.rx + api.rw / 2, s = 30 * u, span = api.rh * (api.solo ? 0.18 : 0.3);
      const recv = recvHost === (api.role === 'host'), dir = api.solo ? (recvHost ? 1 : -1) : recv ? 1 : -1;
      const y0 = api.solo ? api.syw(api.H + api.G / 2) : api.ry + 56 * u + (recv ? 0 : span);
      c.strokeStyle = PLAYER_INK[recvHost ? 0 : 1]; c.lineCap = c.lineJoin = 'round'; c.lineWidth = Math.max(6, 14 * u);
      for (let k = 0; k < 3; k++) {
        const t = (ph + k) / 3, y = api.solo ? y0 + dir * (-span + 2 * span * t) : y0 + dir * t * span;
        c.globalAlpha = Math.min(1, Math.sin(Math.PI * t) * 1.15);
        c.beginPath(); c.moveTo(cx - s, y - dir * s * 0.55); c.lineTo(cx, y); c.lineTo(cx + s, y - dir * s * 0.55); c.stroke();
      }
    } else if (snap.ph === 'ready') {
      for (let i = 0; i < 2; i++) {
        if ((snap.rd && snap.rd[i]) || (!api.solo && (i === 1) !== (api.role === 'guest'))) continue;
        const loc = i === 1 && api.role === 'guest' ? api.localM : null;
        const x = api.sxw(loc ? loc.x : snap.m[i * 2]), y = api.syw(loc ? loc.y : snap.m[i * 2 + 1]), R = api.malletR * api.scale;
        c.strokeStyle = PLAYER_INK[i];
        for (let q = 0; q < 2; q++) {
          const t = (now / 1250 + q * 0.5) % 1, e = 1 - (1 - t) ** 3;
          c.globalAlpha = 0.95 * (1 - t * t); c.lineWidth = Math.max(3, 8 * u * (1 - t * 0.5));
          c.beginPath(); c.arc(x, y, R * (1.1 + 1.15 * e), 0, 6.2832); c.stroke();
        }
      }
    }
    // a bomb that is not armed yet is drawn half clear, which goes grey on cream: iron under it
    if (snap.ob) for (let i = 0; i < snap.ob.length; i++) {
      const o = snap.ob[i];
      if (o.k !== 'bomb' || o.a === 1) continue;
      c.globalAlpha = 0.55; c.fillStyle = '#2a2019';
      c.beginPath(); c.arc(api.sxw(o.x), api.syw(o.y), o.r * api.scale * 0.985, 0, 6.2832); c.fill();
    }
    c.globalAlpha = 1; c.lineCap = 'butt'; c.lineJoin = 'miter';
  }

  function scoreSprite(api, value, label, prog, target, u) {
    // the number and its label as a printed block, worn a little
    const w = 124 * u, h = 124 * u, d = api.dpr;
    const make = (ink) => {
      const cv = mk(w * d, h * d); cv.w = cv.width / d; cv.h = cv.height / d;
      const c = cv.getContext('2d'); c.scale(d, d); c.translate(cv.w / 2, cv.h / 2);
      display(c, String(value), 0, -1 * u, 54 * u, ink, 2.3);
      c.fillStyle = ink; c.font = `700 ${Math.max(10, 12.5 * u)}px ${SANS}`;
      spaced(c, label.toUpperCase(), 0, -46 * u, 2.2 * u);
      // wear: specks and hairlines rubbed out of the ink
      c.globalCompositeOperation = 'destination-out';
      const r = api.rng(900 + value * 7);
      for (let i = 0; i < 170; i++) { c.globalAlpha = 0.25 + r() * 0.6; const s = (0.3 + r() * r() * 1.5) * u; c.beginPath(); c.arc((r() - 0.5) * w, (r() - 0.5) * h, s, 0, 7); c.fill(); }
      c.lineWidth = 0.6 * u;
      for (let i = 0; i < 16; i++) { c.globalAlpha = 0.3 + r() * 0.5; const x = (r() - 0.5) * w, y = (r() - 0.5) * h; c.beginPath(); c.moveTo(x, y); c.lineTo(x + (r() - 0.5) * 50 * u, y + (r() - 0.5) * 50 * u); c.stroke(); }
      return cv;
    };
    return { value, label, u, d, ink: make(INK), hot: make(INK_HOT), glow: make(INK_DARK) };
  }

  // One score at x, y: the number and its label, then the pips. dark: in cream, for a dark ground.
  function printScore(c, s, x, y, rot, dark, pop, prog, tgt, u) {
    c.translate(x, y);
    if (rot) c.rotate(Math.PI);
    const hot = pop >= 0 && pop < 1.1 ? Math.exp(-pop * 3.2) : 0;
    if (!dark) c.globalCompositeOperation = 'multiply';
    const A = dark ? 0.8 : 0.86;
    // a new number is pressed on like a stamp, wet and red, and dries to navy
    const z = pop >= 0 && pop < 0.5 ? 1 + 0.42 * Math.exp(-pop * 16) : 1;
    c.save();
    c.scale(z, z);
    put(c, dark ? s.glow : s.ink, 0, 0, A * (1 - hot * 0.9));
    if (hot > 0.02) put(c, s.hot, 0, 0, A * Math.min(1, hot * 1.4));
    c.restore();
    // one pip a goal
    const n = tgt, gap = Math.min(15 * u, (104 * u) / n), r = Math.min(4.6 * u, gap * 0.34), ink = dark ? INK_DARK : INK;
    c.fillStyle = c.strokeStyle = ink; c.lineWidth = Math.max(0.9, 1.3 * u);
    const at = prog * tgt;
    for (let i = 0; i < n; i++) {
      const px = (i - (n - 1) / 2) * gap, f = clamp(at - i, 0, 1);
      c.globalAlpha = A * 0.9;
      c.beginPath(); c.arc(px, 46 * u, r, 0, 6.2832); c.stroke();
      if (f > 0.03) { c.beginPath(); c.arc(px, 46 * u, r * f, 0, 6.2832); c.fill(); }
    }
  }

  const isDark = (api) => (api.mode === 'blackout' || (api.snap && api.snap.tw === 'blackout')) && api.snap && (api.snap.ph === 'play' || api.snap.ph === 'goal');

  const filament = (now, t0) => {
    const t = (now - t0) / 1000;
    if (!(t >= 0 && t < 3)) return 0;
    return t < 0.07 ? t / 0.07 : Math.max(0, Math.exp(-(t - 0.07) * 2.3) * (1.04 - t * 0.35));
  };

  return {
    bg: '#1d0e06',
    blend: 'source-over',
    malletGlow: 0,
    puckGlow: 0,
    bokeh: false,

    resize(api) {
      api0 = api;
      const N = frameOf(api);
      N.malletR = api.malletR * api.scale * api.dpr;
      const k = keyOf(N);
      rig = lightRig(N);
      solid.use({ room: roomOf(N), bed: H_BED * N.hpx, w: N.U, hl: N.T / 2, map: [1 / N.w, 0, 1 / N.h, 0] });
      if (k === key && P) { P = N; return; }
      dropQueue(); dropStand();
      P = N; key = k; fadeT = -1;
      for (const o of words.values()) o.forEach(drop);
      words.clear(); plates.forEach(drop); plates.clear();
      scores[0] = scores[1] = null;
      if (flats) { freePieces(flats); flats = null; }
      const hit = done.find((e) => e.key === k);
      if (hit) { done.splice(done.indexOf(hit), 1); done.unshift(hit); adopt(hit); return; }
      bakeWarm();
      release(cur); release(lent); cur = lent = null;
      flats = flatPieces(P);
      pieces = flats;
      // the same table with another seam gap is the best stand-in there is
      const near = done.find((e) => e.near === keyOf(P, true));
      if (near) { stand = mk(P.w, P.h); stand.getContext('2d').drawImage(near.cv, 0, 0); standOwn = true; pieces = near.pieces; lent = near; near.users++; }
      else { stand = paintStandIn(P); standOwn = true; }
      plan();
      wait = near ? performance.now() + 350 : 0;
    },

    paintBg(api, c) {
      const cv = cur ? cur.cv : stand;
      if (!cv) return false;
      c.setTransform(1, 0, 0, 1, 0, 0);
      if (P.turned) c.setTransform(-1, 0, 0, -1, P.w, P.h);
      c.drawImage(cv, 0, 0);
      return true;
    },

    makePuck(api, r) {
      return api.makeSprite(pieces.puck.cs, (c, cx, cy) => {
        if (P.turned) { c.translate(2 * cx, 2 * cy); c.scale(-1, -1); }
        const m = pieces.puck;
        blend(c, m, m.nx > 1 ? (m.x0 + m.x1) / 2 / P.d : 0, m.nx > 1 ? (m.y0 + m.y1) / 2 / P.d : 0, 1, P.d, 1, cx - (m.nx > 1 ? (m.x0 + m.x1) / 2 / P.d : 0), cy - (m.nx > 1 ? (m.y0 + m.y1) / 2 / P.d : 0));
      });
    },
    makePuckShadow(api, r) {
      return api.makeSprite(r * 3.6, (c, cx, cy) => {
        const s = pieces.wide, h = (s.half * r * 1.05) / s.r;
        c.globalAlpha = 0.6; c.drawImage(s.cv, cx - h, cy - h, 2 * h, 2 * h);
        const t = pieces.tight, q = (t.half * r * 1.03) / t.r;
        c.drawImage(t.cv, cx - q, cy - q, 2 * q, 2 * q);
      });
    },
    makeMallet(api, side, r) {
      if (malletStyle('retro')) {
        let ok = false;
        const sp = api.makeSprite(r * 7.4, (c, cx, cy) => {
          if (P.turned) { c.translate(2 * cx, 2 * cy); c.scale(-1, -1); }
          ok = drawSolid(c, 'stamp', side, cx, cy, r, P.cx / P.d, (P.cy + (side === 'host' ? 1 : -1) * P.T * 0.3) / P.d);
        });
        if (ok) return sp;
        drop(sp);
      }
      return api.makeSprite(r * 5, (c, cx, cy) => {
        if (P.turned) { c.translate(2 * cx, 2 * cy); c.scale(-1, -1); }
        // as it stands in the middle of its own half
        const mx = P.cx / P.d, my = (P.cy + (side === 'host' ? 1 : -1) * P.T * 0.3) / P.d;
        c.translate(cx - mx, cy - my);
        drawMallet(c, pieces, rig, side, mx, my, r, 1, 1);
      });
    },

    under(api, now) {
      pl.on = false;
      trackBand(api, now);
      if (solid.rev !== solidRev) { solidRev = solid.rev; api.repaint(); } // the still copies follow the style
      work(performance.now());
      if (fadeT >= 0 && stand) {
        const t = performance.now(); // its own clock: a still page can hold `now` fixed
        if (fadeT === 0) fadeT = t;
        const k = 1 - (t - fadeT) / FADE_MS;
        if (k <= 0) { dropStand(); fadeT = -1; } else if (cur) {
          const c = api.ctx;
          c.save();
          enter(c, api);
          c.globalAlpha = clamp(k, 0, 1);
          c.drawImage(stand, 0, 0, P.w / P.d, P.h / P.d);
          c.restore();
        }
      }
      hints(api, now);
    },

    goalSlot(api, g, now) {
      const c = api.ctx, top = g.side === 'guest';
      const sp = pieces.slot[g.side];
      if (!sp) return false;
      enter(c, api);
      const glow = filament(now, api.fx.state.goalFlash[g.side]);
      if (top) glowG = glow; else glowH = glow;
      drawSlot(c, sp, P, pieces, top, fx(api, api.sxw(g.x)), g.w * api.scale, glow);
    },
    goalInside(api, g, now) {
      const c = api.ctx, x = api.sxw(g.x), y = g.top ? api.ry : api.ry + api.rh, w = g.w * api.scale;
      const glow = g.side === 'guest' ? glowG : glowH;
      if (glow > 0.01) { // the lamp's red on the boards by the mouth
        const s = (P.turned ? -1 : 1), jx = x + s * (w / 2 + api.fw * 0.6), r = api.fw * 4.2;
        c.globalAlpha = 0.36 * glow; c.drawImage(pieces.red, jx - r, y - r, 2 * r, 2 * r);
      }
      const bt = api.snap && api.snap.bt;
      if (bt) {
        const wg = bt.wg ? bt.wg[g.idx] : 0, mg = bt.mg ? bt.mg[g.idx] : 0;
        if (wg > 0 || mg > 0) {
          c.globalAlpha = 0.55 + 0.3 * Math.sin(now / 120);
          c.fillStyle = mg > 0 ? '#c2378f' : '#d99a1c';
          c.fillRect(x - w / 2, g.top ? y : y - 5 * api.u, w, 5 * api.u);
        }
      }
    },

    puckShadow(api, sx, sy, pr) {
      const c = api.ctx, A = c.globalAlpha;
      enter(c, api);
      drawPuckShadow(c, pieces, rig, fx(api, sx), fy(api, sy), pr, A);
    },
    puck(api, sx, sy, pr, k) {
      const c = api.ctx, A = c.globalAlpha;
      enter(c, api);
      blend(c, pieces.puck, fx(api, sx), fy(api, sy), k, P.d, A, 0, 0);
    },
    trail(api, m, wMax, k, rkF) {
      // a soft dark smear, the way a fast black puck looks in a photograph
      const c = api.ctx, t = api.trail, s = pieces.wide, pr = api.puckR * api.scale * api.puckK, step = pr * 0.34;
      let acc = 0;
      for (let j = 1; j < m; j++) {
        const x0 = t.x[j - 1], y0 = t.y[j - 1], dx = t.x[j] - x0, dy = t.y[j] - y0, l = Math.hypot(dx, dy) || 1;
        let q = step - acc;
        while (q <= l) {
          const f = t.f[j - 1] + (t.f[j] - t.f[j - 1]) * (q / l), e = 1 - f;
          const h = (s.half * pr * (0.55 + 0.35 * e)) / s.r;
          const x = x0 + (dx * q) / l, y = y0 + (dy * q) / l;
          c.globalAlpha = (0.09 + 0.17 * k) * e * e;
          c.drawImage(s.cv, x - h, y - h, 2 * h, 2 * h);
          if (rkF > 0.02) { c.globalAlpha = 0.3 * rkF * e; c.drawImage(pieces.red, x - h * 1.3, y - h * 1.3, 2.6 * h, 2.6 * h); }
          q += step;
        }
        acc = l - (q - step);
      }
    },
    mallet(api, side, sx, sy, R, k) {
      const c = api.ctx;
      enter(c, api);
      if ((solidOn[side] = drawSolid(c, side, side, fx(api, sx), fy(api, sy), R, fx(api, sx), fy(api, sy), 1))) return; // its shadow, kept on the table
      drawMallet(c, pieces, rig, side, fx(api, sx), fy(api, sy), R, k, 1);
    },
    // Outside the rink's clip: the solid stands over a rail where it leans or sits in a corner.
    malletTop(api, side, sx, sy, R) {
      if (!solidOn[side]) return;
      const c = api.ctx;
      enter(c, api);
      drawSolid(c, side, side, fx(api, sx), fy(api, sy), R, fx(api, sx), fy(api, sy), 2);
    },

    score(api, x, y, rot, value, label, side, idx, pop, prog) {
      const c = api.ctx, u = api.u, tgt = api.target;
      let s = scores[idx];
      if (!s || s.value !== value || s.label !== label) {
        if (s) { drop(s.ink); drop(s.hot); drop(s.glow); }
        s = scores[idx] = scoreSprite(api, value, label, prog, tgt, u);
      }
      const dark = isDark(api), reach = 90 * u;
      // Shrinking Rink: dark bands come in from both rails and pass over the scores. What a band covers is
      // printed in cream, the rest stays navy, so the ink turns with the band's edge.
      const l = Math.min(api.sxw(0), api.sxw(api.W)), r = Math.max(api.sxw(0), api.sxw(api.W)), b = bandD * api.scale;
      if (dark || b < 0.5 || (x - reach > l + b && x + reach < r - b)) { printScore(c, s, x, y, rot, dark, pop, prog, tgt, u); return; }
      const top = y - reach, h = 2 * reach;
      c.save(); c.beginPath(); c.rect(l + b, top, r - l - 2 * b, h); c.clip();
      printScore(c, s, x, y, rot, false, pop, prog, tgt, u);
      c.restore();
      c.save(); c.beginPath(); c.rect(l, top, b, h); c.rect(r - b, top, b, h); c.clip();
      // the band's yellow stripes would swallow the ink: shade them while they cross this score
      const w = Math.min(10, b), e = x < (l + r) / 2 ? l + b - w : r - b, k = clamp((58 * u - Math.abs(e + w / 2 - x)) / (16 * u), 0, 1);
      if (k > 0) { c.globalAlpha = 0.78 * k; c.fillStyle = '#0c0a08'; c.fillRect(e, y - 57 * u, w, 114 * u); }
      printScore(c, s, x, y, rot, true, pop, prog, tgt, u);
      c.restore();
    },

    plate(api, w, h, y, alpha) {
      const c = api.ctx, k = Math.round(w) * 4096 + Math.round(h);
      let cv = plates.get(k);
      if (!cv) { if (plates.size > 12) { plates.forEach(drop); plates.clear(); } plates.set(k, (cv = plateSprite(w, h, api.dpr))); }
      const dy = cardShift(api, h, y);
      put(c, cv, 0, y + dy, Math.min(1, alpha * 2.4));
      if (api.snap && api.snap.tw === 'turbo' && Math.abs(h - 46 * api.u) < 1) {
        // the turbo meter's own track is white on white here: print a dark channel for its bar
        c.globalAlpha = Math.min(1, alpha * 2.2); c.fillStyle = '#3a2417';
        c.fillRect(-76 * api.u, y + 3.5 * api.u, 152 * api.u, 9 * api.u);
      }
      pl.on = true; pl.w = w; pl.h = h; pl.dy = dy;
      const t = c.getTransform();
      pl.x = t.c * y + t.e; pl.y = t.d * y + t.f;
    },
    glowText(api, str, x, y, size, fill, alpha, weight, glow) {
      const c = api.ctx, a = Math.min(1, alpha * 1.15);
      if (size > 60 * api.u && /^\d+$/.test(str)) {
        const ink = CARD_INK[fill] || '#3a2013', al = c.textAlign;
        const cv = word(str, size, 8 + (ink === '#3a2013' ? 0 : ink === '#b5430f' ? 1 : ink === '#12617d' ? 2 : 3), () => numeralCard(str, size, ink, api.dpr));
        put(c, cv, al === 'right' ? x - size * 0.36 : al === 'left' ? x + size * 0.36 : x, y, Math.min(1, alpha * 2.4));
        return;
      }
      if (onCard(api, x, y)) { put(c, word(str, size, 12, () => inkSprite(str, size, '#3a2013', api.dpr, 700, pl.w - size * 1.2)), x, y + pl.dy + size * 0.12, a); return; }
      tape(api, str, x, y, size, GLOW_TAPE[glow] || TAPE_OF[fill] || 'black', a);
    },
    plainText(api, str, x, y, size, fill, alpha) {
      const c = api.ctx;
      if (str === '\u2013') { put(c, word(str, size, 13, () => inkSprite(str, size, '#efe2c4', api.dpr, 700)), x, y, alpha * 1.6 > 1 ? 1 : alpha * 1.6); return; }
      if (onCard(api, x, y)) { put(c, word(str, size, 14, () => inkSprite(str, size, '#4a2c18', api.dpr, 600, pl.w - size * 1.2)), x, y + pl.dy, Math.min(1, alpha * 1.25)); return; }
      tape(api, str, x, y, size, TAPE_OF[fill] || 'black', Math.min(1, alpha * 1.7));
    },

    destroy() {
      dropQueue(); dropStand(); solid.destroy();
      for (const o of words.values()) o.forEach(drop);
      words.clear(); plates.forEach(drop); plates.clear();
      for (const s of scores) if (s) { drop(s.ink); drop(s.hot); drop(s.glow); }
      release(cur); release(lent); cur = lent = null;
      if (flats) freePieces(flats);
      flats = pieces = null;
    },
  };
}
