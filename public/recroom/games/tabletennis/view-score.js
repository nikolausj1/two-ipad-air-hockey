// Ping Pong, the view: the numbers on the score boards, painted on a canvas when the score or the server
// changes. The reader's own points are on the left. Red is the host, blue the guest, everywhere.
//
//   paintScore(look, ctx, w, h, { a, b, aRed, serveA, k })   k 0..1: how far a changed number has turned over

const SANS = '"Avenir Next Condensed", "Avenir Next", Futura, "Helvetica Neue", Arial, sans-serif';

// 5 x 7 dots
const FONT = ['01110 10001 10001 10001 10001 10001 01110', '00100 01100 00100 00100 00100 00100 01110', '01110 10001 00001 00110 01000 10000 11111', '11110 00001 00001 01110 00001 00001 11110',
  '00010 00110 01010 10010 11111 00010 00010', '11111 10000 11110 00001 00001 10001 01110', '00110 01000 10000 11110 10001 10001 01110', '11111 00001 00010 00100 01000 01000 01000',
  '01110 10001 10001 01110 10001 10001 01110', '01110 10001 10001 01111 00001 00010 01100'].map((s) => s.split(' '));

function led(c, w, h, o) {
  const N = 48, M = 24, s = w / N;
  c.fillStyle = '#050607'; c.fillRect(0, 0, w, h);
  const on = Array.from({ length: M }, () => new Array(N).fill(null));
  const put = (x, y, k) => { if (x >= 0 && x < N && y >= 0 && y < M) on[y][x] = k; };
  const num = (v, cx, k) => {
    const t = String(v), two = t.length > 1, sx = two ? 2 : 3, sy = 2, gw = 5 * sx, tw = t.length * gw + (t.length - 1);
    if (two) cx += cx < 24 ? -1 : 1; // clear of the colon
    [...t].forEach((ch, i) => FONT[+ch].forEach((row, y) => [...row].forEach((q, x) => {
      if (q === '1') for (let a = 0; a < sx; a++) for (let b = 0; b < sy; b++) put(Math.round(cx - tw / 2) + i * (gw + 1) + x * sx + a, 3 + y * sy + b, k);
    })));
  };
  const RED = [255, 46, 20], BLU = [40, 130, 255], A = o.aRed ? RED : BLU, B = o.aRed ? BLU : RED;
  num(o.a, 12, A); num(o.b, 36, B);
  for (const y of [8, 9, 14, 15]) for (const x of [23, 24]) put(x, y, [255, 190, 90]);
  const sx = o.serveA ? 12 : 36;
  for (let i = -4; i < 4; i++) { put(sx + i, 20, [255, 190, 90]); put(sx + i, 21, [255, 190, 90]); }
  for (let y = 0; y < M; y++) for (let x = 0; x < N; x++) {
    const k = on[y][x], cx = (x + 0.5) * s, cy = (y + 0.5) * s;
    if (!k) { c.fillStyle = '#121417'; c.beginPath(); c.arc(cx, cy, s * 0.3, 0, 7); c.fill(); continue; }
    c.fillStyle = `rgba(${k},0.30)`; c.beginPath(); c.arc(cx, cy, s * 0.82, 0, 7); c.fill();
  }
  for (let y = 0; y < M; y++) for (let x = 0; x < N; x++) {
    const k = on[y][x], cx = (x + 0.5) * s, cy = (y + 0.5) * s;
    if (!k) continue;
    c.fillStyle = `rgb(${k})`; c.beginPath(); c.arc(cx, cy, s * 0.42, 0, 7); c.fill();
    c.fillStyle = 'rgba(255,240,220,0.55)'; c.beginPath(); c.arc(cx, cy, s * 0.18, 0, 7); c.fill();
  }
}

