// Arcade scene, everything that is written in light: the dot-matrix scores under the laminate and the
// messages on smoked acrylic. Pictures are made once per text and kept in a small list; nothing is
// allocated in a frame that shows what the last one showed.

import { roundRect } from './paint.js';
import { mk, free, LED } from './arcade-table.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// 5 x 7 letters, one string of 35 cells each.
const F = {
  0: '.###.#...##..###.#.###..##...#.###.', 1: '..#...##....#....#....#....#...###.',
  2: '.###.#...#....#...#...#...#...#####', 3: '#####...#...#.....#.....##...#.###.',
  4: '...#...##..#.#.#..#.#####...#....#.', 5: '######....####.....#....##...#.###.',
  6: '..##..#...#....####.#...##...#.###.', 7: '#####....#...#...#...#....#....#...',
  8: '.###.#...##...#.###.#...##...#.###.', 9: '.###.#...##...#.####....#...#..##..',
  A: '.###.#...##...#######...##...##...#', B: '####.#...##...#####.#...##...#####.',
  E: '######....#....####.#....#....#####', G: '.###.#...##....#.####...##...#.####',
  H: '#...##...##...#######...##...##...#', I: '.###...#....#....#....#....#...###.',
  L: '#....#....#....#....#....#....#####', M: '#...###.###.#.##.#.##...##...##...#',
  N: '#...##...###..##.#.##..###...##...#', O: '.###.#...##...##...##...##...#.###.',
  P: '####.#...##...#####.#....#....#....', S: '.#####....#.....###.....#....#####.',
  T: '#####..#....#....#....#....#....#..', U: '#...##...##...##...##...##...#.###.',
  W: '#...##...##...##.#.##.#.##.#.#.#.#.', Y: '#...##...##...#.#.#...#....#....#..',
  '!': '..#....#....#....#....#.........#..', ' ': '',
};
const inDots = (s) => { for (let i = 0; i < s.length; i++) if (F[s[i]] === undefined) return false; return true; };

/** A word in LEDs: `p` px between dots, white-hot middles, a halo in `rgb`. Returns a canvas with .w .h (CSS px). */
function dotWord(str, p, col, rgb, dpr, halo = 1) {
  const pad = p * 2.2, cols = str.length * 6 - 1;
  const w = (cols - 1) * p + 2 * pad, h = 6 * p + 2 * pad;
  const cv = mk(w * dpr, h * dpr), c = cv.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  cv.w = cv.width / dpr; cv.h = cv.height / dpr;
  const each = (f) => {
    for (let i = 0; i < str.length; i++) {
      const m = F[str[i]] || '';
      for (let q = 0; q < 35; q++) if (m[q] === '#') f(pad + (i * 6 + (q % 5)) * p, pad + Math.floor(q / 5) * p);
    }
  };
  const R = p * 1.9, g = c.createRadialGradient(0, 0, p * 0.2, 0, 0, R);
  g.addColorStop(0, `rgba(${rgb},${0.34 * halo})`);
  g.addColorStop(0.4, `rgba(${rgb},${0.13 * halo})`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  c.fillStyle = g;
  c.globalCompositeOperation = 'lighter';
  each((x, y) => { c.translate(x, y); c.fillRect(-R, -R, 2 * R, 2 * R); c.translate(-x, -y); });
  c.globalCompositeOperation = 'source-over';
  const r = p * 0.4, d = c.createRadialGradient(0, 0, 0, 0, 0, r);
  d.addColorStop(0, '#ffffff'); d.addColorStop(0.35, col[0]); d.addColorStop(0.8, col[1]); d.addColorStop(1, col[1]);
  c.fillStyle = d;
  each((x, y) => { c.translate(x, y); c.beginPath(); c.arc(0, 0, r, 0, TAU); c.fill(); c.translate(-x, -y); });
  return cv;
}

function plateArt(w, h, r, dpr, dots) {
  const pad = 14, cv = mk((w + 2 * pad) * dpr, (h + 2 * pad) * dpr), c = cv.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  cv.w = cv.width / dpr; cv.h = cv.height / dpr;
  c.translate(cv.w / 2 - w / 2, cv.h / 2 - h / 2);
  const shape = (d) => { c.beginPath(); roundRect(c, d, d, w - 2 * d, h - 2 * d, Math.max(0, r - d)); };
  c.save();   // it hovers over the table on standoffs: a soft shade below it
  c.shadowColor = 'rgba(4,8,20,0.55)'; c.shadowBlur = 11 * dpr; c.shadowOffsetX = 2 * dpr; c.shadowOffsetY = 5 * dpr;
  c.fillStyle = '#000'; shape(0); c.fill();
  c.restore();
  c.globalCompositeOperation = 'destination-out'; shape(0); c.fill();
  c.globalCompositeOperation = 'source-over';
  c.fillStyle = 'rgba(11,13,18,0.9)'; shape(0); c.fill();
  c.save(); shape(0); c.clip();
  if (dots) {
    c.fillStyle = 'rgba(150,170,205,0.075)';
    const nx = Math.floor(w / dots), ny = Math.floor(h / dots);
    c.beginPath();
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const px = w / 2 + (x - (nx - 1) / 2) * dots, py = h / 2 + (y - (ny - 1) / 2) * dots;
      c.moveTo(px + dots * 0.36, py); c.arc(px, py, dots * 0.36, 0, TAU);
    }
    c.fill();
  }
  const s = c.createLinearGradient(0, 0, w * 0.35, h);   // the ceiling in the gloss
  s.addColorStop(0, 'rgba(200,222,255,0.17)'); s.addColorStop(0.42, 'rgba(200,222,255,0.05)'); s.addColorStop(0.44, 'rgba(200,222,255,0)');
  c.fillStyle = s; c.fillRect(0, 0, w, h);
  c.restore();
  // the sawn edge gathers light
  const e = c.createLinearGradient(0, 0, w * 0.2, h);
  e.addColorStop(0, 'rgba(225,238,255,0.75)'); e.addColorStop(0.5, 'rgba(170,190,225,0.25)'); e.addColorStop(1, 'rgba(190,210,240,0.45)');
  c.strokeStyle = e; c.lineWidth = 1; shape(0.5); c.stroke();
  c.strokeStyle = 'rgba(0,0,0,0.6)'; shape(1.5); c.stroke();
  return cv;
}

