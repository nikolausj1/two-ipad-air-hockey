// The six games of the "choose a game" page, in page order, for the round-two concept pages.
// The two licensed names are read from the games' own name files, never retyped.
import { NAME as ALLEY_NAME, TAGLINE as ALLEY_LINE } from '../../games/alley/name.js';
import { NAME as HOOPS_NAME, TAGLINE as HOOPS_LINE } from '../../games/hoops/name.js';

/** id (also the miniature's id), name, the one-line description, and an accent colour taken from the game. */
export const GAMES = [
  { id: 'shuffleboard', name: 'Shuffleboard', line: 'Slide pucks down the table', accent: '#c9a24a' },
  { id: 'darts', name: 'Darts', line: '501, Cricket and more', accent: '#16723f' },
  { id: 'bowling', name: 'Bowling', line: 'Ten pins. Flick, and hook it.', accent: '#2fb5b0' },
  { id: 'cornhole', name: 'Cornhole', line: 'Bags, a board and a backyard', accent: '#2f62d6' },
  { id: 'alley', name: ALLEY_NAME, line: ALLEY_LINE, accent: '#b78916' },
  { id: 'hoops', name: HOOPS_NAME, line: HOOPS_LINE, accent: '#d8261c' },
];

/** The words every concept page carries (the brief's wording). */
export const WORDS = {
  product: 'REC ROOM',
  tagline: 'A games room for two iPads',
  how: 'One iPad, on your own',
  label: "Tonight's game",
  back: 'Back',
  tickets: 128,
  stamp: 'One iPad for now',
  chosen: 'alley',
};
