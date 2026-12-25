// Foosball, the view: the parts all three scenes share. One table, three finishes: the boards of the cabinet, the
// playfield, the goals and the board with the two handle wells are the same boxes everywhere (table.js's
// measurements); each scene gives them its own materials, legs and room.
//
// Material numbers the scenes agree on: 0 the floor, 1 the playfield, 2 the cabinet, 3 the inside of a goal,
// 6 the handle board, 7 the wells' lining, 8 legs. A scene's own things have the others.

import { TABLE } from './table.js';
import { padXY } from './view-layout.js';

const { W, WALL_H, RAIL, END, GOAL_W, GOAL_H, GOAL_D, H } = TABLE;
export const SKIRT = 0.235; // the cabinet's boards go this far below the playfield

export function tableParts(o, lay, { bevel = 0.0025, legs = true } = {}) {
  const { FL, OY } = lay, mid = (WALL_H - SKIRT) / 2, hz = (WALL_H + SKIRT) / 2;
  o.box(0, [0, 0, -0.006], [W / 2 + 0.002, FL + 0.002, 0.006], 1, 1e-4);
  for (const x of [-1, 1]) o.box(0, [x * (W / 2 + RAIL / 2), 0, mid], [RAIL / 2, OY, hz], 2, bevel);
  const bw = (W / 2 - GOAL_W / 2) / 2, bx = GOAL_W / 2 + bw;
  for (const y of [-1, 1]) {
    for (const x of [-1, 1]) o.box(0, [x * bx, y * (FL + END / 2), mid], [bw, END / 2, hz], 2, bevel);
    o.box(0, [0, y * (FL + END / 2), (GOAL_H + WALL_H) / 2], [GOAL_W / 2 + 0.001, END / 2, (WALL_H - GOAL_H) / 2], 2, bevel); // over the mouth
    o.box(0, [0, y * (FL + (GOAL_D + END) / 2 - 0.004), (GOAL_H - SKIRT) / 2], [GOAL_W / 2 + 0.001, (END - GOAL_D) / 2 - 0.004, (GOAL_H + SKIRT) / 2], 3, 1e-4); // the back of the box
    o.box(0, [0, y * (OY - 0.003), (GOAL_H - SKIRT) / 2], [GOAL_W / 2 + 0.001, 0.003, (GOAL_H + SKIRT) / 2], 2, 1e-4); // the cabinet's outside, behind it
    o.box(0, [0, y * (FL + GOAL_D / 2), -0.035], [GOAL_W / 2 + 0.001, GOAL_D / 2, 0.01], 3, 1e-4); // and its floor, a step down
  }
  if (!legs) return;
  for (const y of [-1, 1]) for (const x of [-1, 1]) {
    o.box(1, [x * (W / 2 - 0.02), y * (OY - 0.075), -(SKIRT + H - 0.03) / 2], [0.045, 0.045, (H - 0.03 - SKIRT) / 2], 8, 0.006);
    o.rod(1, [x * (W / 2 - 0.02), y * (OY - 0.075), -H + 0.004], [x * (W / 2 - 0.02), y * (OY - 0.075), -H + 0.02], 0.026, 9);
  }
}

/** The handle boards: a board with a well for each handle, from the pads of a layout (view-layout.js). */
export function boardParts(o, q) {
  const s = q.s, plates = new Map();
  for (const p of q.pads) { if (!plates.has(p.plate)) plates.set(p.plate, []); plates.get(p.plate).push(p); }
  for (const [pl, ws] of plates) {
    const dep = Math.max(...ws.map((p) => p.thick)) * 0.72 / s, T = 0.004;
    const slab = (x0, y0, x1, y1, z = 0, mat = 6, th = dep + T) => { const a = padXY(q, x0, y1), b = padXY(q, x1, y0); o.box(0, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, z - th / 2], [(b[0] - a[0]) / 2, (b[1] - a[1]) / 2, th / 2], mat, 1e-4); };
    { const a = padXY(q, pl.x, pl.y + pl.h), b = padXY(q, pl.x + pl.w, pl.y); o.plates.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (b[0] - a[0]) / 2, (b[1] - a[1]) / 2]); }
    ws.sort((a, b) => a.x - b.x);
    const y0 = ws[0].y, y1 = y0 + ws[0].h, x1 = pl.x + pl.w, yb = pl.y + pl.h;
    slab(pl.x, pl.y, x1, y0); slab(pl.x, y1, x1, yb); // over and under the wells
    let x = pl.x;
    for (const w of ws) { slab(x, y0, w.x, y1); x = w.x + w.w; }
    slab(x, y0, x1, y1);
    slab(pl.x + 2, y0 - 1, x1 - 2, y1 + 1, -dep, 7, 0.006);
    for (const w of ws) {
      const c = padXY(q, w.x + w.w / 2, w.y + w.h / 2); o.wells.push([c[0], c[1], w.w / 2 / s, w.h / 2 / s]);
      const lh = Math.min(w.lab, 24) * (q.strip ? 0.45 : 0.5), below = pl.y + pl.h - (w.y + w.h), above = w.y - pl.y, off = w.dir > 0 ? w.y + w.h + Math.min(below * (q.strip ? 0.59 : 0.5), w.lab * 0.75) : w.y - Math.min(above / 2, w.lab * 0.75);
      const l = padXY(q, w.x + w.w / 2, off); o.labels.push({ at: [l[0], l[1], (lh * 8) / s, lh / s], which: w.handle === 'def' ? 0 : 1, dir: w.dir });
      w.dep = dep; // the view needs it for the handle's shadow
    }
  }
}

/** The two score places on each end of the cabinet's top: { c middle, r, u half sides, near, own } own: the reader's own number. */
export function endBoards(lay, hw, hh, x = 0.222) {
  const y = lay.FL + END / 2, z = WALL_H + 0.0006, out = [];
  for (const near of lay.view === 0 && lay.duo ? [true] : [true, false]) for (const own of [true, false]) {
    const e = near ? 1 : -1;
    out.push({ c: [(own ? -x : x) * e, -y * e, z], r: [hw * e, 0, 0], u: [0, hh * e, 0], near, own });
  }
  return out;
}
