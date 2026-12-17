// Hoops: the lower front of the machine, where the result shows (CONTRACT.md 38.3, worker H).
// When the round is over the camera glides down to this front: a weathered enamel face with a
// proud control panel, an amber dot display that reads the result, PLAY AGAIN (lit) and CHANGE
// GAME as real push buttons either side of the ticket dispenser, a scratched steel coin door, a
// service plate with what is left of a sticker, a scuffed steel kick plate, screws.
//
// This file is the front's layout in machine metres (machine.js builds the meshes from it), the
// painted textures (wear masks, brushed steel, button labels, the dot display) and the camera
// that frames the front on any screen. The textures are seeded: the same every time. Pure apart
// from the painters, which need a 2D canvas (canvas2d from gl/kit.js); nothing here runs at import.

import { canvas2d, rng } from '../../gl/kit.js';
import { project, poseCamera } from './camera.js';

// ---------------------------------------------------------------------------------------------
// Where everything is (metres, the machine's frame: x right, y forward from the rail, z up).

const FACE_Y = -0.044; // the cabinet's front face (machine.js: the rail's front face - 0.004)

export const FRONT = {
  y: FACE_Y,
  // the face, from the floor to under the rail's vinyl
  x0: -0.368,
  x1: 0.368,
  z0: -0.92,
  z1: -0.002,
  // the control panel: a board proud of the face, from the rail down to its lower lip
  panel: { x0: -0.352, x1: 0.352, z0: -0.49, z1: -0.045, d: 0.008 },
  // the dot display's window, and its black bezel round it
  display: { x0: -0.29, x1: 0.29, z0: -0.262, z1: -0.082, bezel: 0.016, cols: 230, rows: 70 },
  // the two push buttons' caps
  change: { x0: -0.315, x1: -0.115, z0: -0.432, z1: -0.33, d: 0.016 },
  play: { x0: 0.115, x1: 0.315, z0: -0.432, z1: -0.33, d: 0.02 },
  // the ticket dispenser between them; the paper comes out of its slot at the foot
  disp: { x0: -0.075, x1: 0.075, z0: -0.405, z1: -0.292, d: 0.034, slotW: 0.09, slotZ0: -0.397, slotZ1: -0.383 }, // raised 2026-12-16: the paper has more face to hang down
  // the coin door (lower left) and the service plate with the sticker's ghost (lower right)
  door: { x0: -0.305, x1: -0.075, z0: -0.79, z1: -0.53, d: 0.008 },
  plate: { x0: 0.085, x1: 0.305, z0: -0.77, z1: -0.55, d: 0.003 },
  sticker: { x0: 0.115, x1: 0.268, z0: -0.66, z1: -0.592 },
  // the kick plate along the floor
  kick: { z0: -0.92, z1: -0.8, d: 0.006 },
};

/** The paper's width as a share of the slot opening's drawn width: real tickets are small beside the dispenser, and the smaller the paper the more of it hangs before the floor (CONTRACT 40). */
export const PAPER_SCALE = 0.75;

/** The ticket slot: its centre (where the paper leaves) and the opening's width, machine metres. */
export function slotPoint() {
  const d = FRONT.disp;
  return { x: 0, y: FRONT.y - FRONT.panel.d - d.d, z: (d.slotZ0 + d.slotZ1) / 2, w: d.slotW };
}

/** The dispenser's printed face plate: { x0, x1, z0, z1 }. */
export function dispenserFace() {
  const t = FRONT.disp;
  return { x0: t.x0 + 0.008, x1: t.x1 - 0.008, z0: t.slotZ1 + 0.012, z1: t.z1 - 0.008 };
}

/** The front face of a button's cap: { x0, x1, z0, z1, y }. */
export function buttonFace(which) {
  const b = which === 'play' ? FRONT.play : FRONT.change;
  return { x0: b.x0, x1: b.x1, z0: b.z0, z1: b.z1, y: FRONT.y - FRONT.panel.d - b.d };
}

// ---------------------------------------------------------------------------------------------
// The camera on the front.

const FRONT_PITCH = (15 * Math.PI) / 180; // looking down a little, like a player standing at the machine
const FLOOR_AT = 0.87; // the face meets the carpet this far down the screen (the pile lies on the carpet below it) (was 0.84: more room for the paper to hang, 2026-12-16)
const TOP_AT = 0.03; // ...and the 0.1 m above the rail is no higher than this
const FILL_W = 1.0; // the face's width at most this share of the screen's (the panel just fits)

