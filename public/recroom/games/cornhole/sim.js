// Cornhole sim: bean bags as small soft bodies on a tilted board in a backyard. Pure: no DOM,
// runs under plain node. Deterministic: only + - * / and Math.sqrt in the step (plus Math.round
// when everything has come to rest), bags in id order and particles in index order, so two
// iPads fed the same throws from the same state stay identical to the last bit.
// See docs/rec-room/CONTRACT-cornhole.md section 4.
//
// Model. A bag is a bagN x bagN grid of equal particles (spheres of radius geo.bagR, so a flat
// bag's particles just touch and the bag is 2 bagR thick). Small-step XPBD: each step is cut
// into SUB substeps of one constraint pass each, with the multipliers reset every substep.
//   * Distance constraints: structural (rows and columns), shear (both diagonals of each cell),
//     bend (every second particle along rows and columns). Cloth hardly stretches, so lengthening
//     is stiff for structural and shear; shortening, and bend both ways, are soft (bagStiff):
//     a bag crumples, drapes over an edge and funnels into the hole, but holds a rough square.
//   * The corn: velocities are pulled toward the bag's best-fit rigid motion each substep, which
//     soaks up wobble without slowing the bag's flight or its spin.
//   * Contacts are projected after the constraints, so nothing ends a substep inside the deck or
//     the grass. Friction is position-based Coulomb (the tangential slip of a substep is cut by
//     mu times the push-out), which gives both static grip and the right sliding deceleration,
//     and soaks up a landing's sideways speed in proportion to how hard it hit.
//   * The deck is a slab with a round hole: a particle meets the closest point of the solid (top
//     face, underside, outer edges, or the hole's wall and lip). Which side it is pushed out to
//     is decided by where it was at the start of the substep, so it never tunnels; a substep
//     moves a particle at most a few millimetres, a fraction of the slab and of the particle.
//
//   * The 2x4 frame under the deck (FRAME_W x FRAME_D, flush with all four edges, as board.js
//     draws it) is solid too: a bag on the grass stops against the board instead of sliding
//     under it, and a bag that dropped through the hole stays in the box.
//
// Choices the contract left open:
//   * `moving` stays true while a bag that went in the hole is still falling under the board;
//     the 'rest' event waits for it too, so the rounding at rest never freezes it in mid-air.
//   * The breeze pushes a bag only while it is AIR (no particle of it has touched anything).
//   * getState() also carries `throwTick` (maxFlightS counts from it) and `restDone` (the
//     throw's 'rest' event has fired), so a copy carries on exactly.
//
// Bag yaw convention (shared with throw.js): the bag's rows lie along the world direction
// (c, s) in (x, y): particle k = row * n + col sits at (col - mid) * sp along (c, s) and
// (row - mid) * sp along (-s, c). A straight throw up the yard is c = 0, s = 1.

import { WORLD, FAR, isFar, yardGeometry, sanitizeTuning } from './tuning.js';

export const DT = 1 / 120; // one step, seconds
export const ST = { AIR: 1, LIVE: 2, REST: 3, HOLE: 4 };
export const N = WORLD.bagN * WORLD.bagN; // particles per bag

const SUB = 16; // substeps per step: a particle at 6 m/s moves 3 mm per substep
const H = DT / SUB;
const INV_H = 1 / H;
const REST_V = 0.03; // m/s: a bag whose particles are all slower than this ...
const REST_HOLD_S = 0.35; // ... for this long is at rest
const WAKE_V = 0.05; // m/s: a particle this fast touching a sleeping bag wakes it
const EV_GAP = 10; // steps (80 ms) between two events of one bag or one pair
const LAND_EV_V = 0.8; // m/s: a later impact harder than this is a 'land' event
const SCUFF_V = 0.3; // m/s closing speed for a 'scuff'
const GRASS_BOUNCE = 0.03; // grass hardly gives anything back
const BOUNCE_MIN_V = 0.25; // m/s: slower impacts do not bounce at all (no jitter at rest)
const RIGID_PULL = 0.03; // per substep: share of a particle's wobble taken out (about 17 ms): the corn is lossy
const SCATTER_CALM = 0.85; // at first contact, a full flat spin takes this much of the tumble away
const BOUNCE_CALM = 0.8; // a full flat spin takes this much of the restitution away
/** The board's frame: 2x4s on edge under the deck, flush with its four outer edges (as board.js draws them). */
export const FRAME_W = 0.038; // the lumber's thickness, inward from the deck's edge
export const FRAME_D = 0.089; // how far it reaches below the deck's underside, along the deck's normal
const SELF_MIN = 1.3; // particles of one bag keep at least this many radii apart (the fill)
const STRETCH_ALPHA = 1e-8; // compliance against lengthening (cloth: almost none)
const TOUCH_EPS = 0.002; // m: within this of a surface counts as touching it (results)
const FAR_X = 3;
const FAR_Y0 = -1.5;
const FAR_Y1 = 5; // in the Far view this moves down the yard with the board (farY1)

const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);

// The bag's constraint topology, the same for every bag.
const BN = WORLD.bagN;
const conA = [];
const conB = [];
const conRest = []; // in units of the particle spacing
const conKind = []; // 0 structural, 1 shear, 2 bend
(function buildConstraints() {
  const add = (a, b, rest, kind) => {
    conA.push(a);
    conB.push(b);
    conRest.push(rest);
    conKind.push(kind);
  };
  for (let i = 0; i < BN; i++) {
    for (let j = 0; j < BN; j++) {
      const k = i * BN + j;
      if (j + 1 < BN) add(k, k + 1, 1, 0);
      if (i + 1 < BN) add(k, k + BN, 1, 0);
      if (i + 1 < BN && j + 1 < BN) {
        add(k, k + BN + 1, Math.SQRT2, 1);
        add(k + 1, k + BN, Math.SQRT2, 1);
      }
      if (j + 2 < BN) add(k, k + 2, 2, 2);
      if (i + 2 < BN) add(k, k + 2 * BN, 2, 2);
    }
  }
})();
const NC = conA.length;
// Pairs of one bag that are not joined by a structural constraint: kept SELF_MIN radii apart.
const selfA = [];
const selfB = [];
for (let a = 0; a < N; a++) {
  for (let b = a + 1; b < N; b++) {
    const ia = (a / BN) | 0;
    const ib = (b / BN) | 0;
    const ja = a - ia * BN;
    const jb = b - ib * BN;
    const adj = (ia === ib && jb - ja === 1) || (ja === jb && ib - ia === 1);
    if (!adj) {
      selfA.push(a);
      selfB.push(b);
    }
  }
}
const NSELF = selfA.length;

// Flag bits in the saved state.
const F_TOUCHED = 1;
const F_AIRMAIL = 2;
const F_GROUND = 4;
const F_CONTACT = 8; // has touched something since the throw
const F_ASLEEP = 16; // a HOLE bag that has come to rest
const F_THRU = 32; // a particle went down through the hole

