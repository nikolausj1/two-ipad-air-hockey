// Hoops: the palette. The two machines' colours (red and blue: cabinet paint, rail vinyl, LED
// digits), the arcade's light, and the fonts and CSS colours the runner's HUD uses: a 1990s arcade
// at night, LED red and chrome, so it must not look like the walnut bar, Skee Ball's alley or the
// cornhole yard. Colours are sRGB 0..1 unless a name says linear. Pure data: no DOM.
// The exports TEAMS, LIGHT, MATS and HUD are the Classic scene; SCENES (at the foot) holds all three
// scenes (Classic, Retro, Cosmic; the names are LOOKS in tuning.js) in the same shapes.
// See docs/rec-room/CONTRACT-hoops.md sections 7 and 41.

/** The two machines, by seat (SIDES order in tuning.js: red, blue). */
export const TEAMS = [
  {
    name: 'red',
    paint: [0.62, 0.05, 0.04], // cabinet sides and front: glossy enamel
    vinyl: [0.5, 0.05, 0.05], // the padded front rail
    stripe: [0.98, 0.78, 0.18], // a yellow pinstripe on the cabinet
    led: [1.0, 0.09, 0.03], // LED digits (linear emissive colour, the view scales it)
    ledOff: [0.16, 0.02, 0.015], // an unlit segment behind the smoked face
    css: '#d8261c',
  },
  {
    name: 'blue',
    paint: [0.05, 0.16, 0.52],
    vinyl: [0.05, 0.12, 0.42],
    stripe: [0.95, 0.95, 0.95],
    led: [0.12, 0.42, 1.0],
    ledOff: [0.02, 0.05, 0.14],
    css: '#2f62d6',
  },
];

/** The arcade's light (linear RGB intensities; the view tone-maps). */
export const LIGHT = {
  // The key: a warm spot in the ceiling over the machine, nearly overhead, a little in front and to
  // the left, so a ball's shadow falls back up the ramp and onto the board below it.
  keyDir: [-0.22, -0.42, 1.0], // toward the light
  keyCol: [3.1, 2.55, 1.95],
  keyCone: [0.0, 1.0, 0.55, 1.2], // the spot's pool: centre x, y, z in the machine and its radius (m): the whole honest-length playfield
  // The room: a dim purple-blue bounce from above, near black from the carpet.
  skyCol: [0.05, 0.045, 0.085],
  groundCol: [0.012, 0.01, 0.016],
  // What a gloss sees: the dark room, the ceiling spots, the neon round the walls.
  envTop: [0.08, 0.07, 0.11],
  envHorizon: [0.05, 0.03, 0.07],
  envSpot: [2.2, 1.9, 1.5],
  envNeonA: [1.0, 0.08, 0.55], // magenta
  envNeonB: [0.05, 0.75, 1.0], // cyan
  // Glow from the LED panel and the marquee onto the board.
  ledLight: 0.06,
  // The rim lit on a streak: emissive colour and the light it throws.
  rimGlow: [3.0, 0.5, 0.04],
  rimLight: 0.05,
  // The hot seconds: the chase bulbs and a red wash over the playfield.
  bulbCol: [2.6, 1.7, 0.75],
  hotWash: [1.5, 0.1, 0.04],
  exposure: 1.0,
  // The result at the machine's front (CONTRACT.md 38.3): a warm room spot on the front, and the
  // amber spill of the dot display onto the panel round it.
  frontSpot: 0.8,
  dispSpill: 0.02,
};

/** The playfield's materials. */
export const MATS = {
  wood: [0.62, 0.42, 0.24], // the ramp's maple planks under varnish
  woodDark: [0.44, 0.27, 0.14],
  rubber: [0.035, 0.035, 0.038], // the tray's mat
  board: [0.93, 0.93, 0.9], // the backboard's white
  target: [0.85, 0.2, 0.08], // the printed square
  rimPaint: [0.95, 0.34, 0.06], // the rim's orange
  steel: [0.62, 0.63, 0.66],
  dark: [0.03, 0.03, 0.035], // housings, the back wall round the board
  net: [0.92, 0.92, 0.88], // the white nylon net
  cage: [0.015, 0.015, 0.018], // the black netting on the cage sides
  ball: [0.78, 0.3, 0.08], // a mini ball's orange rubber
  seam: [0.025, 0.02, 0.018],
  carpet: [0.03, 0.025, 0.06], // the arcade carpet's ground
  carpetInk: [[0.85, 0.1, 0.55], [0.1, 0.7, 0.85], [0.95, 0.8, 0.15], [0.45, 0.2, 0.85]],
};

