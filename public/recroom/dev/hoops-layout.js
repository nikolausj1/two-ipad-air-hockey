// Dev page: four ways to lay Pop-A-Shot (arcade basketball) across two iPads, drawn as mockups to pick from.
// Each drawing is the two iPads seen from above, top edge to top edge, a seam between them.
// Player 1 sits at the bottom, Player 2 at the top. "Seen from" turns the whole drawing 180 degrees.
// URL options: only=A|B|C|D (one layout, large), from=1|2 (seat), scale=<css scale of one drawing>.
// Everything is drawn in Player 1's frame; Player 2's machine is the same drawing turned 180 degrees about the table centre.

const qs = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);

// ---- the table ----------------------------------------------------------------------------------------------
const MX = 30, MY = 34, PW = 200, PH = 270, SEAM = 10, BZ = 8, RAIL = 6;
const W = PW + 2 * MX, H = 2 * MY + 2 * PH + SEAM;
const CX = W / 2, CY = H / 2;
const PAD2 = { x: MX, y: MY, w: PW, h: PH };
const PAD1 = { x: MX, y: MY + PH + SEAM, w: PW, h: PH };
const S2 = { x: MX + BZ, y: PAD2.y + BZ, w: PW - 2 * BZ, h: PH - 2 * BZ };
const S1 = { x: MX + BZ, y: PAD1.y + BZ, w: PW - 2 * BZ, h: PH - 2 * BZ };
const S_BOTTOM = S1.y + S1.h; // the player's own edge of iPad 1
const FLICK = 90; // how far above the ramp the hand and forearm reach when flicking

const TEAM = {
  1: { name: 'Player 1', main: '#e5453b', dark: '#8c1f1c', lite: '#ff9a8f', rgb: '229,69,59', liteRgb: '255,154,143', led: '#ff6a5c', floorA: '#241214', floorB: '#3d1c20', wallA: '#140a0c', wallB: '#401519', score: '24', opp: '18' },
  2: { name: 'Player 2', main: '#3a78e6', dark: '#183f8c', lite: '#98c1ff', rgb: '58,120,230', liteRgb: '152,193,255', led: '#7cc4ff', floorA: '#0f1830', floorB: '#1b2d55', wallA: '#080e1c', wallB: '#142b58', score: '18', opp: '24' },
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;

function rr(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function withPlayer(ctx, who, fn) {
  ctx.save();
  if (who === 2) { ctx.translate(CX, CY); ctx.rotate(Math.PI); ctx.translate(-CX, -CY); }
  fn();
  ctx.restore();
}
const each = (ctx, fn) => { for (const who of [1, 2]) withPlayer(ctx, who, () => fn(who)); };

function clipTo(ctx, x0, x1) {
  ctx.beginPath();
  rr(ctx, S1.x, S1.y, S1.w, S1.h, 8);
  rr(ctx, S2.x, S2.y, S2.w, S2.h, 8);
  ctx.clip();
  ctx.beginPath();
  ctx.rect(x0, 0, x1 - x0, H);
  ctx.clip();
}

// ---- the two iPads --------------------------------------------------------------------------------------------
function paintTable(ctx) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#262a33'); g.addColorStop(1, '#1d2028');
  ctx.fillStyle = g;
  ctx.beginPath(); rr(ctx, 0, 0, W, H, 18); ctx.fill();
  for (const p of [PAD2, PAD1]) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 4;
    ctx.fillStyle = '#17181c';
    ctx.beginPath(); rr(ctx, p.x, p.y, p.w, p.h, 17); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = '#3c3f48'; ctx.lineWidth = 1.2;
    ctx.beginPath(); rr(ctx, p.x, p.y, p.w, p.h, 17); ctx.stroke();
  }
  for (const s of [S2, S1]) {
    ctx.fillStyle = '#080a0e';
    ctx.beginPath(); rr(ctx, s.x, s.y, s.w, s.h, 8); ctx.fill();
  }
  // the seam strip: a dark gap between the two iPads
  ctx.fillStyle = '#030304';
  ctx.fillRect(MX + 10, PAD2.y + PH - 1, PW - 20, SEAM + 2);
  ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.moveTo(MX + 12, CY); ctx.lineTo(MX + PW - 12, CY); ctx.stroke();
  ctx.setLineDash([]);
}

