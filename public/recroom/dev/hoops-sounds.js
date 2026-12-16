// The owner's page for the hoops sounds: each sound at three strengths, the roll held at a speed,
// the machine and clock sounds, an arcade bed switch, and a whole round.
import { createAudio } from '../audio.js';
import { createHoopsSounds } from '../games/hoops/sounds.js';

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
const S = createHoopsSounds(pageAudio);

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
const timers = [];
const later = (ms, fn) => timers.push(setTimeout(fn, ms));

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
  ['grab', () => S.grab(), false],
  ['shot', (s) => S.shot(s), true],
  ['rim', (s) => S.rim(s), true],
  ['board', (s) => S.board(s), true],
  ['swish', () => S.swish(), false],
  ['net', (s) => S.net(s), true],
  ['ramp', (s) => S.bounce(s, 'ramp'), true],
  ['wall', (s) => S.bounce(s, 'wall'), true],
  ['rail', (s) => S.bounce(s, 'rail'), true],
  ['ball', (s) => S.bounce(s, 'ball'), true],
  ['roof', (s) => S.bounce(s, 'roof'), true],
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
  // the rim hit again and again: the rattle
  const row = document.createElement('div');
  row.className = 'row';
  row.innerHTML = '<span class="name">rattle</span>';
  add(row, 'rim, rim, rim (quick)', () => {
    S.rim(0.8);
    later(70, () => S.rim(0.6));
    later(150, () => S.rim(0.45));
  });
  $('sounds').append(row);
}

// ---- the arcade bed ---------------------------------------------------------------------------------
let bedOn = false;
const bb = $('bed');
bb.addEventListener('pointerdown', () => {
  audio.unlock();
  bedOn = !bedOn;
  bb.textContent = 'Arcade bed: ' + (bedOn ? 'on' : 'off');
  bb.classList.toggle('on', bedOn);
  setTimeout(() => {
    S.arcade(bedOn);
    refresh();
  }, 30);
});

// ---- the roll, driven every frame as the game would -----------------------------------------------------
const speed = () => Number($('rollSpeed').value);
$('rollSpeed').addEventListener('input', () => ($('rollOut').textContent = speed().toFixed(2)));
let holding = false;
let ramp = null; // { t0, v }
let raf = 0;
function rollLoop(now) {
  if (holding) S.roll(speed());
  else if (ramp) {
    const k = 1 - (now - ramp.t0) / 2000;
    if (k <= 0) {
      ramp = null;
      S.roll(0);
    } else S.roll(ramp.v * k);
  } else {
    S.roll(0);
    raf = 0;
    return;
  }
  raf = requestAnimationFrame(rollLoop);
}
function wake() {
  if (!raf) raf = requestAnimationFrame(rollLoop);
}
const hold = $('rollHold');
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
$('rollRamp').addEventListener('pointerdown', () => {
  audio.unlock();
  holding = false;
  ramp = { t0: performance.now(), v: speed() };
  wake();
});

// ---- machine and clock ------------------------------------------------------------------------------------
const M = $('machine');
add(M, 'coin', () => S.coin());
add(M, 'gate', () => S.gate());
add(M, 'countdown 3', () => S.countdown(3));
add(M, 'countdown 2', () => S.countdown(2));
add(M, 'countdown 1', () => S.countdown(1));
add(M, 'buzzer', () => S.buzzer());
add(M, 'tick', () => S.tick());
add(M, 'horn (1.2 s)', () => S.horn());
add(M, 'hot', () => S.hot());
add(M, 'score 2', () => S.score(2, false));
add(M, 'score 3', () => S.score(3, false));
add(M, 'score 2, lit', () => S.score(2, true));
add(M, 'score 3, lit', () => S.score(3, true));
add(M, 'rim lights', () => S.streak(true));
add(M, 'rim goes out', () => S.streak(false));
add(M, 'win', () => S.win());
add(M, 'lose', () => S.lose());

// ---- whole moments ----------------------------------------------------------------------------------------
function wholeRound() {
  S.coin();
  later(900, () => S.gate());
  later(2300, () => S.countdown(3));
  later(3300, () => S.countdown(2));
  later(4300, () => S.countdown(1));
  later(5300, () => S.buzzer());
  // a shot that hits the rim, the board and goes in
  later(6200, () => S.grab());
  later(6700, () => S.shot(0.7));
  later(7000, () => S.board(0.7));
  later(7250, () => S.rim(0.6));
  later(7330, () => S.rim(0.4));
  later(7500, () => S.net(0.4));
  later(7550, () => S.score(2, false));
  // a clean one
  later(8700, () => S.grab());
  later(9200, () => S.shot(0.9));
  later(9700, () => S.swish());
  later(9760, () => S.score(3, false));
  // the rim lights, a lit three
  later(10600, () => S.streak(true));
  later(11400, () => S.shot(0.8));
  later(11900, () => S.swish());
  later(11960, () => S.score(3, true));
  // a ball runs down the ramp
  for (let i = 0; i < 12; i++) later(12400 + i * 100, () => S.roll(0.6 - i * 0.04));
  later(13700, () => S.roll(0));
  later(13000, () => S.bounce(0.5, 'ramp'));
  later(13400, () => S.bounce(0.4, 'ball'));
  later(14200, () => S.hot());
  for (let i = 0; i < 5; i++) later(15000 + i * 1000, () => S.tick());
  later(20200, () => S.horn());
  later(21800, () => S.win());
}
add($('moments'), 'Play a whole round (about 24 s)', wholeRound);
add($('moments'), 'A shot off the board, in', () => {
  S.shot(0.7);
  later(450, () => S.board(0.8));
  later(700, () => S.swish());
  later(760, () => S.score(2, false));
});
add($('moments'), 'A rattle out', () => {
  S.shot(0.8);
  later(450, () => S.rim(0.9));
  later(520, () => S.rim(0.7));
  later(610, () => S.rim(0.5));
  later(700, () => S.bounce(0.5, 'rail'));
});
add($('moments'), 'Stop everything', () => {
  while (timers.length) clearTimeout(timers.pop());
  S.roll(0);
});

window.addEventListener('pagehide', () => S.dispose());
refresh();
