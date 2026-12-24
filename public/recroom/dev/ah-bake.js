// Test page for games/airhockey/scenes/bake.js and paint.js: a demo table, lit once on load with no
// animation frames. ?w= ?h= (CSS px) ?dpr= ?view=lit ?bench=1 ?glow=1 ?part=wood|dome ?tone=aces|filmic|none
import { bakeLit, bakeSupported } from '../games/airhockey/scenes/bake.js';
import {
  rng, fbmCanvas, softDisc, perforation, profileRect, roundRect, woodGrainMaps, brushedMetal, scratches,
} from '../games/airhockey/scenes/paint.js';

const q = new URLSearchParams(location.search);
const S = +(q.get('dpr') || 2);
const W = Math.round((+q.get('w') || 820) * S), H = Math.round((+q.get('h') || 1180) * S);
const tonemap = q.get('tone') || 'filmic';
const log = (s) => { document.getElementById('log').textContent += s + '\n'; };
const cv = (w, h, fill) => {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  if (fill) { g.fillStyle = fill; g.fillRect(0, 0, w, h); }
  return [c, g];
};
const grey = (v) => { const g = Math.round(v * 255); return `rgb(${g},${g},${g})`; };
const mat = (r, m, e) => `rgb(${Math.round(r * 255)},${Math.round(m * 255)},${Math.round(e * 255)})`;
/** drawImage then force G and B: a grey roughness picture becomes a material */
function roughTo(g, pic, x, y, metal) {
  const [c, k] = cv(pic.width, pic.height);
  k.drawImage(pic, 0, 0);
  k.globalCompositeOperation = 'multiply'; k.fillStyle = '#f00'; k.fillRect(0, 0, c.width, c.height);
  k.globalCompositeOperation = 'lighter'; k.fillStyle = mat(0, metal, 0); k.fillRect(0, 0, c.width, c.height);
  g.drawImage(c, x, y);
}

// ---- the table -----------------------------------------------------------------------------
const HPX = 34 * S, RAIL = 86 * S, BED = 0.16;   // the bed sits above zero so holes have a depth
const F = { x: RAIL, y: RAIL, w: W - 2 * RAIL, h: H - 2 * RAIL, r: 58 * S };
const GOAL = { w: 230 * S, x: W / 2 - 115 * S };

