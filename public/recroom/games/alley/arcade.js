// Alley roller: the coin and the lever under a finger. Pure logic: no DOM, no clock of its own
// and nothing random, so tools/recroom-alley-test.mjs can drive it with made-up times.
// One pull of the lever (dragged to 0.6, or flicked past 0.25) sends every ball down at once: nothing is held.
// The caller feeds it pointer positions already in lane coordinates and calls `sync` every frame
// with what the match says. See docs/rec-room/CONTRACT-alley.md section 20.
//
//   const arcade = createArcade({ geo, on });
//   arcade.sync({ active, coin, racked, balls });   // every frame, before tick
//   arcade.down(x, y, t); arcade.move(x, y, t); arcade.up(t); arcade.tick(t);

const GLIDE_MS = 220; // the dime goes to the slot
const DROP_MS = 180; // and into it
const BACK_MS = 180; // a dime let go elsewhere slides home
const REFUSED_MS = 500; // the table did not take the coin: the dime goes home
const PULL_AT = 0.6; // dragged this far down (0 to 1) the pull is made at once...
const FLICK_AT = 0.25; // ...or lifted at least this far down: a quick flick counts too
const RUN_MS = 90; // after a pull the knob runs on to the bottom by itself
const REST_MS = 140; // rests there
const SPRING_MS = 160; // and then runs back
const NOTCHES = 6; // clicks over the travel

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * @param {object} o
 * @param {object} o.geo `alleyGeometry(...)`: needs `x0`, `r`, `slot`, `coin`, `lever`
 * @param {(type: string, data?: object) => void} [o.on]
 */
