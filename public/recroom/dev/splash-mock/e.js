// E. Stripes: three broad stripes sweep across, thin down to lines and uncover the wordmark, then go up into the band.
import { drawWord, drawBar, drawEdge, land, handOver, openSize, lockup, span, mix, bezier, smooth } from './parts.js';

const SWEEP = bezier(0.5, 0, 0.12, 1), THIN = bezier(0.7, 0, 0.14, 1), GO = 1020;

export default {
  id: 'E', name: 'Stripes', ms: 1780,
  layout(c) {
    const L = lockup(c, c.W / 2, c.H * 0.485, openSize(c, 0.62)), h = L.em * 0.62, top = L.y + L.em * 0.5 - h * 1.5;
    return { L, h, top, wide: L.bars.map((b) => ({ ...b, x: 0, w: c.W, r: 0 })) };
  },
  draw(c, v, t) {
    const { L, h, top } = v;
    if (t >= GO - 60) land(c, { ...L, bars: v.wide }, t, GO, 580);
    else {
      drawEdge(c, c.H);
      const slant = 24, lean = Math.tan(slant * Math.PI / 180) * h * 3 + 4;
      let cut = c.H;
      for (let i = 0; i < 3; i++) {
        const u = SWEEP(span(t, 40 + i * 95, 400)), d = THIN(span(t, 500 + (2 - i) * 38, 400));
        const y = mix(top + i * h, L.bars[i].y, d), hh = mix(h + (i < 2 ? 0.5 : 0), L.bars[i].h, d);
        // from the left, right, left: the leading end is cut on a slant
        const w = (c.W + lean * 2) * u, x = i === 1 ? c.W + lean - w : -lean;
        drawBar(c, i, { x, y, w, h: hh }, 1, i === 1 ? -slant * (1 - d) : -slant * (1 - d));
        if (i === 0) cut = y;
      }
      const rise = THIN(span(t, 500, 460));
      drawWord(c, L.x, L.y + L.em * 0.22 * (1 - rise), L.k, t > 480 ? 1 : 0, rise < 1 ? cut : null);
    }
    handOver(c, t, this.ms);
  },
};