const HOT = { host: ['#ffcf9a', '#ff7a1e'], guest: ['#c2ecff', '#2c9dff'], white: ['#ffffff', '#dfeaff'] };

export function createLed() {
  // text pictures, oldest dropped first
  const list = [];
  let D = 0;
  function get(kind, str, a, b, extra) {
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.kind === kind && e.str === str && e.a === a && e.b === b && e.extra === extra) { e.used = ++D; return e.cv; }
    }
    return null;
  }
  function put(kind, str, a, b, extra, cv) {
    if (list.length >= 30) {
      let o = 0;
      for (let i = 1; i < list.length; i++) if (list[i].used < list[o].used) o = i;
      free(list[o].cv);
      list.splice(o, 1);
    }
    list.push({ kind, str, a, b, extra, cv, used: ++D });
    return cv;
  }
  const plateOf = (w, h, r, dpr, dots) => get('plate', '', w, h, dots) || put('plate', '', w, h, dots, plateArt(w, h, r, dpr, dots));
  const blit = (ctx, cv, x, y, k = 1) => ctx.drawImage(cv, x - (cv.w * k) / 2, y - (cv.h * k) / 2, cv.w * k, cv.h * k);

  function word(api, str, p, side, halo) {
    return get('dots', str, p, side, api.dpr) || put('dots', str, p, side, api.dpr, dotWord(str, p, HOT[side], side === 'white' ? '190,215,255' : LED[side].rgb, api.dpr, halo));
  }
  function wordIn(api, str, p, fill, glow) {
    return get('word', str, p, fill, api.dpr) || put('word', str, p, fill, api.dpr, dotWord(str, p, [tint(fill), fill], rgbPart(glow || fill), api.dpr));
  }

  // --- the scores ---
  const NUM = [];
  for (let i = 0; i < 100; i++) NUM.push(String(i));
  function score(api, x, y, rot, value, label, side, idx, since, prog, size = 1) {
    const { ctx } = api, u = api.u * size;
    ctx.translate(x, y);
    if (rot) ctx.rotate(Math.PI);
    const t = since, hot = t >= 0 && t < 1.1 ? Math.exp(-t * 3.2) : 0;
    ctx.globalCompositeOperation = 'lighter';
    // label
    ctx.globalAlpha = 0.85;
    blit(ctx, word(api, label, 1.95 * u, side, 0.5), 0, -48.5 * u);
    // digits: on a goal they blink over to white, as an LED board does (LEDs cannot bounce)
    const w = word(api, NUM[clamp(value | 0, 0, 99)], 8.2 * u, side, 1);
    const blink = t >= 0 && t < 0.85 && ((t / 0.17) | 0) % 2 === 1;
    ctx.globalAlpha = blink ? 0.12 : 1;
    blit(ctx, w, 0, -u);
    if (hot > 0.03 && !blink) {
      ctx.globalAlpha = hot;
      blit(ctx, word(api, NUM[clamp(value | 0, 0, 99)], 8.2 * u, 'white', 1), 0, -u);
    }
    // progress: one LED bar a goal
    const n = Math.max(1, api.target), W = 90 * u, gp = Math.max(1, 2.2 * u), bw = (W - gp * (n - 1)) / n, bh = Math.max(2.4, 4.6 * u), by = 43.5 * u;
    for (let i = 0; i < n; i++) {
      const bx = -W / 2 + i * (bw + gp), on = clamp(prog * n - i, 0, 1);
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#1d2127';
      ctx.fillRect(bx, by - bh / 2, bw, bh);
      if (on > 0.02) {
        ctx.globalAlpha = 0.22 * on;
        ctx.fillStyle = HOT[side][1];
        ctx.fillRect(bx - 1.2 * u, by - bh / 2 - 2 * u, bw + 2.4 * u, bh + 4 * u);
        ctx.globalAlpha = on;
        ctx.fillRect(bx, by - bh / 2, bw, bh);
        ctx.fillStyle = HOT[side][0];
        ctx.globalAlpha = 0.6 * on;
        ctx.fillRect(bx + bw * 0.12, by - bh * 0.18, bw * 0.76, bh * 0.36);
      }
    }
  }

  // --- messages ---
  function plate(api, w, h, y, alpha) {
    const { ctx, dpr, u } = api;
    ctx.globalAlpha = clamp(alpha * 2.4, 0, 1);   // the view asks for a faint tint; this is a real plate
    blit(ctx, plateOf(Math.round(w), Math.round(h), Math.min(h / 2, 13 * u), dpr, 0), 0, y);
  }

  function big(api, str, x, y, size, fill, alpha, glow) {
    const { ctx, u, dpr } = api;
    let p = size * 0.112;
    if (str === 'GOAL!') {
      p = size * 0.122;
      ctx.globalAlpha = alpha;
      blit(ctx, plateOf(Math.round(436 * u), Math.round(190 * u), 16 * u, dpr, 0), 0, y + 19 * u);
    } else if (str === 'YOU WIN' || str === 'YOU LOSE') {
      p = Math.min(size * 0.108, (540 * u) / (str.length * 6));
      ctx.globalAlpha = alpha;
      blit(ctx, plateOf(Math.round(560 * u), Math.round(292 * u), 18 * u, dpr, 0), 0, y + 66 * u);
    } else if (ctx.textAlign === 'center') {   // a countdown digit, GO!
      const n = str.length;
      alpha = Math.min(1, alpha * 1.7);
      ctx.globalAlpha = alpha;
      const s = Math.round((n * 6 + 3) * p), h = Math.round(10.5 * p);
      blit(ctx, plateOf(n === 1 ? h : s, h, n === 1 ? h * 0.24 : 16 * u, dpr, 0), x, y);
    }
    const cv = wordIn(api, str, p, fill, glow), a = ctx.textAlign;
    ctx.globalAlpha = alpha;
    blit(ctx, cv, a === 'right' ? x - cv.w / 2 + 2.2 * p : a === 'left' ? x + cv.w / 2 - 2.2 * p : x, y);
  }

  function glowText(api, str, x, y, size, fill, alpha, weight, glow) {
    const { ctx, u } = api;
    if (size >= 60 * u && inDots(str)) { big(api, str, x, y, size, fill, alpha, glow); return; }
    ctx.font = api.font(size, weight);
    y += size * 0.09;   // clear of the accent bar the view draws above a title
    ctx.lineJoin = 'round';
    ctx.strokeStyle = glow;
    ctx.globalAlpha = alpha * 0.07;
    ctx.lineWidth = size * 0.34;
    ctx.strokeText(str, x, y);
    ctx.globalAlpha = alpha * 0.13;
    ctx.lineWidth = size * 0.15;
    ctx.strokeText(str, x, y);
    ctx.fillStyle = fill;
    ctx.globalAlpha = alpha;
    ctx.fillText(str, x, y);
  }

  // Lines the view writes straight on the table get a small plate of their own.
  const BARE = { 'Get ready': 1, 'Grab your mallet': 1 };
  function plainText(api, str, x, y, size, fill, alpha, weight) {
    const { ctx, u, dpr } = api;
    ctx.font = api.font(size, weight);
    let a = alpha;
    if (BARE[str]) {
      a = Math.min(1, alpha * 1.6);
      ctx.globalAlpha = a;
      const w = Math.round(ctx.measureText(str).width + 44 * u);
      blit(ctx, plateOf(w, Math.round(46 * u), 13 * u, dpr, 0), x, y + 24 * u);
      y += 24 * u;
    } else a = Math.min(1, alpha * 1.12);
    ctx.fillStyle = fill;
    ctx.globalAlpha = a;
    ctx.fillText(str, x, y);
  }

  function clear() { for (const e of list) free(e.cv); list.length = 0; }
  return { score, plate, glowText, plainText, clear };
}

function rgbPart(s) {
  if (s[0] === '#') { const n = parseInt(s.slice(1), 16); return `${n >> 16},${(n >> 8) & 255},${n & 255}`; }
  return s.slice(s.indexOf('(') + 1, s.lastIndexOf(')'));
}
function tint(s) {
  const a = rgbPart(s).split(',').map(Number);
  return `rgb(${a.map((v) => Math.round(v + (255 - v) * 0.6)).join(',')})`;
}