// ---- the machine parts ----------------------------------------------------------------------------------------
function paintWall(ctx, who, x0, x1, y0, y1, marquee) {
  const T = TEAM[who];
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, T.wallA); g.addColorStop(1, T.wallB);
  ctx.fillStyle = g; ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip();
  ctx.strokeStyle = `rgba(${T.liteRgb},.07)`; ctx.lineWidth = 1; ctx.beginPath();
  for (let k = -(y1 - y0); k < x1 - x0; k += 9) { ctx.moveTo(x0 + k, y1); ctx.lineTo(x0 + k + (y1 - y0), y0); ctx.moveTo(x0 + k, y0); ctx.lineTo(x0 + k + (y1 - y0), y1); }
  ctx.stroke(); ctx.restore();
  if (marquee) {
    const mg = ctx.createLinearGradient(0, y0 + 3, 0, y0 + 16);
    mg.addColorStop(0, T.main); mg.addColorStop(1, T.dark);
    ctx.fillStyle = mg; ctx.beginPath(); rr(ctx, x0 + 3, y0 + 3, x1 - x0 - 6, 13, 4); ctx.fill();
    ctx.fillStyle = '#ffeab0';
    for (const bx of [x0 + 8, x0 + 13, x1 - 13, x1 - 8]) { ctx.beginPath(); ctx.arc(bx, y0 + 9.5, 1.6, 0, 6.3); ctx.fill(); }
    ctx.fillStyle = 'rgba(255,255,255,.95)'; ctx.font = '700 8px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('HOOPS', (x0 + x1) / 2, y0 + 10);
  }
}

// The lane floor. At `hor` it is `shrink` times as wide as at `full`; below `full` it is full width, down to `yBot`.
function paintFloor(ctx, who, x0, x1, hor, full, yBot, shrink, chevrons) {
  const T = TEAM[who], mid = (x0 + x1) / 2, hw = (x1 - x0) / 2;
  const g = ctx.createLinearGradient(0, hor, 0, yBot);
  g.addColorStop(0, T.floorA); g.addColorStop(1, T.floorB);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(mid - hw * shrink, hor); ctx.lineTo(mid + hw * shrink, hor);
  ctx.lineTo(x1, full); ctx.lineTo(x1, yBot); ctx.lineTo(x0, yBot); ctx.lineTo(x0, full);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = `rgba(${T.liteRgb},.22)`; ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(mid - hw * shrink, hor); ctx.lineTo(x0, full); ctx.lineTo(x0, yBot);
  ctx.moveTo(mid + hw * shrink, hor); ctx.lineTo(x1, full); ctx.lineTo(x1, yBot);
  ctx.stroke();
  ctx.strokeStyle = `rgba(${T.liteRgb},.10)`; ctx.setLineDash([5, 6]);
  ctx.beginPath(); ctx.moveTo(mid, hor); ctx.lineTo(mid, yBot); ctx.stroke(); ctx.setLineDash([]);
  if (chevrons) {
    ctx.strokeStyle = `rgba(${T.liteRgb},.16)`; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const y of chevrons) { ctx.beginPath(); ctx.moveTo(mid - 8, y + 5); ctx.lineTo(mid, y - 3); ctx.lineTo(mid + 8, y + 5); ctx.stroke(); }
  }
}

function paintRails(ctx, who, x0, x1, y0, y1) {
  const T = TEAM[who];
  for (const [rx, left] of [[x0, true], [x1 - RAIL, false]]) {
    const g = ctx.createLinearGradient(rx, 0, rx + RAIL, 0);
    if (left) { g.addColorStop(0, T.dark); g.addColorStop(1, T.main); } else { g.addColorStop(0, T.main); g.addColorStop(1, T.dark); }
    ctx.fillStyle = g; ctx.fillRect(rx, y0, RAIL, y1 - y0);
    ctx.fillStyle = `rgba(${T.liteRgb},.55)`; ctx.fillRect(left ? rx + RAIL - 1.4 : rx, y0, 1.4, y1 - y0);
    const sg = ctx.createLinearGradient(left ? rx + RAIL : rx, 0, left ? rx + RAIL + 7 : rx - 7, 0);
    sg.addColorStop(0, 'rgba(0,0,0,.4)'); sg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = sg; ctx.fillRect(left ? rx + RAIL : rx - 7, y0, 7, y1 - y0);
  }
}

function paintBall(ctx, x, y, r) {
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,.32)';
  ctx.beginPath(); ctx.ellipse(x + r * 0.25, y + r * 0.92, r * 0.92, r * 0.34, 0, 0, 6.3); ctx.fill();
  const g = ctx.createRadialGradient(x - r * 0.38, y - r * 0.42, r * 0.1, x, y, r * 1.1);
  g.addColorStop(0, '#ffc872'); g.addColorStop(0.45, '#ff8a1e'); g.addColorStop(1, '#b84d06');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.3); ctx.fill();
  if (r > 4.5) {
    ctx.strokeStyle = 'rgba(70,25,0,.55)'; ctx.lineWidth = Math.max(0.6, r * 0.09);
    ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x, y + r);
    ctx.moveTo(x - r, y); ctx.quadraticCurveTo(x, y + r * 0.35, x + r, y); ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(80,30,0,.6)'; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.3); ctx.stroke();
  ctx.restore();
}