function makeBag(id, owner) {
  return {
    id,
    owner,
    st: ST.AIR,
    p: new Float64Array(3 * N),
    q: new Float64Array(3 * N),
    touched: false,
    airmail: false,
    ground: false,
    restS: 0,
    // Internal (not part of the contract; rebuilt from the state above).
    contact: false,
    stepped: false, // predicted in this substep (a sleeper woken mid-substep is not)
    asleep: false,
    thru: false,
    x0: new Float64Array(3 * N), // positions at the start of the substep
    vp: new Float64Array(3 * N), // velocity after the prediction, before contacts
    cn: new Float64Array(3 * N), // the substep's environment contact normal per particle
    ce: new Float64Array(N), // and its restitution (0: no environment contact this substep)
    calm: 0, // how much the flat spin calms a landing, 0..1, this substep
    lastLand: -1000,
    imp: 0, // this step's hardest impact (m/s), where, and on what
    impX: 0,
    impY: 0,
    impZ: 0,
    impOn: '',
    res: 'ground', // result last step, for 'off'
    minX: 0,
    maxX: 0,
    minY: 0,
    maxY: 0,
    minZ: 0,
    maxZ: 0,
  };
}

/**
 * @param {object} tuning see tuning.js
 * @returns {object} sim (CONTRACT-cornhole.md section 4)
 */
