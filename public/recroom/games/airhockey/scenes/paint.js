// Small 2D-canvas helpers for painting the maps that bake.js lights. Plain canvas code with a seed
// (the same input always gives the same picture), no ctx.filter (older iPad Safari has none).
// Everything works in device pixels. Documented in docs/rec-room/CONTRACT-airhockey-bake.md.

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

/** '#rgb', '#rrggbb' or [r, g, b] (0..255) to [r, g, b]. */
function rgbOf(c) {
  if (Array.isArray(c)) return c;
  let s = String(c).replace('#', '');
  if (s.length === 3) s = s.replace(/./g, '$&$&');
  const n = parseInt(s, 16) || 0;
  return [n >> 16, (n >> 8) & 255, n & 255];
}

/** A seeded random source: a function that gives 0..1 (mulberry32). */
export function rng(seed = 1) {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A 256 x 256 lattice of random values, smoothly interpolated: value noise, 0..1.
function lattice(seed) {
  const r = rng(seed), t = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) t[i] = r();
  return t;
}
function vnoise(t, x, y, px = 256, py = 256) {
  let xi = Math.floor(x), yi = Math.floor(y);
  let fx = x - xi, fy = y - yi;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  xi = ((xi % px) + px) % px; yi = ((yi % py) + py) % py;
  const x1 = (xi + 1) % px, y1 = (yi + 1) % py;
  const a = t[((yi & 255) << 8) | (xi & 255)], b = t[((yi & 255) << 8) | (x1 & 255)];
  const c = t[((y1 & 255) << 8) | (xi & 255)], d = t[((y1 & 255) << 8) | (x1 & 255)];
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

function greyCanvas(w, h, fn, lo, hi) {
  const cv = canvasOf(w, h), c = cv.getContext('2d');
  const im = c.createImageData(cv.width, cv.height), d = im.data;
  let k = 0;
  for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++, k += 4) {
    d[k] = d[k + 1] = d[k + 2] = 255 * lerp(lo, hi, clamp(fn(x, y), 0, 1));
    d[k + 3] = 255;
  }
  c.putImageData(im, 0, 0);
  return cv;
}

/**
 * Grey value noise.
 * @param {{seed?:number, scale?:number, scaleX?:number, scaleY?:number, tile?:boolean, lo?:number, hi?:number}} [o]
 *   scale = size of a blob in px (scaleX / scaleY stretch it); tile = the edges meet; lo / hi = grey range 0..1
 */
export function noiseCanvas(w, h, o = {}) {
  return fbmCanvas(w, h, { ...o, octaves: 1 });
}

/** Fractal noise: noiseCanvas plus octaves (default 5), gain (0.5) and contrast (1.6; 1 = raw). */
export function fbmCanvas(w, h, o = {}) {
  const { seed = 1, scale = 64, scaleX = scale, scaleY = scale, tile = false, octaves = 5, gain = 0.5, lo = 0, hi = 1 } = o;
  const contrast = o.contrast === undefined ? (octaves > 1 ? 1.6 : 1) : o.contrast;
  const t = lattice(seed);
  // tiling needs a whole number of blobs across, at most the lattice's 256
  const nx = tile ? clamp(Math.round(w / scaleX), 1, 256) : w / scaleX, ny = tile ? clamp(Math.round(h / scaleY), 1, 256) : h / scaleY;
  const fx = nx / w, fy = ny / h;
  let norm = 0;
  for (let i = 0, a = 1; i < octaves; i++, a *= gain) norm += a;
  return greyCanvas(w, h, (x, y) => {
    let s = 0, a = 1, m = 1;
    for (let i = 0; i < octaves; i++) {
      const p = tile ? [nx * m, ny * m] : [256, 256];
      s += a * vnoise(t, x * fx * m + i * (tile ? 0 : 17.3), y * fy * m + i * (tile ? 0 : 5.7), p[0], p[1]);
      a *= gain; m *= 2;
    }
    return (s / norm - 0.5) * contrast + 0.5;
  }, lo, hi);
}

/**
 * A blurred copy (three box blurs, close to a Gaussian of about radiusPx / 2 sigma). Alpha is
 * handled premultiplied, so soft edges keep their colour.
 */
