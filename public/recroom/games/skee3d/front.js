// Skee Ball in 3D: the lower front of the machine, where the result shows. The classic front the
// owner likes, in 3D: a yellow lip over chipped red enamel, a smoked-glass result window in amber
// neon, LEAVE and PLAY AGAIN on steel blocks either side of the ticket dispenser (PLAY AGAIN lit),
// a row of rivets, a scuffed kick plate, a coin door and a service plate, the worn carpet in front.
// Same shape as games/hoops/front.js so the runner glides to it and prints tickets as hoops/play.js
// does (CONTRACT-skee3d.md sections 6 and 8):
//
//   FRONT                   the layout in machine metres (x right, y up the lane, z up; the face
//                           looks towards -y). machine.js builds the meshes from it.
//   frontPose(world, geo)   the camera that frames the front on this screen (a full 3D camera as
//                           camera.js makes); frontCamera is the same
//   glideCamera(a, b, t, out)  eased blend (camera.js `blendCamera`) of a play camera to the front's
//   ease(t)
//   slotPoint()             where the paper leaves the dispenser: { x, y, z, w } in machine metres
//   buttonFace('play' | 'leave')  a button cap's front face: { x0, x1, z0, z1, y }
//   faceRect(cam, face, viewW, viewH)  that face as a screen rect { x, y, w, h } (for a real button)
//   displayText({ headline, sub, lines })  → what the window says (null: the name)
//   paintDisplay(canvas, text)  paints it (amber neon on smoked glass) into a canvas
//
// Every painter is seeded (the same every time) and needs a 2D canvas (canvas2d from gl/kit.js);
// nothing runs at import.

import { canvas2d, rng } from '../../gl/kit.js';
import { NAME } from '../alley/name.js';
import { blendCamera } from './camera.js';
import { FONT } from './theme.js';

// ---------------------------------------------------------------------------------------------
// Where everything is (metres, the machine's frame).

const FACE_Y = -0.05; // the cabinet's front face; the lip stands proud of it

export const FRONT = {
  y: FACE_Y,
  x0: -0.62,
  x1: 0.62,
  z0: -1.35, // the floor (CONTRACT 40: the cabinet is 1.35 m, so the paper has face to hang down before the carpet; play.js sets the tuning's floorDrop to match)
  z1: -0.055, // under the lip
  // the yellow lip along the top edge: a bullnose, proud of the face
  lip: { z0: -0.062, z1: 0.0, d: 0.032 },
  // the result window: smoked glass in a black bezel
  window: { x0: -0.5, x1: 0.5, z0: -0.285, z1: -0.115, bezel: 0.014, d: 0.006 },
  bar: { z0: -0.318, z1: -0.304 }, // the yellow strip under the window
  // the three blocks in a row: LEAVE, the ticket dispenser, PLAY AGAIN
  leave: { x0: -0.5, x1: -0.195, z0: -0.56, z1: -0.355, d: 0.012 },
  leaveCap: { x0: -0.462, x1: -0.233, z0: -0.5, z1: -0.405, d: 0.018 },
  disp: { x0: -0.15, x1: 0.15, z0: -0.585, z1: -0.355, d: 0.026, slotW: 0.12, slotZ0: -0.578, slotZ1: -0.562 },
  play: { x0: 0.195, x1: 0.5, z0: -0.56, z1: -0.355, d: 0.012 },
  playCap: { x0: 0.233, x1: 0.462, z0: -0.505, z1: -0.4, d: 0.022 },
  // the rivet row, a coin door (lower left) and a service plate (lower right), the kick plate
  rivetZ: -0.612,
  door: { x0: -0.5, x1: -0.2, z0: -0.775, z1: -0.645, d: 0.008 },
  plate: { x0: 0.18, x1: 0.5, z0: -0.765, z1: -0.65, d: 0.004 },
  sticker: { x0: 0.23, x1: 0.42, z0: -0.735, z1: -0.675 },
  kick: { z0: -1.35, z1: -1.25, d: 0.007 },
};

