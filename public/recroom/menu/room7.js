// Rec Room: the games menu, the Room (id `room7`; CONTRACT-menu section 8). Brought in from the seven-wall
// room mock (dev/room8/room8.js, plan 'seven') with the owner's layout baked in and the Rec Room logo
// on a bigger rug; since 2026-12-24 it has nine walls (the file and the id keep the old number: the id
// is stored on devices). A lamplit nine-sided room with a game on each wall, the games around the rug
// with clear floor between them. Three of the models are this look's own (./airhockey-mini.js,
// ./tabletennis-mini.js and ./foosball-mini.js, registered by prepare() below); any of those games shows as
// "Coming soon" while the lobby does not offer it.
// Drag to look around; a tap on a game (or its label) glides the camera in and its loop of play runs; a
// second tap, or Play, picks it. With a game in focus, Back steps out again, and two faint labels at
// the sides name the games next door. A wall the camera has gone behind drops to a kerb so it never
// hides the games.
// Contract: docs/rec-room/CONTRACT-menu.md. DOM only inside root, CSS prefixed `.ml-room7`.

import { GAMES } from '../dev/concepts-2/minis/core.js';
import { boxGeometry, planeGeometry, mergeGeometry, transformGeometry, latheGeometry, cylinderGeometry, canvas2d, rng, mat4 } from '../gl/kit.js';
import { W as WORDS } from '../start.js';
import { build as buildAirHockey } from './airhockey-mini.js';
import { build as buildTableTennis } from './tabletennis-mini.js';
import { NAME as TT_NAME, TAGLINE as TT_LINE } from '../games/tabletennis/name.js';
import { build as buildFoosball } from './foosball-mini.js';
import { NAME as FB_NAME, TAGLINE as FB_LINE } from '../games/foosball/name.js';

const DEG = Math.PI / 180;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const IDS = [...GAMES.map((g) => (typeof g === 'string' ? g : g.id)), 'airhockey', 'tabletennis', 'foosball'];
// Nine walls; wall k stands at k * STEP degrees (0 is the side the camera starts from, 90 its right).
// An odd room has a wall at the front, under the camera, and a corner straight ahead at the back. Every
// machine is drawn at M times its round 2 size and then at its own factor (SIZES), and stands its own
// distance off its wall (PLACES). M was 0.85 with seven walls and 0.8 with eight: each time every machine
// came down by the same share to make room (the ninth: 12.5 percent). The order: the three tables
// together at the front and right (Ping Pong, Air Hockey, Foosball), the tall Pop-A-Shot at the back.
const NW = 9, STEP = 360 / NW, WALL0 = 0, M = 0.7;
const RUG = 0.98;                     // the rug's radius (the mock's 0.9, made a bit bigger with the logo on it)
const ANG = Object.fromEntries(['tabletennis', 'airhockey', 'foosball', 'cornhole', 'bowling', 'hoops', 'darts', 'alley', 'shuffleboard'].map((id, k) => [id, WALL0 + k * STEP]));
// Ping Pong stands side on to its wall, a quarter turn from the others. It has the front wall: side on it
// leaves the floor before the rug open, clears both its neighbours, and shows its net and both halves
// from the start. End on it reaches to within 0.1 m of the rug.
const TURN = { tabletennis: 90 };
// The owner's layout for the first seven, set on the mock's layout page 2026-12-20 (dev/room8/page.js, CHOSEN.seven): "Seven
// walls. Air Hockey 103%, 0.13 m off the wall. Cornhole 115%, 0.36 m off the wall. Bowling 103%, 0.13 m
// off the wall. Pop-A-Shot 103%, 0.13 m off the wall. Darts 103%. Skee Ball 118%, 0.13 m off the wall.
// Shuffleboard 107%, 0.13 m off the wall. Everything else as it is." Sizes are factors of M; places
// are metres from a machine's back to its wall's skirting (wall) and to the right along it (along).
// Ping Pong and Foosball have Air Hockey's size and gap, so the three tables are true to each other.
// Darts keeps the default place (BACK, 0.30 m, for the back of its floor board).
const SIZES = { airhockey: 1.03, cornhole: 1.15, bowling: 1.03, hoops: 1.03, darts: 1.03, alley: 1.18, shuffleboard: 1.07, tabletennis: 1.03, foosball: 1.03 };
const PLACES = {
  airhockey: { along: 0, wall: 0.13 }, cornhole: { along: 0, wall: 0.36 }, bowling: { along: 0, wall: 0.13 },
  hoops: { along: 0, wall: 0.13 }, alley: { along: 0, wall: 0.13 }, shuffleboard: { along: 0, wall: 0.13 }, tabletennis: { along: 0, wall: 0.13 },
  foosball: { along: 0, wall: 0.13 },
};
// While the lobby's state has no entry for one of these three, the look shows this one, unavailable, with
// its stamp. A lobby that sends its own entry wins.
const TABLETENNIS = { id: 'tabletennis', name: TT_NAME, line: TT_LINE, accent: '#f28c28', ok: false, stamp: 'Coming soon' };
const AIRHOCKEY = { id: 'airhockey', name: 'Air Hockey', line: 'Mallets, a puck and a fast table', accent: '#39b7e6', ok: false, stamp: 'Coming soon' };
const FOOSBALL = { id: 'foosball', name: FB_NAME, line: FB_LINE, accent: '#8fd12f', ok: false, stamp: 'Coming soon' };
const STAND_INS = [AIRHOCKEY, TABLETENNIS, FOOSBALL];

// The kit that looks.js hands every look loads the six games; the air hockey, table tennis and foosball models are this look's own.
// looks.js calls prepare(kit) before mount. The kit's register() throws away a model it has built, so
// it runs once per kit: a second call (a quick switch away and back) waits on the first.
const PREPARED = new WeakMap();
export function prepare(minis) {
  if (!minis || (minis.ready('airhockey') && minis.ready('tabletennis') && minis.ready('foosball'))) return Promise.resolve();
  if (!PREPARED.has(minis)) {
    PREPARED.set(minis, (async () => {
      minis.register('airhockey', () => buildAirHockey());
      minis.register('tabletennis', () => buildTableTennis());
      minis.register('foosball', () => buildFoosball());
      await minis.load(['airhockey', 'tabletennis', 'foosball']);
    })());
  }
  return PREPARED.get(minis);
}

const wallAng = (k) => (WALL0 + k * STEP) * DEG;

// The rules for a wide screen (an iPad).
const WIDE = `
  .ml-room7 .rm-panel { padding: 20px 40px calc(var(--foot) + 14px); gap: 8px; } .ml-room7 .more { padding: 26px 40px 16px; }
  .ml-room7 .rm-close { top: 20px; right: 26px; }
  .ml-room7 .top { padding: calc(var(--safe-t) + 16px) 28px 0 22px; }
  .ml-room7 .wordmark { font-size: 44px; } .ml-room7 .rm-tagline { font-size: 13px; }
  .ml-room7 .stripes i { height: 4px; } .ml-room7 .stripes { gap: 3px; margin: 7px 0 9px auto; }
  .ml-room7 .back { height: 50px; font-size: 18px; border-radius: 25px; }
  .ml-room7 .tag, .ml-room7 .tag .face { min-height: 48px; } .ml-room7 .tag .face { font-size: 18px; padding: 4px 18px; border-radius: 17px; }
  .ml-room7 .tag[aria-pressed="true"] .face { font-size: 20px; }
  .ml-room7 .tag .rm-stamp { font-size: 12px; }
  .ml-room7 .how { font-size: 16px; } .ml-room7 .status { font-size: 18px; }
  .ml-room7 .name { font-size: clamp(52px, 8vw, 84px); } .ml-room7 .desc { font-size: 26px; }
  .ml-room7 .play { height: 64px; font-size: 24px; border-radius: 32px; align-self: flex-start; min-width: 340px; }
  .ml-room7 .tickets { font-size: 24px; } .ml-room7 .tickets small { font-size: 12px; }
  .ml-room7 .near { min-height: 48px; } .ml-room7 .near.prev { left: 16px; } .ml-room7 .near.next { right: 16px; }
  .ml-room7 .near .face { min-height: 40px; font-size: 17px; padding: 4px 15px; border-radius: 17px; gap: 7px; } .ml-room7 .near svg { width: 10px; height: 16px; }
  .ml-room7 .hint { font-size: 18px; }
`;