/** The HUD: LED red and chrome on arcade black. */
export const HUD = {
  font: "'Avenir Next Condensed', 'Arial Narrow', 'Helvetica Neue', system-ui, sans-serif",
  numFont: "'DIN Condensed', 'Avenir Next Condensed', 'Arial Narrow', monospace",
  ink: '#f4efe6',
  inkDim: 'rgba(244, 239, 230, 0.6)',
  panel: 'rgba(12, 10, 20, 0.82)', // cards and sheets over the machine
  panelEdge: '#3a3550',
  led: '#ff2a12',
  ledBlue: '#2f7bff',
  chrome: '#c9ccd4',
  hot: '#ffb22e',
  red: '#d8261c',
  blue: '#2f62d6',
  shadow: 'rgba(0, 0, 0, 0.6)',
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

// ---------------------------------------------------------------------------------------------
// The scenes (CONTRACT-hoops.md section 41). Each is { name, teams, light, mats, hud, fx } in the
// shapes above, so view.js swaps one object for another. `fx` is what only a scene can have:
//   dispTint  what the result's dot display is multiplied by (linear)
//   netGlow   the net's own light (linear): the blacklight makes white nylon glow
//   cageEmit  the cage netting's own light (linear)
//   fluor     per team (teams[i].fluor, linear): the neon a blacklight scene paints that machine in

const CLASSIC_LIGHT = { ...LIGHT, frontCol: [2.5, 2.05, 1.6], dispCol: [1.0, 0.45, 0.1] };

// Retro: a bar or bowling-alley corner in the late seventies: wood laminate, cream and faded paint,
// bare tungsten, amber filament digits, worn lino. The two machines are a brick red and a denim blue.
const RETRO_TEAMS = [
  {
    name: 'red',
    paint: [0.5, 0.2, 0.15], // a brick red, sun-faded
    vinyl: [0.42, 0.13, 0.09], // cracked vinyl
    stripe: [0.86, 0.7, 0.36], // a mustard stripe
    led: [1.0, 0.4, 0.05], // orange filament digits
    ledOff: [0.1, 0.04, 0.012],
    css: '#b5432c',
  },
  {
    name: 'blue',
    paint: [0.17, 0.27, 0.42], // denim
    vinyl: [0.13, 0.2, 0.32],
    stripe: [0.88, 0.82, 0.62], // cream
    led: [1.0, 0.7, 0.16], // yellow-amber digits
    ledOff: [0.1, 0.07, 0.015],
    css: '#3f6f9d',
  },
];
const RETRO_LIGHT = {
  ...LIGHT,
  keyCol: [2.3, 1.6, 0.8], // a bare tungsten bulb over the machine, dimmer and yellower than the arcade's spots
  skyCol: [0.05, 0.036, 0.022],
  groundCol: [0.018, 0.013, 0.009],
  envTop: [0.09, 0.075, 0.055],
  envHorizon: [0.07, 0.05, 0.035],
  envSpot: [2.2, 1.7, 1.0],
  envNeonA: [1.0, 0.5, 0.12], // a beer sign
  envNeonB: [0.95, 0.88, 0.6], // a fluorescent tube, gone yellow
  ledLight: 0.05,
  rimGlow: [2.6, 0.8, 0.1],
  rimLight: 0.04,
  bulbCol: [2.2, 1.45, 0.6],
  hotWash: [1.3, 0.55, 0.14],
  exposure: 0.82,
  frontCol: [2.4, 1.8, 1.0],
  dispCol: [1.0, 0.5, 0.1],
};
const RETRO_MATS = {
  ...MATS,
  wood: [0.46, 0.3, 0.13], // varnish gone amber and dark
  woodDark: [0.28, 0.16, 0.07],
  rubber: [0.04, 0.038, 0.034],
  board: [0.88, 0.8, 0.55],
  target: [0.72, 0.24, 0.1],
  rimPaint: [0.82, 0.32, 0.07],
  steel: [0.5, 0.5, 0.47],
  dark: [0.035, 0.03, 0.025],
  net: [0.62, 0.6, 0.54], // grey nylon
  cage: [0.03, 0.028, 0.026],
  ball: [0.6, 0.26, 0.1],
  carpet: [0.12, 0.06, 0.04],
};
const RETRO_HUD = {
  ...HUD,
  ink: '#f1e6cc',
  inkDim: 'rgba(241, 230, 204, 0.6)',
  panel: 'rgba(26, 16, 8, 0.84)',
  panelEdge: '#5a4430',
  led: '#ff8a1c',
  ledBlue: '#ffbe3a',
  chrome: '#cdbfa0',
  hot: '#ffc247',
  red: '#b5432c',
  blue: '#3f6f9d',
  glow: 'rgba(255, 140, 30, 0.7)',
};

// Blacklight: like cosmic bowling. House lights off, deep violet UV; what would fluoresce glows (the
// ball and its seams, the net, the rim, the board's lines, the ramp's lane marks, the cabinet's
// stripes, the carpet); the digits stay bright. Hot pink and cyan for the two machines.
const BLACK_TEAMS = [
  {
    name: 'red',
    paint: [0.03, 0.012, 0.028],
    vinyl: [0.45, 0.03, 0.24],
    stripe: [1.0, 0.2, 0.62],
    led: [1.0, 0.1, 0.5],
    ledOff: [0.12, 0.012, 0.06],
    css: '#ff2e98',
    fluor: lin([1.0, 0.24, 0.66]), // hot pink
  },
  {
    name: 'blue',
    paint: [0.012, 0.022, 0.04],
    vinyl: [0.02, 0.3, 0.45],
    stripe: [0.25, 0.92, 1.0],
    led: [0.04, 0.8, 1.0],
    ledOff: [0.01, 0.08, 0.12],
    css: '#22d3ee',
    fluor: lin([0.18, 0.88, 1.0]), // cyan
  },
];
const BLACK_LIGHT = {
  ...LIGHT,
  keyCol: [0.7, 0.3, 1.5], // a UV tube: no white light at all
  skyCol: [0.04, 0.014, 0.1],
  groundCol: [0.012, 0.005, 0.03],
  envTop: [0.05, 0.016, 0.14],
  envHorizon: [0.04, 0.012, 0.1],
  envSpot: [0.7, 0.35, 1.6],
  envNeonA: [1.0, 0.1, 0.6],
  envNeonB: [0.1, 0.6, 1.0],
  ledLight: 0.09,
  rimGlow: [3.0, 0.8, 0.05],
  rimLight: 0.05,
  bulbCol: [1.6, 0.5, 2.4],
  hotWash: [1.3, 0.12, 0.9],
  exposure: 1.15,
  frontSpot: 0.6,
  frontCol: [1.3, 0.6, 2.6],
  dispCol: [0.6, 0.3, 1.0],
};
const BLACK_MATS = {
  ...MATS,
  wood: [0.05, 0.03, 0.09],
  woodDark: [0.025, 0.014, 0.055],
  rubber: [0.018, 0.015, 0.03],
  board: [0.03, 0.02, 0.07],
  target: [0.9, 1.0, 0.2],
  rimPaint: [1.0, 0.4, 0.03], // fluorescent orange
  steel: [0.3, 0.3, 0.42],
  dark: [0.012, 0.01, 0.025],
  net: [0.78, 0.7, 1.0],
  cage: [0.05, 0.035, 0.1],
  ball: [1.0, 0.45, 0.05],
  carpet: [0.02, 0.012, 0.05],
  carpetInk: [[1.0, 0.12, 0.62], [0.1, 0.85, 1.0], [0.9, 1.0, 0.15], [0.62, 0.28, 1.0]],
};
const BLACK_HUD = {
  ...HUD,
  ink: '#f2e9ff',
  inkDim: 'rgba(242, 233, 255, 0.6)',
  panel: 'rgba(14, 6, 32, 0.86)',
  panelEdge: '#5a2fb0',
  led: '#ff3fa6',
  ledBlue: '#2ee6ff',
  chrome: '#cbb8ff',
  hot: '#d8ff3a',
  red: '#ff2e98',
  blue: '#22d3ee',
  glow: 'rgba(255, 63, 166, 0.75)',
};

const NO_FX = { dispTint: [1, 1, 1], netGlow: [0, 0, 0], cageEmit: [0, 0, 0] };

export const SCENES = [
  { name: 'Classic', teams: TEAMS, light: CLASSIC_LIGHT, mats: MATS, hud: { ...HUD, glow: 'rgba(255, 50, 20, 0.75)' }, fx: NO_FX },
  { name: 'Retro', teams: RETRO_TEAMS, light: RETRO_LIGHT, mats: RETRO_MATS, hud: RETRO_HUD, fx: { dispTint: [1.0, 0.8, 0.5], netGlow: [0, 0, 0], cageEmit: [0, 0, 0] } },
  {
    name: 'Cosmic',
    teams: BLACK_TEAMS,
    light: BLACK_LIGHT,
    mats: BLACK_MATS,
    hud: BLACK_HUD,
    fx: { dispTint: [1.0, 0.75, 1.1], netGlow: lin([0.62, 0.5, 1.0]), cageEmit: lin([0.34, 0.2, 0.9]) },
  },
];

/**
 * The scene to start in: `optLook` (what the shell passes: the lobby's choice, or the host's `cfg.look`)
 * when it is a scene, else the saved one when that is a scene, else Classic (0).
 */
export function pickLook(optLook, saved) {
  const ok = (v) => Number.isInteger(v) && v >= 0 && v < SCENES.length;
  if (ok(optLook)) return optLook;
  const n = saved == null ? NaN : Number(saved);
  return ok(n) ? n : 0;
}
