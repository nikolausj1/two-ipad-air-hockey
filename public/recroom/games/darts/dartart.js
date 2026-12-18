// Darts: one dart, drawn at any pose (CONTRACT-darts.md section 8). Every dart in the game goes
// through here: in the hand, in the air, stuck in the board, on the floor, in the holder, on a chip.
//
// How it is drawn. The dart is a body of revolution (point, barrel, shaft) with four flat vanes at
// right angles round the shaft. The three round parts are baked once per look, set and size
// bucket into small side-on sprites (dark edges, body colour, knurled rings), and each frame they
// are stamped along the dart's axis, squashed by cos(pitch) in length and scaled by depth in
// width. Light stays above the screen at any yaw, so the highlight and the underside shade are
// two thin strokes laid on each part per frame rather than baked. The vanes are real 3D: each is
// a polygon in the (axis, radius) plane turned by `roll`, projected with the same basis, shaded by
// how it faces the light, and everything is drawn back to front by depth so the near flights cover
// the barrel when the dart points at the viewer.
//
// Pose convention (kept from the stand-in): the tip is at (x, y); the tail is at
// (x + cos(yaw) * len * cos(pitch), y + sin(yaw) * len * cos(pitch)). Parts nearer the viewer are
// drawn larger: 1 + 0.35 * (their height toward the viewer / len), so the flights are
// 1 + 0.35 * sin(pitch) at the tail.

/** Nine darts. `DART_STYLES[look][set]`. Colours are hex. */
export const DART_STYLES = [
  // Look 0, Pub: brass, cane and feathers; set 2 is the heavy dark tungsten pair.
  [
    {
      name: 'Feather',
      barrel: { kind: 'brass', base: '#c79a3e', len: 0.4, r: 0.033 },
      shaft: { kind: 'cane', base: '#c9a46a', r: 0.0125 },
      point: { kind: 'steel', base: '#d9dde0' },
      flight: { shape: 'feather', base: '#efe6cf', accent: '#a8341f', edge: '#8a7a5c' },
    },
    {
      name: 'Red cut',
      barrel: { kind: 'brass', base: '#b78a35', len: 0.36, r: 0.037 },
      shaft: { kind: 'cane', base: '#b98f55', r: 0.0135 },
      point: { kind: 'steel', base: '#d9dde0' },
      flight: { shape: 'kite', base: '#c4281d', accent: '#f1e7cc', edge: '#5a1510' },
    },
    {
      name: 'Tungsten',
      barrel: { kind: 'tungsten', base: '#5f646b', len: 0.31, r: 0.044 },
      shaft: { kind: 'dark', base: '#2a2724', r: 0.0145 },
      point: { kind: 'steel', base: '#cfd3d7' },
      flight: { shape: 'wide', base: '#1c5aa8', accent: '#e8ddb5', edge: '#0d2a52' },
    },
  ],
  // Look 1, Arcade: moulded plastic in 80s colours, a soft tip, glossy flights.
  [
    {
      name: 'Magenta',
      barrel: { kind: 'plastic', base: '#17b9c9', ring: '#f2f7f8', len: 0.4, r: 0.033 },
      shaft: { kind: 'plasticshaft', base: '#17b9c9', r: 0.0125 },
      point: { kind: 'soft', base: '#f4f1e8' },
      flight: { shape: 'kite', base: '#e6208f', accent: '#ffd6ee', edge: '#7a0b4a' },
    },
    {
      name: 'Sun',
      barrel: { kind: 'plastic', base: '#f08a1c', ring: '#fff1b8', len: 0.36, r: 0.037 },
      shaft: { kind: 'plasticshaft', base: '#f08a1c', r: 0.0135 },
      point: { kind: 'soft', base: '#ff4a3a' },
      flight: { shape: 'kite', base: '#ffd21e', accent: '#ff7a1a', edge: '#8a5a00' },
    },
    {
      name: 'Grape',
      barrel: { kind: 'plastic', base: '#6a2fc4', ring: '#b8f23a', len: 0.31, r: 0.044 },
      shaft: { kind: 'plasticshaft', base: '#6a2fc4', r: 0.0145 },
      point: { kind: 'soft', base: '#b8f23a' },
      flight: { shape: 'wide', base: '#8ee21f', accent: '#1f0a52', edge: '#1d5a00' },
    },
  ],
  // Look 2, Blacklight: dark barrels with glowing rings, flights that glow.
  [
    {
      name: 'Cyan',
      barrel: { kind: 'neon', base: '#14181f', glow: '#35f0ff', len: 0.4, r: 0.033 },
      shaft: { kind: 'neonshaft', base: '#1b2028', glow: '#35f0ff', r: 0.0125 },
      point: { kind: 'steel', base: '#b9e8ef' },
      flight: { shape: 'kite', base: '#1ad8ec', accent: '#6ff0ff', edge: '#8ff8ff', glow: '#35f0ff' },
    },
    {
      name: 'Magenta',
      barrel: { kind: 'neon', base: '#18121e', glow: '#ff3fd0', len: 0.36, r: 0.037 },
      shaft: { kind: 'neonshaft', base: '#1e1626', glow: '#ff3fd0', r: 0.0135 },
      point: { kind: 'steel', base: '#f0c4e8' },
      flight: { shape: 'kite', base: '#e41bb4', accent: '#ff6fe0', edge: '#ff8be6', glow: '#ff3fd0' },
    },
    {
      name: 'Lime',
      barrel: { kind: 'neon', base: '#13190f', glow: '#b6ff2a', len: 0.31, r: 0.044 },
      shaft: { kind: 'neonshaft', base: '#1a2114', glow: '#b6ff2a', r: 0.0145 },
      point: { kind: 'steel', base: '#d6f0a8' },
      flight: { shape: 'wide', base: '#8fe010', accent: '#c8ff5a', edge: '#d2ff6b', glow: '#b6ff2a' },
    },
  ],
];

