// Shared look of Rec Room's shuffleboard, "Walnut Bar". The lane view, the
// scoreboard and the shell all read it. See CONTRACT 19 and 20.

/** The hex values of CONTRACT 19, for the canvas. */
export const PALETTE = {
  walnutDark: '#2b1810',
  walnut: '#6b3f24',
  walnutLight: '#8a5a34',
  felt: '#1f5a3a',
  feltDark: '#143b27',
  brass: '#c9a24a',
  brassLight: '#e6c877',
  brassDark: '#8a6a26',
  slate: '#1d2a26',
  slateLight: '#2c3d37',
  chalk: '#f1efe6',
  cream: '#f3e6c8',
  ivory: '#f1e6c8',
  crimson: '#b32d24',
  obsidian: '#131316',
  ink: '#1a0f08',
};

/**
 * The two resins. `fill` is the cap colour (the scoreboard dots use it too);
 * `vein` and `pale` are the streaks inside it; `shine` and `bounce` set how
 * hard the lamp and the light off the wood show. No printed marks: seat 0 is
 * pale and seat 1 dark, so they differ by lightness, not only by hue.
 */
export const PUCK = [
  { name: 'ivory', fill: '#efe3c4', vein: [150, 110, 60], pale: [255, 252, 240], seed: 700, shine: 0.7, bounce: 1 },
  { name: 'obsidian', fill: '#131316', vein: [0, 0, 0], pale: [120, 128, 150], seed: 726, shine: 0.8, bounce: 0.45 },
];

export const INK = '#1a0f08';

export const FONT = {
  serif: '"Hoefler Text", Baskerville, "Baskerville Old Face", Georgia, serif',
  chalk: 'Chalkduster, "Marker Felt", "Bradley Hand", cursive',
};

// ---------------------------------------------------------------- scenes

/** The scenes, in the order of the tuning's `scene` (CONTRACT-scenes): 0 the Walnut Bar, 1 deep space. */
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
};

/** The Cosmic pucks: seat 0 pale ice that glows, seat 1 near black with a glowing rim, so they differ by lightness. */
export const COSMIC_PUCK = [
  { name: 'ice', fill: '#e4fbff', edge: '#8fd6ec', body: '#c9f2ff', glow: COSMIC.cyan },
  { name: 'void', fill: '#1d0b33', edge: '#0a0316', body: '#150726', glow: COSMIC.mag },
];
