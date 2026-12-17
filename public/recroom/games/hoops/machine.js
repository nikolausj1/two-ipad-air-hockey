// Hoops: the machine's meshes and painted textures. Every size comes from `machineGeometry()`
// (tuning.js) and the sim's own fixed pieces (the front rail's round top, the rim's bracket, the
// gate bar), so the ball the sim moves passes through the rim drawn here and bounces on the board
// drawn here to the millimetre. Built once; the view draws the cabinet in one call.
// See docs/rec-room/CONTRACT-hoops.md section 7.
//
// Every vertex of the cabinet carries `extra` = [material, param]:
//   0 TRAY     the tray's rubber mat            uv = (x, y) metres
//   1 RAMP     maple planks under varnish        uv = (x, metres up the slope)
//   2 PAINT    the cabinet's enamel (team colour)  uv metres
//   3 BOARD    the backboard (boardTex)          uv 0..1 across, 0..1 up
//   4 DARK     black housings and the wall round the board
//   5 STEEL    the gate bar, bolts, trim; param 1 the panels' top caps, 2 the cage's black tubes (no shadow)
//   6 RIM      orange paint over steel (glows when lit); param 1 the bracket and its plate
//   7 LED      the score and clock panel         uv = (x, z) metres on the back wall
//   8 VINYL    the padded front rail (team colour)
//   9 CARPET   the arcade floor                  uv = (x, y) metres
//  10 BULB     a marquee bulb                    param = its place round the chase, 0..1
//  11 PANEL    the back wall under the board (panelTex, tinted by the shader)  uv 0..1
//  12 MARQUEE  the backlit sign at the top (marqueeTex, tinted)   uv 0..1
//  13 ROOM     the arcade's walls, with neon     param = 1 on a neon strip
//  14 FRONT    the cabinet's front face, weathered (front.js's wear masks over the team paint)
//  15 WORN     scratched steel; param 1 the kick plate, 2 the coin door (black enamel worn to steel)
//  16 DISPLAY  the result's dot display behind glass (a texture the runner paints)  uv 0..1
//  17 BUTTON   a push button's cap: param 1 PLAY AGAIN (lit), 2 CHANGE GAME; 3 the dispenser's printed face
//
// The textures are painted team-neutral (channels are masks the shader colours), so the red and
// the blue machine share them.

import { mat4, boxGeometry, cylinderGeometry, latheGeometry, transformGeometry, mergeGeometry, rng, canvas2d } from '../../gl/kit.js';
import { NAME } from './name.js';
import { FRONT } from './front.js';
import { visualFloorZ } from './bridge.js';

export const MAT = { TRAY: 0, RAMP: 1, PAINT: 2, BOARD: 3, DARK: 4, STEEL: 5, RIM: 6, LED: 7, VINYL: 8, CARPET: 9, BULB: 10, PANEL: 11, MARQUEE: 12, ROOM: 13, FRONT: 14, WORN: 15, DISPLAY: 16, BUTTON: 17 };

// The sim's fixed pieces it does not export (games/hoops/sim.js): keep these equal to its numbers.
export const SIMFIX = {
  railR: 0.02, // RAIL_R: the front rail's rounded top (a box y -2r..0 with a bar of radius r on top)
  gateH: 0.035, // GATE_H: the gate bar's axis above the ramp, along its normal
  gateR: 0.012, // GATE_R
  bracketHW: 0.03, // BRACKET_HW: the rim bracket's half width
  bracketD: 0.03, // BRACKET_D: its depth below the rim's top
};

// The cabinet round the sim's cage (drawing only: no ball can reach any of it).
export const CAB = {
  side: 0.028, // the side panels' thickness, outside x = +-halfW
  sideH: 0.15, // how far the solid side panels rise above the tray and the ramp (netting above)
  floorZ: -0.92, // the arcade floor, below the tray
  back: 0.09, // the cabinet's depth behind the back wall
  ledH: 0.13, // the LED panel over the board
  ledHDuo: 0.2, // ...taller on the long cabinet (two iPads), so the digits are big enough to read from the other iPad
  tube: 0.012, // the cage's steel tubes
  bulbR: 0.0065,
  gap: 0.12, // between two machines standing side by side
  hooks: 12, // the net's hooks under the rim
};

const SIDE_H_BRIDGE = 0.14; // the long cabinet's walls (the front rail's height plus 4 cm): the near camera looks over them
const BRIDGE_LAMP = 0.16; // a lamp about this often along the bridge's walls

/** How far apart two machines stand side by side (centre to centre). */
export function machinePitch(geo) {
  return 2 * (geo.halfW + CAB.side) + CAB.gap;
}

/** Where the gate bar is (closed): its axis (y, z) and radius. The sim's `gate` member if given. */
export function gateBar(geo, simGate) {
  if (simGate && Number.isFinite(simGate.y)) return { y: simGate.y, z: simGate.z, r: simGate.r || SIMFIX.gateR };
  const footZ = geo.bridge ? visualFloorZ(geo, geo.gateY) : (geo.gateY - geo.trayLen) * geo.rampSlope;
  return { y: geo.gateY + geo.rampNy * SIMFIX.gateH, z: footZ + geo.rampNz * SIMFIX.gateH, r: SIMFIX.gateR };
}

/** The panel's digit layout on the back wall (metres): cells for the score, the other score, the clock. */
export function ledLayout(geo) {
  const z0 = geo.boardZ1;
  if (geo.bridge) {
    // the long cabinet (two iPads): the panel is taller and the digits much bigger; the shooter reads
    // them from the other iPad
    const h = 0.128;
    const zc = z0 + 0.016 + h / 2;
    return {
      z0,
      z1: z0 + CAB.ledHDuo,
      zc,
      h,
      score: { x: -0.325, n: 3, h, zc },
      clock: { x: 0.158, n: 2, h, zc },
      other: { x: -0.042, n: 3, h: 0.088, zc }, // the other player's score: big, on the same line, no unlit ghosts
      bigOther: true,
    };
  }
  if (geo.ledAside) {
    // One iPad, a high hoop (the camera leaves no room above the board): two small units on the wall
    // under the board, the score left and the time right, clear of the net and the usual flight of a ball.
    // Each is a dark housing standing 2 cm off the wall with the smoked glass on its face, and a printed
    // label plate under it (the panel's paint, paintSign). The cells are as before: 0.7 h across.
    const h = 0.088;
    const zc = 0.44;
    const bw = 0.205; // a unit's width
    const m = 0.013; // the housing's margin round the digits
    const lay = {
      z0,
      z1: z0, // no strip above the board: the marquee runs from the board's top edge
      zBulbTop: z0 + CAB.ledH - 0.012, // the chase's top row, where it always was
      zc,
      h,
      aside: true,
      units: [
        { name: 'SCORE', x0: -0.334, x1: -0.334 + bw, z0: zc - h / 2 - m, z1: zc + h / 2 + m },
        { name: 'TIME', x0: 0.334 - bw, x1: 0.334, z0: zc - h / 2 - m, z1: zc + h / 2 + m },
      ],
      score: { x: -0.334 + m, n: 3, h, zc },
      clock: { x: 0.334 - m - 0.7 * h * 2 - (bw - 2 * m - 0.7 * h * 2) / 2, n: 2, h, zc },
      other: { x: 5, n: 3, h: 0.04, zc }, // the other player's readout: not used on one iPad (far off the units, so it draws nothing)
    };
    if (geo.ledOther) {
      // Two iPads, style "Own hoop": the other player's score has a third unit, between the two (the same size)
      const x0 = -bw / 2;
      lay.units.push({ name: 'THEM', x0, x1: x0 + bw, z0: zc - h / 2 - m, z1: zc + h / 2 + m });
      lay.other = { x: x0 + m, n: 3, h, zc };
    }
    return lay;
  }
  const h = 0.074; // a digit's height
  const zc = z0 + 0.012 + h / 2; // low on the panel, so the shooter's picture shows it whole
  return {
    z0,
    z1: z0 + CAB.ledH,
    zc,
    h,
    // x of each cell's left edge, cell width = 0.56 h, then the small readout
    score: { x: -0.305, n: 3, h, zc },
    clock: { x: 0.142, n: 2, h, zc },
    other: { x: -0.052, n: 3, h: h * 0.48, zc: zc - h * 0.26 },
  };
}

