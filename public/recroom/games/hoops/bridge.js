// Hoops on two iPads: the long cabinet's position warp. Pure maths: no DOM, no clock, no state.
// See docs/rec-room/CONTRACT-hoops.md section 14.
//
// The sim's machine is 0.85 m deep and stays so. On two iPads each machine is drawn about 3 m long: the
// view splices a "bridge" into the ramp between the tray and the hoop and places the balls through
// `warpY`. The sim's coordinates are "true"; the picture's are "visual". Visual x and z equal true
// x and z; only y moves. Nothing here touches the sim, the rules or the throw.

import { floorZ } from './tuning.js';

/** Where the stretch sits, in true metres. */
export const BRIDGE = {
  y0: 0.34, // on the floor the stretch starts here (beyond every ball that rests in the tray)
  y1: 0.48, // and ends here (before a ball touching the rim's front, centre at about 0.49)
  yAir: 0.2, // high in the air it starts here (MACHINE.holdMaxY: a held ball is never stretched)
  h0: 0.2, // a ball lower than this above the ramp counts as on the floor
  h1: 0.75, // at this height the start has moved all the way to yAir
  ease: 0.5, // how much smoothstep is mixed in for a ball in the air (0 on the floor)
};

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * True (y, z) of a ball's centre -> visual y. `len` 0 gives y back unchanged.
 * @param {object} geo the TRUE geometry (tuning.js machineGeometry())
 */
export function warpY(geo, len, y, z) {
  if (!(len > 0)) return y;
  const h = Math.max(0, z - floorZ(geo, y));
  const lift = clamp01((h - BRIDGE.h0) / (BRIDGE.h1 - BRIDGE.h0));
  const ya = BRIDGE.y0 - lift * (BRIDGE.y0 - BRIDGE.yAir);
  const t = clamp01((y - ya) / (BRIDGE.y1 - ya));
  const e = BRIDGE.ease * lift;
  return y + len * ((1 - e) * t + e * t * t * (3 - 2 * t));
}

/**
 * The machine's geometry in visual coordinates: a copy of `geo` (tuning.js machineGeometry()) with
 * everything at or beyond the gate moved `len` back, and `bridge` describing the stretch. `len` 0
 * gives an object equal to `geo` with `bridge: null`.
 */
export function visualGeometry(geo, len) {
  const out = { ...geo, bridge: null };
  if (!(len > 0)) return out;
  out.gateY = geo.gateY + len;
  out.rimY = geo.rimY + len;
  out.rampEndY = geo.rampEndY + len;
  out.backY = geo.backY + len;
  out.bridge = { y0: BRIDGE.y0, y1: BRIDGE.y1, len, z0: floorZ(geo, BRIDGE.y0), z1: floorZ(geo, BRIDGE.y1) };
  return out;
}

/** The ramp's height at visual y: three straight pieces (true slope, the long flat stretch, true slope). */
export function visualFloorZ(vgeo, yv) {
  const b = vgeo.bridge;
  if (!b) return yv <= vgeo.trayLen ? 0 : (yv - vgeo.trayLen) * vgeo.rampSlope;
  if (yv <= vgeo.trayLen) return 0;
  if (yv <= b.y0) return (yv - vgeo.trayLen) * vgeo.rampSlope;
  const yEnd = b.y1 + b.len;
  if (yv <= yEnd) return b.z0 + ((yv - b.y0) * (b.z1 - b.z0)) / (yEnd - b.y0);
  return b.z1 + (yv - yEnd) * vgeo.rampSlope;
}
