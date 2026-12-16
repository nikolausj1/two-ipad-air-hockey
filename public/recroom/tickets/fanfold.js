// Folded paper tickets, drawn on a canvas: the one way Rec Room paints a fanfold pile, a loose
// loop of strip, and a rubber-banded brick. The stack, the strip's folded block and Skee Ball's
// floor pile all call this, so a ticket looks like the same paper everywhere.
// Canvas 2D only, seeded (the same seed draws the same pile), nothing touches the DOM.
// See docs/rec-room/CONTRACT.md section 33.2.
//
// The view: a concertina standing on a surface, seen from the front and a little above, from the
// corner. Its zigzag runs toward you and to the right. Every ticket is one panel leaning one way
// and the next leaning the other; the panel that faces up is lit, the one that faces down is
// shaded. Far back, panels are only thin edges; near the front, the faces show slivers of print,
// the crease edges show the perforation and a punched hole.

export const PAPERS = {
  // `face` is the lit side, `faceDark` the shaded side, `edge` the cut/crease edge, `ink` the print
  // and `accent` the serial and the rubber band's partner colour. `band` is a rubber band.
  buff: { face: '#e9dcae', faceDark: '#cdbb86', edge: '#d8c88f', ink: '#1d1a16', accent: '#b3302a', band: '#b3302a' },
  pink: { face: '#efa0ac', faceDark: '#cb7080', edge: '#e28a99', ink: '#3b1b26', accent: '#5e1028', band: '#d3e26a' },
  orange: { face: '#f2aa5c', faceDark: '#cd8034', edge: '#e5963f', ink: '#2c180a', accent: '#7c240c', band: '#2f6fb0' },
  green: { face: '#aed28f', faceDark: '#7eab64', edge: '#9bc47c', ink: '#13281a', accent: '#9a2a24', band: '#b3302a' },
  blue: { face: '#a9cce6', faceDark: '#7ea4c4', edge: '#96bad6', ink: '#14202e', accent: '#b3302a', band: '#e8c24a' },
  yellow: { face: '#f3e6a0', faceDark: '#d1c177', edge: '#e2d489', ink: '#2a2410', accent: '#a8322a', band: '#2f6fb0' },
};
export const PAPER_OF = { alley: 'buff', bowling: 'pink', darts: 'orange', shuffleboard: 'green', cornhole: 'blue', hoops: 'yellow' };

export function paperOf(name) {
  return (typeof name === 'string' && Object.prototype.hasOwnProperty.call(PAPERS, name) && PAPERS[name]) || PAPERS.buff;
}

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ----- colour -----------------------------------------------------------------------------------