// A wood ramp across the lane at the player's end, with four balls. Returns the ball positions.
function paintRamp(ctx, who, x0, x1, y0, y1, r, spacing) {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = -2;
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, '#dba35a'); g.addColorStop(1, '#a56c2d');
  ctx.fillStyle = g; ctx.beginPath(); rr(ctx, x0, y0, x1 - x0, y1 - y0 + 24, 7); ctx.fill();
  ctx.restore();
  ctx.save(); ctx.beginPath(); rr(ctx, x0, y0, x1 - x0, y1 - y0 + 24, 7); ctx.clip();
  ctx.strokeStyle = 'rgba(60,28,4,.28)'; ctx.lineWidth = 1; ctx.beginPath();
  for (let y = y0 + 12; y < y1 + 20; y += 9) { ctx.moveTo(x0, y); ctx.lineTo(x1, y); }
  ctx.stroke();
  ctx.fillStyle = '#7c4a1c'; ctx.fillRect(x0, y0, x1 - x0, 4);
  ctx.fillStyle = 'rgba(255,225,170,.7)'; ctx.fillRect(x0, y0 + 4, x1 - x0, 1);
  ctx.fillStyle = '#6a3f17'; ctx.fillRect(x0, y0, 4, y1 - y0 + 24); ctx.fillRect(x1 - 4, y0, 4, y1 - y0 + 24);
  ctx.restore();
  const by = y0 + (y1 - y0) * 0.56 + 2, mid = (x0 + x1) / 2, balls = [];
  for (let i = 0; i < 4; i++) balls.push({ x: mid + (i - 1.5) * spacing, y: by });
  for (const b of balls) paintBall(ctx, b.x, b.y, r);
  return balls;
}

// ---- the hoop, backboard and net, drawn upright as the shooter would see it ----------------------------------------
function hoopMetrics(top, w, netK) {
  const led = 0.22 * w, gap = 0.06 * w, bbH = 0.72 * w, bbTop = top + led + gap;
  const rimY = bbTop + 0.8 * bbH, netH = netK * w;
  return { led, bbH, bbTop, rimY, rx: 0.3 * w, ry: 0.085 * w, netH, bottom: rimY + netH + 0.053 * w };
}
const hoopHeight = (w, netK) => hoopMetrics(0, w, netK).bottom;