// ---------------------------------------------------------------------------------------------
// Small builders (geometry in the machine's frame)

function setExtra(g, mat, param = 0) {
  const nv = g.position.length / 3;
  g.extra = new Float32Array(nv * 2);
  g.extraSize = 2;
  for (let v = 0; v < nv; v++) { g.extra[v * 2] = mat; g.extra[v * 2 + 1] = param; }
  return g;
}

/** A flat quad: corner p, edge vectors a and b (any lengths). Normal a x b. uv (0..ua, 0..vb). */
function quad(p, a, b, ua = 1, vb = 1) {
  const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  const pos = new Float32Array(12), nrm = new Float32Array(12), uv = new Float32Array(8);
  const c = [[0, 0], [1, 0], [0, 1], [1, 1]];
  c.forEach(([s, t], i) => {
    for (let k = 0; k < 3; k++) { pos[i * 3 + k] = p[k] + a[k] * s + b[k] * t; nrm[i * 3 + k] = n[k] / l; }
    uv[i * 2] = s * ua; uv[i * 2 + 1] = t * vb;
  });
  return { position: pos, normal: nrm, uv, index: new Uint32Array([0, 1, 2, 2, 1, 3]) };
}

function box(x0, x1, y0, y1, z0, z1) {
  return transformGeometry(boxGeometry(x1 - x0, y1 - y0, z1 - z0), mat4.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2));
}