const rgbCache = new Map();
function rgbOf(hex) {
  let c = rgbCache.get(hex);
  if (!c) {
    c = [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
    rgbCache.set(hex, c);
  }
  return c;
}
// `hex` scaled by `f` (above 1 lightens toward white a little), with alpha `a`.
function tone(hex, f, a = 1) {
  const c = rgbOf(hex);
  let r, g, b;
  if (f <= 1) {
    r = c[0] * f;
    g = c[1] * f;
    b = c[2] * f;
  } else {
    const t = Math.min(1, f - 1);
    r = c[0] + (255 - c[0]) * t;
    g = c[1] + (255 - c[1]) * t;
    b = c[2] + (255 - c[2]) * t;
  }
  return 'rgba(' + (r | 0) + ',' + (g | 0) + ',' + (b | 0) + ',' + a + ')';
}

// ----- the view ---------------------------------------------------------------------------------
// X runs along the concertina (toward the viewer and right), Y up, Z across the ticket's width.
const XX = 0.88;
const XY = 0.2;
const ZX = 0.46;
const ZY = -0.34;

function normRuns(runs) {
  const out = [];
  if (!Array.isArray(runs)) return out;
  for (const r of runs) {
    const n = Math.floor(Number(r && r.n));
    if (!(n > 0)) continue;
    const paper = r && typeof r.paper === 'string' ? r.paper : 'buff';
    const last = out[out.length - 1];
    if (last && last.paper === paper) last.n += n;
    else out.push({ paper, n });
  }
  return out;
}

// Where everything goes, relative to the middle of the pile's base. Pure; seeded.
function layout({ size, runs, loose = 0, packed = 0.6, seed = 1 }) {
  const s = Math.max(4, Number(size) || 40);
  const list = normRuns(runs);
  let N = 0;
  for (const r of list) N += r.n;
  const pk = clamp(Number(packed) || 0, 0, 1);
  const lz = Math.min(clamp(Math.floor(Number(loose)) || 0, 0, 6), N);
  const Nf = N - lz;
  const H = s * 0.56;
  const W = s * 0.38;
  let pd = s * (0.22 - 0.205 * pk);
  const cap = s * 2.1;
  if (Nf * pd > cap) pd = cap / Nf;
  const rnd = mulberry32((Math.floor(Number(seed)) || 1) * 7919 + 13);

  const bx = [];
  const by = [];
  const bz = [];
  const X0 = -(Nf * pd) / 2;
  const ph = rnd() * 6.28;
  const ph2 = rnd() * 6.28;
  let zw = 0;
  for (let j = 0; j <= Nf; j++) {
    const edge = j === 0 || j === Nf;
    bx.push(X0 + j * pd + (edge ? 0 : (rnd() - 0.5) * pd * (0.2 + 0.5 * (1 - pk))));
    let h = 0;
    if (j % 2 === 1) {
      h = H * (0.94 + 0.04 * Math.sin(j * 0.23 + ph) + 0.025 * Math.sin(j * 0.71 + ph2) + rnd() * 0.04);
      if (j > 6 && rnd() < 0.035) h *= 0.86; // a crushed pleat
      else if (rnd() < 0.05) h *= 1.07; // one that stands proud
    }
    by.push(h);
    zw = clamp(zw * 0.96 + (rnd() - 0.5) * W * 0.07, -W * 0.16, W * 0.16);
    bz.push(zw + (rnd() < 0.05 ? (rnd() - 0.5) * W * 0.16 : 0));
  }

  // The loose loop: the newest tickets hang off the last crease, arch over and come down.
  const ribbon = [];
  const SPP = 10; // samples per ticket
  const segLen = H * 0.95;
  if (lz > 0) {
    const len = lz * segLen;
    const ds = segLen / SPP;
    let x = bx[Nf];
    let y = by[Nf];
    let th = y > 0.001 ? 0.22 : 0.85;
    const kappa = (th + 1.25) / (len * 0.85);
    let down = false;
    ribbon.push({ x, y, th, z: 0 });
    for (let i = 1; i <= lz * SPP; i++) {
      let mid = th;
      if (!down) {
        mid = th - (kappa * ds) / 2;
        th -= kappa * ds;
      }
      x += Math.cos(mid) * ds;
      y += Math.sin(mid) * ds;
      if (y <= 0 && !down) {
        y = 0;
        th = 0;
        down = true;
      } else if (down) {
        y = 0;
        th = 0;
      }
      ribbon.push({ x, y, th, z: W * 0.22 * Math.sin((Math.PI * i) / (lz * SPP)) });
    }
  }

  // The box, relative to the base's middle.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const grow = (X, Y, Z) => {
    const px = X * XX + Z * ZX;
    const py = X * XY - Y + Z * ZY;
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  };
  if (Nf > 0) {
    for (const X of [bx[0], bx[Nf]]) for (const Y of [0, H * 1.05]) for (const Z of [-W / 2, W / 2]) grow(X, Y, Z);
  }
  for (const p of ribbon) {
    grow(p.x, p.y, p.z - W / 2);
    grow(p.x, p.y, p.z + W / 2);
  }
  if (!(minX < Infinity)) {
    minX = maxX = minY = maxY = 0;
  }
  // the soft contact shadow on the surface (relative to the base's middle); the box includes it
  let sh = null;
  if (N > 0) {
    const mid = Nf > 0 ? (bx[0] + bx[Nf]) / 2 : bx[0];
    const span = Nf > 0 ? Math.abs(bx[Nf] - bx[0]) : 0;
    const cx = mid * XX + s * 0.05;
    const cy = mid * XY + s * 0.04;
    let rx = (span * XX + W * ZX * 2) / 2 + s * 0.1;
    const ry0 = Math.max(s * 0.1, W * 0.42 + span * XY * 0.5);
    if (ribbon.length) rx = Math.max(rx, (ribbon[ribbon.length - 1].x * XX - cx) * 0.8 + s * 0.2);
    sh = { cx, cy, rx, ry: ry0 };
    minX = Math.min(minX, cx - rx);
    maxX = Math.max(maxX, cx + rx);
    minY = Math.min(minY, cy - ry0);
    maxY = Math.max(maxY, cy + ry0);
  }
  const m = s * 0.02;
  return {
    s, N, Nf, lz, H, W, pd, bx, by, bz, ribbon, SPP, list, rnd, pk, sh,
    box: { left: minX - m, top: minY - m, right: maxX + m, bottom: maxY + m * 1.3 },
  };
}

