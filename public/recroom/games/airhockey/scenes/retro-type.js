// Air Hockey scene "Retro": its lettering. Rounded 1970s display letters and numerals drawn as thick
// strokes (no font to download, the same on every device), and the three kinds of printed matter the
// words appear on: ink on the table, embossed label tape, and cream flip cards.

const GLYPH = {
  R: [7.2, 'M1 9V1H4A2.4 2.4 0 0 1 4 5.8H1M3.7 5.8L6.2 9'],
  E: [7, 'M6 1H3.5A2.5 2.5 0 0 0 1 3.5V6.5A2.5 2.5 0 0 0 3.5 9H6M1 5H5.2'],
  C: [7.2, 'M6.2 1H4A3 3 0 0 0 1 4V6A3 3 0 0 0 4 9H6.2'],
  O: [8, 'M4 1A3 3 0 0 0 1 4V6A3 3 0 0 0 7 6V4A3 3 0 0 0 4 1Z'],
  M: [10.8, 'M1 9V3.4A2.2 2.2 0 0 1 5.4 3.4V9M5.4 3.4A2.2 2.2 0 0 1 9.8 3.4V9'],
  0: [8, 'M4 1A3 3 0 0 0 1 4V6A3 3 0 0 0 7 6V4A3 3 0 0 0 4 1Z'],
  1: [5.4, 'M1.2 3L4 1V9'],
  2: [8, 'M1.1 3.6A2.9 2.6 0 0 1 6.9 3.6C6.9 5.9 1 6 1 9H7'],
  3: [8, 'M1.3 1H6.3L3.7 4.1C5.7 4 7 5 7 6.6C7 8.2 5.7 9 4 9C2.4 9 1.4 8.4 1 7.3'],
  4: [8.2, 'M5.3 9V1L1 6.8H7.2'],
  5: [8, 'M6.4 1H1.9L1.4 4.8C2.1 4.2 3 4 3.9 4C5.8 4 7 5 7 6.5C7 8.1 5.7 9 4 9C2.5 9 1.5 8.4 1 7.4'],
  6: [8, 'M5.7 1C2.8 1.8 1 3.9 1 6.3A3 2.7 0 1 0 4 3.6C2.6 3.6 1.4 4.6 1 6'],
  7: [8, 'M1 1H7L3.2 9'],
  8: [8, 'M4 4.7A2.4 1.85 0 1 1 4 1A2.4 1.85 0 1 1 4 4.7A3 2.15 0 1 1 4 9A3 2.15 0 1 1 4 4.7Z'],
  9: [8, 'M2.3 9C5.2 8.2 7 6.1 7 3.7A3 2.7 0 1 0 4 6.4C5.4 6.4 6.6 5.4 7 4'],
};
const paths = {};
const pathOf = (ch) => paths[ch] || (paths[ch] = new Path2D(GLYPH[ch][1]));

export const SANS = '"Futura", "Avenir Next", "Century Gothic", "Helvetica Neue", sans-serif';
const LABEL = '"Helvetica Neue", "Avenir Next", Helvetica, Arial, sans-serif';

/** Width of a string of display letters whose cap height is `h`. A space is 5 units. */
export function displayWidth(str, h, gap = 0.55) {
  let w = 0;
  for (const ch of str) w += ch === ' ' ? 4.2 : GLYPH[ch][0] + gap;
  return ((w - gap) * h) / 10;
}

/** Display letters centred on x, y; cap height h; weight in tenths of the height. */
export function display(c, str, x, y, h, color, weight = 2, gap = 0.55) {
  c.save();
  c.translate(x - displayWidth(str, h, gap) / 2, y - h / 2);
  c.scale(h / 10, h / 10);
  c.strokeStyle = color;
  c.lineWidth = weight;
  c.lineCap = 'butt';
  c.lineJoin = 'round';
  for (const ch of str) {
    if (ch === ' ') { c.translate(4.2, 0); continue; }
    c.stroke(pathOf(ch));
    c.translate(GLYPH[ch][0] + gap, 0);
  }
  c.restore();
}

/** Letter-spaced text centred on x, y (canvas letterSpacing is too new for older iPads). */
export function spaced(c, str, x, y, track) {
  let w = -track;
  for (const ch of str) w += c.measureText(ch).width + track;
  c.save();
  c.textAlign = 'left';
  c.textBaseline = 'middle';
  let q = x - w / 2;
  for (const ch of str) { c.fillText(ch, q, y); q += c.measureText(ch).width + track; }
  c.restore();
  return w;
}
export function spacedWidth(c, str, track) {
  let w = -track;
  for (const ch of str) w += c.measureText(ch).width + track;
  return w;
}