export function blurCanvas(src, radiusPx) {
  const w = src.width, h = src.height, out = canvasOf(w, h), oc = out.getContext('2d');
  if (radiusPx < 0.5) { oc.drawImage(src, 0, 0); return out; }
  // wide blurs work on a smaller copy: same look, far less to do
  const f = Math.max(1, Math.min(8, Math.floor(radiusPx / 6)));
  let cur = src, cw = w, ch = h;
  for (let s = f; s > 1; s /= 2) {
    const k = Math.min(2, s), nw = Math.max(1, Math.round(cw / k)), nh = Math.max(1, Math.round(ch / k));
    const n = canvasOf(nw, nh), nc = n.getContext('2d');
    nc.imageSmoothingQuality = 'high';
    nc.drawImage(cur, 0, 0, nw, nh);
    cur = n; cw = nw; ch = nh;
  }
  const small = canvasOf(cw, ch), c = small.getContext('2d', { willReadFrequently: true });
  c.drawImage(cur, 0, 0);
  const im = c.getImageData(0, 0, cw, ch), d = im.data, n = cw * ch;
  const a = new Float32Array(n * 4), b = new Float32Array(n * 4);
  for (let i = 0; i < n * 4; i += 4) {
    const al = d[i + 3] / 255;
    a[i] = d[i] * al; a[i + 1] = d[i + 1] * al; a[i + 2] = d[i + 2] * al; a[i + 3] = d[i + 3];
  }
  const r = Math.max(1, Math.round((radiusPx * (cw / w)) / 2));
  const pass = (s, t, len, lines, step, line) => {
    const k = 1 / (2 * r + 1);
    for (let l = 0; l < lines; l++) for (let q = 0; q < 4; q++) {
      const o = l * line + q, last = o + (len - 1) * step;
      let sum = s[o] * r;
      for (let i = 0; i <= r; i++) sum += s[o + Math.min(i, len - 1) * step];
      for (let i = 0; i < len; i++) {
        t[o + i * step] = sum * k;
        sum += s[Math.min(o + (i + r + 1) * step, last)] - s[Math.max(o + (i - r) * step, o)];
      }
    }
  };
  for (let i = 0; i < 3; i++) { pass(a, b, cw, ch, 4, cw * 4); pass(b, a, ch, cw, cw * 4, 4); }
  for (let i = 0; i < n * 4; i += 4) {
    const al = a[i + 3], k = al > 0.01 ? 255 / al : 0;
    d[i] = a[i] * k; d[i + 1] = a[i + 1] * k; d[i + 2] = a[i + 2] * k; d[i + 3] = al;
  }
  c.putImageData(im, 0, 0);
  oc.imageSmoothingQuality = 'high';
  oc.drawImage(small, 0, 0, w, h);
  return out;
}

/** A soft black disc for drop shadows: solid to r - blur, gone at r + blur. Side 2 * (r + blur). */
export function softDisc(r, blur, color = [0, 0, 0]) {
  const R = r + blur, cv = canvasOf(2 * Math.ceil(R), 2 * Math.ceil(R)), c = cv.getContext('2d');
  const m = cv.width / 2, g = c.createRadialGradient(m, m, 0, m, m, R), [cr, cg, cb] = rgbOf(color);
  const a0 = clamp((r - blur) / R, 0, 1);
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    g.addColorStop(a0 + (1 - a0) * t, `rgba(${cr},${cg},${cb},${1 - smooth(0, 1, t)})`);
  }
  c.fillStyle = g;
  c.fillRect(0, 0, cv.width, cv.height);
  return cv;
}

/**
 * A grid of air holes. The pitch is rounded to whole pixels and every hole is the same stamp on the
 * same sub-pixel spot, so the grid cannot beat into moire. Call it once per map with the same rect
 * and pitch and the holes line up. Ignores the context's transform (device px), respects its clip.
 * @param rect {x, y, w, h} or [x, y, w, h]
 * @param {{stagger?:boolean, soft?:number}} [o] stagger default true; soft = extra edge softness in px
 * @returns {{pitch:number, x0:number, y0:number, stagger:boolean}} centre of the first hole, real pitch
 */