/** The paper's width as a share of the slot opening's drawn width: real tickets are small beside the dispenser, and the smaller the paper the more of it hangs before the floor (CONTRACT 40). */
export const PAPER_SCALE = 0.75;

/** The ticket slot: its centre (where the paper leaves) and the opening's width, machine metres. */
export function slotPoint() {
  const d = FRONT.disp;
  return { x: 0, y: FRONT.y - d.d, z: (d.slotZ0 + d.slotZ1) / 2, w: d.slotW };
}

/** The dispenser's printed face plate: { x0, x1, z0, z1 }. */
export function dispenserFace() {
  const t = FRONT.disp;
  return { x0: t.x0 + 0.012, x1: t.x1 - 0.012, z0: t.slotZ1 + 0.014, z1: t.z1 - 0.012 };
}

/** The front face of a button's cap: { x0, x1, z0, z1, y }. `which` 'play' or 'leave' (hoops' 'change' is accepted for 'leave'). */
export function buttonFace(which) {
  const play = which === 'play';
  const b = play ? FRONT.playCap : FRONT.leaveCap;
  const blk = play ? FRONT.play : FRONT.leave;
  return { x0: b.x0, x1: b.x1, z0: b.z0, z1: b.z1, y: FRONT.y - blk.d - b.d };
}

// ---------------------------------------------------------------------------------------------
// The camera on the front.

const FRONT_PITCH = (21 * Math.PI) / 180; // looking down a little, like a player standing at the machine
const LIP_AT = 0.22; // the yellow lip's top edge lands this far down the screen: the lane and the board recede above it (was 0.33: the whole front sits higher, CONTRACT 40)
const FLOOR_MAX = 0.88; // the face's foot lands no lower than this (the paper's pile lies on the carpet in front)
const FILL_W = 0.94; // the face spans this share of the picture's width
const DIST = 1.75; // the eye this far from the face

function mkCam() {
  return { kind: 'front', W: 1, L: 1, F: 1, cx: 0.5, cy: 0.5, pitch: 0, ex: 0, ey: 0, ez: 0, f: [0, 1, 0], u: [0, 0, 1], r: [1, 0, 0], tall: 0, rig: null };
}

/**
 * The camera that frames the machine's front on this screen: the face fills the picture's width (or
 * its height, on a screen that is wide and short), the floor line 14 % up from the bottom, the eye a
 * little above the lip looking down 21 degrees. A full 3D camera as camera.js makes (use `pictureMatrix`).
 * @param {{W:number, L?:number, H?:number, G?:number, tall?:number}} world from camera.js `soloWorld`
 */
export function frontPose(world, geo, out) {
  const W = world.W;
  const L = world.L != null ? world.L : 2 * world.H + (world.G || 0);
  const cam = out || mkCam();
  const c = Math.cos(FRONT_PITCH);
  const s = Math.sin(FRONT_PITCH);
  const faceW = FRONT.x1 - FRONT.x0 + 0.04;
  const zMid = -0.4;
  // px per metre at the face: the face's width fills FILL_W of the picture, but never so large that the
  // floor line would pass 62 % of the picture's height (a wide, short screen)
  // a tall, narrow screen (a phone) fills the width more: the face's red skirts at the sides run off the edge, the blocks do not
  const tallness = Math.max(0, Math.min(1, (L / W - 1.44) / 0.72));
  let pxm = ((FILL_W + 0.28 * tallness) * W) / faceW;
  const hProj = (0 - FRONT.z0) * c;
  pxm = Math.min(pxm, ((FLOOR_MAX - LIP_AT) * L) / hProj);
  const F = pxm * DIST;
  // the eye: aim at the face's middle, DIST away along the view (0, c, -s)
  const ey = FRONT.y - c * DIST;
  const ez = zMid + s * DIST;
  cam.kind = 'front';
  cam.W = W;
  cam.L = L;
  cam.F = F;
  cam.cx = W / 2;
  cam.pitch = FRONT_PITCH;
  cam.ex = 0;
  cam.ey = ey;
  cam.ez = ez;
  cam.f[0] = 0; cam.f[1] = c; cam.f[2] = -s;
  cam.u[0] = 0; cam.u[1] = s; cam.u[2] = c;
  cam.r[0] = 1; cam.r[1] = 0; cam.r[2] = 0;
  cam.tall = world.tall || 0;
  cam.rig = null;
  // the lens shift: the lip's top edge lands at LIP_AT
  const qy = FRONT.y - FRONT.lip.d - ey;
  const qz = FRONT.lip.z1 - ez;
  const d = qy * c - qz * s;
  const up = qy * s + qz * c;
  cam.cy = LIP_AT * L + (F * up) / d;
  return cam;
}
export const frontCamera = frontPose;

