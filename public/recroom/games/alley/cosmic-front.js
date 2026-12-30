// The front of Skee Ball's machine in Cosmic, for the result (glide.js): the same face, window, buttons and ticket
// door as frontart.js paints, each in its place, in black gloss and neon. glide.js asks for these in place of its own
// textures; the shapes, the camera and the buttons' places are its own.
//
//   cosmicFront(sky) -> the skin glide.js's `o.skin()` returns. `sky(w, h)`: a picture of the sky as it is now.

import { FACE, ATLAS_W, faceUV } from './frontart.js';
import { roundRectPath, lin } from './view.js';
import { COSMIC } from './theme.js';
import { neon, neonText, rgba, PLAIN } from './cosmic-machine.js';

const { cyan, mag, vio, lime, amber, white } = COSMIC;
const px = (f) => f * ATLAS_W;

const line = (x0, y0, x1, y1) => (c) => {
  c.beginPath();
  c.moveTo(x0, y0);
  c.lineTo(x1, y1);
};

/** Black gloss: near black with a soft violet bloom and one long glint. */
function gloss(c, x, y, w, h) {
  c.fillStyle = lin(c, x, y, x, y + h, [[0, '#17153a'], [0.12, '#0c0a22'], [1, '#05040f']]);
  c.fillRect(x, y, w, h);
}