/**
 * The pose that frames the machine's front on this screen, with the play camera's focal length
 * (so the glide is a move of the eye, not a zoom): { pitch, ey, ez }.
 * @param {object} cam the play camera (camera.js)
 * @param {{ k: number, ox: number, oy: number }} map picture px to screen px: s = o + k p
 * @param {number} sw @param {number} sh the screen, CSS px
 */
export function frontPose(cam, map, sw, sh) {
  const k = map.k;
  // the scale the face wants (screen px per metre at the face), in picture px per metre
  const pxm = Math.min((FILL_W * sw) / (FRONT.x1 - FRONT.x0), ((FLOOR_AT - TOP_AT) * sh) / (0.1 - FRONT.z0)) / k;
  const d = cam.F / pxm; // depth of the face along the view
  const c = Math.cos(FRONT_PITCH);
  const s = Math.sin(FRONT_PITCH);
  // aim at the middle of the face, then slide the eye along the picture's up until the floor line sits at FLOOR_AT
  const T = [0, FRONT.y, (FRONT.z0 + 0.1) / 2];
  let ey = T[1] - c * d;
  let ez = T[2] + s * d;
  const want = (FLOOR_AT * sh - map.oy) / k; // picture v of the floor line
  const pose = poseCamera(cam, FRONT_PITCH, ey, ez);
  for (let i = 0; i < 6; i++) {
    poseCamera(cam, FRONT_PITCH, ey, ez, pose);
    const p = project(pose, 0, FRONT.y, FRONT.z0);
    const err = p.v - want; // > 0: the floor line is too low on screen, so move the eye down
    const m = err / (cam.F / p.d); // metres at that depth
    ey -= s * m; // along the picture's up (0, s, c), downwards by m
    ez -= c * m;
    if (Math.abs(err) < 0.05) break;
  }
  return { pitch: FRONT_PITCH, ey, ez };
}

/** Smooth in and out, 0..1. */
export function ease(t) {
  const x = t <= 0 ? 0 : t >= 1 ? 1 : t;
  return x * x * (3 - 2 * x);
}

/** The camera part way (t 0..1) from the play camera to the front's pose. */
export function glideCamera(cam, pose, t, out) {
  const e = ease(t);
  return poseCamera(cam, cam.pitch + (pose.pitch - cam.pitch) * e, cam.ey + (pose.ey - cam.ey) * e, cam.ez + (pose.ez - cam.ez) * e, out);
}

// ---------------------------------------------------------------------------------------------
// The textures. Wear is painted as masks the shader colours (so the red and the blue machine share
// them): R = paint left (1 whole enamel, down to 0 where it is chipped to the metal), G = grime and
// rubber marks, B = pale marks (scratches, scuffs, the sticker's paper).

const WEAR_W = 1024;
const WEAR_H = 1280;