const CSS = `
.ml-room7 { --font: "Avenir Next", "Avenir", Futura, "Trebuchet MS", ui-rounded, system-ui, sans-serif;
  --bottle: #0b2a20; --bottle-2: #123a2d; --deep: #071a14; --cream: #f6ebd0; --cream-dim: #d3c6a6; --ink: #0f3328; --brass: #c9a04a; --pop: #ffb62e; --red: #e0472d;
  --safe-t: env(safe-area-inset-top, 0px); --safe-l: env(safe-area-inset-left, 0px); --safe-r: env(safe-area-inset-right, 0px);
  --foot: env(safe-area-inset-bottom, 0px);      /* the root runs to the foot of the screen, so the foot strip keeps clear of the home indicator */
  display: flex; flex-direction: column; background: var(--deep); color: var(--cream); font-family: var(--font); -webkit-text-size-adjust: 100%; outline: none; }
.ml-room7 *, .ml-room7 *::before, .ml-room7 *::after { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
.ml-room7 button { font: inherit; color: inherit; }
.ml-room7 button:focus-visible, .ml-room7 .view:focus-visible { outline: 3px solid var(--pop); outline-offset: 3px; }
.ml-room7 .sr { position: absolute; top: 0; left: 0; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

.ml-room7 .view { position: relative; flex: 1 1 0; min-height: 0; overflow: hidden; outline-offset: -3px;
  background: radial-gradient(90% 70% at 50% 48%, #1e5440 0%, #0f3b2d 45%, #08221a 100%); }
.ml-room7 .view canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; opacity: 0; transition: opacity 1.1s ease .1s; touch-action: none; cursor: grab; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
.ml-room7 .view.ready canvas { opacity: 1; }
.ml-room7 .view.dragging canvas { cursor: grabbing; }
.ml-room7 .view::after { content: ""; position: absolute; inset: 0; pointer-events: none;
  background: linear-gradient(180deg, rgba(5,20,15,.9) 0, rgba(5,20,15,.55) 56px, rgba(5,20,15,0) 110px); }

.ml-room7 .top { position: absolute; z-index: 5; left: 0; right: 0; top: 0; padding: calc(var(--safe-t) + 10px) calc(var(--safe-r) + 14px) 0 calc(var(--safe-l) + 12px);
  display: flex; align-items: flex-start; justify-content: space-between; pointer-events: none; }
.ml-room7 .top > * { pointer-events: auto; }
.ml-room7 .back { height: 44px; min-width: 44px; padding: 0 16px 0 10px; border-radius: 22px; border: 2px solid rgba(246,235,208,.55); background: rgba(8,28,21,.55);
  display: inline-flex; align-items: center; gap: 4px; font-weight: 700; font-size: 16px; letter-spacing: .02em; cursor: pointer; white-space: nowrap; }
.ml-room7 .back svg { width: 20px; height: 20px; flex: none; }
.ml-room7 .back:active { transform: scale(.96); }
.ml-room7 .lockup { text-align: right; line-height: 1; padding-top: 1px; }
.ml-room7 .wordmark { margin: 0; font-weight: 900; font-size: 29px; letter-spacing: .075em; color: var(--cream); text-shadow: 0 2px 0 rgba(0,0,0,.35); }
.ml-room7 .wordmark b { color: var(--pop); font-weight: 900; }
.ml-room7 .stripes { display: flex; flex-direction: column; gap: 2px; margin: 5px 0 6px auto; width: 100%; }
.ml-room7 .stripes i { display: block; height: 3px; border-radius: 2px; }
.ml-room7 .stripes i:nth-child(1) { background: var(--red); } .ml-room7 .stripes i:nth-child(2) { background: #f58a2a; } .ml-room7 .stripes i:nth-child(3) { background: var(--pop); }
.ml-room7 .rm-tagline { margin: 0; font-size: 10.5px; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; color: var(--cream-dim); white-space: nowrap; }

.ml-room7 .labels { position: absolute; inset: 0; z-index: 3; pointer-events: none; opacity: 0; transition: opacity .8s ease .5s; }
.ml-room7 .view.ready .labels { opacity: 1; }
.ml-room7 .tag { position: absolute; left: 0; top: 0; z-index: 3; min-height: 44px; min-width: 44px; padding: 0; border: 0; background: none; cursor: pointer; pointer-events: auto; will-change: transform; touch-action: none; display: flex; align-items: center; justify-content: center; }
.ml-room7 .tag .face { position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 28px; padding: 2px 10px; border-radius: 12px; white-space: nowrap;
  background: linear-gradient(180deg, #fdf5df 0%, #eedfb8 100%); color: var(--ink); font-weight: 800; font-size: 13px; line-height: 1.1; letter-spacing: .01em;
  box-shadow: 0 0 0 2px var(--brass), 0 0 0 3.5px rgba(34,18,4,.6), inset 0 1.5px 0 #fff, 0 6px 12px rgba(0,0,0,.5); transition: transform .12s ease, background .25s ease; }
.ml-room7 .tag .face::after { content: ""; position: absolute; left: calc(50% - 6px); bottom: -9px; width: 0; height: 0; border: 6px solid transparent; border-top-color: var(--cream); border-bottom-width: 0; }
.ml-room7 .tag:active .face { transform: scale(.94); }
.ml-room7 .tag[aria-pressed="true"] .face { min-height: 36px; padding: 2px 14px; font-size: 15.5px; background: var(--fill, var(--pop)); color: var(--on, var(--ink)); box-shadow: 0 0 0 2px #fff6dc, 0 0 0 4px rgba(34,18,4,.6), 0 8px 18px rgba(0,0,0,.55); }
.ml-room7 .tag.lock .nm::before { content: ""; display: inline-block; width: .8em; height: .9em; margin-right: .32em; vertical-align: -.08em; background: currentColor;
  -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 18'%3E%3Cpath d='M3 8V5.5a5 5 0 0 1 10 0V8h.5A1.5 1.5 0 0 1 15 9.5v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 1 16.5v-7A1.5 1.5 0 0 1 2.500 8zm2.200 0h5.600V5.500a2.800 2.800 0 0 0-5.600 0z'/%3E%3C/svg%3E") center / contain no-repeat;
  mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 18'%3E%3Cpath d='M3 8V5.5a5 5 0 0 1 10 0V8h.5A1.5 1.5 0 0 1 15 9.5v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 1 16.5v-7A1.5 1.5 0 0 1 2.500 8zm2.200 0h5.600V5.500a2.800 2.800 0 0 0-5.600 0z'/%3E%3C/svg%3E") center / contain no-repeat; }
.ml-room7 .tag.gone { visibility: hidden; pointer-events: none; }
.ml-room7 .tag .rm-stamp { display: none; font-size: 10.5px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; }
.ml-room7 .tag.off { cursor: default; pointer-events: none; }
.ml-room7 .tag.off .face { background: linear-gradient(180deg, #a19d86 0%, #8c8870 100%); color: #26241c; box-shadow: 0 0 0 2px #4a4638, 0 0 0 3.5px rgba(10,8,4,.6), 0 6px 12px rgba(0,0,0,.5); padding: 3px 10px; }
.ml-room7 .tag.off .face::after { border-top-color: #8c8870; }
.ml-room7 .tag.off .rm-stamp { display: block; color: #1c1a14; }

.ml-room7 .hint { position: absolute; z-index: 4; left: 50%; bottom: 16px; transform: translateX(-50%); max-width: calc(100% - 24px); padding: 10px 18px; border-radius: 22px; background: rgba(8,28,21,.8); border: 2px solid rgba(246,235,208,.55);
  font-weight: 800; font-size: 15px; letter-spacing: .03em; white-space: nowrap; pointer-events: none; opacity: 0; transition: opacity .6s ease; display: flex; gap: 8px; align-items: center; }
.ml-room7 .hint.show { opacity: 1; }
.ml-room7 .hint svg { width: 22px; height: 22px; }

.ml-room7 .near { position: absolute; z-index: 4; top: 0; max-width: 38%; min-height: 44px; min-width: 44px; padding: 0; border: 0; background: none; cursor: pointer; display: flex; align-items: center; touch-action: manipulation;
  opacity: 0; visibility: hidden; transition: opacity .35s ease, visibility 0s linear .35s; will-change: transform; }
.ml-room7 .near.prev { left: calc(var(--safe-l) + 7px); justify-content: flex-start; }
.ml-room7 .near.next { right: calc(var(--safe-r) + 7px); justify-content: flex-end; }
.ml-room7 .near.show { opacity: .6; visibility: visible; transition-delay: .3s, 0s; }
.ml-room7 .near.show:active, .ml-room7 .near.show:focus-visible { opacity: 1; }
.ml-room7 .near .face { display: inline-flex; align-items: center; gap: 5px; min-width: 0; max-width: 100%; min-height: 28px; padding: 2px 9px; border-radius: 12px; white-space: nowrap;
  background: linear-gradient(180deg, #fdf5df 0%, #eedfb8 100%); color: var(--ink); font-weight: 800; font-size: 13px; line-height: 1.1; letter-spacing: .01em;
  box-shadow: 0 0 0 2px var(--brass), 0 0 0 3.5px rgba(34,18,4,.6), 0 6px 12px rgba(0,0,0,.5); }
.ml-room7 .near .nm { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.ml-room7 .near svg { width: 8px; height: 13px; flex: none; }

.ml-room7 .rm-panel { position: relative; z-index: 8; flex: 0 0 auto; padding: 16px calc(var(--safe-r) + 16px) calc(var(--foot) + 10px) calc(var(--safe-l) + 16px);
  background: linear-gradient(180deg, var(--bottle-2), var(--bottle) 60%, #082018); display: flex; flex-direction: column; gap: 6px; }
.ml-room7 .rm-panel::before { content: ""; position: absolute; left: 0; right: 0; top: 0; height: 9px; transition: opacity .3s ease;
  background: linear-gradient(180deg, var(--red) 0 3px, #0000 3px 4px, #f58a2a 4px 6px, #0000 6px 7px, var(--pop) 7px 9px); }
.ml-room7 .rm-panel.open::before { opacity: 0; }
.ml-room7 .row { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 30px; }
.ml-room7 .how { margin: 0; min-width: 0; font-size: 13px; font-weight: 800; letter-spacing: .12em; text-transform: uppercase; color: var(--pop); line-height: 1.2; overflow-wrap: anywhere; }
.ml-room7 .status { margin: 0; padding: 7px 12px; border-radius: 10px; background: rgba(246,235,208,.12); border-left: 4px solid var(--pop); font-size: 15px; line-height: 1.25; font-weight: 700; color: var(--cream); }
.ml-room7 .status[hidden], .ml-room7 .tickets[hidden] { display: none; }
.ml-room7 .more { position: absolute; left: 0; right: 0; bottom: 100%; padding: 20px calc(var(--safe-r) + 18px) 12px calc(var(--safe-l) + 18px); display: flex; flex-direction: column;
  background: var(--bottle-2); opacity: 0; visibility: hidden; transform: translateY(30px); transition: opacity .3s ease, transform .35s cubic-bezier(.2,.8,.2,1), visibility 0s linear .35s; }
.ml-room7 .more::before { content: ""; position: absolute; left: 0; right: 0; top: 0; height: 9px;
  background: linear-gradient(180deg, var(--red) 0 3px, #0000 3px 4px, #f58a2a 4px 6px, #0000 6px 7px, var(--pop) 7px 9px); }
.ml-room7 .rm-panel.open .more { opacity: 1; visibility: visible; transform: none; transition-delay: 0s; }
.ml-room7 .rm-close { position: absolute; z-index: 2; top: 14px; right: calc(var(--safe-r) + 8px); width: 44px; height: 44px; padding: 0; border: 0; border-radius: 22px; background: none; color: var(--cream-dim); opacity: .8; cursor: pointer; display: flex; align-items: center; justify-content: center; touch-action: manipulation; }
.ml-room7 .rm-close svg { width: 19px; height: 19px; }
.ml-room7 .rm-close:active { transform: scale(.92); opacity: 1; }
.ml-room7 .name { padding-right: 46px; margin: 0; font-weight: 900; font-size: clamp(34px, 10vw, 60px); line-height: 1.05; letter-spacing: -.012em; color: var(--cream); text-shadow: 0 3px 0 rgba(0,0,0,.28); }
.ml-room7 .desc { margin: 6px 0 0; font-size: clamp(16px, 4.4vw, 24px); line-height: 1.3; font-weight: 600; color: #e9dcbb; }
.ml-room7 .play { margin-top: 12px; height: 54px; border: 0; border-radius: 27px; background: var(--acc, var(--pop)); color: var(--on, #10281f); font-weight: 900; font-size: 20px; letter-spacing: .03em; cursor: pointer;
  box-shadow: 0 0 0 3px rgba(255,246,220,.85), 0 8px 18px rgba(0,0,0,.4); display: inline-flex; align-items: center; justify-content: center; gap: 10px; padding: 0 24px; }
.ml-room7 .play svg { width: 22px; height: 22px; flex: none; }
.ml-room7 .play:active { transform: scale(.98); }
.ml-room7 .tickets { display: inline-flex; align-items: center; gap: 7px; padding: 4px 11px 4px 8px; border-radius: 8px; background: var(--pop); color: #3b1d03; font-weight: 900; font-size: 16px; line-height: 1; letter-spacing: .02em; flex: none;
  -webkit-mask: radial-gradient(circle 6px at 0 50%, #0000 98%, #000), radial-gradient(circle 6px at 100% 50%, #0000 98%, #000); -webkit-mask-composite: source-in; mask-composite: intersect; }
.ml-room7 .tickets small { font-size: 10px; font-weight: 800; letter-spacing: .12em; text-transform: uppercase; opacity: .85; }
.ml-room7 .tickets svg { width: 16px; height: 16px; }

@media (min-width: 640px) {
${WIDE}}
@media (prefers-reduced-motion: reduce) {
  .ml-room7 *, .ml-room7 *::before, .ml-room7 *::after { animation: none !important; transition-duration: 0s !important; transition-delay: 0s !important; }
}
`;