const canvasOf = (w, h) => {
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.ceil(w));
  cv.height = Math.max(1, Math.ceil(h));
  return cv;
};
function rr(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
function shadowed(c, d, blur, oy, a, fn) {
  c.save();
  c.shadowColor = `rgba(24,11,3,${a})`;
  c.shadowBlur = blur * d;
  c.shadowOffsetX = oy * 0.5 * d;
  c.shadowOffsetY = oy * d;
  fn();
  c.restore();
}

const TAPE = {
  black: ['#2a2623', '#161412', '#0b0a09'],
  orange: ['#c4531f', '#a23d13', '#6f2607'],
  blue: ['#236f86', '#175568', '#0b3440'],
  green: ['#5f7a30', '#48611f', '#2b3c10'],
  red: ['#a8281f', '#861a14', '#560d09'],
};

/**
 * A strip of embossed label tape. size = letter size in CSS px, d = device pixel ratio, minW = the
 * least width of the strip in CSS px. The canvas carries .w and .h, its CSS size; drawn centred.
 */
export function tapeSprite(str, size, kind, d, minW = 0) {
  const text = str.toUpperCase();
  const m = canvasOf(4, 4).getContext('2d');
  const fs = size * 0.84;
  const font = `700 ${fs}px ${LABEL}`;
  m.font = font;
  const track = fs * 0.13;
  const tw = spacedWidth(m, text, track);
  const w = Math.max(minW, tw + size * 1.15), h = size * 1.42, pad = size * 0.4 + 4;
  const cv = canvasOf((w + pad * 2) * d, (h + pad * 2) * d);
  cv.w = cv.width / d; cv.h = cv.height / d;
  const c = cv.getContext('2d');
  c.scale(d, d);
  c.translate(cv.w / 2, cv.h / 2);
  const [hi, mid, lo] = TAPE[kind] || TAPE.black;
  const x0 = -w / 2, y0 = -h / 2, sl = h * 0.035;
  const strip = () => { c.beginPath(); c.moveTo(x0, y0); c.lineTo(-x0 - sl, y0); c.lineTo(-x0, -y0); c.lineTo(x0 + sl, -y0); c.closePath(); };
  shadowed(c, d, Math.min(7, size * 0.16), Math.min(4, size * 0.07), 0.6, () => { c.fillStyle = mid; strip(); c.fill(); });
  c.save();
  strip(); c.clip();
  let g = c.createLinearGradient(0, y0, 0, -y0);
  g.addColorStop(0, hi); g.addColorStop(0.16, mid); g.addColorStop(0.55, mid); g.addColorStop(1, lo);
  c.fillStyle = g; c.fillRect(x0, y0, w, h);
  // a long soft sheen from the lamp, uneven where the tape is not quite flat
  g = c.createLinearGradient(x0, 0, -x0, 0);
  g.addColorStop(0, 'rgba(255,226,180,0.02)'); g.addColorStop(0.3, 'rgba(255,226,180,0.2)');
  g.addColorStop(0.46, 'rgba(255,226,180,0.08)'); g.addColorStop(0.66, 'rgba(255,226,180,0.15)'); g.addColorStop(1, 'rgba(255,226,180,0)');
  c.fillStyle = g; c.fillRect(x0, y0 + h * 0.08, w, h * 0.2);
  c.fillStyle = 'rgba(255,235,205,0.35)'; c.fillRect(x0, y0, w, Math.max(0.5, h * 0.018));
  c.fillStyle = 'rgba(0,0,0,0.35)'; c.fillRect(x0, -y0 - h * 0.03, w, h * 0.03);
  c.restore();
  // the letters: pushed up from behind, the plastic whitened where it stretched
  c.font = font;
  const letters = (dx, dy, col) => { c.fillStyle = col; spaced(c, text, dx, fs * 0.04 + dy, track); };
  const e = Math.max(0.5, size * 0.028);
  shadowed(c, d, size * 0.09, size * 0.045, 0.85, () => letters(0, 0, '#d9d2c4'));
  letters(-e * 0.6, -e, 'rgba(255,255,255,0.95)');
  letters(e * 0.5, e, '#a89f90');
  letters(0, 0, '#f3eee3');
  return cv;
}

/** Cream card stock with a soft edge and a shadow. */
function cardBase(c, d, w, h, r, lift) {
  shadowed(c, d, lift * 2.2, lift, 0.55, () => { c.fillStyle = '#e8dcbf'; rr(c, -w / 2, -h / 2, w, h, r); c.fill(); });
  c.save();
  rr(c, -w / 2, -h / 2, w, h, r); c.clip();
  let g = c.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
  g.addColorStop(0, '#f0e6cc'); g.addColorStop(0.5, '#e8dcbe'); g.addColorStop(1, '#d6c6a0');
  c.fillStyle = g; c.fillRect(-w / 2, -h / 2, w, h);
  // paper: fibres and foxing
  let s = 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 160; i++) {
    c.fillStyle = rnd() < 0.5 ? 'rgba(120,84,40,0.07)' : 'rgba(255,250,235,0.16)';
    c.fillRect((rnd() - 0.5) * w, (rnd() - 0.5) * h, 1 + rnd() * 5, 0.6);
  }
  c.strokeStyle = 'rgba(110,74,32,0.32)'; c.lineWidth = 1.2; rr(c, -w / 2, -h / 2, w, h, r); c.stroke();
  c.restore();
}