function paintAtlas(cv) {
  const c = cv.getContext('2d');
  const py = (f) => faceUV(0, -f, 1)[1] * cv.height;
  const W = cv.width;
  c.clearRect(0, 0, W, cv.height);
  gloss(c, 0, 0, W, cv.height);
  c.save();
  c.globalCompositeOperation = 'lighter';
  const g = c.createRadialGradient(W / 2, py(1), 0, W / 2, py(1), W * 0.6);
  g.addColorStop(0, 'rgba(110,60,255,0.2)');
  g.addColorStop(1, 'rgba(110,60,255,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, W, cv.height);
  c.fillStyle = 'rgba(190,200,255,0.05)';
  c.beginPath();
  c.moveTo(W * 0.1, py(FACE.kick.y0));
  c.lineTo(W * 0.27, py(FACE.kick.y0));
  c.lineTo(W * 0.62, py(FACE.panel.y1));
  c.lineTo(W * 0.45, py(FACE.panel.y1));
  c.fill();
  c.restore();
  const box = (b, r) => (k) => roundRectPath(k, px(b.x0), py(b.y0), px(b.x1 - b.x0), px(b.y1 - b.y0), r);
  // the lip and the rails' ends above it
  c.fillStyle = lin(c, 0, 0, 0, py(FACE.lip.y1), [[0, '#2b2958'], [0.5, '#121030'], [1, '#080719']]);
  c.fillRect(0, 0, W, py(FACE.lip.y1));
  const ly = py(FACE.lip.y1 * 0.55);
  const half = (rgb, x0, x1) => {
    c.save();
    c.beginPath();
    c.rect(x0, 0, x1 - x0, cv.height);
    c.clip();
    neon(c, line(-60, ly, W + 60, ly), rgb, 9, 1.1);
    c.restore();
  };
  half(mag, 0, W / 2);
  half(cyan, W / 2, W);
  // the corner posts
  const post = px(FACE.post);
  for (const [x, rgb] of [[post * 0.5, mag], [W - post * 0.5, cyan]]) {
    c.fillStyle = '#0d0b26';
    c.fillRect(x - post / 2, py(FACE.lip.y1), post, py(FACE.kick.y0) - py(FACE.lip.y1));
    neon(c, line(x, py(FACE.lip.y1) + 26, x, py(FACE.kick.y0) - 22), rgb, 8, 1.1);
  }
  // the panel, its trim, and the bar under the window
  c.fillStyle = '#070616';
  box(FACE.panel, 12)(c);
  c.fill();
  c.lineWidth = 3;
  c.strokeStyle = 'rgba(150,140,255,0.4)';
  box(FACE.panel, 12)(c);
  c.stroke();
  const ry = py((FACE.rail.y0 + FACE.rail.y1) / 2);
  neon(c, line(px(FACE.rail.x0) + 10, ry, px(FACE.rail.x1) - 10, ry), vio, 7, 1);
  // the two plates, the ticket door and its mouth
  const inset = (b, d) => ({ x0: b.x0 + d, x1: b.x1 - d, y0: b.y0 + d, y1: b.y1 - d });
  for (const [b, rgb] of [[FACE.left, mag], [FACE.right, cyan], [FACE.door, amber]]) {
    c.fillStyle = lin(c, 0, py(b.y0), 0, py(b.y1), [[0, '#1c1a40'], [0.35, '#0c0a22'], [1, '#080718']]);
    c.fillRect(px(b.x0), py(b.y0), px(b.x1 - b.x0), px(b.y1 - b.y0));
    neon(c, box(inset(b, 0.008), 12), rgb, 5, 0.95);
  }
  const tx = px((FACE.door.x0 + FACE.door.x1) / 2);
  neonText(c, 'TICKETS', tx, py(FACE.door.y0 + 0.042), px(0.034), amber, { font: `700 ${px(0.034)}px ${PLAIN}`, solid: true });
  const sx = px((FACE.left.x0 + FACE.left.x1) / 2);
  star(c, sx, py(FACE.left.y0 + 0.038), px(0.017), HOTPINK);
  c.fillStyle = '#04030c';
  c.fillRect(px(FACE.bezel.x0), py(FACE.bezel.y0), px(FACE.bezel.x1 - FACE.bezel.x0), px(FACE.bezel.y1 - FACE.bezel.y0));
  neon(c, line(px(0.5 - FACE.slot.w / 2), py(FACE.slot.y), px(0.5 + FACE.slot.w / 2), py(FACE.slot.y)), white, 5, 0.9);
  // the long lower face: the sun with a moon's path round it, a picture where Classic has bare board
  emblem(c, W / 2, py(0.985), px(0.17));
  neon(c, line(px(0.08), py(FACE.seam), px(0.92), py(FACE.seam)), vio, 4, 0.7);
  // the kick plate
  c.fillStyle = lin(c, 0, py(FACE.kick.y0), 0, py(FACE.kick.y1), [[0, '#34326a'], [0.1, '#141232'], [1, '#07061a']]);
  c.fillRect(0, py(FACE.kick.y0), W, py(FACE.kick.y1) - py(FACE.kick.y0));
  neon(c, box({ x0: 0.02, x1: 0.98, y0: FACE.kick.y0 + 0.022, y1: FACE.kick.y1 - 0.022 }, 16), vio, 5, 0.85);
  return cv;
}

const HOTPINK = [255, 120, 220];

function star(c, x, y, r, rgb) {
  neon(c, (k) => {
    k.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const q = i % 2 ? r * 0.45 : r;
      if (i) k.lineTo(x + q * Math.cos(a), y + q * Math.sin(a));
      else k.moveTo(x + q * Math.cos(a), y + q * Math.sin(a));
    }
    k.closePath();
  }, rgb, 4, 0.9);
}

