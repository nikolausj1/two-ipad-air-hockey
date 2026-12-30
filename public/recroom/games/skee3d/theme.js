// Skee Ball in 3D: the palette. The same machine as the classic game (games/alley/theme.js): yellow
// enamel rails, red cork runway, cream rings on a sage board, a black marquee glass with red and
// cream script and pink digits, red enamel front, wooden balls, now in a dark arcade under a warm
// spot. Colours are sRGB 0..1 unless a name says linear. Pure data: no DOM.
// See docs/rec-room/CONTRACT-skee3d.md section 6.

/** sRGB 0..1 to linear. */
export function lin(c) {
  return c.map((v) => Math.pow(v, 2.2));
}

/** A '#rrggbb' to sRGB 0..1. */
export function hex(h) {
  const n = parseInt(h.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** sRGB 0..1 to a CSS colour. */
export function css(c, a = 1) {
  const r = Math.round(c[0] * 255), g = Math.round(c[1] * 255), b = Math.round(c[2] * 255);
  return a >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a})`;
}

/** The classic machine's colours (copied from games/alley/theme.js PALETTE, so this folder stands alone). */
export const PAL = {
  yellow: '#b78916',
  yellowDark: '#8a5f0a',
  cork: '#5e1812',
  corkDark: '#2e0a07',
  cream: '#efe6cf',
  creamDark: '#b3a584',
  ink: '#17130f',
  board: '#b9c2b0',
  boardDark: '#8a978a',
  glass: '#0c0b0d',
  pink: '#ff2e9a',
  pinkOff: '#3b1230',
  aluminium: '#b8bcc0',
  steel: '#8e949a',
  lampCream: '#f6ecc9',
  lampGold: '#c9a24a',
  red: '#8a2018', // the front's enamel
  redDark: '#5d130f',
};

/** Font stacks from fonts an iPad already has (as the classic game). */
export const FONT = {
  marquee: '"Superclarendon", "Rockwell", "Clarendon", "Copperplate", "Georgia", serif',
  plate: '"Futura", "Avenir Next Condensed", "Gill Sans", "Trebuchet MS", "Arial Narrow", sans-serif',
  numeral: '"Futura", "Avenir Next Condensed", "DIN Condensed", "Arial Rounded MT Bold", "Helvetica Neue", sans-serif',
};

/**
 * Nine woods (the classic's `WOODS`, trimmed to what a turned ball's shader needs): base / dark /
 * light colours, rings = growth rings per metre of log, burl = how far a swirl bends them,
 * off = where the log's axis passes the ball (near: arches, far: stripes).
 */
export const WOODS = [
  { base: '#b9803f', dark: '#4a2208', light: '#e8c488', rings: 3.6, burl: 0.6, off: [3.2, 0.2, 0.3] },
  { base: '#34190c', dark: '#0a0502', light: '#8a5a30', rings: 3.0, burl: 3.6, off: [2.0, 0.5, -0.4] },
  { base: '#9a4524', dark: '#3a0f06', light: '#e08c5a', rings: 3.8, burl: 2.8, off: [1.3, -0.3, 0.6] },
  { base: '#6a4020', dark: '#1a0b04', light: '#c28d55', rings: 4.2, burl: 1.0, off: [1.2, 0.1, 1.0] },
  { base: '#cf9a52', dark: '#6a3a14', light: '#f3d49a', rings: 2.8, burl: 4.0, off: [2.6, 0.6, 0.2] },
  { base: '#a06a30', dark: '#150803', light: '#dcab6c', rings: 4.8, burl: 0.6, off: [4.5, 0.4, -0.5] },
  { base: '#90401e', dark: '#2a0c05', light: '#d9824c', rings: 3.2, burl: 3.4, off: [1.8, -0.6, 0.5] },
  { base: '#4a2a14', dark: '#0e0602', light: '#a8733f', rings: 3.6, burl: 2.4, off: [0.9, 0.8, 0.3] },
  { base: '#b06a36', dark: '#4e240c', light: '#ecb878', rings: 4.4, burl: 1.2, off: [1.6, 0, 0.9] },
];

/** The arcade's light (linear RGB intensities; the view tone-maps). */
export const LIGHT = {
  // The key: a warm spot in the ceiling over the machine, a little to the player's side, so a ball's
  // shadow falls up the lane and onto the board.
  keyDir: [-0.2, -0.46, 1.0], // toward the light (the view normalises)
  keyCol: [1.55, 1.27, 0.95],
  keyPool: [0, 1.95, 0.3, 2.7], // the pool's centre on the machine and its radius (m)
  skyCol: [0.1, 0.084, 0.125], // the room's bounce from above
  groundCol: [0.02, 0.014, 0.018],
  envTop: [0.1, 0.085, 0.13],
  envHorizon: [0.06, 0.04, 0.08],
  envSpot: [2.2, 1.9, 1.5],
  neonA: [1.0, 0.08, 0.55],
  neonB: [0.05, 0.75, 1.0],
  hoodLamp: [2.2, 1.9, 1.35], // the fluorescent tube under the hood
  glowCol: [1.0, 0.72, 0.38], // a lit ring's trim
  hundredCol: [1.0, 0.1, 0.55], // the 100 pockets
  bulbCol: [2.6, 1.8, 0.8],
  digitCol: [1.0, 0.12, 0.45], // the pink digits (emissive)
  exposure: 1.0,
  fog: [0.03, 0.018, 0.045],
  fogK: 0.07,
};

/** The room's neon (sRGB): cabinet screens and strips. */
export const NEON = [
  [1.0, 0.1, 0.6],
  [0.1, 0.75, 1.0],
  [1.0, 0.7, 0.15],
  [0.55, 0.25, 1.0],
  [0.2, 1.0, 0.5],
];

export const MATS = {
  carpet: [0.03, 0.026, 0.062],
  carpetInk: [[0.85, 0.1, 0.55], [0.1, 0.7, 0.85], [0.95, 0.8, 0.15], [0.45, 0.2, 0.85]],
};

// ---------------------------------------------------------------- scenes

/** The scenes, in the order of `look` (CONTRACT-scenes section 9): 0 the arcade, 1 deep space. */
export const LOOKS = ['Classic', 'Cosmic'];

/** How much the Cosmic sky moves: 1 as shipped, 0 stands still, 2 double (speeds, the breath, how often a star falls). */
export const COSMIC_MOTION = 1;

/** The Cosmic colours, [r, g, b] 0..255: the neon of the collection's other Cosmic scenes. */
export const COSMIC = {
  cyan: [64, 236, 255],
  mag: [255, 62, 206],
  vio: [150, 104, 255],
  lime: [226, 255, 96],
  amber: [255, 176, 72],
  white: [240, 250, 255],
  glass: [5, 5, 20], // the smoked glass and the black gloss of the rails
  bg: '#04020c',
  sun: [255, 150, 48], // the last ball's light
};

/** Each ring's neon by its value; a 100 is white-hot with a magenta halo. */
export const RING_NEON = { 10: COSMIC.vio, 20: COSMIC.cyan, 30: COSMIC.lime, 40: COSMIC.amber, 50: COSMIC.mag, 100: COSMIC.white };
export const HUNDRED_HALO = COSMIC.mag;

/** The scene number a value means: 1 for Cosmic, 0 for anything else. */
export const cleanLook = (v) => (v === 1 ? 1 : 0);