export function perforation(c, rect, pitch, holeR, colour = '#000', o = {}) {
  const [x, y, w, h] = Array.isArray(rect) ? rect : [rect.x, rect.y, rect.w, rect.h];
  const { stagger = true, soft = 0 } = o;
  const p = Math.max(3, Math.round(pitch)), n = stagger ? p + (p & 1) : p;
  const [r, g, b] = rgbOf(colour);
  const tile = canvasOf(n, n), tc = tile.getContext('2d'), im = tc.createImageData(n, n);
  const half = Math.floor(n / (stagger ? 4 : 2)) + 0.5;   // the middle of a pixel
  const spots = [];
  for (const [sx, sy] of stagger ? [[half, half], [half + n / 2, half + n / 2]] : [[half, half]]) {
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) spots.push([sx + i * n, sy + j * n]);
  }
  for (let py = 0; py < n; py++) for (let px = 0; px < n; px++) {
    let cov = 0;
    for (let i = 0; i < 16; i++) {   // 4 x 4 samples a pixel
      const qx = px + ((i & 3) + 0.5) / 4, qy = py + ((i >> 2) + 0.5) / 4;
      let m = 0;
      for (const [sx, sy] of spots) {
        const d = Math.hypot(qx - sx, qy - sy);
        m = Math.max(m, soft > 0 ? 1 - smooth(holeR - soft, holeR + soft, d) : d < holeR ? 1 : 0);
      }
      cov += m / 16;
    }
    const k = (py * n + px) * 4;
    im.data[k] = r; im.data[k + 1] = g; im.data[k + 2] = b; im.data[k + 3] = cov * 255;
  }
  tc.putImageData(im, 0, 0);
  // whole tiles only, centred, so no hole is cut at the edge
  const nx = Math.floor(w / n), ny = Math.floor(h / n);
  const ox = Math.round(x + (w - nx * n) / 2), oy = Math.round(y + (h - ny * n) / 2);
  c.save();
  c.setTransform(1, 0, 0, 1, ox, oy);
  c.fillStyle = c.createPattern(tile, 'repeat');
  if (nx > 0 && ny > 0) c.fillRect(0, 0, nx * n, ny * n);
  c.restore();
  return { pitch: n, x0: ox + half, y0: oy + half, stagger };
}

/**
 * Paint a height profile across a path with nested strokes, widest first.
 * @param pathFn (c) => void: traces the path (beginPath is called for you)
 * @param width full width of the band in px
 * @param profileFn (t) => value: t is 0 on the path's line and 1 at the band's edge; the value is a
 *   height 0..1 (painted as grey) or a CSS colour string
 * @param {{step?:number, join?:string, cap?:string}} [o] step in px between strokes (default 0.5)
 */
export function profileStroke(c, pathFn, width, profileFn, o = {}) {
  const { step = 0.5, join = 'round', cap = 'butt' } = o;
  const n = Math.max(1, Math.ceil(width / 2 / step));
  c.save();
  c.lineJoin = join; c.lineCap = cap;
  let last = null;
  for (let i = 0; i < n; i++) {
    const v = profileFn(1 - (i + 0.5) / n);
    const g = typeof v === 'string' ? v : Math.round(clamp(v, 0, 1) * 255);
    if (g === last) continue;
    last = g;
    c.strokeStyle = typeof g === 'string' ? g : `rgb(${g},${g},${g})`;
    c.lineWidth = Math.max(0.01, width * (1 - i / n));
    c.beginPath();
    pathFn(c);
    c.stroke();
  }
  c.restore();
}