export function createArcade(o) {
  let geo = o.geo;
  const on = typeof o.on === 'function' ? o.on : () => {};

  // What the match says (the last `sync`).
  let active = false;
  let matchCoin = true;
  let racked = 0;
  let balls = 9;

  let now = 0;
  // The dime: 'none' (the coin is in), 'rest', 'held', 'back', 'glide', 'drop' or 'in' (reported, waiting for the table).
  let dime = 'none';
  let dx = 0; // where it is while held, sliding back or gliding (its own position, lane coordinates)
  let dy = 0;
  let anim = null; // { t0, fx, fy } start of the current movement
  let reportedAt = 0;
  // The lever: the knob's offset along its travel, 0 to 1.
  let lev = 0;
  let spring = null; // { t0, from }
  let pull = null; // after a pull until the knob is home: { t0, from } (run, rest, then the spring)
  let lastNotch = 0;
  // The finger: null, or { kind: 'coin' | 'lever' | 'dead', ... }. 'dead' is a finger that took the lever
  // and was told to let go; it is ignored until it lifts.
  let finger = null;

  const rest = () => ({ x: geo.coin.x, y: geo.coin.y });
  const slotAt = () => ({ x: geo.slot.x, y: geo.slot.y });
  const leverY = (f) => geo.lever.y0 + f * (geo.lever.y1 - geo.lever.y0);
  const leverFrac = (y) => clamp((y - geo.lever.y0) / (geo.lever.y1 - geo.lever.y0), 0, 1);
  const leverOn = () => active && matchCoin && racked < balls;

  function dimePos() {
    return dime === 'rest' ? rest() : { x: dx, y: dy };
  }

  function startBack() {
    const p = dimePos();
    dx = p.x;
    dy = p.y;
    anim = { t0: now, fx: dx, fy: dy };
    dime = 'back';
  }

  /** The knob lets go: it springs home and the sound is told once. */
  function springBack() {
    if (lev > 0.001 && !spring) {
      spring = { t0: now, from: lev };
      on('leverBack');
    } else if (lev <= 0.001) {
      lev = 0;
    }
    lastNotch = 0;
  }

  /** Clicks for every notch the knob has passed since the last one told. */
  function clickTo(notch) {
    for (let s = lastNotch + 1; s <= notch; s++) on('ratchet', { step: s });
    if (notch > lastNotch) lastNotch = notch;
  }

  /** The pull is made: all the balls at once, the finger is spent, the knob runs on by itself. */
  function makePull() {
    if (pull) return;
    on('rack', { n: balls });
    pull = { t0: now, from: lev };
    if (finger) finger = { kind: 'dead' };
  }

  function dropFinger() {
    if (!finger) return;
    if (finger.kind === 'coin') startBack();
    else if (finger.kind === 'lever') springBack();
    finger = null;
  }

  // -------------------------------------------------------------------------
  // Time

  function advance(t) {
    if (t > now) now = t;
    // The dime's movements, in order, so one long gap still runs all of them.
    for (let guard = 0; guard < 4; guard++) {
      if (dime === 'back') {
        const k = clamp((now - anim.t0) / BACK_MS, 0, 1);
        const r = rest();
        dx = anim.fx + (r.x - anim.fx) * k;
        dy = anim.fy + (r.y - anim.fy) * k;
        if (k < 1) break;
        dime = 'rest';
      } else if (dime === 'glide') {
        const k = clamp((now - anim.t0) / GLIDE_MS, 0, 1);
        const s = slotAt();
        dx = anim.fx + (s.x - anim.fx) * k;
        dy = anim.fy + (s.y - anim.fy) * k;
        if (k < 1) break;
        anim = { t0: anim.t0 + GLIDE_MS, fx: s.x, fy: s.y };
        dime = 'drop';
      } else if (dime === 'drop') {
        if (now - anim.t0 < DROP_MS) break;
        dime = 'in';
        reportedAt = anim.t0 + DROP_MS;
        on('coin');
      } else if (dime === 'in') {
        if (now - reportedAt >= REFUSED_MS) {
          const s = slotAt();
          dx = s.x;
          dy = s.y;
          anim = { t0: now, fx: dx, fy: dy };
          dime = 'back';
        } else break;
      } else break;
    }

    // A pull runs on, rests, then springs home: in order, however long the gap.
    if (pull && !spring) {
      const k = clamp((now - pull.t0) / RUN_MS, 0, 1);
      lev = pull.from + (1 - pull.from) * k;
      clickTo(Math.floor(lev * NOTCHES + 1e-9));
      if (now - pull.t0 >= RUN_MS + REST_MS) {
        spring = { t0: pull.t0 + RUN_MS + REST_MS, from: 1 };
        lastNotch = 0;
        on('leverBack');
      }
    }

    if (spring) {
      const k = clamp((now - spring.t0) / SPRING_MS, 0, 1);
      lev = spring.from * (1 - k);
      if (k >= 1) {
        lev = 0;
        spring = null;
        pull = null;
      }
    }
  }

  // -------------------------------------------------------------------------
  // The finger

  function takesDime(x, y) {
    if (dime !== 'rest' && dime !== 'back') return false;
    const p = dimePos();
    const reach = Math.max(2.2 * geo.coin.r, 0.45 * geo.x0);
    if (Math.hypot(x - p.x, y - p.y) <= reach) return true;
    const s = geo.slot;
    return Math.abs(x - s.x) <= 1.5 * geo.r && Math.abs(y - s.y) <= (s.h + 2 * geo.r) / 2;
  }

  function takesLever(x, y) {
    const l = geo.lever;
    return x >= 0 && x <= geo.x0 && y >= l.y0 - 1.5 * l.r && y <= l.y1 + 1.5 * l.r;
  }

  /** True when a control took the finger. */
  function down(x, y, t) {
    advance(t);
    if (finger || !active) return false;
    if (!matchCoin) {
      if (!takesDime(x, y)) return false;
      const p = dimePos();
      dx = p.x;
      dy = p.y;
      dime = 'held';
      finger = { kind: 'coin', sx: x, sy: y, moved: 0 };
      on('coinPick');
      return true;
    }
    if (pull || !leverOn() || !takesLever(x, y)) return false;
    // The knob keeps its offset from the finger, within a hand's reach so it never leaps across the rail.
    const reach = 1.5 * geo.lever.r;
    spring = null;
    finger = { kind: 'lever', off: clamp(leverY(lev) - y, -reach, reach) };
    lastNotch = Math.floor(lev * NOTCHES);
    return true;
  }

  function move(x, y, t) {
    advance(t);
    if (!finger) return;
    if (finger.kind === 'coin') {
      finger.moved = Math.max(finger.moved, Math.hypot(x - finger.sx, y - finger.sy));
      dx = x;
      dy = y;
    } else if (finger.kind === 'lever') {
      lev = leverFrac(y + finger.off);
      clickTo(Math.floor(lev * NOTCHES + 1e-9));
      if (lev >= PULL_AT) makePull();
    }
  }

  function up(t) {
    advance(t);
    if (!finger) return;
    if (finger.kind === 'coin') {
      const s = slotAt();
      const tap = finger.moved < geo.coin.r;
      const near = Math.hypot(dx - s.x, dy - s.y) <= 1.8 * geo.coin.r;
      finger = null;
      if (tap || near) {
        anim = { t0: now, fx: dx, fy: dy };
        dime = 'glide';
        advance(now);
      } else startBack();
      return;
    }
    if (finger.kind === 'lever' && lev >= FLICK_AT && leverOn()) makePull();
    dropFinger();
  }

  function cancel() {
    dropFinger();
  }

  // -------------------------------------------------------------------------
  // What the match says, every frame, before `tick`

  function sync(s) {
    active = !!s.active;
    matchCoin = !!s.coin;
    racked = s.racked | 0;
    balls = s.balls | 0;
    if (matchCoin) {
      // The coin is in (here or on the other iPad): no dime, and nothing of it left in the hand.
      if (dime === 'held') finger = null;
      dime = 'none';
    } else if (dime === 'none') {
      dime = 'rest';
    } else if (!active && (dime === 'held' || dime === 'glide' || dime === 'drop')) {
      // Not allowed any more in the middle of it: the dime goes home.
      if (dime === 'held') finger = null;
      startBack();
    }
    if (finger && finger.kind === 'lever' && !leverOn()) {
      finger = { kind: 'dead' };
      springBack();
    }
  }

  function tick(t) {
    advance(t);
  }

  return {
    setGeo(g) {
      geo = g;
    },
    sync,
    down,
    move,
    up,
    cancel,
    tick,
    /** A finger is on a control. */
    get held() {
      return finger !== null;
    },
    /** null, or the dime for the view: its centre and how far into the slot it is (0 to 1). */
    get coin() {
      if (dime === 'none') return null;
      const p = dimePos();
      let drop = 0;
      if (dime === 'in') drop = 1;
      else if (dime === 'drop') drop = clamp((now - anim.t0) / DROP_MS, 0, 1);
      return { x: p.x, y: p.y, drop };
    },
    /** 0 (at rest) to 1 (pulled all the way). */
    get lever() {
      return lev;
    },
  };
}
