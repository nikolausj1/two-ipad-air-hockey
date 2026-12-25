// Cornhole: the palette. Grass, the board's paint schemes, the bag cloths (sRGB 0..1 unless a
// name says Lin), the light, and the fonts and CSS colours the runner's HUD uses: a backyard at
// dusk with a chalk scoreboard, so it must not look like the walnut bar, the arcade or the alley.
// Pure data: no DOM. See docs/rec-room/CONTRACT-cornhole.md section 9.

/** The light of the yard (linear RGB intensities; the view tone-maps). */
export const LIGHT = {
  // the low sun behind the thrower: toward the light, from the yard (x right, y forward, z up)
  keyDir: [-0.45, -0.8, 0.78],
  keyCol: [1.75, 0.98, 0.5],
  // the dusk sky: a cool fill from overhead and the hemisphere around it
  skyCol: [0.11, 0.15, 0.28],
  groundCol: [0.035, 0.04, 0.025],
  fillDir: [0.3, 0.55, 0.78],
  fillCol: [0.07, 0.1, 0.2],
  // the sky as seen in a gloss (straight up, the horizon, and the horizon toward the sun)
  envZenith: [0.12, 0.17, 0.33],
  envHorizon: [0.42, 0.36, 0.4],
  envSun: [1.3, 0.62, 0.3],
  bulbCol: [1.0, 0.6, 0.27], // a warm incandescent string light (props.js scales it)
  exposure: 1.0,
};

/**
 * Where the game is played (view.setPlace, sounds.setPlace). The same board, bags and physics in
 * each; only the scenery, the light and the ambience change. 'yard' is the default.
 */
export const PLACES = [
  { id: 'yard', name: 'Backyard' },
  { id: 'arcade', name: 'Cosmic' }, // the arcade room with the house lights off (was the warm arcade, then Blacklight)
  { id: 'beach', name: 'Beach' },
];

/** A known place id, or 'yard'. */
export function placeId(name) {
  for (const p of PLACES) if (p.id === name) return p.id;
  return 'yard';
}

/**
 * The light of each place, in LIGHT's shape (the yard's is LIGHT itself). `pool` makes the key a
 * pool of light: [x, y, radius, level outside it] (none when missing).
 */
export const PLACE_LIGHT = {
  yard: LIGHT,
  // Cosmic: the Rec Room's arcade with the house lights off, as the cosmic bowling alley is.
  // The key is a deep violet UV tube straight over the board (dim: it shows the paint's body, the
  // glow comes from the emissive terms), the room is near black, and the machines' neon spills
  // coloured light on the carpet (arcade.js adds those as lights).
  arcade: {
    keyDir: [0.1, -0.3, 0.95],
    keyCol: [0.2, 0.07, 0.5],
    pool: [0.0, 0.6, 2.1, 0.3],
    skyCol: [0.03, 0.018, 0.07],
    groundCol: [0.012, 0.008, 0.03],
    fillDir: [0.0, 0.85, 0.5],
    fillCol: [0.05, 0.02, 0.13],
    envZenith: [0.02, 0.012, 0.05],
    envHorizon: [0.14, 0.05, 0.3],
    envSun: [0.2, 0.12, 0.5],
    exposure: 1.1,
  },
  // Late afternoon on the sand: a low golden sun over the sea (ahead and to the right), a bright
  // sky, warm light bounced off the sand.
  beach: {
    keyDir: [0.62, 0.66, 0.36],
    keyCol: [2.3, 1.5, 0.82],
    skyCol: [0.2, 0.25, 0.4],
    groundCol: [0.17, 0.12, 0.075],
    fillDir: [-0.4, -0.5, 0.75],
    fillCol: [0.1, 0.12, 0.2],
    envZenith: [0.22, 0.32, 0.55],
    envHorizon: [0.5, 0.56, 0.7],
    envSun: [2.4, 1.35, 0.55],
    exposure: 0.92,
  },
};

/** The lawn. */
export const GRASS = {
  base: [0.17, 0.27, 0.09], // the lawn's average blade colour
  dark: [0.05, 0.09, 0.035], // down between the blades
  tip: [0.42, 0.5, 0.2], // a lit tip
  dry: [0.36, 0.36, 0.17], // a dry, straw-coloured patch
  lush: [0.1, 0.21, 0.06], // a deep clump
  soil: [0.22, 0.18, 0.13], // worn earth
  chalk: [0.86, 0.86, 0.8],
  foulGlow: [1.6, 0.12, 0.06], // the foul line lit (linear, emissive)
  leaves: [[0.62, 0.33, 0.1], [0.52, 0.2, 0.08], [0.66, 0.5, 0.16], [0.4, 0.28, 0.12]],
};

/**
 * The board's paint schemes, in LOOKS order. `deck` the field colour, `bands` the decoration,
 * `ring` the colour round the hole (null: none), `frame` the 2x4s and legs ({ paint: colour |
 * null for stained wood, stain }), `clear` true where the deck is bare wood under varnish.
 */