function paintTable() {
  const [alb, a] = cv(W, H, '#ddd');
  const [hgt, h] = cv(W, H, '#fff');
  const [mtl, m] = cv(W, H, mat(0.3, 0, 0));
  const [bmp, b] = cv(W, H, 'rgb(128,128,128)');
  const [ani, n] = cv(W, H, '#000');

  // rails: left and bottom aluminium, top and right walnut, with mitred corners
  const rails = [
    { metal: true, x: 0, y: 0, w: RAIL + F.r, h: H, poly: [[0, 0], [F.r + RAIL, F.r + RAIL], [F.r + RAIL, H - F.r - RAIL], [0, H]] },
    { metal: true, x: 0, y: H - RAIL - F.r, w: W, h: RAIL + F.r, poly: [[0, H], [F.r + RAIL, H - F.r - RAIL], [W - F.r - RAIL, H - F.r - RAIL], [W, H]] },
    { metal: false, x: 0, y: 0, w: W, h: RAIL + F.r, poly: [[0, 0], [W, 0], [W - F.r - RAIL, F.r + RAIL], [F.r + RAIL, F.r + RAIL]] },
    { metal: false, x: W - RAIL - F.r, y: 0, w: RAIL + F.r, h: H, poly: [[W, 0], [W, H], [W - F.r - RAIL, H - F.r - RAIL], [W - F.r - RAIL, F.r + RAIL]] },
  ];
  rails.forEach((r, i) => {
    const each = [a, m, b, n];
    each.forEach((c) => { c.save(); c.beginPath(); r.poly.forEach((p, k) => (k ? c.lineTo(...p) : c.moveTo(...p))); c.closePath(); c.clip(); });
    if (r.metal) {
      const br = brushedMetal(r.w, r.h, { seed: i + 3, contrast: 0.1, color: [214, 215, 217], length: 180 * S });
      a.drawImage(br, r.x, r.y);
      m.fillStyle = mat(0.4, 1, 0); m.fillRect(r.x, r.y, r.w, r.h);
      const wear = fbmCanvas(r.w / 4, r.h / 4, { seed: 9 + i, scale: 40, lo: 0, hi: 1 });
      m.globalAlpha = 0.16; m.globalCompositeOperation = 'lighter';
      const [t, tg] = cv(wear.width, wear.height); tg.drawImage(wear, 0, 0); tg.globalCompositeOperation = 'multiply'; tg.fillStyle = '#f00'; tg.fillRect(0, 0, t.width, t.height);
      m.drawImage(t, r.x, r.y, r.w, r.h);
      b.drawImage(brushedMetal(r.w, r.h, { seed: i + 3, contrast: 0.5, color: [128, 128, 128], length: 120 * S }), r.x, r.y);
      n.fillStyle = `rgb(200,${r.w > r.h ? 0 : 128},0)`; n.fillRect(r.x, r.y, r.w, r.h);
    } else {
      const wd = woodGrainMaps(r.w, r.h, { seed: i + 11, species: 'walnut', scale: S, cut: 0.75, gloss: 0.75 });
      a.drawImage(wd.color, r.x, r.y);
      roughTo(m, wd.rough, r.x, r.y, 0);
      b.drawImage(wd.bump, r.x, r.y);
    }
    each.forEach((c) => c.restore());
  });
  // mitre joints
  h.strokeStyle = grey(0.93); h.lineWidth = 0.8 * S;
  for (const [x0, y0, x1, y1] of [[0, 0, 1, 1], [W, 0, -1, 1], [0, H, 1, -1], [W, H, -1, -1]]) {
    h.beginPath(); h.moveTo(x0, y0); h.lineTo(x0 + x1 * (RAIL + 20 * S), y0 + y1 * (RAIL + 20 * S)); h.stroke();
  }
  // the rail's rounded inner edge, down to the bed
  const bev = 15 * S;
  profileRect(h, [F.x - bev, F.y - bev, F.w + 2 * bev, F.h + 2 * bev], F.r + bev, bev,
    (t) => (t >= 1 ? BED : Math.max(BED, 0.42 + 0.58 * Math.sqrt(Math.max(0, 1 - t * t)))));

  // the bed: white laminate
  const bed = (c) => { c.beginPath(); roundRect(c, F.x, F.y, F.w, F.h, F.r); };
  a.save(); bed(a); a.clip();
  a.fillStyle = '#d3d6d6'; a.fillRect(F.x, F.y, F.w, F.h);
  a.globalAlpha = 0.05; a.globalCompositeOperation = 'multiply';
  a.drawImage(fbmCanvas(F.w / 4, F.h / 4, { seed: 4, scale: 60 }), F.x, F.y, F.w, F.h);
  a.globalAlpha = 1; a.globalCompositeOperation = 'source-over';
  const cx = W / 2, cy = H / 2;
  const print = (c) => {
    c.lineWidth = 5 * S;
    c.beginPath(); c.moveTo(F.x, cy); c.lineTo(F.x + F.w, cy); c.stroke();
    c.beginPath(); c.arc(cx, cy, 96 * S, 0, 7); c.stroke();
    c.beginPath(); c.arc(cx, F.y, 150 * S, 0, Math.PI); c.stroke();
    c.beginPath(); c.arc(cx, F.y + F.h, 150 * S, Math.PI, 2 * Math.PI); c.stroke();
    c.beginPath(); c.arc(cx, cy, 13 * S, 0, 7); c.fill();
  };
  a.strokeStyle = '#b8262b'; a.fillStyle = '#b8262b';
  print(a);
  a.restore();
  m.save(); bed(m); m.clip();
  m.fillStyle = mat(0.13, 0, 0); m.fillRect(F.x, F.y, F.w, F.h);
  m.globalCompositeOperation = 'lighter';
  scratches(m, F, { seed: 5, count: 900, length: 130 * S, width: 0.6 * S, color: '#f00', alpha: 0.13 });
  const smear = fbmCanvas(F.w / 4, F.h / 4, { seed: 21, scale: 45, contrast: 2.2, hi: 0.09 });
  const [sm, sg] = cv(smear.width, smear.height); sg.drawImage(smear, 0, 0); sg.globalCompositeOperation = 'multiply'; sg.fillStyle = '#f00'; sg.fillRect(0, 0, sm.width, sm.height);
  m.drawImage(sm, F.x, F.y, F.w, F.h);
  m.restore();
  b.fillStyle = 'rgb(128,128,128)'; bed(b); b.fill();
  n.fillStyle = '#000'; bed(n); n.fill();

  // air holes: a chamfer, then the bore
  const holes = [F.x + 26 * S, F.y + 26 * S, F.w - 52 * S, F.h - 52 * S], pitch = 25 * S;
  perforation(h, holes, pitch, 1.7 * S, [31, 31, 31]);
  perforation(h, holes, pitch, 1.15 * S, '#000');
  perforation(a, holes, pitch, 1.15 * S, '#0b0b0c');

  // the goal: a slot through the top rail
  const gy = 30 * S;
  for (const [c, f] of [[h, grey(0)], [a, '#0d0d0e'], [m, mat(0.6, 0, 0)], [n, '#000'], [b, 'rgb(128,128,128)']]) {
    c.fillStyle = f; c.beginPath(); roundRect(c, GOAL.x, gy, GOAL.w, F.y - gy + 1 * S, 5 * S); c.fill();
  }

  // screws on the aluminium
  const screw = (x, y, rot) => {
    const r = 6.5 * S;
    for (let i = 0; i <= 14; i++) {   // a countersink, then a low domed head
      const t = i / 14; h.fillStyle = grey(0.96 + 0.035 * Math.sqrt(1 - (1 - t) * (1 - t)));
      h.beginPath(); h.arc(x, y, r * (1 - t * 0.9), 0, 7); h.fill();
    }
    h.strokeStyle = grey(0.93); h.lineWidth = 0.7 * S; h.beginPath(); h.arc(x, y, r, 0, 7); h.stroke();
    a.fillStyle = '#e2e2df'; a.beginPath(); a.arc(x, y, r, 0, 7); a.fill();
    m.fillStyle = mat(0.36, 1, 0); m.beginPath(); m.arc(x, y, r, 0, 7); m.fill();
    b.fillStyle = 'rgb(128,128,128)'; b.beginPath(); b.arc(x, y, r, 0, 7); b.fill();
    n.fillStyle = '#000'; n.beginPath(); n.arc(x, y, r, 0, 7); n.fill();
    for (const [c, s] of [[h, grey(0.86)], [a, '#3a3a3a']]) {
      c.save(); c.translate(x, y); c.rotate(rot); c.fillStyle = s;
      c.fillRect(-r * 0.55, -0.55 * S, r * 1.1, 1.1 * S); c.fillRect(-0.55 * S, -r * 0.55, 1.1 * S, r * 1.1);
      c.restore();
    }
  };
  const r = rng(8);
  for (let y = 120 * S; y < H - 60 * S; y += 157 * S) screw(34 * S, y, r() * 3);
  for (let x = 190 * S; x < W - 60 * S; x += 147 * S) screw(x, H - 34 * S, r() * 3);
  return { albedo: alb, heightMap: hgt, material: mtl, bump: bmp, bumpPx: 0.55 * S, aniso: ani, heightPx: HPX };
}

