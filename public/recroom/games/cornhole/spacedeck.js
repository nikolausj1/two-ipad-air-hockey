// Cornhole, the Cosmic board's paint: a piece of space in fluorescent paint on plywood. The hole is the
// dark heart of a spiral galaxy whose arms sweep down the deck through nebula cloud and spattered
// stars. It is paint, not a picture of the sky: the clouds are laid in flat, soft-edged coats, one
// over the other, the stars are flicked off a brush, and nothing in it moves. Painted once, seeded.
//
//   paintSpaceDeck(geo, F, scheme, w, h)   what the violet light shows (board.js paintDeck)
//   paintSpaceGlow(geo, F, scheme, w, h)   what fluoresces (board.js paintGlow)
// Both have x across and row 0 the board's front edge.
//
// The coats are kept well under a bag's brightness, and calmest where bags land, so all six cosmic bags
// read on it; only the ring, the trim and the galaxy's first turn are at full strength.

import { rng, canvas2d, fbm2 } from '../../gl/kit.js';

const TAU = Math.PI * 2;
const sst = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
// a coat of paint: a soft-edged step instead of a smooth ramp
const coats = (v, n) => { const k = v * n, i = Math.floor(k); return (i + sst(0.3, 0.7, k - i)) / n; };

const CYAN = [0.1, 0.78, 1.0], MAG = [1.0, 0.16, 0.72], VIO = [0.4, 0.17, 1.0], PALE = [1.0, 0.86, 0.98];

// the galaxy: which way its arms leave the hole, how tightly they wind, and how much shorter it is measured up the deck (so it is drawn longer)
const ARM = 1.9, WIND = 2.7, STRETCH = 0.78;
let kept = null; // the clouds, shared by the two canvases

