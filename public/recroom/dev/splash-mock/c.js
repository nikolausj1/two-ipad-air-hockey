// C. Turntable: one machine, large, turning on a lit stand under the lockup. A different one each time.
import { cylinderGeometry, latheGeometry, transformGeometry, mergeGeometry, mat4 } from '../../gl/kit.js';
import { lockup, lockupIn, land, handOver, openSize, makeStage, setItem, lens, orbit, makeGlows, drawGlow, span, mix, outBack, outCubic, inCubic, smooth, clamp, DEG, SHOWROOM } from './parts.js';

const ON = 420, OUT = 1620, GO = 1620, PITCH = 17 * DEG, FOV = 20, R = 1, TH = 0.11;
const UP = mat4.rotateX(-Math.PI / 2);
const table = { y: 0, turn: 0, k: 0, lit: 0 };     // what the stand's pose reads

// The stand: a lacquered green disc with a brass lip and a ring of bulbs, which show it turning.
function stand() {
  const bulbs = [];
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2;
    bulbs.push(transformGeometry(latheGeometry([[0.001, -0.02], [0.018, -0.01], [0.022, 0], [0.018, 0.01], [0.001, 0.02]], 10), mat4.mul(mat4.translate(Math.sin(a) * (R + 0.004), TH * 0.48, Math.cos(a) * (R + 0.004)), UP)));
  }
  const part = (geometry, material) => ({ geometry, material, node: 'top' });
  return {
    id: 'stand', live: true, loop: 1, rest: 0,
    bounds: { min: [-R, 0, -R], max: [R, TH, R] },
    materials: {
      deck: { color: [0.05, 0.2, 0.145], rough: 0.85 },
      lip: { color: [0.86, 0.66, 0.3], metal: 1, rough: 0.28 },
      bulb: { color: [1, 0.9, 0.7], rough: 0.4, emissive: [2.6, 1.7, 0.7], shadow: false },
    },
    parts: [
      part(transformGeometry(cylinderGeometry(R, TH, 96), UP), 'deck'),
      part(transformGeometry(mergeGeometry([[0, 0.016], [TH - 0.014, 0.018]].map(([y, h]) => transformGeometry(latheGeometry([[R - 0.03, 0], [R + 0.012, 0], [R + 0.012, h], [R - 0.03, h]], 96), mat4.translate(0, 0, y)))), UP), 'lip'),
      part(mergeGeometry(bulbs), 'bulb'),
    ],
    pose(_, out) {
      const m = out.node('top'), k = table.k, a = Math.cos(table.turn) * k, b = Math.sin(table.turn) * k;
      m[0] = a; m[2] = -b; m[5] = k; m[8] = b; m[10] = a; m[13] = table.y;
      out.glow('bulb', table.lit);
    },
  };
}

export default {
  id: 'C', name: 'Turntable', ms: 2500, needs3d: true,
  layout(c) {
    const wide = c.W > c.H, L = lockup(c, c.W / 2, c.H * (wide ? 0.2 : 0.23), openSize(c));
    // the stand's width and the room above it set the camera; the picture is centred by aiming off the stand
    const floorY = c.H * (wide ? 0.86 : 0.76), room = floorY - L.bottom - c.H * (wide ? 0.05 : 0.07);
    const rad = Math.min(c.W * 0.42, room * (wide ? 0.62 : 0.8)), tan = Math.tan((FOV * DEG) / 2), dist = c.H / 2 / tan / rad;
    const aim = (floorY - rad * Math.sin(PITCH) * 0.6 - c.H / 2) / rad / Math.cos(PITCH), cam = orbit([0, aim, 0], dist, PITCH, FOV);
    const m = c.minis.model(c.machine), b = m.bounds, w = b.max[0] - b.min[0], d = b.max[2] - b.min[2], y1 = b.max[1];
    const far = Math.hypot(w, d) / 2, s = Math.min((R * 1.92) / far / 2, (room / rad - TH) / (y1 * Math.cos(PITCH) + far * 0.9 * Math.sin(PITCH))), yaw = -m.frames.whole.yaw;
    const at = lens(c, cam).project([0, 0, 0]);
    const beamW = rad * 2.5, beamH = at.y + rad * 0.2, poolW = rad * 3.6, poolH = rad * 1.5;
    const [beam, pool] = makeGlows(c, [
      { w: beamW, h: beamH, bg: 'linear-gradient(rgba(255,232,176,.03), rgba(255,232,176,.17))', clip: 'polygon(40% 0, 60% 0, 100% 100%, 0 100%)', mask: 'linear-gradient(90deg, transparent 2%, #000 38%, #000 62%, transparent 98%)' },
      { w: poolW, h: poolH, bg: 'radial-gradient(closest-side, rgba(255,226,160,.5), rgba(255,226,160,.2) 48%, transparent)' },
    ]);
    c.stage.camera(cam);
    return { L, m, s, yaw, mid: [(b.min[0] + b.max[0]) / 2, (b.min[2] + b.max[2]) / 2], beam, pool, bx: c.W / 2 - beamW / 2, by: 0, px: c.W / 2, py: at.y, poolW, poolH };
  },
  stage: (c) => makeStage(c, { items: c.ids.map((id) => ({ id, game: id, scale: 1 })), extras: [stand()], camera: orbit([0, 0.5, 0], 10, PITCH, FOV), light: SHOWROOM, floor: 'shadow' }),
  draw(c, v, t) {
    if (t < GO - 80) lockupIn(c, v.L, t); else land(c, v.L, t, GO, 700);
    const w = span(t, OUT, 400), gone = inCubic(w);
    // the lamp: a quick strike, a dip, then full
    const s1 = span(t, ON, 70), lamp = t < ON + 70 ? s1 * 0.7 : mix(0.35, 1, outCubic(span(t, ON + 110, 260))) * (1 - smooth(span(t, OUT + 80, 260)));
    drawGlow(v.beam, v.bx, v.by, 1, lamp);
    const pk = mix(0.7, 1, outCubic(span(t, ON, 300))) * (1 - 0.6 * gone);
    drawGlow(v.pool, v.px - (v.poolW * pk) / 2, v.py - (v.poolH * pk) / 2, pk, lamp);
    // the stand comes up through the floor, the machine lands on it turning fast and settles to a slow turn
    const u = span(t, ON + 20, 380), mu = span(t, ON + 90, 460);
    const turn = -1.35 * (1 - outCubic(span(t, ON + 90, 800))) + (t - ON) * 0.00042 - 0.35 + gone * 1.3;
    table.k = (u > 0 ? mix(0.75, 1, outBack(u, 1.1)) : 0) * (1 - gone); table.y = -0.1 * (1 - outCubic(u)); table.turn = turn; table.lit = lamp * 1.2;
    const k = v.s * (mu > 0 ? outBack(mu, 1.3) : 0) * (1 - gone), a = v.yaw + turn, ca = Math.cos(a), sa = Math.sin(a), [mx, mz] = v.mid;
    const loop = v.m.loop || 1, at = ((((v.m.rest || 0) - 0.9 + Math.max(0, t - ON) / 1000) % loop) + loop) % loop;
    for (const id of c.ids) {
      const me = id === c.machine;
      setItem(c.stage, id, id === c.ids[0], me
        ? { pos: [-(ca * mx + sa * mz) * k, table.y + TH * clamp(table.k) + 0.5 * (1 - outCubic(mu)) * (mu > 0 ? 1 : 0), -(-sa * mx + ca * mz) * k], yaw: a, scale: k, at }
        : { pos: [0, 0, 0], yaw: 0, scale: 0 });
    }
    handOver(c, t, this.ms);
  },
};