export function pileBox({ size, runs, loose = 0, packed = 0.6 } = {}) {
  const L = layout({ size, runs, loose, packed, seed: 1 });
  return { left: L.box.left, top: L.box.top, right: L.box.right, bottom: L.box.bottom };
}

// ----- drawing helpers --------------------------------------------------------------------------

function quad(ctx, a, b, c, d) {
  ctx.beginPath();
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(b[0], b[1]);
  ctx.lineTo(c[0], c[1]);
  ctx.lineTo(d[0], d[1]);
  ctx.closePath();
}

// A point on a sheet: `u` along it from (Xa,Ya) to (Xb,Yb), `v` across its width 0..1 about `zc`.
function onSheet(ox, oy, Xa, Ya, Xb, Yb, zc, W, u, v) {
  const X = Xa + (Xb - Xa) * u;
  const Y = Ya + (Yb - Ya) * u;
  const Z = zc + (v - 0.5) * W;
  return [ox + X * XX + Z * ZX, oy + X * XY - Y + Z * ZY];
}

// A printed bar on a sheet.
function bar(ctx, ox, oy, Xa, Ya, Xb, Yb, zc, W, u0, u1, v0, v1, fill) {
  quad(
    ctx,
    onSheet(ox, oy, Xa, Ya, Xb, Yb, zc, W, u0, v0),
    onSheet(ox, oy, Xa, Ya, Xb, Yb, zc, W, u1, v0),
    onSheet(ox, oy, Xa, Ya, Xb, Yb, zc, W, u1, v1),
    onSheet(ox, oy, Xa, Ya, Xb, Yb, zc, W, u0, v1),
  );
  ctx.fillStyle = fill;
  ctx.fill();
}

// The print on a face: the red serial, the title line and the ONE POINT band. `t` is the distance
// from the sheet's top (0 at the crease edge), because the top is what shows on a pleat.
function printOn(ctx, ox, oy, Xa, Ya, Xb, Yb, zc, W, flip, p) {
  const f = (t0, t1) => (flip ? [t0, t1] : [1 - t0, 1 - t1]);
  let [u0, u1] = f(0.07, 0.15);
  bar(ctx, ox, oy, Xa, Ya, Xb, Yb, zc, W, u0, u1, 0.16, 0.5, tone(p.accent, 1, 0.85));
  [u0, u1] = f(0.22, 0.27);
  bar(ctx, ox, oy, Xa, Ya, Xb, Yb, zc, W, u0, u1, 0.14, 0.86, tone(p.ink, 1, 0.55));
  [u0, u1] = f(0.34, 0.45);
  bar(ctx, ox, oy, Xa, Ya, Xb, Yb, zc, W, u0, u1, 0.22, 0.78, tone(p.ink, 1, 0.45));
  [u0, u1] = f(0.52, 0.55);
  bar(ctx, ox, oy, Xa, Ya, Xb, Yb, zc, W, u0, u1, 0.3, 0.7, tone(p.ink, 1, 0.35));
}

// ----- the pile ---------------------------------------------------------------------------------

