// A. Curtain up: the lockup, then the green pulls up to Home's band. No 3D.
import { lockup, lockupIn, land, handOver, openSize } from './parts.js';

export default {
  id: 'A', name: 'Curtain up', ms: 1720,
  layout: (c) => ({ L: lockup(c, c.W / 2, c.H * 0.485, openSize(c)) }),
  draw(c, { L }, t) {
    if (t < 700) lockupIn(c, L, t); else land(c, L, t, 760, 760);
    handOver(c, t, this.ms);
  },
};