/** Trace a rounded rectangle (roundRect is missing on older Safari). No beginPath. */
export function roundRect(c, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

/**
 * The one-sided version of profileStroke: nested rounded rectangles from the given one inwards, so
 * a well (rails around a playfield) or a raised block gets a bevel on the inside of its outline
 * only. The rest is filled with the last value.
 * @param profileFn (t) => height 0..1 or a colour; t is 0 on the outline and 1 at `width` px inside
 * @param {{step?:number}} [o] step in px (default 0.5)
 */
export function profileRect(c, rect, r, width, profileFn, o = {}) {
  const [x, y, w, h] = Array.isArray(rect) ? rect : [rect.x, rect.y, rect.w, rect.h];
  const n = Math.max(1, Math.ceil(width / (o.step || 0.5)));
  let last = null;
  c.save();
  for (let i = 0; i <= n; i++) {
    const v = profileFn(i / n), d = (i / n) * width;
    const g = typeof v === 'string' ? v : Math.round(clamp(v, 0, 1) * 255);
    if (g === last) continue;
    last = g;
    c.fillStyle = typeof g === 'string' ? g : `rgb(${g},${g},${g})`;
    c.beginPath();
    roundRect(c, x + d, y + d, w - 2 * d, h - 2 * d, Math.max(0, r - d));
    c.fill();
  }
  c.restore();
}

// ---------------------------------------------------------------------------------------------
// Wood

// early = the pale wood between the lines, late = the lines, deep = pores and streaks (sRGB 0..255);
// ring = width of a year in wood units, line = how dark the lines are, streak = wide colour streaks
const WOODS = {
  walnut:   { early: [128, 86, 57], late: [72, 44, 28], deep: [36, 21, 14], pores: 0.8, ring: 7, line: 0.62, streak: 0.62, figure: 0.1 },
  oak:      { early: [196, 154, 101], late: [152, 109, 63], deep: [98, 65, 36], pores: 1, ring: 5.5, line: 0.8, streak: 0.25, figure: 0.05 },
  maple:    { early: [225, 192, 146], late: [203, 162, 114], deep: [160, 116, 76], pores: 0.12, ring: 9, line: 0.5, streak: 0.3, figure: 0.045 },
  mahogany: { early: [142, 70, 43], late: [98, 42, 27], deep: [54, 22, 15], pores: 0.75, ring: 11, line: 0.4, streak: 0.5, figure: 0.09 },
  teak:     { early: [168, 117, 67], late: [116, 74, 39], deep: [68, 42, 23], pores: 0.55, ring: 6, line: 0.7, streak: 0.45, figure: 0.07 },
};

/**
 * A board of wood, as three maps: { color, bump, rough }.
 * The rings are real geometry: a board is a flat cut through a log whose heart wanders, so the
 * straight lines at the sides and the long arches in the middle come out by themselves.
 * @param {object} [o]
 *   species 'walnut' | 'oak' | 'maple' | 'mahogany' | 'teak', or your own { early, late, deep, pores, ring, line, streak, figure }
 *   dir 'x' | 'y' (default the long side), seed, scale (px per "wood unit": use the devicePixelRatio),
 *   cut 0 (straight-grained quarter cut) .. 1 (arches in the middle of the board), contrast (1),
 *   gloss 0..1 for the rough map (0.5), pores 0..1 (overrides the species)
 */
export function woodGrainMaps(w, h, o = {}) {
  w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
  const sp = typeof o.species === 'object' ? { ...WOODS.walnut, ...o.species } : WOODS[o.species] || WOODS.walnut;
  const { seed = 1, dir = w >= h ? 'x' : 'y', scale = 2, cut = 0.6, contrast = 1, gloss = 0.5 } = o;
  const pores = o.pores === undefined ? sp.pores : o.pores;
  const color = canvasOf(w, h), bump = canvasOf(w, h), rough = canvasOf(w, h);
  const cc = color.getContext('2d'), bc = bump.getContext('2d'), rc = rough.getContext('2d');
  const ci = cc.createImageData(w, h), bi = bc.createImageData(w, h), ri = rc.createImageData(w, h);
  const cd = ci.data, bd = bi.data, rd = ri.data;
  const t = lattice(seed), rand = rng(seed + 77);
  const L = dir === 'x' ? w : h, A = dir === 'x' ? h : w;     // along the grain, across it
  const ring = sp.ring, across = A / scale;
  // where the heart of the log lies: beside the board for a quarter cut, under it for a flat cut
  const heart = lerp(-6 * ring - across * 0.6, across * (0.3 + 0.4 * rand()), cut);
  const depth = ring * lerp(8, 2.2 + rand(), cut);
  const offs = rand() * 200;

  // slow things, per position along the board: the heart drifts sideways and up and down
  const wander = new Float32Array(L), taper = new Float32Array(L);
  for (let a = 0; a < L; a++) {
    const u = a / scale;
    wander[a] = (vnoise(t, u / 260 + offs, 3.5) - 0.5) * 34 + (vnoise(t, u / 85 + offs, 9.5) - 0.5) * 7;
    taper[a] = (vnoise(t, u / 380 + offs, 20.5) - 0.5) * 70 * cut + (vnoise(t, u / 120, 27.5) - 0.5) * 9;
  }
  // every year has its own width and darkness: a warped ring count, and a tone per ring
  const ringTone = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) ringTone[i] = 0.25 + 0.75 * rand();

  for (let b = 0; b < A; b++) {
    const v = b / scale;
    for (let a = 0; a < L; a++) {
      const u = a / scale;
      const dy = v - heart - wander[a] + (vnoise(t, u / 60 + 60, v / 15) - 0.5) * 7 + (vnoise(t, u / 21 + 160, v / 5) - 0.5) * 1.3;
      const dz = depth + taper[a];
      const r0 = Math.sqrt(dy * dy + dz * dz) / ring;
      const rr = r0 + (vnoise(t, r0 * 0.37 + 5, 210.5) - 0.5) * 2.2;
      const id = Math.floor(rr), f = rr - id, tone = ringTone[id & 1023];
      // a soft rise into the dark late wood, then a quick stop: a tree's year. The fibres fray its edge
      const f1 = vnoise(t, u / 95 + 40, v * 0.95 + 11), f2 = vnoise(t, u / 34 + 90, v * 1.9 + 70);
      const ff = f + (f2 - 0.5) * 0.12;
      const late = smooth(0.2, 0.9, ff) * (1 - smooth(0.92, 1.03, ff)) * tone;
      // colour drifts over several years at a time, and along loose fibre bundles
      const st = vnoise(t, r0 * 0.21 + 80, u / 700 + 100.5) * 0.65 + vnoise(t, u / 260 + 15, v / 6.5 + 150) * 0.35;
      const fibre = (f1 - 0.5) * 0.26 + (f2 - 0.5) * 0.2;
      // figure: the shimmer that crosses the grain where the fibres tilt; leaning, broken, never a grid
      const lean = u + v * 0.55 + (vnoise(t, u / 50 + 7, v / 24 + 66) - 0.5) * 34;
      const fig = (vnoise(t, lean / 13 + 200, v / 90 + 33) - 0.5) * smooth(0.45, 0.8, vnoise(t, lean / 120 + 77, v / 55 + 88)) * 2 * sp.figure;
      const m = clamp((late * sp.line + fibre + (smooth(0.3, 0.75, st) - 0.4) * sp.streak + 0.2 - 0.35) * contrast + 0.35, 0, 1.25);
      const lift = 1 + fig + (f1 - 0.5) * 0.06;
      const x = dir === 'x' ? a : b, y = dir === 'x' ? b : a, k = (y * w + x) * 4;
      for (let q = 0; q < 3; q++) {
        const base = m < 1 ? lerp(sp.early[q], sp.late[q], m) : lerp(sp.late[q], sp.deep[q], (m - 1) * 1.6);
        cd[k + q] = base * lift;
      }
      const bv = 150 - late * 22 + (f1 - 0.5) * 26 + (f2 - 0.5) * 30;
      const rv = 255 * clamp(lerp(0.72, 0.26, gloss) + late * 0.05 + (f2 - 0.5) * 0.1 + (st - 0.5) * 0.05, 0, 1);
      bd[k] = bd[k + 1] = bd[k + 2] = bv;
      rd[k] = rd[k + 1] = rd[k + 2] = rv;
      cd[k + 3] = bd[k + 3] = rd[k + 3] = 255;
    }
  }
  cc.putImageData(ci, 0, 0); bc.putImageData(bi, 0, 0); rc.putImageData(ri, 0, 0);

  // pores: short dark dashes along the grain, in loose drifts
  if (pores > 0) {
    const count = Math.round(((L * A) / (scale * scale)) * 0.034 * pores);
    const [dr, dg, db] = sp.deep;
    for (const [c, style, alpha] of [[cc, `rgb(${dr},${dg},${db})`, 0.62], [bc, '#101010', 0.75], [rc, '#d8d8d8', 0.35]]) {
      const r = rng(seed + 501);
      c.save();
      if (dir === 'y') c.transform(0, 1, 1, 0, 0, 0);
      c.strokeStyle = style;
      for (let i = 0; i < count; i++) {
        const a = r() * L, b = r() * A, l = (2 + 13 * r() * r()) * scale, wd = (0.28 + 0.42 * r()) * scale, k = r(), sl = (r() - 0.5) * 0.02;
        if (vnoise(t, a / scale / 150 + 31, b / scale / 3.2 + 61) < 0.34 + 0.22 * k) continue;
        c.globalAlpha = alpha * (0.3 + 0.7 * k);
        c.lineWidth = wd;
        c.beginPath(); c.moveTo(a, b); c.lineTo(a + l, b + l * sl); c.stroke();
      }
      c.restore();
    }
  }
  return { color, bump, rough };
}

