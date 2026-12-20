// The paper simulation: a ticket strip as real paper, in metres and seconds. Pure JS, no DOM,
// importable under node, deterministic for a seed (no Math.random, no clock).
// See docs/rec-room/CONTRACT.md section 34.
//
// Model: XPBD (position based dynamics, small steps) on a grid of particles, `cols` across the
// strip and `rowsPer` rows along each ticket. A perforation is a row shared by two tickets.
//   * stretch: edges, both diagonals (shear): nearly inextensible. The edges next to a perforation
//     are a little softer: that is the weak link a tug tears.
//   * bending: a dihedral-angle constraint on every row edge. Stiff inside a ticket (card stock:
//     springy, a slight curl allowed), soft on a perforation, where it also has a REST ANGLE that
//     alternates in sign from one perforation to the next. That alternating fold memory is why a
//     strip fed onto a floor refolds itself into a fanfold.
//   * contact: floor plane, the cabinet face plane, and paper against paper (a point against a
//     triangle with thickness, found through a spatial hash), with friction. Settled particles sleep.
//   * feeding: rows are created inside the slot and driven by kinematic rollers until they pass the
//     lip, then released.
// Axes: x right, y up, z toward the viewer. The cabinet face is the plane z = faceZ (the machine
// is at z < faceZ). The strip leaves the slot toward +z, angled a little downward, printed side up.
//
//   const sim = createPaperSim({ seed: 1, floorY: -0.16 });
//   sim.feed(29);            // queue 29 tickets (the rollers push them out)
//   sim.step(dt);            // advance by real time; fixed steps inside
//   sim.grab(origin, dir)    // ray (arrays of 3): picks the paper under the finger -> {t, row, ...} | null
//   sim.drag([x, y, z]);     // the finger's target; sim.release()
//   sim.hold()               // torn off: the grab becomes a hold, the finger carries the paper (CONTRACT 38.5)
//   sim.hold({ push: true }) // a push instead: the finger slides the paper over the floor (CONTRACT 42)
//   sim.tearAtSlot();        // tear at the perforation nearest the slot
//   sim.fillMesh(pos, nrm)   // per render-vertex positions and normals (Float32Array)
//   sim.tris, sim.slotPart ... see the returned object.

export const TICKET_W = 0.025;
export const TICKET_H = 0.06;

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const DEFAULTS = {
  seed: 1,
  ticket: { w: TICKET_W, h: TICKET_H },
  cols: 3,
  rowsPer: 4,
  thickness: 0.0013, // collision thickness (real paper is ~0.2 mm; exaggerated for stability)
  floorY: -0.16,
  faceZ: 0,
  frontZ: Infinity, // a wall facing the face at this z (the screen's glass for an 'edge' floor, CONTRACT 36.4): Infinity, none
  slot: { x: 0, y: 0, z: 0, w: 0.034 },
  feedAngle: 0.4, // rad below horizontal
  lip: 0.014, // m of paper the rollers carry outside the face before letting go
  feedRate: 10, // tickets per second
  maxTickets: 100,
  maxTears: 60,
  dt: 1 / 120,
  substeps: 3,
  substepsFast: 5, // substeps while held or just let-go paper moves faster than fastSpeed
  fastSpeed: 0.6, // m/s
  gravity: 9.81,
  hingeStiffness: 0.1, // 0 soft .. 1 stiff (the perforation hinge)
  memory: 0.9, // 0 .. 1 of the fold memory angle (the perforation's rest fold)
  memoryMax: 2.7, // rad of fold at memory = 1
  cardStiffness: 1, // 0 limp .. 1 stiff (bending inside a ticket)
  frictionPaper: 1.0,
  frictionFloor: 1.2,
  frictionWall: 0.3,
  airNormal: 22, // 1/s, drag on motion through the paper's face
  airTangent: 0.7, // 1/s, drag along it
  tugSpeed: 1.1, // m/s: the finger yanking faster than this tears the strip at the slot
  tearStretch: 0.08, // a perforation stretched this far (fraction) tears
  autoTear: true,
  firstFold: 1, // sign of the first perforation's rest fold
  grabSpeed: 4.5, // m/s, the most the finger drags paper at
  grabCompliance: 1.5e-4,
  // the hold (CONTRACT 38.5): once torn off, the paper under the finger is carried by it
  holdTau: 0.016, // s: the held point closes on the finger with this time constant (smooths a touch's jitter)
  holdSpeed: 6, // m/s: the most the held point moves at
  holdThrow: 1.6, // m/s: the most a let-go throws the paper with
  holdQuietMove: 0.0004, // m: a finger moving less than this per drag is holding still
  maxSpeed: Infinity, // m/s: no paper moves faster than this (air: a dropped strip does not plummet through its own pile)
  tethers: true, // the held piece cannot stretch away from the hand (long-range attachments)
  holdHinge: 0.6, // the hinge's compliance in the held piece, times this: a creased strip in the hand keeps a loose zigzag
  // the push (CONTRACT 42): a fingertip on landed paper away from an end slides it over the floor, it does not lift it
  pushPress: 2, // extra g on the pushed point: the fingertip presses it onto the paper under it, so that paper is dragged too
  pushThrow: 0.25, // m/s: the most a lifted fingertip leaves the pushed paper sliding at
  pushRise: 0.002, // m: the pushed point rises at most this above the lowest it has been (it goes down onto what is under it)
  bendIters: 2, // passes of the in-ticket bending per substep
  stretchIters: 2,
  restDamp: 0.05, // per substep drag on slow particles that touch something: a pile grips and stops creeping
  restSpeed: 0.25, // m/s below which restDamp applies
  midStrength: 1, // 0..1: how hard a boundary-edge midpoint is pushed out of a sheet (vertices always fully)
  candMargin: 0.0007, // m beyond the sheet thickness within which a point is kept as a contact candidate
  candTol: 0.06, // how far outside a triangle (fraction) a point is still kept as a contact candidate
  contactEps: 0.05, // how far outside a triangle (as a fraction of it) a point still touches it
  candEvery: 2, // contact candidates are rebuilt every this many fixed steps
  contactDamp: 0.9, // how much of a contact's push-out speed is thrown away (no bounce)
  sleepMove: 0.0012, // m: a particle that stays within this of a point ...
  sleepSteps: 20, // ... for this many fixed steps goes to sleep
  wakeMove: 0.003, // m in a step-window: a particle that moves this far wakes sleepers near it
};

const TAU = Math.PI * 2;
function hyp(a, b, c) {
  return Math.sqrt(a * a + b * b + (c === undefined ? 0 : c * c));
}

