// Foosball scene 0, Arcade: a coin-op tournament table of today in a dark arcade hall. Black laminate boards with
// silver edging, a green playfield with white lines, chromed rods, hard lamps overhead, LED numbers let into the
// ends of the cabinet. A row of machines stands along the wall.

import { TABLE } from './table.js';
import { primList, makeLamps, TABLE_GLSL, paintLabels } from './view-trace.js';
import { tableParts, boardParts, endBoards } from './scene-parts.js';

const { H } = TABLE;

export const arcade = {
  id: 'arcade',
  exposure: 1.0,
  vignette: 0.42,
  ambUp: [0.075, 0.085, 0.11], ambDn: [0.02, 0.075, 0.035], ambFloor: [0.035, 0.038, 0.045],
  envHi: [0.12, 0.135, 0.17], envLo: [0.05, 0.055, 0.07], tubes: [0.95, 1.0, 1.1],
  field: [0.018, 0.150, 0.052], wall: [0.03, 0.032, 0.038],
  gloss: 0.42, // how much of a man or the ball the playfield gives back (Behind)
  men: { host: [0.56, 0.012, 0.012], guest: [0.010, 0.075, 0.46], rough: 0.30, f0: 0.045 },
  ball: { col: [0.86, 0.86, 0.83], ink: [0.02, 0.022, 0.03], glow: [0, 0, 0] },
  boardSize: [0.088, 0.036],

  // The key hangs to one side (the same side of the world on both devices): shadows fall beside the men, where
  // they show from above. The pair at the corners fills them.
  lamps: (lay) => makeLamps([
    { p: lay.strip ? [lay.sgn * 0.7, 1.15, 1.45] : [lay.sgn * 0.82, 0.1 * lay.sgn, 1.70], half: [0.11, 0.11], e: [0.62, 0.635, 0.66] },
    { p: [-0.95, 1.35, 1.75], half: [0.14, 0.14], e: [0.27, 0.275, 0.29] },
    { p: [0.95, -1.35, 1.75], half: [0.14, 0.14], e: [0.27, 0.275, 0.29] },
  ]),
  build(lay) {
    const o = primList();
    if (lay.strip) { boardParts(o, lay); return { prims: o.done(), boards: [] }; }
    tableParts(o, lay);
    if (lay.view === 0) boardParts(o, lay);
    else {
      const F = 1.72;
      // a row of machines along the wall, their screens on
      [-1.56, -0.78, 0, 0.78, 1.56].forEach((x, i) => {
        o.box(3, [x, F + 0.38, 0.10], [0.345, 0.36, 0.90], 10 + i, 0.008);
        o.box(3, [x, F - 0.06, 0.155], [0.345, 0.14, 0.045], 15, 0.02, 0, i);
      });
      o.box(3, [0, 5.2, 1.6], [6, 0.1, 3], 4);
    }
    return { prims: o.done(), boards: endBoards(lay, ...arcade.boardSize) };
  },

  glsl: `
#define AMBIENT vec3(0.045, 0.055, 0.075)
${TABLE_GLSL}
vec3 sky(vec3 d, bool cam) { return mix(vec3(0.012, 0.014, 0.02), vec3(0.055, 0.065, 0.095), smoothstep(-0.1, 0.8, d.z)); }
vec3 silver(vec2 a, inout M m) { m.metal = 1.0; m.rough = 0.30 + 0.10 * vnoise(vec2(a.x * 14.0, a.y * 900.0)); return vec3(0.62, 0.63, 0.66); }
void material(Hit h, vec3 P, vec3 V, inout M m) {
  int id = int(h.mat + 0.5);
  vec2 w = P.xy * uSgn;
  if (id == 1) {
    vec2 p = P.xy;
    float n = fbm(w * 5.0), n2 = fbm(w * vec2(22.0, 13.0) + 4.0), g = vnoise(w * 900.0);
    vec3 c = vec3(0.0145, 0.135, 0.046) * (0.84 + 0.30 * n);
    // where the balls run and the feet scrape
    float play = 1.0 - smoothstep(0.12, 0.30, abs(p.x));
    float sc = smoothstep(0.66, 0.90, fbm(vec2(w.x * 60.0, w.y * 9.0) + 9.0));
    c = mix(c, vec3(0.055, 0.21, 0.10), 0.16 * sc * play + 0.07 * n2);
    float ha = smoothstep(0.82, 0.92, fbm(vec2(w.x * 9.0 + w.y * 7.0, w.y * 120.0 - w.x * 80.0)));
    c = mix(c, vec3(0.09, 0.26, 0.14), 0.12 * ha);
    float ln = lineMask(p, 0.0026, 0.0005);
    c = mix(c, vec3(0.78, 0.80, 0.78) * (0.93 + 0.09 * n2), ln * (1.0 - 0.10 * sc));
    float r = ramp(p);
    if (r > 0.0) { c = mix(c * 1.06, vec3(0.74, 0.76, 0.75), 1.0 - smoothstep(0.0022, 0.0030, r)); m.n = normalize(m.n + vec3(-sign(p) * 0.17, 0.0)); }
    // dust and dark in the angle under the walls
    float e = min(HW - abs(p.x), uTab.x - abs(p.y)); c *= 0.72 + 0.28 * smoothstep(0.0, 0.010, e);
    m.alb = c; m.f0 = 0.04;
    m.rough = 0.30 + 0.12 * n + 0.08 * (n2 - 0.5) + 0.05 * sc;
    m.n = normalize(m.n + vec3((g - 0.5) * 0.028 + (fbm(w * 9.0) - 0.5) * 0.02, (vnoise(w * 900.0 + 31.0) - 0.5) * 0.028, 0.0));
  } else if (id == 2) {
    int s = boardSide(P, h.n); float g = vnoise(w * 1100.0) * 0.5 + vnoise(P.yz * 1100.0) * 0.5;
    m.alb = vec3(0.022, 0.023, 0.027) * (0.8 + 0.5 * fbm(w * 7.0)); m.rough = 0.40 + 0.05 * g; m.f0 = 0.026;
    if (s == 0) {
      // the top of the boards: black, a silver edge each side, plates on the corners
      vec2 a = abs(P.xy); bool side = a.x > HW; float in_ = side ? a.x - HW : a.y - uTab.x, out_ = side ? HW + ${(TABLE.RAIL).toFixed(3)} - a.x : uTab.y - a.y;
      float ed = min(in_, out_), corner = side && a.y > uTab.x - 0.002 ? 1.0 : 0.0;
      if (corner > 0.5) { // screwed corner plates
        vec2 q = vec2(a.x - HW - 0.016, a.y - uTab.x - 0.05); float d = min(length(q - vec2(0.0, 0.036)), length(q + vec2(0.0, 0.036)));
        m.alb = silver(w, m); if (d < 0.0052) { m.n = normalize(m.n + vec3(0.25 * sin(d * 900.0) * normalize(q), 0.0)); m.alb *= d > 0.0044 ? 0.25 : 0.9; }
      } else if (ed < 0.0045) { m.alb = silver(side ? w.yx : w, m); if (ed > 0.0038) m.alb *= 0.3; }
      else {
        m.n = normalize(m.n + vec3((g - 0.5) * 0.03, (vnoise(w * 1100.0 + 7.0) - 0.5) * 0.03, 0.0));
        float rub = smoothstep(0.62, 0.86, fbm(w * vec2(30.0, 17.0))); m.alb = mix(m.alb, vec3(0.055, 0.057, 0.063), 0.35 * rub); m.rough += 0.08 * rub;
        if (!side) { // the ends: the room's own name over the goal, turned to the player there, and the numbers' windows
          float e = P.y < 0.0 ? 1.0 : -1.0; vec2 q = vec2(P.x * e, (P.y + sign(P.y) * -(uTab.x + 0.05)) * e);
          vec2 t = vec2(q.x / 0.094, q.y / 0.030); if (max(abs(t.x), abs(t.y)) < 1.0) { vec3 k = textureLod(uAtlas, vec2(0.75 + t.x * 0.25, 0.375 - t.y * 0.125), 0.0).rgb; float on = smoothstep(0.02, 0.10, max(k.r, max(k.g, k.b))); m.alb = mix(m.alb, k * 0.85, on); }
          vec2 b = abs(vec2(abs(q.x) - 0.222, q.y)) - vec2(0.0900, 0.0385); float d = max(b.x, b.y);
          if (d < 0.0) { m.alb = vec3(0.004); m.rough = 0.12; m.n = vec3(0, 0, 1); } else if (d < 0.0032) m.alb = silver(w, m) * 0.8;
        }
      }
    } else if (s == 1) {
      float up = P.z / WALL, a = abs(h.n.x) > 0.5 ? P.y : P.x;
      // the boards round the pitch: grey, scuffed by the ball low down, a silver strip along the top
      m.alb = vec3(0.075, 0.080, 0.090) * (0.85 + 0.3 * fbm(vec2(a * 9.0, P.z * 30.0)));
      float mk = smoothstep(0.60, 0.80, fbm(vec2(a * 26.0, P.z * 90.0) + 3.0)) * smoothstep(0.55, 0.1, up);
      m.alb = mix(m.alb, vec3(0.16, 0.17, 0.17), 0.45 * mk); m.rough = 0.34 + 0.2 * mk;
      if (up > 0.93) m.alb = silver(vec2(a, P.z), m);
      if (abs(h.n.y) > 0.5) { // round the goal mouth
        vec2 q = vec2(abs(P.x) - ${(TABLE.GOAL_W / 2).toFixed(4)}, P.z - ${(TABLE.GOAL_H).toFixed(4)}); float d = max(q.x, q.y); if (d < 0.006) { m.alb = silver(vec2(P.x, P.z), m); }
      }
    } else {
      vec2 q = vec2(abs(h.n.x) > 0.5 ? P.y : P.x, P.z); float d = min(WALL - q.y, q.y + 0.235);
      if (d < 0.012) m.alb = silver(q, m);
    }
  } else if (id == 3) { m.alb = vec3(0.010); m.rough = 0.7; }
  else if (id == 0) {
    // the hall's rubber sports floor: slate, laid in sheets
    float n = fbm(w * 3.0), g = vnoise(w * 420.0) * 0.6 + vnoise(w * 170.0) * 0.4;
    m.alb = vec3(0.064, 0.074, 0.092) * (0.72 + 0.36 * n + 0.26 * (g - 0.5));
    float sx = abs(fract(w.x / 1.5 + 0.8) - 0.5) * 1.5;
    m.alb *= 1.0 - 0.45 * (1.0 - smoothstep(0.0015, 0.004, sx));
    float sc = smoothstep(0.70, 0.80, fbm(vec2(w.x * 3.0 + w.y * 2.0, w.y * 14.0 - w.x * 6.0)));
    m.alb = mix(m.alb, vec3(0.03), 0.13 * sc);
    float fl = vnoise(w * 95.0 + 3.0) * 0.6 + vnoise(w * 210.0) * 0.4;
    m.alb = mix(m.alb, vec3(0.16, 0.19, 0.25), 0.38 * smoothstep(0.70, 0.80, fl));
    m.rough = 0.42 + 0.16 * n; m.f0 = 0.04;
    m.n = normalize(vec3((g - 0.5) * 0.10, (vnoise(w * 420.0 + 9.0) - 0.5) * 0.10, 1.0));
  } else if (id == 6) {
    // the board under the goal: the same black laminate, silver round it and round its wells
    float g = vnoise(w * 1100.0), n = fbm(w * 9.0); vec2 d = wellDist(P.xy);
    m.alb = vec3(0.024, 0.025, 0.029) * (0.8 + 0.5 * n); m.rough = 0.40 + 0.05 * g; m.f0 = 0.026;
    if (h.n.z > 0.5) {
      m.n = normalize(m.n + vec3((g - 0.5) * 0.03, (vnoise(w * 1100.0 + 7.0) - 0.5) * 0.03, 0.0));
      float rub = smoothstep(0.60, 0.86, fbm(w * vec2(21.0, 13.0) + 5.0)); m.alb = mix(m.alb, vec3(0.055, 0.057, 0.063), 0.35 * rub); m.rough += 0.10 * rub;
      if (min(d.x, plateIn(P.xy)) < 0.0034) m.alb = silver(w, m);
      m.alb = mix(m.alb, vec3(0.62, 0.64, 0.68), labelInk(P.xy) * 0.92);
    } else if (d.x < 0.002) { m.alb = vec3(0.03); m.rough = 0.4; }
    else m.alb = silver(vec2(P.x + P.y, P.z), m);
  } else if (id == 7) { // ribbed rubber
    float s = abs(fract(P.x / 0.0075) - 0.5); m.alb = vec3(0.020, 0.021, 0.023) * (0.8 + 0.5 * vnoise(w * 500.0)); m.rough = 0.62;
    m.n = normalize(vec3((smoothstep(0.30, 0.40, s) - 0.5) * 0.5 * sign(fract(P.x / 0.0075) - 0.5), 0.0, 1.0));
  } else if (id == 4) {
    float x = P.x * 5.2 + 1.4 * vnoise(vec2(P.x * 1.7, 1.0)) + 0.5 * vnoise(vec2(P.x * 6.0, P.z * 0.4));
    float fold_ = pow(0.5 + 0.5 * sin(x * 2.6), 1.6) * (0.7 + 0.5 * vnoise(vec2(P.x * 2.1, 4.0)));
    m.alb = vec3(0.02);
    m.emit = vec3(0.012, 0.019, 0.042) * (0.10 + fold_) * exp(-(P.z + 0.6) * 0.55);
  } else if (id >= 10 && id <= 14) {
    // an upright machine: painted sides, a coin door, the screen's light on everything under it
    vec3 k = id == 10 ? vec3(0.9, 0.10, 0.45) : id == 11 ? vec3(0.05, 0.45, 0.95) : id == 12 ? vec3(1.0, 0.36, 0.05) : id == 13 ? vec3(0.12, 0.75, 0.35) : vec3(0.55, 0.16, 0.95);
    m.alb = vec3(0.020, 0.021, 0.028); m.rough = 0.4;
    if (h.n.y < -0.5) {
      vec2 q = h.lp.xz, e = h.h.xz - abs(q); float z = P.z - FLOOR;
      if (min(e.x, z - 0.02) < 0.012) { m.alb = k * 0.5; m.rough = 0.3; m.emit = k * 0.05; } // the moulding down its edges
      else if (z < 0.86) {
        m.alb = mix(vec3(0.030, 0.032, 0.042), k * 0.16, smoothstep(0.004, -0.004, abs(q.x * 0.9 + 0.12 * sin(z * 9.0 + float(id))) - 0.05 - 0.10 * z)); // a stripe of its own colour up the front
        vec2 c = vec2(q.x, z - 0.42), a = abs(c) - vec2(0.135, 0.165); float d = max(a.x, a.y);
        if (d < 0.0) { m.alb = vec3(0.045, 0.047, 0.052) * (0.8 + 0.4 * vnoise(P.xz * 300.0)); m.metal = 0.6; m.rough = 0.42; if (d > -0.006 || abs(c.y + 0.02) < 0.002) m.alb *= 0.25;
          for (int i = 0; i < 2; i++) { vec2 b = abs(c - vec2(i == 0 ? -0.055 : 0.055, 0.085)) - vec2(0.020, 0.030); float t = max(b.x, b.y); if (t < 0.0) { m.metal = 0.0; m.emit = vec3(1.0, 0.13, 0.02) * (0.55 + 0.45 * smoothstep(0.0, -0.02, t)) * (abs(c.x) > 0.053 && abs(c.x) < 0.057 ? 0.05 : 1.0); m.alb = vec3(0.1, 0.01, 0.0); } }
        }
      } else if (z > 1.02 && z < 1.50 && abs(q.x) < 0.27) {
        // a game on it: rows of little figures, each its own left and right mirrored, and one ship under them
        vec2 t = vec2(q.x / 0.27, (z - 1.26) / 0.24), g = vec2(t.x * 3.5 + 0.5, t.y * 3.0), c = floor(g), f = floor((g - c) * 11.0); f.x = abs(f.x - 5.0); float ln = c.y > -1.0 ? 1.0 : c.y < -2.0 && c.x == 1.0 ? 1.0 : 0.0;
        float on = ln * step(f.x, 4.0) * step(1.0, f.y) * step(f.y, 8.0) * step(0.46, hash12(f + vec2(c.y * 13.0, float(id) * 7.0))) * step(abs(c.x), 2.5);
        m.emit = (mix(vec3(0.012, 0.02, 0.09), k * 0.22, 0.5 - 0.5 * t.y) + on * mix(k, vec3(0.7, 0.9, 1.0), hash12(c + 3.0)) * 0.42) * (1.0 - 0.35 * dot(t, t) * 0.5) * (0.8 + 0.2 * step(0.5, fract(z * 180.0))); m.rough = 0.12;
      } else if (z > 1.55 && abs(q.x) < 0.31) m.emit = k * (0.9 + 0.5 * vnoise(q * vec2(20.0, 9.0) + float(id)));
    }
  } else if (id == 15) { // the panel with its stick and buttons, lit by the screen over it
    int i = int(h.tag + 0.5); vec3 k = i == 0 ? vec3(0.9, 0.10, 0.45) : i == 1 ? vec3(0.05, 0.45, 0.95) : i == 2 ? vec3(1.0, 0.36, 0.05) : i == 3 ? vec3(0.12, 0.75, 0.35) : vec3(0.55, 0.16, 0.95);
    m.alb = vec3(0.028, 0.029, 0.036); m.rough = 0.35;
    if (h.n.z > 0.5) { m.emit = k * 0.035 * (0.4 + 0.6 * smoothstep(-0.14, 0.14, h.lp.y));
      for (int j = 0; j < 5; j++) { vec2 c = h.lp.xy - vec2(j < 1 ? -0.20 : 0.02 + 0.062 * float(j - 1), j < 1 ? 0.0 : (j % 2 == 0 ? 0.02 : -0.018)); float d = length(c); if (d < 0.021) { m.emit = (j == 0 ? vec3(0.9, 0.05, 0.03) : mix(k, vec3(1.0), 0.25)) * (0.35 + 0.9 * smoothstep(0.021, 0.0, d)); } } }
    else if (abs(h.lp.z) > 0.030) m.emit = k * 0.10;
  }
  else if (id == 9) { m.alb = vec3(0.02); m.rough = 0.6; }
  else { m.alb = vec3(0.028, 0.029, 0.033); m.rough = 0.34; m.f0 = 0.05; vec2 e = h.h.xy - abs(h.lp.xy); if (abs(h.lp.z) > h.h.z - 0.02) m.alb = silver(w, m); }
}`,

  // Prints, in the right half: the two labels, under them the name for the cabinet.
  paintAtlas(c, w, h) {
    c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
    const W2 = w / 2;
    const name = (x, y, k, W) => {
      c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.fillStyle = '#f2f4f8';
      c.font = `900 ${158 * k}px "Avenir Next", Avenir, Futura, "Helvetica Neue", Arial, sans-serif`;
      c.fillText('REC ROOM', x, y, W * 0.84);
      ['#e2392c', '#f58a24', '#f6c43a'].forEach((q, i) => { c.fillStyle = q; c.fillRect(x - W * 0.41 + i * 14, y + (46 + i * 24) * k, W * 0.82 - i * 28, 13 * k); });
    };
    name(W2 * 1.5, h * 0.375 + 20, 0.9, W2 * 0.94);
    paintLabels(c, w, h, (px) => `800 ${px}px "Avenir Next Condensed", "Avenir Next", Futura, "Helvetica Neue", Arial, sans-serif`);
  },
};
