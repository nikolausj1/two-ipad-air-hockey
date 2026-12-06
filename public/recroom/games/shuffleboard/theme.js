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
  ink: '#1a0f08',
};

/** Seat 0 carries a ring, seat 1 a cross. `fill` is the cap colour. */
export const PUCK = [
  { fill: '#f1e6c8', mark: 'ring', name: 'ivory' },
  { fill: '#b32d24', mark: 'cross', name: 'crimson' },
];

export const INK = '#1a0f08';

export const FONT = {
  serif: '"Hoefler Text", Baskerville, "Baskerville Old Face", Georgia, serif',
  chalk: 'Chalkduster, "Marker Felt", "Bradley Hand", cursive',
};
