// Foosball, the view: the numbers let into the cabinet's ends, and the word that comes up when a goal goes in,
// painted on a canvas when they change. (Retro keeps its score on beads: view.js.) Red is the host, blue the guest.
//
//   paintNumbers(look, ctx, w, h, { a, b, aRed })     the left half: the reader's own goals, the right: the others'
//   paintGoal(look, ctx, w, h, { red, own })          "Goal!", and whose

// 5 x 7 dots
const FONT = { 0: '01110 10001 10001 10001 10001 10001 01110', 1: '00100 01100 00100 00100 00100 00100 01110', 2: '01110 10001 00001 00110 01000 10000 11111', 3: '11110 00001 00001 01110 00001 00001 11110',
  4: '00010 00110 01010 10010 11111 00010 00010', 5: '11111 10000 11110 00001 00001 10001 01110', 6: '00110 01000 10000 11110 10001 10001 01110', 7: '11111 00001 00010 00100 01000 01000 01000',
  8: '01110 10001 10001 01110 10001 10001 01110', 9: '01110 10001 10001 01111 00001 00010 01100', G: '01110 10001 10000 10111 10001 10001 01110', O: '01110 10001 10001 10001 10001 10001 01110', A: '01110 10001 10001 11111 10001 10001 10001',
  L: '10000 10000 10000 10000 10000 10000 11111', '!': '00100 00100 00100 00100 00100 00000 00100', R: '11110 10001 10001 11110 10100 10010 10001', E: '11111 10000 10000 11110 10000 10000 11111', D: '11110 10001 10001 10001 10001 10001 11110',
  B: '11110 10001 10001 11110 10001 10001 11110', U: '10001 10001 10001 10001 10001 10001 01110', S: '01111 10000 10000 01110 00001 00001 11110', C: '01110 10001 10000 10000 10000 10001 01110', W: '10001 10001 10001 10101 10101 10101 01010', N: '10001 11001 10101 10011 10001 10001 10001', ' ': '00000 00000 00000 00000 00000 00000 00000' };
const RED = [255, 46, 20], BLU = [40, 130, 255], AMB = [255, 190, 90];

/** A field of lamps N by M: put(text, middle column, top row, how large, colour), then paint(). */
function leds(c, x0, y0, s, N, M, off) {
  const on = new Map();
  return {
    put(t, cx, y, k, col) {
      const w = t.length * 6 * k - k; let x = Math.round(cx - w / 2);
      for (const ch of t) { (FONT[ch] || FONT[' ']).split(' ').forEach((row, j) => [...row].forEach((q, i) => { if (q === '1') for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) on.set((y + j * k + b) * 1000 + x + i * k + a, col); })); x += 6 * k; }
    },
    paint() {
      for (let y = 0; y < M; y++) for (let x = 0; x < N; x++) {
        const k = on.get(y * 1000 + x), cx = x0 + (x + 0.5) * s, cy = y0 + (y + 0.5) * s;
        c.fillStyle = k ? `rgba(${k},0.26)` : off; c.beginPath(); c.arc(cx, cy, s * (k ? 0.95 : 0.28), 0, 7); c.fill();
      }
      for (const [q, k] of on) { const x = q % 1000, y = Math.floor(q / 1000); if (x < 0 || x >= N || y < 0 || y >= M) continue; const cx = x0 + (x + 0.5) * s, cy = y0 + (y + 0.5) * s;
        c.fillStyle = `rgb(${k})`; c.beginPath(); c.arc(cx, cy, s * 0.43, 0, 7); c.fill(); c.fillStyle = 'rgba(255,240,220,0.55)'; c.beginPath(); c.arc(cx, cy, s * 0.18, 0, 7); c.fill(); }
    },
  };
}

function neonText(c, t, x, y, px, [k, core], max) {
  c.globalCompositeOperation = 'lighter'; c.lineCap = 'round'; c.lineJoin = 'round'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = `500 ${Math.round(px)}px "Avenir Next", Avenir, Futura, "Helvetica Neue", Arial, sans-serif`;
  for (const [lw, al, bl] of [[0.07, 0.34, 0.18], [0.07, 0.40, 0.07]]) { c.shadowColor = `rgba(${k},1)`; c.shadowBlur = px * bl; c.strokeStyle = `rgba(${k},${al})`; c.lineWidth = px * lw; c.strokeText(t, x, y, max); }
  c.shadowBlur = 0; c.strokeStyle = `rgba(${k},0.95)`; c.lineWidth = px * 0.042; c.strokeText(t, x, y, max);
  c.strokeStyle = `rgba(${core},0.9)`; c.lineWidth = px * 0.015; c.strokeText(t, x, y, max);
  c.globalCompositeOperation = 'source-over';
}
const NRED = ['255,34,80', '255,190,205'], NBLU = ['30,120,255', '190,230,255'];

