// D. Lights on: the room's lamps come on over seven machines along the back wall; the wordmark is the sign.
// The wall is the page's own flat green (so it starts as the launch screen exactly), lit by CSS pools of
// light; the floor, the skirting, the lamps and the machines are real 3D.
import { planeGeometry, boxGeometry, latheGeometry, cylinderGeometry, transformGeometry, mergeGeometry, canvas2d, rng, mat4 } from '../../gl/kit.js';
import { lockup, lockupIn, land, handOver, openSize, makeStage, setItem, lens, orbit, makeGlows, drawGlow, drawBar, span, mix, outExpo, smooth, clamp, bezier, DEG } from './parts.js';

const DIM = 380, ON = 560, GAP = 85, GO = 1780, FOV = 26;
const UP = mat4.rotateX(-Math.PI / 2);
const PUSH = bezier(0.35, 0, 0.3, 1);
const SIZE = { shuffleboard: 0.86, darts: 1.05, bowling: 0.6, cornhole: 0.92, alley: 0.66, hoops: 0.86, airhockey: 0.86 };
const WIDE = [['shuffleboard', 'darts', 'alley', 'hoops', 'bowling', 'cornhole', 'airhockey']];
const TALL = [['darts', 'hoops', 'alley'], ['shuffleboard', 'bowling', 'cornhole', 'airhockey']];
const lamps = { lit: [] };

function paintFloor() {
  const N = 1024, cv = canvas2d(N, N), x = cv.getContext('2d'), R = rng(7), cols = 10, w = N / cols;
  for (let i = 0; i < cols; i++) {
    const j1 = R() * N * 0.5, j2 = j1 + N * (0.3 + R() * 0.35);        // two boards to a column, joined up where the picture repeats
    for (const [a, b] of [[j1, j2], [j2, j1 + N]]) {
      x.fillStyle = `hsl(${23 + R() * 6} ${42 + R() * 10}% ${25 + R() * 8}%)`;
      for (const y of [a, a - N]) x.fillRect(i * w + 1, y + 1, w - 2, b - a - 2);
    }
    for (let k = 0; k < 30; k++) {
      const gx = i * w + 4 + R() * (w - 8);
      x.strokeStyle = R() < 0.6 ? `rgba(50,24,8,${0.06 + R() * 0.12})` : `rgba(225,160,90,${0.04 + R() * 0.08})`;
      x.lineWidth = 0.7 + R() * 1.4;
      x.beginPath(); x.moveTo(gx, 0); x.bezierCurveTo(gx + R() * 5, N * 0.3, gx - R() * 5, N * 0.7, gx, N); x.stroke();
    }
  }
  return cv;
}

function room(lampAt) {
  const T = mat4.translate, floor = planeGeometry(26, 14);
  for (let i = 0; i < floor.uv.length; i += 2) { floor.uv[i] *= 26 / 1.6; floor.uv[i + 1] *= 14 / 3.2; }
  const materials = {
    floor: { map: paintFloor(), repeat: true, rough: 0.5, coat: 0.35, shadow: false },
    skirt: { color: [0.2, 0.11, 0.06], rough: 0.5, coat: 0.3, shadow: false },
    brass: { color: [0.86, 0.66, 0.3], metal: 1, rough: 0.3, shadow: false },
  };
  const parts = [
    { geometry: transformGeometry(floor, mat4.mul(T(0, 0, 6.98), UP)), material: 'floor' },
    { geometry: transformGeometry(boxGeometry(26, 0.14, 0.04), T(0, 0.07, 0)), material: 'skirt' },
  ];
  const metal = [];
  lampAt.forEach(([x, y], i) => {
    metal.push(transformGeometry(latheGeometry([[0.15, 0], [0.14, 0.03], [0.05, 0.14], [0.03, 0.2]], 24), mat4.mul(T(x, y, 0.3), UP)));
    metal.push(transformGeometry(cylinderGeometry(0.012, 0.3, 8), T(x, y + 0.19, 0)));
    materials['bulb' + i] = { color: [1, 0.92, 0.75], rough: 0.5, emissive: [5, 3.4, 1.6], shadow: false };
    parts.push({ geometry: transformGeometry(latheGeometry([[0.001, -0.035], [0.05, -0.02], [0.075, 0.01], [0.001, 0.03]], 16), mat4.mul(T(x, y, 0.3), UP)), material: 'bulb' + i });
  });
  parts.push({ geometry: mergeGeometry(metal), material: 'brass' });
  return {
    id: 'splashroom', live: true, loop: 1, rest: 0, materials, parts,
    bounds: { min: [-1, 0, 0], max: [1, 0.1, 1] },          // only used to fit the shadow map: keep it on the machines
    pose(_, out) { lampAt.forEach((p, i) => out.glow('bulb' + i, lamps.lit[i] || 0)); },
  };
}

