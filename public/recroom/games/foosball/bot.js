// Foosball: the computer player. It has hands, not a cheat: it sees the ball a moment late and a
// little wrong, looks now and then, and moves four rods no faster than its level's hands can, through
// the same input a person uses, so the sim's own limits on a rod hold for it too. The dice (a small
// seeded generator in the bot itself) only choose what it means to do and how it misreads the ball.
//
// Each rod does the job its place gives it: the rod that can play a slow ball lifts its men back,
// lines one up, picks a lane past the other side's men and swings through; the rods ahead of it lift
// out of the way; every other rod stands where the ball will come, or between the ball and the goal.
// The levels are TUNING.bot.

import { TABLE, MAN, RODS, GOALIE, DEFENSE, MIDFIELD, endOf, other, rodY, goalY } from './table.js';
import { TUNING } from './tuning.js';
import { REACH, clamp, frontOf, len2 } from './sim.js';

const R = TABLE.BALL_R;
const WALL_X = TABLE.W / 2 - R;
const TOUCH = MAN.W / 2 + R; // a ball's centre this far to a man's side just touches him
const UP = -1.02; // rad: men lifted back, out of the way and wound up at once
const THROUGH = 1.15; // rad: where a kick swings to
const BEHIND = -0.039; // m: a ball farther behind the rod than this cannot be struck forward
const MOUTH = TABLE.GOAL_W / 2 - R;

// Where across a man the ball must be met to send it off at a slope (across over forward):
// measured in the sim. The foot's round face does the first part, its corner the rest.
const FACE = [[0, 0], [0.012, 0.16], [0.016, 0.28], [0.022, 0.45]];
const MOST = 0.43;
function offsetFor(slope) {
  const v = Math.min(Math.abs(slope), MOST);
  for (let i = 1; i < FACE.length; i++) {
    const [x0, v0] = FACE[i - 1];
    const [x1, v1] = FACE[i];
    if (v <= v1) return (slope < 0 ? -1 : 1) * (x0 + ((x1 - x0) * (v - v0)) / (v1 - v0));
  }
  return 0;
}

// How far behind the rod's line a man's heel meets the ball at each angle from -0.8 to 0.8, in tenths.
const HEEL = Array.from({ length: 17 }, (_, k) => -frontOf(-(k - 8) / 10));
/** Would men swinging back from angle `from` to `to` meet a ball at F with their heels? */
function heels(from, to, F) {
  // Only a ball that is behind the foot now; one in front of it is left where it is.
  if (from < MAN.A_CLEAR && F > HEEL[clamp(Math.round(from * 10) + 8, 0, 16)] + 0.012) return false;
  for (let k = clamp(Math.floor(to * 10) + 8, 0, 16); k <= 16 && (k - 8) / 10 <= from; k++) if (F > HEEL[k] - 0.003) return true;
  return false;
}

/** x after rolling `dx` across from x, off the side walls. */
function across(x, dx) {
  let v = x + dx;
  for (let i = 0; i < 4 && Math.abs(v) > WALL_X; i++) v = (v > 0 ? 1 : -1) * (WALL_X - (Math.abs(v) - WALL_X) * TUNING.wall);
  return v;
}