// ---- the room ------------------------------------------------------------------------------
function ceiling() {
  const [c, g] = cv(512, 512, '#24211f');
  const v = g.createRadialGradient(256, 256, 40, 256, 256, 360);
  v.addColorStop(0, '#5a544e'); v.addColorStop(1, '#141312');
  g.fillStyle = v; g.fillRect(0, 0, 512, 512);
  g.fillStyle = '#d8c9b4';
  for (const [x, y] of [[70, 100], [440, 90], [60, 420], [450, 430]]) { g.beginPath(); g.arc(x, y, 9, 0, 7); g.fill(); }
  return c;
}
const room = {
  eye: [W / 2, H / 2, 2900 * S],
  env: { canvas: ceiling(), rect: [-1400 * S, -1400 * S, W + 1400 * S, H + 1400 * S], z: 1500 * S },
  ambient: { color: [0.82, 0.9, 1], intensity: 0.34 },
  ao: { radius: 50 * S, strength: 1.4, bounce: 0.35 },
  tonemap,
  lights: [
    { type: 'rect', pos: [W * 0.3, H * 0.27, 640 * S], halfW: 150 * S, halfH: 45 * S, rot: -0.35, color: [1, 0.91, 0.78], intensity: 0.4, specular: 0.8 },
    { type: 'point', pos: [W * 1.7, H * 1.1, 620 * S], radius: 45 * S, color: [1, 0.8, 0.62], intensity: 0.45 },
    { type: 'tube', a: [W + 40 * S, H * 0.18, 150 * S], b: [W + 40 * S, H * 0.82, 150 * S], radius: 7 * S, color: [0.1, 0.55, 1], intensity: 0.7 },
    { type: 'point', pos: [-W * 0.5, -H * 0.05, 640 * S], radius: 70 * S, color: [1, 0.94, 0.86], intensity: 2, specular: 0.6 },
  ],
};
const goalLamp = [{ type: 'tube', a: [GOAL.x, F.y - 4 * S, 30 * S], b: [GOAL.x + GOAL.w, F.y - 4 * S, 30 * S], radius: 3 * S, refDist: 60 * S, range: 700 * S, color: [1, 0.12, 0.05], intensity: 0.7 }];