/** The colour of a wood board; woodGrainMaps gives its bump and roughness too. */
export function woodGrain(w, h, o = {}) {
  return woodGrainMaps(w, h, o).color;
}

// ---------------------------------------------------------------------------------------------
// Metal and wear

/**
 * Brushed metal as a tinted streak picture. Use it for the base colour, and in grey for bump.
 * @param {{seed?:number, dir?:'x'|'y', color?:string|number[], contrast?:number, length?:number, scale?:number}} [o]
 *   color default aluminium; contrast 0.16; length of a streak in px (240); scale = streak width in px (1)
 */
export function brushedMetal(w, h, o = {}) {
  const { seed = 1, dir = w >= h ? 'x' : 'y', color = [206, 208, 211], contrast = 0.16, length = 240, scale = 1 } = o;
  const cv = canvasOf(w, h), c = cv.getContext('2d');
  const W = cv.width, H = cv.height, im = c.createImageData(W, H), d = im.data;
  const t = lattice(seed), col = rgbOf(color);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = dir === 'x' ? x : y, v = (dir === 'x' ? y : x) / scale;
    const s = (vnoise(t, u / length, v * 0.93) - 0.5) * 0.9 + (vnoise(t, u / (length * 0.22) + 50, v * 0.71 + 99) - 0.5) * 0.7
      + (vnoise(t, u / (length * 2.5) + 20, v / 7 + 40) - 0.5) * 0.5;
    const k = (y * W + x) * 4, m = 1 + s * contrast;
    d[k] = col[0] * m; d[k + 1] = col[1] * m; d[k + 2] = col[2] * m; d[k + 3] = 255;
  }
  c.putImageData(im, 0, 0);
  return cv;
}

