// Bowling: the three looks as palettes. Plain data, no DOM. view.js reads them and the scorer may
// borrow the colours. See docs/rec-room/CONTRACT-bowling.md section 9.
//
// Look 0 Fifties: warm maple and pine, a cream and turquoise masking unit, chrome, white pins with
//   two red neck stripes, black rubber and deep-coloured balls.
// Look 1 Seventies: amber wood, harvest gold / orange / brown stripes, ivory pins, marbled balls.
// Look 2 Cosmic: black light. Near-black lane, glowing edges, violet-white pins, neon balls.
//
// Wood entries are { base, dark, light }: the three colours of the grain.

/** CSS font stacks from fonts an iPad already has. No web fonts. */
export const FONT = {
  fifties: '"Avenir Next Condensed", "Futura", "Gill Sans", "Trebuchet MS", sans-serif',
  seventies: '"Rockwell", "Courier New", "American Typewriter", monospace',
  cosmic: '"Futura", "Avenir Next", "Helvetica Neue", Arial, sans-serif',
};

/** The three looks. Index = `tuning.look`. */
export const LOOK = [
  {
    name: 'Fifties',
    font: FONT.fifties,
    dark: false,
    lane: { base: '#dca75f', dark: '#b27a30', light: '#f1cd8e' },
    approach: { base: '#d6ad78', dark: '#a87d48', light: '#ecc99d' }, // pine
    deck: { base: '#d89d4c', dark: '#a8702a', light: '#eec283' },
    neighbour: { base: '#c79552', dark: '#9a6a30', light: '#dcb272' },
    capping: { base: '#7a3b22', dark: '#45200f', light: '#a55a36' },
    cappingTrim: '#d6dcdf', // chrome strip
    seam: 'rgba(74,40,10,0.30)',
    inlay: '#4b2a14', // arrows and dots
    foul: '#241510',
    gutterLip: '#f4e2bd',
    gutterFloor: '#5a4a42',
    gutterDeep: '#120d0b',
    gutterGlint: 'rgba(255,238,210,0.28)',
    kick: { top: '#efe6d0', edge: '#bdb399', stripe: '#27a9a4', face: '#cfc6ac' },
    pit: { floor: '#2a1d17', deep: '#0b0706', cushion: '#8a2e24', cushionHi: '#c4574a', stitch: 'rgba(250,220,190,0.30)', belt: '#3a2c25' },
    mask: { body: '#efe6cc', accent: '#2fb5b0', accentDark: '#13706f', trim: '#d9dee0', trimDark: '#8d979c', ink: '#1d3b3a', lamp: '#fff3c4', bezel: '#1b1816' },
    ret: { shell: '#33b4ad', shellDark: '#157a76', shellLight: '#8fe3dc', rail: '#d9dfe2', railDark: '#7f8a90', well: '#2b2420', glow: '#fff3c4' },
    lamp: { off: '#5b1a14', on: '#ff3b2a', halo: 'rgba(255,70,40,0.55)', rim: '#cfd6da' },
    pin: { body: '#f6f1e6', shade: '#a89f90', shadeDark: '#645c50', warm: '#f4d9b0', stripe: '#c8261f', stripeDark: '#7d1612', outline: 'rgba(40,28,20,0.55)', glow: null, glint: 'rgba(255,255,255,0.85)' },
    sweep: { top: '#e3e8ea', mid: '#9ba5ab', dark: '#444d52', band: '#c8261f' },
    table: { rail: '#aeb7bc', dark: '#59636a', grip: '#2b2b2b', body: '#2fb5b0', hi: '#a6efe9', lo: '#0f5f5e', neon: null },
    shadow: 'rgba(30,14,4,',
    neon: null,
    ball: { amb: 0.30, kd: 0.78, spec: 0.95, gloss: 70, env: 0.55, rim: 0.0, emissive: 0.0, holeDark: '#050505' },
    wood: { fibre: 0.5, ring: 0.55, knot: 0.0 },
    room: { a: '#17383b', b: '#0e2426', c: '#e8dcc0', d: '#33b4ad', e: '#c8261f' },
    sheen: 'rgba(255,248,230,',
    wall: { top: '#0b2022', bottom: '#17383b', starRed: '#c8261f', starTeal: '#13706f', starDot: '#ffffff', unitDeep: '#d8cdb0' },
  },
  {
    name: 'Seventies',
    font: FONT.seventies,
    dark: false,
    lane: { base: '#c98530', dark: '#8f5516', light: '#e5ab58' },
    approach: { base: '#a96a2b', dark: '#744216', light: '#c98a4a' },
    deck: { base: '#c07b28', dark: '#84501a', light: '#dca048' },
    neighbour: { base: '#a36524', dark: '#6e3f14', light: '#bf8238' },
    capping: { base: '#4c2d19', dark: '#27140a', light: '#74482a' },
    cappingTrim: '#d9a521', // gold strip
    seam: 'rgba(52,26,6,0.34)',
    inlay: '#35200f',
    foul: '#1d1109',
    gutterLip: '#e7b66d',
    gutterFloor: '#4e3826',
    gutterDeep: '#0e0804',
    gutterGlint: 'rgba(255,214,150,0.24)',
    kick: { top: '#d4651e', edge: '#9a4710', stripe: '#d9a521', face: '#a85315' },
    pit: { floor: '#1d120a', deep: '#080402', cushion: '#8c4a16', cushionHi: '#c47a30', stitch: 'rgba(255,210,150,0.30)', belt: '#2d1d11' },
    mask: { body: '#5a351c', accent: '#d9a521', accentDark: '#8a6510', trim: '#d4641c', trimDark: '#8a3e0e', ink: '#2a170a', lamp: '#ffd98a', bezel: '#241408', avocado: '#7c8a2c' },
    ret: { shell: '#d4641c', shellDark: '#8a3e0e', shellLight: '#f19a52', rail: '#cfa24a', railDark: '#7a5a1c', well: '#241408', glow: '#ffd98a' },
    lamp: { off: '#5a2410', on: '#ff7a1c', halo: 'rgba(255,130,30,0.55)', rim: '#d9a521' },
    pin: { body: '#f3ead4', shade: '#a89874', shadeDark: '#5e5034', warm: '#f2cf94', stripe: '#d4561a', stripeDark: '#7a2d0c', outline: 'rgba(40,22,8,0.55)', glow: null, glint: 'rgba(255,248,225,0.85)' },
    sweep: { top: '#e6c27a', mid: '#a9742a', dark: '#4a2c10', band: '#d4641c' },
    table: { rail: '#b79256', dark: '#5a3d1c', grip: '#241408', body: '#c2621e', hi: '#f2a862', lo: '#4a230c', neon: null },
    shadow: 'rgba(28,12,2,',
    neon: null,
    ball: { amb: 0.28, kd: 0.8, spec: 0.9, gloss: 60, env: 0.5, rim: 0.0, emissive: 0.0, holeDark: '#060403' },
    wood: { fibre: 0.65, ring: 0.7, knot: 0.35 },
    room: { a: '#5a2f14', b: '#3e1f0c', c: '#d9a521', d: '#d4641c', e: '#7c8a2c' },
    sheen: 'rgba(255,236,200,',
    wall: { top: '#25120a', bottom: '#4a2410', brown: '#5a2f12', orange: '#d4641c', gold: '#d9a521', avocado: '#7c8a2c', cream: '#f1e1b0', grainDark: '#140800', grainLight: '#ffd29a' },
  },
  {
    name: 'Cosmic',
    font: FONT.cosmic,
    dark: true,
    lane: { base: '#120d22', dark: '#07040f', light: '#241a44' },
    approach: { base: '#0f0b1d', dark: '#06030d', light: '#1d1538' },
    deck: { base: '#150f28', dark: '#08050f', light: '#2a1e50' },
    neighbour: { base: '#0c0818', dark: '#05030a', light: '#18102e' },
    capping: { base: '#0b0813', dark: '#040309', light: '#1a1230' },
    cappingTrim: '#ff3fd0',
    seam: 'rgba(120,80,255,0.34)',
    inlay: '#ff3fd0',
    foul: '#38f0ff',
    gutterLip: '#38f0ff',
    gutterFloor: '#0a0716',
    gutterDeep: '#020106',
    gutterGlint: 'rgba(120,240,255,0.30)',
    kick: { top: '#1b1233', edge: '#8a5cff', stripe: '#38f0ff', face: '#0e0a1e' },
    pit: { floor: '#07040f', deep: '#010003', cushion: '#1d0b34', cushionHi: '#6a2ec4', stitch: 'rgba(180,120,255,0.35)', belt: '#0d0818' },
    mask: { body: '#0a0716', accent: '#ff3fd0', accentDark: '#7a1066', trim: '#38f0ff', trimDark: '#0f6a74', ink: '#05030a', lamp: '#bfefff', bezel: '#04020a' },
    ret: { shell: '#120c24', shellDark: '#05030c', shellLight: '#3a2a6a', rail: '#38f0ff', railDark: '#0f6a74', well: '#03020a', glow: '#38f0ff' },
    lamp: { off: '#30102a', on: '#ff3b3b', halo: 'rgba(255,60,90,0.65)', rim: '#ff3fd0' },
    pin: { body: '#eee8ff', shade: '#6a42d8', shadeDark: '#2a1488', warm: '#d6c6ff', stripe: '#2ff2ff', stripeDark: '#0a7f9a', outline: 'rgba(150,100,255,0.65)', glow: 'rgba(150,110,255,', glint: 'rgba(255,255,255,0.9)' },
    sweep: { top: '#b9a6ff', mid: '#6a42d8', dark: '#1a0f48', band: '#ff3fd0' },
    table: { rail: '#7a5cff', dark: '#1a1048', grip: '#04020a', body: '#170d3e', hi: '#6b4ef0', lo: '#05020f', neon: '#9a5cff' },
    shadow: 'rgba(0,0,10,',
    neon: { cyan: '#38f0ff', magenta: '#ff3fd0', lime: '#a6ff3a', violet: '#9a5cff', orange: '#ff8a1c', yellow: '#ffe424' },
    ball: { amb: 0.34, kd: 0.62, spec: 0.8, gloss: 50, env: 0.35, rim: 0.55, emissive: 0.45, holeDark: '#020106' },
    wood: { fibre: 0.2, ring: 0.2, knot: 0.0 },
    room: { a: '#08051a', b: '#030210', c: '#ff3fd0', d: '#38f0ff', e: '#a6ff3a' },
    sheen: 'rgba(160,140,255,',
    wall: { top: '#010007', bottom: '#08051a', pink: '#ff3fd0', cyan: '#38f0ff', lime: '#a6ff3a', violet: '#9a5cff', star: '#bfefff' },
  },
];