// ---- sprites -------------------------------------------------------------------------------
function paintRound(R, prof, colour, rough, extra) {
  R *= 2;   // painted at twice the size, baked with supersample: 2
  const D = 4 * Math.ceil(R / 2) + 8, k = D / 2;
  const [alb, a] = cv(D, D), [hgt, h] = cv(D, D, '#000'), [mtl, m] = cv(D, D, mat(rough, 0, 0)), [bmp, b] = cv(D, D, 'rgb(128,128,128)');
  a.fillStyle = colour; a.beginPath(); a.arc(k, k, R, 0, 7); a.fill();
  const n = Math.ceil(R * 2);
  for (let i = 0; i < n; i++) {
    const r = R + 0.6 - (R * i) / n;
    h.fillStyle = grey(prof(Math.min(1, r / R))); h.beginPath(); h.arc(k, k, r, 0, 7); h.fill();
  }
  m.globalCompositeOperation = 'lighter';
  scratches(m, [0, 0, D, D], { seed: 3, count: 160, length: 80 * S, width: 1 * S, color: '#f00', alpha: 0.25 });
  if (extra) extra(a, h, m, b, k);
  return { albedo: alb, heightMap: hgt, material: mtl, bump: bmp, bumpPx: 0.3 * S };
}
const sm = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
/** A mallet from above: a flat base with a rounded rim, a dished top and a domed knob. */
const malletProfile = (t) => {
  if (t > 0.9) return 0.36 * Math.sqrt(Math.max(0, 1 - ((t - 0.9) / 0.1) ** 2));
  if (t > 0.78) return 0.36;
  if (t > 0.42) return 0.36 - 0.1 * sm(0.78, 0.66, t);
  return 0.26 + 0.74 * Math.sqrt(Math.max(0, 1 - (t / 0.42) ** 2.6));
};
const puckProfile = (t) => (t > 0.94 ? 0.75 + 0.25 * Math.sqrt(Math.max(0, 1 - ((t - 0.94) / 0.06) ** 2)) : t > 0.66 && t < 0.71 ? 0.92 : 1);
const MR = 48 * S, PR = 32 * S;
const place = { mallet: [W * 0.62, H * 0.72], mallet2: [W * 0.4, H * 0.3], puck: [W * 0.42, H * 0.58] };
function bakeRound(maps, heightPx, at) {
  const k = maps.albedo.width / 4;
  return bakeLit({ ...room, ...maps, heightPx, alpha: true, supersample: 2, origin: [at[0] - k, at[1] - k, BED * HPX], ao: { radius: 14 * S, strength: 1 } });
}

// ---- run ------------------------------------------------------------------------------------
const flush = (c) => c && c.getContext('2d').getImageData(0, 0, 1, 1);   // wait for the GPU
function timed(name, fn) {
  const t = performance.now(), c = fn();
  flush(c);
  const ms = performance.now() - t;
  log(name + ': ' + (c ? ms.toFixed(0) + ' ms' : 'NULL (fallback)'));
  return c;
}

const out = document.getElementById('lit');
const show = (c, w) => { c.className = 'big'; c.style.width = (w || c.width / S) + 'px'; out.append(c); };
if (q.get('view') === 'lit') document.body.classList.add('lit');
log('WebGL2: ' + bakeSupported() + `  ${W} x ${H}`);