export const SCHEMES = [
  {
    name: 'Sunset stripe',
    deck: [0.09, 0.2, 0.27], // deep teal-navy
    bands: [[0.82, 0.28, 0.12], [0.93, 0.55, 0.14], [0.96, 0.78, 0.33]], // red, orange, gold, diagonal
    ring: [0.96, 0.9, 0.78],
    frame: { paint: [0.09, 0.2, 0.27] },
    clear: false,
  },
  {
    name: 'Lake house',
    deck: [0.42, 0.56, 0.52], // a weathered sea-glass green
    bands: [[0.95, 0.93, 0.86], [0.12, 0.22, 0.38]], // a white border, a navy stripe inside it
    ring: [0.12, 0.22, 0.38],
    frame: { paint: [0.95, 0.93, 0.86] },
    clear: false,
  },
  {
    // A UV room: the deck is a piece of space in fluorescent paint (spacedeck.js: a galaxy round the
    // hole, nebula, stars), with neon trim, a glowing ring round the hole, glowing edges.
    name: 'Cosmic',
    deck: [0.035, 0.02, 0.08],
    bands: [[0.7, 1.0, 0.16], [1.0, 0.2, 0.78]], // the trim: lime at the edge, magenta inside it
    ring: [0.18, 0.92, 1.0],
    frame: { paint: [0.05, 0.03, 0.12], edge: [0.55, 0.22, 1.0] }, // `edge`: the frame's arrises glow
    clear: false,
    glow: true,
  },
];

/**
 * The Cosmic scene's bags: each cloth colour (CLOTH) is mapped in the bag shader to a
 * fluorescent one: its hue pushed to full saturation (`sat` above 1 pulls the weaker channels
 * down) and its brightness lifted to `base` + `gain` * brightness^0.7. `k` is how strongly the
 * result glows by itself, over what the violet light shows.
 */
export const UV_BAG = { sat: 1.5, base: 0.2, gain: 1.0, k: 1.15 };

/** Bag cloth by BAG_STYLES colour name: `base`, and `alt` for the pattern's second colour. */
export const CLOTH = {
  red: { base: [0.5, 0.11, 0.09], alt: [0.5, 0.11, 0.09], thread: [0.34, 0.07, 0.05] },
  blue: { base: [0.18, 0.36, 0.56], alt: [0.18, 0.36, 0.56], thread: [0.1, 0.2, 0.34] },
  green: { base: [0.13, 0.36, 0.17], alt: [0.9, 0.87, 0.76], thread: [0.86, 0.83, 0.72] },
  mustard: { base: [0.85, 0.62, 0.13], alt: [0.25, 0.16, 0.08], thread: [0.3, 0.2, 0.1] },
  navy: { base: [0.08, 0.12, 0.28], alt: [0.92, 0.9, 0.84], thread: [0.85, 0.83, 0.76] },
  cream: { base: [0.88, 0.84, 0.72], alt: [0.14, 0.2, 0.36], thread: [0.5, 0.46, 0.38] },
  // The Cosmic bags (tuning.js COSMIC_STYLES): fluorescent dyes. `alt` is the design's dark or
  // contrasting colour, `acc` its bright accent. The thread is a pale poly thread that glows.
  uvOrange: { base: [0.98, 0.42, 0.06], alt: [0.42, 0.04, 0.5], acc: [1.0, 0.92, 0.35], thread: [1.0, 0.85, 0.55] },
  uvCyan: { base: [0.04, 0.72, 0.95], alt: [0.06, 0.1, 0.55], acc: [0.88, 1.0, 1.0], thread: [0.7, 1.0, 1.0] },
  uvGreen: { base: [0.12, 0.88, 0.3], alt: [0.02, 0.26, 0.22], acc: [1.0, 1.0, 0.6], thread: [0.85, 1.0, 0.7] },
  uvViolet: { base: [0.5, 0.12, 0.95], alt: [0.14, 0.02, 0.4], acc: [1.0, 0.7, 1.0], thread: [0.85, 0.7, 1.0] },
  uvPink: { base: [1.0, 0.16, 0.6], alt: [0.62, 0.55, 0.2], acc: [1.0, 0.96, 0.62], thread: [1.0, 0.75, 0.9] },
  uvYellow: { base: [0.98, 0.86, 0.08], alt: [0.3, 0.05, 0.45], acc: [1.0, 1.0, 0.85], thread: [1.0, 0.95, 0.6] },
};

/** The HUD: chalk on a slate board in a dusky yard. */
export const HUD = {
  font: "'Chalkboard SE', 'Chalkboard', 'Marker Felt', 'Bradley Hand', 'Comic Sans MS', cursive",
  numFont: "'Chalkboard SE', 'Chalkboard', 'Marker Felt', 'Avenir Next Condensed', sans-serif",
  slate: '#1f2a27', // the scoreboard
  slateEdge: '#6b4a2c', // its wooden frame
  chalk: '#f1ede0',
  chalkDim: 'rgba(241, 237, 224, 0.6)',
  chalkRed: '#f08a6e',
  chalkBlue: '#9cc7e8',
  chalkYellow: '#f3d77a',
  dusk: '#2a2440', // panels over the yard
  duskText: '#f6e7cf',
  glow: '#ffbf6b', // the string lights, for accents
  shadow: 'rgba(10, 8, 20, 0.55)',
};

/** sRGB 0..1 to linear. */
export function lin(c) {
  return c.map((v) => Math.pow(v, 2.2));
}

/** sRGB 0..1 to a CSS colour. */
export function css(c, a = 1) {
  const r = Math.round(c[0] * 255), g = Math.round(c[1] * 255), b = Math.round(c[2] * 255);
  return a >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a})`;
}
