// Ping Pong scene 0, Arcade: a blue tournament table in a dark hall, hard lamps overhead, printed
// barriers round the court, an LED score board. Colours of the prints follow Air Hockey's Arcade table.

import { COURT } from './court.js';
import { primList, makeLamps, TABLE_GLSL } from './view-trace.js';
import { netPosts, boardPlaces, boardBoxes, sideBarrierX } from './scene-parts.js';

const { W, L, H } = COURT;

export const arcade = {
  id: 'arcade',
  exposure: 1.0,
  vignette: 0.42,
  ambUp: [0.05, 0.06, 0.085], ambDn: [0.02, 0.05, 0.13], ambFloor: [0.035, 0.038, 0.045],
  envHi: [0.05, 0.06, 0.09], envLo: [0.03, 0.035, 0.05],
  tableGloss: 0.3, // how much of a ball or paddle the table top gives back
  net: { thread: [0.02, 0.025, 0.03], tape: [0.82, 0.83, 0.84], glow: 0 },
  ball: { col: [0.9, 0.9, 0.87], ink: [0.012, 0.03, 0.19], glow: [0, 0, 0] },
  mark: [0.8, 0.85, 0.95],

  // The key hangs to one side (the same side of the world on both devices), so the ball's shadow slides away
  // from it as it rises; the pair at the corners rakes the net's shadow onto both halves.
  lamps: (lay) => makeLamps([
    { p: [lay.sgn * 1.2, 0, 2.9], half: [0.15, 0.15], e: [0.54, 0.555, 0.58] },
    { p: [-1.75, 2.35, 2.35], half: [0.17, 0.17], e: [0.32, 0.325, 0.34] },
    { p: [1.75, -2.35, 2.35], half: [0.17, 0.17], e: [0.32, 0.325, 0.34] },
  ]),
  build(lay) {
    const o = primList();
    o.box(0, [0, 0, -0.0125], [W / 2, L / 2, 0.0125], 1, 0.002);
    netPosts(o, 7);
    // the steel frame and the two folding halves' legs
    for (const x of [-1, 1]) o.box(1, [x * (W / 2 - 0.035), 0, -0.052], [0.012, L / 2 - 0.035, 0.027], 2);
    for (const y of [-1, 1]) {
      o.box(1, [0, y * (L / 2 - 0.035), -0.052], [W / 2 - 0.047, 0.012, 0.027], 2);
      o.box(1, [0, y * 0.45, -0.56], [0.6, 0.02, 0.02], 2);
      o.box(1, [0, y * 1.14, -0.2], [0.6, 0.015, 0.03], 2);
      for (const x of [-1, 1]) {
        o.box(1, [x * 0.62, y * 0.45, -0.385], [0.025, 0.025, 0.305], 2, 0.005);
        o.box(1, [x * 0.62, y * 1.14, -0.41], [0.025, 0.025, 0.33], 2, 0.005);
        o.rod(1, [x * 0.62, y * 1.14, -0.4], [x * 0.62, y * 0.45, -0.1], 0.012, 2);
        o.rod(1, [x * 0.62 - 0.012, y * 0.45, -H + 0.045], [x * 0.62 + 0.012, y * 0.45, -H + 0.045], 0.044, 8);
      }
    }
    let boards;
    if (lay.view === 0) {
      // Behind the player, at the screen's bottom edge. Two devices draw the table longer than it is (view-layout.js),
      // so the edge is nearer in metres: the barrier comes in with it, and a paddle that far back is over its top.
      const by = Math.max(-3.4, Math.min(lay.ky > 1 ? -1.6 : -2.62, (lay.bottomY + 0.1) * 1.03));
      if (lay.duo) o.box(3, [0, by, -H + 0.35], [4, 0.022, 0.35], 5, 0.01, 0, 3);
      const bx = sideBarrierX(lay);
      for (const x of [-1, 1]) o.box(3, [x * bx, 0, -H + 0.35], [0.022, 3.4, 0.35], 5, 0.01, 0, 3);
      boards = boardPlaces(lay, -H + 0.09);
      boardBoxes(o, boards, 6, 0.03);
    } else {
      const F = 3.35;
      o.box(3, [0, F, -H + 0.35], [4.2, 0.022, 0.35], 5, 0.01);
      for (const x of [-1, 1]) o.box(3, [x * 2.45, 0.2, -H + 0.35], [0.022, 3.12, 0.35], 5, 0.01);
      // the LED board on its two posts, behind the barrier
      boards = [{ c: [0, F + 0.36, 0.42], r: [0.56, 0, 0], u: [0, 0, 0.28], near: true }];
      o.box(2, [0, F + 0.42, 0.42], [0.6, 0.055, 0.32], 6, 0.012);
      for (const x of [-1, 1]) o.rod(2, [x * 0.42, F + 0.44, -H], [x * 0.42, F + 0.44, 0.2], 0.022, 2);
      o.box(3, [0, 8.6, 1.9], [9, 0.1, 4.3], 4);
    }
    return { prims: o.done(), boards };
  },

  glsl: `
#define AMBIENT vec3(0.045, 0.055, 0.08)
${TABLE_GLSL}
vec3 sky(vec3 d, bool cam) { return mix(vec3(0.012, 0.014, 0.02), vec3(0.055, 0.065, 0.095), smoothstep(-0.1, 0.8, d.z)); }
void material(Hit h, vec3 P, vec3 V, inout M m) {
  int id = int(h.mat + 0.5);
  if (id == 1) {
    vec2 p = h.lp.xy;
    if (h.n.z > 0.5) {
      vec2 w = p * uSgn;
      float n = fbm(w * 5.0), g = vnoise(w * 900.0), n2 = fbm(w * vec2(16.0, 9.0) + 4.0);
      vec3 blue = vec3(0.012, 0.085, 0.36) * (0.88 + 0.24 * n);
      // ball marks and a little chalk where the play is
      float play = smoothstep(0.15, 0.9, abs(p.y)) * (1.0 - smoothstep(0.35, 0.75, abs(p.x)));
      float sc = smoothstep(0.62, 0.92, fbm(w * vec2(13.0, 31.0) + 9.0)) * play;
      blue = mix(blue, vec3(0.10, 0.19, 0.42), 0.13 * sc + 0.10 * play * n2);
      float ln = lineMask(p, 0.0006);
      m.alb = mix(blue, vec3(0.80, 0.81, 0.82) * (0.94 + 0.08 * n2), ln);
      m.alb *= 1.0 - 0.8 * (1.0 - smoothstep(0.0012, 0.0022, abs(p.y)));
      m.rough = 0.36 + 0.10 * n - 0.03 * ln + 0.06 * sc;
      if (uAbove > 0.5) {
        // seen flat on, the top shows its use: broad swipes of the cloth in the sheen, hair scratches, edges rubbed by hands
        float cu = w.y + 0.35 * sin(w.x * 2.3 + 1.0), wipe = fbm(vec2(cu * 9.0, w.x * 1.1 + 3.0)) - 0.5;
        float ha = smoothstep(0.80, 0.90, fbm(vec2(w.x * 7.0 + w.y * 5.0, w.y * 90.0 - w.x * 60.0))) + smoothstep(0.80, 0.90, fbm(vec2(w.y * 6.0 - w.x * 3.0 + 5.0, w.x * 95.0 + w.y * 40.0)));
        vec2 ed = HT - abs(p); float rub = (1.0 - smoothstep(0.02, 0.16, min(ed.x, ed.y))) * smoothstep(0.35, 0.7, n2);
        m.rough += 0.16 * wipe + 0.05 * rub;
        m.alb *= 1.0 + 0.26 * wipe;
        m.alb = mix(m.alb, vec3(0.16, 0.25, 0.46), (0.16 * min(ha, 1.0) + 0.07 * rub) * (1.0 - ln));
      }
      m.f0 = 0.036;
      m.n = normalize(m.n + vec3((g - 0.5) * 0.030 + (fbm(w * 7.0) - 0.5) * 0.02, (vnoise(w * 900.0 + 31.0) - 0.5) * 0.030, 0.0));
    } else { m.alb = vec3(0.012, 0.016, 0.03); m.rough = 0.4; }
  } else if (id == 0) {
    // the hall's rubber sports floor: slate, laid in sheets
    vec2 w = P.xy * uSgn;
    float n = fbm(w * 3.0), g = vnoise(w * 420.0) * 0.6 + vnoise(w * 170.0) * 0.4;
    m.alb = vec3(0.064, 0.074, 0.092) * (0.72 + 0.36 * n + 0.26 * (g - 0.5));
    float sx = abs(fract(w.x / 1.5 + 0.5) - 0.5) * 1.5;
    m.alb *= 1.0 - 0.45 * (1.0 - smoothstep(0.0015, 0.004, sx));
    float sc = smoothstep(0.70, 0.80, fbm(vec2(w.x * 3.0 + w.y * 2.0, w.y * 14.0 - w.x * 6.0)));
    m.alb = mix(m.alb, vec3(0.03), 0.13 * sc);
    m.rough = 0.42 + 0.16 * n;
    if (uAbove > 0.5) {
      // flecks in the rubber, scuffs, and the court's lamps falling away from the table
      float fl = vnoise(w * 95.0 + 3.0) * 0.6 + vnoise(w * 210.0) * 0.4;
      m.alb = mix(m.alb, vec3(0.16, 0.19, 0.25), 0.38 * smoothstep(0.70, 0.80, fl));
      m.alb *= 0.82 + 0.36 * fbm(w * 1.3 + 7.0);
      m.alb *= mix(1.35, 0.42, smoothstep(0.75, 2.3, length(P.xy * vec2(1.25, 0.92))));
    }
    m.f0 = 0.04;
    m.n = normalize(vec3((g - 0.5) * 0.10, (vnoise(w * 420.0 + 9.0) - 0.5) * 0.10, 1.0));
  } else if (id == 5) {
    bool side = abs(h.n.x) > 0.5;
    float a = side ? P.y * sign(-h.n.x) : P.x;
    float s = fract(a / 1.4 + 0.5), z = (P.z - FLOOR) / 0.7;
    vec3 t = textureLod(uAtlas, vec2(s, 1.0 - z) * 0.5, 0.0).rgb;
    if (h.tag > 2.5) t = mix(vec3(0.010, 0.034, 0.17), vec3(0.62, 0.04, 0.03), smoothstep(0.005, 0.0, abs(z - 0.80) - 0.022)) ; // seen from over the net its letters would stand on their heads
    m.alb = t * 0.9;
    float e = min(min(s, 1.0 - s) * 1.4, min(z, 1.0 - z) * 0.7);
    float fr = 1.0 - smoothstep(0.011, 0.013, e);
    m.alb = mix(m.alb, vec3(0.10, 0.105, 0.115), fr);
    m.rough = mix(0.42, 0.35, fr);
    m.n = normalize(m.n + vec3(0.0, 0.0, 0.03 * sin(a * 9.0) + 0.03 * (fbm(vec2(a * 3.0, z * 2.0)) - 0.5)));
    if (h.n.z > 0.5) { m.alb = vec3(0.09, 0.095, 0.11); }
  } else if (id == 4) {
    // the hall's black drapes, just caught by the light off the court
    float w = P.x * 5.2 + 1.4 * vnoise(vec2(P.x * 1.7, 1.0)) + 0.5 * vnoise(vec2(P.x * 6.0, P.z * 0.4));
    float fold = pow(0.5 + 0.5 * sin(w * 2.6), 1.6) * (0.7 + 0.5 * vnoise(vec2(P.x * 2.1, 4.0)));
    float up = P.z + 0.6;
    m.alb = vec3(0.02);
    m.emit = vec3(0.012, 0.019, 0.042) * (0.10 + fold) * exp(-up * 0.55) * (0.35 + exp(-P.x * P.x * 0.10));
  } else if (id == 6) { m.alb = vec3(0.012, 0.012, 0.014); m.rough = 0.34; m.f0 = 0.045; }
  else if (id == 7) { m.alb = vec3(0.022, 0.026, 0.035); m.rough = 0.3; m.f0 = 0.06; }
  else if (id == 8) { m.alb = vec3(0.02); m.rough = 0.6; }
  else if (id == 90) { bool tp = P.z > ${(COURT.NET_H - 0.016).toFixed(4)}; m.alb = tp ? vec3(0.8) : vec3(0.02); m.rough = 0.8; }
  else { m.alb = vec3(0.05, 0.055, 0.065); m.rough = 0.36; m.f0 = 0.06; }
}`,

  // The barrier's print (left top quarter: one 1.4 m panel).
  paintAtlas(c, w, h) {
    c.fillStyle = '#05070f'; c.fillRect(0, 0, w, h);
    const W2 = w / 2, H2 = h / 2;
    const g = c.createLinearGradient(0, 0, 0, H2);
    g.addColorStop(0, '#12296e'); g.addColorStop(1, '#0a1846');
    c.fillStyle = g; c.fillRect(0, 0, W2, H2);
    c.textAlign = 'center'; c.textBaseline = 'alphabetic';
    c.fillStyle = '#f2f4f8';
    c.font = '900 158px "Avenir Next", Avenir, Futura, "Helvetica Neue", Arial, sans-serif';
    c.fillText('REC ROOM', W2 / 2, H2 * 0.55, W2 * 0.84);
    ['#e2392c', '#f58a24', '#f6c43a'].forEach((k, i) => { c.fillStyle = k; c.fillRect(W2 * 0.09 + i * 14, H2 * 0.64 + i * 24, W2 * 0.82 - i * 28, 13); });
  },
};