const light = (k) => ({
  key: { dir: [-0.18, 0.92, 0.5], color: [2.5 * k, 1.95 * k, 1.3 * k] }, rim: { dir: [0.6, 0.5, -0.5], color: [0.9 * k, 0.65 * k, 0.4 * k] },
  sky: [0.02 + 0.27 * k, 0.045 + 0.225 * k, 0.04 + 0.2 * k], ground: [0.01 + 0.16 * k, 0.015 + 0.1 * k, 0.012 + 0.06 * k], env: 'warm', envGain: 0.05 + 0.85 * k, shadow: 0.5, soft: 0.1,
});

export default {
  id: 'D', name: 'Lights on', ms: 2600, needs3d: true, perShape: true,
  // Where everything stands depends on the screen's shape: one row on a wide screen, two ranks on a tall one.
  plan(c) {
    const wide = c.W > c.H, rows = wide ? WIDE : TALL, put = {};
    let half = 0;
    rows.forEach((row, r) => {
      const gap = wide ? 0.2 : r ? 0.24 : 0.5, box = row.map((id) => { const b = c.minis.model(id).bounds; return (b.max[0] - b.min[0]) * SIZE[id]; });
      const total = box.reduce((a, b) => a + b, 0) + gap * (row.length - 1);
      half = Math.max(half, total / 2);
      let x = -total / 2;
      row.forEach((id, i) => {
        const b = c.minis.model(id).bounds, s = SIZE[id], cx = x + box[i] / 2, hung = id === 'darts';
        x += box[i] + gap;
        put[id] = { s, yaw: hung ? 0 : clamp(-cx * 0.07, -0.26, 0.26), pos: [cx - ((b.min[0] + b.max[0]) / 2) * s, hung ? 0.82 : 0, (r ? 3.0 : 0.08) - b.min[2] * s], cx, r };
      });
    });
    const xs = wide ? [-0.86, -0.43, 0, 0.43, 0.86].map((k) => k * half) : [-0.8, 0, 0.8].map((k) => k * half * 0.86);
    return { wide, put, half, lampAt: xs.map((x) => [x, wide ? 2.5 : 2.55]) };
  },
  stage(c) {
    const p = (c.plan = this.plan(c));
    const s = makeStage(c, { items: c.ids.map((id) => ({ id, game: id, pos: p.put[id].pos, yaw: p.put[id].yaw, scale: p.put[id].s })), extras: [room(p.lampAt)], camera: orbit([0, 1, 1], 12, 0.2, FOV), light: light(1), floor: 'none' });
    return s;
  },
  layout(c) {
    const p = c.plan, tan = Math.tan((FOV * DEG) / 2), asp = c.W / c.H;
    const pitch = (p.wide ? 13 : 23) * DEG, near = p.half / (tan * asp);
    let dist = near;
    // aim so the skirting sits at a set height on the screen
    let ty = 1.5;
    const want = c.H * (p.wide ? 0.66 : 0.6), cam = (d, y) => orbit([0, y, 0], d, pitch, FOV);
    const aim = () => { for (let i = 0; i < 6; i++) ty += (want - lens(c, cam(dist, ty)).project([0, 0, 0]).y) / (c.H / 2 / tan / dist) / Math.cos(pitch); };
    // then step back until every machine is inside the picture
    const inside = () => {
      const e = lens(c, cam(dist, ty));
      return c.ids.every((id) => {
        const o = p.put[id], b = c.minis.model(id).bounds, ca = Math.cos(o.yaw) * o.s, sa = Math.sin(o.yaw) * o.s;
        return [0, 1, 2, 3].every((i) => { const x = i & 1 ? b.max[0] : b.min[0], z = i & 2 ? b.max[2] : b.min[2], s = e.project([o.pos[0] + ca * x + sa * z, o.pos[1], o.pos[2] - sa * x + ca * z]); return Math.abs(s.x - c.W / 2) < c.W * 0.475 && s.y < c.H * 0.95; });
      });
    };
    aim();
    for (let i = 0; i < 60 && !inside(); i++) { dist *= 1.02; aim(); }
    const cy = c.H * (p.wide ? 0.17 : 0.19), gw = 340, gh = 420;
    const pools = makeGlows(c, p.lampAt.map(() => ({ w: gw, h: gh, bg: 'radial-gradient(50% 62% at 50% 20%, rgba(255,214,140,.5), rgba(255,206,130,.2) 40%, transparent 100%)', mask: 'linear-gradient(transparent 12%, #000 19%)' })));
    return { p, cam: (d) => cam(d, ty), dist, cy, k: openSize(c, p.wide ? 0.4 : 0.6), pools, gw, gh };
  },
  draw(c, v, t) {
    const { p } = v, q = mix(1.13, 1, PUSH(span(t, DIM, GO + 500 - DIM))), d = v.dist * q, cam = v.cam(d), eye = lens(c, cam);
    c.stage.camera(cam);
    // the sign keeps its place on the wall as the camera comes in
    const L = lockup(c, c.W / 2, c.H / 2 + (v.cy - c.H / 2) / q, v.k / q);
    const n = p.lampAt.length, order = (i) => Math.abs(i - (n - 1) / 2);
    let all = 0;
    p.lampAt.forEach((_, i) => {
      const t0 = ON + order(i) * GAP * 1.5 + (i > n / 2 ? GAP * 0.5 : 0), a = span(t, t0, 45), b = span(t, t0 + 95, 190);
      lamps.lit[i] = b > 0 ? mix(0.3, 1, smooth(b)) : a * 0.75;          // strikes, dips, holds
      all += lamps.lit[i] / n;
    });
    const off = 1 - smooth(span(t, GO + 60, 420));
    p.lampAt.forEach(([x, y], i) => {
      const s = eye.project([x, y, 0]), k = (s.scale * 2.1) / v.gw;
      drawGlow(v.pools[i], s.x - (v.gw * k) / 2, s.y - v.gh * k * 0.16, k, lamps.lit[i] * off);
    });
    c.stage.set({ light: light(all) });
    c.canvas.style.opacity = smooth(span(t, DIM, 170)) * off;
    if (t < GO - 80) {
      lockupIn(c, L, t);
      // the stripes run out along the wall as the lamps come on
      if (t > ON) for (let i = 0; i < 3; i++) {
        const u = outExpo(span(t, ON + 60 + i * 60, 620)), b = L.bars[i];
        drawBar(c, i, { ...b, x: mix(b.x, 0, u), w: mix(b.w, c.W, u), r: b.r * (1 - u) });
      }
    } else land(c, { ...L, bars: L.bars.map((b) => ({ ...b, x: 0, w: c.W, r: 0 })) }, t, GO, 640);
    handOver(c, t, this.ms);
  },
};