function paintHoop(ctx, who, cx, top, w, o) {
  const T = TEAM[who], m = hoopMetrics(top, w, o.netK);
  const rimLw = Math.max(2, w * 0.05);
  ctx.save();
  if (o.unit) {
    const g = ctx.createLinearGradient(0, top, 0, m.bottom);
    g.addColorStop(0, T.wallA); g.addColorStop(1, T.wallB);
    ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3;
    ctx.fillStyle = g; ctx.beginPath(); rr(ctx, cx - 0.62 * w, top - 8, 1.24 * w, m.bottom - top + 14, 7); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = T.main; ctx.lineWidth = 1.6; ctx.stroke();
  }
  if (o.opp) { // the other player's score, in lights above the backboard
    const O = TEAM[who === 1 ? 2 : 1];
    const sw = 0.62 * w, sy = top - 14;
    ctx.fillStyle = '#06070a'; ctx.beginPath(); rr(ctx, cx - sw / 2, sy, sw, 10, 5); ctx.fill();
    ctx.strokeStyle = O.main; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = O.led; ctx.shadowColor = O.led; ctx.shadowBlur = 4;
    ctx.font = '700 7.5px ui-monospace, Menlo, monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(`P${who === 1 ? 2 : 1}  ${T.opp}`, cx, sy + 5.4);
    ctx.shadowBlur = 0; ctx.shadowColor = 'transparent';
  }
  // LED score and clock
  const lx = cx - 0.45 * w, lw = 0.9 * w;
  ctx.fillStyle = '#06070a'; ctx.beginPath(); rr(ctx, lx, top, lw, m.led, Math.max(2, w * 0.04)); ctx.fill();
  ctx.strokeStyle = T.dark; ctx.lineWidth = 1; ctx.stroke();
  const fs = Math.max(8, w * 0.16);
  ctx.font = `700 ${fs}px ui-monospace, Menlo, monospace`; ctx.textBaseline = 'middle';
  ctx.fillStyle = T.led; ctx.shadowColor = T.led; ctx.shadowBlur = 5;
  ctx.textAlign = 'left'; ctx.fillText(T.score, lx + w * 0.06, top + m.led / 2 + 0.5);
  ctx.textAlign = 'right'; ctx.fillText('0:27', lx + lw - w * 0.06, top + m.led / 2 + 0.5);
  ctx.shadowBlur = 0; ctx.shadowColor = 'transparent';
  // backboard
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 7; ctx.shadowOffsetY = 3;
  ctx.fillStyle = '#eef1f6'; ctx.beginPath(); rr(ctx, cx - w / 2, m.bbTop, w, m.bbH, w * 0.06); ctx.fill();
  ctx.restore();
  ctx.strokeStyle = T.main; ctx.lineWidth = w * 0.04; ctx.beginPath(); rr(ctx, cx - w / 2 + w * 0.02, m.bbTop + w * 0.02, w - w * 0.04, m.bbH - w * 0.04, w * 0.05); ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.beginPath();
  ctx.moveTo(cx - w * 0.42, m.bbTop + m.bbH - 3); ctx.lineTo(cx - w * 0.26, m.bbTop + 3); ctx.lineTo(cx - w * 0.17, m.bbTop + 3); ctx.lineTo(cx - w * 0.33, m.bbTop + m.bbH - 3); ctx.fill();
  ctx.strokeStyle = T.main; ctx.lineWidth = Math.max(1.4, w * 0.03);
  ctx.beginPath(); rr(ctx, cx - w * 0.17, m.bbTop + w * 0.17, w * 0.34, w * 0.26, 1.5); ctx.stroke();
  // back half of the rim, then the net, then the front half
  const bx = m.rx * 0.6, by = m.ry * 0.6, yb = m.rimY + m.netH;
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#c4580c'; ctx.lineWidth = rimLw;
  ctx.beginPath(); ctx.ellipse(cx, m.rimY, m.rx, m.ry, 0, Math.PI, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,.10)';
  ctx.beginPath(); ctx.moveTo(cx - m.rx, m.rimY); ctx.lineTo(cx - bx, yb); ctx.ellipse(cx, yb, bx, by, 0, Math.PI, 0, true); ctx.lineTo(cx + m.rx, m.rimY); ctx.closePath(); ctx.fill();
  const N = 8, nlw = Math.max(0.7, w * 0.013);
  for (const front of [false, true]) {
    ctx.strokeStyle = front ? 'rgba(255,255,255,.9)' : 'rgba(255,255,255,.34)'; ctx.lineWidth = nlw;
    const a0 = front ? 0 : Math.PI;
    const tp = (i) => [cx + m.rx * Math.cos(a0 + Math.PI * i / N), m.rimY + m.ry * Math.sin(a0 + Math.PI * i / N)];
    const bp = (i) => [cx + bx * Math.cos(a0 + Math.PI * i / N), yb + by * Math.sin(a0 + Math.PI * i / N)];
    ctx.beginPath();
    for (let i = 0; i < N; i++) { const t0 = tp(i), t1 = tp(i + 1), b0 = bp(i), b1 = bp(i + 1); ctx.moveTo(t0[0], t0[1]); ctx.lineTo(b1[0], b1[1]); ctx.moveTo(t1[0], t1[1]); ctx.lineTo(b0[0], b0[1]); }
    for (const f of [0.34, 0.67]) { const rx = lerp(m.rx, bx, f), ry = lerp(m.ry, by, f), y = lerp(m.rimY, yb, f); ctx.moveTo(cx + rx, y); ctx.ellipse(cx, y, rx, ry, 0, 0, Math.PI * 2, false); }
    ctx.stroke();
    ctx.beginPath(); ctx.ellipse(cx, yb, bx, by, 0, a0, a0 + Math.PI); ctx.stroke();
  }
  if (o.cage) { // a ball cage round the net: two posts and a mesh
    ctx.strokeStyle = 'rgba(205,220,255,.45)'; ctx.lineWidth = 1.1; ctx.beginPath();
    const cl = cx - w * 0.5, cr = cx + w * 0.5, cb = yb + by + 5, ct = m.bbTop + m.bbH;
    ctx.moveTo(cl, ct); ctx.lineTo(cl, cb - 6); ctx.quadraticCurveTo(cl, cb, cl + 6, cb); ctx.lineTo(cr - 6, cb); ctx.quadraticCurveTo(cr, cb, cr, cb - 6); ctx.lineTo(cr, ct);
    for (let x = cl + w * 0.125; x < cr - 1; x += w * 0.125) { ctx.moveTo(x, ct); ctx.lineTo(x, cb); }
    for (let y = ct + 9; y < cb; y += 9) { ctx.moveTo(cl, y); ctx.lineTo(cr, y); }
    ctx.stroke();
  }
  // bright front half of the rim, with its bracket
  ctx.fillStyle = '#d86a14'; ctx.fillRect(cx - w * 0.07, m.rimY - m.ry - w * 0.03, w * 0.14, w * 0.045);
  ctx.strokeStyle = '#ff8a2a'; ctx.lineWidth = rimLw;
  ctx.beginPath(); ctx.ellipse(cx, m.rimY, m.rx, m.ry, 0, 0, Math.PI); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,205,140,.9)'; ctx.lineWidth = Math.max(0.8, rimLw * 0.3);
  ctx.beginPath(); ctx.ellipse(cx, m.rimY - rimLw * 0.15, m.rx, m.ry, 0, 0.25, Math.PI - 0.25); ctx.stroke();
  ctx.restore();
  return { rimY: m.rimY, bottom: m.bottom, box: { x: cx - 0.62 * w, y: top - 8, w: 1.24 * w, h: m.bottom - top + 14 } };
}