/**
 * Six house balls per look: base, dark, light and the swirl (second colour of the marbling).
 * `BALLS[look][i]` is ball colour `i` (0..5), the index the rules and the rack use. It is also the house
 * ball's weight (tuning.js `BALLS`: 8, 8, 12, 12, 16, 16 lb), so the order is by pairs that look like pairs
 * and read from light to heavy: the 8 lb pair are the warm bright colours, the 12 lb pair the cool mid ones
 * and the 16 lb pair the deep ones. The view prints the weight on the ball as well.
 */
export const BALLS = [
  [
    // 8 lb: red and amber
    { name: 'Red', base: '#a3171f', dark: '#3a0508', light: '#e0525a', swirl: '#b8242c' },
    { name: 'Amber', base: '#b5651a', dark: '#40200a', light: '#ecaa5c', swirl: '#c8741f' },
    // 12 lb: green and blue
    { name: 'Green', base: '#1b6b3a', dark: '#06210f', light: '#52b87a', swirl: '#238048' },
    { name: 'Blue', base: '#1d41a0', dark: '#071241', light: '#5c88e6', swirl: '#2a52b8' },
    // 16 lb: purple and black
    { name: 'Purple', base: '#5d2a8c', dark: '#1a0836', light: '#a577d8', swirl: '#6f36a4' },
    { name: 'Black', base: '#202024', dark: '#050507', light: '#55555e', swirl: '#2c2c33' },
  ],
  [
    // 8 lb: gold and orange
    { name: 'Gold', base: '#d9a521', dark: '#6a4a06', light: '#fbe08a', swirl: '#7a3b12' },
    { name: 'Orange', base: '#e0621a', dark: '#6a2406', light: '#ffb070', swirl: '#f7d36a' },
    // 12 lb: avocado and teal
    { name: 'Avocado', base: '#6f8f2a', dark: '#26340c', light: '#b6d46a', swirl: '#f1e7b0' },
    { name: 'Teal', base: '#1f7f86', dark: '#093236', light: '#6cc7cc', swirl: '#f1e7b0' },
    // 16 lb: brown and red
    { name: 'Brown', base: '#6a3a1c', dark: '#24120a', light: '#b27a4c', swirl: '#e08a34' },
    { name: 'Red', base: '#b3261e', dark: '#4a0a06', light: '#f06a5a', swirl: '#f7d36a' },
  ],
  [
    // 8 lb: yellow and orange
    { name: 'Yellow', base: '#ffe424', dark: '#6a5a00', light: '#fff4a0', swirl: '#a6ff3a' },
    { name: 'Orange', base: '#ff8a1c', dark: '#6a3000', light: '#ffd09a', swirl: '#ffe424' },
    // 12 lb: lime and cyan
    { name: 'Lime', base: '#8ff72e', dark: '#2a5a08', light: '#d6ff9a', swirl: '#ff3fd0' },
    { name: 'Cyan', base: '#14d9ff', dark: '#06506a', light: '#a8f2ff', swirl: '#9a5cff' },
    // 16 lb: violet and pink
    { name: 'Violet', base: '#8a4bff', dark: '#2a0f6a', light: '#cdaaff', swirl: '#ff2fb0' },
    { name: 'Pink', base: '#ff2fb0', dark: '#6a0a4c', light: '#ff9be0', swirl: '#38f0ff' },
  ],
];
