// Shared look of the alley roller: palette, font stacks and the nine woods.
// See docs/rec-room/CONTRACT-alley.md section 6 and PRD-alley-roll section 8.

/** Starting palette from the PRD, adjusted by eye. */
export const PALETTE = {
  railYellow: '#e2b21f',
  railYellowDark: '#9c700c',
  cork: '#9a2a1f',
  corkDark: '#5a130d',
  cream: '#efe6cf',
  creamDark: '#b3a584',
  ink: '#17130f',
  board: '#b9c2b0',
  boardDark: '#8a978a',
  rope: '#b89a6a',
  glass: '#0c0b0d',
  segment: '#ff2e9a',
  segmentOff: '#3b1230',
  aluminium: '#b8bcc0',
  steel: '#8e949a',
  lampCream: '#f6ecc9',
  lampGold: '#c9a24a',
};

/** CSS font stacks from fonts an iPad already has. No web fonts. */
export const FONT = {
  marquee: '"Superclarendon", "Rockwell", "Clarendon", "Copperplate", "Georgia", serif',
  plate: '"Futura", "Avenir Next Condensed", "Gill Sans", "Trebuchet MS", "Arial Narrow", sans-serif',
  numeral: '"Futura", "Avenir Next Condensed", "DIN Condensed", "Arial Rounded MT Bold", "Helvetica Neue", sans-serif',
};

/**
 * Nine woods, one per ball: ball `id` uses `WOODS[(id - 1) % 9]`.
 * base / dark / light: the three colours of the grain.
 * rings: growth rings per unit across the log; burl: how far a swirl bends them;
 * eyes: little bird's-eye pockets; warp: slow bending of the whole block;
 * axis / off: direction of the log and where it passes the ball (far = stripes,
 * near = arches); streak: extra dark mineral streaks; fibre: strength of the
 * fine lines along the grain.
 */
export const WOODS = [
  { name: 'tan stripe', base: '#b9803f', dark: '#4a2208', light: '#e8c488', seed: 101, rings: 3.6, burl: 0.6, eyes: 0, warp: 0.3, axis: [0.15, 1, 0.1], off: [3.2, 0.2, 0.3], streak: 0, fibre: 0.7 },
  { name: 'black walnut burl', base: '#34190c', dark: '#0a0502', light: '#8a5a30', seed: 202, rings: 3.0, burl: 3.6, eyes: 4, warp: 0.5, axis: [0.3, 0.8, 0.5], off: [2.0, 0.5, -0.4], streak: 0.1, fibre: 0.5 },
  { name: 'red cherry swirl', base: '#9a4524', dark: '#3a0f06', light: '#e08c5a', seed: 303, rings: 3.8, burl: 2.8, eyes: 1, warp: 0.6, axis: [-0.5, 0.7, 0.4], off: [1.3, -0.3, 0.6], streak: 0, fibre: 0.6 },
  { name: 'walnut arches', base: '#6a4020', dark: '#1a0b04', light: '#c28d55', seed: 404, rings: 4.2, burl: 1.0, eyes: 0, warp: 0.3, axis: [0.05, 1, -0.2], off: [1.2, 0.1, 1.0], streak: 0.15, fibre: 0.8 },
  { name: 'honey tan burl', base: '#cf9a52', dark: '#6a3a14', light: '#f3d49a', seed: 505, rings: 2.8, burl: 4.0, eyes: 6, warp: 0.55, axis: [0.6, 0.4, 0.7], off: [2.6, 0.6, 0.2], streak: 0, fibre: 0.5 },
  { name: 'zebra walnut', base: '#a06a30', dark: '#150803', light: '#dcab6c', seed: 606, rings: 4.8, burl: 0.6, eyes: 0, warp: 0.2, axis: [-0.1, 1, 0.2], off: [4.5, 0.4, -0.5], streak: 0.8, fibre: 0.8 },
  { name: 'red chestnut burl', base: '#90401e', dark: '#2a0c05', light: '#d9824c', seed: 707, rings: 3.2, burl: 3.4, eyes: 4, warp: 0.5, axis: [0.2, 0.5, 0.8], off: [1.8, -0.6, 0.5], streak: 0.05, fibre: 0.6 },
  { name: 'dark walnut swirl', base: '#4a2a14', dark: '#0e0602', light: '#a8733f', seed: 808, rings: 3.6, burl: 2.4, eyes: 2, warp: 0.75, axis: [0.7, 0.6, -0.2], off: [0.9, 0.8, 0.3], streak: 0.25, fibre: 0.7 },
  { name: 'chestnut arches', base: '#b06a36', dark: '#4e240c', light: '#ecb878', seed: 909, rings: 4.4, burl: 1.2, eyes: 0, warp: 0.35, axis: [0, 1, 0.3], off: [1.6, 0, 0.9], streak: 0, fibre: 0.8 },
];

/** The scenes of the Overhead view (CONTRACT-scenes.md section 9). */
export const LOOKS = ['Classic', 'Cosmic'];

/** How much the Cosmic sky and the sun move: 1 as shipped, 0 still, 2 double. */
export const COSMIC_MOTION = 1;

/** Cosmic's colours, 0 to 255: Air Hockey's and Shuffleboard's neon. */
export const COSMIC = {
  cyan: [64, 236, 255],
  mag: [255, 62, 206],
  vio: [150, 104, 255],
  lime: [226, 255, 96],
  amber: [255, 176, 72],
  white: [240, 250, 255],
  glass: [5, 5, 20],
  bg: '#04020c',
};