if (q.get('part') === 'wood') {
  for (const species of ['walnut', 'oak', 'maple', 'mahogany', 'teak']) {
    const w = 760 * S, h = 150 * S, wd = woodGrainMaps(w, h, { species, scale: S, seed: 5, cut: species === 'oak' ? 0.2 : 0.85, gloss: 0.7 });
    const [mm, mg] = cv(w, h); roughTo(mg, wd.rough, 0, 0, 0);
    const [hh, hg] = cv(w, h, '#000'); profileRect(hg, [0, 0, w, h], 4 * S, 8 * S, (t) => Math.sqrt(1 - (1 - t) ** 2));
    show(bakeLit({ ...room, albedo: wd.color, bump: wd.bump, bumpPx: 0.5 * S, material: mm, heightMap: hh, heightPx: 8 * S }));
  }
} else if (q.get('part') === 'dome') {
  // a shallow glossy dome and a gentle ramp: 8-bit heights raw, 8-bit with the terrace filter, 16-bit
  const n = 380 * S, HP = 40 * S;
  const f = (x, y) => Math.max(0, 1 - Math.hypot(x / n - 0.5, y / n - 0.4) ** 2 / 0.13) * 0.9 + (y > n * 0.8 ? (0.12 * x) / n : 0);
  const paint = (wide) => {
    const [c, g] = cv(n, n), im = g.createImageData(n, n);
    for (let y = 0, k = 0; y < n; y++) for (let x = 0; x < n; x++, k += 4) {
      const v = f(x, y), w = Math.round(v * 65535);
      im.data[k] = wide ? w >> 8 : Math.round(v * 255); im.data[k + 1] = wide ? w & 255 : 0; im.data[k + 3] = 255;
    }
    g.putImageData(im, 0, 0);
    return c;
  };
  const [al] = cv(n, n, '#2a5a48'), [mt] = cv(n, n, mat(0.12, 0, 0));
  const common = { ...room, albedo: al, material: mt, heightPx: HP, env: { ...room.env, rect: [-1400 * S, -1400 * S, 1800 * S, 1800 * S] } };
  show(bakeLit({ ...common, height: paint(false), smooth: 0 }));
  show(bakeLit({ ...common, height: paint(false) }));
  show(bakeLit({ ...common, height: paint(true), height16: true }));
} else {
  const t0 = performance.now();
  const maps = paintTable();
  log(`painting the maps: ${(performance.now() - t0).toFixed(0)} ms`);
  const base = timed('first bake (with shader compile)', () => bakeLit({ ...room, ...maps }));
  timed('table bake, 4 lamps', () => bakeLit({ ...room, ...maps }));
  timed('table bake again', () => bakeLit({ ...room, ...maps }));
  const mk = paintRound(MR, malletProfile, '#b3141c', 0.24);
  const pk = paintRound(PR, puckProfile, '#1d4fc0', 0.3);
  const mallet = timed(`mallet sprite ${mk.albedo.width / 2} px`, () => bakeRound(mk, 34 * S, place.mallet));
  const mallet2 = timed(`mallet sprite ${mk.albedo.width / 2} px`, () => bakeRound(mk, 34 * S, place.mallet2));
  const puck = timed(`puck sprite ${pk.albedo.width / 2} px`, () => bakeRound(pk, 8 * S, place.puck));
  const glow = timed("mode 'lights' overlay, 1 lamp", () => bakeLit({ ...room, ...maps, lights: goalLamp, mode: 'lights', over: base }));
  if (q.get('bench')) {
    const t = performance.now(); let c;
    for (let i = 0; i < 12; i++) c = bakeRound(mk, 34 * S, place.mallet);
    flush(c); log(`12 mallet sprites: ${(performance.now() - t).toFixed(0)} ms`);
  }

  const src = base || maps.albedo;
  const compose = (withGlow) => {
    const [c, g] = cv(W, H);
    g.drawImage(src, 0, 0);
    if (withGlow && glow) { g.globalCompositeOperation = 'lighter'; g.drawImage(glow, 0, 0); g.globalCompositeOperation = 'source-over'; }
    const put = (sp, at, R, far) => {
      if (!sp) return;
      const d1 = softDisc(R * 0.97, far), d2 = softDisc(R * 1.0, 3 * S);
      // away from the lamp overhead, longer with the distance to it
      const L = room.lights[0].pos, ox = ((at[0] - L[0]) / L[2]) * far * 1.1, oy = ((at[1] - L[1]) / L[2]) * far * 1.1;
      g.globalAlpha = 0.42; g.drawImage(d1, at[0] + ox - d1.width / 2, at[1] + oy - d1.height / 2);
      g.globalAlpha = 0.5; g.drawImage(d2, at[0] + ox * 0.2 - d2.width / 2, at[1] + oy * 0.2 - d2.height / 2);
      g.globalAlpha = 1; g.drawImage(sp, Math.round(at[0] - sp.width / 2), Math.round(at[1] - sp.height / 2));
    };
    put(mallet, place.mallet, MR, 13 * S); put(mallet2, place.mallet2, MR, 13 * S); put(puck, place.puck, PR, 5 * S);
    return c;
  };
  show(compose(q.get('glow') === '1'));
  if (q.get('view') !== 'lit') {
    const box = document.getElementById('maps');
    const fig = (c, name) => {
      const f = document.createElement('figure'), t = document.createElement('figcaption');
      const [s, g] = cv(236, Math.round((236 * c.height) / c.width), '#000');
      g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, s.width, s.height);
      t.textContent = name; f.append(s, t); box.append(f);
    };
    fig(maps.albedo, 'base colour'); fig(maps.heightMap, 'height'); fig(maps.material, 'material (R rough, G metal, B glow)');
    fig(maps.bump, 'bump'); if (glow) fig(glow, "mode 'lights'"); fig(compose(true), 'lit + lights overlay');
  }
}
document.title = 'done: ' + document.title;
