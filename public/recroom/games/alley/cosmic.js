// Skee Ball's Cosmic scene for the Overhead view (CONTRACT-scenes.md section 9): a black glass machine afloat in deep
// space, eight moons for balls and the sun for the ninth. play.js loads this module the first time the scene is Cosmic
// and gives what it makes to view.js, which asks it for the pieces it would otherwise paint itself. The rules, the
// places of things and the order they are drawn in stay view.js's.
//
//   const cosmic = createCosmic();        // throws where there is no WebGL2: the caller stays with Classic
//   view.setScene(cosmic);                // null: Classic again
//   cosmic.dispose();
//
// One WebGL2 canvas, never shown, does two jobs a frame: the sky (cosmic-sky.js) in its upper part and the sheet of
// lit balls (cosmic-balls.js) in its lower; each is copied once to where the 2D picture wants it.

import { createKit } from '../../gl/kit.js';
import { ST } from './sim.js';
import { BALLS } from './rules.js';
import { COSMIC, COSMIC_MOTION } from './theme.js';
import { createSky, skyMap, skyClock, stillSky } from './cosmic-sky.js';
import { createBalls, BALL_RGB, SUN } from './cosmic-balls.js';
import { bakeCosmicMachine, valueRgb, rgba, mixc } from './cosmic-machine.js';
import { createFx } from './cosmic-fx.js';
import { cosmicFront } from './cosmic-front.js';

const TAU = Math.PI * 2;
const SKY_PX = 1.25; // the sky's px a CSS px: soft clouds and small stars, stretched to the screen
export const MAX_BALL_PX = 84; // the largest radius a ball is shaded at, device px