/**
 * Fine random scratches and arcs, drawn over what is there (a roughness or bump map).
 * @param {{seed?:number, count?:number, length?:number, width?:number, color?:string, alpha?:number,
 *   arcs?:number, angle?:number|null, spread?:number}} [o]
 *   length = longest in px (160); arcs = share that curves (0.5); angle = main direction in radians
 *   (null = any), spread around it (0.4). Lengths and strengths are skewed: many faint, few strong.
 */
export function scratches(c, rect, o = {}) {
  const [x, y, w, h] = Array.isArray(rect) ? rect : [rect.x, rect.y, rect.w, rect.h];
  const { seed = 1, count = 200, length = 160, width = 1, color = '#fff', alpha = 0.35, arcs = 0.5, angle = null, spread = 0.4 } = o;
  const r = rng(seed);
  c.save();
  c.beginPath(); c.rect(x, y, w, h); c.clip();
  c.strokeStyle = color; c.lineCap = 'round';
  for (let i = 0; i < count; i++) {
    const px = x + r() * w, py = y + r() * h, k = r(), l = length * (0.08 + 0.92 * k * k * k);
    const th = angle === null ? r() * Math.PI * 2 : angle + (r() - 0.5) * 2 * spread;
    const s = r();
    c.globalAlpha = alpha * (0.12 + 0.88 * s * s * s);
    c.lineWidth = width * (0.5 + 0.7 * r());
    const bend = r() < arcs ? (r() - 0.5) * l * 0.7 : (r() - 0.5) * l * 0.03;
    const dx = Math.cos(th), dy = Math.sin(th);
    c.beginPath();
    c.moveTo(px - dx * l / 2, py - dy * l / 2);
    c.quadraticCurveTo(px - dy * bend, py + dx * bend, px + dx * l / 2, py + dy * l / 2);
    c.stroke();
  }
  c.restore();
}
