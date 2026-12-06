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
