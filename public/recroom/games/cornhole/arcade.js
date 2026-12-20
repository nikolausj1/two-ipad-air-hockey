// Cornhole in the Rec Room's own arcade, now the Blacklight scene (view.setPlace('arcade')): the
// house lights are off and the room is lit by UV, as the cosmic bowling alley is. A loud 90s
// confetti carpet that fluoresces, the laminate and the plush prizes glowing a little on their
// own, the foul line a glowing tape, and a row of game cabinets beyond it whose screens and neon kick strips spill coloured light on the
// floor. A prize counter on the left, a token machine and stools on the right, tokens and a strip of
// tickets dropped on the carpet. The breeze is a floor fan with streamers: it turns to blow the
// way the breeze goes, harder for a stronger one, and is off with no breeze.
//
// Every name and pattern here is invented. The camera looks down from about head height, so what
// shows is mostly the floor and the lower half of anything standing on it: the cabinets' kick
// strips, coin doors and control panels, the tops of low things. Everything is real geometry in
// metres, dressed out to 14 m and both sides, so no camera and no table turn sees an edge.
// The interface is placekit.js's.

import {
  roundedBoxGeometry, boxGeometry, latheGeometry, cylinderGeometry, tubeGeometry, mergeGeometry,
  rng, canvas2d,
} from '../../gl/kit.js';
import { tag, at, place, along, sheet, quad, indexCount, throttle, chain, rotX, scaleXYZ, ident, WIND_SPOT } from './placekit.js';

// ---- where things stand (metres: x right, y forward from the foul line, z up) ----------------
// Board: x -0.305..0.305, y 0.55..1.75.
const ROW_Y = 2.4; // the cabinets' fronts (their kick plates)
const ROW_X0 = -4.0, ROW_N = 11, ROW_STEP = 0.8; // centres -4.0 .. 4.0
const WALL_Y = 3.3;
// The fan is a small one (FAN_S of a desk fan's size) so its head and streamers fit inside the two-iPad picture,
// which shows only about 0.6 m of floor behind the board; it stands at the breeze spot (placekit.js WIND_SPOT).
const FAN_S = 0.62;
const FAN = { x: WIND_SPOT.x, y: WIND_SPOT.y, z: 0.3 * FAN_S }; // the fan head's pivot
const COUNTER = { x: -1.62, y0: -1.6, y1: 1.85, d: 0.52, h: 0.96 }; // x: its front face
const CHANGE = { x: 1.55, y: 2.0 };
const CUP = { x: -0.7, y: 2.06 };
const TILE = 1.2; // metres per repeat of the carpet
const UV_FLOOR = 0.3; // how brightly the carpet's confetti glows (the colour added, times its own)
const UV_ROOM = 0.35; // how brightly the cabinets' laminate, the plush and the rest glow by themselves

const NAMES = ['STAR HOPPER', 'TURBO SNAIL', 'MOON MUNCH', 'ROBO RODEO', 'COMET CATCH', 'PIXEL PANIC', 'DINO DASH', 'SPACE BOWL', 'GALAXY GOLF', 'ZAP ZONE', 'BLOCK BOP'];
const NAME_ROWS = NAMES.length + 1; // + the token machine's lit panel

// ---------------------------------------------------------------------------------------------
// Paint, once, on 2D canvases (seeded: the same every time)

/** The carpet: 90s confetti on a near-black ground. sRGB. Tiles in both directions. */
function paintCarpet(S = 1024) {
  const cv = canvas2d(S, S);
  const ctx = cv.getContext('2d');
  const R = rng(1990);
  ctx.fillStyle = 'rgb(16, 13, 34)';
  ctx.fillRect(0, 0, S, S);
  // a mottle in the pile so the ground is not flat
  for (let i = 0; i < 9000; i++) {
    const x = R() * S, y = R() * S, r = 1 + R() * 3;
    ctx.fillStyle = R() < 0.5 ? 'rgba(40, 30, 72, 0.45)' : 'rgba(6, 5, 14, 0.5)';
    ctx.fillRect(x, y, r, r);
  }
  const pxm = S / TILE;
  const cols = ['#ff2e9a', '#1fe0cf', '#ffe03a', '#8a5cff', '#ff7a1c', '#46e06a', '#3aa0ff'];
  const wrap = (x, y, reach, fn) => {
    for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) {
      if (dx && Math.abs(x + dx - S / 2) > S / 2 + reach) continue;
      if (dy && Math.abs(y + dy - S / 2) > S / 2 + reach) continue;
      ctx.save(); ctx.translate(x + dx, y + dy); fn(); ctx.restore();
    }
  };
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const N = 190;
  for (let k = 0; k < N; k++) {
    const x = R() * S, y = R() * S, a = R() * Math.PI * 2;
    const col = cols[(R() * cols.length) | 0];
    const size = (0.035 + R() * 0.05) * pxm;
    const lw = (0.006 + R() * 0.004) * pxm;
    const kind = (R() * 8) | 0;
    wrap(x, y, size * 1.6, () => {
      ctx.rotate(a);
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineWidth = lw;
      ctx.beginPath();
      if (kind === 0) { // a squiggle
        ctx.moveTo(-size, 0);
        for (let i = 1; i <= 12; i++) { const t = i / 12; ctx.lineTo(-size + 2 * size * t, Math.sin(t * Math.PI * 3) * size * 0.28); }
        ctx.stroke();
      } else if (kind === 1) { // a triangle, outlined
        for (let i = 0; i < 3; i++) { const b = (i / 3) * Math.PI * 2; ctx[i ? 'lineTo' : 'moveTo'](Math.cos(b) * size * 0.7, Math.sin(b) * size * 0.7); }
        ctx.closePath(); ctx.stroke();
      } else if (kind === 2) { // a ring
        ctx.arc(0, 0, size * 0.42, 0, Math.PI * 2); ctx.stroke();
      } else if (kind === 3) { // a zigzag
        ctx.moveTo(-size, -size * 0.15);
        for (let i = 1; i <= 6; i++) ctx.lineTo(-size + (2 * size * i) / 6, (i % 2 ? 1 : -1) * size * 0.18);
        ctx.stroke();
      } else if (kind === 4) { // a spray of dots
        for (let i = 0; i < 5; i++) { ctx.moveTo(0, 0); ctx.arc((R() - 0.5) * size, (R() - 0.5) * size, lw * 0.9, 0, Math.PI * 2); }
        ctx.fill();
      } else if (kind === 5) { // a bolt
        const s = size * 0.8;
        ctx.moveTo(-s * 0.2, -s); ctx.lineTo(s * 0.25, -s * 0.15); ctx.lineTo(-s * 0.1, -s * 0.05); ctx.lineTo(s * 0.25, s);
        ctx.lineTo(-s * 0.25, s * 0.1); ctx.lineTo(s * 0.1, 0.0); ctx.closePath(); ctx.fill();
      } else if (kind === 6) { // a half moon arc
        ctx.arc(0, 0, size * 0.55, 0, Math.PI); ctx.stroke();
      } else { // a little filled square, tilted
        const s = size * 0.28;
        ctx.fillRect(-s, -s, 2 * s, 2 * s);
      }
    });
  }
  // the pile again over the shapes: they are tufted in, not printed on
  const img = ctx.getImageData(0, 0, S, S);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const k = 0.86 + R() * 0.24;
    d[i] = Math.min(255, d[i] * k); d[i + 1] = Math.min(255, d[i + 1] * k); d[i + 2] = Math.min(255, d[i + 2] * k);
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