export function createCosmic() {
  const glc = document.createElement('canvas');
  let sky = null;
  let balls = null;
  const build = () => {
    sky = createSky(kit);
    balls = createBalls(kit);
  };
  const kit = createKit(glc, {
    alpha: true,
    antialias: false,
    onLost() {
      sky = null;
      balls = null;
    },
    onRestored() {
      try {
        build();
      } catch (err) {
        console.error('alley cosmic:', err);
        sky = null;
        balls = null;
      }
    },
  });
  try {
    build();
  } catch (err) {
    kit.dispose();
    throw err;
  }
  const gl = kit.gl;
  const fx = createFx();
  const sheet = document.createElement('canvas');
  const sc = sheet.getContext('2d');
  let sm = null; // the sky's map to this screen
  let skyW = 0;
  let skyH = 0;
  let sheetW = 0;
  let sheetH = 0;
  let still = false;
  let now = 0;
  let machine = null; // the baked machine in use
  let doubled = false; // its pockets show the sun's numbers
  let live = []; // the states drawn this frame
  let sun = null; // the sun's state, while it is on the table
  const alive = () => !!sky && !!balls && !kit.lost;

  function fit() {
    const w = Math.max(1, skyW, sheetW);
    const h = Math.max(1, skyH + sheetH);
    if (glc.width !== w || glc.height !== h) {
      glc.width = w;
      glc.height = h;
    }
  }

  /**
   * Which ball number `n` of a run of `total` is: eight moons in order, then the sun. A tie-break's one ball is a
   * moon, for it pays once and only the sun pays double (rules.js `pocketValue`).
   */
  const kindAt = (n, total, id) => (total === BALLS ? Math.max(0, Math.min(SUN, n - 1)) : (id - 1) % SUN);

  /** The sky as it is now, on a canvas of its own: the wall behind the machine's front. */
  function skyPicture() {
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, skyW);
    cv.height = Math.max(1, skyH);
    if (alive() && sm && skyW > 1) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, glc.height - skyH, skyW, skyH);
      sky.draw(sm.map, sm.view);
      cv.getContext('2d').drawImage(glc, 0, 0, skyW, skyH, 0, 0, skyW, skyH);
    }
    return cv;
  }

  return {
    MAX_BALL_PX,
    /** The result's front in this scene (glide.js). */
    frontSkin: cosmicFront(skyPicture),

    bake(g, want) {
      machine = bakeCosmicMachine(g, want);
      doubled = false;
      return machine;
    },

    /**
     * The pockets' numbers: doubled and in the sun's gold while the sun is in play (`on`), else their own. The bands
     * of the picture that hold them are swapped, so a wall painted back over a ball carries the same number.
     */
    double(on, g) {
      if (!machine || on === doubled) return;
      doubled = on;
      for (const t of machine.tiles) if (t.sun) t.canvas = on ? t.sun : t.plain;
      fx.flare(g, on, now);
    },

    /** The sky, over the whole canvas (identity transform). `room`: { lane, cfg, w, h, solo }. */
    backdrop(ctx, w, h, room) {
      still = stillSky();
      if (!alive() || !room) {
        ctx.fillStyle = COSMIC.bg;
        ctx.fillRect(0, 0, w, h);
        return;
      }
      const q = Math.min(1, (SKY_PX * room.w) / w); // the sky's px a device px
      skyW = Math.max(1, Math.round(w * q));
      skyH = Math.max(1, Math.round(h * q));
      fit();
      sm = skyMap(room.lane, room.cfg, room.w, room.h, skyW / room.w, room.solo, sm);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, glc.height - skyH, skyW, skyH);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, glc.height - skyH, skyW, skyH);
      sky.draw(sm.map, sm.view);
      gl.disable(gl.SCISSOR_TEST);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(glc, 0, 0, skyW, skyH, 0, 0, w, h);
    },

    /**
     * Before the balls of a frame are drawn: which moon each one is, and all of them lit in one go. The turn is the
     * one they had at the last frame, which no eye can tell.
     */
    begin(fr, g, rpx, stateOf) {
      now = fr.nowMs || 0;
      this.double(!!fr.sunUp, g);
      const total = fr.total > 0 ? fr.total : BALLS;
      const first = fr.firstId | 0 || 1;
      const order = fr.order || [];
      const n = Math.max(0, Math.min(12, Math.floor(fr.waiting || 0)));
      const at = fr.hand ? 1 : 0;
      live = [];
      const add = (id, nth, dropping) => {
        const st = stateOf(id);
        if (!dropping) st.gone = false;
        if (nth > 0) st.kind = kindAt(nth, total, id);
        else if (st.kind === undefined) st.kind = (id - 1) % SUN;
        live.push(st);
      };
      for (let i = 0; i < n; i++) add(first + i, order[at + i], false);
      for (const b of fr.balls || []) add(b.id, fr.nthOf ? fr.nthOf(b.id) : 0, b.st === ST.DROP);
      if (fr.hand) add(fr.hand.id, order[0], false);
      sun = null;
      for (const st of live) {
        if (st.kind === SUN) sun = st;
        if (!st.warm) st.warm = [0, 0, 1, 0];
      }
      for (const st of live) {
        st.warm[3] = 0;
        if (!sun || st === sun || sun.sx === undefined || st.sx === undefined) continue;
        const dx = sun.sx - st.sx;
        const dy = sun.sy - st.sy;
        const d = Math.hypot(dx, dy) || 1;
        const l = Math.hypot(d, 0.45 * d);
        st.warm[0] = dx / l;
        st.warm[1] = -dy / l;
        st.warm[2] = (0.45 * d) / l;
        st.warm[3] = 2.4 / (1 + Math.pow(d / (2.4 * g.r), 2));
      }
      if (!alive() || !live.length) return;
      const s = balls.size(rpx);
      sheetW = s.w;
      sheetH = s.h;
      fit();
      if (sheet.width !== s.w || sheet.height !== s.h) {
        sheet.width = s.w;
        sheet.height = s.h;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      balls.draw(live, rpx, 0, still ? 24 : (skyClock() % 3600) * COSMIC_MOTION);
      sc.globalCompositeOperation = 'copy';
      sc.drawImage(glc, 0, glc.height - s.h, s.w, s.h, 0, 0, s.w, s.h);
    },

    /** Under the balls: the sun's light on the glass and the rails, and the trails. */
    under(ctx, g) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      if (sun && sun.sx !== undefined && !sun.gone) fx.sunlight(ctx, g, sun, false, now, still);
      fx.trails(ctx, live, g.r, now, still);
      ctx.restore();
    },

    /** Over the balls and the walls: the sun's bloom, and the pockets. */
    over(ctx, g) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      if (sun && sun.sx !== undefined && !sun.gone) fx.sunlight(ctx, g, sun, true, now, still);
      fx.bursts(ctx, g, now, still);
      ctx.restore();
    },

    /** The dark a ball puts on the glass, and its own colour lying in it. The sun has none. Returns the box it covers. */
    shadow(ctx, st, x, y, h, fade, flat, r) {
      const ky = flat === undefined ? 1 : flat;
      const up = Math.max(0, h);
      const rad = r * (1.35 + (0.12 * up) / r);
      if (st.kind !== SUN) {
        const sx = x + 0.08 * r + up * 0.19;
        const sy = y + (0.12 * r + up * 0.29) * ky;
        const a = Math.max(0.25, 0.8 - (0.12 * up) / r) * fade;
        fx.put(ctx, [0, 0, 6], sx, sy, rad * 1.15, rad * 1.15 * ky, a);
        ctx.globalCompositeOperation = 'lighter';
        fx.put(ctx, BALL_RGB[st.kind], x, y, 2 * r, 2 * r * ky, 0.24 * fade);
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;
      }
      return [x - rad * 1.3, y - rad * 1.3 * ky, x + rad * 1.4 + up * 0.2, y + rad * 1.4 * ky + up * 0.3];
    },

    /** How far from its middle a ball's picture reaches: the walls in front go back over all of it. */
    reach(st, rr) {
      return st.kind === SUN && !st.gone && st.cell ? rr * st.cell.half : rr * 1.3;
    },

    /** A ball going down a pocket (`u` 0..1): its light stays outside the mouth, its body is cut by it. */
    sink(ctx, st, b, ring, g, x, y, f, u) {
      if (!st.gone) {
        st.gone = true;
        fx.pocket(b, ring, g, st.kind, now);
      }
      if (st.kind !== SUN) return;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      fx.put(ctx, [255, 150, 44], x, y, 3 * g.r * f, 3 * g.r * f, 0.8 * (1 - u));
      ctx.restore();
      ctx.globalAlpha = 1;
    },

    /** One ball. `rolling`: on the lane or over the board, so it leaves a trail. */
    body(ctx, st, x, y, f, dark, r, rolling) {
      st.sx = x;
      st.sy = y;
      const R = r * f;
      const cell = st.cell;
      if (alive() && cell) {
        const h = cell.half * R;
        if (st.gone) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(x, y, R * 1.02, 0, TAU);
          ctx.clip();
        }
        ctx.drawImage(sheet, cell.x, cell.y, cell.s, cell.s, x - h, y - h, 2 * h, 2 * h);
        if (st.gone) ctx.restore();
      } else {
        // The GPU was taken away for a moment: a plain lit ball in its colour.
        const c = BALL_RGB[st.kind];
        const gr = ctx.createRadialGradient(x - R * 0.35, y - R * 0.4, 0, x, y, R);
        gr.addColorStop(0, rgba(mixc(c, COSMIC.white, 0.6), 1));
        gr.addColorStop(1, rgba(mixc(c, [6, 4, 18], st.kind === SUN ? 0.1 : 0.65), 1));
        ctx.fillStyle = gr;
        ctx.beginPath();
        ctx.arc(x, y, R, 0, TAU);
        ctx.fill();
      }
      if (st.gone && st.kind !== SUN && dark > 0) {
        ctx.fillStyle = `rgba(2,1,10,${dark})`;
        ctx.beginPath();
        ctx.arc(x, y, R, 0, TAU);
        ctx.fill();
      }
      if (rolling && !st.gone) fx.note(st, x, y, r, now);
    },

    /** The colours of a ball's knock on a ring's rim: in place of Classic's creams. */
    hitInk(ring) {
      const c = valueRgb(ring.value);
      return { glow: rgba(mixc(c, COSMIC.white, 0.5), 1), arc: rgba(c, 1), core: '#ffffff', ghost: rgba(mixc(c, COSMIC.white, 0.3), 1), shock: rgba(mixc(c, COSMIC.white, 0.4), 1) };
    },

    clear() {
      fx.clear();
    },

    dispose() {
      fx.dispose();
      kit.dispose();
      const lose = gl.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
      glc.width = glc.height = 1;
      sheet.width = sheet.height = 1;
      sky = null;
      balls = null;
    },
  };
}