/** A neon sun, its rays, and eight small moons on a ring round it: the nine balls. */
function emblem(c, x, y, R) {
  c.save();
  c.globalCompositeOperation = 'lighter';
  const g = c.createRadialGradient(x, y, 0, x, y, R * 1.5);
  g.addColorStop(0, 'rgba(255,150,40,0.42)');
  g.addColorStop(0.4, 'rgba(255,110,30,0.14)');
  g.addColorStop(1, 'rgba(255,90,30,0)');
  c.fillStyle = g;
  c.fillRect(x - R * 1.6, y - R * 1.6, R * 3.2, R * 3.2);
  c.restore();
  const r = R * 0.4;
  neon(c, (k) => {
    k.beginPath();
    k.arc(x, y, r, 0, Math.PI * 2);
  }, amber, 9, 1.2, 0.3);
  neon(c, (k) => {
    k.beginPath();
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const e = i % 2 ? 1.42 : 1.68;
      k.moveTo(x + r * 1.22 * Math.cos(a), y + r * 1.22 * Math.sin(a));
      k.lineTo(x + r * e * Math.cos(a), y + r * e * Math.sin(a));
    }
  }, amber, 6, 1);
  neon(c, (k) => {
    k.beginPath();
    k.ellipse(x, y, R * 1.62, R * 0.98, 0, 0, Math.PI * 2);
  }, vio, 4, 0.75);
  const tints = [[220, 226, 240], [255, 214, 70], [214, 240, 255], [255, 160, 70], [255, 96, 60], [96, 160, 255], [120, 240, 170], [180, 110, 255]];
  for (let i = 0; i < 8; i++) {
    const a = -Math.PI / 2 + ((i + 0.5) / 8) * Math.PI * 2;
    const mx = x + R * 1.62 * Math.cos(a);
    const my = y + R * 0.98 * Math.sin(a);
    c.fillStyle = '#080718';
    c.beginPath();
    c.arc(mx, my, R * 0.1, 0, Math.PI * 2);
    c.fill();
    neon(c, (k) => {
      k.beginPath();
      k.arc(mx, my, R * 0.1, 0, Math.PI * 2);
    }, tints[i], 5, 1);
  }
}

function paintWindow(cv, r) {
  const c = cv.getContext('2d');
  const w = cv.width;
  const h = cv.height;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = lin(c, 0, 0, 0, h, [[0, '#0b0926'], [0.5, '#070518'], [1, '#03020c']]);
  c.fillRect(0, 0, w, h);
  neon(c, (k) => roundRectPath(k, 16, 16, w - 32, h - 32, 18), vio, 5, 0.9);
  const say = (text, y, size, rgb, weight = 700, k = 1) => neonText(c, text, w / 2, y, size, rgb, { font: `${weight} ${size}px ${PLAIN}`, solid: true, maxW: w * 0.88, k });
  const up = (s) => String(s || '').toUpperCase();
  const note = up(r.note);
  say(up(r.headline), h * (note ? 0.28 : 0.33), h * 0.25, cyan, 800, 1.2);
  let y = h * (note ? 0.5 : 0.57);
  if (r.sub) {
    say(up(r.sub), y, h * 0.082, HOTPINK, 700, 0.9);
    y += h * 0.13;
  }
  if (r.receipt) say(up(r.receipt), y, h * 0.072, white, 600, 0.75);
  if (note) say(note, h * 0.86, h * 0.07, amber);
  c.fillStyle = lin(c, 0, 0, w * 0.45, h, [[0, 'rgba(200,210,255,0.1)'], [0.7, 'rgba(200,210,255,0.025)'], [0.71, 'rgba(200,210,255,0)']]);
  c.fillRect(0, 0, w, h);
  return cv;
}

function paintPlate(cv, count, tear) {
  const c = cv.getContext('2d');
  const w = cv.width;
  const h = cv.height;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = '#080718';
  c.fillRect(0, 0, w, h);
  const s = h * 0.36;
  if (count) neonText(c, String(count).toUpperCase(), w / 2, h * 0.32, s, amber, { font: `700 ${s}px ${PLAIN}`, solid: true, maxW: w * 0.84 });
  if (tear) neonText(c, 'TEAR OFF YOUR TICKETS', w / 2, h * 0.78, h * 0.2, white, { font: `700 ${h * 0.2}px ${PLAIN}`, solid: true, maxW: w * 0.88, k: 0.8 });
  return cv;
}