/** Marquees (one row per name, each its own colours) and the token machine's lit panel. sRGB. */
function paintNames() {
  const W = 512, RH = 128;
  const cv = canvas2d(W, RH * NAME_ROWS);
  const ctx = cv.getContext('2d');
  const R = rng(77);
  const pal = [['#1a0b3a', '#ff4fb0', '#ffe066'], ['#062a35', '#2de0d0', '#ffffff'], ['#2a0a0a', '#ff8a1e', '#ffe9a8'], ['#0a2a12', '#5cff7a', '#e8ffe0'], ['#14143a', '#7a8cff', '#ffd23a']];
  for (let i = 0; i < NAME_ROWS; i++) {
    const y = i * RH;
    const p = pal[i % pal.length];
    const g = ctx.createLinearGradient(0, y, 0, y + RH);
    g.addColorStop(0, p[0]); g.addColorStop(1, '#000');
    ctx.fillStyle = g;
    ctx.fillRect(0, y, W, RH);
    // stars and streaks behind the name
    for (let k = 0; k < 40; k++) { ctx.fillStyle = `rgba(255,255,255,${0.2 + R() * 0.5})`; ctx.fillRect(R() * W, y + R() * RH, 2, 2); }
    const name = i < NAMES.length ? NAMES[i] : 'TOKENS';
    ctx.font = `bold ${i < NAMES.length ? 58 : 70}px "Arial Black", Impact, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 10;
    ctx.strokeStyle = p[1];
    ctx.strokeText(name, W / 2, y + RH / 2 + 4, W - 30);
    ctx.fillStyle = p[2];
    ctx.fillText(name, W / 2, y + RH / 2 + 4, W - 30);
  }
  return cv;
}

/** Neon words on black, for the additive glow pass: PRIZES, REC ROOM, GAME ON. */
const NEON_WORDS = [['PRIZES', '#ff3fae'], ['REC ROOM', '#ffb43a'], ['GAME ON', '#3dff8a']];
function paintNeon() {
  const W = 512, RH = 160;
  const cv = canvas2d(W, RH * NEON_WORDS.length);
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, cv.height);
  NEON_WORDS.forEach(([w, c], i) => {
    const y = i * RH + RH / 2;
    ctx.font = 'italic bold 84px "Brush Script MT", "Snell Roundhand", "Marker Felt", cursive';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    // the glow, the tube, the hot core
    ctx.shadowColor = c;
    ctx.shadowBlur = 26;
    ctx.lineWidth = 12;
    ctx.strokeStyle = c;
    ctx.strokeText(w, W / 2, y, W - 40);
    ctx.shadowBlur = 8;
    ctx.lineWidth = 6;
    ctx.strokeText(w, W / 2, y, W - 40);
    ctx.shadowBlur = 0;
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = 'rgba(255, 245, 235, 0.9)';
    ctx.strokeText(w, W / 2, y, W - 40);
  });
  return cv;
}

// ---------------------------------------------------------------------------------------------
// Geometry. extra = [material, mode, a, b]
//   modes: 0 static, 1 the fan head (turns), 2 a streamer (a = s, b = t), 3 the fan's blades (turn and spin)
//   materials:
const M = {
  BODY: 0, // cabinet laminate (a = colour index)
  BLACK: 1, // black plastic, T-moulding, kick plates, bezels
  PANEL: 2, // control panel art (a = colour index)
  BUTTON: 3, // lit buttons (a = colour index)
  CHROME: 4,
  COIN: 5, // the coin slots' red glow
  SCREEN: 6, // a game's attract screen (a = game)
  NAME: 7, // a marquee or the token panel (a = atlas row)
  NEON: 8, // a neon tube (a = colour index, b = flicker group)
  WALL: 9,
  PLUSH: 10, // prizes (a = colour index)
  FAN: 11, // the fan's plastic
  GRILLE: 12,
  STREAM: 13, // a streamer (a = s, b = t; colour from the streamer's number in uv.x)
  VINYL: 14, // a stool's red seat
  TICKET: 15,
  TOKEN: 16,
  CUP: 17,
  STEEL: 18, // the token machine's painted steel
  WOOD: 19, // the counter's top
};

/** One upright cabinet in its own frame: front at y = 0 facing -y, centred on x, standing on z = 0. */
function cabinetParts(i, R) {
  const parts = [];
  const W = 0.66, D = 0.78;
  const col = i % 6;
  const back = D;
  // the body: two side panels, the back, a top; the front is built up in pieces below
  for (const s of [-1, 1]) {
    parts.push(place(tag(boxGeometry(0.02, D, 1.86), M.BODY, 0, col), at(s * (W / 2 - 0.01), back / 2, 0.93)));
    // the T-moulding round the side panel's front edge: a lit-looking coloured strip
    parts.push(place(tag(boxGeometry(0.026, 0.012, 1.86), M.NEON, 0, (col + 2) % 6, 3), at(s * (W / 2 - 0.01), 0.004, 0.93)));
  }
  parts.push(place(tag(boxGeometry(W - 0.04, 0.02, 1.86), M.BLACK), at(0, back - 0.01, 0.93)));
  parts.push(place(tag(boxGeometry(W - 0.04, D, 0.02), M.BLACK), at(0, back / 2, 1.85)));
  // the lower front: a kick plate with a neon strip, the coin door, the front panel in the colour
  parts.push(place(tag(boxGeometry(W - 0.04, 0.02, 0.1), M.BLACK), at(0, 0.02, 0.05)));
  parts.push(place(tag(cylinderGeometry(0.008, W - 0.08, 8), M.NEON, 0, col, i % 4 === 1 ? 1 : 0), chain(at(-(W - 0.08) / 2, 0.006, 0.075), along([0, 0, 0], [1, 0, 0]))));
  parts.push(place(tag(boxGeometry(W - 0.04, 0.02, 0.74), M.BODY, 0, col), at(0, 0.01, 0.1 + 0.37)));
  // coin door: a steel plate with two lit slots and a return button, a little proud of the front
  const doorZ = 0.42;
  parts.push(place(tag(roundedBoxGeometry(0.26, 0.016, 0.3, 0.006, 1), M.CHROME), at(0, -0.004, doorZ)));
  for (const s of [-1, 1]) {
    parts.push(place(tag(roundedBoxGeometry(0.05, 0.012, 0.07, 0.004, 1), M.COIN), at(s * 0.06, -0.012, doorZ + 0.06)));
    parts.push(place(tag(cylinderGeometry(0.012, 0.01, 10), M.BLACK), chain(at(s * 0.06, -0.012, doorZ - 0.05), rotX(Math.PI / 2))));
  }
  // a ticket dispenser low on the front on some, with its strip run out onto the carpet
  if (i % 3 === 0) {
    parts.push(place(tag(roundedBoxGeometry(0.12, 0.03, 0.05, 0.006, 1), M.BLACK), at(0.2, -0.012, 0.22)));
  }
  // the control panel: a slab sloping toward the player, sticking out over the front
  const panelZ = 0.88;
  const tilt = 0.22;
  const pm = chain(at(0, -0.06, panelZ), rotX(tilt));
  parts.push(place(tag(boxGeometry(W - 0.03, 0.3, 0.04), M.PANEL, 0, col), pm));
  parts.push(place(tag(boxGeometry(W - 0.03, 0.02, 0.07), M.BLACK), chain(at(0, -0.21, panelZ - 0.01), rotX(tilt))));
  // a stick and six buttons on it
  const onPanel = (x, y, h) => chain(pm, at(x, y, 0.02 + h));
  parts.push(place(tag(cylinderGeometry(0.028, 0.008, 12), M.BLACK), onPanel(-0.17, 0.0, 0)));
  parts.push(place(tag(cylinderGeometry(0.006, 0.07, 8), M.CHROME), onPanel(-0.17, 0.0, 0)));
  parts.push(place(tag(latheGeometry([[0, -0.019], [0.013, -0.015], [0.019, 0], [0.013, 0.015], [0, 0.019]], 12), M.BUTTON, 0, (col + 1) % 6), onPanel(-0.17, 0.0, 0.085)));
  for (let k = 0; k < 6; k++) {
    const bx = 0.0 + (k % 3) * 0.07, by = (k < 3 ? 0.04 : -0.035) + (k % 3) * 0.01;
    parts.push(place(tag(cylinderGeometry(0.016, 0.012, 12), M.BUTTON, 0, (col + k) % 6), onPanel(bx, by, 0)));
  }
  // the monitor bezel leaning back, and the screen in it
  const sm = chain(at(0, 0.16, 1.28), rotX(-0.32));
  parts.push(place(tag(boxGeometry(W - 0.04, 0.04, 0.5), M.BLACK), chain(sm, at(0, 0.03, 0))));
  parts.push(place(tag(quad(0.5, 0.38, '-y'), M.SCREEN, 0, i), chain(sm, at(0, 0.008, 0))));
  // the marquee up top, lit from behind
  parts.push(place(tag(boxGeometry(W - 0.04, 0.16, 0.2), M.BLACK), at(0, 0.1, 1.72)));
  const mq = place(tag(quad(W - 0.08, 0.17, '-y'), M.NAME, 0, i % NAMES.length), at(0, 0.018, 1.72));
  parts.push(mq);
  void R;
  return parts;
}

/** The prize counter in its own frame: front face at x = 0 facing +x, running along y from 0 to len. */
function counterParts(len) {
  const parts = [];
  const D = COUNTER.d, H = COUNTER.h;
  // the body, its front panel in a sparkly purple, a chrome kick rail and a wooden top
  parts.push(place(tag(boxGeometry(D, len, H - 0.04), M.BODY, 0, 6), at(-D / 2, len / 2, (H - 0.04) / 2)));
  parts.push(place(tag(boxGeometry(0.03, len, 0.08), M.BLACK), at(0.0, len / 2, 0.04)));
  parts.push(place(tag(cylinderGeometry(0.01, len, 8), M.NEON, 0, 1, 2), chain(at(0.02, 0, 0.09), along([0, 0, 0], [0, 1, 0]))));
  parts.push(place(tag(roundedBoxGeometry(D + 0.06, len + 0.04, 0.04, 0.012, 2), M.WOOD), at(-D / 2 + 0.02, len / 2, H - 0.02)));
  // a glass case on top: chrome frame (the glass itself is not drawn), prizes inside
  const caseH = 0.3;
  for (const y of [0.05, len / 2, len - 0.05]) for (const x of [-D + 0.04, -0.02]) {
    parts.push(place(tag(boxGeometry(0.02, 0.02, caseH), M.CHROME), at(x, y, H + caseH / 2)));
  }
  for (const x of [-D + 0.04, -0.02]) parts.push(place(tag(boxGeometry(0.02, len - 0.08, 0.02), M.CHROME), at(x, len / 2, H + caseH)));
  // the prizes: plush bears (a body, a head, two ears), balls and boxes, in rows
  const R = rng(4242);
  for (let y = 0.15; y < len - 0.1; y += 0.16) {
    for (let r = 0; r < 2; r++) {
      const x = -0.14 - r * 0.22 + (R() - 0.5) * 0.04;
      const yy = y + (R() - 0.5) * 0.05;
      const c = (R() * 7) | 0;
      const kind = R();
      if (kind < 0.55) {
        const s = 0.75 + R() * 0.5;
        parts.push(place(tag(latheGeometry([[0, 0], [0.045, 0.01], [0.055, 0.05], [0.04, 0.09], [0, 0.1]], 10), M.PLUSH, 0, c), chain(at(x, yy, H), scaleXYZ(s, s, s))));
        parts.push(place(tag(latheGeometry([[0, -0.035], [0.032, -0.02], [0.036, 0.005], [0.024, 0.03], [0, 0.036]], 10), M.PLUSH, 0, c), chain(at(x, yy, H + 0.13 * s), scaleXYZ(s, s, s))));
        for (const e of [-1, 1]) parts.push(place(tag(latheGeometry([[0, -0.012], [0.013, -0.006], [0.013, 0.006], [0, 0.012]], 8), M.PLUSH, 0, c), at(x, yy + e * 0.03 * s, H + 0.165 * s)));
      } else if (kind < 0.8) {
        parts.push(place(tag(latheGeometry([[0, -0.04], [0.028, -0.028], [0.04, 0], [0.028, 0.028], [0, 0.04]], 12), M.PLUSH, 0, c), at(x, yy, H + 0.04)));
      } else {
        parts.push(place(tag(roundedBoxGeometry(0.1, 0.07, 0.12, 0.01, 1), M.PLUSH, 0, c), at(x, yy, H + 0.06)));
      }
    }
  }
  return parts;
}

/** A bar stool: chrome foot and post, a red vinyl seat. */
function stoolParts() {
  const parts = [];
  parts.push(tag(latheGeometry([[0, 0], [0.19, 0], [0.19, 0.012], [0.05, 0.03], [0.03, 0.05], [0, 0.05]], 20), M.CHROME));
  parts.push(tag(cylinderGeometry(0.022, 0.56, 12), M.CHROME));
  parts.push(place(tag(tubeGeometry(Array.from({ length: 25 }, (_, k) => { const a = (k / 24) * Math.PI * 2; return [Math.cos(a) * 0.16, Math.sin(a) * 0.16, 0.3]; }), 0.008, 6), M.CHROME), ident()));
  parts.push(tag(latheGeometry([[0, 0.56], [0.17, 0.56], [0.185, 0.575], [0.19, 0.6], [0.18, 0.63], [0.12, 0.645], [0, 0.648]], 22), M.VINYL));
  return parts;
}

/** The token machine: a steel box, a lit panel, a bill slot and a chrome cup at the bottom. Faces -x. */
function changeParts() {
  const parts = [];
  parts.push(place(tag(roundedBoxGeometry(0.42, 0.5, 1.5, 0.02, 2), M.STEEL), at(0.21, 0, 0.75)));
  parts.push(place(tag(quad(0.42, 0.13, '-x'), M.NAME, 0, NAMES.length), at(-0.002, 0, 1.05)));
  parts.push(place(tag(roundedBoxGeometry(0.02, 0.16, 0.06, 0.006, 1), M.COIN), at(-0.006, 0, 0.82)));
  parts.push(place(tag(roundedBoxGeometry(0.1, 0.24, 0.1, 0.02, 2), M.CHROME), at(-0.03, 0, 0.3)));
  parts.push(place(tag(boxGeometry(0.02, 0.4, 0.06), M.BLACK), at(-0.002, 0, 0.04)));
  return parts;
}

/** A paper cup of tokens, knocked over, and tokens across the carpet. */
function cupParts() {
  const parts = [];
  const R = rng(321);
  const cup = latheGeometry([[0, 0], [0.032, 0], [0.034, 0.004], [0.046, 0.115], [0.048, 0.118], [0.044, 0.118], [0.032, 0.006], [0, 0.006]], 18);
  // lying on its side, mouth toward +x+y
  parts.push(place(tag(cup, M.CUP), chain(at(CUP.x, CUP.y, 0.046), mat4RotZ(0.5), rotYm(Math.PI / 2 - 0.12))));
  for (let k = 0; k < 9; k++) {
    const r = 0.06 + R() * 0.2, a = 0.2 + R() * 1.2;
    const x = CUP.x + 0.1 + Math.cos(a) * r, y = CUP.y + Math.sin(a) * r * 0.8 - 0.05;
    parts.push(place(tag(cylinderGeometry(0.0125, 0.0022, 14), M.TOKEN), at(x, y, 0.004)));
  }
  return parts;
}
const mat4RotZ = (a) => at(0, 0, 0, a);
const rotYm = (a) => {
  const c = Math.cos(a), s = Math.sin(a);
  const m = ident();
  m[0] = c; m[2] = -s; m[8] = s; m[10] = c;
  return m;
};

/** A strip of tickets run out of a dispenser and lying in loose folds on the carpet. */
function ticketStrip(x0, y0, dir, len, seed) {
  const R = rng(seed);
  const n = 60;
  const pts = [];
  let x = x0, y = y0;
  let a = dir;
  for (let i = 0; i <= n; i++) {
    pts.push([x, y]);
    a += (R() - 0.5) * 0.35;
    x += Math.cos(a) * (len / n);
    y += Math.sin(a) * (len / n);
  }
  const w = 0.05;
  const g = sheet(n, 1, (s, t) => {
    const i = Math.min(n, Math.round(s * n));
    const p = pts[i], q = pts[Math.min(n, i + 1)], o = pts[Math.max(0, i - 1)];
    const dx = q[0] - o[0], dy = q[1] - o[1];
    const l = Math.hypot(dx, dy) || 1;
    const nx = -dy / l, ny = dx / l;
    // the folds: the strip rises over a crease every 0.11 m or so
    const fold = Math.max(0, Math.sin(s * len * 28.0)) * 0.006 + 0.0025;
    const hang = i < 6 ? (6 - i) * 0.036 : 0; // the first bit still comes down from the slot
    return [p[0] + nx * (t - 0.5) * w, p[1] + ny * (t - 0.5) * w, fold + hang];
  }, len, w, [0, 0, 1]);
  return tag(g, M.TICKET);
}

/** The fan in its head frame (pivot at the origin, blowing +x), and its stand (world). */
function fanParts() {
  const stand = [];
  const head = [];
  const blades = [];
  const streams = [];
  // the stand: a round foot and a post up to the pivot (in world)
  stand.push(place(tag(latheGeometry([[0, 0], [0.13, 0], [0.13, 0.015], [0.11, 0.03], [0.03, 0.035], [0, 0.035]].map((q) => [q[0] * FAN_S, q[1] * FAN_S]), 20), M.FAN), at(FAN.x, FAN.y, 0)));
  stand.push(place(tag(cylinderGeometry(0.014 * FAN_S, FAN.z - 0.06 * FAN_S, 10), M.CHROME), at(FAN.x, FAN.y, 0.03 * FAN_S)));
  // the head: a motor pod behind, two grille rings, spokes, a badge
  const R0 = 0.15;
  head.push(place(tag(latheGeometry([[0, -0.12], [0.05, -0.115], [0.07, -0.08], [0.07, -0.05], [0.05, -0.04], [0, -0.04]], 16), M.FAN), along([0, 0, 0], [1, 0, 0])));
  head.push(place(tag(cylinderGeometry(0.02, 0.06, 10), M.CHROME), chain(at(-0.02, 0, -0.06), ident())));
  for (const x of [-0.035, 0.03]) {
    const ring = [];
    for (let k = 0; k <= 32; k++) { const a = (k / 32) * Math.PI * 2; ring.push([x, Math.cos(a) * R0, Math.sin(a) * R0]); }
    head.push(tag(tubeGeometry(ring, 0.006, 6), M.FAN));
    const ring2 = [];
    for (let k = 0; k <= 32; k++) { const a = (k / 32) * Math.PI * 2; ring2.push([x + (x > 0 ? 0.004 : -0.004), Math.cos(a) * R0 * 0.55, Math.sin(a) * R0 * 0.55]); }
    head.push(tag(tubeGeometry(ring2, 0.0025, 5), M.GRILLE));
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      head.push(tag(tubeGeometry([[x + (x > 0 ? 0.012 : -0.008), Math.cos(a) * 0.03, Math.sin(a) * 0.03], [x, Math.cos(a) * R0, Math.sin(a) * R0]], 0.0022, 4), M.GRILLE));
    }
  }
  head.push(place(tag(cylinderGeometry(0.03, 0.008, 16), M.FAN), along([0.04, 0, 0], [1, 0, 0])));
  // the blades: three, pitched, in the plane x = 0
  for (let k = 0; k < 3; k++) {
    const a0 = (k / 3) * Math.PI * 2;
    const g = sheet(6, 4, (s, t) => {
      const r = 0.03 + s * 0.105;
      const half = 0.03 + 0.05 * Math.sin(Math.PI * Math.min(1, s * 1.1)) * (1 - 0.3 * s);
      const a = a0 + ((t - 0.5) * 2 * half) / Math.max(r, 0.04);
      return [(t - 0.5) * 0.03, Math.cos(a) * r, Math.sin(a) * r];
    }, 1, 1, [1, 0, 0]);
    blades.push(tag(g, M.FAN, 3));
  }
  // three streamers tied to the front ring
  for (let k = 0; k < 3; k++) {
    const a = Math.PI / 2 + (k / 3) * Math.PI * 2 + 0.3;
    const root = [0.032, Math.cos(a) * (R0 - 0.004), Math.sin(a) * (R0 - 0.004)];
    const nx = 14;
    const g = sheet(nx, 1, () => root, 1, 1, [0, 1, 0]);
    const nv = (nx + 1) * 2;
    g.extra = new Float32Array(nv * 4);
    g.extraSize = 4;
    for (let j = 0; j <= 1; j++) for (let i = 0; i <= nx; i++) {
      const v = j * (nx + 1) + i;
      g.extra.set([M.STREAM, 2, i / nx, j - 0.5], v * 4);
      g.uv[v * 2] = k;
    }
    streams.push(g);
  }
  // everything on the head is drawn at the fan's own scale (the streamers' length is scaled in streamPos)
  const sc = scaleXYZ(FAN_S, FAN_S, FAN_S);
  return { stand, head: head.map((g) => place(g, sc)), blades: blades.map((g) => place(g, sc)), streams: streams.map((g) => place(g, sc)) };
}

/** The effects: dark patches under things, and coloured spill glowing on the carpet (added). */
function fxGeometry(spill) {
  const quads = [];
  const patch = (x, y, rx, ry, yaw, a) => quads.push({ x, y, z: 0.002, e: [rx, ry, yaw, a], c: [0, 0, 0] });
  for (let i = 0; i < ROW_N; i++) patch(ROW_X0 + i * ROW_STEP, ROW_Y + 0.02, 0.4, 0.07, 0, 0.6);
  patch(FAN.x, FAN.y, 0.16 * FAN_S, 0.16 * FAN_S, 0, 0.5);
  patch(COUNTER.x + 0.01, (COUNTER.y0 + COUNTER.y1) / 2, 0.07, (COUNTER.y1 - COUNTER.y0) / 2 + 0.05, 0, 0.6);
  patch(CHANGE.x + 0.02, CHANGE.y, 0.08, 0.28, 0, 0.6);
  for (const s of STOOLS) patch(s[0], s[1], 0.24, 0.24, 0, 0.45);
  patch(CUP.x + 0.01, CUP.y, 0.08, 0.06, 0.5, 0.35);
  const nPatch = quads.length;
  for (const s of spill) quads.push({ x: s.x, y: s.y, z: 0.003, e: [s.rx, s.ry, 0, s.a], c: s.c });
  const nq = quads.length;
  const position = new Float32Array(nq * 12), uv = new Float32Array(nq * 8), extra = new Float32Array(nq * 16), normal = new Float32Array(nq * 12), index = new Uint32Array(nq * 6);
  quads.forEach((q, i) => {
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach((c, k) => {
      const v = i * 4 + k;
      position.set([q.x, q.y, q.z], v * 3);
      uv.set(c, v * 2);
      extra.set(q.e, v * 4);
      normal.set(q.c, v * 3); // the spill's colour rides in the normal
    });
    index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3], i * 6);
  });
  return { position, uv, extra, normal, extraSize: 4, index, nPatch, nq };
}

const STOOLS = [[1.05, 1.25], [1.2, 0.55], [-1.05, 2.95]];

/**
 * The Far view's keep-outs (keepout.js): where a bag may not come to rest, as boxes round what stands
 * on the carpet, [x0, x1, y0, y1, top] in metres before the Far shift. The row of cabinets and the
 * wall behind it are one block across the room: a long bag thumps into the cabinets' fronts and drops.
 */
export const FAR_KEEP_OUT = [
  [-12, 12, ROW_Y, WALL_Y + 0.3, 2.2], // the cabinets and the wall
  [COUNTER.x - COUNTER.d, COUNTER.x, COUNTER.y0, COUNTER.y1, COUNTER.h], // the prize counter
  [CHANGE.x, CHANGE.x + 0.42, CHANGE.y - 0.25, CHANGE.y + 0.25, 1.5], // the token machine
  [CUP.x - 0.07, CUP.x + 0.07, CUP.y - 0.07, CUP.y + 0.07, 0.1], // the cup on the floor
  [WIND_SPOT.x - 0.15, WIND_SPOT.x + 0.15, WIND_SPOT.y - 0.15, WIND_SPOT.y + 0.15, 0.35], // the fan
  ...STOOLS.map(([x, y]) => [x - 0.19, x + 0.19, y - 0.19, y + 0.19, 0.65]),
];

// the cabinets' colours (sRGB): body laminate; their lights
const CAB = [[0.55, 0.1, 0.32], [0.08, 0.3, 0.45], [0.62, 0.36, 0.06], [0.12, 0.38, 0.16], [0.2, 0.16, 0.5], [0.58, 0.12, 0.1], [0.3, 0.12, 0.42]];
const GLOW = [[1.0, 0.22, 0.65], [0.15, 0.95, 0.9], [1.0, 0.75, 0.15], [0.3, 1.0, 0.45], [0.45, 0.45, 1.0], [1.0, 0.35, 0.15], [0.75, 0.3, 1.0]];

// ---------------------------------------------------------------------------------------------
// Shaders

const GLSL_FAN = `
uniform float uYaw;    // the fan head's turn: 0 blows +x, -pi/2 faces the thrower, -pi blows -x
uniform float uSpin;   // the blades' angle
uniform float uK;      // the fan's strength, 0..1
uniform float uTime;
const vec3 FANP = vec3(${FAN.x}, ${FAN.y}, ${FAN.z});
vec3 yawed(vec3 q) { float c = cos(uYaw), s = sin(uYaw); return vec3(c * q.x - s * q.y, s * q.x + c * q.y, q.z); }
// a streamer: s from the ring (0) to its free end (1), t across it; k its number
vec3 streamPos(vec3 root, float s, float t, float k) {
  float L = ${(0.3 * FAN_S).toFixed(4)};
  float phi = mix(1.5, 0.06, uK);  // hangs straight down off, flies nearly level at full strength
  float fl = 1.0 - 0.25 * (1.0 - uK);
  vec3 c = vec3(L * fl * s * cos(phi), 0.0, -L * fl * s * sin(phi));
  float w1 = sin(s * 11.0 - uTime * (7.0 + 16.0 * uK) + k * 2.1);
  float w2 = sin(s * 7.0 - uTime * (5.0 + 11.0 * uK) + k * 1.3 + 0.7);
  c.y += (w1 * 0.05 * uK + 0.012 * sin(k * 2.0 + s * 4.0)) * s * L;
  c.z += w2 * 0.035 * uK * s * L;
  float tw = w2 * 0.9 * uK + 0.4 * sin(k + s * 3.0);
  float wd = ${(0.026 * FAN_S).toFixed(4)};
  vec3 across = vec3(0.0, cos(tw), sin(tw));
  if (uK < 0.02) across = vec3(sin(k), cos(k), 0.0);
  return root + c + across * t * wd;
}
`;

const VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec2 aUV;
layout(location=3) in vec4 aEx;
uniform mat4 uVP;
uniform vec3 uOff; // the Far view: the room beyond the line stands this much further off, as the board does
${GLSL_FAN}
out vec3 vPos; out vec3 vN; out vec2 vUV; out vec4 vEx;
void main() {
  int mode = int(aEx.y + 0.5);
  vec3 P = aPos, N = aNrm;
  if (mode == 3) {
    float c = cos(uSpin), s = sin(uSpin);
    P = vec3(P.x, c * P.y - s * P.z, s * P.y + c * P.z);
    N = vec3(N.x, c * N.y - s * N.z, s * N.y + c * N.z);
  }
  if (mode == 2) {
    float s = aEx.z, t = aEx.w, k = aUV.x;
    vec3 q = streamPos(aPos, s, t, k);
    float sn = clamp(s, 0.03, 0.95);
    vec3 dS = streamPos(aPos, sn + 0.03, t, k) - streamPos(aPos, sn - 0.03, t, k);
    vec3 dT = streamPos(aPos, sn, t + 0.25, k) - streamPos(aPos, sn, t - 0.25, k);
    N = normalize(cross(dS, dT));
    P = q;
  }
  if (mode >= 1) { P = FANP + yawed(P); N = yawed(N); }
  P += uOff;
  vPos = P; vN = N; vUV = aUV; vEx = aEx;
  gl_Position = uVP * vec4(P, 1.0);
}`;

const FS_DEPTH = `#version 300 es
precision highp float;
out vec4 o;
void main() { o = vec4(1.0); }`;

const glslPal = (name, list) => `const vec3 ${name}[${list.length}] = vec3[${list.length}](${list.map((c) => `vec3(${c.map((v) => Math.pow(v, 2.2).toFixed(4)).join(', ')})`).join(', ')});`;

const FS = (glsl) => `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;
precision highp sampler2DArray;
${glsl}
uniform sampler2D uNames;
uniform float uTime;
uniform float uUV;     // how much the laminate, plush and the rest fluoresce under the blacklights
uniform vec4 uFlick;   // the flicker groups' brightness: kick strips (0, 1), the counter's rail, T-mouldings
${glslPal('CAB', CAB)}
${glslPal('GLOW', GLOW)}
in vec3 vPos; in vec3 vN; in vec2 vUV; in vec4 vEx;
out vec4 o;
vec3 S(vec3 c) { return pow(c, vec3(2.2)); }

// a game's attract screen: a few invented looks, all cheap
vec3 screen(vec2 uv, int g) {
  vec3 c = vec3(0.0);
  float t = uTime;
  int k = g % 4;
  if (k == 0) {
    // stars falling past a little ship
    vec2 q = uv * vec2(18.0, 14.0) + vec2(0.0, t * 2.0);
    float st = step(0.93, hash12(floor(q))) * (1.0 - smoothstep(0.1, 0.3, length(fract(q) - 0.5)));
    c = vec3(0.02, 0.0, 0.08) + vec3(st);
    float ship = 1.0 - smoothstep(0.04, 0.05, length((uv - vec2(0.5 + 0.2 * sin(t), 0.2)) * vec2(1.0, 1.6)));
    c += vec3(0.2, 1.0, 0.6) * ship;
  } else if (k == 1) {
    // a maze of blue walls and dots
    vec2 q = uv * vec2(14.0, 11.0);
    vec2 f = fract(q) - 0.5;
    float wall = step(0.5, hash12(floor(q) + 3.0));
    c = mix(vec3(0.0), vec3(0.1, 0.2, 1.0), wall * (1.0 - smoothstep(0.35, 0.42, max(abs(f.x), abs(f.y)))) * 0.8);
    c += vec3(1.0, 0.9, 0.5) * (1.0 - wall) * (1.0 - smoothstep(0.06, 0.1, length(f)));
  } else if (k == 2) {
    // a road racing away
    float x = abs(uv.x - 0.5 - 0.1 * sin(uv.y * 3.0 + t));
    float road = 1.0 - smoothstep(0.18 * (1.2 - uv.y), 0.2 * (1.2 - uv.y), x);
    float stripe = step(0.5, fract(uv.y * 8.0 - t * 3.0)) * (1.0 - smoothstep(0.004, 0.01, x));
    c = mix(vec3(0.1, 0.5, 0.15), vec3(0.25), road) + vec3(1.0) * stripe * road;
    c = mix(c, vec3(1.0, 0.4, 0.6), smoothstep(0.75, 0.8, uv.y));
  } else {
    // falling blocks
    vec2 q = uv * vec2(10.0, 14.0);
    float filled = step(0.45, hash12(floor(q) + vec2(0.0, floor(t)))) * step(uv.y, 0.55 + 0.1 * sin(floor(q.x)));
    int ci = int(hash12(floor(q) * 1.7) * 6.99);
    vec2 f = fract(q) - 0.5;
    c = GLOW[ci] * filled * (1.0 - smoothstep(0.38, 0.47, max(abs(f.x), abs(f.y))));
  }
  // scanlines, and the glass's curve darkening the corners
  c *= 0.8 + 0.2 * sin(uv.y * 380.0);
  vec2 e = uv - 0.5;
  c *= 1.0 - 1.6 * dot(e * e, vec2(1.0));
  return c;
}

void main() {
  int m = int(vEx.x + 0.5);
  vec3 N = normalize(vN);
  vec3 V = normalize(uKEye - vPos);
  if (dot(N, V) < 0.0 && (m == ${M.STREAM} || m == ${M.TICKET} || m == ${M.FAN})) N = -N;
  vec3 alb = vec3(0.3);
  float gloss = 0.3, spec = 0.3;
  vec3 emis = vec3(0.0);
  int ci = int(vEx.z + 0.5);
  float low = 1.0 - smoothstep(0.0, 0.12, vPos.z);
  if (m == ${M.BODY}) {
    // laminate in the cabinet's colour, with a faint printed speckle; the counter is sparkly purple
    vec3 c = CAB[ci % 7];
    float sp = vnoise(vPos.xz * 140.0 + vPos.y * 60.0);
    alb = c * (0.85 + 0.25 * sp);
    if (ci == 6) alb += vec3(0.3, 0.25, 0.4) * step(0.985, hash12(floor(vPos.yz * 900.0)));
    gloss = 0.45; spec = 0.3;
  } else if (m == ${M.BLACK}) {
    alb = S(vec3(0.05, 0.05, 0.06)) * (0.85 + 0.3 * vnoise(vPos.xy * 200.0 + vPos.z * 50.0));
    gloss = 0.5; spec = 0.35;
  } else if (m == ${M.PANEL}) {
    // the control panel's art: a bold diagonal in the cabinet's colours
    vec3 a = CAB[ci % 7], b = GLOW[ci % 7] * 0.6;
    float d = fract((vPos.x * 3.0 + vPos.y * 2.0));
    alb = mix(a, b, step(0.5, d)) * 0.9;
    gloss = 0.7; spec = 0.5;
  } else if (m == ${M.BUTTON}) {
    vec3 g = GLOW[ci % 7];
    alb = g * 0.4;
    emis = g * 1.4;
    gloss = 0.8; spec = 0.8;
  } else if (m == ${M.CHROME}) {
    alb = S(vec3(0.55, 0.56, 0.6));
    gloss = 0.85; spec = 1.0;
  } else if (m == ${M.COIN}) {
    alb = vec3(0.1, 0.0, 0.0);
    float slot = 1.0 - smoothstep(0.004, 0.007, abs(vUV.x - (vUV.x > 0.0 ? 0.025 : 0.0)) );
    emis = vec3(1.6, 0.12, 0.05) * (0.7 + 0.3 * slot);
    gloss = 0.6; spec = 0.5;
  } else if (m == ${M.SCREEN}) {
    alb = vec3(0.0);
    emis = screen(vUV, ci) * 1.6;
    gloss = 0.9; spec = 1.0;
  } else if (m == ${M.NAME}) {
    float row = vEx.z;
    vec3 c = texture(uNames, vec2(vUV.x, (row + 1.0 - vUV.y) / ${NAME_ROWS}.0)).rgb;
    alb = c * 0.2;
    emis = c * 1.5;
    gloss = 0.7; spec = 0.6;
  } else if (m == ${M.NEON}) {
    float fl = 1.0;
    int grp = int(vEx.w + 0.5);
    fl = grp == 0 ? uFlick.x : grp == 1 ? uFlick.y : grp == 2 ? uFlick.z : uFlick.w;
    vec3 g = GLOW[ci % 7];
    alb = g * 0.2;
    emis = g * 3.2 * fl;
    gloss = 0.7; spec = 0.5;
  } else if (m == ${M.WALL}) {
    // a dark plum wall, rough paint
    alb = S(vec3(0.17, 0.09, 0.2)) * (0.85 + 0.25 * fbm(vPos.xz * 6.0));
    gloss = 0.1; spec = 0.1;
  } else if (m == ${M.PLUSH}) {
    vec3 c = GLOW[ci % 7] * 0.6 + 0.08;
    alb = c * (0.85 + 0.2 * vnoise(vPos.xy * 300.0 + vPos.z * 200.0));
    gloss = 0.02; spec = 0.05;
  } else if (m == ${M.FAN}) {
    alb = S(vec3(0.16, 0.55, 0.62));
    gloss = 0.55; spec = 0.5;
  } else if (m == ${M.GRILLE}) {
    alb = S(vec3(0.75, 0.77, 0.8));
    gloss = 0.7; spec = 0.8;
  } else if (m == ${M.STREAM}) {
    int k = int(vUV.x + 0.5);
    vec3 c = k == 0 ? S(vec3(1.0, 0.3, 0.65)) : k == 1 ? S(vec3(1.0, 0.85, 0.2)) : S(vec3(0.2, 0.9, 0.85));
    alb = c;
    emis = c * 0.06;
    gloss = 0.5; spec = 0.45;
  } else if (m == ${M.VINYL}) {
    alb = S(vec3(0.62, 0.06, 0.08));
    float tuft = 1.0 - smoothstep(0.004, 0.008, abs(length(vPos.xy - floor(vPos.xy / 0.4 + 0.5) * 0.4) - 0.11));
    alb *= 1.0 - 0.3 * tuft;
    gloss = 0.75; spec = 0.6;
  } else if (m == ${M.TICKET}) {
    // an arcade ticket strip: pale orange paper, a perforation every ticket, a printed band
    float u = vUV.x;
    float perf = 1.0 - smoothstep(0.0015, 0.003, abs(fract(u / 0.052) - 0.5) * 0.052 - 0.0245);
    float band = step(0.3, vUV.y / 0.05) * step(vUV.y / 0.05, 0.42);
    alb = S(vec3(0.96, 0.62, 0.36));
    alb = mix(alb, S(vec3(0.75, 0.15, 0.2)), band * 0.85);
    alb *= 1.0 - 0.35 * perf;
    gloss = 0.15; spec = 0.12;
  } else if (m == ${M.TOKEN}) {
    alb = S(vec3(0.78, 0.6, 0.22));
    float rim = smoothstep(0.35, 0.45, length(vUV - 0.5));
    alb *= 1.0 - 0.25 * rim;
    gloss = 0.75; spec = 0.95;
  } else if (m == ${M.CUP}) {
    float stripe = step(0.5, fract(vUV.x * 12.0));
    alb = mix(S(vec3(0.92, 0.9, 0.85)), S(vec3(0.85, 0.15, 0.4)), stripe * step(0.03, vUV.y) * step(vUV.y, 0.09));
    gloss = 0.3; spec = 0.25;
  } else if (m == ${M.STEEL}) {
    alb = S(vec3(0.28, 0.3, 0.34)) * (0.85 + 0.2 * vnoise(vPos.yz * 40.0));
    gloss = 0.55; spec = 0.5;
  } else {
    // the counter's top: dark varnished wood
    float gr = vnoise(vec2(vPos.y * 6.0, vPos.x * 90.0));
    alb = S(vec3(0.3, 0.16, 0.08)) * (0.75 + 0.4 * gr);
    gloss = 0.7; spec = 0.5;
  }
  alb *= 1.0 - 0.25 * low * float(m != ${M.NEON} && m != ${M.TOKEN} && m != ${M.TICKET});
  // the blacklight: pale and bright colours glow by themselves
  float uvk = (m == ${M.BODY} || m == ${M.PANEL} || m == ${M.PLUSH} || m == ${M.STREAM} || m == ${M.TICKET} || m == ${M.TOKEN} || m == ${M.FAN} || m == ${M.CUP} || m == ${M.VINYL} || m == ${M.WALL}) ? 1.0 : 0.0;
  float sh = keyShadow(vPos, N);
  float ao = contact(vPos, N) * (0.7 + 0.3 * smoothstep(0.0, 0.2, vPos.z));
  // dyes glow only where the UV tubes reach: the far room and anything in shadow glows less
  emis += alb * uvk * uUV * (0.35 + 0.65 * clamp(sh, 0.0, 1.0));
  vec3 col = shade(vPos, N, alb, gloss, spec, ao, sh) + emis;
  o = finish(col);
}`;

// --- the floor ---
const VS_FLOOR = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
uniform mat4 uVP;
out vec3 vPos;
void main() { vPos = aPos; gl_Position = uVP * vec4(aPos, 1.0); }`;

// `sh`: the Far view's shift (geo.shift): the worn carpet in front of the cabinets moves with them.
const FS_FLOOR = (glsl, sh = 0) => `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;
precision highp sampler2DArray;
${glsl}
uniform sampler2D uCarpet;
uniform float uUV;       // how much the confetti glows under the blacklights
in vec3 vPos;
out vec4 o;

// ---- the foul line: a used strip of gaffer tape, 4.9 cm wide, down on the carpet for months ----
// It runs a little crooked, its edges are nibbled and worn, shoes have crossed it, grime has got
// into the weave, the right-hand end has lifted and curled, a wrinkle or two cross it, and a
// shorter piece is laid over a tear on the left. Its height field is tapeH (for the light), its
// colour and how much of it still glows are tape(). Everything is metres on the floor.
const float TAPE_HW = 0.0245;
float tapeYc(float x) { return 0.0055 * sin(x * 2.1 + 0.5) + 0.0155 * x + 0.0022 * sin(x * 8.0 + 1.0); }
float tapeEndR(float y) { return 0.79 + 0.012 * vnoise(vec2(y * 170.0, 2.0)) + 0.016 * clamp(y / TAPE_HW, -1.0, 1.0); }
float tapeEndL(float y) { return -0.805 - 0.01 * vnoise(vec2(y * 150.0, 9.0)) + 0.012 * clamp(y / TAPE_HW, -1.0, 1.0); }
float tapeSeg(vec2 p, vec2 a, vec2 b, float w) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) / w;
}
// a crease across the tape: x0 where it crosses the middle, tilt (dx per dy), how far it runs
float tapeCrease(vec2 q, float x0, float tilt, float len) {
  float d = (q.x - x0 - tilt * q.y);
  float ridge = exp(-pow(d / 0.0021, 2.0)) - 0.55 * exp(-pow((d - 0.0036) / 0.0026, 2.0));
  return ridge * (1.0 - smoothstep(len * 0.55, len, abs(q.y + 0.004)));
}
// the patch: a second short piece over a tear, a hair crooked against the main strip
vec3 tapePatchBox(vec2 q) {
  float cx = -0.325, hl = 0.078, hw = 0.0262;
  float yp = q.y - 0.0026 - (q.x - cx) * 0.045;
  float ex = hl + 0.007 * vnoise(vec2(yp * 130.0, 4.0)) - 0.004 * clamp(yp / hw, -1.0, 1.0);
  float inx = 1.0 - smoothstep(ex - 0.0007, ex, abs(q.x - cx));
  float iny = 1.0 - smoothstep(hw - 0.0007, hw, abs(yp));
  return vec3(inx * iny, yp, q.x - cx);
}
float tapeH(vec2 q) {
  float h = 0.0;
  h += 0.0014 * tapeCrease(q, -0.585, 0.55, 0.026);
  h += 0.0012 * tapeCrease(q, 0.135, -0.4, 0.02);
  h += 0.0016 * tapeCrease(q, 0.43, 0.9, 0.024);
  h += 0.0009 * tapeCrease(q, 0.265, 1.4, 0.014);
  h += 0.0006 * tapePatchBox(q).x; // the patch stands a little proud of the strip
  // the lifted end: the strip rises and curls
  float xr = tapeEndR(q.y);
  float t = (q.x - 0.655) / (xr - 0.655);
  h += 0.006 * smoothstep(0.0, 0.22, t) * (1.0 - smoothstep(0.9, 1.0, t)) - 0.0 * t;
  return h;
}
// out: cover (0..1, how much of the pixel is tape), col (linear), glow (0..1 how much it fluoresces),
// lift (0..1 curled underside), rough (0 shiny .. 1 matte), halo (the dark adhesive ring round it)
void tapeLine(vec2 p, float soda, float fwp, out float cover, out vec3 col, out float glow, out float under, out float shade2, out float patchK) {
  vec2 q = vec2(p.x, p.y - tapeYc(p.x));
  // the edges: nibbled and worn, a nick here and there, each side its own
  float nA = 0.0018 * vnoise(vec2(p.x * 110.0, 1.0)) + 0.0036 * smoothstep(0.66, 0.84, vnoise(vec2(p.x * 38.0, 5.0))) * (0.4 + vnoise(vec2(p.x * 520.0, 3.0)));
  float nB = 0.0018 * vnoise(vec2(p.x * 100.0, 11.0)) + 0.0042 * smoothstep(0.64, 0.84, vnoise(vec2(p.x * 31.0, 17.0))) * (0.4 + vnoise(vec2(p.x * 470.0, 7.0)));
  float hwTop = TAPE_HW - nA, hwBot = TAPE_HW - nB;
  float aa = 0.00035;
  float across = q.y > 0.0 ? (hwTop - q.y) : (hwBot + q.y);
  float body = smoothstep(-aa, aa, across);
  float xr = tapeEndR(q.y), xl = tapeEndL(q.y);
  float ends = smoothstep(-aa * 2.0, aa * 2.0, xr - p.x) * smoothstep(-aa * 2.0, aa * 2.0, p.x - xl);
  // a worn bite out of the strip next to the patch (the tear it covers)
  float bite = 1.0 - smoothstep(0.0, 0.0013, tapeSeg(q, vec2(-0.405, 0.0236), vec2(-0.397, 0.0176), 0.0042) * 0.0042 - 0.0004);
  cover = body * ends * (1.0 - bite);
  vec3 pb = tapePatchBox(q);
  patchK = pb.x;
  cover = max(cover, pb.x);
  // ---- dirt, from the whole strip to the weave
  float wear = exp(-pow(p.x / 0.55, 2.0));
  float g0 = fbm(vec2(p.x * 11.0, p.y * 38.0) + 3.0);
  float g1 = fbm(vec2(p.x * 40.0, p.y * 120.0) + 8.0);
  float dirt = 0.06 + 0.8 * smoothstep(0.4, 0.68, g0) + 0.2 * g1 + 0.12 * wear;
  float edgeD = 1.0 - smoothstep(0.0, 0.004, across);          // the rim catches dust
  dirt += 0.22 * edgeD * (0.4 + g1);
  // the right end sits on the carpet and is much dirtier; the left end is frayed
  dirt += 0.3 * smoothstep(0.62, 0.78, p.x);
  dirt += 0.16 * smoothstep(-0.7, -0.8, p.x);
  dirt = clamp(dirt, 0.0, 1.0);
  // shoe marks: a heel or a sole dragged across, dark rubber, sharp on one edge
  float shoe = 0.0;
  shoe = max(shoe, (1.0 - smoothstep(0.55, 1.0, tapeSeg(q, vec2(-0.52, -0.03), vec2(-0.455, 0.032), 0.0125))) * (0.55 + 0.45 * vnoise(p * vec2(260.0, 90.0))));
  shoe = max(shoe, 0.8 * (1.0 - smoothstep(0.5, 1.0, tapeSeg(q, vec2(-0.045, 0.03), vec2(0.07, -0.024), 0.009))) * (0.5 + 0.5 * vnoise(p * vec2(180.0, 120.0))));
  shoe = max(shoe, 0.65 * (1.0 - smoothstep(0.5, 1.0, tapeSeg(q, vec2(0.30, -0.026), vec2(0.372, 0.02), 0.0165))) * (0.5 + 0.5 * vnoise(p * vec2(140.0, 70.0))));
  shoe = max(shoe, 0.6 * (1.0 - smoothstep(0.5, 1.0, tapeSeg(q, vec2(0.545, 0.03), vec2(0.58, -0.018), 0.011))));
  // scuffs: fine scratches that took the top layer off
  float sc = 0.0;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    vec2 d = normalize(vec2(1.0, 0.35 + fi * 0.55 - 0.9));
    float line = abs(fract(dot(q, vec2(-d.y, d.x)) * (140.0 + fi * 37.0) + fi * 0.31) - 0.5);
    float msk = smoothstep(0.62, 0.85, vnoise(p * vec2(14.0 + fi * 5.0, 40.0) + fi * 13.0));
    sc = max(sc, (1.0 - smoothstep(0.0, 0.035, line)) * msk * (0.4 + 0.6 * vnoise(p * vec2(300.0, 300.0))));
  }
  // soda and a sticky spill: the strip is brown there
  float stain = smoothstep(0.0, 1.0, soda) * 0.9;
  // ---- colour: new gaffer cloth, yellowed and greyed by dirt, black where a heel went over
  vec3 clean = pow(vec3(0.9, 0.9, 0.85), vec3(2.2));
  vec3 aged = pow(vec3(0.36, 0.32, 0.23), vec3(2.2));
  vec3 black = pow(vec3(0.1, 0.095, 0.09), vec3(2.2));
  vec3 brown = pow(vec3(0.34, 0.24, 0.13), vec3(2.2));
  col = mix(clean, aged, dirt * 0.85);
  col = mix(col, brown, stain * 0.55);
  col = mix(col, black, clamp(shoe * 0.85 + sc * 0.2, 0.0, 0.95));
  // the weave, with the grime settled in its low threads (fades before it can shimmer)
  float wvA = 1.0 - smoothstep(0.35, 1.1, fwp * 1400.0); // fwp: the pixel's size on the floor, from main
  float wv = sin(p.x * 6800.0) * sin(p.y * 6300.0);
  col *= 1.0 - wvA * (0.1 + 0.3 * dirt) * (0.5 - 0.5 * wv);
  col *= 0.94 + 0.12 * vnoise(p * vec2(900.0, 700.0)) * wvA + 0.06 * (1.0 - wvA);
  // grit: dark flecks of dirt and rubber pressed into the cloth, and a thin dark rim where the edge picked up dust
  float fleck = smoothstep(0.3, 0.5, vnoise(p * 330.0 + 7.0) * vnoise(mat2(0.8, 0.6, -0.6, 0.8) * p * 470.0)) * (0.25 + 0.75 * dirt);
  col *= 1.0 - 0.5 * fleck;
  col *= 1.0 - 0.4 * (1.0 - smoothstep(0.0, 0.0017, across));
  // a crease takes the dirt: dark in the fold
  float cr = tapeH(q);
  col *= 1.0 - clamp(abs(cr) * 90.0, 0.0, 0.3);
  // the patch: whiter and cleaner, with its own faint dirt; a thin dark line at its edge
  vec3 pcol = mix(clean, aged, 0.2 + 0.5 * g1 * g1 + 0.25 * smoothstep(0.55, 0.8, g0)) * (1.0 - 0.28 * (1.0 - smoothstep(0.0, 0.0018, 0.0262 - abs(pb.y))));
  pcol = mix(pcol, black, 0.55 * max(shoe, 0.0) * 0.3);
  col = mix(col, pcol, pb.x);
  // ---- the lifted end: the strip rises from x = 0.655 and curls over; the glue side shows
  float t = clamp((p.x - 0.655) / max(xr - 0.655, 0.01), 0.0, 1.0);
  float rise = smoothstep(0.0, 0.2, t);
  under = smoothstep(0.24, 0.285, t) * ends * body;
  vec3 glue = pow(vec3(0.66, 0.58, 0.4), vec3(2.2));
  float fib = smoothstep(0.2, 0.42, vnoise(p * 600.0 + 3.0) * vnoise(mat2(0.6, -0.8, 0.8, 0.6) * p * 380.0));
  glue = mix(glue, pow(vec3(0.17, 0.14, 0.2), vec3(2.2)), fib * 0.8); // carpet fibres stuck to it
  glue *= (0.62 + 0.5 * vnoise(p * vec2(160.0, 140.0))) * (1.3 - 0.75 * smoothstep(0.24, 1.0, t)); // it curls away from the light
  col = mix(col, col * 1.25, rise * (1.0 - under));  // the rising cloth catches more light
  col = mix(col, glue, under);
  // the rolled edge where it turns over is a bright thin line
  float ridge = exp(-pow((t - 0.22) / 0.028, 2.0)) * ends * body * step(0.0001, t);
  col += ridge * 0.4;
  // how much of it glows: the clean cloth does, the dirty bits and the rubber do not, the glue little
  float cleanK = (1.0 - dirt) * (1.0 - shoe) * (1.0 - 0.8 * sc) * (1.0 - stain) * (1.0 - 0.7 * fleck);
  glow = clamp(0.08 + 1.0 * pow(cleanK, 1.5), 0.0, 1.0) * (1.0 - 0.88 * under);
  glow = mix(glow, 0.75 * (1.0 - 0.6 * g1), pb.x);
  // shade2 is a multiplier on the carpet around it: the lifted end throws a shadow, the ring of glue
  float ring = smoothstep(-0.0035, 0.0, across) * (1.0 - body) * (0.5 + 0.5 * g1); // adhesive and dust round the rim
  shade2 = (1.0 - 0.5 * rise * (1.0 - body) * smoothstep(0.0, 0.007, hwTop + 0.004 - abs(q.y)) * ends) * (1.0 - 0.4 * ring);
}
void main() {
  vec2 p = vPos.xy;
  vec3 c = texture(uCarpet, p / ${TILE.toFixed(2)}).rgb;
  // the pile: a fine speckle that fades out before it can shimmer
  float fw = length(fwidth(p)) * 500.0;
  float fib = (vnoise(p * 500.0) - 0.5) * (1.0 - smoothstep(0.4, 1.2, fw));
  float bright = max(c.r, max(c.g, c.b));
  float conf = smoothstep(0.03, 0.2, bright);
  vec3 alb = c * (0.62 + 0.35 * fib);
  // worn paths: the thrower's spot behind the line, the stretch to the board, the row's fronts
  float wearT = exp(-pow((p.x) / 0.5, 2.0) - pow((p.y + 0.35) / 0.4, 2.0));
  float wearR = exp(-pow((p.y - ${(ROW_Y + sh - 0.35).toFixed(2)}) / 0.3, 2.0)) * (0.6 + 0.4 * vnoise(vec2(p.x * 2.0, 1.0)));
  float wear = clamp(wearT * 0.8 + wearR * 0.6, 0.0, 1.0) * (0.6 + 0.4 * fbm(p * 5.0));
  alb = mix(alb, vec3(dot(alb, vec3(0.3, 0.5, 0.2))) * 1.05 + 0.004, wear * 0.4);
  conf *= 1.0 - 0.45 * wear;
  conf *= 0.55 + 0.65 * fbm(p * 2.3 + 5.0); // years of sun, dust and spills: the dye has faded unevenly
  // old soda stains
  float st = smoothstep(0.62, 0.72, fbm(p * 1.7 + 11.0));
  alb *= 1.0 - 0.3 * st;
  // the foul line: a used strip of gaffer tape (tapeLine, above)
  float tape = 0.0, tGlow = 0.0, tUnder = 0.0, tShade = 1.0, tPatch = 0.0;
  vec3 tapeC = vec3(0.0);
  vec3 N = vec3(0.0, 0.0, 1.0);
  if (abs(p.y) < 0.06 && abs(p.x) < 0.95) {
    tapeLine(p, st, fw / 500.0, tape, tapeC, tGlow, tUnder, tShade, tPatch);
    alb *= mix(1.0, tShade, 1.0 - tape);
    alb = mix(alb, tapeC, tape);
    // the height of the creases, the patch's edge and the curl, as a slope for the light
    vec2 qq = vec2(p.x, p.y - tapeYc(p.x));
    float e = 0.0006, h0 = tapeH(qq);
    float hx = tapeH(qq + vec2(e, 0.0)), hy = tapeH(qq + vec2(0.0, e));
    N = normalize(vec3(-(hx - h0) / e * 0.9, -(hy - h0) / e * 0.9, 1.0));
  }
  float under = underBoard(vPos);
  float sh = keyShadow(vPos, vec3(0.0, 0.0, 1.0));
  float ao = contact(vPos, N) * mix(1.0, 0.08, under);
  float tShiny = tape * (1.0 - tUnder) * (0.25 + 0.75 * tGlow);
  vec3 col = shade(vPos, N, alb, 0.04 + 0.3 * tShiny, 0.05 + 0.3 * tShiny, ao, sh * mix(1.0, 0.1, under));
  // the blacklight: the confetti fluoresces, and the clean parts of the tape glow (the line a
  // thrower must see); the grimy bits, the shoe marks and the glue side do not
  float flick = 0.75 + 0.5 * vnoise(p * vec2(50.0, 380.0));
  vec3 tapeUV = mix(vec3(0.05, 0.62, 1.0), vec3(0.1, 0.85, 0.8), tPatch);
  // the confetti dye glows where the UV tube reaches it: a bag's or the board's shadow, and the dim far edge of the room, are darker
  float uvX = 0.2 + 0.8 * clamp(sh, 0.0, 1.0);
  vec3 cDye = mix(vec3(dot(c, vec3(0.3, 0.5, 0.2))), c, 0.85);
  col += cDye * conf * uUV * uvX * (1.0 - under) * (1.0 - tape);
  col += tapeUV * tape * tGlow * 0.85 * flick * (1.0 - under) * (0.4 + 0.6 * uvX);
  col += vec3(1.6, 0.12, 0.06) * uFoul * tape * (1.0 - 0.7 * tUnder) * 0.9;
  col += holeGlowAt(p);
  o = finish(col);
}`;

// --- the effects: dark patches (multiplied), coloured spill (added), neon signs (added) ---
const VS_FX = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec2 aUV;
layout(location=3) in vec4 aEx;
uniform mat4 uVP;
uniform vec3 uOff;
out vec2 vC; out float vA; out vec3 vCol;
void main() {
  float cs = cos(aEx.z), sn = sin(aEx.z);
  vec2 q = aUV * aEx.xy;
  vec3 p = aPos + vec3(q.x * cs - q.y * sn, q.x * sn + q.y * cs, 0.0) + uOff;
  vC = aUV; vA = aEx.w; vCol = aNrm;
  gl_Position = uVP * vec4(p, 1.0);
}`;
const FS_FX = `#version 300 es
precision highp float;
uniform float uAdd;
in vec2 vC; in float vA; in vec3 vCol;
out vec4 o;
void main() {
  float r2 = dot(vC, vC);
  if (r2 >= 1.0) discard;
  float a = (1.0 - r2);
  if (uAdd > 0.5) o = vec4(vCol * a * a * vA, 1.0);
  else o = vec4(0.0, 0.0, 0.0, a * a * vA);
}`;
const VS_SIGN = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=2) in vec2 aUV;
layout(location=3) in vec4 aEx;
uniform mat4 uVP;
uniform vec3 uOff;
out vec2 vUV; out vec4 vEx;
void main() { vUV = aUV; vEx = aEx; gl_Position = uVP * vec4(aPos + uOff, 1.0); }`;
const FS_SIGN = `#version 300 es
precision highp float;
uniform sampler2D uNeon;
uniform vec4 uFlick;
in vec2 vUV; in vec4 vEx;
out vec4 o;
void main() {
  float row = vEx.z;
  vec3 c = texture(uNeon, vec2(vUV.x, (row + 1.0 - vUV.y) / ${NEON_WORDS.length}.0)).rgb;
  int g = int(vEx.w + 0.5);
  float fl = g == 0 ? uFlick.x : g == 1 ? uFlick.y : g == 2 ? uFlick.z : uFlick.w;
  o = vec4(c * 1.15 * fl, 1.0);
}`;

// ---------------------------------------------------------------------------------------------

/**
 * @param {object} kit gl/kit.js kit
 * @param {object} geo yardGeometry(tuning)
 * @param {{ glsl: string }} o the view's lighting GLSL (with GROUND_KIT)
 */
export function createArcade(kit, geo, o) {
  const gl = kit.gl;
  const off = geo && geo.shift ? geo.shift : 0; // the Far view: the room beyond the line moves down with the board
  const R = rng(5150);

  // ---- the lights: the screens' and the neon's spill (the key and the room come from theme.js) ----
  const screenLights = [-2.0, -1.2, -0.4, 0.4, 1.2, 2.0];
  const lights = [];
  const lightBase = [];
  const lightGroup = [];
  screenLights.forEach((x) => {
    const i = Math.round((x - ROW_X0) / ROW_STEP);
    const g = GLOW[i % 6];
    const k = 0.32;
    lights.push({ x, y: ROW_Y - 0.35 + off, z: 1.15, r: g[0] * k, g: g[1] * k, b: g[2] * k });
    lightBase.push([g[0] * k, g[1] * k, g[2] * k]);
    lightGroup.push(-1);
  });
  {
    // the counter's neon (flicker group 2) and the token machine's panel
    const g = GLOW[0], k = 0.22;
    lights.push({ x: COUNTER.x + 0.35, y: 0.1 + off, z: 0.6, r: g[0] * k, g: g[1] * k, b: g[2] * k });
    lightBase.push([g[0] * k, g[1] * k, g[2] * k]);
    lightGroup.push(2);
    const h = GLOW[1], kk = 0.16;
    lights.push({ x: CHANGE.x - 0.3, y: CHANGE.y + off, z: 0.9, r: h[0] * kk, g: h[1] * kk, b: h[2] * kk });
    lightBase.push([h[0] * kk, h[1] * kk, h[2] * kk]);
    lightGroup.push(-1);
  }

  // ---- geometry: the casters (shadow pass) first, then what does not cast ----
  const solid = [];
  for (let i = 0; i < ROW_N; i++) {
    const x = ROW_X0 + i * ROW_STEP;
    for (const g of cabinetParts(i, R)) solid.push(place(g, at(x, ROW_Y, 0)));
  }
  for (const g of counterParts(COUNTER.y1 - COUNTER.y0)) solid.push(place(g, at(COUNTER.x, COUNTER.y0, 0)));
  for (const g of changeParts()) solid.push(place(g, at(CHANGE.x, CHANGE.y, 0)));
  for (const s of STOOLS) for (const g of stoolParts()) solid.push(place(g, at(s[0], s[1], 0)));
  for (const g of cupParts()) solid.push(g);
  const fan = fanParts();
  solid.push(...fan.stand);
  const nStatic = indexCount(solid);
  const moving = [...fan.head, ...fan.blades, ...fan.streams];
  for (const g of fan.head) for (let v = 1; v < g.extra.length; v += 4) g.extra[v] = 1;
  const nCast = nStatic + indexCount(moving);
  const flat = [];
  // the back wall, and a dark skirting
  flat.push(place(tag(boxGeometry(18, 0.1, 3.2), M.WALL), at(0, WALL_Y + 0.05, 1.6)));
  // the ticket strips from the dispensers, and one dropped near the cup
  for (let i = 0; i < ROW_N; i += 3) {
    const x = ROW_X0 + i * ROW_STEP + 0.2;
    flat.push(ticketStrip(x, ROW_Y - 0.03, -Math.PI / 2 + (R() - 0.5) * 0.9, 0.35 + R() * 0.4, 100 + i));
  }
  flat.push(ticketStrip(CUP.x + 0.05, CUP.y - 0.16, 0.25, 0.55, 7));
  const merged = mergeGeometry([...solid, ...moving, ...flat]);
  const mesh = kit.mesh({ position: merged.position, normal: merged.normal, uv: merged.uv, extra: merged.extra, extraSize: 4, index: merged.index });

  // the neon signs: quads with the word atlas, added (they glow)
  const signs = [];
  {
    // on the counter's front, facing the board
    const len = 0.9;
    const g = place(tag(quad(len, len * 160 / 512 * 1.0, '+x'), 0, 0, 0, 2), at(COUNTER.x + 0.012, 0.15, 0.55));
    signs.push(g);
    // on the wall above the row, seen only from far off
    signs.push(place(tag(quad(2.2, 0.69, '-y'), 0, 0, 1, 3), at(-1.6, WALL_Y - 0.01, 2.45)));
    signs.push(place(tag(quad(2.0, 0.62, '-y'), 0, 0, 2, 3), at(2.0, WALL_Y - 0.01, 2.4)));
  }
  const sm = mergeGeometry(signs);
  const signMesh = kit.mesh({ position: sm.position, uv: sm.uv, extra: sm.extra, extraSize: 4, index: sm.index });

  // the floor: one great sheet of carpet
  const floor = kit.mesh({ position: new Float32Array([-30, -16, 0, 30, -16, 0, -30, 20, 0, 30, 20, 0]), index: new Uint16Array([0, 1, 2, 2, 1, 3]) });

  // the spill of colour on the carpet in front of each cabinet and under the counter's neon
  const spill = [];
  for (let i = 0; i < ROW_N; i++) {
    const g = GLOW[i % 6];
    spill.push({ x: ROW_X0 + i * ROW_STEP, y: ROW_Y - 0.12, rx: 0.5, ry: 0.32, a: 0.16, c: g });
  }
  spill.push({ x: COUNTER.x + 0.16, y: 0.15, rx: 0.3, ry: 0.75, a: 0.1, c: GLOW[0] });
  spill.push({ x: COUNTER.x + 0.08, y: (COUNTER.y0 + COUNTER.y1) / 2, rx: 0.09, ry: 1.7, a: 0.14, c: GLOW[1] });
  const fxg = fxGeometry(spill);
  const fx = kit.mesh({ position: fxg.position, normal: fxg.normal, uv: fxg.uv, extra: fxg.extra, extraSize: 4, index: fxg.index });

  const carpet = kit.texture(paintCarpet(1024), { mipmap: true, repeat: true, srgb: true, aniso: 16 });
  const names = kit.texture(paintNames(), { mipmap: true, repeat: false, srgb: true, aniso: 4 });
  const neon = kit.texture(paintNeon(), { mipmap: true, repeat: false, srgb: false, aniso: 4 });
  const pDepth = kit.program(VS, FS_DEPTH);
  const pColour = kit.program(VS, FS(o.glsl));
  const pFloor = kit.program(VS_FLOOR, FS_FLOOR(o.glsl, off));
  const pFx = kit.program(VS_FX, FS_FX);
  const pSign = kit.program(VS_SIGN, FS_SIGN);

  // ---- motion: the fan and the neon's flicker ----
  let windS = 0, last = NaN, time = 0;
  let yaw = -Math.PI / 2, spin = 0;
  const flick = new Float32Array([1, 1, 1, 1]);
  let flickGroup = -1, flickStart = 0, nextFlick = 6;
  const tick = throttle(20);
  const tickFlick = throttle(30);
  let drawnWind = NaN, drawnYaw = NaN;

  function applyFlick(timeS, reduced) {
    let changed = false;
    if (reduced) {
      if (flickGroup >= 0) { flick.fill(1); flickGroup = -1; changed = true; }
      return changed;
    }
    if (flickGroup < 0 && timeS >= nextFlick) {
      flickGroup = R() < 0.5 ? 2 : R() < 0.5 ? 1 : 3;
      flickStart = timeS;
    }
    if (flickGroup >= 0) {
      const t = timeS - flickStart;
      const dur = 0.9;
      if (t > dur || t < 0) {
        flick.fill(1);
        flickGroup = -1;
        nextFlick = timeS + 5 + R() * 9;
        return true;
      }
      // a failing tube: drops out, stutters, comes back
      const k = Math.floor(t * 22);
      const h = Math.sin(k * 12.9898 + flickStart * 78.233) * 43758.5453;
      const on = (h - Math.floor(h)) > (t < 0.25 ? 0.75 : 0.35) ? 1 : 0.12;
      flick[flickGroup] = on;
      for (let i = 0; i < lights.length; i++) {
        const s = lightGroup[i] === flickGroup ? on : 1;
        lights[i].r = lightBase[i][0] * s; lights[i].g = lightBase[i][1] * s; lights[i].b = lightBase[i][2] * s;
      }
      return true;
    }
    return changed;
  }

  const api = {
    clear: [0.012, 0.008, 0.02],
    shadowBox: [-2.2, 2.2, -1.4, 3.1, 1.2],
    lights,
    update(model, timeS) {
      const target = Math.max(-1, Math.min(1, (model.wind || 0) / 0.5));
      const reduced = !!model.reducedMotion;
      const dt = Number.isNaN(last) ? 1 : Math.max(0, Math.min(0.1, timeS - last));
      last = timeS;
      windS += (target - windS) * (reduced || dt >= 1 ? 1 : 1 - Math.exp(-dt * 2.2));
      if (Math.abs(target - windS) < 0.004) windS = target;
      time = reduced ? 0 : timeS;
      // the head turns to blow the way the breeze goes; with none it rests facing the thrower
      const want = windS > 0.004 ? 0 : windS < -0.004 ? -Math.PI : -Math.PI / 2;
      const turn = 2.4 * dt;
      if (reduced || dt >= 1) yaw = want;
      else yaw += Math.max(-turn, Math.min(turn, want - yaw));
      const k = Math.min(1, Math.abs(windS) * 1.6);
      if (!reduced) spin += dt * (k > 0 ? 3 + 7 * k : 0);
      const flicked = applyFlick(timeS, reduced);
      const changed = windS !== drawnWind || yaw !== drawnYaw;
      drawnWind = windS; drawnYaw = yaw;
      if (changed) return true;
      if (flicked) return tickFlick.due(timeS) || flickGroup < 0;
      if (reduced || windS === 0) return false;
      return tick.due(timeS);
    },
    drawGround(u, model) {
      const p = pFloor;
      p.use();
      u.bindLighting(p);
      u.bindGround(p, model);
      gl.uniformMatrix4fv(p.u.uVP, false, u.viewProj);
      kit.bindTexture(p.u.uCarpet, 0, carpet);
      gl.uniform1f(p.u.uUV, UV_FLOOR);
      floor.draw();
    },
    draw(pass, u, model) {
      void model;
      const k = Math.min(1, Math.abs(windS) * 1.6);
      const setFan = (p) => {
        gl.uniform1f(p.u.uYaw, yaw);
        gl.uniform1f(p.u.uSpin, spin);
        gl.uniform1f(p.u.uK, k);
        gl.uniform1f(p.u.uTime, time);
      };
      if (pass === 'shadow') {
        pDepth.use();
        gl.uniformMatrix4fv(pDepth.u.uVP, false, u.viewProj);
        gl.uniform3f(pDepth.u.uOff, 0, off, 0);
        setFan(pDepth);
        mesh.draw(gl.TRIANGLES, nCast, 0);
        return;
      }
      const p = pColour;
      p.use();
      u.bindLighting(p);
      gl.uniformMatrix4fv(p.u.uVP, false, u.viewProj);
      gl.uniform3f(p.u.uOff, 0, off, 0);
      setFan(p);
      gl.uniform4fv(p.u.uFlick, flick);
      gl.uniform1f(p.u.uUV, UV_ROOM);
      kit.bindTexture(p.u.uNames, 0, names);
      mesh.draw();

      gl.enable(gl.BLEND);
      gl.depthMask(false);
      pFx.use();
      gl.uniformMatrix4fv(pFx.u.uVP, false, u.viewProj);
      gl.uniform3f(pFx.u.uOff, 0, off, 0);
      gl.uniform1f(pFx.u.uAdd, 0);
      gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
      fx.draw(gl.TRIANGLES, fxg.nPatch * 6, 0);
      gl.uniform1f(pFx.u.uAdd, 1);
      gl.blendFunc(gl.ONE, gl.ONE);
      fx.draw(gl.TRIANGLES, (fxg.nq - fxg.nPatch) * 6, fxg.nPatch * 6);
      pSign.use();
      gl.uniformMatrix4fv(pSign.u.uVP, false, u.viewProj);
      gl.uniform3f(pSign.u.uOff, 0, off, 0);
      gl.uniform4fv(pSign.u.uFlick, flick);
      kit.bindTexture(pSign.u.uNeon, 0, neon);
      signMesh.draw();
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(null);
    },
    dispose() {
      for (const x of [mesh, signMesh, floor, fx, carpet, names, neon, pDepth, pColour, pFloor, pFx, pSign]) x.dispose();
    },
  };
  return api;
}
