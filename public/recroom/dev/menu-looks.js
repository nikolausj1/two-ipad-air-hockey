// The test page for the games menu (the Room): made-up state from the URL, picks and backs logged.
import { createMenuLooks, ACCENTS } from '../menu/looks.js';
import { NAME as ALLEY_NAME, TAGLINE as ALLEY_LINE } from '../games/alley/name.js';
import { NAME as HOOPS_NAME, TAGLINE as HOOPS_LINE } from '../games/hoops/name.js';

const q = new URLSearchParams(location.search);
const way = ['duo', 'one', 'pass'].includes(q.get('way')) ? q.get('way') : 'one';
const room = q.get('room') === '1';
const tk = q.get('tickets');

const LIST = [
  ['shuffleboard', 'Shuffleboard', 'Slide pucks down the table'],
  ['darts', 'Darts', '501, Cricket and more'],
  ['bowling', 'Bowling', 'Ten pins. Flick, and hook it.'],
  ['cornhole', 'Cornhole', 'Bags, a board and a backyard'],
  ['alley', ALLEY_NAME, ALLEY_LINE],
  ['hoops', HOOPS_NAME, HOOPS_LINE],
];
const offered = (id, w) => (id === 'alley' || id === 'hoops' ? w !== 'pass' : true);

function makeState(p = {}) {
  const w = p.way || way;
  const r = p.room !== undefined ? p.room : room;
  return {
    title: r ? 'Table ABCD · pick a game' : { duo: 'Two iPads', one: 'One iPad', pass: 'Pass and play' }[w],
    way: r ? 'duo' : w,
    room: r,
    status: p.status !== undefined ? p.status : q.get('status') || '',
    message: p.message !== undefined ? p.message : q.get('message') || '',
    backLabel: r ? 'Leave table' : 'Back',
    tickets: p.tickets !== undefined ? p.tickets : tk === 'none' ? null : tk ? Number(tk) : 128,
    selected: p.selected || 'alley',
    games: LIST.map(([id, name, line]) => {
      const ok = offered(id, r ? 'duo' : w);
      return { id, name, line, accent: ACCENTS[id], ok, stamp: ok ? '' : 'Not pass and play' };
    }),
  };
}

const log = document.getElementById('log');
let logTimer = 0;
function say(text) {
  log.textContent = text;
  log.classList.add('on');
  clearTimeout(logTimer);
  logTimer = setTimeout(() => log.classList.remove('on'), 2200);
}

const picked = [];
const backs = [];
let state = makeState();
const looks = createMenuLooks({
  onPick(id) {
    picked.push(id);
    say('pick: ' + id);
  },
  onBack() {
    backs.push(Date.now());
    say('back');
  },
  onLook(on) {
    document.getElementById('cards').style.display = on ? 'none' : '';
  },
  storage: null, // the test page leaves this device's storage alone
  rug: q.get('rug') || undefined, // &rug=oat: the Room's second rug style
});
looks.update(state);
looks.setVisible(true);

window.__ml = {
  looks,
  picked,
  backs,
  get state() {
    return state;
  },
  /** Change the made-up state: set({ way: 'pass' }), set({ room: true, status: 'The other iPad is choosing' }), set({ tickets: null }). */
  set(patch) {
    state = makeState({ way: state.way, room: state.room, status: state.status, message: state.message, tickets: state.tickets, selected: state.selected, ...patch });
    looks.update(state);
    return state;
  },
};
