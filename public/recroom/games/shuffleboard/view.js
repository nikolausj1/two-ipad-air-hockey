// Shuffleboard view: flat, deliberately unstyled. Draws in lane coordinates;
// the caller has already applied lane.applyLaneTransform. See CONTRACT 7.

import { ST, FALL_S } from './sim.js';
import { PUCK, INK } from './theme.js';

export const GHOST_MS = 500;

const COL = {
  gutter: '#161a20',
  board: '#2f5d46',
  bandA: '#34674d',
  line: '#e6e6e6',
  foulNear: '#e07a5f',
  foulFar: '#f2cc8f',
  numeral: 'rgba(255,255,255,0.28)',
  cutLine: '#ff6ec7',
  ring: '#fff3b0',
  pill: 'rgba(16,20,26,0.9)',
  pillText: '#ffffff',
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
    ctx.fillStyle = PUCK[owner === 0 ? 0 : 1].fill;
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(2, g.r * 0.1) * scale;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(2, g.r * 0.14) * scale;
    ctx.beginPath();
    if (PUCK[owner === 0 ? 0 : 1].mark === 'ring') {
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

  function isCounted(counted, id) {
    for (let i = 0; i < counted.length; i++) if (counted[i].id === id) return counted[i];
    return null;
  }

  // Bright pulsing ring around a counted puck.
  function highlight(ctx, p, nowMs) {
    const pulse = 0.5 + 0.5 * Math.sin(nowMs / 200);
    ctx.save();
    ctx.globalAlpha = 0.65 + 0.35 * pulse;
    ctx.strokeStyle = COL.ring;
    ctx.lineWidth = g.r * (0.18 + 0.08 * pulse);
    ctx.beginPath();
    ctx.arc(p.x, p.y, g.r * 1.2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Value label on a dark pill. `side` false: offset along the screen's "up" so it
  // never covers the marking. `side` true (one iPad, a label for each end): offset
  // to the reader's right, so the two labels sit either side of the puck.
  function label(ctx, p, value, upright, side) {
    const r = g.r;
    let dx = Math.sin(upright);
    let dy = -Math.cos(upright);
    if (side) {
      dx = Math.cos(upright);
      dy = Math.sin(upright);
    }
    let lx = p.x + dx * r * 2;
    let ly = p.y + dy * r * 2;
    // A deep puck's label would hang off the end of the table: put it on the other side.
    if (!side && (ly < g.y0 + r * 0.8 || ly > g.y1 - r * 0.8)) {
      lx = p.x - dx * r * 2;
      ly = p.y - dy * r * 2;
    }
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(upright);
    ctx.fillStyle = COL.pill;
    const w = r * 1.8;
    const h = r * 1.6;
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.fillStyle = COL.pillText;
    ctx.font = `bold ${r * 1.3}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(value), 0, 0);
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

      const sum = frame.summary || null;
      const counted = sum && sum.counted ? sum.counted : [];
      const nowMs = frame.nowMs || 0;
      const upright = frame.upright || 0;
      // One iPad: a second label per puck, turned to the player at the other end.
      const both = typeof frame.upright2 === 'number';

      if (sum && typeof sum.cutY === 'number') hline(ctx, sum.cutY, COL.cutLine, 4, [18, 12]);

      const ghosts = frame.ghosts;
      if (ghosts) {
        for (const gh of ghosts) {
          const f = Math.min(1, Math.max(0, gh.ageMs / GHOST_MS));
          puck(ctx, gh.owner, gh.x, gh.y, 1 - f, 1 - f);
        }
      }

      const pucks = frame.pucks || [];
      const dim = counted.length > 0 ? 0.35 : 1;
      for (const p of pucks) {
        if (p.st === ST.FALLING) {
          const f = Math.min(1, Math.max(0, p.fallS / FALL_S)); // fallS counts up from 0 to FALL_S
          puck(ctx, p.owner, p.x, p.y, 1 - f, 1 - f);
        } else {
          puck(ctx, p.owner, p.x, p.y, 1, isCounted(counted, p.id) ? 1 : dim);
        }
      }
      if (counted.length > 0) {
        for (const p of pucks) {
          if (p.st === ST.FALLING) continue;
          const c = isCounted(counted, p.id);
          if (c) highlight(ctx, p, nowMs);
        }
        for (const p of pucks) {
          if (p.st === ST.FALLING) continue;
          const c = isCounted(counted, p.id);
          if (!c) continue;
          label(ctx, p, c.value, upright, both);
          if (both) label(ctx, p, c.value, frame.upright2, true);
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