/** Smooth in and out, 0..1. */
export function ease(t) {
  const x = t <= 0 ? 0 : t >= 1 ? 1 : t;
  return x * x * (3 - 2 * x);
}

/** The camera part way (t 0..1) from `from` (the play camera) to `to` (the front's), eased. camera.js `blendCamera` does the work. */
export function glideCamera(from, to, t, out) {
  return blendCamera(from, to, ease(t), out);
}

/**
 * A face (a button's `buttonFace`, or any { x0, x1, z0, z1, y } on the front) as a screen rect in CSS
 * px: { x, y, w, h }. The picture is as tall as the screen and centred (camera.js `soloWorld`).
 */
export function faceRect(cam, face, viewW, viewH, out) {
  const o = out || { x: 0, y: 0, w: 0, h: 0 };
  const k = viewH / cam.L;
  const ox = (viewW - cam.W * k) / 2;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const x of [face.x0, face.x1]) {
    for (const z of [face.z0, face.z1]) {
      const qx = x - cam.ex, qy = face.y - cam.ey, qz = z - cam.ez;
      const d = qx * cam.f[0] + qy * cam.f[1] + qz * cam.f[2];
      const up = qx * cam.u[0] + qy * cam.u[1] + qz * cam.u[2];
      const rt = qx * cam.r[0] + qy * cam.r[1] + qz * cam.r[2];
      const u = cam.cx + (cam.F * rt) / d;
      const v = cam.cy - (cam.F * up) / d;
      const sx = ox + k * u;
      const sy = k * v;
      x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
    }
  }
  o.x = x0; o.y = y0; o.w = x1 - x0; o.h = y1 - y0;
  return o;
}

// ---------------------------------------------------------------------------------------------
// The textures. Wear is painted as masks the shader colours: R = paint left (1 whole enamel, down
// to 0 where it is chipped to the metal), G = grime and rubber marks, B = pale marks (scratches,
// scuffs, the sticker's paper).

