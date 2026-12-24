// Air Hockey's scenes in Rec Room: their names, in the order the Scene row shows them, and the
// skin each one hands the view (core/view.js, createView's fourth argument). A skin is a plain
// object of optional hooks; the interface is docs/rec-room/CONTRACT-airhockey-scenes.md.
// A scene whose module returns null, or throws, plays in the view's own picture.
import { createSkin as arcade } from './arcade.js';
import { createSkin as retro } from './retro.js';
import { createSkin as cosmic } from './cosmic.js';
import { bakeWarm, bakeRelease } from './bake.js';

// The mallets of Arcade and Retro (mallet3d.js): MALLET_STYLES (names), malletStyle(table) and, for the
// dev pages, setMalletStyle(n). Arcade plays with Tournament and Retro with Clear; 0 is a scene's own sprites.
export { MALLET_STYLES, malletStyle, setMalletStyle } from './mallet3d.js';

export const LOOKS = ['Arcade', 'Retro', 'Cosmic'];
export const LOOK_IDS = ['arcade', 'retro', 'cosmic'];
export const DEFAULT_LOOK = 0;
/** Scenes with a light table (white laminate, cream): pale controls laid over the rink need a dark ground. */
const LIGHT = [true, true, false];
const MAKERS = [arcade, retro, cosmic];

/** A scene's index when `i` is one, else undefined. */
export function lookIndex(i) {
  return Number.isInteger(i) && i >= 0 && i < LOOKS.length ? i : undefined;
}

/** True when scene `i` has a light table. */
export function lookIsLight(i) {
  return !!LIGHT[lookIndex(i) ?? DEFAULT_LOOK];
}

/** A fresh skin for scene `i` (one per view: a skin keeps its bitmaps), or null. */
export function skinFor(i) {
  const k = lookIndex(i);
  try {
    return MAKERS[k === undefined ? DEFAULT_LOOK : k]() || null;
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('airhockey scene:', e && (e.stack || e.message));
    return null;
  }
}

/** Compile the lighting bake's shaders early, in the background (Arcade and Retro are lit with it). */
export function warmScenes() {
  try {
    if (typeof document !== 'undefined') bakeWarm();
  } catch {
    /* no WebGL2: the scenes paint a flat picture */
  }
}

/** The game is being left: give the bake's GPU memory back. */
export function releaseScenes() {
  try {
    bakeRelease();
  } catch {
    /* nothing to release */
  }
}
