// The owner's page for the darts sounds: one button per sound, per look where it differs, with a
// line of plain words under each saying what should be heard, and a box for the caller's voice.
import { createAudio } from '../audio.js';
import { createDartsSounds } from '../games/darts/sounds.js';

const $ = (id) => document.getElementById(id);
const audio = createAudio();

// The page's own volume: a gain between the sounds and the shell's master.
let vol = null;
let volCtx = null;
const pageAudio = {
  get output() {
    const o = audio.output;
    if (!o) return null;
    if (volCtx !== o.ctx) {
      vol = o.ctx.createGain();
      vol.gain.value = Number($('vol').value);
      vol.connect(o.out);
      volCtx = o.ctx;
    }
    return { ctx: o.ctx, out: vol };
  },
  get enabled() {
    return audio.enabled;
  },
};
const S = createDartsSounds(pageAudio);

const status = $('status');
function refresh() {
  status.textContent = 'Audio: ' + (audio.output ? 'running' : 'not running (' + audio.state + ')') + '. Speech: ' + (typeof speechSynthesis !== 'undefined' ? 'available' : 'not available in this browser');
}
function press(fn) {
  return () => {
    audio.unlock();
    // a first press only unlocks; give the context a moment, then play
    setTimeout(
      () => {
        fn();
        refresh();
      },
      audio.output ? 0 : 150,
    );
  };
}
function button(parent, label, fn) {
  const b = document.createElement('button');
  b.textContent = label;
  b.addEventListener('pointerdown', press(fn));
  parent.append(b);
  return b;
}
// A table row: name, a cell per look (or one), each with its buttons and the words under them.
function row(tableId, name, cells) {
  const tr = document.createElement('tr');
  const th = document.createElement('th');
  th.textContent = name;
  tr.append(th);
  for (const c of cells) {
    const td = document.createElement('td');
    td.className = 'btn';
    if (c) {
      for (const [label, fn] of c.buttons) button(td, label, fn);
      const p = document.createElement('div');
      p.className = 'say';
      p.textContent = c.words;
      td.append(p);
    }
    tr.append(td);
  }
  $(tableId).append(tr);
}
const lvl = () => Number($('lvl').value);
const ms = () => Number($('ms').value);
$('lvl').addEventListener('input', () => ($('lvlOut').textContent = lvl().toFixed(2)));
$('ms').addEventListener('input', () => ($('msOut').textContent = String(ms())));
$('vol').addEventListener('input', () => {
  $('volOut').textContent = Number($('vol').value).toFixed(2);
  if (vol) vol.gain.value = Number($('vol').value);
});

// ---- the dart and the board -------------------------------------------------------------------
const head = document.createElement('tr');
for (const t of ['', 'Pub (look 0)', 'Arcade (look 1)', 'Cosmic (look 2)']) {
  const th = document.createElement('th');
  th.textContent = t;
  head.append(th);
}
$('board').append(head);
row('board', 'thud (level)', [
  { buttons: [['look 0', () => S.thud(lvl(), 0)]], words: 'A steel point into compressed sisal: a very short, dry, low thump, gone in about 60 ms, with a tiny click at the very start and the barrel\'s faint high ring. Slide the level: weight and brightness grow together.' },
  { buttons: [['soft (0.3)', () => S.thud(0.3, 1)], ['medium (0.65)', () => S.thud(0.65, 1)], ['hard (1)', () => S.thud(1, 1)], ['slider', () => S.thud(lvl(), 1)]], words: 'A hard plastic tip into a hard plastic board: a dry "tk" or "clack". A sharp click, a short hollow plastic body (gone in about 70 ms) and often a tiny second tick as the tip seats. No ring, no bass, no soft thud. A harder throw is louder and a little brighter. Press one strength a few times: the four variants differ.' },
  { buttons: [['look 2', () => S.thud(lvl(), 2)]], words: 'The same steel point into sisal as the pub.' },
]);
row('board', 'blip(score)', [
  null,
  { buttons: [['T20 (60)', () => S.blip(60, 1)], ['1', () => S.blip(1, 1)]], words: 'Nothing at all. The Arcade digits count in silence, so this does nothing in every look.' },
  null,
]);
const once = (name, fn, words) => row('board', name, [{ buttons: [['play', fn]], words }, null, null]);
once('wall(level)', () => S.wall(lvl()), 'A dart into the surround: a duller, lower wooden knock than the board.');
once('wire()', () => S.wire(), 'A dart strikes the wire and bounces out: a bright, thin, short metal "tink", not musical.');
once('floor()', () => S.floor(), 'A light metal dart lands on a wooden floor and rattles to rest: three or four knocks, each quicker and softer.');
once('whoosh(level)', () => S.whoosh(lvl()), 'Barely there: a soft puff of air as the dart leaves the hand.');
once('take()', () => S.take(), 'A dart lifted from the holder: a small tick of metal on wood.');
once('wire then floor', () => { S.wire(); setTimeout(() => S.floor(), 180); }, 'A bounce-out as the game plays it: the tink, then the dart clattering down a beat later.');