const HTML = `
<section class="view" tabindex="0" aria-label="The games room. Drag to look around, arrow keys turn it, plus and minus move in and out. With a game in focus, Escape or Back returns to the whole room.">
  <canvas aria-hidden="true"></canvas>
  <div class="labels" role="group" aria-label="Choose a game"></div>
  <header class="top">
    <button class="back" type="button"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg><span class="backText">Back</span></button>
    <div class="lockup">
      <p class="wordmark">REC <b>ROOM</b></p>
      <div class="stripes" aria-hidden="true"><i></i><i></i><i></i></div>
      <p class="rm-tagline"></p>
    </div>
  </header>
  <div class="hint"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 8l-4 4 4 4M17 8l4 4-4 4M3 12h18"/></svg><span>Drag to look around</span></div>
  <button class="near prev" type="button" tabindex="-1"><span class="face"><svg viewBox="0 0 9 15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.5 1.5 1.5 7.5l6 6"/></svg><span class="nm"></span></span></button>
  <button class="near next" type="button" tabindex="-1"><span class="face"><span class="nm"></span><svg viewBox="0 0 9 15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.5 1.5l6 6-6 6"/></svg></span></button>
</section>
<section class="rm-panel">
  <div class="more">
    <p class="name"></p>
    <p class="desc"></p>
    <button class="play" type="button" tabindex="-1"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 4l13 8-13 8z"/></svg><span>Play <span class="playName"></span></span></button>
    <button class="rm-close" type="button" aria-label="Close"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg></button>
  </div>
  <div class="row">
    <h1 class="how"></h1>
    <div class="tickets" role="group" aria-label="Tickets tonight"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#3b1d03" d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.2 6.1 20.6l1.3-6.6L2.5 9.4l6.6-.8z"/></svg><span class="tix"></span><small>tickets</small></div>
  </div>
  <p class="status" role="status" hidden></p>
</section>
<p class="sr" aria-live="polite"></p>
`;

// ------------------------------------------------------------------------------ painted textures (made once, kept for the page)
// The rug comes in two styles (ctx.rug: 'oat', or the bottle-green default); each is painted once and
// kept under its own name, so a remount in the other style never gets the first one's picture.
let PAINTED = null;
let RUG_STYLE = 'green';
function painted() {
  if (!PAINTED) PAINTED = { floor: paintFloor(), rugs: {}, wall: paintWall() };
  if (!PAINTED.rugs[RUG_STYLE]) PAINTED.rugs[RUG_STYLE] = paintRug(RUG_STYLE);
  return { floor: PAINTED.floor, rug: PAINTED.rugs[RUG_STYLE], wall: PAINTED.wall };
}

// The floor's planks repeat every FLOOR_REP metres of world x and z.
const FLOOR_REP = 2.4;

function luma(hex) { const n = parseInt(hex.slice(1), 16); const f = (v) => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }; return 0.2126 * f(n >> 16) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255); }

function octFloor(A, rep, down) {
  const C = A / Math.cos(STEP / 2 * DEG), position = [0, 0, 0], uv = [0.5, 0.5], index = [];
  for (let k = 0; k <= NW; k++) { const a = wallAng(k) + STEP / 2 * DEG, x = C * Math.sin(a), z = C * Math.cos(a); position.push(x, 0, z); uv.push(x / rep + 0.5, z / rep + 0.5); }
  for (let k = 0; k < NW; k++) index.push(...(down ? [0, k + 2, k + 1] : [0, k + 1, k + 2]));
  return { position: new Float32Array(position), normal: new Float32Array(position.map((_, i) => (i % 3 === 1 ? (down ? -1 : 1) : 0))), uv: new Float32Array(uv), index: new Uint32Array(index) };
}

function paintFloor() {
  const N = 1024, c = canvas2d(N, N), x = c.getContext('2d');
  const R = rng(11);
  const rows = 16, ph = N / rows;
  x.fillStyle = '#2a170a'; x.fillRect(0, 0, N, N);
  for (let r = 0; r < rows; r++) {
    const y0 = r * ph;
    const j1 = Math.floor(R() * 500), j2 = j1 + 300 + Math.floor(R() * 380);
    const planks = [[j1, j2], [j2, j1 + N]];
    for (const [a, b] of planks) {
      const hue = 22 + R() * 7, sat = 44 + R() * 12, lig = 24 + R() * 10;
      for (const off of [0, -N]) {
        const xa = a + off, xb = b + off;
        if (xb < 0 || xa > N) continue;
        x.fillStyle = `hsl(${hue} ${sat}% ${lig}%)`;
        x.fillRect(xa + 1.5, y0 + 1.5, xb - xa - 3, ph - 3);
        for (let k = 0; k < 26; k++) {
          const yy = y0 + 3 + R() * (ph - 6);
          x.strokeStyle = R() < .6 ? `rgba(55,26,8,${0.06 + R() * 0.12})` : `rgba(225,160,90,${0.05 + R() * 0.1})`;
          x.lineWidth = 0.6 + R() * 1.4;
          x.beginPath();
          const w = R() * 3;
          x.moveTo(xa + 2, yy);
          x.bezierCurveTo(xa + (xb - xa) * .3, yy + w, xa + (xb - xa) * .65, yy - w, xb - 2, yy + (R() - .5) * 2);
          x.stroke();
        }
        if (R() < 0.22) {
          const kx = xa + 40 + R() * (xb - xa - 80), ky = y0 + ph * (0.3 + R() * 0.4);
          const g = x.createRadialGradient(kx, ky, 1, kx, ky, 11);
          g.addColorStop(0, 'rgba(40,18,5,.7)'); g.addColorStop(1, 'rgba(40,18,5,0)');
          x.fillStyle = g; x.beginPath(); x.ellipse(kx, ky, 15, 8, 0, 0, 7); x.fill();
        }
        x.fillStyle = 'rgba(255,225,170,.16)'; x.fillRect(xa + 1.5, y0 + 1.5, xb - xa - 3, 1.6);
      }
    }
  }
  return c;
}

// The Rec Room lockup as it lies on the rug: the wordmark, REC and ROOM in their two colours, over the
// three rounded stripes, the block centred on (cx, cy) and the wordmark w px wide. The same heavy face
// and letter spacing as the menu header. No shadow: it is woven in, not printed on.
function rugLogo(x, cx, cy, w, rec, room) {
  const face = (px) => '900 ' + px + 'px "Avenir Next", Avenir, Futura, "Trebuchet MS", system-ui, sans-serif';
  const spacing = (px) => { if ('letterSpacing' in x) x.letterSpacing = (px * 0.075).toFixed(1) + 'px'; };
  let px = 100;
  x.font = face(px); spacing(px);
  const w100 = x.measureText('REC ROOM').width;
  px = 100 * w / w100;                               // the size that makes the wordmark w wide
  x.font = face(px); spacing(px);
  const wa = x.measureText('REC ').width, wb = x.measureText('ROOM').width, tw = wa + wb;
  const capH = px * 0.72, sh = px * 0.075, sg = px * 0.06, gap = px * 0.2;
  const blockH = capH + gap + 3 * sh + 2 * sg;
  const x0 = cx - tw / 2, base = cy - blockH / 2 + capH;
  x.textBaseline = 'alphabetic';
  x.fillStyle = rec; x.fillText('REC ', x0, base);
  x.fillStyle = room; x.fillText('ROOM', x0 + wa, base);
  if ('letterSpacing' in x) x.letterSpacing = '0px';
  const sw = tw - px * 0.075;                        // the last letter's trailing space is not ink
  let y = base + gap;
  for (const col of ['#e0472d', '#f58a2a', '#ffb62e']) {
    x.fillStyle = col; x.beginPath();
    if (x.roundRect) x.roundRect(x0, y, sw, sh, sh / 2); else x.rect(x0, y, sw, sh);
    x.fill(); y += sh + sg;
  }
}

// A round wool rug with the Rec Room logo in the middle, in one of two styles:
// 'green' (the default): a bottle-green field, as the header lockup's band has it, with a cream and a gold ring so it
//   still reads as a rug; the logo in the lockup's own colours.
// 'oat': the quiet oatmeal field and moss border of round 2, with the logo in bottle green and a
//   deeper gold that reads on oatmeal.
// The weave goes over everything, the logo too, so it stays wool and not a decal. Nothing glows.
// The canvas lies on the floor with its top toward the far side of the room as the start view sees it
// (the disc's v runs with world z, and the kit does not flip), so the logo reads upright from there.
function paintRug(style) {
  const N = 1024, c = canvas2d(N, N), x = c.getContext('2d');
  const R = rng(5), h = N / 2;
  const disc = (rad, col) => { x.fillStyle = col; x.beginPath(); x.arc(h, h, h * rad, 0, 7); x.fill(); };
  const LOGO_W = 0.64 * N;                                    // the wordmark: 64 percent of the rug's diameter
  if (style === 'oat') {
    const FIELD = '#d3c6a5', MOSS = '#3f5a4c', LINE = '#ece2c8';
    x.fillStyle = MOSS; x.fillRect(0, 0, N, N);               // the border runs out to the edge
    disc(0.885, LINE); disc(0.868, FIELD);
    disc(0.775, MOSS); disc(0.763, FIELD);                    // a pinstripe inside the border
    // (round 2's plain medallion is left out: its ring would cut through the wordmark)
    rugLogo(x, h, h, LOGO_W, '#123a2d', '#c9861a');
  } else {
    const EDGE = '#0b2a20', CREAM = '#e9dcbb', GOLD = '#c9a04a';
    x.fillStyle = EDGE; x.fillRect(0, 0, N, N);               // the outer band runs out to the edge
    disc(0.93, GOLD); disc(0.918, EDGE);                      // a gold ring near the edge
    disc(0.885, CREAM); disc(0.866, EDGE);                    // a cream ring inside it
    const g = x.createRadialGradient(h, h, 0, h, h, h * 0.85);
    g.addColorStop(0, '#1b4b3a'); g.addColorStop(0.7, '#164233'); g.addColorStop(1, '#123a2d');
    x.fillStyle = g; x.beginPath(); x.arc(h, h, h * 0.85, 0, 7); x.fill();
    disc(0.785, GOLD); disc(0.776, '#164233');                // a gold pinstripe inside the rings
    const g2 = x.createRadialGradient(h, h, 0, h, h, h * 0.776);
    g2.addColorStop(0, '#1b4b3a'); g2.addColorStop(1, '#164233');
    x.fillStyle = g2; x.beginPath(); x.arc(h, h, h * 0.776, 0, 7); x.fill();
    rugLogo(x, h, h, LOGO_W, '#f6ebd0', '#ffb62e');
  }
  for (let i = 0; i < 16000; i++) {                           // the weave
    x.fillStyle = R() < .5 ? 'rgba(60,40,10,.07)' : 'rgba(255,248,225,.08)';
    if (R() < .5) x.fillRect(R() * N, R() * N, 3 + R() * 5, 1); else x.fillRect(R() * N, R() * N, 1, 3 + R() * 5);
  }
  x.globalAlpha = .045; x.fillStyle = '#000';
  for (let y = 0; y < N; y += 4) x.fillRect(0, y, N, 1);
  x.globalAlpha = 1;
  return c;
}
function discGeometry(r, seg = 72) {
  const position = [0, 0, 0], uv = [0.5, 0.5], index = [];
  for (let k = 0; k <= seg; k++) { const a = k / seg * Math.PI * 2, sx = Math.sin(a), sz = Math.cos(a); position.push(r * sx, 0, r * sz); uv.push(0.5 + sx / 2, 0.5 + sz / 2); }
  for (let k = 0; k < seg; k++) index.push(0, k + 1, k + 2);
  return { position: new Float32Array(position), normal: new Float32Array(position.map((_, i) => (i % 3 === 1 ? 1 : 0))), uv: new Float32Array(uv), index: new Uint32Array(index) };
}

