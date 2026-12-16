// Hoops: the palette. The two machines' colours (red and blue: cabinet paint, rail vinyl, LED
// digits), the arcade's light, and the fonts and CSS colours the runner's HUD uses: a 1990s arcade
// at night, LED red and chrome, so it must not look like the walnut bar, Skee Ball's alley or the
// cornhole yard. Colours are sRGB 0..1 unless a name says linear. Pure data: no DOM.
// See docs/rec-room/CONTRACT-hoops.md section 7.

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
  keyCone: [0.0, 0.42, 0.55, 0.62], // the spot's pool: centre x, y, z in the machine and its radius (m)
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