const WEAR_W = 1024;
const WEAR_H = Math.round((662 * (FRONT.z1 - FRONT.z0)) / 0.745); // the face's wear masks keep their pixels per metre as the cabinet grows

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
    const c = cv.getContext('2d', { willReadFrequently: true });
    c.fillStyle = fill;
    c.fillRect(0, 0, w, h);
    return { cv, c };
  };
  const paint = mk('#fff');
  const grime = mk('#000');
  const marks = mk('#000');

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
    if (r > 2.6 && R() < 0.45) {
      c.fillStyle = `rgb(${(R() * 25) | 0},0,0)`; // the unlucky ones go down to the metal
      path(0.55);
      c.fill();
    }
    grime.c.strokeStyle = `rgba(255,255,255,${0.2 + R() * 0.25})`; // a dark lip of lifted paint round it
    grime.c.lineWidth = 1.2;
    grime.c.beginPath();
    pts.forEach(([x, y], i) => (i ? grime.c.lineTo(x, y) : grime.c.moveTo(x, y)));
    grime.c.closePath();
    grime.c.stroke();
  };
  const chips = (x0, x1, z0, z1, n, mm0, mm1) => {
    for (let i = 0; i < n; i++) chip(X(x0 + (x1 - x0) * R()), Y(z0 + (z1 - z0) * R()), ((mm0 + (mm1 - mm0) * R() * R()) / 1000) * pxm);
  };
  const blob = (c, x, y, rx, ry, rgba) => {
    const m = Math.max(rx, ry);
    const g = c.createRadialGradient(x, y, 0, x, y, m);
    g.addColorStop(0, rgba);
    g.addColorStop(1, rgba.replace(/[\d.]+\)$/, '0)'));
    c.save();
    c.translate(x, y);
    c.scale(rx / m, ry / m);
    c.translate(-x, -y);
    c.fillStyle = g;
    c.beginPath();
    c.arc(x, y, m, 0, Math.PI * 2);
    c.fill();
    c.restore();
  };

  // the enamel worn thin where hands go and bellies lean
  for (const b of [FRONT.play, FRONT.leave]) {
    blob(paint.c, X((b.x0 + b.x1) / 2), Y(b.z0) + 0.025 * pxm, 0.2 * pxm, 0.1 * pxm, 'rgba(150,150,150,0.5)');
  }
  blob(paint.c, X(0), Y(FRONT.z1 - 0.01), 0.45 * pxm, 0.045 * pxm, 'rgba(150,150,150,0.5)'); // under the lip
  blob(paint.c, X(-0.35), Y(-0.7), 0.16 * pxm, 0.1 * pxm, 'rgba(170,170,170,0.4)');
  // the edges rubbed thin
  const rub = (x0, x1, z0, z1, n, a) => {
    for (let i = 0; i < n; i++) {
      const x = x0 + (x1 - x0) * R();
      const z = z0 + (z1 - z0) * R();
      blob(paint.c, X(x), Y(z), (0.006 + R() * 0.02) * pxm, (0.01 + R() * 0.04) * pxm, `rgba(${(60 + R() * 70) | 0},0,0,${a * (0.4 + R() * 0.6)})`);
    }
  };
  rub(FRONT.x0, FRONT.x0 + 0.014, FRONT.z0, FRONT.z1, 110, 0.7);
  rub(FRONT.x1 - 0.014, FRONT.x1, FRONT.z0, FRONT.z1, 110, 0.7);
  rub(FRONT.x0, FRONT.x1, FRONT.z1 - 0.016, FRONT.z1, 160, 0.55); // under the lip
  // shoe height: broad dull abrasion from boots and mops
  for (let i = 0; i < 170; i++) {
    const x = FRONT.x0 + R() * (FRONT.x1 - FRONT.x0);
    const z = FRONT.kick.z1 + Math.pow(R(), 1.8) * 0.3;
    blob(paint.c, X(x), Y(z), (0.02 + R() * 0.06) * pxm, (0.008 + R() * 0.025) * pxm, `rgba(${(120 + R() * 60) | 0},0,0,${0.12 + R() * 0.2})`);
  }
  chips(FRONT.x0, FRONT.x0 + 0.02, FRONT.z0, FRONT.z1, 34, 2, 12);
  chips(FRONT.x1 - 0.02, FRONT.x1, FRONT.z0, FRONT.z1, 34, 2, 12);
  chips(FRONT.x0, FRONT.x1, FRONT.kick.z1, FRONT.kick.z1 + 0.12, 70, 2, 18);
  chips(FRONT.x0, FRONT.x1, FRONT.kick.z1 + 0.12, -0.55, 26, 1.5, 9);
  chips(FRONT.x0, FRONT.x1, FRONT.z1 - 0.02, FRONT.z1, 40, 1.5, 7);
  chips(FRONT.x0, FRONT.x1, -0.5, FRONT.z1, 10, 1, 4);
  for (const [x, z] of [[FRONT.x0 + 0.012, FRONT.kick.z1 + 0.02], [FRONT.x1 - 0.012, FRONT.kick.z1 + 0.025]]) {
    for (let i = 0; i < 6; i++) chip(X(x + (R() - 0.5) * 0.03), Y(z + (R() - 0.5) * 0.03), (0.004 + R() * 0.01) * pxm);
  }

  // shoe scuffs: black rubber arcs low down
  const gc = grime.c;
  for (let i = 0; i < 100; i++) {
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
  // grime: the corners, the floor line, under every ledge, round the dispenser and the door
  const corner = (x, z, r, a) => blob(gc, X(x), Y(z), r * pxm, r * pxm, `rgba(255,255,255,${a})`);
  for (const [x, z] of [[FRONT.x0, FRONT.z0], [FRONT.x1, FRONT.z0], [FRONT.x0, FRONT.z1], [FRONT.x1, FRONT.z1]]) corner(x, z, 0.12, 0.55);
  {
    const g = gc.createLinearGradient(0, Y(FRONT.kick.z1 + 0.12), 0, Y(FRONT.kick.z1));
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(255,255,255,0.45)');
    gc.fillStyle = g;
    gc.fillRect(0, Y(FRONT.kick.z1 + 0.12), w, Y(FRONT.kick.z1) - Y(FRONT.kick.z1 + 0.12));
    // soot under the lip, where the overhang keeps the light off
    const g2 = gc.createLinearGradient(0, Y(FRONT.z1), 0, Y(FRONT.z1 - 0.06));
    g2.addColorStop(0, 'rgba(255,255,255,0.55)');
    g2.addColorStop(1, 'rgba(255,255,255,0)');
    gc.fillStyle = g2;
    gc.fillRect(0, Y(FRONT.z1), w, Y(FRONT.z1 - 0.06) - Y(FRONT.z1));
  }
  const ledgeGrime = (r, a) => {
    const g = gc.createLinearGradient(0, Y(r.z0), 0, Y(r.z0 - 0.025));
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    gc.fillStyle = g;
    gc.fillRect(X(r.x0) - 4, Y(r.z0), X(r.x1) - X(r.x0) + 8, Y(r.z0 - 0.025) - Y(r.z0));
    for (const x of [r.x0, r.x1]) blob(gc, X(x), Y(r.z0), 0.02 * pxm, 0.02 * pxm, `rgba(255,255,255,${a})`);
  };
  ledgeGrime(FRONT.door, 0.5);
  ledgeGrime(FRONT.plate, 0.35);
  ledgeGrime({ x0: FRONT.window.x0 - 0.014, x1: FRONT.window.x1 + 0.014, z0: FRONT.window.z0 - 0.014 }, 0.45);
  ledgeGrime(FRONT.disp, 0.6);
  ledgeGrime(FRONT.leave, 0.5);
  ledgeGrime(FRONT.play, 0.5);
  for (let i = 0; i < 300; i++) {
    const x = R() * w;
    const z = FRONT.z0 + Math.pow(R(), 1.6) * (FRONT.z1 - FRONT.z0);
    blob(gc, x, Y(z), (0.01 + R() * 0.05) * pxm, (0.008 + R() * 0.03) * pxm, `rgba(255,255,255,${0.04 + R() * 0.08})`);
  }
  for (let i = 0; i < 3; i++) {
    const x = X(FRONT.door.x0 + 0.05 + R() * 0.2);
    gc.strokeStyle = 'rgba(255,255,255,0.35)';
    gc.lineWidth = 2 + R() * 2;
    gc.beginPath();
    gc.moveTo(x, Y(FRONT.door.z0));
    gc.lineTo(x + (R() - 0.5) * 4, Y(FRONT.door.z0 - 0.02 - R() * 0.05));
    gc.stroke();
  }

  // pale marks: scratches everywhere, many at kick height and round the coin door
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
  for (let i = 0; i < 380; i++) scratch(R() * w, R() * h, (0.005 + R() * R() * 0.09) * pxm, (R() - 0.5) * 1.2 + (R() < 0.3 ? Math.PI / 2 : 0), 0.12 + R() * 0.3, 0.6 + R());
  for (let i = 0; i < 240; i++) scratch(R() * w, Y(FRONT.kick.z1 + R() * 0.3), (0.01 + R() * 0.08) * pxm, (R() - 0.5) * 0.5, 0.18 + R() * 0.35, 0.7 + R() * 1.4);
  for (let i = 0; i < 80; i++) scratch(X(FRONT.door.x0 - 0.02 + R() * 0.34), Y(FRONT.door.z1 + 0.02 - R() * 0.2), (0.005 + R() * 0.04) * pxm, R() * Math.PI * 2, 0.2 + R() * 0.3);
  for (let i = 0; i < 40; i++) {
    mc.strokeStyle = `rgba(255,255,255,${0.15 + R() * 0.25})`;
    mc.lineWidth = 0.8;
    mc.beginPath();
    mc.arc(X(-0.35 + (R() - 0.5) * 0.2), Y(-0.71 + (R() - 0.5) * 0.06), (0.008 + R() * 0.025) * pxm, R() * 6, R() * 6 + 0.5 + R());
    mc.stroke();
  }
  {
    // the sticker that was scraped off: paper left in ragged islands, a grey ring of glue and dirt
    const s = FRONT.sticker;
    const sx0 = X(s.x0), sx1 = X(s.x1), sy0 = Y(s.z1), sy1 = Y(s.z0);
    gc.strokeStyle = 'rgba(255,255,255,0.45)';
    gc.lineWidth = 4;
    gc.strokeRect(sx0, sy0, sx1 - sx0, sy1 - sy0);
    gc.fillStyle = 'rgba(255,255,255,0.16)';
    gc.fillRect(sx0, sy0, sx1 - sx0, sy1 - sy0);
    for (let i = 0; i < 45; i++) {
      const x = sx0 + R() * (sx1 - sx0);
      const y = sy0 + R() * (sy1 - sy0);
      const r = 3 + R() * 14;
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
    for (let i = 0; i < 10; i++) scratch(sx0 + R() * (sx1 - sx0), sy0 + R() * (sy1 - sy0), (0.02 + R() * 0.05) * pxm, (R() - 0.5) * 0.4, 0.35, 1.6);
  }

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
  for (let i = 0; i < 26; i++) {
    const x = R() * size, y = R() * size, r = 20 + R() * 60;
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(70,70,70,${0.1 + R() * 0.15})`);
    g.addColorStop(1, 'rgba(70,70,70,0)');
    c.fillStyle = g;
    c.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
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

/** The printed faces, three rows of w x w/2 (white on black: a mask): PLAY AGAIN, LEAVE, and the dispenser's TICKETS. */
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
  c.font = font(Math.round(w * 0.19));
  c.fillText('PLAY', w / 2, row * 0.31);
  c.fillText('AGAIN', w / 2, row * 0.7);
  c.font = font(Math.round(w * 0.27));
  c.fillText('LEAVE', w / 2, row + row * 0.5);
  c.font = font(Math.round(w * 0.15));
  c.fillText('TICKETS', w / 2, 2 * row + row * 0.62);
  c.strokeStyle = '#fff';
  c.lineWidth = w * 0.012;
  c.strokeRect(w * 0.1, 2 * row + row * 0.38, w * 0.8, row * 0.48);
  return cv;
}

// ---------------------------------------------------------------------------------------------
// The result window.

const DISP_W = 1536;
const DISP_H = 260;

function dotSafe(t, n = 60) {
  const s = String(t == null ? '' : t).toUpperCase().replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n) : s;
}

/**
 * What the window says: { headline, sub, lines }. `headline` is the big line (default: the name),
 * `sub` a smaller line under it, `lines` up to two more small ones (ticket lines and so on). Strings
 * are upper-cased and cut to fit. null or no argument: just the name.
 */
export function displayText(t) {
  const o = t || {};
  return {
    headline: dotSafe(o.headline != null ? o.headline : NAME, 26),
    sub: dotSafe(o.sub, 48),
    lines: (o.lines || []).slice(0, 2).map((l) => dotSafe(l, 40)),
  };
}

/** Paint the window's texture: amber neon on smoked glass. Seeded dust and scratches; the text is the only thing that changes. */
export function paintDisplay(cv, text) {
  const t = text && text.headline != null ? text : displayText(text);
  const w = DISP_W, h = DISP_H;
  if (cv.width !== w) cv.width = w;
  if (cv.height !== h) cv.height = h;
  const c = cv.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = '#050403';
  c.fillRect(0, 0, w, h);
  // the unlit ghost of the neon's tubing is too fussy: just the glass's depth
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#0c0a08');
  g.addColorStop(0.5, '#050403');
  g.addColorStop(1, '#0a0806');
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  const rows = [{ s: t.headline, big: true }];
  if (t.sub) rows.push({ s: t.sub, big: false });
  for (const l of t.lines) rows.push({ s: l, big: false });
  const bigH = rows.length > 2 ? 100 : rows.length > 1 ? 118 : 138;
  const smallH = rows.length > 3 ? 36 : 44;
  const gap = 14;
  const total = bigH + (rows.length - 1) * (smallH + gap);
  let y = (h - total) / 2;
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  const font = (px, wt) => `${wt} ${px}px 'Avenir Next Condensed', 'DIN Condensed', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif`;
  rows.forEach((r, i) => {
    const px = r.big ? bigH : smallH;
    let size = px * 1.02;
    c.font = font(size, r.big ? 800 : 700);
    const spacing = r.big ? 2 : 4;
    c.letterSpacing = spacing + 'px';
    const maxW = w * 0.9;
    const mw = c.measureText(r.s).width;
    if (mw > maxW) { size *= maxW / mw; c.font = font(size, r.big ? 800 : 700); }
    const base = y + px * 0.86;
    // the glow, then the tube
    for (const [blur, a, col] of [[34, 0.55, '255,120,20'], [14, 0.7, '255,150,40']]) {
      c.shadowColor = `rgba(${col},${a})`;
      c.shadowBlur = blur;
      c.fillStyle = `rgba(${col},0.9)`;
      c.fillText(r.s, w / 2, base);
    }
    c.shadowBlur = 0;
    c.fillStyle = r.big ? '#ffd9a0' : '#ffc47a';
    c.fillText(r.s, w / 2, base);
    y += px + gap;
  });
  c.letterSpacing = '0px';
  // dust and haze on the glass, seeded: the same every time
  const R = rng(97);
  for (let i = 0; i < 110; i++) {
    const x = R() * w, yy = R() * h, len = 8 + R() * R() * 120, a = R() * Math.PI;
    c.strokeStyle = `rgba(255,236,210,${0.04 + R() * 0.1})`;
    c.lineWidth = 0.6 + R() * 0.9;
    c.beginPath();
    c.moveTo(x, yy);
    c.lineTo(x + Math.cos(a) * len, yy + Math.sin(a) * len * 0.4);
    c.stroke();
  }
  for (let i = 0; i < 26; i++) {
    const x = R() * w, yy = R() * h, r = 30 + R() * 90;
    const rg = c.createRadialGradient(x, yy, 0, x, yy, r);
    rg.addColorStop(0, 'rgba(255,200,150,0.05)');
    rg.addColorStop(1, 'rgba(255,200,150,0)');
    c.fillStyle = rg;
    c.fillRect(x - r, yy - r, 2 * r, 2 * r);
  }
  return cv;
}

export { FONT };