export function paintNumbers(look, c, w, h, { a, b, aRed }) {
  c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'source-over'; c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
  [[a, aRed], [b, !aRed]].forEach(([v, red], i) => {
    const x = (w / 2) * i, W = w / 2;
    if (look === 2) { neonText(c, String(v), x + W / 2, h * 0.53, h * 0.86, red ? NRED : NBLU, W * 0.8); return; }
    const N = 21, s = W / N, M = Math.floor(h / s), g = leds(c, x, (h - M * s) / 2, s, N, M, '#101214');
    g.put(String(v), N / 2 + 0.01, Math.floor((M - 7) / 2), 1, red ? RED : BLU); g.paint();
  });
}

export function paintGoal(look, c, w, h, { red, own }) {
  c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'source-over'; c.clearRect(0, 0, w, h);
  const word = own ? 'OWN GOAL' : 'GOAL!', who = red ? 'RED SCORES' : 'BLUE SCORES', m = h * 0.03;
  const box = (x, y, W, H, r) => { c.beginPath(); c.roundRect(x, y, W, H, r); };
  if (look === 0) {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#8d9199'); g.addColorStop(0.5, '#3c3f45'); g.addColorStop(1, '#74787f');
    c.fillStyle = g; box(m, m, w - 2 * m, h - 2 * m, h * 0.07); c.fill(); c.fillStyle = '#050607'; box(m * 2, m * 2, w - 4 * m, h - 4 * m, h * 0.05); c.fill();
    const N = 104, s = (w - 5 * m) / N, M = Math.floor((h - 5 * m) / s), q = leds(c, m * 2.5, (h - M * s) / 2, s, N, M, '#101214'), col = red ? RED : BLU, k = own ? 2 : 3;
    q.put(word, N / 2 + 0.01, own ? 5 : 3, k, col); q.put(who, N / 2 + 0.01, M - 10, 1, AMB); q.paint();
  } else if (look === 1) {
    c.fillStyle = '#2a1509'; box(m, m, w - 2 * m, h - 2 * m, h * 0.05); c.fill();
    const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#e9dbb2'); g.addColorStop(0.5, '#ddcb9c'); g.addColorStop(1, '#cfbb89'); c.fillStyle = g; c.fillRect(m * 2.4, m * 2.4, w - 4.8 * m, h - 4.8 * m);
    const col = red ? '#a5321f' : '#2c4a78'; c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.fillStyle = col;
    c.font = `800 ${h * 0.52}px Futura, "Avenir Next", Arial, sans-serif`; c.fillText(own ? 'Own goal' : 'Goal!', w / 2, h * 0.56, w * 0.86);
    [col, '#d99a34', '#6a3a20'].forEach((q, i) => { c.fillStyle = q; c.fillRect(w * 0.10 + i * 14, h * (0.635 + i * 0.035), w * 0.80 - i * 28, h * 0.024); });
    c.fillStyle = '#3a2212'; c.font = `700 ${h * 0.13}px Futura, "Avenir Next", Arial, sans-serif`; if ('letterSpacing' in c) c.letterSpacing = '4px'; c.fillText(who, w / 2, h * 0.875, w * 0.8); if ('letterSpacing' in c) c.letterSpacing = '0px';
  } else {
    const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2); g.addColorStop(0, 'rgba(4,2,14,0.95)'); g.addColorStop(0.7, 'rgba(4,2,14,0.72)'); g.addColorStop(1, 'rgba(4,2,14,0)');
    c.save(); c.translate(0, h / 2); c.scale(1, h / w); c.translate(0, -h / 2 * (w / h)); c.translate(0, (w - w) / 2); c.fillStyle = g; c.restore();
    c.save(); c.translate(w / 2, h / 2); c.scale(1, h / w); c.translate(-w / 2, -h / 2); c.fillStyle = g; c.fillRect(0, h / 2 - w / 2, w, w); c.restore();
    neonText(c, own ? 'Own goal' : 'Goal!', w / 2, h * 0.42, h * 0.56, red ? NRED : NBLU, w * 0.84); neonText(c, who, w / 2, h * 0.80, h * 0.13, ['190,120,255', '235,215,255'], w * 0.7);
  }
}

/** The digits on the scorer's beads: a strip of 1 to 10. */
export function paintBeadNumbers(c, w, h) {
  c.fillStyle = '#000'; c.fillRect(0, 0, w, h); c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `700 ${h * 0.92}px Futura, "Avenir Next", Arial, sans-serif`;
  for (let i = 0; i < 10; i++) c.fillText(String(i + 1), (w / 10) * (i + 0.5), h * 0.54, (w / 10) * 0.86);
}