function clouds(F, holeR) {
  if (kept && kept.key === holeR) return kept.cv;
  const w = 320, h = 640;
  const cv = canvas2d(w, h);
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let j = 0, o = 0; j < h; j++) {
    const s = ((j + 0.5) / h) * F.len;
    for (let i = 0; i < w; i++, o += 4) {
      const x = ((i + 0.5) / w - 0.5) * F.w;
      const dx = x, dy = (s - F.sh) * STRETCH;
      const r = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
      const n1 = fbm2(x * 5.2 + 11, s * 5.2 + 3, 5, 4) - 0.5;
      const n2 = fbm2(x * 3.1 + 40, s * 3.1 + 17, 9, 3) - 0.5;
      const n3 = fbm2(x * 15 + n1 * 3, s * 15 + n2 * 3, 21, 3) - 0.5;
      // two arms, wound logarithmically out of the hole, their edges feathered by the noise
      const ph = 2 * (a + WIND * Math.log(r / holeR + 0.1)) + ARM + n1 * 1.9 + n3 * 0.8;
      let arm = 0.5 + 0.5 * Math.cos(ph);
      arm = Math.pow(arm, 2.1);
      const lane = Math.pow(0.5 + 0.5 * Math.cos(ph + 1.5), 5); // the dark dust on an arm's inner side
      const fall = Math.exp(-(r - holeR) * 1.35);
      let e = arm * (0.3 + 0.76 * fall) * (0.72 + 1.5 * (n3 + n1 * 0.6) + 0.25) * (1 - 0.7 * lane);
      e += 0.55 * Math.exp(-(r - holeR) * 13); // the light round the heart
      // nebula off the arms, low down the board
      const neb = Math.max(0, n2 * 2.2 + n3 * 0.7 + 0.12) * sst(0.25, 0.75, r);
      e += neb * 0.36;
      e = Math.max(0, Math.min(1.15, e));
      e = 0.45 * e + 0.55 * coats(e, 5);
      // near the heart pale and pink, then magenta, violet, and cyan where the noise says
      const cy = sst(-0.05, 0.16, n2 + (r > 0.5 ? 0.05 : -0.05) + dx * 0.25);
      const vi = sst(-0.14, 0.1, -n1 + 0.02);
      const hot = Math.exp(-(r - holeR) * 9);
      for (let k = 0; k < 3; k++) {
        let c = MAG[k] * (1 - vi) + VIO[k] * vi;
        c = c * (1 - cy) + CYAN[k] * cy * 0.86;
        c = c * (1 - hot * 0.55) + PALE[k] * hot * 0.55;
        const base = [0.035, 0.018, 0.085][k];
        d[o + k] = 255 * Math.min(1, base + c * e * 0.78);
      }
      d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  kept = { key: holeR, cv };
  return cv;
}

const css = (c, k, a = 1) => `rgba(${Math.round(c[0] * 255 * k)}, ${Math.round(c[1] * 255 * k)}, ${Math.round(c[2] * 255 * k)}, ${a})`;

function paint(geo, F, scheme, w, h, k, halo) {
  const cv = canvas2d(w, h);
  const ctx = cv.getContext('2d');
  const kx = w / F.w, ks = h / F.len;
  const hx = w / 2, hy = F.sh * ks, hr = geo.holeR * kx;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(clouds(F, geo.holeR), 0, 0, w, h);
  if (k < 1) { ctx.fillStyle = `rgba(4, 2, 12, ${1 - k})`; ctx.fillRect(0, 0, w, h); }
  // the arms' own stars: fine spatter along each, thicker toward the heart
  const Q = rng(4021);
  for (let i = 0; i < 1500; i++) {
    const r = geo.holeR * (1.25 + 8.5 * Math.pow(Q(), 1.5));
    const a = -(ARM / 2) - WIND * Math.log(r / geo.holeR + 0.1) + (Q() < 0.5 ? Math.PI : 0) + (Q() + Q() + Q() - 1.5) * 0.55;
    const x = Math.cos(a) * r, s = F.sh + (Math.sin(a) * r) / STRETCH;
    if (Math.abs(x) > F.w / 2 - 0.03 || s < 0.03 || s > F.len - 0.03) continue;
    ctx.fillStyle = css(Q() < 0.6 ? [0.85, 0.93, 1] : [1, 0.78, 0.95], k, 0.25 + 0.6 * Q());
    ctx.beginPath();
    ctx.arc((x + F.w / 2) * kx, s * ks, (0.0006 + 0.0011 * Q() * Q()) * kx, 0, TAU);
    ctx.fill();
  }
  // the stars: flicked off a brush, so in loose drifts, round where they are small and a little drawn out
  // where they are big; a few by hand with four points
  const R = rng(1977);
  const cols = [[0.82, 0.92, 1], [1, 1, 1], [1, 0.8, 0.95], [0.6, 0.95, 1]];
  for (let i = 0; i < 620; i++) {
    const t = R();
    let x = R() * F.w, s = R() * F.len;
    if (t < 0.45) { // a drift of spatter across the board
      const u = R() * 1.3 - 0.15;
      x = u * F.w + (R() + R() - 1) * 0.1;
      s = 0.16 + u * 0.5 + (R() + R() - 1) * 0.16;
    }
    const m = Math.pow(R(), 5);
    const r = (0.0007 + 0.0024 * m) * kx;
    const c = cols[(R() * 4) | 0], a = 0.35 + 0.6 * R();
    ctx.fillStyle = css(c, k, a);
    ctx.beginPath();
    ctx.ellipse(x * kx, s * ks, r, r * (1 + 0.5 * m * R()), R() * TAU, 0, TAU);
    ctx.fill();
  }
  const spark = (x, s, r, c) => {
    const X = (x + F.w / 2) * kx, Y = s * ks, q = r * kx;
    ctx.fillStyle = css(c, k);
    ctx.shadowColor = css(c, k, 0.9);
    ctx.shadowBlur = halo ? q * 0.5 : 0;
    ctx.beginPath();
    ctx.moveTo(X, Y - q);
    for (const [ex, ey] of [[q * 0.72, 0], [0, q], [-q * 0.72, 0], [0, -q]]) ctx.quadraticCurveTo(X, Y, X + ex, Y + ey);
    ctx.fill();
    ctx.shadowBlur = 0;
  };
  for (const [x, s, r, c] of [[-0.215, 0.17, 0.022, 1], [0.2, 0.36, 0.015, 3], [-0.2, 0.62, 0.016, 2], [0.225, 0.74, 0.02, 1], [0.05, 0.12, 0.011, 2], [-0.06, 0.45, 0.01, 1], [-0.235, 1.12, 0.014, 3], [0.22, 1.13, 0.012, 1]]) spark(x, s, r, cols[c]);

  // the trim: a line round the edge, a thinner one inside it, and the ring round the hole. The deck is
  // kept dark beside each so they stand clear of the clouds.
  const [edge, inner] = scheme.bands;
  const glow = (c, px) => { ctx.shadowColor = css(c, k, 0.9); ctx.shadowBlur = halo ? px : 0; };
  const m = 0.012 * kx, m2 = 0.03 * kx;
  ctx.lineJoin = 'round';
  const g = 0.05 * kx;
  for (const [x0, y0, x1, y1, W, H] of [[0, 0, g, 0, g, h], [w, 0, w - g, 0, g, h], [0, 0, 0, g, w, g], [0, h, 0, h - g, w, g]]) {
    const lg = ctx.createLinearGradient(x0, y0, x1, y1);
    lg.addColorStop(0, 'rgba(5, 2, 14, 0.95)');
    lg.addColorStop(0.65, 'rgba(5, 2, 14, 0.7)');
    lg.addColorStop(1, 'rgba(5, 2, 14, 0)');
    ctx.fillStyle = lg;
    ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), W, H);
  }
  ctx.strokeStyle = css(edge, k);
  ctx.lineWidth = 0.013 * kx;
  glow(edge, 0.014 * kx);
  ctx.strokeRect(m, m, w - 2 * m, h - 2 * m);
  ctx.strokeStyle = css(inner, k, 0.85);
  ctx.lineWidth = 0.004 * kx;
  glow(inner, 0.008 * kx);
  ctx.strokeRect(m2, m2, w - 2 * m2, h - 2 * m2);
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(5, 2, 14, 0.8)';
  ctx.lineWidth = 0.02 * kx;
  ctx.beginPath();
  ctx.arc(hx, hy, hr + 0.03 * kx, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = css(scheme.ring, k);
  ctx.lineWidth = 0.02 * kx;
  glow(scheme.ring, 0.03 * kx);
  ctx.beginPath();
  ctx.arc(hx, hy, hr + 0.014 * kx, 0, TAU);
  ctx.stroke();
  ctx.shadowBlur = 0;
  return cv;
}

export const paintSpaceDeck = (geo, F, scheme, w, h) => paint(geo, F, scheme, w, h, 0.6, false);
export const paintSpaceGlow = (geo, F, scheme, w, h) => paint(geo, F, scheme, w, h, 1, true);