/** A capped cylinder from point a to point b. */
function rod(a, b, r, seg = 12) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len = Math.hypot(d[0], d[1], d[2]);
  const az = [d[0] / len, d[1] / len, d[2] / len];
  const t = Math.abs(az[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  let ax = [t[1] * az[2] - t[2] * az[1], t[2] * az[0] - t[0] * az[2], t[0] * az[1] - t[1] * az[0]];
  const al = Math.hypot(ax[0], ax[1], ax[2]);
  ax = [ax[0] / al, ax[1] / al, ax[2] / al];
  const ay = [az[1] * ax[2] - az[2] * ax[1], az[2] * ax[0] - az[0] * ax[2], az[0] * ax[1] - az[1] * ax[0]];
  return transformGeometry(cylinderGeometry(r, len, seg), mat4.fromBasis(a[0], a[1], a[2], ax, ay, az));
}

/**
 * A prism: the polygon `poly` ([[y, z], ...], counter-clockwise seen from +x, star-shaped from its
 * first point) from x0 to x1. Faces: the two polygon faces (uv = (y, z)) and the sides (uv = (along, x)).
 */
function prismX(poly, x0, x1) {
  const n = poly.length;
  const pos = [], nrm = [], uv = [], idx = [];
  const face = (x, nx) => {
    const base = pos.length / 3;
    for (const [y, z] of poly) { pos.push(x, y, z); nrm.push(nx, 0, 0); uv.push(y, z); }
    for (let i = 1; i < n - 1; i++) {
      if (nx > 0) idx.push(base, base + i, base + i + 1);
      else idx.push(base, base + i + 1, base + i);
    }
  };
  face(x1, 1);
  face(x0, -1);
  let along = 0;
  for (let i = 0; i < n; i++) {
    const [y0, z0] = poly[i], [y1, z1] = poly[(i + 1) % n];
    const ey = y1 - y0, ez = z1 - z0, l = Math.hypot(ey, ez) || 1;
    // outward normal for a counter-clockwise polygon in (y, z): (ez, -ey)
    const ny = ez / l, nz = -ey / l;
    const base = pos.length / 3;
    pos.push(x0, y0, z0, x1, y0, z0, x0, y1, z1, x1, y1, z1);
    for (let k = 0; k < 4; k++) nrm.push(0, ny, nz);
    uv.push(along, x0, along, x1, along + l, x0, along + l, x1);
    along += l;
    // a and b along x and along the edge: (1,0,0) x (0,ey,ez) = (0,-ez,ey) = -normal, so flip
    idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  }
  return { position: new Float32Array(pos), normal: new Float32Array(nrm), uv: new Float32Array(uv), index: new Uint32Array(idx) };
}

/** A torus about +z: ring radius R, tube radius r. uv.x round 0..1. */
function torus(R, r, seg = 64, tseg = 12) {
  const prof = [];
  for (let i = 0; i <= tseg; i++) {
    const t = -Math.PI / 2 + (i / tseg) * Math.PI * 2;
    prof.push([R + r * Math.cos(t), r * Math.sin(t)]);
  }
  return latheGeometry(prof, seg);
}

/** A UV sphere. */
export function sphere(r, seg = 32, rings = 16) {
  const prof = [];
  for (let i = 0; i <= rings; i++) {
    const t = -Math.PI / 2 + (i / rings) * Math.PI;
    prof.push([Math.max(1e-5, r * Math.cos(t)), r * Math.sin(t)]);
  }
  return latheGeometry(prof, seg);
}

// ---------------------------------------------------------------------------------------------

/**
 * The lower front, where the result shows (CONTRACT.md 38.3): every place comes from front.js's FRONT.
 * The face and the control panel are FRONT (the wear masks); the steel is WORN; the display, the
 * buttons and the dispenser are their own pieces. `add(geometry, mat, param)` merges into the cabinet.
 */
function buildFront(add) {
  const f = FRONT;
  const y = f.y;
  const p = f.panel;
  const PY = y - p.d; // the control panel's face
  const screw = (x, yy, z, r = 0.0055) => add(rod([x, yy, z], [x, yy - 0.003, z], r, 10), MAT.STEEL, 3);
  // the face, floor to rail, and the control panel proud of it
  add(box(f.x0 - 0.0012, f.x1 + 0.0012, y - 0.0012, y + 0.004, f.z0, f.z1), MAT.FRONT); // a hair proud of the side panels' ends
  add(box(p.x0, p.x1, PY, y, p.z0, p.z1), MAT.FRONT);
  for (const [x, z] of [[p.x0 + 0.016, p.z0 + 0.016], [p.x1 - 0.016, p.z0 + 0.016], [p.x0 + 0.016, p.z1 - 0.014], [p.x1 - 0.016, p.z1 - 0.014], [0, p.z0 + 0.016]]) screw(x, PY, z);
  // the kick plate, screwed at its ends and middle
  const k = f.kick;
  add(box(f.x0 + 0.004, f.x1 - 0.004, y - k.d, y, k.z0, k.z1), MAT.WORN, 1);
  for (const x of [f.x0 + 0.03, 0, f.x1 - 0.03]) screw(x, y - k.d, (k.z0 + k.z1) / 2 + 0.01, 0.006);

  // the dot display: a black bezel framing a window of glass, screwed at the corners
  const d = f.display;
  const bz = d.bezel;
  const by = PY - 0.012; // the bezel's face
  add(box(d.x0 - bz, d.x1 + bz, by, PY, d.z1, d.z1 + bz), MAT.DARK);
  add(box(d.x0 - bz, d.x1 + bz, by, PY, d.z0 - bz, d.z0), MAT.DARK);
  add(box(d.x0 - bz, d.x0, by, PY, d.z0, d.z1), MAT.DARK);
  add(box(d.x1, d.x1 + bz, by, PY, d.z0, d.z1), MAT.DARK);
  add(quad([d.x0, PY - 0.004, d.z0], [d.x1 - d.x0, 0, 0], [0, 0, d.z1 - d.z0], 1, 1), MAT.DISPLAY);
  for (const [x, z] of [[d.x0 - bz / 2, d.z0 - bz / 2], [d.x1 + bz / 2, d.z0 - bz / 2], [d.x0 - bz / 2, d.z1 + bz / 2], [d.x1 + bz / 2, d.z1 + bz / 2]]) screw(x, by, z, 0.0045);

  // the buttons: a chrome bezel and a deep plastic cap
  for (const [b, param] of [[f.play, 1], [f.change, 2]]) {
    const r = 0.013;
    add(box(b.x0 - r, b.x1 + r, PY - 0.007, PY, b.z0 - r, b.z1 + r), MAT.STEEL);
    add(box(b.x0, b.x1, PY - b.d, PY - 0.007, b.z0, b.z1), MAT.BUTTON, param);
  }

  // the ticket dispenser: a black housing with a scratched steel face, the slot at its foot
  const t = f.disp;
  const ty = PY - t.d;
  add(box(t.x0, t.x1, ty + 0.002, PY, t.z0, t.z1), MAT.DARK);
  add(box(t.x0 + 0.008, t.x1 - 0.008, ty, ty + 0.002, t.slotZ1 + 0.012, t.z1 - 0.008), MAT.BUTTON, 3); // its printed face
  add(quad([-t.slotW / 2, ty - 0.0004, t.slotZ0], [t.slotW, 0, 0], [0, 0, t.slotZ1 - t.slotZ0], 1, 1), MAT.DARK, 1);
  add(box(-t.slotW / 2 - 0.006, t.slotW / 2 + 0.006, ty - 0.004, ty, t.slotZ1, t.slotZ1 + 0.006), MAT.STEEL); // the slot's lip
  add(box(-0.011, 0.011, ty - 0.003, ty, t.z1 - 0.032, t.z1 - 0.022), MAT.LED, 1); // the dispenser's lamp
  for (const [x, z] of [[t.x0 + 0.016, t.z1 - 0.016], [t.x1 - 0.016, t.z1 - 0.016], [t.x0 + 0.016, t.slotZ1 + 0.022], [t.x1 - 0.016, t.slotZ1 + 0.022]]) screw(x, ty, z, 0.0042);

  // the coin door: scratched steel, two coin mechs with lit slots and reject buttons, a lock, hinges
  const c = f.door;
  const cy = y - c.d;
  add(box(c.x0, c.x1, cy, y, c.z0, c.z1), MAT.WORN, 2); // black enamel over steel
  const mid = (c.x0 + c.x1) / 2;
  for (const x of [mid - 0.058, mid + 0.058]) {
    add(box(x - 0.03, x + 0.03, cy - 0.007, cy, -0.715, -0.565), MAT.STEEL);
    add(box(x - 0.0035, x + 0.0035, cy - 0.0075, cy - 0.007, -0.62, -0.588), MAT.LED, 1); // the lit coin slot
    add(rod([x, cy - 0.007, -0.672], [x, cy - 0.016, -0.672], 0.012, 16), MAT.STEEL, 1); // coin reject
    add(box(x - 0.016, x + 0.016, cy - 0.0075, cy - 0.007, -0.708, -0.697), MAT.DARK, 1); // the return cup
  }
  add(rod([mid, cy, -0.755], [mid, cy - 0.01, -0.755], 0.012, 16), MAT.STEEL); // the lock
  add(box(mid - 0.0015, mid + 0.0015, cy - 0.0102, cy - 0.01, -0.762, -0.748), MAT.DARK, 1); // its keyway
  for (const z of [c.z0 + 0.04, c.z1 - 0.04]) add(rod([c.x0 - 0.002, cy - 0.003, z - 0.022], [c.x0 - 0.002, cy - 0.003, z + 0.022], 0.005, 10), MAT.STEEL, 1);

  // the service plate on the right, screwed down, with the scraped sticker on it (painted)
  const q = f.plate;
  add(box(q.x0, q.x1, y - q.d, y, q.z0, q.z1), MAT.FRONT);
  for (const [x, z] of [[q.x0 + 0.012, q.z0 + 0.012], [q.x1 - 0.012, q.z0 + 0.012], [q.x0 + 0.012, q.z1 - 0.012], [q.x1 - 0.012, q.z1 - 0.012]]) screw(x, y - q.d, z, 0.005);
  // the face's own screws at the corners
  for (const [x, z] of [[f.x0 + 0.018, f.kick.z1 + 0.02], [f.x1 - 0.018, f.kick.z1 + 0.02], [f.x0 + 0.018, p.z0 - 0.025], [f.x1 - 0.018, p.z0 - 0.025]]) screw(x, y, z, 0.0055);
}

/**
 * The machine's meshes.
 * @param {object} geo machineGeometry()
 * @returns {{ cabinet, netting, gate, room, bulbs: Array<{x,y,z,k}>, hooks: number[][], led }}
 *   cabinet: everything solid of one machine (one draw). netting: the cage's sides and roof
 *   (drawn see-through after the rest). gate: the gate bar in its own frame (origin on its axis).
 *   room: the arcade's floor and walls (drawn once, not per machine).
 */
export function buildMachine(geo) {
  const W = geo.halfW;
  const S = CAB.side;
  const F = CAB.floorZ;
  // Two iPads: `geo` is the visual geometry (bridge.js visualGeometry) and the ramp has a long flat stretch.
  const B = geo.bridge || null;
  const yEnd = B ? B.y1 + B.len : 0; // where the bridge meets the hoop's end of the ramp
  const fz = (y) => (B ? visualFloorZ(geo, y) : y <= geo.trayLen ? 0 : (y - geo.trayLen) * geo.rampSlope);
  const sideH = B ? SIDE_H_BRIDGE : CAB.sideH;
  const top = (y) => fz(y) + sideH;
  const parts = [];
  const add = (g, mat, param = 0) => parts.push(setExtra(g, mat, param));
  const railR = SIMFIX.railR;
  const yFront = -2 * railR; // the rail's front face (the sim's rail box runs y -2r..0)
  const yBack = geo.backY;

  // --- the playfield ---
  add(quad([-W, 0, 0], [2 * W, 0, 0], [0, geo.trayLen, 0], 2 * W, geo.trayLen), MAT.TRAY);
  const rl = Math.hypot(geo.rampEndY - geo.trayLen, geo.rampTopZ);
  if (!B) {
    add(quad([-W, geo.trayLen, 0], [2 * W, 0, 0], [0, geo.rampEndY - geo.trayLen, geo.rampTopZ], 2 * W, rl), MAT.RAMP);
  } else {
    // three straight pieces; uv.y is the path length from the tray, so the wood and the gate's slot run on
    const cuts = [geo.trayLen, B.y0, yEnd, geo.rampEndY];
    let s0 = 0;
    for (let i = 0; i < 3; i++) {
      const ya = cuts[i], yb = cuts[i + 1], za = fz(ya), zb = fz(yb);
      const pl = Math.hypot(yb - ya, zb - za);
      const q = quad([-W, ya, za], [2 * W, 0, 0], [0, yb - ya, zb - za], 2 * W, pl);
      for (let k = 0; k < 4; k++) q.uv[k * 2 + 1] += s0;
      add(q, MAT.RAMP, i === 1 ? 1 : 0);
      s0 += pl;
    }
  }
  // the tray's floor runs under the rail to its front face
  add(quad([-W, yFront, 0], [2 * W, 0, 0], [0, -yFront, 0], 2 * W, -yFront), MAT.TRAY);

  // --- the front rail: the sim's box with its round top, padded vinyl; the cabinet front below ---
  add(box(-W - S, W + S, yFront, 0, -0.002, geo.railZ - railR), MAT.VINYL);
  add(rod([-W - S, -railR, geo.railZ - railR], [W + S, -railR, geo.railZ - railR], railR, 20), MAT.VINYL);
  // a chrome strip under the rail; the weathered lower front (front.js: CONTRACT.md 38.3)
  add(box(-W - S, W + S, yFront - 0.007, yFront, -0.03, -0.012), MAT.STEEL);
  buildFront(add);

  // --- the side panels: solid to sideH over the tray and the ramp, netting above ---
  const prof = [
    [yFront - 0.004, F],
    [yBack + CAB.back, F],
    [yBack + CAB.back, top(yBack) + 0.03],
    [yBack, top(yBack)],
    ...(B ? [[yEnd, top(yEnd)], [B.y0, top(B.y0)]] : []),
    [geo.trayLen, top(geo.trayLen)],
    [yFront - 0.004, top(0)],
  ];
  // star-shaped from the first point: fan from there
  add(prismX(prof, W, W + S), MAT.PAINT);
  add(prismX(prof, -W - S, -W), MAT.PAINT);
  // chrome caps along the panels' top edges
  for (const sx of [-1, 1]) {
    const xc = sx * (W + S / 2);
    add(rod([xc, yFront - 0.004, top(0) + 0.004], [xc, geo.trayLen, top(geo.trayLen) + 0.004], S / 2 + 0.002, 10), MAT.STEEL, 1);
    if (!B) {
      add(rod([xc, geo.trayLen, top(geo.trayLen) + 0.004], [xc, yBack + CAB.back, top(yBack) + 0.004 + (CAB.back * geo.rampSlope)], S / 2 + 0.002, 10), MAT.STEEL, 1);
    } else {
      const ys = [geo.trayLen, B.y0, yEnd, yBack];
      for (let i = 0; i < 3; i++) add(rod([xc, ys[i], top(ys[i]) + 0.004], [xc, ys[i + 1], top(ys[i + 1]) + 0.004], S / 2 + 0.002, 10), MAT.STEEL, 1);
      add(rod([xc, yBack, top(yBack) + 0.004], [xc, yBack + CAB.back, top(yBack) + 0.004 + (CAB.back * geo.rampSlope)], S / 2 + 0.002, 10), MAT.STEEL, 1);
    }
  }
  // the bridge: a row of lamps along each wall's cap shows its length (they chase in the hot seconds)
  if (B) {
    const n = Math.round((yEnd - B.y0) / BRIDGE_LAMP);
    for (const sx of [-1, 1]) {
      for (let i = 0; i <= n; i++) {
        const y = B.y0 + ((i + 0.5) / (n + 1)) * (yEnd - B.y0);
        const k = (y - B.y0) / (yEnd - B.y0);
        add(transformGeometry(sphere(CAB.bulbR * 1.15, 10, 6), mat4.translate(sx * (W + S / 2), y, top(y) + 0.012)), MAT.BULB, k);
      }
    }
  }

  // --- the back wall: the panel under the board, the board, the strips beside it, the LED panel, the marquee ---
  const led = ledLayout(geo);
  add(quad([-W, yBack, geo.rampTopZ], [2 * W, 0, 0], [0, 0, geo.boardZ0 - geo.rampTopZ], 1, 1), MAT.PANEL);
  add(quad([-geo.boardHalfW, yBack, geo.boardZ0], [2 * geo.boardHalfW, 0, 0], [0, 0, geo.boardZ1 - geo.boardZ0], 1, 1), MAT.BOARD);
  for (const sx of [-1, 1]) {
    const x0 = sx < 0 ? -W : geo.boardHalfW;
    add(quad([x0, yBack, geo.boardZ0], [W - geo.boardHalfW, 0, 0], [0, 0, geo.boardZ1 - geo.boardZ0], W - geo.boardHalfW, geo.boardZ1 - geo.boardZ0), MAT.DARK);
  }
  if (led.aside) {
    // the two units: a housing, its glass (uv: metres (x, z) on the wall, as the shader wants) and a lip
    const D = 0.02;
    for (const u of led.units) {
      add(box(u.x0, u.x1, yBack - D, yBack + 0.002, u.z0, u.z1), MAT.DARK);
      const q = quad([u.x0 + 0.006, yBack - D - 0.0006, u.z0 + 0.006], [u.x1 - u.x0 - 0.012, 0, 0], [0, 0, u.z1 - u.z0 - 0.012], 1, 1);
      for (let i = 0; i < 4; i++) { q.uv[i * 2] = q.position[i * 3]; q.uv[i * 2 + 1] = q.position[i * 3 + 2]; }
      add(q, MAT.LED);
    }
  } else {
    const ledQ = quad([-W, yBack, led.z0], [2 * W, 0, 0], [0, 0, led.z1 - led.z0], 1, 1);
    // the LED panel's uv: metres (x, z) on the wall
    for (let i = 0; i < 4; i++) { ledQ.uv[i * 2] = ledQ.position[i * 3]; ledQ.uv[i * 2 + 1] = ledQ.position[i * 3 + 2]; }
    add(ledQ, MAT.LED);
  }
  add(quad([-W, yBack, led.z1], [2 * W, 0, 0], [0, 0, geo.wallZ - led.z1], 1, 1), MAT.MARQUEE);
  // behind it all, the cabinet's back tower
  add(box(-W - S, W + S, yBack + 0.003, yBack + CAB.back, top(yBack) - 0.02, geo.wallZ + 0.06), MAT.PAINT);
  add(box(-W - S, W + S, yBack - 0.035, yBack + CAB.back, geo.wallZ, geo.wallZ + 0.07), MAT.PAINT); // the cap over the marquee
  add(box(-W - S, W + S, yBack - 0.04, yBack - 0.034, geo.wallZ + 0.006, geo.wallZ + 0.016), MAT.STEEL);

  // --- the marquee bulbs: a loop round the board, numbered for the chase ---
  const bulbs = [];
  const step = 0.046;
  const loop = [];
  const xb = (geo.boardHalfW + W) / 2;
  const zb0 = geo.boardZ0 - 0.022, zb1 = led.zBulbTop != null ? led.zBulbTop : led.z1 - 0.012;
  // bottom row left to right, right column up, top row right to left, left column down
  for (let x = -xb; x < xb - 1e-6; x += step) loop.push([x, zb0]);
  for (let z = zb0; z < zb1 - 1e-6; z += step) loop.push([xb, z]);
  for (let x = xb; x > -xb + 1e-6; x -= step) loop.push([x, zb1]);
  for (let z = zb1; z > zb0 + 1e-6; z -= step) loop.push([-xb, z]);
  loop.forEach(([x, z], i) => {
    // skip the bulbs that would sit on the board or the LED digits
    if (Math.abs(x) < geo.boardHalfW + 0.005 && z > geo.boardZ0 && z < (led.zBulbTop != null ? led.zBulbTop : led.z1) - 0.03) return;
    const k = i / loop.length;
    bulbs.push({ x, y: yBack, z, k });
    add(transformGeometry(sphere(CAB.bulbR, 10, 6), mat4.translate(x, yBack + CAB.bulbR * 0.35, z)), MAT.BULB, k);
    add(transformGeometry(cylinderGeometry(CAB.bulbR * 1.3, 0.003, 10), mat4.mul(mat4.translate(x, yBack - 0.001, z), mat4.rotateX(-Math.PI / 2))), MAT.STEEL);
  });

  // --- the rim, its hooks, the bracket and the plate on the board ---
  const hooks = [];
  const rimM = mat4.translate(0, geo.rimY, geo.rimZ);
  add(transformGeometry(torus(geo.rimR, geo.rimTube, 72, 12), rimM), MAT.RIM);
  for (let i = 0; i < CAB.hooks; i++) {
    const a = ((i + 0.5) / CAB.hooks) * Math.PI * 2;
    const x = Math.cos(a) * geo.rimR, y = geo.rimY + Math.sin(a) * geo.rimR;
    const z = geo.rimZ - geo.rimTube - 0.005;
    hooks.push([x, y, z]);
    const m = mat4.mul(mat4.translate(x, y, z), mat4.rotateZ(a));
    add(transformGeometry(box(-0.0025, 0.0025, -0.003, 0.003, -0.004, 0.005), m), MAT.RIM);
  }
  const bh = SIMFIX.bracketHW;
  add(box(-bh, bh, geo.rimY + geo.rimR - 0.004, yBack - 0.003, geo.rimZ - SIMFIX.bracketD, geo.rimZ + geo.rimTube), MAT.RIM, 1);
  add(box(-0.07, 0.07, yBack - 0.003, yBack, geo.rimZ - 0.085, geo.rimZ + 0.03), MAT.RIM, 1);
  for (const x of [-0.05, 0.05]) for (const z of [geo.rimZ - 0.065, geo.rimZ + 0.012]) {
    add(transformGeometry(cylinderGeometry(0.006, 0.004, 10), mat4.mul(mat4.translate(x, yBack - 0.003, z), mat4.rotateX(Math.PI / 2))), MAT.STEEL);
  }

  // --- the cage: steel tubes outside the netting ---
  const T = CAB.tube;
  const xt = W + S / 2;
  const zr = geo.wallZ + T;
  // the full cage; on the long cabinet it starts where the bridge ends (the near end has no cage or roof)
  const yC = B ? yEnd : yFront;
  for (const sx of [-1, 1]) {
    add(rod([sx * xt, yC + 0.012, top(B ? yC : 0)], [sx * xt, yC + 0.012, zr], T), MAT.STEEL, 2);
    add(rod([sx * xt, yBack + 0.02, top(yBack)], [sx * xt, yBack + 0.02, zr], T), MAT.STEEL, 2);
    add(rod([sx * xt, yC + 0.012, zr], [sx * xt, yBack + 0.02, zr], T), MAT.STEEL, 2);
    // a mid rail along each side, where the netting is laced
    add(rod([sx * xt, yC + 0.012, 0.82], [sx * xt, yBack + 0.02, 0.82], T * 0.7), MAT.STEEL, 2);
  }
  add(rod([-xt, yC + 0.012, zr], [xt, yC + 0.012, zr], T), MAT.STEEL, 2);

  const cabinet = mergeGeometry(parts);

  // --- the netting: the cage's sides and roof (see-through) ---
  const np = [];
  for (const sx of [-1, 1]) {
    const x = sx * W;
    // two quads per side, from the panel's top edge to the roof, normals facing in
    const segs = B ? [[yEnd, yBack]] : [[yFront, geo.trayLen], [geo.trayLen, yBack]];
    for (const [y0, y1] of segs) {
      const pos = new Float32Array([x, y0, top(y0), x, y1, top(y1), x, y0, geo.wallZ, x, y1, geo.wallZ]);
      const nrm = new Float32Array([-sx, 0, 0, -sx, 0, 0, -sx, 0, 0, -sx, 0, 0]);
      const uv = new Float32Array([y0, top(y0), y1, top(y1), y0, geo.wallZ, y1, geo.wallZ]);
      np.push({ position: pos, normal: nrm, uv, index: new Uint32Array([0, 1, 2, 2, 1, 3]) });
    }
  }
  {
    const yR = B ? yEnd : yFront;
    const q = quad([-W, yR, geo.wallZ], [0, yBack - yR, 0], [2 * W, 0, 0], 1, 1);
    for (let i = 0; i < 4; i++) { q.uv[i * 2] = q.position[i * 3 + 1]; q.uv[i * 2 + 1] = q.position[i * 3]; }
    np.push(q);
  }
  const netting = mergeGeometry(np);

  // --- the gate bar, in its own frame: along x on its axis, with a bracket at each end ---
  const gb = gateBar(geo, null);
  const gparts = [
    setExtra(rod([-W, 0, 0], [W, 0, 0], gb.r, 16), MAT.STEEL),
    setExtra(box(-W, -W + 0.012, -0.02, 0.02, -0.05, 0.014), MAT.DARK),
    setExtra(box(W - 0.012, W, -0.02, 0.02, -0.05, 0.014), MAT.DARK),
  ];
  const gate = mergeGeometry(gparts);

  // --- the arcade: carpet and far walls with neon ---
  const rp = [];
  const room = { x: 4.2, y0: -3.2, y1: 4.5 + (B ? B.len : 0), h: 3.2 };
  rp.push(setExtra(quad([-room.x, room.y0, F], [2 * room.x, 0, 0], [0, room.y1 - room.y0, 0], 2 * room.x, room.y1 - room.y0), MAT.CARPET));
  const wallQ = (p, a, b) => setExtra(quad(p, a, b, Math.hypot(...a), Math.hypot(...b)), MAT.ROOM);
  if (B) rp.push(setExtra(quad([-room.x, room.y1, F], [2 * room.x, 0, 0], [0, 0, room.h], 8, 3), MAT.ROOM, 3)); // the glowing back wall
  else rp.push(wallQ([-room.x, room.y1, F], [2 * room.x, 0, 0], [0, 0, room.h])); // far wall, facing -y
  rp.push(wallQ([-room.x, room.y0, F], [0, room.y1 - room.y0, 0], [0, 0, room.h])); // left wall, facing +x
  rp.push(wallQ([room.x, room.y1, F], [0, room.y0 - room.y1, 0], [0, 0, room.h])); // right wall, facing -x
  // neon strips along the walls
  if (!B) rp.push(setExtra(box(-room.x + 0.1, room.x - 0.1, room.y1 - 0.06, room.y1 - 0.02, F + 2.1, F + 2.14), MAT.ROOM, 1)); // (not on the long cabinet: it would float as a bare line)
  rp.push(setExtra(box(-room.x + 0.02, -room.x + 0.06, room.y0 + 0.3, room.y1 - 0.3, F + 2.3, F + 2.34), MAT.ROOM, 2));
  rp.push(setExtra(box(room.x - 0.06, room.x - 0.02, room.y0 + 0.3, room.y1 - 0.3, F + 2.3, F + 2.34), MAT.ROOM, 1));
  const roomG = mergeGeometry(rp);

  return { cabinet, netting, gate, room: roomG, bulbs, hooks, led };
}

// ---------------------------------------------------------------------------------------------
// Textures (2D canvas, seeded: the same on every device)

/**
 * The backboard's print: white acrylic, a thin black border, the target square over the rim, the
 * marks where balls land. RGB colour (sRGB).
 */
export function paintBoard(geo, w = 1024, look = 0) {
  if (look === 1) return paintBoardRetro(geo, w);
  if (look === 2) return paintBoardUV(geo, w);
  const bw = 2 * geo.boardHalfW, bh = geo.boardZ1 - geo.boardZ0;
  const h = Math.round((w * bh) / bw);
  const cv = canvas2d(w, h);
  const c = cv.getContext('2d');
  const R = rng(91);
  const pxm = w / bw;
  const X = (x) => (x + geo.boardHalfW) * pxm;
  const Z = (z) => (geo.boardZ1 - z) * pxm; // canvas y down from the top edge
  // the white, a little uneven
  c.fillStyle = 'rgb(236, 236, 230)';
  c.fillRect(0, 0, w, h);
  const g = c.createRadialGradient(w * 0.5, h * 0.55, 10, w * 0.5, h * 0.55, w * 0.7);
  g.addColorStop(0, 'rgba(255,255,255,0.0)');
  g.addColorStop(1, 'rgba(170,168,160,0.25)');
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  // grime near the bottom and the edges
  for (let i = 0; i < 1600; i++) {
    const x = R() * w, y = R() * h;
    const edge = Math.min(x, w - x, y, h - y) / w;
    if (R() > 0.15 + 0.85 * Math.exp(-edge * 30)) continue;
    c.fillStyle = `rgba(90, 85, 80, ${0.03 + R() * 0.06})`;
    c.fillRect(x, y, 1 + R() * 3, 1 + R() * 3);
  }
  // the border: a black band inset
  const bi = 0.012 * pxm, bt = 0.012 * pxm;
  c.strokeStyle = 'rgb(18, 18, 20)';
  c.lineWidth = bt;
  c.strokeRect(bi + bt / 2, bi + bt / 2, w - 2 * bi - bt, h - 2 * bi - bt);
  // the target square: its bottom at the rim, 24 x 18 in scaled to the mini board
  const sw = 0.25, sh = 0.18, line = 0.014;
  const sx0 = -sw / 2, sz0 = geo.rimZ + 0.004;
  c.strokeStyle = 'rgb(214, 54, 22)';
  c.lineWidth = line * pxm;
  c.strokeRect(X(sx0) + (line * pxm) / 2, Z(sz0 + sh) + (line * pxm) / 2, sw * pxm - line * pxm, sh * pxm - line * pxm);
  // ball marks: soft grey rubber smudges round the square, more above the rim
  for (let i = 0; i < 70; i++) {
    const x = (R() - 0.5) * 0.46 + (R() - 0.5) * 0.1;
    const z = geo.rimZ + 0.03 + R() * 0.28;
    const r = (0.012 + R() * 0.03) * pxm;
    const gg = c.createRadialGradient(X(x), Z(z), 0, X(x), Z(z), r);
    const a = 0.02 + R() * 0.05;
    gg.addColorStop(0, `rgba(70, 68, 66, ${a})`);
    gg.addColorStop(0.6, `rgba(90, 88, 85, ${a * 0.5})`);
    gg.addColorStop(1, 'rgba(90, 88, 85, 0)');
    c.fillStyle = gg;
    c.fillRect(X(x) - r, Z(z) - r, 2 * r, 2 * r);
  }
  // scratches
  c.lineWidth = 1;
  for (let i = 0; i < 120; i++) {
    const x = R() * w, y = R() * h, a = R() * Math.PI, l = 4 + R() * 30;
    c.strokeStyle = `rgba(120, 118, 112, ${0.08 + R() * 0.12})`;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    c.stroke();
  }
  // worn corners: the print rubbed through to the grey board
  for (const [cx, cy] of [[0, 0], [w, 0], [0, h], [w, h]]) {
    for (let i = 0; i < 60; i++) {
      const x = cx + (R() - 0.5) * 0.05 * pxm, y = cy + (R() - 0.5) * 0.05 * pxm;
      c.fillStyle = `rgba(150, 148, 140, ${0.2 + R() * 0.3})`;
      c.fillRect(x, y, 1 + R() * 4, 1 + R() * 2);
    }
  }
  return cv;
}

/**
 * Retro: a backboard from the seventies, the acrylic gone the yellow of old teeth, the black border
 * faded to brown, the target square's paint worn off where balls hit it and chipped at its corners,
 * rubber scuffs, a crack, grime in the corners and along the bottom edge.
 */
function paintBoardRetro(geo, w) {
  const bw = 2 * geo.boardHalfW, bh = geo.boardZ1 - geo.boardZ0;
  const h = Math.round((w * bh) / bw);
  const cv = canvas2d(w, h);
  const c = cv.getContext('2d');
  const R = rng(191);
  const pxm = w / bw;
  const X = (x) => (x + geo.boardHalfW) * pxm;
  const Z = (z) => (geo.boardZ1 - z) * pxm;
  // sun-yellowed: cream in the middle, going to nicotine at the edges and the bottom
  c.fillStyle = 'rgb(206, 186, 132)';
  c.fillRect(0, 0, w, h);
  const g = c.createRadialGradient(w * 0.5, h * 0.4, 10, w * 0.5, h * 0.5, w * 0.75);
  g.addColorStop(0, 'rgba(240, 226, 176, 0.5)');
  g.addColorStop(0.6, 'rgba(150, 118, 60, 0.0)');
  g.addColorStop(1, 'rgba(110, 78, 34, 0.45)');
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  const g2 = c.createLinearGradient(0, 0, 0, h);
  g2.addColorStop(0.7, 'rgba(100, 70, 30, 0)');
  g2.addColorStop(1, 'rgba(90, 60, 26, 0.32)');
  c.fillStyle = g2;
  c.fillRect(0, 0, w, h);
  // grime, thick at the edges
  for (let i = 0; i < 3000; i++) {
    const x = R() * w, y = R() * h;
    const edge = Math.min(x, w - x, y, h - y) / w;
    if (R() > 0.12 + 0.88 * Math.exp(-edge * 18)) continue;
    c.fillStyle = `rgba(70, 52, 30, ${0.04 + R() * 0.09})`;
    c.fillRect(x, y, 1 + R() * 5, 1 + R() * 4);
  }
  // the border: a brown band, faded, missing in places
  const bi = 0.012 * pxm, bt = 0.012 * pxm;
  c.strokeStyle = 'rgb(66, 44, 32)';
  c.lineWidth = bt;
  c.strokeRect(bi + bt / 2, bi + bt / 2, w - 2 * bi - bt, h - 2 * bi - bt);
  // the target square: faded orange-red, the paint thin where hands of balls have rubbed it
  const sw = 0.25, sh = 0.18, line = 0.015;
  const sx0 = -sw / 2, sz0 = geo.rimZ + 0.004;
  c.strokeStyle = 'rgb(176, 72, 40)';
  c.lineWidth = line * pxm;
  c.strokeRect(X(sx0) + (line * pxm) / 2, Z(sz0 + sh) + (line * pxm) / 2, sw * pxm - line * pxm, sh * pxm - line * pxm);
  // paint worn off the square's lines and the border: patches of the board's yellow laid back over them
  const patch = (x0, y0, x1, y1, n, k) => {
    for (let i = 0; i < n; i++) {
      const x = x0 + (x1 - x0) * R(), y = y0 + (y1 - y0) * R();
      c.fillStyle = `rgba(214, 194, 138, ${0.5 + R() * 0.5})`;
      c.beginPath();
      c.ellipse(x, y, (2 + R() * 9) * k, (1 + R() * 4) * k, R() * Math.PI, 0, Math.PI * 2);
      c.fill();
    }
  };
  patch(X(sx0) - 6, Z(sz0 + sh) - 6, X(sx0 + sw) + 6, Z(sz0) + 6, 220, 1);
  patch(0, 0, w, 40, 90, 1);
  patch(0, h - 40, w, h, 120, 1);
  patch(0, 0, 40, h, 60, 1);
  patch(w - 40, 0, w, h, 60, 1);
  // the square's bottom line is the worst: balls land there
  patch(X(sx0), Z(sz0) - 8, X(sx0 + sw), Z(sz0) + 6, 120, 1.4);
  // rubber scuffs: more of them, darker, in streaks where balls rub the board on the way in
  for (let i = 0; i < 160; i++) {
    const x = (R() - 0.5) * 0.5 + (R() - 0.5) * 0.1;
    const z = geo.rimZ + 0.02 + R() * 0.3;
    const r = (0.01 + R() * 0.035) * pxm;
    const gg = c.createRadialGradient(X(x), Z(z), 0, X(x), Z(z), r);
    const a = 0.05 + R() * 0.12;
    gg.addColorStop(0, `rgba(60, 40, 22, ${a})`);
    gg.addColorStop(0.6, `rgba(80, 56, 30, ${a * 0.5})`);
    gg.addColorStop(1, 'rgba(80, 56, 30, 0)');
    c.fillStyle = gg;
    c.fillRect(X(x) - r, Z(z) - r, 2 * r, 2 * r);
  }
  // scratches, and a crack running in from the lower left
  c.lineWidth = 1;
  for (let i = 0; i < 160; i++) {
    const x = R() * w, y = R() * h, a = R() * Math.PI, l = 4 + R() * 36;
    c.strokeStyle = `rgba(110, 86, 52, ${0.1 + R() * 0.15})`;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    c.stroke();
  }
  c.strokeStyle = 'rgba(70, 48, 28, 0.55)';
  c.lineWidth = 1.6;
  c.beginPath();
  let cx = w * 0.06, cy = h * 0.86;
  c.moveTo(cx, cy);
  for (let i = 0; i < 9; i++) {
    cx += 18 + R() * 26;
    cy -= 8 + R() * 30;
    c.lineTo(cx, cy);
  }
  c.stroke();
  // screws' rust streaks at the corners
  for (const [x, y] of [[0.03, 0.04], [0.97, 0.04], [0.03, 0.96], [0.97, 0.96]]) {
    const gg = c.createLinearGradient(0, y * h, 0, y * h + 90);
    gg.addColorStop(0, 'rgba(110, 54, 22, 0.5)');
    gg.addColorStop(1, 'rgba(110, 54, 22, 0)');
    c.fillStyle = gg;
    c.fillRect(x * w - 3, y * h, 6, 90);
  }
  return cv;
}

/**
 * Blacklight: the board is black under the UV and only what is painted with fluorescent ink shows:
 * a cyan border and a second line inside it, the target square in lime, the ball marks a faint violet.
 * The shader lights it as it is (the texture is its own light).
 */
function paintBoardUV(geo, w) {
  const bw = 2 * geo.boardHalfW, bh = geo.boardZ1 - geo.boardZ0;
  const h = Math.round((w * bh) / bw);
  const cv = canvas2d(w, h);
  const c = cv.getContext('2d');
  const R = rng(291);
  const pxm = w / bw;
  const X = (x) => (x + geo.boardHalfW) * pxm;
  const Z = (z) => (geo.boardZ1 - z) * pxm;
  c.fillStyle = 'rgb(10, 5, 26)';
  c.fillRect(0, 0, w, h);
  // the acrylic itself glows a little, brighter in the middle
  const g = c.createRadialGradient(w * 0.5, h * 0.55, 10, w * 0.5, h * 0.55, w * 0.7);
  g.addColorStop(0, 'rgba(70, 30, 150, 0.30)');
  g.addColorStop(1, 'rgba(20, 8, 60, 0.0)');
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  const glowLine = (draw, color, blur, lw) => {
    c.save();
    c.shadowColor = color;
    c.shadowBlur = blur;
    c.strokeStyle = color;
    c.lineWidth = lw;
    draw();
    c.stroke();
    c.shadowBlur = 0;
    c.restore();
  };
  const bi = 0.014 * pxm;
  glowLine(() => { c.beginPath(); c.rect(bi, bi, w - 2 * bi, h - 2 * bi); }, 'rgb(90, 235, 255)', 14, 0.012 * pxm);
  const bj = 0.04 * pxm;
  glowLine(() => { c.beginPath(); c.rect(bj, bj, w - 2 * bj, h - 2 * bj); }, 'rgb(255, 70, 190)', 8, 0.005 * pxm);
  // the target square, fluorescent lime
  const sw = 0.25, sh = 0.18, line = 0.016;
  const sx0 = -sw / 2, sz0 = geo.rimZ + 0.004;
  glowLine(() => { c.beginPath(); c.rect(X(sx0) + (line * pxm) / 2, Z(sz0 + sh) + (line * pxm) / 2, sw * pxm - line * pxm, sh * pxm - line * pxm); }, 'rgb(205, 255, 60)', 16, line * pxm);
  // a lime cross in the middle of the square, to aim at
  glowLine(() => { c.beginPath(); c.moveTo(X(0) - 0.012 * pxm, Z(sz0 + sh * 0.55)); c.lineTo(X(0) + 0.012 * pxm, Z(sz0 + sh * 0.55)); c.moveTo(X(0), Z(sz0 + sh * 0.55) - 0.012 * pxm); c.lineTo(X(0), Z(sz0 + sh * 0.55) + 0.012 * pxm); }, 'rgb(205, 255, 60)', 6, 0.004 * pxm);
  // ball marks: rubber that glows a faint violet
  for (let i = 0; i < 60; i++) {
    const x = (R() - 0.5) * 0.46, z = geo.rimZ + 0.03 + R() * 0.28;
    const r = (0.012 + R() * 0.03) * pxm;
    const gg = c.createRadialGradient(X(x), Z(z), 0, X(x), Z(z), r);
    const a = 0.05 + R() * 0.1;
    gg.addColorStop(0, `rgba(150, 90, 255, ${a})`);
    gg.addColorStop(1, 'rgba(150, 90, 255, 0)');
    c.fillStyle = gg;
    c.fillRect(X(x) - r, Z(z) - r, 2 * r, 2 * r);
  }
  return cv;
}

/**
 * The back wall under the board and the marquee: masks the shader colours.
 * R: the team's paint, G: white ink, B: the team's stripe colour. Black where none.
 * @param {'panel'|'marquee'} kind
 */
export function paintSign(geo, kind, w = 1024, look = 0) {
  const W = geo.halfW;
  const led = ledLayout(geo);
  const hM = kind === 'panel' ? geo.boardZ0 - geo.rampTopZ : geo.wallZ - led.z1;
  const h = Math.round((w * hM) / (2 * W));
  const cv = canvas2d(w, h);
  const c = cv.getContext('2d');
  const R = rng(kind === 'panel' ? 23 : 29);
  c.fillStyle = '#000';
  c.fillRect(0, 0, w, h);
  const font = look === 1
    // Retro: a heavy upright slab, as a 1970s sign painter would letter it
    ? (px, weight = 900) => `${weight} ${Math.round(px * 0.92)}px 'Rockwell', 'Roboto Slab', 'Georgia', 'Times New Roman', serif`
    : (px, weight = 900) => `italic ${weight} ${px}px 'Avenir Next Condensed', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif`;
  if (kind === 'panel') {
    // team paint, with a white and a stripe-colour band slanting up across it
    c.fillStyle = 'rgb(255,0,0)';
    c.fillRect(0, 0, w, h);
    const aside = led.aside; // one iPad, the score units up on the wall: the band and the name sit lower, the labels go in
    c.save();
    c.translate(0, h * (aside ? 0.76 : 0.62));
    c.rotate(-0.06);
    c.fillStyle = 'rgb(0,0,255)';
    c.fillRect(-20, -h * 0.07, w + 40, h * (aside ? 0.045 : 0.06));
    c.fillStyle = 'rgb(0,255,0)';
    c.fillRect(-20, h * (aside ? 0.0 : 0.02), w + 40, h * 0.02);
    c.restore();
    // the name, low, under where the net hangs
    const px = Math.round(h * (aside ? 0.15 : 0.2));
    c.font = font(px);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = 'rgb(0,0,0)';
    c.fillText(NAME.toUpperCase(), w / 2 + px * 0.05, h * (aside ? 0.92 : 0.82) + px * 0.06);
    c.fillStyle = 'rgb(0,255,0)';
    c.fillText(NAME.toUpperCase(), w / 2, h * (aside ? 0.92 : 0.82));
    if (aside) {
      // a printed plate under each unit: a dark rounded tab with the word in white
      const X = (x) => ((x + W) / (2 * W)) * w;
      const Y = (z) => ((geo.boardZ0 - z) / hM) * h;
      for (const u of led.units) {
        const x0 = X(u.x0 + 0.012), x1 = X(u.x1 - 0.012), y0 = Y(u.z0 - 0.004), y1 = Y(u.z0 - 0.046);
        c.fillStyle = 'rgb(0,0,0)';
        c.beginPath();
        c.roundRect(x0, y0, x1 - x0, y1 - y0, (y1 - y0) * 0.28);
        c.fill();
        const lp = Math.round((y1 - y0) * 0.62);
        c.font = `800 ${lp}px 'Avenir Next Condensed', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif`;
        c.fillStyle = 'rgb(0,255,0)';
        c.fillText(u.name.split('').join('\u200A'), (x0 + x1) / 2, (y0 + y1) / 2 + lp * 0.04);
      }
    }
    // ball scuffs on the paint: pale rubs
    for (let i = 0; i < 400; i++) {
      const x = R() * w, y = R() * h * 0.6;
      c.fillStyle = `rgba(0, ${(60 + R() * 60) | 0}, 0, ${0.15 + R() * 0.2})`;
      c.fillRect(x, y, 1 + R() * 5, 1 + R() * 2);
    }
  } else {
    // a backlit sign: the name in white over the team colour, stars at the ends
    c.fillStyle = 'rgb(255,0,0)';
    c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgb(0,0,255)';
    c.fillRect(0, h * 0.06, w, h * 0.05);
    c.fillRect(0, h * 0.89, w, h * 0.05);
    const px = Math.round(Math.min(h * 0.5, w * 0.18)); // (the taller sign over a one-iPad board must not outgrow its width)
    c.font = font(px);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = 'rgb(0,0,0)';
    c.fillText(NAME.toUpperCase(), w / 2 + px * 0.05, h * 0.52 + px * 0.06);
    c.fillStyle = 'rgb(0,255,0)';
    c.fillText(NAME.toUpperCase(), w / 2, h * 0.52);
    const star = (x, y, r) => {
      c.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r;
        c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      }
      c.closePath();
      c.fill();
    };
    c.fillStyle = 'rgb(0,0,255)';
    star(w * 0.06, h * 0.5, h * 0.2);
    star(w * 0.94, h * 0.5, h * 0.2);
  }
  if (look === 1) {
    // chipped paint and rubbed lettering: black (the primer) knocked into the paint and the ink, thickest low down and at the edges
    for (let i = 0; i < (kind === 'panel' ? 900 : 500); i++) {
      const x = R() * w, y = R() * h;
      const edge = Math.min(x, w - x, y, h - y) / h;
      if (R() > 0.25 + 0.75 * Math.exp(-edge * 7) + (y / h) * 0.3) continue;
      c.fillStyle = `rgba(0, 0, 0, ${0.5 + R() * 0.5})`;
      c.fillRect(x, y, 1 + R() * 7, 1 + R() * 3);
    }
    c.lineWidth = 1;
    for (let i = 0; i < 90; i++) {
      const x = R() * w, y = R() * h, a = R() * Math.PI, l = 8 + R() * 50;
      c.strokeStyle = `rgba(0, 0, 0, ${0.3 + R() * 0.4})`;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      c.stroke();
    }
  }
  return cv;
}