// ---- numbers and colours ----------------------------------------------------------------------

const TIP_LEN = 0.14; // the point's share of the length
const FLIGHT_FROM = 0.64; // where the flights start along the axis
const SHAFT_END = 0.92; // the shaft stops short of the flights' tail edge
const MIN_PX = 1.15; // no round part is drawn thinner than this on screen
const DEPTH = 0.35; // perspective: 1 + DEPTH * (height toward the viewer / len)

function num(v, d) {
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
}

function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function css(c, a) {
  const r = Math.max(0, Math.min(255, Math.round(c[0])));
  const g = Math.max(0, Math.min(255, Math.round(c[1])));
  const b = Math.max(0, Math.min(255, Math.round(c[2])));
  return a == null || a >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${a})`;
}

const BLACK = [0, 0, 0];
const WHITE = [255, 255, 255];

// ---- flight shapes: (s along the axis, h out from it), fractions of len -------------------------

function clipAtS(pts, sMin) {
  // keep the part of a polygon with s >= sMin (one Sutherland-Hodgman pass)
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const ina = a[0] >= sMin;
    const inb = b[0] >= sMin;
    if (ina) out.push(a);
    if (ina !== inb) {
      const t = (sMin - a[0]) / (b[0] - a[0]);
      out.push([sMin, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

function featherPoints() {
  // a long rounded leaf with a slightly ragged edge
  const pts = [[0.62, 0]];
  const n = 11;
  for (let i = 1; i < n; i++) {
    const t = i / n;
    const s = 0.62 + t * 0.4;
    let h = 0.165 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.8)), 0.75);
    h *= 1 + 0.05 * Math.sin(i * 5.3);
    pts.push([s, h]);
  }
  pts.push([1.02, 0.02], [1.02, 0]);
  return pts;
}

const SHAPES = {
  kite: [[0.65, 0], [0.7, 0.03], [0.8, 0.1], [0.9, 0.14], [0.98, 0.135], [1.0, 0.1], [1.0, 0]],
  wide: [[0.67, 0], [0.7, 0.045], [0.78, 0.125], [0.9, 0.17], [0.99, 0.165], [1.0, 0.12], [1.0, 0]],
  feather: featherPoints(),
};

const SHAPE_EXTRA = {};
for (const k of Object.keys(SHAPES)) {
  const pts = SHAPES[k];
  const barbs = [];
  if (k === 'feather') {
    // short strokes fanned back from the quill to the edge
    for (let i = 0; i < 9; i++) {
      const s0 = 0.64 + i * 0.037;
      const s1 = Math.min(1.0, s0 + 0.075);
      let hEdge = 0;
      for (let j = 1; j < pts.length - 2; j++) {
        if (pts[j][0] >= s1) {
          hEdge = pts[j][1];
          break;
        }
      }
      barbs.push([s0, 0.004, s1, hEdge * 0.92]);
    }
  }
  SHAPE_EXTRA[k] = { accent: clipAtS(pts, k === 'wide' ? 0.9 : 0.9), barbs };
}

// ---- baked parts --------------------------------------------------------------------------------

const BUCKETS = [64, 128, 256, 512];
const spriteCache = new Map();

function makeCanvas(w, h) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = Math.max(2, Math.ceil(w));
  c.height = Math.max(2, Math.ceil(h));
  return c;
}

/** Radius profile [[s, r], ...] of a part, s from the tip. */
function profileOf(part, spec) {
  if (part === 'point') {
    const soft = spec.point.kind === 'soft';
    const end = soft ? 0.11 : TIP_LEN + 0.01;
    return soft
      ? [[0, 0.004], [0.012, 0.0085], [0.05, 0.012], [end, 0.0125], [TIP_LEN + 0.006, 0.0125]]
      : [[0, 0.0015], [0.04, 0.005], [end, 0.0105]];
  }
  const R = spec.barrel.r;
  const b0 = TIP_LEN;
  const b1 = TIP_LEN + spec.barrel.len;
  if (part === 'barrel') {
    const L = b1 - b0;
    return [
      [b0, R * 0.55],
      [b0 + L * 0.1, R * 0.92],
      [b0 + L * 0.2, R],
      [b0 + L * 0.82, R],
      [b0 + L * 0.94, R * 0.86],
      [b1, R * 0.72],
    ];
  }
  const r = spec.shaft.r;
  return [
    [b1 - 0.008, r * 1.1],
    [b1 + 0.03, r * 1.05],
    [SHAFT_END, r * 0.85],
  ];
}

function partKind(part, spec) {
  return part === 'point' ? spec.point : part === 'barrel' ? spec.barrel : spec.shaft;
}

function bakePart(look, set, part, B) {
  const key = `${look}/${set}/${part}/${B}`;
  if (spriteCache.has(key)) return spriteCache.get(key);
  const spec = DART_STYLES[look][set];
  const prof = profileOf(part, spec);
  const s0 = prof[0][0];
  const s1 = prof[prof.length - 1][0];
  let rMax = 0;
  for (const p of prof) rMax = Math.max(rMax, p[1]);
  const neon = look === 2 && part !== 'point';
  const pad = Math.ceil(2 + (neon ? 0.03 * B : 0));
  const wPx = (s1 - s0) * B;
  const hPx = rMax * 2 * B;
  const cv = makeCanvas(wPx + pad * 2, hPx + pad * 2);
  if (!cv) {
    spriteCache.set(key, null);
    return null;
  }
  const g = cv.getContext('2d');
  const cy = cv.height / 2;
  const R = rMax * B;
  const pk = partKind(part, spec);
  const base = rgb(pk.base);
  const edge = mix(base, BLACK, 0.58);
  const mid = mix(base, BLACK, 0.18);
  const lit = mix(base, WHITE, part === 'point' ? 0.55 : 0.28);

  // silhouette
  const X = (s) => pad + (s - s0) * B;
  const sil = new Path2D();
  sil.moveTo(X(prof[0][0]), cy - prof[0][1] * B);
  for (let i = 1; i < prof.length; i++) sil.lineTo(X(prof[i][0]), cy - prof[i][1] * B);
  for (let i = prof.length - 1; i >= 0; i--) sil.lineTo(X(prof[i][0]), cy + prof[i][1] * B);
  sil.closePath();

  g.save();
  g.clip(sil);
  const grad = g.createLinearGradient(0, cy - R, 0, cy + R);
  const metal = pk.kind === 'brass' || pk.kind === 'tungsten' || pk.kind === 'steel';
  grad.addColorStop(0, css(edge));
  grad.addColorStop(0.2, css(mid));
  grad.addColorStop(metal ? 0.42 : 0.4, css(lit));
  grad.addColorStop(metal ? 0.52 : 0.5, css(base));
  grad.addColorStop(0.8, css(mix(base, BLACK, 0.3)));
  grad.addColorStop(1, css(mix(base, BLACK, 0.7)));
  g.fillStyle = grad;
  g.fillRect(0, 0, cv.width, cv.height);

  if (part === 'barrel') decorateBarrel(g, spec, pk, prof, X, cy, R, B, base, look);
  else if (part === 'shaft') decorateShaft(g, spec, pk, prof, X, cy, R, B, base, look);
  g.restore();

  // crisp dark outline so the part holds against a busy ground
  g.strokeStyle = css(mix(base, BLACK, 0.7), 0.7);
  g.lineWidth = Math.max(1, B * 0.003);
  g.stroke(sil);

  const out = { cv, pad, s0, s1, rMax, wPx, hPx };
  spriteCache.set(key, out);
  return out;
}

function decorateBarrel(g, spec, pk, prof, X, cy, R, B, base, look) {
  const b0 = prof[0][0];
  const b1 = prof[prof.length - 1][0];
  const L = b1 - b0;
  const g0 = b0 + L * 0.24;
  const g1 = b0 + L * 0.8;
  const dark = css(mix(base, BLACK, 0.7), 0.55);
  const light = css(mix(base, WHITE, 0.55), 0.4);
  if (pk.kind === 'brass' || pk.kind === 'tungsten') {
    // knurled grip: fine rings, deeper grooves at both ends of the grip
    const step = pk.kind === 'tungsten' ? 0.0085 : 0.011;
    g.lineWidth = Math.max(0.6, step * B * 0.42);
    for (let s = g0; s <= g1; s += step) {
      const x = X(s);
      g.strokeStyle = dark;
      g.beginPath();
      g.moveTo(x, cy - R);
      g.lineTo(x, cy + R);
      g.stroke();
      g.strokeStyle = light;
      g.beginPath();
      g.moveTo(x + g.lineWidth * 1.1, cy - R);
      g.lineTo(x + g.lineWidth * 1.1, cy + R);
      g.stroke();
    }
    g.lineWidth = Math.max(1, 0.006 * B);
    g.strokeStyle = css(mix(base, BLACK, 0.8), 0.85);
    for (const s of [b0 + L * 0.2, b0 + L * 0.84]) {
      g.beginPath();
      g.moveTo(X(s), cy - R);
      g.lineTo(X(s), cy + R);
      g.stroke();
    }
  } else if (pk.kind === 'plastic') {
    // moulded ridges and one coloured band
    const ring = rgb(pk.ring);
    g.fillStyle = css(ring, 0.95);
    g.fillRect(X(b0 + L * 0.7), cy - R, L * 0.1 * B, R * 2);
    g.lineWidth = Math.max(1, 0.005 * B);
    g.strokeStyle = css(mix(base, BLACK, 0.6), 0.6);
    for (const f of [0.22, 0.3, 0.38, 0.46, 0.54, 0.62, 0.7, 0.8]) {
      g.beginPath();
      g.moveTo(X(b0 + L * f), cy - R);
      g.lineTo(X(b0 + L * f), cy + R);
      g.stroke();
    }
  } else if (pk.kind === 'neon') {
    // grip rings drawn as light: a wide soft pass, then a hot thin one
    const gl = rgb(pk.glow);
    const rings = [];
    for (let s = g0; s <= g1; s += 0.016) rings.push(s);
    for (const pass of [0, 1]) {
      g.lineWidth = pass ? Math.max(0.8, 0.0065 * B) : Math.max(2, 0.02 * B);
      g.strokeStyle = pass ? css(mix(gl, WHITE, 0.55)) : css(gl, 0.22);
      g.beginPath();
      for (const s of rings) {
        g.moveTo(X(s), cy - R);
        g.lineTo(X(s), cy + R);
      }
      g.stroke();
    }
    g.lineWidth = Math.max(1, 0.008 * B);
    g.strokeStyle = css(gl, 0.9);
    for (const s of [b0 + L * 0.12, b0 + L * 0.9]) {
      g.beginPath();
      g.moveTo(X(s), cy - R);
      g.lineTo(X(s), cy + R);
      g.stroke();
    }
  }
}

function decorateShaft(g, spec, pk, prof, X, cy, R, B, base, look) {
  const s0 = prof[0][0];
  const s1 = prof[prof.length - 1][0];
  if (pk.kind === 'cane') {
    // fine grain lengthways and a node line or two
    g.lineWidth = Math.max(0.6, 0.002 * B);
    g.strokeStyle = css(mix(base, BLACK, 0.5), 0.35);
    for (const f of [-0.45, 0.1, 0.5]) {
      g.beginPath();
      g.moveTo(X(s0), cy + f * R);
      g.lineTo(X(s1), cy + f * R);
      g.stroke();
    }
    g.lineWidth = Math.max(0.8, 0.004 * B);
    g.strokeStyle = css(mix(base, BLACK, 0.7), 0.6);
    g.beginPath();
    g.moveTo(X(s0 + (s1 - s0) * 0.55), cy - R);
    g.lineTo(X(s0 + (s1 - s0) * 0.55), cy + R);
    g.stroke();
  } else if (pk.kind === 'plasticshaft') {
    g.lineWidth = Math.max(0.8, 0.0035 * B);
    g.strokeStyle = css(mix(base, BLACK, 0.55), 0.6);
    for (const f of [0.12, 0.4, 0.7]) {
      g.beginPath();
      g.moveTo(X(s0 + (s1 - s0) * f), cy - R);
      g.lineTo(X(s0 + (s1 - s0) * f), cy + R);
      g.stroke();
    }
  } else if (pk.kind === 'neonshaft') {
    const gl = rgb(pk.glow);
    g.lineWidth = Math.max(1, 0.008 * B);
    g.strokeStyle = css(mix(gl, WHITE, 0.4), 0.95);
    for (const f of [0.08, 0.92]) {
      g.beginPath();
      g.moveTo(X(s0 + (s1 - s0) * f), cy - R);
      g.lineTo(X(s0 + (s1 - s0) * f), cy + R);
      g.stroke();
    }
  }
}

// ---- per-style flight colours, quantised by how the vane faces the light ------------------------

const shadeCache = new Map();

function vaneShades(look, set) {
  const key = look * 3 + set;
  let s = shadeCache.get(key);
  if (s) return s;
  const f = DART_STYLES[look][set].flight;
  const base = rgb(f.base);
  const acc = rgb(f.accent);
  s = { main: [], accent: [], edge: css(rgb(f.edge), look === 2 ? 0.95 : 0.8) };
  const N = 6;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    // facing the light = 1.12 of the colour, edge on to it = 0.5
    const k = look === 2 ? 0.62 + 0.4 * t : 0.68 + 0.46 * t;
    s.main.push(css(k >= 1 ? mix(base, WHITE, k - 1) : mix(BLACK, base, k)));
    s.accent.push(css(k >= 1 ? mix(acc, WHITE, k - 1) : mix(BLACK, acc, k)));
  }
  shadeCache.set(key, s);
  return s;
}

// ---- the drawing ----------------------------------------------------------------------------------

let PX = 0;
let PY = 0;
// scratch for the back-to-front sort: [z, kind, index]
const order = [];
for (let i = 0; i < 8; i++) order.push([0, 0, 0]);

function scaleOf(ctx) {
  // device pixels per drawing unit, so sprites are baked sharp enough; 1 when unknown
  try {
    if (typeof ctx.getTransform === 'function') {
      const m = ctx.getTransform();
      const a = m && typeof m.a === 'number' ? Math.hypot(m.a, m.b) : 1;
      if (Number.isFinite(a) && a > 0) return a;
    }
  } catch (e) {
    /* fall through */
  }
  return 1;
}

function bucketFor(px) {
  for (const b of BUCKETS) if (px <= b) return b;
  return BUCKETS[BUCKETS.length - 1];
}

/**
 * @returns {{ draw: Function, shadow: Function, dispose: Function }}
 */
export function createDartArt() {
  /** Draw one round part (point, barrel or shaft) between its two ends. */
  function roundPart(ctx, part, look, set, sprite, pose, f) {
    const { x, y, L, cy, sy, cp, sp, yaw } = f;
    const prof = profileOf(part, DART_STYLES[look][set]);
    const sa = prof[0][0];
    const sb = prof[prof.length - 1][0];
    const zMid = ((sa + sb) / 2) * sp;
    const k = 1 + DEPTH * zMid;
    let rMax = 0;
    for (const p of prof) rMax = Math.max(rMax, p[1]);
    // never thinner than a pixel or so
    const wide = Math.max(k, MIN_PX / (2 * rMax * L));
    const x0 = x + cy * L * cp * sa;
    const y0 = y + sy * L * cp * sa;
    const x1 = x + cy * L * cp * sb;
    const y1 = y + sy * L * cp * sb;
    if (sprite && Math.abs(cp) > 0.01) {
      ctx.save();
      ctx.translate(x0, y0);
      ctx.rotate(yaw);
      ctx.scale((L * cp * (1 / f.B)) * 1, (L * wide) / f.B);
      ctx.drawImage(sprite.cv, -sprite.pad, -sprite.cv.height / 2);
      ctx.restore();
    } else if (!sprite) {
      // no canvas to bake on (node, or a refusal): a plain stroke of the part
      ctx.lineCap = 'butt';
      ctx.strokeStyle = DART_STYLES[look][set][part === 'point' ? 'point' : part].base;
      ctx.lineWidth = Math.max(MIN_PX, 2 * rMax * L * wide);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
    // the shine and the shade live on the side toward the light (screen up)
    if (part === 'point' && look !== 1) return;
    if (Math.abs(cp) < 0.02) return;
    let nx = -sy;
    let ny = cy;
    if (ny > 0) {
      nx = -nx;
      ny = -ny;
    }
    const up = Math.abs(ny); // 1 when the axis is level, 0 when it is upright on screen
    const rr = rMax * L * wide;
    const inset = (x1 - x0) * 0.08;
    const insetY = (y1 - y0) * 0.08;
    const pk = partKind(part, DART_STYLES[look][set]);
    ctx.lineCap = 'round';
    // underside shade
    ctx.strokeStyle = 'rgba(0,0,0,0.26)';
    ctx.lineWidth = Math.max(0.7, rr * 0.7);
    ctx.beginPath();
    ctx.moveTo(x0 - nx * rr * 0.55 * up + inset, y0 - ny * rr * 0.55 * up + insetY);
    ctx.lineTo(x1 - nx * rr * 0.55 * up - inset, y1 - ny * rr * 0.55 * up - insetY);
    ctx.stroke();
    // highlight
    const hot = look === 2 && part !== 'point' ? 0.28 : part === 'point' ? 0.8 : 0.55;
    ctx.strokeStyle =
      pk.kind === 'brass' ? `rgba(255,236,170,${hot})` : `rgba(255,255,255,${hot})`;
    ctx.lineWidth = Math.max(0.6, rr * 0.42);
    ctx.beginPath();
    ctx.moveTo(x0 + nx * rr * 0.4 * up + inset, y0 + ny * rr * 0.4 * up + insetY);
    ctx.lineTo(x1 + nx * rr * 0.4 * up - inset, y1 + ny * rr * 0.4 * up - insetY);
    ctx.stroke();
    if (part === 'barrel' && rr > 2.5) {
      // a hard thin glint inside the soft one
      ctx.strokeStyle = `rgba(255,255,255,${hot * 0.8})`;
      ctx.lineWidth = Math.max(0.5, rr * 0.12);
      ctx.beginPath();
      ctx.moveTo(x0 + nx * rr * 0.46 * up + inset * 1.6, y0 + ny * rr * 0.46 * up + insetY * 1.6);
      ctx.lineTo(x1 + nx * rr * 0.46 * up - inset * 1.6, y1 + ny * rr * 0.46 * up - insetY * 1.6);
      ctx.stroke();
    }
  }

  /** The cut end of the shaft, seen when the tail points toward us. */
  function shaftCap(ctx, look, set, f) {
    const { x, y, L, cy, sy, cp, sp, yaw } = f;
    if (sp < 0.08) return;
    const spec = DART_STYLES[look][set];
    const k = 1 + DEPTH * SHAFT_END * sp;
    const r = spec.shaft.r * 0.85 * L * Math.max(k, MIN_PX / (2 * spec.shaft.r * 0.85 * L));
    const tx = x + cy * L * cp * SHAFT_END;
    const ty = y + sy * L * cp * SHAFT_END;
    ctx.fillStyle = css(mix(rgb(spec.shaft.base), BLACK, 0.2));
    ctx.beginPath();
    ctx.ellipse(tx, ty, Math.max(0.1, r * sp), r, yaw, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = Math.max(0.5, r * 0.25);
    ctx.stroke();
  }

  function vane(ctx, look, set, a, f, bright, detail, glowPass) {
    const { x, y, L, cy, sy, cp, sp } = f;
    const spec = DART_STYLES[look][set];
    const fl = spec.flight;
    const shape = SHAPES[fl.shape];
    const extra = SHAPE_EXTRA[fl.shape];
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const rx = -sy * ca - cy * sp * sa;
    const ry = cy * ca - sy * sp * sa;
    const rz = cp * sa;
    // how the sheet faces the light (light from above and a little toward us)
    const nxv = sy * sa - cy * sp * ca;
    const nyv = -cy * sa - sy * sp * ca;
    const nzv = cp * ca;
    void nxv;
    const facing = Math.abs(nyv * -0.8 + nzv * 0.6);
    const q = Math.round(Math.min(1, facing) * 6);
    const shades = vaneShades(look, set);

    const proj = (s, h) => {
      const k = 1 + DEPTH * (s * sp + h * rz);
      PX = x + cy * L * cp * s + rx * h * L * k;
      PY = y + sy * L * cp * s + ry * h * L * k;
    };
    const trace = (pts) => {
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        proj(pts[i][0], pts[i][1]);
        if (i) ctx.lineTo(PX, PY);
        else ctx.moveTo(PX, PY);
      }
      ctx.closePath();
    };
    const edgeW = Math.max(0.7, L * 0.0065);

    if (glowPass) {
      // additive halo round the outline (look 2)
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = css(rgb(fl.glow), 0.2);
      ctx.lineWidth = edgeW * 5;
      trace(shape);
      ctx.stroke();
      ctx.strokeStyle = css(rgb(fl.glow), 0.35);
      ctx.lineWidth = edgeW * 2.4;
      ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
    }

    trace(shape);
    ctx.fillStyle = shades.main[q];
    ctx.fill();
    // the accent band at the tail
    if (fl.shape !== 'feather') {
      trace(extra.accent);
      ctx.fillStyle = shades.accent[q];
      ctx.fill();
    }
    // a sheet seen edge on still has a body: thicken it into a vane-coloured line
    const edgeOn = 1 - Math.min(1, Math.abs(nzv));
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (edgeOn > 0.35) {
      ctx.strokeStyle = shades.main[Math.max(q, 3)];
      ctx.lineWidth = Math.max(1, L * 0.014 * edgeOn);
      trace(shape);
      ctx.stroke();
    }
    // outline
    ctx.strokeStyle = shades.edge;
    ctx.lineWidth = edgeW;
    trace(shape);
    ctx.stroke();

    if (fl.shape === 'feather' && detail) {
      // quill and barbs
      ctx.strokeStyle = css(mix(rgb(fl.edge), BLACK, 0.2), 0.55);
      ctx.lineWidth = Math.max(0.5, L * 0.004);
      ctx.beginPath();
      for (const b of extra.barbs) {
        proj(b[0], b[1]);
        ctx.moveTo(PX, PY);
        proj(b[2], b[3]);
        ctx.lineTo(PX, PY);
      }
      ctx.stroke();
      // the red tip stripe of the feather
      ctx.strokeStyle = css(rgb(fl.accent), 0.7);
      ctx.lineWidth = Math.max(0.7, L * 0.006);
      ctx.beginPath();
      proj(0.7, 0.003);
      ctx.moveTo(PX, PY);
      proj(1.0, 0.012);
      ctx.lineTo(PX, PY);
      ctx.stroke();
    }

    if (look === 1 && detail) {
      // glossy: a bright streak near the leading edge
      ctx.lineCap = 'round';
      ctx.strokeStyle = `rgba(255,255,255,${0.45 * bright})`;
      ctx.lineWidth = Math.max(0.8, L * 0.012);
      ctx.beginPath();
      proj(0.75, 0.035);
      ctx.moveTo(PX, PY);
      proj(0.88, 0.1);
      ctx.lineTo(PX, PY);
      ctx.stroke();
    }

    if (look === 2) {
      // neon rim light
      ctx.strokeStyle = css(rgb(fl.edge), 0.95);
      ctx.lineWidth = Math.max(0.8, edgeW * 1.2);
      trace(shape);
      ctx.stroke();
    }
  }

  return {
    /** One dart: `pose` { x, y, len, yaw, pitch, roll, alpha }, `style` { look, set }. */
    draw(ctx, pose, style) {
      const L = num(pose.len, 0);
      const x = num(pose.x, 0);
      const y = num(pose.y, 0);
      if (!(L > 0.5)) return;
      const look = style && Number.isInteger(style.look) ? Math.max(0, Math.min(2, style.look)) : 0;
      const set = style && Number.isInteger(style.set) ? Math.max(0, Math.min(2, style.set)) : 1;
      const yaw = num(pose.yaw, 0);
      const pitch = num(pose.pitch, 0);
      const roll = num(pose.roll, 0);
      const alpha = pose.alpha == null ? 1 : Math.max(0, Math.min(1, num(pose.alpha, 1)));
      if (alpha <= 0) return;
      const cp = Math.cos(pitch);
      const sp = Math.sin(pitch);
      const f = {
        x,
        y,
        L,
        cy: Math.cos(yaw),
        sy: Math.sin(yaw),
        cp,
        sp,
        yaw,
        B: 64,
      };
      const detail = L >= 55;
      const bucket = bucketFor(L * scaleOf(ctx) * 1.1);
      f.B = bucket;

      // depth order: small z is far from the viewer
      const items = order;
      items[0][0] = (TIP_LEN / 2) * sp;
      items[0][1] = 1;
      items[1][0] = (TIP_LEN + DARTS_BARREL_MID(look, set)) * sp;
      items[1][1] = 2;
      items[2][0] = 0.7 * sp;
      items[2][1] = 3;
      let n = 3;
      const mid = (FLIGHT_FROM + 1) / 2;
      for (let i = 0; i < 4; i++) {
        const a = roll + (i * Math.PI) / 2;
        const sa = Math.sin(a);
        // a vane in the picture plane ties with the body: the body goes on top
        items[n][0] = mid * sp + 0.07 * cp * sa - 0.002;
        items[n][1] = 4;
        items[n][2] = a;
        n++;
      }
      // insertion sort, n is 7
      for (let i = 1; i < n; i++) {
        const it = items[i];
        const zi = it[0];
        const ki = it[1];
        const ai = it[2];
        let j = i - 1;
        while (j >= 0 && items[j][0] > zi) {
          items[j + 1][0] = items[j][0];
          items[j + 1][1] = items[j][1];
          items[j + 1][2] = items[j][2];
          j--;
        }
        items[j + 1][0] = zi;
        items[j + 1][1] = ki;
        items[j + 1][2] = ai;
      }

      const sprites = {
        point: bakePart(look, set, 'point', bucket),
        barrel: bakePart(look, set, 'barrel', bucket),
        shaft: bakePart(look, set, 'shaft', bucket),
      };
      ctx.save();
      ctx.globalAlpha = alpha;
      for (let i = 0; i < n; i++) {
        const kind = items[i][1];
        if (kind === 1) roundPart(ctx, 'point', look, set, sprites.point, pose, f);
        else if (kind === 2) roundPart(ctx, 'barrel', look, set, sprites.barrel, pose, f);
        else if (kind === 3) {
          roundPart(ctx, 'shaft', look, set, sprites.shaft, pose, f);
          shaftCap(ctx, look, set, f);
        } else vane(ctx, look, set, items[i][2], f, alpha, detail, look === 2);
      }
      ctx.restore();
    },

    /** Its soft shadow on the surface under it. `lift`: how far it floats above that surface, px. */
    shadow(ctx, pose, style, lift) {
      const L = num(pose.len, 0);
      if (!(L > 0.5)) return;
      const x = num(pose.x, 0);
      const y = num(pose.y, 0);
      const yaw = num(pose.yaw, 0);
      const pitch = num(pose.pitch, 0);
      const up = Math.max(0, num(lift, 0));
      const look = style && Number.isInteger(style.look) ? Math.max(0, Math.min(2, style.look)) : 0;
      const set = style && Number.isInteger(style.set) ? Math.max(0, Math.min(2, style.set)) : 1;
      const alpha = pose.alpha == null ? 1 : Math.max(0, Math.min(1, num(pose.alpha, 1)));
      if (alpha <= 0) return;
      const spec = DART_STYLES[look][set];
      const flat = L * Math.cos(pitch);
      const cy = Math.cos(yaw);
      const sy = Math.sin(yaw);
      // light from above and a little to the left: the shadow falls down and right, further as it lifts
      const ox = up * 0.32 + L * 0.02;
      const oy = up * 0.55 + L * 0.035;
      const soft = 1 + up / 45;
      const fade = alpha / (1 + up / 140);
      const wd = Math.max(1.2, spec.barrel.r * 2 * L * 1.05);
      const x0 = x + ox;
      const y0 = y + oy;
      const x1 = x + cy * flat + ox * 1.2;
      const y1 = y + sy * flat + oy * 1.2;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#000';
      const layers = look === 2 ? 0.7 : 1;
      for (const [w, a] of [[1, 0.2], [1.6, 0.09], [2.3, 0.05]]) {
        ctx.globalAlpha = a * fade * layers;
        ctx.lineWidth = wd * w * soft;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }
      // the flights cast the widest part
      ctx.globalAlpha = 0.06 * fade * layers;
      ctx.lineWidth = L * 0.2 * soft * (0.5 + 0.5 * Math.cos(pitch));
      ctx.beginPath();
      ctx.moveTo(x + cy * flat * 0.78 + ox * 1.1, y + sy * flat * 0.78 + oy * 1.1);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      ctx.restore();
    },

    dispose() {
      // the bakes are shared by every art object; nothing to give back one by one
    },
  };
}

function DARTS_BARREL_MID(look, set) {
  return DART_STYLES[look][set].barrel.len / 2;
}

// For the first-person view's 3D darts (view-fp3d.js): the same shapes and proportions as these drawings.
export { SHAPES as FLIGHT_SHAPES, SHAPE_EXTRA as FLIGHT_EXTRA, profileOf as dartProfile, TIP_LEN, FLIGHT_FROM, SHAFT_END };