/** The face's wear masks. uv: u = (x - x0) / width, v = (z1 - z) / height (v down). */
export function paintFrontWear(seed = 71) {
  const R = rng(seed);
  const w = WEAR_W;
  const h = WEAR_H;
  const X = (x) => ((x - FRONT.x0) / (FRONT.x1 - FRONT.x0)) * w;
  const Y = (z) => ((FRONT.z1 - z) / (FRONT.z1 - FRONT.z0)) * h;
  const pxm = w / (FRONT.x1 - FRONT.x0);
  const mk = (fill) => {
    const cv = canvas2d(w, h);
    const c = cv.getContext('2d');
    c.fillStyle = fill;
    c.fillRect(0, 0, w, h);
    return { cv, c };
  };
  const paint = mk('#fff');
  const grime = mk('#000');
  const marks = mk('#000');

  // A chip: an irregular flake, its edge a little lighter (primer ring) than its core (bare metal).
  const chip = (cx, cy, r) => {
    const c = paint.c;
    const n = 7 + ((R() * 6) | 0);
    const pts = [];
    const stretch = 0.5 + R() * 1.2;
    const rot = R() * Math.PI;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const rr = r * (0.55 + R() * 0.6);
      const px = Math.cos(a) * rr * stretch;
      const py = Math.sin(a) * rr;
      pts.push([cx + px * Math.cos(rot) - py * Math.sin(rot), cy + px * Math.sin(rot) + py * Math.cos(rot)]);
    }
    const path = (scale) => {
      c.beginPath();
      pts.forEach(([x, y], i) => {
        const qx = cx + (x - cx) * scale;
        const qy = cy + (y - cy) * scale;
        if (i) c.lineTo(qx, qy);
        else c.moveTo(qx, qy);
      });
      c.closePath();
    };
    c.fillStyle = `rgb(${(95 + R() * 30) | 0},0,0)`; // the dark primer showing round the edge
    path(1.0);
    c.fill();
    // the bigger and the unluckier ones go down to the metal
    if (r > 3 && R() < 0.45) {
      c.fillStyle = `rgb(${(R() * 25) | 0},0,0)`;
      path(0.55);
      c.fill();
    }
    // a dark lip of lifted paint and grime round it
    grime.c.strokeStyle = `rgba(255,255,255,${0.2 + R() * 0.25})`;
    grime.c.lineWidth = 1.2;
    grime.c.beginPath();
    pts.forEach(([x, y], i) => (i ? grime.c.lineTo(x, y) : grime.c.moveTo(x, y)));
    grime.c.closePath();
    grime.c.stroke();
  };
  // Chips scattered in a rectangle of the face (metres), n of them, size in mm.
  const chips = (x0, x1, z0, z1, n, mm0, mm1) => {
    for (let i = 0; i < n; i++) {
      const x = x0 + (x1 - x0) * R();
      const z = z0 + (z1 - z0) * R();
      chip(X(x), Y(z), ((mm0 + (mm1 - mm0) * R() * R()) / 1000) * pxm);
    }
  };
  const blob = (c, x, y, rx, ry, rgba) => {
    const g = c.createRadialGradient(x, y, 0, x, y, Math.max(rx, ry));
    g.addColorStop(0, rgba);
    g.addColorStop(1, rgba.replace(/[\d.]+\)$/, '0)'));
    c.save();
    c.translate(x, y);
    c.scale(rx / Math.max(rx, ry), ry / Math.max(rx, ry));
    c.translate(-x, -y);
    c.fillStyle = g;
    c.beginPath();
    c.arc(x, y, Math.max(rx, ry), 0, Math.PI * 2);
    c.fill();
    c.restore();
  };

  // --- the enamel worn thin where hands go: round the buttons, the panel's lip, the coin door ---
  for (const b of [FRONT.play, FRONT.change]) {
    const cx = X((b.x0 + b.x1) / 2);
    const cy = Y((b.z0 + b.z1) / 2);
    blob(paint.c, cx, cy + 0.03 * pxm, 0.17 * pxm, 0.12 * pxm, 'rgba(150,150,150,0.55)');
  }
  blob(paint.c, X(0), Y(FRONT.panel.z0), 0.34 * pxm, 0.05 * pxm, 'rgba(160,160,160,0.5)'); // where people lean
  blob(paint.c, X(-0.19), Y(-0.6), 0.16 * pxm, 0.12 * pxm, 'rgba(170,170,170,0.4)'); // by the coin mechs

  // --- the edges rubbed thin, then worn through in places (a ragged band, not dots) ---
  const rub = (x0, x1, z0, z1, n, a) => {
    for (let i = 0; i < n; i++) {
      const x = x0 + (x1 - x0) * R();
      const z = z0 + (z1 - z0) * R();
      blob(paint.c, X(x), Y(z), (0.006 + R() * 0.02) * pxm, (0.01 + R() * 0.04) * pxm, `rgba(${(60 + R() * 70) | 0},0,0,${a * (0.4 + R() * 0.6)})`);
    }
  };
  rub(FRONT.x0, FRONT.x0 + 0.014, FRONT.z0, FRONT.z1, 120, 0.7);
  rub(FRONT.x1 - 0.014, FRONT.x1, FRONT.z0, FRONT.z1, 120, 0.7);
  rub(FRONT.panel.x0, FRONT.panel.x1, FRONT.panel.z0 - 0.004, FRONT.panel.z0 + 0.008, 90, 0.6); // the panel's lip, where bellies lean
  rub(FRONT.panel.x0, FRONT.panel.x0 + 0.01, FRONT.panel.z0, FRONT.panel.z1, 30, 0.5);
  rub(FRONT.panel.x1 - 0.01, FRONT.panel.x1, FRONT.panel.z0, FRONT.panel.z1, 30, 0.5);
  // kick height: broad dull abrasion from shoes and mops, heaviest just above the plate
  for (let i = 0; i < 160; i++) {
    const x = FRONT.x0 + R() * (FRONT.x1 - FRONT.x0);
    const z = FRONT.kick.z1 + Math.pow(R(), 1.8) * 0.3;
    blob(paint.c, X(x), Y(z), (0.02 + R() * 0.06) * pxm, (0.008 + R() * 0.025) * pxm, `rgba(${(120 + R() * 60) | 0},0,0,${0.12 + R() * 0.2})`);
  }
  // --- chips: worst at shoe height and at the edges, a few everywhere ---
  chips(FRONT.x0, FRONT.x0 + 0.02, FRONT.z0, FRONT.z1, 34, 2, 12); // the left edge
  chips(FRONT.x1 - 0.02, FRONT.x1, FRONT.z0, FRONT.z1, 34, 2, 12); // the right edge
  chips(FRONT.x0, FRONT.x1, FRONT.kick.z1, FRONT.kick.z1 + 0.12, 60, 2, 18); // kick height
  chips(FRONT.x0, FRONT.x1, FRONT.kick.z1 + 0.12, -0.55, 22, 1.5, 9);
  chips(FRONT.panel.x0, FRONT.panel.x1, FRONT.panel.z0 - 0.004, FRONT.panel.z0 + 0.01, 26, 1.5, 8); // the panel's lip
  chips(FRONT.x0, FRONT.x1, -0.5, FRONT.z1, 8, 1, 4); // a few up top
  // the corners knocked by carts and mops
  for (const [x, z] of [[FRONT.x0 + 0.012, FRONT.kick.z1 + 0.02], [FRONT.x1 - 0.012, FRONT.kick.z1 + 0.025], [FRONT.panel.x0 + 0.01, FRONT.panel.z0 + 0.01], [FRONT.panel.x1 - 0.01, FRONT.panel.z0 + 0.01]]) {
    for (let i = 0; i < 6; i++) chip(X(x + (R() - 0.5) * 0.03), Y(z + (R() - 0.5) * 0.03), (0.004 + R() * 0.01) * pxm);
  }

  // --- shoe scuffs: black rubber arcs low down ---
  const gc = grime.c;
  for (let i = 0; i < 90; i++) {
    const x = X(FRONT.x0 + 0.03 + R() * (FRONT.x1 - FRONT.x0 - 0.06));
    const y = Y(FRONT.kick.z1 + 0.01 + R() * R() * 0.22);
    const len = (0.015 + R() * 0.07) * pxm;
    const a = (R() - 0.5) * 0.6;
    gc.strokeStyle = `rgba(255,255,255,${0.25 + R() * 0.5})`;
    gc.lineWidth = 1 + R() * 3.5;
    gc.lineCap = 'round';
    gc.beginPath();
    gc.moveTo(x, y);
    gc.quadraticCurveTo(x + len * 0.5, y - (R() - 0.3) * len * 0.3, x + len * Math.cos(a), y + len * Math.sin(a));
    gc.stroke();
  }
  // --- grime: the corners, the floor line, under every ledge, round the dispenser and the door ---
  const corner = (x, z, r, a) => blob(gc, X(x), Y(z), r * pxm, r * pxm, `rgba(255,255,255,${a})`);
  for (const [x, z] of [[FRONT.x0, FRONT.z0], [FRONT.x1, FRONT.z0], [FRONT.x0, FRONT.z1], [FRONT.x1, FRONT.z1]]) corner(x, z, 0.12, 0.55);
  for (const [x, z] of [[FRONT.panel.x0, FRONT.panel.z0], [FRONT.panel.x1, FRONT.panel.z0], [FRONT.panel.x0, FRONT.panel.z1], [FRONT.panel.x1, FRONT.panel.z1]]) corner(x, z, 0.05, 0.5);
  {
    const g = gc.createLinearGradient(0, Y(FRONT.kick.z1 + 0.12), 0, Y(FRONT.kick.z1));
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(255,255,255,0.45)');
    gc.fillStyle = g;
    gc.fillRect(0, Y(FRONT.kick.z1 + 0.12), w, Y(FRONT.kick.z1) - Y(FRONT.kick.z1 + 0.12));
  }
  const ledgeGrime = (r, a) => {
    // dirt collects along the bottom edge of anything proud of the face, and a little at its sides
    const g = gc.createLinearGradient(0, Y(r.z0), 0, Y(r.z0 - 0.025));
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    gc.fillStyle = g;
    gc.fillRect(X(r.x0) - 4, Y(r.z0), X(r.x1) - X(r.x0) + 8, Y(r.z0 - 0.025) - Y(r.z0));
    for (const x of [r.x0, r.x1]) blob(gc, X(x), Y(r.z0), 0.02 * pxm, 0.02 * pxm, `rgba(255,255,255,${a})`);
  };
  ledgeGrime(FRONT.panel, 0.55);
  ledgeGrime(FRONT.door, 0.5);
  ledgeGrime(FRONT.plate, 0.35);
  ledgeGrime({ x0: FRONT.display.x0 - 0.016, x1: FRONT.display.x1 + 0.016, z0: FRONT.display.z0 - 0.016 }, 0.4);
  ledgeGrime(FRONT.disp, 0.6);
  for (const b of [FRONT.play, FRONT.change]) ledgeGrime({ x0: b.x0 - 0.012, x1: b.x1 + 0.012, z0: b.z0 - 0.012 }, 0.45);
  // fingerprints and hand grease round the buttons
  for (const b of [FRONT.play, FRONT.change]) {
    for (let i = 0; i < 14; i++) {
      const x = X(b.x0 + R() * (b.x1 - b.x0));
      const y = Y(b.z0 - 0.005 - R() * 0.05);
      blob(gc, x, y, (0.006 + R() * 0.008) * pxm, (0.008 + R() * 0.01) * pxm, `rgba(255,255,255,${0.12 + R() * 0.15})`);
    }
  }
  // a mottle of dirt over everything, heavier low
  for (let i = 0; i < 260; i++) {
    const x = R() * w;
    const z = FRONT.z0 + Math.pow(R(), 1.6) * (FRONT.z1 - FRONT.z0);
    blob(gc, x, Y(z), (0.01 + R() * 0.05) * pxm, (0.008 + R() * 0.03) * pxm, `rgba(255,255,255,${0.04 + R() * 0.08})`);
  }
  // drips of something sticky under the coin door
  for (let i = 0; i < 3; i++) {
    const x = X(FRONT.door.x0 + 0.05 + R() * 0.14);
    gc.strokeStyle = 'rgba(255,255,255,0.35)';
    gc.lineWidth = 2 + R() * 2;
    gc.beginPath();
    gc.moveTo(x, Y(FRONT.door.z0));
    gc.lineTo(x + (R() - 0.5) * 4, Y(FRONT.door.z0 - 0.02 - R() * 0.05));
    gc.stroke();
  }

  // --- pale marks: scratches everywhere, many at kick height and round the coin door ---
  const mc = marks.c;
  const scratch = (x, y, len, a, alpha, lw = 1) => {
    mc.strokeStyle = `rgba(255,255,255,${alpha})`;
    mc.lineWidth = lw;
    mc.beginPath();
    mc.moveTo(x, y);
    const bend = (R() - 0.5) * 0.3;
    mc.quadraticCurveTo(x + Math.cos(a + bend) * len * 0.5, y + Math.sin(a + bend) * len * 0.5, x + Math.cos(a) * len, y + Math.sin(a) * len);
    mc.stroke();
  };
  for (let i = 0; i < 420; i++) scratch(R() * w, R() * h, (0.005 + R() * R() * 0.09) * pxm, (R() - 0.5) * 1.2 + (R() < 0.3 ? Math.PI / 2 : 0), 0.12 + R() * 0.3, 0.6 + R());
  for (let i = 0; i < 260; i++) scratch(R() * w, Y(FRONT.kick.z1 + R() * 0.3), (0.01 + R() * 0.08) * pxm, (R() - 0.5) * 0.5, 0.18 + R() * 0.35, 0.7 + R() * 1.4);
  for (let i = 0; i < 90; i++) scratch(X(FRONT.door.x0 - 0.02 + R() * 0.27), Y(FRONT.door.z1 + 0.02 - R() * 0.3), (0.005 + R() * 0.04) * pxm, R() * Math.PI * 2, 0.2 + R() * 0.3);
  // keys dragged round the coin slots
  for (let i = 0; i < 40; i++) {
    const cx = X(-0.19 + (R() - 0.5) * 0.18);
    const cy = Y(-0.6 + (R() - 0.5) * 0.08);
    mc.strokeStyle = `rgba(255,255,255,${0.15 + R() * 0.25})`;
    mc.lineWidth = 0.8;
    mc.beginPath();
    mc.arc(cx, cy, (0.01 + R() * 0.03) * pxm, R() * 6, R() * 6 + 0.5 + R());
    mc.stroke();
  }
  // the sticker that was scraped off: paper left in ragged islands, a grey ring of glue and dirt
  {
    const s = FRONT.sticker;
    const sx0 = X(s.x0), sx1 = X(s.x1), sy0 = Y(s.z1), sy1 = Y(s.z0);
    gc.strokeStyle = 'rgba(255,255,255,0.45)';
    gc.lineWidth = 5;
    gc.strokeRect(sx0, sy0, sx1 - sx0, sy1 - sy0);
    gc.fillStyle = 'rgba(255,255,255,0.16)';
    gc.fillRect(sx0, sy0, sx1 - sx0, sy1 - sy0);
    for (let i = 0; i < 55; i++) {
      const x = sx0 + R() * (sx1 - sx0);
      const y = sy0 + R() * (sy1 - sy0);
      const r = 3 + R() * 18;
      mc.fillStyle = `rgba(255,255,255,${0.45 + R() * 0.4})`;
      mc.beginPath();
      for (let k = 0; k < 7; k++) {
        const a = (k / 7) * Math.PI * 2;
        const rr = r * (0.4 + R() * 0.8);
        const px = Math.min(sx1, Math.max(sx0, x + Math.cos(a) * rr * 1.6));
        const py = Math.min(sy1, Math.max(sy0, y + Math.sin(a) * rr * 0.7));
        if (k) mc.lineTo(px, py);
        else mc.moveTo(px, py);
      }
      mc.closePath();
      mc.fill();
    }
    // the scraper's strokes through it
    for (let i = 0; i < 12; i++) scratch(sx0 + R() * (sx1 - sx0), sy0 + R() * (sy1 - sy0), (0.02 + R() * 0.05) * pxm, (R() - 0.5) * 0.4, 0.35, 1.6);
  }

  // --- merge into R G B ---
  const out = canvas2d(w, h);
  const oc = out.getContext('2d');
  const id = oc.createImageData(w, h);
  const a = paint.c.getImageData(0, 0, w, h).data;
  const b = grime.c.getImageData(0, 0, w, h).data;
  const m = marks.c.getImageData(0, 0, w, h).data;
  const d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = a[i];
    d[i + 1] = b[i];
    d[i + 2] = m[i];
    d[i + 3] = 255;
  }
  oc.putImageData(id, 0, 0);
  return out;
}

