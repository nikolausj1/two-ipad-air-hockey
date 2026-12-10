// Darts: the three looks as palettes. Plain data, no DOM. view.js reads them; the scorer and the
// darts keep their own colours. See docs/rec-room/CONTRACT-darts.md section 7.
//
// Look 0 Pub: a 1960s-70s British local. A bristle board with a nickel wire spider and wire numerals
//   in a worn oak cabinet (doors folded back, a brass lamp above), scuffed boards, a rubber mat, a
//   brass oche.
// Look 1 Arcade: a 1980s-90s coin-op soft-tip machine. Moulded plastic segments full of small holes,
//   plastic dividers, a dark cabinet face with trim and lamps, patterned carpet, a painted line.
// Look 2 Blacklight: black walls, the board's wires and rings glowing, neon tape on the floor.
//
// Wood entries are { base, dark, light }: the three colours of the grain. Everything is a #rrggbb
// string unless it is an 'r,g,b' triple for building an rgba() (those are named `...Rgb`).

/** CSS font stacks from fonts an iPad already has. No web fonts. */
export const FONT = {
  pub: '"Gill Sans", "Gill Sans MT", "Futura", "Avenir Next Condensed", "Trebuchet MS", sans-serif',
  arcade: '"Avenir Next", "Helvetica Neue", "Arial Black", Arial, sans-serif',
  black: '"Futura", "Avenir Next", "Helvetica Neue", Arial, sans-serif',
};

/** The three looks. Index = `tuning.look`. */
export const LOOK = [
  {
    name: 'Pub',
    font: FONT.pub,
    dark: false,
    wall: { base: '#223328', hi: '#33493a', lo: '#121c16' },
    oak: { base: '#7a4720', dark: '#47260d', light: '#a8703a' },
    oakBack: { base: '#4b2d15', dark: '#27150a', light: '#6d4624' },
    brass: { base: '#b98c34', dark: '#684a12', light: '#f4d983' },
    floor: { base: '#a47544', dark: '#6a4524', light: '#cba26b' },
    rubber: { base: '#1d1a19', hi: '#3b3633', edge: '#0b0a09', bind: '#8a2018' },
    board: {
      black: '#12100b', cream: '#e4d5a0', red: '#b02a1d', green: '#16723f',
      numRing: '#0d0b08', rim: '#26231e', rimHi: '#6b655a',
      wire: '#c9cac4', wireLo: '#6f706b', wireHi: '#ffffff', numeral: '#d6d7d0', numeralLo: '#6a6b66',
    },
    lampRgb: '255,228,170',
    holder: { wood: '#6a3c18', ferrule: '#d9b455' },
    chip: { plate: '#2a211b', rim: '#b98c34', text: '#f1e3b4' },
    ring: { core: '#ffffff', halo: 'rgba(10,6,2,0.62)', dot: '#fff6d8' },
    label: { fill: '#fff1c8', edge: '#2a160a', plate: 'rgba(28,16,8,0.78)' },
    pulseRgb: '255,236,190',
    ghostRgb: '240,232,214',
    shadowRgb: '12,6,2',
  },
  {
    name: 'Arcade',
    font: FONT.arcade,
    dark: true,
    wall: { base: '#1a1b26', hi: '#2b2d3d', lo: '#0c0d14' },
    face: { base: '#171822', hi: '#2c2e3e', lo: '#0a0b10' },
    stripe: ['#20d6cf', '#e8267f', '#f5b21e'],
    chrome: { base: '#aeb4bb', dark: '#4e555d', light: '#f2f5f8' },
    plastic: { black: '#18181d', white: '#e9e6da', red: '#d3232b', green: '#10a24b' },
    board: {
      numRing: '#0d0d11', rim: '#1b1b21', rimHi: '#5d6068',
      divider: '#34343b', dividerHi: '#a9acb5', numeral: '#f2f0e6', numeralLo: '#8b8d94',
    },
    lampRgb: '255,214,128',
    lamp: { dome: '#ffcf62', domeHi: '#fff5cf', domeLo: '#b9741b', base: '#2a2b34' },
    coin: { plate: '#8e949c', plateLo: '#434850', slot: '#05050a', lamp: '#ffb62e', ret: '#c32a2a' },
    tray: { base: '#3a1620', hi: '#5a2432', lip: '#c8ced6', lipLo: '#656c75' },
    carpet: { base: '#101a2c', a: '#1fa7b4', b: '#d02a7c', c: '#e7b123', d: '#6a3bd0' },
    stripeLine: '#e7e3d4',
    rubber: { base: '#15151a', hi: '#33343d', edge: '#07070a', bind: '#20d6cf' },
    holder: { wood: '#1d1d24', ferrule: '#e8267f' },
    chip: { plate: '#16161c', rim: '#aeb4bb', text: '#ffe9a8' },
    ring: { core: '#ffffff', halo: 'rgba(0,0,0,0.6)', dot: '#ffffff' },
    label: { fill: '#ffe9a8', edge: '#12121a', plate: 'rgba(10,10,18,0.82)' },
    pulseRgb: '32,214,207',
    ghostRgb: '230,236,240',
    shadowRgb: '0,0,6',
  },
  {
    name: 'Blacklight',
    font: FONT.black,
    dark: true,
    wall: { base: '#05040b', hi: '#120a26', lo: '#010103' },
    neon: { cyan: '#38f0ff', magenta: '#ff3df0', lime: '#b6ff2b', orange: '#ff8a1c', violet: '#9a5cff', yellow: '#ffe424' },
    board: {
      single0: '#07060e', single1: '#171034', double0: '#a8186a', double1: '#0d8296',
      outer: '#22c964', bull: '#ff2a6d', numRing: '#04030a', rim: '#9a5cff',
      wire: '#bff6ff', wireGlow: '#38f0ff', numeral: '#b6ff2b', numeralGlow: '#7bd10a',
    },
    lampRgb: '150,90,255',
    floor: { base: '#06050c', fleck: '#9a5cff' },
    tape: { oche: '#38f0ff', mat: '#ff3df0', side: '#b6ff2b' },
    rubber: { base: '#07060d', hi: '#1a1230', edge: '#000000', bind: '#ff3df0' },
    holder: { wood: '#0a0816', ferrule: '#38f0ff' },
    chip: { plate: '#09071a', rim: '#9a5cff', text: '#d9fbff' },
    ring: { core: '#e6fdff', halo: 'rgba(0,0,0,0.6)', dot: '#ffffff' },
    label: { fill: '#e6fdff', edge: '#05040b', plate: 'rgba(5,4,16,0.8)' },
    pulseRgb: '56,240,255',
    ghostRgb: '120,230,255',
    shadowRgb: '0,0,0',
  },
];