function paintWall() {
  const W = 768, H = 1024, c = canvas2d(W, H), x = c.getContext('2d');
  const R = rng(3);
  const ppm = H / 2.7;
  const yAt = (m) => (2.7 - m) * ppm;
  x.fillStyle = '#efe3c3'; x.fillRect(0, 0, W, H);
  for (let i = 0; i < W; i += 48) { x.fillStyle = 'rgba(176,140,70,.10)'; x.fillRect(i + 20, 0, 8, H); x.fillStyle = 'rgba(176,140,70,.06)'; x.fillRect(i + 28, 0, 2, H); }
  x.fillStyle = '#e6d6ad'; x.fillRect(0, 0, W, yAt(2.55));
  const cr = yAt(1.1);
  x.fillStyle = '#1f5240'; x.fillRect(0, cr, W, H - cr);
  const pw = W / 2, st = 30, top = cr + 40, bot = H - 36;
  for (let i = 0; i < 2; i++) {
    const x0 = i * pw + st, x1 = (i + 1) * pw - st;
    x.fillStyle = '#174235'; x.fillRect(x0, top, x1 - x0, bot - top);
    x.fillStyle = 'rgba(0,0,0,.28)'; x.fillRect(x0, top, x1 - x0, 5); x.fillRect(x0, top, 5, bot - top);
    x.fillStyle = 'rgba(160,230,190,.16)'; x.fillRect(x0, bot - 4, x1 - x0, 4); x.fillRect(x1 - 4, top, 4, bot - top);
    x.fillStyle = '#2a6a53'; x.fillRect(x0 - 3, top - 3, x1 - x0 + 6, 2); x.fillRect(x0 - 3, bot + 1, x1 - x0 + 6, 2);
  }
  x.fillStyle = '#f2e7c8'; x.fillRect(0, cr - 16, W, 20);
  x.fillStyle = 'rgba(0,0,0,.3)'; x.fillRect(0, cr + 4, W, 6);
  x.fillStyle = 'rgba(255,255,255,.5)'; x.fillRect(0, cr - 16, W, 2);
  for (let i = 0; i < 7000; i++) { x.fillStyle = R() < .5 ? 'rgba(120,90,40,.05)' : 'rgba(255,250,235,.06)'; x.fillRect(R() * W, R() * H, 1 + R() * 3, 1 + R() * 3); }
  return c;
}

// ------------------------------------------------------------------------------ the room's pieces
const T = mat4.translate;
const UP = mat4.rotateX(-Math.PI / 2);
function builder() {
  const G = {};
  const b = {
    node: null,                       // parts put while this is set hang on that node
    put: (m, g) => { const key = m + '|' + (b.node || ''); (G[key] || (G[key] = [])).push(g); },
    xf: (g, ...ms) => transformGeometry(g, ms.reduce((a, c) => mat4.mul(a, c))),
    tp: (w, h, uRep, vRep) => { const g = planeGeometry(w, h); for (let i = 0; i < g.uv.length; i += 2) { g.uv[i] *= uRep; g.uv[i + 1] = (1 - g.uv[i + 1]) * vRep; } return g; },
    parts: () => Object.keys(G).map((key) => { const [m, node] = key.split('|'); const part = { geometry: mergeGeometry(G[key]), material: m }; if (node) part.node = node; return part; }),
  };
  b.box = (m, sx, sy, sz, x, y, z, ry = 0) => b.put(m, b.xf(boxGeometry(sx, sy, sz), T(x, y, z), mat4.rotateY(ry)));
  b.lathe = (m, prof, seg, x, y, z) => b.put(m, b.xf(latheGeometry(prof, seg), T(x, y, z), UP));
  b.cyl = (m, r, h, x, y, z) => b.put(m, b.xf(cylinderGeometry(r, h), T(x, y, z), UP));
  b.lamp = (x, z, h) => {
    b.lathe('brass', [[0.001, 0], [0.16, 0], [0.16, 0.025], [0.05, 0.05], [0.02, 0.08]], 24, x, 0, z);
    b.cyl('brass', 0.016, h, x, 0.05, z);
    b.lathe('shade', [[0.2, 0], [0.19, 0.03], [0.15, 0.13], [0.09, 0.22], [0.05, 0.26]], 28, x, h - 0.12, z);
    b.lathe('bulb', [[0.001, 0.0], [0.04, 0.03], [0.055, 0.09], [0.04, 0.15], [0.001, 0.17]], 14, x, h - 0.06, z);
  };
  return b;
}
function baseMaterials() {
  const p = painted();
  return {
    slab: { color: [0.2, 0.11, 0.06], rough: 0.6, coat: 0.2, shadow: false },
    floor: { color: [1, 1, 1], map: p.floor, repeat: true, rough: 0.5, coat: 0.45, shadow: false },
    rugedge: RUG_STYLE === 'oat' ? { color: [0.2, 0.29, 0.24], rough: 1, shadow: false } : { color: [0.05, 0.15, 0.11], rough: 1, shadow: false },
    rug: { color: [0.8, 0.79, 0.76], map: p.rug, rough: 0.98, shadow: false },      // held back a little: the lamps are warm and bright
    plaster: { color: [0.9, 0.84, 0.68], rough: 0.95, shadow: false },
    wall: { color: [1, 1, 1], map: p.wall, repeat: true, rough: 0.9, shadow: false },
    wood: { color: [0.26, 0.14, 0.07], rough: 0.5, coat: 0.25, shadow: false },
    brass: { color: [0.86, 0.66, 0.3], metal: 1, rough: 0.32 },
    shade: { color: [0.95, 0.82, 0.55], rough: 0.5, coat: 0.4, emissive: [1.9, 1.0, 0.34], twoSided: true, shadow: false },
    bulb: { color: [1, 0.9, 0.7], emissive: [9, 6, 2.6], shadow: false },
  };
}

const DEFAULT_BOUNDS = {
  shuffleboard: { min: [-0.28, 0, -1.35], max: [0.28, 0.83, 1.35] },
  darts: { min: [-0.51, 0, -0.13], max: [0.51, 1.02, 0.51] },
  bowling: { min: [-0.98, -0.05, -1.87], max: [0.98, 1.53, 0.73] },
  cornhole: { min: [-0.61, 0, -0.62], max: [0.52, 0.65, 0.85] },
  alley: { min: [-0.64, 0, -1.98], max: [0.64, 2.03, 2.03] },
  hoops: { min: [-0.37, 0, -0.5], max: [0.37, 2.44, 0.54] },
  airhockey: { min: [-0.57, 0, -1.09], max: [0.57, 0.88, 1.09] },
  tabletennis: { min: [-0.77, 0, -1.37], max: [0.77, 1.04, 1.37] },
  foosball: { min: [-0.71, 0, -0.71], max: [0.71, 0.98, 0.71] },
};
const LIGHT = {
  key: { dir: [-0.28, 0.92, 0.28], color: [2.3, 1.55, 0.82] },
  rim: { dir: [0.5, 0.35, -0.7], color: [1.3, 0.78, 0.38] },
  sky: [0.3, 0.27, 0.3], ground: [0.3, 0.19, 0.12],
  env: 'warm', envGain: 1.0, shadow: 0.55, soft: 0.07,
};
const FOV = 38;
// The room keeps round 2's size (3.15 m centre to wall); the space comes from the machines, drawn at
// M times their round 2 sizes, and from standing each one BACK m off its wall.
const A = 3.15;
const BACK = 0.3;                     // from a machine's back to the wall's skirting
const WH = 1.1;                       // the walls' height
const KERB = 0.12;                    // what is left of a wall that has dropped, as a share of its height
const SC0 = { shuffleboard: 0.7, darts: 1.15, bowling: 0.6, cornhole: 0.95, alley: 0.44, hoops: 0.85, airhockey: 0.85, tabletennis: 0.85, foosball: 0.85 };    // round 2's sizes
// Each game's own size, times M (SIZES above).
const F = SIZES;
const fOf = (id) => (F[id] == null ? 1 : F[id]);
const scaleOf = (id) => SC0[id] * M * fOf(id);
const MD = () => M * fOf('darts');      // the darts board, its panel and its floor board grow with the darts
// Each game's own place (PLACES above): along, metres to the right along its wall (as seen from the
// middle of the room facing the game; 0 is the wall's middle), and wall, metres from its back to the
// wall's skirting (BACK by default; for Darts, the back of its floor board).
// PL holds what was asked; EFF what place() used, after the limits (limitsOf) at the game's size.
const PL = PLACES;
let EFF = {};
const effOf = (id) => EFF[id] || { along: 0, wall: BACK };
const FOCUS_PITCH = { airhockey: 44, tabletennis: 38, foosball: 44 };  // a flat table reads better from a little higher
// Side on to its wall, Ping Pong is seen from round past one end, and from a little farther back, so that
// both paddles stay in a narrow screen's picture.
const FOCUS_YAW = { tabletennis: 58 };  // degrees round from straight in front (26 for the others)
const FOCUS_BACK = { tabletennis: 1.12 };
const angOf = (id) => ANG[id] * DEG;
// the darts board: a panel standing against its wall, on a floor board, both at M times round 2's size
const TAG_GAP = { pad: 26, phone: 16 };   // px of clear space kept between name tags
const dpanelR = () => A - 0.03 - effOf('darts').wall - 0.23 * MD();      // the panel's centre, out from the middle
const ease = (t) => (t < 0 ? 0 : t > 1 ? 1 : t * t * t * (t * (t * 6 - 15) + 10));