// ---- hand, forearm and the shot ---------------------------------------------------------------------------------
function paintReach(ctx, who, zx, y0, hw, hand) {
  const T = TEAM[who], yb = S_BOTTOM + 20;
  const mk = (a) => { const g = ctx.createLinearGradient(0, y0, 0, yb); g.addColorStop(0, `rgba(${T.liteRgb},${a})`); g.addColorStop(0.72, `rgba(${T.liteRgb},${a})`); g.addColorStop(1, `rgba(${T.liteRgb},0)`); return g; };
  ctx.save();
  ctx.fillStyle = mk(0.2); ctx.beginPath(); rr(ctx, zx - hw / 2, y0, hw, yb - y0, hw / 2); ctx.fill();
  ctx.strokeStyle = mk(0.95); ctx.lineWidth = 1.4; ctx.setLineDash([4, 3]); ctx.stroke(); ctx.setLineDash([]);
  // the hand itself, on the ball it is about to flick
  ctx.fillStyle = `rgba(${T.liteRgb},.42)`; ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 1; ctx.setLineDash([3, 2.5]);
  ctx.beginPath(); ctx.ellipse(hand.x, hand.y + 3, 12, 15, 0, 0, 6.3); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.ellipse(hand.x - 13, hand.y + 8, 5, 9, -0.5, 0, 6.3); ctx.fill(); ctx.stroke();
  ctx.setLineDash([]);
  for (const dx of [-8, -2.7, 2.7, 8]) { ctx.beginPath(); ctx.arc(hand.x + dx, hand.y - 12 + Math.abs(dx) * 0.25, 3.1, 0, 6.3); ctx.fill(); ctx.stroke(); }
  ctx.restore();
}