/** Brushed steel with a life behind it: grain, scratches, dull smears (grey, tiles). */
export function paintSteel(seed = 83, size = 512) {
  const R = rng(seed);
  const cv = canvas2d(size, size);
  const c = cv.getContext('2d');
  c.fillStyle = 'rgb(140,140,140)';
  c.fillRect(0, 0, size, size);
  // the grain: long faint horizontal strokes, wrapping
  for (let i = 0; i < 1400; i++) {
    const y = R() * size;
    const x = R() * size;
    const len = 30 + R() * 220;
    const v = 105 + R() * 70;
    c.strokeStyle = `rgba(${v},${v},${v},${0.08 + R() * 0.14})`;
    c.lineWidth = 0.6 + R() * 0.8;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + len, y + (R() - 0.5) * 1.5);
    c.stroke();
    if (x + len > size) {
      c.beginPath();
      c.moveTo(x - size, y);
      c.lineTo(x + len - size, y);
      c.stroke();
    }
  }
  // dull smears (hands, rags)
  for (let i = 0; i < 26; i++) {
    const x = R() * size, y = R() * size, r = 20 + R() * 60;
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(70,70,70,${0.1 + R() * 0.15})`);
    g.addColorStop(1, 'rgba(70,70,70,0)');
    c.fillStyle = g;
    c.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  // scratches: bright hairlines in every direction, a few deep dark ones
  for (let i = 0; i < 240; i++) {
    const x = R() * size, y = R() * size, len = 6 + R() * R() * 120, a = R() * Math.PI * 2;
    const bright = R() < 0.8;
    c.strokeStyle = bright ? `rgba(235,235,235,${0.25 + R() * 0.45})` : `rgba(30,30,30,${0.3 + R() * 0.3})`;
    c.lineWidth = bright ? 0.6 + R() * 0.7 : 0.8 + R();
    c.beginPath();
    c.moveTo(x, y);
    c.quadraticCurveTo(x + Math.cos(a + 0.2) * len * 0.5, y + Math.sin(a + 0.2) * len * 0.5, x + Math.cos(a) * len, y + Math.sin(a) * len);
    c.stroke();
  }
  return cv;
}

/**
 * The printed faces, three rows of w x w/2 (white on black: a mask): PLAY AGAIN, CHANGE GAME, and the
 * dispenser's TICKETS.
 */
export const LABEL_ROWS = 3;
export function paintLabels(w = 512) {
  const h = (w / 2) * LABEL_ROWS;
  const cv = canvas2d(w, h);
  const c = cv.getContext('2d');
  c.fillStyle = '#000';
  c.fillRect(0, 0, w, h);
  c.fillStyle = '#fff';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const font = (px) => `900 ${px}px 'Avenir Next Condensed', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif`;
  const row = w / 2;
  const two = (a, b, y0) => {
    const px = Math.round(w * 0.17);
    c.font = font(px);
    c.fillText(a, w / 2, y0 + row * 0.31);
    c.fillText(b, w / 2, y0 + row * 0.69);
  };
  two('PLAY', 'AGAIN', 0);
  two('CHANGE', 'GAME', row);
  c.font = font(Math.round(w * 0.15));
  c.fillText('TICKETS', w / 2, 2 * row + row * 0.62);
  // a thin printed frame round the word
  c.strokeStyle = '#fff';
  c.lineWidth = w * 0.012;
  c.strokeRect(w * 0.1, 2 * row + row * 0.38, w * 0.8, row * 0.48);
  return cv;
}

// ---------------------------------------------------------------------------------------------
// The dot display: 5 x 7 letters on a grid of amber LEDs.

// prettier-ignore
const GLYPHS = {
  A: '01110100011000111111100011000110001', B: '11110100011000111110100011000111110', C: '01110100011000010000100001000101110',
  D: '11100100101000110001100011001011100', E: '11111100001000011110100001000011111', F: '11111100001000011110100001000010000',
  G: '01110100011000010111100011000101111', H: '10001100011000111111100011000110001', I: '01110001000010000100001000010001110',
  J: '00111000100001000010000101001001100', K: '10001100101010011000101001001010001', L: '10000100001000010000100001000011111',
  M: '10001110111010110101100011000110001', N: '10001100011100110101100111000110001', O: '01110100011000110001100011000101110',
  P: '11110100011000111110100001000010000', Q: '01110100011000110001101011001001101', R: '11110100011000111110101001001010001',
  S: '01111100001000001110000010000111110', T: '11111001000010000100001000010000100', U: '10001100011000110001100011000101110',
  V: '10001100011000110001100010101000100', W: '10001100011000110101101011010101010', X: '10001100010101000100010101000110001',
  Y: '10001100011000101010001000010000100', Z: '11111000010001000100010001000011111',
  0: '01110100011001110101110011000101110', 1: '00100011000010000100001000010001110', 2: '01110100010000100010001000100011111',
  3: '11111000100010000010000011000101110', 4: '00010001100101010010111110001000010', 5: '11111100001111000001000011000101110',
  6: '00110010001000011110100011000101110', 7: '11111000010001000100010000100001000', 8: '01110100011000101110100011000101110',
  9: '01110100011000101111000010001001100',
  '!': '00100001000010000100001000000000100', '.': '00000000000000000000000000110001100', ',': '00000000000000000000011000010001000',
  '-': '00000000000000011111000000000000000', '+': '00000001000010011111001000010000000', ':': '00000011000110000000011000110000000',
  '/': '00000000010001000100010001000000000', '=': '00000000001111100000111110000000000', "'": '00100001000100000000000000000000000',
  ' ': '00000000000000000000000000000000000',
};

/** Characters the display can show. */
export const DOT_CHARS = Object.keys(GLYPHS).join('');

/** Width in dots of `text` at `scale` (6 dots a letter, one of them the gap). */
export function dotWidth(text, scale = 1) {
  return Math.max(0, String(text).length * 6 * scale - scale);
}

function dotText(bits, cols, rows, text, col, row, scale = 1) {
  const s = String(text).toUpperCase();
  for (let i = 0; i < s.length; i++) {
    const g = GLYPHS[s[i]] || GLYPHS[' '];
    for (let r = 0; r < 7; r++) {
      for (let k = 0; k < 5; k++) {
        if (g[r * 5 + k] !== '1') continue;
        for (let a = 0; a < scale; a++) {
          for (let b = 0; b < scale; b++) {
            const x = col + (i * 6 + k) * scale + b;
            const y = row + r * scale + a;
            if (x >= 0 && x < cols && y >= 0 && y < rows) bits[y * cols + x] = 1;
          }
        }
      }
    }
  }
}

/** Upper case, and only what the display can draw; cut to `n` characters. */
export function dotSafe(text, n = 99) {
  const s = String(text == null ? '' : text)
    .toUpperCase()
    .replace(/·/g, '-')
    .replace(/[^A-Z0-9!.,\-+:/=' ]/g, '');
  return s.length > n ? s.slice(0, n) : s;
}

/**
 * What the display says. `r` null: the idle message. Otherwise
 * { score, newBest, best, shots, baskets, bestStreak, swishes, banks, ticketLines: [text], ticketWord }
 * (two iPads add duo: { me, other, verdict: 'WIN' | 'LOSE' | 'DRAW', ot }, and then no best score).
 * Returns { big, side: [line, line], left: [..4], right: [..4] } (already safe for the dots).
 */
export function displayText(r) {
  const COL = 18;
  if (!r) return { big: '', side: [], left: [], right: [], idle: ['INSERT COIN'] };
  const left = [`${r.baskets} OF ${r.shots} ${r.shots === 1 ? 'SHOT' : 'SHOTS'}`, `BEST STREAK ${r.bestStreak}`];
  const extra = [];
  if (r.swishes) extra.push(`${r.swishes} ${r.swishes === 1 ? 'SWISH' : 'SWISHES'}`);
  if (r.banks) extra.push(`${r.banks} ${r.banks === 1 ? 'BANK' : 'BANKS'}`);
  left.push(...extra);
  const right = (r.ticketLines || []).slice(0, 3).map((t) => dotSafe(t, COL));
  if (r.ticketWord) right.push(dotSafe(r.ticketWord, COL));
  // Two iPads: my score big, and under POINTS the verdict with both numbers (`WIN 34-28`, `LOSE 28-34`,
  // `DRAW 30-30`, with OT added after an overtime). No best score.
  const side = r.duo
    ? ['POINTS', dotSafe(`${r.duo.verdict} ${Math.round(r.duo.me)}-${Math.round(r.duo.other)}${r.duo.ot > 0 ? ' OT' : ''}`, 18)]
    : [r.newBest ? 'NEW BEST!' : 'POINTS', r.newBest ? 'POINTS' : r.best > 0 ? `BEST ${r.best}` : ''];
  return {
    big: String(Math.max(0, Math.min(999, Math.round(r.score || 0)))),
    side,
    left: left.slice(0, 4).map((t) => dotSafe(t, COL)),
    right: right.slice(0, 4),
    idle: null,
  };
}

/** The lit dots for `t` (displayText's result) on a cols x rows grid: Uint8Array, 1 lit. */
export function displayBits(t, cols = FRONT.display.cols, rows = FRONT.display.rows) {
  const bits = new Uint8Array(cols * rows);
  if (t.idle) {
    t.idle.forEach((line, i) => {
      const s = 2;
      dotText(bits, cols, rows, line, Math.round((cols - dotWidth(line, s)) / 2), Math.round(rows / 2 - 7 + i * 16), s);
    });
    return bits;
  }
  const big = 3;
  const bx = 4;
  dotText(bits, cols, rows, t.big, bx, 3, big);
  const sx = bx + dotWidth(t.big, big) + 8;
  if (t.side[0]) dotText(bits, cols, rows, t.side[0], sx, 5);
  if (t.side[1]) dotText(bits, cols, rows, t.side[1], sx, 15);
  // a dotted rule under the score
  for (let x = 3; x < cols - 3; x += 2) bits[28 * cols + x] = 1;
  const half = Math.floor(cols / 2);
  t.left.forEach((line, i) => dotText(bits, cols, rows, line, 4, 33 + i * 9));
  t.right.forEach((line, i) => dotText(bits, cols, rows, line, half + 4, 33 + i * 9));
  // a short divider between the columns
  for (let y = 32; y < rows - 2; y += 2) bits[y * cols + half - 1] = 1;
  return bits;
}

/** Paint the display's texture: every LED a round dot, lit amber or dark. */
export function paintDisplay(cv, bits, cols = FRONT.display.cols, rows = FRONT.display.rows, pitch = 5) {
  const w = cols * pitch;
  const h = rows * pitch;
  if (cv.width !== w) cv.width = w;
  if (cv.height !== h) cv.height = h;
  const c = cv.getContext('2d');
  c.fillStyle = '#000';
  c.fillRect(0, 0, w, h);
  const r = pitch * 0.36;
  c.fillStyle = 'rgb(20,8,3)';
  c.beginPath();
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    if (bits[y * cols + x]) continue;
    const cx = x * pitch + pitch / 2, cy = y * pitch + pitch / 2;
    c.moveTo(cx + r, cy);
    c.arc(cx, cy, r, 0, Math.PI * 2);
  }
  c.fill();
  c.fillStyle = 'rgb(255,150,36)';
  c.beginPath();
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    if (!bits[y * cols + x]) continue;
    const cx = x * pitch + pitch / 2, cy = y * pitch + pitch / 2;
    c.moveTo(cx + r * 1.12, cy);
    c.arc(cx, cy, r * 1.12, 0, Math.PI * 2);
  }
  c.fill();
  return cv;
}
