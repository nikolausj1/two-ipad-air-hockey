// Ping Pong scene 1, Retro: a green table, played on for years, in a wood-panelled basement of the 1970s.
// Warm hanging lamps, worn vinyl tiles, the three stripes of the other Retro scenes on the wall, a
// flip-card scorer. The palette is Air Hockey's Retro table's.

import { COURT } from './court.js';
import { primList, makeLamps, TABLE_GLSL } from './view-trace.js';
import { netPosts, boardPlaces, boardBoxes } from './scene-parts.js';

const { W, L, H } = COURT;

export const retro = {
  id: 'retro',
  exposure: 1.05,
  vignette: 0.5,
  ambUp: [0.13, 0.085, 0.05], ambDn: [0.03, 0.07, 0.03], ambFloor: [0.08, 0.05, 0.028],
  envHi: [0.16, 0.10, 0.06], envLo: [0.09, 0.05, 0.028],
  tableGloss: 0.2,
  net: { thread: [0.05, 0.075, 0.04], tape: [0.72, 0.66, 0.54], glow: 0 },
  ball: { col: [0.88, 0.85, 0.76], ink: [0.35, 0.05, 0.03], glow: [0, 0, 0] },
  mark: [0.95, 0.9, 0.8],

  // The key hangs to one side (the same side of the world on both devices), so the ball's shadow slides away
  // from it as it rises; the pair at the corners rakes the net's shadow onto both halves.
  lamps: (lay) => makeLamps([
    { p: [lay.sgn * 0.8, 0, 1.75], half: [0.11, 0.11], aim: [0, 0, 0], e: [0.40, 0.30, 0.193] },
    { p: [-0.7, 1.7, 1.42], half: [0.12, 0.12], aim: [-0.35, 0.8, 0], e: [0.24, 0.18, 0.116] },
    { p: [0.7, -1.7, 1.42], half: [0.12, 0.12], aim: [0.35, -0.8, 0], e: [0.24, 0.18, 0.116] },
  ]),
  build(lay) {
    const o = primList();
    o.box(0, [0, 0, -0.011], [W / 2, L / 2, 0.011], 1, 0.0025);
    netPosts(o, 7);
    for (const x of [-1, 1]) o.box(1, [x * (W / 2 - 0.05), 0, -0.062], [0.014, L / 2 - 0.05, 0.04], 9);
    for (const y of [-1, 1]) {
      o.box(1, [0, y * (L / 2 - 0.05), -0.062], [W / 2 - 0.064, 0.014, 0.04], 9);
      o.box(1, [0, y * 0.95, -0.5], [0.58, 0.016, 0.032], 9);
      for (const x of [-1, 1]) {
        o.box(1, [x * 0.6, y * 0.28, -0.39], [0.032, 0.032, 0.37], 9, 0.006);
        o.box(1, [x * 0.6, y * 0.95, -0.39], [0.032, 0.032, 0.37], 9, 0.006);
      }
    }
    let boards;
    if (lay.view === 0) {
      // the skirting and the panelling behind the player's end, where a tall screen sees that far
      if (lay.duo) o.box(3, [0, Math.min(-2.75, (lay.bottomY + 0.12) * 1.1) - 0.1, 0.2], [4, 0.1, 0.96], 4);
      boards = boardPlaces(lay, -H + 0.07);
      boardBoxes(o, boards, 10, 0.03, 0.02);
    } else {
      const F = 3.15;
      o.box(3, [0, F + 0.1, 1.3], [4, 0.1, 2.1], 4);
      for (const x of [-1, 1]) o.box(3, [x * 2.25, 0.4, 1.3], [0.1, 2.85, 2.1], 4);
      // a teak sideboard with the scorer and a lamp on it
      o.box(2, [0, F - 0.27, -0.37], [1.02, 0.23, 0.26], 9, 0.006, 0, 2);
      for (const x of [-0.9, 0.9]) o.rod(2, [x, F - 0.42, -H], [x * 0.97, F - 0.4, -0.6], 0.018, 9);
      boards = [{ c: [0, F - 0.337, 0.125], r: [0.36, 0, 0], u: [0, 0, 0.18], near: true }];
      o.box(2, [0, F - 0.3, 0.125], [0.39, 0.035, 0.21], 10, 0.006);
      o.rod(2, [-0.76, F - 0.26, -0.11], [-0.76, F - 0.26, 0.1], 0.035, 12); // the lamp: a glazed foot
      o.rod(2, [-0.76, F - 0.26, 0.255], [-0.76, F - 0.26, 0.26], 0.15, 11, -1); // and its globe
      // records, a radio
      o.box(2, [0.62, F - 0.24, 0.0], [0.17, 0.07, 0.10], 13, 0.012);
      o.box(3, [1.28, F - 0.02, 0.62], [0.24, 0.014, 0.33], 14, 0.004); // a framed print
      o.box(3, [0, F - 0.005, -H + 0.05], [4, 0.012, 0.05], 9, 0.004);
    }
    return { prims: o.done(), boards };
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
  vec3 wd = vec3(0.0); // everything wooden asks here: one call keeps the shader small
  if (id == 4 || id == 9 || id == 10) {
    vec2 q; vec3 a, b; float s;
    if (id == 4) {
      bool sd = abs(h.n.x) > 0.5; float u = sd ? P.y : P.x, t = fract(u / 0.61), k = t < 0.27 ? 0.0 : t < 0.62 ? 1.0 : 2.0;
      q = vec2(P.z, u); a = vec3(0.150, 0.066, 0.027); b = vec3(0.285, 0.142, 0.062); s = 9.0 * hash12(vec2(floor(u / 0.61) * 3.0 + k, sd ? 5.0 : 1.0));
    } else if (id == 9) {
      vec3 an = abs(h.n);
      q = h.h.z > max(h.h.x, h.h.y) ? vec2(h.lp.z, h.lp.x + h.lp.y) : an.z > 0.5 ? (h.h.x > h.h.y ? h.lp.xy : h.lp.yx) : (h.h.x > h.h.y ? h.lp.xz : h.lp.yz);
      a = vec3(0.17, 0.075, 0.030); b = vec3(0.34, 0.17, 0.075); s = P.y > 2.0 ? 2.0 : 1.0;
    } else { q = h.h.x > h.h.z ? h.lp.xz + h.lp.y : h.lp.xy; a = vec3(0.10, 0.042, 0.018); b = vec3(0.20, 0.09, 0.04); s = 5.0; }
    wd = wood(q, a, b, s);
  }
  if (id == 1) {
    vec2 p = h.lp.xy, w = p * uSgn;
    vec2 e2 = HT - abs(p); float e = min(e2.x, e2.y);
    if (h.n.z > 0.5) {
      float n = fbm(w * 4.0 + 3.0), n2 = fbm(w * vec2(18.0, 7.0) + 8.0), g = vnoise(w * 700.0);
      vec3 grn = vec3(0.026, 0.100, 0.056) * (0.80 + 0.38 * n);
      // faded in the middle of each half where years of balls have landed
      float play = exp(-pow((abs(p.y) - 0.95) / 0.42, 2.0) - pow(p.x / 0.5, 2.0));
      grn = mix(grn, vec3(0.07, 0.17, 0.095), 0.42 * play * (0.4 + n2));
      float sc = smoothstep(0.66, 0.84, fbm(w * vec2(40.0, 11.0) + 9.0));
      grn = mix(grn, vec3(0.10, 0.20, 0.13), 0.09 * sc);
      // hairline scratches
      vec2 r1 = vec2(w.x * 0.92 + w.y * 0.39, w.y * 0.92 - w.x * 0.39);
      float hs = smoothstep(0.93, 1.0, vnoise(vec2(r1.x * 260.0, r1.y * 2.6))) * smoothstep(0.45, 0.75, vnoise(w * 3.3 + 40.0));
      grn = mix(grn, vec3(0.13, 0.22, 0.15), 0.30 * hs);
      float ln = lineMask(p, 0.0009) * (1.0 - 0.75 * smoothstep(0.60, 0.74, fbm(w * 34.0 + 2.0)) * (0.35 + 0.65 * smoothstep(0.02, 0.0, abs(p.x))));
      vec3 c = mix(grn, vec3(0.62, 0.57, 0.45) * (0.82 + 0.25 * n2), ln);
      // two rings a glass left
      for (int i = 0; i < 2; i++) { vec2 cc = i == 0 ? vec2(0.47, -0.52) : vec2(-0.55, 0.88); float d = length(w - cc); float a = vnoise(vec2(atan(w.y - cc.y, w.x - cc.x) * 2.0, float(i) * 9.0));
        c = mix(c, c * 1.75 + 0.012, 0.42 * smoothstep(0.0032, 0.0008, abs(d - 0.036)) * smoothstep(0.25, 0.6, a)); }
      // chips along the edge show the board under the paint
      float ch = smoothstep(0.0, 0.004, fbm(w * 26.0 + 60.0) * 0.022 - 0.0125 - e * 0.55);
      c = mix(c, vec3(0.30, 0.19, 0.09) * (0.7 + 0.6 * g), ch);
      c *= 1.0 - 0.8 * (1.0 - smoothstep(0.0012, 0.0026, abs(p.y)));
      m.alb = c;
      m.rough = 0.40 + 0.16 * n + 0.1 * play + 0.2 * ch;
      m.f0 = 0.028;
      m.n = normalize(m.n + vec3((g - 0.5) * 0.045 + (fbm(w * 6.0) - 0.5) * 0.035, (vnoise(w * 700.0 + 31.0) - 0.5) * 0.045, 0.0));
    } else {
      float a = abs(h.n.x) > 0.5 ? p.y : p.x;
      float ch = smoothstep(0.55, 0.62, fbm(vec2(a * 9.0, h.lp.z * 60.0)));
      m.alb = mix(vec3(0.03, 0.075, 0.045), vec3(0.24, 0.15, 0.075) * (0.7 + 0.6 * vnoise(vec2(a * 300.0, h.lp.z * 300.0))), ch); m.rough = 0.6;
    }
  } else if (id == 0) {
    // vinyl tiles, two browns not far apart, waxed once and walked on since
    vec2 w = P.xy * uSgn / 0.305; vec2 c = floor(w), q = fract(w);
    float r = hash12(c + 20.0), chk = mod(c.x + c.y, 2.0);
    float mar = fbm(w * vec2(1.6, 5.0) + r * 40.0), g = fbm(w * 22.0 + r * 9.0);
    vec3 a = mix(vec3(0.168, 0.098, 0.052), vec3(0.245, 0.165, 0.093), chk) * (0.86 + 0.26 * r);
    a = mix(a, a * 1.45, smoothstep(0.5, 0.85, mar) * 0.55) * (0.82 + 0.34 * g);
    float ed = min(min(q.x, 1.0 - q.x), min(q.y, 1.0 - q.y)) * 0.305;
    float gr = 1.0 - smoothstep(0.0008, 0.0022, ed);
    a *= 1.0 - 0.62 * gr;
    a *= 1.0 - 0.18 * (1.0 - smoothstep(0.0, 0.03, ed)) * g;
    // where the players have stood
    vec2 s = vec2(P.x * 0.9, abs(P.y) - 1.95);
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
      vec2 q = vec2(P.x - 0.78, P.z - 0.30);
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
      vec3 l = vec3(-0.76, P.y - 0.26, 0.27) - P; float d2 = dot(l, l);
      vec2 r = vec2(length(l.xy), l.z);
      float cone = smoothstep(0.35, 0.95, abs(r.y) / (r.x + 0.01)) * 0.9 + 0.16;
      m.emit += c * vec3(1.0, 0.62, 0.30) * cone * 0.115 / (d2 + 0.03);
    }
    m.alb = c;
    m.n = normalize(m.n + (side ? vec3(0.0, gr * 0.5 * sign(t - 0.5), 0.0) : vec3(gr * 0.5 * sign(t - 0.5), 0.0, 0.0)));
  } else if (id == 9) {
    m.alb = wd;
    m.rough = 0.42;
    if (h.tag > 1.5 && abs(h.n.y) > 0.5) { // the sideboard's doors
      float u = abs(fract(h.lp.x / 0.68 + 0.5) - 0.5) * 0.68; m.alb *= 1.0 - 0.8 * (1.0 - smoothstep(0.002, 0.005, u));
      vec2 kq = vec2(abs(u - 0.05), h.lp.z - 0.05); if (length(kq) < 0.014) { m.alb = vec3(0.65, 0.45, 0.18); m.metal = 1.0; m.rough = 0.35; }
    }
    if (h.tag > 1.5) { vec3 l = vec3(-0.76, 0.0, 0.62) - h.lp; m.emit += m.alb * vec3(1.0, 0.62, 0.3) * 0.05 / (dot(l, l) + 0.05) * max(h.n.z, 0.15); }
  } else if (id == 10) { m.alb = wd; m.rough = 0.38; }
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
  else if (id == 7) { m.alb = vec3(0.30, 0.285, 0.26) * (0.8 + 0.3 * vnoise(h.lp.xy * 60.0)); m.metal = 1.0; m.rough = 0.62; }
  else if (id == 90) { bool tp = P.z > ${(COURT.NET_H - 0.016).toFixed(4)}; m.alb = tp ? vec3(0.7, 0.63, 0.5) : vec3(0.04, 0.06, 0.03); m.rough = 0.8; }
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
  },
};