// ---- chalk, counter, pull ----------------------------------------------------------------------
row('run', 'chalk(ms)', [{ buttons: [['chalk', () => S.chalk(ms())]], words: 'Look 0. Stick chalk on slate: a few short scraping strokes with a small squeak in them, not a hiss.' }]);
row('run', 'tick(ms)', [{ buttons: [['tick (silent)', () => S.tick(ms())]], words: 'Look 1. Nothing at all: the digits count in silence.' }]);
row('run', 'pull(n)', [{ buttons: [['pull', () => S.pull(Number($('pn').value))]], words: 'The darts drawn out of the board one after another over 0.9 s: a soft drag of fibres and a small tick as each comes free.' }]);

// ---- the start ----------------------------------------------------------------------------------------
row('intro', 'doors()', [{ buttons: [['look 0', () => S.doors()]], words: 'Two wooden cabinet doors swinging open: a latch click, a low creak, a soft knock as they meet their stops.' }]);
row('intro', 'coin()', [{ buttons: [['look 1', () => S.coin()]], words: 'A coin dropping through a mechanism (two or three clinks falling in pitch), a relay clunk, then a short rising square-wave start-up jingle.' }]);
row('intro', 'power()', [{ buttons: [['look 2', () => S.power()]], words: 'Black-light tubes striking: a couple of flickers of buzz, then a steady faint hum that fades.' }]);

// ---- calls ---------------------------------------------------------------------------------------------------
const CALLS = {
  win: ['The match is won', ['A counter bell struck twice and a short low cheer', 'A rising square-wave fanfare ending on a held chord', 'A rising sweep, a gated chord and a sub drop']],
  tie: ['A match ends level', ['One lower bell and a soft "ooh"', 'Two flat notes and a lower one: even', 'Two sweeps meeting on one note']],
  leg: ['A leg won, the match goes on', ['One bell and a small cheer', 'A short rising run ending on a hold', 'A sweep and a short gated chord']],
  bust: ['Too many: a bust', ['A low groan and a dull knock', 'A descending buzz', 'A sweep falling to a low drop with noise']],
  180: ['The maximum visit, 180', ['Two bell strikes and a cheer', 'A quick flurry of notes ending on a ringing chord', 'A big sweep and a fast gated chord with sparkle']],
  ton: ['100 to 179', ['One bell and an impressed "ooh"', 'A short rising three-note run', 'A sweep and one bright note']],
  closed: ['A cricket number closed', ['A small light bell', 'A quick two-note coin-op ding', 'Two soft rising pure tones']],
  bull: ['The inner bull', ['A bell and a small cheer', 'A rising arpeggio and a trill', 'A fast sweep, sparkle and a gated chord']],
  bounce: ['A bounce-out off the wire', ['A dull knock and a short groan', 'Two falling blips and a low one', 'A falling sweep and a low gated chord']],
};
const ch = document.createElement('tr');
for (const t of ['kind', 'Pub (look 0)', 'Arcade (look 1)', 'Cosmic (look 2)']) {
  const th = document.createElement('th');
  th.textContent = t;
  ch.append(th);
}
$('calls').append(ch);
for (const [kind, [what, words]] of Object.entries(CALLS)) {
  row('calls', kind + ': ' + what, [0, 1, 2].map((look) => ({ buttons: [['look ' + look, () => S.call(kind, look)]], words: words[look] })));
}

// ---- end of the match ------------------------------------------------------------------------------------------
row('match', 'win(look)', [0, 1, 2].map((look) => ({ buttons: [['look ' + look, () => S.win(look)]], words: ['Three bells climbing and a cheer', 'A rising chip run and a held note', 'A sweep, a gated chord and a sub drop'][look] })));
row('match', 'lose(look)', [0, 1, 2].map((look) => ({ buttons: [['look ' + look, () => S.lose(look)]], words: ['Two soft falling notes and a small groan', 'Three falling chip notes and a low one', 'A falling sweep and a low drop'][look] })));

// ---- the caller -------------------------------------------------------------------------------------------------------
$('sayBtn').addEventListener('pointerdown', press(() => S.say($('sayText').value)));
for (const b of document.querySelectorAll('[data-say]')) b.addEventListener('pointerdown', press(() => S.say(b.dataset.say)));
function listVoices() {
  if (typeof speechSynthesis === 'undefined') {
    $('voices').textContent = 'Voices: no speechSynthesis in this browser, so say() is silent here.';
    return;
  }
  const v = speechSynthesis.getVoices();
  const gb = v.filter((x) => /^en[-_]gb$/i.test(x.lang));
  $('voices').textContent = 'Voices: ' + v.length + ' on this device, ' + gb.length + ' British English' + (gb.length ? ' (' + gb.map((x) => x.name).join(', ') + ')' : ' (the default voice will speak)') + '.';
}
listVoices();
if (typeof speechSynthesis !== 'undefined') speechSynthesis.addEventListener('voiceschanged', listVoices);

$('stop').addEventListener('pointerdown', press(() => S.quiet()));
$('prime').addEventListener('pointerdown', press(() => S.prime()));
$('warm').addEventListener('pointerdown', press(() => S.warm()));
refresh();