/** The card behind a line of text. */
export function plateSprite(w, h, d) {
  const pad = 14, r = Math.min(6, h * 0.12);
  const cv = canvasOf((w + pad * 2) * d, (h + pad * 2) * d);
  cv.w = cv.width / d; cv.h = cv.height / d;
  const c = cv.getContext('2d');
  c.scale(d, d); c.translate(cv.w / 2, cv.h / 2);
  cardBase(c, d, w, h, r, 4);
  if (h > 44) {
    c.strokeStyle = 'rgba(150,48,28,0.55)'; c.lineWidth = 1;
    rr(c, -w / 2 + 5, -h / 2 + 5, w - 10, h - 10, r * 0.6); c.stroke();
  }
  return cv;
}

/** A flip-scoreboard card with a numeral on it. */
export function numeralCard(str, size, color, d) {
  const dh = size * 0.74, w = Math.max(size * 0.86, displayWidth(str, dh) + size * 0.34), h = size * 1.2, pad = size * 0.2;
  const cv = canvasOf((w + pad * 2) * d, (h + pad * 2) * d);
  cv.w = cv.width / d; cv.h = cv.height / d;
  const c = cv.getContext('2d');
  c.scale(d, d); c.translate(cv.w / 2, cv.h / 2);
  cardBase(c, d, w, h, size * 0.05, size * 0.05);
  display(c, str, 0, size * 0.07, dh, color, 2.25);
  // two punched holes with the wire rings through them
  for (const s of [-1, 1]) {
    const x = s * w * 0.27, y = -h / 2 + size * 0.075, r = size * 0.03;
    c.fillStyle = '#2b1a0c'; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill();
    c.lineCap = 'round';
    c.strokeStyle = '#6d655a'; c.lineWidth = size * 0.026; c.beginPath(); c.moveTo(x, y); c.lineTo(x, y - size * 0.11); c.stroke();
    c.strokeStyle = '#efe6d6'; c.lineWidth = size * 0.009; c.beginPath(); c.moveTo(x - size * 0.004, y); c.lineTo(x - size * 0.004, y - size * 0.1); c.stroke();
  }
  return cv;
}

/** Plain words printed in one colour on nothing (on a card, or on the table). */
export function inkSprite(str, size, color, d, weight = 700, maxW = 0) {
  const m = canvasOf(4, 4).getContext('2d');
  if (maxW) { // Futura runs wider than the system font the cards are measured with
    m.font = `${weight} ${size}px ${SANS}`;
    size *= Math.min(1, maxW / spacedWidth(m, str, size * 0.02));
  }
  const font = `${weight} ${size}px ${SANS}`;
  m.font = font;
  const track = size * 0.02, w = spacedWidth(m, str, track) + size * 0.4, h = size * 1.6;
  const cv = canvasOf(w * d, h * d);
  cv.w = cv.width / d; cv.h = cv.height / d;
  const c = cv.getContext('2d');
  c.scale(d, d);
  c.font = font; c.fillStyle = color;
  spaced(c, str, cv.w / 2, cv.h / 2, track);
  return cv;
}
