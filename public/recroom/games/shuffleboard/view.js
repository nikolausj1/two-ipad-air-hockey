// Shuffleboard view: flat, deliberately unstyled. Draws in lane coordinates;
// the caller has already applied lane.applyLaneTransform. See CONTRACT 7.

import { ST, FALL_S } from './sim.js';

const COL = {
  gutter: '#161a20',
  board: '#2f5d46',
  bandA: '#34674d',
  line: '#e6e6e6',
  foulNear: '#e07a5f',
  foulFar: '#f2cc8f',
  numeral: 'rgba(255,255,255,0.28)',
  outline: '#10141a',
  puck0: '#f2b134', // amber, ring
  puck1: '#4cc3f0', // cyan, cross
  mark: '#10141a',
};

/**
 * @param {{ geo: object, tuning: object }} opts
 */
export function createView({ geo, tuning }) {
  let g = geo;
  let tu = tuning;

  function puck(ctx, owner, x, y, scale, alpha) {
    const r = g.r * scale;
    if (r <= 0 || alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = owner === 0 ? COL.puck0 : COL.puck1;
    ctx.strokeStyle = COL.outline;
    ctx.lineWidth = Math.max(2, g.r * 0.1) * scale;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = COL.mark;
    ctx.lineWidth = Math.max(2, g.r * 0.14) * scale;
    ctx.beginPath();
    if (owner === 0) {
      ctx.arc(x, y, r * 0.55, 0, Math.PI * 2); // ring
    } else {
      const d = r * 0.55; // cross
      ctx.moveTo(x - d, y - d);
      ctx.lineTo(x + d, y + d);
      ctx.moveTo(x + d, y - d);
      ctx.lineTo(x - d, y + d);
    }
    ctx.stroke();
    ctx.restore();
  }

  function hline(ctx, y, color, width, dash) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(g.x0, y);
    ctx.lineTo(g.x1, y);
    ctx.stroke();
    ctx.restore();
  }

  function numeral(ctx, text, ya, yb) {
    const size = Math.min((yb - ya) * 0.8, (g.x1 - g.x0) * 0.4);
    ctx.save();
    ctx.fillStyle = COL.numeral;
    ctx.font = `bold ${size}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Lane coordinates, no rotation: reads upright for a shooter at y = L looking toward y = 0.
    ctx.fillText(text, (g.x0 + g.x1) / 2, (ya + yb) / 2);
    ctx.restore();
  }

  return {
    /** Replace geometry and tuning. */
    setGeo(geo2, tuning2) {
      g = geo2;
      tu = tuning2;
    },

    /**
     * @param {CanvasRenderingContext2D} ctx lane transform already applied
     * @param {{ pucks: object[], hand: null|{owner:number,x:number,y:number,held:boolean}, turn: number, phase: string, nowMs: number }} frame
     */
    draw(ctx, frame) {
      ctx.fillStyle = COL.gutter;
      ctx.fillRect(0, 0, g.W, g.L);
      ctx.fillStyle = COL.board;
      ctx.fillRect(g.x0, g.y0, g.x1 - g.x0, g.y1 - g.y0);

      // Scoring zones: 3 (far end), 2, 1.
      ctx.fillStyle = COL.bandA;
      ctx.fillRect(g.x0, g.zone3Y, g.x1 - g.x0, g.zone2Y - g.zone3Y);
      numeral(ctx, '3', g.y0, g.zone3Y);
      numeral(ctx, '2', g.zone3Y, g.zone2Y);
      numeral(ctx, '1', g.zone2Y, g.farFoulY);
      hline(ctx, g.zone3Y, COL.line, 3, null);
      hline(ctx, g.zone2Y, COL.line, 3, null);
      hline(ctx, g.farFoulY, COL.foulFar, 5, null);
      hline(ctx, g.nearFoulY, COL.foulNear, 5, [24, 16]);

      const pucks = frame.pucks || [];
      for (const p of pucks) {
        if (p.st === ST.FALLING) {
          const f = Math.min(1, Math.max(0, p.fallS / FALL_S)); // fallS counts up from 0 to FALL_S
          puck(ctx, p.owner, p.x, p.y, 1 - f, 1 - f);
        } else {
          puck(ctx, p.owner, p.x, p.y, 1, 1);
        }
      }

      const h = frame.hand;
      if (h) {
        if (h.held) {
          // Soft shadow under the finger, puck slightly raised.
          ctx.save();
          ctx.fillStyle = 'rgba(0,0,0,0.3)';
          ctx.beginPath();
          ctx.arc(h.x + g.r * 0.12, h.y + g.r * 0.18, g.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          puck(ctx, h.owner, h.x, h.y, 1.08, 1);
        } else {
          const pulse = Math.sin((frame.nowMs || 0) / 260);
          puck(ctx, h.owner, h.x, h.y, 1 + 0.05 * pulse, 0.85 + 0.15 * pulse);
        }
      }
    },
  };
}
