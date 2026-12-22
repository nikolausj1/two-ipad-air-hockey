// B. Line-up: the seven machines drop in under the lockup one after another, then fall away as the green goes up.
import { lockup, lockupIn, land, handOver, openSize, makeStage, setItem, lens, orbit, outline, makeGlows, drawGlow, span, outBack, outBounce, outCubic, smooth, clamp, DEG, SHOWROOM } from './parts.js';

const IN = 400, STEP = 70, DROP = 470, OUT = 1500, GO = 1500;
const PITCH = 24 * DEG, CAM = orbit([0, 0, 0], 16, PITCH, 20);
const ROWS = {
  one: [['shuffleboard', 'darts', 'alley', 'hoops', 'bowling', 'cornhole', 'airhockey']],
  two: [['darts', 'hoops', 'alley'], ['shuffleboard', 'bowling', 'cornhole', 'airhockey']],
  three: [['darts', 'hoops'], ['bowling', 'alley', 'cornhole'], ['shuffleboard', 'airhockey']],
};

export default {
  id: 'B', name: 'Line-up', ms: 2400, needs3d: true,
  layout(c) {
    const wide = c.W > c.H, small = Math.min(c.W, c.H) < 500;
    const rows = ROWS[wide ? 'one' : small ? 'three' : 'two'];
    const cam = lens(c, CAM), side = c.W * (wide ? 0.03 : 0.04), k = openSize(c), place = {}, em = c.home.fs * k;
    // each row is as tall as its machines come out at their width; then the lockup and the rows are centred as one group
    let fit = rows.map((row) => {
      const cellW = Math.min((c.W - side * 2) / row.length, c.H * 0.4), cap = cellW * (wide ? 1.9 : 1.32);
      const list = row.map((id, i) => {
        const x = i - (row.length - 1) / 2, turn = Math.abs(x) < 0.1 ? -0.5 : -Math.sign(x) * 0.55, o = outline(c.minis.model(id), turn, PITCH);
        return { id, turn, o, x: x * cellW, k: Math.min((cellW * 1.02) / o.w, cap / o.h) };
      });
      return { list, h: Math.max(...list.map((q) => q.k * q.o.h)) };
    });
    const gap = c.H * (wide ? 0.09 : 0.05), sum = () => fit.reduce((a, r) => a + r.h + gap, em * 1.45), most = c.H * (wide ? 0.8 : small ? 0.75 : 0.84);
    const z = Math.min(1, (most - em * 1.45 - gap * rows.length) / (sum() - em * 1.45 - gap * rows.length));
    fit = fit.map((r) => ({ h: r.h * z, list: r.list.map((q) => ({ ...q, k: q.k * z })) }));
    const head = (c.H - sum()) / 2 - c.H * 0.015, L = lockup(c, c.W / 2, head + em * 0.7, k), top = L.bottom, foot = head + sum();
    let base = top, n = 0;
    for (const r of fit) {
      base += gap + r.h;
      for (const q of r.list) {
        const px = c.W / 2 + q.x - ((q.o.x0 + q.o.x1) / 2) * q.k, pos = cam.floor(px, base + q.o.y0 * q.k);
        place[q.id] = { pos, s: q.k / cam.project(pos).scale, turn: q.turn, n: n++, out: Math.abs(q.x) / c.W };
      }
    }
    const gw = c.W * 1.15, gh = (foot - top) * 1.5;
    const [pool] = makeGlows(c, [{ w: gw, h: gh, bg: 'radial-gradient(closest-side, rgba(255,226,160,.26), rgba(150,200,150,.11) 52%, transparent)' }]);
    return { L, place, pool, px: c.W / 2 - gw / 2, py: (top + foot) / 2 - gh / 2, ids: Object.keys(place) };
  },
  stage: (c) => makeStage(c, { items: c.ids.map((id) => ({ id, game: id, scale: 1 })), camera: CAM, light: SHOWROOM, floor: 'shadow' }),
  draw(c, v, t) {
    if (t < GO - 80) lockupIn(c, v.L, t); else land(c, v.L, t, GO, 720);
    drawGlow(v.pool, v.px, v.py, 1, smooth(span(t, IN - 60, 420)) * (1 - smooth(span(t, OUT + 60, 420))));
    for (const id of v.ids) {
      const p = v.place[id], u = span(t, IN + p.n * STEP, DROP), w = span(t, OUT + p.out * 200, 520) * 1.15;
      const drop = 0.42 * (1 - outBounce(u)), fall = w > 0 ? 1.9 * w - 8.5 * w * w : 0;
      const spin = -1.1 * (1 - outCubic(u)) + Math.max(0, t - IN - p.n * STEP) * 0.00022 - 0.16 + w * w * 1.6 * -Math.sign(p.turn);
      setItem(c.stage, id, id === c.ids[0], {
        pos: [p.pos[0], drop + fall, p.pos[2]], yaw: p.turn + spin * Math.sign(-p.turn),
        scale: p.s * (u > 0 ? outBack(clamp(u * 1.5), 1.2) : 0) * (1 - 0.35 * w * w),
      });
    }
    handOver(c, t, this.ms);
  },
};