export function createPaperSim(options = {}) {
  const P = Object.assign({}, DEFAULTS, options);
  P.ticket = Object.assign({}, DEFAULTS.ticket, options.ticket);
  P.slot = Object.assign({}, DEFAULTS.slot, options.slot);
  const C = Math.max(3, P.cols | 0);
  const R = Math.max(2, P.rowsPer | 0);
  const TW = P.ticket.w;
  const TH = P.ticket.h;
  const dx = TW / (C - 1);
  const dr = TH / R;
  const V = (R + 1) * C; // render vertices per ticket
  const maxRows = P.maxTickets * R + 2;
  const maxPart = (maxRows + P.maxTears + 4) * C;
  const maxTri = maxRows * 2 * (C - 1);
  const perRowS = (C - 1) * 3 + C;
  const maxS = maxRows * perRowS + P.maxTears * C * 2 + 64;
  const perRowD = (C - 1) + (C - 2);
  const maxD = maxRows * perRowD + 64;
  const maxSlots = (P.maxTickets + 1) * V;

  // ----- state -----
  const x = new Float64Array(maxPart * 3);
  const xo = new Float64Array(maxPart * 3);
  const v = new Float64Array(maxPart * 3);
  const pn = new Float64Array(maxPart * 3); // vertex normals (unit) for the drag
  const cn = new Float64Array(maxPart * 3); // contact normals gathered in a substep
  const vp = new Float64Array(maxPart * 3); // velocity after the prediction, before any contact
  const w = new Float64Array(maxPart);
  const row = new Int32Array(maxPart);
  const kin = new Uint8Array(maxPart);
  const asleep = new Uint8Array(maxPart);
  const slow = new Uint16Array(maxPart);
  const xr = new Float64Array(maxPart * 3); // sleep reference positions
  const piece = new Int32Array(maxPart);
  let nPart = 0;

  const sA = new Int32Array(maxS);
  const sB = new Int32Array(maxS);
  const sRest = new Float64Array(maxS);
  const sKind = new Uint8Array(maxS); // 0 normal, 1 next to a perforation
  const sLam = new Float64Array(maxS);
  const sLive = new Uint8Array(maxS);
  let nS = 0;
  const midList = new Int32Array(maxRows * 2 + 4 * (P.maxTears + 4) * C); // stretch edges sampled at their middle (the sheet's boundary lines)
  let nMid = 0;
  const vEdge = new Int32Array(maxRows * C).fill(-1); // vertical edge between row j-1 and j, per column

  const d1 = new Int32Array(maxD);
  const d2 = new Int32Array(maxD);
  const d3 = new Int32Array(maxD);
  const d4 = new Int32Array(maxD);
  const dBase = new Float64Array(maxD); // rest angle at memory = 1 (hinges) or 0
  const dKind = new Uint8Array(maxD); // 0 row interior, 1 hinge, 2 cross
  const dLam = new Float64Array(maxD);
  const dLive = new Uint8Array(maxD);
  let nD = 0;

  const ta = new Int32Array(maxTri);
  const tb = new Int32Array(maxTri);
  const tc = new Int32Array(maxTri);
  const tq = new Int32Array(maxTri); // the quad row it belongs to
  const triSlot = new Uint32Array(maxTri * 3);
  const slotPart = new Int32Array(maxSlots).fill(-1);
  let nTri = 0;

  const rowPart = new Int32Array(maxRows).fill(-1); // first particle of the current (behind-side) particle row
  let rowsCreated = 0;
  let version = 0; // bumps when the render topology changes
  let tickets = 0; // tickets queued
  let u = 0; // roller travel: row j sits at path coordinate s = u - j * dr
  let guidedFrom = 0; // rows below this index are free
  let nPieces = 1;
  let attached = 0; // piece id of the strip still in the slot
  let tears = 0;
  const torn = new Uint8Array(maxRows + 2); // perforation rows already torn (the end of the strip in the slot is a stub there)
  let acc = 0;
  let time = 0;
  let rnd = mulberry32(P.seed >>> 0 || 1);
  let feeding = false;
  let dormant = false; // everything is asleep: nothing to step until something touches it
  const stats = { steps: 0, maxSpeed: 0, tornAuto: 0, maxStretch: 0, tugs: 0 };

  // feed geometry
  const ca = Math.cos(P.feedAngle);
  const sa = Math.sin(P.feedAngle);
  const fd = [0, -sa, ca];

  // grab
  const grabP = [-1, -1, -1];
  const grabW = [0, 0, 0];
  const grabT = [0, 0, 0];
  let grabbing = false;
  let grabRow = 0;
  // the hold: one particle carried by the finger (infinite mass), the rest hangs from it
  let holdId = -1;
  const holdPos = [0, 0, 0];
  let holdQuiet = 0; // fixed steps since the finger last moved
  let holdCol = 0;
  let holdPush = false; // the hold is a push: the finger moves its point over the floor (x, z); the paper keeps its own height
  let pushTop = 0; // the highest a pushed point may be: a fingertip pressing paper down does not ride up over the paper ahead
  let fastUntil = -1; // fine steps for a while after a let-go (the strip falls onto its own pile)

  // compliances (from the sliders)
  const alphaS = [1e-9, 2e-8];
  const alphaD = [0, 0, 0];
  let memScale = 0;
  function applyParams() {
    const hs = Math.min(1, Math.max(0, P.hingeStiffness));
    const cs = Math.min(3, Math.max(0, P.cardStiffness));
    alphaD[1] = 0.0015 * Math.pow(10, 3.2 * (1 - hs));
    alphaD[0] = 2e-6 * Math.pow(10, 3.0 * (1 - cs));
    alphaD[2] = 4e-6 * Math.pow(10, 2.2 * (1 - cs));
    memScale = Math.min(1, Math.max(0, P.memory)) * P.memoryMax;
  }
  applyParams();

  // spatial hash for paper-on-paper contact
  const HS = 16384;
  const CELL = 0.008;
  const head = new Int32Array(HS).fill(-1);
  const entNext = new Int32Array(maxTri * 64);
  const entTri = new Int32Array(maxTri * 64);
  const triStamp = new Int32Array(maxTri);
  let stamp = 0;
  const candP = new Int32Array(maxPart * 24);
  const candT = new Int32Array(maxPart * 24);
  const candQ = new Int32Array(maxPart * 24); // -1: the point is the particle; else the other end of the boundary edge whose middle it is
  let nCand = 0;
  const partCell = new Int32Array(maxPart);
  const cellHot = new Uint8Array(HS);
  const pieceBusy = new Uint8Array(P.maxTears + 8);
  const pieceWoke = new Uint8Array(P.maxTears + 8);
  const woke = new Uint8Array(maxPart);
  const touch = new Uint8Array(maxPart); // touched something (floor, face, paper) in the last fixed step

  // ----- building the strip -----
  function slotOf(k, lr, c) {
    return k * V + lr * C + c;
  }

  function pathPos(j, c, out, o) {
    const s = u - j * dr;
    out[o] = P.slot.x + (c - (C - 1) / 2) * dx;
    out[o + 1] = P.slot.y + fd[1] * s;
    out[o + 2] = P.slot.z + fd[2] * s;
  }

  function addStretch(a, b, rest, kind) {
    const k = nS++;
    sA[k] = a;
    sB[k] = b;
    sRest[k] = rest;
    sKind[k] = kind;
    sLive[k] = 1;
    return k;
  }

  function addDihedral(a, b, c3, c4, base, kind) {
    const k = nD++;
    d1[k] = a;
    d2[k] = b;
    d3[k] = c3;
    d4[k] = c4;
    dBase[k] = base;
    dKind[k] = kind;
    dLive[k] = 1;
    return k;
  }

  function makeRow(j) {
    const base = nPart;
    nPart += C;
    rowPart[j] = base;
    for (let c = 0; c < C; c++) {
      const id = base + c;
      row[id] = j;
      piece[id] = attached;
      kin[id] = 1;
      w[id] = 0;
      asleep[id] = 0;
      pathPos(j, c, x, id * 3);
      xo[id * 3] = x[id * 3];
      xo[id * 3 + 1] = x[id * 3 + 1];
      xo[id * 3 + 2] = x[id * 3 + 2];
      xr[id * 3] = x[id * 3]; xr[id * 3 + 1] = x[id * 3 + 1]; xr[id * 3 + 2] = x[id * 3 + 2];
      v[id * 3] = v[id * 3 + 1] = v[id * 3 + 2] = 0;
    }
    for (let c = 0; c < C - 1; c++) {
      const ke = addStretch(base + c, base + c + 1, dx, j % R === 0 ? 1 : 0);
      if (j === 0) midList[nMid++] = ke;
    }
    if (j > 0) {
      const prev = rowPart[j - 1];
      const dg = hyp(dx, dr);
      const kindV = (j - 1) % R === 0 || j % R === 0 ? 1 : 0;
      for (let c = 0; c < C; c++) {
        const ke = addStretch(prev + c, base + c, dr, kindV);
        vEdge[j * C + c] = ke;
        if (c === 0 || c === C - 1) midList[nMid++] = ke;
      }
      for (let c = 0; c < C - 1; c++) {
        addStretch(prev + c, base + c + 1, dg, 0);
        addStretch(prev + c + 1, base + c, dg, 0);
      }
      const q = j - 1;
      const k = Math.floor(q / R);
      const lr = q - k * R;
      for (let c = 0; c < C - 1; c++) {
        const a = prev + c;
        const b = prev + c + 1;
        const c2 = base + c;
        const dd = base + c + 1;
        let t = nTri++;
        ta[t] = a; tb[t] = b; tc[t] = dd; tq[t] = q;
        triSlot[t * 3] = slotOf(k, lr, c); triSlot[t * 3 + 1] = slotOf(k, lr, c + 1); triSlot[t * 3 + 2] = slotOf(k, lr + 1, c + 1);
        t = nTri++;
        ta[t] = a; tb[t] = dd; tc[t] = c2; tq[t] = q;
        triSlot[t * 3] = slotOf(k, lr, c); triSlot[t * 3 + 1] = slotOf(k, lr + 1, c + 1); triSlot[t * 3 + 2] = slotOf(k, lr + 1, c);
      }
      for (let c = 0; c < C; c++) {
        slotPart[slotOf(k, lr, c)] = prev + c;
        slotPart[slotOf(k, lr + 1, c)] = base + c;
        if (lr === 0 && k > 0) slotPart[slotOf(k - 1, R, c)] = prev + c;
        if (lr + 1 === R) slotPart[slotOf(k + 1, 0, c)] = base + c;
      }
      // bending across the quad (cross-width)
      for (let c = 1; c < C - 1; c++) addDihedral(prev + c, base + c, prev + c - 1, base + c + 1, 0, 2);
      // bending along: the row j-1 edges, between rows j-2, j-1, j
      if (j - 1 >= 1) {
        const r = j - 1;
        const pr = rowPart[r];
        const pp = rowPart[r - 1];
        const hinge = r % R === 0;
        let bs = 0;
        if (hinge) {
          const kf = r / R;
          const sign = (kf + (P.firstFold > 0 ? 0 : 1)) % 2 === 1 ? 1 : -1;
          bs = sign * (0.88 + 0.24 * rnd());
        }
        for (let c = 0; c < C - 1; c++) addDihedral(pr + c, pr + c + 1, base + c + 1, pp + c, bs, hinge ? 1 : 0);
      }
    }
    rowsCreated = j + 1;
    version++;
  }

  // ----- feeding / tearing -----
  function feed(n) {
    n = Math.max(0, Math.min(P.maxTickets - tickets, Math.floor(Number(n) || 0)));
    if (n === 0) return 0;
    tickets += n;
    feeding = true;
    wakeAll();
    return n;
  }

  function targetU() {
    return (tickets * R) * dr + 0.004;
  }

  function wakeAll() {
    dormant = false;
    candCountdown = 0;
    for (let i = 0; i < nPart; i++) {
      asleep[i] = 0;
      slow[i] = 0;
      xr[i * 3] = x[i * 3]; xr[i * 3 + 1] = x[i * 3 + 1]; xr[i * 3 + 2] = x[i * 3 + 2];
    }
  }

  function stepFeeder(ds) {
    if (feeding) {
      const feedSpeed = (P.feedRate * TH);
      u = Math.min(targetU(), u + feedSpeed * ds);
      if (u >= targetU() - 1e-12) feeding = false;
    }
    const lastRow = tickets * R;
    while (rowsCreated <= lastRow && u - rowsCreated * dr > -dr * 1.5) makeRow(rowsCreated);
    // release rows that have passed the lip
    const feedV = feeding ? P.feedRate * TH : 0;
    let rel = Math.ceil((u - P.lip) / dr);
    if (rel < guidedFrom) rel = guidedFrom;
    while (guidedFrom < rel && guidedFrom < rowsCreated) {
      const base = rowPart[guidedFrom];
      for (let c = 0; c < C; c++) {
        const id = base + c;
        if (kin[id] && piece[id] === attached) {
          kin[id] = 0;
          w[id] = 1;
          v[id * 3 + 1] = fd[1] * (feedV || P.feedRate * TH);
          v[id * 3 + 2] = fd[2] * (feedV || P.feedRate * TH);
          v[id * 3] = (rnd() - 0.5) * 0.004;
          asleep[id] = 0;
        }
      }
      guidedFrom++;
    }
    // drive the guided rows
    for (let j = guidedFrom; j < rowsCreated; j++) {
      const base = rowPart[j];
      for (let c = 0; c < C; c++) {
        const id = base + c;
        if (!kin[id]) continue;
        pathPos(j, c, x, id * 3);
      }
    }
  }

  // the perforation nearest the slot that is out of the slot (s > 2 mm), at or above row `minRow`
  function nearestSlotPerf(minRow) {
    let best = -1;
    for (let p = R; p < rowsCreated; p += R) {
      const s = u - p * dr;
      if (s <= 0.002) continue;
      if (p < minRow) continue;
      if (piece[rowPart[p]] !== attached || torn[p]) continue;
      if (best < 0 || p > best) best = p;
    }
    return best;
  }

  function tearAt(p) {
    if (p < R || p >= rowsCreated || p % R !== 0 || torn[p]) return false;
    if (tears >= P.maxTears) return false;
    const old = rowPart[p];
    const pc = piece[old];
    const base = nPart;
    nPart += C;
    const front = nPieces++;
    for (let c = 0; c < C; c++) {
      const id = base + c;
      const o = old + c;
      row[id] = p;
      piece[id] = pc;
      kin[id] = kin[o];
      w[id] = w[o];
      asleep[id] = 0;
      x[id * 3] = x[o * 3]; x[id * 3 + 1] = x[o * 3 + 1]; x[id * 3 + 2] = x[o * 3 + 2];
      xr[id * 3] = x[o * 3]; xr[id * 3 + 1] = x[o * 3 + 1]; xr[id * 3 + 2] = x[o * 3 + 2];
      xo[id * 3] = xo[o * 3]; xo[id * 3 + 1] = xo[o * 3 + 1]; xo[id * 3 + 2] = xo[o * 3 + 2];
      v[id * 3] = v[o * 3]; v[id * 3 + 1] = v[o * 3 + 1]; v[id * 3 + 2] = v[o * 3 + 2];
    }
    const shift = base - old; // new = old + shift, for the row-p particles
    const isOld = (i) => i >= old && i < old + C;
    // stretch
    for (let k = 0, n = nS; k < n; k++) {
      if (!sLive[k]) continue;
      const a = sA[k];
      const b = sB[k];
      const ra = row[a];
      const rb = row[b];
      if (piece[a] !== pc || piece[b] !== pc) continue;
      const mn = Math.min(ra, rb);
      const mx = Math.max(ra, rb);
      if (mn >= p && mx >= p) {
        if (mn === mx) {
          // across the perforation row: the behind side gets its own copy
          if (isOld(a) && isOld(b)) {
            const ke = addStretch(a + shift, b + shift, sRest[k], sKind[k]);
            if (nMid + 2 < midList.length) { midList[nMid++] = k; midList[nMid++] = ke; }
          }
        } else {
          if (isOld(a)) sA[k] = a + shift;
          if (isOld(b)) sB[k] = b + shift;
          if (mn === p && Math.abs(ra - rb) === 1 && vEdge[(p + 1) * C] >= 0) {
            // keep vEdge pointing at live edges: the (p, p+1) edges now use the new row
          }
        }
      }
    }
    for (let t = 0; t < nTri; t++) {
      if (piece[ta[t]] !== pc) continue;
      if (tq[t] >= p) {
        if (isOld(ta[t])) ta[t] += shift;
        if (isOld(tb[t])) tb[t] += shift;
        if (isOld(tc[t])) tc[t] += shift;
      }
    }
    for (let k = 0; k < nD; k++) {
      if (!dLive[k]) continue;
      const a = d1[k];
      if (piece[a] !== pc) continue;
      const rs = [row[a], row[d2[k]], row[d3[k]], row[d4[k]]];
      const mn = Math.min(rs[0], rs[1], rs[2], rs[3]);
      const mx = Math.max(rs[0], rs[1], rs[2], rs[3]);
      if (mn < p && mx > p) {
        dLive[k] = 0;
      } else if (mn >= p) {
        if (isOld(d1[k])) d1[k] += shift;
        if (isOld(d2[k])) d2[k] += shift;
        if (isOld(d3[k])) d3[k] += shift;
        if (isOld(d4[k])) d4[k] += shift;
      }
    }
    // the vertical edges (p, p+1) now belong to the new row: vEdge still indexes them (ids unchanged)
    // the front piece: rows <= p of the old particles, the whole run that was attached
    for (let i = 0; i < nPart; i++) {
      if (piece[i] === pc && row[i] <= p && !(i >= base && i < base + C)) piece[i] = front;
    }
    // the front piece is free now
    for (let i = 0; i < nPart; i++) {
      if (piece[i] === front) {
        if (kin[i]) {
          kin[i] = 0;
          w[i] = 1;
          const fv = feeding ? P.feedRate * TH : 0;
          v[i * 3 + 1] = fd[1] * fv;
          v[i * 3 + 2] = fd[2] * fv;
        }
        asleep[i] = 0;
        slow[i] = 0;
      }
    }
    // slots: ticket p/R's first row belongs to the new particles
    const kt = p / R;
    for (let c = 0; c < C; c++) slotPart[slotOf(kt, 0, c)] = base + c;
    rowPart[p] = base;
    tears++;
    torn[p] = 1;
    wakeAll(); // the pieces on both sides of a tear may have been asleep, hanging from the slot
    version++;
    // keep a pull on the grab if it is on the front piece (it is: ids unchanged)
    return true;
  }

  function tearAtSlot() {
    const p = nearestSlotPerf(0);
    if (p < 0) return false;
    const ok = tearAt(p);
    if (ok && grabbing === false) {
      // a little tug: the torn run drops away from the slot
      const front = nPieces - 1;
      for (let i = 0; i < nPart; i++) {
        if (piece[i] === front) {
          v[i * 3 + 1] -= 0.18;
          v[i * 3 + 2] += 0.12;
        }
      }
    }
    return ok;
  }

  // ----- grab -----
  function grab(o, d) {
    const h = rayHit(o, d);
    if (!h) return null;
    const { bestT, pts } = h;
    // all must be free paper
    let bigW = 0;
    let bigI = pts[0][0];
    for (let k = 0; k < 3; k++) {
      grabP[k] = pts[k][0];
      grabW[k] = pts[k][1];
      if (pts[k][1] > bigW) { bigW = pts[k][1]; bigI = pts[k][0]; }
    }
    if (kin[bigI]) return null;
    grabbing = true;
    grabRow = row[bigI];
    let gx = 0, gy = 0, gz = 0;
    for (let k = 0; k < 3; k++) {
      gx += grabW[k] * x[grabP[k] * 3]; gy += grabW[k] * x[grabP[k] * 3 + 1]; gz += grabW[k] * x[grabP[k] * 3 + 2];
    }
    grabT[0] = gx; grabT[1] = gy; grabT[2] = gz;
    tugAt[0] = gx; tugAt[1] = gy; tugAt[2] = gz; tugT = time; tugged = false;
    for (let k = 0; k < 3; k++) { asleep[grabP[k]] = 0; slow[grabP[k]] = 0; }
    wakeAll();
    return { t: bestT, row: grabRow, point: [gx, gy, gz], particle: bigI, piece: piece[bigI] };
  }

  // Is there free paper under this ray? { t, particle } or null; changes nothing.
  function pick(o, d) {
    const h = rayHit(o, d);
    if (!h) return null;
    let bi = h.pts[0][0];
    let bw = -1;
    for (let k = 0; k < 3; k++) if (h.pts[k][1] > bw) { bw = h.pts[k][1]; bi = h.pts[k][0]; }
    return kin[bi] ? null : { t: h.bestT, particle: bi };
  }

  function rayHit(o, d) {
    // the nearest triangle hit by the ray (Moller-Trumbore, both sides), else the nearest particle within 1.2 cm
    let bestT = Infinity;
    let bt = -1;
    let bu = 0;
    let bv = 0;
    for (let t = 0; t < nTri; t++) {
      const a = ta[t] * 3;
      const b = tb[t] * 3;
      const c = tc[t] * 3;
      if (kin[ta[t]] && kin[tb[t]] && kin[tc[t]]) continue;
      const e1x = x[b] - x[a], e1y = x[b + 1] - x[a + 1], e1z = x[b + 2] - x[a + 2];
      const e2x = x[c] - x[a], e2y = x[c + 1] - x[a + 1], e2z = x[c + 2] - x[a + 2];
      const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-14) continue;
      const inv = 1 / det;
      const tx = o[0] - x[a], ty = o[1] - x[a + 1], tz = o[2] - x[a + 2];
      const uu = (tx * px + ty * py + tz * pz) * inv;
      if (uu < -0.05 || uu > 1.05) continue;
      const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
      const vv = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
      if (vv < -0.05 || uu + vv > 1.05) continue;
      const tt = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (tt > 0 && tt < bestT) {
        bestT = tt; bt = t; bu = uu; bv = vv;
      }
    }
    let pts = null;
    if (bt >= 0) {
      const wu = Math.min(1, Math.max(0, bu));
      const wv = Math.min(1, Math.max(0, bv));
      let wa = 1 - wu - wv;
      if (wa < 0) wa = 0;
      const sum = wa + wu + wv || 1;
      pts = [[ta[bt], wa / sum], [tb[bt], wu / sum], [tc[bt], wv / sum]];
    } else {
      let bd = 0.012;
      let bi = -1;
      let bpt = 0;
      for (let i = 0; i < nPart; i++) {
        if (kin[i]) continue;
        const rx = x[i * 3] - o[0], ry = x[i * 3 + 1] - o[1], rz = x[i * 3 + 2] - o[2];
        const tt = rx * d[0] + ry * d[1] + rz * d[2];
        if (tt <= 0) continue;
        const cx = rx - d[0] * tt, cy = ry - d[1] * tt, cz = rz - d[2] * tt;
        const dist = hyp(cx, cy, cz);
        if (dist < bd) { bd = dist; bi = i; bpt = tt; }
      }
      if (bi < 0) return null;
      bestT = bpt;
      pts = [[bi, 1], [bi, 0], [bi, 0]];
    }
    return { bestT, pts };
  }

  // The finger's target. A sharp tug (the target moving faster than `tugSpeed` m/s, measured over
  // about 30 ms) tears at the perforation nearest the slot, as a real strip does; a slow pull that
  // pulls the strip taut tears when it stretches (autoTear).
  let tugT = 0;
  let tugged = false;
  const tugAt = [0, 0, 0];
  function drag(target) {
    if (!grabbing) return;
    if (holdId >= 0) {
      const mv = holdPush ? hyp(target[0] - grabT[0], target[2] - grabT[2]) : hyp(target[0] - grabT[0], target[1] - grabT[1], target[2] - grabT[2]);
      grabT[0] = target[0]; grabT[1] = target[1]; grabT[2] = target[2];
      if (mv > P.holdQuietMove) {
        // the hand moves: its particle wakes, and the paper wakes from there as it is pulled (not the whole pile)
        holdQuiet = 0;
        dormant = false;
        const h3 = holdId * 3;
        if (asleep[holdId]) { asleep[holdId] = 0; slow[holdId] = 0; xr[h3] = x[h3]; xr[h3 + 1] = x[h3 + 1]; xr[h3 + 2] = x[h3 + 2]; }
      }
      return;
    }
    grabT[0] = target[0]; grabT[1] = target[1]; grabT[2] = target[2];
    const dt = time - tugT;
    if (dt >= 0.03) {
      const sp = hyp(target[0] - tugAt[0], target[1] - tugAt[1], target[2] - tugAt[2]) / dt;
      tugAt[0] = target[0]; tugAt[1] = target[1]; tugAt[2] = target[2]; tugT = time;
      if (dt < 0.2 && sp > P.tugSpeed && P.autoTear && !tugged) {
        const p = nearestSlotPerf(Math.min(grabRow, rowsCreated));
        if (p >= 0 && tearAt(p)) { stats.tornAuto++; stats.tugs++; tugged = true; }
      }
    }
  }

  function release() {
    if (holdId >= 0) {
      const h = holdId, h3 = h * 3;
      w[h] = 1;
      // let go: it keeps the hand's motion, but a flick does not throw it across the room (and pushed paper
      // stops almost where the fingertip left it)
      const cap = holdPush ? P.pushThrow : P.holdThrow;
      const sp = hyp(v[h3], v[h3 + 1], v[h3 + 2]);
      if (sp > cap) { const k = cap / sp; v[h3] *= k; v[h3 + 1] *= k; v[h3 + 2] *= k; }
      const pc = piece[h];
      for (let i = 0; i < nPart; i++) {
        if (piece[i] !== pc || kin[i]) continue;
        const i3 = i * 3;
        const s2 = hyp(v[i3], v[i3 + 1], v[i3 + 2]);
        if (s2 > cap) { const k = cap / s2; v[i3] *= k; v[i3 + 1] *= k; v[i3 + 2] *= k; }
      }
      holdId = -1;
      holdPush = false;
      fastUntil = time + 3;
      wakeAll();
    }
    grabbing = false;
    grabP[0] = grabP[1] = grabP[2] = -1;
  }

  // The grab becomes a hold: the paper is off the machine, so the finger carries it. The particle the
  // finger has (or, if that is still on the stub in the slot, the torn end of the newest free piece
  // nearest to it) gets infinite mass and follows the finger; the rest of its piece hangs from it.
  // Returns the held particle, or -1.
  // hold({ push: true }): a push instead (CONTRACT 42). The finger moves its particle over the floor in x and z
  // only; the particle keeps its mass and its own height (it rests on the floor or on the paper under it,
  // pressed down a little), so the paper slides and bunches with the fingertip instead of being lifted.
  function hold(o) {
    if (!grabbing) return -1;
    if (holdId >= 0) return holdId;
    const push = !!(o && o.push);
    let best = grabP[0];
    let bw = -1;
    for (let k = 0; k < 3; k++) if (grabW[k] > bw) { bw = grabW[k]; best = grabP[k]; }
    if (best < 0) return -1;
    if (kin[best] || piece[best] === attached) {
      // the finger is on the stub: take the torn end just below it
      const g = grabPoint();
      let bd = Infinity;
      let bi = -1;
      for (let i = 0; i < nPart; i++) {
        if (kin[i] || piece[i] === attached) continue;
        const d = hyp(x[i * 3] - g[0], x[i * 3 + 1] - g[1], x[i * 3 + 2] - g[2]);
        if (d < bd) { bd = d; bi = i; }
      }
      if (bi < 0 || bd > TH * 1.5) return -1;
      best = bi;
    }
    holdId = best;
    holdCol = best % C;
    holdPush = push;
    w[best] = push ? 1 : 0;
    pushTop = x[best * 3 + 1] + P.pushRise;
    const b3 = best * 3;
    holdPos[0] = x[b3]; holdPos[1] = x[b3 + 1]; holdPos[2] = x[b3 + 2];
    grabRow = row[best];
    holdQuiet = 0;
    wakeAll();
    return best;
  }

  function wakePiece(pc) {
    for (let i = 0; i < nPart; i++) {
      if (piece[i] !== pc || !asleep[i]) continue;
      asleep[i] = 0;
      slow[i] = 0;
      xr[i * 3] = x[i * 3]; xr[i * 3 + 1] = x[i * 3 + 1]; xr[i * 3 + 2] = x[i * 3 + 2];
    }
  }

  // the held point has caught up with a finger that is holding still
  function holdStill() {
    return holdId >= 0 && holdQuiet > P.sleepSteps && hyp(grabT[0] - holdPos[0], holdPush ? 0 : grabT[1] - holdPos[1], grabT[2] - holdPos[2]) < 1e-4;
  }

  // No point of the held piece can be farther from the hand than the paper between them is long
  // (a long-range attachment: the hanging paper does not stretch like rubber under its own weight).
  function solveTethers() {
    const h = holdId;
    const pc = piece[h];
    const hr = row[h];
    const hx = holdPos[0], hy = holdPos[1], hz = holdPos[2];
    for (let i = 0; i < nPart; i++) {
      if (piece[i] !== pc || i === h || kin[i]) continue;
      const along = (row[i] - hr) * dr;
      const across = ((i % C) - holdCol) * dx;
      const r = Math.sqrt(along * along + across * across);
      const i3 = i * 3;
      const ex = x[i3] - hx, ey = x[i3 + 1] - hy, ez = x[i3 + 2] - hz;
      const d2 = ex * ex + ey * ey + ez * ez;
      if (d2 <= r * r) continue;
      if (asleep[i]) { asleep[i] = 0; slow[i] = 0; xr[i3] = x[i3]; xr[i3 + 1] = x[i3 + 1]; xr[i3 + 2] = x[i3 + 2]; }
      const k = r / Math.sqrt(d2);
      x[i3] = hx + ex * k; x[i3 + 1] = hy + ey * k; x[i3 + 2] = hz + ez * k;
    }
  }

  // a push: the fingertip's point is where the finger has it across the floor; its height is the paper's own
  function pushSnap() {
    const h3 = holdId * 3;
    x[h3] = holdPos[0]; x[h3 + 2] = holdPos[2];
    if (x[h3 + 1] > pushTop) x[h3 + 1] = pushTop;
    if (x[h3 + 1] + P.pushRise < pushTop) pushTop = x[h3 + 1] + P.pushRise;
    holdPos[1] = x[h3 + 1];
  }

  function grabPoint() {
    if (!grabbing) return null;
    if (holdId >= 0) return [holdPos[0], holdPos[1], holdPos[2]];
    let gx = 0, gy = 0, gz = 0;
    for (let k = 0; k < 3; k++) {
      gx += grabW[k] * x[grabP[k] * 3]; gy += grabW[k] * x[grabP[k] * 3 + 1]; gz += grabW[k] * x[grabP[k] * 3 + 2];
    }
    return [gx, gy, gz];
  }

  // ----- the solver -----
  function updateNormals() {
    for (let i = 0; i < nPart * 3; i++) pn[i] = 0;
    for (let t = 0; t < nTri; t++) {
      const a = ta[t] * 3, b = tb[t] * 3, c = tc[t] * 3;
      const e1x = x[b] - x[a], e1y = x[b + 1] - x[a + 1], e1z = x[b + 2] - x[a + 2];
      const e2x = x[c] - x[a], e2y = x[c + 1] - x[a + 1], e2z = x[c + 2] - x[a + 2];
      const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      pn[a] += nx; pn[a + 1] += ny; pn[a + 2] += nz;
      pn[b] += nx; pn[b + 1] += ny; pn[b + 2] += nz;
      pn[c] += nx; pn[c + 1] += ny; pn[c + 2] += nz;
    }
    for (let i = 0; i < nPart; i++) {
      const l = hyp(pn[i * 3], pn[i * 3 + 1], pn[i * 3 + 2]);
      if (l > 1e-20) { pn[i * 3] /= l; pn[i * 3 + 1] /= l; pn[i * 3 + 2] /= l; }
    }
  }

  const tN = new Float64Array(maxTri * 4); // per triangle: unit normal and plane offset
  const tCen = new Float64Array(maxTri * 3);
  const tE = new Float64Array(maxTri * 9); // a, e1, e2
  const tD = new Float64Array(maxTri * 4); // d00, d01, d11, 1/den
  let gatherK = 2;
  let chainCount = 0;
  function gather(i, qn, px, py, pz, vx, vy, vz, rLo, rHi) {
    const inv = 1 / CELL;
    const reach0 = P.thickness + P.candMargin;
    const sw = P.dt * (gatherK + 0.3);
    const sx = vx * sw, sy = vy * sw, sz = vz * sw;
    const reach = reach0 + hyp(sx, sy, sz);
    const x0 = Math.floor((px + Math.min(0, sx) - reach0) * inv), x1 = Math.floor((px + Math.max(0, sx) + reach0) * inv);
    const y0 = Math.floor((py + Math.min(0, sy) - reach0) * inv), y1 = Math.floor((py + Math.max(0, sy) + reach0) * inv);
    const z0 = Math.floor((pz + Math.min(0, sz) - reach0) * inv), z1 = Math.floor((pz + Math.max(0, sz) + reach0) * inv);
    stamp++;
    for (let iz = z0; iz <= z1; iz++) for (let iy = y0; iy <= y1; iy++) for (let ix = x0; ix <= x1; ix++) {
      const h = (Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)) & (HS - 1);
      for (let e = head[h]; e >= 0; e = entNext[e]) {
        const t = entTri[e];
        if (triStamp[t] === stamp) continue;
        triStamp[t] = stamp;
        chainCount++;
        const qr = tq[t];
        if (rHi >= qr - 1 && rLo <= qr + 2) continue;
        const t4 = t * 4;
        const dd = px * tN[t4] + py * tN[t4 + 1] + pz * tN[t4 + 2] - tN[t4 + 3];
        if (dd > reach || dd < -reach) continue;
        const t9 = t * 9, t4d = t * 4;
        const dpx = px - tE[t9], dpy = py - tE[t9 + 1], dpz = pz - tE[t9 + 2];
        const d20 = dpx * tE[t9 + 3] + dpy * tE[t9 + 4] + dpz * tE[t9 + 5];
        const d21 = dpx * tE[t9 + 6] + dpy * tE[t9 + 7] + dpz * tE[t9 + 8];
        const idn = tD[t4d + 3];
        const bv = (tD[t4d + 2] * d20 - tD[t4d + 1] * d21) * idn;
        const bw = (tD[t4d] * d21 - tD[t4d + 1] * d20) * idn;
        const tol = -P.candTol - reach * 60;
        if (bv < tol || bw < tol || 1 - bv - bw < tol) continue;
        if (nCand >= candP.length) continue;
        candP[nCand] = i;
        candQ[nCand] = qn;
        candT[nCand++] = t;
      }
    }
  }

  let candCountdown = 0;
  function buildCandidates(K) {
    head.fill(-1);
    let ne = 0;
    const margin = P.thickness * 0.5 + 0.0008;
    const inv = 1 / CELL;
    const cap = entTri.length;
    for (let t = 0; t < nTri; t++) {
      const a = ta[t] * 3, b = tb[t] * 3, c = tc[t] * 3;
      const e1x = x[b] - x[a], e1y = x[b + 1] - x[a + 1], e1z = x[b + 2] - x[a + 2];
      const e2x = x[c] - x[a], e2y = x[c + 1] - x[a + 1], e2z = x[c + 2] - x[a + 2];
      let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (nl > 1e-14) { nx /= nl; ny /= nl; nz /= nl; }
      tN[t * 4] = nx; tN[t * 4 + 1] = ny; tN[t * 4 + 2] = nz; tN[t * 4 + 3] = nx * x[a] + ny * x[a + 1] + nz * x[a + 2];
      {
        const d00 = e1x * e1x + e1y * e1y + e1z * e1z, d01 = e1x * e2x + e1y * e2y + e1z * e2z, d11 = e2x * e2x + e2y * e2y + e2z * e2z;
        const den = d00 * d11 - d01 * d01;
        tD[t * 4] = d00; tD[t * 4 + 1] = d01; tD[t * 4 + 2] = d11; tD[t * 4 + 3] = den > 1e-20 ? 1 / den : 0;
        const t9 = t * 9;
        tE[t9] = x[a]; tE[t9 + 1] = x[a + 1]; tE[t9 + 2] = x[a + 2];
        tE[t9 + 3] = e1x; tE[t9 + 4] = e1y; tE[t9 + 5] = e1z;
        tE[t9 + 6] = e2x; tE[t9 + 7] = e2y; tE[t9 + 8] = e2z;
      }
      tCen[t * 3] = (x[a] + x[b] + x[c]) / 3; tCen[t * 3 + 1] = (x[a + 1] + x[b + 1] + x[c + 1]) / 3; tCen[t * 3 + 2] = (x[a + 2] + x[b + 2] + x[c + 2]) / 3;
      if (kin[ta[t]] && kin[tb[t]] && kin[tc[t]]) continue;
      let mg = margin;
      if (K > 1) {
        const sa2 = v[a] * v[a] + v[a + 1] * v[a + 1] + v[a + 2] * v[a + 2];
        const sb2 = v[b] * v[b] + v[b + 1] * v[b + 1] + v[b + 2] * v[b + 2];
        const sc2 = v[c] * v[c] + v[c + 1] * v[c + 1] + v[c + 2] * v[c + 2];
        mg += Math.sqrt(Math.max(sa2, sb2, sc2)) * P.dt * (K - 1);
      }
      const minx = Math.min(x[a], x[b], x[c]) - mg, maxx = Math.max(x[a], x[b], x[c]) + mg;
      const miny = Math.min(x[a + 1], x[b + 1], x[c + 1]) - mg, maxy = Math.max(x[a + 1], x[b + 1], x[c + 1]) + mg;
      const minz = Math.min(x[a + 2], x[b + 2], x[c + 2]) - mg, maxz = Math.max(x[a + 2], x[b + 2], x[c + 2]) + mg;
      const x0 = Math.floor(minx * inv), x1 = Math.floor(maxx * inv);
      const y0 = Math.floor(miny * inv), y1 = Math.floor(maxy * inv);
      const z0 = Math.floor(minz * inv), z1 = Math.floor(maxz * inv);
      for (let iz = z0; iz <= z1; iz++) for (let iy = y0; iy <= y1; iy++) for (let ix = x0; ix <= x1; ix++) {
        if (ne >= cap) continue;
        const h = (Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)) & (HS - 1);
        entTri[ne] = t;
        entNext[ne] = head[h];
        head[h] = ne++;
      }
    }
    nCand = 0;
    gatherK = K;
    for (let i = 0; i < nPart; i++) {
      if (kin[i] || asleep[i]) continue;
      const i3 = i * 3;
      gather(i, -1, x[i3], x[i3 + 1], x[i3 + 2], v[i3], v[i3 + 1], v[i3 + 2], row[i], row[i]);
    }
    for (let m = 0; m < nMid; m++) {
      const e = midList[m];
      const p = sA[e], q = sB[e];
      if ((kin[p] && kin[q]) || (asleep[p] && asleep[q])) continue;
      const p3 = p * 3, q3 = q * 3;
      gather(p, q, (x[p3] + x[q3]) * 0.5, (x[p3 + 1] + x[q3 + 1]) * 0.5, (x[p3 + 2] + x[q3 + 2]) * 0.5,
        (v[p3] + v[q3]) * 0.5, (v[p3 + 1] + v[q3 + 1]) * 0.5, (v[p3 + 2] + v[q3 + 2]) * 0.5, Math.min(row[p], row[q]), Math.max(row[p], row[q]));
    }
    stats.cand = nCand;
    stats.chain = chainCount; chainCount = 0;
    stats.entries = ne;
  }

  const tmp = new Float64Array(12);

  function solveDihedral(k, invdt2) {
    const a = d1[k], b = d2[k], c3 = d3[k], c4 = d4[k];
    if (asleep[a] && asleep[b] && asleep[c3] && asleep[c4]) return;
    const a3 = a * 3, b3 = b * 3, c33 = c3 * 3, c43 = c4 * 3;
    const ex = x[b3] - x[a3], ey = x[b3 + 1] - x[a3 + 1], ez = x[b3 + 2] - x[a3 + 2];
    const le = hyp(ex, ey, ez);
    if (le < 1e-9) return;
    const u3x = x[c33] - x[a3], u3y = x[c33 + 1] - x[a3 + 1], u3z = x[c33 + 2] - x[a3 + 2];
    const u4x = x[c43] - x[a3], u4y = x[c43 + 1] - x[a3 + 1], u4z = x[c43 + 2] - x[a3 + 2];
    // na = e x u3, nb = u4 x e
    const nax = ey * u3z - ez * u3y, nay = ez * u3x - ex * u3z, naz = ex * u3y - ey * u3x;
    const nbx = u4y * ez - u4z * ey, nby = u4z * ex - u4x * ez, nbz = u4x * ey - u4y * ex;
    const A = nax * nax + nay * nay + naz * naz;
    const B = nbx * nbx + nby * nby + nbz * nbz;
    if (A < 1e-16 || B < 1e-16) return;
    const la = Math.sqrt(A), lb = Math.sqrt(B);
    const dotn = (nax * nbx + nay * nby + naz * nbz) / (la * lb);
    const cx = nay * nbz - naz * nby, cy = naz * nbx - nax * nbz, cz = nax * nby - nay * nbx;
    const sn = (cx * ex + cy * ey + cz * ez) / (le * la * lb);
    const theta = Math.atan2(sn, dotn);
    const kind = dKind[k];
    const rest = kind === 1 ? dBase[k] * memScale : 0;
    let C0 = theta - rest;
    if (C0 > Math.PI) C0 -= TAU; else if (C0 < -Math.PI) C0 += TAU;
    // gradients (negated formulas, verified against finite differences)
    const k3 = le / A, k4 = le / B;
    const e_u3 = ex * (x[c33] - x[b3]) + ey * (x[c33 + 1] - x[b3 + 1]) + ez * (x[c33 + 2] - x[b3 + 2]);
    const e_u4 = ex * (x[c43] - x[b3]) + ey * (x[c43 + 1] - x[b3 + 1]) + ez * (x[c43 + 2] - x[b3 + 2]);
    const f_u3 = ex * u3x + ey * u3y + ez * u3z;
    const f_u4 = ex * u4x + ey * u4y + ez * u4z;
    const k1a = e_u3 / (le * A), k1b = e_u4 / (le * B);
    const k2a = f_u3 / (le * A), k2b = f_u4 / (le * B);
    const g3x = -nax * k3, g3y = -nay * k3, g3z = -naz * k3;
    const g4x = -nbx * k4, g4y = -nby * k4, g4z = -nbz * k4;
    const g1x = -(k1a * nax + k1b * nbx), g1y = -(k1a * nay + k1b * nby), g1z = -(k1a * naz + k1b * nbz);
    const g2x = (k2a * nax + k2b * nbx), g2y = (k2a * nay + k2b * nby), g2z = (k2a * naz + k2b * nbz);
    const s1 = w[a] * (g1x * g1x + g1y * g1y + g1z * g1z) + w[b] * (g2x * g2x + g2y * g2y + g2z * g2z) +
      w[c3] * (g3x * g3x + g3y * g3y + g3z * g3z) + w[c4] * (g4x * g4x + g4y * g4y + g4z * g4z);
    // a creased perforation in the hand keeps a little more of its fold (the held strip hangs in a loose zigzag)
    const at = (kind === 1 && holdId >= 0 && !holdPush && piece[a] === piece[holdId] ? alphaD[1] * P.holdHinge : alphaD[kind]) * invdt2;
    const dl = (-C0 - at * dLam[k]) / (s1 + at);
    dLam[k] += dl;
    x[a3] += w[a] * g1x * dl; x[a3 + 1] += w[a] * g1y * dl; x[a3 + 2] += w[a] * g1z * dl;
    x[b3] += w[b] * g2x * dl; x[b3 + 1] += w[b] * g2y * dl; x[b3 + 2] += w[b] * g2z * dl;
    x[c33] += w[c3] * g3x * dl; x[c33 + 1] += w[c3] * g3y * dl; x[c33 + 2] += w[c3] * g3z * dl;
    x[c43] += w[c4] * g4x * dl; x[c43 + 1] += w[c4] * g4y * dl; x[c43 + 2] += w[c4] * g4z * dl;
  }

  // A point against a triangle (with the paper's thickness). The point is particle `p`, or, when `q` >= 0,
  // the middle of the edge p-q (the sheet's boundary lines are sampled there too: where two sheets
  // cross, the line they cross along ends on a boundary, so vertices plus boundary midpoints catch it).
  function contactPt(p, q, t, muP) {
    const a = ta[t], b = tb[t], c = tc[t];
    const mid = q >= 0;
    if (asleep[p] && (!mid || asleep[q]) && asleep[a] && asleep[b] && asleep[c]) return;
    const a3 = a * 3, b3 = b * 3, c3 = c * 3, p3 = p * 3, q3 = mid ? q * 3 : p3;
    const op = p3, oq = q3;
    const wA = mid ? 0.5 : 1, wB = mid ? 0.5 : 0;
    const px = wA * x[p3] + wB * x[q3], py = wA * x[p3 + 1] + wB * x[q3 + 1], pz = wA * x[p3 + 2] + wB * x[q3 + 2];
    const e1x = x[b3] - x[a3], e1y = x[b3 + 1] - x[a3 + 1], e1z = x[b3 + 2] - x[a3 + 2];
    const e2x = x[c3] - x[a3], e2y = x[c3 + 1] - x[a3 + 1], e2z = x[c3 + 2] - x[a3 + 2];
    let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const nl = hyp(nx, ny, nz);
    if (nl < 1e-14) return;
    nx /= nl; ny /= nl; nz /= nl;
    const dpx = px - x[a3], dpy = py - x[a3 + 1], dpz = pz - x[a3 + 2];
    const d = dpx * nx + dpy * ny + dpz * nz;
    const th = P.thickness;
    if (d > 0.012 || d < -0.012) return;
    const qx = dpx - d * nx, qy = dpy - d * ny, qz = dpz - d * nz;
    const d00 = e1x * e1x + e1y * e1y + e1z * e1z;
    const d01 = e1x * e2x + e1y * e2y + e1z * e2z;
    const d11 = e2x * e2x + e2y * e2y + e2z * e2z;
    const d20 = qx * e1x + qy * e1y + qz * e1z;
    const d21 = qx * e2x + qy * e2y + qz * e2z;
    const den = d00 * d11 - d01 * d01;
    if (den < 1e-20) return;
    let bv = (d11 * d20 - d01 * d21) / den;
    let bw = (d00 * d21 - d01 * d20) / den;
    let bu = 1 - bv - bw;
    const eps = P.contactEps;
    if (bu < -eps || bv < -eps || bw < -eps) return;
    // which side was it on at the start of the substep
    const oa = a * 3, ob = b * 3, oc = c * 3;
    const o1x = xo[ob] - xo[oa], o1y = xo[ob + 1] - xo[oa + 1], o1z = xo[ob + 2] - xo[oa + 2];
    const o2x = xo[oc] - xo[oa], o2y = xo[oc + 1] - xo[oa + 1], o2z = xo[oc + 2] - xo[oa + 2];
    const mx = o1y * o2z - o1z * o2y, my = o1z * o2x - o1x * o2z, mz = o1x * o2y - o1y * o2x;
    const ml = hyp(mx, my, mz);
    let side;
    if (ml > 1e-14) {
      const opx = wA * xo[op] + wB * xo[oq], opy = wA * xo[op + 1] + wB * xo[oq + 1], opz = wA * xo[op + 2] + wB * xo[oq + 2];
      const dOld = ((opx - xo[oa]) * mx + (opy - xo[oa + 1]) * my + (opz - xo[oa + 2]) * mz) / ml;
      side = dOld > 1e-7 ? 1 : dOld < -1e-7 ? -1 : d >= 0 ? 1 : -1;
    } else side = d >= 0 ? 1 : -1;
    const pen = th - side * d;
    if (pen <= 0) return;
    if (bu < 0) bu = 0;
    if (bv < 0) bv = 0;
    if (bw < 0) bw = 0;
    const bs = bu + bv + bw || 1;
    bu /= bs; bv /= bs; bw /= bs;
    const wpA = w[p], wpB = mid ? w[q] : 0, wa = w[a], wb = w[b], wc = w[c];
    const denom = wA * wA * wpA + wB * wB * wpB + bu * bu * wa + bv * bv * wb + bw * bw * wc;
    if (denom < 1e-12) return;
    const lam = (mid ? P.midStrength : 1) * pen / denom;
    const sx = side * nx, sy = side * ny, sz = side * nz;
    cn[p3] += wA * sx; cn[p3 + 1] += wA * sy; cn[p3 + 2] += wA * sz;
    if (mid) { cn[q3] += wB * sx; cn[q3 + 1] += wB * sy; cn[q3 + 2] += wB * sz; }
    cn[a3] -= sx * bu; cn[a3 + 1] -= sy * bu; cn[a3 + 2] -= sz * bu;
    cn[b3] -= sx * bv; cn[b3 + 1] -= sy * bv; cn[b3 + 2] -= sz * bv;
    cn[c3] -= sx * bw; cn[c3 + 1] -= sy * bw; cn[c3 + 2] -= sz * bw;
    x[p3] += wpA * wA * lam * sx; x[p3 + 1] += wpA * wA * lam * sy; x[p3 + 2] += wpA * wA * lam * sz;
    if (mid) { x[q3] += wpB * wB * lam * sx; x[q3 + 1] += wpB * wB * lam * sy; x[q3 + 2] += wpB * wB * lam * sz; }
    x[a3] -= wa * bu * lam * sx; x[a3 + 1] -= wa * bu * lam * sy; x[a3 + 2] -= wa * bu * lam * sz;
    x[b3] -= wb * bv * lam * sx; x[b3 + 1] -= wb * bv * lam * sy; x[b3 + 2] -= wb * bv * lam * sz;
    x[c3] -= wc * bw * lam * sx; x[c3 + 1] -= wc * bw * lam * sy; x[c3 + 2] -= wc * bw * lam * sz;
    // friction: the point's motion relative to the triangle's, along the surface
    const rx = (wA * (x[p3] - xo[op]) + wB * (x[q3] - xo[oq])) - (bu * (x[a3] - xo[oa]) + bv * (x[b3] - xo[ob]) + bw * (x[c3] - xo[oc]));
    const ry = (wA * (x[p3 + 1] - xo[op + 1]) + wB * (x[q3 + 1] - xo[oq + 1])) - (bu * (x[a3 + 1] - xo[oa + 1]) + bv * (x[b3 + 1] - xo[ob + 1]) + bw * (x[c3 + 1] - xo[oc + 1]));
    const rz = (wA * (x[p3 + 2] - xo[op + 2]) + wB * (x[q3 + 2] - xo[oq + 2])) - (bu * (x[a3 + 2] - xo[oa + 2]) + bv * (x[b3 + 2] - xo[ob + 2]) + bw * (x[c3 + 2] - xo[oc + 2]));
    const rn = rx * nx + ry * ny + rz * nz;
    const tx = rx - rn * nx, ty = ry - rn * ny, tz = rz - rn * nz;
    const tl = hyp(tx, ty, tz);
    if (tl > 1e-12) {
      const f = Math.min(1, (muP * pen) / tl) / denom;
      x[p3] -= wpA * wA * f * tx; x[p3 + 1] -= wpA * wA * f * ty; x[p3 + 2] -= wpA * wA * f * tz;
      if (mid) { x[q3] -= wpB * wB * f * tx; x[q3 + 1] -= wpB * wB * f * ty; x[q3 + 2] -= wpB * wB * f * tz; }
      x[a3] += wa * bu * f * tx; x[a3 + 1] += wa * bu * f * ty; x[a3 + 2] += wa * bu * f * tz;
      x[b3] += wb * bv * f * tx; x[b3 + 1] += wb * bv * f * ty; x[b3 + 2] += wb * bv * f * tz;
      x[c3] += wc * bw * f * tx; x[c3 + 1] += wc * bw * f * ty; x[c3 + 2] += wc * bw * f * tz;
    }
  }

  function collideWorld() {
    const fy = P.floorY + P.thickness * 0.5;
    const fz = P.faceZ + P.thickness * 0.5;
    const gz = P.frontZ - P.thickness * 0.5;
    const hp = holdId >= 0 ? piece[holdId] : -1;
    for (let i = 0; i < nPart; i++) {
      if (kin[i] || (asleep[i] && piece[i] !== hp)) continue; // (in the hand a sleeper can be pulled: it still meets the floor)
      const i3 = i * 3;
      if (x[i3 + 2] > gz) {
        // the glass: the paper bunches up against it instead of coming out at the viewer
        const pen = x[i3 + 2] - gz;
        x[i3 + 2] = gz;
        cn[i3 + 2] -= 1;
        const tx = x[i3] - xo[i3], ty = x[i3 + 1] - xo[i3 + 1];
        const tl = hyp(tx, ty);
        if (tl > 1e-12) {
          const f = Math.min(1, (P.frictionWall * pen) / tl);
          x[i3] -= tx * f; x[i3 + 1] -= ty * f;
        }
      }
      if (x[i3 + 1] < fy) {
        const pen = fy - x[i3 + 1];
        x[i3 + 1] = fy;
        cn[i3 + 1] += 1;
        const tx = x[i3] - xo[i3], tz = x[i3 + 2] - xo[i3 + 2];
        const tl = hyp(tx, tz);
        if (tl > 1e-12) {
          const f = Math.min(1, (P.frictionFloor * pen) / tl);
          x[i3] -= tx * f; x[i3 + 2] -= tz * f;
        }
      }
      if (x[i3 + 2] < fz && row[i] >= 0) {
        const pen = fz - x[i3 + 2];
        x[i3 + 2] = fz;
        cn[i3 + 2] += 1;
        const tx = x[i3] - xo[i3], ty = x[i3 + 1] - xo[i3 + 1];
        const tl = hyp(tx, ty);
        if (tl > 1e-12) {
          const f = Math.min(1, (P.frictionWall * pen) / tl);
          x[i3] -= tx * f; x[i3 + 1] -= ty * f;
        }
      }
    }
  }

  function solveStretch(invdt2) {
    const hp = holdId >= 0 ? piece[holdId] : -1;
    for (let k = 0; k < nS; k++) {
      if (!sLive[k]) continue;
      const a = sA[k], b = sB[k];
      if (asleep[a] && asleep[b]) continue;
      const a3 = a * 3, b3 = b * 3;
      const ddx = x[a3] - x[b3], ddy = x[a3 + 1] - x[b3 + 1], ddz = x[a3 + 2] - x[b3 + 2];
      const l = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz);
      if (l < 1e-12) continue;
      const ws = w[a] + w[b];
      if (ws === 0) continue;
      // (the softer edges by a perforation are the weak link a tug tears at the slot; torn off and in the hand, paper is paper)
      const at = alphaS[sKind[k] && piece[a] !== hp ? 1 : 0] * invdt2;
      const dl = (-(l - sRest[k]) - at * sLam[k]) / (ws + at);
      sLam[k] += dl;
      const cc = dl / l;
      x[a3] += w[a] * cc * ddx; x[a3 + 1] += w[a] * cc * ddy; x[a3 + 2] += w[a] * cc * ddz;
      x[b3] -= w[b] * cc * ddx; x[b3 + 1] -= w[b] * cc * ddy; x[b3 + 2] -= w[b] * cc * ddz;
    }
  }

  function substep(ds) {
    const invdt2 = 1 / (ds * ds);
    const g = P.gravity;
    const kN = 1 - Math.exp(-P.airNormal * ds);
    const kT = Math.exp(-P.airTangent * ds);
    const vCap2 = P.maxSpeed * P.maxSpeed;
    // feeder moves, then predict
    for (let i = 0; i < nPart * 3; i++) { xo[i] = x[i]; cn[i] = 0; }
    stepFeeder(ds);
    for (let i = 0; i < nPart; i++) {
      const i3 = i * 3;
      if (kin[i] || asleep[i]) continue;
      let vx = v[i3] * kT, vy = v[i3 + 1] * kT - g * ds, vz = v[i3 + 2] * kT;
      const nx = pn[i3], ny = pn[i3 + 1], nz = pn[i3 + 2];
      const vn = vx * nx + vy * ny + vz * nz;
      vx -= nx * vn * kN; vy -= ny * vn * kN; vz -= nz * vn * kN;
      const s2 = vx * vx + vy * vy + vz * vz;
      if (s2 > vCap2) { const k = Math.sqrt(vCap2 / s2); vx *= k; vy *= k; vz *= k; }
      v[i3] = vx; v[i3 + 1] = vy; v[i3 + 2] = vz;
      vp[i3] = vx; vp[i3 + 1] = vy; vp[i3 + 2] = vz;
      x[i3] += vx * ds; x[i3 + 1] += vy * ds; x[i3 + 2] += vz * ds;
    }
    // kinematic rows: their old positions are what the feeder just set; velocity from the step
    for (let k = 0; k < nS; k++) sLam[k] = 0;
    for (let k = 0; k < nD; k++) dLam[k] = 0;
    // the finger: a hold carries its particle; a grab on paper still in the machine pulls softly
    if (holdId >= 0 && !(asleep[holdId] && holdStill())) {
      const k = 1 - Math.exp(-ds / P.holdTau);
      const h3 = holdId * 3;
      if (holdPush) holdPos[1] = grabT[1] = x[h3 + 1]; // a push: the paper's own height, not the finger's
      let ddx = (grabT[0] - holdPos[0]) * k, ddy = (grabT[1] - holdPos[1]) * k, ddz = (grabT[2] - holdPos[2]) * k;
      const dl = hyp(ddx, ddy, ddz);
      const maxStep = P.holdSpeed * ds;
      if (dl > maxStep) { const s = maxStep / dl; ddx *= s; ddy *= s; ddz *= s; }
      holdPos[0] += ddx; holdPos[1] += ddy; holdPos[2] += ddz;
      if (dl < 2e-6) { holdPos[0] = grabT[0]; holdPos[1] = grabT[1]; holdPos[2] = grabT[2]; }
      x[h3] = holdPos[0]; x[h3 + 2] = holdPos[2];
      if (holdPush) x[h3 + 1] -= P.pushPress * g * ds * ds; // the fingertip presses down
      else x[h3 + 1] = holdPos[1];
      asleep[holdId] = 0;
    } else if (grabbing) {
      let cx = 0, cy = 0, cz = 0, wEff = 0;
      for (let k = 0; k < 3; k++) {
        const id = grabP[k];
        cx += grabW[k] * x[id * 3]; cy += grabW[k] * x[id * 3 + 1]; cz += grabW[k] * x[id * 3 + 2];
        wEff += grabW[k] * grabW[k] * w[id];
      }
      let ddx = grabT[0] - cx, ddy = grabT[1] - cy, ddz = grabT[2] - cz;
      const dl = hyp(ddx, ddy, ddz);
      const maxStep = P.grabSpeed * ds;
      if (dl > maxStep) { const s = maxStep / dl; ddx *= s; ddy *= s; ddz *= s; }
      const at = P.grabCompliance * invdt2;
      const fac = 1 / (wEff + at);
      for (let k = 0; k < 3; k++) {
        const id = grabP[k];
        if (grabW[k] === 0) continue;
        x[id * 3] += w[id] * grabW[k] * ddx * fac;
        x[id * 3 + 1] += w[id] * grabW[k] * ddy * fac;
        x[id * 3 + 2] += w[id] * grabW[k] * ddz * fac;
      }
    }
    // bending first, then contacts, then stretch last (so the paper never ends a substep stretched)
    if (!P.noBend) for (let k = 0; k < nD; k++) if (dLive[k]) solveDihedral(k, invdt2);
    const muP = P.frictionPaper;
    if (!P.noPaperContact) for (let k = 0; k < nCand; k++) contactPt(candP[k], candQ[k], candT[k], muP);
    collideWorld();
    for (let it = 0; it < P.stretchIters; it++) { solveStretch(invdt2); if (holdPush) pushSnap(); }
    // the hand's tethers: the hanging paper does not stretch like rubber under its own weight
    if (holdId >= 0 && P.tethers) solveTethers();
    // card stock bends little inside a ticket: a second pass of the in-ticket bending after the stretch and contacts
    for (let it = 1; it < P.bendIters; it++) if (!P.noBend) for (let k = 0; k < nD; k++) if (dLive[k] && dKind[k] !== 1) solveDihedral(k, invdt2);
    collideWorld();
    if (holdId >= 0 && !asleep[holdId]) {
      if (holdPush) pushSnap();
      else { const h3 = holdId * 3; x[h3] = holdPos[0]; x[h3 + 1] = holdPos[1]; x[h3 + 2] = holdPos[2]; }
    }
    // velocities, sleeping and waking
    const inv = 1 / ds;
    let maxV = 0;
    for (let i = 0; i < nPart; i++) {
      const i3 = i * 3;
      const mx = x[i3] - xo[i3], my = x[i3 + 1] - xo[i3 + 1], mz = x[i3 + 2] - xo[i3 + 2];
      if (kin[i]) { v[i3] = mx * inv; v[i3 + 1] = my * inv; v[i3 + 2] = mz * inv; slow[i] = 0; continue; }
      if (asleep[i]) {
        if (mx * mx + my * my + mz * mz > 1e-11) { woke[i] = 1; v[i3] = mx * inv; v[i3 + 1] = my * inv; v[i3 + 2] = mz * inv; }
        continue;
      }
      v[i3] = mx * inv; v[i3 + 1] = my * inv; v[i3 + 2] = mz * inv;
      const cl = hyp(cn[i3], cn[i3 + 1], cn[i3 + 2]);
      if (cl > 1e-9) {
        touch[i] = 1;
        const nx = cn[i3] / cl, ny = cn[i3 + 1] / cl, nz = cn[i3 + 2] / cl;
        const vn = v[i3] * nx + v[i3 + 1] * ny + v[i3 + 2] * nz;
        const vpn = vp[i3] * nx + vp[i3 + 1] * ny + vp[i3 + 2] * nz;
        const lim = vpn > 0 ? vpn : 0;
        if (vn > lim) {
          const cut = (vn - lim) * P.contactDamp;
          v[i3] -= nx * cut; v[i3 + 1] -= ny * cut; v[i3 + 2] -= nz * cut;
        }
      }
      let s2 = v[i3] * v[i3] + v[i3 + 1] * v[i3 + 1] + v[i3 + 2] * v[i3 + 2];
      if (cl > 1e-9 && s2 < P.restSpeed * P.restSpeed) {
        // a slow particle in contact: paper in a pile does not creep, it grips (extra drag at rest)
        const k = 1 - P.restDamp;
        v[i3] *= k; v[i3 + 1] *= k; v[i3 + 2] *= k; s2 *= k * k;
      }
      if (s2 > maxV) maxV = s2;
    }
    stats.maxSpeed = Math.sqrt(maxV);
  }

  function sleepPass() {
    // A whole piece of paper goes to sleep when every particle of it has stayed within `sleepMove` of a
    // reference point for `sleepSteps` fixed steps (a pile settled: it then costs nothing). It wakes as a
    // whole when something touches it, or a fast particle is near it.
    const inv = 1 / CELL;
    cellHot.fill(0);
    pieceBusy.fill(0);
    pieceWoke.fill(0);
    const still2 = P.sleepMove * P.sleepMove;
    const hot2 = P.wakeMove * P.wakeMove;
    for (let i = 0; i < nPart; i++) {
      const i3 = i * 3;
      const h = (Math.imul(Math.floor(x[i3] * inv), 73856093) ^ Math.imul(Math.floor(x[i3 + 1] * inv), 19349663) ^ Math.imul(Math.floor(x[i3 + 2] * inv), 83492791)) & (HS - 1);
      partCell[i] = h;
      const pc = piece[i];
      if (kin[i]) { xr[i3] = x[i3]; xr[i3 + 1] = x[i3 + 1]; xr[i3 + 2] = x[i3 + 2]; slow[i] = 0; asleep[i] = feeding ? 0 : 1; if (feeding) pieceBusy[pc] = 1; continue; }
      if (asleep[i]) continue;
      const dxr = x[i3] - xr[i3], dyr = x[i3 + 1] - xr[i3 + 1], dzr = x[i3 + 2] - xr[i3 + 2];
      const d2 = dxr * dxr + dyr * dyr + dzr * dzr;
      if (d2 > hot2) cellHot[h] = 1;
      if (d2 < still2) { if (slow[i] < 65000) slow[i]++; } else { slow[i] = 0; xr[i3] = x[i3]; xr[i3 + 1] = x[i3 + 1]; xr[i3 + 2] = x[i3 + 2]; }
      if (slow[i] <= P.sleepSteps) pieceBusy[pc] = 1;
      if (holdId >= 0) { if (i === holdId && !holdStill()) pieceBusy[pc] = 1; }
      else if (grabbing && (i === grabP[0] || i === grabP[1] || i === grabP[2])) pieceBusy[pc] = 1;
    }
    for (let i = 0; i < nPart; i++) {
      if (kin[i]) continue;
      if (asleep[i]) {
        if (cellHot[partCell[i]] || woke[i]) pieceWoke[piece[i]] = 1;
      }
    }
    // In the hand, the paper still lying on the floor sleeps a particle at a time (a long strip waved by
    // its end costs only what hangs and moves): a particle at rest on something sleeps on its own, and
    // wakes on its own when it is pulled or something fast comes near.
    const hp = holdId >= 0 && !holdStill() ? piece[holdId] : -1;
    for (let i = 0; i < nPart; i++) {
      if (kin[i]) continue;
      const pc = piece[i];
      if (pc === hp) {
        const i3 = i * 3;
        if (asleep[i]) {
          if (woke[i] || cellHot[partCell[i]]) { asleep[i] = 0; slow[i] = 0; xr[i3] = x[i3]; xr[i3 + 1] = x[i3 + 1]; xr[i3 + 2] = x[i3 + 2]; }
        } else if (i !== holdId && slow[i] > P.sleepSteps && !cellHot[partCell[i]] && touch[i]) {
          asleep[i] = 1;
          v[i3] = v[i3 + 1] = v[i3 + 2] = 0;
        }
        continue;
      }
      if (asleep[i]) {
        if (pieceWoke[pc]) { asleep[i] = 0; slow[i] = 0; xr[i * 3] = x[i * 3]; xr[i * 3 + 1] = x[i * 3 + 1]; xr[i * 3 + 2] = x[i * 3 + 2]; }
      } else if (!pieceBusy[pc] && !cellHot[partCell[i]]) {
        asleep[i] = 1;
        v[i * 3] = v[i * 3 + 1] = v[i * 3 + 2] = 0;
      }
    }
    woke.fill(0);
    touch.fill(0);
    let any = false;
    for (let i = 0; i < nPart; i++) if (!kin[i] && !asleep[i]) { any = true; break; }
    dormant = !any && !feeding && (!grabbing || holdStill());
  }

  function autoTear() {
    stats.maxStretch = 0;
    for (let p = R; p < rowsCreated; p += R) {
      if (piece[rowPart[p]] !== attached || torn[p]) continue;
      if (u - p * dr <= 0.002) continue;
      let m1 = 0, m2 = 0, n1 = 0, n2 = 0;
      for (let c = 0; c < C; c++) {
        const e1 = vEdge[p * C + c];
        if (e1 >= 0 && sLive[e1]) {
          const a3 = sA[e1] * 3, b3 = sB[e1] * 3;
          m1 += hyp(x[a3] - x[b3], x[a3 + 1] - x[b3 + 1], x[a3 + 2] - x[b3 + 2]) / sRest[e1]; n1++;
        }
        const e2 = (p + 1) < rowsCreated ? vEdge[(p + 1) * C + c] : -1;
        if (e2 >= 0 && sLive[e2]) {
          const a3 = sA[e2] * 3, b3 = sB[e2] * 3;
          m2 += hyp(x[a3] - x[b3], x[a3 + 1] - x[b3 + 1], x[a3 + 2] - x[b3 + 2]) / sRest[e2]; n2++;
        }
      }
      const r1 = n1 ? m1 / n1 : 1;
      const r2 = n2 ? m2 / n2 : 1;
      const rm = Math.max(r1, r2);
      if (rm - 1 > stats.maxStretch) stats.maxStretch = rm - 1;
      if (P.autoTear && grabbing && rm > 1 + P.tearStretch) {
        const q = nearestSlotPerf(grabbing ? Math.min(grabRow, rowsCreated) : 0);
        const pt = q >= 0 ? q : p;
        if (tearAt(pt)) {
          stats.tornAuto++;
        }
        return;
      }
    }
  }

  function stepFixed() {
    if (holdId >= 0) holdQuiet++;
    if (dormant && !feeding && (!grabbing || holdStill())) { time += P.dt; return; }
    // fast paper (a dropped or waved strip) takes finer steps, so it piles up instead of passing through itself
    const n = Math.max(1, ((holdId >= 0 || time < fastUntil) && stats.maxSpeed > P.fastSpeed ? Math.max(P.substeps, P.substepsFast) : P.substeps) | 0);
    const ds = P.dt / n;
    applyParams();
    updateNormals();
    if (candCountdown <= 0) { const K = stats.maxSpeed > 1.2 ? 1 : P.candEvery; buildCandidates(K); candCountdown = K; }
    candCountdown--;
    for (let s = 0; s < n; s++) substep(ds);
    sleepPass();
    autoTear();
    time += P.dt;
    stats.steps++;
  }

  function step(dt) {
    acc += Math.min(dt, 0.1);
    let n = 0;
    while (acc >= P.dt && n < 8) {
      stepFixed();
      acc -= P.dt;
      n++;
    }
    if (n === 8) acc = 0;
    return n;
  }

  // ----- reading it out -----
  function fillMesh(pos, nrm) {
    const nSlots = Math.min(maxSlots, Math.ceil(rowsCreated / R) * V);
    for (let s = 0; s < nSlots; s++) {
      const pi = slotPart[s];
      if (pi < 0) { pos[s * 3] = pos[s * 3 + 1] = pos[s * 3 + 2] = 0; nrm[s * 3] = nrm[s * 3 + 1] = 0; nrm[s * 3 + 2] = 1; continue; }
      pos[s * 3] = x[pi * 3]; pos[s * 3 + 1] = x[pi * 3 + 1]; pos[s * 3 + 2] = x[pi * 3 + 2];
      nrm[s * 3] = 0; nrm[s * 3 + 1] = 0; nrm[s * 3 + 2] = 0;
    }
    for (let t = 0; t < nTri; t++) {
      const a = ta[t] * 3, b = tb[t] * 3, c = tc[t] * 3;
      const e1x = x[b] - x[a], e1y = x[b + 1] - x[a + 1], e1z = x[b + 2] - x[a + 2];
      const e2x = x[c] - x[a], e2y = x[c + 1] - x[a + 1], e2z = x[c + 2] - x[a + 2];
      const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      for (let k = 0; k < 3; k++) {
        const s = triSlot[t * 3 + k] * 3;
        nrm[s] += nx; nrm[s + 1] += ny; nrm[s + 2] += nz;
      }
    }
    for (let s = 0; s < nSlots; s++) {
      const l = hyp(nrm[s * 3], nrm[s * 3 + 1], nrm[s * 3 + 2]);
      if (l > 1e-20) { nrm[s * 3] /= l; nrm[s * 3 + 1] /= l; nrm[s * 3 + 2] /= l; }
    }
    return nSlots;
  }

  function kinetic() {
    let e = 0;
    const m = 0.2 * dx * dr; // kg per particle at 200 g/m2
    for (let i = 0; i < nPart; i++) {
      if (kin[i]) continue;
      e += 0.5 * m * (v[i * 3] * v[i * 3] + v[i * 3 + 1] * v[i * 3 + 1] + v[i * 3 + 2] * v[i * 3 + 2]);
    }
    return e;
  }

  function awakeCount() {
    let n = 0;
    for (let i = 0; i < nPart; i++) if (!asleep[i] && !kin[i]) n++;
    return n;
  }

  // connected pieces over live stretch edges: arrays of particle ids, each with its row range
  function components() {
    const par = new Int32Array(nPart);
    for (let i = 0; i < nPart; i++) par[i] = i;
    const find = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
    for (let k = 0; k < nS; k++) if (sLive[k]) { const a = find(sA[k]); const b = find(sB[k]); if (a !== b) par[a] = b; }
    const map = new Map();
    for (let i = 0; i < nPart; i++) {
      const r = find(i);
      if (!map.has(r)) map.set(r, { ids: [], rowMin: Infinity, rowMax: -1 });
      const m = map.get(r);
      m.ids.push(i);
      m.rowMin = Math.min(m.rowMin, row[i]);
      m.rowMax = Math.max(m.rowMax, row[i]);
    }
    return [...map.values()];
  }

  // edges crossing other triangles, a slow check for tests: counts edge/triangle crossings
  function penetrations() {
    let count = 0;
    let deep = 0;
    const seen = new Set();
    for (let t = 0; t < nTri; t++) {
      const ids = [ta[t], tb[t], tc[t]];
      for (let e = 0; e < 3; e++) {
        const p0 = ids[e], p1 = ids[(e + 1) % 3];
        const key = Math.min(p0, p1) * 100000 + Math.max(p0, p1);
        if (seen.has(key)) continue;
        seen.add(key);
        const rmin = Math.min(row[p0], row[p1]) - 1;
        const rmax = Math.max(row[p0], row[p1]) + 1;
        const ox = x[p0 * 3], oy = x[p0 * 3 + 1], oz = x[p0 * 3 + 2];
        const dxx = x[p1 * 3] - ox, dyy = x[p1 * 3 + 1] - oy, dzz = x[p1 * 3 + 2] - oz;
        for (let u2 = 0; u2 < nTri; u2++) {
          const a = ta[u2], b = tb[u2], c = tc[u2];
          const ra = row[a], rb = row[b], rc = row[c];
          if (Math.max(ra, rb, rc) >= rmin && Math.min(ra, rb, rc) <= rmax) continue;
          const e1x = x[b * 3] - x[a * 3], e1y = x[b * 3 + 1] - x[a * 3 + 1], e1z = x[b * 3 + 2] - x[a * 3 + 2];
          const e2x = x[c * 3] - x[a * 3], e2y = x[c * 3 + 1] - x[a * 3 + 1], e2z = x[c * 3 + 2] - x[a * 3 + 2];
          const px = dyy * e2z - dzz * e2y, py = dzz * e2x - dxx * e2z, pz = dxx * e2y - dyy * e2x;
          const det = e1x * px + e1y * py + e1z * pz;
          if (Math.abs(det) < 1e-18) continue;
          const inv = 1 / det;
          const tx = ox - x[a * 3], ty = oy - x[a * 3 + 1], tz = oz - x[a * 3 + 2];
          const uu = (tx * px + ty * py + tz * pz) * inv;
          if (uu < 0 || uu > 1) continue;
          const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
          const vv = (dxx * qx + dyy * qy + dzz * qz) * inv;
          if (vv < 0 || uu + vv > 1) continue;
          const tt = (e2x * qx + e2y * qy + e2z * qz) * inv;
          if (tt > 0 && tt < 1) {
            count++;
            // how deep: both ends well on opposite sides of the sheet (more than half a thickness) is real tunnelling
            const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
            const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
            const d0 = (tx * nx + ty * ny + tz * nz) / nl;
            const d1 = d0 + (dxx * nx + dyy * ny + dzz * nz) / nl;
            if (Math.min(Math.abs(d0), Math.abs(d1)) > P.thickness * 0.5) deep++;
          }
        }
      }
    }
    return { count, deep };
  }

  function reset() {
    nMid = 0; nPart = 0; nS = 0; nD = 0; nTri = 0; rowsCreated = 0; tickets = 0; u = 0; guidedFrom = 0; nPieces = 1; attached = 0;
    tears = 0; acc = 0; time = 0; version++; feeding = false; grabbing = false; holdId = -1; holdPush = false; holdQuiet = 0; dormant = false; fastUntil = -1;
    rnd = mulberry32(P.seed >>> 0 || 1);
    rowPart.fill(-1); vEdge.fill(-1); slotPart.fill(-1); torn.fill(0);
    stats.steps = 0; stats.tornAuto = 0; stats.maxSpeed = 0;
  }

  // Put everything to sleep now (paper that has landed and only creeps a millimetre a second: a lying strip
  // costs nothing). Anything that touches it, or a floor change, wakes it as before.
  function sleepAll() {
    if (feeding || grabbing) return;
    for (let i = 0; i < nPart; i++) {
      if (kin[i]) continue;
      asleep[i] = 1;
      v[i * 3] = v[i * 3 + 1] = v[i * 3 + 2] = 0;
      xr[i * 3] = x[i * 3]; xr[i * 3 + 1] = x[i * 3 + 1]; xr[i * 3 + 2] = x[i * 3 + 2];
      slow[i] = P.sleepSteps + 1;
    }
    dormant = true;
  }
  function setFloor(y) { P.floorY = y; wakeAll(); }
  function set(name, value) { P[name] = value; applyParams(); wakeAll(); }

  const api = {
    params: P,
    dims: { C, R, V, dx, dr, TW, TH },
    feed, step, grab, pick, drag, release, hold, grabPoint, tearAtSlot, tearAt, reset, setFloor, set, fillMesh,
    kinetic, awakeCount, components, penetrations, wakeAll, sleepAll,
    stats,
    get x() { return x; },
    get v() { return v; },
    get row() { return row; },
    get kin() { return kin; },
    get piece() { return piece; },
    get particles() { return nPart; },
    get triangles() { return nTri; },
    get tris() { return { a: ta, b: tb, c: tc }; },
    get triSlot() { return triSlot; },
    get slotPart() { return slotPart; },
    get version() { return version; },
    get ticketsBuilt() { return Math.ceil(rowsCreated / R); },
    get ticketsQueued() { return tickets; },
    get rows() { return rowsCreated; },
    get feeding() { return feeding; },
    get time() { return time; },
    get tears() { return tears; },
    get grabbing() { return grabbing; },
    get holding() { return holdId >= 0; },
    get pushing() { return holdId >= 0 && holdPush; },
    get held() { return holdId; },
    get holdPoint() { return holdId >= 0 ? [holdPos[0], holdPos[1], holdPos[2]] : null; },
    get dormant() { return dormant; },
    get attachedPiece() { return attached; },
    get feedU() { return u; },
    // tickets whose end perforation has cleared the slot (drives the print sound): the last one counts when the feed stops, 4 mm out
    get ticketsOut() { return Math.min(tickets, Math.max(0, Math.floor((u - 0.0035) / (R * dr) + 1e-9))); },
    get fd() { return fd; },
  };
  return api;
}