export function createSim(tuning) {
  let t = sanitizeTuning(tuning);
  let geo = yardGeometry(t);
  const bags = [];
  let tick = 0;
  let nextId = 1;
  let wind = 0;
  let throwTick = 0; // the tick of the last throw (maxFlightS counts from it)
  let restDone = true; // the 'rest' event of the last throw has fired
  const events = [];
  const pairLast = new Map(); // 'a:b' -> tick of the last scuff

  // Derived numbers (setTuning rebuilds them).
  let r = 0; // particle radius
  let sp = 0; // particle spacing
  let g = 0;
  let muBoard = 0;
  let muBag = 0;
  let muGrass = 0;
  let bounce = 0;
  let windK = 1; // the breeze's push per unit of `wind` (Far: less, as its throw is longer)
  let spinEffect = 0;
  let spinRef = 9;
  let slopeExtra = 0; // extra down-slope acceleration on particles on the deck
  let alphaC = 0; // compliance against shortening (structural and shear)
  let alphaB = 0; // compliance of bend
  let maxFlightS = 7;
  // The deck in its own frame: origin at the front edge's top middle, s up the slope, h along
  // the normal (h = 0 the top face, h = -T the underside), x across.
  let oy = 0;
  let oz = 0;
  let ty = 0;
  let tz = 0;
  let ny = 0;
  let nz = 0;
  let X0 = 0;
  let X1 = 0;
  let LS = 0;
  let T = 0;
  let hx = 0;
  let hs = 0;
  let R = 0;
  let R2 = 0;
  let farY1 = FAR_Y1;
  let keep = []; // the Far view's keep-out boxes (setKeepOut); none in Classic

  function applyTuning() {
    r = geo.bagR;
    sp = geo.bagSide / geo.bagN;
    g = num(t.gravity, 6.5);
    muBoard = num(t.boardFriction, 0.34);
    muBag = num(t.bagFriction, 0.55);
    muGrass = num(t.grassFriction, 1.3);
    bounce = num(t.bounce, 0.12);
    windK = 1;
    farY1 = FAR_Y1 + (geo.shift || 0);
    if (isFar(t)) {
      // Far: the longer throw comes down harder; these keep its landing like Classic's.
      g *= FAR.gravity;
      muBoard *= FAR.boardFriction;
      bounce *= FAR.bounce;
      windK = FAR.windScale;
    }
    spinEffect = num(t.spinEffect, 1);
    spinRef = num(t.spinRate, 9) > 0.5 ? num(t.spinRate, 9) : 9;
    slopeExtra = (num(t.slopePull, 1) - 1) * g * geo.tz;
    // bagStiff 0 (limp) .. 1 (stiff) spans three decades of compliance (per unit particle mass):
    // f runs 1 .. 1000 as soft runs 0 .. 1, monotone, from a polynomial rather than Math.pow so
    // that every machine gets the same bits.
    const soft = 1 - Math.min(1, Math.max(0, num(t.bagStiff, 0.75)));
    const f = 1 + soft * (6.9078 + soft * (23.858 + soft * (54.9 + soft * 913.2)));
    alphaC = 4e-6 * f; // shortening of structural and shear: the bag crumples
    alphaB = 1.5e-5 * f; // bend: the bag drapes
    maxFlightS = num(t.maxFlightS, 7);
    oy = geo.boardY0;
    oz = geo.boardZ0;
    ty = geo.ty;
    tz = geo.tz;
    ny = geo.ny;
    nz = geo.nz;
    X0 = geo.boardX0;
    X1 = geo.boardX1;
    LS = (geo.boardY1 - geo.boardY0) * geo.ty + (geo.boardZ1 - geo.boardZ0) * geo.tz;
    T = geo.boardThick;
    hx = geo.holeX;
    hs = (geo.holeY - oy) * ty + (geo.holeZ - oz) * tz;
    R = geo.holeR;
    R2 = R * R;
  }
  applyTuning();

  // ---- contact with the deck ------------------------------------------------
  // dk* hold the result of deckHit: the push-out normal (world), the depth, and the kind:
  // 1 top face, 2 lip or wall of the hole, 3 underside or outer edge.
  let dkx = 0;
  let dky = 0;
  let dkz = 0;
  let dkD = 0;
  let dkK = 0;

  /** Does a sphere at (px, py, pz), which was at (ax, ay, az), overlap the deck? Sets dk*. */
  function deckHit(px, py, pz, ax, ay, az) {
    const ry = py - oy;
    const rz = pz - oz;
    const x = px;
    const s = ry * ty + rz * tz;
    const h = ry * ny + rz * nz;
    // Quick out: well clear of the slab's box.
    if (h > r || h < -T - r || x < X0 - r || x > X1 + r || s < -r || s > LS + r) return false;
    const ex = x - hx;
    const es = s - hs;
    const d2 = ex * ex + es * es;
    const inRect = x >= X0 && x <= X1 && s >= 0 && s <= LS;
    const inHole = d2 < R2;
    if (!inRect || inHole) {
      // Outside the solid's footprint: push away from the solid's closest point.
      let cx;
      let cs;
      if (inHole) {
        const d = Math.sqrt(d2);
        if (d > 1e-12) {
          cx = hx + (ex * R) / d;
          cs = hs + (es * R) / d;
        } else {
          cx = hx + R;
          cs = hs;
        }
      } else {
        cx = x < X0 ? X0 : x > X1 ? X1 : x;
        cs = s < 0 ? 0 : s > LS ? LS : s;
      }
      const ch = h > 0 ? 0 : h < -T ? -T : h;
      const vx = x - cx;
      const vs = s - cs;
      const vh = h - ch;
      const q2 = vx * vx + vs * vs + vh * vh;
      if (q2 >= r * r) return false;
      let lx;
      let ls;
      let lh;
      let dist;
      if (q2 > 1e-16) {
        dist = Math.sqrt(q2);
        lx = vx / dist;
        ls = vs / dist;
        lh = vh / dist;
      } else {
        // On the surface exactly: away from where the solid is (inward for the hole, outward
        // for the outer edges).
        dist = 0;
        lh = 0;
        if (inHole) {
          const d = Math.sqrt(d2);
          lx = d > 1e-12 ? -ex / d : -1;
          ls = d > 1e-12 ? -es / d : 0;
        } else {
          lx = x <= X0 ? -1 : x >= X1 ? 1 : 0;
          ls = lx !== 0 ? 0 : s <= 0 ? -1 : 1;
        }
      }
      dkD = r - dist;
      dkx = lx;
      dky = ls * ty + lh * ny;
      dkz = ls * tz + lh * nz;
      dkK = inHole && lh > 0.9 ? 1 : inHole && lh > 0 ? 2 : 3;
      return true;
    }
    // Over the solid.
    if (h >= 0) {
      dkD = r - h;
      dkx = 0;
      dky = ny;
      dkz = nz;
      dkK = 1;
      return true;
    }
    if (h <= -T) {
      dkD = r - (-T - h);
      dkx = 0;
      dky = -ny;
      dkz = -nz;
      dkK = 3;
      return true;
    }
    // Inside the slab: out the way it came in.
    const ary = ay - oy;
    const arz = az - oz;
    const as = ary * ty + arz * tz;
    const ah = ary * ny + arz * nz;
    const aex = ax - hx;
    const aes = as - hs;
    const aInRect = ax >= X0 && ax <= X1 && as >= 0 && as <= LS;
    const aInHole = aex * aex + aes * aes < R2;
    if (aInHole) {
      // Through the hole's wall: back into the hole, toward its axis.
      const d = Math.sqrt(d2);
      dkD = d - R + r;
      dkx = -ex / d;
      dky = (-es / d) * ty;
      dkz = (-es / d) * tz;
      dkK = 2;
      return true;
    }
    if (aInRect || (ah > 0 || ah < -T)) {
      if (ah > -0.5 * T) {
        dkD = r - h;
        dkx = 0;
        dky = ny;
        dkz = nz;
        dkK = 1;
      } else {
        dkD = r + T + h;
        dkx = 0;
        dky = -ny;
        dkz = -nz;
        dkK = 3;
      }
      return true;
    }
    // Came in through an outer edge.
    if (ax < X0) {
      dkD = x - X0 + r;
      dkx = -1;
      dky = 0;
      dkz = 0;
    } else if (ax > X1) {
      dkD = X1 - x + r;
      dkx = 1;
      dky = 0;
      dkz = 0;
    } else if (as < 0) {
      dkD = s + r;
      dkx = 0;
      dky = -ty;
      dkz = -tz;
    } else {
      dkD = LS - s + r;
      dkx = 0;
      dky = ty;
      dkz = tz;
    }
    dkK = 3;
    return true;
  }

  /**
   * The frame under the deck: four boxes in the deck's frame. Pushes the sphere at p (index k)
   * out of each one it overlaps, deciding the side by where it was (x0), and applies friction.
   * Returns true when it touched any.
   */
  function frameHit(p, x0, k) {
    const ry = p[k + 1] - oy;
    const rz = p[k + 2] - oz;
    const h = ry * ny + rz * nz;
    // Quick out: the frame lies wholly below the deck's underside.
    if (h > -T + r || h < -T - FRAME_D - r) return false;
    const x = p[k];
    if (x < X0 - r || x > X1 + r) return false;
    const s = ry * ty + rz * tz;
    if (s < -r || s > LS + r) return false;
    let hit = false;
    for (let i = 0; i < 4; i++) {
      // front, back, left, right
      const bx0 = i < 2 ? X0 + FRAME_W : i === 2 ? X0 : X1 - FRAME_W;
      const bx1 = i < 2 ? X1 - FRAME_W : i === 2 ? X0 + FRAME_W : X1;
      const bs0 = i === 1 ? LS - FRAME_W : 0;
      const bs1 = i === 0 ? FRAME_W : LS;
      if (boxHit(p, x0, k, bx0, bx1, bs0, bs1, -T - FRAME_D, -T)) {
        const depth = dkD;
        p[k] += dkx * depth;
        p[k + 1] += dky * depth;
        p[k + 2] += dkz * depth;
        friction(p, x0, k, dkx, dky, dkz, depth, muBoard);
        hit = true;
      }
    }
    return hit;
  }

  /** A sphere against one box of the deck's frame (x, s, h limits). Sets dk* (world normal). */
  function boxHit(p, x0, k, bx0, bx1, bs0, bs1, bh0, bh1) {
    const ry = p[k + 1] - oy;
    const rz = p[k + 2] - oz;
    const x = p[k];
    const s = ry * ty + rz * tz;
    const h = ry * ny + rz * nz;
    const cx = x < bx0 ? bx0 : x > bx1 ? bx1 : x;
    const cs = s < bs0 ? bs0 : s > bs1 ? bs1 : s;
    const ch = h < bh0 ? bh0 : h > bh1 ? bh1 : h;
    const vx = x - cx;
    const vs = s - cs;
    const vh = h - ch;
    const q2 = vx * vx + vs * vs + vh * vh;
    let lx = 0;
    let ls = 0;
    let lh = 0;
    if (q2 > 1e-16) {
      if (q2 >= r * r) return false;
      const d = Math.sqrt(q2);
      lx = vx / d;
      ls = vs / d;
      lh = vh / d;
      dkD = r - d;
    } else {
      // Inside: out through the face it came in by (the one the start of the substep was beyond).
      const ary = x0[k + 1] - oy;
      const arz = x0[k + 2] - oz;
      const ax = x0[k];
      const as = ary * ty + arz * tz;
      const ah = ary * ny + arz * nz;
      if (ah < bh0) {
        lh = -1;
        dkD = h - bh0 + r;
      } else if (ax < bx0) {
        lx = -1;
        dkD = x - bx0 + r;
      } else if (ax > bx1) {
        lx = 1;
        dkD = bx1 - x + r;
      } else if (as < bs0) {
        ls = -1;
        dkD = s - bs0 + r;
      } else if (as > bs1) {
        ls = 1;
        dkD = bs1 - s + r;
      } else {
        // Started inside too (it should not): the shallowest way out.
        let best = h - bh0;
        lh = -1;
        if (x - bx0 < best) {
          best = x - bx0;
          lh = 0;
          lx = -1;
        }
        if (bx1 - x < best) {
          best = bx1 - x;
          lh = 0;
          lx = 1;
        }
        if (s - bs0 < best) {
          best = s - bs0;
          lh = 0;
          lx = 0;
          ls = -1;
        }
        if (bs1 - s < best) {
          best = bs1 - s;
          lh = 0;
          lx = 0;
          ls = 1;
        }
        dkD = best + r;
      }
    }
    dkx = lx;
    dky = ls * ty + lh * ny;
    dkz = ls * tz + lh * nz;
    return true;
  }

  /** Is the particle lying on the deck's top or the hole's lip (within TOUCH_EPS)? */
  function onDeckTop(px, py, pz) {
    const ry = py - oy;
    const rz = pz - oz;
    const s = ry * ty + rz * tz;
    const h = ry * ny + rz * nz;
    if (h < -0.5 * T || h > r + TOUCH_EPS) return false;
    if (px < X0 - r || px > X1 + r || s < -r || s > LS + r) return false;
    const ex = px - hx;
    const es = s - hs;
    const d2 = ex * ex + es * es;
    const inRect = px >= X0 && px <= X1 && s >= 0 && s <= LS;
    if (inRect && d2 >= R2) return h >= -1e-4;
    // The lip or an outer top edge: close to the solid's nearest top-edge point, and above it.
    let cx;
    let cs;
    if (d2 < R2) {
      const d = Math.sqrt(d2);
      if (d < 1e-12) return false;
      cx = hx + (ex * R) / d;
      cs = hs + (es * R) / d;
    } else {
      cx = px < X0 ? X0 : px > X1 ? X1 : px;
      cs = s < 0 ? 0 : s > LS ? LS : s;
    }
    if (h <= 0) return false;
    const vx = px - cx;
    const vs = s - cs;
    const q2 = vx * vx + vs * vs + h * h;
    const lim = r + TOUCH_EPS;
    return q2 < lim * lim && h * h > 0.15 * q2;
  }

  function deckH(px, py, pz) {
    return (py - oy) * ny + (pz - oz) * nz;
  }

  function inHoleColumn(px, py, pz) {
    const s = (py - oy) * ty + (pz - oz) * tz;
    const ex = px - hx;
    const es = s - hs;
    return ex * ex + es * es < R2;
  }

  // ---- one bag's rigid fit: centre, mean velocity, angular velocity ----------
  let rcx = 0;
  let rcy = 0;
  let rcz = 0;
  let rvx = 0;
  let rvy = 0;
  let rvz = 0;
  let rwx = 0;
  let rwy = 0;
  let rwz = 0;
  function rigidFit(b) {
    const p = b.p;
    const q = b.q;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    let vx = 0;
    let vy = 0;
    let vz = 0;
    for (let k = 0; k < 3 * N; k += 3) {
      cx += p[k];
      cy += p[k + 1];
      cz += p[k + 2];
      vx += q[k];
      vy += q[k + 1];
      vz += q[k + 2];
    }
    cx /= N;
    cy /= N;
    cz /= N;
    vx /= N;
    vy /= N;
    vz /= N;
    // Angular momentum and inertia about the centre (unit point masses: the particles carry no
    // spin of their own, so adding a sphere's own inertia here would brake every turning bag).
    let lx = 0;
    let ly = 0;
    let lz = 0;
    let ixx = 1e-12;
    let iyy = 1e-12;
    let izz = 1e-12;
    let ixy = 0;
    let ixz = 0;
    let iyz = 0;
    for (let k = 0; k < 3 * N; k += 3) {
      const ax = p[k] - cx;
      const ay = p[k + 1] - cy;
      const az = p[k + 2] - cz;
      const ux = q[k] - vx;
      const uy = q[k + 1] - vy;
      const uz = q[k + 2] - vz;
      lx += ay * uz - az * uy;
      ly += az * ux - ax * uz;
      lz += ax * uy - ay * ux;
      ixx += ay * ay + az * az;
      iyy += ax * ax + az * az;
      izz += ax * ax + ay * ay;
      ixy -= ax * ay;
      ixz -= ax * az;
      iyz -= ay * az;
    }
    // w = I^-1 L by cofactors.
    const c00 = iyy * izz - iyz * iyz;
    const c01 = ixz * iyz - ixy * izz;
    const c02 = ixy * iyz - ixz * iyy;
    const c11 = ixx * izz - ixz * ixz;
    const c12 = ixy * ixz - ixx * iyz;
    const c22 = ixx * iyy - ixy * ixy;
    const det = ixx * c00 + ixy * c01 + ixz * c02;
    const inv = det > 1e-30 ? 1 / det : 0;
    rwx = (c00 * lx + c01 * ly + c02 * lz) * inv;
    rwy = (c01 * lx + c11 * ly + c12 * lz) * inv;
    rwz = (c02 * lx + c12 * ly + c22 * lz) * inv;
    rcx = cx;
    rcy = cy;
    rcz = cz;
    rvx = vx;
    rvy = vy;
    rvz = vz;
  }

  // The bag's own normal (unit), from its two corner diagonals.
  let bnx = 0;
  let bny = 0;
  let bnz = 1;
  function bagNormal(b) {
    const p = b.p;
    const k0 = 0;
    const k1 = 3 * (N - 1);
    const k2 = 3 * (BN - 1);
    const k3 = 3 * (N - BN);
    const ax = p[k1] - p[k0];
    const ay = p[k1 + 1] - p[k0 + 1];
    const az = p[k1 + 2] - p[k0 + 2];
    const cx = p[k2] - p[k3];
    const cy = p[k2 + 1] - p[k3 + 1];
    const cz = p[k2 + 2] - p[k3 + 2];
    let x = ay * cz - az * cy;
    let y = az * cx - ax * cz;
    let z = ax * cy - ay * cx;
    const l = Math.sqrt(x * x + y * y + z * z);
    if (l > 1e-12) {
      x /= l;
      y /= l;
      z /= l;
    } else {
      x = 0;
      y = 0;
      z = 1;
    }
    bnx = x;
    bny = y;
    bnz = z;
  }

  function awake(b) {
    return b.st === ST.AIR || b.st === ST.LIVE || (b.st === ST.HOLE && !b.asleep);
  }

  function wake(b) {
    if (b.st === ST.REST) {
      b.st = ST.LIVE;
      b.restS = 0;
    } else if (b.st === ST.HOLE && b.asleep) {
      b.asleep = false;
      b.restS = 0;
    }
  }

  // ---- the substep, phase 1: wobble damping, prediction, the bag's own constraints -----
  function predictAndShape(b) {
    const p = b.p;
    const q = b.q;
    const x0 = b.x0;
    const vp = b.vp;
    // Pull toward the rigid motion (the corn soaks up the wobble), and read the flat spin.
    rigidFit(b);
    bagNormal(b);
    const wn = rwx * bnx + rwy * bny + rwz * bnz;
    const aw = wn < 0 ? -wn : wn;
    let calm = (spinEffect * aw) / spinRef;
    if (calm > 1) calm = 1;
    b.calm = calm;
    for (let k = 0; k < 3 * N; k += 3) {
      const ax = p[k] - rcx;
      const ay = p[k + 1] - rcy;
      const az = p[k + 2] - rcz;
      const ux = rvx + rwy * az - rwz * ay;
      const uy = rvy + rwz * ax - rwx * az;
      const uz = rvz + rwx * ay - rwy * ax;
      q[k] += (ux - q[k]) * RIGID_PULL;
      q[k + 1] += (uy - q[k + 1]) * RIGID_PULL;
      q[k + 2] += (uz - q[k + 2]) * RIGID_PULL;
    }
    // Gravity; the breeze on a bag in the air; the extra slope pull on particles on the deck.
    const windA = b.st === ST.AIR ? wind * windK : 0;
    for (let k = 0, i = 0; i < N; k += 3, i++) {
      let ax = windA;
      let ay = 0;
      let az = -g;
      if (slopeExtra !== 0 && b.st === ST.LIVE && onDeckTop(p[k], p[k + 1], p[k + 2])) {
        ay -= slopeExtra * ty;
        az -= slopeExtra * tz;
      }
      const vx = q[k] + ax * H;
      const vy = q[k + 1] + ay * H;
      const vz = q[k + 2] + az * H;
      vp[k] = vx;
      vp[k + 1] = vy;
      vp[k + 2] = vz;
      x0[k] = p[k];
      x0[k + 1] = p[k + 1];
      x0[k + 2] = p[k + 2];
      p[k] += vx * H;
      p[k + 1] += vy * H;
      p[k + 2] += vz * H;
      b.ce[i] = 0;
    }
    // Distance constraints, in a fixed order.
    const ac = alphaC * INV_H * INV_H;
    const ab = alphaB * INV_H * INV_H;
    const as = STRETCH_ALPHA * INV_H * INV_H;
    for (let c = 0; c < NC; c++) {
      const ia = 3 * conA[c];
      const ib = 3 * conB[c];
      const dx = p[ib] - p[ia];
      const dy = p[ib + 1] - p[ia + 1];
      const dz = p[ib + 2] - p[ia + 2];
      const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (l < 1e-12) continue;
      const rest = conRest[c] * sp;
      const C = l - rest;
      const alpha = conKind[c] === 2 ? ab : C > 0 ? as : ac;
      const k = -C / (2 + alpha) / l;
      p[ia] -= dx * k;
      p[ia + 1] -= dy * k;
      p[ia + 2] -= dz * k;
      p[ib] += dx * k;
      p[ib + 1] += dy * k;
      p[ib + 2] += dz * k;
    }
    // The fill: particles of one bag do not pass through each other.
    const m = SELF_MIN * r;
    const m2 = m * m;
    for (let c = 0; c < NSELF; c++) {
      const ia = 3 * selfA[c];
      const ib = 3 * selfB[c];
      const dx = p[ib] - p[ia];
      const dy = p[ib + 1] - p[ia + 1];
      const dz = p[ib + 2] - p[ia + 2];
      const l2 = dx * dx + dy * dy + dz * dz;
      if (l2 >= m2 || l2 < 1e-20) continue;
      const l = Math.sqrt(l2);
      const k = (0.5 * (m - l)) / l;
      p[ia] -= dx * k;
      p[ia + 1] -= dy * k;
      p[ia + 2] -= dz * k;
      p[ib] += dx * k;
      p[ib + 1] += dy * k;
      p[ib + 2] += dz * k;
    }
  }

  function bounds(b) {
    const p = b.p;
    let x0 = p[0];
    let x1 = p[0];
    let y0 = p[1];
    let y1 = p[1];
    let z0 = p[2];
    let z1 = p[2];
    for (let k = 3; k < 3 * N; k += 3) {
      const x = p[k];
      const y = p[k + 1];
      const z = p[k + 2];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
    b.minX = x0;
    b.maxX = x1;
    b.minY = y0;
    b.maxY = y1;
    b.minZ = z0;
    b.maxZ = z1;
  }

  function noteImpact(b, speed, x, y, z, on) {
    if (speed > b.imp) {
      b.imp = speed;
      b.impX = x;
      b.impY = y;
      b.impZ = z;
      b.impOn = on;
    }
  }

  // ---- phase 2: bag on bag ----------------------------------------------------
  const scuffMax = new Map(); // 'a:b' -> this step's hardest closing speed
  function bagPair(A, B) {
    const aw = A.stepped;
    const bw = B.stepped;
    if (!aw && !bw) return;
    if ((A.st === ST.HOLE) !== (B.st === ST.HOLE)) return;
    const d = 2 * r;
    if (A.minX - d > B.maxX || B.minX - d > A.maxX) return;
    if (A.minY - d > B.maxY || B.minY - d > A.maxY) return;
    if (A.minZ - d > B.maxZ || B.minZ - d > A.maxZ) return;
    const pa = A.p;
    const pb = B.p;
    const xa = A.x0;
    const xb = B.x0;
    const d2 = d * d;
    let wokeA = false;
    let wokeB = false;
    let closing = 0;
    for (let i = 0; i < 3 * N; i += 3) {
      for (let j = 0; j < 3 * N; j += 3) {
        const dx = pb[j] - pa[i];
        const dy = pb[j + 1] - pa[i + 1];
        const dz = pb[j + 2] - pa[i + 2];
        const l2 = dx * dx + dy * dy + dz * dz;
        if (l2 >= d2 || l2 < 1e-20) continue;
        const l = Math.sqrt(l2);
        const nx = dx / l;
        const ny2 = dy / l;
        const nz2 = dz / l;
        // Velocities over this substep so far (for friction, the closing speed and waking).
        const uax = aw ? (pa[i] - xa[i]) * INV_H : 0;
        const uay = aw ? (pa[i + 1] - xa[i + 1]) * INV_H : 0;
        const uaz = aw ? (pa[i + 2] - xa[i + 2]) * INV_H : 0;
        const ubx = bw ? (pb[j] - xb[j]) * INV_H : 0;
        const uby = bw ? (pb[j + 1] - xb[j + 1]) * INV_H : 0;
        const ubz = bw ? (pb[j + 2] - xb[j + 2]) * INV_H : 0;
        const rvx = uax - ubx;
        const rvy = uay - uby;
        const rvz = uaz - ubz;
        const vn = rvx * nx + rvy * ny2 + rvz * nz2; // > 0: closing
        if (vn > closing) closing = vn;
        // A sleeper is fixed unless it is hit fast enough to wake.
        let wa = aw ? 1 : 0;
        let wb = bw ? 1 : 0;
        const rs2 = rvx * rvx + rvy * rvy + rvz * rvz;
        if (!aw && rs2 > WAKE_V * WAKE_V) wokeA = true;
        if (!bw && rs2 > WAKE_V * WAKE_V) wokeB = true;
        const wsum = wa + wb;
        if (wsum === 0) continue;
        const depth = d - l;
        const ka = (depth * wa) / wsum;
        const kb = (depth * wb) / wsum;
        pa[i] -= nx * ka;
        pa[i + 1] -= ny2 * ka;
        pa[i + 2] -= nz2 * ka;
        pb[j] += nx * kb;
        pb[j + 1] += ny2 * kb;
        pb[j + 2] += nz2 * kb;
        // Friction on the relative slip of this substep.
        const sx = (wa ? pa[i] - xa[i] : 0) - (wb ? pb[j] - xb[j] : 0);
        const sy = (wa ? pa[i + 1] - xa[i + 1] : 0) - (wb ? pb[j + 1] - xb[j + 1] : 0);
        const sz = (wa ? pa[i + 2] - xa[i + 2] : 0) - (wb ? pb[j + 2] - xb[j + 2] : 0);
        const sn = sx * nx + sy * ny2 + sz * nz2;
        const tx = sx - sn * nx;
        const ty2 = sy - sn * ny2;
        const tz2 = sz - sn * nz2;
        const tl = Math.sqrt(tx * tx + ty2 * ty2 + tz2 * tz2);
        if (tl > 1e-15) {
          const lim = muBag * depth;
          const f = tl <= lim ? 1 : lim / tl;
          const fa = (f * wa) / wsum;
          const fb = (f * wb) / wsum;
          pa[i] -= tx * fa;
          pa[i + 1] -= ty2 * fa;
          pa[i + 2] -= tz2 * fa;
          pb[j] += tx * fb;
          pb[j + 1] += ty2 * fb;
          pb[j + 2] += tz2 * fb;
        }
        if (vn > 0.05) {
          if (aw) noteImpact(A, vn, pa[i], pa[i + 1], pa[i + 2], 'bag');
          if (bw) noteImpact(B, vn, pb[j], pb[j + 1], pb[j + 2], 'bag');
        }
        if (aw) A.contact = true;
        if (bw) B.contact = true;
      }
    }
    if (wokeA) wake(A);
    if (wokeB) wake(B);
    if (closing > 0) {
      const key = A.id + ':' + B.id;
      const prev = scuffMax.get(key) || 0;
      if (closing > prev) scuffMax.set(key, closing);
    }
  }

  // ---- phase 3: deck and grass; then velocities -----------------------------
  function environment(b) {
    const p = b.p;
    const x0 = b.x0;
    const cn = b.cn;
    const ce = b.ce;
    const bnc = bounce * (1 - BOUNCE_CALM * b.calm);
    let touchedTop = false;
    let thru = false;
    for (let k = 0, i = 0; i < N; k += 3, i++) {
      // The deck.
      if (deckHit(p[k], p[k + 1], p[k + 2], x0[k], x0[k + 1], x0[k + 2])) {
        const nx = dkx;
        const ny2 = dky;
        const nz2 = dkz;
        const depth = dkD;
        p[k] += nx * depth;
        p[k + 1] += ny2 * depth;
        p[k + 2] += nz2 * depth;
        friction(p, x0, k, nx, ny2, nz2, depth, muBoard);
        cn[k] = nx;
        cn[k + 1] = ny2;
        cn[k + 2] = nz2;
        ce[i] = bnc > 1e-9 ? bnc : 1e-9;
        if (dkK === 1) touchedTop = true;
        const vn = -(b.vp[k] * nx + b.vp[k + 1] * ny2 + b.vp[k + 2] * nz2);
        if (vn > 0) noteImpact(b, vn, p[k], p[k + 1], p[k + 2], 'board');
        b.contact = true;
      }
      // The frame under the deck.
      if (frameHit(p, x0, k)) {
        b.contact = true;
        const vn = -(b.vp[k] * dkx + b.vp[k + 1] * dky + b.vp[k + 2] * dkz);
        if (vn > 0) noteImpact(b, vn, p[k], p[k + 1], p[k + 2], 'board');
        if (ce[i] === 0) {
          cn[k] = dkx;
          cn[k + 1] = dky;
          cn[k + 2] = dkz;
          ce[i] = bnc > 1e-9 ? bnc : 1e-9;
        }
      }
      // The grass.
      if (p[k + 2] < r) {
        const depth = r - p[k + 2];
        p[k + 2] = r;
        friction(p, x0, k, 0, 0, 1, depth, muGrass);
        cn[k] = 0;
        cn[k + 1] = 0;
        cn[k + 2] = 1;
        ce[i] = GRASS_BOUNCE;
        const vn = -b.vp[k + 2];
        if (vn > 0) noteImpact(b, vn, p[k], p[k + 1], p[k + 2], 'grass');
        b.contact = true;
      }
      // The Far view's keep-outs: a particle in a box (grown by its radius) goes out on top when it
      // came from above, else out of the side it came in by, and the side scrubs it as the grass does.
      for (let j = 0; j < keep.length; j++) {
        const kb = keep[j];
        const ax0 = kb[0] - r, ax1 = kb[1] + r, ay0 = kb[2] - r, ay1 = kb[3] + r, az1 = kb[4] + r;
        const px = p[k], py = p[k + 1], pz = p[k + 2];
        if (px <= ax0 || px >= ax1 || py <= ay0 || py >= ay1 || pz >= az1) continue;
        const qx = x0[k], qy = x0[k + 1], qz = x0[k + 2];
        let nx = 0, ny2 = 0, nz2 = 0, depth = 0;
        if (qz >= az1 - 1e-9) { nz2 = 1; depth = az1 - pz; }
        else if (qx <= ax0) { nx = -1; depth = px - ax0; }
        else if (qx >= ax1) { nx = 1; depth = ax1 - px; }
        else if (qy <= ay0) { ny2 = -1; depth = py - ay0; }
        else if (qy >= ay1) { ny2 = 1; depth = ay1 - py; }
        else {
          // started inside (it should not): the shallowest way out
          depth = az1 - pz; nz2 = 1;
          if (px - ax0 < depth) { depth = px - ax0; nz2 = 0; nx = -1; }
          if (ax1 - px < depth) { depth = ax1 - px; nz2 = 0; nx = 1; ny2 = 0; }
          if (py - ay0 < depth) { depth = py - ay0; nz2 = 0; nx = 0; ny2 = -1; }
          if (ay1 - py < depth) { depth = ay1 - py; nz2 = 0; nx = 0; ny2 = 1; }
        }
        p[k] += nx * depth;
        p[k + 1] += ny2 * depth;
        p[k + 2] += nz2 * depth;
        friction(p, x0, k, nx, ny2, nz2, depth, muGrass);
        cn[k] = nx;
        cn[k + 1] = ny2;
        cn[k + 2] = nz2;
        ce[i] = GRASS_BOUNCE;
        const vn = -(b.vp[k] * nx + b.vp[k + 1] * ny2 + b.vp[k + 2] * nz2);
        if (vn > 0) noteImpact(b, vn, p[k], p[k + 1], p[k + 2], 'grass');
        b.contact = true;
      }
      // Down through the hole: from above the underside to below it, inside the hole's column.
      if (!b.thru) {
        const h1 = deckH(p[k], p[k + 1], p[k + 2]);
        if (h1 < -T && deckH(x0[k], x0[k + 1], x0[k + 2]) >= -T && inHoleColumn(p[k], p[k + 1], p[k + 2])) thru = true;
      }
    }
    if (touchedTop) b.touched = true;
    if (thru) b.thru = true;
  }

  function friction(p, x0, k, nx, ny2, nz2, depth, mu) {
    const sx = p[k] - x0[k];
    const sy = p[k + 1] - x0[k + 1];
    const sz = p[k + 2] - x0[k + 2];
    const sn = sx * nx + sy * ny2 + sz * nz2;
    const tx = sx - sn * nx;
    const ty2 = sy - sn * ny2;
    const tz2 = sz - sn * nz2;
    const tl = Math.sqrt(tx * tx + ty2 * ty2 + tz2 * tz2);
    if (tl < 1e-15) return;
    const lim = mu * depth;
    const f = tl <= lim ? 1 : lim / tl;
    p[k] -= tx * f;
    p[k + 1] -= ty2 * f;
    p[k + 2] -= tz2 * f;
  }

  function velocities(b) {
    const p = b.p;
    const q = b.q;
    const x0 = b.x0;
    const vp = b.vp;
    const cn = b.cn;
    const ce = b.ce;
    for (let k = 0, i = 0; i < N; k += 3, i++) {
      let vx = (p[k] - x0[k]) * INV_H;
      let vy = (p[k + 1] - x0[k + 1]) * INV_H;
      let vz = (p[k + 2] - x0[k + 2]) * INV_H;
      const e = ce[i];
      if (e > 0) {
        // Restitution: a hard impact comes back as -e times its approach speed.
        const nx = cn[k];
        const ny2 = cn[k + 1];
        const nz2 = cn[k + 2];
        const pre = vp[k] * nx + vp[k + 1] * ny2 + vp[k + 2] * nz2;
        if (pre < -BOUNCE_MIN_V) {
          const now = vx * nx + vy * ny2 + vz * nz2;
          const want = -e * pre;
          if (want > now) {
            vx += nx * (want - now);
            vy += ny2 * (want - now);
            vz += nz2 * (want - now);
          }
        }
      }
      q[k] = vx;
      q[k + 1] = vy;
      q[k + 2] = vz;
    }
  }

  // The first contact: a flat spin takes much of the tumble out of the landing.
  function calmFirstContact(b) {
    rigidFit(b);
    bagNormal(b);
    const wn = rwx * bnx + rwy * bny + rwz * bnz;
    const aw = wn < 0 ? -wn : wn;
    let calm = (spinEffect * aw) / spinRef;
    if (calm > 1) calm = 1;
    if (calm <= 0) return;
    const f = calm * SCATTER_CALM;
    // The tumble: the angular velocity less its part about the bag's normal.
    const tx = rwx - wn * bnx;
    const ty2 = rwy - wn * bny;
    const tz2 = rwz - wn * bnz;
    const p = b.p;
    const q = b.q;
    for (let k = 0; k < 3 * N; k += 3) {
      const ax = p[k] - rcx;
      const ay = p[k + 1] - rcy;
      const az = p[k + 2] - rcz;
      q[k] -= f * (ty2 * az - tz2 * ay);
      q[k + 1] -= f * (tz2 * ax - tx * az);
      q[k + 2] -= f * (tx * ay - ty2 * ax);
    }
  }

  // ---- results -----------------------------------------------------------------
  const resTmp = [];
  function touchesGrass(b) {
    const p = b.p;
    for (let k = 2; k < 3 * N; k += 3) if (p[k] < r + TOUCH_EPS) return true;
    return false;
  }
  function onDeck(b) {
    const p = b.p;
    for (let k = 0; k < 3 * N; k += 3) if (onDeckTop(p[k], p[k + 1], p[k + 2])) return true;
    return false;
  }
  function restsOn(a, b) {
    // Some particle of a lies on (touches, from above) a particle of b.
    const pa = a.p;
    const pb = b.p;
    const lim = 2 * r + TOUCH_EPS;
    const l2 = lim * lim;
    for (let i = 0; i < 3 * N; i += 3) {
      for (let j = 0; j < 3 * N; j += 3) {
        const dz = pa[i + 2] - pb[j + 2];
        if (dz <= 0) continue;
        const dx = pa[i] - pb[j];
        const dy = pa[i + 1] - pb[j + 1];
        if (dx * dx + dy * dy + dz * dz < l2) return true;
      }
    }
    return false;
  }
  /** Results for every bag, in bags order (section 4.2). */
  function computeResults(out) {
    const n = bags.length;
    out.length = n;
    const grass = resTmp;
    grass.length = n;
    for (let i = 0; i < n; i++) {
      const b = bags[i];
      if (b.st === ST.HOLE) {
        out[i] = 'hole';
        grass[i] = false;
        continue;
      }
      grass[i] = touchesGrass(b);
      out[i] = !grass[i] && onDeck(b) ? 'board' : 'ground';
    }
    // Supported by a bag that is itself 'board': repeat until nothing changes.
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < n; i++) {
        if (out[i] !== 'ground' || grass[i]) continue;
        const b = bags[i];
        for (let j = 0; j < n; j++) {
          if (j === i || out[j] !== 'board') continue;
          if (restsOn(b, bags[j])) {
            out[i] = 'board';
            changed = true;
            break;
          }
        }
      }
    }
    return out;
  }

  // ---- the step --------------------------------------------------------------
  const resNow = [];
  function step() {
    events.length = 0;
    tick++;
    const n = bags.length;
    let any = false;
    for (let i = 0; i < n; i++) {
      const b = bags[i];
      b.imp = 0;
      if (awake(b)) any = true;
    }
    if (!any) return events;
    scuffMax.clear();
    for (let s = 0; s < SUB; s++) {
      for (let i = 0; i < n; i++) {
        const b = bags[i];
        b.stepped = awake(b);
        if (b.stepped) {
          predictAndShape(b);
          b.contact = false;
        }
      }
      for (let i = 0; i < n; i++) bounds(bags[i]);
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) bagPair(bags[i], bags[j]);
      }
      for (let i = 0; i < n; i++) {
        const b = bags[i];
        // A bag woken in this substep has no prediction yet: it starts moving in the next one.
        if (!b.stepped) continue;
        environment(b);
        velocities(b);
        if (b.contact && b.st === ST.AIR) {
          b.st = ST.LIVE;
          calmFirstContact(b);
          events.push({ type: 'land', id: b.id, on: b.impOn || 'board', speed: b.imp, x: b.impX, y: b.impY, z: b.impZ });
          b.lastLand = tick;
          b.imp = 0;
        }
      }
    }
    // Per step: the hole, rest, the far yard, events.
    for (let i = 0; i < n; i++) {
      const b = bags[i];
      if (!awake(b)) continue;
      const p = b.p;
      const q = b.q;
      let ground = false;
      let maxV2 = 0;
      let allBelow = true;
      for (let k = 0; k < 3 * N; k += 3) {
        if (p[k + 2] < r + 1e-6) ground = true;
        const v2 = q[k] * q[k] + q[k + 1] * q[k + 1] + q[k + 2] * q[k + 2];
        if (v2 > maxV2) maxV2 = v2;
        if (deckH(p[k], p[k + 1], p[k + 2]) >= -T) allBelow = false;
      }
      b.ground = ground;
      if (b.st !== ST.HOLE && b.thru && allBelow) {
        b.st = ST.HOLE;
        b.airmail = !b.touched;
        b.restS = 0;
        events.push({ type: 'hole', id: b.id, owner: b.owner, airmail: b.airmail });
      }
      if (b.imp > LAND_EV_V && tick - b.lastLand >= EV_GAP) {
        events.push({ type: 'land', id: b.id, on: b.impOn, speed: b.imp, x: b.impX, y: b.impY, z: b.impZ });
        b.lastLand = tick;
      }
      // Rest.
      if (b.st !== ST.AIR && maxV2 < REST_V * REST_V) b.restS += DT;
      else b.restS = 0;
      if (b.restS >= REST_HOLD_S) sleep(b);
      // Far out in the yard: frozen on the grass.
      rigidFit(b);
      if (rcx > FAR_X || rcx < -FAR_X || rcy < FAR_Y0 || rcy > farY1) {
        let zmin = p[2];
        for (let k = 5; k < 3 * N; k += 3) if (p[k] < zmin) zmin = p[k];
        for (let k = 2; k < 3 * N; k += 3) p[k] += r - zmin;
        b.ground = true;
        sleep(b);
      }
    }
    // Scuffs.
    for (const [key, v] of scuffMax) {
      if (v <= SCUFF_V) continue;
      const last = pairLast.get(key);
      if (last !== undefined && tick - last < EV_GAP) continue;
      pairLast.set(key, tick);
      const c = key.indexOf(':');
      events.push({ type: 'scuff', a: +key.slice(0, c), b: +key.slice(c + 1), speed: v });
    }
    // Too long: freeze what still moves.
    if ((tick - throwTick) * DT > maxFlightS) {
      for (let i = 0; i < n; i++) if (awake(bags[i])) sleep(bags[i]);
    }
    // Off the board.
    computeResults(resNow);
    for (let i = 0; i < n; i++) {
      const b = bags[i];
      const res = resNow[i];
      if (b.res === 'board' && res === 'ground' && touchesGrass(b)) events.push({ type: 'off', id: b.id });
      if (res === 'board' || res === 'hole' || touchesGrass(b)) b.res = res;
    }
    // Everything at rest: round, and say so once per throw.
    let still = true;
    for (let i = 0; i < n; i++) if (awake(bags[i])) still = false;
    if (still && !restDone) {
      restDone = true;
      for (let i = 0; i < n; i++) {
        const p = bags[i].p;
        for (let k = 0; k < 3 * N; k++) p[k] = Math.round(p[k] * 1e5) / 1e5;
      }
      events.push({ type: 'rest' });
    }
    return events;
  }

  function sleep(b) {
    const q = b.q;
    for (let k = 0; k < 3 * N; k++) q[k] = 0;
    b.restS = 0;
    if (b.st === ST.HOLE) b.asleep = true;
    else b.st = ST.REST;
  }

  // ---- API ---------------------------------------------------------------------
  function throwBag(shot) {
    const b = makeBag(nextId++, shot.owner === 1 ? 1 : 0);
    const c0 = num(shot.c, 0);
    const s0 = num(shot.s, 1);
    const cl = Math.sqrt(c0 * c0 + s0 * s0);
    const c = cl > 1e-9 ? c0 / cl : 0;
    const s = cl > 1e-9 ? s0 / cl : 1;
    const x = num(shot.x, 0);
    const y = num(shot.y, 0);
    const z = num(shot.z, geo.handZ);
    const vx = num(shot.vx, 0);
    const vy = num(shot.vy, 0);
    const vz = num(shot.vz, 0);
    const wx = num(shot.wx, 0);
    const wy = num(shot.wy, 0);
    const wz = num(shot.wz, 0);
    const mid = (BN - 1) / 2;
    for (let i = 0; i < BN; i++) {
      for (let j = 0; j < BN; j++) {
        const k = 3 * (i * BN + j);
        const a = (j - mid) * sp;
        const bb = (i - mid) * sp;
        const ox = a * c - bb * s;
        const oy2 = a * s + bb * c;
        b.p[k] = x + ox;
        b.p[k + 1] = y + oy2;
        b.p[k + 2] = z;
        b.q[k] = vx + wy * 0 - wz * oy2;
        b.q[k + 1] = vy + wz * ox - wx * 0;
        b.q[k + 2] = vz + wx * oy2 - wy * ox;
      }
    }
    bags.push(b);
    throwTick = tick;
    restDone = false;
    return b;
  }

  function find(id) {
    for (let i = 0; i < bags.length; i++) if (bags[i].id === id) return bags[i];
    return null;
  }

  const resOne = [];
  function result(id) {
    computeResults(resOne);
    for (let i = 0; i < bags.length; i++) if (bags[i].id === id) return resOne[i];
    return 'ground';
  }

  function results() {
    computeResults(resOne);
    return bags.map((b, i) => ({ id: b.id, owner: b.owner, result: resOne[i], airmail: b.airmail }));
  }

  function centre(id, out) {
    const o = out || { x: 0, y: 0, z: 0 };
    const b = find(id);
    if (!b) return null;
    let x = 0;
    let y = 0;
    let z = 0;
    for (let k = 0; k < 3 * N; k += 3) {
      x += b.p[k];
      y += b.p[k + 1];
      z += b.p[k + 2];
    }
    o.x = x / N;
    o.y = y / N;
    o.z = z / N;
    return o;
  }

  function flagsOf(b) {
    return (b.touched ? F_TOUCHED : 0) | (b.airmail ? F_AIRMAIL : 0) | (b.ground ? F_GROUND : 0) |
      (b.st !== ST.AIR ? F_CONTACT : 0) | (b.asleep ? F_ASLEEP : 0) | (b.thru ? F_THRU : 0);
  }

  function getState() {
    return {
      tick,
      nextId,
      wind,
      throwTick,
      restDone,
      bags: bags.map((b) => [b.id, b.owner, b.st, flagsOf(b), b.restS, Array.from(b.p), awake(b) ? Array.from(b.q) : 0]),
    };
  }

  function setState(st) {
    if (!st || typeof st !== 'object') return;
    tick = num(st.tick, 0) | 0;
    nextId = num(st.nextId, 1) | 0;
    wind = num(st.wind, 0);
    throwTick = num(st.throwTick, tick) | 0;
    restDone = st.restDone !== false;
    bags.length = 0;
    pairLast.clear();
    const list = Array.isArray(st.bags) ? st.bags : [];
    for (const e of list) {
      if (!Array.isArray(e)) continue;
      const b = makeBag(num(e[0], 0) | 0, e[1] === 1 ? 1 : 0);
      b.st = num(e[2], ST.REST) | 0;
      if (b.st < 1 || b.st > 4) b.st = ST.REST;
      const f = num(e[3], 0) | 0;
      b.touched = (f & F_TOUCHED) !== 0;
      b.airmail = (f & F_AIRMAIL) !== 0;
      b.ground = (f & F_GROUND) !== 0;
      b.asleep = (f & F_ASLEEP) !== 0;
      b.thru = (f & F_THRU) !== 0;
      b.restS = num(e[4], 0);
      const p = Array.isArray(e[5]) ? e[5] : [];
      const q = Array.isArray(e[6]) ? e[6] : null;
      for (let k = 0; k < 3 * N; k++) {
        b.p[k] = num(p[k], 0);
        b.q[k] = q ? num(q[k], 0) : 0;
      }
      bags.push(b);
    }
    computeResults(resNow);
    for (let i = 0; i < bags.length; i++) bags[i].res = resNow[i];
  }

  function clear() {
    bags.length = 0;
    pairLast.clear();
    restDone = true;
  }

  function setTuning(tn) {
    t = sanitizeTuning(tn);
    geo = yardGeometry(t);
    sim.geo = geo;
    applyTuning();
  }

  function setWind(ax) {
    wind = num(ax, 0);
  }

  /**
   * The Far view's keep-outs (keepout.js): boxes [x0, x1, y0, y1, top] a bag may not rest in. Set by
   * the table before each throw, from the scene, on both iPads alike; empty in Classic.
   */
  function setKeepOut(list) {
    keep = [];
    if (!Array.isArray(list)) return;
    for (const b of list) {
      if (Array.isArray(b) && b.length >= 5 && b.every((v) => Number.isFinite(v)) && b[0] < b[1] && b[2] < b[3] && b[4] > 0) keep.push([b[0], b[1], b[2], b[3], b[4]]);
    }
  }

  const sim = {
    geo,
    bags,
    get tick() {
      return tick;
    },
    get moving() {
      for (let i = 0; i < bags.length; i++) if (awake(bags[i])) return true;
      return false;
    },
    get wind() {
      return wind;
    },
    setWind,
    setKeepOut,
    throwBag,
    step,
    result,
    results,
    centre,
    clear,
    getState,
    setState,
    setTuning,
  };
  return sim;
}