export function paintPile(ctx, { x = 0, y = 0, size = 40, runs = [], loose = 0, packed = 0.6, seed = 1 } = {}) {
  const L = layout({ size, runs, loose, packed, seed });
  const out = { left: x + L.box.left, top: y + L.box.top, right: x + L.box.right, bottom: y + L.box.bottom };
  if (L.N === 0) return out;
  const { s, Nf, H, W, bx, by, bz, ribbon, SPP, rnd } = L;
  const ox = x;
  const oy = y;

  // which paper each ticket (oldest first) is, with a little tone per run and per sheet
  const paperAt = new Array(L.N);
  const runTone = [];
  {
    let i = 0;
    L.list.forEach((r, ri) => {
      const t = 1 + (rnd() - 0.5) * 0.07;
      runTone.push(t);
      for (let k = 0; k < r.n; k++) paperAt[i++] = ri;
    });
  }
  const paperFor = (i) => paperOf(L.list[paperAt[i]].paper);
  const toneFor = (i) => runTone[paperAt[i]] * (1 + (rnd() - 0.5) * 0.045);

  // soft contact shadow on the surface
  {
    const { cx: scx, cy: scy, rx, ry } = L.sh;
    ctx.save();
    ctx.translate(ox + scx, oy + scy);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, rx * 0.15, 0, 0, rx);
    g.addColorStop(0, 'rgba(0,0,0,0.5)');
    g.addColorStop(0.6, 'rgba(0,0,0,0.22)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // the panels, back to front
  const lw = Math.max(0.5, s * 0.006);
  const pxPerPanel = L.pd * XX;
  const near = Math.max(14, Math.ceil(18 / Math.max(0.5, pxPerPanel)) + 6); // panels drawn with print
  ctx.lineJoin = 'round';
  for (let k = 0; k < Nf; k++) {
    const Xa = bx[k];
    const Ya = by[k];
    const Xb = bx[k + 1];
    const Yb = by[k + 1];
    const za = bz[k];
    const zb = bz[k + 1];
    const zc = (za + zb) / 2;
    const p = paperFor(k);
    const tn = toneFor(k);
    const lit = Yb < Ya; // goes down toward the viewer: its face is turned up, lit
    const f = (lit ? 1 : 0.84) * tn;
    const A = [ox + Xa * XX + (zc - W / 2) * ZX, oy + Xa * XY - Ya + (zc - W / 2) * ZY];
    const B = [ox + Xb * XX + (zc - W / 2) * ZX, oy + Xb * XY - Yb + (zc - W / 2) * ZY];
    const C = [ox + Xb * XX + (zc + W / 2) * ZX, oy + Xb * XY - Yb + (zc + W / 2) * ZY];
    const D = [ox + Xa * XX + (zc + W / 2) * ZX, oy + Xa * XY - Ya + (zc + W / 2) * ZY];
    quad(ctx, A, B, C, D);
    ctx.fillStyle = tone(lit ? p.face : p.faceDark, lit ? f : f / 0.84 * 0.97);
    ctx.fill();
    const isNear = k >= Nf - near;
    if (isNear) {
      let done = false;
      if (k >= Nf - 2 && s >= 60) {
        const at = (u, v) => onSheet(ox, oy, Xa, Ya, Xb, Yb, zc, W, u, v);
        done = ticketLetters(ctx, at(0, 0), at(1, 0), at(0, 1), p, String(104201 + k).padStart(6, '0'));
      }
      if (!done) printOn(ctx, ox, oy, Xa, Ya, Xb, Yb, zc, W, Ya > Yb, p);
    }
    // the foot of every sheet is in its neighbours' shade, darkest at the very base
    {
      const dn = Ya > Yb;
      const al = (0.05 + 0.07 * L.pk).toFixed(2);
      bar(ctx, ox, oy, Xa, Ya, Xb, Yb, zc, W, dn ? 0.55 : 0, dn ? 1 : 0.45, 0, 1, 'rgba(10,6,0,' + al + ')');
      bar(ctx, ox, oy, Xa, Ya, Xb, Yb, zc, W, dn ? 0.8 : 0, dn ? 1 : 0.2, 0, 1, 'rgba(10,6,0,' + al + ')');
    }
    // the sheet's own edge toward the viewer's left, a lighter hairline
    ctx.strokeStyle = tone(p.edge, 1.12 * tn, k === Nf - 1 ? 0.9 : 0.6);
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(A[0], A[1]);
    ctx.lineTo(B[0], B[1]);
    ctx.stroke();
    if (pxPerPanel > 1.5 || isNear) {
      ctx.strokeStyle = tone(p.faceDark, 0.8, 0.35);
      ctx.beginPath();
      ctx.moveTo(B[0], B[1]);
      ctx.lineTo(C[0], C[1]);
      ctx.stroke();
    }
  }

  // the crease edges along the top: a lit edge, with perforation teeth and a punched hole
  for (let j = 1; j <= Nf; j += 1) {
    if (by[j] < 1) continue;
    const i = Math.min(j, L.N - 1);
    const p = paperFor(Math.max(0, i - 1));
    const zc = bz[j];
    const P0 = [ox + bx[j] * XX + (zc - W / 2) * ZX, oy + bx[j] * XY - by[j] + (zc - W / 2) * ZY];
    const P1 = [ox + bx[j] * XX + (zc + W / 2) * ZX, oy + bx[j] * XY - by[j] + (zc + W / 2) * ZY];
    const isNear = j >= Nf - near;
    ctx.strokeStyle = tone(p.edge, 1.18, isNear ? 0.95 : 0.55);
    ctx.lineWidth = Math.max(0.6, s * (isNear ? 0.012 : 0.007));
    ctx.beginPath();
    ctx.moveTo(P0[0], P0[1]);
    ctx.lineTo(P1[0], P1[1]);
    ctx.stroke();
    if (isNear && s > 22) {
      ctx.setLineDash([Math.max(0.8, s * 0.014), Math.max(0.8, s * 0.014)]);
      ctx.strokeStyle = tone(p.faceDark, 0.7, 0.6);
      ctx.lineWidth = Math.max(0.5, s * 0.006);
      ctx.beginPath();
      ctx.moveTo(P0[0], P0[1] + lw);
      ctx.lineTo(P1[0], P1[1] + lw);
      ctx.stroke();
      ctx.setLineDash([]);
      punch(ctx, (P0[0] + P1[0]) / 2, (P0[1] + P1[1]) / 2 + lw, s * 0.03);
    }
  }

  // the loose loop
  if (L.lz > 0) paintLoop(ctx, L, ox, oy, paperAt, runTone);

  // a dog-eared corner on the front sheet when there is no loop
  if (L.lz === 0 && Nf > 2) {
    const k = Nf - 1;
    const p = paperFor(k);
    const Xa = bx[k];
    const Ya = by[k];
    const Xb = bx[k + 1];
    const Yb = by[k + 1];
    const zc = (bz[k] + bz[k + 1]) / 2;
    const topV = Ya > Yb ? 0 : 1;
    const flip = topV === 0;
    const tp = (t, v) => onSheet(ox, oy, Xa, Ya, Xb, Yb, zc, W, flip ? t : 1 - t, v);
    if (s > 30) {
      const a = tp(0, 0.86);
      const b = tp(0.0, 1.0);
      const c = tp(0.16, 1.0);
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.lineTo(c[0], c[1]);
      ctx.closePath();
      ctx.fillStyle = tone(p.faceDark, 0.82, 0.9);
      ctx.fill();
      ctx.strokeStyle = tone(p.edge, 1.2, 0.8);
      ctx.lineWidth = lw;
      ctx.stroke();
    }
  }
  return out;
}

// A punched hole: dark, with a lit lower lip.
function punch(ctx, cx, cy, r) {
  if (r < 0.7) return;
  ctx.beginPath();
  ctx.ellipse(cx, cy + r * 0.3, r, r * 0.62, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx, cy, r, r * 0.62, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(18,12,8,0.85)';
  ctx.fill();
}


// Real lettering on a face, in perspective: the sheet's corners (u 0..1 along the strip, v 0..1
// across) map to a 200 by 100 unit ticket. Only worth it when the face is big enough to read.
function ticketLetters(ctx, P00, P10, P01, p, serial) {
  let ox = P00[0];
  let oy = P00[1];
  const ux = P10[0] - ox;
  const uy = P10[1] - oy;
  let vx = P01[0] - ox;
  let vy = P01[1] - oy;
  if (Math.hypot(ux, uy) < 44 || Math.hypot(vx, vy) < 16) return false;
  if (ux * vy - uy * vx < 0) {
    ox += vx;
    oy += vy;
    vx = -vx;
    vy = -vy;
  }
  ctx.save();
  ctx.transform(ux / 200, uy / 200, vx / 100, vy / 100, ox, oy);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.strokeStyle = tone(p.ink, 1, 0.3);
  ctx.lineWidth = 1.4;
  ctx.strokeRect(22, 9, 156, 82);
  ctx.fillStyle = tone(p.ink, 1, 0.82);
  ctx.font = "bold 25px 'Rockwell', 'American Typewriter', Georgia, serif";
  ctx.fillText('REC ROOM', 100, 36);
  ctx.font = "bold 14px 'Avenir Next Condensed', 'Helvetica Neue', Arial, sans-serif";
  ctx.fillText('ONE POINT', 100, 66);
  ctx.fillStyle = tone(p.accent, 1, 0.92);
  ctx.font = "bold 12px 'Courier New', monospace";
  ctx.fillText(serial, 100, 84);
  ctx.restore();
  return true;
}

// The tickets that hang off the pile in a loop: one ribbon, a quad per sample, a perforation
// line and a punched hole between tickets, and print on every ticket.
function paintLoop(ctx, L, ox, oy, paperAt, runTone) {
  const { s, Nf, W, ribbon, SPP } = L;
  const lw = Math.max(0.5, s * 0.006);
  const P = (r, v) => {
    const Z = r.z + (v - 0.5) * W;
    return [ox + r.x * XX + Z * ZX, oy + r.x * XY - r.y + Z * ZY];
  };
  for (let t = 0; t < L.lz; t++) {
    const idx = Nf + t;
    const p = paperOf(L.list[paperAt[idx]].paper);
    const tn = runTone[paperAt[idx]];
    for (let i = t * SPP; i < (t + 1) * SPP; i++) {
      const r0 = ribbon[i];
      const r1 = ribbon[i + 1];
      const th = (r0.th + r1.th) / 2;
      // outer normal (-sin, cos) against a light from the upper left
      const dot = -Math.sin(th) * -0.4 + Math.cos(th) * 0.9;
      const f = (0.78 + 0.26 * dot) * tn;
      quad(ctx, P(r0, 0), P(r1, 0), P(r1, 1), P(r0, 1));
      ctx.fillStyle = tone(p.face, f);
      ctx.fill();
      ctx.strokeStyle = tone(p.face, f, 1);
      ctx.lineWidth = 0.5;
      ctx.stroke();
    }
    // the ticket's edges and print, on the chord from its start to its end
    const a = ribbon[t * SPP];
    const b = ribbon[(t + 1) * SPP];
    const mid = ribbon[t * SPP + (SPP >> 1)];
    const chord = (u, v) => {
      // follow the curve: u picks a sample, so the print bends with the paper
      const f = u * SPP;
      const i0 = Math.min(SPP - 1, Math.floor(f));
      const r0 = ribbon[t * SPP + i0];
      const r1 = ribbon[t * SPP + i0 + 1];
      const e = f - i0;
      const m = { x: r0.x + (r1.x - r0.x) * e, y: r0.y + (r1.y - r0.y) * e, z: r0.z + (r1.z - r0.z) * e };
      return P(m, v);
    };
    const mark = (u0, u1, v0, v1, fill) => {
      quad(ctx, chord(u0, v0), chord(u1, v0), chord(u1, v1), chord(u0, v1));
      ctx.fillStyle = fill;
      ctx.fill();
    };
    if (s >= 70 && ticketLetters(ctx, chord(0, 0), chord(1, 0), chord(0, 1), p, String(104201 + idx).padStart(6, '0'))) {
      /* lettered */
    } else if (s >= 20) {
      mark(0.2, 0.5, 0.18, 0.34, tone(p.accent, 1, 0.9));
      mark(0.2, 0.84, 0.56, 0.64, tone(p.ink, 1, 0.65));
      mark(0.28, 0.78, 0.4, 0.5, tone(p.ink, 1, 0.55));
      mark(0.34, 0.7, 0.7, 0.74, tone(p.ink, 1, 0.4));
    } else {
      mark(0.2, 0.8, 0.3, 0.7, tone(p.ink, 1, 0.45));
    }
    // perforation at the start of this ticket: a dashed line, a hole
    ctx.setLineDash([Math.max(0.8, s * 0.014), Math.max(0.8, s * 0.014)]);
    ctx.strokeStyle = tone(p.faceDark, 0.65, 0.75);
    ctx.lineWidth = lw;
    const e0 = chord(0, 0);
    const e1 = chord(0, 1);
    ctx.beginPath();
    ctx.moveTo(e0[0], e0[1]);
    ctx.lineTo(e1[0], e1[1]);
    ctx.stroke();
    ctx.setLineDash([]);
    if (s > 22) {
      const h = chord(0.0, 0.5);
      punch(ctx, h[0], h[1], s * 0.03);
    }
    // edges: the lit paper edge along the near side
    ctx.strokeStyle = tone(p.edge, 1.15, 0.85);
    ctx.lineWidth = lw * 1.3;
    ctx.beginPath();
    const s0 = chord(0, 0);
    ctx.moveTo(s0[0], s0[1]);
    for (let i = 1; i <= SPP; i++) {
      const r = ribbon[t * SPP + i];
      const q = P(r, 0);
      ctx.lineTo(q[0], q[1]);
    }
    ctx.stroke();
    void a;
    void b;
    void mid;
  }
}

// ----- the brick --------------------------------------------------------------------------------

// A banded brick of 100: tickets lying flat in a block, a few sheets a little out of line, a rubber
// band across. (x, y) is the middle of its base; `size` is a ticket's long side.
export function paintBrick(ctx, { x = 0, y = 0, size = 40, paper = 'buff', angle = 0, seed = 1 } = {}) {
  const s = Math.max(6, Number(size) || 40);
  const p = paperOf(paper);
  const rnd = mulberry32((Math.floor(Number(seed)) || 1) * 104729 + 7);
  const T = s * 0.24;
  const W = s * 0.5;
  const hx = s / 2;
  const G = 4; // groups of sheets
  const P = (X, Y, Z) => [X * XX + Z * ZX, X * XY - Y + Z * ZY];

  ctx.save();
  ctx.translate(x, y);
  if (angle) ctx.rotate(angle);

  // contact shadow
  {
    const rx = (s * XX + W * ZX) * 0.62;
    ctx.save();
    ctx.translate(s * 0.05, s * 0.05);
    ctx.scale(1, 0.34);
    const g = ctx.createRadialGradient(0, 0, rx * 0.2, 0, 0, rx);
    g.addColorStop(0, 'rgba(0,0,0,0.5)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const layerStep = Math.max(0.9, s * 0.028);
  let topJX = 0;
  let topJZ = 0;
  for (let g = 0; g < G; g++) {
    const y0 = (g * T) / G;
    const y1 = ((g + 1) * T) / G;
    const jx = (rnd() - 0.5) * s * 0.03;
    const jz = (rnd() - 0.5) * s * 0.03;
    topJX = jx;
    topJZ = jz;
    const X0 = -hx + jx;
    const X1 = hx + jx;
    const Z0 = -W / 2 + jz;
    const Z1 = W / 2 + jz;
    const tg = 0.96 + rnd() * 0.06;
    // the left-hand side (the long edge toward the viewer): layers
    quad(ctx, P(X0, y0, Z0), P(X1, y0, Z0), P(X1, y1, Z0), P(X0, y1, Z0));
    ctx.fillStyle = tone(p.faceDark, 0.92 * tg);
    ctx.fill();
    // the +X end
    quad(ctx, P(X1, y0, Z0), P(X1, y0, Z1), P(X1, y1, Z1), P(X1, y1, Z0));
    ctx.fillStyle = tone(p.faceDark, 0.78 * tg);
    ctx.fill();
    // fine layer lines on both
    ctx.lineWidth = 0.5;
    for (let yy = y0 + layerStep / 2; yy < y1; yy += layerStep) {
      ctx.strokeStyle = tone(p.edge, 1.2, 0.55);
      ctx.beginPath();
      const a = P(X0, yy, Z0);
      const b = P(X1, yy, Z0);
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
      ctx.strokeStyle = tone(p.faceDark, 0.55, 0.45);
      ctx.beginPath();
      const c = P(X1, yy, Z0);
      const d = P(X1, yy, Z1);
      ctx.moveTo(c[0], c[1]);
      ctx.lineTo(d[0], d[1]);
      ctx.stroke();
    }
    // top
    quad(ctx, P(X0, y1, Z0), P(X1, y1, Z0), P(X1, y1, Z1), P(X0, y1, Z1));
    ctx.fillStyle = tone(p.face, tg);
    ctx.fill();
    ctx.strokeStyle = tone(p.edge, 1.2, 0.8);
    ctx.lineWidth = Math.max(0.5, s * 0.01);
    ctx.stroke();
  }

  // print on the top sheet and the corner bites of the perforation
  const X0 = -hx + topJX;
  const X1 = hx + topJX;
  const Z0 = -W / 2 + topJZ;
  const Z1 = W / 2 + topJZ;
  const sheetPt = (u, v) => P(X0 + (X1 - X0) * u, T, Z0 + (Z1 - Z0) * v);
  const pbar = (u0, u1, v0, v1, fill) => {
    quad(ctx, sheetPt(u0, v0), sheetPt(u1, v0), sheetPt(u1, v1), sheetPt(u0, v1));
    ctx.fillStyle = fill;
    ctx.fill();
  };
  if (s >= 50 && ticketLetters(ctx, sheetPt(0, 0), sheetPt(1, 0), sheetPt(0, 1), p, '104201')) {
    /* lettered */
  } else if (s >= 16) {
    pbar(0.2, 0.8, 0.13, 0.27, tone(p.ink, 1, 0.5));
    pbar(0.26, 0.74, 0.4, 0.56, tone(p.ink, 1, 0.55));
    pbar(0.14, 0.34, 0.7, 0.86, tone(p.accent, 1, 0.8));
    pbar(0.4, 0.86, 0.74, 0.8, tone(p.ink, 1, 0.4));
    ctx.setLineDash([Math.max(0.7, s * 0.016), Math.max(0.7, s * 0.016)]);
    ctx.strokeStyle = tone(p.faceDark, 0.7, 0.55);
    ctx.lineWidth = 0.5;
    for (const u of [0.12, 0.88]) {
      const a = sheetPt(u, 0);
      const b = sheetPt(u, 1);
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }
  if (s >= 14) {
    const r = Math.max(0.8, s * 0.03);
    for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const c = sheetPt(u, v);
      ctx.beginPath();
      ctx.ellipse(c[0], c[1], r, r * 0.65, 0, 0, Math.PI * 2);
      ctx.fillStyle = tone(p.faceDark, 0.62, 0.9);
      ctx.fill();
    }
  }

  // the rubber band: across the top and down the near long side
  const bu0 = 0.44;
  const bu1 = 0.44 + Math.max(0.07, 1.6 / s * 3);
  const e = s * 0.012;
  const bandTop = [
    P(X0 + (X1 - X0) * bu0, T + e, Z0 - e),
    P(X0 + (X1 - X0) * bu1, T + e, Z0 - e),
    P(X0 + (X1 - X0) * bu1, T + e, Z1 + e),
    P(X0 + (X1 - X0) * bu0, T + e, Z1 + e),
  ];
  const bxA = X0 + (X1 - X0) * bu0;
  const bxB = X0 + (X1 - X0) * bu1;
  const bandSide = [P(bxA, -e, Z0 - e), P(bxB, -e, Z0 - e), P(bxB, T + e, Z0 - e), P(bxA, T + e, Z0 - e)];
  // a soft shadow of the band on the paper
  ctx.save();
  ctx.translate(0.6, 0.9);
  quad(ctx, bandTop[0], bandTop[1], bandTop[2], bandTop[3]);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fill();
  ctx.restore();
  quad(ctx, bandSide[0], bandSide[1], bandSide[2], bandSide[3]);
  ctx.fillStyle = tone(p.band, 0.8);
  ctx.fill();
  quad(ctx, bandTop[0], bandTop[1], bandTop[2], bandTop[3]);
  ctx.fillStyle = tone(p.band, 1);
  ctx.fill();
  ctx.strokeStyle = tone(p.band, 1.4, 0.7);
  ctx.lineWidth = 0.6;
  const m0 = P((bxA + bxB) / 2, T + e, Z0 - e);
  const m1 = P((bxA + bxB) / 2, T + e, Z1 + e);
  ctx.beginPath();
  ctx.moveTo(m0[0], m0[1]);
  ctx.lineTo(m1[0], m1[1]);
  ctx.stroke();

  ctx.restore();
}