export function createBot({ side = 'guest', level = 'medium', seed = 1 } = {}) {
  const L = TUNING.bot[level] || TUNING.bot.medium;
  const end = endOf(side);
  const fwd = -end;
  const care = Math.min(L.see, 0.008); // m more room than it needs, for a poor eye
  let rnd = seed >>> 0 || 1;
  const rand = () => {
    rnd = (rnd + 0x6d2b79f5) >>> 0;
    let t = Math.imul(rnd ^ (rnd >>> 15), 1 | rnd);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const bell = () => (rand() + rand() + rand() - 1.5) / 1.5; // -1 to 1, mostly near 0

  const seen = []; // the last moments of the ball, newest last; what it acts on is `react` old
  const hand = RODS.map(() => ({ s: 0, a: 0 })); // what its hands ask for
  const goal = RODS.map(() => ({ s: 0, a: 0, hold: false })); // where it means them to be
  let look = 0; // s until the next look
  let ball = null; // the ball as it believes it to be, at the last look
  let err = 0;
  let half = 0.042; // m from the middle of the goal: the point the defender covers (the goalie takes the other side)
  const first = RODS.map(() => ({ t: 0, ready: true, will: false })); // a first-time kick at a ball that comes to the men
  let rest = { x: 0, y: 0, t: 0, tries: 0 }; // where the ball has been lying, for how long, and how often it has dug at it
  let lane = { x: 0, t: 0, n: 0, lo: 0, hi: 0 }; // the line down the table the ball has kept to, for how long, how often it has barred it, and between which ends it rolls
  let open = false; // its front rods lifted while the ball is behind them; the lower levels only remember to now and then
  let mood = 0; // when it thinks of that again
  let away = { rod: 9, t: 0 }; // a rod that has just struck the ball: those ahead of it lift for it
  const struck = [0, 0, 0, 0]; // until when each rod's men stay up after a kick: it has to see first where the ball went
  let shot = null; // { rod, t, slope, swing, off, side }: the ball it is about to play

  /** The ball now, read from what it saw `react` ago. */
  function read(state) {
    let old = seen[0];
    for (const p of seen) if (p.t <= state.t - L.react + 1e-9) old = p;
    const v = len2(old.vx, old.vy);
    // Anybody can follow a slow ball; it is the fast ones that a poor player reads late.
    const lead = L.lead + (1 - L.lead) * clamp(1 - v / 0.9, 0, 1);
    const late = (state.t - old.t) * lead;
    err = err * 0.5 + bell() * L.see * (0.15 + Math.min(1.2, v));
    const x = clamp(across(old.x, old.vx * late) + err, -WALL_X, WALL_X);
    let y = old.y + old.vy * late;
    let vy = old.vy;
    // It knows the end walls too: a ball that must have reached one is on its way back.
    const line = TABLE.L / 2 + state.gap / 2 - R;
    // (one in front of the mouth, off a post, once it is clear that it did not go in).
    const there = vy ? across(old.x, (old.vx * Math.max(0, line - Math.abs(old.y))) / Math.abs(vy)) : x;
    if (Math.abs(y) > (Math.abs(there) > MOUTH ? line : line + 2 * R)) {
      y = (y > 0 ? 1 : -1) * (line - (Math.abs(y) - line) * TUNING.endWall);
      vy *= -TUNING.endWall;
    }
    return { x, y, vx: old.vx * (0.3 + 0.7 * lead), vy };
  }

  /** The slide that puts one of rod i's men at x, moving least from where the rod is; the keener, the closer. */
  function slideTo(i, x, now, keen = 20) {
    const { men } = RODS[i];
    const travel = RODS[i].travel - (keen > 20 ? 0 : 0.001); // it does not bang the stops, unless it needs all there is
    let best = null;
    for (const m of men) {
      const s = clamp(x - m, -travel, travel);
      const miss = Math.abs(x - m - s);
      const cost = miss * keen + Math.abs(s - now);
      if (!best || cost < best.cost) best = { s, cost, miss };
    }
    return best;
  }

  /** The same, to meet a ball at x with a man's corner, `off` from his middle; full on if at his stop he would miss it. */
  function cornerTo(i, x, off, now) {
    const s = slideTo(i, x - off, now).s;
    return RODS[i].men.some((m) => Math.abs(x - m - s) < 0.024) ? s : slideTo(i, x, now, 1e3).s;
  }

  /** Pick a lane: how steeply across to send the ball from (x, y) with rod i. */
  function pick(state, i, x, y) {
    const foes = state.rods[other(side)];
    let best = 0;
    let top = -1e9;
    for (let k = 0; k < L.plan; k++) {
      const slope = L.plan === 1 ? 0.25 * bell() : MOST * ((2 * k) / (L.plan - 1) - 1);
      const far = Math.abs(goalY(other(side), state.gap) - y);
      const at = across(x, slope * far);
      let score = Math.abs(at) < MOUTH - 0.008 ? 4 : i === GOALIE || i === DEFENSE ? 1 : 0;
      for (let j = 0; j < RODS.length; j++) {
        const d = (rodY(other(side), j, state.gap) - y) * fwd;
        if (d < 0.02 || Math.abs(foes[j].a) >= MAN.A_CLEAR) continue;
        const cx = across(x, slope * d);
        let room = 1;
        for (const m of RODS[j].men) room = Math.min(room, Math.abs(cx - m - foes[j].s));
        // A lane is open if the ball clears the man, and better if he would have to move to reach it.
        score += room < TOUCH + 0.003 ? -2.2 / (1 + d * 2) : Math.min(0.03, room - TOUCH) * 20;
      }
      score += 0.6 * bell();
      if (score > top) {
        top = score;
        best = slope;
      }
    }
    return best;
  }

  /** Lift men out of the ball's way: forward, so that their heels never meet it, unless they are back already. */
  const lift = (rod) => (rod.a < -0.7 ? UP : 1);

  /** The rod that can play the ball now, or null. */
  function player(state) {
    if (state.phase !== 'play' || len2(ball.vx, ball.vy) > 1.6) return null;
    let best = null;
    for (let i = 0; i < RODS.length; i++) {
      const F = (ball.y + ball.vy * 0.03 - rodY(side, i, state.gap)) * fwd;
      // One that still rolls towards its goal is to be stopped first, not played.
      if (ball.vy * fwd < (i === GOALIE || i === DEFENSE ? -0.06 : -0.25) && F > -0.03) continue;
      if (i === GOALIE && F < 0.024 && len2(ball.vx, ball.vy) > 0.25) continue; // nor one still loose at the goalie's heels
      if (Math.abs(F) > REACH - 0.001 || slideTo(i, ball.x, 0).miss > TOUCH - 0.003) continue;
      if (best === null || Math.abs(F) < Math.abs(best.F)) best = { i, F };
    }
    return best;
  }

  function think(state) {
    ball = read(state);
    if (state.t >= mood || state.t < mood - 4) {
      open = rand() < L.open;
      mood = state.t + 2 + 2 * rand();
    }
    const line = goalY(side, state.gap);
    if (Math.abs(ball.x) > 0.03) half = ball.x > 0 ? 0.042 : -0.042; // the defender takes the near half
    const who = player(state);
    if (!who) {
      if (shot && !(shot.swing > 0)) shot = null;
    } else if (!shot || shot.rod !== who.i) {
      if (!shot || !(shot.swing > 0)) {
        shot = { rod: who.i, t: 0, wait: L.think * (0.6 + 0.8 * rand()), slope: 0, off: 0, swing: 0, F: who.F, side: 0 };
        shot.slope = pick(state, who.i, ball.x, ball.y) + bell() * L.aim;
        shot.off = rand() < L.miss ? (rand() < 0.5 ? -1 : 1) * 0.035 : 0;
      }
    } else shot.F = who.F;

    for (let i = 0; i < RODS.length; i++) {
      const g = goal[i];
      const yr = rodY(side, i, state.gap);
      const F = (ball.y - yr) * fwd;
      const vf = ball.vy * fwd;
      g.a = 0;
      if (!shot || shot.rod !== i) {
        // Its own ball is coming from behind, or is about to: up and out of the way.
        if (F < -0.02 && (vf > 0.12 || (shot && shot.rod < i) || (away.t > state.t && away.rod < i) || ((open || i === DEFENSE) && F < -0.055))) g.a = lift(state.rods[side][i]);
        let x;
        const speed = len2(ball.vx, ball.vy);
        const toward = vf * F < 0 && Math.abs(vf) > 0.25;
        const cross = toward ? across(ball.x, ball.vx * (Math.abs(F) / Math.abs(vf))) : ball.x;
        // Between the ball and the goal. The goalie and one defender share the mouth, half each; the
        // rods farther up stand on the line to its middle.
        const share = clamp((yr - ball.y) / (line - ball.y || 1e-9), 0, 1);
        const cover = i === GOALIE ? -half : i === DEFENSE ? half : 0;
        const shade = ball.x + (cover * L.cover - ball.x) * share;
        const shut = toward && F > 0 && speed > 0.6;
        if (i === GOALIE && F < 0.026 && F > -0.09 && !(vf < -0.1 && F > -0.01)) x = hand[i].s; // beside the ball: a move would knock it in
        else if (!shut && ((F < 0.03 && F > -0.03) || (F + vf * 0.1 < 0.03 && F + vf * 0.1 > -0.03))) x = null; // the same for the others
        else if (i === GOALIE) {
          // Out to where a shot will pass his rod, if it is one that goes in.
          const lands = shut ? across(ball.x, (ball.vx * (line - ball.y)) / (ball.vy || 1e-9)) : 1;
          x = Math.abs(lands) < MOUTH + 0.03 ? cross : clamp(shade, -MOUTH - 0.012, MOUTH + 0.012);
        }
        else if (shut) x = cross;
        else x = F > 0 ? shade : ball.x;
        g.s = x === null ? hand[i].s : slideTo(i, x, hand[i].s).s;
      }
    }
  }

  /** The rod with the ball: lift, line up, swing. */
  function playBall(state, dt) {
    const i = shot.rod;
    const rod = state.rods[side][i];
    const g = goal[i];
    g.hold = false;
    shot.t += dt;
    if (shot.swing > 0) {
      shot.swing -= dt;
      g.a = shot.to;
      if (shot.to > 0) struck[i] = state.t + L.react + 0.05;
      if (shot.swing <= 0 || (shot.to > 0 && rod.a > 1)) shot = null;
      return;
    }
    if (shot.F < BEHIND) {
      // Behind the men: nothing can send it forward from there.
      if (Math.abs(ball.vy) > 0.08) {
        g.a = lift(rod); // it may still come forward
        return;
      }
      if (i === GOALIE) {
        // Sweep it along the end wall, away from the goal, into the ramp: over it, down on the goal's
        // side of it, and out.
        const out = ball.x < 0 ? -1 : 1;
        const from = ball.x - out * 0.045;
        if (!shot.sweep) {
          g.s = from;
          const beside = Math.abs(rod.s - from) < 0.012;
          g.a = beside ? -0.6 : 1;
          if (beside && rod.a < -0.5) shot.sweep = 0.7;
        } else {
          g.a = -0.6;
          g.s = out * RODS[i].travel;
          shot.sweep -= dt;
          if (shot.sweep <= 0) shot = null;
        }
        return;
      }
      // Heel it back to the rod behind, gently; from the defenders, out to the side their goal is not.
      const out = i === DEFENSE && Math.abs(ball.x) < 0.2 ? (ball.x < 0 ? -0.02 : 0.02) : 0;
      const s = cornerTo(i, ball.x, out, rod.s);
      g.s = s;
      g.a = 1;
      if (rod.a > 0.86 && shot.t > shot.wait && Math.abs(rod.s - s) < 0.006) {
        shot.swing = 0.4;
        shot.to = -0.75;
        shot.rate = 4.5;
        shot.heel = true;
      }
      return;
    }
    const spot = slideTo(i, ball.x - offsetFor(shot.slope) + shot.off, rod.s);
    // To strike it a man has to come at it from behind. With the ball level with him or behind, he steps
    // aside, swings back past it, and only then lines up.
    const F = Math.min(shot.F, shot.F + ball.vy * fwd * 0.08);
    if (rod.a > -MAN.A_CLEAR && (F < 0.024 || heels(rod.a, UP, F))) {
      const near = Math.abs(beside(i, rod)) < TOUCH + 0.006 + care;
      const loose = len2(ball.vx, ball.vy) > 0.25; // wait until it lies still, or has rolled on
      g.s = hand[i].s;
      g.a = !near && !loose ? UP : rod.a > 0.3 || loose ? 1 : 0;
      if (near && !loose) stepAside(i, rod, shot.F);
      return;
    }
    // In front of the back rods a plain kick will do: they only have to get it away.
    const plain = (i === GOALIE || i === DEFENSE) && F > 0.026 && rod.a > -0.3 && rod.a < 0.3;
    g.a = plain ? 0 : UP;
    g.s = spot.s;
    const set = Math.abs(rod.s - spot.s) < 0.004 + L.see * 0.3 && (plain || rod.a < -0.8);
    if (shot.t < shot.wait + 0.9 && masked(state, i, ball.x)) return;
    if ((set && shot.t > shot.wait) || shot.t > shot.wait + 0.9) {
      if (L.plan > 5) {
        // A last look: the lane may have closed.
        const now = pick(state, i, ball.x, ball.y);
        if (Math.abs(now - shot.slope) > 0.1 && shot.t < shot.wait + 0.35) {
          shot.slope = now + bell() * L.aim;
          return;
        }
      }
      shot.swing = 0.12 + 2.2 / L.turn;
      shot.to = THROUGH;
      shot.rate = L.turn;
    }
  }

  /** Is a man of the next rod ahead hanging where rod i's kick has to pass? */
  function masked(state, i, x) {
    if (i > DEFENSE) return false; // the rods ahead of these are far off
    const next = state.rods[side][i + 1];
    return Math.abs(next.a) < MAN.A_CLEAR && RODS[i + 1].men.some((m) => Math.abs(x - m - next.s) < TOUCH + 0.02);
  }

  /** How far across the ball is from the nearest of a rod's men, now or in the next moment. */
  function beside(i, rod) {
    let by = 1;
    for (const late of [0, 0.04, 0.09]) {
      const x = ball.x + ball.vx * late;
      for (const m of RODS[i].men) if (Math.abs(x - m - rod.s) < Math.abs(by)) by = x - m - rod.s;
    }
    return by;
  }

  /**
   * The habit that keeps the ball out of its own goal: before a rod's men swing, see whether they would
   * meet the ball on its goal side and knock it home. If so they stay up, or as they are, and step aside.
   */
  function mind(state, i) {
    const rod = state.rods[side][i];
    const g = goal[i];
    g.hold = false;
    if (state.phase !== 'play') return;
    if (rod.a > 0.25 && state.t < struck[i]) {
      g.a = 1;
      return;
    }
    const F = (ball.y - rodY(side, i, state.gap)) * fwd;
    if (Math.abs(F) > 0.16) return;
    const vf = ball.vy * fwd;
    const v = len2(ball.vx, ball.vy);
    if (rod.a > 0.25 && g.a < rod.a - 0.03 && v > 0.25 && F > -0.07 - Math.max(0, vf) * 0.1 && F < 0.075 && !(vf < -0.3 && F > 0.03)) {
      g.a = 1; // it is still rolling about under them: men come down when it has gone, not on a guess
      return;
    }
    if (Math.abs(beside(i, rod)) >= TOUCH + 0.006 + care) return;
    const soon = [F, F + vf * 0.04, F + vf * 0.09];
    if (g.a < rod.a - 0.03) {
      if (!soon.some((f) => heels(rod.a, g.a, f))) return;
      if (rod.a > 0.25) g.a = 1;
      else g.hold = true;
    } else if (rod.a < -0.5 && g.a > rod.a + 0.03) {
      // Coming down from behind: a ball too far back would be caught by the heel.
      if (!soon.some((f) => f < BEHIND && f > -REACH - 0.004)) return;
      g.a = UP;
    } else return;
    if (v < 0.4) stepAside(i, rod, F);
  }

  /** Slide until no man of the rod is in line with the ball. */
  function stepAside(i, rod, F) {
    const by = beside(i, rod);
    const room = TOUCH + 0.012 + care;
    let s = rod.s + by - (by < 0 ? -room : room);
    if (Math.abs(s) > RODS[i].travel) {
      s = rod.s + by + (by < 0 ? -room : room);
      if (Math.abs(rod.a) < MAN.A_CLEAR && Math.abs(F) < 0.05) {
        goal[i].a = 1; // the other side of it: over the ball, not through it
        goal[i].hold = false;
        return;
      }
    }
    goal[i].s = clamp(s, -RODS[i].travel, RODS[i].travel);
  }

  /** Kick a ball that rolls onto the men without stopping it first, if it sees the chance. */
  function firstTime(state, i, dt) {
    const f = first[i];
    if (f.t > 0) {
      f.t -= dt;
      struck[i] = state.t + L.react + 0.05;
      if (state.rods[side][i].a > 1) f.t = 0;
      return f.t > 0;
    }
    const rod = state.rods[side][i];
    const F = (ball.y - rodY(side, i, state.gap)) * fwd;
    const vf = ball.vy * fwd;
    if (F > 0.12 || F < -0.06) f.ready = true;
    const at = F + vf * 0.022;
    if (len2(ball.vx, ball.vy) > (i === GOALIE || i === DEFENSE ? 1.2 : 2.5)) return false; // too fast: just stop it
    if (F < 0.012 || at > 0.052 || at < 0.012 || Math.abs(rod.a) > 0.3 || len2(ball.vx, ball.vy) < 0.12) return false;
    if (f.ready) {
      f.ready = false;
      f.will = rand() < L.snap;
    }
    if (!f.will) return false;
    const x = ball.x + ball.vx * 0.03;
    if (!RODS[i].men.some((m) => Math.abs(x - m - rod.s) < 0.019)) return false;
    if (masked(state, i, x)) return false;
    f.t = 0.08 + 1.6 / L.turn;
    away = { rod: i, t: state.t + 0.35 };
    think(state); // the rods ahead lift at once
    return true;
  }

  /** A ball that lies at its men's feet and will not come away: over it, and drag it back out. True while it does. */
  function dig(state, dt) {
    if (state.phase !== 'play' || len2(ball.x - rest.x, ball.y - rest.y) > 0.03) rest = { x: ball.x, y: ball.y, t: 0, tries: 0 };
    rest.t += dt;
    if (rest.t < 3) return -1;
    for (let i = 0; i < RODS.length; i++) {
      const F = (ball.y - rodY(side, i, state.gap)) * fwd;
      if (Math.abs(F) > REACH || slideTo(i, ball.x, 0).miss > TOUCH) continue;
      // The back rods take it with a corner, so that it goes out to the side and not into their goal.
      goal[i].s = cornerTo(i, ball.x, i < MIDFIELD ? (ball.x < 0 ? -0.02 : 0.02) : 0, hand[i].s);
      // Gently (see update), unless that did not move it: a goalie at his stop only brushes a ball out by the ramp.
      goal[i].a = rest.t < 3.5 ? 1 : rest.tries ? UP : -0.75;
      goal[i].hold = false;
      if (rest.t > 4) (rest.t = 1), rest.tries++;
      return i;
    }
    return -1;
  }

  /**
   * A ball driven up and down one line over and over, off the same men each time: after a while it puts a
   * man in the way, off his middle, and leaves him there to turn it. A defender does it beside the goal,
   * where a ball turned the wrong way does no harm, and a forward in front of it; if the ball does not
   * come past that rod, or he could not break it, the next rod it does pass has a go.
   */
  function bar(state, dt) {
    if (state.phase !== 'play' || Math.abs(ball.x - lane.x) > 0.02) lane = { x: ball.x, t: 0, n: 0, lo: ball.y, hi: ball.y };
    lane.t += dt;
    lane.lo = Math.min(lane.lo, ball.y);
    lane.hi = Math.max(lane.hi, ball.y);
    if (lane.t < 5) return -1;
    const near = Math.abs(lane.x) < MOUTH + 0.03;
    const turn = (near ? [3, 2, 1] : [1, 3, 2]).filter((j) => rodY(side, j, state.gap) > lane.lo && rodY(side, j, state.gap) < lane.hi && slideTo(j, ball.x, 0).miss < 0.01);
    const i = turn.length ? turn[lane.n % turn.length] : near ? 3 : DEFENSE;
    if (lane.t > 8) Object.assign(lane, { t: 2, n: lane.n + 1, lo: ball.y, hi: ball.y });
    if (len2(ball.vx, ball.vy) < 0.1) return -1; // it lies still: that is for the others to play
    const g = goal[i];
    g.s = slideTo(i, ball.x - (ball.x < 0 ? -0.02 : 0.02), hand[i].s).s;
    g.a = 0;
    g.hold = false;
    return i;
  }

  /** Rod targets for this moment: [{ s, a } x 4], as a person's hands would give them. */
  function update(state, dt) {
    if (state.t < struck[0] - 1 || state.phase === 'serve') struck.fill(0);
    const b = state.ball;
    if (seen.length && (state.t < seen[seen.length - 1].t || (state.phase === 'serve' && b.live !== seen[seen.length - 1].live))) seen.length = 0;
    seen.push({ t: state.t, x: b.x, y: b.y, vx: b.vx, vy: b.vy, live: b.live });
    while (seen.length > 2 && seen[1].t <= state.t - L.react) seen.shift();
    look -= dt;
    if (ball) {
      ball.x = clamp(ball.x + ball.vx * dt, -WALL_X, WALL_X);
      ball.y += ball.vy * dt;
    }
    if (look <= 0 || !ball) {
      look = L.look * (0.8 + 0.4 * rand());
      think(state);
    }
    if (state.phase !== 'play') shot = null;
    const digs = dig(state, dt);
    if (digs >= 0) shot = null;
    const bars = digs < 0 && !(shot && (shot.swing > 0 || shot.sweep > 0)) ? bar(state, dt) : -1;
    if (bars >= 0) shot = null;
    if (shot) playBall(state, dt);
    return hand.map((h, i) => {
      const g = goal[i];
      const meant = digs === i || bars === i || (shot && shot.rod === i && (shot.swing > 0 || shot.sweep > 0));
      if (!meant) mind(state, i);
      const kick = digs !== i && !(shot && shot.rod === i) && state.phase === 'play' && firstTime(state, i, dt);
      const swinging = kick || (shot && shot.rod === i && shot.swing > 0);
      const ds = L.slide * dt;
      const da = (kick ? L.turn : swinging ? shot.rate : digs === i && g.a < 0 && h.a < 0.4 ? (rest.tries ? 14 : 5) : Math.min(L.turn, 22)) * dt;
      if (!swinging) h.s += clamp(g.s - h.s, -ds, ds);
      if (swinging || !g.hold) h.a += clamp((kick ? THROUGH : g.a) - h.a, -da, da);
      return { s: h.s, a: h.a };
    });
  }

  return { update, side, level };
}