/** A button: a glass cap lit from inside in its colour. */
function button(cv, lines, rgb, on, full) {
  const c = cv.getContext('2d');
  const w = cv.width;
  const h = cv.height;
  c.setTransform(1, 0, 0, 1, 0, 0);
  const k = on ? 1 : 0.28;
  c.fillStyle = '#060515';
  c.fillRect(0, 0, w, h);
  const g = c.createRadialGradient(w / 2, h * 0.55, 0, w / 2, h * 0.55, w * 0.62);
  g.addColorStop(0, rgba(rgb, (full ? 1 : 0.24) * k));
  g.addColorStop(1, rgba(rgb, (full ? 0.72 : 0.06) * k));
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  c.fillStyle = lin(c, 0, 0, 0, h * 0.45, [[0, 'rgba(255,255,255,0.2)'], [1, 'rgba(255,255,255,0.03)']]);
  roundRectPath(c, w * 0.05, h * 0.09, w * 0.9, h * 0.33, h * 0.08);
  c.fill();
  neon(c, (q) => roundRectPath(q, 12, 12, w - 24, h - 24, h * 0.1), rgb, 6, k);
  const s = h * (lines.length > 1 ? 0.25 : 0.34);
  lines.forEach((t, i) => {
    const y = h / 2 + (i - (lines.length - 1) / 2) * s * 1.2;
    if (full) {
      // dark letters on the lit cap
      c.font = `800 ${s}px ${PLAIN}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = on ? '#141a02' : 'rgba(226,255,96,0.4)';
      c.fillText(t, w / 2, y);
    } else neonText(c, t, w / 2, y, s, rgb, { font: `800 ${s}px ${PLAIN}`, solid: true, maxW: w * 0.8, k: on ? 1 : 0.4 });
  });
  return cv;
}

/** The floor: black glass with a fine neon grid lying in it. One tile, repeated. */
function paintFloor(size) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const c = cv.getContext('2d');
  c.fillStyle = '#070517';
  c.fillRect(0, 0, size, size);
  const n = 4;
  for (let i = 0; i <= n; i++) {
    const p = (i / n) * size;
    neon(c, line(p, -40, p, size + 40), mag, 3, 0.55);
    neon(c, line(-40, p, size + 40, p), vio, 3, 0.6);
  }
  return cv;
}

export function cosmicFront(sky) {
  return {
    atlas: paintAtlas,
    window: paintWindow,
    plate: paintPlate,
    leave: (cv, dim) => button(cv, ['LEAVE'], mag, !dim, false),
    play: (cv, lit) => button(cv, ['PLAY', 'AGAIN'], lime, lit, true),
    floor: paintFloor,
    wall(cv) {
      const c = cv.getContext('2d');
      c.fillStyle = COSMIC.bg;
      c.fillRect(0, 0, cv.width, cv.height);
      const p = sky();
      if (p && p.width > 1) {
        const s = Math.max(cv.width / p.width, cv.height / p.height);
        c.drawImage(p, (cv.width - p.width * s) / 2, (cv.height - p.height * s) / 2, p.width * s, p.height * s);
      }
      return cv;
    },
    // The sides of what stands out of the face, in glide.js's order of materials.
    pal: [[0.16, 0.13, 0.36], [0.1, 0.09, 0.24], [0.08, 0.06, 0.2], [0.03, 0.025, 0.08], [0.2, 0.2, 0.42], [0.08, 0.06, 0.2], [0.05, 0.04, 0.14], [0.2, 0.18, 0.4]],
    // What the machine shows where no picture reaches: lane, board, rail, ring walls, hood, pit, rails' inner faces, glass.
    fb: [[0.05, 0.04, 0.13], [0.06, 0.05, 0.18], [0.08, 0.07, 0.2], [0.14, 0.1, 0.32], [0.03, 0.025, 0.1], [0.01, 0.01, 0.04], [0.15, 0.06, 0.26], [0.03, 0.025, 0.09]],
    fog: [0.016, 0.008, 0.047],
  };
}