// ------------------------------------------------------------------------------ gestures: drag, pinch, wheel, tap
function gestures(el, h) {
  const ptrs = new Map();
  let moved = false, start = null, lastD = 0, last = 0;
  const dist = () => { const [a, b] = [...ptrs.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  const on = (type, fn, opts) => { el.addEventListener(type, fn, opts); offs.push(() => el.removeEventListener(type, fn, opts)); };
  const offs = [];
  on('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try { el.setPointerCapture(e.pointerId); } catch { /* fine */ }
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 1) { moved = false; start = { x: e.clientX, y: e.clientY }; last = performance.now(); h.down && h.down(e.clientX, e.clientY); }
    else { if (!moved) { moved = true; h.cancelTap && h.cancelTap(); } lastD = dist(); }
  });
  on('pointermove', (e) => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (ptrs.size === 1) {
      if (!moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) { moved = true; h.cancelTap && h.cancelTap(); h.dragStart && h.dragStart(); }
      if (moved) { const now = performance.now(); h.drag(dx, dy, Math.max(1, now - last)); last = now; }
    } else if (ptrs.size === 2) { const d = dist(); if (lastD > 0) h.pinch(d / lastD); lastD = d; }
  });
  const end = (e, cancel) => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId);
    if (ptrs.size === 0) {
      if (!moved && !cancel) h.tap(e.clientX, e.clientY); else h.release && h.release();
    }
  };
  on('pointerup', (e) => end(e, false));
  on('pointercancel', (e) => end(e, true));
  on('touchend', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
  on('wheel', (e) => { e.preventDefault(); h.wheel && h.wheel(e.deltaY * (e.deltaMode === 1 ? 16 : 1)); }, { passive: false });
  return () => { for (const f of offs) f(); ptrs.clear(); };
}