function paintShot(ctx, x0, y0, x1, y1, peakY, rs) {
  const px = x1 - 10, py = peakY;
  const c1x = x0 + (px - x0) * 0.25 - 10, c1y = y0 + (py - y0) * 0.55;
  const q = (t) => ({ x: (1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * c1x + t * t * px, y: (1 - t) * (1 - t) * y0 + 2 * (1 - t) * t * c1y + t * t * py });
  ctx.save();
  ctx.lineCap = 'round';
  for (const [col, lw] of [['rgba(0,0,0,.6)', 4], ['rgba(255,255,255,.95)', 2.1]]) {
    ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.setLineDash([0.1, 5.2]);
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(c1x, c1y, px, py); ctx.quadraticCurveTo(px + 4, py - 6, x1, y1); ctx.stroke();
  }
  ctx.setLineDash([]);
  const m = q(0.5);
  paintBall(ctx, m.x, m.y, rs * 0.8);
  paintBall(ctx, px, py, rs * 0.6); // the ball is smallest at the top of its arc
  paintBall(ctx, x0, y0, rs);
  ctx.restore();
}

function paintHatch(ctx, zx, y0, hw, box) {
  ctx.save();
  ctx.beginPath(); rr(ctx, zx - hw / 2, y0, hw, S_BOTTOM + 20 - y0, hw / 2); ctx.clip();
  ctx.beginPath(); ctx.rect(box.x, box.y, box.w, box.h); ctx.clip();
  ctx.fillStyle = 'rgba(255,59,48,.26)'; ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.strokeStyle = 'rgba(255,75,60,.95)'; ctx.lineWidth = 2; ctx.beginPath();
  for (let k = -box.h; k < box.w + box.h; k += 6) { ctx.moveTo(box.x + k, box.y + box.h); ctx.lineTo(box.x + k + box.h, box.y); }
  ctx.stroke(); ctx.restore();
}

function paintPlayerLabel(ctx, who) {
  const T = TEAM[who], y = PAD1.y + PH + 17;
  ctx.save();
  ctx.fillStyle = T.main; ctx.beginPath(); rr(ctx, CX - 33, y - 9, 66, 18, 9); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.font = '700 10.5px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(T.name, CX, y + 0.5);
  ctx.restore();
}

// ---- notes: text that always reads upright, whichever seat you look from -------------------------------------------
function paintChip(ctx, x, y, lines, tone) {
  ctx.save();
  ctx.font = '600 8.4px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const lh = 10.5, tw = Math.max(...lines.map((l) => ctx.measureText(l).width)), bw = tw + 12, bh = lines.length * lh + 6;
  ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 5; ctx.shadowOffsetY = 1.5;
  ctx.fillStyle = 'rgba(8,10,14,.92)'; ctx.beginPath(); rr(ctx, x - bw / 2, y - bh / 2, bw, bh, 5); ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = tone === 'warn' ? '#ff4b3c' : 'rgba(255,255,255,.35)'; ctx.lineWidth = tone === 'warn' ? 1.4 : 1; ctx.stroke();
  ctx.fillStyle = tone === 'warn' ? '#ffd9d4' : '#f2f2f2';
  lines.forEach((l, i) => ctx.fillText(l, x, y - bh / 2 + 3 + lh * (i + 0.5)));
  ctx.restore();
}
function paintBadge(ctx, x, y) {
  ctx.save();
  ctx.fillStyle = '#ff3b30'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.arc(x, y, 8, 0, 6.3); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.font = '800 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('!', x, y + 0.5);
  ctx.restore();
}

// ---- the four layouts ------------------------------------------------------------------------------------------
// A and B: two narrow machines side by side, head to toe. Only the hoop's place on the far iPad differs.
function sideBySide(ctx, notes, c) {
  const x0 = CX, x1 = S1.x + S1.w, lx0 = x0 + RAIL, lx1 = x1 - RAIL, mid = (lx0 + lx1) / 2;
  const rampH = 52, rampTop = S_BOTTOM - rampH;
  const top = c.hoopBottom - hoopHeight(c.hoopW, c.netK);
  const hm = hoopMetrics(top, c.hoopW, c.netK);
  const reachTop = rampTop - FLICK;
  each(ctx, (who) => {
    ctx.save(); clipTo(ctx, x0, x1);
    paintWall(ctx, who, lx0, lx1, S2.y, c.horizon, true);
    paintFloor(ctx, who, lx0, lx1, c.horizon, S2.y + S2.h, rampTop + 6, c.shrink, [rampTop - 30, rampTop - 56, rampTop - 82]);
    paintRails(ctx, who, x0, x1, S2.y, S_BOTTOM);
    ctx.restore();
  });
  each(ctx, (who) => { ctx.save(); clipTo(ctx, x0, x1); paintHoop(ctx, who, mid, top, c.hoopW, { netK: c.netK, cage: c.cage }); ctx.restore(); });
  const balls = {};
  each(ctx, (who) => { ctx.save(); clipTo(ctx, x0, x1); balls[who] = paintRamp(ctx, who, lx0, lx1, rampTop, S_BOTTOM, 7, 16); ctx.restore(); });
  each(ctx, (who) => { const b = balls[who][3]; paintReach(ctx, who, b.x - 4, reachTop, 34, { x: b.x, y: b.y }); });
  each(ctx, () => paintShot(ctx, balls[1][3].x - 2, rampTop - 12, mid, hm.rimY, hm.rimY - 22, 7));
  notes.push({ who: 1, x: CX, y: CY, lines: ['Ball crosses', 'the seam'] });
}

// C: each machine is the full width; the other player's hoop stands on your iPad near the seam.
function fullWidthCrossing(ctx, notes) {
  const x0 = S1.x, x1 = S1.x + S1.w, lx0 = x0 + RAIL, lx1 = x1 - RAIL, mid = (lx0 + lx1) / 2;
  const rampH = 52, rampTop = S_BOTTOM - rampH, w = 96, netK = 0.55;
  const top = 262 - hoopHeight(w, netK);
  const balls = {}, hm = hoopMetrics(top, w, netK);
  each(ctx, (who) => {
    ctx.save(); clipTo(ctx, x0, x1);
    paintFloor(ctx, who, lx0, lx1, S1.y, S1.y, rampTop + 6, 1, [rampTop - 30, rampTop - 62]);
    paintRails(ctx, who, x0, x1, S1.y, S_BOTTOM);
    ctx.restore();
  });
  const boxes = {};
  each(ctx, (who) => { ctx.save(); clipTo(ctx, x0, x1); boxes[who] = paintHoop(ctx, who, mid, top, w, { netK, unit: true }).box; ctx.restore(); });
  each(ctx, (who) => { ctx.save(); clipTo(ctx, x0, x1); balls[who] = paintRamp(ctx, who, lx0, lx1, rampTop, S_BOTTOM, 9, 26); ctx.restore(); });
  const reachTop = rampTop - FLICK, hw = 50;
  each(ctx, (who) => {
    const b = balls[who][3], zx = b.x - 5;
    const ob = boxes[who === 1 ? 2 : 1]; // the other hoop, in this player's frame
    const box = { x: 2 * CX - ob.x - ob.w, y: 2 * CY - ob.y - ob.h, w: ob.w, h: ob.h };
    paintReach(ctx, who, zx, reachTop, hw, { x: b.x, y: b.y });
    paintHatch(ctx, zx, reachTop, hw, box);
    if (who === 1) notes.push({ who, x: zx, y: (Math.max(reachTop, box.y) + box.y + box.h) / 2, badge: true });
  });
  each(ctx, (who) => { const b = balls[who][3]; paintShot(ctx, b.x - 6, rampTop - 12, mid, hm.rimY, hm.rimY - 24, 8.5); });
  for (const who of [1, 2]) {
    notes.push({ who, x: 92, y: 514, lines: ['Hand covers the other hoop'], tone: 'warn' });
    notes.push({ who, x: CX, y: 338, lines: ["Other player's hoop,", 'upside down for you'], tone: 'warn' });
  }
}

// D: one machine per iPad. Nothing crosses the seam.
function onePerIpad(ctx, notes) {
  const x0 = S1.x, x1 = S1.x + S1.w, lx0 = x0 + RAIL, lx1 = x1 - RAIL, mid = (lx0 + lx1) / 2;
  const rampH = 44, rampTop = S_BOTTOM - rampH, w = 108, netK = 0.55, top = S1.y + 24;
  const hm = hoopMetrics(top, w, netK), horizon = hm.bottom + 3;
  const balls = {};
  each(ctx, (who) => {
    ctx.save(); clipTo(ctx, x0, x1);
    paintWall(ctx, who, lx0, lx1, S1.y, horizon, false);
    paintFloor(ctx, who, lx0, lx1, horizon, horizon, rampTop + 6, 1, null);
    paintRails(ctx, who, x0, x1, S1.y, S_BOTTOM);
    paintHoop(ctx, who, mid, top, w, { netK, cage: true, opp: true });
    balls[who] = paintRamp(ctx, who, lx0, lx1, rampTop, S_BOTTOM, 9, 26);
    ctx.restore();
  });
  each(ctx, (who) => { const b = balls[who][3]; paintReach(ctx, who, b.x - 5, rampTop - FLICK, 40, { x: b.x, y: b.y }); });
  each(ctx, (who) => { const b = balls[who][3]; paintShot(ctx, b.x - 8, rampTop - 12, mid, hm.rimY, hm.rimY - 28, 8.5); });
  notes.push({ who: 1, x: CX, y: CY, lines: ['Nothing crosses the seam'] });
}

const LAYOUTS = {
  A: (ctx, notes) => sideBySide(ctx, notes, { hoopW: 72, netK: 0.55, hoopBottom: 268, horizon: 272, shrink: 0.9, cage: false }),
  B: (ctx, notes) => sideBySide(ctx, notes, { hoopW: 56, netK: 0.85, hoopBottom: 162, horizon: 170, shrink: 0.62, cage: true }),
  C: fullWidthCrossing,
  D: onePerIpad,
};

// ---- render ---------------------------------------------------------------------------------------------------
function mapPt(who, x, y, view) {
  if (who === 2) { x = 2 * CX - x; y = 2 * CY - y; }
  if (view === 2) { x = 2 * CX - x; y = 2 * CY - y; }
  return [x, y];
}

function render(canvas, key, view, scale) {
  const q = Math.max(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(W * scale * q); canvas.height = Math.round(H * scale * q);
  canvas.style.width = `${W * scale}px`; canvas.style.height = `${H * scale}px`;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(scale * q, 0, 0, scale * q, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const notes = [];
  ctx.save();
  if (view === 2) { ctx.translate(CX, CY); ctx.rotate(Math.PI); ctx.translate(-CX, -CY); }
  paintTable(ctx);
  LAYOUTS[key](ctx, notes);
  each(ctx, (who) => paintPlayerLabel(ctx, who));
  ctx.restore();
  for (const n of notes) {
    const [x, y] = mapPt(n.who, n.x, n.y, view);
    if (n.badge) paintBadge(ctx, x, y); else paintChip(ctx, x, y, n.lines, n.tone);
  }
  // small fixed labels
  ctx.save(); ctx.fillStyle = '#8b91a0'; ctx.font = '600 8px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const [t, px, py] of [['iPad 1', MX / 2, PAD1.y + PH / 2], ['iPad 2', MX / 2, PAD2.y + PH / 2], ['seam', W - MX / 2, CY]]) {
    const [x, y] = mapPt(null, px, py, view); ctx.fillText(t, x, y);
  }
  ctx.restore();
}

// ---- the page -----------------------------------------------------------------------------------------------------
const CARDS = [
  { key: 'A', rec: true, title: 'Side by side, hoop just past the seam',
    what: 'Two narrow machines side by side. Your hoop stands on the other iPad, just past the seam, upright for you.',
    good: ['Hands never cover a hoop, and the ball still flies across the seam in the air.', 'The hoop is big and close, so it is easy to see the ball go in.'],
    bad: ['Each lane is only half an iPad wide, and the other player’s hoop shows upside down on your side.'] },
  { key: 'B', title: 'Side by side, hoop at the far end',
    what: 'Same two machines, but each hoop sits at the far end of the far iPad, so the ball flies the whole length of it.',
    good: ['The longest, most skilful shot, and the most cage and net to look at.', 'Hands never cover a hoop.'],
    bad: ['The hoop looks small, and a long flight is harder to judge on a flat screen. A long empty stretch in the middle.'] },
  { key: 'C', title: 'Full width, crossing (as first worded)',
    what: 'Each machine is the full width. Each iPad shows its own player’s balls, and the other player’s hoop near the seam.',
    good: ['The widest lane, and it is the option as first worded.'],
    bad: ['Your shooting hand sweeps over the other player’s hoop (marked in red).', 'Their hoop, drawn for them, stands upside down in the middle of your shooting area.'] },
  { key: 'D', title: 'One machine per iPad',
    what: 'Each iPad is one whole machine for its own player, back to back at the seam. Nothing crosses the seam.',
    good: ['The biggest hoop, and each player sees only their own hoop, upright.', 'The simplest to build and to read.'],
    bad: ['No ball crosses the seam, which the first choice asked for. Your hand can pass over the bottom of your own net.'] },
];

let view = qs.get('from') === '2' ? 2 : 1;
const only = ['A', 'B', 'C', 'D'].includes(qs.get('only')) ? qs.get('only') : null;
const scale = Number(qs.get('scale')) || (only ? 2.1 : 1.1);
const canvases = [];

function build() {
  const host = $('cards');
  host.innerHTML = '';
  canvases.length = 0;
  for (const c of CARDS) {
    if (only && c.key !== only) continue;
    const el = document.createElement('article');
    el.className = 'card' + (c.rec ? ' rec' : '');
    el.id = `card-${c.key}`;
    el.style.width = `${Math.round(W * scale + 30)}px`;
    el.innerHTML = `<div class="head"><span class="letter">${c.key}</span><h2>${c.title}</h2>${c.rec ? '<span class="tag">Builder’s pick</span>' : ''}</div>
      <p class="what">${c.what}</p><canvas aria-label="Layout ${c.key}"></canvas>
      <ul>${c.good.map((t) => `<li class="good"><b>Good:</b> ${t}</li>`).join('')}${c.bad.map((t) => `<li class="bad"><b>Not so good:</b> ${t}</li>`).join('')}</ul>`;
    host.appendChild(el);
    canvases.push([el.querySelector('canvas'), c.key]);
  }
  draw();
}
function draw() { for (const [cv, key] of canvases) render(cv, key, view, scale); }

function setView(v) {
  view = v;
  for (const b of document.querySelectorAll('#seat button')) b.setAttribute('aria-pressed', String(Number(b.dataset.v) === v));
  draw();
}
for (const b of document.querySelectorAll('#seat button')) b.addEventListener('click', () => setView(Number(b.dataset.v)));
if (only) document.body.classList.add('only');
build();
setView(view);
