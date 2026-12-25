// Foosball scene 1, Retro: a bar table of the 1970s that ended up in a wood-panelled basement. Walnut boards worn
// pale at the corners, scuffed chrome, turned wooden handles, a faded playfield with its lines half rubbed away, and
// wooden beads on a wire at each end to keep the score. The room is Ping Pong's Retro basement (its floor, panelling
// and furniture are taken from games/tabletennis/scene-retro.js).

import { TABLE } from './table.js';
import { primList, makeLamps, TABLE_GLSL, paintLabels } from './view-trace.js';
import { tableParts, boardParts } from './scene-parts.js';

const { H, WALL_H, END } = TABLE;
/** The scorer: a wire over each end of the cabinet with the reader's own beads on the left half, the other side's on the right. */
export const WIRE = { z: WALL_H + 0.021, off: END / 2, from: 0.030, to: 0.318, r: 0.0135 };

export const retro = {
  id: 'retro',
  exposure: 1.05,
  vignette: 0.5,
  ambUp: [0.15, 0.10, 0.06], ambDn: [0.04, 0.075, 0.03], ambFloor: [0.08, 0.05, 0.028],
  envHi: [0.22, 0.145, 0.085], envLo: [0.13, 0.075, 0.04], tubes: [0.55, 0.40, 0.24],
  field: [0.055, 0.125, 0.052], wall: [0.13, 0.065, 0.028],
  gloss: 0.16,
  men: { host: [0.42, 0.034, 0.018], guest: [0.022, 0.080, 0.25], rough: 0.42, f0: 0.045 },
  ball: { col: [0.50, 0.315, 0.165], ink: [0.17, 0.085, 0.038], glow: [0, 0, 0] },

  lamps: (lay) => makeLamps([
    { p: lay.strip ? [lay.sgn * 0.5, 1.0, 1.20] : [lay.sgn * 0.55, 0.1 * lay.sgn, 1.30], half: [0.10, 0.10], e: [0.50, 0.372, 0.236] },
    { p: [-0.75, 1.15, 1.35], half: [0.12, 0.12], e: [0.22, 0.165, 0.106] },
    { p: [0.75, -1.15, 1.35], half: [0.12, 0.12], e: [0.22, 0.165, 0.106] },
  ]),
  build(lay) {
    const o = primList();
    if (lay.strip) { boardParts(o, lay); return { prims: o.done(), boards: [] }; }
    tableParts(o, lay, { bevel: 0.0055 });
    if (lay.view === 0) boardParts(o, lay);
    for (const y of lay.view === 0 && lay.duo ? [-1] : [-1, 1]) {
      const Y = y * (lay.FL + WIRE.off);
      o.rod(0, [-WIRE.to - 0.008, Y, WIRE.z], [WIRE.to + 0.008, Y, WIRE.z], 0.0017, 16);
      for (const x of [-1, 0, 1]) o.rod(0, [x * (WIRE.to + 0.008), Y, WALL_H - 0.002], [x * (WIRE.to + 0.008), Y, WIRE.z + 0.002], 0.0042, 16);
    }
    if (lay.view === 1) {
      const F = 1.95;
      o.box(3, [0, F + 0.1, 1.3], [4, 0.1, 2.1], 4);
      for (const x of [-1, 1]) o.box(3, [x * 1.9, 0.0, 1.3], [0.1, 2.05, 2.1], 4);
      // a teak sideboard with a lamp, records and a radio on it
      o.box(2, [0, F - 0.27, -0.42], [1.02, 0.23, 0.22], 15, 0.006, 0, 2);
      for (const x of [-0.9, 0.9]) o.rod(2, [x, F - 0.42, -H], [x * 0.97, F - 0.4, -0.62], 0.018, 15);
      o.rod(2, [-0.80, F - 0.26, -0.20], [-0.80, F - 0.26, 0.0], 0.035, 12); // the lamp: a glazed foot
      o.rod(2, [-0.80, F - 0.26, 0.155], [-0.80, F - 0.26, 0.16], 0.15, 11, -1); // and its globe
      o.box(2, [0.70, F - 0.24, -0.10], [0.17, 0.07, 0.10], 13, 0.012);
      for (let i = 0; i < 4; i++) o.box(2, [-0.18 + i * 0.022, F - 0.20 - i * 0.012, -0.045], [0.006, 0.15, 0.155], 17, 0.001, 0, i); // record sleeves
      o.box(3, [0.10, F - 0.02, 0.62], [0.24, 0.014, 0.33], 14, 0.004); // a framed print
      o.box(3, [0, F - 0.005, -H + 0.05], [4, 0.012, 0.05], 15, 0.004);
    }
    return { prims: o.done(), boards: [] };
  },

  glsl: `
#define AMBIENT vec3(0.11, 0.07, 0.04)
${TABLE_GLSL}
vec3 sky(vec3 d, bool cam) { return mix(vec3(0.05, 0.03, 0.018), vec3(0.20, 0.13, 0.078), smoothstep(-0.05, 0.9, d.z)); }
// wood along u: rings and pores
vec3 wood(vec2 q, vec3 a, vec3 b, float seed) {
  float w = fbm(vec2(q.x * 1.1 + seed * 7.0, q.y * 9.0 + seed * 3.0));
  float r = 0.5 + 0.5 * sin((q.y * 60.0 + w * 26.0 + seed * 40.0));
  float p = smoothstep(0.62, 0.8, vnoise(vec2(q.x * 26.0, q.y * 620.0) + seed * 91.0));
  float f1 = fbm(vec2(q.x * 7.0, q.y * 160.0) + seed);
  return mix(a, b, clamp(r * 0.45 + f1 * 0.6, 0.0, 1.0)) * (1.0 - 0.35 * p);
}
void material(Hit h, vec3 P, vec3 V, inout M m) {
  int id = int(h.mat + 0.5);
  vec2 w = P.xy * uSgn; vec3 wd = vec3(0.0); // everything wooden asks here: one call keeps the shader small
  if (id == 4 || id == 15 || id == 2 || id == 6 || id == 8) {
    vec2 q; vec3 a, b; float s;
    if (id == 4) {
      bool sd = abs(h.n.x) > 0.5; float u = sd ? P.y : P.x, t = fract(u / 0.61), k = t < 0.27 ? 0.0 : t < 0.62 ? 1.0 : 2.0;
      q = vec2(P.z, u); a = vec3(0.150, 0.066, 0.027); b = vec3(0.285, 0.142, 0.062); s = 9.0 * hash12(vec2(floor(u / 0.61) * 3.0 + k, sd ? 5.0 : 1.0));
    } else if (id == 15 || id == 8) {
      vec3 an = abs(h.n);
      q = h.h.z > max(h.h.x, h.h.y) ? vec2(h.lp.z, h.lp.x + h.lp.y) : an.z > 0.5 ? (h.h.x > h.h.y ? h.lp.xy : h.lp.yx) : (h.h.x > h.h.y ? h.lp.xz : h.lp.yz);
      a = vec3(0.17, 0.075, 0.030); b = vec3(0.34, 0.17, 0.075); s = 1.0;
    } else if (id == 6) { q = w * 1.6; a = vec3(0.125, 0.052, 0.020); b = vec3(0.30, 0.145, 0.062); s = 4.0; }
    else { // the cabinet: walnut, its grain along each board
      bool side = abs(P.x) > HW; float across = h.n.z > 0.5 ? (side ? P.x : P.y) : P.z; q = vec2(side ? P.y : P.x, across * 1.6) * 1.5; a = vec3(0.120, 0.050, 0.019); b = vec3(0.315, 0.152, 0.064); s = side ? sign(P.x) + 3.0 : sign(P.y) + 6.0;
    }
    wd = wood(q, a, b, s);
  }
  if (id == 1) {
    vec2 p = P.xy;
    float n = fbm(w * 4.0 + 3.0), n2 = fbm(w * vec2(26.0, 15.0) + 8.0), g = vnoise(w * 700.0);
    vec3 grn = vec3(0.040, 0.118, 0.052) * (0.82 + 0.36 * n);
    // bleached and rubbed where the ball has run for years: along the middle, and under every rod
    float play = exp(-pow(p.x / 0.20, 2.0)); float q0 = fold(p).y, und = 0.0; for (int i = 0; i < 4; i++) { float d = (q0 - (0.075 + 0.15 * float(i))) / 0.022; und += exp(-d * d); }
    grn = mix(grn, vec3(0.135, 0.185, 0.085), (0.30 * play + 0.34 * und * (0.5 + 0.7 * play)) * (0.35 + 0.95 * n2));
    vec2 r1 = vec2(w.x * 0.96 + w.y * 0.28, w.y * 0.96 - w.x * 0.28);
    float hs = smoothstep(0.90, 1.0, vnoise(vec2(r1.x * 420.0, r1.y * 5.0))) * smoothstep(0.42, 0.75, vnoise(w * 7.0 + 40.0)) + 0.8 * smoothstep(0.92, 1.0, vnoise(vec2(w.x * 6.0, w.y * 520.0))) * smoothstep(0.5, 0.75, vnoise(w * 9.0 + 20.0));
    grn = mix(grn, vec3(0.20, 0.25, 0.14), 0.34 * min(hs, 1.0));
    float ln = lineMask(p, 0.0029, 0.0007) * (1.0 - (0.45 + 0.5 * play + 0.4 * und) * smoothstep(0.44, 0.66, fbm(w * 46.0 + 2.0))) * 0.92;
    vec3 c = mix(grn, vec3(0.60, 0.55, 0.42) * (0.80 + 0.28 * n2), ln);
    // here and there the paint is through to the board
    float bare = smoothstep(0.735, 0.775, fbm(w * 34.0 + 60.0) + 0.09 * und * play - 0.05); c = mix(c, vec3(0.21, 0.15, 0.075) * (0.7 + 0.6 * g), 0.8 * bare);
    float r = ramp(p); if (r > 0.0) { c = mix(vec3(0.27, 0.14, 0.062) * (0.75 + 0.5 * n2), vec3(0.05, 0.028, 0.012), 1.0 - smoothstep(0.0008, 0.0018, r)); m.n = normalize(m.n + vec3(-sign(p) * 0.17, 0.0)); }
    float e = min(HW - abs(p.x), uTab.x - abs(p.y)); c *= 0.52 + 0.48 * smoothstep(0.0, 0.016 + 0.012 * n2, e); // years of dust in the angle
    m.alb = c; m.f0 = 0.034;
    m.rough = 0.40 + 0.16 * n + 0.12 * play + 0.2 * bare;
    m.n = normalize(m.n + vec3((g - 0.5) * 0.045 + (fbm(w * 9.0) - 0.5) * 0.03, (vnoise(w * 700.0 + 31.0) - 0.5) * 0.045, 0.0));
  } else if (id == 2) {
    int s = boardSide(P, h.n); vec3 c = wd; m.rough = 0.34 + 0.12 * fbm(w * 11.0); m.f0 = 0.045;
    vec2 a = abs(P.xy); bool side = a.x > HW;
    // the varnish has gone from every edge a hand or a sleeve has crossed
    vec3 e3 = h.h - abs(h.lp); float ed = h.n.z < 0.5 ? e3.z : side ? e3.x : min(abs(a.y - uTab.x), abs(uTab.y - a.y)); float cor = length(max(vec2(a.x - HW + 0.03, a.y - uTab.y + 0.085), 0.0));
    float wn = fbm(vec2((side ? P.y : P.x) * 24.0, (side ? P.x : P.y) * 60.0 + P.z * 40.0) + 3.0);
    float worn = clamp(smoothstep(0.0085, 0.0010, ed) * smoothstep(0.36, 0.62, wn) + 0.6 * smoothstep(0.055, 0.095, cor) * smoothstep(0.42, 0.62, wn), 0.0, 1.0);
    c = mix(c, vec3(0.47, 0.30, 0.155) * (0.75 + 0.5 * vnoise(vec2((side ? P.y : P.x) * 60.0, (side ? P.x : P.y) * 700.0))), 0.62 * worn); m.rough += 0.30 * worn;
    float dent = smoothstep(0.78, 0.84, fbm(w * 31.0 + 17.0)); c *= 1.0 - 0.55 * dent;
    if (s == 0) {
      if (!side && a.x > HW - 0.0012) c *= 0.35; // the joint of two boards
      for (int i = 0; i < 3; i++) { vec2 q = i == 0 ? vec2(0.29, 0.66) : i == 1 ? vec2(-0.12, 0.655) : vec2(0.20, -0.662); float d = length(w - q); c = mix(c, c * 0.42, 0.6 * smoothstep(0.0030, 0.0008, abs(d - 0.031)) * smoothstep(0.30, 0.62, vnoise(vec2(atan(w.y - q.y, w.x - q.x) * 2.0, float(i) * 9.0)))); } // where glasses stood
    } else if (s == 1) {
      float up = P.z / WALL; c *= 0.86; float al = abs(h.n.x) > 0.5 ? P.y : P.x;
      float mk = smoothstep(0.58, 0.80, fbm(vec2(al * 26.0, P.z * 90.0) + 3.0)) * smoothstep(0.55, 0.1, up); c = mix(c, vec3(0.035, 0.022, 0.014), 0.55 * mk); c *= 0.60 + 0.40 * smoothstep(0.0, 0.10, up);
      if (abs(h.n.y) > 0.5) { vec2 q = vec2(abs(P.x) - ${(0.205 / 2).toFixed(4)}, P.z - 0.085); float d = max(q.x, q.y); if (d < 0.0085) { c = vec3(0.50, 0.35, 0.14) * (0.65 + 0.5 * vnoise(P.xz * 90.0)); m.metal = 1.0; m.rough = 0.42; } }
    } else if (abs(h.n.y) > 0.5 && P.y < 0.0) {
      float y = -(P.z + 0.142) / 0.0095; if (y > 0.0 && y < 3.0) { vec3 st = y < 1.0 ? vec3(0.55, 0.14, 0.035) : y < 2.0 ? vec3(0.62, 0.33, 0.055) : vec3(0.23, 0.10, 0.045); c = mix(c, st, 0.85 * (1.0 - 0.8 * smoothstep(0.55, 0.70, fbm(P.xz * 50.0 + 5.0)))); }
    }
    m.alb = c;
    m.n = normalize(m.n + vec3((fbm(w * 30.0) - 0.5) * 0.05, (fbm(w * 30.0 + 9.0) - 0.5) * 0.05, 0.0));
  } else if (id == 6) {
    vec2 d = wellDist(P.xy); float wn = fbm(w * vec2(30.0, 44.0) + 3.0); vec3 c = wd; m.rough = 0.34 + 0.12 * wn; m.f0 = 0.045;
    if (h.n.z > 0.4) {
      vec2 hd = P.xy; float hand = 0.0; for (int i = 0; i < 4; i++) { if (uWell[i].z <= 0.0) continue; vec2 q = (hd - uWell[i].xy) / (uWell[i].zw + vec2(0.0, uWell[i].w * 0.6)); hand += exp(-pow(max(length(q) - 0.75, 0.0) * 2.6, 2.0)); }
      float worn = smoothstep(0.0075, 0.0008, d.x) * smoothstep(0.32, 0.56, wn) + 0.30 * hand * smoothstep(0.46, 0.72, wn); worn = min(worn, 1.0);
      c = mix(c, vec3(0.46, 0.295, 0.15) * (0.75 + 0.5 * vnoise(w * vec2(60.0, 700.0))), 0.75 * worn); m.rough += 0.28 * worn;
      c = mix(c, vec3(0.66, 0.57, 0.38) * (0.8 + 0.3 * wn), labelInk(P.xy) * 0.92 * (1.0 - 0.6 * smoothstep(0.60, 0.72, fbm(w * 75.0 + 8.0))));
    } else c *= 0.55;
    m.alb = c;
  } else if (id == 7) { // the wells are lined with green baize, gone thin
    float g = vnoise(w * 1500.0), n = fbm(w * 22.0); m.alb = mix(vec3(0.030, 0.075, 0.038), vec3(0.10, 0.115, 0.060), 0.55 * smoothstep(0.42, 0.72, n)) * (0.65 + 0.7 * g); m.rough = 0.95; m.f0 = 0.02;
  } else if (id == 3) { m.alb = vec3(0.022, 0.014, 0.009); m.rough = 0.8; }
  else if (id == 0) {
    // vinyl tiles, two browns not far apart, waxed once and walked on since
    w = P.xy * uSgn / 0.305; vec2 c = floor(w), q = fract(w);
    float r = hash12(c + 20.0), chk = mod(c.x + c.y, 2.0);
    float mar = fbm(w * vec2(1.6, 5.0) + r * 40.0), g = fbm(w * 22.0 + r * 9.0);
    vec3 a = mix(vec3(0.168, 0.098, 0.052), vec3(0.245, 0.165, 0.093), chk) * (0.86 + 0.26 * r);
    a = mix(a, a * 1.45, smoothstep(0.5, 0.85, mar) * 0.55) * (0.82 + 0.34 * g);
    float ed = min(min(q.x, 1.0 - q.x), min(q.y, 1.0 - q.y)) * 0.305;
    float gr = 1.0 - smoothstep(0.0008, 0.0022, ed);
    a *= 1.0 - 0.62 * gr;
    a *= 1.0 - 0.18 * (1.0 - smoothstep(0.0, 0.03, ed)) * g;
    // where the players have stood
    vec2 s = vec2(P.x * 0.9, abs(P.y) - 1.25);
    float wear = exp(-dot(s * vec2(0.9, 1.9), s * vec2(0.9, 1.9)) * 1.7) * (0.45 + 0.8 * fbm(P.xy * uSgn * 4.0));
    a = mix(a, vec3(0.24, 0.175, 0.115), 0.55 * wear);
    float sc = smoothstep(0.71, 0.8, fbm(vec2(w.x * 1.2 + w.y, w.y * 5.0 - w.x * 2.2)));
    a = mix(a, vec3(0.035, 0.022, 0.015), 0.16 * sc);
    m.alb = a;
    m.rough = clamp(0.30 + 0.14 * g + 0.26 * wear + 0.3 * gr, 0.1, 1.0);
    m.f0 = 0.045;
    m.n = normalize(vec3((r - 0.5) * 0.02 + (vnoise(w * 9.0) - 0.5) * 0.035, (hash12(c + 3.0) - 0.5) * 0.02 + (vnoise(w * 9.0 + 7.0) - 0.5) * 0.035, 1.0));
  } else if (id == 4) {
    bool side = abs(h.n.x) > 0.5;
    float a = side ? P.y : P.x;
    // boards of three widths, a dark groove between
    float u = a / 0.61; float cell = floor(u), t = fract(u);
    float b0 = 0.27, b1 = 0.62; float k = t < b0 ? 0.0 : t < b1 ? 1.0 : 2.0;
    float e = min(min(abs(t - b0), abs(t - b1)), min(t, 1.0 - t)) * 0.61;
    float sd = hash12(vec2(cell * 3.0 + k, side ? 5.0 : 1.0));
    vec3 c = wd * (0.72 + 0.5 * sd);
    float gr = 1.0 - smoothstep(0.002, 0.006, e);
    c *= 1.0 - 0.85 * gr;
    m.rough = 0.36 + 0.3 * gr;
    if (!side) {
      // the stripes: orange, mustard, brown, turning a corner over the sideboard
      vec2 q = vec2(P.x - 0.98, P.z - 0.02);
      float d = q.x < 0.0 && q.y > 0.0 ? q.y : length(max(vec2(q.x, q.y), 0.0));
      if (q.y <= 0.0) d = max(q.x, 0.0);
      float s0 = (d - 0.26) / 0.085;
      if (s0 > 0.0 && s0 < 3.0) {
        vec3 st = s0 < 1.0 ? vec3(0.23, 0.10, 0.045) : s0 < 2.0 ? vec3(0.62, 0.33, 0.055) : vec3(0.55, 0.14, 0.035);
        float ink = smoothstep(0.0, 0.03, min(fract(s0), 1.0 - fract(s0)));
        c = mix(c, st * (0.8 + 0.3 * fbm(vec2(a * 20.0, P.z * 3.0))) * (1.0 - 0.7 * gr), 0.92 * ink);
        m.rough = 0.55;
      }
      // the lamp's light on the panelling
      vec3 l = vec3(-0.80, P.y - 0.26, 0.17) - P; float d2 = dot(l, l);
      vec2 r = vec2(length(l.xy), l.z);
      float cone = smoothstep(0.35, 0.95, abs(r.y) / (r.x + 0.01)) * 0.9 + 0.16;
      m.emit += c * vec3(1.0, 0.62, 0.30) * cone * 0.115 / (d2 + 0.03);
    }
    m.alb = c;
    m.n = normalize(m.n + (side ? vec3(0.0, gr * 0.5 * sign(t - 0.5), 0.0) : vec3(gr * 0.5 * sign(t - 0.5), 0.0, 0.0)));
  } else if (id == 15 || id == 8) {
    m.alb = wd * (id == 8 ? 0.75 : 1.0); m.rough = 0.42;
    if (h.tag > 1.5 && abs(h.n.y) > 0.5) { // the sideboard's doors
      float u = abs(fract(h.lp.x / 0.68 + 0.5) - 0.5) * 0.68; m.alb *= 1.0 - 0.8 * (1.0 - smoothstep(0.002, 0.005, u));
      vec2 kq = vec2(abs(u - 0.05), h.lp.z - 0.05); if (length(kq) < 0.014) { m.alb = vec3(0.65, 0.45, 0.18); m.metal = 1.0; m.rough = 0.35; }
    }
    if (h.tag > 1.5) { vec3 l = vec3(-0.80, 0.0, 0.58) - h.lp; m.emit += m.alb * vec3(1.0, 0.62, 0.3) * 0.05 / (dot(l, l) + 0.05) * max(h.n.z, 0.15); }
  } else if (id == 16) { m.alb = vec3(0.52, 0.40, 0.20) * (0.7 + 0.4 * vnoise(P.xy * 200.0)); m.metal = 1.0; m.rough = 0.36; }
  else if (id == 9) { m.alb = vec3(0.03, 0.022, 0.016); m.rough = 0.7; }
  else if (id == 17) { float k = h.tag; m.alb = k < 0.5 ? vec3(0.50, 0.14, 0.05) : k < 1.5 ? vec3(0.55, 0.45, 0.26) : k < 2.5 ? vec3(0.08, 0.14, 0.17) : vec3(0.50, 0.29, 0.06); m.rough = 0.5; }
  else if (id == 11) { // the lamp's globe: opal glass, the bulb behind it
    float k = max(dot(h.n, V), 0.0);
    m.alb = vec3(0.4, 0.3, 0.2); m.rough = 0.2;
    m.emit = vec3(1.9, 1.05, 0.44) * (0.42 + 0.75 * k * k) * (0.9 + 0.1 * h.n.z);
  }
  else if (id == 12) { m.alb = vec3(0.36, 0.11, 0.03) * (0.7 + 0.5 * vnoise(vec2(h.lp.x * 90.0, 0.0))); m.rough = 0.16; m.f0 = 0.05; }
  else if (id == 13) { // the radio
    vec2 q = h.lp.xz / h.h.xz; m.alb = vec3(0.12, 0.05, 0.022); m.rough = 0.4;
    if (abs(h.n.y) > 0.5) {
      if (abs(q.x) < 0.94 && abs(q.y) < 0.88) { m.alb = vec3(0.50, 0.44, 0.32); m.rough = 0.5; }
      if (q.x < 0.25 && q.x > -0.88 && abs(q.y) < 0.75) m.alb = vec3(0.17, 0.12, 0.07) * (0.35 + step(0.4, fract(h.lp.x * 120.0)));
      if (q.x > 0.32 && q.x < 0.88 && q.y > 0.2 && q.y < 0.72) { m.alb = vec3(0.05, 0.03, 0.02); m.emit = vec3(0.6, 0.34, 0.10) * 0.5; }
      if (length((q - vec2(0.6, -0.32)) * vec2(1.7, 1.0)) < 0.36) { m.alb = vec3(0.6); m.metal = 1.0; m.rough = 0.3; }
    }
  } else if (id == 14) {
    vec2 q = vec2(h.lp.x / h.h.x, -h.lp.z / h.h.z) * 0.5 + 0.5; vec2 e = min(q, 1.0 - q) * 2.0 * h.h.xz;
    m.alb = min(e.x, e.y) < 0.018 ? vec3(0.09, 0.04, 0.018) : textureLod(uAtlas, q * vec2(0.25, 0.75), 1.0).rgb; m.rough = 0.3;
  }
}`,

  // The framed print: a sun going down in bands (left quarter, three quarters of the height).
  paintAtlas(c, w, h) {
    c.fillStyle = '#1a0f08'; c.fillRect(0, 0, w, h);
    const pw = w * 0.25, ph = h * 0.75;
    c.fillStyle = '#e9d9b0'; c.fillRect(0, 0, pw, ph);
    c.save(); c.beginPath(); c.rect(pw * 0.13, ph * 0.09, pw * 0.74, ph * 0.70); c.clip();
    c.fillStyle = '#d99a34'; c.fillRect(0, 0, pw, ph);
    ['#c9601f', '#b2431c', '#8f3118', '#6a3a20'].forEach((k, i) => { c.fillStyle = k; c.beginPath(); c.arc(pw / 2, ph * 0.62, pw * (0.40 - i * 0.075), 0, 7); c.fill(); });
    c.fillStyle = '#4a2a18'; c.fillRect(0, ph * 0.62, pw, ph);
    for (let i = 0; i < 5; i++) { c.fillStyle = '#d99a34'; c.fillRect(0, ph * (0.645 + i * 0.03), pw, 4 + i); }
    c.restore();
    c.fillStyle = '#6a3a20'; c.textAlign = 'center'; c.font = '700 62px Futura, "Avenir Next", Arial, sans-serif';
    c.fillText('REC ROOM', pw / 2, ph * 0.9, pw * 0.74);
    paintLabels(c, w, h, (px) => `700 ${px}px Futura, "Avenir Next Condensed", "Avenir Next", Arial, sans-serif`);
    // the name as a sign painter had it on the cabinet, its three stripes under it
    c.fillStyle = '#000'; c.fillRect(w / 2, h / 4, w / 2, h / 4);
  },
};