// ================================================================================ the look
export function mount(root, ctx) {
  RUG_STYLE = ctx.rug === 'oat' ? 'oat' : 'green';
  EFF = {};
  const DPANEL = NW;                   // wallAmt index of the board behind the darts
  const minis = ctx.minis;
  const style = document.createElement('style');
  style.textContent = CSS;
  root.appendChild(style);
  const holder = document.createElement('div');
  holder.style.display = 'contents';
  holder.innerHTML = HTML;
  root.appendChild(holder);
  root.tabIndex = -1;

  const $ = (sel) => root.querySelector(sel);
  const view = $('.view'), canvas = $('canvas'), labelsEl = $('.labels'), hint = $('.hint'), panel = $('.rm-panel'), playBtn = $('.play'), live = $('.sr');
  const backBtn = $('.back'), closeBtn = $('.rm-close');
  const nearBtn = { prev: $('.near.prev'), next: $('.near.next') };
  const nearId = { prev: null, next: null };
  const timers = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); return t; };

  let state = null;
  let disposed = false, paused = false;
  let chosen = null;                 // the focused game's id
  let lastPick = 0;
  const byId = {};                   // id -> game record from state
  const tags = {};
  const items = {};
  const roomSize = { w: 390, h: 560 };
  let stage = null, booted = false, rafId = 0, ro = null;
  const wallAmt = new Array(NW + 1).fill(0), wallGoal = new Array(NW + 1).fill(0);      // 0 a wall stands, 1 it has dropped to a kerb; the last is the board behind the darts
  let inTick = false;
  let hintGone = false;

  const say = (t) => { live.textContent = ''; later(() => { live.textContent = t; }, 30); };
  const reduced = () => !!(ctx.reduced && ctx.reduced());

  // ---- labels (real buttons)
  function ensureTags() {
    if (!state) return;
    for (const g of state.games) {
      if (tags[g.id]) continue;
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'tag'; b.dataset.id = g.id;
      b.setAttribute('aria-pressed', 'false');
      b.innerHTML = '<span class="face"><span class="nm"></span><span class="rm-stamp"></span></span>';
      b.addEventListener('click', () => tapGame(g.id));
      labelsEl.appendChild(b);
      tags[g.id] = b;
    }
  }

  function paintTags() {
    for (const g of state.games) {
      const b = tags[g.id]; if (!b) continue;
      b.style.setProperty('--fill', g.accent);
      b.style.setProperty('--on', luma(g.accent) > 0.3 ? '#10281f' : '#fff7e2');
      b.querySelector('.nm').textContent = g.name;
      b.querySelector('.rm-stamp').textContent = g.ok ? '' : g.stamp || 'Not available';
      b.disabled = !g.ok;
      b.setAttribute('aria-disabled', g.ok ? 'false' : 'true');
      b.setAttribute('aria-label', g.ok ? (g.locked ? g.name + ', locked' : g.name) : g.name + ', ' + (g.stamp || 'not available'));
      b.classList.toggle('lock', !!g.locked && g.ok);
      b.classList.toggle('off', !g.ok);
      b.setAttribute('aria-pressed', String(g.ok && g.id === chosen));
    }
  }

  // ---- the games next door: with a game in focus, a faint label at each side steps to its neighbour
  const RING_ORDER = IDS.slice().sort((a, b) => ANG[a] - ANG[b]);
  function nextDoor(id, dir) {
    const n = RING_ORDER.length, i = RING_ORDER.indexOf(id);
    for (let k = 1; k < n; k++) { const o = RING_ORDER[((i + dir * k) % n + n) % n]; if (byId[o] && byId[o].ok) return o; }
    return null;
  }
  function paintNear() {
    // seen from the middle of the room, the game at the next angle up the ring stands to the left
    nearId.prev = chosen ? nextDoor(chosen, 1) : null;
    nearId.next = chosen ? nextDoor(chosen, -1) : null;
    if (nearId.next === nearId.prev) nearId.prev = null;          // only one other game open: one label
    for (const side of ['prev', 'next']) {
      const b = nearBtn[side], g = nearId[side] && byId[nearId[side]];
      b.classList.toggle('show', !!g);
      b.tabIndex = g ? 0 : -1;
      if (g) { b.querySelector('.nm').textContent = g.name; b.setAttribute('aria-label', (side === 'prev' ? 'Game to the left: ' : 'Game to the right: ') + g.name); }
    }
  }
  function paintBack() {
    const t = chosen ? 'Back' : (state && state.backLabel) || 'Back';
    backBtn.querySelector('.backText').textContent = t;
    backBtn.setAttribute('aria-label', chosen ? 'Back to the whole room' : t);
  }

  function paintPanel() {
    const g = chosen && byId[chosen];
    const open = !!g;
    if (g) {
      $('.name').textContent = g.name; $('.desc').textContent = g.line;
      $('.playName').textContent = g.name; playBtn.setAttribute('aria-label', 'Play ' + g.name);
      panel.style.setProperty('--acc', g.accent);
      panel.style.setProperty('--on', luma(g.accent) <= 0.3 ? '#fff7e2' : '#10281f');
    }
    panel.classList.toggle('open', open);
    playBtn.tabIndex = open ? 0 : -1;
    paintTags();
    paintNear();
    paintBack();
    if (stage) stage.redraw();          // the labels are placed on a draw
  }

  function paintState() {
    $('.how').textContent = state.title || '';
    paintBack();
    const tix = $('.tickets');
    tix.hidden = state.tickets == null;
    if (state.tickets != null) $('.tix').textContent = state.tickets;
    const st = $('.status');
    const lines = [state.status, state.message].filter((s) => s && String(s).trim());
    st.hidden = lines.length === 0;
    st.textContent = lines.join('. ');
  }

  // ---- launch: first tap focuses, second tap (or Play) picks
  function select(id) {
    const g = byId[id];
    if (!g || !g.ok || chosen === id) return;
    chosen = id; paintPanel(); focusOn(id);
    say(g.name + ' selected. ' + g.line);
  }
  function drop(silent) {
    if (!chosen) return;
    chosen = null; paintPanel(); focusOff();
    if (!silent) say('Back to the whole room');
  }
  function go(id) {
    const g = byId[id];
    if (!g || !g.ok) return;
    const now = performance.now();
    if (now - lastPick < 700) return;
    lastPick = now;
    ctx.pick(id);
  }
  function tapGame(id) {
    const g = byId[id];
    if (!g || !g.ok) return;
    if (chosen === id) go(id); else select(id);
  }
  playBtn.addEventListener('click', () => { if (chosen) go(chosen); });
  closeBtn.addEventListener('click', () => drop());                                        // the X in the panel does what Back does with a game in focus
  backBtn.addEventListener('click', () => { if (chosen) drop(); else ctx.back(); });      // out of a game first, out of the menu second
  for (const side of ['prev', 'next']) nearBtn[side].addEventListener('click', () => { if (nearId[side]) select(nearId[side]); });

  // ---- the room's world
  function buildShell() {
    const b = builder();
    const C = A / Math.cos(STEP / 2 * DEG), L = 2 * A * Math.tan(STEP / 2 * DEG);
    b.put('floor', b.xf(octFloor(A, FLOOR_REP), T(0, 0.001, 0)));
    b.put('rug', b.xf(discGeometry(RUG), T(0, 0.0125, 0)));
    b.put('rugedge', b.xf(cylinderGeometry(RUG + 0.012, 0.012, 72), UP));
    for (let k = 0; k < NW; k++) {
      const phi = wallAng(k), dx = Math.sin(phi), dz = Math.cos(phi);
      b.node = 'wall' + k;                         // the wall itself: the pose squashes it to a kerb
      b.box('slab', L + 0.18, WH, 0.14, dx * (A + 0.07), WH / 2, dz * (A + 0.07), phi);
      const g = b.tp(L, WH, L / 2.0, 1);
      for (let i = 1; i < g.uv.length; i += 2) g.uv[i] = 0.59 + g.uv[i] * 0.41;
      b.put('wall', b.xf(g, T(dx * (A - 0.003), WH / 2, dz * (A - 0.003)), mat4.rotateY(phi + Math.PI)));
      b.node = null;
      b.box('wood', L, 0.12, 0.03, dx * (A - 0.015), 0.06, dz * (A - 0.015), phi);
      b.node = 'cap' + k;                          // its rail rides down with it
      b.box('wood', L + 0.26, 0.05, 0.24, dx * (A + 0.06), WH + 0.025, dz * (A + 0.06), phi);
      b.node = null;
      const pc = wallAng(k) + STEP / 2 * DEG;
      b.node = 'lamp' + k;                         // the lamp in the corner between wall k and wall k + 1
      b.lamp(Math.sin(pc) * (C - 0.28), Math.cos(pc) * (C - 0.28), 1.75);
      b.node = null;
    }
    const mats = baseMaterials();
    {
      const th = angOf('darts');
      // built at the darts' size in the review pictures; the pose grows it from the foot of its wall
      const out = [Math.sin(th), Math.cos(th)], pr = A - 0.03 - BACK - 0.23 * M;
      const px = out[0] * pr, pz = out[1] * pr;
      b.node = 'dpanel';                           // the board behind the darts drops when the camera is behind it; its frame stays
      b.box('dpanel', 1.5 * M, 2.0 * M, 0.07, px, 1.0 * M, pz, th);
      b.node = 'dframe';
      for (const sd of [-1, 1]) b.box('wood', 0.07, 2.0 * M, 0.1, px + Math.cos(th) * 0.785 * M * sd, 1.0 * M, pz - Math.sin(th) * 0.785 * M * sd, th);
      b.box('wood', 1.64 * M, 0.05, 0.16, px, 2.0 * M + 0.025, pz, th);
      b.box('wood', 1.15 * M, 0.04, 0.46 * M, px, 0.02, pz, th);
      b.node = null;
    }
    mats.dpanel = { color: [0.05, 0.22, 0.16], rough: 0.65, coat: 0.2, shadow: false };
    return {
      id: 'room', materials: mats, parts: b.parts(), loop: 1, rest: 0, live: true,
      pose(t, out) {
        for (let k = 0; k < NW; k++) {
          const sy = 1 - wallAmt[k] * (1 - KERB);
          out.node('wall' + k)[5] = sy;
          out.node('cap' + k)[13] = -(1 - sy) * WH;
          out.node('lamp' + k)[5] = 1 - Math.min(wallAmt[k], wallAmt[(k + 1) % NW]);      // at nothing the kit leaves it out
        }
        // the darts' own size: grow the panel and its frame from the point on the floor below the wall's middle
        // and its place: the foot of its wall moves with along and wall (the panel was built at BACK, along 0)
        const f = fOf('darts'), dth = angOf('darts'), r0 = A - 0.03 - BACK, e = effOf('darts'), r1 = A - 0.03 - e.wall;
        const dp = out.node('dpanel'), df = out.node('dframe');
        dp[5] = 1 - wallAmt[DPANEL] * 0.95;
        if (f !== 1 || e.along !== 0 || r1 !== r0) {
          const ox = Math.sin(dth), oz = Math.cos(dth), rx = -oz, rz = ox;
          const qx = ox * r1 + rx * e.along - f * ox * r0, qz = oz * r1 + rz * e.along - f * oz * r0;
          dp[0] = dp[10] = f; dp[5] *= f; dp[12] = qx; dp[14] = qz;
          df[0] = df[5] = df[10] = f; df[12] = qx; df[14] = qz;
        }
      },
      frames: { whole: { target: [0, 1, 0], radius: 6, yaw: 0, pitch: 0.7 }, play: { target: [0, 1, 0], radius: 6, yaw: 0, pitch: 0.7 } },
    };
  }

  // A wall the camera is outside of hides a strip of floor behind it; once that strip is wide enough to
  // reach the games (or a game is in focus) the wall drops.
  function aimWalls(eye) {
    let moving = false;
    for (let k = 0; k < NW; k++) {
      const phi = wallAng(k), out = eye[0] * Math.sin(phi) + eye[2] * Math.cos(phi) - A;
      let a = 0;
      if (out > 0) {
        if (focusedId || eye[1] <= WH + 0.05) a = 1;
        else a = clamp((WH * out / (eye[1] - WH) - 0.72) / 0.26, 0, 1);
      }
      wallGoal[k] = a;
    }
    const th = angOf('darts');
    wallGoal[DPANEL] = eye[0] * Math.sin(th) + eye[2] * Math.cos(th) > dpanelR() ? 1 : 0;
    for (let k = 0; k <= NW; k++) if (Math.abs(wallGoal[k] - wallAmt[k]) > 0.001) moving = true;
    return moving;
  }
  function settleWalls() { for (let k = 0; k <= NW; k++) wallAmt[k] = wallGoal[k]; }

  // How far each game can move at its size: off the wall, from touching the skirting to BACK + 1.5 m,
  // but never so far that its front passes the middle of the room; along its wall, until its side (Darts:
  // its panel's frame) is 0.05 m from the end of the wall, clear of the next wall's skirting, or, when it
  // stands as close to the wall as the corner lamps do, until it meets the lamp's base (taken as 0.23 m
  // round, so the check's square base is clear too). The along range is worked out at the asked gap.
  const LAMP_R = 0.23;
  function limitsOf(id, gapAsked) {
    const s = scaleOf(id), m = minis.ready(id) ? minis.model(id) : null, Bd = m ? m.bounds : DEFAULT_BOUNDS[id];
    const sizeX = (Bd.max[0] - Bd.min[0]) * s, sizeZ = (Bd.max[2] - Bd.min[2]) * s;
    let hw = (TURN[id] ? sizeZ : sizeX) / 2, deep = TURN[id] ? sizeX : sizeZ;
    if (id === 'darts') { hw = Math.max(hw, (0.785 * M + 0.05) * fOf('darts')); deep = 0.46 * MD(); }
    const wall = [0, Math.max(0, Math.min(BACK + 1.5, A - 0.03 - deep))];
    const gap = clamp(gapAsked == null || !Number.isFinite(gapAsked) ? BACK : gapAsked, wall[0], wall[1]);
    const h = STEP / 2 * DEG, end = A * Math.tan(h);
    const lampT = end - 0.28 * Math.sin(h), lampD = 0.28 * Math.cos(h) - 0.03;      // the lamp's middle: along the wall, and off the skirting
    let reach = end - 0.05;
    if (gap - LAMP_R < lampD && gap + deep + LAMP_R > lampD) reach = Math.min(reach, lampT - LAMP_R);
    const half = Math.max(0, reach - hw);
    return { along: [-half, half], wall };
  }
  // Each machine stands on the line from the middle through its wall's centre, its back BACK m off the
  // wall's skirting; the darts cabinet hangs on its panel, its middle at 1.22 m (times M) off the floor.
  // The layout page's places move it along its wall (to the right, seen from the middle) and off it.
  function place() {
    for (const id of IDS) {
      const th = angOf(id), s = scaleOf(id);
      const m = minis.ready(id) ? minis.model(id) : null;
      const Bd = m ? m.bounds : DEFAULT_BOUNDS[id];
      const asked = PL[id] || {}, lim = limitsOf(id, asked.wall);
      const along = clamp(Number.isFinite(asked.along) ? asked.along : 0, lim.along[0], lim.along[1]);
      const gap = clamp(Number.isFinite(asked.wall) ? asked.wall : BACK, lim.wall[0], lim.wall[1]);
      EFF[id] = { along, wall: gap };
      const yaw = th + Math.PI + (TURN[id] || 0) * DEG;
      const cx = (Bd.min[0] + Bd.max[0]) / 2 * s, cz = (Bd.min[2] + Bd.max[2]) / 2 * s;
      const c = Math.cos(yaw), sn = Math.sin(yaw);
      const ox = c * cx + sn * cz, oz = -sn * cx + c * cz;
      const len = (TURN[id] ? Bd.max[0] - Bd.min[0] : Bd.max[2] - Bd.min[2]) * s;      // front to back, as it stands
      let rr = A - 0.03 - gap - len / 2, y = 0;
      if (id === 'darts') { rr = dpanelR() - 0.035 - len / 2; y = 1.22 * MD() - ((Bd.min[1] + Bd.max[1]) / 2) * s; }
      const px = Math.sin(th) * rr - Math.cos(th) * along, pz = Math.cos(th) * rr + Math.sin(th) * along;      // (-cos, sin) is to the right
      items[id] = { pos: [px - ox, y, pz - oz], yaw, scale: s, bounds: Bd, th, ring: [px, pz], radius: m ? m.frames.whole.radius : 1 };
    }
  }
  function worldOf(id, l) {
    const it = items[id], c = Math.cos(it.yaw), s = Math.sin(it.yaw), k = it.scale;
    return [it.pos[0] + c * l[0] * k + s * l[2] * k, it.pos[1] + l[1] * k, it.pos[2] - s * l[0] * k + c * l[2] * k];
  }

  // ---- the camera: it orbits a point; k scales the distance
  const GROW = A / 2.85;              // the room is this much bigger than the six-wall one: the shot backs off to match
  const START_YAW = 0;                // looking in over the front wall and Ping Pong, Pop-A-Shot at the back, a little to one side
  // As today's room, a phone backs off less (2.55 against 3.0) and lets the side walls run off the screen.
  const ROOM_SHOT = () => ({ tx: 0, ty: 0.3, tz: 0, r: (roomSize.w < 640 ? 2.55 : 3.0) * GROW, pitch: 52 });
  const cam = { yaw: START_YAW, pitch: 52, tx: 0, ty: 0.3, tz: 0, r: 3.0 * GROW, k: 1 };
  let lim = { pitch: [14, 72], k: [0.42, 1.12] };
  let anim = null, yawV = 0, pitchV = 0, focusedId = null;
  const camNow = { eye: [0, 5, 10], target: [0, 0, 0] };
  const distFor = (r, aspect) => { const vh = FOV * DEG / 2, hh = Math.atan(Math.tan(vh) * aspect); return r / Math.sin(Math.min(vh, hh)); };
  function applyCamera() {
    if (!stage) return;
    let d = distFor(cam.r, roomSize.w / Math.max(1, roomSize.h)) * cam.k; const cp = Math.cos(cam.pitch * DEG);
    let eye;
    for (let i = 0; i < 24; i++) {
      eye = [cam.tx + d * Math.sin(cam.yaw * DEG) * cp, cam.ty + d * Math.sin(cam.pitch * DEG), cam.tz + d * Math.cos(cam.yaw * DEG) * cp];
      if (cam.r > 2.2 || Math.hypot(eye[0], eye[2]) < A - 0.3 || eye[1] > 1.6) break;
      d *= 0.92;
    }
    const target = [cam.tx, cam.ty, cam.tz];
    stage.camera({ eye, target, fov: FOV });
    camNow.eye = eye; camNow.target = target;
    if (aimWalls(eye)) { if (reduced()) settleWalls(); else if (!inTick) startTick(); }
  }
  function focusShot(id) {
    const it = items[id], c = worldOf(id, [(it.bounds.min[0] + it.bounds.max[0]) / 2, (it.bounds.min[1] + it.bounds.max[1]) / 2, (it.bounds.min[2] + it.bounds.max[2]) / 2]);
    const rr = Math.max(0.6, it.radius * it.scale * 0.9 * (FOCUS_BACK[id] || 1));      // the machines are drawn smaller: so is the shot, and the close-up stays full
    const shift = 0.08 * distFor(rr, roomSize.w / Math.max(1, roomSize.h));      // the Play panel covers the foot of the picture
    return { tx: c[0], ty: c[1] - shift, tz: c[2], r: rr, pitch: FOCUS_PITCH[id] || 34, k: 1, yaw: it.th * 180 / Math.PI + 180 + (FOCUS_YAW[id] || 26) };
  }
  function tween(to, dur) {
    const from = { yaw: cam.yaw, pitch: cam.pitch, tx: cam.tx, ty: cam.ty, tz: cam.tz, r: cam.r, k: cam.k };
    const t = Object.assign({ k: 1 }, to);
    if (t.yaw == null) t.yaw = cam.yaw;
    const dy = ((t.yaw - from.yaw) % 360 + 540) % 360 - 180; t.yaw = from.yaw + dy;
    yawV = pitchV = 0;
    if (reduced() || !dur) { Object.assign(cam, t); anim = null; applyCamera(); return; }
    anim = { from, to: t, t0: performance.now(), dur };
    startTick();
  }
  let lastT = performance.now();
  function tick(now) {
    rafId = 0;
    if (disposed || paused) return;
    const dt = Math.min(0.05, (now - lastT) / 1000); lastT = now;
    let again = false;
    inTick = true;
    if (stage && !document.hidden) {
      if (anim) {
        if (now < anim.t0) { again = true; }
        else {
          const k = ease((now - anim.t0) / anim.dur), f = anim.from, t = anim.to;
          for (const key of ['yaw', 'pitch', 'tx', 'ty', 'tz', 'r', 'k']) cam[key] = f[key] + (t[key] - f[key]) * k;
          if (now - anim.t0 >= anim.dur) { Object.assign(cam, t); anim = null; } else again = true;
          applyCamera();
        }
      } else if (Math.abs(yawV) > 0.3 || Math.abs(pitchV) > 0.3) {
        cam.yaw += yawV * dt; cam.pitch = clamp(cam.pitch + pitchV * dt, lim.pitch[0], lim.pitch[1]);
        const f = Math.exp(-dt * 3.2); yawV *= f; pitchV *= f;
        applyCamera(); again = true;
      }
      let walls = false;
      const f = 1 - Math.exp(-dt * 11);
      for (let k = 0; k <= NW; k++) {
        const d = wallGoal[k] - wallAmt[k];
        if (d === 0) continue;
        wallAmt[k] = Math.abs(d) < 0.004 ? wallGoal[k] : wallAmt[k] + d * f;
        walls = true;
      }
      if (walls) { stage.redraw(); again = true; }
    } else if (anim || Math.abs(yawV) > 0.3 || Math.abs(pitchV) > 0.3 || wallGoal.some((g, k) => g !== wallAmt[k])) again = true;
    inTick = false;
    if (again) rafId = requestAnimationFrame(tick);
  }
  function startTick() { if (!rafId && !disposed && !paused) { lastT = performance.now(); rafId = requestAnimationFrame(tick); } }

  function setLoops(id) { if (stage) for (const gid of IDS) stage.item(gid, { playing: gid === id }); }
  function setLim(focus) { lim = focus ? { pitch: [6, 62], k: [0.55, 1.6] } : { pitch: [14, 72], k: [0.42, 1.12] }; }
  function hideHint() { if (hintGone) return; hintGone = true; hint.classList.remove('show'); }
  function focusOn(id) {
    hideHint();
    if (!stage) return;
    focusedId = id; setLim(true); setLoops(id); tween(focusShot(id), 1000);
  }
  function focusOff(snap) {
    if (!stage) return;
    focusedId = null; setLim(false); setLoops(null); tween(Object.assign(ROOM_SHOT(), { yaw: cam.yaw }), snap ? 0 : 1000);
  }

  // ---- labels follow the games
  function placeTags() {
    const W = roomSize.w, Hh = roomSize.h, top = W >= 640 ? 100 : 78, bottom = Hh - 60;
    const f = [camNow.target[0] - camNow.eye[0], camNow.target[1] - camNow.eye[1], camNow.target[2] - camNow.eye[2]];
    const list = [];
    for (const id of IDS) {
      const t = tags[id]; if (!t || !items[id]) continue;
      const it = items[id];
      const wp = id === 'darts' ? [it.ring[0], (1.22 + 0.75) * MD(), it.ring[1]] : worldOf(id, [0, it.bounds.max[1] + 0.04, (it.bounds.min[2] + it.bounds.max[2]) / 2]);
      const p = stage.project(wp);
      const behind = (wp[0] - camNow.eye[0]) * f[0] + (wp[1] - camNow.eye[1]) * f[1] + (wp[2] - camNow.eye[2]) * f[2] <= 0.1;
      const w = t.offsetWidth || 90, h = t.offsetHeight || 44, fh = (t.firstChild && t.firstChild.offsetHeight) || h;
      const on = !behind && p.x > -w / 2 && p.x < W + w / 2 && p.y > top - 60 && p.y < Hh + 60 && (!chosen || id === chosen);
      list.push({ id, t, w, h, x: clamp(p.x, w / 2 + 4, W - w / 2 - 4), y: p.y - h / 2 - 14, fh, on });
    }
    const vis = list.filter((r) => r.on).sort((a, b) => a.x - b.x);
    for (const r of vis) r.y = clamp(r.y, top + r.h / 2, bottom - r.h / 2);
    // keep TAG_GAP px of clear space between the faces of any two tags (on a phone the button is taller
    // than its face, for the finger); a crowded pair steps apart up and down
    const G = W >= 640 ? TAG_GAP.pad : TAG_GAP.phone;
    for (let pass = 0; pass < 8; pass++) {
      for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) {
        const a = vis[i], b = vis[j];
        if (Math.abs(a.x - b.x) < (a.w + b.w) / 2 + G && Math.abs(a.y - b.y) < (a.fh + b.fh) / 2 + G) {
          const up = a.y < b.y ? a : b, dn = up === a ? b : a;
          up.y = dn.y - (dn.fh + up.fh) / 2 - G;
          if (up.y < top + up.h / 2) { up.y = top + up.h / 2; dn.y = up.y + (dn.fh + up.fh) / 2 + G; }
        }
      }
    }
    for (const r of list) {
      const off = byId[r.id] && !byId[r.id].ok;
      r.t.classList.toggle('gone', !r.on);
      r.t.tabIndex = r.on && !off ? 0 : -1;
      r.t.style.transform = `translate3d(${(r.x - r.w / 2).toFixed(1)}px,${(r.y - r.h / 2).toFixed(1)}px,0)`;
    }
    if (chosen) {
      const fr = list.find((r) => r.id === chosen && r.on);
      const h = nearBtn.next.offsetHeight || 44;
      const floor = Hh - ($('.more').offsetHeight || 0);     // the open panel's upper half covers the foot of the view: centre in what is left
      const lo = top + h / 2, hi = Math.max(lo, Math.min(bottom, floor) - h / 2);
      let y = clamp((top + floor) / 2, lo, hi);
      if (fr) {                                    // the focused game's own tag sits in the way (a long name on a narrow screen): step below it
        const reach = Math.max(nearId.prev ? nearBtn.prev.offsetWidth : 0, nearId.next ? nearBtn.next.offsetWidth : 0) + 12;
        if ((fr.x - fr.w / 2 < reach || fr.x + fr.w / 2 > W - reach) && Math.abs(fr.y - y) < (fr.h + h) / 2 + 2) y = fr.y + (fr.h + h) / 2 + 2;
      }
      y = clamp(y, lo, hi);
      for (const side of ['prev', 'next']) nearBtn[side].style.transform = `translate3d(0,${(y - h / 2).toFixed(1)}px,0)`;
    }
  }

  // ---- the stage
  function makeStage() {
    stage = minis.stage(canvas, {
      items: IDS.map((id) => ({ id, game: id, pos: items[id].pos, yaw: items[id].yaw, scale: items[id].scale, playing: id === focusedId, at: undefined, phase: 0.4 })),
      extras: [buildShell()],
      camera: { eye: camNow.eye, target: camNow.target, fov: FOV },
      light: LIGHT, exposure: 1.0,
    });
    stage.onFrame(placeTags);
    if (paused) stage.pause();
    applyCamera();
    settleWalls();
    stage.redraw();
  }

  $('.rm-tagline').textContent = WORDS.tagline;      // the device's own words (start.js)
  // The room's size in its own px. A page that shrinks the room with a CSS transform (the mock's tool
  // pages did) still gets the size the room is laid out at.
  function viewScale() {
    const r = view.getBoundingClientRect(), w = view.offsetWidth;
    const k = w > 0 ? r.width / w : 1;
    return { r, k: Math.abs(k - 1) > 0.01 ? k : 1 };
  }
  function measure() { const { r, k } = viewScale(); roomSize.w = r.width / k; roomSize.h = r.height / k; }

  // ---- check() (read only, for the lead's comparison with the mock): every gap on the floor, in metres,
  // and between the name tags on the screen, in px, measured from what is placed and drawn
  function footprint(id) {
    const B = items[id].bounds;
    return [[B.min[0], B.min[2]], [B.max[0], B.min[2]], [B.max[0], B.max[2]], [B.min[0], B.max[2]]].map(([x, z]) => { const w = worldOf(id, [x, 0, z]); return [w[0], w[2]]; });
  }
  function dpanelFoot() {
    const th = angOf('darts'), pr = dpanelR(), o = [Math.sin(th), Math.cos(th)], t = [Math.cos(th), -Math.sin(th)], hw = (0.785 * M + 0.05) * fOf('darts'), hd = 0.23 * MD();
    const al = effOf('darts').along;                 // t points left, seen from the middle
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [o[0] * (pr + b * hd) + t[0] * (a * hw - al), o[1] * (pr + b * hd) + t[1] * (a * hw - al)]);
  }
  function satGap(P, Q) {
    let gap = -1e9;
    for (const poly of [P, Q]) for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length], L = Math.hypot(b[1] - a[1], a[0] - b[0]), n = [(b[1] - a[1]) / L, (a[0] - b[0]) / L];
      const p = P.map((v) => v[0] * n[0] + v[1] * n[1]), q = Q.map((v) => v[0] * n[0] + v[1] * n[1]);
      gap = Math.max(gap, Math.min(...q) - Math.max(...p), Math.min(...p) - Math.max(...q));
    }
    return gap;
  }
  function check() {
    if (stage) placeTags();                          // the tags as the next frame puts them
    const foot = {}; for (const id of IDS) foot[id] = footprint(id);
    foot.dpanel = dpanelFoot();
    const near = (id) => (id === 'darts' ? [foot.darts, foot.dpanel] : [foot[id]]);
    const rows = [];
    const order = RING_ORDER;
    for (let i = 0; i < order.length; i++) {
      const a = order[i], b = order[(i + 1) % order.length];
      let g = 1e9; for (const P of near(a)) for (const Q of near(b)) g = Math.min(g, satGap(P, Q));
      rows.push({ what: 'neighbours', pair: byName(a) + ' / ' + byName(b), gap: +g.toFixed(3), need: 0.45, ids: [a, b] });
    }
    const C = A / Math.cos(STEP / 2 * DEG);
    for (const id of [...IDS, 'dpanel']) {
      if (id === 'darts') continue;                  // the cabinet hangs on its panel: the panel's board stands for it
      const P = foot[id];
      let wall = 1e9; for (const p of P) for (let k = 0; k < NW; k++) { const ph = wallAng(k); wall = Math.min(wall, A - 0.03 - (p[0] * Math.sin(ph) + p[1] * Math.cos(ph))); }
      rows.push({ what: 'wall', pair: id === 'dpanel' ? 'Darts (its board)' : byName(id), gap: +wall.toFixed(3), need: 0.22, ids: [id === 'dpanel' ? 'darts' : id] });
    }
    for (const id of [...IDS, 'dpanel']) {
      const P = foot[id]; let d = 1e9;
      for (let i = 0; i < 4; i++) { const a = P[i], b = P[(i + 1) % 4], e = [b[0] - a[0], b[1] - a[1]]; const t = clamp(-(a[0] * e[0] + a[1] * e[1]) / (e[0] * e[0] + e[1] * e[1]), 0, 1); d = Math.min(d, Math.hypot(a[0] + e[0] * t, a[1] + e[1] * t)); }
      rows.push({ what: 'rug', pair: id === 'dpanel' ? 'Darts (its board)' : byName(id), gap: +(d - RUG).toFixed(3), need: 0.22, ids: [id === 'dpanel' ? 'darts' : id] });
    }
    for (let k = 0; k < NW; k++) {                   // the corner lamps: the base is 0.16 m round
      const pc = wallAng(k) + STEP / 2 * DEG, l = [Math.sin(pc) * (C - 0.28), Math.cos(pc) * (C - 0.28)];
      const sq = [[l[0] - 0.16, l[1] - 0.16], [l[0] + 0.16, l[1] - 0.16], [l[0] + 0.16, l[1] + 0.16], [l[0] - 0.16, l[1] + 0.16]];
      let g = 1e9, who = ''; for (const id of [...IDS, 'dpanel']) { const v = satGap(sq, foot[id]); if (v < g) { g = v; who = id; } }
      rows.push({ what: 'lamp', pair: 'corner ' + k + ' / ' + (who === 'dpanel' ? 'Darts (its board)' : byName(who)), gap: +g.toFixed(3), need: 0.1, ids: [who === 'dpanel' ? 'darts' : who] });
    }
    // tags, as drawn now
    const vs = viewScale(), vk = vs.k, vr = { left: vs.r.left, top: vs.r.top, width: vs.r.width / vk, height: vs.r.height / vk }, faces = [];
    for (const id of IDS) { const t = tags[id]; if (!t || t.classList.contains('gone')) continue; const r = t.firstChild.getBoundingClientRect(); faces.push({ id, l: (r.left - vr.left) / vk, r: (r.right - vr.left) / vk, t: (r.top - vr.top) / vk, b: (r.bottom - vr.top) / vk }); }
    const need = vr.width >= 640 ? 24 : 14;
    for (const f of faces) {
      let g = 1e9, who = '';
      for (const o of faces) { if (o === f) continue; const v = Math.max(o.l - f.r, f.l - o.r, o.t - f.b, f.t - o.b); if (v < g) { g = v; who = o.id; } }
      rows.push({ what: 'tag', pair: byName(f.id) + ' / ' + byName(who), gap: Math.round(g), need, ids: [f.id, who] });
      if (f.l < 0 || f.t < 0 || f.r > vr.width || f.b > vr.height) rows.push({ what: 'tag off screen', pair: byName(f.id), gap: -1, need: 0, ids: [f.id] });
    }
    for (const r of rows) r.ok = r.gap >= r.need;
    return { plan: 'nine', walls: NW, scale: M, sizes: Object.fromEntries(IDS.map((id) => [id, fOf(id)])), places: Object.fromEntries(IDS.map((id) => [id, effOf(id)])), rugStyle: RUG_STYLE, scales: Object.fromEntries(IDS.map((id) => [id, +scaleOf(id).toFixed(3)])), rug: RUG, back: BACK, view: [Math.round(vr.width), Math.round(vr.height)], rows, pass: rows.every((r) => r.ok) };
  }
  const byName = (id) => (byId[id] && byId[id].name) || id;

  // The lobby's state with a stand-in added for each game it does not send (the caller's object is not changed).
  function withStandIns(s) {
    if (!s || !Array.isArray(s.games)) return s;
    const add = STAND_INS.filter((g) => !s.games.some((o) => o && o.id === g.id));
    return add.length ? Object.assign({}, s, { games: [...s.games, ...add] }) : s;
  }

  // ---- input
  function bindInput() {
    const off = gestures(canvas, {
      down() { anim = null; yawV = pitchV = 0; dragK = viewScale().k; },
      cancelTap() {},
      dragStart() { hideHint(); view.classList.add('dragging'); },
      drag(dx, dy, dt) {
        dx /= dragK; dy /= dragK;                    // a room drawn smaller by a transform turns as it would at full size
        cam.yaw -= dx * 0.32; cam.pitch = clamp(cam.pitch + dy * 0.22, lim.pitch[0], lim.pitch[1]);
        yawV = clamp(-dx * 0.32 / dt * 1000, -420, 420) * 0.6 + yawV * 0.4; pitchV = clamp(dy * 0.22 / dt * 1000, -200, 200) * 0.6 + pitchV * 0.4;
        applyCamera(); startTick();
      },
      release() { view.classList.remove('dragging'); if (reduced()) yawV = pitchV = 0; startTick(); },
      pinch(s) { hideHint(); cam.k = clamp(cam.k / s, lim.k[0], lim.k[1]); applyCamera(); },
      wheel(dy) { hideHint(); cam.k = clamp(cam.k * Math.exp(dy * 0.0012), lim.k[0], lim.k[1]); applyCamera(); },
      tap(x, y) {
        if (!stage) return;
        const id = stage.pick(x, y);
        if (id) { if (byId[id] && byId[id].ok) tapGame(id); } else if (chosen) drop();
      },
    });
    disposers.push(off);
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || !stage || paused) return;
      const turn = (dyaw, dp) => { hideHint(); anim = null; if (!reduced()) { yawV += dyaw * 5; pitchV += dp * 5; startTick(); } else { cam.yaw += dyaw; cam.pitch = clamp(cam.pitch + dp, lim.pitch[0], lim.pitch[1]); applyCamera(); } };
      if (e.key === 'ArrowLeft') { turn(-14, 0); e.preventDefault(); }
      else if (e.key === 'ArrowRight') { turn(14, 0); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { turn(0, 6); e.preventDefault(); }
      else if (e.key === 'ArrowDown') { turn(0, -6); e.preventDefault(); }
      else if (e.key === '+' || e.key === '=') { cam.k = clamp(cam.k / 1.12, lim.k[0], lim.k[1]); applyCamera(); }
      else if (e.key === '-' || e.key === '_') { cam.k = clamp(cam.k * 1.12, lim.k[0], lim.k[1]); applyCamera(); }
      else if (e.key === 'Escape') drop();
    };
    root.addEventListener('keydown', onKey);
    disposers.push(() => root.removeEventListener('keydown', onKey));
  }
  const disposers = [];
  let dragK = 1;

  async function boot() {
    measure();
    try { await minis.load(); } catch (e) { console.warn('room: load', e); }
    if (disposed) return;
    place();
    measure();
    Object.assign(cam, ROOM_SHOT(), { yaw: START_YAW, k: 1 });
    if (!reduced()) Object.assign(cam, { k: 1.18, pitch: 56, yaw: START_YAW - 24 });
    camNow.eye = [0, 8, 10]; camNow.target = [0, 0.3, 0];
    makeStage();
    if (!reduced()) { anim = { from: { yaw: cam.yaw, pitch: cam.pitch, tx: 0, ty: 0.3, tz: 0, r: cam.r, k: cam.k }, to: Object.assign(ROOM_SHOT(), { yaw: START_YAW, k: 1 }), t0: performance.now() + 200, dur: 2200 }; startTick(); }
    applyCamera();
    bindInput();
    ro = new ResizeObserver(() => { measure(); applyCamera(); if (stage) stage.redraw(); });
    ro.observe(view);
    booted = true;
    if (chosen) { focusOn(chosen); }
    requestAnimationFrame(() => requestAnimationFrame(() => { if (disposed) return; view.classList.add('ready'); later(() => { if (!hintGone && !paused) hint.classList.add('show'); }, 900); }));
  }

  function apply() {
    // the games, the words
    for (const g of state.games) byId[g.id] = g;
    ensureTags();
    paintState();
    if (chosen && !(byId[chosen] && byId[chosen].ok)) { chosen = null; focusOff(); say('Back to the whole room'); }
    paintPanel();
    if (booted) stage.redraw();
  }

  boot();

  return {
    update(s) {
      state = withStandIns(s);
      if (disposed) return;
      apply();
    },
    pause() {
      if (disposed || paused) return;
      paused = true;
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      if (stage) stage.pause();
    },
    resume() {
      if (disposed) return;
      const was = paused;
      paused = false;
      chosen = null; focusedId = null; setLim(false); anim = null; yawV = pitchV = 0;
      view.classList.remove('dragging');
      if (stage) {
        setLoops(null);
        Object.assign(cam, ROOM_SHOT(), { yaw: cam.yaw, k: 1 });
        stage.resume();
        applyCamera();
        settleWalls();
        stage.redraw();
      }
      if (state) paintPanel();
      if (was) startTick();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      for (const t of timers) clearTimeout(t);
      timers.clear();
      if (ro) ro.disconnect();
      for (const f of disposers) f();
      if (stage) { try { stage.dispose(); } catch { /* gone */ } stage = null; }
    },
    get booted() { return booted; },
    get focused() { return chosen; },
    get stage() { return stage; },
    get cam() { return cam; },
    get walls() { return wallAmt.slice(); },
    get near() { return { prev: nearId.prev, next: nearId.next }; },
    get order() { return RING_ORDER.slice(); },
    check,
  };
}