function cards(c, w, h, o) {
  c.fillStyle = '#2a1509'; c.fillRect(0, 0, w, h);
  const cw = w * 0.40, ch = h * 0.80, y = h * 0.13;
  const card = (x, v, col, serve) => {
    c.fillStyle = 'rgba(0,0,0,0.55)'; c.fillRect(x + w * 0.008, y + h * 0.025, cw, ch);
    for (let i = 3; i > 0; i--) { c.fillStyle = i % 2 ? '#b3a27c' : '#cdbc94'; c.fillRect(x + i * 1.5, y + i * 2.5, cw, ch); }
    c.save(); c.beginPath(); c.rect(x, y, cw, ch); c.clip();
    const g = c.createLinearGradient(0, y, 0, y + ch);
    g.addColorStop(0, '#d9c99f'); g.addColorStop(0.49, '#e4d6ae'); g.addColorStop(0.51, '#cfbf95'); g.addColorStop(1, '#dccda3');
    c.fillStyle = g; c.fillRect(x, y, cw, ch);
    c.fillStyle = col; c.fillRect(x, y, cw, ch * 0.10); c.fillRect(x, y + ch * 0.90, cw, ch * 0.10);
    c.fillStyle = '#2a1a10'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = `700 ${Math.round(ch * 0.80)}px ${SANS}`;
    c.fillText(String(v), x + cw / 2, y + ch * 0.535, cw * 0.88);
    c.fillStyle = 'rgba(40,22,10,0.55)'; c.fillRect(x, y + ch / 2 - 1.5, cw, 3);
    c.restore();
    // the rings it turns on
    for (const t of [0.22, 0.78]) { c.strokeStyle = '#c9c2b2'; c.lineWidth = w * 0.009; c.beginPath(); c.arc(x + cw * t, y, h * 0.05, Math.PI * 0.95, Math.PI * 2.05); c.stroke(); }
    if (serve) { c.fillStyle = '#efe6cc'; c.beginPath(); c.arc(w / 2, y + ch * 0.5, w * 0.032, 0, 7); c.fill(); }
  };
  const R = '#a5321f', B = '#2c4a78', flip = (x, v, col, turned) => {
    if (turned >= 1) return card(x, v, col, false);
    c.save(); c.translate(0, y); c.scale(1, Math.max(0.03, Math.sin(turned * Math.PI / 2))); c.translate(0, -y); card(x, v, col, false); c.restore();
    return undefined;
  };
  flip(w * 0.055, o.a, o.aRed ? R : B, o.ka);
  flip(w * 0.545, o.b, o.aRed ? B : R, o.kb);
  // who serves: a brass pointer between them
  const px = w / 2, py = h * 0.53, d = o.serveA ? -1 : 1;
  c.fillStyle = '#d8b25a'; c.beginPath(); c.moveTo(px + d * w * 0.032, py); c.lineTo(px - d * w * 0.022, py - h * 0.075); c.lineTo(px - d * w * 0.022, py + h * 0.075); c.fill();
}

function neon(c, w, h, o) {
  c.clearRect(0, 0, w, h); c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
  c.globalCompositeOperation = 'lighter'; c.lineCap = 'round'; c.lineJoin = 'round';
  c.textAlign = 'center'; c.textBaseline = 'middle';
  const RED = ['255,40,70', '255,190,190'], BLU = ['30,130,255', '190,235,255'];
  const num = (v, x, [k, core], up) => {
    c.font = `500 ${Math.round(h * 0.72)}px "Avenir Next", Avenir, Futura, "Helvetica Neue", Arial, sans-serif`;
    const t = String(v), y = h * 0.47;
    for (const [lw, al, bl] of [[h * 0.05, 0.34, h * 0.13], [h * 0.05, 0.40, h * 0.05]]) {
      c.shadowColor = `rgba(${k},1)`; c.shadowBlur = bl; c.strokeStyle = `rgba(${k},${al * up})`; c.lineWidth = lw; c.strokeText(t, x, y, w * 0.42);
    }
    c.shadowBlur = 0; c.strokeStyle = `rgba(${k},0.95)`; c.lineWidth = h * 0.030; c.strokeText(t, x, y, w * 0.42);
    c.strokeStyle = `rgba(${core},0.9)`; c.lineWidth = h * 0.011; c.strokeText(t, x, y, w * 0.42);
  };
  num(o.a, w * 0.25, o.aRed ? RED : BLU, 1); num(o.b, w * 0.75, o.aRed ? BLU : RED, 1);
  c.shadowBlur = h * 0.04; c.shadowColor = 'rgba(190,120,255,1)'; c.fillStyle = 'rgba(215,180,255,0.95)';
  for (const y of [0.37, 0.57]) { c.beginPath(); c.arc(w / 2, h * y, h * 0.018, 0, 7); c.fill(); }
  c.shadowColor = 'rgba(120,230,255,1)'; c.strokeStyle = 'rgba(200,245,255,0.95)'; c.lineWidth = h * 0.02;
  const sx = o.serveA ? 0.25 : 0.75; c.beginPath(); c.moveTo(w * (sx - 0.07), h * 0.93); c.lineTo(w * (sx + 0.07), h * 0.93); c.stroke();
  c.shadowBlur = 0; c.globalCompositeOperation = 'source-over';
}

export function paintScore(look, ctx, w, h, o) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  (look === 1 ? cards : look === 2 ? neon : led)(ctx, w, h, o);
}
