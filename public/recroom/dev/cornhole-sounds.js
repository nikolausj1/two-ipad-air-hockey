// The owner's page for the cornhole sounds: each sound at three strengths, the ambience switch and
// the three places (yard, arcade, beach), the slide held at a speed, whole moments, and the calls.
import { createAudio } from '../audio.js';
import { createCornholeSounds } from '../games/cornhole/sounds.js';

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
};
const S = createCornholeSounds(pageAudio);

const status = $('status');
function refresh() {
  const run = audio.output !== null;
  status.textContent = 'Audio: ' + (run ? 'running' : 'not running (' + audio.state + '). Press a button again after the first one.');
}
function press(fn) {
  return () => {
    audio.unlock();
    // the first press unlocks; play on the next tick so the context is running
    setTimeout(() => {
      try {
        fn();
      } catch (e) {
        status.textContent = 'Error: ' + e.message;
      }
      refresh();
    }, 30);
  };
}
function add(parent, label, fn) {
  const b = document.createElement('button');
  b.textContent = label;
  b.addEventListener('pointerdown', press(fn));
  parent.append(b);
  return b;
}
const later = (ms, fn) => setTimeout(fn, ms);

$('vol').addEventListener('input', () => {
  $('volOut').textContent = Number($('vol').value).toFixed(2);
  if (vol) vol.gain.value = Number($('vol').value);
});

// ---- each sound at three strengths -------------------------------------------------------------------
const STRENGTHS = [
  ['soft', 0.2],
  ['medium', 0.55],
  ['hard', 0.95],
];
const ONE = [
  ['pickup', () => S.pickup(), false],
  ['whoosh', (s) => S.whoosh(s), true],
  ['thud', (s) => S.thud(s), true],
  ['grass', (s) => S.grass(s), true],
  ['scuff', (s) => S.scuff(s), true],
];
for (const [name, fn, scaled] of ONE) {
  const row = document.createElement('div');
  row.className = 'row';
  const label = document.createElement('span');
  label.className = 'name';
  label.textContent = name;
  row.append(label);
  if (scaled) for (const [sn, v] of STRENGTHS) add(row, sn, () => fn(v));
  else add(row, 'play', () => fn());
  $('sounds').append(row);
}
{
  // hole has no strength: in the rim, or an airmail
  const row = document.createElement('div');
  row.className = 'row';
  row.innerHTML = '<span class="name">hole</span>';
  add(row, 'in (rim, then the drop)', () => S.hole(false));
  add(row, 'airmail (clean)', () => S.hole(true));
  $('sounds').append(row);
  const row2 = document.createElement('div');
  row2.className = 'row';
  row2.innerHTML = '<span class="name">foul</span>';
  add(row2, 'play', () => S.foul());
  $('sounds').append(row2);
}

// ---- crickets ---------------------------------------------------------------------------------------
let crick = false;
const cb = $('crickets');
cb.addEventListener('pointerdown', () => {
  audio.unlock();
  crick = !crick;
  cb.textContent = 'Ambience: ' + (crick ? 'on' : 'off');
  cb.classList.toggle('on', crick);
  setTimeout(() => {
    S.crickets(crick);
    refresh();
  }, 30);
});

// ---- the place ----------------------------------------------------------------------------------------
for (const p of ['yard', 'arcade', 'beach']) {
  $('place-' + p).addEventListener('pointerdown', () => {
    audio.unlock();
    for (const q of ['yard', 'arcade', 'beach']) $('place-' + q).classList.toggle('on', q === p);
    setTimeout(() => {
      S.setPlace(p);
      refresh();
    }, 30);
  });
}

// ---- the slide, driven every frame as the game would -----------------------------------------------------
const speed = () => Number($('slideSpeed').value);
$('slideSpeed').addEventListener('input', () => ($('slideOut').textContent = speed().toFixed(2)));
let holding = false;
let ramp = null; // { t0 }
let raf = 0;
function slideLoop(now) {
  if (holding) S.slide(speed());
  else if (ramp) {
    const k = 1 - (now - ramp.t0) / 2000;
    if (k <= 0) {
      ramp = null;
      S.slide(0);
    } else S.slide(ramp.v * k);
  } else {
    S.slide(0);
    raf = 0;
    return;
  }
  raf = requestAnimationFrame(slideLoop);
}
function wake() {
  if (!raf) raf = requestAnimationFrame(slideLoop);
}
const hold = $('slideHold');
hold.addEventListener('pointerdown', () => {
  audio.unlock();
  holding = true;
  ramp = null;
  wake();
});
for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) {
  hold.addEventListener(ev, () => {
    holding = false;
  });
}
$('slideRamp').addEventListener('pointerdown', () => {
  audio.unlock();
  holding = false;
  ramp = { t0: performance.now(), v: speed() };
  wake();
});

// ---- whole moments ----------------------------------------------------------------------------------------
function wholeThrow(kind) {
  // pickup, whoosh, thud on the deck, slide, then the hole (or a grass landing, or a foul)
  S.pickup();
  later(900, () => S.whoosh(0.7));
  if (kind === 'grass') {
    later(1250, () => S.grass(0.6));
    return;
  }
  later(1200, () => S.thud(0.7));
  later(1250, () => S.slide(0.6));
  later(1350, () => S.slide(0.45));
  later(1450, () => S.slide(0.3));
  later(1550, () => S.slide(0.15));
  later(1650, () => S.slide(0));
  if (kind === 'hole') later(1700, () => S.hole(false));
  if (kind === 'airmail') {
    // an airmail goes straight in: no deck landing
    later(1250, () => S.slide(0));
  }
}
add($('moments'), 'Play a whole throw (ends in the hole)', () => wholeThrow('hole'));
add($('moments'), 'A throw that stays on the deck', () => wholeThrow('deck'));
add($('moments'), 'A throw that lands on the grass', () => wholeThrow('grass'));
add($('moments'), 'An airmail', () => {
  S.pickup();
  later(900, () => S.whoosh(0.9));
  later(1250, () => S.hole(true));
});
add($('moments'), 'Bag knocks another', () => {
  S.thud(0.5);
  later(60, () => S.scuff(0.6));
});
add($('moments'), 'Foul', () => {
  S.pickup();
  later(800, () => S.whoosh(0.6));
  later(1100, () => S.foul());
});

// ---- calls ---------------------------------------------------------------------------------------------
for (const k of ['cornhole', 'airmail', 'fourbagger', 'wash', 'win', 'lose']) add($('calls'), k, () => S.call(k));

window.addEventListener('pagehide', () => S.dispose());
refresh();
