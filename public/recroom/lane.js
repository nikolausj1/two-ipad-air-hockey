// Rec Room lane maths: lane frame <-> room frame <-> this device's screen.
// Pure maths; the only method that touches a canvas takes the context as an
// argument. See docs/rec-room/CONTRACT.md sections 1 and 5.

const TAU = Math.PI * 2;

/**
 * Cosine and sine of a table angle, exact at 0 and pi so a resting table never
 * drifts and the two iPads agree to the last bit.
 * @param {number} a
 * @returns {[number, number]}
 */
function cosSin(a) {
  let m = a % TAU;
  if (m < 0) m += TAU;
  if (m === 0) return [1, 0];
  if (m === Math.PI) return [-1, 0];
  return [Math.cos(a), Math.sin(a)];
}

/** Ease in-out (cubic). */
function ease(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/** `to` reduced to [0, 2pi), snapped to exactly 0 or pi when within rounding. */
function reduceAngle(a) {
  let m = a % TAU;
  if (m < 0) m += TAU;
  if (Math.abs(m) < 1e-9 || Math.abs(m - TAU) < 1e-9) return 0;
  if (Math.abs(m - Math.PI) < 1e-9) return Math.PI;
  return m;
}

/**
 * @param {{W:number,H:number,G:number}} cfg host screen size and seam gap, px
 */
export function createLane(cfg) {
  let W = cfg.W;
  let H = cfg.H;
  let G = cfg.G;
  let L = 2 * H + G;
  let angle = 0;
  let spin = null; // { from, to, startMs, durMs }
  let role = 'host';
  let cw = W;
  let ch = H;
  let k = 1;
  let ox = 0;
  let oy = 0;
  const tmp = { x: 0, y: 0 };

  function applyView() {
    if (role === 'solo') {
      k = Math.min(cw / W, ch / L);
      ox = (cw - W * k) / 2;
      oy = (ch - L * k) / 2;
    } else {
      k = cw / W;
      ox = 0;
      oy = 0;
    }
  }

  function laneToRoom(x, y, out) {
    const o = out || { x: 0, y: 0 };
    const [c, s] = cosSin(angle);
    if (c === 1 && s === 0) {
      o.x = x;
      o.y = y;
    } else if (c === -1 && s === 0) {
      o.x = W - x;
      o.y = L - y;
    } else {
      const cx = W / 2;
      const cy = L / 2;
      const dx = x - cx;
      const dy = y - cy;
      o.x = cx + c * dx - s * dy;
      o.y = cy + s * dx + c * dy;
    }
    return o;
  }

  function roomToLane(x, y, out) {
    const o = out || { x: 0, y: 0 };
    const [c, s] = cosSin(angle);
    if (c === 1 && s === 0) {
      o.x = x;
      o.y = y;
    } else if (c === -1 && s === 0) {
      o.x = W - x;
      o.y = L - y;
    } else {
      const cx = W / 2;
      const cy = L / 2;
      const dx = x - cx;
      const dy = y - cy;
      o.x = cx + c * dx + s * dy;
      o.y = cy - s * dx + c * dy;
    }
    return o;
  }

  function roomToScreen(x, y, out) {
    const o = out || { x: 0, y: 0 };
    if (role === 'host') {
      o.x = x * k;
      o.y = (y - (H + G)) * k;
    } else if (role === 'guest') {
      o.x = (W - x) * k;
      o.y = (H - y) * k;
    } else {
      o.x = ox + x * k;
      o.y = oy + y * k;
    }
    return o;
  }

  function screenToRoom(sx, sy, out) {
    const o = out || { x: 0, y: 0 };
    if (role === 'host') {
      o.x = sx / k;
      o.y = sy / k + (H + G);
    } else if (role === 'guest') {
      o.x = W - sx / k;
      o.y = H - sy / k;
    } else {
      o.x = (sx - ox) / k;
      o.y = (sy - oy) / k;
    }
    return o;
  }

  function laneToScreen(x, y, out) {
    laneToRoom(x, y, tmp);
    return roomToScreen(tmp.x, tmp.y, out);
  }

  function screenToLane(sx, sy, out) {
    screenToRoom(sx, sy, tmp);
    return roomToLane(tmp.x, tmp.y, out);
  }

  /** setTransform from the images of the origin and the two unit vectors (the map is affine). */
  function applyMap(ctx, dpr, f) {
    const o = f(0, 0, { x: 0, y: 0 });
    const ex = f(1, 0, { x: 0, y: 0 });
    const ey = f(0, 1, { x: 0, y: 0 });
    ctx.setTransform(
      (ex.x - o.x) * dpr,
      (ex.y - o.y) * dpr,
      (ey.x - o.x) * dpr,
      (ey.y - o.y) * dpr,
      o.x * dpr,
      o.y * dpr,
    );
  }

  const lane = {
    get cfg() {
      return { W, H, G };
    },
    get L() {
      return L;
    },
    get angle() {
      return angle;
    },
    get spinning() {
      return spin !== null;
    },
    get scale() {
      return k;
    },

    /** Set the table angle and cancel any spin. */
    setAngle(a) {
      angle = a;
      spin = null;
    },

    /** Start an ease in-out spin from `from` to `to` (normally from + pi). */
    startSpin(from, to, startMs, durMs) {
      angle = from;
      spin = { from, to, startMs, durMs };
    },

    /** Advance the spin to `nowMs`. True while still spinning. */
    tickSpin(nowMs) {
      if (!spin) return false;
      if (nowMs < spin.startMs) {
        angle = spin.from;
        return true;
      }
      const t = spin.durMs > 0 ? (nowMs - spin.startMs) / spin.durMs : 1;
      if (t >= 1) {
        angle = reduceAngle(spin.to);
        spin = null;
        return false;
      }
      angle = spin.from + (spin.to - spin.from) * ease(t);
      return true;
    },

    /** @param {'host'|'guest'|'solo'} r @param {number} w canvas CSS width @param {number} h canvas CSS height */
    setView(r, w, h) {
      role = r;
      cw = w;
      ch = h;
      applyView();
    },

    /** New host screen size / gap; keeps angle and view. */
    setConfig(c) {
      W = c.W;
      H = c.H;
      G = c.G;
      L = 2 * H + G;
      applyView();
    },

    laneToRoom,
    roomToLane,
    laneToScreen,
    screenToLane,
    roomToScreen,

    /** Make drawing in lane coordinates land on this screen (dpr = device pixel ratio). */
    applyLaneTransform(ctx, dpr) {
      applyMap(ctx, dpr, laneToScreen);
    },

    /** The same for room coordinates. */
    applyRoomTransform(ctx, dpr) {
      applyMap(ctx, dpr, roomToScreen);
    },
  };
  applyView();
  return lane;
}
